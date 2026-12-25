// The load as an editable register: one row per product, seven figures, three switches. Every keystroke is a new plan.
import { CsvError, LENGTH, WEIGHT, measured } from '../engine/csv.js';
import { inRange, missing, topKg } from '../input/rows.js';
import { num, t, trim } from './i18n.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Common things, for visitors who do not know sizes and weights by heart: typical figures, n pieces per tap. */
export const QUICK = { euro: { n: 1, l: 120, w: 80, h: 100, kg: 400 }, ind: { n: 1, l: 120, w: 100, h: 100, kg: 500 }, box: { n: 10, l: 60, w: 40, h: 40, kg: 12, top: 'self' }, ibc: { n: 1, l: 120, w: 100, h: 116, kg: 1060 }, fridge: { n: 1, l: 70, w: 70, h: 185, kg: 80 }, wash: { n: 1, l: 60, w: 60, h: 85, kg: 70 }, sofa: { n: 1, l: 220, w: 95, h: 85, kg: 60 }, bed: { n: 1, l: 200, w: 160, h: 30, kg: 45 } };
export const chips = () => Object.entries(QUICK).map(([k, q]) => `<button data-q="${k}"><b>+${q.n}</b> ${t('q_' + k)}</button>`).join('');
const COLS = [['qty', 'cQty'], ['l', 'cL'], ['w', 'cW'], ['h', 'cH'], ['kg', 'cKg'], ['top', 'cTop'], ['stop', 'cStop']], plain = (x) => (x === null || x === undefined ? '' : trim(x).replace(/[.,](?=\d{3}(\D|$))/g, ''));

/** Text of one cell -> number or null. Units may be typed: "1,2 m", "850 mm", "0,4 t". */
export function readCell(k, raw) {
  const s = raw.trim(); if (!s) return k === 'top' ? 0 : null; if (k === 'top' && /^0+([.,]0+)?(\s*kg)?$/.test(s)) return 0; let x;
  if (k === 'qty' || k === 'stop') x = /^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : Number(s); else try { x = measured(s, k === 'kg' || k === 'top' ? WEIGHT : LENGTH, k === 'kg' || k === 'top' ? 'kg' : 'cm')[0].quant(4).num(); } catch (e) { if (!(e instanceof CsvError)) throw e; return null; }
  return inRange(k, x) ? x : null;
}
/** Why a row is not in the plan, in words. */
export const reason = (w) => (w.code === 'missing' ? t('whyMissing', { k: w.keys.map((k) => t('f_' + k)).join(', ') }) : t('why_' + w.code, { a: trim(w.a ?? 0), b: trim(w.b ?? 0), l: trim(w.l ?? 0), w: trim(w.w ?? 0), L: trim(w.L ?? 0), W: trim(w.W ?? 0) }));

