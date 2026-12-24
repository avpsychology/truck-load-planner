"""CONTRACT.md bolum 5'teki alti sert fizik degismezinin deterministik denetimi.

Birimler cm ve kg. Agirlik, durak, kirilganlik ve istif siniri plandan degil
manifestten okunur; planin beyani manifestle uyusmazsa bu ayrica R1 ihlalidir.
`# GUARD:<ad>` etiketli satirlar mutation_proof.py tarafindan tek tek sokulur.
"""
from __future__ import annotations

import json
import math
from bisect import bisect_left, bisect_right
from collections import defaultdict

TOL_CM = 0.01        # sozlesmedeki geometrik tolerans
TOL_KG = 1e-6        # yalniz kayan nokta gurultusu icin
TOL_DECLARED_KG = 0.01  # plandaki yuvarlanmis weight_kg beyani icin
EPS = 1e-9
MIN_SUPPORT = 0.75

R1 = "R1_BOUNDS_OVERLAP_COMPLETENESS"
R2 = "R2_GRAVITY_SUPPORT"
R3 = "R3_CRUSH_LOAD"
R4 = "R4_AXLE_LATERAL"
R5 = "R5_LIFO_ACCESS"
R6 = "R6_INCOMPATIBLE_GROUPS"

DEFAULT_VEHICLE = {
    "length_cm": 1360, "width_cm": 245, "height_cm": 270,
    "payload_max_kg": 24000, "tare_kg": 7200, "tare_cg_x_cm": 680,
    "kingpin_x_cm": 160, "rear_bogie_x_cm": 1030,
    "tractor_front_empty_kg": 4800, "tractor_drive_empty_kg": 3000,
    "kingpin_to_front_ratio": 0.22, "max_lateral_cg_offset_cm": 12,
}
DEFAULT_LIMITS = {"front_min": 5200, "front_max": 7500,
                  "drive_max": 11500, "bogie_max": 24000}


class InputError(Exception):
    """Girdi sema disi: fizik denetimi yapilamaz."""


# --------------------------------------------------------------- girdi okuma

def _reject_constant(token):
    raise InputError("JSON icinde sonlu olmayan sayi: %s" % token)


def load_json(path):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh, parse_constant=_reject_constant)
    except (OSError, ValueError) as exc:
        raise InputError("%s okunamadi: %s" % (path, exc))


def _get(obj, key, where):
    if not isinstance(obj, dict):
        raise InputError("%s bir nesne olmali" % where)
    if key not in obj:
        raise InputError("%s.%s eksik" % (where, key))
    return obj[key]


def _num(obj, key, where, minimum=None, positive=False):
    v = _get(obj, key, where)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise InputError("%s.%s sonlu bir sayi olmali" % (where, key))
    if positive and v <= 0:
        raise InputError("%s.%s > 0 olmali" % (where, key))
    if minimum is not None and v < minimum:
        raise InputError("%s.%s >= %s olmali" % (where, key, minimum))
    return v


def _int(obj, key, where, minimum=None):
    v = _num(obj, key, where, minimum)
    if v != int(v):
        raise InputError("%s.%s tam sayi olmali" % (where, key))
    return int(v)


def _typed(obj, key, where, typ):
    v = _get(obj, key, where)
    if not isinstance(v, typ):
        raise InputError("%s.%s tipi %s olmali" % (where, key, typ.__name__))
    return v


def parse_vehicle(manifest):
    raw = _typed(manifest, "vehicle", "manifest", dict)
    merged = dict(DEFAULT_VEHICLE, **raw)
    raw_limits = raw.get("limits_kg", {})
    if not isinstance(raw_limits, dict):
        raise InputError("vehicle.limits_kg bir nesne olmali")
    limits = dict(DEFAULT_LIMITS, **raw_limits)
    v = {k: _num(merged, k, "vehicle") for k in DEFAULT_VEHICLE}
    for k in ("length_cm", "width_cm", "height_cm", "payload_max_kg"):
        _num(merged, k, "vehicle", positive=True)
    v["limits_kg"] = {k: _num(limits, k, "vehicle.limits_kg") for k in DEFAULT_LIMITS}
    if v["rear_bogie_x_cm"] <= v["kingpin_x_cm"]:
        raise InputError("rear_bogie_x_cm, kingpin_x_cm'den buyuk olmali")
    return v


