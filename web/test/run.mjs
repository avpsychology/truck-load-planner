// Proves the browser engine against the original Python engine. Usage: node web/test/run.mjs [parity|solver]
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { baselinePlan } from '../src/engine/baseline.js';
import { CsvError, csvToManifest, decode, render } from '../src/engine/csv.js';
import { evaluate, InputError } from '../src/engine/evaluator.js';
import { Rng } from '../src/engine/solver.js';
import { presets } from '../presets.mjs';
import { solveLocal } from './local.mjs';

const root = new URL('../../', import.meta.url), here = fileURLToPath(import.meta.url);
if (!isMainThread) { const r = await solveLocal(workerData); parentPort.postMessage(r.plan); process.exit(0); }

const json = (p) => JSON.parse(readFileSync(new URL(p, root), 'utf8'));
const oracle = (req) => new Promise((ok, no) => {
  const p = spawn('python3', ['-B', fileURLToPath(new URL('./oracle.py', import.meta.url))]); let out = '', err = '';
  p.stdout.on('data', (d) => (out += d)); p.stderr.on('data', (d) => (err += d));
  p.on('close', (c) => (c ? no(new Error(err)) : ok(JSON.parse(out)))); p.stdin.end(JSON.stringify(req));
});
const solve = (m) => new Promise((ok, no) => { const w = new Worker(here, { workerData: m }); w.once('message', ok); w.once('error', no); });
const pass = (s) => console.log('PASS  ' + s);

const dev = readdirSync(new URL('scenarios/dev/', root)).filter((f) => f.endsWith('.json')).sort().map((f) => json('scenarios/dev/' + f));
const csvFiles = readdirSync(new URL('scenarios/sample_dirty_csv/', root)).filter((f) => f.endsWith('.csv')).sort();
const csvText = csvFiles.map((f) => decode(readFileSync(new URL('scenarios/sample_dirty_csv/' + f, root))));
const web = presets().map((p) => p.manifest);
const r = new Rng(20261224), pick = (a) => a[r.below(a.length)];

// Break a valid plan in one to three random ways; both evaluators must report the same violations, digit for digit.
function mutate(plan, m) {
  const p = structuredClone(plan);
  for (let k = 1 + r.below(3); k--;) {
    const t = pick(p.trucks), a = t.placements; if (!a.length) continue; const b = pick(a), c = pick(a);
    [() => { b.x += r.range(-60, 60); }, () => { b.y += pick([-0.011, 0.009, 5.5, -37]); }, () => { b.z += pick([0.01, 0.02, -8, 40]); },
      () => { [b.dx, b.dy] = [b.dy, b.dx]; }, () => { a.splice(a.indexOf(b), 1); }, () => { a.push({ ...b }); }, () => { [b.load_step, c.load_step] = [c.load_step, b.load_step]; },
      () => { b.weight_kg += pick([0.005, 1, -3]); }, () => { b.stop += 1; }, () => { b.sku = 'YOK-1'; }, () => { p.unplaced.push(pick([b.instance_id, { sku: b.sku }, 7])); },
      () => { for (const q of a) q.x += r.range(-200, 200); }, () => { for (const q of a) q.y += 20; }, () => { [b.x, b.y, b.z, c.x, c.y, c.z] = [c.x, c.y, c.z, b.x, b.y, b.z]; },
      () => { b.dz += 0.5; }, () => { const o = pick(p.trucks); if (o !== t) o.placements.push(a.pop()); }, () => { b.x = 'abc'; }][r.below(17) === 16 && r.u() < .8 ? 0 : r.below(16)]();
  }
  const q = structuredClone(m);
  if (r.u() < .4) { const it = pick(q.items); pick([() => { it.fragile = true; }, () => { it.max_stack_load_kg = r.range(0, 200); }, () => { it.rotatable_xy = false; }, () => { it.incompatible_group = 'q'; pick(q.items).incompatible_group = 'z'; }, () => { it.stop = 1 + r.below(3); }, () => { it.quantity++; }, () => { delete it.weight_kg; }])(); }
  if (r.u() < .3) { const v = q.vehicle, l = v.limits_kg; pick([() => { l.front_min = 6900; }, () => { l.front_max = 5600; }, () => { l.bogie_max = 9000; }, () => { v.payload_max_kg = 3000; }, () => { v.max_lateral_cg_offset_cm = .01; }, () => { v.tare_kg = 0; }])(); }
  return { manifest: q, plan: p };
}

