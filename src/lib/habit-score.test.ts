import assert from "node:assert/strict";
import { test } from "node:test";
import { coefOf, goalOn, habitConsistency, habitDayScore, habitRun, habitStreak } from "./habit-score.ts";
import type { Habit } from "./types.ts";

const h = (id: string, coef: number | undefined, history: Record<string, boolean>, goal = 7, since?: string): Habit =>
  ({ id, name: id, desc: "", color: "#fff", goalDaysPerWeek: goal, history, coef, since }) as Habit;

test("the day is a weighted average, like a school report", () => {
  const habits = [
    h("gym", 5, { "2026-10-01": true }, 7, "2026-09-01"),
    h("floss", 1, {}, 7, "2026-09-01"),
  ];
  // 5 of 6 coefficient points.
  assert.equal(habitDayScore(habits, "2026-10-01").score, 83);
  // Flip it: missing the gym is the bad day.
  const flipped = [h("gym", 5, {}, 7, "2026-09-01"), h("floss", 1, { "2026-10-01": true }, 7, "2026-09-01")];
  assert.equal(habitDayScore(flipped, "2026-10-01").score, 17);
});

test("unrated habits are coefficient 2, and out-of-range is clamped to the default", () => {
  assert.equal(coefOf(h("a", undefined, {})), 2);
  assert.equal(coefOf(h("a", 9, {})), 2);
  assert.equal(coefOf(h("a", 4, {})), 4);
});

test("days before a habit existed, and undone off-days of a part-week habit, are not misses", () => {
  const habits = [
    h("read", 2, { "2026-10-01": true }, 7, "2026-10-01"),
    h("run", 3, {}, 3, "2026-09-01"),
  ];
  assert.equal(habitDayScore(habits, "2026-09-30").score, null);
  assert.equal(habitDayScore(habits, "2026-10-01").score, 100);
});

test("the streak counts kept days (70+) and an open today does not break it", () => {
  const hist = { "2026-09-28": true, "2026-09-29": true, "2026-09-30": true };
  const habits = [h("gym", 5, hist, 7, "2026-09-28"), h("floss", 1, {}, 7, "2026-09-28")];
  // 83 each day for three days; today (10-01) nothing yet.
  assert.equal(habitStreak(habits, "2026-10-01"), 3);
  const gymOnly = [h("gym", 1, hist, 7, "2026-09-28"), h("floss", 1, {}, 7, "2026-09-28")];
  // 50 — below 70, never kept.
  assert.equal(habitStreak(gymOnly, "2026-10-01"), 0);
});

test("consistency averages the scored days and leaves an unkept today out", () => {
  const habits = [
    h("gym", 1, { "2026-09-30": true }, 7, "2026-09-28"),
    h("floss", 1, { "2026-09-30": true, "2026-09-29": true }, 7, "2026-09-28"),
  ];
  // 09-28 blank and left out, 09-29: 50, 09-30: 100, today open → 75.
  assert.equal(habitConsistency(habits, "2026-10-01"), 75);
});

test("a habit never ticked still counts today, but not before", () => {
  const habits = [h("gym", 2, { "2026-10-01": true }, 7, "2026-09-01"), h("new", 2, {}, 7)];
  assert.equal(habitDayScore(habits, "2026-10-01", "2026-10-01").score, 50);
  assert.equal(habitDayScore(habits, "2026-09-30", "2026-10-01").score, null, "nobody touched a habit: blank");
  assert.equal(habitDayScore([h("new", 2, {}, 7)], "2026-09-30", "2026-10-01").score, null);
});

const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;
const ticks = (...ns: number[]) => Object.fromEntries(ns.map((n) => [day(n), true]));

test("one miss bends the streak, two in a row end it", () => {
  const one = [h("gym", 1, ticks(1, 2, 3, 5, 6), 7, day(1))];
  assert.deepEqual(habitRun(one, day(7)), { n: 5, bent: false });
  // Yesterday missed, today open: hanging on.
  assert.deepEqual(habitRun(one, day(8)), { n: 5, bent: true });
  // Two gone: over.
  assert.deepEqual(habitRun(one, day(9)), { n: 0, bent: false });
  // Kept today after one miss: carries on.
  assert.deepEqual(habitRun([h("gym", 1, ticks(1, 2, 3, 5, 6, 8), 7, day(1))], day(8)), { n: 6, bent: false });
});

test("a day answered from memory holds the streak without adding to it", () => {
  const x = { ...h("gym", 1, ticks(1, 2, 3, 4), 7, day(1)), recalled: { [day(3)]: true as const } };
  assert.equal(habitStreak([x], day(5)), 3);
  assert.equal(habitDayScore([x], day(3), day(5)).score, 100);
});

test("answering that nothing was done is a zero; not answering is blank", () => {
  const x = h("gym", 1, ticks(1), 7, day(1));
  assert.equal(habitDayScore([x], day(2), day(5)).score, null);
  assert.equal(habitDayScore([{ ...x, recalled: { [day(2)]: true } }], day(2), day(5)).score, 0);
});

test("a rested habit is not scored, and a rest holds the streak", () => {
  const x = { ...h("gym", 1, ticks(1, 2, 6), 7, day(1)), rests: [{ from: day(3), to: day(6) }] };
  assert.equal(habitDayScore([x, h("read", 1, ticks(4), 7, day(1))], day(4), day(9)).rows.length, 1);
  assert.equal(habitStreak([x], day(7)), 3);
});

test("a new weekly goal leaves earlier days scored by the old one", () => {
  const x = { ...h("gym", 1, {}, 3, day(1)), goalLog: [{ until: day(5), goal: 7 }] };
  assert.equal(goalOn(x, day(4)), 7);
  assert.equal(goalOn(x, day(5)), 3);
  const other = h("read", 1, ticks(4, 5), 7, day(1));
  assert.equal(habitDayScore([x, other], day(4), day(9)).score, 50);
  assert.equal(habitDayScore([x, other], day(5), day(9)).score, 100);
});
