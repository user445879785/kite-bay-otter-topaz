import { useEffect, useMemo, useState } from "react";
import { canChange, canTickOn } from "@/lib/habit-lock";
import { CalendarDays, Camera, Check, ListChecks, Trash2, TrendingDown, TrendingUp } from "lucide-react";
import { toast } from "sonner";
import { HabitPhotoCalendar } from "@/components/HabitPhotoCalendar";
import { MonthMatrix, MonthStrip, YearlyOverview } from "@/components/HabitHeatmap";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { HabitSetupSheet } from "@/components/HabitSetupSheet";
import { SwipeRow } from "@/components/SwipeRow";
import { captureImage, getPhoto, savePhoto } from "@/lib/habit-photos";
import {
  STEP_PRESETS, hasSteps, newStepId, progress, stepCount, targetOf,
} from "@/lib/habit-steps";
import {
  RAMP_PRESETS, bumpSizes, formatAmount, isBuild, rungLabel, status,
} from "@/lib/habit-ramp";
import { addDays, getLocalDateKey, parseLocalDateKey } from "@/lib/soma";
import { Sized, WidgetGrid } from "@/components/WidgetGrid";
import { TopTabs } from "@/components/TopTabs";
import { useSoma } from "@/lib/store";
import { tapLight, tapMedium } from "@/lib/haptics";
import { describeAuto, suggestAuto } from "@/lib/habit-auto";
import { COEF_LABELS, KEEP_AT, activeHabits, coefOf, habitConsistency, habitDayScore, habitStreak, type HabitDayScore } from "@/lib/habit-score";
import { struggling } from "@/lib/habit-resize";
import { cn } from "@/lib/utils";
import { nextHabitColor } from "@/lib/habit-colors";
import type { Habit, HabitRamp, HabitStep } from "@/lib/types";

type HabitTab = "today" | "month" | "year";

const TABS: { id: HabitTab; label: string }[] = [
  { id: "today", label: "Today" },
  { id: "month", label: "Matrix" },
  { id: "year", label: "Year" },
];

