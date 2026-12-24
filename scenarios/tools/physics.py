"""CONTRACT.md bolum 5'teki alti degismezin senaryo dogrulamasi icin bagimsiz hesabi."""
from collections import Counter, defaultdict
import math

T = 0.01  # cm toleransi


def ov(a0, a1, b0, b1):
    return min(a1, b1) - max(a0, b0)


def axles(v, boxes):
    """Statik moment: dorse darasi + yuk, kingpin ile arka boji arasinda paylasilir."""
    P = sum(b["weight_kg"] for b in boxes)
    kp, rb = v["kingpin_x_cm"], v["rear_bogie_x_cm"]
    mom = v["tare_kg"] * (v["tare_cg_x_cm"] - kp)
    mom += sum(b["weight_kg"] * (b["x"] + b["dx"] / 2 - kp) for b in boxes)
    bogie = mom / (rb - kp)
    king = v["tare_kg"] + P - bogie
    r = v["kingpin_to_front_ratio"]
    cgy = sum(b["weight_kg"] * (b["y"] + b["dy"] / 2) for b in boxes) / P if P else v["width_cm"] / 2
    cgx = sum(b["weight_kg"] * (b["x"] + b["dx"] / 2) for b in boxes) / P if P else 0
    # Yanal sapma yalniz yuk uzerinden (dara dahil edilirse sapma daha da kucuk cikar: bu siki yorum)
    return dict(payload=P, front=v["tractor_front_empty_kg"] + r * king,
                drive=v["tractor_drive_empty_kg"] + (1 - r) * king, bogie=bogie,
                lateral=abs(cgy - v["width_cm"] / 2), cg_x=cgx)


def axle_violations(v, boxes):
    a, l, out = axles(v, boxes), v["limits_kg"], []
    if a["payload"] > v["payload_max_kg"] + 1e-6: out.append(f"payload {a['payload']:.0f}")
    if a["front"] < l["front_min"]: out.append(f"front dusuk {a['front']:.0f}")
    if a["front"] > l["front_max"]: out.append(f"front {a['front']:.0f}")
    if a["drive"] > l["drive_max"]: out.append(f"drive {a['drive']:.0f}")
    if a["bogie"] > l["bogie_max"]: out.append(f"bogie {a['bogie']:.0f}")
    if a["lateral"] > v["max_lateral_cg_offset_cm"]: out.append(f"yanal {a['lateral']:.1f}cm")
    return out


