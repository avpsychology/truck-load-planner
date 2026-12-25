// Running gear, vehicle limits and the final slide to the front wall. Hand-worked numbers first, then the solver's view against the evaluator's. No Python, no browser: node web/test/gear.mjs
import assert from 'node:assert/strict';
import { csvToManifest } from '../src/engine/csv.js';
import { evaluate } from '../src/engine/evaluator.js';
import { analyseAny, judge, kindOf, misfit, rigidAxles, seat, solverView, weigh, weighAt } from '../src/engine/gear.js';
import { Rng, U, loadProblem, validate } from '../src/engine/solver.js';
import { OWN_RANGE, VEHICLES, ownVehicle, usualTare } from '../src/ui/vehicles.js';

const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-6, `${m}: ${a} instead of ${b}`), pass = (s) => console.log('PASS  ' + s);
// A made-up truck with round figures: front axle 100 cm ahead of the front wall, wheelbase 500 cm.
const T = { name: 't', length_cm: 700, width_cm: 240, height_cm: 240, payload_max_kg: 9000, max_lateral_cg_offset_cm: 10, gear: { kind: 'rigid2', front_axle_x_cm: -100, rear_axle_x_cm: 400, front_empty_kg: 4000, rear_empty_kg: 3000, limits_kg: { front_min: 3000, front_max: 7000, rear_max: 10000 } } };
const box = (kg, x, dx, y = 80, dy = 80) => ({ kg, x, y, z: 0, dx, dy, dz: 100 });
const item = (o = {}) => ({ sku: 'A', name: 'A', length_cm: 100, width_cm: 80, height_cm: 100, weight_kg: 1000, quantity: 1, stop: 1, rotatable_xy: true, fragile: false, max_stack_load_kg: 0, incompatible_group: null, ...o });
const put = (x, y = 80, o = {}) => ({ instance_id: 'A#1', sku: 'A', stop: 1, load_step: 1, x, y, z: 0, dx: 100, dy: 80, dz: 100, weight_kg: 1000, ...o });
const man = (vehicle, items) => ({ scenario_id: 't', freight_cost_per_truck_eur: 1, vehicle, stops: [1], items }), one = (...p) => ({ scenario_id: 't', trucks: [{ truck_index: 1, placements: p }], unplaced: [] });

