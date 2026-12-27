import type { DayScore } from "./day-score.ts";

/**
 * The day score over time: the day, the week, the month.
 *
 * Week and month are ROLLING, ending on the day being viewed, and average only
 * days that had something tracked — the same rule the "Your week" card uses, so
 * the two can never show different figures for the same seven days.
 */
export interface ScoredDay {
  date: string;
  /** null when nothing was tracked that day: unknown, not zero. */
  score: number | null;
}

export type SpanId = "day" | "week" | "month";

export interface SpanScore {
  id: SpanId;
  score: number | null;
  /** Points against the span of the same length just before it, or null. */
  change: number | null;
  /** Days in the span with a score. */
  scored: number;
}

export const SPAN_DAYS: Record<SpanId, number> = { day: 1, week: 7, month: 30 };
/** Two months, so the month has one before it to be compared with. */
export const TREND_DAYS = SPAN_DAYS.month * 2;

export const toScored = (date: string, s: DayScore): ScoredDay => ({
  date,
  score: s.tracked > 0 ? s.score : null,
});

export function averageScore(days: ScoredDay[]): number | null {
  const got = days.filter((d) => d.score != null);
  return got.length ? Math.round(got.reduce((t, d) => t + d.score!, 0) / got.length) : null;
}

/** `days` oldest first, the last one being the day viewed. */
export function spanScores(days: ScoredDay[]): Record<SpanId, SpanScore> {
  const span = (id: SpanId): SpanScore => {
    const n = SPAN_DAYS[id];
    const now = days.slice(-n);
    const before = days.slice(-2 * n, -n);
    const score = averageScore(now);
    const prev = averageScore(before);
    return {
      id,
      score,
      change: score != null && prev != null ? score - prev : null,
      scored: now.filter((d) => d.score != null).length,
    };
  };
  return { day: span("day"), week: span("week"), month: span("month") };
}
