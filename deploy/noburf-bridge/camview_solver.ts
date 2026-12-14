/**
 * CAMView 3D solver bridge: runs a NobuRF project sent from the CAMView RF
 * simulation dialog and posts back a compact result. The page has no UI; the
 * dialog owns setup, progress, charts and the interactive 3D view.
 *
 * The result keeps typed arrays (float32) and hands their buffers over as
 * transferables, so field maps never pass through the page as huge JSON
 * arrays. The optional whole-grid field volume is downsampled in this page to
 * a bounded size, preserving the complex phasors used by the 3D cut view.
 */
import { SolveCancelled, startSolve } from './solve_client';
import type { WorkbenchResult, FieldMaps, FieldVolume } from './solve';
import type { SolveMethod, SolverChoice } from './solve';
import type { AccuracyMode } from '../verify/accuracy';
import { planeCut, polarisedDirectivity } from '../engine/far_field_pattern';

type SolveRequest = {
  type: 'solve';
  id: number;
  projectText: string;
  choice?: SolverChoice;
  method?: SolveMethod;
  accuracy?: AccuracyMode;
  fieldVolume?: boolean;
};
type CancelRequest = { type: 'cancel'; id: number };
type Request = SolveRequest | CancelRequest;

const post = (message: unknown, transfer: Transferable[] = []): void => {
  if (window.parent && window.parent !== window) window.parent.postMessage(message, window.location.origin, transfer);
};

const arr = (a: Float64Array | null | undefined): number[] | null => (a ? Array.from(a) : null);
const f32 = (a: ArrayLike<number>): Float32Array => Float32Array.from(a);
/** Most bytes the compacted, downsampled volume may add to the message. */
const VOLUME_SEND_BUDGET_BYTES = 4 * 2 ** 20;
const VOLUME_COMPONENTS = ['ex', 'ey', 'ez', 'hx', 'hy', 'hz'] as const;

/** Track buffers that are part of a message and may be transferred rather than copied. */
class Transfers {
  private readonly buffers = new Set<ArrayBuffer>();
  add(view: ArrayBufferView | null | undefined): void {
    if (!view) return;
    const buffer = view.buffer;
    // SharedArrayBuffer or a detached view has no transferable buffer here.
    if (buffer instanceof ArrayBuffer && buffer.byteLength > 0) this.buffers.add(buffer);
  }
  addAll(views: Array<ArrayBufferView | null | undefined>): void {
    for (const view of views) this.add(view);
  }
  list(): Transferable[] {
    return [...this.buffers];
  }
}

/**
 * The whole-grid field DFT, downsampled to a bounded number of nodes per axis
 * (never coarser without need; the budget is shared by all kept frequencies).
 * Each kept frequency/component is a pair of Float32Array (re, im).
 */
