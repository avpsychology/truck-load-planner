// Port of export_ops/csv_manifest.py: dirty (Turkish or English) packing-list CSV -> manifest.
// Principle kept from the original: no row disappears silently. Each one is accepted, rejected with a line number, or noted.
// Diagnostics are { code, params } pairs rendered in TR (identical to the Python tool) or EN.

// ---------------------------------------------------------------- exact decimals
const P10 = (n) => 10n ** BigInt(n);
class Dec {
  constructor(n, e) { this.n = n; this.e = e; } // n / 10^e
  static of(s) { s = String(s); const i = s.indexOf('.'); return i < 0 ? new Dec(BigInt(s), 0) : new Dec(BigInt(s.slice(0, i) + s.slice(i + 1)), s.length - i - 1); }
  mul(o) { return new Dec(this.n * o.n, this.e + o.e); }
  cmp(o) { const a = this.n * P10(o.e), b = o.n * P10(this.e); return a < b ? -1 : a > b ? 1 : 0; }
  absDiff(o) { const e = Math.max(this.e, o.e), d = this.n * P10(e - this.e) - o.n * P10(e - o.e); return new Dec(d < 0n ? -d : d, e); }
  div(o) { return ratio(this.n * P10(o.e), o.n * P10(this.e), 32); }
  quant(e) { return this.e <= e ? new Dec(this.n * P10(e - this.e), e) : ratio(this.n, P10(this.e), e); }
  isInt() { return this.n % P10(this.e) === 0n; }
  str() { let s = this.n.toString().padStart(this.e + 1, '0'); if (this.e) s = (s.slice(0, -this.e) + '.' + s.slice(-this.e)).replace(/\.?0+$/, ''); return s; }
  num() { return Number(this.str()); }
}
function ratio(a, b, e) { a *= P10(e); let q = a / b; const r = 2n * (a % b); if (r > b || (r === b && q % 2n)) q += 1n; return new Dec(q, e); } // half-even
const ZERO = new Dec(0n, 0), ONE = new Dec(1n, 0), jsonNum = (d) => d.quant(4).num();

// ---------------------------------------------------------------- vocabulary
const SEPS = [';', ',', '\t', '|'];
export const DEFAULT_VEHICLE = {
  name: 'Standart 13,60 m TIR', length_cm: 1360, width_cm: 245, height_cm: 270, payload_max_kg: 24000, tare_kg: 7200, tare_cg_x_cm: 680, kingpin_x_cm: 160, rear_bogie_x_cm: 1030,
  tractor_front_empty_kg: 4800, tractor_drive_empty_kg: 3000, kingpin_to_front_ratio: 0.22, limits_kg: { front_min: 5200, front_max: 7500, drive_max: 11500, bogie_max: 24000 }, max_lateral_cg_offset_cm: 12,
};
const units = (o) => new Map(Object.entries(o).flatMap(([v, ks]) => ks.split(' ').map((k) => [k, Dec.of(v)])));
export const LENGTH = units({ '1': 'cm santim santimetre', '0.1': 'mm milim milimetre', '100': 'm mt metre', '2.54': 'inc inch inches "' });
export const WEIGHT = units({ '1': 'kg kgs kilo kilogram', '0.001': 'g gr gram', '1000': 't tn ton' });
const COUNT = units({ '1': 'adet ad koli palet plt kutu paket pk cuval kap sandik varil bidon rulo pcs parca tane' });
const set = (s) => new Set(s.split(' '));
const FOREIGN = set('ft feet foot dm desimetre km yd yard lb lbs libre pound pounds oz ons mg kental');
const NOT_UNIT = set('net brut dis ic birim adet koli kutu palet paket tane max maks azami x en boy yukseklik basina basi her bir 1 ortalama yaklasik');
const NEG = /m[ae]z|m[ae]s[iı]n|m[ae]y[iı]n|sabit|degil|yasak|\b(not|non)\b/;
const BIG = set('m mt metre t tn ton'), YES = set('evet e var x 1 true dogru yes y ✓ ✔ olur serbest'), NO = set('hayir h yok 0 false yanlis no n - olmaz sabit');
const EMPTY = new Set(['', ...'- -- yok n/a na null none #yok #n/a hayir h 0'.split(' ')]);

const FIELD = {
  sku: ['Ürün kodu', 'SKU'], name: ['Ürün adı', 'Name'], length: ['Boy', 'Length'], width: ['En', 'Width'], height: ['Yükseklik', 'Height'], dims: ['Ölçü', 'Dimensions'],
  weight: ['Ağırlık', 'Weight'], total_weight: ['Toplam ağırlık', 'Total weight'], quantity: ['Adet', 'Quantity'], stop: ['Durak', 'Stop'], rotatable: ['Döndürülebilir', 'Rotatable'],
  not_rotatable: ['Döndürülemez', 'Not rotatable'], fragile: ['Kırılgan', 'Fragile'], not_fragile: ['Kırılgan değil', 'Not fragile'], max_stack: ['Azami istif yükü', 'Max stack load'],
  stackable: ['İstiflenebilir', 'Stackable'], not_stackable: ['İstiflenemez', 'Not stackable'], group: ['Uyumsuz grup', 'Incompatible group'], len_unit: ['Ölçü birimi', 'Length unit'], wt_unit: ['Ağırlık birimi', 'Weight unit'],
  sku_or_name: ['Ürün kodu veya Ürün adı', 'SKU or Name'],
};
const SEP_NAME = { ';': ['noktalı virgül', 'semicolon'], ',': ['virgül', 'comma'], '\t': ['sekme', 'tab'], '|': ['dikey çizgi', 'pipe'] };
const UNIT_NAME = { kg: ['kg', 'kg'], cm: ['cm', 'cm'], pcs: ['adet', 'pcs'] };

