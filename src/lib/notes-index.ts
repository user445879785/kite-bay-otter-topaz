/**
 * What a vault knows about itself: which note a link means, who links here,
 * tags, outline, the folder tree, search, and what a rename has to change.
 * Everything is worked out from the notes' text and nothing is stored, so it
 * can never disagree with them. Pure, so it is tested without a screen.
 */

import { isNotePath, type Note } from "./notes.ts";

export const baseName = (path: string) => path.slice(path.lastIndexOf("/") + 1).replace(/\.md$/i, "");
export const dirName = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");
export const joinPath = (dir: string, name: string) => (dir ? `${dir}/${name}` : name);
/** The notes that are there: not the ones in the trash. */
export const liveNotes = (notes: readonly Note[]) => notes.filter((n) => !n.gone);

/** A name a file can have on every system (Windows is the strict one), or "". */
export function cleanName(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|#^[\]]/g, " ")
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+|[. ]+$/g, "")
    .slice(0, 120);
}

/** `dir/name.md`, or `dir/name 2.md` and so on when it is taken (case does not tell files apart). */
export function freePath(notes: readonly Note[], dir: string, name: string): string {
  const taken = new Set(notes.map((n) => n.id.toLowerCase()));
  for (let i = 1; ; i++) {
    const p = joinPath(dir, `${name}${i > 1 ? ` ${i}` : ""}.md`);
    if (!taken.has(p.toLowerCase())) return p;
  }
}

// ---------------------------------------------------------------------- code

/** [from, to) of fenced blocks and inline code, where nothing is a link, a tag or a heading. */
export function codeRanges(text: string): [number, number][] {
  const out: [number, number][] = [];
  let pos = 0;
  let fence = "";
  let from = 0;
  for (const line of text.split("\n")) {
    const m = /^[\s>]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (m && m[1]![0] === fence[0] && m[1]!.length >= fence.length && !m[2]!.trim()) {
        out.push([from, pos + line.length]);
        fence = "";
      }
    } else if (m && !(m[1]![0] === "`" && m[2]!.includes("`"))) {
      fence = m[1]!;
      from = pos;
    } else {
      for (const c of line.matchAll(/(`+)(?!`).*?[^`]\1(?!`)/g)) out.push([pos + c.index, pos + c.index + c[0].length]);
    }
    pos += line.length + 1;
  }
  if (fence) out.push([from, text.length]);
  return out;
}

const inside = (ranges: [number, number][], at: number) => ranges.some(([a, b]) => at >= a && at < b);

// --------------------------------------------------------------------- links

export interface NoteLink {
  from: number;
  to: number;
  /** What it points at, without "#heading". */
  target: string;
  /** "#heading" or "#^block", or "". */
  sub: string;
  alias?: string;
  embed: boolean;
}