def check(m, plan):
    """(ihlaller, arac metrikleri) dondurur."""
    v, bad, met = m["vehicle"], [], []
    L, W, H = v["length_cm"], v["width_cm"], v["height_cm"]
    items = {i["sku"]: i for i in m["items"]}
    cnt, ids = Counter(), Counter()
    if plan["unplaced"]: bad.append(("1", "unplaced dolu"))
    for t in plan["trucks"]:
        B = t["placements"]
        n = len(B)
        for b in B:
            it = items[b["sku"]]
            cnt[b["sku"]] += 1; ids[b["instance_id"]] += 1
            d = (it["length_cm"], it["width_cm"])
            ok = (b["dx"], b["dy"]) == d or (it["rotatable_xy"] and (b["dy"], b["dx"]) == d)
            if not ok or b["dz"] != it["height_cm"] or b["weight_kg"] != it["weight_kg"] or b["stop"] != it["stop"]:
                bad.append(("1", "olcu/agirlik/durak uyumsuz " + b["instance_id"]))
            if min(b["x"], b["y"], b["z"]) < -T or b["x"] + b["dx"] > L + T or b["y"] + b["dy"] > W + T or b["z"] + b["dz"] > H + T:
                bad.append(("1", "sinir disi " + b["instance_id"]))
        sup = defaultdict(list)
        for i in range(n):
            a = B[i]
            for j in range(n):
                if i == j: continue
                b = B[j]
                ox = ov(a["x"], a["x"] + a["dx"], b["x"], b["x"] + b["dx"])
                oy = ov(a["y"], a["y"] + a["dy"], b["y"], b["y"] + b["dy"])
                if oy <= T: continue
                oz = ov(a["z"], a["z"] + a["dz"], b["z"], b["z"] + b["dz"])
                if i < j and ox > T and oz > T: bad.append(("1", f"cakisma {a['instance_id']} {b['instance_id']}"))
                if ox > T and abs(b["z"] + b["dz"] - a["z"]) <= T: sup[i].append((j, ox * oy))
                if b["stop"] > a["stop"]:
                    if oz > T and b["x"] >= a["x"] + a["dx"] - T: bad.append(("5", f"koridor {a['instance_id']} <- {b['instance_id']}"))
                    if ox > T and b["z"] >= a["z"] + a["dz"] - T: bad.append(("5", f"ustunde {a['instance_id']} <- {b['instance_id']}"))
        load = [0.0] * n
        for i in sorted(range(n), key=lambda k: -B[k]["z"]):
            b = B[i]
            if b["z"] <= T: continue
            tot = sum(s for _, s in sup[i])
            if tot < 0.75 * b["dx"] * b["dy"] - 1e-6:
                bad.append(("2", "destek<%75 " + b["instance_id"]))
            if not tot: continue
            S = [B[j] for j, _ in sup[i]]
            for c, d in (("x", "dx"), ("y", "dy")):
                mid = b[c] + b[d] / 2
                if not min(max(s[c], b[c]) for s in S) - T <= mid <= max(min(s[c] + s[d], b[c] + b[d]) for s in S) + T:
                    bad.append(("2", "agirlik merkezi desteksiz " + b["instance_id"]))
            for j, s in sup[i]:
                load[j] += (b["weight_kg"] + load[i]) * s / tot
                if B[j]["load_step"] >= b["load_step"]: bad.append(("2", "load_step " + b["instance_id"]))
        peak = 0.0
        for i, b in enumerate(B):
            it = items[b["sku"]]
            if it["fragile"] and load[i] > 0: bad.append(("3", "kirilgan ustunde yuk " + b["instance_id"]))
            if load[i] > it["max_stack_load_kg"] + 1e-6:
                bad.append(("3", f"ezilme {b['instance_id']} {load[i]:.1f}>{it['max_stack_load_kg']}"))
            if it["max_stack_load_kg"]: peak = max(peak, load[i] / it["max_stack_load_kg"])
        bad += [("4", f"arac {t['truck_index']}: {x}") for x in axle_violations(v, B)]
        g = {items[b["sku"]]["incompatible_group"] for b in B} - {None}
        if len(g) > 1: bad.append(("6", f"karisik grup {sorted(g)}"))
        a = axles(v, B)
        a.update(n=n, crush=peak, fill=sum(b["dx"] * b["dy"] * b["dz"] for b in B) / (L * W * H),
                 used_len=max(b["x"] + b["dx"] for b in B))
        met.append(a)
    for s, it in items.items():
        if cnt[s] != it["quantity"]: bad.append(("1", f"adet {s} {cnt[s]}/{it['quantity']}"))
    if any(c > 1 for c in ids.values()): bad.append(("1", "tekrarlanan instance_id"))
    return bad, met


def lower_bound(m):
    """Kanitli arac alt siniri: agirlik, hacim, taban alani ve uyumsuz grup toplami."""
    v = m["vehicle"]
    vol, flo = v["length_cm"] * v["width_cm"] * v["height_cm"], v["length_cm"] * v["width_cm"]

    def lb(its):
        w = sum(i["weight_kg"] * i["quantity"] for i in its) / v["payload_max_kg"]
        h = sum(i["length_cm"] * i["width_cm"] * i["height_cm"] * i["quantity"] for i in its) / vol
        # H/2'den yuksek iki kutu ust uste gelemez: taban izleri ayrik olmak zorunda
        f = sum(i["length_cm"] * i["width_cm"] * i["quantity"] for i in its if i["height_cm"] > v["height_cm"] / 2) / flo
        return {"agirlik": math.ceil(w - 1e-9), "hacim": math.ceil(h - 1e-9), "taban": math.ceil(f - 1e-9)}
    r = lb(m["items"])
    gs = {i["incompatible_group"] for i in m["items"]} - {None}
    if gs: r["grup"] = sum(max(lb([i for i in m["items"] if i["incompatible_group"] == g]).values()) for g in gs)
    return max(r.values()), r
