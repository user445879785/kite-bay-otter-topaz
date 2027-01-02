import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { EditorView } from "@codemirror/view";
import { openSearchPanel } from "@codemirror/search";
import {
  ArrowLeft, ArrowRight, AtSign, Bold, BookOpen, Bookmark, Brackets, CalendarDays, CheckSquare, ChevronRight, ChevronsDownUp, Code, Download,
  Ellipsis, FilePlus2, Files, FolderPlus, GitFork, Hash, Heading, Highlighter, House, Import, IndentDecrease, IndentIncrease, Italic, LayoutTemplate,
  List, ListOrdered, ListTree, PanelLeft, PanelRight, PencilLine, Plus, Quote, Redo2, Search, SquareTerminal, Strikethrough, Table2, Trash2, Undo2, X,
  type LucideIcon,
} from "lucide-react";
import { strFromU8, strToU8, unzip, zipSync } from "fflate";
import { toast } from "sonner";
import { syncQuickly } from "@/components/SyncRunner";
import { MAX_NOTE_CHARS, type Note } from "@/lib/notes";
import {
  backlinks, baseName, cleanName, dailyFolder, dirName, fillTemplate, folderTree, freePath, fuzzy, joinPath, liveNotes, outline, planImport, planRename,
  properties, resolver, search, setProperty, tagsOf, type Folder, type SortBy,
} from "@/lib/notes-index";
import { notesReady } from "@/lib/notes-store";
import { getLocalDateKey } from "@/lib/soma/dates";
import { useSoma } from "@/lib/store";
import { syncEngine } from "@/lib/sync/app";
import { cn } from "@/lib/utils";
import { commands, goToLine, insertText } from "./editor";
import { GraphView } from "./GraphView";
import { NoteEditor, type Jump } from "./NoteEditor";
import { useNotesPrefs } from "./prefs";
import "./notes.css";

interface Command {
  name: string;
  icon: LucideIcon;
  run(): void;
  /** Only while a note is open. */
  note?: boolean;
}

type Pop =
  | { kind: "switch" }
  | { kind: "commands" }
  | { kind: "templates" }
  | { kind: "tabs" }
  | { kind: "graph"; center?: string }
  | { kind: "menu"; title: string; items: { name: string; icon: LucideIcon; run(): void; bad?: boolean }[] }
  | { kind: "ask"; title: string; value: string; ok: string; run(v: string): string | void }
  | { kind: "move"; id: string }
  | null;

type Left = "files" | "search" | "tags" | "bookmarks" | "trash";
type Right = "links" | "outline" | "props";

const flushEditor = () => window.dispatchEvent(new Event("soma-notes-flush"));
const store = () => useSoma.getState();

/** A press held, or a right click. */
function hold(run: () => void) {
  let timer = 0;
  let x = 0;
  let y = 0;
  const stop = () => window.clearTimeout(timer);
  return {
    onPointerDown: (e: React.PointerEvent) => {
      x = e.clientX;
      y = e.clientY;
      stop();
      if (e.pointerType !== "mouse") timer = window.setTimeout(run, 480);
    },
    onPointerMove: (e: React.PointerEvent) => Math.hypot(e.clientX - x, e.clientY - y) > 8 && stop(),
    onPointerUp: stop,
    onPointerCancel: stop,
    onContextMenu: (e: React.MouseEvent) => {
      e.preventDefault();
      stop();
      run();
    },
  };
}

const ago = (ms: number) => {
  const d = new Date(ms);
  return getLocalDateKey(d) === getLocalDateKey() ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleDateString([], { day: "numeric", month: "short" });
};

