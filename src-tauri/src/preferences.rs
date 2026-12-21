//! Persisted user preferences (window style for now).

use serde::{Deserialize, Deserializer, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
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
    #[serde(default, deserialize_with = "lenient_window_style")]
    pub window_style: Option<WindowStyle>,
}

impl Preferences {
    pub fn window_style_or_default(&self) -> WindowStyle {
        self.window_style
            .unwrap_or_else(WindowStyle::platform_default)
    }
}

/// Unknown or malformed values become `None` instead of failing the whole file.
fn lenient_window_style<'de, D>(deserializer: D) -> Result<Option<WindowStyle>, D::Error>
where
    D: Deserializer<'de>,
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
    fn save_removes_temp_file_when_rename_fails() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        // A non-empty directory at the target makes the final rename fail.
        fs::create_dir_all(path.join("blocker")).unwrap();
        assert!(save(&path, &Preferences::default()).is_err());
        assert!(!path.with_extension("json.tmp").exists());
    }
}
