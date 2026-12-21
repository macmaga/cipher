# Phase 4 — Session et commandes Tauri : plan d'implémentation

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Une session Rust (verrouillé/déverrouillé, attente croissante, verrouillage auto, CRUD, changement de mot de passe avec réécriture des sauvegardes) exposée par des commandes Tauri minimales et un module front typé `src/lib/api.ts`.

**Architecture:** `storage.rs` durci ; `crypto.rs` + `format.rs` gagnent calibrage, vérification en temps constant, clonage et ré-chiffrement de sauvegarde ; `dto.rs` = types échangés avec le front (sans mot de passe) ; `session.rs` = machine d'état pure, horloge et KDF injectés ; `commands.rs` + `lib.rs` = fine couche Tauri (état `Arc<Mutex<Session>>`, `spawn_blocking`, fil surveillant, ACL). Front : `api.ts`, `activity.ts`.

**Tech Stack:** Rust (`subtle`, `tauri-plugin-single-instance` en plus), Tauri 2.13, React 19 + TS, Vitest.

**Spec:** `docs/superpowers/specs/2026-12-22-phase-4-session-design.md` (+ `PROMPT_gestionnaire_mdp.md` §3.1, §4, `docs/superpowers/specs/2026-12-21-cipher-design.md`).

## Global Constraints

- Le mot de passe maître, la KEK et la DEK ne sortent jamais de Rust ; jamais dans un log, un message d'erreur, un `Debug`.
- Le front ne reçoit que l'affiché : `EntrySummary` sans notes ni mot de passe ; `EntryDetail` sans mot de passe ; le mot de passe seulement via `reveal_password`.
- Mots de passe reçus du front désérialisés directement en `SecretText` ; secrets dans `Zeroizing`/`SecretText`.
- Erreur vers le front sérialisée `{ "code": <snake_case>, "message": <fr générique>, "retryAfterMs"?: <u64> }`. Codes : `no_vault`, `already_exists`, `locked`, `wrong_password`, `too_many_attempts`, `unsupported_version`, `password_too_short`, `not_found`, `invalid_input`, `save_failed`, `read_failed`. Messages sans chemin ni secret.
- Mauvais mot de passe et coffre altéré : même code `wrong_password`, message « Mot de passe incorrect ou coffre endommagé ».
- Attente après le n-ième échec : min(2^(n−1), 30) s ; remise à zéro au succès ; ne se réinitialise pas au verrouillage.
- Mot de passe maître : au moins **8 caractères** (`chars().count()`), sinon `password_too_short`.
- Verrouillage auto : défaut **5 min** d'inactivité (préférence `auto_lock_minutes`, `None` ⇒ 5) ; tic du surveillant **5 s** ; veille détectée si l'horloge murale avance de plus de **60 s** entre deux tics ; événement émis : `vault-locked`.
- Rapporteur d'activité front : au plus **un appel toutes les 30 s**.
- Calibrage : cible **0,75 s** (fenêtre 0,5–1 s), jamais sous les défauts (65 536 Kio, t = 3, p = 4), `m` plafonné à **262 144 Kio**, `t` plafonné à **10**, `p` inchangé.
- Aucune panique sur entrée du front ; aucune commande lourde (Argon2) sur le fil principal.
- Fichiers : `vault.cipher`, `vault.cipher.bak1..3`, temporaires `*.tmp` supprimés en cas d'échec.
- Pas de crypto maison ; `pnpm check` vert à la fin de chaque tâche (lancer `pnpm build` avant clippy si `dist/` manque) ; commits conventionnels terminés par `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Code, commentaires, identifiants en anglais ; messages à l'utilisateur en français.

## Review Focus

1. **Écriture qui échoue au milieu d'une modification** : la mémoire doit rester celle d'avant (pas d'entrée fantôme visible puis perdue au redémarrage) → test `failed_save_leaves_session_unchanged` (Task 5).
2. **Rafale de mauvais mots de passe** (script ou impatience) : chaque essai trop tôt est refusé sans calculer Argon2, avec `retryAfterMs` → test `unlock_too_early_is_refused_without_kdf` (Task 4).
3. **Sauvegarde sous un mot de passe encore plus ancien** au moment d'un changement : elle ne doit plus rien ouvrir → test `change_password_removes_backups_unreadable_with_old_password` (Task 6).
4. **Identifiant d'entrée inconnu ou entrée d'un autre type** envoyé par le front (modifier une note avec des champs d'identifiant) : `not_found` / `invalid_input`, aucune panique → tests `update_unknown_id_is_not_found`, `update_cannot_change_kind` (Task 5).
5. **Secret dans un DTO** : la sérialisation JSON d'une liste ou d'un détail ne contient ni le mot de passe ni l'historique en clair → test `serialized_dtos_contain_no_password` (Task 3).

---

### Task 1: Stockage durci et restauration

**Files:** Modify `src-tauri/src/storage.rs`.

**Interfaces — Produces:**
- `pub fn any_backup_exists(dir: &Path) -> bool`
- `pub fn restore_latest_backup(dir: &Path) -> io::Result<()>` : copie la plus récente `bak1..3` existante vers `vault.cipher` (via tmp + rename) ; `NotFound` si aucune.
- `pub fn write_file_atomic(path: &Path, bytes: &[u8]) -> io::Result<()>` : tmp à côté (`<nom>.tmp`), `sync_all`, rename, tmp supprimé en cas d'échec. Pas de rotation.
- `pub fn remove_backup(dir: &Path, n: usize) -> io::Result<()>` (absent = succès).
- Comportement changé : `rotate_backups` ne fait rien si `bak1` existe et a le même contenu que `vault.cipher` ; `bak1` est `sync_all` après la copie ; l'échec du `fsync` du dossier (Unix) est ignoré.

- [ ] **Step 1: Tests qui échouent** — `rotation_is_skipped_when_bak1_matches_vault` (écrire v1..v4, appeler `rotate_backups` deux fois : bak1..3 = v3,v2,v1 inchangés), `restore_latest_backup_copies_bak1`, `restore_uses_oldest_when_newer_missing` (seule bak2 présente ⇒ restaurée), `restore_without_backup_is_not_found`, `any_backup_exists_detects_each_backup`, `write_file_atomic_replaces_content`, `write_file_atomic_leaves_no_tmp`, `remove_backup_missing_is_ok`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml storage` → Expected: FAIL (fonctions absentes / rotation non sautée).
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → Expected: PASS ; puis `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(storage): harden backup rotation and add restore`.

