// Line-by-line port of evaluator/engine.py: the six hard physical invariants of CONTRACT.md section 5.
// Knows nothing about the solver. web/test proves the output equal to the Python original, violations included.
// Optional fields the original does not have; a manifest without them is judged exactly as engine.py judges it:
//   item.tiltable               may lie on its side or stand on end. A tilted box carries nothing: its stacking limit is only known for the upright position.
//   item.stack_same_sku_only    only its own product code may stand on it
//   vehicle.obstacles_cm        fixed blocks on the floor (wheel arches): [{ x0, x1, y0, y1, h }]
//   vehicle.door_cm             { w, h }: a tilted box must still pass the door
//   clearance_cm                free gap that must stay between boxes standing side by side

const TOL_CM = 0.01, TOL_KG = 1e-6, TOL_DECLARED_KG = 0.01, EPS = 1e-9, MIN_SUPPORT = 0.75;
export const R1 = 'R1_BOUNDS_OVERLAP_COMPLETENESS', R2 = 'R2_GRAVITY_SUPPORT', R3 = 'R3_CRUSH_LOAD',
  R4 = 'R4_AXLE_LATERAL', R5 = 'R5_LIFO_ACCESS', R6 = 'R6_INCOMPATIBLE_GROUPS';
export const RULES = [R1, R2, R3, R4, R5, R6];

const DEFAULT_VEHICLE = {
  length_cm: 1360, width_cm: 245, height_cm: 270, payload_max_kg: 24000, tare_kg: 7200, tare_cg_x_cm: 680,
  kingpin_x_cm: 160, rear_bogie_x_cm: 1030, tractor_front_empty_kg: 4800, tractor_drive_empty_kg: 3000,
  kingpin_to_front_ratio: 0.22, max_lateral_cg_offset_cm: 12,
};
const DEFAULT_LIMITS = { front_min: 5200, front_max: 7500, drive_max: 11500, bogie_max: 24000 };

export class InputError extends Error {}

/** math.fsum: correctly rounded sum (Shewchuk). */
export function fsum(xs) {
  const p = [];
  for (let x of xs) {
    let i = 0;
    for (let y of p) { if (Math.abs(x) < Math.abs(y)) { const t = x; x = y; y = t; } const hi = x + y, lo = y - (hi - x); if (lo) p[i++] = lo; x = hi; }
    p.length = i; p.push(x);
  }
  let n = p.length, hi = 0, lo = 0;
  if (n) {
    hi = p[--n];
    while (n > 0) { const x = hi, y = p[--n]; hi = x + y; lo = y - (hi - x); if (lo) break; }
    if (n > 0 && ((lo < 0 && p[n - 1] < 0) || (lo > 0 && p[n - 1] > 0))) { const y = lo * 2, x = hi + y; if (y === x - hi) hi = x; }
  }
  return hi;
}

const isObj = (o) => o !== null && typeof o === 'object' && !Array.isArray(o);
const get = (o, k, w) => { if (!isObj(o)) throw new InputError(`${w} bir nesne olmali`); if (!(k in o)) throw new InputError(`${w}.${k} eksik`); return o[k]; };
function num(o, k, w, min = null, positive = false) {
  const v = get(o, k, w);
  if (typeof v !== 'number' || !Number.isFinite(v)) throw new InputError(`${w}.${k} sonlu bir sayi olmali`);
  if (positive && v <= 0) throw new InputError(`${w}.${k} > 0 olmali`);
  if (min !== null && v < min) throw new InputError(`${w}.${k} >= ${min} olmali`);
  return v;
}
const int = (o, k, w, min = null) => { const v = num(o, k, w, min); if (!Number.isInteger(v)) throw new InputError(`${w}.${k} tam sayi olmali`); return v; };
const TYPES = { str: (v) => typeof v === 'string', bool: (v) => typeof v === 'boolean', list: Array.isArray, dict: isObj };
const typed = (o, k, w, t) => { const v = get(o, k, w); if (!TYPES[t](v)) throw new InputError(`${w}.${k} tipi ${t} olmali`); return v; };