export function HabitsView() {
  const habits = useSoma((s) => s.habits);
  const toggleHabit = useSoma((s) => s.toggleHabit);
  const removeHabit = useSoma((s) => s.removeHabit);
  const activeDate = useSoma((s) => s.activeDate);

  const [tab, setTab] = useState<HabitTab>("today");
  const asked = activeHabits(habits, activeDate);
  const doneToday = asked.filter((h) => h.history[activeDate]).length;
  const habitLines = asked.map((h) => ({ text: h.name, done: !!h.history[activeDate], color: h.color }));
  const today = getLocalDateKey(new Date());
  const day = useMemo(() => habitDayScore(habits, activeDate), [habits, activeDate]);
  const streak = useMemo(() => habitStreak(habits, today), [habits, today]);
  const consistency = useMemo(() => habitConsistency(habits, today), [habits, today]);
  const kept = day.score != null && day.score >= KEEP_AT;

  return (
    <WidgetGrid tab="habits">
      <Sized key="header" glance={{
          label: "Consistency",
          short: "Habits",
          value: day.score != null ? `${day.score}%` : `${doneToday}/${asked.length}`,
          sub: `${streak} day streak · ${consistency ?? "–"}% over 30 days`,
          progress: day.score != null ? day.score / 100 : null,
          done: kept,
          lines: habitLines,
          empty: "No habits yet",
        }}>
      <Card className="overflow-hidden bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-accent)_16%,transparent),transparent_55%),var(--color-surface)]">
        <Badge tone="accent">Habits · {activeDate}</Badge>
        <h1 className="mt-2 font-display text-xl font-extrabold tracking-tight">Consistency</h1>
        <div className="mt-3 grid grid-cols-3 gap-2">
          <Stat
            label={activeDate === today ? "Today" : "That day"}
            value={day.score != null ? `${day.score}%` : "–"}
            tone={day.score == null ? undefined : kept ? "good" : "warn"}
          />
          <Stat label="Streak" value={`${streak}d`} sub={`days ≥ ${KEEP_AT}%`} />
          <Stat label="30 days" value={consistency != null ? `${consistency}%` : "–"} sub="average" />
        </div>
        <p className="mt-2 text-xs text-muted">
          {doneToday}/{asked.length} done · weighted by importance
          {day.score != null && !kept && activeDate === today
            ? ` · ${needFor(day)} more to keep the streak`
            : ""}
        </p>
      </Card>
      </Sized>

      <TopTabs key="tabs" tabs={TABS} value={tab} onChange={setTab} />

      <Sized
        key="list"
        glance={{ label: "The habits", short: "Today", lines: habitLines, empty: "No habits yet", emptyShort: "None" }}
      >
      <div className="space-y-3">
      {tab === "today" && <AutoSuggest />}
      {tab === "today" && <TodayPanel />}

      {tab === "month" && (
        <>
          <h2 className="px-1 font-display text-sm font-extrabold">30-Day Activity Matrix</h2>
          {habits.map((h) => (
            <Card key={h.id} className="space-y-3">
              <div className="flex items-center gap-2.5">
                <div
                  className="flex size-9 items-center justify-center rounded-xl text-sm font-extrabold"
                  style={{ background: `${h.color}22`, color: h.color }}
                >
                  {h.name.slice(0, 1).toUpperCase()}
                </div>
                <div className="min-w-0">
                  <h3 className="truncate font-display text-sm font-bold">{h.name}</h3>
                  <p className="text-[0.7rem] text-faint">Only today can be changed</p>
                </div>
              </div>
              <MonthMatrix habit={h} onToggle={(d) => toggleHabit(h.id, d)} />
            </Card>
          ))}
          {habits.length === 0 && (
            <Card className="py-8 text-center text-sm text-faint">No habits yet.</Card>
          )}
        </>
      )}

      {tab === "year" && (
        <>
          <h2 className="px-1 font-display text-sm font-extrabold">Yearly Overview</h2>
          <YearlyOverview habits={habits} />
        </>
      )}

      </div>
      </Sized>

      <Sized key="new" glance={{ label: "New habit", short: "New", empty: "Tap to add a habit", emptyShort: "Add" }}>
      <Card>
        <CardTitle>New habit</CardTitle>
        <NewHabitBody />

        {habits.length > 0 && (
          <div className="mt-3 flex flex-wrap gap-1.5">
            {habits.map((h) => (
              <button
                key={h.id}
                type="button"
                onClick={() => removeHabit(h.id)}
                className="flex items-center gap-1 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[0.7rem] font-semibold text-muted"
              >
                <Trash2 className="size-3 text-danger" />
                <span className="max-w-28 truncate">{h.name}</span>
              </button>
            ))}
          </div>
        )}
      </Card>
      </Sized>
    </WidgetGrid>
  );
}

