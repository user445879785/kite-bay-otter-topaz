// SOMA for Windows: a native window around the web app.
//
// SOMA is built into the app (frontendDist in tauri.conf.json), so it opens
// offline and depends on no website staying up. Updating means a new build.
// Data lives in this app's own WebView2 profile and syncs with the phone
// through Settings › Device sync.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, State, WebviewUrl, WebviewWindowBuilder};

/// WebView2's own defaults, which any extra browser argument would replace.
const WEBVIEW2_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Where the app used to load SOMA from. Everything it saved is still in this
/// app's WebView2 profile, filed under that address, and only a page at that
/// address can read it. Any page there will do, so this works whatever the
/// site itself now serves.
const OLD_ORIGIN: &str = "https://user445879785.github.io/kite-bay-otter-topaz/";
/// Written once the old data has been dealt with, so it is only offered once.
/// v3: the two builds before opened the window late, from inside the
/// recovery, and it froze; neither got as far as dealing with it.
const RECOVERED_MARKER: &str = "old-app-data-offered-v3";
/// How long the old address gets to answer before SOMA opens without it.
const RECOVERY_WAIT: Duration = Duration::from_secs(15);

/// The old address's localStorage as JSON, or "" when the page is not really
/// that address (offline, the error page) and storage cannot be read.
const READ_OLD_STORAGE: &str = r#"(() => {
  try {
    const out = {};
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      out[k] = localStorage.getItem(k);
    }
    return JSON.stringify(out);
  } catch (e) {
    return "";
  }
})()"#;

/// Where the recovery stands, as public/desktop-restore.html asks for it.
enum Recovery {
    /// Still reading the old address, or waiting on the question.
    Looking,
    /// Nothing to bring over, or no was the answer.
    Nothing,
    /// Yes was the answer: the old localStorage, as JSON.
    Take(String),
}

struct Restore {
    state: Mutex<Recovery>,
    marker: Option<PathBuf>,
}

impl Restore {
    fn settle(&self, to: Recovery) {
        let mut s = self.state.lock().unwrap();
        if matches!(*s, Recovery::Looking) {
            *s = to;
        }
    }

    fn mark(&self) {
        if let Some(m) = &self.marker {
            let _ = std::fs::create_dir_all(m.parent().unwrap_or(m));
            let _ = std::fs::write(m, "");
        }
    }
}

/// Asked by the first page on a recovery launch, until it is told what to do.
/// Handing the data over is what marks it done.
#[tauri::command]
fn old_data(restore: State<'_, Restore>) -> serde_json::Value {
    let mut s = restore.state.lock().unwrap();
    match std::mem::replace(&mut *s, Recovery::Nothing) {
        Recovery::Looking => {
            *s = Recovery::Looking;
            serde_json::json!({ "status": "looking" })
        }
        Recovery::Nothing => serde_json::json!({ "status": "none" }),
        Recovery::Take(data) => {
            restore.mark();
            serde_json::json!({ "status": "data", "data": data })
        }
    }
}

/// The window, with the same browser arguments every webview in the profile
/// must share.
fn with_args<'a>(
    builder: WebviewWindowBuilder<'a, tauri::Wry, AppHandle>,
) -> WebviewWindowBuilder<'a, tauri::Wry, AppHandle> {
    match std::env::var("SOMA_DEBUG_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
        Some(port) => builder.additional_browser_args(&format!(
            "{WEBVIEW2_DEFAULT_ARGS} --remote-debugging-port={port}"
        )),
        None => builder,
    }
}

/// What the old address held: Some(json) when it was read, None when it
/// could not be.
fn read_result(raw: &str) -> Option<String> {
    let text: String = serde_json::from_str(raw).ok()?;
    if text.is_empty() {
        return None;
    }
    Some(text)
}

/// What the old data holds, in a line a person can check before saying yes.
fn summary(old: &str) -> String {
    let n = |v: &serde_json::Value| match v {
        serde_json::Value::Array(a) => a.len(),
        serde_json::Value::Object(o) => o.len(),
        _ => 0,
    };
    let state = serde_json::from_str::<serde_json::Value>(old)
        .ok()
        .and_then(|d| d.get("soma-smart-coach-v1")?.as_str().map(str::to_owned))
        .and_then(|t| serde_json::from_str::<serde_json::Value>(&t).ok())
        .and_then(|v| v.get("state").cloned())
        .unwrap_or_default();
    format!(
        "{} projects, {} time entries, {} workouts, {} days of food",
        n(&state["projects"]),
        n(&state["timeEntries"]),
        n(&state["history"]),
        n(&state["nutrition"]),
    )
}

/// A plain Windows yes/no box, owned by no window and asked off the UI
/// thread, so neither waits on the other.
#[cfg(windows)]
fn ask(title: &str, text: &str) -> bool {
    #[link(name = "user32")]
    extern "system" {
        fn MessageBoxW(hwnd: *mut core::ffi::c_void, text: *const u16, caption: *const u16, kind: u32) -> i32;
    }
    let wide = |s: &str| s.encode_utf16().chain(Some(0)).collect::<Vec<u16>>();
    const MB_YESNO: u32 = 0x4;
    const MB_ICONQUESTION: u32 = 0x20;
    const MB_SETFOREGROUND: u32 = 0x10000;
    const MB_TOPMOST: u32 = 0x40000;
    const IDYES: i32 = 6;
    let (t, c) = (wide(text), wide(title));
    unsafe {
        MessageBoxW(core::ptr::null_mut(), t.as_ptr(), c.as_ptr(), MB_YESNO | MB_ICONQUESTION | MB_SETFOREGROUND | MB_TOPMOST) == IDYES
    }
}