// ---- the moment equation, step by step
{ // 1000 kg centred 150 cm behind the front wall = 250 cm behind the front axle: exactly mid-wheelbase, so half and half
  const a = rigidAxles([box(1000, 100, 100)], T); near(a.front, 4500, 'mid-wheelbase, front'); near(a.rear, 3500, 'mid-wheelbase, rear');
  // centred over the rear axle (x = 400): all of it on the rear
  const b = rigidAxles([box(1000, 350, 100)], T); near(b.front, 4000, 'over the rear axle, front'); near(b.rear, 4000, 'over the rear axle, rear');
  // centred 200 cm behind the rear axle: 1000 * 700 / 500 = 1400 on the rear, the front is lifted by 400
  const c = rigidAxles([box(1000, 550, 100)], T); near(c.front, 3600, 'overhang lifts the front'); near(c.rear, 4400, 'overhang, rear');
  // two boxes add up; total = empty + cargo
  const d = rigidAxles([box(1000, 100, 100), box(600, 0, 120)], T); near(d.rear, 3500 + 600 * 160 / 500, 'superposition, rear'); near(d.front + d.rear, 7000 + 1600, 'vertical balance');
  const e = rigidAxles([], T); near(e.front, 4000, 'empty front'); near(e.rear, 3000, 'empty rear'); pass('2-axle statics: 5 hand-worked cases');
}
{ // the published profiles: evenly loaded to the payload they stay legal, and payload + empty = gross weight
  for (const [k, gvw] of [['van', 3500], ['t7', 7500], ['t18', 18000]]) { const v = VEHICLES[k], g = v.gear, a = rigidAxles([box(v.payload_max_kg, 0, v.length_cm)], v); near(v.payload_max_kg + g.front_empty_kg + g.rear_empty_kg, gvw, k + ' gross'); assert.ok(a.front <= g.limits_kg.front_max && a.front >= g.limits_kg.front_min && a.rear <= g.limits_kg.rear_max, `${k}: ${JSON.stringify(a)}`); }
  pass('van, 7.5 t, 18 t: a full, even load is legal and the weights add up to the gross weight');
}
{ // the articulated vehicle must NOT go through the rigid equation, nor the other way round
  assert.equal(kindOf(VEHICLES.std), 'artic'); const m = man(VEHICLES.std, [item()]), p = one(put(300)); assert.deepEqual({ ...judge(m, p), axles_checked: undefined }, { ...evaluate(m, p), axles_checked: undefined });
  assert.deepEqual(weigh([], VEHICLES.std).axles.map((a) => a.k), ['front', 'drive', 'bogie']); assert.deepEqual(weigh([], T).axles.map((a) => a.k), ['front', 'rear']); assert.equal(solverView(m), m);
  for (const bad of [{ kind: 'rigid3' }, {}, null]) assert.throws(() => kindOf({ gear: bad }), /gear/); assert.throws(() => rigidAxles([], { ...T, gear: { ...T.gear, rear_axle_x_cm: -200 } }), /rear axle/); assert.throws(() => rigidAxles([], { ...T, gear: { ...T.gear, front_empty_kg: undefined } }), /needs/);
  pass('each equation stays with its own vehicle; incomplete geometry is refused');
}
// ---- limits, each one alone
const checks = (v, items, ...p) => judge(man(v, items), one(...p)).violations.map((x) => x.check), L = (o) => ({ ...T, gear: { ...T.gear, limits_kg: { ...T.gear.limits_kg, ...o } } });
assert.deepEqual(checks(T, [item()], put(100)), []); assert.deepEqual(checks(L({ front_max: 4499 }), [item()], put(100)), ['front_max']); assert.deepEqual(checks(L({ front_max: 4500 }), [item()], put(100)), []);
assert.deepEqual(checks(L({ rear_max: 3499 }), [item()], put(100)), ['rear_max']); assert.deepEqual(checks(L({ rear_max: 3500 }), [item()], put(100)), []); assert.deepEqual(checks(L({ front_min: 3601 }), [item()], put(550)), ['front_min']); assert.deepEqual(checks(L({ front_min: 3600 }), [item()], put(550)), []);
{ const s = judge(man(L({ rear_max: 3499 }), [item()]), one(put(100))); assert.equal(s.valid, false); assert.equal(s.total_score, 0); assert.equal(s.violations[0].actual, 3500); assert.deepEqual([s.trucks[0].front_kg, s.trucks[0].rear_kg, 'bogie_kg' in s.trucks[0]], [4500, 3500, false]); }
assert.ok(checks(L({ rear_max: 3499 }), [item()], put(100, 80, { weight_kg: 1 })).includes('rear_max'), 'the manifest weight counts, not the one the plan claims');
assert.deepEqual(checks({ ...T, payload_max_kg: 999 }, [item()], put(100)), ['payload']);
// lateral: 1000 kg, 80 cm off centre. With 7000 kg of truck underneath 80 * 1000 / 8000 = 10.0 cm; an own size takes the usual empty weight for its payload.
assert.deepEqual(checks(T, [item()], put(100, 160)), []); near(weighAt([put(100, 160)], 1, T).lateral, 10, 'lateral with empty weight'); assert.deepEqual(checks({ ...T, max_lateral_cg_offset_cm: 9.9 }, [item()], put(100, 160)), ['lateral']); pass('front min, front max, rear max, payload and lateral fire at their exact limit');

