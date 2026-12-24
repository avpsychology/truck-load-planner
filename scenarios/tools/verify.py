#!/usr/bin/env python3
"""Diskteki dosyalari bastan dogrular (tanik, baseline CLI, CSV, sema) ve READY.md yazar."""
import csv, json, os, re, subprocess, sys, tempfile
from collections import Counter
from importlib.machinery import SourceFileLoader
from pathlib import Path
sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(__file__))
import jsonschema
from catalog import SCENARIOS
from generate import TIR, build_wall
from physics import axles, check, lower_bound

ROOT = Path(__file__).resolve().parent.parent
base = SourceFileLoader("run_baseline", str(ROOT / "run_baseline")).load_module()

num, pos, st = {"type": "number", "minimum": 0}, {"type": "number", "exclusiveMinimum": 0}, {"type": "string", "minLength": 1}
integer = {"type": "integer", "minimum": 1}


def obj(**p): return {"type": "object", "properties": p, "required": list(p), "additionalProperties": False}
def arr(i, n=0): return {"type": "array", "items": i, "minItems": n}


MANIFEST = obj(scenario_id=st, freight_cost_per_truck_eur=pos, vehicle=obj(
    name=st, length_cm=pos, width_cm=pos, height_cm=pos, payload_max_kg=pos, tare_kg=pos, tare_cg_x_cm=pos, kingpin_x_cm=pos,
    rear_bogie_x_cm=pos, tractor_front_empty_kg=pos, tractor_drive_empty_kg=pos, kingpin_to_front_ratio=pos,
    limits_kg=obj(front_min=pos, front_max=pos, drive_max=pos, bogie_max=pos), max_lateral_cg_offset_cm=pos),
    stops=arr(integer, 1), items=arr(obj(
        sku=st, name=st, length_cm=pos, width_cm=pos, height_cm=pos, weight_kg=pos, quantity=integer, stop=integer,
        rotatable_xy={"type": "boolean"}, fragile={"type": "boolean"}, max_stack_load_kg=num,
        incompatible_group={"type": ["string", "null"]}), 1))
PLAN = obj(scenario_id=st, solver_name=st, runtime_ms=num, unplaced=arr(st), trucks=arr(obj(truck_index=integer, placements=arr(obj(
    instance_id=st, sku=st, stop=integer, load_step=integer, x=num, y=num, z=num, dx=pos, dy=pos, dz=pos, weight_kg=pos), 1)), 1))


def run_baseline(path):
    with tempfile.TemporaryDirectory() as d:
        subprocess.run([str(ROOT / "run_baseline"), "--input", str(path), "--output", d + "/p.json"], check=True)
        return json.load(open(d + "/p.json", encoding="utf-8"))


def flush_left_lateral(sid, v):
    """Tanik duvarlar aynalanmadan sol duvara yaslansa olusacak en buyuk yanal sapma."""
    sc = next(s for s in SCENARIOS if s["id"] == sid)
    sku, worst = {r[0]: r for r in sc["skus"]}, 0
    for truck in sc["trucks"]:
        boxes = []
        for text, n, _ in truck:
            wall, _ = build_wall(text, sku, v["width_cm"])
            y0 = min(b["y"] for b in wall)
            boxes += [dict(b, y=b["y"] - y0) for b in wall] * n
        worst = max(worst, axles(v, boxes)["lateral"])
    return worst


def tr_num(s):
    s = re.sub(r"[^\d.,]", "", s)
    return float(s.replace(".", "").replace(",", ".")) if s else 0.0


# Sutun sirasi: kod, ad, boy, en, yukseklik, kg, adet, durak, cevrilir, kirilgan, max yuk, grup
CSVS = {"01_inegol_mobilya_ceki_listesi.csv": (0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11),
        "02_gebze_metal_ambalaj_ceki_listesi.csv": (1, 2, 4, 3, 5, 6, 7, 11, 10, 9, 8, None),
        "03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv": (0, 1, 2, 3, 4, 5, 6, 7, 9, 8, 10, 11)}


