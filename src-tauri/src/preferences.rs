//! Persisted user preferences (window style, auto-lock delay, clipboard clearing delay).

use serde::{Deserialize, Deserializer, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// How the main window is drawn: translucent (Mica / vibrancy) or plain.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum WindowStyle {
    Transparent,
    Opaque,
}

impl WindowStyle {
    /// Most reliable style per platform: Mica transparency is fragile on some
    /// Windows setups and unsupported on Linux, vibrancy is native on macOS.
    pub fn platform_default() -> WindowStyle {
        if cfg!(target_os = "macos") {
            WindowStyle::Transparent
        } else {
            WindowStyle::Opaque
        }
    }

    /// The style actually applied: Linux has no reliable transparency.
    pub fn effective(self) -> WindowStyle {
        if cfg!(target_os = "linux") {
            WindowStyle::Opaque
        } else {
            self
        }
    }
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq, Eq)]
pub struct Preferences {
    #[serde(default, deserialize_with = "lenient")]
    pub window_style: Option<WindowStyle>,
    /// Inactivity delay before the vault locks itself. `None` or 0 means the default.
    #[serde(default, deserialize_with = "lenient")]
    pub auto_lock_minutes: Option<u32>,
    /// Delay before a copied secret is cleared from the clipboard. `None` or 0 means the default.
    #[serde(default, deserialize_with = "lenient")]
    pub clipboard_clear_seconds: Option<u32>,
}

/// Auto-lock delay used when the preference is missing or 0.
pub const DEFAULT_AUTO_LOCK_MINUTES: u32 = 5;
/// Longest accepted auto-lock delay (24 h).
pub const MAX_AUTO_LOCK_MINUTES: u32 = 1_440;
/// Clipboard clearing delay used when the preference is missing or 0.
pub const DEFAULT_CLIPBOARD_CLEAR_SECONDS: u32 = 30;
/// Accepted clipboard clearing delays (seconds).
pub const MIN_CLIPBOARD_CLEAR_SECONDS: u32 = 5;
pub const MAX_CLIPBOARD_CLEAR_SECONDS: u32 = 600;

impl Preferences {
    pub fn window_style_or_default(&self) -> WindowStyle {
        self.window_style
            .unwrap_or_else(WindowStyle::platform_default)
    }

    pub fn auto_lock_after(&self) -> Duration {
        let minutes = match self.auto_lock_minutes {
            None | Some(0) => DEFAULT_AUTO_LOCK_MINUTES,
            Some(m) => m.min(MAX_AUTO_LOCK_MINUTES),
        };
        Duration::from_secs(u64::from(minutes) * 60)
    }

    pub fn clipboard_clear_after(&self) -> Duration {
        let seconds = match self.clipboard_clear_seconds {
            None | Some(0) => DEFAULT_CLIPBOARD_CLEAR_SECONDS,
            Some(s) => s.clamp(MIN_CLIPBOARD_CLEAR_SECONDS, MAX_CLIPBOARD_CLEAR_SECONDS),
        };
        Duration::from_secs(u64::from(seconds))
    }
}

/// Unknown or malformed values become `None` instead of failing the whole file.
fn lenient<'de, D, T>(deserializer: D) -> Result<Option<T>, D::Error>
where
    D: Deserializer<'de>,
    T: serde::de::DeserializeOwned,
{
    let value = serde_json::Value::deserialize(deserializer)?;
    Ok(serde_json::from_value(value).ok())
}

/// Never fails: any problem yields the defaults.
pub fn load(path: &Path) -> Preferences {
    fs::read_to_string(path)
        .ok()
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default()
}

/// Writes a neighbouring temporary file then renames it over the target.
pub fn save(path: &Path, prefs: &Preferences) -> std::io::Result<()> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent)?;
    }
    let tmp = path.with_extension("json.tmp");
    let json = serde_json::to_string_pretty(prefs).map_err(std::io::Error::other)?;
    let mut file = fs::File::create(&tmp)?;
    file.write_all(json.as_bytes())?;
    file.sync_all()?;
    drop(file);
    fs::rename(&tmp, path).inspect_err(|_| {
        let _ = fs::remove_file(&tmp);
    })
}

