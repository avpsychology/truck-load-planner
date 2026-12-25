import { baselinePlan } from '../engine/baseline.js';
import { CsvError, csvToManifest, decode, render } from '../engine/csv.js';
import { RULES, stackLoads, supportContacts } from '../engine/evaluator.js';
import { TIGHT_CM, eyeView, kindOf, solverView, weighAt } from '../engine/gear.js';
import { decode as openLink, encode, pack, unpack } from '../input/link.js';
import { answer, readLine, readText } from '../input/quick.js';
import { MAX_ROWS, ceilingFor, fromItems, missing, toPlan } from '../input/rows.js';
import { Superseded, fits, solve } from './engine-pool.js';
import { garagePanel } from './garage.js';
import { T, countText, getLang, num, pct, setLang, t, trim } from './i18n.js';
import { introPanel } from './intro.js';
import { QUICK, chips, listPanel, reason } from './list.js';
import { floorOf, highest, metres, roadPanel } from './road.js';
import { Stage } from './scene.js';
import { offline } from '../pwa/offline.js';
import { demoPanel } from './demo.js';
import { openSheet, shareText, whatsapp } from './share.js';
import { VEHICLES, effortFor, ownVehicle } from './vehicles.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MAX_BOXES = 6000, MAX_LANES = 12, GAP = 2, SAMPLE = '03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv', calm = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = matchMedia('(max-width: 900px)');
// Colour is data. Stops get hues that stay clear of the axle states; weight is a grey tone; crush load is one ramp from paper to dark red.
const STOP = ['#3F6F99', '#D3BE93', '#7C5B7E', '#6FA3A0', '#A9B4BF', '#8C6F5A', '#2F4858', '#B79BB5'], GREY = ['#F4F4F1', '#A9ADAE', '#45494C'], ONE = '#E4E3DC', HEAT = ['#F4F4F1', '#E9C7A6', '#CF6F42', '#7E1D14'];
const ICON = { play: '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>', pause: '<svg viewBox="0 0 16 16"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>' }, KEEP = 'mm.load', SEEN = 'mm.intro';

// src: one load as given. { key, rows, names, csv, label(), own, mine }: `own` was typed or edited here, `mine` also covers an opened file. Never changed in place.
// out / skus: rows of the current load that the current vehicle cannot take, and the code each row prints on its boxes. manifest / res: the plan on screen.
const S = { src: null, vehicle: 'std', own: null, out: new Map(), skus: [], shown: null, manifest: null, res: null, none: false, truck: 0, step: 0, playing: 0, mode: 'load', note: null, tell: null, log: null, busy: null, hover: -1, open: false, run: 0, cmp: 0, past: [], tag: null, first: false, gap: false, road: { floor: null, over: 0, open: false, at: 0 } }, solved = new Map(), mine = new Map();
let stage = null, list = null, garage = null, intro = null, road = null, demo = null, back = null, timer = 0, serial = 0;
const vehicleOf = (id) => (id === 'own' ? ownVehicle(S.own) : VEHICLES[id]), rowName = (r, src = S.src) => (!r.renamed && src.names[r.sku]?.[getLang()]) || r.name;
const nameOf = (sku) => { const { src, skus } = S.shown, r = src.rows[skus.indexOf(sku)]; return (r && rowName(r, src)) || sku; };
/** The rows as a manifest for one vehicle, with the clearance that is switched on. Without all weights it goes by volume: est() says so for the plan on screen. */
const planOf = (rows, v, name = '') => toPlan(rows, v, name, { gap: S.gap ? GAP : 0 }), est = () => S.manifest?.weights === 'estimated', low = (s) => s.toLocaleLowerCase(getLang());
/** Elements the page shell does not have: the figures under the headline, the tight-fit note, the axle strip of the phone and the goods to tap on an empty page. */
const make = (tag, id, before) => { const e = document.createElement(tag); e.id = id; e.hidden = true; before.before(e); return e; }; make('dl', 'facts', $('#verdict')); make('div', 'scale', $('#modes')); make('button', 'tight', $('#trucks')); make('div', 'start', $('#trucks'));
const onRoad = () => S.mode === 'road', placed = () => S.res?.plan.trucks[S.truck]?.placements || [];
/** On the road the boxes are listed last stop first, so what is still on board after any stop is simply the first n of them. */
let route = { of: null, list: [] }; const onward = () => { const B = placed(); if (route.of !== B) route = { of: B, list: [...B].sort((a, b) => b.stop - a.stop || a.load_step - b.load_step) }; return route.list; };
const placeOf = (s) => S.src?.places?.[s] || '', stopText = (s) => (placeOf(s) ? `${s} ${esc(placeOf(s))}` : s); // stopText goes into markup
const boxes = () => (onRoad() ? onward() : placed()), trucksText = (n) => countText(n, S.vehicle), eye = () => S.mode === 'eye', axleName = (k) => t(k === 'rear' ? 'rearAxle' : k);

// ---------------------------------------------------------------- colour
const mix = (ramp, x) => { const C = window.THREE.Color, p = Math.max(0, Math.min(1, x)) * (ramp.length - 1), i = Math.min(ramp.length - 2, Math.floor(p)); return new C(ramp[i]).lerp(new C(ramp[i + 1]), p - i); };
const css = (ramp) => `linear-gradient(90deg,${Array.from({ length: 9 }, (_, i) => '#' + mix(ramp, i / 8).getHexString()).join()})`; // a scale, sampled from the same ramp as the boxes
const byStop = () => S.manifest.stops.length > 1, stopColour = (s) => STOP[S.manifest.stops.indexOf(s) % STOP.length], maxKg = () => Math.max(1, ...S.manifest.items.map((i) => i.weight_kg));
/** One weight throughout says nothing by its tone, so such a load stays light. */
const oneKg = () => new Set(S.manifest.items.map((i) => i.weight_kg)).size < 2;
function loadColour() { if (est() && !byStop()) return () => ONE; if (byStop()) return (p) => stopColour(p.stop); if (oneKg()) return () => ONE; const top = maxKg(), memo = new Map(); return (p) => memo.get(p.weight_kg) || memo.set(p.weight_kg, mix(GREY, p.weight_kg / top)).get(p.weight_kg); }
/** Share of each box's stacking limit in use after the first n steps, from the evaluator's own load-transfer functions. */
function crushAt(n) {
  const B = boxes();
  if (S.geo?.of !== B) { const g = B.map((p) => ({ kg: p.weight_kg, x: p.x, y: p.y, z: p.z, dx: p.dx, dy: p.dy, dz: p.dz, x1: p.x + p.dx, y1: p.y + p.dy, z1: p.z + p.dz })); S.geo = { of: B, g, contacts: supportContacts(g) }; }
  const loads = stackLoads({ boxes: S.geo.g.slice(0, n), contacts: S.geo.contacts.slice(0, n) }); return B.map((p, i) => { const cap = S.res.analysis.boxes[p.instance_id].cap; return cap > 0 ? (loads[i] || 0) / cap : 0; });
}

