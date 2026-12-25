// Reads a load the way people type it or paste it from a chat, a mail or a sheet: "10 palet 120x80x100 400 kg", "200 koli 60x40x40 12kg istiflenir".
// Nothing is guessed in silence: every assumption is returned as a note, every absent figure as a missing field, and a number that could mean two things as a question (`ask`).
import { CsvError, LENGTH, WEIGHT, csvToManifest, measured } from '../engine/csv.js';

const FOLD = { 'İ': 'i', I: 'i', 'ı': 'i', 'ş': 's', 'Ş': 's', 'ç': 'c', 'Ç': 'c', 'ğ': 'g', 'Ğ': 'g', 'ö': 'o', 'Ö': 'o', 'ü': 'u', 'Ü': 'u', 'â': 'a', 'î': 'i', 'é': 'e', '×': 'x', '✕': 'x', '*': 'x', '”': '"', '″': '"', '\u00a0': ' ', '\t': ' ', '–': '-', '—': '-' };
const foldEach = (s) => Array.from(s, (c) => FOLD[c] ?? (c.toLowerCase().length === c.length ? c.toLowerCase() : c)).join(''); // same length as the input, so positions carry over
const N = '\\d+(?:[.,]\\d+)*', LU = '(?:mm|cm|mt|metre|m|inch|in|")', E = '(?![a-z0-9])', B = '(?<![a-z0-9])', WU = '(?:kgs?|kilogram|kilo|tons?|tn|t|gr|gram|g)', re = (s, f = '') => new RegExp(s, f);
const PACK = 'palet(?:i|ler|leri)?|paletli|pallets?|plt|skids?|koli(?:si|ler)?|kutu(?:su|lar)?|karton|cartons?|box(?:es)?|cases?|paket|sandik|crates?|varil|bidon|drums?|ibc|cuval|sacks?|bags?|balya|bales?|rulo|rolls?';
const RX = {
  fill: re(`${B}(?:max(?:imum)?|maks(?:imum)?|azami|kac(?: tane| adet)?|doldur|fill|how many)${E}`),
  stopA: re(`${B}(?:durak|stop)\\s*[:.#-]?\\s*(\\d{1,2})${E}`), stopB: re(`${B}(\\d{1,2})\\s*\\.?\\s*durak${E}`), group: re(`${B}(?:uyumsuz )?(?:grup|group)\\s*[:=]?\\s*([a-z0-9-]+)`),
  noStack: re(`${B}(?:(?:uzerine|ustune|ust uste)(?: yuk| bir sey)? (?:kon(?:ul)?maz|konamaz|koyma|koymayin|gelmez|olmaz|binmez)|istiflen(?:mez|emez|meyen|mesin)|istifsiz|istif yok|(?:do not|don't|dont|not|non|no)[ -]?stack(?:able|ed|ing)?|unstackable|nothing on top)${E}`),
  fragile: re(`${B}(?:kirilgan|kirilacak|kirilabilir|hassas|fragile)${E}`),
  layers: re(`${B}(?:istif(?:leme)?|ust uste|stack(?:ed)?)?\\s*(?:max |en cok )?(\\d{1,2})\\s*(?:kat(?:li)?|layers?|tiers?|high)(?:\\s*(?:istif(?:lenir)?|ust uste|stack(?:ed|able)?))?${E}`),
  stackKg: re(`${B}(?:max(?:imum)? |azami |en cok )?(?:istif(?: yuku| siniri)?|ust(?:une|une en cok)?(?: yuk)?|uzerine(?: en cok)?|stack(?: load)?|on top)\\s*[:=]?\\s*(?:max |en cok )?(${N}\\s*(?:${WU})?)${E}`),
  stack: re(`${B}(?:istiflen(?:ir|ebilir|ebilen)|ust uste(?: konur| konabilir)?|stack(?:able|ed|s))${E}`),
  noTurn: re(`${B}(?:don(?:mez|emez|mesin)|dondurul(?:mez|emez|mesin)|cevril(?:mez|emez|mesin)|(?:sabit yon|yonu sabit)(?:lu)?|(?:do not|don't|dont|no|not|non)[ -]?(?:rotat(?:e|able|ion)|turn(?:able)?))${E}`),
  chain: re(`${B}(${N})\\s*(${LU})?(\\s*)x\\s*(${N})\\s*(${LU})?(?:(\\s*)x\\s*(${N})\\s*(${LU})?)?(?:(\\s*)x\\s*(${N})\\s*(${LU})?)?${E}`),
  spaced: re(`(?<![a-z0-9.,/])(${N})[ ]+(${N})[ ]+(${N})(?:\\s*(${LU}))?(?=\\s|$)`), // "60 40 40" between words; four or more bare numbers in a row are read as columns or asked about
  tilt: re(`${B}(?:yan ?yat(?:ar|irilir|irilabilir|abilir)|yatirilabilir|yatirilir|dik(?:ine)? (?:konur|konabilir)|tilt(?:able)?|(?:can|may) (?:be laid|lie) (?:down|flat|on its side))${E}`),
  slash: re(`${B}(${N})()()\\s*/\\s*(${N})()()\\s*/\\s*(${N})\\s*(${LU})?${E}`),
  labelled: { length: re(`${B}(?:boy|uzunluk|length)\\s*[:=]?\\s*(${N}\\s*(?:${LU})?)${E}`), width: re(`${B}(?:en|genislik|width)\\s*[:=]?\\s*(${N}\\s*(?:${LU})?)${E}`), height: re(`${B}(?:yukseklik|yuk|h|height)\\s*[:=.]?\\s*(${N}\\s*(?:${LU})?)${E}(?!\\s*${WU}${E})`) },
  heightAfter: re(`${B}(${N}\\s*(?:${LU})?)\\s*(?:yukseklik|yuksek|high|tall)${E}`), lone: re(`${B}(${N}\\s*(?:mm|cm|mt|metre|m))${E}`),
  kgTotal: re(`${B}(?:brut |net )?(?:toplam|total|top\\.)\\s*(?:agirlik|weight|brut|net)?\\s*[:=]?\\s*(${N}\\s*${WU})${E}|${B}(${N}\\s*${WU})\\s*(?:toplam|total)${E}`),
  kg: re(`${B}(${N}\\s*${WU})(?:\\s*/\\s*(?:adet|ad|pc|koli|palet))?${E}`), kgLabel: re(`${B}(?:agirlik|weight|kg)\\s*[:=]?\\s*(${N})${E}`),
  qty: [re(`${B}(${N})\\s*x?\\s*(?:adet|ad|tane|pcs?|pieces?|units?)${E}`), re(`${B}(?:adet|qty|quantity|miktar)\\s*[:=]?\\s*(${N})${E}`), re(`${B}(${N})\\s*x?\\s*(?=(?:euro|eur|epal|iso|sanayi|endustriyel|industrial|yarim|half)?\\s*(?:${PACK})${E})`), re(`^\\s*(${N})\\s*x?${E}`), re(`${B}x\\s*(${N})${E}`), re(`${B}(${N})\\s*x${E}`), re(`${B}(${N})\\s*$`)],
};
/** Footprints fixed by a standard (EN 13698-1, ISO 6780, the common 1000 l IBC). Weights are never assumed. */
const KNOWN = [[/\b(?:ibc)\b/, [120, 100, 116], 'ibc'], [/\b(?:yarim|half|dusseldorf)\s*(?:palet|pallet)/, [80, 60], 'half'], [/\b(?:iso|sanayi|endustriyel|industrial|uk)\s*(?:palet|pallet)/, [120, 100], 'iso'], [/\b(?:palet|pallet|plt|epal|eur)/, [120, 80], 'euro']];
/** Things people name without a size: typical figures, said to be typical wherever they are used. `n` pieces per tap, `tilt`: may lie on its side or stand on end. */
export const GOODS = { euro: { n: 1, l: 120, w: 80, h: 100, kg: 400 }, ind: { n: 1, l: 120, w: 100, h: 100, kg: 500 }, box: { n: 10, l: 60, w: 40, h: 40, kg: 12, top: 'self' }, ibc: { n: 1, l: 120, w: 100, h: 116, kg: 1060 }, fridge: { n: 1, l: 70, w: 70, h: 185, kg: 80, tilt: true }, wash: { n: 1, l: 60, w: 60, h: 85, kg: 70 }, sofa: { n: 1, l: 220, w: 95, h: 85, kg: 60 }, bed: { n: 1, l: 200, w: 160, h: 30, kg: 45, tilt: true } };
const NAMED = [['fridge', /\b(?:buzdolab\w*|buz dolab\w*|fridges?|refrigerators?)/], ['wash', /\b(?:camasir makin\w*|washing machines?|washers?)/], ['sofa', /\b(?:koltuk\w*|kanepe\w*|sofas?|couch(?:es)?)/], ['bed', /\b(?:yatak\w*|mattress(?:es)?)/], ['box', /\b(?:koli(?:si|ler)?|karton(?:lar)?|cartons?|box(?:es)?)\b/]];
const CARTON = /\b(?:koli|kutu|karton|carton|box|case|paket|cuval|sack|bag)/, NOT_CARTON = /\b(?:palet|pallet|plt|skid|varil|drum|ibc|makine|machine|sandik|crate)/;
const FILLER = re(`${B}(?:x|cm|mm|kg|adet|ad|tane|pcs?|olcu(?:su|leri)?|ebat|boyut|agirlik|weight|dims?|size|her biri|beheri|tanesi|each|ea|sigar|alir|fits?)${E}`, 'g');
const MAX_CM = 1360, MAX_SIDE = 300, STEEL = .008; // kg per cm3; anything denser is a misread row
const round = (d) => d.quant(4).num();
/** Capitals as the writer's language has them: i becomes İ only in Turkish text. */
export const upper = (s, context = s) => s.toLocaleUpperCase(/[ıİşŞğĞçÇöÖüÜ]|palet(?!t)|koli|kutu|adet/i.test(context) ? 'tr' : 'en');

