// 3D stage: trailer, tractor, weigh plates and instanced boxes. Contract axes: X front->rear, Y left->right, Z up (cm).
// Scene axes: x = X, y = Z, z = W/2 - Y (metres), so nothing is mirrored.
import { kindOf } from '../engine/gear.js';
import { floorOf, looksLike } from './road.js';
const THREE = window.THREE, K = 0.01, GROUND = -1.22, PAPER = 0xDCDEDC;
export const STATUS = { ok: 0x2F7D5C, warn: 0xC98A00, bad: 0xC4311F, none: 0x9DA09F };

const VARY = 'varying vec3 vP; varying vec3 vN2; varying vec3 vS; varying vec3 vC; varying vec4 vA; varying float vF;';
// Edge line, contact shading and the printed code are computed in centimetres on the face itself,
// so they stay crisp at every zoom and need no extra geometry.
const FACE = `
  vec3 an = abs(vN2); vec2 p, b;
  if (an.x > .5) { p = vec2(-sign(vN2.x) * vP.z, vP.y); b = vS.zy; } else if (an.y > .5) { p = vP.xz; b = vS.xz; } else { p = vec2(sign(vN2.z) * vP.x, vP.y); b = vS.xy; }
  vec2 u = b * .5 - abs(p); vec2 fw = fwidth(p); float px = max(fw.x, fw.y), e = min(u.x, u.y);
  float line = max(.5, px * .9), seam = 1. - smoothstep(line * .5, line, e), dark = step(dot(vC, vec3(.2126, .7152, .0722)), .2);
  vec3 c = vC * mix(.90, 1., smoothstep(0., 12., u.x) * smoothstep(0., 12., u.y));
  if (an.y < .5) c *= mix(.88, 1., smoothstep(-.5, .1, p.y / b.y)); // contact shading towards the base
  vec2 es = vec2(1., .25) * min(min(64., b.x * .8), b.y * 2.4);
  vec2 q = (p - vec2(-b.x * .5, b.y * .5) - vec2(6., -6.)) / es * vec2(1., -1.);
  float ink = texture2D(uAtlas, vA.xy + clamp(q, 0., 1.) * vA.zw).a * step(0., q.x) * step(q.x, 1.) * step(0., q.y) * step(q.y, 1.) * step(an.y, .5);
  c = mix(c, mix(vec3(.012), vec3(.86), dark), ink * .86); c = mix(c, vC * mix(.2, 2.4, dark), seam);
  float gw = max(2.2, px * 2.6); c = mix(c, vec3(.004), (1. - smoothstep(gw, gw + px, e)) * step(.5, vF));
  diffuseColor.rgb = c;`;

