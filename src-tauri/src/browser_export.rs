//! Guided import from a browser. The person exports the passwords in the browser itself: Cipher
//! never reads what a browser stores. Here: find the installed browsers, open one, and notice the
//! file it writes in the downloads folder. Nothing is imported nor deleted without a click.

use crate::crypto;
use crate::dto::{CsvPreview, SessionError};
use crate::files;
use crate::transfer::{CsvSource, MAX_FILE_BYTES};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant, SystemTime};

/// The downloads folder is looked at for this long after a browser was opened, at most.
pub const WATCH_TIME: Duration = Duration::from_secs(15 * 60);

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Browser {
    Chrome,
    Edge,
    Brave,
    Opera,
    OperaGx,
    Firefox,
}

impl Browser {
    pub const ALL: [Self; 6] = [
        Self::Chrome,
        Self::Edge,
        Self::Brave,
        Self::Opera,
        Self::OperaGx,
        Self::Firefox,
    ];

    /// Name of its program, and where Windows notes the path (`HKCU`, then `HKLM`).
    fn program(self) -> (&'static str, &'static str) {
        match self {
            Self::Chrome => (
                "chrome.exe",
                r"Microsoft\Windows\CurrentVersion\App Paths\chrome.exe",
            ),
            Self::Edge => (
                "msedge.exe",
                r"Microsoft\Windows\CurrentVersion\App Paths\msedge.exe",
            ),
            Self::Brave => (
                "brave.exe",
                r"Microsoft\Windows\CurrentVersion\App Paths\brave.exe",
            ),
            Self::Firefox => (
                "firefox.exe",
                r"Microsoft\Windows\CurrentVersion\App Paths\firefox.exe",
            ),
            // Both are `opera.exe`.
            Self::Opera => (
                "opera.exe",
                r"Clients\StartMenuInternet\OperaStable\shell\open\command",
            ),
            Self::OperaGx => (
                "opera.exe",
                r"Clients\StartMenuInternet\Opera GXStable\shell\open\command",
            ),
        }
    }

    /// Page with the export button.
    pub fn page(self) -> &'static str {
        match self {
            Self::Chrome => "chrome://password-manager/settings",
            Self::Edge => "edge://settings/autofill/passwords",
            Self::Brave => "brave://password-manager/settings",
            Self::Opera | Self::OperaGx => "opera://password-manager/settings",
            Self::Firefox => "about:logins",
        }
    }

    /// Only Firefox opens such a page for another program. In the others, the person pastes it.
    pub fn opens_page(self) -> bool {
        self == Self::Firefox
    }

    fn source(self) -> CsvSource {
        match self {
            Self::Firefox => CsvSource::Firefox,
            _ => CsvSource::Chrome,
        }
    }

    /// Its program, when it is installed.
    pub fn find(self) -> Option<PathBuf> {
        let (exe, key) = self.program();
        registry::values(key)
            .into_iter()
            .find_map(|value| program_in(&value, exe))
    }
}

/// The program named by a registry value, quoted or not. Anything but `exe` is refused.
fn program_in(value: &str, exe: &str) -> Option<PathBuf> {
    let value = value.trim();
    let path = match value.strip_prefix('"') {
        Some(rest) => rest.split('"').next()?,
        None => value,
    };
    let path = Path::new(path);
    let named = path
        .file_name()
        .is_some_and(|name| name.eq_ignore_ascii_case(exe));
    (named && path.is_absolute() && path.is_file()).then(|| path.to_path_buf())
}

/// The non-empty CSV files of a folder. Their content is not read.
fn csv_files(folder: &Path) -> Vec<(PathBuf, Stamp)> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    entries
        .flatten()
        .filter(|entry| {
            Path::new(&entry.file_name())
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("csv"))
        })
        .filter_map(|entry| {
            let meta = entry.metadata().ok()?;
            let fits = meta.is_file() && (1..=MAX_FILE_BYTES).contains(&meta.len());
            let stamp = (meta.len(), meta.modified().ok()?);
            fits.then(|| (entry.path(), stamp))
        })
        .collect()
}

