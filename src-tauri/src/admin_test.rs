//! Developer-only test mode ("Admin / Test"), compiled only with the `admin-test` feature, which
//! refuses to build in release (see `lib.rs`).
//!
//! It gives no access to any vault: its commands only rebuild or delete the throwaway vault of
//! [`data_dir`], a fixed folder of the source tree, and leave it locked. Opening that vault takes
//! its password, like any other. It also plays the email service (`fake_mail`): its links confirm
//! an email, they open nothing without the recovery key. The password is random, made on this machine, and written with
//! the recovery key in a git-ignored file: test data only.

mod fake_mail;

use self::fake_mail::{FakeMail, Mail, PageState};
use crate::commands::{self, SessionState};
use crate::crypto;
use crate::dto::SessionError;
use crate::generator::{self, GeneratorOptions};
use crate::session::Session;
use crate::storage;
use crate::vault::{Entry, EntryKind, PasswordHistoryItem, SecretText, VaultData, now_millis};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Instant;
use tauri::{AppHandle, State};
use tauri_plugin_opener::OpenerExt;
use zeroize::Zeroizing;

const DIR_NAME: &str = ".admin-test";
const CREDENTIALS_FILE: &str = "identifiants.txt";
const PASSWORD_LABEL: &str = "Mot de passe maître : ";
const DAY_MS: i64 = 86_400_000;

/// Data folder of the test mode: `<project>/.admin-test`, fixed at compile time.
pub fn data_dir() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .parent()
        .unwrap_or(Path::new("."))
        .join(DIR_NAME)
}

/// Refuses any session that is not on the test folder itself (a link to elsewhere included).
fn ensure_test_vault(dir: &Path) -> Result<(), SessionError> {
    let real = fs::canonicalize(dir).map_err(|_| SessionError::ReadFailed)?;
    if dir.ends_with(DIR_NAME) && real.ends_with(DIR_NAME) {
        Ok(())
    } else {
        Err(SessionError::InvalidInput)
    }
}

/// First launch of the test mode: makes the filled vault. Later launches change nothing.
pub fn prepare(session: &mut Session) -> Result<(), SessionError> {
    let dir = session.dir().to_path_buf();
    fs::create_dir_all(&dir).map_err(|_| SessionError::SaveFailed)?;
    if dir.join(CREDENTIALS_FILE).exists() {
        return Ok(());
    }
    rebuild(session, true)
}

/// Replaces the test vault by a new one, with a recovery key, and leaves it locked.
fn rebuild(session: &mut Session, filled: bool) -> Result<(), SessionError> {
    wipe(session)?;
    let dir = session.dir().to_path_buf();
    let password = match read_password(&dir) {
        Some(password) => password,
        None => new_password()?,
    };
    let now = Instant::now();
    session.create(&password, now)?;
    let key = session.begin_recovery_key(None, now)?;
    session.confirm_recovery_key(&key, now)?;
    if filled {
        session.replace_entries(sample_data(now_millis()))?;
    }
    session.lock();
    write_credentials(&dir, &password, &key)
}

/// Locks, then deletes the test vault, its backups and its archives. Nothing else.
fn wipe(session: &mut Session) -> Result<(), SessionError> {
    ensure_test_vault(session.dir())?;
    session.lock();
    session.forget_email();
    let dir = session.dir();
    let mut files = vec![storage::vault_path(dir), dir.join(storage::EMAIL_FILE)];
    files.extend((1..=storage::BACKUP_COUNT).map(|n| storage::backup_path(dir, n)));
    files.extend((1..=storage::BACKUP_COUNT).map(|n| storage::staged_backup_path(dir, n)));
    for file in files {
        match fs::remove_file(file) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => {
                return Err(SessionError::SaveFailed);
            }
            _ => {}
        }
    }
    for entry in fs::read_dir(dir).map_err(|_| SessionError::ReadFailed)? {
        let entry = entry.map_err(|_| SessionError::ReadFailed)?;
        let is_dir = entry.file_type().is_ok_and(|t| t.is_dir());
        if is_dir
            && ["archive-", "damaged-"]
                .iter()
                .any(|p| entry.file_name().to_string_lossy().starts_with(p))
        {
            fs::remove_dir_all(entry.path()).map_err(|_| SessionError::SaveFailed)?;
        }
    }
    Ok(())
}

