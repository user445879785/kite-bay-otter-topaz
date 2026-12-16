import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Card, CardTitle } from "@/components/ui/card";
import { newSecret, secretToCode } from "@/lib/sync/crypto";
import { DEFAULT_SYNC_URL, syncEngine } from "@/lib/sync/app";
import type { SyncMeta } from "@/lib/sync/engine";
import { cn } from "@/lib/utils";
import { DEVICE_LABEL, useSyncDevices } from "@/lib/sync/use-devices";
import { fieldOf } from "@/lib/sync/records";
import type { SyncHistoryEntry } from "@/lib/sync/engine";

/** "12 changes: projects, food, todos". */
function summary(e: SyncHistoryEntry): string {
  const words = (f: string) =>
    f
      .replace(/^side/, "")
      .replace(/([a-z])([A-Z])/g, "$1 $2")
      .toLowerCase()
      .replace(/^nutrition$/, "food")
      .replace(/^history$/, "workouts");
  const fields = [...new Set(e.changes.map((c) => words(fieldOf(c.key))))].filter((f) => f !== "sync devices");
  return `${e.changes.length} change${e.changes.length === 1 ? "" : "s"}${fields.length ? `: ${fields.slice(0, 4).join(", ")}${fields.length > 4 ? "…" : ""}` : ""}`;
}

function useMeta(): SyncMeta | null {
  const [meta, setMeta] = useState(() => syncEngine.meta());
  useEffect(() => {
    const on = () => setMeta(syncEngine.meta());
    window.addEventListener("soma-sync-meta", on);
    return () => window.removeEventListener("soma-sync-meta", on);
  }, []);
  return meta;
}

const field = "w-full rounded-xl border border-border bg-surface-2 px-3 py-2 text-sm";

/**
 * End-to-end encrypted sync between your devices. See lib/sync/ for how:
 * the server only ever holds data it cannot read.
 */
