//! Versioned encrypted vault file format (v1) and the in-memory unlocked vault.
//!
//! Layout (little-endian):
//! `"CPHR" | u16 version=1 | u8 kdf_id=1 | u32 m_kib | u32 t | u32 p | [16] salt`
//! (the 35-byte header) `| [24] nonce_dek | [48] wrapped_dek | [24] nonce_data | data+tag`.
//!
//! - The random 32-byte DEK is wrapped by the KEK (Argon2id of the master password),
//!   with the header as AAD.
//! - The JSON data is encrypted by the DEK with `header ‖ nonce_dek ‖ wrapped_dek` as AAD.
//! - Every save draws fresh nonces. Any failure while reading gives one generic error.

use crate::crypto::{
    self, CryptoError, KEY_LEN, KdfParams, Key, NONCE_LEN, SALT_LEN, TAG_LEN, derive_kek,
    generate_key, random_bytes,
};
use crate::vault::VaultData;
use zeroize::Zeroizing;

pub const MAGIC: &[u8; 4] = b"CPHR";
pub const FORMAT_VERSION: u16 = 1;
pub const HEADER_LEN: usize = 35;

/// KDF identifier stored in the header: 1 = Argon2id v0x13.
const KDF_ARGON2ID: u8 = 1;
const WRAPPED_DEK_LEN: usize = KEY_LEN + TAG_LEN;
/// Offset of the data nonce, i.e. length of the data AAD (`header ‖ nonce_dek ‖ wrapped_dek`).
const DATA_AAD_LEN: usize = HEADER_LEN + NONCE_LEN + WRAPPED_DEK_LEN;
/// Smallest well-formed file: everything up to the data nonce, plus an empty ciphertext's tag.
const MIN_FILE_LEN: usize = DATA_AAD_LEN + NONCE_LEN + TAG_LEN;

/// Public vault error. Messages are generic on purpose: no path, no secret, no cause.
#[derive(Debug, thiserror::Error)]
pub enum VaultError {
    #[error("Mot de passe incorrect ou coffre endommagé")]
    WrongPasswordOrCorrupted,
    #[error("Version de coffre non prise en charge")]
    UnsupportedVersion(u16),
    #[error("Erreur de lecture ou d'écriture du coffre")]
    Io(#[from] std::io::Error),
}

impl From<CryptoError> for VaultError {
    fn from(_: CryptoError) -> Self {
        Self::WrongPasswordOrCorrupted
    }
}

/// An open vault: the keys and decrypted data, held only while unlocked (wiped on drop).
///
/// The KEK is kept alongside the DEK so every save can re-wrap the DEK under a fresh nonce
/// without asking for the master password again. Both are equally sensitive while unlocked.
#[derive(Clone)]
pub struct UnlockedVault {
    dek: Key,
    kek: Key,
    params: KdfParams,
    salt: [u8; SALT_LEN],
    data: VaultData,
}

impl std::fmt::Debug for UnlockedVault {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("UnlockedVault")
            .field("kdf_params", &self.params)
            .field("entries", &self.data.entries.len())
            .finish_non_exhaustive()
    }
}

/// Creates an empty vault with a fresh DEK and salt.
pub fn create_vault(password: &[u8], params: KdfParams) -> Result<UnlockedVault, VaultError> {
    let salt = random_bytes::<SALT_LEN>();
    let kek = derive_kek(password, &salt, params)?;
    Ok(UnlockedVault {
        dek: generate_key(),
        kek,
        params,
        salt,
        data: VaultData::default(),
    })
}

