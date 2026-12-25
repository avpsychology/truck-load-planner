// Vehicle profiles offered in the interface. Inside sizes in cm, x measured from the front wall of the load space.
// Typical figures of their class, not of one plate: registration papers beat every number here.
import { DEFAULT_VEHICLE } from '../engine/csv.js';

/** The contract allows 12 cm of lateral offset on a 245 cm deck; narrower load spaces get the same share of their width. */
export const lateralFor = (w) => Math.min(12, Math.round(w * 120 / 245) / 10);
const HC40 = { ...DEFAULT_VEHICLE, name: '40ft HC + chassis', length_cm: 1203, width_cm: 235, height_cm: 269, door_cm: { w: 234, h: 258 }, tare_kg: 9200, tare_cg_x_cm: 640, kingpin_x_cm: 90, rear_bogie_x_cm: 940 };
const rigid = (name, [length_cm, width_cm, height_cm], gvw, [front_axle_x_cm, rear_axle_x_cm], [front_empty_kg, rear_empty_kg], [front_min, front_max, rear_max], more = {}) => ({
  name, length_cm, width_cm, height_cm, payload_max_kg: gvw - front_empty_kg - rear_empty_kg, max_lateral_cg_offset_cm: lateralFor(width_cm), ...more,
  gear: { kind: 'rigid2', front_axle_x_cm, rear_axle_x_cm, front_empty_kg, rear_empty_kg, limits_kg: { front_min, front_max, rear_max } },
});

export const VEHICLES = {
  // Long, high-roof 3.5 t panel van: wheelbase 432 cm, 2,300 kg empty with driver, rear doors 155 x 184 cm. Wheel arches 135 cm apart, 90 cm long over the rear axle, 30 cm high.
  van: rigid('3.5 t van', [430, 178, 190], 3500, [-156, 276], [1270, 1030], [700, 1860, 2250], { door_cm: { w: 155, h: 184 }, obstacles_cm: [{ x0: 231, x1: 321, y0: 0, y1: 21.5, h: 30 }, { x0: 231, x1: 321, y0: 156.5, y1: 178, h: 30 }] }),
  t7: rigid('7.5 t box truck', [610, 248, 240], 7500, [-60, 362], [2600, 2100], [1500, 3400, 5600]), // wheelbase 422 cm
  t18: rigid('18 t box truck', [730, 248, 250], 18000, [-75, 515], [4700, 3500], [3500, 7500, 11500]), // wheelbase 590 cm
  std: DEFAULT_VEHICLE, // CONTRACT.md section 2
  mega: { ...DEFAULT_VEHICLE, name: '13.60 m Mega', height_cm: 300 }, // same running gear, 300 cm inside height
  // A 20 ft box on the 40 ft chassis, its front wall 400 cm behind the 40 ft position: hence the kingpin ahead of the box (x < 0).
  // Tare: 9200 kg less 1600 kg for the smaller container.
  ft20: { ...HC40, name: '20ft + 40ft chassis', length_cm: 589, height_cm: 239, door_cm: { w: 234, h: 228 }, tare_kg: 7600, tare_cg_x_cm: 284, kingpin_x_cm: 90 - 400, rear_bogie_x_cm: 940 - 400 },
  dc40: { ...HC40, name: '40ft + chassis', height_cm: 239, door_cm: { w: 234, h: 228 }, tare_kg: 9000 }, // 200 kg lighter than the high cube
  hc40: HC40, // as in scenarios/dev/dev_06
};
export const GROUPS = [['gVan', ['van']], ['gTruck', ['t7', 't18']], ['gTrailer', ['std', 'mega']], ['gBox', ['ft20', 'dc40', 'hc40']]];

/** Limits of the custom load space, in cm and kg. */
export const OWN_RANGE = { l: [50, 2000], w: [50, 400], h: [50, 400], kg: [50, 60000] };
/** Empty weight of the custom vehicle, kg: what the visitor typed, else that of the usual vehicle for this payload, read off a line through the classes above. Without it a
 *  single heavy piece beside the wall would count as if the truck under it weighed nothing. */
export const TARE_RANGE = [0, 40000], usualTare = (kg) => { const P = [[0, 0], [1200, 2300], [2800, 4700], [9800, 8200], [60000, 8200]], i = P.findIndex(([x]) => kg <= x), [a, b] = [P[Math.max(0, i - 1)], P[Math.max(1, i)]]; return Math.round(a[1] + (b[1] - a[1]) * (kg - a[0]) / (b[0] - a[0])); };
const tareOk = (x) => x === undefined || x === null || (typeof x === 'number' && x >= TARE_RANGE[0] && x <= TARE_RANGE[1]);
/** A load space known only by its inside and its payload. No axle geometry, so none is assumed. */
export function ownVehicle({ l, w, h, kg, tare }) {
  const o = { l, w, h, kg }; for (const k in OWN_RANGE) if (typeof o[k] !== 'number' || !(o[k] >= OWN_RANGE[k][0] && o[k] <= OWN_RANGE[k][1])) return null; if (!tareOk(tare)) return null;
  return { name: 'own', length_cm: l, width_cm: w, height_cm: h, payload_max_kg: kg, max_lateral_cg_offset_cm: lateralFor(w), gear: { kind: 'unknown', tare_kg: tare ?? usualTare(kg) } };
}

/** Search budget handed to the engine: the same for every vehicle. The engine itself scales it by the number of boxes, see conduct(). */
export const effortFor = () => 3000;
