/**
 * CAMView 3D solver bridge: runs a NobuRF project sent from the CAMView RF
 * simulation dialog and posts back a compact result. The page has no UI; the
 * dialog owns setup, progress and charts.
 */
import { SolveCancelled, startSolve } from './solve_client';
import type { WorkbenchResult } from './solve';
import type { SolveMethod, SolverChoice } from './solve';
import type { AccuracyMode } from '../verify/accuracy';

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

const post = (message: unknown): void => {
  if (window.parent && window.parent !== window) window.parent.postMessage(message, window.location.origin);
};

const arr = (a: Float64Array | null | undefined): number[] | null => (a ? Array.from(a) : null);

/** Only what CAMView draws: S matrix, Z_in per run, solver facts and checks. */
function compact(r: WorkbenchResult) {
  const s = r.s;
  return {
    projectName: r.projectName,
    solver: r.solver,
    solveMs: r.solveMs,
    grid: r.grid,
    portIds: r.portIds,
    z0: r.z0,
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
      post({ type: 'done', id, result: compact(result) });
    })
    .catch((error) => {
      if (current && current.id === id) current = null;
      if (error instanceof SolveCancelled) post({ type: 'cancelled', id });
      else post({ type: 'error', id, message: error instanceof Error ? error.message : String(error) });
    });
});

post({ type: 'ready' });
