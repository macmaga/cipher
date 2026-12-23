//! Versioned encrypted vault file format (v1, v2) and the in-memory unlocked vault.
//!
//! Layout (little-endian):
//! `"CPHR" | u16 version | u8 kdf_id=1 | u32 m_kib | u32 t | u32 p | [16] salt`
//! (the 35-byte header) `| [24] nonce_dek | [48] wrapped_dek | recovery | [24] nonce_data | data+tag`.
//! `recovery` is absent in v1. In v2 it is a second wrapping of the same DEK, by a key derived
//! from the recovery key: `u32 m_kib | u32 t | u32 p | [16] salt | [24] nonce | [48] wrapped_dek`.
//!
//! - The random 32-byte DEK is wrapped by the KEK (Argon2id of the master password),
//!   with the header as AAD.
//! - The recovery wrapping uses `header ‖ its own parameters and salt` as AAD.
//! - The JSON data is encrypted by the DEK with everything before `nonce_data` as AAD.
//! - Every save draws a fresh `nonce_dek` and `nonce_data`. The recovery block is copied as is
//!   (same DEK, same ciphertext): re-wrapping it would need the recovery key. So any change of
//!   DEK (new password, new recovery key) drops or replaces it, and a retired recovery key plus
//!   an old file never opens a newer file.
//! - Any failure while reading gives one generic error.

use crate::crypto::{
    self, CryptoError, KEY_LEN, KdfParams, Key, NONCE_LEN, SALT_LEN, TAG_LEN, derive_kek,
    generate_key, random_bytes,
};
use crate::recovery::RecoveryKey;
use crate::vault::VaultData;
use serde::Serialize;
use zeroize::Zeroizing;

pub const MAGIC: &[u8; 4] = b"CPHR";
/// Without a recovery key. Still written for such vaults.
pub const FORMAT_VERSION: u16 = 1;
/// With a recovery key.
pub const FORMAT_VERSION_RECOVERY: u16 = 2;
pub const HEADER_LEN: usize = 35;

/// KDF identifier stored in the header: 1 = Argon2id v0x13.
const KDF_ARGON2ID: u8 = 1;
const WRAPPED_DEK_LEN: usize = KEY_LEN + TAG_LEN;
/// Parameters and salt of the recovery key derivation.
const RECOVERY_HEADER_LEN: usize = 12 + SALT_LEN;
const RECOVERY_LEN: usize = RECOVERY_HEADER_LEN + NONCE_LEN + WRAPPED_DEK_LEN;
/// Length of `header ‖ nonce_dek ‖ wrapped_dek`; a v2 file has the recovery block after it.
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
    /// The recovery block as stored in the file (encrypted, not a secret).
    recovery: Option<[u8; RECOVERY_LEN]>,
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
        recovery: None,
        data: VaultData::default(),
    })
}

/// The fields of a vault file. Nothing is authenticated yet.
struct Parsed<'a> {
    params: KdfParams,
    salt: [u8; SALT_LEN],
    header: &'a [u8],
    nonce_dek: [u8; NONCE_LEN],
    wrapped_dek: &'a [u8],
    recovery: Option<[u8; RECOVERY_LEN]>,
    data_aad: &'a [u8],
    nonce_data: [u8; NONCE_LEN],
    ciphertext: &'a [u8],
}

fn parse(bytes: &[u8]) -> Result<Parsed<'_>, VaultError> {
    use VaultError::WrongPasswordOrCorrupted as Bad;
    if bytes.len() < MIN_FILE_LEN {
        return Err(Bad);
    }
    let (header, rest) = bytes.split_at_checked(HEADER_LEN).ok_or(Bad)?;
    let (version, params, salt) = parse_header(header)?;
    let (nonce_dek, rest) = take::<NONCE_LEN>(rest)?;
    let (wrapped_dek, rest) = rest.split_at_checked(WRAPPED_DEK_LEN).ok_or(Bad)?;
    let (recovery, rest) = if version == FORMAT_VERSION_RECOVERY {
        let (block, rest) = take::<RECOVERY_LEN>(rest)?;
        (Some(block), rest)
    } else {
        (None, rest)
    };
    let aad_len = bytes.len().checked_sub(rest.len()).ok_or(Bad)?;
    let data_aad = bytes.get(..aad_len).ok_or(Bad)?;
    let (nonce_data, ciphertext) = take::<NONCE_LEN>(rest)?;
    Ok(Parsed {
        params,
        salt,
        header,
        nonce_dek,
        wrapped_dek,
        recovery,
        data_aad,
        nonce_data,
        ciphertext,
    })
}

