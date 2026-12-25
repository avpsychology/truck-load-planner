// Derived facts for display (margins, layers, supports). Uses the evaluator's own geometry and axle functions.
import { axleLoads, parseItems, parsePlan, parseVehicle, stackLoads } from './evaluator.js';

/** How close the plan comes to each invariant, and which boxes carry which. */
export function analyse(manifest, plan) {
  const v = parseVehicle(manifest), lines = parseItems(manifest), [trucks] = parsePlan(plan, lines), L = v.limits_kg;
  const m = { placed: 0, wanted: 0, minSupport: 1, stacked: 0, maxCrush: 0, tightest: { k: 'drive', r: 0 }, stops: new Set(), groups: [] }, boxes = {};
  for (const l of lines.values()) m.wanted += l.qty;
  for (const t of trucks) {
    const loads = stackLoads(t), a = axleLoads(t.boxes, v), layer = [], groups = new Set(); m.placed += t.boxes.length;
    for (const i of t.boxes.map((_, i) => i).sort((i, j) => t.boxes[i].z - t.boxes[j].z)) {
      const b = t.boxes[i], c = t.contacts[i]; layer[i] = 1 + Math.max(0, ...c.map((x) => layer[x[0]]));
      if (c.length) { m.stacked++; m.minSupport = Math.min(m.minSupport, c.reduce((s, x) => s + x[2], 0) / (b.dx * b.dy)); }
      if (b.item.max_stack > 0 && !b.tilted) m.maxCrush = Math.max(m.maxCrush, loads[i] / b.item.max_stack);
      m.stops.add(b.stop); if (b.item.group !== null) groups.add(b.item.group);
      boxes[b.id] = { layer: layer[i], on: c.map((x) => t.boxes[x[0]].step).sort((x, y) => x - y), load: loads[i], cap: b.tilted ? 0 : b.item.max_stack, fragile: b.item.fragile, tilted: b.tilted, turned: !b.tilted && Math.abs(b.dx - b.item.l) > 0.01 };
    }
    m.groups.push([...groups]);
    for (const [k, r] of [['front', a.front / L.front_max], ['drive', a.drive / L.drive_max], ['bogie', a.bogie / L.bogie_max]]) if (r > m.tightest.r) m.tightest = { k, r };
  }
  m.stops = [...m.stops].sort((a, b) => a - b);
  return { margins: m, boxes };
}

/** Axle state after the first n loading steps. `boxes` are plan placements in load order. */
export function axlesAt(boxes, n, vehicle) {
  return axleLoads(boxes.slice(0, n).map((p) => ({ kg: p.weight_kg, x: p.x, y: p.y, z: p.z, dx: p.dx, dy: p.dy, dz: p.dz })), vehicle);
}
