//! Secure clipboard: Rust writes the secret itself, marks it as excluded from clipboard history,
//! cloud sync and monitoring, and clears it after a delay or when the vault locks, but only if
//! the clipboard still holds what we copied.
//!
//! The copied text is never kept: only a salted SHA-256 fingerprint (fresh 16-byte salt per copy)
//! is stored, compared in constant time with the clipboard content read back at clearing time
//! (itself held in `Zeroizing`).
//!
//! A clear that fails (clipboard held by another program) keeps the copy pending and is retried
//! every tick until [`CLEAR_RETRY_WINDOW`] past its scheduled time; a lock-time failure too.
//!
//! Lock order: when both mutexes are needed (copy of an entry field), the session mutex is taken
//! first, then the clipboard mutex. Code holding the clipboard mutex never takes the session one.
//! `copy_entry_field` holds the session mutex during the clipboard write on purpose, so that the
//! copy is atomic with respect to a lock (no secret written after the lock cleared the
//! clipboard). That hold is short: bounded by arboard's own open retries.

use crate::crypto;
use crate::dto::SessionError;
use sha2::{Digest, Sha256};
use std::sync::{Arc, Mutex, MutexGuard};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;
use zeroize::Zeroizing;

/// How often the clearing thread checks whether a pending clear is due.
pub const CLEAR_TICK: Duration = Duration::from_secs(1);
/// After a failed clear (clipboard held by another program), retries go on every tick until this
/// long past the scheduled clearing time, then the copy is forgotten.
pub const CLEAR_RETRY_WINDOW: Duration = Duration::from_secs(60);

/// The system clipboard could not be used. Carries no detail (no content, no OS message).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct ClipboardFailure;

impl From<ClipboardFailure> for SessionError {
    fn from(_: ClipboardFailure) -> Self {
        SessionError::ClipboardUnavailable
    }
}

/// Access to a clipboard. The real one is [`ArboardBackend`]; tests use an in-memory fake.
pub trait ClipboardBackend: Send {
    /// Writes a secret, with every exclusion format the platform supports.
    fn set_secret(&mut self, text: &str) -> Result<(), ClipboardFailure>;
    /// Current text, `None` when the clipboard is empty or holds no text.
    fn get_text(&mut self) -> Result<Option<Zeroizing<String>>, ClipboardFailure>;
    fn clear(&mut self) -> Result<(), ClipboardFailure>;
}

/// System clipboard through `arboard`. The `arboard::Clipboard` is created on first use (never in
/// tests, CI has no display) and then kept: on Linux the content only lives while its owner does.
#[derive(Default)]
pub struct ArboardBackend {
    clipboard: Option<arboard::Clipboard>,
}

impl ArboardBackend {
    fn clipboard(&mut self) -> Result<&mut arboard::Clipboard, ClipboardFailure> {
        if self.clipboard.is_none() {
            self.clipboard = Some(arboard::Clipboard::new().map_err(|_| ClipboardFailure)?);
        }
        self.clipboard.as_mut().ok_or(ClipboardFailure)
    }
}

impl ClipboardBackend for ArboardBackend {
    fn set_secret(&mut self, text: &str) -> Result<(), ClipboardFailure> {
        let set = self.clipboard()?.set();
        // Windows: ExcludeClipboardContentFromMonitorProcessing, CanUploadToCloudClipboard = 0,
        // CanIncludeInClipboardHistory = 0, written while arboard still holds the clipboard open.
        #[cfg(windows)]
        let set = {
            use arboard::SetExtWindows;
            set.exclude_from_monitoring()
                .exclude_from_cloud()
                .exclude_from_history()
        };
        // Linux: `x-kde-passwordManagerHint` MIME type, honoured by most clipboard managers.
        #[cfg(all(
            unix,
            not(any(target_os = "macos", target_os = "android", target_os = "emscripten"))
        ))]
        let set = {
            use arboard::SetExtLinux;
            set.exclude_from_history()
        };
        // macOS: nspasteboard.org `org.nspasteboard.ConcealedType` convention.
        #[cfg(target_os = "macos")]
        let set = {
            use arboard::SetExtApple;
            set.exclude_from_history()
        };
        set.text(text).map_err(|_| ClipboardFailure)
    }

    fn get_text(&mut self) -> Result<Option<Zeroizing<String>>, ClipboardFailure> {
        match self.clipboard()?.get_text() {
            Ok(text) => Ok(Some(Zeroizing::new(text))),
            Err(arboard::Error::ContentNotAvailable) => Ok(None),
            Err(_) => Err(ClipboardFailure),
        }
    }

    fn clear(&mut self) -> Result<(), ClipboardFailure> {
        self.clipboard()?.clear().map_err(|_| ClipboardFailure)
    }
}

