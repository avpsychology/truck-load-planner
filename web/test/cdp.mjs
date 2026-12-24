// Drives a real headless Chrome over its debugging protocol. No packages: Node's own WebSocket and http.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, normalize } from 'node:path';

const CHROME = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
export const chromePath = () => CHROME.find((p) => p && existsSync(p));

/** Static files under a sub-path, as on GitHub Pages. Anything outside the sub-path is a 404, so an absolute URL shows up as an error. */
export function serve(dir, base = '/mm-truck-loading/') {
  const type = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg' }, missed = [];
  return new Promise((ok) => {
    const s = createServer((q, r) => {
      const path = decodeURIComponent(new URL(q.url, 'http://x').pathname), f = join(dir, normalize('/' + path.slice(base.length)) + (path.endsWith('/') ? 'index.html' : ''));
      if (!path.startsWith(base) || !f.startsWith(dir) || !existsSync(f) || statSync(f).isDirectory()) { if (!path.endsWith('favicon.ico')) missed.push(path); r.writeHead(404); r.end(); return; }
      r.writeHead(200, { 'content-type': (type[extname(f)] || 'application/octet-stream') + '; charset=utf-8', 'cache-control': 'no-store' }); r.end(readFileSync(f));
    });
    s.listen(0, '127.0.0.1', () => ok({ url: `http://127.0.0.1:${s.address().port}${base}`, missed, close: () => s.close() }));
  });
}