// code: [TR, EN]; helpers: f field name, n number, s separator, u unit, m nested message
const MSG = {
  nan: [(p) => `"${p.x}" sayı olarak okunamadı`, (p) => `"${p.x}" is not a readable number`],
  sepOrder: [(p) => `"${p.x}" sayısında nokta/virgül düzeni bozuk`, (p) => `"${p.x}" mixes dots and commas in an impossible way`],
  negative: [(p) => `"${p.x}" negatif olamaz`, (p) => `"${p.x}" cannot be negative`],
  notExact: [(p) => `"${p.x}" kesin bir sayı değil`, (p) => `"${p.x}" is not an exact number`],
  badUnit: [(p) => `"${p.x}" içindeki "${p.y}" bu sütun için geçerli bir birim değil`, (p) => `"${p.y}" in "${p.x}" is not a valid unit for this column`],
  notPositive: [(p) => `"${p.x}" sıfırdan büyük olmalı`, (p) => `"${p.x}" must be greater than zero`],
  yesNo: [(p) => `"${p.x}" Evet/Hayır olarak okunamadı`, (p) => `"${p.x}" is not readable as Yes/No`],
  empty: [(p, h) => `${h.f(p.a)} boş`, (p, h) => `${h.f(p.a)} is empty`],
  field: [(p, h) => `${h.f(p.a)}: ${h.m(p.m)}`, (p, h) => `${h.f(p.a)}: ${h.m(p.m)}`],
  roundsToZero: [(p, h) => `${h.f(p.a)}: "${p.x}" manifestte 0'a yuvarlanıyor; birim hatalı olabilir`, (p, h) => `${h.f(p.a)}: "${p.x}" rounds to 0; the unit may be wrong`],
  ambiguous: [(p, h) => `${h.f(p.a)}: "${p.x}" iki türlü okunabilir; ${h.n(p.v)} ${h.u(p.u)} olarak alındı, teyit edin`, (p, h) => `${h.f(p.a)}: "${p.x}" can be read two ways; taken as ${h.n(p.v)} ${h.u(p.u)}, please confirm`],
  unknownUnit: [(p, h) => `${h.f(p.a)}: "${p.x}" tanınmadı`, (p, h) => `${h.f(p.a)}: "${p.x}" not recognised`],
  noHeader: [() => 'Başlık satırı bulunamadı. Boy, En, Yükseklik, Ağırlık ve Adet gibi sütun başlıkları içeren bir satır gerekli.', () => 'No header row found. A row with column titles such as Length, Width, Height, Weight and Quantity is required.'],
  missingCols: [(p, h) => `Başlık satırında (satır ${p.no}) zorunlu sütun eksik: ${p.f.map(h.f).join(', ')}. Görülen başlıklar: ${p.seen}`, (p, h) => `Header row (line ${p.no}) lacks required columns: ${p.f.map(h.f).join(', ')}. Titles seen: ${p.seen}`],
  preamble: [(p) => `başlıktan önceki metin atlandı: "${p.x}"`, (p) => `text before the header skipped: "${p.x}"`],
  header: [(p, h) => `başlık satırı; ayırıcı ${h.s(p.sep)}; eşleşen sütunlar: ${p.map.map(([b, a]) => `${b}→${h.f(a)}`).join(', ')}`, (p, h) => `header row; separator ${h.s(p.sep)}; matched columns: ${p.map.map(([b, a]) => `${b}→${h.f(a)}`).join(', ')}`],
  unusedCols: [(p) => `tanınmayan sütunlar manifeste alınmadı: ${p.x}`, (p) => `unrecognised columns ignored: ${p.x}`],
  otherSep: [(p, h) => `bu satırın ayırıcısı farklı (${h.s(p.sep)}); ona göre okundu`, (p, h) => `this row uses another separator (${h.s(p.sep)}); read accordingly`],
  thousands: [(p, h) => `${h.f(p.a)}: "${p.x}" gibi noktalı üçlü gruplar binlik ayırıcı sayıldı (ör. ${h.n(p.v)})`, (p, h) => `${h.f(p.a)}: dotted groups such as "${p.x}" read as thousands (e.g. ${h.n(p.v)})`],
  foreignUnit: [(p) => `Başlık "${p.h}" (satır ${p.no}): "${p.x}" birimi desteklenmiyor; sütunu ${p.b} birimine çevirin`, (p) => `Header "${p.h}" (line ${p.no}): unit "${p.x}" is not supported; convert the column to ${p.b}`],
  assumedUnit: [(p) => `başlık "${p.h}": "${p.x}" birim olarak tanınmadı; ${p.b} varsayıldı, teyit edin`, (p) => `header "${p.h}": "${p.x}" is not a known unit; ${p.b} assumed, please confirm`],
  noQty: [() => 'Adet sütunu yok; her satır 1 adet sayıldı.', () => 'No quantity column; every row counted as 1 piece.'],
  noStop: [() => 'Durak sütunu yok; tüm yük tek durak (1) sayıldı.', () => 'No stop column; the whole load treated as a single stop (1).'],
  noRot: [() => 'Döndürülebilir sütunu yok; tüm ürünler yatayda çevrilebilir sayıldı.', () => 'No rotatable column; all items assumed to turn horizontally.'],
  noFrag: [() => 'Kırılgan sütunu yok; hiçbir ürün kırılgan işaretlenmedi.', () => 'No fragile column; no item marked fragile.'],
  noStack: [() => 'Azami istif yükü sütunu yok; güvenli tarafta kalmak için 0 kg (üstüne yük konmaz) alındı.', () => 'No max stack load column; 0 kg assumed to stay on the safe side (nothing goes on top).'],
  emptyStack: [() => 'azami istif yükü boş; güvenli tarafta kalmak için 0 kg (üstüne yük konmaz) alındı.', () => 'max stack load empty; 0 kg assumed to stay on the safe side (nothing goes on top).'],
  repeatHeader: [() => 'tekrarlanan başlık satırı atlandı', () => 'repeated header row skipped'],
  totalRow: [(p) => `toplam satırı atlandı: "${p.x}"`, (p) => `total row skipped: "${p.x}"`],
  shifted: [(p) => `${p.n} sütun bekleniyordu, ${p.k} bulundu. Ondalık virgül ayırıcıyla karışmış olabilir; sayıyı tırnak içine alın ("120,5") veya noktalı virgülle ayırın`, (p) => `expected ${p.n} columns, found ${p.k}. A decimal comma may have been taken for a separator; quote the number ("120,5") or use semicolons`],
  fewCells: [(p) => `${p.n} sütun bekleniyordu, ${p.k} bulundu; eksik hücreler boş sayıldı, teyit edin`, (p) => `expected ${p.n} columns, found ${p.k}; missing cells treated as empty, please confirm`],
  moreCells: [(p) => `${p.n} sütun bekleniyordu, ${p.k} bulundu; sondaki boş hücreler atlandı, teyit edin`, (p) => `expected ${p.n} columns, found ${p.k}; trailing empty cells dropped, please confirm`],
  hiddenShift: [(p, h) => `${h.f(p.a)}: "${p.x}" sayı; ondalık virgül satırı kaydırmış olabilir, ağırlık, adet ve durağı teyit edin`, (p, h) => `${h.f(p.a)}: "${p.x}" is a number; a decimal comma may have shifted the row, check weight, quantity and stop`],
  noId: [() => 'Ürün kodu ve ürün adı boş', () => 'both SKU and name are empty'],
  madeSku: [(p) => `ürün kodu boş; "${p.x}" kodu verildi`, (p) => `SKU empty; assigned "${p.x}"`],
  qtyInt: [(p) => `Adet: "${p.x}" tam sayı değil`, (p) => `Quantity: "${p.x}" is not a whole number`],
  badStop: [(p) => `Durak: "${p.x}" boşaltma sırası (1, 2, 3…) olarak okunamadı`, (p) => `Stop: "${p.x}" is not an unloading order (1, 2, 3…)`],
  tiny: [(p, h) => `${h.f(p.a)} ${h.n(p.v)} cm çok küçük görünüyor; birim metre olabilir mi?`, (p, h) => `${h.f(p.a)} ${h.n(p.v)} cm looks very small; could the unit be metres?`],
  kgZero: [() => "Ağırlık: kutu başına değer manifestte 0 kg'a yuvarlanıyor", () => 'Weight: the per-box value rounds to 0 kg'],
  tooHeavy: [(p, h) => `Ağırlık: ${h.n(p.v)} kg tek başına araç kapasitesini (${h.n(p.c)} kg) aşıyor`, (p, h) => `Weight: ${h.n(p.v)} kg alone exceeds the truck payload (${h.n(p.c)} kg)`],
  dimsFormat: [(p) => `Ölçü: "${p.x}" Boy x En x Yükseklik biçiminde değil`, (p) => `Dimensions: "${p.x}" is not in Length x Width x Height form`],
  totalMismatch: [(p, h) => `toplam ağırlık tutmuyor: ${h.n(p.q)} adet × ${h.n(p.kg)} kg = ${h.n(p.t)} kg, listede ${h.n(p.l)} kg. Birim ağırlık esas alındı, teyit edin`, (p, h) => `total weight does not add up: ${h.n(p.q)} pcs × ${h.n(p.kg)} kg = ${h.n(p.t)} kg, list says ${h.n(p.l)} kg. Unit weight used, please confirm`],
  fromTotal: [(p, h) => `birim ağırlık yok; toplam ${h.n(p.t)} kg / ${h.n(p.q)} adet = ${h.n(p.kg)} kg alındı`, (p, h) => `no unit weight; total ${h.n(p.t)} kg / ${h.n(p.q)} pcs = ${h.n(p.kg)} kg used`],
  wontFit: [(p, h) => `${h.n(p.l)}×${h.n(p.w)}×${h.n(p.h)} cm ölçüsü araca (${p.L}×${p.W}×${p.H} cm) sığmıyor; birim hatalı olabilir`, (p, h) => `${h.n(p.l)}×${h.n(p.w)}×${h.n(p.h)} cm does not fit the trailer (${p.L}×${p.W}×${p.H} cm); the unit may be wrong`],
  merged: [(p) => `"${p.x}" satır ${p.no} ile aynı; adetler toplandı (${p.q}). Mükerrer kayıtsa düzeltin`, (p) => `"${p.x}" is identical to line ${p.no}; quantities added (${p.q}). Fix it if this is a duplicate`],
  renamed: [(p) => `"${p.x}" kodu satır ${p.no}'de farklı özelliklerle geçiyor; bu satıra "${p.y}" kodu verildi`, (p) => `"${p.x}" appears on line ${p.no} with other properties; this row was renamed "${p.y}"`],
  noRows: [() => 'Geçerli satır kalmadı; plan üretilmedi.', () => 'No valid row left; no plan was produced.'],
};
export function render(msg, lang) {
  const i = lang === 'tr' ? 0 : 1;
  const h = { f: (a) => FIELD[a][i], s: (x) => SEP_NAME[x][i], u: (x) => UNIT_NAME[x][i], m: (x) => render(x, lang),
    n: (d) => { let [a, b] = d.str().split('.'); a = a.replace(/\B(?=(\d{3})+$)/g, i ? ',' : '.'); return b ? a + (i ? '.' : ',') + b : a; } };
  return MSG[msg.code][i](msg.p || {}, h);
}
export class CsvError extends Error { constructor(code, p) { super(code); this.msg = { code, p }; } }
const M = (code, p) => ({ code, p });

