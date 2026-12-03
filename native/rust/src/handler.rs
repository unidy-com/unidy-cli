use std::io::{BufRead, Read, Write};

use base64::Engine;
use base64::engine::general_purpose::{STANDARD, URL_SAFE_NO_PAD};
use serde_json::{Map, Value, json};
use zeroize::Zeroizing;

pub const PROTOCOL: i64 = 1;
/// A request line longer than this is refused.
pub const MAX_LINE: usize = 1 << 20;

/// The codes an answer carries (native/PROTOCOL.md); never a system message.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    NotFound,
    Exists,
    Denied,
    Unavailable,
    BadRequest,
    Failed,
}

impl Error {
    pub fn code(self) -> &'static str {
        match self {
            Error::NotFound => "not_found",
            Error::Exists => "exists",
            Error::Denied => "denied",
            Error::Unavailable => "unavailable",
            Error::BadRequest => "bad_request",
            Error::Failed => "failed",
        }
    }
}

/// Where items are kept: the Credential Manager, the Secret Service, or memory in tests. Names are
/// within unidy's own space.
pub trait Items {
    fn set(&self, name: &str, value: &[u8]) -> Result<(), Error>;
    fn get(&self, name: &str) -> Result<Zeroizing<Vec<u8>>, Error>;
    fn delete(&self, name: &str) -> Result<(), Error>;
}

/// The P-256 keys. `make` answers what is kept to use the key again: the name of a key the TPM or
/// the system's key store holds, or the software key itself.
pub trait Keys {
    /// Whether keys are made in hardware here.
    fn hardware(&self) -> bool;
    fn make(&self) -> Result<Zeroizing<Vec<u8>>, Error>;
    /// Whether this kept key lives in hardware (a TPM may refuse one key and fall back).
    fn in_hardware(&self, kept: &[u8]) -> bool;
    /// The public key, 65 bytes, 0x04 ‖ x ‖ y.
    fn public_key(&self, kept: &[u8]) -> Result<Vec<u8>, Error>;
    /// ES256 over `message`: raw r ‖ s, 64 bytes.
    fn sign(&self, kept: &[u8], message: &[u8]) -> Result<Vec<u8>, Error>;
    /// Removes a key the system holds; a software key goes with its item.
    fn forget(&self, kept: &[u8]);
}

pub trait Clipboard {
    /// Copies a secret kept from clipboard history and other devices, and has it gone after
    /// `seconds` if the clipboard still holds it.
    fn copy_secret(&self, value: &str, seconds: u32) -> Result<(), Error>;
}

/// Who the helper runs as: unidy refuses an administrator's or root's run unless told, and a
/// service account's always.
#[derive(Debug, Clone, Copy, Default)]
pub struct Account {
    pub elevated: bool,
    pub service: bool,
}

/// Answers one request of the protocol. On Windows and Linux nothing is approved here: changes are
/// approved in the Unidy app (FUNCTIONAL §104), so `approval.*` and `approve` answer unavailable,
/// and no item or key asks for the person's presence yet.
pub struct Handler {
    pub platform: &'static str,
    pub keychain: bool,
    pub account: Account,
    pub items: Box<dyn Items>,
    pub keys: Box<dyn Keys>,
    pub clipboard: Box<dyn Clipboard>,
    /// Once set by `restrict`, every name must start with it and the clipboard is closed, for as
    /// long as this helper runs: unidy mcp's own helper.
    prefix: Option<String>,
}

impl Handler {
    pub fn new(platform: &'static str, keychain: bool, account: Account, items: Box<dyn Items>, keys: Box<dyn Keys>, clipboard: Box<dyn Clipboard>) -> Self {
        Handler {
            platform,
            keychain,
            account,
            items,
            keys,
            clipboard,
            prefix: None,
        }
    }

