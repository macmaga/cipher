//! Fake email service of the test mode: plays the server and the mailbox, in memory, without any
//! network. The app talks to it through the same [`LinkService`] as the real one will use.

use crate::dto::SessionError;
use crate::email::{
    Fingerprint, LINK_LIFETIME, LinkService, LinkState, Purpose, SecretBytes, fingerprint,
    random_secret,
};
use serde::Serialize;
use std::fmt::Write;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;

/// Same sender for everyone. `.test` can never be a real domain.
const FROM: &str = "Cipher <no-reply@cipher.test>";
const LINK_PREFIX: &str = "https://cipher.test/lien/";

/// An email as its reader sees it.
#[derive(Serialize, Clone, PartialEq, Eq, Debug)]
pub struct Mail {
    pub from: &'static str,
    pub to: String,
    pub subject: &'static str,
    pub body: String,
    pub link: String,
}

/// What the page behind a link says.
#[derive(Serialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum PageState {
    Valid,
    Confirmed,
    Used,
    Expired,
    Unknown,
}

/// One template per purpose: only the recipient and the link change.
fn write_mail(to: &str, purpose: Purpose, link: &str) -> Mail {
    let (subject, request, ignore) = match purpose {
        Purpose::Verify => (
            "Confirmez votre adresse email",
            "Ouvrez ce lien pour confirmer votre adresse dans Cipher :",
            "Si vous n'avez rien demandé, ignorez cet email.",
        ),
        Purpose::Reset => (
            "Réinitialiser votre mot de passe maître",
            "Ouvrez ce lien pour continuer la réinitialisation dans Cipher :",
            "Votre clé de récupération vous sera aussi demandée, dans Cipher uniquement. \
             Si vous n'avez rien demandé, ignorez cet email : votre coffre reste fermé.",
        ),
    };
    Mail {
        from: FROM,
        to: to.to_string(),
        subject,
        body: format!(
            "Bonjour,\n\n{request}\n{link}\n\n\
             Il marche une seule fois, pendant 15 minutes.\n{ignore}"
        ),
        link: link.to_string(),
    }
}

/// What a server would store: fingerprints and a date. No address, no usable link.
struct Request {
    link: Fingerprint,
    app: Fingerprint,
    sent: Instant,
    confirmed: bool,
    dead: bool,
}

impl Request {
    fn expired(&self, now: Instant) -> bool {
        self.dead || now.saturating_duration_since(self.sent) >= LINK_LIFETIME
    }
}

#[derive(Default)]
struct Server {
    requests: Vec<Request>,
    mailbox: Vec<Mail>,
    down: bool,
}

#[derive(Clone, Default)]
pub struct FakeMail(Arc<Mutex<Server>>);

impl FakeMail {
    fn server(&self) -> MutexGuard<'_, Server> {
        self.0.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Newest first.
    pub fn mailbox(&self) -> Vec<Mail> {
        self.server().mailbox.iter().rev().cloned().collect()
    }

    pub fn set_down(&self, down: bool) {
        self.server().down = down;
    }

    /// Makes every link sent so far too old.
    pub fn expire_links(&self) {
        self.server()
            .requests
            .iter_mut()
            .for_each(|r| r.dead = true);
    }

    /// Opens the page of a link. Only its button (`confirm`) uses the link up: a mail scanner that
    /// visits it must not.
    pub fn open(&self, link: &str, confirm: bool, now: Instant) -> PageState {
        let Some(token) = link.trim().strip_prefix(LINK_PREFIX) else {
            return PageState::Unknown;
        };
        let wanted = fingerprint(token.as_bytes());
        let mut server = self.server();
        let Some(request) = server.requests.iter_mut().find(|r| r.link == wanted) else {
            return PageState::Unknown;
        };
        if request.confirmed {
            PageState::Used
        } else if request.expired(now) {
            PageState::Expired
        } else if confirm {
            request.confirmed = true;
            PageState::Confirmed
        } else {
            PageState::Valid
        }
    }
}

