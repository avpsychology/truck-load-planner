import { baselinePlan } from '../engine/baseline.js';
import { CsvError, csvToManifest, decode, render } from '../engine/csv.js';
import { RULES, stackLoads, supportContacts } from '../engine/evaluator.js';
import { kindOf, solverView, weighAt } from '../engine/gear.js';
import { decode as openLink, encode, pack, unpack } from '../input/link.js';
import { readLine, readText } from '../input/quick.js';
import { MAX_ROWS, ceilingFor, fromItems, missing, toPlan } from '../input/rows.js';
import { Superseded, fits, solve } from './engine-pool.js';
import { garagePanel } from './garage.js';
import { T, countText, getLang, num, pct, setLang, t, trim } from './i18n.js';
import { introPanel } from './intro.js';
import { QUICK, chips, listPanel, reason } from './list.js';
import { floorOf, highest, metres, roadPanel } from './road.js';
import { Stage } from './scene.js';
import { buildSheet } from './sheet.js';
import { VEHICLES, effortFor, ownVehicle } from './vehicles.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)], esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const MAX_BOXES = 6000, MAX_LANES = 12, SAMPLE = '03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv', calm = matchMedia('(prefers-reduced-motion: reduce)').matches, narrow = matchMedia('(max-width: 900px)');
// Colour is data. Stops get hues that stay clear of the axle states; weight is a grey tone; crush load is one ramp from paper to dark red.
const STOP = ['#3F6F99', '#D3BE93', '#7C5B7E', '#6FA3A0', '#A9B4BF', '#8C6F5A', '#2F4858', '#B79BB5'], GREY = ['#F4F4F1', '#A9ADAE', '#45494C'], ONE = '#E4E3DC', HEAT = ['#F4F4F1', '#E9C7A6', '#CF6F42', '#7E1D14'];
const ICON = { play: '<svg viewBox="0 0 16 16"><path d="M4 2.5v11l9-5.5z"/></svg>', pause: '<svg viewBox="0 0 16 16"><path d="M4 3h3v10H4zM9 3h3v10H9z"/></svg>' }, KEEP = 'mm.load', SEEN = 'mm.intro';

// src: one load as given. { key, rows, names, csv, label(), own, mine }: `own` was typed or edited here, `mine` also covers an opened file. Never changed in place.
// out / skus: rows of the current load that the current vehicle cannot take, and the code each row prints on its boxes. manifest / res: the plan on screen.
const S = { presets: [], src: null, vehicle: 'std', own: null, out: new Map(), skus: [], shown: null, manifest: null, res: null, none: false, truck: 0, step: 0, playing: 0, mode: 'load', note: null, tell: null, log: null, busy: null, hover: -1, open: false, run: 0, cmp: 0, past: [], tag: null, first: false, road: { floor: null, over: 0, open: false, at: 0 } }, solved = new Map(), mine = new Map();
let stage = null, list = null, garage = null, intro = null, road = null, back = null, timer = 0, serial = 0;
const vehicleOf = (id) => (id === 'own' ? ownVehicle(S.own) : VEHICLES[id]), rowName = (r, src = S.src) => (!r.renamed && src.names[r.sku]?.[getLang()]) || r.name;
const nameOf = (sku) => { const { src, skus } = S.shown, r = src.rows[skus.indexOf(sku)]; return (r && rowName(r, src)) || sku; };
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
function loadColour() { if (byStop()) return (p) => stopColour(p.stop); if (oneKg()) return () => ONE; const top = maxKg(), memo = new Map(); return (p) => memo.get(p.weight_kg) || memo.set(p.weight_kg, mix(GREY, p.weight_kg / top)).get(p.weight_kg); }
/** Share of each box's stacking limit in use after the first n steps, from the evaluator's own load-transfer functions. */
function crushAt(n) {
  const B = boxes();
  if (S.geo?.of !== B) { const g = B.map((p) => ({ kg: p.weight_kg, x: p.x, y: p.y, z: p.z, dx: p.dx, dy: p.dy, dz: p.dz, x1: p.x + p.dx, y1: p.y + p.dy, z1: p.z + p.dz })); S.geo = { of: B, g, contacts: supportContacts(g) }; }
  const loads = stackLoads({ boxes: S.geo.g.slice(0, n), contacts: S.geo.contacts.slice(0, n) }); return B.map((p, i) => { const cap = S.res.analysis.boxes[p.instance_id].cap; return cap > 0 ? (loads[i] || 0) / cap : 0; });
}