def parse_items(manifest):
    """(sku, stop) -> kalem. Ayni anahtarin ozdes satirlari toplanir."""
    lines = {}
    for i, raw in enumerate(_typed(manifest, "items", "manifest", list)):
        where = "items[%d]" % i
        fragile = _typed(raw, "fragile", where, bool)
        if fragile and raw.get("max_stack_load_kg") is None:
            max_stack = 0.0  # ustune zaten hicbir sey konamaz
        else:
            max_stack = _num(raw, "max_stack_load_kg", where, minimum=0)
        group = raw.get("incompatible_group")
        if group is not None and not isinstance(group, str):
            raise InputError("%s.incompatible_group metin veya null olmali" % where)
        item = {
            "sku": _typed(raw, "sku", where, str),
            "stop": _int(raw, "stop", where),
            "l": _num(raw, "length_cm", where, positive=True),
            "w": _num(raw, "width_cm", where, positive=True),
            "h": _num(raw, "height_cm", where, positive=True),
            "kg": _num(raw, "weight_kg", where, minimum=0),
            "rotatable": _typed(raw, "rotatable_xy", where, bool),
            "fragile": fragile, "max_stack": max_stack, "group": group,
        }
        qty = _int(raw, "quantity", where, minimum=0)
        key = (item["sku"], item["stop"])
        if key in lines:
            old = {k: v for k, v in lines[key].items() if k != "qty"}
            if old != item:
                raise InputError("%s: %s/durak %d celiskili ozelliklerle tekrarlanmis"
                                 % (where, key[0], key[1]))
            lines[key]["qty"] += qty
        else:
            lines[key] = dict(item, qty=qty)
    return lines


class Box:
    __slots__ = ("id", "sku", "item", "stop", "plan_stop", "step", "kg", "plan_kg",
                 "x", "y", "z", "dx", "dy", "dz", "x1", "y1", "z1")

    def __init__(self, raw, where, lines):
        self.id = _typed(raw, "instance_id", where, str)
        self.sku = _typed(raw, "sku", where, str)
        self.plan_stop = _int(raw, "stop", where)
        self.step = _num(raw, "load_step", where)
        self.x, self.y, self.z = (_num(raw, k, where) for k in ("x", "y", "z"))
        self.dx, self.dy, self.dz = (_num(raw, k, where, positive=True)
                                     for k in ("dx", "dy", "dz"))
        self.plan_kg = _num(raw, "weight_kg", where, minimum=0)
        self.x1, self.y1, self.z1 = self.x + self.dx, self.y + self.dy, self.z + self.dz
        self.item = lines.get((self.sku, self.plan_stop))
        if self.item is None:  # durak yanlis beyan edilmis: ayni SKU'nun ilk satiri
            same = sorted(k for k in lines if k[0] == self.sku)
            self.item = lines[same[0]] if same else None
        self.stop = self.item["stop"] if self.item else self.plan_stop
        self.kg = self.item["kg"] if self.item else self.plan_kg

    def sort_key(self):
        return (self.id, self.x, self.y, self.z)

    def pos(self):
        return {"x": self.x, "y": self.y, "z": self.z}


class Truck:
    def __init__(self, index, boxes):
        self.index = index
        self.boxes = boxes
        self.contacts = support_contacts(boxes)


def parse_plan(plan, lines):
    trucks, seen = [], set()
    for t, raw in enumerate(_typed(plan, "trucks", "plan", list)):
        where = "trucks[%d]" % t
        index = _int(raw, "truck_index", where)
        if index in seen:
            raise InputError("%s: truck_index %d tekrarlanmis" % (where, index))
        seen.add(index)
        boxes = [Box(p, "%s.placements[%d]" % (where, i), lines)
                 for i, p in enumerate(_typed(raw, "placements", where, list))]
        trucks.append(Truck(index, sorted(boxes, key=Box.sort_key)))
    trucks.sort(key=lambda t: t.index)
    return trucks, _typed(plan, "unplaced", "plan", list)


# -------------------------------------------------------------------- fizik

def overlap(a0, a1, b0, b1):
    return min(a1, b1) - max(a0, b0)


