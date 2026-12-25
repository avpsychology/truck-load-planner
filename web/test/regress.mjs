// What the plan must never lose again: speed of a single box, the van, axles on the way, tilting, clearance, own-kind stacking, own empty weight, dense cartons, equal search for every vehicle.
// node web/test/regress.mjs [part|part ...]   No name: every part, four at a time in their own threads; the parts that measure time then run alone.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { evaluate } from '../src/engine/evaluator.js';
import { TIGHT_CM, eyeView, judge, misfit, routeFaults, seat, sharedView, slack, solverView, weigh } from '../src/engine/gear.js';
import { analyse } from '../src/engine/report.js';
import { SearchWorker, U, WORKERS, budgetShare, buildPlan, conduct, handle, loadProblem, stuck, validate } from '../src/engine/solver.js';
import { GOODS } from '../src/input/quick.js';
import { toPlan } from '../src/input/rows.js';
import { setLang } from '../src/ui/i18n.js';
import { highest } from '../src/ui/road.js';
import { buildSheet } from '../src/ui/sheet.js';
import { VEHICLES, effortFor, ownVehicle } from '../src/ui/vehicles.js';
import { solveLocal } from './local.mjs';

const root = new URL('../../', import.meta.url), json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8')), here = fileURLToPath(import.meta.url);
const item = (o = {}) => ({ sku: 'A', name: 'A', length_cm: 100, width_cm: 80, height_cm: 100, weight_kg: 1000, quantity: 1, stop: 1, rotatable_xy: true, fragile: false, max_stack_load_kg: 0, incompatible_group: null, ...o });
const man = (vehicle, items, more = {}) => ({ scenario_id: 't', freight_cost_per_truck_eur: 1, vehicle, stops: [...new Set(items.map((i) => i.stop))].sort(), items, ...more });
const put = (o = {}) => ({ instance_id: 'A#1', sku: 'A', stop: 1, load_step: 1, x: 0, y: 0, z: 0, dx: 100, dy: 80, dz: 100, weight_kg: 1000, ...o }), one = (...p) => ({ scenario_id: 't', trucks: [{ truck_index: 1, placements: p }], unplaced: [] });
const goods = (k, o = {}) => { const g = GOODS[k]; return { name: k, qty: 1, l: g.l, w: g.w, h: g.h, kg: g.kg, stop: 1, turn: true, fragile: false, top: g.top || 0, group: null, ...(g.tilt ? { tilt: true } : {}), ...o }; };
const own = ownVehicle({ l: 600, w: 220, h: 230, kg: 5000 }), FLEET = { ...VEHICLES, own };
/** Solved and judged as the page does it, on one thread. */
async function solve(m, effort) { const v = solverView(m), t0 = performance.now(), { plan, ...r } = await solveLocal(v, effort), ms = performance.now() - t0; seat(plan, m.vehicle); return { plan, ms, r, score: judge(m, plan), route: routeFaults(m, plan) }; }
const checks = (m, ...p) => judge(m, one(...p)).violations.map((x) => x.check), fine = (s, at) => assert.deepEqual(s.score.violations.map((x) => x.check), [], at);
/** What the solver's own check says about hand-placed boxes. */
const solverSays = (m, ...p) => { const q = loadProblem(solverView(m)), g = q.v.gap; return validate(q, p.map((b) => ({ x: b.x * U, y: b.y * U, z: b.z * U, dx: b.dx * U + g, dy: b.dy * U + g, dz: b.dz * U, t: q.t.findIndex((t) => t.sku === b.sku && t.stop === b.stop) }))); };