function compactVolume(fields: FieldMaps, transfers: Transfers) {
  const vol: FieldVolume | null = fields.volume;
  if (!vol || !vol.accumulatorsPerRun || !vol.accumulatorsPerRun.length) return null;
  const nx = fields.xMm.length, ny = fields.yMm.length, nz = vol.zMm.length;
  const frequencies = Math.max(0, Math.min(vol.frequencies, (vol.weightsPerRun[0] ?? []).length || vol.frequencies));
  if (!frequencies || nx < 2 || ny < 2 || nz < 2) return null;
  const cells = nx * ny * nz;
  const maxNodes = Math.max(4096, Math.floor(VOLUME_SEND_BUDGET_BYTES / (48 * frequencies)));
  const count = (n: number, s: number) => Math.ceil(n / s);
  let sx = 1, sy = 1, sz = 1;
  while (count(nx, sx) * count(ny, sy) * count(nz, sz) > maxNodes) {
    const cx = count(nx, sx), cy = count(ny, sy), cz = count(nz, sz);
    if (cx >= cy && cx >= cz) sx++;
    else if (cy >= cz) sy++;
    else sz++;
  }
  const sample = (n: number, s: number) => {
    const out: number[] = [];
    for (let i = 0; i < n; i += s) out.push(i);
    return out;
  };
  const xi = sample(nx, sx), yi = sample(ny, sy), zi = sample(nz, sz);
  const xMm = Float32Array.from(xi, i => fields.xMm[i]);
  const yMm = Float32Array.from(yi, j => fields.yMm[j]);
  const zMm = Float32Array.from(zi, k => vol.zMm[k]);
  transfers.addAll([xMm, yMm, zMm]);
  const pml = fields.pml;
  const pmlZ = vol.pmlZ;
  const cutRange = {
    x: [fields.xMm[pml.xLow] ?? fields.xMm[0], fields.xMm[nx - 1 - pml.xHigh] ?? fields.xMm[nx - 1]],
    y: [fields.yMm[pml.yLow] ?? fields.yMm[0], fields.yMm[ny - 1 - pml.yHigh] ?? fields.yMm[ny - 1]],
    z: [vol.zMm[pmlZ.low] ?? vol.zMm[0], vol.zMm[nz - 1 - pmlZ.high] ?? vol.zMm[nz - 1]],
  };
  const weights = vol.weightsPerRun;
  const runs = vol.accumulatorsPerRun;
  const data: Array<Record<string, { re: Float32Array; im: Float32Array }>> = [];
  for (let f = 0; f < frequencies; f++) {
    const entry: Record<string, { re: Float32Array; im: Float32Array }> = {};
    for (let c = 0; c < VOLUME_COMPONENTS.length; c++) {
      const name = VOLUME_COMPONENTS[c];
      const re = new Float32Array(xi.length * yi.length * zi.length);
      const im = new Float32Array(xi.length * yi.length * zi.length);
      // The runs whose fields are summed into what the view draws.
      const terms: Array<{ acc: Float32Array; wr: number; wi: number }> = [];
      for (let r = 0; r < runs.length; r++) {
        const w = weights[r] && weights[r][f] ? weights[r][f] : [r === 0 ? 1 : 0, 0];
        if (w[0] === 0 && w[1] === 0) continue;
        terms.push({ acc: runs[r], wr: w[0], wi: w[1] });
      }
      let dst = 0;
      for (let kk = 0; kk < zi.length; kk++) {
        const k = zi[kk];
        for (let jj = 0; jj < yi.length; jj++) {
          const j = yi[jj];
          for (let ii = 0; ii < xi.length; ii++, dst++) {
            const flat = xi[ii] + nx * (j + ny * k);
            const src = 2 * ((f * 6 + c) * cells + flat);
            let sr = 0, si = 0;
            for (const t of terms) {
              const ar = t.acc[src], ai = t.acc[src + 1];
              sr += t.wr * ar - t.wi * ai;
              si += t.wr * ai + t.wi * ar;
            }
            re[dst] = sr;
            im[dst] = si;
          }
        }
      }
      entry[name] = { re, im };
      transfers.addAll([re, im]);
    }
    data.push(entry);
  }
  return {
    frequencies,
    components: [...VOLUME_COMPONENTS],
    shape: [xi.length, yi.length, zi.length],
    xMm, yMm, zMm, cutRange, data,
    budgetBytes: VOLUME_SEND_BUDGET_BYTES,
  };
}

function compactFields(fields: FieldMaps | null, transfers: Transfers) {
  if (!fields) return null;
  const xMm = f32(fields.xMm), yMm = f32(fields.yMm);
  transfers.addAll([xMm, yMm, fields.copperMask]);
  const planes = fields.planes.map((p) => {
    transfers.addAll([p.ez.re, p.ez.im, p.jx.re, p.jx.im, p.jy.re, p.jy.im]);
    return {
      frequencyGHz: p.frequencyGHz,
      ez: { re: p.ez.re, im: p.ez.im },
      jx: { re: p.jx.re, im: p.jx.im },
      jy: { re: p.jy.re, im: p.jy.im },
    };
  });
  return {
    xMm, yMm,
    pml: fields.pml,
    ezLayer: fields.ezLayer, ezZMm: fields.ezZMm,
    copperLayer: fields.copperLayer, copperZMm: fields.copperZMm,
    copperMask: fields.copperMask,
    planes,
    shownDrive: fields.shownDrive,
    volumeSkipped: fields.volumeSkipped,
    volumeAsked: fields.volumeAsked,
    volume: compactVolume(fields, transfers),
  };
}

