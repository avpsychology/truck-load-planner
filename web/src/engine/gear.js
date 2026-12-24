// Running gear: which axle equation, if any, belongs to a vehicle. The six-rule evaluator and the solver stay as ported.
//   artic    tractor + semi-trailer, 5 axles. Contract vehicle: rule 4 is evaluator.js, untouched.
//   rigid2   one chassis on two axles. Its own moment equation, below.
//   unknown  no axle geometry given. No axle figure is produced anywhere; every other rule and the payload limit still apply.
import { InputError, R4, axleLoads, evaluate, fsum, round6 } from './evaluator.js';
import { analyse } from './report.js';

const FREE = 1e12, TOL_KG = 1e-6;
export function kindOf(v) {
  const k = v.gear === undefined ? 'artic' : v.gear?.kind;
  if (!['artic', 'rigid2', 'unknown'].includes(k)) throw new InputError(`vehicle.gear.kind "${k}"`);
  return k;
}
function rigidGear(v) {
  const g = v.gear, l = g.limits_kg || {};
  for (const x of [g.front_axle_x_cm, g.rear_axle_x_cm, g.front_empty_kg, g.rear_empty_kg, l.front_min, l.front_max, l.rear_max]) if (!Number.isFinite(x)) throw new InputError('vehicle.gear: rigid2 needs both axle positions, both empty loads and three limits');
  if (g.rear_axle_x_cm <= g.front_axle_x_cm) throw new InputError('vehicle.gear: rear axle must sit behind the front axle');
  return g;
}

/** Two-axle rigid chassis: a beam on two supports. Moments about the FRONT axle give the rear reaction, the vertical balance gives the front.
 *  There is no kingpin and no split between tractor axles; cargo behind the rear axle lifts the front one. */
export function rigidAxles(boxes, v) {
  const g = rigidGear(v), wheelbase = g.rear_axle_x_cm - g.front_axle_x_cm, cargo = fsum(boxes.map((b) => b.kg));
  const moment = fsum(boxes.map((b) => b.kg * (b.x + b.dx / 2 - g.front_axle_x_cm))), onRear = moment / wheelbase;
  return { front: g.front_empty_kg + (cargo - onRear), rear: g.rear_empty_kg + onRear };
}

/** Vehicle as the shared rules see it: real inside, payload and lateral limit; axle limits out of reach, because rule 4 is judged here. */
const shell = (v) => ({
  name: v.name, length_cm: v.length_cm, width_cm: v.width_cm, height_cm: v.height_cm, payload_max_kg: v.payload_max_kg, max_lateral_cg_offset_cm: v.max_lateral_cg_offset_cm,
  tare_kg: kindOf(v) === 'rigid2' ? v.gear.front_empty_kg + v.gear.rear_empty_kg : 0, tare_cg_x_cm: 0, kingpin_x_cm: 0, rear_bogie_x_cm: 1, tractor_front_empty_kg: 0, tractor_drive_empty_kg: 0, kingpin_to_front_ratio: 0,
  limits_kg: { front_min: -FREE, front_max: FREE, drive_max: FREE, bogie_max: FREE },
});
/** The manifest that the original five rules, payload and lateral balance are checked against; for `artic` that is the manifest itself. */
export const sharedView = (m) => (kindOf(m.vehicle) === 'artic' ? m : { ...m, vehicle: shell(m.vehicle) });

/** Same vehicle in the solver's terms: one beam on two supports. For a rigid truck the supports ARE the axles, so the split ratio is 1 and nothing reaches a drive axle.
 *  Without geometry the scale is switched off and the only pull left is towards the front wall. */
export function solverView(m) {
  const v = m.vehicle, k = kindOf(v); if (k === 'artic') return m;
  if (k === 'unknown') return { ...m, vehicle: { ...shell(v), rear_bogie_x_cm: v.length_cm, kingpin_to_front_ratio: 1, limits_kg: { front_min: -FREE, front_max: FREE, drive_max: FREE, bogie_max: 1e6 } } };
  const g = rigidGear(v), tare = g.front_empty_kg + g.rear_empty_kg;
  return { ...m, vehicle: { ...shell(v), tare_kg: tare, tare_cg_x_cm: (g.front_empty_kg * g.front_axle_x_cm + g.rear_empty_kg * g.rear_axle_x_cm) / tare, kingpin_x_cm: g.front_axle_x_cm, rear_bogie_x_cm: g.rear_axle_x_cm,
    kingpin_to_front_ratio: 1, limits_kg: { front_min: g.limits_kg.front_min, front_max: g.limits_kg.front_max, drive_max: FREE, bogie_max: g.limits_kg.rear_max } } };
}

/** Everything a scale can honestly say about these boxes: payload, balance, and one entry per axle whose position is known. */
export function weigh(boxes, v) {
  const k = kindOf(v), a = axleLoads(boxes, k === 'artic' ? v : shell(v)), out = { payload: a.payload, lateral: a.lateral, lateral_signed: a.lateral_signed, cg: a.cargo_cg, axles: [] };
  if (k === 'artic') { const l = v.limits_kg; out.axles = [{ k: 'front', kg: a.front, min: l.front_min, max: l.front_max }, { k: 'drive', kg: a.drive, max: l.drive_max }, { k: 'bogie', kg: a.bogie, max: l.bogie_max }]; }
  if (k === 'rigid2') { const r = rigidAxles(boxes, v), l = v.gear.limits_kg; out.axles = [{ k: 'front', kg: r.front, min: l.front_min, max: l.front_max }, { k: 'rear', kg: r.rear, max: l.rear_max }]; }
  return out;
}
/** The same after the first n loading steps of a plan. */
export const weighAt = (placements, n, v) => weigh(placements.slice(0, n).map((p) => ({ kg: p.weight_kg, x: p.x, y: p.y, z: p.z, dx: p.dx, dy: p.dy, dz: p.dz })), v);

