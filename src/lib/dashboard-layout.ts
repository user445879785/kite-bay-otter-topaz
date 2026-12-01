/**
 * Which widgets are on a page, in what order, and how wide.
 *
 * The page was a fixed stack, which is fine until the thing you check first is
 * the thing you have to scroll past four cards to reach. So the order and the
 * widths are the user's, and this is the arithmetic behind that.
 *
 * The grid is two columns, because a phone is not wide enough for three and one
 * is just the stack again. A widget is therefore either HALF the row or the
 * WHOLE of it, and nothing in between — a third of a phone screen cannot hold a
 * number and its label.
 *
 * Two rules exist to stop a saved layout rotting:
 *
 * **A stored layout is reconciled against the registry, never trusted whole.**
 * A widget added in a later version has to appear for someone who saved a
 * layout before it existed, and one that has been removed must not leave a hole
 * behind. So the registry is the source of truth for WHICH widgets exist and
 * the stored layout only says where they go.
 *
 * **Hiding is not deleting.** A hidden widget keeps its place in the order, so
 * bringing it back puts it where it was rather than at the bottom.
 */

/**
 * The six sizes, named after the shape they are.
 *
 * The ids ARE the grid shape — "2x4" is two rows tall and four columns wide —
 * because that is how everyone already describes a widget, and a translation
 * layer between "medium" and what it actually draws is one more thing that can
 * disagree with itself. Four columns on a phone is what makes the narrow
 * sizes possible: on a two-column grid there is no such thing as a quarter.
 *
 * Height is a CEILING for the narrow sizes and a FLOOR for the full-width
 * ones, which is the one place this departs from the home screen. A 1x1 tile
 * is a glance and gets a hard box; a 3x4 panel may be the Routines editor, and
 * capping that would put its buttons somewhere you cannot reach them. So a
 * wide card can grow past its size, and a narrow one is clipped behind a fade.
 */
import { cleanStyle, type WidgetStyle } from "./widget-style.ts";

export type WidgetSize = "1x1" | "1x2" | "2x2" | "1x4" | "2x4" | "3x4" | "4x4";

export interface SizeSpec {
  id: WidgetSize;
  /** Columns out of four. */
  w: 1 | 2 | 4;
  /** Height units. One unit is about one column wide, so 1x1 is a square. */
  h: 1 | 2 | 3 | 4;
}

/** Smallest to largest, which is the order the picker shows them in. */
export const SIZE_SPECS: SizeSpec[] = [
  { id: "1x1", w: 1, h: 1 },
  { id: "1x2", w: 2, h: 1 },
  { id: "2x2", w: 2, h: 2 },
  { id: "1x4", w: 4, h: 1 },
  { id: "2x4", w: 4, h: 2 },
  { id: "3x4", w: 4, h: 3 },
  { id: "4x4", w: 4, h: 4 },
];

/**
 * The six every widget comes in, and the ladder the size button steps along.
 * 4x4 — four rows, full width — is opt-in and outside it: a window you scroll
 * inside, like the Timeline's day, earns it; a card that simply ends leaves
 * most of a 4x4 empty.
 */
export const SIZES: WidgetSize[] = SIZE_SPECS.filter((s) => s.id !== "4x4").map((s) => s.id);
export const STANDARD_SIZES = SIZES;

/** Every size a stored layout may hold. */
export const ALL_SIZES: WidgetSize[] = SIZE_SPECS.map((s) => s.id);

/** A window worth scrolling inside: medium up to the tall 4x4. */
export const WINDOW_SIZES: WidgetSize[] = ["2x4", "3x4", "4x4"];

export function specFor(size: WidgetSize): SizeSpec {
  return SIZE_SPECS.find((s) => s.id === size) ?? SIZE_SPECS[4]!;
}

/** How many of the four columns this size takes. */
export function columnsFor(size: WidgetSize): 1 | 2 | 4 {
  return specFor(size).w;
}

export function rowsFor(size: WidgetSize): 1 | 2 | 3 | 4 {
  return specFor(size).h;
}

/**
 * Room for a second tier of content under the headline.
 *
 * Height rather than width, because height is what the user actually chose
 * when they picked 1x4 over 2x4: "I want this short". A card that answers this
 * draws less and is therefore genuinely shorter, which is what makes the size
 * mean something instead of being a floor the content immediately exceeds.
 */
export function hasDetailRoom(size: WidgetSize): boolean {
  return rowsFor(size) >= 2;
}

/** Room for everything a card could show. Only the tallest size has it. */
export function hasFullRoom(size: WidgetSize): boolean {
  return rowsFor(size) >= 3;
}

/** True when the size is a glance tile, so its height is a hard box. */
export function isTile(size: WidgetSize): boolean {
  return specFor(size).w < 4;
}

