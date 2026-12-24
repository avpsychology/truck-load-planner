(function () {
  const $ = (s) => document.querySelector(s), H = window.Hesap;
  const RENK = ['#4F83F1', '#D9639B', '#8C6CF0', '#1FA3A3', '#C47F45', '#5B9BD0']; // renk körlüğü ayrımı doğrulanmış sıra
  const sayi = (v, o = 0) => v.toLocaleString('tr-TR', { minimumFractionDigits: 0, maximumFractionDigits: o });
  const metre = (cm) => (cm / 100).toLocaleString('tr-TR', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' m';
  const kacis = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const IKON = { guvenli: 'M3 6.500 5.200 8.700 9.500 3.800', uyari: 'M6 2.500V6.800M6 9.500V9.600', asim: 'M3 3 9 9M9 3 3 9' };
  const DURUM = { guvenli: 'Güvenli', uyari: 'Uyarı', asim: 'Aşım' };

  const S = { manifest: null, plan: null, v: null, araclar: [], a: 0, adim: 0, saydam: false, katman: 0, uzerinde: null, secili: null, zam: 0, bekleyen: null };
  const arac = () => S.araclar[S.a];
  let sahne = null;

  const renk = (stop) => { const i = S.duraklar.indexOf(stop); return RENK[(i < 0 ? 0 : i) % RENK.length]; };

  // ---------- veri ----------
  function yukle(manifest, plan) {
    const hata = H.planDenetle(plan); if (hata) { mesaj(hata, 'asim'); return false; }
    dur();
    S.manifest = manifest; S.plan = plan; S.v = H.aracProfili(manifest);
    S.araclar = plan.trucks.map((t) => H.aracHazirla(t, manifest));
    S.araclar.forEach((t) => { t.son = H.kantar(t.koliler, t.koliler.length, S.v); });
    S.duraklar = [...new Set([...(manifest.stops || []), ...S.araclar.flatMap((t) => t.koliler.map((k) => k.stop))])].sort((a, b) => a - b);
    const istenen = manifest.items.reduce((t, i) => t + (+i.quantity || 0), 0), yerlesen = S.araclar.reduce((t, a) => t + a.koliler.length, 0);
    S.eksik = Math.max(istenen - yerlesen, Array.isArray(plan.unplaced) ? plan.unplaced.length : 0);
    const navlun = +manifest.freight_cost_per_truck_eur;
    $('#senaryo').textContent = `${manifest.scenario_id || 'Adsız senaryo'}\n${S.araclar.length} TIR` + (navlun ? ` · ${sayi(navlun * S.araclar.length)} € navlun` : '');
    sahne?.aracKur(S.v);
    aracSec(0, true);
    return true;
  }

  function aracSec(i, ilk) {
    dur(); S.a = i; S.katman = 0; S.secili = S.uzerinde = null; S.adim = arac().koliler.length;
    sahne?.kolileriKur(arac().koliler, renk);
    if (ilk) sahne?.bakis('genel', true);
    $('#araclar').innerHTML = S.araclar.map((t, n) => `<button data-i="${n}" aria-pressed="${n === i}" title="Plan sonu: ${DURUM[t.son.genel]}"><i class="nokta ${t.son.genel}"></i>TIR ${kacis(t.no ?? n + 1)}</button>`).join('');
    const kt = arac().katmanSayisi;
    $('#gKatman').innerHTML = '<button data-v="0">Tümü</button>' + Array.from({ length: kt }, (_, n) => `<button data-v="${n + 1}" title="Yalnızca ${n + 1}. katman">${n + 1}</button>`).join('');
    const N = arac().koliler.length; $('#kaydir').max = N;
    // ray: her adım, o adımda yüklenen kolinin durak renginde
    const d = []; arac().koliler.forEach((k, n) => { const r = renk(k.stop), s = d[d.length - 1]; if (s && s[0] === r) s[2] = n + 1; else d.push([r, n, n + 1]); });
    const gr = N ? `linear-gradient(90deg,${d.map(([r, a, b]) => `${r} ${a / N * 100}% ${b / N * 100}%`).join(',')})` : '#334155';
    $('#rayTum').style.background = $('#rayDolu').style.background = gr;
    karar(); durakListesi(); secKarti(); tazele();
  }

  // ---------- adım ----------
  function adimaGit(n, kaydir) {
    const N = arac().koliler.length; n = Math.max(0, Math.min(N, n)); if (n === S.adim) return;
    S.adim = n; if (S.secili && S.secili.sira >= n) { S.secili = null; secKarti(); }
    S.uzerinde = null; $('#ipucu').hidden = true; tazele(kaydir);
  }
  const aralik = () => Math.max(70, Math.min(600, 24000 / Math.max(1, arac().koliler.length)));
  function dur() { clearInterval(S.zam); S.zam = 0; oynatDugmesi(); }
  function oynat() {
    if (S.zam) return dur();
    if (!arac().koliler.length) return;
    if (S.adim >= arac().koliler.length) adimaGit(0);
    const ms = aralik();
    S.zam = setInterval(() => { adimaGit(S.adim + 1, ms * .85); if (S.adim >= arac().koliler.length) dur(); }, ms); oynatDugmesi();
  }
  function oynatDugmesi() {
    $('#oynatYol').setAttribute('d', S.zam ? 'M6.500 4.500v11M13.500 4.500v11' : 'M6 3.800v12.400L16.500 10z');
    $('#oynatYol').style.strokeWidth = S.zam ? 3.4 : ''; $('#oynat').setAttribute('aria-label', S.zam ? 'Durdur' : 'Oynat');
  }

  // ---------- çizim ----------
  function sahneTazele(kaydir) { sahne?.guncelle({ adim: S.adim, saydam: S.saydam, katman: S.katman, uzerinde: S.uzerinde, secili: S.secili, kaydir }); }

  function tazele(kaydir) {
    const t = arac(), N = t.koliler.length, v = S.v, L = v.limits_kg, k = H.kantar(t.koliler, S.adim, v), son = S.adim === N;
    sahneTazele(kaydir); sahne?.kantarRengi(k.durum);
    $('#kantarAni').innerHTML = son ? 'plan sonu' : 'ara adım<i class="ucgen"></i>plan sonu';
    $('#gostergeler').innerHTML =
      dingil('Ön dingil', k.on, t.son.on, L.front_max, k.durum.on, son, L.front_min) +
      dingil('Tahrik dingili', k.tahrik, t.son.tahrik, L.drive_max, k.durum.tahrik, son) +
      dingil('Dorse üçlü dingil', k.dorse, t.son.dorse, L.bogie_max, k.durum.dorse, son) +
      yanal(k, t.son, son);
    const vh = v.length_cm * v.width_cm * v.height_cm / 1e6, m3 = k.hacim / 1e6;
    $('#kartlar').innerHTML = kart('Yük ağırlığı', sayi(k.yuk), 'kg', k.yuk / v.payload_max_kg, `%${sayi(k.yuk / v.payload_max_kg * 100, 1)} / ${sayi(v.payload_max_kg)} kg`, k.durum.yuk) +
      kart('Yük hacmi', sayi(m3, 1), 'm³', m3 / vh, `%${sayi(m3 / vh * 100, 1)} / ${sayi(vh, 1)} m³`);
    $('#adimNo').textContent = S.adim ? `Adım ${S.adim} / ${N}` : `Boş dorse / ${N} adım`;
    const s = t.koliler[S.adim - 1];
    $('#adimBilgi').textContent = s ? `${s.urun?.name || s.sku} · Durak ${s.stop} · ${s.katman}. katman · ön duvardan ${metre(s.x)}, sol duvardan ${metre(s.y)}` : 'Yüklemeyi başlatmak için oynatın';
    const kd = $('#kaydir'); kd.value = S.adim; kd.setAttribute('aria-valuetext', `Adım ${S.adim} / ${N}`);
    $('#rayDolu').style.clipPath = `inset(0 ${N ? 100 - S.adim / N * 100 : 100}% 0 0 round 4px)`;
    basili('#gGorunum', S.saydam ? 'saydam' : 'kati'); basili('#gKatman', String(S.katman));
  }
  const basili = (g, v) => document.querySelectorAll(g + ' button').forEach((b) => b.setAttribute('aria-pressed', b.dataset.v === v));

  const durumYaz = (d, metin) => `<b><svg viewBox="0 0 12 12"><path d="${IKON[d]}"/></svg>${metin || DURUM[d]}</b>`;
  function dingil(ad, d, hedef, max, durum, son, min) {
    const olcek = max * 1.15, y = (x) => Math.max(0, Math.min(100, x / olcek * 100));
    const fark = min && d < min ? `${sayi(min - d)} kg eksik` : d > max ? `${sayi(d - max)} kg aşım` : `${DURUM[durum]}, ${sayi(max - d)} kg pay`;
    return `<div class="gosterge ${durum}"><div class="gUst"><span>${ad}</span><strong>${sayi(d)}<small>kg</small></strong></div>
      <div class="bar">${min ? `<i class="yasak" style="left:0;width:${y(min)}%"></i>` : ''}<i class="yasak sag" style="left:${y(max)}%;right:0"></i><i class="dolu" style="left:0;width:${y(d)}%"></i>
      ${min ? `<i class="sinir" style="left:${y(min)}%"></i>` : ''}<i class="sinir" style="left:${y(max)}%"></i>${son ? '' : `<i class="hedef" style="left:${y(hedef)}%"></i>`}</div>
      <div class="gAlt"><span>Sınır ${min ? sayi(min) + '–' : ''}${sayi(max)} kg</span>${durumYaz(durum, fark)}</div></div>`;
  }
  function yanal(k, sonK, son) {
    const s = S.v.max_lateral_cg_offset_cm, y = (x) => Math.max(1, Math.min(99, 50 + x / (s * 1.6) * 50)), d = k.yanal, a = Math.abs(d), du = k.durum.yanal;
    return `<div class="gosterge ${du}" title="Yük ve dorse darası birlikte; dorse ortalı kabul edilir"><div class="gUst"><span>Yanal ağırlık merkezi</span><strong>${sayi(a, 1)}<small>cm ${a < .05 ? 'ortada' : d < 0 ? 'sola' : 'sağa'}</small></strong></div>
      <div class="bar"><i class="yasak" style="left:0;width:${y(-s)}%"></i><i class="yasak sag" style="left:${y(s)}%;right:0"></i><i class="orta"></i><i class="sinir" style="left:${y(-s)}%"></i><i class="sinir" style="left:${y(s)}%"></i>${son ? '' : `<i class="hedef" style="left:${y(sonK.yanal)}%"></i>`}<i class="igne" style="left:${y(d)}%"></i></div>
      <div class="gAlt"><span>Sınır ±${sayi(s, 1)} cm</span>${durumYaz(du, du === 'asim' ? `${sayi(a - s, 1)} cm aşım` : `${DURUM[du]}, ${sayi(s - a, 1)} cm pay`)}</div></div>`;
  }
  const kart = (ad, d, b, oran, alt, durum) => `<div class="kart ${durum === 'asim' ? 'asim' : ''}"><span>${ad}</span><strong>${d}<small>${b}</small></strong><div class="bar"><i class="dolu" style="left:0;width:${Math.min(100, oran * 100)}%;background:var(--d,var(--vurgu))"></i></div><span>${alt}</span></div>`;

  function karar() {
    const s = arac().son, L = S.v.limits_kg, ad = { on: 'Ön dingil', tahrik: 'Tahrik dingili', dorse: 'Dorse üçlü dingil', yanal: 'Yanal denge', yuk: 'Toplam yük' };
    const kim = (d) => Object.keys(ad).filter((a) => s.durum[a] === d).map((a, i) => i ? ad[a].toLocaleLowerCase('tr') : ad[a]).join(', ');
    let d = s.genel, b = 'Plan sonu kantarı uygun', a = 'Dingiller ve yanal denge sınır içinde.';
    if (d === 'uyari') { b = 'Kantar uygun, pay dar'; a = `${kim('uyari')} sınıra yakın.`; }
    if (d === 'asim') { b = 'Kantar uygun değil'; a = `Sınır dışında: ${kim('asim')}.`; }
    if (S.eksik) { d = 'asim'; a = `${sayi(S.eksik)} koli hiçbir araca yerleşmedi. ` + a; b = 'Plan eksik'; }
    $('#karar').className = 'karar ' + d;
    $('#karar').innerHTML = `<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="11"/><path transform="translate(4.500 4.500) scale(1.250)" d="${IKON[d]}"/></svg><strong>${b}</strong><span>${a}</span>`;
  }

  function durakListesi() {
    const m = new Map(); for (const k of arac().koliler) { const d = m.get(k.stop) || [0, 0]; d[0]++; d[1] += k.weight_kg; m.set(k.stop, d); }
    $('#duraklar').innerHTML = [...m].map(([s, [n, kg]]) => `<div class="durak"><i style="--r:${renk(s)}">${kacis(s)}</i><span>Durak ${kacis(s)}</span><span>${sayi(n)} koli</span><span>${sayi(kg)} kg</span></div>`).join('') || '<div class="durak">Bu araçta koli yok.</div>';
  }

  function bilgi(k, tam) {
    const u = k.urun, d = k.altlar.length, eksik = k.z > .01 && k.destek < .75;
    const destek = k.z <= .01 ? 'Dorse tabanında' : `%${sayi(k.destek * 100)}, ${d} koli üzerinde`;
    const cap = u ? +u.max_stack_load_kg : NaN;
    return `<header style="--r:${renk(k.stop)}"><i>${kacis(k.stop)}</i><strong>${kacis(u?.name || k.sku)}</strong>${tam ? '<button aria-label="Kapat" title="Kapat (Esc)">×</button>' : ''}<span>${kacis(tam ? k.instance_id || k.sku : k.sku)}</span></header><dl>
      <dt>Durak</dt><dd>${kacis(k.stop)}</dd><dt>Ağırlık</dt><dd>${sayi(k.weight_kg, 1)} kg</dd>
      <dt>Boyut (B×E×Y)</dt><dd>${sayi(k.dx, 1)} × ${sayi(k.dy, 1)} × ${sayi(k.dz, 1)} cm</dd>
      <dt>Alt destek</dt><dd class="${eksik ? 'kotu' : ''}">${destek}</dd>` + (tam ? `
      <dt>Üst yük (plan sonu)</dt><dd class="${k.ustYuk > cap + .01 || (u?.fragile && k.ustYuk > 0) ? 'kotu' : ''}">${u?.fragile ? (k.ustYuk > 0 ? sayi(k.ustYuk, 1) + ' kg, kırılır ürün' : 'Yok, kırılır ürün') : sayi(k.ustYuk, 1) + (isFinite(cap) ? ' / ' + sayi(cap) : '') + ' kg'}</dd>
      <dt>Yükleme adımı</dt><dd>${k.sira + 1}, ${k.katman}. katman</dd>
      <dt>Ön duvardan</dt><dd>${metre(k.x)}</dd><dt>Sol duvardan</dt><dd>${metre(k.y)}</dd><dt>Tabandan</dt><dd>${metre(k.z)}</dd>` : '') + '</dl>';
  }
  function secKarti() { const e = $('#secili'); e.hidden = !S.secili; if (S.secili) e.innerHTML = bilgi(S.secili, true); }

  let mz = 0;
  function mesaj(m, d) { const e = $('#mesaj'); e.textContent = m; e.className = d || ''; e.hidden = false; clearTimeout(mz); mz = setTimeout(() => { e.hidden = true; }, 7000); }

  // ---------- dosya ----------
  async function dosyalar(liste) {
    const yeni = {};
    for (const f of liste) {
      let j; try { j = JSON.parse((await f.text()).replace(/^\uFEFF/, '')); } catch { return mesaj(`“${f.name}” geçerli bir JSON dosyası değil.`, 'asim'); }
      const t = H.tur(j); if (!t) return mesaj(`“${f.name}” tanınmadı. manifest.json içinde “items”, plan.json içinde “trucks” listesi olmalı.`, 'asim');
      if (yeni[t]) return mesaj(`İki ${t}.json seçildi. Bir manifest ve bir plan seçin.`, 'asim'); yeni[t] = j;
    }
    if (!yeni.manifest && !yeni.plan) return;
    const c = { ...(S.bekleyen || {}), ...yeni };
    if (!c.manifest && c.plan.scenario_id === S.manifest.scenario_id) c.manifest = S.manifest; // aynı senaryonun yeni planı
    if (!c.manifest || !c.plan) { S.bekleyen = c; return mesaj(c.manifest ? 'manifest.json alındı. Şimdi plan.json dosyasını ekleyin.' : 'plan.json alındı. Şimdi manifest.json dosyasını ekleyin.', 'uyari'); }
    S.bekleyen = null;
    if (!yukle(c.manifest, c.plan)) return;
    if (c.manifest.scenario_id !== c.plan.scenario_id) mesaj(`Senaryo kimlikleri farklı: manifest “${c.manifest.scenario_id}”, plan “${c.plan.scenario_id}”. Dosyaların aynı sevkiyata ait olduğunu kontrol edin.`, 'uyari');
    else mesaj(`${c.manifest.scenario_id} açıldı.`, 'guvenli');
  }

  // ---------- olaylar ----------
  function bagla() {
    $('#dosyaAc').onclick = () => $('#dosya').click();
    $('#dosya').onchange = (e) => { dosyalar([...e.target.files]); e.target.value = ''; };
    let sur = 0; const dosyaMi = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
    addEventListener('dragenter', (e) => { if (dosyaMi(e)) { sur++; $('#birak').hidden = false; } });
    addEventListener('dragleave', () => { if (--sur <= 0) { sur = 0; $('#birak').hidden = true; } });
    addEventListener('dragover', (e) => e.preventDefault());
    addEventListener('drop', (e) => { e.preventDefault(); sur = 0; $('#birak').hidden = true; dosyalar([...e.dataTransfer.files]); });

    const tik = (s, f) => $(s).addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) f(b); });
    tik('#araclar', (b) => aracSec(+b.dataset.i));
    tik('#gGorunum', (b) => { S.saydam = b.dataset.v === 'saydam'; tazele(); });
    tik('#gKatman', (b) => { S.katman = +b.dataset.v; tazele(); });
    tik('#gBakis', (b) => sahne?.bakis(b.dataset.v));
    tik('#secili', () => { S.secili = null; secKarti(); sahneTazele(); });
    const komut = { bas: () => { dur(); adimaGit(0); }, son: () => { dur(); adimaGit(1e9); }, geri: () => { dur(); adimaGit(S.adim - 1); }, ileri: () => { dur(); adimaGit(S.adim + 1, 320); }, oynat };
    tik('.oynatici', (b) => komut[b.dataset.a]());
    $('#kaydir').oninput = (e) => { dur(); adimaGit(+e.target.value); };
    addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === 'Escape') { S.secili = null; secKarti(); sahneTazele(); return; }
      if (e.key === ' ' && e.target.closest?.('button')) return;
      const a = { ' ': 'oynat', ArrowLeft: 'geri', ArrowRight: 'ileri', Home: 'bas', End: 'son' }[e.key]; if (a) { e.preventDefault(); komut[a](); }
    });

    const t = $('#tuval'), ip = $('#ipucu'); let bas = null;
    const yer = (e) => { const r = t.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
    const uzerine = (k) => { if (k !== S.uzerinde) { S.uzerinde = k; if (k) ip.innerHTML = bilgi(k, false); if (!S.zam) sahneTazele(); } ip.hidden = !k || k === S.secili; t.classList.toggle('koli', !!k); };
    t.addEventListener('pointerdown', (e) => { bas = [e.clientX, e.clientY]; t.classList.add('tut'); if (sahne) sahne.elle = true; ip.hidden = true; });
    addEventListener('pointerup', () => { t.classList.remove('tut'); setTimeout(() => { bas = null; }); });
    t.addEventListener('wheel', () => { if (sahne) sahne.elle = true; ip.hidden = true; }, { passive: true });
    t.addEventListener('pointermove', (e) => {
      if (bas || !sahne || S.zam || e.pointerType === 'touch') return; const [x, y] = yer(e); uzerine(sahne.bul(x, y));
      if (!ip.hidden) { const W = t.clientWidth, Y = t.clientHeight, w = ip.offsetWidth, h = ip.offsetHeight; ip.style.transform = `translate(${x + 18 + w > W ? x - w - 14 : x + 18}px,${Math.max(8, Math.min(Y - h - 8, y + 14))}px)`; }
    });
    t.addEventListener('pointerleave', () => { if (sahne) uzerine(null); });
    t.addEventListener('click', (e) => {
      if (!sahne || (bas && Math.hypot(e.clientX - bas[0], e.clientY - bas[1]) > 5)) return;
      const k = sahne.bul(...yer(e)); S.secili = k === S.secili ? null : k; ip.hidden = true; secKarti(); sahneTazele();
    });
  }

  function etiketle(s) {
    const L = S.v.length_cm / 100, h = S.v.height_cm / 100;
    for (const [id, x] of [['#etOn', 0], ['#etArka', L]]) { const q = s.ekran(x, h + .12, 0), e = $(id); e.hidden = !q; if (q) e.style.transform = `translate(${q[0]}px,${Math.max(88, q[1])}px) translate(-50%,-130%)`; }
  }

  try { sahne = new window.Sahne($('#tuval'), $('#sahne')); sahne.etiketle = etiketle; }
  catch (e) { console.error(e); $('#etiketler').hidden = true; mesaj('3D görünüm açılamadı. Tarayıcıda WebGL (donanım hızlandırma) etkin olmalı.', 'asim'); }
  bagla();
  yukle(window.ORNEK_SENARYO.manifest, window.ORNEK_SENARYO.plan);
})();
