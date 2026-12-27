import { useMemo, useState } from "react";
import { Check, Minus, Plus } from "lucide-react";
import { toast } from "sonner";
import { HabitIcon } from "@/components/habits/HabitBits";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { comebackOn, dayToClose, usualComeback, usualSleep, type ClosingDay, type Comeback, type Log } from "@/lib/comeback";
import { rungOn, formatAmount } from "@/lib/habit-ramp";
import { resizeOffer, type Offer } from "@/lib/habit-resize";
import { stepCount, targetOf } from "@/lib/habit-steps";
import { tapLight, tapSuccess } from "@/lib/haptics";
import { isRestSplit } from "@/lib/programs";
import { proofFor, proofSunday } from "@/lib/proof";
import { SomaIntelligenceEngine, addDays, getLocalDateKey, parseLocalDateKey } from "@/lib/soma";
import { useActiveProgram, useSoma } from "@/lib/store";
import { cn } from "@/lib/utils";

const nDays = (n: number) => `${n} day${n === 1 ? "" : "s"}`;

/** "Show everything" lasts for the day it was pressed, not for good. */
let openedOn = "";

/**
 * The one thing Home puts in front of you, if there is one.
 *
 * Only ever one, in the order that matters: a hole you can still fill, the way
 * back in, the week's proof, then a habit that is the wrong size. Four cards at
 * once would be the very pile this exists to take away.
 *
 * `children` is the rest of Home, held back on a day back until one thing is
 * done — or until asked for.
 */
export function ReturnGate({ children }: { children: React.ReactNode }) {
  const habits = useSoma((s) => s.habits);
  const history = useSoma((s) => s.history);
  const nutrition = useSoma((s) => s.nutrition);
  const restDays = useSoma((s) => s.restDays);
  const activeDate = useSoma((s) => s.activeDate);
  const editing = useSoma((s) => s.editingDashboard);
  const offerAt = useSoma((s) => s.settings.habitOfferAt);
  const proofSeen = useSoma((s) => s.settings.proofSeen);
  const today = getLocalDateKey(new Date());
  const [, setOpened] = useState(openedOn);

  const log = useMemo<Log>(() => ({ habits, history, nutrition, restDays }), [habits, history, nutrition, restDays]);
  const closing = useMemo(() => dayToClose(log, today), [log, today]);
  const comeback = useMemo(() => comebackOn(log, today), [log, today]);
  const sunday = proofSunday(today);

  if ((activeDate || today) !== today || editing) return <>{children}</>;

  if (closing) {
    return (
      <>
        <CloseDayCard key={closing.date} day={closing} today={today} />
        {children}
      </>
    );
  }
  if (comeback) {
    const open = openedOn === today;
    return (
      <>
        <ComebackCard comeback={comeback} log={log} today={today} />
        {open ? (
          children
        ) : (
          <button
            type="button"
            onClick={() => {
              openedOn = today;
              setOpened(today);
            }}
            className="mx-auto block rounded-full px-5 py-3 text-sm font-semibold text-muted active:bg-surface-2"
          >
            Show everything
          </button>
        )}
      </>
    );
  }
  if (sunday && proofSeen !== sunday) {
    return (
      <>
        <ProofCard sunday={sunday} />
        {children}
      </>
    );
  }
  return (
    <>
      <ResizeCard today={today} offerAt={offerAt} />
      {children}
    </>
  );
}

function Choice<T extends string>({
  label, options, value, onChange,
}: {
  label: string;
  options: { id: T; label: string }[];
  value: T | null;
  onChange: (v: T | null) => void;
}) {
  return (
    <div>
      <div className="mb-1.5 text-sm font-semibold">{label}</div>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label={label}>
        {options.map((o) => (
          <button
            key={o.id}
            type="button"
            aria-pressed={value === o.id}
            onClick={() => {
              onChange(value === o.id ? null : o.id);
              tapLight();
            }}
            className={cn(
              "h-11 rounded-xl text-sm font-semibold transition-colors",
              value === o.id ? "bg-accent text-accent-ink" : "bg-surface-3 text-fg",
            )}
          >
            {o.label}
          </button>
        ))}
      </div>
    </div>
  );
}

