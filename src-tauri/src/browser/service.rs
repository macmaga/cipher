//! Answers the extension. The only place where a password leaves for a browser.

use super::links::{LinkOutcome, Links};
use super::protocol::{Refusal, Request, Response, State};
use super::site::Origin;
use crate::commands::acquire;
use crate::dto::SessionError;
use crate::session::{Fill, Session};
use serde::Serialize;
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::time::Instant;
use uuid::Uuid;

/// Tells the user that a browser waits for an answer in Cipher.
pub trait Notifier: Send + Sync {
    fn browser_request(&self);
}

/// A question for the user, shown in Cipher.
#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
pub enum BrowserRequest {
    /// "Link this browser?" The extension shows the same code.
    Link {
        key: String,
        name: String,
        code: String,
    },
    /// "Use this account on that address from now on?"
    Site {
        key: String,
        title: String,
        from: String,
        to: String,
    },
}

pub struct Service {
    session: Arc<Mutex<Session>>,
    links: Mutex<Links>,
    notifier: Box<dyn Notifier>,
}

impl Service {
    pub fn new(session: Arc<Mutex<Session>>, links: Links, notifier: Box<dyn Notifier>) -> Self {
        Self {
            session,
            links: Mutex::new(links),
            notifier,
        }
    }

    /// `conn` tells the connections apart: a token only goes to the one that asked for it.
    pub fn handle(&self, conn: Uuid, request: Request, now: Instant) -> Response {
        match request {
            Request::Hello { token } => {
                if token.and_then(|t| self.links().check(&t)).is_none() {
                    return state(State::Unlinked);
                }
                self.ask(|s| {
                    Ok(state(if s.is_unlocked() {
                        State::Ready
                    } else {
                        State::Locked
                    }))
                })
            }
            Request::Link { browser } => {
                let code = self.links().begin(conn, &browser, now);
                let Some(code) = code else { return REFUSED };
                self.notifier.browser_request();
                Response::LinkCode { code }
            }
            Request::LinkStatus => match self.links().poll(conn, now) {
                LinkOutcome::Waiting => Response::LinkWaiting,
                LinkOutcome::Linked(token) => Response::Linked { token },
                LinkOutcome::Refused => Response::LinkRefused,
            },
            Request::Accounts { token, page } => {
                if self.links().check(&token).is_none() {
                    return state(State::Unlinked);
                }
                let Some(page) = Origin::parse(&page) else {
                    return REFUSED;
                };
                self.ask(|s| {
                    s.accounts_for(&page)
                        .map(|accounts| Response::Accounts { accounts })
                })
            }
            Request::Fill { token, page, id } => {
                {
                    let mut links = self.links();
                    let Some(browser) = links.check(&token) else {
                        return state(State::Unlinked);
                    };
                    if !links.allow_fill(browser, now) {
                        return Response::Error {
                            code: Refusal::TooMany,
                        };
                    }
                }
                let Some(page) = Origin::parse(&page) else {
                    return REFUSED;
                };
                let answer = self.ask(|s| {
                    Ok(match s.credentials_for(id, &page, now)? {
                        Fill::Credentials { username, password } => {
                            Response::Credentials { username, password }
                        }
                        Fill::NeedsConfirmation => Response::ConfirmInCipher,
                    })
                });
                if answer == Response::ConfirmInCipher {
                    self.notifier.browser_request();
                }
                answer
            }
        }
    }

    #[cfg(test)]
    pub fn session(&self) -> &Mutex<Session> {
        &self.session
    }

    pub fn closed(&self, conn: Uuid) {
        self.links().closed(conn);
    }

