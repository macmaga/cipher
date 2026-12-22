//! Recovery key: 160 random bits from the OS, shown once as Crockford base32.
//!
//! This module only generates, prints and parses the key. The cryptographic use (wrapping the
//! DEK) is in `format.rs`. The key is wiped on drop and never shown by `Debug`.

use crate::vault::SecretText;
use zeroize::Zeroizing;

pub const RECOVERY_KEY_LEN: usize = 20;
/// Characters shown (without the dashes): 160 bits / 5 bits per character.
const TEXT_LEN: usize = 32;
const GROUP_LEN: usize = 4;
/// Characters the user types back to prove the key was written down (the last two groups).
pub const CHECK_LEN: usize = 8;
/// Crockford base32: no I, L, O or U.
const ALPHABET: &[u8; 32] = b"0123456789ABCDEFGHJKMNPQRSTVWXYZ";

#[derive(Clone)]
pub struct RecoveryKey(Box<Zeroizing<[u8; RECOVERY_KEY_LEN]>>);

impl std::fmt::Debug for RecoveryKey {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("RecoveryKey(***)")
    }
}

impl RecoveryKey {
    pub fn generate() -> Self {
        let mut key = Box::new(Zeroizing::new([0u8; RECOVERY_KEY_LEN]));
        getrandom::fill(&mut key[..]).expect("operating system RNG unavailable");
        Self(key)
    }

    pub fn as_bytes(&self) -> &[u8] {
        &self.0[..]
    }

    /// `XXXX-XXXX-…`, 8 groups of 4 characters.
    pub fn to_text(&self) -> SecretText {
        let symbols = self.symbols();
        // Full capacity up front: a growing String would leave unwiped copies behind.
        let mut out = String::with_capacity(TEXT_LEN + TEXT_LEN / GROUP_LEN);
        for (i, group) in symbols.chunks(GROUP_LEN).enumerate() {
            if i > 0 {
                out.push('-');
            }
            out.extend(group.iter().map(|b| char::from(*b)));
        }
        SecretText::new(out)
    }

    /// The 32 base32 characters: each 5 bytes (40 bits) give 8 characters.
    fn symbols(&self) -> Zeroizing<Vec<u8>> {
        let mut out = Zeroizing::new(Vec::with_capacity(TEXT_LEN));
        for chunk in self.0.chunks(5) {
            let bits = chunk.iter().fold(0u64, |acc, b| (acc << 8) | u64::from(*b));
            for i in (0..8).rev() {
                let index = ((bits >> (5 * i)) & 0x1f) as usize;
                out.extend(ALPHABET.get(index));
            }
        }
        out
    }

    /// Reads a typed or pasted key: case and separators (see `is_noise`) are ignored, `O` reads as 0, `I`/`L` as 1.
    pub fn parse(text: &str) -> Option<Self> {
        let symbols = normalize(text, TEXT_LEN)?;
        let mut key = Box::new(Zeroizing::new([0u8; RECOVERY_KEY_LEN]));
        for (dst, chunk) in key.chunks_mut(5).zip(symbols.chunks(8)) {
            let mut bits = 0u64;
            for symbol in chunk {
                let value = ALPHABET.iter().position(|a| a == symbol)?;
                bits = (bits << 5) | value as u64;
            }
            for (byte, shift) in dst.iter_mut().zip([32u32, 24, 16, 8, 0]) {
                *byte = (bits >> shift) as u8;
            }
        }
        Some(Self(key))
    }

    /// True when `typed` is the last two groups of this key, or the whole key (pasted).
    pub fn check_matches(&self, typed: &str) -> bool {
        use subtle::ConstantTimeEq;
        if let Some(whole) = Self::parse(typed) {
            return bool::from(whole.as_bytes().ct_eq(self.as_bytes()));
        }
        let symbols = self.symbols();
        match (
            normalize(typed, CHECK_LEN),
            symbols.get(TEXT_LEN - CHECK_LEN..),
        ) {
            (Some(typed), Some(expected)) => bool::from(typed.as_slice().ct_eq(expected)),
            _ => false,
        }
    }
}

/// Characters a copy-paste may add around or between the groups: spaces, line breaks, any kind of
/// dash (word processors replace them), zero-width marks.
fn is_noise(c: char) -> bool {
    c.is_whitespace()
        || c.is_control()
        || matches!(c, '-' | '\u{ad}' | '\u{2010}'..='\u{2015}' | '\u{2212}')
        || matches!(c, '\u{200b}'..='\u{200f}' | '\u{2060}' | '\u{feff}')
}