/// Opens a vault file. Any failure except an unknown version gives `WrongPasswordOrCorrupted`.
pub fn unlock(bytes: &[u8], password: &[u8]) -> Result<UnlockedVault, VaultError> {
    use VaultError::WrongPasswordOrCorrupted as Bad;
    if bytes.len() < MIN_FILE_LEN {
        return Err(Bad);
    }
    let (header, rest) = bytes.split_at_checked(HEADER_LEN).ok_or(Bad)?;
    let (params, salt) = parse_header(header)?;
    let (nonce_dek, rest) = take::<NONCE_LEN>(rest)?;
    let (wrapped_dek, rest) = rest.split_at_checked(WRAPPED_DEK_LEN).ok_or(Bad)?;
    let (nonce_data, ciphertext) = take::<NONCE_LEN>(rest)?;
    let data_aad = bytes.get(..DATA_AAD_LEN).ok_or(Bad)?;

    let kek = derive_kek(password, &salt, params)?;
    let dek_plain = crypto::open(&kek, &nonce_dek, header, wrapped_dek)?;
    if dek_plain.len() != KEY_LEN {
        return Err(Bad);
    }
    // Copy straight into the zeroizing buffer: no intermediate array on the stack.
    let mut dek: Key = Zeroizing::new([0u8; KEY_LEN]);
    dek.copy_from_slice(&dek_plain);
    drop(dek_plain);

    let json = crypto::open(&dek, &nonce_data, data_aad, ciphertext)?;
    let data: VaultData = serde_json::from_slice(&json).map_err(|_| Bad)?;
    Ok(UnlockedVault {
        dek,
        kek,
        params,
        salt,
        data,
    })
}

impl UnlockedVault {
    /// Serialises and encrypts the vault, with fresh `nonce_dek` and `nonce_data` every call.
    pub fn to_bytes(&self) -> Result<Vec<u8>, VaultError> {
        let header = encode_header(self.params, &self.salt);
        let nonce_dek = random_bytes::<NONCE_LEN>();
        let wrapped_dek = crypto::seal(&self.kek, &nonce_dek, &header, &self.dek[..])?;
        if wrapped_dek.len() != WRAPPED_DEK_LEN {
            return Err(VaultError::WrongPasswordOrCorrupted);
        }
        let json = Zeroizing::new(
            serde_json::to_vec(&self.data).map_err(|_| VaultError::WrongPasswordOrCorrupted)?,
        );
        let nonce_data = random_bytes::<NONCE_LEN>();

        let mut out = Vec::with_capacity(MIN_FILE_LEN + json.len());
        out.extend_from_slice(&header);
        out.extend_from_slice(&nonce_dek);
        out.extend_from_slice(&wrapped_dek);
        // `out` is now exactly `header ‖ nonce_dek ‖ wrapped_dek`: the data AAD.
        let ciphertext = crypto::seal(&self.dek, &nonce_data, &out, &json)?;
        out.extend_from_slice(&nonce_data);
        out.extend_from_slice(&ciphertext);
        Ok(out)
    }

    /// Changes the master password: new salt, parameters and KEK, and a new random DEK.
    ///
    /// The DEK is rotated so that an old copy of the file (backup, cloud sync) plus the old
    /// password yields a key that cannot open any file written afterwards. This costs
    /// nothing: `to_bytes` re-encrypts all the data on every save anyway.
    /// The new keys are built before any field changes, so on error the vault is unchanged.
    pub fn change_password(
        &mut self,
        new_password: &[u8],
        params: KdfParams,
    ) -> Result<(), VaultError> {
        let salt = random_bytes::<SALT_LEN>();
        let kek = derive_kek(new_password, &salt, params)?;
        let dek = generate_key();
        self.dek = dek;
        self.kek = kek;
        self.salt = salt;
        self.params = params;
        Ok(())
    }

    /// Checks a candidate master password against this vault's KEK, in constant time.
    /// Any error (including a failed derivation) gives `false`.
    pub fn verify_password(&self, password: &[u8]) -> bool {
        use subtle::ConstantTimeEq;
        match derive_kek(password, &self.salt, self.params) {
            Ok(candidate) => bool::from(candidate.as_slice().ct_eq(self.kek.as_slice())),
            Err(_) => false,
        }
    }

    /// Opens `backup` with `old_password` and returns its data encrypted under this vault's
    /// keys, salt and parameters (fresh nonces). The backup's own keys are dropped (wiped) here.
    pub fn reencrypt_backup(
        &self,
        backup: &[u8],
        old_password: &[u8],
    ) -> Result<Vec<u8>, VaultError> {
        let old = unlock(backup, old_password)?;
        let rebuilt = UnlockedVault {
            dek: self.dek.clone(),
            kek: self.kek.clone(),
            params: self.params,
            salt: self.salt,
            data: old.data,
        };
        rebuilt.to_bytes()
    }

    pub fn data(&self) -> &VaultData {
        &self.data
    }

    pub fn data_mut(&mut self) -> &mut VaultData {
        &mut self.data
    }

