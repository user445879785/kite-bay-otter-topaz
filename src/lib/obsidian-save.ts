/**
 * "Save to Obsidian": one tap that writes this device's backup and the
 * generated reports into a folder of the user's Obsidian vault.
 *
 * Not a mirror and not on a timer — the desktop has that (lib/notes-vault.ts,
 * every minute). This is the phone's way in: the folder is picked once (on
 * iPhone through the native vault-folder plugin, so an iCloud Drive folder
 * inside the vault works), and each press writes:
 *
 *   Backups/soma-backup-YYYY-MM-DD.json   the same photo-free file Save backup makes
 *   Daily/YYYY-MM-DD.md                   the last seven days
 *   Reviews/YYYY-Www.md                   this week and last week
 *   Goals/<goal>.md                       each current goal
 *   SOMA.md                               a home page linking the above
 *
 * Every note keeps whatever you wrote in it: only the SOMA block between its
 * markers is replaced, exactly as the desktop mirror does.
 */

import { buildBackup } from "./backup.ts";
import { markBackedUp } from "./storage-health.ts";
import { useSoma } from "./store.ts";
import { getLocalDateKey } from "./soma/dates.ts";
import { setSomaBlock } from "./notes.ts";
import { notesReady } from "./notes-store.ts";
import { pickNotesVault, storedNotesVault, supportsNotesVault } from "./notes-vault.ts";
import { obsidianReportNote, obsidianReports, stem, BACKUP_DIR } from "./obsidian-reports.ts";
import { isNativeVault, pickNativeVault, storedNativeVault } from "./native/vault-folder.ts";


export function supportsObsidianSave(): boolean {
  return isNativeVault() || supportsNotesVault();
}

/** The remembered folder, or (when `ask`) the picker if there is none. */
export async function obsidianFolder(ask: boolean): Promise<FileSystemDirectoryHandle | null> {
  if (isNativeVault()) return (await storedNativeVault()) ?? (ask ? await pickNativeVault() : null);
  if (supportsNotesVault()) return (await storedNotesVault(ask)) ?? (ask ? await pickNotesVault() : null);
  return null;
}

/** Always shows the picker. */
export async function changeObsidianFolder(): Promise<FileSystemDirectoryHandle | null> {
  if (isNativeVault()) return pickNativeVault();
  if (supportsNotesVault()) return pickNotesVault();
  return null;
}

async function dirFor(root: FileSystemDirectoryHandle, path: string): Promise<[FileSystemDirectoryHandle, string]> {
  const parts = path.split("/");
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
  return [dir, parts[parts.length - 1]!];
}

/** The file's text, or null only when it really does not exist. Any other failure throws. */
async function readText(root: FileSystemDirectoryHandle, path: string): Promise<string | null> {
  const [dir, name] = await dirFor(root, path);
  try {
    const fh = await dir.getFileHandle(name);
    return await (await fh.getFile()).text();
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotFoundError") return null;
    throw err;
  }
}

async function writeText(root: FileSystemDirectoryHandle, path: string, text: string): Promise<void> {
  const [dir, name] = await dirFor(root, path);
  const fh = await dir.getFileHandle(name, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
}

export interface ObsidianSaveResult {
  folder: string;
  notes: number;
  backup: string;
  mb: string;
}

export async function saveToObsidian(root: FileSystemDirectoryHandle, now = new Date()): Promise<ObsidianSaveResult> {
  await notesReady();
  const s = useSoma.getState();

  // The backup first: it is the part that matters if anything below fails.
  const backup = await buildBackup(JSON.parse(s.exportJson()), { photos: false });
  const json = JSON.stringify(backup);
  const backupName = `soma-backup-${getLocalDateKey(now)}.json`;
  await writeText(root, `${BACKUP_DIR}/${backupName}`, json);
  markBackedUp();

  let notes = 0;
  for (const [path, block] of obsidianReports(s, now)) {
    const cur = await readText(root, path);
    const text = setSomaBlock(cur ?? `# ${stem(path)}\n\n`, block);
    if (text === cur) continue;
    await writeText(root, path, text);
    notes++;
  }
  return { folder: root.name, notes, backup: backupName, mb: (json.length / 1048576).toFixed(1) };
}

/**
 * The iPhone's way: the backup and one report note through the share sheet.
 * Pick Save to Files and the vault folder; Files offers Replace the next time.
 * Returns false when this device cannot share files.
 */
export async function shareToObsidian(now = new Date()): Promise<{ shared: boolean; mb: string }> {
  await notesReady();
  const s = useSoma.getState();
  const backup = await buildBackup(JSON.parse(s.exportJson()), { photos: false });
  const json = JSON.stringify(backup);
  const files = [
    new File([obsidianReportNote(s, now)], "SOMA Report.md", { type: "text/markdown" }),
    new File([json], `soma-backup-${getLocalDateKey(now)}.json`, { type: "application/json" }),
  ];
  const mb = (json.length / 1048576).toFixed(1);
  if (!(navigator.canShare?.({ files }) && navigator.share)) return { shared: false, mb };
  try {
    await navigator.share({ files, title: "SOMA for Obsidian" });
  } catch (err) {
    if (err instanceof DOMException && err.name === "AbortError") return { shared: true, mb };
    throw err;
  }
  markBackedUp();
  return { shared: true, mb };
}
