// A load and its vehicle inside a link. Everything sits after '#', which browsers never send to a server.
// What comes back is untrusted: each value is checked, anything out of shape makes the whole link invalid.
// Version 1 only ever grows: g (clearance), a fifth figure of an own vehicle (empty weight) and bit 4 of a row's switches (may be tilted) are left out when unused,
// so old links read as before and an older page simply does not see them.
import { VEHICLES, ownVehicle } from '../ui/vehicles.js';
import { LIMITS, MAX_ROWS, inRange } from './rows.js';

const MAX_TEXT = 400000, clip = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').slice(0, n);
/** Compact form, also used for the copy kept in this browser. */
export const pack = ({ title, rows, vehicle, own, places, gap }) => ({ v: 1, ...(gap ? { g: gap } : {}), ...(places && Object.values(places).some(Boolean) ? { p: places } : {}), t: title || '', c: vehicle === 'own' ? [own.l, own.w, own.h, own.kg, ...(own.tare !== undefined && own.tare !== null ? [own.tare] : [])] : vehicle,
  r: rows.map((r) => [r.name || '', r.qty, r.l, r.w, r.h, r.kg, r.stop, (r.turn ? 0 : 1) + (r.fragile ? 2 : 0) + (r.tilt ? 4 : 0), r.top === 'self' ? -1 : r.top, r.group || 0, r.sku || 0]) });
export function unpack(o) {
  if (!o || o.v !== 1 || !Array.isArray(o.r) || !o.r.length || o.r.length > MAX_ROWS) return null;
  let vehicle = o.c, own = null;
  if (Array.isArray(o.c)) { const [l, w, h, kg, tare] = o.c; own = { l, w, h, kg, ...(tare === undefined ? {} : { tare }) }; vehicle = 'own'; if (!ownVehicle(own)) return null; } else if (typeof vehicle !== 'string' || !Object.hasOwn(VEHICLES, vehicle)) return null;
  const rows = []; for (const q of o.r) {
    if (!Array.isArray(q)) return null; const [name, qty, l, w, h, kg, stop, flags, top, group, sku] = q, r = { name: clip(name, 60), qty, l, w, h, kg, stop, turn: !(flags & 1), ...(flags & 4 ? { tilt: true } : {}), fragile: !!(flags & 2), top: top === -1 ? 'self' : top, group: group ? clip(group, 40) : null };
    for (const k of ['qty', 'l', 'w', 'h', 'kg']) if (r[k] !== null && !inRange(k, r[k])) return null;
    if (!inRange('stop', stop) || !(top === -1 || (typeof top === 'number' && top >= 0 && top <= LIMITS.top[1]))) return null;
    if (sku) r.sku = clip(sku, 40); rows.push(r);
  }
  const places = {}; if (o.p && typeof o.p === 'object') for (const [k, x] of Object.entries(o.p).slice(0, 99)) if (inRange('stop', Number(k)) && typeof x === 'string' && x.trim()) places[Number(k)] = clip(x, 40); // names of the stops
  if (o.g !== undefined && !(typeof o.g === 'number' && o.g > 0 && o.g <= 10)) return null;
  return { title: clip(o.t, 80), rows, vehicle, own, ...(o.g ? { gap: o.g } : {}), ...(Object.keys(places).length ? { places } : {}) };
}

const pipe = async (bytes, stream, cap = Infinity) => { const out = []; let n = 0; for await (const c of read(new Blob([bytes]).stream().pipeThrough(stream))) { n += c.length; if (n > cap) throw new Error('too long'); out.push(c); } const r = new Uint8Array(n); let at = 0; for (const c of out) { r.set(c, at); at += c.length; } return r; };
async function* read(s) { const r = s.getReader(); for (;;) { const { done, value } = await r.read(); if (done) return; yield value; } }
export async function encode(load) {
  const z = await pipe(new TextEncoder().encode(JSON.stringify(pack(load))), new CompressionStream('deflate-raw')); let s = ''; for (const b of z) s += String.fromCharCode(b);
  return 'l=' + btoa(s).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}
/** '#l=...' -> load, or null when there is no readable load in it */
export async function decode(hash) {
  const m = /^#?l=([\w-]+)$/.exec(hash); if (!m) return null;
  try { const s = atob(m[1].replaceAll('-', '+').replaceAll('_', '/')); return unpack(JSON.parse(new TextDecoder().decode(await pipe(Uint8Array.from(s, (c) => c.charCodeAt(0)), new DecompressionStream('deflate-raw'), MAX_TEXT)))); } catch { return null; }
}
