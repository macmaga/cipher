//! Creation of the main window according to the chosen window style.

use crate::preferences::WindowStyle;
use tauri::{AppHandle, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

/// Builds the (initially hidden) main window; the front-end shows it once mounted.
pub fn create_main_window(app: &AppHandle, style: WindowStyle) -> tauri::Result<WebviewWindow> {
    let builder = WebviewWindowBuilder::new(app, "main", WebviewUrl::default())
        .title("Cipher")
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
        .traffic_light_position(tauri::LogicalPosition::new(20.0, 10.0));

    let builder = match style {
        // Dark `--window-bg`: the scheme is unknown before creation; the front repaints once loaded.
        WindowStyle::Opaque => builder
            .transparent(false)
            .background_color(tauri::window::Color(30, 30, 30, 255)),
        WindowStyle::Transparent => with_translucent_effect(builder.transparent(true)),
    };

    builder.build()
}

#[cfg(target_os = "windows")]
fn with_translucent_effect<'a, M: tauri::Manager<tauri::Wry>>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, M>,
) -> WebviewWindowBuilder<'a, tauri::Wry, M> {
    use tauri::window::{Effect, EffectsBuilder};
    builder.effects(EffectsBuilder::new().effect(Effect::Mica).build())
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
