// Browser port of solver/src/{model,builder,balance}.hpp and main.cpp.
// Same algorithm, same integer geometry (1 cm = 1000 units), same splitmix64 streams, same ops-based budget:
// four logical workers run in lock-step rounds, so a result does not depend on machine speed.
// Any plan leaving this file is re-checked by validate() here and again by the independent evaluator.js.

export const U = 1000;
export const WORKERS = 4;
const OPS_PER_MS = 220000;
const SR = 10; // search rounds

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
  w.vol = w.L / U * w.W / U * w.H / U / 1e6; w.span = w.rb - w.kp;
  w.tareB = w.tare * (w.tareCg - w.kp) / w.span; w.tareK = w.tare - w.tareB;
  const groups = new Map(), t = [];
  for (const e of m.items) {
    const x = { sku: e.sku, l: toU(e.length_cm), w: toU(e.width_cm), h: toU(e.height_cm), qty: e.quantity, stop: e.stop, group: -1,
      kg: e.weight_kg, cap: e.fragile ? 0 : e.max_stack_load_kg, rot: e.rotatable_xy, frag: e.fragile };
    x.vol = x.l / U * x.w / U * x.h / U / 1e6;
    if (e.incompatible_group != null) {
      if (!groups.has(e.incompatible_group)) groups.set(e.incompatible_group, groups.size);
      x.group = groups.get(e.incompatible_group);
    }
    x.nzCap = x.frag ? 1 : 1 + Math.trunc(Math.min(1000, (x.cap + 1e-7) / Math.max(x.kg, 1e-6)));
    if (x.qty > 0) t.push(x);
  }
  return { id: m.scenario_id, v: w, t, ngroups: groups.size, stops: [...new Set(t.map((x) => x.stop))].sort((a, b) => b - a) };
}
const lateral = (v, moment, wt) => moment / (wt + v.tare); // tare included, tare CG at W/2
const ov = (a1, a2, b1, b2) => (a2 < b2 ? a2 : b2) - (a1 > b1 ? a1 : b1);