// ---------------------------------------------------------------- drawing the interface
const status = (v, hi, lo = -Infinity) => (v > hi + 1e-6 || v < lo - 1e-6 ? 'bad' : v > hi * .95 ? 'warn' : 'ok');
const states = (a) => Object.fromEntries(a.axles.map((x) => [x.k, status(x.kg, x.max, x.min)]));
/** What stands next to the weight of an axle: its limit, or by how much it is broken. */
const limitText = ({ kg, min, max }) => (kg > max + 1e-6 ? t('overBy', { a: num(kg - max) }) : kg < (min ?? -Infinity) - 1e-6 ? t('lowBy', { a: num(min - kg) }) : t('lim', { a: num(max) }));
function drawAxles() {
  if (eye()) return; const v = S.manifest.vehicle, a = weighAt(boxes(), S.step, v), st = states(a);
  for (const x of a.axles) {
    const e = $('#ax-' + x.k); if (!e) continue; /* an empty page has no scales */ e.innerHTML = `${axleName(x.k)}<b>${num(x.kg)} kg</b><small>${limitText(x)}</small><i></i>`; e.dataset.c = st[x.k];
    e.style.setProperty('--c', `var(--${st[x.k]})`); e.style.setProperty('--w', Math.max(0, Math.min(100, x.kg / x.max * 100)) + '%'); if (x.min) e.style.setProperty('--lo', x.min / x.max * 100 + '%');
  }
  const cg = $('#ax-cg'); if (cg) { stage?.gravity(a.cg ? a.cg.x : null); cg.innerHTML = a.cg ? `${t('cg')}<b>${num(a.cg.x)} cm</b><small>${low(t('frontWall'))}</small>` : ''; }
  stage?.lamps(est() ? { front: 'none', drive: 'none', bogie: 'none', rear: 'none' } : st); return Object.values(st).includes('bad');
}
function drawStep(slide = 0) {
  if (eye()) return; if (onRoad()) { stage?.show(S.step, { hover: S.hover }); drawAxles(); drawHigh(); if (S.open) drawDrawer(); return; }
  const B = boxes(), n = S.step, r = $('#step'), p = B[n - 1]; r.max = B.length; r.value = n; r.setAttribute('aria-valuetext', `${n} / ${B.length}`); $('#count').textContent = `${n} / ${B.length}`; $('#player').toggleAttribute('data-mid', n < B.length);
  $('#now').innerHTML = p ? `<b>${esc(nameOf(p.sku))}</b> ${est() ? '' : trim(p.weight_kg) + ' kg, '}${where(p)}, ${t('stop').toLowerCase()} ${p.stop}` : '';
  if (S.mode === 'crush' && stage) { const c = crushAt(n); stage.paint((_, i) => mix(HEAT, c[i])); }
  stage?.show(n, { slideMs: slide, hover: S.hover }); if (drawAxles() && n < B.length) $('#now').innerHTML += `<span>${t('midNote')}</span>`; if (S.open) drawDrawer();
}
const where = (p) => { const on = S.res.analysis.boxes[p.instance_id].on; return on.length ? t('on', { s: on.slice(0, 4).join(', ') + (on.length > 4 ? '…' : '') }) : t('floor'); };
/** Loading by eye is only worth a word when it would cost a vehicle more. */
const byEye = () => { const { plan, eye: base } = S.res; return base.trucks.length > plan.trucks.length ? t('byEye', { a: trucksText(base.trucks.length) }) : ''; };
/** Smallest offered vehicle that every complete row can enter; road vehicles are offered for road vehicles, containers for containers, as long as one fits. */
const roomier = () => Object.keys(VEHICLES).filter((id) => ![...toPlan(S.src.rows, VEHICLES[id], '').out.values()].some((w) => w.code !== 'missing')).sort((a, b) => { const box = (id) => /^(ft|dc|hc)/.test(id), f = (id) => (box(id) === box(S.vehicle) ? 0 : 1e12) + VEHICLES[id].length_cm * VEHICLES[id].width_cm * VEHICLES[id].height_cm; return f(a) - f(b); })[0];
// ---------------------------------------------------------------- on the road
const floorNow = () => S.road.floor ?? floorOf(S.vehicle, vehicleOf(S.vehicle));
/** Departure and every stop of this truck: what is left on board, and the state of the busiest axle with it. */
function legs() {
  const B = onward(), v = S.manifest.vehicle, on = [...new Set(B.map((p) => p.stop))].sort((a, b) => a - b), leg = (s) => { const n = s ? B.filter((p) => p.stop > s).length : B.length, a = weighAt(B, n, v), st = Object.values(states(a)); return { s, n, name: s ? placeOf(s) : '', kg: est() ? null : a.payload, state: !st.length || !n ? 'none' : st.includes('bad') ? 'bad' : st.includes('warn') ? 'warn' : 'ok' }; };
  return [leg(0), ...(on.length > 1 ? on.map(leg) : [])];
}
const highNow = () => highest({ floor: floorNow(), v: S.manifest.vehicle, cab: stage?.cab || [], boxes: onward().slice(0, S.step), open: S.road.open, over: S.road.over });
function drawHigh() { if (!onRoad() || !S.res) return; const h = highNow(); drawHead(); stage?.road({ ...h, open: S.road.open, over: S.road.over }); const e = $('#tHigh'); if (e) e.textContent = metres(h.top); }
function leg(i) { const L = legs(); S.road.at = Math.max(0, Math.min(L.length - 1, i)); S.step = L[S.road.at].n; }
function drawRoad() { const on = onRoad() && !!S.res; $('#road').hidden = !on; document.body.toggleAttribute('data-road', on); if (on) road.draw(); }
/** Limits broken after a stop, worst first, in words. The six rules look at the departing truck only, so this is said wherever they are. */
function wayText() {
  const F = S.res.route.slice().sort((a, b) => b.over - a.over), f = F[0]; if (!f) return '';
  return (S.res.plan.trucks.length > 1 ? `${t('truck')} ${f.truck_index}: ` : '') + t(f.low ? 'wayLow' : 'wayBad', { s: f.stop, k: low(axleName(f.k)), o: num(f.over), a: num(f.kg), l: num(f.limit) }) + (F.length > 1 ? t('wayMore', { n: F.length - 1 }) : '');
}
function rename(s, name) { // a preset or a file stays as it is: the first name makes a copy, as with every other edit
  if (!S.src.own) { S.past.push(S.src); S.src = ownSrc(S.src.rows, { base: S.src.label, names: S.src.names, csv: S.src.csv, places: S.src.places }); if (S.shown) S.shown = { ...S.shown, src: S.src }; drawPickers(); }
  S.src.places = { ...S.src.places, [s]: name.replace(/[\u0000-\u001f]/g, ' ').slice(0, 40).trim() }; mine.set(S.src.key, S.src); keep(); drawLegend();
}
function drawHint() { // one line, only when cargo is left out: why, and the way to take it along
  const e = $('#hint'), w = [...S.out.values()], bad = w.find((x) => x.code !== 'missing'), id = bad && roomier(); e.hidden = !w.length || !!S.busy || eye(); if (!e.hidden) {
    e.textContent = bad ? reason(bad) + (id ? '. ' + t('swap', { v: t(id) }) : '') : reason(w[0]); e.onclick = () => (id ? pickVehicle(id) : side('list')); }
  // a fit without room to load it: said once nothing more important is wrong
  const n = $('#tight'), k = S.res?.slack?.[S.truck], on = !!k && !S.busy && e.hidden && !S.gap && !eye() && !onRoad() && Math.min(k.length, k.width) < TIGHT_CM; n.hidden = !on; if (!on) return;
  n.innerHTML = `${t(k.length <= k.width ? 'tightL' : 'tightW', { a: trim(Math.max(0, Math.min(k.length, k.width))) })} <u>${t('tightFix')}</u>`; n.onclick = () => setGap(true);
}
/** Who arrives by a link came for that plan and gets no opening, only one line that says what this is. Gone with the first click, key, paste or drop. */
function drawGuide() { if (S.first) $('#what').hidden = false; }
function retire() {
  if (!S.first) return; S.first = false; const e = $('#what'); e.dataset.off = ''; setTimeout(() => { e.hidden = true; }, calm ? 0 : 300);
}
/** The answer in one sentence: does it fit, and in how many vehicles. */
function headline() {
  const { score, plan } = S.res, n = plan.trucks.length, away = S.src.rows.reduce((a, r, i) => a + (S.out.has(i) && S.out.get(i).code !== 'missing' ? r.qty : 0), 0) + plan.unplaced.length, v = { n: trucksText(n), k: num(away) };
  if (!n) return t('noneFit'); if (away) return t('fitPart', v); if (!score.valid) return t('fitBad'); return t((est() ? 'fitVol' : 'fit') + (n === 1 ? '1' : 'N'), v);
}
/** The figures a dispatcher asks for, for the truck in view: how full, how heavy, what is left at the door, loading metres. */
function figures() {
  const B = placed(), v = S.manifest.vehicle, kg = B.reduce((a, p) => a + p.weight_kg, 0), full = B.reduce((a, p) => a + p.dx * p.dy * p.dz, 0) / (v.length_cm * v.width_cm * v.height_cm);
  return { full: pct(full), kg: est() ? null : num(kg), cap: num(v.payload_max_kg), free: num((v.length_cm - Math.max(0, ...B.map((p) => p.x + p.dx))) / 100, 2), ldm: num(B.reduce((a, p) => a + (p.z < .01 ? p.dx * p.dy : 0), 0) / 24000, 2) };
}
function drawHead() {
  const h = $('#result'), v = $('#verdict'), f = $('#facts'), bare = !S.src?.rows.length; drawHint(); drawGuide(); drawStart(); document.body.toggleAttribute('data-bare', bare && !S.busy);
  if (S.busy || !S.res) {
    const u = vehicleOf(S.vehicle), m = (x) => num(x / 100, 2);
    h.innerHTML = S.busy ? (typeof S.busy === 'function' ? S.busy() : t(S.busy)) : bare ? `${t('rEmpty')}<small>${t('rEmptySub', { v: t(S.vehicle), l: m(u.length_cm), w: m(u.width_cm), h: m(u.height_cm), kg: num(u.payload_max_kg) })}</small>` : S.many ? t('noneMany') : S.none ? t([...S.out.values()].every((w) => w.code === 'missing') ? 'noneMiss' : 'noneFit') : t('build');
    v.hidden = f.hidden = true; $('#trucks').hidden = true; return;
  }
  const { score, analysis, plan, route } = S.res, bad = !score.valid, lost = S.src.csv?.errors.length || 0, away = [...S.out.values()], short = away.filter((w) => w.code === 'missing').length, kg = plan.trucks.reduce((a, x) => a + x.placements.reduce((b, p) => b + p.weight_kg, 0), 0), more = S.tell ? S.tell() : byEye(), quiet = !S.tell, way = wayText();
  if (onRoad()) { const x = highNow(); h.innerHTML = `${t('rHigh', { a: `<b>${metres(x.top)}</b>` })}<small>${t('rTotal', { w: t('rW_' + x.what) })}</small>`; } else h.innerHTML = headline() + (more ? `<small${quiet ? ' class="eye"' : ''}>${more}</small>` : '');
  const q = figures(); f.hidden = onRoad() || eye() || !plan.trucks.length; f.innerHTML = [[q.full, t('mFill')], q.kg === null ? ['–', t('mNoKg')] : [`${q.kg}`, t('mCap', { m: q.cap })], [`${q.free} m`, t('mFree')], [q.ldm, t('mLdm')]].map(([a, b]) => `<div><dt>${b}</dt><dd>${a}</dd></div>`).join('');
  const gaps = [lost && t('part', { n: num(lost) }), away.length - short && t('outFit', { n: num(away.length - short) }), short && t('outMiss', { n: num(short) })].filter(Boolean).join(' '), broken = bad && score.violations.some((x) => !['unplaced', 'quantity'].includes(x.check));
  // the rules may only be called met when everything asked for is on board and no axle goes over its limit on the way
  const word = broken ? `${t('bad')} ${t('badSub', { n: num(score.violation_count) })}` : way || (est() ? t('okVol') : gaps || plan.unplaced.length ? t('okPart') : t(score.axles_checked ? 'ok' : 'okNoAxle'));
  v.hidden = false; v.className = broken || way ? 'bad' : gaps || est() || bad ? 'part' : ''; v.setAttribute('aria-expanded', S.open);
  v.innerHTML = `${est() ? t('pcs', { n: num(analysis.margins.placed) }) + '.' : t('facts', { b: num(analysis.margins.placed), kg: num(kg) + ' kg' })} ${S.gap ? t('gapIs') + ' ' : ''}${gaps ? `<em>${gaps}</em> ` : ''}<u>${word}</u>`;
  const N = plan.trucks; $('#trucks').hidden = N.length < 2 || eye(); $('#head').toggleAttribute('data-few', N.length > 1 && N.length < 4 && !eye()); $('#trucks').innerHTML = N.map((x, i) => `<button data-i="${i}" aria-pressed="${i === S.truck}" aria-label="${t('truck')} ${x.truck_index}">${x.truck_index}</button>`).join('');
}
/** An empty page shows what can be tapped; with the first box it is gone. */
function drawStart() { const e = $('#start'), on = !S.src?.rows.length && !S.busy; e.hidden = !on; e.ariaLabel = t('quick'); e.setAttribute('role', 'group'); if (on) e.innerHTML = `<div class="chips">${chips()}</div>`; }
function setGap(on) { S.gap = on; S.tell = null; keep(); garage.draw(); plan(); }
function drawLegend() {
  if (!S.res) { $('#legend').innerHTML = ''; return; } const M = S.manifest, B = boxes(), all = M.stops, e = $('#legend'), [l, c, y, r] = $$('#modes button'); r.textContent = t('mRoad'); l.textContent = t(byStop() ? 'mStop' : est() ? 'load' : 'mWeight'); c.textContent = t('mCrush'); y.textContent = t('mEye');
  $$('#modes button').forEach((b) => { b.setAttribute('aria-pressed', b.dataset.m === S.mode); b.disabled = b.dataset.m === 'crush' && est(); });
  const cut = Math.max(S.res.plan.trucks.length, S.res.eye.trucks.length) > MAX_LANES, scale = (a, ramp, b) => `<span>${a}<i class="ramp" style="background:${css(ramp)}"></i>${b}</span>`;
  e.innerHTML = eye() ? `<span>${t('eyeNote')}${cut ? ' ' + t('eyeCap', { a: Math.min(MAX_LANES, S.res.plan.trucks.length) + Math.min(MAX_LANES, S.res.eye.trucks.length), b: S.res.plan.trucks.length + S.res.eye.trucks.length }) : ''}</span>`
    : S.mode === 'crush' ? scale('0', HEAT, t('crushKey', { a: pct(1) }))
      : byStop() ? all.filter((s) => B.some((p) => p.stop === s)).map((s) => `<span><i style="background:${stopColour(s)}"></i>${t(s === all[0] ? 'stopFirst' : s === all.at(-1) ? 'stopLast' : 'stopN', { s: stopText(s) })}</span>`).join('') : est() ? '' : oneKg() ? `<span><i style="background:${ONE};box-shadow:inset 0 0 0 1px var(--mid)"></i>${t('all1', { a: trim(maxKg()) })}</span>` : scale('0', GREY, `${num(maxKg())} kg`);
}
function drawDrawer() {
  const e = $('#drawer'); e.hidden = !S.open; document.body.toggleAttribute('data-open', S.open); $('#verdict').setAttribute('aria-expanded', S.open); if (!S.open) return;
  const kv = (rows) => `<dl class="kv">${rows.map(([k, v, bad]) => `<dt>${k}</dt><dd class="${bad ? 'bad' : ''}">${v}</dd>`).join('')}</dl>`; let html = '';
  if (S.res && !S.busy) {
    const { score, analysis: { margins: m }, lowerBound, ms } = S.res, v = S.manifest.vehicle, B = boxes(), a = weighAt(B, S.step, v), steer = a.axles.find((x) => x.min), kind = kindOf(v), on = B.slice(0, S.step), done = S.step === boxes().length, s = a.lateral_signed, groups = m.groups.some((g) => g.length), lim = v.max_lateral_cg_offset_cm;
    const text = [t('m1', { a: num(m.placed), b: num(m.wanted) }), m.stacked ? t('m2', { a: pct(m.minSupport) }) : t('m2f'), est() ? t('mNoKg') : m.maxCrush ? t('m3', { a: pct(m.maxCrush) }) : t('m3f'), est() ? t('mNoKg') : score.axles_checked ? t('m4', { k: t(m.tightest.k + '_'), a: pct(m.tightest.r) }) : t('m4n'), m.stops.length > 1 ? t('m5', { a: m.stops.length }) : t('m5f'), t(groups ? 'm6' : 'm6f')];
    html += `<h2>${t('rules')}</h2>` + kv(RULES.map((r, i) => { const c = score.violations.filter((x) => x.rule === r).length; return [t('r' + (i + 1)), c ? t('fail', { n: num(c) }) : text[i], c]; })) + (S.res.route.length ? `<p class="bad">${wayText()}</p>` : '') + `<p>${t('rowsNote')}</p>`;
    { const T = S.res.plan.trucks[S.truck]?.placements || [], stops = [...new Set(T.map((p) => p.stop))].sort((x, y) => x - y), W = (s) => { const L = T.filter((p) => p.stop > s); return weighAt(L, L.length, v).axles; }; // every axle after every stop, with its limit
      if (stops.length > 1 && a.axles.length) html += `<h2>${t('mRoad')}</h2><table class="way"><thead><tr><th></th>${a.axles.map((x) => `<th>${axleName(x.k)}<small>≤ ${num(x.max)} kg</small></th>`).join('')}</tr></thead><tbody>${[0, ...stops.slice(0, -1)].map((s) => `<tr><td>${s ? t('rAfter', { s: stopText(s) }) : t('rStart')}</td>${W(s).map((x) => { const st = status(x.kg, x.max, x.min); return `<td class="${st}">${num(x.kg)}${st === 'bad' ? `<small>${limitText(x)}</small>` : ''}</td>`; }).join('')}</tr>`).join('')}</tbody></table>`; }
    html += `<h2>${t('thisTruck')}, ${done ? t('atEnd') : onRoad() ? t('rAfter', { s: stopText(legs()[S.road.at].s) }) : t('atStep', { n: S.step, m: boxes().length })}</h2>` + kv([...(est() ? [[t('payload'), t('mNoKg')]] : [[t('payload'), `${num(a.payload)} / ${num(v.payload_max_kg)} kg`, a.payload > v.payload_max_kg + 1e-6], [t('lateral'), `${num(a.lateral, 1)} cm${a.lateral < .05 ? '' : ' ' + t(s > 0 ? 'dirR' : 'dirL')} (${t('max')} ${trim(lim)})`, a.lateral > lim + 1e-6], ...(steer ? [[t('steerMin'), `${num(steer.min)}–${num(steer.max)} kg`]] : [[t('noAxle'), t('noAxleV')], ...(a.cg ? [[t('cgRow'), `${num(a.cg.x)} cm`]] : [])])]),
      [t('free'), `${num((v.length_cm - Math.max(0, ...on.map((p) => p.x + p.dx))) / 100, 2)} m`], [t('ldm'), `${num(on.reduce((x, p) => x + (p.z < .01 ? p.dx * p.dy : 0), 0) / 24000, 2)} m`]]) + `<p>${est() ? t('okVol') : done ? (kind === 'unknown' ? t('ownNote') : t('weigh')) : t('midNote')}</p>`;
    html += `<h2>${t('solution')}</h2>` + kv([[t(S.vehicle), `${trim(v.length_cm)} × ${trim(v.width_cm)} × ${trim(v.height_cm)} cm`], [t('fill'), pct(score.volume_utilization_pct / 100, 1)], [t('bound'), trucksText(lowerBound)], [t('solved'), `${num(ms / 1000, 2)} ${t('sec')}`]]) + `<p>${t('eyeNote')}</p>` + (kind === 'rigid2' ? `<p>${t('typical')}</p>` : '') + (v.obstacles_cm ? `<p>${t('arches')}</p>` : '');
  }
  const c = S.log; if (c) {
    const row = (m, k, cls) => `<dt class="${cls}">${t(k)}, ${m.no == null ? t('file') : t('line', { n: m.no })}</dt><dd>${esc(render(m, getLang()))}</dd>`, log = `<h2>${t('log')}, ${t('logOk', { a: c.rows - c.errors.length, b: c.rows })}</h2><dl class="log">${c.errors.flatMap((x) => x.list.map((m) => row({ ...m, no: x.no }, 'rejected', 'e'))).join('')}${c.warnings.map((m) => row(m, 'warnings', 'w')).join('')}${c.infos.map((m) => row(m, 'notes', '')).join('')}</dl>`;
    html = c.errors.length ? log + html : html + log; // rejected cargo comes first
  }
  const top = e.scrollTop; e.innerHTML = `<header><h2>${t('details')}</h2><button class="txt">${t('close')}</button></header>${html}`; e.scrollTop = top; e.querySelector('button').onclick = () => { drawer(false); $('#verdict').focus(); };
}
/** One place on the right, taken by the details, the list or nothing; two small panels hang from the bar. */
function side(name) {
  S.open = name === 'drawer'; const l = $('#list'), was = !l.hidden; l.hidden = name !== 'list'; document.body.toggleAttribute('data-list', name === 'list'); $('#rows').setAttribute('aria-expanded', name === 'list');
  if (name) { pop(false); park(false); show(false); } drawDrawer(); if (name === 'list') list.draw(); else if (was) mark(-1);
}
const drawer = (on) => side(on ? 'drawer' : null);
const pop = (on) => { $('#pop').hidden = !on; $('#csv').setAttribute('aria-expanded', on); if (on) { park(false); show(false); } };
const show = (on) => { demo.open(on); $('#help').setAttribute('aria-expanded', on); if (on) { pop(false); park(false); } };
function park(on) {
  const g = $('#garage'), b = $('#fleet'); if (on) { pop(false); show(false); g.style.left = Math.max(12, Math.min(innerWidth - 612, b.getBoundingClientRect().left - 16)) + 'px'; g.style.top = $('#bar').getBoundingClientRect().bottom - 1 + 'px'; } else S.cmp++;
  g.hidden = !on; b.setAttribute('aria-expanded', on); clearTimeout(S.glance); if (on) { garage.draw(); S.glance = setTimeout(compare, 500); } // whoever opens the register and picks at once keeps the workers, warmed up, for the vehicle picked
}
const mark = (i) => { const c = i < 0 ? null : S.skus[i]; if (!stage || stage.marked === c) return; stage.marked = c; if (stage.mesh) stage.show(stage.multi ? stage.boxes.length : S.step, { hover: S.hover }); };
function drawStage() { // boxes, lanes and colours for the current truck and mode
  const B = boxes(), marks = [], none = !S.src?.rows.length, axles = eye() || none || est() ? '' : (kindOf(S.manifest.vehicle) === 'unknown' ? ['cg'] : weighAt([], 0, S.manifest.vehicle).axles.map((x) => x.k)).map((k) => `<span id="ax-${k}" class="ax"></span>`).join(''), strip = narrow.matches; $('#scale').hidden = !strip || !axles; $('#scale').innerHTML = strip ? axles : ''; $('#lens').hidden = !S.res;
  const tags = none ? '' : (strip ? '' : axles) + `<span id="tFront" class="wall" hidden>${t('frontWall')}</span><span id="tRear" class="wall" hidden>${t('rearDoor')}</span>${onRoad() ? '<span id="tHigh" class="lane" hidden></span>' : ''}`; /* hidden until the next frame has a place for them */
  B.forEach((p, i) => { if (i && p.stop !== B[i - 1].stop) marks.push(`<i style="left:${i / B.length * 100}%"></i>`); }); $('#ticks').innerHTML = marks.length < 12 ? marks.join('') : ''; $('#player').toggleAttribute('data-off', eye() || !B.length); if (!onRoad()) stage?.road(null); if (eye()) $('#player').removeAttribute('data-mid');
  if (!eye()) { $('#tags').innerHTML = tags; stage?.load([{ boxes: B }], loadColour()); return; }
  $('#tags').innerHTML = `<span id="lEye" class="lane" hidden>${t('eye')}</span><span id="lOpt" class="lane" hidden>${t('opt')}</span>`; if (!stage) return;
  // two columns, by eye on the left; on a tall screen one column with the optimised trucks in front
  const v = S.manifest.vehicle, r = stage.rigBox, len = r.max.x - r.min.x + 3, pitch = v.width_cm / 100 + 2.6, tall = stage.tall, E = S.res.eye.trucks.slice(0, MAX_LANES), O = S.res.plan.trucks.slice(0, MAX_LANES);
  const lane = (x, z) => (k, i) => ({ boxes: k.placements, x, z: z - i * pitch, lamps: states(weighAt(k.placements, k.placements.length, v)) });
  const lanes = tall ? [...O.map(lane(0, 0)), ...E.map(lane(0, -O.length * pitch - 2))] : [...E.map(lane(0, 0)), ...O.map(lane(len, 0))], h = v.height_cm / 100 + .4, V = window.THREE.Vector3, mid = (l) => new V(l.x + v.length_cm / 200, h, l.z - v.width_cm / 200);
  S.lanes = { eye: mid(lanes[tall ? lanes.length - 1 : E.length - 1]), opt: mid(lanes[tall ? O.length - 1 : lanes.length - 1]) }; stage.load(lanes, loadColour()); stage.show(stage.boxes.length);
}
function drawNote() { const e = $('#note'); e.hidden = !S.note; if (S.note) e.textContent = S.note(); }
function drawPlay() { $('#play').innerHTML = S.playing ? ICON.pause : ICON.play; $('#play').ariaLabel = t(S.playing ? 'pause' : 'play'); }
function drawPickers() {
  const e = $('#load'), k = S.src?.key, own = [...mine.values()].slice(-5); e.ariaLabel = t('load'); if (S.src && !own.includes(S.src)) own.push(S.src);
  e.innerHTML = [...own.map((x) => [x.key, x.label()]), ...(S.src?.rows.length ? [['new', '+ ' + t('newLoad_')]] : [])].map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''); if (k) e.value = k;
  const f = $('#fleet'), v = vehicleOf(S.vehicle), size = `${trim(v.length_cm)} × ${trim(v.width_cm)} × ${trim(v.height_cm)}`; f.textContent = S.vehicle === 'own' ? `${t('own_')} ${narrow.matches ? trim(v.length_cm) + ' cm' : size}` : t(S.vehicle + (narrow.matches ? '_' : '')); f.ariaLabel = `${t('vehicles')}: ${f.textContent}`; f.title = t('inside', { l: trim(v.length_cm), w: trim(v.width_cm), h: trim(v.height_cm) });
  $('#sheet').textContent = t(narrow.matches ? 'sheet_' : 'sheet'); $('#sheet').ariaLabel = t('sheet'); $('#share').textContent = t('link'); $('#share').ariaLabel = t('share'); $('#help').textContent = t(narrow.matches ? 'samples_' : 'samples'); $('#help').ariaLabel = $('#help').title = t('samples');
  $('#say').placeholder = t(narrow.matches ? 'say_' : 'say'); $('#say').ariaLabel = t('sayLabel');
  const w = $('#views'), at = w.value || 'iso'; w.ariaLabel = t('views'); w.innerHTML = ['iso', 'side', 'top', 'rear'].map((x) => `<option value="${x}">${t(x)}</option>`).join(''); w.value = at;
}
function drawText() {
  document.documentElement.lang = getLang(); document.title = t('title'); $$('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
  $('#lang').textContent = t('other'); $('#lang').ariaLabel = t('otherName'); $('#lang').lang = t('otherLang'); intro.draw(); $('#modes').ariaLabel = t('modes'); drawRoad(); $('#trucks').ariaLabel = t('trucks');
  $('#prev').ariaLabel = t('prev'); $('#next').ariaLabel = t('next'); $('#step').ariaLabel = t('step'); $('#modes').hidden = !S.res; $('#list').ariaLabel = t('list'); $('#garage').ariaLabel = t('vehicles'); drawPickers(); drawPlay(); drawNote(); drawHead(); drawLegend(); drawDrawer(); list.draw(); garage.draw(); demo.draw(); drawRead();
  if (S.res || S.none) { drawStage(); drawStep(); }
}

// ---------------------------------------------------------------- playback
function play(totalMs) {
  const n = boxes().length; if (!n || eye() || onRoad()) return; if (S.step >= n) S.step = 0;
  const from = S.step, dur = totalMs ?? Math.min(24000, Math.max(5000, (n - from) * 110)), t0 = performance.now(), me = S.playing = Symbol(); drawPlay();
  const tick = (now) => {
    if (S.playing !== me) return;
    const k = Math.min(n, from + Math.max(1, Math.ceil((now - t0) / dur * (n - from)))); if (k !== S.step) { S.step = k; drawStep(totalMs ? 0 : Math.min(240, dur / n * .9)); }
    if (k < n) requestAnimationFrame(tick); else stop();
  };
  requestAnimationFrame(tick);
}
function stop() { S.playing = 0; drawPlay(); }
function go(n) { if (eye() || onRoad()) return; stop(); const old = S.step; S.step = Math.max(0, Math.min(boxes().length, n)); drawStep(S.step === old + 1 && !calm ? 240 : 0); }
function full() { stop(); S.step = boxes().length; S.hover = -1; $('#tip').hidden = true; }
function selectTruck(i) { S.truck = i; full(); if (onRoad()) { leg(0); drawRoad(); } drawHead(); drawLegend(); drawStage(); drawStep(); }
function selectMode(m) {
  if (!S.res || m === S.mode) return; const was = eye() || onRoad(), at = S.step; stop(); S.mode = m; S.hover = -1; $('#tip').hidden = true; S.step = boxes().length; if (onRoad()) leg(0); drawHead(); drawLegend(); drawRoad();
  if (was || eye() || onRoad()) { drawStage(); drawStep(); $('#views').value = 'iso'; stage?.look(onRoad() ? 'road' : 'iso'); } else { S.step = at; stage?.paint(loadColour()); drawStep(); }
}

// ---------------------------------------------------------------- planning
const keyOf = (m) => JSON.stringify([m.vehicle, m.items, m.clearance_cm || 0]);
/** The load in one vehicle: from memory if it was solved before, else computed now. */
async function solveIn(src, id, onStage) {
  const p = planOf(src.rows, vehicleOf(id), src.id || src.label()); if (!p.manifest) return { ...p, res: null };
  const key = keyOf(p.manifest); let res = solved.get(key);
  if (!res) { res = await solve(p.manifest, onStage, effortFor(id)); res.eye = baselinePlan(solverView(eyeView(p.manifest))); solved.set(key, res); if (solved.size > 80) solved.delete(solved.keys().next().value); }
  return { ...p, res };
}
/** Solves the current load in the current vehicle; every picker, cell and typed line lands here. `live`: an edit, so the camera and the eye stay where they are. */
async function plan({ live = false } = {}) {
  const me = ++S.run, src = S.src, v = vehicleOf(S.vehicle), p = planOf(src.rows, v), n = p.manifest ? p.manifest.items.reduce((a, i) => a + i.quantity, 0) : 0; clearTimeout(timer); stop(); S.cmp++;
  Object.assign(S, { out: p.out, skus: p.skus }); list.refresh();
  if (stage && !S.res && !S.none) { stage.vehicle(v, floorNow()); stage.look('iso', true); } // an empty trailer is on screen from the first frame
  const many = n > MAX_BOXES; S.note = many ? () => t('tooMany', { n: num(n), m: num(MAX_BOXES) }) : null; S.busy = null; drawPickers(); drawNote(); $('#sheet').disabled = $('#share').disabled = true; if (n && !many) { S.busy = 'build'; drawHead(); }
  try {
    const r = many ? { manifest: null, res: null, skus: p.skus } : await solveIn(src, S.vehicle, (s) => { if (me === S.run) { S.busy = s; drawHead(); } }); if (me !== S.run) return;
    const moved = S.drawn !== JSON.stringify(v), at = live ? S.truck : 0; S.drawn = JSON.stringify(v);
    Object.assign(S, { manifest: r.manifest || { vehicle: v, items: [], stops: [1], scenario_id: '' }, res: r.res, none: !r.res, many, truck: Math.min(at, (r.res?.plan.trucks.length || 1) - 1), busy: null, hover: -1, step: 0, shown: { src, skus: r.skus } }); if ((S.none && (eye() || onRoad())) || (S.mode === 'crush' && est())) S.mode = 'load'; if (onRoad()) leg(live ? S.road.at : 0);
    $('#tip').hidden = true; $('#modes').hidden = !S.res; if (stage && (moved || !stage.v)) stage.vehicle(v, floorNow());
    drawHead(); drawLegend(); drawRoad(); drawStage(); drawAxles(); drawDrawer(); list.refresh(); garage.refresh(); garage.press();
    // on a phone the text above and the axle strip below take room from the truck, so the camera is set after them, also when an edit adds a line
    { const room = narrow.matches && stage && !stage.manual ? insets().map(Math.round).join() : ''; if (!live || moved || room !== S.room) stage?.look(stage.view); S.room = room; } $('#sheet').disabled = !boxes().length; $('#share').disabled = !src.rows.length;
    if (onRoad()) drawStep(); else if (intro.on()) { drawStep(); intro.refresh(); } else if (!eye()) { if (live || calm || document.hidden || !stage || S.none) { S.step = boxes().length; drawStep(); } else { drawStep(); play(1100); } }
    if (!$('#garage').hidden) compare();
  } catch (e) { if (e instanceof Superseded || me !== S.run) return; console.error(e); S.busy = null; S.note = () => t('failed', { e: e.message }); drawHead(); drawNote(); }
}
/** Fills the last column of the vehicle register, one vehicle after the other. Stops as soon as anything else is asked. */
async function compare() {
  const me = ++S.cmp, src = S.src; try { for (const id of Object.keys(VEHICLES)) { if (S.busy || me !== S.cmp) return; await solveIn(src, id); if (me !== S.cmp) return; garage.refresh(); } } catch (e) { if (!(e instanceof Superseded)) throw e; }
}
function need(id) {
  const v = vehicleOf(id); if (!v || !S.src) return null; if (!S.src.rows.length) return { n: 0, bare: true }; const p = planOf(S.src.rows, v); if (!p.manifest) return { n: 0 }; const r = solved.get(keyOf(p.manifest)); if (!r) return null;
  const n = r.plan.trucks.length, s = p.manifest.items.reduce(([a, b], i) => [a + i.quantity * i.length_cm * i.width_cm * i.height_cm, b + i.quantity * i.weight_kg], [0, 0]); return { n, skipped: p.out.size + (r.plan.unplaced.length ? 1 : 0), share: t('full', { p: pct(Math.max(s[0] / (v.length_cm * v.width_cm * v.height_cm), p.manifest.weights ? 0 : s[1] / v.payload_max_kg) / n) }) };
}
function pickVehicle(id) { if (id === S.vehicle || !vehicleOf(id)) return; S.vehicle = id; S.road.floor = null; S.tell = null; keep(); garage.press(); plan(); }

function use(src, { tell = null, open = null } = {}) {
  Object.assign(S, { src, log: src.csv || null, tell }); if (src.mine && src.rows.length) mine.set(src.key, src); if (src.own) keep(); pop(false); list.draw(); if (open) side(open); return plan();
}
function refuse(text, log = null) { S.note = text; pop(false); drawPickers(); drawNote(); if (log) { S.log = log; drawer(true); } return null; }
const preset = async (id) => { const p = (await samples()).find((x) => x.id === id); return use({ key: id, id: p.manifest.scenario_id, label: () => t(id), rows: fromItems(p.manifest.items), names: p.names }); };
const named = (s) => { s.label = () => s.title || (!s.rows.length ? t('newLoad') : s.base ? t('edited', { n: s.base() }) : t('mine')); return s; }, ownSrc = (rows, more = {}) => named({ key: 'own' + ++serial, own: true, mine: true, title: '', names: {}, base: null, rows, ...more });
/** The current load with other rows: the same list when it is the visitor's own, a copy when it is a preset or a file. */
const withRows = (s, rows) => (s.own ? named({ ...s, rows }) : ownSrc(rows, { base: s.label, names: s.names, csv: s.csv, places: s.places }));
/** A clean page: no rows, the vehicle as it is. Other loads of this visit stay in the menu. */
const blank = () => { if (S.src?.rows.length) S.past.push(S.src); return use(ownSrc([])); };
/** Rows arriving from outside join a list that was typed here, and start a new one otherwise. */
function add(rows) { if (S.src?.own) edit([...S.src.rows, ...rows].slice(0, MAX_ROWS), null, true); else { if (S.src?.rows.length) S.past.push(S.src); use(ownSrc(rows.slice(0, MAX_ROWS))); } }
/** Every change of the list. A preset or a file is never altered: its first edit makes a copy. Keystrokes in one cell are one step back. */
function edit(rows, tag = null, whole = false) {
  const old = S.src; if (tag === null || tag !== S.tag || !old.own) S.past.push(old); if (S.past.length > 60) S.past.shift(); S.tag = tag; S.tell = null;
  if (!rows.length) { mine.delete(old.key); store(null); S.src = ownSrc([]); S.log = null; list.draw(); return plan(); } // the last row is gone: an empty page, never somebody else's load
  S.src = withRows(old, rows); mine.set(S.src.key, S.src); const { out, skus } = planOf(rows, vehicleOf(S.vehicle)); Object.assign(S, { out, skus }); keep(); if (whole) list.draw(); else list.refresh(); clearTimeout(timer); timer = setTimeout(() => plan({ live: true }), whole ? 0 : 160);
}
function undo() { const p = S.past.pop(); if (!p) return; S.tag = null; S.tell = null; S.src = p; S.log = p.csv || null; if (p.mine && p.rows.length) mine.set(p.key, p); if (p.own) keep(); list.draw(); plan({ live: true }); }
/** Largest quantity of one row that needs no more vehicles than now. Each trial is a real packing, so the result is a found maximum, not a formula. */
async function fill(i, trucks = S.res?.plan.trucks.length || 1, sample = false) {
  const src = S.src, v = vehicleOf(S.vehicle), others = src.rows.reduce((a, r, j) => a + (j !== i && !missing(r).length ? r.qty : 0), 0), top = Math.min(ceilingFor(src.rows, i, v, trucks), MAX_BOXES - others), me = ++S.run, at = (q) => planOf(src.rows.map((r, j) => (j === i ? { ...r, qty: q } : r)), v).manifest;
  clearTimeout(timer); stop(); S.cmp++; let lo = S.shown?.src === src && S.res?.score.valid ? src.rows[i].qty : 0, hi = top + 1, step = 0; const t0 = performance.now(), found = [lo];
  try {
    while (hi - lo > 1 && step < 14 && performance.now() - t0 < 12000) { // counted in trials, so a slow machine finds the same number; the clock is only a safety net
      const q = step === 0 ? top : lo === found[0] ? Math.max(lo + 1, Math.floor(lo + (hi - lo) * .93)) : Math.floor((lo + hi) / 2); step++; S.busy = () => t('filling', { n: num(q) }); drawHead();
      const ok = await fits(at(q), trucks); if (me !== S.run) return; if (ok) { lo = q; found.push(q); } else hi = q;
    }
  } catch (e) { if (e instanceof Superseded) return; throw e; }
  S.busy = null; let q = Math.max(1, lo); const show = async () => { S.past.push(src); S.tag = null; const rows = src.rows.map((r, j) => (j === i ? { ...r, qty: q } : r)); S.src = sample ? { ...src, rows } : withRows(src, rows); if (S.src.mine) mine.set(S.src.key, S.src); S.tell = () => t(q >= top ? 'fillMax' : 'filled', { a: num(q), b: num(top) }); keep(); list.draw(); await plan({ live: true }); };
  await show(); for (let k = 0; k < 4 && S.res && S.shown?.src === S.src && S.res.plan.trucks.length > trucks && q > 1; k++) { q = Math.max(1, Math.floor(q * .985)); S.past.pop(); await show(); } // the full search may differ from the quick one
}
let got = null; const samples = () => (got ??= fetch(new URL('../../presets.json', import.meta.url)).then((r) => r.json()).catch((e) => { got = null; throw e; })); // fetched when a sample is asked for
let files = 0;
function openCsv(c, name, key = 'csv' + ++files) {
  try {
    if (c instanceof ArrayBuffer) c = csvToManifest(decode(c), name.replace(/\.[^.]+$/, ''), 4200, null); // size and payload are judged per vehicle, not here
    return c.manifest ? use({ key, label: () => (key === 'sample' ? t('sampleName') : name), id: name.replace(/\.[^.]+$/, ''), rows: fromItems(c.manifest.items).slice(0, MAX_ROWS), names: {}, csv: c, mine: key !== 'sample' }) : refuse(() => `${t('csvFail')}: ${render({ code: 'noRows' }, getLang())}`, c);
  } catch (e) { if (!(e instanceof CsvError)) throw e; return refuse(() => `${t('csvFail')}: ${render(e.msg, getLang())}`); }
}
const sample = async () => openCsv(await (await fetch(new URL('../../samples/' + SAMPLE, import.meta.url))).arrayBuffer(), SAMPLE, 'sample');
/** The sheet as the page shows it for printing. Height settings, clearance and limits broken on the way go along, so paper and screen say the same. */
const sheetNow = () => ({ manifest: { ...S.manifest, scenario_id: S.src.id || S.src.label() }, ...S.res, nameOf, rejected: (S.src.csv?.errors.length || 0) + S.out.size, places: S.src.places, floor: floorNow(), road: { open: S.road.open, over: S.road.over, cab: stage?.cab || [] } });
function printSheet() { side(null); pop(false); park(false); show(false); openSheet(sheetNow(), { narrow: narrow.matches, share: () => share($('#share')), done: () => $('#sheet').focus() }); }

// ---------------------------------------------------------------- typed line, link, memory
function drawRead(done) { // what the line means so far, before it counts
  const e = $('#read'), s = $('#say').value.trim(), on = document.activeElement === $('#say'), show = (x) => { e.hidden = !x; document.body.toggleAttribute('data-read', x); }; if (done) { e.innerHTML = done; return show(true); } if (!on || (!s && (S.src?.own || S.src?.trial))) return show(false); show(true);
  if (!s) { if (S.src?.rows.length) e.innerHTML = `<div class="chips">${chips()}</div>${t('readHelp')}`; else e.innerHTML = t('readHelp'); return; } const r = readLine(s); if (!r || r.missing.length === 4) { e.textContent = t('readNo'); return; }
  const { row: q, missing: m, notes: N } = r, lack = (k) => `<em>${t('readAsk', { k: t('f_' + k) })}</em>`, has = (c) => N.find((n) => n.code === c), out = [`<b>${r.fill ? 'max' : num(q.qty)} × ${esc(q.name || t('boxWord'))}</b>`, `${['l', 'w', 'h'].map((k) => (q[k] === null ? lack(k) : `<b>${trim(q[k])}</b>`)).join(' × ')} cm`, r.ask ? '' : m.includes('kg') ? `<em>${t('readNoKg')}</em>` : `<b>${trim(q.kg)} kg</b> ${t('each')}`];
  if (q.fragile) out.push(t('swFragile')); else if (has('selfStack') || q.top === 'self') out.push(t('nSelf')); else out.push(q.top ? t('kgTop', { a: num(q.top) }) : t('nNone')); if (!q.turn) out.push(t('noTurn')); if (q.tilt) out.push(t('swTilt')); if (q.stop > 1) out.push(t('stopN', { s: q.stop })); if (q.group) out.push(esc(q.group));
  const k = has('known'), c = has('columns'), u = has('unit'), T2 = has('total'); if (k) out.push(`<em>${t(k.p.key === 'euro' ? 'nKnown' : 'nIso', { l: k.p.l, w: k.p.w })}</em>`); if (c) out.push(`<em>${t('nColumns', { o: t('o' + c.p.order) })}</em>`); if (u) out.push(`<em>${t('nUnit', { u: u.p.unit })}</em>`); if (T2) out.push(t('nTotal', { t: num(T2.p.t) })); if (has('tiny')) out.push(`<em>${t('nTiny')}</em>`); { const y = has('typical'); if (y) out.push(`<em>${t(y.p.kg === null ? 'nTypicalSize' : 'nTypical')}</em>`); }
  const line = out.filter(Boolean).map((x) => `<span>${x}</span>`).join(''); // a number that could be a weight or a quantity is a question with two answers, and nothing is added before one is given
  e.innerHTML = r.ask ? `<strong>${t('readWhich', { n: trim(r.ask.n) })}</strong><span class="ask"><button data-as="kg">${t('asKg', { n: trim(r.ask.n) })}</button>${Number.isInteger(r.ask.n) ? `<button data-as="qty">${t('asQty', { n: num(r.ask.n) })}</button>` : ''}</span>${line}` : line + `<button class="k txt">${t('readAdd')}</button>`;
}
/** The example writes itself into the line: that shows where a load goes and how it is read. Any key or click of the visitor's own ends it. */
async function trial(line) {
  const s = $('#say'), wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), left = (v) => s.value !== v || document.activeElement !== s;
  if (!calm && !narrow.matches) { s.focus(); for (let i = 1; i <= line.length; i++) { s.value = line.slice(0, i); await wait(16); if (left(line.slice(0, i))) return; } drawRead(); await wait(450); if (left(line)) return; }
  s.value = line; commit(true);
}
/** `sample`: the example of the first visit. It is not the visitor's list, so it is not kept and their first own line starts a new one. */
function commit(sample = false, as = null) {
  const s = $('#say'); let r = readLine(s.value.trim()); if (!r || r.missing.length === 4) return drawRead(); if (r.ask) { if (!as) { drawRead(); return $('#read [data-as]')?.classList.add('now'); } r = answer(r, as); } s.value = ''; const was = S.src?.own ? S.res?.plan.trucks.length || 1 : 1;
  if (sample) { const key = t('tryMax'); S.past.push(S.src); use({ key, trial: true, label: () => key, rows: [r.row], names: {} }); } else add([r.row]); const i = S.src.rows.length - 1, gone = r.missing.filter((k) => k !== 'kg' || !narrow.matches); if (gone.length) { side('list'); list.focus(i, gone[0]); } /* planned already without a weight; on a desk the cursor waits in its cell */ else { if (narrow.matches) s.blur(); else { side('list'); s.focus(); list.reveal(i); } if (r.fill) fill(i, was, sample); } drawRead();
}
/** One tap puts a common item on the list; another tap on the same one adds more of it. Sizes and weights are typical and stand in the list to be corrected. */
function quick(k) {
  const q = QUICK[k], name = t('q_' + k), own = S.src?.own ? S.src.rows : [], i = own.findIndex((r) => r.name === name && r.l === q.l && r.w === q.w && r.h === q.h); side('list');
  if (i >= 0) edit(own.map((r, j) => (j === i ? { ...r, qty: Math.min(20000, r.qty + q.n) } : r)), null, true); else add([{ name, qty: q.n, l: q.l, w: q.w, h: q.h, kg: q.kg, stop: own.at(-1)?.stop || 1, turn: true, ...(q.tilt ? { tilt: true } : {}), fragile: false, top: q.top || 0, group: null }]);
}
function paste(text) {
  const r = readText(text); if (r.csv) { const id = S.src?.own; if (id) add(fromItems(r.csv.manifest.items)); else openCsv(r.csv, t('mine')); S.tell = () => t('readDone', { n: num(r.csv.manifest.items.length) }); if (!narrow.matches) side('list'); return drawRead(); }
  const ask = () => { if (!r.asks.length) return false; const e = $('#say'); e.value = r.asks[0]; e.focus(); drawRead(); return true; }; // a line with an open question goes back into the input, with the question
  if (!r.rows.length) return ask() || drawRead(r.why ? esc(render(r.why, getLang())) : t('readNo')); add(r.rows.map((x) => x.row)); if (!narrow.matches || r.rows.some((x) => x.missing.some((k) => k !== 'kg'))) side('list');
  S.tell = () => t('readDone', { n: num(r.rows.length) }) + (r.unread.length ? ` <em>${t('readBad', { x: esc(r.unread.slice(0, 3).join(' / ')) })}</em>` : ''); if (!ask()) drawRead();
}
const store = (v) => { try { if (v) localStorage.setItem(KEEP, v); else localStorage.removeItem(KEEP); } catch { /* private mode: nothing is kept */ } };
const load = () => ({ title: S.src.own ? S.src.title || (S.src.base ? S.src.label() : '') : S.src.label(), rows: S.src.rows.map((r) => ({ ...r, name: rowName(r) })), vehicle: S.vehicle, own: S.own, places: S.src.places, gap: S.gap ? GAP : 0 });
/** The own list survives a reload, in this browser only. An address that carried a load no longer matches once it is edited. */
function keep() { if (!S.src?.own) return; store(S.src.rows.length ? JSON.stringify(pack(load())) : null); if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
function restore(q) { if (!q) return false; Object.assign(S, { vehicle: q.vehicle, own: q.own || S.own, gap: !!q.gap }); use(ownSrc(q.rows, { title: q.title, places: q.places })); return true; }
/** On a phone one tap opens the system's share sheet (WhatsApp, mail, ...) with the plan in words and its link; where a browser has none, WhatsApp opens with the same text.
 *  On a desk the link is copied. The link carries the load itself, nothing is stored anywhere. */
async function share(b) {
  const hash = '#' + await encode(load()); history.replaceState(null, '', hash); const url = location.href;
  if (narrow.matches) { const text = shareText({ vehicle: t(S.vehicle), says: S.res ? plainText(headline()) : '', figures: S.res?.plan.trucks.length ? figures() : null, way: S.res ? wayText() : '', rows: S.src.rows.map((r) => ({ ...r, name: rowName(r) })), url }); if (navigator.share) try { await navigator.share({ title: t('sheet'), text }); return; } catch (e) { if (e.name === 'AbortError') return; } return whatsapp(text); }
  let ok = true; try { await navigator.clipboard.writeText(url); } catch { const e = document.createElement('textarea'); e.value = url; document.body.append(e); e.select(); ok = document.execCommand('copy'); e.remove(); }
  if (ok) { b.textContent = t('shared'); b.addEventListener('blur', () => { b.textContent = t('link'); }, { once: true }); setTimeout(() => { b.textContent = t('link'); }, 2500); }
}
const plainText = (h) => { const e = document.createElement('template'); e.innerHTML = h; return e.content.textContent; };

// ---------------------------------------------------------------- opening
/** The film always plays the first sample in the standard trailer. The visitor's own state waits in `back` and returns untouched. */
async function film() {
  const p = (await samples()).find((x) => x.id === 'heavy'); if (!p || !intro.on()) return; if (S.mode !== 'load') selectMode('load');
  Object.assign(S, { src: { key: 'heavy', id: p.manifest.scenario_id, label: () => t('heavy'), rows: fromItems(p.manifest.items), names: p.names }, vehicle: 'std', log: null, tell: null }); if (stage) stage.view = 'iso'; $('#views').value = 'iso'; return plan();
}
const RESTING = ['#bar', '#stage', '#list', '#drawer', '#garage', '#pop', '#demo'], rest = (on) => { document.body.toggleAttribute('data-intro', on); for (const s of RESTING) $(s).inert = on; };
function reopen() { side(null); pop(false); park(false); show(false); S.note = null; drawNote(); back = { src: S.src, vehicle: S.vehicle, log: S.log, tell: S.tell, gap: S.gap }; S.gap = false; rest(true); intro.open(); if (!narrow.matches) $('#iSkip').focus(); film(); }
/** Leaves the opening for the tool: the same stage, the camera glides to its working place. `then`: what the visitor asked for on the way in. */
function enter(then) {
  if (!intro.on()) return then?.();
  intro.close(); rest(false); if (S.mode !== 'load') selectMode('load'); full(); const b = back; back = null; if (stage) stage.glide = performance.now() + 400;
  if (b) Object.assign(S, b); if (then) then(); else if (b) plan(); else if (S.res) { drawHead(); drawStep(); }
  if (stage?.v) stage.look('iso', calm, 900); if (!narrow.matches && !then) { S.hush = true; $('#say').focus({ preventScroll: true }); S.hush = false; } // ready to type; the result stays uncovered
}
const filmLines = () => (S.src?.rows || []).map((r) => `${num(r.qty)} ${rowName(r)} ${trim(r.l)}x${trim(r.w)}x${trim(r.h)} ${trim(r.kg)} kg`);
function filmPaper() { // the loading order in short: neighbouring steps with the same product are one line
  if (!S.res) return null; const B = boxes(), v = S.manifest.vehicle, low = narrow.matches, runs = []; B.forEach((p, i) => { const r = runs.at(-1); if (r?.p.sku === p.sku) r.b = i + 1; else runs.push({ p, a: i + 1, b: i + 1 }); });
  return { title: t('sheet'), sub: `${t(S.vehicle)}, ${t('facts', { b: num(B.length), kg: num(B.reduce((a, p) => a + p.weight_kg, 0)) + ' kg' })}`, rows: runs.slice(0, low ? 4 : 8).map(({ p, a, b }) => [a === b ? a : `${a}–${b}`, nameOf(p.sku), t('iPcs', { n: b - a + 1 }), t('iFrom', { a: num(p.x) })].slice(0, low ? 3 : 4)), more: t('iMore', { n: num(B.length) }),
    axles: weighAt(B, B.length, v).axles.map((a) => [t(a.k + '_'), `${num(a.kg)} kg`]), link: `${location.host}${location.pathname}#l=…` };
}

// ---------------------------------------------------------------- events
function tags() {
  if (!S.res) return; const W = stage.host.clientWidth, laid = [], [, , left = 0, right = 0] = intro.on() ? insets() : [];
  const put = (id, at, dy, on = true) => { // keep every tag inside the view and off its neighbours
    const e = $(id), ends = on ? [at].flat().map((v) => stage.project(v)) : [null]; if (!e) return; e.hidden = ends.includes(null); if (e.hidden) return;
    const [p, r] = [ends[0], ends.at(-1)], q = [(p[0] + r[0]) / 2, (p[1] + r[1]) / 2];
    const w = e.offsetWidth, h = e.offsetHeight, x = Math.max(left + 6, Math.min(W - right - w - 6, q[0] - w / 2)); const edge = (u) => (p[0] === r[0] ? q[1] : p[1] + (r[1] - p[1]) * Math.max(0, Math.min(1, (u - p[0]) / (r[0] - p[0])))); let y = dy < 0 ? q[1] + dy - h : Math.max(edge(x), edge(x + w)) + dy; // below the whole plate edge
    if (dy > 0) { for (const o of laid) if (x < o.x + o.w + 6 && o.x < x + w + 6 && Math.abs(y - o.y) < h + 4) y = o.y + h + 4; laid.push({ x, y, w }); }
    e.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`;
  };
  if (stage.multi) { put('#lEye', S.lanes.eye, -8); put('#lOpt', S.lanes.opt, -8); return; }
  const flat = stage.view === 'top' || stage.view === 'rear', top = stage.view === 'top' && !stage.manual; put('#tFront', stage.anchor.front, -6, top); put('#tRear', stage.anchor.rear, -6, top);
  if (stage.mark) put('#tHigh', stage.mark, -6); if (!narrow.matches) for (const k in stage.axleAt) put('#ax-' + k, stage.axleAt[k], 8, !flat || stage.manual); // on a phone the readings stand in one strip
}
function insets() { // [px above, px below] the truck that belong to text
  if (intro.on()) return intro.insets($('#view'));
  if (narrow.matches) { // text above, axle strip and buttons below: the truck gets what is really free between them
    const v = $('#view').getBoundingClientRect(), H = v.height, L = $('#lens'), foot = L.offsetHeight ? v.bottom - L.getBoundingClientRect().top : 0; return [Math.min(H * .62, $('#head').offsetTop + $('#head').offsetHeight + 6), Math.min(H * .62, foot + 8)];
  }
  const h = $('#view').clientHeight, l = $('#lens').getBoundingClientRect(), y = l.top - $('#view').getBoundingClientRect().top, low = y > h / 2; const going = $$('#head [data-off]').reduce((a, e) => a + e.offsetHeight, 0); const list = narrow.matches && !$('#list').hidden; // on a phone the open list leaves a low view without readings
  return [Math.min(h * (list ? .5 : S.first ? .4 : .3), $('#head').offsetTop + $('#head').offsetHeight - going + 8), list ? 10 : Math.min(h * (narrow.matches ? (onRoad() ? .52 : .42) : .3), (low ? h - y : 0) + (!narrow.matches ? 64 : !onRoad() ? 78 : $('#more')?.getAttribute('aria-expanded') === 'true' ? 6 : 112))];
}
function hover(e, tap) {
  if (!S.res || (!tap && (e.buttons || e.pointerType === 'touch'))) return; const r = $('#view').getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top, i = stage.pick(x, y), tip = $('#tip');
  if (i !== S.hover) { S.hover = i; stage.show(stage.multi ? stage.boxes.length : S.step, { hover: i }); }
  tip.hidden = i < 0; if (i < 0) return;
  const p = stage.boxes[i].p, b = eye() ? null : S.res.analysis.boxes[p.instance_id]; tip.innerHTML = `<b>${esc(nameOf(p.sku))}</b><span>${trim(p.dx)} × ${trim(p.dy)} × ${trim(p.dz)} cm, ${trim(p.weight_kg)} kg</span><span>${t('stop')} ${p.stop}, ${t('step').toLowerCase()} ${p.load_step}${b ? ', ' + where(p) : ''}</span>${b ? `<span>${b.fragile ? t('fragile') : t('carries', { a: num(b.load), b: num(b.cap) })}</span>` : ''}`;
  tip.style.transform = `translate(${Math.max(8, Math.min(x + 16, r.width - tip.offsetWidth - 8))}px,${Math.max(8, Math.min(y + 16, r.height - tip.offsetHeight - 8))}px)`;
}
function wire() {
  $('#load').onchange = (e) => { const v = e.target.value; if (v === S.src.key) return; if (v === 'new') return blank(); S.past.push(S.src); if (mine.has(v)) use(mine.get(v)); };
  $('#fleet').onclick = () => park($('#garage').hidden); $('#rows').onclick = () => side($('#list').hidden ? 'list' : null);
  const say = $('#say'); say.oninput = () => drawRead(); say.onfocus = () => { pop(false); park(false); if (!S.hush && (S.src || S.none)) drawRead(); }; say.onclick = () => drawRead(); say.onblur = (e) => { if (!$('#read').contains(e.relatedTarget)) drawRead(); }; say.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } };
  $('#read').onpointerdown = (e) => { e.preventDefault(); const a = e.target.closest('[data-as]'); if (a) commit(false, a.dataset.as); else if (e.target.closest('.k')) commit(); }; // the line keeps its focus
  addEventListener('paste', (e) => { const s = e.clipboardData?.getData('text') || '', field = /INPUT|TEXTAREA/.test(e.target.tagName); if (e.defaultPrevented || (field && ((e.target !== say && e.target.id !== 'iSay') || !/[\n\t]/.test(s.trim()))) || !s.trim()) return; e.preventDefault(); if (e.target === say) say.value = ''; enter(() => paste(s)); });
  addEventListener('hashchange', async () => { const q = await openLink(location.hash); if (q) enter(() => restore(q)); else if (location.hash.startsWith('#l=')) refuse(() => t('linkBad')); });
  $('#lang').onclick = () => { setLang(getLang() === 'tr' ? 'en' : 'tr'); drawText(); };
  $('#csv').onclick = () => { if (S.open) drawer(false); pop($('#pop').hidden); }; $('#pick').onclick = () => $('#file').click(); $('#file').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { const c = await f.arrayBuffer(); enter(() => openCsv(c, f.name)); } };
  $('#read').onclick = (e) => { const b = e.target.closest('[data-q]'), a = e.target.closest('[data-as]'); if (a && e.detail === 0) return commit(false, a.dataset.as); /* by keyboard */ if (b) { quick(b.dataset.q); $('#say').blur(); } }; $('#start').onclick = (e) => { const b = e.target.closest('[data-q]'); if (b) quick(b.dataset.q); }; $('#sample').onclick = sample; $('#sheet').onclick = printSheet; $('#verdict').onclick = () => drawer(!S.open);
  $('#modes').onclick = (e) => e.target.dataset.m && selectMode(e.target.dataset.m); $('#views').onchange = (e) => { $('#tip').hidden = true; if (stage?.v) stage.look(e.target.value); };
  $('#play').onclick = () => (S.playing ? stop() : S.res && play()); $('#prev').onclick = () => S.res && go(S.step - 1); $('#next').onclick = () => S.res && go(S.step + 1); $('#step').oninput = (e) => S.res && go(Number(e.target.value));
  $('#help').onclick = () => show(!demo.on()); $('#share').onclick = () => S.src?.rows.length && share($('#share'));
  for (const k of ['click', 'input', 'change', 'paste', 'drop']) addEventListener(k, retire, true); // before the control acts, so the view is framed without the guide
  addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey && !['Tab', 'Shift', 'Escape', 'CapsLock'].includes(e.key)) retire(); }, true);
  $('#trucks').onclick = (e) => e.target.dataset.i && selectTruck(Number(e.target.dataset.i)); narrow.onchange = () => { drawPickers(); if (S.res || S.none) { drawStage(); drawStep(); } };
  addEventListener('keydown', (e) => {
    if (intro.on()) { if (e.key === 'Escape') enter(); return; }
    if (e.key === 'Escape') { if (!$('#pop').hidden) { pop(false); $('#csv').focus(); } else if (!$('#garage').hidden) { park(false); $('#fleet').focus(); } else if (demo.on()) { show(false); $('#help').focus(); } else if (e.target === say) say.blur(); else if (!$('#list').hidden) { side(null); $('#rows').focus(); } else if (S.open) { drawer(false); $('#verdict').focus(); } return; }
    if (!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey && !e.altKey && /^\d$/.test(e.key)) return say.focus(); // a digit anywhere starts a line
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'z' && !/INPUT|TEXTAREA/.test(e.target.tagName) && S.past.length) { e.preventDefault(); return undo(); }
    // an empty line leaves the player its keys
    if (!S.res || e.ctrlKey || e.metaKey || e.altKey || (/INPUT|BUTTON|SELECT/.test(e.target.tagName) && !(e.target === say && !say.value))) return; if (e.key === ' ') { e.preventDefault(); S.playing ? stop() : play(); } else if (e.key === 'ArrowRight') go(S.step + 1); else if (e.key === 'ArrowLeft') go(S.step - 1);
  });
  addEventListener('pointerdown', (e) => { if (!e.target.closest('#pop,#csv')) pop(false); if (!e.target.closest('#garage,#fleet')) park(false); if (!e.target.closest('#demo,#help')) show(false); });
  let depth = 0; const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (has(e)) { depth++; $('#drop').hidden = false; } }); addEventListener('dragleave', (e) => { if (has(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', async (e) => { e.preventDefault(); depth = 0; $('#drop').hidden = true; const f = e.dataTransfer.files[0]; if (f) { const c = await f.arrayBuffer(); enter(() => openCsv(c, f.name)); } });
  const v = $('#view'), off = () => { $('#tip').hidden = true; if (S.hover >= 0) { S.hover = -1; stage.show(stage.multi ? stage.boxes.length : S.step); } }; let down = null;
  v.addEventListener('pointermove', (e) => stage && e.target.id === 'gl' && hover(e)); v.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && off());
  v.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; if (e.pointerType === 'touch' && S.hover >= 0) off(); }); v.addEventListener('pointerup', (e) => { if (stage && down && e.pointerType === 'touch' && e.target.id === 'gl' && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8) hover(e, true); });
}

list = listPanel($('#list'), { src: () => S.src, out: () => S.out, title: () => S.src.label(), nameOf: (r) => rowName(r), colourOf: (r) => { if (!S.manifest || !window.THREE) return ''; const c = loadColour()({ stop: r.stop, weight_kg: r.kg }); return typeof c === 'string' ? c : c ? '#' + c.getHexString() : ''; },
  quick, edit, undo, canUndo: () => S.past.length > 0, fill, mark, paste, close: () => { side(null); $('#rows').focus(); }, next: () => $('#say').focus(), rename: (x) => { if (!S.src.own) { S.past.push(S.src); S.src = ownSrc(S.src.rows, { names: S.src.names, csv: S.src.csv, places: S.src.places }); if (S.shown) S.shown = { ...S.shown, src: S.src }; } S.src.title = x.slice(0, 80); mine.set(S.src.key, S.src); keep(); drawPickers(); } });
garage = garagePanel($('#garage'), { vehicle: () => S.vehicle, own: () => S.own, gap: () => S.gap, setGap, need, pick: (id) => { pickVehicle(id); park(false); $('#fleet').focus(); }, done: () => { park(false); $('#fleet').focus(); }, setOwn: (v) => { S.own = v; S.vehicle = 'own'; S.road.floor = null; S.tell = null; keep(); garage.press(); drawPickers(); clearTimeout(timer); timer = setTimeout(() => plan(), 250); } });

road = roadPanel($('#road'), { state: () => ({ ...S.road, floor: floorNow() }), stops: legs, rename, at: (i) => { leg(i); drawStep(); }, set: (p) => { Object.assign(S.road, p); if ('floor' in p && stage) { stage.vehicle(S.manifest.vehicle, floorNow()); drawStage(); } drawStep(); } });
demo = demoPanel({ load: (k) => { if (S.src?.rows.length) S.past.push(S.src); if (k === 'sample') sample(); else preset(k); }, film: reopen });
intro = introPanel($('#intro'), { calm, narrow: () => narrow.matches, ready: () => !!S.res && !S.busy && S.shown?.src === S.src, lines: filmLines, paper: filmPaper, mode: (m) => S.mode !== m && selectMode(m), fill: (k) => { const n = Math.round(boxes().length * k); if (n !== S.step) { S.step = n; drawStep(); } },
  result: () => `${headline()}. ${byEye()}`, max: () => enter(() => trial(t('tryMax'))), csv: () => $('#file').click(), skip: () => enter(), lang: () => $('#lang').onclick(),
  own: (line) => { const r = line && readLine(line); if (line && (!r || r.missing.length === 4)) return t('readNo'); enter(() => { $('#say').focus({ preventScroll: true }); if (line) { $('#say').value = line; commit(); } }); return ''; } });

if (document.documentElement.lang === 'tr' || /^tr\b/i.test(navigator.language)) setLang('tr'); // /tr/ is the Turkish page, whatever the browser says
const linked = location.hash.startsWith('#l='); let fresh = true; try { fresh = !localStorage.getItem(SEEN); localStorage.setItem(SEEN, '1'); } catch { /* private mode: always the first visit */ } S.first = fresh && linked;
wire();
S.src = ownSrc([]); drawText(); // the tool itself, empty: vehicle, input line and goods to tap are there before anything is computed
if (matchMedia('(hover: hover) and (pointer: fine)').matches && !narrow.matches) { S.hush = true; $('#say').focus({ preventScroll: true }); S.hush = false; } // ready to type, without the help text that a click brings
await Promise.race([new Promise((ok) => requestAnimationFrame(() => setTimeout(ok))), new Promise((ok) => setTimeout(ok, 120))]); // painted and ready to type before the 3D engine starts, which holds a slow device for a second or two
try { const s = new Stage($('#gl'), $('#view')); await new Promise((ok) => setTimeout(ok)); s.daylight(); stage = s; stage.onframe = tags; stage.insets = insets; } catch (e) { console.warn(e); S.note = () => t('noWebgl'); drawNote(); }
const kept = () => { try { return unpack(JSON.parse(localStorage.getItem(KEEP))); } catch { return null; } };
const first = linked ? await openLink(location.hash) : kept(); // whoever typed or tapped in the meantime comes first
if (S.run) plan(); else if (!restore(first)) { await plan(); if (linked) refuse(() => t('linkBad')); }
offline((use) => { const e = document.createElement('div'); e.id = 'update'; e.setAttribute('role', 'status'); e.innerHTML = `${t('upNew')} <button>${t('upGo')}</button>`; e.querySelector('button').onclick = use; document.body.append(e); });
if (Object.keys(T.en).some((k) => !(k in T.tr))) console.error('missing Turkish strings');