def csv_manifest(name, c):
    items = []
    for r in csv.reader(open(ROOT / "sample_dirty_csv" / name, encoding="utf-8-sig"), delimiter=";"):
        r = [x.strip() for x in r]
        if not r or not re.fullmatch(r"[A-Z]{3}-\w{3}", r[c[0]] if len(r) > c[0] else ""): continue
        assert len(r) == 12, (name, r)
        yes = lambda s: s.lower().startswith("e")
        items.append(dict(sku=r[c[0]], name=r[c[1]], length_cm=tr_num(r[c[2]]), width_cm=tr_num(r[c[3]]), height_cm=tr_num(r[c[4]]),
                          weight_kg=tr_num(r[c[5]]), quantity=int(tr_num(r[c[6]])), stop=int(r[c[7]]), rotatable_xy=yes(r[c[8]]),
                          fragile=yes(r[c[9]]), max_stack_load_kg=tr_num(r[c[10]]),
                          incompatible_group=({"KİMYA": "kimya", "Gıda": "gida"}[r[c[11]]] if c[11] is not None and r[c[11]] else None)))
    return dict(scenario_id=name[:-4], freight_cost_per_truck_eur=4200, vehicle=TIR, stops=sorted({i["stop"] for i in items}), items=items)


tot = lambda m, f: sum(f(i) * i["quantity"] for i in m["items"])
kg = lambda m: tot(m, lambda i: i["weight_kg"])
m3 = lambda m: tot(m, lambda i: i["length_cm"] * i["width_cm"] * i["height_cm"]) / 1e6
tr = lambda x, d=0: f"{x:,.{d}f}".translate(str.maketrans(",.", ".,"))

main, axle, trap, csvt, docs, fail = [], [], [], [], [], []
for p in sorted(ROOT.glob("dev/*.json")) + sorted(ROOT.glob("held_out/*.json")):
    m = json.load(open(p, encoding="utf-8"))
    w = json.load(open(ROOT / "witness" / p.parent.name / p.name, encoding="utf-8"))
    b = run_baseline(p)
    bw, met = check(m, w); bb, bmet = check(m, b)
    lb, parts = lower_bound(m)
    if bw or bb or len(met) != lb: fail.append((p.name, bw[:3], bb[:3], lb, len(met)))
    docs += [(MANIFEST, m), (PLAN, w), (PLAN, b)]
    sid, v = m["scenario_id"], m["vehicle"]
    vol = v["length_cm"] * v["width_cm"] * v["height_cm"] / 1e6
    why = "+".join(k for k in parts if parts[k] == lb)
    main.append(f"| `{sid}` | {lb} ({why}) | {len(met)} | {len(bmet)} | {len(m['items'])} / {tot(m, lambda i: 1)} | {tr(kg(m))} | {tr(m3(m), 1)} | %{100 * m3(m) / vol / lb:.0f} | {tr(v['max_lateral_cg_offset_cm'])} |")
    for i, a in enumerate(met, 1):
        axle.append(f"| `{sid[:7].rstrip('_')}` / {i} | {tr(a['payload'])} | {tr(a['front'])} | {tr(a['drive'])} | {tr(a['bogie'])} | {tr(a['lateral'], 1)} | {tr(a['cg_x'])} | %{100 * a['crush']:.0f} |")
    na, _ = check(m, base.to_plan(m, base.pack(m, repair=False)))
    ns, _ = check(m, base.to_plan(m, base.pack(m, repair=False, use_stops=False)))
    ax = [t for k, t in na if k == "4"]; li = Counter(k for k, _ in ns)["5"]
    lat = flush_left_lateral(sid, v)
    trap.append(f"| `{sid}` | {'; '.join(ax) or 'yok'} | {li if len(m['stops']) > 1 else '-'} | {tr(lat, 1)} / {tr(v['max_lateral_cg_offset_cm'])}{' **ihlal**' if lat > v['max_lateral_cg_offset_cm'] else ''} |")
for n, c in CSVS.items():
    m = csv_manifest(n, c)
    with tempfile.NamedTemporaryFile("w", suffix=".json", encoding="utf-8") as f:
        json.dump(m, f); f.flush(); b = run_baseline(f.name)
    bad, met = check(m, b)
    if bad: fail.append((n, bad[:3]))
    docs.append((MANIFEST, m))
    csvt.append(f"| `{n}` | {len(m['items'])} | {tot(m, lambda i: 1)} | {tr(kg(m), 2)} | {tr(m3(m), 3)} | {len(met)} |")

