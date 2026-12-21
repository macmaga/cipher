//! Vault data model: entries, secret fields and password history.
//!
//! Secret fields use `SecretText` (zeroized on drop, `Debug` prints `***`).
//! No I/O and no cryptography here: serialisation only.

use serde::{Deserialize, Serialize};
use std::time::{SystemTime, UNIX_EPOCH};
use uuid::Uuid;
use zeroize::Zeroizing;

/// Maximum number of previous passwords kept per login.
pub const PASSWORD_HISTORY_LIMIT: usize = 5;

/// A secret string, wiped from memory on drop and never shown by `Debug`.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(transparent)]
pub struct SecretText(Zeroizing<String>);

impl SecretText {
    pub fn new(s: impl Into<String>) -> Self {
        Self(Zeroizing::new(s.into()))
    }

    pub fn expose(&self) -> &str {
        self.0.as_str()
    }
}

impl std::fmt::Debug for SecretText {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.write_str("***")
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct PasswordHistoryItem {
    pub password: SecretText,
    pub changed_at: i64,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EntryKind {
    Login {
        url: String,
        username: String,
        password: SecretText,
        notes: SecretText,
        #[serde(default)]
        password_history: Vec<PasswordHistoryItem>,
    },
    SecureNote {
        text: SecretText,
    },
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Entry {
    pub id: Uuid,
    pub title: String,
    #[serde(default)]
    pub favorite: bool,
    #[serde(default)]
    pub tags: Vec<String>,
    #[serde(default)]
    pub folder: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    #[serde(default)]
    pub deleted_at: Option<i64>,
    pub kind: EntryKind,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct VaultData {
    #[serde(default)]
    pub entries: Vec<Entry>,
}

impl Entry {
    pub fn new(title: impl Into<String>, kind: EntryKind, now: i64) -> Self {
        Self {
            id: Uuid::new_v4(),
            title: title.into(),
            favorite: false,
            tags: Vec::new(),
            folder: None,
            created_at: now,
            updated_at: now,
            deleted_at: None,
            kind,
        }
    }

    /// Replaces the password of a login, pushing the old one at the head of the history.
    /// Returns `false` (and changes nothing) when the entry is not a login.
    pub fn set_login_password(&mut self, new_password: SecretText, now: i64) -> bool {
        let EntryKind::Login {
            password,
            password_history,
            ..
        } = &mut self.kind
        else {
            return false;
        };
        if *password != new_password {
            let old = std::mem::replace(password, new_password);
            password_history.insert(
                0,
                PasswordHistoryItem {
                    password: old,
                    changed_at: now,
                },
            );
            password_history.truncate(PASSWORD_HISTORY_LIMIT);
        }
        self.updated_at = now;
        true
    }
}

/// Current time in milliseconds since the Unix epoch (0 if the clock is before 1970).
pub fn now_millis() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| i64::try_from(d.as_millis()).unwrap_or(i64::MAX))
        .unwrap_or(0)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn login(password: &str) -> EntryKind {
        EntryKind::Login {
            url: "https://example.com".into(),
            username: "alice".into(),
            password: SecretText::new(password),
            notes: SecretText::new("some notes"),
            password_history: vec![],
        }
    }

    fn history(entry: &Entry) -> Vec<(String, i64)> {
        match &entry.kind {
            EntryKind::Login {
                password_history, ..
            } => password_history
                .iter()
                .map(|h| (h.password.expose().to_string(), h.changed_at))
                .collect(),
            EntryKind::SecureNote { .. } => vec![],
        }
    }

    fn current_password(entry: &Entry) -> String {
        match &entry.kind {
            EntryKind::Login { password, .. } => password.expose().to_string(),
            EntryKind::SecureNote { .. } => String::new(),
        }
    }

    #[test]
    fn login_entry_roundtrips_through_json() {
        let mut entry = Entry::new("Example", login("pw0"), 1_000);
        entry.favorite = true;
        entry.tags = vec!["work".into()];
        entry.folder = Some("Perso".into());
        entry.set_login_password(SecretText::new("pw1"), 2_000);
        let json = serde_json::to_string(&entry).unwrap();
        let back: Entry = serde_json::from_str(&json).unwrap();
        assert_eq!(entry, back);
    }

    #[test]
    fn secure_note_roundtrips_through_json() {
        let entry = Entry::new(
            "Note",
            EntryKind::SecureNote {
                text: SecretText::new("remember"),
            },
            5,
        );
        let json = serde_json::to_string(&entry).unwrap();
        let back: Entry = serde_json::from_str(&json).unwrap();
        assert_eq!(entry, back);
        let data = VaultData {
            entries: vec![entry],
        };
        let back: VaultData = serde_json::from_str(&serde_json::to_string(&data).unwrap()).unwrap();
        assert_eq!(data, back);
    }

    #[test]
    fn entry_kind_is_tagged_with_type() {
        let json = serde_json::to_string(&login("pw")).unwrap();
        assert!(json.contains("\"type\":\"login\""));
        let note = EntryKind::SecureNote {
            text: SecretText::new("t"),
        };
        assert!(
            serde_json::to_string(&note)
                .unwrap()
                .contains("\"type\":\"secure_note\"")
        );
    }

    #[test]
    fn unknown_fields_are_ignored() {
        let entry = Entry::new("Example", login("pw"), 1);
        let mut value = serde_json::to_value(&entry).unwrap();
        value["future_field"] = serde_json::json!(1);
        value["kind"]["another_future_field"] = serde_json::json!("x");
        let back: Entry = serde_json::from_value(value).unwrap();
        assert_eq!(entry, back);
    }

    #[test]
    fn set_login_password_keeps_five_last_passwords() {
        let mut entry = Entry::new("Example", login("pw0"), 0);
        for i in 1..=7 {
            assert!(entry.set_login_password(SecretText::new(format!("pw{i}")), i * 10));
        }
        assert_eq!(current_password(&entry), "pw7");
        let h = history(&entry);
        assert_eq!(h.len(), PASSWORD_HISTORY_LIMIT);
        let passwords: Vec<&str> = h.iter().map(|(p, _)| p.as_str()).collect();
        assert_eq!(passwords, ["pw6", "pw5", "pw4", "pw3", "pw2"]);
        assert_eq!(entry.updated_at, 70);
    }

    #[test]
    fn set_login_password_ignores_identical_password() {
        let mut entry = Entry::new("Example", login("same"), 1);
        assert!(entry.set_login_password(SecretText::new("same"), 99));
        assert!(history(&entry).is_empty());
        assert_eq!(current_password(&entry), "same");
    }

    #[test]
    fn set_login_password_on_note_returns_false() {
        let mut entry = Entry::new(
            "Note",
            EntryKind::SecureNote {
                text: SecretText::new("t"),
            },
            1,
        );
        let before = entry.clone();
        assert!(!entry.set_login_password(SecretText::new("x"), 50));
        assert_eq!(entry, before);
    }

    #[test]
    fn debug_output_hides_secrets() {
        let kind = EntryKind::Login {
            url: "https://example.com".into(),
            username: "alice".into(),
            password: SecretText::new("hunter2"),
            notes: SecretText::new("notes-secret-xyz"),
            password_history: vec![PasswordHistoryItem {
                password: SecretText::new("old-secret-abc"),
                changed_at: 1,
            }],
        };
        let login_entry = Entry::new("Example", kind, 1);
        let note_entry = Entry::new(
            "Note",
            EntryKind::SecureNote {
                text: SecretText::new("note-text-secret"),
            },
            1,
        );
        let data = VaultData {
            entries: vec![login_entry.clone(), note_entry.clone()],
        };
        let rendered = [
            format!("{login_entry:?}"),
            format!("{note_entry:?}"),
            format!("{data:?}"),
        ];
        for text in &rendered {
            for secret in [
                "hunter2",
                "notes-secret-xyz",
                "old-secret-abc",
                "note-text-secret",
            ] {
                assert!(!text.contains(secret), "Debug leaked a secret");
            }
        }
        assert!(rendered[0].contains("***"));
    }

    #[test]
    fn new_entries_get_distinct_ids() {
        let a = Entry::new("A", login("x"), 1);
        let b = Entry::new("B", login("x"), 1);
        assert_ne!(a.id, b.id);
    }

    #[test]
    fn now_millis_is_plausible() {
        // After 2020-01-01.
        assert!(now_millis() > 1_577_836_800_000);
    }
}