/// Fingerprint of one copy.
struct Tracked {
    salt: [u8; 16],
    fingerprint: [u8; 32],
}

/// Most copies tracked at once (only failed writes add to the list; the oldest is dropped).
const MAX_TRACKED: usize = 4;

/// What we may still clear: normally one copy; more only when writes failed (a failed write may
/// or may not have reached the clipboard, so the earlier copy is kept as well).
struct Pending {
    copies: Vec<Tracked>,
    clear_at: Instant,
    /// Past this, a clear that keeps failing is abandoned.
    give_up_at: Instant,
}

impl Pending {
    /// Constant-time comparison with each tracked copy (no early exit).
    fn matches(&self, current: &str) -> bool {
        self.copies.iter().fold(false, |found, t| {
            found | bool::from(fingerprint(&t.salt, current).ct_eq(&t.fingerprint))
        })
    }
}

fn fingerprint(salt: &[u8; 16], text: &str) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(text.as_bytes());
    hasher.finalize().into()
}

/// Copies secrets and clears them later, only if the clipboard content is still ours.
pub struct ClipboardGuard<B> {
    backend: B,
    pending: Option<Pending>,
    generation: u64,
}

impl<B: ClipboardBackend> ClipboardGuard<B> {
    pub fn new(backend: B) -> Self {
        Self {
            backend,
            pending: None,
            generation: 0,
        }
    }

    /// Writes `text` and schedules its clearing at `now + delay`, replacing any pending clear.
    /// Returns the number of this copy. Empty text is refused (`InvalidInput`).
    ///
    /// The fingerprint is computed before writing (an RNG failure leaves nothing untracked). If
    /// the write fails, it may still have reached the clipboard: the copy is tracked anyway, next
    /// to the previous one, and the error returned.
    pub fn copy(&mut self, text: &str, delay: Duration, now: Instant) -> Result<u64, SessionError> {
        if text.is_empty() {
            return Err(SessionError::InvalidInput);
        }
        let salt = crypto::random_bytes::<16>();
        let tracked = Tracked {
            fingerprint: fingerprint(&salt, text),
            salt,
        };
        let clear_at = now + delay;
        let give_up_at = clear_at + CLEAR_RETRY_WINDOW;
        match self.backend.set_secret(text) {
            Ok(()) => {
                self.pending = Some(Pending {
                    copies: vec![tracked],
                    clear_at,
                    give_up_at,
                });
                self.generation += 1;
                Ok(self.generation)
            }
            Err(failure) => {
                match &mut self.pending {
                    Some(p) => {
                        if p.copies.len() >= MAX_TRACKED {
                            p.copies.remove(0);
                        }
                        p.copies.push(tracked);
                        p.clear_at = p.clear_at.min(clear_at);
                        p.give_up_at = p.give_up_at.max(give_up_at);
                    }
                    None => {
                        self.pending = Some(Pending {
                            copies: vec![tracked],
                            clear_at,
                            give_up_at,
                        });
                    }
                }
                Err(failure.into())
            }
        }
    }

    /// Lock hook: clears the clipboard now if it still holds our copy. Returns whether it was
    /// cleared. Never fails: if the clipboard cannot be used, the copy stays pending and the
    /// clearing thread retries at its next tick.
    pub fn clear_if_ours(&mut self) -> bool {
        self.try_clear(Instant::now())
    }

    /// Clears (see [`Self::clear_if_ours`]) only once the pending copy's deadline has passed.
    pub fn clear_due(&mut self, now: Instant) -> bool {
        match &self.pending {
            Some(p) if now >= p.clear_at => self.try_clear(now),
            _ => false,
        }
    }

