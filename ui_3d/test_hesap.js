// Kokpitin kantar hesabı evaluator ile aynı mı? node ui_3d/test_hesap.js <manifest> <plan> <skor> [...üçlüler]
const fs = require('fs'), vm = require('vm'), path = require('path');
const assert = require('assert');
const ctx = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, 'hesap.js'), 'utf8'), ctx);
for (const f of ['app.js', 'sahne.js']) new vm.Script(fs.readFileSync(path.join(__dirname, f), 'utf8'), { filename: f });
const H = ctx.window.Hesap, oku = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));
const a = process.argv.slice(2);
assert(a.length && a.length % 3 === 0, 'manifest plan skor üçlüleri gerekli');
let n = 0;
for (let i = 0; i < a.length; i += 3) {
  const m = oku(a[i]), p = oku(a[i + 1]), s = oku(a[i + 2]), v = H.aracProfili(m);
  assert.strictEqual(H.planDenetle(p), null);
  p.trucks.forEach((t, k) => {
    const h = H.aracHazirla(t, m), r = H.kantar(h.koliler, h.koliler.length, v), e = s.trucks[k];
    for (const [x, y] of [[r.on, e.front_kg], [r.tahrik, e.drive_kg], [r.dorse, e.bogie_kg], [Math.abs(r.yanal), Math.abs(e.lateral_cg_offset_cm)]])
      assert(Math.abs(x - y) < 0.01, `${a[i]} araç ${k + 1}: ${x} != ${y}`);
    assert.notStrictEqual(r.genel, 'asim');
    n++;
  });
}
console.log(`${n} araçta kokpit kantarı evaluator ile aynı`);
