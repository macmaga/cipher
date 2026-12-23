//! Filling passwords in the browser: what the extension may ask, and what Cipher answers.
//!
//! The extension talks to a small relay (`cipher-bridge`), which talks to Cipher over a local
//! channel. Everything is decided here: which browser is linked, which entry belongs to a page.

pub mod links;
pub mod protocol;
pub mod service;
pub mod site;