/** Slides each finished load towards the front wall, where it can be blocked against something, as far as its axles allow: none past 90% of its limit
 *  (or past the share the solver had already accepted), none below its minimum. A pure translation, so support, crush, stop order and spacing cannot change. */
export function seat(plan, v) {
  for (const { placements: P } of plan.trucks) {
    const gap = Math.floor(Math.min(...P.map((p) => p.x))); if (!(gap > 0)) continue;
    const at = (s) => weigh(P.map((p) => ({ kg: p.weight_kg, x: p.x - s, y: p.y, z: p.z, dx: p.dx, dy: p.dy, dz: p.dz })), v).axles, cap = Math.max(.9, ...at(0).map((a) => a.kg / a.max));
    for (let s = gap; s > 0; s--) if (at(s).every((a) => a.kg / a.max <= cap && a.kg >= (a.min ?? -Infinity))) { for (const p of P) p.x = Math.round((p.x - s) * 1000) / 1000; break; }
  }
  return plan;
}

/** Evaluator verdict for any vehicle. `axles_checked` is false when the geometry is unknown, and then no axle key exists in the result. */
export function judge(manifest, plan) {
  const v = manifest.vehicle, kind = kindOf(v), s = evaluate(sharedView(manifest), plan);
  if (kind === 'artic') return { ...s, axles_checked: true };
  const kg = new Map(manifest.items.map((i) => [i.sku + '\n' + i.stop, i.weight_kg])), byIndex = new Map(plan.trucks.map((t) => [t.truck_index, t.placements])), extra = [];
  const trucks = s.trucks.map(({ kingpin_kg, front_kg, drive_kg, bogie_kg, ...row }) => {
    if (kind === 'unknown') return row;
    const boxes = byIndex.get(row.truck_index).map((p) => ({ ...p, kg: kg.get(p.sku + '\n' + p.stop) ?? p.weight_kg })), a = weigh(boxes, v); // weights come from the manifest, not from what the plan claims
    for (const { k, kg: x, min = -Infinity, max } of a.axles) for (const [check, lim, bad] of [[k + '_min', min, x < min - TOL_KG], [k + '_max', max, x > max + TOL_KG]])
      if (bad) extra.push({ rule: R4, check, truck_index: row.truck_index, instance_id: null, other_instance_id: null, coordinate: a.cg, actual: round6(x), limit: lim, deviation: round6(Math.abs(x - lim)), unit: 'kg', message: check === 'front_min' ? 'On dingil alt sinirin altinda' : k === 'front' ? 'On dingil asiri yuklu' : 'Arka dingil asiri yuklu' });
    return { ...row, front_kg: round6(a.axles[0].kg), rear_kg: round6(a.axles[1].kg) };
  });
  const violations = [...s.violations, ...extra].sort((a, b) => (a.rule < b.rule ? -1 : a.rule > b.rule ? 1 : 0)), valid = !violations.length;
  return { ...s, trucks, violations, valid, violation_count: violations.length, total_score: valid ? s.total_score : 0, axles_checked: kind !== 'unknown' };
}

/** Margins and box facts for display. The busiest axle comes from the vehicle's own equation; without one, the payload stands in. */
export function analyseAny(manifest, plan) {
  const v = manifest.vehicle, r = analyse(sharedView(manifest), plan); if (kindOf(v) === 'artic') return r;
  let top = { k: 'payload', r: 0 };
  for (const t of plan.trucks) { const a = weighAt(t.placements, t.placements.length, v); for (const x of a.axles.length ? a.axles : [{ k: 'payload', kg: a.payload, max: v.payload_max_kg }]) if (x.kg / x.max > top.r) top = { k: x.k, r: x.kg / x.max }; }
  r.margins.tightest = top; return r;
}

/** Why no box of this line can ever enter this vehicle, measured against the vehicle's own inside, door and payload. null = it can. */
export function misfit(it, v) {
  const { length_cm: l, width_cm: w, height_cm: h } = it, turn = it.rotatable_xy, D = v.door_cm;
  if (h > v.height_cm) return { code: 'height', a: h, b: v.height_cm };
  if (!((l <= v.length_cm && w <= v.width_cm) || (turn && w <= v.length_cm && l <= v.width_cm))) return { code: 'floor', l, w, L: v.length_cm, W: v.width_cm };
  if (D && h > D.h) return { code: 'doorH', a: h, b: D.h };
  if (D && (turn ? Math.min(l, w) : w) > D.w) return { code: 'doorW', a: turn ? Math.min(l, w) : w, b: D.w };
  if (it.weight_kg > v.payload_max_kg) return { code: 'payload', a: it.weight_kg, b: v.payload_max_kg };
  return null;
}
