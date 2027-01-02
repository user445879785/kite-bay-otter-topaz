import type { BookMark } from "./marks.ts";
import type { ReaderPrefs } from "./reader-prefs.ts";
import type { HabitRamp } from "./habit-ramp";
export type { HabitRamp };

import type { TrainingGoal } from "./goal-mode.ts";
export type SetType = "normal" | "dropset" | "warmup" | "feeder" | "stretch";
export type Unit = "kg" | "lb";
export type ThemePref = "dark" | "light" | "system";
export type TabId =
  // Left of the dashboard: the rest of what gets tracked.
  | "mind"
  | "projects"
  | "notes"
  | "looks"
  | "money"
  // The middle, and where the app opens.
  | "dashboard"
  // Right of it: the body.
  | "workout"
  | "nutrition"
  | "habits"
  | "body"
  | "insights"
  | "estimates"
  | "settings"
  // The day itself, as a ring.
  | "time";

export interface WorkoutSet {
  weight: number | "";
  reps: number | "";
  /**
   * The old 1-5 rating. Kept because every imported set and every session
   * logged before the quality fields existed carries one, and calorie and
   * stimulus maths still reads it. New sets get it derived from `closeness`
   * so the two never disagree.
   */
  failure: number;
  done: boolean;
  type: SetType;

  /**
   * What actually ended the set. See lib/set-quality.ts — these are optional
   * because history predates them, and absent must read as "not recorded"
   * rather than as a zero.
   */
  limiter?: "target" | "synergist" | "form" | "choice" | "pain";
  /** Where it hurt, when the limiter is "pain". Joint ids from lib/training-feedback.ts. */
  painAt?: string[];
  closeness?: "reps_left" | "one_left" | "nothing" | "forced";
  /** Numeric RPE, set directly by the feeder quick-log. Absent elsewhere. */
  rpe?: number | null;
  /** Omni-grip: how the set was held. Absent means "not recorded". */
  grip?: {
    width: "wide" | "medium" | "narrow";
    orientation: "pronated" | "supinated" | "neutral";
  };
  limitedBy?: string[];
  burn?: 1 | 2 | 3;
  form?: 1 | 2 | 3;
}

export interface SessionExercise {
  name: string;
  /**
   * The tool or attachment ("Rope", "Straight bar"), when the exercise has
   * more than one way of doing it. Records and "last time" are kept per
   * variant; volume counts under the exercise. See lib/exercise-variants.ts.
   */
  variant?: string;
  muscle: string;
  subTarget: string;
  targetKeys: string[];
  position: string;
  risk: string;
  tier: string;
  isAxial: boolean;
  isBW: boolean;
  usesBar: boolean;
  /**
   * Whether a session's cost is added to that day's calorie target.
   *
   * On by default, because it is what the app already did. Worth turning off
   * if the target was set from a maintenance figure that already assumed you
   * train — otherwise the training is counted twice. Only the NET cost is ever
   * added; see lib/training-burn.ts.
   */
  eatBackTraining?: boolean;
  /** Minutes of reading a day. Unset follows the default. */
  readingGoalMin?: number;
  /** Books a year, for the grid on the reading dial. */
  booksPerYear?: number;
  /** When you eat, and what share of the day each meal carries. Unset follows the default. */
  mealTimes?: { label: string; time: string; share: number }[];
  /** Notifications at each meal time with how much to eat. */
  mealReminders?: boolean;
  /** When meal verdicts started (epoch ms). Meals whose window opened before it are never judged. */
  mealVerdictsSince?: number;
  /** The desktop workstation layout on this device. Unset: on at a desk. */
  workstation?: boolean;
  /** When you train; read by Train, the Time tab and Fuel. See lib/workout-time.ts. */
  workoutTime?: { time: string; mins: number; days?: Partial<Record<number, string>>; dates?: Record<string, string> };
  barWeight: number;
  supersetGroup: string;
  sets: WorkoutSet[];
  /**
   * How pumped the muscle was at the end of this exercise, 1-3.
   *
   * Per exercise rather than per set: pump accumulates across an exercise and
   * is only really judgeable once the weight is racked. Optional, because
   * every session logged before this existed has none.
   */
  pump?: 1 | 2 | 3;
  /**
   * How the exercise went, asked once its last set is ticked: a feel, what
   * held it back, where it hurt, a note. See lib/training-feedback.ts.
   */
  wrap?: import("./training-feedback.ts").ExerciseWrap;
  /** Lifting straps were used. Grip stops being the limiter, so it matters when comparing loads. */
  straps?: boolean;
}

