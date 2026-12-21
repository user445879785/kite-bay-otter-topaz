/**
 * Measurements from the TrueDepth SWEEP (FaceDepthPlugin.swift, mode "sweep").
 *
 * The sweep fuses every depth pixel of a slow head circle onto a cylinder
 * round the head's vertical axis: each cell is the median radius r (mm) at an
 * angle θ round the head and a height y, in the face's own axes. θ > 0 is the
 * person's LEFT (ARKit's +x is the face's own left).
 *
 * The frames are split alternately into two independent cylinders, A and B.
 * Everything here is measured on A, on B and on their mean: A-vs-B is the
 * scan's own noise, so every figure comes with an honest ± and a change
 * smaller than that is not a change.
 *
 * Why this is steadier than a single front burst: the numbers are read from a
 * 3D model in the face's own frame, so how the head happened to be held
 * matters far less; the median per cell ignores frames with a slipped pose;
 * and a fixed window (not "wherever depth landed this time") is compared.
 */

import {
  chinNeck, midlineProfile, neckSize, posture, reachBelowChinMm,
  type ChinNeck, type NeckSize, type SideStats,
} from "./fullscan.ts";

export interface Cylinder {
  a: Float32Array;
  b: Float32Array;
  width: number;
  height: number;
  thetaMinDeg: number;
  thetaStepDeg: number;
  yMinMm: number;
  yStepMm: number;
}

/** Rows (by y, mm) and angles (|θ|, degrees) that are face, not hair, ears or neck. */
export interface FaceWindow {
  yLoMm: number;
  yHiMm: number;
  maxThetaDeg: number;
}

/** Brow-ish to chin-ish, from the eye height the mesh gives. */
export function faceWindow(eyeYMm: number | null): FaceWindow {
  const eye = eyeYMm ?? 30;
  return { yLoMm: eye - 95, yHiMm: eye + 30, maxThetaDeg: 75 };
}

const theta = (c: Cylinder, i: number) => c.thetaMinDeg + i * c.thetaStepDeg;
const yOf = (c: Cylinder, j: number) => c.yMinMm + j * c.yStepMm;

/** Mean of A and B where both have data, else whichever does. */
export function mergeCyl(c: Cylinder): Float32Array {
  const out = new Float32Array(c.a.length).fill(NaN);
  for (let k = 0; k < out.length; k++) {
    const a = c.a[k]!;
    const b = c.b[k]!;
    const fa = Number.isFinite(a);
    const fb = Number.isFinite(b);
    out[k] = fa && fb ? (a + b) / 2 : fa ? a : fb ? b : NaN;
  }
  return out;
}

function inWindow(c: Cylinder, w: FaceWindow, i: number, j: number): boolean {
  const y = yOf(c, j);
  return y >= w.yLoMm && y <= w.yHiMm && Math.abs(theta(c, i)) <= w.maxThetaDeg;
}

/** Per-cell noise of the MERGED map: half the RMS of A − B inside the window. */
export function cellNoiseMm(c: Cylinder, w: FaceWindow): number | null {
  let s = 0;
  let n = 0;
  for (let j = 0; j < c.height; j++) {
    for (let i = 0; i < c.width; i++) {
      if (!inWindow(c, w, i, j)) continue;
      const k = j * c.width + i;
      const d = c.a[k]! - c.b[k]!;
      if (!Number.isFinite(d) || Math.abs(d) > 8) continue;
      s += d * d;
      n++;
    }
  }
  return n >= 200 ? Math.sqrt(s / n) / 2 : null;
}

/** Share of the window's cells with data. */
export function coverage(map: Float32Array, c: Cylinder, w: FaceWindow): number {
  let have = 0;
  let all = 0;
  for (let j = 0; j < c.height; j++) {
    for (let i = 0; i < c.width; i++) {
      if (!inWindow(c, w, i, j)) continue;
      all++;
      if (Number.isFinite(map[j * c.width + i]!)) have++;
    }
  }
  return all ? have / all : 0;
}

