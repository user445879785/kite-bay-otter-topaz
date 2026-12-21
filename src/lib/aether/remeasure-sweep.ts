/**
 * Measure a saved sweep again with today's rules.
 *
 * A sweep's numbers are worked out once, at scan time, and stored. When the
 * analyser is fixed (cheek width that ran into the ears, a neck lean fitted
 * to the chest) the old scans keep their old readings, and the Results
 * screen mixes figures from different rule books. The fused surface is kept
 * on the phone, so the figures can simply be worked out again from it.
 */

import { currentSweep, summariseCylinder, SWEEP_RULES, type SweepSummary } from "./cylmap.ts";
import { decodeFloat32 } from "./mesh3d.ts";
import { cylKey, rawKey, type ScanRecord } from "./scan-store.ts";
import { loadScanImage } from "@/lib/habit-photos";

interface StoredCylinder {
  a: string;
  b: string;
  width: number;
  height: number;
  thetaMinDeg: number;
  thetaStepDeg: number;
  yMinMm: number;
  yStepMm: number;
  eyeYMm: number;
}

/** Whether this sweep was measured by older rules than the current ones. */
export function sweepIsStale(scan: ScanRecord): boolean {
  const s = scan.depth?.sweep;
  return !!s && s.v !== SWEEP_RULES;
}

/**
 * The sweep measured again, or null when its surface is not on this device
 * (a restored backup, or another device's scan) — then the stored figures
 * stay, read through currentSweep so impossible ones are still hidden.
 */
export async function remeasureSweep(scan: ScanRecord): Promise<SweepSummary | null> {
  const old = scan.depth?.sweep;
  if (!old) return null;
  const text = await loadScanImage(cylKey(scan.id));
  if (!text) return null;
  const p = JSON.parse(text) as StoredCylinder;
  const c = {
    a: decodeFloat32(p.a), b: decodeFloat32(p.b), width: p.width, height: p.height,
    thetaMinDeg: p.thetaMinDeg, thetaStepDeg: p.thetaStepDeg, yMinMm: p.yMinMm, yStepMm: p.yStepMm,
  };
  // Gravity was not stored with the scan; the raw capture has it, but only the
  // latest full scan keeps one.
  let raw: { cylAxisZMm?: number; gravityFace?: [number, number, number] } | null = null;
  if (old.full) {
    const r = await loadScanImage(rawKey(scan.id)).catch(() => null);
    if (r) {
      try {
        raw = JSON.parse(r);
      } catch {
        raw = null;
      }
    }
  }
  const full = old.full
    ? { axisZ: raw?.cylAxisZMm ?? -60, gravityFace: raw?.gravityFace ?? null, sides: old.full.sides }
    : undefined;
  const next = summariseCylinder(c, p.eyeYMm, old.frames, old.sweepCoverage, full);
  // Without gravity the posture figures cannot be worked out again: keep the
  // stored ones, with today's limits applied.
  if (next.full && !raw?.gravityFace) {
    const kept = currentSweep(old).full;
    next.full = { ...next.full, neckLeanDeg: kept?.neckLeanDeg ?? null, headPitchDeg: kept?.headPitchDeg ?? null };
  }
  return next;
}