impl Parsed<'_> {
    /// Unwraps the DEK with the password's KEK.
    fn dek_from_kek(&self, kek: &Key) -> Result<Key, VaultError> {
        unwrap_dek(kek, &self.nonce_dek, self.header, self.wrapped_dek)
    }

    /// Unwraps the DEK with the recovery key. No recovery block gives the generic error.
    fn dek_from_recovery(&self, key: &RecoveryKey) -> Result<Key, VaultError> {
        use VaultError::WrongPasswordOrCorrupted as Bad;
        let block = self.recovery.as_ref().ok_or(Bad)?;
        let (rec_header, rest) = block.split_at_checked(RECOVERY_HEADER_LEN).ok_or(Bad)?;
        let (params, salt) = parse_costs_and_salt(rec_header)?;
        let (nonce, wrapped) = take::<NONCE_LEN>(rest)?;
        let kek = derive_kek(key.as_bytes(), &salt, params)?;
        unwrap_dek(
            &kek,
            &nonce,
            &recovery_aad(self.header, rec_header),
            wrapped,
        )
    }

    fn decrypt_data(&self, dek: &Key) -> Result<VaultData, VaultError> {
        let json = crypto::open(dek, &self.nonce_data, self.data_aad, self.ciphertext)?;
        serde_json::from_slice(&json).map_err(|_| VaultError::WrongPasswordOrCorrupted)
    }
}

fn unwrap_dek(
    kek: &Key,
    nonce: &[u8; NONCE_LEN],
    aad: &[u8],
    wrapped: &[u8],
) -> Result<Key, VaultError> {
    let plain = crypto::open(kek, nonce, aad, wrapped)?;
    if plain.len() != KEY_LEN {
        return Err(VaultError::WrongPasswordOrCorrupted);
    }
    // Copy straight into the zeroizing buffer: no intermediate array on the stack.
    let mut dek = crypto::empty_key();
    dek.copy_from_slice(&plain);
    Ok(dek)
}

/// AAD of the recovery wrapping. Longer than the password wrapping's (the header alone), so the
/// two wrapped keys can never be swapped.
fn recovery_aad(header: &[u8], rec_header: &[u8]) -> Vec<u8> {
    [header, rec_header].concat()
}

/// Opens a vault file. Any failure except an unknown version gives `WrongPasswordOrCorrupted`.
pub fn unlock(bytes: &[u8], password: &[u8]) -> Result<UnlockedVault, VaultError> {
    let file = parse(bytes)?;
    let kek = derive_kek(password, &file.salt, file.params)?;
    let dek = file.dek_from_kek(&kek)?;
    let data = file.decrypt_data(&dek)?;
    Ok(UnlockedVault {
        dek,
        kek,
        params: file.params,
        salt: file.salt,
        recovery: file.recovery,
        data,
    })
}

/// Opens a vault file with its recovery key and gives it a new master password, with new keys.
/// The recovery key used is retired: the result has none until `set_recovery_key`.
pub fn recover(
    bytes: &[u8],
    key: &RecoveryKey,
    new_password: &[u8],
    params: KdfParams,
) -> Result<UnlockedVault, VaultError> {
    let file = parse(bytes)?;
    let data = file.decrypt_data(&file.dek_from_recovery(key)?)?;
    let mut vault = create_vault(new_password, params)?;
    vault.data = data;
    Ok(vault)
}

/// Whether a file was written with the keys of `vault`, as far as its public fields say: same
/// password salt and same recovery block. Both change with every change of keys.
pub fn has_keys_of(bytes: &[u8], vault: &UnlockedVault) -> bool {
    parse(bytes).is_ok_and(|file| file.header == vault.header() && file.recovery == vault.recovery)
}