    pub fn answer(&mut self, line: &[u8]) -> String {
        let request = match serde_json::from_slice::<Value>(line) {
            Ok(Value::Object(fields)) => fields,
            _ => return refused(Value::Null),
        };
        let Some(id) = request.get("id").and_then(Value::as_i64) else {
            return refused(Value::Null);
        };
        let r = Request(request);
        match self.handle(&r) {
            Ok(mut result) => {
                result.insert("id".into(), json!(id));
                result.insert("ok".into(), json!(true));
                Value::Object(result).to_string()
            }
            Err(e) => json!({"id": id, "ok": false, "error": e.code()}).to_string(),
        }
    }

    fn handle(&mut self, r: &Request) -> Result<Map<String, Value>, Error> {
        let op = r.string("op")?;
        let named = op.starts_with("item.") || op.starts_with("key.") || op.starts_with("approval") || op == "approve";
        // The restriction answers first, whatever this computer offers.
        if named && self.prefix.is_some() {
            self.allowed(&r.name()?)?;
        }
        if named && !self.keychain {
            return Err(Error::Unavailable);
        }
        let none = Map::new;
        match op {
            "restrict" => {
                let wanted = r.string("prefix")?;
                let stem = wanted.strip_suffix('.').unwrap_or("");
                if self.prefix.is_some() || !plain(stem) {
                    return Err(Error::BadRequest);
                }
                self.prefix = Some(wanted.to_owned());
                Ok(none())
            }
            "hello" => Ok(object(json!({
                "protocol": PROTOCOL,
                "platform": self.platform,
                "keychain": self.keychain,
                "hardwareKeys": self.keys.hardware(),
                "presence": false,
                "approvals": false,
                "elevated": self.account.elevated,
                "serviceAccount": self.account.service,
            }))),
            "item.set" => {
                let name = self.allowed(&r.name()?)?;
                let value = r.bytes("value")?;
                if r.flag("presence") {
                    return Err(Error::Unavailable);
                }
                self.items.set(&item(&name), &value)?;
                Ok(none())
            }
            "item.get" => {
                let name = self.allowed(&r.name()?)?;
                r.optional_string("reason")?;
                let value = self.items.get(&item(&name))?;
                Ok(object(json!({"value": STANDARD.encode(&*value)})))
            }
            "item.delete" => {
                self.items.delete(&item(&self.allowed(&r.name()?)?))?;
                Ok(none())
            }
            "key.create" => {
                let name = self.allowed(&r.name()?)?;
                if r.flag("presence") {
                    return Err(Error::Unavailable);
                }
                match self.items.get(&key(&name)) {
                    Ok(_) => return Err(Error::Exists),
                    Err(Error::NotFound) => {}
                    Err(e) => return Err(e),
                }
                let kept = self.keys.make()?;
                let made = self.keys.public_key(&kept).and_then(|point| self.items.set(&key(&name), &kept).map(|()| point));
                match made {
                    Ok(point) => describe(&point, self.keys.in_hardware(&kept)),
                    Err(e) => {
                        // A key that cannot be kept is not left behind.
                        self.keys.forget(&kept);
                        Err(e)
                    }
                }
            }
            "key.public" => {
                // From the key itself, never from a copy another program could rewrite.
                let kept = self.items.get(&key(&self.allowed(&r.name()?)?))?;
                describe(&self.keys.public_key(&kept)?, self.keys.in_hardware(&kept))
            }
            "key.sign" => {
                let name = self.allowed(&r.name()?)?;
                r.optional_string("reason")?;
                let message = r.bytes("message")?;
                let kept = self.items.get(&key(&name))?;
                let signature = self.keys.sign(&kept, &message)?;
                Ok(object(json!({"signature": URL_SAFE_NO_PAD.encode(signature)})))
            }
            "key.delete" => {
                let name = self.allowed(&r.name()?)?;
                let kept = self.items.get(&key(&name))?;
                self.keys.forget(&kept);
                self.items.delete(&key(&name))?;
                Ok(none())
            }
            "approval.create" | "approval.public" | "approval.delete" | "approve" => Err(Error::Unavailable),
            "clipboard.copy" => {
                if self.prefix.is_some() {
                    return Err(Error::BadRequest);
                }
                let seconds = r.0.get("clearAfterSeconds").and_then(Value::as_u64).filter(|s| (1..=600).contains(s));
                let Some(seconds) = seconds else { return Err(Error::BadRequest) };
                let bytes = r.bytes("value")?;
                let value = std::str::from_utf8(&bytes).map_err(|_| Error::BadRequest)?;
                self.clipboard.copy_secret(value, seconds as u32)?;
                Ok(none())
            }
            _ => Err(Error::BadRequest),
        }
    }

