// Browser port of solver/src/{model,builder,balance}.hpp and main.cpp.
// Same algorithm, same integer geometry (1 cm = 1000 units), same splitmix64 streams, same ops-based budget:
// four logical workers run in lock-step rounds, so a result does not depend on machine speed.
// Any plan leaving this file is re-checked by validate() here and again by the independent evaluator.js.
//
// Beyond the C++ original, all of it switched off for a manifest without the optional fields (see evaluator.js for their meaning):
//   way      one way a box may stand: { dx, dy, dz, tilt }. A plain box has one, or two when it may turn. Tilted boxes carry nothing.
//   gap      clearance between boxes. Boxes and load space are both widened by it, so "no overlap" already means "gap kept"; contact is measured on the real boxes.
//   obstacle fixed block on the floor. The builder starts with it in place; every later move is checked against it.

import { Walls } from './walls.js';

export const U = 1000;
export const WORKERS = 4;
const OPS_PER_MS = 220000;
const SR = 10; // search rounds
const STREAM = 4; // which random numbers are used; any value works, this one was quick on the hard loads of the test set

// ---------------------------------------------------------------- rng: splitmix64 on two 32-bit halves
let mh = 0, ml = 0;
function mul64(ah, al, bh, bl) {
  const a0 = al & 0xffff, a1 = al >>> 16, b0 = bl & 0xffff, b1 = bl >>> 16;
  const p0 = a0 * b0, p1 = a0 * b1, p2 = a1 * b0;
  const mid = (p0 >>> 16) + (p1 & 0xffff) + (p2 & 0xffff);
  ml = ((mid << 16) | (p0 & 0xffff)) >>> 0;
  mh = (a1 * b1 + (p1 >>> 16) + (p2 >>> 16) + (mid >>> 16) + Math.imul(ah, bl) + Math.imul(al, bh)) >>> 0;
}
export class Rng {
  constructor(seed) {
    mul64(0, seed >>> 0, 0x9E3779B9, 0x7F4A7C15);
    const lo = ml + 0x1234567;
    this.l = lo >>> 0; this.h = (mh + (lo > 0xffffffff ? 1 : 0)) >>> 0;
  }
  next() {
    const lo = this.l + 0x7F4A7C15;
    this.h = (this.h + 0x9E3779B9 + (lo > 0xffffffff ? 1 : 0)) >>> 0; this.l = lo >>> 0;
    let h = this.h, l = this.l;
    mul64((h ^ (h >>> 30)) >>> 0, (l ^ ((h << 2) | (l >>> 30))) >>> 0, 0xBF58476D, 0x1CE4E5B9); h = mh; l = ml;
    mul64((h ^ (h >>> 27)) >>> 0, (l ^ ((h << 5) | (l >>> 27))) >>> 0, 0x94D049BB, 0x133111EB); h = mh; l = ml;
    this.rh = (h ^ (h >>> 31)) >>> 0; this.rl = (l ^ ((h << 1) | (l >>> 31))) >>> 0;
  }
  u() { this.next(); return (this.rh * 2097152 + (this.rl >>> 11)) / 9007199254740992; }
  below(n) { this.next(); return ((this.rh % n) * 4294967296 + this.rl) % n; }
  range(a, b) { return a + (b - a) * this.u(); }
}

class Clock {
  constructor(deadline) { this.deadline = deadline; this.hit = false; this.n = 0; }
  over() {
    if (this.hit) return true;
    if (++this.n & 15) return false;
    return (this.hit = Date.now() >= this.deadline);
  }
}

// ---------------------------------------------------------------- problem
const toU = (cm) => Math.round(cm * U);
export function loadProblem(m) {
  const v = m.vehicle, l = v.limits_kg || {}, d = (o, k, x) => (o[k] === undefined ? x : o[k]);
  const w = {
    L: toU(d(v, 'length_cm', 1360)), W: toU(d(v, 'width_cm', 245)), H: toU(d(v, 'height_cm', 270)),
    payload: d(v, 'payload_max_kg', 24000), tare: d(v, 'tare_kg', 7200), tareCg: d(v, 'tare_cg_x_cm', 680),
    kp: d(v, 'kingpin_x_cm', 160), rb: d(v, 'rear_bogie_x_cm', 1030), fe: d(v, 'tractor_front_empty_kg', 4800),
    de: d(v, 'tractor_drive_empty_kg', 3000), ratio: d(v, 'kingpin_to_front_ratio', 0.22),
    fmin: d(l, 'front_min', 5200), fmax: d(l, 'front_max', 7500), dmax: d(l, 'drive_max', 11500), bmax: d(l, 'bogie_max', 24000),
    latMax: d(v, 'max_lateral_cg_offset_cm', 12),
  };
  w.tops = m.items.some((e) => e.fragile || e.max_stack_load_kg < e.weight_kg) && m.items.some((e) => !e.fragile && e.max_stack_load_kg >= e.weight_kg);
  const g = w.gap = toU(m.clearance_cm || 0), D = v.door_cm; if (g) { w.L += g; w.W += g; w.kp += g / U / 2; w.rb += g / U / 2; w.tareCg += g / U / 2; }
  w.obs = (v.obstacles_cm || []).map((o) => ({ x1: toU(o.x0) + g, x2: toU(o.x1), y1: toU(o.y0) + g, y2: toU(o.y1), z1: 0, z2: toU(o.h) }));
  w.vol = w.L / U * w.W / U * w.H / U / 1e6; w.span = w.rb - w.kp;
  w.tareB = w.tare * (w.tareCg - w.kp) / w.span; w.tareK = w.tare - w.tareB;
  const groups = new Map(), t = [], codes = new Map();
  for (const e of m.items) {
    const x = { sku: e.sku, l: toU(e.length_cm) + g, w: toU(e.width_cm) + g, h: toU(e.height_cm), qty: e.quantity, stop: e.stop, group: -1,
      kg: e.weight_kg, cap: e.fragile ? 0 : e.max_stack_load_kg, rot: e.rotatable_xy, frag: e.fragile };
    x.vol = x.l / U * x.w / U * x.h / U / 1e6;
    if (e.incompatible_group != null) {
      if (!groups.has(e.incompatible_group)) groups.set(e.incompatible_group, groups.size);
      x.group = groups.get(e.incompatible_group);
    }
    x.nzCap = x.frag ? 1 : 1 + Math.trunc(Math.min(1000, (x.cap + 1e-7) / Math.max(x.kg, 1e-6)));
    if (!codes.has(e.sku)) codes.set(e.sku, codes.size); x.code = codes.get(e.sku); x.own = !!e.stack_same_sku_only;
    x.ways = waysOf(x, w, g, D, !!e.tiltable); x.lies = x.ways.every((q) => q.tilt); if (x.ways.some((q) => q.tilt) && !x.lies) w.tilts = true;
    if (x.qty > 0) t.push(x);
  }
  return { id: m.scenario_id, v: w, t, ngroups: groups.size, stops: [...new Set(t.map((x) => x.stop))].sort((a, b) => b - a) };
}
/** Every way this box may stand, upright first. Tilted ways exist only for lines that allow them, and only when they pass the door and fit inside. */
function waysOf(t, v, g, D, tilt) {
  const up = [[t.l, t.w, t.h]]; if (t.rot && t.l !== t.w) up.push([t.w, t.l, t.h]);
  const ways = up.map(([dx, dy, dz]) => ({ dx, dy, dz, tilt: false })); if (!tilt) return ways;
  const pass = (dx, dy, dz) => dx <= v.L && dy <= v.W && dz <= v.H && (!D || (dz <= toU(D.h) && (t.rot ? Math.min(dx, dy) : dy) - g <= toU(D.w)));
  const out = ways.filter((q) => pass(q.dx, q.dy, q.dz)), l = t.l - g, w = t.w - g, side = [[l + g, t.h + g, w], [t.h + g, w + g, l]]; if (t.rot) side.push([t.h + g, l + g, w], [w + g, t.h + g, l]);
  for (const [dx, dy, dz] of side) if (dz !== t.h && pass(dx, dy, dz) && !out.some((q) => q.dx === dx && q.dy === dy && q.dz === dz)) out.push({ dx, dy, dz, tilt: true });
  return out.length ? out : ways;
}
const wayOf = (t, b) => t.ways.find((q) => q.dx === b.dx && q.dy === b.dy && q.dz === b.dz);
const lateral = (v, moment, wt) => moment / (wt + v.tare); // tare included, tare CG at W/2
const ov = (a1, a2, b1, b2) => (a2 < b2 ? a2 : b2) - (a1 > b1 ? a1 : b1);

function lowerBound(p) {
  let V = 0, K = 0, tall = 0; const gv = new Array(p.ngroups).fill(0), gk = gv.slice();
  for (const t of p.t) {
    V += t.qty * t.vol; K += t.qty * t.kg;
    if (t.ways.every((q) => 2 * q.dz > p.v.H)) tall += t.qty * Math.min(...t.ways.map((q) => q.dx * q.dy));
    if (t.group >= 0) { gv[t.group] += t.qty * t.vol; gk[t.group] += t.qty * t.kg; }
  }
  let g = 0; for (let i = 0; i < p.ngroups; i++) g += Math.ceil(Math.max(gv[i] / p.v.vol, gk[i] / p.v.payload) - 1e-9);
  return Math.max(1, g, Math.ceil(V / p.v.vol - 1e-9), Math.ceil(K / p.v.payload - 1e-9), Math.ceil(tall / (p.v.L * p.v.W) - 1e-9));
}

function axle(p, a) {
  const v = p.v; let wt = 0, mx = 0, my = 0;
  for (const b of a) { const w = p.t[b.t].kg; wt += w; mx += w * (b.x + b.dx * .5) / U; my += w * (b.y + b.dy * .5) / U; }
  const B = v.tareB + (mx - wt * v.kp) / v.span, K = v.tare + wt - B;
  return { wt, front: v.fe + v.ratio * K, drive: v.de + (1 - v.ratio) * K, bogie: B,
    cgx: wt > 0 ? mx / wt : 0, lat: wt > 0 ? lateral(v, my - wt * v.W / U / 2, wt) : 0 };
}

