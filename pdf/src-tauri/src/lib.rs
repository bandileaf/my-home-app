mod ai;
mod sidecar;
mod meta_store;
#[cfg(windows)]
mod printing;
mod session;
mod system;
mod commands;
mod state;
mod external_open;
#[cfg(windows)]
mod clipboard_permission;
mod test_control;

use std::collections::HashMap;
use std::sync::{Arc, Mutex};
use tauri::{Emitter, Manager};
use state::AppState;
use test_control::run_test_control;
#[cfg(windows)]
use external_open::{external_open_subclass_proc, EXTERNAL_OPEN_SUBCLASS_ID};
use external_open::{is_detached, pick_pdf_args, read_start_position};
#[cfg(windows)]
use windows::Win32::UI::Shell::SetWindowSubclass;

pub fn run() {
    let app_dir = system::app_dir();
    let log_path = system::log_path(&app_dir);
    session::migrate(&app_dir);
    let session_path = session::path(&app_dir);
    let launch_args: Vec<String> = std::env::args().skip(1).collect();
    let detached = is_detached(&launch_args);
    let start_position = read_start_position(&launch_args);
    let mut loaded_session = session::load_or_init(&session_path);
    if detached {
        loaded_session.open_files.clear();
        loaded_session.active_file = None;
    }

    // First run (no ai_source saved yet) points at the bundled Claude
    // connector script next to the exe — still fully user-editable from
    // Settings afterward, e.g. to point at a company's own script.
    let default_ai_source = std::env::current_exe()
        .ok()
        .and_then(|p| p.parent().map(|p| p.to_path_buf()))
        .map(|dir| dir.join("Data").join("pdf").join("claude_connector.py").display().to_string())
        .unwrap_or_default();

    let launch_cwd = std::env::current_dir().map(|p| p.display().to_string()).unwrap_or_default();
    let launch_files = pick_pdf_args(&launch_args, &launch_cwd);

    system::log(&log_path, "*************** family_pdf starting ***************");
    system::log(&log_path, &format!("launch files: {}", launch_files.len()));
    system::log(&log_path, &format!("build: {}", env!("GIT_DESCRIBE")));

    {
        let lp = log_path.clone();
        std::panic::set_hook(Box::new(move |info| {
            system::log(&lp, &format!("PANIC: {}", info));
        }));
    }

    let mut builder = tauri::Builder::default().plugin(tauri_plugin_dialog::init());
    if !detached {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            for path in pick_pdf_args(&argv[1..], &cwd) {
                let _ = app.emit("menu-open-path", path);
            }
            if let Some(win) = app.get_webview_window("main") {
                let _ = win.unminimize();
                let _ = win.set_focus();
            }
        }));
    }
    builder
        .manage(Arc::new(AppState {
            docs: Mutex::new(HashMap::new()),
            passwords: Mutex::new(HashMap::new()),
            log_path: log_path.clone(),
            session_path: session_path.clone(),
            open_files: Mutex::new(loaded_session.open_files.clone()),
            launch_files: Mutex::new(launch_files),
            active_file: Mutex::new(loaded_session.active_file.clone()),
            mark_display: Mutex::new(loaded_session.mark_display.clone().unwrap_or_else(|| "icon".to_string())),
            closing_confirmed: Mutex::new(false),
            notes_sort: Mutex::new(loaded_session.notes_sort.clone().unwrap_or_else(|| "page".to_string())),
            bookmarks_sort: Mutex::new(loaded_session.bookmarks_sort.clone().unwrap_or_else(|| "page".to_string())),
            last_open_dir: Mutex::new(loaded_session.last_open_dir.clone()),
            activity_bar: Mutex::new(loaded_session.activity_bar.clone()),
            ai_executor: Mutex::new(loaded_session.ai_executor.clone().unwrap_or_else(|| "python".to_string())),
            ai_source: Mutex::new(loaded_session.ai_source.clone().unwrap_or(default_ai_source)),
            sidebar_visible: Mutex::new(loaded_session.sidebar_visible.unwrap_or(true)),
            ai_panel_open: Mutex::new(loaded_session.ai_panel_open.unwrap_or(false)),
            embedded_meta: Mutex::new(loaded_session.meta_store.as_deref() != Some("standard")),
            link_key: Mutex::new(loaded_session.link_key.clone().unwrap_or_else(|| "ControlLeft".to_string())),
            copy_key: Mutex::new(loaded_session.copy_key.clone().unwrap_or_else(|| "AltLeft".to_string())),
            meta_cache: Mutex::new(HashMap::new()),
            meta_dirty: Mutex::new(std::collections::HashSet::new()),
            meta_touched: Mutex::new(std::collections::HashSet::new()),
            pdf_dirty: Mutex::new(std::collections::HashSet::new()),
        }))
        .invoke_handler(tauri::generate_handler![
            commands::document::open_pdf,
            commands::document::render_page,
            commands::document::get_page_size,
            commands::document::get_outline,
            commands::document::search_pdf,
            commands::document::close_pdf,
            commands::document::print_pdf,
            commands::annotations::add_sticky_note,
            commands::document::save_pdf,
            commands::document::save_page_image,
            commands::ui_state::take_startup_state,
            commands::ui_state::set_session_tabs,
            commands::annotations::add_bookmark,
            commands::annotations::list_annotations,
            commands::annotations::delete_annotation,
            commands::annotations::update_annotation,
            commands::ui_state::set_mark_display,
            commands::ui_state::confirm_close,
            commands::ui_state::set_annotation_sort,
            commands::ui_state::set_last_open_dir,
            commands::ui_state::set_activity_bar,
            commands::annotations::add_highlight,
            commands::document::get_text_rects,
            commands::annotations::list_highlights,
            commands::annotations::delete_highlight,
            commands::annotations::add_drawing,
            commands::annotations::delete_object_at,
            commands::annotations::list_meta_marks,
            commands::ui_state::set_ai_executor,
            commands::ui_state::set_ai_source,
            commands::ui_state::set_meta_store,
            commands::ui_state::set_action_keys,
            commands::assistant::ask_ai,
            commands::embedded::set_chat_history,
            commands::embedded::get_chat_history,
            commands::embedded::delete_chat_history,
            commands::ui_state::set_sidebar_visible,
            commands::ui_state::set_ai_panel_open,
            commands::assistant::generate_outline,
            commands::embedded::get_custom_outline,
            commands::embedded::set_custom_outline,
            commands::embedded::delete_custom_outline,
            commands::detach::detach_tab,
            commands::merge::merge_pdfs,
            commands::extract::save_page_pdf,
            commands::links::list_page_links,
            commands::links::open_link,
            commands::select::select_page_text,
            commands::select::add_text_highlight,
            commands::select::locate_text_mark,
            commands::select::select_range_page,
            commands::select::copy_range_text,
            commands::textbox::list_text_boxes,
            commands::textbox::add_text_box,
            commands::textbox::update_text_box,
            commands::textbox::delete_text_box,
        ])
        .setup(move |app| {
            let main_window = tauri::WebviewWindowBuilder::new(app, "main", tauri::WebviewUrl::default())
                .title("Family PDF")
                .inner_size(1100.0, 760.0)
                .visible(start_position.is_none())
                .data_directory(get_webview_dir())
                .build()?;
            if let Some((x, y)) = start_position {
                let _ = main_window.set_position(tauri::PhysicalPosition::new(x - 80, y - 16));
                let _ = main_window.show();
            }

            #[cfg(windows)]
            {
                clipboard_permission::allow_clipboard(&main_window);
                if let Ok(hwnd) = main_window.hwnd() {
                    let handle_ptr = Box::into_raw(Box::new(app.handle().clone())) as usize;
                    unsafe {
                        let _ = SetWindowSubclass(hwnd, Some(external_open_subclass_proc), EXTERNAL_OPEN_SUBCLASS_ID, handle_ptr);
                    }
                }
            }

            // Writes the open tabs (order and active tab) and other session
            // state to session.toml at close time so the next launch can
            // restore them.
            let session_path_for_close = session_path.clone();
            let window_for_close = main_window.clone();
            main_window.on_window_event(move |event| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                    let app_state_check = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let confirmed = app_state_check.as_ref().map(|s| *s.closing_confirmed.lock().unwrap()).unwrap_or(true);
                    if !confirmed {
                        // Let the frontend check for unsaved changes (and prompt if
                        // there are any) before the window actually closes —
                        // confirm_close flips closing_confirmed and re-requests the
                        // close once that's resolved.
                        api.prevent_close();
                        let _ = window_for_close.emit("close-requested", ());
                        return;
                    }
                    let app_state = window_for_close.app_handle().try_state::<Arc<AppState>>();
                    let open_files = app_state.as_ref().map(|s| s.open_files.lock().unwrap().clone()).unwrap_or_default();
                    let active_file = app_state.as_ref().and_then(|s| s.active_file.lock().unwrap().clone());
                    let mark_display = app_state.as_ref().map(|s| s.mark_display.lock().unwrap().clone());
                    let notes_sort = app_state.as_ref().map(|s| s.notes_sort.lock().unwrap().clone());
                    let bookmarks_sort = app_state.as_ref().map(|s| s.bookmarks_sort.lock().unwrap().clone());
                    let last_open_dir = app_state.as_ref().and_then(|s| s.last_open_dir.lock().unwrap().clone());
                    let activity_bar = app_state.as_ref().map(|s| s.activity_bar.lock().unwrap().clone()).unwrap_or_default();
                    let ai_executor = app_state.as_ref().map(|s| s.ai_executor.lock().unwrap().clone());
                    let ai_source = app_state.as_ref().map(|s| s.ai_source.lock().unwrap().clone());
                    let sidebar_visible = app_state.as_ref().map(|s| *s.sidebar_visible.lock().unwrap());
                    let ai_panel_open = app_state.as_ref().map(|s| *s.ai_panel_open.lock().unwrap());
                    let meta_store = app_state.as_ref().map(|s| if *s.embedded_meta.lock().unwrap() { "embedded" } else { "standard" }.to_string());
                    let link_key = app_state.as_ref().map(|s| s.link_key.lock().unwrap().clone());
                    let copy_key = app_state.as_ref().map(|s| s.copy_key.lock().unwrap().clone());
                    if !detached {
                        session::save(&session_path_for_close, &session::Session {
                            open_files, active_file, mark_display,
                            notes_sort, bookmarks_sort, last_open_dir, activity_bar,
                            ai_executor, ai_source, sidebar_visible, ai_panel_open, meta_store, link_key, copy_key,
                        });
                    }
                }
            });

            let state_test_ctrl = app.state::<Arc<AppState>>().inner().clone();
            let handle_test_ctrl = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                run_test_control(state_test_ctrl, handle_test_ctrl).await;
            });

            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap_or_else(|e| {
            system::log(&log_path, &format!("fatal: {}", e));
        });
}

/// 모든 앱이 `<exe 폴더>\Cache\webview-data` 를 공유한다.
fn get_webview_dir() -> std::path::PathBuf {
    let exe = std::env::current_exe().unwrap_or_default();
    let dir = exe.parent().unwrap_or(std::path::Path::new(".")).join("Cache").join("webview-data");
    let _ = std::fs::create_dir_all(&dir);
    dir
}