export function nextSize(size: WidgetSize): WidgetSize {
  const i = SIZES.indexOf(size);
  return SIZES[(i + 1) % SIZES.length]!;
}

export interface WidgetDef {
  id: string;
  /** What the edit overlay calls it. */
  label: string;
  /**
   * The size it ships at. Every widget can be set to any of the six.
   *
   * Page furniture is simply a widget whose default is ONE row.
   *
   * There used to be a `natural` flag beside this, meaning "keeps its own
   * height, the size decides only its width" — because a tab bar is 48px tall
   * because that is how tall a tab bar is, and stretching one into a 176px
   * cell produced a pill the size of a thumb in a band of empty surface.
   *
   * It was the wrong shape for the problem. Read at every size it made the
   * widget unresizable. Read only at its default it made 1x4 render TALLER
   * than 2x4, because one row carried a floor and the default carried none.
   * A ladder that goes up and then down is not a ladder.
   *
   * So there is one rule and no exceptions: height comes from ROWS. One row
   * is "as tall as it needs to be"; two and three carry a floor. A tab bar
   * ships at 1x4 and is 48px, a card ships at 2x4 and fills its cell, and
   * either can be set to anything — with the result the picker's shape shows.
   */
  size: WidgetSize;
  /**
   * The sizes it can be set to; absent means all six.
   *
   * Like the home screen, not every widget comes in every size. A tab bar in a
   * 90px square, or a live set-by-set exercise card shrunk to one number, is
   * not a smaller version of the thing — it is the thing broken. Those offer
   * only the sizes where they still work; everything else takes all six and
   * says less as it gets smaller (see components/Glance.tsx).
   */
  sizes?: WidgetSize[];
  /** More words the widget store finds it by ("sleep" for the Body panel). */
  keywords?: string;
}

/** Page furniture: bars and buttons that are as tall as they need to be, one row, full width. */
export const FURNITURE: WidgetSize[] = ["1x4"];

/**
 * Short cards — a setting, a one-line form, a paragraph — have nothing more
 * to say at the largest size, so 3x4 was a small card in a big empty box.
 * They stop at 2x4.
 */
export const UP_TO_MEDIUM: WidgetSize[] = ["1x1", "1x2", "2x2", "1x4", "2x4"];

export interface WidgetPlacement {
  id: string;
  size: WidgetSize;
  hidden: boolean;
  /** Colours, text and parts set by hand, per size (lib/widget-style.ts). */
  style?: Partial<Record<WidgetSize, WidgetStyle>>;
}

/**
 * A stored value read back as a size, whatever shape it was written in.
 *
 * Three generations of this field are in people's storage now: a column count
 * from the two-column grid, the small/medium/large names, and the grid shapes.
 * All three load. Dropping any of them would reset the page of everyone who
 * had ever arranged one, which is a worse outcome than carrying two lines of
 * translation forever.
 */
const LEGACY: Record<string, WidgetSize> = {
  small: "2x2",
  medium: "2x4",
  large: "3x4",
};

export function asSize(value: unknown): WidgetSize | null {
  if (typeof value === "string") {
    if ((ALL_SIZES as string[]).includes(value)) return value as WidgetSize;
    return LEGACY[value] ?? null;
  }
  if (value === 1) return "2x2";
  if (value === 2) return "2x4";
  return null;
}

/**
 * Every widget the Home page can show, in the order a fresh install gets.
 *
 * The six tiles are separate widgets rather than one block: "put protein at the
 * top and move carbs off the page" is the entire reason someone opens an edit
 * mode, and a single grid could not answer it.
 */
export const DASHBOARD_WIDGETS: WidgetDef[] = [
  // A strip, not a panel: on a good day the brief is one sentence, and a
  // two-row default left a card mostly empty on the page everyone sees first.
  // Full-width heights are floors, so it still grows when it has three things
  // to say.
  { id: "brief", label: "Coach brief", size: "1x4" },
  { id: "rings", label: "Activity rings", size: "2x4" },
  // Steps, active energy, sleep and resting heart rate from Apple Health.
  { id: "health", label: "Apple Health", size: "2x4", keywords: "steps sleep heart rate fitness" },
  { id: "score", label: "Today's score", size: "2x4" },
  // What cost the last seven days most — the weekly review.
  { id: "week", label: "The week", size: "2x4", keywords: "weekly review pulled down" },
  { id: "cals", label: "Calories", size: "2x2" },
  { id: "protein", label: "Protein", size: "2x2" },
  { id: "carbs", label: "Carbs", size: "2x2" },
  { id: "fat", label: "Fat", size: "2x2" },
  { id: "water", label: "Water", size: "2x2" },
  { id: "session", label: "Session", size: "2x2" },
  // Read-only on this page — see components/HabitRings.tsx for why ticking
  // lives on one screen only.
  { id: "habits", label: "Habits", size: "2x4" },
  { id: "todos", label: "To-do", size: "2x4" },
  // Next steps, not progress bars. Sits beside the to-do list because the two
  // answer the same question at different scales — what could I pick up now.
  { id: "projects", label: "Projects", size: "2x4" },
  { id: "gap", label: "Log the gap", size: "2x4", keywords: "sleep water food habits session quick" },
  { id: "correlate", label: "Across everything", size: "2x4" },
];

