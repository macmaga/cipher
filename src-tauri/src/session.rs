//! Vault session: lifecycle (create, unlock, lock, restore), throttled unlock and auto-lock.
//!
//! The session owns the in-memory `UnlockedVault`. Time is injected (`Instant` arguments) so the
//! throttle and the auto-lock are testable without sleeping.

use crate::crypto::KdfParams;
use crate::dto::{SessionError, VaultStatus};
use crate::format::{self, UnlockedVault};
use crate::storage;
use crate::vault::SecretText;
use std::path::PathBuf;
use std::time::{Duration, Instant, SystemTime};

/// Source of Argon2 parameters used when creating a vault (production: `crypto::calibrate`).
pub type KdfProvider = fn() -> KdfParams;

const MIN_PASSWORD_CHARS: usize = 8;
const MAX_RETRY_DELAY_SECS: u64 = 30;
/// A wall-clock jump larger than this between two ticks means the machine slept.
const SLEEP_JUMP: Duration = Duration::from_secs(60);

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
        let elapsed = now.saturating_duration_since(last);
        if elapsed >= wait {
            return Ok(());
        }
        let remaining = wait - elapsed;
        // Round up so the front never retries a hair too early.
        let ms = remaining.as_millis().min(u128::from(u64::MAX)) as u64;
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

pub struct Session {
    dir: PathBuf,
    auto_lock_after: Duration,
    kdf: KdfProvider,
    vault: Option<UnlockedVault>,
    last_activity: Instant,
    throttle: Throttle,
}

impl Session {
    pub fn new(dir: PathBuf, auto_lock_after: Duration, kdf: KdfProvider, now: Instant) -> Self {
        Self {
            dir,
            auto_lock_after,
            kdf,
            vault: None,
            last_activity: now,
            throttle: Throttle::default(),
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
        storage::write_vault(&self.dir, &bytes).map_err(|_| SessionError::SaveFailed)?;
        self.vault = Some(vault);
        self.last_activity = now;
        Ok(())
    }

    pub fn unlock(&mut self, password: &SecretText, now: Instant) -> Result<(), SessionError> {
        self.throttle.check(now)?;
        if self.vault.is_some() {
            return Ok(());
        }
        if !storage::vault_exists(&self.dir) {
            return Err(SessionError::NoVault);
        }
        let bytes = storage::read_vault(&self.dir).map_err(|_| SessionError::ReadFailed)?;
        match format::unlock(&bytes, password.expose().as_bytes()) {
            Ok(vault) => {
                self.vault = Some(vault);
                self.last_activity = now;
                self.throttle.reset();
                Ok(())
            }
            Err(e) => {
                let err = SessionError::from(e);
                if matches!(err, SessionError::WrongPassword) {
                    self.throttle.record_failure(now);
                }
                Err(err)
            }
        }
    }

    /// Drops the in-memory vault (its secret fields are zeroized on drop). Throttle state is kept.
    pub fn lock(&mut self) {
        self.vault = None;
    }

    pub fn touch(&mut self, now: Instant) {
        self.last_activity = now;
    }

    pub fn should_auto_lock(&self, now: Instant) -> bool {
        self.vault.is_some()
            && now.saturating_duration_since(self.last_activity) >= self.auto_lock_after
    }

    /// Restores the latest backup as the live vault; only allowed when the status is `Restorable`.
    pub fn restore_backup(&mut self) -> Result<(), SessionError> {
        if self.status() != VaultStatus::Restorable {
            return Err(SessionError::InvalidInput);
        }
        storage::restore_latest_backup(&self.dir).map_err(|_| SessionError::SaveFailed)
    }

    /// The unlocked vault, or `Locked`. Shared by the entry operations.
    #[allow(dead_code)]
    fn vault(&self) -> Result<&UnlockedVault, SessionError> {
        self.vault.as_ref().ok_or(SessionError::Locked)
    }

    #[allow(dead_code)]
    fn vault_mut(&mut self) -> Result<&mut UnlockedVault, SessionError> {
        self.vault.as_mut().ok_or(SessionError::Locked)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;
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
                assert!(retry_after_ms > 0 && retry_after_ms <= 1000);
            }
            other => panic!("expected TooManyAttempts, got {other:?}"),
        }
        // Once the delay elapsed, the file is read again.
        let later = t0 + Duration::from_millis(1001);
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
        // A fresh failure is delayed by 1 s again, not 2 s.
        let _ = s.unlock(&pw("wrong password"), t1);
        match s.unlock(&pw("correct horse"), t1) {
            Err(SessionError::TooManyAttempts { retry_after_ms }) => {
                assert!(retry_after_ms <= 1000);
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
}