fn new_password() -> Result<SecretText, SessionError> {
    let generated = generator::generate(&GeneratorOptions::Random {
        length: 20,
        lowercase: true,
        uppercase: true,
        digits: true,
        symbols: false,
        exclude_ambiguous: true,
    })?;
    Ok(SecretText::new(generated.password.as_str()))
}

fn read_password(dir: &Path) -> Option<SecretText> {
    let text = Zeroizing::new(fs::read_to_string(dir.join(CREDENTIALS_FILE)).ok()?);
    let password = text.lines().find_map(|l| l.strip_prefix(PASSWORD_LABEL))?;
    Some(SecretText::new(password.trim()))
}

fn write_credentials(
    dir: &Path,
    password: &SecretText,
    key: &SecretText,
) -> Result<(), SessionError> {
    let text = Zeroizing::new(format!(
        "Coffre de test de Cipher (données fictives, ignoré par git)\r\n\r\n\
         Identifiant : aucun, Cipher ne demande qu'un mot de passe maître\r\n\
         {PASSWORD_LABEL}{}\r\n\
         Clé de récupération : {}\r\n\r\n\
         Valables après « Vider » ou « Remplir » dans le panneau Admin / Test. Si vous changez\r\n\
         le mot de passe ou la clé dans Cipher, ce fichier n'est pas mis à jour.\r\n",
        password.expose(),
        key.expose()
    ));
    storage::write_file_atomic(&dir.join(CREDENTIALS_FILE), text.as_bytes())
        .map_err(|_| SessionError::SaveFailed)
}

/// Every error the app can show, with its real text.
fn all_errors() -> Vec<SessionError> {
    vec![
        SessionError::NoVault,
        SessionError::AlreadyExists,
        SessionError::Locked,
        SessionError::WrongPassword,
        SessionError::WrongRecoveryKey,
        SessionError::TooManyAttempts {
            retry_after_ms: 30_000,
        },
        SessionError::UnsupportedVersion,
        SessionError::PasswordTooShort,
        SessionError::NotFound,
        SessionError::InvalidInput,
        SessionError::SaveFailed,
        SessionError::ReadFailed,
        SessionError::ClipboardUnavailable,
        SessionError::InvalidEmail,
        SessionError::EmailUnavailable,
        SessionError::EmailLinkRequired,
        SessionError::InvalidFile,
        SessionError::OpenFailed,
        SessionError::ExportFailed,
        SessionError::ExportInVaultFolder,
    ]
}

fn login(url: &str, username: &str, password: &str, notes: &str) -> EntryKind {
    EntryKind::Login {
        url: url.into(),
        username: username.into(),
        password: SecretText::new(password),
        notes: SecretText::new(notes),
        password_history: Vec::new(),
    }
}