export interface CylSymmetry {
  /** RMS of how far each side departs from the mirrored other, mm, with the noise's share removed. */
  rmsMm: number;
  p95Mm: number;
  byThird: { upper: number; middle: number; lower: number };
  /** Person's left minus right, mean mm per third: + = left side sits further out. */
  leftMinusRightMm: { upper: number; middle: number; lower: number };
  midlineDeg: number;
  pairs: number;
}

const OUTLIER_MM = 8;
const CENTRE_GAP_DEG = 3;
const MIN_PAIRS = 300;

/**
 * Mirror symmetry across the best midline. Two alignment errors would read
 * as asymmetry and are removed: the midline angle (searched in half-degree
 * steps), and an axis sitting slightly off-centre, which makes one side read
 * further out by ≈ 2·δx·sin θ — fitted and subtracted like a head turn.
 * `noiseMm` (per cell) is taken out of the RMS in quadrature: noise alone
 * would otherwise read as asymmetry, and more so on a noisier scan.
 */
export function cylSymmetry(map: Float32Array, c: Cylinder, w: FaceWindow, noiseMm = 0): CylSymmetry | null {
  const zero = Math.round(-c.thetaMinDeg / c.thetaStepDeg);
  const span = Math.round(4 / c.thetaStepDeg);
  let best: { s: number; k: number; kept: { r: number; y: number; t: number }[]; score: number } | null = null;
  for (let s = 2 * zero - 2 * span; s <= 2 * zero + 2 * span; s++) {
    const centre = theta(c, s / 2);
    const pairs: { d: number; y: number; t: number }[] = [];
    for (let j = 0; j < c.height; j++) {
      for (let i = 0; i < c.width; i++) {
        const t = theta(c, i) - centre;
        if (t < CENTRE_GAP_DEG) continue;
        const m = s - i;
        if (m < 0 || m >= c.width || !inWindow(c, w, i, j) || !inWindow(c, w, m, j)) continue;
        const d = map[j * c.width + i]! - map[j * c.width + m]!;
        if (Number.isFinite(d)) pairs.push({ d, y: yOf(c, j), t });
      }
    }
    if (pairs.length < MIN_PAIRS) continue;
    // Fit d ≈ k·sin t twice, dropping hair and edge outliers in between.
    let k = 0;
    let kept = pairs.map((p) => ({ r: p.d, y: p.y, t: p.t }));
    for (let pass = 0; pass < 2; pass++) {
      let num = 0;
      let den = 0;
      for (const p of kept) {
        const sn = Math.sin((p.t * Math.PI) / 180);
        num += (p.r + k * sn) * sn; // p.r holds d − k_prev·sin; add it back
        den += sn * sn;
      }
      k = den ? num / den : 0;
      kept = pairs
        .map((p) => ({ r: p.d - k * Math.sin((p.t * Math.PI) / 180), y: p.y, t: p.t }))
        .filter((p) => Math.abs(p.r) <= OUTLIER_MM);
    }
    if (kept.length < MIN_PAIRS) continue;
    const score = kept.reduce((a, p) => a + p.r * p.r, 0) / kept.length;
    if (!best || score < best.score) best = { s, k, kept, score };
  }
  if (!best) return null;

  const kept = best.kept;
  // Each side departs from the other's mirror by half the difference; noise
  // in a half-difference has variance σ²/2 for per-cell noise σ.
  const debias = (ms: number) => Math.sqrt(Math.max(0, ms - (noiseMm * noiseMm) / 2));
  const dev = kept.map((p) => Math.abs(p.r) / 2).sort((a, b) => a - b);
  const ms = kept.reduce((a, p) => a + (p.r / 2) ** 2, 0) / kept.length;
  const acc: Record<string, [number, number, number]> = { upper: [0, 0, 0], middle: [0, 0, 0], lower: [0, 0, 0] };
  const spanY = w.yHiMm - w.yLoMm || 1;
  for (const p of kept) {
    const f = (p.y - w.yLoMm) / spanY;
    const a = acc[f > 2 / 3 ? "upper" : f > 1 / 3 ? "middle" : "lower"]!;
    a[0] += (p.r / 2) ** 2;
    a[1] += p.r;
    a[2] += 1;
  }
  const rmsOf = (key: string) => (acc[key]![2] ? debias(acc[key]![0] / acc[key]![2]) : 0);
  const meanOf = (key: string) => (acc[key]![2] ? acc[key]![1] / acc[key]![2] : 0);
  return {
    rmsMm: debias(ms),
    p95Mm: dev[Math.floor(0.95 * (dev.length - 1))]!,
    byThird: { upper: rmsOf("upper"), middle: rmsOf("middle"), lower: rmsOf("lower") },
    leftMinusRightMm: { upper: meanOf("upper"), middle: meanOf("middle"), lower: meanOf("lower") },
    midlineDeg: theta(c, best.s / 2),
    pairs: kept.length,
  };
}