/// Exactly `len` alphabet characters from what the user typed, or `None`.
fn normalize(text: &str, len: usize) -> Option<Zeroizing<Vec<u8>>> {
    let mut out = Zeroizing::new(Vec::with_capacity(len));
    for c in text.chars().filter(|c| !is_noise(*c)) {
        let symbol = match c.to_ascii_uppercase() {
            'O' => b'0',
            'I' | 'L' => b'1',
            other => u8::try_from(other).ok()?,
        };
        if out.len() == len || !ALPHABET.contains(&symbol) {
            return None;
        }
        out.push(symbol);
    }
    (out.len() == len).then_some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(bytes: [u8; RECOVERY_KEY_LEN]) -> RecoveryKey {
        RecoveryKey(Box::new(Zeroizing::new(bytes)))
    }

    #[test]
    fn text_has_eight_groups_of_four() {
        let text = RecoveryKey::generate().to_text();
        let groups: Vec<&str> = text.expose().split('-').collect();
        assert_eq!(groups.len(), 8);
        for g in groups {
            assert_eq!(g.len(), 4);
            assert!(g.bytes().all(|b| ALPHABET.contains(&b)), "{g}");
        }
    }

    #[test]
    fn known_encodings() {
        assert_eq!(
            key([0; RECOVERY_KEY_LEN]).to_text().expose(),
            "0000-0000-0000-0000-0000-0000-0000-0000"
        );
        assert_eq!(
            key([0xff; RECOVERY_KEY_LEN]).to_text().expose(),
            "ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ-ZZZZ"
        );
        // 00000 00100 01000 01100 10000 10100 11000 11100 | repeated bit groups, by hand.
        let mut b = [0u8; RECOVERY_KEY_LEN];
        b[..5].copy_from_slice(&[0x01, 0x10, 0xc8, 0x53, 0x1c]);
        assert!(key(b).to_text().expose().starts_with("048C-GMRW-0000"));
    }

    #[test]
    fn parse_roundtrips() {
        for _ in 0..50 {
            let k = RecoveryKey::generate();
            let back = RecoveryKey::parse(k.to_text().expose()).unwrap();
            assert_eq!(back.as_bytes(), k.as_bytes());
        }
    }

    #[test]
    fn parse_is_tolerant() {
        let k = key([0; RECOVERY_KEY_LEN]);
        let typed = " oooo oooo-0000 0000 0000 0000 OOOO0000 ";
        assert_eq!(RecoveryKey::parse(typed).unwrap().as_bytes(), k.as_bytes());
        let ones = RecoveryKey::parse(&"1".repeat(32)).unwrap();
        for c in ["i", "I", "l", "L"] {
            let typed = RecoveryKey::parse(&c.repeat(32)).unwrap();
            assert_eq!(typed.as_bytes(), ones.as_bytes());
        }
        let k = RecoveryKey::generate();
        let lower = k.to_text().expose().to_lowercase();
        assert_eq!(RecoveryKey::parse(&lower).unwrap().as_bytes(), k.as_bytes());
    }

    #[test]
    fn parse_rejects_bad_input() {
        let u = format!("U{}", "0".repeat(31));
        let accent = format!("é{}", "0".repeat(31));
        for bad in ["", "ABCD", &"0".repeat(31), &"0".repeat(33), &u, &accent] {
            assert!(RecoveryKey::parse(bad).is_none(), "{bad}");
        }
    }

    #[test]
    fn check_needs_the_last_two_groups() {
        let mut b = [0u8; RECOVERY_KEY_LEN];
        b[15..].copy_from_slice(&[0x01, 0x10, 0xc8, 0x53, 0x1c]);
        let k = key(b);
        assert!(k.to_text().expose().ends_with("048C-GMRW"));
        assert!(k.check_matches("048C-GMRW"));
        assert!(k.check_matches(" o48c gmrw "));
        for bad in ["", "GMRW", "048C-GMRX", "0000-0000", "0048C-GMRW"] {
            assert!(!k.check_matches(bad), "{bad}");
        }
    }

    #[test]
    fn keys_differ_and_debug_hides_them() {
        let a = RecoveryKey::generate();
        assert_ne!(a.as_bytes(), RecoveryKey::generate().as_bytes());
        assert_eq!(format!("{a:?}"), "RecoveryKey(***)");
    }

    #[test]
    fn pasted_key_survives_the_noise_around_it() {
        let k = RecoveryKey::generate();
        let text = k.to_text();
        let text = text.expose();
        let noisy = [
            format!("  {text}\r\n"),
            format!("\n{}\n", text.replace('-', " ")),
            text.replace('-', ""),
            text.replace('-', "\u{2011}"),
            text.replace('-', " \u{2013} "),
            format!("\u{feff}{}\u{200b}", text.replace('-', "\u{a0}")),
            text.replacen('-', "\r\n", 4),
        ];
        for typed in &noisy {
            let back = RecoveryKey::parse(typed).expect("noise is ignored");
            assert_eq!(back.as_bytes(), k.as_bytes());
        }
    }

    #[test]
    fn check_also_accepts_the_whole_key() {
        let k = RecoveryKey::generate();
        assert!(k.check_matches(k.to_text().expose()));
        assert!(k.check_matches(&format!("{}\r\n", k.to_text().expose())));
        assert!(!k.check_matches(RecoveryKey::generate().to_text().expose()));
    }
}