    fn allowed(&self, name: &str) -> Result<String, Error> {
        match &self.prefix {
            Some(prefix) if !name.starts_with(prefix.as_str()) => Err(Error::BadRequest),
            _ => Ok(name.to_owned()),
        }
    }
}

fn refused(id: Value) -> String {
    json!({"id": id, "ok": false, "error": Error::BadRequest.code()}).to_string()
}

fn object(v: Value) -> Map<String, Value> {
    match v {
        Value::Object(m) => m,
        _ => Map::new(),
    }
}

fn item(name: &str) -> String {
    format!("item:{name}")
}
fn key(name: &str) -> String {
    format!("key:{name}")
}
/// A public key as the x and y of a JWK (RFC 7518), and whether it lives in hardware.
fn describe(point: &[u8], hardware: bool) -> Result<Map<String, Value>, Error> {
    if point.len() != 65 || point[0] != 4 {
        return Err(Error::Failed);
    }
    Ok(object(json!({
        "kty": "EC", "crv": "P-256",
        "x": URL_SAFE_NO_PAD.encode(&point[1..33]), "y": URL_SAFE_NO_PAD.encode(&point[33..65]),
        "hardware": hardware,
    })))
}

/// Names are short and plain, so no request reaches another program's items.
pub(crate) fn plain(v: &str) -> bool {
    !v.is_empty() && v.len() <= 64 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_.".contains(&b))
}

struct Request(Map<String, Value>);

impl Request {
    fn string(&self, k: &str) -> Result<&str, Error> {
        match self.0.get(k) {
            Some(Value::String(s)) if !s.is_empty() => Ok(s),
            _ => Err(Error::BadRequest),
        }
    }

    fn optional_string(&self, k: &str) -> Result<Option<&str>, Error> {
        if self.0.contains_key(k) { self.string(k).map(Some) } else { Ok(None) }
    }

    fn name(&self) -> Result<String, Error> {
        let v = self.string("name")?;
        if plain(v) { Ok(v.to_owned()) } else { Err(Error::BadRequest) }
    }

    fn bytes(&self, k: &str) -> Result<Zeroizing<Vec<u8>>, Error> {
        match self.0.get(k) {
            Some(Value::String(s)) => STANDARD.decode(s).map(Zeroizing::new).map_err(|_| Error::BadRequest),
            _ => Err(Error::BadRequest),
        }
    }

    fn flag(&self, k: &str) -> bool {
        self.0.get(k).and_then(Value::as_bool).unwrap_or(false)
    }
}

/// One request per line on `input`, one answer per line on `output`, until the input closes.
pub fn serve(handler: &mut Handler, mut input: impl BufRead, mut output: impl Write) -> std::io::Result<()> {
    let mut line = Zeroizing::new(Vec::new());
    loop {
        line.clear();
        if (&mut input).take(MAX_LINE as u64 + 1).read_until(b'\n', &mut line)? == 0 {
            return Ok(());
        }
        let whole = line.ends_with(b"\n");
        let answer = if line.len() - usize::from(whole) > MAX_LINE {
            // Too long: the rest of the line is read and dropped.
            while !line.ends_with(b"\n") {
                line.clear();
                if (&mut input).take(MAX_LINE as u64).read_until(b'\n', &mut line)? == 0 {
                    break;
                }
            }
            refused(Value::Null)
        } else {
            handler.answer(line.strip_suffix(b"\n").unwrap_or(&line))
        };
        writeln!(output, "{answer}")?;
        output.flush()?;
    }
}