const HEAD = ['Kod', 'Ürün Adı', 'Boy (cm)', 'En', 'Yükseklik', 'Ağırlık (kg)', 'Adet', 'Durak', 'Döndürülebilir', 'Kırılgan', 'Max İstif Yükü', 'Uyumsuz Grup'];
const ALT = [['SKU', 'STOK KODU', 'Malzeme No'], ['Description', 'Malın Cinsi', 'Name'], ['Length (mm)', 'UZUNLUK', 'Boy (")', 'Boy (ft)', 'Boy (xyz)'], ['Width', 'GENİŞLİK', 'En (m)'], ['Height (cm)', 'Yük. (cm)'],
  ['Toplam Kg', 'Brüt Ağırlık', 'Ağırlık (t)', 'Weight (lbs)', 'Top. Ağırlık'], ['Qty', 'Miktar'], ['Stop', 'Teslimat Sırası'], ['Rotatable', 'Döndürülmesin'], ['Fragile', 'Kırılgan Değil'], ['Max stack load (kg)', 'İstif Limiti (t)'], ['Incompatible group', 'ADR']];
const CELL = [['A-1', 'A-2', 'Ş-3', ''], ['Koli', 'Varil "XL"', ''], ['120', '120,5', '1.200', '1200 mm', '1,2 m', '0.850', '-5', 'abc', '80 kg', '1.20.3', '2000', ''], ['80', '80 cm', '0,8', '95.5', ''], ['100', '100cm', '35,5 cm', '4', ''],
  ['420,5', '1.050,5 kg', '1.200', '0.850', '420.5', '1,250', '0,95 ton', '750 gr', '0,00001', '30000', '1 200 kg', ''], ['4', '2 adet', '1.000', '3,5', '6 AD', '0', ''], ['1', '2', 'Durak 3', '0', 'D-2', '1,0', 'x', ''],
  ['Evet', 'H', 'yes', 'sabit', '1', 'belki', ''], ['Hayır', 'EVET', 'no', '0', ''], ['900', '1.250 kg', '0', 'yok', '-', '', '0,5 ton'], ['', 'KİMYA', 'Kimya', 'gıda', '-', '3']];