    /// What Cipher must ask the user now. Nothing while the vault is locked.
    pub fn request(&self, session: &Session, now: Instant) -> Option<BrowserRequest> {
        if !session.is_unlocked() {
            return None;
        }
        if let Some(link) = self.links().pending(now) {
            return Some(BrowserRequest::Link {
                key: link.code.clone(),
                name: link.name,
                code: link.code,
            });
        }
        session.pending_site(now).map(|ask| BrowserRequest::Site {
            key: ask.key.to_string(),
            title: ask.title.clone(),
            from: ask.from.clone(),
            to: ask.to(),
        })
    }

    /// The user's answer to the request `key`; another one shown since then is left alone.
    pub fn answer(
        &self,
        session: &mut Session,
        key: &str,
        accept: bool,
        now: Instant,
        wall_ms: i64,
    ) -> Result<(), SessionError> {
        if !session.is_unlocked() {
            return Err(SessionError::Locked);
        }
        let mut links = self.links();
        if links.pending(now).is_some_and(|link| link.code == key) {
            return links.answer(accept, now, wall_ms);
        }
        drop(links);
        let shown = session.pending_site(now).map(|ask| ask.key.to_string());
        if shown.as_deref() != Some(key) {
            return Err(SessionError::NotFound);
        }
        session.answer_site_change(accept, now, wall_ms)
    }

    /// The linked browsers. `handle` never holds them and the session together.
    pub fn links(&self) -> MutexGuard<'_, Links> {
        self.links.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// A locked vault says so whatever was asked; any other failure is the same refusal.
    fn ask(&self, work: impl FnOnce(&mut Session) -> Result<Response, SessionError>) -> Response {
        match acquire(&self.session).and_then(|mut session| work(&mut session)) {
            Ok(answer) => answer,
            Err(SessionError::Locked) => state(State::Locked),
            Err(_) => REFUSED,
        }
    }
}

const REFUSED: Response = Response::Error {
    code: Refusal::Refused,
};

