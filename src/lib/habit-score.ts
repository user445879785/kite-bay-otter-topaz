/**
 * Habits as a school report: each one a subject with a coefficient, the day
 * a weighted average.
 *
 * Missing a habit you barely care about (coefficient 1) costs a fifth of what
 * missing the gym (coefficient 5) does — the same way a bad mark in a
 * coefficient-1 subject hardly moves the average and one in a coefficient-5
 * subject sinks it.
 *
 * Which habits count on a day:
 * - not before the habit existed (its first logged day), so adding a habit
 *   today does not rewrite every past day as a miss;
 * - an every-day habit (7 days a week) always counts — missing it is a zero;
 * - a habit asked for fewer days a week counts only on the days it was done.
 *   A rest day from a three-times-a-week habit is the plan, not a miss.
 *
 * - a habit being rested does not count at all;
 * - a past day on which NO habit was touched is blank, not zero: that is what
 *   not opening the app looks like, and it says nothing about what was done.
 *   Answering for it (see lib/comeback.ts) is what turns it into a score.
 *
 * A day is "kept" when its score reaches KEEP_AT. The habit streak is a run of
 * kept days, and today never breaks it while it is still going. One missed day
 * bends it; two in a row end it.
 */
import { addDays as addDate, getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import type { Habit } from "./types.ts";

const addDays = (key: string, n: number) => getLocalDateKey(addDate(parseLocalDateKey(key), n));

export const KEEP_AT = 70;
export const COEF_MIN = 1;
export const COEF_MAX = 5;
/** A habit nobody has rated sits in the middle-low, so 1 still means "barely matters". */
export const COEF_DEFAULT = 2;

export const COEF_LABELS: Record<number, string> = {
  1: "Nice to have",
  2: "Normal",
  3: "Important",
  4: "Very important",
  5: "Essential",
};

export function coefOf(h: Habit): number {
  const c = Math.round(Number(h.coef));
  return Number.isFinite(c) && c >= COEF_MIN && c <= COEF_MAX ? c : COEF_DEFAULT;
}

/** The first day the habit has anything logged — before that it did not exist. */
export function habitStart(h: Habit): string | null {
  const keys = [
    ...Object.keys(h.history ?? {}),
    ...Object.keys(h.amountLog ?? {}),
    ...Object.keys(h.stepLog ?? {}),
  ].filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k));
  if (h.since) keys.push(h.since);
  if (!keys.length) return null;
  return keys.sort()[0]!;
}

/** Put down for now: not asked for, not scored, its history kept. */
export function restedOn(h: Habit, date: string): boolean {
  return (h.rests ?? []).some((r) => date >= r.from && (!r.to || date < r.to));
}

/** The habits being asked for on a day. */
export function activeHabits(habits: Habit[], date: string): Habit[] {
  return (habits ?? []).filter((h) => !restedOn(h, date));
}

/** Days a week it was asked for ON THAT DAY, so a new goal never rescores the past. */
export function goalOn(h: Habit, date: string): number {
  const was = (h.goalLog ?? []).filter((g) => date < g.until).sort((a, b) => (a.until < b.until ? -1 : 1))[0];
  return was?.goal ?? h.goalDaysPerWeek ?? 7;
}

/** Any trace of the habit on a day: a tick, a step, a number, or an answer from memory. */
export function touchedOn(h: Habit, date: string): boolean {
  return (
    h.history?.[date] === true ||
    h.recalled?.[date] === true ||
    h.amountLog?.[date] != null ||
    Object.values(h.stepLog?.[date] ?? {}).some((n) => n > 0)
  );
}

export interface HabitDayRow {
  id: string;
  name: string;
  coef: number;
  done: boolean;
}

export interface HabitDayScore {
  /** 0-100, or null when no habit counted that day. */
  score: number | null;
  earned: number;
  possible: number;
  rows: HabitDayRow[];
}

export function habitDayScore(habits: Habit[], date: string, today = getLocalDateKey(new Date())): HabitDayScore {
  const rows: HabitDayRow[] = [];
  if (date < today && !(habits ?? []).some((h) => touchedOn(h, date))) {
    return { score: null, earned: 0, possible: 0, rows };
  }
  for (const h of habits ?? []) {
    // Never logged and no record of when it was added: it counts from today,
    // so it is a miss today but not on every day before it existed.
    const start = habitStart(h) ?? today;
    if (date < start || restedOn(h, date)) continue;
    const done = h.history?.[date] === true;
    const daily = goalOn(h, date) >= 7;
    if (!daily && !done) continue;
    rows.push({ id: h.id, name: h.name, coef: coefOf(h), done });
  }
  const possible = rows.reduce((t, r) => t + r.coef, 0);
  const earned = rows.reduce((t, r) => t + (r.done ? r.coef : 0), 0);
  return {
    score: possible ? Math.round((earned / possible) * 100) : null,
    earned,
    possible,
    rows,
  };
}

export interface Run {
  /** Days counted. */
  n: number;
  /** The latest finished day was missed: one more and the run is over. */
  bent: boolean;
}

/**
 * A run of days that forgives one miss at a time, ending yesterday, with today
 * added once it is kept. "held" days keep it alive without adding to it: a day
 * answered from memory, or one with everything being rested.
 */
export function runEnding(
  today: string,
  first: string | null,
  stateOf: (date: string) => "kept" | "held" | "miss",
): Run {
  if (!first) return { n: 0, bent: false };
  let n = 0;
  let missed = 0;
  let bent = false;
  const now = stateOf(today);
  if (now === "kept") n++;
  for (let d = addDays(today, -1), i = 0; d >= first && i < 3650; d = addDays(d, -1), i++) {
    const s = stateOf(d);
    if (s === "miss") {
      if (i === 0 && now === "miss") bent = true;
      if (++missed >= 2) break;
      continue;
    }
    missed = 0;
    if (s === "kept") n++;
  }
  return { n, bent: bent && n > 0 };
}

/** The habit streak: days kept (score ≥ KEEP_AT), and whether it is hanging on. */
export function habitRun(habits: Habit[], today: string): Run {
  const first = (habits ?? []).map(habitStart).filter((d): d is string => !!d).sort()[0] ?? null;
  return runEnding(today, first, (d) => {
    const day = habitDayScore(habits, d, today);
    if (day.score == null) {
      const mine = habits.filter((h) => (habitStart(h) ?? today) <= d);
      return mine.length > 0 && mine.every((h) => restedOn(h, d)) ? "held" : "miss";
    }
    if (day.score < KEEP_AT) return "miss";
    return habits.some((h) => h.recalled?.[d] && h.history?.[d]) ? "held" : "kept";
  });
}

export const habitStreak = (habits: Habit[], today: string): number => habitRun(habits, today).n;

/**
 * The overall consistency: the average day score over the last `days` days
 * that had something to score. Today is left out until it is kept, so a
 * morning with nothing ticked yet does not drag the number down.
 */
export function habitConsistency(habits: Habit[], today: string, days = 30): number | null {
  const scores: number[] = [];
  const t = habitDayScore(habits, today, today).score;
  if (t != null && t >= KEEP_AT) scores.push(t);
  for (let i = 1; i < days; i++) {
    const s = habitDayScore(habits, addDays(today, -i), today).score;
    if (s != null) scores.push(s);
  }
  if (!scores.length) return null;
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}
