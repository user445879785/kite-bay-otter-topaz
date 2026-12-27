import { useEffect, useMemo, useState } from "react";
import { Droplet, History, Lock, NotebookPen, Pencil, Plus, ScanLine, Trash2, X } from "lucide-react";
import { toast } from "sonner";
import { BarcodeScanner } from "@/components/BarcodeScanner";
import { PortionSheet } from "@/components/PortionSheet";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { FoodEditorSheet } from "@/components/FoodEditorSheet";
import { PreWorkoutCard } from "@/components/PreWorkoutCard";
import { MealBuilder } from "@/components/MealBuilder";
import { MealPrograms, MealProgramPicker } from "@/components/MealPrograms";
import { MineralsCard } from "@/components/MineralsCard";
import { NutritionGraphs } from "@/components/NutritionGraphs";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { foodWaterMl, totalWaterMl } from "@/lib/hydration";
import { DEFAULT_GOALS, SomaIntelligenceEngine, getLocalDateKey } from "@/lib/soma";
import { composeLibrary, searchFoods } from "@/lib/foods";
import { Sized, WidgetGrid, useWidgetSize } from "@/components/WidgetGrid";
import { GroceryCard, PantryCard } from "@/components/GroceryCard";
import { formatMoney } from "@/lib/money-model";
import { Glance, isGlance } from "@/components/Glance";
import { TopTabs } from "@/components/TopTabs";
import { WeeklyFuel } from "@/components/WeeklyFuel";
import { WeightPanel } from "@/components/views/BodyView";
import { useSoma } from "@/lib/store";
import { useLongPressMove } from "@/lib/use-long-press-move";
import { SwipeRow } from "@/components/SwipeRow";
import { PlatePhoto } from "@/components/PlatePhoto";
import { MACRO_COLOR, MacroStrip } from "@/components/MacroStrip";
import { RING_DEFS } from "@/lib/rings";
import { rebalance } from "@/lib/rebalance";
import { eatBack, sessionBurn } from "@/lib/training-burn";
import { nextDates, suggestDay, suggestWeek } from "@/lib/meal-suggest";
import { QuickAddSheet } from "@/components/QuickAddSheet";
import { copyForToday, lastMealDate, mealItems, recentFoods } from "@/lib/food-recents";
import { shiftDate } from "@/lib/date-label";
import { HUNGER_LABEL, hungerNote, hungerOn, type HungerEntry } from "@/lib/hunger";
import { tapLight, tapMedium } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import { MealPace } from "@/components/MealPace";
import type { FoodItem, Goals } from "@/lib/types";

// Pre-Workout was missing, so anything logged under it — including
// everything the pre-workout card adds — was invisible in the diary.
const MEALS = ["Breakfast", "Lunch", "Dinner", "Pre-Workout", "Post-Workout", "Snacks"];

/**
 * Log before Week, because that is the order of the day.
 *
 * You write the diary as you eat and read the week afterwards. Putting the
 * review between the dashboard and the thing being reviewed meant passing
 * through a summary of data you had not entered yet.
 */
const FUEL_TABS = [
  { id: "dash" as const, label: "Dashboard" },
  { id: "log" as const, label: "Log" },
  { id: "week" as const, label: "Week" },
  { id: "weight" as const, label: "Weight" },
];

const formatDZD = (n: number) => formatMoney(n, "DZD");

