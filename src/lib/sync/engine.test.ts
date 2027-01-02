import assert from "node:assert/strict";
import { test } from "node:test";
import { newSecret, secretToCode } from "./crypto.ts";
import { SyncEngine, type SyncHost, type SyncMeta } from "./engine.ts";
import { handle, memoryStorage } from "./server-core.ts";

const URL_ = "https://sync.test";

function device(server: ReturnType<typeof memoryStorage>, initial: Record<string, unknown>) {
  let state = structuredClone(initial);
  let meta: SyncMeta | null = null;
  const host: SyncHost = {
    read: () => state,
    write: (next) => {
      state = { ...state, ...next };
    },
    load: () => (meta ? structuredClone(meta) : null),
    save: (m) => {
      meta = m ? structuredClone(m) : null;
    },
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => handle(new Request(String(input), init), server)) as typeof fetch,
  };
  return { engine: new SyncEngine(host), get: () => state, set: (s: Record<string, unknown>) => (state = s) };
}

test("phone creates, PC joins, edits flow both ways and merge", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const phone = device(server, {
    settings: { accent: "#f00", uiScale: 1.2 },
    todos: [{ id: "a", text: "Audit client X" }],
    nutrition: { "2026-10-04": { items: [{ name: "Oats" }] } },
  });
  const pc = device(server, { settings: { uiScale: 0.9 }, todos: [{ id: "seed", text: "sample" }], nutrition: {} });

  await phone.engine.enable(URL_, code, "create");
  await pc.engine.enable(URL_, code, "join");
  assert.deepEqual(
    (pc.get().todos as { id: string }[]).map((t) => t.id).sort(),
    ["a", "seed"],
    "joining merges: the PC gets the phone's data and keeps its own",
  );
  assert.equal((pc.get().settings as { uiScale: number }).uiScale, 0.9, "display size stays per device");

  // PC ticks the task; phone logs lunch. Both sync.
  pc.set({ ...pc.get(), todos: [{ id: "a", text: "Audit client X", done: true }] });
  await pc.engine.sync();
  await phone.engine.sync();
  phone.set({ ...phone.get(), nutrition: { "2026-10-04": { items: [{ name: "Oats" }, { name: "Rice" }] } } });
  await pc.engine.sync();
  await phone.engine.sync();
  await pc.engine.sync();

  assert.deepEqual(phone.get().todos, [{ id: "a", text: "Audit client X", done: true }]);
  assert.equal((pc.get().nutrition as Record<string, { items: unknown[] }>)["2026-10-04"]!.items.length, 2);
});

test("a wrong code cannot read or join", async () => {
  const server = memoryStorage();
  const phone = device(server, { todos: [{ id: "a", text: "secret client" }] });
  await phone.engine.enable(URL_, secretToCode(newSecret()), "create");
  const stranger = device(server, { todos: [] });
  await stranger.engine.enable(URL_, secretToCode(newSecret()), "join");
  assert.deepEqual(stranger.get().todos, [], "a different code is a different, empty vault");
  await assert.rejects(stranger.engine.enable(URL_, "not-a-code", "join"));
});

test("a device on an older version does not delete data it does not know about", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const pc = device(server, { todos: [], timeEntries: [] });
  await pc.engine.enable(URL_, code, "create");
  const phone = device(server, { todos: [] });
  await phone.engine.enable(URL_, code, "join");
  pc.set({ ...pc.get(), timeEntries: [{ id: "t1", projectId: "p", start: 1, end: 2 }] });
  await pc.engine.sync();
  // The old phone pulls the entry into state, but its app keeps no such field.
  await phone.engine.sync();
  const { timeEntries: _drop, ...without } = phone.get() as Record<string, unknown>;
  void _drop;
  phone.set(without);
  await phone.engine.sync();
  await pc.engine.sync();
  assert.deepEqual(pc.get().timeEntries, [{ id: "t1", projectId: "p", start: 1, end: 2 }]);
});