/// Size and date of a file: what changes while it is being written.
type Stamp = (u64, SystemTime);

/// Looks for the file that one browser is about to write.
pub struct Watch {
    folder: PathBuf,
    source: CsvSource,
    until: Instant,
    /// Files that were there before, or that are not the awaited one.
    known: HashMap<OsString, Stamp>,
    /// Seen by the last look: taken when the next one finds it unchanged.
    seen: Option<(PathBuf, Stamp)>,
}

impl Watch {
    pub fn start(folder: PathBuf, browser: Browser, now: Instant) -> Self {
        Self {
            known: csv_files(&folder)
                .into_iter()
                .map(|(path, stamp)| (path.into_os_string(), stamp))
                .collect(),
            folder,
            source: browser.source(),
            until: now + WATCH_TIME,
            seen: None,
        }
    }

    /// The newest new file, once it is fully written.
    fn look(&mut self) -> Option<(PathBuf, Stamp)> {
        let newest = csv_files(&self.folder)
            .into_iter()
            .filter(|(path, stamp)| self.known.get(path.as_os_str()) != Some(stamp))
            .max_by_key(|(_, (_, modified))| *modified);
        if newest.is_some() && newest == self.seen {
            return newest;
        }
        self.seen = newest;
        None
    }
}

/// The last file read, to delete exactly this one.
pub struct ReadFile {
    pub path: PathBuf,
    salt: [u8; 16],
    digest: [u8; 32],
    /// Its passwords are in the vault: it can go.
    pub spent: bool,
}

impl ReadFile {
    pub fn new(path: PathBuf, bytes: &[u8], spent: bool) -> Self {
        let salt = crypto::random_bytes::<16>();
        Self {
            path,
            digest: digest(&salt, bytes),
            salt,
            spent,
        }
    }

    /// Deletes the file for good. Refused when it was not imported or has changed since.
    pub fn delete(&self) -> Result<(), SessionError> {
        let same = self.spent
            && files::read(&self.path, MAX_FILE_BYTES)
                .is_ok_and(|bytes| digest(&self.salt, &bytes) == self.digest);
        if !same {
            return Err(SessionError::DeleteFailed);
        }
        fs::remove_file(&self.path).map_err(|_| SessionError::DeleteFailed)
    }
}

fn digest(salt: &[u8; 16], bytes: &[u8]) -> [u8; 32] {
    let mut hasher = Sha256::new();
    hasher.update(salt);
    hasher.update(bytes);
    hasher.finalize().into()
}

/// One look. `Ok(None)`: nothing yet. `NotFound`: nobody is waiting for a file any more. The wait
/// ends when the file is found, after [`WATCH_TIME`], or when `stage` says that the vault is locked.
pub fn look(
    watch: &mut Option<Watch>,
    now: Instant,
    stage: impl FnOnce(&[u8], CsvSource) -> Result<CsvPreview, SessionError>,
) -> Result<Option<(ReadFile, CsvPreview)>, SessionError> {
    let Some(waiting) = watch.as_mut().filter(|waiting| now < waiting.until) else {
        *watch = None;
        return Err(SessionError::NotFound);
    };
    let Some((path, stamp)) = waiting.look() else {
        return Ok(None);
    };
    // Still held by the browser: the next look tries again.
    let Ok(bytes) = files::read(&path, MAX_FILE_BYTES) else {
        return Ok(None);
    };
    match stage(&bytes, waiting.source) {
        Ok(preview) => {
            *watch = None;
            let file = ReadFile::new(path, &bytes, preview.new_entries == 0);
            Ok(Some((file, preview)))
        }
        Err(SessionError::InvalidFile) => {
            waiting.known.insert(path.into_os_string(), stamp);
            Ok(None)
        }
        Err(error) => {
            *watch = None;
            Err(error)
        }
    }
}

/// Text values that Windows keeps about programs.
#[cfg(windows)]
mod registry {
    use windows::Win32::System::Registry::{
        HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ, RegGetValueW,
    };
    use windows::core::{HSTRING, PCWSTR};

