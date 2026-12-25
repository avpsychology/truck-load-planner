// On the road: what is left on the truck after every stop, and how high the truck stands.
// The height is a plain sum of the figures given (floor above the road + load space or cargo). It is stated, never judged: no word on limits, bridges or routes.
import { num, t, trim } from './i18n.js';

export const ROOF = 5; // cm
/** Typical height of the load floor above the road, cm. The panel lets the visitor put in the figure of their own truck. */
const FLOOR = { van: 68, t7: 105, t18: 120, std: 122, mega: 95, ft20: 125, dc40: 125, hc40: 125 };
/** An own size says nothing about its running gear, so it is drawn as the kind of truck that such a load space usually sits on. */
export const looksLike = (v) => (v.width_cm < 130 || v.length_cm < 150 ? null : v.payload_max_kg < 2000 && v.length_cm <= 520 && v.height_cm >= 150 && v.height_cm <= 230 ? 'van' : v.length_cm <= 900 ? (v.payload_max_kg < 6000 ? 't7' : 't18') : 'std');
export const floorOf = (id, v) => FLOOR[id] ?? FLOOR[looksLike(v)] ?? 30;

/** Highest point of the truck above the road, cm, and what it is. `cab`: tops of the cab as drawn. */
export function highest({ floor, v, cab, boxes, open, over }) {
  const base = open ? Math.max(0, ...boxes.map((p) => p.z + p.dz)) : v.height_cm + ROOF, all = [[floor + base + over, over ? 'over' : open ? 'cargo' : 'body'], ...cab.map((c) => [c.top, 'cab'])].sort((a, b) => b[0] - a[0]);
  return { top: all[0][0], what: all[0][1], base };
}
export const metres = (cm) => num(cm / 100, 2) + ' m';

/** api: state() -> { floor, over, open, at }, set(patch), stops() -> [{ s, name, n, kg | null, state }], at(i), rename(stop, name) */
export function roadPanel(el, api) {
  const step = (k, label, unit, d) => `<div class="stp" role="group" aria-label="${t(label)}"><span>${t(label)}</span><button data-k="${k}" data-d="${-d}" aria-label="${t(label)} −">−</button><output data-o="${k}"></output><button data-k="${k}" data-d="${d}" aria-label="${t(label)} +">+</button></div>`;
  const label = (s, name) => (name ? `${s} ${name}` : t('stopN', { s })); let more = false; // on a phone the finer figures wait behind one button
  const draw = () => {
    if (el.hidden) return; const L = api.stops(), R = api.state(), now = L[R.at];
    el.innerHTML = `<div class="route"><div class="line" role="group" aria-label="${t('rRoute')}">${L.map((x, i) => `<button data-at="${i}" aria-pressed="${i === R.at}" data-c="${x.state}"><i></i><b></b><small>${x.kg === null ? t('pcs', { n: num(x.n) }) : `${num(x.kg)} kg`}</small></button>`).join('')}</div>${now.s ? `<input id="place" maxlength="40" autocomplete="off" placeholder="${t('rPlace')}" aria-label="${t('rPlace')}">` : `<p>${t(L.length > 1 ? 'rTap' : 'rOne')}</p>`}</div>
<div class="gate">${step('floor', 'rFloor', 'cm', 1)}${step('over', 'rOver', 'cm', 5)}<button id="more" class="txt" aria-expanded="${more}">${t('rMore')}</button><button id="open" class="sw" aria-pressed="${R.open}">${t('rOpen')}</button></div>`;
    L.forEach((x, i) => { el.querySelector(`[data-at="${i}"] b`).textContent = x.s ? label(x.s, x.name) : t('rStart'); }); const p = el.querySelector('#place'); if (p) p.value = now.name; values(); // names are text, never markup
  };
  const values = () => { const R = api.state(); for (const [k, v] of [['floor', metres(R.floor)], ['over', trim(R.over) + ' cm']]) el.querySelector(`[data-o=${k}]`).textContent = v; el.querySelector('#open').setAttribute('aria-pressed', R.open); };
  el.addEventListener('input', (e) => { if (e.target.id === 'place') { const R = api.state(), x = api.stops()[R.at]; api.rename(x.s, e.target.value); el.querySelector(`[data-at="${R.at}"] b`).textContent = label(x.s, e.target.value.trim()); } });
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.id === 'place') e.target.blur(); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; const R = api.state();
    if (b.dataset.at) { api.at(Number(b.dataset.at)); draw(); el.querySelector(`[data-at="${b.dataset.at}"]`)?.focus({ preventScroll: true }); } else if (b.dataset.k) { const k = b.dataset.k, [lo, hi] = k === 'floor' ? [20, 180] : [0, 200]; api.set({ [k]: Math.max(lo, Math.min(hi, R[k] + Number(b.dataset.d))) }); values(); } else if (b.id === 'more') { more = !more; b.setAttribute('aria-expanded', more); } else if (b.id === 'open') { api.set({ open: !R.open }); values(); }
  });
  return { draw, values };
}
