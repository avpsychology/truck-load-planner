// Every kind of load in every vehicle: solved, then judged by the original Python evaluator (five rules, payload, balance) and, for 2-axle trucks,
// by a second axle calculation written the other way round in oracle.py. Rows a vehicle cannot take are left out and counted. node web/test/profiles.mjs
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { baselinePlan } from '../src/engine/baseline.js';
import { csvToManifest, decode } from '../src/engine/csv.js';
import { judge, kindOf, seat, sharedView, solverView } from '../src/engine/gear.js';
import { readText } from '../src/input/quick.js';
import { fromItems, toPlan } from '../src/input/rows.js';
import { VEHICLES, effortFor, ownVehicle } from '../src/ui/vehicles.js';
import { presets } from '../presets.mjs';
import { solveLocal } from './local.mjs';

if (!isMainThread) { parentPort.on('message', async ({ manifest, effort }) => { const v = solverView(manifest), r = await solveLocal(v, effort); parentPort.postMessage({ plan: seat(r.plan, manifest.vehicle), base: baselinePlan(v) }); }); } else {
  const sample = new URL('../../scenarios/sample_dirty_csv/03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv', import.meta.url), typed = (s) => readText(s).rows.map((r) => r.row);
  const loads = presets().map((p) => [p.id, fromItems(p.manifest.items)]); loads.push(['csv', fromItems(csvToManifest(decode(readFileSync(sample)), 'csv', 4200, null).manifest.items)], ['typed', typed('10 palet 120x80x100 400 kg\n200 koli 60x40x40 12kg durak 2\n2 makine 240x180x285 1800 kg')], ['tall', typed('6 palet 120x80x290 300 kg\n20 koli 60x40x40 12 kg')]);
  const fleet = { ...VEHICLES, 'own 600x220x230': ownVehicle({ l: 600, w: 220, h: 230, kg: 5000 }), 'own 900x250x300': ownVehicle({ l: 900, w: 250, h: 300, kg: 12000 }) };
  const jobs = loads.flatMap(([id, rows]) => Object.entries(fleet).map(([k, v]) => ({ id, k, v, total: rows.length, ...toPlan(rows, v, id) }))), run = jobs.filter((j) => j.manifest); let next = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { const w = new Worker(fileURLToPath(import.meta.url)); while (next < run.length) { const j = run[next++]; Object.assign(j, await new Promise((ok, no) => { w.removeAllListeners(); w.once('message', ok); w.once('error', no); w.postMessage({ manifest: j.manifest, effort: effortFor(j.k) }); })); } await w.terminate(); }));
  const two = run.filter((j) => kindOf(j.v) === 'rigid2');
  const ref = await new Promise((ok, no) => {
    const p = spawn('python3', ['-B', fileURLToPath(new URL('./oracle.py', import.meta.url))]); let out = '', err = ''; p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
    p.on('close', (c) => (c ? no(new Error(err)) : ok(JSON.parse(out)))); p.stdin.end(JSON.stringify({ evaluate: run.map((j) => ({ manifest: sharedView(j.manifest), plan: j.plan })), rigid: two.map((j) => ({ gear: j.v.gear, plan: j.plan })) }));
  });
  two.forEach((j, i) => { const l = j.v.gear.limits_kg, s = judge(j.manifest, j.plan); ref.rigid[i].forEach(([front, rear], t) => { assert.ok(front >= l.front_min - 1e-6 && front <= l.front_max + 1e-6 && rear <= l.rear_max + 1e-6, `${j.id}/${j.k} truck ${t + 1}: ${front} / ${rear}`); assert.ok(Math.abs(s.trucks[t].front_kg - front) < 1e-5 && Math.abs(s.trucks[t].rear_kg - rear) < 1e-5, 'both axle calculations agree'); }); });
  run.forEach((j, i) => { const p = ref.evaluate[i], s = judge(j.manifest, j.plan), at = `${j.id}/${j.k}`; assert.equal(p.violation_count, 0, `${at}: ${JSON.stringify(p.violations?.[0] || p)}`); assert.equal(s.violation_count, 0, at); assert.equal(s.axles_checked, kindOf(j.v) !== 'unknown'); assert.equal(j.plan.unplaced.length, 0, at); });
  const has = (id, k) => { const j = jobs.find((x) => x.id === id && x.k === k); return j.total - j.out.size; }; assert.deepEqual([has('tall', 'std'), has('tall', 'mega'), has('typed', 'std'), has('typed', 'mega')], [1, 2, 2, 3], '285 and 290 cm goods: out of the standard trailer, into the Mega'); assert.ok(run.filter((j) => ['heavy', 'lifo', 'mixed', 'csv'].includes(j.id) && ['std', 'mega', 'hc40', 'ft20', 'dc40'].includes(j.k)).every((j) => !j.out.size));
  for (const [id] of loads) console.log(`PASS  ${id}: ` + jobs.filter((j) => j.id === id).map((j) => `${j.k} ${j.plan ? j.plan.trucks.length + (j.out.size ? ` (${j.out.size} rows out)` : '') : 'nothing fits'}`).join(', '));
  console.log(`PASS  ${run.length} plans, 0 violations per engine.py; ${two.length} two-axle plans agree with the second axle calculation`); console.log('GREEN');
}
