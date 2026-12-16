/**
 * One exercise, several ways of doing it.
 *
 * A triceps pushdown is a triceps pushdown whether the cable ends in a rope, a
 * straight bar or a V bar. Logged as three exercises, the history splits three
 * ways and each one looks like it stalled; logged as one, a rope session reads
 * as a 30% drop from last week's bar. So an exercise has a NAME (the movement,
 * what volume and the muscle count under) and an optional VARIANT (the tool or
 * attachment, what records and "last time" are kept per).
 *
 * There is no published conversion between attachments: grip and forearm
 * position change which head works and how many reps you get, and the gap is
 * personal. So variants are never folded into each other's numbers. Where the
 * app compares them it learns your own ratio (lib/strength-transfer.ts), and
 * `liftName` is what keeps each variant a separate key there.
 */

import type { ExerciseDef, HistorySession, SessionExercise } from "./types.ts";
import { tallyMuscles } from "./set-quality.ts";

/** The key one variant of one exercise is tracked under: "Cable triceps pushdown · Rope". */
export function liftName(ex: { name: string; variant?: string }): string {
  const v = ex.variant?.trim();
  return v ? `${ex.name} · ${v}` : ex.name;
}

interface Target {
  name: string;
  variant?: string;
  /** The muscle group, when the old entry was filed under the wrong one. */
  muscle?: string;
}

/**
 * The 2026-12-16 clean-up, agreed name by name: spellings of one exercise
 * folded together, and attachments of one movement turned into variants.
 */
