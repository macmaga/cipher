//! Filling passwords in the browser: what the extension may ask, and what Cipher answers.
//!
//! The extension talks to a small relay (`cipher-bridge`), which talks to Cipher over a local
//! channel. Everything is decided here: which browser is linked, which entry belongs to a page.

pub mod channel;
pub mod commands;
pub mod links;
pub mod protocol;
pub mod registration;
pub mod relay;
pub mod service;
pub mod site;
pub mod switch;

/// Name of the relay for browsers, and first part of the channel name. The test mode has its own:
/// its extension can never reach a real vault.
#[cfg(not(feature = "admin-test"))]
pub const HOST_NAME: &str = "com.macmaga.cipher";
#[cfg(feature = "admin-test")]
pub const HOST_NAME: &str = "com.macmaga.cipher.test";
