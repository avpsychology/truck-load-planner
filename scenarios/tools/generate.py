#!/usr/bin/env python3
"""12 senaryoyu uretir. Her manifest, once elle tasarlanmis bir tanik yuklemeden turetilir;
tanik plan physics.check ile alti degismeze karsi hesaplanir.

Duvar dili: "SKU:nxXny[r][*kat] + ... / ..."  -> '/' yan yana sutun, '+' ust uste katman, r = X-Y cevrik.
Duvar demeti: (metin, tekrar, bolge). Bolge = LIFO sirasi (0 en onde); siralama yalniz bolge icinde karisir."""
import json, os, random, re, sys
from pathlib import Path
sys.path.insert(0, os.path.dirname(__file__))
from physics import axles, check, lower_bound
from catalog import SCENARIOS

ROOT = Path(__file__).resolve().parent.parent
TIR = dict(name="13,60 m Tenteli TIR", length_cm=1360, width_cm=245, height_cm=270, payload_max_kg=24000,
           tare_kg=7200, tare_cg_x_cm=680, kingpin_x_cm=160, rear_bogie_x_cm=1030,
           tractor_front_empty_kg=4800, tractor_drive_empty_kg=3000, kingpin_to_front_ratio=0.22,
           limits_kg=dict(front_min=5200, front_max=7500, drive_max=11500, bogie_max=24000),
           max_lateral_cg_offset_cm=12)
# Ic olculer standart 40'HC; dara = sasi 5300 + konteyner 3900 kg
HC40 = dict(TIR, name="40ft HC Konteyner + Sasi", length_cm=1203, width_cm=235, height_cm=269, tare_kg=9200,
            tare_cg_x_cm=640, kingpin_x_cm=90, rear_bogie_x_cm=940)


def build_wall(text, sku, W):
    cols, y = [], 0
    for col in text.split("/"):
        z, cw, boxes = 0, 0, []
        for lay in col.split("+"):
            s, nx, ny, r, k = re.fullmatch(r"\s*([\w-]+):(\d+)x(\d+)(r?)(?:\*(\d+))?\s*", lay).groups()
            l, w, h = sku[s][1:4]
            dx, dy = (w, l) if r else (l, w)
            for _ in range(int(k or 1)):
                boxes += [dict(sku=s, x=i * dx, y=y + j * dy, z=z, dx=dx, dy=dy, dz=h, weight_kg=sku[s][4])
                          for i in range(int(nx)) for j in range(int(ny))]
                z += h
            cw = max(cw, int(ny) * dy)
        cols += boxes; y += cw
    assert y <= W, (text, y)
    for b in cols: b["y"] += (W - y) / 2
    return cols, max(b["x"] + b["dx"] for b in cols)


def arrange(walls, v, rng):
    """Duvar sirasi / aynalama / on bosluk icin aks ve yanal payi en buyuk dizilisi secer."""
    W, lim = v["width_cm"], v["limits_kg"]
    free = v["length_cm"] - sum(d for _, d, _ in walls)
    assert free >= 0, f"boy tasti {free}"
    agg = []
    for bx, d, z in walls:
        w = sum(b["weight_kg"] for b in bx)
        agg.append((w, sum(b["weight_kg"] * (b["x"] + b["dx"] / 2) for b in bx) / w,
                    sum(b["weight_kg"] * (b["y"] + b["dy"] / 2) for b in bx) / w, d, z))
    best = None
    for k in range(6000):
        o = list(range(len(walls))); rng.shuffle(o); o.sort(key=lambda i: agg[i][4])
        fl = [rng.random() < .5 for _ in o]
        gap = 0 if k % 2 else rng.uniform(0, free) // 5 * 5
        x, ps = gap, []
        for i, f in zip(o, fl):
            w, cx, cy, d, _ = agg[i]
            ps.append(dict(x=x + cx, y=W - cy if f else cy, dx=0, dy=0, weight_kg=w)); x += d
        a = axles(v, ps)
        s = min((lim["front_max"] - a["front"]) / 7500, (a["front"] - lim["front_min"]) / 5200, (lim["drive_max"] - a["drive"]) / 11500,
                (lim["bogie_max"] - a["bogie"]) / 24000, (v["max_lateral_cg_offset_cm"] - a["lateral"]) / 200) - gap * 1e-5
        if best is None or s > best[0]: best = (s, o, fl, gap)
    _, o, fl, x = best
    out = []
    for i, f in zip(o, fl):
        for b in walls[i][0]:
            b = dict(b); b["x"] += x
            if f: b["y"] = W - b["y"] - b["dy"]
            out.append(b)
        x += walls[i][1]
    return out


def build(sc):
    rng = random.Random(sc["id"])
    v = json.loads(json.dumps(HC40 if sc.get("hc") else TIR)); v["max_lateral_cg_offset_cm"] = sc["lat"]
    sku = {r[0]: r for r in sc["skus"]}
    qty, trucks = dict.fromkeys(sku, 0), []
    for ti, tw in enumerate(sc["trucks"], 1):
        walls = [build_wall(t, sku, v["width_cm"]) + (z,) for t, n, z in tw for _ in range(n)]
        pl = []
        for step, b in enumerate(arrange(walls, v, rng), 1):
            s = b["sku"]; qty[s] += 1
            pl.append(dict(instance_id=f"{s}#{qty[s]}", sku=s, stop=sku[s][8], load_step=step,
                           **{k: b[k] for k in ("x", "y", "z", "dx", "dy", "dz", "weight_kg")}))
        trucks.append(dict(truck_index=ti, placements=pl))
    items = [dict(sku=s, name=r[5], length_cm=r[1], width_cm=r[2], height_cm=r[3], weight_kg=r[4], quantity=qty[s],
                  stop=r[8], rotatable_xy=r[9], fragile=r[7], max_stack_load_kg=0 if r[7] else r[6],
                  incompatible_group=r[10]) for s, r in sku.items()]
    rng.shuffle(items)
    m = dict(scenario_id=sc["id"], freight_cost_per_truck_eur=sc["eur"], vehicle=v,
             stops=sorted({i["stop"] for i in items}), items=items)
    return m, dict(scenario_id=sc["id"], solver_name="tanik", runtime_ms=0, trucks=trucks, unplaced=[])


if __name__ == "__main__":
    fail = 0
    for sc in SCENARIOS:
        try: m, p = build(sc)
        except AssertionError as e: print(sc["id"], "TASARIM HATASI", e); fail = 1; continue
        bad, met = check(m, p)
        lb, parts = lower_bound(m)
        print(f"{sc['id']}: LB={lb} {parts} tanik={len(met)} adet={sum(a['n'] for a in met)}", "OK" if not bad else f"{len(bad)} IHLAL {bad[:4]}")
        for a in met: print("    " + " ".join(f"{k}={a[k]:.2f}" if a[k] < 20 else f"{k}={a[k]:.0f}" for k in a))
        fail |= bool(bad) or lb != len(met)
        for d, o in ((sc["set"], m), ("witness/" + sc["set"], p)):
            f = ROOT / d / f"{sc['id']}.json"; f.parent.mkdir(parents=True, exist_ok=True)
            f.write_text(json.dumps(o, ensure_ascii=False, indent=None if o is p else 2) + "\n", encoding="utf-8")
    sys.exit(fail)