/// Varied fake entries: volume, very long texts, special characters, favorites, tags, trash.
fn sample_data(now: i64) -> VaultData {
    const NAMES: [&str; 12] = [
        "Banque",
        "Messagerie",
        "Boutique",
        "Forum",
        "Impôts",
        "Musique",
        "École",
        "Mutuelle",
        "Voyage",
        "Énergie",
        "Bibliothèque",
        "Jeux",
    ];
    const TAGS: [&str; 8] = [
        "travail",
        "perso",
        "finance",
        "maison",
        "santé",
        "été 2026",
        "à vérifier",
        "étiquette très longue pour voir comment elle se coupe dans la barre latérale",
    ];
    let mut entries = Vec::new();
    for i in 0..120usize {
        let name = NAMES[i % NAMES.len()];
        let mut entry = Entry::new(
            format!("{name} {:03} (test)", i + 1),
            login(
                &format!("https://site{}.example.com/connexion", i + 1),
                &format!("utilisateur{}@example.org", i + 1),
                &format!("faux-mdp-{:03}-Test!", i + 1),
                "",
            ),
            now - (i as i64) * DAY_MS,
        );
        entry.favorite = i % 9 == 0;
        entry.tags = (0..i % 4)
            .map(|k| TAGS[(i + k * 3) % TAGS.len()].into())
            .collect();
        // Twelve entries in the trash.
        entry.deleted_at = (i % 10 == 7).then_some(now - DAY_MS);
        entries.push(entry);
    }

    let long_word = "Anticonstitutionnellement".repeat(12);
    let long_text = "Ligne de texte fictive, assez longue pour revenir à la ligne. ".repeat(20);
    let special =
        "é à ü ñ ß œ — « guillemets » \"doubles\" 'simples' <b>balise</b> & \\ / % $ {x} `";
    let special_cases = [
        (
            format!(
                "Titre très long (test) {}",
                "qui continue encore et encore ".repeat(12)
            ),
            login(
                "https://example.com",
                "long@example.org",
                &"Abc123!?".repeat(16),
                &long_text,
            ),
        ),
        (
            format!("{long_word} (test)"),
            login(
                &format!("https://example.com/{}", "chemin/".repeat(60)),
                &long_word,
                "court-1",
                "",
            ),
        ),
        (
            format!("Caractères spéciaux (test) {special}"),
            login(
                "https://exemple-accentué.example/été?q=a&b=c#fin",
                special,
                special,
                special,
            ),
        ),
        (
            "Émojis (test) 🔐👩‍👩‍👧‍👦🇫🇷 日本語 Ελληνικά".into(),
            login(
                "https://example.com",
                "🙂@example.org",
                "🔑pässwörd日本",
                "Ligne 1\nLigne 2\n\n\tTabulation",
            ),
        ),
        (
            "عربي עברית (test, droite à gauche)".into(),
            login("https://example.com", "مستخدم", "كلمة-سر-1", ""),
        ),
        (
            "<script>alert('test')</script>".into(),
            login(
                "javascript:alert(1)",
                "<img src=x onerror=alert(1)>",
                "' OR 1=1 --",
                "<h1>Doit rester du texte</h1>",
            ),
        ),
        ("Champs vides (test)".into(), login("", "", "", "")),
        (
            "Adresse invalide (test)".into(),
            login(
                "pas une adresse",
                "test",
                "faux-mdp",
                "Le bouton « Ouvrir » doit refuser.",
            ),
        ),
        (
            "Adresse avec identifiants (test)".into(),
            login(
                "https://jean:faux@example.com/",
                "jean",
                "faux-mdp",
                "Doit afficher un avertissement.",
            ),
        ),
        (
            "Note courte (test)".into(),
            EntryKind::SecureNote {
                text: SecretText::new("Une ligne."),
            },
        ),
        (
            "Note très longue (test)".into(),
            EntryKind::SecureNote {
                text: SecretText::new(
                    (1..=300)
                        .map(|n| format!("{n}. {special}\n"))
                        .collect::<String>(),
                ),
            },
        ),
    ];
    for (i, (title, kind)) in special_cases.into_iter().enumerate() {
        let mut entry = Entry::new(title, kind, now - i as i64);
        entry.favorite = i == 2;
        entry.tags = if i == 0 {
            TAGS.iter().map(|t| (*t).to_string()).collect()
        } else {
            vec!["cas limites".into()]
        };
        if let EntryKind::Login {
            password_history, ..
        } = &mut entry.kind
            && i == 0
        {
            *password_history = (1..=5)
                .map(|n| PasswordHistoryItem {
                    password: SecretText::new(format!("ancien-faux-mdp-{n}")),
                    changed_at: now - n * 30 * DAY_MS,
                })
                .collect();
        }
        entries.push(entry);
    }
    VaultData { entries }
}

