// Takes one protection out at a time, in a throw-away copy inside this project, and demands that the test for it goes red. The copy is deleted at the end, whatever happens.
// node web/test/guards.mjs [start of a name|another]     The last three need Chrome, as browser.mjs does.
import { execFile } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const E = 'web/src/engine/evaluator.js', G = 'web/src/engine/gear.js', S = 'web/src/engine/solver.js', H = 'web/src/ui/sheet.js', A = 'web/src/ui/app.js', Q = 'web/src/input/quick.js', R = 'web/src/input/rows.js', V = 'web/src/ui/vehicles.js', L = 'web/src/input/link.js';
const engine = (part) => [['web/test/regress.mjs', part]], input = [['web/test/input.mjs']], page = (flow) => [['web/build.mjs'], ['web/test/browser.mjs', 'flows', flow]];
const CUTS = [ // what is taken out, file, original text (or pairs of both texts), mutated text, test that must fail
  ['route: overload after a stop not reported', G, 'if (low || a.kg > a.max + TOL_KG) out.push({ truck_index: t.truck_index, stop', 'if (low) out.push({ truck_index: t.truck_index, stop', engine('route')],
  ['route: axle too light after a stop not reported', G, 'const low = a.kg < (a.min ?? -Infinity) - TOL_KG;', 'const low = false;', engine('route')],
  ['route: weights taken from the plan', G, "filter((p) => p.stop > stop).map((p) => ({ ...p, kg: listed.get(p.sku + '\\n' + p.stop) ?? p.weight_kg }))", "filter((p) => p.stop > stop).map((p) => ({ ...p, kg: p.weight_kg }))", engine('route')],
  ['route: solver blind to the axles on the way', S, [['return Math.min(60, r);', 'return 0;'], ['const here = p.stops.length < 2 ? [] :', 'const here = true ? [] :']], null, engine('route streams')],
  ['height: overhang not passed on to the sheet', H, 'boxes: B, open, over });', 'boxes: B, open, over: 0 });', engine('height')],
  ['height: open bed ignored by the sheet', H, 'boxes: B, open, over });', 'boxes: B, open: false, over });', engine('height')],
  ['height: cab forgotten on the sheet', H, 'highest({ floor, v, cab, boxes: B', 'highest({ floor, v, cab: [], boxes: B', engine('height')],
  ['own kind: evaluator lets other products on top', E, 'if (b.item.own_only) for', 'if (false) for', engine('own kind')],
  ['own kind: solver check lets other products on top', S, "if (under.own && under.code !== p.t[b.t].code) return 'own';", '', engine('own kind')],
  ['own kind: builder puts other products on top', S, '(b.own && b.code !== t.code)', 'false', engine('own kind')],
  ['own kind: the switch never reaches the engine', R, "...(r.top === 'self' && !r.fragile ? { stack_same_sku_only: true } : {})", '', input],
  ['tilting: allowed without permission', S, 'if (!tilt) return ways;', '', engine('tilt')],
  ['tilting: evaluator accepts any turned box', E, 'b.tilted = !!b.item && b.item.tilt &&', 'b.tilted = !!b.item &&', engine('tilt')],
  ['tilting: a box on its side carries load', E, "if (b.tilted) { if (touched.has(i)) out.push", 'if (b.tilted) { if (false) out.push', engine('tilt')],
  ['van: evaluator ignores the wheel arches', E, "if (depth > TOL_CM + EPS) out.push(viol(R1, 'obstacle'", "if (false) out.push(viol(R1, 'obstacle'", engine('van')],
  ['van: solver check ignores the wheel arches', S, "if (hits(v.obs, b)) return 'obstacle';", '', engine('van')],
  ['van: the slide to the front ignores the wheel arches', G, 'legs.every((ok) => ok(s)) && clear(s)', 'legs.every((ok) => ok(s))', engine('van')],
  ['clearance: not checked by the evaluator', E, 'if (gap > 0) for', 'if (false) for', engine('clearance')],
  ['clearance: ignored by the solver', S, 'const g = w.gap = toU(m.clearance_cm || 0)', 'const g = w.gap = 0', engine('clearance')],
  ['own tare: a truck that weighs nothing again', V, 'tare_kg: tare ?? usualTare(kg)', 'tare_kg: tare ?? 0', engine('own tare')],
  ['budget: cut for every vehicle but the standard trailer', V, 'export const effortFor = () => 3000;', "export const effortFor = (id) => (id === 'std' ? 3000 : 900);", engine('budget')],
  ['single box: full search for one box', S, 'export const budgetShare = (n) => Math.min(1, (Math.max(1, n) / 60) ** 1.5);', 'export const budgetShare = (n) => 1;', engine('single')],
  ['reader: a bare number taken as the quantity', Q, 'if (n > 0) { ask = { n }; cut(m); }', '', input],
  ['volume: a missing weight still planned with scales', R, 'rows = weighed(rows, vehicle); vehicle = byVolume(vehicle);', 'rows = weighed(rows, vehicle);', input],
  ['link: clearance from a link not checked', L, "if (o.g !== undefined && !(typeof o.g === 'number' && o.g > 0 && o.g <= 10)) return null;", '', input],
  ['page: "6 of 6 rules" although an axle is over on the way', A, "way || (est() ? t('okVol')", "(est() ? t('okVol')", page('axle over on the way 1440')],
  ['page: "6 of 6 rules" although cargo is left out', A, "gaps || plan.unplaced.length ? t('okPart') : t(", 'false ? 0 : t(', page('answer 1440')],
  ['page: road settings not handed to the sheet', A, 'road: { open: S.road.open, over: S.road.over, cab: stage?.cab || [] }', 'road: {}', page('road 1440')],
];
const only = process.argv[2]?.split('|'), todo = CUTS.filter(([n]) => !only || only.some((x) => n.startsWith(x))), root = fileURLToPath(new URL('../..', import.meta.url)), box = mkdtempSync(join(root, '.mutants-'));
const run = (dir, [file, ...args]) => new Promise((ok) => execFile(process.execPath, [join(dir, file), ...args], { cwd: dir, timeout: 240000, maxBuffer: 1 << 26 }, (e, out, err) => ok({ red: !!e, why: (/FAIL[^\n]*|AssertionError[^\n]*|\w*Error:[^\n]*/.exec(out + '\n' + err) || [''])[0].slice(0, 110) })));
const all = async (dir, steps) => { for (const s of steps) { const r = await run(dir, s); if (r.red) return { ...r, step: s.join(' ') }; } return { red: false }; };
const slow = (c) => ['single', 'page'].some((x) => c[0].startsWith(x)); let caught = 0; const missed = [], seen = new Map();
try {
  const place = (w) => { const dir = join(box, String(w)); for (const d of ['web/src', 'web/test', 'web/public', 'web/scenarios', 'scenarios', 'evaluator', 'export_ops/csv_manifest.py', 'ui_3d/vendor']) cpSync(join(root, d), join(dir, d), { recursive: true }); for (const f of ['web/build.mjs', 'web/presets.mjs', 'web/index.html', 'web/package.json']) cpSync(join(root, f), join(dir, f)); return dir; };
  const lane = async (w, list) => {
    if (!list.length) return; const dir = place(w);
    while (list.length) {
      const [what, file, a, b, steps] = list.shift(), path = join(dir, file), src = readFileSync(path, 'utf8'), pairs = Array.isArray(a) ? a : [[a, b]]; for (const [x] of pairs) { const n = src.split(x).length - 1; if (n !== 1) throw new Error(`"${what}": the text to take out occurs ${n} times`); }
      const key = JSON.stringify(steps); if (!seen.has(key)) seen.set(key, all(dir, steps)); const before = await seen.get(key); if (before.red) throw new Error(`${before.step} is red before anything was taken out: ${before.why}`); // proven green once per test
      writeFileSync(path, pairs.reduce((t, [x, y]) => t.replace(x, () => y), src)); const r = await all(dir, steps); writeFileSync(path, src); if (r.red && /SyntaxError|ReferenceError/.test(r.why)) throw new Error(`"${what}" broke the program instead of the rule: ${r.why}`);
      if (r.red) { caught++; console.log(`CAUGHT  ${what} | ${r.why}`); } else { missed.push(what); console.log(`MISSED  ${what}`); }
    }
  };
  const quick = todo.filter((c) => !slow(c)), rest = todo.filter(slow); await Promise.all([0, 1, 2].map((w) => lane(w, quick))); await lane(3, rest); // what measures time or drives a browser has the machine to itself
} finally { rmSync(box, { recursive: true, force: true }); }
console.log(`${caught}/${todo.length} protections proven, throw-away copy deleted: ${!existsSync(box)}`); if (missed.length) process.exit(1); console.log('GREEN');
