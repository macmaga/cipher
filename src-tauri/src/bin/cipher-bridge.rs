//! The relay started by a browser for the Cipher extension: passes messages between the browser
//! (standard input and output) and Cipher. It keeps nothing and never opens the vault.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    let _ = cipher_lib::browser::relay::run_for_browser();
}
