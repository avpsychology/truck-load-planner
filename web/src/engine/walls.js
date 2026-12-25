// Wall packer for dense loads of many small boxes. The block builder in solver.js places one block after another and loses a few percent of the space in odd corners;
// a load that needs 90% of the volume has to be cut into walls: slices of the load space, each as deep as a whole number of boxes, made of columns side by side,
// each column a pile of layers, each layer a plain grid of one product. Walls that turned out well are kept in a pool and recombined.
// Pure search aid: whatever it proposes is balanced and validated by solver.js like any other plan, and judged by the evaluator afterwards.

const ov = (a1, a2, b1, b2) => (a2 < b2 ? a2 : b2) - (a1 > b1 ? a1 : b1);

/** Each worker searches in its own way, because the time to a full packing varies a lot from one way to the next: walls taken out per round, new walls per step, how freely the next wall is drawn. */
const MOODS = [{ out: 19, gen: 3, draw: .5 }, { out: 13, gen: 3, draw: .3 }, { out: 11, gen: 4, draw: .5 }, { out: 19, gen: 2, draw: .5 }];
const HOT = .004, COLD = .0004, PATIENCE = 200; // annealing in shares of the load space, rounds without a gain before starting over

export class Walls {
  /** p: problem of solver.js, r: random stream, U: units per cm, n: vehicles the whole load is to go into, id: which of the four temperaments below */
  constructor(p, r, U, n = 1, id = 0) {
    this.p = p; this.r = r; this.U = U; this.n = n; this.ops = 0; const v = p.v; this.W = v.W; this.H = Math.floor(v.H / U);
    this.ways = p.t.map((t) => t.ways.filter((q) => !q.tilt || t.lies)); Object.assign(this, MOODS[id % MOODS.length]); this.pool = new Map(); this.piles = new Map(); this.keys = new Set(); this.best = null;
    const H = this.H + 1; this.val = new Float64Array(H); this.used = new Int16Array(H); this.from = new Int16Array(H); this.opt = new Int16Array(H);
    this.vol = p.t.map((t) => t.l * t.w * t.h / (v.L * v.W * v.H)); // share of the whole load space
  }
  /** Depths worth trying for one stop: whole numbers of a box side, up to about 1.7 m or one box. */
  depths(stop, rem) {
    const s = new Set(), U = this.U; this.p.t.forEach((t, i) => { if (rem[i] > 0 && t.stop === stop) for (const q of this.ways[i]) for (let k = 1; k * q.dx <= Math.max(q.dx, 170 * U) && k <= 4; k++) if (k * q.dx <= this.p.v.L) s.add(k * q.dx); });
    return [...s].sort((a, b) => a - b);
  }
  /** A pile for a floor of D x c: the best known one that the stock still allows, now and then (and whenever none fits) a new one. -> { P: layers, n: [[product, boxes]] } */
  pick(D, c, rem, stop, bias) {
    const key = D * 4096 + c / 64 + stop * 1e13, L = this.piles.get(key) || this.piles.set(key, []).get(key); let top = null, score = 0; this.ops += L.length * 6 + 10;
    for (const x of L) { let s = 0; for (const [i, n] of x.n) { if (rem[i] < n) { s = 0; break; } s += n * this.vol[i] * bias[i]; } if (s > score) { score = s; top = x; } }
    if (top && this.r.u() < (L.length < 6 ? .4 : .85)) return top;
    const P = this.column(D, c, rem, stop, bias); if (!P) return top; const m = new Map(); let s = 0; for (const o of P) m.set(o.i, (m.get(o.i) || 0) + o.n); const n = [...m].sort((a, b) => a[0] - b[0]); for (const [i, k] of n) s += k * this.vol[i] * bias[i];
    const id = n.join('|'); if (!L.some((x) => x.id === id)) { if (L.length >= 28) L.splice(this.r.below(28), 1); L.push({ P, n, id }); } return s > score ? L.find((x) => x.id === id) : top;
  }
  /** Best pile on a floor of D x c: a bounded knapsack over the height, then the layers are put in an order that holds. */
  column(D, c, rem, stop, bias) {
    const { p, U, H, val, used, from, opt } = this, O = [];
    for (let i = 0; i < p.t.length; i++) {
      const t = p.t[i]; if (rem[i] <= 0 || t.stop !== stop) continue;
      for (const q of this.ways[i]) {
        let nx = Math.floor(D / q.dx), ny = Math.floor(c / q.dy); if (!nx || !ny) continue;
        if (nx * ny > rem[i]) { const a = Math.min(nx, Math.floor(rem[i] / Math.min(ny, rem[i]))), b = Math.min(ny, Math.floor(rem[i] / a)); nx = a; ny = b; }
        const n = nx * ny, cover = n * q.dx * q.dy / (D * c); if (cover < .4) continue;
        const top = t.frag || q.tilt; O.push({ i, q, nx, ny, n, h: Math.ceil(q.dz / U), v: n * this.vol[i] * bias[i], max: top ? 1 : Math.min(Math.floor(rem[i] / n), t.nzCap), ex: nx * q.dx, ey: ny * q.dy, top });
      }
    }
    if (!O.length) return null; this.ops += O.length * (H + 40);
    val.fill(0); from.fill(-1); opt.fill(-1);
    for (let o = 0; o < O.length; o++) {
      const { h, v, max } = O[o]; used.fill(0); if (h > H) continue;
      for (let y = h; y <= H; y++) { const x = val[y - h] + v; if (x > val[y] + 1e-15 && (opt[y - h] === o ? used[y - h] : 0) < max) { val[y] = x; opt[y] = o; from[y] = y - h; used[y] = (opt[y - h] === o ? used[y - h] : 0) + 1; } }
    }
    let y = 0; for (let k = 1; k <= H; k++) if (val[k] > val[y] + 1e-15) y = k;
    const L = []; for (let g = 0; opt[y] >= 0 && g < 200; g++) { L.push(O[opt[y]]); y = from[y]; }
    return this.pile(L, rem);
  }
  /** Orders the layers (strong and wide ones below), drops what would not stand, be crushed or exceed the stock. */
  pile(L, rem) {
    const { p } = this, cap = (o) => p.t[o.i].cap / (o.q.dx * o.q.dy), key = (o) => (o.top ? -1 : 0); L.sort((a, b) => key(b) - key(a) || b.ex * b.ey - a.ex * a.ey || cap(b) - cap(a) || a.i - b.i);
    let out = this.stand(L, rem); if (out.length < L.length) { const M = L.slice().sort((a, b) => key(b) - key(a) || cap(b) - cap(a) || b.ex * b.ey - a.ex * a.ey || a.i - b.i), alt = this.stand(M, rem), sum = (x) => x.reduce((s, o) => s + o.v, 0); if (sum(alt) > sum(out)) out = alt; }
    return out.length ? out : null;
  }
  stand(L, rem) {
    const { p, U } = this, left = new Map(), out = []; let z = 0;
    for (const o of L) {
      const t = p.t[o.i], have = left.get(o.i) ?? rem[o.i]; if (have < o.n || z + o.q.dz > p.v.H) continue; const low = out.at(-1);
      if (low) { // the outermost box of the grid is the one with the least below it
        const b = p.t[low.i]; if (low.top || (b.own && b.code !== t.code)) continue; const gx = Math.max(0, o.ex - low.ex), gy = Math.max(0, o.ey - low.ey); if ((o.q.dx - gx) * (o.q.dy - gy) < .76 * o.q.dx * o.q.dy || 2 * gx > o.q.dx || 2 * gy > o.q.dy) continue;
      }
      out.push(o); if (!this.carries(out)) { out.pop(); continue; } left.set(o.i, have - o.n); z += o.q.dz;
    }
    return out;
  }
  /** Loads passed down layer by layer in proportion to the contact area, box by box. */
  carries(P) {
    const { p } = this; let up = null;
    for (let k = P.length - 1; k >= 0; k--) {
      const o = P[k], t = p.t[o.i], load = new Float64Array(o.n);
      if (up) for (let a = 0; a < up.o.nx; a++) for (let b = 0; b < up.o.ny; b++) {
        const { dx, dy } = up.o.q, x = a * dx, y = b * dy, w = p.t[up.o.i].kg + up.load[a * up.o.ny + b]; let tot = 0; const hit = [];
        for (let i = Math.floor(x / o.q.dx); i < o.nx && i * o.q.dx < x + dx; i++) for (let j = Math.floor(y / o.q.dy); j < o.ny && j * o.q.dy < y + dy; j++) { const s = ov(x, x + dx, i * o.q.dx, (i + 1) * o.q.dx) * ov(y, y + dy, j * o.q.dy, (j + 1) * o.q.dy); tot += s; hit.push(i * o.ny + j, s); }
        for (let h = 0; h < hit.length; h += 2) load[hit[h]] += w * hit[h + 1] / tot;
      }
      this.ops += o.n * 6; if (up) for (const x of load) if (x > t.cap + 1e-7) return false; up = { o, load };
    }
    return true;
  }
  /** One wall of depth D out of what is left, or null. */
  wall(D, rem0, stop, bias) {
    const { p, r, U } = this, rem = rem0.slice(), cols = []; let w = this.W, v = 0; const S = new Set();
    p.t.forEach((t, i) => { if (rem[i] > 0 && t.stop === stop) for (const q of this.ways[i]) if (q.dx <= D) S.add(q.dy); }); const sides = [...S].sort((a, b) => a - b); if (!sides.length) return null;
    // widest sum of box sides that still fits in each cm: a column is only worth its width if the rest of the wall can be filled too
    const n = Math.floor(w / U), fit = this.fit ??= new Int32Array(n + 1); fit.fill(0); for (let c = 1; c <= n; c++) { let m = fit[c - 1]; for (const s of sides) { const k = Math.ceil(s / U); if (k > c) break; m = Math.max(m, fit[c - k] + k); } fit[c] = m; } this.ops += n * sides.length;
    while (w > 0) {
      const C = new Set(); for (const s of sides) for (let k = 1; k * s <= w; k++) C.add(k * s); let list = [...C]; if (!list.length) break; const waste = (c) => (w - c) / U - fit[Math.floor((w - c) / U)], least = Math.min(...list.map(waste)); list = list.filter((c) => waste(c) <= least + 3);
      let top = null, score = -1; for (let k = 0, m = Math.min(7, list.length); k < m; k++) { const j = k + r.below(list.length - k), c = list[j]; list[j] = list[k]; const x = this.pick(D, c, rem, stop, bias); if (!x) continue; let s = 0; for (const [i, k] of x.n) s += k * this.vol[i] * bias[i]; s *= r.range(.94, 1) / (c + waste(c) * U); if (s > score) { score = s; top = { c, P: x.P }; } }
      if (!top) break; for (const o of top.P) { rem[o.i] -= o.n; v += o.n * this.vol[o.i]; } cols.push(top); w -= top.c;
    }
    return cols.length ? this.made(D, stop, cols, rem0, rem, v) : null;
  }
  keep(w) { const k = w.D + ':' + w.stop + ':' + w.use.join(); if (this.keys.has(k)) return; this.keys.add(k); const l = this.pool.get(w.stop) || this.pool.set(w.stop, []).get(w.stop); l.push(w); if (l.length > 420) { const P = this.price, worth = new Map(l.map((q) => { let s = 0; for (let i = 0; i < q.use.length; i++) s += q.use[i] * this.vol[i] * (P ? P[i] : 1); return [q, s / q.D]; })); l.sort((a, b) => worth.get(b) - worth.get(a) || b.fill - a.fill); l.length = 280; } }
  made(D, stop, cols, rem0, rem, v) { const use = rem0.map((x, i) => x - rem[i]); return { D, stop, cols, use, v, kg: use.reduce((a, x, i) => a + x * this.p.t[i].kg, 0), fill: v / (D / this.p.v.L) }; }
  /** "Cover this stock with the shortest row of walls", each wall as often as wanted, fractions allowed: solved as its dual, max stock·x subject to use·x <= depth, by the simplex method.
   *  The slack basis is feasible because every depth is positive; one makeshift wall per product, three times as long as its volume needs, keeps the prices finite.
   *  -> { price: what one box is worth in length, relative to its volume; amount: how often the plan wants each wall } */
  plan(rem, A) {
    const n = rem.length, w = A.length, m = w + n, C = n + 1, T = new Float64Array((m + 1) * C), row = Int32Array.from({ length: m }, (_, i) => n + i), col = Int32Array.from({ length: n }, (_, j) => j), L = this.p.v.L, V = this.vol; // which variable each row and column stands for
    for (let i = 0; i < w; i++) { const u = A[i].use; for (let j = 0; j < n; j++) T[i * C + j] = u[j] * V[j]; T[i * C + n] = A[i].D / L; } for (let j = 0; j < n; j++) { T[(w + j) * C + j] = 1; T[(w + j) * C + n] = 3; T[m * C + j] = -rem[j] * V[j]; }
    for (let it = 0; it < 90; it++) {
      let j = -1, lo = -1e-10; for (let k = 0; k < n; k++) if (T[m * C + k] < lo) { lo = T[m * C + k]; j = k; } if (j < 0) break;
      let i = -1, q = Infinity; for (let k = 0; k < m; k++) { const a = T[k * C + j]; if (a > 1e-12) { const x = T[k * C + n] / a; if (x < q - 1e-15) { q = x; i = k; } } } if (i < 0) break;
      const piv = T[i * C + j], at = i * C; for (let k = 0; k <= n; k++) if (k !== j) T[at + k] /= piv; T[at + j] = 1 / piv;
      for (let k = 0; k <= m; k++) if (k !== i) { const f = T[k * C + j]; if (!f) continue; const to = k * C; for (let c = 0; c <= n; c++) if (c !== j) T[to + c] -= f * T[at + c]; T[to + j] = -f / piv; }
      const h = row[i]; row[i] = col[j]; col[j] = h; this.ops += m * C;
    }
    const price = new Float64Array(n), amount = new Map(); for (let i = 0; i < m; i++) if (row[i] < n) price[row[i]] = T[i * C + n]; for (let j = 0; j < n; j++) if (col[j] >= n && col[j] < n + w && T[m * C + j] > 1e-9) amount.set(A[col[j] - n], T[m * C + j]);
    return { price, amount, length: T[m * C + n] };
  }
  /** Fills the vehicles wall by wall: plan the rest, build a new wall at the prices found, take one of the walls the plan wants most, plan again.
   *  A state is { walls: [[wall, vehicle]], rem, free, left, out }: stock not yet loaded, free length and payload per vehicle, length still needed for what is left behind. */
  refill({ walls, rem, free, left }) {
    const { p, r } = this, n = rem.length;
    for (const s of p.stops) for (;;) {
      if (!p.t.some((t, i) => t.stop === s && rem[i] > 0)) break; const room = Math.max(...free), fits = (w) => free.some((f, k) => w.D <= f && w.kg <= left[k] + 1e-9), own = rem.map((x, i) => (p.t[i].stop === s ? x : 0));
      const A = []; for (const w of this.pool.get(s) || []) { if (!fits(w)) continue; let ok = true; for (let i = 0; i < n && ok; i++) if (w.use[i] > rem[i]) ok = false; if (ok) A.push(w); } this.ops += (this.pool.get(s)?.length || 0) * 8 + 6000; // the fixed part of a step, which is all there is to it when the load has one or two products
      let P = this.plan(own, A), fresh = 0; const all = this.depths(s, rem).filter((d) => d <= room);
      for (let k = 0; k < this.gen && all.length; k++) { const g = r.u() < .5 ? 0 : r.range(0, .12), w = this.wall(all[r.below(all.length)], rem, s, P.price.map((x) => Math.max(x, .05) * Math.exp(g * (r.u() * 2 - 1)))); if (!w || !fits(w)) continue; this.keep(w); let v = 0; for (let i = 0; i < n; i++) v += w.use[i] * this.vol[i] * P.price[i]; if (v > w.D / p.v.L * 1.0001 && !A.includes(w)) { A.push(w); fresh++; } }
      if (fresh) P = this.plan(own, A); if (!P.amount.size) break;
      let top = null, score = 0; for (const [w, x] of P.amount) { const y = Math.min(x, 1.5) * w.fill ** 2 * r.u() ** this.draw; if (y > score) { score = y; top = w; } } if (!top) break;
      let k = -1; for (let i = 0; i < free.length; i++) if (top.D <= free[i] && top.kg <= left[i] + 1e-9 && (k < 0 || free[i] < free[k])) k = i; // the tightest vehicle that still takes it
      walls.push([top, k]); for (let i = 0; i < n; i++) rem[i] -= top.use[i]; free[k] -= top.D; left[k] -= top.kg;
    }
    return { walls, rem, free, left, out: this.worth(rem) };
  }
  worth(rem) { let s = 0; for (let i = 0; i < rem.length; i++) if (rem[i]) s += rem[i] * this.vol[i] * (this.price ? Math.min(3, Math.max(this.price[i], .5)) : 1); return s; }
  empty(need) { return { walls: [], rem: need.slice(), free: new Array(this.n).fill(this.p.v.L), left: new Array(this.n).fill(this.p.v.payload), out: 1 }; }
  /** Recombines walls until `done` accepts a state (or, without it, until nothing is left behind) or the work is used up. -> the accepted state or null */
  search(need, budget, done = null) {
    const { r } = this, end = this.ops + budget, learn = () => { const P = this.plan(need, [...this.pool.values()].flat()); this.price = P.price; this.bound = P.length; };
    if (!this.cur) { this.refill(this.empty(need)); learn(); this.cur = this.best = this.refill(this.empty(need)); this.T = HOT; this.rounds = 0; this.since = 0; }
    while (this.ops < end) {
      if (++this.rounds % 30 === 0) { learn(); this.cur.out = this.worth(this.cur.rem); this.best.out = this.worth(this.best.rem); }
      const cur = this.cur; this.T = Math.max(COLD, this.T * .99); const k = Math.min(cur.walls.length, 2 + r.below(this.out)), again = ++this.since > PATIENCE, x = again ? this.empty(need) : { walls: cur.walls.slice(), rem: cur.rem.slice(), free: cur.free.slice(), left: cur.left.slice() }, W = x.walls;
      if (again) { this.since = 0; this.T = HOT; } else for (let i = 0; i < k; i++) { let j = r.below(W.length); if (r.u() < .5) { const h = r.below(W.length); if (W[h][0].fill < W[j][0].fill) j = h; } const [[w, v]] = W.splice(j, 1); x.free[v] += w.D; x.left[v] += w.kg; for (let q = 0; q < x.rem.length; q++) x.rem[q] += w.use[q]; }
      const y = this.refill(x); if (again || y.out < cur.out - this.T * Math.log(1 - r.u())) { if (y.out < cur.out - 1e-9) this.since = 0; this.cur = y; } const better = y.out < this.best.out; if (better) this.best = y;
      if (done ? y.rem.reduce((a, x) => a + x, 0) <= 8 && y.out < .02 && done(y) : y.out < 1e-12) { this.best = y; return y; }
    }
    return null;
  }
  /** The layers of one vehicle's walls, one wall behind the other from the front wall: blocks of nx x ny boxes. */
  layers(state, vehicle) {
    const a = []; let x = 0;
    for (const [w] of state.walls.filter(([, k]) => k === vehicle).sort(([q], [s]) => s.stop - q.stop)) { let y = 0; for (const { c, P } of w.cols) { let z = 0; for (const o of P) { a.push({ x, y, z, dx: o.q.dx, dy: o.q.dy, dz: o.q.dz, t: o.i, nx: o.nx, ny: o.ny }); z += o.q.dz; } y += c; } x += w.D; }
    return a;
  }
}