function lowerBound(p) {
  let V = 0, K = 0, tall = 0; const gv = new Array(p.ngroups).fill(0), gk = gv.slice();
  for (const t of p.t) {
    V += t.qty * t.vol; K += t.qty * t.kg;
    if (2 * t.h > p.v.H) tall += t.qty * t.l * t.w;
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

/** Full re-check, independent of the builder. '' = valid. */
export function validate(p, a) {
  const v = p.v, n = a.length; let g = -1;
  for (const b of a) {
    const t = p.t[b.t];
    if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > v.L || b.y + b.dy > v.W || b.z + b.dz > v.H) return 'bounds';
    if (b.dz !== t.h || !((b.dx === t.l && b.dy === t.w) || (t.rot && b.dx === t.w && b.dy === t.l))) return 'orientation';
    if (t.group >= 0) { if (g >= 0 && g !== t.group) return 'group'; g = t.group; }
  }
  const low = [], nxt = [], area = [], head = new Int32Array(n).fill(-1);
  const add = (up, lo, ar) => { low.push(lo); nxt.push(head[up]); area.push(ar); head[up] = low.length - 1; };
  if (!eachPair(v, a, true, (i, j) => {
    const b = a[i], c = a[j], ox = ov(b.x, b.x + b.dx, c.x, c.x + c.dx); if (ox <= 0) return true;
    const oy = ov(b.y, b.y + b.dy, c.y, c.y + c.dy); if (oy <= 0) return true;
    if (ov(b.z, b.z + b.dz, c.z, c.z + c.dz) > 0) return false;
    if (c.z + c.dz === b.z) add(i, j, ox * oy); else if (b.z + b.dz === c.z) add(j, i, ox * oy);
    return true;
  })) return 'overlap';
  const load = new Float64Array(n), ord = Array.from({ length: n }, (_, i) => i).sort((i, j) => a[j].z - a[i].z || i - j);
  for (const i of ord) {
    const b = a[i];
    if (load[i] > p.t[b.t].cap + 1e-6) return 'crush';
    if (b.z === 0) continue;
    let tot = 0, x1 = 1 << 30, x2 = 0, y1 = 1 << 30, y2 = 0;
    for (let k = head[i]; k >= 0; k = nxt[k]) {
      const c = a[low[k]]; if (p.t[c.t].frag) return 'fragile';
      tot += area[k];
      x1 = Math.min(x1, Math.max(b.x, c.x)); x2 = Math.max(x2, Math.min(b.x + b.dx, c.x + c.dx));
      y1 = Math.min(y1, Math.max(b.y, c.y)); y2 = Math.max(y2, Math.min(b.y + b.dy, c.y + c.dy));
    }
    if (tot < 0.75 * b.dx * b.dy) return 'support';
    if (2 * b.x + b.dx < 2 * x1 || 2 * b.x + b.dx > 2 * x2 || 2 * b.y + b.dy < 2 * y1 || 2 * b.y + b.dy > 2 * y2) return 'cg';
    for (let k = head[i]; k >= 0; k = nxt[k]) load[low[k]] += (load[i] + p.t[b.t].kg) * area[k] / tot;
  }
  const x = axle(p, a);
  if (x.wt > v.payload + 1e-6) return 'payload';
  if (n && (x.front < v.fmin || x.front > v.fmax || x.drive > v.dmax || x.bogie > v.bmax || Math.abs(x.lat) > v.latMax)) return 'axle';
  return lifoOk(p, a) ? '' : 'lifo';
}

// ---------------------------------------------------------------- builder: candidate points + same-SKU blocks
const newParam = () => ({ zw: 0.05, yw: 0.01, ea: 2, eb: 0.3, front: 0, capw: 0.3, lcap: 1300 * U / 10, side: 0, group: -1, bias: null, quota: null });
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
    this.pts = []; this.dorm = [];
  }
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
    if (keep) {
      const k = keep.slice().sort((a, b) => a.z - b.z || a.x - b.x || a.y - b.y);
      let mx = 1 << 30; for (const b of k) if (b.x < mx) mx = b.x;
      for (const b of k) if (b.x - mx + b.dx <= keepX && rem[b.t] > 0) this.tryPlace(b.x - mx, b.y, b.z, b.dx, b.dy, b.t, 1, 1, 1);
    }
    for (const s of p.stops) {
      this.types = []; for (let i = 0; i < rem.length; i++) if (rem[i] > 0 && p.t[i].stop === s) this.types.push(i);
      if (!this.types.length) continue;
      for (const a of this.dorm) { this.hst[this.slot(a.x, a.y, a.z, a.right)] = 1; this.pts.push(a); }
      this.dorm.length = 0;
      while (this.step()) if (this.clk.over()) break;
      if (this.clk.hit && this.blk.length) break;
    }
    const r = [];
    for (const b of this.blk) {
      const dz = p.t[b.t].h;
      for (let k = 0; k < b.nz; k++) for (let j = 0; j < b.ny; j++) for (let i = 0; i < b.nx; i++) r.push({ x: b.x1 + i * b.dx, y: b.y1 + j * b.dy, z: b.z1 + k * dz, dx: b.dx, dy: b.dy, dz, t: b.t });
    }
    return r;
  }

  reach() { // subset-sum reachability per cm: how much of a gap can still be filled
    const { rem, p } = this;
    const dp = (r, z) => {
      const s = new Set();
      for (let i = 0; i < rem.length; i++) if (rem[i] > 0) {
        const t = p.t[i];
        if (z) s.add((t.h + U - 1) / U | 0); else { s.add((t.w + U - 1) / U | 0); if (t.rot) s.add((t.l + U - 1) / U | 0); }
      }
      const ds = [...s].sort((a, b) => a - b); r.fill(0);
      for (let c = 1; c < r.length; c++) { let m = r[c - 1]; for (const d of ds) { if (d > c) break; const x = r[c - d] + d; if (x > m) m = x; } r[c] = m; }
      this.ops += r.length * ds.length;
    };
    dp(this.ry, false); dp(this.rz, true);
  }

  push(box, w) {
    this.ops += 5; const load = this.load;
    load[box] += w; this.undo.push(box, w);
    if (load[box] > this.cap[box] + 1e-7) return false;
    for (let i = this.ss[box], e = i + this.sc[box]; i < e; i++) if (!this.push(this.si[i], w * this.sw[i])) return false;
    return true;
  }

  tryPlace(x, y, z, dx, dy, ti, nx, ny, nz) {
    const p = this.p, v = p.v, t = p.t[ti], blk = this.blk;
    const x2 = x + nx * dx, y2 = y + ny * dy, z2 = z + nz * t.h, stop = t.stop;
    if (x < 0 || y < 0 || z < 0 || x2 > v.L || y2 > v.W || z2 > v.H) return false;
    const n = nx * ny * nz;
    if (n > this.rem[ti] || this.weight + n * t.kg > v.payload + 1e-9) return false;
    let contact = 0; const on = [];
    this.ops += blk.length * 2 + 20;
    for (let i = 0; i < blk.length; i++) {
      const b = blk[i], oy = ov(y, y2, b.y1, b.y2); if (oy <= 0) continue;
      const ox = ov(x, x2, b.x1, b.x2), oz = ov(z, z2, b.z1, b.z2);
      if (ox > 0) {
        if (oz > 0) return false;
        if (b.z1 >= z2) { if (b.z1 === z2 || b.stop > stop) return false; }
        else {
          if (stop > b.stop) return false;
          if (b.z2 === z) { if (b.frag) return false; contact += ox * oy; on.push(b); }
        }
      } else if (oz > 0) { if (b.x1 >= x2 ? b.stop > stop : stop > b.stop) return false; }
    }
    if (z > 0 && contact < 0.7501 * (x2 - x) * (y2 - y)) return false;
    this.ops += n * 15;
    const { load, cap, ss, sc, si, sw } = this, supMark = si.length, boxMark = load.length, colKg = nz * t.kg;
    this.undo = []; let ok = true;
    for (let k = 0; k < nz && ok; k++) for (let j = 0; j < ny && ok; j++) for (let i = 0; i < nx && ok; i++) {
      const id = load.length;
      load.push((nz - 1 - k) * t.kg); cap.push(t.cap); ss.push(si.length); sc.push(0);
      if (load[id] > cap[id] + 1e-7) { ok = false; break; }
      if (k > 0) { si.push(id - nx * ny); sw.push(1); sc[id] = 1; continue; }
      if (z === 0) continue;
      const bx = x + i * dx, by = y + j * dy; let X1 = 1 << 30, X2 = 0, Y1 = 1 << 30, Y2 = 0, tot = 0;
      const c0 = si.length;
      for (const b of on) {
        const ax1 = Math.max(bx, b.x1), ax2 = Math.min(bx + dx, b.x2), ay1 = Math.max(by, b.y1), ay2 = Math.min(by + dy, b.y2);
        if (ax1 >= ax2 || ay1 >= ay2) continue;
        const top = b.first + (b.nz - 1) * b.nx * b.ny;
        for (let jj = (ay1 - b.y1) / b.dy | 0, je = (ay2 - 1 - b.y1) / b.dy | 0; jj <= je; jj++)
          for (let ii = (ax1 - b.x1) / b.dx | 0, ie = (ax2 - 1 - b.x1) / b.dx | 0; ii <= ie; ii++) {
            const ar = ov(ax1, ax2, b.x1 + ii * b.dx, b.x1 + (ii + 1) * b.dx) * ov(ay1, ay2, b.y1 + jj * b.dy, b.y1 + (jj + 1) * b.dy);
            si.push(top + jj * b.nx + ii); sw.push(ar); tot += ar;
          }
        X1 = Math.min(X1, ax1); X2 = Math.max(X2, ax2); Y1 = Math.min(Y1, ay1); Y2 = Math.max(Y2, ay2);
      }
      const nc = si.length - c0; this.ops += nc * 8 + 20;
      if (tot < 0.7501 * dx * dy || 2 * bx + dx < 2 * X1 || 2 * bx + dx > 2 * X2 || 2 * by + dy < 2 * Y1 || 2 * by + dy > 2 * Y2) { ok = false; break; }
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
    const c = { x1: x, y1: y, z1: z, x2, y2, z2, t: ti, stop, dx, dy, nx, ny, nz, first: boxMark, frag: t.frag };
    blk.push(c); this.addPoints(c);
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
    for (const b of this.blk) if (b.x1 <= x && x < b.x2 && b.y1 <= yy && yy < b.y2 && b.z2 <= z && b.z2 > r) r = b.z2;
    return r;
  }
  slideX(x, y, z, right) {
    let r = 0; const yy = right ? y - 1 : y;
    for (const b of this.blk) if (b.x2 <= x && b.y1 <= yy && yy < b.y2 && b.z1 <= z && z < b.z2 && b.x2 > r) r = b.x2;
    return r;
  }
  slideY(x, y, z, right) {
    let r = right ? this.p.v.W : 0;
    for (const b of this.blk) {
      if (b.x1 > x || x >= b.x2 || b.z1 > z || z >= b.z2) continue;
      if (!right && b.y2 <= y && b.y2 > r) r = b.y2;
      if (right && b.y1 >= y && b.y1 < r) r = b.y1;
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
    for (let i = 0; i < blk.length; i++) {
      const b = blk[i], ix = b.x1 <= ax && ax < b.x2, iy = b.y1 <= yy && yy < b.y2, iz = b.z1 <= az && az < b.z2;
      if (ix && iy && iz) { retire(3); return true; }
      if (iy && iz && b.x1 > ax) rx = Math.min(rx, b.x1 - ax);
      if (ix && iy && b.z1 > az) rz = Math.min(rz, b.z1 - az);
      if (ix && iz) { if (!right && b.y1 > ay) ry = Math.min(ry, b.y1 - ay); if (right && b.y2 < ay) ry = Math.min(ry, ay - b.y2); }
    }
    const cs = [], xr = 1 - 2 * ax / v.L, left = v.payload - this.weight;
    const lg = (x) => ln[(x + 500) / U | 0], lnN = (n) => (n < ln.length ? ln[n] : Math.log(n));
    for (const ti of this.types) {
      const t = p.t[ti];
      if (rem[ti] <= 0 || t.h > rz || t.kg > left + 1e-9) continue;
      const maxN = Math.trunc(Math.min(rem[ti], (left + 1e-9) / Math.max(t.kg, 1e-9)));
      let base = this.lbias[ti] + q.front * xr * this.ldens[ti] + q.eb * this.lvol[ti];
      if (az === 0) base += q.capw * this.lcap[ti];
      for (let o = 0; o < (t.rot && t.l !== t.w ? 2 : 1); o++) {
        const dx = o ? t.w : t.l, dy = o ? t.l : t.w;
        if (dx > rx || dy > ry) continue;
        const nzM = Math.min(rz / t.h | 0, t.nzCap, maxN);
        for (let nz = nzM; nz >= 1; nz = (nz > nzM - 2 && nz > 1) ? nz - 1 : (nz > 1 ? 1 : 0)) {
          const uz = nz * t.h, lz = rz - uz, closed = t.frag || nz === t.nzCap;
          const hz = closed ? rz : uz + (lz - Math.min(lz, rz_[lz / U | 0] * U));
          const bz = base + q.ea * (lg(uz) - lg(hz)) + q.eb * lnN(nz), nyM = Math.min(ry / dy | 0, maxN / nz | 0);
          for (let ny = nyM; ny >= 1; ny--) {
            if (nyM - ny > 5 && ny > 1) continue;
            const uy = ny * dy, ly = ry - uy, hy = uy + (ly - Math.min(ly, ry_[ly / U | 0] * U));
            const by = bz + q.ea * (lg(uy) - lg(hy)) + q.eb * lnN(ny);
            const nxM = Math.min(rx / dx | 0, (maxN / nz | 0) / ny | 0, Math.max(1, q.lcap / dx | 0));
            for (let nx = 1; nx <= nxM; nx++) {
              if (nx > 4 && nx < nxM) continue;
              this.ops += 25; cs.push({ sc: by + q.eb * lnN(nx), t: ti, dx, dy, nx, ny, nz });
            }
          }
        }
      }
    }
    const cmp = (a, b) => b.sc - a.sc || a.t - b.t || a.dx - b.dx || a.nx - b.nx || b.ny - a.ny || b.nz - a.nz;
    const n = cs.length;
    for (let i = 0; i < n && i < 60; i++) {
      if (i < 6) { let m = i; for (let j = i + 1; j < n; j++) if (cmp(cs[j], cs[m]) < 0) m = j; if (m !== i) { const s = cs[i]; cs[i] = cs[m]; cs[m] = s; } }
      else if (i === 6) { const r = cs.slice(6).sort(cmp); for (let j = 0; j < r.length; j++) cs[6 + j] = r[j]; }
      const c = cs[i];
      if (this.tryPlace(ax, right ? ay - c.ny * c.dy : ay, az, c.dx, c.dy, c.t, c.nx, c.ny, c.nz)) return true;
    }
    retire(2); return true;
  }
}

// ---------------------------------------------------------------- balancer: order / mirror / shift X slabs, then polish
function balanceScore(p, wt, cgx, lat) { // lower is better, >= 100 breaks a hard limit
  if (wt <= 0) return 0;
  const v = p.v, m = 0.5;
  const lo = Math.max((v.fmin + m * v.ratio - v.fe) / v.ratio - v.tareK, wt + v.tareB - v.bmax + m);
  const hi = Math.min((v.fmax - m * v.ratio - v.fe) / v.ratio - v.tareK, (v.dmax - m - v.de) / (1 - v.ratio) - v.tareK);
  const K = wt * (v.rb - cgx) / v.span;
  const viol = Math.max(0, Math.max(lo - K, K - hi)) / 1000 + Math.max(0, Math.abs(lat) - (v.latMax - 0.01));
  if (viol > 0) return 100 + viol;
  const k = v.tareK + K, front = v.fe + v.ratio * k, drive = v.de + (1 - v.ratio) * k, bogie = v.tareB + wt - K;
  const mid = (v.fmin + v.fmax) / 2, half = (v.fmax - v.fmin) / 2;
  return Math.max(drive / v.dmax, bogie / v.bmax, Math.abs(front - mid) / half) + 2 * Math.abs(lat) / v.latMax;
}

class Balancer {
  constructor(p) { this.p = p; this.ops = 0; }
  shiftScore(wt, cg0, len) {
    const f = (s) => balanceScore(this.p, wt, cg0 + s, 0);
    let a = 0, b = (this.p.v.L - len) / U | 0;
    while (b - a > 2) { const d = (b - a) / 3 | 0, m1 = a + d, m2 = b - d; if (f(m1) <= f(m2)) b = m2; else a = m1; }
    let r = 1e300; for (let s = a; s <= b; s++) { const x = f(s); if (x < r - 1e-12) { r = x; this.sh = s; } }
    return r;
  }
  arrange(a) {
    if (!a.length) return 0;
    const p = this.p, W = p.v.W, W2 = W / U / 2; let s = [];
    for (const i of a.map((_, i) => i).sort((i, j) => a[i].x - a[j].x || i - j)) {
      const b = a[i], st = p.t[b.t].stop;
      if (!s.length || b.x >= s[s.length - 1].x2) s.push({ x1: b.x, x2: b.x + b.dx, y1: b.y, y2: b.y + b.dy, smin: st, smax: st, w: 0, mx: 0, my: 0, id: [], fx: false, fy: false, sy: 0 });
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
    let wt = 0, len = 0;
    for (const q of s) {
      for (const i of q.id) { const b = a[i], w = p.t[b.t].kg; q.w += w; q.mx += w * (b.x - q.x1 + b.dx * .5) / U; q.my += w * ((b.y + b.dy * .5) / U - W2); }
      wt += q.w; len += q.x2 - q.x1;
    }
    const cg = () => { let m = 0, x = 0; for (const q of s) { const l = (q.x2 - q.x1) / U; m += q.w * x + (q.fx ? q.w * l - q.mx : q.mx); x += l; } return m / wt; };
    this.sh = 0; let best = this.shiftScore(wt, cg(), len), sh = this.sh;
    const tryIt = () => { this.ops += s.length * 3 + 300; this.sh = 0; const c = this.shiftScore(wt, cg(), len); if (c < best - 1e-9) { best = c; sh = this.sh; return true; } return false; };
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
    this.ops += a.length * 120 + 1000;
    const ax = axle(p, a); return balanceScore(p, ax.wt, ax.cgx, ax.lat);
  }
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
    const ax = axle(p, a); return balanceScore(p, ax.wt, ax.cgx, ax.lat);
  }
  polish(a, sc, r, budget) { // single-box shift / swap / relocate; only strictly better and fully valid moves survive
    const p = this.p, v = p.v, n = a.length; if (n < 2 || sc >= 100) return sc;
    const end = this.ops + budget; let wt = 0, mx = 0, my = 0;
    const X = (b) => p.t[b.t].kg * (b.x + b.dx * .5) / U, Y = (b) => p.t[b.t].kg * ((b.y + b.dy * .5) - v.W * .5) / U;
    for (const b of a) { wt += p.t[b.t].kg; mx += X(b); my += Y(b); }
    const free = (i) => {
      const b = a[i]; if (b.x < 0 || b.y < 0 || b.z < 0 || b.x + b.dx > v.L || b.y + b.dy > v.W || b.z + b.dz > v.H) return false;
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
      const s = balanceScore(p, wt, nx / wt, lateral(v, ny, wt)); let ok = s < sc - 1e-6;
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

export class SearchWorker {
  constructor(manifest, id, deadline, seed = 0) {
    this.p = loadProblem(manifest); const p = this.p, v = p.v;
    this.id = id; this.clk = new Clock(deadline); this.r = new Rng(1000 + id + 100 * seed);
    this.b = new Builder(p, this.clk); this.bal = new Balancer(p); this.lb = lowerBound(p); this.T = 0.02; this.quota = 0; this.cur = null;
    let V = 0, K = 0; for (const t of p.t) { V += t.qty * t.vol / v.vol; K += t.qty * t.kg / v.payload; }
    const m = Math.max(V, K, 1e-9);
    this.ic = p.t.map((t) => (V / m) ** 2 * t.vol / v.vol + (K / m) ** 2 * t.kg / v.payload + 1e-4);
  }
  ops() { return this.b.ops + this.bal.ops; }
  randomParam() {
    const r = this.r, n = this.p.t.length, q = newParam();
    q.zw = [0, 0.02, 0.1, 0.4, 1.0][r.below(5)]; q.yw = r.u() < .5 ? 0.01 : r.range(0, .3);
    q.ea = r.range(.5, 5); q.eb = r.range(.05, .9); q.front = r.u() < .4 ? 0 : r.range(-1.2, .4); q.capw = r.range(0, .8);
    q.lcap = Math.trunc(r.range(60, 420)) * U; q.side = r.below(3);
    q.bias = new Float32Array(n).fill(1); q.quota = new Float32Array(n).fill(1);
    const sg = r.u() < .3 ? 0 : r.range(0, .8); for (let i = 0; i < n; i++) q.bias[i] = Math.exp(sg * (r.u() * 2 - 1));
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
      let bt = { a: [], q: newParam(), cost: 0, bal: 0 }; const st = this.ops(), left = this.costOf(av);
      for (let k = 0; k === 0 || (this.ops() - st < opsPerTruck && !clk.over()); k++) {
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
    cur.pool = av; cur.pc = this.costOf(av);
    if (cur.pc < 1e-9) { this.best = { tr: cur.tr.slice(), pool: cur.pool.slice(), pc: cur.pc }; return true; }
    return false;
  }
  search(budget) {
    this.quota += budget;
    if (!this.cur || this.cur.tr.length + 1 !== this.best.tr.length || this.r.u() < .2) this.startReduce();
    while (this.best.tr.length > this.lb && this.ops() < this.quota && !this.clk.over()) {
      this.T = Math.max(0.001, this.T * .9995);
      if (this.reduceStep()) { if (this.best.tr.length <= this.lb) break; this.startReduce(); }
    }
  }
  balance(budget) {
    const { best, bal, b, r, p, clk } = this; this.quota += budget;
    best.tr.forEach((t, i) => {
      const a = copy(t.a); let s = bal.slide(a, t.bal);
      s = bal.polish(a, s, r, Math.trunc(Math.trunc(budget / 3) / best.tr.length));
      if (s < t.bal - 1e-9) best.tr[i] = { ...t, a, bal: s };
    });
    while (this.ops() < this.quota && !clk.over()) {
      const n = best.tr.length, i = r.below(n), av = new Array(p.t.length).fill(0);
      if (n < 2 || r.u() < .6) {
        for (const x of best.tr[i].a) av[x.t]++;
        const q = this.child(best.tr[i], av), t = { q, a: b.run(q, av, null, 0), cost: 0, bal: 0 };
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
      return { instance_id: inst(y), sku: y.sku, stop: y.stop, load_step: k + 1, x: cm(b.x), y: cm(b.y), z: cm(b.z), dx: cm(b.dx), dy: cm(b.dy), dz: cm(b.dz), weight_kg: y.kg };
    }) };
  });
  const unplaced = []; p.t.forEach((t, i) => { for (let k = 0; k < un[i]; k++) unplaced.push(inst(t)); });
  return { scenario_id: manifest.scenario_id, solver_name: 'mm-block-lns-web', runtime_ms: Math.round(ms), trucks, unplaced };
}

// ---------------------------------------------------------------- lock-step conductor (runs on the caller's side)
/** call(i, method, args) -> Promise of { best, un }. Pool members are SearchWorkers, local or behind postMessage. */
export async function conduct(manifest, call, { effortMs = 3000, onStage } = {}) {
  const p = loadProblem(manifest), lb = lowerBound(p), budget = effortMs * OPS_PER_MS, all = [...Array(WORKERS).keys()];
  let V = 0, K = 0; for (const t of p.t) { V += t.qty * t.vol / p.v.vol; K += t.qty * t.kg / p.v.payload; }
  const S = new Array(WORKERS), un = new Array(WORKERS); let lead = 0, hit = false;
  const par = async (m, args) => { const r = await Promise.all(all.map((i) => call(i, m, args))); r.forEach((x, i) => { S[i] = x.best; if (x.un) un[i] = x.un; hit ||= x.hit; }); };
  const cnt = (i) => un[i].reduce((a, b) => a + b, 0), balOf = (s) => s.tr.reduce((a, t) => a + t.bal, 0);
  const elect = async (balance) => {
    for (const i of all) { const k = (q) => [cnt(q), S[q].tr.length, balance ? balOf(S[q]) : 0], a = k(i), b = k(lead); const d = a[0] - b[0] || a[1] - b[1] || a[2] - b[2]; if (d < 0) lead = i; }
    await Promise.all(all.map((i) => {
      if (i === lead || !(balance || cnt(i) > cnt(lead) || S[i].tr.length > S[lead].tr.length)) return null;
      S[i] = S[lead]; un[i] = un[lead]; return call(i, 'adopt', [S[lead]]);
    }));
  };
  onStage?.('build'); await par('greedy', [Math.trunc(budget * .12 / (Math.max(V, K) + 1)), Math.trunc(budget * .12)]); await elect(false);
  let k = 0;
  for (; k < SR && S[lead].tr.length > lb && !hit; k++) { onStage?.('search', k / SR, S[lead].tr.length); await par('search', [Math.trunc(budget * .66 / SR)]); await elect(false); }
  await elect(true);
  let left = .22 + .066 * (SR - k), prev = balOf(S[lead]);
  const latLeft = () => S[lead].tr.reduce((x, t) => x + Math.abs(axle(p, t.a).lat) / p.v.latMax, 0) > 0.003 * S[lead].tr.length;
  for (let idle = 0; left > .05 && idle < (latLeft() ? 6 : 2) && S[lead].tr.length && !hit; left -= .055) {
    onStage?.('balance', 0, S[lead].tr.length); await par('balance', [Math.trunc(budget * .055)]); await elect(true);
    const now = balOf(S[lead]); idle = prev - now < 0.004 * S[lead].tr.length ? idle + 1 : 0; prev = now;
  }
  return { best: S[lead], un: un[lead], lowerBound: lb, clockHit: hit };
}

/** Handles one pool message; shared by the Web Worker and the in-process test pool. */
export function handle(w, method, args) {
  if (method === 'adopt') { w.best = { ...args[0], tr: args[0].tr.slice() }; return {}; }
  const un = method === 'greedy' ? w.greedy(...args) : (w[method](...args), undefined);
  return { best: { ...w.best, tr: w.best.tr.slice() }, un, hit: w.clk.hit };
}
