// In-process stand-in for the Web Worker pool: same conductor, same SearchWorker, no threads.
import { SearchWorker, WORKERS, buildPlan, conduct, handle } from '../src/engine/solver.js';

export async function solveLocal(manifest, effortMs = 3000) {
  const t0 = performance.now(), pool = Array.from({ length: WORKERS }, (_, i) => new SearchWorker(manifest, i, Date.now() + 600000));
  const r = await conduct(manifest, async (i, m, a) => handle(pool[i], m, a), { effortMs });
  return { plan: buildPlan(manifest, r.best, r.un, performance.now() - t0), ...r };
}
