//! Persisted user preferences (appearance, window style, close behaviour, auto-lock and
//! clipboard delays). Loading never fails: unknown or malformed values fall back to defaults.

use crate::dto::{PreferencesDto, SessionError};
use serde::{Deserialize, Deserializer, Serialize};
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use tauri::{AppHandle, Manager};

/// How the main window is drawn: translucent (acrylic / vibrancy) or plain.
#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum WindowStyle {
    Transparent,
    Opaque,
}

impl WindowStyle {
    /// Most reliable style per platform: transparency is fragile on some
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

#[derive(Serialize, Deserialize, Default, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Theme {
    #[default]
    System,
    Light,
    Dark,
}

#[derive(Serialize, Deserialize, Default, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Accent {
    #[default]
    Blue,
    Graphite,
    Green,
    Orange,
    Red,
    Pink,
    Teal,
}

#[derive(Serialize, Deserialize, Default, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum Background {
    #[default]
    Default,
    Mist,
    Slate,
    Sand,
    Forest,
    Dawn,
}

/// Look of the title bar buttons (macOS keeps its native ones).
#[derive(Serialize, Deserialize, Default, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum WindowButtons {
    #[default]
    Windows,
    Apple,
}

/// What the close button does: quit the app or hide it in the notification area.
#[derive(Serialize, Deserialize, Default, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum CloseBehavior {
    #[default]
    Quit,
    Hide,
}

#[derive(Serialize, Deserialize, Default, Clone, Debug, PartialEq, Eq)]
pub struct Preferences {
    #[serde(default, deserialize_with = "lenient")]
    pub theme: Option<Theme>,
    #[serde(default, deserialize_with = "lenient")]
    pub accent: Option<Accent>,
    #[serde(default, deserialize_with = "lenient")]
    pub background: Option<Background>,
    #[serde(default, deserialize_with = "lenient")]
    pub window_buttons: Option<WindowButtons>,
    #[serde(default, deserialize_with = "lenient")]
    pub close_behavior: Option<CloseBehavior>,
    #[serde(default, deserialize_with = "lenient")]
    pub lock_on_minimize: Option<bool>,
    #[serde(default, deserialize_with = "lenient")]
    pub window_style: Option<WindowStyle>,
    /// Inactivity delay before the vault locks itself. `None` or 0 means the default.
    #[serde(default, deserialize_with = "lenient")]
    pub auto_lock_minutes: Option<u32>,
    /// Delay before a copied secret is cleared from the clipboard. `None` or 0 means the default.
    #[serde(default, deserialize_with = "lenient")]
    pub clipboard_clear_seconds: Option<u32>,
    /// Fill passwords in the browser. Changed by `set_browser_fill` only.
    #[serde(default, deserialize_with = "lenient")]
    pub browser_fill: Option<bool>,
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

/// Auto-lock delays (minutes) and clipboard clearing delays (seconds) the UI offers and
/// `update_preferences` accepts. A stored in-bounds value outside these still loads.
pub const AUTO_LOCK_CHOICES: [u32; 7] = [1, 2, 5, 10, 15, 30, 60];
pub const CLIPBOARD_CLEAR_CHOICES: [u32; 4] = [10, 30, 60, 120];

/// The choice closest to `value` (the lower one on a tie).
fn nearest(choices: &[u32], value: u32) -> u32 {
    choices
        .iter()
        .copied()
        .min_by_key(|c| c.abs_diff(value))
        .unwrap_or(value)
}

impl Preferences {
    pub fn to_dto(&self) -> PreferencesDto {
        PreferencesDto {
            theme: self.theme.unwrap_or_default(),
            accent: self.accent.unwrap_or_default(),
            background: self.background.unwrap_or_default(),
            window_style: self.window_style_or_default(),
            window_buttons: self.window_buttons.unwrap_or_default(),
            close_behavior: self.close_behavior.unwrap_or_default(),
            lock_on_minimize: self.lock_on_minimize.unwrap_or(false),
            // The UI only offers the choice lists: show the nearest one (the real delay is
            // unchanged until the user picks a value).
            auto_lock_minutes: nearest(
                &AUTO_LOCK_CHOICES,
                u32::try_from(self.auto_lock_after().as_secs() / 60)
                    .unwrap_or(DEFAULT_AUTO_LOCK_MINUTES),
            ),
            clipboard_clear_seconds: nearest(
                &CLIPBOARD_CLEAR_CHOICES,
                u32::try_from(self.clipboard_clear_after().as_secs())
                    .unwrap_or(DEFAULT_CLIPBOARD_CLEAR_SECONDS),
            ),
        }
    }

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

/// One field of a patch: absent (or null), present but invalid, or a valid value.
#[derive(Debug, Default, PartialEq, Eq)]
pub enum Field<T> {
    #[default]
    Absent,
    Invalid,
    Value(T),
}

impl<'de, T: serde::de::DeserializeOwned> Deserialize<'de> for Field<T> {
    fn deserialize<D: Deserializer<'de>>(deserializer: D) -> Result<Self, D::Error> {
        let value = serde_json::Value::deserialize(deserializer)?;
        if value.is_null() {
            return Ok(Field::Absent);
        }
        Ok(serde_json::from_value(value).map_or(Field::Invalid, Field::Value))
    }
}

impl<T: Copy> Field<T> {
    fn validated(&self, valid: impl FnOnce(&T) -> bool) -> Result<Option<T>, SessionError> {
        match self {
            Field::Absent => Ok(None),
            Field::Value(v) if valid(v) => Ok(Some(*v)),
            _ => Err(SessionError::InvalidInput),
        }
    }
}

/// Partial update sent by the front. Window style is not part of it: it keeps its own
/// "restart to apply" command (`set_window_style`).
#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PreferencesPatch {
    #[serde(default)]
    pub theme: Field<Theme>,
    #[serde(default)]
    pub accent: Field<Accent>,
    #[serde(default)]
    pub background: Field<Background>,
    #[serde(default)]
    pub window_buttons: Field<WindowButtons>,
    #[serde(default)]
    pub close_behavior: Field<CloseBehavior>,
    #[serde(default)]
    pub lock_on_minimize: Field<bool>,
    #[serde(default)]
    pub auto_lock_minutes: Field<u32>,
    #[serde(default)]
    pub clipboard_clear_seconds: Field<u32>,
}

