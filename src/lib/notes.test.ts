import assert from "node:assert/strict";
import { test } from "node:test";
import { asNotes, dailyBlock, isNotePath, linkTasks, noteTasks, planMirror, setSomaBlock, SOMA_END, SOMA_START, weekBlock } from "./notes.ts";

test("only Markdown outside hidden folders is a note", () => {
  assert.ok(isNotePath("Daily/2026-10-28.md"));
  assert.ok(!isNotePath(".obsidian/workspace.md"));
  assert.ok(!isNotePath("img/cover.png"));
  assert.deepEqual(asNotes([{ id: "a.md", text: "x", mtime: 5 }, { id: "a.md" }, { id: 3 }]), [{ id: "a.md", text: "x", mtime: 5 }]);
});

test("a mirror takes new files, writes newer notes, and drops notes whose file went", () => {
  const notes = [
    { id: "same.md", text: "a", mtime: 100 },
    { id: "edited-on-tablet.md", text: "new", mtime: 9000 },
    { id: "edited-on-pc.md", text: "old", mtime: 100 },
    { id: "from-phone.md", text: "hi", mtime: 6000 },
    { id: "deleted-here.md", text: "bye", mtime: 100 },
  ];
  const files = [
    { path: "same.md", text: "a", modified: 200 },
    { path: "edited-on-tablet.md", text: "old", modified: 1000 },
    { path: "edited-on-pc.md", text: "new", modified: 4000 },
    { path: "brand-new.md", text: "n", modified: 4500 },
    { path: ".obsidian/app.md", text: "{}", modified: 4500 },
  ];
  const plan = planMirror(files, notes, 5000);
  assert.deepEqual(plan.put.map((n) => n.id).sort(), ["brand-new.md", "edited-on-pc.md"]);
  assert.deepEqual(plan.write.map((w) => w.path).sort(), ["edited-on-tablet.md", "from-phone.md"]);
  assert.deepEqual(plan.remove, ["deleted-here.md"]);
  // The first mirror never deletes: a note with no file is written.
  assert.deepEqual(planMirror([], notes.slice(4), 0).write.map((w) => w.path), ["deleted-here.md"]);
});

test("the SOMA block is replaced in place, and added once", () => {
  const once = setSomaBlock("# Day\n\nmy words\n", "A");
  assert.equal(once, `# Day\n\nmy words\n\n${SOMA_START}\nA\n${SOMA_END}\n`);
  const twice = setSomaBlock(once.replace("my words", "mine"), "B");
  assert.equal(twice, `# Day\n\nmine\n\n${SOMA_START}\nB\n${SOMA_END}\n`);
});

test("checkboxes become to-dos, and ticks go both ways", () => {
  const text = "- [ ] Call the bank\n- [x] Old ^s-t1\n- [ ] Pay rent ^s-t2\n" + `${SOMA_START}\n- [ ] generated\n${SOMA_END}`;
  assert.equal(noteTasks(text).length, 3);
  const r = linkTasks(text, [{ id: "t1", text: "Old", done: false }, { id: "t2", text: "Pay rent", done: true }], () => "n1");
  assert.deepEqual(r.create, [{ id: "n1", text: "Call the bank" }]);
  assert.deepEqual(r.done, ["t1"]);
  assert.ok(r.text.startsWith("- [ ] Call the bank ^s-n1\n- [x] Old ^s-t1\n- [x] Pay rent ^s-t2\n"));
  assert.ok(r.text.includes("- [ ] generated"));
});

test("the daily note carries the session and the body, and leaves out what was not logged", () => {
  const base = { date: "2026-12-01", plan: [], todos: [], habits: [], readingMin: 0 };
  const text = dailyBlock({
    ...base,
    training: {
      split: "Push", minutes: 68, sets: 24, volume: 11400, kcal: 420,
      lifts: [{ name: "Bench Press", top: "80 kg × 6", pr: true }, { name: "Dips", top: "BW × 12", pr: false }],
    },
    body: { sleepH: 7.25, weight: 78.4, cals: 1923, calsGoal: 2300, protein: 142, proteinGoal: 160, waterMl: 2100, waterGoalMl: 3500 },
  });
  assert.ok(text.includes("**Push** · 68 min · 24 sets · 11,400 kg volume · 420 kcal"));
  assert.ok(text.includes("- Bench Press: 80 kg × 6 · 🏆 PR"));
  assert.ok(text.includes("- Dips: BW × 12\n"));
  assert.ok(text.includes("- Sleep: 7.3 h\n"));
  assert.ok(text.includes("- Food: 1,923 / 2,300 kcal · 142 / 160 g protein"));
  assert.ok(text.includes("- Water: 2.1 / 3.5 L"));
  assert.ok(dailyBlock({ ...base, training: "rest" }).includes("## Training\nRest day."));
  const empty = dailyBlock({ ...base, body: {} });
  assert.ok(empty.includes("No session logged."));
  assert.ok(!empty.includes("## Body"));
});

test("the weekly review sums the training and averages the body", () => {
  const text = weekBlock({
    week: "2026-W49", from: "2026-11-30", to: "2026-12-06", habits: [], readingMin: 0, sessions: 2,
    goalsDone: 0, goalsTotal: 0, todosDone: 0, todosTotal: 0,
    training: { sets: 48, volume: 22000, days: [{ day: "Mon", split: "Push" }, { day: "Wed", split: "Pull" }], prs: [{ name: "Row", top: "70 kg × 8" }] },
    body: { sleepAvg: 7.1, sleepNights: 5, weightFrom: 79, weightTo: 78.4, calsAvg: 2050, proteinAvg: 140, foodDays: 6 },
  });
  assert.ok(text.includes("- Training: 2 sessions · 48 sets · 22,000 kg volume"));
  assert.ok(text.includes("- Mon: Push\n- Wed: Pull"));
  assert.ok(text.includes("- 🏆 Row: 70 kg × 8"));
  assert.ok(text.includes("- Weight: 79 → 78.4 kg (−0.6 kg)"));
  assert.ok(text.includes("- Food: 2,050 kcal · 140 g protein a day (6 days logged)"));
});