const PARTS = {
  async single() { // P0: one box, any vehicle, under 100 ms, the same millimetre every time, balanced across the truck
    const loads = [item({ length_cm: 50, width_cm: 50, height_cm: 50, weight_kg: 5 }), item({ length_cm: 200, width_cm: 100, height_cm: 100, weight_kg: 8000, rotatable_xy: false }), item({ length_cm: 300, width_cm: 200, height_cm: 200, weight_kg: 15000 })]; await solve(man(VEHICLES.std, [loads[0]])); // compiled once before the clock starts
    let worst = 0, n = 0; const std = [];
    for (const [k, v] of Object.entries(FLEET)) for (const x of loads) {
      if (misfit(x, v)) { assert.notEqual(k, 'std'); continue; } const m = man(v, [x]), a = await solve(m, effortFor(k)), b = await solve(m, effortFor(k)), ms = Math.min(a.ms, b.ms); fine(a, k); assert.equal(a.plan.trucks.length, 1); assert.deepEqual({ ...a.plan, runtime_ms: 0 }, { ...b.plan, runtime_ms: 0 }, `${k}: the same plan twice`);
      assert.ok(ms < 100, `${k}, ${x.weight_kg} kg: ${ms.toFixed(0)} ms`); const p = a.plan.trucks[0].placements[0]; assert.ok(Math.abs(p.y + p.dy / 2 - v.width_cm / 2) <= 1, `${k}: across the middle`); worst = Math.max(worst, ms); n++; if (k === 'std') std.push(ms.toFixed(1));
    }
    return `${n} single boxes in 9 vehicles, one thread: slowest ${worst.toFixed(0)} ms; standard trailer ${std.join(' / ')} ms for 5, 8,000 and 15,000 kg`;
  },
  async van() { // P0: every household item goes into the van, clear of the wheel arches
    const V = VEHICLES.van, A = V.obstacles_cm; assert.equal(A[1].y0 - A[0].y1, 135, 'arches 135 cm apart'); const seen = [];
    for (const k of Object.keys(GOODS)) { const p = toPlan([goods(k, { qty: k === 'box' ? 10 : 1 })], V, 'v'); assert.equal(p.out.size, 0, `${k}: ${JSON.stringify([...p.out])}`); const s = await solve(p.manifest); fine(s, k); assert.equal(s.plan.trucks.length, 1); const b = s.plan.trucks[0].placements[0]; seen.push(`${k} ${b.dx}x${b.dy}x${b.dz}`); }
    const all = toPlan(['fridge', 'wash', 'sofa', 'bed'].map((k) => goods(k)), V, 'v'), s = await solve(all.manifest); fine(s, 'household'); assert.equal(s.plan.trucks.length, 1);
    // the arch is a real obstacle: for the evaluator, for the solver's own check and for the slide to the front wall
    const box = item({ length_cm: 60, width_cm: 40, height_cm: 25, weight_kg: 10 }), m = man(V, [box]), at = (x, y, z = 0) => put({ x, y, z, dx: 60, dy: 40, dz: 25, weight_kg: 10 });
    assert.deepEqual(checks(m, at(240, 0)), ['obstacle']); assert.equal(solverSays(m, at(240, 0)), 'obstacle'); assert.deepEqual(checks(m, at(240, 21.5)), []); assert.equal(solverSays(m, at(240, 21.5)), ''); assert.deepEqual(checks(m, at(171, 0)), []); assert.deepEqual(checks(m, at(321, 0)), []);
    const slid = seat(one(at(330, 0)), V).trucks[0].placements[0].x; assert.equal(slid, 0); const long = item({ length_cm: 200, width_cm: 40, height_cm: 25, weight_kg: 10 }), l2 = seat(one(put({ x: 32, y: 0, dx: 200, dy: 40, dz: 25, weight_kg: 10 }), put({ x: 332, y: 0, dx: 60, dy: 40, dz: 25, weight_kg: 10, instance_id: 'A#2', load_step: 2 })), V).trucks[0].placements; assert.ok(!l2.some((p) => p.x < 321 && p.x + p.dx > 231), 'the slide stops clear of the arches'); assert.ok(long);
    assert.equal(misfit(item({ length_cm: 300, width_cm: 150, height_cm: 100, weight_kg: 100, rotatable_xy: false }), V)?.code, 'arch'); assert.equal(misfit(item({ length_cm: 300, width_cm: 130, height_cm: 100, weight_kg: 100 }), V), null);
    return `all 8 quick items fit (${seen.join(', ')}); fridge, washer, sofa and mattress together in one van; wheel arches are solid`;
  },
  async height() { // P0: the height on the sheet is the height on the screen
    setLang('tr'); const v = VEHICLES.std, m = man(v, [item({ height_cm: 150, quantity: 2, max_stack_load_kg: 0 })]), s = await solve(m), of = (road) => buildSheet({ manifest: m, plan: s.plan, score: s.score, analysis: analyse(m, s.plan), nameOf: (x) => x, floor: 122, road });
    const told = (html) => /<strong class="hi">([\d,]+) m<\/strong>/.exec(html)?.[1], num = (cm) => (cm / 100).toFixed(2).replace('.', ','), cab = [{ x: -400, top: 337.5 }, { x: -300, top: 390 }];
    for (const [open, over, want] of [[false, 0, 397], [false, 35, 432], [true, 0, 390], [true, 60, 390], [true, 140, 412]]) { const screen = highest({ floor: 122, v, cab, boxes: s.plan.trucks[0].placements, open, over }).top; assert.equal(screen, want, `open ${open}, over ${over}`); const html = of({ open, over, cab }); assert.equal(told(html), num(screen), `sheet, open ${open}, over ${over}`); assert.equal(/açık kasa/.test(html), open); assert.equal(/üstten taşan/.test(html), over > 0); }
    setLang('en'); return 'five settings of open bed and overhang: sheet and screen name the same height to the centimetre';
  },
  async route() { // P0 + P2: axles after every stop
    const m = json('scenarios/dev/dev_03_istanbul_bursa_izmir_parsiyel.json'), s = await solve(m); fine(s, 'dev_03'); assert.equal(s.plan.trucks.length, 1); assert.deepEqual(s.route, [], 'legal at departure and after every stop');
    const legs = [0, 1, 2].map((x) => weigh(s.plan.trucks[0].placements.filter((p) => p.stop > x).map((p) => ({ ...p, kg: p.weight_kg })), m.vehicle).axles); for (const l of legs) for (const a of l) assert.ok(a.kg <= a.max && a.kg >= (a.min ?? 0), `${a.k} ${a.kg}`);
    // a plan that breaks a limit on the way is found out, with stop, axle and kilograms; the six rules alone would call it fine
    const w = json('scenarios/witness/dev/dev_03_istanbul_bursa_izmir_parsiyel.json'), f = routeFaults(m, w); assert.equal(evaluate(m, w).valid, true); assert.deepEqual(f.map((x) => [x.stop, x.k, Math.round(x.over), x.low]), [[1, 'drive', 142, false]]); assert.ok(Math.abs(f[0].kg - f[0].limit - f[0].over) < 1e-6);
    const claimed = structuredClone(w); for (const p of claimed.trucks[0].placements) p.weight_kg = 1; assert.equal(routeFaults(m, claimed).length, 1, 'the weights come from the packing list, not from the plan');
    { const t = { ...VEHICLES.t18, gear: { ...VEHICLES.t18.gear, limits_kg: { ...VEHICLES.t18.gear.limits_kg, front_min: 4690 } } }, q = man(t, [item({ stop: 2 }), item({ sku: 'B', stop: 1 })]); assert.deepEqual(routeFaults(q, one(put({ x: 600, y: 80, stop: 2 }), put({ x: 0, y: 80, sku: 'B', instance_id: 'B#1', load_step: 2 }))).map((x) => [x.stop, x.k, x.low]), [[1, 'front', true]], 'a steer axle that gets too light counts as well'); }
    return `dev_03: drive axle ${legs.map((l) => Math.round(l[1].kg)).join(' / ')} kg of 11,500 at departure, after stop 1, after stop 2; a plan 142 kg over after stop 1 is reported`;
  },
  async 'route streams'() { // P2: not one lucky stream of random numbers. A solver that is blind to the way back gets about every second stream wrong on this load, 1 and 6 among them.
    const m = json('scenarios/dev/dev_03_istanbul_bursa_izmir_parsiyel.json'), worst = []; for (const seed of [1, 6]) { const pool = Array.from({ length: WORKERS }, (_, i) => new SearchWorker(m, i, Date.now() + 6e5, seed)), r = await conduct(m, async (i, f, a) => handle(pool[i], f, a), {}), plan = seat(buildPlan(m, r.best, r.un, 0), m.vehicle); assert.equal(judge(m, plan).valid, true); assert.equal(plan.trucks.length, 1); assert.deepEqual(routeFaults(m, plan), [], `stream ${seed}`); worst.push(Math.max(...[0, 1, 2].map((x) => weigh(plan.trucks[0].placements.filter((p) => p.stop > x).map((p) => ({ ...p, kg: p.weight_kg })), m.vehicle).axles[1].kg))); }
    return `dev_03 on two more random streams: one vehicle, legal on the whole way, drive axle at most ${worst.map(Math.round).join(' and ')} kg`;
  },
  async clearance() { // P2: 34 pallets on paper, 33 with room to load
    const v = VEHICLES.std, pallets = (q) => [item({ length_cm: 120, width_cm: 80, height_cm: 100, weight_kg: 400, quantity: q })], a = await solve(man(v, pallets(34))); fine(a, '34'); assert.equal(a.plan.trucks.length, 1); const g = slack(a.plan.trucks[0].placements, v); assert.ok(g.length < TIGHT_CM, `34 pallets leave ${g.length} cm`);
    const b = await solve(man(v, pallets(33), { clearance_cm: 2 })); fine(b, '33 with 2 cm'); assert.equal(b.plan.trucks.length, 1); const c = await solve(man(v, pallets(34), { clearance_cm: 2 })); fine(c, '34 with 2 cm'); assert.equal(c.plan.trucks.length, 2, 'the 34th pallet needs a second vehicle'); assert.equal(judge(man(v, pallets(34), { clearance_cm: 2 }), a.plan).violations.some((x) => x.check === 'clearance'), true);
    const few = await solve(man(v, pallets(10))); assert.ok(slack(few.plan.trucks[0].placements, v).length > 500, 'no warning where there is room'); const two = man(v, [item({ quantity: 2 })], { clearance_cm: 2 }), B = (x) => put({ x, instance_id: 'A#2', load_step: 2, y: 80 }); assert.deepEqual(checks(two, put({ y: 80 }), B(101)), ['clearance']); assert.equal(solverSays(two, put({ y: 80 }), B(101)), 'overlap'); assert.deepEqual(checks(two, put({ y: 80 }), B(102)), []); assert.equal(solverSays(two, put({ y: 80 }), B(102)), '');
    return `34 euro pallets leave ${g.length} cm and are flagged; with 2 cm clearance 33 fit one trailer, 34 need two`;
  },
  async tilt() { // P2: a mattress stands on its edge if it may
    const V = VEHICLES.van, bed = item({ length_cm: 200, width_cm: 160, height_cm: 30, weight_kg: 45 }), m = man(V, [{ ...bed, tiltable: true }]); assert.equal(misfit(bed, V)?.code, 'doorW', 'flat it does not pass the door'); assert.equal(misfit({ ...bed, tiltable: true }, V), null); const s = await solve(m); fine(s, 'bed'); const p = s.plan.trucks[0].placements[0]; assert.equal(p.dz, 160); assert.equal(Math.min(p.dx, p.dy), 30);
    const flat = man(V, [bed]), turned = put({ dx: p.dx, dy: p.dy, dz: p.dz, y: 60, weight_kg: 45 }); assert.deepEqual(checks(flat, turned), ['dimensions'], 'not allowed, so refused'); assert.equal(solverSays(flat, turned), 'orientation'); assert.deepEqual(checks(m, turned), []); assert.equal(solverSays(m, turned), '');
    const two = man(VEHICLES.std, [item({ tiltable: true, height_cm: 60, max_stack_load_kg: 5000, quantity: 2 })]), low = put({ y: 80, dx: 100, dy: 60, dz: 80 }), up = put({ y: 80, z: 80, dx: 100, dy: 60, dz: 80, instance_id: 'A#2', load_step: 2 }); assert.deepEqual(checks(two, low, up), ['tilted'], 'nothing stands on a box that lies on its side'); assert.equal(solverSays(two, low, up), 'fragile');
    const std = await solve(man(VEHICLES.std, [item({ length_cm: 70, width_cm: 70, height_cm: 185, weight_kg: 80, tiltable: true, quantity: 4 })])); assert.ok(std.plan.trucks[0].placements.every((q) => q.dz === 185), 'upright wherever upright is possible'); const eye = eyeView(m).items[0]; assert.equal(eye.height_cm, 160); assert.equal(eye.tiltable, false);
    // engine.py knows no tilting: the same plan, each tilted box written as a product of its own, must pass there as well
    return { say: 'the 200 x 160 x 30 cm mattress goes into the van on its edge when tilting is allowed and is refused when it is not', python: [{ manifest: { ...sharedView(m), items: [{ ...bed, length_cm: p.dx, width_cm: p.dy, height_cm: p.dz }] }, plan: s.plan }] };
  },
  async 'own kind'() { // P2: "stacks on its own kind" keeps other products off
    const v = VEHICLES.std, A = item({ max_stack_load_kg: 9000, stack_same_sku_only: true, quantity: 2 }), B = item({ sku: 'B', weight_kg: 5 }), m = man(v, [A, B]), on = (sku, id) => put({ y: 80, z: 100, sku, instance_id: id, load_step: 2, weight_kg: sku === 'A' ? 1000 : 5 }), rest = put({ x: 300, y: 80, instance_id: 'A#2', load_step: 3 });
    assert.deepEqual(checks(m, put({ y: 80 }), on('B', 'B#1'), rest), ['own_kind']); assert.equal(solverSays(m, put({ y: 80 }), on('B', 'B#1'), rest), 'own'); const same = man(v, [A]); assert.deepEqual(checks(same, put({ y: 80 }), on('A', 'A#2')), []); assert.equal(solverSays(same, put({ y: 80 }), on('A', 'A#2')), '');
    // and the search never proposes it, though B on A would save floor space
    const tight = man(ownVehicle({ l: 200, w: 160, h: 220, kg: 20000 }), [item({ quantity: 4, weight_kg: 100, max_stack_load_kg: 9000, stack_same_sku_only: true }), item({ sku: 'B', weight_kg: 5, quantity: 4 })]), s = await solve(tight), free = await solve({ ...tight, items: tight.items.map(({ stack_same_sku_only, ...i }) => i) }); fine(s, 'own kind'); assert.deepEqual([free.plan.trucks.length, s.plan.trucks.length], [1, 2], 'B on A would need one vehicle; the rule is worth a second one'); assert.ok(!s.plan.trucks.some((t) => t.placements.some((p) => p.z > 0 && p.sku === 'B' && t.placements.some((q) => q.sku === 'A' && q.z + q.dz === p.z && q.x < p.x + p.dx && p.x < q.x + q.dx && q.y < p.y + p.dy && p.y < q.y + q.dy))));
    return 'another product on top is refused by the evaluator and by the solver, its own kind is not';
  },
  async 'own tare'() { // P2: one heavy piece beside the wall of an own truck
    const heavy = item({ weight_kg: 1000 }), wall = put({ y: 0 }), none = ownVehicle({ l: 600, w: 220, h: 230, kg: 5000, tare: 0 }), typed = ownVehicle({ l: 600, w: 220, h: 230, kg: 5000, tare: 9000 }); assert.deepEqual(checks(man(own, [heavy]), wall), []); assert.equal(solverSays(man(own, [heavy]), wall), ''); assert.deepEqual(checks(man(none, [heavy]), wall), ['lateral'], 'as it was: a truck that weighs nothing'); assert.equal(solverSays(man(none, [heavy]), wall), 'axle');
    const big = item({ weight_kg: 1500 }); assert.deepEqual(checks(man(own, [big]), put({ y: 0, weight_kg: 1500 })), ['lateral']); assert.deepEqual(checks(man(typed, [big]), put({ y: 0, weight_kg: 1500 })), [], 'a typed empty weight counts');
    const s = await solve(man(own, [item({ length_cm: 600, width_cm: 60, weight_kg: 700, rotatable_xy: false }), item({ sku: 'B', length_cm: 600, width_cm: 155, weight_kg: 60, rotatable_xy: false })])); fine(s, 'two long pieces'); assert.equal(s.plan.trucks.length, 1, 'heavy along one wall, light along the other, one vehicle'); return `an own truck of 5 t payload counts with ${own.gear.tare_kg} kg empty: 1,000 kg beside the wall passes, a typed empty weight replaces the default`;
  },
  async budget() { // P2: the same search for every vehicle: the same work per round, the same rule for giving up. The load is scaled to the inside of each vehicle and can never reach the lower bound.
    const ids = Object.keys(VEHICLES).filter((k) => k !== 'van'); assert.equal(new Set(Object.keys(VEHICLES).map((k) => effortFor(k))).size, 1); assert.deepEqual([budgetShare(60), budgetShare(600)], [1, 1]); assert.ok(budgetShare(1) < .01 && budgetShare(20) > .15); const work = {}, rounds = {};
    for (const k of ids) {
      const V = VEHICLES[k], m = man(V, [item({ length_cm: Math.floor(V.length_cm / 10), width_cm: Math.floor(V.width_cm / 4), height_cm: Math.floor(V.height_cm / 3), weight_kg: 20, quantity: 64 })]), v = solverView(m), pool = Array.from({ length: WORKERS }, (_, i) => new SearchWorker(v, i, Date.now() + 6e5)), given = new Set(); let n = 0;
      const r = await conduct(v, async (i, f, a) => { if (f === 'search') { given.add(a[0]); if (!i) n++; } if (f === 'greedy') given.add(a[1]); return handle(pool[i], f, a); }, { effortMs: effortFor(k) }), p = seat(buildPlan(v, r.best, r.un, 0), V); assert.equal(judge(m, p).valid, true, k); assert.equal(p.trucks.length, 2, k); work[k] = [...given].join(); rounds[k] = n; assert.ok(n >= 2, `${k}: searched`);
    }
    for (const k of ids) assert.equal(work[k], work.std, `${k} gets the work per round of the standard trailer`);
    assert.deepEqual([stuck([.3]), stuck([.3, .3]), stuck([.3, .2]), stuck([.05, .05]), stuck([.05, .05, .02, .01, .01]), stuck([.02, .02, .02, .02])], [false, true, false, false, false, true], 'giving up looks at progress, at nothing else'); return `7 vehicles, ${work.std.split(',').map((x) => (x / 1e6).toFixed(0) + 'M').join(' and ')} steps per worker for the first plan and for each round, none cut; hopeless searches end after ${[...new Set(Object.values(rounds))].sort().join(' or ')} rounds`;
  },
  async quality() { // P2: no vehicle does worse than the standard trailer. The same dense puzzle, scaled to the inside of each vehicle; one vehicle is known to be enough, because the rows below fill it.
    const out = []; for (const k of ['std', 'mega', 't18', 't7', 'ft20', 'dc40', 'hc40']) {
      const V = VEHICLES[k], [L, W, H] = [V.length_cm, V.width_cm, V.height_cm], kg = V.payload_max_kg * .5, f = Math.floor, rows = [[f(L / 11), f(W / 3), f(H / 2), 4 * 3 * 2], [f(L / 22), f(W / 4), f(H / 5), 7 * 4 * 5], [f(L / 15), f(W / 2), f(H / 4), 3 * 2 * 4]]; assert.ok(4 * rows[0][0] + 7 * rows[1][0] + 3 * rows[2][0] <= L, 'the rows fit one behind the other');
      const items = rows.map(([l, w, h, q], i) => item({ sku: 'PKL'[i], length_cm: l, width_cm: w, height_cm: h, quantity: q, weight_kg: Math.max(1, f(kg * l * w * h / (L * W * H))), max_stack_load_kg: kg })), n = items.reduce((a, i) => a + i.quantity, 0), fill = items.reduce((a, i) => a + i.quantity * i.length_cm * i.width_cm * i.height_cm, 0) / (L * W * H);
      const s = await solve(man(V, items), effortFor(k)); fine(s, k); assert.equal(s.plan.trucks.length, 1, `${k}: ${n} boxes at ${(fill * 100).toFixed(0)}% of the volume`); out.push(`${k} ${(fill * 100).toFixed(0)}%`);
    }
    return `188 boxes at the same density, one vehicle each, no violation: ${out.join(', ')}`;
  },
  async dense() { // P2: held_06 in the parallel pool the browser uses
    const m = json('scenarios/held_out/held_06_konteyner_40hc_yogun_koli.json'), a = await pooled(m), b = await pooled(m); for (const s of [a, b]) { assert.equal(evaluate(m, s.plan).violation_count, 0); assert.equal(s.plan.trucks.length, 1, 'one container'); } assert.deepEqual(a.plan, b.plan, 'the same plan twice'); const ms = Math.min(a.ms, b.ms); assert.ok(ms < 5000, `${ms.toFixed(0)} ms`);
    return { say: `held_06: 570 cartons at 90.4% of the volume in one container, ${ms.toFixed(0)} ms on four workers`, python: [{ manifest: m, plan: a.plan }] };
  },
};
/** Four real threads in lock step, like the page's Web Workers. */
async function pooled(m) {
  const pool = Array.from({ length: WORKERS }, () => new Worker(here, { workerData: { pool: true } })), wait = new Map(); let seq = 0; for (const w of pool) w.on('message', ({ n, r }) => { wait.get(n)(r); wait.delete(n); });
  const call = (i, f, a) => new Promise((ok) => { const n = ++seq; wait.set(n, ok); pool[i].postMessage({ n, f, a }); }), v = solverView(m); await Promise.all(pool.map((_, i) => call(i, 'init', [v, i, Date.now() + 15000]))); const t0 = performance.now(), r = await conduct(v, call, {}), plan = seat(buildPlan(v, r.best, r.un, 0), m.vehicle), ms = performance.now() - t0; await Promise.all(pool.map((w) => w.terminate())); return { plan, ms };
}
const ALONE = ['single', 'dense']; // these are times

