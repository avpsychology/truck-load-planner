// The load as an editable register: one row per product. On a desk every figure is in view; on a phone a row is its name, its size and a big − / + for the quantity,
// and the finer figures open with a tap on the row. Every keystroke is a new plan.
import { CsvError, LENGTH, WEIGHT, measured } from '../engine/csv.js';
import { GOODS } from '../input/quick.js';
import { inRange, missing, topKg, unweighed } from '../input/rows.js';
import { num, t, trim } from './i18n.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
/** Common things, for visitors who do not know sizes and weights by heart: typical figures, n pieces per tap. */
export const QUICK = GOODS;
export const chips = () => Object.entries(QUICK).map(([k, q]) => `<button data-q="${k}"><b>+${q.n}</b> ${t('q_' + k)}</button>`).join('');
const COLS = [['l', 'cL'], ['w', 'cW'], ['h', 'cH'], ['kg', 'cKg'], ['top', 'cTop'], ['stop', 'cStop']], plain = (x) => (x === null || x === undefined || Number.isNaN(x) ? '' : trim(x).replace(/[.,](?=\d{3}(\D|$))/g, ''));

/** Text of one cell -> number or null. Units may be typed: "1,2 m", "850 mm", "0,4 t". */
export function readCell(k, raw) {
  const s = raw.trim(); if (!s) return k === 'top' ? 0 : null; if ((k === 'top' || k === 'tare') && /^0+([.,]0+)?(\s*kg)?$/.test(s)) return 0; const heavy = k === 'kg' || k === 'top' || k === 'tare'; let x;
  if (k === 'qty' || k === 'stop') x = /^\d{1,3}([.,]\d{3})+$/.test(s) ? Number(s.replace(/[.,]/g, '')) : Number(s); else try { x = measured(s, heavy ? WEIGHT : LENGTH, heavy ? 'kg' : 'cm')[0].quant(4).num(); } catch (e) { if (!(e instanceof CsvError)) throw e; return null; }
  return k === 'tare' || inRange(k, x) ? x : null;
}
/** Why a row is not in the plan, in words. */
export const reason = (w) => (w.code === 'missing' ? t('whyMissing', { k: w.keys.map((k) => t('f_' + k)).join(', ') }) : t('why_' + w.code, { a: trim(w.a ?? 0), b: trim(w.b ?? 0), l: trim(w.l ?? 0), w: trim(w.w ?? 0), L: trim(w.L ?? 0), W: trim(w.W ?? 0) }));

