//! Chiyo's native side: reads files and calls `git`, `gh` and `claude`. Nothing more.
//! Deciding what each thing means is up to the TypeScript in `src/domain`.

mod claude;
mod codex;
mod conversation;
mod factories;
mod fields;
mod json_file;
#[cfg(target_os = "macos")]
mod menu_bar;
mod projects;
mod pull_requests;
mod sessions;
mod shell;

use conversation::Page;
use projects::Project;
use sessions::{Found, RawSession};
use tauri::{AppHandle, Manager};

fn config_dir(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    app.path().app_config_dir().map_err(|e| e.to_string())
}

fn config_file(app: &AppHandle) -> Result<std::path::PathBuf, String> {
    Ok(config_dir(app)?.join("projects.json"))
}

#[tauri::command]
fn list_projects(app: AppHandle) -> Result<Vec<Project>, String> {
    projects::load(&config_file(&app)?)
}

#[tauri::command]
fn add_project(app: AppHandle, path: String) -> Result<Vec<Project>, String> {
    projects::add(&config_file(&app)?, &path)
}

#[tauri::command]
fn remove_project(app: AppHandle, path: String) -> Result<Vec<Project>, String> {
    projects::remove(&config_file(&app)?, &path)
}

#[tauri::command(async)]
fn load_factory(app: AppHandle, path: String) -> Result<Option<serde_json::Value>, String> {
    json_file::load(&factories::file(&config_dir(&app)?, &path))
}

#[tauri::command(async)]
fn save_factory(app: AppHandle, path: String, record: serde_json::Value) -> Result<bool, String> {
    factories::save(&factories::file(&config_dir(&app)?, &path), &record)
}

#[tauri::command(async)]
fn read_sessions(
    app: AppHandle,
    path: String,
    keep: Vec<String>,
) -> Result<Vec<RawSession>, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(sessions::read(&home, &path, &keep))
}

#[tauri::command(async)]
fn read_history(app: AppHandle, path: String) -> Result<Found, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(sessions::read_history(&home, &path))
}

#[tauri::command(async)]
fn read_tail(file: std::path::PathBuf) -> Result<Vec<String>, String> {
    sessions::tail(&file).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn read_further(file: std::path::PathBuf) -> Result<Vec<String>, String> {
    sessions::read_further(&file)
}

#[tauri::command(async)]
fn read_page(
    file: std::path::PathBuf,
    after: Option<u64>,
    before: Option<u64>,
) -> Result<Page, String> {
    conversation::read_page(&file, after, before).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn read_fields(
    file: std::path::PathBuf,
    marks: Vec<String>,
    fields: Vec<String>,
) -> Result<Vec<Vec<serde_json::Value>>, String> {
    fields::read(&file, &marks, &fields).map_err(|e| e.to_string())
}

#[tauri::command(async)]
fn read_claude_agents(app: AppHandle) -> Result<String, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    sessions::read_claude_agents(&home)
}

#[tauri::command(async)]
fn read_claude_limits(app: AppHandle) -> Result<String, String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    claude::read_limits(&home)
}

#[tauri::command(async)]
fn start_claude_session(
    path: String,
    prompt: String,
    model: Option<String>,
    effort: Option<String>,
) -> Result<String, String> {
    claude::start(&path, &prompt, model.as_deref(), effort.as_deref())
}

#[tauri::command(async)]
fn stop_claude_session(app: AppHandle, id: String) -> Result<(), String> {
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    claude::stop(&home, &id)
}

#[tauri::command(async)]
fn resume_claude_session(path: String, id: String, prompt: String) -> Result<String, String> {
    claude::resume(&path, &id, &prompt)
}

#[tauri::command(async)]
fn read_pull_requests(path: String) -> Result<String, String> {
    pull_requests::read(&path)
}

#[tauri::command(async)]
fn read_changes(path: String, base: String, commit: String) -> Result<String, String> {
    pull_requests::changes(&path, &base, &commit)
}

#[tauri::command(async)]
fn merge_pull_request(path: String, number: u32, commit: String) -> Result<(), String> {
    pull_requests::merge(&path, number, &commit)
}

/// How many items are waiting for the person. Only macOS has where to show it.
#[tauri::command]
fn show_waiting_count(app: AppHandle, count: u32) -> Result<(), String> {
    #[cfg(target_os = "macos")]
    menu_bar::show_count(&app, count).map_err(|e| e.to_string())?;
    #[cfg(not(target_os = "macos"))]
    let _ = (app, count);
    Ok(())
}

pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(target_os = "macos")]
    let builder = builder
        .setup(|app| Ok(menu_bar::setup(app)?))
        .on_window_event(|window, event| {
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                menu_bar::close_window(window);
            }
        });
    builder
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            list_projects,
            add_project,
            remove_project,
            load_factory,
            save_factory,
            read_sessions,
            read_history,
            read_tail,
            read_further,
            read_page,
            read_fields,
            read_claude_agents,
            read_claude_limits,
            start_claude_session,
            stop_claude_session,
            resume_claude_session,
            read_pull_requests,
            read_changes,
            merge_pull_request,
            show_waiting_count
        ])
        .build(tauri::generate_context!())
        .expect("Chiyo failed to open")
        .run(|_app, _event| {
            // A click on the Dock icon.
            #[cfg(target_os = "macos")]
            if let tauri::RunEvent::Reopen { .. } = _event {
                menu_bar::open_window(_app);
            }
        });
}