/// Empties (`filled: false`) or refills the test vault. Ends locked: its password opens it.
#[tauri::command]
pub async fn admin_reset(state: State<'_, SessionState>, filled: bool) -> Result<(), SessionError> {
    run(&state, move |s| rebuild(s, filled)).await
}

/// Deletes the test vault: the app starts again as on a first launch.
#[tauri::command]
pub async fn admin_first_run(state: State<'_, SessionState>) -> Result<(), SessionError> {
    run(&state, wipe).await
}

/// Damages the test vault, as a failing disk would, after making its latest backup up to date.
#[tauri::command]
pub async fn admin_damage(state: State<'_, SessionState>) -> Result<(), SessionError> {
    run(&state, damage).await
}

fn damage(session: &mut Session) -> Result<(), SessionError> {
    ensure_test_vault(session.dir())?;
    session.lock();
    let dir = session.dir();
    let mut bytes = storage::read_vault(dir).map_err(|_| SessionError::NoVault)?;
    let write = |path: &Path, bytes: &[u8]| {
        storage::write_file_atomic(path, bytes).map_err(|_| SessionError::SaveFailed)
    };
    write(&storage::backup_path(dir, 1), &bytes)?;
    let middle = bytes.len() / 2;
    bytes[middle] ^= 1;
    write(&storage::vault_path(dir), &bytes)
}

/// Makes the vault look idle for too long, then runs the real auto-lock check.
#[tauri::command]
pub async fn admin_auto_lock(
    app: AppHandle,
    state: State<'_, SessionState>,
    clip: State<'_, crate::clipboard::ClipboardState>,
) -> Result<(), SessionError> {
    run(&state, |s| {
        ensure_test_vault(s.dir())?;
        s.make_idle(Instant::now())?;
        if commands::lock_if_due(s, false, Instant::now()) {
            Ok(())
        } else {
            Err(SessionError::Locked)
        }
    })
    .await?;
    commands::announce_lock(&app, &clip.0);
    Ok(())
}

#[tauri::command]
pub fn admin_errors() -> Vec<SessionError> {
    all_errors()
}

/// Emails received by the fake mailbox, newest first.
#[tauri::command]
pub fn admin_mailbox(mail: State<'_, FakeMail>) -> Vec<Mail> {
    mail.mailbox()
}

/// Opens an emailed link; `confirm` presses the button of its page.
#[tauri::command]
pub fn admin_open_link(mail: State<'_, FakeMail>, link: String, confirm: bool) -> PageState {
    mail.open(&link, confirm, Instant::now())
}

#[tauri::command]
pub fn admin_expire_links(mail: State<'_, FakeMail>) {
    mail.expire_links();
}

/// Simulates an email service that does not answer.
#[tauri::command]
pub fn admin_mail_down(mail: State<'_, FakeMail>, down: bool) {
    mail.set_down(down);
}

/// Skips the day an outage must last before the recovery key alone is accepted.
#[tauri::command]
pub async fn admin_age_outage(state: State<'_, SessionState>) -> Result<(), SessionError> {
    run(&state, |s| {
        ensure_test_vault(s.dir())?;
        s.age_outage()
    })
    .await
}

/// Opens the credentials file in the default text editor (path fixed in Rust).
#[tauri::command]
pub async fn admin_open_credentials(app: AppHandle) -> Result<(), SessionError> {
    app.opener()
        .open_path(
            data_dir().join(CREDENTIALS_FILE).to_string_lossy(),
            None::<&str>,
        )
        .map_err(|_| SessionError::ReadFailed)
}

