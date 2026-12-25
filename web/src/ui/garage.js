// Vehicle register: every class with its inside, its payload and what this very load needs in it. Counted live, one after another, only while the panel is open.
import { countText, num, t, trim } from './i18n.js';
import { GROUPS, OWN_RANGE, TARE_RANGE, VEHICLES, usualTare } from './vehicles.js';
import { readCell } from './list.js';

const OWN = [['l', 'sL', 'cL'], ['w', 'sW', 'cW'], ['h', 'sH', 'cH']];
/** api: vehicle(), own(), gap(), setGap(on), pick(id), setOwn({l,w,h,kg,tare?}), need(id) -> { n, skipped } | null, load() -> text */
export function garagePanel(el, api) {
  const needText = (id) => { const x = api.need(id); return x ? (x.n ? countText(x.n, id) + `, ${x.share}` : t('noFit')) + (x.n && x.skipped ? `<small>${t('skipped', { n: num(x.skipped) })}</small>` : '') : '<i class="wait"></i>'; };
  const draw = () => {
    if (el.hidden) return; const now = api.vehicle(), own = api.own() || {};
    el.innerHTML = `<div class="veh cap" aria-hidden="true"><span>${t('vehicles')}</span><span>${t('insideCm')}</span><span>${t('payloadMax')}</span><span>${t('forLoad')}</span></div>` + GROUPS.map(([, ids]) => `<div class="grp">${ids.map((id) => { const v = VEHICLES[id]; return `<button class="veh" data-id="${id}" aria-pressed="${id === now}"><span>${t(id)}</span><span>${v.length_cm} × ${v.width_cm} × ${v.height_cm}</span><span>${num(v.payload_max_kg)} kg</span><span class="n" data-n="${id}">${needText(id)}</span></button>`; }).join('')}</div>`).join('')
      + `<div class="grp"><div class="veh own" role="group" aria-label="${t('own')}" data-on="${now === 'own'}"><span>${t('own')}</span><span class="dims">${OWN.map(([k, l, long]) => `<input data-o="${k}" inputmode="decimal" autocomplete="off" placeholder="${t(l)}" aria-label="${t(long)}, cm" value="${own[k] ? trim(own[k]).replace(/[.,](?=\d{3})/g, '') : ''}">`).join('<b>×</b>')}</span><span><input data-o="kg" inputmode="decimal" autocomplete="off" placeholder="kg" aria-label="${t('payloadMax')}, kg" value="${own.kg ? trim(own.kg).replace(/[.,](?=\d{3})/g, '') : ''}"></span><span class="n" data-n="own">${now === 'own' ? needText('own') : ''}</span></div><label class="tare"><span>${t('tare')}</span><input data-o="tare" inputmode="decimal" autocomplete="off" placeholder="${own.kg ? num(usualTare(own.kg)) : ''}" value="${own.tare !== undefined && own.tare !== null ? trim(own.tare).replace(/[.,](?=\d{3})/g, '') : ''}"></label></div><div class="grp"><button id="gap" class="sw" aria-pressed="${api.gap()}">${t('gapOn')}</button><p>${t('gapNote')}</p></div><p id="ownNote">${t('ownNote')}</p>`;
  };
  const refresh = () => { if (!el.hidden) for (const e of el.querySelectorAll('[data-n]')) e.innerHTML = e.dataset.n === 'own' && api.vehicle() !== 'own' ? '' : needText(e.dataset.n); };
  const press = () => { for (const b of el.querySelectorAll('[data-id]')) b.setAttribute('aria-pressed', b.dataset.id === api.vehicle()); const o = el.querySelector('.own'); if (o) o.dataset.on = api.vehicle() === 'own'; };
  el.addEventListener('click', (e) => { const b = e.target.closest('[data-id]'); if (b) api.pick(b.dataset.id); const g = e.target.closest('#gap'); if (g) { api.setGap(g.getAttribute('aria-pressed') !== 'true'); g.setAttribute('aria-pressed', api.gap()); } });
  el.addEventListener('input', () => {
    const v = {}; let whole = true; for (const e of el.querySelectorAll('[data-o]')) { const k = e.dataset.o, R = k === 'tare' ? TARE_RANGE : OWN_RANGE[k], x = readCell(k, e.value), ok = (k === 'tare' && !e.value.trim()) || (x !== null && x >= R[0] && x <= R[1]); if (e.value.trim() && !ok) e.setAttribute('aria-invalid', 'true'); else e.removeAttribute('aria-invalid'); e.title = ok || !e.value.trim() ? '' : t('range', { a: num(R[0]), b: num(R[1]) }); if (k !== 'tare' || x !== null) v[k] = x; whole &&= ok; } // no empty weight typed: the usual one for this payload counts
    const hint = el.querySelector('[data-o=tare]'); hint.placeholder = v.kg >= OWN_RANGE.kg[0] && v.kg <= OWN_RANGE.kg[1] ? num(usualTare(v.kg)) : '';
    if (whole) api.setOwn(v);
  });
  el.addEventListener('keydown', (e) => { if (e.key !== 'Enter' || !e.target.dataset.o) return; const all = [...el.querySelectorAll('[data-o]:not([data-o=tare])')], n = all.find((x) => !x.value.trim() || x.hasAttribute('aria-invalid')); if (n) n.focus(); else api.done(); });
  return { draw, refresh, press };
}