export interface MuscleStimulus {
  sets: number;
  avgFail: number;
}

export interface HistorySession {
  timestamp: number;
  split: string;
  durationFormatted: string;
  caloriesBurned: number;
  totalVol: number;
  totalSets: number;
  axialVol: number;
  exercises: SessionExercise[];
  muscles: Record<string, MuscleStimulus>;
}

export interface Goals {
  cals: number;
  protein: number;
  carbs: number;
  fat: number;
  water: number;
  fiber: number;
  calcium: number;
  iron: number;
  magnesium: number;
  potassium: number;
  sodium: number;
  zinc: number;
  vitA: number;
  vitC: number;
  vitD: number;
  vitE: number;
  vitB6: number;
  vitB12: number;
  folate: number;
}

export interface FoodItem {
  /** When it was logged (epoch ms). Logged today, it waits grey until confirmed. */
  loggedAt?: number;
  /**
   * When it was confirmed as eaten (epoch ms). Set once, by the swipe, and
   * from then on the item is locked: it cannot be un-confirmed, edited or
   * deleted — the meal-time verdicts are built on it. See lib/meal-verdict.ts.
   */
  eatenAt?: number;
  name: string;
  serving: number;
  unit: string;
  cals: number;
  p: number;
  c: number;
  f: number;
  fiber: number;
  sodium: number;
  potassium: number;
  calcium: number;
  iron: number;
  magnesium: number;
  zinc: number;
  /**
   * Vitamins, per the same serving as everything else.
   *
   * Optional because most foods carry no figure and 0 has to keep meaning
   * "not recorded" rather than "none present" — the minerals card already
   * distinguishes the two and names the foods behind a gap.
   *
   * Units follow the labels: A and folate in micrograms, D and B12 in
   * micrograms, C, E and B6 in milligrams.
   */
  vitA?: number;
  vitC?: number;
  vitD?: number;
  vitE?: number;
  vitB6?: number;
  vitB12?: number;
  folate?: number;
  meal: string;
  isBase?: boolean;
  usageCount?: number;
  /**
   * Macros per 100g as logged from the library or a barcode. Kept so changing
   * the portion later re-scales from the source figures instead of compounding
   * rounding on already-rounded numbers.
   */
  per100?: { cals: number; p: number; c: number; f: number; fiber: number };
  /**
   * How much of this portion is water, in millilitres.
   *
   * Drinks are food AND hydration: a litre of orange juice is roughly 880 ml
   * of water, and leaving that out of the day meant drinking a litre of juice
   * counted for nothing against the water target. Stored on the logged item
   * rather than added to `day.water`, so editing the portion or deleting the
   * item takes its water with it instead of stranding millilitres nobody can
   * find.
   */
  waterMl?: number;
  /**
   * Percent of the food that is water, 0-100, from the library entry.
   *
   * Kept alongside `waterMl` because the millilitres are a property of the
   * portion and the percentage is a property of the food — re-sizing a portion
   * has to recompute one from the other.
   */
  waterPct?: number;
  /**
   * The product's real barcode, for anything that has one.
   *
   * Only ever set from a source that actually knows it — a scan, or an
   * imported sheet. Never invented: a wrong barcode does not merely fail to
   * find the product, it can find the wrong one and log its calories.
   */
  barcode?: string;
  /** Shipped grouping — Meat, Dairy, Algerian… — for filtering the picker. */
  group?: string;
}

export interface WaterEntry {
  id: string;
  /** When it was logged (ms). */
  at: number;
  /** Signed: +330 for a can, −250 for a correction. */
  ml: number;
  /** The Reset button: everything taken off at once. */
  reset?: boolean;
}

