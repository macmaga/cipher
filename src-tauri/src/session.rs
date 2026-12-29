//! Vault session: lifecycle (create, unlock, lock, restore), throttled unlock and auto-lock.
//!
//! The session owns the in-memory `UnlockedVault`. Time is injected (`Instant` arguments) so the
//! throttle and the auto-lock are testable without sleeping.

use crate::browser::protocol::Account;
use crate::browser::site::{Origin, SiteMatch, match_site};
use crate::crypto::KdfParams;
use crate::dto::{
    CsvPreview, EntryDetail, EntryFieldsInput, EntryInput, EntrySummary, ImportResult,
    SessionError, VaultStatus,
};
use crate::email::{EmailGate, EmailStatus, Purpose};
use crate::format::{self, UnlockedVault};
use crate::recovery::RecoveryKey;
use crate::storage;
use crate::transfer::{self, CsvSource};
use crate::vault::{Entry, EntryKind, SecretText, VaultData};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};
use uuid::Uuid;
use zeroize::Zeroizing;

/// Source of Argon2 parameters used when creating a vault (production: `crypto::calibrate`).
pub type KdfProvider = fn() -> KdfParams;

const MIN_PASSWORD_CHARS: usize = 8;
const MAX_RETRY_DELAY_SECS: u64 = 30;
/// A wall-clock jump larger than this between two ticks means the machine slept.
const SLEEP_JUMP: Duration = Duration::from_secs(60);

/// Trimmed title, or `InvalidInput` when empty.
fn valid_title(title: &str) -> Result<String, SessionError> {
    let t = title.trim();
    if t.is_empty() {
        return Err(SessionError::InvalidInput);
    }
    Ok(t.to_string())
}

/// Delay imposed after `failures` consecutive wrong passwords: 1, 2, 4, 8, 16 s, then 30 s.
pub(crate) fn retry_delay(failures: u32) -> Duration {
    if failures == 0 {
        return Duration::ZERO;
    }
    let secs = 1u64
        .checked_shl(failures - 1)
        .unwrap_or(u64::MAX)
        .min(MAX_RETRY_DELAY_SECS);
    Duration::from_secs(secs)
}

/// True when the wall clock advanced by more than 60 s (system sleep). A clock set backwards is not a sleep.
pub fn slept(previous_wall: SystemTime, now_wall: SystemTime) -> bool {
    now_wall
        .duration_since(previous_wall)
        .map(|d| d > SLEEP_JUMP)
        .unwrap_or(false)
}

/// The injected `now` advanced by the real time spent since `started` (the KDF run), so that a
/// failure delay starts when the attempt ends. Never panics on overflow.
fn after(now: Instant, started: Instant) -> Instant {
    now.checked_add(started.elapsed()).unwrap_or(now)
}

/// Failed-attempt counter shared by unlock and (later) master-password change.
#[derive(Debug, Default)]
struct Throttle {
    failures: u32,
    last_failure: Option<Instant>,
}

impl Throttle {
    /// `Err(TooManyAttempts)` while the delay since the last failure has not elapsed.
    fn check(&self, now: Instant) -> Result<(), SessionError> {
        let Some(last) = self.last_failure else {
            return Ok(());
        };
        let wait = retry_delay(self.failures);
        // Measured from the deadline: `last` may be later than an injected `now` (it includes the
        // KDF duration of the failed attempt).
        let Some(deadline) = last.checked_add(wait) else {
            return Ok(());
        };
        let remaining = deadline.saturating_duration_since(now);
        if remaining.is_zero() {
            return Ok(());
        }
        // Round up to the next millisecond so the front never retries a hair too early.
        let ms = remaining
            .as_nanos()
            .div_ceil(1_000_000)
            .min(u128::from(u64::MAX)) as u64;
        Err(SessionError::TooManyAttempts {
            retry_after_ms: ms.max(1),
        })
    }

    fn record_failure(&mut self, now: Instant) {
        self.failures = self.failures.saturating_add(1);
        self.last_failure = Some(now);
    }

    fn reset(&mut self) {
        self.failures = 0;
        self.last_failure = None;
    }
}

/// A file chosen by the user, waiting for a password or a confirmation. Forgotten by a lock.
enum PendingImport {
    /// Still encrypted.
    Backup(Zeroizing<Vec<u8>>),
    Csv(Vec<Entry>),
}

/// Most accounts offered for one page, and longest text shown for each: an answer must stay small.
const MAX_ACCOUNTS: usize = 30;
const MAX_SHOWN: usize = 80;
/// A question asked from the browser is forgotten after this long.
const SITE_CHANGE_LIFETIME: Duration = Duration::from_secs(120);

/// What a click on an account in the browser gives.
#[derive(Debug)]
pub enum Fill {
    Credentials {
        username: String,
        password: SecretText,
    },
    /// Saved for another address of the same site: Cipher asks first.
    NeedsConfirmation,
}

/// "Use this account on that address from now on?"
#[derive(Clone, Debug)]
pub struct SiteChange {
    /// Tells this question from the next one.
    pub key: Uuid,
    id: Uuid,
    pub title: String,
    pub from: String,
    to: Origin,
    since: Instant,
}

impl SiteChange {
    pub fn to(&self) -> String {
        self.to.to_url()
    }
}

pub struct Session {
    dir: PathBuf,
    auto_lock_after: Duration,
    kdf: KdfProvider,
    vault: Option<UnlockedVault>,
    last_activity: Instant,
    throttle: Throttle,
    /// Recovery key shown to the user, active only once they typed its end back.
    pending_recovery: Option<RecoveryKey>,
    /// The master password was just set (creation, change, recovery): a recovery key may be made
    /// once without asking for it again. Cleared by that key or a lock.
    recovery_grant: bool,
    email: EmailGate,
    pending_import: Option<PendingImport>,
    /// Attempts on the password of an imported backup. Apart from `throttle`: opening one's own
    /// backup must not clear the delay of the master password.
    import_throttle: Throttle,
    /// The master password was just typed again: one readable export is allowed.
    export_grant: bool,
    pending_site: Option<SiteChange>,
}

impl Session {
    pub fn new(dir: PathBuf, auto_lock_after: Duration, kdf: KdfProvider, now: Instant) -> Self {
        Self {
            email: EmailGate::load(&dir),
            dir,
            auto_lock_after,
            kdf,
            vault: None,
            last_activity: now,
            throttle: Throttle::default(),
            pending_recovery: None,
            recovery_grant: false,
            pending_import: None,
            import_throttle: Throttle::default(),
            export_grant: false,
            pending_site: None,
        }
    }

    pub fn status(&self) -> VaultStatus {
        if self.vault.is_some() {
            VaultStatus::Unlocked
        } else if storage::vault_exists(&self.dir) {
            VaultStatus::Locked
        } else if storage::any_backup_exists(&self.dir) {
            VaultStatus::Restorable
        } else {
            VaultStatus::NoVault
        }
    }

    /// Cipher's data folder.
    pub fn dir(&self) -> &Path {
        &self.dir
    }

    pub fn is_unlocked(&self) -> bool {
        self.vault.is_some()
    }

