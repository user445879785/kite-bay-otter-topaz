import { useEffect, useMemo, useRef, useState } from "react";
import { formatRest, restProgress, secondsLeft } from "@/lib/rest-timer";
import { agoLabel, lastTimeFor, summarise } from "@/lib/last-time";
import { perHand, transferFor } from "@/lib/strength-transfer";
import { useDayDraft } from "@/lib/use-day-draft";
import { useRestTimer } from "@/lib/use-rest-timer";
import { Brain, Check, Link2, Plus, Redo2, Search, Timer, Trash2, Undo2, X } from "lucide-react";
import { toast } from "sonner";
import { PlateLoading } from "@/components/PlateLoading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardTitle } from "@/components/ui/card";
import { ExerciseIcon } from "@/components/ExerciseIcon";
import { DecimalInput } from "@/components/ui/decimal-input";
import { Input } from "@/components/ui/input";
import { playChime, burstConfetti } from "@/lib/audio";
import { readinessWithActivity, smartBrief } from "@/lib/smart-training";
import { SmartTrainingCard } from "@/components/SmartTrainingCard";
import { SomaIntelligenceEngine, getLocalDateKey } from "@/lib/soma";
import { Sized, WidgetGrid } from "@/components/WidgetGrid";
import { useSoma } from "@/lib/store";
import { SetQualitySheet } from "@/components/SetQualitySheet";
import { ExerciseWrapSheet } from "@/components/ExerciseWrapSheet";
import { isEmptyWrap, wrapSummary } from "@/lib/training-feedback";
import { isGenuineFailure } from "@/lib/set-quality";
import { failureFromQuality, readinessWithSleepDebt, rpeFromQuality, rpeLabel } from "@/lib/autoregulate";
import { applyGoal } from "@/lib/goal-mode";
import { currentDebt } from "@/lib/sleep-debt";
import { rateExerciseInstance, rateSession, rateSet, ratingTone } from "@/lib/stimulus";
import { tapMedium, tapSuccess } from "@/lib/haptics";
import { cn } from "@/lib/utils";
import { isRestSplit } from "@/lib/programs";
import { sessionBurn } from "@/lib/training-burn";
import { latestWeight } from "@/lib/rings";
import type { SessionExercise } from "@/lib/types";
import { WorkoutTimeCard } from "@/components/WorkoutTimeCard";
import { StrengthCard } from "@/components/StrengthCard";
import { VariantPicker } from "@/components/VariantPicker";
import { liftName, variantsOf } from "@/lib/exercise-variants";
import { totalSleepHours } from "@/lib/naps";

const SUPERSET_COLOR: Record<string, string> = {
  A: "var(--color-accent)",
  B: "var(--color-info)",
  C: "var(--color-good)",
  D: "var(--color-warn)",
};

/**
 * Owns the calendar so every branch of the view can reach it.
 *
 * WorkoutViewInner returns early for a past date and for the saved-session
 * summary, and the calendar used to be mounted only in the third, main return.
 * The swipe flipped the state and nothing appeared, because the branch that
 * would have rendered it was never reached. Hoisting it here fixes that for
 * all three, and keeps the gesture alive on those screens too.
 */
