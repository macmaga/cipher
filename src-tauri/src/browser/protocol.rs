//! Messages between the extension, the relay and Cipher: a length (`u32`, little endian, as
//! browsers do), then JSON.

use crate::vault::SecretText;
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use uuid::Uuid;
use zeroize::Zeroizing;

pub const MAX_MESSAGE: usize = 65_536;

#[derive(Debug, Deserialize, Serialize)]
#[serde(tag = "type", rename_all = "snake_case", deny_unknown_fields)]
pub enum Request {
    Hello {
        #[serde(default)]
        token: Option<SecretText>,
    },
    Link {
        browser: String,
    },
    LinkStatus,
    Accounts {
        token: SecretText,
        page: String,
    },
    Fill {
        token: SecretText,
        page: String,
        id: Uuid,
    },
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    /// Said by the relay: Cipher is not running, or the option is off.
    Closed,
    Unlinked,
    Locked,
    Ready,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Refusal {
    Refused,
    TooMany,
}

/// An entry offered for a page. Never the password.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
pub struct Account {
    pub id: Uuid,
    pub title: String,
    pub username: String,
    pub url: String,
    pub exact: bool,
}

#[derive(Debug, PartialEq, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum Response {
    State {
        state: State,
    },
    LinkCode {
        code: String,
    },
    LinkWaiting,
    LinkRefused,
    Linked {
        token: SecretText,
    },
    Accounts {
        accounts: Vec<Account>,
    },
    Credentials {
        username: String,
        password: SecretText,
    },
    ConfirmInCipher,
    Error {
        code: Refusal,
    },
}

/// The next message, `None` when the other side closed cleanly between two messages.
pub fn read_message(from: &mut impl Read) -> io::Result<Option<Zeroizing<Vec<u8>>>> {
    let mut len = [0u8; 4];
    let first = loop {
        match from.read(&mut len) {
            Err(e) if e.kind() == io::ErrorKind::Interrupted => {}
            other => break other?,
        }
    };
    if first == 0 {
        return Ok(None);
    }
    from.read_exact(&mut len[first..])?;
    let len = u32::from_le_bytes(len) as usize;
    if len > MAX_MESSAGE {
        return Err(io::ErrorKind::InvalidData.into());
    }
    let mut json = Zeroizing::new(vec![0; len]);
    from.read_exact(&mut json)?;
    Ok(Some(json))
}

pub fn write_message(to: &mut impl Write, json: &[u8]) -> io::Result<()> {
    if json.len() > MAX_MESSAGE {
        return Err(io::ErrorKind::InvalidInput.into());
    }
    // One buffer, so one write: a pipe never shows half a header.
    let mut out = Zeroizing::new(Vec::with_capacity(4 + json.len()));
    out.extend_from_slice(&(json.len() as u32).to_le_bytes());
    out.extend_from_slice(json);
    to.write_all(&out)?;
    to.flush()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn framed(json: &[u8]) -> Vec<u8> {
        let mut out = Vec::new();
        write_message(&mut out, json).unwrap();
        out
    }

    #[test]
    fn messages_roundtrip() {
        let mut bytes = framed(b"{\"type\":\"link_status\"}");
        assert_eq!(bytes[..4], 22u32.to_le_bytes());
        bytes.extend(framed(b"{}"));
        let mut from = &bytes[..];
        let first = read_message(&mut from).unwrap().unwrap();
        assert!(matches!(
            serde_json::from_slice(&first),
            Ok(Request::LinkStatus)
        ));
        assert_eq!(**read_message(&mut from).unwrap().unwrap(), *b"{}");
        assert!(read_message(&mut from).unwrap().is_none());
    }

    #[test]
    fn oversized_length_is_refused_before_allocating() {
        for len in [MAX_MESSAGE as u32 + 1, u32::MAX] {
            assert!(read_message(&mut &len.to_le_bytes()[..]).is_err());
        }
        assert!(write_message(&mut Vec::new(), &vec![b' '; MAX_MESSAGE + 1]).is_err());
        assert!(read_message(&mut &framed(&vec![b' '; MAX_MESSAGE])[..]).is_ok());
    }

    #[test]
    fn truncated_message_is_an_error() {
        let bytes = framed(b"{\"type\":\"link_status\"}");
        for end in 1..bytes.len() {
            assert!(read_message(&mut &bytes[..end]).is_err(), "{end}");
        }
    }

    #[test]
    fn clean_end_is_none() {
        assert!(read_message(&mut &b""[..]).unwrap().is_none());
    }

    #[test]
    fn unknown_type_or_field_is_refused() {
        for json in [
            r#"{"type":"export"}"#,
            r#"{"type":"hello","path":"x"}"#,
            r#"{"type":"fill","token":"t","page":"p"}"#,
            r#"{"type":"fill","token":"t","page":"p","id":"1"}"#,
            "[]",
            "",
        ] {
            assert!(serde_json::from_str::<Request>(json).is_err(), "{json}");
        }
        assert!(serde_json::from_str::<Request>(r#"{"type":"hello"}"#).is_ok());
    }

    #[test]
    fn debug_never_shows_token_or_password() {
        let ask: Request =
            serde_json::from_str(r#"{"type":"accounts","token":"s3cret","page":"p"}"#).unwrap();
        assert!(!format!("{ask:?}").contains("s3cret"));
        let answer = Response::Credentials {
            username: "u".into(),
            password: SecretText::new("s3cret"),
        };
        assert!(!format!("{answer:?}").contains("s3cret"));
        assert_eq!(
            serde_json::to_string(&answer).unwrap(),
            r#"{"type":"credentials","username":"u","password":"s3cret"}"#
        );
    }
}
