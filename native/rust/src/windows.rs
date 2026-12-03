//! Windows: the Credential Manager for items, the TPM's keys (the system's software key store
//! where there is no TPM), and the clipboard kept from history and from other devices.
use std::ffi::c_void;
use std::os::windows::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::Duration;

use sha2::{Digest, Sha256};
use windows::Win32::Foundation::{CloseHandle, ERROR_NOT_FOUND, GlobalFree, HANDLE, HANDLE_FLAG_INHERIT, HANDLE_FLAGS, HGLOBAL, HWND, SetHandleInformation};
use windows::Win32::Security::Credentials::{
    CRED_MAX_CREDENTIAL_BLOB_SIZE, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC, CREDENTIALW, CredDeleteW, CredFree, CredReadW, CredWriteW,
};
use windows::Win32::Security::Cryptography::{
    BCRYPT_ECCKEY_BLOB, BCRYPT_ECCPUBLIC_BLOB, BCRYPT_ECDSA_P256_ALGORITHM, BCRYPT_ECDSA_PUBLIC_P256_MAGIC, BCRYPT_USE_SYSTEM_PREFERRED_RNG, BCryptGenRandom,
    CERT_KEY_SPEC, MS_KEY_STORAGE_PROVIDER, MS_PLATFORM_CRYPTO_PROVIDER, NCRYPT_EXPORT_POLICY_PROPERTY, NCRYPT_FLAGS, NCRYPT_KEY_HANDLE, NCRYPT_PROV_HANDLE,
    NCRYPT_SILENT_FLAG, NCryptCreatePersistedKey, NCryptDeleteKey, NCryptExportKey, NCryptFinalizeKey, NCryptFreeObject, NCryptOpenKey,
    NCryptOpenStorageProvider, NCryptSetProperty, NCryptSignHash,
};
use windows::Win32::Security::{
    GetTokenInformation, IsWellKnownSid, TOKEN_ELEVATION, TOKEN_QUERY, TOKEN_USER, TokenElevation, TokenUser, WinLocalServiceSid, WinLocalSystemSid,
    WinNetworkServiceSid,
};
use windows::Win32::System::Console::{GetStdHandle, STD_ERROR_HANDLE, STD_INPUT_HANDLE, STD_OUTPUT_HANDLE};
use windows::Win32::System::DataExchange::{
    CloseClipboard, EmptyClipboard, GetClipboardSequenceNumber, OpenClipboard, RegisterClipboardFormatW, SetClipboardData,
};
use windows::Win32::System::Diagnostics::Debug::{SEM_FAILCRITICALERRORS, SEM_NOGPFAULTERRORBOX, SetErrorMode};
use windows::Win32::System::Memory::{GMEM_MOVEABLE, GlobalAlloc, GlobalLock, GlobalUnlock};
use windows::Win32::System::Threading::{CREATE_NEW_PROCESS_GROUP, DETACHED_PROCESS, GetCurrentProcess, OpenProcessToken};
use windows::Win32::System::TpmBaseServices::{TBS_SUCCESS, TPM_DEVICE_INFO, TPM_VERSION_20, Tbsi_GetDeviceInfo};
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, HWND_MESSAGE, WINDOW_EX_STYLE, WINDOW_STYLE};
use windows::core::{HSTRING, PCWSTR, PWSTR, w};
use zeroize::Zeroizing;

use crate::{Account, Clipboard, Error, Handler, Items, Keys};

const CF_UNICODETEXT: u32 = 13;

/// A crash of a process that holds secrets is not reported, so no dump of it is written; and what
/// the helper starts inherits none of its pipes to unidy, so unidy never waits for it.
pub fn harden() {
    unsafe {
        SetErrorMode(SEM_FAILCRITICALERRORS | SEM_NOGPFAULTERRORBOX);
        for stream in [STD_INPUT_HANDLE, STD_OUTPUT_HANDLE, STD_ERROR_HANDLE] {
            if let Ok(handle) = GetStdHandle(stream) {
                let _ = SetHandleInformation(handle, HANDLE_FLAG_INHERIT.0, HANDLE_FLAGS(0));
            }
        }
    }
}

pub fn handler() -> Handler {
    let keys = CngKeys::open();
    let keychain = keys.is_some();
    let keys: Box<dyn Keys> = match keys {
        Some(keys) => Box::new(keys),
        None => Box::new(NoKeys),
    };
    Handler::new("win32", keychain, account(), Box::new(Credentials), keys, Box::new(SystemClipboard))
}