export interface SleepLog {
  hours: number;
  /** Filled in afterwards from the usual figure, so never evidence of anything. */
  recalled?: boolean;
  /** When the night started and ended (ms), if it was clocked rather than typed. */
  start?: number;
  end?: number;
  /**
   * 1-5, and genuinely optional.
   *
   * Logging hours from the Home card takes one tap; being made to rate the
   * night as well is what stops it being one tap. The readiness blend already
   * weights hours twice as heavily and skips any part it was not given, so an
   * unrated night costs almost nothing — and inventing a 3 to fill the field
   * would put a number nobody entered into a figure that drives load.
   */
  quality?: number;
}

export interface ReadinessCheckin {
  soreness: number;
  stress: number;
}

export interface NutritionDay {
  goals: Goals;
  water: number;
  /**
   * Every change to \`water\`, in order: what was added (+) or taken off (−)
   * and when. Days before this was kept have none, and a total that the log
   * does not account for is shown as "earlier".
   */
  waterLog?: WaterEntry[];
  bodyWeight?: number;
  creatine?: number;
  items: FoodItem[];
  /**
   * Food planned but not yet eaten.
   *
   * A SEPARATE array rather than a flag on the items, and that is the whole
   * design. Around twenty places in this app sum `day.items` — the day score,
   * the maintenance estimate, the minerals card, the CSV export, the coach
   * brief, five charts. A `planned: true` flag would have counted breakfast
   * you have not eaten in every one of them until someone remembered to filter
   * it, and the ones that were missed would be silently wrong rather than
   * broken. Keeping planned food out of `items` makes every existing total
   * correct without touching it.
   *
   * Confirming moves the item across. Nothing is ever in both.
   */
  planned?: FoodItem[];
  /** Each meal time's verdict, written once and never changed. See lib/meal-verdict.ts. */
  mealVerdicts?: Record<string, import("./meal-verdict.ts").MealVerdict>;
  sleep?: SleepLog;
  /** Naps, beside the night so re-logging the night never wipes them. See lib/naps.ts. */
  naps?: import("./naps.ts").Nap[];
  measurements?: Record<string, number>;
  readiness?: ReadinessCheckin;
  /** Sport outside the gym (a climb, a hike), counted by the recovery map. See lib/training-feedback.ts. */
  activities?: import("./training-feedback.ts").OutsideActivity[];
  /** Joint aches logged on the day, read by the smart-training warnings. */
  aches?: import("./training-feedback.ts").Ache[];
  /**
   * The day as answered afterwards, from memory. `blank` means it was asked
   * and left alone. Food is a word, never calories: no average may read it.
   */
  closed?: { blank?: boolean; food?: "less" | "normal" | "more"; training?: "did" | "skipped" };
}

/** One action inside a habit that is really a checklist. See lib/habit-steps.ts. */
export interface HabitStep {
  id: string;
  name: string;
  /** Times a day it has to happen. 1 for most things, 3 for brushing. */
  target: number;
}