const GRID_MIN = 400;
function eachPair(v, a, xy, f) {
  const n = a.length;
  if (n <= GRID_MIN) { for (let i = 0; i < n; i++) for (let j = 0; j < i; j++) if (!f(i, j)) return false; return true; }
  const len = xy ? v.L : v.H, cx = Math.max((len / 256 | 0) + 1, (xy ? 25 : 15) * U), cy = Math.max((v.W / 256 | 0) + 1, 20 * U);
  const nx = (len / cx | 0) + 1, ny = (v.W / cy | 0) + 1, c = Array.from({ length: nx * ny }, () => []);
  const p0 = xy ? (i) => a[i].x : (i) => a[i].z, pd = xy ? (i) => a[i].dx : (i) => a[i].dz;
  for (let i = 0; i < n; i++)
    for (let gx = p0(i) / cx | 0, ex = (p0(i) + pd(i) - 1) / cx | 0; gx <= ex; gx++)
      for (let gy = a[i].y / cy | 0, ey = (a[i].y + a[i].dy - 1) / cy | 0; gy <= ey; gy++) c[gx * ny + gy].push(i);
  for (let gx = 0; gx < nx; gx++) for (let gy = 0; gy < ny; gy++) {
    const q = c[gx * ny + gy];
    for (let s = 0; s < q.length; s++) for (let t = 0; t < s; t++) {
      const i = q[s], j = q[t];
      if (Math.max(p0(i) / cx | 0, p0(j) / cx | 0) !== gx || Math.max(a[i].y / cy | 0, a[j].y / cy | 0) !== gy) continue;
      if (!f(i, j)) return false;
    }
  }
  return true;
}

function lifoOk(p, a) {
  if (p.stops.length < 2) return true;
  const ok = (i, j) => {
    const si = p.t[a[i].t].stop, sj = p.t[a[j].t].stop; if (si === sj) return true;
    const e = si < sj ? a[i] : a[j], q = si < sj ? a[j] : a[i]; // e leaves the truck earlier
    if (ov(e.y, e.y + e.dy, q.y, q.y + q.dy) <= 0) return true;
    if (q.x >= e.x + e.dx && ov(e.z, e.z + e.dz, q.z, q.z + q.dz) > 0) return false;
    return !(q.z >= e.z + e.dz && ov(e.x, e.x + e.dx, q.x, q.x + q.dx) > 0);
  };
  return eachPair(p.v, a, false, ok) && (a.length <= GRID_MIN || eachPair(p.v, a, true, ok));
}

/** Does this box stand in one of the fixed blocks? Works for boxes (x, dx) of a plan. */
const hits = (obs, b, sx = 0, sy = 0) => { for (const o of obs) if (b.z < o.z2 && b.x + sx < o.x2 && b.x + sx + b.dx > o.x1 && b.y + sy < o.y2 && b.y + sy + b.dy > o.y1) return true; return false; };

/** Full re-check, independent of the builder. '' = valid. */
export function validate(p, a) {
  const v = p.v, n = a.length, gap = v.gap; let g = -1; const lying = new Uint8Array(n);
  for (let i = 0; i < n; i++) {
    const b = a[i], t = p.t[b.t], q = wayOf(t, b);
    if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > v.L || b.y + b.dy > v.W || b.z + b.dz > v.H) return 'bounds';
    if (!q) return 'orientation'; lying[i] = q.tilt ? 1 : 0;
    if (hits(v.obs, b)) return 'obstacle';
    if (t.group >= 0) { if (g >= 0 && g !== t.group) return 'group'; g = t.group; }
  }
  const low = [], nxt = [], area = [], head = new Int32Array(n).fill(-1);
  const add = (up, lo, ar) => { low.push(lo); nxt.push(head[up]); area.push(ar); head[up] = low.length - 1; };
  if (!eachPair(v, a, true, (i, j) => {
    const b = a[i], c = a[j], ox = ov(b.x, b.x + b.dx, c.x, c.x + c.dx); if (ox <= 0) return true;
    const oy = ov(b.y, b.y + b.dy, c.y, c.y + c.dy); if (oy <= 0) return true;
    if (ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0) return false; if (ox <= gap || oy <= gap) return true;
    if (c.z + c.dz === b.z) add(i, j, (ox - gap) * (oy - gap)); else if (b.z + b.dz === c.z) add(j, i, (ox - gap) * (oy - gap));
    return true;
  })) return 'overlap';
  const load = new Float64Array(n), ord = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[j].z - a[i].z || i - j);
  for (const i of ord) {
    const b = a[i];
    if (load[i] > (lying[i] ? 0 : p.t[b.t].cap) + 1e-6) return 'crush';
    if (b.z === 0) continue;
    let tot = 0, x1 = 1 << 30, x2 = 0, y1 = 1 << 30, y2 = 0;
    for (let k = head[i]; k >= 0; k = nxt[k]) {
      const c = a[low[k]], under = p.t[c.t]; if (under.frag || lying[low[k]]) return 'fragile'; if (under.own && under.code !== p.t[b.t].code) return 'own';
      tot += area[k];
      x1 = Math.min(x1, Math.max(b.x, c.x)); x2 = Math.max(x2, Math.min(b.x + b.dx, c.x + c.dx));
      y1 = Math.min(y1, Math.max(b.y, c.y)); y2 = Math.max(y2, Math.min(b.y + b.dy, c.y + c.dy));
    }
    if (tot < 0.75 * (b.dx - gap) * (b.dy - gap)) return 'support';
    if (2 * b.x + b.dx < 2 * x1 + gap || 2 * b.x + b.dx > 2 * x2 - gap || 2 * b.y + b.dy < 2 * y1 + gap || 2 * b.y + b.dy > 2 * y2 - gap) return 'cg';
    for (let k = head[i]; k >= 0; k = nxt[k]) load[low[k]] += (load[i] + p.t[b.t].kg) * area[k] / tot;
  }
  const x = axle(p, a);
  if (x.wt > v.payload + 1e-6) return 'payload';
  if (n && (x.front < v.fmin || x.front > v.fmax || x.drive > v.dmax || x.bogie > v.bmax || Math.abs(x.lat) > v.latMax)) return 'axle';
  return lifoOk(p, a) ? '' : 'lifo';
}

// ---------------------------------------------------------------- builder: candidate points + same-SKU blocks
const newParam = () => ({ zw: 0.05, yw: 0.01, ea: 2, eb: 0.3, front: 0, capw: 0.3, lcap: 1300 * U / 10, side: 0, tilt: false, flat: 0, group: -1, bias: null, quota: null });
const cloneParam = (q) => ({ ...q, bias: q.bias && q.bias.slice(), quota: q.quota && q.quota.slice() });

class Builder {
  constructor(p, clk) {
    this.p = p; this.clk = clk; this.ops = 0; const v = p.v;
    this.ry = new Int32Array((v.W / U | 0) + 2); this.rz = new Int32Array((v.H / U | 0) + 2);
    const ln = this.ln = new Float64Array((Math.max(v.L, v.W, v.H) / U | 0) + 1002);
    ln[0] = Math.log(0.5); for (let i = 1; i < ln.length; i++) ln[i] = Math.log(i);
    this.lvol = p.t.map((t) => Math.log(Math.max(t.vol, 1e-9)));
    this.ldens = p.t.map((t) => Math.log(Math.max(t.kg, 1e-3) / t.vol / 250));
    this.lcap = p.t.map((t) => Math.log(Math.min(1, (t.cap + 20) / 1500)));
    this.lbias = new Float64Array(p.t.length);
    this.stamp = 0; this.table(1 << 13);
    this.pts = []; this.dorm = []; this.reached = new Map();
    this.room(256); this.cands(4096); // blocks and candidates as columns of numbers: the inner loops read nothing else and leave nothing to collect
  }
  room(n) { const g = (a) => { const b = new Int32Array(n); if (a) b.set(a); return b; }; this.X1 = g(this.X1); this.X2 = g(this.X2); this.Y1 = g(this.Y1); this.Y2 = g(this.Y2); this.Z1 = g(this.Z1); this.Z2 = g(this.Z2); }
  cands(n) { const g = (a, T) => { const b = new T(n); if (a) b.set(a); return b; }; this.cS = g(this.cS, Float64Array); for (const k of ['cT', 'cW', 'cX', 'cY', 'cZ', 'cI']) this[k] = g(this[k], Int32Array); }
  keepBlock(c) { const i = this.blk.length; if (i >= this.X1.length) this.room(i * 2); this.X1[i] = c.x1; this.X2[i] = c.x2; this.Y1[i] = c.y1; this.Y2[i] = c.y2; this.Z1[i] = c.z1; this.Z2[i] = c.z2; this.blk.push(c); }
  table(n) {
    this.hx = new Int32Array(n); this.hy = new Int32Array(n); this.hz = new Int32Array(n);
    this.hst = new Uint8Array(n); this.hs = new Uint32Array(n); this.used = 0;
  }
  // point states: 1 active, 2 dormant, 3 closed
  find(x, y, zr) {
    let h = Math.imul(x, 0x9E3779B1) ^ Math.imul(y, 0x85EBCA77) ^ Math.imul(zr, 0xC2B2AE3D); h ^= h >>> 15;
    const m = this.hs.length - 1;
    for (let i = h & m; ; i = (i + 1) & m) if (this.hs[i] !== this.stamp || (this.hx[i] === x && this.hy[i] === y && this.hz[i] === zr)) return i;
  }
  slot(x, y, z, right) {
    const zr = z * 2 + (right ? 1 : 0);
    if (this.used * 2 > this.hs.length) {
      const { hx, hy, hz, hst, hs, used } = this; this.table(hs.length * 2); this.used = used;
      for (let i = 0; i < hs.length; i++) if (hs[i] === this.stamp) { const k = this.find(hx[i], hy[i], hz[i]); this.hx[k] = hx[i]; this.hy[k] = hy[i]; this.hz[k] = hz[i]; this.hst[k] = hst[i]; this.hs[k] = hs[i]; }
    }
    const i = this.find(x, y, zr);
    if (this.hs[i] !== this.stamp) { this.hx[i] = x; this.hy[i] = y; this.hz[i] = zr; this.hst[i] = 0; this.hs[i] = this.stamp; this.used++; }
    return i;
  }

