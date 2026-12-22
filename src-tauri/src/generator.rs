//! Random password and passphrase generator.
//!
//! All randomness comes from the OS RNG with the library's uniform sampling
//! (`random_range`, `choose`): no hand-rolled modulo or shuffle.

use crate::dto::SessionError;
use crate::wordlist::Wordlist;
use rand::rand_core::UnwrapErr;
use rand::rngs::SysRng;
use rand::seq::IndexedRandom;
use rand::{Rng, RngExt};
use serde::Deserialize;
use zeroize::Zeroizing;

pub const MIN_LENGTH: u32 = 8;
pub const MAX_LENGTH: u32 = 128;
pub const MIN_WORDS: u32 = 4;
pub const MAX_WORDS: u32 = 10;

const LOWERCASE: &str = "abcdefghijklmnopqrstuvwxyz";
const UPPERCASE: &str = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
const DIGITS: &str = "0123456789";
const SYMBOLS: &str = "!#$%&*+-=?@^_~.,:;()[]{}";
const AMBIGUOUS: &str = "0O1lI";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Separator {
    Hyphen,
    Space,
    Period,
    Underscore,
    Comma,
}

impl Separator {
    fn as_str(self) -> &'static str {
        match self {
            Self::Hyphen => "-",
            Self::Space => " ",
            Self::Period => ".",
            Self::Underscore => "_",
            Self::Comma => ",",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(tag = "mode", rename_all = "camelCase")]
pub enum GeneratorOptions {
    #[serde(rename_all = "camelCase")]
    Random {
        length: u32,
        lowercase: bool,
        uppercase: bool,
        digits: bool,
        symbols: bool,
        exclude_ambiguous: bool,
    },
    #[serde(rename_all = "camelCase")]
    Passphrase {
        words: u32,
        separator: Separator,
        capitalize: bool,
        include_number: bool,
        wordlist: Wordlist,
    },
}

pub struct Generated {
    pub password: Zeroizing<String>,
    pub entropy_bits: f64,
}

pub fn generate(options: &GeneratorOptions) -> Result<Generated, SessionError> {
    // `UnwrapErr` panics if the OS RNG fails. That is practically unreachable (the OS entropy
    // source is always available once booted) and no secret exists yet at that point, so the
    // panic is accepted rather than threading a new error variant through the API.
    let mut rng = UnwrapErr(SysRng);
    generate_with(options, &mut rng)
}

fn generate_with<R: Rng + ?Sized>(
    options: &GeneratorOptions,
    rng: &mut R,
) -> Result<Generated, SessionError> {
    match *options {
        GeneratorOptions::Random {
            length,
            lowercase,
            uppercase,
            digits,
            symbols,
            exclude_ambiguous,
        } => random(
            rng,
            length,
            [lowercase, uppercase, digits, symbols],
            exclude_ambiguous,
        ),
        GeneratorOptions::Passphrase {
            words,
            separator,
            capitalize,
            include_number,
            wordlist,
        } => passphrase(rng, words, separator, capitalize, include_number, wordlist),
    }
}

fn random<R: Rng + ?Sized>(
    rng: &mut R,
    length: u32,
    enabled: [bool; 4],
    exclude_ambiguous: bool,
) -> Result<Generated, SessionError> {
    if !(MIN_LENGTH..=MAX_LENGTH).contains(&length) || !enabled.contains(&true) {
        return Err(SessionError::InvalidInput);
    }
    let sets: Vec<Vec<char>> = [LOWERCASE, UPPERCASE, DIGITS, SYMBOLS]
        .iter()
        .zip(enabled)
        .filter(|(_, on)| *on)
        .map(|(set, _)| {
            set.chars()
                .filter(|c| !(exclude_ambiguous && AMBIGUOUS.contains(*c)))
                .collect()
        })
        .collect();
    let pool: Vec<char> = sets.iter().flatten().copied().collect();
    let length = length as usize;

    // Reject the whole draw until every selected set appears at least once. Worst case
    // (length 8, 4 sets, ambiguous excluded) accepts roughly 25-35% of draws, so the loop
    // still ends after a handful of iterations.
    let password = loop {
        let mut candidate = Zeroizing::new(String::with_capacity(length));
        for _ in 0..length {
            candidate.push(*pool.choose(rng).ok_or(SessionError::InvalidInput)?);
        }
        if sets
            .iter()
            .all(|set| candidate.chars().any(|c| set.contains(&c)))
        {
            break candidate;
        }
    };
    Ok(Generated {
        password,
        entropy_bits: length as f64 * (pool.len() as f64).log2(),
    })
}

fn passphrase<R: Rng + ?Sized>(
    rng: &mut R,
    count: u32,
    separator: Separator,
    capitalize: bool,
    include_number: bool,
    wordlist: Wordlist,
) -> Result<Generated, SessionError> {
    if !(MIN_WORDS..=MAX_WORDS).contains(&count) {
        return Err(SessionError::InvalidInput);
    }
    let list = wordlist.words();
    let count = count as usize;
    let mut chosen: Vec<Zeroizing<String>> = Vec::with_capacity(count);
    for _ in 0..count {
        let word = list.choose(rng).ok_or(SessionError::InvalidInput)?;
        let mut text = Zeroizing::new(String::with_capacity(word.len() + 1));
        let mut chars = word.chars();
        match (capitalize, chars.next()) {
            (true, Some(first)) => {
                text.extend(first.to_uppercase());
                text.push_str(chars.as_str());
            }
            _ => text.push_str(word),
        }
        chosen.push(text);
    }
    let mut entropy_bits = count as f64 * (list.len() as f64).log2();
    if include_number {
        let digit = rng.random_range(0..10u32);
        let index = rng.random_range(0..count);
        chosen[index].push(char::from_digit(digit, 10).ok_or(SessionError::InvalidInput)?);
        entropy_bits += 10f64.log2() + (count as f64).log2();
    }
    // Sized first: growing would leave copies behind.
    let size = chosen.iter().map(|word| word.len()).sum::<usize>()
        + (count - 1) * separator.as_str().len();
    let mut password = Zeroizing::new(String::with_capacity(size));
    for (i, word) in chosen.iter().enumerate() {
        if i > 0 {
            password.push_str(separator.as_str());
        }
        password.push_str(word);
    }
    Ok(Generated {
        password,
        entropy_bits,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::HashMap;

    fn random_opts(length: u32, sets: [bool; 4], ambiguous: bool) -> GeneratorOptions {
        GeneratorOptions::Random {
            length,
            lowercase: sets[0],
            uppercase: sets[1],
            digits: sets[2],
            symbols: sets[3],
            exclude_ambiguous: ambiguous,
        }
    }

    fn phrase_opts(words: u32, sep: Separator, cap: bool, num: bool) -> GeneratorOptions {
        GeneratorOptions::Passphrase {
            words,
            separator: sep,
            capitalize: cap,
            include_number: num,
            wordlist: Wordlist::EffEnglish,
        }
    }

    const ALL: [bool; 4] = [true; 4];

    /// True when `s` is exactly `n` list words joined by '-' (words may contain '-').
    fn segments(s: &str, n: usize) -> bool {
        if n == 0 {
            return s.is_empty();
        }
        let list = Wordlist::EffEnglish.words();
        let mut ends: Vec<usize> = s.match_indices('-').map(|(i, _)| i).collect();
        ends.push(s.len());
        ends.into_iter().any(|end| {
            list.contains(&&s[..end])
                && if n == 1 {
                    end == s.len()
                } else {
                    end < s.len() && segments(&s[end + 1..], n - 1)
                }
        })
    }

    fn gen_ok(o: &GeneratorOptions) -> Generated {
        generate(o).expect("valid options")
    }

    #[test]
    fn random_length_matches() {
        for len in [8, 20, 64, 128] {
            assert_eq!(
                gen_ok(&random_opts(len, ALL, false))
                    .password
                    .chars()
                    .count(),
                len as usize
            );
        }
    }

    #[test]
    fn random_uses_only_selected_sets() {
        for _ in 0..50 {
            let p = gen_ok(&random_opts(30, [true, false, true, false], false)).password;
            assert!(
                p.chars()
                    .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit())
            );
            let p = gen_ok(&random_opts(30, [false, true, false, true], false)).password;
            assert!(
                p.chars()
                    .all(|c| c.is_ascii_uppercase() || SYMBOLS.contains(c))
            );
        }
    }

    #[test]
    fn random_contains_each_selected_set() {
        for _ in 0..500 {
            let p = gen_ok(&random_opts(8, ALL, false)).password;
            assert!(p.chars().any(|c| c.is_ascii_lowercase()));
            assert!(p.chars().any(|c| c.is_ascii_uppercase()));
            assert!(p.chars().any(|c| c.is_ascii_digit()));
            assert!(p.chars().any(|c| SYMBOLS.contains(c)));
        }
    }

    #[test]
    fn exclude_ambiguous_removes_them() {
        for _ in 0..300 {
            let p = gen_ok(&random_opts(128, ALL, true)).password;
            assert!(!p.chars().any(|c| AMBIGUOUS.contains(c)));
        }
        // They do appear when not excluded.
        let any = (0..300).any(|_| {
            gen_ok(&random_opts(128, ALL, false))
                .password
                .chars()
                .any(|c| AMBIGUOUS.contains(c))
        });
        assert!(any);
    }

    #[test]
    fn random_extremes_respect_options() {
        // Shortest, most constrained draw: 8 chars, 4 sets, ambiguous excluded.
        for _ in 0..200 {
            let p = gen_ok(&random_opts(8, ALL, true)).password;
            assert_eq!(p.chars().count(), 8);
            assert!(!p.chars().any(|c| AMBIGUOUS.contains(c)));
        }
        // Longest.
        assert_eq!(
            gen_ok(&random_opts(128, ALL, true))
                .password
                .chars()
                .count(),
            128
        );
        // Single set of each kind.
        for (i, set) in [LOWERCASE, UPPERCASE, DIGITS, SYMBOLS].iter().enumerate() {
            let mut sets = [false; 4];
            sets[i] = true;
            let p = gen_ok(&random_opts(8, sets, false)).password;
            assert_eq!(p.chars().count(), 8);
            assert!(p.chars().all(|c| set.contains(c)));
        }
    }

    #[test]
    fn random_distribution_roughly_uniform() {
        // Single set: no rejection bias. 26 letters, 210 * 1000 = 210 000 characters.
        let opts = random_opts(128, [true, false, false, false], false);
        let mut counts: HashMap<char, usize> = HashMap::new();
        let mut total = 0usize;
        for _ in 0..1700 {
            for c in gen_ok(&opts).password.chars() {
                *counts.entry(c).or_default() += 1;
                total += 1;
            }
        }
        assert!(total >= 200_000);
        assert_eq!(counts.len(), 26);
        let expected = total as f64 / 26.0;
        for (c, n) in counts {
            let dev = (n as f64 - expected).abs() / expected;
            assert!(dev < 0.10, "{c}: {n} vs expected {expected}");
        }
    }

    #[test]
    fn passphrase_word_count_and_list() {
        let list = Wordlist::EffEnglish.words();
        for count in [4, 5, 10] {
            let p = gen_ok(&phrase_opts(count, Separator::Space, false, false)).password;
            let parts: Vec<&str> = p.split(' ').collect();
            assert_eq!(parts.len(), count as usize);
            assert!(parts.iter().all(|w| list.contains(w)), "{}", p.as_str());
        }
    }

    #[test]
    fn passphrase_separator_capitalize_number() {
        for (sep, ch) in [
            (Separator::Space, ' '),
            (Separator::Period, '.'),
            (Separator::Underscore, '_'),
            (Separator::Comma, ','),
        ] {
            let p = gen_ok(&phrase_opts(6, sep, false, false)).password;
            assert_eq!(p.matches(ch).count(), 5, "{}", p.as_str());
        }
        // Some EFF words contain a hyphen (e.g. "yo-yo"), so check the hyphen separator by
        // segmenting the output back into exactly 6 list words instead of counting hyphens.
        for _ in 0..200 {
            let p = gen_ok(&phrase_opts(6, Separator::Hyphen, false, false)).password;
            assert!(segments(&p, 6), "{}", p.as_str());
        }
        let list = Wordlist::EffEnglish.words();
        for _ in 0..50 {
            let p = gen_ok(&phrase_opts(5, Separator::Space, true, true)).password;
            let parts: Vec<&str> = p.split(' ').collect();
            assert!(
                parts
                    .iter()
                    .all(|w| w.chars().next().unwrap().is_uppercase())
            );
            let digits: usize = p.chars().filter(char::is_ascii_digit).count();
            assert_eq!(digits, 1);
            let with_digit: Vec<&&str> = parts
                .iter()
                .filter(|w| w.ends_with(|c: char| c.is_ascii_digit()))
                .collect();
            assert_eq!(with_digit.len(), 1);
            for w in parts {
                let base = w
                    .trim_end_matches(|c: char| c.is_ascii_digit())
                    .to_lowercase();
                assert!(list.contains(&base.as_str()));
            }
        }
    }

    #[test]
    fn passphrase_bounds() {
        for count in [4u32, 10] {
            for num in [false, true] {
                let p = gen_ok(&phrase_opts(count, Separator::Space, true, num)).password;
                assert_eq!(p.split(' ').count(), count as usize);
            }
        }
    }

    #[test]
    fn entropy_values() {
        let r = gen_ok(&random_opts(20, ALL, false));
        assert!((r.entropy_bits - 20.0 * 86f64.log2()).abs() < 0.1);
        assert!((r.entropy_bits - 128.5).abs() < 0.1);
        let p = gen_ok(&phrase_opts(5, Separator::Hyphen, false, false));
        assert!((p.entropy_bits - 64.6).abs() < 0.1);
        let p = gen_ok(&phrase_opts(5, Separator::Hyphen, false, true));
        let expected = 5.0 * 7776f64.log2() + 10f64.log2() + 5f64.log2();
        assert!((p.entropy_bits - expected).abs() < 0.001);
    }

    #[test]
    fn invalid_options_are_rejected() {
        for len in [7, 129, 0] {
            assert!(matches!(
                generate(&random_opts(len, ALL, false)),
                Err(SessionError::InvalidInput)
            ));
        }
        assert!(matches!(
            generate(&random_opts(20, [false; 4], false)),
            Err(SessionError::InvalidInput)
        ));
        for count in [3, 11, 0] {
            assert!(matches!(
                generate(&phrase_opts(count, Separator::Hyphen, false, false)),
                Err(SessionError::InvalidInput)
            ));
        }
    }

    #[test]
    fn options_deserialize_from_camel_case_json() {
        let o: GeneratorOptions = serde_json::from_str(
            r#"{"mode":"random","length":20,"lowercase":true,"uppercase":true,"digits":true,"symbols":false,"excludeAmbiguous":true}"#,
        )
        .unwrap();
        assert!(matches!(
            o,
            GeneratorOptions::Random {
                exclude_ambiguous: true,
                ..
            }
        ));
        let o: GeneratorOptions = serde_json::from_str(
            r#"{"mode":"passphrase","words":5,"separator":"hyphen","capitalize":true,"includeNumber":false,"wordlist":"eff_en"}"#,
        )
        .unwrap();
        assert!(matches!(o, GeneratorOptions::Passphrase { words: 5, .. }));
        assert!(
            serde_json::from_str::<GeneratorOptions>(
                r#"{"mode":"passphrase","words":5,"separator":"hyphen","capitalize":true,"includeNumber":false,"wordlist":"fr"}"#
            )
            .is_err()
        );
    }

    #[test]
    fn a_passphrase_buffer_never_grows() {
        for separator in [Separator::Hyphen, Separator::Space] {
            let made = generate(&GeneratorOptions::Passphrase {
                words: MAX_WORDS,
                separator,
                capitalize: true,
                include_number: true,
                wordlist: Wordlist::EffEnglish,
            })
            .unwrap();
            assert_eq!(made.password.capacity(), made.password.len());
        }
    }
}