// ---- no geometry, no axle figure
const own = ownVehicle({ l: 700, w: 240, h: 240, kg: 9000 });
{ const s = judge(man(own, [item()]), one(put(100))); assert.equal(s.valid, true); assert.equal(s.axles_checked, false); assert.ok(!/front|rear|drive|bogie|kingpin/.test(JSON.stringify(s)), 'an axle figure leaked: ' + JSON.stringify(s)); assert.deepEqual(weigh([box(1000, 0, 100)], own).axles, []);
  // the truck under an own load space weighs something: 1000 kg beside the wall is fine, 3000 kg is not; only a typed 0 brings the cargo-alone reading back
  assert.equal(usualTare(1200), 2300); assert.ok(usualTare(9000) > usualTare(5000) && usualTare(5000) > 0); assert.equal(ownVehicle({ l: 700, w: 240, h: 240, kg: 9000, tare: 3000 }).gear.tare_kg, 3000); for (const x of [-1, 40001, NaN, '5']) assert.equal(ownVehicle({ l: 700, w: 240, h: 240, kg: 9000, tare: x }), null, 'tare ' + x);
  near(weigh([box(1000, 100, 100), box(500, 400, 100)], own).cg.x, 250, 'centre of gravity'); assert.equal(analyseAny(man(own, [item()]), one(put(100))).margins.tightest.k, 'payload'); assert.deepEqual(checks(own, [item()], put(100, 160)), []); assert.deepEqual(checks(own, [item({ weight_kg: 3000 })], put(100, 160, { weight_kg: 3000 })), ['lateral']); assert.deepEqual(checks(ownVehicle({ l: 700, w: 240, h: 240, kg: 9000, tare: 0 }), [item()], put(100, 160)), ['lateral']);
  // the other five rules and the payload still bite
  assert.deepEqual(checks(own, [item()], put(650)), ['bounds']); assert.deepEqual(checks(own, [item({ quantity: 2 })], put(100), put(150, 80, { instance_id: 'A#2', load_step: 2 })), ['overlap']); assert.deepEqual(checks(own, [item({ quantity: 2 })], put(100)), ['quantity']);
  assert.ok(checks(own, [item({ quantity: 2, max_stack_load_kg: 5000 })], put(100), put(160, 80, { instance_id: 'A#2', load_step: 2, z: 100 })).includes('support')); assert.deepEqual(checks(own, [item({ quantity: 2, max_stack_load_kg: 999 })], put(100), put(100, 80, { instance_id: 'A#2', load_step: 2, z: 100 })), ['overload']);
  const two = [item(), item({ sku: 'B', stop: 2 })], B = put(300, 80, { instance_id: 'B#1', sku: 'B', stop: 2, load_step: 2 }); assert.deepEqual(checks(own, two, put(100), B), ['corridor']); assert.deepEqual(checks(own, [item({ incompatible_group: 'x' }), item({ sku: 'B', incompatible_group: 'y' })], put(100), { ...B, stop: 1 }), ['groups']); assert.deepEqual(checks({ ...own, payload_max_kg: 900 }, [item()], put(100)), ['payload']);
  pass('own size: no axle figure anywhere; bounds, overlap, completeness, support, crush, stops, groups, payload, balance still enforced'); }
for (const k in OWN_RANGE) for (const x of [OWN_RANGE[k][0] - 1, OWN_RANGE[k][1] + 1, NaN, null, '600']) assert.equal(ownVehicle({ l: 600, w: 220, h: 230, kg: 5000, [k]: x }), null, `${k}=${x}`);