    /// Default value of a key of `Software`: the person's own, then the computer's.
    pub fn values(key: &str) -> Vec<String> {
        let key = HSTRING::from(format!(r"Software\{key}"));
        [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE]
            .into_iter()
            .filter_map(|root| {
                let mut text = [0u16; 1024];
                let mut bytes = size_of_val(&text) as u32;
                // SAFETY: the buffer is as long as Windows is told.
                let read = unsafe {
                    RegGetValueW(
                        root,
                        &key,
                        PCWSTR::null(),
                        RRF_RT_REG_SZ,
                        None,
                        Some(text.as_mut_ptr().cast()),
                        Some(&mut bytes),
                    )
                };
                read.ok().ok()?;
                let text = String::from_utf16_lossy(&text[..bytes as usize / 2]);
                Some(text.trim_end_matches('\0').to_owned())
            })
            .collect()
    }
}

/// Only Windows for now.
#[cfg(not(windows))]
mod registry {
    pub fn values(_key: &str) -> Vec<String> {
        Vec::new()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::transfer;
    use tempfile::{TempDir, tempdir};

    const CHROME: &[u8] = b"name,url,username,password\na,https://a.test,alice,pw-a\n";
    const FIREFOX: &[u8] = b"\"url\",\"username\",\"password\",\"httpRealm\",\"formActionOrigin\",\"guid\",\"timeCreated\",\"timeLastUsed\",\"timePasswordChanged\"\n\"https://a.test\",\"alice\",\"pw\",,\"\",\"{1}\",\"1\",\"1\",\"1\"\n";

    fn stage(bytes: &[u8], source: CsvSource) -> Result<CsvPreview, SessionError> {
        let parsed = transfer::parse_csv(bytes, 0)?;
        if parsed.source != source {
            return Err(SessionError::InvalidFile);
        }
        Ok(CsvPreview {
            source,
            new_entries: parsed.entries.len(),
            duplicates: 0,
            rejected: parsed.rejected,
        })
    }

    fn found(watch: &mut Option<Watch>) -> Option<String> {
        look(watch, Instant::now(), stage)
            .unwrap()
            .map(|(file, _)| files::name(&file.path))
    }

    fn waiting(dir: &TempDir, browser: Browser) -> Option<Watch> {
        Some(Watch::start(dir.path().into(), browser, Instant::now()))
    }

    #[test]
    fn only_the_expected_program_is_accepted() {
        let dir = tempdir().unwrap();
        let exe = dir.path().join("Chrome.exe");
        fs::write(&exe, b"").unwrap();
        let path = exe.to_str().unwrap();
        for value in [
            path.to_owned(),
            format!("\"{path}\""),
            format!("\"{path}\" --flag"),
        ] {
            assert_eq!(
                program_in(&value, "chrome.exe"),
                Some(exe.clone()),
                "{value}"
            );
        }
        let absent = dir.path().join("absent").join("chrome.exe");
        for value in ["", "\"", "chrome.exe", absent.to_str().unwrap()] {
            assert_eq!(program_in(value, "chrome.exe"), None, "{value}");
        }
        assert_eq!(program_in(path, "msedge.exe"), None);
        assert_eq!(program_in(dir.path().to_str().unwrap(), "chrome.exe"), None);
    }

    #[test]
    fn names_are_those_of_the_interface() {
        let names = serde_json::to_string(&Browser::ALL).unwrap();
        assert_eq!(
            names,
            r#"["chrome","edge","brave","opera","operagx","firefox"]"#
        );
        assert!(serde_json::from_str::<Browser>("\"cmd.exe\"").is_err());
        for browser in Browser::ALL {
            assert_eq!(browser.opens_page(), browser.page().starts_with("about:"));
        }
    }

    #[test]
    fn a_new_file_is_taken_once_it_no_longer_changes() {
        let dir = tempdir().unwrap();
        fs::write(dir.path().join("old.csv"), CHROME).unwrap();
        let mut watch = waiting(&dir, Browser::Edge);
        assert_eq!(found(&mut watch), None);
        assert_eq!(found(&mut watch), None, "there before");
        let new = dir.path().join("Chrome Passwords.CSV");
        fs::write(&new, &CHROME[..30]).unwrap();
        assert_eq!(found(&mut watch), None, "just appeared");
        fs::write(&new, CHROME).unwrap();
        assert_eq!(found(&mut watch), None, "still changing");
        assert_eq!(found(&mut watch).as_deref(), Some("Chrome Passwords.CSV"));
        assert!(watch.is_none(), "the wait is over");
        assert!(matches!(
            look(&mut watch, Instant::now(), stage),
            Err(SessionError::NotFound)
        ));
    }

    #[test]
    fn a_file_written_again_is_new() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("passwords.csv");
        fs::write(&path, b"x").unwrap();
        let mut watch = waiting(&dir, Browser::Chrome);
        fs::write(&path, CHROME).unwrap();
        assert_eq!(found(&mut watch), None);
        assert_eq!(found(&mut watch).as_deref(), Some("passwords.csv"));
    }

