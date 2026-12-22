//! Cryptographic primitives: Argon2id key derivation, XChaCha20-Poly1305 AEAD, OS randomness.
//!
//! Only audited crates are used (`argon2`, `chacha20poly1305`, `getrandom`, `zeroize`).
//! Errors are deliberately generic: they never carry a secret, a path or a cause.

use argon2::{Algorithm, Argon2, Block, Params, Version};
use chacha20poly1305::{
    KeyInit, XChaCha20Poly1305, XNonce,
    aead::{Aead, Payload},
};
use zeroize::Zeroizing;

pub const SALT_LEN: usize = 16;
pub const KEY_LEN: usize = 32;
pub const NONCE_LEN: usize = 24;
pub const TAG_LEN: usize = 16;

/// Internal error; `format.rs` translates it into the public vault error.
#[derive(Debug, thiserror::Error)]
pub enum CryptoError {
    #[error("kdf")]
    Kdf,
    #[error("aead")]
    Aead,
}

/// Argon2id cost parameters, stored in the vault header.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub struct KdfParams {
    pub m_cost_kib: u32,
    pub t_cost: u32,
    pub p_cost: u32,
}

impl Default for KdfParams {
    fn default() -> Self {
        Self {
            m_cost_kib: 65_536,
            t_cost: 3,
            p_cost: 4,
        }
    }
}

impl KdfParams {
    /// Sane bounds, checked when reading a header so a tampered file cannot demand absurd costs.
    pub fn is_within_bounds(&self) -> bool {
        (8_192..=2_097_152).contains(&self.m_cost_kib)
            && (1..=20).contains(&self.t_cost)
            && (1..=16).contains(&self.p_cost)
    }

    /// Cheap parameters so tests stay fast. Never use outside tests.
    #[cfg(test)]
    pub(crate) fn insecure_for_tests() -> Self {
        Self {
            m_cost_kib: 8_192,
            t_cost: 1,
            p_cost: 1,
        }
    }
}

/// A 32-byte secret key, wiped on drop. Boxed: moving it moves a pointer, where an array would be
/// copied and leave the key on the stack.
pub type Key = Box<Zeroizing<[u8; KEY_LEN]>>;

/// Zeroes, to be filled in place.
pub fn empty_key() -> Key {
    Box::new(Zeroizing::new([0u8; KEY_LEN]))
}

/// `N` bytes from the operating system CSPRNG.
///
/// Panics only if the OS RNG is unavailable, which is unrecoverable: continuing
/// with weak randomness would be worse than aborting.
pub fn random_bytes<const N: usize>() -> [u8; N] {
    let mut out = [0u8; N];
    getrandom::fill(&mut out).expect("operating system RNG unavailable");
    out
}

/// A fresh random key (used as the data-encryption key).
pub fn generate_key() -> Key {
    let mut key = empty_key();
    getrandom::fill(&mut key[..]).expect("operating system RNG unavailable");
    key
}

/// Derives the key-encryption key from the master password with Argon2id (v0x13).
pub fn derive_kek(
    password: &[u8],
    salt: &[u8; SALT_LEN],
    params: KdfParams,
) -> Result<Key, CryptoError> {
    // Reject hostile costs before any allocation (the memory below is sized from them).
    if !params.is_within_bounds() {
        return Err(CryptoError::Kdf);
    }
    let params = Params::new(
        params.m_cost_kib,
        params.t_cost,
        params.p_cost,
        Some(KEY_LEN),
    )
    .map_err(|_| CryptoError::Kdf)?;
    let mut out = empty_key();
    // Allocate the Argon2 memory ourselves so it is wiped on drop (the crate's internal
    // allocation is freed without wiping, and its last blocks are key-equivalent).
    let count = params.block_count();
    let mut blocks = Zeroizing::new(Vec::new());
    // Not enough memory is an error, not a crash: the costs may come from an imported file.
    blocks
        .try_reserve_exact(count)
        .map_err(|_| CryptoError::Kdf)?;
    blocks.resize(count, Block::default());
    Argon2::new(Algorithm::Argon2id, Version::V0x13, params)
        .hash_password_into_with_memory(password, salt, out.as_mut_slice(), &mut blocks[..])
        .map_err(|_| CryptoError::Kdf)?;
    Ok(out)
}

