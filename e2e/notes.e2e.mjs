// Notes on two phones: bringing a vault in, writing, links, renaming, the
// trash, and both phones seeing each other's changes. Settings as app.e2e.mjs.
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { after, before, test } from "node:test";
import { strToU8, zipSync } from "fflate";
import { chromium } from "playwright";

const APP = process.env.APP_URL ?? "http://localhost:4173/";
const SYNC = process.env.SYNC_URL ?? "http://localhost:8787";
const SHOTS = process.env.SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
let browser;
before(async () => {
  browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
});
after(async () => {
  await browser?.close();
});

async function phone(theme = "dark") {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, colorScheme: theme, serviceWorkers: "block" });
  const page = await ctx.newPage();
  page.setDefaultTimeout(10_000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto(APP, { waitUntil: "networkidle" });
  await page.waitForFunction(() => !!localStorage.getItem("soma-smart-coach-v1"));
  return { ctx, page, errors };
}
const notes = (p) =>
  p.evaluate(
    () =>
      new Promise((ok, no) => {
        const r = indexedDB.open("soma-habit-photos");
        r.onerror = () => no(r.error);
        r.onsuccess = () => {
          const q = r.result.transaction("notes").objectStore("notes").getAll();
          q.onsuccess = () => (r.result.close(), ok(q.result));
        };
      }),
  );
const text = async (p, id) => (await notes(p)).find((n) => n.id === id && !n.gone)?.text;
const until = async (f, what, ms = 15_000) => {
  for (const end = Date.now() + ms; ; await new Promise((r) => setTimeout(r, 150))) {
    if (await f()) return;
    if (Date.now() > end) assert.fail(what);
  }
};
const shot = async (p, name) => SHOTS && (await p.waitForTimeout(350), await p.screenshot({ path: `${SHOTS}/notes-${name}.png` }));
const tab = (p, name) => p.getByRole("button", { name, exact: true }).first().click();
const btn = (p, name) => p.locator(".nt-root").getByRole("button", { name, exact: true }).first().click();
const line = (p, t) => p.locator(".cm-line", { hasText: t }).first();

const VAULT = {
  "2027/Home.md": "---\ntags:\n  - home\n  - dashboard\nstatus: active\ndone: false\n---\n# Home\n\nStart at [[Training plan]] or [[journal/daily/2027-01-01|yesterday]], and **one** thing at a *time*.\n\n- [ ] Call the bank #errand\n- [x] Book the room\n- Groceries\n\t- Milk\n\t- Bread\n\n> [!tip] Keep it short\n> Three lines a day is enough.\n\n| Day | Plan |\n| --- | :-: |\n| Mon | [[Training plan\\|Push]] |\n| Tue | Rest |\n\n```js\nconst day = new Date();\nconsole.log(`Hi ${day}`);\n```\n\n```dataviewjs\ndv.list([1])\n```\n\nA ==marked== word, `code` and https://example.com\n",
  "2027/Training plan.md": "# Training plan\n\n## Week 1\nPush, pull, legs. Back to [[Home]].\n\n## Week 2\nThe same, heavier. #gym/strength\n",
  "2027/journal/daily/2027-01-01.md": "# Friday\n\nWent well. See [[Training plan#Week 2]].\n",
  "2027/projects/Bridge Street.md": "# Bridge Street\n\nDrawings due. [[Home]]\n",
  "2027/.obsidian/hidden.md": "no",
};