### Task 2: Calibrage, vérification, clonage, ré-chiffrement

**Files:** Modify `src-tauri/src/crypto.rs`, `src-tauri/src/format.rs`, `src-tauri/Cargo.toml` (`subtle = "2"`).

**Interfaces — Produces:**
- `crypto::scale_params(base: KdfParams, measured: Duration) -> KdfParams` (pure) ; `crypto::calibrate() -> KdfParams` (mesure `derive_kek` aux défauts sur un mot de passe et un sel factices, puis `scale_params`).
- Algorithme de `scale_params` : `target = 750 ms` ; si `measured >= 500 ms` ⇒ `base` ; sinon `factor = target / measured` ; `m = min(base.m × factor, 262 144)` arrondi à l'entier inférieur multiple de 1 024 et ≥ `base.m` ; `factor_t = target / (measured × m / base.m)` ; si `factor_t > 1` ⇒ `t = min(ceil(base.t × factor_t), 10)` sinon `base.t`. `measured == 0` traité comme 1 ms.
- `#[derive(Clone)]` sur `UnlockedVault`.
- `UnlockedVault::verify_password(&self, password: &[u8]) -> bool` : `derive_kek` avec le sel/params du coffre, comparaison `subtle::ConstantTimeEq` avec la KEK ; `false` sur toute erreur.
- `UnlockedVault::reencrypt_backup(&self, backup: &[u8], old_password: &[u8]) -> Result<Vec<u8>, VaultError>` : ouvre `backup` avec `old_password`, renvoie ses données chiffrées sous les clés/sel/params de `self` (nonces neufs).

