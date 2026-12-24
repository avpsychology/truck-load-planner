// Port of scenarios/run_baseline: a deliberately naive first-fit reference (single-SKU centred rows).
// It is NOT an experienced planner; the UI and README say so wherever it is quoted.

function makeRows(it, v) {
  const L = v.length_cm, W = v.width_cm, H = v.height_cm, { length_cm: l, width_cm: w, height_cm: h, weight_kg: kg } = it, cap = v.payload_max_kg;
  const opts = [[l, w], ...(it.rotatable_xy ? [[w, l]] : [])].filter(([dx, dy]) => dx <= L && dy <= W);
  if (!opts.length || h > H || kg > cap) return [[], it.quantity];
  const den = ([dx, dy]) => Math.floor(W / dy) / dx, [dx, dy] = opts.reduce((a, b) => (den(b) > den(a) ? b : a));
  let high = it.fragile ? 1 : Math.min(Math.trunc(Math.floor(H / h)), 1 + Math.trunc(it.max_stack_load_kg / kg + 1e-9));
  high = Math.min(high, Math.floor(cap / kg));
  const rows = [];
  for (let left = it.quantity; left;) {
    const k = Math.min(high, left), cols = Math.min(Math.floor(W / dy), Math.floor(left / k), Math.floor(cap / (kg * k)));
    rows.push({ it, dx, dy, cols, high: k, kg: cols * k * kg }); left -= cols * k;
  }
  return [rows, 0];
}
function scaleOk(rows, shift, v) {
  const kp = v.kingpin_x_cm, rb = v.rear_bogie_x_cm, lim = v.limits_kg; let mom = v.tare_kg * (v.tare_cg_x_cm - kp), tot = v.tare_kg, x = shift;
  for (const r of rows) { mom += r.kg * (x + r.dx / 2 - kp); tot += r.kg; x += r.dx; }
  const bogie = mom / (rb - kp), king = tot - bogie, q = v.kingpin_to_front_ratio, front = v.tractor_front_empty_kg + q * king, drive = v.tractor_drive_empty_kg + (1 - q) * king;
  return lim.front_min <= front && front <= lim.front_max && drive <= lim.drive_max && bogie <= lim.bogie_max;
}

export function baselinePlan(m) {
  const v = m.vehicle, missing = new Map(), done = []; let todo = [];
  const order = m.items.slice().sort((a, b) => b.stop - a.stop || b.length_cm * b.width_cm * b.height_cm - a.length_cm * a.width_cm * a.height_cm);
  for (const it of order) { const [rows, miss] = makeRows(it, v); todo.push(...rows); if (miss) missing.set(it.sku, miss); }
  while (todo.length) {
    const trucks = [];
    for (const r of todo) {
      const g = r.it.incompatible_group;
      let t = trucks.find((x) => x.len + r.dx <= v.length_cm && x.kg + r.kg <= v.payload_max_kg && (g === null || x.g === null || x.g === g));
      if (!t) trucks.push(t = { rows: [], len: 0, kg: 0, g: null });
      t.rows.push(r); t.len += r.dx; t.kg += r.kg; t.g = t.g || g;
    }
    todo = [];
    for (const { rows } of trucks) {
      let shift = 0;
      while (rows.length) {
        const free = v.length_cm - rows.reduce((a, r) => a + r.dx, 0); shift = null;
        for (let s = 0; s <= Math.trunc(free); s += 10) if (scaleOk(rows, s, v)) { shift = s; break; }
        if (shift !== null) break;
        todo.unshift(rows.pop());
      }
      if (rows.length) done.push([rows, shift]);
      else { const r = todo.shift(), s = r.it.sku; missing.set(s, (missing.get(s) || 0) + r.cols * r.high); }
    }
    todo.sort((a, b) => b.it.stop - a.it.stop);
  }
  const n = new Map(), id = (s) => { n.set(s, (n.get(s) || 0) + 1); return `${s}#${n.get(s)}`; };
  const trucks = done.map(([rows, x], ti) => {
    const pl = [];
    for (const r of rows) {
      const it = r.it, y0 = (v.width_cm - r.cols * r.dy) / 2;
      for (let k = 0; k < r.high; k++) for (let c = 0; c < r.cols; c++) pl.push({ instance_id: id(it.sku), sku: it.sku, stop: it.stop, load_step: pl.length + 1, x, y: y0 + c * r.dy, z: k * it.height_cm, dx: r.dx, dy: r.dy, dz: it.height_cm, weight_kg: it.weight_kg });
      x += r.dx;
    }
    return { truck_index: ti + 1, placements: pl };
  });
  return { scenario_id: m.scenario_id, solver_name: 'naive_greedy_baseline', runtime_ms: 0, trucks, unplaced: [...missing].flatMap(([s, q]) => Array.from({ length: q }, () => id(s))) };
}