impl LinkService for FakeMail {
    fn send(
        &mut self,
        to: &str,
        purpose: Purpose,
        app: Fingerprint,
        now: Instant,
    ) -> Result<(), SessionError> {
        let secret = random_secret()?;
        let token = secret.iter().fold(String::new(), |mut hex, b| {
            let _ = write!(hex, "{b:02x}");
            hex
        });
        let mut server = self.server();
        if server.down {
            return Err(SessionError::EmailUnavailable);
        }
        // A new request replaces the earlier ones.
        server.requests.iter_mut().for_each(|r| r.dead = true);
        server.requests.push(Request {
            link: fingerprint(token.as_bytes()),
            app,
            sent: now,
            confirmed: false,
            dead: false,
        });
        server
            .mailbox
            .push(write_mail(to, purpose, &format!("{LINK_PREFIX}{token}")));
        Ok(())
    }

    fn state(&mut self, app_secret: &SecretBytes, now: Instant) -> LinkState {
        let wanted = fingerprint(app_secret.as_slice());
        match self.server().requests.iter().find(|r| r.app == wanted) {
            Some(r) if r.confirmed => LinkState::Confirmed,
            Some(r) if !r.expired(now) => LinkState::Waiting,
            _ => LinkState::Expired,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::Duration;

    fn sent(purpose: Purpose, now: Instant) -> (FakeMail, SecretBytes, String) {
        let mut mail = FakeMail::default();
        let secret = random_secret().unwrap();
        mail.send("a@b.test", purpose, fingerprint(secret.as_slice()), now)
            .unwrap();
        let link = mail.mailbox()[0].link.clone();
        (mail, secret, link)
    }

    #[test]
    fn a_link_works_once_and_only_from_its_button() {
        let now = Instant::now();
        let (mut mail, secret, link) = sent(Purpose::Reset, now);
        assert_eq!(mail.open(&link, false, now), PageState::Valid);
        assert_eq!(mail.open(&link, false, now), PageState::Valid);
        assert_eq!(mail.state(&secret, now), LinkState::Waiting);
        assert_eq!(mail.open(&link, true, now), PageState::Confirmed);
        assert_eq!(mail.state(&secret, now), LinkState::Confirmed);
        assert_eq!(mail.open(&link, true, now), PageState::Used);
        // Nobody else can ask.
        let other = random_secret().unwrap();
        assert_eq!(mail.state(&other, now), LinkState::Expired);
    }

    #[test]
    fn a_link_expires_or_is_replaced() {
        let now = Instant::now();
        let (mut mail, secret, link) = sent(Purpose::Reset, now);
        let last = now + LINK_LIFETIME - Duration::from_secs(1);
        assert_eq!(mail.open(&link, false, last), PageState::Valid);
        let late = now + LINK_LIFETIME;
        assert_eq!(mail.open(&link, true, late), PageState::Expired);
        assert_eq!(mail.state(&secret, late), LinkState::Expired);
        mail.send("a@b.test", Purpose::Reset, [1; 32], now).unwrap();
        assert_eq!(mail.open(&link, true, now), PageState::Expired);
        assert_eq!(mail.mailbox().len(), 2);
        for unknown in ["", "https://cipher.test/lien/00", "https://ailleurs.test/x"] {
            assert_eq!(mail.open(unknown, true, now), PageState::Unknown);
        }
    }

    #[test]
    fn everyone_gets_the_same_email() {
        for purpose in [Purpose::Verify, Purpose::Reset] {
            let one = write_mail("marie@b.test", purpose, "LIEN-1");
            let two = write_mail("paul@c.test", purpose, "LIEN-2");
            assert_eq!((one.from, one.subject), (two.from, two.subject));
            assert_eq!(one.body.replace("LIEN-1", "LIEN-2"), two.body);
            assert!(!one.body.contains("marie"));
        }
    }

    #[test]
    fn a_server_that_is_down_sends_nothing() {
        let mut mail = FakeMail::default();
        mail.set_down(true);
        let result = mail.send("a@b.test", Purpose::Verify, [0; 32], Instant::now());
        assert!(matches!(result, Err(SessionError::EmailUnavailable)));
        assert!(mail.mailbox().is_empty());
    }
}