export function parseVehicle(m) {
  const raw = typed(m, 'vehicle', 'manifest', 'dict'), merged = { ...DEFAULT_VEHICLE, ...raw }, rl = raw.limits_kg === undefined ? {} : raw.limits_kg;
  if (!isObj(rl)) throw new InputError('vehicle.limits_kg bir nesne olmali');
  const limits = { ...DEFAULT_LIMITS, ...rl }, v = {};
  for (const k in DEFAULT_VEHICLE) v[k] = num(merged, k, 'vehicle');
  for (const k of ['length_cm', 'width_cm', 'height_cm', 'payload_max_kg']) num(merged, k, 'vehicle', null, true);
  v.limits_kg = {}; for (const k in DEFAULT_LIMITS) v.limits_kg[k] = num(limits, k, 'vehicle.limits_kg');
  if (v.rear_bogie_x_cm <= v.kingpin_x_cm) throw new InputError("rear_bogie_x_cm, kingpin_x_cm'den buyuk olmali");
  if (raw.obstacles_cm !== undefined) v.obstacles = typed(raw, 'obstacles_cm', 'vehicle', 'list').map((o, i) => { const q = {}; for (const k of ['x0', 'x1', 'y0', 'y1', 'h']) q[k] = num(o, k, `vehicle.obstacles_cm[${i}]`); return q; });
  if (raw.door_cm !== undefined) v.door = { w: num(raw.door_cm, 'w', 'vehicle.door_cm', null, true), h: num(raw.door_cm, 'h', 'vehicle.door_cm', null, true) };
  return v;
}

const keyOf = (sku, stop) => JSON.stringify([sku, stop]);
export function parseItems(m) {
  const lines = new Map();
  typed(m, 'items', 'manifest', 'list').forEach((raw, i) => {
    const w = `items[${i}]`, fragile = typed(raw, 'fragile', w, 'bool');
    const max_stack = fragile && raw.max_stack_load_kg == null ? 0 : num(raw, 'max_stack_load_kg', w, 0);
    const group = raw.incompatible_group ?? null;
    if (group !== null && typeof group !== 'string') throw new InputError(`${w}.incompatible_group metin veya null olmali`);
    const it = { sku: typed(raw, 'sku', w, 'str'), stop: int(raw, 'stop', w), l: num(raw, 'length_cm', w, null, true), w: num(raw, 'width_cm', w, null, true),
      h: num(raw, 'height_cm', w, null, true), kg: num(raw, 'weight_kg', w, 0), rotatable: typed(raw, 'rotatable_xy', w, 'bool'), fragile, max_stack, group,
      tilt: raw.tiltable === undefined ? false : typed(raw, 'tiltable', w, 'bool'), own_only: raw.stack_same_sku_only === undefined ? false : typed(raw, 'stack_same_sku_only', w, 'bool') };
    const qty = int(raw, 'quantity', w, 0), key = keyOf(it.sku, it.stop), old = lines.get(key);
    if (old) {
      if (Object.keys(it).some((k) => it[k] !== old[k])) throw new InputError(`${w}: ${it.sku}/durak ${it.stop} celiskili ozelliklerle tekrarlanmis`);
      old.qty += qty;
    } else lines.set(key, { ...it, qty });
  });
  return lines;
}

const cmpStr = (a, b) => { // code-point order, as in Python
  const x = [...a], y = [...b]; for (let i = 0; i < x.length && i < y.length; i++) { const d = x[i].codePointAt(0) - y[i].codePointAt(0); if (d) return d; } return x.length - y.length;
};
const strCmp = (a, b) => (a === b ? 0 : cmpStr(a, b));
const boxCmp = (a, b) => strCmp(a.id, b.id) || a.x - b.x || a.y - b.y || a.z - b.z;
const lineCmp = (a, b) => strCmp(a.sku, b.sku) || a.stop - b.stop;

