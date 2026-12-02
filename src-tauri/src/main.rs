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
const RECOVERED_MARKER: &str = "old-app-data-offered";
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

/// Before SOMA's own code runs: offer the old app's data and, if taken, put
/// it in place. Done ahead of the page rather than into a running app, which
/// would write its own state back over it on the way out. Asked once per
/// window, not on every reload.
fn restore_script(old: &str) -> String {
    let data = serde_json::to_string(old).unwrap_or_else(|_| "\"{}\"".into());
    format!(
        r#"(() => {{
  if (location.hostname !== "tauri.localhost") return;
  if (sessionStorage.getItem("soma-old-data-asked")) return;
  sessionStorage.setItem("soma-old-data-asked", "1");
  const data = JSON.parse({data});
  let state = {{}};
  try {{ state = JSON.parse(data["soma-smart-coach-v1"]).state || {{}}; }} catch (e) {{}}
  const n = (x) => Array.isArray(x) ? x.length : Object.keys(x || {{}}).length;
  const ok = confirm(
    "Your data from the old SOMA app was found on this PC:\n\n" +
    n(state.projects) + " projects, " + n(state.timeEntries) + " time entries, " +
    n(state.history) + " workouts, " + n(state.nutrition) + " days of food.\n\n" +
    "Bring it into this app? It replaces what is here now."
  );
  if (!ok) return;
  localStorage.clear();
  for (const [k, v] of Object.entries(data)) localStorage.setItem(k, v);
}})();"#
    )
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
            let (h, o, m) = (handle.clone(), opened.clone(), marker.ok());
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
                let (h, o, m, w2) = (h.clone(), o.clone(), m.clone(), w.clone());
                let _ = w.eval_with_callback(READ_OLD_STORAGE, move |raw| {
                    let old = read_result(&raw);
                    let has_soma = old.as_deref().is_some_and(|t| t.contains("soma-smart-coach-v1"));
                    // A copy kept beside your documents, whatever is chosen.
                    if has_soma {
                        if let Ok(docs) = h.path().document_dir() {
                            let _ = std::fs::write(docs.join("SOMA old app data.json"), old.as_deref().unwrap_or(""));
                        }
                    }
                    let (h2, o2, w3, m) = (h.clone(), o.clone(), w2.clone(), m.clone());
                    let _ = h.run_on_main_thread(move || {
                        let read_it = old.is_some();
                        let shown = open_main(&h2, &o2, if has_soma { old } else { None });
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