/// Target duration of one key derivation on this machine.
const CALIBRATION_TARGET_MS: f64 = 750.0;
/// Below this measured duration the defaults are raised.
const CALIBRATION_FLOOR_MS: f64 = 500.0;
const MAX_CALIBRATED_M_KIB: u32 = 262_144;
const MAX_CALIBRATED_T: u32 = 10;

/// Scales Argon2 costs up from `base` so a derivation takes about 750 ms, given the
/// `measured` duration of `base`. Memory is raised first (up to 256 MiB), then time (up to 10).
/// Never goes below `base`; a measurement of 500 ms or more keeps `base`.
pub fn scale_params(base: KdfParams, measured: std::time::Duration) -> KdfParams {
    let measured_ms = (measured.as_secs_f64() * 1_000.0).max(1.0);
    if measured_ms >= CALIBRATION_FLOOR_MS {
        return base;
    }
    let factor = CALIBRATION_TARGET_MS / measured_ms;
    let wanted = (f64::from(base.m_cost_kib) * factor).min(f64::from(MAX_CALIBRATED_M_KIB));
    // Float to int is a saturating cast; the value is within 0..=262_144 here.
    let m_cost_kib = ((wanted as u32) / 1_024 * 1_024)
        .max(base.m_cost_kib)
        .min(MAX_CALIBRATED_M_KIB.max(base.m_cost_kib));
    let after_memory_ms = measured_ms * f64::from(m_cost_kib) / f64::from(base.m_cost_kib);
    let factor_t = CALIBRATION_TARGET_MS / after_memory_ms;
    let t_cost = if factor_t > 1.0 {
        let t = (f64::from(base.t_cost) * factor_t)
            .ceil()
            .min(f64::from(MAX_CALIBRATED_T));
        (t as u32).max(base.t_cost)
    } else {
        base.t_cost
    };
    KdfParams {
        m_cost_kib,
        t_cost,
        ..base
    }
}

/// Measures one default derivation (dummy password and salt) and scales the costs to this machine.
pub fn calibrate() -> KdfParams {
    let base = KdfParams::default();
    let start = std::time::Instant::now();
    let measured = match derive_kek(b"calibration-dummy-password", &[0x5a; SALT_LEN], base) {
        Ok(_) => start.elapsed(),
        Err(_) => return base,
    };
    scale_params(base, measured)
}

/// XChaCha20-Poly1305 encryption. The caller must use a fresh random nonce every time.
pub fn seal(
    key: &Key,
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    plaintext: &[u8],
) -> Result<Vec<u8>, CryptoError> {
    let cipher = XChaCha20Poly1305::new(<&chacha20poly1305::Key>::from(&***key));
    cipher
        .encrypt(
            &XNonce::from(*nonce),
            Payload {
                msg: plaintext,
                aad,
            },
        )
        .map_err(|_| CryptoError::Aead)
}

/// XChaCha20-Poly1305 decryption; wrong key, wrong AAD or any modification gives `Aead`.
pub fn open(
    key: &Key,
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    ciphertext: &[u8],
) -> Result<Zeroizing<Vec<u8>>, CryptoError> {
    let cipher = XChaCha20Poly1305::new(<&chacha20poly1305::Key>::from(&***key));
    cipher
        .decrypt(
            &XNonce::from(*nonce),
            Payload {
                msg: ciphertext,
                aad,
            },
        )
        .map(Zeroizing::new)
        .map_err(|_| CryptoError::Aead)
}

#[cfg(test)]
mod tests {
    use super::*;
    use argon2::{Algorithm, Argon2, Params, Version};

    const PASSWORD: &[u8] = b"password";
    const SALT: [u8; SALT_LEN] = [0x01; SALT_LEN];

    fn test_key(byte: u8) -> Key {
        Box::new(Zeroizing::new([byte; KEY_LEN]))
    }

    #[test]
    fn derive_kek_is_deterministic() {
        let p = KdfParams::insecure_for_tests();
        let a = derive_kek(PASSWORD, &SALT, p).unwrap();
        let b = derive_kek(PASSWORD, &SALT, p).unwrap();
        assert_eq!(*a, *b);
    }

    #[test]
    fn derive_kek_depends_on_salt() {
        let p = KdfParams::insecure_for_tests();
        let a = derive_kek(PASSWORD, &SALT, p).unwrap();
        let b = derive_kek(PASSWORD, &[0x02; SALT_LEN], p).unwrap();
        assert_ne!(*a, *b);
    }