/** api: quick(kind), src(), out(), nameOf(row), colourOf(row), edit(rows, tag), rename(title), fill(i), mark(i|-1), undo(), canUndo(), close(), paste(text) */
export function listPanel(el, api) {
  let open = -1; // the row whose finer figures are in view on a phone
  const rows = () => api.src().rows, change = (i, patch, tag) => api.edit(rows().map((r, j) => (j === i ? { ...r, ...patch } : r)), tag), stacks = (r) => topKg(r) > 0 || (r.top === 'self' && !r.fragile), stackWord = (r) => (typeof r.top === 'number' && topKg(r) > 0 ? 'swAny' : 'swStack'); // a figure in kg lets any product on top, the switch alone only its own kind
  const size = (r) => `${['l', 'w', 'h'].map((k) => (r[k] === null ? '?' : trim(r[k]))).join('×')} cm${r.kg === null || Number.isNaN(r.kg) ? '' : `, ${trim(r.kg)} kg`}`;
  const value = (r, k) => (k === 'top' ? (missing(r).length || r.kg === null ? '' : plain(topKg(r))) : plain(r[k])), wrong = (r, k) => k !== 'top' && !inRange(k, r[k]) && !(k === 'kg' && r.kg === null);
  const cell = (r, i, [k, label]) => `<label><span>${t(label)}</span><input data-i="${i}" data-k="${k}" inputmode="decimal" autocomplete="off" value="${esc(value(r, k))}" aria-label="${t(label)}"${wrong(r, k) ? ' aria-invalid="true"' : ''}${k === 'kg' ? ` placeholder="${t('kgNone')}"` : ''}${k === 'top' && r.top === 'self' && !r.fragile ? ' class="auto"' : ''}></label>`;
  const flag = (i, k, on, label) => `<button class="sw" data-i="${i}" data-f="${k}" aria-pressed="${!!on}">${t(label)}</button>`;
  const row = (r, i) => `<div class="row" data-r="${i}"${i === open ? ' data-open' : ''}><i class="dot"></i>
<button class="lead" data-i="${i}" data-a="open" aria-expanded="${i === open}"><b>${esc(api.nameOf(r) || t('f_name'))}</b><small>${size(r)}</small></button>
<input class="nm" data-i="${i}" data-k="name" value="${esc(api.nameOf(r))}" placeholder="${t('f_name')}" aria-label="${t('f_name')}" autocomplete="off">
<div class="end"><button class="lnk" data-i="${i}" data-a="fill" title="${t('fillTip')}">${t('fillUp')}</button><button class="x" data-i="${i}" data-a="drop" aria-label="${t('drop1')}" title="${t('drop1')}"><svg viewBox="0 0 16 16" width="14"><path d="m4 4 8 8M12 4l-8 8"/></svg></button></div>
<div class="qty" role="group" aria-label="${t('cQty')}"><button data-i="${i}" data-a="less" aria-label="${t('less')}">−</button><input data-i="${i}" data-k="qty" inputmode="numeric" autocomplete="off" value="${esc(plain(r.qty))}" aria-label="${t('cQty')}"${wrong(r, 'qty') ? ' aria-invalid="true"' : ''}><button data-i="${i}" data-a="plus" aria-label="${t('plus')}">+</button></div>
<div class="cells">${COLS.map((c) => cell(r, i, c)).join('')}</div>
<div class="flags">${flag(i, 'top', stacks(r), stackWord(r))}${flag(i, 'turn', r.turn, 'swTurn')}${flag(i, 'tilt', r.tilt, 'swTilt')}${flag(i, 'fragile', r.fragile, 'swFragile')}</div><p class="why"></p></div>`;
  const draw = () => {
    if (el.hidden || !api.src()) return; const S = api.src(), top = el.querySelector('.reg')?.scrollTop || 0; if (open >= S.rows.length) open = -1;
    el.innerHTML = `<header><input id="title" value="${esc(api.title())}" aria-label="${t('titleLabel')}" autocomplete="off"><button class="txt" data-a="close">${t('close')}</button></header><p class="sum"></p>
<div class="chips" role="group" aria-label="${t('quick')}">${chips()}</div>
<div class="reg">${S.rows.length ? `<div class="cols" aria-hidden="true"><span>${t('cQty')}</span>${COLS.map(([, l]) => `<span>${t(l)}</span>`).join('')}</div>` : `<p class="none">${t('listNone')}</p>`}${S.rows.map(row).join('')}</div>
<footer><button class="txt" data-a="add">${t('addRow')}</button><button class="txt" data-a="all" hidden>${t('stackAll')}</button><button class="txt" data-a="undo">${t('undo')}</button></footer>`;
    el.querySelector('.reg').scrollTop = top; refresh();
  };
  /** Colours, reasons and totals only: never touches a cell someone is typing in. */
  const refresh = () => {
    if (el.hidden || !api.src() || !el.firstChild) return; const R = rows(), out = api.out(), ok = R.filter((r) => !missing(r).length), name = el.querySelector('#title'), bare = ok.filter(unweighed).length; if (document.activeElement !== name) name.value = api.title();
    el.querySelector('.sum').textContent = R.length ? t(bare ? 'sumNoKg' : 'sum', { n: num(R.length), b: num(ok.reduce((a, r) => a + r.qty, 0)), kg: num(ok.reduce((a, r) => a + r.qty * (r.kg || 0), 0)), v: num(ok.reduce((a, r) => a + r.qty * r.l * r.w * r.h, 0) / 1e6, 1), k: num(bare) }) : '';
    R.forEach((r, i) => {
      const e = el.querySelector(`[data-r="${i}"]`), w = out.get(i); if (!e) return; const q = (s) => e.querySelector(s), here = document.activeElement; e.classList.toggle('out', !!w); q('.why').textContent = w ? reason(w) : ''; q('.dot').style.background = w ? 'none' : api.colourOf(r);
      q('.lead b').textContent = api.nameOf(r) || t('f_name'); q('.lead small').textContent = size(r); q('[data-a=fill]').disabled = !!w; q('[data-a=less]').disabled = !(r.qty > 1); if (here !== q('[data-k=qty]')) q('[data-k=qty]').value = plain(r.qty);
      const c = q('[data-k=top]'); if (here !== c) { c.value = value(r, 'top'); c.classList.toggle('auto', r.top === 'self' && !r.fragile); }
      for (const [k, on] of [['top', stacks(r)], ['turn', r.turn], ['tilt', r.tilt], ['fragile', r.fragile]]) q(`[data-f=${k}]`).setAttribute('aria-pressed', !!on); q('[data-f=top]').textContent = t(stackWord(r));
    });
    el.querySelector('[data-a=undo]').disabled = !api.canUndo(); el.querySelector('[data-a=all]').hidden = !(R.length > 1 && R.every((r) => r.top === 0 && !r.fragile));
  };
  const unfold = (i) => { open = i; el.querySelectorAll('.row').forEach((e) => { const on = Number(e.dataset.r) === i; e.toggleAttribute('data-open', on); e.querySelector('.lead').setAttribute('aria-expanded', on); }); };
  const focus = (i, k) => { if (k !== 'qty') unfold(i); const e = el.querySelector(`input[data-i="${i}"][data-k="${k}"]`); e?.scrollIntoView({ block: 'nearest' }); e?.focus(); e?.select?.(); return !!e; }, reveal = (i) => el.querySelector(`[data-r="${i}"]`)?.scrollIntoView({ block: 'nearest' });
  const step = (i, d) => { const q = Math.max(1, Math.min(20000, (rows()[i].qty || 0) + d)); if (q !== rows()[i].qty) change(i, { qty: q }, 'qty' + i); };

  el.addEventListener('input', (e) => {
    const { i, k } = e.target.dataset; if (e.target.id === 'title') return api.rename(e.target.value); if (k === undefined) return;
    if (k === 'name') return change(Number(i), { name: e.target.value.slice(0, 60), renamed: true }, 'name' + i);
    const v = readCell(k, e.target.value), empty = k === 'kg' && !e.target.value.trim(); e.target.removeAttribute('aria-invalid'); if (v === null && !empty) e.target.setAttribute('aria-invalid', 'true'); if (v === null && k === 'stop') return;
    change(Number(i), k === 'top' ? { top: v ?? 0, fragile: false } : { [k]: v === null && k === 'kg' && !empty ? NaN : v }, k + i); // an emptied weight means "not known"; nonsense in the cell is an error
  });
  el.addEventListener('change', (e) => { const { i, k } = e.target.dataset; if (k && k !== 'name') { const r = rows()[i], v = k === 'top' ? topKg(r) : r[k]; if (v !== null && !Number.isNaN(v)) { e.target.value = value(r, k); e.target.removeAttribute('aria-invalid'); } } });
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
    if (f === 'top') return change(i, stacks(r) ? { top: 0 } : { top: 'self', fragile: false }); if (f === 'tilt') return change(i, { tilt: !r.tilt });
    if (f === 'turn') return change(i, { turn: !r.turn }); if (f === 'fragile') return change(i, r.fragile ? { fragile: false } : { fragile: true, top: 0 });
    switch (b.dataset.a) {
      case 'close': return api.close(); case 'undo': return api.undo(); case 'fill': return api.fill(i); case 'open': return unfold(open === i ? -1 : i); case 'less': return step(i, -1); case 'plus': return step(i, 1);
      case 'drop': open = -1; return api.edit(rows().filter((_, j) => j !== i), null, true);
      case 'all': return api.edit(rows().map((x) => ({ ...x, top: 'self' })), null, true);
      case 'add': api.edit([...rows(), { name: '', qty: 1, l: null, w: null, h: null, kg: null, stop: rows().at(-1)?.stop || 1, turn: true, fragile: false, top: 0, group: null }], null, true); focus(rows().length - 1, 'l');
    }
  });
  el.addEventListener('pointerover', (e) => { const r = e.target.closest('.row'); api.mark(r ? Number(r.dataset.r) : -1); }); el.addEventListener('pointerleave', () => api.mark(-1));
  return { draw, refresh, focus, reveal };
}