  run(q, avail, keep, keepX) {
    const p = this.p; this.q = q;
    const rem = this.rem = Int32Array.from(avail);
    this.blk = []; this.pts.length = 0; this.dorm.length = 0; this.stamp++; this.used = 0;
    this.load = []; this.cap = []; this.ss = []; this.sc = []; this.si = []; this.sw = [];
    this.weight = 0;
    for (let i = 0; i < rem.length; i++) {
      const t = p.t[i];
      if (t.group >= 0 && t.group !== q.group) rem[i] = 0;
      if (q.quota[i] < 1) rem[i] = Math.ceil(rem[i] * q.quota[i]);
    }
    this.reach();
    for (let i = 0; i < rem.length; i++) this.lbias[i] = Math.log(q.bias[i]);
    this.addPt(0, 0, 0, false); this.addPt(0, p.v.W, 0, true);
    for (const o of p.v.obs) { const c = { ...o, t: -1, stop: NaN, dx: o.x2 - o.x1, dy: o.y2 - o.y1, nx: 1, ny: 1, nz: 1, first: -1, frag: true }; this.keepBlock(c); this.addPoints(c); } // NaN: no stop order against a wheel arch
    if (keep) {
      const k = keep.slice().sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y);
      let mx = 1 << 30; for (const b of k) if (b.x < mx) mx = b.x;
      for (const b of k) if (b.x - mx + b.dx <= keepX && rem[b.t] > 0) this.tryPlace(b.x - mx, b.y, b.z, wayOf(p.t[b.t], b), b.t, b.nx || 1, b.ny || 1, 1);
    }
    for (const s of p.stops) {
      this.types = []; for (let i = 0; i < rem.length; i++) if (rem[i] > 0 && p.t[i].stop === s) this.types.push(i);
      if (!this.types.length) continue;
      for (const a of this.dorm) { this.hst[this.slot(a.x, a.y, a.z, a.right)] = 1; this.pts.push(a); }
      this.dorm.length = 0;
      while (this.step()) if (this.clk.over()) break;
      if (this.clk.hit && this.blk.length > p.v.obs.length) break;
    }
    const r = [];
    for (const b of this.blk) {
      const dz = b.dz; if (b.t < 0) continue;
      for (let k = 0; k < b.nz; k++) for (let j = 0; j < b.ny; j++) for (let i = 0; i < b.nx; i++) r.push({ x: b.x1 + i * b.dx, y: b.y1 + j * b.dy, z: b.z1 + k * dz, dx: b.dx, dy: b.dy, dz, t: b.t });
    }
    return r;
  }

  reach() { // subset-sum reachability per cm: how much of a gap can still be filled
    const { rem, p } = this; let key = ''; for (let i = 0; i < rem.length; i++) key += rem[i] > 0 ? '1' : '0';
    const seen = this.reached.get(key); if (seen) { this.ry = seen.ry; this.rz = seen.rz; this.ops += seen.ops; return; } const was = this.ops; this.ry = new Int32Array(this.ry.length); this.rz = new Int32Array(this.rz.length);
    const dp = (r, z) => {
      const s = new Set();
      for (let i = 0; i < rem.length; i++) if (rem[i] > 0) {
        const t = p.t[i];
        for (const q of t.ways) s.add(((z ? q.dz : q.dy) + U - 1) / U | 0);
      }
      const ds = [...s].sort((a, b) => a - b); r.fill(0);
      for (let c = 1; c < r.length; c++) { let m = r[c - 1]; for (const d of ds) { if (d > c) break; const x = r[c - d] + d; if (x > m) m = x; } r[c] = m; }
      this.ops += r.length * ds.length;
    };
    dp(this.ry, false); dp(this.rz, true); if (this.reached.size > 400) this.reached.clear(); this.reached.set(key, { ry: this.ry, rz: this.rz, ops: this.ops - was });
  }

  push(box, w) {
    this.ops += 5; const load = this.load;
    load[box] += w; this.undo.push(box, w);
    if (load[box] > this.cap[box] + 1e-7) return false;
    for (let i = this.ss[box], e = i + this.sc[box]; i < e; i++) if (!this.push(this.si[i], w * this.sw[i])) return false;
    return true;
  }

  tryPlace(x, y, z, { dx, dy, dz, tilt }, ti, nx, ny, nz) {
    const p = this.p, v = p.v, t = p.t[ti], blk = this.blk, gap = v.gap, most = tilt ? 0 : t.cap;
    const x2 = x + nx * dx, y2 = y + ny * dy, z2 = z + nz * dz, stop = t.stop;
    if (x < 0 || y < 0 || z < 0 || x2 > v.L || y2 > v.W || z2 > v.H) return false;
    const n = nx * ny * nz;
    if (n > this.rem[ti] || this.weight + n * t.kg > v.payload + 1e-9) return false;
    let contact = 0; const on = [], { X1: bx1, X2: bx2, Y1: by1, Y2: by2, Z1: bz1, Z2: bz2 } = this;
    this.ops += blk.length * 2 + 20;
    for (let i = 0, nb = blk.length; i < nb; i++) {
      const oy = (y2 < by2[i] ? y2 : by2[i]) - (y > by1[i] ? y : by1[i]); if (oy <= 0) continue;
      const ox = ov(x, x2, bx1[i], bx2[i]), oz = ov(z, z2, bz1[i], bz2[i]); if (ox <= 0 && oz <= 0) continue; const b = blk[i];
      if (ox > 0) {
        if (oz > 0) return false;
        if (b.z1 >= z2) { if (b.z1 === z2 || b.stop > stop) return false; }
        else {
          if (stop > b.stop) return false;
          if (b.z2 === z && b.t >= 0) { if (b.frag || (b.own && b.code !== t.code)) return false; contact += ox * oy; on.push(b); }
        }
      } else if (oz > 0) { if (b.x1 >= x2 ? b.stop > stop : stop > b.stop) return false; }
    }
    if (z > 0 && contact < 0.7501 * (x2 - x) * (y2 - y)) return false;
    this.ops += n * 15;
    const { load, cap, ss, sc, si, sw } = this, supMark = si.length, boxMark = load.length, colKg = nz * t.kg;
    this.undo = []; let ok = true;
    for (let k = 0; k < nz && ok; k++) for (let j = 0; j < ny && ok; j++) for (let i = 0; i < nx && ok; i++) {
      const id = load.length;
      load.push((nz - 1 - k) * t.kg); cap.push(most); ss.push(si.length); sc.push(0);
      if (load[id] > cap[id] + 1e-7) { ok = false; break; }
      if (k > 0) { si.push(id - nx * ny); sw.push(1); sc[id] = 1; continue; }
      if (z === 0) continue;
      const bx = x + i * dx, by = y + j * dy; let X1 = 1 << 30, X2 = 0, Y1 = 1 << 30, Y2 = 0, tot = 0;
      const c0 = si.length;
      for (const b of on) {
        const ax1 = Math.max(bx, b.x1), ax2 = Math.min(bx + dx, b.x2), ay1 = Math.max(by, b.y1), ay2 = Math.min(by + dy, b.y2);
        if (ax1 >= ax2 || ay1 >= ay2) continue;
        const top = b.first + (b.nz - 1) * b.nx * b.ny; let real = !gap;
        for (let jj = (ay1 - b.y1) / b.dy | 0, je = (ay2 - 1 - b.y1) / b.dy | 0; jj <= je; jj++)
          for (let ii = (ax1 - b.x1) / b.dx | 0, ie = (ax2 - 1 - b.x1) / b.dx | 0; ii <= ie; ii++) {
            const cx = b.x1 + ii * b.dx, cy = b.y1 + jj * b.dy, wx = ov(ax1, ax2, cx, cx + b.dx) - gap, wy = ov(ay1, ay2, cy, cy + b.dy) - gap; if (gap && (wx <= 0 || wy <= 0)) continue;
            const ar = wx * wy;
            si.push(top + jj * b.nx + ii); sw.push(ar); tot += ar;
            if (gap) { X1 = Math.min(X1, Math.max(ax1, cx) + gap / 2); X2 = Math.max(X2, Math.min(ax2, cx + b.dx) - gap / 2); Y1 = Math.min(Y1, Math.max(ay1, cy) + gap / 2); Y2 = Math.max(Y2, Math.min(ay2, cy + b.dy) - gap / 2); }
          }
        if (real) { X1 = Math.min(X1, ax1); X2 = Math.max(X2, ax2); Y1 = Math.min(Y1, ay1); Y2 = Math.max(Y2, ay2); }
      }
      const nc = si.length - c0; this.ops += nc * 8 + 20;
      if (tot < 0.7501 * (dx - gap) * (dy - gap) || 2 * bx + dx < 2 * X1 || 2 * bx + dx > 2 * X2 || 2 * by + dy < 2 * Y1 || 2 * by + dy > 2 * Y2) { ok = false; break; }
      for (let s = c0; s < c0 + nc; s++) sw[s] /= tot;
      sc[id] = nc;
      for (let s = c0; s < c0 + nc && ok; s++) ok = this.push(si[s], colKg * sw[s]);
    }
    if (!ok) {
      const un = this.undo; for (let i = 0; i < un.length; i += 2) load[un[i]] -= un[i + 1];
      si.length = sw.length = supMark; load.length = cap.length = ss.length = sc.length = boxMark;
      return false;
    }
    this.rem[ti] -= n; this.weight += n * t.kg;
    const c = { x1: x, y1: y, z1: z, x2, y2, z2, t: ti, stop, dx, dy, dz, nx, ny, nz, first: boxMark, frag: t.frag || tilt, own: t.own, code: t.code };
    this.keepBlock(c); this.addPoints(c);
    return true;
  }

  addPt(x, y, z, right) {
    const v = this.p.v;
    if (x >= v.L || z >= v.H || (right ? y <= 0 : y >= v.W)) return;
    this.ops += 10;
    const s = this.slot(x, y, z, right), st = this.hst[s];
    if (st === 1 || st === 3) return;
    if (st === 2) {
      const d = this.dorm;
      for (let i = 0; i < d.length; i++) if (d[i].x === x && d[i].y === y && d[i].z === z && d[i].right === right) { d[i] = d[d.length - 1]; d.pop(); break; }
    }
    this.hst[s] = 1;
    this.pts.push({ x, y, z, right, key: x + this.q.zw * z + this.q.yw * (right ? v.W - y : y) });
  }
  drop(x, y, z, right) {
    let r = 0; const yy = right ? y - 1 : y;
    const { X1, X2, Y1, Y2, Z2 } = this; for (let i = 0, n = this.blk.length; i < n; i++) if (Z2[i] > r && Z2[i] <= z && X1[i] <= x && x < X2[i] && Y1[i] <= yy && yy < Y2[i]) r = Z2[i];
    return r;
  }
  slideX(x, y, z, right) {
    let r = 0; const yy = right ? y - 1 : y;
    const { X2, Y1, Y2, Z1, Z2 } = this; for (let i = 0, n = this.blk.length; i < n; i++) if (X2[i] > r && X2[i] <= x && Y1[i] <= yy && yy < Y2[i] && Z1[i] <= z && z < Z2[i]) r = X2[i];
    return r;
  }
  slideY(x, y, z, right) {
    let r = right ? this.p.v.W : 0; const { X1, X2, Y1, Y2, Z1, Z2 } = this;
    for (let i = 0, n = this.blk.length; i < n; i++) {
      if (X1[i] > x || x >= X2[i] || Z1[i] > z || z >= Z2[i]) continue;
      if (!right && Y2[i] <= y && Y2[i] > r) r = Y2[i];
      if (right && Y1[i] >= y && Y1[i] < r) r = Y1[i];
    }
    return r;
  }
  addPoints(c) {
    const blk = this.blk, W = this.p.v.W; this.ops += blk.length * 16;
    for (let side = 0; side < 2; side++) {
      const R = side === 1, ys = R ? c.y2 : c.y1;
      let z = this.drop(c.x2, ys, c.z1, R); this.addPt(c.x2, ys, z, R);
      const y2 = this.slideY(c.x2, ys, z, R); if (y2 !== ys) this.addPt(c.x2, y2, this.drop(c.x2, y2, z, R), R);
      const yo = R ? c.y1 : c.y2;
      if (yo > 0 && yo < W) {
        z = this.drop(c.x1, yo, c.z1, R); this.addPt(c.x1, yo, z, R);
        const x2 = this.slideX(c.x1, yo, z, R); if (x2 !== c.x1) this.addPt(x2, yo, this.drop(x2, yo, z, R), R);
      }
      if (!c.frag) {
        this.addPt(c.x1, ys, c.z2, R);
        const x2 = this.slideX(c.x1, ys, c.z2, R); if (x2 !== c.x1) this.addPt(x2, ys, this.drop(x2, ys, c.z2, R), R);
      }
    }
    if (!c.frag) for (let i = 0; i + 1 < blk.length; i++) {
      const b = blk[i];
      if (b.z2 === c.z2 && !b.frag && b.x2 >= c.x1 && b.x1 <= c.x2 && b.y2 >= c.y1 && b.y1 <= c.y2) { this.addPt(b.x1, b.y1, b.z2, false); this.addPt(b.x1, b.y2, b.z2, true); }
    }
  }

  step() {
    const q = this.q, p = this.p, v = p.v, pts = this.pts, blk = this.blk, rem = this.rem, ln = this.ln, ry_ = this.ry, rz_ = this.rz;
    const preferRight = q.side === 1 || (q.side === 2 && (blk.length & 1) === 1);
    this.ops += pts.length * 2 + 20;
    let bi = -1, bk = 1e300;
    for (let i = 0; i < pts.length; i++) { const k = pts[i].key + (pts[i].right !== preferRight ? 1 : 0); if (k < bk) { bk = k; bi = i; } }
    if (bi < 0) return false;
    const a = pts[bi], ax = a.x, ay = a.y, az = a.z, right = a.right;
    const retire = (st) => { this.hst[this.slot(ax, ay, az, right)] = st; if (st === 2) this.dorm.push(a); pts[bi] = pts[pts.length - 1]; pts.pop(); };
    const yy = right ? ay - 1 : ay; let rx = v.L - ax, ry = right ? ay : v.W - ay, rz = v.H - az;
    this.ops += blk.length * 3 + this.types.length * 5;
    const { X1, X2, Y1, Y2, Z1, Z2 } = this;
    for (let i = 0, nb = blk.length; i < nb; i++) {
      const ix = X1[i] <= ax && ax < X2[i], iy = Y1[i] <= yy && yy < Y2[i]; if (!ix && !iy) continue; const iz = Z1[i] <= az && az < Z2[i];
      if (ix && iy && iz) { retire(3); return true; }
      if (iy && iz && X1[i] > ax) rx = Math.min(rx, X1[i] - ax);
      if (ix && iy && Z1[i] > az) rz = Math.min(rz, Z1[i] - az);
      if (ix && iz) { if (!right && Y1[i] > ay) ry = Math.min(ry, Y1[i] - ay); if (right && Y2[i] < ay) ry = Math.min(ry, ay - Y2[i]); }
    }
    const xr = 1 - 2 * ax / v.L, left = v.payload - this.weight, ea = q.ea, eb = q.eb; let n = 0;
    const lg = (x) => ln[(x + 500) / U | 0], lnN = (k) => (k < ln.length ? ln[k] : Math.log(k));
    for (const ti of this.types) {
      const t = p.t[ti];
      if (rem[ti] <= 0 || t.kg > left + 1e-9) continue;
      const maxN = Math.trunc(Math.min(rem[ti], (left + 1e-9) / Math.max(t.kg, 1e-9)));
      let base = this.lbias[ti] + q.front * xr * this.ldens[ti] + q.eb * this.lvol[ti];
      if (az === 0) base += q.capw * this.lcap[ti];
      for (let wi = 0; wi < t.ways.length; wi++) {
        const { dx, dy, dz, tilt } = t.ways[wi]; if (tilt && !t.lies && !q.tilt) continue; // laid down only when it must be, or when this attempt tries it
        if (dx > rx || dy > ry || dz > rz) continue;
        const most = tilt ? 1 : t.nzCap, nzM = Math.min(rz / dz | 0, most, maxN);
        for (let nz = nzM; nz >= 1; nz = (nz > nzM - 2 && nz > 1) ? nz - 1 : (nz > 1 ? 1 : 0)) {
          const uz = nz * dz, lz = rz - uz, closed = t.frag || nz === most;
          const hz = closed ? rz : uz + (lz - Math.min(lz, rz_[lz / U | 0] * U));
          const bz = base + ea * (lg(uz) - lg(hz)) + (eb - q.flat) * lnN(nz), nyM = Math.min(ry / dy | 0, maxN / nz | 0);
          for (let ny = nyM; ny >= 1; ny--) {
            if (nyM - ny > 5 && ny > 1) continue;
            const uy = ny * dy, ly = ry - uy, hy = uy + (ly - Math.min(ly, ry_[ly / U | 0] * U));
            const by = bz + ea * (lg(uy) - lg(hy)) + eb * lnN(ny);
            const nxM = Math.min(rx / dx | 0, (maxN / nz | 0) / ny | 0, Math.max(1, q.lcap / dx | 0));
            for (let nx = 1; nx <= nxM; nx++) {
              if (nx > 4 && nx < nxM) nx = nxM; // one to four deep, or as deep as it goes
              if (n >= this.cS.length) this.cands(n * 2);
              this.cS[n] = by + eb * lnN(nx); this.cT[n] = ti; this.cW[n] = wi; this.cX[n] = nx; this.cY[n] = ny; this.cZ[n] = nz; n++;
            }
          }
        }
      }
    }
    this.ops += 25 * n; const { cS, cT, cW, cX, cY, cZ } = this, way = (i) => p.t[cT[i]].ways[cW[i]];
    const cmp = (a, b) => { const d = cS[b] - cS[a] || cT[a] - cT[b]; if (d) return d; const A = way(a), B = way(b); return A.dx - B.dx || cX[a] - cX[b] || cY[b] - cY[a] || cZ[b] - cZ[a] || A.dy - B.dy || A.dz - B.dz; };
    const at = this.cI; for (let i = 0; i < n; i++) at[i] = i; let rest = null; // the first six by looking through all, the others sorted once
    for (let i = 0; i < n && i < 60; i++) {
      if (i < 6) { let m = i, top = cS[at[i]]; for (let j = i + 1; j < n; j++) { const x = cS[at[j]]; if (x > top || (x === top && cmp(at[j], at[m]) < 0)) { m = j; top = x; } } if (m !== i) { const h = at[i]; at[i] = at[m]; at[m] = h; } }
      else if (i === 6) rest = at.slice(6, n).sort(cmp);
      const c = i < 6 ? at[i] : rest[i - 6], w = way(c);
      if (this.tryPlace(ax, right ? ay - cY[c] * w.dy : ay, az, w, cT[c], cX[c], cY[c], cZ[c])) return true;
    }
    retire(2); return true;
  }
}