    pub fn create(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError> {
        if self.vault.is_some()
            || storage::vault_exists(&self.dir)
            || storage::any_backup_exists(&self.dir)
        {
            return Err(SessionError::AlreadyExists);
        }
        if password.expose().chars().count() < MIN_PASSWORD_CHARS {
            return Err(SessionError::PasswordTooShort);
        }
        let vault = format::create_vault(password.expose().as_bytes(), (self.kdf)())?;
        let bytes = vault.to_bytes().map_err(|_| SessionError::SaveFailed)?;
        // An address left by a vault removed by hand is not this one's.
        storage::remove_email(&self.dir).map_err(|_| SessionError::SaveFailed)?;
        self.email.forget();
        storage::write_vault(&self.dir, &bytes).map_err(|_| SessionError::SaveFailed)?;
        self.vault = Some(vault);
        self.recovery_grant = true;
        self.last_activity = now;
        Ok(())
    }

    pub fn unlock(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError> {
        if self.vault.is_some() {
            return Err(SessionError::InvalidInput);
        }
        self.throttle.check(now)?;
        if !storage::vault_exists(&self.dir) {
            return Err(SessionError::NoVault);
        }
        let bytes = storage::read_vault(&self.dir).map_err(|_| SessionError::ReadFailed)?;
        let kdf_started = Instant::now();
        match format::unlock(&bytes, password.expose().as_bytes()) {
            Ok(vault) => {
                self.finish_backups(&vault);
                self.vault = Some(vault);
                self.last_activity = now;
                self.throttle.reset();
                self.email.end_reset(&self.dir);
                Ok(())
            }
            Err(e) => {
                let err = SessionError::from(e);
                if matches!(err, SessionError::WrongPassword) {
                    // The delay starts when the attempt ends, not before Argon2 ran.
                    self.throttle.record_failure(after(now, kdf_started));
                }
                Err(err)
            }
        }
    }

    /// Drops the in-memory vault (its secret fields are zeroized on drop). Throttle state is kept.
    /// A recovery key not confirmed yet and a chosen file are forgotten.
    pub fn lock(&mut self) {
        self.vault = None;
        self.pending_import = None;
        self.export_grant = false;
        self.pending_recovery = None;
        self.recovery_grant = false;
        self.pending_site = None;
    }

    pub fn touch(&mut self, now: Instant) {
        self.last_activity = now;
    }

    /// Applies a new inactivity delay at once (the timer itself is not reset).
    pub fn set_auto_lock_after(&mut self, after: Duration) {
        self.auto_lock_after = after;
    }

    pub fn should_auto_lock(&self, now: Instant) -> bool {
        self.vault.is_some()
            && now.saturating_duration_since(self.last_activity) >= self.auto_lock_after
    }

    /// Test mode: as if the last activity were one auto-lock delay ago.
    #[cfg(feature = "admin-test")]
    pub fn make_idle(&mut self, now: Instant) -> Result<(), SessionError> {
        self.vault()?;
        self.last_activity = now
            .checked_sub(self.auto_lock_after)
            .ok_or(SessionError::InvalidInput)?;
        Ok(())
    }

    /// Test mode: replaces the whole content of the open (test) vault.
    #[cfg(any(test, feature = "admin-test"))]
    pub fn replace_entries(&mut self, data: VaultData) -> Result<(), SessionError> {
        self.mutate(|vault| {
            *vault = data;
            Ok(())
        })
    }

    /// Restores the latest backup as the live vault; only allowed when the status is `Restorable`.
    pub fn restore_backup(&mut self) -> Result<(), SessionError> {
        if self.status() != VaultStatus::Restorable {
            return Err(SessionError::InvalidInput);
        }
        storage::restore_latest_backup(&self.dir).map_err(|_| SessionError::SaveFailed)
    }

    /// Unlocks, or when the vault does not open, opens the latest backup that `password` opens and
    /// makes it the vault. Only for a user who asked for it: a wrong password and a damaged file
    /// look the same. Returns when that backup was saved (ms), `None` when none was needed.
    pub fn open_automatic_backup(
        &mut self,
        password: &SecretText,
        now_millis: i64,
        now: Instant,
    ) -> Result<Option<i64>, SessionError> {
        match self.unlock(password, now) {
            Ok(()) => return Ok(None),
            Err(SessionError::WrongPassword) => {}
            // Among others a vault of a newer Cipher: it is not damaged.
            Err(e) => return Err(e),
        }
        let numbers = 1..=storage::BACKUP_COUNT;
        let in_place = numbers.clone().map(|n| storage::backup_path(&self.dir, n));
        // After an interrupted change of keys, only these open with the new password.
        let staged = numbers.map(|n| storage::staged_backup_path(&self.dir, n));
        for path in in_place.chain(staged) {
            let Ok(bytes) = std::fs::read(&path) else {
                continue;
            };
            let Ok(vault) = format::unlock(&bytes, password.expose().as_bytes()) else {
                continue;
            };
            let saved = std::fs::metadata(&path)
                .and_then(|meta| meta.modified())
                .ok()
                .and_then(|time| time.duration_since(SystemTime::UNIX_EPOCH).ok())
                .map_or(now_millis, |age| age.as_millis() as i64);
            storage::replace_damaged_vault(&self.dir, &format!("damaged-{now_millis}"), &bytes)
                .map_err(|_| SessionError::SaveFailed)?;
            self.finish_backups(&vault);
            self.vault = Some(vault);
            self.last_activity = now;
            self.throttle.reset();
            self.email.end_reset(&self.dir);
            return Ok(Some(saved));
        }
        Err(SessionError::WrongPassword)
    }

    /// Changes the master password. The current password is re-verified (throttled like unlock),
    /// the DEK is rotated, and the backups are re-encrypted under the new password so that none
    /// stays readable with the old one (see `save_with_new_keys`).
    pub fn change_master_password(
        &mut self,
        current: &SecretText,
        next: &SecretText,
        now: Instant,
    ) -> Result<(), SessionError> {
        self.vault()?;
        // Free check first: a too-short `next` costs no Argon2 run and is not a failed attempt.
        if next.expose().chars().count() < MIN_PASSWORD_CHARS {
            return Err(SessionError::PasswordTooShort);
        }
        self.verify_current(current, now)?;
        let mut updated = self.vault()?.clone();
        updated.change_password(next.expose().as_bytes(), (self.kdf)())?;
        let old_password = current.expose().as_bytes();
        self.save_with_new_keys(&updated, |old| updated.reencrypt_backup(old, old_password))?;
        self.vault = Some(updated);
        self.pending_recovery = None;
        self.recovery_grant = true;
        self.last_activity = now;
        Ok(())
    }

    /// Throttled check of the master password while unlocked.
    fn verify_current(&mut self, current: &SecretText, now: Instant) -> Result<(), SessionError> {
        self.throttle.check(now)?;
        let kdf_started = Instant::now();
        if !self.vault()?.verify_password(current.expose().as_bytes()) {
            // The delay starts when the attempt ends, not before Argon2 ran.
            self.throttle.record_failure(after(now, kdf_started));
            return Err(SessionError::WrongPassword);
        }
        self.throttle.reset();
        Ok(())
    }

    /// Writes `updated`, whose keys changed, so that no backup stays readable with a retired
    /// password or recovery key. The backups are first re-encrypted beside the old ones, then the
    /// vault is written, then they are put in place: an interruption leaves either everything as
    /// it was, or the end of the work to `finish_backups` at the next unlock. A backup that
    /// `reencrypt` cannot open is removed.
    fn save_with_new_keys(
        &self,
        updated: &UnlockedVault,
        reencrypt: impl Fn(&[u8]) -> Result<Vec<u8>, format::VaultError>,
    ) -> Result<(), SessionError> {
        let bytes = updated.to_bytes().map_err(|_| SessionError::SaveFailed)?;
        let written = self
            .stage_backups(&bytes, reencrypt)
            .and_then(|()| storage::write_file_atomic(&storage::vault_path(&self.dir), &bytes));
        if written.is_err() {
            // Not the keys of the vault: ignored, then removed by a later unlock if this fails.
            let _ = storage::discard_staged_backups(&self.dir);
            return Err(SessionError::SaveFailed);
        }
        self.finish_backups(updated);
        Ok(())
    }

    fn stage_backups(
        &self,
        vault: &[u8],
        reencrypt: impl Fn(&[u8]) -> Result<Vec<u8>, format::VaultError>,
    ) -> std::io::Result<()> {
        let old = storage::backups_after_rotation(&self.dir);
        storage::discard_staged_backups(&self.dir)?;
        // bak1 last, and always: it marks a complete set.
        for (i, old) in old.iter().enumerate().rev() {
            let n = i + 1;
            let new = old.as_deref().and_then(|old| reencrypt(old).ok());
            let new = new.or_else(|| (n == 1).then(|| vault.to_vec()));
            if let Some(new) = new {
                storage::write_file_atomic(&storage::staged_backup_path(&self.dir, n), &new)?;
            }
        }
        Ok(())
    }

    /// Ends an interrupted change of keys. Best effort: see `old_backups_remain`.
    fn finish_backups(&self, vault: &UnlockedVault) {
        let _ = storage::finish_staged_backups(&self.dir, |file| format::has_keys_of(file, vault));
    }

    /// Whether a backup may still open with a retired password or recovery key.
    pub fn old_backups_remain(&self) -> bool {
        storage::staged_backups_exist(&self.dir)
    }

    /// Whether the unlocked vault has a recovery key.
    pub fn has_recovery_key(&self) -> Result<bool, SessionError> {
        Ok(self.vault()?.has_recovery_key())
    }

    /// Whether the vault file says it has a recovery key (lock screen). An unreadable file is an
    /// error, never "no key".
    pub fn recovery_available(&self) -> Result<bool, SessionError> {
        let bytes = storage::read_vault(&self.dir).map_err(|_| SessionError::ReadFailed)?;
        Ok(format::file_has_recovery_key(&bytes)?)
    }

    /// Makes a new recovery key and returns its text, to show once. Nothing is saved until
    /// `confirm_recovery_key`; the previous key, if any, keeps working until then. `current` may
    /// be omitted only once, right after the master password was set.
    pub fn begin_recovery_key(
        &mut self,
        current: Option<&SecretText>,
        now: Instant,
    ) -> Result<SecretText, SessionError> {
        self.vault()?;
        match current {
            // A given password is always checked, even when it could have been omitted.
            Some(current) => self.verify_current(current, now)?,
            None if self.recovery_grant => {}
            None => return Err(SessionError::WrongPassword),
        }
        self.recovery_grant = false;
        let key = RecoveryKey::generate();
        let text = key.to_text();
        self.pending_recovery = Some(key);
        self.last_activity = now;
        Ok(text)
    }

    /// The recovery key on screen (made, not confirmed yet), so that Rust can copy it.
    pub fn pending_recovery_text(&self) -> Result<SecretText, SessionError> {
        self.vault()?;
        let key = self.pending_recovery.as_ref();
        Ok(key.ok_or(SessionError::InvalidInput)?.to_text())
    }

    /// Activates the pending recovery key once the user typed its last two groups back.
    pub fn confirm_recovery_key(
        &mut self,
        typed: &SecretText,
        now: Instant,
    ) -> Result<(), SessionError> {
        let previous = self.vault()?;
        let key = self
            .pending_recovery
            .as_ref()
            .filter(|key| key.check_matches(typed.expose()))
            .ok_or(SessionError::InvalidInput)?;
        let mut updated = previous.clone();
        updated.set_recovery_key(key, previous.kdf_params())?;
        self.save_with_new_keys(&updated, |old| updated.reencrypt_backup_of(old, previous))?;
        self.vault = Some(updated);
        self.pending_recovery = None;
        self.last_activity = now;
        Ok(())
    }

    /// Lock screen: opens the vault with its recovery key and sets a new master password. The key
    /// is retired. Throttled like `unlock`; any failure leaves the files untouched.
    pub fn recover(
        &mut self,
        key: &SecretText,
        next: &SecretText,
        now: Instant,
    ) -> Result<(), SessionError> {
        if self.status() != VaultStatus::Locked {
            return Err(SessionError::InvalidInput);
        }
        if next.expose().chars().count() < MIN_PASSWORD_CHARS {
            return Err(SessionError::PasswordTooShort);
        }
        // The link AND the key, when an address is registered.
        self.email.check_reset(now)?;
        // Not a well-formed key: refused for free, and not counted as an attempt.
        let key = RecoveryKey::parse(key.expose()).ok_or(SessionError::WrongRecoveryKey)?;
        self.throttle.check(now)?;
        let bytes = storage::read_vault(&self.dir).map_err(|_| SessionError::ReadFailed)?;
        let kdf_started = Instant::now();
        let password = next.expose().as_bytes();
        let vault = match format::recover(&bytes, &key, password, (self.kdf)()) {
            Ok(vault) => vault,
            Err(format::VaultError::WrongPasswordOrCorrupted) => {
                self.throttle.record_failure(after(now, kdf_started));
                return Err(SessionError::WrongRecoveryKey);
            }
            Err(e) => return Err(e.into()),
        };
        self.save_with_new_keys(&vault, |old| {
            vault.reencrypt_backup_with_recovery(old, &key)
        })?;
        self.throttle.reset();
        self.email.end_reset(&self.dir);
        self.vault = Some(vault);
        self.recovery_grant = true;
        self.last_activity = now;
        Ok(())
    }

    /// Lock screen, no password and no key: moves the vault and its backups aside (never deleted)
    /// so that an empty one can be created.
    pub fn archive_vault(&mut self, now_millis: i64) -> Result<(), SessionError> {
        if self.status() != VaultStatus::Locked {
            return Err(SessionError::InvalidInput);
        }
        storage::archive_vault(&self.dir, &format!("archive-{now_millis}"))
            .map_err(|_| SessionError::SaveFailed)?;
        self.email.forget();
        self.throttle.reset();
        Ok(())
    }

    #[cfg(any(test, feature = "admin-test"))]
    pub fn set_link_service(&mut self, service: Box<dyn crate::email::LinkService>) {
        self.email.set_service(service);
    }

    #[cfg(feature = "admin-test")]
    pub fn forget_email(&mut self) {
        self.email.forget();
    }

    #[cfg(feature = "admin-test")]
    pub fn age_outage(&mut self) -> Result<(), SessionError> {
        self.email.age_outage(&self.dir)
    }

    /// State of the email part, after asking the service about the pending link.
    pub fn email_status(&mut self, now: Instant) -> Result<EmailStatus, SessionError> {
        self.email.refresh(&self.dir, now)
    }

    /// Emails a link to check `address`. Replacing an address asks for the master password: an
    /// open session left alone must not redirect the reset emails.
    pub fn send_verification_email(
        &mut self,
        address: &str,
        current: Option<&SecretText>,
        now: Instant,
    ) -> Result<(), SessionError> {
        self.vault()?;
        if self.email.address().is_some() {
            self.verify_current(current.ok_or(SessionError::WrongPassword)?, now)?;
        }
        self.email.send(Purpose::Verify, address, now)
    }

    /// Password forgotten: emails a link to the registered address.
    pub fn send_reset_email(&mut self, now: Instant, wall_ms: i64) -> Result<(), SessionError> {
        if self.status() != VaultStatus::Locked {
            return Err(SessionError::InvalidInput);
        }
        self.email.send_reset(&self.dir, now, wall_ms)
    }

    /// The unlocked vault, or `Locked`. Shared by the entry operations.
    fn vault(&self) -> Result<&UnlockedVault, SessionError> {
        self.vault.as_ref().ok_or(SessionError::Locked)
    }

    /// Save-then-commit: applies `f` to a clone of the vault, persists the result, and only then
    /// replaces the live vault. Any failure leaves the session untouched.
    fn mutate<T>(
        &mut self,
        f: impl FnOnce(&mut VaultData) -> Result<T, SessionError>,
    ) -> Result<T, SessionError> {
        let mut next = self.vault()?.clone();
        let out = f(next.data_mut())?;
        let bytes = next.to_bytes().map_err(|_| SessionError::SaveFailed)?;
        // A save rotates the backups: those still waiting must be in place before.
        self.finish_backups(&next);
        storage::write_vault(&self.dir, &bytes).map_err(|_| SessionError::SaveFailed)?;
        self.vault = Some(next);
        Ok(out)
    }

    /// The vault as an ordinary vault file, freshly encrypted: same password, same recovery key.
    pub fn export_backup(&self) -> Result<Vec<u8>, SessionError> {
        self.vault()?
            .to_bytes()
            .map_err(|_| SessionError::ExportFailed)
    }

    /// Keeps a vault file chosen by the user until its password comes.
    pub fn stage_backup(&mut self, bytes: Zeroizing<Vec<u8>>) -> Result<(), SessionError> {
        self.pending_import = None;
        if !matches!(self.status(), VaultStatus::Unlocked | VaultStatus::NoVault) {
            return Err(SessionError::Locked);
        }
        match format::file_has_recovery_key(&bytes) {
            Ok(_) => {}
            Err(format::VaultError::UnsupportedVersion(_)) => {
                return Err(SessionError::UnsupportedVersion);
            }
            Err(_) => return Err(SessionError::InvalidFile),
        }
        self.pending_import = Some(PendingImport::Backup(bytes));
        Ok(())
    }

    /// Opens the chosen vault file. It stays pending: a mistyped password can be corrected.
    fn unlock_pending(
        &mut self,
        password: &SecretText,
        now: Instant,
    ) -> Result<UnlockedVault, SessionError> {
        let Some(PendingImport::Backup(bytes)) = &self.pending_import else {
            return Err(SessionError::InvalidInput);
        };
        self.import_throttle.check(now)?;
        let kdf_started = Instant::now();
        let opened =
            format::unlock(bytes, password.expose().as_bytes()).map_err(SessionError::from);
        match &opened {
            Ok(_) => self.import_throttle.reset(),
            Err(SessionError::WrongPassword) => {
                self.import_throttle.record_failure(after(now, kdf_started));
            }
            Err(_) => {}
        }
        opened
    }

    /// Adds the entries of the chosen backup that this vault does not have. Never replaces one.
    pub fn import_backup(
        &mut self,
        password: &SecretText,
        now: Instant,
    ) -> Result<ImportResult, SessionError> {
        self.vault()?;
        let backup = self.unlock_pending(password, now)?;
        let mut ids: HashSet<Uuid> = self.vault()?.data().entries.iter().map(|e| e.id).collect();
        let all = &backup.data().entries;
        let new: Vec<Entry> = all.iter().filter(|e| ids.insert(e.id)).cloned().collect();
        self.add_entries(new, all.len())
    }

    /// First launch: the chosen backup becomes the vault, with its own password, and is open.
    pub fn open_backup(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError> {
        if self.status() != VaultStatus::NoVault {
            return Err(SessionError::AlreadyExists);
        }
        let vault = self.unlock_pending(password, now)?;
        let bytes = vault.to_bytes().map_err(|_| SessionError::SaveFailed)?;
        storage::remove_email(&self.dir).map_err(|_| SessionError::SaveFailed)?;
        self.email.forget();
        storage::write_vault(&self.dir, &bytes).map_err(|_| SessionError::SaveFailed)?;
        self.pending_import = None;
        self.vault = Some(vault);
        self.last_activity = now;
        Ok(())
    }

    /// Reads a CSV file and says what it would add. Nothing is written yet.
    pub fn stage_csv(&mut self, bytes: &[u8], now: i64) -> Result<CsvPreview, SessionError> {
        self.stage_csv_from(bytes, now, None)
    }

    /// The same, for a file that must come from `source`.
    pub fn stage_csv_from(
        &mut self,
        bytes: &[u8],
        now: i64,
        source: Option<CsvSource>,
    ) -> Result<CsvPreview, SessionError> {
        self.pending_import = None;
        let current = &self.vault()?.data().entries;
        let parsed = transfer::parse_csv(bytes, now)?;
        if source.is_some_and(|source| source != parsed.source) {
            return Err(SessionError::InvalidFile);
        }
        let known = transfer::duplicates(current, &parsed.entries);
        let duplicates = known.iter().filter(|known| **known).count();
        let preview = CsvPreview {
            source: parsed.source,
            new_entries: known.len() - duplicates,
            duplicates,
            rejected: parsed.rejected,
        };
        self.pending_import = Some(PendingImport::Csv(parsed.entries));
        Ok(preview)
    }

    pub fn import_csv(&mut self) -> Result<ImportResult, SessionError> {
        let current = &self.vault()?.data().entries;
        let Some(PendingImport::Csv(entries)) = &self.pending_import else {
            return Err(SessionError::InvalidInput);
        };
        let known = transfer::duplicates(current, entries);
        let new = entries.iter().zip(&known).filter(|(_, known)| !**known);
        self.add_entries(new.map(|(entry, _)| entry.clone()).collect(), known.len())
    }

    /// Adds everything in one write, or nothing. Without a new entry, writes nothing: each write
    /// pushes a backup out.
    fn add_entries(&mut self, new: Vec<Entry>, total: usize) -> Result<ImportResult, SessionError> {
        let added = new.len();
        if added > 0 {
            self.mutate(|data| {
                data.entries.extend(new);
                Ok(())
            })?;
        }
        self.pending_import = None;
        Ok(ImportResult {
            added,
            known: total - added,
        })
    }

    /// Forgets the chosen file and an export not finished.
    pub fn cancel_transfer(&mut self) {
        self.pending_import = None;
        self.export_grant = false;
    }

    /// Checks the master password again, for one `export_csv`.
    pub fn allow_csv_export(
        &mut self,
        password: &SecretText,
        now: Instant,
    ) -> Result<(), SessionError> {
        self.export_grant = false;
        self.verify_current(password, now)?;
        self.export_grant = true;
        Ok(())
    }

    /// Every entry outside the trash, passwords readable.
    pub fn export_csv(&mut self) -> Result<Zeroizing<Vec<u8>>, SessionError> {
        self.vault()?;
        if !std::mem::take(&mut self.export_grant) {
            return Err(SessionError::WrongPassword);
        }
        transfer::export_csv(&self.vault()?.data().entries)
    }

    fn find(&self, id: Uuid) -> Result<&Entry, SessionError> {
        self.vault()?
            .data()
            .entries
            .iter()
            .find(|e| e.id == id)
            .ok_or(SessionError::NotFound)
    }

    /// All entries, trash included (the front filters on `deleted_at`).
    pub fn list_entries(&self) -> Result<Vec<EntrySummary>, SessionError> {
        Ok(self
            .vault()?
            .data()
            .entries
            .iter()
            .map(EntrySummary::from)
            .collect())
    }

    pub fn get_entry(&self, id: Uuid) -> Result<EntryDetail, SessionError> {
        self.find(id).map(EntryDetail::from)
    }

    /// The login password, requested only on "show" or "copy".
    pub fn reveal_password(&self, id: Uuid) -> Result<SecretText, SessionError> {
        match &self.find(id)?.kind {
            EntryKind::Login { password, .. } => Ok(password.clone()),
            EntryKind::SecureNote { .. } => Err(SessionError::InvalidInput),
        }
    }

    /// The entries offered for a page: exact address first. No password, nothing from the trash.
    pub fn accounts_for(&self, page: &Origin) -> Result<Vec<Account>, SessionError> {
        let shown = |text: &str| text.chars().take(MAX_SHOWN).collect::<String>();
        let mut found: Vec<(bool, String, Account)> = Vec::new();
        for entry in &self.vault()?.data().entries {
            let EntryKind::Login { url, username, .. } = &entry.kind else {
                continue;
            };
            if entry.deleted_at.is_some() {
                continue;
            }
            let Some(fit) = match_site(url, page) else {
                continue;
            };
            let exact = fit == SiteMatch::Exact;
            let account = Account {
                id: entry.id,
                title: shown(&entry.title),
                username: shown(username),
                url: shown(url),
                exact,
            };
            found.push((!exact, entry.title.to_lowercase(), account));
        }
        found.sort_by(|a, b| (a.0, &a.1).cmp(&(b.0, &b.1)));
        found.truncate(MAX_ACCOUNTS);
        Ok(found.into_iter().map(|(_, _, account)| account).collect())
    }

    /// The user picked an entry on a page. The address is checked again here.
    pub fn credentials_for(
        &mut self,
        id: Uuid,
        page: &Origin,
        now: Instant,
    ) -> Result<Fill, SessionError> {
        let entry = self.find(id)?;
        if entry.deleted_at.is_some() {
            return Err(SessionError::NotFound);
        }
        let EntryKind::Login {
            url,
            username,
            password,
            ..
        } = &entry.kind
        else {
            return Err(SessionError::InvalidInput);
        };
        match match_site(url, page) {
            None => return Err(SessionError::InvalidInput),
            Some(SiteMatch::Exact) => {
                let fill = Fill::Credentials {
                    username: username.clone(),
                    password: password.clone(),
                };
                self.touch(now);
                return Ok(fill);
            }
            Some(SiteMatch::SameSite) => {}
        }
        self.pending_site = Some(SiteChange {
            key: Uuid::new_v4(),
            id,
            title: entry.title.clone(),
            from: url.clone(),
            to: page.clone(),
            since: now,
        });
        self.touch(now);
        Ok(Fill::NeedsConfirmation)
    }

    /// The question waiting for an answer.
    pub fn pending_site(&self, now: Instant) -> Option<&SiteChange> {
        self.pending_site
            .as_ref()
            .filter(|ask| now.saturating_duration_since(ask.since) < SITE_CHANGE_LIFETIME)
    }

    pub fn answer_site_change(
        &mut self,
        accept: bool,
        now: Instant,
        wall_ms: i64,
    ) -> Result<(), SessionError> {
        let ask = self.pending_site(now).cloned();
        self.pending_site = None;
        let ask = ask.ok_or(SessionError::NotFound)?;
        if !accept {
            return Ok(());
        }
        self.mutate(|data| {
            let entry = data
                .entries
                .iter_mut()
                .find(|e| e.id == ask.id && e.deleted_at.is_none())
                .ok_or(SessionError::NotFound)?;
            match &mut entry.kind {
                EntryKind::Login { url, .. } if *url == ask.from => *url = ask.to(),
                _ => return Err(SessionError::NotFound),
            }
            entry.updated_at = wall_ms;
            Ok(())
        })
    }

    pub fn create_entry(
        &mut self,
        input: EntryInput,
        now: i64,
    ) -> Result<EntryDetail, SessionError> {
        self.vault()?;
        let title = valid_title(&input.title)?;
        let kind = match input.fields {
            EntryFieldsInput::Login {
                url,
                username,
                password,
                notes,
            } => EntryKind::Login {
                url,
                username,
                password: password.unwrap_or_else(|| SecretText::new("")),
                notes,
                password_history: Vec::new(),
            },
            EntryFieldsInput::SecureNote { text } => EntryKind::SecureNote { text },
        };
        let mut entry = Entry::new(title, kind, now);
        entry.favorite = input.favorite;
        entry.tags = input.tags;
        entry.folder = input.folder;
        let detail = EntryDetail::from(&entry);
        self.mutate(|data| {
            data.entries.push(entry);
            Ok(())
        })?;
        Ok(detail)
    }

    pub fn update_entry(
        &mut self,
        id: Uuid,
        input: EntryInput,
        now: i64,
    ) -> Result<EntryDetail, SessionError> {
        self.mutate(|data| {
            let entry = data
                .entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or(SessionError::NotFound)?;
            let title = valid_title(&input.title)?;
            let new_password = match (&mut entry.kind, input.fields) {
                (
                    EntryKind::Login {
                        url,
                        username,
                        notes,
                        ..
                    },
                    EntryFieldsInput::Login {
                        url: new_url,
                        username: new_username,
                        password,
                        notes: new_notes,
                    },
                ) => {
                    *url = new_url;
                    *username = new_username;
                    *notes = new_notes;
                    password
                }
                (EntryKind::SecureNote { text }, EntryFieldsInput::SecureNote { text: new }) => {
                    *text = new;
                    None
                }
                _ => return Err(SessionError::InvalidInput),
            };
            entry.title = title;
            entry.favorite = input.favorite;
            entry.tags = input.tags;
            entry.folder = input.folder;
            entry.updated_at = now;
            if let Some(password) = new_password {
                entry.set_login_password(password, now);
            }
            Ok(EntryDetail::from(&*entry))
        })
    }

    pub fn duplicate_entry(&mut self, id: Uuid, now: i64) -> Result<EntryDetail, SessionError> {
        let mut copy = self.find(id)?.clone();
        copy.id = Uuid::new_v4();
        copy.title = format!("{} (copie)", copy.title);
        copy.created_at = now;
        copy.updated_at = now;
        copy.deleted_at = None;
        if let EntryKind::Login {
            password_history, ..
        } = &mut copy.kind
        {
            password_history.clear();
        }
        let detail = EntryDetail::from(&copy);
        self.mutate(|data| {
            data.entries.push(copy);
            Ok(())
        })?;
        Ok(detail)
    }

    /// Moves an entry to the trash. Already trashed: no-op, nothing written (each write rotates
    /// the backups, so no-op saves would push real history out).
    pub fn trash_entry(&mut self, id: Uuid, now: i64) -> Result<(), SessionError> {
        if self.find(id)?.deleted_at.is_some() {
            return Ok(());
        }
        self.mutate(|data| {
            let entry = data
                .entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or(SessionError::NotFound)?;
            entry.deleted_at = Some(now);
            Ok(())
        })
    }

    /// Takes an entry out of the trash. Not trashed: no-op, nothing written.
    pub fn restore_entry(&mut self, id: Uuid) -> Result<(), SessionError> {
        if self.find(id)?.deleted_at.is_none() {
            return Ok(());
        }
        self.mutate(|data| {
            let entry = data
                .entries
                .iter_mut()
                .find(|e| e.id == id)
                .ok_or(SessionError::NotFound)?;
            entry.deleted_at = None;
            Ok(())
        })
    }

    /// Permanent deletion; only allowed for entries already in the trash.
    pub fn delete_entry(&mut self, id: Uuid) -> Result<(), SessionError> {
        self.mutate(|data| {
            let pos = data
                .entries
                .iter()
                .position(|e| e.id == id)
                .ok_or(SessionError::NotFound)?;
            if data.entries[pos].deleted_at.is_none() {
                return Err(SessionError::InvalidInput);
            }
            data.entries.remove(pos);
            Ok(())
        })
    }

    /// Permanently removes every trashed entry and returns how many were removed.
    /// Empty trash: returns 0 without writing.
    pub fn empty_trash(&mut self) -> Result<usize, SessionError> {
        let any_trashed = self
            .vault()?
            .data()
            .entries
            .iter()
            .any(|e| e.deleted_at.is_some());
        if !any_trashed {
            return Ok(0);
        }
        self.mutate(|data| {
            let before = data.entries.len();
            data.entries.retain(|e| e.deleted_at.is_none());
            Ok(before - data.entries.len())
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;
    use crate::email::testing::Scripted;
    use crate::email::{self, LinkState};
    use tempfile::TempDir;

    fn kdf() -> KdfParams {
        KdfParams::insecure_for_tests()
    }

    const TIMEOUT: Duration = Duration::from_secs(300);

    fn pw(s: &str) -> SecretText {
        SecretText::new(s)
    }

    fn new_session(dir: &TempDir, now: Instant) -> Session {
        Session::new(dir.path().to_path_buf(), TIMEOUT, kdf, now)
    }

    fn created(dir: &TempDir, now: Instant) -> Session {
        let mut s = new_session(dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        s.lock();
        s
    }

    #[test]
    fn new_dir_is_no_vault() {
        let dir = TempDir::new().unwrap();
        let s = new_session(&dir, Instant::now());
        assert_eq!(s.status(), VaultStatus::NoVault);
        assert!(!s.is_unlocked());
    }

    #[test]
    fn create_then_status_unlocked() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        assert_eq!(s.status(), VaultStatus::Unlocked);
        assert!(s.is_unlocked());
        assert!(storage::vault_exists(dir.path()));
    }

    #[test]
    fn create_refuses_existing_vault() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        assert!(matches!(
            s.create(&pw("another password"), now),
            Err(SessionError::AlreadyExists)
        ));
    }

    #[test]
    fn create_refuses_when_only_backup_exists() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let s = created(&dir, now);
        drop(s);
        std::fs::rename(
            storage::vault_path(dir.path()),
            storage::backup_path(dir.path(), 1),
        )
        .unwrap();
        let mut s = new_session(&dir, now);
        assert!(matches!(
            s.create(&pw("another password"), now),
            Err(SessionError::AlreadyExists)
        ));
    }

    #[test]
    fn create_rejects_short_password() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        assert!(matches!(
            s.create(&pw("1234567"), now),
            Err(SessionError::PasswordTooShort)
        ));
        assert_eq!(s.status(), VaultStatus::NoVault);
        s.create(&pw("éèàçùâêî"), now).unwrap();
        assert!(s.is_unlocked());
    }

    #[test]
    fn lock_then_unlock_roundtrip() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        assert_eq!(s.status(), VaultStatus::Locked);
        s.unlock(&pw("correct horse"), now).unwrap();
        assert_eq!(s.status(), VaultStatus::Unlocked);
        s.lock();
        assert!(!s.is_unlocked());
    }

    #[test]
    fn wrong_password_is_generic_error() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        let err = s.unlock(&pw("wrong password"), now).unwrap_err();
        assert!(matches!(err, SessionError::WrongPassword));
        assert!(!s.is_unlocked());
    }

    #[test]
    fn retry_delay_doubles_and_caps() {
        let secs: Vec<u64> = (1..=7).map(|n| retry_delay(n).as_secs()).collect();
        assert_eq!(secs, vec![1, 2, 4, 8, 16, 30, 30]);
        assert_eq!(retry_delay(0), Duration::ZERO);
        assert_eq!(retry_delay(u32::MAX).as_secs(), 30);
    }

    #[test]
    fn unlock_too_early_is_refused_without_kdf() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = created(&dir, t0);
        assert!(matches!(
            s.unlock(&pw("wrong password"), t0),
            Err(SessionError::WrongPassword)
        ));
        std::fs::remove_file(storage::vault_path(dir.path())).unwrap();
        match s.unlock(&pw("correct horse"), t0) {
            Err(SessionError::TooManyAttempts { retry_after_ms }) => {
                assert!(retry_after_ms > 0 && retry_after_ms < 2000);
            }
            other => panic!("expected TooManyAttempts, got {other:?}"),
        }
        // Once the delay elapsed (1 s after the end of the KDF), the file is read again.
        let later = t0 + Duration::from_secs(2);
        assert!(matches!(
            s.unlock(&pw("correct horse"), later),
            Err(SessionError::NoVault)
        ));
    }

