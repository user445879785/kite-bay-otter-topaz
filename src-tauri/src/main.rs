// SOMA for Windows: a native window around the web app.
//
// SOMA is built into the app (frontendDist in tauri.conf.json), so it opens
// offline and depends on no website staying up. Updating means a new build.
// Data lives in this app's own WebView2 profile and syncs with the phone
// through Settings › Device sync.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder};

/// WebView2's own defaults, which any extra browser argument would replace.
const WEBVIEW2_DEFAULT_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection";

/// Where the app used to load SOMA from. Everything it saved is still in this
/// app's WebView2 profile, filed under that address, and only a page at that
/// address can read it. Any page there will do, so this works whatever the
/// site itself now serves.
const OLD_ORIGIN: &str = "https://user445879785.github.io/kite-bay-otter-topaz/";
/// Written once the old data has been offered, so it is only offered once.
/// v2: the first build asked from inside the page, where the question could
/// sit unseen behind a blank window, and marked it offered all the same.
const RECOVERED_MARKER: &str = "old-app-data-offered-v2";
/// How long the old address gets to load before SOMA opens without it.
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

/// Before SOMA's own code runs: put the old app's data in place. Done ahead
/// of the page rather than into a running app, which would write its own
/// state back over it on the way out. Once per window, not on every reload.
fn restore_script(old: &str) -> String {
    let data = serde_json::to_string(old).unwrap_or_else(|_| "\"{}\"".into());
    format!(
        r#"(() => {{
  if (location.hostname !== "tauri.localhost") return;
  if (sessionStorage.getItem("soma-old-data-restored")) return;
  sessionStorage.setItem("soma-old-data-restored", "1");
  const data = JSON.parse({data});
  localStorage.clear();
  for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
}})();"#
    )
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

/// A plain Windows yes/no box, owned by no window, so it shows whatever
/// state the app's windows are in.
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

/// The main window, once: whichever of the recovery and its time limit
/// finishes first opens it. False when it was already open.
fn open_main(app: &AppHandle, opened: &AtomicBool, old: Option<String>) -> bool {
    if opened.swap(true, Ordering::SeqCst) {
        return false;
    }
    let config = app.config().app.windows[0].clone();
    let Ok(mut builder) = WebviewWindowBuilder::from_config(app, &config) else { return true };
    if let Some(old) = old {
        builder = builder.initialization_script(restore_script(&old));
    }
    let _ = with_args(builder).build();
    true
}

/// What the old address held: Some(json) when it was read, None when it
/// could not be (so it is tried again next launch).
fn read_result(raw: &str) -> Option<String> {
    let text: String = serde_json::from_str(raw).ok()?;
    if text.is_empty() {
        return None;
    }
    Some(text)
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
        // The window is made here rather than from the config alone so that
        // SOMA_DEBUG_PORT can open WebView2's debugging port: the Windows
        // check (.github/workflows/windows-check.yml) drives the installed
        // app through it. Unset, nothing is opened.
        .setup(|app| {
            let handle = app.handle().clone();
            let opened = Arc::new(AtomicBool::new(false));
            let marker = app.path().app_data_dir().map(|d| d.join(RECOVERED_MARKER));
            let offered = marker.as_ref().map(|m| m.exists()).unwrap_or(true);
            if offered || std::env::var("SOMA_DEBUG_PORT").is_ok() {
                let _ = open_main(&handle, &opened, None);
                return Ok(());
            }

            // The app used to load SOMA from GitHub Pages; its data is still
            // here under that address. A hidden window there reads it, and
            // the main window offers it before SOMA starts.
            let read = Arc::new(AtomicBool::new(false));
            // While the question is up, the time limit must not open SOMA under it.
            let asking = Arc::new(AtomicBool::new(false));
            let (h, o, m, a) = (handle.clone(), opened.clone(), marker.ok(), asking.clone());
            let recover = WebviewWindowBuilder::new(
                &handle,
                "recover",
                WebviewUrl::External(OLD_ORIGIN.parse().expect("old address")),
            )
            .visible(false)
            .on_page_load(move |w, p| {
                if p.event() != PageLoadEvent::Finished || read.swap(true, Ordering::SeqCst) {
                    return;
                }
                let (h, o, m, w2, a) = (h.clone(), o.clone(), m.clone(), w.clone(), a.clone());
                let _ = w.eval_with_callback(READ_OLD_STORAGE, move |raw| {
                    let old = read_result(&raw);
                    let has_soma = old.as_deref().is_some_and(|t| t.contains("soma-smart-coach-v1"));
                    // A copy kept beside your documents, whatever is chosen.
                    if has_soma {
                        if let Ok(docs) = h.path().document_dir() {
                            let _ = std::fs::write(docs.join("SOMA old app data.json"), old.as_deref().unwrap_or(""));
                        }
                    }
                    let (h2, o2, w3, m, a) = (h.clone(), o.clone(), w2.clone(), m.clone(), a.clone());
                    let _ = h.run_on_main_thread(move || {
                        let read_it = old.is_some();
                        // Already open without it (the wait ran out): offered next launch.
                        a.store(true, Ordering::SeqCst);
                        let take = has_soma
                            && !o2.load(Ordering::SeqCst)
                            && ask(
                                "SOMA",
                                &format!(
                                    "Your data from the old SOMA app was found on this PC:\n\n{}.\n\nBring it into this app? It replaces what is here now.\n\nA copy is saved as \"SOMA old app data.json\" in Documents either way.",
                                    summary(old.as_deref().unwrap_or("")),
                                ),
                            );
                        let shown = open_main(&h2, &o2, if take { old } else { None });
                        // Offered (or nothing there to offer): not again. Read
                        // too late, after SOMA had opened without it: next launch.
                        if read_it && (shown || !has_soma) {
                            if let Some(m) = &m {
                                let _ = std::fs::create_dir_all(m.parent().unwrap_or(m));
                                let _ = std::fs::write(m, "");
                            }
                        }
                        let _ = w3.destroy();
                    });
                });
            });
            if with_args(recover).build().is_err() {
                let _ = open_main(&handle, &opened, None);
                return Ok(());
            }

            // Offline, or the address never answers: SOMA opens anyway.
            std::thread::spawn(move || {
                std::thread::sleep(RECOVERY_WAIT);
                let h = handle.clone();
                let _ = handle.run_on_main_thread(move || {
                    if asking.load(Ordering::SeqCst) {
                        return;
                    }
                    let _ = open_main(&h, &opened, None);
                    if let Some(w) = h.get_webview_window("recover") {
                        let _ = w.destroy();
                    }
                });
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("SOMA failed to start");
}