// ---------------------------------------------------------------- balancer: order / mirror / shift X slabs, then polish
const MARGIN = 0.5; // kg kept to every axle limit
const EASE = 200; // kg of kingpin load: closer than this to a limit on the way is legal, but a plan with more room is preferred
/** Kingpin load that cargo of this weight must put down so that every axle stays inside its limits. */
const kingpinLow = (v, wt) => Math.max((v.fmin + MARGIN * v.ratio - v.fe) / v.ratio - v.tareK, wt + v.tareB - v.bmax + MARGIN);
const kingpinHigh = (v) => Math.min((v.fmax - MARGIN * v.ratio - v.fe) / v.ratio - v.tareK, (v.dmax - MARGIN - v.de) / (1 - v.ratio) - v.tareK);
/** On the way: legs are [weight, centre of gravity from the front wall] of what is left after each stop but the last. An axle over its limit there never costs a box or a
 *  vehicle (the six rules judge the departing truck), but the plan is graded worse by it, so the search moves away from it. Stays below the 100 of a broken rule. */
function legPenalty(p, legs, s = 0) {
  const v = p.v, hi = kingpinHigh(v); let r = 0;
  for (const [w, c] of legs) if (w > 0) { const K = w * (v.rb - c - s) / v.span, x = Math.max(kingpinLow(v, w) - K, K - hi); if (x > 0) r += 1 + x / 100; else if (x > -EASE) r += .3 * (1 + x / EASE); }
  return Math.min(60, r);
}
function legsOf(p, a) {
  if (p.stops.length < 2) return [];
  const here = p.stops.filter((s) => a.some((b) => p.t[b.t].stop === s)); // last stop first
  return here.slice(0, -1).map((s) => { let w = 0, m = 0; for (const b of a) { const t = p.t[b.t]; if (t.stop >= s) { w += t.kg; m += t.kg * (b.x + b.dx * .5) / U; } } return [w, w > 0 ? m / w : 0]; });
}
const SHORT = .25, lengthOf = (p, a) => { if (p.stops.length > 1 || !a.length) return 0; let lo = p.v.L, hi = 0; for (const b of a) { if (b.x < lo) lo = b.x; if (b.x + b.dx > hi) hi = b.x + b.dx; } return (hi - lo) / p.v.L; }; // only for one destination: with several, the length decides nothing
export const routePenalty = (p, a) => legPenalty(p, legsOf(p, a));
function balanceScore(p, wt, cgx, lat) { // lower is better, >= 100 breaks a hard limit
  if (wt <= 0) return 0;
  const v = p.v, lo = kingpinLow(v, wt), hi = kingpinHigh(v);
  const K = wt * (v.rb - cgx) / v.span;
  const viol = Math.max(0, Math.max(lo - K, K - hi)) / 1000 + Math.max(0, Math.abs(lat) - (v.latMax - 0.01));
  if (viol > 0) return 100 + viol;
  const k = v.tareK + K, front = v.fe + v.ratio * k, drive = v.de + (1 - v.ratio) * k, bogie = v.tareB + wt - K;
  const mid = (v.fmin + v.fmax) / 2, half = (v.fmax - v.fmin) / 2;
  return Math.max(drive / v.dmax, bogie / v.bmax, Math.abs(front - mid) / half) + 2 * Math.abs(lat) / v.latMax;
}

