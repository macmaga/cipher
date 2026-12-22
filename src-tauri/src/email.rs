//! Email confirmation: checks the user's address, then asks for a link before a master password
//! reset (on top of the recovery key, never instead of it).
//!
//! This protects no data by itself: only the recovery key can decrypt the vault. The address is
//! kept beside the vault because the lock screen needs it.
//!
//! Sending goes through a [`LinkService`]. No release has one yet, so there the feature is off and
//! makes no network request; the test mode has a local fake.

use crate::dto::SessionError;
use crate::storage::{self, EMAIL_FILE};
use rand::TryRng;
use rand::rngs::SysRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs;
use std::path::Path;
use std::time::{Duration, Instant};
use zeroize::Zeroizing;

/// A link works once, for 15 minutes.
pub const LINK_LIFETIME: Duration = Duration::from_secs(15 * 60);
/// Pause between two emails.
pub const RESEND_DELAY: Duration = Duration::from_secs(30);
const MAX_ADDRESS_LEN: usize = 254;

pub type SecretBytes = Zeroizing<[u8; 32]>;
pub type Fingerprint = [u8; 32];

#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Purpose {
    Verify,
    Reset,
}

/// What the service says of the last link this app asked for.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum LinkState {
    Waiting,
    Confirmed,
    Expired,
}

/// Sends the links and knows which ones were opened. It must keep fingerprints only, and make the
/// link's own secret itself: the app never sees it.
pub trait LinkService: Send {
    /// `app` is the fingerprint of the secret that lets this app, alone, ask for the state.
    fn send(
        &mut self,
        to: &str,
        purpose: Purpose,
        app: Fingerprint,
        now: Instant,
    ) -> Result<(), SessionError>;
    fn state(&mut self, app_secret: &SecretBytes, now: Instant) -> LinkState;
}

pub fn random_secret() -> Result<SecretBytes, SessionError> {
    let mut secret = Zeroizing::new([0u8; 32]);
    SysRng
        .try_fill_bytes(secret.as_mut_slice())
        .map_err(|_| SessionError::EmailUnavailable)?;
    Ok(secret)
}

pub fn fingerprint(secret: &[u8]) -> Fingerprint {
    Sha256::digest(secret).into()
}

/// Trimmed address, or an error when it cannot be one. The real check is the emailed link.
fn valid_address(text: &str) -> Result<String, SessionError> {
    let address = text.trim();
    let bad_char = |c: char| c.is_whitespace() || c.is_control() || "<>,;:\"()[]\\".contains(c);
    let ok = address.len() <= MAX_ADDRESS_LEN
        && !address.contains(bad_char)
        && address.split_once('@').is_some_and(|(name, domain)| {
            !name.is_empty()
                && !domain.contains('@')
                && domain.contains('.')
                && domain.split('.').all(|part| !part.is_empty())
        });
    if ok {
        Ok(address.to_string())
    } else {
        Err(SessionError::InvalidEmail)
    }
}

/// `marie@exemple.com` becomes `m…@exemple.com`: the lock screen is readable by anyone.
fn masked(address: &str) -> String {
    let (name, domain) = address.split_once('@').unwrap_or((address, ""));
    format!("{}…@{domain}", name.chars().next().unwrap_or('…'))
}

#[derive(Serialize, Deserialize)]
struct Saved {
    address: String,
}

/// State shown by the front. Addresses are masked.
#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct EmailStatus {
    /// False when this build cannot send emails: the front then shows nothing about them.
    pub available: bool,
    pub address: Option<String>,
    pub pending: Option<PendingLink>,
    /// A reset link was opened: the recovery key may now be used.
    pub reset_confirmed: bool,
}

#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
#[serde(rename_all = "camelCase")]
pub struct PendingLink {
    pub purpose: Purpose,
    pub address: String,
    pub expired: bool,
}

struct Pending {
    purpose: Purpose,
    address: String,
    secret: SecretBytes,
    sent: Instant,
    expired: bool,
}