export const EXERCISE_MERGE_V1: Record<string, Target> = {
  // Triceps
  "Rope tricep push down": { name: "Cable triceps pushdown", variant: "Rope" },
  "Rope tricep extensions": { name: "Cable triceps pushdown", variant: "Rope" },
  "Straight bar tricep extensions": { name: "Cable triceps pushdown", variant: "Straight bar" },
  "Cable Triceps Pushdown (Straight/V)": { name: "Cable triceps pushdown", variant: "Straight or V bar" },
  "Standing Low Pulley Overhead Tricep Extension": { name: "Overhead triceps extension", variant: "Cable" },
  "Tricep one dumbell over head": { name: "Overhead triceps extension", variant: "One dumbbell" },
  "EZ Bar Skullcrusher": { name: "Skull crusher", variant: "EZ bar" },
  "Triceps SC EZ bar": { name: "Skull crusher", variant: "EZ bar" },
  "Smith skull crusher dumbell": { name: "Skull crusher", variant: "Dumbbell" },
  "One arm isolated tricep extensions": { name: "One arm isolated tricep extensions", muscle: "Triceps" },
  // Biceps
  "One-Arm Dumbbell Preacher Curl": { name: "Preacher curl", variant: "One arm dumbbell" },
  "Dumbbell Preacher Curl": { name: "Preacher curl", variant: "Dumbbell" },
  "Bottom-half DB preacher curls": { name: "Preacher curl", variant: "Bottom half dumbbell" },
  "Bicep preacher machine": { name: "Preacher curl", variant: "Machine" },
  "Bar preacher curls cable machine": { name: "Preacher curl", variant: "Cable bar" },
  "Standing Barbell / EZ-Bar Curl": { name: "Biceps curl", variant: "Barbell or EZ bar" },
  "Camber curl": { name: "Biceps curl", variant: "Camber bar" },
  // Chest
  "Flat Barbell Bench Press": { name: "Flat bench press", variant: "Barbell" },
  "Flat bench press smith": { name: "Flat bench press", variant: "Smith" },
  "Flat Dumbbell Press": { name: "Flat bench press", variant: "Dumbbell" },
  "Incline Barbell Bench": { name: "Incline bench press", variant: "Barbell" },
  "Smith Machine Incline Press": { name: "Incline bench press", variant: "Smith" },
  "Incline Dumbbell Press": { name: "Incline bench press", variant: "Dumbbell" },
  "Machine Chest Press": { name: "Chest press machine", variant: "Standard" },
  "Kettler chest press": { name: "Chest press machine", variant: "Kettler" },
  "Multi function press": { name: "Chest press machine", variant: "Multi function" },
  "Weighted Chest Dips": { name: "Chest dips", variant: "Weighted" },
  "Bodyweight Chest Dips": { name: "Chest dips", variant: "Bodyweight" },
  "High-to-Low Cable Fly": { name: "Cable fly", variant: "High to low" },
  "Low-to-High Cable Fly": { name: "Cable fly", variant: "Low to high" },
  "BH DB pullover": { name: "Pullover" },
  "Pullover layed": { name: "Pullover" },
  // Back
  "Lat Pulldown (Wide/Neutral)": { name: "Lat pulldown", variant: "Wide or neutral bar" },
  "Pull down machine": { name: "Lat pulldown", variant: "Machine" },
  "1-arm half kneeling lat pulldown": { name: "Single-arm lat pulldown" },
  "Kneeling Single-Arm Lat Pulldown": { name: "Single-arm lat pulldown" },
  "Seated Cable Row (Wide)": { name: "Cable row", variant: "Seated wide" },
  "Standing Cable Row with a Wide Overhand (Pronated) Grip": { name: "Cable row", variant: "Standing wide" },
  "Chest-Supported T-Bar Row": { name: "Chest supported row", variant: "T bar" },
  "Omni-grip chest supported machine row": { name: "Chest supported row", variant: "Omni grip machine" },
  "Single-Arm Lat Cable Row": { name: "Single arm row", variant: "Cable" },
  "Kroc rows": { name: "Single arm row", variant: "Dumbbell" },
  "Bodyweight Pull-ups": { name: "Pull up" },
  "Pull Up: Video Exercise Guide & Tips": { name: "Pull up" },
  "Dumbbell Shrugs": { name: "Shrug", variant: "Dumbbell" },
  "Cable shrug in": { name: "Shrug", variant: "Cable" },
  "Cable shrugs": { name: "Shrug", variant: "Cable" },
  // Shoulders
  "Cable Lateral Raise": { name: "Lateral raise", variant: "Cable" },
  "Dumbbell Lateral Raise": { name: "Lateral raise", variant: "Dumbbell" },
  "Machine Shoulder Press": { name: "Shoulder press", variant: "Machine" },
  "Seated Dumbbell Shoulder Press": { name: "Shoulder press", variant: "Seated dumbbell" },
  "Standing arnold press": { name: "Arnold press" },
  "Standing Dumbbell Arnold Press": { name: "Arnold press" },
  "Face Pulls": { name: "Face pull" },
  "Omni-direction face pulls": { name: "Face pull" },
  "Dumbell front raises": { name: "Dumbell front raises", muscle: "Shoulders" },
  // Legs and forearms
  "Romanian Deadlift": { name: "Romanian deadlift" },
  "Romanian Deadlift (DB/Barbell)": { name: "Romanian deadlift" },
  "Forearme machine": { name: "Forearms machine", muscle: "Forearms" },
  "Forearms machine": { name: "Forearms machine", muscle: "Forearms" },
};

/** Logged as exercises, but they are not. */
export const NOT_EXERCISES = new Set(["Rest"]);

/** Library entries that were pasted page titles or placeholders. */
const JUNK_LIBRARY = /^(warm up.*|.*video exercise guide.*|\s*)$/i;

/** Which old name gives a merged exercise its muscle, targets and photo. */
const PRIMARY: Record<string, string> = {
  "Cable triceps pushdown": "Cable Triceps Pushdown (Straight/V)",
  "Overhead triceps extension": "Standing Low Pulley Overhead Tricep Extension",
  "Skull crusher": "EZ Bar Skullcrusher",
  "Preacher curl": "One-Arm Dumbbell Preacher Curl",
  "Biceps curl": "Standing Barbell / EZ-Bar Curl",
  "Flat bench press": "Flat Barbell Bench Press",
  "Incline bench press": "Smith Machine Incline Press",
  "Chest press machine": "Machine Chest Press",
  "Chest dips": "Weighted Chest Dips",
  "Cable fly": "High-to-Low Cable Fly",
  Pullover: "BH DB pullover",
  "Lat pulldown": "Lat Pulldown (Wide/Neutral)",
  "Single-arm lat pulldown": "1-arm half kneeling lat pulldown",
  "Cable row": "Seated Cable Row (Wide)",
  "Chest supported row": "Chest-Supported T-Bar Row",
  "Single arm row": "Single-Arm Lat Cable Row",
  "Pull up": "Bodyweight Pull-ups",
  Shrug: "Dumbbell Shrugs",
  "Lateral raise": "Cable Lateral Raise",
  "Shoulder press": "Machine Shoulder Press",
  "Arnold press": "Standing Dumbbell Arnold Press",
  "Face pull": "Omni-direction face pulls",
  "Romanian deadlift": "Romanian Deadlift (DB/Barbell)",
  "Forearms machine": "Forearms machine",
};