    pub fn kdf_params(&self) -> KdfParams {
        self.params
    }

    #[cfg(test)]
    pub(crate) fn dek_bytes(&self) -> [u8; KEY_LEN] {
        *self.dek
    }
}

fn encode_header(params: KdfParams, salt: &[u8; SALT_LEN]) -> [u8; HEADER_LEN] {
    let mut h = [0u8; HEADER_LEN];
    let fields: [&[u8]; 7] = [
        MAGIC,
        &FORMAT_VERSION.to_le_bytes(),
        &[KDF_ARGON2ID],
        &params.m_cost_kib.to_le_bytes(),
        &params.t_cost.to_le_bytes(),
        &params.p_cost.to_le_bytes(),
        salt,
    ];
    let mut at = 0;
    for field in fields {
        let end = at + field.len();
        // Always in range: the field sizes sum to HEADER_LEN (checked at compile time below).
        if let Some(dst) = h.get_mut(at..end) {
            dst.copy_from_slice(field);
        }
        at = end;
    }
    h
}

// magic + version + kdf_id + three u32 costs + salt.
const _: () = assert!(HEADER_LEN == 4 + 2 + 1 + 12 + SALT_LEN);

/// Checks magic, version, KDF id and parameter bounds, in that order.
fn parse_header(header: &[u8]) -> Result<(KdfParams, [u8; SALT_LEN]), VaultError> {
    use VaultError::WrongPasswordOrCorrupted as Bad;
    let (magic, rest) = header.split_at_checked(MAGIC.len()).ok_or(Bad)?;
    if magic != MAGIC {
        return Err(Bad);
    }
    let (version, rest) = take::<2>(rest)?;
    let version = u16::from_le_bytes(version);
    if version != FORMAT_VERSION {
        return Err(VaultError::UnsupportedVersion(version));
    }
    let (kdf_id, rest) = take::<1>(rest)?;
    if kdf_id != [KDF_ARGON2ID] {
        return Err(Bad);
    }
    let (m, rest) = take::<4>(rest)?;
    let (t, rest) = take::<4>(rest)?;
    let (p, rest) = take::<4>(rest)?;
    let params = KdfParams {
        m_cost_kib: u32::from_le_bytes(m),
        t_cost: u32::from_le_bytes(t),
        p_cost: u32::from_le_bytes(p),
    };
    if !params.is_within_bounds() {
        return Err(Bad);
    }
    let salt: [u8; SALT_LEN] = rest.try_into().map_err(|_| Bad)?;
    Ok((params, salt))
}

