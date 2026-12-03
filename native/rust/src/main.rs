//! `unidy-helper`: started by unidy with no argument, it answers the protocol on stdin and stdout
//! until stdin closes. With `serve-clipboard` or `clear-clipboard` and numbers only, it is the
//! detached copy that takes a copied secret off the clipboard.
use std::process::ExitCode;

#[cfg(target_os = "linux")]
use unidy_helper::linux as platform;
#[cfg(windows)]
use unidy_helper::windows as platform;

#[cfg(any(target_os = "linux", windows))]
fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    let args: Vec<&str> = args.iter().map(String::as_str).collect();
    if args.is_empty() {
        platform::harden();
        let mut handler = platform::handler();
        let served = unidy_helper::serve(&mut handler, std::io::stdin().lock(), std::io::stdout().lock());
        return if served.is_ok() { ExitCode::SUCCESS } else { ExitCode::FAILURE };
    }
    if platform::clipboard_command(&args) {
        ExitCode::SUCCESS
    } else {
        ExitCode::from(2)
    }
}

#[cfg(not(any(target_os = "linux", windows)))]
fn main() -> ExitCode {
    eprintln!("unidy-helper is for Windows and Linux; the macOS helper is native/darwin.");
    ExitCode::from(2)
}