/// Whether this run is an administrator's (elevated) or a service account's. What cannot be read
/// counts as both.
fn account() -> Account {
    let unknown = Account { elevated: true, service: true };
    unsafe {
        let mut token = HANDLE::default();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &mut token).is_err() {
            return unknown;
        }
        let mut elevation = TOKEN_ELEVATION::default();
        let mut size = 0u32;
        let read = GetTokenInformation(
            token,
            TokenElevation,
            Some((&raw mut elevation).cast()),
            size_of::<TOKEN_ELEVATION>() as u32,
            &mut size,
        );
        // TOKEN_USER, then the SID it points to: 8 aligned bytes at a time.
        let mut user = [0u64; 16];
        let named = GetTokenInformation(token, TokenUser, Some(user.as_mut_ptr().cast()), size_of_val(&user) as u32, &mut size);
        let _ = CloseHandle(token);
        if read.is_err() || named.is_err() {
            return unknown;
        }
        let sid = (*user.as_ptr().cast::<TOKEN_USER>()).User.Sid;
        let service = [WinLocalSystemSid, WinLocalServiceSid, WinNetworkServiceSid]
            .into_iter()
            .any(|kind| IsWellKnownSid(sid, kind).as_bool());
        Account {
            elevated: elevation.TokenIsElevated != 0,
            service,
        }
    }
}

fn wide(s: &str) -> Vec<u16> {
    s.encode_utf16().chain(std::iter::once(0)).collect()
}

/// Generic credentials of this user on this computer: never roaming with a domain profile.
pub struct Credentials;

fn target(name: &str) -> Vec<u16> {
    wide(&format!("com.unidy.cli/{name}"))
}

impl Items for Credentials {
    fn set(&self, name: &str, value: &[u8]) -> Result<(), Error> {
        if value.len() > CRED_MAX_CREDENTIAL_BLOB_SIZE as usize {
            return Err(Error::BadRequest);
        }
        let mut target = target(name);
        let mut user = wide("unidy");
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: PWSTR(target.as_mut_ptr()),
            CredentialBlobSize: value.len() as u32,
            CredentialBlob: value.as_ptr().cast_mut(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            UserName: PWSTR(user.as_mut_ptr()),
            ..Default::default()
        };
        unsafe { CredWriteW(&credential, 0) }.map_err(|_| Error::Failed)
    }

    fn get(&self, name: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
        let target = target(name);
        let mut found: *mut CREDENTIALW = std::ptr::null_mut();
        unsafe {
            CredReadW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None, &mut found).map_err(missing)?;
            let blob = std::slice::from_raw_parts((*found).CredentialBlob, (*found).CredentialBlobSize as usize);
            let value = Zeroizing::new(blob.to_vec());
            CredFree(found.cast::<c_void>());
            Ok(value)
        }
    }

    fn delete(&self, name: &str) -> Result<(), Error> {
        let target = target(name);
        unsafe { CredDeleteW(PCWSTR(target.as_ptr()), CRED_TYPE_GENERIC, None) }.map_err(missing)
    }
}

fn missing(e: windows::core::Error) -> Error {
    if e.code() == ERROR_NOT_FOUND.to_hresult() {
        Error::NotFound
    } else {
        Error::Failed
    }
}

struct NoKeys;

impl Keys for NoKeys {
    fn hardware(&self) -> bool {
        false
    }
    fn make(&self) -> Result<Zeroizing<Vec<u8>>, Error> {
        Err(Error::Unavailable)
    }
    fn in_hardware(&self, _: &[u8]) -> bool {
        false
    }
    fn public_key(&self, _: &[u8]) -> Result<Vec<u8>, Error> {
        Err(Error::Unavailable)
    }
    fn sign(&self, _: &[u8], _: &[u8]) -> Result<Vec<u8>, Error> {
        Err(Error::Unavailable)
    }
    fn forget(&self, _: &[u8]) {}
}

/// P-256 keys the system holds for this user and never exports: in the TPM where there is one,
/// usable only on this computer, otherwise in the software key store. What is kept is the key's
/// name, with `t:` or `s:` for where it lives.
pub struct CngKeys {
    tpm: Option<NCRYPT_PROV_HANDLE>,
    software: NCRYPT_PROV_HANDLE,
}

struct Key(NCRYPT_KEY_HANDLE);

impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            let _ = NCryptFreeObject(self.0.into());
        }
    }
}

impl CngKeys {
    pub fn open() -> Option<Self> {
        let provider = |name: PCWSTR| {
            let mut handle = NCRYPT_PROV_HANDLE::default();
            unsafe { NCryptOpenStorageProvider(&mut handle, name, 0) }.ok().map(|_| handle)
        };
        // The TPM's provider opens on a computer without one, so the TPM itself is asked.
        let mut device = TPM_DEVICE_INFO::default();
        let asked = unsafe { Tbsi_GetDeviceInfo(size_of::<TPM_DEVICE_INFO>() as u32, (&raw mut device).cast()) };
        let tpm = if asked == TBS_SUCCESS && device.tpmVersion == TPM_VERSION_20 {
            provider(MS_PLATFORM_CRYPTO_PROVIDER)
        } else {
            None
        };
        Some(CngKeys {
            tpm,
            software: provider(MS_KEY_STORAGE_PROVIDER)?,
        })
    }

