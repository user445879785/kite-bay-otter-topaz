/**
 * Where notes are kept on the device.
 *
 * The rest of SOMA saves as one text in localStorage, which a phone caps at
 * about 5 MB; a vault would take a good part of that, and once it is full
 * NOTHING saves any more. So notes have a store of their own in the app's
 * database, one row each. In memory they stay `notes` in the SOMA store, so
 * sync, backups and every screen read them as before.
 *
 * A changed note is first noted down in localStorage, which is written at
 * once, and crossed out when the database has it: closing the app right after
 * the last key loses nothing.
 *
 * Until they are read at start, sync and the folder mirror wait (`notesReady`):
 * an app with its notes not read yet looks just like one they were deleted from.
 */

import { NOTE_STORE, openBlobDb } from "./habit-photos";
import { asNotes, type Note } from "./notes";
import { combineNotes, type NoteChange } from "./notes-index";
import { notesKeptApart, useSoma } from "./store";

const JOURNAL_KEY = "soma-notes-pending";
/** How many notes the database should have. Set once they have moved there. */
const COUNT_KEY = "soma-notes-count";
/** A journal longer than this (a whole vault coming in) is not worth it: the database gets it directly. */
const JOURNAL_CHARS = 400_000;

const done = <T>(r: IDBRequest<T>) =>
  new Promise<T>((ok, no) => {
    r.onsuccess = () => ok(r.result);
    r.onerror = () => no(r.error ?? new Error("The notes could not be read."));
  });

async function write(changes: Map<string, Note | null>): Promise<void> {
  const db = await openBlobDb();
  await new Promise<void>((ok, no) => {
    const t = db.transaction(NOTE_STORE, "readwrite");
    const s = t.objectStore(NOTE_STORE);
    for (const [id, n] of changes) {
      if (n) s.put(n);
      else s.delete(id);
    }
    t.oncomplete = () => ok();
    t.onerror = t.onabort = () => no(t.error ?? new Error("The notes could not be saved."));
  });
}

const waiting = new Map<string, Note | null>();
let writing = false;

function journal(): void {
  try {
    const list: NoteChange[] = [...waiting].map(([id, note]) => ({ id, note }));
    const text = list.length ? JSON.stringify(list) : "";
    if (text && text.length <= JOURNAL_CHARS) localStorage.setItem(JOURNAL_KEY, text);
    else localStorage.removeItem(JOURNAL_KEY);
  } catch {
    /* full: the database still gets it */
  }
}

async function save(): Promise<void> {
  if (writing) return;
  writing = true;
  try {
    while (waiting.size) {
      const now = new Map(waiting);
      await write(now);
      for (const [id, n] of now) if (waiting.get(id) === n) waiting.delete(id);
      journal();
      localStorage.setItem(COUNT_KEY, String(useSoma.getState().notes.length));
    }
  } catch (err) {
    console.warn("notes:", err);
    window.setTimeout(() => void save(), 5_000);
  } finally {
    writing = false;
  }
}

/** Sync's notes bookkeeping forgotten, so it fetches them all again rather than reports them deleted. */
function askForAll(): void {
  const raw = localStorage.getItem("soma-sync-v1");
  if (!raw) return;
  const meta = JSON.parse(raw) as { seq: number; known: Record<string, unknown> };
  for (const k of Object.keys(meta.known)) if (k.startsWith("notes")) delete meta.known[k];
  meta.seq = 0;
  localStorage.setItem("soma-sync-v1", JSON.stringify(meta));
}

async function start(): Promise<void> {
  const db = await openBlobDb();
  const kept = asNotes(await done(db.transaction(NOTE_STORE).objectStore(NOTE_STORE).getAll() as IDBRequest<Note[]>));
  let left: NoteChange[] = [];
  try {
    left = JSON.parse(localStorage.getItem(JOURNAL_KEY) ?? "[]") as NoteChange[];
  } catch {
    /* half written: what the database has stands */
  }
  // What is in memory: notes from before they moved, or made in the moment since the app opened.
  const notes = combineNotes(kept, left, useSoma.getState().notes);
  if (!notes.length && Number(localStorage.getItem(COUNT_KEY)) > 0) askForAll();
  const had = new Map(kept.map((n) => [n.id, n]));
  const first = new Map<string, Note | null>();
  for (const n of notes) if (had.get(n.id) !== n) first.set(n.id, n);
  for (const c of left) if (!c.note && had.has(c.id) && !notes.some((n) => n.id === c.id)) first.set(c.id, null);
  if (first.size) await write(first);
  localStorage.setItem(COUNT_KEY, String(notes.length));
  localStorage.removeItem(JOURNAL_KEY);

  // Changes made while that was being written are in the store: nothing between here and there waits.
  const now = useSoma.getState().notes;
  const all = combineNotes(notes, [], now);
  let prev = notes;
  useSoma.subscribe((s) => {
    if (s.notes === prev) return;
    const was = new Map(prev.map((n) => [n.id, n]));
    prev = s.notes;
    for (const n of prev) {
      if (was.get(n.id) !== n) waiting.set(n.id, n);
      was.delete(n.id);
    }
    for (const id of was.keys()) waiting.set(id, null);
    if (!waiting.size) return;
    journal();
    void save();
  });
  notesKeptApart();
  useSoma.setState({ notes: all });
}

let ready: Promise<void> | null = null;

/** Resolves once the notes are in memory. Fails when they can't be read, and tries again when next asked. */
export function notesReady(): Promise<void> {
  ready ??= start().catch((err: unknown) => {
    ready = null;
    console.warn("notes:", err);
    throw new Error("The notes on this device could not be opened.");
  });
  return ready;
}