/** A blank day, answered for in a few taps. */
function CloseDayCard({ day, today }: { day: ClosingDay; today: string }) {
  const nutrition = useSoma((s) => s.nutrition);
  const history = useSoma((s) => s.history);
  const restDays = useSoma((s) => s.restDays);
  const overrides = useSoma((s) => s.settings.scheduleOverrides);
  const program = useActiveProgram();
  const closeDay = useSoma((s) => s.closeDay);
  const logRestDay = useSoma((s) => s.logRestDay);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [food, setFood] = useState<"less" | "normal" | "more" | null>(null);
  const [training, setTraining] = useState<"did" | "rest" | "skipped" | null>(null);
  const [sleep, setSleep] = useState(() => usualSleep(nutrition, day.date));

  const p = SomaIntelligenceEngine.getProgramProjectedDay(new Date(`${day.date}T12:00:00`), overrides, program);
  const askTraining = !p.isRest && !isRestSplit(p.split) && !history[day.date] && !restDays[day.date];
  const name =
    day.date === getLocalDateKey(addDays(parseLocalDateKey(today), -1))
      ? "Yesterday"
      : parseLocalDateKey(day.date).toLocaleDateString(undefined, { weekday: "long" });

  const save = () => {
    if (training === "rest") logRestDay(day.date, true);
    closeDay(day.date, {
      asked: day.habits.map((h) => h.id),
      done: [...done],
      food: food ?? undefined,
      training: training === "did" || training === "skipped" ? training : undefined,
      sleep: day.sleep ? sleep : null,
    });
    tapSuccess();
    toast.success(`${name} is closed`, { description: "Marked as from memory." });
  };

  return (
    <Card className="mb-3 space-y-4">
      <div>
        <h2 className="font-display text-lg font-extrabold tracking-tight">{name} is blank</h2>
        <p className="mt-0.5 text-sm text-muted">Roughly is fine.</p>
      </div>

      {day.habits.length > 0 && (
        <div>
          <div className="mb-1.5 text-sm font-semibold">Tap what you did</div>
          <div className="flex flex-wrap gap-2">
            {day.habits.map((h) => {
              const on = done.has(h.id);
              return (
                <button
                  key={h.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setDone((s) => {
                      const next = new Set(s);
                      if (!next.delete(h.id)) next.add(h.id);
                      return next;
                    });
                    tapLight();
                  }}
                  className={cn(
                    "flex min-h-11 items-center gap-1.5 rounded-full px-4 text-sm font-semibold transition-colors",
                    on ? "bg-accent text-accent-ink" : "bg-surface-3 text-fg",
                  )}
                >
                  {on && <Check className="size-4" strokeWidth={3} aria-hidden />}
                  {h.name}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {askTraining && (
        <Choice
          label={`${p.split} was planned`}
          value={training}
          onChange={setTraining}
          options={[
            { id: "did", label: "Did it" },
            { id: "rest", label: "Rested" },
            { id: "skipped", label: "Skipped" },
          ]}
        />
      )}

      {day.food && (
        <Choice
          label="Food, against a usual day"
          value={food}
          onChange={setFood}
          options={[
            { id: "less", label: "Less" },
            { id: "normal", label: "The same" },
            { id: "more", label: "More" },
          ]}
        />
      )}

      {day.sleep && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold">Sleep</span>
          <div className="flex items-center gap-2">
            <Button size="icon" aria-label="Half an hour less" onClick={() => setSleep((v) => Math.max(0.5, v - 0.5))}>
              <Minus />
            </Button>
            <span className="w-16 text-center font-display text-lg font-extrabold tabular">{sleep} h</span>
            <Button size="icon" aria-label="Half an hour more" onClick={() => setSleep((v) => Math.min(16, v + 0.5))}>
              <Plus />
            </Button>
          </div>
        </div>
      )}

      <div className="flex gap-2">
        <Button onClick={() => closeDay(day.date, { blank: true })}>Leave blank</Button>
        <Button variant="primary" className="flex-1" onClick={save}>
          Close {name === "Yesterday" ? "yesterday" : name}
        </Button>
      </div>
    </Card>
  );
}

/** The day back: one habit, and nothing else until it is done. */
function ComebackCard({ comeback: { habit, away }, log, today }: { comeback: Comeback; log: Log; today: string }) {
  const toggleHabit = useSoma((s) => s.toggleHabit);
  const bumpHabitStep = useSoma((s) => s.bumpHabitStep);
  const usual = useMemo(() => usualComeback(log, today), [log, today]);
  const step = habit.steps?.find((s) => stepCount(habit, today, s.id) < targetOf(s));

  const ask = step
    ? `Just the first bit: ${step.name.toLowerCase()}.`
    : habit.ramp
      ? `${formatAmount(rungOn(habit.ramp, today, habit.amountLog), habit.ramp.unit)} today.`
      : habit.mini
        ? `${habit.mini}.`
        : "A small version counts. Two minutes is enough.";

  const finish = () => {
    if (step) bumpHabitStep(habit.id, step.id, today);
    else toggleHabit(habit.id, today);
    tapSuccess();
    toast.success(`Back after ${nDays(away)} off`);
  };

  return (
    <Card className="mb-3 px-5 py-7">
      <h2 className="font-display text-2xl font-extrabold tracking-tight">One thing today</h2>
      <p className="mt-1 text-sm leading-relaxed text-muted">
        {away === 1 ? "Yesterday was a day off." : `It has been ${nDays(away)}.`} Do this and the rest comes back.
      </p>
      <div className="mt-6 flex items-center gap-4">
        <HabitIcon habit={habit} size="lg" />
        <div className="min-w-0">
          <div className="font-display text-xl font-extrabold leading-tight">{habit.name}</div>
          <p className="mt-1 text-sm text-muted">{ask}</p>
        </div>
      </div>
      <Button variant="primary" size="lg" className="mt-6 w-full" onClick={finish}>
        <Check strokeWidth={3} /> Done
      </Button>
      {usual && usual.times >= 2 && (
        <p className="mt-4 text-center text-sm text-muted">
          You usually come back after <b className="text-fg">{nDays(usual.days)}</b>. You have done it {usual.times} times.
        </p>
      )}
    </Card>
  );
}

/** The week's one true sentence. */
function ProofCard({ sunday }: { sunday: string }) {
  const history = useSoma((s) => s.history);
  const nutrition = useSoma((s) => s.nutrition);
  const habits = useSoma((s) => s.habits);
  const patchSettings = useSoma((s) => s.patchSettings);
  const proof = useMemo(() => proofFor({ history, nutrition, habits }, sunday), [history, nutrition, habits, sunday]);
  return (
    <Card className="mb-3">
      <div className="text-sm font-semibold text-muted">This week</div>
      <p className="mt-1 font-display text-xl font-extrabold leading-snug tracking-tight">{proof.title}</p>
      <p className="mt-1.5 text-sm leading-relaxed text-muted">{proof.detail}</p>
      <Button className="mt-4 w-full" onClick={() => patchSettings({ proofSeen: sunday })}>
        Got it
      </Button>
    </Card>
  );
}

/** One habit that is the wrong size, at most once a week. */
function ResizeCard({ today, offerAt }: { today: string; offerAt?: string }) {
  const habits = useSoma((s) => s.habits);
  const resizeHabit = useSoma((s) => s.resizeHabit);
  const restoreHabitSize = useSoma((s) => s.restoreHabitSize);
  const patchSettings = useSoma((s) => s.patchSettings);
  const offer = useMemo<Offer | null>(() => resizeOffer(habits, today, offerAt), [habits, today, offerAt]);
  if (!offer) return null;
  const { habit, form, way } = offer;
  const answered = () => patchSettings({ habitOfferAt: today });
  return (
    <Card className="mb-3">
      <div className="flex items-center gap-3.5">
        <HabitIcon habit={habit} />
        <div className="min-w-0">
          <h2 className="font-display text-lg font-extrabold leading-tight tracking-tight">
            {way === "smaller" ? `Make ${habit.name} smaller?` : `Ready for more of ${habit.name}?`}
          </h2>
          <p className="mt-0.5 text-sm text-muted">
            Done {form.done} of the last {form.known} days you logged.
          </p>
        </div>
      </div>
      <div className="mt-4 space-y-2">
        {offer.options.map((o) => (
          <button
            key={o.label}
            type="button"
            onClick={() => {
              const before = habit;
              resizeHabit(habit.id, o.change);
              answered();
              tapSuccess();
              toast.success(`${habit.name}: ${o.label.toLowerCase()}`, {
                action: { label: "Undo", onClick: () => restoreHabitSize(before) },
              });
            }}
            className="flex min-h-14 w-full items-center justify-between gap-3 rounded-xl bg-surface-3 px-4 py-2.5 text-left active:opacity-80"
          >
            <span className="text-sm font-bold">{o.label}</span>
            <span className="text-right text-xs text-muted">{o.note}</span>
          </button>
        ))}
      </div>
      <Button variant="ghost" className="mt-2 w-full" onClick={answered}>
        Keep it as it is
      </Button>
    </Card>
  );
}