    #[test]
    fn derive_kek_depends_on_password() {
        let p = KdfParams::insecure_for_tests();
        let a = derive_kek(PASSWORD, &SALT, p).unwrap();
        let b = derive_kek(b"Password", &SALT, p).unwrap();
        assert_ne!(*a, *b);
    }

    fn reference(algorithm: Algorithm, version: Version) -> [u8; KEY_LEN] {
        let params = Params::new(8192, 2, 1, Some(KEY_LEN)).unwrap();
        let mut out = [0u8; KEY_LEN];
        Argon2::new(algorithm, version, params)
            .hash_password_into(PASSWORD, &SALT, &mut out)
            .unwrap();
        out
    }

    #[test]
    fn derive_kek_matches_argon2id_reference() {
        // Asymmetric costs (t=2, p=1) so a t/p swap or a wrong algorithm/version is caught.
        let params = KdfParams {
            m_cost_kib: 8192,
            t_cost: 2,
            p_cost: 1,
        };
        let kek = derive_kek(PASSWORD, &SALT, params).unwrap();
        assert_eq!(**kek, reference(Algorithm::Argon2id, Version::V0x13));
        assert_ne!(**kek, reference(Algorithm::Argon2i, Version::V0x13));
        assert_ne!(**kek, reference(Algorithm::Argon2d, Version::V0x13));
        assert_ne!(**kek, reference(Algorithm::Argon2id, Version::V0x10));
        let swapped = KdfParams {
            t_cost: 1,
            p_cost: 2,
            ..params
        };
        assert_ne!(**kek, **derive_kek(PASSWORD, &SALT, swapped).unwrap());
        // Hard-coded known answer, self-computed with the argon2 crate (NOT the RFC 9106 vector).
        assert_eq!(
            hex(&kek[..]),
            "346584a288d76173b21b570317a74d7864ac13edf5c824760e0af747408dddf3"
        );
    }

    fn hex(b: &[u8]) -> String {
        b.iter().map(|x| format!("{x:02x}")).collect()
    }

    #[test]
    fn derive_kek_rejects_out_of_range_params() {
        let ok = KdfParams::insecure_for_tests();
        let bad = [
            KdfParams {
                m_cost_kib: u32::MAX,
                ..ok
            },
            KdfParams { t_cost: 0, ..ok },
            KdfParams { p_cost: 17, ..ok },
        ];
        let start = std::time::Instant::now();
        for p in bad {
            assert!(matches!(
                derive_kek(PASSWORD, &SALT, p),
                Err(CryptoError::Kdf)
            ));
        }
        assert!(start.elapsed() < std::time::Duration::from_secs(1));
    }

    #[test]
    fn open_fails_with_wrong_nonce() {
        let key = test_key(7);
        let ct = seal(&key, &[9u8; NONCE_LEN], b"aad", b"data").unwrap();
        assert!(open(&key, &[10u8; NONCE_LEN], b"aad", &ct).is_err());
    }

    #[test]
    fn seal_then_open_roundtrips() {
        let key = test_key(7);
        let nonce = [9u8; NONCE_LEN];
        let ct = seal(&key, &nonce, b"header", b"secret data").unwrap();
        assert_eq!(ct.len(), b"secret data".len() + TAG_LEN);
        let pt = open(&key, &nonce, b"header", &ct).unwrap();
        assert_eq!(pt.as_slice(), b"secret data");
    }

    #[test]
    fn open_fails_with_wrong_key() {
        let nonce = [9u8; NONCE_LEN];
        let ct = seal(&test_key(7), &nonce, b"aad", b"data").unwrap();
        assert!(open(&test_key(8), &nonce, b"aad", &ct).is_err());
    }

    #[test]
    fn open_fails_with_wrong_aad() {
        let key = test_key(7);
        let nonce = [9u8; NONCE_LEN];
        let ct = seal(&key, &nonce, b"aad", b"data").unwrap();
        assert!(open(&key, &nonce, b"aae", &ct).is_err());
    }

    #[test]
    fn open_fails_when_ciphertext_is_modified() {
        let key = test_key(7);
        let nonce = [9u8; NONCE_LEN];
        let ct = seal(&key, &nonce, b"aad", b"data").unwrap();
        for i in 0..ct.len() {
            let mut bad = ct.clone();
            bad[i] ^= 0x01;
            assert!(open(&key, &nonce, b"aad", &bad).is_err());
        }
        assert!(open(&key, &nonce, b"aad", &ct[..ct.len() - 1]).is_err());
        assert!(open(&key, &nonce, b"aad", &[]).is_err());
    }