/**
 * Widest left-to-right span in a band of heights, mm — only where the scan
 * reached round to both sides (past ±80°), or the "width" would just be how
 * far the sweep got.
 */
export function bandWidthMm(
  map: Float32Array,
  c: Cylinder,
  yLoMm: number,
  yHiMm: number,
  maxThetaDeg = 180,
  reachDeg = 80,
): number | null {
  const widths: number[] = [];
  for (let j = 0; j < c.height; j++) {
    const y = yOf(c, j);
    if (y < yLoMm || y > yHiMm) continue;
    // The row round the head, then strays dropped: a cell more than 4 mm off
    // the median of its neighbours (±3°) is hair, an ear edge or noise, and
    // one of those at the side is enough to make a width up.
    const cells: { t: number; r: number }[] = [];
    for (let i = 0; i < c.width; i++) {
      const r = map[j * c.width + i]!;
      const t = theta(c, i);
      if (Number.isFinite(r) && Math.abs(t) <= maxThetaDeg) cells.push({ t, r });
    }
    const kept = cells.filter((cell, k) => {
      const near = cells
        .slice(Math.max(0, k - 3), k + 4)
        .filter((n) => Math.abs(n.t - cell.t) <= 3 * c.thetaStepDeg + 1e-9)
        .map((n) => n.r)
        .sort((a, b) => a - b);
      return near.length >= 3 && Math.abs(cell.r - near[near.length >> 1]!) <= 4;
    });
    if (!kept.length) continue;
    // Solid coverage, not a few scattered points: 70% of the angles across
    // the reach, and out to it on both sides.
    const across = kept.filter((q) => Math.abs(q.t) <= reachDeg).length;
    const needed = ((2 * reachDeg) / c.thetaStepDeg) * 0.7;
    const tMin = kept[0]!.t;
    const tMax = kept[kept.length - 1]!.t;
    if (tMin > -reachDeg || tMax < reachDeg || across < needed) continue;
    let lo = Infinity;
    let hi = -Infinity;
    for (const q of kept) {
      const x = q.r * Math.sin((q.t * Math.PI) / 180);
      lo = Math.min(lo, x);
      hi = Math.max(hi, x);
    }
    widths.push(hi - lo);
  }
  if (!widths.length) return null;
  // The widest rows, but not the single widest: the 90th percentile.
  widths.sort((a, b) => a - b);
  return widths[Math.floor(0.9 * (widths.length - 1))]!;
}

/**
 * Along the midline: how far the chin sits behind the nose tip, mm. The nose
 * tip is the furthest-out point of the midline; the chin the furthest-out
 * point at least 35 mm below it.
 */
export function chinBehindNoseMm(map: Float32Array, c: Cylinder, w: FaceWindow, midlineDeg: number): number | null {
  const i = Math.round((midlineDeg - c.thetaMinDeg) / c.thetaStepDeg);
  const at = (j: number) => {
    // The median of the three columns round the midline, against a stray cell.
    const v = [i - 1, i, i + 1].map((ii) => map[j * c.width + ii]!).filter(Number.isFinite).sort((a, b) => a - b);
    return v.length ? v[Math.floor(v.length / 2)]! : NaN;
  };
  let nose = -Infinity;
  let noseY = 0;
  for (let j = 0; j < c.height; j++) {
    const y = yOf(c, j);
    if (y < w.yLoMm || y > w.yHiMm) continue;
    const r = at(j);
    if (r > nose) {
      nose = r;
      noseY = y;
    }
  }
  if (!Number.isFinite(nose)) return null;
  let chin = -Infinity;
  for (let j = 0; j < c.height; j++) {
    const y = yOf(c, j);
    if (y < w.yLoMm || y > noseY - 35) continue;
    chin = Math.max(chin, at(j));
  }
  return Number.isFinite(chin) ? nose - chin : null;
}