    fn create(&self, provider: NCRYPT_PROV_HANDLE, name: &str, software: bool) -> Result<(), Error> {
        let name = HSTRING::from(name);
        let mut handle = NCRYPT_KEY_HANDLE::default();
        unsafe {
            NCryptCreatePersistedKey(provider, &mut handle, BCRYPT_ECDSA_P256_ALGORITHM, &name, CERT_KEY_SPEC(0), NCRYPT_FLAGS(0))
                .map_err(|_| Error::Failed)?;
            let key = Key(handle);
            if software {
                // Never exported, as a TPM's key never is.
                NCryptSetProperty(key.0.into(), NCRYPT_EXPORT_POLICY_PROPERTY, &0u32.to_le_bytes(), NCRYPT_FLAGS(0)).map_err(|_| Error::Failed)?;
            }
            NCryptFinalizeKey(key.0, NCRYPT_SILENT_FLAG).map_err(|_| Error::Failed)
        }
    }

    fn key(&self, kept: &[u8]) -> Result<Key, Error> {
        let kept = std::str::from_utf8(kept).map_err(|_| Error::Failed)?;
        let (provider, name) = match kept.split_at_checked(2) {
            Some(("t:", name)) => (self.tpm.ok_or(Error::Unavailable)?, name),
            Some(("s:", name)) => (self.software, name),
            _ => return Err(Error::Failed),
        };
        let mut handle = NCRYPT_KEY_HANDLE::default();
        unsafe { NCryptOpenKey(provider, &mut handle, &HSTRING::from(name), CERT_KEY_SPEC(0), NCRYPT_SILENT_FLAG) }.map_err(|_| Error::NotFound)?;
        Ok(Key(handle))
    }
}

impl Keys for CngKeys {
    fn hardware(&self) -> bool {
        self.tpm.is_some()
    }

    fn make(&self) -> Result<Zeroizing<Vec<u8>>, Error> {
        let mut random = [0u8; 16];
        unsafe { BCryptGenRandom(None, &mut random, BCRYPT_USE_SYSTEM_PREFERRED_RNG) }
            .ok()
            .map_err(|_| Error::Failed)?;
        let name = format!("com.unidy.cli.{}", random.iter().map(|b| format!("{b:02x}")).collect::<String>());
        // A TPM that refuses the key (some have no P-256) leaves it to the software store.
        if let Some(tpm) = self.tpm
            && self.create(tpm, &name, false).is_ok()
        {
            return Ok(Zeroizing::new(format!("t:{name}").into_bytes()));
        }
        self.create(self.software, &name, true)?;
        Ok(Zeroizing::new(format!("s:{name}").into_bytes()))
    }

    fn in_hardware(&self, kept: &[u8]) -> bool {
        kept.starts_with(b"t:")
    }

    fn public_key(&self, kept: &[u8]) -> Result<Vec<u8>, Error> {
        let key = self.key(kept)?;
        // BCRYPT_ECCKEY_BLOB: the magic and the coordinate length, then x and y.
        let mut blob = [0u8; size_of::<BCRYPT_ECCKEY_BLOB>() + 64];
        let mut size = 0u32;
        unsafe { NCryptExportKey(key.0, None, BCRYPT_ECCPUBLIC_BLOB, None, Some(&mut blob), &mut size, NCRYPT_SILENT_FLAG) }.map_err(|_| Error::Failed)?;
        let magic = u32::from_le_bytes([blob[0], blob[1], blob[2], blob[3]]);
        let length = u32::from_le_bytes([blob[4], blob[5], blob[6], blob[7]]);
        if size as usize != blob.len() || magic != BCRYPT_ECDSA_PUBLIC_P256_MAGIC || length != 32 {
            return Err(Error::Failed);
        }
        Ok([&[4u8][..], &blob[8..]].concat())
    }

    fn sign(&self, kept: &[u8], message: &[u8]) -> Result<Vec<u8>, Error> {
        let key = self.key(kept)?;
        let digest = Sha256::digest(message);
        let mut signature = [0u8; 64];
        let mut size = 0u32;
        unsafe { NCryptSignHash(key.0, None, &digest, Some(&mut signature), &mut size, NCRYPT_SILENT_FLAG) }.map_err(|_| Error::Failed)?;
        if size as usize == signature.len() {
            Ok(signature.to_vec())
        } else {
            Err(Error::Failed)
        }
    }