/** One line of text -> { row, missing, notes, fill, ask? } or null when the line says nothing about a box. Lengths in cm, weights in kg per box. */
/** The answer to `ask`: the same line with the number given its meaning. */
export const answer = (r, as) => { const { ask, ...rest } = r, row = { ...r.row, ...(as === 'kg' ? { kg: ask.n } : { qty: ask.n }) }; return { ...rest, row, missing: rest.missing.filter((k) => k !== as) }; };
export function readLine(raw) {
  let s = raw.replace(/^\s*(?:[-•▪*]|\d{1,2}\))\s+/, '').replace(/[\u200b\ufeff]/g, ''), f = foldEach(s); const notes = [], note = (code, p) => notes.push({ code, p });
  if (!/\d/.test(f)) return null;
  const cut = (m, i = 0) => { const at = m.index + i, n = m[0].length - i; s = s.slice(0, at) + ' '.repeat(n) + s.slice(at + n); f = f.slice(0, at) + ' '.repeat(n) + f.slice(at + n); };
  const take = (rx) => { const m = rx.exec(f); if (m) cut(m); return m; }, len = (t, u = 'cm') => round(measured(t, LENGTH, u)[0]), wt = (t) => round(measured(t, WEIGHT, 'kg')[0]);
  const cells = /\t/.test(raw) || !/[a-z]/.test(f.replace(re(`${B}${WU}${E}`, 'g'), '')) ? columns(raw) : null;
  const row = { name: '', qty: null, l: null, w: null, h: null, kg: null, stop: 1, turn: true, fragile: false, top: null, group: null }; let m, total = null, fill = false, layers = 0, ask = null, end = -1;
  try {
    if ((m = take(RX.noStack))) row.top = 0; if (take(RX.fragile)) { row.fragile = true; row.top = 0; } if (take(RX.noTurn)) row.turn = false; if (take(RX.tilt)) row.tilt = true;
    if ((m = take(RX.layers))) layers = Number(m[1]); if ((m = take(RX.stackKg)) && row.top === null) row.top = wt(m[1]); if (take(RX.stack) && row.top === null) row.top = 'self';
    if ((m = take(RX.stopA) || take(RX.stopB))) row.stop = Math.max(1, Number(m[1])); if ((m = RX.group.exec(f))) { row.group = s.slice(m.index + m[0].length - m[1].length, m.index + m[0].length); cut(m); }
    if (take(RX.fill)) fill = true;
    // size
    let dims = null, unit = null;
    if (!cells && !RX.chain.test(f) && !RX.slash.test(f)) { // "10 koli 60 40 40 12 kg": the weight with its unit goes first, then three numbers in a row are the size
      if ((m = take(RX.kgTotal))) total = wt(m[1] || m[2]); if ((m = take(RX.kg))) row.kg = wt(m[1]);
      const run = [...f.matchAll(re(`(?<![a-z0-9.,/])${N}(?:[ ]+${N})+(?=\\s|$)`, 'g'))].find((x) => x[0].trim().split(/ +/).length >= 3 && !/(?:^| )0\d/.test(x[0])), k = run ? run[0].trim().split(/ +/) : [];
      if (k.length === 4 && !/\d/.test(f.slice(0, run.index)) && (k[0] !== k[1] || Number(k[0]) < 10)) { const first = /^\d+/.exec(run[0])[0]; row.qty = k[0]; m = { index: run.index, 0: first }; cut(m); } // the quantity stands right before the size
      // (a leading zero belongs to a phone number, not to a box)
      if (run && (m = RX.spaced.exec(f))) { dims = [m[1], m[2], m[3]].map((x) => [x, m[4] || null]); unit = m[4] || null; end = m.index + m[0].length; cut(m); }
    }
    if (!dims && (m = RX.chain.exec(f) || RX.slash.exec(f))) {
      let v = [m[1], m[4], m[7], m[10]].filter(Boolean), u = [m[2], m[5], m[8], m[11]].slice(0, v.length); const known = (a, b) => ['120x80', '80x120', '120x100', '100x120', '80x60', '60x80', '60x40', '40x60'].includes(`${parseFloat(a)}x${parseFloat(b)}`);
      if (v.length === 4) { const last = (m[9] && !m[3] && !m[6]) || (known(v[0], v[1]) && !known(v[1], v[2])) || (u[2] && !u[3]); row.qty = v[last ? 3 : 0]; v = last ? v.slice(0, 3) : v.slice(1); u = last ? u.slice(0, 3) : u.slice(1); }
      end = m.index + m[0].length; cut(m); unit = u.findLast(Boolean) || null; dims = v.map((x, i) => [x, u[i] || unit]);
    }
    if (cells && !dims) { Object.assign(row, cells.row); note('columns', { order: cells.order }); for (const [k, x] of Object.entries(cells.dims)) row[k] = x; row.name = cells.name; s = ''; return finish(); }
    if (total === null && (m = take(RX.kgTotal))) total = wt(m[1] || m[2]); if (row.kg === null && (m = take(RX.kg))) row.kg = wt(m[1]);
    if (dims?.length !== 3) { const h = take(RX.labelled.height) || take(RX.heightAfter); if (h) row.h = len(h[1], unit || 'cm'); if (!dims) for (const [k, x] of [['l', 'length'], ['w', 'width']]) if ((m = take(RX.labelled[x]))) row[k] = len(m[1]); }
    if (!row.kg && total === null && (m = take(RX.kgLabel))) row.kg = wt(m[1]);
    if (dims) {
      if (!unit) { const p = dims.map(([x]) => round(measured(x, LENGTH, 'cm')[0])), sorted = p.slice().sort((a, b) => a - b); if (sorted.at(-1) <= 20 && p.some((x) => !Number.isInteger(x))) unit = 'm'; else if (sorted.at(-2) > MAX_SIDE) unit = 'mm'; if (unit) note('unit', { unit }); }
      [row.l, row.w, row.h] = [0, 1, 2].map((i) => (dims[i] ? len(dims[i][0], dims[i][1] || unit || 'cm') : row.h));
    }
    if (row.l === null) { const k = KNOWN.find(([rx]) => rx.test(f)); if (k) { [row.l, row.w] = k[1]; if (row.h === null && k[1][2]) row.h = k[1][2]; note('known', { key: k[2], l: row.l, w: row.w }); } }
    if (row.h === null && row.l !== null && (m = take(RX.lone))) row.h = len(m[1]);
    { const k = NAMED.find(([, rx]) => rx.test(f)); if (k && !dims && row.l === null && row.w === null && row.h === null) { const g = GOODS[k[0]], own = row.kg !== null || total !== null; Object.assign(row, { l: g.l, w: g.w, h: g.h }); if (!own) row.kg = g.kg; if (row.top === null && g.top) row.top = g.top; if (g.tilt) row.tilt = true; note('typical', { key: k[0], l: g.l, w: g.w, h: g.h, kg: own ? null : g.kg }); } else if (k && GOODS[k[0]].tilt && row.tilt === undefined) row.tilt = true; }
    // a bare number behind the size, with no weight given: weight or quantity? That is asked, never assumed
    if (dims?.length === 3 && row.kg === null && total === null && (m = re(`(?<![a-z0-9.,])(${N})(?![a-z0-9]|\\s*(?:x|adet|ad|tane|pcs?|pieces?|units?|${PACK})${E})`).exec(f.slice(end)))) { m.index += end; const n = round(measured(m[1], WEIGHT, 'kg')[0]); if (n > 0) { ask = { n }; cut(m); } }
    // quantity: what is left of the numbers
    if (row.qty === null) for (const rx of RX.qty) if ((m = take(rx))) { row.qty = m[1]; break; }
  } catch (e) { if (!(e instanceof CsvError)) throw e; note('unread', { m: e.msg }); }
  return finish();

  function finish() {
    if (typeof row.qty === 'string') { const q = Number(row.qty.replace(/[.,](?=\d{3}(?:\D|$))/g, '')); row.qty = Number.isInteger(q) && q > 0 ? q : null; if (row.qty === null) note('qty'); }
    if (row.qty === null && !notes.some((n) => n.code === 'qty')) row.qty = 1;
    if (total !== null && row.kg === null) { row.kg = Math.round(total / row.qty * 1e4) / 1e4; note('total', { t: total }); }
    if (!row.name) row.name = s.replace(/[|;:=()[\]{}<>"]+/g, ' ').replace(/\s*,\s*/g, ' ').replace(re('\\s+', 'g'), ' ').trim();
    { let g = foldEach(row.name), q; const all = [...g.matchAll(FILLER)]; for (const x of all.reverse()) row.name = row.name.slice(0, x.index) + ' ' + row.name.slice(x.index + x[0].length); q = row.name.replace(/\s+/g, ' ').replace(/^(?:[\s.,/+-]|(?:of|ve|and)\s)+|(?:[\s.,/+-]|\s(?:of|ve|and))+$/gi, ''); row.name = (/^\d*$/.test(q) ? '' : q).slice(0, 60); }
    if (row.name) row.name = upper(row.name[0], raw) + row.name.slice(1);
    if (layers && row.top === null) row.top = Math.round(Math.max(0, layers - 1) * (row.kg || 0) * 1e4) / 1e4;
    if (row.top === null) { const g = foldEach(row.name); row.top = !NOT_CARTON.test(g) && (CARTON.test(g) || (row.kg !== null && row.kg <= 30)) ? 'self' : 0; if (row.l) note(row.top ? 'selfStack' : 'noStack'); }
    const missing = ['l', 'w', 'h', 'kg'].filter((k) => row[k] === null); if (missing.length === 4 && !fill && !/\d/.test(raw.replace(/^\s*\d+\s*/, ''))) if (!re(PACK).test(foldEach(raw))) return null;
    if (missing.length < 3 && [row.l, row.w, row.h].some((x) => x !== null && x < 5)) note('tiny');
    return { row, missing, notes, fill, ...(ask ? { ask } : {}) };
  }
}

/** Bare columns, as copied out of a sheet without its title row. Quantity comes first or last; the reading that gives a real box wins. */
function columns(raw) {
  const parts = (/\t/.test(raw) ? raw.split('\t') : raw.split(/[;|]|\s+/)).map((x) => x.trim()).filter(Boolean), num = parts.map((x) => { try { return /^\d/.test(x) && !/x/i.test(x) ? round(measured(x, /g|t/i.test(x) ? WEIGHT : LENGTH, /g|t/i.test(x) ? 'kg' : 'cm')[0]) : null; } catch { return null; } });
  const v = num.filter((x) => x !== null), name = parts.filter((_, i) => num[i] === null).join(' '); if (v.length < 3 || v.length > 6) return null;
  const ok = ([l, w, h], q, kg) => Number.isInteger(q) && Math.max(l, w) <= MAX_CM && Math.min(l, w) <= MAX_SIDE && h <= MAX_SIDE && (kg == null || kg / (l * w * h) < STEEL), R = (order, dims, q, kg, stop = 1) => ({ order, dims: { l: dims[0], w: dims[1], h: dims[2] }, row: { qty: q, kg: kg ?? null, stop }, name, ok: ok(dims, q, kg) });
  const [a, b, c, d, e, g] = v, first = v.length >= 5 ? [R('qlwhk', [b, c, d], a, e, g ?? 1), R('lwhkq', [a, b, c], e, d, g ?? 1)] : v.length === 4 ? [R('lwhk', [a, b, c], 1, d), R('qlwh', [b, c, d], a, null)] : [R('lwh', [a, b, c], 1, null)];
  return first.find((x) => x.ok) || first[0];
}

/** Any pasted text -> { rows: [readLine results], unread: [lines], csv }. A block with a title row goes through the CSV reader, everything else line by line. */
export function readText(text) {
  const lines = text.split(/\r\n|\n|\r/).filter((x) => x.trim()); let csv = null, why = null;
  if (lines.length > 1) try { csv = csvToManifest(text, 'list', 4200, null); if (csv.manifest) return { rows: [], unread: [], asks: [], csv }; } catch (e) { if (!(e instanceof CsvError)) throw e; why = e.msg; }
  const rows = [], unread = [], asks = []; for (const l of lines) { const r = readLine(l); if (r?.ask) asks.push(l.trim()); else if (r && r.missing.length < 4) rows.push(r); else if (/\d/.test(l) || lines.length === 1) unread.push(l.trim()); }
  return { rows, unread, asks, csv: null, why: why?.code === 'missingCols' && !rows.length ? why : null };
}