    /// One clearing attempt. Our copy gone (other content, empty) or cleared ⇒ forgotten.
    /// Clipboard unusable ⇒ kept, due at once (retried every tick) until `give_up_at`.
    fn try_clear(&mut self, now: Instant) -> bool {
        let Some(pending) = &self.pending else {
            return false;
        };
        let attempt = self.backend.get_text().and_then(|current| {
            let ours = current.is_some_and(|text| pending.matches(&text));
            if ours {
                self.backend.clear()?;
            }
            Ok(ours)
        });
        match attempt {
            Ok(cleared) => {
                self.pending = None;
                cleared
            }
            Err(ClipboardFailure) => {
                let give_up = self.pending.as_ref().is_some_and(|p| now >= p.give_up_at);
                if give_up {
                    self.pending = None;
                } else if let Some(p) = &mut self.pending {
                    p.clear_at = p.clear_at.min(now);
                }
                false
            }
        }
    }

    #[cfg(test)]
    pub fn backend_mut(&mut self) -> &mut B {
        &mut self.backend
    }
}

/// The app's clipboard guard, managed by Tauri.
pub struct ClipboardState(pub Arc<Mutex<ClipboardGuard<ArboardBackend>>>);

impl ClipboardState {
    pub fn new() -> Self {
        Self(Arc::new(Mutex::new(ClipboardGuard::new(
            ArboardBackend::default(),
        ))))
    }
}

impl Default for ClipboardState {
    fn default() -> Self {
        Self::new()
    }
}

/// Locks the guard, recovering from poison (its state stays consistent). Never panics.
pub fn acquire<B>(guard: &Mutex<ClipboardGuard<B>>) -> MutexGuard<'_, ClipboardGuard<B>> {
    guard.lock().unwrap_or_else(|poisoned| {
        guard.clear_poison();
        poisoned.into_inner()
    })
}

/// Lock hook: clears the clipboard if it still holds our copy. Ignores every failure.
pub fn clear_on_lock<B: ClipboardBackend>(guard: &Mutex<ClipboardGuard<B>>) {
    let _ = acquire(guard).clear_if_ours();
}

/// Background thread clearing due copies every [`CLEAR_TICK`].
pub fn spawn_clearer<B: ClipboardBackend + 'static>(guard: Arc<Mutex<ClipboardGuard<B>>>) {
    std::thread::spawn(move || {
        loop {
            std::thread::sleep(CLEAR_TICK);
            let _ = acquire(&guard).clear_due(Instant::now());
        }
    });
}

/// In-memory clipboard for tests (never the real one).
#[cfg(test)]
pub mod fake {
    use super::*;

    #[derive(Default)]
    pub struct FakeBackend {
        pub content: Option<String>,
        /// Every operation fails (nothing written).
        pub fail: bool,
        /// `set_secret` writes the text, then reports a failure (e.g. exclusion formats refused).
        pub fail_after_write: bool,
        /// Only `clear` fails.
        pub fail_clear: bool,
        pub sets: usize,
        pub clears: usize,
    }

    impl ClipboardBackend for FakeBackend {
        fn set_secret(&mut self, text: &str) -> Result<(), ClipboardFailure> {
            if self.fail {
                return Err(ClipboardFailure);
            }
            self.sets += 1;
            self.content = Some(text.to_owned());
            if self.fail_after_write {
                return Err(ClipboardFailure);
            }
            Ok(())
        }

        fn get_text(&mut self) -> Result<Option<Zeroizing<String>>, ClipboardFailure> {
            if self.fail {
                return Err(ClipboardFailure);
            }
            Ok(self.content.clone().map(Zeroizing::new))
        }

