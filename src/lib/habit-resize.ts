/**
 * Habits that are the wrong size.
 *
 * A habit missed most days for two weeks is asking for more than there is, and
 * the useful answer is a smaller habit rather than a redder chart. One offer at
 * a time, once a week at most, and never on thin evidence: days nobody logged
 * say nothing about the habit and are left out of the count.
 */
import { addDays } from "./soma/dates.ts";
import { getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import { goalOn, habitStart, restedOn, touchedOn } from "./habit-score.ts";
import { formatAmount, isBuild, rungOn } from "./habit-ramp.ts";
import type { Habit } from "./types.ts";

export const LOOK_BACK = 14;
/** Known days needed before anything is said. */
export const MIN_KNOWN = 7;
export const STRUGGLING = 0.4;
export const STEADY = 0.9;
export const OFFER_EVERY = 7;

export type Resize =
  | { kind: "mini"; text: string }
  | { kind: "ramp"; start: number }
  | { kind: "days"; goal: number }
  | { kind: "rest" }
  | { kind: "resume" }
  | { kind: "full" };

export interface HabitForm {
  done: number;
  known: number;
  /** Done against what was asked for; 1 is all of it. */
  share: number;
}

const back = (today: string, n: number) => getLocalDateKey(addDays(parseLocalDateKey(today), -n));

/** How the last two weeks went, or null when too little is known to say. */
export function formOf(h: Habit, habits: Habit[], today: string): HabitForm | null {
  if (restedOn(h, today)) return null;
  const start = habitStart(h);
  if (!start) return null;
  const from = h.resizedAt && h.resizedAt > start ? h.resizedAt : start;
  let known = 0;
  let done = 0;
  let asked = 0;
  for (let i = 1; i <= LOOK_BACK; i++) {
    const d = back(today, i);
    if (d < from || restedOn(h, d) || !habits.some((x) => touchedOn(x, d))) continue;
    known++;
    asked += Math.min(7, goalOn(h, d)) / 7;
    if (h.history?.[d] === true) done++;
  }
  if (known < MIN_KNOWN || !asked) return null;
  return { done, known, share: done / asked };
}

export interface Offer {
  habit: Habit;
  form: HabitForm;
  way: "smaller" | "bigger";
  options: { label: string; note: string; change: Resize }[];
}

function smaller(h: Habit, today: string): Offer["options"] {
  const out: Offer["options"] = [];
  if (h.ramp && isBuild(h.ramp)) {
    const now = rungOn(h.ramp, today, h.amountLog);
    const half = Math.max(1, Math.floor(now / 2));
    if (half < now) {
      out.push({
        label: `Start again from ${formatAmount(half, h.ramp.unit)}`,
        note: `It asks for ${formatAmount(now, h.ramp.unit)} today`,
        change: { kind: "ramp", start: half },
      });
    }
  } else if (!h.auto && !h.steps?.length && !h.ramp && !h.mini) {
    out.push({
      label: "Make 5 minutes enough",
      note: "The small version counts as done",
      change: { kind: "mini", text: "Just 5 minutes counts" },
    });
  }
  const goal = h.goalDaysPerWeek ?? 7;
  if (goal > 3) out.push({ label: "3 days a week", note: `Instead of ${goal}`, change: { kind: "days", goal: 3 } });
  else if (goal > 1) out.push({ label: `${goal - 1} a week`, note: `Instead of ${goal}`, change: { kind: "days", goal: goal - 1 } });
  out.push({ label: "Rest it", note: "Stops counting, keeps its history", change: { kind: "rest" } });
  return out;
}

function bigger(h: Habit): Offer["options"] {
  if (h.mini) return [{ label: "Back to the full version", note: "The small one was a way in", change: { kind: "full" } }];
  const goal = h.goalDaysPerWeek ?? 7;
  // Only a habit that was cut down: nobody asked for "3 a week" to become 4.
  if (goal < 7 && h.goalLog?.length) {
    return [{ label: `${goal + 1} days a week`, note: `Instead of ${goal}`, change: { kind: "days", goal: goal + 1 } }];
  }
  return [];
}

/** The habits missed most days lately, worst first. */
export function struggling(habits: Habit[], today: string): { habit: Habit; form: HabitForm }[] {
  return habits
    .map((habit) => ({ habit, form: formOf(habit, habits, today) }))
    .filter((x): x is { habit: Habit; form: HabitForm } => !!x.form && x.form.share <= STRUGGLING)
    .sort((a, b) => a.form.share - b.form.share);
}

/** This week's one offer, or null. Shrinking comes before growing. */
export function resizeOffer(habits: Habit[], today: string, lastAnswered?: string): Offer | null {
  if (lastAnswered && lastAnswered > back(today, OFFER_EVERY)) return null;
  const worst = struggling(habits, today)[0];
  if (worst) return { ...worst, way: "smaller", options: smaller(worst.habit, today) };
  for (const habit of habits) {
    const form = formOf(habit, habits, today);
    if (!form || form.known < LOOK_BACK - 2 || form.share < STEADY) continue;
    const options = bigger(habit);
    if (options.length) return { habit, form, way: "bigger", options };
  }
  return null;
}

/** The habit at its new size. Nothing it did before changes. */
export function applyResize(h: Habit, change: Resize, today: string): Habit {
  const next: Habit = { ...h, resizedAt: today };
  switch (change.kind) {
    case "mini":
      return { ...next, mini: change.text };
    case "full":
      return { ...next, mini: undefined };
    case "ramp":
      return h.ramp ? { ...next, ramp: { ...h.ramp, start: change.start, from: today } } : h;
    case "days": {
      const goal = Math.max(1, Math.min(7, Math.round(change.goal)));
      return { ...next, goalDaysPerWeek: goal, goalLog: [...(h.goalLog ?? []), { until: today, goal: h.goalDaysPerWeek ?? 7 }] };
    }
    case "rest":
      return restedOn(h, today) ? h : { ...next, rests: [...(h.rests ?? []), { from: today }] };
    case "resume":
      return { ...next, rests: (h.rests ?? []).map((r) => (r.to ? r : { ...r, to: today })).filter((r) => r.to! > r.from) };
  }
}