test("a pull can be undone, and the undo reaches the other device; later edits survive it", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const phone = device(server, { todos: [{ id: "a", text: "Audit" }, { id: "b", text: "Invoice" }] });
  const pc = device(server, {});
  let hist: import("./engine.ts").SyncHistoryEntry[] = [];
  const pcHost = (pc.engine as unknown as { host: SyncHost }).host;
  pcHost.loadHistory = () => hist;
  pcHost.saveHistory = (h) => (hist = h);
  await phone.engine.enable(URL_, code, "create");
  await pc.engine.enable(URL_, code, "join");
  hist = []; // joining is itself undoable; this test is about the pull after it

  // The phone (an old version, say) renames one task and deletes the other.
  phone.set({ todos: [{ id: "a", text: "WRONG" }] });
  await phone.engine.sync();
  await pc.engine.sync();
  assert.deepEqual(pc.get().todos, [{ id: "a", text: "WRONG" }]);
  assert.equal(hist.length, 1);

  // Meanwhile nothing else changed on the PC; undo puts both back and pushes.
  const n = await pc.engine.undo(hist[0]!.at);
  assert.ok(n >= 2);
  assert.deepEqual(pc.get().todos, [{ id: "a", text: "Audit" }, { id: "b", text: "Invoice" }]);
  await phone.engine.sync();
  assert.deepEqual(phone.get().todos, [{ id: "a", text: "Audit" }, { id: "b", text: "Invoice" }]);
  assert.equal(hist.length, 0);

  // A record edited after the pull is not rolled back.
  phone.set({ todos: [{ id: "a", text: "Phone edit" }, { id: "b", text: "Invoice" }] });
  await phone.engine.sync();
  await pc.engine.sync();
  pc.set({ todos: [{ id: "a", text: "PC edit since" }, { id: "b", text: "Invoice" }] });
  await pc.engine.undo(hist[hist.length - 1]!.at);
  assert.equal((pc.get().todos as { text: string }[])[0]!.text, "PC edit since");
});

test("a daily backup is kept on the server and a restore brings that day back to every device", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const phone = device(server, { projects: [{ id: "p", name: "Audit" }], settings: { accent: "#f00" } });
  const pc = device(server, {});
  await phone.engine.enable(URL_, code, "create");
  await pc.engine.enable(URL_, code, "join");
  await phone.engine.sync(); // first sync of the day uploads the backup
  const list = await pc.engine.backups();
  assert.equal(list.length, 1);

  // Something goes wrong: the project is wiped and the accent changed.
  phone.set({ projects: [], settings: { accent: "#0f0" } });
  await phone.engine.sync();
  await pc.engine.sync();
  assert.deepEqual(pc.get().projects, []);

  const n = await pc.engine.restoreBackup(list[0]!.day);
  assert.ok(n >= 2);
  assert.deepEqual(pc.get().projects, [{ id: "p", name: "Audit" }]);
  await phone.engine.sync();
  assert.deepEqual(phone.get().projects, [{ id: "p", name: "Audit" }]);
  assert.equal((phone.get().settings as { accent: string }).accent, "#f00");
});

test("the server keeps backups for 30 days and refuses junk", async () => {
  const { handle: h, memoryStorage: mem } = await import("./server-core.ts");
  const store = mem();
  const headers = { "X-Vault": "vault1234", Authorization: `Bearer ${"t".repeat(40)}`, "Content-Type": "application/json" };
  const post = (body: unknown) => h(new Request("https://s/v1/backup", { method: "POST", headers, body: JSON.stringify(body) }), store);
  assert.equal((await post({ day: "2020-01-01", part: 0, parts: 1, blob: "x" })).status, 200);
  // The next upload prunes anything older than 30 days.
  assert.equal((await post({ day: "2999-01-01", part: 0, parts: 2, blob: "a" })).status, 200);
  assert.equal((await post({ day: "bad", part: 0, parts: 1, blob: "x" })).status, 400);
  assert.equal((await post({ day: "2999-01-02", part: 3, parts: 2, blob: "x" })).status, 400);
  const list = (await (await h(new Request("https://s/v1/backups", { headers }), store)).json()) as { items: { day: string }[] };
  assert.deepEqual(list.items.map((b) => b.day), [], "the old day was pruned, and a half-uploaded day is not listed");
  assert.equal((await post({ day: "2999-01-01", part: 1, parts: 2, blob: "b" })).status, 200);
  const again = (await (await h(new Request("https://s/v1/backups", { headers }), store)).json()) as { items: { day: string }[] };
  assert.deepEqual(again.items.map((b) => b.day), ["2999-01-01"]);
});