/** api: quick(kind), src(), out(), nameOf(row), colourOf(row), edit(rows, tag), rename(title), fill(i), mark(i|-1), undo(), canUndo(), share(), close(), paste(text) */
export function listPanel(el, api) {
  const rows = () => api.src().rows, change = (i, patch, tag) => api.edit(rows().map((r, j) => (j === i ? { ...r, ...patch } : r)), tag);
  const cell = (r, i, [k, label]) => { const v = k === 'top' ? topKg(r) : r[k], bad = k !== 'top' && !inRange(k, r[k]); return `<input data-i="${i}" data-k="${k}" inputmode="decimal" autocomplete="off" value="${esc(k === 'top' && !missing(r).length ? plain(v) : k === 'top' ? '' : plain(v))}" aria-label="${t(label)}"${bad ? ' aria-invalid="true"' : ''}${k === 'top' && r.top === 'self' && !r.fragile ? ' class="auto"' : ''}>`; };
  const flag = (i, k, on, label) => `<button class="sw" data-i="${i}" data-f="${k}" aria-pressed="${on}">${t(label)}</button>`;
  const draw = () => {
    if (el.hidden || !api.src()) return; const S = api.src(), top = el.querySelector('.reg')?.scrollTop || 0;
    el.innerHTML = `<header><input id="title" value="${esc(api.title())}" aria-label="${t('titleLabel')}" autocomplete="off"><button class="txt" data-a="close">${t('close')}</button></header><p class="sum"></p>
<div class="reg"><div class="chips" role="group" aria-label="${t('quick')}">${chips()}</div><div class="cols" aria-hidden="true">${COLS.map(([, l]) => `<span>${t(l)}</span>`).join('')}</div>${S.rows.map((r, i) => `<div class="row" data-r="${i}"><div class="top"><i></i><input class="nm" data-i="${i}" data-k="name" value="${esc(api.nameOf(r))}" placeholder="${t('f_name')}" aria-label="${t('f_name')}" autocomplete="off">${flag(i, 'top', topKg(r) > 0 || (r.top === 'self' && !r.fragile), 'swStack')}${flag(i, 'turn', r.turn, 'swTurn')}${flag(i, 'fragile', r.fragile, 'swFragile')}<button class="lnk" data-i="${i}" data-a="fill" title="${t('fillTip')}">${t('fillUp')}</button><button class="x" data-i="${i}" data-a="drop" aria-label="${t('drop1')}" title="${t('drop1')}"><svg viewBox="0 0 16 16" width="14"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
<div class="cells">${COLS.map((c) => cell(r, i, c)).join('')}</div><p class="why"></p></div>`).join('')}</div>
<footer><button class="txt" data-a="add">${t('addRow')}</button><button class="txt" data-a="all" hidden>${t('stackAll')}</button><button class="txt" data-a="undo">${t('undo')}</button><button class="txt solid" data-a="share">${t('share')}</button></footer>`;
    el.querySelector('.reg').scrollTop = top; refresh();
  };
  /** Colours, reasons and totals only: never touches a cell someone is typing in. */
  const refresh = () => {
    if (el.hidden || !api.src() || !el.firstChild) return; const R = rows(), out = api.out(), ok = R.filter((r) => !missing(r).length), name = el.querySelector('#title'); if (document.activeElement !== name) name.value = api.title();
    el.querySelector('.sum').textContent = t('sum', { n: num(R.length), b: num(ok.reduce((a, r) => a + r.qty, 0)), kg: num(ok.reduce((a, r) => a + r.qty * r.kg, 0)), v: num(ok.reduce((a, r) => a + r.qty * r.l * r.w * r.h, 0) / 1e6, 1) });
    R.forEach((r, i) => {
      const e = el.querySelector(`[data-r="${i}"]`), w = out.get(i); if (!e) return; e.classList.toggle('out', !!w); e.querySelector('.why').textContent = w ? reason(w) : ''; e.querySelector('.top i').style.background = w ? 'none' : api.colourOf(r);
      e.querySelector('[data-a=fill]').disabled = !!w; const c = e.querySelector('[data-k=top]'); if (document.activeElement !== c) { c.value = missing(r).length ? '' : plain(topKg(r)); c.classList.toggle('auto', r.top === 'self' && !r.fragile); }
      for (const [k, on] of [['top', topKg(r) > 0 || (r.top === 'self' && !r.fragile)], ['turn', r.turn], ['fragile', r.fragile]]) e.querySelector(`[data-f=${k}]`).setAttribute('aria-pressed', on);
    });
    el.querySelector('[data-a=undo]').disabled = !api.canUndo(); el.querySelector('[data-a=all]').hidden = !(R.length > 1 && R.every((r) => r.top === 0 && !r.fragile));
  };
  const focus = (i, k) => { const e = el.querySelector(`input[data-i="${i}"][data-k="${k}"]`); e?.scrollIntoView({ block: 'nearest' }); e?.focus(); e?.select?.(); return !!e; }, reveal = (i) => el.querySelector(`[data-r="${i}"]`)?.scrollIntoView({ block: 'nearest' });

  el.addEventListener('input', (e) => {
    const { i, k } = e.target.dataset; if (e.target.id === 'title') return api.rename(e.target.value); if (k === undefined) return;
    if (k === 'name') return change(Number(i), { name: e.target.value.slice(0, 60), renamed: true }, 'name' + i);
    const v = readCell(k, e.target.value); e.target.toggleAttribute('aria-invalid', false); if (v === null) e.target.setAttribute('aria-invalid', 'true'); if (v === null && k === 'stop') return;
    change(Number(i), k === 'top' ? { top: v ?? 0, fragile: false } : { [k]: v }, k + i);
  });
  el.addEventListener('change', (e) => { const { i, k } = e.target.dataset; if (k && k !== 'name') { const r = rows()[i], v = k === 'top' ? topKg(r) : r[k]; if (v !== null) { e.target.value = plain(v); e.target.removeAttribute('aria-invalid'); } } });
  el.addEventListener('keydown', (e) => {
    const { i, k } = e.target.dataset; if (e.key === 'Enter' && e.target.id === 'title') return e.target.blur(); if (!k) return;
    if (e.key === 'Enter') { e.preventDefault(); if (!focus(Number(i) + 1, k)) api.next(); return; }
    if ((e.key !== 'ArrowUp' && e.key !== 'ArrowDown') || k === 'name') return; e.preventDefault(); const v = readCell(k, e.target.value) ?? 0, d = (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1), x = Math.max(k === 'top' ? 0 : 1, Math.round((v + d) * 100) / 100);
    if (inRange(k, x)) { e.target.value = plain(x); e.target.dispatchEvent(new Event('input', { bubbles: true })); }
  });
  el.addEventListener('paste', (e) => { const s = e.clipboardData.getData('text'); if (/[\n\t]/.test(s.trim())) { e.preventDefault(); api.paste(s); } });
  el.addEventListener('focusin', (e) => { if (e.target.dataset.k && e.target.dataset.k !== 'name') e.target.select(); });
  el.addEventListener('click', (e) => {
    const b = e.target.closest('button'); if (!b) return; if (b.dataset.q) return api.quick(b.dataset.q); const i = Number(b.dataset.i), r = rows()[i], f = b.dataset.f;
    if (f === 'top') { const on = topKg(r) > 0 || (r.top === 'self' && !r.fragile); return change(i, on ? { top: 0 } : { top: 'self', fragile: false }); }
    if (f === 'turn') return change(i, { turn: !r.turn }); if (f === 'fragile') return change(i, r.fragile ? { fragile: false } : { fragile: true, top: 0 });
    switch (b.dataset.a) {
      case 'close': return api.close(); case 'undo': return api.undo(); case 'share': return api.share(b); case 'fill': return api.fill(i);
      case 'drop': return api.edit(rows().filter((_, j) => j !== i), null, true);
      case 'all': return api.edit(rows().map((x) => ({ ...x, top: 'self' })), null, true);
      case 'add': api.edit([...rows(), { name: '', qty: 1, l: null, w: null, h: null, kg: null, stop: rows().at(-1)?.stop || 1, turn: true, fragile: false, top: 0, group: null }], null, true); focus(rows().length - 1, 'l');
    }
  });
  el.addEventListener('pointerover', (e) => { const r = e.target.closest('.row'); api.mark(r ? Number(r.dataset.r) : -1); }); el.addEventListener('pointerleave', () => api.mark(-1));
  return { draw, refresh, focus, reveal };
}
