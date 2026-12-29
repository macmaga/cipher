//! Data transfer objects exchanged with the front-end.
//!
//! These types never carry a password: the front only receives what it displays, and an
//! entry password is requested from Rust on "show" or "copy" only. `SessionError` carries
//! no secret and no path, only a stable code and a generic French message.

use crate::format::VaultError;
use crate::preferences::{Accent, Background, CloseBehavior, Theme, WindowButtons, WindowStyle};
use crate::transfer::CsvSource;
use crate::vault::{Entry, EntryKind, SecretText};
use serde::ser::SerializeStruct;
use serde::{Deserialize, Serialize, Serializer};
use uuid::Uuid;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum EntryKindTag {
    Login,
    SecureNote,
}

/// Effective preferences sent to the front (defaults filled in, no path, no secret).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesDto {
    pub theme: Theme,
    pub accent: Accent,
    pub background: Background,
    pub window_style: WindowStyle,
    pub window_buttons: WindowButtons,
    pub close_behavior: CloseBehavior,
    pub lock_on_minimize: bool,
    pub auto_lock_minutes: u32,
    pub clipboard_clear_seconds: u32,
}

/// Application name and version, for the "About" tab.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct AppInfoDto {
    pub name: String,
    pub version: String,
}

/// Generated secret sent to the front for display or copy (the user asked for it).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GeneratedDto {
    pub password: SecretText,
    pub entropy_bits: f64,
}

/// Entry field the front asks Rust to copy (Rust reads and writes the secret itself).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CopyField {
    Username,
    Password,
}

