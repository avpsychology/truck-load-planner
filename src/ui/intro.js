// The opening. What the tool does, how it goes and where to start are plain text, readable from the first frame.
// The film next to it is no recording: it drives the tool's own stage with the sample load, so what it shows is what the visitor gets.
import { t } from './i18n.js';
import { GROUPS } from './vehicles.js';

const LONG = [5600, 7600, 3600], HOLD = .16; // ms per step; the first one waits at HOLD until the plan is computed
const ICON = { play: '<path d="M4 2.5v11l9-5.5z"/>', pause: '<path d="M4 3h3v10H4zM9 3h3v10H9z"/>', again: '<path d="M12.5 8A4.5 4.5 0 1 1 11 4.6M11.5 1.8v3.2H8.3" fill="none" stroke="currentColor" stroke-width="1.5"/>' };
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`), part = (x, a, b) => Math.max(0, Math.min(1, (x - a) / (b - a)));

/** api: calm, narrow(), ready(), lines(), mode(m), fill(0..1), result(), paper(), own(text|null) -> error text, max(), csv(), skip(), lang() */
export function introPanel(el, api) {
  const $ = (s) => el.querySelector(s), steps = [...el.querySelectorAll('#steps button')]; let s = 0, q = 0, run = 0, done = false, was = '';
  const icon = () => { const k = run ? 'pause' : done ? 'again' : 'play'; $('#iPlay').innerHTML = `<svg viewBox="0 0 16 16">${ICON[k]}</svg>`; $('#iPlay').ariaLabel = t(run ? 'iPause' : done ? 'iAgain' : 'iPlay'); };
  const low = () => $('#film').clientHeight < 300; // a short phone: one line less, so the card stays clear of the truck
  function message(k) { // the whole text is laid out from the start, so the card never changes its size
    const all = api.lines().slice(0, api.narrow() ? (low() ? 2 : 3) : 5), text = all.join('\n'), n = Math.round(text.length * k); $('#msg').innerHTML = `${esc(text.slice(0, n))}<i></i><span>${esc(text.slice(n))}</span>`;
  }
  function paper() {
    const p = api.paper(), key = p && JSON.stringify(p); if (!p || was === key) return; was = key;
    $('#paper').innerHTML = `<h3>${esc(p.title)}</h3><p>${esc(p.sub)}</p><table>${p.rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</table><p>${esc(p.more)}</p><dl>${p.axles.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl><p class="url"><b>${t('iLink')}</b>${esc(p.link)}</p>`;
  }
  function show() {
    el.dataset.s = s; steps.forEach((b, i) => { b.setAttribute('aria-current', i === s ? 'step' : 'false'); b.style.setProperty('--q', done || i < s ? 1 : i === s ? q : 0); });
    if (s === 0) message(part(q, 0, .6)); if (!api.ready()) return;
    const m = s !== 1 || q < .3 ? 'load' : q < .54 ? 'crush' : 'eye'; api.mode(m); if (m !== 'eye') api.fill(s ? 1 : part(q, HOLD, .86));
    if (s === 1) $('#cap').innerHTML = m === 'eye' ? api.result() : t(m === 'load' ? 'iCapAxle' : 'iCapCrush'); if (s === 2) paper();
  }
  function play() {
    const me = run = Symbol(); let last = 0; icon();
    const tick = (now) => {
      if (run !== me) return; const dt = last ? Math.min(120, now - last) : 0; last = now; q += dt / LONG[s]; if (!api.ready()) q = Math.min(q, s ? 0 : HOLD);
      if (q >= 1) { if (s === 2) { q = 1; done = true; run = 0; icon(); } else { s++; q = 0; } } show(); if (run === me) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }
  const pause = () => { run = 0; icon(); };
  function jump(i) { s = i; done = false; q = 0; if (api.calm) { q = 1; show(); icon(); } else { show(); play(); } }
  function draw() {
    el.querySelectorAll('[data-i]').forEach((e) => { e.textContent = t(e.dataset.i); }); $('#iLang').textContent = t('other'); $('#iLang').ariaLabel = t('otherName'); $('#iLang').lang = t('otherLang'); $('#iSay').placeholder = t('say_'); $('#iSay').ariaLabel = t('iOwn'); $('#iGo').textContent = t(api.narrow() ? 'iOwn' : 'iGo');
    $('#iFleet').innerHTML = [...GROUPS.flatMap(([, ids]) => ids), 'own'].map((id) => `<li>${t(id)}</li>`).join(''); $('#iErr').hidden = true; was = ''; icon(); if (!el.hidden) show();
  }
  const own = () => { const v = $('#iSay').value.trim(), bad = api.own(api.narrow() ? '' : v); if (bad) { $('#iErr').textContent = bad; $('#iErr').hidden = false; $('#iSay').focus(); } else $('#iSay').value = ''; };
  steps.forEach((b, i) => { b.onclick = () => jump(i); }); $('#iPlay').onclick = () => (run ? pause() : done ? jump(0) : api.calm ? jump((s + 1) % 3) : play()); $('#iGo').onclick = own; $('#iMax').onclick = api.max; $('#iCsv').onclick = api.csv; $('#iSkip').onclick = api.skip; $('#iLang').onclick = api.lang;
  $('#iSay').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); own(); } }; $('#iSay').oninput = () => { $('#iErr').hidden = true; };
  return {
    draw, on: () => !el.hidden, refresh: () => { if (!el.hidden) show(); },
    open() { el.hidden = false; el.scrollTop = 0; draw(); jump(0); }, close() { pause(); el.hidden = true; },
    /** Room around the film window, in px of the 3D view: [above, below, left, right]. */
    insets(view) { const a = $('#film').getBoundingClientRect(), b = view.getBoundingClientRect(), phone = api.narrow(); return [a.top - b.top + (phone ? (low() ? 74 : 94) : 96), b.bottom - a.bottom + (phone ? (low() ? 72 : 64) : 84), a.left - b.left, b.right - a.right + (phone ? 0 : 24)]; },
  };
}