export interface Habit {
  id: string;
  name: string;
  desc: string;
  color: string;
  goalDaysPerWeek: number;
  /** When it is done, for grouping (set on the Margin tablet): morning, evening, or any time. */
  time?: "morning" | "evening";
  /**
   * Whether the day counts as done. Stays authoritative for every reader —
   * streaks, heatmaps, calendar marks, the coach — including for habits with
   * steps, where it is derived from them rather than pressed.
   */
  history: Record<string, boolean>;
  /**
   * A checklist. When present the habit is done only on days where every step
   * has met its target, and the tick cannot be pressed directly.
   */
  steps?: HabitStep[];
  /** date -> step id -> times done that day. Absent means none. */
  stepLog?: Record<string, Record<string, number>>;
  /**
   * A number that moves a little every day — up to build something, down to
   * quit it. See lib/habit-ramp.ts.
   */
  ramp?: HabitRamp;
  /**
   * Roughly how long it takes, in seconds.
   *
   * Not a target and never scored — nothing checks whether you came in under
   * it. It exists so a routine can be built out of habits and know whether
   * five of them fit in twenty minutes, which is arithmetic the app can only
   * do if someone has said how long each one takes.
   */
  seconds?: number;
  /**
   * date -> what was actually done that day.
   *
   * ZERO IS A VALUE, and on a quit habit it is the best one there is. A date
   * missing from here is a day nobody logged, which is a different thing from
   * a day that came to nothing, and the two must never be collapsed.
   */
  amountLog?: Record<string, number>;
  /**
   * How much the habit matters, 1-5, like a subject's coefficient in a school
   * average. Absent means 2. See lib/habit-score.ts.
   */
  coef?: number;
  /** The day it was added, so the days before it are not scored as misses. */
  since?: string;
  /** Tick it automatically when today's data says it is done. lib/habit-auto.ts. */
  auto?: HabitAuto;
  /** Free-text notes on the habit, newest first. */
  notes?: HabitNote[];
  /**
   * Days answered from memory by "close yesterday", done or not. A day in here
   * without a tick was missed; a day in neither is one nobody answered for.
   */
  recalled?: Record<string, true>;
  /** The small version that still counts: "Just 5 minutes". */
  mini?: string;
  /** Stretches it was put down for: `from` is the first day off, `to` the day it came back. */
  rests?: { from: string; to?: string }[];
  /** Earlier weekly goals, each in force on the days before `until`. See goalOn(). */
  goalLog?: { until: string; goal: number }[];
  /** When its size last changed, so the new size gets a fair two weeks. */
  resizedAt?: string;
}

export interface HabitNote {
  id: string;
  date: string;
  text: string;
}

export type HabitAuto =
  | { kind: "workout" }
  | { kind: "protein" }
  | { kind: "water" }
  | { kind: "calories"; within: number }
  | { kind: "creatine" }
  | { kind: "sleep"; hours: number }
  | { kind: "bedtime"; before: string }
  | { kind: "steps"; min: number }
  | { kind: "activeKcal"; min: number }
  | { kind: "reading"; minutes: number }
  | { kind: "mind"; mindKind: "book" | "research" | "language" | "idea" }
  | { kind: "screen"; under: number }
  | { kind: "underBudget" }
  | { kind: "mindful"; minutes: number }
  | { kind: "focus"; minutes: number }

export type { ScreenApp, ScreenTimeDay } from "./screen-time";
export type { RampAdvance, RampUnit } from "./habit-ramp";