export function SyncSettings() {
  const meta = useMeta();
  const { me, devices, outdated } = useSyncDevices();
  const [mode, setMode] = useState<"idle" | "create" | "join">("idle");
  const [url, setUrl] = useState(DEFAULT_SYNC_URL);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [showCode, setShowCode] = useState(false);

  const start = async (how: "create" | "join" | "merge") => {
    if (!/^(https:\/\/|http:\/\/localhost)/.test(url.trim())) {
      toast.error("Paste the server address (it starts with https://).");
      return;
    }
    setBusy(true);
    try {
      await syncEngine.enable(url, code, how);
      toast.success(
        how === "create"
          ? "Sync is on — keep the recovery code safe"
          : how === "merge"
            ? "Joined — this device kept its data and sent it to your others"
            : "Joined — this device now has your data",
      );
      setMode("idle");
      setShowCode(how === "create");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start sync");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card>
      <CardTitle>Device sync</CardTitle>
      <p className="mb-3 text-xs text-muted">
        Keeps this phone and your PC in step. Everything is locked on the device before it leaves, with a key
        only your devices have — the server stores data it cannot read.
      </p>

      {meta ? (
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2 rounded-xl border border-border bg-surface-2 p-3">
            <span className="text-muted">Status</span>
            <span className={cn("truncate font-bold", meta.lastError ? "text-warn" : "text-emerald-400")}>
              {meta.lastError
                ? meta.lastError
                : meta.lastSync
                  ? `Synced ${new Date(meta.lastSync).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}`
                  : "Starting…"}
            </span>
          </div>
          {outdated.length > 0 && (
            <div className="rounded-xl border border-warn/40 bg-warn/10 p-3">
              <p className="font-bold text-warn">
                {outdated.map((d) => `${DEVICE_LABEL[d.kind]} (${d.version})`).join(", ")} needs updating
              </p>
              <p className="mt-1 text-muted">
                Update it soon. An older version cannot see the newer kinds of data, so it leaves them alone — but
                anything you add there that the newer version changed may not come across the way you expect.
              </p>
            </div>
          )}
          {devices.length > 0 && (
            <div className="rounded-xl border border-border bg-surface-2 p-3">
              <p className="mb-1 font-bold">Devices</p>
              {devices.map((d) => (
                <div key={d.id} className="flex justify-between gap-2">
                  <span>
                    {DEVICE_LABEL[d.kind] ?? "Device"}
                    {d.id === me?.id ? " (this one)" : ""}
                  </span>
                  <span className={cn("tabular-nums", outdated.some((o) => o.id === d.id) ? "font-bold text-warn" : "text-muted")}>
                    {d.version} · {d.seen}
                  </span>
                </div>
              ))}
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void syncEngine.sync().then(() => toast.success("Synced"))}
              className="rounded-full border border-border bg-surface-2 px-3 py-1.5 font-bold"
            >
              Sync now
            </button>
            <button
              type="button"
              onClick={() => setShowCode((s) => !s)}
              className="rounded-full border border-border bg-surface-2 px-3 py-1.5 font-bold"
            >
              {showCode ? "Hide recovery code" : "Show recovery code"}
            </button>
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Stop syncing this device? Its data stays here; it just stops sending and receiving.")) {
                  syncEngine.disable();
                }
              }}
              className="rounded-full px-3 py-1.5 text-muted underline decoration-dotted underline-offset-2"
            >
              Turn off on this device
            </button>
          </div>
          {showCode && (
            <div className="rounded-xl border border-warn/40 bg-warn/10 p-3">
              <p className="mb-1 font-bold text-warn">Recovery code — the only key to your data</p>
              <p className="select-all break-all font-mono text-sm tracking-wide">{meta.code}</p>
              <p className="mt-1 text-faint">
                Type it on your PC to join. Write it down somewhere safe: lose every device and this code and the
                synced copy cannot be opened by anyone, including me.
              </p>
            </div>
          )}
          <SyncHistory devices={devices} />
          <ServerBackups />
          <p className="text-faint">Server: {meta.url}</p>
        </div>
      ) : mode === "idle" ? (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => {
              setCode(secretToCode(newSecret()));
              setMode("create");
            }}
            className="rounded-full bg-accent px-4 py-2 text-xs font-extrabold text-accent-ink"
          >
            Set up on this device
          </button>
          <button
            type="button"
            onClick={() => {
              setCode("");
              setMode("join");
            }}
            className="rounded-full border border-border bg-surface-2 px-4 py-2 text-xs font-bold"
          >
            Join with a recovery code
          </button>
        </div>
      ) : (
        <div className="space-y-2 text-xs">
          <label className="block">
            <span className="mb-1 block text-muted">Server address</span>
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://soma-sync.….workers.dev" className={field} />
          </label>
          {mode === "create" ? (
            <div className="rounded-xl border border-warn/40 bg-warn/10 p-3">
              <p className="mb-1 font-bold text-warn">Your recovery code</p>
              <p className="select-all break-all font-mono text-sm tracking-wide">{code}</p>
              <p className="mt-1 text-faint">
                Save it before you continue. Your other devices join with it, and it is the only way back in.
              </p>
            </div>
          ) : (
            <label className="block">
              <span className="mb-1 block text-muted">Recovery code</span>
              <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="XXXX-XXXX-…" className={cn(field, "font-mono")} />
              <span className="mt-1 block text-faint">
                “Join” replaces this device's synced data with your vault's. If you kept logging here while sync was
                off, use “Join and keep my data”: both sides are merged. Days logged here keep this device's version;
                anything else edited on both takes the vault's.
              </span>
            </label>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void start(mode)}
              className="rounded-full bg-accent px-4 py-2 font-extrabold text-accent-ink disabled:opacity-50"
            >
              {busy ? "Working…" : mode === "create" ? "I saved it — start syncing" : "Join"}
            </button>
            {mode === "join" && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void start("merge")}
                className="rounded-full border border-border bg-surface-2 px-4 py-2 font-bold disabled:opacity-50"
              >
                Join and keep my data
              </button>
            )}
            <button type="button" onClick={() => setMode("idle")} className="px-3 text-muted">
              Cancel
            </button>
          </div>
        </div>
      )}
    </Card>
  );
}

