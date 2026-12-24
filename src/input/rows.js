// The editable list: rows as the user sees them, and the manifest the engine gets for the vehicle in use.
//   row = { name, sku?, qty, l, w, h, kg, stop, turn, fragile, top, group }; a missing figure is null. top: kg allowed on one box, or 'self' = its own kind up to 3 m.
import { misfit } from '../engine/gear.js';
import { upper } from './quick.js';

export const MAX_ROWS = 400, STACK_TO_CM = 300;
export const LIMITS = { qty: [1, 20000], l: [.1, 5000], w: [.1, 5000], h: [.1, 5000], kg: [.001, 100000], stop: [1, 99], top: [0, 1e6] };
export const inRange = (k, x) => typeof x === 'number' && x >= LIMITS[k][0] && x <= LIMITS[k][1] && (!['qty', 'stop'].includes(k) || Number.isInteger(x));
export const missing = (r) => ['qty', 'l', 'w', 'h', 'kg'].filter((k) => !inRange(k, r[k]));
/** kg that may rest on one box of this row */
export const topKg = (r) => (r.fragile ? 0 : r.top === 'self' ? Math.round(Math.max(0, Math.floor(STACK_TO_CM / r.h) - 1) * r.kg * 1e4) / 1e4 : r.top || 0);

const code = (name, all) => { const u = upper(name, all).replace(/[#\s]+/g, ' ').trim(); if (u.length <= 16) return u; const cut = u.slice(0, 17).replace(/\s+\S*$/, ''); return cut.length > 16 ? cut.slice(0, 16) : cut; };
/** A distinct code per row, printed on the boxes: the given one, else the name, else a letter. */
export function codes(rows) {
  const used = new Set(), all = rows.map((r) => r.name).join(' '), letter = (i) => (i < 26 ? '' : String.fromCharCode(64 + Math.floor(i / 26))) + String.fromCharCode(65 + i % 26);
  return rows.map((r, i) => { const base = r.sku || (r.name && code(r.name, all)) || letter(i); let c = base; for (let k = 2; used.has(c); k++) c = `${base}-${k}`; used.add(c); return c; });
}
const item = (r, sku) => ({ sku, name: r.name || sku, length_cm: r.l, width_cm: r.w, height_cm: r.h, weight_kg: r.kg, quantity: r.qty, stop: r.stop, rotatable_xy: r.turn, fragile: r.fragile, max_stack_load_kg: topKg(r), incompatible_group: r.group || null });

/** -> { manifest | null, skus, out: Map(row index -> { code: 'missing' | misfit code, ... }) }. Rows in `out` are not in the plan, and the page says so. */
export function toPlan(rows, vehicle, id) {
  const skus = codes(rows), items = [], out = new Map();
  rows.forEach((r, i) => { const m = missing(r); if (m.length) { out.set(i, { code: 'missing', keys: m }); return; } const it = item(r, skus[i]), why = misfit(it, vehicle); if (why) out.set(i, why); else items.push(it); });
  return { skus, out, manifest: items.length ? { scenario_id: id, freight_cost_per_truck_eur: 4200, vehicle, stops: [...new Set(items.map((i) => i.stop))].sort((a, b) => a - b), items } : null };
}
export const fromItems = (items) => items.map((i) => ({ name: i.name === i.sku ? '' : i.name, sku: i.sku, qty: i.quantity, l: i.length_cm, w: i.width_cm, h: i.height_cm, kg: i.weight_kg, stop: i.stop, turn: i.rotatable_xy, fragile: i.fragile, top: i.max_stack_load_kg, group: i.incompatible_group }));

/** Boxes of row i that could fit by volume, payload and floor at best, across n vehicles; the search for "fill" starts below this. */
export function ceilingFor(rows, i, v, n) {
  const r = rows[i], layers = Math.min(Math.floor(v.height_cm / r.h), 1 + Math.floor(topKg(r) / r.kg + 1e-9)); let vol = 0, kg = 0;
  rows.forEach((x, j) => { if (j !== i && !missing(x).length && !misfit(item(x, 'x'), v)) { vol += x.qty * x.l * x.w * x.h; kg += x.qty * x.kg; } });
  const free = n * v.length_cm * v.width_cm * v.height_cm - vol, tare = n * v.payload_max_kg - kg;
  return Math.max(0, Math.floor(Math.min(free / (r.l * r.w * r.h), tare / r.kg, n * v.length_cm * v.width_cm * Math.max(1, topKg(r) ? layers : 1) / (r.l * r.w)) + 1e-9));
}
