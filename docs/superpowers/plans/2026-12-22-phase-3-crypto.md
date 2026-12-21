# Phase 3 — Cœur crypto : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Les modules Rust `crypto`, `vault`, `format` et `storage` qui créent, chiffrent, déchiffrent, re-protègent et écrivent atomiquement le coffre `vault.cipher`, avec tous les tests de sécurité du prompt §4.3 (hors générateur).

**Architecture:** `crypto.rs` = primitives (Argon2id, XChaCha20-Poly1305, aléatoire) sans connaissance du format ; `vault.rs` = modèle de données sérialisable ; `format.rs` = format de fichier v1, `UnlockedVault` (DEK en mémoire, `to_bytes`, `change_password`) ; `storage.rs` = lecture/écriture atomique + 3 sauvegardes. Tous `pub mod` dans `lib.rs`, non branchés à Tauri (phase 4).

**Tech Stack:** Rust stable, `argon2`, `chacha20poly1305`, `rand_core` (feature `getrandom`) / `getrandom`, `zeroize`, `serde`, `serde_json`, `thiserror`, `uuid` (feature `v4`, `serde`), dev : `tempfile`.

**Spec:** `docs/superpowers/specs/2026-12-22-phase-3-crypto-design.md` (+ `PROMPT_gestionnaire_mdp.md` §4.1–4.3, `docs/superpowers/specs/2026-12-21-cipher-design.md`).

## Global Constraints

- Argon2id (version 0x13), sel **16 octets**, défaut **m = 65 536 Kio, t = 3, p = 4**, sortie 32 octets.
- XChaCha20-Poly1305, nonce **24 octets** neuf à **chaque** sauvegarde (enveloppe et données).
- DEK aléatoire **32 octets** ; KEK sert uniquement à envelopper la DEK.
- Format v1 : `"CPHR" | u16 version=1 | u8 kdf_id=1 | u32 m_kib | u32 t | u32 p | [16] salt | [24] nonce_dek | [48] wrapped_dek | [24] nonce_data | data+tag` (petit-boutiste). En-tête = 35 premiers octets. AAD DEK = en-tête ; AAD données = en-tête ‖ nonce_dek ‖ wrapped_dek.
- Bornes KDF à la lecture : 8 192 ≤ m_kib ≤ 2 097 152, 1 ≤ t ≤ 20, 1 ≤ p ≤ 16, sinon `WrongPasswordOrCorrupted`.
- Messages d'erreur (fr) : `WrongPasswordOrCorrupted` → « Mot de passe incorrect ou coffre endommagé » ; `UnsupportedVersion` → « Version de coffre non prise en charge » ; `Io` → « Erreur de lecture ou d'écriture du coffre ». Jamais de chemin ni de secret dans un message ou un `Debug`.
- Aucun `unwrap()`/`expect()`/indexation pouvant paniquer sur des données lues ; aucune panique sur entrée hostile.
- Secrets (`password`, DEK, KEK, JSON en clair) dans `Zeroizing<…>` ; `SecretText` a un `Debug` qui affiche `"***"`.
- Fichiers : `vault.cipher`, temporaire `vault.cipher.tmp`, sauvegardes `vault.cipher.bak1..3`.
- Pas de crypto maison : seulement les API des crates.
- Tests rapides : `KdfParams::insecure_for_tests()` (m = 8 192, t = 1, p = 1) sous `#[cfg(test)]` uniquement.
- `pnpm check` vert à la fin de chaque tâche ; commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Review Focus