/// The readable JSON of the vault.
fn to_json(data: &VaultData) -> Result<Zeroizing<Vec<u8>>, VaultError> {
    sized_json(data).map_err(|_| VaultError::WrongPasswordOrCorrupted)
}

/// JSON holding secrets. Measured first, then written in one buffer of that size: a buffer that
/// grows would leave unwiped copies behind.
pub(crate) fn sized_json<T: Serialize>(value: &T) -> serde_json::Result<Zeroizing<Vec<u8>>> {
    struct Count(usize);
    impl std::io::Write for Count {
        fn write(&mut self, bytes: &[u8]) -> std::io::Result<usize> {
            self.0 += bytes.len();
            Ok(bytes.len())
        }
        fn flush(&mut self) -> std::io::Result<()> {
            Ok(())
        }
    }
    let mut size = Count(0);
    serde_json::to_writer(&mut size, value)?;
    let mut json = Zeroizing::new(Vec::with_capacity(size.0));
    serde_json::to_writer(&mut *json, value)?;
    Ok(json)
}

/// True when the file says it has a recovery key (shown on the lock screen; not authenticated).
pub fn file_has_recovery_key(bytes: &[u8]) -> Result<bool, VaultError> {
    Ok(parse(bytes)?.recovery.is_some())
}

impl UnlockedVault {
    /// Serialises and encrypts the vault, with fresh `nonce_dek` and `nonce_data` every call.
    pub fn to_bytes(&self) -> Result<Vec<u8>, VaultError> {
        let header = self.header();
        let nonce_dek = random_bytes::<NONCE_LEN>();
        let wrapped_dek = crypto::seal(&self.kek, &nonce_dek, &header, &self.dek[..])?;
        if wrapped_dek.len() != WRAPPED_DEK_LEN {
            return Err(VaultError::WrongPasswordOrCorrupted);
        }
        let json = to_json(&self.data)?;
        let nonce_data = random_bytes::<NONCE_LEN>();

        let mut out = Vec::with_capacity(MIN_FILE_LEN + RECOVERY_LEN + json.len());
        out.extend_from_slice(&header);
        out.extend_from_slice(&nonce_dek);
        out.extend_from_slice(&wrapped_dek);
        if let Some(block) = &self.recovery {
            out.extend_from_slice(block);
        }
        // `out` is now everything before the data nonce: the data AAD.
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
    /// The recovery key is retired: its block wraps the old DEK (see the module notes).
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
        self.recovery = None;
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

    /// Opens `backup` with `old_password` and returns its data encrypted under this vault's keys
    /// (fresh nonces, same recovery key). The backup's own keys are dropped (wiped) here.
    pub fn reencrypt_backup(
        &self,
        backup: &[u8],
        old_password: &[u8],
    ) -> Result<Vec<u8>, VaultError> {
        self.with_data(unlock(backup, old_password)?.data)
            .to_bytes()
    }

    /// Same, for a backup written under the password `previous` was opened with: its KEK is
    /// reused, so the password is not needed again.
    pub fn reencrypt_backup_of(
        &self,
        backup: &[u8],
        previous: &UnlockedVault,
    ) -> Result<Vec<u8>, VaultError> {
        let file = parse(backup)?;
        let data = file.decrypt_data(&file.dek_from_kek(&previous.kek)?)?;
        self.with_data(data).to_bytes()
    }

    /// Same, for a backup opened with its recovery key.
    pub fn reencrypt_backup_with_recovery(
        &self,
        backup: &[u8],
        key: &RecoveryKey,
    ) -> Result<Vec<u8>, VaultError> {
        let file = parse(backup)?;
        let data = file.decrypt_data(&file.dek_from_recovery(key)?)?;
        self.with_data(data).to_bytes()
    }

    /// This vault's keys around other data.
    fn with_data(&self, data: VaultData) -> UnlockedVault {
        UnlockedVault {
            dek: self.dek.clone(),
            kek: self.kek.clone(),
            params: self.params,
            salt: self.salt,
            recovery: self.recovery,
            data,
        }
    }

    /// Adds or replaces the recovery key, under a new random DEK so that a replaced key cannot
    /// open files written afterwards. On error the vault is unchanged.
    pub fn set_recovery_key(
        &mut self,
        key: &RecoveryKey,
        params: KdfParams,
    ) -> Result<(), VaultError> {
        let dek = generate_key();
        let salt = random_bytes::<SALT_LEN>();
        let nonce = random_bytes::<NONCE_LEN>();
        let kek = derive_kek(key.as_bytes(), &salt, params)?;
        let mut rec_header = Vec::with_capacity(RECOVERY_LEN);
        for cost in [params.m_cost_kib, params.t_cost, params.p_cost] {
            rec_header.extend_from_slice(&cost.to_le_bytes());
        }
        rec_header.extend_from_slice(&salt);
        let header = encode_header(FORMAT_VERSION_RECOVERY, self.params, &self.salt);
        let wrapped = crypto::seal(&kek, &nonce, &recovery_aad(&header, &rec_header), &dek[..])?;
        let mut block = rec_header;
        block.extend_from_slice(&nonce);
        block.extend_from_slice(&wrapped);
        let block: [u8; RECOVERY_LEN] = block
            .try_into()
            .map_err(|_| VaultError::WrongPasswordOrCorrupted)?;
        self.dek = dek;
        self.recovery = Some(block);
        Ok(())
    }

    pub fn has_recovery_key(&self) -> bool {
        self.recovery.is_some()
    }

    fn header(&self) -> [u8; HEADER_LEN] {
        let version = if self.recovery.is_some() {
            FORMAT_VERSION_RECOVERY
        } else {
            FORMAT_VERSION
        };
        encode_header(version, self.params, &self.salt)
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
        **self.dek
    }
}

fn encode_header(version: u16, params: KdfParams, salt: &[u8; SALT_LEN]) -> [u8; HEADER_LEN] {
    let mut h = [0u8; HEADER_LEN];
    let fields: [&[u8]; 7] = [
        MAGIC,
        &version.to_le_bytes(),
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
fn parse_header(header: &[u8]) -> Result<(u16, KdfParams, [u8; SALT_LEN]), VaultError> {
    use VaultError::WrongPasswordOrCorrupted as Bad;
    let (magic, rest) = header.split_at_checked(MAGIC.len()).ok_or(Bad)?;
    if magic != MAGIC {
        return Err(Bad);
    }
    let (version, rest) = take::<2>(rest)?;
    let version = u16::from_le_bytes(version);
    if version != FORMAT_VERSION && version != FORMAT_VERSION_RECOVERY {
        return Err(VaultError::UnsupportedVersion(version));
    }
    let (kdf_id, rest) = take::<1>(rest)?;
    if kdf_id != [KDF_ARGON2ID] {
        return Err(Bad);
    }
    let (params, salt) = parse_costs_and_salt(rest)?;
    Ok((version, params, salt))
}

/// Reads `m | t | p | salt` and checks the cost bounds before any derivation.
fn parse_costs_and_salt(bytes: &[u8]) -> Result<(KdfParams, [u8; SALT_LEN]), VaultError> {
    use VaultError::WrongPasswordOrCorrupted as Bad;
    let (m, rest) = take::<4>(bytes)?;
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
        bytes.splice(4..6, 3u16.to_le_bytes());
        assert!(matches!(
            unlock(&bytes, PASSWORD),
            Err(VaultError::UnsupportedVersion(3))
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
        let good = encode_header(FORMAT_VERSION, params(), &salt);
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

    // --- Format v2: recovery key ---

    fn with_recovery() -> (UnlockedVault, RecoveryKey) {
        let mut v = sample_vault(PASSWORD);
        let key = RecoveryKey::generate();
        v.set_recovery_key(&key, params()).unwrap();
        (v, key)
    }

    #[test]
    fn vault_without_recovery_key_stays_v1() {
        let v = sample_vault(PASSWORD);
        assert!(!v.has_recovery_key());
        let bytes = v.to_bytes().unwrap();
        assert_eq!(bytes.get(4..6), Some(&1u16.to_le_bytes()[..]));
        assert!(!file_has_recovery_key(&bytes).unwrap());
        let key = RecoveryKey::generate();
        assert!(is_generic(&recover(&bytes, &key, b"new-master", params())));
    }

    #[test]
    fn v2_opens_with_the_password_and_survives_saves() {
        let (v, key) = with_recovery();
        let bytes = v.to_bytes().unwrap();
        assert_eq!(bytes.get(4..6), Some(&2u16.to_le_bytes()[..]));
        assert!(file_has_recovery_key(&bytes).unwrap());
        let back = unlock(&bytes, PASSWORD).unwrap();
        assert_eq!(back.data(), v.data());
        assert!(back.has_recovery_key());
        assert!(is_generic(&unlock(&bytes, b"wrong-master")));
        // Saved again from a password unlock: the recovery key still works.
        let again = back.to_bytes().unwrap();
        assert_ne!(again, bytes);
        let rec = recover(&again, &key, b"new-master", params()).unwrap();
        assert_eq!(rec.data(), v.data());
    }

    #[test]
    fn recover_sets_the_new_password_and_retires_both_old_secrets() {
        let (v, key) = with_recovery();
        let old = v.to_bytes().unwrap();
        let rec = recover(&old, &key, b"new-master", params()).unwrap();
        assert_eq!(rec.data(), v.data());
        assert!(!rec.has_recovery_key());
        assert_ne!(rec.dek_bytes(), v.dek_bytes());
        let new = rec.to_bytes().unwrap();
        assert_eq!(unlock(&new, b"new-master").unwrap().data(), v.data());
        assert!(is_generic(&unlock(&new, PASSWORD)));
        assert!(is_generic(&recover(&new, &key, b"x", params())));
    }

    #[test]
    fn wrong_recovery_key_is_rejected() {
        let (v, _) = with_recovery();
        let bytes = v.to_bytes().unwrap();
        let other = RecoveryKey::generate();
        assert!(is_generic(&recover(
            &bytes,
            &other,
            b"new-master",
            params()
        )));
    }

    #[test]
    fn replacing_the_recovery_key_retires_the_old_one() {
        let (mut v, old_key) = with_recovery();
        let dek = v.dek_bytes();
        let new_key = RecoveryKey::generate();
        v.set_recovery_key(&new_key, params()).unwrap();
        assert_ne!(v.dek_bytes(), dek);
        let bytes = v.to_bytes().unwrap();
        assert!(is_generic(&recover(&bytes, &old_key, b"n", params())));
        assert!(recover(&bytes, &new_key, b"n", params()).is_ok());
        assert!(unlock(&bytes, PASSWORD).is_ok());
    }

    #[test]
    fn changing_the_password_retires_the_recovery_key() {
        let (mut v, key) = with_recovery();
        v.change_password(b"new-master", params()).unwrap();
        assert!(!v.has_recovery_key());
        let bytes = v.to_bytes().unwrap();
        assert!(is_generic(&recover(&bytes, &key, b"n", params())));
    }

    /// An empty v2 vault: every section is there and the per-byte tests stay fast.
    fn small_v2() -> (Vec<u8>, RecoveryKey) {
        let mut v = create_vault(PASSWORD, params()).unwrap();
        let key = RecoveryKey::generate();
        v.set_recovery_key(&key, params()).unwrap();
        (v.to_bytes().unwrap(), key)
    }

    #[test]
    fn v2_rejects_every_byte_flip() {
        let (bytes, key) = small_v2();
        assert!(unlock(&bytes, PASSWORD).is_ok());
        assert!(recover(&bytes, &key, b"n", params()).is_ok());
        check_all(bytes.len(), |i| {
            let mut bad = bytes.clone();
            if let Some(b) = bad.get_mut(i) {
                *b ^= 0x01;
            }
            assert!(unlock(&bad, PASSWORD).is_err(), "flip at {i} (password)");
            let r = recover(&bad, &key, b"n", params());
            assert!(r.is_err(), "flip at {i} (recovery)");
        });
    }

    #[test]
    fn v2_rejects_every_truncation() {
        let (bytes, key) = small_v2();
        check_all(bytes.len(), |len| {
            let cut = bytes.get(..len).unwrap();
            assert!(is_generic(&unlock(cut, PASSWORD)), "cut at {len}");
            assert!(
                is_generic(&recover(cut, &key, b"n", params())),
                "cut at {len}"
            );
        });
    }

    /// Written by the code of phase 7, before format v2 existed (test data, not a real vault).
    #[test]
    fn vault_written_before_v2_still_opens() {
        let bytes = include_bytes!("../tests/fixtures/vault-v1.bin");
        let v = unlock(bytes, b"fixture-master").unwrap();
        assert_eq!(v.data().entries.first().unwrap().title, "Fixture");
        assert!(!v.has_recovery_key());
    }

    #[test]
    fn recovery_key_is_neither_in_the_file_nor_in_debug() {
        let (v, key) = with_recovery();
        let bytes = v.to_bytes().unwrap();
        assert!(!contains(&bytes, key.as_bytes()));
        assert!(!contains(&bytes, key.to_text().expose().as_bytes()));
        let out = format!("{v:?}");
        assert!(!out.contains(key.to_text().expose()));
        assert!(!out.contains("dek") && !out.contains("salt"), "{out}");
    }

    #[test]
    fn set_recovery_key_failure_changes_nothing() {
        let (mut v, key) = with_recovery();
        let bad = KdfParams {
            m_cost_kib: u32::MAX,
            ..params()
        };
        assert!(v.set_recovery_key(&RecoveryKey::generate(), bad).is_err());
        let bytes = v.to_bytes().unwrap();
        assert!(recover(&bytes, &key, b"n", params()).is_ok());
    }

    #[test]
    fn reencrypt_backup_keeps_current_password_and_recovery_key() {
        let backup = sample_vault(PASSWORD).to_bytes().unwrap();
        let (current, key) = with_recovery();
        let out = current.reencrypt_backup(&backup, PASSWORD).unwrap();
        assert!(unlock(&out, PASSWORD).is_ok());
        assert_eq!(
            recover(&out, &key, b"n", params())
                .unwrap()
                .data()
                .entries
                .len(),
            2
        );
    }

    /// A buffer that grows leaves unwiped copies of every password behind at each save.
    #[test]
    fn the_readable_json_is_written_in_a_buffer_of_the_right_size() {
        let mut data = VaultData::default();
        for i in 0..50 {
            let text = SecretText::new(format!("note \"{i}\" \n é"));
            data.entries
                .push(Entry::new("t", EntryKind::SecureNote { text }, 1));
        }
        let json = to_json(&data).unwrap();
        assert_eq!(json.capacity(), json.len());
        assert_eq!(*json, serde_json::to_vec(&data).unwrap());
    }

    /// Moving a vault (into the session, out of a function) must not leave its keys on the stack.
    #[test]
    fn keys_stay_at_one_address_when_a_vault_moves() {
        let vault = create_vault(b"correct horse", KdfParams::insecure_for_tests()).unwrap();
        let before = (vault.dek.as_ptr(), vault.kek.as_ptr());
        let moved = Some(vault);
        let vault = moved.as_ref().unwrap();
        assert_eq!((vault.dek.as_ptr(), vault.kek.as_ptr()), before);
    }

    #[test]
    fn a_hostile_vault_file_never_panics_nor_opens() {
        let mut vault = create_vault(PASSWORD, KdfParams::insecure_for_tests()).unwrap();
        let v1 = vault.to_bytes().unwrap();
        let key = RecoveryKey::generate();
        vault
            .set_recovery_key(&key, KdfParams::insecure_for_tests())
            .unwrap();
        let v2 = vault.to_bytes().unwrap();
        let mut rng = crate::damage::rng();
        for i in 0..400 {
            for file in [&v1, &v2] {
                let mut bad = crate::damage::damaged(&mut rng, file, &[0, 1, 0xff]);
                if i % 2 == 0 && bad.len() >= HEADER_LEN {
                    // A plausible header, so that the rest is read too.
                    bad[..HEADER_LEN].copy_from_slice(&file[..HEADER_LEN]);
                }
                if bad == *file {
                    continue;
                }
                assert!(unlock(&bad, PASSWORD).is_err());
                assert!(recover(&bad, &key, b"next", KdfParams::insecure_for_tests()).is_err());
                let _ = file_has_recovery_key(&bad);
                assert!(!has_keys_of(&bad, &vault) || bad.starts_with(&file[..HEADER_LEN]));
            }
        }
    }
}