/** Variants offered for a merged exercise before you have logged them all. */
const EXTRA_VARIANTS: Record<string, string[]> = {
  "Cable triceps pushdown": ["V bar"],
};

const MUSCLE_KEYS: Record<string, { subTarget: string; targetKeys: string[] }> = {
  Triceps: { subTarget: "Triceps", targetKeys: ["triceps", "triceps_back"] },
  Biceps: { subTarget: "Biceps", targetKeys: ["biceps"] },
  Shoulders: { subTarget: "Front Delts", targetKeys: ["deltoids"] },
  Forearms: { subTarget: "Forearms", targetKeys: ["forearm", "forearm_back"] },
};

/**
 * Where an old name now lives, when the library already has the exercise it
 * was folded into. Programmes still name the old exercises; this is what
 * turns "Cable Triceps Pushdown (Straight/V)" in a split into the pushdown
 * with its variant, without rewriting every programme.
 */
export function canonicalExercise(name: string, db: ExerciseDef[]): { name: string; variant?: string } {
  const t = EXERCISE_MERGE_V1[name];
  if (!t || t.name === name) return { name };
  return db.some((d) => d.name === t.name) ? { name: t.name, variant: t.variant } : { name };
}

/** The variant used the last time this exercise was trained, to start from. */
export function lastVariantFor(history: Record<string, HistorySession>, name: string, before?: string): string | undefined {
  let at = "";
  let v: string | undefined;
  for (const [date, s] of Object.entries(history)) {
    if (before && date >= before) continue;
    if (!s?.exercises || date < at) continue;
    const m = s.exercises.find((e) => e.name === name);
    if (m) {
      at = date;
      v = m.variant;
    }
  }
  return v;
}

/** Every variant this exercise has: the library's list, then any logged that it misses. */
export function variantsOf(name: string, db: ExerciseDef[], history: Record<string, HistorySession>): string[] {
  const out: string[] = [...(db.find((d) => d.name === name)?.variants ?? [])];
  for (const s of Object.values(history)) {
    for (const e of s?.exercises ?? []) {
      if (e.name === name && e.variant && !out.includes(e.variant)) out.push(e.variant);
    }
  }
  return out;
}

export interface MergeInput {
  history: Record<string, HistorySession>;
  customExercises: ExerciseDef[];
  customRoutines?: Record<string, { name: string }[]>;
  live?: { exercises: SessionExercise[] } | null;
}

export interface MergeResult {
  history: Record<string, HistorySession>;
  customExercises: ExerciseDef[];
  customRoutines?: Record<string, { name: string }[]>;
  liveExercises?: SessionExercise[];
  /** Entries renamed or given a variant. */
  renamed: number;
  /** Entries folded into another entry of the same session. */
  folded: number;
  dropped: number;
}

function fixEntry(e: SessionExercise, parents: Map<string, ExerciseDef>): SessionExercise {
  const t = EXERCISE_MERGE_V1[e.name];
  if (!t) return e;
  const out: SessionExercise = { ...e, name: t.name };
  if (t.variant) out.variant = t.variant;
  const parent = parents.get(t.name);
  const muscle = t.muscle ?? parent?.muscle;
  if (muscle && muscle.toLowerCase() !== String(e.muscle).toLowerCase()) {
    out.muscle = muscle;
    const keys = parent && parent.targetKeys?.length ? parent : MUSCLE_KEYS[muscle];
    if (keys) {
      out.subTarget = keys.subTarget;
      out.targetKeys = [...keys.targetKeys];
    }
  }
  return out;
}