export function NutritionView({ initialSub = "dash" }: { initialSub?: "dash" | "week" | "log" | "weight" } = {}) {
  const [sub, setSub] = useState<"dash" | "week" | "log" | "weight">(initialSub);
  const nutrition = useSoma((s) => s.nutrition);
  const history = useSoma((s) => s.history);
  const activeDate = useSoma((s) => s.activeDate);
  const customFoods = useSoma((s) => s.customFoods);
  const addFood = useSoma((s) => s.addFood);
  const removeFood = useSoma((s) => s.removeFood);
  const restoreFood = useSoma((s) => s.restoreFood);
  const planFood = useSoma((s) => s.planFood);
  const confirmPlanned = useSoma((s) => s.confirmPlanned);
  const unconfirmFood = useSoma((s) => s.unconfirmFood);
  const confirmAllPlanned = useSoma((s) => s.confirmAllPlanned);
  const removePlanned = useSoma((s) => s.removePlanned);
  const restorePlanned = useSoma((s) => s.restorePlanned);
  const hunger = useSoma((s) => s.hunger);
  const logHunger = useSoma((s) => s.logHunger);
  const removeHunger = useSoma((s) => s.removeHunger);
  const restoreHunger = useSoma((s) => s.restoreHunger);
  const addWater = useSoma((s) => s.addWater);
  const setWater = useSoma((s) => s.setWater);
  const [waterHistory, setWaterHistory] = useState(false);
  const updateFood = useSoma((s) => s.updateFood);
  const addCustomFood = useSoma((s) => s.addCustomFood);
  const rememberScannedFood = useSoma((s) => s.rememberScannedFood);
  const moveFoodToMeal = useSoma((s) => s.moveFoodToMeal);
  const removeCustomFood = useSoma((s) => s.removeCustomFood);
  const settings = useSoma((s) => s.settings);
  const patchSettings = useSoma((s) => s.patchSettings);

  const [query, setQuery] = useState("");
  const [meal, setMeal] = useState("Breakfast");
  // A Set, not one name: opening dinner used to collapse breakfast, so
  // comparing two meals meant reopening one every time.
  const [openMeals, setOpenMeals] = useState<Set<string>>(() => new Set(["Breakfast"]));
  const toggleMeal = (m: string) =>
    setOpenMeals((prev) => {
      const next = new Set(prev);
      if (!next.delete(m)) next.add(m);
      return next;
    });
  const [custom, setCustom] = useState({
    name: "", cals: 0, p: 0, c: 0, f: 0, serving: 100, waterPct: 0,
  });
  // The raw text is kept beside the parsed numbers so a value mid-typing —
  // "12," on the way to "12,5" — is not erased on every keystroke.
  const [customRaw, setCustomRaw] = useState({ cals: "", p: "", c: "", f: "", waterPct: "" });
  const [scanning, setScanning] = useState(false);
  // The library is browsable, not search-only: with nothing typed you should
  // still be able to see what is in there rather than having to guess a name.
  const [showAll, setShowAll] = useState(false);
  const [editingFood, setEditingFood] = useState<FoodItem | null>(null);
  // One sheet drives both logging a portion and editing a logged one.
  const [portion, setPortion] = useState<
    {
      item: FoodItem;
      meal: string;
      mode: "add" | "edit";
      idx?: number;
      /** Editing a row on the plan rather than one already eaten. */
      planned?: boolean;
    } | null
  >(null);

  // Deliberately NOT ensuring the day here. Creating a record just because a
  // date was looked at is what made browsing the calendar indistinguishable
  // from logging: every day visited turned up in the backup, on the calendar,
  // and — while empty days carried an inherited bodyweight — in the weight
  // chart. The writes create the day; viewing does not.

  // Hold a logged food, drag it onto another meal card, let go.
  /** Only one row shows its Delete at a time, so a stray tap cannot hit a
      button left open behind a row the user has stopped looking at. */
  const [swipedRow, setSwipedRow] = useState<string | null>(null);
  const [quickAdd, setQuickAdd] = useState(false);

  /**
   * Delete a food, and mean it only if the user does nothing.
   *
   * A swipe is a much cheaper gesture than opening the sheet and pressing the
   * bin was, which is the point of it and also the risk: the same flick that
   * scrolls the diary now destroys a row. So every swipe delete is undoable
   * for as long as the toast is up, and it comes back at the index it left
   * rather than at the bottom of the meal.
   */
  const deleteFood = (idx: number, item: FoodItem) => {
    const date = activeDate;
    removeFood(idx);
    toast.success(`Removed ${item.name}`, {
      action: { label: "Undo", onClick: () => restoreFood(idx, item, date) },
    });
  };

  const mealDrag = useLongPressMove<number>((idx, meal) => {
    moveFoodToMeal(idx, meal);
    tapMedium();
    toast.success(`Moved to ${meal}`);
  }, tapLight);

  const day = nutrition[activeDate] || {
    goals: { ...DEFAULT_GOALS },
    water: 0,
    items: [],
  };
  const goals = day.goals || DEFAULT_GOALS;
  const items = day.items || [];

  /**
   * Whether what you add next is eaten or planned.
   *
   * One switch rather than a second "plan" button on every add path — the
   * barcode scanner, the search results, the recents chips, the quick add
   * sheet and the meal repeat are five different doors into the same list, and
   * doubling each of them would be five more buttons to mis-tap. The mode is
   * stated at the top of the screen and everything obeys it.
   */
  const [planMode, setPlanMode] = useState(false);

  /**
   * Which day the plan is being written for.
   *
   * Separate from `activeDate` on purpose: writing Thursday's dinner should
   * not move the diary off today, and being bounced to another day every time
   * you add something is how a week plan becomes unusable. Reset whenever the
   * diary date changes, so it can never quietly point at a day you have
   * navigated away from.
   */
  const [planDate, setPlanDate] = useState(activeDate);
  useEffect(() => setPlanDate(activeDate), [activeDate]);
  const planTarget = planMode ? planDate : activeDate;

  // Counted by nothing until it is confirmed — see NutritionDay.planned. Read
  // from the day being PLANNED: showing today's plan while you write
  // Thursday's is how a week plan gets written twice.
  const planned = nutrition[planTarget]?.planned || [];

  const addOrPlan = (item: FoodItem) =>
    planMode ? planFood(item, planTarget) : addFood(item);
  const workout = history[activeDate];
  // Derived from the session rather than read off the stored figure, so a
  // workout logged under the old inflated formula reports honestly today.
  // See lib/training-burn.ts for what was wrong with it.
  const burnDetail = sessionBurn(workout, day.bodyWeight || undefined);
  const eatsBack = settings.eatBackTraining !== false;
  const burn = eatBack(burnDetail, eatsBack);

  const totals = items.reduce(
    (a, i) => ({
      cals: a.cals + (i.cals || 0),
      p: a.p + (i.p || 0),
      c: a.c + (i.c || 0),
      f: a.f + (i.f || 0),
      fiber: a.fiber + (i.fiber || 0),
    }),
    { cals: 0, p: 0, c: 0, f: 0, fiber: 0 },
  );
  const plannedTotals = planned.reduce(
    (a, i) => ({
      cals: a.cals + (i.cals || 0),
      p: a.p + (i.p || 0),
      c: a.c + (i.c || 0),
      f: a.f + (i.f || 0),
      fiber: a.fiber + (i.fiber || 0),
    }),
    { cals: 0, p: 0, c: 0, f: 0, fiber: 0 },
  );
  const goalCals = goals.cals + burn;

  const tdee = SomaIntelligenceEngine.computeMaintenanceCalories(nutrition);
  const formula = SomaIntelligenceEngine.formulaMaintenance(day.bodyWeight || 78) || 2400;
  const maintenance = tdee && tdee.ok ? tdee.maintenance : formula;

  // Base first, customs after, deduplicated by name so an edited base food is
  // replaced by the edit rather than appearing twice.
  const library = useMemo(() => composeLibrary(customFoods), [customFoods]);
  // Accent-insensitive, group-aware, and ordered by how well it matches — a
  // five-hundred-food library needs a real search, not a substring test.
  /**
   * What you actually eat, from the log rather than from a counter nobody
   * increments. Offered when the search box is empty, which is the moment you
   * are about to type the same thing you typed yesterday.
   */
  const recents = useMemo(
    () => recentFoods(nutrition, activeDate, 10),
    [nutrition, activeDate],
  );

  const hits = useMemo(() => {
    if (query) return searchFoods(library, query, 25);
    return showAll ? searchFoods(library, "", 200) : [];
  }, [library, query, showAll]);

  /**
   * Open the portion sheet for a library food.
   *
   * The whole food is carried through rather than a hand-listed subset of its
   * fields. Listing them is what silently dropped every vitamin: an orange
   * juice with 50mg of vitamin C in the library arrived in the diary with
   * none, because the field was not on the list — and the minerals card then
   * honestly reported it as unrecorded.
   */
  const openPortion = (f: FoodItem) => {
    setPortion({
      mode: "add",
      meal,
      item: { ...f, serving: f.serving || 100, unit: f.unit || "g", meal },
    });
    setQuery("");
  };

  // Water drunk as water, plus the water that arrived in drinks. Read through
  // the helper rather than off `day.water`, or the ring disagrees with the log.
  const [burnOpen, setBurnOpen] = useState(false);
  const fromFood = foodWaterMl(day);
  const water = totalWaterMl(day);
  const waterPct = Math.min(100, Math.round((water / (goals.water || 3500)) * 100));

  const closedFood = day?.items?.length ? undefined : day?.closed?.food;
  return (
    <>
      {/* Four jobs, four pages. Logging a meal, checking the week, reading the
          detailed diary and weighing yourself happen at different times and
          were competing for the same scroll. The cards are unchanged — which
          of them a page shows is decided by the registry, so a card belongs to
          exactly one page and cannot quietly appear on two. */}
      <TopTabs tabs={FUEL_TABS} value={sub} onChange={setSub} className="mb-3" />

    <>
    {closedFood && (
      <p className="mb-3 text-center text-sm text-muted">
        From memory: you ate {closedFood === "normal" ? "about the same as usual" : `${closedFood} than usual`}. Not counted in any average.
      </p>
    )}
    <WidgetGrid tab={`nutrition-${sub}`}>
      <Sized key="target" glance={{
          label: "Calories",
          short: "Calories",
          color: "#fa114f",
          value: totals.cals > 0 ? String(Math.round(totals.cals)) : null,
          unit: "kcal",
          sub: `of ${goalCals}${plannedTotals.cals > 0 ? ` · +${Math.round(plannedTotals.cals)} planned` : ""}`,
          progress: goalCals > 0 ? totals.cals / goalCals : null,
          stats: [
            { label: "Protein", value: `${Math.round(totals.p)}`, of: `/${goals.protein}g` },
            { label: "Carbs", value: `${Math.round(totals.c)}`, of: `/${goals.carbs}g` },
            { label: "Fat", value: `${Math.round(totals.f)}`, of: `/${goals.fat}g` },
            { label: "Fiber", value: `${Math.round(totals.fiber)}g` },
          ],
          empty: "Nothing eaten logged",
          emptyShort: `0 / ${goalCals}`,
        }}>
      <Card className="overflow-hidden bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-accent)_16%,transparent),transparent_55%),var(--color-surface)]">
        <div className="flex items-start justify-between">
          <div>
            <Badge tone="accent">Diary · {activeDate}</Badge>
            <h1 className="mt-2 font-display text-xl font-extrabold tracking-tight">Nutrition</h1>
            <p className="mt-1 text-xs text-muted">
              {tdee && tdee.ok
                ? `Measured maintenance ${maintenance} kcal (${tdee.confidence})`
                : `Formula maintenance ${maintenance} kcal`}
              {burnDetail.net > 0 && (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={() => setBurnOpen(true)}
                    className={cn(
                      "underline decoration-dotted underline-offset-2",
                      eatsBack ? "text-accent-text" : "text-faint",
                    )}
                  >
                    {eatsBack ? `+${burn} from training` : `${burnDetail.net} trained, not added`}
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
        <div className="mt-4">
          <div className="mb-1 flex justify-between text-xs font-bold">
            <span className="flex items-center gap-1.5 text-muted">
              <span aria-hidden className="h-2.5 w-[3px] rounded-full" style={{ background: CALS.from }} />
              Calories
            </span>
            <span className="tabular" style={{ color: CALS.from }}>
              {Math.round(totals.cals)} / {goalCals}
              {plannedTotals.cals > 0 && (
                <span className="ml-1 text-faint">+{Math.round(plannedTotals.cals)}</span>
              )}
            </span>
          </div>
          <Progress value={(totals.cals / goalCals) * 100} color={ringFill(CALS)} track={`${CALS.from}2e`} />
        </div>

        {/* The mode everything you add next will obey. Stated where the day is
            stated, because "did that count?" is the question the whole feature
            exists to answer and the answer must never be somewhere else. */}
        <div className="mt-3 flex gap-1.5" data-no-swipe-nav>
          {([
            [false, "Eating now"],
            [true, "Planning"],
          ] as const).map(([mode, label]) => (
            <button
              key={label}
              type="button"
              onClick={() => setPlanMode(mode)}
              className={cn(
                "h-9 flex-1 rounded-xl border text-xs font-bold",
                planMode === mode
                  ? "border-accent bg-accent text-accent-ink"
                  : "border-border bg-surface-2 text-muted",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        {planMode && (
          <>
            {/* Which day you are writing for. A week is planned by moving
                along this strip, not by leaving the tab seven times. */}
            <div className="mt-2 flex gap-1 overflow-x-auto pb-1" data-no-swipe-nav>
              {nextDates(activeDate, 7).map((d) => {
                const on = d === planDate;
                const count = nutrition[d]?.planned?.length ?? 0;
                return (
                  <button
                    key={d}
                    type="button"
                    onClick={() => setPlanDate(d)}
                    className={cn(
                      "shrink-0 rounded-xl border px-2.5 py-1.5 text-center",
                      on ? "border-accent bg-accent text-accent-ink" : "border-border bg-surface-2",
                    )}
                  >
                    <div className="text-[0.55rem] font-bold uppercase tracking-wider">
                      {d === activeDate
                        ? "Today"
                        : new Date(`${d}T12:00:00`).toLocaleDateString(undefined, { weekday: "short" })}
                    </div>
                    <div className="text-[0.7rem] font-extrabold tabular">
                      {count > 0 ? `${count} item${count === 1 ? "" : "s"}` : "—"}
                    </div>
                  </button>
                );
              })}
            </div>
            <p className="mt-1 text-[0.68rem] leading-snug text-faint">
              Anything you add lands on {planDate === activeDate ? "today's" : planDate} plan,
              greyed out and counted by nothing. Swipe a planned row right when you have
              actually eaten it.
            </p>
            {/* The dropdown, sitting directly under the days it writes to. Keyed
                on the date, so moving along the week re-opens on that weekday's
                own programme rather than carrying the last choice across. */}
            <MealProgramPicker key={planTarget} target={planTarget} />
          </>
        )}
      </Card>
      </Sized>

      <MealPace
        key="pace"
        eaten={{ cals: totals.cals, protein: totals.p }}
        goal={{ cals: goalCals, protein: goals.protein }}
        isToday={activeDate === getLocalDateKey()}
        date={activeDate}
      />
      <SuggestFromPantry key="suggest" meal={meal} target={planTarget} />

      <Sized
        key="plan"
        glance={() => ({
          label: planTarget === activeDate ? "Today's plan" : `Plan · ${planTarget.slice(5)}`,
          short: "Plan",
          value: planned.length ? String(Math.round(plannedTotals.cals)) : null,
          unit: "kcal planned",
          lines: planned.map((it) => ({ text: it.name, value: `${Math.round(it.cals)}` })),
          empty: "Nothing planned",
          emptyShort: "Empty",
        })}
      >
      <PlanCard 
        planned={planned}
        totals={totals}
        goals={goals}
        goalCals={goalCals}
        onConfirmAll={() => {
          confirmAllPlanned(planTarget);
          toast.success("The whole plan counted");
        }}
      />
      </Sized>

      <div key="actions" className="grid grid-cols-3 gap-2">
        <Macro label="Protein" used={totals.p} goal={goals.protein} unit="g" color={MACRO_COLOR.p} />
        <Macro label="Carbs" used={totals.c} goal={goals.carbs} unit="g" color={MACRO_COLOR.c} />
        <Macro label="Fat" used={totals.f} goal={goals.fat} unit="g" color={MACRO_COLOR.f} />
      </div>

      <Sized key="water" glance={{
          label: "Water",
          icon: Droplet,
          color: "#00d8ff",
          value: water > 0 ? (water / 1000).toFixed(1) : null,
          unit: "L",
          sub: `of ${((goals.water || 3500) / 1000).toFixed(1)} L`,
          progress: water / (goals.water || 3500),
          done: water >= (goals.water || 3500),
          empty: "No water logged",
        }}>
      <Card>
        <CardTitle>
          <span className="flex items-center gap-2">
            <Droplet aria-hidden className="size-4" style={{ color: WATER.from }} />
            Water
          </span>
          <span className="flex items-center gap-2">
            <span className="tabular text-sm font-bold" style={{ color: WATER.from }}>
              {water} / {goals.water} ml
            </span>
            <button
              type="button"
              onClick={() => setWaterHistory((v) => !v)}
              aria-label="Water history"
              aria-pressed={waterHistory}
              className={cn(
                "grid size-8 place-items-center rounded-full border border-border",
                waterHistory ? "bg-surface-3 text-fg" : "bg-surface-2 text-muted",
              )}
            >
              <History className="size-4" />
            </button>
          </span>
        </CardTitle>
        <Progress value={waterPct} color={ringFill(WATER)} track={`${WATER.from}2e`} />
        {fromFood > 0 && (
          <p className="mt-1.5 text-[0.65rem] text-muted">
            {fromFood} ml of that came from what you drank — juice, milk and anything else
            logged with a water content.
          </p>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          <Button className="flex-1" onClick={() => addWater(250)}>
            +250 ml
          </Button>
          <Button className="flex-1" onClick={() => addWater(500)}>
            +500 ml
          </Button>
          {/* Water only ever went up, so one mis-tap was permanent for the day. */}
          <Button className="flex-1" onClick={() => addWater(-250)}>
            −250 ml
          </Button>
          <Button
            variant="danger"
            className="flex-1"
            disabled={!day.water}
            onClick={() => {
              setWater(0);
              toast.success(
                fromFood > 0
                  ? `Reset — ${fromFood} ml from drinks stays, remove those in the meal list`
                  : "Water reset",
              );
            }}
          >
            Reset
          </Button>
        </div>
        <CustomWater onAdd={(ml) => addWater(ml)} />
        {waterHistory && <WaterHistory date={activeDate} fromFood={fromFood} />}
      </Card>
      </Sized>

      <PlatePhoto key="plate" date={activeDate} />

      <Sized
        key="hunger"
        glance={() => {
          const today = hungerOn(hunger, activeDate);
          const last = today[today.length - 1];
          return {
            label: "Hunger",
            value: last ? HUNGER_LABEL[last.level] : null,
            sub: today.length ? `${today.length} logged today` : null,
            lines: [...today].reverse().map((h) => ({ text: HUNGER_LABEL[h.level], value: h.at.slice(11, 16) })),
            empty: "Not logged today",
            emptyShort: "None",
          };
        }}
      >
      <HungerCard 
        entries={hungerOn(hunger, activeDate)}
        phase={settings.phase ?? "maintain"}
        onLog={(level) => {
          logHunger(level);
          toast.success(`${HUNGER_LABEL[level]} logged`);
        }}
        onRemove={(at) => {
          const index = hunger.findIndex((h) => h.at === at);
          const entry = hunger[index];
          if (!entry) return;
          removeHunger(at);
          toast.success("Removed", {
            action: { label: "Undo", onClick: () => restoreHunger(index, entry) },
          });
        }}
      />
      </Sized>

      <Sized key="add" glance={() => ({
          label: "Add food",
          short: "Add",
          icon: Plus,
          lines: recents.map((r) => ({ text: r.item.name, value: `${Math.round(r.item.cals)}` })),
          empty: "Search or scan a food",
          emptyShort: "Add",
        })}>
      <Card>
        <CardTitle>Add food</CardTitle>
        <div className="mb-2 flex gap-1 overflow-x-auto">
          {MEALS.map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setMeal(m)}
              className={`h-9 shrink-0 rounded-full px-3 text-xs font-bold ${
                meal === m ? "bg-accent text-accent-ink" : "bg-surface-2 text-muted"
              }`}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex gap-2">
          <Input
            className="flex-1"
            placeholder="Search chicken, rice, whey…"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <Button variant="primary" onClick={() => setScanning(true)}>
            <ScanLine className="size-4" /> Scan
          </Button>
        </div>

        {!query && !showAll && recents.length > 0 && (
          <div className="mt-2">
            <div className="mb-1.5 text-[0.6rem] font-bold uppercase tracking-wider text-faint">
              You eat these
            </div>
            <div className="flex flex-wrap gap-1.5">
              {recents.map((r) => (
                <button
                  key={r.name}
                  type="button"
                  // Opens the portion sheet at the size last logged, so the
                  // common case is two taps rather than a search and a number.
                  onClick={() => setPortion({ item: r.item, meal, mode: "add" })}
                  className="flex h-8 items-center gap-1.5 rounded-full bg-surface-2 px-3 text-xs font-bold text-muted"
                >
                  <span className="max-w-[9rem] truncate">{r.name}</span>
                  <span className="text-[0.6rem] text-faint">{r.item.serving}{r.item.unit}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-2 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={() => setShowAll((v) => !v)}
            className="text-xs font-bold text-accent-text"
          >
            {showAll ? "Hide" : `Browse all ${library.length} foods`}
          </button>
          <button
            type="button"
            onClick={() => setQuickAdd(true)}
            className="text-xs font-bold text-muted underline"
          >
            Quick add calories
          </button>
        </div>

        {(query || showAll) && (
          <div className="mt-2 max-h-64 overflow-y-auto rounded-xl border border-border">
            {hits.length === 0 && (
              <div className="px-3 py-4 text-center text-xs text-faint">
                No match — scan a barcode or add it by hand below.
              </div>
            )}
            {hits.map((f) => (
              <div
                key={f.name}
                className="flex items-center border-b border-border last:border-0 hover:bg-surface-2"
              >
                <button
                  type="button"
                  onClick={() => openPortion(f)}
                  className="flex min-w-0 flex-1 items-center justify-between px-3 py-2 text-left"
                >
                  <span className="truncate text-sm font-bold">{f.name}</span>
                  <span className="shrink-0 pl-2 text-xs text-muted">
                    {f.cals} kcal · {f.p}p
                  </span>
                </button>
                {/* Editing sits beside logging rather than inside it: a wrong
                    label should be correctable without first pretending to eat
                    the food. */}
                <button
                  type="button"
                  aria-label={`Edit ${f.name}`}
                  onClick={() => setEditingFood(f as FoodItem)}
                  className="shrink-0 px-3 py-2 text-muted"
                >
                  <Pencil className="size-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}
        <details className="mt-3">
          <summary className="cursor-pointer text-xs font-bold text-accent-text">
            Create a new food
          </summary>
          <p className="mb-2 mt-2 text-[0.7rem] text-faint">
            Enter the values per 100g, as printed on the label. It is saved to your
            library so you can log it again at any portion.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Input
              className="col-span-2"
              placeholder="Name"
              value={custom.name}
              onChange={(e) => setCustom({ ...custom, name: e.target.value })}
            />
            <DecimalInput
              placeholder="kcal /100g"
              value={customRaw.cals}
              onValueChange={(n, raw) => {
                setCustomRaw({ ...customRaw, cals: raw });
                setCustom({ ...custom, cals: n ?? 0 });
              }}
            />
            <DecimalInput
              placeholder="Protein /100g"
              value={customRaw.p}
              onValueChange={(n, raw) => {
                setCustomRaw({ ...customRaw, p: raw });
                setCustom({ ...custom, p: n ?? 0 });
              }}
            />
            <DecimalInput
              placeholder="Carbs /100g"
              value={customRaw.c}
              onValueChange={(n, raw) => {
                setCustomRaw({ ...customRaw, c: raw });
                setCustom({ ...custom, c: n ?? 0 });
              }}
            />
            <DecimalInput
              placeholder="Fat /100g"
              value={customRaw.f}
              onValueChange={(n, raw) => {
                setCustomRaw({ ...customRaw, f: raw });
                setCustom({ ...custom, f: n ?? 0 });
              }}
            />
            {/* Only asked for once, on the food itself, rather than every time
                a portion is logged. */}
            <DecimalInput
              className="col-span-2"
              placeholder="Water % — 88 for juice or milk, blank for solids"
              value={customRaw.waterPct}
              onValueChange={(n, raw) => {
                setCustomRaw({ ...customRaw, waterPct: raw });
                setCustom({ ...custom, waterPct: Math.max(0, Math.min(100, n ?? 0)) });
              }}
            />
          </div>
          <Button
            variant="primary"
            className="mt-2 w-full"
            onClick={() => {
              const name = custom.name.trim();
              if (!name) {
                toast.error("Give the food a name.");
                return;
              }
              const food: FoodItem = {
                name,
                serving: 100,
                unit: custom.waterPct >= 80 ? "ml" : "g",
                cals: custom.cals, p: custom.p, c: custom.c, f: custom.f,
                fiber: 0, sodium: 0, potassium: 0, calcium: 0, iron: 0, magnesium: 0, zinc: 0,
                meal,
                waterPct: custom.waterPct || undefined,
                per100: { cals: custom.cals, p: custom.p, c: custom.c, f: custom.f, fiber: 0 },
              };
              if (!addCustomFood(food)) {
                toast.error(`"${name}" is already in your library.`);
                return;
              }
              toast.success(`Saved ${name}`);
              setCustom({ name: "", cals: 0, p: 0, c: 0, f: 0, serving: 100, waterPct: 0 });
              setCustomRaw({ cals: "", p: "", c: "", f: "", waterPct: "" });
              // Straight into the portion sheet, since you almost always
              // create a food because you are about to eat it.
              setPortion({ mode: "add", meal, item: food });
            }}
          >
            <Plus className="size-4" /> Save to library
          </Button>

          {customFoods.length > 0 && (
            <div className="mt-3">
              <div className="mb-1.5 text-[0.62rem] font-bold uppercase tracking-wider text-faint">
                Your foods
              </div>
              <div className="flex flex-wrap gap-1.5">
                {customFoods.map((f) => (
                  <button
                    key={f.name}
                    type="button"
                    onClick={() => removeCustomFood(f.name)}
                    className="flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[0.7rem] font-semibold text-muted"
                  >
                    <Trash2 className="size-3 text-danger" />
                    <span className="max-w-32 truncate">{f.name}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
        </details>
      </Card>
      </Sized>

      <MealBuilder key="meal" meal={meal} />

      {/* Beside the meal builder because it is the same idea one size up: a
          saved thing you apply instead of rebuilding. It owns the dropdown's
          contents, so the two are useless apart. */}
      <MealPrograms key="programs" />

      <PreWorkoutCard key="preworkout" />

      <GroceryCard key="grocery" money={formatDZD} />

      <PantryCard key="pantry" />

      {/* The diary and its hint move as one: a "swipe left to delete" note
          parked three cards above the rows it describes explains nothing. */}
      <Sized key="diary" glance={() => ({
          label: "Meal by meal",
          short: "Diary",
          icon: NotebookPen,
          value: items.length ? String(items.length) : null,
          unit: items.length === 1 ? "food" : "foods",
          sub: MEALS.map((m) => {
            const kc = items.filter((it) => (it.meal || "Snacks") === m).reduce((a, it) => a + it.cals, 0);
            return kc > 0 ? `${m} ${Math.round(kc)}` : "";
          }).filter(Boolean).join(" · "),
          lines: MEALS.flatMap((m) => {
            const kc = items.filter((it) => (it.meal || "Snacks") === m).reduce((a, it) => a + it.cals, 0);
            return kc > 0 ? [{ text: m, value: `${Math.round(kc)} kcal` }] : [];
          }),
          empty: "Nothing eaten logged",
          emptyShort: "Empty",
        })}>
      <div className="space-y-3">
      {/* The gesture is invisible without this. */}
      {(items.length > 0 || planned.length > 0) && (
        <p className="px-1 text-[0.62rem] leading-snug text-faint">
          Food you log today waits gray — swipe it right once you have eaten it. That swipe times the meal
          (on time, late or skipped) and locks the food: it cannot be edited, deleted or un-eaten after.
          Gray food can still be edited, or swiped left to delete.
        </p>
      )}

      {MEALS.map((m) => {
        const group = items
          .map((it, idx) => ({ it, idx }))
          .filter(({ it }) => (it.meal || "Snacks") === m);
        const plannedGroup = planned
          .map((it, idx) => ({ it, idx }))
          .filter(({ it }) => (it.meal || "Snacks") === m);
        const cals = group.reduce((a, g) => a + g.it.cals, 0);
        const p = group.reduce((a, g) => a + g.it.p, 0);
        const plannedCals = plannedGroup.reduce((a, g) => a + g.it.cals, 0);
        const open = openMeals.has(m);
        const isTarget = mealDrag.over === m && mealDrag.dragging !== null;
        return (
          // A drop zone. Hold a food anywhere in the diary and drag it onto
          // this card to move it here — the meal is one field, but reaching it
          // meant opening the portion sheet and saving.
          <Card
            key={m}
            data-drop-zone={m}
            className={cn(isTarget && "border-accent bg-accent/10")}
          >
            <button
              type="button"
              // Wraps. "Breakfast" beside "1685 kcal · 88g P +1359 planned" is
              // wider than a phone once the text size goes up, and a row that
              // can neither wrap nor shrink simply has its right-hand end cut
              // off by the card — so the planned figure, which is the whole
              // point of the line, was the part that disappeared.
              className="flex w-full flex-wrap items-center justify-between gap-x-2 gap-y-0.5 text-left"
              onClick={() => toggleMeal(m)}
            >
              <span className="font-display text-sm font-bold">{m}</span>
              <span className="text-xs font-bold text-muted">
                {isTarget ? (
                  <span className="text-accent-text">Drop here</span>
                ) : (
                  <>
                    {Math.round(cals)} kcal · {Math.round(p)}g P
                    {/* Named as planned rather than folded into the total: a
                        header that quietly includes food you have not eaten
                        is the exact confusion this feature exists to avoid. */}
                    {plannedCals > 0 && (
                      <span className="ml-1.5 text-faint">
                        +{Math.round(plannedCals)} planned
                      </span>
                    )}
                  </>
                )}
              </span>
            </button>
            {/* Outside `open`: a closed card is where you notice the meal
                is missing, and the offer should not need a tap to find. An
                empty meal gets the fuller offer inside the card instead. */}
            {(group.length > 0 || plannedGroup.length > 0 || !open) && <CopyYesterday meal={m} />}
            {open && (
              <div className="mt-3 space-y-1.5">
                {group.length === 0 && plannedGroup.length === 0 && <RepeatMeal meal={m} />}

                {/* The plan sits ABOVE what has been eaten, because it is the
                    thing you are about to act on. Each row swipes right to
                    say it happened and left to say it did not. */}
                {plannedGroup.map(({ it, idx }) => (
                  <SwipeRow
                    key={`p${idx}`}
                    id={`planned-${idx}`}
                    openId={swipedRow}
                    setOpenId={setSwipedRow}
                    confirmLabel={`Confirm ${it.name}`}
                    onConfirm={() => {
                      confirmPlanned(idx, planTarget);
                      toast.success(`${it.name} counted`);
                    }}
                    onEdit={() => setPortion({ item: it, meal: m, mode: "edit", idx, planned: true })}
                    onDelete={() => {
                      removePlanned(idx, planTarget);
                      toast.success(`${it.name} off the plan`, {
                        action: {
                          label: "Undo",
                          onClick: () => restorePlanned(idx, it, planTarget),
                        },
                      });
                    }}
                  >
                    <FoodRow
                      item={it}
                      planned
                      onEdit={() => setPortion({ item: it, meal: m, mode: "edit", idx, planned: true })}
                    />
                  </SwipeRow>
                ))}

                {group.map(({ it, idx }) => it.eatenAt ? (
                  // Confirmed and timed: final. No swipe, no edit, no delete.
                  <FoodRow
                    key={idx}
                    item={it}
                    onEdit={() => toast(`${it.name} is locked — eaten at ${clockOf(it.eatenAt!)}`)}
                  />
                ) : (
                  <SwipeRow
                    key={idx}
                    id={String(idx)}
                    openId={swipedRow}
                    setOpenId={setSwipedRow}
                    // While a row is held for a drag it belongs to that
                    // gesture; two meanings for one finger is one too many.
                    disabled={mealDrag.dragging !== null}
                    // Swipe right: not eaten after all. It goes gray, back
                    // to the plan, out of every total — and a swipe right on
                    // the gray row counts it again.
                    confirmTone="muted"
                    confirmLabel={`Not eaten yet: ${it.name}`}
                    onConfirm={() => {
                      unconfirmFood(idx, activeDate);
                      toast.success(`${it.name} grayed out — swipe right to count it`, {
                        action: {
                          label: "Undo",
                          onClick: () => {
                            const plan = useSoma.getState().nutrition[activeDate]?.planned ?? [];
                            const at = plan.lastIndexOf(it);
                            if (at >= 0) confirmPlanned(at, activeDate);
                          },
                        },
                      });
                    }}
                    onEdit={() => setPortion({ item: it, meal: m, mode: "edit", idx })}
                    onDelete={() => deleteFood(idx, it)}
                  >
                    <FoodRow
                      item={it}
                      held={mealDrag.dragging === idx}
                      dragHandlers={mealDrag.handlers(idx)}
                      onEdit={() => setPortion({ item: it, meal: m, mode: "edit", idx })}
                    />
                  </SwipeRow>
                ))}
              </div>
            )}
          </Card>
        );
      })}

      <p className="px-1 text-[0.7rem] text-faint">
        Goals: {goals.cals} kcal · P {goals.protein} · C {goals.carbs} · F {goals.fat}. Units {settings.unit}.
      </p>
      </div>
      </Sized>

      {quickAdd && (
        <QuickAddSheet
          meal={meal}
          onClose={() => setQuickAdd(false)}
          onAdd={(item) => {
            addOrPlan(item);
            setQuickAdd(false);
            toast.success(
              planMode
                ? `${item.cals} kcal planned for ${item.meal}`
                : `Added ${item.cals} kcal to ${item.meal}`,
            );
          }}
        />
      )}

      {burnOpen && (
        <BurnSheet
          burn={burnDetail}
          enabled={eatsBack}
          onToggle={(on) => patchSettings({ eatBackTraining: on })}
          onClose={() => setBurnOpen(false)}
        />
      )}

      {portion && (
        <PortionSheet
          item={portion.item}
          meal={portion.meal}
          mode={portion.mode}
          onClose={() => setPortion(null)}
          onDelete={
            portion.mode === "edit" && portion.idx !== undefined
              ? () => {
                  if (portion.planned) removePlanned(portion.idx!, planTarget);
                  else removeFood(portion.idx!);
                  setPortion(null);
                  toast.success("Removed");
                }
              : undefined
          }
          onConfirm={(next) => {
            if (portion.mode === "edit" && portion.idx !== undefined) {
              if (portion.planned) {
                // Edited in place on the plan: it must not jump the queue into
                // the eaten list just because the portion changed.
                removePlanned(portion.idx, planTarget);
                restorePlanned(portion.idx, next, planTarget);
              } else {
                updateFood(portion.idx, next);
              }
              toast.success(`Updated to ${next.serving}g`);
            } else {
              addOrPlan(next);
              toast.success(
                planMode
                  ? `Planned ${next.serving}g ${next.name}`
                  : `Added ${next.serving}g ${next.name}`,
              );
            }
            setPortion(null);
          }}
        />
      )}

      {scanning && (
        <BarcodeScanner
          onClose={() => setScanning(false)}
          onFound={(hit) => {
            const item: FoodItem = {
              name: hit.name,
              serving: hit.serving || 100,
              unit: "g",
              cals: hit.cals, p: hit.p, c: hit.c, f: hit.f, fiber: hit.fiber,
              sodium: hit.sodium ?? 0, potassium: hit.potassium ?? 0,
              calcium: hit.calcium ?? 0, iron: hit.iron ?? 0,
              magnesium: 0, zinc: 0,
              meal,
              barcode: hit.barcode,
              per100: { cals: hit.cals, p: hit.p, c: hit.c, f: hit.f, fiber: hit.fiber },
            };
            // Kept, not just logged. Every scan used to be discarded after the
            // portion was added, so the same yoghurt cost a lookup every
            // morning and could never be found by name. This is what builds a
            // real branded library — with the barcode the scanner actually
            // read, so the next scan is instant and works with no signal.
            rememberScannedFood(item);
            // Reported per 100g, so ask how much was eaten rather than assuming
            // the whole reference portion.
            setPortion({ mode: "add", meal, item });
            setScanning(false);
          }}
        />
      )}

      {/* Last on the page: it is a review of the week, not part of logging
          today, and it was pushing the meal sections below the fold. */}
      <NutritionGraphs key="graphs" />

      <MineralsCard key="minerals" />

      {/* Moved off Body. Weight is something you change with food, and it was
          two tabs away from the only screen that can explain the number. */}
      <WeightPanel key="weight" />

      <WeeklyFuel key="weekly" />

      {editingFood && (
        <FoodEditorSheet food={editingFood} onClose={() => setEditingFood(null)} />
      )}
    </WidgetGrid>
    </>
    </>
  );
}

// The rings' own colours, so a bar here and the ring on Home for the same
// number are one colour — and a gradient, as the ring is.
const CALS = RING_DEFS.find((r) => r.id === "cals")!;
const WATER = RING_DEFS.find((r) => r.id === "water")!;
const ringFill = (r: { from: string; to: string }) => `linear-gradient(90deg, ${r.from}, ${r.to})`;

function Macro({ label, used, goal, unit, color }: { label: string; used: number; goal: number; unit: string; color: string }) {
  return (
    <div
      className="rounded-2xl border border-border p-3"
      // A wash of the macro's colour from the top corner: enough to tell the
      // three apart at a glance, not so much that the number fights it.
      style={{ background: `linear-gradient(160deg, ${color}1f, transparent 70%), var(--color-surface-2)` }}
    >
      <div className="flex items-center gap-1.5 text-[0.62rem] font-bold uppercase tracking-wider text-faint">
        <span aria-hidden className="h-2.5 w-[3px] rounded-full" style={{ background: color }} />
        {label}
      </div>
      <div className="mt-0.5 font-display text-lg font-extrabold tabular" style={{ color }}>
        {Math.round(used)}
        <span className="text-xs font-bold text-muted">
          /{goal}
          {unit}
        </span>
      </div>
      <Progress className="mt-2" value={(used / goal) * 100} color={color} track={`${color}2e`} />
    </div>
  );
}

/**
 * Offers the last time you ate this meal, on the card where it is missing.
 *
 * Placed here rather than as a "copy yesterday" button at the top because this
 * is where the absence is visible: you are looking at an empty Breakfast, and
 * the thing you want is the breakfast you had on the last day you had one —
 * which is often not yesterday, and is worth naming rather than assuming.
 */
/**
 * Log being hungry.
 *
 * Sits above the food list rather than buried in a menu, because it has to be
 * reachable in the two seconds someone is actually hungry — a log that takes
 * navigating to is one that gets filled in from memory hours later, if at all.
 *
 * The consequence is stated on the card. A number silently coming off the
 * day's score is the kind of thing that makes a score feel arbitrary; saying
 * why, and saying when it does NOT apply, is what keeps it trusted.
 */
function HungerCard({
  entries, phase, onLog, onRemove,
}: {
  entries: HungerEntry[];
  phase: "bulk" | "cut" | "maintain";
  onLog: (level: 1 | 2 | 3) => void;
  onRemove: (at: string) => void;
}) {
  return (
    <Card>
      <CardTitle>
        <span>Hungry?</span>
        <span className="text-[0.6rem] font-bold uppercase tracking-wider text-faint">{phase}</span>
      </CardTitle>
      <div className="mb-2 grid grid-cols-3 gap-2">
        {([1, 2, 3] as const).map((level) => (
          <button
            key={level}
            type="button"
            onClick={() => onLog(level)}
            className="flex min-h-12 flex-col items-center justify-center rounded-xl bg-surface-2 text-xs font-bold text-muted transition-colors active:bg-accent active:text-accent-ink"
          >
            {HUNGER_LABEL[level]}
          </button>
        ))}
      </div>
      <p
        className={cn(
          "text-[0.7rem] leading-snug",
          entries.length && phase === "bulk" ? "text-warn" : "text-faint",
        )}
      >
        {hungerNote(entries, phase)}
      </p>
      {entries.length > 0 && (
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entries.map((h) => (
            <button
              key={h.at}
              type="button"
              onClick={() => onRemove(h.at)}
              aria-label={`Remove ${HUNGER_LABEL[h.level]} logged at ${new Date(h.at).toLocaleTimeString()}`}
              className="flex h-7 items-center gap-1.5 rounded-full bg-surface-2 px-2.5 text-[0.65rem] font-bold text-muted"
            >
              {HUNGER_LABEL[h.level]}
              <span className="text-faint">
                {new Date(h.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
              </span>
              <X className="size-3 text-faint" />
            </button>
          ))}
        </div>
      )}
    </Card>
  );
}

function RepeatMeal({ meal }: { meal: string }) {
  const nutrition = useSoma((s) => s.nutrition);
  const activeDate = useSoma((s) => s.activeDate);
  const addFood = useSoma((s) => s.addFood);

  const from = lastMealDate(nutrition, meal, activeDate);
  const items = from ? mealItems(nutrition, from, meal) : [];
  if (!from || items.length === 0) {
    return <div className="py-2 text-center text-xs text-faint">Nothing logged</div>;
  }

  const kcal = Math.round(items.reduce((a, i) => a + i.cals, 0));
  const label = from === shiftDate(activeDate, -1) ? "yesterday's" : `${from}'s`;
  return (
    <div className="py-1 text-center">
      <div className="mb-1.5 text-xs text-faint">Nothing logged</div>
      <button
        type="button"
        onClick={() => {
          // Copied, not referenced: editing today's portion must not rewrite
          // what was eaten on the day it came from.
          for (const item of items) addFood(copyForToday(item, meal));
          tapLight();
          toast.success(`Copied ${label} ${meal.toLowerCase()}`);
        }}
        className="rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-bold text-accent-text"
      >
        Copy {label} {meal.toLowerCase()} · {items.length} item{items.length === 1 ? "" : "s"} · {kcal} kcal
      </button>
    </div>
  );
}

/**
 * Copy yesterday's version of this meal onto the day you are looking at.
 *
 * RepeatMeal covers an empty, open card. This is the one-tap version for
 * everywhere else: a collapsed card, or a meal you have already started and
 * want to top up with what you had yesterday. It only ever offers the day
 * before — "yesterday's breakfast" is the thing people reach for, and a
 * button that names a date three days back reads as a different action.
 */
function CopyYesterday({ meal }: { meal: string }) {
  const nutrition = useSoma((s) => s.nutrition);
  const activeDate = useSoma((s) => s.activeDate);
  const addFood = useSoma((s) => s.addFood);

  const yesterday = shiftDate(activeDate, -1);
  const items = mealItems(nutrition, yesterday, meal);
  if (items.length === 0) return null;
  // Already copied (or eaten the same again): the offer goes, so a second
  // tap cannot quietly double the meal.
  const today = nutrition[activeDate];
  const have = new Set(
    [...(today?.items ?? []), ...(today?.planned ?? [])]
      .filter((i) => (i.meal || "Snacks") === meal)
      .map((i) => i.name),
  );
  if (items.every((i) => have.has(i.name))) return null;

  const kcal = Math.round(items.reduce((a, i) => a + i.cals, 0));
  return (
    <button
      type="button"
      onClick={() => {
        for (const item of items) addFood(copyForToday(item, meal));
        tapLight();
        toast.success(`Copied yesterday's ${meal.toLowerCase()}`);
      }}
      className="mt-2 flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-3 py-1.5 text-xs font-bold text-accent-text"
    >
      <History className="size-3.5" />
      Copy yesterday · {items.length} item{items.length === 1 ? "" : "s"} · {kcal} kcal
    </button>
  );
}

function clockOf(ms: number): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
}

function FoodRow({
  item, onEdit, held, dragHandlers, planned,
}: {
  item: FoodItem;
  onEdit: () => void;
  held?: boolean;
  dragHandlers?: { onPointerDown: (e: React.PointerEvent) => void };
  /** On the plan, not eaten. Greyed, and counted by nothing. */
  planned?: boolean;
}) {
  // The whole row opens the editor: correcting a portion is far more common
  // than deleting, and delete lives inside the editor anyway. A press and hold
  // picks it up instead, so a tap and a drag stay distinct.
  return (
    <button
      type="button"
      onClick={onEdit}
      {...dragHandlers}
      // pan-y so the diary still scrolls normally. The "none" half cannot
      // stop the gesture already in flight — touch-action is latched when a
      // gesture begins — so the touchmove listener in lib/use-long-press-move.ts
      // is what actually keeps the page still under a held row.
      style={{ touchAction: held ? "none" : "pan-y" }}
      className={cn(
        "flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left transition-[colors,transform]",
        held
          ? "scale-[1.02] border-accent bg-accent/15 shadow-lg"
          : planned
            // Dashed, because the row is a placeholder for a decision not yet
            // made. A solid border at reduced opacity just reads as a bug.
            ? "border-dashed border-border bg-surface-2/50"
            : "border-border bg-surface-2",
      )}
    >
      <div className="min-w-0 flex-1">
        <div className={cn("truncate text-sm font-bold", planned && "text-muted")}>
          {item.name}
        </div>
        <div className="text-[0.7rem] text-faint">
          {item.serving}
          {item.unit}
          {item.waterMl ? <span className="text-info"> · {item.waterMl} ml water</span> : null}
          {item.eatenAt ? (
            <span className="text-emerald-400/80"> · eaten {clockOf(item.eatenAt)}</span>
          ) : item.loggedAt ? (
            <span> · logged {clockOf(item.loggedAt)} — swipe right once eaten</span>
          ) : null}
        </div>
        <MacroStrip
          className="mt-1"
          cals={item.cals}
          p={item.p}
          c={item.c}
          f={item.f}
          dim={planned}
        />
      </div>
      {item.eatenAt ? <Lock className="size-4 shrink-0 text-faint" /> : <Pencil className="size-4 shrink-0 text-faint" />}
    </button>
  );
}

/**
 * What the plan adds up to, and what to change about it.
 *
 * The point of planning food is to find out BEFORE you eat it that the day
 * does not work. So this card leads with where the day lands if the whole plan
 * happens, and then says what to do about it in one sentence — which item to
 * cut, by how many grams, and what to add back. The arithmetic is in
 * lib/rebalance.ts, where it is tested; nothing here invents a figure.
 */
function PlanCard({
  planned, totals, goals, goalCals, onConfirmAll,
}: {
  planned: FoodItem[];
  totals: { cals: number; p: number; c: number; f: number };
  goals: Goals;
  goalCals: number;
  onConfirmAll: () => void;
}) {
  const customFoods = useSoma((s) => s.customFoods);
  const library = useMemo(() => composeLibrary(customFoods), [customFoods]);
  const eatenAsItems = useMemo(
    () => [{ name: "eaten", serving: 1, unit: "x", ...totals } as unknown as FoodItem],
    [totals],
  );
  const advice = useMemo(
    () => rebalance(eatenAsItems, planned, goals, library),
    [eatenAsItems, planned, goals, library],
  );

  if (!planned.length) return null;

  const p = advice.projected;
  const rows: { label: string; value: number; target: number }[] = [
    { label: "Calories", value: p.cals, target: goalCals },
    { label: "Protein", value: p.p, target: goals.protein },
    { label: "Carbs", value: p.c, target: goals.carbs },
    { label: "Fat", value: p.f, target: goals.fat },
  ];

  return (
    <Card>
      <div className="mb-2 flex items-center justify-between gap-2">
        <CardTitle className="mb-0">
          If you eat the plan · {planned.length} item{planned.length === 1 ? "" : "s"}
        </CardTitle>
        <button
          type="button"
          onClick={onConfirmAll}
          className="shrink-0 rounded-full bg-accent px-3 py-1.5 text-[0.7rem] font-extrabold text-accent-ink"
        >
          Ate it all
        </button>
      </div>

      <div className="space-y-1">
        {rows.map((r) => {
          const over = r.target > 0 && r.value > r.target * 1.05;
          const under = r.target > 0 && r.value < r.target * 0.9;
          return (
            <div key={r.label} className="flex items-baseline justify-between gap-2 text-xs">
              <span className="text-muted">{r.label}</span>
              <span className="tabular">
                <span className={cn("font-bold", over && "text-danger", under && "text-warn")}>
                  {Math.round(r.value)}
                </span>
                <span className="text-faint">/{Math.round(r.target)}</span>
              </span>
            </div>
          );
        })}
      </div>

      <p className="mt-2 border-t border-border pt-2 text-[0.72rem] font-bold leading-snug">
        {advice.note}
      </p>
      {advice.cut && (
        <p className="mt-1 text-[0.66rem] leading-snug text-faint">
          That also removes {advice.cut.costs.p}g protein and {advice.cut.costs.cals} kcal
          {advice.add
            ? `; the ${advice.add.grams}g of ${advice.add.name.toLowerCase()} puts back ${advice.add.gives.p}g protein for ${advice.add.gives.f}g fat.`
            : "."}
        </p>
      )}
    </Card>
  );
}

/**
 * "Here is today, out of what you already have."
 *
 * The question you actually have at 7am with the fridge open. It builds a plan
 * rather than logging one — nothing counts until you have swiped each row to
 * say you ate it — and every line comes from stock, because a plan that opens
 * with 200g of salmon you would have to go and buy is a shopping list
 * pretending to be breakfast. The fitting is in lib/meal-suggest.ts.
 */
function SuggestFromPantry({ meal, target }: { meal: string; target: string }) {
  const pantry = useSoma((s) => s.pantry);
  const customFoods = useSoma((s) => s.customFoods);
  const nutrition = useSoma((s) => s.nutrition);
  const activeDate = useSoma((s) => s.activeDate);
  const planFood = useSoma((s) => s.planFood);
  const [days, setDays] = useState(1);
  const size = useWidgetSize();

  const library = useMemo(() => composeLibrary(customFoods), [customFoods]);
  const day = nutrition[activeDate];
  const goals = day?.goals ?? DEFAULT_GOALS;

  const suggestion = useMemo(
    () => suggestDay(pantry, library, goals, day?.items ?? [], meal),
    [pantry, library, goals, day?.items, meal],
  );

  /**
   * The same fitting, carried across several days.
   *
   * One cupboard has to pay for all of them, so each day is fitted against
   * what the days before it left behind — see suggestWeek. Which makes the
   * shortfall the useful output: when the food runs out on Thursday, that is
   * the shopping list arriving three days early.
   */
  const week = useMemo(
    () => (days > 1 ? suggestWeek(pantry, library, goals, nextDates(target, days), meal) : null),
    [days, pantry, library, goals, target, meal],
  );

  // Nothing tracked at all: this card would be a permanent advert for a
  // feature the user has not set up, on the screen they use most.
  if (!pantry.length) return null;

  const planned = day?.planned ?? [];
  const already = planned.length > 0;

  if (isGlance(size)) {
    return (
      <Glance
        size={size}
        spec={{
          label: "From the cupboard",
          short: "Cupboard",
          color: "#30d158",
          value: suggestion.items.length ? String(suggestion.items.length) : null,
          unit: suggestion.items.length === 1 ? "food fits" : "foods fit",
          sub: suggestion.note,
          lines: suggestion.items.map((it) => ({ text: it.name, value: `${Math.round(it.cals)}` })),
          empty: suggestion.note || "Nothing in the cupboard fits",
          emptyShort: "Nothing",
        }}
      />
    );
  }

  return (
    <Card>
      <CardTitle>From the cupboard</CardTitle>

      {/* One day or several. A week is where the cupboard's limits show up,
          which is the whole reason to look at more than today. */}
      <div className="mb-2 flex gap-1" data-no-swipe-nav>
        {[1, 3, 7].map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => setDays(n)}
            className={cn(
              "h-8 flex-1 rounded-lg border text-[0.7rem] font-bold",
              days === n ? "border-accent bg-accent text-accent-ink" : "border-border bg-surface-2",
            )}
          >
            {n === 1 ? "Today" : `${n} days`}
          </button>
        ))}
      </div>

      <p className="mb-2 text-[0.72rem] leading-snug text-muted">
        {week ? week.note : suggestion.note}
      </p>

      {week ? (
        <div className="mb-2 space-y-2">
          {week.days.map((d) => (
            <div key={d.date}>
              <div className="mb-0.5 flex items-baseline justify-between gap-2">
                <span className="text-[0.62rem] font-bold uppercase tracking-wider text-faint">
                  {new Date(`${d.date}T12:00:00`).toLocaleDateString(undefined, {
                    weekday: "short", day: "numeric", month: "short",
                  })}
                </span>
                <span className="text-[0.62rem] tabular text-faint">
                  {d.items.length ? `${Math.round(d.projected.p)}g P` : "nothing left"}
                </span>
              </div>
              {d.items.map((i) => (
                <div key={i.name} className="flex items-baseline justify-between gap-2 text-xs">
                  <span className="min-w-0 truncate text-muted">{i.name}</span>
                  <span className="shrink-0 tabular font-bold">
                    {i.serving}
                    {i.unit}
                  </span>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
        suggestion.items.length > 0 && (
          <div className="mb-2 space-y-1">
            {suggestion.items.map((i) => (
              <div key={i.name} className="flex items-baseline justify-between gap-2 text-xs">
                <span className="min-w-0 truncate text-muted">{i.name}</span>
                <span className="shrink-0 tabular font-bold">
                  {i.serving}
                  {i.unit}
                  <span className="ml-1.5 text-faint">{i.cals} kcal</span>
                </span>
              </div>
            ))}
          </div>
        )
      )}

      {suggestion.skipped.length > 0 && (
        <p className="mb-2 text-[0.65rem] leading-snug text-faint">
          Not used: {suggestion.skipped.slice(0, 4).join(", ")} — no nutrition figures
          behind {suggestion.skipped.length === 1 ? "it" : "them"} yet, and this does not guess.
        </p>
      )}

      {(week ? week.days.some((d) => d.items.length) : suggestion.items.length > 0) && (
        <button
          type="button"
          onClick={() => {
            let n = 0;
            if (week) {
              for (const d of week.days) {
                for (const item of d.items) {
                  planFood(item, d.date);
                  n++;
                }
              }
            } else {
              for (const item of suggestion.items) planFood(item, target);
              n = suggestion.items.length;
            }
            toast.success(`${n} item${n === 1 ? "" : "s"} on the plan`);
          }}
          className="w-full rounded-xl bg-accent px-3 py-2.5 text-sm font-extrabold text-accent-ink"
        >
          {week
            ? `Plan ${week.days.filter((d) => d.items.length).length} days`
            : already
              ? "Add to the plan"
              : "Put it on the plan"}
        </button>
      )}
    </Card>
  );
}


/**
 * What the training figure is, and how to stop it counting.
 *
 * It earns a sheet because the number appears on the day's target unasked, and
 * a number that moves your calories without explaining itself is the kind of
 * thing that makes people distrust the whole app.
 */
function BurnSheet({
  burn, enabled, onToggle, onClose,
}: {
  burn: { gross: number; net: number; minutes: number; met: number; workMinutes: number };
  enabled: boolean;
  onToggle: (on: boolean) => void;
  onClose: () => void;
}) {
  return (
    <div
      className="fixed inset-0 z-[60] flex flex-col justify-end bg-black/50"
      role="dialog"
      aria-modal="true"
      aria-label="Training calories"
      onClick={onClose}
    >
      <div
        className="soma-expand max-h-[85vh] overflow-y-auto rounded-t-3xl border-t border-border bg-bg px-4 pb-[max(20px,var(--safe-bottom,env(safe-area-inset-bottom)))] pt-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between gap-2">
          <span className="font-display text-base font-extrabold">Today&apos;s training</span>
          <button type="button" onClick={onClose} aria-label="Close">
            <X className="size-5 text-muted" />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-2">
          <Stat label="Billed" value={`${burn.minutes}m`} />
          <Stat label="Under tension" value={`${burn.workMinutes}m`} />
          <Stat label="Cost" value={`${burn.gross} kcal`} />
        </div>

        <p className="mt-3 text-xs leading-relaxed text-muted">
          Of that {burn.gross} kcal, {burn.gross - burn.net} is what you would have
          burned resting through the same {burn.minutes} minutes — and your
          maintenance figure already counts it. Only the remaining{" "}
          <strong className="text-fg">{burn.net} kcal</strong> is training on top of
          simply existing, so that is the only part it is honest to eat back.
        </p>
        <p className="mt-2 text-xs leading-relaxed text-muted">
          Only {burn.workMinutes} of those {burn.minutes} minutes were under tension
          at {burn.met} MET; the rest is standing between sets and is billed as such.
          The clock itself is trusted only as far as the sets bear out, so a session
          left open while you showered and drove home is billed at what was lifted
          rather than at the hours that passed.
        </p>

        <button
          type="button"
          onClick={() => onToggle(!enabled)}
          className="mt-3 flex w-full items-center justify-between gap-3 rounded-2xl border border-border bg-surface-2 px-3 py-3 text-left"
        >
          <span className="min-w-0">
            <span className="block text-sm font-bold">Add it to the day&apos;s target</span>
            <span className="block text-xs text-faint">
              {enabled
                ? "On — today's target includes it."
                : "Off — the figure is shown but not eaten back."}
            </span>
          </span>
          <span
            className={cn(
              "relative h-6 w-11 shrink-0 rounded-full transition-colors",
              enabled ? "bg-accent" : "bg-surface-3",
            )}
          >
            <span
              className={cn(
                "absolute top-0.5 size-5 rounded-full bg-bg transition-all",
                enabled ? "left-[22px]" : "left-0.5",
              )}
            />
          </span>
        </button>

        <p className="mt-2 text-[0.68rem] leading-snug text-faint">
          Turn it off if your calorie target already assumes you train — otherwise
          the training is counted twice, which is the usual reason a cut stalls
          while everything else looks right.
        </p>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2 px-3 py-2 text-center">
      <div className="font-display text-base font-extrabold tabular">{value}</div>
      <div className="text-[0.55rem] font-bold uppercase tracking-wider text-faint">{label}</div>
    </div>
  );
}

/** Any amount of water, in ml or litres — a 330 ml can, a 1.5 L bottle. */
function CustomWater({ onAdd }: { onAdd: (ml: number) => void }) {
  const [amount, setAmount] = useState<number | null>(null);
  const [unit, setUnit] = useState<"ml" | "L">("ml");
  const ml = amount == null ? 0 : Math.round(unit === "L" ? amount * 1000 : amount);
  const ok = ml > 0 && ml <= 10_000;
  const go = (sign: 1 | -1) => {
    if (!ok) return;
    onAdd(sign * ml);
    toast.success(`${sign > 0 ? "+" : "−"}${ml} ml water`);
    setAmount(null);
  };
  return (
    <div className="mt-2 flex items-center gap-2">
      <DecimalInput
        className="h-11 min-w-0 flex-1 text-center tabular"
        value={amount ?? ""}
        placeholder="Custom amount"
        aria-label="Custom water amount"
        onValueChange={(n) => setAmount(n)}
        onKeyDown={(e) => e.key === "Enter" && go(1)}
      />
      <div className="flex h-11 overflow-hidden rounded-xl border border-border text-xs font-bold">
        {(["ml", "L"] as const).map((u) => (
          <button
            key={u}
            type="button"
            onClick={() => setUnit(u)}
            className={cn("px-3", unit === u ? "bg-surface-3 text-fg" : "bg-surface-2 text-muted")}
          >
            {u}
          </button>
        ))}
      </div>
      <Button onClick={() => go(1)} disabled={!ok}>
        Add
      </Button>
      <Button onClick={() => go(-1)} disabled={!ok} aria-label="Remove that amount">
        −
      </Button>
    </div>
  );
}

/**
 * What was logged and when: the day's water changes, newest first, each one
 * removable; then the last seven days' totals.
 */
function WaterHistory({ date, fromFood }: { date: string; fromFood: number }) {
  const nutrition = useSoma((s) => s.nutrition);
  const removeWaterEntry = useSoma((s) => s.removeWaterEntry);
  const day = nutrition[date];
  const log = [...(day?.waterLog ?? [])].reverse();
  const logged = (day?.waterLog ?? []).reduce((a, e) => a + e.ml, 0);
  const earlier = Math.max(0, (day?.water ?? 0) - logged);
  const time = (ms: number) => new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  const week = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(`${date}T12:00:00`);
    d.setDate(d.getDate() - i);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    return { k, d, ml: totalWaterMl(nutrition[k]) };
  });
  const goal = day?.goals?.water || 3500;
  return (
    <div className="mt-3 rounded-xl bg-surface-2 p-3 text-sm">
      <div className="mb-1 text-[0.65rem] font-bold uppercase tracking-wider text-faint">Logged {date}</div>
      {!log.length && !earlier && !fromFood && <p className="py-1 text-muted">Nothing logged yet.</p>}
      {log.map((e) => (
        <div key={e.id} className="flex items-center justify-between border-b border-border py-1.5 last:border-0">
          <span>
            <span className="tabular text-muted">{time(e.at)}</span>{" "}
            <b className={cn("tabular", e.ml < 0 && "text-danger")}>
              {e.ml > 0 ? "+" : "−"}
              {Math.abs(e.ml)} ml
            </b>
            {e.reset && <span className="text-muted"> · reset</span>}
          </span>
          <button
            type="button"
            onClick={() => removeWaterEntry(e.id)}
            aria-label="Undo this entry"
            className="grid size-7 place-items-center rounded-full text-faint"
          >
            <X className="size-3.5" />
          </button>
        </div>
      ))}
      {earlier > 0 && (
        <div className="flex justify-between py-1.5 text-muted">
          <span>Earlier, before history was kept</span>
          <b className="tabular">{earlier} ml</b>
        </div>
      )}
      {fromFood > 0 && (
        <div className="flex justify-between py-1.5 text-muted">
          <span>From drinks in the food log</span>
          <b className="tabular">{fromFood} ml</b>
        </div>
      )}
      <div className="mb-1 mt-3 text-[0.65rem] font-bold uppercase tracking-wider text-faint">Last 7 days</div>
      {week.map(({ k, d, ml }) => (
        <div key={k} className="flex items-center gap-2 py-0.5">
          <span className="w-10 text-xs text-muted">{d.toLocaleDateString([], { weekday: "short" })}</span>
          <span className="h-1.5 flex-1 overflow-hidden rounded-full bg-surface-3">
            <span
              className="block h-full rounded-full"
              style={{ width: `${Math.min(100, (ml / goal) * 100)}%`, background: WATER.from }}
            />
          </span>
          <span className="w-16 text-right text-xs font-bold tabular">{(ml / 1000).toFixed(1)} L</span>
        </div>
      ))}
    </div>
  );
}