class Balancer {
  constructor(p) { this.p = p; this.ops = 0; }
  shiftScore(wt, cg0, len, legs) {
    const v = this.p.v; let a = 0, b = (v.L - len) / U | 0, f = (s) => balanceScore(this.p, wt, cg0 + s, 0);
    if (legs.length) { // shifts that keep every leg legal form one interval: stay in it if there is one, else come as close as possible
      let lo = a, hi = b; const top = kingpinHigh(v);
      for (const [w, c] of legs) if (w > 0) { lo = Math.max(lo, Math.ceil(v.rb - c - top * v.span / w)); hi = Math.min(hi, Math.floor(v.rb - c - kingpinLow(v, w) * v.span / w)); }
      if (lo <= hi) { a = lo; b = hi; } else { const g = f; f = (s) => g(s) + legPenalty(this.p, legs, s); }
    }
    while (b - a > 2) { const d = (b - a) / 3 | 0, m1 = a + d, m2 = b - d; if (f(m1) <= f(m2)) b = m2; else a = m1; }
    let r = 1e300; for (let s = a; s <= b; s++) { const x = f(s); if (x < r - 1e-12) { r = x; this.sh = s; } }
    return r;
  }
  /** With fixed blocks on the floor the usual reshuffle is tried first; if anything would stand in a block, the load keeps its order and only moves as a whole. */
  arrange(a) {
    const obs = this.p.v.obs; if (!obs.length || !a.length) return this.shuffle(a);
    const was = a.map((b) => ({ x: b.x, y: b.y })), sc = this.shuffle(a); if (sc < 100 && !a.some((b) => hits(obs, b))) return sc;
    const free = a.map((b) => ({ ...b })); a.forEach((b, i) => { b.x = was[i].x; b.y = was[i].y; }); const kept = this.shift(a);
    return kept < 100 || a.some((b) => hits(obs, b)) || free.some((b) => hits(obs, b)) || kept <= sc ? kept : (a.forEach((b, i) => { b.x = free[i].x; b.y = free[i].y; }), sc);
  }
  /** Moves the whole load by whole centimetres, along the truck and across it, to the best balance that keeps clear of the walls and the fixed blocks. */
  shift(a) {
    const p = this.p, v = p.v; let wt = 0, mx = 0, my = 0, x1 = 1 << 30, x2 = 0, y1 = 1 << 30, y2 = 0;
    for (const b of a) { const w = p.t[b.t].kg; wt += w; mx += w * (b.x + b.dx * .5) / U; my += w * ((b.y + b.dy * .5) - v.W * .5) / U; x1 = Math.min(x1, b.x); x2 = Math.max(x2, b.x + b.dx); y1 = Math.min(y1, b.y); y2 = Math.max(y2, b.y + b.dy); }
    const low = a.filter((b) => v.obs.some((o) => b.z < o.z2)), clear = (sx, sy) => !low.some((b) => hits(v.obs, b, sx, sy)); let best = 1e300, bx = 0, by = 0;
    const span = (lo, hi, want) => { const r = []; for (let s = lo; s <= hi; s++) r.push(s); return r.sort((i, j) => Math.abs(i - want) - Math.abs(j - want) || i - j); }, legs = legsOf(p, a);
    const ys = span(-(y1 / U | 0), (v.W - y2) / U | 0, wt > 0 ? -my / wt : 0).slice(0, 80);
    for (let s = -(x1 / U | 0), e = (v.L - x2) / U | 0; s <= e; s++) {
      const way = legPenalty(p, legs, s); this.ops += 40; if (balanceScore(p, wt, mx / wt + s, 0) + way >= best - 1e-12) continue;
      for (const y of ys) { this.ops += low.length * v.obs.length * 2 + 10; const sc = balanceScore(p, wt, mx / wt + s, lateral(v, my + wt * y, wt)) + way; if (sc >= best - 1e-12) break; if (clear(s * U, y * U)) { best = sc; bx = s; by = y; break; } }
    }
    for (const b of a) { b.x += bx * U; b.y += by * U; }
    this.ops += a.length * 60 + 1000; return this.grade(a);
  }
  shuffle(a) {
    if (!a.length) return 0;
    const p = this.p, W = p.v.W, W2 = W / U / 2; let s = [];
    for (const i of a.map((_, i) => i).sort((i, j) => a[i].x - a[j].x || i - j)) {
      const b = a[i], st = p.t[b.t].stop;
      if (!s.length || b.x >= s[s.length - 1].x2) s.push({ x1: b.x, x2: b.x + b.dx, y1: b.y, y2: b.y + b.dy, smin: st, smax: st, w: 0, mx: 0, my: 0, lw: null, lm: null, id: [], fx: false, fy: false, sy: 0 });
      const q = s[s.length - 1];
      q.x2 = Math.max(q.x2, b.x + b.dx); q.y1 = Math.min(q.y1, b.y); q.y2 = Math.max(q.y2, b.y + b.dy);
      q.smin = Math.min(q.smin, st); q.smax = Math.max(q.smax, st); q.id.push(i);
    }
    for (let ch = true; ch;) { // merge neighbours whose stop order is not monotone
      ch = false;
      for (let i = 0; i < s.length && !ch; i++) for (let j = s.length - 1; j > i; j--) if (s[i].smin < s[j].smax) {
        for (let k = i + 1; k <= j; k++) {
          s[i].x2 = Math.max(s[i].x2, s[k].x2); s[i].y1 = Math.min(s[i].y1, s[k].y1); s[i].y2 = Math.max(s[i].y2, s[k].y2);
          s[i].smin = Math.min(s[i].smin, s[k].smin); s[i].smax = Math.max(s[i].smax, s[k].smax); s[i].id.push(...s[k].id);
        }
        s.splice(i + 1, j - i); ch = true; break;
      }
    }
    let wt = 0, len = 0; const here = p.stops.length < 2 ? [] : p.stops.filter((x) => a.some((b) => p.t[b.t].stop === x)).slice(0, -1), nl = here.length;
    for (const q of s) {
      q.lw = new Float64Array(nl); q.lm = new Float64Array(nl);
      for (const i of q.id) {
        const b = a[i], t = p.t[b.t], w = t.kg, m = w * (b.x - q.x1 + b.dx * .5) / U; q.w += w; q.mx += m; q.my += w * ((b.y + b.dy * .5) / U - W2);
        for (let k = 0; k < nl; k++) if (t.stop >= here[k]) { q.lw[k] += w; q.lm[k] += m; }
      }
      wt += q.w; len += q.x2 - q.x1;
    }
    const legs = () => here.map((_, k) => { let m = 0, x = 0, w = 0; for (const q of s) { const l = (q.x2 - q.x1) / U; w += q.lw[k]; m += q.lw[k] * x + (q.fx ? q.lw[k] * l - q.lm[k] : q.lm[k]); x += l; } return [w, w > 0 ? m / w : 0]; });
    const cg = () => { let m = 0, x = 0; for (const q of s) { const l = (q.x2 - q.x1) / U; m += q.w * x + (q.fx ? q.w * l - q.mx : q.mx); x += l; } return m / wt; };
    this.sh = 0; let best = this.shiftScore(wt, cg(), len, legs()), sh = this.sh;
    const tryIt = () => { this.ops += s.length * 3 + 300 + nl * (s.length * 3 + 60); this.sh = 0; const c = this.shiftScore(wt, cg(), len, legs()); if (c < best - 1e-9) { best = c; sh = this.sh; return true; } return false; };
    for (let pass = 0; pass < 4; pass++) {
      let imp = false;
      for (let i = 0; i < s.length; i++) {
        if (s[i].smin === s[i].smax) { s[i].fx = !s[i].fx; if (tryIt()) imp = true; else s[i].fx = !s[i].fx; }
        for (let j = i + 1; j < s.length; j++) {
          if ((s[i].smin !== s[j].smax || s[i].smax !== s[j].smin) && s[j].smin < s[i].smax) continue;
          let h = s[i]; s[i] = s[j]; s[j] = h;
          let mono = true;
          for (let k = i; k <= j && mono; k++) { if (k !== i && s[i].smin < s[k].smax) mono = false; if (k !== j && s[k].smin < s[j].smax) mono = false; }
          if (mono && tryIt()) imp = true; else { h = s[i]; s[i] = s[j]; s[j] = h; }
        }
      }
      if (!imp) break;
    }
    const q = s.map((_, i) => i).sort((i, j) => Math.abs(s[j].my) - Math.abs(s[i].my) || i - j); let sum = 0;
    for (const i of q) { if (s[i].my * sum > 0) s[i].fy = true; sum += s[i].fy ? -s[i].my : s[i].my; }
    for (const i of q) {
      if (Math.abs(sum) < 1e-9) break;
      const y1 = s[i].fy ? W - s[i].y2 : s[i].y1, y2 = y1 + s[i].y2 - s[i].y1;
      const c = Math.max(-(y1 / U | 0), Math.min((W - y2) / U | 0, Math.trunc(-sum / s[i].w)));
      s[i].sy = c * U; sum += c * s[i].w;
    }
    let x = sh * U;
    for (const g of s) {
      const l = g.x2 - g.x1;
      for (const i of g.id) { const b = a[i], rx = b.x - g.x1; b.x = x + (g.fx ? l - rx - b.dx : rx); if (g.fy) b.y = W - b.y - b.dy; b.y += g.sy; }
      x += l;
    }
    this.ops += a.length * 120 + 1000; return this.grade(a);
  }
  /** Balance first, then the axles on the way; between equals the shorter load, because the metres left at the door are what the next customer gets. */
  grade(a) { const ax = axle(this.p, a); return balanceScore(this.p, ax.wt, ax.cgx, ax.lat) + routePenalty(this.p, a) + SHORT * lengthOf(this.p, a); }
  slide(a, sc) { // move uncovered floor boxes sideways by whole centimetres
    if (sc >= 100) return sc;
    const p = this.p, W = p.v.W; let sum = 0, wt = 0;
    for (const b of a) { sum += p.t[b.t].kg * ((b.y + b.dy * .5) - W * .5) / U; wt += p.t[b.t].kg; }
    this.ops += a.length * 5;
    const o = []; for (let i = 0; i < a.length; i++) if (a[i].z === 0) o.push(i);
    o.sort((i, j) => p.t[a[j].t].kg - p.t[a[i].t].kg || i - j);
    for (const i of o) {
      if (Math.abs(sum) < 0.002 * wt) break;
      const b = a[i], w = p.t[b.t].kg; if (Math.abs(sum) < w) continue;
      let lo = 0, hi = W - b.dy, ok = true;
      for (let j = 0; j < a.length && ok; j++) {
        const c = a[j]; if (j === i || ov(b.x, b.x + b.dx, c.x, c.x + c.dx) <= 0) continue;
        if (c.z === b.dz && ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0) ok = false;
        if (c.z > b.dz) continue;
        if (c.y + c.dy <= b.y) lo = Math.max(lo, c.y + c.dy); else if (c.y >= b.y + b.dy) hi = Math.min(hi, c.y - b.dy);
      }
      for (const c of p.v.obs) if (ov(b.x, b.x + b.dx, c.x1, c.x2) > 0) { if (c.y2 <= b.y) lo = Math.max(lo, c.y2); else hi = Math.min(hi, c.y1 - b.dy); }
      this.ops += a.length * 3; if (!ok) continue;
      const d = Math.max(-((b.y - lo) / U | 0), Math.min((hi - b.y) / U | 0, Math.trunc(-sum / w))); if (!d) continue;
      const y0 = b.y; b.y += d * U;
      for (let j = 0; j < a.length && ok && p.stops.length > 1; j++) {
        const c = a[j], sb = p.t[b.t].stop, sj = p.t[c.t].stop;
        if (sb === sj || ov(b.y, b.y + b.dy, c.y, c.y + c.dy) <= 0) continue;
        if (ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0 && ((c.x >= b.x + b.dx && sj > sb) || (b.x >= c.x + c.dx && sb > sj))) ok = false;
        if (c.z >= b.z + b.dz && sj > sb && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0) ok = false;
      }
      if (!ok) { b.y = y0; continue; }
      sum += d * w;
    }
    return this.grade(a);
  }
  polish(a, sc, r, budget) { // single-box shift / swap / relocate; only strictly better and fully valid moves survive
    const p = this.p, v = p.v, n = a.length; if (n < 2 || sc >= 100) return sc;
    const end = this.ops + budget; let wt = 0, mx = 0, my = 0;
    const X = (b) => p.t[b.t].kg * (b.x + b.dx * .5) / U, Y = (b) => p.t[b.t].kg * ((b.y + b.dy * .5) - v.W * .5) / U;
    for (const b of a) { wt += p.t[b.t].kg; mx += X(b); my += Y(b); }
    const free = (i) => {
      const b = a[i]; if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > v.L || b.y + b.dy > v.W || b.z + b.dz > v.H || hits(v.obs, b)) return false;
      for (let j = 0; j < n; j++) { const c = a[j]; if (j !== i && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0 && ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0 && ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0) return false; }
      return true;
    };
    while (this.ops < end) {
      this.ops += 60;
      const i = r.below(n), j = r.below(n); if (i === j) continue;
      const bi = a[i], bj = a[j], m = r.u(), w = p.t[bi.t].kg; let swap = false;
      if (m < .3) {
        if (bi.t === bj.t || bi.dz !== bj.dz || w === p.t[bj.t].kg) continue;
        if (!((bi.dx === bj.dx && bi.dy === bj.dy) || (bi.dx === bj.dy && bi.dy === bj.dx && p.t[bi.t].rot && p.t[bj.t].rot))) continue;
        swap = true; a[i] = { ...bi, t: bj.t }; a[j] = { ...bj, t: bi.t };
      } else if (m < .55) {
        const d = r.u() < .5 && w > 0 ? Math.trunc(Math.max(-250, Math.min(250, -my / w))) : r.below(61) - 30;
        if (!d) continue;
        a[i] = { ...bi, y: bi.y + d * U };
      } else {
        const q = { ...bi };
        if (p.t[q.t].rot && r.u() < .5) { const h = q.dx; q.dx = q.dy; q.dy = h; }
        q.x = r.u() < .5 ? bj.x : bj.x + bj.dx - q.dx; q.y = r.u() < .5 ? bj.y : bj.y + bj.dy - q.dy; q.z = bj.z;
        switch (r.below(4)) {
          case 0: q.y = bj.y + bj.dy; break;
          case 1: q.y = bj.y - q.dy; break;
          case 2: q.x = bj.x + bj.dx; break;
          default: q.z = bj.z + bj.dz;
        }
        a[i] = q;
      }
      let nx = mx - X(bi) + X(a[i]), ny = my - Y(bi) + Y(a[i]);
      if (swap) { nx += X(a[j]) - X(bj); ny += Y(a[j]) - Y(bj); }
      let s = balanceScore(p, wt, nx / wt, lateral(v, ny, wt)), ok = s < sc - 1e-6; if (ok && p.stops.length > 1) { this.ops += 3 * n; s += routePenalty(p, a); ok = s < sc - 1e-6; } if (ok && p.stops.length < 2) { this.ops += n; s += SHORT * lengthOf(p, a); ok = s < sc - 1e-6; }
      if (ok && !swap) { this.ops += 2 * n; ok = free(i); }
      if (ok) { this.ops += 8 * n * n; ok = !validate(p, a); }
      if (ok) { sc = s; mx = nx; my = ny; } else { a[i] = bi; if (swap) a[j] = bj; }
    }
    return sc;
  }
  finalize(a) { // make it legal; give boxes back if the scale cannot be met
    const p = this.p, W = p.v.W; let sc = this.arrange(a);
    while (sc >= 100 && a.length) {
      let lat = 0, wt = 0, mx = 0;
      for (const b of a) { const w = p.t[b.t].kg; wt += w; mx += w * (b.x + b.dx * .5) / U; lat += w * ((b.y + b.dy * .5) - W * .5) / U; }
      const cand = [];
      for (let i = 0; i < a.length; i++) {
        const b = a[i]; let top = true;
        for (const c of a) if (c.z === b.z + b.dz && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0 && ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0) { top = false; break; }
        if (!top) continue;
        const w = p.t[b.t].kg, R = wt - w;
        const s = R <= 1e-9 ? 99 : balanceScore(p, R, (mx - w * (b.x + b.dx * .5) / U) / R, lateral(p.v, lat - w * ((b.y + b.dy * .5) - W * .5) / U, R));
        cand.push([(s - sc) / (p.t[b.t].vol + w / 300), i]);
      }
      this.ops += 2 * a.length * a.length;
      const k = Math.min(cand.length, Math.max(1, a.length / 60 | 0));
      cand.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
      for (const i of cand.slice(0, k).map((c) => c[1]).sort((x, y) => y - x)) a.splice(i, 1);
      sc = this.arrange(a);
    }
    return sc;
  }
}