test("a device that kept logging with sync off can rejoin without losing either side", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const pc = device(server, {
    todos: [{ id: "a", text: "shared" }],
    nutrition: { "2026-10-27": { items: [{ name: "Oats" }] } },
    settings: { kcalTarget: 2500 },
    timeEntries: [],
  });
  await pc.engine.enable(URL_, code, "create");

  // Weeks apart: the PC logs time and a meal; the phone, sync off, logs workouts and the same day's food.
  pc.set({
    ...pc.get(),
    timeEntries: [{ id: "t1", min: 30 }],
    todos: [{ id: "a", text: "shared, edited on the PC" }],
    settings: { kcalTarget: 2800 },
    nutrition: { "2026-10-27": { items: [{ name: "Oats" }] }, "2026-12-16": { items: [{ name: "PC lunch" }] } },
  });
  await pc.engine.sync();
  const phone = device(server, {
    todos: [{ id: "a", text: "shared" }, { id: "b", text: "phone only" }],
    nutrition: { "2026-10-27": { items: [{ name: "Oats" }] }, "2026-12-16": { items: [{ name: "Phone breakfast" }, { name: "Phone lunch" }] } },
    history: { "2026-12-10": { lifts: 5 } },
    settings: { kcalTarget: 2500 },
    timeEntries: [],
  });

  await phone.engine.enable(URL_, code, "merge");
  await pc.engine.sync();

  for (const d of [phone, pc]) {
    const s = d.get() as Record<string, any>;
    assert.deepEqual(s.timeEntries, [{ id: "t1", min: 30 }], "the PC's work reached the phone and stayed on the PC");
    assert.deepEqual(s.history, { "2026-12-10": { lifts: 5 } }, "the phone's workouts reached the PC");
    assert.deepEqual(s.todos, [{ id: "a", text: "shared, edited on the PC" }, { id: "b", text: "phone only" }]);
    assert.equal(s.settings.kcalTarget, 2800, "a setting changed while the phone was away is not undone by its stale copy");
    assert.equal(s.nutrition["2026-12-16"].items.length, 2, "where both logged the same day, the rejoining device's log wins");
  }
});


const many = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `t${i}`, min: i }));

test("a device that lost its data refills from the vault instead of wiping the others", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const pc = device(server, { timeEntries: many(40) });
  const phone = device(server, { timeEntries: [] });
  await pc.engine.enable(URL_, code, "create");
  await phone.engine.enable(URL_, code, "join");
  assert.equal((phone.get().timeEntries as unknown[]).length, 40);

  pc.set({ timeEntries: [] }); // storage cleared, sync settings kept
  await pc.engine.sync();
  await phone.engine.sync();
  assert.equal((phone.get().timeEntries as unknown[]).length, 40, "the wipe never reached the phone");
  await pc.engine.sync();
  assert.equal((pc.get().timeEntries as unknown[]).length, 40, "and the PC got everything back");

  // An ordinary deletion still goes through.
  pc.set({ timeEntries: many(39) });
  await pc.engine.sync();
  await phone.engine.sync();
  assert.equal((phone.get().timeEntries as unknown[]).length, 39);
});