export interface Settings {
  /**
   * How the book reader looks, and what a tap on the page does.
   *
   * In settings rather than a store of its own because it is a preference
   * like the unit system: set once, applies to every book, and belongs in the
   * backup so a new phone opens a book the way the old one did. Cleaned by
   * lib/reader-prefs.ts on the way in — it comes back from a file.
   */
  reader?: ReaderPrefs;
  /**
   * The language a highlighted word is translated INTO.
   *
   * A setting rather than a question asked each time: you are reading one
   * book in one language and you want it in yours, and being asked on every
   * word is how a feature stops being used. See lib/translate.ts.
   */
  translateTo?: string;
  /**
   * Daily nutrition targets the user has set themselves.
   *
   * Partial and optional: only the fields actually overridden are stored, so
   * anything left alone keeps following the defaults (and protein keeps
   * following bodyweight when autoProteinTarget is on) instead of being frozen
   * at whatever the default happened to be on the day it was first edited.
   */
  customGoals?: Partial<Goals>;
  /** Each home ring's minimum as a share of its target (0.5-1). The ring
   *  closes and glows on the minimum; see lib/rings.ts. */
  ringMins?: import("./rings.ts").RingMins;
  /**
   * Floors, below the targets: the least of a nutrient that still counts as a
   * day that went right. Drawn as a second line on the Fuel charts. Only the
   * ones set are stored; none are set by default.
   */
  nutrientMins?: Partial<Record<"cals" | "protein" | "carbs" | "fat" | "fiber" | "water", number>>;
  unit: Unit;
  /** What money is counted in. Defaults to the dinar; free text, not a list. */
  currency?: string;
  /** Monthly spending budget. Unset means the Money tab reports without judging. */
  monthlyBudget?: number;
  /**
   * A real balance, checked against a bank or a wallet, and the day it was
   * checked. Everything logged from that day forward is added or subtracted
   * on top of it — "how much do I actually have" is the thing the ledger
   * could not answer on its own, because a month's net is a flow, not a
   * balance, and most days nobody has logged literally every dollar that
   * ever passed through their hands. Re-checking it later moves the anchor
   * forward, so a correction never double-counts what already happened.
   */
  moneyBalance?: number;
  moneyBalanceDate?: string;
  /** Spending categories. Unset means the shipped defaults. */
  spendCategories?: string[];
  /** Money accounts; unset means one Main account built from moneyBalance. */
  moneyAccounts?: MoneyAccount[];
  /** Categories with their icons and colours; unset means the defaults. */
  moneyCategories?: MoneyCategory[];
  /** Monthly budget per spending category, in the base currency. */
  categoryBudgets?: Record<string, number>;
  /** How many dinars one euro and one dollar are worth, for totals. */
  moneyRates?: Partial<Record<"EUR" | "USD", number>>;
  /** The Money tab's own colours. */
  moneyColors?: Partial<Record<"card" | "income" | "expense", string>>;
  savingsGoals?: SavingsGoal[];
  /** Amounts hidden behind the eye on the Money dashboard. */
  moneyHidden?: boolean;
  /** Two-way Apple Health sync, switched on by connecting. */
  healthSync?: boolean;
  /** "Going to sleep" was tapped at this moment (ms) and "I'm up" not yet. */
  sleepStart?: number;
  /** Minutes in the Deep Work focus, per day (from the Focus filter). */
  focusByDay?: Record<string, number>;
  /** When the Deep Work focus turned on, while it is on (ms). */
  focusActiveSince?: number;
  /** Charts page: days shown, and which series. */
  chartRange?: number;
  chartSeries?: string[];
  /**
   * What was last sent to (or taken from) Health, per item —
   * "workout:2026-10-02" → a signature of the session. A change in the
   * signature is what triggers a re-send; a match means it is already there.
   */
  healthSynced?: Record<string, string>;
  /**
   * The trading account balance, in dollars.
   *
   * Typed in rather than derived from the trade log: the broker account is a
   * separate pot from the spending ledger, deposits and withdrawals happen
   * outside this app, and every risk rule is a percentage OF THIS NUMBER. A
   * figure this app inferred would be wrong the first time money moved, and
   * wrong in the direction of allowing bigger positions.
   */
  tradingEquity?: number;
  /**
   * Dollars per point at 1.00 lot, where your broker differs from the table.
   *
   * Forex and the metals are contract arithmetic and need no correcting. The
   * indices and crypto are a CFD convention that brokers vary, and a risk
   * figure you cannot check against your own account is one you should not
   * trust — so the value is shown on the card and can be replaced. Keyed by
   * instrument id; only entries that differ from the shipped figure are kept.
   */
  pointValues?: Record<string, number>;
  /**
   * Which way you are eating. Decides whether hunger costs points: on a cut it
   * is the deficit working, on a bulk it means the surplus did not happen.
   */
  phase?: "bulk" | "cut" | "maintain";
  /**
   * What the training is for. Bends the weekly volume landmarks — see
   * lib/goal-mode.ts. Deliberately does NOT move the mesocycle clock: deload
   * weeks are a property of the calendar, and shifting them when the goal
   * changes would relabel every week already trained.
   */
  trainingGoal?: TrainingGoal;
  /**
   * Whether a session's cost is added to that day's calorie target.
   *
   * On by default, because it is what the app already did. Worth turning off
   * if the target was set from a maintenance figure that already assumed you
   * train — otherwise the training is counted twice. Only the NET cost is ever
   * added; see lib/training-burn.ts.
   */
  eatBackTraining?: boolean;
  /** Minutes of reading a day. Unset follows the default. */
  readingGoalMin?: number;
  /** Books a year, for the grid on the reading dial. */
  booksPerYear?: number;
  /** When you eat, and what share of the day each meal carries. Unset follows the default. */
  mealTimes?: { label: string; time: string; share: number }[];
  /** Notifications at each meal time with how much to eat. */
  mealReminders?: boolean;
  /** When meal verdicts started (epoch ms). Meals whose window opened before it are never judged. */
  mealVerdictsSince?: number;
  /** The desktop workstation layout on this device. Unset: on at a desk. */
  workstation?: boolean;
  /** Hourly rate per client for the work log, by client name. */
  clientRates?: Record<string, number>;
  /** When you train; read by Train, the Time tab and Fuel. See lib/workout-time.ts. */
  workoutTime?: { time: string; mins: number; days?: Partial<Record<number, string>>; dates?: Record<string, string> };
  barWeight: number;
  restDefault: number;
  autoRest: boolean;
  /**
   * Ask "How was it?" by itself when an exercise's last working set is ticked.
   * Default OFF: popping up mid-workout was in the way; the sheet opens from
   * the exercise card's "How was it?" row whenever you want it.
   */
  askWrap?: boolean;
  /** The day a habit resize was last answered; one offer a week at most. */
  habitOfferAt?: string;
  /** The Sunday whose proof card was put away. */
  proofSeen?: string;
  sound: boolean;
  confetti: boolean;
  theme: ThemePref;
  accent: string;
  /** Colours picked by hand anywhere in the app, newest first. */
  colorRecent?: string[];
  /** Colours starred to keep. */
  colorFavorites?: string[];
  /** Display size, 0.8–1.3: everything sized in rem scales with it. */
  uiScale?: number;
  /** Bottom bar glass: 0 solid, 0.5 standard, 1 clearest. */
  dockTransparency?: number;
  /** Bottom bar size, 0.8–1.25. */
  dockScale?: number;
  sessionsPerWeek: number;
  autoProteinTarget: boolean;
  proteinPerKg: number;
  creatineStashGrams: number;
  scheduleOverrides: Record<string, string>;
  customRoutines: Record<string, { name: string }[]>;
  customRoutinesRemoved: string[];
  /**
   * The cutoff of the one-time nutrition purge that has already run.
   *
   * Stored rather than run on every boot: the purge deletes days, so it must
   * happen exactly once. Holding the date it ran with also means raising the
   * cutoff later re-runs it, and lowering it never resurrects anything —
   * deleted is deleted.
   */
  nutritionPurgedBefore?: string;
  /** 1 once the exercise clean-up (lib/exercise-variants.ts) has run. Synced, so it runs on one device only. */
  exerciseMerge?: number;
}

