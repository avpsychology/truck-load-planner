// Typed lines, pasted blocks, the editable rows and the share link. No Python, no browser: node web/test/input.mjs
import assert from 'node:assert/strict';
import { decode, encode, pack, unpack } from '../src/input/link.js';
import { readLine, readText } from '../src/input/quick.js';
import { ceilingFor, codes, fromItems, inRange, missing, toPlan, topKg } from '../src/input/rows.js';
import { VEHICLES } from '../src/ui/vehicles.js';

const pass = (s) => console.log('PASS  ' + s), brief = (r) => r && [r.row.qty, r.row.name, r.row.l, r.row.w, r.row.h, r.row.kg, r.row.top], notes = (s) => readLine(s).notes.map((n) => n.code);
const LINES = [ // text, [quantity, name, length, width, height, kg per box, load on top]
  ['10 palet 120x80x100 400 kg', [10, 'Palet', 120, 80, 100, 400, 0]], ['10 pallets 120x80x100 400 kg', [10, 'Pallets', 120, 80, 100, 400, 0]], ['200 koli 60x40x40 12kg', [200, 'Koli', 60, 40, 40, 12, 'self']], ['15 bags 80x50x20 25 kg', [15, 'Bags', 80, 50, 20, 25, 'self']],
  ['10x120x80x100 400kg', [10, '', 120, 80, 100, 400, 0]], ['120x80x100x10 400 kg', [10, '', 120, 80, 100, 400, 0]], ['120x80x100 x10 400kg', [10, '', 120, 80, 100, 400, 0]], ['100x60x40x40 8kg', [100, '', 60, 40, 40, 8, 'self']], ['2x 3m x 2m x 1m 900kg', [2, '', 300, 200, 100, 900, 0]],
  ['5 adet makine 240 x 180 x 160 cm 1,8 ton', [5, 'Makine', 240, 180, 160, 1800, 0]], ['Karo paleti 120x80x75 1.050 kg 10 adet istif 1150 kg', [10, 'Karo paleti', 120, 80, 75, 1050, 1150]], ['3 pallets of tiles 1200x800x1450mm total 2400 kg', [3, 'Pallets of tiles', 120, 80, 145, 800, 0]],
  ['1.2x0.8x1.45 m 300kg 6 adet', [6, '', 120, 80, 145, 300, 0]], ['1,2x0,8x1,45 300kg', [1, '', 120, 80, 145, 300, 0]], ['1200x800x1000 400 kg x 8', [8, '', 120, 80, 100, 400, 0]], ['120/80/100 400kg 5 ad', [5, '', 120, 80, 100, 400, 0]], ['40 koli 60*40*35 cm 14,5 kg', [40, 'Koli', 60, 40, 35, 14.5, 'self']],
  ['120 80 100 400 10', [10, '', 120, 80, 100, 400, 0]], ['10 120 80 100 400', [10, '', 120, 80, 100, 400, 0]], ['60 40 40 12 200', [200, '', 60, 40, 40, 12, 'self']], ['Vida\t120\t80\t60\t700\t4', [4, 'Vida', 120, 80, 60, 700, 0]],
  ['33 euro palet 145 cm 500 kg', [33, 'Euro palet', 120, 80, 145, 500, 0]], ['20 palet 120x100 h160 750kg', [20, 'Palet', 120, 100, 160, 750, 0]], ['4 IBC 1080 kg', [4, 'IBC', 120, 100, 116, 1080, 0]], ['boy 200 en 100 yükseklik 90 3 adet 150kg', [3, '', 200, 100, 90, 150, 0]], ['10 palet 120x80 100 yükseklik 400 kg', [10, 'Palet', 120, 80, 100, 400, 0]],
  ['12 palet 120x80x150 toplam 4.800 kg', [12, 'Palet', 120, 80, 150, 400, 0]], ['40 koli 60x40x40 12 kg istif 3 kat', [40, 'Koli', 60, 40, 40, 12, 24]], ['2 kutu 30x30x30 5 kg kırılgan', [2, 'Kutu', 30, 30, 30, 5, 0]], ['8 palet 120x80x90 200 kg istiflenir', [8, 'Palet', 120, 80, 90, 200, 'self']], ['50 koli 60x40x40 12 kg istiflenmez', [50, 'Koli', 60, 40, 40, 12, 0]], ['50 boxes 60x40x40 12 kg do not stack', [50, 'Boxes', 60, 40, 40, 12, 0]],
];
for (const [s, want] of LINES) assert.deepEqual(brief(readLine(s)), want, s);
pass(`typed lines: ${LINES.length} ways of writing a load`);

{ const r = readLine('5 adet makine 240x180x160 1,8 ton dönmez durak 2 grup kimya').row; assert.deepEqual([r.turn, r.stop, r.group, r.name], [false, 2, 'kimya', 'Makine']); assert.equal(readLine('2 kutu 30x30x30 5 kg kırılgan').row.fragile, true); assert.equal(readLine('max koli 60x40x40 12 kg').fill, true); assert.equal(readLine('kaç palet 120x80x120 600kg sığar').fill, true); assert.equal(readLine('10 palet 120x80x100 400 kg').fill, false);
  // nothing is assumed in silence, nothing absent is invented
  assert.deepEqual(readLine('10 palet 120x80x100').missing, ['kg']); assert.equal(readLine('10 palet 120x80x100').row.kg, null); assert.deepEqual(readLine('10 palet').missing, ['h', 'kg']); assert.ok(notes('10 palet').includes('known')); assert.ok(notes('1200x800x1000 400 kg').includes('unit')); assert.ok(notes('120 80 100 400 10').includes('columns')); assert.ok(notes('12 palet 120x80x150 toplam 4.800 kg').includes('total')); assert.ok(notes('10 palet 120x80x100 400 kg').includes('noStack')); assert.ok(notes('2x1x1 5 kg').includes('tiny'));
  for (const s of ['merhaba', '', '2024', 'Teşekkürler, iyi günler']) assert.equal(readLine(s), null, s); pass('switches, missing figures and assumptions are all reported'); }

