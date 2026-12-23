//! The relay's loop: one request from the browser, one answer.

use super::protocol::{read_message, write_message};
use serde::Deserialize;
use std::io::{self, Read, Write};
use zeroize::Zeroizing;

const CLOSED: &[u8] = br#"{"type":"state","state":"closed"}"#;
const OPENED: &[u8] = br#"{"type":"opened"}"#;

/// Relays until the browser closes `input`. `connect` reaches Cipher, `open` starts it.
pub fn run<C: Read + Write>(
    input: &mut impl Read,
    output: &mut impl Write,
    connect: impl Fn() -> io::Result<C>,
    open: impl Fn() -> io::Result<()>,
) -> io::Result<()> {
    let mut cipher = None;
    while let Some(request) = read_message(input)? {
        if asks_to_open(&request) {
            write_message(output, if open().is_ok() { OPENED } else { CLOSED })?;
            continue;
        }
        match exchange(&mut cipher, &connect, &request) {
            Some(answer) => write_message(output, &answer)?,
            None => write_message(output, CLOSED)?,
        }
    }
    Ok(())
}

/// Asks Cipher. A connection left from before may be dead (Cipher restarted): tried once more on
/// a new one.
fn exchange<C: Read + Write>(
    cipher: &mut Option<C>,
    connect: &impl Fn() -> io::Result<C>,
    request: &[u8],
) -> Option<Zeroizing<Vec<u8>>> {
    loop {
        let fresh = cipher.is_none();
        let mut pipe = match cipher.take() {
            Some(pipe) => pipe,
            None => connect().ok()?,
        };
        let answer = write_message(&mut pipe, request).and_then(|()| read_message(&mut pipe));
        if let Ok(Some(answer)) = answer {
            *cipher = Some(pipe);
            return Some(answer);
        }
        if fresh {
            return None;
        }
    }
}

fn asks_to_open(request: &[u8]) -> bool {
    #[derive(Deserialize)]
    struct Kind {
        r#type: String,
    }
    serde_json::from_slice::<Kind>(request).is_ok_and(|kind| kind.r#type == "open")
}

/// Standard input and output are read and written directly: the usual buffers of Rust would keep
/// copies of passwords.
#[cfg(windows)]
pub fn run_for_browser() -> io::Result<()> {
    use std::fs::File;
    use std::os::windows::io::AsHandle;
    let mut input = File::from(io::stdin().as_handle().try_clone_to_owned()?);
    let mut output = File::from(io::stdout().as_handle().try_clone_to_owned()?);
    let name = super::channel::name()?;
    run(
        &mut input,
        &mut output,
        || super::channel::connect(&name),
        open_cipher,
    )
}

/// Only Windows has the channel for now.
#[cfg(not(windows))]
pub fn run_for_browser() -> io::Result<()> {
    Err(io::ErrorKind::Unsupported.into())
}

/// The relay installed beside this Cipher.
pub fn program() -> io::Result<std::path::PathBuf> {
    let name = format!("cipher-bridge{}", std::env::consts::EXE_SUFFIX);
    Ok(std::env::current_exe()?.with_file_name(name))
}

/// Starts the Cipher installed beside the relay. Already running, it only shows its window.
#[cfg(windows)]
fn open_cipher() -> io::Result<()> {
    use std::os::windows::process::CommandExt;
    use std::process::{Command, Stdio};
    /// Browsers end everything the relay started when they close, unless it left their group.
    const CREATE_BREAKAWAY_FROM_JOB: u32 = 0x0100_0000;
    let program = std::env::current_exe()?.with_file_name("cipher.exe");
    let start = |flags| {
        Command::new(&program)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(flags)
            .spawn()
    };
    // Refused when the group does not allow it.
    start(CREATE_BREAKAWAY_FROM_JOB).or_else(|_| start(0))?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::{Cell, RefCell};
    use std::rc::Rc;

    fn framed(messages: &[&str]) -> Vec<u8> {
        let mut out = Vec::new();
        for m in messages {
            write_message(&mut out, m.as_bytes()).unwrap();
        }
        out
    }

    fn answers(mut bytes: &[u8]) -> Vec<String> {
        let mut out = Vec::new();
        while let Some(m) = read_message(&mut bytes).unwrap() {
            out.push(String::from_utf8(m.to_vec()).unwrap());
        }
        out
    }

    /// Plays Cipher: gives its answers in order, then looks closed.
    struct Fake {
        answers: io::Cursor<Vec<u8>>,
        asked: Rc<RefCell<Vec<u8>>>,
    }
    impl Read for Fake {
        fn read(&mut self, buf: &mut [u8]) -> io::Result<usize> {
            self.answers.read(buf)
        }
    }
    impl Write for Fake {
        fn write(&mut self, buf: &[u8]) -> io::Result<usize> {
            self.asked.borrow_mut().extend_from_slice(buf);
            Ok(buf.len())
        }
        fn flush(&mut self) -> io::Result<()> {
            Ok(())
        }
    }

    fn no_open() -> io::Result<()> {
        panic!("must not open Cipher")
    }

    #[test]
    fn relay_forwards_a_request_and_its_answer() {
        let asked = Rc::new(RefCell::new(Vec::new()));
        let mut out = Vec::new();
        run(
            &mut &framed(&["q1", "q2"])[..],
            &mut out,
            || {
                Ok(Fake {
                    answers: io::Cursor::new(framed(&["a1", "a2"])),
                    asked: asked.clone(),
                })
            },
            no_open,
        )
        .unwrap();
        assert_eq!(answers(&out), ["a1", "a2"]);
        assert_eq!(answers(&asked.borrow()), ["q1", "q2"]);
    }

    #[test]
    fn relay_answers_closed_without_cipher() {
        let mut out = Vec::new();
        let connect = || Err::<Fake, _>(io::ErrorKind::NotFound.into());
        run(&mut &framed(&["q1", "q2"])[..], &mut out, connect, no_open).unwrap();
        assert_eq!(answers(&out), [r#"{"type":"state","state":"closed"}"#; 2]);
    }

    #[test]
    fn relay_reconnects_when_cipher_was_restarted() {
        let times = Cell::new(0);
        let connect = || {
            times.set(times.get() + 1);
            let left = framed(&[["a1"], ["a2"]][times.get() - 1]);
            Ok(Fake {
                answers: io::Cursor::new(left),
                asked: Rc::default(),
            })
        };
        let mut out = Vec::new();
        run(&mut &framed(&["q1", "q2"])[..], &mut out, connect, no_open).unwrap();
        assert_eq!(answers(&out), ["a1", "a2"]);
        assert_eq!(times.get(), 2);
    }

    #[test]
    fn open_starts_cipher_and_is_not_forwarded() {
        let opened = Cell::new(0);
        let mut out = Vec::new();
        run(
            &mut &framed(&[r#"{"type":"open"}"#])[..],
            &mut out,
            || -> io::Result<Fake> { panic!("must not be forwarded") },
            || {
                opened.set(opened.get() + 1);
                Ok(())
            },
        )
        .unwrap();
        assert_eq!(
            (opened.get(), answers(&out)),
            (1, vec![r#"{"type":"opened"}"#.to_string()])
        );
    }

    #[test]
    fn relay_stops_on_a_damaged_message() {
        let mut out = Vec::new();
        let connect = || Err::<Fake, _>(io::ErrorKind::NotFound.into());
        assert!(run(&mut &[9u8, 0, 0, 0, 1][..], &mut out, connect, no_open).is_err());
        assert!(out.is_empty());
    }
}