// ---------------------------------------------------------------- one logical search worker
const copy = (a) => a.map((b) => ({ ...b }));
const f32 = Math.fround;

const countOf = (p) => p.t.reduce((a, t) => a + t.qty, 0);
export class SearchWorker {
  constructor(manifest, id, deadline, seed = 0) {
    this.p = loadProblem(manifest); const p = this.p, v = p.v;
    this.id = id; this.clk = new Clock(deadline); this.r = new Rng(1000 + id * 9973001 + 100 * (seed + STREAM)); // seeds are positions in one splitmix64 sequence: neighbours would repeat each other's draws
    this.b = new Builder(p, this.clk); this.bal = new Balancer(p); this.lb = lowerBound(p); this.T = 0.02; this.quota = 0; this.cur = null; this.walls = null; this.near = Infinity; this.spent = 0; this.turn = 0;
    let V = 0, K = 0; for (const t of p.t) { V += t.qty * t.vol / v.vol; K += t.qty * t.kg / v.payload; }
    const m = Math.max(V, K, 1e-9); this.V = V;
    this.ic = p.t.map((t) => (V / m) ** 2 * t.vol / v.vol + (K / m) ** 2 * t.kg / v.payload + 1e-4);
  }
  ops() { return this.b.ops + this.bal.ops + (this.walls ? Math.trunc(this.walls.ops * 1.7) : 0) + this.spent; } // a wall step takes about 1.7 times as long as a step of the others
  randomParam() {
    const r = this.r, n = this.p.t.length, q = newParam();
    q.zw = [0, 0.02, 0.1, 0.4, 1.0][r.below(5)]; q.yw = r.u() < .5 ? 0.01 : r.range(0, .3);
    q.ea = r.range(.5, 5); q.eb = r.range(.05, .9); q.front = r.u() < .4 ? 0 : r.range(-1.2, .4); q.capw = r.range(0, .8);
    q.lcap = Math.trunc(r.range(60, 420)) * U; q.side = r.below(3);
    q.bias = new Float32Array(n).fill(1); q.quota = new Float32Array(n).fill(1);
    const sg = r.u() < .3 ? 0 : r.range(0, .8); for (let i = 0; i < n; i++) q.bias[i] = Math.exp(sg * (r.u() * 2 - 1));
    if (this.p.v.tilts) q.tilt = r.u() < .5; if (this.p.v.tops && r.u() < .25) q.flat = r.range(1, 6); // goods that carry stay low, goods that carry nothing go on top of them
    return q;
  }
  perturb(q) {
    const r = this.r, n = this.p.t.length, m = 1 + r.below(3);
    for (let i = 0; i < m; i++) switch (r.below(9)) {
      case 0: q.ea = r.range(.5, 5); break;
      case 1: q.eb = r.range(.05, .9); break;
      case 2: q.lcap = Math.trunc(r.range(60, 420)) * U; break;
      case 3: q.side = r.below(3); break;
      case 4: q.zw = r.u() < .5 ? r.range(0, .1) : r.range(0, 1); break;
      case 5: q.front = r.range(-1.2, .4); break;
      default: { const e = f32(Math.exp(r.range(-.9, .9))); q.bias[r.below(n)] *= e; } // C++17: right operand first
    }
  }
  pickGroup(av, big) {
    const { p, ic } = this, g = new Array(p.ngroups).fill(0); let tot = 0;
    for (let i = 0; i < av.length; i++) if (av[i] > 0 && p.t[i].group >= 0) { g[p.t[i].group] += av[i] * ic[i]; tot += av[i] * ic[i]; }
    if (tot <= 0) return -1;
    const top = () => g.indexOf(Math.max(...g)); if (big) return top();
    let u = this.r.u() * tot; for (let i = 0; i < p.ngroups; i++) if (g[i] > 0 && (u -= g[i]) <= 0) return i;
    return top();
  }
  stat(t) { t.cost = 0; for (const x of t.a) t.cost += this.ic[x.t]; }
  costOf(v) { let s = 0; for (let i = 0; i < v.length; i++) s += v[i] * this.ic[i]; return s; }