1. **Paramètres KDF démesurés dans un fichier piégé** (m = 4 Gio, t = 10⁶) : l'ouverture doit échouer immédiatement, pas geler la machine → test `unlock_rejects_out_of_range_kdf_params` (Task 3).
2. **Fichier plus court que l'en-tête ou tronqué juste après la DEK** : erreur propre, aucun index hors bornes → test `unlock_rejects_every_truncation` (Task 3, toutes les longueurs de 0 à len-1).
3. **Mot de passe vide ou non ASCII (accents, emoji)** : doit fonctionner de façon déterministe (UTF-8) → test `unicode_password_roundtrips` (Task 3).
4. **Échec au milieu d'une écriture** (dossier en lecture seule, disque plein) : l'ancien `vault.cipher` doit rester intact → test `failed_write_keeps_previous_vault` (Task 4, en simulant l'échec par un `tmp` impossible à créer, ex. un dossier au nom de `vault.cipher.tmp`).
5. **Fuite de secret par `Debug`** : `format!("{:?}", entry)` ne doit contenir ni mot de passe ni note → test `debug_output_hides_secrets` (Task 2) ; et `format!("{:?}", unlocked_vault)` sans DEK (Task 3).

---

### Task 1: `crypto.rs` — primitives

**Files:** Create `src-tauri/src/crypto.rs` ; Modify `src-tauri/Cargo.toml`, `src-tauri/src/lib.rs` (`pub mod crypto;`).

**Interfaces — Produces:**
- `pub const SALT_LEN: usize = 16; pub const KEY_LEN: usize = 32; pub const NONCE_LEN: usize = 24; pub const TAG_LEN: usize = 16;`
- `#[derive(Clone, Copy, Debug, PartialEq, Eq)] pub struct KdfParams { pub m_cost_kib: u32, pub t_cost: u32, pub p_cost: u32 }` ; `impl Default` (65 536, 3, 4) ; `pub fn is_within_bounds(&self) -> bool` ; `#[cfg(test)] pub fn insecure_for_tests() -> Self`.
- `pub type Key = Zeroizing<[u8; KEY_LEN]>;`
- `pub fn random_bytes<const N: usize>() -> [u8; N]` (OsRng / getrandom).
- `pub fn generate_key() -> Key`.
- `pub fn derive_kek(password: &[u8], salt: &[u8; SALT_LEN], params: KdfParams) -> Result<Key, CryptoError>`.
- `pub fn seal(key: &Key, nonce: &[u8; NONCE_LEN], aad: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, CryptoError>` ; `pub fn open(key: &Key, nonce: &[u8; NONCE_LEN], aad: &[u8], ciphertext: &[u8]) -> Result<Zeroizing<Vec<u8>>, CryptoError>`.
- `#[derive(Debug, thiserror::Error)] pub enum CryptoError { #[error("kdf")] Kdf, #[error("aead")] Aead }` (interne ; `format.rs` le traduit).

- [ ] **Step 1: Tests qui échouent**
```rust
#[test] fn derive_kek_is_deterministic()             // même mdp+sel+params ⇒ même clé
#[test] fn derive_kek_depends_on_salt()               // sel différent ⇒ clé différente
#[test] fn derive_kek_depends_on_password()
#[test] fn derive_kek_matches_argon2id_reference()    // vecteur connu calculé avec argon2::Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(8192,1,1,Some(32))) sur "password"/[0x01;16] — compare à hash_password_into direct (garde-fou contre un mauvais paramétrage : algorithme/version)
#[test] fn seal_then_open_roundtrips()
#[test] fn open_fails_with_wrong_key()
#[test] fn open_fails_with_wrong_aad()
#[test] fn open_fails_when_ciphertext_is_modified()
#[test] fn random_bytes_differ_between_calls()       // deux appels [u8;24] différents
#[test] fn default_params_match_spec()               // 65536, 3, 4
#[test] fn bounds_reject_out_of_range_params()       // m 8191 / 2097153, t 0 / 21, p 0 / 17 ⇒ false ; défaut ⇒ true
```
- [ ] **Step 2:** `pnpm rust:test` → FAIL (module absent).
- [ ] **Step 3:** `cargo add argon2 chacha20poly1305 zeroize thiserror` + `rand_core --features getrandom` (ou `getrandom` direct) dans `src-tauri` ; implémenter avec `Argon2::new(Algorithm::Argon2id, Version::V0x13, Params::new(m, t, p, Some(32)))` + `hash_password_into`, et `XChaCha20Poly1305::new(key).encrypt(XNonce::from_slice(nonce), Payload { msg, aad })`.
- [ ] **Step 4:** `pnpm rust:test` → PASS ; `pnpm check` → vert.
- [ ] **Step 5:** Commit `feat(crypto): add Argon2id key derivation and XChaCha20-Poly1305 primitives`.

### Task 2: `vault.rs` — modèle de données

**Files:** Create `src-tauri/src/vault.rs` ; Modify `src-tauri/Cargo.toml` (`uuid` features `v4`,`serde` ; `serde`), `lib.rs`.

**Interfaces — Produces:**
- `#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)] #[serde(transparent)] pub struct SecretText(Zeroizing<String>)` ; `SecretText::new(s: impl Into<String>)`, `expose(&self) -> &str` ; `impl Debug` → `"***"`.
- `#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)] pub struct PasswordHistoryItem { pub password: SecretText, pub changed_at: i64 }`.
- `#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)] #[serde(tag = "type", rename_all = "snake_case")] pub enum EntryKind { Login { url: String, username: String, password: SecretText, notes: SecretText, #[serde(default)] password_history: Vec<PasswordHistoryItem> }, SecureNote { text: SecretText } }`.
- `#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)] pub struct Entry { pub id: Uuid, pub title: String, #[serde(default)] pub favorite: bool, #[serde(default)] pub tags: Vec<String>, #[serde(default)] pub folder: Option<String>, pub created_at: i64, pub updated_at: i64, #[serde(default)] pub deleted_at: Option<i64>, pub kind: EntryKind }`.
- `#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)] pub struct VaultData { #[serde(default)] pub entries: Vec<Entry> }`.
- `pub const PASSWORD_HISTORY_LIMIT: usize = 5;` ; `impl Entry { pub fn new(title: impl Into<String>, kind: EntryKind, now: i64) -> Self; pub fn set_login_password(&mut self, new_password: SecretText, now: i64) -> bool }` (ancien mot de passe en tête de l'historique si différent, historique tronqué à 5, `updated_at = now` ; `false` si l'entrée n'est pas un `Login`).
- `pub fn now_millis() -> i64`.

- [ ] **Step 1: Tests qui échouent**
```rust
#[test] fn login_entry_roundtrips_through_json()
#[test] fn secure_note_roundtrips_through_json()
#[test] fn entry_kind_is_tagged_with_type()          // JSON contient "type":"login"
#[test] fn unknown_fields_are_ignored()               // JSON avec "future_field": 1 ⇒ OK
#[test] fn set_login_password_keeps_five_last_passwords()  // 7 changements ⇒ historique.len()==5, plus récent en tête
#[test] fn set_login_password_ignores_identical_password() // même mdp ⇒ historique inchangé
#[test] fn set_login_password_on_note_returns_false()
#[test] fn debug_output_hides_secrets()               // !format!("{:?}", entry).contains("hunter2")
#[test] fn new_entries_get_distinct_ids()
```
- [ ] **Step 2:** `pnpm rust:test` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` vert.
- [ ] **Step 5:** Commit `feat(vault): add vault data model with password history`.

### Task 3: `format.rs` — format de fichier v1 et `UnlockedVault`

**Files:** Create `src-tauri/src/format.rs` ; Modify `lib.rs`.

**Interfaces:**
- Consumes: Task 1 (`KdfParams`, `derive_kek`, `generate_key`, `random_bytes`, `seal`, `open`, constantes), Task 2 (`VaultData`).
- Produces:
  - `pub const MAGIC: &[u8; 4] = b"CPHR"; pub const FORMAT_VERSION: u16 = 1; pub const HEADER_LEN: usize = 35;`
  - `#[derive(Debug, thiserror::Error)] pub enum VaultError { #[error("Mot de passe incorrect ou coffre endommagé")] WrongPasswordOrCorrupted, #[error("Version de coffre non prise en charge")] UnsupportedVersion(u16), #[error("Erreur de lecture ou d'écriture du coffre")] Io(#[from] std::io::Error) }`.
  - `pub struct UnlockedVault { /* dek: Key, params: KdfParams, salt, nonce_dek, wrapped_dek, data: VaultData */ }` avec `impl Debug` manuel qui n'affiche **pas** la DEK.
  - `pub fn create_vault(password: &[u8], params: KdfParams) -> Result<UnlockedVault, VaultError>` (DEK + sel neufs, données vides).
  - `pub fn unlock(bytes: &[u8], password: &[u8]) -> Result<UnlockedVault, VaultError>`.
  - `impl UnlockedVault { pub fn to_bytes(&self) -> Result<Vec<u8>, VaultError>; pub fn change_password(&mut self, new_password: &[u8], params: KdfParams) -> Result<(), VaultError>; pub fn data(&self) -> &VaultData; pub fn data_mut(&mut self) -> &mut VaultData; pub fn kdf_params(&self) -> KdfParams }`.
  - `to_bytes` : nouveau `nonce_dek` + ré-enveloppe de la DEK et nouveau `nonce_data` à chaque appel.
  - `unlock` : vérifie longueur ≥ 35+24+48+24+16, magic, version (≠1 ⇒ `UnsupportedVersion`), kdf_id = 1, bornes, puis dérive, ouvre la DEK, ouvre les données, parse le JSON — toute erreur ⇒ `WrongPasswordOrCorrupted`.

- [ ] **Step 1: Tests qui échouent** (paramètres `insecure_for_tests()`, un coffre de test avec 2 entrées)
```rust
#[test] fn create_then_unlock_roundtrips_data()
#[test] fn file_starts_with_magic_and_version()
#[test] fn file_contains_no_plaintext()                 // ni titre, ni URL, ni mdp de test dans les octets
#[test] fn wrong_password_is_rejected()                 // WrongPasswordOrCorrupted, pas de panique
#[test] fn every_single_byte_flip_is_rejected()         // pour chaque i : bytes[i] ^= 0x01 ⇒ Err (pour i dans version : Err aussi, quelle que soit la variante)
#[test] fn two_saves_use_different_nonces()             // nonce_dek et nonce_data diffèrent entre deux to_bytes
#[test] fn change_password_rejects_old_and_accepts_new() // + données intactes
#[test] fn change_password_preserves_dek()              // données chiffrées avant le changement relisibles après ? → vérifier que data identiques et que le nouveau fichier s'ouvre avec le nouveau mdp
#[test] fn unlock_rejects_empty_file()
#[test] fn unlock_rejects_every_truncation()            // toutes les longueurs 0..len
#[test] fn unlock_rejects_unknown_version()             // version 2 réécrite ⇒ UnsupportedVersion(2)
#[test] fn unlock_rejects_wrong_magic()
#[test] fn unlock_rejects_out_of_range_kdf_params()     // m_kib = u32::MAX réécrit ⇒ Err immédiate (mesurer < 1 s)
#[test] fn unicode_password_roundtrips()                // "mötdepässe 🔐" et "" (vide)
#[test] fn debug_output_hides_dek()                     // format!("{:?}", vault) ne contient pas les octets de la DEK en hex/décimal — vérifier l'absence du champ "dek"
#[test] fn error_messages_are_generic()                 // to_string() == textes exacts des Global Constraints
```
- [ ] **Step 2:** `pnpm rust:test` → FAIL.
- [ ] **Step 3:** Implémenter (parsing par `split_at`/`get(..)`, jamais d'indexation directe sur les octets lus).
- [ ] **Step 4:** PASS ; `pnpm check` vert.
- [ ] **Step 5:** Commit `feat(format): add versioned vault file format with wrapped key`.

### Task 4: `storage.rs` — écriture atomique et sauvegardes

**Files:** Create `src-tauri/src/storage.rs` ; Modify `lib.rs`, `Cargo.toml` (dev `tempfile`).

**Interfaces:**
- Consumes: rien des autres modules (octets bruts).
- Produces:
  - `pub const VAULT_FILE: &str = "vault.cipher"; pub const BACKUP_COUNT: usize = 3;`
  - `pub fn vault_path(dir: &Path) -> PathBuf` ; `pub fn backup_path(dir: &Path, n: usize) -> PathBuf` (`vault.cipher.bak{n}`).
  - `pub fn write_vault(dir: &Path, bytes: &[u8]) -> std::io::Result<()>` — crée `dir` si besoin, écrit `vault.cipher.tmp`, `sync_all`, fait tourner les sauvegardes (`bak2→bak3`, `bak1→bak2`, `vault.cipher→bak1`, en ignorant les absents), `rename(tmp, vault.cipher)`, `fsync` du dossier sous Unix.
  - `pub fn read_vault(dir: &Path) -> std::io::Result<Vec<u8>>` ; `pub fn vault_exists(dir: &Path) -> bool`.

- [ ] **Step 1: Tests qui échouent** (`tempfile::tempdir()`)
```rust
#[test] fn write_then_read_roundtrips()
#[test] fn write_creates_missing_directory()
#[test] fn successive_writes_keep_three_backups()       // 5 écritures v1..v5 ⇒ vault=v5, bak1=v4, bak2=v3, bak3=v2, pas de bak4
#[test] fn no_temporary_file_left_after_write()
#[test] fn failed_write_keeps_previous_vault()          // créer un DOSSIER nommé vault.cipher.tmp ⇒ write_vault Err ⇒ read_vault == ancien contenu
#[test] fn vault_exists_reflects_file_presence()
```
- [ ] **Step 2:** FAIL. **Step 3:** Implémenter. **Step 4:** PASS ; `pnpm check` vert.
- [ ] **Step 5:** Commit `feat(storage): add atomic vault writes with rotating backups`.

### Task 5: Calibration Argon2 + intégration bout en bout

**Files:** Create `src-tauri/tests/vault_end_to_end.rs` (test d'intégration) ; Modify `src-tauri/src/crypto.rs` (test `#[ignore]`).

**Interfaces — Consumes:** Tasks 1–4 (API publiques `cipher_lib::{crypto, vault, format, storage}`).

- [ ] **Step 1: Test d'intégration qui échoue d'abord si l'API manque** : `create_vault` → ajouter 1 login + 1 note → `to_bytes` → `write_vault(tempdir)` → `read_vault` → `unlock` → données égales ; puis `change_password` → `write_vault` → l'ancien mdp échoue sur le nouveau fichier, le nouveau réussit, `bak1` s'ouvre toujours avec l'ancien mdp. (Les paramètres de test réduits ne sont pas visibles depuis `tests/` : utiliser `KdfParams { m_cost_kib: 8192, t_cost: 1, p_cost: 1 }` explicitement.)
- [ ] **Step 2:** `pnpm rust:test` → PASS (les modules existent déjà ; si le test passe d'emblée, le noter — c'est un test d'intégration de modules déjà testés).
- [ ] **Step 3:** Test `#[ignore] fn calibrate_default_argon2()` qui mesure `derive_kek` aux paramètres par défaut (moyenne de 3) et l'affiche ; lancer `cargo test --release --manifest-path src-tauri/Cargo.toml -- --ignored --nocapture calibrate` et consigner la durée dans le rapport.
- [ ] **Step 4:** `pnpm check` vert. Commit `test(vault): add end-to-end vault test and Argon2 calibration`.

## Fin de phase
Le contrôleur pousse la branche, vérifie la CI, consigne la mesure Argon2 dans `RAPPORT_NUIT.md`.