/// Email part of the session. Requests live in memory only: closing the app cancels them.
#[derive(Default)]
pub struct EmailGate {
    service: Option<Box<dyn LinkService>>,
    address: Option<String>,
    pending: Option<Pending>,
    last_sent: Option<Instant>,
    reset_confirmed: Option<Instant>,
}

impl EmailGate {
    pub fn load(dir: &Path) -> Self {
        let address = fs::read(dir.join(EMAIL_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice::<Saved>(&bytes).ok())
            .and_then(|saved| valid_address(&saved.address).ok());
        Self {
            address,
            ..Self::default()
        }
    }

    /// Only the test mode has a service for now.
    #[cfg(any(test, feature = "admin-test"))]
    pub fn set_service(&mut self, service: Box<dyn LinkService>) {
        self.service = Some(service);
    }

    /// The registered address. Without a service nothing could ever confirm it: ignored then.
    pub fn address(&self) -> Option<&str> {
        self.service.as_ref()?;
        self.address.as_deref()
    }

    pub fn send(
        &mut self,
        purpose: Purpose,
        address: &str,
        now: Instant,
    ) -> Result<(), SessionError> {
        let service = self
            .service
            .as_mut()
            .ok_or(SessionError::EmailUnavailable)?;
        let address = valid_address(address)?;
        if let Some(last) = self.last_sent {
            let wait = RESEND_DELAY.saturating_sub(now.saturating_duration_since(last));
            if !wait.is_zero() {
                return Err(SessionError::TooManyAttempts {
                    retry_after_ms: wait.as_millis().max(1) as u64,
                });
            }
        }
        let secret = random_secret()?;
        service.send(&address, purpose, fingerprint(secret.as_slice()), now)?;
        self.last_sent = Some(now);
        self.reset_confirmed = None;
        // Replaces an earlier request: its link no longer does anything.
        self.pending = Some(Pending {
            purpose,
            address,
            secret,
            sent: now,
            expired: false,
        });
        Ok(())
    }

    /// Asks the service about the pending link and applies a confirmation.
    pub fn refresh(&mut self, dir: &Path, now: Instant) -> Result<EmailStatus, SessionError> {
        if let (Some(service), Some(pending)) = (self.service.as_mut(), self.pending.as_mut())
            && !pending.expired
        {
            let too_old = now.saturating_duration_since(pending.sent) >= LINK_LIFETIME;
            match service.state(&pending.secret, now) {
                LinkState::Confirmed => {
                    if pending.purpose == Purpose::Verify {
                        save(dir, &pending.address)?;
                        self.address = Some(pending.address.clone());
                    } else {
                        self.reset_confirmed = Some(now);
                    }
                    self.pending = None;
                }
                LinkState::Expired => pending.expired = true,
                LinkState::Waiting => pending.expired = too_old,
            }
        }
        Ok(EmailStatus {
            available: self.service.is_some(),
            address: self.address().map(masked),
            pending: self.pending.as_ref().map(|p| PendingLink {
                purpose: p.purpose,
                address: masked(&p.address),
                expired: p.expired,
            }),
            reset_confirmed: self.reset_allowed(now),
        })
    }

    /// True when a reset link was opened less than 15 minutes ago.
    fn reset_allowed(&self, now: Instant) -> bool {
        self.reset_confirmed
            .is_some_and(|at| now.saturating_duration_since(at) < LINK_LIFETIME)
    }

    /// Refuses a reset while a registered address has not confirmed it.
    pub fn check_reset(&self, now: Instant) -> Result<(), SessionError> {
        if self.address().is_none() || self.reset_allowed(now) {
            Ok(())
        } else {
            Err(SessionError::EmailLinkRequired)
        }
    }

    /// After an unlock or a reset, the confirmation (or its pending link) is spent.
    pub fn end_reset(&mut self) {
        self.reset_confirmed = None;
        if self
            .pending
            .as_ref()
            .is_some_and(|p| p.purpose == Purpose::Reset)
        {
            self.pending = None;
        }
    }

    /// The vault was set aside or replaced: its address does not go to the next one.
    pub fn forget(&mut self) {
        self.address = None;
        self.pending = None;
        self.reset_confirmed = None;
    }
}

fn save(dir: &Path, address: &str) -> Result<(), SessionError> {
    let saved = Saved {
        address: address.to_string(),
    };
    let bytes = serde_json::to_vec(&saved).map_err(|_| SessionError::SaveFailed)?;
    storage::write_file_atomic(&dir.join(EMAIL_FILE), &bytes).map_err(|_| SessionError::SaveFailed)
}

/// Test double shared by the tests of this module and of the session.
#[cfg(test)]
pub mod testing {
    use super::*;
    use std::sync::{Arc, Mutex};