export interface LiveSession {
  /** When the session object was created — not what the timer measures. */
  startTime: number;
  /**
   * The calendar day this sheet belongs to.
   *
   * `live` is persisted, so without this a session finished yesterday came
   * back this morning as today's screen — the summary of yesterday's workout,
   * with no way to start today's beyond adding an exercise by hand. Compared
   * against today on every boot; a mismatch means the sheet is stale and is
   * replaced. Optional only because installs from before this existed have
   * none, and an absent value is treated as "unknown, so refresh it".
   */
  date?: string;
  /**
   * When the first set was actually completed. The workout clock runs from
   * here, so time spent with the tab open before training does not count and
   * a session left open overnight cannot report a 14-hour workout.
   * Null until something is logged.
   */
  firstSetAt: number | null;
  /**
   * When a set was last ticked. A session saved on a later day than it was
   * trained ends here, not at the moment Save was tapped (which would make a
   * workout left open overnight read as a 14-hour one).
   */
  lastSetAt?: number | null;
  /**
   * Set only when logging a day retroactively.
   *
   * The clock cannot decide the date for a session being backfilled: work
   * "started" whenever the user opened the form, which is today, not the day
   * being logged. When present this wins over the clock.
   */
  forDate?: string;
  split: string;
  exercises: SessionExercise[];
  /**
   * The exercises exactly as the app loaded them from the programme. A sheet
   * that still matches it is the app's to rebuild; one that does not has the
   * user's work in it. See lib/live-guard.ts.
   */
  pristine?: string;
  undoStack: string[];
  redoStack: string[];
  finished: HistorySession | null;
  restEndsAt: number | null;
  restTotal: number;
  readinessDismissed: boolean;
}