function compactFarField(farField: WorkbenchResult['farField'], transfers: Transfers) {
  if (!farField) return null;
  const entries = farField.entries.map((entry) => {
    const f = entry.result;
    const pol = entry.polarisation;
    const { co, cross } = polarisedDirectivity(f, pol);
    const toDb = (v: number) => 10 * Math.log10(Math.max(v, 1e-30));
    const cut = (phi: number) => {
      const a = planeCut(f, co, phi), b = planeCut(f, cross, phi);
      const angleDeg = f32(a.angleDeg);
      const coDb = f32(Array.from(a.value, toDb));
      const crossDb = f32(Array.from(b.value, toDb));
      transfers.addAll([angleDeg, coDb, crossDb]);
      return { angleDeg, coDb, crossDb };
    };
    const ePhi = pol === 'x' ? 0 : 90;
    const hPhi = pol === 'x' ? 90 : 0;
    return {
      frequencyGHz: f.frequencyHz / 1e9,
      polarisation: pol,
      peakDirectivityDbi: f.peakDirectivityDbi,
      peakGainDbi: f.peakGainDbi,
      peakRealisedGainDbi: f.peakRealisedGainDbi,
      efficiency: f.efficiency,
      peakThetaDeg: f.peakThetaDeg,
      peakPhiDeg: f.peakPhiDeg,
      beamwidthEPlaneDeg: entry.beamwidthEPlaneDeg,
      beamwidthHPlaneDeg: entry.beamwidthHPlaneDeg,
      frontToBackDb: entry.frontToBackDb,
      crossPolarDb: entry.crossPolarDb,
      fieldAt3mVPerM: entry.fieldAt3mVPerM,
      fieldAt10mVPerM: entry.fieldAt10mVPerM,
      cuts: { ePlane: cut(ePhi), hPlane: cut(hPhi) },
    };
  });
  return { caveat: farField.caveat, arrayDrives: farField.arrayDrives, entries };
}

/** Only what CAMView draws: S matrix, Z_in per run, solver facts, fields and far field. */
function compact(r: WorkbenchResult, transfers: Transfers) {
  const s = r.s;
  return {
    projectName: r.projectName,
    solver: r.solver,
    solveMs: r.solveMs,
    grid: r.grid,
    portIds: r.portIds,
    ports: r.ports || [],
    z0: r.z0,
    excited: r.excited,
    zinGHz: r.zinGHz,
    warnings: r.warnings,
    accuracy: r.accuracy
      ? {
          mode: r.accuracy.mode,
          checks: r.accuracy.checks,
          envelope: r.accuracy.envelope,
          convergence: r.accuracy.convergence,
          warnings: r.accuracy.warnings,
        }
      : null,
    s: {
      fGHz: Array.from(s.fGHz),
      re: s.re.map((row) => row.map(arr)),
      im: s.im.map((row) => row.map(arr)),
    },
    runs: r.runs.map((run) => ({
      portId: run.portId,
      steps: run.steps,
      energyDecayDb: run.energyDecayDb,
      stoppedOnEnergy: run.stoppedOnEnergy,
      spectrum: {
        fGHz: Array.from(run.spectrum.fGHz),
        zRe: Array.from(run.spectrum.zRe),
        zIm: Array.from(run.spectrum.zIm),
        s11Db: Array.from(run.spectrum.s11Db),
      },
    })),
    fields: compactFields(r.fields, transfers),
    farField: compactFarField(r.farField, transfers),
    nearField: r.nearField ? { count: r.nearField.length, heightsMm: r.nearField.map((n) => n.heightMm) } : null,
    deembedding: r.deembedding || null,
  };
}

let current: { id: number; cancel(): void } | null = null;

window.addEventListener('message', (event: MessageEvent<Request>) => {
  if (event.origin !== window.location.origin) return;
  const msg = event.data;
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'cancel') {
    if (current && current.id === msg.id) {
      const run = current;
      current = null;
      run.cancel();
    }
    return;
  }
  if (msg.type !== 'solve') return;

  if (current) {
    const old = current;
    current = null;
    old.cancel();
  }
  const id = Number(msg.id) || 0;
  let run: { done: Promise<WorkbenchResult>; cancel(): void };
  try {
    run = startSolve(
      String(msg.projectText || ''),
      msg.choice === 'cpu' ? 'cpu' : 'auto',
      (msg.accuracy || 'off') as AccuracyMode,
      !!msg.fieldVolume,
      {
        onStart: (start) => post({ type: 'start', id, start }),
        onProgress: (progress) => post({ type: 'progress', id, progress }),
      },
      msg.method === 'fem' ? 'fem' : 'fdtd',
    );
  } catch (error) {
    post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
    return;
  }
  current = { id, cancel: run.cancel };
  run.done
    .then((result) => {
      if (current && current.id === id) current = null;
      const transfers = new Transfers();
      const compacted = compact(result, transfers);
      post({ type: 'done', id, result: compacted }, transfers.list());
    })
    .catch((error) => {
      if (current && current.id === id) current = null;
      if (error instanceof SolveCancelled) post({ type: 'cancelled', id });
      else post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
    });
});

post({ type: 'ready' });