export interface CylChange {
  /** RMS surface change after the best alignment, mm. */
  rmsMm: number;
  /** The alignment found: columns and rows the newer map was slid by, and the overall offset removed. */
  shift?: { di: number; dj: number; meanMm: number };
  /** Mean change by region, mm: + = the surface moved OUT (fuller). */
  byRegion: { left: number; right: number; upper: number; lower: number };
  cells: number;
}

/**
 * How the surface changed between two sweeps. The newer map is slid over
 * the older by up to ±3° round and ±4 rows up/down to line them up, and any
 * overall in/out offset is removed — what is left is shape.
 */
export function compareCyl(prev: Float32Array, cur: Float32Array, c: Cylinder, w: FaceWindow): CylChange | null {
  let best: { rms: number; di: number; dj: number; mean: number; cells: number } | null = null;
  for (let dj = -4; dj <= 4; dj++) {
    for (let di = -3; di <= 3; di++) {
      let s = 0;
      let s2 = 0;
      let n = 0;
      for (let j = 0; j < c.height; j++) {
        for (let i = 0; i < c.width; i++) {
          if (!inWindow(c, w, i, j)) continue;
          const jj = j + dj;
          const ii = i + di;
          if (jj < 0 || jj >= c.height || ii < 0 || ii >= c.width) continue;
          const d = cur[jj * c.width + ii]! - prev[j * c.width + i]!;
          if (!Number.isFinite(d) || Math.abs(d) > 10) continue;
          s += d;
          s2 += d * d;
          n++;
        }
      }
      if (n < 500) continue;
      const mean = s / n;
      const rms = Math.sqrt(Math.max(0, s2 / n - mean * mean));
      if (!best || rms < best.rms) best = { rms, di, dj, mean, cells: n };
    }
  }
  if (!best) return null;
  const reg = { left: [0, 0], right: [0, 0], upper: [0, 0], lower: [0, 0] } as Record<string, [number, number]>;
  const mid = (w.yLoMm + w.yHiMm) / 2;
  for (let j = 0; j < c.height; j++) {
    for (let i = 0; i < c.width; i++) {
      if (!inWindow(c, w, i, j)) continue;
      const jj = j + best.dj;
      const ii = i + best.di;
      if (jj < 0 || jj >= c.height || ii < 0 || ii >= c.width) continue;
      const d = cur[jj * c.width + ii]! - prev[j * c.width + i]! - best.mean;
      if (!Number.isFinite(d) || Math.abs(d) > 10) continue;
      const t = theta(c, i);
      const add = (key: string) => {
        reg[key]![0] += d;
        reg[key]![1] += 1;
      };
      if (t > 10) add("left");
      if (t < -10) add("right");
      add(yOf(c, j) > mid ? "upper" : "lower");
    }
  }
  const m = (k: string) => (reg[k]![1] ? reg[k]![0] / reg[k]![1] : 0);
  return {
    rmsMm: best.rms,
    shift: { di: best.di, dj: best.dj, meanMm: best.mean },
    byRegion: { left: m("left"), right: m("right"), upper: m("upper"), lower: m("lower") },
    cells: best.cells,
  };
}

export interface SweepSummary {
  /** Which version of these rules made the numbers; missing on scans from before it was kept. */
  v?: number;
  /** Full scan only: jaw, neck, profile and posture from the side-on holds. */
  full?: FullSummary;
  frames: number;
  /** Share of the ring's directions covered. */
  sweepCoverage: number;
  /** Share of the face window with data. */
  coverage: number;
  /** Per-cell noise of the fused surface, mm. */
  cellNoiseMm: number | null;
  symmetry: CylSymmetry | null;
  /** ± on the symmetry RMS, from the two halves of the scan. */
  symmetryNoiseMm: number | null;
  cheekWidthMm: number | null;
  jawWidthMm: number | null;
  chinBehindNoseMm: number | null;
}

