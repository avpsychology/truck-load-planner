"""Cozucu yanal sapmayi yalniz yuke gore hesaplar; tek gecerli TIR varken iki TIR kullanir."""
from _ortak import *
its = [kalem(s, 1360, 120, 100, kg, 1, rotatable_xy=False, max_stack_load_kg=0) for s, kg in (("A", 1000), ("B", 500))]
m = manifest(its)
el = dict(scenario_id="qa", solver_name="el", runtime_ms=0, unplaced=[], trucks=[dict(truck_index=1, placements=[
    dict(instance_id=s + "#1", sku=s, stop=1, load_step=n, x=0, y=y, z=0, dx=1360, dy=120, dz=100, weight_kg=kg)
    for n, s, y, kg in ((1, "A", 2.5, 1000), (2, "B", 122.5, 500))])])
kod, s = denetle(m, el)
t = s["trucks"][0]
print("elle plan: evaluator cikis", kod, "| TIR", s["truck_count"], "| yanal (dara dahil)", t["lateral_cg_offset_cm"],
      "| yalniz yuk", t["cargo_only_lateral_cg_offset_cm"], "| ihlal", s["violation_count"])
_, p, _ = coz(manifest(its, max_lateral_cg_offset_cm=25))
print("kontrol, yanal sinir 25 cm: cozucu TIR", len(p["trucks"]))
kod, p, _ = coz(m)
print("sinir 12 cm: cozucu cikis", kod, "| TIR", len(p["trucks"]))
bekle(len(p["trucks"]) == 1, "evaluator'in gecerli saydigi 1 TIR'lik yerlesim bulunmali")
bitir()