function parseBox(raw, w, lines) {
  const b = { id: typed(raw, 'instance_id', w, 'str'), sku: typed(raw, 'sku', w, 'str'), plan_stop: int(raw, 'stop', w), step: num(raw, 'load_step', w) };
  for (const k of ['x', 'y', 'z']) b[k] = num(raw, k, w);
  for (const k of ['dx', 'dy', 'dz']) b[k] = num(raw, k, w, null, true);
  b.plan_kg = num(raw, 'weight_kg', w, 0);
  b.x1 = b.x + b.dx; b.y1 = b.y + b.dy; b.z1 = b.z + b.dz;
  b.item = lines.get(keyOf(b.sku, b.plan_stop)) || [...lines.values()].filter((l) => l.sku === b.sku).sort(lineCmp)[0] || null;
  b.stop = b.item ? b.item.stop : b.plan_stop; b.kg = b.item ? b.item.kg : b.plan_kg;
  b.tilted = !!b.item && b.item.tilt && Math.abs(b.dz - b.item.h) > TOL_CM + EPS;
  return b;
}
export function parsePlan(plan, lines) {
  const seen = new Set(), trucks = typed(plan, 'trucks', 'plan', 'list').map((raw, t) => {
    const w = `trucks[${t}]`, index = int(raw, 'truck_index', w);
    if (seen.has(index)) throw new InputError(`${w}: truck_index ${index} tekrarlanmis`);
    seen.add(index);
    const boxes = typed(raw, 'placements', w, 'list').map((p, i) => parseBox(p, `${w}.placements[${i}]`, lines)).sort(boxCmp);
    return { index, boxes, contacts: supportContacts(boxes) };
  });
  return [trucks.sort((a, b) => a.index - b.index), typed(plan, 'unplaced', 'plan', 'list')];
}

const overlap = (a0, a1, b0, b1) => Math.min(a1, b1) - Math.max(a0, b0);

/** per box: [index of the box below, contact rectangle, contact area] */
export function supportContacts(boxes) {
  const order = boxes.map((_, i) => i).sort((i, j) => boxes[i].z1 - boxes[j].z1), tops = order.map((i) => boxes[i].z1);
  const bisect = (x, right) => { let lo = 0, hi = tops.length; while (lo < hi) { const m = (lo + hi) >> 1; if (right ? x < tops[m] : !(tops[m] < x)) hi = m; else lo = m + 1; } return lo; };
  return boxes.map((up) => {
    const res = []; if (up.z <= TOL_CM) return res;
    for (const i of order.slice(bisect(up.z - TOL_CM - EPS, false), bisect(up.z + TOL_CM + EPS, true)).sort((a, b) => a - b)) {
      const low = boxes[i]; if (low.z >= up.z) continue;
      const ox = overlap(up.x, up.x1, low.x, low.x1), oy = overlap(up.y, up.y1, low.y, low.y1);
      if (ox > TOL_CM + EPS && oy > TOL_CM + EPS) res.push([i, [Math.max(up.x, low.x), Math.min(up.x1, low.x1), Math.max(up.y, low.y), Math.min(up.y1, low.y1)], ox * oy]);
    }
    return res;
  });
}

/** cumulative load on every top face, passed down in proportion to contact area */
export function stackLoads({ boxes, contacts }) {
  const parts = boxes.map(() => []), loads = new Array(boxes.length).fill(0);
  for (const u of boxes.map((_, i) => i).sort((i, j) => boxes[j].z - boxes[i].z || i - j)) {
    loads[u] = fsum(parts[u]);
    const f = boxes[u].kg + loads[u], total = fsum(contacts[u].map((c) => c[2]));
    for (const [i, , area] of contacts[u]) parts[i].push(f * area / total);
  }
  return loads;
}

/** Static moment balance about the kingpin; trailer tare included. */
export function axleLoads(boxes, v) {
  const xk = v.kingpin_x_cm, xb = v.rear_bogie_x_cm, halfW = v.width_cm / 2;
  const payload = fsum(boxes.map((b) => b.kg)), tareMoment = v.tare_kg * (v.tare_cg_x_cm - xk);
  const loadMoment = fsum(boxes.map((b) => b.kg * (b.x + b.dx / 2 - xk)));
  const bogie = (tareMoment + loadMoment) / (xb - xk), gross = v.tare_kg + payload, kingpin = gross - bogie, ratio = v.kingpin_to_front_ratio;
  const yMoment = fsum(boxes.map((b) => b.kg * (b.y + b.dy / 2 - halfW)));
  return {
    front: v.tractor_front_empty_kg + ratio * kingpin, drive: v.tractor_drive_empty_kg + (1 - ratio) * kingpin, bogie, kingpin, payload,
    lateral: gross > 0 ? Math.abs(yMoment / gross) : 0, cargo_lateral: payload > 0 ? Math.abs(yMoment / payload) : 0,
    lateral_signed: gross > 0 ? yMoment / gross : 0,
    cargo_cg: payload > 0 ? { x: xk + loadMoment / payload, y: halfW + yMoment / payload, z: fsum(boxes.map((b) => b.kg * (b.z + b.dz / 2))) / payload } : null,
  };
}