    fn forget(&self, kept: &[u8]) {
        if let Ok(key) = self.key(kept) {
            // Deleting frees the handle too.
            let handle = key.0;
            std::mem::forget(key);
            unsafe {
                let _ = NCryptDeleteKey(handle, NCRYPT_SILENT_FLAG.0);
            }
        }
    }
}

/// The clipboard, with the three formats that keep a secret out of clipboard history, out of the
/// cloud clipboard and from clipboard monitors, and a detached copy of the helper that empties it
/// after the seconds asked if nothing was copied since.
pub struct SystemClipboard;

/// The clipboard, open for a window of the helper's own that shows nothing: Windows takes data
/// only from a clipboard a window opened.
struct Open(HWND);

impl Open {
    fn clipboard() -> Result<Open, Error> {
        let window = unsafe {
            CreateWindowExW(
                WINDOW_EX_STYLE(0),
                w!("STATIC"),
                None,
                WINDOW_STYLE(0),
                0,
                0,
                0,
                0,
                Some(HWND_MESSAGE),
                None,
                None,
                None,
            )
        }
        .map_err(|_| Error::Failed)?;
        // Another program may hold it for a moment.
        for _ in 0..10 {
            if unsafe { OpenClipboard(Some(window)) }.is_ok() {
                return Ok(Open(window));
            }
            std::thread::sleep(Duration::from_millis(20));
        }
        unsafe {
            let _ = DestroyWindow(window);
        }
        Err(Error::Failed)
    }
}

impl Drop for Open {
    fn drop(&mut self) {
        unsafe {
            let _ = CloseClipboard();
            let _ = DestroyWindow(self.0);
        }
    }
}

unsafe fn put(format: u32, bytes: &[u8]) -> Result<(), Error> {
    unsafe {
        let memory: HGLOBAL = GlobalAlloc(GMEM_MOVEABLE, bytes.len()).map_err(|_| Error::Failed)?;
        let to = GlobalLock(memory).cast::<u8>();
        if to.is_null() {
            let _ = GlobalFree(Some(memory));
            return Err(Error::Failed);
        }
        std::ptr::copy_nonoverlapping(bytes.as_ptr(), to, bytes.len());
        let _ = GlobalUnlock(memory);
        // The clipboard owns the memory once it is set.
        if SetClipboardData(format, Some(HANDLE(memory.0))).is_err() {
            let _ = GlobalFree(Some(memory));
            return Err(Error::Failed);
        }
        Ok(())
    }
}

fn empty() {
    if let Ok(_open) = Open::clipboard() {
        unsafe {
            let _ = EmptyClipboard();
        }
    }
}

impl Clipboard for SystemClipboard {
    fn copy_secret(&self, value: &str, seconds: u32) -> Result<(), Error> {
        let text = Zeroizing::new(wide(value));
        let bytes = Zeroizing::new(text.iter().flat_map(|unit| unit.to_le_bytes()).collect::<Vec<u8>>());
        let no = 0u32.to_le_bytes();
        {
            let _open = Open::clipboard()?;
            unsafe {
                EmptyClipboard().map_err(|_| Error::Failed)?;
                put(RegisterClipboardFormatW(w!("ExcludeClipboardContentFromMonitorProcessing")), &no)?;
                put(RegisterClipboardFormatW(w!("CanIncludeInClipboardHistory")), &no)?;
                put(RegisterClipboardFormatW(w!("CanUploadToCloudClipboard")), &no)?;
                put(CF_UNICODETEXT, &bytes)?;
            }
        }
        let sequence = unsafe { GetClipboardSequenceNumber() };
        let clearer = std::env::current_exe().and_then(|exe| {
            let mut command = Command::new(exe);
            command.args(["clear-clipboard", &sequence.to_string(), &seconds.to_string()]).env_clear();
            if let Some(root) = std::env::var_os("SystemRoot") {
                command.env("SystemRoot", root);
            }
            command.stdin(Stdio::null()).stdout(Stdio::null()).stderr(Stdio::null());
            // Detached, so it outlives unidy and its console.
            command.creation_flags((DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP).0).spawn()
        });
        if clearer.is_err() {
            // Nothing would take the secret off the clipboard: it does not stay.
            empty();
            return Err(Error::Failed);
        }
        Ok(())
    }
}

/// The helper's only arguments: `clear-clipboard <sequence number> <seconds>`.
pub fn clipboard_command(args: &[&str]) -> bool {
    let ["clear-clipboard", sequence, seconds] = args else { return false };
    let (Ok(sequence), Ok(seconds)) = (sequence.parse::<u32>(), seconds.parse::<u64>()) else {
        return false;
    };
    if !(1..=600).contains(&seconds) {
        return false;
    }
    std::thread::sleep(Duration::from_secs(seconds));
    if unsafe { GetClipboardSequenceNumber() } == sequence {
        empty();
    }
    true
}