/**
 * The clean-up, as a pure function: history, the library and the routines
 * with every old name moved to its exercise and variant.
 *
 * Two entries of one session that land on the same exercise and variant (the
 * same rope pushdown logged under two names) become one, sets in order. "Rest"
 * entries go. Each session's muscle tally is recounted, since a pushdown filed
 * under Chest had been crediting the chest.
 */
export function mergeExercises(input: MergeInput, base: ExerciseDef[]): MergeResult {
  const all = new Map<string, ExerciseDef>();
  for (const d of base) all.set(d.name, d);
  for (const d of input.customExercises) all.set(d.name, d);

  // The merged exercises, built from their primary old entry.
  const parents = new Map<string, ExerciseDef>();
  const variantLists = new Map<string, string[]>();
  for (const t of Object.values(EXERCISE_MERGE_V1)) {
    if (t.variant) {
      const l = variantLists.get(t.name) ?? [];
      if (!l.includes(t.variant)) l.push(t.variant);
      variantLists.set(t.name, l);
    }
  }
  for (const [name, primary] of Object.entries(PRIMARY)) {
    const src = all.get(primary) ?? all.get(name);
    if (!src) continue;
    const t = EXERCISE_MERGE_V1[primary];
    const muscle = t?.muscle ?? src.muscle;
    const keys = muscle !== src.muscle ? MUSCLE_KEYS[muscle] : null;
    const variants = [...(variantLists.get(name) ?? []), ...(EXTRA_VARIANTS[name] ?? [])];
    parents.set(name, {
      ...src,
      name,
      muscle,
      ...(keys ? { subTarget: keys.subTarget, targetKeys: [...keys.targetKeys] } : {}),
      tier: src.tier || "Custom",
      ...(variants.length ? { variants } : {}),
    });
  }

  let renamed = 0;
  let folded = 0;
  let dropped = 0;
  const fixList = (list: SessionExercise[]): SessionExercise[] => {
    const out: SessionExercise[] = [];
    for (const e of list) {
      if (NOT_EXERCISES.has(e.name)) {
        dropped++;
        continue;
      }
      const f = fixEntry(e, parents);
      if (f !== e) renamed++;
      const twin = f !== e ? out.findIndex((o) => liftName(o) === liftName(f)) : -1;
      if (twin >= 0) {
        out[twin] = { ...out[twin]!, sets: [...out[twin]!.sets, ...f.sets] };
        folded++;
      } else out.push(f);
    }
    return out;
  };

  const history: Record<string, HistorySession> = {};
  for (const [date, s] of Object.entries(input.history)) {
    if (!s?.exercises) {
      history[date] = s;
      continue;
    }
    const before = renamed + folded + dropped;
    const exercises = fixList(s.exercises);
    history[date] = renamed + folded + dropped === before ? s : { ...s, exercises, muscles: tallyMuscles(exercises) };
  }

  // Library: old names out, merged exercises in, junk gone.
  const customExercises: ExerciseDef[] = [];
  const seen = new Set<string>();
  for (const d of input.customExercises) {
    if (JUNK_LIBRARY.test(d.name ?? "")) continue;
    const t = EXERCISE_MERGE_V1[d.name];
    if (t && t.name !== d.name) continue;
    if (parents.has(d.name)) continue;
    if (t?.muscle && t.muscle !== d.muscle) {
      const keys = MUSCLE_KEYS[t.muscle];
      customExercises.push({ ...d, muscle: t.muscle, ...(keys ? { subTarget: keys.subTarget, targetKeys: [...keys.targetKeys] } : {}) });
    } else customExercises.push(d);
    seen.add(d.name);
  }
  for (const p of parents.values()) if (!seen.has(p.name)) customExercises.push(p);

  let customRoutines = input.customRoutines;
  if (customRoutines) {
    customRoutines = Object.fromEntries(
      Object.entries(customRoutines).map(([k, list]) => {
        const names: { name: string }[] = [];
        for (const it of list) {
          const n = EXERCISE_MERGE_V1[it.name]?.name ?? it.name;
          if (!names.some((x) => x.name === n)) names.push({ ...it, name: n });
        }
        return [k, names];
      }),
    );
  }

  const liveExercises = input.live?.exercises ? fixList(input.live.exercises) : undefined;
  return { history, customExercises, customRoutines, liveExercises, renamed, folded, dropped };
}
