import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

type Axis = "x" | "y";

/** Which face was up last, per stack, so changing tab does not reset it. */
const lastPage = new Map<string, number>();

/** Whether the page is at its very top, where a pull down scrolls nothing. */
function atTop(from: HTMLElement): boolean {
  for (let el: HTMLElement | null = from.parentElement; el; el = el.parentElement) {
    if (el.scrollTop > 2) return false;
  }
  return window.scrollY <= 2;
}

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;

/**
 * Several widgets in one card, swiped through like a Smart Stack.
 *
 * Down, or left, brings the next one; right goes back; it wraps at the ends.
 * The first face sets the card's height and the rest fill it.
 *
 * Down only turns the stack while the page is at its top. Anywhere lower a
 * finger moving down is somebody scrolling back up, and up is ALWAYS a scroll:
 * a card this tall that swallowed every vertical drag would be a hole in the
 * page you cannot scroll from.
 *
 * Touch events rather than pointer events, with a non-passive touchmove,
 * because that is the only thing that stops WebKit scrolling underneath — and
 * it has to be refused on the FIRST move, before the scroll has latched.
 */
export function SwipeStack({ id, label, disabled, children }: {
  id: string;
  label: string;
  /** While the page is being rearranged, the drag belongs to the grid. */
  disabled?: boolean;
  children: React.ReactNode[];
}) {
  const n = children.length;
  const [page, setPage] = useState(() => Math.min(lastPage.get(id) ?? 0, n - 1));
  const box = useRef<HTMLDivElement>(null);
  const faces = useRef<(HTMLDivElement | null)[]>([]);
  const cur = useRef(page);
  const settling = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragged = useRef(false);

  /** Draw the current face `off` pixels along, and the face coming in behind it. */
  const place = useCallback((axis: Axis, off: number, incoming: number | null, ms: number) => {
    const el = box.current;
    if (!el) return;
    const len = axis === "y" ? el.clientHeight : el.clientWidth;
    const at = (v: number) => (axis === "y" ? `translate3d(0,${v}px,0)` : `translate3d(${v}px,0,0)`);
    faces.current.forEach((f, i) => {
      if (!f) return;
      const on = i === cur.current || i === incoming;
      f.style.transition = ms ? `transform ${ms}ms cubic-bezier(0.22,0.9,0.3,1)` : "none";
      f.style.visibility = on ? "visible" : "hidden";
      f.style.transform = i === cur.current ? (off ? at(off) : "none") : i === incoming ? at(off - Math.sign(off) * len) : "none";
    });
  }, []);

  const rest = useCallback((to: number) => {
    if (settling.current) clearTimeout(settling.current);
    settling.current = null;
    cur.current = to;
    lastPage.set(id, to);
    setPage(to);
    place("y", 0, null, 0);
  }, [id, place]);

  /** Finish a turn: slide the rest of the way (or back), then come to rest. */
  const finish = useCallback((axis: Axis, sign: number, incoming: number, go: boolean) => {
    const el = box.current;
    if (!el) return;
    if (calm()) return rest(go ? incoming : cur.current);
    const len = axis === "y" ? el.clientHeight : el.clientWidth;
    // A hair, not zero, on the way back: the sign says which side the other
    // face leaves by.
    place(axis, go ? sign * len : sign * 0.01, incoming, 300);
    settling.current = setTimeout(() => rest(go ? incoming : cur.current), 310);
  }, [place, rest]);

  const next = () => {
    if (settling.current) rest(cur.current);
    const to = (cur.current + 1) % n;
    place("y", 0.01, to, 0);
    void box.current?.offsetHeight;
    finish("y", 1, to, true);
  };

  useLayoutEffect(() => place("y", 0, null, 0), [place]);
  useEffect(() => () => { if (settling.current) clearTimeout(settling.current); }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || disabled || n < 2) return;
    let start: { x: number; y: number; t: number } | null = null;
    let axis: Axis | null = null;
    let off = 0;

    const target = () => {
      const step = axis === "x" && off > 0 ? -1 : 1;
      return (cur.current + step + n) % n;
    };
    const down = (e: TouchEvent) => {
      const t = e.touches[0];
      dragged.current = false;
      start = null;
      axis = null;
      off = 0;
      if (!t || e.touches.length > 1 || settling.current) return;
      // The screen's own edges open the drawer and the calendar.
      if (t.clientX < 28 || t.clientX > window.innerWidth - 28) return;
      start = { x: t.clientX, y: t.clientY, t: performance.now() };
    };
    const move = (e: TouchEvent) => {
      const t = e.touches[0];
      if (!start || !t) return;
      const dx = t.clientX - start.x;
      const dy = t.clientY - start.y;
      if (!axis) {
        if (!dx && !dy) return;
        if (Math.abs(dx) > Math.abs(dy)) axis = "x";
        else if (dy > 0 && atTop(el)) axis = "y";
        else {
          start = null; // a scroll: leave it alone
          return;
        }
      }
      if (e.cancelable) e.preventDefault();
      off = axis === "x" ? dx : Math.max(0, dy);
      if (Math.abs(off) > 6) dragged.current = true;
      place(axis, off, off ? target() : null, 0);
    };
    const up = () => {
      const s = start;
      start = null;
      if (!s || !axis || !off) return;
      const len = axis === "y" ? el.clientHeight : el.clientWidth;
      const speed = Math.abs(off) / Math.max(1, performance.now() - s.t);
      const go = Math.abs(off) > len * 0.3 || (Math.abs(off) > 24 && speed > 0.35);
      finish(axis, Math.sign(off), target(), go);
    };
    const cancel = () => {
      const s = start;
      start = null;
      if (s && axis && off) finish(axis, Math.sign(off), target(), false);
    };
    el.addEventListener("touchstart", down, { passive: true });
    el.addEventListener("touchmove", move, { passive: false });
    el.addEventListener("touchend", up, { passive: true });
    el.addEventListener("touchcancel", cancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", down);
      el.removeEventListener("touchmove", move);
      el.removeEventListener("touchend", up);
      el.removeEventListener("touchcancel", cancel);
    };
  }, [disabled, n, place, finish]);

  return (
    <div
      ref={box}
      role="group"
      aria-label={label}
      className="glass-card relative flex h-full w-full flex-1 flex-col overflow-hidden rounded-2xl border border-border bg-surface"
      onClickCapture={(e) => {
        // The finger that turned the stack was not pressing what was under it.
        if (!dragged.current) return;
        dragged.current = false;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {children.map((c, i) => (
        <div
          key={i}
          ref={(f) => { faces.current[i] = f; }}
          inert={i !== page}
          className={cn("flex flex-col p-4 pr-5", i === 0 ? "flex-1" : "absolute inset-0")}
        >
          {c}
        </div>
      ))}
      <button
        type="button"
        onClick={next}
        aria-label={`Next widget, showing ${page + 1} of ${n}`}
        className="absolute right-0 top-1/2 flex h-16 w-5 -translate-y-1/2 flex-col items-center justify-center gap-1.5"
      >
        {children.map((_, i) => (
          <span key={i} className={cn("size-1.5 rounded-full transition-colors", i === page ? "bg-fg" : "bg-fg/25")} />
        ))}
      </button>
    </div>
  );
}