const viol = (rule, check, t, b, deviation, unit, message, { other, coordinate = null, actual = null, limit = null } = {}) => ({
  rule, check, truck_index: t ? t.index : null, instance_id: b ? b.id : null, other_instance_id: other ? other.id : null,
  coordinate: b ? { x: b.x, y: b.y, z: b.z } : coordinate, actual, limit, deviation, unit, message,
});

/** How far a box is from the nearest position its line allows on its side or on end: rolled about the truck's length, or pitched about its width; both also turned on the floor when that is allowed. */
function tiltedDeviation(b, it) {
  const ways = [[it.l, it.h, it.w], [it.h, it.w, it.l]]; if (it.rotatable) ways.push([it.h, it.l, it.w], [it.w, it.h, it.l]);
  return Math.min(...ways.map(([x, y, z]) => Math.max(Math.abs(b.dx - x), Math.abs(b.dy - y), Math.abs(b.dz - z))));
}

function checkR1(trucks, unplaced, lines, v, gap) {
  const out = [], placed = new Map(), first = new Map(), size = [v.length_cm, v.width_cm, v.height_cm];
  const declared = (t, b, it) => { // what the plan says about a box against what the packing list says
    const dkg = Math.abs(b.plan_kg - it.kg);
    if (dkg > TOL_DECLARED_KG + EPS) out.push(viol(R1, 'weight', t, b, dkg, 'kg', 'weight_kg manifestle uyusmuyor', { actual: b.plan_kg, limit: it.kg }));
    if (b.plan_stop !== it.stop) out.push(viol(R1, 'stop', t, b, Math.abs(b.plan_stop - it.stop), 'durak', 'stop manifestle uyusmuyor', { actual: b.plan_stop, limit: it.stop }));
  };
  for (const t of trucks) {
    for (const b of t.boxes) {
      const over = Math.max(-b.x, -b.y, -b.z, b.x1 - size[0], b.y1 - size[1], b.z1 - size[2]);
      if (over > TOL_CM + EPS) out.push(viol(R1, 'bounds', t, b, over, 'cm', 'Kutu dorse sinirlarini asiyor', { limit: TOL_CM }));
      if (first.has(b.id)) out.push(viol(R1, 'duplicate_id', t, b, 1, 'adet', 'instance_id birden fazla kez kullanilmis', { other: first.get(b.id) }));
      else first.set(b.id, b);
      const it = b.item;
      if (!it) { out.push(viol(R1, 'unknown_sku', t, b, 1, 'adet', `SKU manifestte yok: ${b.sku}`)); continue; }
      placed.set(it, (placed.get(it) || 0) + 1);
      for (const o of v.obstacles || []) {
        const depth = Math.min(overlap(b.x, b.x1, o.x0, o.x1), overlap(b.y, b.y1, o.y0, o.y1), overlap(b.z, b.z1, 0, o.h));
        if (depth > TOL_CM + EPS) out.push(viol(R1, 'obstacle', t, b, depth, 'cm', 'Kutu kasadaki sabit engele (tekerlek davlumbazi) giriyor', { limit: TOL_CM }));
      }
      if (b.tilted && v.door && (b.dz > v.door.h + TOL_CM || (it.rotatable ? Math.min(b.dx, b.dy) : b.dy) > v.door.w + TOL_CM)) out.push(viol(R1, 'door', t, b, 1, 'adet', 'Yan yatirilmis kutu kapidan gecmiyor'));
      const straight = Math.max(Math.abs(b.dx - it.l), Math.abs(b.dy - it.w)), turned = Math.max(Math.abs(b.dx - it.w), Math.abs(b.dy - it.l));
      if (b.tilted && tiltedDeviation(b, it) <= TOL_CM + EPS) { declared(t, b, it); continue; }
      const dev = Math.max(Math.min(straight, turned), Math.abs(b.dz - it.h));
      if (dev > TOL_CM + EPS) out.push(viol(R1, 'dimensions', t, b, dev, 'cm', 'Kutu olculeri manifestle uyusmuyor', { limit: TOL_CM }));
      else if (!it.rotatable && straight > TOL_CM + EPS) out.push(viol(R1, 'rotation', t, b, straight, 'cm', 'rotatable_xy=false kutu X-Y cevrilmis', { limit: TOL_CM }));
      declared(t, b, it);
    }
    const byX = t.boxes.slice().sort((a, b) => a.x - b.x || strCmp(a.id, b.id));
    for (let i = 0; i < byX.length; i++) for (let j = i + 1; j < byX.length; j++) {
      const a = byX[i], b = byX[j]; if (b.x >= a.x1 - TOL_CM) break;
      const depth = Math.min(overlap(a.x, a.x1, b.x, b.x1), overlap(a.y, a.y1, b.y, b.y1), overlap(a.z, a.z1, b.z, b.z1));
      if (depth > TOL_CM + EPS) { const [p, q] = boxCmp(a, b) <= 0 ? [a, b] : [b, a]; out.push(viol(R1, 'overlap', t, p, depth, 'cm', 'Iki kutu 3D cakisiyor (en kucuk girisim derinligi)', { other: q, limit: TOL_CM })); }
    }
    if (gap > 0) for (let i = 0; i < byX.length; i++) for (let j = i + 1; j < byX.length; j++) { // side by side: the gap must be there along the truck or across it
      const a = byX[i], b = byX[j]; if (b.x >= a.x1 + gap - TOL_CM) break; if (overlap(a.z, a.z1, b.z, b.z1) <= TOL_CM + EPS) continue;
      const free = Math.max(-overlap(a.x, a.x1, b.x, b.x1), -overlap(a.y, a.y1, b.y, b.y1)); if (free >= -TOL_CM && free < gap - TOL_CM - EPS) out.push(viol(R1, 'clearance', t, a, gap - free, 'cm', 'Iki kutu arasinda istenen bosluk payi yok', { other: b, actual: free, limit: gap }));
    }
  }
  for (const it of [...lines.values()].sort(lineCmp)) {
    const got = placed.get(it) || 0;
    if (got !== it.qty) out.push(viol(R1, 'quantity', null, null, Math.abs(got - it.qty), 'adet', `${it.sku} (durak ${it.stop}): manifest ${it.qty}, planda ${got} adet`, { actual: got, limit: it.qty }));
  }
  for (const e of unplaced) {
    const x = viol(R1, 'unplaced', null, null, 1, 'adet', 'unplaced listesi bos olmali'), name = isObj(e) ? ('instance_id' in e ? e.instance_id : e.sku) : e;
    x.instance_id = typeof name === 'string' ? name : null; out.push(x);
  }
  return out;
}