impl Preferences {
    /// Validates the whole patch first, then applies it: an invalid patch changes nothing.
    pub fn apply(&mut self, patch: &PreferencesPatch) -> Result<(), SessionError> {
        let theme = patch.theme.validated(|_| true)?;
        let accent = patch.accent.validated(|_| true)?;
        let background = patch.background.validated(|_| true)?;
        let window_buttons = patch.window_buttons.validated(|_| true)?;
        let close_behavior = patch.close_behavior.validated(|_| true)?;
        let lock_on_minimize = patch.lock_on_minimize.validated(|_| true)?;
        let minutes = patch
            .auto_lock_minutes
            .validated(|m| AUTO_LOCK_CHOICES.contains(m))?;
        let seconds = patch
            .clipboard_clear_seconds
            .validated(|s| CLIPBOARD_CLEAR_CHOICES.contains(s))?;
        self.theme = theme.or(self.theme);
        self.accent = accent.or(self.accent);
        self.background = background.or(self.background);
        self.window_buttons = window_buttons.or(self.window_buttons);
        self.close_behavior = close_behavior.or(self.close_behavior);
        self.lock_on_minimize = lock_on_minimize.or(self.lock_on_minimize);
        self.auto_lock_minutes = minutes.or(self.auto_lock_minutes);
        self.clipboard_clear_seconds = seconds.or(self.clipboard_clear_seconds);
        Ok(())
    }
}

/// Serializes every load-modify-save of the preferences file in this process.
static PREFS_LOCK: Mutex<()> = Mutex::new(());

fn lock_prefs() -> MutexGuard<'static, ()> {
    // The guarded data is `()`: a poisoned lock is still safe to use.
    PREFS_LOCK.lock().unwrap_or_else(PoisonError::into_inner)
}