// ---------------------------------------------------------------- drawing the interface
const status = (v, hi, lo = -Infinity) => (v > hi + 1e-6 || v < lo - 1e-6 ? 'bad' : v > hi * .95 ? 'warn' : 'ok');
const states = (a) => Object.fromEntries(a.axles.map((x) => [x.k, status(x.kg, x.max, x.min)]));
function drawAxles() {
  if (eye()) return; const a = weighAt(boxes(), S.step, S.manifest.vehicle), st = states(a);
  for (const { k, kg, min, max } of a.axles) {
    const e = $('#ax-' + k); e.innerHTML = `${axleName(k)}<b>${num(kg)}<small> / ${num(max)} kg</small></b><i></i>`;
    e.style.setProperty('--c', `var(--${st[k]})`); e.style.setProperty('--w', Math.max(0, Math.min(100, kg / max * 100)) + '%'); if (min) e.style.setProperty('--lo', min / max * 100 + '%');
  }
  const cg = $('#ax-cg'); if (cg) { stage?.gravity(a.cg ? a.cg.x : null); cg.innerHTML = a.cg ? `${t('cg')}<b>${num(a.cg.x)}<small> ${t('cgFrom')}</small></b>${t('noAxle')} ${t('noAxleV')}` : ''; }
  stage?.lamps(st); return Object.values(st).includes('bad');
}
function drawStep(slide = 0) {
  if (eye()) return; if (onRoad()) { stage?.show(S.step, { hover: S.hover }); drawAxles(); drawHigh(); if (S.open) drawDrawer(); return; }
  const B = boxes(), n = S.step, r = $('#step'), p = B[n - 1]; r.max = B.length; r.value = n; r.setAttribute('aria-valuetext', `${n} / ${B.length}`); $('#count').textContent = `${n} / ${B.length}`; $('#player').toggleAttribute('data-mid', n < B.length);
  $('#now').innerHTML = p ? `<b>${esc(nameOf(p.sku))}</b> ${trim(p.weight_kg)} kg, ${where(p)}, ${t('stop').toLowerCase()} ${p.stop}` : '';
  if (S.mode === 'crush' && stage) { const c = crushAt(n); stage.paint((_, i) => mix(HEAT, c[i])); }
  stage?.show(n, { slideMs: slide, hover: S.hover }); if (drawAxles() && n < B.length) $('#now').innerHTML += `<span>${t('midNote')}</span>`; if (S.open) drawDrawer();
}
const where = (p) => { const on = S.res.analysis.boxes[p.instance_id].on; return on.length ? t('on', { s: on.slice(0, 4).join(', ') + (on.length > 4 ? '…' : '') }) : t('floor'); };
/** With equal truck counts, the one line says what the optimiser did gain: balance first, then the busiest axle. */
function gain() {
  const { plan, eye: base } = S.res, v = S.manifest.vehicle; if (base.trucks.length !== plan.trucks.length || base.unplaced.length) return '';
  const worst = (p, f) => Math.max(...p.trucks.map((x) => f(weighAt(x.placements, x.placements.length, v)))), lat = (a) => a.lateral, axle = (a) => Math.max(0, ...a.axles.map((x) => x.kg / x.max));
  if (worst(base, lat) - worst(plan, lat) >= .5) return t('gainLat', { a: num(worst(base, lat), 1), b: num(worst(plan, lat), 1) });
  return worst(base, axle) - worst(plan, axle) >= .01 ? t('gainAxle', { a: pct(worst(base, axle)), b: pct(worst(plan, axle)) }) : '';
}
/** Smallest offered vehicle that every complete row can enter; road vehicles are offered for road vehicles, containers for containers, as long as one fits. */
const roomier = () => Object.keys(VEHICLES).filter((id) => ![...toPlan(S.src.rows, VEHICLES[id], '').out.values()].some((w) => w.code !== 'missing')).sort((a, b) => { const box = (id) => /^(ft|dc|hc)/.test(id), f = (id) => (box(id) === box(S.vehicle) ? 0 : 1e12) + VEHICLES[id].length_cm * VEHICLES[id].width_cm * VEHICLES[id].height_cm; return f(a) - f(b); })[0];
// ---------------------------------------------------------------- on the road
const floorNow = () => S.road.floor ?? floorOf(S.vehicle, vehicleOf(S.vehicle));
/** Departure and every stop of this truck: what is left on board, and the state of the busiest axle with it. */
function legs() {
  const B = onward(), v = S.manifest.vehicle, on = [...new Set(B.map((p) => p.stop))].sort((a, b) => a - b), leg = (s) => { const n = s ? B.filter((p) => p.stop > s).length : B.length, a = weighAt(B, n, v), st = Object.values(states(a)); return { s, n, name: s ? placeOf(s) : '', kg: a.payload, state: !st.length || !n ? 'none' : st.includes('bad') ? 'bad' : st.includes('warn') ? 'warn' : 'ok' }; };
  return [leg(0), ...(on.length > 1 ? on.map(leg) : [])];
}
const highNow = () => highest({ floor: floorNow(), v: S.manifest.vehicle, cab: stage?.cab || [], boxes: onward().slice(0, S.step), open: S.road.open, over: S.road.over });
function drawHigh() { if (!onRoad() || !S.res) return; const h = highNow(); drawHead(); stage?.road({ ...h, open: S.road.open, over: S.road.over }); const e = $('#tHigh'); if (e) e.textContent = metres(h.top); }
function leg(i) { const L = legs(); S.road.at = Math.max(0, Math.min(L.length - 1, i)); S.step = L[S.road.at].n; }
function drawRoad() { const on = onRoad() && !!S.res; $('#road').hidden = !on; document.body.toggleAttribute('data-road', on); if (on) road.draw(); }
function rename(s, name) { // a preset or a file stays as it is: the first name makes a copy, as with every other edit
  if (!S.src.own) { S.past.push(S.src); S.src = ownSrc(S.src.rows, { base: S.src.label, names: S.src.names, csv: S.src.csv, places: S.src.places }); if (S.shown) S.shown = { ...S.shown, src: S.src }; drawPickers(); }
  S.src.places = { ...S.src.places, [s]: name.replace(/[\u0000-\u001f]/g, ' ').slice(0, 40).trim() }; mine.set(S.src.key, S.src); keep(); drawLegend();
}
function drawHint() { // one line, only when cargo is left out: why, and the way to take it along
  const e = $('#hint'), w = [...S.out.values()], bad = w.find((x) => x.code !== 'missing'), id = bad && roomier(); e.hidden = !w.length || !!S.busy || eye(); if (e.hidden) return;
  e.textContent = bad ? reason(bad) + (id ? '. ' + t('swap', { v: t(id) }) : '') : reason(w[0]); e.onclick = () => (id ? pickVehicle(id) : side('list'));
}
/** Who arrives by a link came for that plan and gets no opening, only one line that says what this is. Gone with the first click, key, paste or drop. */
function drawGuide() { if (S.first) $('#what').hidden = false; }
function retire() {
  if (!S.first) return; S.first = false; const e = $('#what'); e.dataset.off = ''; setTimeout(() => { e.hidden = true; }, calm ? 0 : 300);
}
function drawHead() {
  const h = $('#result'), v = $('#verdict'); drawHint(); drawGuide();
  if (S.busy || !S.res) { h.textContent = S.busy ? (typeof S.busy === 'function' ? S.busy() : t(S.busy)) : S.many ? t('noneMany') : S.none ? t([...S.out.values()].every((w) => w.code === 'missing') ? 'noneMiss' : 'noneFit') : t('build'); v.hidden = true; $('#trucks').hidden = true; return; }
  const { score, analysis, plan, eye: base } = S.res, bad = !score.valid, lost = S.src.csv?.errors.length || 0, away = [...S.out.values()], short = away.filter((w) => w.code === 'missing').length, kg = plan.trucks.reduce((a, x) => a + x.placements.reduce((b, p) => b + p.weight_kg, 0), 0), more = S.tell ? S.tell() : gain();
  if (onRoad()) { const x = highNow(); h.innerHTML = `${t('rHigh', { a: `<b>${metres(x.top)}</b>` })}<small>${t('rTotal', { w: t('rW_' + x.what) })}</small>`; } else { h.innerHTML = t('result', { a: trucksText(base.trucks.length) + (base.unplaced.length ? ' + ' + t('left', { n: num(base.unplaced.length) }) : ''), b: trucksText(plan.trucks.length) }) + (more ? `<small>${more}</small>` : ''); }
  const gaps = [lost && t('part', { n: num(lost) }), away.length - short && t('outFit', { n: num(away.length - short) }), short && t('outMiss', { n: num(short) })].filter(Boolean).join(' ');
  v.hidden = false; v.className = bad ? 'bad' : gaps ? 'part' : ''; v.setAttribute('aria-expanded', S.open);
  v.innerHTML = `${t('facts', { b: num(analysis.margins.placed), kg: num(kg) + ' kg' })} ${gaps ? `<em>${gaps}</em> ` : ''}<u>${bad ? `${t('bad')} ${plan.unplaced.length ? t('unplaced', { n: num(plan.unplaced.length) }) : t('badSub', { n: num(score.violation_count) })}` : t(score.axles_checked ? 'ok' : 'okNoAxle')}</u>`;
  const N = plan.trucks; $('#trucks').hidden = N.length < 2 || eye(); $('#trucks').innerHTML = N.map((x, i) => `<button data-i="${i}" aria-pressed="${i === S.truck}" aria-label="${t('truck')} ${x.truck_index}">${x.truck_index}</button>`).join('');
}
function drawLegend() {
  if (!S.res) { $('#legend').innerHTML = ''; return; } const M = S.manifest, B = boxes(), all = M.stops, e = $('#legend'), [l, c, y, r] = $$('#modes button'); r.textContent = t('mRoad'); l.textContent = t(byStop() ? 'mStop' : 'mWeight'); c.textContent = t('mCrush'); y.textContent = t('mEye');
  $$('#modes button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.m === S.mode));
  const cut = Math.max(S.res.plan.trucks.length, S.res.eye.trucks.length) > MAX_LANES, scale = (a, ramp, b) => `<span>${a}<i class="ramp" style="background:${css(ramp)}"></i>${b}</span>`;
  e.innerHTML = eye() ? `<span>${t('eyeNote')}${cut ? ' ' + t('eyeCap', { a: Math.min(MAX_LANES, S.res.plan.trucks.length) + Math.min(MAX_LANES, S.res.eye.trucks.length), b: S.res.plan.trucks.length + S.res.eye.trucks.length }) : ''}</span>`
    : S.mode === 'crush' ? scale('0', HEAT, t('crushKey', { a: pct(1) }))
      : byStop() ? all.filter((s) => B.some((p) => p.stop === s)).map((s) => `<span><i style="background:${stopColour(s)}"></i>${t(s === all[0] ? 'stopFirst' : s === all.at(-1) ? 'stopLast' : 'stopN', { s: stopText(s) })}</span>`).join('') : oneKg() ? `<span><i style="background:${ONE};box-shadow:inset 0 0 0 1px var(--mid)"></i>${t('all1', { a: trim(maxKg()) })}</span>` : scale('0', GREY, `${num(maxKg())} kg`);
}
function drawDrawer() {
  const e = $('#drawer'); e.hidden = !S.open; document.body.toggleAttribute('data-open', S.open); $('#verdict').setAttribute('aria-expanded', S.open); if (!S.open) return;
  const kv = (rows) => `<dl class="kv">${rows.map(([k, v, bad]) => `<dt>${k}</dt><dd class="${bad ? 'bad' : ''}">${v}</dd>`).join('')}</dl>`; let html = '';
  if (S.res && !S.busy) {
    const { score, analysis: { margins: m }, lowerBound, ms } = S.res, v = S.manifest.vehicle, B = boxes(), a = weighAt(B, S.step, v), steer = a.axles.find((x) => x.min), kind = kindOf(v), on = B.slice(0, S.step), done = S.step === boxes().length, s = a.lateral_signed, groups = m.groups.some((g) => g.length), lim = v.max_lateral_cg_offset_cm;
    const text = [t('m1', { a: num(m.placed), b: num(m.wanted) }), m.stacked ? t('m2', { a: pct(m.minSupport) }) : t('m2f'), m.maxCrush ? t('m3', { a: pct(m.maxCrush) }) : t('m3f'), score.axles_checked ? t('m4', { k: t(m.tightest.k + '_'), a: pct(m.tightest.r) }) : t('m4n'), m.stops.length > 1 ? t('m5', { a: m.stops.length }) : t('m5f'), t(groups ? 'm6' : 'm6f')];
    html += `<h2>${t('rules')}</h2>` + kv(RULES.map((r, i) => { const c = score.violations.filter((x) => x.rule === r).length; return [t('r' + (i + 1)), c ? t('fail', { n: num(c) }) : text[i], c]; })) + `<p>${t('rowsNote')}</p>`;
    html += `<h2>${t('thisTruck')}, ${done ? t('atEnd') : onRoad() ? t('rAfter', { s: stopText(legs()[S.road.at].s) }) : t('atStep', { n: S.step, m: boxes().length })}</h2>` + kv([[t('payload'), `${num(a.payload)} / ${num(v.payload_max_kg)} kg`, a.payload > v.payload_max_kg + 1e-6], [t('lateral'), `${num(a.lateral, 1)} cm${a.lateral < .05 ? '' : ' ' + t(s > 0 ? 'dirR' : 'dirL')} (${t('max')} ${trim(lim)})`, a.lateral > lim + 1e-6], ...(steer ? [[t('steerMin'), `${num(steer.min)}–${num(steer.max)} kg`]] : [[t('noAxle'), t('noAxleV')], ...(a.cg ? [[t('cgRow'), `${num(a.cg.x)} cm`]] : [])]),
      [t('free'), `${num((v.length_cm - Math.max(0, ...on.map((p) => p.x + p.dx))) / 100, 2)} m`], [t('ldm'), `${num(on.reduce((x, p) => x + (p.z < .01 ? p.dx * p.dy : 0), 0) / 24000, 2)} m`]]) + `<p>${done ? (kind === 'unknown' ? t('ownNote') : t('weigh')) : t('midNote')}</p>`;
    html += `<h2>${t('solution')}</h2>` + kv([[t(S.vehicle), `${trim(v.length_cm)} × ${trim(v.width_cm)} × ${trim(v.height_cm)} cm`], [t('fill'), pct(score.volume_utilization_pct / 100, 1)], [t('bound'), trucksText(lowerBound)], [t('solved'), `${num(ms / 1000, 2)} ${t('sec')}`]]) + `<p>${t('eyeNote')}</p>` + (kind === 'rigid2' ? `<p>${t('typical')}${v.door_cm ? ' ' + t('arches') : ''}</p>` : '');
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
  if (name) { pop(false); park(false); } drawDrawer(); if (name === 'list') list.draw(); else if (was) mark(-1);
}
const drawer = (on) => side(on ? 'drawer' : null);
const pop = (on) => { $('#pop').hidden = !on; $('#csv').setAttribute('aria-expanded', on); if (on) park(false); };
function park(on) {
  const g = $('#garage'), b = $('#fleet'); if (on) { pop(false); g.style.left = Math.max(12, Math.min(innerWidth - 612, b.getBoundingClientRect().left - 16)) + 'px'; g.style.top = $('#bar').getBoundingClientRect().bottom - 1 + 'px'; } else S.cmp++;
  g.hidden = !on; b.setAttribute('aria-expanded', on); if (on) { garage.draw(); compare(); }
}
const mark = (i) => { const c = i < 0 ? null : S.skus[i]; if (!stage || stage.marked === c) return; stage.marked = c; if (stage.mesh) stage.show(stage.multi ? stage.boxes.length : S.step, { hover: S.hover }); };
function drawStage() { // boxes, lanes and colours for the current truck and mode
  const B = boxes(), marks = [], tags = (kindOf(S.manifest.vehicle) === 'unknown' ? ['cg'] : weighAt([], 0, S.manifest.vehicle).axles.map((x) => x.k)).map((k) => `<span id="ax-${k}" class="ax"></span>`).join('') + `<span id="tFront" class="wall">${t('frontWall')}</span><span id="tRear" class="wall">${t('rearDoor')}</span>${onRoad() ? '<span id="tHigh" class="lane"></span>' : ''}`;
  B.forEach((p, i) => { if (i && p.stop !== B[i - 1].stop) marks.push(`<i style="left:${i / B.length * 100}%"></i>`); }); $('#ticks').innerHTML = marks.length < 12 ? marks.join('') : ''; $('#player').toggleAttribute('data-off', eye() || !B.length); if (!onRoad()) stage?.road(null); if (eye()) $('#player').removeAttribute('data-mid');
  if (!eye()) { $('#tags').innerHTML = tags; stage?.load([{ boxes: B }], loadColour()); return; }
  $('#tags').innerHTML = `<span id="lEye" class="lane">${t('eye')}</span><span id="lOpt" class="lane">${t('opt')}</span>`; if (!stage) return;
  // two columns, by eye on the left; on a tall screen one column with the optimised trucks in front
  const v = S.manifest.vehicle, r = stage.rigBox, len = r.max.x - r.min.x + 3, pitch = v.width_cm / 100 + 2.6, tall = stage.tall, E = S.res.eye.trucks.slice(0, MAX_LANES), O = S.res.plan.trucks.slice(0, MAX_LANES);
  const lane = (x, z) => (k, i) => ({ boxes: k.placements, x, z: z - i * pitch, lamps: states(weighAt(k.placements, k.placements.length, v)) });
  const lanes = tall ? [...O.map(lane(0, 0)), ...E.map(lane(0, -O.length * pitch - 2))] : [...E.map(lane(0, 0)), ...O.map(lane(len, 0))], h = v.height_cm / 100 + .4, V = window.THREE.Vector3, mid = (l) => new V(l.x + v.length_cm / 200, h, l.z - v.width_cm / 200);
  S.lanes = { eye: mid(lanes[tall ? lanes.length - 1 : E.length - 1]), opt: mid(lanes[tall ? O.length - 1 : lanes.length - 1]) }; stage.load(lanes, loadColour()); stage.show(stage.boxes.length);
}
function drawNote() { const e = $('#note'); e.hidden = !S.note; if (S.note) e.textContent = S.note(); }
function drawPlay() { $('#play').innerHTML = S.playing ? ICON.pause : ICON.play; $('#play').ariaLabel = t(S.playing ? 'pause' : 'play'); }
function drawPickers() {
  const e = $('#load'), k = S.src?.key, own = [...mine.values()].slice(-5); e.ariaLabel = t('load'); if ((S.src?.mine || S.src?.trial) && !own.includes(S.src)) own.push(S.src);
  e.innerHTML = [...own.map((x) => [x.key, x.label()]), ...['heavy', 'lifo', 'mixed'].map((id) => [id, t(id)]), ['sample', t('sampleName')]].map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join(''); if (k) e.value = k;
  const f = $('#fleet'), v = vehicleOf(S.vehicle), size = `${trim(v.length_cm)} × ${trim(v.width_cm)} × ${trim(v.height_cm)}`; f.textContent = S.vehicle === 'own' ? `${t('own_')} ${narrow.matches ? trim(v.length_cm) + ' cm' : size}` : t(S.vehicle + (narrow.matches ? '_' : '')); f.ariaLabel = `${t('vehicles')}: ${f.textContent}`; f.title = t('inside', { l: trim(v.length_cm), w: trim(v.width_cm), h: trim(v.height_cm) });
  $('#sheet').textContent = t(narrow.matches ? 'sheet_' : 'sheet'); $('#sheet').ariaLabel = t('sheet'); $('#share').textContent = t('link'); $('#share').ariaLabel = t('share'); $('#help').textContent = matchMedia('(max-width: 1180px)').matches ? '?' : t('help'); $('#help').ariaLabel = $('#help').title = t('help');
  $('#say').placeholder = t(narrow.matches ? 'say_' : 'say'); $('#say').ariaLabel = t('sayLabel');
  const w = $('#views'), at = w.value || 'iso'; w.ariaLabel = t('views'); w.innerHTML = ['iso', 'side', 'top', 'rear'].map((x) => `<option value="${x}">${t(x)}</option>`).join(''); w.value = at;
}
function drawText() {
  document.documentElement.lang = getLang(); document.title = t('title'); $$('[data-t]').forEach((e) => { e.textContent = t(e.dataset.t); });
  $('#lang').textContent = t('other'); $('#lang').ariaLabel = t('otherName'); $('#lang').lang = t('otherLang'); intro.draw(); $('#modes').ariaLabel = t('modes'); drawRoad(); $('#trucks').ariaLabel = t('trucks');
  $('#prev').ariaLabel = t('prev'); $('#next').ariaLabel = t('next'); $('#step').ariaLabel = t('step'); $('#modes').hidden = !S.res; $('#list').ariaLabel = t('list'); $('#garage').ariaLabel = t('vehicles'); drawPickers(); drawPlay(); drawNote(); drawHead(); drawLegend(); drawDrawer(); list.draw(); garage.draw(); drawRead();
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
const keyOf = (m) => JSON.stringify([m.vehicle, m.items]);
/** The load in one vehicle: from memory if it was solved before, else computed now. */
async function solveIn(src, id, onStage) {
  const p = toPlan(src.rows, vehicleOf(id), src.id || src.label()); if (!p.manifest) return { ...p, res: null };
  const key = keyOf(p.manifest); let res = solved.get(key);
  if (!res) { res = await solve(p.manifest, onStage, effortFor(id)); res.eye = baselinePlan(solverView(p.manifest)); solved.set(key, res); if (solved.size > 80) solved.delete(solved.keys().next().value); }
  return { ...p, res };
}
/** Solves the current load in the current vehicle; every picker, cell and typed line lands here. `live`: an edit, so the camera and the eye stay where they are. */
async function plan({ live = false } = {}) {
  const me = ++S.run, src = S.src, v = vehicleOf(S.vehicle), p = toPlan(src.rows, v, ''), n = p.manifest ? p.manifest.items.reduce((a, i) => a + i.quantity, 0) : 0; clearTimeout(timer); stop(); S.cmp++;
  Object.assign(S, { out: p.out, skus: p.skus }); list.refresh();
  if (stage && !S.res && !S.none) { stage.vehicle(v, floorNow()); stage.look('iso', true); } // an empty trailer is on screen from the first frame
  const many = n > MAX_BOXES; S.note = many ? () => t('tooMany', { n: num(n), m: num(MAX_BOXES) }) : null; S.busy = null; drawPickers(); drawNote(); $('#sheet').disabled = $('#share').disabled = true; if (n && !many) { S.busy = 'build'; drawHead(); }
  try {
    const r = many ? { manifest: null, res: null, skus: p.skus } : await solveIn(src, S.vehicle, (s) => { if (me === S.run) { S.busy = s; drawHead(); } }); if (me !== S.run) return;
    const moved = JSON.stringify(S.manifest?.vehicle) !== JSON.stringify(v), at = live ? S.truck : 0;
    Object.assign(S, { manifest: r.manifest || { vehicle: v, items: [], stops: [1], scenario_id: '' }, res: r.res, none: !r.res, many, truck: Math.min(at, (r.res?.plan.trucks.length || 1) - 1), busy: null, hover: -1, step: 0, shown: { src, skus: r.skus } }); if (S.none && (eye() || onRoad())) S.mode = 'load'; if (onRoad()) leg(live ? S.road.at : 0);
    $('#tip').hidden = true; $('#modes').hidden = !S.res; if (stage && (moved || !stage.v)) stage.vehicle(v, floorNow());
    drawHead(); drawLegend(); drawRoad(); drawStage(); drawDrawer(); list.refresh(); garage.refresh(); garage.press(); if (!live || moved) stage?.look(stage.view); $('#sheet').disabled = !boxes().length; $('#share').disabled = !src.rows.length;
    if (onRoad()) drawStep(); else if (intro.on()) { drawStep(); intro.refresh(); } else if (!eye()) { if (live || calm || document.hidden || !stage || S.none) { S.step = boxes().length; drawStep(); } else { drawStep(); play(1100); } }
    if (!$('#garage').hidden) compare();
  } catch (e) { if (e instanceof Superseded || me !== S.run) return; console.error(e); S.busy = null; S.note = () => t('failed', { e: e.message }); drawHead(); drawNote(); }
}
/** Fills the last column of the vehicle register, one vehicle after the other. Stops as soon as anything else is asked. */
async function compare() {
  const me = ++S.cmp, src = S.src; try { for (const id of Object.keys(VEHICLES)) { if (S.busy || me !== S.cmp) return; await solveIn(src, id); if (me !== S.cmp) return; garage.refresh(); } } catch (e) { if (!(e instanceof Superseded)) throw e; }
}
function need(id) {
  const v = vehicleOf(id); if (!v || !S.src) return null; const p = toPlan(S.src.rows, v, ''); if (!p.manifest) return { n: 0 }; const r = solved.get(keyOf(p.manifest)); if (!r) return null;
  const n = r.plan.trucks.length, s = p.manifest.items.reduce(([a, b], i) => [a + i.quantity * i.length_cm * i.width_cm * i.height_cm, b + i.quantity * i.weight_kg], [0, 0]); return { n, skipped: p.out.size + (r.plan.unplaced.length ? 1 : 0), share: t('full', { p: pct(Math.max(s[0] / (v.length_cm * v.width_cm * v.height_cm), s[1] / v.payload_max_kg) / n) }) };
}
function pickVehicle(id) { if (id === S.vehicle || !vehicleOf(id)) return; S.vehicle = id; S.road.floor = null; S.tell = null; keep(); garage.press(); plan(); }

function use(src, { tell = null, open = null } = {}) {
  Object.assign(S, { src, log: src.csv || null, tell }); if (src.mine) mine.set(src.key, src); if (src.own) keep(); pop(false); list.draw(); if (open) side(open); return plan();
}
function refuse(text, log = null) { S.note = text; pop(false); drawPickers(); drawNote(); if (log) { S.log = log; drawer(true); } return null; }
const preset = (id) => { const p = S.presets.find((x) => x.id === id); return use({ key: id, id: p.manifest.scenario_id, label: () => t(id), rows: fromItems(p.manifest.items), names: p.names }); };
const named = (s) => { s.label = () => s.title || (s.base ? t('edited', { n: s.base() }) : t('mine')); return s; }, ownSrc = (rows, more = {}) => named({ key: 'own' + ++serial, own: true, mine: true, title: '', names: {}, base: null, rows, ...more });
/** The current load with other rows: the same list when it is the visitor's own, a copy when it is a preset or a file. */
const withRows = (s, rows) => (s.own ? named({ ...s, rows }) : ownSrc(rows, { base: s.label, names: s.names, csv: s.csv, places: s.places }));
/** Rows arriving from outside join a list that was typed here, and start a new one otherwise. */
function add(rows) { if (S.src?.own) edit([...S.src.rows, ...rows].slice(0, MAX_ROWS), null, true); else { if (S.src) S.past.push(S.src); use(ownSrc(rows.slice(0, MAX_ROWS))); } }
/** Every change of the list. A preset or a file is never altered: its first edit makes a copy. Keystrokes in one cell are one step back. */
function edit(rows, tag = null, whole = false) {
  const old = S.src; if (tag === null || tag !== S.tag || !old.own) S.past.push(old); if (S.past.length > 60) S.past.shift(); S.tag = tag; S.tell = null;
  if (!rows.length) { mine.delete(old.key); store(null); return preset('heavy'); }
  S.src = withRows(old, rows); mine.set(S.src.key, S.src); const { out, skus } = toPlan(rows, vehicleOf(S.vehicle), ''); Object.assign(S, { out, skus }); keep(); if (whole) list.draw(); else list.refresh(); clearTimeout(timer); timer = setTimeout(() => plan({ live: true }), whole ? 0 : 160);
}
function undo() { const p = S.past.pop(); if (!p) return; S.tag = null; S.tell = null; S.src = p; S.log = p.csv || null; if (p.mine) mine.set(p.key, p); if (p.own) keep(); list.draw(); plan({ live: true }); }
/** Largest quantity of one row that needs no more vehicles than now. Each trial is a real packing, so the result is a found maximum, not a formula. */
async function fill(i, trucks = S.res?.plan.trucks.length || 1, sample = false) {
  const src = S.src, v = vehicleOf(S.vehicle), others = src.rows.reduce((a, r, j) => a + (j !== i && !missing(r).length ? r.qty : 0), 0), top = Math.min(ceilingFor(src.rows, i, v, trucks), MAX_BOXES - others), me = ++S.run, at = (q) => toPlan(src.rows.map((r, j) => (j === i ? { ...r, qty: q } : r)), v, '').manifest;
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
let files = 0;
function openCsv(c, name, key = 'csv' + ++files) {
  try {
    if (c instanceof ArrayBuffer) c = csvToManifest(decode(c), name.replace(/\.[^.]+$/, ''), 4200, null); // size and payload are judged per vehicle, not here
    return c.manifest ? use({ key, label: () => (key === 'sample' ? t('sampleName') : name), id: name.replace(/\.[^.]+$/, ''), rows: fromItems(c.manifest.items).slice(0, MAX_ROWS), names: {}, csv: c, mine: key !== 'sample' }) : refuse(() => `${t('csvFail')}: ${render({ code: 'noRows' }, getLang())}`, c);
  } catch (e) { if (!(e instanceof CsvError)) throw e; return refuse(() => `${t('csvFail')}: ${render(e.msg, getLang())}`); }
}
const sample = async () => openCsv(await (await fetch(new URL('../../samples/' + SAMPLE, import.meta.url))).arrayBuffer(), SAMPLE, 'sample');
function downloadSheet() {
  const id = S.src.id || S.src.label(), html = buildSheet({ manifest: { ...S.manifest, scenario_id: id }, ...S.res, nameOf, rejected: (S.src.csv?.errors.length || 0) + S.out.size, places: S.src.places, floor: floorNow() }), a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([html], { type: 'text/html' })); a.download = `${getLang() === 'tr' ? 'yukleme-foyu' : 'loading-sheet'}_${id.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.html`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

// ---------------------------------------------------------------- typed line, link, memory
function drawRead(done) { // what the line means so far, before it counts
  const e = $('#read'), s = $('#say').value.trim(), on = document.activeElement === $('#say'), show = (x) => { e.hidden = !x; document.body.toggleAttribute('data-read', x); }; if (done) { e.innerHTML = done; return show(true); } if (!on || (!s && (S.src?.own || S.src?.trial))) return show(false); show(true);
  if (!s) { e.innerHTML = `<div class="chips">${chips()}</div>${t('readHelp')}`; return; } const r = readLine(s); if (!r || r.missing.length === 4) { e.textContent = t('readNo'); return; }
  const { row: q, missing: m, notes: N } = r, lack = (k) => `<em>${t('readAsk', { k: t('f_' + k) })}</em>`, has = (c) => N.find((n) => n.code === c), out = [`<b>${r.fill ? 'max' : num(q.qty)} × ${esc(q.name || t('boxWord'))}</b>`, `${['l', 'w', 'h'].map((k) => (q[k] === null ? lack(k) : `<b>${trim(q[k])}</b>`)).join(' × ')} cm`, m.includes('kg') ? lack('kg') : `<b>${trim(q.kg)} kg</b> ${t('each')}`];
  if (q.fragile) out.push(t('swFragile')); else if (has('selfStack') || q.top === 'self') out.push(t('nSelf')); else out.push(q.top ? t('kgTop', { a: num(q.top) }) : t('nNone')); if (!q.turn) out.push(t('noTurn')); if (q.stop > 1) out.push(t('stopN', { s: q.stop })); if (q.group) out.push(esc(q.group));
  const k = has('known'), c = has('columns'), u = has('unit'), T2 = has('total'); if (k) out.push(`<em>${t(k.p.key === 'euro' ? 'nKnown' : 'nIso', { l: k.p.l, w: k.p.w })}</em>`); if (c) out.push(`<em>${t('nColumns', { o: t('o' + c.p.order) })}</em>`); if (u) out.push(`<em>${t('nUnit', { u: u.p.unit })}</em>`); if (T2) out.push(t('nTotal', { t: num(T2.p.t) })); if (has('tiny')) out.push(`<em>${t('nTiny')}</em>`);
  e.innerHTML = out.map((x) => `<span>${x}</span>`).join('') + `<button class="k txt">${t('readAdd')}</button>`;
}
/** The example writes itself into the line: that shows where a load goes and how it is read. Any key or click of the visitor's own ends it. */
async function trial(line) {
  const s = $('#say'), wait = (ms) => new Promise((ok) => setTimeout(ok, ms)), left = (v) => s.value !== v || document.activeElement !== s;
  if (!calm && !narrow.matches) { s.focus(); for (let i = 1; i <= line.length; i++) { s.value = line.slice(0, i); await wait(16); if (left(line.slice(0, i))) return; } drawRead(); await wait(450); if (left(line)) return; }
  s.value = line; commit(true);
}
/** `sample`: the example of the first visit. It is not the visitor's list, so it is not kept and their first own line starts a new one. */
function commit(sample = false) {
  const s = $('#say'), r = readLine(s.value.trim()); if (!r || r.missing.length === 4) return drawRead(); s.value = ''; const was = S.src?.own ? S.res?.plan.trucks.length || 1 : 1;
  if (sample) { const key = t('tryMax'); S.past.push(S.src); use({ key, trial: true, label: () => key, rows: [r.row], names: {} }); } else add([r.row]); const i = S.src.rows.length - 1; if (r.missing.length) { side('list'); list.focus(i, r.missing[0]); } else { if (narrow.matches) s.blur(); else { side('list'); s.focus(); list.reveal(i); } if (r.fill) fill(i, was, sample); } drawRead();
}
/** One tap puts a common item on the list; another tap on the same one adds more of it. Sizes and weights are typical and stand in the list to be corrected. */
function quick(k) {
  const q = QUICK[k], name = t('q_' + k), own = S.src?.own ? S.src.rows : [], i = own.findIndex((r) => r.name === name && r.l === q.l && r.w === q.w && r.h === q.h); side('list');
  if (i >= 0) edit(own.map((r, j) => (j === i ? { ...r, qty: Math.min(20000, r.qty + q.n) } : r)), null, true); else add([{ name, qty: q.n, l: q.l, w: q.w, h: q.h, kg: q.kg, stop: 1, turn: true, fragile: false, top: q.top || 0, group: null }]);
}
function paste(text) {
  const r = readText(text); if (r.csv) { const id = S.src?.own; if (id) add(fromItems(r.csv.manifest.items)); else openCsv(r.csv, t('mine')); S.tell = () => t('readDone', { n: num(r.csv.manifest.items.length) }); if (!narrow.matches) side('list'); return drawRead(); }
  if (!r.rows.length) return drawRead(r.why ? esc(render(r.why, getLang())) : t('readNo')); add(r.rows.map((x) => x.row)); if (!narrow.matches || r.rows.some((x) => x.missing.length)) side('list');
  S.tell = () => t('readDone', { n: num(r.rows.length) }) + (r.unread.length ? ` <em>${t('readBad', { x: esc(r.unread.slice(0, 3).join(' / ')) })}</em>` : ''); drawRead();
}
const store = (v) => { try { if (v) localStorage.setItem(KEEP, v); else localStorage.removeItem(KEEP); } catch { /* private mode: nothing is kept */ } };
const load = () => ({ title: S.src.own ? S.src.title || (S.src.base ? S.src.label() : '') : S.src.label(), rows: S.src.rows.map((r) => ({ ...r, name: rowName(r) })), vehicle: S.vehicle, own: S.own, places: S.src.places });
/** The own list survives a reload, in this browser only. An address that carried a load no longer matches once it is edited. */
function keep() { if (!S.src?.own) return; store(JSON.stringify(pack(load()))); if (location.hash) history.replaceState(null, '', location.pathname + location.search); }
function restore(q) { if (!q) return false; Object.assign(S, { vehicle: q.vehicle, own: q.own || S.own }); use(ownSrc(q.rows, { title: q.title, places: q.places })); return true; }
async function share(b, label = 'share') {
  const hash = '#' + await encode(load()); history.replaceState(null, '', hash); const url = location.href; let ok = true;
  try { await navigator.clipboard.writeText(url); } catch { const e = document.createElement('textarea'); e.value = url; document.body.append(e); e.select(); ok = document.execCommand('copy'); e.remove(); }
  if (ok) { b.textContent = t('shared'); b.addEventListener('blur', () => { b.textContent = t(label); }, { once: true }); setTimeout(() => { b.textContent = t(label); }, 2500); }
}

// ---------------------------------------------------------------- opening
/** The film always plays the first sample in the standard trailer. The visitor's own state waits in `back` and returns untouched. */
function film() {
  const p = S.presets.find((x) => x.id === 'heavy'); if (!p) return; if (S.mode !== 'load') selectMode('load');
  Object.assign(S, { src: { key: 'heavy', id: p.manifest.scenario_id, label: () => t('heavy'), rows: fromItems(p.manifest.items), names: p.names }, vehicle: 'std', log: null, tell: null }); if (stage) stage.view = 'iso'; $('#views').value = 'iso'; return plan();
}
const RESTING = ['#bar', '#stage', '#list', '#drawer', '#garage', '#pop'], rest = (on) => { document.body.toggleAttribute('data-intro', on); for (const s of RESTING) $(s).inert = on; };
function reopen() { side(null); pop(false); park(false); S.note = null; drawNote(); back = { src: S.src, vehicle: S.vehicle, log: S.log, tell: S.tell }; rest(true); intro.open(); if (!narrow.matches) $('#iSkip').focus(); film(); }
/** Leaves the opening for the tool: the same stage, the camera glides to its working place. `then`: what the visitor asked for on the way in. */
function enter(then) {
  if (!intro.on()) return then?.(); try { localStorage.setItem(SEEN, '1'); } catch { /* private mode: shown again next time */ }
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
  if (stage.mark) put('#tHigh', stage.mark, -6); for (const k in stage.axleAt) put('#ax-' + k, stage.axleAt[k], 8, !flat || stage.manual);
}
function insets() { // [px above, px below] the truck that belong to text
  if (intro.on()) return intro.insets($('#view'));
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
  $('#load').onchange = (e) => { const v = e.target.value; if (v === S.src.key) return; S.past.push(S.src); if (v === 'sample') sample(); else if (mine.has(v)) use(mine.get(v)); else preset(v); };
  $('#fleet').onclick = () => park($('#garage').hidden); $('#rows').onclick = () => side($('#list').hidden ? 'list' : null);
  const say = $('#say'); say.oninput = () => drawRead(); say.onfocus = () => { pop(false); park(false); if (!S.hush && (S.src || S.none)) drawRead(); }; say.onclick = () => drawRead(); say.onblur = () => drawRead(); say.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); commit(); } };
  $('#read').onpointerdown = (e) => { e.preventDefault(); if (e.target.closest('.k')) commit(); }; // the line keeps its focus
  addEventListener('paste', (e) => { const s = e.clipboardData?.getData('text') || '', field = /INPUT|TEXTAREA/.test(e.target.tagName); if (e.defaultPrevented || (field && ((e.target !== say && e.target.id !== 'iSay') || !/[\n\t]/.test(s.trim()))) || !s.trim()) return; e.preventDefault(); if (e.target === say) say.value = ''; enter(() => paste(s)); });
  addEventListener('hashchange', async () => { const q = await openLink(location.hash); if (q) enter(() => restore(q)); else if (location.hash.startsWith('#l=')) refuse(() => t('linkBad')); });
  $('#lang').onclick = () => { setLang(getLang() === 'tr' ? 'en' : 'tr'); drawText(); };
  $('#csv').onclick = () => { if (S.open) drawer(false); pop($('#pop').hidden); }; $('#pick').onclick = () => $('#file').click(); $('#file').onchange = async (e) => { const f = e.target.files[0]; e.target.value = ''; if (f) { const c = await f.arrayBuffer(); enter(() => openCsv(c, f.name)); } };
  $('#read').onclick = (e) => { const b = e.target.closest('[data-q]'); if (b) { quick(b.dataset.q); $('#say').blur(); } }; $('#sample').onclick = sample; $('#sheet').onclick = downloadSheet; $('#verdict').onclick = () => drawer(!S.open);
  $('#modes').onclick = (e) => e.target.dataset.m && selectMode(e.target.dataset.m); $('#views').onchange = (e) => { $('#tip').hidden = true; if (stage?.v) stage.look(e.target.value); };
  $('#play').onclick = () => (S.playing ? stop() : S.res && play()); $('#prev').onclick = () => S.res && go(S.step - 1); $('#next').onclick = () => S.res && go(S.step + 1); $('#step').oninput = (e) => S.res && go(Number(e.target.value));
  $('#help').onclick = reopen; $('#share').onclick = () => S.src && share($('#share'), 'link');
  for (const k of ['click', 'input', 'change', 'paste', 'drop']) addEventListener(k, retire, true); // before the control acts, so the view is framed without the guide
  addEventListener('keydown', (e) => { if (!e.ctrlKey && !e.metaKey && !e.altKey && !['Tab', 'Shift', 'Escape', 'CapsLock'].includes(e.key)) retire(); }, true);
  $('#trucks').onclick = (e) => e.target.dataset.i && selectTruck(Number(e.target.dataset.i)); narrow.onchange = drawPickers;
  addEventListener('keydown', (e) => {
    if (intro.on()) { if (e.key === 'Escape') enter(); return; }
    if (e.key === 'Escape') { if (!$('#pop').hidden) { pop(false); $('#csv').focus(); } else if (!$('#garage').hidden) { park(false); $('#fleet').focus(); } else if (e.target === say) say.blur(); else if (!$('#list').hidden) { side(null); $('#rows').focus(); } else if (S.open) { drawer(false); $('#verdict').focus(); } return; }
    if (!/INPUT|SELECT|TEXTAREA/.test(e.target.tagName) && !e.ctrlKey && !e.metaKey && !e.altKey && /^\d$/.test(e.key)) return say.focus(); // a digit anywhere starts a line
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key === 'z' && !/INPUT|TEXTAREA/.test(e.target.tagName) && S.past.length) { e.preventDefault(); return undo(); }
    // an empty line leaves the player its keys
    if (!S.res || e.ctrlKey || e.metaKey || e.altKey || (/INPUT|BUTTON|SELECT/.test(e.target.tagName) && !(e.target === say && !say.value))) return; if (e.key === ' ') { e.preventDefault(); S.playing ? stop() : play(); } else if (e.key === 'ArrowRight') go(S.step + 1); else if (e.key === 'ArrowLeft') go(S.step - 1);
  });
  addEventListener('pointerdown', (e) => { if (!e.target.closest('#pop,#csv')) pop(false); if (!e.target.closest('#garage,#fleet')) park(false); });
  let depth = 0; const has = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (has(e)) { depth++; $('#drop').hidden = false; } }); addEventListener('dragleave', (e) => { if (has(e) && --depth <= 0) { depth = 0; $('#drop').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault()); addEventListener('drop', async (e) => { e.preventDefault(); depth = 0; $('#drop').hidden = true; const f = e.dataTransfer.files[0]; if (f) { const c = await f.arrayBuffer(); enter(() => openCsv(c, f.name)); } });
  const v = $('#view'), off = () => { $('#tip').hidden = true; if (S.hover >= 0) { S.hover = -1; stage.show(stage.multi ? stage.boxes.length : S.step); } }; let down = null;
  v.addEventListener('pointermove', (e) => stage && e.target.id === 'gl' && hover(e)); v.addEventListener('pointerleave', (e) => e.pointerType !== 'touch' && off());
  v.addEventListener('pointerdown', (e) => { down = [e.clientX, e.clientY]; if (e.pointerType === 'touch' && S.hover >= 0) off(); }); v.addEventListener('pointerup', (e) => { if (stage && down && e.pointerType === 'touch' && e.target.id === 'gl' && Math.hypot(e.clientX - down[0], e.clientY - down[1]) < 8) hover(e, true); });
}

list = listPanel($('#list'), { src: () => S.src, out: () => S.out, title: () => S.src.label(), nameOf: (r) => rowName(r), colourOf: (r) => { if (!S.manifest || !window.THREE) return ''; const c = loadColour()({ stop: r.stop, weight_kg: r.kg }); return typeof c === 'string' ? c : c ? '#' + c.getHexString() : ''; },
  quick, edit, undo, canUndo: () => S.past.length > 0, fill, mark, paste, share, close: () => { side(null); $('#rows').focus(); }, next: () => $('#say').focus(), rename: (x) => { if (!S.src.own) { S.past.push(S.src); S.src = ownSrc(S.src.rows, { names: S.src.names, csv: S.src.csv, places: S.src.places }); if (S.shown) S.shown = { ...S.shown, src: S.src }; } S.src.title = x.slice(0, 80); mine.set(S.src.key, S.src); keep(); drawPickers(); } });
garage = garagePanel($('#garage'), { vehicle: () => S.vehicle, own: () => S.own, need, pick: (id) => { pickVehicle(id); park(false); $('#fleet').focus(); }, done: () => { park(false); $('#fleet').focus(); }, setOwn: (v) => { S.own = v; S.vehicle = 'own'; S.road.floor = null; S.tell = null; keep(); garage.press(); drawPickers(); clearTimeout(timer); timer = setTimeout(() => plan(), 250); } });

road = roadPanel($('#road'), { state: () => ({ ...S.road, floor: floorNow() }), stops: legs, rename, at: (i) => { leg(i); drawStep(); }, set: (p) => { Object.assign(S.road, p); if ('floor' in p && stage) { stage.vehicle(S.manifest.vehicle, floorNow()); drawStage(); } drawStep(); } });
intro = introPanel($('#intro'), { calm, narrow: () => narrow.matches, ready: () => !!S.res && !S.busy && S.shown?.src === S.src, lines: filmLines, paper: filmPaper, mode: (m) => S.mode !== m && selectMode(m), fill: (k) => { const n = Math.round(boxes().length * k); if (n !== S.step) { S.step = n; drawStep(); } },
  result: () => t('result', { a: trucksText(S.res.eye.trucks.length), b: trucksText(S.res.plan.trucks.length) }), max: () => enter(() => trial(t('tryMax'))), csv: () => $('#file').click(), skip: () => enter(), lang: () => $('#lang').onclick(),
  own: (line) => { const r = line && readLine(line); if (line && (!r || r.missing.length === 4)) return t('readNo'); enter(() => { $('#say').focus({ preventScroll: true }); if (line) { $('#say').value = line; commit(); } }); return ''; } });

if (document.documentElement.lang === 'tr' || /^tr\b/i.test(navigator.language)) setLang('tr'); // /tr/ is the Turkish page, whatever the browser says
const linked = location.hash.startsWith('#l='); let fresh = true; try { fresh = !localStorage.getItem(SEEN); } catch { /* private mode: always the first visit */ } S.first = fresh && linked;
wire(); try { stage = new Stage($('#gl'), $('#view')); stage.onframe = tags; stage.insets = insets; } catch (e) { console.warn(e); S.note = () => t('noWebgl'); }
if (fresh && !linked) { rest(true); intro.open(); }
drawText();
if (matchMedia('(hover: hover) and (pointer: fine)').matches && !narrow.matches) $(intro.on() ? '#iSay' : '#say').focus({ preventScroll: true }); // ready to type, without the help text that a click brings
S.presets = await (await fetch(new URL('../../presets.json', import.meta.url))).json();
const kept = () => { try { return unpack(JSON.parse(localStorage.getItem(KEEP))); } catch { return null; } };
if (intro.on() && !S.src) { const q = kept(); if (q) back = { src: ownSrc(q.rows, { title: q.title, places: q.places }), vehicle: q.vehicle, own: q.own || S.own, log: null, tell: null }; await film(); }
else if (!S.src && !restore(linked ? await openLink(location.hash) : kept())) { await preset('heavy'); if (linked) refuse(() => t('linkBad')); }
if (Object.keys(T.en).some((k) => !(k in T.tr))) console.error('missing Turkish strings');