def support_contacts(boxes):
    """box sirasi -> [(alttaki kutu sirasi, temas dikdortgeni, temas alani)].

    Temas: |alt.z1 - ust.z| <= 0.01 cm ve X, Y iz dusumlerinin ikisi de
    toleranstan genis kesisir (tolerans ici surtunme temas sayilmaz).
    """
    order = sorted(range(len(boxes)), key=lambda i: boxes[i].z1)
    tops = [boxes[i].z1 for i in order]
    result = [[] for _ in boxes]
    for u, up in enumerate(boxes):
        if up.z <= TOL_CM:
            continue
        lo = bisect_left(tops, up.z - TOL_CM - EPS)
        hi = bisect_right(tops, up.z + TOL_CM + EPS)
        for i in sorted(order[lo:hi]):
            low = boxes[i]
            if low.z >= up.z:
                continue
            ox = overlap(up.x, up.x1, low.x, low.x1)
            oy = overlap(up.y, up.y1, low.y, low.y1)
            if ox > TOL_CM + EPS and oy > TOL_CM + EPS:
                rect = (max(up.x, low.x), min(up.x1, low.x1),
                        max(up.y, low.y), min(up.y1, low.y1))
                result[u].append((i, rect, ox * oy))
    return result


def stack_loads(truck):
    """Her kutunun ust yuzeyine binen kumulatif yuk (kg).

    Yukaridan asagiya islenir. Kutu u'nun aktardigi toplam:
        F_u = kg_u + yuk_u
    Alttaki destek i'nin payi, temas alani oranidir:
        yuk_i += F_u * A_ui / sum_k(A_uk)
    Oran toplam TEMAS alanina gore oldugundan yuk kayipsiz iner.
    """
    boxes = truck.boxes
    parts = [[] for _ in boxes]
    loads = [0.0] * len(boxes)
    for u in sorted(range(len(boxes)), key=lambda i: (-boxes[i].z, i)):
        loads[u] = math.fsum(parts[u])
        transmitted = boxes[u].kg + loads[u]
        total_area = math.fsum(c[2] for c in truck.contacts[u])
        for i, _rect, area in truck.contacts[u]:
            parts[i].append(transmitted * area / total_area)
    return loads


def axle_loads(boxes, v):
    """Dorseyi kingpin ve arka boji mesnetli basit kiris kabul eden statik cozum.

    Kingpin etrafinda moment:
        bogie * (x_b - x_k) = tare * (x_tare - x_k) + sum(w_i * (x_i - x_k))
    Dusey denge:  kingpin = tare + sum(w_i) - bogie
    Cekici:       front = front_bos + r * kingpin
                  drive = drive_bos + (1 - r) * kingpin
    Yanal: cg_y dara dahildir; semada dara Y merkezi olmadigindan W/2 alinir.
    """
    xk, xb = v["kingpin_x_cm"], v["rear_bogie_x_cm"]
    half_w = v["width_cm"] / 2.0
    payload = math.fsum(b.kg for b in boxes)
    tare_moment = v["tare_kg"] * (v["tare_cg_x_cm"] - xk)
    load_moment = math.fsum(b.kg * (b.x + b.dx / 2.0 - xk) for b in boxes)
    bogie = (tare_moment + load_moment) / (xb - xk)
    gross = v["tare_kg"] + payload
    kingpin = gross - bogie
    ratio = v["kingpin_to_front_ratio"]
    y_moment = math.fsum(b.kg * (b.y + b.dy / 2.0 - half_w) for b in boxes)
    cg = None
    if payload > 0:
        cg = {"x": xk + load_moment / payload,
              "y": half_w + y_moment / payload,
              "z": math.fsum(b.kg * (b.z + b.dz / 2.0) for b in boxes) / payload}
    return {
        "front": v["tractor_front_empty_kg"] + ratio * kingpin,
        "drive": v["tractor_drive_empty_kg"] + (1.0 - ratio) * kingpin,
        "bogie": bogie,
        "kingpin": kingpin,
        "payload": payload,
        "lateral": abs(y_moment / gross) if gross > 0 else 0.0,
        "cargo_lateral": abs(y_moment / payload) if payload > 0 else 0.0,
        "cargo_cg": cg,
    }


# ----------------------------------------------------------------- kurallar

def violation(rule, check, truck, box, deviation, unit, message,
              other=None, coordinate=None, actual=None, limit=None):
    return {
        "rule": rule, "check": check,
        "truck_index": truck.index if truck else None,
        "instance_id": box.id if box else None,
        "other_instance_id": other.id if other else None,
        "coordinate": box.pos() if box else coordinate,
        "actual": actual, "limit": limit,
        "deviation": deviation, "unit": unit, "message": message,
    }