/**
 * Every arrangeable page, and what is on it.
 *
 * Every tab is here now, Setup included. The earlier judgement — that a form
 * is a sequence of steps rather than a collection of cards, so reordering it
 * is not a feature — was wrong about this app. Setup is not one form; it is
 * fourteen unrelated panels that happen to share a screen, and which of them
 * you touch weekly against never is personal. The same goes for Fuel and
 * Train: the diary and the session are ordered, but the cards AROUND them are
 * not, and "the one card I check every day is the one I scroll past four
 * others to reach" is the entire reason this mode exists.
 *
 * What stays out is anything inside a step: the set rows of a live session,
 * the fields of one card. Those have an order that means something.
 */
export const WIDGETS_BY_TAB: Record<string, WidgetDef[]> = {
  dashboard: DASHBOARD_WIDGETS,
  // Mind is four pages behind one tab, so each keeps its own arrangement.
  // "mind-book" rather than "mind" because a layout is a layout OF A PAGE, and
  // Reading and Language are not the same page with different cards on it.
  // The word book lives HERE, not on Language, because that is where words
  // come from. Highlighting a word while reading files it instantly, and
  // having to leave the book and change tab to see what you had collected
  // made the two halves of one habit feel like two features. Language keeps
  // the drills and the languages themselves.
  "mind-book": [
    { id: "goal", label: "Reading goal", size: "2x4" },
    { id: "plan", label: "Reading plan", size: "3x4" },
    { id: "shelf", label: "Reading shelf", size: "2x4" },
    { id: "review", label: "Words to review", size: "2x4" },
    { id: "words", label: "Your own words", size: "2x4" },
    { id: "highlights", label: "Highlights", size: "2x4" },
    { id: "week", label: "This week", size: "2x4" },
    { id: "log", label: "Log a book", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "recent", label: "Recent books", size: "2x4" },
  ],
  "mind-language": [
    { id: "languages", label: "Languages and drills", size: "2x4" },
    { id: "week", label: "This week", size: "2x4" },
    { id: "log", label: "Log a drill", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "recent", label: "Recent drills", size: "2x4" },
  ],
  "mind-idea": [
    { id: "week", label: "This week", size: "2x4" },
    { id: "log", label: "Log an idea", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "recent", label: "Recent ideas", size: "2x4" },
  ],
  "mind-research": [
    { id: "week", label: "This week", size: "2x4" },
    { id: "log", label: "Log research", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "recent", label: "Recent research", size: "2x4" },
  ],
  projects: [
    { id: "header", label: "On the go", size: "2x4" },
    { id: "new", label: "Start something", size: "2x4", sizes: UP_TO_MEDIUM },
    // A bar, not a card: one row, the same as Habits' Today/Matrix/Year.
    { id: "filter", label: "Active / Paused / Done", size: "1x4", sizes: FURNITURE },
    { id: "list", label: "The projects", size: "2x4" },
  ],
  // The Goals page behind the same tab: the three horizons, and the tally.
  "projects-goals": [
    { id: "header", label: "Goals at a glance", size: "2x4" },
    { id: "week", label: "This week", size: "2x4" },
    { id: "month", label: "This month", size: "2x4" },
    { id: "year", label: "This year", size: "2x4" },
  ],
  // Money is six pages behind one tab, laid out like a money app: accounts,
  // every transaction, budgets, where it went, savings goals, and trading.
  "money-dash": [
    { id: "accounts", label: "Accounts", size: "2x4" },
    { id: "actions", label: "Add / Budgets / Insights", size: "1x4", sizes: FURNITURE },
    { id: "budget", label: "This month's budget", size: "2x4" },
    { id: "recent", label: "Recent transactions", size: "2x4" },
  ],
  "money-tx": [
    { id: "filters", label: "Filters", size: "1x4", sizes: FURNITURE },
    { id: "list", label: "Transactions", size: "2x4" },
  ],
  "money-budgets": [
    { id: "total", label: "Monthly budget", size: "2x4" },
    { id: "categories", label: "By category", size: "2x4" },
  ],
  "money-insights": [
    { id: "month", label: "The month", size: "1x4", sizes: FURNITURE },
    { id: "donut", label: "Where it went", size: "2x4" },
    { id: "daily", label: "Day by day", size: "2x4" },
  ],
  "money-goals": [
    { id: "goals", label: "Savings goals", size: "2x4" },
  ],
  "money-trade": [
    { id: "account", label: "The account", size: "2x4" },
    { id: "check", label: "Before you click", size: "2x4" },
    { id: "open", label: "The open trade", size: "2x4" },
    { id: "systems", label: "Which system is working", size: "2x4" },
    { id: "stats", label: "The numbers", size: "2x4" },
    { id: "weekly", label: "This week", size: "2x4" },
    { id: "log", label: "The log", size: "2x4" },
    { id: "rules", label: "The rules", size: "2x4" },
  ],
  time: [
    { id: "header", label: "The day", size: "2x4" },
    // The day as a calendar: hours down the side, what is on at each, and a
    // line at now. A window you scroll inside, hence the tall size.
    { id: "timeline", label: "Timeline", size: "4x4", sizes: WINDOW_SIZES },
    { id: "routines", label: "Routines", size: "2x4" },
    // A glance now, not the page's centrepiece: the timeline is where the day
    // is planned, and the ring answers only "does it fit in 24 hours".
    { id: "ring", label: "The ring", size: "2x2" },
    { id: "screen", label: "Screen time", size: "2x4" },
    { id: "blocks", label: "The day, in order", size: "2x4" },
  ],
  habits: [
    { id: "header", label: "Consistency", size: "2x4" },
    { id: "tabs", label: "Today / Matrix / Year", size: "1x4", sizes: FURNITURE },
    { id: "list", label: "The habits", size: "2x4" },
    { id: "new", label: "New habit", size: "2x4", sizes: UP_TO_MEDIUM },
  ],
  // Fuel is four pages behind one tab. The old single page held thirteen cards
  // and you scrolled past the ones you were not using to reach the ones you
  // were — logging a meal and reviewing the week are different jobs done at
  // different times of day, and stacking them made both worse.
  "nutrition-dash": [
    { id: "target", label: "Today's totals", size: "2x4" },
    { id: "pace", label: "Meal timeline", size: "2x4" },
    { id: "suggest", label: "Suggest from pantry", size: "2x4" },
    { id: "plan", label: "Plan ahead", size: "2x4" },
    { id: "actions", label: "Scan / Search / Burn", size: "1x4", sizes: FURNITURE },
    // On the page you open, not only in the log: water is logged a glass at a
    // time all day, and hiding the buttons a tab away lost it.
    { id: "water", label: "Water", size: "2x4" },
    { id: "plate", label: "Plate photo", size: "2x4" },
    { id: "hunger", label: "Hunger", size: "2x4" },
    { id: "add", label: "Add food", size: "2x4" },
    { id: "meal", label: "Meal builder", size: "2x4" },
    { id: "programs", label: "Day programmes", size: "2x4" },
    { id: "preworkout", label: "Pre-workout", size: "2x4" },
    // The shopping list and the cupboard came over from Money: they are the
    // food loop's stock, and stock is a Fuel question before a money one.
    { id: "grocery", label: "Shopping list", size: "2x4" },
    { id: "pantry", label: "In the cupboard", size: "2x4" },
  ],
  "nutrition-week": [
    { id: "weekly", label: "The last seven days", size: "2x4" },
    { id: "graphs", label: "Charts", size: "2x4" },
  ],
  "nutrition-log": [
    { id: "diary", label: "Meal by meal", size: "2x4" },
    { id: "water", label: "Water", size: "2x4" },
    { id: "minerals", label: "Micronutrients", size: "2x4" },
  ],
  "nutrition-weight": [
    { id: "weight", label: "Weight", size: "2x4" },
  ],
  workout: [
    { id: "header", label: "Session header", size: "2x4" },
    { id: "time", label: "Workout time", size: "2x4" },
    { id: "strength", label: "Strength by movement", size: "2x4" },
    { id: "date", label: "The date", size: "1x4", sizes: FURNITURE },
    { id: "quick", label: "Undo / Save", size: "1x4", sizes: FURNITURE },
    { id: "smart", label: "Smart training", size: "2x4" },
    { id: "session", label: "Rest timer", size: "2x4" },
    { id: "chips", label: "Add exercise", size: "1x4", sizes: FURNITURE },
  ],
  looks: [
    { id: "latest", label: "Latest front", size: "2x4" },
    { id: "scan", label: "Scan button", size: "1x4", sizes: FURNITURE },
    { id: "truedepth", label: "3D scan", size: "2x4" },
    { id: "lidar-body", label: "Body scan", size: "2x4" },
    { id: "reanalyse", label: "Scans to re-measure", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "gallery", label: "Captures", size: "2x4" },
    { id: "guide", label: "What it measures", size: "2x4" },
    { id: "note", label: "What the mesh is", size: "1x4", sizes: UP_TO_MEDIUM },
  ],
  // Stats is eight pages behind one tab, like Mind. Only the two that are
  // genuinely card stacks get a layout; the rest delegate to whole other
  // views, which bring their own.
  "insights-overview": [
    { id: "brief", label: "Coach brief", size: "2x4" },
    { id: "meso", label: "Block review", size: "2x4" },
    { id: "consistency", label: "Training consistency", size: "2x4" },
    { id: "volume", label: "Weekly volume", size: "2x4" },
    { id: "axial", label: "Axial load", size: "2x4" },
    { id: "ratings", label: "Exercise ratings", size: "2x4" },
  ],
  "insights-strength": [
    { id: "estimates", label: "Strength estimates", size: "2x4" },
    { id: "prs", label: "Recent PRs", size: "2x4" },
  ],
  "insights-heatmap": [
    { id: "intro", label: "What the map shows", size: "2x4" },
    { id: "range", label: "Front / back", size: "1x4", sizes: FURNITURE },
    { id: "grid", label: "The map", size: "2x4" },
  ],
  body: [
    { id: "tabs", label: "Sleep / Measure / Supplements", size: "1x4", sizes: FURNITURE },
    { id: "panel", label: "Sleep", size: "2x4", keywords: "night bed rest debt tape measure supplements creatine body" },
  ],
  estimates: [
    { id: "weight", label: "Bodyweight", size: "2x4" },
    { id: "composition", label: "Muscle vs fat", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "measures", label: "Measurements", size: "2x4" },
    { id: "strength", label: "Strength", size: "2x4" },
    { id: "note", label: "How these are made", size: "1x4", sizes: UP_TO_MEDIUM },
  ],
  settings: [
    { id: "phase", label: "Phase", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "goal", label: "Training goal", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "appearance", label: "Appearance", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "money", label: "Money", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "health", label: "Apple Health", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "automations", label: "Automations", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "training", label: "Training", size: "2x4" },
    { id: "nutrition", label: "Nutrition", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "routines", label: "Routines", size: "2x4" },
    { id: "report", label: "Report", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "data", label: "Backup and restore", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "sync", label: "Device sync", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "notes", label: "Notes vault", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "vault", label: "Vault sync", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "csv", label: "Export as CSV", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "foods", label: "Import foods", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "programme", label: "Training programme", size: "2x4" },
    { id: "targets", label: "Daily nutrition targets", size: "2x4" },
    { id: "habit-history", label: "Habit history", size: "2x4", sizes: UP_TO_MEDIUM },
    { id: "about", label: "About", size: "2x4", sizes: UP_TO_MEDIUM },
  ],
};

