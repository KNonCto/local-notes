use std::fs;
use std::path::PathBuf;
use std::time::UNIX_EPOCH;

use tauri::menu::{Menu, MenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Manager, WindowEvent};
use tauri_plugin_opener::OpenerExt;
use tauri_plugin_window_state::{AppHandleExt, StateFlags};

const NOTES_FILE: &str = "notes.md";

/// Remember size and position, but not visibility: the widget always starts visible.
fn state_flags() -> StateFlags {
    StateFlags::all() & !StateFlags::VISIBLE
}

/// %APPDATA%\desktop-notes\notes.md
fn notes_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app
        .path()
        .data_dir()
        .map_err(|e| e.to_string())?
        .join("desktop-notes");
    fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    Ok(dir.join(NOTES_FILE))
}

fn mtime_of(path: &PathBuf) -> u64 {
    fs::metadata(path)
        .and_then(|m| m.modified())
        .ok()
        .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

#[derive(serde::Serialize)]
struct LoadResult {
    content: String,
    mtime: u64,
}

#[tauri::command]
fn load_notes(app: AppHandle) -> Result<LoadResult, String> {
    let path = notes_path(&app)?;
    if !path.exists() {
        return Ok(LoadResult { content: String::new(), mtime: 0 });
    }
    let content = fs::read_to_string(&path).map_err(|e| e.to_string())?;
    Ok(LoadResult { content, mtime: mtime_of(&path) })
}

/// Writes to a temp file first, keeps the previous version as notes.md.bak,
/// then swaps the temp file in. Returns the new modification time.
#[tauri::command]
fn save_notes(app: AppHandle, content: String) -> Result<u64, String> {
    let path = notes_path(&app)?;
    let tmp = path.with_extension("md.tmp");
    let bak = path.with_extension("md.bak");
    fs::write(&tmp, content).map_err(|e| e.to_string())?;
    if path.exists() {
        let _ = fs::copy(&path, &bak);
    }
    fs::rename(&tmp, &path).map_err(|e| e.to_string())?;
    Ok(mtime_of(&path))
}

#[tauri::command]
fn notes_mtime(app: AppHandle) -> Result<u64, String> {
    Ok(mtime_of(&notes_path(&app)?))
}

#[tauri::command]
fn open_notes_file(app: AppHandle) -> Result<(), String> {
    let path = notes_path(&app)?;
    if !path.exists() {
        fs::write(&path, "").map_err(|e| e.to_string())?;
    }
    app.opener()
        .open_path(path.to_string_lossy(), None::<&str>)
        .map_err(|e| e.to_string())
}

/// Whether the (primary) mouse button is held down right now, anywhere on screen.
/// Used to wait until a window drag ends before snapping it to an edge.
#[tauri::command]
fn mouse_down() -> bool {
    #[cfg(windows)]
    unsafe {
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_LBUTTON, VK_RBUTTON};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetSystemMetrics, SM_SWAPBUTTON};
        // GetAsyncKeyState reads the physical buttons: with swapped buttons, the primary one is the right.
        let key = if GetSystemMetrics(SM_SWAPBUTTON) != 0 { VK_RBUTTON } else { VK_LBUTTON };
        (GetAsyncKeyState(key as i32) as u16 & 0x8000) != 0
    }
    #[cfg(not(windows))]
    false
}

fn show_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        let _ = w.unminimize();
        let _ = w.show();
        let _ = w.set_focus();
    }
}

fn toggle_main(app: &AppHandle) {
    if let Some(w) = app.get_webview_window("main") {
        if w.is_visible().unwrap_or(false) {
            let _ = w.hide();
        } else {
            show_main(app);
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        // Must be registered first: a second launch just brings the widget back.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| show_main(app)))
        .plugin(tauri_plugin_autostart::Builder::new().build())
        .plugin(tauri_plugin_window_state::Builder::new()
                .with_state_flags(state_flags())
                .build())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            load_notes,
            save_notes,
            notes_mtime,
            open_notes_file,
            mouse_down
        ])
        .setup(|app| {
            let show = MenuItem::with_id(app, "show", "Mostrar / ocultar", true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", "Salir", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;

            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .tooltip("Notas")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => toggle_main(app),
                    "quit" => {
                        let _ = app.save_window_state(state_flags());
                        app.exit(0);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        // A click always brings the widget to the front (even if it was
                        // just behind other windows); hiding is done with its ✕ or the menu.
                        show_main(tray.app_handle());
                    }
                })
                .build(app)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            // Closing (Alt+F4) only hides the widget; "Salir" in the tray quits.
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.app_handle().save_window_state(state_flags());
                let _ = window.hide();
            }
        })
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
