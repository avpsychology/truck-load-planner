// Static build: node web/build.mjs [--serve [port]]. Output: web/dist, relative URLs only, so any sub-path works.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { presets } from './presets.mjs';
import { T } from './src/ui/i18n.js';

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), dist = at('dist');
for (const d of ['vendor', 'samples']) mkdirSync(join(dist, d), { recursive: true }); // overwrites in place, deletes nothing
cpSync(at('src'), join(dist, 'src'), { recursive: true }); cpSync(at('public'), dist, { recursive: true });
for (const f of ['three.bundle.js', 'THREE_LICENSE']) cpSync(at('../ui_3d/vendor/' + f), join(dist, 'vendor', f));
const csv = at('../scenarios/sample_dirty_csv'); for (const f of readdirSync(csv)) if (f.endsWith('.csv')) cpSync(join(csv, f), join(dist, 'samples', f));
writeFileSync(join(dist, 'presets.json'), JSON.stringify(presets())); writeFileSync(join(dist, '.nojekyll'), '');
/** One page per language with its own address, title and text, so a search engine can read both without running the tool. */
const HOME = 'https://avpsychology.github.io/truck-load-planner/', DESC = { en: null, tr: 'Yükünüzü yazın, TIR, kamyon, konteyner veya panelvan için 3D yükleme planını görün: aks yükleri, durak sırası, araç yüksekliği ve forklift föyü. Ücretsiz, üyelik yok.' }, TITLE = { en: null, tr: 'TIR ve konteyner yükleme planı: 3D, aks yükü hesaplı, ücretsiz' };
const swap = (h, a, b) => { if (!a.test(h)) throw new Error('page: nothing matches ' + a); return h.replace(a, b); }, safe = (s) => s.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
function page(lang) {
  let h = readFileSync(at('index.html'), 'utf8').replace(/(<(\w+)[^>]* data-[ti]="(\w+)"[^>]*>)(<\/\2>)/g, (_, open, tag, k, close) => open + safe(T[lang][k]) + close);
  h = swap(h, /(<link rel="canonical"[^>]*>)/, `$1\n<link rel="alternate" hreflang="en" href="${HOME}">\n<link rel="alternate" hreflang="tr" href="${HOME}tr/">\n<link rel="alternate" hreflang="x-default" href="${HOME}">`); if (lang === 'en') return h;
  h = swap(h, /<html lang="en">/, '<html lang="tr">'); h = swap(h, /<title>[^<]*/, '<title>' + safe(TITLE.tr)); h = swap(h, /(<link rel="canonical" href="|<meta property="og:url" content=")[^"]*/g, `$1${HOME}tr/`);
  h = swap(h, /(<meta (?:name|property)="(?:og:|twitter:)?title" content=")[^"]*/g, '$1' + safe(TITLE.tr)); h = swap(h, /(<meta (?:name|property)="(?:og:|twitter:)?description" content=")[^"]*/g, '$1' + safe(DESC.tr));
  h = h.replace('og:locale" content="en_US"', 'og:locale" content="tr_TR"').replace('og:locale:alternate" content="tr_TR"', 'og:locale:alternate" content="en_US"'); return h.replace(/((?:src|href)=")(?!https?:|#|data:)/g, '$1../');
}
mkdirSync(join(dist, 'tr'), { recursive: true }); writeFileSync(join(dist, 'index.html'), page('en')); writeFileSync(join(dist, 'tr/index.html'), page('tr'));
writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'tr/'].map((p) => `<url><loc>${HOME}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0);
console.log(`built web/dist (${(size(dist) / 1024).toFixed(0)} KB)`);

const i = process.argv.indexOf('--serve');
if (i > 0) {
  const port = Number(process.argv[i + 1]) || 4173, type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' };
  createServer((q, r) => {
    const p = join(dist, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))), f = p.endsWith('/') ? p + 'index.html' : p;
    if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404); r.end('not found'); return; }
    r.writeHead(200, { 'content-type': (type[extname(f)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-cache' }); r.end(readFileSync(f));
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
}