        fn clear(&mut self) -> Result<(), ClipboardFailure> {
            if self.fail || self.fail_clear {
                return Err(ClipboardFailure);
            }
            self.clears += 1;
            self.content = None;
            Ok(())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::fake::FakeBackend;
    use super::*;

    const DELAY: Duration = Duration::from_secs(30);

    fn guard() -> ClipboardGuard<FakeBackend> {
        ClipboardGuard::new(FakeBackend::default())
    }

    #[test]
    fn copy_sets_text_and_schedules() {
        let mut g = guard();
        let now = Instant::now();
        let generation = g.copy("s3cret-value", DELAY, now).unwrap();
        assert_eq!(generation, 1);
        assert_eq!(g.backend_mut().content.as_deref(), Some("s3cret-value"));
        let pending = g.pending.as_ref().unwrap();
        assert_eq!(pending.clear_at, now + DELAY);
        assert_eq!(pending.give_up_at, now + DELAY + CLEAR_RETRY_WINDOW);
        assert_eq!(pending.copies.len(), 1);
        let t = &pending.copies[0];
        assert_eq!(t.fingerprint, fingerprint(&t.salt, "s3cret-value"));
        assert!(pending.matches("s3cret-value"));
        assert!(!pending.matches("other"));
        // Not due yet.
        assert!(!g.clear_due(now + DELAY - Duration::from_millis(1)));
        assert_eq!(g.backend_mut().content.as_deref(), Some("s3cret-value"));
    }

    #[test]
    fn copy_refuses_empty_text() {
        let mut g = guard();
        assert!(matches!(
            g.copy("", DELAY, Instant::now()),
            Err(SessionError::InvalidInput)
        ));
        assert_eq!(g.backend_mut().sets, 0);
    }

    #[test]
    fn clear_due_clears_when_unchanged() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        assert!(g.clear_due(now + DELAY));
        assert_eq!(g.backend_mut().content, None);
        assert!(g.pending.is_none());
        // Nothing left to clear.
        assert!(!g.clear_due(now + DELAY * 2));
    }

    #[test]
    fn clear_skips_when_clipboard_changed() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        g.backend_mut().content = Some("user copied this".into());
        assert!(!g.clear_due(now + DELAY));
        assert_eq!(g.backend_mut().content.as_deref(), Some("user copied this"));
        assert_eq!(g.backend_mut().clears, 0);
        assert!(g.pending.is_none());
    }

    #[test]
    fn second_copy_replaces_pending_clear() {
        let mut g = guard();
        let t0 = Instant::now();
        assert_eq!(g.copy("first", DELAY, t0).unwrap(), 1);
        let t1 = t0 + Duration::from_secs(20);
        assert_eq!(g.copy("second", DELAY, t1).unwrap(), 2);
        // The first deadline must not clear the second copy.
        assert!(!g.clear_due(t0 + DELAY));
        assert_eq!(g.backend_mut().content.as_deref(), Some("second"));
        assert!(g.clear_due(t1 + DELAY));
        assert_eq!(g.backend_mut().content, None);
    }

    #[test]
    fn clear_if_ours_on_lock() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        // Before the deadline: a lock clears anyway.
        assert!(g.clear_if_ours());
        assert_eq!(g.backend_mut().content, None);
        assert!(!g.clear_if_ours());

        g.copy("other", DELAY, now).unwrap();
        g.backend_mut().content = Some("not ours".into());
        assert!(!g.clear_if_ours());
        assert_eq!(g.backend_mut().content.as_deref(), Some("not ours"));

