import assert from "node:assert/strict";
import { test } from "node:test";
import { comebackOn, dayToClose, showedUp, usualComeback, usualSleep, type Log } from "./comeback.ts";
import { buildDayInputs } from "./day-inputs.ts";
import { scoreDay } from "./day-score.ts";
import type { Habit, HistorySession, NutritionDay } from "./types.ts";

const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;
const habit = (id: string, ns: number[], more: Partial<Habit> = {}): Habit =>
  ({ id, name: id, desc: "", color: "#fff", goalDaysPerWeek: 7, since: day(1),
     history: Object.fromEntries(ns.map((n) => [day(n), true])), ...more }) as Habit;
const food = (more: Partial<NutritionDay> = {}) =>
  ({ goals: { cals: 2500, protein: 150 }, water: 0, creatine: 0, items: [], ...more }) as unknown as NutritionDay;
const log = (more: Partial<Log> = {}): Log => ({ habits: [], history: {}, nutrition: {}, ...more });

test("an empty yesterday is asked about first, then the day before, and no further", () => {
  const l = log({ habits: [habit("read", [1, 2])] });
  const c = dayToClose(l, day(5))!;
  assert.equal(c.date, day(4));
  assert.deepEqual(c.habits.map((h) => h.id), ["read"]);
  l.nutrition[day(4)] = food({ closed: { blank: true } });
  assert.equal(dayToClose(l, day(5))!.date, day(3));
  l.nutrition[day(3)] = food({ closed: { food: "normal" } });
  assert.equal(dayToClose(l, day(5)), null);
});

test("a mostly logged day is left alone, and so is a brand new install", () => {
  const l = log({ habits: [habit("read", [3, 4])], nutrition: { [day(4)]: food({ sleep: { hours: 7 } }), [day(3)]: food({ sleep: { hours: 7 } }) } });
  assert.equal(dayToClose(l, day(5)), null);
  assert.equal(dayToClose(log({ habits: [habit("read", [], { since: day(5) })] }), day(5)), null);
});

test("the day back asks for one important thing that usually gets done", () => {
  const l = log({ habits: [
    habit("rare", [1], { coef: 5 }),
    habit("usual", [1, 2, 3, 4, 5, 6], { coef: 4 }),
    habit("auto", [1, 2, 3, 4, 5, 6], { coef: 5, auto: { kind: "protein" } }),
  ] });
  const c = comebackOn(l, day(9))!;
  assert.equal(c.habit.id, "usual");
  assert.equal(c.away, 2);
  // Anything done today ends it.
  l.habits[0]!.history[day(9)] = true;
  assert.equal(comebackOn(l, day(9)), null);
});

test("no comeback after a day that had something, a workout, or a holiday", () => {
  assert.equal(comebackOn(log({ habits: [habit("read", [1, 2, 3])] }), day(4)), null);
  const trained = log({ habits: [habit("read", [1])], history: { [day(3)]: {} as HistorySession } });
  assert.equal(comebackOn(trained, day(4)), null);
  const ate = log({ habits: [habit("read", [1])], nutrition: { [day(3)]: food({ items: [{}] as never }) } });
  assert.equal(comebackOn(ate, day(4)), null);
  assert.equal(comebackOn(log({ habits: [habit("read", [1])], restDays: { [day(3)]: 1 } }), day(4)), null);
  const off = log({ habits: [habit("read", [1, 2], { rests: [{ from: day(3) }] })] });
  assert.equal(comebackOn(off, day(6)), null);
  assert.equal(showedUp(trained, day(3)), true);
});

test("the usual comeback is the middle gap, not counting the one still open", () => {
  // Gaps: 3 (1 day), 5-6 (2 days), 8 (1 day); 10 onwards still open.
  const l = log({ habits: [habit("read", [1, 2, 4, 7, 9])] });
  assert.deepEqual(usualComeback(l, day(12)), { days: 1, times: 3 });
  assert.equal(usualComeback(log({ habits: [habit("read", [1, 2])] }), day(3)), null);
});

test("the usual night ignores nights filled in from memory", () => {
  const n = { [day(1)]: food({ sleep: { hours: 6.5 } }), [day(2)]: food({ sleep: { hours: 6.5 } }), [day(3)]: food({ sleep: { hours: 9, recalled: true } }) };
  assert.equal(usualSleep(n, day(4)), 6.5);
  assert.equal(usualSleep({}, day(4)), 8);
});

test("a day nobody logged has no score, rather than a skipped workout and no creatine", () => {
  const args = { session: null, previous: null, isTrainingDay: true, firstSession: "2020-01-01", habits: [] };
  const at = (d?: NutritionDay) => scoreDay(buildDayInputs({ ...args, date: "2020-02-02", nutrition: d ? { "2020-02-02": d } : {} }));
  assert.equal(at().tracked, 0);
  assert.equal(at(food()).tracked, 0);
  assert.equal(at(food({ closed: { blank: true } })).tracked, 0);
  assert.equal(at(food({ closed: { training: "skipped" } })).lines.find((l) => l.id === "workout")!.earned, 0);
  assert.equal(at(food({ closed: { training: "did" } })).lines.find((l) => l.id === "workout")!.earned, null);
  assert.equal(at(food({ sleep: { hours: 8 } })).lines.find((l) => l.id === "workout")!.earned, 0);
});
