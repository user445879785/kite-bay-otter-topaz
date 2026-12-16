/** The notes "Save to Obsidian" writes (see lib/obsidian-save.ts). Pure, so testable without a folder. */

import { getLocalDateKey } from "./soma/dates.ts";
import { generatedNotes, DAILY_DIR, GOALS_DIR, REVIEW_DIR } from "./notes-vault.ts";
import type { useSoma } from "./store.ts";

export const BACKUP_DIR = "Backups";
export const HOME_NOTE = "SOMA.md";
const DAYS_BACK = 7;

const noonDaysAgo = (now: Date, n: number) => new Date(now.getFullYear(), now.getMonth(), now.getDate() - n, 12);
export const stem = (path: string) => path.split("/").pop()!.replace(/\.md$/, "");

/** Every report note to write, path → SOMA block. Pure over the state. */
export function obsidianReports(s: ReturnType<typeof useSoma.getState>, now = new Date()): Map<string, string> {
  const out = new Map<string, string>();
  for (let i = 0; i < DAYS_BACK; i++) {
    for (const [path, block] of generatedNotes(s, i === 0 ? now : noonDaysAgo(now, i))) {
      // Goals are "current goal" pages: only today's view of them.
      if (path.startsWith(`${GOALS_DIR}/`) && i > 0) continue;
      if (!out.has(path)) out.set(path, block);
    }
  }
  const link = (dir: string) =>
    [...out.keys()].filter((p) => p.startsWith(`${dir}/`)).sort().reverse().map((p) => `- [[${p.replace(/\.md$/, "")}|${stem(p)}]]`);
  const goals = link(GOALS_DIR);
  out.set(HOME_NOTE, [
    `Last saved from SOMA: ${now.toLocaleString()}`,
    "",
    "## Days",
    ...link(DAILY_DIR),
    "",
    "## Weeks",
    ...link(REVIEW_DIR),
    "",
    "## Goals",
    ...(goals.length ? goals : ["- none this period"]),
    "",
    `Backup: [[${BACKUP_DIR}/soma-backup-${getLocalDateKey(now)}.json]]`,
  ].join("\n"));
  return out;
}