test("a mass deletion arriving from another device is not applied, and is undone everywhere", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const pc = device(server, { timeEntries: many(40) });
  const phone = device(server, { timeEntries: [] });
  await pc.engine.enable(URL_, code, "create");
  await phone.engine.enable(URL_, code, "join");
  // Simulate an older build that does send the wipe: push deletes by hand.
  const old = phone.engine as unknown as { push(m: unknown): Promise<void>; meta(): unknown };
  phone.set({ timeEntries: [] });
  await old.push(phone.engine.meta());
  await pc.engine.sync();
  assert.equal((pc.get().timeEntries as unknown[]).length, 40, "the PC kept its entries");
  await phone.engine.sync();
  assert.equal((phone.get().timeEntries as unknown[]).length, 40, "and sent them back out");
});

test("two edits to a note that cross on the way are both kept, on every device", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const lines = (v: string) => (JSON.parse(v) as { text: string }).text.split("\n");
  const note = (text: string) => ({ notes: [{ id: "a.md", text }] });
  const copies: string[] = [];
  const merging = {
    merges: (k: string) => k.startsWith("notes#"),
    merge: (_: string, base: string | null, mine: string, theirs: string) => {
      const [b, m, t] = [base && lines(base), lines(mine), lines(theirs)];
      if (!b) return copies.push(theirs), mine;
      return JSON.stringify({ id: "a.md", text: b.map((x, i) => (m[i] !== x ? m[i] : t[i])).join("\n") });
    },
  };
  // Holds a device's push back until the other one has sent its own.
  let gate: Promise<void> | null = null;
  const mk = (initial: Record<string, unknown>, slow = false) => {
    const d = device(server, initial);
    const host = (d.engine as unknown as { host: SyncHost }).host;
    Object.assign(host, merging);
    const plain = host.fetch;
    host.fetch = (async (u: RequestInfo | URL, i?: RequestInit) => {
      if (slow && gate && String(u).endsWith("/v1/push")) await gate;
      return plain(u, i);
    }) as typeof fetch;
    return d;
  };
  const a = mk(note("1\n2\n3"));
  const b = mk({ notes: [] }, true);
  await a.engine.enable(URL_, code, "create");
  await b.engine.enable(URL_, code, "join");
  await a.engine.sync();
  await b.engine.sync();
  for (let round = 0; round < 3; round++) {
    const was = (a.get().notes as { text: string }[])[0]!.text.split("\n");
    a.set({ ...a.get(), ...note([`A${round}`, was[1], was[2]].join("\n")) });
    b.set({ ...b.get(), ...note([was[0], was[1], `B${round}`].join("\n")) });
    let go = () => {};
    gate = new Promise((r) => (go = r));
    const late = b.engine.sync(); // has pulled, and waits to push over A's
    await new Promise((r) => setTimeout(r, 20));
    await a.engine.sync();
    go();
    gate = null;
    await late;
    for (let i = 0; i < 2; i++) {
      await a.engine.sync();
      await b.engine.sync();
    }
    assert.deepEqual(a.get().notes, note(`A${round}\n2\nB${round}`).notes);
    assert.deepEqual(b.get().notes, a.get().notes);
  }
  assert.deepEqual(copies, []);
});

test("a record too big for the relay stays here and holds nothing else back", async () => {
  const server = memoryStorage();
  const code = secretToCode(newSecret());
  const a = device(server, { notes: [{ id: "a.md", text: "short" }] });
  const b = device(server, { notes: [] });
  await a.engine.enable(URL_, code, "create");
  await b.engine.enable(URL_, code, "join");
  const big = { id: "big.md", text: "x".repeat(600_000) };
  a.set({ notes: [{ id: "a.md", text: "changed" }, big] });
  await a.engine.sync();
  await b.engine.sync();
  assert.match(a.engine.meta()?.lastError ?? "", /Too long to sync.*big\.md/);
  assert.deepEqual(b.get().notes, [{ id: "a.md", text: "changed" }]);
  a.set({ notes: [{ id: "a.md", text: "changed" }, { id: "big.md", text: "cut" }] });
  await a.engine.sync();
  await b.engine.sync();
  assert.equal(a.engine.meta()?.lastError, undefined);
  assert.equal((b.get().notes as unknown[]).length, 2);
});