/**
 * A gap you put there on purpose.
 *
 * Every other widget in a layout comes from the registry, so the registry can
 * decide how many of each there are: exactly one. A spacer is the opposite —
 * it has no content, its whole job is to be somewhere, and wanting three of
 * them on one page is the normal case rather than the strange one. So it is
 * not registered at all. It is minted on demand with a serial number and
 * carried in the stored layout like anything else.
 *
 * The prefix is what tells reconcile to keep an id it has never heard of,
 * which is the one rule the rest of this file would otherwise enforce against
 * it. `:` because no registry id contains one.
 */
export const SPACER_PREFIX = "spacer:";

export function isSpacer(id: string): boolean {
  return id.startsWith(SPACER_PREFIX);
}

/**
 * The next free spacer id for a layout.
 *
 * Serial rather than random: two spacers on a page are "spacer:1" and
 * "spacer:2", which is legible in an exported backup and stable across a
 * reload. Reusing a freed number is fine — nothing outside the layout refers
 * to a spacer, so there is no dangling anything to point at.
 */
export function nextSpacerId(layout: WidgetPlacement[]): string {
  const used = new Set(layout.filter((p) => isSpacer(p.id)).map((p) => p.id));
  for (let n = 1; ; n++) {
    const id = `${SPACER_PREFIX}${n}`;
    if (!used.has(id)) return id;
  }
}