def check_r1(trucks, unplaced, lines, v):
    out = []
    placed = defaultdict(int)
    first_use = {}
    size = (v["length_cm"], v["width_cm"], v["height_cm"])
    for t in trucks:
        for b in t.boxes:
            over = max(-b.x, -b.y, -b.z, b.x1 - size[0], b.y1 - size[1], b.z1 - size[2])
            if over > TOL_CM + EPS:  # GUARD:R1.bounds
                out.append(violation(R1, "bounds", t, b, over, "cm",
                                     "Kutu dorse sinirlarini asiyor", limit=TOL_CM))
            if b.id in first_use:  # GUARD:R1.duplicate_id
                out.append(violation(R1, "duplicate_id", t, b, 1, "adet",
                                     "instance_id birden fazla kez kullanilmis",
                                     other=first_use[b.id]))
            first_use.setdefault(b.id, b)
            if b.item is None:
                if True:  # GUARD:R1.unknown_sku
                    out.append(violation(R1, "unknown_sku", t, b, 1, "adet",
                                         "SKU manifestte yok: %s" % b.sku))
                continue
            it = b.item
            placed[(it["sku"], it["stop"])] += 1
            straight = max(abs(b.dx - it["l"]), abs(b.dy - it["w"]))
            turned = max(abs(b.dx - it["w"]), abs(b.dy - it["l"]))
            size_dev = max(min(straight, turned), abs(b.dz - it["h"]))
            if size_dev > TOL_CM + EPS:  # GUARD:R1.dimensions
                out.append(violation(R1, "dimensions", t, b, size_dev, "cm",
                                     "Kutu olculeri manifestle uyusmuyor", limit=TOL_CM))
            elif not it["rotatable"] and straight > TOL_CM + EPS:  # GUARD:R1.rotation
                out.append(violation(R1, "rotation", t, b, straight, "cm",
                                     "rotatable_xy=false kutu X-Y cevrilmis", limit=TOL_CM))
            if abs(b.plan_kg - it["kg"]) > TOL_DECLARED_KG + EPS:  # GUARD:R1.weight
                out.append(violation(R1, "weight", t, b, abs(b.plan_kg - it["kg"]), "kg",
                                     "weight_kg manifestle uyusmuyor",
                                     actual=b.plan_kg, limit=it["kg"]))
            if b.plan_stop != it["stop"]:  # GUARD:R1.stop
                out.append(violation(R1, "stop", t, b, abs(b.plan_stop - it["stop"]), "durak",
                                     "stop manifestle uyusmuyor",
                                     actual=b.plan_stop, limit=it["stop"]))
        by_x = sorted(t.boxes, key=lambda b: (b.x, b.id))
        for i, a in enumerate(by_x):
            for b in by_x[i + 1:]:
                if b.x >= a.x1 - TOL_CM:
                    break
                depth = min(overlap(a.x, a.x1, b.x, b.x1), overlap(a.y, a.y1, b.y, b.y1),
                            overlap(a.z, a.z1, b.z, b.z1))
                if depth > TOL_CM + EPS:  # GUARD:R1.overlap
                    p, q = sorted((a, b), key=Box.sort_key)
                    out.append(violation(R1, "overlap", t, p, depth, "cm",
                                         "Iki kutu 3D cakisiyor (en kucuk girisim derinligi)",
                                         other=q, limit=TOL_CM))
    for key in sorted(lines):
        want, got = lines[key]["qty"], placed[key]
        if got != want:  # GUARD:R1.quantity
            out.append(violation(R1, "quantity", None, None, abs(got - want), "adet",
                                 "%s (durak %d): manifest %d, planda %d adet"
                                 % (key[0], key[1], want, got), actual=got, limit=want))
    for entry in unplaced:
        if True:  # GUARD:R1.unplaced
            viol = violation(R1, "unplaced", None, None, 1, "adet",
                             "unplaced listesi bos olmali")
            name = entry.get("instance_id", entry.get("sku")) if isinstance(entry, dict) else entry
            viol["instance_id"] = name if isinstance(name, str) else None
            out.append(viol)
    return out