/// Loads, applies the patch and writes atomically (under the process-wide lock). Returns the
/// saved preferences.
pub fn update_file(path: &Path, patch: &PreferencesPatch) -> Result<Preferences, SessionError> {
    let _guard = lock_prefs();
    let mut prefs = load(path);
    prefs.apply(patch)?;
    save(path, &prefs).map_err(|_| SessionError::SaveFailed)?;
    Ok(prefs)
}

/// Persists the window style, under the same lock as `update_file`.
pub fn set_window_style_file(path: &Path, style: WindowStyle) -> std::io::Result<()> {
    let _guard = lock_prefs();
    let mut prefs = load(path);
    prefs.window_style = Some(style);
    save(path, &prefs)
}

/// Persists the browser option, under the same lock as `update_file`.
pub fn set_browser_fill_file(path: &Path, enabled: bool) -> std::io::Result<()> {
    let _guard = lock_prefs();
    let mut prefs = load(path);
    prefs.browser_fill = Some(enabled);
    save(path, &prefs)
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
    // The test mode never reads nor writes the real preferences.
    #[cfg(feature = "admin-test")]
    if let Ok(dir) = crate::data_dir(app) {
        return dir.join("preferences.json");
    }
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
    fn browser_fill_is_off_until_chosen_and_changes_nothing_else() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        fs::write(&path, r#"{"accent":"green","browser_fill":"yes"}"#).unwrap();
        assert_eq!(load(&path).browser_fill, None);
        set_browser_fill_file(&path, true).unwrap();
        assert_eq!(load(&path).browser_fill, Some(true));
        assert_eq!(load(&path).accent, Some(Accent::Green));
    }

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
    fn preferences_defaults() {
        let dto = Preferences::default().to_dto();
        assert_eq!(dto.theme, Theme::System);
        assert_eq!(dto.accent, Accent::Blue);
        assert_eq!(dto.background, Background::Default);
        assert_eq!(dto.window_style, WindowStyle::platform_default());
        assert_eq!(dto.close_behavior, CloseBehavior::Quit);
        assert!(!dto.lock_on_minimize);
        assert_eq!(dto.auto_lock_minutes, 5);
        assert_eq!(dto.clipboard_clear_seconds, 30);
        let json = serde_json::to_value(dto).unwrap();
        assert_eq!(json["closeBehavior"], "quit");
        assert_eq!(json["lockOnMinimize"], false);
        assert_eq!(json["autoLockMinutes"], 5);
    }

    #[test]
    fn corrupt_or_old_preferences_fall_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        for text in [
            "{not json",
            "",
            "[]",
            r#"{"theme":"neon","accent":"violet","background":3,"close_behavior":"explode","lock_on_minimize":"yes"}"#,
            r#"{"window_style":"opaque","auto_lock_minutes":15,"clipboard_clear_seconds":60}"#,
        ] {
            fs::write(&path, text).unwrap();
            let dto = load(&path).to_dto();
            assert_eq!(dto.theme, Theme::System, "{text}");
            assert_eq!(dto.accent, Accent::Blue, "{text}");
            assert_eq!(dto.background, Background::Default, "{text}");
            assert_eq!(dto.close_behavior, CloseBehavior::Quit, "{text}");
            assert!(!dto.lock_on_minimize, "{text}");
        }
        // The last file is a phase 6 file: it keeps its values.
        let dto = load(&path).to_dto();
        assert_eq!(dto.window_style, WindowStyle::Opaque);
        assert_eq!(dto.auto_lock_minutes, 15);
        assert_eq!(dto.clipboard_clear_seconds, 60);
    }

    fn patch(json: &str) -> PreferencesPatch {
        serde_json::from_str(json).unwrap()
    }

    #[test]
    fn update_preferences_validates_and_persists() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        let dto = update_file(
            &path,
            &patch(
                r#"{"theme":"dark","accent":"teal","background":"dawn","closeBehavior":"hide","lockOnMinimize":true,"autoLockMinutes":15,"clipboardClearSeconds":120}"#,
            ),
        )
        .unwrap()
        .to_dto();
        assert_eq!(dto.theme, Theme::Dark);
        assert_eq!(dto.auto_lock_minutes, 15);
        // Read back from disk (atomic write, no temp file left).
        let back = load(&path).to_dto();
        assert_eq!(back, dto);
        assert_eq!(back.accent, Accent::Teal);
        assert_eq!(back.background, Background::Dawn);
        assert_eq!(back.close_behavior, CloseBehavior::Hide);
        assert!(back.lock_on_minimize);
        assert_eq!(back.clipboard_clear_seconds, 120);
        assert!(!path.with_extension("json.tmp").exists());

        // A partial patch only changes what it names.
        let dto = update_file(&path, &patch(r#"{"theme":"light"}"#))
            .unwrap()
            .to_dto();
        assert_eq!(dto.theme, Theme::Light);
        assert_eq!(dto.accent, Accent::Teal);

        // Invalid values are refused and leave the file untouched.
        let before = fs::read_to_string(&path).unwrap();
        for bad in [
            r#"{"autoLockMinutes":3}"#,
            r#"{"autoLockMinutes":0}"#,
            r#"{"clipboardClearSeconds":45}"#,
            r#"{"theme":"neon"}"#,
            r#"{"accent":7}"#,
            r#"{"lockOnMinimize":"yes"}"#,
            r#"{"theme":"dark","autoLockMinutes":3}"#,
        ] {
            let err = update_file(&path, &patch(bad)).unwrap_err();
            assert_eq!(err.code(), "invalid_input", "{bad}");
        }
        assert_eq!(fs::read_to_string(&path).unwrap(), before);
    }

    #[test]
    fn concurrent_writers_do_not_lose_settings() {
        for _ in 0..20 {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("preferences.json");
            let (p1, p2) = (path.clone(), path.clone());
            let a = std::thread::spawn(move || {
                update_file(&p1, &patch(r#"{"theme":"dark"}"#)).unwrap();
            });
            let b = std::thread::spawn(move || {
                set_window_style_file(&p2, WindowStyle::Transparent).unwrap();
            });
            a.join().unwrap();
            b.join().unwrap();
            let prefs = load(&path);
            assert_eq!(prefs.theme, Some(Theme::Dark));
            assert_eq!(prefs.window_style, Some(WindowStyle::Transparent));
        }
    }

    #[test]
    fn dto_snaps_stored_values_to_the_offered_choices() {
        let with = |m: Option<u32>, s: Option<u32>| {
            Preferences {
                auto_lock_minutes: m,
                clipboard_clear_seconds: s,
                ..Preferences::default()
            }
            .to_dto()
        };
        let d = with(Some(7), Some(45));
        assert_eq!(d.auto_lock_minutes, 5);
        assert_eq!(d.clipboard_clear_seconds, 30);
        let d = with(Some(100_000), Some(1));
        assert_eq!(d.auto_lock_minutes, 60);
        assert_eq!(d.clipboard_clear_seconds, 10);
        let d = with(Some(15), Some(120));
        assert_eq!((d.auto_lock_minutes, d.clipboard_clear_seconds), (15, 120));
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

    #[test]
    fn window_buttons_are_saved_and_read_back() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("preferences.json");
        assert_eq!(load(&path).to_dto().window_buttons, WindowButtons::Windows);
        let patch: PreferencesPatch = serde_json::from_str(r#"{"windowButtons":"apple"}"#).unwrap();
        update_file(&path, &patch).unwrap();
        assert_eq!(load(&path).to_dto().window_buttons, WindowButtons::Apple);
        let bad: PreferencesPatch = serde_json::from_str(r#"{"windowButtons":"linux"}"#).unwrap();
        assert!(update_file(&path, &bad).is_err());
        assert_eq!(load(&path).to_dto().window_buttons, WindowButtons::Apple);
        fs::write(&path, r#"{"window_buttons":"round","theme":"dark"}"#).unwrap();
        assert_eq!(load(&path).to_dto().window_buttons, WindowButtons::Windows);
        assert_eq!(load(&path).to_dto().theme, Theme::Dark);
    }
}