    #[derive(Default)]
    pub struct Script {
        pub sent: Vec<(String, Purpose, Fingerprint)>,
        pub answer: Option<LinkState>,
        pub down: bool,
    }

    #[derive(Clone, Default)]
    pub struct Scripted(pub Arc<Mutex<Script>>);

    impl Scripted {
        pub fn answer(&self, state: LinkState) {
            self.0.lock().unwrap().answer = Some(state);
        }
    }

    impl LinkService for Scripted {
        fn send(
            &mut self,
            to: &str,
            purpose: Purpose,
            app: Fingerprint,
            _now: Instant,
        ) -> Result<(), SessionError> {
            let mut script = self.0.lock().unwrap();
            if script.down {
                return Err(SessionError::EmailUnavailable);
            }
            script.sent.push((to.into(), purpose, app));
            script.answer = None;
            Ok(())
        }

        fn state(&mut self, app_secret: &SecretBytes, _now: Instant) -> LinkState {
            let script = self.0.lock().unwrap();
            let last = script.sent.last().expect("a link was asked for");
            assert_eq!(last.2, fingerprint(app_secret.as_slice()));
            script.answer.unwrap_or(LinkState::Waiting)
        }
    }
}

#[cfg(test)]
mod tests {
    use super::testing::Scripted;
    use super::*;

    fn gate(dir: &Path) -> (EmailGate, Scripted) {
        let service = Scripted::default();
        let mut gate = EmailGate::load(dir);
        gate.set_service(Box::new(service.clone()));
        (gate, service)
    }

    #[test]
    fn addresses_are_checked_and_masked() {
        for ok in [
            "marie@exemple.com",
            " a.b+c@sous.domaine.fr ",
            "é@exemple.fr",
        ] {
            assert_eq!(valid_address(ok).unwrap(), ok.trim());
        }
        let long = format!("{}@exemple.com", "a".repeat(250));
        for bad in [
            "",
            "marie",
            "@exemple.com",
            "marie@",
            "marie@exemple",
            "a@b@c.fr",
            "a@.fr",
            "a@b..fr",
            "a b@c.fr",
            "a@c.fr\r\nBcc: x@y.fr",
            "a@c.fr,b@c.fr",
            "<a@c.fr>",
            &long,
        ] {
            assert!(
                matches!(valid_address(bad), Err(SessionError::InvalidEmail)),
                "{bad}"
            );
        }
        assert_eq!(masked("marie@exemple.com"), "m…@exemple.com");
    }

    #[test]
    fn an_address_is_kept_only_once_its_link_is_opened() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut g, service) = gate(dir.path());
        g.send(Purpose::Verify, "marie@exemple.com", now).unwrap();
        let status = g.refresh(dir.path(), now).unwrap();
        assert_eq!(status.address, None);
        assert_eq!(status.pending.unwrap().address, "m…@exemple.com");
        assert!(!dir.path().join(EMAIL_FILE).exists());

