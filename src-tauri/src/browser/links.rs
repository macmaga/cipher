//! The browsers linked to Cipher. Each one has a random token, given once; only its fingerprint
//! is kept here. A link starts with a code that both sides show, and is accepted in Cipher.

use crate::dto::SessionError;
use crate::storage;
use crate::vault::SecretText;
use rand::TryRng;
use rand::rngs::SysRng;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::{HashMap, VecDeque};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};
use subtle::ConstantTimeEq;
use uuid::Uuid;
use zeroize::Zeroizing;

/// A code is shown for this long.
pub const LINK_LIFETIME: Duration = Duration::from_secs(120);
/// A stolen token must not empty the vault at once.
pub const FILLS_PER_MINUTE: usize = 10;

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LinkedBrowser {
    pub id: Uuid,
    pub name: String,
    pub linked_at: i64,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct PendingLink {
    pub name: String,
    pub code: String,
}

#[derive(Debug, PartialEq)]
pub enum LinkOutcome {
    Waiting,
    Linked(SecretText),
    Refused,
}

#[derive(Clone, Serialize, Deserialize)]
struct Saved {
    id: Uuid,
    name: String,
    linked_at: i64,
    /// SHA-256 of the token.
    token_hash: [u8; 32],
}

struct Pending {
    conn: Uuid,
    name: String,
    code: String,
    since: Instant,
    answer: Option<Answer>,
}

enum Answer {
    Accepted { id: Uuid, token: SecretText },
    Refused,
}

pub struct Links {
    dir: PathBuf,
    saved: Vec<Saved>,
    pending: Option<Pending>,
    fills: HashMap<Uuid, VecDeque<Instant>>,
}

impl Links {
    /// A missing or damaged file means that no browser is linked.
    pub fn load(dir: &Path) -> Self {
        let saved = std::fs::read(dir.join(storage::BROWSERS_FILE))
            .ok()
            .and_then(|bytes| serde_json::from_slice(&bytes).ok())
            .unwrap_or_default();
        Self {
            dir: dir.into(),
            saved,
            pending: None,
            fills: HashMap::new(),
        }
    }

    pub fn list(&self) -> Vec<LinkedBrowser> {
        self.saved
            .iter()
            .map(|b| LinkedBrowser {
                id: b.id,
                name: b.name.clone(),
                linked_at: b.linked_at,
            })
            .collect()
    }

    /// Starts a link asked on connection `conn`: the code to show, or `None` while another one waits.
    pub fn begin(&mut self, conn: Uuid, name: &str, now: Instant) -> Option<String> {
        if self.pending.as_ref().is_some_and(|p| p.live(now)) {
            return None;
        }
        self.drop_pending();
        let code = random_code()?;
        self.pending = Some(Pending {
            conn,
            name: clean_name(name),
            code: code.clone(),
            since: now,
            answer: None,
        });
        Some(code)
    }

    /// The link waiting for an answer in Cipher.
    pub fn pending(&self, now: Instant) -> Option<PendingLink> {
        self.pending
            .as_ref()
            .filter(|p| p.live(now) && p.answer.is_none())
            .map(|p| PendingLink {
                name: p.name.clone(),
                code: p.code.clone(),
            })
    }

    pub fn answer(&mut self, accept: bool, now: Instant, wall_ms: i64) -> Result<(), SessionError> {
        let Self {
            pending,
            saved,
            dir,
            ..
        } = self;
        let waiting = pending
            .as_mut()
            .filter(|p| p.live(now) && p.answer.is_none())
            .ok_or(SessionError::NotFound)?;
        if !accept {
            waiting.answer = Some(Answer::Refused);
            return Ok(());
        }
        let mut secret = Zeroizing::new([0u8; 32]);
        SysRng
            .try_fill_bytes(&mut secret[..])
            .map_err(|_| SessionError::SaveFailed)?;
        let id = Uuid::new_v4();
        let mut next = saved.clone();
        next.push(Saved {
            id,
            name: waiting.name.clone(),
            linked_at: wall_ms,
            token_hash: Sha256::digest(&secret[..]).into(),
        });
        save(dir, &next)?;
        *saved = next;
        waiting.answer = Some(Answer::Accepted {
            id,
            token: to_hex(&secret),
        });
        Ok(())
    }

    /// Only the connection that asked learns the outcome, and gets the token, once.
    pub fn poll(&mut self, conn: Uuid, now: Instant) -> LinkOutcome {
        match &self.pending {
            Some(p) if p.conn == conn && p.live(now) => {
                if p.answer.is_none() {
                    return LinkOutcome::Waiting;
                }
            }
            _ => return LinkOutcome::Refused,
        }
        match self.pending.take().and_then(|p| p.answer) {
            Some(Answer::Accepted { token, .. }) => LinkOutcome::Linked(token),
            _ => LinkOutcome::Refused,
        }
    }

    /// The connection closed: what it was waiting for is forgotten.
    pub fn closed(&mut self, conn: Uuid) {
        if self.pending.as_ref().is_some_and(|p| p.conn == conn) {
            self.drop_pending();
        }
    }

    pub fn check(&self, token: &SecretText) -> Option<Uuid> {
        let hash: [u8; 32] = Sha256::digest(&from_hex(token.expose())?[..]).into();
        self.saved
            .iter()
            .find(|b| bool::from(b.token_hash.ct_eq(&hash)))
            .map(|b| b.id)
    }

    pub fn unlink(&mut self, id: Uuid) -> Result<(), SessionError> {
        let mut next = self.saved.clone();
        next.retain(|b| b.id != id);
        if next.len() == self.saved.len() {
            return Err(SessionError::NotFound);
        }
        save(&self.dir, &next)?;
        self.saved = next;
        self.fills.remove(&id);
        Ok(())
    }

    /// False once `FILLS_PER_MINUTE` were made in the last minute.
    pub fn allow_fill(&mut self, id: Uuid, now: Instant) -> bool {
        let recent = self.fills.entry(id).or_default();
        let minute = Duration::from_secs(60);
        while recent
            .front()
            .is_some_and(|at| now.saturating_duration_since(*at) >= minute)
        {
            recent.pop_front();
        }
        if recent.len() >= FILLS_PER_MINUTE {
            return false;
        }
        recent.push_back(now);
        true
    }

    /// Forgets the pending link. Accepted but never fetched, its browser is unlinked: nobody has
    /// the token.
    fn drop_pending(&mut self) {
        if let Some(Answer::Accepted { id, .. }) = self.pending.take().and_then(|p| p.answer) {
            let _ = self.unlink(id);
        }
    }
}

impl Pending {
    fn live(&self, now: Instant) -> bool {
        now.saturating_duration_since(self.since) < LINK_LIFETIME
    }
}

fn save(dir: &Path, browsers: &[Saved]) -> Result<(), SessionError> {
    let bytes = serde_json::to_vec(browsers).map_err(|_| SessionError::SaveFailed)?;
    storage::write_file_atomic(&dir.join(storage::BROWSERS_FILE), &bytes)
        .map_err(|_| SessionError::SaveFailed)
}

/// The name comes from the extension: letters, digits and plain signs only, 40 at most.
fn clean_name(raw: &str) -> String {
    let kept: String = raw
        .chars()
        .filter(|c| c.is_alphanumeric() || " .-_()".contains(*c))
        .collect();
    let name: String = kept.trim().chars().take(40).collect();
    if name.is_empty() {
        "Navigateur".into()
    } else {
        name
    }
}

/// Six digits, each code as likely as the others.
fn random_code() -> Option<String> {
    const FAIR: u32 = u32::MAX - u32::MAX % 1_000_000;
    loop {
        let n = SysRng.try_next_u32().ok()?;
        if n < FAIR {
            return Some(format!("{:06}", n % 1_000_000));
        }
    }
}

fn to_hex(bytes: &[u8; 32]) -> SecretText {
    const DIGITS: &[u8; 16] = b"0123456789abcdef";
    let mut text = String::with_capacity(64);
    for b in bytes {
        text.push(DIGITS[usize::from(b >> 4)] as char);
        text.push(DIGITS[usize::from(b & 15)] as char);
    }
    SecretText::new(text)
}

fn from_hex(text: &str) -> Option<Zeroizing<[u8; 32]>> {
    let text = text.as_bytes();
    if text.len() != 64 {
        return None;
    }
    let digit = |c: u8| (c as char).to_digit(16).map(|d| d as u8);
    let mut out = Zeroizing::new([0u8; 32]);
    for (byte, [high, low]) in out.iter_mut().zip(text.as_chunks().0) {
        *byte = digit(*high)? << 4 | digit(*low)?;
    }
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::TempDir;

    const CONN: Uuid = Uuid::from_u128(1);
    const OTHER: Uuid = Uuid::from_u128(2);

    fn linked(links: &mut Links, now: Instant) -> SecretText {
        links.begin(CONN, "Chrome", now).unwrap();
        links.answer(true, now, 5).unwrap();
        match links.poll(CONN, now) {
            LinkOutcome::Linked(token) => token,
            other => panic!("{other:?}"),
        }
    }

    #[test]
    fn token_is_given_once_and_only_its_hash_is_stored() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        let code = links.begin(CONN, "Chrome", now).unwrap();
        assert!(code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit()));
        assert_eq!(
            links.pending(now),
            Some(PendingLink {
                name: "Chrome".into(),
                code
            })
        );
        assert_eq!(links.poll(CONN, now), LinkOutcome::Waiting);
        assert!(links.list().is_empty());
        links.answer(true, now, 5).unwrap();
        assert_eq!(links.pending(now), None);
        let LinkOutcome::Linked(token) = links.poll(CONN, now) else {
            panic!()
        };
        assert_eq!(token.expose().len(), 64);
        assert_eq!(links.poll(CONN, now), LinkOutcome::Refused);
        let file = std::fs::read_to_string(dir.path().join("browsers.json")).unwrap();
        assert!(!file.contains(token.expose()));
        let again = Links::load(dir.path());
        assert_eq!(again.check(&token), Some(again.list()[0].id));
        assert_eq!(
            (again.list()[0].name.as_str(), again.list()[0].linked_at),
            ("Chrome", 5)
        );
    }

    #[test]
    fn another_connection_never_gets_the_token() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        links.begin(CONN, "Chrome", now).unwrap();
        links.answer(true, now, 5).unwrap();
        assert_eq!(links.poll(OTHER, now), LinkOutcome::Refused);
        assert!(matches!(links.poll(CONN, now), LinkOutcome::Linked(_)));
    }

    #[test]
    fn wrong_or_unlinked_token_is_refused() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        let token = linked(&mut links, now);
        for bad in [
            "",
            "00",
            &"0".repeat(64),
            &"é".repeat(32),
            &format!("{}0", token.expose()),
        ] {
            assert_eq!(links.check(&SecretText::new(bad)), None);
        }
        let id = links.check(&token).unwrap();
        links.unlink(id).unwrap();
        assert_eq!(links.check(&token), None);
        assert_eq!(Links::load(dir.path()).check(&token), None);
        assert!(matches!(links.unlink(id), Err(SessionError::NotFound)));
    }

    #[test]
    fn refused_link_leaves_nothing() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        links.begin(CONN, "Chrome", now).unwrap();
        links.answer(false, now, 5).unwrap();
        assert_eq!(links.poll(CONN, now), LinkOutcome::Refused);
        assert!(links.list().is_empty());
        assert!(links.answer(true, now, 5).is_err());
        assert!(links.begin(CONN, "Chrome", now).is_some());
    }

    #[test]
    fn code_expires_after_two_minutes() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        links.begin(CONN, "Chrome", now).unwrap();
        let late = now + LINK_LIFETIME;
        assert_eq!(links.pending(late), None);
        assert!(links.answer(true, late, 5).is_err());
        assert_eq!(links.poll(CONN, late), LinkOutcome::Refused);
        assert!(links.begin(OTHER, "Edge", late).is_some());
    }

    #[test]
    fn a_second_request_does_not_replace_the_pending_one() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        let code = links.begin(CONN, "Chrome", now).unwrap();
        assert_eq!(links.begin(OTHER, "Edge", now), None);
        assert_eq!(links.pending(now).unwrap().code, code);
    }

    #[test]
    fn closed_connection_forgets_its_link() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        links.begin(CONN, "Chrome", now).unwrap();
        links.closed(OTHER);
        assert!(links.pending(now).is_some());
        links.closed(CONN);
        assert_eq!(links.pending(now), None);
        // Accepted, but the token was never fetched: no orphan stays linked.
        links.begin(CONN, "Chrome", now).unwrap();
        links.answer(true, now, 5).unwrap();
        links.closed(CONN);
        assert!(links.list().is_empty());
        assert!(Links::load(dir.path()).list().is_empty());
    }

    #[test]
    fn eleventh_fill_in_a_minute_is_refused() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        for s in 0..10 {
            assert!(links.allow_fill(CONN, now + Duration::from_secs(s)));
        }
        assert!(!links.allow_fill(CONN, now + Duration::from_secs(59)));
        assert!(links.allow_fill(OTHER, now));
        assert!(links.allow_fill(CONN, now + Duration::from_secs(60)));
        assert!(!links.allow_fill(CONN, now + Duration::from_secs(60)));
    }

    #[test]
    fn damaged_file_means_no_browser_linked() {
        let dir = TempDir::new().unwrap();
        for text in ["", "{", "[{\"id\":1}]"] {
            std::fs::write(dir.path().join("browsers.json"), text).unwrap();
            assert!(Links::load(dir.path()).list().is_empty());
        }
    }

    #[test]
    fn browser_name_is_bounded_and_cleaned() {
        let dir = TempDir::new().unwrap();
        let now = Instant::now();
        let mut links = Links::load(dir.path());
        links
            .begin(
                CONN,
                &format!(" Ch\u{0}ro\nme\u{202e} {}", "x".repeat(100)),
                now,
            )
            .unwrap();
        let name = links.pending(now).unwrap().name;
        assert!(
            name.starts_with("Chrome x") && name.chars().count() == 40,
            "{name:?}"
        );
        links.closed(CONN);
        links.begin(CONN, " \n ", now).unwrap();
        assert_eq!(links.pending(now).unwrap().name, "Navigateur");
    }
}
