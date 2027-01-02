import { useEffect } from "react";
import { useSoma } from "@/lib/store";
import { notesReady } from "@/lib/notes-store";
import { syncEngine } from "@/lib/sync/app";

/** Shorter waits while something is being written that another device may be showing (Notes). */
let quick = 0;
export function syncQuickly(): () => void {
  quick++;
  window.dispatchEvent(new Event("soma-sync-quick"));
  return () => {
    quick--;
  };
}

/**
 * Runs sync in the background while it is switched on: at start, every 20
 * seconds, when the app comes back to the front, and a moment after anything
 * changes. While Notes is open: every 5 seconds, and sooner after a change.
 */
export function SyncRunner() {
  useEffect(() => {
    let changed = 0;
    const run = () => {
      if (syncEngine.meta()) void syncEngine.sync();
    };
    void notesReady().catch(() => {});
    run();
    let last = Date.now();
    const tick = window.setInterval(() => {
      if (document.hidden && quick) return;
      if (Date.now() - last < (quick ? 4_500 : 19_500)) return;
      last = Date.now();
      run();
    }, 1_000);
    window.addEventListener("soma-sync-quick", run);
    const onShow = () => document.visibilityState === "visible" && run();
    document.addEventListener("visibilitychange", onShow);
    const unsub = useSoma.subscribe(() => {
      window.clearTimeout(changed);
      changed = window.setTimeout(run, quick ? 700 : 2_000);
    });
    return () => {
      window.clearInterval(tick);
      window.clearTimeout(changed);
      document.removeEventListener("visibilitychange", onShow);
      window.removeEventListener("soma-sync-quick", run);
      unsub();
    };
  }, []);
  return null;
}