        service.answer(LinkState::Confirmed);
        let status = g.refresh(dir.path(), now).unwrap();
        assert_eq!(status.address.as_deref(), Some("m…@exemple.com"));
        assert_eq!(status.pending, None);
        assert!(!status.reset_confirmed, "verifying allows no reset");
        // Read back by the next launch.
        assert_eq!(gate(dir.path()).0.address(), Some("marie@exemple.com"));
    }

    #[test]
    fn a_link_dies_after_fifteen_minutes() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut g, service) = gate(dir.path());
        g.send(Purpose::Verify, "a@b.fr", now).unwrap();
        let just_before = now + LINK_LIFETIME - Duration::from_secs(1);
        let expired = |s: EmailStatus| s.pending.unwrap().expired;
        assert!(!expired(g.refresh(dir.path(), just_before).unwrap()));
        assert!(expired(g.refresh(dir.path(), now + LINK_LIFETIME).unwrap()));
        // Too late, even if the service said otherwise afterwards.
        service.answer(LinkState::Confirmed);
        assert!(expired(g.refresh(dir.path(), now + LINK_LIFETIME).unwrap()));
        assert_eq!(g.address(), None);
    }

    #[test]
    fn a_confirmed_reset_lasts_fifteen_minutes_and_is_spent_once() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut g, service) = gate(dir.path());
        g.address = Some("a@b.fr".into());
        assert!(matches!(
            g.check_reset(now),
            Err(SessionError::EmailLinkRequired)
        ));
        g.send(Purpose::Reset, "a@b.fr", now).unwrap();
        g.refresh(dir.path(), now).unwrap();
        assert!(g.check_reset(now).is_err(), "sending is not confirming");
        service.answer(LinkState::Confirmed);
        assert!(g.refresh(dir.path(), now).unwrap().reset_confirmed);
        g.check_reset(now).unwrap();
        assert!(g.check_reset(now + LINK_LIFETIME).is_err());
        g.end_reset();
        assert!(g.check_reset(now).is_err());
    }

    #[test]
    fn emails_are_spaced_out_and_a_failure_costs_nothing() {
        let dir = tempfile::tempdir().unwrap();
        let now = Instant::now();
        let (mut g, service) = gate(dir.path());
        service.0.lock().unwrap().down = true;
        assert!(matches!(
            g.send(Purpose::Verify, "a@b.fr", now),
            Err(SessionError::EmailUnavailable)
        ));
        assert_eq!(g.refresh(dir.path(), now).unwrap().pending, None);
        service.0.lock().unwrap().down = false;
        g.send(Purpose::Verify, "a@b.fr", now).unwrap();
        assert!(matches!(
            g.send(Purpose::Verify, "a@b.fr", now),
            Err(SessionError::TooManyAttempts {
                retry_after_ms: 30_000
            })
        ));
        g.send(Purpose::Verify, "a@b.fr", now + RESEND_DELAY)
            .unwrap();
        let sent = &service.0.lock().unwrap().sent;
        assert_eq!(sent.len(), 2);
        assert_ne!(sent[0].2, sent[1].2, "a new secret each time");
    }

    #[test]
    fn without_a_service_nothing_is_offered_nor_required() {
        let dir = tempfile::tempdir().unwrap();
        save(dir.path(), "a@b.fr").unwrap();
        let mut g = EmailGate::load(dir.path());
        let now = Instant::now();
        let status = g.refresh(dir.path(), now).unwrap();
        assert!(!status.available);
        assert_eq!(status.address, None);
        g.check_reset(now).unwrap();
        assert!(matches!(
            g.send(Purpose::Verify, "a@b.fr", now),
            Err(SessionError::EmailUnavailable)
        ));
    }

    #[test]
    fn a_damaged_file_is_no_address() {
        let dir = tempfile::tempdir().unwrap();
        for text in [
            "",
            "{",
            r#"{"address":3}"#,
            r#"{"address":"pas une adresse"}"#,
        ] {
            fs::write(dir.path().join(EMAIL_FILE), text).unwrap();
            assert_eq!(gate(dir.path()).0.address(), None, "{text}");
        }
    }
}