#[cfg(not(windows))]
fn ask(_title: &str, _text: &str) -> bool {
    false
}

/// The old address's data has been read (or could not be): ask, and settle.
fn decide(app: &AppHandle, asking: &AtomicBool, raw: String) {
    let restore = app.state::<Restore>();
    let Some(old) = read_result(&raw) else {
        // Offline or the error page: SOMA opens without it, and it is tried
        // again next launch.
        restore.settle(Recovery::Nothing);
        return;
    };
    if !old.contains("soma-smart-coach-v1") {
        restore.mark();
        restore.settle(Recovery::Nothing);
        return;
    }
    // A copy kept beside your documents, whatever is chosen.
    if let Ok(docs) = app.path().document_dir() {
        let _ = std::fs::write(docs.join("SOMA old app data.json"), &old);
    }
    asking.store(true, Ordering::SeqCst);
    let yes = ask(
        "SOMA",
        &format!(
            "Your data from the old SOMA app was found on this PC:\n\n{}.\n\nBring it into this app? It replaces what is here now.\n\nA copy is saved as \"SOMA old app data.json\" in Documents either way.",
            summary(&old),
        ),
    );
    if yes {
        restore.settle(Recovery::Take(old));
    } else {
        restore.mark();
        restore.settle(Recovery::Nothing);
    }
}

fn main() {
    tauri::Builder::default()
        // A second launch focuses the window that is already open.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.unminimize();
                let _ = w.show();
                let _ = w.set_focus();
            }
        }))
        // Comes back where you left it: size, position, maximised or not.
        // Not the hidden recovery window, which must never be shown.
        .plugin(tauri_plugin_window_state::Builder::default().with_denylist(&["recover"]).build())
        .invoke_handler(tauri::generate_handler![old_data])
        // The window is made here rather than from the config alone so that
        // SOMA_DEBUG_PORT can open WebView2's debugging port: the Windows
        // check (.github/workflows/windows-check.yml) drives the installed
        // app through it. Unset, nothing is opened.
        .setup(|app| {
            let handle = app.handle().clone();
            let marker = app.path().app_data_dir().ok().map(|d| d.join(RECOVERED_MARKER));
            let recover = !marker.as_ref().map(|m| m.exists()).unwrap_or(true)
                && std::env::var("SOMA_DEBUG_PORT").is_err();
            app.manage(Restore {
                state: Mutex::new(if recover { Recovery::Looking } else { Recovery::Nothing }),
                marker,
            });

            // SOMA's window opens straight away, always. On a recovery launch
            // its first page waits for the old data and then goes on to SOMA.
            let mut config = app.config().app.windows[0].clone();
            if recover {
                config.url = WebviewUrl::App("desktop-restore.html".into());
            }
            with_args(WebviewWindowBuilder::from_config(&handle, &config)?).build()?;
            if !recover {
                return Ok(());
            }

            // The app used to load SOMA from GitHub Pages; its data is still
            // here under that address. A hidden window there reads it.
            let read = Arc::new(AtomicBool::new(false));
            let asking = Arc::new(AtomicBool::new(false));
            let (h, a) = (handle.clone(), asking.clone());
            let built = with_args(
                WebviewWindowBuilder::new(
                    &handle,
                    "recover",
                    WebviewUrl::External(OLD_ORIGIN.parse().expect("old address")),
                )
                .visible(false)
                .on_page_load(move |w, p| {
                    if p.event() != PageLoadEvent::Finished || read.swap(true, Ordering::SeqCst) {
                        return;
                    }
                    let (h, a, w2) = (h.clone(), a.clone(), w.clone());
                    let _ = w.eval_with_callback(READ_OLD_STORAGE, move |raw| {
                        // Asked on its own thread: the box waits on you, and
                        // nothing on the UI thread waits on the box.
                        let (h, a) = (h.clone(), a.clone());
                        std::thread::spawn(move || decide(&h, &a, raw));
                        let w3 = w2.clone();
                        let _ = w2.run_on_main_thread(move || {
                            let _ = w3.destroy();
                        });
                    });
                }),
            )
            .build();
            if built.is_err() {
                handle.state::<Restore>().settle(Recovery::Nothing);
                return Ok(());
            }

            // Offline, or the address never answers: SOMA opens without it.
            std::thread::spawn(move || {
                std::thread::sleep(RECOVERY_WAIT);
                if !asking.load(Ordering::SeqCst) {
                    handle.state::<Restore>().settle(Recovery::Nothing);
                    let h = handle.clone();
                    let _ = handle.run_on_main_thread(move || {
                        if let Some(w) = h.get_webview_window("recover") {
                            let _ = w.destroy();
                        }
                    });
                }
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("SOMA failed to start");
}