export async function launch({ lang = 'tr-TR' } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'mm-chrome-'));
  const p = spawn(chromePath(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${dir}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', '--enable-unsafe-swiftshader', '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', `--lang=${lang}`, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((ok, no) => { let s = ''; p.stderr.on('data', (d) => { s += d; const m = /ws:\/\/\S+/.exec(s); if (m) ok(m[0]); }); p.on('exit', () => no(new Error('Chrome did not start: ' + s.slice(-400)))); });
  const sock = new WebSocket(ws), wait = new Map(), on = new Map(); let n = 0; await new Promise((ok, no) => { sock.onopen = ok; sock.onerror = no; });
  sock.onmessage = ({ data }) => { const m = JSON.parse(data); if (m.id) { const w = wait.get(m.id); wait.delete(m.id); m.error ? w.no(new Error(m.error.message)) : w.ok(m.result); } else on.get(m.sessionId)?.(m.method, m.params); };
  const send = (method, params = {}, sessionId) => new Promise((ok, no) => { const id = ++n, late = setTimeout(() => { wait.delete(id); no(new Error(`${method} got no answer in 45 s: ${JSON.stringify(params).slice(0, 300)}`)); }, 45000); wait.set(id, { ok: (x) => { clearTimeout(late); ok(x); }, no: (x) => { clearTimeout(late); no(x); } }); sock.send(JSON.stringify({ id, method, params, sessionId })); });

  async function page({ width = 1440, height = 900, mobile = false, locale = lang } = {}) {
    const { browserContextId } = await send('Target.createBrowserContext'), { targetId } = await send('Target.createTarget', { url: 'about:blank', browserContextId, width, height });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true }), S = (m, q) => send(m, q, sessionId), errors = [], requests = []; let loaded = null;
    on.set(sessionId, (m, q) => {
      if (m === 'Runtime.exceptionThrown') errors.push(q.exceptionDetails.exception?.description || q.exceptionDetails.text);
      if (m === 'Runtime.consoleAPICalled' && ['error', 'warning', 'assert'].includes(q.type)) errors.push(q.type + ': ' + q.args.map((a) => a.value ?? a.description).join(' '));
      if (m === 'Log.entryAdded' && ['error', 'warning'].includes(q.entry.level) && !/GPU stall|swiftshader|WebGL/i.test(q.entry.text)) errors.push('log: ' + q.entry.text + ' ' + (q.entry.url || ''));
      if (m === 'Network.requestWillBeSent') requests.push(q.request.url);
      if (m === 'Page.loadEventFired') loaded?.();
    });
    await Promise.all(['Page', 'Runtime', 'Log', 'Network'].map((d) => S(d + '.enable')));
    await S('Emulation.setLocaleOverride', { locale }).catch(() => {}); await S('Emulation.setUserAgentOverride', { userAgent: 'Mozilla/5.0 HeadlessTest', acceptLanguage: locale });
    const size = (w, h, m = false) => S('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: 1, mobile: m, screenWidth: w, screenHeight: h }); await size(width, height, mobile);
    const run = async (expression) => { const r = await S('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
    const api = {
      errors, requests, send: S, size, eval: (f, ...a) => run(typeof f === 'string' ? f : `(${f})(...${JSON.stringify(a)})`),
      async open(url) { const w = new Promise((ok) => { loaded = ok; }); await S('Page.navigate', { url }); await w; },
      /** Resolves as soon as the condition holds inside the page; checked about once a frame, never after a guessed delay. */
      async until(f, ms = 20000, ...a) { const v = await run(`new Promise((ok) => { const f = ${f}, a = ${JSON.stringify(a)}, end = performance.now() + ${ms}; const t = () => { let v; try { v = f(...a); } catch { v = null; } if (v) ok(v); else if (performance.now() > end) ok(null); else setTimeout(t, 16); }; t(); })`); if (!v) throw new Error('timed out waiting for ' + f); return v; },
      async rect(sel) { const r = await api.eval((s) => { const e = document.querySelector(s); if (!e) return null; e.scrollIntoView?.({ block: 'nearest' }); const q = e.getBoundingClientRect(); return [q.x, q.y, q.width, q.height]; }, sel); if (!r || !r[2]) throw new Error('not visible: ' + sel); return r; },
      async click(sel, o = {}) { const [x, y, w, h] = await api.rect(sel); await api.mouse('Moved', x + w / 2, y + h / 2); await api.mouse('Pressed', x + w / 2, y + h / 2, o); await api.mouse('Released', x + w / 2, y + h / 2, o); },
      mouse: (type, x, y, o = {}) => S('Input.dispatchMouseEvent', { type: 'mouse' + type, x, y, button: type === 'Moved' ? 'none' : 'left', clickCount: o.count || 1 }),
      type: async (text) => { for (const ch of text) await S('Input.dispatchKeyEvent', { type: 'char', text: ch }); },
      paste: (text) => S('Input.insertText', { text }),
      async key(key, o = {}) { const code = { Enter: 13, Escape: 27, Tab: 9, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, ' ': 32, z: 90, a: 65, Delete: 46, Backspace: 8 }[key], q = { key, code: key, windowsVirtualKeyCode: code, modifiers: o.modifiers || 0 }; await S('Input.dispatchKeyEvent', { type: key === 'Enter' ? 'keyDown' : 'rawKeyDown', ...q, ...(key === 'Enter' ? { text: '\r' } : {}) }); await S('Input.dispatchKeyEvent', { type: 'keyUp', ...q }); },
      async shot(path) { const { data } = await S('Page.captureScreenshot', { format: path.endsWith('.jpg') ? 'jpeg' : 'png', ...(path.endsWith('.jpg') ? { quality: 86 } : {}) }); writeFileSync(path, Buffer.from(data, 'base64')); },
      close: () => send('Target.disposeBrowserContext', { browserContextId }),
    };
    return api;
  }
  return { page, close: async () => { const gone = new Promise((ok) => p.on('exit', ok)); send('Browser.close').catch(() => p.kill()); await gone; rmSync(dir, { recursive: true, force: true, maxRetries: 5 }); } };
}

/** Screen metrics, the same ruler for every version of the page. Runs inside the page. */
export const measure = () => {
  const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 1 && r.height > 1 && s.visibility !== 'hidden' && s.display !== 'none' && Number(s.opacity) > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth; };
  const controls = [...document.querySelectorAll('button,select,input,textarea,a[href],summary')].filter(seen), labels = [], text = (e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim());
  for (const e of document.body.querySelectorAll('*')) { // a label is the outermost element that carries its own text and is not part of a control
    if (e.closest('button,select,input,textarea,a,svg,script,style') || !seen(e) || !text(e)) continue; if (labels.some((l) => l.contains(e))) continue; labels.push(e);
  }
  const c = document.querySelector('#gl').getBoundingClientRect(), D = document.documentElement;
  return { items: controls.length + labels.length, controls: controls.map((e) => e.id || e.textContent.trim() || e.dataset.m), labels: labels.map((e) => e.textContent.trim().slice(0, 40)), scene: c.width * c.height / (innerWidth * innerHeight), overflow: Math.max(D.scrollWidth, document.body.scrollWidth) - innerWidth };
};
