import assert from "node:assert/strict";
import { test } from "node:test";
import { planMirror, type Note } from "./notes.ts";
import {
  backlinks, cleanName, combineNotes, conflictCopy, dailyFolder, fillTemplate, folderTree, freePath, fuzzy, merge3, mergeNote, outline, planImport, planRename,
  properties, resolver, search, setProperty, tagsOf, wikiLinks,
} from "./notes-index.ts";

const n = (id: string, text = "", mtime = 1): Note => ({ id, text, mtime });

test("links are read outside code only", () => {
  const t = "[[A]] `[[B]]` ![[C#h|see]]\n```\n[[D]]\n```\n> ```js\n> [[E]]\n> ```\n[[#here]] [[]]";
  assert.deepEqual(wikiLinks(t).map((l) => [l.target, l.sub, l.alias, l.embed]), [["A", "", undefined, false], ["C", "#h", "see", true], ["", "#here", undefined, false]]);
});

test("a name means the nearest note", () => {
  const r = resolver([n("Home.md"), n("a/Plan.md"), n("b/c/Plan.md"), n("b/Plan.md"), { ...n("Old.md"), gone: true }]);
  assert.equal(r("plan", "a/x.md"), "a/Plan.md");
  assert.equal(r("c/Plan", "a/x.md"), "b/c/Plan.md");
  assert.equal(r("Plan", "z.md"), "a/Plan.md");
  assert.equal(r("Old", "z.md"), null);
  assert.equal(r("", "z.md"), "z.md");
});

test("a rename takes its links along, and only those", () => {
  const notes = [n("Plan.md", "me [[Plan]]"), n("x/L.md", "[[Plan]] [[plan#a|the]] ![[Plan]] `[[Plan]]` [[Home]]"), n("Home.md", "no"), n("x/Big.md")];
  const p = planRename(notes, new Map([["Plan.md", "x/New.md"]]), 50);
  assert.deepEqual(p.drop, ["Plan.md"]);
  assert.deepEqual(p.put.map((x) => [x.id, x.text]), [["x/New.md", "me [[New]]"], ["x/L.md", "[[New]] [[New#a|the]] ![[New]] `[[Plan]]` [[Home]]"]]);
  // A name that is also another note's becomes a path.
  const q = planRename([n("A.md"), n("d/B.md"), n("d/L.md", "[[A]]")], new Map([["A.md", "B.md"]]), 50);
  assert.equal(q.put.find((x) => x.id === "d/L.md")!.text, "[[B]]", "B at the top is an exact path");
  const s = planRename([n("A.md"), n("d/B.md"), n("d/L.md", "[[A]]")], new Map([["A.md", "e/B.md"]]), 50);
  assert.equal(s.put.find((x) => x.id === "d/L.md")!.text, "[[e/B]]");
});

test("moving a note whose links were to a neighbour keeps them meaning it", () => {
  const p = planRename([n("a/X.md", "[[Y]]"), n("a/Y.md"), n("b/Y.md")], new Map([["a/X.md", "b/X.md"]]), 9);
  assert.equal(p.put[0]!.text, "[[a/Y]]");
});

test("backlinks, outline, tags", () => {
  const notes = [n("A.md", "x"), n("B.md", "one\ntwo [[A]] [[a]]\n"), n("C.md", "the word A")];
  assert.deepEqual(backlinks(notes, "A.md"), [{ id: "B.md", line: 1, text: "two [[A]] [[a]]" }]);
  assert.deepEqual(outline("# A **b**\n```\n# no\n```\n## [[X|y]] #\n#tag"), [{ level: 1, text: "A b", line: 0 }, { level: 2, text: "y", line: 4 }]);
  assert.deepEqual(tagsOf("---\ntags: [a, b]\ncolor: #fff\n---\n#c/d x#no #1 `#e` (#A) #été"), ["a", "b", "c/d", "été"]);
});

test("properties are read and set without touching the rest", () => {
  const t = '---\ntitle: "A: b"\ntags:\n  - x\n  - y\n# mine\ndone: true\n---\nbody\n';
  assert.deepEqual(properties(t).props.map((p) => [p.key, p.value, p.list]), [["title", "A: b", undefined], ["tags", "", ["x", "y"]], ["done", "true", undefined]]);
  assert.equal(setProperty(t, "done", "false"), t.replace("true", "false"));
  assert.equal(setProperty(t, "new", "a: b"), t.replace("done: true\n", 'done: true\nnew: "a: b"\n'));
  assert.equal(setProperty("body", "a", ["1"]), "---\na:\n  - 1\n---\nbody");
  assert.equal(setProperty(t, "title", null), t.replace('title: "A: b"\n', ""));
  assert.deepEqual(properties("--- \nno end"), { props: [], end: 0 });
});

test("search needs every word, and filters", () => {
  const notes = [n("Été.md", "Le café #food"), n("x/B.md", "cafe and tea"), n("C.md", "tea")];
  assert.deepEqual(search(notes, "cafe").map((h) => h.note.id).sort(), ["x/B.md", "Été.md"].sort());
  assert.deepEqual(search(notes, "cafe tea").map((h) => h.note.id), ["x/B.md"]);
  assert.deepEqual(search(notes, "tag:#food").map((h) => h.note.id), ["Été.md"]);
  assert.deepEqual(search(notes, 'path:x "and tea"').map((h) => h.note.id), ["x/B.md"]);
  assert.ok(fuzzy("hab", "Habit Tracker") > fuzzy("hab", "The habit") && fuzzy("htr", "Habit Tracker") > 0 && !fuzzy("zz", "Habit"));
});