export function NotesApp({ onExit }: { onExit(): void }) {
  const all = useSoma((s) => s.notes);
  const notes = useMemo(() => liveNotes(all), [all]);
  const lazy = useDeferredValue(notes);
  const prefs = useNotesPrefs();
  const { tabs, active, mode, set } = prefs;
  const id = tabs[active] ?? "";
  const note = useMemo(() => notes.find((n) => n.id === id), [notes, id]);

  const [left, setLeft] = useState<Left | null>(null);
  const [right, setRight] = useState<Right | null>(null);
  const [query, setQuery] = useState("");
  const [pop, setPop] = useState<Pop>(null);
  const [source, setSource] = useState(false);
  const [jump, setJump] = useState<Jump | null>(null);
  const [fresh, setFresh] = useState("");
  const [view, setView] = useState<EditorView | null>(null);
  const trail = useRef<{ list: string[]; at: number }>({ list: id ? [id] : [], at: 0 });
  const files = useRef<HTMLInputElement>(null);

  useEffect(() => syncQuickly(), []);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    notesReady().then(() => setLoaded(true), (e: Error) => toast.error(e.message));
  }, []);

  // Tabs of notes that are gone (thrown away or renamed elsewhere) close.
  useEffect(() => {
    if (!loaded) return;
    const have = new Set(notes.map((n) => n.id));
    if (tabs.every((t) => !t || have.has(t))) return;
    const keep = tabs.filter((t) => !t || have.has(t));
    set({ tabs: keep, active: Math.max(0, Math.min(active, keep.length - 1)) });
  }, [loaded, notes, tabs, active, set]);

  const show = useCallback((to: string, opts: { jump?: Jump; tab?: boolean; back?: boolean } = {}) => {
    flushEditor();
    const p = useNotesPrefs.getState();
    const there = p.tabs.indexOf(to);
    if (there >= 0) p.set({ active: there });
    else if (opts.tab || !p.tabs.length) p.set({ tabs: [...p.tabs, to], active: p.tabs.length });
    else p.set({ tabs: p.tabs.map((t, i) => (i === p.active ? to : t)) });
    p.set({ recent: [to, ...p.recent.filter((r) => r !== to)].slice(0, 30) });
    if (!opts.back) {
      const t = trail.current;
      if (t.list[t.at] !== to) {
        t.list = [...t.list.slice(0, t.at + 1), to].slice(-50);
        t.at = t.list.length - 1;
      }
    }
    setJump(opts.jump ?? null);
    setSource(false);
    setLeft(null);
    setRight(null);
    setPop(null);
  }, []);

  const step = (by: number) => {
    const t = trail.current;
    for (let i = t.at + by; i >= 0 && i < t.list.length; i += by)
      if (notes.some((n) => n.id === t.list[i])) {
        t.at = i;
        return show(t.list[i]!, { back: true });
      }
  };
  const canStep = (by: number) => {
    const t = trail.current;
    for (let i = t.at + by; i >= 0 && i < t.list.length; i += by) if (notes.some((n) => n.id === t.list[i])) return true;
    return false;
  };

  const create = useCallback((dir: string, name: string, text = "") => {
    const path = freePath(store().notes, dir, cleanName(name) || "Untitled");
    store().putNotes([{ id: path, text, mtime: Date.now() }]);
    setFresh(path);
    useNotesPrefs.getState().set({ mode: "live" });
    show(path);
    return path;
  }, [show]);

  const daily = useCallback((day = getLocalDateKey()) => {
    const p = useNotesPrefs.getState();
    const ns = store().notes;
    const dir = p.daily || dailyFolder(ns);
    const path = joinPath(dir, `${day}.md`);
    const cur = ns.find((n) => n.id === path);
    if (cur && !cur.gone) return show(path);
    const t = ns.find((n) => n.id === p.template && !n.gone);
    const text = t ? fillTemplate(t.text, day, new Date()) : "";
    store().putNotes([{ id: path, text: cur?.gone && cur.text ? cur.text : text, mtime: Math.max(Date.now(), (cur?.mtime ?? 0) + 1) }]);
    show(path);
  }, [show]);

  /** Renames or moves notes, and every link to them. */
  const move = useCallback((moves: Map<string, string>): string | void => {
    flushEditor();
    const ns = store().notes;
    const to = new Set([...moves.values()].map((p) => p.toLowerCase()));
    const clash = ns.find((n) => !moves.has(n.id) && to.has(n.id.toLowerCase()));
    if (clash && !clash.gone) return `There is already a note called ${baseName(clash.id)} there.`;
    const plan = planRename(ns, moves, Date.now());
    const now = Date.now();
    // The old names stay as trash marks only where a mirrored folder has to hear of it.
    const old = ns.filter((n) => plan.drop.includes(n.id) && !plan.put.some((p) => p.id === n.id)).map((n) => ({ ...n, text: "", mtime: Math.max(now, n.mtime + 1), gone: true as const }));
    store().putNotes([...plan.put, ...old]);
    const f = (p: string) => moves.get(p) ?? p;
    const p = useNotesPrefs.getState();
    p.set({ tabs: p.tabs.map(f), bookmarks: p.bookmarks.map(f), recent: p.recent.map(f), template: f(p.template) });
    trail.current.list = trail.current.list.map(f);
  }, []);

  const trash = useCallback((ids: string[]) => {
    flushEditor();
    const now = Date.now();
    const gone = store().notes.filter((n) => ids.includes(n.id) && !n.gone);
    store().putNotes(gone.map((n) => ({ ...n, gone: true as const, mtime: Math.max(now, n.mtime + 1) })));
    toast(gone.length === 1 ? `${baseName(gone[0]!.id)} is in the trash` : `${gone.length} notes are in the trash`, {
      action: { label: "Undo", onClick: () => store().putNotes(gone.map((n) => ({ ...n, mtime: Date.now() + 2 }))) },
    });
  }, []);

  const resolve = useMemo(() => resolver(notes), [notes]);
  const host = useMemo(() => ({
    openLink: (target: string, sub: string) => {
      const to = resolve(target, id);
      if (to) return show(to, { jump: sub ? { sub } : undefined });
      const at = target.replace(/\.md$/i, "");
      create(at.includes("/") ? dirName(at).split("/").map(cleanName).filter(Boolean).join("/") : dirName(id), baseName(at));
    },
    openUrl: (url: string) => {
      if (/^(https?|mailto|tel|obsidian|shortcuts):/i.test(url)) window.open(url, "_blank", "noopener");
      else {
        let path = url;
        try {
          path = decodeURIComponent(url);
        } catch {
          /* as written */
        }
        const [target, sub] = path.split("#");
        const to = resolve(target ?? "", id);
        if (to) show(to, { jump: sub ? { sub: `#${sub}` } : undefined });
        else toast(`There is no note for ${path}`);
      }
    },
    openTag: (tag: string) => {
      setQuery(`tag:#${tag}`);
      setLeft("search");
    },
    exists: (target: string) => resolve(target, id) !== null || /\.(png|jpe?g|gif|webp|svg|pdf|mp4|mov|mp3|m4a|xlsx?|csv|canvas|base)$/i.test(target),
    names: () => notes.map((n) => {
      const name = baseName(n.id);
      return { name, path: dirName(n.id), insert: resolve(name, id) === n.id ? name : n.id.slice(0, -3) };
    }),
    tags: () => [...new Set(notes.flatMap((n) => tagsOf(n.text)))].sort(),
    editProperties: () => setRight("props"),
  }), [resolve, id, notes, show, create]);

  const importFiles = async (list: FileList | null) => {
    if (!list?.length) return;
    const t = toast.loading("Reading…");
    try {
      const got: { path: string; text: string }[] = [];
      for (const f of list) {
        if (/\.zip$/i.test(f.name)) {
          const un = await new Promise<Record<string, Uint8Array>>((ok, no) =>
            f.arrayBuffer().then((b) => unzip(new Uint8Array(b), { filter: (x) => /\.md$/i.test(x.name) && x.originalSize < MAX_NOTE_CHARS * 4 }, (e, r) => (e ? no(e) : ok(r))), no),
          );
          for (const [path, b] of Object.entries(un)) got.push({ path, text: strFromU8(b) });
        } else if (/\.md$/i.test(f.name)) got.push({ path: f.webkitRelativePath || f.name, text: await f.text() });
      }
      const r = planImport(got, store().notes, Date.now(), MAX_NOTE_CHARS);
      store().putNotes(r.put);
      toast.success(`${r.put.length} notes added`, {
        id: t,
        description: [r.same && `${r.same} were already here`, r.kept && `${r.kept} kept as they are here`, r.big && `${r.big} too long`].filter(Boolean).join(", ") || undefined,
      });
    } catch {
      toast.error("That file could not be read.", { id: t });
    }
    if (files.current) files.current.value = "";
  };

  const exportAll = () => {
    flushEditor();
    const zip = zipSync(Object.fromEntries(liveNotes(store().notes).map((n) => [n.id, strToU8(n.text)])));
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([zip as Uint8Array<ArrayBuffer>], { type: "application/zip" }));
    a.download = `Notes ${getLocalDateKey()}.zip`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
  };

  const ask = (title: string, value: string, ok: string, run: (v: string) => string | void) => setPop({ kind: "ask", title, value, ok, run });
  const rename = (n: string) =>
    ask("Rename note", baseName(n), "Rename", (v) => {
      const name = cleanName(v);
      if (!name) return "It needs a name.";
      if (name !== baseName(n)) return move(new Map([[n, joinPath(dirName(n), `${name}.md`)]]));
    });
  const newFolder = (dir: string) =>
    ask("New folder", "", "Create", (v) => {
      const name = cleanName(v);
      if (!name) return "It needs a name.";
      const path = joinPath(dir, name);
      const p = useNotesPrefs.getState();
      p.set({ folders: [...new Set([...p.folders, path])], open: [...new Set([...p.open, dir, path].filter(Boolean))] });
    });
  const bookmark = (n: string) => set({ bookmarks: prefs.bookmarks.includes(n) ? prefs.bookmarks.filter((b) => b !== n) : [...prefs.bookmarks, n] });

  const noteMenu = (n: string) =>
    setPop({
      kind: "menu", title: baseName(n), items: [
        { name: "Open in new tab", icon: Plus, run: () => show(n, { tab: true }) },
        { name: "Rename", icon: PencilLine, run: () => rename(n) },
        { name: "Move to folder", icon: Files, run: () => setPop({ kind: "move", id: n }) },
        { name: prefs.bookmarks.includes(n) ? "Remove bookmark" : "Bookmark", icon: Bookmark, run: () => bookmark(n) },
        { name: "Move to trash", icon: Trash2, bad: true, run: () => trash([n]) },
      ],
    });
  const folderMenu = (f: Folder) => {
    const inIt = notes.filter((n) => n.id.startsWith(`${f.path}/`)).map((n) => n.id);
    setPop({
      kind: "menu", title: f.name, items: [
        { name: "New note", icon: FilePlus2, run: () => create(f.path, "Untitled") },
        { name: "New folder", icon: FolderPlus, run: () => newFolder(f.path) },
        {
          name: "Rename folder", icon: PencilLine, run: () => ask("Rename folder", f.name, "Rename", (v) => {
            const name = cleanName(v);
            if (!name) return "It needs a name.";
            const to = joinPath(dirName(f.path), name);
            if (to === f.path) return;
            const bad = move(new Map(inIt.map((i) => [i, to + i.slice(f.path.length)])));
            if (bad) return bad;
            const p = useNotesPrefs.getState();
            const g = (x: string) => (x === f.path || x.startsWith(`${f.path}/`) ? to + x.slice(f.path.length) : x);
            p.set({ open: p.open.map(g), folders: p.folders.map(g), daily: g(p.daily) });
          }),
        },
        { name: "Use for daily notes", icon: CalendarDays, run: () => set({ daily: f.path }) },
        {
          name: inIt.length ? `Move ${inIt.length} notes to trash` : "Remove folder", icon: Trash2, bad: true, run: () => {
            if (inIt.length) trash(inIt);
            set({ folders: prefs.folders.filter((x) => x !== f.path && !x.startsWith(`${f.path}/`)) });
          },
        },
      ],
    });
  };

  const edit = (f: (v: EditorView) => boolean) => () => {
    if (!view) return;
    f(view);
    view.focus();
  };
  const toggleMode = () => {
    flushEditor();
    setSource(false);
    set({ mode: mode === "read" ? "live" : "read" });
  };

  const palette: Command[] = [
    { name: "Create new note", icon: FilePlus2, run: () => create(dirName(id), "Untitled") },
    { name: "Open quick switcher", icon: Files, run: () => setPop({ kind: "switch" }) },
    { name: "Open today's daily note", icon: CalendarDays, run: () => daily() },
    { name: "Search in all files", icon: Search, run: () => setLeft("search") },
    { name: "Open graph view", icon: GitFork, run: () => setPop({ kind: "graph" }) },
    { name: "Open local graph", icon: GitFork, note: true, run: () => setPop({ kind: "graph", center: id }) },
    { name: "Insert template", icon: LayoutTemplate, note: true, run: () => setPop({ kind: "templates" }) },
    { name: "Toggle reading view", icon: BookOpen, note: true, run: toggleMode },
    { name: "Toggle source mode", icon: Code, note: true, run: () => (set({ mode: "live" }), setSource(!source)) },
    { name: "Find in this note", icon: Search, note: true, run: () => view && openSearchPanel(view) },
    { name: "Rename this note", icon: PencilLine, note: true, run: () => rename(id) },
    { name: "Move this note to another folder", icon: Files, note: true, run: () => setPop({ kind: "move", id }) },
    { name: "Bookmark this note", icon: Bookmark, note: true, run: () => bookmark(id) },
    { name: "Move this note to trash", icon: Trash2, note: true, run: () => trash([id]) },
    { name: "Use this note as the daily note template", icon: LayoutTemplate, note: true, run: () => (set({ template: id }), toast("New daily notes start from this one")) },
    { name: "Show backlinks", icon: AtSign, note: true, run: () => setRight("links") },
    { name: "Show outline", icon: ListTree, note: true, run: () => setRight("outline") },
    { name: "Edit properties", icon: List, note: true, run: () => setRight("props") },
    { name: "Toggle to-do", icon: CheckSquare, note: true, run: edit(commands.task) },
    { name: "Insert table", icon: Table2, note: true, run: edit(commands.table) },
    { name: "Insert code block", icon: SquareTerminal, note: true, run: edit(commands.codeblock) },
    { name: "Import notes (zip or Markdown files)", icon: Import, run: () => files.current?.click() },
    { name: "Export all notes as zip", icon: Download, run: exportAll },
    { name: "Open trash", icon: Trash2, run: () => setLeft("trash") },
    { name: "Back to SOMA", icon: House, run: onExit },
  ];

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if (e.key === "Escape" && (pop || left || right)) {
      e.preventDefault();
      if (pop) setPop(null);
      else {
        setLeft(null);
        setRight(null);
      }
      return;
    }
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const k = e.key.toLowerCase();
    const run = e.shiftKey
      ? { f: () => setLeft("search") }[k]
      : { o: () => setPop({ kind: "switch" }), p: () => setPop({ kind: "commands" }), n: () => create(dirName(id), "Untitled"), e: toggleMode, g: () => setPop({ kind: "graph" }) }[k];
    if (!run) return;
    e.preventDefault();
    e.stopPropagation();
    run();
  };
  useEffect(() => {
    const on = (e: KeyboardEvent) => keys.current(e);
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  // Swipes in from the sides of the note open the two panels, as on Obsidian's phone app.
  const swipe = useRef<{ x: number; y: number } | null>(null);
  const shownMode = source ? "source" : mode;
  const words = useMemo(() => (note ? (note.text.match(/[\p{L}\p{N}][\p{L}\p{N}'’_-]*/gu)?.length ?? 0) : 0), [note]);
  const linksHere = useMemo(() => (right === "links" && id ? backlinks(lazy, id) : []), [right, id, lazy]);

  return (
    <div className="nt-root" role="dialog" aria-label="Notes" data-no-swipe-nav>
      <input ref={files} type="file" accept=".zip,.md,text/markdown,application/zip" multiple hidden onChange={(e) => void importFiles(e.target.files)} />
      <header className="nt-top">
        <Btn icon={PanelLeft} label="Files" onClick={() => setLeft("files")} />
        <button type="button" className="nt-title" onClick={() => (note ? rename(id) : setPop({ kind: "switch" }))}>
          {note ? (
            <>
              {dirName(id) && <small>{dirName(id).replaceAll("/", " / ")} / </small>}
              {baseName(id)}
            </>
          ) : "New tab"}
        </button>
        {note && <Btn icon={mode === "read" ? PencilLine : BookOpen} label={mode === "read" ? "Edit" : "Reading view"} onClick={toggleMode} />}
        {note && <Btn icon={PanelRight} label="Backlinks and outline" onClick={() => setRight("links")} />}
      </header>

      <main
        className={cn("nt-main", shownMode === "read" && "nt-read")}
        onTouchStart={(e) => {
          const t = e.touches[0]!;
          const el = e.target as HTMLElement;
          swipe.current = e.touches.length === 1 && !el.closest(".nt-table,.nt-pre") && window.getSelection()?.isCollapsed !== false ? { x: t.clientX, y: t.clientY } : null;
        }}
        onTouchEnd={(e) => {
          const s = swipe.current;
          const t = e.changedTouches[0]!;
          swipe.current = null;
          if (!s || window.getSelection()?.isCollapsed === false) return;
          const dx = t.clientX - s.x;
          if (Math.abs(dx) < 80 || Math.abs(t.clientY - s.y) > Math.abs(dx) / 2) return;
          if (dx > 0) setLeft("files");
          else if (note) setRight("links");
        }}
      >
        {note ? (
          <NoteEditor key={id} id={id} mode={shownMode} host={host} jump={jump} focus={fresh === id} onView={setView} />
        ) : !loaded ? null : (
          <div className="nt-start">
            <button type="button" onClick={() => create("", "Untitled")}>Create new note</button>
            <button type="button" onClick={() => setPop({ kind: "switch" })}>Go to file</button>
            <button type="button" onClick={() => daily()}>Open today's note</button>
            {notes.length === 0 && <button type="button" onClick={() => files.current?.click()}>Import a vault (zip)</button>}
            {prefs.recent.filter((r) => notes.some((n) => n.id === r)).slice(0, 5).map((r) => (
              <button key={r} type="button" className="nt-recent" onClick={() => show(r)}>{baseName(r)}</button>
            ))}
          </div>
        )}
      </main>

      {note && <div className="nt-status"><SyncState /><span>{words} words</span></div>}

      {/* Above the keys while typing; otherwise Obsidian's row of five. */}
      {note && mode !== "read" && (
        <div className="nt-tools" onPointerDown={(e) => e.pointerType === "mouse" && e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
          {([
            [Undo2, "Undo", commands.undo], [Redo2, "Redo", commands.redo], [Brackets, "Link to a note", commands.link], [CheckSquare, "To-do", commands.task],
            [List, "Bullets", commands.bullets], [Heading, "Heading", commands.heading], [Bold, "Bold", commands.bold], [Italic, "Italic", commands.italic],
            [Highlighter, "Highlight", commands.highlight], [Hash, "Tag", commands.tag], [IndentIncrease, "Indent", commands.indent], [IndentDecrease, "Outdent", commands.outdent],
            [ListOrdered, "Numbers", commands.numbers], [Quote, "Quote", commands.quote], [Strikethrough, "Strikethrough", commands.strike], [Code, "Code", commands.code],
            [Table2, "Table", commands.table],
          ] as const).map(([icon, label, f]) => <Btn key={label} icon={icon} label={label} onClick={edit(f)} />)}
        </div>
      )}
      <nav className="nt-nav">
        <Btn icon={ArrowLeft} label="Back" off={!canStep(-1)} onClick={() => step(-1)} />
        <Btn icon={ArrowRight} label="Forward" off={!canStep(1)} onClick={() => step(1)} />
        <Btn icon={Plus} label="Go to file or new note" onClick={() => setPop({ kind: "switch" })} />
        <button type="button" className="nt-btn" aria-label="Tabs" onClick={() => (flushEditor(), setPop({ kind: "tabs" }))}><span className="nt-count">{Math.max(1, tabs.length)}</span></button>
        <Btn icon={Ellipsis} label="Commands" onClick={() => setPop({ kind: "commands" })} />
      </nav>

      {(left || right) && <div className="nt-shade" onClick={() => (setLeft(null), setRight(null))} />}
      {left && (
        <aside className="nt-side" aria-label="Notes sidebar">
          <div className="nt-tabs">
            {([["files", Files, "Files"], ["search", Search, "Search"], ["bookmarks", Bookmark, "Bookmarks"], ["tags", Hash, "Tags"], ["trash", Trash2, "Trash"]] as const).map(([k, icon, label]) => (
              <Btn key={k} icon={icon} label={label} on={left === k} onClick={() => setLeft(k)} />
            ))}
          </div>
          {left === "files" && (
            <FileList
              notes={lazy} active={id} prefs={prefs} onOpen={(n) => show(n)} onNote={noteMenu} onFolder={folderMenu}
              onNew={() => create(dirName(id), "Untitled")} onNewFolder={() => newFolder("")}
            />
          )}
          {left === "search" && <SearchPanel notes={lazy} query={query} setQuery={setQuery} onOpen={(n, line) => show(n, { jump: { line } })} />}
          {left === "tags" && <TagPanel notes={lazy} onTag={host.openTag} />}
          {left === "bookmarks" && (
            <div className="nt-scroll">
              {prefs.bookmarks.filter((b) => notes.some((n) => n.id === b)).map((b) => (
                <button key={b} type="button" className="nt-row" onClick={() => show(b)} {...hold(() => noteMenu(b))}><Bookmark size={15} />{baseName(b)}</button>
              ))}
              {!prefs.bookmarks.length && <p className="nt-none">Hold a note and choose Bookmark to keep it here.</p>}
            </div>
          )}
          {left === "trash" && <TrashPanel notes={all.filter((n) => n.gone && n.text)} />}
          <div className="nt-foot">
            <button type="button" onClick={onExit}><House size={16} />SOMA</button>
            <Btn icon={CalendarDays} label="Today's note" onClick={() => daily()} />
            <Btn icon={GitFork} label="Graph" onClick={() => setPop({ kind: "graph" })} />
            <Btn icon={Import} label="Import" onClick={() => files.current?.click()} />
          </div>
        </aside>
      )}
      {right && note && (
        <aside className="nt-side nt-right" aria-label="Note details">
          <div className="nt-tabs">
            {([["links", AtSign, "Backlinks"], ["outline", ListTree, "Outline"], ["props", List, "Properties"]] as const).map(([k, icon, label]) => (
              <Btn key={k} icon={icon} label={label} on={right === k} onClick={() => setRight(k)} />
            ))}
          </div>
          {right === "links" && (
            <div className="nt-scroll">
              <h4>Linked mentions <i>{linksHere.length}</i></h4>
              {linksHere.map((b) => (
                <button key={`${b.id}:${b.line}`} type="button" className="nt-hit" onClick={() => show(b.id, { jump: { line: b.line } })}><b>{baseName(b.id)}</b><span>{b.text}</span></button>
              ))}
              {!linksHere.length && <p className="nt-none">No note links here yet.</p>}
            </div>
          )}
          {right === "outline" && (
            <div className="nt-scroll">
              {outline(note.text).map((h) => (
                <button key={h.line} type="button" className="nt-row" style={{ paddingLeft: 4 + h.level * 12 }} onClick={() => (setRight(null), view && goToLine(view, h.line))}>{h.text}</button>
              ))}
              {!outline(note.text).length && <p className="nt-none">No headings in this note.</p>}
            </div>
          )}
          {right === "props" && <PropsPanel note={note} ask={ask} />}
        </aside>
      )}

      {pop && (
        <div className="nt-over" onClick={(e) => e.target === e.currentTarget && setPop(null)}>
          {pop.kind === "switch" && <Switcher notes={notes} recent={prefs.recent} onOpen={(n) => show(n)} onNew={(name) => create(name.includes("/") ? dirName(name) : dirName(id), baseName(name))} />}
          {pop.kind === "commands" && (
            <Picker hint="Select a command…" items={palette.filter((c) => !c.note || note).map((c) => ({ key: c.name, name: c.name, icon: c.icon, run: () => (setPop(null), c.run()) }))} />
          )}
          {pop.kind === "templates" && (
            <Picker
              hint="Insert which template?" none="Notes in a folder called Templates show here."
              items={notes.filter((n) => /(^|\/)_?templates?\//i.test(n.id)).map((n) => ({
                key: n.id, name: baseName(n.id), run: () => {
                  setPop(null);
                  if (view) insertText(view, fillTemplate(n.text, baseName(id), new Date()));
                },
              }))}
            />
          )}
          {pop.kind === "move" && (
            <Picker
              hint={`Move ${baseName(pop.id)} to…`}
              items={["", ...new Set([...prefs.folders, ...notes.flatMap((n) => { const out = []; for (let d = dirName(n.id); d; d = dirName(d)) out.push(d); return out; })])].sort().map((d) => ({
                key: d || "/", name: d || "/", run: () => {
                  const bad = d === dirName(pop.id) ? undefined : move(new Map([[pop.id, joinPath(d, `${baseName(pop.id)}.md`)]]));
                  if (bad) toast.error(bad);
                  setPop(null);
                },
              }))}
            />
          )}
          {pop.kind === "tabs" && (
            <div className="nt-sheet">
              <h3>Tabs</h3>
              {tabs.map((t, i) => (
                <div key={`${t}${i}`} className={cn("nt-tab", i === active && "on")}>
                  <button type="button" onClick={() => (set({ active: i }), setPop(null), setJump(null))}>{t ? baseName(t) : "New tab"}</button>
                  <Btn icon={X} label="Close tab" onClick={() => set({ tabs: tabs.filter((_, k) => k !== i), active: Math.max(0, i < active || active === tabs.length - 1 ? active - 1 : active) })} />
                </div>
              ))}
              <button type="button" className="nt-wide" onClick={() => (set({ tabs: [...tabs, ""], active: tabs.length }), setPop({ kind: "switch" }))}><Plus size={16} />New tab</button>
            </div>
          )}
          {pop.kind === "menu" && (
            <div className="nt-sheet">
              <h3>{pop.title}</h3>
              {pop.items.map((m) => (
                <button key={m.name} type="button" className={cn("nt-item", m.bad && "bad")} onClick={() => (setPop(null), m.run())}><m.icon size={18} />{m.name}</button>
              ))}
            </div>
          )}
          {pop.kind === "ask" && <Ask {...pop} done={() => setPop(null)} />}
          {pop.kind === "graph" && (
            <div className="nt-graph-box">
              <Btn icon={X} label="Close graph" onClick={() => setPop(null)} />
              <GraphView notes={notes} center={pop.center} onOpen={(n) => show(n)} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function Btn({ icon: Icon, label, onClick, on, off }: { icon: LucideIcon; label: string; onClick(): void; on?: boolean; off?: boolean }) {
  return (
    <button type="button" className={cn("nt-btn", on && "on")} aria-label={label} title={label} disabled={off} onClick={onClick}>
      <Icon size={20} strokeWidth={1.75} />
    </button>
  );
}

function SyncState() {
  const [meta, setMeta] = useState(() => syncEngine.meta());
  useEffect(() => {
    const on = () => setMeta(syncEngine.meta());
    window.addEventListener("soma-sync-meta", on);
    return () => window.removeEventListener("soma-sync-meta", on);
  }, []);
  return <span title={meta?.lastError}>{!meta ? "Only on this device" : meta.lastError ? "Not synced" : "Synced"}</span>;
}

function FileList({ notes, active, prefs, onOpen, onNote, onFolder, onNew, onNewFolder }: {
  notes: Note[]; active: string; prefs: ReturnType<typeof useNotesPrefs.getState>;
  onOpen(id: string): void; onNote(id: string): void; onFolder(f: Folder): void; onNew(): void; onNewFolder(): void;
}) {
  const { sort, open, folders, set } = prefs;
  const tree = useMemo(() => folderTree(notes, sort, folders), [notes, sort, folders]);
  const isOpen = useMemo(() => new Set(open), [open]);
  const next: Record<SortBy, SortBy> = { name: "name-desc", "name-desc": "new", new: "old", old: "name" };
  const label: Record<SortBy, string> = { name: "A to Z", "name-desc": "Z to A", new: "Newest", old: "Oldest" };
  const draw = (f: Folder, d: number): ReactNode => (
    <>
      {f.folders.map((x) => (
        <div key={x.path}>
          <button
            type="button" className="nt-row nt-dir" style={{ paddingLeft: 6 + d * 16 }} aria-expanded={isOpen.has(x.path)}
            onClick={() => set({ open: isOpen.has(x.path) ? open.filter((o) => o !== x.path) : [...open, x.path] })} {...hold(() => onFolder(x))}
          >
            <ChevronRight size={14} className={cn("nt-chev", isOpen.has(x.path) && "on")} />
            <span>{x.name}</span><i>{x.count}</i>
          </button>
          {isOpen.has(x.path) && <div className="nt-kids">{draw(x, d + 1)}</div>}
        </div>
      ))}
      {f.notes.map((n) => (
        <button key={n.id} type="button" className={cn("nt-row", n.id === active && "on")} style={{ paddingLeft: 24 + d * 16 }} onClick={() => onOpen(n.id)} {...hold(() => onNote(n.id))}>
          <span>{baseName(n.id)}</span>
        </button>
      ))}
    </>
  );
  return (
    <>
      <div className="nt-bar">
        <Btn icon={FilePlus2} label="New note" onClick={onNew} />
        <Btn icon={FolderPlus} label="New folder" onClick={onNewFolder} />
        <button type="button" className="nt-sort" onClick={() => set({ sort: next[sort] })}>{label[sort]}</button>
        <Btn icon={ChevronsDownUp} label="Close all folders" onClick={() => set({ open: [] })} />
      </div>
      <div className="nt-scroll">
        {draw(tree, 0)}
        {!notes.length && <p className="nt-none">No notes yet. Bring your vault in with the button below, or write one.</p>}
      </div>
    </>
  );
}

function SearchPanel({ notes, query, setQuery, onOpen }: { notes: Note[]; query: string; setQuery(q: string): void; onOpen(id: string, line: number): void }) {
  const q = useDeferredValue(query);
  const hits = useMemo(() => search(notes, q), [notes, q]);
  return (
    <>
      <div className="nt-find"><Search size={16} /><input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search…" aria-label="Search notes" autoFocus={!query} enterKeyHint="search" />
        {query && <button type="button" aria-label="Clear" onClick={() => setQuery("")}><X size={16} /></button>}
      </div>
      <div className="nt-scroll">
        {q.trim() ? <h4>Results <i>{hits.length}</i></h4> : <p className="nt-none">Try <code>tag:#work</code>, <code>path:journal</code> or <code>"exact words"</code>.</p>}
        {hits.map((h) => (
          <div key={h.note.id} className="nt-found">
            <button type="button" className="nt-row" onClick={() => onOpen(h.note.id, h.lines[0]?.line ?? 0)}><b>{baseName(h.note.id)}</b><i>{h.lines.length || ""}</i></button>
            {h.lines.slice(0, 4).map((l) => <button key={l.line} type="button" className="nt-hit" onClick={() => onOpen(h.note.id, l.line)}><span>{l.text}</span></button>)}
          </div>
        ))}
      </div>
    </>
  );
}

function TagPanel({ notes, onTag }: { notes: Note[]; onTag(t: string): void }) {
  const tags = useMemo(() => {
    const n = new Map<string, [string, number]>();
    for (const x of notes) for (const t of tagsOf(x.text)) n.set(t.toLowerCase(), [n.get(t.toLowerCase())?.[0] ?? t, (n.get(t.toLowerCase())?.[1] ?? 0) + 1]);
    return [...n.values()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [notes]);
  return (
    <div className="nt-scroll">
      {tags.map(([t, n]) => <button key={t} type="button" className="nt-row" onClick={() => onTag(t)}><span>#{t}</span><i>{n}</i></button>)}
      {!tags.length && <p className="nt-none">No tags yet. Write #something in a note.</p>}
    </div>
  );
}

function TrashPanel({ notes }: { notes: Note[] }) {
  return (
    <div className="nt-scroll">
      {[...notes].sort((a, b) => b.mtime - a.mtime).map((n) => (
        <button
          key={n.id} type="button" className="nt-hit"
          onClick={() => {
            store().putNotes([{ id: n.id, text: n.text, mtime: Math.max(Date.now(), n.mtime + 1) }]);
            toast.success(`${baseName(n.id)} is back`);
          }}
        >
          <b>{baseName(n.id)}</b><span>{ago(n.mtime)} · tap to put back</span>
        </button>
      ))}
      {!notes.length && <p className="nt-none">The trash is empty.</p>}
    </div>
  );
}

function PropsPanel({ note, ask }: { note: Note; ask(title: string, value: string, ok: string, run: (v: string) => string | void): void }) {
  const { props } = properties(note.text);
  const put = (key: string, v: string | string[] | null) => {
    flushEditor();
    const cur = store().notes.find((n) => n.id === note.id)!;
    store().putNotes([{ id: cur.id, text: setProperty(cur.text, key, v), mtime: Math.max(Date.now(), cur.mtime + 1) }]);
  };
  return (
    <div className="nt-scroll">
      {props.map((p) => (
        <div key={p.line} className="nt-row nt-prop-row">
          <span>{p.key}</span>
          {/^(true|false)$/.test(p.value) ? (
            <input type="checkbox" className="nt-check" checked={p.value === "true"} aria-label={p.key} onChange={(e) => put(p.key, String(e.target.checked))} />
          ) : (
            <button type="button" onClick={() => ask(p.key, p.list ? p.list.join(", ") : p.value, "Save", (v) => put(p.key, p.list || /^(tags?|aliases|cssclasses)$/i.test(p.key) ? v.split(",").map((x) => x.trim()).filter(Boolean) : v.trim()))}>
              {(p.list ? p.list.join(", ") : p.value) || "Empty"}
            </button>
          )}
          <button type="button" aria-label={`Remove ${p.key}`} onClick={() => put(p.key, null)}><X size={14} /></button>
        </div>
      ))}
      <button
        type="button" className="nt-wide"
        onClick={() => ask("New property", "", "Add", (v) => {
          const k = v.trim().replace(/[:#\n]/g, "");
          if (!k) return "It needs a name.";
          if (props.some((p) => p.key.toLowerCase() === k.toLowerCase())) return "This note has that one already.";
          put(k, "");
        })}
      >
        <Plus size={16} />Add property
      </button>
    </div>
  );
}

function Switcher({ notes, recent, onOpen, onNew }: { notes: Note[]; recent: string[]; onOpen(id: string): void; onNew(name: string): void }) {
  const at = new Map(recent.map((r, i) => [r, i]));
  const sorted = [...notes].sort((a, b) => (at.get(a.id) ?? 1e9) - (at.get(b.id) ?? 1e9) || b.mtime - a.mtime);
  return (
    <Picker
      hint="Find or create a note…"
      items={sorted.map((n) => ({ key: n.id, name: baseName(n.id), sub: dirName(n.id), run: () => onOpen(n.id) }))}
      extra={(q) => (notes.some((n) => baseName(n.id).toLowerCase() === q.toLowerCase()) ? null : { key: "+", name: `Create “${q}”`, icon: FilePlus2, run: () => onNew(q) })}
    />
  );
}

interface Pick {
  key: string;
  name: string;
  sub?: string;
  icon?: LucideIcon;
  run(): void;
}

function Picker({ hint, items, extra, none }: { hint: string; items: Pick[]; extra?(q: string): Pick | null; none?: string }) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const list = useMemo(() => {
    const s = q.trim();
    const hits = s
      ? items.map((i) => [Math.max(fuzzy(s, i.name), i.sub ? fuzzy(s, `${i.sub}/${i.name}`) * 0.6 : 0), i] as const).filter(([n]) => n > 0).sort((a, b) => b[0] - a[0]).map(([, i]) => i)
      : items;
    const more = s ? extra?.(s) : null;
    return [...hits.slice(0, 60), ...(more ? [more] : [])];
  }, [q, items, extra]);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
  }, [at]);
  return (
    <div className="nt-sheet nt-picker">
      <input
        autoFocus value={q} placeholder={hint} aria-label={hint} enterKeyHint="go" autoCapitalize="off" autoCorrect="off"
        onChange={(e) => (setQ(e.target.value), setAt(0))}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            setAt((a) => Math.max(0, Math.min(list.length - 1, a + (e.key === "ArrowDown" ? 1 : -1))));
          } else if (e.key === "Enter" && !e.nativeEvent.isComposing) {
            e.preventDefault();
            list[at]?.run();
          }
        }}
      />
      <div className="nt-scroll" ref={box}>
        {list.map((i, k) => (
          <button key={i.key} type="button" className={cn("nt-item", k === at && "on")} onClick={i.run}>
            {i.icon && <i.icon size={18} />}<span>{i.name}{i.sub && <small>{i.sub}</small>}</span>
          </button>
        ))}
        {!list.length && <p className="nt-none">{none ?? "Nothing found."}</p>}
      </div>
    </div>
  );
}

function Ask({ title, value, ok, run, done }: { title: string; value: string; ok: string; run(v: string): string | void; done(): void }) {
  const [v, setV] = useState(value);
  const [bad, setBad] = useState("");
  return (
    <form
      className="nt-sheet"
      onSubmit={(e) => {
        e.preventDefault();
        const r = run(v);
        if (r) setBad(r);
        else done();
      }}
    >
      <h3>{title}</h3>
      <input autoFocus value={v} aria-label={title} onFocus={(e) => e.target.select()} onChange={(e) => (setV(e.target.value), setBad(""))} enterKeyHint="done" />
      {bad && <p className="nt-bad">{bad}</p>}
      <div className="nt-two"><button type="button" onClick={done}>Cancel</button><button type="submit" className="go">{ok}</button></div>
    </form>
  );
}