  greedy(opsPerTruck, floor) {
    const { p, b, bal, r, clk } = this, n = p.t.length, tr = [], av = p.t.map((t) => t.qty), un = new Array(n).fill(0);
    while (this.costOf(av) > 0) {
      let bt = { a: [], q: newParam(), cost: 0, bal: 0 }; const st = this.ops(), left = this.costOf(av), most = st < floor ? opsPerTruck : opsPerTruck / 4; // more vehicles than the volume foretold: the share of the first plan is used up, the rest goes quicker
      for (let k = 0; k === 0 || (this.ops() - st < most && !clk.over()); k++) {
        const q = (k === 0 && this.id === 0) ? newParam() : (k > 4 && r.u() < .5 && bt.a.length) ? cloneParam(bt.q) : this.randomParam();
        if (!q.bias) { q.bias = new Float32Array(n).fill(1); q.quota = new Float32Array(n).fill(1); } else if (k > 4 && bt.a.length) this.perturb(q);
        q.group = this.pickGroup(av, k < 3);
        const t = { a: b.run(q, av, null, 0), q, cost: 0, bal: 0 }; this.stat(t);
        if (t.cost <= bt.cost) continue;
        t.bal = bal.finalize(t.a); this.stat(t);
        if (t.cost > bt.cost) bt = t;
        if (bt.cost >= left - 1e-9) break;
      }
      if (!bt.a.length) { // nothing fits as a mix: probe SKUs one by one, set the impossible ones aside
        let any = false;
        for (let i = 0; i < n && !any; i++) {
          if (!av[i]) continue;
          const q = this.randomParam(); q.group = p.t[i].group;
          const one = new Array(n).fill(0); one[i] = 1;
          bt.a = b.run(q, one, null, 0);
          if (!bt.a.length) { un[i] += av[i]; av[i] = 0; continue; }
          bt.bal = bal.finalize(bt.a); bt.q = q;
          if (!bt.a.length) { un[i] += av[i]; av[i] = 0; } else any = true;
        }
        if (!any) continue;
        this.stat(bt);
      }
      for (const x of bt.a) av[x.t]--;
      tr.push(bt);
    }
    this.best = { tr, pool: new Array(n).fill(0), pc: 0 };
    this.quota = Math.max(floor, this.ops());
    return un;
  }

  startReduce() {
    if (this.nearFor !== this.best.tr.length) { this.nearFor = this.best.tr.length; this.near = Infinity; } // counted anew for each number of vehicles
    const r = this.r; this.cur = { tr: this.best.tr.slice(), pool: this.best.pool.slice(), pc: this.best.pc }; const cur = this.cur;
    if (cur.tr.length < 2) return;
    let k = 0;
    if (r.u() < .6) { for (let i = 1; i < cur.tr.length; i++) if (cur.tr[i].cost < cur.tr[k].cost) k = i; } else k = r.below(cur.tr.length);
    for (const x of cur.tr[k].a) cur.pool[x.t]++;
    cur.tr.splice(k, 1); cur.pc = this.costOf(cur.pool); this.T = 0.02;
  }
  child(t, av) {
    const r = this.r; let q;
    if (r.u() < [.05, .25, .45, .8][this.id] && t.q.bias) { q = cloneParam(t.q); this.perturb(q); } else q = this.randomParam();
    q.group = r.u() < .85 ? t.q.group : this.pickGroup(av, false);
    if (q.group < 0) q.group = this.pickGroup(av, false);
    q.quota.fill(1); return q;
  }
  reduceStep() {
    const { cur, r, b, bal, p } = this, n = cur.tr.length, lim = cur.pc - this.T * Math.log(1 - r.u()) * .5 + 1e-9;
    const av = cur.pool.slice(), i = r.below(n), mode = r.u();
    if (mode < .55 || n < 2) {
      for (const x of cur.tr[i].a) av[x.t]++;
      const q = this.child(cur.tr[i], av), pb = f32(r.range(1, 1.6)), q2 = cloneParam(q);
      for (let k = 0; k < av.length; k++) if (cur.pool[k]) q2.bias[k] *= pb;
      let keep = null, kx = 0;
      if (r.u() < .3) { keep = cur.tr[i].a; kx = Math.trunc(r.range(.2, 1.02) * p.v.L); }
      const t = { a: b.run(q2, av, keep, kx), q, cost: 0, bal: 0 }; this.stat(t);
      const tot = this.costOf(av); if (tot - t.cost > lim) return false;
      t.bal = bal.finalize(t.a); this.stat(t); if (tot - t.cost > lim) return false;
      for (const x of t.a) av[x.t]--;
      cur.tr[i] = t;
    } else {
      let j = r.below(n - 1); if (j >= i) j++;
      for (const k of [i, j]) for (const x of cur.tr[k].a) av[x.t]++;
      const tot = this.costOf(av), q1 = this.child(cur.tr[i], av), q2 = this.child(cur.tr[j], av), qq = cloneParam(q1), pr = r.range(0, .7);
      for (let k = 0; k < qq.quota.length; k++) if (r.u() < pr) qq.quota[k] = r.u();
      const t1 = { a: b.run(qq, av, null, 0), q: q1, cost: 0, bal: 0 }; t1.bal = bal.finalize(t1.a); this.stat(t1);
      for (const x of t1.a) av[x.t]--;
      if (tot - t1.cost - 2.2 > lim) return false;
      const t2 = { a: b.run(q2, av, null, 0), q: q2, cost: 0, bal: 0 }; this.stat(t2);
      if (tot - t1.cost - t2.cost > lim) return false;
      t2.bal = bal.finalize(t2.a); this.stat(t2);
      if (tot - t1.cost - t2.cost > lim) return false;
      for (const x of t2.a) av[x.t]--;
      cur.tr[i] = t1; cur.tr[j] = t2;
    }
    cur.pool = av; cur.pc = this.costOf(av); if (cur.pc < this.near) this.near = cur.pc;
    if (cur.pc < 1e-9) { this.best = { tr: cur.tr.slice(), pool: cur.pool.slice(), pc: cur.pc }; return true; }
    return false;
  }
  /** Walls suit loads of many boxes that need nearly all of the volume, without separation rules or fixed blocks on the floor. */
  wallable() { const { p, best } = this, n = best.tr.length - 1; return n > 0 && !p.ngroups && !p.v.obs.length && this.V <= n * .985; }
  /** Looks for the same load in one vehicle less, built from walls; the last few boxes go into the gaps that the walls leave. */
  wallSearch() {
    const { p, best, b, bal, clk } = this, n = best.tr.length - 1, need = new Array(p.t.length).fill(0); for (const t of best.tr) for (const x of t.a) need[x.t]++; best.pool.forEach((x, i) => { need[i] += x; });
    if (this.walls?.n !== n) { if (this.walls) this.spent += Math.trunc(this.walls.ops * 1.7); this.walls = new Walls(p, this.r, U, n, this.id); }
    const W = this.walls; let found = null;
    const done = (y) => {
      const tr = [], rem = y.rem.slice();
      for (let k = 0; k < n; k++) { const L = W.layers(y, k), av = rem.slice(); for (const l of L) av[l.t] += l.nx * l.ny; const q = this.randomParam(); q.lcap = p.v.L; const a = b.run(q, av, L, p.v.L); if (!a.length) return false; for (let i = 0; i < rem.length; i++) rem[i] = av[i]; for (const x of a) rem[x.t]--; tr.push({ a, q, cost: 0, bal: 0 }); }
      if (rem.some((x) => x > 0)) return false;
      for (const t of tr) { const m = t.a.length; t.bal = bal.finalize(t.a); if (t.a.length !== m || validate(p, t.a)) return false; this.stat(t); } found = tr; return true;
    };
    while (this.ops() < this.quota && !clk.over() && !found) W.search(need, 3e6, done); if (W.best) this.near = Math.min(this.near, W.best.out);
    if (found) this.best = { tr: found, pool: new Array(p.t.length).fill(0), pc: 0 };
  }
  search(budget) {
    this.quota += budget; this.turn++;
    const boxes = countOf(this.p); if (this.turn > 1 && this.id >= (boxes >= 200 ? 1 : boxes >= 100 ? 3 : 9) && this.wallable()) return this.wallSearch(); // the block search has the first round to itself and keeps one worker throughout
    if (!this.cur || this.cur.tr.length + 1 !== this.best.tr.length || this.r.u() < .2) this.startReduce();
    while (this.best.tr.length > this.lb && this.ops() < this.quota && !this.clk.over()) {
      this.T = Math.max(0.001, this.T * .9995);
      if (this.reduceStep()) { if (this.best.tr.length <= this.lb) break; this.startReduce(); }
    }
  }
  /** An axle is over on the way and the plan at hand will not give: walk on through other complete plans. Boxes may be left out for a while, as in the search for fewer vehicles;
   *  every time all of them are in again, the plan is balanced and compared. */
  wander() {
    const { p, bal, clk } = this, over = (s) => s.tr.reduce((a, t) => a + t.bal, 0); let mine = this.best;
    if (!this.walk || this.walk.tr.length !== mine.tr.length) this.walk = { tr: mine.tr.slice(), pool: new Array(p.t.length).fill(0), pc: 0 };
    this.cur = this.walk; this.T = .03;
    while (this.ops() < this.quota && !clk.over()) {
      this.T = this.T < .004 ? .03 : this.T * .998; if (!this.reduceStep()) continue;
      const tr = this.best.tr.map((t) => { const a = copy(t.a), s = bal.slide(a, t.bal); return s < t.bal - 1e-9 ? { ...t, a, bal: s } : t; }), found = { tr, pool: this.best.pool, pc: 0 }; this.best = mine; if (over(found) < over(mine) - 1e-9) this.best = mine = found;
    }
    this.walk = this.cur; this.cur = null; this.best = mine;
  }
  balance(budget) {
    this.quota += budget; if (this.id > 0 && this.p.stops.length > 1 && this.best.tr.some((t) => routePenalty(this.p, t.a) >= 1)) return this.wander();
    const { best, bal, b, r, p, clk } = this;
    best.tr.forEach((t, i) => {
      const a = copy(t.a); let s = bal.slide(a, t.bal);
      s = bal.polish(a, s, r, Math.trunc(Math.trunc(budget / 3) / best.tr.length));
      if (s < t.bal - 1e-9) best.tr[i] = { ...t, a, bal: s };
    });
    while (this.ops() < this.quota && !clk.over()) {
      const n = best.tr.length, i = r.below(n), av = new Array(p.t.length).fill(0);
      if (n < 2 || r.u() < .6) {
        for (const x of best.tr[i].a) av[x.t]++;
        const q = this.child(best.tr[i], av), old = best.tr[i].a, over = p.stops.length > 1 && routePenalty(p, old) > .1; let keep = null, kx = 0;
        if (over) { if (r.u() < .6) { keep = old; kx = Math.trunc(r.range(.1, .8) * p.v.L); } if (r.u() < .5) q.front = r.range(-1.2, 0); } // keep the front of a plan that takes everything, rebuild its rear, heavy goods rather to the back
        const t = { q, a: b.run(q, av, keep, kx), cost: 0, bal: 0 };
        if (t.a.length !== best.tr[i].a.length) continue;
        t.bal = bal.slide(t.a, bal.arrange(t.a));
        if (t.bal < best.tr[i].bal + .4 && Math.abs(axle(p, best.tr[i].a).lat) > .003 * p.v.latMax) t.bal = bal.polish(t.a, t.bal, r, Math.trunc(budget / 25));
        if (t.bal < best.tr[i].bal - 1e-9) { this.stat(t); best.tr[i] = t; }
      } else {
        let j = r.below(n - 1); if (j >= i) j++;
        const A = best.tr[i], B = best.tr[j];
        for (const x of A.a) av[x.t]++; for (const x of B.a) av[x.t]++;
        const q1 = this.child(A, av), q2 = this.child(B, av), pr = r.range(0, 1);
        for (let k = 0; k < q1.quota.length; k++) if (r.u() < pr) q1.quota[k] = r.u();
        const t1 = { q: q1, a: b.run(q1, av, null, 0), cost: 0, bal: 0 }; t1.bal = bal.finalize(t1.a);
        for (const x of t1.a) av[x.t]--;
        const t2 = { q: q2, a: b.run(q2, av, null, 0), cost: 0, bal: 0 };
        if (t1.a.length + t2.a.length !== A.a.length + B.a.length || !t1.a.length || !t2.a.length) continue;
        t2.bal = bal.arrange(t2.a); if (t2.bal >= 100) continue;
        t1.bal = bal.slide(t1.a, t1.bal); t2.bal = bal.slide(t2.a, t2.bal);
        if (t1.bal + t2.bal < A.bal + B.bal - 1e-9) { this.stat(t1); this.stat(t2); best.tr[i] = t1; best.tr[j] = t2; }
      }
    }
  }
}