/// Result of a copy: the front shows when the clipboard will be cleared.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CopyResult {
    pub clear_after_seconds: u32,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntrySummary {
    pub id: Uuid,
    pub kind: EntryKindTag,
    pub title: String,
    pub url: Option<String>,
    pub username: Option<String>,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub folder: Option<String>,
    pub created_at: i64,
    pub updated_at: i64,
    pub deleted_at: Option<i64>,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryStamp {
    pub changed_at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryDetail {
    #[serde(flatten)]
    pub summary: EntrySummary,
    pub notes: Option<SecretText>,
    pub text: Option<SecretText>,
    pub has_password: bool,
    pub password_history: Vec<HistoryStamp>,
}

/// Entry content sent by the front for creation or modification.
#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EntryInput {
    pub title: String,
    pub favorite: bool,
    pub tags: Vec<String>,
    pub folder: Option<String>,
    pub fields: EntryFieldsInput,
}

/// `password: None` means unchanged on update, empty on creation.
#[derive(Debug, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum EntryFieldsInput {
    Login {
        url: String,
        username: String,
        #[serde(default)]
        password: Option<SecretText>,
        notes: SecretText,
    },
    SecureNote {
        text: SecretText,
    },
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum VaultStatus {
    NoVault,
    Restorable,
    Locked,
    Unlocked,
}

impl From<&Entry> for EntrySummary {
    fn from(e: &Entry) -> Self {
        let (kind, url, username) = match &e.kind {
            EntryKind::Login { url, username, .. } => (
                EntryKindTag::Login,
                Some(url.clone()),
                Some(username.clone()),
            ),
            EntryKind::SecureNote { .. } => (EntryKindTag::SecureNote, None, None),
        };
        Self {
            id: e.id,
            kind,
            title: e.title.clone(),
            url,
            username,
            favorite: e.favorite,
            tags: e.tags.clone(),
            folder: e.folder.clone(),
            created_at: e.created_at,
            updated_at: e.updated_at,
            deleted_at: e.deleted_at,
        }
    }
}

impl From<&Entry> for EntryDetail {
    fn from(e: &Entry) -> Self {
        let summary = EntrySummary::from(e);
        match &e.kind {
            EntryKind::Login {
                password,
                notes,
                password_history,
                ..
            } => Self {
                summary,
                notes: Some(notes.clone()),
                text: None,
                has_password: !password.expose().is_empty(),
                password_history: password_history
                    .iter()
                    .map(|h| HistoryStamp {
                        changed_at: h.changed_at,
                    })
                    .collect(),
            },
            EntryKind::SecureNote { text } => Self {
                summary,
                notes: None,
                text: Some(text.clone()),
                has_password: false,
                password_history: Vec::new(),
            },
        }
    }
}

/// What a CSV file would add, shown before anything is written.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CsvPreview {
    pub source: CsvSource,
    pub new_entries: usize,
    pub duplicates: usize,
    /// Line numbers that could not be read.
    pub rejected: Vec<u64>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ImportResult {
    pub added: usize,
    /// Left out: the vault has them already.
    pub known: usize,
}

/// Error returned to the front. Generic on purpose: no secret, no path, no cause.
#[derive(Debug, thiserror::Error)]
pub enum SessionError {
    #[error("Aucun coffre trouvé")]
    NoVault,
    #[error("Un coffre existe déjà")]
    AlreadyExists,
    #[error("Le coffre est verrouillé")]
    Locked,
    #[error("Mot de passe incorrect ou coffre endommagé")]
    WrongPassword,
    #[error("Clé de récupération incorrecte ou coffre endommagé")]
    WrongRecoveryKey,
    #[error("Trop de tentatives, réessayez dans un instant")]
    TooManyAttempts { retry_after_ms: u64 },
    #[error("Version de coffre non prise en charge")]
    UnsupportedVersion,
    #[error("Mot de passe trop court")]
    PasswordTooShort,
    #[error("Entrée introuvable")]
    NotFound,
    #[error("Données invalides")]
    InvalidInput,
    #[error("Impossible d'enregistrer le coffre")]
    SaveFailed,
    #[error("Impossible de lire le coffre")]
    ReadFailed,
    #[error("Impossible d'accéder au presse-papiers.")]
    ClipboardUnavailable,
    #[error("Adresse email invalide")]
    InvalidEmail,
    #[error("Impossible d'envoyer l'email pour le moment")]
    EmailUnavailable,
    #[error("Ouvrez d'abord le lien reçu par email")]
    EmailLinkRequired,
    #[error("Fichier illisible ou non pris en charge")]
    InvalidFile,
    #[error("L'ouverture a échoué. Vérifiez votre navigateur par défaut.")]
    OpenFailed,
    #[error("Impossible d'écrire le fichier")]
    ExportFailed,
    #[error("Choisissez un autre dossier que celui du coffre")]
    ExportInVaultFolder,
    #[error("Impossible de modifier le remplissage dans le navigateur")]
    BrowserFillFailed,
    #[error("Impossible de supprimer ce fichier. Supprimez-le vous-même.")]
    DeleteFailed,
}

impl SessionError {
    pub fn code(&self) -> &'static str {
        match self {
            Self::NoVault => "no_vault",
            Self::AlreadyExists => "already_exists",
            Self::Locked => "locked",
            Self::WrongPassword => "wrong_password",
            Self::WrongRecoveryKey => "wrong_recovery_key",
            Self::TooManyAttempts { .. } => "too_many_attempts",
            Self::UnsupportedVersion => "unsupported_version",
            Self::PasswordTooShort => "password_too_short",
            Self::NotFound => "not_found",
            Self::InvalidInput => "invalid_input",
            Self::SaveFailed => "save_failed",
            Self::ReadFailed => "read_failed",
            Self::ClipboardUnavailable => "clipboard_unavailable",
            Self::InvalidEmail => "invalid_email",
            Self::EmailUnavailable => "email_unavailable",
            Self::EmailLinkRequired => "email_link_required",
            Self::InvalidFile => "invalid_file",
            Self::OpenFailed => "open_failed",
            Self::ExportFailed => "export_failed",
            Self::ExportInVaultFolder => "export_in_vault_folder",
            Self::BrowserFillFailed => "browser_fill_failed",
            Self::DeleteFailed => "delete_failed",
        }
    }
}

