// Writes loading sheets for a preset in both languages, for eyeballing or printing: node web/test/sheet.mjs <out-dir> [preset]
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { evaluate } from '../src/engine/evaluator.js';
import { analyse } from '../src/engine/report.js';
import { setLang } from '../src/ui/i18n.js';
import { buildSheet } from '../src/ui/sheet.js';
import { presets } from '../presets.mjs';
import { solveLocal } from './local.mjs';

const { manifest, names } = presets().find((p) => p.id === (process.argv[3] || 'mixed'));
const { plan } = await solveLocal(manifest);
for (const lang of ['en', 'tr']) {
  setLang(lang);
  const html = buildSheet({ manifest, plan, score: evaluate(manifest, plan), analysis: analyse(manifest, plan), nameOf: (s) => names[s][lang], places: { 1: 'İstanbul', 2: 'Bursa' }, floor: 122 });
  if (/undefined|NaN/.test(html)) throw new Error(`${lang}: unresolved value in the sheet`);
  writeFileSync(join(process.argv[2], `sheet_${lang}.html`), html);
}
