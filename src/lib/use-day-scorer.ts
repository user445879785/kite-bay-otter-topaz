import { useMemo } from "react";
import { bodyweightOn, buildDayInputs, previousSameSplit } from "@/lib/day-inputs";
import { scoreDay, type DayScore } from "@/lib/day-score";
import { isRestSplit } from "@/lib/programs";
import { TREND_DAYS, spanScores, toScored } from "@/lib/score-trend";
import { SomaIntelligenceEngine, addDays, getLocalDateKey, parseLocalDateKey } from "@/lib/soma";
import { useActiveProgram, useSoma } from "@/lib/store";

/**
 * Any day's score, by date. One place for what a rest day, a skipped day and a
 * first-ever session mean, so every card scoring a run of days agrees.
 */
export function useDayScorer(): (date: string) => DayScore {
  const history = useSoma((s) => s.history);
  const nutrition = useSoma((s) => s.nutrition);
  const habits = useSoma((s) => s.habits);
  const hunger = useSoma((s) => s.hunger);
  const restDays = useSoma((s) => s.restDays);
  const overrides = useSoma((s) => s.settings.scheduleOverrides);
  const phase = useSoma((s) => s.settings.phase);
  const program = useActiveProgram();

  return useMemo(() => {
    const firstSession = Object.keys(history).sort()[0] ?? null;
    return (date: string) => {
      const p = SomaIntelligenceEngine.getProgramProjectedDay(new Date(`${date}T12:00:00`), overrides, program);
      const trainingDay = !p.isRest && !isRestSplit(p.split);
      const session = history[date] ?? null;
      return scoreDay(
        buildDayInputs({
          date,
          session,
          previous: previousSameSplit(history, date),
          nutrition,
          isRestDay: !session && (!!restDays[date] || !trainingDay),
          isTrainingDay: trainingDay,
          firstSession,
          bodyweightKg: bodyweightOn(nutrition, date),
          hunger,
          phase,
          habits,
        }),
      );
    };
  }, [history, nutrition, habits, hunger, restDays, overrides, phase, program]);
}

/** The last two months of day scores ending on `date`, and the three averages. */
export function useScoreTrend(date: string) {
  const scoreOf = useDayScorer();
  return useMemo(() => {
    const end = parseLocalDateKey(date);
    const days = Array.from({ length: TREND_DAYS }, (_, i) => {
      const d = getLocalDateKey(addDays(end, i - TREND_DAYS + 1));
      return toScored(d, scoreOf(d));
    });
    return { days, spans: spanScores(days) };
  }, [date, scoreOf]);
}
