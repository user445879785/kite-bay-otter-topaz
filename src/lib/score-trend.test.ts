import assert from "node:assert/strict";
import { test } from "node:test";
import { averageScore, spanScores, type ScoredDay } from "./score-trend.ts";

const run = (scores: (number | null)[]): ScoredDay[] =>
  scores.map((score, i) => ({ date: String(i).padStart(3, "0"), score }));

test("a day with nothing tracked is left out, not counted as zero", () => {
  assert.equal(averageScore(run([80, null, 60])), 70);
  assert.equal(averageScore(run([null, null])), null);
});

test("day, week and month each end on the day viewed and compare with the span before", () => {
  const s = spanScores(run([...Array(30).fill(40), ...Array(23).fill(50), ...Array(6).fill(70), 91]));
  assert.deepEqual(s.day, { id: "day", score: 91, change: 21, scored: 1 });
  assert.deepEqual(s.week, { id: "week", score: 73, change: 23, scored: 7 });
  assert.equal(s.month.score, 55);
  assert.equal(s.month.change, 15);
});

test("no earlier span means no change figure", () => {
  const s = spanScores(run([null, 64]));
  assert.equal(s.day.change, null);
  assert.equal(s.week.score, 64);
  assert.equal(s.week.change, null);
});

test("a real zero counts", () => {
  assert.equal(spanScores(run([50, 0])).day.score, 0);
  assert.equal(spanScores(run([50, 0])).week.score, 25);
});
