/**
 * Coming back after a day off.
 *
 * What ends a tracker is not the missed day, it is the two or three after it:
 * a hole you cannot fix, then a page asking for everything at once. So a blank
 * day can be answered for afterwards, briefly and roughly, and the first day
 * back asks for ONE thing.
 *
 * "Showed up" is a much lower bar than "kept". Any habit done, session logged,
 * food written down or rest day saved is showing up; the comeback is about the
 * days with none of them.
 */
import { activeHabits, coefOf, habitStart, restedOn, touchedOn } from "./habit-score.ts";
import { addDays as addDate, getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import type { Habit, HistorySession, NutritionDay } from "./types.ts";

export const dayAfter = (key: string, n: number) => getLocalDateKey(addDate(parseLocalDateKey(key), n));

/** How far back a day can be answered for. Any further and it is invention. */
export const CLOSE_BACK = 2;

export interface Log {
  habits: Habit[];
  history: Record<string, HistorySession>;
  nutrition: Record<string, NutritionDay>;
  restDays?: Record<string, unknown>;
}

/** Whether anything about the day itself was written down. */
export function dayLogged(day: NutritionDay | undefined): boolean {
  if (!day) return false;
  return !!(
    day.items?.length ||
    day.creatine ||
    day.sleep?.hours ||
    day.bodyWeight ||
    day.water ||
    day.naps?.length ||
    day.activities?.length ||
    (day.closed && !day.closed.blank)
  );
}

/** Nothing at all, anywhere: a day the app was not opened. */
export function silentDay(log: Log, date: string): boolean {
  return (
    !log.history[date] &&
    !log.restDays?.[date] &&
    !dayLogged(log.nutrition[date]) &&
    !log.habits.some((h) => touchedOn(h, date))
  );
}

function didHabit(h: Habit, date: string): boolean {
  if (h.history?.[date] === true) return true;
  return Object.values(h.stepLog?.[date] ?? {}).some((n) => n > 0) || (h.amountLog?.[date] ?? 0) > 0;
}

export function showedUp(log: Log, date: string): boolean {
  return (
    !!log.history[date] ||
    !!log.restDays?.[date] ||
    !!log.nutrition[date]?.items?.length ||
    log.nutrition[date]?.closed?.training === "did" ||
    log.habits.some((h) => didHabit(h, date))
  );
}

/** The first day with anything in it. Nothing before it is a gap. */
export function firstDay(log: Log): string | null {
  const keys = [
    ...Object.keys(log.history),
    ...Object.keys(log.nutrition).filter((k) => dayLogged(log.nutrition[k])),
    ...log.habits.map(habitStart).filter((d): d is string => !!d),
  ];
  return keys.length ? keys.sort()[0]! : null;
}

export interface ClosingDay {
  date: string;
  /** Asked for that day and never answered. Empty when the habits were logged. */
  habits: Habit[];
  food: boolean;
  sleep: boolean;
}

/**
 * The most recent day worth asking about, or null.
 *
 * Only a real hole: no habit touched, or neither food nor sleep written down.
 * A day that was mostly logged is left alone, because a card that turns up
 * every morning about one missing number is a card nobody reads.
 */
export function dayToClose(log: Log, today: string): ClosingDay | null {
  const first = firstDay(log);
  if (!first) return null;
  for (let i = 1; i <= CLOSE_BACK; i++) {
    const date = dayAfter(today, -i);
    const day = log.nutrition[date];
    if (date < first || day?.closed) continue;
    const due = activeHabits(log.habits, date).filter((h) => (habitStart(h) ?? today) <= date);
    const habitsBlank = due.length > 0 && !log.habits.some((h) => touchedOn(h, date));
    const food = !day?.items?.length;
    const sleep = !day?.sleep?.hours;
    if (!habitsBlank && !(food && sleep)) continue;
    return { date, habits: habitsBlank ? due : [], food, sleep };
  }
  return null;
}

/** The usual night: the middle of the last fortnight's, to the half hour. */
export function usualSleep(nutrition: Record<string, NutritionDay>, before: string): number {
  const nights = Object.keys(nutrition)
    .filter((k) => k < before && nutrition[k]?.sleep?.hours && !nutrition[k]!.sleep!.recalled)
    .sort()
    .slice(-14)
    .map((k) => nutrition[k]!.sleep!.hours)
    .sort((a, b) => a - b);
  if (!nights.length) return 8;
  return Math.round(nights[Math.floor(nights.length / 2)]! * 2) / 2;
}

/**
 * The one thing to do on the way back: important, and usually managed.
 *
 * Habits that tick themselves are no use here, since there is nothing to press,
 * and nor is a quit habit, which is done by NOT doing something.
 */
export function comebackHabit(habits: Habit[], today: string): Habit | null {
  const rate = (h: Habit) => {
    let n = 0;
    for (let i = 1; i <= 30; i++) if (h.history?.[dayAfter(today, -i)] === true) n++;
    return n / 30;
  };
  const can = activeHabits(habits, today).filter(
    (h) => h.history?.[today] !== true && !h.auto && !(h.ramp && h.ramp.target < h.ramp.start),
  );
  const worth = (h: Habit) => (rate(h) + 0.2) * coefOf(h) * (h.steps?.length ? 0.8 : 1);
  return [...can].sort((a, b) => worth(b) - worth(a))[0] ?? null;
}

export interface Comeback {
  habit: Habit;
  /** Days in a row with nothing done, up to yesterday. */
  away: number;
}

/** Whether today is a day back, and what it asks for. Null on every other day. */
export function comebackOn(log: Log, today: string): Comeback | null {
  if (showedUp(log, today)) return null;
  const first = firstDay(log);
  if (!first) return null;
  let away = 0;
  for (let d = dayAfter(today, -1); d >= first && !showedUp(log, d); d = dayAfter(d, -1)) {
    // Everything put down on purpose is a holiday, not an absence.
    if (log.habits.length && log.habits.every((h) => restedOn(h, d))) return null;
    away++;
  }
  // Never showed up before means this is a start, not a return.
  if (!away || dayAfter(today, -away) <= first) return null;
  const habit = comebackHabit(log.habits, today);
  return habit ? { habit, away } : null;
}

/**
 * How many days off it usually takes to come back: the middle one of the gaps
 * in the last four months. Null until there has been a gap to come back from.
 */
export function usualComeback(log: Log, today: string): { days: number; times: number } | null {
  const first = firstDay(log);
  if (!first) return null;
  const from = dayAfter(today, -120);
  const gaps: number[] = [];
  let gap = 0;
  let started = false;
  for (let d = first > from ? first : from; d <= today; d = dayAfter(d, 1)) {
    if (!showedUp(log, d)) {
      gap++;
      continue;
    }
    if (started && gap) gaps.push(gap);
    started = true;
    gap = 0;
  }
  if (!gaps.length) return null;
  gaps.sort((a, b) => a - b);
  return { days: gaps[Math.floor((gaps.length - 1) / 2)]!, times: gaps.length };
}
