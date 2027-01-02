//! The icon in the macOS menu bar. It stays there after the window is closed.

use std::{thread, time::Duration};
use tauri::{
    App, AppHandle, Manager, Window,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};

const ID: &str = "main";
/// The animation takes about 0.7 s, and there is no event for its end.
const LEAVING_FULL_SCREEN: Duration = Duration::from_secs(1);

pub fn setup(app: &App) -> tauri::Result<()> {
    let open = MenuItem::with_id(app, "open", "Open Chiyo", true, None::<&str>)?;
    let quit = PredefinedMenuItem::quit(app, Some("Quit Chiyo"))?;
    TrayIconBuilder::with_id(ID)
        .icon_templated(tauri::include_image!("icons/menu-bar.png"))
        .tooltip("Chiyo")
        .menu(&Menu::with_items(app, &[&open, &quit])?)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            if event.id() == "open" {
                open_window(app);
            }
        })
        .on_tray_icon_event(|icon, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                open_window(icon.app_handle());
            }
        })
        .build(app)?;
    Ok(())
}

pub fn show_count(app: &AppHandle, count: u32) -> tauri::Result<()> {
    let title = (count > 0).then(|| count.to_string());
    app.tray_by_id(ID)
        .map_or(Ok(()), |icon| icon.set_title(title))
}

/// Only hides it: the page keeps reading, and the menu bar keeps the count.
pub fn close_window(window: &Window) {
    if !window.is_fullscreen().unwrap_or(false) {
        let _ = window.hide();
        return;
    }
    // Hidden in full screen, it would leave a black screen behind. Hidden before the animation
    // ends, macOS would show it again.
    let _ = window.set_fullscreen(false);
    let window = window.clone();
    thread::spawn(move || {
        thread::sleep(LEAVING_FULL_SCREEN);
        let _ = window.hide();
    });
}

pub fn open_window(app: &AppHandle) {
    if let Some(window) = app.get_webview_window("main") {
        let _ = window.unminimize();
        let _ = window.show();
        let _ = window.set_focus();
    }
}