def check_r2(trucks, unplaced, lines, v):
    out = []
    for t in trucks:
        for b, contacts in zip(t.boxes, t.contacts):
            if b.z <= TOL_CM:
                continue
            ratio = math.fsum(c[2] for c in contacts) / (b.dx * b.dy)
            if ratio < MIN_SUPPORT - EPS:  # GUARD:R2.support
                out.append(violation(R2, "support", t, b, MIN_SUPPORT - ratio, "oran",
                                     "Taban destegi yetersiz", actual=ratio, limit=MIN_SUPPORT))
            if not contacts:
                continue
            cx, cy = b.x + b.dx / 2.0, b.y + b.dy / 2.0
            rects = [c[1] for c in contacts]
            out_by = max(min(r[0] for r in rects) - cx, cx - max(r[1] for r in rects),
                         min(r[2] for r in rects) - cy, cy - max(r[3] for r in rects))
            if out_by > EPS:  # GUARD:R2.cg
                out.append(violation(R2, "cg", t, b, out_by, "cm",
                                     "Agirlik merkezi destek alaninin disinda", limit=0))
            for i, _rect, _area in contacts:
                low = t.boxes[i]
                if low.step >= b.step:  # GUARD:R2.load_order
                    out.append(violation(R2, "load_order", t, b, low.step - b.step + 1, "adim",
                                         "Destek kutusu daha once yuklenmemis",
                                         other=low, actual=b.step, limit=low.step + 1))
    return out


def check_r3(trucks, unplaced, lines, v):
    out = []
    for t in trucks:
        loads = stack_loads(t)
        touched = {i for contacts in t.contacts for i, _r, _a in contacts}
        for i, b in enumerate(t.boxes):
            if b.item is None:
                continue
            if b.item["fragile"]:
                if i in touched:  # GUARD:R3.fragile
                    out.append(violation(R3, "fragile", t, b, loads[i], "kg",
                                         "Kirilgan kutunun ustune temas var",
                                         actual=loads[i], limit=0))
            elif loads[i] > b.item["max_stack"] + TOL_KG:  # GUARD:R3.overload
                out.append(violation(R3, "overload", t, b, loads[i] - b.item["max_stack"], "kg",
                                     "Kumulatif ust yuk max_stack_load_kg'i asiyor",
                                     actual=loads[i], limit=b.item["max_stack"]))
    return out


def check_r4(trucks, unplaced, lines, v):
    out = []
    lim = v["limits_kg"]
    for t in trucks:
        a = axle_loads(t.boxes, v)

        def add(check, actual, limit, unit, message):
            out.append(violation(R4, check, t, None, abs(actual - limit), unit, message,
                                 coordinate=a["cargo_cg"], actual=actual, limit=limit))
        if a["front"] < lim["front_min"] - TOL_KG:  # GUARD:R4.front_min
            add("front_min", a["front"], lim["front_min"], "kg", "On dingil alt sinirin altinda")
        if a["front"] > lim["front_max"] + TOL_KG:  # GUARD:R4.front_max
            add("front_max", a["front"], lim["front_max"], "kg", "On dingil asiri yuklu")
        if a["drive"] > lim["drive_max"] + TOL_KG:  # GUARD:R4.drive_max
            add("drive_max", a["drive"], lim["drive_max"], "kg", "Tahrik dingili asiri yuklu")
        if a["bogie"] > lim["bogie_max"] + TOL_KG:  # GUARD:R4.bogie_max
            add("bogie_max", a["bogie"], lim["bogie_max"], "kg", "Dorse dingilleri asiri yuklu")
        if a["payload"] > v["payload_max_kg"] + TOL_KG:  # GUARD:R4.payload
            add("payload", a["payload"], v["payload_max_kg"], "kg", "Toplam yuk siniri asildi")
        if a["lateral"] > v["max_lateral_cg_offset_cm"] + TOL_KG:  # GUARD:R4.lateral
            add("lateral", a["lateral"], v["max_lateral_cg_offset_cm"], "cm",
                "Yanal agirlik merkezi sapmasi siniri asiyor")
    return out


def check_r5(trucks, unplaced, lines, v):
    out = []
    lim = TOL_CM + EPS
    for t in trucks:
        for b in t.boxes:
            for o in t.boxes:
                if o.stop <= b.stop:
                    continue
                oy = overlap(b.y, b.y1, o.y, o.y1)
                if oy <= lim:
                    continue
                ox = overlap(b.x, b.x1, o.x, o.x1)
                oz = overlap(b.z, b.z1, o.z, o.z1)
                if oz > lim and o.x1 > b.x1 + lim:  # GUARD:R5.corridor
                    out.append(violation(R5, "corridor", t, b, oy * oz, "cm2",
                                         "Cikis koridorunu daha gec inecek kutu kapatiyor "
                                         "(kapanan kesit alani)",
                                         other=o, actual=o.stop, limit=b.stop))
                if ox > lim and o.z1 > b.z1 + lim:  # GUARD:R5.above
                    out.append(violation(R5, "above", t, b, ox * oy, "cm2",
                                         "Ustunde daha gec inecek kutu var "
                                         "(ortulen taban alani)",
                                         other=o, actual=o.stop, limit=b.stop))
    return out