function boxMaterial(atlas) {
  const m = new THREE.MeshStandardMaterial({ roughness: .95, metalness: 0, envMapIntensity: .5 });
  m.onBeforeCompile = (s) => {
    s.uniforms.uAtlas = atlas;
    s.vertexShader = s.vertexShader.replace('#include <common>', `#include <common>\nattribute vec3 aS; attribute vec3 aC; attribute vec4 aA; attribute float aF; ${VARY}`)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvP = position * aS; vN2 = normal; vS = aS; vC = aC; vA = aA; vF = aF;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>\nuniform sampler2D uAtlas; ${VARY}`)
      .replace('#include <color_fragment>', '#include <color_fragment>' + FACE);
  };
  return m;
}

function labelAtlas(kinds) { // the product code as printed on the box, one per SKU
  const HX = 256, HY = 64, cols = 8, max = 256, c = document.createElement('canvas'), at = new Map();
  c.width = HX * cols; c.height = HY * Math.max(1, Math.ceil(Math.min(kinds.length, max) / cols)); const g = c.getContext('2d');
  g.fillStyle = '#000'; g.textBaseline = 'middle'; g.font = '500 44px "Helvetica Neue",Helvetica,Arial,sans-serif';
  kinds.forEach((k, i) => { if (i >= max) return; const x = (i % cols) * HX, y = Math.floor(i / cols) * HY; g.fillText(k, x + 3, y + HY / 2 + 2, HX - 8); at.set(k, [x / c.width, y / c.height, HX / c.width, HY / c.height]); });
  const tx = new THREE.CanvasTexture(c); tx.flipY = false; tx.anisotropy = 8; return { tx, at };
}

export class Stage {
  constructor(canvas, host) {
    this.host = host; const r = this.r = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(Math.min(devicePixelRatio || 1, 2)); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFSoftShadowMap; r.toneMapping = THREE.NeutralToneMapping; r.toneMappingExposure = 1;
    const s = this.s = new THREE.Scene(); s.background = new THREE.Color(PAPER);
    this.cam = new THREE.PerspectiveCamera(26, 1, 0.5, 400);
    const c = this.c = new THREE.OrbitControls(this.cam, canvas); Object.assign(c, { enableDamping: true, dampingFactor: .09, minDistance: 3, maxDistance: 220, maxPolarAngle: Math.PI * .495, zoomToCursor: true });
    c.addEventListener('change', () => this.ask()); c.addEventListener('start', () => { this.fly = null; this.manual = true; });
    s.add(new THREE.HemisphereLight(0xFFFFFF, 0xB9BBB9, 1.15));
    const key = this.key = new THREE.DirectionalLight(0xFFFFFF, 1.9); key.castShadow = true; key.shadow.mapSize.set(4096, 4096); key.shadow.bias = -.0003; key.shadow.normalBias = .02; key.shadow.radius = 5; s.add(key, key.target);
    this.atlas = { value: null }; this.unit = new THREE.BoxGeometry(1, 1, 1); this.boxes = []; this.shown = 0; this.ray = new THREE.Raycaster(); this.view = 'iso';
    new ResizeObserver(() => this.resize()).observe(host); this.resize();
  }
  /** Even, colourless daylight. A step of its own: opening the graphics context and this each hold a slow device for a moment, and keys typed in between must get through. */
  daylight() { const env = new THREE.Scene(), pm = new THREE.PMREMGenerator(this.r); env.background = new THREE.Color(0xC9CBCA); this.s.environment = pm.fromScene(env, 0).texture; pm.dispose(); }
  /** The first picture waits until the graphics driver has compiled the materials in the background; drawing right away would block the page for as long as that takes. */
  warmUp() {
    if (this.heating || !this.rig) return; this.heating = true; const end = performance.now() + 8000, used = this.r.compile(this.s, this.cam); // a driver that never answers must not leave the view empty
    // asked here and not with compileAsync(): that one fails when another vehicle is chosen meanwhile and a material it waits for is gone
    const busy = (m) => { const p = this.r.properties.get(m).currentProgram; return !!p && !p.isReady(); }, look = () => { if (performance.now() < end && [...used].some(busy)) return setTimeout(look, 16); this.warm = true; this.ask(); }; look();
  }
  ask() { if (!this.f) this.f = requestAnimationFrame((t) => { this.f = 0; this.draw(t); }); }
  resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight; if (!w || !h) return;
    this.r.setSize(w, h, false); this.cam.aspect = w / h; this.cam.updateProjectionMatrix(); if (this.v && !this.manual) this.look(this.view, !(performance.now() < this.glide)); if (this.v && this.warm) this.r.render(this.s, this.cam); this.ask(); // drawn at once: a resized canvas is blank
  }
  /** Taller than wide, judged by the part of the view that is free for the truck. */
  get tall() { const [a, b, l, r] = this.insets?.() || []; return l === undefined ? this.cam.aspect < 1.1 : (this.host.clientWidth - l - r) / Math.max(1, this.host.clientHeight - a - b) < 1.8; }
  draw(t) {
    if (!this.warm) return this.warmUp(); let more = false;
    if (this.fly) {
      const u = this.fly, q = Math.min(1, (t - (u.t ??= t)) / u.ms), e = 1 - (1 - q) ** 3;
      this.cam.position.lerpVectors(u.p0, u.p1, e); this.c.target.lerpVectors(u.h0, u.h1, e); if (q < 1) more = true; else this.fly = null;
    }
    if (this.slide) {
      const q = Math.min(1, (t - (this.slide.t ??= t)) / this.slide.ms); this.matrix(this.slide.i, (1 - q) ** 3 * 2.4); this.mesh.instanceMatrix.needsUpdate = true;
      if (q < 1) more = true; else this.slide = null;
    }
    this.c.update(); this.r.render(this.s, this.cam); if (this.bin?.length) for (const f of this.bin.splice(0)) f(); this.onframe?.(); if (more) this.ask();
  }

  /** Takes something out of the scene. It is thrown away only after the next picture: its shaders are then in use by what replaced it, and the driver need not compile them again. */
  drop(g) { if (!g) return; this.s.remove(g); (this.bin ??= []).push(() => g.traverse((o) => { o.geometry?.dispose(); if (o.material) { o.material.map?.dispose(); o.material.dispose(); } })); }
  /** Draws the vehicle from its own figures: a tractor and semi-trailer, a rigid truck or a panel van. An own size gets the truck it usually sits on, but no scales, because its axles are unknown.
   * `floor`: height of the load floor above the road, cm. */
  vehicle(v, floor = floorOf(null, v)) {
    const own = kindOf(v) === 'unknown', like = own ? looksLike(v) : null, kind = !own ? kindOf(v) : !like ? 'unknown' : like === 'std' ? 'artic' : 'rigid2', van = own ? like === 'van' : kind === 'rigid2' && v.payload_max_kg < 2000, light = own ? like === 't7' : kind === 'rigid2' && !van && v.payload_max_kg < 6000, Y = -floor * K;
    this.drop(this.rig); this.clear(); this.v = v; const G = this.rig = new THREE.Group(), L = v.length_cm * K, W = v.width_cm * K, H = v.height_cm * K; this.s.add(G);
    const std = (color, o = {}) => new THREE.MeshStandardMaterial({ color, roughness: .85, metalness: 0, envMapIntensity: .6, ...o });
    const box = (x0, x1, y0, y1, z0, z1, m, cast = true) => { const q = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), m); q.position.set((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2); q.castShadow = cast; q.receiveShadow = true; G.add(q); return q; };
    const flat = (to, w, h, m, x, y, z) => { const q = new THREE.Mesh(new THREE.PlaneGeometry(w, h), m); q.rotation.x = -Math.PI / 2; q.position.set(x, y, z); to.add(q); return q; };
    const lines = (to, pts, color, opacity) => { const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)); const q = new THREE.LineSegments(b, new THREE.LineBasicMaterial({ color, transparent: true, opacity })); to.add(q); return q; };
    if (!this.ground) { // drawing-board floor, ruled every 5 m
      const g = this.ground = new THREE.Group(), R = []; this.s.add(g); for (let i = -100; i <= 100; i += 5) R.push(i, GROUND, -100, i, GROUND, 100, -100, GROUND, i, 100, GROUND, i);
      lines(g, R, 0x1B1C1D, .07); flat(g, 240, 240, new THREE.ShadowMaterial({ opacity: .2, color: 0x000000 }), 0, GROUND + .002, 0).receiveShadow = true;
    }
    this.ground.position.y = Y - GROUND; this.axleAt = {}; this.lamp = {}; this.cg = null; this.cab = [];
    // deck with a mark on every metre
    const tc = document.createElement('canvas'); tc.width = 2048; tc.height = 370; const q = tc.getContext('2d'); q.fillStyle = '#B4B6B5'; q.fillRect(0, 0, 2048, 370); q.fillStyle = '#8E9190'; for (let m = 1; m < L; m++) q.fillRect(m / L * 2048 - 1, 0, 2, 370);
    const tt = new THREE.CanvasTexture(tc); tt.colorSpace = THREE.SRGBColorSpace; tt.anisotropy = 8; flat(G, L, W, std(0xffffff, { map: tt }), L / 2, -.002, 0).receiveShadow = true;
    for (const o of v.obstacles_cm || []) box(o.x0 * K, o.x1 * K, 0, o.h * K, W / 2 - o.y1 * K, W / 2 - o.y0 * K, std(0x8B8F8F)); // wheel arches, as the solver sees them
    const g2 = own ? { front_axle_x_cm: van ? -156 : -70, rear_axle_x_cm: v.length_cm * (van ? .64 : .7) } : v.gear, xk = kind === 'artic' ? (own ? 1.6 : v.kingpin_x_cm * K) : 0, xb = kind === 'artic' ? (own ? L - 3.3 : v.rear_bogie_x_cm * K) : 0, frame = new THREE.Group(), into = (q) => { frame.add(q); return q; }, steel = std(0x6C7071), rail = std(0x3A3D3F), end = std(0xA7ABAB);
    box(0, L, -.14, -.012, -W / 2 - .03, W / 2 + .03, steel); 
    if (kind === 'artic') for (const z of [-.45, .45]) box(Math.min(.3, xk - .5), Math.max(L - .1, xb + 1.95), -.42, -.14, z - .06, z + .06, steel);
    const e = .035, w = .028; for (const z of [-W / 2 - e, W / 2 + e]) { into(box(-w, L + w, H, H + w * 1.4, z - w / 2, z + w / 2, rail, false)); for (const x of [-w, L]) into(box(x, x + w, -.02, H, z - w / 2, z + w / 2, rail, false)); } into(box(L, L + w, H, H + w * 1.4, -W / 2 - e, W / 2 + e, rail, false));
    const cage = [], n = Math.max(2, Math.round(L / 1.7)); for (let i = 1; i < n; i++) { const x = L * i / n; for (const z of [-W / 2 - e, W / 2 + e]) cage.push(x, 0, z, x, H, z); cage.push(x, H + .02, -W / 2 - e, x, H + .02, W / 2 + e); } lines(frame, cage, 0x3A3D3F, .22);
    into(box(-.07, -.015, -.02, H + .04, -W / 2 - .04, W / 2 + .04, end)); G.add(frame); this.frame = frame;
    const low = this.low = new THREE.Group(); for (const z of [-W / 2 - e, W / 2 + e]) low.add(box(-w, L + w, -.02, .4, z - w / 2, z + w / 2, end)); low.add(box(-.07, -.015, -.02, .4, -W / 2 - .04, W / 2 + .04, end)); G.add(low); low.visible = false; // open bed: low boards instead of the cage
    const roof = this.roof = box(-.05, L + .03, H + .01, H + .05, -W / 2 - .05, W / 2 + .05, std(0xC9CCCB, { transparent: true, opacity: .55, depthWrite: false }), false); roof.visible = false;
    this.anchor = { front: new THREE.Vector3(0, H + .1, -W / 2), rear: new THREE.Vector3(L, H + .1, -W / 2) };
    if (kind === 'unknown') { // no wheels, no cab, no scale: only where the cargo's weight acts, as a line on the ground
      box(.02, L - .02, Y, -.14, -W / 2 + .06, W / 2 - .06, std(0x8B8F8F)); const m = this.cg = new THREE.Group(), ink = new THREE.MeshBasicMaterial({ color: 0x1B1C1D }); G.add(m);
      const bar = new THREE.Mesh(new THREE.BoxGeometry(.03, .012, W + 1.1), ink); bar.position.y = Y + .01; m.add(bar); for (const z of [-W / 2 - .02, W / 2 + .02]) { const d = new THREE.Mesh(new THREE.BoxGeometry(.12, .12, .02), ink); d.position.set(0, -.07, z); d.rotation.z = Math.PI / 4; m.add(d); } m.visible = false;
      this.bounds = new THREE.Box3(new THREE.Vector3(-.1, Y, -W / 2 - .5), new THREE.Vector3(L + .1, H + .1, W / 2 + .5)); this.rigBox = this.bounds.clone(); this.light(); return;
    }
    // axles; each group stands on its own weigh plate, lit with the state of that scale
    const rigid = kind === 'rigid2', xt = xk - .1, xs = rigid ? g2.front_axle_x_cm * K : xt - 3.7, xr = rigid ? g2.rear_axle_x_cm * K : 0, R = van ? .35 : light || floor < 100 ? .42 : .5, tyre = std(0x2B2D2E), hub = std(0xB9BBBA);
    const cyl = (r, h) => new THREE.CylinderGeometry(r, r, h, 40).rotateX(Math.PI / 2), track = W / 2 - (van ? -.05 : .14), wide = van ? .22 : .32, tg = cyl(R, wide), hg = cyl(R * .54, wide + .015), ng = cyl(R * .2, wide + .04);
    const wheel = (x) => { for (const z of [-track, track]) for (const [ge, m] of [[tg, tyre], [hg, hub], [ng, steel]]) { const o = new THREE.Mesh(ge, m); o.position.set(x, Y + R + .03, z); o.castShadow = ge === tg; G.add(o); } };
    for (const [id, xs_] of rigid ? [['front', [xs]], ['rear', [xr]]] : [['front', [xs]], ['drive', [xt]], ['bogie', [xb - 1.31, xb, xb + 1.31]]]) {
      xs_.forEach(wheel); if (own) continue; const a = xs_[0] - R - .12, b = xs_.at(-1) + R + .12, m = this.lamp[id] = new THREE.MeshBasicMaterial({ color: STATUS.ok }); box(a, b, Y, Y + .03, -W / 2 - .28, W / 2 + .28, std(0xC4C6C5), false);
      for (const z of [-W / 2 - .28, W / 2 + .28]) box(a, b, Y + .004, Y + .04, z - .035, z + .035, m, false); for (const x of [a, b]) box(x - .035, x + .035, Y + .004, Y + .04, -W / 2 - .3, W / 2 + .3, m, false);
      this.axleAt[id] = [a, b].map((x) => new THREE.Vector3(x, Y, W / 2 + .3));
    }
    const paint = std(0xA7ABAB, { roughness: .8 }), dark = std(0x3A3D3F), glass = std(0x45494B, { roughness: .35 }), W2 = W / 2;
    const rigTop = (x, top) => this.cab.push({ x: x / K, top: top / K }), plate = (pts, depth, m, z, side) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => s[i ? 'lineTo' : 'moveTo'](x, y)); s.closePath(); const q = new THREE.Mesh(new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: false }), m); q.position.set(xs, Y, side > 0 ? z : z - depth); q.castShadow = depth > .1; G.add(q); return q; };
    const arch = (x, r, f, z) => { const o = new THREE.Mesh(new THREE.CircleGeometry(r, 40, 0, Math.PI), dark); o.position.set(x, Y + R, f + z * .004); if (z < 0) o.rotation.y = Math.PI; G.add(o); };
    if (van) this.van(-xs, { W2: W2 + .12, plate, arch, paint, dark, glass, box, xs, xr, L, H, Y });
    else {
      const nose = rigid ? (light ? -1.2 : -1.38) : -1.025, back = rigid ? .5 : 1.125, top = light ? 2.75 : 3.375, k = nose + 1.025; // cab, measured from the steer axle
      box(xs - .6, rigid ? L - .1 : xt + .7, Y + .5, Y + (light ? .7 : .78), -.42, .42, steel); const cab = new THREE.Mesh(new THREE.RoundedBoxGeometry(back - nose, top - .625, W - .02, 6, .18), paint); cab.position.set(xs + (nose + back) / 2, Y + (top + .625) / 2, 0); cab.castShadow = true; G.add(cab); rigTop(xs + nose, top);
      if (!rigid && H - Y > 3.6) { plate([[-.55, 3.36], [1.1, 3.36], [1.1, 3.9], [.75, 3.88]], W - .3, paint, -W2 + .15, 1); rigTop(xs + .75, 3.9); } // roof deflector
      if (rigid) for (const z of [-1, 1]) box(xs + R + .45, xr - R - .25, Y + .45, Y + .85, z * (W2 - .22) - .16, z * (W2 - .22) + .16, dark); else box(xs + 1.15, xt + .55, Y + .55, Y + 1.0, -W2 + .1, W2 - .1, dark); // tank and side guards
      box(xs + nose - .035, xs + nose + .045, Y + .72, Y + 1.55, -W2 + .25, W2 - .25, dark, false); box(xs + nose - .075, xs + (rigid ? nose + .5 : .1), Y + .5 - (light ? .08 : 0), Y + .72, -W2 + .02, W2 - .02, dark);
      for (const z of [-1, 1]) {
        const f = z * (W2 - .008), low = light ? 1.62 : 2.02, high = light ? 2.36 : 2.86; arch(xs, R + .14, f, z);
        plate([[k - .86, low], [k + .08 + (rigid ? .22 : 0), low], [k + .08 + (rigid ? .22 : 0), high], [k - .62, high]], .014, glass, f, z); // side window
        box(xs + k + .16 + (rigid ? .22 : 0), xs + k + .172 + (rigid ? .22 : 0), Y + 1.2, Y + top - .275, f - .006, f + .006, dark, false); box(xs + k - .1, xs + k + .06, Y + low - .2, Y + low - .16, f - .012, f + .012, dark, false);
        box(xs + nose + .025, xs + nose + .145, Y + low + .03, Y + low + .58, z * (W2 + .16) - .05, z * (W2 + .16) + .05, dark); box(xs + nose - .045, xs + nose + .005, Y + .8, Y + .98, z * (W2 - .36) - .16, z * (W2 - .36) + .16, end, false);
      }
      box(xs + nose - .02, xs + nose + .025, Y + (light ? 1.6 : 1.95), Y + (light ? 2.45 : 2.95), -W2 + .2, W2 - .2, glass, false);
      this.bounds = new THREE.Box3(new THREE.Vector3(xs + nose - .075, Y, -W2 - .3), new THREE.Vector3(Math.max(L, rigid ? 0 : xb + 1.95) + .05, H + .1, W2 + .3));
    }
    this.rigBox = this.bounds.clone(); this.light();
    if (own) { const m = this.cg = new THREE.Group(), ink = new THREE.MeshBasicMaterial({ color: 0x1B1C1D }), bar = new THREE.Mesh(new THREE.BoxGeometry(.03, .012, W + 1.1), ink); bar.position.y = Y + .01; m.add(bar); m.visible = false; G.add(m); } // where the cargo's weight acts, as a line on the road
  }
  /** Nose of a long, high-roof panel van; the load space behind it stays open like every other. */
  van(d, { W2, plate, arch, paint, dark, glass, box, xs, xr, L, H, Y }) {
    const roof = H - Y + .1; // d: steer axle to front wall
    plate([[-1.0, .34], [-1.04, .62], [-1.0, .98], [-.86, 1.12], [-.2, 1.34], [.62, 2.2], [.95, 2.44], [d - .07, roof], [d - .07, .34]], 2 * W2, paint, -W2, 1);
    const g = plate([[-.16, 1.39], [.6, 2.185], [.57, 2.215], [-.2, 1.42]], 2 * W2 - .3, glass, -W2 + .15, 1); g.castShadow = false;
    box(xs - 1.07, xs - .9, Y + .3, Y + .6, -W2 + .03, W2 - .03, dark); box(d + xs, L, Y + .34, -.14, -W2 + .04, W2 - .04, paint);
    for (const z of [-1, 1]) {
      const f = z * W2; arch(xs, .46, f, z); arch(xr, .46, z * (W2 - .04), z); plate([[.0, 1.42], [.95, 1.42], [.95, 2.2], [.7, 2.1]], .012, glass, f, z); box(xs + 1.02, xs + 1.03, Y + .5, Y + 2.3, f - .005, f + .005, dark, false);
      box(xs + .02, xs + .14, Y + 1.42, Y + 1.72, z * (W2 + .13) - .08, z * (W2 + .13) + .08, dark); box(xs - 1.03, xs - .9, Y + .82, Y + 1.0, z * (W2 - .24) - .17, z * (W2 - .24) + .17, dark, false);
    }
    this.bounds = new THREE.Box3(new THREE.Vector3(xs - 1.08, Y, -W2 - .3), new THREE.Vector3(L + .05, H + .12, W2 + .3));
  }
  /** Where the cargo's weight acts, cm from the front wall. Only drawn when there are no axles to show instead. */
  gravity(x) { if (!this.cg) return; this.cg.visible = x !== null; if (x === null) return; this.cg.position.x = x * K; this.axleAt.cg = [x * K - .3, x * K + .3].map((q) => new THREE.Vector3(q, this.bounds.min.y, this.v.width_cm / 2 * K + .5)); this.ask(); }
  /** The truck as it stands on the road: a closed roof or an open bed, cargo above it, and its overall height as a dimension line beside the cab. null clears it. */
  road(o) {
    this.drop(this.extra); this.extra = this.mark = null; if (this.frame) { this.frame.visible = !(o && o.open); this.low.visible = !!(o && o.open); this.roof.visible = !!(o && !o.open); } if (!o) { this.ask(); return; }
    const L = this.v.length_cm * K, W = this.v.width_cm * K, Y = this.ground.position.y + GROUND, top = Y + o.top * K, x = this.rigBox.min.x - .9, z = W / 2, e = this.extra = new THREE.Group(), ink = new THREE.MeshBasicMaterial({ color: 0x1B1C1D });
    const bar = (x0, x1, y0, y1) => { const q = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, y1 - y0, .03), ink); q.position.set((x0 + x1) / 2, (y0 + y1) / 2, z); e.add(q); }; bar(x - .015, x + .015, Y, top); bar(x - .22, x + .22, Y, Y + .03); bar(x - .22, x + .22, top - .03, top);
    const b = new THREE.BufferGeometry(); b.setAttribute('position', new THREE.Float32BufferAttribute([x, top, z, L, top, z], 3)); e.add(new THREE.Line(b, new THREE.LineBasicMaterial({ color: 0x1B1C1D, transparent: true, opacity: .45 })));
    if (o.over) { const q = new THREE.Mesh(new THREE.BoxGeometry(L * .4, o.over * K, W * .72), new THREE.MeshStandardMaterial({ color: 0x7D8284, roughness: .95, metalness: 0, envMapIntensity: .6 })); q.position.set(L * .55, (o.base + o.over / 2) * K, 0); q.castShadow = true; e.add(q); }
    this.s.add(e); this.mark = new THREE.Vector3(x, top, z); this.ask();
  }
  light() { // the shadow camera covers whatever is parked
    const B = this.bounds, c = B.getCenter(new THREE.Vector3()), r = B.getSize(new THREE.Vector3()).length() * .56, k = this.key; k.position.set(c.x + r * .25, r * 1.5, c.z + r * .55); k.target.position.set(c.x, 0, c.z);
    Object.assign(k.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: .5, far: r * 4 }); k.shadow.camera.updateProjectionMatrix();
  }
  clear() { for (const g of this.copies || []) { this.s.remove(g); for (const m of g.lamps) m.dispose(); } this.copies = []; }

  /** lanes: [{ boxes, x, z, lamps }], the first one at the origin. One lane is the normal view; several stand side by side for comparison. */
  load(lanes, colorOf) {
    if (this.mesh) { const old = this.mesh; this.s.remove(old); (this.bin ??= []).push(() => { old.geometry.dispose(); old.material.dispose(); old.dispose(); }); } this.atlas.value?.dispose(); this.slide = null; this.clear(); this.bounds = this.rigBox.clone();
    for (const l of lanes.slice(1)) {
      const g = this.rig.clone(), own = new Map(Object.entries(this.lamp).map(([k, m]) => [m, new THREE.MeshBasicMaterial({ color: STATUS[l.lamps[k]] })])); g.traverse((o) => { if (own.has(o.material)) o.material = own.get(o.material); });
      g.lamps = [...own.values()]; g.position.set(l.x, 0, l.z); this.s.add(g); this.copies.push(g); this.bounds.union(this.rigBox.clone().translate(g.position));
    }
    this.multi = lanes.length > 1; this.lamps(lanes[0].lamps || {}); this.light();
    const all = lanes.flatMap((l) => l.boxes.map((p) => ({ p, x: l.x || 0, z: l.z || 0 }))), { tx, at } = labelAtlas([...new Set(all.map((a) => a.p.sku))]), n = Math.max(1, all.length), g = this.unit.clone(), W = this.v.width_cm / 2; this.atlas.value = tx;
    const attr = (k, s) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(n * s), s); g.setAttribute(k, a); return a; }, aS = attr('aS', 3), aA = attr('aA', 4); this.aC = attr('aC', 3); this.aF = attr('aF', 1);
    const m = this.mesh = new THREE.InstancedMesh(g, boxMaterial(this.atlas), n); m.frustumCulled = false; m.castShadow = m.receiveShadow = true; m.count = 0; this.s.add(m);
    this.boxes = all.map(({ p, x, z }, i) => {
      aS.setXYZ(i, p.dx, p.dz, p.dy); aA.setXYZW(i, ...(at.get(p.sku) || [0, 0, 0, 0]));
      return { p, box: new THREE.Box3(new THREE.Vector3(p.x * K + x, p.z * K, (W - p.y - p.dy) * K + z), new THREE.Vector3((p.x + p.dx) * K + x, (p.z + p.dz) * K, (W - p.y) * K + z)) };
    });
    this.boxes.forEach((_, i) => this.matrix(i)); this.paint(colorOf);
  }
  paint(colorOf) { const c = new THREE.Color(); this.boxes.forEach(({ p }, i) => { c.set(colorOf(p, i)); this.aC.setXYZ(i, c.r, c.g, c.b); }); this.aC.needsUpdate = true; this.ask(); }
  matrix(i, off = 0) {
    const { box: B } = this.boxes[i], M = this.M ??= new THREE.Matrix4(), g = .004;
    M.makeScale(B.max.x - B.min.x - g, B.max.y - B.min.y - g, B.max.z - B.min.z - g).setPosition((B.min.x + B.max.x) / 2 + off, (B.min.y + B.max.y) / 2, (B.min.z + B.max.z) / 2); this.mesh.setMatrixAt(i, M);
  }
  show(n, { slideMs = 0, hover = -1 } = {}) { // `marked`: product code whose boxes are outlined while its row is under the pointer
    if (this.slide) { this.matrix(this.slide.i); this.slide = null; }
    this.shown = n; this.mesh.count = n; for (let i = 0; i < n; i++) this.aF.setX(i, i === hover || this.boxes[i].p.sku === this.marked ? 2 : i === n - 1 && n < this.boxes.length ? 1 : 0);
    if (slideMs && n) { this.slide = { i: n - 1, ms: slideMs }; this.matrix(n - 1, 2.4); }
    this.aF.needsUpdate = this.mesh.instanceMatrix.needsUpdate = true; this.ask();
  }
  lamps(s) { for (const k in s) this.lamp[k]?.color.setHex(STATUS[s[k]]); this.ask(); }
  pick(x, y) {
    this.ray.setFromCamera(new THREE.Vector2(x / this.host.clientWidth * 2 - 1, 1 - y / this.host.clientHeight * 2), this.cam); const v = new THREE.Vector3(); let best = -1, d = Infinity;
    for (let i = 0; i < this.shown; i++) if (this.ray.ray.intersectBox(this.boxes[i].box, v)) { const q = v.distanceToSquared(this.ray.ray.origin); if (q < d) { d = q; best = i; } } return best;
  }
  project(v) { const q = v.clone().project(this.cam); return q.z > 1 ? null : [(q.x + 1) / 2 * this.host.clientWidth, (1 - q.y) / 2 * this.host.clientHeight]; }
  look(name, now, ms = 520) { // fit the whole rig for a named view, then centre it
    this.view = name; this.manual = false; const B = this.bounds.clone(); if (!this.multi && (name === 'rear' || name === 'top')) B.min.x = -.2; if (name === 'road' && this.mark) { B.max.y = Math.max(B.max.y, this.mark.y); B.min.x = Math.min(B.min.x, this.mark.x - .3); }
    const tall = this.tall, dir = new THREE.Vector3(...{ iso: this.multi ? (tall ? [.9, 1.1, 1] : [.36, .95, 1]) : tall ? [1.25, .80, 1] : [.72, .46, 1], top: [0, 1, .0001], side: [0, .07, 1], road: tall ? [-1.1, .42, 1] : [-.62, .26, 1], rear: [1, .14, .0001] }[name]).normalize(), h = B.getCenter(new THREE.Vector3()), k = this.cam.clone(), P = [];
    for (const a of [B.min.x, B.max.x]) for (const b of [B.min.y, B.max.y]) for (const c of [B.min.z, B.max.z]) P.push(new THREE.Vector3(a, b, c));
    const fit = (m) => { k.position.copy(h).addScaledVector(dir, m); k.lookAt(h); k.updateMatrixWorld(); let a = 9, b = -9, c = 9, d = -9; for (const v of P) { const q = v.clone().project(k); if (q.z > 1) return null; a = Math.min(a, q.x); b = Math.max(b, q.x); c = Math.min(c, q.y); d = Math.max(d, q.y); } return [a, b, c, d]; };
    const [top, foot, left = 0, right = 0] = this.insets?.() || [0, 0], H = this.host.clientHeight || 1, wide = this.host.clientWidth || 1, widest = 1.9 * (1 - (left + right) / wide), across = (left - right) / wide, tallest = Math.min(this.multi ? 1.6 : 1.5, 2 - 2 * (top + foot) / H), mid = (foot - top) / H; // stay clear of the text above and the readings below
    let m = 20; for (let r = 0; r < 4; r++) {
      let a = 3, b = 220; for (let i = 0; i < 24; i++) { const o = (a + b) / 2, q = fit(o); if (!q || q[1] - q[0] > widest || q[3] - q[2] > tallest) a = o; else b = o; } m = b;
      const q = fit(m), s = Math.tan(k.fov * Math.PI / 360) * m, X = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 0), Y = new THREE.Vector3().setFromMatrixColumn(k.matrixWorld, 1); h.addScaledVector(X, ((q[0] + q[1]) / 2 - across) * s * k.aspect).addScaledVector(Y, ((q[2] + q[3]) / 2 - mid) * s);
    }
    const p1 = h.clone().addScaledVector(dir, m); if (now) { this.cam.position.copy(p1); this.c.target.copy(h); this.fly = null; } else this.fly = { p0: this.cam.position.clone(), p1, h0: this.c.target.clone(), h1: h, ms }; this.ask();
  }
}
