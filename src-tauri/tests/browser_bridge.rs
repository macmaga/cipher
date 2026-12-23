//! The relay program itself, as a browser starts it.
#![cfg(windows)]

use cipher_lib::browser::protocol::{read_message, write_message};
use std::process::{Command, Stdio};

#[test]
fn relay_answers_then_stops_when_the_browser_closes_its_input() {
    let mut relay = Command::new(env!("CARGO_BIN_EXE_cipher-bridge"))
        .arg("chrome-extension://test/")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    let mut input = relay.stdin.take().unwrap();
    let mut output = relay.stdout.take().unwrap();
    for _ in 0..2 {
        write_message(&mut input, br#"{"type":"hello"}"#).unwrap();
        let answer = read_message(&mut output).unwrap().unwrap();
        let answer = String::from_utf8(answer.to_vec()).unwrap();
        // "unlinked" when Cipher happens to be running on this computer.
        assert!(
            answer.contains("\"closed\"") || answer.contains("\"unlinked\""),
            "{answer}"
        );
    }
    drop(input);
    assert!(relay.wait().unwrap().success());
}