export interface ExerciseDef {
  name: string;
  muscle: string;
  subTarget: string;
  targetKeys: string[];
  position: string;
  risk: string;
  tier: string;
  isAxial: boolean;
  isBW: boolean;
  /** Photo blob key in the exercise-photos IndexedDB store, when the user set one. */
  photoId?: string;
  /** Remote image (Muscle & Strength CDN) shown until the user sets their own photo. */
  img?: string;
  /** The ways it can be done, offered in the dropdown on the training card. */
  variants?: string[];
}

/**
 * Money and mind, logged the same way training is: one dated entry at a time.
 *
 * Both live in the main store rather than in their own localStorage key, which
 * is what the side-stores work established as the rule — anything with its own
 * key has to be remembered separately at backup time, and four things had
 * already been forgotten that way.
 */
export interface LedgerEntry {
  id: string;
  /** Local date key, the same shape every other log uses. */
  date: string;
  /** Negative amounts are not allowed; the kind carries the direction. */
  /**
   * "save" is money put towards a savings goal: it leaves the account like a
   * spend but is not spending, so budgets and the spending charts skip it.
   */
  kind: "spend" | "income" | "save";
  amount: number;
  category: string;
  note?: string;
  /** Which account it moved in; none means the Main account (older entries). */
  accountId?: string;
  /** What it was paid in; none means the base currency. */
  currency?: MoneyCurrency;
  /** The savings goal a "save" entry went to. */
  goalId?: string;
  /** A receipt photo is stored for this entry (habit-photos store, key receipt:<id>). */
  photo?: boolean;
  /** The project (and so the client) this money belongs to — revenue or cost. */
  projectId?: string;
}

export type MoneyCurrency = "DZD" | "EUR" | "USD";

export interface MoneyAccount {
  id: string;
  name: string;
  kind: "cash" | "bank" | "card" | "savings";
  currency: MoneyCurrency;
  /** What it held on `openingDate`; entries from that day on move it. */
  opening: number;
  openingDate: string;
  color: string;
}

export interface MoneyCategory {
  name: string;
  /** A lucide icon name from lib/money-ui.ts. */
  icon: string;
  color: string;
  kind: "spend" | "income";
}

export interface SavingsGoal {
  id: string;
  name: string;
  icon: string;
  color: string;
  /** In the base currency. */
  target: number;
  createdAt: number;
  /** The counted goal it shows as in Projects › Goals. */
  lifeGoalId?: string;
}

export interface TodoItem {
  id: string;
  text: string;
  done: boolean;
  /**
   * The day it was added — or last moved, see `scope` below.
   *
   * Kept as one meaning for both lists on purpose: a "day" item is active
   * while this IS today, a "week" item is active while this falls inside the
   * current Monday-to-Sunday week. See lib/todos.ts for the arithmetic.
   */
  date: string;
  /**
   * When it has to be done by, as a local date key. Optional, and stays that
   * way: most things on a list have no deadline, and a field that demands one
   * turns "buy milk" into an appointment.
   */
  due?: string;
  /**
   * Which list this lives on. Undefined reads as `"day"` — every to-do made
   * before the weekly list existed was a single flat list tied to the day it
   * was added, which is exactly what `"day"` means now.
   */
  scope?: "day" | "week";
  /** High or low (set on the Margin tablet); absent is normal. Lists sort high first. */
  priority?: "high" | "low";
  /**
   * Swept out of the active list by hand, before its day or week was up.
   *
   * Not a delete. The item still belongs to the day (or week) in `date` for
   * history's sake — this only hides it from the list you are working from,
   * which is what "Clear done" does instead of throwing the row away.
   */
  cleared?: boolean;
  /**
   * A place on the timeline: the day, and when in it, as minutes from
   * midnight. Unset means "some time" — most of a list is not an
   * appointment, and only what you drag into the day gets a time.
   */
  slot?: TodoSlot;
}

