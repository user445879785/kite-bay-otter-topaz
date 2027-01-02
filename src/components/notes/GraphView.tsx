import { useEffect, useRef } from "react";
import type { Note } from "@/lib/notes";
import { baseName, resolver, wikiLinks } from "@/lib/notes-index";

/** Notes as dots and links as lines, pushed apart until they settle. Drag to move, pinch or wheel to zoom, tap to open. */
export function GraphView({ notes, center, onOpen }: { notes: Note[]; center?: string; onOpen(id: string): void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const open = useRef(onOpen);
  open.current = onOpen;
  useEffect(() => {
    const canvas = ref.current!;
    const ctx = canvas.getContext("2d")!;
    const resolve = resolver(notes);
    const at = new Map<string, number>();
    const all = notes.map((n, i) => {
      at.set(n.id, i);
      return { id: n.id, name: baseName(n.id), x: 0, y: 0, vx: 0, vy: 0, deg: 0 };
    });
    let edges: [number, number][] = [];
    const seen = new Set<string>();
    notes.forEach((n, i) => {
      for (const l of wikiLinks(n.text)) {
        const to = l.target ? resolve(l.target, n.id) : null;
        const j = to ? at.get(to) : undefined;
        if (j === undefined || j === i || seen.has(`${Math.min(i, j)},${Math.max(i, j)}`)) continue;
        seen.add(`${Math.min(i, j)},${Math.max(i, j)}`);
        edges.push([i, j]);
      }
    });
    let nodes = all;
    const c = center ? at.get(center) : undefined;
    if (c !== undefined) {
      const near = new Set([c]);
      for (const [a, b] of edges) if (a === c || b === c) near.add(a).add(b);
      const ids = [...near];
      const re = new Map(ids.map((i, k) => [i, k]));
      nodes = ids.map((i) => all[i]!);
      edges = edges.filter(([a, b]) => near.has(a) && near.has(b)).map(([a, b]) => [re.get(a)!, re.get(b)!]);
    }
    for (const [a, b] of edges) {
      nodes[a]!.deg++;
      nodes[b]!.deg++;
    }
    nodes.forEach((n, i) => {
      const r = 14 * Math.sqrt(i + 1);
      n.x = r * Math.cos(i * 2.399963);
      n.y = r * Math.sin(i * 2.399963);
    });
    const css = getComputedStyle(canvas);
    const col = { line: css.getPropertyValue("--nt-line"), dot: css.getPropertyValue("--nt-muted"), me: css.getPropertyValue("--nt-accent"), text: css.getPropertyValue("--nt-text") };
    let heat = 1;
    let scale = 1;
    let ox = 0;
    let oy = 0;
    let moved = false;
    let raf = 0;
    const size = (n: { deg: number }) => 3 + Math.sqrt(n.deg) * 1.6;
    const step = () => {
      for (let i = 0; i < nodes.length; i++) {
        const a = nodes[i]!;
        for (let j = i + 1; j < nodes.length; j++) {
          const b = nodes[j]!;
          const dx = a.x - b.x || 0.1;
          const dy = a.y - b.y || 0.1;
          const d2 = dx * dx + dy * dy;
          if (d2 > 90_000) continue;
          const f = (420 * heat) / (d2 + 20);
          a.vx += dx * f * 0.1;
          a.vy += dy * f * 0.1;
          b.vx -= dx * f * 0.1;
          b.vy -= dy * f * 0.1;
        }
        a.vx -= a.x * 0.006 * heat;
        a.vy -= a.y * 0.006 * heat;
      }
      for (const [i, j] of edges) {
        const a = nodes[i]!;
        const b = nodes[j]!;
        const d = Math.hypot(b.x - a.x, b.y - a.y) || 1;
        const f = ((d - 46) / d) * 0.06 * heat;
        a.vx += (b.x - a.x) * f;
        a.vy += (b.y - a.y) * f;
        b.vx -= (b.x - a.x) * f;
        b.vy -= (b.y - a.y) * f;
      }
      for (const n of nodes) {
        n.x += Math.max(-12, Math.min(12, n.vx));
        n.y += Math.max(-12, Math.min(12, n.vy));
        n.vx *= 0.82;
        n.vy *= 0.82;
      }
      heat *= 0.985;
    };
    const draw = () => {
      const r = canvas.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.round(r.width * dpr) || canvas.height !== Math.round(r.height * dpr)) {
        canvas.width = Math.round(r.width * dpr);
        canvas.height = Math.round(r.height * dpr);
      }
      if (!moved && nodes.length) {
        const w = Math.max(60, ...nodes.map((n) => Math.abs(n.x))) + 50;
        const h = Math.max(60, ...nodes.map((n) => Math.abs(n.y))) + 40;
        scale = Math.min(2, r.width / 2 / w, r.height / 2 / h);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, r.width, r.height);
      ctx.translate(r.width / 2 + ox, r.height / 2 + oy);
      ctx.scale(scale, scale);
      ctx.strokeStyle = col.line;
      ctx.lineWidth = 1 / scale;
      ctx.beginPath();
      for (const [i, j] of edges) {
        ctx.moveTo(nodes[i]!.x, nodes[i]!.y);
        ctx.lineTo(nodes[j]!.x, nodes[j]!.y);
      }
      ctx.stroke();
      for (const n of nodes) {
        ctx.fillStyle = n.id === center ? col.me : col.dot;
        ctx.beginPath();
        ctx.arc(n.x, n.y, size(n), 0, 7);
        ctx.fill();
      }
      if (scale > 0.9 || nodes.length < 40) {
        ctx.fillStyle = col.text;
        ctx.textAlign = "center";
        ctx.font = `${11 / Math.min(scale, 1.4)}px system-ui`;
        for (const n of nodes) ctx.fillText(n.name.length > 24 ? `${n.name.slice(0, 23)}…` : n.name, n.x, n.y + size(n) + 12 / Math.min(scale, 1.4));
      }
    };
    const loop = () => {
      if (heat > 0.02) {
        step();
        draw();
        raf = requestAnimationFrame(loop);
      } else raf = 0;
    };
    const redraw = () => {
      if (!raf) raf = requestAnimationFrame(() => ((raf = 0), draw()));
    };
    raf = requestAnimationFrame(loop);

    const fingers = new Map<number, { x: number; y: number }>();
    let travel = 0;
    const down = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      if (!fingers.size) travel = 0;
      fingers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    };
    const zoom = (by: number, cx: number, cy: number) => {
      const r = canvas.getBoundingClientRect();
      const px = cx - r.left - r.width / 2;
      const py = cy - r.top - r.height / 2;
      const to = Math.max(0.1, Math.min(6, scale * by));
      ox = px - ((px - ox) * to) / scale;
      oy = py - ((py - oy) * to) / scale;
      scale = to;
      moved = true;
      redraw();
    };
    const move = (e: PointerEvent) => {
      const f = fingers.get(e.pointerId);
      if (!f) return;
      const two = [...fingers.values()];
      const was = two.length === 2 ? Math.hypot(two[0]!.x - two[1]!.x, two[0]!.y - two[1]!.y) : 0;
      travel += Math.hypot(e.clientX - f.x, e.clientY - f.y);
      if (travel > 6) {
        ox += (e.clientX - f.x) / fingers.size;
        oy += (e.clientY - f.y) / fingers.size;
        moved = true;
      }
      f.x = e.clientX;
      f.y = e.clientY;
      if (was) zoom(Math.hypot(two[0]!.x - two[1]!.x, two[0]!.y - two[1]!.y) / was, (two[0]!.x + two[1]!.x) / 2, (two[0]!.y + two[1]!.y) / 2);
      redraw();
    };
    const up = (e: PointerEvent) => {
      fingers.delete(e.pointerId);
      if (travel > 6 || e.type === "pointercancel") return;
      const r = canvas.getBoundingClientRect();
      const x = (e.clientX - r.left - r.width / 2 - ox) / scale;
      const y = (e.clientY - r.top - r.height / 2 - oy) / scale;
      let best: (typeof nodes)[number] | null = null;
      let bd = 22 / scale;
      for (const n of nodes) {
        const d = Math.hypot(n.x - x, n.y - y) - size(n);
        if (d < bd) [best, bd] = [n, d];
      }
      if (best) open.current(best.id);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      zoom(Math.exp(-e.deltaY / 500), e.clientX, e.clientY);
    };
    canvas.addEventListener("pointerdown", down);
    canvas.addEventListener("pointermove", move);
    canvas.addEventListener("pointerup", up);
    canvas.addEventListener("pointercancel", up);
    canvas.addEventListener("wheel", wheel, { passive: false });
    const ro = new ResizeObserver(redraw);
    ro.observe(canvas);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      canvas.removeEventListener("pointerdown", down);
      canvas.removeEventListener("pointermove", move);
      canvas.removeEventListener("pointerup", up);
      canvas.removeEventListener("pointercancel", up);
      canvas.removeEventListener("wheel", wheel);
    };
    // The links as they were when it was opened: moving while you look would be worse than a moment old.
  }, [center]); // eslint-disable-line
  return <canvas ref={ref} className="nt-graph" aria-label="Graph of notes" />;
}
