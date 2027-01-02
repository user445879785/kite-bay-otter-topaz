import { useEffect, useRef } from "react";
import { EditorView } from "@codemirror/view";
import { useSoma } from "@/lib/store";
import { baseName, dirName, freePath, merge3 } from "@/lib/notes-index";
import { goToLine, lineOfSub, makeState, replaceText, setMode, type EditorHost, type Mode } from "./editor";

export interface Jump {
  line?: number;
  sub?: string;
}

/**
 * One note on screen. What is typed is saved 400 ms after the last key, and at
 * once when the note is left or the app hidden. A change from another device
 * comes in under the cursor; typed at the same moment, the two are merged, and
 * if they can't be, the other one is kept as a note beside it.
 */
export function NoteEditor({ id, mode, host, jump, focus, onView }: {
  id: string;
  mode: Mode;
  host: Omit<EditorHost, "changed">;
  jump: Jump | null;
  focus: boolean;
  onView(v: EditorView | null): void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const hostRef = useRef(host);
  hostRef.current = host;
  const modeRef = useRef(mode);
  modeRef.current = mode;

  useEffect(() => {
    const note = () => useSoma.getState().notes.find((n) => n.id === id && !n.gone);
    let saved = note()?.text ?? "";
    let timer = 0;
    const flush = () => {
      window.clearTimeout(timer);
      timer = 0;
      const text = v.state.doc.toString();
      const cur = note();
      // Renamed or thrown away meanwhile: that took the last text along.
      if (!cur || text === saved) return;
      if (cur.text !== saved) return merge(cur.text);
      saved = text;
      useSoma.getState().putNotes([{ id, text, mtime: Math.max(Date.now(), cur.mtime + 1) }]);
    };
    const merge = (theirs: string) => {
      const mine = v.state.doc.toString();
      const both = merge3(saved, mine, theirs);
      const st = useSoma.getState();
      const now = Date.now();
      if (both === null) st.putNotes([{ id: freePath(st.notes, dirName(id), `${baseName(id)} (other device)`), text: theirs, mtime: now }]);
      const text = both ?? mine;
      replaceText(v, text);
      saved = text;
      if (text !== theirs) st.putNotes([{ id, text, mtime: Math.max(now, (note()?.mtime ?? 0) + 1) }]);
    };
    const live = { ...Object.fromEntries((["openLink", "openUrl", "openTag", "exists", "names", "tags", "editProperties"] as const).map((k) => [k, (...a: unknown[]) => (hostRef.current[k] as (...x: unknown[]) => unknown)(...a)])) } as unknown as EditorHost;
    live.changed = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(flush, 400);
    };
    const v = new EditorView({ state: makeState(saved, live, modeRef.current), parent: box.current! });
    view.current = v;
    onView(v);
    const off = useSoma.subscribe((s, p) => {
      if (s.notes === p.notes) return;
      const cur = note();
      if (!cur || cur.text === saved) return;
      if (v.state.doc.toString() === saved) {
        replaceText(v, cur.text);
        saved = cur.text;
      } else merge(cur.text);
    });
    const hidden = () => document.visibilityState === "hidden" && flush();
    // Before the store writes itself out, which it does on the same event.
    document.addEventListener("visibilitychange", hidden, true);
    window.addEventListener("pagehide", flush, true);
    window.addEventListener("soma-notes-flush", flush);
    return () => {
      flush();
      off();
      document.removeEventListener("visibilitychange", hidden, true);
      window.removeEventListener("pagehide", flush, true);
      window.removeEventListener("soma-notes-flush", flush);
      onView(null);
      view.current = null;
      v.destroy();
    };
  }, [id, onView]);

  useEffect(() => {
    if (view.current) setMode(view.current, mode);
  }, [mode, id]);

  useEffect(() => {
    const v = view.current;
    if (!v) return;
    if (jump) {
      const line = jump.sub ? lineOfSub(v.state.doc.toString(), jump.sub) : (jump.line ?? -1);
      if (line >= 0) goToLine(v, line);
    }
    if (focus && modeRef.current !== "read") {
      v.dispatch({ selection: { anchor: v.state.doc.length } });
      v.focus();
    }
  }, [jump, focus, id]);

  return <div ref={box} className="nt-editor" />;
}
