// Static build: node web/build.mjs [--serve [port]]. Output: web/dist, relative URLs only, so any sub-path works.
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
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
  // installable, and the manifest is the only thing the policy has to let in for it: requests still go to this site alone
  h = swap(h, /(connect-src 'self';)/, "$1 manifest-src 'self';"); h = swap(h, /(<link rel="apple-touch-icon"[^>]*>)/, `$1\n<link rel="manifest" href="${lang === 'tr' ? 'tr/' : ''}manifest.webmanifest">\n<meta name="mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-capable" content="yes">\n<meta name="apple-mobile-web-app-title" content="${safe(T[lang].iMark)}">`);
  h = swap(h, /(<link rel="canonical"[^>]*>)/, `$1\n<link rel="alternate" hreflang="en" href="${HOME}">\n<link rel="alternate" hreflang="tr" href="${HOME}tr/">\n<link rel="alternate" hreflang="x-default" href="${HOME}">`); if (lang === 'en') return h;
  h = swap(h, /<html lang="en">/, '<html lang="tr">'); h = swap(h, /<title>[^<]*/, '<title>' + safe(TITLE.tr)); h = swap(h, /(<link rel="canonical" href="|<meta property="og:url" content=")[^"]*/g, `$1${HOME}tr/`);
  h = swap(h, /(<meta (?:name|property)="(?:og:|twitter:)?title" content=")[^"]*/g, '$1' + safe(TITLE.tr)); h = swap(h, /(<meta (?:name|property)="(?:og:|twitter:)?description" content=")[^"]*/g, '$1' + safe(DESC.tr));
  h = h.replace('og:locale" content="en_US"', 'og:locale" content="tr_TR"').replace('og:locale:alternate" content="tr_TR"', 'og:locale:alternate" content="en_US"'); return h.replace(/((?:src|href)=")(?!https?:|#|data:)/g, '$1../');
}
mkdirSync(join(dist, 'tr'), { recursive: true }); writeFileSync(join(dist, 'index.html'), page('en')); writeFileSync(join(dist, 'tr/index.html'), page('tr'));
writeFileSync(join(dist, 'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${['', 'tr/'].map((p) => `<url><loc>${HOME}${p}</loc></url>`).join('\n')}\n</urlset>\n`);
/** The app icon in the sizes that installing asks for: the shapes of public/favicon.svg, drawn here so that no image tool is needed. `room`: share of the edge kept free for round masks. */
function icon(px, room) {
  const S = 4, k = 32 / (1 - 2 * room), hit = (x, y) => { const box = (a, b, c, d) => x >= a && x < c && y >= b && y < d, dot = (a) => (x - a) ** 2 + (y - 25) ** 2 <= 6.25; return dot(8) || dot(19) || dot(25) || (box(3, 7, 29, 21) && !box(5, 9, 12, 19) && !box(14, 14, 20, 19) && !box(22, 14, 27, 19)); };
  const paper = [0xE9, 0xEA, 0xE8], ink = [0x1B, 0x1C, 0x1D], raw = Buffer.alloc(px * (px * 3 + 1));
  for (let y = 0; y < px; y++) for (let x = 0; x < px; x++) { let n = 0; for (let i = 0; i < S; i++) for (let j = 0; j < S; j++) if (hit(((x + (i + .5) / S) / px - room) * k, ((y + (j + .5) / S) / px - room) * k)) n++; for (let c = 0; c < 3; c++) raw[y * (px * 3 + 1) + 1 + x * 3 + c] = Math.round(paper[c] + (ink[c] - paper[c]) * n / (S * S)); }
  const crc = (b) => { let c = ~0; for (const v of b) { c ^= v; for (let q = 0; q < 8; q++) c = (c >>> 1) ^ (c & 1 ? 0xEDB88320 : 0); } return ~c >>> 0; }, part = (name, data) => { const b = Buffer.concat([Buffer.from(name), data]), h = Buffer.alloc(4), t = Buffer.alloc(4); h.writeUInt32BE(data.length); t.writeUInt32BE(crc(b)); return Buffer.concat([h, b, t]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(px, 0); head.writeUInt32BE(px, 4); head[8] = 8; head[9] = 2; return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), part('IHDR', head), part('IDAT', deflateSync(raw, { level: 9 })), part('IEND', Buffer.alloc(0))]);
}
for (const [f, px, room] of [['icon-192.png', 192, 0], ['icon-512.png', 512, 0], ['icon-mask-512.png', 512, .14]]) writeFileSync(join(dist, f), icon(px, room));
for (const [lang, dir, up] of [['en', '', ''], ['tr', 'tr/', '../']]) writeFileSync(join(dist, dir, 'manifest.webmanifest'), JSON.stringify({ name: T[lang].iMark, short_name: T[lang].iMark, description: T[lang].what, lang, start_url: './', scope: up || './', display: 'standalone', background_color: '#E9EAE8', theme_color: '#E9EAE8',
  icons: [{ src: up + 'icon-192.png', sizes: '192x192', type: 'image/png' }, { src: up + 'icon-512.png', sizes: '512x512', type: 'image/png' }, { src: up + 'icon-mask-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }] }));
/** Everything a visit can ask for, so that the page opens without a network. The version is a hash of the contents: same files, same version. */
const walk = (d, at = '') => readdirSync(join(d, at), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(d, at + e.name + '/') : [at + e.name])).filter((f) => !/(^|\/)\./.test(f));
const files = ['index.html', 'tr/index.html', 'manifest.webmanifest', 'tr/manifest.webmanifest', 'presets.json', 'icon-192.png', 'icon-512.png', 'vendor/three.bundle.js', ...walk(at('src')).filter((f) => !f.endsWith('.template.js')).map((f) => 'src/' + f), ...walk(at('public')).filter((f) => f !== 'og.jpg'), ...readdirSync(csv).filter((f) => f.endsWith('.csv')).map((f) => 'samples/' + f)].sort();
const sha = createHash('sha256'); for (const f of files) sha.update(f + '\n').update(readFileSync(join(dist, f))); const version = sha.digest('hex').slice(0, 12);
writeFileSync(join(dist, 'sw.js'), readFileSync(at('src/pwa/sw.template.js'), 'utf8').replace('__VERSION__', version).replace('__FILES__', JSON.stringify(files)));
const size = (d) => readdirSync(d, { withFileTypes: true }).reduce((s, e) => s + (e.isDirectory() ? size(join(d, e.name)) : statSync(join(d, e.name)).size), 0);
console.log(`built web/dist (${(size(dist) / 1024).toFixed(0)} KB), version ${version}, ${files.length} files offline`);

const i = process.argv.indexOf('--serve');
if (i > 0) {
  const port = Number(process.argv[i + 1]) || 4173, type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webmanifest': 'application/manifest+json' };
  createServer((q, r) => {
    const p = join(dist, normalize(decodeURIComponent(new URL(q.url, 'http://x').pathname))), f = p.endsWith('/') ? p + 'index.html' : p;
    if (!f.startsWith(dist) || !existsSync(f) || statSync(f).isDirectory()) { r.writeHead(404); r.end('not found'); return; }
    r.writeHead(200, { 'content-type': (type[extname(f)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-cache' }); r.end(readFileSync(f));
  }).listen(port, '127.0.0.1', () => console.log(`http://localhost:${port}`));
}
