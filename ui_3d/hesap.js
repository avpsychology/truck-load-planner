// Saf hesaplar: doğrulama, kantar momenti, destek ve katman çözümü. DOM ya da 3D bağımlılığı yoktur.
(function () {
  const VARSAYILAN = {
    name: '13,60 m TIR', length_cm: 1360, width_cm: 245, height_cm: 270, payload_max_kg: 24000,
    tare_kg: 7200, tare_cg_x_cm: 680, kingpin_x_cm: 160, rear_bogie_x_cm: 1030,
    tractor_front_empty_kg: 4800, tractor_drive_empty_kg: 3000, kingpin_to_front_ratio: 0.22,
    limits_kg: { front_min: 5200, front_max: 7500, drive_max: 11500, bogie_max: 24000 },
    max_lateral_cg_offset_cm: 12,
  };
  const TOL = 0.01;
  const UYARI = 0.95;        // üst sınırın %95'inden itibaren uyarı
  const UYARI_YANAL = 0.75;  // yanal sapma sınırının %75'inden itibaren uyarı

  const nesne = (v) => v && typeof v === 'object' && !Array.isArray(v);
  const tur = (j) => !nesne(j) ? null : Array.isArray(j.trucks) ? 'plan' : Array.isArray(j.items) ? 'manifest' : null;

  function aracProfili(m) {
    const v = nesne(m.vehicle) ? m.vehicle : {};
    return { ...VARSAYILAN, ...v, limits_kg: { ...VARSAYILAN.limits_kg, ...(v.limits_kg || {}) } };
  }

  function planDenetle(plan) {
    if (!plan.trucks.length) return 'Plan dosyasında araç yok.';
    for (const [i, t] of plan.trucks.entries()) {
      if (!nesne(t) || !Array.isArray(t.placements)) return `${i + 1}. aracın “placements” listesi eksik.`;
      for (const [k, p] of t.placements.entries()) {
        for (const a of ['x', 'y', 'z', 'dx', 'dy', 'dz', 'weight_kg'])
          if (!nesne(p) || typeof p[a] !== 'number' || !isFinite(p[a])) return `${i + 1}. araç, ${k + 1}. koli: “${a}” sayısal değil.`;
      }
    }
    return null;
  }

  const kesisim = (a, b, c, d) => Math.max(0, Math.min(b, d) - Math.max(a, c));

  function aracHazirla(truck, manifest) {
    const tanim = new Map();
    for (const it of manifest.items) { tanim.set(it.sku + '|' + it.stop, it); if (!tanim.has(it.sku)) tanim.set(it.sku, it); }
    const koliler = truck.placements
      .map((p, i) => ({ ...p, _i: i, urun: tanim.get(p.sku + '|' + p.stop) || tanim.get(p.sku) || null }))
      .sort((a, b) => (a.load_step ?? 1e9) - (b.load_step ?? 1e9) || a._i - b._i);
    koliler.forEach((k, i) => { k.sira = i; k.ustYuk = 0; k.altlar = []; k.destek = 1; k.katman = 1; });

    const alttan = [...koliler].sort((a, b) => a.z - b.z);
    for (const k of alttan) {
      if (k.z <= TOL) continue;
      let alan = 0;
      for (const b of alttan) {
        if (b.z >= k.z) break;
        if (Math.abs(b.z + b.dz - k.z) > TOL) continue;
        const s = kesisim(k.x, k.x + k.dx, b.x, b.x + b.dx) * kesisim(k.y, k.y + k.dy, b.y, b.y + b.dy);
        if (s > 0) { k.altlar.push([b, s]); alan += s; k.katman = Math.max(k.katman, b.katman + 1); }
      }
      k.destek = Math.min(1, alan / (k.dx * k.dy));
    }
    for (let i = alttan.length - 1; i >= 0; i--) {
      const k = alttan[i], top = k.altlar.reduce((t, a) => t + a[1], 0);
      for (const [b, s] of k.altlar) b.ustYuk += (k.ustYuk + k.weight_kg) * s / top;
    }
    return { no: truck.truck_index ?? null, koliler, katmanSayisi: koliler.reduce((m, k) => Math.max(m, k.katman), 1) };
  }

  // İlk n koli yüklüyken dingil yükleri (kingpin ile dorse dingili arasındaki statik moment).
  function kantar(koliler, n, v) {
    const L = v.limits_kg, acik = v.rear_bogie_x_cm - v.kingpin_x_cm;
    let yuk = 0, moment = v.tare_kg * (v.rear_bogie_x_cm - v.tare_cg_x_cm), my = 0, hacim = 0;
    for (let i = 0; i < n; i++) {
      const k = koliler[i];
      yuk += k.weight_kg; hacim += k.dx * k.dy * k.dz;
      moment += k.weight_kg * (v.rear_bogie_x_cm - (k.x + k.dx / 2));
      my += k.weight_kg * (k.y + k.dy / 2);
    }
    const kp = moment / acik;
    const on = v.tractor_front_empty_kg + v.kingpin_to_front_ratio * kp;
    const tahrik = v.tractor_drive_empty_kg + (1 - v.kingpin_to_front_ratio) * kp;
    const dorse = v.tare_kg + yuk - kp;
    const yanal = (my - yuk * v.width_cm / 2) / (yuk + v.tare_kg); // dara dahil; dara merkezi W/2 kabul edilir
    const ust = (d, s) => d > s ? 'asim' : d > s * UYARI ? 'uyari' : 'guvenli';
    const onDurum = on < L.front_min ? 'asim' : on < L.front_min * 1.02 ? 'uyari' : ust(on, L.front_max);
    const ya = Math.abs(yanal), ys = v.max_lateral_cg_offset_cm;
    const r = {
      yuk, hacim, on, tahrik, dorse, yanal,
      durum: {
        on: onDurum, tahrik: ust(tahrik, L.drive_max), dorse: ust(dorse, L.bogie_max),
        yanal: ya > ys ? 'asim' : ya > ys * UYARI_YANAL ? 'uyari' : 'guvenli',
        yuk: yuk > v.payload_max_kg ? 'asim' : 'guvenli',
      },
    };
    const d = Object.values(r.durum);
    r.genel = d.includes('asim') ? 'asim' : d.includes('uyari') ? 'uyari' : 'guvenli';
    return r;
  }

  window.Hesap = { tur, aracProfili, planDenetle, aracHazirla, kantar };
})();
