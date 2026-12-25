// Ready-made loads and the introduction behind one secondary button: the page itself starts empty and belongs to the visitor.
import { t } from './i18n.js';

/** api: load('heavy' | 'lifo' | 'mixed' | 'sample'), film() */
export function demoPanel(api) {
  const el = document.createElement('div'); el.id = 'demo'; el.hidden = true; document.body.append(el);
  const draw = () => { el.ariaLabel = t('samples'); el.innerHTML = `<p>${t('demoHelp')}</p>${['heavy', 'lifo', 'mixed', 'sample'].map((k) => `<button data-s="${k}">${t(k === 'sample' ? 'sampleName' : k)}</button>`).join('')}<button data-s="film" class="film">${t('film')}</button>`; };
  el.addEventListener('click', (e) => { const k = e.target.closest('button')?.dataset.s; if (!k) return; open(false); if (k === 'film') api.film(); else api.load(k); });
  const open = (on) => { el.hidden = !on; if (on) draw(); };
  return { draw: () => { if (!el.hidden) draw(); }, open, on: () => !el.hidden };
}
