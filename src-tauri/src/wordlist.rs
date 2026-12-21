//! Embedded word lists for passphrase generation.
//!
//! The English list is the EFF large wordlist (7 776 words, CC BY 3.0 US), see README credits.
//! Adding a language later = one new `Wordlist` variant, one `include_str!` and one `OnceLock`.

use serde::{Deserialize, Serialize};
use std::sync::OnceLock;

const EFF_LARGE: &str = include_str!("../wordlists/eff_large_wordlist.txt");

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
pub enum Wordlist {
    #[serde(rename = "eff_en")]
    EffEnglish,
}

/// Parses `<dice digits><TAB><word>` lines (tolerates `\r` and blank lines).
// Hyphenated EFF words (drop-down, felt-tip, t-shirt, yo-yo) are kept on purpose: the list must
// stay at exactly 7776 words for the entropy figure.
fn parse(raw: &'static str) -> Vec<&'static str> {
    raw.lines()
        .filter_map(|line| line.split_whitespace().last())
        .filter(|word| word.chars().all(|c| c.is_ascii_alphabetic() || c == '-'))
        .collect()
}

impl Wordlist {
    pub fn words(self) -> &'static [&'static str] {
        match self {
            Self::EffEnglish => {
                static EFF_EN: OnceLock<Vec<&'static str>> = OnceLock::new();
                EFF_EN.get_or_init(|| parse(EFF_LARGE))
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashSet;

    #[test]
    fn eff_list_has_7776_unique_words() {
        let words = Wordlist::EffEnglish.words();
        assert_eq!(words.len(), 7776);
        let unique: HashSet<_> = words.iter().collect();
        assert_eq!(unique.len(), 7776);
        assert!(words.iter().all(|w| !w.is_empty() && !w.contains('\r')));
    }

    #[test]
    fn parse_tolerates_crlf() {
        assert_eq!(
            parse("11111\tabacus\r\n11112\tabdomen\r\n"),
            ["abacus", "abdomen"]
        );
    }

    #[test]
    fn wordlist_serde_name() {
        assert_eq!(
            serde_json::to_string(&Wordlist::EffEnglish).unwrap(),
            "\"eff_en\""
        );
        assert!(serde_json::from_str::<Wordlist>("\"fr\"").is_err());
    }
}
