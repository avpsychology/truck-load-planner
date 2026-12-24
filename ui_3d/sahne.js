// 3D sahne: dorse, çekici silueti ve örneklenmiş (instanced) koliler.
// Sözleşme ekseni: X ön->arka, Y sol->sağ, Z yukarı (cm). Sahne: x=X, y=Z, z=-Y (m) — sağ/sol aynalanmaz.
(function () {
  const O = 0.01, ZEMIN = -1.22;
  const DURUM = { guvenli: 0x10B981, uyari: 0xF59E0B, asim: 0xEF4444 };

  const KOSE_VS_BAS = `
    attribute vec3 aBoyut; attribute vec3 aRenk; attribute vec4 aHucre; attribute vec3 aDurum;
    varying vec3 vYerel; varying vec3 vNo; varying vec3 vBoyut; varying vec3 vRenk; varying vec4 vHucre; varying vec3 vDurum;`;
  const KOSE_VS = `
    vYerel = position * aBoyut; vNo = normal; vBoyut = aBoyut; vRenk = aRenk; vHucre = aHucre; vDurum = aDurum;`;
  const KOSE_FS_BAS = `
    uniform sampler2D uAtlas; uniform float uCam;
    varying vec3 vYerel; varying vec3 vNo; varying vec3 vBoyut; varying vec3 vRenk; varying vec4 vHucre; varying vec3 vDurum;
    float gKenar;`;
  // Kenar çizgisi, köşe gölgesi, koli bandı ve etiket; hepsi cm cinsinden yüzey koordinatında hesaplanır.
  const KOSE_FS = `
    vec3 an = abs(vNo); vec2 p, b;
    if (an.x > .5)      { p = vec2(-sign(vNo.x) * vYerel.z, vYerel.y); b = vBoyut.zy; }
    else if (an.y > .5) { p = vYerel.xz; b = vBoyut.xz; }
    else                { p = vec2(sign(vNo.z) * vYerel.x, vYerel.y); b = vBoyut.xy; }
    vec2 u = b * .5 - abs(p);
    vec2 w2 = fwidth(p); float px = max(w2.x, w2.y);
    float e = min(u.x, u.y);
    float kal = max(1.3, px * 1.5);
    float dikis = 1. - smoothstep(kal * .55, kal, e);
    float pah = (1. - smoothstep(kal * 1.7, kal * 2.6, e)) * (1. - dikis);
    vec3 c = vRenk;
    float golge = smoothstep(0., 16., u.x) * smoothstep(0., 16., u.y);
    c *= mix(.70, 1., golge);
    if (an.y > .5) {
      float kisa = b.x < b.y ? abs(p.x) : abs(p.y);
      c = mix(c, c * 1.22 + .03, (1. - smoothstep(3., 3. + max(px, .3), kisa)) * .7);
    }
    vec2 es = vec2(1., .5) * min(min(52., b.x * .7), b.y * 1.3);
    vec2 euv = (p - vec2(-b.x * .5, b.y * .5) - vec2(b.x * .09, -b.y * .1)) / es * vec2(1., -1.);
    vec4 et = texture2D(uAtlas, vHucre.xy + clamp(euv, 0., 1.) * vHucre.zw);
    float ic = step(0., euv.x) * step(euv.x, 1.) * step(0., euv.y) * step(euv.y, 1.) * step(an.y, .5);
    c = mix(c, et.rgb, et.a * ic * .96);
    c = mix(c, min(c * 1.5 + .09, vec3(1.)), pah * .85);
    c = mix(c, vRenk * .10, dikis);
    float vk = max(3.6, px * 3.2); float vurgu = (1. - smoothstep(vk, vk + px, e)) * step(.5, vDurum.x);
    vec3 vr = vDurum.x > 1.5 ? vec3(.95) : vec3(.040, .509, .939);
    gKenar = max(dikis, pah * .5);
    c = mix(c, vr, step(.5, vDurum.x) * .16); c = mix(c, vr, vurgu);
    c = mix(c, c * 1.25 + .03, vDurum.y);
    diffuseColor.rgb = c;`;

  function koliMalzemesi(atlas, cam) {
    const m = new THREE.MeshStandardMaterial({ roughness: 0.78, metalness: 0, transparent: cam, depthWrite: !cam });
    m.onBeforeCompile = (s) => {
      s.uniforms.uAtlas = atlas;
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>' + KOSE_VS_BAS)
        .replace('#include <begin_vertex>', '#include <begin_vertex>' + KOSE_VS);
      s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>' + KOSE_FS_BAS)
        .replace('#include <color_fragment>', '#include <color_fragment>' + KOSE_FS + (cam
          ? 'diffuseColor.rgb = mix(vRenk * 1.15, min(vRenk * 1.7 + .08, vec3(1.)), gKenar); diffuseColor.a = mix(vDurum.z, min(1., vDurum.z * 3.6), max(dikis, pah));' : ''))
        .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n totalEmissiveRadiance += vr * vurgu * .7;');
    };
    m.customProgramCacheKey = () => cam ? 'koli-cam' : 'koli';
    return m;
  }

  // Her SKU+durak için koli yüzüne basılan etiket (durak no, SKU, çizgi kod).
  function etiketAtlasi(cesitler) {
    const HX = 256, HY = 128, sut = 8, sat = 16, max = sut * sat;
    const c = document.createElement('canvas'); c.width = HX * sut; c.height = HY * Math.min(sat, Math.max(1, Math.ceil(Math.min(cesitler.length, max) / sut)));
    const g = c.getContext('2d'), yer = new Map();
    cesitler.forEach((t, i) => {
      if (i >= max) { yer.set(t.anahtar, null); return; }
      const x = (i % sut) * HX, y = Math.floor(i / sut) * HY;
      g.fillStyle = '#E8EDF4'; g.beginPath(); g.roundRect(x + 5, y + 5, HX - 10, HY - 10, 8); g.fill();
      g.fillStyle = '#0F172A'; g.beginPath(); g.roundRect(x + 14, y + 14, 78, HY - 28, 6); g.fill();
      g.fillStyle = '#F8FAFC'; g.textAlign = 'center'; g.textBaseline = 'middle';
      const no = String(t.stop); g.font = `700 ${no.length > 2 ? 40 : 66}px -apple-system,"Segoe UI",Arial,sans-serif`; g.fillText(no, x + 53, y + HY / 2 + 3);
      g.fillStyle = '#0F172A'; g.textAlign = 'left'; g.font = '700 25px -apple-system,"Segoe UI",Arial,sans-serif';
      g.fillText(String(t.sku), x + 102, y + 38, HX - 118);
      let bx = x + 102, h = 7; for (const ch of String(t.sku) + 'MM') h = (h * 31 + ch.charCodeAt(0)) >>> 0;
      while (bx < x + HX - 20) { h = (h * 1103515245 + 12345) >>> 0; const w = 2 + (h >>> 16) % 4; g.fillRect(bx, y + 60, w, 48); bx += w + 2 + (h >>> 20) % 4; }
      yer.set(t.anahtar, [x / c.width, y / c.height, HX / c.width, HY / c.height]);
    });
    const tx = new THREE.CanvasTexture(c); tx.colorSpace = THREE.SRGBColorSpace; tx.flipY = false; tx.anisotropy = 8;
    return { tx, yer };
  }

  class Sahne {
    constructor(tuval, kap) {
      this.kap = kap; this.tuval = tuval;
      const r = this.r = new THREE.WebGLRenderer({ canvas: tuval, antialias: true, powerPreference: 'high-performance' });
      r.setPixelRatio(Math.min(devicePixelRatio || 1, 2));
      r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap;
      r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1.0;
      const s = this.s = new THREE.Scene(); s.background = new THREE.Color(0x0F172A);
      this.k = new THREE.PerspectiveCamera(32, 1, 0.1, 300);
      this.c = new THREE.OrbitControls(this.k, tuval);
      Object.assign(this.c, { enableDamping: true, dampingFactor: 0.09, minDistance: 2.5, maxDistance: 60, maxPolarAngle: Math.PI * 0.495, zoomToCursor: true });
      this.c.addEventListener('change', () => this.iste());
      this.c.addEventListener('start', () => { this.ucus = null; this.c.enableDamping = true; });

      s.add(new THREE.HemisphereLight(0xEAF2FF, 0x33435C, 1.9));
      const ana = this.ana = new THREE.DirectionalLight(0xFFF3E2, 3.1); ana.castShadow = true;
      ana.shadow.mapSize.set(4096, 4096); ana.shadow.bias = -0.0003; ana.shadow.normalBias = 0.02; ana.shadow.radius = 5;
      const dolgu = this.dolgu = new THREE.DirectionalLight(0xB4D4FF, 1.1);
      s.add(ana, ana.target, dolgu, dolgu.target);

      this.atlas = { value: null }; this.birim = new THREE.BoxGeometry(1, 1, 1);
      this.govde = null; this.dolu = this.cam = null; this.koliler = []; this.gorunen = [];
      this.isin = new THREE.Raycaster();
      new ResizeObserver(() => this.boyutla()).observe(kap);
      this.boyutla();
    }

    iste() { if (!this._f) this._f = requestAnimationFrame((t) => { this._f = 0; this.ciz(t); }); }

    boyutla() {
      const w = this.kap.clientWidth, h = this.kap.clientHeight; if (!w || !h) return;
      this.r.setSize(w, h, false); this.k.aspect = w / h; this.k.updateProjectionMatrix();
      if (this.v && !this.elle) this.bakis(this.sonBakis || 'genel', true);
      this.iste();
    }

    ciz(t) {
      let devam = false;
      if (this.ucus) {
        const u = this.ucus, q = Math.min(1, (t - (u.t0 ??= t)) / 450), e = 1 - Math.pow(1 - q, 3);
        this.k.position.lerpVectors(u.p0, u.p1, e); this.c.target.lerpVectors(u.h0, u.h1, e);
        if (q < 1) devam = true; else { this.ucus = null; this.c.update(); this.c.enableDamping = true; }
      }
      if (this.kayma) {
        const q = Math.min(1, (t - (this.kayma.t0 ??= t)) / this.kayma.sure);
        this.matris(this.dolu, this.kayma.yuva, this.kayma.koli, Math.pow(1 - q, 3) * 2.6);
        this.dolu.instanceMatrix.needsUpdate = true;
        if (q < 1) devam = true; else this.kayma = null;
      }
      this.c.update();
      this.r.render(this.s, this.k);
      this.etiketle?.(this);
      if (devam) this.iste();
    }

    temizle(g) { if (!g) return; this.s.remove(g); g.traverse((o) => { if (o.geometry && o.geometry !== this.birim) o.geometry.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } }); }

    // Dorse, tekerlekler ve sade çekici silueti
    aracKur(v) {
      this.temizle(this.govde); this.v = v;
      const G = this.govde = new THREE.Group(), L = v.length_cm * O, W = v.width_cm * O, H = v.height_cm * O; this.s.add(G);
      const mal = (renk, o = {}) => new THREE.MeshStandardMaterial({ color: renk, roughness: 0.7, metalness: 0.15, ...o });
      const kutu = (x0, x1, y0, y1, z0, z1, m, golge = true) => {
        const q = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m);
        q.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); q.castShadow = golge; q.receiveShadow = true; G.add(q); return q;
      };
      // zemin: ufka doğru arka plan rengine eriyen yumuşak ışık havuzu
      const c = document.createElement('canvas'); c.width = c.height = 512; const g = c.getContext('2d');
      const rg = g.createRadialGradient(256, 256, 20, 256, 256, 256);
      rg.addColorStop(0, 'rgba(84,103,133,1)'); rg.addColorStop(.4, 'rgba(58,75,103,.85)'); rg.addColorStop(.72, 'rgba(32,44,68,.5)'); rg.addColorStop(1, 'rgba(15,23,42,0)');
      g.fillStyle = rg; g.fillRect(0, 0, 512, 512);
      const ztx = new THREE.CanvasTexture(c); ztx.colorSpace = THREE.SRGBColorSpace;
      const zem = new THREE.Mesh(new THREE.PlaneGeometry(L * 3, L * 2.3), new THREE.MeshBasicMaterial({ map: ztx, transparent: true, depthWrite: false }));
      zem.rotation.x = -Math.PI / 2; zem.position.set(L * .45, ZEMIN - .004, 0); G.add(zem);
      const gol = new THREE.Mesh(new THREE.PlaneGeometry(L * 3, L * 2), new THREE.ShadowMaterial({ opacity: .62, color: 0x050B1A }));
      gol.rotation.x = -Math.PI / 2; gol.position.set(L * .45, ZEMIN, 0); gol.receiveShadow = true; G.add(gol);

      // taban: enine tahtalar + metre çizgileri
      const tc = document.createElement('canvas'); tc.width = 2048; tc.height = 370; const t = tc.getContext('2d');
      t.fillStyle = '#475569'; t.fillRect(0, 0, 2048, 370);
      for (let i = 0; i < 12; i++) { t.fillStyle = i % 2 ? '#43516A' : '#4B5A72'; t.fillRect(0, i * 31, 2048, 30); t.fillStyle = '#334155'; t.fillRect(0, i * 31 + 29.5, 2048, 1.5); }
      t.fillStyle = 'rgba(148,163,184,.55)'; for (let m = 1; m < L; m++) t.fillRect(m / L * 2048 - 1, 0, 2, 370);
      const ttx = new THREE.CanvasTexture(tc); ttx.colorSpace = THREE.SRGBColorSpace; ttx.anisotropy = 8;
      const taban = new THREE.Mesh(new THREE.PlaneGeometry(L, W), mal(0xffffff, { map: ttx, metalness: 0 }));
      taban.rotation.x = -Math.PI / 2; taban.position.set(L / 2, -.002, 0); taban.receiveShadow = true; G.add(taban);

      const sasi = mal(0x46587A), cel = mal(0xB9C8DC, { roughness: .45, metalness: .35 });
      kutu(0, L, -.14, -.01, -W / 2 - .03, W / 2 + .03, sasi);
      for (const z of [-.45, .45]) kutu(.3, L - .1, -.42, -.14, z - .06, z + .06, sasi);
      // kafes: ana borular + ince dikmeler
      const b = .035, e = .03;
      for (const z of [-W / 2 - e, W / 2 + e]) {
        kutu(-b, L + b, H, H + b * 1.4, z - b / 2, z + b / 2, cel, false);
        kutu(-b, L + b, -.05, .015, z - b / 2, z + b / 2, cel, false);
        kutu(-b, 0, 0, H, z - b / 2, z + b / 2, cel, false);
      }
      const n = Math.max(2, Math.round(L / 1.36)), nokta = [];
      const cz = (...a) => nokta.push(...a);
      for (let i = 1; i < n; i++) { const x = L * i / n; for (const z of [-W / 2 - e, W / 2 + e]) cz(x, 0, z, x, H, z); cz(x, H + .02, -W / 2 - e, x, H + .02, W / 2 + e); }
      for (const z of [-W / 2 - e, W / 2 + e]) for (const y of [H / 3, H * 2 / 3]) cz(0, y, z, L, y, z);
      const cg = new THREE.BufferGeometry(); cg.setAttribute('position', new THREE.Float32BufferAttribute(nokta, 3));
      G.add(new THREE.LineSegments(cg, new THREE.LineBasicMaterial({ color: 0xA9BAD2, transparent: true, opacity: .5 })));
      // ön duvar: dolu, nervürlü panel
      const onm = mal(0x3B4B64, { side: THREE.DoubleSide });
      kutu(-.07, -.015, -.02, H + .04, -W / 2 - .04, W / 2 + .04, onm);
      for (let i = 0; i < 7; i++) { const z = -W / 2 + W * (i + .5) / 7; kutu(-.1, -.07, .05, H - .05, z - .04, z + .04, sasi, false); }
      // arka kapı: gök mavisi çerçeve, açık iki kanat ve zeminde yükleme oku
      const kapi = new THREE.MeshBasicMaterial({ color: 0x38BDF8 }), kb = .055;
      for (const z of [-W / 2 - e, W / 2 + e]) kutu(L, L + kb, -.05, H + .05, z - kb / 2, z + kb / 2, kapi, false);
      kutu(L, L + kb, H, H + kb, -W / 2 - e, W / 2 + e, kapi, false); kutu(L, L + kb, -.07, -.012, -W / 2 - e, W / 2 + e, kapi, false);
      for (const y of [-1, 1]) {
        const p = new THREE.Group(), kw = W / 2; p.position.set(L + .05, 0, y * (W / 2 + .05)); p.rotation.y = -y * .42;
        const cam = new THREE.Mesh(new THREE.BoxGeometry(kw, H, .03), new THREE.MeshStandardMaterial({ color: 0x38BDF8, transparent: true, opacity: .10, depthWrite: false, roughness: .6 }));
        cam.position.set(kw / 2, H / 2, 0); p.add(cam);
        const ek = new THREE.LineSegments(new THREE.EdgesGeometry(cam.geometry), new THREE.LineBasicMaterial({ color: 0x38BDF8, transparent: true, opacity: .55 }));
        ek.position.copy(cam.position); p.add(ek); G.add(p);
      }
      const os = new THREE.Shape(); os.moveTo(0, 0); os.lineTo(.6, .55); os.lineTo(.6, .2); os.lineTo(1.35, .2); os.lineTo(1.35, -.2); os.lineTo(.6, -.2); os.lineTo(.6, -.55); os.closePath();
      const ok = new THREE.Mesh(new THREE.ShapeGeometry(os), new THREE.MeshBasicMaterial({ color: 0x38BDF8, transparent: true, opacity: .7, depthWrite: false }));
      ok.rotation.x = -Math.PI / 2; ok.position.set(L + .45, ZEMIN + .01, 0); G.add(ok);

      // dingiller — jant rengi ilgili kantar durumunu gösterir
      this.jant = { on: mal(0x10B981), tahrik: mal(0x10B981), dorse: mal(0x10B981) };
      const lastik = mal(0x1B2436, { roughness: .95, metalness: 0 }), R = .5;
      const tg = new THREE.CylinderGeometry(R, R, .32, 40), jg = new THREE.CylinderGeometry(R * .56, R * .56, .335, 32), og = new THREE.CylinderGeometry(R * .4, R * .4, .345, 32);
      tg.rotateX(Math.PI / 2); jg.rotateX(Math.PI / 2); og.rotateX(Math.PI / 2);
      const xk = v.kingpin_x_cm * O, xb = v.rear_bogie_x_cm * O, xt = xk - .1, xo = xt - 3.7;
      const teker = (x, d) => { for (const z of [-W / 2 + .2, W / 2 - .2]) for (const [ge, m] of [[tg, lastik], [jg, this.jant[d]], [og, sasi]]) { const q = new THREE.Mesh(ge, m); q.position.set(x, ZEMIN + R, z); q.castShadow = ge === tg; G.add(q); } };
      teker(xo, 'on'); teker(xt, 'tahrik'); for (const d of [-1.31, 0, 1.31]) teker(xb + d, 'dorse');
      // çekici
      const km = mal(0x5C6F90, { roughness: .42 }), W2 = W / 2;
      kutu(xo - .6, xt + .7, ZEMIN + .5, ZEMIN + .78, -.42, .42, sasi);
      const kab = new THREE.Mesh(new THREE.RoundedBoxGeometry(2.15, 2.75, W - .02, 5, .16), km); kab.position.set(xo + .05, ZEMIN + .62 + 1.375, 0); kab.castShadow = true; G.add(kab);
      const camm = mal(0x16233B, { roughness: .12, metalness: .6 });
      kutu(xo - 1.045, xo - 1.0, ZEMIN + 1.95, ZEMIN + 2.95, -W2 + .2, W2 - .2, camm, false);
      for (const z of [-1, 1]) kutu(xo - .8, xo + .15, ZEMIN + 1.95, ZEMIN + 2.8, z * (W2 - .008) - .012, z * (W2 - .008) + .012, camm, false);

      this.kutuSinir = new THREE.Box3(new THREE.Vector3(xo - 1.1, ZEMIN, -W2 - .1), new THREE.Vector3(L + 1.6, H + .1, W2 + .1));
      const o = new THREE.Vector3(L / 2, 0, 0);
      this.ana.position.set(L * .5 + 5, 14, 6.5); this.ana.target.position.copy(o);
      this.dolgu.position.set(L * .5 + 9, 5, -9); this.dolgu.target.position.copy(o);
      const sc = this.ana.shadow.camera; Object.assign(sc, { left: -L * .85, right: L * .85, top: L * .6, bottom: -L * .6, near: 1, far: 45 }); sc.updateProjectionMatrix();
    }

    kolileriKur(koliler, renkler) {
      for (const m of [this.dolu, this.cam]) if (m) { this.s.remove(m); m.geometry.dispose(); m.material.dispose(); m.dispose(); }
      this.atlas.value?.dispose(); this.kayma = null; this.koliler = koliler;
      const ces = new Map(), urunNo = new Map(); for (const k of koliler) { const a = k.sku + '|' + k.stop; if (!ces.has(a)) { ces.set(a, { anahtar: a, sku: k.sku, stop: k.stop }); const u = urunNo.get(k.stop) || 0; urunNo.set(k.stop, u + 1); ces.get(a).ton = u; } }
      const { tx, yer } = etiketAtlasi([...ces.values()]); this.atlas.value = tx;
      const n = Math.max(1, koliler.length);
      const yap = (cam) => {
        const g = this.birim.clone();
        for (const [ad, b] of [['aBoyut', 3], ['aRenk', 3], ['aHucre', 4], ['aDurum', 3]]) g.setAttribute(ad, new THREE.InstancedBufferAttribute(new Float32Array(n * b), b));
        const m = new THREE.InstancedMesh(g, koliMalzemesi(this.atlas, cam), n);
        m.frustumCulled = false; m.castShadow = !cam; m.receiveShadow = !cam; m.count = 0; m.renderOrder = cam ? 2 : 0; this.s.add(m); return m;
      };
      this.dolu = yap(false); this.cam = yap(true);
      for (const k of koliler) {
        // aynı duraktaki farklı ürünler: aynı renk ailesi, farklı açıklık
        k._renk = new THREE.Color(renkler(k.stop)).multiplyScalar([1, 1.18, .74, 1.09, .86][ces.get(k.sku + '|' + k.stop).ton % 5]); k._hucre = yer.get(k.sku + '|' + k.stop) || [0, 0, 0, 0];
        const W = this.v.width_cm / 2;
        k._kutu = new THREE.Box3(new THREE.Vector3(k.x * O, k.z * O, (W - k.y - k.dy) * O), new THREE.Vector3((k.x + k.dx) * O, (k.z + k.dz) * O, (W - k.y) * O));
      }
    }

    matris(m, i, k, kay = 0) {
      const B = k._kutu, bos = .003, M = this._m ??= new THREE.Matrix4();
      const sx = B.max.x - B.min.x, sy = B.max.y - B.min.y, sz = B.max.z - B.min.z;
      M.makeScale(Math.max(.001, sx - bos), Math.max(.001, sy - bos), Math.max(.001, sz - bos));
      M.setPosition((B.min.x + B.max.x) / 2 + kay, (B.min.y + B.max.y) / 2, (B.min.z + B.max.z) / 2);
      m.setMatrixAt(i, M);
    }

    // d: { adim, saydam, katman, uzerinde, secili, kaydir }
    guncelle(d) {
      let nd = 0, nc = 0; this.gorunen = []; this.kayma = null;
      for (let i = 0; i < d.adim; i++) {
        const k = this.koliler[i], secili = k === d.secili, vurgu = secili || (i === d.adim - 1 && d.adim < this.koliler.length);
        const soluk = d.katman && k.katman !== d.katman;
        const cam = soluk || (d.saydam && !vurgu), m = cam ? this.cam : this.dolu, yuva = cam ? nc++ : nd++;
        this.matris(m, yuva, k); const a = m.geometry.attributes;
        a.aBoyut.setXYZ(yuva, k.dx, k.dz, k.dy); a.aRenk.setXYZ(yuva, k._renk.r, k._renk.g, k._renk.b); a.aHucre.setXYZW(yuva, ...k._hucre);
        a.aDurum.setXYZ(yuva, secili ? 2 : vurgu ? 1 : 0, k === d.uzerinde ? 1 : 0, soluk ? .035 : k === d.uzerinde ? .4 : .17);
        if (!soluk) this.gorunen.push(k);
        if (d.kaydir && i === d.adim - 1 && !cam) this.kayma = { yuva, koli: k, sure: d.kaydir };
      }
      this.dolu.count = nd; this.cam.count = nc;
      for (const m of [this.dolu, this.cam]) { m.instanceMatrix.needsUpdate = true; for (const a of ['aBoyut', 'aRenk', 'aHucre', 'aDurum']) m.geometry.attributes[a].needsUpdate = true; }
      this.iste();
    }

    kantarRengi(durum) { for (const a of ['on', 'tahrik', 'dorse']) this.jant[a].color.setHex(DURUM[durum[a]]); this.iste(); }

    bul(px, py) {
      const p = new THREE.Vector2(px / this.kap.clientWidth * 2 - 1, 1 - py / this.kap.clientHeight * 2);
      this.isin.setFromCamera(p, this.k); const v = new THREE.Vector3(); let en = null, m = Infinity;
      for (const k of this.gorunen) { if (!this.isin.ray.intersectBox(k._kutu, v)) continue; const u = v.distanceToSquared(this.isin.ray.origin); if (u < m) { m = u; en = k; } }
      return en;
    }

    bakis(ad, aninda) {
      this.sonBakis = ad; this.elle = false;
      this.c.enableDamping = false; this.c.update(); // kalan dönme ivmesi hedef kadrajı kaydırmasın
      const B = this.kutuSinir.clone(); if (ad === 'arka' || ad === 'ust') B.min.x = -.2;
      const yon = { genel: [.66, .50, 1], ust: [0, 1, .0001], yan: [0, .1, 1], arka: [1, .16, .0001] }[ad];
      const y = new THREE.Vector3(...yon).normalize(), h = B.getCenter(new THREE.Vector3());
      const k = this.k.clone(), ko = []; for (const a of [B.min.x, B.max.x]) for (const b of [B.min.y, B.max.y]) for (const c of [B.min.z, B.max.z]) ko.push(new THREE.Vector3(a, b, c));
      const olc = (m) => { k.position.copy(h).addScaledVector(y, m); k.lookAt(h); k.updateMatrixWorld(); let x0 = 9, x1 = -9, y0 = 9, y1 = -9; for (const c of ko) { const q = c.clone().project(k); if (q.z > 1) return null; x0 = Math.min(x0, q.x); x1 = Math.max(x1, q.x); y0 = Math.min(y0, q.y); y1 = Math.max(y1, q.y); } return [x0, x1, y0, y1]; };
      let m = 20;
      for (let tur = 0; tur < 3; tur++) {
        let a = 3, b = 80; for (let i = 0; i < 26; i++) { const o = (a + b) / 2, q = olc(o); if (!q || q[1] - q[0] > 1.93 || q[3] - q[2] > 1.62) a = o; else b = o; } m = b;
        const q = olc(m), hh = Math.tan(k.fov * Math.PI / 360) * m; // hedefi çerçevede ortala
        const sag = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 0), yuk = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 1);
        h.addScaledVector(sag, (q[0] + q[1]) / 2 * hh * k.aspect).addScaledVector(yuk, ((q[2] + q[3]) / 2 + .05) * hh);
      }
      const p1 = h.clone().addScaledVector(y, m);
      if (aninda) { this.k.position.copy(p1); this.c.target.copy(h); this.ucus = null; this.c.update(); this.c.enableDamping = true; }
      else this.ucus = { p0: this.k.position.clone(), p1, h0: this.c.target.clone(), h1: h };
      this.iste();
    }

    ekran(x, y, z) { const q = new THREE.Vector3(x, y, z).project(this.k); return q.z > 1 ? null : [(q.x + 1) / 2 * this.kap.clientWidth, (1 - q.y) / 2 * this.kap.clientHeight]; }
  }
  window.Sahne = Sahne;
})();