const WIKI = /(!?)\[\[([^[\]|#\n]*)(#[^[\]|\n]*)?(?:\\?\|([^[\]\n]*))?\]\]/g;

export function wikiLinks(text: string): NoteLink[] {
  const code = codeRanges(text);
  const out: NoteLink[] = [];
  for (const m of text.matchAll(WIKI)) {
    if (inside(code, m.index)) continue;
    const target = m[2]!.replace(/\\$/, "").trim();
    if (!target && !m[3]) continue;
    out.push({ from: m.index, to: m.index + m[0].length, target, sub: m[3] ?? "", alias: m[4], embed: m[1] === "!" });
  }
  return out;
}

export interface Resolver {
  (target: string, from: string): string | null;
}

/**
 * Which note a link's target means, the way Obsidian decides: a full path, or
 * the end of one; with several of the same name, the one in the linking note's
 * folder, else the one nearest the top.
 */
export function resolver(notes: readonly Note[]): Resolver {
  const byName = new Map<string, string[]>();
  for (const n of notes) {
    if (n.gone) continue;
    const k = baseName(n.id).toLowerCase();
    const l = byName.get(k);
    if (l) l.push(n.id);
    else byName.set(k, [n.id]);
  }
  return (target, from) => {
    const t = target.trim().replace(/^\.?\//, "").replace(/\.md$/i, "").toLowerCase();
    if (!t) return from;
    const all = (byName.get(t.slice(t.lastIndexOf("/") + 1)) ?? []).filter((p) => {
      const q = p.slice(0, -3).toLowerCase();
      return q === t || q.endsWith(`/${t}`);
    });
    if (all.length < 2) return all[0] ?? null;
    const dir = dirName(from);
    return (
      all.find((p) => p.slice(0, -3).toLowerCase() === t) ??
      all.find((p) => dirName(p) === dir) ??
      [...all].sort((a, b) => a.split("/").length - b.split("/").length || a.localeCompare(b))[0]!
    );
  };
}

export interface Backlink {
  id: string;
  /** The line the link is on. */
  line: number;
  text: string;
}

export function backlinks(notes: readonly Note[], to: string, resolve = resolver(notes)): Backlink[] {
  const out: Backlink[] = [];
  const name = baseName(to).toLowerCase();
  for (const n of notes) {
    if (n.gone || n.id === to || !n.text.toLowerCase().includes(name)) continue;
    const seen = new Set<number>();
    for (const l of wikiLinks(n.text)) {
      if (!l.target || resolve(l.target, n.id) !== to) continue;
      const line = n.text.slice(0, l.from).split("\n").length - 1;
      if (seen.has(line)) continue;
      seen.add(line);
      out.push({ id: n.id, line, text: n.text.split("\n")[line]!.trim() });
    }
  }
  return out;
}

/**
 * What renaming notes changes: the moved notes under their new paths, the old
 * paths to drop, and every note with a link that has to follow. Links keep
 * their look: a bare name stays bare unless that would now mean another note.
 */
export function planRename(notes: readonly Note[], moves: ReadonlyMap<string, string>, now: number): { put: Note[]; drop: string[] } {
  const before = resolver(notes);
  const moved = notes.filter((n) => !moves.has(n.id) || n.gone).concat(
    notes.filter((n) => moves.has(n.id) && !n.gone).map((n) => ({ ...n, id: moves.get(n.id)! })),
  );
  const after = resolver(moved);
  const put: Note[] = [];
  const drop: string[] = [];
  for (const n of notes) {
    if (n.gone) continue;
    const id = moves.get(n.id) ?? n.id;
    let text = "";
    let at = 0;
    for (const l of wikiLinks(n.text)) {
      if (!l.target) continue;
      const was = before(l.target, n.id);
      if (!was) continue;
      const is = moves.get(was) ?? was;
      if (after(l.target, id) === is) continue;
      const short = baseName(is);
      const target = !l.target.includes("/") && after(short, id) === is ? short : is.slice(0, -3);
      text += n.text.slice(at, l.from) + `${l.embed ? "!" : ""}[[${target}${l.sub}${l.alias !== undefined ? `|${l.alias}` : ""}]]`;
      at = l.to;
    }
    text += n.text.slice(at);
    if (id !== n.id) drop.push(n.id);
    if (id !== n.id || text !== n.text) put.push({ id, text, mtime: Math.max(now, n.mtime + 1) });
  }
  return { put, drop };
}

// -------------------------------------------------------- headings, tags, tree

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export function outline(text: string): Heading[] {
  const code = codeRanges(text);
  const out: Heading[] = [];
  let pos = 0;
  text.split("\n").forEach((l, line) => {
    const m = /^(#{1,6})\s+(.+?)\s*#*$/.exec(l);
    if (m && !inside(code, pos)) out.push({ level: m[1]!.length, text: plain(m[2]!), line });
    pos += l.length + 1;
  });
  return out;
}

/** Inline Markdown as the words it shows. */
export function plain(s: string): string {
  return s
    .replace(/!?\[\[([^\]|]*)\|([^\]]*)\]\]/g, "$2")
    .replace(/!?\[\[([^\]]*)\]\]/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<!--.*?-->|<[^>]+>/g, "")
    .replace(/(\*\*|__|~~|==|`)(.*?)\1/g, "$2")
    .replace(/(^|\W)[*_](\S[^*_]*)[*_](?=\W|$)/g, "$1$2")
    .replace(/\s+\^[\w-]+$/, "")
    .trim();
}

const TAG = /(^|[\s(,;])#([\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu;

export function tagsOf(text: string): string[] {
  const code = codeRanges(text);
  const out = new Map<string, string>();
  const add = (t: string) => {
    const s = t.replace(/^#/, "").replace(/\/+$/, "").trim();
    if (s && !out.has(s.toLowerCase())) out.set(s.toLowerCase(), s);
  };
  const fm = properties(text);
  for (const p of fm.props) if (/^tags?$/i.test(p.key)) for (const v of p.list ?? p.value.split(/[,\s]+/)) add(v);
  for (const m of text.matchAll(TAG)) if (m.index >= fm.end && !inside(code, m.index + m[1]!.length)) add(m[2]!);
  return [...out.values()];
}

export interface Prop {
  key: string;
  value: string;
  list?: string[];
  /** First line and the line after its last, in the note. */
  line: number;
  end: number;
}

const unquote = (s: string) => {
  const t = s.trim();
  return /^(".*"|'.*')$/.test(t) ? t.slice(1, -1) : t;
};

/** The YAML at the top of a note, as far as Obsidian's own properties go: text and lists. */
export function properties(text: string): { props: Prop[]; end: number } {
  if (!/^---[ \t]*\n/.test(text)) return { props: [], end: 0 };
  const lines = text.split("\n");
  const close = lines.findIndex((l, i) => i > 0 && /^---[ \t]*$/.test(l));
  if (close < 0) return { props: [], end: 0 };
  const props: Prop[] = [];
  for (let i = 1; i < close; i++) {
    const m = /^([^\s:#-][^:]*):(?:\s+(.*))?$/.exec(lines[i]!);
    const item = /^\s*-\s+(.*)$/.exec(lines[i]!);
    const last = props[props.length - 1];
    if (m) {
      const v = (m[2] ?? "").trim();
      const flow = /^\[(.*)\]$/.exec(v);
      const p: Prop = { key: m[1]!.trim(), value: unquote(v), line: i, end: i + 1 };
      if (flow && !v.startsWith("[[")) p.list = flow[1]!.split(",").map(unquote).filter(Boolean);
      props.push(p);
    } else if (last) {
      if (item) (last.list ??= []).push(unquote(item[1]!));
      last.end = i + 1;
    }
  }
  return { props, end: lines.slice(0, close + 1).join("\n").length };
}

const yaml = (s: string) => (/^[\w./ -]*$/.test(s) && !/^[\s-]|\s$/.test(s) ? s : JSON.stringify(s));

/** The note with one property set (or removed, with null), everything else left as written. */
export function setProperty(text: string, key: string, value: string | string[] | null): string {
  const { props, end } = properties(text);
  const body =
    value === null ? [] : Array.isArray(value) ? [`${key}:`, ...value.map((v) => `  - ${yaml(v)}`)] : [`${key}: ${yaml(value)}`.trimEnd()];
  if (!end) return value === null ? text : `---\n${body.join("\n")}\n---\n${text}`;
  const lines = text.split("\n");
  const p = props.find((x) => x.key.toLowerCase() === key.toLowerCase());
  if (p) lines.splice(p.line, p.end - p.line, ...body);
  else lines.splice(text.slice(0, end).split("\n").length - 1, 0, ...body);
  return lines.join("\n");
}

export interface Folder {
  path: string;
  name: string;
  folders: Folder[];
  notes: Note[];
  /** Notes in it and below. */
  count: number;
}

export type SortBy = "name" | "name-desc" | "new" | "old";
const byText = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" }).compare;

export function folderTree(notes: readonly Note[], sort: SortBy = "name", extra: readonly string[] = []): Folder {
  const root: Folder = { path: "", name: "", folders: [], notes: [], count: 0 };
  const at = new Map<string, Folder>([["", root]]);
  const folder = (path: string): Folder => {
    let f = at.get(path);
    if (!f) {
      f = { path, name: path.slice(path.lastIndexOf("/") + 1), folders: [], notes: [], count: 0 };
      at.set(path, f);
      folder(dirName(path)).folders.push(f);
    }
    return f;
  };
  for (const e of extra) folder(e);
  for (const n of notes) {
    if (n.gone) continue;
    folder(dirName(n.id)).notes.push(n);
    for (let d = dirName(n.id); ; d = dirName(d)) {
      at.get(d)!.count++;
      if (!d) break;
    }
  }
  const order = (a: Note, b: Note) =>
    sort === "new" ? b.mtime - a.mtime : sort === "old" ? a.mtime - b.mtime : byText(baseName(a.id), baseName(b.id)) * (sort === "name-desc" ? -1 : 1);
  for (const f of at.values()) {
    f.folders.sort((a, b) => byText(a.name, b.name) * (sort === "name-desc" ? -1 : 1));
    f.notes.sort(order);
  }
  return root;
}

// -------------------------------------------------------------------- finding

const fold = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase();

/** How well `q` fits `name`: 0 not at all; its letters in order, better when together and at a word's start. */
export function fuzzy(q: string, name: string): number {
  const a = fold(q).replace(/\s+/g, "");
  const b = fold(name);
  if (!a) return 1;
  const at = b.indexOf(fold(q).trim());
  if (at >= 0) return 1000 - at - b.length / 100 + (at === 0 || /\W/.test(b[at - 1]!) ? 500 : 0);
  let score = 0;
  let i = -1;
  for (const ch of a) {
    const j = b.indexOf(ch, i + 1);
    if (j < 0) return 0;
    score += j === i + 1 ? 8 : j === 0 || /\W/.test(b[j - 1]!) ? 6 : 1;
    i = j;
  }
  return Math.max(1, score - b.length / 20);
}

export interface SearchHit {
  note: Note;
  lines: { line: number; text: string }[];
}

/** Every word has to be in the note. `tag:#x`, `path:x` and `file:x` narrow it; "two words" stay together. */
export function search(notes: readonly Note[], query: string, max = 100): SearchHit[] {
  const words: string[] = [];
  const tags: string[] = [];
  const paths: string[] = [];
  const files: string[] = [];
  for (const m of query.matchAll(/(tag:|path:|file:)?(?:"([^"]*)"|(\S+))/gi)) {
    const v = fold((m[2] ?? m[3] ?? "").replace(/"/g, ""));
    if (!v) continue;
    const k = m[1]?.toLowerCase();
    if (k === "tag:") tags.push(v.replace(/^#/, ""));
    else if (k === "path:") paths.push(v);
    else if (k === "file:") files.push(v);
    else words.push(v);
  }
  if (!words.length && !tags.length && !paths.length && !files.length) return [];
  const out: (SearchHit & { score: number })[] = [];
  for (const n of notes) {
    if (n.gone) continue;
    const name = fold(baseName(n.id));
    if (paths.some((p) => !fold(n.id).includes(p)) || files.some((f) => !name.includes(f))) continue;
    const body = fold(n.text);
    if (words.some((w) => !body.includes(w) && !name.includes(w))) continue;
    if (tags.length) {
      const have = tagsOf(n.text).map(fold);
      if (tags.some((t) => !have.some((h) => h === t || h.startsWith(`${t}/`)))) continue;
    }
    const lines: SearchHit["lines"] = [];
    if (words.length) {
      n.text.split("\n").some((l, line) => {
        const f = fold(l);
        if (words.some((w) => f.includes(w))) lines.push({ line, text: l.trim().slice(0, 300) });
        return lines.length >= 20;
      });
    }
    out.push({ note: n, lines, score: words.filter((w) => name.includes(w)).length * 1000 + lines.length });
  }
  return out.sort((a, b) => b.score - a.score || b.note.mtime - a.note.mtime).slice(0, max).map(({ note, lines }) => ({ note, lines }));
}

// -------------------------------------------------------------------- merging

export interface NoteChange {
  id: string;
  /** null: taken away. */
  note: Note | null;
}

/** The notes kept, then the changes that had not got there, then the ones in memory: the newest of each. */
export function combineNotes(kept: readonly Note[], left: readonly NoteChange[], memory: readonly Note[]): Note[] {
  const out = new Map(kept.map((n) => [n.id, n]));
  for (const c of Array.isArray(left) ? left : []) {
    if (!c.note) out.delete(c.id);
    else if (isNotePath(c.id) && c.note.mtime >= (out.get(c.id)?.mtime ?? 0)) out.set(c.id, c.note);
  }
  for (const n of memory) {
    const o = out.get(n.id);
    if (!o || n.mtime > o.mtime || (n.mtime === o.mtime && n.text !== o.text)) out.set(n.id, n);
  }
  return [...out.values()];
}

/**
 * Two versions of a note that started as `base`, as one; null when both changed
 * the same place, which nobody but the writer can settle.
 */
export function merge3(base: string, mine: string, theirs: string): string | null {
  if (mine === theirs || theirs === base) return mine;
  if (mine === base) return theirs;
  const b = base.split("\n");
  const span = (v: string[]) => {
    let s = 0;
    while (s < b.length && s < v.length && b[s] === v[s]) s++;
    let e = 0;
    while (e < b.length - s && e < v.length - s && b[b.length - 1 - e] === v[v.length - 1 - e]) e++;
    return { from: s, to: b.length - e, text: v.slice(s, v.length - e) };
  };
  const x = span(mine.split("\n"));
  const y = span(theirs.split("\n"));
  const [p, q] = x.from <= y.from ? [x, y] : [y, x];
  // Touching counts as the same place: two lines added at one spot have no order.
  if (q.from < p.to || (q.from === p.from && q.to === p.to) || (q.from === p.to && q.from === q.to && p.from === p.to)) return null;
  return [...b.slice(0, p.from), ...p.text, ...b.slice(p.to, q.from), ...q.text, ...b.slice(q.to)].join("\n");
}

/**
 * Two versions of a note's record as one. `copy` is the one that had to give
 * way, when both changed the same words. An edit beats the trash.
 */
export function mergeNote(base: string | null, mine: string, theirs: string): { value: string; copy?: string } {
  const [m, t] = [JSON.parse(mine) as Note, JSON.parse(theirs) as Note];
  if (m.gone || t.gone) return { value: m.gone ? theirs : mine };
  if (m.text === t.text) return { value: m.mtime >= t.mtime ? mine : theirs };
  const text = base === null ? null : merge3((JSON.parse(base) as Note).text, m.text, t.text);
  if (text === null) return { value: mine, copy: theirs };
  if (text === t.text) return { value: theirs };
  return { value: JSON.stringify({ id: m.id, text, mtime: Math.max(m.mtime, t.mtime) + 1 } satisfies Note) };
}

/** The other device's version of a note changed on both, as a note beside it; null when nothing would be lost. */
export function conflictCopy(notes: readonly Note[], theirs: string): Note | null {
  let t: Partial<Note>;
  try {
    t = JSON.parse(theirs) as Partial<Note>;
  } catch {
    return null;
  }
  if (typeof t.id !== "string" || typeof t.text !== "string" || t.gone || !isNotePath(t.id) || !t.text.trim()) return null;
  const mine = notes.find((n) => n.id === t.id);
  // The same words, or only less of them: nothing to keep.
  if (!mine || mine.text === t.text || mine.text.includes(t.text.trim())) return null;
  if (notes.some((n) => !n.gone && n.text === t.text)) return null;
  return { id: freePath(notes, dirName(t.id), `${baseName(t.id)} (other device)`), text: t.text, mtime: Date.now() };
}

// ------------------------------------------------------------------ importing

/** Files of a zip or a picked folder, as notes: the folder around them all is left out, and what SOMA has is kept. */
export function planImport(files: readonly { path: string; text: string }[], notes: readonly Note[], now: number, maxChars: number) {
  let list = files.map((f) => ({ ...f, path: f.path.replace(/\\/g, "/").replace(/^\/+/, "") }));
  const top = list[0]?.path.split("/")[0];
  if (top && list.every((f) => f.path.startsWith(`${top}/`))) list = list.map((f) => ({ ...f, path: f.path.slice(top.length + 1) }));
  const have = new Map(notes.map((n) => [n.id.toLowerCase(), n]));
  const put: Note[] = [];
  let same = 0;
  let kept = 0;
  let big = 0;
  for (const f of list) {
    if (!isNotePath(f.path) || f.path.split("/").includes("..")) continue;
    const text = f.text.replace(/^\ufeff/, "").replace(/\r\n?/g, "\n");
    const cur = have.get(f.path.toLowerCase());
    if (text.length > maxChars) big++;
    else if (cur && !cur.gone && cur.text === text) same++;
    else if (cur && !cur.gone) kept++;
    else put.push({ id: cur?.id ?? f.path, text, mtime: now });
  }
  return { put, same, kept, big };
}

// ---------------------------------------------------------------- daily notes

const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** Where this vault keeps its daily notes: the folder with most of them. */
export function dailyFolder(notes: readonly Note[], fallback = "Daily"): string {
  const n = new Map<string, number>();
  for (const x of notes) if (!x.gone && DAY.test(baseName(x.id))) n.set(dirName(x.id), (n.get(dirName(x.id)) ?? 0) + 1);
  return [...n].sort((a, b) => b[1] - a[1])[0]?.[0] ?? fallback;
}

/** Obsidian's {{title}}, {{date}}, {{time}} and {{date:YYYY-MM-DD}}. */
export function fillTemplate(text: string, title: string, d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  const part: Record<string, string> = {
    YYYY: String(d.getFullYear()), YY: p(d.getFullYear() % 100),
    MMMM: d.toLocaleString("en", { month: "long" }), MMM: d.toLocaleString("en", { month: "short" }), MM: p(d.getMonth() + 1), M: String(d.getMonth() + 1),
    dddd: d.toLocaleString("en", { weekday: "long" }), ddd: d.toLocaleString("en", { weekday: "short" }),
    DD: p(d.getDate()), D: String(d.getDate()), HH: p(d.getHours()), H: String(d.getHours()), mm: p(d.getMinutes()), ss: p(d.getSeconds()),
  };
  const fmt = (f: string) => f.replace(/\[([^\]]*)\]|YYYY|YY|MMMM|MMM|MM|M|dddd|ddd|DD|D|HH|H|mm|ss/g, (m, lit?: string) => lit ?? part[m] ?? m);
  return text
    .replace(/\{\{\s*title\s*\}\}/gi, () => title)
    .replace(/\{\{\s*(date|time)\s*(?::([^}]*))?\}\}/gi, (_, k: string, f?: string) => fmt(f?.trim() || (k.toLowerCase() === "time" ? "HH:mm" : "YYYY-MM-DD")));
}