export function WorkoutView() {
  const live = useSoma((s) => s.live);
  const settings = useSoma((s) => s.settings);
  const history = useSoma((s) => s.history);
  const nutrition = useSoma((s) => s.nutrition);
  // The same burn the Burned ring uses (lib/training-burn.ts), worked out
  // from the session rather than the figure stored when it was saved, which
  // came from an older formula and disagreed with the ring.
  const bodyweight = useMemo(() => latestWeight(nutrition), [nutrition]);
  const activeDate = useSoma((s) => s.activeDate);
  // Declared here rather than further down: the readiness drafts below read it
  // inside a closure that runs during this same render, and a const referenced
  // before its declaration throws rather than reading undefined.
  const day = nutrition[activeDate] || {};
  const routinesFn = useSoma((s) => s.routines);
  const loadSplit = useSoma((s) => s.loadSplit);
  const addExercise = useSoma((s) => s.addExercise);
  const addCustomExercise = useSoma((s) => s.addCustomExercise);
  const updateSet = useSoma((s) => s.updateSet);
  const addSet = useSoma((s) => s.addSet);
  const startBackfill = useSoma((s) => s.startBackfill);
  const updateExercise = useSoma((s) => s.updateExercise);
  const removeSet = useSoma((s) => s.removeSet);
  const removeExercise = useSoma((s) => s.removeExercise);
  const cycleSetType = useSoma((s) => s.cycleSetType);
  const insertFeederRamp = useSoma((s) => s.insertFeederRamp);
  const quickRateFeeder = useSoma((s) => s.quickRateFeeder);
  const cycleGrip = useSoma((s) => s.cycleGrip);
  const cycleSuperset = useSoma((s) => s.cycleSuperset);
  const setExerciseVariant = useSoma((s) => s.setExerciseVariant);
  const swapExercise = useSoma((s) => s.swapExercise);
  const undo = useSoma((s) => s.undo);
  const redo = useSoma((s) => s.redo);
  const startRest = useSoma((s) => s.startRest);
  const clearRest = useSoma((s) => s.clearRest);
  const saveWorkout = useSoma((s) => s.saveWorkout);
  const logRestDay = useSoma((s) => s.logRestDay);
  const restDays = useSoma((s) => s.restDays);
  /** "Train anyway" on a saved rest day: show the session for this visit. */
  const [restDismissed, setRestDismissed] = useState(false);
  // "New session" on a session saved elsewhere: hide its summary for now.
  const [syncedDismissed, setSyncedDismissed] = useState(false);
  const resetLive = useSoma((s) => s.resetLive);
  const resumeFinished = useSoma((s) => s.resumeFinished);
  const openSavedSession = useSoma((s) => s.openSavedSession);
  const allExercises = useSoma((s) => s.allExercises);
  const logReadiness = useSoma((s) => s.logReadiness);
  const setActiveDate = useSoma((s) => s.setActiveDate);
  const setLiveDate = useSoma((s) => s.setLiveDate);
  const moveSession = useSoma((s) => s.moveSession);
  // Keeps the summary's date in step after its session moves day.
  const setLiveFiled = (to: string) =>
    useSoma.setState((st) => ({ live: { ...st.live, forDate: to } }));
  const rootRef = useRef<HTMLDivElement>(null);
  const routines = routinesFn();

  const [now, setNow] = useState(Date.now());
  const [showSplits, setShowSplits] = useState(false);
  const [showSearch, setShowSearch] = useState(false);
  const [query, setQuery] = useState("");
  const [customOpen, setCustomOpen] = useState(false);
  // which set's quality sheet is open, if any
  const [rating, setRating] = useState<{ exIdx: number; sIdx: number } | null>(null);
  // The exercise whose "How was it?" sheet is open.
  const [wrapping, setWrapping] = useState<number | null>(null);
  const [customName, setCustomName] = useState("");
  const [customMuscle, setCustomMuscle] = useState("chest");
  // Seeded from the day being viewed and re-seeded when it changes. These used
  // to be bare defaults, so the sliders showed whatever you last dragged
  // regardless of which day you were looking at, and a day with readiness
  // already logged still opened at 3 / 3.
  const [soreness, setSoreness] = useDayDraft(activeDate, () => day.readiness?.soreness ?? 3);
  const [stress, setStress] = useDayDraft(activeDate, () => day.readiness?.stress ?? 3);

  // Ticks only while a rest is running, and — the part that was missing — fires
  // a chime, a buzz and a notification the moment it lands, including when that
  // moment happened with the screen off and the app frozen.
  const { now: restNow } = useRestTimer(live.restEndsAt, () =>
    toast.success("Rest over — next set."),
  );

  // The session clock is a separate concern from the rest timer and outlives
  // it, but it only has to run once a set has actually been ticked — before
  // that it reads 00:00 by definition, and an idle Train tab should not be
  // re-rendering every second all day.
  const sessionRunning = live.firstSetAt != null;
  useEffect(() => {
    if (!sessionRunning) return;
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, [sessionRunning]);

  const proj = SomaIntelligenceEngine.getProgramProjectedDay(
    new Date(),
    settings.scheduleOverrides,
  );
  // A climb, a hike or a match logged on the day counts as training for
  // recovery: the forearms that held a mountain all day are not fresh for curls.
  const readinessMap = useMemo(
    () => readinessWithActivity(history, nutrition, now),
    [history, nutrition, now],
  );
  const briefDay = getLocalDateKey(new Date());
  const brief = useMemo(
    () => smartBrief({ history, nutrition, today: briefDay }),
    [history, nutrition, briefDay],
  );
  const coveredGroups = brief.week.filter((c) => c.sets >= c.weeklyMin).length;

  /**
   * Two facts that belong to the whole session rather than to any one lift.
   *
   * Sleep debt is the fortnight, not last night — the blend already reads last
   * night's hours, and a lifter eleven hours down after two bad weeks does not
   * show up in it at all. Volume is the week: a muscle already past MRV gets
   * no more load today whatever the recovery clock says about it.
   */
  const sleepDebt = useMemo(() => {
    const nights = Object.entries(nutrition)
      .filter(([, n]) => totalSleepHours(n) != null)
      .map(([date, n]) => ({ date, hours: totalSleepHours(n)!, quality: n!.sleep?.quality }));
    return currentDebt(nights);
  }, [nutrition]);

  const overMrvLabels = useMemo(() => {
    const rows = applyGoal(
      SomaIntelligenceEngine.volumeReport(history, 7, now) as never,
      settings.trainingGoal,
    );
    return new Set(rows.filter((r) => r.tier === "over").map((r) => r.key));
  }, [history, now, settings.trainingGoal]);

  // Reads 00:00 until the first set is ticked, which is the truth: nothing
  // has been trained yet.
  const elapsed = live.firstSetAt ? Math.max(0, Math.floor((now - live.firstSetAt) / 1000)) : 0;
  const em = Math.floor(elapsed / 60);
  const es = elapsed % 60;
  const restLeft = secondsLeft(live.restEndsAt, restNow);
  const restPct = restProgress(live.restEndsAt, live.restTotal ?? 0, restNow);

  let totalVol = 0;
  let totalSets = 0;
  for (const ex of live.exercises) {
    for (const s of ex.sets) {
      if (s.done && s.type === "normal") {
        totalSets++;
        totalVol += SomaIntelligenceEngine.calculateWorkVolume(Number(s.weight) || 0, Number(s.reps) || 0, ex.isBW);
      }
    }
  }
  // The same model the saved session is billed with (lib/training-burn.ts),
  // so the number here is the number that lands in the day. The old formula
  // charged a minute's floor for nothing, which read "20 kcal" before a
  // single set.
  const cals = sessionBurn(
    { exercises: live.exercises, totalSets, durationFormatted: `${em}:${String(es).padStart(2, "0")}` },
    bodyweight || undefined,
  ).gross;

  // Live: it moves as sets are ticked and rated.
  const sessionRating = rateSession(live);

  const db = allExercises();
  const filtered = db
    .filter((ex) => {
      const q = query.toLowerCase();
      return (
        ex.name.toLowerCase().includes(q) ||
        (ex.subTarget || "").toLowerCase().includes(q) ||
        (ex.muscle || "").toLowerCase().includes(q)
      );
    })
    .slice(0, 12);

  const onCheck = (ex: SessionExercise, exIdx: number, setIdx: number, done: boolean) => {
    // The most repeated action in the app, so it gets the clearest feedback.
    if (done) tapMedium();
    updateSet(exIdx, setIdx, { done });
    if (done) {
      if (settings.sound) playChime("chime");
      const set = ex.sets[setIdx]!;
      const rest = SomaIntelligenceEngine.restForSet(ex, set, live.exercises, settings);
      if (settings.autoRest && rest.seconds > 0) startRest(rest.seconds);
      if (rest.nextExercise) toast(`Superset — go to ${rest.nextExercise}`);
      const pr = SomaIntelligenceEngine.detectPersonalRecords(
        history,
        ex.name,
        Number(set.weight) || 0,
        Number(set.reps) || 0,
      );
      if (pr) {
        if (settings.sound) playChime("pr");
        if (settings.confetti && rootRef.current) burstConfetti(rootRef.current);
        tapSuccess();
        toast.success(`PR on ${ex.name}`);
      }
      // Last working set of the exercise ticked: ask how it went, once.
      // Warm-ups and feeders are not the exercise. A wrap already answered
      // (or a set re-ticked after an undo) does not ask again.
      const working = ex.sets
        .map((x, i) => ({ x, i }))
        .filter(({ x }) => x.type !== "warmup" && x.type !== "feeder");
      const allDone = working.length > 0 && working.every(({ x, i }) => i === setIdx || x.done);
      if (allDone && isEmptyWrap(ex.wrap) && settings.askWrap === true) {
        // After the chime and the rest timer have started, so the sheet
        // arrives as the next thing rather than on top of the tap itself.
        window.setTimeout(() => setWrapping(exIdx), 350);
      }
    }
  };

  // Picking a date in the drawer has to change this tab too, otherwise the
  // Train screen silently ignores the selection and keeps showing the live
  // session. A past day is a read-only recap of what was logged then; the
  // live session is only ever today's.
  const todayKey = getLocalDateKey();
  // A day being backfilled shows the normal logger, not the read-only view —
  // otherwise starting one would land straight back on the screen that has no
  // way to log anything.
  const backfilling = live.forDate === activeDate;
  if (activeDate !== todayKey && !backfilling) {
    const past = history[activeDate];
    return (
      <div className="space-y-3 pb-4">
        <Card className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <Badge>Viewing {activeDate}</Badge>
            <h2 className="mt-2 truncate font-display text-lg font-extrabold tracking-tight">
              {past ? past.split : "No session logged"}
            </h2>
          </div>
          <Button variant="primary" onClick={() => setActiveDate(todayKey)}>
            Today
          </Button>
        </Card>

        {past ? (
          <>
            <div className="grid grid-cols-2 gap-2">
              <Stat label="Duration" value={past.durationFormatted} />
              <Stat label="Burn" value={`${sessionBurn(past, bodyweight || undefined).gross} kcal`} />
              <Stat label="Volume" value={past.totalVol.toLocaleString()} />
              <Stat label="Sets" value={String(past.totalSets)} />
            </div>
            {past.exercises.map((ex, i) => (
              <Card key={`${ex.name}-${i}`}>
                <div className="mb-2 flex items-center gap-2 font-bold">
                  <ExerciseIcon name={ex.name} size={26} />
                  {ex.name}
                </div>
                {ex.sets.map((st, j) => (
                  <div
                    key={j}
                    className="flex justify-between border-b border-border py-1.5 text-sm last:border-0"
                  >
                    <span className="text-muted">
                      {st.type === "warmup" ? "Warm-up" : st.type === "dropset" ? "Drop" : `Set ${j + 1}`}
                      {" · "}
                      <b className="text-fg">{st.weight || 0}</b> × <b className="text-fg">{st.reps || 0}</b>
                    </span>
                    <span className={st.done ? "text-accent-text" : "text-faint"}>
                      {st.done ? "Done" : "Skipped"}
                    </span>
                  </div>
                ))}
              </Card>
            ))}
          </>
        ) : (
          <Card className="py-8 text-center">
            <Timer className="mx-auto mb-2 size-8 text-faint" />
            <div className="font-display text-lg font-bold">Nothing trained</div>
            <p className="mx-auto mt-1 max-w-xs text-sm text-muted">
              No session was logged on {activeDate}. Food, sleep and habits for that
              day are still on their own tabs.
            </p>
            {/* A forgotten session was previously unrecoverable: the day was
                read-only with no way in. This opens a normal logger dated to
                that day. */}
            <Button
              variant="primary"
              className="mx-auto mt-4"
              onClick={() => {
                const openWork = live.exercises.some((ex) => ex.sets.some((st) => st.done));
                if (openWork && !live.finished) {
                  toast.error("Finish or clear the session in progress first.");
                  return;
                }
                startBackfill(activeDate);
                toast.success(`Logging ${activeDate}`);
              }}
            >
              Log this day now
            </Button>
          </Card>
        )}
      </div>
    );
  }

  // A rest day that was saved looks saved, the way a session does — not like
  // an empty workout still waiting to be started.
  const restDay = live.forDate ?? todayKey;
  const restSaved = !!restDays[restDay] && !live.finished && !restDismissed &&
    !live.exercises.some((ex) => ex.sets.some((x) => x.done));
  if (restSaved) {
    return (
      <div className="space-y-3 pb-4">
        <div className="py-4 text-center">
          <Badge tone="accent">Rest day saved</Badge>
          <h2 className="mt-2 font-display text-2xl font-extrabold tracking-tight">Recovery</h2>
          <p className="mt-1 text-sm text-muted">{live.split} · {restDay}</p>
        </div>
        <Card className="text-sm text-muted">
          Logged as rest, not as a missed workout. It doesn't count toward
          sessions or volume, and the day score leaves the workout out.
        </Card>
        <div className="flex gap-2">
          <Button className="flex-1" onClick={() => setRestDismissed(true)}>
            Train anyway
          </Button>
          <Button
            variant="danger"
            onClick={() => {
              logRestDay(restDay, false);
              toast.success("Rest day removed");
            }}
          >
            Undo rest day
          </Button>
        </div>
      </div>
    );
  }

  // Saved today on another device: the phone kept its summary screen, this
  // device only has the session in history. Show it the same way rather than
  // an empty logger that looks like nothing was trained.
  const savedElsewhere =
    !live.finished &&
    !live.forDate &&
    !syncedDismissed &&
    !live.exercises.some((ex) => ex.sets.some((x) => x.done))
      ? history[todayKey]
      : undefined;
  if (live.finished || savedElsewhere) {
    const f = (live.finished ?? savedElsewhere)!;
    const resume = () => {
      if (live.finished) resumeFinished();
      else openSavedSession(todayKey);
    };
    const fresh = () => {
      if (live.finished) resetLive();
      else setSyncedDismissed(true);
    };
    // The day it is filed under, changeable here: a session saved the morning
    // after (or on the wrong day) moves to the right one without being deleted.
    const filedOn = live.finished
      ? (live.forDate ?? getLocalDateKey(new Date(live.firstSetAt ?? live.startTime ?? f.timestamp)))
      : todayKey;
    return (
      <div className="space-y-3 pb-4">
        <div className="py-4 text-center">
          <Badge tone="accent">Session saved</Badge>
          <h2 className="mt-2 font-display text-2xl font-extrabold tracking-tight">Workout summary</h2>
          <p className="mt-1 text-sm text-muted">{f.split}</p>
          <label className="mt-2 inline-flex items-center gap-1.5 text-[0.6rem] font-bold uppercase tracking-wide text-faint">
            Saved to
            <input
              type="date"
              aria-label="Day this session is saved to"
              value={filedOn}
              max={todayKey}
              onChange={(e) => {
                const to = e.target.value;
                if (!to || to === filedOn) return;
                const err = moveSession(filedOn, to);
                if (err) toast.error(err);
                else {
                  if (live.finished) setLiveFiled(to);
                  toast.success(`Session moved to ${to}`);
                }
              }}
              className="h-8 rounded-lg border border-border bg-surface-2 px-2 text-[0.7rem] font-semibold normal-case tracking-normal text-fg"
            />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-2">
          <Stat label="Duration" value={f.durationFormatted} />
          <Stat label="Burn" value={`${sessionBurn(f, bodyweight || undefined).gross} kcal`} />
          <Stat label="Volume" value={f.totalVol.toLocaleString()} />
          <Stat label="Sets" value={String(f.totalSets)} />
        </div>
        {f.exercises.map((ex) => (
          <Card key={ex.name}>
            <div className="mb-2 flex items-center gap-2 font-bold">
              <ExerciseIcon name={ex.name} size={26} />
              {ex.name}
            </div>
            {ex.sets.map((s, i) => (
              <div key={i} className="flex justify-between border-b border-border py-1.5 text-sm last:border-0">
                <span className="text-muted">
                  {s.type === "warmup" ? "Warm-up" : s.type === "dropset" ? "Drop" : `Set ${i + 1}`}
                  {" · "}
                  <b className="text-fg">{s.weight || 0}</b> × <b className="text-fg">{s.reps || 0}</b>
                </span>
                <span className={s.done ? "text-accent-text" : "text-faint"}>{s.done ? "Done" : "Skipped"}</span>
              </div>
            ))}
            {(!isEmptyWrap(ex.wrap) || ex.straps) && (
              <div className="mt-2 rounded-lg bg-surface-2 px-2.5 py-2 text-xs">
                <div className="font-bold">{wrapSummary(ex.wrap, ex.straps)}</div>
                {ex.wrap?.note && <div className="mt-0.5 italic text-muted">{ex.wrap.note}</div>}
              </div>
            )}
          </Card>
        ))}
        <div className="flex gap-2">
          <Button className="flex-1" onClick={resume}>
            Edit session
          </Button>
          <Button variant="danger" onClick={fresh}>
            New session
          </Button>
        </div>
      </div>
    );
  }

  const answered = day.readiness?.soreness !== undefined;

  return (
    // The confetti burst needs a box to fire inside, and the grid is now that
    // box — so the ref moves onto the wrapper rather than being dropped.
    //
    // Every card on the page is arrangeable, the exercises included. That was
    // not the original intent — the reasoning was that a live session is a
    // sequence of steps and shuffling the steps of a workout is not a feature
    // anyone wants at rep eight — but it was not what the code did either:
    // the exercise cards were keyed, and a key inside a `.map` comes back from
    // Children.toArray in a form the grid did not recognise, so they fell out
    // of the layout and stacked up underneath it with no gap. Half a rule,
    // enforced by accident. Order is still the workout's own until someone
    // deliberately drags a card, which is the part that mattered.
    <WidgetGrid tab="workout" innerRef={rootRef}>
      <Sized key="header" glance={() => ({
          label: proj.phaseBadge,
          short: "Session",
          icon: Timer,
          color: "#bf5af2",
          value: live.split,
          sub: `${proj.phase} · ${proj.repScheme}`,
          lines: live.exercises.map((ex) => {
            const sets = ex.sets ?? [];
            const done = sets.filter((st) => st.done).length;
            return { text: ex.name, value: `${done}/${sets.length}`, done: sets.length > 0 && done === sets.length };
          }),
        })}>
      <Card className="overflow-hidden bg-[linear-gradient(135deg,color-mix(in_srgb,var(--color-accent)_18%,transparent),transparent_55%),var(--color-surface)]">
        <div className="flex items-start justify-between gap-3">
          {/* min-w-0 lets a long split name wrap instead of forcing the row
              wider than the card and squeezing the badge beside it. */}
          <div className="min-w-0 flex-1">
            <Badge tone="accent">
              {live.forDate ? `Logging ${live.forDate}` : `Scheduled · ${activeDate}`}
            </Badge>
            <h1 className="mt-2 font-display text-xl font-extrabold tracking-tight">{live.split}</h1>
            <p className="mt-1 text-xs text-muted">
              {proj.phase} · {proj.repScheme}
            </p>
            {/* Which day this session is filed under, changeable before it is
                saved. The clock is right for a workout logged as it happens and
                wrong for one typed up the morning after — and once saved, the
                only fix was to delete the day and re-enter every set. */}
            <label className="mt-2 flex items-center gap-1.5 text-[0.6rem] font-bold uppercase tracking-wide text-faint">
              Log as
              <input
                type="date"
                value={live.forDate ?? todayKey}
                max={todayKey}
                onChange={(e) => {
                  if (!e.target.value) return;
                  setLiveDate(e.target.value);
                }}
                className="h-8 rounded-lg border border-border bg-surface-2 px-2 text-[0.7rem] font-semibold normal-case tracking-normal text-fg"
              />
            </label>
            {/* Saving writes one session per day, so filing onto an occupied
                day replaces what is there. Said before the tap, not after. */}
            {live.forDate && history[live.forDate] && (
              <p className="mt-1 text-[0.6rem] font-bold leading-snug text-warn">
                {live.forDate} already has {history[live.forDate]!.split} logged. Saving
                replaces it.
              </p>
            )}
          </div>
          <Badge tone={proj.isDeload ? "warn" : "muted"}>{proj.phaseBadge}</Badge>
        </div>
      </Card>
      </Sized>

      <WorkoutTimeCard key="time" />
      <StrengthCard key="strength" />
      <div key="date" className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <Button size="icon" variant="ghost" onClick={undo} aria-label="Undo">
            <Undo2 />
          </Button>
          <Button size="icon" variant="ghost" onClick={redo} aria-label="Redo">
            <Redo2 />
          </Button>
        </div>
        <div className="tabular rounded-xl border border-border bg-surface px-3 py-1.5 text-sm font-bold text-accent-text">
          {String(em).padStart(2, "0")}:{String(es).padStart(2, "0")}
        </div>
      </div>

      <div key="quick" className="grid grid-cols-2 gap-2">
        <Stat label="Est. burn" value={`${cals} kcal`} />
        <Stat label={`Volume (${settings.unit})`} value={totalVol.toLocaleString()} />
        <Stat label="Sets done" value={String(totalSets)} />
        {/* The session's quality out of 100, built from every rated set. This
            is the same number that becomes the effort share of the day score,
            so Train and the calendar can no longer disagree about a workout. */}
        <Stat
          label="Session score"
          value={sessionRating.score == null ? "–" : `${sessionRating.score}`}
          tone={ratingTone(sessionRating.score)}
          hint={
            sessionRating.score == null
              ? "rate a set"
              : `${sessionRating.ratedSets}/${sessionRating.workingSets} sets rated`
          }
        />
      </div>

      <Sized key="smart" glance={{
          label: "Smart training",
          icon: Brain,
          color: "#bf5af2",
          value: `${coveredGroups}/${brief.week.length}`,
          unit: "covered",
          progress: brief.week.length ? coveredGroups / brief.week.length : 0,
          sub: brief.gaps.length
            ? `${brief.gaps.length} behind`
            : brief.variantGaps[0]
              ? `try ${brief.variantGaps[0].label.toLowerCase()}`
              : `${brief.daysLeft}d left`,
        }}>
        <SmartTrainingCard brief={brief} />
      </Sized>

      {/* Wraps. At the phone's larger text sizes the dial, the label and three
          buttons are wider than the screen, and a row that cannot wrap pushes
          the whole PAGE wider than the viewport — which is what made every
          other card on the tab look clipped at the right edge. */}
      <Sized key="session" glance={{
          label: "Rest",
          icon: Timer,
          color: "#30d158",
          value: restLeft > 0 ? (restLeft >= 60 ? formatRest(restLeft) : `${restLeft}s`) : null,
          progress: restLeft > 0 ? restPct : 0,
          sub: restLeft > 0 ? "resting" : "tap for 90s",
          empty: "Tap to rest 90s",
          emptyShort: "90s",
          // Idle, the tile starts a rest; running, it opens the controls.
          onOpen: restLeft > 0 ? undefined : () => startRest(90),
        }}>
      <Card className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <div className="relative size-14 shrink-0">
            <svg viewBox="0 0 54 54" className="size-14 -rotate-90">
              <circle cx="27" cy="27" r="22" fill="none" stroke="var(--color-surface-3)" strokeWidth="4" />
              <circle
                cx="27"
                cy="27"
                r="22"
                fill="none"
                stroke="var(--color-accent)"
                strokeWidth="4"
                strokeLinecap="round"
                strokeDasharray="138.23"
                strokeDashoffset={138.23 * (1 - restPct)}
              />
            </svg>
            <div className="absolute inset-0 flex items-center justify-center tabular text-xs font-bold">
              {restLeft >= 60 ? formatRest(restLeft) : `${restLeft}s`}
            </div>
          </div>
          <div className="min-w-0">
            <div className="text-sm font-bold">Rest</div>
            <div className="text-xs text-muted">Starts when you tick a set</div>
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Button size="pill" onClick={() => startRest(60)}>
            60s
          </Button>
          <Button size="pill" onClick={() => startRest(90)}>
            90s
          </Button>
          <Button size="pill" variant="danger" onClick={clearRest}>
            Stop
          </Button>
        </div>
      </Card>
      </Sized>

      <div key="chips" className="flex flex-wrap gap-2">
        <Button className="flex-1" onClick={() => setShowSplits((v) => !v)}>
          Load split
        </Button>
        <Button className="flex-1" onClick={() => setShowSearch((v) => !v)}>
          <Search className="size-4" /> Add
        </Button>
        <Button onClick={() => setCustomOpen(true)}>
          <Plus className="size-4" />
        </Button>
        <Button
          variant="primary"
          className="flex-1"
          onClick={() => {
            const clash = live.forDate ? history[live.forDate] : null;
            if (
              clash &&
              !confirm(
                `${live.forDate} already has ${clash.split} logged. Saving replaces it. Continue?`,
              )
            ) {
              return;
            }
            const day = live.forDate ?? todayKey;
            const anyDone = live.exercises.some((ex) => ex.sets.some((x) => x.done && x.type !== "warmup"));
            // A rest and recovery day has no sets to tick, and that is the
            // point of it: saving one records the rest, not an empty workout.
            if (!anyDone && (isRestSplit(live.split) || (live.exercises.length === 0 && proj.isRest))) {
              logRestDay(day, true);
              toast.success(`Rest day logged for ${day}`, {
                action: { label: "Undo", onClick: () => logRestDay(day, false) },
              });
              return;
            }
            const saved = saveWorkout();
            if (!saved) toast.error("Tick at least one working set first");
            else {
              logRestDay(day, false);
              toast.success(`Session saved to ${day}`);
            }
          }}
        >
          Save log
        </Button>
      </div>

      {showSplits && (
        <Card key="splits">
          <CardTitle>Routines</CardTitle>
          <div className="flex flex-col gap-1.5">
            {Object.keys(routines).map((name) => (
              <button
                key={name}
                type="button"
                onClick={() => {
                  loadSplit(name);
                  setShowSplits(false);
                }}
                className="flex items-center justify-between rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-left text-sm font-semibold hover:border-border-strong"
              >
                <span>{name}</span>
                <span className="text-xs text-faint">{routines[name]?.length || 0}</span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {showSearch && (
        <Card key="search">
          <CardTitle>Add movement</CardTitle>
          <Input
            autoFocus
            placeholder="Search name or muscle"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-border">
            {filtered.map((ex) => (
              <button
                key={ex.name}
                type="button"
                onClick={() => {
                  addExercise(ex.name);
                  setShowSearch(false);
                  setQuery("");
                }}
                className="flex w-full flex-col items-start border-b border-border px-3 py-2 text-left last:border-0 hover:bg-surface-2"
              >
                <span className="flex items-center gap-2 text-sm font-bold">
                  <ExerciseIcon name={ex.name} size={22} />
                  {ex.name}
                </span>
                <span className="text-xs text-muted">
                  {ex.subTarget} · {ex.tier}
                </span>
              </button>
            ))}
          </div>
        </Card>
      )}

      {!answered && !live.readinessDismissed && (
        <Card key="readiness">
          <CardTitle>
            <span>Before you start</span>
            <span className="text-[0.62rem] font-bold uppercase tracking-wide text-faint">Optional</span>
          </CardTitle>
          <p className="mb-3 text-xs text-muted">
            {day.sleep?.hours
              ? `${day.sleep.hours}h sleep already logged this morning.`
              : "No sleep logged yet — it feeds into autoregulation."}
          </p>
          <label className="mb-2 block text-xs font-bold text-muted">Soreness {soreness}</label>
          <input
            type="range"
            min={1}
            max={5}
            value={soreness}
            onChange={(e) => setSoreness(Number(e.target.value))}
            className="mb-3 w-full accent-[var(--color-accent)]"
          />
          <label className="mb-2 block text-xs font-bold text-muted">Stress {stress}</label>
          <input
            type="range"
            min={1}
            max={5}
            value={stress}
            onChange={(e) => setStress(Number(e.target.value))}
            className="mb-3 w-full accent-[var(--color-accent)]"
          />
          <div className="flex gap-2">
            <Button
              className="flex-[0.6]"
              onClick={() => useSoma.setState({ live: { ...live, readinessDismissed: true } })}
            >
              Skip
            </Button>
            <Button
              variant="primary"
              className="flex-[1.4]"
              onClick={() => {
                logReadiness(soreness, stress);
                toast.success("Readiness saved");
              }}
            >
              Save
            </Button>
          </div>
        </Card>
      )}

      {live.exercises.length === 0 && (
        <Card key="empty" className="py-10 text-center">
          <Timer className="mx-auto mb-2 size-8 text-faint" />
          <div className="font-display text-lg font-bold">Empty session</div>
          <p className="mx-auto mt-1 max-w-xs text-sm text-muted">
            Load today's split or add a movement to start logging.
          </p>
        </Card>
      )}

      {live.exercises.map((ex, exIdx) => {
        // Each variant keeps its own numbers: a rope day is not compared with a bar day.
        const lift = liftName(ex);
        const last = useSoma.getState().lastPerformance(lift);
        // The whole of the previous session for this lift, set by set. Excludes
        // the day being logged so an edited or backfilled session cannot end up
        // comparing against itself.
        // The date this session will be FILED under, which is forDate when
        // backfilling, otherwise the day it was opened. Getting this wrong makes
        // an edited session its own history and offers you back what you just
        // typed as though it were last week.
        const lastTime = lastTimeFor(history, lift, live.forDate ?? live.date ?? todayKey);
        const keys = ex.targetKeys || [];
        const muscleR = keys.length
          ? Math.min(...keys.map((k) => readinessMap[k]?.recovery ?? 100))
          : null;
        const subj = SomaIntelligenceEngine.computeSubjectiveReadiness({
          sleepHours: totalSleepHours(day),
          sleepQuality: day.sleep?.quality ?? null,
          soreness: day.readiness?.soreness ?? null,
          stress: day.readiness?.stress ?? null,
        });
        // A related lift done more recently than this one (EZ preacher last
        // week, machine preacher today) carries its strength over, converted
        // for the kit and the reps. See lib/strength-transfer.ts.
        const filing = live.forDate ?? live.date ?? todayKey;
        const ownBest = lastTime?.sets.reduce((m, s) => ((Number(s.weight) || 0) > (Number(m.weight) || 0) ? s : m), lastTime.sets[0]!);
        const transfer = transferFor(lift, history, {
          before: filing,
          isBW: ex.isBW,
          ownLast: lastTime && ownBest ? { reps: Number(ownBest.reps) || 0, at: lastTime.date } : null,
        });
        const baseSet = transfer ? { ...transfer.set, weight: transfer.weight, reps: transfer.reps } : last;
        const target = SomaIntelligenceEngine.computeAutoregulatedTarget(baseSet, {
          isBW: ex.isBW,
          readiness: readinessWithSleepDebt(
            SomaIntelligenceEngine.blendReadiness(muscleR, subj),
            sleepDebt,
          ),
          isDeload: !!proj.isDeload,
          unit: settings.unit,
          trend: SomaIntelligenceEngine.computeVolumeTrend(history, ex.name),
          overMrv: keys.some((k) => overMrvLabels.has(k)),
        });
        const color = SUPERSET_COLOR[ex.supersetGroup] || "";
        const alts =
          target.diffTier === "Under-recovered"
            ? SomaIntelligenceEngine.suggestAlternatives(
                ex,
                db,
                Object.fromEntries(Object.entries(readinessMap).map(([k, v]) => [k, v.recovery])),
              )
            : [];

        return (
          <Card
            // The card's own heading, so the size picker and the "off the
            // page" list call an exercise what the card calls it. Keyed by
            // POSITION as well as name, because a session can hold the same
            // movement twice and two widgets cannot share an id.
            key={`${exIdx + 1}. ${ex.name}`}
            className="space-y-2"
            style={color ? { borderLeft: `4px solid ${color}` } : undefined}
          >
            <div className="flex items-start justify-between gap-2">
              {/* min-w-0 so a long exercise name wraps instead of setting the
                  row's minimum width. Without it the title, the rating and two
                  icon buttons together were wider than a phone at the larger
                  text sizes, and a flex row that cannot shrink widens the whole
                  PAGE — which is why every card on the tab looked cut off at
                  the right edge rather than just this one. */}
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <div className="font-display text-[0.95rem] font-bold">
                    {exIdx + 1}. {ex.name}
                  </div>
                  <VariantPicker
                    label={ex.name}
                    value={ex.variant}
                    options={variantsOf(ex.name, db, history)}
                    onChange={(v) => setExerciseVariant(exIdx, v)}
                  />
                </div>
                <div className="mt-1 flex flex-wrap gap-1">
                  {ex.supersetGroup && (
                    <Badge tone="accent">Superset {ex.supersetGroup}</Badge>
                  )}
                  {ex.isBW && <Badge tone="good">Bodyweight</Badge>}
                  {ex.subTarget && <Badge>{ex.subTarget}</Badge>}
                  {ex.isAxial && <Badge tone="danger">Axial</Badge>}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {/* The exercise's own rating: the mean of its rated sets, nudged
                    by the pump. Live, so it moves as you rate each set. */}
                {(() => {
                  const r = rateExerciseInstance(ex);
                  if (r.score == null) return null;
                  return (
                    <div className="mr-1 shrink-0 text-right">
                      <div
                        className={cn(
                          "font-display text-sm font-extrabold tabular-nums",
                          ratingTone(r.score),
                        )}
                      >
                        {r.score}
                      </div>
                      <div className="text-[0.5rem] leading-none text-faint">
                        {r.ratedSets}/{r.workingSets} rated
                      </div>
                    </div>
                  );
                })()}
                <Button size="icon" variant="ghost" onClick={() => cycleSuperset(exIdx)} aria-label="Superset">
                  <Link2 />
                </Button>
                <Button size="icon" variant="ghost" onClick={() => removeExercise(exIdx)} aria-label="Remove">
                  <Trash2 />
                </Button>
              </div>
            </div>

            <div className="flex items-center justify-between rounded-xl border border-dashed border-border bg-surface-2 px-3 py-2 text-xs">
              <div>
                <div className="font-bold text-fg">
                  Smart target · {ex.isBW && target.weight === 0 ? "Bodyweight" : `${target.weight} ${settings.unit}`} × {target.reps}
                </div>
                <div className="mt-0.5 text-muted">{target.note}</div>
                {transfer && (
                  <div className="mt-1 text-muted">
                    From {transfer.from.name} · {transfer.from.weight} {settings.unit} × {transfer.from.reps} on {transfer.from.at}
                    {perHand(lift) ? " · each hand" : ""} ·{" "}
                    {transfer.learned ? "your own ratio for this variation" : "standard ratio until you've done it once"}
                  </div>
                )}
                {target.autoNote && <div className="mt-1 text-info">{target.autoNote}</div>}
              </div>
              <Badge
                tone={
                  target.diffTier === "Under-recovered" || target.diffTier === "Deload"
                    ? "danger"
                    : target.diffTier === "Stalled" || String(target.diffTier).startsWith("Hold")
                      ? "warn"
                      : "accent"
                }
              >
                {target.diffTier}
              </Badge>
            </div>

            {lastTime && (
              // The whole of last time, not just the top set. Greyed numbers in
              // the fields below say what to put on the bar; this says whether
              // last time went well enough to repeat.
              <div className="rounded-xl border border-border bg-surface-2 px-2.5 py-1.5">
                <span className="text-[0.6rem] font-bold uppercase tracking-wider text-faint">
                  Last {agoLabel(lastTime.date, todayKey)}
                </span>
                <span className="ml-2 text-[0.72rem] font-bold tabular text-muted">
                  {summarise(lastTime)}
                </span>
              </div>
            )}

            <PlateLoading exercise={ex} targetWeight={target.weight} unit={settings.unit} />

            {alts.length > 0 && (
              <div className="rounded-xl border border-dashed border-warn/40 bg-surface-2 p-2">
                <div className="mb-1.5 text-[0.7rem] font-bold text-warn">Fresher options</div>
                {alts.map((a: { name: string; readiness: number; note: string }) => (
                  <button
                    key={a.name}
                    type="button"
                    onClick={() => swapExercise(exIdx, a.name)}
                    className="mb-1 flex w-full items-center justify-between rounded-lg border border-border bg-surface px-2.5 py-2 last:mb-0"
                  >
                    <span className="text-xs font-bold">{a.name}</span>
                    <span className="text-[0.65rem] font-bold text-accent-text">
                      {a.readiness}% · {a.note}
                    </span>
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-[30px_1fr_1fr_1.25fr_34px_30px_32px_24px] items-center gap-1 text-[0.6rem] font-bold uppercase tracking-wide text-faint">
              <span className="text-center">Set</span>
              <span className="text-center">{settings.unit}</span>
              <span className="text-center">Reps</span>
              <span className="text-center">RPE</span>
              <span className="text-center">Grip</span>
              {/* The score the four RPE answers add up to. It was collected and
                  never shown, so the sheet felt like a form with no output. */}
              <span className="text-center">Pts</span>
              <span />
              <span />
            </div>
            {ex.sets.map((s, sIdx) => {
              const workingNo = ex.sets.slice(0, sIdx + 1).filter((x) => x.type === "normal").length;
              const label =
                s.type === "warmup" ? "W" :
                s.type === "dropset" ? "D" :
                s.type === "feeder" ? "F" :
                s.type === "stretch" ? "S" :
                String(workingNo);
              return (
                <div
                  key={sIdx}
                  className={cn(
                    "grid grid-cols-[30px_1fr_1fr_1.25fr_34px_30px_32px_24px] items-center gap-1 rounded-xl p-1",
                    // A completed set acknowledges itself for half a second,
                    // so the tap has a visible consequence beyond a checkbox.
                    s.done && "soma-flash",
                    s.done && "bg-accent-soft",
                    s.type === "dropset" && "bg-warn/10",
                    s.type === "warmup" && "opacity-70",
                  )}
                >
                  <button
                    type="button"
                    onClick={() => cycleSetType(exIdx, sIdx)}
                    className={cn(
                      "h-9 rounded-lg border border-border bg-surface-3 text-xs font-bold",
                      s.type === "dropset" && "border-warn bg-warn text-accent-ink",
                      s.type === "warmup" && "border-info text-info",
                    )}
                    title="Tap to cycle warm-up / drop / working"
                  >
                    {label}
                  </button>
                  <SetNumberField
                    label={`Set ${sIdx + 1} weight`}
                    value={s.weight}
                    onCommit={(v) => updateSet(exIdx, sIdx, { weight: v })}
                  />
                  <SetNumberField
                    label={`Set ${sIdx + 1} reps`}
                    value={s.reps}
                    onCommit={(v) => updateSet(exIdx, sIdx, { reps: v })}
                  />
                  {s.type === "feeder" && s.rpe == null ? (
                    /* A feeder is one tap, not a survey: the ramp only wants to
                       know whether it felt easy, right, or heavy. */
                    <span className="flex h-9 items-center gap-0.5">
                      {([["Easy", 5], ["Good", 7], ["Heavy", 9]] as const).map(([word, rpe]) => (
                        <button
                          key={word}
                          type="button"
                          onClick={() => quickRateFeeder(exIdx, sIdx, rpe)}
                          className="h-full flex-1 rounded-lg border border-border bg-surface-2 px-0.5 text-[0.55rem] font-bold text-faint active:bg-surface-3"
                        >
                          {word}
                        </button>
                      ))}
                    </span>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Rate set ${sIdx + 1}`}
                      onClick={() => setRating({ exIdx, sIdx })}
                      className={cn(
                        "h-9 rounded-xl border px-1 text-[0.65rem] font-bold leading-tight transition-colors",
                        isGenuineFailure(s)
                          ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-300"
                          : s.limiter
                            ? "border-accent/40 bg-accent/10 text-accent-text"
                            : "border-border bg-surface-2 text-faint",
                      )}
                    >
                      {s.rpe != null
                        ? rpeLabel(s.rpe)
                        : s.closeness
                          ? rpeLabel(rpeFromQuality({ closeness: s.closeness, limiter: s.limiter }))
                          : "rate"}
                    </button>
                  )}
                  {/* Grip: width and orientation, cycled with one tap. A cable
                      angle is a grip in three dimensions, so it rides the same
                      field. */}
                  <button
                    type="button"
                    aria-label={`Set ${sIdx + 1} grip`}
                    onClick={() => cycleGrip(exIdx, sIdx)}
                    title={s.grip ? `${s.grip.width} · ${s.grip.orientation}` : "Tap to set grip"}
                    className={cn(
                      "h-9 rounded-lg border px-0.5 text-[0.55rem] font-bold leading-none",
                      s.grip ? "border-accent/40 bg-accent/10 text-accent-text" : "border-border bg-surface-2 text-faint",
                    )}
                  >
                    {s.grip
                      ? `${s.grip.width[0]!.toUpperCase()}·${s.grip.orientation.slice(0, 3)}`
                      : "—"}
                  </button>
                  {/* What the answers worked out to, 0-100. Weighted towards
                      how close the set got to failure — see lib/stimulus.ts. */}
                  {(() => {
                    const score = rateSet(s).score;
                    return (
                      <span
                        className={cn(
                          "text-center text-[0.7rem] font-extrabold tabular-nums",
                          ratingTone(score),
                        )}
                        title={score == null ? "Rate the set to score it" : "Set score out of 100"}
                      >
                        {score ?? "–"}
                      </span>
                    );
                  })()}
                  <button
                    type="button"
                    aria-label="Mark set done"
                    onClick={() => onCheck(ex, exIdx, sIdx, !s.done)}
                    className={cn(
                      "flex size-9 items-center justify-center rounded-lg border",
                      s.done
                        ? "border-accent bg-accent text-accent-ink"
                        : "border-border bg-surface-2 text-faint",
                    )}
                  >
                    <Check className="size-4" />
                  </button>
                  <button
                    type="button"
                    aria-label="Delete set"
                    onClick={() => removeSet(exIdx, sIdx)}
                    className="text-danger"
                  >
                    <X className="size-4" />
                  </button>
                </div>
              );
            })}
            <div className="flex gap-2">
              <Button className="flex-1" size="sm" onClick={() => addSet(exIdx)}>
                Add set
              </Button>
              <Button className="flex-1" size="sm" onClick={() => addSet(exIdx, "dropset")}>
                Drop set
              </Button>
            </div>
            {/* Feeder ramp: three sets at 50/70/87.5% of the first loaded
                working set, inserted above it. Only offered once there is a
                weight to ramp up to. */}
            <Button
              className="mt-2 w-full"
              size="sm"
              variant="outline"
              onClick={() => {
                const idx = ex.sets.findIndex((x) => x.type === "normal" && Number(x.weight) > 0);
                if (idx >= 0) insertFeederRamp(exIdx, idx);
              }}
            >
              Auto-fill feeder ramp (50/70/87.5%)
            </Button>

            {/* Pump belongs to the exercise, not the set: it builds across all
                of them and can only be judged once the weight is down. Shown
                after the sets for the same reason. */}
            <button
              type="button"
              onClick={() => setWrapping(exIdx)}
              className={cn(
                "mt-2 flex w-full items-center justify-between gap-2 rounded-lg border px-2.5 py-2 text-left",
                isEmptyWrap(ex.wrap) && !ex.straps
                  ? "border-dashed border-border text-faint"
                  : ex.wrap?.feel === 1 || ex.wrap?.held?.includes("joint")
                    ? "border-danger/40 bg-danger/10 text-danger"
                    : "border-border bg-surface-2 text-fg",
              )}
            >
              <span className="min-w-0 truncate text-[0.7rem] font-bold">
                {isEmptyWrap(ex.wrap) && !ex.straps ? "How was it?" : wrapSummary(ex.wrap, ex.straps) || "How was it?"}
              </span>
              {ex.wrap?.note && <span className="max-w-[45%] truncate text-[0.65rem] italic text-muted">{ex.wrap.note}</span>}
            </button>
            <div className="mt-2 flex items-center gap-2">
              <span className="text-[0.65rem] font-bold uppercase tracking-wide text-faint">
                Pump
              </span>
              {([1, 2, 3] as const).map((n) => (
                <button
                  key={n}
                  type="button"
                  aria-label={`Pump ${n} for ${ex.name}`}
                  onClick={() => updateExercise(exIdx, { pump: ex.pump === n ? undefined : n })}
                  className={cn(
                    "h-8 flex-1 rounded-lg border text-[0.7rem] font-bold transition-colors",
                    ex.pump === n
                      ? "border-accent bg-accent/15 text-accent-text"
                      : "border-border bg-surface-2 text-faint",
                  )}
                >
                  {["light", "solid", "full"][n - 1]}
                </button>
              ))}
            </div>
          </Card>
        );
      })}

      {customOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-bg/80 p-4 sm:items-center">
          <Card className="w-full max-w-md">
            <CardTitle>
              Custom movement
              <button type="button" onClick={() => setCustomOpen(false)} aria-label="Close">
                <X className="size-4 text-muted" />
              </button>
            </CardTitle>
            <label className="mb-1 block text-xs font-bold text-muted">Name</label>
            <Input value={customName} onChange={(e) => setCustomName(e.target.value)} placeholder="Incline cable press" />
            <label className="mb-1 mt-3 block text-xs font-bold text-muted">Muscle</label>
            <select
              className="h-11 w-full rounded-xl border border-border bg-surface-2 px-3 text-sm font-semibold"
              value={customMuscle}
              onChange={(e) => setCustomMuscle(e.target.value)}
            >
              <option value="chest">Chest</option>
              <option value="upper_back">Back</option>
              <option value="deltoids">Shoulders</option>
              <option value="biceps">Biceps</option>
              <option value="triceps">Triceps</option>
              <option value="quadriceps">Quads</option>
              <option value="hamstring">Hamstrings</option>
              <option value="gluteal">Glutes</option>
              <option value="calves">Calves</option>
            </select>
            <div className="mt-4 flex justify-end gap-2">
              <Button onClick={() => setCustomOpen(false)}>Cancel</Button>
              <Button
                variant="primary"
                onClick={() => {
                  if (!customName.trim()) return;
                  addCustomExercise({
                    name: customName.trim(),
                    muscle: customMuscle,
                    subTarget: customMuscle,
                    targetKeys: [customMuscle],
                    position: "Mid-Range",
                    risk: "Low",
                    tier: "Custom",
                    isAxial: false,
                    isBW: false,
                  });
                  setCustomOpen(false);
                  setCustomName("");
                }}
              >
                Add
              </Button>
            </div>
          </Card>
        </div>
      )}
      {rating &&
        (() => {
          const ex = live.exercises[rating.exIdx];
          const set = ex?.sets[rating.sIdx];
          if (!ex || !set) return null;
          // Everything the lift touches, minus what it is programmed for, is
          // the shortlist of things that can have given out first.
          const primary = (ex.targetKeys ?? []).slice(0, 1);
          return (
            <SetQualitySheet
              exerciseName={ex.name}
              setNumber={rating.sIdx + 1}
              primaryKeys={primary}
              allKeys={ex.targetKeys ?? []}
              value={set}
              onChange={(patch) => {
                // Keep the legacy 1-5 in step with `closeness`. Calorie burn
                // and muscle stimulus still read it, and two fields describing
                // the same thing must never disagree.
                // The mapping lives in lib/autoregulate.ts, where it is tested.
                // The limiter matters as much as the closeness: a set the
                // triceps ended is not evidence the chest reached failure.
                const next = { ...patch } as typeof patch & { failure?: number };
                const merged = { ...set, ...patch };
                const f = failureFromQuality(merged);
                if (f != null) next.failure = f;
                updateSet(rating.exIdx, rating.sIdx, next);
              }}
              onClose={() => setRating(null)}
            />
          );
        })()}
      {wrapping != null && live.exercises[wrapping] && (
        <ExerciseWrapSheet
          exercise={live.exercises[wrapping]!}
          onSave={({ wrap, straps }) => updateExercise(wrapping, { wrap, straps })}
          onClose={() => setWrapping(null)}
        />
      )}

    </WidgetGrid>
  );
}

/**
 * A weight or rep field that survives a comma.
 *
 * `<input type="number">` parses against the browser locale and silently
 * DISCARDS what it cannot read, so on a French keyboard "12,5" left the field
 * holding nothing — the weight looked entered and saved as empty.
 *
 * The raw text has to live here rather than in the store, though. Pushing every
 * keystroke through the parser and rendering the parsed number back would turn
 * "12," into "12" the instant the comma was typed, making a decimal impossible
 * to enter at all. So the field owns its text while it is being edited and
 * re-syncs from the store the moment it is not.
 */
/**
 * A set's weight or reps.
 *
 * Deliberately has no "what you did last time" placeholder. The fields already
 * arrive filled with an autoregulated TARGET — last time plus or minus what
 * the readiness maths says — so an empty field never occurs in practice and a
 * placeholder offering last week's number would be both invisible and a step
 * backwards from the suggestion already there. Last time is shown on the card
 * instead, where it belongs: next to the target, so the two can be compared.
 */
function SetNumberField({
  value,
  onCommit,
  label,
}: {
  value: number | "";
  onCommit: (value: number | "") => void;
  label: string;
}) {
  // Holding the raw text used to be this component's job. DecimalInput does it
  // for every field in the app now, so keeping a second copy here would only
  // give the same string two owners that can disagree.
  return (
    <DecimalInput
      aria-label={label}
      className="h-9 px-1 text-center"
      value={String(value ?? "")}
      onValueChange={(parsed, text) => {
        // An empty field is an empty value; a half-typed one ("12,") parses to
        // null and is left alone until it becomes a number.
        if (text.trim() === "") onCommit("");
        else if (parsed != null) onCommit(parsed);
      }}
    />
  );
}

function Stat({
  label, value, tone, hint,
}: {
  label: string;
  value: string;
  tone?: string;
  hint?: string;
}) {
  return (
    <div className="rounded-2xl border border-border bg-surface-2 p-3">
      <div className="text-[0.62rem] font-bold uppercase tracking-wider text-faint">{label}</div>
      <div
        className={cn(
          "mt-0.5 font-display text-xl font-extrabold tabular tracking-tight",
          tone,
        )}
      >
        {value}
      </div>
      {hint && <div className="text-[0.55rem] leading-tight text-faint">{hint}</div>}
    </div>
  );
}
