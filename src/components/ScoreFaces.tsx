import { RingSet } from "@/components/RingSet";
import type { ScoredDay, SpanId, SpanScore } from "@/lib/score-trend";
import { getLocalDateKey, parseLocalDateKey } from "@/lib/soma";
import { cn } from "@/lib/utils";

const SPANS: { id: SpanId; label: string; sub: string; from: string; to: string }[] = [
  { id: "day", label: "Day", sub: "today", from: "#64d2ff", to: "#0a9dff" },
  { id: "week", label: "Week", sub: "last 7 days", from: "#9dff3c", to: "#30d158" },
  { id: "month", label: "Month", sub: "last 30 days", from: "#da8fff", to: "#a64dff" },
];
const CHART_DAYS = 14;

const shortDate = (key: string) =>
  parseLocalDateKey(key).toLocaleDateString(undefined, { day: "numeric", month: "short" });

/** Left: a ring each for the day, week and month. Right: the daily score. */
export function ScoreRingsFace({ days, spans, date }: { days: ScoredDay[]; spans: Record<SpanId, SpanScore>; date: string }) {
  const isToday = date === getLocalDateKey(new Date());
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 font-display text-base font-bold tracking-tight">Score</div>
      <div className="grid min-h-0 flex-1 grid-cols-2 gap-4">
        <div className="flex min-w-0 flex-col items-center justify-center gap-4">
          <RingSet
            px={132}
            arrows={false}
            animate={false}
            rings={SPANS.map((s) => ({ f: (spans[s.id].score ?? 0) / 100, from: s.from, to: s.to }))}
          />
          <div className="grid w-full grid-cols-3 gap-1 text-center">
            {SPANS.map((s) => (
              <div key={s.id} className="min-w-0">
                <div className="font-display text-xl font-extrabold leading-none tabular" style={{ color: s.from }}>
                  {spans[s.id].score ?? "–"}
                </div>
                <div className="mt-1 text-[0.62rem] font-bold text-muted">{s.label}</div>
              </div>
            ))}
          </div>
        </div>
        <div className="flex min-w-0 flex-col">
          <div className="mb-2 text-[0.62rem] font-bold text-muted">Daily, last {CHART_DAYS} days</div>
          <ScoreChart days={days.slice(-CHART_DAYS)} endLabel={isToday ? "Today" : shortDate(date)} />
        </div>
      </div>
    </div>
  );
}

function ScoreChart({ days, endLabel }: { days: ScoredDay[]; endLabel: string }) {
  const said = days.map((d) => `${shortDate(d.date)} ${d.score ?? "nothing logged"}`).join(", ");
  return (
    <div className="flex min-h-0 flex-1 flex-col" role="img" aria-label={`Daily score: ${said}`}>
      <div className="relative min-h-0 flex-1">
        {[100, 50, 0].map((v) => (
          <div key={v} className="absolute inset-x-0 border-t border-border" style={{ bottom: `${v}%` }}>
            {v > 0 && <span className="absolute left-0 top-0.5 text-[0.55rem] font-semibold tabular text-faint">{v}</span>}
          </div>
        ))}
        <div className="absolute inset-y-0 left-5 right-0 flex items-end gap-[3px]">
          {days.map((d, i) => (
            <div
              key={d.date}
              className={cn("min-w-0 flex-1 rounded-t-[3px]", d.score == null && "bg-fg/15")}
              style={
                d.score == null
                  ? { height: 2 }
                  : { height: `max(3px, ${d.score}%)`, background: SPANS[0]!.from, opacity: i === days.length - 1 ? 1 : 0.5 }
              }
            />
          ))}
        </div>
      </div>
      <div className="mt-1 flex justify-between pl-5 text-[0.58rem] font-semibold text-faint">
        <span>{shortDate(days[0]!.date)}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}

/** The same three scores as progress bars, each against the span before it. */
export function ScoreBarsFace({ spans, date }: { spans: Record<SpanId, SpanScore>; date: string }) {
  const isToday = date === getLocalDateKey(new Date());
  const before: Record<SpanId, string> = { day: "the day before", week: "the week before", month: "the month before" };
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="mb-2 font-display text-base font-bold tracking-tight">Score progress</div>
      <div className="flex min-h-0 flex-1 flex-col justify-around">
        {SPANS.map((s) => {
          const { score, change } = spans[s.id];
          return (
            <div key={s.id}>
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-sm font-bold">{s.label}</span>
                  <span className="ml-1.5 text-[0.68rem] text-faint">
                    {s.id === "day" && !isToday ? shortDate(date) : s.sub}
                  </span>
                </div>
                <div className="shrink-0 font-display font-extrabold tabular" style={{ color: s.from }}>
                  <span className="text-2xl">{score ?? "–"}</span>
                  <span className="text-xs text-faint">/100</span>
                </div>
              </div>
              <div
                role="progressbar"
                aria-label={`${s.label} score`}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={score ?? undefined}
                className="mt-1.5 h-2.5 w-full overflow-hidden rounded-full"
                style={{ background: `${s.from}2e` }}
              >
                <div
                  className="h-full rounded-full"
                  style={{ width: `${score ?? 0}%`, background: `linear-gradient(90deg, ${s.to}, ${s.from})` }}
                />
              </div>
              <div className="mt-1 text-[0.68rem] text-faint tabular">
                {score == null
                  ? "Nothing tracked yet"
                  : change == null
                    ? "Nothing earlier to compare with"
                    : change === 0
                      ? `Same as ${before[s.id]}`
                      : `${Math.abs(change)} ${change > 0 ? "above" : "below"} ${before[s.id]}`}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