if (!isMainThread) {
  if (workerData.pool) { let w; parentPort.on('message', ({ n, f, a }) => { if (f === 'init') { w = new SearchWorker(...a); parentPort.postMessage({ n, r: {} }); } else parentPort.postMessage({ n, r: handle(w, f, a) }); }); }
  else parentPort.on('message', async (name) => { try { const x = await PARTS[name](); parentPort.postMessage({ name, ...(typeof x === 'string' ? { say: x } : x) }); } catch (e) { parentPort.postMessage({ name, error: e.message.slice(0, 700) }); } });
} else {
  const wanted = process.argv.slice(2), names = wanted.length ? wanted : Object.keys(PARTS); for (const n of names) if (!PARTS[n]) throw new Error('no part ' + n);
  let failed = 0; const python = [], tell = (r) => { if (r.error) { failed++; console.log(`FAIL  ${r.name}: ${r.error}`); } else { console.log(`PASS  ${r.name}: ${r.say}`); python.push(...(r.python || [])); } };
  const run = async (todo, threads) => { await Promise.all(Array.from({ length: Math.min(threads, todo.length) }, async () => { const w = new Worker(here, { workerData: {} }); while (todo.length) { const n = todo.shift(); tell(await new Promise((ok, no) => { w.removeAllListeners(); w.once('message', ok); w.once('error', no); w.postMessage(n); })); } await w.terminate(); })); };
  await run(names.filter((n) => !ALONE.includes(n)), 4); await run(names.filter((n) => ALONE.includes(n)), 1);
  if (python.length) { const ref = await new Promise((ok, no) => { const p = spawn('python3', ['-B', fileURLToPath(new URL('./oracle.py', import.meta.url))]); let out = '', err = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d)); p.on('close', (c) => (c ? no(new Error(err)) : ok(JSON.parse(out)))); p.stdin.end(JSON.stringify({ evaluate: python })); }); const bad = ref.evaluate.filter((r) => r.violation_count !== 0); if (bad.length) { failed++; console.log('FAIL  engine.py: ' + JSON.stringify(bad[0].violations?.[0] || bad[0])); } else console.log(`PASS  engine.py finds nothing wrong with ${python.length} of these plans either`); }
  if (failed) process.exit(1); console.log('GREEN');
}