/**
 * A widget the page made up as it went along.
 *
 * Most widgets are in the registry, because most pages have a fixed set of
 * cards. Train does not: its cards below the timer are the exercises in
 * today's session, and there is no registry entry for "Incline Dumbbell
 * Press" because there is no such thing as a page that always has one.
 *
 * So a keyed child the registry has never heard of is a widget anyway, taken
 * on trust from the view that rendered it and carried in the layout beside
 * the rest. It is resized, reordered and hidden exactly like a registered one
 * — the arranging does not care where the id came from.
 */
/**
 * What an invented widget ships at: full width, its own height.
 *
 * An exercise card is as tall as the number of sets in it, and no floor the
 * grid could pick would be right for both a two-set accessory and a five-set
 * compound.
 */
export const DYNAMIC_SIZE: WidgetSize = "1x4";

/** Filed in the registry under a sibling page of the same tab ("nutrition-log" for "nutrition-dash"). */
function registeredElsewhere(tab: string, id: string): boolean {
  const root = tab.split("-")[0]!;
  return Object.entries(WIDGETS_BY_TAB).some(
    ([t, list]) => t !== tab && (t === root || t.startsWith(`${root}-`)) && list.some((w) => w.id === id),
  );
}

export function isDynamic(tab: string, id: string): boolean {
  return !isSpacer(id) && !isBorrowed(id) && widgetDef(tab, id) === undefined;
}