function TodayPanel() {
  const everyHabit = useSoma((s) => s.habits);
  const toggleHabit = useSoma((s) => s.toggleHabit);
  const bumpHabitStep = useSoma((s) => s.bumpHabitStep);
  const setHabitSteps = useSoma((s) => s.setHabitSteps);
  const setHabitRamp = useSoma((s) => s.setHabitRamp);
  const logHabitAmount = useSoma((s) => s.logHabitAmount);
  const removeHabit = useSoma((s) => s.removeHabit);
  const setHabitSeconds = useSoma((s) => s.setHabitSeconds);
  const setHabitCoef = useSoma((s) => s.setHabitCoef);
  const setHabitAuto = useSoma((s) => s.setHabitAuto);
  const restoreHabit = useSoma((s) => s.restoreHabit);
  const activeDate = useSoma((s) => s.activeDate);
  const today = parseLocalDateKey(activeDate);
  const habits = useMemo(() => activeHabits(everyHabit, activeDate), [everyHabit, activeDate]);

  // Which habit's photo calendar is open, and today's thumbnails.
  const [calendarFor, setCalendarFor] = useState<Habit | null>(null);
  const [setupFor, setSetupFor] = useState<Habit | null>(null);
  const [shots, setShots] = useState<Map<string, string>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [reload, setReload] = useState(0);
  const [swiped, setSwiped] = useState<string | null>(null);

  // Today's photo per habit, so a captured moment shows on the card itself
  // rather than only inside the calendar. URLs are revoked in the cleanup,
  // never mid-render: revoking a URL the browser is still fetching leaves a
  // blank tile.
  useEffect(() => {
    let alive = true;
    const created: string[] = [];

    void (async () => {
      const next = new Map<string, string>();
      for (const h of habits) {
        const p = await getPhoto(h.id, activeDate);
        if (!p) continue;
        const u = URL.createObjectURL(p.thumb);
        created.push(u);
        next.set(h.id, u);
      }
      if (alive) setShots(next);
      else for (const u of created) URL.revokeObjectURL(u);
    })();

    return () => {
      alive = false;
      for (const u of created) URL.revokeObjectURL(u);
    };
  }, [habits, activeDate, reload]);

  /**
   * Capture now. Ticking the habit as well is the point: you photograph the
   * moment because it happened, so making that a second tap would be busywork.
   *
   * A habit with a checklist is the exception. A photo is evidence of one
   * moment, and ticking every step off the back of it would mark a routine
   * finished on the strength of its first item.
   */
  const captureNow = async (h: Habit) => {
    const file = await captureImage();
    if (!file) return;
    setBusy(h.id);
    try {
      await savePhoto(h.id, activeDate, file);
      if (!hasSteps(h) && !h.history[activeDate]) toggleHabit(h.id, activeDate);
      setReload((k) => k + 1);
      toast.success("Captured " + h.name);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save that photo.");
    } finally {
      setBusy(null);
    }
  };

  if (!habits.length) {
    return <Card className="py-8 text-center text-sm text-faint">No habits yet.</Card>;
  }

  return (
    <>
      {habits.map((h) => {
        // Streak of consecutive completed days ending today, or yesterday if
        // today is not ticked yet — an untouched today should not read as a
        // broken streak before the day is over.
        let streak = 0;
        let cursor = h.history[activeDate] ? today : addDays(today, -1);
        while (h.history[getLocalDateKey(cursor)] === true) {
          streak++;
          cursor = addDays(cursor, -1);
        }

        const week = Array.from({ length: 7 }, (_, i) => {
          const key = getLocalDateKey(addDays(today, -(6 - i)));
          return { key, done: !!h.history[key] };
        });
        const weekDone = week.filter((d) => d.done).length;
        const done = !!h.history[activeDate];
        const steps = h.steps ?? [];
        const list = progress(h, activeDate);
        const ramp = h.ramp ? status(h.ramp, activeDate, h.amountLog) : null;

        return (
          // Swipe left for Edit and Delete, the same tray every other list in
          // the app uses. Habits were the one list with no way to remove one
          // at all — a habit you have stopped keeping sat there forever,
          // dragging its own "0/7 this week" across the page.
          //
          // The card holds a month strip, a checklist and three round buttons,
          // and the swipe has to lose to all of them: use-swipe-action only
          // takes the gesture once it is clearly horizontal, so a finger
          // moving down the page still scrolls and a tap still taps.
          <SwipeRow
            key={h.id}
            id={h.id}
            openId={swiped}
            setOpenId={setSwiped}
            editLabel="Set up"
            onEdit={() => setSetupFor(h)}
            onDelete={() => {
              const idx = everyHabit.findIndex((x) => x.id === h.id);
              removeHabit(h.id);
              toast.success(`${h.name} removed`, {
                // The whole habit goes back, history and all: a mis-swipe must
                // not cost a streak someone has been keeping for months.
                action: { label: "Undo", onClick: () => restoreHabit(idx, h) },
              });
            }}
          >
          <Card className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              {shots.get(h.id) && (
                <button
                  type="button"
                  onClick={() => setCalendarFor(h)}
                  className="size-11 shrink-0 overflow-hidden rounded-xl border border-accent"
                  aria-label={"Today's photo for " + h.name}
                >
                  <img src={shots.get(h.id)} alt="" className="size-full object-cover" />
                </button>
              )}
              <div className="min-w-0 flex-1">
                {/* The name is the way into the checklist. A fourth round button
                    up here would not fit on a phone, and every habit needs the
                    route in — including the ones that have no steps yet. */}
                <button
                  type="button"
                  onClick={() => setSetupFor(h)}
                  className="flex min-w-0 items-center gap-1.5 text-left"
                  aria-label={`Set up ${h.name}`}
                >
                  <span className="truncate font-display text-sm font-bold">{h.name}</span>
                  <ListChecks
                    className={cn(
                      "size-3.5 shrink-0",
                      steps.length || h.ramp ? "text-accent" : "text-faint",
                    )}
                  />
                </button>
                <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
                  <span
                    className="rounded-full border border-border px-1.5 py-0.5 text-[0.62rem] font-extrabold tabular text-muted"
                    title={COEF_LABELS[coefOf(h)]}
                  >
                    ×{coefOf(h)}
                  </span>
                  {h.auto && (
                    <span className="rounded-full bg-accent/15 px-1.5 py-0.5 text-[0.62rem] font-extrabold text-accent-text">
                      ⚡ {describeAuto(h.auto)}
                    </span>
                  )}
                  {streak > 0 && <Badge tone="accent">{streak} day streak</Badge>}
                  <span className="text-[0.7rem] text-faint">
                    {weekDone}/{h.goalDaysPerWeek} this week
                  </span>
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setCalendarFor(h)}
                  className="flex size-11 items-center justify-center rounded-full border border-border bg-surface-2 text-muted transition-transform active:scale-90"
                  aria-label={"Photo calendar for " + h.name}
                >
                  <CalendarDays className="size-5" />
                </button>
                <button
                  type="button"
                  disabled={busy === h.id}
                  onClick={() => void captureNow(h)}
                  className="flex size-11 items-center justify-center rounded-full border border-border bg-surface-2 text-muted transition-transform active:scale-90 disabled:opacity-40"
                  aria-label={"Capture photo for " + h.name}
                >
                  <Camera className="size-5" />
                </button>
                {/* With a checklist this reads the steps rather than setting
                    the day: the fraction IS the state. Pressing it is the "all
                    of it, now" shortcut, and it fills every step in so the card
                    never claims more than the steps say. */}
                <button
                  type="button"
                  disabled={!canChange(done, activeDate)}
                  onClick={() => {
                    toggleHabit(h.id);
                    if (!done) tapMedium();
                    else tapLight();
                  }}
                  className={cn(
                    "flex size-11 items-center justify-center rounded-full border transition-transform active:scale-90 disabled:opacity-40",
                    done
                      ? "border-accent bg-accent text-accent-ink"
                      : steps.length && list.done > 0
                        ? "border-accent/60 bg-accent-soft text-accent-text"
                        : "border-border bg-surface-2 text-faint",
                  )}
                  aria-label={
                    steps.length
                      ? `${list.done} of ${list.total} steps done. ${done ? "Clear them all" : "Mark them all done"}`
                      : done
                        ? "Uncheck habit"
                        : "Complete habit"
                  }
                >
                  {steps.length && !done ? (
                    <span className="text-xs font-extrabold tabular">
                      {list.done}/{list.total}
                    </span>
                  ) : (
                    <Check className="size-5" />
                  )}
                </button>
              </div>
            </div>
            {h.ramp && ramp && (
              <RampRow
                habit={h}
                ramp={h.ramp}
                state={ramp}
                onLog={(v: number | null) => logHabitAmount(h.id, v, activeDate)}
              />
            )}

            {steps.length > 0 && (
              <div className="space-y-1">
                {steps.map((st) => {
                  const target = targetOf(st);
                  const n = stepCount(h, activeDate, st.id);
                  const stepIsDone = n >= target;
                  return (
                    <button
                      key={st.id}
                      type="button"
                      disabled={!canTickOn(activeDate)}
                      onClick={() => bumpHabitStep(h.id, st.id)}
                      className={cn(
                        "flex w-full items-center gap-2.5 rounded-xl border px-2.5 py-2 text-left transition-colors active:scale-[0.99]",
                        stepIsDone
                          ? "border-accent/40 bg-accent-soft"
                          : "border-border bg-surface-2",
                      )}
                      aria-label={
                        target > 1
                          ? `${st.name}, ${n} of ${target} done. Tap for one more.`
                          : stepIsDone
                            ? `${st.name} done. Tap to undo.`
                            : `${st.name}. Tap when done.`
                      }
                    >
                      <span
                        className={cn(
                          "flex size-5 shrink-0 items-center justify-center rounded-md border",
                          stepIsDone
                            ? "border-accent bg-accent text-accent-ink"
                            : "border-border-strong text-transparent",
                        )}
                      >
                        <Check className="size-3.5" strokeWidth={3.5} />
                      </span>
                      <span
                        className={cn(
                          "min-w-0 flex-1 truncate text-xs font-bold",
                          stepIsDone && "text-muted line-through",
                        )}
                      >
                        {st.name}
                      </span>
                      {target > 1 && (
                        <span
                          className={cn(
                            "shrink-0 text-[0.7rem] font-extrabold tabular",
                            stepIsDone ? "text-accent-text" : "text-faint",
                          )}
                        >
                          {n}/{target}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            )}

            {/* Thirty days rather than seven, in the same strip height: a week
                of bars said almost nothing, and this fits the month into the
                space the week already occupied. Lit by streak, so a run
                brightens and breaking it drops back to the floor. */}
            <MonthStrip habit={h} onToggle={(d) => toggleHabit(h.id, d)} />
          </Card>
          </SwipeRow>
        );
      })}

      {setupFor && (
        <HabitSetupSheet
          habit={habits.find((h) => h.id === setupFor.id) ?? setupFor}
          onClose={() => setSetupFor(null)}
          onSaveSteps={(next: HabitStep[]) => setHabitSteps(setupFor.id, next)}
          onSaveRamp={(next: HabitRamp | null) => setHabitRamp(setupFor.id, next)}
          onSaveSeconds={(next) => setHabitSeconds(setupFor.id, next)}
          onSaveCoef={(next) => setHabitCoef(setupFor.id, next)}
          onSaveAuto={(next) => setHabitAuto(setupFor.id, next)}
        />
      )}

      {calendarFor && (
        <HabitPhotoCalendar
          habit={habits.find((h) => h.id === calendarFor.id) ?? calendarFor}
          onClose={() => {
            setCalendarFor(null);
            setReload((k) => k + 1);
          }}
        />
      )}
    </>
  );
}

/**
 * Month calendar for one habit, with each day's photo as its cell background.
 * Tapping a day opens a sheet where it can be ticked or photographed — the
 * "capture the moment" half of the plugin's habit tracker.
 */

/**
 * Today's rung, and the fastest way to answer it.
 *
 * The number leads, because on a ramp "what does today ask for" is the only
 * question — a tick tells you nothing when the bar moved this morning. The
 * buttons add rather than set: you log minutes as they happen, not once at
 * midnight when you are trying to remember.
 */
export function RampRow({
  habit, ramp, state, onLog,
}: {
  habit: Habit;
  ramp: HabitRamp;
  state: ReturnType<typeof status>;
  onLog: (value: number | null) => void;
}) {
  const building = isBuild(ramp);
  const soFar = state.logged ?? 0;

  return (
    <div
      className={cn(
        "rounded-2xl border px-3 py-2.5",
        state.done ? "border-accent/40 bg-accent-soft" : "border-border bg-surface-2",
      )}
    >
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-[0.6rem] font-bold uppercase tracking-wider text-faint">
          {building ? "Today, at least" : "Today, at most"}
        </span>
        <span className="text-[0.6rem] font-bold tabular text-faint">
          {state.finished
            ? "Finished"
            : `${state.earned}/${state.total} ${building ? "climbed" : "cut"}`}
        </span>
      </div>

      <div className="mt-0.5 flex items-baseline justify-between gap-2">
        <span className="font-display text-lg font-extrabold">
          {rungLabel(ramp, state.rung)}
        </span>
        <span
          className={cn(
            "text-sm font-extrabold tabular",
            state.logged === undefined
              ? "text-faint"
              : state.done
                ? "text-accent-text"
                : "text-warn",
          )}
        >
          {state.logged === undefined ? "—" : formatAmount(soFar, ramp.unit)}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap gap-1.5">
        {bumpSizes(ramp.unit).map((n) => (
          <button
            key={n}
            type="button"
            onClick={() => onLog(soFar + n)}
            className="h-8 min-w-12 rounded-full border border-border bg-surface-3 px-2.5 text-xs font-bold tabular"
            aria-label={`Add ${formatAmount(n, ramp.unit)} to ${habit.name}`}
          >
            +{ramp.unit === "count" ? n : formatAmount(n, ramp.unit).replace(/ pages?$/, "")}
          </button>
        ))}
        <button
          type="button"
          onClick={() => onLog(state.rung)}
          className="h-8 rounded-full border border-border bg-surface-3 px-3 text-xs font-bold"
        >
          {building ? "Hit it" : "Stayed under"}
        </button>
        {state.logged !== undefined && (
          <button
            type="button"
            onClick={() => onLog(null)}
            className="h-8 rounded-full px-3 text-xs font-bold text-faint"
          >
            Clear
          </button>
        )}
      </div>
    </div>
  );
}

export function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "good" | "warn" }) {
  return (
    <div className="rounded-2xl bg-surface-2/70 px-3 py-2">
      <div className="text-[0.6rem] font-bold uppercase tracking-wider text-faint">{label}</div>
      <div
        className={cn(
          "font-display text-xl font-extrabold tabular",
          tone === "good" && "text-accent",
          tone === "warn" && "text-warn",
        )}
      >
        {value}
      </div>
      {sub && <div className="text-[0.62rem] text-faint">{sub}</div>}
    </div>
  );
}

/** The unticked habits, heaviest first, that would carry today past the bar. */
export function needFor(day: HabitDayScore): string {
  const open = day.rows.filter((r) => !r.done).sort((a, b) => b.coef - a.coef);
  let earned = day.earned;
  const names: string[] = [];
  for (const r of open) {
    if (day.possible && (earned / day.possible) * 100 >= KEEP_AT) break;
    earned += r.coef;
    names.push(r.name);
  }
  return names.join(", ");
}

/**
 * The name box, with its own state. Held up in HabitsView it redrew every
 * habit card and heatmap on each letter typed.
 */
export function NewHabitField({ onAdd }: { onAdd: (name: string) => void }) {
  const [name, setName] = useState("");
  const add = () => {
    if (!name.trim()) return;
    onAdd(name.trim());
    setName("");
  };
  return (
    <div className="flex gap-2">
      <Input
        value={name}
        onChange={(e) => setName(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && add()}
        placeholder="e.g. Walk 8k steps"
      />
      <Button variant="primary" onClick={add}>
        Add
      </Button>
    </div>
  );
}

/**
 * Habits whose names say what SOMA already measures — "Train", "Hit
 * protein", "Hydrate" — offered their rule in one tap.
 */
export function AutoSuggest() {
  const habits = useSoma((s) => s.habits);
  const setHabitAuto = useSoma((s) => s.setHabitAuto);
  const offers = habits
    .filter((h) => !h.auto)
    .map((h) => ({ h, rule: suggestAuto(h.name) }))
    .filter((o): o is { h: Habit; rule: NonNullable<ReturnType<typeof suggestAuto>> } => !!o.rule);
  if (!offers.length) return null;
  return (
    <Card className="border-accent/30 bg-accent/5">
      <div className="text-sm font-extrabold">⚡ {offers.length} {offers.length === 1 ? "habit" : "habits"} can tick themselves</div>
      <ul className="mt-1.5 space-y-0.5 text-xs text-muted">
        {offers.map(({ h, rule }) => (
          <li key={h.id}>
            <b className="text-fg">{h.name}</b> — when {describeAuto(rule).toLowerCase()}
          </li>
        ))}
      </ul>
      <Button
        variant="primary"
        className="mt-3 w-full"
        onClick={() => {
          for (const { h, rule } of offers) setHabitAuto(h.id, rule);
          toast.success("Done — they tick themselves from now on");
        }}
      >
        Turn on
      </Button>
    </Card>
  );
}

/** The name box plus the one-tap checklist and ramp presets. */
export function NewHabitBody({ onAdded }: { onAdded?: () => void }) {
  const habits = useSoma((s) => s.habits);
  const addHabit = useSoma((s) => s.addHabit);
  const activeDate = useSoma((s) => s.activeDate);
  const shaky = useMemo(() => struggling(habits, getLocalDateKey(new Date())), [habits]);
  return (
    <>
        {shaky.length > 0 && (
          <p className="mb-3 rounded-2xl bg-surface-2 px-3.5 py-3 text-xs leading-relaxed text-muted">
            <b className="text-fg">{shaky[0]!.habit.name}</b> got done {shaky[0]!.form.done} of the last{" "}
            {shaky[0]!.form.known} days
            {shaky.length > 1 ? `, and ${shaky.length - 1} more ${shaky.length === 2 ? "is" : "are"} shaky too` : ""}.
            Steadying what you have usually beats adding another.
          </p>
        )}
        <NewHabitField
          onAdd={(n) => {
            addHabit({ name: n, desc: "", color: nextHabitColor(habits), goalDaysPerWeek: 7 });
            onAdded?.();
          }}
        />
        {/* The two checklists everyone writes out by hand, and both are exactly
            what steps are for. One tap rather than six. */}
        <div className="mt-3 flex flex-wrap gap-1.5">
          {STEP_PRESETS.filter(
            (t) => !habits.some((h) => h.name.trim().toLowerCase() === t.name.toLowerCase()),
          ).map((t) => (
            <button
              key={t.name}
              type="button"
              onClick={() => {
                addHabit({
                  name: t.name,
                  desc: t.desc,
                  color: t.color,
                  goalDaysPerWeek: 7,
                  steps: t.steps.map((x) => ({ ...x, id: newStepId() })),
                });
                toast.success(`Added ${t.name} with ${t.steps.length} steps`);
                onAdded?.();
              }}
              className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[0.7rem] font-bold text-muted"
            >
              <ListChecks className="size-3.5" style={{ color: t.color }} />
              {t.name}
            </button>
          ))}
          {RAMP_PRESETS.filter(
            (t) => !habits.some((h) => h.name.trim().toLowerCase() === t.name.toLowerCase()),
          ).map((t) => (
            <button
              key={t.name}
              type="button"
              onClick={() => {
                addHabit({
                  name: t.name,
                  desc: t.desc,
                  color: t.color,
                  goalDaysPerWeek: 7,
                  ramp: { ...t.ramp, from: activeDate },
                });
                toast.success(`${t.name}: ${t.desc.toLowerCase()}`);
                onAdded?.();
              }}
              className="flex items-center gap-1.5 rounded-full border border-border bg-surface-2 px-2.5 py-1 text-[0.7rem] font-bold text-muted"
            >
              {t.ramp.target >= t.ramp.start ? (
                <TrendingUp className="size-3.5" style={{ color: t.color }} />
              ) : (
                <TrendingDown className="size-3.5" style={{ color: t.color }} />
              )}
              {t.name}
            </button>
          ))}
        </div>

    </>
  );
}