- [ ] **Step 1: Tests qui échouent** — `scale_params_keeps_defaults_when_slow_enough` (600 ms ⇒ défauts), `scale_params_raises_memory_first` (175 ms ⇒ m = 262 144, t = 4), `scale_params_then_raises_time` (100 ms ⇒ m = 262 144, t = 6), `scale_params_caps_time` (1 ms ⇒ t = 10), `scale_params_handles_zero`, `scaled_params_stay_within_bounds` ; `verify_password_accepts_right_and_rejects_wrong`, `cloned_vault_roundtrips`, `reencrypt_backup_opens_with_new_password_only`, `reencrypt_backup_rejects_wrong_old_password` ; `#[ignore] calibrate_lands_in_target_window` (mesure réelle, release).
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml crypto format` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → Expected: PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(crypto): calibrate Argon2 and verify the master password in constant time`.

### Task 3: DTO échangés avec le front

**Files:** Create `src-tauri/src/dto.rs` ; Modify `src-tauri/src/lib.rs` (`pub mod dto;`).

**Interfaces — Produces** (tous `#[serde(rename_all = "camelCase")]`) :
- `EntrySummary { id: Uuid, kind: EntryKindTag, title, url: Option<String>, username: Option<String>, favorite, tags, folder: Option<String>, created_at, updated_at, deleted_at: Option<i64> }` ; `EntryKindTag` = `"login" | "secure_note"`.
- `EntryDetail { #[serde(flatten)] summary: EntrySummary, notes: Option<String>, text: Option<String>, has_password: bool, password_history: Vec<HistoryStamp> }` ; `HistoryStamp { changed_at: i64 }` (aucun mot de passe d'historique).
- `EntryInput { title: String, favorite: bool, tags: Vec<String>, folder: Option<String>, fields: EntryFieldsInput }` ; `#[serde(tag = "type", rename_all = "snake_case")] enum EntryFieldsInput { Login { url: String, username: String, password: Option<SecretText>, notes: SecretText }, SecureNote { text: SecretText } }` (`password: None` ⇒ inchangé à la modification, vide à la création).
- `#[serde(rename_all = "snake_case")] enum VaultStatus { NoVault, Restorable, Locked, Unlocked }`.
- `impl From<&Entry> for EntrySummary` ; `impl From<&Entry> for EntryDetail`.
- `SessionError` (enum, `thiserror`) avec `Serialize` manuel vers `{ code, message, retryAfterMs? }` ; variantes = codes des Global Constraints, `TooManyAttempts { retry_after_ms: u64 }` ; `impl From<VaultError>` (`WrongPasswordOrCorrupted` ⇒ `WrongPassword`, `UnsupportedVersion` ⇒ `UnsupportedVersion`, `Io` ⇒ `ReadFailed`).

- [ ] **Step 1: Tests qui échouent** — `serialized_dtos_contain_no_password` (entrée avec mot de passe « hunter2-secret » et historique « old-secret » : ni l'un ni l'autre dans le JSON du résumé ou du détail), `summary_omits_notes`, `detail_includes_notes_and_history_dates`, `secure_note_detail_has_text`, `entry_input_parses_login_without_password`, `session_error_serializes_code_message_and_retry`, `vault_error_maps_to_session_error`, `status_serializes_snake_case`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml dto` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(dto): add front-end DTOs without secrets`.

### Task 4: Session — cycle de vie, attente, verrouillage auto

**Files:** Create `src-tauri/src/session.rs` ; Modify `src-tauri/src/lib.rs`.

**Interfaces — Produces:**
- `pub type KdfProvider = fn() -> KdfParams;`
- `pub struct Session` ; `Session::new(dir: PathBuf, auto_lock_after: Duration, kdf: KdfProvider, now: Instant) -> Self`.
- `status(&self) -> VaultStatus` ; `create(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError>` (refus `AlreadyExists` si coffre ou sauvegarde ; `PasswordTooShort` ; écrit le coffre ; reste déverrouillé) ; `unlock(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError>` ; `lock(&mut self)` ; `is_unlocked(&self) -> bool` ; `touch(&mut self, now: Instant)` ; `should_auto_lock(&self, now: Instant) -> bool` ; `restore_backup(&mut self) -> Result<(), SessionError>` (seulement si statut `Restorable`).
- `pub fn slept(previous_wall: SystemTime, now_wall: SystemTime) -> bool` (saut > 60 s ; horloge reculée ⇒ `false`).
- `pub(crate) fn retry_delay(failures: u32) -> Duration`.
- Unlock trop tôt ⇒ `TooManyAttempts { retry_after_ms }` sans lire le fichier ni dériver.

- [ ] **Step 1: Tests qui échouent** (tempdir + `KdfParams::insecure_for_tests`) — `new_dir_is_no_vault`, `create_then_status_unlocked`, `create_refuses_existing_vault`, `create_refuses_when_only_backup_exists`, `create_rejects_short_password` (7 caractères refusés, « éèàçùâêî » = 8 accepté), `lock_then_unlock_roundtrip`, `wrong_password_is_generic_error`, `retry_delay_doubles_and_caps` (1,2,4,8,16,30,30), `unlock_too_early_is_refused_without_kdf` (supprimer le fichier après un échec : l'essai trop tôt renvoie `TooManyAttempts`, pas `ReadFailed`), `success_resets_failures`, `should_auto_lock_after_timeout`, `touch_postpones_auto_lock`, `slept_detects_wall_clock_jump`, `restorable_status_and_restore`, `unlock_missing_vault_is_no_vault`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml session` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** Même commande → PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(session): add vault session lifecycle with throttled unlock`.

### Task 5: Session — entrées

**Files:** Modify `src-tauri/src/session.rs`.

**Interfaces — Produces** (toutes renvoient `Locked` si verrouillé ; chaque mutation = clone, modification, `to_bytes` + `storage::write_vault`, puis substitution ; échec ⇒ `SaveFailed`, session inchangée) :
- `list_entries(&self) -> Result<Vec<EntrySummary>, SessionError>` (corbeille comprise ; le front filtre).
- `get_entry(&self, id: Uuid) -> Result<EntryDetail, SessionError>` ; `reveal_password(&self, id: Uuid) -> Result<SecretText, SessionError>` (`InvalidInput` si note).
- `create_entry(&mut self, input: EntryInput, now: i64) -> Result<EntryDetail, SessionError>` (titre vide après `trim` ⇒ `InvalidInput`).
- `update_entry(&mut self, id: Uuid, input: EntryInput, now: i64) -> Result<EntryDetail, SessionError>` (type différent ⇒ `InvalidInput` ; mot de passe changé via `Entry::set_login_password`).
- `duplicate_entry(&mut self, id, now) -> Result<EntryDetail, _>` (nouvel id, titre + « (copie) », dates = `now`, historique vide, hors corbeille).
- `trash_entry`, `restore_entry` (`deleted_at`), `delete_entry` (seulement si à la corbeille, sinon `InvalidInput`) : `-> Result<(), _>` ; `empty_trash(&mut self) -> Result<usize, _>`.

- [ ] **Step 1: Tests qui échouent** — `create_entry_persists_across_lock`, `list_excludes_nothing_and_marks_trash`, `reveal_password_returns_login_password`, `reveal_password_on_note_is_invalid`, `update_keeps_password_when_none`, `update_password_pushes_history`, `update_unknown_id_is_not_found`, `update_cannot_change_kind`, `duplicate_gets_new_id_and_suffix`, `trash_restore_delete_cycle`, `delete_requires_trash`, `empty_trash_counts`, `empty_title_is_invalid`, `commands_fail_when_locked`, `failed_save_leaves_session_unchanged` (remplacer le dossier du coffre par un fichier ou créer un dossier `vault.cipher.tmp`, puis `create_entry` ⇒ `SaveFailed` et `list_entries` inchangée).
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml session` → Expected: FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(session): add entry CRUD with save-then-commit`.

### Task 6: Session — changement du mot de passe maître

**Files:** Modify `src-tauri/src/session.rs`.

**Interfaces — Produces:** `change_master_password(&mut self, current: &SecretText, new: &SecretText, now: Instant) -> Result<(), SessionError>`.
Ordre : attente croissante respectée ; `verify_password(current)` (échec ⇒ `WrongPassword` + échec compté) ; `PasswordTooShort` ; clone + `change_password(new, (self.kdf)())` ; `write_vault` (échec ⇒ `SaveFailed`, session inchangée) ; substitution ; pour chaque `bak1..3` présent : `reencrypt_backup(bytes, current)` puis `write_file_atomic`, ou `remove_backup` si illisible avec `current`. Une erreur pendant la réécriture des sauvegardes n'annule pas le changement (le coffre est déjà écrit) : elle est ignorée au mieux et la sauvegarde concernée supprimée si possible.

- [ ] **Step 1: Tests qui échouent** — `change_password_old_refused_new_accepted_data_intact`, `change_password_wrong_current_is_refused_and_throttled`, `change_password_rejects_short_new`, `change_password_rewrites_backups` (chaque `bak*` s'ouvre avec le nouveau, plus avec l'ancien), `change_password_removes_backups_unreadable_with_old_password` (une `bak3` écrite sous un 3ᵉ mot de passe disparaît), `change_password_locked_is_refused`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml session` → FAIL.
- [ ] **Step 3:** Implémenter.
- [ ] **Step 4:** PASS ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(session): change master password and rewrite backups`.

### Task 7: Couche Tauri

**Files:** Modify `src-tauri/src/commands.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/preferences.rs`, `src-tauri/build.rs`, `src-tauri/capabilities/default.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` ; docs `CLAUDE.md`.

**Interfaces — Produces** (commandes, noms exacts) : `vault_status`, `create_vault(password)`, `unlock_vault(password)`, `lock_vault`, `change_master_password(current, new)`, `restore_backup`, `report_activity`, `list_entries`, `get_entry(id)`, `reveal_password(id)`, `create_entry(input)`, `update_entry(id, input)`, `duplicate_entry(id)`, `trash_entry(id)`, `restore_entry(id)`, `delete_entry(id)`, `empty_trash`, plus les 3 de la phase 2.
- `pub struct SessionState(pub Arc<Mutex<Session>>)` ; mutex empoisonné ⇒ `Locked`, jamais de panique.
- `create_vault`, `unlock_vault`, `change_master_password` : `async`, travail dans `tauri::async_runtime::spawn_blocking`. Les autres : synchrones, chacune appelle `touch`.
- `reveal_password` renvoie `String` (copie assumée, limite documentée).
- `lock_vault` et le surveillant émettent `vault-locked` (payload `()`).
- `preferences::Preferences.auto_lock_minutes: Option<u32>` (`#[serde(default)]`), `auto_lock_after(&self) -> Duration` (`None`/0 ⇒ 5 min, plafond 1 440).
- Surveillant : fil lancé dans `setup`, tic 5 s, verrouille si `should_auto_lock` ou `slept`, uniquement si déverrouillé.
- `RunEvent::Exit` ⇒ `lock()` (via `.build(...)` + `.run(|app, event| …)`).
- `tauri-plugin-single-instance` enregistré **en premier** ; au second lancement : `show`, `unminimize`, `set_focus` sur `main`.
- `build.rs` : `tauri_build::try_build(Attributes::new().app_manifest(AppManifest::new().commands(&[...toutes les commandes...])))`.
- Capability : `allow-<commande-en-kebab-case>` pour chaque commande.
- CSP : `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src ipc: http://ipc.localhost`.
- Données : `app.path().app_data_dir()`.

- [ ] **Step 1: Tests qui échouent** — dans `preferences.rs` : `auto_lock_defaults_to_five_minutes`, `auto_lock_zero_means_default`, `auto_lock_is_capped`, `old_preferences_file_still_loads`.
- [ ] **Step 2:** `cargo test --manifest-path src-tauri/Cargo.toml preferences` → FAIL.
- [ ] **Step 3:** Implémenter toute la couche.
- [ ] **Step 4:** `pnpm build` puis `pnpm check` → exit 0 ; `grep -c "allow-unlock-vault" src-tauri/gen/schemas/*.json` → au moins 1 ; `pnpm tauri dev` démarre, la fenêtre s'affiche, aucune erreur ACL dans le terminal (arrêter ensuite uniquement le PID lancé).
- [ ] **Step 5:** Mettre à jour `CLAUDE.md` (nouveaux modules, commandes, plugin single-instance). Commit `feat(tauri): expose session commands with a minimal ACL`.

### Task 8: Front — `api.ts` et rapporteur d'activité

**Files:** Create `src/lib/api.ts`, `src/lib/api.test.ts`, `src/lib/activity.ts`, `src/lib/activity.test.ts` ; Modify `src/lib/windowStyle.ts` (passe par `api.ts`), `src/App.tsx` (démarre le rapporteur).

**Interfaces — Produces:**
- Types miroirs : `VaultStatus`, `EntryKindTag`, `EntrySummary`, `EntryDetail`, `HistoryStamp`, `EntryInput`, `EntryFieldsInput`, `ApiError { code: ApiErrorCode; message: string; retryAfterMs?: number }`.
- Une fonction par commande, mêmes noms en camelCase (`vaultStatus()`, `createVault(password)`, `unlockVault(password)`, `lockVault()`, `changeMasterPassword(current, next)`, `restoreBackup()`, `reportActivity()`, `listEntries()`, `getEntry(id)`, `revealPassword(id)`, `createEntry(input)`, `updateEntry(id, input)`, `duplicateEntry(id)`, `trashEntry(id)`, `restoreEntry(id)`, `deleteEntry(id)`, `emptyTrash()`, `getWindowStyle()`, `setWindowStyle(style)`, `restartApp()`).
- `isApiError(e: unknown): e is ApiError` ; `onVaultLocked(cb: () => void): Promise<() => void>` (`listen("vault-locked")`).
- `startActivityReporter(report: () => Promise<void>, now?: () => number): () => void` : écoute `pointerdown`, `keydown`, `wheel` sur `window`, appelle `report` au plus une fois par 30 000 ms, erreurs avalées ; renvoie la fonction d'arrêt. Hors Tauri (`isTauri()` faux) : `App` ne le démarre pas.

- [ ] **Step 1: Tests qui échouent** — `api.test.ts` (mock de `@tauri-apps/api/core`) : chaque fonction appelle la bonne commande avec les bons arguments (`unlockVault("x")` ⇒ `invoke("unlock_vault", { password: "x" })`, `updateEntry` ⇒ `{ id, input }`, `changeMasterPassword` ⇒ `{ current, new: next }`) ; `isApiError` ; `activity.test.ts` (faux temps) : premier événement ⇒ 1 appel ; 2ᵉ événement à 10 s ⇒ toujours 1 ; à 31 s ⇒ 2 ; après arrêt ⇒ plus d'appel ; un rejet de `report` ne lève rien.
- [ ] **Step 2:** `pnpm test` → FAIL.
- [ ] **Step 3:** Implémenter ; `windowStyle.ts` réutilise `getWindowStyle`/`setWindowStyle`/`restartApp`.
- [ ] **Step 4:** `pnpm test` → PASS (tests de la phase 2 toujours verts) ; `pnpm check` → exit 0.
- [ ] **Step 5:** Commit `feat(api): add typed front-end API and activity reporter`.

## Fin de phase

- `pnpm check` → exit 0 ; CI verte sur la branche `phase-4-session` (Windows + Linux).
- Lancer `pnpm tauri dev` : la fenêtre s'ouvre, aucune erreur ; arrêter uniquement le PID lancé.
- Mettre à jour `RAPPORT_NUIT.md` / message de fin : ce qui est fait, comment tester (tests seulement, écrans en phase 5).
