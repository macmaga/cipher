//! Creation of the main window according to the chosen window style.

use crate::preferences::{Background, Preferences, Theme, WindowStyle};
use tauri::window::Color;
use tauri::{AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// `--window-bg` of `src/styles/tokens.css` (a test keeps both equal). Painted by the system
/// behind the page: before it loads, and on the strip a resize uncovers.
fn window_background(background: Background, dark: bool, style: WindowStyle) -> Color {
    // See-through: the system effect shows there. Without a colour, nothing ever clears the window
    // and Windows leaves plain white behind the page.
    if style == WindowStyle::Transparent {
        return Color(0, 0, 0, 0);
    }
    let (light_value, dark_value) = match background {
        Background::Default => (0xf5f5f7, 0x1e1e1e),
        Background::Mist => (0xeef2f6, 0x1c2127),
        Background::Slate => (0xe8ebee, 0x202429),
        Background::Sand => (0xf6f1e7, 0x24211c),
        Background::Forest => (0xedf3ee, 0x1a221c),
        Background::Dawn => (0xf8efea, 0x261f1c),
    };
    let [_, r, g, b] = u32::to_be_bytes(if dark { dark_value } else { light_value });
    Color(r, g, b, 255)
}

/// The pages of the app itself: `tauri://localhost`, `http://tauri.localhost` on Windows, and the
/// Vite server in development.
fn is_own_page(url: &tauri::Url) -> bool {
    match url.host_str() {
        Some("localhost") => {
            url.scheme() == "tauri" || (cfg!(debug_assertions) && url.scheme() == "http")
        }
        Some("tauri.localhost") => matches!(url.scheme(), "http" | "https"),
        _ => false,
    }
}

/// Theme forced on the window (`None`: the system one). The acrylic effect and native parts follow it.
fn native_theme(theme: Theme) -> Option<tauri::Theme> {
    match theme {
        Theme::System => None,
        Theme::Light => Some(tauri::Theme::Light),
        Theme::Dark => Some(tauri::Theme::Dark),
    }
}

/// Gives the native window the theme and the background of the page. Failures only cost looks.
pub fn apply_appearance(window: &WebviewWindow, prefs: &Preferences, style: WindowStyle) {
    let _ = window.set_theme(native_theme(prefs.theme.unwrap_or_default()));
    apply_background(window, prefs, style);
}

/// The background alone, for the current light or dark theme of the window.
pub fn apply_background(window: &WebviewWindow, prefs: &Preferences, style: WindowStyle) {
    let dark = window.theme().is_ok_and(|t| t == tauri::Theme::Dark);
    let color = window_background(prefs.background.unwrap_or_default(), dark, style);
    let _ = window.set_background_color(Some(color));
}

/// Windows replaces the acrylic of an inactive window with plain grey. Telling the window that its
/// frame is still active keeps the blur; the keyboard focus does not change.
pub fn keep_effect_when_inactive(window: &WebviewWindow, _: &Preferences, style: WindowStyle) {
    #[cfg(target_os = "windows")]
    if style == WindowStyle::Transparent
        && let Ok(hwnd) = window.hwnd()
    {
        use windows::Win32::Foundation::{LPARAM, WPARAM};
        use windows::Win32::UI::WindowsAndMessaging::{PostMessageW, WM_NCACTIVATE};
        // SAFETY: a plain message without pointers, to our own window. Posted, so that it comes
        // after the deactivation being handled.
        let _ = unsafe { PostMessageW(Some(hwnd), WM_NCACTIVATE, WPARAM(1), LPARAM(-1)) };
    }
    #[cfg(not(target_os = "windows"))]
    let _ = (window, style);
}

/// Builds the (initially hidden) main window; the front-end shows it once mounted.
pub fn create_main_window(
    app: &AppHandle,
    prefs: &Preferences,
    style: WindowStyle,
) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Cipher")
        // A link dropped on the window, for instance, must not replace the app by a web page.
        .on_navigation(is_own_page)
        .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny)
        // On by default: the web view would keep what is typed in the forms, on the disk.
        .general_autofill_enabled(false)
        .inner_size(1000.0, 650.0)
        .min_inner_size(760.0, 480.0)
        .visible(false)
        .shadow(true);

    #[cfg(not(target_os = "macos"))]
    let builder = builder.decorations(false);

    #[cfg(target_os = "macos")]
    let builder = builder
        .title_bar_style(tauri::TitleBarStyle::Overlay)
        .hidden_title(true)
        // Centred in the 32 px bar: seen on the screen kept by `release.yml`.
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 18.0));

    let builder = match style {
        // Hidden until the front is ready: `apply_appearance` below knows the system theme.
        WindowStyle::Opaque => builder.transparent(false),
        WindowStyle::Transparent => with_translucent_effect(builder.transparent(true)),
    };

    let window = builder
        .theme(native_theme(prefs.theme.unwrap_or_default()))
        .build()?;
    apply_appearance(&window, prefs, style);
    Ok(window)
}