export interface TodoSlot {
  date: string;
  /** Minutes from midnight. */
  start: number;
  /** Minutes long. */
  mins: number;
}

export interface MindEntry {
  id: string;
  date: string;
  /**
   * "article" is the old name for "research" and still reads, because entries
   * logged under it are already in people's diaries. Nothing writes it.
   */
  kind: "book" | "research" | "language" | "idea" | "article";
  title: string;
  /** Minutes spent, pages read, words learned — whatever the kind counts. */
  count?: number;
  /**
   * What you took from it.
   *
   * Required in the UI for an article on purpose: one you cannot summarise in
   * a line is one you skimmed, and logging it as "read" is lying to yourself.
   */
  takeaway?: string;
  /**
   * Books: what a shelf needs.
   *
   * `pages` is the MEDIAN across editions rather than one edition's count —
   * editions of the same book differ by hundreds of pages, and a progress bar
   * measured against the wrong one is worse than no progress bar.
   */
  author?: string;
  pages?: number;
  page?: number;
  /** Open Library work key, so the same book can be looked up again. */
  sourceKey?: string;
  /**
   * Where the artwork came from, kept as a FALLBACK rather than the source.
   *
   * The cover itself is stored as bytes in the photo database. This is only
   * used when that download did not happen — an <img> can render cross-origin
   * art that a fetch may not be allowed to read, so the shelf can still show a
   * cover the app was never permitted to save.
   */
  coverUrl?: string;
  /** Set once the last page is turned, so a shelf can be read from a log. */
  finished?: string;
  /**
   * Books you imported as a file: the format, and what the file was called.
   *
   * The bytes live in the blob database under this entry's id — see
   * lib/book-files.ts for why they are there and not in the backup. Only the
   * KIND is on the entry, so the shelf can offer to open a book without an
   * async lookup per cover.
   */
  fileKind?: "pdf" | "epub";
  fileName?: string;
  /**
   * Exactly where you stopped, as a place in the TEXT.
   *
   * `page` holds the chapter; this holds how many characters into it the top
   * of the page was. A page NUMBER would have been simpler and wrong: it is
   * not a fact about the book, it is a fact about the book at one font size
   * on one screen, so coming back after changing the type would put you a
   * page or two off — small enough to be maddening rather than obviously
   * broken. An offset in characters is the same sentence whatever it is set
   * in. See lib/anchor.ts.
   */
  readOffset?: number;
  /** Which line was lit, for anyone reading line by line. */
  readLine?: number;
  /**
   * What you highlighted in this book, in pastel.
   *
   * Spans of CHARACTERS rather than rectangles — see lib/marks.ts for why
   * that is the only shape of highlight that survives changing the type size.
   * They ride the entry, so they are in the backup and cannot drift away from
   * the book they belong to, and a book removed from the shelf takes its
   * highlights with it rather than leaving them orphaned in a side store.
   */
  marks?: BookMark[];
  /**
   * Words: how it sounds, and a sentence using it.
   *
   * The definition itself goes in `takeaway`, which means vocabulary joins the
   * spaced-repetition queue for free — and drilling a word at two days, a week
   * and a month is exactly what you would build for it anyway.
   */
  phonetic?: string;
  example?: string;
  /** Where a fetched definition came from. A definition is never anonymous. */
  source?: string;
  /**
   * Starred, by you, because it mattered more than the rest.
   *
   * Separate from the review queue on purpose: the queue decides what you
   * SHOULD see next, and this is what you want to find again. A word can be
   * well-learned and still be the one you love.
   */
  favourite?: boolean;
  /**
   * What it means in another language, and which one.
   *
   * Kept beside the definition rather than replacing it: a word has a meaning
   * and it has a translation, and they are not the same fact. Fetched once and
   * stored, so the word book reads the same on a plane.
   */
  translation?: string;
  translatedTo?: string;
  /**
   * Dates the takeaway was reviewed, oldest first.
   *
   * Spaced repetition state, kept on the entry rather than in a side store so
   * it rides the existing backup and cannot drift away from what it describes.
   * Absent means never reviewed — see lib/review-queue.ts.
   */
  reviews?: string[];
}
