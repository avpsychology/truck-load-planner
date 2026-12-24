"""Ortak yardimci. Her vaka: hata suruyorsa cikis 1 (BASARISIZ), duzeldiyse cikis 0."""
import json, os, subprocess, sys, tempfile, time
sys.dont_write_bytecode = True
KOK = os.path.abspath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", ".."))
ARAC = {"name": "TIR", "length_cm": 1360, "width_cm": 245, "height_cm": 270, "payload_max_kg": 24000,
        "tare_kg": 7200, "tare_cg_x_cm": 680, "kingpin_x_cm": 160, "rear_bogie_x_cm": 1030,
        "tractor_front_empty_kg": 4800, "tractor_drive_empty_kg": 3000, "kingpin_to_front_ratio": 0.22,
        "limits_kg": {"front_min": 5200, "front_max": 7500, "drive_max": 11500, "bogie_max": 24000},
        "max_lateral_cg_offset_cm": 12}
GECICI = tempfile.TemporaryDirectory()
_hata = []

def yol(ad):
    return os.path.join(GECICI.name, ad)

def csv_cevir(metin):
    """-> (cikis kodu, items | [], UYARI/HATA satirlari)"""
    with open(yol("g.csv"), "w", encoding="utf-8") as f:
        f.write(metin)
    if os.path.exists(yol("m.json")):
        os.remove(yol("m.json"))
    r = subprocess.run([KOK + "/export_ops/run_csv", "--input", yol("g.csv"), "--output", yol("m.json"),
                        "--freight-cost-eur", "4200"], capture_output=True, text=True)
    items = json.load(open(yol("m.json"), encoding="utf-8"))["items"] if os.path.exists(yol("m.json")) else []
    return r.returncode, items, [s for s in r.stderr.splitlines()
                                 if s.startswith(("UYARI", "HATA")) and "sütunu yok" not in s]

def kalem(sku, l, w, h, kg, adet, **ek):
    d = dict(sku=sku, name=sku, length_cm=l, width_cm=w, height_cm=h, weight_kg=kg, quantity=adet, stop=1,
             rotatable_xy=True, fragile=False, max_stack_load_kg=1000, incompatible_group=None)
    d.update(ek)
    return d

def manifest(items, **arac):
    return dict(scenario_id="qa", freight_cost_per_truck_eur=4200, vehicle=dict(ARAC, **arac),
                stops=sorted({i["stop"] for i in items}), items=items)

def coz(m, sinir=3000):
    """-> (cikis kodu, plan | None, duvar saati ms)"""
    json.dump(m, open(yol("m.json"), "w"))
    if os.path.exists(yol("p.json")):
        os.remove(yol("p.json"))
    t = time.monotonic()
    r = subprocess.run([KOK + "/solver/run", "--input", yol("m.json"), "--output", yol("p.json"),
                        "--time-limit-ms", str(sinir)], capture_output=True, text=True)
    ms = (time.monotonic() - t) * 1000
    return r.returncode, json.load(open(yol("p.json"))) if os.path.exists(yol("p.json")) else None, ms

def denetle(m, p):
    json.dump(m, open(yol("m.json"), "w"))
    json.dump(p, open(yol("p.json"), "w"))
    r = subprocess.run([KOK + "/evaluator/run", "--manifest", yol("m.json"), "--plan", yol("p.json")],
                       capture_output=True, text=True)
    return r.returncode, json.loads(r.stdout)

def bekle(kosul, mesaj):
    print(("GECTI      " if kosul else "BASARISIZ  ") + mesaj)
    if not kosul:
        _hata.append(mesaj)

def bitir():
    sys.exit(1 if _hata else 0)
