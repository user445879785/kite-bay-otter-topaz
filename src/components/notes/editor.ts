/**
 * The note editor: CodeMirror with a live preview. Markdown shows as what it
 * means, and a line shows its marks while the cursor is on it. Reading view is
 * the same editor that can't be typed in, so a note looks one way everywhere.
 *
 * Marks inside a line are drawn for the part on screen only (a view plugin);
 * things that change how tall a line is (tables, properties, blocks that only
 * run in Obsidian) have to be known for the whole note (a state field).
 */

import { autocompletion, closeBrackets, closeBracketsKeymap, completionKeymap, type CompletionContext } from "@codemirror/autocomplete";
import { defaultKeymap, history, historyKeymap, indentLess, indentMore, redo, undo } from "@codemirror/commands";
import { markdown, markdownKeymap, markdownLanguage } from "@codemirror/lang-markdown";
import { HighlightStyle, indentUnit, LanguageDescription, syntaxHighlighting, syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { search, searchKeymap } from "@codemirror/search";
import { Annotation, Compartment, EditorSelection, EditorState, Facet, RangeSetBuilder, StateField, type Extension, type Range } from "@codemirror/state";
import { Decoration, EditorView, keymap, placeholder, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from "@codemirror/view";
import { tags as t } from "@lezer/highlight";
import { plain, properties } from "@/lib/notes-index";

export interface EditorHost {
  /** Opens what a link means; the sub-heading comes along. */
  openLink(target: string, sub: string): void;
  openUrl(url: string): void;
  openTag(tag: string): void;
  exists(target: string): boolean;
  /** Names to offer after "[[", and after "#". */
  names(): { name: string; path: string; insert: string }[];
  tags(): string[];
  editProperties(): void;
  changed(text: string): void;
}

const hostFacet = Facet.define<EditorHost, EditorHost | null>({ combine: (v) => v[0] ?? null });
/** Marks are always shown, as written. */
const sourceMode = Facet.define<boolean, boolean>({ combine: (v) => v[0] ?? false });
/** A change that came from another device: shown, not saved back. */
export const fromOutside = Annotation.define<boolean>();

// --------------------------------------------------------------------- widgets

class Checkbox extends WidgetType {
  readonly mark: string;
  constructor(mark: string) {
    super();
    this.mark = mark;
  }
  eq(o: Checkbox) {
    return o.mark === this.mark;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("input");
    el.type = "checkbox";
    el.className = "nt-check";
    el.checked = this.mark !== " ";
    el.dataset.mark = this.mark;
    el.setAttribute("aria-label", el.checked ? "Done" : "To do");
    // On the press, so the keyboard doesn't come up for a tick.
    el.addEventListener("mousedown", (e) => e.preventDefault());
    el.addEventListener("click", (e) => {
      e.preventDefault();
      const line = view.state.doc.lineAt(view.posAtDOM(el));
      const m = /^([\s>]*(?:[-*+]|\d+[.)])\s+\[)(.)\]/.exec(line.text);
      if (!m) return;
      const at = line.from + m[1]!.length;
      view.dispatch({ changes: { from: at, to: at + 1, insert: m[2] === " " ? "x" : " " } });
    });
    return el;
  }
  ignoreEvent() {
    return true;
  }
}

class Glyph extends WidgetType {
  readonly cls: string;
  readonly text: string;
  constructor(cls: string, text = "") {
    super();
    this.cls = cls;
    this.text = text;
  }
  eq(o: Glyph) {
    return o.cls === this.cls && o.text === this.text;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = this.cls;
    el.textContent = this.text;
    return el;
  }
}

/** Inline Markdown in a table cell or a property: links, bold, italics, code. Built as nodes, never as HTML text. */
export function inline(text: string, host: EditorHost | null): DocumentFragment {
  const out = document.createDocumentFragment();
  const re = /!?\[\[([^\]|#]*)(#[^\]|]*)?(?:\\?\|([^\]]*))?\]\]|\[([^\]]*)\]\(([^)\s]+)[^)]*\)|(\*\*|__)(.+?)\6|(~~|==)(.+?)\8|`([^`]+)`|(\*|_)([^*_\s](?:[^*_]*[^*_\s])?)\11(?!\w)|<br\s*\/?>/g;
  let at = 0;
  const el = (tag: string, cls: string, kids: Node | string) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    e.append(kids);
    out.append(e);
    return e;
  };
  for (const m of text.matchAll(re)) {
    out.append(text.slice(at, m.index));
    at = m.index + m[0].length;
    if (m[0].startsWith("<br")) out.append(document.createElement("br"));
    else if (m[1] !== undefined) {
      const target = m[1].replace(/\\$/, "");
      const a = el("span", `nt-link${host && target && !host.exists(target) ? " nt-missing" : ""}`, m[3] ?? (target || "") + (m[2] ? (target ? " > " : "") + m[2].slice(1) : ""));
      a.dataset.link = target;
      a.dataset.sub = m[2] ?? "";
    } else if (m[5] !== undefined) el("span", "nt-link", inline(m[4] || m[5], host)).dataset.url = m[5];
    else if (m[7] !== undefined) el("strong", "", inline(m[7], host));
    else if (m[9] !== undefined) el(m[8] === "==" ? "mark" : "s", m[8] === "==" ? "nt-hl" : "", inline(m[9], host));
    else if (m[10] !== undefined) el("code", "nt-code", m[10]);
    else el("em", "", inline(m[12]!, host));
  }
  out.append(text.slice(at));
  return out;
}

/** The cells of a table row; "\|" and a "|" in code or a link are not a border. */
export function cells(row: string): string[] {
  const out: string[] = [];
  let cur = "";
  let code = false;
  const s = row.trim().replace(/^\|/, "");
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "`") {
      code = !code;
      cur += c;
    } else if (c === "|" && !code) {
      out.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

class Table extends WidgetType {
  readonly text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  eq(o: Table) {
    return o.text === this.text;
  }
  toDOM(view: EditorView) {
    const host = view.state.facet(hostFacet);
    const rows = this.text.split("\n").filter((l) => l.trim());
    const align = cells(rows[1] ?? "").map((c) => (/^:.*:$/.test(c) ? "center" : c.endsWith(":") ? "right" : ""));
    const box = document.createElement("div");
    box.className = "nt-table";
    const table = box.appendChild(document.createElement("table"));
    rows.forEach((r, i) => {
      if (i === 1) return;
      const tr = table.appendChild(document.createElement("tr"));
      const cs = cells(r);
      for (let k = 0; k < Math.max(cs.length, align.length); k++) {
        const td = tr.appendChild(document.createElement(i ? "td" : "th"));
        if (align[k]) td.style.textAlign = align[k]!;
        td.append(inline(cs[k] ?? "", host));
      }
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
  get estimatedHeight() {
    return this.text.split("\n").length * 34;
  }
}

class Props extends WidgetType {
  readonly text: string;
  constructor(text: string) {
    super();
    this.text = text;
  }
  eq(o: Props) {
    return o.text === this.text;
  }
  toDOM(view: EditorView) {
    const host = view.state.facet(hostFacet);
    const box = document.createElement("div");
    box.className = "nt-props";
    const head = box.appendChild(document.createElement("div"));
    head.className = "nt-props-h";
    head.textContent = "Properties";
    for (const p of properties(this.text).props) {
      const row = box.appendChild(document.createElement("div"));
      row.className = "nt-prop";
      const k = row.appendChild(document.createElement("span"));
      k.className = "nt-prop-k";
      k.textContent = p.key;
      const v = row.appendChild(document.createElement("span"));
      v.className = "nt-prop-v";
      if (p.list)
        for (const x of p.list) {
          const c = v.appendChild(document.createElement("span"));
          c.className = "nt-pill";
          c.append(inline(x, host));
        }
      else if (/^(true|false)$/.test(p.value)) v.append(new Glyph(`nt-bool${p.value === "true" ? " on" : ""}`).toDOM());
      else if (p.value) v.append(inline(p.value, host));
      else v.append(new Glyph("nt-empty", "Empty").toDOM());
    }
    box.addEventListener("click", (e) => {
      if (!(e.target as HTMLElement).closest("[data-link],[data-url]")) host?.editProperties();
    });
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

class Card extends WidgetType {
  readonly title: string;
  readonly sub: string;
  constructor(title: string, sub: string) {
    super();
    this.title = title;
    this.sub = sub;
  }
  eq(o: Card) {
    return o.title === this.title && o.sub === this.sub;
  }
  toDOM() {
    const box = document.createElement("div");
    box.className = "nt-card";
    box.appendChild(document.createElement("b")).textContent = this.title;
    box.appendChild(document.createElement("span")).textContent = this.sub;
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

// ---------------------------------------------------------------- whole blocks

/** Blocks another program draws: their code is no use to read. */
const OBSIDIAN_ONLY: Record<string, string> = {
  dataviewjs: "Live block", dataview: "Dataview query", sheet: "Sheet", tasks: "Tasks query", base: "Base",
};

const touches = (state: EditorState, from: number, to: number) =>
  !state.readOnly && state.selection.ranges.some((r) => r.from <= to && r.to >= from);

function blocks(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  if (state.facet(sourceMode)) return Decoration.none;
  const doc = state.doc;
  const whole = (from: number, to: number, w: WidgetType) => {
    out.push(Decoration.replace({ widget: w, block: true }).range(doc.lineAt(from).from, doc.lineAt(to).to));
  };
  let start = 0;
  if (/^---[ \t]*$/.test(doc.line(1).text)) {
    for (let i = 2; i <= Math.min(doc.lines, 300); i++) {
      if (!/^---[ \t]*$/.test(doc.line(i).text)) continue;
      start = doc.line(i).to;
      // The start of a note is where the cursor waits, so that alone doesn't open it.
      const at = state.selection.main;
      if (state.readOnly || at.to > start || (at.from === 0 && at.to === 0)) whole(0, start, new Props(doc.sliceString(0, start)));
      else for (let k = 1; k <= i; k++) out.push(Decoration.line({ class: "nt-fm" }).range(doc.line(k).from));
      break;
    }
  }
  // Line by line rather than off the syntax tree, which is only parsed as far as the screen.
  for (let i = start ? doc.lineAt(start).number + 1 : 1; i <= doc.lines; i++) {
    const line = doc.line(i);
    const f = /^(\s*(?:>\s?)*)(`{3,}|~{3,})\s*([\w-]*)/.exec(line.text);
    if (f) {
      let j = i + 1;
      while (j <= doc.lines && !new RegExp(`^[\\s>]*${f[2]![0]}{${f[2]!.length},}\\s*$`).test(doc.line(j).text)) j++;
      const end = doc.line(Math.min(j, doc.lines));
      const name = OBSIDIAN_ONLY[f[3]!.toLowerCase()];
      if (name && !touches(state, line.from, end.to)) whole(line.from, end.to, new Card(name, "Shows in Obsidian. It isn't in SOMA yet."));
      i = j;
      continue;
    }
    if (line.text.includes("|") && i < doc.lines && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(doc.line(i + 1).text) && doc.line(i + 1).text.includes("|")) {
      let j = i + 1;
      while (j < doc.lines && doc.line(j + 1).text.trim() && doc.line(j + 1).text.includes("|")) j++;
      const end = doc.line(j);
      if (!touches(state, line.from, end.to)) whole(line.from, end.to, new Table(doc.sliceString(line.from, end.to)));
      i = j;
    }
  }
  return Decoration.set(out, true);
}

const blockField = StateField.define<DecorationSet>({
  create: blocks,
  update(v, tr) {
    return tr.docChanged || tr.selection || tr.reconfigured ? blocks(tr.state) : v;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// ---------------------------------------------------------------- inside lines

const hide = Decoration.replace({});
const mark = (cls: string, attributes?: Record<string, string>) => Decoration.mark({ class: cls, attributes });
const bullet = Decoration.replace({ widget: new Glyph("nt-bullet", "•") });
const rule = Decoration.replace({ widget: new Glyph("nt-hr") });

/** Callout kinds, by Obsidian's names for them, to one of its colours and an icon. */
const CALLOUT: Record<string, [string, string]> = {};
for (const [names, color, icon] of [
  ["note", "8,109,221", "✎"], ["abstract summary tldr", "0,191,188", "≣"], ["info todo", "8,109,221", "ⓘ"], ["tip hint important", "0,191,188", "✦"],
  ["success check done", "8,185,78", "✓"], ["question help faq", "236,117,0", "?"], ["warning caution attention", "236,117,0", "⚠"],
  ["failure fail missing", "233,49,71", "✕"], ["danger error", "233,49,71", "⚡"], ["bug", "233,49,71", "✱"], ["example", "120,82,238", "☰"], ["quote cite", "158,158,158", "❝"],
] as const)
  for (const n of names.split(" ")) CALLOUT[n] = [color, icon];

function lineMarks(view: EditorView): DecorationSet {
  const { state } = view;
  const source = state.facet(sourceMode);
  const host = state.facet(hostFacet);
  const out: Range<Decoration>[] = [];
  const active = new Set<number>();
  if (!state.readOnly && view.hasFocus)
    for (const r of state.selection.ranges) for (let l = state.doc.lineAt(r.from).number; l <= state.doc.lineAt(r.to).number; l++) active.add(l);
  const shown = (at: number) => source || active.has(state.doc.lineAt(at).number);
  const add = (from: number, to: number, d: Decoration) => {
    if (to > from) out.push(d.range(from, to));
  };
  const seen = new Set<number>();
  for (const { from, to } of view.visibleRanges) {
    const code: [number, number][] = [];
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        const name = n.name;
        const h = /^ATXHeading(\d)$/.exec(name);
        if (h) out.push(Decoration.line({ class: `nt-h nt-h${h[1]}` }).range(state.doc.lineAt(n.from).from));
        else if (name === "FencedCode") {
          code.push([n.from, n.to]);
          const a = state.doc.lineAt(n.from).number;
          const b = state.doc.lineAt(n.to).number;
          if (!source && !(active.size && touches(state, n.from, n.to)))
            for (const m of n.node.getChildren("CodeMark")) add(m.from, m.to, hide);
          for (let l = a; l <= b; l++) out.push(Decoration.line({ class: `nt-pre${l === a ? " nt-pre-a" : ""}${l === b ? " nt-pre-b" : ""}` }).range(state.doc.line(l).from));
        } else if (name === "InlineCode") {
          code.push([n.from, n.to]);
          add(n.from, n.to, mark("nt-code"));
        } else if (name === "HeaderMark" && !shown(n.from)) add(n.from, Math.min(n.to + 1, state.doc.lineAt(n.from).to), hide);
        else if (name === "Escape" && !shown(n.from)) add(n.from, n.from + 1, hide);
        else if ((name === "EmphasisMark" || name === "StrikethroughMark" || (name === "CodeMark" && n.node.parent?.name === "InlineCode")) && !shown(n.from)) add(n.from, n.to, hide);
        else if (name === "HorizontalRule" && !shown(n.from)) add(n.from, n.to, rule);
        else if (name === "HTMLBlock" || name === "CommentBlock" || name === "Comment") {
          if (!shown(n.from) && /^<!--.*-->$/s.test(state.sliceDoc(n.from, n.to).trim()) && state.doc.lineAt(n.from).number === state.doc.lineAt(n.to).number) add(n.from, n.to, hide);
        } else if ((name === "Link" || name === "Image") && state.sliceDoc(n.from, n.from + 2) !== "[[") {
          const s = state.sliceDoc(n.from, n.to);
          const m = /^(!?\[)([\s\S]*)\]\(\s*<?([^)\s>]*)>?[^)]*\)$/.exec(s);
          if (m && !shown(n.from)) {
            add(n.from, n.from + m[1]!.length, hide);
            add(n.from + m[1]!.length, n.from + m[1]!.length + m[2]!.length, mark("nt-link", { "data-url": m[3]! }));
            add(n.from + m[1]!.length + m[2]!.length, n.to, hide);
          } else if (m) add(n.from, n.to, mark("nt-link"));
        } else if (name === "URL" && !["Link", "Image"].includes(n.node.parent?.name ?? "")) {
          add(n.from, n.to, mark("nt-link", { "data-url": state.sliceDoc(n.from, n.to) }));
        }
      },
    });
    const inCode = (a: number) => code.some(([x, y]) => a >= x && a < y);
    for (let pos = from; pos <= to; ) {
      const line = state.doc.lineAt(pos);
      pos = line.to + 1;
      if (seen.has(line.number)) continue;
      seen.add(line.number);
      const s = line.text;
      const at = line.from;
      const open = source || active.has(line.number);
      // Quotes and callouts: the whole line carries the colour, whatever is on it.
      const q = /^(\s*>\s?)+/.exec(s);
      if (q && !inCode(at)) {
        const c = calloutOf(state, line.number);
        const first = c && c.from === line.number;
        const last = line.number === state.doc.lines || !/^\s*>/.test(state.doc.line(line.number + 1).text);
        out.push(
          Decoration.line(
            c
              ? { class: `nt-callout${first ? " nt-callout-a" : ""}${last ? " nt-callout-b" : ""}`, attributes: { style: `--c:${c.color}` } }
              : { class: "nt-quote" },
          ).range(at),
        );
        if (!open) {
          const head = first ? /^((?:\s*>\s?)+)\[!([^\]]+)\][+-]?\s*/.exec(s) : null;
          if (head) {
            add(at, at + head[0].length, Decoration.replace({ widget: new Glyph("nt-callout-i", c!.icon + (s.length > head[0].length ? "" : ` ${c!.name}`)) }));
            add(at + head[0].length, line.to, mark("nt-callout-t"));
          } else add(at, at + q[0].length, hide);
        }
      }
      if (inCode(at) && !/`/.test(s)) continue;
      const rest = q ? q[0].length : 0;
      const li = /^(\s*)([-*+]|\d+[.)])(\s+)(\[(.)\]\s)?/.exec(s.slice(rest));
      if (li && !inCode(at)) {
        const a = at + rest + li[1]!.length;
        const depth = li[1]!.includes("\t") ? li[1]!.split("\t").length - 1 : Math.ceil(li[1]!.length / 4);
        out.push(Decoration.line({ class: `nt-li${li[5] && li[5] !== " " ? " nt-done" : ""}`, attributes: { style: `--d:${Math.min(depth, 8)}` } }).range(at));
        if (!open) {
          if (li[1]) add(at + rest, a, hide);
          if (li[4]) add(a, a + li[2]!.length + li[3]!.length + 3, Decoration.replace({ widget: new Checkbox(li[5]!) }));
          else if (!/\d/.test(li[2]!)) add(a, a + 1, bullet);
          else add(a, a + li[2]!.length, mark("nt-num"));
        }
      }
      for (const m of s.matchAll(/(!?)\[\[([^[\]|#]*)(#[^[\]|]*)?(?:(\\?\|)([^[\]]*))?\]\]/g)) {
        const a = at + m.index;
        if (inCode(a)) continue;
        const z = a + m[0].length;
        const target = m[2]!.trim();
        const cls = `nt-link${target && host && !host.exists(target) ? " nt-missing" : ""}`;
        const attrs = { "data-link": target, "data-sub": m[3] ?? "" };
        if (open) {
          add(a, z, mark(cls));
          continue;
        }
        const text = m[5] !== undefined ? z - 2 - m[5].length : a + m[1]!.length + 2;
        add(a, text, hide);
        add(text, z - 2, mark(cls, attrs));
        add(z - 2, z, hide);
      }
      for (const m of s.matchAll(/==([^=\s](?:.*?[^=\s])?)==/g)) {
        const a = at + m.index;
        if (inCode(a)) continue;
        add(a, a + m[0].length, mark("nt-hl"));
        if (!open) {
          add(a, a + 2, hide);
          add(a + m[0].length - 2, a + m[0].length, hide);
        }
      }
      for (const m of s.matchAll(/(^|[\s(,;])(#[\p{L}\p{N}_/-]*[\p{L}_/-][\p{L}\p{N}_/-]*)/gu)) {
        const a = at + m.index + m[1]!.length;
        if (!inCode(a)) add(a, a + m[2]!.length, mark("nt-tag", { "data-tag": m[2]!.slice(1) }));
      }
      const id = /\s\^[\w-]+$/.exec(s);
      if (id && !inCode(at)) add(at + id.index, line.to, open ? mark("nt-faint") : hide);
    }
  }
  // Two things may hide the same letters (a mark inside a hidden link): the first one does.
  const b = new RangeSetBuilder<Decoration>();
  let end = -1;
  const isReplace = (d: Decoration) => d.spec.class === undefined && !d.spec.attributes;
  const lines = out.filter((r) => r.from === r.to && r.value.spec.class);
  const rest = out.filter((r) => !(r.from === r.to && r.value.spec.class)).sort((x, y) => x.from - y.from || x.value.startSide - y.value.startSide);
  const keep = rest.filter((r) => {
    if (!isReplace(r.value)) return true;
    if (r.from < end) return false;
    end = r.to;
    return true;
  });
  for (const r of [...lines, ...keep].sort((x, y) => x.from - y.from || x.value.startSide - y.value.startSide)) b.add(r.from, r.to, r.value);
  return b.finish();
}

function calloutOf(state: EditorState, line: number): { from: number; color: string; icon: string; name: string } | null {
  for (let l = line; l >= Math.max(1, line - 400); l--) {
    const s = state.doc.line(l).text;
    if (!/^\s*>/.test(s)) return null;
    const m = /^(?:\s*>\s?)+\[!([^\]|]+)/.exec(s);
    if (m) {
      const k = m[1]!.trim().toLowerCase();
      const [color, icon] = CALLOUT[k] ?? CALLOUT.note!;
      return { from: l, color, icon, name: k.replace(/^./, (c) => c.toUpperCase()).replace(/-/g, " ") };
    }
  }
  return null;
}

const inlinePlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    tree: unknown;
    constructor(view: EditorView) {
      this.decorations = lineMarks(view);
      this.tree = syntaxTree(view.state);
    }
    update(u: ViewUpdate) {
      const tree = syntaxTree(u.state);
      if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || tree !== this.tree || u.transactions.some((x) => x.reconfigured)) {
        this.decorations = lineMarks(u.view);
        this.tree = tree;
      }
    }
  },
  { decorations: (v) => v.decorations },
);

// -------------------------------------------------------------- taps and typing

const clicks = EditorView.domEventHandlers({
  mousedown(e, view) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-link],[data-url],[data-tag]");
    if (!el || !view.contentDOM.contains(el) || e.button !== 0) return false;
    e.preventDefault(); // no cursor, so no keyboard
    return true;
  },
  click(e, view) {
    const el = (e.target as HTMLElement).closest<HTMLElement>("[data-link],[data-url],[data-tag]");
    const host = view.state.facet(hostFacet);
    if (!el || !host || !view.contentDOM.contains(el)) return false;
    e.preventDefault();
    if (el.dataset.tag) host.openTag(el.dataset.tag);
    else if (el.dataset.url) host.openUrl(el.dataset.url);
    else host.openLink(el.dataset.link ?? "", el.dataset.sub ?? "");
    return true;
  },
});

function complete(ctx: CompletionContext) {
  const host = ctx.state.facet(hostFacet);
  if (!host) return null;
  const link = ctx.matchBefore(/\[\[[^[\]|#\n]*/);
  if (link) {
    const closed = ctx.state.sliceDoc(ctx.pos, ctx.pos + 2) === "]]";
    return {
      from: link.from + 2,
      options: host.names().map((n) => ({
        label: n.name,
        detail: n.path,
        apply: (view: EditorView, _: unknown, from: number, to: number) =>
          view.dispatch({
            changes: { from, to: closed ? to + 2 : to, insert: `${n.insert}]]` },
            selection: { anchor: from + n.insert.length + 2 },
          }),
      })),
      validFor: /^[^[\]|#\n]*$/,
    };
  }
  const tag = ctx.matchBefore(/(^|\s)#[\p{L}\p{N}_/-]+/u);
  if (tag) return { from: tag.from + tag.text.indexOf("#") + 1, options: host.tags().map((x) => ({ label: x })), validFor: /^[\p{L}\p{N}_/-]*$/u };
  return null;
}

/** What the toolbar's buttons and the palette do. */
export const commands = {
  undo: (v: EditorView) => undo(v),
  redo: (v: EditorView) => redo(v),
  indent: (v: EditorView) => indentMore(v),
  outdent: (v: EditorView) => indentLess(v),
  bold: (v: EditorView) => wrap(v, "**"),
  italic: (v: EditorView) => wrap(v, "*"),
  strike: (v: EditorView) => wrap(v, "~~"),
  highlight: (v: EditorView) => wrap(v, "=="),
  code: (v: EditorView) => wrap(v, "`"),
  link: (v: EditorView) => wrap(v, "[[", "]]"),
  tag: (v: EditorView) => insert(v, "#"),
  heading: (v: EditorView) => lines(v, (s) => {
    const m = /^(#{1,6}) /.exec(s);
    return m ? (m[1]!.length === 6 ? s.slice(7) : `#${s}`) : `# ${s}`;
  }),
  bullets: (v: EditorView) => lines(v, (s) => (/^\s*[-*+] (?!\[)/.test(s) ? s.replace(/^(\s*)[-*+] /, "$1") : s.replace(/^(\s*)(?:[-*+] (?:\[.\] )?|\d+[.)] )?/, "$1- "))),
  numbers: (v: EditorView) => lines(v, (s, i) => (/^\s*\d+[.)] /.test(s) ? s.replace(/^(\s*)\d+[.)] /, "$1") : s.replace(/^(\s*)(?:[-*+] (?:\[.\] )?)?/, `$1${i + 1}. `))),
  task: (v: EditorView) => lines(v, (s) => {
    const m = /^(\s*)[-*+] \[(.)\] /.exec(s);
    if (m) return m[2] === " " ? s.replace("[ ]", "[x]") : s.replace(/\[.\]/, "[ ]");
    return s.replace(/^(\s*)(?:[-*+] |\d+[.)] )?/, "$1- [ ] ");
  }),
  quote: (v: EditorView) => lines(v, (s) => (/^> ?/.test(s) ? s.replace(/^> ?/, "") : `> ${s}`)),
  codeblock: (v: EditorView) => {
    const r = v.state.selection.main;
    const text = v.state.sliceDoc(r.from, r.to);
    v.dispatch({ changes: { from: r.from, to: r.to, insert: `\`\`\`\n${text}\n\`\`\`\n` }, selection: { anchor: r.from + 3 } });
    return true;
  },
  table: (v: EditorView) => insert(v, "| A | B |\n| --- | --- |\n|  |  |\n", 2),
} satisfies Record<string, (v: EditorView) => boolean>;

function wrap(v: EditorView, a: string, z = a): boolean {
  v.dispatch(
    v.state.changeByRange((r) => {
      const { from, to } = r.empty && a !== "[[" ? (v.state.wordAt(r.head) ?? r) : r;
      if (v.state.sliceDoc(from - a.length, from) === a && v.state.sliceDoc(to, to + z.length) === z && !(a === "*" && v.state.sliceDoc(from - 2, from) === "**" && v.state.sliceDoc(from - 3, from) !== "***"))
        return { changes: [{ from: from - a.length, to: from }, { from: to, to: to + z.length }], range: EditorSelection.range(r.anchor - a.length, r.head - a.length) };
      return { changes: [{ from, insert: a }, { from: to, insert: z }], range: EditorSelection.range(r.anchor + a.length, r.head + a.length) };
    }),
    { userEvent: "input", scrollIntoView: true },
  );
  return true;
}

function insert(v: EditorView, text: string, cursor = text.length): boolean {
  const r = v.state.selection.main;
  v.dispatch({ changes: { from: r.from, to: r.to, insert: text }, selection: { anchor: r.from + cursor }, userEvent: "input.type", scrollIntoView: true });
  return true;
}
export const insertText = (v: EditorView, text: string) => insert(v, text);

function lines(v: EditorView, f: (s: string, i: number) => string): boolean {
  const { doc, selection } = v.state;
  const a = doc.lineAt(selection.main.from).number;
  const b = doc.lineAt(selection.main.to).number;
  const changes = [];
  for (let l = a; l <= b; l++) {
    const line = doc.line(l);
    const q = /^(?:\s*>\s?)*/.exec(line.text)![0];
    const s = f(q && !f(line.text, l - a).startsWith("> ") && !/^> /.test(line.text) ? line.text : line.text, l - a);
    if (s === line.text) continue;
    // Only the part that differs, so the cursor stays on its word.
    let p = 0;
    while (p < s.length && p < line.text.length && s[p] === line.text[p]) p++;
    let e = 0;
    while (e < s.length - p && e < line.text.length - p && s[s.length - 1 - e] === line.text[line.text.length - 1 - e]) e++;
    changes.push({ from: line.from + p, to: line.to - e, insert: s.slice(p, s.length - e) });
  }
  const set = v.state.changes(changes);
  v.dispatch({ changes: set, selection: selection.map(set, 1), userEvent: "input", scrollIntoView: true });
  return true;
}

const look = HighlightStyle.define([
  { tag: t.strong, fontWeight: "700" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strikethrough, textDecoration: "line-through" },
  { tag: [t.processingInstruction, t.contentSeparator, t.labelName], color: "var(--nt-faint)" },
  { tag: [t.keyword, t.modifier, t.operatorKeyword], color: "var(--nt-pink)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--nt-green)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--nt-purple)" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.className, t.typeName], color: "var(--nt-yellow)" },
  { tag: [t.propertyName, t.attributeName, t.definition(t.variableName)], color: "var(--nt-cyan)" },
  { tag: [t.tagName, t.angleBracket], color: "var(--nt-red)" },
  { tag: [t.comment, t.meta], color: "var(--nt-faint)" },
]);

const mode = new Compartment();
export type Mode = "live" | "source" | "read";
const modeOf = (m: Mode): Extension => [sourceMode.of(m === "source"), EditorState.readOnly.of(m === "read"), EditorView.editable.of(m !== "read")];
export const setMode = (v: EditorView, m: Mode) => v.dispatch({ effects: mode.reconfigure(modeOf(m)) });

export function makeState(text: string, host: EditorHost, m: Mode): EditorState {
  return EditorState.create({
    doc: text,
    extensions: [
      hostFacet.of(host),
      mode.of(modeOf(m)),
      history(),
      indentUnit.of("\t"),
      EditorState.tabSize.of(4),
      closeBrackets(),
      autocompletion({ override: [complete], icons: false, defaultKeymap: true }),
      search({ top: true }),
      markdown({ base: markdownLanguage, codeLanguages: (info) => LanguageDescription.matchLanguageName(languages, info === "dataviewjs" ? "javascript" : info, true), addKeymap: false }),
      syntaxHighlighting(look),
      EditorView.lineWrapping,
      EditorView.contentAttributes.of({ spellcheck: "true", autocorrect: "on", autocapitalize: "sentences", "aria-label": "Note" }),
      placeholder("Start writing…"),
      blockField,
      inlinePlugin,
      clicks,
      keymap.of([
        { key: "Mod-b", run: commands.bold },
        { key: "Mod-i", run: commands.italic },
        { key: "Mod-l", run: commands.task },
        { key: "Tab", run: indentMore, shift: indentLess },
        ...closeBracketsKeymap, ...completionKeymap, ...markdownKeymap, ...searchKeymap, ...historyKeymap, ...defaultKeymap,
      ]),
      EditorView.updateListener.of((u) => {
        if (u.docChanged && !u.transactions.every((x) => x.annotation(fromOutside))) host.changed(u.state.doc.toString());
      }),
    ],
  });
}

/** Puts another device's text in, changing only what differs so the cursor and the scroll stay. */
export function replaceText(v: EditorView, text: string): void {
  const old = v.state.doc.toString();
  if (old === text) return;
  let a = 0;
  while (a < old.length && a < text.length && old[a] === text[a]) a++;
  let e = 0;
  while (e < old.length - a && e < text.length - a && old[old.length - 1 - e] === text[text.length - 1 - e]) e++;
  v.dispatch({ changes: { from: a, to: old.length - e, insert: text.slice(a, text.length - e) }, annotations: fromOutside.of(true) });
}

export function goToLine(v: EditorView, line: number): void {
  const at = v.state.doc.line(Math.max(1, Math.min(line + 1, v.state.doc.lines))).from;
  v.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 12 }) });
}

/** The line a "#Heading" or "#^block" link means, or -1. */
export function lineOfSub(text: string, sub: string): number {
  const ls = text.split("\n");
  if (sub.startsWith("#^")) return ls.findIndex((l) => l.trimEnd().endsWith(sub.slice(1)));
  const norm = (s: string) => plain(s).replace(/[#|^:%[\]\\]/g, " ").replace(/\s+/g, " ").trim().toLowerCase();
  const want = norm(sub.slice(sub.lastIndexOf("#") + 1));
  return ls.findIndex((l) => /^#{1,6}\s/.test(l) && norm(l.replace(/^#+\s+/, "")) === want);
}