function checkR2(trucks) {
  const out = [];
  for (const t of trucks) t.boxes.forEach((b, u) => {
    if (b.z <= TOL_CM) return;
    const c = t.contacts[u], ratio = fsum(c.map((x) => x[2])) / (b.dx * b.dy);
    if (ratio < MIN_SUPPORT - EPS) out.push(viol(R2, 'support', t, b, MIN_SUPPORT - ratio, 'oran', 'Taban destegi yetersiz', { actual: ratio, limit: MIN_SUPPORT }));
    if (!c.length) return;
    const cx = b.x + b.dx / 2, cy = b.y + b.dy / 2, col = (k) => c.map((x) => x[1][k]);
    const by = Math.max(Math.min(...col(0)) - cx, cx - Math.max(...col(1)), Math.min(...col(2)) - cy, cy - Math.max(...col(3)));
    if (by > EPS) out.push(viol(R2, 'cg', t, b, by, 'cm', 'Agirlik merkezi destek alaninin disinda', { limit: 0 }));
    for (const [i] of c) { const low = t.boxes[i]; if (low.step >= b.step) out.push(viol(R2, 'load_order', t, b, low.step - b.step + 1, 'adim', 'Destek kutusu daha once yuklenmemis', { other: low, actual: b.step, limit: low.step + 1 })); }
  });
  return out;
}

