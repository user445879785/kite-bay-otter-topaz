/**
 * One true sentence a week.
 *
 * A reason to have logged it. Every line here is a figure from the log that a
 * person could check by hand, and when there is nothing real to say it says
 * what is missing instead. It must never manufacture a win: one that turns out
 * to be flattery makes every later one worthless.
 */
import { rateSession } from "./stimulus.ts";
import { addDays, getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import { habitStart, restedOn, touchedOn } from "./habit-score.ts";
import type { Habit, HistorySession, NutritionDay } from "./types.ts";

export interface ProofInput {
  history: Record<string, HistorySession>;
  nutrition: Record<string, NutritionDay>;
  habits: Habit[];
}
export interface Proof {
  kind: "lift" | "sleep" | "sessions" | "habit" | "missing";
  title: string;
  detail: string;
}

const back = (k: string, n: number) => getLocalDateKey(addDays(parseLocalDateKey(k), -n));
const days = (a: string, b: string) =>
  Math.round((parseLocalDateKey(b).getTime() - parseLocalDateKey(a).getTime()) / 86_400_000);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Enough nights on each side of the line before sleep is mentioned. */
export const SLEEP_SIDE = 6;
export const GOOD_NIGHT = 7;

/** The Sunday this card belongs to: shown on it and on the Monday after. */
export function proofSunday(today: string): string | null {
  const d = parseLocalDateKey(today).getDay();
  return d === 0 ? today : d === 1 ? back(today, 1) : null;
}

interface Top { date: string; weight: number; reps: number; max: number }

function lift(history: ProofInput["history"], end: string): Proof | null {
  const from = back(end, 56);
  const by = new Map<string, Top[]>();
  for (const [date, s] of Object.entries(history).sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    if (date <= from || date > end) continue;
    for (const ex of s.exercises ?? []) {
      if (ex.isBW) continue;
      let top: Top | null = null;
      for (const x of ex.sets ?? []) {
        const weight = Number(x.weight) || 0;
        const reps = Number(x.reps) || 0;
        // Past a dozen reps the estimate says more about stamina than strength.
        if (!x.done || x.type === "warmup" || x.type === "feeder" || !weight || !reps || reps > 12) continue;
        const max = weight * (1 + reps / 30);
        if (!top || max > top.max) top = { date, weight, reps, max };
      }
      if (top) by.set(ex.name, [...(by.get(ex.name) ?? []), top]);
    }
  }
  const best = (xs: Top[]) => xs.reduce((a, b) => (b.max > a.max ? b : a));
  let win: { name: string; a: Top; b: Top; up: number } | null = null;
  for (const [name, tops] of by) {
    if (tops.length < 4) continue;
    // The better of two at each end, so one bad day cannot invent progress.
    const a = best(tops.slice(0, 2));
    const b = best(tops.slice(-2));
    const up = b.max / a.max - 1;
    if (up < 0.03 || days(a.date, b.date) < 21) continue;
    if (!win || up > win.up) win = { name, a, b, up };
  }
  if (!win) return null;
  return {
    kind: "lift",
    title: `${win.name} went from ${win.a.weight} kg × ${win.a.reps} to ${win.b.weight} kg × ${win.b.reps}`,
    detail: `Your best sets, ${Math.round(days(win.a.date, win.b.date) / 7)} weeks apart.`,
  };
}

function sleepSides(input: ProofInput, end: string) {
  const from = back(end, 90);
  const good: number[] = [];
  const short: number[] = [];
  for (const [date, s] of Object.entries(input.history)) {
    const night = input.nutrition[date]?.sleep;
    if (date <= from || date > end || !night?.hours || night.recalled) continue;
    const q = rateSession(s).score;
    if (q != null) (night.hours >= GOOD_NIGHT ? good : short).push(q);
  }
  return { good, short };
}

function sleep(input: ProofInput, end: string): Proof | null {
  const { good, short } = sleepSides(input, end);
  if (good.length < SLEEP_SIDE || short.length < SLEEP_SIDE) return null;
  const a = mean(good);
  const b = mean(short);
  const all = [...good, ...short];
  const m = mean(all);
  const sd = Math.sqrt(mean(all.map((x) => (x - m) ** 2)));
  if (a - b < 6 || a - b < sd * 0.6) return null;
  return {
    kind: "sleep",
    title: `You train better after ${GOOD_NIGHT} hours of sleep: ${Math.round(a)} against ${Math.round(b)}`,
    detail: `Average session quality out of 100, over ${all.length} workouts. They go together; that is not proof one causes the other.`,
  };
}

function sessions(history: ProofInput["history"], end: string): Proof | null {
  const mid = back(end, 28);
  const from = back(end, 56);
  const now = Object.keys(history).filter((d) => d > mid && d <= end).length;
  const was = Object.keys(history).filter((d) => d > from && d <= mid).length;
  if (!was || now < was + 2) return null;
  return {
    kind: "sessions",
    title: `${count(now, "workout")} in the last 4 weeks, up from ${was}`,
    detail: "Compared with the 4 weeks before.",
  };
}

function habit(habits: Habit[], end: string): Proof | null {
  let win: { h: Habit; now: number; was: number } | null = null;
  for (const h of habits) {
    const start = habitStart(h);
    if (!start || start > back(end, 34) || restedOn(h, end)) continue;
    let now = 0;
    let was = 0;
    let known = 0;
    for (let i = 0; i < 35; i++) {
      const d = back(end, i);
      const did = h.history?.[d] === true;
      if (i < 7) now += did ? 1 : 0;
      else if (habits.some((x) => touchedOn(x, d))) {
        known++;
        was += did ? 1 : 0;
      }
    }
    // Weeks nobody logged would make any week look like a leap.
    if (known < 14) continue;
    const weekly = (was / known) * 7;
    if (now < 4 || now - weekly < 2) continue;
    if (!win || now - weekly > win.now - win.was) win = { h, now, was: weekly };
  }
  if (!win) return null;
  return {
    kind: "habit",
    title: `${win.h.name}: ${win.now} of 7 days this week`,
    detail: `You averaged ${Math.round(win.was * 10) / 10} a week over the month before.`,
  };
}

/** The week's sentence. Turns through whatever is true, so it is not always the same one. */
export function proofFor(input: ProofInput, sunday: string): Proof {
  const real = [
    lift(input.history, sunday),
    sleep(input, sunday),
    sessions(input.history, sunday),
    habit(input.habits, sunday),
  ].filter((p): p is Proof => !!p);
  if (real.length) return real[Math.floor(days("2024-01-07", sunday) / 7) % real.length]!;

  const { good, short } = sleepSides(input, sunday);
  const needGood = Math.max(0, SLEEP_SIDE - good.length);
  const needShort = Math.max(0, SLEEP_SIDE - short.length);
  if (needGood + needShort > 0) {
    const parts = [
      needGood ? `${count(needGood, "workout")} after a night of ${GOOD_NIGHT} hours or more` : "",
      needShort ? `${needShort} after a shorter one` : "",
    ].filter(Boolean);
    return {
      kind: "missing",
      title: "Nothing certain to tell you yet",
      detail: `Log ${parts.join(" and ")}, with your sets rated, and I can say whether sleep changes your lifts.`,
    };
  }
  return {
    kind: "missing",
    title: "No clear change this week",
    detail: "Your lifts, sleep and habits are holding about where they were.",
  };
}