// ---- every load against the inside of the vehicle in use
{ const tall = item({ height_cm: 285 }), f = (it, k) => misfit(it, VEHICLES[k])?.code ?? null; assert.equal(f(tall, 'std'), 'height'); assert.equal(f(tall, 'mega'), null, '285 cm belongs in a Mega'); assert.equal(misfit(tall, ownVehicle({ l: 600, w: 220, h: 290, kg: 5000 })), null); assert.equal(f(item({ height_cm: 300 }), 'mega'), null); assert.equal(f(item({ height_cm: 300.1 }), 'mega'), 'height');
  assert.equal(f(item({ height_cm: 265 }), 'hc40'), 'doorH'); assert.equal(f(item({ height_cm: 258 }), 'hc40'), null); assert.equal(f(item({ length_cm: 160, width_cm: 160 }), 'van'), 'doorW'); assert.equal(f(item({ length_cm: 240, width_cm: 100, rotatable_xy: false }), 'van'), null); assert.equal(f(item({ length_cm: 100, width_cm: 240, rotatable_xy: false }), 'van'), 'floor'); assert.equal(f(item({ weight_kg: 1201 }), 'van'), 'payload'); assert.equal(f(item({ weight_kg: 1200 }), 'van'), null);
  const csv = 'SKU;Boy;En;Yükseklik;Ağırlık;Adet\nT1;120;80;285;300;2\nT2;120;80;100;300;2', n = (v) => { const c = csvToManifest(csv, 'x', 4200, v); return [c.manifest.items.length, c.errors.length]; };
  assert.deepEqual(n(undefined), [1, 1], 'the contract default stays'); assert.deepEqual(n(VEHICLES.mega), [2, 0], 'CSV against the Mega'); assert.deepEqual(n(null), [2, 0], 'CSV without a vehicle'); pass('height, floor, door and payload follow the chosen vehicle; 285 cm passes in a Mega, in the list and in a CSV'); }

// ---- the slide to the front wall
{ const load = (x) => one(put(x), put(x + 100, 80, { instance_id: 'A#2', load_step: 2 })), x0 = (v, x) => seat(load(x), v).trucks[0].placements.map((p) => p.x); assert.deepEqual(x0(VEHICLES.std, 545), [0, 100]); assert.deepEqual(x0(own, 33), [0, 100]);
  const tight = L({ front_max: 5000 }), s = seat(load(300), tight), a = weigh(s.trucks[0].placements.map((p) => ({ ...p, kg: 1000 })), tight).axles[0]; assert.ok(s.trucks[0].placements[0].x > 0 && a.kg <= 4500 + 1e-6 && a.kg > 4495, `stops where the front axle reaches 90%: ${a.kg}`); pass('loads slide to the front wall only as far as the axles allow'); }

// ---- the solver's beam and the evaluator's equation must agree on every plan, legal or not
{ const r = new Rng(77); let bad = 0, n = 0; for (const [name, v] of [['t', T], ['van', VEHICLES.van], ['t7', VEHICLES.t7], ['t18', VEHICLES.t18], ['own', own]]) for (let k = 0; k < 400; k++) {
    const items = [], pl = []; let x = Math.floor(r.range(0, v.length_cm * .5)); for (let i = 0; i < 6; i++) { const dx = 40 + r.below(80), dy = 60 + r.below(60); if (x + dx > v.length_cm) break; const kg = Math.round(r.range(20, v.payload_max_kg / 2.5)), y = Math.floor(r.range(0, v.width_cm - dy)), sku = 'S' + i; items.push(item({ sku, length_cm: dx, width_cm: dy, weight_kg: kg, rotatable_xy: false })); pl.push(put(x, y, { instance_id: sku + '#1', sku, load_step: i + 1, dx, dy, weight_kg: kg })); x += dx + r.below(20); }
    if (!pl.length) continue; const m = man(v, items), p = loadProblem(solverView(m)), said = validate(p, pl.map((q, i) => ({ x: q.x * U, y: q.y * U, z: 0, dx: q.dx * U, dy: q.dy * U, dz: 100 * U, t: i }))), s = judge(m, one(...pl)); n++; if (!s.valid) bad++;
    assert.equal(said === '', s.valid, `${name} #${k}: solver "${said}", evaluator ${JSON.stringify(s.violations.map((q) => q.check))}`); }
  assert.ok(bad > 300 && n - bad > 300, `${bad} of ${n} broken`); pass(`solver and evaluator agree on ${n} random plans (${bad} illegal)`); }
console.log('GREEN');