function checkR3(trucks) {
  const out = [];
  for (const t of trucks) {
    const loads = stackLoads(t), touched = new Set(t.contacts.flatMap((c) => c.map((x) => x[0])));
    t.boxes.forEach((b, i) => {
      if (!b.item) return;
      if (b.item.own_only) for (const [u, c] of t.contacts.entries()) if (c.some((x) => x[0] === i) && t.boxes[u].sku !== b.sku) out.push(viol(R3, 'own_kind', t, b, 1, 'adet', 'Yalniz kendi cinsi ustune konabilir; ustunde baska urun var', { other: t.boxes[u] }));
      if (b.tilted) { if (touched.has(i)) out.push(viol(R3, 'tilted', t, b, loads[i], 'kg', 'Yan yatirilmis kutunun ustune temas var', { actual: loads[i], limit: 0 })); return; }
      if (b.item.fragile) { if (touched.has(i)) out.push(viol(R3, 'fragile', t, b, loads[i], 'kg', 'Kirilgan kutunun ustune temas var', { actual: loads[i], limit: 0 })); }
      else if (loads[i] > b.item.max_stack + TOL_KG) out.push(viol(R3, 'overload', t, b, loads[i] - b.item.max_stack, 'kg', "Kumulatif ust yuk max_stack_load_kg'i asiyor", { actual: loads[i], limit: b.item.max_stack }));
    });
  }
  return out;
}

function checkR4(trucks, _u, _l, v) {
  const out = [], lim = v.limits_kg;
  for (const t of trucks) {
    const a = axleLoads(t.boxes, v), add = (c, actual, limit, unit, msg) => out.push(viol(R4, c, t, null, Math.abs(actual - limit), unit, msg, { coordinate: a.cargo_cg, actual, limit }));
    if (a.front < lim.front_min - TOL_KG) add('front_min', a.front, lim.front_min, 'kg', 'On dingil alt sinirin altinda');
    if (a.front > lim.front_max + TOL_KG) add('front_max', a.front, lim.front_max, 'kg', 'On dingil asiri yuklu');
    if (a.drive > lim.drive_max + TOL_KG) add('drive_max', a.drive, lim.drive_max, 'kg', 'Tahrik dingili asiri yuklu');
    if (a.bogie > lim.bogie_max + TOL_KG) add('bogie_max', a.bogie, lim.bogie_max, 'kg', 'Dorse dingilleri asiri yuklu');
    if (a.payload > v.payload_max_kg + TOL_KG) add('payload', a.payload, v.payload_max_kg, 'kg', 'Toplam yuk siniri asildi');
    if (a.lateral > v.max_lateral_cg_offset_cm + TOL_KG) add('lateral', a.lateral, v.max_lateral_cg_offset_cm, 'cm', 'Yanal agirlik merkezi sapmasi siniri asiyor');
  }
  return out;
}

function checkR5(trucks) {
  const out = [], lim = TOL_CM + EPS;
  for (const t of trucks) {
    if (new Set(t.boxes.map((b) => b.stop)).size < 2) continue; // nothing can be later than anything else
    for (const b of t.boxes) for (const o of t.boxes) {
      if (o.stop <= b.stop) continue;
      const oy = overlap(b.y, b.y1, o.y, o.y1); if (oy <= lim) continue;
      const ox = overlap(b.x, b.x1, o.x, o.x1), oz = overlap(b.z, b.z1, o.z, o.z1);
      if (oz > lim && o.x1 > b.x1 + lim) out.push(viol(R5, 'corridor', t, b, oy * oz, 'cm2', 'Cikis koridorunu daha gec inecek kutu kapatiyor (kapanan kesit alani)', { other: o, actual: o.stop, limit: b.stop }));
      if (ox > lim && o.z1 > b.z1 + lim) out.push(viol(R5, 'above', t, b, ox * oy, 'cm2', 'Ustunde daha gec inecek kutu var (ortulen taban alani)', { other: o, actual: o.stop, limit: b.stop }));
    }
  }
  return out;
}