    #[test]
    fn other_files_are_left_alone() {
        let dir = tempdir().unwrap();
        let mut watch = waiting(&dir, Browser::Firefox);
        fs::write(dir.path().join("accounts.csv"), b"date,amount\n1,2\n").unwrap();
        fs::write(dir.path().join("chrome.csv"), CHROME).unwrap();
        fs::write(dir.path().join("empty.csv"), b"").unwrap();
        fs::write(dir.path().join("logins.csv.part"), FIREFOX).unwrap();
        fs::create_dir(dir.path().join("folder.csv")).unwrap();
        for _ in 0..8 {
            assert_eq!(found(&mut watch), None);
        }
        fs::write(dir.path().join("logins.csv"), FIREFOX).unwrap();
        let names: Vec<_> = (0..4)
            .map_while(|_| Some(found(&mut watch)))
            .flatten()
            .take(1)
            .collect();
        assert_eq!(names, ["logins.csv"]);
    }

    #[test]
    fn the_wait_ends_with_time_or_a_locked_vault() {
        let dir = tempdir().unwrap();
        let start = Instant::now();
        let mut watch = Some(Watch::start(dir.path().into(), Browser::Chrome, start));
        assert!(
            look(
                &mut watch,
                start + WATCH_TIME - Duration::from_secs(1),
                stage
            )
            .is_ok()
        );
        assert!(matches!(
            look(&mut watch, start + WATCH_TIME, stage),
            Err(SessionError::NotFound)
        ));
        assert!(watch.is_none());

        let mut watch = waiting(&dir, Browser::Chrome);
        fs::write(dir.path().join("a.csv"), CHROME).unwrap();
        assert_eq!(found(&mut watch), None);
        let locked = look(&mut watch, Instant::now(), |_, _| Err(SessionError::Locked));
        assert!(matches!(locked, Err(SessionError::Locked)));
        assert!(watch.is_none());
    }

    #[test]
    fn a_missing_folder_is_not_an_error() {
        let dir = tempdir().unwrap();
        let folder = dir.path().join("absent");
        let mut watch = Some(Watch::start(folder, Browser::Chrome, Instant::now()));
        assert_eq!(found(&mut watch), None);
    }

    #[test]
    fn only_the_file_that_was_imported_is_deleted() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("a.csv");
        fs::write(&path, CHROME).unwrap();
        let mut file = ReadFile::new(path.clone(), CHROME, false);
        assert!(
            matches!(file.delete(), Err(SessionError::DeleteFailed)),
            "not imported"
        );
        file.spent = true;
        fs::write(&path, FIREFOX).unwrap();
        assert!(
            matches!(file.delete(), Err(SessionError::DeleteFailed)),
            "changed"
        );
        assert!(path.exists());
        fs::write(&path, CHROME).unwrap();
        file.delete().unwrap();
        assert!(!path.exists());
        assert!(
            matches!(file.delete(), Err(SessionError::DeleteFailed)),
            "gone"
        );
    }
}
