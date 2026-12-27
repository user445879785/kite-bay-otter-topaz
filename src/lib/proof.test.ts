import assert from "node:assert/strict";
import { test } from "node:test";
import { proofFor, proofSunday } from "./proof.ts";
import { addDays, getLocalDateKey, parseLocalDateKey } from "./soma/dates.ts";
import type { Habit, HistorySession, NutritionDay } from "./types.ts";

const SUN = "2026-12-27";
const ago = (n: number) => getLocalDateKey(addDays(parseLocalDateKey(SUN), -n));
const session = (weight: number, reps = 8, more = {}): HistorySession =>
  ({ exercises: [{ name: "Bench press", sets: [{ weight, reps, done: true, type: "normal", ...more }] }] }) as unknown as HistorySession;
const none = { history: {}, nutrition: {}, habits: [] };

test("the card belongs to Sunday and shows on Monday too", () => {
  assert.equal(proofSunday(SUN), SUN);
  assert.equal(proofSunday("2026-12-28"), SUN);
  assert.equal(proofSunday("2026-12-29"), null);
});

test("a stronger lift is stated as the two sets themselves", () => {
  const history = { [ago(45)]: session(60), [ago(38)]: session(60), [ago(10)]: session(65), [ago(3)]: session(62) };
  const p = proofFor({ ...none, history }, SUN);
  assert.equal(p.kind, "lift");
  assert.equal(p.title, "Bench press went from 60 kg × 8 to 65 kg × 8");
  assert.equal(p.detail, "Your best sets, 5 weeks apart.");
});

test("flat, short, or unfinished lifts are not wins", () => {
  const flat = { [ago(45)]: session(60), [ago(38)]: session(60), [ago(10)]: session(60), [ago(3)]: session(61) };
  assert.equal(proofFor({ ...none, history: flat }, SUN).kind, "missing");
  const quick = { [ago(9)]: session(60), [ago(7)]: session(60), [ago(5)]: session(70), [ago(3)]: session(70) };
  assert.notEqual(proofFor({ ...none, history: quick }, SUN).kind, "lift");
  const undone = { [ago(45)]: session(60), [ago(38)]: session(60), [ago(10)]: session(80, 8, { done: false }), [ago(3)]: session(80, 8, { done: false }) };
  assert.equal(proofFor({ ...none, history: undone }, SUN).kind, "missing");
});

test("sleep filled in from memory is never evidence", () => {
  const history: Record<string, HistorySession> = {};
  const build = (recalled: boolean) => {
    const nutrition: Record<string, NutritionDay> = {};
    for (let i = 0; i < 16; i++) {
      const good = i % 2 === 0;
      const d = ago(i * 4 + 1);
      history[d] = session(60, 8, good
        ? { limiter: "target", closeness: "nothing", burn: 3, failure: 3 }
        : { limiter: "choice", closeness: "reps_left", failure: 1 });
      nutrition[d] = { sleep: { hours: good ? 8 : 5, recalled } } as unknown as NutritionDay;
    }
    return proofFor({ history, nutrition, habits: [] }, SUN);
  };
  assert.equal(build(false).kind, "sleep");
  assert.equal(build(true).kind, "missing");
});

test("a habit's good week is compared only with days that were logged", () => {
  const history = Object.fromEntries([0, 1, 2, 3, 4, 10, 17].map((n) => [ago(n), true]));
  const h = (id: string, hist: Record<string, boolean>) =>
    ({ id, name: id, goalDaysPerWeek: 7, since: ago(60), history: hist }) as unknown as Habit;
  assert.equal(proofFor({ ...none, habits: [h("Read", history)] }, SUN).kind, "missing");
  const other = h("Walk", Object.fromEntries(Array.from({ length: 35 }, (_, i) => [ago(i), true])));
  const p = proofFor({ ...none, habits: [h("Read", history), other] }, SUN);
  assert.equal(p.title, "Read: 5 of 7 days this week");
  assert.equal(p.detail, "You averaged 0.5 a week over the month before.");
});

test("with nothing to say it says what is missing", () => {
  const p = proofFor(none, SUN);
  assert.equal(p.title, "Nothing certain to tell you yet");
  assert.match(p.detail, /6 workouts after a night of 7 hours or more and 6 after a shorter one/);
});