const fn state(state: State) -> Response {
    Response::State { state }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::browser::protocol::MAX_MESSAGE;
    use crate::crypto::KdfParams;
    use crate::dto::{EntryFieldsInput, EntryInput};
    use crate::vault::{Entry, EntryKind, SecretText, VaultData};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::Duration;
    use tempfile::TempDir;

    const CONN: Uuid = Uuid::from_u128(1);
    const TIMEOUT: Duration = Duration::from_secs(300);

    struct Count(Arc<AtomicUsize>);
    impl Notifier for Count {
        fn browser_request(&self) {
            self.0.fetch_add(1, Ordering::SeqCst);
        }
    }

    struct Bench {
        _dir: TempDir,
        service: Service,
        token: String,
        now: Instant,
        asked: Arc<AtomicUsize>,
    }

    fn entry(title: &str, url: &str) -> EntryInput {
        EntryInput {
            title: title.into(),
            favorite: false,
            tags: vec![],
            folder: None,
            fields: EntryFieldsInput::Login {
                url: url.into(),
                username: format!("{title}-user"),
                password: Some(SecretText::new(format!("{title}-pass"))),
                notes: SecretText::new("private note"),
            },
        }
    }

    /// An open test vault with one linked browser.
    fn bench() -> Bench {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut session = Session::new(
            dir.path().into(),
            TIMEOUT,
            KdfParams::insecure_for_tests,
            now,
        );
        session
            .create(&SecretText::new("correct horse"), now)
            .unwrap();
        let mut links = Links::load(dir.path());
        links.begin(CONN, "Chrome", now).unwrap();
        links.answer(true, now, 1).unwrap();
        let LinkOutcome::Linked(token) = links.poll(CONN, now) else {
            panic!()
        };
        let asked = Arc::new(AtomicUsize::new(0));
        let notifier = Box::new(Count(Arc::clone(&asked)));
        Bench {
            _dir: dir,
            service: Service::new(Arc::new(Mutex::new(session)), links, notifier),
            token: token.expose().into(),
            now,
            asked,
        }
    }

    impl Bench {
        fn session(&self) -> MutexGuard<'_, Session> {
            self.service.session.lock().unwrap()
        }
        fn add(&self, title: &str, url: &str) -> Uuid {
            self.session()
                .create_entry(entry(title, url), 1)
                .unwrap()
                .summary
                .id
        }
        fn accounts_at(&self, page: &str, now: Instant) -> Response {
            let token = SecretText::new(&*self.token);
            self.service.handle(
                CONN,
                Request::Accounts {
                    token,
                    page: page.into(),
                },
                now,
            )
        }
        fn titles(&self, page: &str) -> Vec<(String, bool)> {
            match self.accounts_at(page, self.now) {
                Response::Accounts { accounts } => {
                    accounts.into_iter().map(|a| (a.title, a.exact)).collect()
                }
                other => panic!("{other:?}"),
            }
        }
        fn fill_at(&self, id: Uuid, page: &str, now: Instant) -> Response {
            let token = SecretText::new(&*self.token);
            self.service.handle(
                CONN,
                Request::Fill {
                    token,
                    page: page.into(),
                    id,
                },
                now,
            )
        }
        fn fill(&self, id: Uuid, page: &str) -> Response {
            self.fill_at(id, page, self.now)
        }
    }

    #[test]
    fn accounts_lists_exact_first_then_same_site() {
        let b = bench();
        b.add("B", "google.com");
        b.add("A", "https://mail.google.com");
        b.add("C", "https://accounts.google.com/x");
        b.add("D", "https://example.com");
        assert_eq!(
            b.titles("https://accounts.google.com"),
            [("C".into(), true), ("A".into(), false), ("B".into(), false)]
        );
        assert!(b.titles("https://other.test").is_empty());
        assert_eq!(b.accounts_at("about:blank", b.now), REFUSED);
    }

    #[test]
    fn trash_and_notes_are_never_listed() {
        let b = bench();
        let id = b.add("A", "a.test");
        b.session().trash_entry(id, 2).unwrap();
        let mut note = entry("N", "a.test");
        note.fields = EntryFieldsInput::SecureNote {
            text: SecretText::new("a.test"),
        };
        b.session().create_entry(note, 1).unwrap();
        assert!(b.titles("https://a.test").is_empty());
        assert_eq!(b.fill(id, "https://a.test"), REFUSED);
    }

    #[test]
    fn accounts_never_contains_a_password() {
        let b = bench();
        b.add("A", "a.test");
        let json = serde_json::to_string(&b.accounts_at("https://a.test", b.now)).unwrap();
        assert!(json.contains("A-user") && !json.contains("A-pass") && !json.contains("private"));
    }

    #[test]
    fn many_long_accounts_stay_under_the_limit() {
        let b = bench();
        let long = "\u{1}".repeat(5_000);
        let mut data = VaultData::default();
        for i in 0..40 {
            let kind = EntryKind::Login {
                url: "a.test".into(),
                username: long.clone(),
                password: SecretText::default(),
                notes: SecretText::default(),
                password_history: vec![],
            };
            data.entries.push(Entry::new(format!("{i}{long}"), kind, 1));
        }
        b.session().replace_entries(data).unwrap();
        let answer = b.accounts_at("https://a.test", b.now);
        assert!(serde_json::to_vec(&answer).unwrap().len() < MAX_MESSAGE);
        assert_eq!(b.titles("https://a.test").len(), 30);
    }

    #[test]
    fn fill_gives_one_account() {
        let b = bench();
        let id = b.add("A", "a.test");
        assert_eq!(
            b.fill(id, "https://a.test/login"),
            Response::Credentials {
                username: "A-user".into(),
                password: SecretText::new("A-pass")
            }
        );
    }

    #[test]
    fn fill_checks_the_site_again() {
        let b = bench();
        let id = b.add("A", "a.test");
        for page in [
            "https://b.test",
            "http://a.test",
            "https://a.test.evil.test",
            "x",
        ] {
            assert_eq!(b.fill(id, page), REFUSED, "{page}");
        }
        assert_eq!(b.fill(Uuid::from_u128(9), "https://a.test"), REFUSED);
        assert_eq!(b.asked.load(Ordering::SeqCst), 0);
    }

    #[test]
    fn same_site_fill_asks_in_cipher_and_sends_nothing() {
        let b = bench();
        let id = b.add("A", "google.com");
        assert_eq!(
            b.fill(id, "https://accounts.google.com/x"),
            Response::ConfirmInCipher
        );
        assert_eq!(b.asked.load(Ordering::SeqCst), 1);
        let s = b.session();
        let ask = s.pending_site(b.now).unwrap();
        assert_eq!(
            (ask.title.as_str(), ask.from.as_str(), ask.to().as_str()),
            ("A", "google.com", "https://accounts.google.com")
        );
        assert!(s.pending_site(b.now + Duration::from_secs(120)).is_none());
    }

    #[test]
    fn confirmed_site_replaces_only_the_address() {
        let b = bench();
        let id = b.add("A", "google.com");
        let page = "https://accounts.google.com";
        let before = b.session().get_entry(id).unwrap();
        b.fill(id, page);
        b.session().answer_site_change(false, b.now, 9).unwrap();
        assert_eq!(b.session().get_entry(id).unwrap(), before);
        assert!(b.session().answer_site_change(true, b.now, 9).is_err());
        b.fill(id, page);
        b.session().answer_site_change(true, b.now, 9).unwrap();
        let mut after = b.session().get_entry(id).unwrap();
        assert_eq!(after.summary.url.as_deref(), Some(page));
        assert_eq!(after.summary.updated_at, 9);
        after.summary.url = before.summary.url.clone();
        after.summary.updated_at = before.summary.updated_at;
        assert_eq!(after, before);
        assert!(matches!(b.fill(id, page), Response::Credentials { .. }));
    }

    #[test]
    fn lock_forgets_the_pending_site_change() {
        let b = bench();
        let id = b.add("A", "google.com");
        b.fill(id, "https://accounts.google.com");
        let mut s = b.session();
        s.lock();
        assert!(s.pending_site(b.now).is_none());
        assert!(matches!(
            s.answer_site_change(true, b.now, 9),
            Err(SessionError::NotFound)
        ));
    }

    #[test]
    fn fill_after_lock_returns_locked() {
        let b = bench();
        let id = b.add("A", "a.test");
        assert_eq!(b.titles("https://a.test").len(), 1);
        b.session().lock();
        assert_eq!(b.fill(id, "https://a.test"), state(State::Locked));
    }

    #[test]
    fn locked_answer_is_the_same_with_and_without_accounts() {
        let b = bench();
        b.add("A", "a.test");
        b.session().lock();
        for page in ["https://a.test", "https://b.test"] {
            assert_eq!(b.accounts_at(page, b.now), state(State::Locked));
        }
    }

    #[test]
    fn unlinked_token_gets_unlinked_even_when_unlocked() {
        let mut b = bench();
        let id = b.add("A", "a.test");
        b.token = "0".repeat(64);
        assert_eq!(
            b.accounts_at("https://a.test", b.now),
            state(State::Unlinked)
        );
        assert_eq!(b.fill(id, "https://a.test"), state(State::Unlinked));
    }

    #[test]
    fn hello_tells_the_state() {
        let b = bench();
        let hello = |token: Option<&str>| {
            let token = token.map(SecretText::new);
            b.service.handle(CONN, Request::Hello { token }, b.now)
        };
        assert_eq!(hello(None), state(State::Unlinked));
        assert_eq!(hello(Some("x")), state(State::Unlinked));
        assert_eq!(hello(Some(&b.token)), state(State::Ready));
        b.session().lock();
        assert_eq!(hello(Some(&b.token)), state(State::Locked));
        assert_eq!(hello(None), state(State::Unlinked));
    }

    #[test]
    fn listing_does_not_postpone_auto_lock_but_filling_does() {
        let b = bench();
        let id = b.add("A", "a.test");
        let later = b.now + TIMEOUT - Duration::from_secs(1);
        let end = b.now + TIMEOUT;
        b.accounts_at("https://a.test", later);
        assert!(b.session().should_auto_lock(end));
        b.fill_at(id, "https://b.test", later);
        assert!(b.session().should_auto_lock(end));
        b.fill_at(id, "https://a.test", later);
        assert!(!b.session().should_auto_lock(end));
    }

    #[test]
    fn eleventh_fill_is_too_many() {
        let b = bench();
        let id = b.add("A", "a.test");
        for _ in 0..10 {
            assert!(matches!(
                b.fill(id, "https://a.test"),
                Response::Credentials { .. }
            ));
        }
        assert_eq!(
            b.fill(id, "https://a.test"),
            Response::Error {
                code: Refusal::TooMany
            }
        );
    }

    #[test]
    fn link_can_only_be_accepted_when_unlocked() {
        let b = bench();
        let link = Request::Link {
            browser: "Edge".into(),
        };
        let Response::LinkCode { code } = b.service.handle(CONN, link, b.now) else {
            panic!()
        };
        let mut s = b.session();
        s.lock();
        assert_eq!(b.service.request(&s, b.now), None);
        assert!(matches!(
            b.service.answer(&mut s, &code, true, b.now, 2),
            Err(SessionError::Locked)
        ));
        s.unlock(&SecretText::new("correct horse"), b.now).unwrap();
        let expected = BrowserRequest::Link {
            key: code.clone(),
            name: "Edge".into(),
            code: code.clone(),
        };
        assert_eq!(b.service.request(&s, b.now), Some(expected));
        b.service.answer(&mut s, &code, true, b.now, 2).unwrap();
        assert_eq!(b.service.request(&s, b.now), None);
        assert_eq!(b.service.links().list().len(), 2);
    }

    #[test]
    fn answer_only_counts_for_the_question_shown() {
        let b = bench();
        let id = b.add("A", "google.com");
        b.fill(id, "https://accounts.google.com");
        let mut s = b.session();
        let Some(BrowserRequest::Site { key: old, .. }) = b.service.request(&s, b.now) else {
            panic!()
        };
        drop(s);
        b.fill(id, "https://mail.google.com");
        s = b.session();
        assert!(b.service.answer(&mut s, &old, true, b.now, 9).is_err());
        let Some(BrowserRequest::Site { key, to, .. }) = b.service.request(&s, b.now) else {
            panic!()
        };
        assert_eq!(to, "https://mail.google.com");
        b.service.answer(&mut s, &key, true, b.now, 9).unwrap();
        let url = s.get_entry(id).unwrap().summary.url;
        assert_eq!(url.as_deref(), Some("https://mail.google.com"));
    }

    #[test]
    fn linking_asks_in_cipher_then_gives_the_token() {
        let b = bench();
        let ask = |conn, request| b.service.handle(conn, request, b.now);
        let other = Uuid::from_u128(2);
        let Response::LinkCode { code } = ask(
            other,
            Request::Link {
                browser: "Edge".into(),
            },
        ) else {
            panic!()
        };
        assert_eq!(b.asked.load(Ordering::SeqCst), 1);
        assert_eq!(
            ask(
                CONN,
                Request::Link {
                    browser: "X".into()
                }
            ),
            REFUSED
        );
        assert_eq!(ask(other, Request::LinkStatus), Response::LinkWaiting);
        let mut links = b.service.links.lock().unwrap();
        assert_eq!(links.pending(b.now).unwrap().code, code);
        links.answer(true, b.now, 2).unwrap();
        drop(links);
        assert_eq!(ask(CONN, Request::LinkStatus), Response::LinkRefused);
        assert!(matches!(
            ask(other, Request::LinkStatus),
            Response::Linked { .. }
        ));
    }
}