/** The last syncs that changed something here, each one undoable. */
function SyncHistory({ devices }: { devices: { id: string; kind: keyof typeof DEVICE_LABEL }[] }) {
  const [list, setList] = useState(() => syncEngine.history());
  const [busy, setBusy] = useState<number | null>(null);
  useEffect(() => {
    const on = () => setList(syncEngine.history());
    window.addEventListener("soma-sync-meta", on);
    return () => window.removeEventListener("soma-sync-meta", on);
  }, []);
  const shown = list
    .filter((e) => e.changes.some((c) => !c.key.startsWith("syncDevices")))
    .slice(-6)
    .reverse();
  if (!shown.length) return null;
  const from = (ids: string[]) =>
    ids.map((id) => DEVICE_LABEL[devices.find((d) => d.id === id)?.kind ?? "browser"] ?? "another device").join(", ");
  return (
    <div className="rounded-xl border border-border bg-surface-2 p-3">
      <p className="mb-1 font-bold">Recent syncs</p>
      <p className="mb-2 text-faint">
        What came in from your other devices. Undo puts this device back the way it was and sends that to the others
        — anything you changed since is kept.
      </p>
      {shown.map((e) => (
        <div key={e.at} className="flex items-center justify-between gap-2 border-t border-border py-1.5 first:border-0">
          <span className="min-w-0">
            <span className="font-bold tabular-nums">
              {new Date(e.at).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" })}
            </span>{" "}
            <span className="text-muted">
              from {from(e.from)} · {summary(e)}
            </span>
          </span>
          <button
            type="button"
            disabled={busy !== null}
            onClick={async () => {
              if (!window.confirm(`Undo this sync? ${summary(e)}.`)) return;
              setBusy(e.at);
              try {
                const n = await syncEngine.undo(e.at);
                toast.success(n ? `Undone — ${n} record${n === 1 ? "" : "s"} put back` : "Nothing to undo — it was all edited since");
              } finally {
                setBusy(null);
              }
            }}
            className="shrink-0 rounded-full border border-border bg-surface px-3 py-1 font-bold"
          >
            {busy === e.at ? "Undoing…" : "Undo"}
          </button>
        </div>
      ))}
    </div>
  );
}

/** The encrypted daily backups on the server (kept 30 days), restorable. */
function ServerBackups() {
  const [open, setOpen] = useState(false);
  const [list, setList] = useState<{ day: string; size: number }[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const load = () =>
    syncEngine
      .backups()
      .then((l) => setList([...l].reverse()))
      .catch((e) => toast.error(e instanceof Error ? e.message : "Could not list backups"));
  useEffect(() => {
    if (open && list === null) void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  const kb = (n: number) => (n > 1_000_000 ? `${(n / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1000))} KB`);
  return (
    <div className="rounded-xl border border-border bg-surface-2 p-3">
      <button type="button" onClick={() => setOpen((o) => !o)} className="flex w-full items-center justify-between font-bold">
        <span>Server backups</span>
        <span className="text-muted">{open ? "Hide" : "Show"}</span>
      </button>
      {open && (
        <div className="mt-2 space-y-1.5">
          <p className="text-faint">
            One a day, locked with your recovery code like everything else, kept 30 days. Restoring makes every device
            what it was that day — and can itself be undone under Recent syncs.
          </p>
          {list === null && <p className="text-muted">Loading…</p>}
          {list?.length === 0 && <p className="text-muted">None yet — the first is made on the next sync.</p>}
          {list?.map((b) => (
            <div key={b.day} className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
              <span>
                <span className="font-bold tabular-nums">
                  {new Date(`${b.day}T12:00:00`).toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" })}
                </span>{" "}
                <span className="text-muted">· {kb(b.size)}</span>
              </span>
              <button
                type="button"
                disabled={busy !== null}
                onClick={async () => {
                  if (!window.confirm(`Restore everything to ${b.day}? Changes since then are replaced on every device (you can undo this).`)) return;
                  setBusy(b.day);
                  try {
                    const n = await syncEngine.restoreBackup(b.day);
                    toast.success(n ? `Restored ${b.day} — ${n} records changed` : "Already identical to that day");
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "Restore failed");
                  } finally {
                    setBusy(null);
                  }
                }}
                className="shrink-0 rounded-full border border-border bg-surface px-3 py-1 font-bold"
              >
                {busy === b.day ? "Restoring…" : "Restore"}
              </button>
            </div>
          ))}
          <button
            type="button"
            disabled={busy !== null}
            onClick={async () => {
              setBusy("now");
              try {
                const r = await syncEngine.backupNow();
                toast.success(`Backed up (${kb(r.size)})`);
                await load();
              } catch (e) {
                toast.error(e instanceof Error ? e.message : "Backup failed");
              } finally {
                setBusy(null);
              }
            }}
            className="mt-1 rounded-full border border-border bg-surface px-3 py-1.5 font-bold"
          >
            {busy === "now" ? "Backing up…" : "Back up now"}
          </button>
        </div>
      )}
    </div>
  );
}
