// Static build: node web/build.mjs [--serve [port]]. Output: web/dist, relative URLs only, so any sub-path works.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
import { presets } from './presets.mjs';

const at = (p) => fileURLToPath(new URL(p, import.meta.url)), dist = at('dist');
for (const d of ['vendor', 'samples']) mkdirSync(join(dist, d), { recursive: true }); // overwrites in place, deletes nothing
cpSync(at('index.html'), join(dist, 'index.html')); cpSync(at('src'), join(dist, 'src'), { recursive: true }); cpSync(at('public'), dist, { recursive: true });
for (const f of ['three.bundle.js', 'THREE_LICENSE']) cpSync(at('../ui_3d/vendor/' + f), join(dist, 'vendor', f));
const csv = at('../scenarios/sample_dirty_csv'); for (const f of readdirSync(csv)) if (f.endsWith('.csv')) cpSync(join(csv, f), join(dist, 'samples', f));
writeFileSync(join(dist, 'presets.json'), JSON.stringify(presets())); writeFileSync(join(dist, '.nojekyll'), '');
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
