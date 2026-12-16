import { useEffect, useState } from "react";
import { toast } from "sonner";
import { BookMarked, Download, FolderOpen, Loader2, X } from "lucide-react";
import { useBackupDownload } from "@/lib/use-backup";
import { changeObsidianFolder, obsidianFolder, saveToObsidian, shareToObsidian, supportsObsidianSave } from "@/lib/obsidian-save";
import { isNativeVault } from "@/lib/native/vault-folder";

/**
 * What the ⋯ menu's "Save backup" (and the header's download button) opens:
 * the backup file, or the same backup plus reports into the Obsidian vault.
 *
 * A web sheet rather than a second native menu item, because the menu is
 * part of the installed app and this ships as a live update.
 */
export function BackupSheet({ onClose }: { onClose: () => void }) {
  const { busy: savingFile, download } = useBackupDownload(onClose);
  const [busy, setBusy] = useState(false);
  const [folder, setFolder] = useState<string | null>(null);
  // On iPhone the folder picker's Open button does nothing (iOS 26), so the
  // files go through the share sheet: Save to Files, pick the vault folder.
  const viaShare = isNativeVault();
  const can = viaShare || supportsObsidianSave();

  useEffect(() => {
    if (can && !viaShare) void obsidianFolder(false).then((h) => setFolder(h?.name ?? null)).catch(() => undefined);
  }, [can, viaShare]);

  const run = async (pick: boolean) => {
    if (busy) return;
    setBusy(true);
    try {
      if (viaShare) {
        const r = await shareToObsidian();
        if (!r.shared) throw new Error("This phone can't share files from SOMA.");
        onClose();
        return;
      }
      const root = pick ? await changeObsidianFolder() : await obsidianFolder(true);
      if (!root) return;
      setFolder(root.name);
      const r = await saveToObsidian(root);
      toast.success(`Saved to Obsidian · ${r.folder}`, {
        description: `${r.backup} (${r.mb} MB) and ${r.notes} report${r.notes === 1 ? "" : "s"} updated`,
      });
      onClose();
    } catch (err) {
      // Cancelling the folder picker is not an error.
      if (err instanceof DOMException && err.name === "AbortError") return;
      toast.error(err instanceof Error ? err.message : "Could not save to Obsidian.");
    } finally {
      setBusy(false);
    }
  };

  const row =
    "flex h-14 w-full items-center gap-3 rounded-2xl border border-border bg-surface-2 px-4 text-left text-sm font-bold active:bg-surface-3 disabled:opacity-60";

  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label="Backup"
      onClick={onClose}
    >
      <div
        className="soma-expand rounded-t-3xl border-t border-border bg-bg px-4 pb-[max(20px,env(safe-area-inset-bottom))] pt-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="font-display text-base font-extrabold">Backup</span>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="size-5 text-muted" />
          </button>
        </div>

        <div className="space-y-2">
          <button type="button" className={row} disabled={savingFile} onClick={() => void download()}>
            {savingFile ? <Loader2 className="size-5 animate-spin" /> : <Download className="size-5" />}
            <span className="flex-1">Save backup file</span>
          </button>

          {can && (
            <button type="button" className={row} disabled={busy} onClick={() => void run(false)}>
              {busy ? <Loader2 className="size-5 animate-spin" /> : <BookMarked className="size-5" />}
              <span className="flex-1">
                Save to Obsidian
                <span className="block text-[0.65rem] font-normal text-faint">
                  {viaShare ? "Save to Files › your vault folder: backup + SOMA Report note" : folder ? `Into “${folder}”: backup + daily, weekly and goal reports` : "Pick a folder in your Obsidian vault the first time"}
                </span>
              </span>
            </button>
          )}
        </div>

        {can && !viaShare && folder && (
          <button
            type="button"
            disabled={busy}
            onClick={() => void run(true)}
            className="mt-3 flex items-center gap-1.5 text-[0.7rem] font-bold text-muted underline"
          >
            <FolderOpen className="size-3.5" /> Change Obsidian folder
          </button>
        )}
      </div>
    </div>
  );
}