async fn run(
    state: &State<'_, SessionState>,
    work: impl FnOnce(&mut Session) -> Result<(), SessionError> + Send + 'static,
) -> Result<(), SessionError> {
    let session = Arc::clone(&state.0);
    tauri::async_runtime::spawn_blocking(move || work(&mut *commands::acquire(&session)?))
        .await
        .map_err(|_| SessionError::Locked)?
}

/// Session of the test mode, on [`data_dir`] only, and its mailbox.
pub fn session(auto_lock_after: std::time::Duration) -> (Session, FakeMail) {
    let mut session = Session::new(
        data_dir(),
        auto_lock_after,
        crypto::calibrate,
        Instant::now(),
    );
    if let Err(e) = prepare(&mut session) {
        // The code only: never a secret.
        eprintln!("test vault not ready: {}", e.code());
    }
    let mail = FakeMail::default();
    session.set_link_service(Box::new(mail.clone()));
    (session, mail)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::crypto::KdfParams;
    use crate::dto::VaultStatus;
    use std::time::Duration;

    fn session_in(dir: PathBuf) -> Session {
        Session::new(
            dir,
            Duration::from_secs(300),
            KdfParams::insecure_for_tests,
            Instant::now(),
        )
    }

    fn test_session() -> (tempfile::TempDir, Session) {
        let root = tempfile::tempdir().unwrap();
        let session = session_in(root.path().join(DIR_NAME));
        (root, session)
    }

    fn credential(dir: &Path, label: &str) -> SecretText {
        let text = fs::read_to_string(dir.join(CREDENTIALS_FILE)).unwrap();
        SecretText::new(text.lines().find_map(|l| l.strip_prefix(label)).unwrap())
    }

    #[test]
    fn data_dir_is_inside_the_project() {
        let dir = data_dir();
        assert!(dir.ends_with(DIR_NAME));
        assert!(dir.parent().unwrap().join("src-tauri").is_dir());
    }

    #[test]
    fn first_launch_makes_a_locked_filled_vault_opened_by_its_file() {
        let (_root, mut s) = test_session();
        prepare(&mut s).unwrap();
        assert_eq!(s.status(), VaultStatus::Locked);
        let dir = s.dir().to_path_buf();
        assert!(
            s.unlock(&SecretText::new("admin"), Instant::now()).is_err(),
            "no universal password"
        );
        let later = Instant::now() + Duration::from_secs(60);
        s.unlock(&credential(&dir, PASSWORD_LABEL), later).unwrap();
        let entries = s.list_entries().unwrap();
        assert!(entries.len() > 120);
        assert!(entries.iter().any(|e| e.favorite));
        assert_eq!(
            entries.iter().filter(|e| e.deleted_at.is_some()).count(),
            12
        );
        assert!(entries.iter().any(|e| e.title.chars().count() > 300));
        assert!(entries.iter().any(|e| e.tags.len() > 5));
    }

    #[test]
    fn later_launches_change_nothing() {
        let (_root, mut s) = test_session();
        prepare(&mut s).unwrap();
        let bytes = storage::read_vault(s.dir()).unwrap();
        prepare(&mut s).unwrap();
        assert_eq!(storage::read_vault(s.dir()).unwrap(), bytes);
        // A simulated first run is still one after a restart.
        wipe(&mut s).unwrap();
        prepare(&mut s).unwrap();
        assert_eq!(s.status(), VaultStatus::NoVault);
    }

    #[test]
    fn emptying_keeps_the_password_and_changes_the_recovery_key() {
        let (_root, mut s) = test_session();
        prepare(&mut s).unwrap();
        let dir = s.dir().to_path_buf();
        let (password, key) = (
            credential(&dir, PASSWORD_LABEL),
            credential(&dir, "Clé de récupération : "),
        );
        fs::create_dir(dir.join("archive-1")).unwrap();
        rebuild(&mut s, false).unwrap();
        assert!(!dir.join("archive-1").exists());
        assert_eq!(credential(&dir, PASSWORD_LABEL), password);
        let new_key = credential(&dir, "Clé de récupération : ");
        assert_ne!(new_key, key);
        s.unlock(&password, Instant::now()).unwrap();
        assert!(s.list_entries().unwrap().is_empty());
        s.lock();
        s.recover(
            &new_key,
            &SecretText::new("another password"),
            Instant::now(),
        )
        .unwrap();
    }

    #[test]
    fn a_vault_outside_the_test_folder_is_never_touched() {
        let root = tempfile::tempdir().unwrap();
        let mut real = session_in(root.path().join("com.macmaga.cipher"));
        real.create(&SecretText::new("correct horse battery"), Instant::now())
            .unwrap();
        let before = storage::read_vault(real.dir()).unwrap();
        for result in [
            wipe(&mut real),
            rebuild(&mut real, true),
            rebuild(&mut real, false),
            prepare(&mut real),
        ] {
            assert!(matches!(result, Err(SessionError::InvalidInput)));
        }
        assert_eq!(storage::read_vault(real.dir()).unwrap(), before);
        assert!(!real.dir().join(CREDENTIALS_FILE).exists());
    }

    #[test]
    fn auto_lock_goes_through_the_real_check() {
        let (_root, mut s) = test_session();
        prepare(&mut s).unwrap();
        let now = Instant::now();
        assert!(matches!(s.make_idle(now), Err(SessionError::Locked)));
        let password = credential(s.dir(), PASSWORD_LABEL);
        s.unlock(&password, now).unwrap();
        assert!(!commands::lock_if_due(&mut s, false, Instant::now()));
        s.make_idle(Instant::now()).unwrap();
        assert!(commands::lock_if_due(&mut s, false, Instant::now()));
        assert_eq!(s.status(), VaultStatus::Locked);
    }

    #[test]
    fn errors_are_all_different() {
        let codes: std::collections::HashSet<_> = all_errors().iter().map(|e| e.code()).collect();
        assert_eq!(codes.len(), all_errors().len());
    }

    #[test]
    fn an_emailed_link_and_the_key_reset_the_test_vault() {
        let (_root, mut s) = test_session();
        prepare(&mut s).unwrap();
        let mail = FakeMail::default();
        s.set_link_service(Box::new(mail.clone()));
        let dir = s.dir().to_path_buf();
        let now = Instant::now();
        s.unlock(&credential(&dir, PASSWORD_LABEL), now).unwrap();
        s.send_verification_email("test@exemple.test", None, now)
            .unwrap();
        mail.open(&mail.mailbox()[0].link, true, now);
        assert!(s.email_status(now).unwrap().address.is_some());
        s.lock();

        let key = credential(&dir, "Clé de récupération : ");
        let next = SecretText::new("another password");
        assert!(matches!(
            s.recover(&key, &next, now),
            Err(SessionError::EmailLinkRequired)
        ));
        let now = now + Duration::from_secs(60);
        // An outage, made a day older by the panel.
        assert!(s.age_outage().is_err(), "no outage yet");
        mail.set_down(true);
        assert!(s.send_reset_email(now, 0).is_err());
        s.age_outage().unwrap();
        assert!(s.send_reset_email(now, 0).is_err());
        assert!(s.email_status(now).unwrap().key_alone);
        mail.set_down(false);
        s.send_reset_email(now, 0).unwrap();
        assert!(!s.email_status(now).unwrap().key_alone);
        mail.open(&mail.mailbox()[0].link, true, now);
        s.email_status(now).unwrap();
        s.recover(&key, &next, now).unwrap();
        assert!(s.list_entries().unwrap().len() > 120, "data kept");
        // A first run forgets the address.
        wipe(&mut s).unwrap();
        assert_eq!(s.email_status(now).unwrap().address, None);
        assert!(!dir.join(storage::EMAIL_FILE).exists());
    }
}
