//! Linux: the Secret Service for items, software keys kept in it, and the clipboard owned by a
//! detached copy of the helper for the seconds asked.
use std::collections::HashMap;
use std::io::{Read, Write};
use std::os::unix::process::CommandExt;
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};

use arboard::SetExtLinux;
use secret_service::EncryptionType;
use secret_service::blocking::{Collection, SecretService};
use zeroize::Zeroizing;

use crate::{Account, Clipboard, Error, Handler, Items, SoftwareKeys};

/// What the helper keeps of the environment for its clipboard copy: where the display is, nothing else.
const DISPLAY: [&str; 4] = ["DISPLAY", "WAYLAND_DISPLAY", "XDG_RUNTIME_DIR", "XAUTHORITY"];
const APPLICATION: &str = "com.unidy.cli";

/// No core dump of a process that holds secrets, nor of unidy, which started it; no other
/// program of the person's reads this one's memory.
pub fn harden() {
    let none = libc::rlimit { rlim_cur: 0, rlim_max: 0 };
    unsafe {
        libc::prctl(libc::PR_SET_DUMPABLE, 0);
        libc::setrlimit(libc::RLIMIT_CORE, &none);
        libc::prlimit(libc::getppid(), libc::RLIMIT_CORE, &none, std::ptr::null_mut());
    }
}

pub fn handler() -> Handler {
    let account = Account {
        elevated: unsafe { libc::geteuid() } == 0,
        service: false,
    };
    let items = SecretItems::connect();
    let keychain = items.as_ref().is_some_and(SecretItems::available);
    let items: Box<dyn Items> = match items {
        Some(items) => Box::new(items),
        None => Box::new(NoItems),
    };
    Handler::new("linux", keychain, account, items, Box::new(SoftwareKeys), Box::new(Selection))
}

struct NoItems;

impl Items for NoItems {
    fn set(&self, _: &str, _: &[u8]) -> Result<(), Error> {
        Err(Error::Unavailable)
    }
    fn get(&self, _: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
        Err(Error::Unavailable)
    }
    fn delete(&self, _: &str) -> Result<(), Error> {
        Err(Error::Unavailable)
    }
}

/// The person's default keyring, over a session whose secrets travel encrypted on the bus.
pub struct SecretItems {
    service: SecretService<'static>,
}

impl SecretItems {
    pub fn connect() -> Option<Self> {
        SecretService::connect(EncryptionType::Dh).ok().map(|service| SecretItems { service })
    }

    /// Whether the person has a default keyring, locked or not: asking this opens no window.
    fn available(&self) -> bool {
        self.service.get_default_collection().is_ok()
    }

    /// The default keyring, unlocked: locked, the keyring asks the person for its password.
    fn collection(&self) -> Result<Collection<'_>, Error> {
        let collection = self.service.get_default_collection().map_err(|_| Error::Unavailable)?;
        if collection.is_locked().map_err(|_| Error::Unavailable)? {
            collection.unlock().map_err(|_| Error::Denied)?;
        }
        Ok(collection)
    }
}

fn attributes(name: &str) -> HashMap<&str, &str> {
    HashMap::from([("application", APPLICATION), ("name", name)])
}

impl Items for SecretItems {
    fn set(&self, name: &str, value: &[u8]) -> Result<(), Error> {
        self.collection()?
            .create_item(&format!("Unidy ({name})"), attributes(name), value, true, "application/octet-stream")
            .map(|_| ())
            .map_err(|_| Error::Failed)
    }

    fn get(&self, name: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
        let collection = self.collection()?;
        let found = collection.search_items(attributes(name)).map_err(|_| Error::Failed)?;
        let item = found.first().ok_or(Error::NotFound)?;
        item.get_secret().map(Zeroizing::new).map_err(|_| Error::Failed)
    }

    fn delete(&self, name: &str) -> Result<(), Error> {
        let collection = self.collection()?;
        let found = collection.search_items(attributes(name)).map_err(|_| Error::Failed)?;
        found.first().ok_or(Error::NotFound)?.delete().map_err(|_| Error::Failed)
    }
}

/// The clipboard: a detached copy of the helper owns the selection, marked as a password so
/// clipboard managers keep no history of it, and exits after the seconds asked, which leaves the
/// clipboard empty. The secret reaches it on its stdin, never in its arguments.
pub struct Selection;

impl Clipboard for Selection {
    fn copy_secret(&self, value: &str, seconds: u32) -> Result<(), Error> {
        // No display or no clipboard protocol this helper speaks (a Wayland compositor without
        // data control): unidy then offers to print the value instead.
        arboard::Clipboard::new().map_err(|_| Error::Unavailable)?;
        let exe = std::env::current_exe().map_err(|_| Error::Failed)?;
        let mut command = Command::new(exe);
        command.args(["serve-clipboard", &seconds.to_string()]).env_clear();
        for name in DISPLAY {
            if let Some(v) = std::env::var_os(name) {
                command.env(name, v);
            }
        }
        command.stdin(Stdio::piped()).stdout(Stdio::null()).stderr(Stdio::null());
        // Its own session, so it outlives unidy and the terminal's signals.
        unsafe {
            command.pre_exec(|| {
                libc::setsid();
                Ok(())
            });
        }
        let mut child = command.spawn().map_err(|_| Error::Failed)?;
        let sent = child.stdin.take().ok_or(Error::Failed)?.write_all(value.as_bytes());
        sent.map_err(|_| Error::Failed)
    }
}

/// `unidy-helper serve-clipboard <seconds>`: reads the secret on stdin and owns the clipboard
/// until the time is up or something else is copied.
pub fn serve_clipboard(seconds: u64) -> Result<(), Error> {
    harden();
    let mut value = Zeroizing::new(String::new());
    std::io::stdin().read_to_string(&mut value).map_err(|_| Error::BadRequest)?;
    let deadline = Instant::now() + Duration::from_secs(seconds);
    let mut clipboard = arboard::Clipboard::new().map_err(|_| Error::Unavailable)?;
    clipboard
        .set()
        .exclude_from_history()
        .wait_until(deadline)
        .text(value.as_str())
        .map_err(|_| Error::Failed)?;
    // Where setting does not wait (Wayland), the selection lives while this process does.
    std::thread::sleep(deadline.saturating_duration_since(Instant::now()));
    drop(clipboard);
    Ok(())
}

/// The helper's only arguments: `serve-clipboard <seconds>`.
pub fn clipboard_command(args: &[&str]) -> bool {
    match args {
        ["serve-clipboard", seconds] => seconds.parse::<u64>().is_ok_and(|s| (1..=600).contains(&s) && serve_clipboard(s).is_ok()),
        _ => false,
    }
}
