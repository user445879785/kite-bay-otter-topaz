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


/**
 * Everything in one note, for the iPhone, where SOMA cannot hold a folder open
 * (the iOS folder picker's Open button does nothing on some iOS 26 builds) and
 * the files go through the share sheet's Save to Files instead, flat.
 */
export function obsidianReportNote(s: ReturnType<typeof useSoma.getState>, now = new Date()): string {
  const all = obsidianReports(s, now);
  const section = (dir: string, title: string) => {
    const paths = [...all.keys()].filter((p) => p.startsWith(`${dir}/`)).sort().reverse();
    if (!paths.length) return [];
    return [`# ${title}`, "", ...paths.flatMap((p) => [`## ${stem(p)}`, "", demote(all.get(p)!), ""])];
  };
  return [
    "# SOMA report",
    "",
    `Saved from SOMA: ${now.toLocaleString()} · backup: [[soma-backup-${getLocalDateKey(now)}.json]]`,
    "",
    ...section(REVIEW_DIR, "Weeks"),
    ...section(DAILY_DIR, "Days"),
    ...section(GOALS_DIR, "Goals"),
  ].join("\n");
}

/** One level deeper, so a block's "## Habits" sits under its day's "##". */
const demote = (md: string) => md.replace(/^(#{1,5}) /gm, "#$1 ");