    #[test]
    fn throttle_survives_lock() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = created(&dir, t0);
        let _ = s.unlock(&pw("wrong password"), t0);
        s.lock();
        assert!(matches!(
            s.unlock(&pw("correct horse"), t0),
            Err(SessionError::TooManyAttempts { .. })
        ));
    }

    #[test]
    fn success_resets_failures() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = created(&dir, t0);
        let _ = s.unlock(&pw("wrong password"), t0);
        let t1 = t0 + Duration::from_secs(2);
        s.unlock(&pw("correct horse"), t1).unwrap();
        s.lock();
        // A fresh failure is delayed by 1 s again (from the end of the KDF), not 2 s.
        let _ = s.unlock(&pw("wrong password"), t1);
        match s.unlock(&pw("correct horse"), t1) {
            Err(SessionError::TooManyAttempts { retry_after_ms }) => {
                assert!(retry_after_ms < 2000);
            }
            other => panic!("expected TooManyAttempts, got {other:?}"),
        }
    }

    #[test]
    fn unlock_missing_vault_is_no_vault() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        assert!(matches!(
            s.unlock(&pw("correct horse"), now),
            Err(SessionError::NoVault)
        ));
        // Not counted as a failed attempt.
        assert!(matches!(
            s.unlock(&pw("correct horse"), now),
            Err(SessionError::NoVault)
        ));
    }

    #[test]
    fn should_auto_lock_after_timeout() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = new_session(&dir, t0);
        assert!(!s.should_auto_lock(t0 + TIMEOUT * 2));
        s.create(&pw("correct horse"), t0).unwrap();
        assert!(!s.should_auto_lock(t0 + TIMEOUT - Duration::from_secs(1)));
        assert!(s.should_auto_lock(t0 + TIMEOUT));
    }

    #[test]
    fn update_auto_lock_applies_to_session() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = new_session(&dir, t0);
        s.create(&pw("correct horse"), t0).unwrap();
        assert!(!s.should_auto_lock(t0 + Duration::from_secs(61)));
        s.set_auto_lock_after(Duration::from_secs(60));
        assert!(s.should_auto_lock(t0 + Duration::from_secs(61)));
    }

    #[test]
    fn touch_postpones_auto_lock() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = new_session(&dir, t0);
        s.create(&pw("correct horse"), t0).unwrap();
        let t1 = t0 + Duration::from_secs(200);
        s.touch(t1);
        assert!(!s.should_auto_lock(t0 + TIMEOUT));
        assert!(s.should_auto_lock(t1 + TIMEOUT));
    }

    #[test]
    fn slept_detects_wall_clock_jump() {
        let base = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000);
        assert!(!slept(base, base + Duration::from_secs(5)));
        assert!(!slept(base, base + Duration::from_secs(60)));
        assert!(slept(base, base + Duration::from_secs(61)));
        assert!(!slept(base, base - Duration::from_secs(3600)));
    }

    #[test]
    fn restorable_status_and_restore() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        assert!(matches!(
            s.restore_backup(),
            Err(SessionError::InvalidInput)
        ));
        std::fs::rename(
            storage::vault_path(dir.path()),
            storage::backup_path(dir.path(), 1),
        )
        .unwrap();
        assert_eq!(s.status(), VaultStatus::Restorable);
        s.restore_backup().unwrap();
        assert_eq!(s.status(), VaultStatus::Locked);
        s.unlock(&pw("correct horse"), now).unwrap();
    }

    // ---- entries ----

    use crate::dto::{EntryDetail, EntryFieldsInput, EntryInput};
    use crate::vault::{EntryKind, now_millis};
    use uuid::Uuid;

    fn login_input(title: &str, password: Option<&str>) -> EntryInput {
        EntryInput {
            title: title.to_string(),
            favorite: false,
            tags: vec!["a".to_string()],
            folder: None,
            fields: EntryFieldsInput::Login {
                url: "https://example.com".to_string(),
                username: "bob".to_string(),
                password: password.map(SecretText::new),
                notes: SecretText::new("n"),
            },
        }
    }

    fn note_input(title: &str) -> EntryInput {
        EntryInput {
            title: title.to_string(),
            favorite: false,
            tags: vec![],
            folder: None,
            fields: EntryFieldsInput::SecureNote {
                text: SecretText::new("secret text"),
            },
        }
    }

    fn unlocked(dir: &TempDir) -> Session {
        let now = Instant::now();
        let mut s = new_session(dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        s
    }

    fn id_of(d: &EntryDetail) -> Uuid {
        d.summary.id
    }

    #[test]
    fn unlock_when_unlocked_is_invalid() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.unlock(&pw("anything at all"), Instant::now()),
            Err(SessionError::InvalidInput)
        ));
        assert!(s.is_unlocked());
    }

    #[test]
    fn create_entry_persists_across_lock() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s
            .create_entry(login_input("Site", Some("pw1")), 100)
            .unwrap();
        assert_eq!(d.summary.title, "Site");
        s.lock();
        s.unlock(&pw("correct horse"), Instant::now()).unwrap();
        let list = s.list_entries().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].id, id_of(&d));
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "pw1");
    }

    #[test]
    fn create_login_without_password_is_empty() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("Site", None), 100).unwrap();
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "");
    }

    #[test]
    fn list_excludes_nothing_and_marks_trash() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let a = s.create_entry(login_input("A", Some("x")), 1).unwrap();
        let b = s.create_entry(note_input("B"), 2).unwrap();
        s.trash_entry(id_of(&b), 3).unwrap();
        let list = s.list_entries().unwrap();
        assert_eq!(list.len(), 2);
        let sa = list.iter().find(|e| e.id == id_of(&a)).unwrap();
        let sb = list.iter().find(|e| e.id == id_of(&b)).unwrap();
        assert!(sa.deleted_at.is_none());
        assert_eq!(sb.deleted_at, Some(3));
    }

    #[test]
    fn reveal_password_returns_login_password() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s
            .create_entry(login_input("A", Some("hunter2")), 1)
            .unwrap();
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "hunter2");
    }

    #[test]
    fn reveal_password_on_note_is_invalid() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(note_input("N"), 1).unwrap();
        assert!(matches!(
            s.reveal_password(id_of(&d)),
            Err(SessionError::InvalidInput)
        ));
        assert!(matches!(
            s.reveal_password(Uuid::new_v4()),
            Err(SessionError::NotFound)
        ));
    }

    #[test]
    fn update_keeps_password_when_none() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("A", Some("keep")), 1).unwrap();
        let u = s
            .update_entry(id_of(&d), login_input("A2", None), 5)
            .unwrap();
        assert_eq!(u.summary.title, "A2");
        assert_eq!(u.summary.updated_at, 5);
        assert!(u.password_history.is_empty());
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "keep");
        assert_eq!(s.get_entry(id_of(&d)).unwrap().summary.title, "A2");
    }

    #[test]
    fn update_replaces_all_fields() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("A", Some("pw")), 1).unwrap();
        let input = EntryInput {
            title: "B".to_string(),
            favorite: true,
            tags: vec!["x".to_string(), "y".to_string()],
            folder: Some("Work".to_string()),
            fields: EntryFieldsInput::Login {
                url: "https://other.org".to_string(),
                username: "alice".to_string(),
                password: None,
                notes: SecretText::new("new notes"),
            },
        };
        let u = s.update_entry(id_of(&d), input, 7).unwrap();
        assert!(u.summary.favorite);
        assert_eq!(u.summary.tags, vec!["x", "y"]);
        assert_eq!(u.summary.folder.as_deref(), Some("Work"));
        assert_eq!(u.summary.url.as_deref(), Some("https://other.org"));
        assert_eq!(u.summary.username.as_deref(), Some("alice"));
        assert_eq!(u.notes, Some(SecretText::new("new notes")));
        let got = s.get_entry(id_of(&d)).unwrap();
        assert_eq!(got, u);
    }

    #[test]
    fn update_replaces_note_text() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(note_input("N"), 1).unwrap();
        let mut input = note_input("N2");
        input.fields = EntryFieldsInput::SecureNote {
            text: SecretText::new("changed"),
        };
        let u = s.update_entry(id_of(&d), input, 4).unwrap();
        assert_eq!(u.text, Some(SecretText::new("changed")));
        assert_eq!(
            s.get_entry(id_of(&d)).unwrap().text,
            Some(SecretText::new("changed"))
        );
    }

    #[test]
    fn update_unknown_id_with_empty_title_is_not_found() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.update_entry(Uuid::new_v4(), note_input(""), 1),
            Err(SessionError::NotFound)
        ));
    }
    #[test]
    fn update_password_pushes_history() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("A", Some("old")), 1).unwrap();
        let u = s
            .update_entry(id_of(&d), login_input("A", Some("new")), 9)
            .unwrap();
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "new");
        assert_eq!(u.password_history.len(), 1);
        assert_eq!(u.password_history[0].changed_at, 9);
        let entry = &s.vault().unwrap().data().entries[0];
        match &entry.kind {
            EntryKind::Login {
                password_history, ..
            } => assert_eq!(password_history[0].password.expose(), "old"),
            _ => panic!("login expected"),
        }
    }

    #[test]
    fn update_unknown_id_is_not_found() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.update_entry(Uuid::new_v4(), login_input("A", None), 1),
            Err(SessionError::NotFound)
        ));
    }

    #[test]
    fn update_cannot_change_kind() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("A", Some("x")), 1).unwrap();
        assert!(matches!(
            s.update_entry(id_of(&d), note_input("A"), 2),
            Err(SessionError::InvalidInput)
        ));
        assert_eq!(s.reveal_password(id_of(&d)).unwrap().expose(), "x");
    }

    #[test]
    fn duplicate_gets_new_id_and_suffix() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let d = s.create_entry(login_input("Site", Some("p")), 1).unwrap();
        s.update_entry(id_of(&d), login_input("Site", Some("p2")), 2)
            .unwrap();
        s.trash_entry(id_of(&d), 3).unwrap();
        let c = s.duplicate_entry(id_of(&d), 50).unwrap();
        assert_ne!(id_of(&c), id_of(&d));
        assert_eq!(c.summary.title, "Site (copie)");
        assert_eq!(c.summary.created_at, 50);
        assert_eq!(c.summary.updated_at, 50);
        assert!(c.summary.deleted_at.is_none());
        assert!(c.password_history.is_empty());
        assert_eq!(s.reveal_password(id_of(&c)).unwrap().expose(), "p2");
        assert_eq!(s.list_entries().unwrap().len(), 2);
    }

    #[test]
    fn trash_restore_delete_cycle() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let id = id_of(&s.create_entry(note_input("N"), 1).unwrap());
        s.trash_entry(id, 10).unwrap();
        assert_eq!(s.get_entry(id).unwrap().summary.deleted_at, Some(10));
        s.restore_entry(id).unwrap();
        assert!(s.get_entry(id).unwrap().summary.deleted_at.is_none());
        s.trash_entry(id, 11).unwrap();
        s.delete_entry(id).unwrap();
        assert!(s.list_entries().unwrap().is_empty());
        assert!(matches!(s.get_entry(id), Err(SessionError::NotFound)));
        assert!(matches!(s.trash_entry(id, 12), Err(SessionError::NotFound)));
    }

    #[test]
    fn delete_requires_trash() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let id = id_of(&s.create_entry(note_input("N"), 1).unwrap());
        assert!(matches!(
            s.delete_entry(id),
            Err(SessionError::InvalidInput)
        ));
        assert_eq!(s.list_entries().unwrap().len(), 1);
    }

    #[test]
    fn empty_trash_counts() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        let a = id_of(&s.create_entry(note_input("A"), 1).unwrap());
        let b = id_of(&s.create_entry(note_input("B"), 1).unwrap());
        s.create_entry(note_input("C"), 1).unwrap();
        s.trash_entry(a, 2).unwrap();
        s.trash_entry(b, 2).unwrap();
        assert_eq!(s.empty_trash().unwrap(), 2);
        assert_eq!(s.list_entries().unwrap().len(), 1);
        assert_eq!(s.empty_trash().unwrap(), 0);
    }

    #[test]
    fn empty_title_is_invalid() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.create_entry(note_input("   "), 1),
            Err(SessionError::InvalidInput)
        ));
        let id = id_of(&s.create_entry(note_input("ok"), 1).unwrap());
        assert!(matches!(
            s.update_entry(id, note_input(""), 2),
            Err(SessionError::InvalidInput)
        ));
    }

    #[test]
    fn commands_fail_when_locked() {
        let dir = TempDir::new().unwrap();
        let mut s = created(&dir, Instant::now());
        let id = Uuid::new_v4();
        assert!(matches!(s.list_entries(), Err(SessionError::Locked)));
        assert!(matches!(
            s.create_entry(note_input(""), 1),
            Err(SessionError::Locked)
        ));
        assert!(matches!(
            s.update_entry(id, note_input(""), 1),
            Err(SessionError::Locked)
        ));
        assert!(matches!(s.get_entry(id), Err(SessionError::Locked)));
        assert!(matches!(s.reveal_password(id), Err(SessionError::Locked)));
        assert!(matches!(
            s.create_entry(note_input("x"), 1),
            Err(SessionError::Locked)
        ));
        assert!(matches!(
            s.update_entry(id, note_input("x"), 1),
            Err(SessionError::Locked)
        ));
        assert!(matches!(
            s.duplicate_entry(id, 1),
            Err(SessionError::Locked)
        ));
        assert!(matches!(s.trash_entry(id, 1), Err(SessionError::Locked)));
        assert!(matches!(s.restore_entry(id), Err(SessionError::Locked)));
        assert!(matches!(s.delete_entry(id), Err(SessionError::Locked)));
        assert!(matches!(s.empty_trash(), Err(SessionError::Locked)));
    }

    #[test]
    fn failed_save_leaves_session_unchanged() {
        let dir = TempDir::new().unwrap();
        let mut s = unlocked(&dir);
        s.create_entry(note_input("before"), now_millis()).unwrap();
        // A directory where the temporary file goes makes the atomic write fail.
        std::fs::create_dir(dir.path().join("vault.cipher.tmp")).unwrap();
        assert!(matches!(
            s.create_entry(note_input("after"), now_millis()),
            Err(SessionError::SaveFailed)
        ));
        let list = s.list_entries().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "before");
    }

    fn open_with(path: &std::path::Path, password: &str) -> bool {
        let bytes = std::fs::read(path).unwrap();
        format::unlock(&bytes, password.as_bytes()).is_ok()
    }

    /// Unlocked session with three saves, so that bak1..3 exist.
    fn with_backups(dir: &TempDir) -> Session {
        let mut s = unlocked(dir);
        for t in ["a", "b", "c"] {
            s.create_entry(note_input(t), now_millis()).unwrap();
        }
        for n in 1..=storage::BACKUP_COUNT {
            assert!(storage::backup_path(dir.path(), n).exists());
        }
        s
    }

    #[test]
    fn change_password_old_refused_new_accepted_data_intact() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = unlocked(&dir);
        s.create_entry(note_input("keep"), now_millis()).unwrap();
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
        s.lock();
        assert!(matches!(
            s.unlock(&pw("correct horse"), now),
            Err(SessionError::WrongPassword)
        ));
        let later = now + Duration::from_secs(60);
        s.unlock(&pw("battery staple"), later).unwrap();
        let list = s.list_entries().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "keep");
    }

    #[test]
    fn change_password_wrong_current_is_refused_and_throttled() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.change_master_password(&pw("not the one"), &pw("battery staple"), now),
            Err(SessionError::WrongPassword)
        ));
        assert!(matches!(
            s.change_master_password(&pw("correct horse"), &pw("battery staple"), now),
            Err(SessionError::TooManyAttempts { .. })
        ));
        // Nothing changed on disk.
        assert!(open_with(&storage::vault_path(dir.path()), "correct horse"));
    }

    #[test]
    fn change_password_rejects_short_new() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = unlocked(&dir);
        assert!(matches!(
            s.change_master_password(&pw("correct horse"), &pw("short"), now),
            Err(SessionError::PasswordTooShort)
        ));
        assert!(open_with(&storage::vault_path(dir.path()), "correct horse"));
    }

    #[test]
    fn change_password_rewrites_backups() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = with_backups(&dir);
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
        for n in 1..=storage::BACKUP_COUNT {
            let p = storage::backup_path(dir.path(), n);
            assert!(open_with(&p, "battery staple"), "bak{n} new");
            assert!(!open_with(&p, "correct horse"), "bak{n} old");
        }
    }

    #[test]
    fn change_password_removes_backups_unreadable_with_old_password() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = with_backups(&dir);
        // The main write rotates backups: a foreign file in bak2 ends up in bak3.
        let other = format::create_vault(b"third password", kdf()).unwrap();
        storage::write_file_atomic(
            &storage::backup_path(dir.path(), 2),
            &other.to_bytes().unwrap(),
        )
        .unwrap();
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
        assert!(!storage::backup_path(dir.path(), 3).exists());
        assert!(open_with(
            &storage::backup_path(dir.path(), 1),
            "battery staple"
        ));
    }

    #[test]
    fn change_password_locked_is_refused() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        assert!(matches!(
            s.change_master_password(&pw("correct horse"), &pw("battery staple"), now),
            Err(SessionError::Locked)
        ));
    }

    #[test]
    fn unlock_failure_delay_counts_from_end_of_kdf() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = created(&dir, t0);
        let _ = s.unlock(&pw("wrong password"), t0);
        // The failure is recorded at `t0 + KDF duration`, so the full second is still ahead.
        match s.unlock(&pw("correct horse"), t0) {
            Err(SessionError::TooManyAttempts { retry_after_ms }) => {
                assert!(retry_after_ms > 1000, "got {retry_after_ms}");
            }
            other => panic!("expected TooManyAttempts, got {other:?}"),
        }
        assert!(matches!(
            s.unlock(&pw("correct horse"), t0 + Duration::from_millis(999)),
            Err(SessionError::TooManyAttempts { .. })
        ));
    }

    #[test]
    fn change_password_failure_delay_counts_from_end_of_kdf() {
        let dir = TempDir::new().unwrap();
        let t0 = Instant::now();
        let mut s = unlocked(&dir);
        let _ = s.change_master_password(&pw("not the one"), &pw("battery staple"), t0);
        match s.change_master_password(&pw("correct horse"), &pw("battery staple"), t0) {
            Err(SessionError::TooManyAttempts { retry_after_ms }) => {
                assert!(retry_after_ms > 1000, "got {retry_after_ms}");
            }
            other => panic!("expected TooManyAttempts, got {other:?}"),
        }
    }

    #[test]
    fn change_password_short_new_is_checked_before_current_and_not_counted() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = unlocked(&dir);
        // A too-short `next` is refused before the (slow) verification of `current`...
        assert!(matches!(
            s.change_master_password(&pw("not the one"), &pw("short"), now),
            Err(SessionError::PasswordTooShort)
        ));
        // ...and is not a failed attempt: no delay before the next try.
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
    }

    fn vault_bytes(dir: &TempDir) -> Vec<u8> {
        std::fs::read(storage::vault_path(dir.path())).unwrap()
    }

    fn backup_bytes(dir: &TempDir) -> Vec<Option<Vec<u8>>> {
        (1..=storage::BACKUP_COUNT)
            .map(|n| std::fs::read(storage::backup_path(dir.path(), n)).ok())
            .collect()
    }

    #[test]
    fn empty_trash_without_trash_does_not_write() {
        let dir = TempDir::new().unwrap();
        let mut s = with_backups(&dir);
        let (vault, backups) = (vault_bytes(&dir), backup_bytes(&dir));
        for _ in 0..3 {
            assert_eq!(s.empty_trash().unwrap(), 0);
        }
        assert_eq!(vault_bytes(&dir), vault);
        assert_eq!(backup_bytes(&dir), backups);
    }

    #[test]
    fn trashing_a_trashed_entry_does_not_write() {
        let dir = TempDir::new().unwrap();
        let mut s = with_backups(&dir);
        let id = s.list_entries().unwrap()[0].id;
        s.trash_entry(id, 10).unwrap();
        let (vault, backups) = (vault_bytes(&dir), backup_bytes(&dir));
        for t in 11..14 {
            s.trash_entry(id, t).unwrap();
        }
        assert_eq!(vault_bytes(&dir), vault);
        assert_eq!(backup_bytes(&dir), backups);
        // The original trash date is kept.
        assert_eq!(s.get_entry(id).unwrap().summary.deleted_at, Some(10));
    }

    #[test]
    fn restoring_a_live_entry_does_not_write() {
        let dir = TempDir::new().unwrap();
        let mut s = with_backups(&dir);
        let id = s.list_entries().unwrap()[0].id;
        let (vault, backups) = (vault_bytes(&dir), backup_bytes(&dir));
        for _ in 0..3 {
            s.restore_entry(id).unwrap();
        }
        assert_eq!(vault_bytes(&dir), vault);
        assert_eq!(backup_bytes(&dir), backups);
        assert!(matches!(
            s.restore_entry(Uuid::new_v4()),
            Err(SessionError::NotFound)
        ));
    }

    // --- Recovery key ---

    fn last_groups(key: &SecretText) -> SecretText {
        pw(key.expose().get(30..).unwrap())
    }

    fn add_note(s: &mut Session, title: &str) {
        let input = EntryInput {
            title: title.into(),
            favorite: false,
            tags: vec![],
            folder: None,
            fields: EntryFieldsInput::SecureNote { text: pw("text") },
        };
        s.create_entry(input, 1).unwrap();
    }

    /// Unlocked vault "correct horse" with one note and a confirmed recovery key.
    fn with_key(dir: &TempDir, now: Instant) -> (Session, SecretText) {
        let mut s = new_session(dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        let key = s.begin_recovery_key(None, now).unwrap();
        s.confirm_recovery_key(&last_groups(&key), now).unwrap();
        add_note(&mut s, "Note 1");
        (s, key)
    }

    #[test]
    fn a_new_vault_gets_its_key_without_asking_the_password_again() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        assert!(!s.has_recovery_key().unwrap());
        let key = s.begin_recovery_key(None, now).unwrap();
        // Not active before the confirmation.
        assert!(!s.has_recovery_key().unwrap() && !s.recovery_available().unwrap());
        assert!(matches!(
            s.confirm_recovery_key(&pw("0000-0000"), now),
            Err(SessionError::InvalidInput)
        ));
        s.confirm_recovery_key(&last_groups(&key), now).unwrap();
        assert!(s.has_recovery_key().unwrap() && s.recovery_available().unwrap());
        // The grant is used up.
        assert!(s.begin_recovery_key(None, now).is_err());
        assert!(s.confirm_recovery_key(&last_groups(&key), now).is_err());
    }

    #[test]
    fn existing_vault_needs_the_password_to_add_a_key() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = created(&dir, now);
        assert!(matches!(
            s.begin_recovery_key(Some(&pw("correct horse")), now),
            Err(SessionError::Locked)
        ));
        s.unlock(&pw("correct horse"), now).unwrap();
        assert!(matches!(
            s.begin_recovery_key(None, now),
            Err(SessionError::WrongPassword)
        ));
        assert!(matches!(
            s.begin_recovery_key(Some(&pw("wrong horse")), now),
            Err(SessionError::WrongPassword)
        ));
        let later = now + Duration::from_secs(60);
        let key = s
            .begin_recovery_key(Some(&pw("correct horse")), later)
            .unwrap();
        s.confirm_recovery_key(&last_groups(&key), later).unwrap();
        assert!(s.has_recovery_key().unwrap());
    }

    #[test]
    fn locking_forgets_the_pending_key_and_the_grant() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        let key = s.begin_recovery_key(None, now).unwrap();
        s.lock();
        s.unlock(&pw("correct horse"), now).unwrap();
        assert!(s.confirm_recovery_key(&last_groups(&key), now).is_err());
        assert!(s.begin_recovery_key(None, now).is_err());
        assert!(!s.has_recovery_key().unwrap());
    }

    #[test]
    fn recover_keeps_the_data_and_replaces_both_secrets() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, key) = with_key(&dir, now);
        s.lock();
        s.recover(&key, &pw("brand new pass"), now).unwrap();
        assert_eq!(s.list_entries().unwrap().len(), 1);
        // The used key is retired; a new one can be made at once, without the password.
        assert!(!s.has_recovery_key().unwrap());
        let next = s.begin_recovery_key(None, now).unwrap();
        s.confirm_recovery_key(&last_groups(&next), now).unwrap();
        s.lock();
        assert!(s.unlock(&pw("correct horse"), now).is_err());
        let later = now + Duration::from_secs(60);
        assert!(matches!(
            s.recover(&key, &pw("another pass"), later),
            Err(SessionError::WrongRecoveryKey)
        ));
        let later = later + Duration::from_secs(60);
        s.unlock(&pw("brand new pass"), later).unwrap();
        assert_eq!(s.list_entries().unwrap().len(), 1);
    }

    #[test]
    fn recover_failures_are_throttled_and_change_nothing() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, key) = with_key(&dir, now);
        let next = pw("brand new pass");
        // Only on the lock screen.
        assert!(matches!(
            s.recover(&key, &next, now),
            Err(SessionError::InvalidInput)
        ));
        s.lock();
        let before = std::fs::read(storage::vault_path(dir.path())).unwrap();
        assert!(matches!(
            s.recover(&key, &pw("short"), now),
            Err(SessionError::PasswordTooShort)
        ));
        // A key that is not even well formed is not an attempt.
        assert!(matches!(
            s.recover(&pw("not a key"), &next, now),
            Err(SessionError::WrongRecoveryKey)
        ));
        let other = RecoveryKey::generate().to_text();
        assert!(matches!(
            s.recover(&other, &next, now),
            Err(SessionError::WrongRecoveryKey)
        ));
        assert!(matches!(
            s.recover(&key, &next, now),
            Err(SessionError::TooManyAttempts { .. })
        ));
        assert_eq!(
            std::fs::read(storage::vault_path(dir.path())).unwrap(),
            before
        );
        s.recover(&key, &next, now + Duration::from_secs(60))
            .unwrap();
    }

    #[test]
    fn no_file_opens_with_retired_secrets() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, key) = with_key(&dir, now);
        add_note(&mut s, "Note 2");
        add_note(&mut s, "Note 3");
        s.lock();
        s.recover(&key, &pw("brand new pass"), now).unwrap();
        let next = s.begin_recovery_key(None, now).unwrap();
        s.confirm_recovery_key(&last_groups(&next), now).unwrap();
        let old_key = RecoveryKey::parse(key.expose()).unwrap();
        let new_key = RecoveryKey::parse(next.expose()).unwrap();
        for n in 1..=storage::BACKUP_COUNT {
            let bytes = std::fs::read(storage::backup_path(dir.path(), n)).unwrap();
            assert!(format::unlock(&bytes, b"correct horse").is_err(), "bak{n}");
            assert!(format::unlock(&bytes, b"brand new pass").is_ok(), "bak{n}");
            assert!(format::recover(&bytes, &old_key, b"x", kdf()).is_err());
            assert!(format::recover(&bytes, &new_key, b"x", kdf()).is_ok());
        }
    }

    #[test]
    fn changing_the_password_asks_for_a_new_key() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, key) = with_key(&dir, now);
        s.change_master_password(&pw("correct horse"), &pw("brand new pass"), now)
            .unwrap();
        assert!(!s.has_recovery_key().unwrap());
        let next = s.begin_recovery_key(None, now).unwrap();
        s.confirm_recovery_key(&last_groups(&next), now).unwrap();
        s.lock();
        assert!(s.recover(&key, &pw("another pass"), now).is_err());
    }

    #[test]
    fn archiving_makes_room_for_an_empty_vault() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, _) = with_key(&dir, now);
        assert!(matches!(
            s.archive_vault(42),
            Err(SessionError::InvalidInput)
        ));
        s.lock();
        s.archive_vault(42).unwrap();
        assert_eq!(s.status(), VaultStatus::NoVault);
        // The old vault is kept aside and still opens with its password.
        let old = std::fs::read(dir.path().join("archive-42").join("vault.cipher")).unwrap();
        assert!(format::unlock(&old, b"correct horse").is_ok());
        s.create(&pw("empty vault"), now).unwrap();
        assert!(s.list_entries().unwrap().is_empty());
    }

    #[test]
    fn a_given_password_is_always_checked_and_the_grant_works_once() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = new_session(&dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        assert!(matches!(
            s.begin_recovery_key(Some(&pw("wrong horse")), now),
            Err(SessionError::WrongPassword)
        ));
        s.begin_recovery_key(None, now).unwrap();
        assert!(s.begin_recovery_key(None, now).is_err());
    }

    #[test]
    fn unreadable_vault_is_not_reported_as_having_no_key() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, _) = with_key(&dir, now);
        s.lock();
        std::fs::write(storage::vault_path(dir.path()), b"damaged").unwrap();
        assert!(s.recovery_available().is_err());
    }

    #[test]
    fn failed_writes_change_neither_the_secrets_nor_the_session() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let (mut s, key) = with_key(&dir, now);
        let next = s
            .begin_recovery_key(Some(&pw("correct horse")), now)
            .unwrap();
        // A folder in place of the temp file makes every vault write fail.
        let tmp = dir.path().join("vault.cipher.tmp");
        std::fs::create_dir(&tmp).unwrap();
        assert!(matches!(
            s.confirm_recovery_key(&last_groups(&next), now),
            Err(SessionError::SaveFailed)
        ));
        s.lock();
        assert!(matches!(
            s.recover(&key, &pw("brand new pass"), now),
            Err(SessionError::SaveFailed)
        ));
        assert!(!s.is_unlocked());
        std::fs::remove_dir(&tmp).unwrap();
        s.unlock(&pw("correct horse"), now).unwrap();
        s.lock();
        s.recover(&key, &pw("brand new pass"), now).unwrap();
    }

    #[test]
    fn backups_drop_the_old_secrets_as_soon_as_the_keys_change() {
        let now = Instant::now();
        for step in ["recover", "password", "key"] {
            let dir = TempDir::new().unwrap();
            let (mut s, key) = with_key(&dir, now);
            add_note(&mut s, "Note 2");
            let old_key = RecoveryKey::parse(key.expose()).unwrap();
            match step {
                "recover" => {
                    s.lock();
                    s.recover(&key, &pw("brand new pass"), now).unwrap();
                }
                "password" => s
                    .change_master_password(&pw("correct horse"), &pw("brand new pass"), now)
                    .unwrap(),
                _ => {
                    let next = s
                        .begin_recovery_key(Some(&pw("correct horse")), now)
                        .unwrap();
                    s.confirm_recovery_key(&last_groups(&next), now).unwrap();
                }
            }
            for n in 1..=storage::BACKUP_COUNT {
                let bytes = std::fs::read(storage::backup_path(dir.path(), n)).unwrap();
                assert!(format::recover(&bytes, &old_key, b"x", kdf()).is_err());
                let old_password = format::unlock(&bytes, b"correct horse");
                assert_eq!(old_password.is_ok(), step == "key", "{step} bak{n}");
            }
        }
    }

    fn staged_path(dir: &TempDir, n: usize) -> PathBuf {
        dir.path().join(format!("vault.cipher.bak{n}.next"))
    }

    /// Every backup opens with `password` and nothing is left to finish.
    fn assert_backups_done(dir: &TempDir, password: &str, retired: &str) {
        for n in 1..=storage::BACKUP_COUNT {
            assert!(!staged_path(dir, n).exists(), "staged {n}");
            let path = storage::backup_path(dir.path(), n);
            if path.exists() {
                assert!(open_with(&path, password), "bak{n} new");
                assert!(!open_with(&path, retired), "bak{n} old");
            }
        }
    }

    #[test]
    fn a_password_change_cut_after_the_vault_is_finished_by_the_next_unlock() {
        let now = Instant::now();
        // The power cut may come before any backup was replaced, or after some were.
        for replaced in 0..storage::BACKUP_COUNT {
            let dir = TempDir::new().unwrap();
            let mut s = with_backups(&dir);
            let old = backup_bytes(&dir);
            s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
                .unwrap();
            drop(s);
            // Backups are put in place from the oldest to the latest.
            for n in 1..=storage::BACKUP_COUNT - replaced {
                let path = storage::backup_path(dir.path(), n);
                std::fs::rename(&path, staged_path(&dir, n)).unwrap();
                std::fs::write(&path, old[n - 1].as_ref().unwrap()).unwrap();
            }
            let mut s = new_session(&dir, now);
            s.unlock(&pw("battery staple"), now).unwrap();
            assert_backups_done(&dir, "battery staple", "correct horse");
            for n in 1..=storage::BACKUP_COUNT {
                assert!(storage::backup_path(dir.path(), n).exists(), "bak{n} kept");
            }
            assert!(!s.old_backups_remain());
        }
    }

    #[test]
    fn a_password_change_cut_before_the_vault_changes_nothing() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        drop(with_backups(&dir));
        let old = backup_bytes(&dir);
        let new = format::create_vault(b"battery staple", kdf()).unwrap();
        for n in 1..=storage::BACKUP_COUNT {
            std::fs::write(staged_path(&dir, n), new.to_bytes().unwrap()).unwrap();
        }
        let mut s = new_session(&dir, now);
        s.unlock(&pw("correct horse"), now).unwrap();
        assert_eq!(backup_bytes(&dir), old);
        assert_backups_done(&dir, "correct horse", "battery staple");
    }

    #[test]
    fn a_backup_that_cannot_be_replaced_is_reported_then_retried() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = with_backups(&dir);
        let old = backup_bytes(&dir);
        // A folder that is not empty can be neither replaced nor removed as a file.
        let stuck = storage::backup_path(dir.path(), 3);
        std::fs::remove_file(&stuck).unwrap();
        std::fs::create_dir(&stuck).unwrap();
        std::fs::write(stuck.join("x"), b"x").unwrap();
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
        assert!(s.old_backups_remain());
        for n in 1..=2 {
            let path = storage::backup_path(dir.path(), n);
            assert!(!open_with(&path, "correct horse"), "bak{n}");
        }
        s.lock();
        std::fs::remove_dir_all(&stuck).unwrap();
        std::fs::write(&stuck, old[2].as_ref().unwrap()).unwrap();
        s.unlock(&pw("battery staple"), now).unwrap();
        assert!(!s.old_backups_remain());
        assert_backups_done(&dir, "battery staple", "correct horse");
    }

    #[test]
    fn a_failed_password_change_leaves_every_file_as_it_was() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = with_backups(&dir);
        let before = (vault_bytes(&dir), backup_bytes(&dir));
        for blocked in ["vault.cipher.tmp", "vault.cipher.bak2.next.tmp"] {
            let blocked = dir.path().join(blocked);
            std::fs::create_dir(&blocked).unwrap();
            assert!(matches!(
                s.change_master_password(&pw("correct horse"), &pw("battery staple"), now),
                Err(SessionError::SaveFailed)
            ));
            std::fs::remove_dir(&blocked).unwrap();
            assert_eq!((vault_bytes(&dir), backup_bytes(&dir)), before);
            assert!(!s.old_backups_remain());
        }
    }

    #[test]
    fn a_damaged_vault_can_be_replaced_by_a_backup_waiting_to_be_put_in_place() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = with_backups(&dir);
        let old = backup_bytes(&dir);
        s.change_master_password(&pw("correct horse"), &pw("battery staple"), now)
            .unwrap();
        drop(s);
        for n in 1..=storage::BACKUP_COUNT {
            let path = storage::backup_path(dir.path(), n);
            std::fs::rename(&path, staged_path(&dir, n)).unwrap();
            std::fs::write(&path, old[n - 1].as_ref().unwrap()).unwrap();
        }
        std::fs::write(storage::vault_path(dir.path()), b"damaged").unwrap();
        let mut s = new_session(&dir, now);
        s.open_automatic_backup(&pw("battery staple"), 1, now)
            .unwrap()
            .unwrap();
        assert!(s.is_unlocked());
        assert_backups_done(&dir, "battery staple", "correct horse");
    }

    fn with_email(dir: &TempDir, now: Instant) -> (Session, SecretText, Scripted) {
        let mut s = new_session(dir, now);
        let service = Scripted::default();
        s.set_link_service(Box::new(service.clone()));
        s.create(&pw("correct horse"), now).unwrap();
        let key = s.begin_recovery_key(None, now).unwrap();
        s.confirm_recovery_key(&key, now).unwrap();
        s.send_verification_email("marie@exemple.com", None, now)
            .unwrap();
        service.answer(LinkState::Confirmed);
        assert!(s.email_status(now).unwrap().address.is_some());
        (s, key, service)
    }

    #[test]
    fn a_reset_needs_the_link_and_the_key() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, key, service) = with_email(&dir, now);
        s.lock();
        let before = storage::read_vault(dir.path()).unwrap();
        let next = pw("another horse");
        // The key alone.
        assert!(matches!(
            s.recover(&key, &next, now),
            Err(SessionError::EmailLinkRequired)
        ));
        let later = now + email::RESEND_DELAY;
        s.send_reset_email(later, 0).unwrap();
        assert!(s.recover(&key, &next, later).is_err(), "sent, not opened");
        service.answer(LinkState::Confirmed);
        assert!(s.email_status(later).unwrap().reset_confirmed);
        // The link alone.
        let other = RecoveryKey::generate().to_text();
        assert!(matches!(
            s.recover(&other, &next, later),
            Err(SessionError::WrongRecoveryKey)
        ));
        assert_eq!(s.status(), VaultStatus::Locked);
        assert_eq!(storage::read_vault(dir.path()).unwrap(), before);
        // Both. A mistyped key did not cost the link.
        let later = later + Duration::from_secs(60);
        s.recover(&key, &next, later).unwrap();
        // The link is spent.
        assert!(!s.email_status(later).unwrap().reset_confirmed);
    }

    #[test]
    fn unlocking_cancels_a_reset_request() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, _key, service) = with_email(&dir, now);
        s.lock();
        let later = now + email::RESEND_DELAY;
        s.send_reset_email(later, 0).unwrap();
        s.unlock(&pw("correct horse"), later).unwrap();
        service.answer(LinkState::Confirmed);
        s.lock();
        let status = s.email_status(later).unwrap();
        assert!(status.pending.is_none() && !status.reset_confirmed);
    }

    #[test]
    fn changing_the_address_asks_for_the_password() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, _key, service) = with_email(&dir, now);
        let later = now + email::RESEND_DELAY;
        assert!(matches!(
            s.send_verification_email("autre@exemple.com", None, later),
            Err(SessionError::WrongPassword)
        ));
        assert!(matches!(
            s.send_verification_email("autre@exemple.com", Some(&pw("wrong one")), later),
            Err(SessionError::WrongPassword)
        ));
        assert_eq!(service.0.lock().unwrap().sent.len(), 1);
        let later = later + Duration::from_secs(60);
        s.send_verification_email("autre@exemple.com", Some(&pw("correct horse")), later)
            .unwrap();
        // The old address stays until the new one is confirmed.
        assert_eq!(
            s.email_status(later).unwrap().address.as_deref(),
            Some("m…@exemple.com")
        );
        service.answer(LinkState::Confirmed);
        assert_eq!(
            s.email_status(later).unwrap().address.as_deref(),
            Some("a…@exemple.com")
        );
    }

    #[test]
    fn emails_are_refused_in_the_wrong_state() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, _key, _service) = with_email(&dir, now);
        let later = now + email::RESEND_DELAY;
        assert!(matches!(
            s.send_reset_email(later, 0),
            Err(SessionError::InvalidInput)
        ));
        s.lock();
        assert!(matches!(
            s.send_verification_email("autre@exemple.com", Some(&pw("correct horse")), later),
            Err(SessionError::Locked)
        ));
    }

    #[test]
    fn an_empty_vault_starts_without_the_old_address() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, _key, _service) = with_email(&dir, now);
        s.lock();
        s.archive_vault(1).unwrap();
        assert!(dir.path().join("archive-1").join("email.json").exists());
        assert!(!dir.path().join("email.json").exists());
        s.create(&pw("correct horse"), now).unwrap();
        assert_eq!(s.email_status(now).unwrap().address, None);
    }

    #[test]
    fn after_a_day_of_outage_the_key_alone_resets_and_nothing_else_does() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, key, service) = with_email(&dir, now);
        s.lock();
        service.0.lock().unwrap().down = true;
        let later = now + email::RESEND_DELAY;
        let next = pw("another horse");
        assert!(s.send_reset_email(later, 0).is_err());
        assert!(matches!(
            s.recover(&key, &next, later),
            Err(SessionError::EmailLinkRequired)
        ));
        assert!(s.send_reset_email(later, email::OUTAGE_DELAY_MS).is_err());
        let other = RecoveryKey::generate().to_text();
        assert!(matches!(
            s.recover(&other, &next, later),
            Err(SessionError::WrongRecoveryKey)
        ));
        let later = later + Duration::from_secs(60);
        s.recover(&key, &next, later).unwrap();
        assert!(!s.email_status(later).unwrap().key_alone);
    }

    #[test]
    fn unlocking_ends_the_wait_of_an_outage() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut s, _key, service) = with_email(&dir, now);
        s.lock();
        service.0.lock().unwrap().down = true;
        let later = now + email::RESEND_DELAY;
        assert!(s.send_reset_email(later, 0).is_err());
        assert!(s.email_status(later).unwrap().key_alone_at.is_some());
        s.unlock(&pw("correct horse"), later).unwrap();
        s.lock();
        assert!(s.send_reset_email(later, email::OUTAGE_DELAY_MS).is_err());
        assert!(!s.email_status(later).unwrap().key_alone);
    }

    fn site_login(title: &str, password: &str) -> EntryInput {
        EntryInput {
            title: title.into(),
            favorite: false,
            tags: vec![],
            folder: None,
            fields: EntryFieldsInput::Login {
                url: format!("https://{title}.test"),
                username: "alice".into(),
                password: Some(pw(password)),
                notes: pw(""),
            },
        }
    }

    fn open_vault(dir: &TempDir, now: Instant) -> Session {
        let mut s = new_session(dir, now);
        s.create(&pw("correct horse"), now).unwrap();
        s
    }

    #[test]
    fn an_exported_backup_becomes_the_vault_of_a_new_computer() {
        let (old, new) = (TempDir::new().unwrap(), TempDir::new().unwrap());
        let now = Instant::now();
        let mut s = open_vault(&old, now);
        s.create_entry(site_login("a", "pw-a"), 1).unwrap();
        let file = s.export_backup().unwrap();
        assert_ne!(file, s.export_backup().unwrap(), "a new nonce each time");

        let mut fresh = new_session(&new, now);
        assert!(matches!(
            fresh.open_backup(&pw("correct horse"), now),
            Err(SessionError::InvalidInput)
        ));
        fresh.stage_backup(file.into()).unwrap();
        assert!(matches!(
            fresh.open_backup(&pw("wrong one"), now),
            Err(SessionError::WrongPassword)
        ));
        assert_eq!(fresh.status(), VaultStatus::NoVault, "nothing written");
        assert!(matches!(
            fresh.open_backup(&pw("correct horse"), now),
            Err(SessionError::TooManyAttempts { .. })
        ));
        let now = now + Duration::from_secs(60);
        fresh.open_backup(&pw("correct horse"), now).unwrap();
        assert_eq!(fresh.list_entries().unwrap(), s.list_entries().unwrap());
        fresh.lock();
        fresh.unlock(&pw("correct horse"), now).unwrap();
    }

    #[test]
    fn a_backup_never_replaces_an_existing_vault() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        let file = s.export_backup().unwrap();
        s.stage_backup(file.clone().into()).unwrap();
        assert!(s.open_backup(&pw("correct horse"), now).is_err());
        s.lock();
        assert!(s.stage_backup(file.clone().into()).is_err(), "locked");
        // Only the .bak files are left: they must be offered first.
        std::fs::rename(
            storage::vault_path(dir.path()),
            storage::backup_path(dir.path(), 1),
        )
        .unwrap();
        assert!(s.stage_backup(file.into()).is_err());
    }

    #[test]
    fn importing_a_backup_adds_what_is_missing_and_replaces_nothing() {
        let (one, two) = (TempDir::new().unwrap(), TempDir::new().unwrap());
        let now = Instant::now();
        let mut s = open_vault(&one, now);
        let kept = s
            .create_entry(site_login("a", "old"), 1)
            .unwrap()
            .summary
            .id;
        let gone = s
            .create_entry(site_login("b", "pw-b"), 1)
            .unwrap()
            .summary
            .id;
        let file = s.export_backup().unwrap();
        s.update_entry(kept, site_login("a", "new"), 2).unwrap();
        s.trash_entry(gone, 2).unwrap();
        s.delete_entry(gone).unwrap();

        s.stage_backup(file.clone().into()).unwrap();
        let before = storage::read_vault(one.path()).unwrap();
        assert!(s.import_backup(&pw("wrong one"), now).is_err());
        assert_eq!(storage::read_vault(one.path()).unwrap(), before);
        // The delay of a backup password is not the one of the master password.
        s.verify_current(&pw("correct horse"), now).unwrap();
        // The file is still there for another try.
        let now = now + Duration::from_secs(60);
        let done = s.import_backup(&pw("correct horse"), now).unwrap();
        assert_eq!(done, ImportResult { added: 1, known: 1 });
        assert_eq!(s.reveal_password(kept).unwrap().expose(), "new");
        assert_eq!(s.reveal_password(gone).unwrap().expose(), "pw-b");
        assert!(s.import_backup(&pw("correct horse"), now).is_err(), "spent");

        // Nothing to add: nothing written, so no backup is pushed out.
        let before = storage::read_vault(one.path()).unwrap();
        s.stage_backup(file.clone().into()).unwrap();
        assert_eq!(s.import_backup(&pw("correct horse"), now).unwrap().added, 0);
        assert_eq!(storage::read_vault(one.path()).unwrap(), before);

        // Into the vault of someone else: its own password stays.
        let mut other = new_session(&two, now);
        other.create(&pw("another horse"), now).unwrap();
        other.stage_backup(file.into()).unwrap();
        assert_eq!(
            other
                .import_backup(&pw("correct horse"), now)
                .unwrap()
                .added,
            2
        );
        other.lock();
        other.unlock(&pw("another horse"), now).unwrap();
    }

    #[test]
    fn only_a_vault_file_can_be_staged_and_any_change_is_refused() {
        let dir = TempDir::new().unwrap();
        let mut now = Instant::now();
        let mut s = open_vault(&dir, now);
        for bad in [&b""[..], b"name,url,username,password\n", b"CPHR"] {
            assert!(matches!(
                s.stage_backup(bad.to_vec().into()),
                Err(SessionError::InvalidFile)
            ));
        }
        let mut file = s.export_backup().unwrap();
        *file.last_mut().unwrap() ^= 1;
        s.stage_backup(file.into()).unwrap();
        now += Duration::from_secs(60);
        assert!(matches!(
            s.import_backup(&pw("correct horse"), now),
            Err(SessionError::WrongPassword)
        ));
    }

    const CSV: &[u8] = b"name,url,username,password\na,https://a.test,alice,pw-a\n\
        b,https://b.test,alice,pw-b\nbroken\n";

    #[test]
    fn a_csv_is_previewed_then_added_in_one_write() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        s.create_entry(site_login("a", "pw-a"), 1).unwrap();
        let before = storage::read_vault(dir.path()).unwrap();
        let preview = s.stage_csv(CSV, 5).unwrap();
        assert_eq!(
            (preview.new_entries, preview.duplicates, preview.rejected),
            (1, 1, vec![4])
        );
        assert_eq!(storage::read_vault(dir.path()).unwrap(), before);
        let done = s.import_csv().unwrap();
        assert_eq!(done, ImportResult { added: 1, known: 1 });
        assert_eq!(s.list_entries().unwrap().len(), 2);
        assert!(s.import_csv().is_err(), "spent");
        assert_eq!(
            std::fs::read(storage::backup_path(dir.path(), 1)).unwrap(),
            before,
            "one write"
        );
    }

    #[test]
    fn a_file_of_another_browser_is_not_kept() {
        let dir = TempDir::new().unwrap();
        let mut s = open_vault(&dir, Instant::now());
        s.stage_csv(CSV, 5).unwrap();
        assert!(matches!(
            s.stage_csv_from(CSV, 5, Some(CsvSource::Firefox)),
            Err(SessionError::InvalidFile)
        ));
        assert!(matches!(s.import_csv(), Err(SessionError::InvalidInput)));
        s.stage_csv_from(CSV, 5, Some(CsvSource::Chrome)).unwrap();
        assert_eq!(s.import_csv().unwrap().added, 2);
    }

    #[test]
    fn a_chosen_file_is_forgotten_when_cancelled_or_locked() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        s.stage_csv(CSV, 5).unwrap();
        s.cancel_transfer();
        assert!(matches!(s.import_csv(), Err(SessionError::InvalidInput)));
        s.stage_csv(CSV, 5).unwrap();
        s.lock();
        assert!(matches!(s.import_csv(), Err(SessionError::Locked)));
        assert!(matches!(s.stage_csv(CSV, 5), Err(SessionError::Locked)));
        s.unlock(&pw("correct horse"), now).unwrap();
        assert!(matches!(s.import_csv(), Err(SessionError::InvalidInput)));
        // A bad file also drops the one before it.
        s.stage_csv(CSV, 5).unwrap();
        assert!(s.stage_csv(b"x", 5).is_err());
        assert!(s.import_csv().is_err());
    }

    #[test]
    fn a_readable_export_needs_the_password_each_time() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        s.create_entry(site_login("a", "pw-a"), 1).unwrap();
        assert!(matches!(s.export_csv(), Err(SessionError::WrongPassword)));
        assert!(matches!(
            s.allow_csv_export(&pw("wrong one"), now),
            Err(SessionError::WrongPassword)
        ));
        assert!(s.export_csv().is_err());
        let now = now + Duration::from_secs(60);
        s.allow_csv_export(&pw("correct horse"), now).unwrap();
        let csv = s.export_csv().unwrap();
        assert!(csv.windows(4).any(|w| w == b"pw-a"));
        assert!(s.export_csv().is_err(), "once");
        s.allow_csv_export(&pw("correct horse"), now).unwrap();
        s.cancel_transfer();
        assert!(s.export_csv().is_err(), "cancelled");
        // Locked while the file was being chosen.
        s.allow_csv_export(&pw("correct horse"), now).unwrap();
        s.lock();
        assert!(matches!(s.export_csv(), Err(SessionError::Locked)));
        assert!(matches!(s.export_backup(), Err(SessionError::Locked)));
        s.unlock(&pw("correct horse"), now).unwrap();
        assert!(s.export_csv().is_err());
    }

    fn damage(dir: &std::path::Path) -> Vec<u8> {
        let mut bytes = storage::read_vault(dir).unwrap();
        let middle = bytes.len() / 2;
        bytes[middle] ^= 1;
        std::fs::write(storage::vault_path(dir), &bytes).unwrap();
        bytes
    }

    #[test]
    fn a_damaged_vault_is_replaced_by_the_backup_its_password_opens() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        s.create_entry(site_login("a", "pw-a"), 1).unwrap();
        s.create_entry(site_login("b", "pw-b"), 2).unwrap();
        s.lock();
        let damaged = damage(dir.path());
        // The latest backup is damaged too: the one before it opens.
        std::fs::write(storage::backup_path(dir.path(), 1), b"CPHR broken").unwrap();
        assert!(matches!(
            s.unlock(&pw("correct horse"), now),
            Err(SessionError::WrongPassword)
        ));

        let now = now + Duration::from_secs(60);
        assert!(matches!(
            s.open_automatic_backup(&pw("wrong one"), 5, now),
            Err(SessionError::WrongPassword)
        ));
        assert_eq!(storage::read_vault(dir.path()).unwrap(), damaged);
        assert!(matches!(
            s.open_automatic_backup(&pw("correct horse"), 5, now),
            Err(SessionError::TooManyAttempts { .. })
        ));

        let now = now + Duration::from_secs(60);
        let saved = s.open_automatic_backup(&pw("correct horse"), 5, now);
        assert!(saved.unwrap().is_some());
        assert_eq!(s.status(), VaultStatus::Unlocked);
        assert_eq!(s.list_entries().unwrap().len(), 0);
        assert_eq!(
            storage::read_vault(&dir.path().join("damaged-5")).unwrap(),
            damaged
        );
        s.lock();
        s.unlock(&pw("correct horse"), now).unwrap();
    }

    #[test]
    fn a_healthy_vault_is_never_rolled_back() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut s = open_vault(&dir, now);
        s.create_entry(site_login("a", "pw-a"), 1).unwrap();
        assert!(
            s.open_automatic_backup(&pw("correct horse"), 5, now)
                .is_err()
        );
        s.lock();
        assert_eq!(
            s.open_automatic_backup(&pw("correct horse"), 5, now)
                .unwrap(),
            None
        );
        assert_eq!(s.list_entries().unwrap().len(), 1);
        assert!(!dir.path().join("damaged-5").exists());
    }
}