pub fn preferences_path(app: &AppHandle) -> PathBuf {
    app.path()
        .app_config_dir()
        .unwrap_or_else(|_| PathBuf::from("."))
        .join("preferences.json")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    #[test]
    fn load_returns_defaults_when_file_missing() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(load(&dir.path().join("nope.json")), Preferences::default());
    }

    #[test]
    fn load_returns_defaults_when_file_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, "").unwrap();
        assert_eq!(load(&path), Preferences::default());
    }

    #[test]
    fn load_returns_defaults_when_file_corrupt() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, "{not json").unwrap();
        assert_eq!(load(&path), Preferences::default());
    }

    #[test]
    fn load_ignores_unknown_window_style() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, r#"{"window_style":"neon"}"#).unwrap();
        assert_eq!(load(&path).window_style, None);
    }

    #[test]
    fn save_then_load_roundtrips() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let prefs = Preferences {
            window_style: Some(WindowStyle::Transparent),
            ..Preferences::default()
        };
        save(&path, &prefs).unwrap();
        assert_eq!(load(&path).window_style, Some(WindowStyle::Transparent));
    }

    #[test]
    fn save_creates_missing_parent_directory() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a").join("b").join("preferences.json");
        save(&path, &Preferences::default()).unwrap();
        assert!(path.exists());
    }

    #[test]
    fn window_style_serializes_lowercase() {
        assert_eq!(
            serde_json::to_string(&WindowStyle::Transparent).unwrap(),
            "\"transparent\""
        );
    }

    #[cfg(target_os = "linux")]
    #[test]
    fn linux_effective_style_is_always_opaque() {
        assert_eq!(WindowStyle::Transparent.effective(), WindowStyle::Opaque);
    }

    #[test]
    fn auto_lock_defaults_to_five_minutes() {
        assert_eq!(
            Preferences::default().auto_lock_after(),
            Duration::from_secs(5 * 60)
        );
    }

    #[test]
    fn auto_lock_zero_means_default() {
        let prefs = Preferences {
            auto_lock_minutes: Some(0),
            ..Preferences::default()
        };
        assert_eq!(prefs.auto_lock_after(), Duration::from_secs(5 * 60));
    }

    #[test]
    fn auto_lock_is_capped() {
        let prefs = Preferences {
            auto_lock_minutes: Some(100_000),
            ..Preferences::default()
        };
        assert_eq!(prefs.auto_lock_after(), Duration::from_secs(1_440 * 60));
        let custom = Preferences {
            auto_lock_minutes: Some(15),
            ..Preferences::default()
        };
        assert_eq!(custom.auto_lock_after(), Duration::from_secs(15 * 60));
    }

    #[test]
    fn clear_delay_default_and_bounds() {
        let with = |v: Option<u32>| Preferences {
            clipboard_clear_seconds: v,
            ..Preferences::default()
        };
        let secs = Duration::from_secs;
        assert_eq!(with(None).clipboard_clear_after(), secs(30));
        assert_eq!(with(Some(0)).clipboard_clear_after(), secs(30));
        assert_eq!(with(Some(1)).clipboard_clear_after(), secs(5));
        assert_eq!(with(Some(5)).clipboard_clear_after(), secs(5));
        assert_eq!(with(Some(45)).clipboard_clear_after(), secs(45));
        assert_eq!(with(Some(600)).clipboard_clear_after(), secs(600));
        assert_eq!(with(Some(100_000)).clipboard_clear_after(), secs(600));

        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, r#"{"clipboard_clear_seconds":"soon"}"#).unwrap();
        assert_eq!(load(&path).clipboard_clear_seconds, None);
        fs::write(&path, r#"{"clipboard_clear_seconds":90}"#).unwrap();
        assert_eq!(load(&path).clipboard_clear_after(), secs(90));
    }

    #[test]
    fn old_preferences_file_still_loads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, r#"{"window_style":"opaque"}"#).unwrap();
        let prefs = load(&path);
        assert_eq!(prefs.window_style, Some(WindowStyle::Opaque));
        assert_eq!(prefs.auto_lock_minutes, None);
    }

    #[test]
    fn save_removes_temp_file_when_rename_fails() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        // A non-empty directory at the target makes the final rename fail.
        fs::create_dir_all(path.join("blocker")).unwrap();
        assert!(save(&path, &Preferences::default()).is_err());
        assert!(!path.with_extension("json.tmp").exists());
    }
}
