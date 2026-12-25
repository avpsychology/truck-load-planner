// One of the four search workers. Worker 0 also numbers, checks and audits the finished plan.
import { baselinePlan } from './baseline.js';
import { analyseAny, eyeView, judge, routeFaults, seat, slack, solverView } from './gear.js';
import { SearchWorker, buildPlan, handle } from './solver.js';

let w = null;
const own = {
  init: (manifest, id, deadline) => { w = new SearchWorker(solverView(manifest), id, deadline); return {}; },
  finish: (manifest, best, un, ms) => {
    const seen = solverView(manifest), plan = seat(buildPlan(seen, best, un, ms), manifest.vehicle), base = baselinePlan(solverView(eyeView(manifest))), bs = judge(eyeView(manifest), base);
    return { plan, score: judge(manifest, plan), route: routeFaults(manifest, plan), slack: plan.trucks.map((t) => slack(t.placements, manifest.vehicle)), analysis: analyseAny(manifest, plan), baseline: { trucks: bs.truck_count, valid: bs.valid } };
  },
};
self.onmessage = ({ data: { n, method, args } }) => {
  try { self.postMessage({ n, r: own[method] ? own[method](...args) : handle(w, method, args) }); } catch (e) { self.postMessage({ n, e: e.message }); }
};
