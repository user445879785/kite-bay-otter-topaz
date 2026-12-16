import assert from "node:assert/strict";
import { test } from "node:test";
import { canonicalExercise, liftName, mergeExercises, variantsOf } from "./exercise-variants.ts";
import { lastTimeFor } from "./last-time.ts";
import type { ExerciseDef, HistorySession, SessionExercise, WorkoutSet } from "./types.ts";

const set = (weight: number, reps: number): WorkoutSet => ({ weight, reps, done: true, type: "normal", failure: 2 }) as WorkoutSet;
const ex = (name: string, sets: WorkoutSet[], muscle = "Triceps"): SessionExercise =>
  ({ name, muscle, subTarget: "", targetKeys: ["chest"], sets }) as unknown as SessionExercise;
const day = (exercises: SessionExercise[]): HistorySession =>
  ({ split: "Pull", timestamp: 0, exercises, muscles: {} }) as unknown as HistorySession;
const def = (name: string, muscle: string, targetKeys: string[]): ExerciseDef =>
  ({ name, muscle, subTarget: muscle, targetKeys, position: "", risk: "", tier: "", isAxial: false, isBW: false }) as ExerciseDef;

const BASE = [def("Cable Triceps Pushdown (Straight/V)", "Triceps", ["triceps", "triceps_back"])];

test("a variant is its own lift name, and no variant leaves the name alone", () => {
  assert.equal(liftName({ name: "Cable triceps pushdown", variant: "Rope" }), "Cable triceps pushdown · Rope");
  assert.equal(liftName({ name: "Leg Press" }), "Leg Press");
});

test("old names become one exercise with variants, and a split session is put back together", () => {
  const history = {
    "2026-10-26": day([
      ex("Cable Triceps Pushdown (Straight/V)", [set(80, 8)]),
      ex("Rope tricep extensions", [set(40, 8)]),
      ex("Rope tricep push down", [set(50, 9)], "Chest"),
    ]),
    "2026-09-25": day([ex("Rest", [set(0, 0)], "Chest"), ex("Leg Press", [set(160, 10)], "Legs")]),
  };
  const r = mergeExercises({ history, customExercises: [def("Warm up", "Chest", [])] }, BASE);
  const s = r.history["2026-10-26"]!.exercises;
  assert.deepEqual(
    s.map((e) => liftName(e)),
    ["Cable triceps pushdown · Straight or V bar", "Cable triceps pushdown · Rope"],
  );
  // Both rope entries' sets, in the order they were logged.
  assert.deepEqual(s[1]!.sets.map((x) => x.weight), [40, 50]);
  // "Rest" is not an exercise; the leg press is untouched.
  assert.deepEqual(r.history["2026-09-25"]!.exercises.map((e) => e.name), ["Leg Press"]);
  assert.equal(r.dropped, 1);
  assert.equal(r.folded, 1);
  // The library gains the merged exercise with its variants and loses the junk.
  const parent = r.customExercises.find((d) => d.name === "Cable triceps pushdown");
  assert.ok(parent?.variants?.includes("Rope") && parent.variants.includes("V bar"));
  assert.ok(!r.customExercises.some((d) => d.name === "Warm up"));
});

test("an exercise filed under the wrong muscle moves, with its targets", () => {
  const history = { "2026-10-28": day([ex("Rope tricep push down", [set(60, 8)], "Chest")]) };
  const r = mergeExercises({ history, customExercises: [] }, BASE);
  const e = r.history["2026-10-28"]!.exercises[0]!;
  assert.equal(e.muscle, "Triceps");
  assert.deepEqual(e.targetKeys, ["triceps", "triceps_back"]);
  assert.ok(r.history["2026-10-28"]!.muscles.triceps);
  assert.ok(!r.history["2026-10-28"]!.muscles.chest);
});

test("last time is per variant", () => {
  const history = mergeExercises(
    {
      history: {
        "2026-10-20": day([ex("Rope tricep push down", [set(60, 8)])]),
        "2026-10-26": day([ex("Straight bar tricep extensions", [set(90, 8)])]),
      },
      customExercises: [],
    },
    BASE,
  ).history;
  assert.equal(lastTimeFor(history, "Cable triceps pushdown · Rope")?.sets[0]?.weight, 60);
  assert.equal(lastTimeFor(history, "Cable triceps pushdown · Straight bar")?.sets[0]?.weight, 90);
});

test("programmes naming an old exercise load the merged one, once it exists", () => {
  const db = [...BASE, def("Cable triceps pushdown", "Triceps", ["triceps"])];
  assert.deepEqual(canonicalExercise("Cable Triceps Pushdown (Straight/V)", db), {
    name: "Cable triceps pushdown",
    variant: "Straight or V bar",
  });
  // Before the clean-up has run, nothing is renamed.
  assert.deepEqual(canonicalExercise("Cable Triceps Pushdown (Straight/V)", BASE), {
    name: "Cable Triceps Pushdown (Straight/V)",
  });
});

test("the dropdown offers the library's variants, then any logged that it misses", () => {
  const db = [{ ...def("Lateral raise", "Shoulders", ["deltoids"]), variants: ["Cable", "Dumbbell"] }];
  const history = { "2026-12-01": day([{ ...ex("Lateral raise", [set(10, 12)]), variant: "Machine" }]) };
  assert.deepEqual(variantsOf("Lateral raise", db, history), ["Cable", "Dumbbell", "Machine"]);
});

test("a second run changes nothing", () => {
  const first = mergeExercises({ history: { d: day([ex("Kroc rows", [set(40, 10)])]) }, customExercises: [] }, BASE);
  const again = mergeExercises({ history: first.history, customExercises: first.customExercises }, BASE);
  assert.equal(again.renamed + again.folded + again.dropped, 0);
  assert.equal(again.history.d, first.history.d);
});
