// The plan in words for a chat, and the loading sheet as a print preview. Nothing is sent from here: the phone's own share sheet or WhatsApp opens, and the visitor decides.
import { num, t, trim } from './i18n.js';
import { buildSheet, sheetParts } from './sheet.js';

const MOST = 8; // rows named in a message; the link holds all of them
export function shareText({ vehicle, says, figures: f, way, rows, url }) {
  const line = (r) => `• ${num(r.qty || 0)} × ${r.name || t('f_name')}, ${['l', 'w', 'h'].map((k) => (r[k] === null ? '?' : trim(r[k]))).join('×')} cm${r.kg ? `, ${trim(r.kg)} kg` : ''}`;
  return [`${vehicle}: ${says}`, ...rows.slice(0, MOST).map(line), ...(rows.length > MOST ? [`• ${t('waRows', { n: num(rows.length - MOST) })}`] : []),
    ...(f ? [`${f.full} ${t('mFill')}, ${f.kg === null ? t('mNoKg') : `${f.kg} ${t('mCap', { m: f.cap })}`}, ${t('mFree')} ${f.free} m, ${f.ldm} ${t('mLdm')}`] : []), ...(way ? [way] : []), `${t('waOpen')}: ${url}`].join('\n');
}
export const whatsapp = (text) => { window.open('https://wa.me/?text=' + encodeURIComponent(text), '_blank', 'noopener'); };

/** The sheet over the page, as it will be printed; the browser's own dialog prints it or saves it as a PDF. Its styles live in a shadow root, so page and sheet cannot disturb each other. */
export function openSheet(sheet, { narrow, share, done }) {
  const p = sheetParts(sheet), el = document.createElement('section'), title = document.title; el.id = 'print'; el.setAttribute('role', 'dialog'); el.ariaModal = 'true'; el.ariaLabel = t('sheet');
  el.innerHTML = `<header><button class="txt" data-a="close">${t('close')}</button>${narrow ? `<button class="txt" data-a="share">${t('link')}</button>` : `<button class="txt" data-a="save">${t('prSave')}</button>`}<button class="txt solid" data-a="print">${t('prPrint')}</button></header><div class="desk"><div class="paper"></div></div>`;
  const root = el.querySelector('.paper').attachShadow({ mode: 'open' }); root.innerHTML = `<style>${p.css.replace(/@page\{[^}]*\}/, '')}:host{display:block;font:10pt/1.4 "Helvetica Neue",Arial,sans-serif;color:#1a1a1a}main{margin:0 auto;max-width:none}@media print{:host{zoom:1!important}}</style>${p.body}`;
  const rest = [...document.body.children].filter((e) => !e.inert); document.body.append(el); for (const e of rest) e.inert = true; document.body.toggleAttribute('data-print', true); document.title = p.title;
  const host = el.querySelector('.paper'), fit = () => { host.style.zoom = 1; const w = root.querySelector('main').offsetWidth; host.style.zoom = Math.min(1, (innerWidth - (narrow ? 0 : 32)) / w); }; fit(); addEventListener('resize', fit); // the whole width of the page in view, on a phone as well
  const close = () => { removeEventListener('resize', fit); removeEventListener('keydown', key, true); for (const e of rest) e.inert = false; el.remove(); document.body.removeAttribute('data-print'); document.title = title; done(); }, key = (e) => { if (e.key === 'Escape') { e.stopPropagation(); close(); } }; addEventListener('keydown', key, true);
  el.addEventListener('click', (e) => {
    const a = e.target.closest('button')?.dataset.a; if (a === 'close') close(); if (a === 'print') print(); if (a === 'share') share();
    if (a === 'save') { const f = document.createElement('a'); f.href = URL.createObjectURL(new Blob([buildSheet(sheet)], { type: 'text/html' })); f.download = `${p.title.replace(/[^\p{L}\p{N}_-]+/gu, '_')}.html`; f.click(); setTimeout(() => URL.revokeObjectURL(f.href), 10000); }
  });
  el.querySelector('[data-a=print]').focus({ preventScroll: true });
}
