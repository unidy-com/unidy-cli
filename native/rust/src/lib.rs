//! unidy's helper on Windows and Linux (native/PROTOCOL.md): the keychain, the key and the
//! clipboard, behind one JSON line per request on stdin. The macOS helper is native/darwin.

mod handler;
mod soft_keys;

#[cfg(target_os = "linux")]
pub mod linux;
#[cfg(windows)]
pub mod windows;

#[cfg(test)]
mod memory;
#[cfg(all(test, any(windows, target_os = "linux")))]
mod real;
#[cfg(test)]
mod vectors;

pub use handler::{Account, Clipboard, Error, Handler, Items, Keys, MAX_LINE, serve};
pub use soft_keys::SoftwareKeys;