impl Serialize for SessionError {
    fn serialize<S: Serializer>(&self, serializer: S) -> Result<S::Ok, S::Error> {
        let retry = match self {
            Self::TooManyAttempts { retry_after_ms } => Some(*retry_after_ms),
            _ => None,
        };
        let mut st =
            serializer.serialize_struct("SessionError", 2 + usize::from(retry.is_some()))?;
        st.serialize_field("code", self.code())?;
        st.serialize_field("message", &self.to_string())?;
        if let Some(ms) = retry {
            st.serialize_field("retryAfterMs", &ms)?;
        }
        st.end()
    }
}

impl From<VaultError> for SessionError {
    fn from(e: VaultError) -> Self {
        match e {
            VaultError::WrongPasswordOrCorrupted => Self::WrongPassword,
            VaultError::UnsupportedVersion(_) => Self::UnsupportedVersion,
            VaultError::Io(_) => Self::ReadFailed,
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::format::VaultError;
    use crate::vault::{Entry, EntryKind, PasswordHistoryItem, SecretText};
    use serde_json::{Value, json};

    fn login() -> Entry {
        let mut e = Entry::new(
            "Site",
            EntryKind::Login {
                url: "https://example.com".into(),
                username: "alice".into(),
                password: SecretText::new("hunter2-secret"),
                notes: SecretText::new("private notes"),
                password_history: vec![PasswordHistoryItem {
                    password: SecretText::new("old-secret"),
                    changed_at: 42,
                }],
            },
            10,
        );
        e.tags = vec!["a".into()];
        e
    }

    fn note() -> Entry {
        Entry::new(
            "Note",
            EntryKind::SecureNote {
                text: SecretText::new("note body"),
            },
            10,
        )
    }

    #[test]
    fn serialized_dtos_contain_no_password() {
        let e = login();
        let s = serde_json::to_string(&EntrySummary::from(&e)).unwrap();
        let d = serde_json::to_string(&EntryDetail::from(&e)).unwrap();
        for json in [s, d] {
            assert!(!json.contains("hunter2-secret"));
            assert!(!json.contains("old-secret"));
        }
    }

    #[test]
    fn summary_omits_notes() {
        let v = serde_json::to_value(EntrySummary::from(&login())).unwrap();
        assert!(v.get("notes").is_none());
        assert!(v.get("text").is_none());
        assert_eq!(v["kind"], "login");
        assert_eq!(v["url"], "https://example.com");
        assert_eq!(v["username"], "alice");
        assert_eq!(v["createdAt"], 10);
        let n = serde_json::to_value(EntrySummary::from(&note())).unwrap();
        assert_eq!(n["kind"], "secure_note");
        assert!(n["url"].is_null());
    }

    #[test]
    fn detail_includes_notes_and_history_dates() {
        let v = serde_json::to_value(EntryDetail::from(&login())).unwrap();
        assert_eq!(v["notes"], "private notes");
        assert_eq!(v["hasPassword"], true);
        assert_eq!(v["passwordHistory"], json!([{ "changedAt": 42 }]));
        assert_eq!(v["title"], "Site");
        assert!(v["text"].is_null());
    }

    #[test]
    fn secure_note_detail_has_text() {
        let v = serde_json::to_value(EntryDetail::from(&note())).unwrap();
        assert_eq!(v["text"], "note body");
        assert!(v["notes"].is_null());
        assert_eq!(v["hasPassword"], false);
        assert_eq!(v["passwordHistory"], json!([]));
    }

    #[test]
    fn entry_input_parses_login_without_password() {
        let input: EntryInput = serde_json::from_value(json!({
            "title": "T", "favorite": false, "tags": [], "folder": null,
            "fields": { "type": "login", "url": "u", "username": "n", "notes": "x" }
        }))
        .unwrap();
        match input.fields {
            EntryFieldsInput::Login {
                password, notes, ..
            } => {
                assert!(password.is_none());
                assert_eq!(notes.expose(), "x");
            }
            _ => panic!("expected login"),
        }
        let input: EntryInput = serde_json::from_value(json!({
            "title": "T", "favorite": true, "tags": ["a"], "folder": "f",
            "fields": { "type": "secure_note", "text": "hi" }
        }))
        .unwrap();
        assert!(matches!(input.fields, EntryFieldsInput::SecureNote { .. }));
    }

    #[test]
    fn session_error_serializes_code_message_and_retry() {
        let v: Value = serde_json::to_value(SessionError::WrongPassword).unwrap();
        assert_eq!(v["code"], "wrong_password");
        assert!(v["message"].as_str().unwrap().contains("incorrect"));
        assert!(v.get("retryAfterMs").is_none());
        let v = serde_json::to_value(SessionError::TooManyAttempts {
            retry_after_ms: 1500,
        })
        .unwrap();
        assert_eq!(v["code"], "too_many_attempts");
        assert_eq!(v["retryAfterMs"], 1500);
        let codes = [
            (SessionError::NoVault, "no_vault"),
            (SessionError::WrongRecoveryKey, "wrong_recovery_key"),
            (SessionError::AlreadyExists, "already_exists"),
            (SessionError::Locked, "locked"),
            (SessionError::UnsupportedVersion, "unsupported_version"),
            (SessionError::PasswordTooShort, "password_too_short"),
            (SessionError::NotFound, "not_found"),
            (SessionError::InvalidInput, "invalid_input"),
            (SessionError::SaveFailed, "save_failed"),
            (SessionError::ReadFailed, "read_failed"),
            (SessionError::ClipboardUnavailable, "clipboard_unavailable"),
            (SessionError::InvalidEmail, "invalid_email"),
            (SessionError::EmailUnavailable, "email_unavailable"),
            (SessionError::EmailLinkRequired, "email_link_required"),
            (SessionError::InvalidFile, "invalid_file"),
            (SessionError::OpenFailed, "open_failed"),
            (SessionError::ExportFailed, "export_failed"),
            (SessionError::ExportInVaultFolder, "export_in_vault_folder"),
        ];
        for (err, code) in codes {
            assert_eq!(serde_json::to_value(&err).unwrap()["code"], code);
        }
    }

    #[test]
    fn vault_error_maps_to_session_error() {
        assert!(matches!(
            SessionError::from(VaultError::WrongPasswordOrCorrupted),
            SessionError::WrongPassword
        ));
        assert!(matches!(
            SessionError::from(VaultError::UnsupportedVersion(9)),
            SessionError::UnsupportedVersion
        ));
        let io = std::io::Error::other("secret path");
        let e = SessionError::from(VaultError::Io(io));
        assert!(matches!(e, SessionError::ReadFailed));
        assert!(!format!("{e:?} {e}").contains("secret path"));
    }

    #[test]
    fn copy_field_and_result_serde() {
        let f: CopyField = serde_json::from_value(json!("username")).unwrap();
        assert_eq!(f, CopyField::Username);
        let f: CopyField = serde_json::from_value(json!("password")).unwrap();
        assert_eq!(f, CopyField::Password);
        assert!(serde_json::from_value::<CopyField>(json!("notes")).is_err());
        let v = serde_json::to_value(CopyResult {
            clear_after_seconds: 30,
        })
        .unwrap();
        assert_eq!(v, json!({ "clearAfterSeconds": 30 }));
    }

    #[test]
    fn status_serializes_snake_case() {
        assert_eq!(
            serde_json::to_value(VaultStatus::NoVault).unwrap(),
            "no_vault"
        );
        assert_eq!(
            serde_json::to_value(VaultStatus::Restorable).unwrap(),
            "restorable"
        );
        assert_eq!(
            serde_json::to_value(VaultStatus::Unlocked).unwrap(),
            "unlocked"
        );
    }

    #[test]
    fn debug_never_shows_a_secret() {
        let entry = Entry::new(
            "t",
            EntryKind::SecureNote {
                text: SecretText::new("very secret"),
            },
            1,
        );
        let shown = format!("{:?}", EntryDetail::from(&entry));
        let made = GeneratedDto {
            password: SecretText::new("very secret"),
            entropy_bits: 1.0,
        };
        assert!(!format!("{shown}{made:?}").contains("very secret"));
        let sent = serde_json::to_value(EntryDetail::from(&entry)).unwrap();
        assert_eq!(sent["text"], "very secret");
    }
}
