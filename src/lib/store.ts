import { create } from "zustand";
import { asShifts, newShiftId, type Shift } from "./worklog";
import { newNapId } from "./naps";
import { draftPost, openWork } from "./step-work";

const newWaterId = () => `w-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
import { asFindings, isClosed, newFindingId, type Finding } from "./findings";
import { asTimeEntries, newTimeId, running, type TimeEntry } from "./time-tracking";
import { persist, type PersistStorage } from "zustand/middleware";
import msExercises from "./ms-exercises.json";
import {
  BASE_EXERCISE_DB,
  DEFAULT_GOALS,
  ROUTINE_PRESETS,
  SomaIntelligenceEngine,
  getLocalDateKey,
  ROTATION_SEQUENCE,
} from "./soma";
import type {
  ExerciseDef,
  FoodItem,
  Habit,
  HabitStep,
  HabitAuto,
  HabitRamp,
  ScreenTimeDay,
  HistorySession,
  LiveSession,
  NutritionDay,
  SessionExercise,
  Settings,
  LedgerEntry,
  MindEntry,
  TabId,
  TodoItem,
  TodoSlot,
  WorkoutSet,
} from "./types";
import CUSTOM_FOOD_SEED from "./custom-foods-seed.json";
import { correctCustomFoods } from "./food-corrections";
import { liveIsUntouched, withRescue } from "./live-guard";
import { cleanSlot } from "./timeline";
import { asGoals, type Goal } from "./life-goals";
import { asNotes, type Note } from "./notes";
import { conflictCopy } from "./notes-index";
import { sessionBurn } from "./training-burn";
import {
  defaultProgram, loadActiveId, loadPrograms, makeProgram, resolveActiveProgram, saveActiveId,
  savePrograms, type Program,
} from "./programs";
import { collectSideStores, restoreSideStores, type SideStores } from "./side-stores";
import { bumpStep, setAll as setAllSteps, setSteps } from "./habit-steps";
import { logAmount, rungOn, setRamp } from "./habit-ramp";
import { canTickOn } from "./habit-lock";
import { CLOSE_BACK, dayAfter } from "./comeback";
import { applyResize, type Resize } from "./habit-resize";
import { followsSettings, resolveGoals, sameGoals } from "./goals";
import { learn, unlearn, type LangTrack } from "./lang/study";
import type { LangCode, Level } from "./lang/words";
import { resolveTab } from "./tab-order";
import { isActive, scopeOf, type TodoScope } from "./todos";

/** One entry per language, with the words taken on either device kept. */
function mergeLangs(incoming: unknown, mine: LangTrack[]): LangTrack[] {
  const by = new Map<string, LangTrack>();
  for (const l of (Array.isArray(incoming) ? incoming : []) as LangTrack[]) {
    if (l?.code) by.set(l.code, { ...l, learned: [...(l.learned ?? [])] });
  }
  for (const l of mine ?? []) {
    const prior = by.get(l.code);
    if (!prior) {
      by.set(l.code, l);
      continue;
    }
    by.set(l.code, {
      ...prior,
      ...l,
      learned: [...new Set([...(prior.learned ?? []), ...(l.learned ?? [])])],
    });
  }
  return [...by.values()];
}
import { migrateToOneRow, reconcile, type WidgetPlacement } from "./dashboard-layout";

/** Only tabs the registry knows survive; each is reconciled against its own. */
function asLayouts(raw: unknown): Record<string, WidgetPlacement[]> {
  const out: Record<string, WidgetPlacement[]> = {};
  for (const [tab, list] of Object.entries((raw ?? {}) as Record<string, WidgetPlacement[]>)) {
    if (!Array.isArray(list)) continue;
    const clean = reconcile(list, tab);
    if (clean.length) out[tab] = clean;
  }
  return out;
}
import { clampMinutes as clampReading, elapsedMinutes } from "./reading-goal";
import { clampMinutes } from "./screen-time";
import { defaultLive, defaultSettings, seedHabits, seedHistory, seedNutrition } from "./seed";
import { tallyMuscles } from "./set-quality";
import { SHIPPED_FOODS, composeLibrary } from "./foods";
import { exerciseKey } from "./exercise-key";
import type { LoggedSet, LogOverrides } from "./training-log";
import { guessMuscles } from "./muscle-guess";
import { resolveSplitName } from "./split-match";
import { HOME_TAB } from "./tab-order";
import type { ScanRecord } from "./aether/scan-store";
import type { HungerEntry } from "./hunger";
import {
  deduct, giveBack, listCost, restock, withLowStock, type GroceryLine, type PantryItem,
} from "./pantry";
import { deloadSetCount, feederRamp } from "./autoregulate";
import { cleanDue } from "./due";
import {
  clampStep, cleanRoutine, newRoutineId, newStepId as newRoutineStepId, startRun,
  stepsOf as routineStepsOf, type Routine, type RoutineStep, type RunState,
} from "./routine";
import { defaultPlan, normalise, type TimeBlock } from "./day-plan";
import {
  addStep, cleanProject, moveStep, newProjectId, removeStep, setStep, stepsOf, type Project, type ProjectNote,
} from "./projects";
import { cleanTrade, newTradeId, type Trade, type TradeDraft } from "./trading";
import { exercisesToAdd, planImport, type ImportPlan, type RoutineCode } from "./routine-code";
import { lastSetAt, lastTimeFor } from "./last-time";
import { canonicalExercise, lastVariantFor, liftName, mergeExercises } from "./exercise-variants";

/**
 * A blank day.
 *
 * Carries NO bodyweight. It used to be stamped with the last weight on record,
 * so a day you merely looked at claimed a measurement you never took — and
 * since the weight chart and the bodyweight projection both scan for days that
 * have one, browsing back through the calendar quietly invented a flat line of
 * data points. A day you did not weigh yourself has no weight.
 *
 * Goals are targets rather than logged data, so they stay: without them the
 * day score has nothing to score against.
 */
function emptyDay(): NutritionDay {
  return {
    goals: { ...DEFAULT_GOALS },
    water: 0,
    creatine: 0,
    items: [],
  };
}

function lastWeight(nutrition: Record<string, NutritionDay>): number {
  const keys = Object.keys(nutrition)
    .filter((k) => nutrition[k]?.bodyWeight)
    .sort();
  const last = keys.length ? nutrition[keys[keys.length - 1]!]!.bodyWeight : 78;
  return last || 78;
}

export function exerciseUsesBar(name = "") {
  const n = name.toLowerCase();
  if (n.includes("dumbbell") || n.includes("cable") || n.includes("machine") || n.includes("pec deck"))
    return false;
  return /barbell|ez[- ]?(curl )?bar|ez bar|trap bar|hex bar|deadlift|smith/.test(n);
}

export interface SomaStore {
  hydrated: boolean;
  seeded: boolean;
  settings: Settings;
  history: Record<string, HistorySession>;
  nutrition: Record<string, NutritionDay>;
  habits: Habit[];
  customExercises: ExerciseDef[];
  customFoods: FoodItem[];
  live: LiveSession;
  activeDate: string;
  // Uses the shared TabId rather than a second copy of the union; the two
  // had already drifted apart once.
  tab: TabId;
  markHydrated: () => void;
  ensureSeed: () => void;
  mergeCustomFoods: () => void;
  hydratePrograms: () => void;
  programs: Program[];
  activeProgramId: string | null;
  activeProgram: () => Program;
  setPrograms: (programs: Program[]) => void;
  setActiveProgram: (id: string) => void;
  refreshScheduledDay: (force?: boolean) => void;
  purgeNutritionBefore: (cutoff: string) => number;
  upsertLibraryFood: (food: FoodItem) => void;
  foodLibrary: () => FoodItem[];
  findFoodByBarcode: (code: string) => FoodItem | null;
  rememberScannedFood: (food: FoodItem) => void;
  importFoods: (foods: FoodItem[]) => { added: number; updated: number };
  isFoodEdited: (name: string) => boolean;
  clearSeededHabitHistory: () => number;
  normalizeLive: () => void;
  rollDayIfNeeded: () => { rolled: boolean; saved: boolean };
  setTab: (tab: SomaStore["tab"]) => void;
  setActiveDate: (d: string) => void;
  patchSettings: (p: Partial<Settings>) => void;
  applyGoalsToOpenDays: () => number;
  ensureDay: (key?: string) => void;
  patchDay: (key: string, patch: Partial<NutritionDay>) => void;
  addFood: (item: FoodItem) => void;
  /**
   * The day, as twenty-four hours of blocks, per date.
   *
   * A date with no entry falls back to `defaultPlan()` rather than being
   * written on sight — the same rule nutrition learned the hard way. Browsing
   * the calendar must not create a plan for every day you looked at.
   */
  dayPlans: Record<string, TimeBlock[]>;
  /**
   * Screen time, per day, typed in by hand. iOS will not hand it over — see
   * lib/screen-time.ts for why that is a wall and not an oversight.
   */
  screenTime: Record<string, ScreenTimeDay>;
  /**
   * Where each arrangeable tab's widgets sit, and how wide. Keyed by tab, so
   * rearranging Mind cannot disturb Home. See lib/dashboard-layout.ts.
   */
  layouts: Record<string, WidgetPlacement[]>;
  /** Minutes read per day. See lib/reading-goal.ts. */
  reading: Record<string, number>;
  /** Languages being learned, the level in each, and the words taken. */
  langs: LangTrack[];
  /**
   * When the reading timer was started, or null.
   *
   * PERSISTED on purpose: a timer that forgets itself when the app is
   * backgrounded is a timer nobody trusts, and reading is exactly the activity
   * during which you put the phone down.
   */
  readingSince: number | null;
  /**
   * Whether the Home page is in edit mode. Deliberately NOT persisted: an app
   * that reopens into a mode you forgot you left on looks broken.
   */
  editingDashboard: boolean;
  /**
   * The book that was open when the app went away, or null.
   *
   * PERSISTED, and the distinction it draws is the whole point: this is set
   * while a book is OPEN and cleared when you close it. So "left it on" means
   * left — walked away, locked the phone, got killed in the background — and
   * not "finished with". Shut the book and the app opens on Home next time,
   * the way it always did.
   */
  readingBook: string | null;
  setReadingBook: (id: string | null) => void;
  /**
   * A book another card has asked to open, at a passage inside it.
   *
   * The highlights list and the shelf are separate widgets on the same page
   * with no way to talk to each other, and "take me to this one" has to cross
   * that gap. A field rather than a prop chain because the two are siblings
   * under a layout grid that reorders them.
   *
   * Deliberately NOT persisted. It is a request made a moment ago, and an app
   * that reopens by throwing you into chapter nine of a book you closed last
   * week has not remembered anything useful — it has lost your place.
   */
  openBookAt: { bookId: string; chapter: number; offset: number } | null;
  /** Ask for a book to be opened at a character offset in a chapter. */
  askForBook: (bookId: string, chapter: number, offset: number) => void;
  /** Said by whoever honoured the request, so it is not honoured twice. */
  bookOpened: () => void;
  planFor: (date?: string) => TimeBlock[];
  setDayPlan: (date: string, blocks: TimeBlock[]) => void;
  resetDayPlan: (date: string) => void;
  /** Record a day's screen time. Replaces whatever was there. */
  logScreenTime: (date: string | undefined, entry: ScreenTimeDay) => void;
  clearScreenTime: (date?: string) => void;
  /** Set a day's reading minutes outright. Zero clears the day. */
  logReading: (minutes: number, date?: string) => void;
  /** Add to a day's reading minutes. */
  addReading: (minutes: number, date?: string) => void;
  /** Start learning a language. A language already on the list is left alone. */
  addLang: (code: LangCode, level: Level) => void;
  setLangLevel: (code: LangCode, level: Level) => void;
  removeLang: (code: LangCode) => void;
  learnWord: (code: LangCode, word: string) => void;
  unlearnWord: (code: LangCode, word: string) => void;
  startReading: () => void;
  stopReading: () => number;
  /** A tab's layout, reconciled against its registry. Never stored raw. */
  layoutFor: (tab: string) => WidgetPlacement[];
  setLayout: (tab: string, layout: WidgetPlacement[]) => void;
  /** Back to the shipped arrangement for that tab, by forgetting the stored one. */
  resetLayout: (tab: string) => void;
  setEditingDashboard: (on: boolean) => void;
  /** The short list of things to do. Nothing clever: a line and a box. */
  todos: TodoItem[];
  /**
   * Timed runs of several things back to back. See lib/routine.ts.
   *
   * `routineRun` is deliberately NOT persisted: a run is a thing happening
   * now, and restoring one from three days ago would report you as nineteen
   * minutes behind on a morning that is over.
   */
  dayRoutines: Routine[];
  dayRoutineRun: RunState | null;
  addDayRoutine: (name: string, windowSeconds: number, color: string) => string;
  patchDayRoutine: (id: string, patch: Partial<Omit<Routine, "id">>) => void;
  removeDayRoutine: (id: string) => void;
  restoreDayRoutine: (idx: number, routine: Routine) => void;
  addDayRoutineStep: (id: string, step: Omit<RoutineStep, "id">) => void;
  patchDayRoutineStep: (id: string, stepId: string, patch: Partial<Omit<RoutineStep, "id">>) => void;
  removeDayRoutineStep: (id: string, stepId: string) => void;
  moveDayRoutineStep: (id: string, stepId: string, to: number) => void;
  beginDayRoutine: (id: string) => void;
  setDayRoutineRun: (run: RunState | null) => void;
  /** Things with a finish line. See lib/projects.ts. */
  projects: Project[];
  /** Goals for the week, month and year. See lib/life-goals.ts. */
  goals: Goal[];
  /** The Obsidian vault's notes, mirrored by the device that has the folder. See lib/notes.ts. */
  notes: Note[];
  /** Adds or replaces notes, by path. */
  putNotes: (notes: Note[]) => void;
  /** Keeps another device's version of a note that was changed on both, beside this one. */
  keepConflict: (theirs: string) => void;
  removeNotes: (ids: string[]) => void;
  addGoal: (goal: Omit<Goal, "id" | "createdAt" | "done">) => string;
  patchGoal: (id: string, patch: Partial<Omit<Goal, "id">>) => void;
  removeGoal: (id: string) => void;
  restoreGoal: (idx: number, goal: Goal) => void;
  /** The trading journal. See lib/trading.ts for the rules it enforces. */
  trades: Trade[];
  addProject: (name: string, color: string) => string;
  patchProject: (id: string, patch: Partial<Omit<Project, "id">>) => void;
  /** Shifts worked for clients. See lib/worklog.ts. */
  shifts: Shift[];
  /** Starts a shift for a client, closing any that is open. */
  clockIn: (client: string) => string;
  /** Starts a break, or ends the one running. */
  toggleBreak: () => void;
  /** Ends the open shift (and any running break). Returns its id. */
  clockOut: () => string | null;
  addShift: (s: Omit<Shift, "id">) => string;
  patchShift: (id: string, patch: Partial<Omit<Shift, "id">>) => void;
  removeShift: (id: string) => void;
  restoreShift: (idx: number, s: Shift) => void;
  /**
   * Carry an activity into its project: its next step becomes (or updates) a
   * step there, and its notes become (or update) an entry in the project's
   * notes feed. Safe to call repeatedly — it never duplicates.
   */
  fileActivity: (shiftId: string, activityId: string) => void;
  /** Add or edit (by id) a note in a project's feed; empty text removes it. */
  upsertProjectNote: (projectId: string, note: ProjectNote) => void;
  /** Audit findings, each on a project. See lib/findings.ts. */
  findings: Finding[];
  addFinding: (f: Omit<Finding, "id" | "createdAt">) => string;
  patchFinding: (id: string, patch: Partial<Omit<Finding, "id">>) => void;
  removeFinding: (id: string) => void;
  restoreFinding: (idx: number, f: Finding) => void;
  /** Hours on projects. See lib/time-tracking.ts. */
  timeEntries: TimeEntry[];
  /** Starts a timer on a project, stopping any that is running. */
  startTimer: (projectId: string, note?: string, stepId?: string) => void;
  stopTimer: () => void;
  addTimeEntry: (e: Omit<TimeEntry, "id">) => void;
  patchTimeEntry: (id: string, patch: Partial<Omit<TimeEntry, "id">>) => void;
  removeTimeEntry: (id: string) => void;
  restoreTimeEntry: (idx: number, e: TimeEntry) => void;
  removeProject: (id: string) => void;
  restoreProject: (idx: number, project: Project) => void;
  /** Opens a trade. The gate runs in the view; this records what was decided. */
  addTrade: (draft: TradeDraft, equity: number) => string;
  closeTrade: (id: string, exit: number, opts?: { closedEarly?: boolean; note?: string }) => void;
  patchTrade: (id: string, patch: Partial<Trade>) => void;
  removeTrade: (id: string) => void;
  restoreTrade: (idx: number, trade: Trade) => void;
  addProjectStep: (id: string, label: string) => void;
  setProjectStep: (id: string, stepId: string, done: boolean) => void;
  renameProjectStep: (id: string, stepId: string, label: string) => void;
  /** Minutes the step should take; undefined clears it. */
  setStepEstimate: (id: string, stepId: string, minutes: number | undefined) => void;
  /** ▶ on a step: start working on it (stopping any other step or timer). */
  startStepWork: (id: string, stepId: string) => void;
  /** ■: stop whatever step is being worked on. */
  stopStepWork: () => void;
  /** Turn steps' unposted worked time into entries: one merged, or one each. Returns how many entries. */
  postStepWork: (id: string, stepIds: string[], mode: "merge" | "separate") => number;
  moveProjectStep: (id: string, stepId: string, delta: number) => void;
  removeProjectStep: (id: string, stepId: string) => void;
  /** Defaults to the day list — see lib/todos.ts for what that means. */
  addTodo: (text: string, scope?: TodoScope) => void;
  toggleTodo: (id: string) => void;
  renameTodo: (id: string, text: string) => void;
  /** Set or clear a to-do's deadline. Null clears it. */
  setTodoDue: (id: string, due: string | null) => void;
  /** Puts a to-do on the timeline at a time, or takes it off (null). */
  setTodoSlot: (id: string, slot: TodoSlot | null) => void;
  /** A new to-do, straight onto the timeline. */
  addTodoAt: (text: string, slot: TodoSlot) => void;
  /** Move it onto the other list, dated as of right now. */
  setTodoScope: (id: string, scope: TodoScope) => void;
  removeTodo: (id: string) => void;
  restoreTodo: (idx: number, todo: TodoItem) => void;
  /**
   * Sweep what is done, on one list, out of the active view.
   *
   * Not a delete — see `TodoItem.cleared`. Returns how many moved, for the
   * toast.
   */
  clearDoneTodos: (scope: TodoScope) => number;
  /** What is in the house, and the list of what is not. */
  pantry: PantryItem[];
  grocery: GroceryLine[];
  addStock: (item: Omit<PantryItem, "id">) => void;
  updateStock: (id: string, patch: Partial<PantryItem>) => void;
  removeStock: (id: string) => void;
  addGroceryLine: (line: Omit<GroceryLine, "id">) => void;
  updateGroceryLine: (id: string, patch: Partial<GroceryLine>) => void;
  removeGroceryLine: (id: string) => void;
  /** Take a confirmed portion out of stock, raising a line if it runs low. */
  takeFromPantry: (item: FoodItem, date?: string) => void;
  /** Pull everything that has fallen low onto the list. */
  raiseLowStock: () => number;
  /** Put the shopping away: restock, remember prices, file one expense. */
  buyGroceries: (category?: string) => number;
  /** Put food on the plan for a date without counting it. */
  planFood: (item: FoodItem, date?: string) => void;
  /** Move a planned item into the day's real intake. */
  confirmPlanned: (idx: number, date?: string) => void;
  /**
   * The reverse of confirmPlanned: an eaten item goes back to the plan
   * (grayed, uncounted) and its portion back into the cupboard.
   */
  unconfirmFood: (idx: number, date?: string) => void;
  /** Everything still on the plan, eaten at once. */
  confirmAllPlanned: (date?: string) => void;
  removePlanned: (idx: number, date?: string) => void;
  restorePlanned: (idx: number, item: FoodItem, date?: string) => void;
  removeFood: (idx: number) => void;
  /** Record meal verdicts. Only keys not already there are written: a verdict is final. */
  lockMealVerdicts: (date: string, verdicts: Record<string, import("./meal-verdict.ts").MealVerdict>) => void;
  restoreFood: (idx: number, item: FoodItem, date?: string) => void;
  addWater: (ml: number) => void;
  setWater: (ml: number) => void;
  /** Undo one logged water change: its amount comes back off (or back on). */
  removeWaterEntry: (id: string) => void;
  updateFood: (idx: number, item: FoodItem) => void;
  moveFoodToMeal: (idx: number, meal: string) => void;
  addCustomFood: (food: FoodItem) => boolean;
  removeCustomFood: (name: string) => void;
  addCreatine: (g: number) => void;
  resetCreatine: () => void;
  logSleep: (hours: number, quality?: number | null) => void;
  /** A nap on the active day, `minutes` long, starting at `at` (ms, default now). */
  addNap: (minutes: number, at?: number) => void;
  removeNap: (id: string) => void;
  logWeight: (kg: number) => void;
  logMeasurements: (m: Record<string, number>) => void;
  logReadiness: (soreness: number, stress: number) => void;
  toggleHabit: (id: string, date?: string) => void;
  /** One more repetition of a step, wrapping to none once it is over target. */
  bumpHabitStep: (id: string, stepId: string, date?: string) => void;
  /** Replace a habit's checklist, re-deriving the days that carry counts. */
  setHabitSteps: (id: string, steps: HabitStep[]) => void;
  /** Record what was actually done today. Null clears the day back to blank. */
  logHabitAmount: (id: string, value: number | null, date?: string) => void;
  /**
   * Answer for a recent day from memory: which of `asked` were done, and
   * roughly how the rest went. The one way to write to a past day's habits,
   * and only as far back as CLOSE_BACK. `blank` leaves the day unanswered.
   */
  closeDay: (date: string, answer: ClosedDay) => void;
  /** Make a habit smaller or bigger, put it down, or pick it back up. */
  resizeHabit: (id: string, change: Resize) => void;
  /** Undo a resize: the size from `before`, keeping anything logged since. */
  restoreHabitSize: (before: Habit) => void;
  /** Attach, replace or remove a habit's daily ramp. */
  setHabitRamp: (id: string, ramp: HabitRamp | null) => void;
  addHabit: (h: Omit<Habit, "id" | "history">) => void;
  /** Roughly how long the habit takes, for building routines out of habits. */
  setHabitSeconds: (id: string, seconds: number | null) => void;
  /** How much the habit counts in the habit score, 1-5. */
  setHabitCoef: (id: string, coef: number) => void;
  /** Tick it automatically when today's data meets the rule; null turns it off. */
  setHabitAuto: (id: string, auto: HabitAuto | null) => void;
  removeHabit: (id: string) => void;
  addHabitNote: (id: string, text: string) => void;
  setHabitColor: (id: string, color: string) => void;
  removeHabitNote: (id: string, noteId: string) => void;
  /** The habits side panel. Not persisted: it is where you are, not data. */
  habitsOpen: boolean;
  setHabitsOpen: (open: boolean) => void;
  /**
   * Put a deleted habit back where it was, history and all.
   *
   * By index rather than appended: a habit removed by a mis-swipe should
   * reappear in the place the eye left it, and a streak someone has kept for
   * months must survive the undo intact.
   */
  restoreHabit: (idx: number, habit: Habit) => void;
  allExercises: () => ExerciseDef[];
  routines: () => Record<string, { name: string }[]>;
  lastPerformance: (name: string) => WorkoutSet | null;
  loadSplit: (name: string) => void;
  addExercise: (name: string) => void;
  addCustomExercise: (ex: ExerciseDef) => void;
  upsertCustomExercise: (ex: ExerciseDef) => void;
  importExercises: (list: { name: string; muscle?: string; img?: string; tier?: string }[]) => void;
  updateSet: (exIdx: number, setIdx: number, patch: Partial<WorkoutSet>) => void;
  updateExercise: (exIdx: number, patch: Partial<SessionExercise>) => void;
  addSet: (exIdx: number, type?: WorkoutSet["type"]) => void;
  removeSet: (exIdx: number, setIdx: number) => void;
  removeExercise: (exIdx: number) => void;
  cycleSetType: (exIdx: number, setIdx: number) => void;
  insertFeederRamp: (exIdx: number, setIdx: number) => void;
  quickRateFeeder: (exIdx: number, setIdx: number, rpe: number) => void;
  cycleGrip: (exIdx: number, setIdx: number) => void;
  cycleSuperset: (exIdx: number) => void;
  swapExercise: (exIdx: number, name: string) => void;
  /**
   * Pick the tool or attachment for an exercise on the sheet. With nothing
   * ticked yet the sets are laid out again from that variant's last time; a
   * name not in the exercise's list is added to it.
   */
  setExerciseVariant: (exIdx: number, variant: string | undefined) => void;
  /** The exercise clean-up (lib/exercise-variants.ts): in full once, then only for sessions logged under an old name. Null when nothing changed. */
  runExerciseMerge: () => { renamed: number; folded: number; dropped: number } | null;
  snapshot: () => void;
  undo: () => void;
  redo: () => void;
  startRest: (seconds: number) => void;
  clearRest: () => void;
  saveWorkout: () => HistorySession | null;
  resetLive: () => void;
  startBackfill: (date: string, split?: string) => void;
  setLiveDate: (date: string) => void;
  resumeFinished: () => void;
  /**
   * Open a saved day in the logger, ready to edit. A session saved on another
   * device arrives in history only — the logger and its summary screen are
   * per device — so this is how the PC edits the phone's workout.
   */
  openSavedSession: (date: string) => void;
  moveSession: (from: string, to: string) => string | null;
  deleteSession: (date: string) => void;
  restoreSession: (date: string, session: HistorySession) => boolean;
  renameSession: (date: string, split: string) => void;
  patchHistorySet: (date: string, exIdx: number, setIdx: number, patch: Partial<WorkoutSet>) => void;
  removeHistorySet: (date: string, exIdx: number, setIdx: number) => void;
  removeHistoryExercise: (date: string, exIdx: number) => void;
  logOverrides: LogOverrides;
  setImportedDay: (exerciseName: string, date: string, sets: LoggedSet[] | null) => void;
  clearImportedOverride: (exerciseName: string, date: string) => void;
  routineFromSession: (date: string, name: string) => string | null;
  repeatSession: (date: string) => boolean;
  saveRoutine: (name: string, list: { name: string }[], original?: string) => string | null;
  /**
   * Apply a pasted routine code: its exercise definitions first, then its
   * routines. See lib/routine-code.ts for why the definitions travel with it.
   */
  importRoutineCode: (code: RoutineCode) => ImportPlan;
  deleteRoutine: (name: string) => void;
  /**
   * A line about a day, for anything the app has no field for — an
   * appointment, a plan, why a week went badly. Keyed by date, empty string
   * means deleted rather than kept as a blank.
   */
  dayNotes: Record<string, string>;
  setDayNote: (date: string, note: string) => void;
  /**
   * Days saved as rest and recovery, with when. Kept apart from history on
   * purpose: everything that counts sessions — streaks, weekly frequency,
   * volume, progression — reads history, and an empty session there would
   * count as a workout that never happened.
   */
  restDays: Record<string, number>;
  logRestDay: (date: string, on: boolean) => void;
  /**
   * Face and posture scans, analysis and all.
   *
   * In the main store rather than a side key, so they are in the backup by
   * construction — the rule the side-stores work established after four things
   * had already been forgotten that way.
   */
  /** Times you were hungry, which on a surplus is a fact worth keeping. */
  hunger: HungerEntry[];
  logHunger: (level: 1 | 2 | 3, note?: string) => void;
  removeHunger: (at: string) => void;
  restoreHunger: (index: number, entry: HungerEntry) => void;
  scans: ScanRecord[];
  addScan: (scan: ScanRecord) => void;
  removeScan: (id: string) => void;
  /** Merge a re-measurement into a stored scan, keeping its id, date and kind. */
  updateScan: (id: string, patch: Partial<Omit<ScanRecord, "id" | "date" | "kind">>) => void;
  restoreScan: (index: number, scan: ScanRecord) => void;
  /**
   * Move a scan to the pose it was really taken at. Its measurements were
   * taken as the wrong pose, so it is marked for re-analysis.
   */
  refileScan: (id: string, kind: ScanRecord["kind"], side?: "left" | "right") => void;
  /** Money and mind, both dated logs, both persisted with everything else. */
  ledger: LedgerEntry[];
  mind: MindEntry[];
  addLedger: (e: Omit<LedgerEntry, "id">) => void;
  updateLedger: (id: string, patch: Partial<LedgerEntry>) => void;
  removeLedger: (id: string) => void;
  restoreLedger: (index: number, entry: LedgerEntry) => void;
  addMind: (e: Omit<MindEntry, "id">) => string;
  updateMind: (id: string, patch: Partial<MindEntry>) => void;
  removeMind: (id: string) => void;
  restoreMind: (index: number, entry: MindEntry) => void;
  exportJson: () => string;
  importJson: (raw: string, mode?: "merge" | "replace") => boolean;
  applySideStores: (incoming: unknown, mode: "merge" | "replace") => void;
  resetAll: () => void;
}

/**
 * The shipped rotation, built once.
 *
 * Exported so no other module builds its own copy: two structurally equal
 * programmes are still two objects, and one of them coming out of a selector
 * or into a memo dependency starts the same render loop again.
 *
 * Module scope so it is referentially stable — rebuilding it per call is what
 * made the selector return a new object every render.
 */
export const BUILT_IN_PROGRAM = defaultProgram(ROTATION_SEQUENCE);

/** A short unique id; crypto.randomUUID is not in every WebView this runs in. */
/** The answers given when closing a day. See lib/comeback.ts. */
export interface ClosedDay {
  blank?: boolean;
  /** Habit ids that were asked about, and those of them that were done. */
  asked?: string[];
  done?: string[];
  food?: "less" | "normal" | "more";
  training?: "did" | "skipped";
  sleep?: number | null;
}

/**
 * The day a live session was trained on: the day its first set was ticked,
 * else the day its sheet was made. Null when it holds no sign of either.
 */
export function trainedDay(live: { firstSetAt: number | null; date?: string }): string | null {
  if (live.firstSetAt) return getLocalDateKey(new Date(live.firstSetAt));
  return live.date ?? null;
}

/**
 * A timestamp on day `key`, keeping `at`'s time of day when `at` falls on
 * another day: a session filed under a date must not carry a timestamp from
 * a different one, or anything that orders by timestamp disagrees with it.
 */
export function stampOnDay(key: string, at: number): number {
  const when = new Date(at);
  if (getLocalDateKey(when) === key) return at;
  const [y, m, d] = key.split("-").map(Number);
  return new Date(y!, (m ?? 1) - 1, d ?? 1, when.getHours(), when.getMinutes(), when.getSeconds()).getTime();
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * A projects list read back from a backup.
 *
 * Every field is repaired rather than trusted: a backup is a file the user can
 * edit, and one malformed step should cost that step, not the whole board.
 */
function asRoutines(raw: unknown): Routine[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(cleanRoutine).filter((r): r is Routine => r !== null);
}

function asProjects(raw: unknown): Project[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(cleanProject).filter((p): p is Project => p !== null);
}

/** A trade list read back from a backup. */
function asTrades(raw: unknown): Trade[] {
  if (!Array.isArray(raw)) return [];
  return raw.map(cleanTrade).filter((t): t is Trade => t !== null);
}

/** Fold two id-keyed lists together, with `mine` winning a collision. */
function mergeById<T extends { id: string }>(incoming: T[], mine: T[]): T[] {
  const out = new Map<string, T>();
  for (const x of incoming) out.set(x.id, x);
  for (const x of mine) out.set(x.id, x);
  return [...out.values()];
}

const SUPERSETS = ["", "A", "B", "C", "D"];

/**
 * localStorage, with an unversioned entry reported as version 0.
 *
 * See the note on `storage` below: this is what makes the first migration
 * reach the installs that actually need it. Everything else is the default
 * JSON behaviour, written out because supplying `storage` replaces it whole.
 */
/**
 * The one localStorage key this store owns.
 *
 * Named rather than written out at each of the four places that touch it, so
 * "which key does the app persist under" has a single answer — and so the
 * backup-coverage guard can still read it. That guard walks the source for
 * every browser-storage write and resolves a named constant back to its
 * literal; a bare `name` parameter it can only report as an unaccounted key,
 * which is the right answer to give and the wrong thing to have written.
 */
const PERSIST_KEY = "soma-smart-coach-v1";

const somaStorage: PersistStorage<unknown> = {
  getItem: () => {
    try {
      const raw = localStorage.getItem(PERSIST_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as { state: unknown; version?: unknown };
      return {
        state: parsed.state,
        version: typeof parsed.version === "number" ? parsed.version : 0,
      };
    } catch {
      // Unparseable, or storage blocked. Treated as a fresh install, which is
      // what it is from here: there is nothing to restore.
      return null;
    }
  },
  setItem: (_name, value) => {
    pendingSave = value;
    if (saveTimer === null) saveTimer = setTimeout(flushSave, SAVE_EVERY_MS);
  },
  removeItem: () => {
    pendingSave = null;
    if (saveTimer !== null) clearTimeout(saveTimer);
    saveTimer = null;
    localStorage.removeItem(PERSIST_KEY);
  },
};

/**
 * Saving, batched.
 *
 * Every change to the store used to re-encode the WHOLE of it — months of
 * history, every food day, every scan — and write it to localStorage before
 * the screen could update. A keystroke in a set's weight field is a change to
 * the store, so typing paid for that full encode on every letter, and paid
 * more the longer the app had been used. That was the lag in every field.
 *
 * Now the latest state is held and written once things go quiet for a
 * moment. The moment the app is hidden — switched away from, locked, closed —
 * whatever is pending is written at once, so nothing typed can be lost to the
 * delay.
 */
const SAVE_EVERY_MS = 300;
let pendingSave: unknown = null;
/** Notes are in the database (lib/notes-store.ts), and out of the text saved here. */
let notesApart = false;
export const notesKeptApart = () => {
  notesApart = true;
};
let saveTimer: ReturnType<typeof setTimeout> | null = null;
function flushSave(): void {
  if (saveTimer !== null) clearTimeout(saveTimer);
  saveTimer = null;
  if (pendingSave === null) return;
  let value = pendingSave;
  pendingSave = null;
  if (notesApart) {
    const { state, version } = value as { state: Record<string, unknown>; version?: number };
    const { notes: _notes, ...rest } = state;
    void _notes;
    value = { state: rest, version };
  }
  try {
    localStorage.setItem(PERSIST_KEY, JSON.stringify(value));
  } catch {
    // Full or blocked: the same outcome the direct write had.
  }
}
if (typeof window !== "undefined") {
  window.addEventListener("pagehide", flushSave);
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") flushSave();
  });
}
/** Write any pending save now — before a backup is read, for one. */
export const flushStore = flushSave;

export const useSoma = create<SomaStore>()(
  persist(
    (set, get) => ({
      hydrated: false,
      seeded: false,
      settings: defaultSettings(),
      history: {},
      nutrition: {},
      habits: [],
      customExercises: [],
      customFoods: [],
      logOverrides: {},
      dayNotes: {},
      restDays: {},
      hunger: [],
      scans: [],
      ledger: [],
      mind: [],
      pantry: [],
      grocery: [],
      todos: [],
      projects: [],
      timeEntries: [],
      findings: [],
      shifts: [],
      goals: [],
      notes: [],
      trades: [],
      dayRoutines: [],
      dayRoutineRun: null,
      dayPlans: {},
      screenTime: {},
      layouts: {},
      reading: {},
      langs: [],
      readingSince: null,
      editingDashboard: false,
      readingBook: null,
      openBookAt: null,
      programs: [],
      activeProgramId: null,
      live: defaultLive("Legs A (Quad / Squat Dominant)"),
      activeDate: getLocalDateKey(new Date()),
      // Opens on the dashboard: the middle of TAB_ORDER, so either side is
      // one swipe away and neither is privileged by being where the app starts.
      tab: HOME_TAB,

      markHydrated: () => set({ hydrated: true }),
      /**
       * Repairs a live session restored from storage.
       *
       * `live` is persisted, so a session opened days ago keeps ticking and
       * reports something like 838:26 — and because duration feeds
       * calculateCaloriesBurned, it inflates the burn it saves too.
       *
       * Nothing logged means the clock should never have been running. A
       * session that does hold logged sets is kept (it is real work nobody
       * asked to discard), but once it is more than 12 hours old its elapsed
       * time is not a measurement of anything, so the clock is re-anchored to
       * now rather than saving a fabricated duration.
       */
      /**
       * Moves to a fresh sheet when the calendar day changes while the app is
       * open. Yesterday is untouched — it stays in history and nutrition under
       * its own key, reachable from the drawer.
       *
       * An unsaved session in progress is NOT discarded. If it has completed
       * sets it is saved to the day it was actually trained on first, because
       * losing a finished workout to a midnight tick would be the worst
       * possible failure here.
       *
       * "Completed" means a ticked set, which is the one thing this store
       * trusts as "the user actually did this" — everything else, including
       * the weight and reps fields, gets pre-filled from last time before
       * anyone touches anything, so it cannot tell a real session from a
       * glance at one. But a session with exercises in it and NOT a single
       * tick is exactly what a lifter gets who logs the numbers as they go
       * and ticks them off at the end, or forgets to and closes the app —
       * and until now that carried zero signal either way and was simply
       * thrown away with the tick check. It rides into the new day as a
       * single Undo instead: recoverable if it mattered, aged out with
       * everything else if it did not. Returns whether the day rolled, and
       * whether a session actually got saved to history in the process.
       */
      rollDayIfNeeded: () => {
        const today = getLocalDateKey(new Date());
        const prev = get().activeDate;
        if (prev === today) return { rolled: false, saved: false };

        const live = get().live;
        const hasDone = live.exercises.some((ex) => ex.sets.some((s) => s.done));
        let saved = false;
        if (hasDone && !live.finished) {
          // saveWorkout writes to activeDate, which is still yesterday here —
          // exactly where this session belongs.
          saved = !!get().saveWorkout();
        }
        set({ activeDate: today });
        get().ensureDay(today);
        // The new day has its own programmed split; carrying yesterday's label
        // over was only ever a placeholder. Anything of the user's that was not
        // saved rides over one Undo away.
        const fresh = defaultLive(live.split, today);
        set({ live: saved ? fresh : withRescue(fresh, live) });
        get().refreshScheduledDay();
        return { rolled: true, saved };
      },

      normalizeLive: () => {
        // activeDate is persisted, so after midnight the app would reopen on
        // yesterday and greet you with a read-only recap. Looking back is a
        // deliberate act via the drawer, not a state that should outlive the
        // day it was chosen on.
        const today = getLocalDateKey(new Date());
        if (get().activeDate !== today) set({ activeDate: today });

        let live = get().live;

        /**
         * A sheet from another day is not today's sheet.
         *
         * `live` is persisted, so yesterday's finished session came back this
         * morning as the Train screen: a read-only summary of yesterday's
         * workout, with the split, the sets and the RPE buttons all belonging
         * to a day that was already saved. Nothing could be rated because
         * nothing on screen was today's, and the only way out was to add an
         * exercise by hand — which clears `finished` as a side effect and made
         * the bug look like "it only works if I add one myself".
         *
         * Nothing is lost by replacing it: a finished session is already in
         * history under its own date, and an unfinished one with work in it is
         * saved by rollDayIfNeeded before this ever runs. A day being
         * backfilled names its own date and is left alone.
         */
        const belongsTo = live.forDate ?? live.date;
        if (belongsTo !== today) {
          const hasWork = live.exercises.some((ex) => ex.sets.some((st) => st.done));
          if (!live.forDate && (live.finished || !hasWork)) {
            const fresh = defaultLive(live.split, today);
            live = live.finished ? fresh : withRescue(fresh, live);
            set({ live });
          } else if (!live.forDate && hasWork) {
            /*
             * A session trained on an earlier day and never saved. It used to
             * come back looking like today's: the clock below re-anchored
             * firstSetAt to now (the only record of when it was trained), so
             * Save filed it under today and there was no telling it otherwise.
             * Now it keeps its own day: the badge reads "Logging <that day>",
             * Save files it there, and "Log as" can still change it.
             */
            const trainedOn = trainedDay(live);
            if (trainedOn && trainedOn !== today) {
              live = { ...live, forDate: trainedOn };
              set({ live });
            }
          }
        }

        if (live.finished) return;

        const hasDone = live.exercises.some((ex) => ex.sets.some((s) => s.done));
        const STALE_MS = 12 * 3600_000;
        const anchor = live.firstSetAt ?? live.startTime;
        const stale = Date.now() - anchor > STALE_MS;

        if (!hasDone) {
          set({ live: { ...live, startTime: Date.now(), firstSetAt: null } });
          return;
        }
        // A session filed under an earlier day keeps its times: they are what
        // its duration is worked out from when it is saved.
        if (live.forDate && live.forDate < today) return;
        if (stale || live.firstSetAt == null) {
          set({ live: { ...live, startTime: Date.now(), firstSetAt: Date.now() } });
        }
      },

      /**
       * Put the demo log in, once, on a genuinely empty install.
       *
       * Refuses to run when ANY real data is present, not only when the seeded
       * flag is set. The flag is one boolean in persisted storage: lose it to a
       * partial clear, a restore from a file written before it existed, or a
       * change to what gets persisted, and this would replace every session,
       * every logged day and every habit with demo content. It sets rather
       * than merges, so there would be no way back.
       *
       * A flag saying "already seeded" and data saying "there is something
       * here" should both be able to stop it. Only one of them could.
       */
      ensureSeed: () => {
        if (get().seeded) return;
        const cur = get();
        const hasRealData =
          Object.keys(cur.history).length > 0 ||
          Object.keys(cur.nutrition).length > 0 ||
          cur.habits.length > 0 ||
          cur.customFoods.length > 0 ||
          cur.scans.length > 0 ||
          cur.hunger.length > 0 ||
          cur.ledger.length > 0;
        if (hasRealData) {
          // Mark it so the check is not repeated every boot, but change nothing.
          set({ seeded: true });
          return;
        }
        const hist = seedHistory();
        const nutrition = seedNutrition();
        const today = getLocalDateKey(new Date());
        const proj = SomaIntelligenceEngine.getProgramProjectedDay(new Date(), {}, get().activeProgram());
        set({
          seeded: true,
          history: hist,
          nutrition,
          habits: seedHabits(),
          live: defaultLive(proj.split),
          activeDate: today,
        });
        if (!proj.isRest) get().loadSplit(proj.split);
      },
      /** Programmes live outside the persisted store, so they load explicitly. */
      hydratePrograms: () => {
        set({ programs: loadPrograms(), activeProgramId: loadActiveId() });
      },
      /**
       * Fold the imported custom foods in, without duplicating them.
       *
       * Separate from ensureSeed because that runs once and returns early
       * forever after, so an install that was already seeded would never see
       * foods added later. This runs every boot and matches on name, so it is
       * safe to call repeatedly and safe to extend the seed list over time.
       * Anything the user edited themselves wins — their version is kept.
       */
      mergeCustomFoods: () => {
        const have = new Set(get().foodLibrary().map((f) => f.name.trim().toLowerCase()));
        const missing = (CUSTOM_FOOD_SEED as FoodItem[]).filter(
          (f) => !have.has(f.name.trim().toLowerCase()),
        );
        if (missing.length) set({ customFoods: [...get().customFoods, ...missing] });
      },
      /**
       * Wipe habit day-marks, once, on request.
       *
       * Early builds seeded 48 days of invented history, so installs from
       * before that fix carry a streak nobody earned — and now that the grid
       * lights by streak, that fiction reads as real momentum.
       *
       * Deliberately manual and deliberately not automatic: this destroys real
       * marks alongside the fake ones, and there is no way to tell them apart
       * after the fact. Returns how many were removed so the caller can say.
       */
      clearSeededHabitHistory: () => {
        const habits = get().habits;
        const removed = habits.reduce(
          (n, h) => n + Object.values(h.history || {}).filter(Boolean).length,
          0,
        );
        set({ habits: habits.map((h) => ({ ...h, history: {} })) });
        return removed;
      },
      /**
       * Push edited targets onto days that already exist.
       *
       * A day stores the goals it was created with, so editing a target would
       * otherwise change nothing visible until tomorrow — and today's rings
       * would keep measuring against a number the user had just replaced.
       * Only days with nothing logged yet, and today, are touched: rewriting
       * the target on a finished past day would silently rescore history.
       */
      applyGoalsToOpenDays: () => {
        const nutrition = { ...get().nutrition };
        const want = resolveGoals(get().settings, lastWeight(nutrition));
        const today = getLocalDateKey(new Date());
        let touched = 0;
        for (const [k, day] of Object.entries(nutrition)) {
          if (!day) continue;
          if (!followsSettings(k, today, day.items?.length ?? 0)) continue;
          // REBUILT, not merged. Merging can only add keys, so clearing a
          // field to follow the default again left the old number in place
          // for ever — which made "change it back" the one edit that could
          // not work.
          if (sameGoals(day.goals, want)) continue;
          nutrition[k] = { ...day, goals: { ...want } };
          touched += 1;
        }
        if (touched) set({ nutrition });
        return touched;
      },
      /**
       * Create or edit a food in the library, base foods included.
       *
       * BASE_FOOD_LIBRARY is a shipped constant and cannot be mutated, so
       * editing one writes a custom food under the SAME NAME instead. The
       * library is composed base-first with customs after and deduplicated by
       * name, so the edit simply wins — and a future correction to the shipped
       * figures still reaches anyone who never edited that food.
       */
      upsertLibraryFood: (food) => {
        const key = food.name.trim().toLowerCase();
        const rest = get().customFoods.filter((f) => f.name.trim().toLowerCase() !== key);
        set({ customFoods: [...rest, { ...food, isBase: false }] });
      },
      /**
       * The whole library: shipped foods first, the user's own after, so an
       * edited food replaces the one it overrides instead of appearing twice.
       */
      foodLibrary: () => composeLibrary(get().customFoods),
      /**
       * A food already known by this barcode.
       *
       * Checked before the network, which is what makes a second scan instant
       * and — more importantly — makes it work at all in a shop with no signal.
       */
      findFoodByBarcode: (code) => {
        const wanted = String(code ?? "").replace(/\D/g, "");
        if (!wanted) return null;
        return get().foodLibrary().find((f) => f.barcode === wanted) ?? null;
      },
      /**
       * Keep a scanned product.
       *
       * Every scan used to be thrown away after logging the portion, so the
       * same yoghurt cost a network round trip every single morning and was
       * unfindable by name. Saving it builds a real branded library out of what
       * is actually in your kitchen — with the barcode the scanner read, which
       * is the only barcode worth storing.
       *
       * An existing entry for that code is updated rather than duplicated, but
       * a name the user has since corrected is kept: their edit is newer than
       * whatever the database says.
       */
      rememberScannedFood: (food) => {
        const code = String(food.barcode ?? "").replace(/\D/g, "");
        if (!code) return;
        const customs = get().customFoods;
        const existing = customs.find((f) => f.barcode === code);
        if (existing) {
          set({
            customFoods: customs.map((f) =>
              f.barcode === code ? { ...food, name: existing.name, barcode: code } : f,
            ),
          });
          return;
        }
        // Never shadow a shipped food by name; the scan is the newer, more
        // specific record, so it takes a name that says so.
        const taken = new Set(get().foodLibrary().map((f) => f.name.trim().toLowerCase()));
        let name = food.name.trim() || `Item ${code}`;
        if (taken.has(name.toLowerCase())) name = `${name} (${code.slice(-4)})`;
        set({
          customFoods: [...customs, { ...food, name, barcode: code, serving: 100, meal: "" }],
        });
      },
      /**
       * Load a sheet of foods in one go.
       *
       * Matched on barcode first and name second: a re-import of an updated
       * sheet should correct the rows it already has rather than doubling the
       * library. Returns both counts so the result can be stated honestly
       * instead of claiming everything was new.
       */
      importFoods: (foods) => {
        const customs = [...get().customFoods];
        const byCode = new Map<string, number>();
        const byName = new Map<string, number>();
        customs.forEach((f, i) => {
          if (f.barcode) byCode.set(f.barcode, i);
          byName.set(f.name.trim().toLowerCase(), i);
        });

        let added = 0;
        let updated = 0;

        for (const food of foods) {
          const name = food.name.trim();
          if (!name) continue;
          const at =
            (food.barcode ? byCode.get(food.barcode) : undefined) ??
            byName.get(name.toLowerCase());
          if (at != null) {
            customs[at] = { ...customs[at]!, ...food, name: customs[at]!.name };
            updated += 1;
            continue;
          }
          customs.push(food);
          const i = customs.length - 1;
          if (food.barcode) byCode.set(food.barcode, i);
          byName.set(name.toLowerCase(), i);
          added += 1;
        }

        set({ customFoods: customs });
        return { added, updated };
      },
      /** Whether a base food has been overridden, so the UI can say so. */
      isFoodEdited: (name) => {
        const key = name.trim().toLowerCase();
        const base = SHIPPED_FOODS.some((f) => f.name.trim().toLowerCase() === key);
        return base && get().customFoods.some((f) => f.name.trim().toLowerCase() === key);
      },
      /**
       * The programme every projection is read from, for use inside actions.
       *
       * Falls back to the shipped rotation rather than to nothing, so an
       * install that never opens this screen behaves exactly as before and no
       * call site has to handle "no programme selected".
       *
       * Components use useActiveProgram() instead. Calling a method from a
       * selector re-runs it on every store change, so the value it returns has
       * to be referentially stable or React never settles.
       */
      activeProgram: () =>
        resolveActiveProgram(get().programs, get().activeProgramId, BUILT_IN_PROGRAM),
      setPrograms: (programs) => {
        const wasActive = resolveActiveProgram(
          get().programs, get().activeProgramId, BUILT_IN_PROGRAM,
        );
        set({ programs });
        savePrograms(programs);
        // Editing the programme you are currently on has to move today with it.
        // The calendar recomputes from the programme on every render, so
        // without this the calendar would say Pull while Train still said Push.
        const nowActive = resolveActiveProgram(programs, get().activeProgramId, BUILT_IN_PROGRAM);
        if (
          nowActive.days.join("|") !== wasActive.days.join("|") ||
          nowActive.kind !== wasActive.kind ||
          nowActive.anchor !== wasActive.anchor
        ) {
          get().refreshScheduledDay();
        }
      },
      setActiveProgram: (id) => {
        set({ activeProgramId: id });
        saveActiveId(id);
        get().refreshScheduledDay();
      },
      /**
       * Re-derive today's split from the active programme.
       *
       * Only replaces the live session when nothing has been logged into it —
       * rebuilding a session with completed sets in it would throw away work
       * the user has already done, which is never worth a label being right.
       * `force` is the escape hatch for when the user was just asked and said
       * to replace it anyway (see ProgramBuilder's save handler): it skips the
       * "nothing logged" check but still refuses to touch a session that was
       * already finished and saved to history, which this has no business
       * unwinding.
       */
      refreshScheduledDay: (force = false) => {
        const proj = SomaIntelligenceEngine.getProgramProjectedDay(
          new Date(),
          get().settings.scheduleOverrides,
          get().activeProgram(),
        );
        const live = get().live;
        // "Untouched" is the sheet exactly as the app made it — not merely
        // "no set ticked", which threw away sessions typed in and not yet
        // ticked every time the app relaunched. See lib/live-guard.ts.
        if ((liveIsUntouched(live) || force) && !live.finished) {
          set({ live: withRescue(defaultLive(proj.split), live) });
          if (!proj.isRest) get().loadSplit(proj.split);
        }
      },
      /**
       * Drop every nutrition day before a cutoff, once.
       *
       * Asked for directly: the diary was full of demo days generated six weeks
       * back from whenever the app was first opened, and a log that invents
       * meals is worse than an empty one. Destructive by design and therefore
       * recorded — `nutritionPurgedBefore` holds the cutoff already applied, so
       * this runs once rather than on every boot, and re-running it with the
       * same cutoff is a no-op. Returns how many days went.
       */
      purgeNutritionBefore: (cutoff) => {
        const nutrition = { ...get().nutrition };
        let removed = 0;
        for (const key of Object.keys(nutrition)) {
          if (key >= cutoff) continue;
          delete nutrition[key];
          removed += 1;
        }
        if (removed) set({ nutrition });
        get().patchSettings({ nutritionPurgedBefore: cutoff });
        return removed;
      },
      // Leaving the page leaves its edit mode. Coming back to Home a day later
      // and finding every card wearing a dashed border reads as a bug.
      // Leaving a page leaves its edit mode. Coming back a day later to find
      // every card wearing a dashed border reads as a bug — and an edit mode
      // that survived a tab change would be editing the wrong page's layout.
      // Habits is a side panel now rather than a tab: everything that still
      // asks for the tab (the Home rings, the coach) opens the panel instead.
      setTab: (tab) =>
        tab === "habits"
          ? set({ habitsOpen: true })
          : set({ tab: resolveTab(tab), editingDashboard: false, habitsOpen: false }),
      setActiveDate: (d) => set({ activeDate: d }),
      /**
       * Change a setting, and let the open days follow it.
       *
       * The targets used to need a separate button at the bottom of the
       * Settings card, so typing a new number appeared to do nothing at all.
       * A target you have just edited must be the target you can see.
       */
      patchSettings: (p) => {
        set({ settings: { ...get().settings, ...p } });
        const touchesGoals =
          "customGoals" in p || "autoProteinTarget" in p || "proteinPerKg" in p;
        if (touchesGoals) get().applyGoalsToOpenDays();
      },

      /**
       * Make sure a day exists so something can be written into it.
       *
       * Call this before a WRITE, never merely to look at a date. It creates a
       * record, and a record is what the calendar, the backup and every chart
       * count as "this day happened" — so calling it on view turned browsing
       * the calendar into logging.
       *
       * The protein target is still derived from the last known weight, since
       * that is a target and not a claim about the day. The day itself no
       * longer inherits that weight.
       */
      ensureDay: (key) => {
        const k = key || get().activeDate;
        const nutrition = { ...get().nutrition };
        if (!nutrition[k]) {
          nutrition[k] = emptyDay();
          nutrition[k]!.goals = resolveGoals(get().settings, lastWeight(nutrition));
          set({ nutrition });
        }
      },
      patchDay: (key, patch) => {
        const nutrition = { ...get().nutrition };
        nutrition[key] = { ...(nutrition[key] || emptyDay()), ...patch };
        set({ nutrition });
      },
      addFood: (item) => {
        const k = get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k]!;
        if (k === getLocalDateKey(new Date())) {
          // Logged today: it waits grey, stamped with when it was logged,
          // until a swipe confirms it was eaten — that swipe is what times the
          // meal (see confirmPlanned and lib/meal-verdict.ts).
          get().patchDay(k, { planned: [...(day.planned ?? []), { ...item, loggedAt: Date.now() }] });
        } else {
          get().patchDay(k, { items: [...day.items, item] });
          // Eaten, so it leaves the cupboard. Planning does not — see planFood.
          get().takeFromPantry(item, k);
        }

        // Count the logging. `usageCount` is read by the search tie-break and
        // by the pre-workout picker, and nothing had ever incremented it — so
        // every food sat at zero and "the one you reach for most" ranked
        // nothing at all. Only the user's own foods carry the count; a shipped
        // food is a shared constant and must not be mutated per install.
        const name = item.name.trim().toLowerCase();
        const customs = get().customFoods;
        const i = customs.findIndex((f) => f.name.trim().toLowerCase() === name);
        if (i >= 0) {
          const next = [...customs];
          next[i] = { ...next[i]!, usageCount: (next[i]!.usageCount ?? 0) + 1 };
          set({ customFoods: next });
        }
      },
      removeFood: (idx) => {
        const k = get().activeDate;
        const day = get().nutrition[k];
        if (!day) return;
        if (day.items[idx]?.eatenAt) return; // confirmed and timed: locked
        get().patchDay(k, { items: day.items.filter((_, i) => i !== idx) });
      },
      lockMealVerdicts: (date, verdicts) => {
        const day = get().nutrition[date];
        if (!day) return;
        const have = day.mealVerdicts ?? {};
        const fresh = Object.entries(verdicts).filter(([key]) => !have[key]);
        if (!fresh.length) return;
        get().patchDay(date, { mealVerdicts: { ...have, ...Object.fromEntries(fresh) } });
      },

      /**
       * The plan.
       *
       * Planned food lives in its own array and is invisible to every total in
       * the app until it is confirmed — see the note on NutritionDay.planned.
       * These five actions are the only things that move an item across that
       * line, which is what keeps "planned" from leaking into a figure that is
       * supposed to mean "eaten".
       */
      planFood: (item, date) => {
        const k = date ?? get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k]!;
        get().patchDay(k, { planned: [...(day.planned ?? []), item] });
      },
      confirmPlanned: (idx, date) => {
        const k = date ?? get().activeDate;
        const day = get().nutrition[k];
        const item = day?.planned?.[idx];
        if (!day || !item) return;
        // Removed from the plan in the same patch that adds it to the intake.
        // Two patches would leave a frame where the food is in both, and the
        // day score reads the store on every change. Confirmed today, it is
        // stamped with when — the time the meal verdicts read.
        const eaten = k === getLocalDateKey(new Date()) ? { ...item, eatenAt: Date.now() } : item;
        get().patchDay(k, {
          items: [...day.items, eaten],
          planned: day.planned!.filter((_, i) => i !== idx),
        });
        get().takeFromPantry(item, k);
      },
      unconfirmFood: (idx, date) => {
        const k = date ?? get().activeDate;
        const day = get().nutrition[k];
        const item = day?.items?.[idx];
        if (!day || !item) return;
        if (item.eatenAt) return; // confirmed and timed: locked
        // One patch, for the same reason as confirmPlanned.
        get().patchDay(k, {
          items: day.items.filter((_, i) => i !== idx),
          planned: [...(day.planned ?? []), item],
        });
        set({
          pantry: giveBack(get().pantry, item.name, Number(item.serving) || 0, String(item.unit ?? ""), k),
        });
      },
      confirmAllPlanned: (date) => {
        const k = date ?? get().activeDate;
        const day = get().nutrition[k];
        if (!day?.planned?.length) return;
        const now = Date.now();
        const today = k === getLocalDateKey(new Date());
        const eaten = day.planned.map((it) => (today ? { ...it, eatenAt: now } : it));
        get().patchDay(k, { items: [...day.items, ...eaten], planned: [] });
        for (const item of eaten) get().takeFromPantry(item, k);
      },
      removePlanned: (idx, date) => {
        const k = date ?? get().activeDate;
        const day = get().nutrition[k];
        if (!day?.planned) return;
        get().patchDay(k, { planned: day.planned.filter((_, i) => i !== idx) });
      },
      /**
       * Stock, the list, and the one expense at the end of it.
       *
       * The whole loop in six actions. Nothing here guesses a price: a price
       * exists because it was typed after a shop, and it is remembered so the
       * next list can be costed. An app that guesses what chicken costs and
       * files the guess as an expense is worse than one that asks.
       */
      planFor: (date) => {
        const k = date ?? get().activeDate;
        return get().dayPlans[k] ?? defaultPlan();
      },
      setDayPlan: (date, blocks) => {
        // Normalised on the way in, so nothing downstream has to trust that
        // whoever called this kept the day adding up to 24.
        set({ dayPlans: { ...get().dayPlans, [date]: normalise(blocks).blocks } });
      },
      resetDayPlan: (date) => {
        const next = { ...get().dayPlans };
        delete next[date];
        set({ dayPlans: next });
      },
      logScreenTime: (date, entry) => {
        const key = date || get().activeDate;
        set({
          screenTime: {
            ...get().screenTime,
            [key]: { ...entry, total: clampMinutes(entry.total) },
          },
        });
      },
      logReading: (minutes, date) => {
        const key = date || get().activeDate;
        const next = { ...get().reading };
        const n = clampReading(minutes);
        if (n > 0) next[key] = n;
        else delete next[key];
        set({ reading: next });
      },
      addReading: (minutes, date) => {
        const key = date || get().activeDate;
        const cur = get().reading[key] ?? 0;
        get().logReading(cur + clampReading(minutes), key);
      },
      addLang: (code, level) => {
        if (get().langs.some((l) => l.code === code)) return;
        set({ langs: [...get().langs, { code, level, learned: [] }] });
      },
      setLangLevel: (code, level) =>
        set({ langs: get().langs.map((l) => (l.code === code ? { ...l, level } : l)) }),
      removeLang: (code) => set({ langs: get().langs.filter((l) => l.code !== code) }),
      learnWord: (code, word) =>
        set({ langs: get().langs.map((l) => (l.code === code ? learn(l, word) : l)) }),
      unlearnWord: (code, word) =>
        set({ langs: get().langs.map((l) => (l.code === code ? unlearn(l, word) : l)) }),
      setReadingBook: (id) => set({ readingBook: id }),
      askForBook: (bookId, chapter, offset) =>
        set({ openBookAt: { bookId, chapter: Math.max(0, chapter), offset: Math.max(0, offset) } }),
      bookOpened: () => set({ openBookAt: null }),
      startReading: () => set({ readingSince: Date.now() }),
      /** Bank whatever the timer holds and stop it. Returns the minutes kept. */
      stopReading: () => {
        const since = get().readingSince;
        const mins = elapsedMinutes(since);
        set({ readingSince: null });
        if (mins > 0) get().addReading(mins);
        return mins;
      },
      layoutFor: (tab) => reconcile(get().layouts[tab], tab),
      setLayout: (tab, layout) =>
        set({ layouts: { ...get().layouts, [tab]: reconcile(layout, tab) } }),
      resetLayout: (tab) => {
        const next = { ...get().layouts };
        delete next[tab];
        set({ layouts: next });
      },
      setEditingDashboard: (on) => set({ editingDashboard: on }),
      clearScreenTime: (date) => {
        const key = date || get().activeDate;
        const next = { ...get().screenTime };
        delete next[key];
        set({ screenTime: next });
      },

      addDayRoutine: (name, windowSeconds, color) => {
        const id = newRoutineId();
        set((s) => ({
          dayRoutines: [
            ...s.dayRoutines,
            {
              id,
              name: name.trim() || "Routine",
              windowSeconds: Math.max(60, Math.round(windowSeconds) || 20 * 60),
              steps: [],
              color,
              createdAt: Date.now(),
            },
          ],
        }));
        return id;
      },
      patchDayRoutine: (id, patch) =>
        set((s) => ({ dayRoutines: s.dayRoutines.map((r) => (r.id === id ? { ...r, ...patch } : r)) })),
      removeDayRoutine: (id) =>
        set((s) => ({
          dayRoutines: s.dayRoutines.filter((r) => r.id !== id),
          // A run of a routine that no longer exists has nothing to measure
          // itself against, so it ends with it.
          dayRoutineRun: s.dayRoutineRun?.routineId === id ? null : s.dayRoutineRun,
        })),
      restoreDayRoutine: (idx, routine) =>
        set((s) => {
          if (s.dayRoutines.some((r) => r.id === routine.id)) return {};
          const next = [...s.dayRoutines];
          next.splice(Math.max(0, Math.min(next.length, idx)), 0, routine);
          return { dayRoutines: next };
        }),
      addDayRoutineStep: (id, step) =>
        set((s) => ({
          dayRoutines: s.dayRoutines.map((r) =>
            r.id === id
              ? { ...r, steps: [...routineStepsOf(r), { ...step, id: newRoutineStepId() }] }
              : r,
          ),
        })),
      patchDayRoutineStep: (id, stepId, patch) =>
        set((s) => ({
          dayRoutines: s.dayRoutines.map((r) =>
            r.id === id
              ? {
                  ...r,
                  steps: routineStepsOf(r).map((st) =>
                    st.id === stepId ? { ...st, ...patch } : st,
                  ),
                }
              : r,
          ),
        })),
      removeDayRoutineStep: (id, stepId) =>
        set((s) => ({
          dayRoutines: s.dayRoutines.map((r) =>
            r.id === id ? { ...r, steps: routineStepsOf(r).filter((st) => st.id !== stepId) } : r,
          ),
        })),
      moveDayRoutineStep: (id, stepId, to) =>
        set((s) => ({
          dayRoutines: s.dayRoutines.map((r) => {
            if (r.id !== id) return r;
            const steps = [...routineStepsOf(r)];
            const from = steps.findIndex((st) => st.id === stepId);
            if (from < 0) return r;
            const target = Math.max(0, Math.min(steps.length - 1, Math.floor(to)));
            if (target === from) return r;
            const [item] = steps.splice(from, 1);
            steps.splice(target, 0, item!);
            return { ...r, steps };
          }),
        })),
      beginDayRoutine: (id) => {
        const r = get().dayRoutines.find((x) => x.id === id);
        if (!r) return;
        set({ dayRoutineRun: startRun(r) });
      },
      setDayRoutineRun: (run) => set({ dayRoutineRun: run }),
      addProject: (name, color) => {
        const id = newProjectId();
        set((s) => ({
          projects: [
            ...s.projects,
            {
              id,
              name: name.trim() || "Untitled",
              color,
              steps: [],
              status: "active" as const,
              createdAt: Date.now(),
            },
          ],
        }));
        return id;
      },
      patchProject: (id, patch) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? { ...p, ...patch } : p)),
        })),
      removeProject: (id) => set((s) => ({ projects: s.projects.filter((p) => p.id !== id) })),
      setStepEstimate: (id, stepId, minutes) =>
        set((s) => ({
          projects: s.projects.map((p) =>
            p.id !== id
              ? p
              : {
                  ...p,
                  steps: stepsOf(p).map((st) =>
                    st.id === stepId ? { ...st, estimateMin: minutes && minutes > 0 ? Math.round(minutes) : undefined } : st,
                  ),
                },
          ),
        })),
      startTimer: (projectId, note, stepId) => {
        const now = Date.now();
        set((s) => ({
          timeEntries: [
            ...s.timeEntries.map((e) => (e.end === undefined ? { ...e, end: now } : e)),
            { id: newTimeId(), projectId, start: now, note: note?.trim() || undefined, ...(stepId ? { stepId } : {}) },
          ],
        }));
      },
      clockIn: (client) => {
        const now = Date.now();
        const id = newShiftId();
        set((s) => ({
          shifts: [
            ...s.shifts.map((x) =>
              x.end === undefined ? { ...x, end: now, breaks: x.breaks.map((b) => (b.end === undefined ? { ...b, end: now } : b)) } : x,
            ),
            { id, client: client.trim() || "Client", start: now, breaks: [], activities: [] },
          ],
        }));
        return id;
      },
      toggleBreak: () => {
        const now = Date.now();
        set((s) => ({
          shifts: s.shifts.map((x) => {
            if (x.end !== undefined) return x;
            const running = x.breaks.some((b) => b.end === undefined);
            return {
              ...x,
              breaks: running ? x.breaks.map((b) => (b.end === undefined ? { ...b, end: now } : b)) : [...x.breaks, { start: now }],
            };
          }),
        }));
      },
      clockOut: () => {
        const now = Date.now();
        const open = get().shifts.find((x) => x.end === undefined);
        if (!open) return null;
        set((s) => ({
          shifts: s.shifts.map((x) =>
            x.id === open.id ? { ...x, end: now, breaks: x.breaks.map((b) => (b.end === undefined ? { ...b, end: now } : b)) } : x,
          ),
        }));
        return open.id;
      },
      addShift: (sh) => {
        const id = newShiftId();
        set((s) => ({ shifts: [...s.shifts, { ...sh, id }] }));
        return id;
      },
      patchShift: (id, patch) => set((s) => ({ shifts: s.shifts.map((x) => (x.id === id ? { ...x, ...patch } : x)) })),
      removeShift: (id) => set((s) => ({ shifts: s.shifts.filter((x) => x.id !== id) })),
      restoreShift: (idx, sh) =>
        set((s) => {
          const next = [...s.shifts];
          next.splice(Math.max(0, Math.min(idx, next.length)), 0, sh);
          return { shifts: next };
        }),
      upsertProjectNote: (projectId, note) =>
        set((s) => ({
          projects: s.projects.map((p) => {
            if (p.id !== projectId) return p;
            const log = p.log ?? [];
            const rest = log.filter((n) => n.id !== note.id);
            if (!note.text.trim()) return { ...p, log: rest };
            const had = log.find((n) => n.id === note.id);
            return { ...p, log: had ? log.map((n) => (n.id === note.id ? { ...note, at: had.at } : n)) : [...log, note] };
          }),
        })),
      fileActivity: (shiftId, activityId) => {
        const st = get();
        const shift = st.shifts.find((x) => x.id === shiftId);
        const act = shift?.activities.find((a) => a.id === activityId);
        if (!shift || !act) return;
        // Notes go into the project feed under the activity's id; moved to
        // another project, they leave the old one.
        for (const p of st.projects) {
          if (p.id !== act.projectId && p.log?.some((n) => n.id === act.id)) get().upsertProjectNote(p.id, { id: act.id, at: 0, text: "" });
        }
        const project = act.projectId ? st.projects.find((p) => p.id === act.projectId) : undefined;
        if (!project) return;
        const day = new Date(shift.start).toLocaleDateString(undefined, { day: "numeric", month: "short" });
        const parts = [act.text.trim(), act.notes?.trim()].filter(Boolean);
        get().upsertProjectNote(project.id, {
          id: act.id,
          at: shift.start,
          text: parts.length ? `${act.done ? "Done: " : ""}${parts.join(" — ")}` : "",
          source: `Work log · ${shift.client} · ${day}`,
        });
        // The next step becomes a step on the project, once; later edits rename it.
        const label = act.done ? undefined : act.nextStep?.trim();
        if (!label) return;
        const fresh = get().projects.find((p) => p.id === project.id)!;
        const existing = act.stepId ? stepsOf(fresh).find((x) => x.id === act.stepId) : undefined;
        if (existing) {
          if (existing.label !== label) get().renameProjectStep(project.id, existing.id, label);
          return;
        }
        const next = addStep(fresh, label);
        const created = stepsOf(next)[stepsOf(next).length - 1]!;
        set((s) => ({
          projects: s.projects.map((p) => (p.id === project.id ? next : p)),
          shifts: s.shifts.map((x) =>
            x.id === shiftId ? { ...x, activities: x.activities.map((a) => (a.id === activityId ? { ...a, stepId: created.id } : a)) } : x,
          ),
        }));
      },
      addFinding: (f) => {
        const id = newFindingId();
        set((s) => ({ findings: [...s.findings, { ...f, id, createdAt: Date.now() }] }));
        return id;
      },
      patchFinding: (id, patch) =>
        set((s) => ({
          findings: s.findings.map((f) => {
            if (f.id !== id) return f;
            const next = { ...f, ...patch };
            // Closing stamps when; reopening clears it.
            if (patch.status) next.closedAt = isClosed(next) ? (isClosed(f) ? f.closedAt : Date.now()) : undefined;
            return next;
          }),
        })),
      removeFinding: (id) => set((s) => ({ findings: s.findings.filter((f) => f.id !== id) })),
      restoreFinding: (idx, f) =>
        set((s) => {
          const next = [...s.findings];
          next.splice(Math.max(0, Math.min(idx, next.length)), 0, f);
          return { findings: next };
        }),
      stopTimer: () => {
        const now = Date.now();
        set((s) => ({ timeEntries: s.timeEntries.map((e) => (e.end === undefined ? { ...e, end: now } : e)) }));
      },
      addTimeEntry: (e) => set((s) => ({ timeEntries: [...s.timeEntries, { ...e, id: newTimeId() }] })),
      patchTimeEntry: (id, patch) =>
        set((s) => ({ timeEntries: s.timeEntries.map((e) => (e.id === id ? { ...e, ...patch } : e)) })),
      removeTimeEntry: (id) => set((s) => ({ timeEntries: s.timeEntries.filter((e) => e.id !== id) })),
      restoreTimeEntry: (idx, e) =>
        set((s) => {
          const next = [...s.timeEntries];
          next.splice(Math.max(0, Math.min(idx, next.length)), 0, e);
          return { timeEntries: next };
        }),
      putNotes: (notes) => {
        if (!notes.length) return;
        const byId = new Map(get().notes.map((n) => [n.id, n]));
        for (const n of notes) byId.set(n.id, n);
        set({ notes: [...byId.values()] });
      },
      keepConflict: (theirs) => {
        const copy = conflictCopy(get().notes, theirs);
        if (copy) get().putNotes([copy]);
      },
      removeNotes: (ids) => {
        if (!ids.length) return;
        const gone = new Set(ids);
        set({ notes: get().notes.filter((n) => !gone.has(n.id)) });
      },
      addGoal: (goal) => {
        const id = newId();
        set((s) => ({ goals: [...s.goals, { ...goal, id, done: false, createdAt: Date.now() }] }));
        return id;
      },
      patchGoal: (id, patch) =>
        set((s) => ({ goals: s.goals.map((g) => (g.id === id ? { ...g, ...patch } : g)) })),
      removeGoal: (id) =>
        set((s) => ({
          // The goals that served it lose the link rather than vanishing with it.
          goals: s.goals
            .filter((g) => g.id !== id)
            .map((g) => (g.parentId === id ? { ...g, parentId: undefined } : g)),
        })),
      restoreGoal: (idx, goal) =>
        set((s) => {
          const next = [...s.goals];
          next.splice(Math.max(0, Math.min(next.length, idx)), 0, goal);
          return { goals: next };
        }),
      restoreProject: (idx, project) =>
        set((s) => {
          const next = [...s.projects];
          next.splice(Math.max(0, Math.min(next.length, idx)), 0, project);
          return { projects: next };
        }),
      /**
       * Open a trade.
       *
       * The equity is COPIED onto the trade rather than read back later. Risk
       * percentage is a fact about the moment the position was taken, and an
       * account that grows would otherwise quietly rewrite every past trade
       * into having been more sensible than it was.
       */
      addTrade: (draft, equity) => {
        const id = newTradeId();
        set((s) => ({
          trades: [
            ...s.trades,
            {
              ...draft,
              reason: String(draft.reason ?? "").trim(),
              checks: [...(draft.checks ?? [])],
              id,
              date: getLocalDateKey(),
              openedAt: Date.now(),
              equityAtEntry: Number(equity) || 0,
            },
          ],
        }));
        return id;
      },
      closeTrade: (id, exit, opts) =>
        set((s) => ({
          trades: s.trades.map((t) =>
            t.id === id
              ? {
                  ...t,
                  exit: Number(exit),
                  closedAt: Date.now(),
                  ...(opts?.closedEarly ? { closedEarly: true as const } : {}),
                  ...(opts?.note ? { note: opts.note } : {}),
                }
              : t,
          ),
        })),
      patchTrade: (id, patch) =>
        set((s) => ({ trades: s.trades.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
      removeTrade: (id) => set((s) => ({ trades: s.trades.filter((t) => t.id !== id) })),
      restoreTrade: (idx, trade) =>
        set((s) => {
          const next = [...s.trades];
          next.splice(Math.max(0, Math.min(next.length, idx)), 0, trade);
          return { trades: next };
        }),
      addProjectStep: (id, label) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? addStep(p, label) : p)),
        })),
      setProjectStep: (id, stepId, done) => {
        // Finishing a step locks its running time.
        if (done) {
          const open = openWork(get().projects);
          if (open && open.projectId === id && open.stepId === stepId) get().stopStepWork();
        }
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? setStep(p, stepId, done) : p)),
        }));
      },
      startStepWork: (id, stepId) => {
        const now = Date.now();
        get().stopStepWork();
        if (running(get().timeEntries)) get().stopTimer();
        set((s) => ({
          projects: s.projects.map((p) =>
            p.id !== id
              ? p
              : {
                  ...p,
                  touchedAt: now,
                  steps: stepsOf(p).map((st) => (st.id === stepId ? { ...st, work: [...(st.work ?? []), { start: now }] } : st)),
                },
          ),
        }));
      },
      stopStepWork: () => {
        const open = openWork(get().projects);
        if (!open) return;
        const now = Date.now();
        set((s) => ({
          projects: s.projects.map((p) =>
            p.id !== open.projectId
              ? p
              : {
                  ...p,
                  steps: stepsOf(p).map((st) =>
                    st.id !== open.stepId
                      ? st
                      : { ...st, work: (st.work ?? []).map((w) => (w.end === undefined ? { ...w, end: now } : w)) },
                  ),
                },
          ),
        }));
      },
      postStepWork: (id, stepIds, mode) => {
        const project = get().projects.find((p) => p.id === id);
        if (!project) return 0;
        const entryIds = new Set(get().timeEntries.map((e) => e.id));
        const drafts = draftPost(project, stepIds, mode, entryIds);
        if (!drafts.length) return 0;
        const made = drafts.map((d) => ({
          entry: {
            id: newTimeId(),
            projectId: id,
            start: d.start,
            end: d.end,
            note: d.note,
            fromSteps: true as const,
            ...(d.stepId ? { stepId: d.stepId } : {}),
          },
          steps: d.steps,
        }));
        const owner = new Map<string, string>();
        for (const m of made) for (const sid of m.steps) owner.set(sid, m.entry.id);
        set((s) => ({
          timeEntries: [...s.timeEntries, ...made.map((m) => m.entry)],
          projects: s.projects.map((p) =>
            p.id !== id
              ? p
              : {
                  ...p,
                  steps: stepsOf(p).map((st) => {
                    const eid = owner.get(st.id);
                    if (!eid) return st;
                    return {
                      ...st,
                      work: (st.work ?? []).map((w) =>
                        w.end !== undefined && !(w.entryId && entryIds.has(w.entryId)) ? { ...w, entryId: eid } : w,
                      ),
                    };
                  }),
                },
          ),
        }));
        return made.length;
      },
      renameProjectStep: (id, stepId, label) =>
        set((s) => ({
          projects: s.projects.map((p) =>
            p.id === id
              ? {
                  ...p,
                  steps: stepsOf(p).map((st) =>
                    st.id === stepId ? { ...st, label: label.trim() || st.label } : st,
                  ),
                }
              : p,
          ),
        })),
      moveProjectStep: (id, stepId, delta) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? moveStep(p, stepId, delta) : p)),
        })),
      removeProjectStep: (id, stepId) =>
        set((s) => ({
          projects: s.projects.map((p) => (p.id === id ? removeStep(p, stepId) : p)),
        })),
      addTodo: (text, scope = "day") => {
        const t = text.trim();
        if (!t) return;
        set({
          todos: [
            ...get().todos,
            { id: newId(), text: t, done: false, date: getLocalDateKey(new Date()), scope },
          ],
        });
      },
      toggleTodo: (id) =>
        set({ todos: get().todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)) }),
      renameTodo: (id, text) => {
        const t = text.trim();
        if (!t) return;
        set({ todos: get().todos.map((x) => (x.id === id ? { ...x, text: t } : x)) });
      },
      setTodoDue: (id, due) =>
        set({
          todos: get().todos.map((t) =>
            t.id === id ? { ...t, due: cleanDue(due ?? undefined) } : t,
          ),
        }),
      setTodoSlot: (id, slot) =>
        set({
          todos: get().todos.map((t) => {
            if (t.id !== id) return t;
            if (!slot) {
              const { slot: _gone, ...rest } = t;
              void _gone;
              return rest;
            }
            // A to-do placed on a day is that day's to-do: it moves onto the
            // day list for that date, so it shows up where it is done.
            return { ...t, slot: cleanSlot(slot), scope: "day", date: slot.date, cleared: false };
          }),
        }),
      addTodoAt: (text, slot) => {
        const t = text.trim();
        if (!t) return;
        get().addTodo(t, "day");
        const added = get().todos[get().todos.length - 1];
        if (added && added.text === t) get().setTodoSlot(added.id, slot);
      },
      setTodoScope: (id, scope) =>
        set({
          todos: get().todos.map((t) =>
            t.id === id
              ? // Re-dated to now: moving "buy milk" onto this week means it is
                // active for THIS week, not whatever week it happened to be
                // added in, and the same for a move back onto today. Cleared
                // is dropped too, since the point of moving it is to see it.
                { ...t, scope, date: getLocalDateKey(new Date()), cleared: false }
              : t,
          ),
        }),
      removeTodo: (id) => set({ todos: get().todos.filter((t) => t.id !== id) }),
      restoreTodo: (idx, todo) => {
        const next = [...get().todos];
        // Back where it was rather than appended, so undoing a swipe does not
        // quietly reorder the list.
        next.splice(Math.max(0, Math.min(idx, next.length)), 0, todo);
        set({ todos: next });
      },
      clearDoneTodos: (scope) => {
        const today = getLocalDateKey(new Date());
        let n = 0;
        set({
          todos: get().todos.map((t) => {
            if (t.done && !t.cleared && scopeOf(t) === scope && isActive(t, today)) {
              n += 1;
              return { ...t, cleared: true };
            }
            return t;
          }),
        });
        return n;
      },

      addStock: (item) => set({ pantry: [...get().pantry, { ...item, id: newId() }] }),
      updateStock: (id, patch) =>
        set({ pantry: get().pantry.map((p) => (p.id === id ? { ...p, ...patch } : p)) }),
      removeStock: (id) => set({ pantry: get().pantry.filter((p) => p.id !== id) }),

      addGroceryLine: (line) => set({ grocery: [...get().grocery, { ...line, id: newId() }] }),
      updateGroceryLine: (id, patch) =>
        set({ grocery: get().grocery.map((l) => (l.id === id ? { ...l, ...patch } : l)) }),
      removeGroceryLine: (id) => set({ grocery: get().grocery.filter((l) => l.id !== id) }),

      takeFromPantry: (item, date) => {
        const r = deduct(
          get().pantry,
          item.name,
          Number(item.serving) || 0,
          String(item.unit ?? ""),
          date,
        );
        if (!r.deducted) return;
        set({ pantry: r.pantry });
        // Only on the CROSSING. An already-empty cupboard raising a fresh line
        // at every meal is how a grocery list becomes noise.
        if (r.wentLow) set({ grocery: withLowStock(get().grocery, r.pantry, newId) });
      },

      raiseLowStock: () => {
        const before = get().grocery.length;
        const next = withLowStock(get().grocery, get().pantry, newId);
        if (next !== get().grocery) set({ grocery: next });
        return next.length - before;
      },

      buyGroceries: (category = "Groceries") => {
        const today = getLocalDateKey(new Date());
        const { pantry, remaining, bought } = restock(
          get().pantry,
          get().grocery,
          newId,
          today,
        );
        if (!bought.length) return 0;
        const { total } = listCost(bought);
        set({ pantry, grocery: remaining });
        // One entry for the shop rather than one per item: that is how the
        // money actually left, and a ledger with fourteen rows for one trip is
        // a ledger nobody reads. Unpriced lines contribute nothing rather than
        // an estimate.
        if (total > 0) {
          set({
            ledger: [
              ...get().ledger,
              {
                id: newId(),
                date: today,
                kind: "spend" as const,
                amount: total,
                category,
                note: `${bought.length} item${bought.length === 1 ? "" : "s"}`,
              },
            ],
          });
        }
        return total;
      },

      restorePlanned: (idx, item, date) => {
        const k = date ?? get().activeDate;
        const day = get().nutrition[k];
        if (!day) return;
        const next = [...(day.planned ?? [])];
        // Back where it was, not appended: undoing a swipe must not quietly
        // reorder the plan.
        next.splice(Math.max(0, Math.min(idx, next.length)), 0, item);
        get().patchDay(k, { planned: next });
      },
      /**
       * Put a deleted food back where it was.
       *
       * Undo re-adding it would append to the end, so undoing a swipe would
       * silently reorder the meal — the food comes back, but not where it was,
       * and the user is left wondering whether anything else moved. Splicing at
       * the original index makes undo mean undo.
       *
       * The day is pinned as well as the index: a delete on Sunday undone after
       * the diary has moved to Monday must not push Sunday's food into Monday.
       */
      restoreFood: (idx, item, date) => {
        const k = date ?? get().activeDate;
        get().ensureDay(k);
        const items = [...(get().nutrition[k]?.items ?? [])];
        items.splice(Math.max(0, Math.min(idx, items.length)), 0, item);
        get().patchDay(k, { items });
      },
      addWater: (ml) => {
        const k = get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k]!;
        const before = day.water || 0;
        const water = Math.max(0, before + Math.round(ml));
        if (water === before) return;
        get().patchDay(k, { water, waterLog: [...(day.waterLog ?? []), { id: newWaterId(), at: Date.now(), ml: water - before }] });
      },
      setWater: (ml) => {
        const k = get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k]!;
        const before = day.water || 0;
        const water = Math.max(0, Math.round(ml));
        if (water === before) return;
        const entry = { id: newWaterId(), at: Date.now(), ml: water - before, ...(water === 0 ? { reset: true } : {}) };
        get().patchDay(k, { water, waterLog: [...(day.waterLog ?? []), entry] });
      },
      removeWaterEntry: (id) => {
        const k = get().activeDate;
        const day = get().nutrition[k];
        const entry = day?.waterLog?.find((e) => e.id === id);
        if (!day || !entry) return;
        get().patchDay(k, {
          water: Math.max(0, (day.water || 0) - entry.ml),
          waterLog: day.waterLog!.filter((e) => e.id !== id),
        });
      },
      updateFood: (idx, item) => {
        const k = get().activeDate;
        const items = [...(get().nutrition[k]?.items || [])];
        if (!items[idx] || items[idx]!.eatenAt) return; // locked once confirmed
        items[idx] = item;
        get().patchDay(k, { items });
      },
      /**
       * Saves a food to the personal library so it can be logged again.
       * Stored per 100g, which is the basis the portion sheet scales from.
       * Returns false on a name that already exists rather than creating a
       * second entry you cannot tell apart in the picker.
       */
      /**
       * File a logged item under a different meal.
       *
       * The meal is a property of the entry, so this is a one-field edit —
       * but reaching it meant opening the portion sheet, tapping the meal and
       * saving, for something that is really a drag from one section to
       * another. Nothing else about the entry moves with it.
       */
      moveFoodToMeal: (idx, meal) => {
        const k = get().activeDate;
        const items = [...(get().nutrition[k]?.items || [])];
        const item = items[idx];
        if (!item || item.meal === meal) return;
        items[idx] = { ...item, meal };
        get().patchDay(k, { items });
      },
      addCustomFood: (food) => {
        const name = food.name.trim();
        if (!name) return false;
        const taken = get()
          .foodLibrary()
          .some((f) => f.name.toLowerCase() === name.toLowerCase());
        if (taken) return false;
        set({
          customFoods: [
            ...get().customFoods,
            // Stored per 100 of whatever it is measured in. The unit is kept
            // rather than forced to grams, so a drink stays a drink and its
            // portions are offered in millilitres.
            { ...food, name, serving: 100, unit: food.unit === "ml" ? "ml" : "g" },
          ],
        });
        return true;
      },
      removeCustomFood: (name) => {
        set({ customFoods: get().customFoods.filter((f) => f.name !== name) });
      },
      addCreatine: (g) => {
        const k = get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k]!;
        const s = get().settings;
        get().patchDay(k, { creatine: (day.creatine || 0) + g });
        get().patchSettings({ creatineStashGrams: Math.max(0, s.creatineStashGrams - g) });
      },
      resetCreatine: () => {
        const k = get().activeDate;
        const day = get().nutrition[k];
        if (!day) return;
        const cur = day.creatine || 0;
        get().patchDay(k, { creatine: 0 });
        get().patchSettings({ creatineStashGrams: get().settings.creatineStashGrams + cur });
      },
      logSleep: (hours, quality) => {
        const k = get().activeDate;
        get().ensureDay(k);
        get().patchDay(k, {
          sleep: quality == null ? { hours } : { hours, quality },
        });
      },
      addNap: (minutes, at) => {
        const k = get().activeDate;
        get().ensureDay(k);
        const day = get().nutrition[k];
        const nap = { id: newNapId(), minutes: Math.round(minutes), at: at ?? Date.now() };
        get().patchDay(k, { naps: [...(day?.naps ?? []), nap].sort((a, b) => a.at - b.at) });
      },
      removeNap: (id) => {
        const k = get().activeDate;
        const day = get().nutrition[k];
        if (!day?.naps) return;
        const rest = day.naps.filter((n) => n.id !== id);
        get().patchDay(k, { naps: rest.length ? rest : undefined });
      },
      logWeight: (kg) => {
        const k = get().activeDate;
        get().ensureDay(k);
        get().patchDay(k, { bodyWeight: kg });
      },
      logMeasurements: (m) => {
        const k = get().activeDate;
        get().ensureDay(k);
        get().patchDay(k, { measurements: m });
      },
      logReadiness: (soreness, stress) => {
        const k = get().activeDate;
        get().ensureDay(k);
        get().patchDay(k, { readiness: { soreness, stress } });
      },
      /**
       * Mark a day done, or not.
       *
       * A habit with a checklist has no separate notion of "done": the day is
       * done when its steps are. So toggling one — from the month strip, from a
       * pixel in the matrix — sets every step to its target or clears them all,
       * rather than writing a tick the steps would contradict.
       */
      toggleHabit: (id, date) => {
        const key = date || get().activeDate;
        set({
          habits: get().habits.map((h) => {
            if (h.id !== id) return h;
            const on = !h.history[key];
            // Only today can be ticked; any day can be cleared.
            if (on && !canTickOn(key)) return h;
            // A ramping habit has no separate notion of done either: ticking it
            // means "I did exactly what today asked for", so it writes that
            // number rather than a mark the log would contradict.
            if (h.ramp) return logAmount(h, key, on ? rungOn(h.ramp, key, h.amountLog) : null);
            return setAllSteps(h, key, on);
          }),
        });
      },
      logHabitAmount: (id, value, date) => {
        const key = date || get().activeDate;
        if (value !== null && !canTickOn(key)) return;
        set({ habits: get().habits.map((h) => (h.id === id ? logAmount(h, key, value) : h)) });
      },
      closeDay: (date, a) => {
        const today = getLocalDateKey(new Date());
        if (date >= today || date < dayAfter(today, -CLOSE_BACK)) return;
        get().ensureDay(date);
        if (a.blank) {
          get().patchDay(date, { closed: { blank: true } });
          return;
        }
        const asked = new Set(a.asked ?? []);
        const did = new Set(a.done ?? []);
        const day = get().nutrition[date]!;
        get().patchDay(date, {
          closed: { ...(a.food ? { food: a.food } : {}), ...(a.training ? { training: a.training } : {}) },
          ...(a.sleep && !day.sleep?.hours ? { sleep: { hours: a.sleep, recalled: true } } : {}),
        });
        set({
          habits: get().habits.map((h) => {
            if (!asked.has(h.id) || h.history[date]) return h;
            const marked = { ...h, recalled: { ...(h.recalled ?? {}), [date]: true as const } };
            if (!did.has(h.id)) return marked;
            return h.ramp
              ? logAmount(marked, date, rungOn(h.ramp, date, h.amountLog))
              : setAllSteps(marked, date, true);
          }),
        });
      },
      resizeHabit: (id, change) => {
        const today = getLocalDateKey(new Date());
        set({ habits: get().habits.map((h) => (h.id === id ? applyResize(h, change, today) : h)) });
      },
      restoreHabitSize: (b) =>
        set({
          habits: get().habits.map((h) =>
            h.id === b.id
              ? { ...h, goalDaysPerWeek: b.goalDaysPerWeek, goalLog: b.goalLog, mini: b.mini, ramp: b.ramp, rests: b.rests, resizedAt: b.resizedAt }
              : h,
          ),
        }),
      setHabitRamp: (id, ramp) => {
        set({ habits: get().habits.map((h) => (h.id === id ? setRamp(h, ramp) : h)) });
      },
      bumpHabitStep: (id, stepId, date) => {
        const key = date || get().activeDate;
        if (!canTickOn(key)) return;
        set({
          habits: get().habits.map((h) => (h.id === id ? bumpStep(h, key, stepId) : h)),
        });
      },
      setHabitSteps: (id, steps) => {
        set({
          habits: get().habits.map((h) => (h.id === id ? setSteps(h, steps) : h)),
        });
      },
      addHabit: (h) => {
        set({
          habits: [
            ...get().habits,
            {
              since: getLocalDateKey(new Date()),
              ...h,
              id: `habit-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              history: {},
            },
          ],
        });
      },
      setHabitSeconds: (id, seconds) =>
        set({
          habits: get().habits.map((h) =>
            h.id === id
              ? { ...h, seconds: seconds == null ? undefined : clampStep(seconds) }
              : h,
          ),
        }),
      setHabitAuto: (id, auto) =>
        set({
          habits: get().habits.map((h) => (h.id === id ? { ...h, auto: auto ?? undefined } : h)),
        }),
      setHabitCoef: (id, coef) =>
        set({
          habits: get().habits.map((h) =>
            h.id === id ? { ...h, coef: Math.max(1, Math.min(5, Math.round(coef))) } : h,
          ),
        }),
      removeHabit: (id) => set({ habits: get().habits.filter((h) => h.id !== id) }),
      setHabitColor: (id, color) =>
        set({ habits: get().habits.map((h) => (h.id === id ? { ...h, color } : h)) }),
      addHabitNote: (id, text) => {
        const t = text.trim();
        if (!t) return;
        const note = {
          id: `note-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          date: getLocalDateKey(new Date()),
          text: t,
        };
        set({
          habits: get().habits.map((h) => (h.id === id ? { ...h, notes: [note, ...(h.notes ?? [])] } : h)),
        });
      },
      removeHabitNote: (id, noteId) =>
        set({
          habits: get().habits.map((h) =>
            h.id === id ? { ...h, notes: (h.notes ?? []).filter((n) => n.id !== noteId) } : h,
          ),
        }),
      habitsOpen: false,
      setHabitsOpen: (open) => set({ habitsOpen: open }),
      restoreHabit: (idx, habit) =>
        set((st) => {
          if (st.habits.some((h) => h.id === habit.id)) return {};
          const next = [...st.habits];
          next.splice(Math.max(0, Math.min(next.length, idx)), 0, habit);
          return { habits: next };
        }),

      // Customs shadow built-ins by name: editing a shipped exercise's tier
      // or photo upserts an entry here, and it must win over the base copy.
      allExercises: () => {
        const customs = get().customExercises;
        if (!customs.length) return [...(BASE_EXERCISE_DB as ExerciseDef[])];
        const names = new Set(customs.map((c) => c.name));
        return [
          ...(BASE_EXERCISE_DB as ExerciseDef[]).filter((e) => !names.has(e.name)),
          ...customs,
        ];
      },
      routines: () =>
        SomaIntelligenceEngine.mergeRoutines(ROUTINE_PRESETS, {
          ...get().settings.customRoutines,
          _removed: get().settings.customRoutinesRemoved,
        }) as Record<string, { name: string }[]>,

      lastPerformance: (name) => {
        let latest = 0;
        let top: WorkoutSet | null = null;
        for (const session of Object.values(get().history)) {
          if (!session?.exercises || (session.timestamp || 0) < latest) continue;
          const match = session.exercises.find((e) => liftName(e).toLowerCase() === name.toLowerCase());
          if (!match) continue;
          const completed = match.sets.filter((s) => s.type !== "warmup" && s.done);
          if (!completed.length) continue;
          latest = session.timestamp;
          top = completed.reduce((max, s) =>
            (Number(s.weight) || 0) > (Number(max.weight) || 0) ? s : max,
          );
        }
        return top;
      },

      /**
       * Fill the sheet with a routine's exercises.
       *
       * The name is resolved rather than looked up: a programme day is a label
       * ("Push"), a routine is a full title ("Push B (Hypertrophy & Long Muscle
       * Length)"), and an exact lookup between the two returned nothing — so
       * every programme built from a template opened Train on an empty session
       * with nothing to log and nothing to rate. See lib/split-match.ts.
       */
      loadSplit: (name) => {
        get().snapshot();
        const routines = get().routines();
        const resolved = resolveSplitName(name, Object.keys(routines)) ?? name;
        const list = routines[resolved] || [];
        // Exercises the routine names but the library does not have yet (the
        // fetched seed) are brought in on the spot, with their photo and tier,
        // so a template split never loads bare, photo-less rows.
        const db0 = get().allExercises();
        const have = new Set(db0.map((e) => e.name.toLowerCase()));
        const missing = list.filter((item) => !have.has(item.name.toLowerCase()));
        if (missing.length) {
          const seed = new Map((msExercises as { name: string }[]).map((e) => [e.name.toLowerCase(), e]));
          const fresh = missing
            .map((item) => seed.get(item.name.toLowerCase()))
            .filter((x): x is { name: string; muscle?: string; img?: string; tier?: string } => !!x)
            .map((x) => makeExerciseDef(x.name, x.muscle, x.img, x.tier ?? "S-Tier"));
          if (fresh.length) set({ customExercises: [...get().customExercises, ...fresh] });
        }
        const db = get().allExercises();
        const exercises = list.map((item) => makeSessionEx(item.name, db, get()));
        set({
          live: {
            ...get().live,
            // The label the user chose is kept, not the routine it resolved to:
            // the calendar and the programme both speak in labels, and swapping
            // one for the other mid-session would make them disagree.
            split: name,
            exercises,
            pristine: JSON.stringify(exercises),
            finished: null,
            startTime: Date.now(),
            firstSetAt: null,
          },
        });
      },
      addExercise: (name) => {
        get().snapshot();
        const ex = makeSessionEx(name, get().allExercises(), get());
        set({ live: { ...get().live, exercises: [...get().live.exercises, ex], finished: null } });
      },
      addCustomExercise: (ex) => {
        set({ customExercises: [...get().customExercises, ex] });
        get().addExercise(ex.name);
      },
      upsertCustomExercise: (ex) => {
        const rest = get().customExercises.filter((c) => c.name !== ex.name);
        set({ customExercises: [...rest, ex] });
      },
      importExercises: (list) => {
        const have = new Set(get().allExercises().map((e) => e.name.toLowerCase()));
        const fresh = list
          .filter((x) => x && x.name && !have.has(x.name.toLowerCase()))
          .map((x) => makeExerciseDef(x.name, x.muscle, x.img, x.tier));
        if (fresh.length) set({ customExercises: [...get().customExercises, ...fresh] });
      },
      updateSet: (exIdx, setIdx, patch) => {
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          return {
            ...ex,
            sets: ex.sets.map((s, j) => (j === setIdx ? { ...s, ...patch } : s)),
          };
        });
        // The clock starts when work starts, not when the screen opened.
        const live = get().live;
        const firstSetAt =
          live.firstSetAt ?? (patch.done === true ? Date.now() : null);
        const lastSetAt = patch.done === true ? Date.now() : live.lastSetAt;
        set({ live: { ...live, exercises, firstSetAt, lastSetAt } });
      },
      // Exercise-level fields such as pump, which belong to the whole
      // movement rather than to any one set.
      updateExercise: (exIdx, patch) => {
        const live = get().live;
        set({
          live: {
            ...live,
            exercises: live.exercises.map((ex, i) => (i === exIdx ? { ...ex, ...patch } : ex)),
          },
        });
      },
      addSet: (exIdx, type = "normal") => {
        get().snapshot();
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          const last = ex.sets[ex.sets.length - 1];
          const weight =
            type === "dropset" && last && Number(last.weight) > 0
              ? Math.round(Number(last.weight) * 0.7 * 2) / 2
              : last?.weight ?? "";
          return {
            ...ex,
            sets: [
              ...ex.sets,
              {
                weight,
                reps: type === "dropset" ? 8 : last?.reps ?? 8,
                failure: type === "dropset" ? 4 : 2,
                done: false,
                type,
              },
            ],
          };
        });
        set({ live: { ...get().live, exercises } });
      },
      removeSet: (exIdx, setIdx) => {
        get().snapshot();
        const exercises = get().live.exercises.map((ex, i) =>
          i === exIdx ? { ...ex, sets: ex.sets.filter((_, j) => j !== setIdx) } : ex,
        );
        set({ live: { ...get().live, exercises } });
      },
      removeExercise: (exIdx) => {
        get().snapshot();
        set({
          live: { ...get().live, exercises: get().live.exercises.filter((_, i) => i !== exIdx) },
        });
      },
      cycleSetType: (exIdx, setIdx) => {
        get().snapshot();
        const cycle: Record<string, WorkoutSet["type"]> = {
          normal: "dropset",
          dropset: "warmup",
          warmup: "feeder",
          feeder: "stretch",
          stretch: "normal",
        };
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          return {
            ...ex,
            sets: ex.sets.map((s, j) =>
              j === setIdx ? { ...s, type: cycle[s.type] || "dropset" } : s,
            ),
          };
        });
        set({ live: { ...get().live, exercises } });
      },
      insertFeederRamp: (exIdx, setIdx) => {
        get().snapshot();
        const unit = get().settings.unit ?? "kg";
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          const top = ex.sets[setIdx];
          const target = top && Number(top.weight) > 0 ? Number(top.weight) : 0;
          if (!target) return ex;
          const feeders = feederRamp(target, unit).map((f) => ({
            weight: f.weight,
            reps: f.reps,
            done: false,
            failure: 2,
            type: "feeder" as const,
          }));
          const sets = [...ex.sets.slice(0, setIdx), ...feeders, ...ex.sets.slice(setIdx)];
          return { ...ex, sets };
        });
        set({ live: { ...get().live, exercises, finished: null } });
      },
      quickRateFeeder: (exIdx, setIdx, rpe) => {
        get().snapshot();
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          return {
            ...ex,
            sets: ex.sets.map((s, j) =>
              j === setIdx
                ? { ...s, rpe, done: true, failure: rpe >= 9 ? 3 : rpe >= 7 ? 2 : 1 }
                : s,
            ),
          };
        });
        set({
          live: {
            ...get().live,
            exercises,
            firstSetAt: get().live.firstSetAt ?? Date.now(),
            lastSetAt: Date.now(),
          },
        });
      },
      cycleGrip: (exIdx, setIdx) => {
        get().snapshot();
        const grips: NonNullable<WorkoutSet["grip"]>[] = [
          { width: "wide", orientation: "pronated" },
          { width: "medium", orientation: "neutral" },
          { width: "narrow", orientation: "supinated" },
        ];
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          return {
            ...ex,
            sets: ex.sets.map((s, j) => {
              if (j !== setIdx) return s;
              const cur = s.grip;
              if (!cur) return { ...s, grip: grips[0] };
              const idx = grips.findIndex((g) => g.width === cur.width && g.orientation === cur.orientation);
              return { ...s, grip: grips[(idx + 1) % grips.length] ?? grips[0] };
            }),
          };
        });
        set({ live: { ...get().live, exercises } });
      },
      cycleSuperset: (exIdx) => {
        get().snapshot();
        const exercises = get().live.exercises.map((ex, i) => {
          if (i !== exIdx) return ex;
          const idx = SUPERSETS.indexOf(ex.supersetGroup || "");
          return { ...ex, supersetGroup: SUPERSETS[(idx + 1) % SUPERSETS.length]! };
        });
        set({ live: { ...get().live, exercises } });
      },
      swapExercise: (exIdx, name) => {
        get().snapshot();
        const next = makeSessionEx(name, get().allExercises(), get());
        const exercises = get().live.exercises.map((ex, i) => (i === exIdx ? next : ex));
        set({ live: { ...get().live, exercises } });
      },
      setExerciseVariant: (exIdx, variant) => {
        const cur = get().live.exercises[exIdx];
        if (!cur) return;
        const v = variant?.trim() || undefined;
        if ((cur.variant ?? undefined) === v) return;
        get().snapshot();
        // A new variant joins the exercise's list, so it is offered next time
        // and on the other devices.
        if (v) {
          const db = get().allExercises();
          const def = db.find((d) => d.name === cur.name);
          if (def && !(def.variants ?? []).includes(v)) {
            const rest = get().customExercises.filter((c) => c.name !== def.name);
            set({ customExercises: [...rest, { ...def, variants: [...(def.variants ?? []), v] }] });
          }
        }
        const started = cur.sets.some((x) => x.done);
        const next: SessionExercise = started
          ? { ...cur, variant: v }
          : { ...makeSessionEx(cur.name, get().allExercises(), get(), v ?? null), supersetGroup: cur.supersetGroup };
        if (!v) delete next.variant;
        const exercises = get().live.exercises.map((ex, i) => (i === exIdx ? next : ex));
        set({ live: { ...get().live, exercises } });
      },
      runExerciseMerge: () => {
        const st = get();
        const again = !!st.settings.exerciseMerge;
        const r = mergeExercises(
          {
            history: st.history,
            customExercises: st.customExercises,
            customRoutines: st.settings.customRoutines,
            live: st.live,
          },
          BASE_EXERCISE_DB as ExerciseDef[],
        );
        const counts = { renamed: r.renamed, folded: r.folded, dropped: r.dropped };
        if (again) {
          // Already done once: only sessions that arrived since under an old
          // name (logged on a device that had not updated) are put right. The
          // library and routines are yours again, so they are left alone.
          if (!r.renamed && !r.folded && !r.dropped) return null;
          set({ history: r.history, ...(r.liveExercises ? { live: { ...st.live, exercises: r.liveExercises } } : {}) });
          return counts;
        }
        set({
          history: r.history,
          customExercises: r.customExercises,
          settings: { ...st.settings, exerciseMerge: 1, ...(r.customRoutines ? { customRoutines: r.customRoutines } : {}) },
          ...(r.liveExercises ? { live: { ...st.live, exercises: r.liveExercises } } : {}),
        });
        return counts;
      },
      snapshot: () => {
        const live = get().live;
        // An empty sheet is not worth an Undo step: stepping back onto nothing
        // only buries the step before it, which may be a rescued session.
        if (!live.exercises.length) return;
        const undoStack = [...live.undoStack, JSON.stringify(live.exercises)].slice(-25);
        set({ live: { ...live, undoStack, redoStack: [] } });
      },
      undo: () => {
        const live = get().live;
        if (!live.undoStack.length) return;
        const redoStack = [...live.redoStack, JSON.stringify(live.exercises)];
        const undoStack = [...live.undoStack];
        const prev = undoStack.pop()!;
        set({ live: { ...live, exercises: JSON.parse(prev), undoStack, redoStack } });
      },
      redo: () => {
        const live = get().live;
        if (!live.redoStack.length) return;
        const undoStack = [...live.undoStack, JSON.stringify(live.exercises)];
        const redoStack = [...live.redoStack];
        const next = redoStack.pop()!;
        set({ live: { ...live, exercises: JSON.parse(next), undoStack, redoStack } });
      },
      startRest: (seconds) => {
        set({
          live: {
            ...get().live,
            restEndsAt: Date.now() + seconds * 1000,
            restTotal: seconds,
          },
        });
      },
      clearRest: () => set({ live: { ...get().live, restEndsAt: null } }),

      saveWorkout: () => {
        const live = get().live;
        const settings = get().settings;
        let totalVol = 0;
        let totalSets = 0;
        let axialVolume = 0;
        // Split by where the stimulus actually landed: a set the triceps ended
        // is not full chest work, and counting it as such both overstates the
        // chest and hides the triceps as the ceiling on the lift.
        const muscles: HistorySession["muscles"] = tallyMuscles(live.exercises);
        for (const ex of live.exercises) {
          for (const s of ex.sets) {
            if (!s.done || s.type === "warmup") continue;
            totalSets++;
            const w = Number(s.weight) || 0;
            const r = Number(s.reps) || 0;
            const vol = SomaIntelligenceEngine.calculateWorkVolume(w, r, ex.isBW);
            totalVol += vol;
            if (ex.isAxial) axialVolume += vol;
          }
        }

        const clockFrom = live.firstSetAt ?? live.startTime;
        // Where the session is filed. A backfilled session names its own day;
        // otherwise the day work started, which keeps a session running past
        // midnight on the day it belongs to.
        const startedAt = live.firstSetAt ?? live.startTime ?? Date.now();
        const key = live.forDate ?? getLocalDateKey(new Date(startedAt));
        // Saved on a later day than it was trained (forgotten overnight): the
        // workout ended at its last ticked set, not when Save was tapped.
        const lateSave = key < getLocalDateKey(new Date());
        const clockTo = lateSave
          ? Math.max(clockFrom, live.lastSetAt ?? Math.min(Date.now(), clockFrom + 90 * 60_000))
          : Date.now();
        const elapsedMinutes = Math.max(1, Math.round((clockTo - clockFrom) / 60000));
        // Stored for the record, from the same model the rings and the Train
        // tab read (lib/training-burn.ts) — the old flat 6 kcal/min figure
        // here disagreed with both.
        const nutritionNow = get().nutrition;
        const weighed = Object.keys(nutritionNow).filter((k) => nutritionNow[k]?.bodyWeight).sort();
        const bodyweight = weighed.length ? nutritionNow[weighed[weighed.length - 1]!]!.bodyWeight : undefined;
        const caloriesBurned = sessionBurn(
          {
            exercises: live.exercises,
            totalSets,
            durationFormatted: `${Math.floor(elapsedMinutes)}:00`,
          },
          bodyweight,
        ).gross;
        const mins = Math.floor(elapsedMinutes);
        const secs = Math.round(((clockTo - clockFrom) / 1000) % 60);
        const session: HistorySession = {
          timestamp: stampOnDay(key, lateSave ? clockTo : Date.now()),
          split: live.split,
          durationFormatted: `${mins}:${String(secs).padStart(2, "0")}`,
          caloriesBurned,
          totalVol,
          totalSets,
          axialVol: axialVolume,
          exercises: live.exercises,
          muscles,
        };
        if (totalSets === 0) return null;
        // File the session under the day it was PERFORMED, never under the date
        // being browsed. activeDate is a view cursor: filing by it meant a
        // glance at yesterday saved today's workout onto yesterday, destroying
        // that day's record and leaving today empty.
        //
        // The day work started, not the day it ended, so a session running past
        // midnight stays on the day it belongs to.
        // A backfilled session names its own day; otherwise the day work
        // started, which keeps a session running past midnight on the day it
        // belongs to.
        set({
          history: { ...get().history, [key]: session },
          live: { ...live, finished: session, restEndsAt: null },
        });
        void settings;
        return session;
      },
      /**
       * Begin logging a day that was missed.
       *
       * Refuses while a session with completed sets is open: silently swapping
       * the live session out would destroy work in progress, and losing a
       * workout to a mis-tap is exactly the failure this app has already had
       * once.
       */
      startBackfill: (date, split) => {
        const live = get().live;
        const hasWork = live.exercises.some((ex) => ex.sets.some((s) => s.done));
        if (hasWork && !live.finished) return;
        const proj = SomaIntelligenceEngine.getProgramProjectedDay(
          new Date(date + "T12:00:00"),
          get().settings.scheduleOverrides,
          get().activeProgram(),
        );
        set({
          live: { ...withRescue(defaultLive(split ?? proj.split), live), forDate: date },
          activeDate: date,
        });
        // Load that day's programmed exercises so backfilling is filling in
        // numbers, not rebuilding the whole session from an empty list.
        if (!proj.isRest) {
          get().loadSplit(split ?? proj.split);
          set({ live: { ...get().live, forDate: date } });
        }
      },
      /**
       * File the session in progress under a different day.
       *
       * The clock decides the date by default, which is right for a workout
       * logged as it happens and wrong for one typed up afterwards — train in
       * the evening, log it after midnight, and it lands on the wrong day with
       * no way to say otherwise short of saving it and moving it again.
       *
       * Setting it to today clears the override rather than pinning it, so a
       * session that runs past midnight still files itself by when work
       * started.
       */
      setLiveDate: (date) => {
        const today = getLocalDateKey(new Date());
        const live = get().live;
        // Today clears the override only when the clock agrees: a session
        // trained yesterday and moved to today must stay pinned to today, or
        // Save would file it by its first set, back on yesterday.
        const natural = trainedDay(live) ?? today;
        set({
          live: { ...live, forDate: date === today && natural === today ? undefined : date },
          activeDate: date,
        });
      },
      resetLive: () => {
        const proj = SomaIntelligenceEngine.getProgramProjectedDay(
          new Date(),
          get().settings.scheduleOverrides,
          get().activeProgram(),
        );
        set({ live: defaultLive(proj.split) });
      },
      resumeFinished: () => set({ live: { ...get().live, finished: null } }),
      openSavedSession: (date) => {
        const session = get().history[date];
        if (!session) return;
        const today = getLocalDateKey(new Date());
        set({
          live: {
            ...defaultLive(session.split),
            exercises: structuredClone(session.exercises),
            forDate: date === today ? undefined : date,
            finished: null,
          },
          activeDate: date,
        });
      },

      /**
       * File a saved session under a different date.
       *
       * A session logged on the wrong day was previously unfixable: history is
       * keyed by date, and the only way to correct it was to delete the day and
       * re-enter every set. Refuses to overwrite a day that already holds a
       * session — silently replacing one workout with another is not a
       * correction, it is a second mistake — and returns the reason so the
       * caller can say what happened.
       *
       * The timestamp moves with it, keeping the time of day, so anything that
       * orders by timestamp stays in step with the key.
       */
      moveSession: (from, to) => {
        if (from === to) return null;
        const history = { ...get().history };
        const session = history[from];
        if (!session) return "Nothing is logged on that day.";
        if (history[to]) return `${to} already has a session logged.`;
        const at = new Date(session.timestamp || Date.now());
        const [y, m, d] = to.split("-").map(Number);
        const moved = new Date(y!, (m ?? 1) - 1, d ?? 1, at.getHours(), at.getMinutes(), at.getSeconds());
        delete history[from];
        history[to] = { ...session, timestamp: moved.getTime() };
        set({ history });
        // The live sheet may be showing the session that just moved.
        const live = get().live;
        if (live.finished && live.forDate === from) {
          set({ live: { ...live, forDate: to } });
        }
        return null;
      },
      /**
       * Rename what a saved session is called.
       *
       * The split is stamped from whatever the programme had scheduled that
       * day, which is right only when you train what was planned. Train
       * shoulders on a Legs day and the session is filed as "Legs B" forever,
       * with no way to correct it short of deleting the day and re-entering
       * every set.
       *
       * Only the label moves. The exercises, the sets and the muscle tally are
       * the record of what happened and are not touched.
       */
      renameSession: (date, split) => {
        const name = split.trim();
        const session = get().history[date];
        if (!session || !name || name === session.split) return;
        set({ history: { ...get().history, [date]: { ...session, split: name } } });
      },
      deleteSession: (date) => {
        const history = { ...get().history };
        if (!history[date]) return;
        delete history[date];
        set({ history });
      },
      /**
       * Put a deleted session back.
       *
       * Deleting a day used to be the one action in the app with no way back —
       * it said so, in the button's own hint. A session is every set, every
       * rating and every muscle tally from a real hour in a gym, which makes it
       * the single worst thing to lose to a mistap.
       *
       * Refuses to overwrite: if something has been logged on that date since,
       * restoring would destroy the newer session to recover the older one,
       * which is the same mistake in the other direction.
       */
      restoreSession: (date, session) => {
        if (get().history[date]) return false;
        set({ history: { ...get().history, [date]: session } });
        return true;
      },
      /**
       * Correct one set inside a saved session.
       *
       * Everything downstream — volume, calories, the muscle tally, every chart
       * — is derived from the session's own totals, so the session is recomputed
       * rather than patched: editing a weight and leaving `totalVol` alone would
       * make the graphs disagree with the sets they were drawn from.
       */
      patchHistorySet: (date, exIdx, setIdx, patch) => {
        const session = get().history[date];
        if (!session) return;
        const exercises = session.exercises.map((ex, i) =>
          i !== exIdx
            ? ex
            : { ...ex, sets: ex.sets.map((st, j) => (j === setIdx ? { ...st, ...patch } : st)) },
        );
        set({ history: { ...get().history, [date]: recomputeSession(session, exercises) } });
      },
      removeHistorySet: (date, exIdx, setIdx) => {
        const session = get().history[date];
        if (!session) return;
        const exercises = session.exercises
          .map((ex, i) => (i !== exIdx ? ex : { ...ex, sets: ex.sets.filter((_, j) => j !== setIdx) }))
          // An exercise with no sets left is not a record of anything.
          .filter((ex) => ex.sets.length > 0);
        set({ history: { ...get().history, [date]: recomputeSession(session, exercises) } });
      },
      removeHistoryExercise: (date, exIdx) => {
        const session = get().history[date];
        if (!session) return;
        const exercises = session.exercises.filter((_, i) => i !== exIdx);
        if (!exercises.length) {
          get().deleteSession(date);
          return;
        }
        set({ history: { ...get().history, [date]: recomputeSession(session, exercises) } });
      },
      /**
       * Save a day that was actually trained as a reusable routine.
       *
       * Routines could only be built by hand, exercise by exercise, which is odd
       * given the app already holds the exact list you just trained. Returns an
       * error string on a name clash rather than silently overwriting a routine
       * you may still be following.
       */
      /**
       * Correct or delete a day of imported spreadsheet history.
       *
       * The seed is a shipped constant and cannot be written to, so the fix is
       * stored beside it and applied on top when the log is built. Passing null
       * deletes that day. Everything downstream — the Database, the charts, the
       * micro-muscle index — is derived from buildTrainingLog, so all of it
       * follows the correction with no extra wiring.
       */
      setImportedDay: (exerciseName, date, sets) => {
        const key = exerciseKey(exerciseName);
        const cur = get().logOverrides;
        set({
          logOverrides: { ...cur, [key]: { ...(cur[key] ?? {}), [date]: sets } },
        });
      },
      /** Drop a correction, restoring whatever the sheet originally said. */
      clearImportedOverride: (exerciseName, date) => {
        const key = exerciseKey(exerciseName);
        const cur = get().logOverrides;
        if (!cur[key] || !(date in cur[key]!)) return;
        const days = { ...cur[key] };
        delete days[date];
        const next = { ...cur };
        if (Object.keys(days).length) next[key] = days;
        else delete next[key];
        set({ logOverrides: next });
      },
      routineFromSession: (date, name) => {
        const session = get().history[date];
        if (!session) return "Nothing is logged on that day.";
        const list = session.exercises.map((ex) => ({ name: ex.name }));
        if (!list.length) return "That day has no exercises to save.";
        return get().saveRoutine(name, list);
      },
      /**
       * Load a past day's exercises into today's sheet.
       *
       * The weights come back empty rather than copied: they are re-derived by
       * makeSessionEx from what was actually lifted, which is what progressive
       * overload is for. Refuses while a session with completed sets is open,
       * for the same reason startBackfill does.
       */
      repeatSession: (date) => {
        const session = get().history[date];
        if (!session) return false;
        const live = get().live;
        const hasWork = live.exercises.some((ex) => ex.sets.some((st) => st.done));
        if (hasWork && !live.finished) return false;
        const db = get().allExercises();
        const today = getLocalDateKey(new Date());
        const exercises = session.exercises.map((ex) => makeSessionEx(ex.name, db, get()));
        set({
          live: { ...withRescue(defaultLive(session.split, today), live), exercises },
          activeDate: today,
        });
        return true;
      },

      importRoutineCode: (code) => {
        const plan = planImport(code, get().routines(), get().allExercises(), get().programs);
        // Definitions first. A routine saved before the exercises it names
        // exist would spend the moment in between resolving to stubs, and
        // anything that read it in that window (the glance, a session loaded
        // from it) would cache the stub.
        const fresh = exercisesToAdd(code, get().allExercises());
        if (fresh.length) set({ customExercises: [...get().customExercises, ...fresh] });

        const custom = { ...get().settings.customRoutines };
        const removed = [...get().settings.customRoutinesRemoved];
        for (const [rname, list] of Object.entries(code.routines)) {
          custom[rname] = SomaIntelligenceEngine.normalizeRoutine(list);
          // A routine that was deleted here once is on the tombstone list,
          // and mergeRoutines would hide the imported one under the same
          // name for ever. Importing it is saying you want it back.
          const at = removed.indexOf(rname);
          if (at >= 0) removed.splice(at, 1);
        }
        get().patchSettings({ customRoutines: custom, customRoutinesRemoved: removed });

        // Programmes after the routines they name. One with the same name is
        // updated in place (same id), so if it is the active one the schedule
        // moves with it; a new one is added but not switched to — choosing
        // what the whole app is scheduled from stays the user's tap.
        if (code.programs?.length) {
          const next = [...get().programs];
          for (const p of code.programs) {
            const at = next.findIndex((q) => !q.builtIn && q.name.toLowerCase() === p.name.toLowerCase());
            const made = makeProgram({
              id: at >= 0 ? next[at].id : undefined,
              name: p.name,
              kind: p.kind,
              days: p.days,
              anchor: p.anchor,
            });
            if (at >= 0) next[at] = made;
            else next.push(made);
          }
          get().setPrograms(next);
        }
        return plan;
      },

      saveRoutine: (name, list, original) => {
        const merged = get().routines();
        const check = SomaIntelligenceEngine.validateRoutineName(name, merged, original ?? null);
        if (!check.ok) return check.error as string;
        const custom = { ...get().settings.customRoutines };
        const removed = [...get().settings.customRoutinesRemoved];
        if (original && original !== check.name) delete custom[original];
        custom[check.name] = SomaIntelligenceEngine.normalizeRoutine(list);
        const idx = removed.indexOf(check.name);
        if (idx >= 0) removed.splice(idx, 1);
        get().patchSettings({ customRoutines: custom, customRoutinesRemoved: removed });
        return null;
      },
      deleteRoutine: (name) => {
        const custom = { ...get().settings.customRoutines };
        delete custom[name];
        const removed = Array.from(new Set([...get().settings.customRoutinesRemoved, name]));
        get().patchSettings({ customRoutines: custom, customRoutinesRemoved: removed });
      },
      /**
       * A new id per entry rather than an index.
       *
       * Indices shift the moment anything above is deleted, and both of these
       * lists are edited from a filtered view — the month you are looking at,
       * not the whole ledger — so an index into the visible rows means nothing
       * to the store holding all of them.
       */
      setDayNote: (date, note) => {
        const next = { ...get().dayNotes };
        const text = note.trim();
        // An empty note is a deleted note, not a stored blank — otherwise the
        // calendar fills with keys that say nothing and the backup carries them.
        if (text) next[date] = text;
        else delete next[date];
        set({ dayNotes: next });
      },
      logRestDay: (date, on) => {
        const next = { ...get().restDays };
        if (on) next[date] = Date.now();
        else delete next[date];
        set({ restDays: next });
      },
      logHunger: (level, note) => {
        set({
          hunger: [
            ...get().hunger,
            // Stamped with the browsed date, not today: backfilling yesterday
            // has to land on yesterday like every other log in the app.
            { date: get().activeDate, at: new Date().toISOString(), level, note },
          ],
        });
      },
      removeHunger: (at) => set({ hunger: get().hunger.filter((h) => h.at !== at) }),
      restoreHunger: (index, entry) => {
        const next = [...get().hunger];
        next.splice(Math.max(0, Math.min(index, next.length)), 0, entry);
        set({ hunger: next });
      },
      addScan: (scan) => set({ scans: [...get().scans, scan] }),
      removeScan: (id) => set({ scans: get().scans.filter((x) => x.id !== id) }),
      updateScan: (id, patch) =>
        set({ scans: get().scans.map((x) => (x.id === id ? { ...x, ...patch } : x)) }),
      refileScan: (id, kind, side) =>
        set({
          scans: get().scans.map((x) =>
            x.id === id ? { ...x, kind, side, analyzer: "refiled" } : x,
          ),
        }),
      restoreScan: (index, scan) => {
        const next = [...get().scans];
        next.splice(Math.max(0, Math.min(index, next.length)), 0, scan);
        set({ scans: next });
      },
      addLedger: (e) =>
        set({ ledger: [...get().ledger, { ...e, id: newId() }] }),
      updateLedger: (id, patch) =>
        set({ ledger: get().ledger.map((x) => (x.id === id ? { ...x, ...patch } : x)) }),
      removeLedger: (id) => set({ ledger: get().ledger.filter((x) => x.id !== id) }),
      restoreLedger: (index, entry) => {
        const next = [...get().ledger];
        next.splice(Math.max(0, Math.min(index, next.length)), 0, entry);
        set({ ledger: next });
      },

      /**
       * Returns the id it assigned. Without that the caller had to find the
       * entry back by title to attach a cover to it, which is wrong the moment
       * two editions share a name.
       */
      addMind: (e) => {
        const id = newId();
        set({ mind: [...get().mind, { ...e, id }] });
        return id;
      },
      updateMind: (id, patch) =>
        set({ mind: get().mind.map((x) => (x.id === id ? { ...x, ...patch } : x)) }),
      removeMind: (id) => set({ mind: get().mind.filter((x) => x.id !== id) }),
      restoreMind: (index, entry) => {
        const next = [...get().mind];
        next.splice(Math.max(0, Math.min(index, next.length)), 0, entry);
        set({ mind: next });
      },
      /**
       * Everything, so a backup written from it loses nothing.
       *
       * The four side stores are read from localStorage rather than from this
       * store, because that is where they actually live — `programs` is
       * mirrored here but only after hydratePrograms has run, and a backup
       * taken before it did would have exported an empty list.
       *
       * `live` and `activeDate` ride along too. An unfinished session is not
       * something a merge should ever bring back, and it will not: the merge
       * below keeps the device's. But a replace onto a wiped phone should
       * return the workout that was open when the last backup was taken,
       * rather than dropping the user into an empty one.
       */
      exportJson: () =>
        JSON.stringify(
          {
            settings: get().settings,
            history: get().history,
            nutrition: get().nutrition,
            habits: get().habits,
            customExercises: get().customExercises,
            customFoods: get().customFoods,
            logOverrides: get().logOverrides,
            dayNotes: get().dayNotes,
            restDays: get().restDays,
            hunger: get().hunger,
            scans: get().scans,
            ledger: get().ledger,
            mind: get().mind,
            pantry: get().pantry,
            grocery: get().grocery,
            todos: get().todos,
            projects: get().projects,
            timeEntries: get().timeEntries,
            findings: get().findings,
            shifts: get().shifts,
            goals: get().goals,
            notes: get().notes,
            trades: get().trades,
            dayRoutines: get().dayRoutines,
            dayPlans: get().dayPlans,
            screenTime: get().screenTime,
            layouts: get().layouts,
            reading: get().reading,
            langs: get().langs,
            live: get().live,
            activeDate: get().activeDate,
            sideStores: collectSideStores(),
          },
          null,
          2,
        ),
      /**
       * Fold a backup into what is already here.
       *
       * MERGE is the default, and deliberately so. A restore used to replace
       * every collection outright, so importing a backup taken before today
       * silently destroyed today — the user reached for a backup to recover
       * data and lost more of it. Restoring should only ever be able to ADD.
       *
       * On a conflict the device wins: it holds the newer edit by definition,
       * since the backup is a snapshot of an older moment. The backup fills
       * only what is missing. Habit day-marks are the exception and union
       * together — a day ticked in either place really was done.
       *
       * "replace" remains available for a genuine restore onto a wiped device,
       * where there is nothing to protect.
       */
      importJson: (raw, mode = "merge") => {
        try {
          const data = JSON.parse(raw);
          if (!data || typeof data !== "object") return false;

          if (mode === "replace") {
            set({
              settings: { ...defaultSettings(), ...(data.settings || {}) },
              history: data.history || {},
              nutrition: data.nutrition || {},
              habits: data.habits || seedHabits(),
              customExercises: data.customExercises || [],
              customFoods: data.customFoods || [],
              logOverrides: data.logOverrides || {},
              dayNotes: data.dayNotes || {},
              restDays: data.restDays || {},
              hunger: data.hunger || [],
              scans: data.scans || [],
              ledger: data.ledger || [],
              mind: data.mind || [],
              pantry: data.pantry || [],
              grocery: data.grocery || [],
              todos: data.todos || [],
              projects: asProjects(data.projects),
              timeEntries: asTimeEntries(data.timeEntries),
              findings: asFindings(data.findings),
              shifts: asShifts(data.shifts),
              goals: asGoals(data.goals),
              notes: asNotes(data.notes),
              trades: asTrades(data.trades),
              dayRoutines: asRoutines(data.dayRoutines),
              dayPlans: data.dayPlans || {},
              screenTime: data.screenTime || {},
              layouts: asLayouts(data.layouts),
              reading: data.reading || {},
              langs: Array.isArray(data.langs) ? data.langs : [],
              seeded: true,
              // A backup from before these were exported has neither, and the
              // device keeps whatever it is on rather than being emptied.
              ...(data.live ? { live: data.live } : {}),
              ...(data.activeDate ? { activeDate: data.activeDate } : {}),
            });
            get().applySideStores(data.sideStores, "replace");
            // The restored session was open on the day the backup was taken,
            // which may be weeks ago. This is the repair that exists for it.
            get().normalizeLive();
            return true;
          }

          const cur = get();

          // Incoming days fill gaps; a day already on the device is kept.
          const history = { ...(data.history || {}), ...cur.history };
          const nutrition = { ...(data.nutrition || {}), ...cur.nutrition };

          // Habits merge by id, and their day-marks union: a day ticked in
          // either copy was genuinely done, and dropping it would erase a
          // streak the user actually earned.
          const byId = new Map<string, Habit>();
          for (const h of (data.habits || []) as Habit[]) byId.set(h.id, h);
          for (const h of cur.habits) {
            const prior = byId.get(h.id);
            if (!prior) {
              byId.set(h.id, h);
              continue;
            }
            // Step counts union per day and per step, keeping the higher count:
            // two brushes recorded on one device and three on the other means
            // three happened, and taking the lower would erase a real day.
            const stepLog: NonNullable<Habit["stepLog"]> = { ...(prior.stepLog ?? {}) };
            for (const [date, day] of Object.entries(h.stepLog ?? {})) {
              const merged = { ...(stepLog[date] ?? {}) };
              for (const [sid, n] of Object.entries(day)) {
                merged[sid] = Math.max(merged[sid] ?? 0, n);
              }
              stepLog[date] = merged;
            }
            // Amounts merge per day, with the device's own winning: it is the
            // copy that was actually being logged into.
            const amountLog = { ...(prior.amountLog ?? {}), ...(h.amountLog ?? {}) };
            byId.set(h.id, {
              ...prior,
              ...h,
              history: { ...prior.history, ...h.history },
              ...(Object.keys(stepLog).length ? { stepLog } : {}),
              ...(Object.keys(amountLog).length ? { amountLog } : {}),
            });
          }

          const mergeByName = <T extends { name: string }>(incoming: T[], mine: T[]): T[] => {
            const out = new Map<string, T>();
            for (const x of incoming || []) out.set(x.name.trim().toLowerCase(), x);
            for (const x of mine) out.set(x.name.trim().toLowerCase(), x); // mine wins
            return [...out.values()];
          };

          set({
            settings: { ...defaultSettings(), ...(data.settings || {}), ...cur.settings },
            history,
            nutrition,
            habits: [...byId.values()],
            customExercises: mergeByName(data.customExercises || [], cur.customExercises),
            customFoods: mergeByName(data.customFoods || [], cur.customFoods),
            // Corrections merge per exercise, with the device's own winning —
            // the same rule the rest of the restore follows.
            logOverrides: (() => {
              const out: LogOverrides = { ...(data.logOverrides || {}) };
              for (const [k, days] of Object.entries(cur.logOverrides || {})) {
                out[k] = { ...(out[k] ?? {}), ...days };
              }
              return out;
            })(),
            // Merged by id, the device winning a conflict — the same rule the
            // rest of the restore follows.
            // Incoming notes fill gaps; a note on the device is the newer edit.
            dayNotes: { ...(data.dayNotes || {}), ...cur.dayNotes },
            restDays: { ...(data.restDays || {}), ...cur.restDays },
            // Keyed on the timestamp, which is unique per entry.
            hunger: (() => {
              const seen = new Set(cur.hunger.map((h) => h.at));
              return [...cur.hunger, ...(data.hunger || []).filter((h: HungerEntry) => !seen.has(h.at))];
            })(),
            scans: mergeById(data.scans || [], cur.scans),
            ledger: mergeById(data.ledger || [], cur.ledger),
            mind: mergeById(data.mind || [], cur.mind),
            // The device wins on both: stock on this phone is what is actually
            // in the cupboard now, and a month-old snapshot of it is not.
            pantry: mergeById(data.pantry || [], cur.pantry),
            grocery: mergeById(data.grocery || [], cur.grocery),
            todos: mergeById(data.todos || [], cur.todos),
            projects: mergeById(asProjects(data.projects), cur.projects),
            timeEntries: mergeById(asTimeEntries(data.timeEntries), cur.timeEntries),
            findings: mergeById(asFindings(data.findings), cur.findings),
            shifts: mergeById(asShifts(data.shifts), cur.shifts),
            goals: mergeById(asGoals(data.goals), cur.goals),
            notes: mergeById(asNotes(data.notes), cur.notes),
            trades: mergeById(asTrades(data.trades), cur.trades),
            dayRoutines: mergeById(asRoutines(data.dayRoutines), cur.dayRoutines),
            // Incoming days fill gaps; a plan on the device is the newer edit.
            dayPlans: { ...(data.dayPlans || {}), ...cur.dayPlans },
            screenTime: { ...(data.screenTime || {}), ...cur.screenTime },
            // The device's own arrangement wins. A layout is a preference about
            // this screen, not history, and a restore should not rearrange the
            // phone you are holding.
            layouts: asLayouts(cur.layouts),
            reading: { ...(data.reading || {}), ...cur.reading },
            // Merged by language, and the LEARNED WORDS union: a word taken on
            // either device was taken, and dropping it would put it back in the
            // pool to be drawn a second time.
            langs: mergeLangs(data.langs, cur.langs),
            seeded: true,
          });
          // `live` and `activeDate` are deliberately not merged: the device is
          // mid-workout by definition, and replacing that with a session from
          // an older snapshot would throw away sets being logged right now.
          get().applySideStores(data.sideStores, "merge");
          return true;
        } catch {
          return false;
        }
      },
      /**
       * Write a backup's side stores to disk and mirror the programmes here.
       *
       * Split out of importJson because programmes are the one side store the
       * zustand copy also holds: without the mirror, the calendar would keep
       * drawing the pre-restore rotation until the app was reopened.
       */
      applySideStores: (incoming, mode) => {
        const next = restoreSideStores(incoming as SideStores | undefined, mode);
        if (!next) return;
        set({ programs: next.programs ?? [], activeProgramId: next.activeProgramId ?? null });
        get().refreshScheduledDay();
      },
      resetAll: () => {
        set({
          seeded: false,
          settings: defaultSettings(),
          history: {},
          nutrition: {},
          habits: [],
          customExercises: [],
          customFoods: [],
          logOverrides: {},
          live: defaultLive("Legs A (Quad / Squat Dominant)"),
        });
        get().ensureSeed();
      },
    }),
    {
      name: PERSIST_KEY,
      skipHydration: true,
      /**
       * The stored shape's version.
       *
       * A real migration rather than a fix-up inside reconcile: something that
       * runs on every load is not a migration, it is a rule — and this one as
       * a rule would mean nobody could ever set a tab bar to 2x4 again.
       */
      version: 4,
      /**
       * The same localStorage, with one thing put right on the way in.
       *
       * zustand only runs `migrate` when the stored entry carries a NUMBER in
       * its `version` field — and every entry this app has ever written was
       * written before it had a version, so none of them do. Which means the
       * exact set of installs that need migrating is the set zustand silently
       * skips, and the first migration would have been a no-op on every phone
       * it was written for.
       *
       * Calling an unversioned entry version 0 is the whole fix. It is also
       * true: 0 is what it is.
       */
      storage: somaStorage,
      migrate: (state, from) => {
        let s = state as { layouts?: Record<string, WidgetPlacement[]>; customFoods?: FoodItem[] } | undefined;
        if (!s) return s;
        // v2: page furniture went from a 2x4 default to a 1x4 one. A stored
        // layout holds sizes, so the new default does not reach anyone who
        // has ever arranged a tab — they would keep a 48px tab bar in a 176px
        // cell, which is the hole this change exists to close.
        if (from < 2) s = { ...s, layouts: migrateToOneRow(s.layouts) };
        // v3: the imported custom foods whose own numbers contradicted each
        // other, put right — only where the wrong figure is still there, so
        // a food already fixed by hand keeps its fix. See food-corrections.ts.
        if (from < 3 && Array.isArray(s.customFoods)) s = { ...s, customFoods: correctCustomFoods(s.customFoods) };
        // v4: the day ring became a glance (2x2) once the Timeline took over
        // planning the day. Only the old default moves; a size you chose stays.
        if (from < 4 && s.layouts?.time) {
          s = {
            ...s,
            layouts: {
              ...s.layouts,
              time: s.layouts.time.map((p) => (p.id === "ring" && p.size === "2x4" ? { ...p, size: "2x2" } : p)),
            },
          };
        }
        return s;
      },
      partialize: (s) => ({
        seeded: s.seeded,
        settings: s.settings,
        history: s.history,
        nutrition: s.nutrition,
        habits: s.habits,
        customExercises: s.customExercises,
        customFoods: s.customFoods,
        logOverrides: s.logOverrides,
        dayNotes: s.dayNotes,
        restDays: s.restDays,
        hunger: s.hunger,
        scans: s.scans,
        ledger: s.ledger,
        mind: s.mind,
        pantry: s.pantry,
        grocery: s.grocery,
        todos: s.todos,
        projects: s.projects,
        timeEntries: s.timeEntries,
        findings: s.findings,
        shifts: s.shifts,
        goals: s.goals,
        notes: s.notes,
        trades: s.trades,
        dayRoutines: s.dayRoutines,
        dayPlans: s.dayPlans,
        screenTime: s.screenTime,
        layouts: s.layouts,
        reading: s.reading,
        langs: s.langs,
        readingSince: s.readingSince,
        readingBook: s.readingBook,
        live: s.live,
        activeDate: s.activeDate,
      }),
    },
  ),
);

// Development only: a handle on the live store for the widget screenshot
// harness, which cannot import the module the app itself is running.
if (import.meta.env.DEV && typeof window !== "undefined") {
  (window as unknown as { __soma?: typeof useSoma }).__soma = useSoma;
}

/**
 * Rebuild a saved session's totals from its exercises.
 *
 * Every statistic and every chart reads the stored totals rather than the sets,
 * so an edited set has to bring the totals with it — otherwise the Database tab
 * shows the corrected number while the graphs keep drawing the old one, which
 * is a worse state than not being able to edit at all.
 */
function recomputeSession(session: HistorySession, exercises: SessionExercise[]): HistorySession {
  let totalVol = 0;
  let totalSets = 0;
  let axialVol = 0;
  for (const ex of exercises) {
    for (const st of ex.sets) {
      if (!st.done || st.type === "warmup") continue;
      totalSets += 1;
      const vol = SomaIntelligenceEngine.calculateWorkVolume(
        Number(st.weight) || 0,
        Number(st.reps) || 0,
        ex.isBW,
      );
      totalVol += vol;
      if (ex.isAxial) axialVol += vol;
    }
  }
  return {
    ...session,
    exercises,
    totalVol,
    totalSets,
    axialVol,
    muscles: tallyMuscles(exercises),
  };
}

function makeExerciseDef(name: string, muscle?: string, img?: string, tier?: string): ExerciseDef {
  const guess = guessMuscles(name);
  return {
    name,
    muscle: muscle || guess.muscle,
    subTarget: guess.subTarget,
    targetKeys: guess.targetKeys,
    position: "",
    risk: "Low",
    tier: tier ?? "",
    isAxial: false,
    isBW: false,
    img,
  };
}

function makeSessionEx(
  rawName: string,
  db: ExerciseDef[],
  store: SomaStore,
  /** The variant to lay out; null for none; unset starts from the one used last time. */
  pick?: string | null,
): SessionExercise {
  // Programmes still name the old exercises ("Cable Triceps Pushdown
  // (Straight/V)"); they load as the merged exercise with its variant.
  const canon = canonicalExercise(rawName, db);
  const name = canon.name;
  const variant =
    pick === null
      ? undefined
      : (pick ?? canon.variant ?? lastVariantFor(store.history, name, store.live?.forDate ?? store.live?.date));
  const lift = liftName({ name, variant });
  const known = db.find((e) => e.name === name);
  // An exercise the database does not have still trains something. The stub
  // used to carry an empty targetKeys, which left the set-rating sheet with no
  // muscles to offer, recovery with nothing to charge the work to, and the body
  // map cold after a session that plainly happened.
  const guess = known ? null : guessMuscles(name);
  const data = known ?? {
    name,
    muscle: guess!.muscle,
    subTarget: guess!.subTarget,
    targetKeys: guess!.targetKeys,
    position: "",
    risk: "Low",
    tier: "Custom",
    isAxial: false,
    isBW: false,
  };
  // Set by set, not top set. `lastPerformance` returns the single heaviest
  // set of the last session, so every set in the new one was prefilled with
  // the top set — which asks for a back-off set at the top set's weight, and
  // then reads the inevitable miss as a stall. Set N is built from set N.
  const lastTime = lastTimeFor(store.history, lift, store.live?.forDate ?? store.live?.date);
  const last = lastTime?.sets[0] ?? store.lastPerformance(lift);

  const proj = SomaIntelligenceEngine.getProgramProjectedDay(
    new Date(),
    store.settings.scheduleOverrides,
    store.activeProgram(),
  );

  // How many sets to lay out: what was actually done last time, kept inside
  // sane bounds, or three when there is no history. A deload week halves it.
  const normalCount = Math.max(2, Math.min(5, lastTime?.sets.length || 3));
  const count = proj.isDeload ? deloadSetCount(normalCount) : normalCount;

  const sets = Array.from({ length: count }, (_, i) => {
    const prior = lastSetAt(lastTime, i) ?? last;
    const t = SomaIntelligenceEngine.computeAutoregulatedTarget(prior, {
      isBW: data.isBW,
      isDeload: !!proj.isDeload,
      unit: store.settings.unit,
    });
    const weight: number | "" = t.weight > 0 ? Number(t.weight) : data.isBW ? 0 : "";
    return {
      weight,
      reps: t.reps,
      // Nothing has happened yet, so this is a placeholder the lifter
      // overwrites by rating the set — not a claim about how it went.
      failure: 2,
      done: false,
      type: "normal" as const,
    };
  });

  return {
    name: data.name,
    ...(variant ? { variant } : {}),
    muscle: data.muscle,
    subTarget: data.subTarget,
    targetKeys: data.targetKeys || [],
    position: data.position,
    risk: data.risk,
    tier: data.tier,
    isAxial: !!data.isAxial,
    isBW: !!data.isBW,
    usesBar: exerciseUsesBar(lift),
    barWeight: store.settings.barWeight,
    supersetGroup: "",
    sets,
  };
}

/**
 * The active programme, for components.
 *
 * Subscribes to the two fields it actually depends on and resolves them
 * outside the selector. Both branches return an object that already existed —
 * the shipped programme built once at module scope, or an element of the
 * stored array — so the value only changes when the programme really does.
 */
export function useActiveProgram(): Program {
  const programs = useSoma((s) => s.programs);
  const activeId = useSoma((s) => s.activeProgramId);
  return resolveActiveProgram(programs, activeId, BUILT_IN_PROGRAM);
}