function checkR6(trucks) {
  const out = [];
  for (const t of trucks) {
    const first = new Map(); for (const b of t.boxes) if (b.item && b.item.group !== null && !first.has(b.item.group)) first.set(b.item.group, b);
    const g = [...first.keys()].sort(cmpStr);
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) out.push(viol(R6, 'groups', t, first.get(g[j]), 1, 'grup cifti', `Uyumsuz gruplar ayni TIR'da: ${g[i]} / ${g[j]}`, { other: first.get(g[i]), actual: g.length, limit: 1 }));
  }
  return out;
}

/** Python's round(x, 6): exact decimal value, ties to even. */
export function round6(x) {
  if (!Number.isFinite(x) || Number.isInteger(x)) return x + 0;
  let r = Number(x.toFixed(6));
  if (Number.isInteger(x * 128)) { const s = Math.abs(x).toFixed(7); if (s.endsWith('5')) { const d = s.slice(0, -1); r = Math.sign(x) * (Number(d.at(-1)) % 2 ? Number(d) + 1e-6 : Number(d)); r = Number(r.toFixed(6)); } }
  return r + 0;
}
const rounded = (o) => (typeof o === 'number' ? round6(o) : Array.isArray(o) ? o.map(rounded) : o && typeof o === 'object' ? Object.fromEntries(Object.entries(o).map(([k, x]) => [k, rounded(x)])) : o);

export function evaluate(manifest, plan) {
  const v = parseVehicle(manifest), lines = parseItems(manifest), [trucks, unplaced] = parsePlan(plan, lines), gap = manifest.clearance_cm === undefined ? 0 : num(manifest, 'clearance_cm', 'manifest', 0);
  const violations = [checkR1, checkR2, checkR3, checkR4, checkR5, checkR6].flatMap((c) => c(trucks, unplaced, lines, v, gap));
  violations.sort((a, b) => strCmp(a.rule, b.rule) || (a.truck_index === null) - (b.truck_index === null) || (a.truck_index || 0) - (b.truck_index || 0)
    || strCmp(a.check, b.check) || strCmp(a.instance_id || '', b.instance_id || '') || strCmp(a.other_instance_id || '', b.other_instance_id || '') || strCmp(a.message, b.message));
  const cap = v.length_cm * v.width_cm * v.height_cm, volumes = [];
  const rows = trucks.map((t) => {
    const a = axleLoads(t.boxes, v), vol = fsum(t.boxes.map((b) => b.dx * b.dy * b.dz)); volumes.push(vol);
    return { truck_index: t.index, placement_count: t.boxes.length, payload_kg: a.payload, kingpin_kg: a.kingpin, front_kg: a.front, drive_kg: a.drive, bogie_kg: a.bogie,
      lateral_cg_offset_cm: a.lateral, cargo_only_lateral_cg_offset_cm: a.cargo_lateral, volume_utilization_pct: 100 * vol / cap };
  });
  const valid = !violations.length, all = [...lines.values()], n = rows.length, latLim = v.max_lateral_cg_offset_cm;
  const nMin = Math.max(1, Math.ceil(fsum(all.map((i) => i.l * i.w * i.h * i.qty)) / cap - EPS), Math.ceil(fsum(all.map((i) => i.kg * i.qty)) / v.payload_max_kg - EPS));
  const score = !valid ? 0 : !n ? 100 : 100 * nMin / (n + 0.5 * fsum(rows.map((r) => (latLim > 0 ? Math.min(1, r.lateral_cg_offset_cm / latLim) : 0))) / n);
  return rounded({ scenario_id: manifest.scenario_id ?? null, valid, violation_count: violations.length, truck_count: n,
    volume_utilization_pct: n ? 100 * fsum(volumes) / (cap * n) : 0, total_score: score, trucks: rows, violations });
}