export interface FullSummary {
  /** Chin–neck angle, degrees, ± from the two halves. */
  chinNeckDeg: number | null;
  chinNeckNoiseDeg: number | null;
  underChinMm: number | null;
  neckWidthMm: number | null;
  neckWidthNoiseMm: number | null;
  neckDepthMm: number | null;
  neckDepthPartial: boolean;
  /** Ellipse estimate from width and depth — what a tape would roughly read. */
  neckCircumferenceMm: number | null;
  neckToCheek: number | null;
  neckToJaw: number | null;
  /** Against true vertical: + = neck leaning forward / head tipped forward. */
  neckLeanDeg: number | null;
  headPitchDeg: number | null;
  /** How far below the chin the scan reached along the midline, mm. */
  reachBelowChinMm: number | null;
  sides: { right: SideStats; left: SideStats } | null;
}

function fullFrom(
  map: Float32Array,
  c: Cylinder,
  w: FaceWindow,
  axisZ: number,
  midlineDeg: number,
): { cn: ChinNeck | null; neck: NeckSize | null; profile: { y: number; r: number }[] } {
  const profile = midlineProfile(map, c, midlineDeg);
  const inWin = profile.filter((p) => p.y >= w.yLoMm && p.y <= w.yHiMm);
  if (!inWin.length) return { cn: null, neck: null, profile };
  const nose = inWin.reduce((a, b) => (b.r > a.r ? b : a));
  const cn = chinNeck(profile, nose.y);
  return { cn, neck: cn ? neckSize(map, c, cn.cornerY, axisZ) : null, profile };
}

/**
 * Bumped whenever a stored figure would come out differently: a sweep with
 * an older (or no) number is measured again from its saved surface.
 */
export const SWEEP_RULES = 2;

/** No adult cheekbone span gets near this; a wider "cheek width" ran into the ears. */
const MAX_CHEEK_MM = 165;
/** No standing neck leans further than this; a bigger figure was fitted to the chest or jaw. */
const MAX_NECK_LEAN_DEG = 35;

/**
 * A stored sweep with today's limits applied. Numbers are saved at scan time,
 * so a scan from before a fix keeps its old reading (an ear-to-ear cheek
 * width, a 60° neck lean) until it is measured again. Everything that shows
 * a sweep reads it through this, so a figure the current analyser would
 * refuse is never shown, whatever version saved it.
 */
export function currentSweep(s: SweepSummary): SweepSummary {
  const cheekOk = s.cheekWidthMm == null || s.cheekWidthMm <= MAX_CHEEK_MM;
  const leanOk = s.full?.neckLeanDeg == null || Math.abs(s.full.neckLeanDeg) <= MAX_NECK_LEAN_DEG;
  if (cheekOk && leanOk) return s;
  return {
    ...s,
    cheekWidthMm: cheekOk ? s.cheekWidthMm : null,
    ...(s.full
      ? {
          full: {
            ...s.full,
            neckToCheek: cheekOk ? s.full.neckToCheek : null,
            neckLeanDeg: leanOk ? s.full.neckLeanDeg : null,
          },
        }
      : {}),
  };
}