test("a vault comes in, is written in, and two phones keep the same notes", async () => {
  const a = await phone();
  const b = await phone("light");
  // A phone makes the code, the other joins with it.
  for (const d of [a, b]) await tab(d.page, "Setup").catch(() => tab(d.page, "Settings"));
  await a.page.getByRole("button", { name: "Set up on this device" }).click();
  await a.page.locator("input[placeholder*='workers.dev']").fill(SYNC);
  const code = (await a.page.locator("p.font-mono").innerText()).trim();
  await a.page.getByRole("button", { name: /start syncing/ }).click();
  await a.page.waitForFunction(() => !!localStorage.getItem("soma-sync-v1"));
  await b.page.getByRole("button", { name: "Join with a recovery code" }).click();
  await b.page.locator("input[placeholder*='workers.dev']").fill(SYNC);
  await b.page.locator("input[placeholder^='XXXX']").fill(code);
  await b.page.getByRole("button", { name: "Join", exact: true }).click();
  await b.page.waitForFunction(() => !!localStorage.getItem("soma-sync-v1"));
  for (const d of [a, b]) {
    await tab(d.page, "Notes");
    await d.page.locator(".nt-root").waitFor();
  }

  // In: everything but the hidden folder, without the folder around it; the other phone has it too.
  const zip = Buffer.from(zipSync(Object.fromEntries(Object.entries(VAULT).map(([k, v]) => [k, strToU8(v)]))));
  await a.page.locator(".nt-root input[type=file]").setInputFiles({ name: "2027.zip", mimeType: "application/zip", buffer: zip });
  await until(async () => (await notes(a.page)).length === 4, "the vault came in");
  await until(async () => (await notes(b.page)).length === 4, "the vault reached the other phone");

  // The file list, and a note as it should look.
  await btn(a.page, "Files");
  await a.page.locator(".nt-dir", { hasText: "journal" }).click();
  await a.page.locator(".nt-dir", { hasText: "daily" }).click();
  await shot(a.page, "files");
  await a.page.locator(".nt-side .nt-row", { hasText: "Home" }).click();
  await a.page.locator(".nt-table").waitFor();
  const seen = await a.page.locator(".cm-content").innerText();
  for (const bad of ["**", "[[", "[!tip]", "dv.list", "| ---"]) assert.ok(!seen.includes(bad), `${bad} shows`);
  assert.equal(await a.page.locator(".nt-check").count(), 2);
  assert.equal(await a.page.locator(".nt-prop").count(), 3);
  await shot(a.page, "note");

  // A tick, without the keyboard, reaches the other phone.
  const t0 = Date.now();
  await a.page.locator(".nt-check").first().tap();
  await until(async () => (await text(b.page, "Home.md"))?.includes("- [x] Call the bank"), "the tick reached the other phone");
  console.log(`# tick to other phone: ${Date.now() - t0} ms`);

  // Typing on both, in different places, keeps both.
  await btn(b.page, "Files");
  await b.page.locator(".nt-side .nt-row", { hasText: "Home" }).click();
  await line(b.page, "Groceries").click();
  await b.page.keyboard.press("End");
  await line(a.page, "Three lines").click();
  await a.page.keyboard.press("End");
  await shot(a.page, "editing");
  await Promise.all([a.page.keyboard.type(" Really."), b.page.keyboard.type(" and fruit")]);
  const both = (t) => t?.includes("is enough. Really.") && t.includes("Groceries and fruit");
  await until(async () => both(await text(a.page, "Home.md")) && both(await text(b.page, "Home.md")), "both edits on both phones", 25_000);
  assert.equal(await text(a.page, "Home.md"), await text(b.page, "Home.md"));
  assert.ok(both(await b.page.locator(".cm-content").innerText()), "and in the open note");
  await shot(b.page, "light");

  // A link opens its note; the panel shows who links here.
  await a.page.locator(".nt-link[data-link='Training plan']").first().tap();
  await until(async () => (await a.page.locator(".nt-title").innerText()).includes("Training plan"), "the link opened");
  await btn(a.page, "Backlinks and outline");
  assert.equal(await a.page.locator(".nt-right .nt-hit").count(), 3);
  await shot(a.page, "backlinks");
  await btn(a.page, "Outline");
  assert.equal(await a.page.locator(".nt-right .nt-row").count(), 3);
  await a.page.locator(".nt-shade").click({ position: { x: 10, y: 400 } });

  // Renaming takes the links along, on both.
  await a.page.locator(".nt-title").click();
  await a.page.locator(".nt-sheet input").fill("Gym plan");
  await a.page.keyboard.press("Enter");
  await until(async () => (await text(b.page, "Gym plan.md")) && (await text(b.page, "Home.md")).includes("[[Gym plan]]") && !(await text(b.page, "Training plan.md")), "the rename reached the other phone");
  assert.ok((await text(b.page, "journal/daily/2027-01-01.md")).includes("[[Gym plan#Week 2]]"));

  // Search, by tag.
  await btn(a.page, "Files");
  await btn(a.page, "Search");
  await a.page.locator(".nt-find input").fill("tag:gym");
  await until(async () => (await a.page.locator(".nt-found").count()) === 1, "one note with the tag");
  await a.page.locator(".nt-find input").fill("home drawings");
  await until(async () => (await a.page.locator(".nt-found .nt-hit").count()) > 0, "words found");
  await shot(a.page, "search");
  await a.page.keyboard.press("Escape");

  // The commands and the switcher; a note made by name.
  await btn(a.page, "Commands");
  await shot(a.page, "commands");
  await a.page.keyboard.press("Escape");
  await btn(a.page, "Go to file or new note");
  await a.page.locator(".nt-picker input").fill("Ideas");
  await a.page.keyboard.press("Enter");
  await a.page.locator(".cm-content").click();
  await a.page.keyboard.type("- [ ] one\ntwo [[Bri");
  await a.page.locator(".cm-tooltip-autocomplete li", { hasText: "Bridge Street" }).click();
  await until(async () => (await text(a.page, "Ideas.md")) === "- [ ] one\n- [ ] two [[Bridge Street]]", `typed: ${JSON.stringify(await text(a.page, "Ideas.md"))}`);

  // Thrown away on one, gone on the other, and back again.
  await btn(a.page, "Files");
  await a.page.locator(".nt-tabs").getByRole("button", { name: "Files" }).click();
  await a.page.locator(".nt-side .nt-row", { hasText: "Ideas" }).click({ button: "right" });
  await a.page.locator(".nt-item", { hasText: "Move to trash" }).click();
  await until(async () => (await notes(b.page)).some((n) => n.id === "Ideas.md" && n.gone), "the trash reached the other phone");
  await btn(b.page, "Files");
  await btn(b.page, "Trash");
  await b.page.locator(".nt-hit", { hasText: "Ideas" }).click();
  await until(async () => await text(a.page, "Ideas.md"), "put back on both");
  await a.page.keyboard.press("Escape");

  await btn(a.page, "Commands");
  await a.page.locator(".nt-item", { hasText: "Open graph view" }).click();
  await a.page.waitForTimeout(2500);
  await shot(a.page, "graph");
  await a.page.keyboard.press("Escape");

  // Closed and opened again: the same note, and everything in it.
  assert.ok(!(await a.page.evaluate(() => localStorage.getItem("soma-smart-coach-v1"))).includes("Call the bank"), "notes are out of the small storage");
  // The last words typed, and the app gone at once.
  await btn(a.page, "Go to file or new note");
  await a.page.locator(".nt-picker input").fill("Ideas");
  await a.page.keyboard.press("Enter");
  await a.page.locator(".cm-content").click();
  await a.page.keyboard.press("Control+End");
  await a.page.keyboard.type(" last words");
  await a.page.reload({ waitUntil: "load" });
  await tab(a.page, "Notes");
  await a.page.locator(".cm-content").waitFor();
  await until(async () => (await text(a.page, "Ideas.md"))?.endsWith("last words"), "the last words are kept");
  assert.equal((await notes(a.page)).filter((n) => !n.gone).length, 5);
  await btn(a.page, "Files");
  await a.page.locator(".nt-foot button", { hasText: "SOMA" }).click();
  await until(async () => (await a.page.locator(".nt-root").count()) === 0, "back in SOMA");
  assert.deepEqual(a.errors, []);
  assert.deepEqual(b.errors, []);
  await a.ctx.close();
  await b.ctx.close();
});