{ const chat = readText('Merhaba, yarınki yük:\n- 10 palet seramik 120x80x75 1050kg\n- 200 koli 60x40x40 12kg\nTeşekkürler\n'); assert.deepEqual(chat.rows.map((r) => r.row.qty), [10, 200]); assert.deepEqual(chat.unread, []); assert.deepEqual(readText('10 palet 120x80x100 400 kg\nTel 0532 111').unread, ['Tel 0532 111']);
  const sheet = readText('Ürün Adı\tBoy\tEn\tYükseklik\tAğırlık\tAdet\nVida\t120\t80\t60\t700\t4\nUzun\t120\t80\t290\t300\t2'); assert.equal(sheet.csv.manifest.items.length, 2, 'a 290 cm row survives the import; the vehicle decides later'); assert.equal(sheet.rows.length, 0); pass('chat text line by line, a table with titles through the CSV reader, the rest is named'); }

{ // rows -> plan input
  const row = (o = {}) => ({ name: 'Koli', qty: 10, l: 60, w: 40, h: 40, kg: 12, stop: 1, turn: true, fragile: false, top: 'self', group: null, ...o });
  assert.equal(topKg(row()), 72); assert.equal(topKg(row({ h: 160 })), 0); assert.equal(topKg(row({ fragile: true, top: 500 })), 0, 'fragile carries nothing'); assert.equal(topKg(row({ top: 35 })), 35);
  assert.deepEqual(codes([row(), row(), row({ name: '' }), row({ name: 'Çok uzun bir ürün adı burada' }), row({ sku: 'X-1' })]), ['KOLİ', 'KOLİ-2', 'C', 'ÇOK UZUN BİR', 'X-1']);
  const p = toPlan([row(), row({ kg: null }), row({ name: 'Dolap', h: 285 }), row({ qty: 2.5 }), row({ kg: 0 })], VEHICLES.std, 'x'); assert.equal(p.manifest.items.length, 1); assert.deepEqual([...p.out].map(([i, w]) => [i, w.code]), [[1, 'missing'], [2, 'height'], [3, 'missing'], [4, 'missing']]); assert.deepEqual([...toPlan([row({ h: 285 })], VEHICLES.mega, 'x').out], []); assert.equal(toPlan([row({ kg: null })], VEHICLES.std, 'x').manifest, null);
  const items = p.manifest.items; assert.deepEqual(toPlan(fromItems(items), VEHICLES.std, 'x').manifest.items, items); assert.deepEqual(missing(row({ l: -5 })), ['l']); assert.equal(inRange('stop', 0), false); assert.equal(ceilingFor([row({ qty: 1 })], 0, VEHICLES.std, 1), 833); assert.equal(ceilingFor([row({ kg: 400, top: 0, l: 120, w: 80, h: 100 })], 0, VEHICLES.std, 1), 34); assert.equal(ceilingFor([row({ kg: 1000, l: 120, w: 80, h: 100, top: 5000 })], 0, VEHICLES.std, 1), 24); pass('incomplete or oversized rows stay out of the plan with a reason; codes are unique; round trip is exact'); }

{ // link
  const load = { title: 'Ankara 24', rows: [readLine('10 palet 120x80x100 400 kg').row, { ...readLine('200 koli 60x40x40 12kg kırılgan dönmez durak 3 grup x').row, sku: 'K-1' }, readLine('3 palet 120x80x100').row], vehicle: 'own', own: { l: 600, w: 220, h: 230, kg: 5000 } }, h = await encode(load); assert.match(h, /^l=[\w-]+$/); assert.deepEqual(await decode('#' + h), load); assert.deepEqual((await decode('#' + await encode({ ...load, vehicle: 't18' }))).own, null);
  for (const s of ['', '#l=', '#l=AAAA', '#l=' + h.slice(2, 40), '#x=1']) assert.equal(await decode(s), null, s);
  const ok = pack(load), bad = (f) => { const o = structuredClone(ok); f(o); return unpack(o); }; assert.ok(unpack(ok));
  const TAMPER = { version: (o) => { o.v = 2; }, 'no rows': (o) => { o.r = []; }, 'unknown vehicle': (o) => { o.c = 'tank'; }, 'inherited key': (o) => { o.c = 'constructor'; }, 'own size out of range': (o) => { o.c = [1e9, 1, 1, 1]; }, 'text quantity': (o) => { o.r[0][1] = '10'; }, 'negative size': (o) => { o.r[0][2] = -5; }, 'infinite weight': (o) => { o.r[0][5] = 1e99; }, 'fractional stop': (o) => { o.r[0][6] = 1.5; }, 'negative top load': (o) => { o.r[0][8] = -7; }, 'row is no list': (o) => { o.r[0] = {}; }, 'too many rows': (o) => { o.r = Array(401).fill(o.r[0]); } };
  for (const k in TAMPER) assert.equal(bad(TAMPER[k]), null, k); assert.equal(bad((o) => { o.r[0][0] = 'x'.repeat(5000); }).rows[0].name.length, 60);
  const bomb = await encode({ ...load, title: 'a'.repeat(3e6) }); assert.ok(bomb.length < 20000); assert.equal(await decode('#' + bomb), null, 'a small link must not unpack into megabytes'); pass(`link: exact round trip, ${Object.keys(TAMPER).length} kinds of tampering and an unpacking bomb refused`); }
console.log('GREEN');