/// Splits `N` bytes off the front of `bytes` as an array, without panicking.
fn take<const N: usize>(bytes: &[u8]) -> Result<([u8; N], &[u8]), VaultError> {
    let (head, rest) = bytes
        .split_at_checked(N)
        .ok_or(VaultError::WrongPasswordOrCorrupted)?;
    let head = head
        .try_into()
        .map_err(|_| VaultError::WrongPasswordOrCorrupted)?;
    Ok((head, rest))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::vault::{Entry, EntryKind, SecretText};
    use std::time::{Duration, Instant};

    const PASSWORD: &[u8] = b"test-master";
    const TITLE: &str = "BanqueZ";
    const URL: &str = "https://ex.test";
    const ENTRY_PASSWORD: &str = "Pw-Secret-42";
    const NOTE: &str = "NoteXyz";

    const NONCE_DEK_AT: usize = HEADER_LEN;
    const NONCE_DATA_AT: usize = HEADER_LEN + NONCE_LEN + KEY_LEN + TAG_LEN;

    fn params() -> KdfParams {
        KdfParams::insecure_for_tests()
    }

    /// A test vault with two entries; strings kept short so per-byte tests stay fast.
    fn sample_vault(password: &[u8]) -> UnlockedVault {
        let mut v = create_vault(password, params()).unwrap();
        let entries = &mut v.data_mut().entries;
        entries.push(Entry::new(
            TITLE,
            EntryKind::Login {
                url: URL.into(),
                username: "u".into(),
                password: SecretText::new(ENTRY_PASSWORD),
                notes: SecretText::default(),
                password_history: Vec::new(),
            },
            1,
        ));
        entries.push(Entry::new(
            "N",
            EntryKind::SecureNote {
                text: SecretText::new(NOTE),
            },
            2,
        ));
        v
    }

    fn contains(haystack: &[u8], needle: &[u8]) -> bool {
        haystack.windows(needle.len()).any(|w| w == needle)
    }

    fn is_generic(r: &Result<UnlockedVault, VaultError>) -> bool {
        matches!(r, Err(VaultError::WrongPasswordOrCorrupted))
    }

    /// Runs `check(i)` for every `i` in `0..n`, spread over threads (each call may run
    /// Argon2, which is slow in debug builds). Every index is still checked.
    fn check_all(n: usize, check: impl Fn(usize) + Sync) {
        let threads = std::thread::available_parallelism()
            .map_or(4, |p| p.get())
            .min(8);
        std::thread::scope(|s| {
            for t in 0..threads {
                let check = &check;
                s.spawn(move || (t..n).step_by(threads).for_each(check));
            }
        });
    }

    #[test]
    fn create_then_unlock_roundtrips_data() {
        let v = sample_vault(PASSWORD);
        let bytes = v.to_bytes().unwrap();
        let back = unlock(&bytes, PASSWORD).unwrap();
        assert_eq!(back.data(), v.data());
        assert_eq!(back.data().entries.len(), 2);
        assert_eq!(back.kdf_params(), params());
    }

    #[test]
    fn file_starts_with_magic_and_version() {
        let bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        assert_eq!(bytes.get(..4), Some(&MAGIC[..]));
        assert_eq!(bytes.get(4..6), Some(&FORMAT_VERSION.to_le_bytes()[..]));
        assert_eq!(bytes.get(6), Some(&1u8));
        let p = params();
        assert_eq!(bytes.get(7..11), Some(&p.m_cost_kib.to_le_bytes()[..]));
        assert_eq!(bytes.get(11..15), Some(&p.t_cost.to_le_bytes()[..]));
        assert_eq!(bytes.get(15..19), Some(&p.p_cost.to_le_bytes()[..]));
    }

    #[test]
    fn file_contains_no_plaintext() {
        let bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        for needle in [TITLE, URL, ENTRY_PASSWORD, NOTE, "entries", "login"] {
            assert!(!contains(&bytes, needle.as_bytes()), "{needle} leaked");
        }
        assert!(!contains(&bytes, PASSWORD));
    }

    #[test]
    fn wrong_password_is_rejected() {
        let bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        assert!(is_generic(&unlock(&bytes, b"test-mastes")));
        assert!(is_generic(&unlock(&bytes, b"")));
    }

    #[test]
    fn every_single_byte_flip_is_rejected() {
        let bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        let start = Instant::now();
        check_all(bytes.len(), |i| {
            let mut bad = bytes.clone();
            if let Some(b) = bad.get_mut(i) {
                *b ^= 0x01;
            }
            let r = unlock(&bad, PASSWORD);
            if (4..6).contains(&i) {
                assert!(r.is_err(), "flip at {i} accepted");
            } else {
                assert!(is_generic(&r), "flip at {i} not rejected generically");
            }
        });
        eprintln!("byte flips: {} bytes in {:?}", bytes.len(), start.elapsed());
    }

    #[test]
    fn two_saves_use_different_nonces() {
        let v = sample_vault(PASSWORD);
        let a = v.to_bytes().unwrap();
        let b = v.to_bytes().unwrap();
        let nonce = |f: &[u8], at: usize| f.get(at..at + NONCE_LEN).unwrap().to_vec();
        assert_ne!(nonce(&a, NONCE_DEK_AT), nonce(&b, NONCE_DEK_AT));
        assert_ne!(nonce(&a, NONCE_DATA_AT), nonce(&b, NONCE_DATA_AT));
        assert_ne!(a, b);
        // Both still open.
        assert!(unlock(&a, PASSWORD).is_ok());
        assert!(unlock(&b, PASSWORD).is_ok());
    }

    #[test]
    fn change_password_rejects_old_and_accepts_new() {
        let mut v = sample_vault(PASSWORD);
        let before = v.data().clone();
        v.change_password(b"new-master", params()).unwrap();
        let bytes = v.to_bytes().unwrap();
        assert!(is_generic(&unlock(&bytes, PASSWORD)));
        let back = unlock(&bytes, b"new-master").unwrap();
        assert_eq!(back.data(), &before);
    }

    #[test]
    fn change_password_rotates_dek() {
        let mut v = sample_vault(PASSWORD);
        let old_file = v.to_bytes().unwrap();
        let dek_before = v.dek_bytes();
        let data_before = v.data().clone();
        let salt_before = old_file.get(19..35).unwrap().to_vec();
        v.change_password(b"new-master", params()).unwrap();
        assert_ne!(v.dek_bytes(), dek_before);
        assert_eq!(v.data(), &data_before);
        let new_file = v.to_bytes().unwrap();
        // A fresh salt is drawn for the new KEK.
        assert_ne!(new_file.get(19..35).unwrap(), &salt_before[..]);
        let reopened = unlock(&new_file, b"new-master").unwrap();
        assert_eq!(reopened.dek_bytes(), v.dek_bytes());
        assert_eq!(reopened.data(), &data_before);
        assert!(is_generic(&unlock(&new_file, PASSWORD)));
    }

    #[test]
    fn old_password_and_old_file_cannot_open_new_file() {
        let mut v = sample_vault(PASSWORD);
        let old_file = v.to_bytes().unwrap();
        v.change_password(b"new-master", params()).unwrap();
        let new_file = v.to_bytes().unwrap();
        // The old file (e.g. a .bak or a synced copy) still opens with the old password...
        let old_unlocked = unlock(&old_file, PASSWORD).unwrap();
        let new_unlocked = unlock(&new_file, b"new-master").unwrap();
        // ...but the DEK recovered from it is not the one protecting the new file.
        assert_ne!(old_unlocked.dek_bytes(), new_unlocked.dek_bytes());
        assert!(is_generic(&unlock(&new_file, PASSWORD)));
    }

    #[test]
    fn unlock_rejects_empty_file() {
        assert!(is_generic(&unlock(&[], PASSWORD)));
    }

    #[test]
    fn unlock_rejects_every_truncation() {
        let bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        check_all(bytes.len(), |len| {
            let r = unlock(bytes.get(..len).unwrap(), PASSWORD);
            assert!(is_generic(&r), "truncation to {len} not rejected");
        });
    }

    #[test]
    fn unlock_rejects_unknown_version() {
        let mut bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        bytes.splice(4..6, 2u16.to_le_bytes());
        assert!(matches!(
            unlock(&bytes, PASSWORD),
            Err(VaultError::UnsupportedVersion(2))
        ));
    }

    #[test]
    fn unlock_rejects_wrong_magic() {
        let mut bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        bytes.splice(0..4, *b"CPHX");
        assert!(is_generic(&unlock(&bytes, PASSWORD)));
    }

    #[test]
    fn unlock_rejects_unknown_kdf_id() {
        let mut bytes = sample_vault(PASSWORD).to_bytes().unwrap();
        bytes.splice(6..7, [2u8]);
        assert!(is_generic(&unlock(&bytes, PASSWORD)));
    }

    #[test]
    fn unlock_rejects_out_of_range_kdf_params() {
        let good = sample_vault(PASSWORD).to_bytes().unwrap();
        let patches: [(usize, [u8; 4]); 3] = [
            (7, u32::MAX.to_le_bytes()),
            (11, 0u32.to_le_bytes()),
            (15, 17u32.to_le_bytes()),
        ];
        let start = Instant::now();
        for (at, value) in patches {
            let mut bytes = good.clone();
            bytes.splice(at..at + 4, value);
            assert!(is_generic(&unlock(&bytes, PASSWORD)));
        }
        assert!(start.elapsed() < Duration::from_secs(1));
    }

    /// format.rs itself rejects hostile headers, before any Argon2 call.
    #[test]
    fn parse_header_rejects_bad_kdf_id_and_params() {
        let salt = [7u8; SALT_LEN];
        let good = encode_header(params(), &salt);
        assert!(parse_header(&good).is_ok());
        let patches: [(usize, &[u8]); 4] = [
            (6, &[2u8]),
            (7, &u32::MAX.to_le_bytes()),
            (11, &21u32.to_le_bytes()),
            (15, &0u32.to_le_bytes()),
        ];
        for (at, value) in patches {
            let mut h = good;
            h.get_mut(at..at + value.len())
                .unwrap()
                .copy_from_slice(value);
            assert!(
                matches!(parse_header(&h), Err(VaultError::WrongPasswordOrCorrupted)),
                "patch at {at} accepted"
            );
        }
    }

    #[test]
    fn create_vault_rejects_out_of_range_kdf_params() {
        let bad = KdfParams {
            m_cost_kib: u32::MAX,
            ..params()
        };
        assert!(create_vault(PASSWORD, bad).is_err());
        let mut v = sample_vault(PASSWORD);
        assert!(v.change_password(b"x", bad).is_err());
        // A failed change leaves the old password working.
        assert!(unlock(&v.to_bytes().unwrap(), PASSWORD).is_ok());
    }

    #[test]
    fn unicode_password_roundtrips() {
        for pw in ["mötdepässe 🔐", ""] {
            let v = sample_vault(pw.as_bytes());
            let bytes = v.to_bytes().unwrap();
            assert_eq!(unlock(&bytes, pw.as_bytes()).unwrap().data(), v.data());
        }
        let bytes = sample_vault("mötdepässe 🔐".as_bytes()).to_bytes().unwrap();
        assert!(is_generic(&unlock(&bytes, "motdepasse 🔐".as_bytes())));
    }

    #[test]
    fn debug_output_hides_dek() {
        let v = sample_vault(PASSWORD);
        let out = format!("{v:?}");
        let dek = v.dek_bytes();
        let hex: String = dek.iter().map(|b| format!("{b:02x}")).collect();
        assert!(!out.contains("dek"), "{out}");
        assert!(!out.contains("kek"), "{out}");
        assert!(!out.contains("salt"), "{out}");
        assert!(!out.contains(&hex));
        assert!(!out.contains(&format!("{dek:?}")));
        assert!(out.contains("entries: 2"), "{out}");
        assert!(out.contains("m_cost_kib"), "{out}");
    }

    #[test]
    fn verify_password_accepts_right_and_rejects_wrong() {
        let v = sample_vault(PASSWORD);
        assert!(v.verify_password(PASSWORD));
        assert!(!v.verify_password(b"test-mastes"));
        assert!(!v.verify_password(b""));
    }

    #[test]
    fn cloned_vault_roundtrips() {
        let v = sample_vault(PASSWORD);
        let c = v.clone();
        assert_eq!(c.data(), v.data());
        let back = unlock(&c.to_bytes().unwrap(), PASSWORD).unwrap();
        assert_eq!(back.data(), v.data());
        assert!(c.verify_password(PASSWORD));
    }

    #[test]
    fn reencrypt_backup_opens_with_new_password_only() {
        let backup = sample_vault(b"old-master").to_bytes().unwrap();
        let mut current = create_vault(b"new-master", params()).unwrap();
        current.data_mut().entries.clear();
        let out = current.reencrypt_backup(&backup, b"old-master").unwrap();
        let back = unlock(&out, b"new-master").unwrap();
        assert_eq!(back.data().entries.len(), 2);
        assert_eq!(
            back.data().entries.first().map(|e| e.title.as_str()),
            Some(TITLE)
        );
        assert!(is_generic(&unlock(&out, b"old-master")));
        assert_eq!(
            out.get(..HEADER_LEN),
            current.to_bytes().unwrap().get(..HEADER_LEN)
        );
        let again = current.reencrypt_backup(&backup, b"old-master").unwrap();
        assert_ne!(out, again);
    }

    #[test]
    fn reencrypt_backup_rejects_wrong_old_password() {
        let backup = sample_vault(b"old-master").to_bytes().unwrap();
        let current = create_vault(b"new-master", params()).unwrap();
        let r = current.reencrypt_backup(&backup, b"wrong");
        assert!(matches!(r, Err(VaultError::WrongPasswordOrCorrupted)));
        let r = current.reencrypt_backup(&backup[..10], b"old-master");
        assert!(r.is_err());
    }

    #[test]
    fn error_messages_are_generic() {
        assert_eq!(
            VaultError::WrongPasswordOrCorrupted.to_string(),
            "Mot de passe incorrect ou coffre endommagé"
        );
        assert_eq!(
            VaultError::UnsupportedVersion(7).to_string(),
            "Version de coffre non prise en charge"
        );
        let io = std::io::Error::other("C:/secret/path/vault.cipher");
        assert_eq!(
            VaultError::from(io).to_string(),
            "Erreur de lecture ou d'écriture du coffre"
        );
    }
}