function dirtyCsv() {
  const sep = pick([';', ';', ',', '\t', '|']), q = (s) => ((sep === ',' && s.includes(',') && r.u() < .7) || s.includes(sep) ? `"${s.replaceAll('"', '""')}"` : s);
  const cols = HEAD.map((_, i) => i).filter((i) => i < 2 || r.u() < .95), nice = r.u() < .5;
  const lines = [cols.map((i) => (r.u() < .3 ? pick(ALT[i]) : HEAD[i])).map(q).join(sep)];
  for (let n = 2 + r.below(6); n--;) lines.push(cols.map((i) => (nice || r.u() < .8 ? CELL[i][r.below(2)] : pick(CELL[i]))).map(q).join(sep) + (r.u() < .05 ? sep : ''));
  if (r.u() < .2) lines.splice(0, 0, 'ÇEKİ LİSTESİ', ''); if (r.u() < .2) lines.push(lines[lines.length - 1]); if (r.u() < .2) lines.push(cols.map((_, i) => (i ? '' : 'TOPLAM')).join(sep)); if (r.u() < .1) lines.push(lines[0]);
  return lines.join(pick(['\n', '\r\n'])) + '\n';
}
const jsCsv = (text) => {
  try {
    const c = csvToManifest(text, 'x'), t = (l) => l.map((m) => [m.no, render(m, 'tr')]);
    for (const m of [...c.infos, ...c.warnings, ...c.errors.flatMap((e) => e.list)]) assert.ok(!/undefined|\[object/.test(render(m, 'en')));
    return { items: c.manifest ? c.manifest.items : [], infos: t(c.infos), warnings: t(c.warnings), errors: c.errors.map((e) => [e.no, e.list.map((m) => render(m, 'tr'))]), rows: c.rows, blank: c.blank };
  } catch (e) { if (e instanceof CsvError) return { fatal: render(e.msg, 'tr') }; throw e; }
};
const cli = (o) => JSON.parse(JSON.stringify(o).replaceAll(' Başka değer için --default-stack-kg kullanın.', '')); // web has no such flag
const jsEval = (c) => { try { return evaluate(c.manifest, c.plan); } catch (e) { if (e instanceof InputError) return { input_error: e.message }; throw e; } };

async function parity() {
  const all = [...dev, ...web], bases = all.map(baselinePlan), seeds = all.map((m, i) => [m, bases[i]]);
  for (const m of dev) seeds.push([m, json(`scenarios/witness/dev/${m.scenario_id}.json`)]);
  const cases = seeds.map(([manifest, plan]) => ({ manifest, plan }));
  for (let i = 0; i < 400; i++) { const [m, p] = pick(seeds); cases.push(mutate(p, m)); }
  const texts = [...csvText, ...Array.from({ length: 1500 }, dirtyCsv)];
  const ref = await oracle({ evaluate: cases, csv: texts.map((text) => ({ text })), baseline: all });
  const checks = new Map(); let bad = 0;
  cases.forEach((c, i) => { const j = jsEval(c); assert.deepEqual(j, ref.evaluate[i], `evaluator case ${i}`); if (!j.valid) bad++; for (const v of j.violations || []) checks.set(v.check, (checks.get(v.check) || 0) + 1); });
  pass(`evaluator: ${cases.length} plans identical to engine.py (${bad} broken on purpose, ${checks.size} distinct checks hit: ${[...checks.keys()].sort().join(' ')})`);
  bases.forEach((b, i) => assert.deepEqual(b, { ...ref.baseline[i], runtime_ms: 0 }, `baseline ${i}`)); pass(`baseline: ${bases.length} plans identical to run_baseline`);
  assert.equal(checks.size, 24, 'every one of the 24 evaluator guards must fire at least once');
  let fatal = 0, rej = 0; texts.forEach((t, i) => { const j = jsCsv(t); assert.deepEqual(j, cli(ref.csv[i]), `csv case ${i}:\n${t}`); if (j.fatal) fatal++; else rej += j.errors.length; });
  pass(`csv: ${texts.length} files identical to csv_manifest.py, items and every message (${fatal} refused, ${rej} rows rejected)`);
}

async function solver() {
  const seen = new Set(dev.map((m) => m.scenario_id)), jobs = [...dev, ...web.filter((m) => !seen.has(m.scenario_id)), ...csvText.map((t, i) => csvToManifest(t, csvFiles[i]).manifest)], plans = new Array(jobs.length); let k = 0;
  await Promise.all(Array.from({ length: 4 }, async () => { while (k < jobs.length) { const i = k++; plans[i] = await solve(jobs[i]); } }));
  const ref = await oracle({ evaluate: jobs.map((manifest, i) => ({ manifest, plan: plans[i] })) });
  jobs.forEach((m, i) => {
    assert.equal(ref.evaluate[i].violation_count, 0, `${m.scenario_id}: ${JSON.stringify(ref.evaluate[i].violations?.[0] || ref.evaluate[i])}`);
    if (i < dev.length) assert.equal(plans[i].trucks.length, json(`scenarios/witness/dev/${m.scenario_id}.json`).trucks.length, `${m.scenario_id}: more trucks than the proven minimum`);
    pass(`solver: ${m.scenario_id} | ${plans[i].trucks.length} truck(s), baseline ${baselinePlan(m).trucks.length}, 0 violations per engine.py, ${plans[i].runtime_ms} ms on one thread`);
  });
}

const which = process.argv[2];
if (which !== 'solver') await parity(); if (which !== 'parity') await solver();
console.log('GREEN');
