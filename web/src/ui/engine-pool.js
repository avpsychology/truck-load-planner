import { solverView } from '../engine/gear.js';
import { WORKERS, conduct, stuck } from '../engine/solver.js';

const HARD_LIMIT_MS = 15000; // only slow devices or thousands of boxes ever reach this; the search budget itself is work-based
let pool = null, seq = 0, run = 0; const waiting = new Map();
function start() {
  pool = Array.from({ length: WORKERS }, () => {
    const w = new Worker(new URL('../engine/worker.js', import.meta.url), { type: 'module' });
    w.onmessage = ({ data: { n, r, e } }) => { const p = waiting.get(n); waiting.delete(n); if (p) e ? p.no(new Error(e)) : p.ok(r); };
    w.onerror = (ev) => { for (const p of waiting.values()) p.no(new Error(ev.message || 'worker failed')); waiting.clear(); };
    return w;
  });
}
const call = (i, method, args) => new Promise((ok, no) => { const n = ++seq; waiting.set(n, { ok, no }); pool[i].postMessage({ n, method, args }); });

start(); // boot the workers while the page is still painting

export class Superseded extends Error {}
async function claim(manifest) { // the pool belongs to the newest question; whatever was running is dropped
  if (waiting.size) { for (const w of pool) w.terminate(); pool = null; const old = [...waiting.values()]; waiting.clear(); for (const p of old) p.no(new Superseded()); }
  if (!pool) start();
  const deadline = Date.now() + HARD_LIMIT_MS; await Promise.all(pool.map((_, i) => call(i, 'init', [manifest, i, deadline])));
}
/** Solves in the visitor's browser. A newer call cancels the previous one. */
export async function solve(manifest, onStage, effortMs) {
  const me = ++run, t0 = performance.now(); await claim(manifest);
  const r = await conduct(solverView(manifest), call, { effortMs, onStage: (...a) => me === run && onStage?.(...a) });
  onStage?.('audit');
  const out = await call(0, 'finish', [manifest, r.best, r.un, performance.now() - t0]);
  if (me !== run) throw new Superseded();
  return { ...out, lowerBound: r.lowerBound, clockHit: r.clockHit, ms: performance.now() - t0 };
}

const PROBE_OPS = 220000 * 700, ROUNDS = 5;
/** Quick question with a yes or "not found": does this load fit into n vehicles? Same search, no balancing. A yes is a real packing; a no is not a proof. */
export async function fits(manifest, n) {
  const me = ++run, near = []; await claim(manifest); let best = null; const all = pool.map((_, i) => i), size = (r) => r.best.tr.length;
  const ask = async (method, args) => { const r = await Promise.all(all.map((i) => call(i, method, args))); if (me !== run) throw new Superseded(); for (const x of r) if (!best || size(x) < size(best)) best = x; return r; };
  const first = await ask('greedy', [PROBE_OPS * .1, PROBE_OPS * .1]); if (first.some((r) => r.un.some((x) => x > 0))) return false;
  // a round without progress is a no
  for (let k = 0; k < ROUNDS && size(best) > n && !(near.length > 1 && (stuck(near) || near.at(-1) > near.at(-2) * .95)); k++) { if (size(best) > n + 1) break; await Promise.all(all.map((i) => call(i, 'adopt', [best.best]))); near.push(Math.min(...(await ask('search', [PROBE_OPS * .18])).map((r) => r.near))); }
  return size(best) <= n;
}
