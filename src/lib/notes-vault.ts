/**
 * The Obsidian vault folder on this device, mirrored into `notes`, and the
 * automations that write into it. The rules are in lib/notes.ts; this is the
 * folder work (File System Access, so desktop Chromium and the PC app) and the
 * reading of SOMA's own data for the generated pages.
 *
 * Each pass, in order:
 *   1. the daily note, this week's review and each current goal's page get
 *      their SOMA block rewritten (made if missing);
 *   2. checkboxes written in any note become to-dos, and ticks cross over;
 *   3. the folder and `notes` are mirrored (planMirror).
 */

import { getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import { daysLeftIn, periodLabel, periodOf, periodRange } from "./life-goals.ts";
import { isActive } from "./todos.ts";
import {
  dailyBlock, goalBlock, isNotePath, linkTasks, planMirror, safeName, setSomaBlock, weekBlock,
  MAX_NOTE_CHARS, type BodyInput, type LiftLine, type Note, type TrainingInput, type VaultFile,
} from "./notes.ts";
import { buildTrainingLog, dayBest, type ExerciseLog } from "./training-log.ts";
import { exerciseKey } from "./exercise-key.ts";
import { sessionBurn } from "./training-burn.ts";
import { latestWeight } from "./rings.ts";
import { totalWaterMl } from "./hydration.ts";
import { totalsOf } from "./rebalance.ts";
import { useSoma } from "./store.ts";
import { clearNotesVaultHandle, getNotesVaultHandle, setNotesVaultHandle } from "./habit-photos.ts";

export const DAILY_DIR = "Daily";
export const REVIEW_DIR = "Reviews";
export const GOALS_DIR = "Goals";

// ------------------------------------------------------- the remembered folder

export function supportsNotesVault(): boolean {
  return typeof window !== "undefined" && "showDirectoryPicker" in window;
}

export async function pickNotesVault(): Promise<FileSystemDirectoryHandle> {
  const h = await window.showDirectoryPicker({ mode: "readwrite" });
  await setNotesVaultHandle(h);
  localStorage.removeItem(LAST_RUN);
  return h;
}

/** The folder chosen before, if the browser still lets SOMA in without asking. */
export async function storedNotesVault(ask = false): Promise<FileSystemDirectoryHandle | null> {
  try {
    const h = await getNotesVaultHandle();
    if (!h) return null;
    const opts = { mode: "readwrite" as const };
    if ((await h.queryPermission(opts)) === "granted") return h;
    return ask && (await h.requestPermission(opts)) === "granted" ? h : null;
  } catch {
    return null;
  }
}

export async function forgetNotesVault(): Promise<void> {
  await clearNotesVaultHandle();
  localStorage.removeItem(LAST_RUN);
}

// ---------------------------------------------------------------- the folder

async function walk(dir: FileSystemDirectoryHandle, prefix: string, out: VaultFile[]): Promise<void> {
  for await (const entry of (dir as unknown as { values(): AsyncIterable<FileSystemHandle> }).values()) {
    const path = prefix + entry.name;
    if (entry.name.startsWith(".")) continue;
    if (entry.kind === "directory") {
      await walk(entry as FileSystemDirectoryHandle, path + "/", out);
    } else if (isNotePath(path)) {
      const file = await (entry as FileSystemFileHandle).getFile();
      if (file.size > MAX_NOTE_CHARS * 4) continue;
      out.push({ path, text: await file.text(), modified: file.lastModified });
    }
  }
}

async function writeFile(root: FileSystemDirectoryHandle, path: string, text: string): Promise<number> {
  const parts = path.split("/");
  let dir = root;
  for (const part of parts.slice(0, -1)) dir = await dir.getDirectoryHandle(part, { create: true });
  const fh = await dir.getFileHandle(parts[parts.length - 1]!, { create: true });
  const w = await fh.createWritable();
  await w.write(text);
  await w.close();
  return (await fh.getFile()).lastModified;
}

/** Moves a file to the vault's .trash, the folder Obsidian uses. The copy is made, and read back, first. */
async function trashFile(root: FileSystemDirectoryHandle, path: string): Promise<void> {
  const parts = path.split("/");
  const name = parts.pop()!;
  let dir = root;
  for (const part of parts) dir = await dir.getDirectoryHandle(part);
  const text = await (await (await dir.getFileHandle(name)).getFile()).text();
  const bin = await root.getDirectoryHandle(".trash", { create: true });
  let to = name;
  for (let i = 2; ; i++) {
    try {
      await bin.getFileHandle(to);
      to = name.replace(/\.md$/i, ` ${i}.md`);
    } catch {
      break;
    }
  }
  await writeFile(root, `.trash/${to}`, text);
  if ((await (await (await bin.getFileHandle(to)).getFile()).text()) !== text) throw new Error(`Could not move ${path} to the trash.`);
  await dir.removeEntry(name);
}

// ---------------------------------------------------------------- automations

type State = ReturnType<typeof useSoma.getState>;
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/**
 * The full training log (imported sheet, app sessions and corrections), keyed
 * the way it merges exercises, so a PR is judged against the same history the
 * Database and charts show rather than only what was logged in the app.
 */
function logByKey(s: State): Map<string, ExerciseLog> {
  const bodyweights: Record<string, number> = {};
  for (const [d, day] of Object.entries(s.nutrition ?? {})) if (day?.bodyWeight) bodyweights[d] = day.bodyWeight;
  const out = new Map<string, ExerciseLog>();
  for (const e of buildTrainingLog(s.history, bodyweights, s.logOverrides)) out.set(exerciseKey(e.name), e);
  return out;
}

/** Each exercise of the day's session: its best working set, and whether it beat every earlier day. */
function liftLines(s: State, date: string, log: Map<string, ExerciseLog>, unit: string): LiftLine[] {
  const out: LiftLine[] = [];
  for (const ex of s.history[date]?.exercises ?? []) {
    // A zero-rep set is a failed attempt, not a set; warm-ups and feeders are not the work.
    const work = ex.sets.filter((x) => x.done && Number(x.reps) > 0 && x.type !== "warmup" && x.type !== "feeder");
    if (!work.length) continue;
    const top = work.reduce((a, b) =>
      Number(b.weight) > Number(a.weight) || (Number(b.weight) === Number(a.weight) && Number(b.reps) > Number(a.reps)) ? b : a);
    const w = Number(top.weight) || 0;
    const load = ex.isBW ? `BW${w ? ` +${w} ${unit}` : ""}` : `${w} ${unit}`;
    const days = log.get(exerciseKey(ex.name))?.days ?? {};
    const best = dayBest(days[date] ?? []);
    const before = Object.entries(days).reduce((m, [d, sets]) => (d < date ? Math.max(m, dayBest(sets)) : m), 0);
    out.push({ name: ex.name, top: `${load} × ${top.reps}`, pr: before > 0 && best > before + 1e-9 });
  }
  return out;
}

function trainingOf(s: State, date: string, log: Map<string, ExerciseLog>, unit: string): TrainingInput | "rest" | undefined {
  const session = s.history[date];
  if (!session) return s.restDays?.[date] ? "rest" : undefined;
  const burn = sessionBurn(session, latestWeight(s.nutrition) || undefined);
  return {
    split: session.split || "Workout",
    minutes: burn.minutes,
    sets: Number(session.totalSets) || 0,
    volume: Number(session.totalVol) || 0,
    kcal: burn.gross,
    lifts: liftLines(s, date, log, unit),
  };
}

function bodyOf(s: State, date: string): BodyInput {
  const day = s.nutrition[date];
  if (!day) return {};
  const food = day.items?.length ? totalsOf(day.items) : null;
  return {
    sleepH: day.sleep?.hours,
    sleepQ: day.sleep?.quality,
    weight: day.bodyWeight,
    cals: food?.cals,
    calsGoal: day.goals?.cals,
    protein: food?.p,
    proteinGoal: day.goals?.protein,
    waterMl: totalWaterMl(day),
    waterGoalMl: day.goals?.water,
  };
}

/** The notes the automations keep: daily note, weekly review, goal pages. Pure over the state. */
export function generatedNotes(s: ReturnType<typeof useSoma.getState>, now = new Date()): Map<string, string> {
  const out = new Map<string, string>();
  const today = getLocalDateKey(now);
  const unit = s.settings.unit ?? "kg";
  const log = logByKey(s);

  // The day's blocks, with clock times: one may be pinned, the rest follow it.
  const blocks = s.dayPlans[today] ?? [];
  let acc = 0;
  let first = 0;
  for (const b of blocks) {
    if (typeof b.start === "number") {
      first = b.start - acc;
      break;
    }
    acc += b.hours;
  }
  const hhmm = (h: number) => {
    const m = Math.round((((h % 24) + 24) % 24) * 60);
    return `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
  };
  let at = first;
  const plan = blocks.map((b) => {
    const row = { label: b.label, start: hhmm(at), hours: b.hours };
    at += b.hours;
    return row;
  });
  out.set(`${DAILY_DIR}/${today}.md`, dailyBlock({
    date: today,
    plan,
    todos: s.todos
      .filter((t) => isActive(t, today) && (t.scope ?? "day") === "day")
      .map((t) => ({ text: t.text, done: t.done, at: t.slot?.date === today ? hhmm(t.slot.start / 60) : undefined })),
    habits: s.habits.map((h) => ({ name: h.name, done: !!h.history[today] })),
    readingMin: Number(s.reading[today]) || 0,
    unit,
    training: trainingOf(s, today, log, unit),
    body: bodyOf(s, today),
  }));

  const week = periodOf("week", now);
  const { from, to } = periodRange("week", week);
  const inWeek = (d: string) => d >= from && d <= to;
  const weekGoals = s.goals.filter((g) => g.horizon === "week" && g.period === week);
  const weekTodos = s.todos.filter((t) => inWeek(t.date));
  const sessionDays = Object.keys(s.history).filter(inWeek).sort();
  const prs = new Map<string, string>();
  for (const d of sessionDays) for (const l of liftLines(s, d, log, unit)) if (l.pr) prs.set(l.name, l.top);
  const weekDays = Object.entries(s.nutrition).filter(([d]) => inWeek(d)).sort(([a], [b]) => a.localeCompare(b));
  const nights = weekDays.map(([, day]) => day.sleep?.hours ?? 0).filter((h) => h > 0);
  const weighed = weekDays.map(([, day]) => day.bodyWeight ?? 0).filter((w) => w > 0);
  const fed = weekDays.filter(([, day]) => day.items?.length).map(([, day]) => totalsOf(day.items));
  const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
  out.set(`${REVIEW_DIR}/${week}.md`, weekBlock({
    week, from, to,
    habits: s.habits.map((h) => ({
      name: h.name,
      days: Object.entries(h.history).filter(([d, v]) => v && inWeek(d)).length,
      goal: h.goalDaysPerWeek,
    })),
    readingMin: Object.entries(s.reading).filter(([d]) => inWeek(d)).reduce((a, [, m]) => a + (Number(m) || 0), 0),
    sessions: Object.keys(s.history).filter(inWeek).length,
    goalsDone: weekGoals.filter((g) => g.done).length,
    goalsTotal: weekGoals.length,
    todosDone: weekTodos.filter((t) => t.done).length,
    todosTotal: weekTodos.length,
    unit,
    training: {
      sets: sessionDays.reduce((a, d) => a + (Number(s.history[d]!.totalSets) || 0), 0),
      volume: sessionDays.reduce((a, d) => a + (Number(s.history[d]!.totalVol) || 0), 0),
      days: sessionDays.map((d) => ({ day: WEEKDAYS[parseLocalDateKey(d).getDay()]!, split: s.history[d]!.split || "Workout" })),
      prs: [...prs].map(([name, top]) => ({ name, top })),
    },
    body: {
      sleepAvg: avg(nights),
      sleepNights: nights.length,
      weightFrom: weighed.length > 1 ? weighed[0] : undefined,
      weightTo: weighed[weighed.length - 1],
      calsAvg: avg(fed.map((t) => t.cals)),
      proteinAvg: avg(fed.map((t) => t.p)),
      foodDays: fed.length,
    },
  }));

  for (const g of s.goals) {
    if (g.period !== periodOf(g.horizon, now)) continue;
    out.set(`${GOALS_DIR}/${safeName(g.title)}.md`, goalBlock({
      title: g.title,
      horizon: g.horizon,
      periodLabel: periodLabel(g.horizon, g.period),
      daysLeft: daysLeftIn(g.horizon, g.period, now),
      progress: g.progress,
      target: g.target,
      unit: g.unit,
      done: g.done,
      steps: s.goals.filter((c) => c.parentId === g.id).map((c) => ({ title: c.title, done: c.done, horizon: c.horizon })),
    }));
  }
  return out;
}

const LAST_RUN = "soma-notes-last-mirror";

export interface MirrorResult {
  read: number;
  written: number;
  todos: number;
}

/**
 * One pass. The folder first, so an edit made in Obsidian since the last pass
 * is in the notes before anything writes around it; then the automations and
 * checkboxes, whose changes go straight back to their files.
 */
export async function mirrorNotes(root: FileSystemDirectoryHandle, now = new Date()): Promise<MirrorResult> {
  const store = useSoma.getState;
  const stamp = now.getTime();

  // 1. The folder and the notes.
  const files: VaultFile[] = [];
  await walk(root, "", files);
  const last = Number(localStorage.getItem(LAST_RUN)) || 0;
  const plan = planMirror(files, store().notes, last);
  const wrote: Note[] = [];
  for (const w of plan.write) wrote.push({ id: w.path, text: w.text, mtime: await writeFile(root, w.path, w.text) });
  store().putNotes([...plan.put, ...wrote]);
  store().removeNotes(plan.remove);
  for (const path of plan.trash) await trashFile(root, path);

  // 2. Generated blocks (the page made if missing).
  const changed = new Map<string, string>();
  const textOf = (id: string) => changed.get(id) ?? store().notes.find((n) => n.id === id)?.text;
  const gone = new Set(store().notes.filter((n) => n.gone).map((n) => n.id));
  for (const [path, block] of generatedNotes(store(), now)) {
    if (gone.has(path)) continue;
    const cur = textOf(path);
    const title = `# ${path.split("/").pop()!.replace(/\.md$/, "")}\n\n`;
    const text = setSomaBlock(cur ?? title, block);
    if (text !== cur) changed.set(path, text);
  }

  // 3. Checkboxes and to-dos.
  let todos = 0;
  const today = getLocalDateKey(now);
  for (const n of store().notes) {
    if (n.gone) continue;
    const text = textOf(n.id)!;
    const r = linkTasks(text, store().todos, () => `t${stamp.toString(36)}${Math.random().toString(36).slice(2, 7)}`);
    if (r.create.length || r.done.length) {
      const s = store();
      useSoma.setState({
        todos: [
          ...s.todos.map((t) => (r.done.includes(t.id) ? { ...t, done: true } : t)),
          ...r.create.map((c) => ({ id: c.id, text: c.text, done: r.done.includes(c.id), date: today, scope: "day" as const })),
        ],
      });
      todos += r.create.length + r.done.length;
    }
    if (r.text !== text) changed.set(n.id, r.text);
  }

  const put: Note[] = [];
  for (const [path, text] of changed) put.push({ id: path, text, mtime: await writeFile(root, path, text) });
  store().putNotes(put);
  localStorage.setItem(LAST_RUN, String(Date.now()));
  return { read: plan.put.length, written: plan.write.length + put.length, todos };
}