// ---------------------------------------------------------------- text and numbers
export function fold(s) {
  s = s.replace(/[İIı]/g, 'i').toLowerCase().normalize('NFKD').replace(/\p{M}/gu, '');
  return s.replace(/\s+/g, ' ').trim();
}
const clean = (s) => s.replace(/[\ufeff\u200b]/g, '').replace(/\s+/g, ' ').trim();

function decimal(raw, big) { // -> [Dec, null | 'thousands' | 'decimal']; Turkish reading first: comma decimal, dotted triples thousands
  let s = raw.trim();
  if (/^\d{1,3}([ ']\d{3})+([.,]\d+)?$/.test(s)) s = s.replace(/[ ']/g, '');
  if (!/^\d[\d.,]*$/.test(s) || /[.,]$/.test(s)) throw new CsvError('nan', { x: raw });
  if (s.includes(',') && s.includes('.')) {
    const c = Math.max(s.lastIndexOf(','), s.lastIndexOf('.')), int = s.slice(0, c), k = s[c] === ',' ? '.' : ',';
    if (!(k === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/).test(int)) throw new CsvError('sepOrder', { x: raw });
    return [Dec.of(int.replaceAll(k, '') + '.' + s.slice(c + 1)), null];
  }
  for (const k of ',.') if (s.split(k).length > 2) {
    if (!(k === '.' ? /^\d{1,3}(\.\d{3})+$/ : /^\d{1,3}(,\d{3})+$/).test(s)) throw new CsvError('sepOrder', { x: raw });
    return [Dec.of(s.replaceAll(k, '')), null];
  }
  const triple = /^[1-9]\d{0,2}[.,]\d{3}$/.test(s);
  if (s.includes('.') && triple) return big ? [Dec.of(s), 'decimal'] : [Dec.of(s.replace('.', '')), 'thousands'];
  return [Dec.of(s.replace(',', '.')), triple && !big ? 'decimal' : null];
}
export function measured(raw, table, dflt) {
  const s = clean(raw), m = /^([^\d+\-]*)([+\-−]?)\s*(\d[\d.,' ]*?)\s*([^\d\s.,'][^\d]*)?$/.exec(s);
  if (!m) throw new CsvError('nan', { x: s });
  const pre = m[1].trim(), post = (m[4] || '').trim();
  if (m[2] === '-' || m[2] === '−') throw new CsvError('negative', { x: s });
  if (pre && post) throw new CsvError('nan', { x: s });
  let unit = fold(pre || post).replace(/^[.:() ]+|[.:() ]+$/g, '');
  if (pre && !table.has(unit)) throw new CsvError('notExact', { x: s });
  if (unit && !table.has(unit)) throw new CsvError('badUnit', { x: s, y: pre || post });
  unit = unit || dflt;
  const [v, note] = decimal(m[3], BIG.has(unit));
  if (v.n <= 0n) throw new CsvError('notPositive', { x: s });
  return [v.mul(table.get(unit)), note];
}
function yesNo(raw) {
  const s = fold(clean(raw)).replace(/^\.+|\.+$/g, '');
  if (YES.has(s)) return true; if (NO.has(s)) return false; throw new CsvError('yesNo', { x: clean(raw) });
}

// ---------------------------------------------------------------- headers
export function recognise(title) { // -> [field, priority, unit, order] | null
  const s = fold(title); if (!s) return null;
  const w = s.match(/[a-z0-9]+/g) || [], k = new Set(w), any = (...xs) => xs.some((x) => k.has(x)), has = (...xs) => xs.some((x) => s.includes(x));
  let len = w.find((x) => LENGTH.has(x)) || null; const wt = w.find((x) => WEIGHT.has(x) && x !== 't') || null, wtu = wt || (k.has('t') ? 't' : null);
  if (!len && /["″”]/.test(s)) len = '"';
  const R = (f, pr = 5, unit = null, order = null) => [f, pr, unit, order];
  if (any('musteri', 'siparis', 'irsaliye', 'fatura', 'firma', 'tarih', 'tarihi', 'hacim', 'hacmi', 'desi', 'm3', 'adres', 'adresi', 'telefon', 'fiyat', 'tutar', 'ici', 'icindeki')) return null;
  if (has('uyumsuz', 'tehlike', 'ayrim grub', 'yuk grubu', 'incompatible') || k.has('adr')) return R('group');
  if (has('istif', 'ust yuk', 'ustune', 'uzerine', 'stack')) {
    if (has('istiflen', 'stackable')) return R(NEG.test(s) ? 'not_stackable' : 'stackable');
    if (any('kat', 'kati', 'adet', 'adedi', 'sayisi')) return null;
    return R('max_stack', 5, wtu);
  }
  if (has('kirilgan', 'kirilabil', 'kirilacak', 'kirilir', 'kirilmaz', 'hassas', 'fragile')) return R(NEG.test(s) ? 'not_fragile' : 'fragile');
  if (has('dondur', 'doner', 'donebil', 'donemez', 'donmez', 'cevril', 'cevir', 'rotat') || any('yon', 'yonu')) return R(NEG.test(s) ? 'not_rotatable' : 'rotatable');
  if (has('birim') && has('olcu', 'boyut', 'ebat', 'uzunluk')) return R('len_unit');
  if (has('agirlik birim')) return R('wt_unit');
  const L = { b: 'length', l: 'length', u: 'length', e: 'width', w: 'width', g: 'width', y: 'height', h: 'height' };
  const sh = /\b([ebglwyhu]) ?[x*×/] ?([ebglwyhu]) ?[x*×/] ?([ebglwyhu])\b/.exec(s), at = {};
  w.forEach((x, i) => { for (const [f, ns] of [['length', ['boy', 'uzunluk']], ['width', ['en', 'genislik']], ['height', ['yukseklik', 'yuk', 'yuks']]]) if (ns.includes(x) && !(f in at)) at[f] = i; });
  if (sh) { const o = sh.slice(1).map((c) => L[c]); if (new Set(o).size === 3) return R('dims', 5, len, o); }
  if (Object.keys(at).length === 3) return R('dims', 5, len, Object.keys(at).sort((a, b) => at[a] - at[b]));
  if (has('olcu', 'ebat', 'boyut', 'dimension')) return R('dims', 5, len);
  if (any('boy', 'boyu', 'uzunluk', 'uzunlugu', 'derinlik', 'length')) return R('length', 5, len);
  if (any('en', 'eni', 'genislik', 'genisligi', 'width')) return R('width', 5, len);
  if (any('yukseklik', 'yuksekligi', 'yuks', 'height') || (k.has('yuk') && (len || k.size === 1))) return R('height', 5, len);
  if (has('agirlik', 'agirlig', 'weight') || any('kilo', 'kilosu', 'brut', 'net') || wt)
    return R(k.has('total') || w.some((x) => x.startsWith('toplam')) || /\btop\./.test(s) ? 'total_weight' : 'weight', any('brut', 'gross') ? 7 : k.has('net') ? 3 : 5, wtu);
  if (any('adet', 'adedi', 'miktar', 'miktari', 'sayisi', 'qty', 'quantity')) return R('quantity');
  if (!any('adi', 'ad', 'il', 'sehir') && (any('durak', 'duragi', 'stop') || (has('bosaltma', 'teslim', 'indirme', 'ugrama') && any('sira', 'sirasi', 'no', 'noktasi')))) return R('stop');
  if (any('kod', 'kodu', 'sku', 'barkod', 'referans', 'ref') || (any('stok', 'urun', 'malzeme', 'parca', 'kalem') && any('no', 'numarasi'))) return R('sku', k.has('barkod') ? 3 : 5);
  if (any('adi', 'ad', 'isim', 'ismi', 'name')) return R('name', 7);
  if (has('aciklama', 'tanim', 'cins', 'description') || any('urun', 'malzeme', 'mal')) return R('name');
  return null;
}
function unitProblem(title) {
  const s = fold(title);
  for (const x of s.match(/[a-z0-9]+/g) || []) if (FOREIGN.has(x)) return [true, x];
  for (const [, part] of s.matchAll(/[(\[]([^)\]]*)[)\]]/g)) {
    const w = part.match(/[^\s/.,;:*×-]+/g) || [];
    if (w.length && !w.some((x) => LENGTH.has(x) || WEIGHT.has(x)) && w.some((x) => !NOT_UNIT.has(x))) return [false, part.trim()];
  }
  return null;
}
function matchColumns(cells) {
  const m = new Map();
  cells.forEach((h, i) => { const t = recognise(h); if (t && (!m.has(t[0]) || t[1] > m.get(t[0]).pr)) m.set(t[0], { i, unit: t[2], order: t[3], pr: t[1] }); });
  return m;
}

// ---------------------------------------------------------------- rows
export function decode(bytes) {
  const b = new Uint8Array(bytes);
  if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(b);
  if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(b);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { return new TextDecoder('windows-1254').decode(b); }
}
function split(line, sep, raw = false) { // csv.reader semantics with skipinitialspace
  if (line === '') return [];
  const out = []; let i = 0;
  for (;;) {
    let f = ''; while (line[i] === ' ') i++;
    if (!raw && line[i] === '"') {
      for (i++; i < line.length; i++) { if (line[i] !== '"') f += line[i]; else if (line[i + 1] === '"') { f += '"'; i++; } else { i++; break; } }
    }
    while (i < line.length && line[i] !== sep) f += line[i++];
    out.push(f);
    if (i >= line.length) return out;
    i++;
  }
}
const quotes = (s) => s.split('"').length - 1;
function* records(lines, sep, start = 0, expected = null) {
  const esc = sep === '|' ? '\\|' : sep, open = new RegExp(`(^|${esc})\\s*"`);
  for (let i = start; i < lines.length;) {
    const line = lines[i]; let last = i, cells;
    if (!(quotes(line) % 2 === 1 && open.test(line))) cells = split(line, sep);
    else {
      cells = split(line, sep, true);
      if (expected === null || cells.length !== expected) for (let j = i + 1; j < Math.min(i + 6, lines.length); j++) {
        const part = lines.slice(i, j + 1).join('\n');
        if (quotes(part) % 2 === 0) { const c = split(part, sep); if (expected === null || c.length === expected) { cells = c; last = j; } break; }
      }
    }
    if (expected > 1 && cells.length === 1 && cells[0].includes(sep)) cells = split(cells[0], sep);
    yield [i + 1, last + 1, cells.map(clean)]; i = last + 1;
  }
}
function findHeader(lines) {
  let best = null;
  for (const sep of SEPS) {
    let n = 0;
    for (const [first, last, cells] of records(lines, sep)) { if (n++ >= 40) break; const cols = matchColumns(cells); if (cols.size >= 2 && (!best || cols.size > best.cols.size)) best = { sep, first, last, cells, cols }; }
  }
  return best;
}

class Converter {
  constructor(vehicle) { this.vehicle = vehicle; this.errors = []; this.warnings = []; this.infos = []; this.items = []; this.blank = 0; this.rows = 0; this.groups = new Map(); this.dotDecimal = new Set(); this.thousands = new Map(); this.verbal = new Set(); }
  warn(no, code, p) { this.warnings.push({ no, ...M(code, p) }); }
  cell(r, f) { const c = this.cols.get(f); return c && c.i < r.length ? r[c.i] : ''; }
  measure(r, no, f, table, dflt, raw = null) {
    raw = raw === null ? this.cell(r, f) : raw;
    if (['', '-'].includes(fold(raw))) throw new CsvError('empty', { a: f });
    let v, note;
    try { [v, note] = measured(raw, table, dflt); } catch (e) { if (e instanceof CsvError) throw new CsvError('field', { a: f, m: e.msg }); throw e; }
    if (jsonNum(v) <= 0) throw new CsvError('roundsToZero', { a: f, x: raw });
    if (note === 'thousands' && !this.dotDecimal.has(f) && !this.thousands.has(f)) this.thousands.set(f, [no, raw, v]);
    if (note === 'decimal' || (note === 'thousands' && this.dotDecimal.has(f))) this.warn(no, 'ambiguous', { a: f, x: raw, v, u: table === WEIGHT ? 'kg' : table === LENGTH ? 'cm' : 'pcs' });
    return v;
  }
  rowUnit(r, f, table, colUnit, base) {
    const raw = fold(this.cell(r, f)).replace(/^[. ]+|[. ]+$/g, ''); if (!raw) return colUnit || base;
    if (!table.has(raw)) throw new CsvError('unknownUnit', { a: f, x: this.cell(r, f) }); return raw;
  }
  convert(text) {
    const lines = text.split(/\r\n|\n|\r/); if (!lines.at(-1)) lines.pop();
    const h = findHeader(lines); if (!h) throw new CsvError('noHeader');
    const { sep, first, last, cells: head } = h, cols = this.cols = h.cols;
    const miss = cols.has('dims') ? [] : ['length', 'width', 'height'].filter((a) => !cols.has(a));
    if (!cols.has('weight') && !cols.has('total_weight')) miss.push('weight');
    if (!cols.has('sku') && !cols.has('name')) miss.push('sku_or_name');
    if (miss.length) throw new CsvError('missingCols', { no: first, f: miss, seen: head.filter(Boolean).join(' | ') });
    for (const [no, , c] of records(lines.slice(0, first - 1), sep)) if (c.some(Boolean)) this.infos.push({ no, ...M('preamble', { x: c.filter(Boolean).join(' ') }) }); else this.blank++;
    this.infos.push({ no: first, ...M('header', { sep, map: [...cols].map(([a, c]) => [head[c.i], a]) }) });
    const used = new Set([...cols.values()].map((c) => c.i)), idle = head.filter((b, i) => b && !used.has(i));
    if (idle.length) this.warn(first, 'unusedCols', { x: idle.join(', ') });
    if (!cols.has('quantity')) this.warn(null, 'noQty'); if (!cols.has('stop')) this.warn(null, 'noStop');
    if (!cols.has('rotatable') && !cols.has('not_rotatable')) this.warn(null, 'noRot');
    if (!cols.has('fragile') && !cols.has('not_fragile')) this.warn(null, 'noFrag');
    if (!cols.has('max_stack')) this.warn(null, 'noStack');
    for (const a of ['length', 'width', 'height', 'dims', 'weight', 'total_weight', 'max_stack']) {
      const c = cols.get(a); if (!c || c.unit) continue;
      const pr = unitProblem(head[c.i]); if (!pr) continue;
      const b = ['weight', 'total_weight', 'max_stack'].includes(a) ? 'kg' : 'cm';
      if (pr[0]) throw new CsvError('foreignUnit', { h: head[c.i], no: first, x: pr[1], b });
      this.warn(first, 'assumedUnit', { h: head[c.i], x: pr[1], b });
    }
    this.sep = sep; const n = head.length, rec = [];
    for (let [no, , c] of records(lines, sep, last, n)) {
      if (!c.some(Boolean)) { this.blank++; continue; }
      if (c.length === 1 && n > 1) for (const o of SEPS) { const t = split(lines[no - 1], o).map(clean); if (o !== sep && t.length === n) { c = t; this.infos.push({ no, ...M('otherSep', { sep: o }) }); break; } }
      rec.push([no, c]);
    }
    const proof = /^(?:\d+\.(?:\d{1,2}|\d{4,})|0+\.\d+)(?!\d|[.,])/; // "420.5" / "0.850": dots are decimals in this column
    for (const a of ['length', 'width', 'height', 'weight', 'total_weight', 'max_stack', 'quantity']) if (rec.some(([, r]) => proof.test(this.cell(r, a)))) this.dotDecimal.add(a);
    if (rec.some(([, r]) => this.cell(r, 'dims').split(/[xX×*/]/).some((p) => proof.test(p.trim())))) for (const a of ['length', 'width', 'height']) this.dotDecimal.add(a);
    for (const a of ['rotatable', 'not_rotatable', 'fragile', 'not_fragile', 'stackable', 'not_stackable']) if (rec.some(([, r]) => this.cell(r, a) && !/^\d+$/.test(this.cell(r, a)))) this.verbal.add(a);
    for (const [no, r] of rec) this.row(no, r, n, head);
    for (const [a, [no, x, v]] of this.thousands) this.infos.push({ no, ...M('thousands', { a, x, v }) });
    this.duplicates();
  }
  row(no, r, n, head) {
    const full = r.filter(Boolean);
    if (r.length === head.length && r.every((x, i) => fold(x) === fold(head[i]))) { this.infos.push({ no, ...M('repeatHeader') }); return; }
    if (/^(genel |ara )?(toplam|total)\b/.test(fold(full[0])) && !['length', 'width', 'height', 'dims'].some((a) => this.cell(r, a))) { this.infos.push({ no, ...M('totalRow', { x: full.join(' ') }) }); return; }
    this.rows++;
    const label = this.cell(r, 'sku') || this.cell(r, 'name');
    if (r.slice(n).some(Boolean) || (r.length > n && this.sep === ',')) { this.errors.push({ no, label, list: [M('shifted', { n, k: r.length })] }); return; }
    const mark = this.warnings.length;
    if (r.length !== n) this.warn(no, r.length < n ? 'fewCells' : 'moreCells', { n, k: r.length });
    if (this.sep === ',') for (const a of ['group', ...[...this.verbal].sort()]) if (/^\d+$/.test(this.cell(r, a))) this.warn(no, 'hiddenShift', { a, x: this.cell(r, a) });
    const [item, errs] = this.item(no, r);
    if (errs.length) { this.warnings.length = mark; this.errors.push({ no, label, list: errs }); } else this.items.push([no, item]);
  }
  item(no, r) {
    const errs = [], attempt = (f) => { try { return f(); } catch (e) { if (!(e instanceof CsvError)) throw e; errs.push(e.msg); return null; } };
    let sku = this.cell(r, 'sku'); const name = this.cell(r, 'name');
    if (!sku && !name) errs.push(M('noId')); else if (!sku) { sku = `SATIR-${String(no).padStart(3, '0')}`; this.warn(no, 'madeSku', { x: sku }); }
    const dims = attempt(() => this.dims(no, r, errs)) || {};
    let qty = ONE;
    if (this.cols.has('quantity')) { qty = attempt(() => this.measure(r, no, 'quantity', COUNT, 'adet')); if (qty && !qty.isInt()) { errs.push(M('qtyInt', { x: this.cell(r, 'quantity') })); qty = null; } }
    const kg = attempt(() => this.weight(no, r, qty));
    let stop = 1;
    if (this.cols.has('stop')) {
      const raw = this.cell(r, 'stop'), m = /^(?:durak|d|stop)?[ .:\-#]*(\d+)(?:[.,]0+)?[ .]*(?:durak)?$/.exec(fold(raw));
      if (!raw) errs.push(M('empty', { a: 'stop' })); else if (!m || Number(m[1]) < 1) errs.push(M('badStop', { x: raw })); else stop = Number(m[1]);
    }
    const flag = (a, inv, d) => attempt(() => (this.cell(r, a) ? yesNo(this.cell(r, a)) : this.cell(r, inv) ? !yesNo(this.cell(r, inv)) : d));
    const rot = flag('rotatable', 'not_rotatable', true), frag = flag('fragile', 'not_fragile', false), stk = flag('stackable', 'not_stackable', true);
    const raw = this.cell(r, 'max_stack'); let cap = ZERO;
    if (stk !== false && !['0', 'yok', '0 kg', '0,0'].includes(fold(raw))) {
      if (!['', '-'].includes(fold(raw))) cap = attempt(() => this.measure(r, no, 'max_stack', WEIGHT, this.cols.get('max_stack').unit || 'kg'));
      else if (this.cols.has('max_stack') && !frag) this.warn(no, 'emptyStack');
    }
    let group = this.cell(r, 'group'); const gk = fold(group);
    if (EMPTY.has(gk)) group = null; else { if (!this.groups.has(gk)) this.groups.set(gk, group); group = this.groups.get(gk); }
    const V = this.vehicle; // null: size and payload are checked later, against whichever vehicle is chosen
    if (Object.keys(dims).length === 3) {
      const { length: l, width: w, height: h } = dims, le = (a, b) => a.cmp(b) <= 0, L = V && Dec.of(V.length_cm), W = V && Dec.of(V.width_cm);
      if (V && (!le(h, Dec.of(V.height_cm)) || !((le(l, L) && le(w, W)) || (rot !== false && le(w, L) && le(l, W))))) errs.push(M('wontFit', { l, w, h, L: V.length_cm, W: V.width_cm, H: V.height_cm }));
      for (const a in dims) if (dims[a].cmp(Dec.of(5)) < 0) this.warn(no, 'tiny', { a, v: dims[a] });
    }
    if (kg && jsonNum(kg) <= 0) errs.push(M('kgZero'));
    if (V && kg && kg.cmp(Dec.of(V.payload_max_kg)) > 0) errs.push(M('tooHeavy', { v: kg, c: Dec.of(V.payload_max_kg) }));
    if (errs.length) return [null, errs];
    return [{ sku, name: name || sku, length_cm: jsonNum(dims.length), width_cm: jsonNum(dims.width), height_cm: jsonNum(dims.height), weight_kg: jsonNum(kg), quantity: qty.num(), stop,
      rotatable_xy: rot, fragile: frag, max_stack_load_kg: cap.num(), incompatible_group: group }, []];
  }
  dims(no, r, errs) {
    const sep = ['length', 'width', 'height'].filter((a) => this.cols.has(a)), raw = this.cell(r, 'dims'), out = {}; let cells;
    if (this.cols.has('dims') && (raw || sep.length < 3)) {
      const c = this.cols.get('dims'), parts = raw.split(/[xX×*/]/).map((p) => p.trim());
      if (parts.length !== 3) throw new CsvError('dimsFormat', { x: raw });
      const tail = /[\p{L}]+\.?$/u.exec(parts[2]); let unit = this.rowUnit(r, 'len_unit', LENGTH, c.unit, 'cm');
      if (tail) { const t = fold(tail[0]).replace(/^\.+|\.+$/g, ''); if (LENGTH.has(t)) unit = t; }
      cells = (c.order || ['length', 'width', 'height']).map((a, i) => [a, parts[i], unit]);
    } else cells = sep.map((a) => [a, null, this.rowUnit(r, 'len_unit', LENGTH, this.cols.get(a).unit, 'cm')]);
    for (const [a, p, unit] of cells) try { out[a] = this.measure(r, no, a, LENGTH, unit, p); } catch (e) { if (!(e instanceof CsvError)) throw e; errs.push(e.msg); }
    return out;
  }
  weight(no, r, qty) {
    const read = (a) => this.measure(r, no, a, WEIGHT, this.rowUnit(r, 'wt_unit', WEIGHT, this.cols.get(a).unit, 'kg')), hasTotal = !!this.cell(r, 'total_weight');
    if (this.cell(r, 'weight') || !hasTotal) {
      const a = this.cols.has('weight') ? 'weight' : 'total_weight', kg = read(a);
      if (hasTotal && a === 'weight' && qty) {
        const l = read('total_weight'), t = kg.mul(qty), tol = l.mul(Dec.of('0.01'));
        if (l.absDiff(t).cmp(tol.cmp(ONE) > 0 ? tol : ONE) > 0) this.warn(no, 'totalMismatch', { q: qty, kg, t, l });
      }
      return kg;
    }
    const t = read('total_weight'); if (!qty) return null;
    const kg = t.div(qty); this.warn(no, 'fromTotal', { t, q: qty, kg: kg.quant(4) }); return kg;
  }
  duplicates() { // plan boxes are named SKU#n, so each SKU must be a single line
    const out = [], seen = new Map(), codes = new Set(this.items.map(([, it]) => it.sku)), same = (a, b) => Object.keys(a).every((k) => ['sku', 'quantity', 'name'].includes(k) || a[k] === b[k]);
    for (const [no, it] of this.items) {
      const sku = it.sku, prev = (seen.get(sku) || []).find(([, x]) => same(x, it));
      if (prev) { prev[1].quantity += it.quantity; this.warn(no, 'merged', { x: sku, no: prev[0], q: prev[1].quantity }); continue; }
      if (seen.has(sku)) {
        const base = `${sku}-D${it.stop}`; let y = base; for (let i = 2; codes.has(y); i++) y = `${base}-${i}`;
        it.sku = y; codes.add(y); this.warn(no, 'renamed', { x: sku, no: seen.get(sku)[0][0], y });
      }
      if (!seen.has(sku)) seen.set(sku, []); seen.get(sku).push([no, it]); out.push([no, it]);
    }
    this.items = out;
  }
}

/** -> { manifest | null, errors, warnings, infos, rows, blank }; throws CsvError when the file as a whole is unreadable.
 *  Rows are held against `vehicle` (the contract trailer unless told otherwise); null skips that, for callers that check each row against the vehicle in use. */
export function csvToManifest(text, scenarioId, freight = 4200, vehicle = DEFAULT_VEHICLE) {
  const c = new Converter(vehicle); c.convert(text);
  const items = c.items.map(([, it]) => it), by = (a, b) => (a.no || 0) - (b.no || 0);
  return { errors: c.errors, warnings: c.warnings.sort(by), infos: c.infos.sort(by), rows: c.rows, blank: c.blank,
    manifest: items.length ? { scenario_id: scenarioId, freight_cost_per_truck_eur: freight, vehicle: vehicle || DEFAULT_VEHICLE, stops: [...new Set(items.map((i) => i.stop))].sort((a, b) => a - b), items } : null };
}