test("two edits in different places merge; in the same place they don't", () => {
  const b = "a\nb\nc\nd";
  assert.equal(merge3(b, "A\nb\nc\nd", "a\nb\nc\nd\ne"), "A\nb\nc\nd\ne");
  assert.equal(merge3(b, "a\nb\nc\nd\ne", "A\nb\nc\nd"), "A\nb\nc\nd\ne");
  assert.equal(merge3(b, "a\nX\nc\nd", "a\nY\nc\nd"), null);
  assert.equal(merge3(b, "a\nb\nc\nd\n1", "a\nb\nc\nd\n2"), null);
  assert.equal(merge3(b, b, "z"), "z");
  assert.equal(merge3("", "x", "y"), null);
});

test("the other device's version is kept beside this one", () => {
  const notes = [n("d/A.md", "mine")];
  const c = conflictCopy(notes, JSON.stringify(n("d/A.md", "theirs")))!;
  assert.equal(c.id, "d/A (other device).md");
  assert.equal(c.text, "theirs");
  assert.equal(conflictCopy([n("d/A.md", "mine and theirs")], JSON.stringify(n("d/A.md", "theirs"))), null);
  assert.equal(conflictCopy([...notes, c], JSON.stringify(n("d/A.md", "theirs"))), null);
});

test("an import drops the folder around it and overwrites nothing", () => {
  const files = [
    { path: "2027/A.md", text: "a\r\nb" }, { path: "2027/.obsidian/x.md", text: "" }, { path: "2027/d/B.md", text: "new" },
    { path: "2027/Same.md", text: "s" }, { path: "2027/big.md", text: "x".repeat(20) }, { path: "2027/p.png", text: "" }, { path: "2027/../e.md", text: "" },
  ];
  const r = planImport(files, [n("d/B.md", "mine"), n("Same.md", "s")], 7, 10);
  assert.deepEqual(r, { put: [n("A.md", "a\nb", 7)], same: 1, kept: 1, big: 1 });
});

test("names, folders, daily notes, templates", () => {
  assert.equal(cleanName(' a/b:c?  "d". '), "a b c d");
  assert.equal(freePath([n("d/A.md"), n("d/a 2.md")], "d", "A"), "d/A 3.md");
  assert.equal(dailyFolder([n("j/d/2026-12-31.md"), n("j/d/2026-12-30.md"), n("2026-01-01.md")]), "j/d");
  assert.equal(fillTemplate("# {{title}} {{date:dddd D MMMM [at] HH:mm}}", "T", new Date(2027, 0, 2, 9, 5)), "# T Saturday 2 January at 09:05");
  const t = folderTree([n("b/2.md"), n("b/10.md"), n("A.md"), { ...n("c/x.md"), gone: true }], "name", ["empty"]);
  assert.deepEqual(t.folders.map((f) => [f.name, f.count]), [["b", 2], ["empty", 0]]);
  assert.deepEqual(t.folders[0]!.notes.map((x) => x.id), ["b/2.md", "b/10.md"]);
});

test("a note in the trash takes its file along, unless the file is newer", () => {
  const gone: Note = { id: "a.md", text: "x", mtime: 5000, gone: true };
  const f = (modified: number) => [{ path: "a.md", text: "x", modified }];
  assert.deepEqual(planMirror(f(1000), [gone], 9000), { put: [], remove: [], write: [], trash: ["a.md"] });
  assert.deepEqual(planMirror(f(8000), [gone], 9000).put, [{ id: "a.md", text: "x", mtime: 8000 }]);
  assert.deepEqual(planMirror([], [gone], 0), { put: [], remove: [], write: [], trash: [] });
});

test("two versions of a note's record become one", () => {
  const j = (text: string, mtime: number, gone?: true) => JSON.stringify({ id: "a.md", text, mtime, ...(gone ? { gone } : {}) });
  assert.deepEqual(mergeNote(j("1\n2\n3", 1), j("A\n2\n3", 2), j("1\n2\nB", 3)), { value: j("A\n2\nB", 4) });
  assert.deepEqual(mergeNote(j("1", 1), j("A", 2), j("B", 3)), { value: j("A", 2), copy: j("B", 3) });
  assert.deepEqual(mergeNote(null, j("A", 2), j("B", 3)), { value: j("A", 2), copy: j("B", 3) });
  assert.deepEqual(mergeNote(null, j("A", 2, true), j("B", 1)), { value: j("B", 1) });
});

test("at start: what is kept, then what had not got there, then what is in memory", () => {
  const r = combineNotes(
    [n("a.md", "kept", 5), n("b.md", "kept", 5), n("c.md", "kept", 5)],
    [{ id: "a.md", note: n("a.md", "typed last", 6) }, { id: "b.md", note: null }, { id: "c.md", note: n("c.md", "older", 4) }],
    [n("d.md", "before the move", 1), n("c.md", "old copy", 3)],
  );
  assert.deepEqual(r.map((x) => [x.id, x.text]), [["a.md", "typed last"], ["c.md", "kept"], ["d.md", "before the move"]]);
});
