import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { PersonStanding, RotateCcw, Ruler, ScanFace, Triangle, UserRound, type LucideIcon } from "lucide-react";
import { Area, ComposedChart, Line, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Card } from "@/components/ui/card";
import { Face3DView, type Face3DHandle } from "@/components/aether/Face3DView";
import { compareCyl, faceWindow, mergeCyl, onGrid, type Cylinder } from "@/lib/aether/cylmap";
import { buildMesh, tidy, type MeshData } from "@/lib/aether/cylmesh";
import { alignOnAnchors } from "@/lib/aether/align3d";
import { decodeFloat32 } from "@/lib/aether/mesh3d";
import { METRICS, baselinePair, format, rows, series, sweepScans, type Group, type MetricDef, type Row } from "@/lib/aether/results";
import { cloudKey, cylKey, rawKey, type ScanRecord } from "@/lib/aether/scan-store";
import { saveBackupFile } from "@/lib/backup";
import { loadScanImage } from "@/lib/habit-photos";
import { cn } from "@/lib/utils";
import { useSoma } from "@/lib/store";
import { getLocalDateKey } from "@/lib/soma";
import { NOISE_CM, tapeHistory } from "@/lib/tape-history";

interface Stored {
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

/** The cylinder's axis behind the face origin, as the Swift scan uses it. */
const AXIS_Z = -60;

async function loadCylinder(id: string): Promise<{ c: Cylinder; eye: number } | null> {
  const raw = await loadScanImage(cylKey(id));
  if (!raw) return null;
  const p = JSON.parse(raw) as Stored;
  return {
    c: {
      a: decodeFloat32(p.a), b: decodeFloat32(p.b), width: p.width, height: p.height,
      thetaMinDeg: p.thetaMinDeg, thetaStepDeg: p.thetaStepDeg, yMinMm: p.yMinMm, yStepMm: p.yStepMm,
    },
    eye: p.eyeYMm,
  };
}

const GROUP_ICON: Record<Group, LucideIcon> = { Face: ScanFace, "Side profile": UserRound, Neck: Ruler, Posture: PersonStanding };
const RANGES = [
  { label: "1W", ms: 7 * 864e5 },
  { label: "1M", ms: 30 * 864e5 },
  { label: "3M", ms: 90 * 864e5 },
  { label: "ALL", ms: Infinity },
] as const;

/**
 * Looks → Results: the latest full scan as a 3D model, the numbers grouped as
 * Face / Side profile / Neck / Posture with their ± and change since the
 * first scan, a chart for any number tapped, and before / after.
 */
export function LooksResults({
  scans,
  onScan,
  scanning,
  setupGuide,
}: {
  scans: ScanRecord[];
  onScan: () => void;
  scanning: boolean;
  setupGuide: React.ReactNode;
}) {
  const sweeps = useMemo(() => sweepScans(scans), [scans]);
  const latest = sweeps[sweeps.length - 1] ?? null;
  const first = sweeps.length > 1 ? sweeps[0]! : null;
  const table = useMemo(() => rows(sweeps), [sweeps]);
  const [heatmap, setHeatmap] = useState(true);
  const [mesh, setMesh] = useState<MeshData | null>(null);
  const [cloud, setCloud] = useState<Float32Array | null>(null);
  const [meshNote, setMeshNote] = useState<string | null>(null);
  const [showSetup, setShowSetup] = useState(false);
  const [metric, setMetric] = useState<string>("lean");
  const [range, setRange] = useState<(typeof RANGES)[number]["label"]>("ALL");
  const viewer = useRef<Face3DHandle>(null);

  // The model: the latest scan's surface, coloured by change since the first.
  useEffect(() => {
    let cancelled = false;
    setMesh(null);
    setCloud(null);
    if (!latest) return;
    void loadScanImage(cloudKey(latest.id)).then((b64) => {
      if (!cancelled && b64) setCloud(decodeFloat32(b64));
    });
    void (async () => {
      const now = await loadCylinder(latest.id);
      if (cancelled) return;
      if (!now) {
        setMeshNote("This scan's 3D surface is not on this phone (restored from a backup?).");
        return;
      }
      let map = mergeCyl(now.c);
      let before: Parameters<typeof buildMesh>[4];
      if (first) {
        const old = await loadCylinder(first.id);
        const oldC = old ? onGrid(old.c, now.c) : null;
        if (old && oldC) {
          const oldMap = mergeCyl(oldC);
          const eye = (old.eye + now.eye) / 2;
          // Moved onto the first scan by forehead and nose bridge, so the
          // colours show the face changing, not the head held differently.
          const aligned = alignOnAnchors(oldMap, map, now.c, AXIS_Z, eye);
          if (aligned) map = aligned.map;
          const ch = compareCyl(oldMap, map, now.c, faceWindow(eye));
          const noise = latest.depth?.sweep?.cellNoiseMm ?? 0.5;
          // Colour only where both halves of this scan agree within 2 mm, so
          // thin, noisy areas (chest, grazing edges) do not flash red and green.
          const reliable = (k: number) => Math.abs(now.c.a[k]! - now.c.b[k]!) <= 2;
          if (ch?.shift)
            before = { map: oldMap, di: ch.shift.di, dj: ch.shift.dj, meanMm: ch.shift.meanMm, noiseMm: 2 * Math.SQRT2 * noise, reliable };
        }
      }
      if (cancelled) return;
      setMeshNote(first ? null : "Take a second full scan to see the heatmap of change.");
      setMesh(buildMesh(tidy(map, now.c), now.c, AXIS_Z, 2, before));
    })();
    return () => {
      cancelled = true;
    };
  }, [latest, first]);

  // The tape measure, from Body → Measure: the one neck number a tape does
  // better than any scan (the scan cannot see the nape).
  const nutrition = useSoma((s) => s.nutrition);
  const tape = useMemo(() => tapeHistory(nutrition, "neck", 1000), [nutrition]);

  const def =
    metric === TAPE_DEF.key && tape.latest
      ? TAPE_DEF
      : (METRICS.find((m) => m.key === metric && table.some((r) => r.def.key === m.key)) ?? table[0]?.def);
  const since = RANGES.find((r) => r.label === range)!.ms;
  const points = useMemo(() => {
    const from = since === Infinity ? 0 : Date.now() - since;
    if (def?.key === TAPE_DEF.key) {
      return [...tape.readings]
        .reverse()
        .map((r) => ({ t: Date.parse(`${r.date}T12:00:00`), date: r.date, v: r.value, lo: r.value - NOISE_CM, hi: r.value + NOISE_CM, n: 1 }))
        .filter((p) => p.t >= from);
    }
    return def ? series(sweeps, def, from) : [];
  }, [sweeps, def, since, tape]);

  return (
    <div className="space-y-3 pb-4">
      <Steps
        active={latest ? 3 : 1}
        onSetup={() => setShowSetup((v) => !v)}
        onScan={onScan}
        scanning={scanning}
      />
      {showSetup && setupGuide}

      <div>
        <h2 className="font-display text-3xl font-extrabold tracking-tight">Looks</h2>
        <p className="text-sm text-accent-text">{first ? "Changes since your first scan" : latest ? "Your latest full scan" : "Measure your face, profile and neck in 3D"}</p>
        {latest && (
          <p className="mt-1 text-[0.7rem] leading-snug text-faint">
            {(() => {
              const pair = baselinePair(sweeps);
              return pair
                ? `Repeatability measured from your back-to-back scans on ${pair[0].date}: a change smaller than those two scans' difference is shown as within noise.`
                : "Tip: do two full scans back to back once. Their difference becomes your real repeatability, and every change is judged against it.";
            })()}
          </p>
        )}
      </div>

      {!latest ? (
        <Card>
          <p className="text-sm text-muted">
            No full 3D scan yet. Set up your scan spot once, then run a full scan: face, both sides and neck.
            It takes about two minutes and the voice guides every step.
          </p>
          <div className="mt-3 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setShowSetup(true)}
              className="h-10 rounded-full border border-border bg-surface-2 text-xs font-bold"
            >
              Set up scan spot
            </button>
            <button
              type="button"
              disabled={scanning}
              onClick={onScan}
              className="h-10 rounded-full bg-accent text-xs font-bold text-accent-ink disabled:opacity-60"
            >
              {scanning ? "Scanning…" : "Start full scan"}
            </button>
          </div>
        </Card>
      ) : (
        <>
          <Card className={cn("relative overflow-hidden p-0", mesh ? "h-[22rem]" : "h-28")}>
            {mesh ? (
              <Face3DView ref={viewer} mesh={mesh} heatmap={heatmap && !!first} cloud={cloud} />
            ) : (
              <div className="grid size-full place-items-center px-6 text-center text-xs text-muted">
                {meshNote ?? "Building your model…"}
              </div>
            )}
            {mesh && first && (
              <div className="pointer-events-none absolute left-3 top-3 space-y-2">
                <button
                  type="button"
                  onClick={() => setHeatmap((v) => !v)}
                  className="pointer-events-auto flex items-center gap-2 rounded-full border border-border bg-black/50 px-3 py-1.5 text-xs font-bold backdrop-blur"
                >
                  Heatmap
                  <span className={cn("h-4 w-7 rounded-full p-0.5 transition-colors", heatmap ? "bg-accent" : "bg-surface-3")}>
                    <span className={cn("block size-3 rounded-full bg-white transition-transform", heatmap && "translate-x-3")} />
                  </span>
                </button>
                {heatmap && (
                  <div className="flex items-stretch gap-2 text-[0.6rem] font-bold text-white/80">
                    <span className="w-2 rounded-full bg-gradient-to-b from-emerald-400 via-slate-300 to-red-500" />
                    <span className="flex flex-col justify-between py-0.5">
                      <span>Fuller</span>
                      <span className="text-white/50">no change</span>
                      <span>Less</span>
                    </span>
                  </div>
                )}
              </div>
            )}
            {mesh && (
            <>
            <div className="absolute right-3 top-3 flex flex-col gap-2">
              {(
                [
                  ["Front", 0],
                  ["L side", -90],
                  ["R side", 90],
                  // The posture hold is taken on the right: side-on, pulled
                  // back, looking down the body to take in the upper back.
                  ...(cloud ? ([["Posture", 90, 1500, 140]] as const) : []),
                ] as [string, number, number?, number?][]
              ).map(([label, yaw, dist, lift]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => viewer.current?.view(yaw, dist, lift)}
                  className="rounded-full border border-border bg-black/50 px-2.5 py-1 text-[0.65rem] font-bold backdrop-blur"
                >
                  {label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => viewer.current?.reset()}
              className="absolute bottom-3 right-3 flex items-center gap-1.5 rounded-full border border-border bg-black/50 px-3 py-1.5 text-xs font-bold backdrop-blur"
            >
              <RotateCcw className="size-3.5" /> Reset view
            </button>
            </>
            )}
          </Card>

          {(["Face", "Side profile", "Neck", "Posture"] as const).map((g) => {
            const items = table.filter((r) => r.def.group === g);
            if (!items.length && !(g === "Neck")) return null;
            return (
              <Card key={g} className="p-3">
                <div className="mb-1 flex items-center gap-2.5 px-1">
                  <span className="grid size-8 shrink-0 place-items-center rounded-full bg-surface-2 text-accent-text">
                    {(() => {
                      const Icon = GROUP_ICON[g];
                      return <Icon className="size-4" />;
                    })()}
                  </span>
                  <span className="font-display text-base font-bold">{g}</span>
                </div>
                <div className="divide-y divide-border/60">
                  {items.map((r) => (
                    <MetricRow key={r.def.key} r={r} active={def?.key === r.def.key} onPick={() => setMetric(r.def.key)} />
                  ))}
                </div>
                {g === "Neck" && (
                  <NeckTape active={def?.key === TAPE_DEF.key} onPick={() => setMetric(TAPE_DEF.key)} />
                )}
              </Card>
            );
          })}

          {def && (
            <Card className="p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-display text-base font-bold">{def.label}</div>
                  <div className="text-[0.65rem] leading-snug text-faint">{def.about}</div>
                </div>
                <div className="flex shrink-0 rounded-full border border-border p-0.5">
                  {RANGES.map((r) => (
                    <button
                      key={r.label}
                      type="button"
                      onClick={() => setRange(r.label)}
                      className={cn(
                        "rounded-full px-2 py-0.5 text-[0.65rem] font-bold",
                        range === r.label ? "bg-accent text-accent-ink" : "text-muted",
                      )}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>
              {points.length < 2 ? (
                <p className="py-6 text-center text-xs text-muted">
                  {points.length ? "One scan in this range — a line needs two." : "No scans in this range."}
                </p>
              ) : (
                <div className="h-44" data-no-swipe-nav>
                  <ResponsiveContainer>
                    <ComposedChart data={points.map((p) => ({ ...p, band: [p.lo, p.hi] }))} margin={{ left: -18, right: 6, top: 6 }}>
                      <XAxis
                        dataKey="t"
                        type="number"
                        domain={["dataMin", "dataMax"]}
                        tickFormatter={(t: number) => new Date(t).toLocaleDateString(undefined, { month: "short", day: "numeric" })}
                        tick={{ fontSize: 10, fill: "var(--color-faint)" }}
                        stroke="var(--color-border)"
                      />
                      <YAxis
                        domain={["auto", "auto"]}
                        tick={{ fontSize: 10, fill: "var(--color-faint)" }}
                        stroke="var(--color-border)"
                        tickFormatter={(v: number) => v.toFixed(Math.min(def.digits, 1))}
                      />
                      <Tooltip
                        contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 12, fontSize: 12 }}
                        labelFormatter={(t: number) => new Date(t).toLocaleDateString()}
                        formatter={(v: number | number[], name: string) =>
                          name === "band" && Array.isArray(v) ? [`${format(v[0]!, def)} – ${format(v[1]!, def)}`, "noise band"] : [format(v as number, def), def.label]
                        }
                      />
                      <Area dataKey="band" stroke="none" fill="var(--color-accent)" fillOpacity={0.15} isAnimationActive={false} />
                      <Line dataKey="v" stroke="var(--color-accent-text)" strokeWidth={2} dot={{ r: 3, fill: "var(--color-accent-text)" }} isAnimationActive={false} />
                    </ComposedChart>
                  </ResponsiveContainer>
                </div>
              )}
              <p className="mt-1 text-[0.6rem] text-faint">Shaded: the measurement noise of each scan. Moves inside it are not real change.</p>
            </Card>
          )}

          {first && def && def.key !== TAPE_DEF.key && <BeforeAfter first={first} latest={latest} def={def} />}

          <ExportRaw scanId={latest.id} date={latest.date} />
        </>
      )}
    </div>
  );
}

/** The tape reading, charted like the scan metrics: ±0.25 cm is tape placement. */
const TAPE_DEF: MetricDef = {
  key: "neckTape",
  group: "Neck",
  label: "Neck (tape)",
  unit: "cm",
  digits: 1,
  better: "up",
  tag: () => "Measured",
  read: () => null,
  about: "Tape just below the Adam's apple, level, relaxed, once a week. Changes under 0.5 cm are tape placement, not neck.",
};

/**
 * The neck tape in the Neck card: latest reading, change since the first,
 * and a field to log today's. Writes to the same place Body → Measure does,
 * merged, so the day's other sites are kept.
 */
function NeckTape({ active, onPick }: { active: boolean; onPick: () => void }) {
  const nutrition = useSoma((s) => s.nutrition);
  const ensureDay = useSoma((s) => s.ensureDay);
  const patchDay = useSoma((s) => s.patchDay);
  const all = useMemo(() => tapeHistory(nutrition, "neck", 1000), [nutrition]);
  const [draft, setDraft] = useState("");
  const latest = all.latest;
  const first = all.readings[all.readings.length - 1];
  const delta = latest && first && all.readings.length > 1 ? latest.value - first.value : null;
  const within = delta != null && Math.abs(delta) < 2 * NOISE_CM;
  const save = () => {
    const v = Number(draft.replace(",", "."));
    if (!Number.isFinite(v) || v < 20 || v > 70) {
      toast.error("Neck in cm, e.g. 38.5");
      return;
    }
    const today = getLocalDateKey(new Date());
    ensureDay(today);
    const existing = useSoma.getState().nutrition[today]?.measurements ?? {};
    patchDay(today, { measurements: { ...existing, neck: Math.round(v * 10) / 10 } });
    setDraft("");
    toast.success(`Neck ${v.toFixed(1)} cm saved for today`);
  };
  return (
    <div className="mt-1 border-t border-border/60 pt-1">
      <button type="button" onClick={onPick} aria-pressed={active} className={cn("flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left", active && "bg-surface-2/70")}>
        <span className="min-w-0 flex-1">
          <span className="block text-[0.85rem] font-semibold leading-tight">Neck (tape)</span>
          <span className="mt-0.5 inline-block rounded-full bg-surface-2 px-1.5 py-px text-[0.55rem] font-bold text-muted">Tape</span>
        </span>
        <span className="tabular shrink-0 text-right text-sm font-bold leading-tight">
          {latest ? `${latest.value.toFixed(1)} cm` : "—"}
          {latest && <span className="block text-[0.6rem] font-semibold text-faint">{latest.date}</span>}
        </span>
        <span
          className={cn(
            "tabular flex w-[4.4rem] shrink-0 items-center justify-end gap-1 text-right text-[0.7rem] font-bold leading-tight",
            delta == null || within ? "text-muted" : delta > 0 ? "text-emerald-400" : "text-red-400",
          )}
        >
          {delta == null ? (latest ? "first" : "") : within ? "no real change" : `${delta > 0 ? "+" : ""}${delta.toFixed(1)} cm`}
        </span>
      </button>
      <div className="mt-1 flex gap-2 px-1">
        <input
          inputMode="decimal"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Today's tape, cm"
          className="h-9 min-w-0 flex-1 rounded-lg border border-border bg-surface-2 px-3 text-sm"
        />
        <button type="button" onClick={save} className="h-9 rounded-lg bg-accent px-3 text-xs font-bold text-accent-ink">
          Save
        </button>
      </div>
    </div>
  );
}

/**
 * The newest full scan's raw frames as a file — to send for troubleshooting,
 * so a side that will not line up can be replayed and fixed off the phone.
 */
function ExportRaw({ scanId, date }: { scanId: string; date: string }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const raw = await loadScanImage(rawKey(scanId));
      if (!raw) {
        toast.error("No raw data for this scan — only the newest full scan keeps it.");
        return;
      }
      const how = await saveBackupFile(raw, `soma-scan-${date}.json`);
      toast.success(how === "shared" ? "Scan data ready to send" : "Scan data downloaded");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not export the scan.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => void run()}
      className="w-full rounded-xl border border-border bg-surface-2 px-3 py-2.5 text-left text-xs disabled:opacity-50"
    >
      <span className="font-bold">{busy ? "Preparing…" : "Export this scan's raw data"}</span>
      <span className="block text-[0.62rem] text-faint">
        A file with the depth frames exactly as captured — send it for troubleshooting. Only the newest full scan keeps it.
      </span>
    </button>
  );
}

function Steps({
  active,
  onSetup,
  onScan,
  scanning,
}: {
  active: 1 | 2 | 3;
  onSetup: () => void;
  onScan: () => void;
  scanning: boolean;
}) {
  const steps = [
    { n: 1, label: "Setup", go: onSetup },
    { n: 2, label: scanning ? "Scanning…" : "Scan", go: onScan },
    { n: 3, label: "Results", go: undefined },
  ] as const;
  return (
    <div className="flex items-start justify-between px-4 pt-1">
      {steps.map((s, i) => (
        <div key={s.n} className="flex flex-1 items-start">
          <button
            type="button"
            onClick={s.go}
            disabled={(s.n === 2 && scanning) || s.n === 3}
            aria-current={s.n === active ? "step" : undefined}
            className="flex flex-col items-center gap-1 disabled:cursor-default"
          >
            <span
              className={cn(
                "grid size-9 place-items-center rounded-full border-2 text-sm font-bold",
                s.n === active ? "border-accent bg-accent text-accent-ink" : "border-border text-muted",
              )}
            >
              {s.n}
            </span>
            <span className={cn("text-xs font-semibold", s.n === active ? "text-fg" : "text-muted")}>{s.label}</span>
          </button>
          {i < steps.length - 1 && <span className="mt-[1.1rem] h-px flex-1 bg-border" />}
        </div>
      ))}
    </div>
  );
}

function MetricRow({ r, active, onPick }: { r: Row; active: boolean; onPick: () => void }) {
  const d = r.def;
  const colour = r.verdict === "good" ? "text-emerald-400" : r.verdict === "bad" ? "text-red-400" : "text-muted";
  return (
    <button
      type="button"
      onClick={onPick}
      aria-pressed={active}
      className={cn("flex w-full items-center gap-2 rounded-lg px-1 py-2 text-left", active && "bg-surface-2/70")}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[0.85rem] font-semibold leading-tight">{d.label}</span>
        <span className="mt-0.5 inline-block rounded-full bg-surface-2 px-1.5 py-px text-[0.55rem] font-bold text-muted">
          {r.tag}
        </span>
      </span>
      <span className="tabular shrink-0 text-right text-sm font-bold leading-tight">
        {format(r.now.v, d)}
        {r.now.e != null && (
          <span className="block text-[0.6rem] font-semibold text-faint">
            ±{r.now.e.toFixed(d.digits)}
            {r.n > 1 ? ` · avg ×${r.n}` : ""}
          </span>
        )}
      </span>
      <span className={cn("tabular flex w-[4.4rem] shrink-0 items-center justify-end gap-1 text-right text-[0.7rem] font-bold leading-tight", colour)}>
        {r.delta == null ? (
          <span className="text-faint">first scan</span>
        ) : r.withinNoise ? (
          <span className="font-semibold">no real change</span>
        ) : (
          <>
            <Triangle className={cn("size-2.5 fill-current", r.delta < 0 && "rotate-180")} />
            {r.delta > 0 ? "+" : ""}
            {r.delta.toFixed(d.digits)}
            {d.unit === "°" ? "°" : d.unit ? ` ${d.unit}` : ""}
          </>
        )}
      </span>
    </button>
  );
}

function BeforeAfter({ first, latest, def }: { first: ScanRecord; latest: ScanRecord; def: MetricDef }) {
  const [urls, setUrls] = useState<[string | null, string | null]>([null, null]);
  useEffect(() => {
    let live = true;
    void Promise.all([loadScanImage(first.id), loadScanImage(latest.id)]).then(([a, b]) => {
      if (live) setUrls([a, b]);
    });
    return () => {
      live = false;
    };
  }, [first.id, latest.id]);
  const a = def.read(first.depth!.sweep!);
  const b = def.read(latest.depth!.sweep!);
  return (
    <Card className="p-3">
      <div className="mb-2 font-display text-base font-bold">
        Before / After <span className="text-sm font-normal text-muted">· {def.label}</span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        {[
          ["Before", first, a, urls[0]],
          ["After", latest, b, urls[1]],
        ].map(([label, scan, reading, url]) => {
          const s = scan as ScanRecord;
          const rd = reading as ReturnType<MetricDef["read"]>;
          return (
            <div
              key={label as string}
              className={cn("flex gap-2 rounded-xl border p-2", label === "After" ? "border-accent" : "border-border")}
            >
              {url ? (
                <img src={url as string} alt="" className="h-20 w-16 shrink-0 rounded-lg object-cover" />
              ) : (
                <div className="grid h-20 w-16 shrink-0 place-items-center rounded-lg bg-surface-2">
                  <ScanFace className="size-5 text-faint" />
                </div>
              )}
              <div className="min-w-0">
                <div className="text-[0.65rem] text-muted">{label as string}</div>
                <div className="font-display text-lg font-bold">{rd ? format(rd.v, def) : "—"}</div>
                <div className="text-[0.6rem] text-faint">{s.date}</div>
              </div>
            </div>
          );
        })}
      </div>
    </Card>
  );
}