/** The default gap: one row tall, the full width of the page. */
export const SPACER_SIZE: WidgetSize = "1x4";

/** Put a new gap at the end, for the user to drag where they want it. */
export function addSpacer(layout: WidgetPlacement[]): WidgetPlacement[] {
  return [...layout, { id: nextSpacerId(layout), size: SPACER_SIZE, hidden: false }];
}

/**
 * A widget brought in from another page: "from:nutrition-dash/water".
 *
 * Any widget can be put on any page from the widget store. It is not copied:
 * the page it comes from draws it (see components/WidgetGrid.tsx), so it is
 * the same live card in two places. Like a spacer it is not in this page's
 * registry, and the prefix is what tells reconcile to keep it.
 */
export const BORROW_PREFIX = "from:";

export function isBorrowed(id: string): boolean {
  return id.startsWith(BORROW_PREFIX);
}

export function borrowedId(tab: string, id: string): string {
  return `${BORROW_PREFIX}${tab}/${id}`;
}

/** Where a brought-in widget lives: its page and its id there. */
export function parseBorrowed(id: string): { tab: string; id: string } | null {
  if (!isBorrowed(id)) return null;
  const rest = id.slice(BORROW_PREFIX.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const tab = rest.slice(0, slash);
  const wid = rest.slice(slash + 1);
  if (!wid || !widgetsFor(tab).some((w) => w.id === wid)) return null;
  return { tab, id: wid };
}

/** Put a widget on the page, at the top where it can be seen and dragged into place. */
export function addWidget(layout: WidgetPlacement[], tab: string, id: string): WidgetPlacement[] {
  const cur = layout.find((p) => p.id === id);
  if (cur) return [{ ...cur, hidden: false }, ...layout.filter((p) => p.id !== id)];
  return [{ id, size: cleanSize(tab, id, undefined), hidden: false }, ...layout];
}

/** One size's style replaced; an empty style is dropped rather than stored. */
export function restyle(
  layout: WidgetPlacement[], id: string, size: WidgetSize, style: WidgetStyle | undefined,
): WidgetPlacement[] {
  return layout.map((p) => {
    if (p.id !== id) return p;
    const next = { ...(p.style ?? {}) };
    const clean = cleanStyle(style);
    if (clean) next[size] = clean;
    else delete next[size];
    const { style: _old, ...rest } = p;
    return Object.keys(next).length ? { ...rest, style: next } : rest;
  });
}

function cleanStyles(raw: unknown): WidgetPlacement["style"] {
  if (!raw || typeof raw !== "object") return undefined;
  const out: Partial<Record<WidgetSize, WidgetStyle>> = {};
  for (const [k, v] of Object.entries(raw)) {
    const size = asSize(k);
    const st = cleanStyle(v);
    if (size && st) out[size] = st;
  }
  return Object.keys(out).length ? out : undefined;
}

/** Gaps are removed rather than hidden — there is always another one. */
export function removeWidget(layout: WidgetPlacement[], id: string): WidgetPlacement[] {
  return layout.filter((p) => p.id !== id);
}

/** Every widget id the app knows about, whichever page it sits on. */
const BY_ID = new Map(
  Object.values(WIDGETS_BY_TAB).flatMap((list) => list.map((w) => [`${w.id}`, w] as const)),
);

/**
 * Whether a tab can be rearranged at all.
 *
 * A prefix counts, because a tab with sub-pages registers one layout per page
 * ("mind-book", "mind-language") and the header button only knows which TAB it
 * is on. Without this, Mind would lose its edit button the moment it gained
 * sub-tabs — which would be the feature removing itself.
 */
export function isArrangeable(tab: string): boolean {
  if (Object.prototype.hasOwnProperty.call(WIDGETS_BY_TAB, tab)) return true;
  return Object.keys(WIDGETS_BY_TAB).some((k) => k.startsWith(`${tab}-`));
}

export function widgetsFor(tab: string): WidgetDef[] {
  return WIDGETS_BY_TAB[tab] ?? [];
}

/**
 * A widget's definition WITHIN a tab.
 *
 * Looked up per tab rather than globally, because ids only have to be unique on
 * their own page — "header" means one thing on Time and another on Habits, and
 * a single flat map would silently give one of them the other's rules.
 */
export function widgetDef(tab: string, id: string): WidgetDef | undefined {
  const from = parseBorrowed(id);
  if (from) return widgetsFor(from.tab).find((w) => w.id === from.id);
  return widgetsFor(tab).find((w) => w.id === id) ?? BY_ID.get(id);
}

export function defaultLayout(tab = "dashboard"): WidgetPlacement[] {
  return widgetsFor(tab).map((w) => ({ id: w.id, size: w.size, hidden: false }));
}

/**
 * A stored size, kept if the widget offers it, else its default.
 *
 * Every content widget takes every size and says less when small (see
 * components/Glance.tsx) — the fade that used to crop an over-stuffed card
 * is gone. Only furniture and working cards are limited, see `sizes`.
 */
function cleanSize(tab: string, id: string, value: unknown): WidgetSize {
  if (isSpacer(id)) return asSize(value) ?? SPACER_SIZE;
  const allowed = allowedSizes(tab, id);
  const want = asSize(value);
  if (want && allowed.includes(want)) return want;
  const def = widgetDef(tab, id)?.size ?? (isDynamic(tab, id) ? DYNAMIC_SIZE : "2x4");
  return allowed.includes(def) ? def : allowed[0]!;
}

/**
 * The sizes a widget offers. Gaps take all six; a widget the page invented
 * (an exercise in today's session) is a working surface and stays full width
 * at its own height.
 */
export function allowedSizes(tab: string, id: string): WidgetSize[] {
  if (isSpacer(id)) return STANDARD_SIZES;
  const def = widgetDef(tab, id);
  if (!def) return FURNITURE;
  return def.sizes?.length ? def.sizes : STANDARD_SIZES;
}

/**
 * Takes its own height at one row rather than a fixed strip: furniture, and
 * the invented working cards. Everything else at 1x4 is a glance strip.
 */
export function isNatural(tab: string, id: string): boolean {
  if (isSpacer(id)) return false;
  const a = allowedSizes(tab, id);
  return a.length === 1 && a[0] === "1x4";
}

/**
 * A stored layout, made safe against a registry that has moved on.
 *
 * Unknown ids are dropped, missing ones are appended in registry order, and a
 * span that a widget no longer supports is pulled back to its declared one.
 */
export function reconcile(
  stored: WidgetPlacement[] | undefined,
  tab = "dashboard",
  /**
   * Ids the page is rendering right now that the registry does not hold —
   * today's exercises, and anything else a view invents per visit.
   *
   * Passed in rather than guessed at, because "keep every id you have ever
   * seen" and "drop every id you do not recognise" are both wrong: the first
   * grows the layout forever, the second throws away the arrangement of the
   * cards the user can actually see.
   */
  present: readonly string[] = [],
): WidgetPlacement[] {
  const widgets = widgetsFor(tab);
  const known = new Set(widgets.map((w) => w.id));
  const here = new Set(present);
  const seen = new Set<string>();
  /** Registry widgets accounted for — spacers do not count towards the set. */
  let found = 0;
  const out: WidgetPlacement[] = [];

  for (const p of stored ?? []) {
    if (!p || typeof p.id !== "string") continue;
    // A spacer is not in the registry and never will be — it is a gap the
    // user put there, and dropping it as "unknown" would quietly undo their
    // arrangement on every load.
    if (!known.has(p.id) && !isSpacer(p.id) && !here.has(p.id) && !parseBorrowed(p.id)) continue;
    if (seen.has(p.id)) continue;
    seen.add(p.id);
    if (!isSpacer(p.id) && !isBorrowed(p.id)) found++;
    // `span` is read too: layouts saved before the three sizes existed hold a
    // column count, and dropping them would reset everyone's page.
    const stored_ = (p as { size?: unknown; span?: unknown });
    const style = cleanStyles((p as { style?: unknown }).style);
    out.push({
      id: p.id,
      size: cleanSize(tab, p.id, stored_.size ?? stored_.span),
      hidden: p.hidden === true,
      ...(style ? { style } : {}),
    });
  }

  // Anything the registry has gained since this layout was saved, in its own
  // order, so a new widget lands somewhere sensible rather than at the end.
  // Counted against the registry widgets found rather than the length of
  // `out`, which now also carries however many gaps the user added.
  if (found !== widgets.length) {
    for (let i = 0; i < widgets.length; i++) {
      const w = widgets[i]!;
      if (seen.has(w.id)) continue;
      const at = Math.min(i, out.length);
      out.splice(at, 0, { id: w.id, size: w.size, hidden: false });
      seen.add(w.id);
    }
  }

  // Anything on the page that is neither registered nor already placed is
  // slotted in beside its neighbours, in the order the view rendered it.
  //
  // Beside, not appended. The view's sequence is the only statement anyone
  // has made about where an invented widget belongs — and appending would
  // mean that the first time you opened "Load split" after ever rearranging
  // this tab, the panel arrived underneath all six exercises. `at` tracks the
  // last place we have seen, so a new card lands after the card it follows in
  // the view and before the one it precedes.
  let at = out.length;
  for (const id of present) {
    const found = out.findIndex((p) => p.id === id);
    if (found >= 0) {
      at = found + 1;
      continue;
    }
    if (known.has(id) || seen.has(id)) continue;
    // A card the registry files under ANOTHER page is that page's, not an
    // invention of this one. Fuel renders all its cards into whichever of its
    // four pages is open and lets the registry choose; treating the rest as
    // invented put every Fuel card at the foot of every Fuel page.
    if (registeredElsewhere(tab, id)) continue;
    seen.add(id);
    out.splice(at, 0, { id, size: DYNAMIC_SIZE, hidden: false });
    at += 1;
  }
  return out;
}

/**
 * Page furniture that used to default to 2x4 and now defaults to 1x4.
 *
 * A stored layout holds sizes, so changing a default does not reach the
 * layouts people already have: every one of these would keep the 2x4 it was
 * given back when 2x4 meant "take your own height", and would suddenly be a
 * 48px tab bar in a 176px cell — the exact hole this change exists to close.
 *
 * They are listed rather than detected because the old default is not
 * recorded anywhere: once the registry says 1x4, there is nothing left in the
 * code to compare a stored 2x4 against. Run once, by the store's migration,
 * never on load — a rewrite on every load would mean nobody could ever choose
 * 2x4 for one of these again.
 */
export const ONE_ROW_SINCE_V2: ReadonlyArray<readonly [tab: string, id: string]> = [
  ["insights-heatmap", "range"],
  ["habits", "tabs"],
  ["nutrition-dash", "actions"],
  ["workout", "date"],
  ["workout", "quick"],
  ["workout", "chips"],
  ["looks", "scan"],
  ["looks", "note"],
  ["body", "tabs"],
  ["estimates", "note"],
];

/** One pass over stored layouts, moving that furniture back to one row. */
export function migrateToOneRow(
  layouts: Record<string, WidgetPlacement[]> | undefined,
): Record<string, WidgetPlacement[]> {
  const out: Record<string, WidgetPlacement[]> = { ...(layouts ?? {}) };
  for (const [tab, id] of ONE_ROW_SINCE_V2) {
    const layout = out[tab];
    if (!layout) continue;
    out[tab] = layout.map((p) => (p.id === id && p.size === "2x4" ? { ...p, size: "1x4" } : p));
  }
  return out;
}

/** Move one widget to a new index, the rest closing up behind it. */
export function move(layout: WidgetPlacement[], id: string, to: number): WidgetPlacement[] {
  const from = layout.findIndex((p) => p.id === id);
  if (from < 0) return layout;
  const target = Math.max(0, Math.min(layout.length - 1, Math.floor(to)));
  if (target === from) return layout;
  const next = [...layout];
  const [item] = next.splice(from, 1);
  next.splice(target, 0, item!);
  return next;
}

/** Set one widget to one of the three sizes. */
export function resize(
  layout: WidgetPlacement[], id: string, size: WidgetSize, tab = "dashboard",
): WidgetPlacement[] {
  return layout.map((p) => (p.id === id ? { ...p, size: cleanSize(tab, id, size) } : p));
}

/** One step along the ladder and round again, for a control that cycles. */
export function cycleSize(
  layout: WidgetPlacement[], id: string, tab = "dashboard",
): WidgetPlacement[] {
  const cur = layout.find((p) => p.id === id);
  if (!cur) return layout;
  return resize(layout, id, nextSize(cur.size), tab);
}

/** Hidden, not removed: it keeps its place for when it comes back. */
export function setHidden(layout: WidgetPlacement[], id: string, hidden: boolean): WidgetPlacement[] {
  return layout.map((p) => (p.id === id ? { ...p, hidden } : p));
}

export function toggleHidden(layout: WidgetPlacement[], id: string): WidgetPlacement[] {
  const cur = layout.find((p) => p.id === id);
  return cur ? setHidden(layout, id, !cur.hidden) : layout;
}

export function visible(layout: WidgetPlacement[]): WidgetPlacement[] {
  return layout.filter((p) => !p.hidden);
}

export function hidden(layout: WidgetPlacement[]): WidgetPlacement[] {
  return layout.filter((p) => p.hidden);
}

/** True when the layout is exactly what a fresh install would have. */
export function isDefault(layout: WidgetPlacement[], tab = "dashboard"): boolean {
  const base = defaultLayout(tab);
  if (layout.length !== base.length) return false;
  return layout.every((p, i) => {
    const b = base[i]!;
    return p.id === b.id && p.size === b.size && p.hidden === b.hidden && !p.style;
  });
}