    #[test]
    fn random_bytes_differ_between_calls() {
        let a: [u8; NONCE_LEN] = random_bytes();
        let b: [u8; NONCE_LEN] = random_bytes();
        assert_ne!(a, b);
        assert_ne!(*generate_key(), *generate_key());
    }

    #[test]
    fn default_params_match_spec() {
        let p = KdfParams::default();
        assert_eq!((p.m_cost_kib, p.t_cost, p.p_cost), (65_536, 3, 4));
    }

    #[test]
    fn bounds_reject_out_of_range_params() {
        let ok = KdfParams::default();
        assert!(ok.is_within_bounds());
        let bad = [
            KdfParams {
                m_cost_kib: 8191,
                ..ok
            },
            KdfParams {
                m_cost_kib: 2_097_153,
                ..ok
            },
            KdfParams { t_cost: 0, ..ok },
            KdfParams { t_cost: 21, ..ok },
            KdfParams { p_cost: 0, ..ok },
            KdfParams { p_cost: 17, ..ok },
        ];
        for p in bad {
            assert!(!p.is_within_bounds(), "{p:?}");
        }
    }

    use std::time::Duration;

    fn ms(n: u64) -> Duration {
        Duration::from_millis(n)
    }

    #[test]
    fn scale_params_keeps_defaults_when_slow_enough() {
        let base = KdfParams::default();
        assert_eq!(scale_params(base, ms(600)), base);
        assert_eq!(scale_params(base, ms(500)), base);
    }

    #[test]
    fn scale_params_raises_memory_first() {
        let p = scale_params(KdfParams::default(), ms(175));
        assert_eq!((p.m_cost_kib, p.t_cost, p.p_cost), (262_144, 4, 4));
        let q = scale_params(KdfParams::default(), ms(400));
        assert_eq!(q.t_cost, 3);
        assert!(q.m_cost_kib > 65_536 && q.m_cost_kib.is_multiple_of(1_024));
    }

    #[test]
    fn scale_params_then_raises_time() {
        let p = scale_params(KdfParams::default(), ms(100));
        assert_eq!((p.m_cost_kib, p.t_cost), (262_144, 6));
    }

    #[test]
    fn scale_params_caps_time() {
        let p = scale_params(KdfParams::default(), ms(1));
        assert_eq!((p.m_cost_kib, p.t_cost), (262_144, 10));
    }

    #[test]
    fn scale_params_handles_zero() {
        let p = scale_params(KdfParams::default(), Duration::ZERO);
        assert_eq!((p.m_cost_kib, p.t_cost), (262_144, 10));
    }

    #[test]
    fn scaled_params_stay_within_bounds() {
        for n in [0u64, 1, 5, 50, 100, 175, 300, 499, 500, 5_000] {
            let p = scale_params(KdfParams::default(), ms(n));
            assert!(p.is_within_bounds(), "{n} ms -> {p:?}");
            assert!(p.m_cost_kib >= 65_536 && p.t_cost >= 3);
        }
    }

    /// Real measurement; run in release: `cargo test --release -- --ignored calibrate_lands`
    #[test]
    #[ignore]
    fn calibrate_lands_in_target_window() {
        let p = calibrate();
        assert!(p.is_within_bounds());
        let start = std::time::Instant::now();
        derive_kek(PASSWORD, &SALT, p).unwrap();
        let e = start.elapsed();
        println!("calibrated {p:?}: {e:?}");
        assert!(e >= ms(300) && e <= ms(1_500), "{e:?}");
    }

    /// Manual calibration of the default Argon2 cost; run in release mode:
    /// `cargo test --release -- --ignored --nocapture calibrate`
    #[test]
    #[ignore]
    fn calibrate_default_argon2() {
        const RUNS: u32 = 3;
        let params = KdfParams::default();
        let mut total = std::time::Duration::ZERO;
        for _ in 0..RUNS {
            let start = std::time::Instant::now();
            derive_kek(PASSWORD, &SALT, params).unwrap();
            total += start.elapsed();
        }
        println!(
            "Argon2id default {params:?}: average {} ms over {RUNS} runs",
            (total / RUNS).as_millis()
        );
    }
}