/** Everything the app stores about a sweep. */
export function summariseCylinder(
  c: Cylinder,
  eyeYMm: number | null,
  frames: number,
  sweepCoverage: number,
  full?: { axisZ: number; gravityFace: [number, number, number] | null; sides: { right: SideStats; left: SideStats } | null },
): SweepSummary {
  const w = faceWindow(eyeYMm);
  const merged = mergeCyl(c);
  const noise = cellNoiseMm(c, w);
  // Each half is twice as noisy per cell as the merged map (√2 in σ).
  const halfNoise = noise == null ? 0 : noise * Math.SQRT2;
  const sym = cylSymmetry(merged, c, w, noise ?? 0);
  const symA = cylSymmetry(c.a, c, w, halfNoise);
  const symB = cylSymmetry(c.b, c, w, halfNoise);
  const eye = eyeYMm ?? 30;
  // Cheekbones sit within ±75° round the head; beyond is the ear, which
  // made the first real "cheek width" read ear to ear (200 mm). The jaw band
  // is below the ears, so it may go further round.
  const cheekRaw = bandWidthMm(merged, c, eye - 40, eye - 10, 75, 70);
  const cheekWidthMm = cheekRaw != null && cheekRaw <= MAX_CHEEK_MM ? cheekRaw : null;
  const jawWidthMm = bandWidthMm(merged, c, eye - 90, eye - 65, 95, 75);
  let fullSummary: FullSummary | undefined;
  if (full && sym) {
    const m = fullFrom(merged, c, w, full.axisZ, sym.midlineDeg);
    const ha = fullFrom(c.a, c, w, full.axisZ, sym.midlineDeg);
    const hb = fullFrom(c.b, c, w, full.axisZ, sym.midlineDeg);
    const half = (x: number | undefined, y: number | undefined) => (x != null && y != null ? Math.abs(x - y) / 2 : null);
    const p = full.gravityFace ? posture(full.gravityFace, m.cn?.neckDir ?? null) : null;
    fullSummary = {
      chinNeckDeg: m.cn?.angleDeg ?? null,
      chinNeckNoiseDeg: half(ha.cn?.angleDeg, hb.cn?.angleDeg),
      underChinMm: m.cn?.underChinMm ?? null,
      neckWidthMm: m.neck?.widthMm ?? null,
      neckWidthNoiseMm: half(ha.neck?.widthMm, hb.neck?.widthMm),
      neckDepthMm: m.neck?.depthMm ?? null,
      neckDepthPartial: m.neck?.depthPartial ?? true,
      neckCircumferenceMm: m.neck?.circumferenceMm ?? null,
      neckToCheek: m.neck && cheekWidthMm ? m.neck.widthMm / cheekWidthMm : null,
      neckToJaw: m.neck && jawWidthMm ? m.neck.widthMm / jawWidthMm : null,
      // Beyond ±35° the neck line was fitted to something else (chest, jaw):
      // no standing neck leans that far, so say nothing rather than that.
      neckLeanDeg: p?.neckLeanDeg != null && Math.abs(p.neckLeanDeg) <= MAX_NECK_LEAN_DEG ? p.neckLeanDeg : null,
      headPitchDeg: p?.headPitchDeg ?? null,
      reachBelowChinMm: m.cn ? reachBelowChinMm(m.profile, m.cn.chinY) : null,
      sides: full.sides,
    };
  }
  return {
    v: SWEEP_RULES,
    ...(fullSummary ? { full: fullSummary } : {}),
    frames,
    sweepCoverage,
    coverage: coverage(merged, c, w),
    cellNoiseMm: noise,
    symmetry: sym,
    symmetryNoiseMm: symA && symB ? Math.abs(symA.rmsMm - symB.rmsMm) / 2 : null,
    cheekWidthMm,
    jawWidthMm,
    chinBehindNoseMm: sym ? chinBehindNoseMm(merged, c, w, sym.midlineDeg) : null,
  };
}

/**
 * An older scan's cylinder on a newer scan's grid, or null if they cannot be
 * compared. The grid has grown upward (more forehead) over time; rows either
 * scan lacks are left empty, so every comparison still uses only cells both
 * scans measured.
 */
export function onGrid(old: Cylinder, grid: Cylinder): Cylinder | null {
  if (
    old.width !== grid.width || old.thetaMinDeg !== grid.thetaMinDeg || old.thetaStepDeg !== grid.thetaStepDeg ||
    old.yStepMm !== grid.yStepMm
  ) return null;
  if (old.height === grid.height && old.yMinMm === grid.yMinMm) return old;
  const shift = Math.round((old.yMinMm - grid.yMinMm) / grid.yStepMm);
  if (Math.abs(old.yMinMm - grid.yMinMm - shift * grid.yStepMm) > 1e-3) return null;
  const move = (src: Float32Array) => {
    const out = new Float32Array(grid.width * grid.height).fill(NaN);
    for (let j = 0; j < old.height; j++) {
      const jj = j + shift;
      if (jj < 0 || jj >= grid.height) continue;
      out.set(src.subarray(j * old.width, (j + 1) * old.width), jj * grid.width);
    }
    return out;
  };
  return { ...grid, a: move(old.a), b: move(old.b) };
}