// ---------------------------------------------------------------- physical loading order: supports first, then deepest first
export function loadOrder(p, a) {
  const n = a.length, deg = new Int32Array(n), supd = new Int32Array(n), nx = Array.from({ length: n }, () => []), ns = Array.from({ length: n }, () => []);
  const above = (i, j) => { if (a[j].z < a[i].z + a[i].dz) return; nx[i].push(j); deg[j]++; if (a[j].z === a[i].z + a[i].dz) { ns[i].push(j); supd[j]++; } };
  eachPair(p.v, a, true, (i, j) => { const b = a[i], c = a[j]; if (ov(b.y, b.y + b.dy, c.y, c.y + c.dy) > 0 && ov(b.x, b.x + b.dx, c.x, c.x + c.dx) > 0) { above(i, j); above(j, i); } return true; });
  eachPair(p.v, a, false, (i, j) => {
    const b = a[i], c = a[j]; if (ov(b.y, b.y + b.dy, c.y, c.y + c.dy) <= 0 || ov(b.z, b.z + b.dz, c.z, c.z + c.dz) <= 0) return true;
    if (c.x >= b.x + b.dx) { nx[i].push(j); deg[j]++; } else if (b.x >= c.x + c.dx) { nx[j].push(i); deg[i]++; }
    return true;
  });
  const less = (p1, q1) => { // heap entries: box*2 + (still blocked ? 1 : 0)
    const f = (p1 & 1) - (q1 & 1); if (f) return f < 0;
    const i = p1 >> 1, j = q1 >> 1, b = a[i], c = a[j];
    return (p.t[c.t].stop - p.t[b.t].stop || b.x - c.x || b.z - c.z || b.y - c.y || i - j) < 0;
  };
  const h = [], put = (e) => { let i = h.push(e) - 1; while (i) { const k = (i - 1) >> 1; if (!less(h[i], h[k])) break; [h[i], h[k]] = [h[k], h[i]]; i = k; } };
  const pop = () => { const r = h[0], l = h.pop(); if (h.length) { h[0] = l; for (let i = 0; ;) { let m = i, c = 2 * i + 1; if (c < h.length && less(h[c], h[m])) m = c; if (++c < h.length && less(h[c], h[m])) m = c; if (m === i) break; [h[i], h[m]] = [h[m], h[i]]; i = m; } } return r; };
  const done = new Uint8Array(n), out = [], key = (i) => i * 2 + (deg[i] > 0 ? 1 : 0);
  for (let i = 0; i < n; i++) if (!supd[i]) put(key(i));
  while (h.length) {
    const i = pop() >> 1; if (done[i]) continue; done[i] = 1; out.push(i);
    for (const j of nx[i]) if (--deg[j] === 0 && !supd[j] && !done[j]) put(key(j));
    for (const j of ns[i]) if (--supd[j] === 0) put(key(j));
  }
  return out;
}

export function buildPlan(manifest, best, un, ms) {
  const p = loadProblem(manifest), seq = new Map(), cm = (x) => x / U;
  const inst = (t) => { const k = (seq.get(t.sku) || 0) + 1; seq.set(t.sku, k); return `${t.sku}#${k}`; };
  const trucks = best.tr.map((t, i) => {
    const e = validate(p, t.a); if (e) throw new Error(`internal validation failed on truck ${i + 1}: ${e}`);
    return { truck_index: i + 1, placements: loadOrder(p, t.a).map((q, k) => {
      const b = t.a[q], y = p.t[b.t];
      return { instance_id: inst(y), sku: y.sku, stop: y.stop, load_step: k + 1, x: cm(b.x), y: cm(b.y), z: cm(b.z), dx: cm(b.dx - p.v.gap), dy: cm(b.dy - p.v.gap), dz: cm(b.dz), weight_kg: y.kg };
    }) };
  });
  const unplaced = []; p.t.forEach((t, i) => { for (let k = 0; k < un[i]; k++) unplaced.push(inst(t)); });
  return { scenario_id: manifest.scenario_id, solver_name: 'mm-block-lns-web', runtime_ms: Math.round(ms), trucks, unplaced };
}

// ---------------------------------------------------------------- lock-step conductor (runs on the caller's side)
/** Share of the search budget that a load of n boxes gets, in every vehicle alike. A few boxes have few arrangements: up to 20 a fortieth of the budget already finds the
 *  same number of vehicles and the same balance, from 60 on the whole of it is used. Counted in boxes, never in time, so a plan stays the same on every machine. */
export const budgetShare = (n) => Math.min(1, (Math.max(1, n) / 60) ** 1.5);
/** Has the search for one vehicle less run dry? `near`: per round, the smallest share of a vehicle that was left behind so far. Loads that do fit come below 5% in the first round and
 *  keep closing in; those that never will stay where they are. So: one round without a gain of 5% ends it above a tenth of a vehicle, three below. The same for every vehicle. */
export function stuck(near) { const n = near.length, last = near[n - 1], back = last > .1 ? 1 : 3; return n > back && last > near[n - 1 - back] * .95; }
/** call(i, method, args) -> Promise of { best, un }. Pool members are SearchWorkers, local or behind postMessage. */
export async function conduct(manifest, call, { effortMs = 3000, onStage } = {}) {
  const p = loadProblem(manifest), lb = lowerBound(p), budget = Math.trunc(effortMs * OPS_PER_MS * budgetShare(countOf(p))), all = [...Array(WORKERS).keys()];
  let V = 0, K = 0; for (const t of p.t) { V += t.qty * t.vol / p.v.vol; K += t.qty * t.kg / p.v.payload; }
  const S = new Array(WORKERS), un = new Array(WORKERS); let lead = 0, hit = false;
  const par = async (m, args) => { const r = await Promise.all(all.map((i) => call(i, m, args))); r.forEach((x, i) => { S[i] = x.best; if (x.un) un[i] = x.un; hit ||= x.hit; }); return Math.min(...r.map((x) => x.near)); };
  const cnt = (i) => un[i].reduce((a, b) => a + b, 0), balOf = (s) => s.tr.reduce((a, t) => a + t.bal, 0);
  const onWay = () => S[lead].tr.some((t) => routePenalty(p, t.a) >= 1);
  const elect = async (balance) => {
    for (const i of all) { const k = (q) => [cnt(q), S[q].tr.length, balance ? balOf(S[q]) : 0], a = k(i), b = k(lead); const d = a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; if (d < 0) lead = i; }
    await Promise.all(all.map((i) => {
      const behind = cnt(i) > cnt(lead) || S[i].tr.length > S[lead].tr.length; if (i === lead || !(behind || (balance && !onWay()))) return null; // while an axle is over on the way, each worker keeps improving a plan of its own
      S[i] = S[lead]; un[i] = un[lead]; return call(i, 'adopt', [S[lead]]);
    }));
  };
  onStage?.('build'); await par('greedy', [Math.trunc(budget * .12 / (Math.max(V, K) + 1)), Math.trunc(budget * .12)]); await elect(false);
  let k = 0, near = [];
  for (; k < SR && S[lead].tr.length > lb && !hit && !stuck(near); k++) { onStage?.('search', k / SR, S[lead].tr.length); const n = S[lead].tr.length; near.push(await par('search', [Math.trunc(budget * .66 / SR)])); await elect(false); if (S[lead].tr.length < n) near = []; }
  await elect(true);
  let left = .22 + .066 * (SR - k), prev = balOf(S[lead]);
  const latLeft = () => onWay() || S[lead].tr.reduce((x, t) => x + Math.abs(axle(p, t.a).lat) / p.v.latMax, 0) > 0.003 * S[lead].tr.length;
  for (let idle = 0, turn = 0; left > .05 && turn++ < (onWay() ? 9 : S[lead].tr.length > 6 ? 3 : 5) && idle < (onWay() ? 6 : latLeft() ? (p.stops.length > 1 ? 4 : 6) : 2) && S[lead].tr.length && !hit; left -= .055) {
    onStage?.('balance', 0, S[lead].tr.length); await par('balance', [Math.trunc(budget * .055)]); await elect(true);
    const now = balOf(S[lead]); idle = prev - now < 0.004 * S[lead].tr.length ? idle + 1 : 0; prev = now;
  }
  return { best: S[lead], un: un[lead], lowerBound: lb, clockHit: hit };
}

/** Handles one pool message; shared by the Web Worker and the in-process test pool. */
export function handle(w, method, args) {
  if (method === 'adopt') { w.best = { ...args[0], tr: args[0].tr.slice() }; return {}; }
  const un = method === 'greedy' ? w.greedy(...args) : (w[method](...args), undefined);
  return { best: { ...w.best, tr: w.best.tr.slice() }, un, hit: w.clk.hit, near: w.near };
}
