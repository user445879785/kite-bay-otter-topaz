import assert from "node:assert/strict";
import { test } from "node:test";
import { applyResize, formOf, resizeOffer } from "./habit-resize.ts";
import { logAmount } from "./habit-ramp.ts";
import type { Habit } from "./types.ts";

const T = "2026-10-20";
const day = (n: number) => `2026-10-${String(n).padStart(2, "0")}`;
const range = (a: number, b: number) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
const habit = (id: string, ns: number[], more: Partial<Habit> = {}): Habit =>
  ({ id, name: id, desc: "", color: "#fff", goalDaysPerWeek: 7, since: "2026-09-01",
     history: Object.fromEntries(ns.map((n) => [day(n), true])), ...more }) as Habit;

test("the habit missed most is offered smaller sizes, a rest last", () => {
  const habits = [habit("ok", range(6, 19)), habit("bad", [6, 7]), habit("worst", [6])];
  const o = resizeOffer(habits, T)!;
  assert.equal(o.habit.id, "worst");
  assert.equal(o.way, "smaller");
  assert.deepEqual(o.options.map((x) => x.change.kind), ["mini", "days", "rest"]);
});

test("one offer a week, and none on thin evidence", () => {
  const habits = [habit("ok", range(6, 19)), habit("bad", [6])];
  assert.equal(resizeOffer(habits, T, day(14)), null);
  assert.ok(resizeOffer(habits, T, day(13)));
  // Only three days logged at all: the rest are blank, not misses.
  assert.equal(resizeOffer([habit("ok", [17, 18, 19]), habit("bad", [])], T), null);
});

test("a changed habit gets a fresh two weeks", () => {
  const habits = [habit("ok", range(6, 19)), habit("bad", [6], { resizedAt: day(15) })];
  assert.equal(formOf(habits[1]!, habits, T), null);
});

test("a shrunk habit that has gone well is offered back up; one never shrunk is not", () => {
  const good = range(6, 19);
  assert.equal(resizeOffer([habit("a", good)], T), null);
  assert.equal(resizeOffer([habit("a", good, { goalDaysPerWeek: 3 })], T), null);
  assert.equal(resizeOffer([habit("a", good, { mini: "Just 5 minutes counts" })], T)!.options[0]!.change.kind, "full");
  const cut = habit("a", good, { goalDaysPerWeek: 3, goalLog: [{ until: "2026-09-20", goal: 7 }] });
  assert.deepEqual(resizeOffer([cut], T)!.options[0]!.change, { kind: "days", goal: 4 });
});

test("rest and back, and undoing a rest the same day leaves no trace", () => {
  const h = applyResize(habit("a", []), { kind: "rest" }, day(10));
  assert.deepEqual(h.rests, [{ from: day(10) }]);
  assert.deepEqual(applyResize(h, { kind: "resume" }, day(15)).rests, [{ from: day(10), to: day(15) }]);
  assert.deepEqual(applyResize(h, { kind: "resume" }, day(10)).rests, []);
});

test("an easier ramp does not turn old misses into ticks", () => {
  const ramp = { start: 20, target: 60, step: 5, unit: "min" as const, advance: "earned" as const, from: day(10) };
  let h = habit("read", [], { ramp });
  h = logAmount(h, day(12), 12);
  assert.equal(!!h.history[day(12)], false);
  h = applyResize(h, { kind: "ramp", start: 10 }, T);
  h = logAmount(h, T, 10);
  assert.equal(h.history[T], true);
  assert.equal(!!h.history[day(12)], false);
});