for schema, d in docs:  # sema dogrulamasi: en sonda, tek gecis
    try: jsonschema.validate(d, schema)
    except jsonschema.ValidationError as e: fail.append((d["scenario_id"], "SEMA", e.message))
print(f"sema: {len(docs)} belge; hata: {fail or 'yok'}")
if fail: sys.exit(1)

nl = "\n"
(ROOT / "READY.md").write_text(f"""# Senaryolar hazır

12 senaryonun hepsi `CONTRACT.md` şemasına uyuyor ve çözülebilir. Her biri için 0 ihlalli bir tanık plan var; tanığın araç sayısı kanıtlı alt sınıra eşit, yani "Alt sınır" sütunu aynı zamanda en iyi araç sayısı.

## Özet

| Senaryo | Alt sınır (belirleyen) | Tanık araç | Baseline araç | SKU / adet | Toplam kg | Toplam m³ | Alt sınırda doluluk | Yanal limit cm |
|---|---|---|---|---|---|---|---|---|
{nl.join(main)}

Alt sınır; ağırlık, hacim, taban alanı (H/2'den yüksek kutular üst üste gelemez) ve uyumsuz grup sınırlarının en büyüğüdür.

## Tanık planların kantar değerleri

Sınırlar: ön 5.200-7.500, tahrik ≤ 11.500, boji ≤ 24.000 kg. Yanal sapma yalnız yük üzerinden hesaplandı (dara katılırsa daha küçük çıkar). "Ezilme", en çok zorlanan kutunun limitine oranıdır.

| Senaryo / araç | Yük kg | Ön | Tahrik | Boji | Yanal cm | Yük CG x cm | Ezilme |
|---|---|---|---|---|---|---|---|
{nl.join(axle)}

## Tuzaklar gerçekten çalışıyor mu?

Baseline'ın kantar düzeltmesi ve durak sıralaması kapatılarak ölçüldü. "yok", saf dizilişin o senaryoda kantara takılmadığını gösterir. Yanal sütunu, tanık planın aynalama yapılmadan sol duvara yaslanmış halidir.

| Senaryo | Düzeltmesiz kantar ihlali | Durak sırası yok sayılırsa LIFO ihlali | Sola yaslı dizilişte yanal cm / limit |
|---|---|---|---|
{nl.join(trap)}

## Baseline

`./scenarios/run_baseline --input <manifest.json> --output <plan.json>`: her sıraya tek SKU koyar, sıraları ortalar, ilk uyan araca yükler. 12 senaryoda da geçerli plan üretir ama yer israf eder. Kasıtlı olarak zayıftır: buna göre hesaplanan tasarruf, deneyimli bir yükleme ekibine göre tasarruf demek değildir.

## Kirli CSV'ler: beklenen değerler

| Dosya | Ürün satırı | Toplam adet | Toplam kg | Toplam m³ | Baseline araç |
|---|---|---|---|---|---|
{nl.join(csvt)}

- `1.200 kg` = 1200 kg (nokta binlik), `120,5` = 120.5 cm; `1.050,5 kg` = 1050.5 kg.
- 02'de sütun sırası EN, sonra BOY.
- 03'te UTF-8 BOM, başlıktan önce iki satır ve sonda `TOPLAM` satırı var; `KİMYA` ve `Gıda` yazımları `kimya` ve `gida` olmalı.

## Kullanım notları

- `witness/` ve `tools/catalog.py` çözümleri içerir; `held_out/` ile birlikte çözücü geliştirirken okunmamalı.
- Yeniden üretim: `python3 -B scenarios/tools/generate.py && python3 -B scenarios/tools/verify.py` (`jsonschema` gerekir).
- 40'HC konteynerde araç geometrisi ve dara varsayılandan farklıdır; değerler manifestten okunmalı. Şasi değerleri (dara 9.200 kg, kingpin 90, boji 940 cm) benim varsayımımdır.
""", encoding="utf-8")