#[cfg(target_os = "windows")]
fn with_translucent_effect<'a, M: tauri::Manager<tauri::Wry>>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    use tauri::window::{Effect, EffectsBuilder};
    // Acrylic blurs what is behind the window. Mica would only show the wallpaper's colour.
    builder.effects(EffectsBuilder::new().effect(Effect::Acrylic).build())
}

#[cfg(target_os = "macos")]
fn with_translucent_effect<'a, M: tauri::Manager<tauri::Wry>>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    use tauri::window::{Effect, EffectsBuilder};
    builder.effects(EffectsBuilder::new().effect(Effect::Sidebar).build())
}

// Linux has no reliable translucency: the style is forced to opaque upstream.
#[cfg(not(any(target_os = "windows", target_os = "macos")))]
fn with_translucent_effect<'a, M: tauri::Manager<tauri::Wry>>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    builder
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The value of `--window-bg` in the first rule whose selector is exactly `selector`.
    fn css_window_bg(selector: &str) -> Color {
        let css = include_str!("../../src/styles/tokens.css").replace("\r\n", "\n");
        let rule = css
            .split_once(&format!("\n{selector} {{"))
            .unwrap_or_else(|| panic!("{selector}"))
            .1;
        let hex = rule.split_once("--window-bg: #").unwrap().1;
        let part = |i: usize| u8::from_str_radix(&hex[i..i + 2], 16).unwrap();
        Color(part(0), part(2), part(4), 255)
    }

    #[test]
    fn native_background_matches_the_stylesheet() {
        for (background, name) in [
            (Background::Default, None),
            (Background::Mist, Some("mist")),
            (Background::Slate, Some("slate")),
            (Background::Sand, Some("sand")),
            (Background::Forest, Some("forest")),
            (Background::Dawn, Some("dawn")),
        ] {
            let tint = name.map_or(String::new(), |n| format!("[data-background=\"{n}\"]"));
            assert_eq!(
                window_background(background, false, WindowStyle::Opaque),
                css_window_bg(&format!(":root{tint}")),
                "{name:?} light"
            );
            assert_eq!(
                window_background(background, true, WindowStyle::Opaque),
                css_window_bg(&format!(":root[data-theme=\"dark\"]{tint}")),
                "{name:?} dark"
            );
        }
    }

    #[test]
    fn transparent_style_leaves_nothing_behind_the_page() {
        for dark in [false, true] {
            assert_eq!(
                window_background(Background::Mist, dark, WindowStyle::Transparent),
                Color(0, 0, 0, 0)
            );
        }
    }

    #[test]
    fn chosen_theme_wins_over_the_system_one() {
        assert_eq!(native_theme(Theme::Light), Some(tauri::Theme::Light));
        assert_eq!(native_theme(Theme::Dark), Some(tauri::Theme::Dark));
        assert_eq!(native_theme(Theme::System), None);
    }

    #[test]
    fn the_window_only_shows_its_own_pages() {
        for (url, own) in [
            ("tauri://localhost/index.html", true),
            ("http://tauri.localhost/", true),
            ("https://example.com/", false),
            ("http://tauri.localhost.example.com/", false),
            ("https://tauri.localhost@example.com/", false),
            ("file:///C:/x.html", false),
            ("data:text/html,x", false),
        ] {
            assert_eq!(is_own_page(&url.parse().unwrap()), own, "{url}");
        }
    }
}