        // A failing backend never panics and reports nothing cleared.
        g.backend_mut().content = None;
        g.copy("third", DELAY, now).unwrap();
        g.backend_mut().fail = true;
        assert!(!g.clear_if_ours());
        let shared = Mutex::new(g);
        clear_on_lock(&shared);
    }

    #[test]
    fn salt_differs_per_copy() {
        let mut g = guard();
        let now = Instant::now();
        let last = |g: &ClipboardGuard<FakeBackend>| {
            let p = g.pending.as_ref().unwrap();
            (p.copies[0].salt, p.copies[0].fingerprint)
        };
        g.copy("same text", DELAY, now).unwrap();
        let first = last(&g);
        g.copy("same text", DELAY, now).unwrap();
        let second = last(&g);
        assert_ne!(first.0, second.0);
        assert_ne!(first.1, second.1);
        // Same salt and text match; another text does not.
        assert_eq!(fingerprint(&second.0, "same text"), second.1);
        assert_ne!(fingerprint(&second.0, "other text"), second.1);
    }

    #[test]
    fn backend_failure_maps_to_clipboard_unavailable() {
        let mut g = guard();
        g.backend_mut().fail = true;
        let err = g.copy("s3cret-value", DELAY, Instant::now()).unwrap_err();
        assert!(matches!(err, SessionError::ClipboardUnavailable));
        assert_eq!(err.code(), "clipboard_unavailable");
        assert_eq!(err.to_string(), "Impossible d'accéder au presse-papiers.");
        assert!(!format!("{err:?} {err}").contains("s3cret-value"));
        // Tracked in case it was written; here nothing was, so nothing gets cleared.
        g.backend_mut().fail = false;
        assert!(!g.clear_due(Instant::now() + DELAY));
        assert_eq!(g.backend_mut().clears, 0);
        assert!(g.pending.is_none());
    }

    const TICK: Duration = Duration::from_secs(1);

    #[test]
    fn clear_retries_after_transient_failure() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        g.backend_mut().fail = true;
        assert!(!g.clear_due(now + DELAY));
        assert!(g.pending.is_some());
        g.backend_mut().fail = false;
        assert!(g.clear_due(now + DELAY + TICK));
        assert_eq!(g.backend_mut().content, None);
        assert!(g.pending.is_none());
    }

    #[test]
    fn clear_failure_keeps_pending() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        g.backend_mut().fail_clear = true;
        assert!(!g.clear_due(now + DELAY));
        assert!(g.pending.is_some());
        g.backend_mut().fail_clear = false;
        assert!(g.clear_due(now + DELAY + TICK));
        assert_eq!(g.backend_mut().content, None);
    }

    #[test]
    fn clear_gives_up_after_retry_window() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        g.backend_mut().fail = true;
        let deadline = now + DELAY;
        assert!(!g.clear_due(deadline + CLEAR_RETRY_WINDOW - TICK));
        assert!(g.pending.is_some());
        assert!(!g.clear_due(deadline + CLEAR_RETRY_WINDOW));
        assert!(g.pending.is_none());
        g.backend_mut().fail = false;
        assert!(!g.clear_due(deadline + CLEAR_RETRY_WINDOW + TICK));
        assert_eq!(g.backend_mut().content.as_deref(), Some("s3cret-value"));
    }

    #[test]
    fn lock_failure_keeps_pending_for_retry() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("s3cret-value", DELAY, now).unwrap();
        g.backend_mut().fail = true;
        assert!(!g.clear_if_ours());
        assert!(g.pending.is_some());
        g.backend_mut().fail = false;
        // Retried at the next tick, without waiting for the original deadline.
        assert!(g.clear_due(Instant::now() + TICK));
        assert_eq!(g.backend_mut().content, None);
    }

    #[test]
    fn failed_write_is_still_tracked() {
        let mut g = guard();
        let now = Instant::now();
        g.backend_mut().fail_after_write = true;
        assert!(matches!(
            g.copy("s3cret-value", DELAY, now),
            Err(SessionError::ClipboardUnavailable)
        ));
        assert_eq!(g.backend_mut().content.as_deref(), Some("s3cret-value"));
        assert!(g.clear_due(now + DELAY));
        assert_eq!(g.backend_mut().content, None);
    }

    #[test]
    fn failed_write_keeps_previous_copy_tracked() {
        let mut g = guard();
        let now = Instant::now();
        g.copy("first", DELAY, now).unwrap();
        g.backend_mut().fail = true;
        assert!(g.copy("second", DELAY, now + TICK).is_err());
        g.backend_mut().fail = false;
        // Nothing was written: the first copy is still there and still cleared.
        assert_eq!(g.backend_mut().content.as_deref(), Some("first"));
        assert!(g.clear_due(now + DELAY));
        assert_eq!(g.backend_mut().content, None);
    }

    #[test]
    fn poisoned_guard_is_recovered() {
        let shared = Arc::new(Mutex::new(guard()));
        let clone = Arc::clone(&shared);
        let _ = std::thread::spawn(move || {
            let _g = clone.lock().unwrap();
            panic!("poison the mutex");
        })
        .join();
        assert!(shared.is_poisoned());
        let mut g = acquire(&shared);
        assert!(g.copy("x", DELAY, Instant::now()).is_ok());
    }
}