def check_r6(trucks, unplaced, lines, v):
    out = []
    for t in trucks:
        first = {}
        for b in t.boxes:
            if b.item and b.item["group"] is not None:
                first.setdefault(b.item["group"], b)
        groups = sorted(first)
        for i, g in enumerate(groups):
            for h in groups[i + 1:]:
                if g != h:  # GUARD:R6.groups
                    out.append(violation(R6, "groups", t, first[h], 1, "grup cifti",
                                         "Uyumsuz gruplar ayni TIR'da: %s / %s" % (g, h),
                                         other=first[g], actual=len(groups), limit=1))
    return out


RULES = (
    (R1, check_r1),
    (R2, check_r2),
    (R3, check_r3),
    (R4, check_r4),
    (R5, check_r5),
    (R6, check_r6),
)


# --------------------------------------------------------------------- puan

def min_truck_count(lines, v):
    """Hacim ve tasima kapasitesinin zorunlu kildigi en az TIR sayisi."""
    vol = math.fsum(i["l"] * i["w"] * i["h"] * i["qty"] for i in lines.values())
    kg = math.fsum(i["kg"] * i["qty"] for i in lines.values())
    cap = v["length_cm"] * v["width_cm"] * v["height_cm"]
    return max(1, math.ceil(vol / cap - EPS), math.ceil(kg / v["payload_max_kg"] - EPS))


def total_score(valid, n_min, laterals, lateral_limit):
    """0-100, yuksek iyi. Gecersiz plan 0.

    puan = 100 * N_min / (N + p),  p = 0.5 * ort(yanal sapma / sinir) <= 0.5
    p < 1 oldugundan az TIR her zaman kazanir; denge yalniz esitligi bozar.
    """
    if not valid:
        return 0.0
    if not laterals:
        return 100.0
    ratios = [min(1.0, x / lateral_limit) if lateral_limit > 0 else 0.0 for x in laterals]
    n = len(laterals)
    return 100.0 * n_min / (n + 0.5 * math.fsum(ratios) / n)


def _rounded(o):
    if isinstance(o, float):
        return round(o, 6) + 0.0  # -0.0 -> 0.0
    if isinstance(o, dict):
        return {k: _rounded(x) for k, x in o.items()}
    if isinstance(o, list):
        return [_rounded(x) for x in o]
    return o


def evaluate(manifest, plan):
    v = parse_vehicle(manifest)
    lines = parse_items(manifest)
    trucks, unplaced = parse_plan(plan, lines)
    violations = []
    for _name, check in RULES:
        violations.extend(check(trucks, unplaced, lines, v))
    violations.sort(key=lambda d: (d["rule"], d["truck_index"] is None, d["truck_index"] or 0,
                                   d["check"], d["instance_id"] or "",
                                   d["other_instance_id"] or "", d["message"]))
    capacity = v["length_cm"] * v["width_cm"] * v["height_cm"]
    rows, volumes = [], []
    for t in trucks:
        a = axle_loads(t.boxes, v)
        volume = math.fsum(b.dx * b.dy * b.dz for b in t.boxes)
        volumes.append(volume)
        rows.append({
            "truck_index": t.index, "placement_count": len(t.boxes),
            "payload_kg": a["payload"], "kingpin_kg": a["kingpin"],
            "front_kg": a["front"], "drive_kg": a["drive"], "bogie_kg": a["bogie"],
            "lateral_cg_offset_cm": a["lateral"],
            "cargo_only_lateral_cg_offset_cm": a["cargo_lateral"],
            "volume_utilization_pct": 100.0 * volume / capacity,
        })
    valid = not violations
    return _rounded({
        "scenario_id": manifest.get("scenario_id"),
        "valid": valid,
        "violation_count": len(violations),
        "truck_count": len(trucks),
        "volume_utilization_pct":
            100.0 * math.fsum(volumes) / (capacity * len(trucks)) if trucks else 0.0,
        "total_score": total_score(valid, min_truck_count(lines, v),
                                   [r["lateral_cg_offset_cm"] for r in rows],
                                   v["max_lateral_cg_offset_cm"]),
        "trucks": rows,
        "violations": violations,
    })
