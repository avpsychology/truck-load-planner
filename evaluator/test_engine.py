"""Birim testleri. Beklenen sayilar motordan degil, yorumlardaki el hesabindan gelir.

Adlandirma mutation_proof.py ile sozlesmedir: `# GUARD:R1.bounds` korumasi icin
TestR1.test_bounds_ok (sinirda gecerli) ve TestR1.test_bounds_fail (sinirin hemen otesi).
"""
import copy
import json
import os
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
HERE = os.path.dirname(os.path.realpath(__file__))
sys.path.insert(0, HERE)
import engine  # noqa: E402

VEHICLE = {
    "name": "std", "length_cm": 1360, "width_cm": 245, "height_cm": 270,
    "payload_max_kg": 24000, "tare_kg": 7200, "tare_cg_x_cm": 680,
    "kingpin_x_cm": 160, "rear_bogie_x_cm": 1030,
    "tractor_front_empty_kg": 4800, "tractor_drive_empty_kg": 3000,
    "kingpin_to_front_ratio": 0.22,
    "limits_kg": {"front_min": 5200, "front_max": 7500, "drive_max": 11500, "bogie_max": 24000},
    "max_lateral_cg_offset_cm": 12,
}


def B(name, x, y, z, dx, dy, dz, kg=10, stop=1, truck=1, step=None, **item):
    """Bir manifest kalemi + ona birebir uyan yerlesim."""
    spec = {"sku": name, "name": name, "length_cm": dx, "width_cm": dy, "height_cm": dz,
            "weight_kg": kg, "quantity": 1, "stop": stop, "rotatable_xy": True,
            "fragile": False, "max_stack_load_kg": 1e6, "incompatible_group": None}
    spec.update(item)
    place = {"instance_id": name + "#1", "sku": name, "stop": stop, "load_step": step,
             "x": x, "y": y, "z": z, "dx": dx, "dy": dy, "dz": dz, "weight_kg": kg}
    return truck, spec, place


def scene(*boxes, limits=None, **vehicle):
    veh = copy.deepcopy(VEHICLE)
    veh.update(vehicle)
    veh["limits_kg"].update(limits or {})
    trucks = {}
    for n, (truck, _spec, place) in enumerate(boxes, 1):
        if place["load_step"] is None:
            place["load_step"] = n
        trucks.setdefault(truck, []).append(place)
    manifest = {"scenario_id": "t", "freight_cost_per_truck_eur": 4200, "vehicle": veh,
                "stops": [1, 2, 3], "items": [b[1] for b in boxes]}
    plan = {"scenario_id": "t", "solver_name": "t", "runtime_ms": 0, "unplaced": [],
            "trucks": [{"truck_index": k, "placements": p} for k, p in sorted(trucks.items())]}
    return manifest, plan


class Base(unittest.TestCase):
    def ok(self, *boxes, **kw):
        self.ok_raw(*scene(*boxes, **kw))

    def ok_raw(self, manifest, plan):
        r = engine.evaluate(manifest, plan)
        self.assertEqual(r["violations"], [])
        self.assertTrue(r["valid"])

    def bad(self, expected, *boxes, **kw):
        self.bad_raw(expected, *scene(*boxes, **kw))

    def bad_raw(self, expected, manifest, plan):
        """expected: [(kontrol, instance_id, elle hesaplanan sapma)] - tam liste."""
        r = engine.evaluate(manifest, plan)
        rule = type(self).__name__[4:]
        self.assertEqual([(v["rule"][:2], v["check"], v["instance_id"]) for v in r["violations"]],
                         [(rule, c, i) for c, i, _d in expected])
        for v, (_c, _i, dev) in zip(r["violations"], expected):
            self.assertAlmostEqual(v["deviation"], dev, places=5)
        self.assertFalse(r["valid"])
        self.assertEqual(r["violation_count"], len(expected))
        self.assertEqual(r["total_score"], 0)


class TestR1(Base):
    def test_bounds_ok(self):
        self.ok(B("A", 1260, 145, 0, 100, 100, 270))        # uc duvara da tam deger
        self.ok(B("A", 1260.01, 0, 0, 100, 100, 100))       # tam tolerans
        self.ok(B("A", -0.01, 0, 0, 100, 100, 100))

    def test_bounds_fail(self):
        self.bad([("bounds", "A#1", 0.02)], B("A", 1260.02, 0, 0, 100, 100, 100))
        self.bad([("bounds", "A#1", 0.02)], B("A", 0, 145.02, 0, 100, 100, 100))
        self.bad([("bounds", "A#1", 0.02)], B("A", 0, 0, 0, 100, 100, 270.02))
        for pos in ((-0.02, 0, 0), (0, -0.02, 0), (0, 0, -0.02)):
            self.bad([("bounds", "A#1", 0.02)], B("A", *pos, 100, 100, 100))

    def test_overlap_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100), B("C", 100, 0, 0, 100, 100, 100))
        self.ok(B("A", 0, 0, 0, 100, 100, 100), B("C", 99.99, 0, 0, 100, 100, 100))

    def test_overlap_fail(self):
        # Girisim X'te 0.02, Y ve Z'de 100 -> en kucuk derinlik 0.02
        self.bad([("overlap", "A#1", 0.02)],
                 B("A", 0, 0, 0, 100, 100, 100), B("C", 99.98, 0, 0, 100, 100, 100))

    def test_rotation_ok(self):
        m, p = scene(B("A", 0, 0, 0, 80, 120, 50, length_cm=120, width_cm=80))
        self.ok_raw(m, p)
        self.ok(B("A", 0, 0, 0, 120, 80, 50, rotatable_xy=False))

    def test_rotation_fail(self):
        self.bad([("rotation", "A#1", 40)],
                 B("A", 0, 0, 0, 80, 120, 50, length_cm=120, width_cm=80, rotatable_xy=False))

    def test_dimensions_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100, height_cm=100.01))

    def test_dimensions_fail(self):
        self.bad([("dimensions", "A#1", 0.02)],
                 B("A", 0, 0, 0, 100, 100, 100, height_cm=100.02))
        # Devirme: yukseklik tabana yatirilmis (120x80x50 -> 120x50x80), sapma 30
        self.bad([("dimensions", "A#1", 30)],
                 B("A", 0, 0, 0, 120, 50, 80, width_cm=80, height_cm=50))

    def test_weight_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100, kg=100, weight_kg=100.01))

    def test_weight_fail(self):
        self.bad([("weight", "A#1", 0.02)],
                 B("A", 0, 0, 0, 100, 100, 100, kg=100, weight_kg=100.02))

    def _two_stops(self):
        a, c = B("A", 0, 0, 0, 100, 100, 100, stop=2), B("C", 200, 0, 0, 100, 100, 100, stop=1)
        c[1]["sku"] = c[2]["sku"] = "A"
        return scene(a, c)

    def test_stop_ok(self):
        self.ok_raw(*self._two_stops())  # ayni SKU iki farkli duraga gidebilir

    def test_stop_fail(self):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100, stop=2))
        p["trucks"][0]["placements"][0]["stop"] = 1
        self.bad_raw([("stop", "A#1", 1)], m, p)

    def _pair(self, second):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100, quantity=2))
        c = dict(p["trucks"][0]["placements"][0], x=100, load_step=2, instance_id=second)
        p["trucks"][0]["placements"].append(c)
        return m, p

    def test_duplicate_id_ok(self):
        self.ok_raw(*self._pair("A#2"))

    def test_duplicate_id_fail(self):
        self.bad_raw([("duplicate_id", "A#1", 1)], *self._pair("A#1"))

    def test_unknown_sku_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100))

    def test_unknown_sku_fail(self):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100), B("X", 200, 0, 0, 100, 100, 100))
        m["items"].pop()
        self.bad_raw([("unknown_sku", "X#1", 1)], m, p)

    def test_quantity_ok(self):
        self.ok_raw(*self._pair("A#2"))

    def test_quantity_fail(self):
        m, p = self._pair("A#2")
        m["items"][0]["quantity"] = 3
        self.bad_raw([("quantity", None, 1)], m, p)  # 1 eksik
        m["items"][0]["quantity"] = 1
        self.bad_raw([("quantity", None, 1)], m, p)  # 1 fazla

    def test_unplaced_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100))

    def test_unplaced_fail(self):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100))
        p["unplaced"] = [{"instance_id": "Z#1"}, "Z#2"]
        self.bad_raw([("unplaced", "Z#1", 1), ("unplaced", "Z#2", 1)], m, p)


class TestR2(Base):
    LOW = (0, 0, 0, 100, 100, 100)

    def test_support_ok(self):
        # Temas 75x100 / 10000 = tam 0.75
        self.ok(B("A", *self.LOW), B("C", 25, 0, 100, 100, 100, 50))
        self.ok(B("A", *self.LOW), B("C", 0, 0, 100.01, 100, 100, 50))
        # 20 cm bosluk uzerinde kopru: (40+40)x100 / 10000 = 0.80, merkez 110 [60,160] icinde
        self.ok(B("A", *self.LOW), B("D", 120, 0, 0, 100, 100, 100),
                B("C", 60, 0, 100, 100, 100, 50))

    def test_support_fail(self):
        # Temas 74.9x100 / 10000 = 0.749 -> eksik 0.001
        self.bad([("support", "C#1", 0.001)],
                 B("A", *self.LOW), B("C", 25.1, 0, 100, 100, 100, 50))
        # 0.02 cm bosluk: temas yok, oran 0 -> eksik 0.75
        self.bad([("support", "C#1", 0.75)],
                 B("A", *self.LOW), B("C", 0, 0, 100.02, 100, 100, 50))

    def test_cg_ok(self):
        # Merkez x = 75, temas [25,100] icinde
        self.ok(B("A", *self.LOW), B("C", 25, 0, 100, 100, 100, 50))

    def test_cg_fail(self):
        # Merkez x = 50.1+50 = 100.1, temas [50.1,100] -> 0.1 cm disarida; oran 0.499
        self.bad([("cg", "C#1", 0.1), ("support", "C#1", 0.251)],
                 B("A", *self.LOW), B("C", 50.1, 0, 100, 100, 100, 50))

    def test_load_order_ok(self):
        self.ok(B("A", *self.LOW, step=1), B("C", 0, 0, 100, 100, 100, 50, step=2))

    def test_load_order_fail(self):
        self.bad([("load_order", "C#1", 1)],  # ayni adim "once" degildir
                 B("A", *self.LOW, step=2), B("C", 0, 0, 100, 100, 100, 50, step=2))
        self.bad([("load_order", "C#1", 2)],
                 B("A", *self.LOW, step=2), B("C", 0, 0, 100, 100, 100, 50, step=1))


def diamond(limit_a=1e6, limit_b=1e6, limit_c=1e6):
    """A,B zeminde; C(50 kg) A'da, D(80 kg) B'de; E(200 kg) C'ye 30, D'ye 70 cm basar."""
    return (B("A", 0, 0, 0, 100, 100, 50, kg=40, max_stack_load_kg=limit_a),
            B("B", 100, 0, 0, 100, 100, 50, kg=40, max_stack_load_kg=limit_b),
            B("C", 0, 0, 50, 100, 100, 50, kg=50, max_stack_load_kg=limit_c),
            B("D", 100, 0, 50, 100, 100, 50, kg=80),
            B("E", 70, 0, 100, 100, 100, 50, kg=200))


class TestR3(Base):
    # El hesabi: C ustu = 200*0.3 = 60; D ustu = 200*0.7 = 140
    #            A ustu = 50+60 = 110;  B ustu = 80+140 = 220
    def test_overload_ok(self):
        self.ok(*diamond(110, 220, 60))

    def test_overload_fail(self):
        self.bad([("overload", "A#1", 0.1)], *diamond(109.9, 220, 60))
        self.bad([("overload", "B#1", 0.1)], *diamond(110, 219.9, 60))
        self.bad([("overload", "C#1", 0.1)], *diamond(110, 220, 59.9))

    def _bridge(self, h):
        return (B("A", 0, 0, 0, 100, 100, 50), B("F", 0, 100, 0, 100, 40, h, fragile=True),
                B("D", 0, 140, 0, 100, 100, 50), B("E", 0, 20, 50, 100, 200, 20, kg=60))

    def test_fragile_ok(self):
        self.ok(*self._bridge(49.98))  # kopru kirilganin 0.02 cm ustunden gecer: temas yok

    def test_fragile_fail(self):
        # Temas 80+40+80 = 200 cm; kirilganin payi 60*40/200 = 12 kg
        self.bad([("fragile", "F#1", 12)], *self._bridge(50))
        self.bad([("fragile", "F#1", 0)],  # agirliksiz temas da yasak
                 B("F", 0, 0, 0, 100, 100, 50, fragile=True), B("E", 0, 0, 50, 100, 100, 50, kg=0))


class TestR4(Base):
    # Bos dorse: bogie = 7200*520/870 = 4303.448276, kingpin = 2896.551724
    #   front = 4800 + 0.22*2896.551724 = 5437.241379
    #   drive = 3000 + 0.78*2896.551724 = 5259.310345
    # Merkezi x=160'ta w kg: kingpin += w.  x=1030'da: bogie += w.
    @staticmethod
    def at(cg_x, kg, y=72.5):
        return B("A", cg_x - 50, y, 0, 100, 100, 100, kg=kg)

    def test_front_min_ok(self):
        # x=1310: kingpin += -w*280/870; w=3350 -> front = 5437.241379-237.195402 = 5200.045977
        self.ok(self.at(1310, 3350))

    def test_front_min_fail(self):
        # w=3351 -> front = 5437.241379 - 237.266207 = 5199.975172
        self.bad([("front_min", None, 0.024828)], self.at(1310, 3351))

    def test_front_max_ok(self):
        # front = 5437.241379 + 0.22*9376 = 7499.961379
        self.ok(self.at(160, 9376), limits={"drive_max": 20000})

    def test_front_max_fail(self):
        # front = 5437.241379 + 0.22*9377 = 7500.181379
        self.bad([("front_max", None, 0.181379)], self.at(160, 9377), limits={"drive_max": 20000})

    def test_drive_max_ok(self):
        # drive = 5259.310345 + 0.78*8000 = 11499.310345
        self.ok(self.at(160, 8000))

    def test_drive_max_fail(self):
        # drive = 5259.310345 + 0.78*8001 = 11500.090345
        self.bad([("drive_max", None, 0.090345)], self.at(160, 8001))

    def test_bogie_max_ok(self):
        self.ok(self.at(1030, 19696))  # 23999.448276

    def test_bogie_max_fail(self):
        self.bad([("bogie_max", None, 0.448276)], self.at(1030, 19697))  # 24000.448276

    def test_payload_ok(self):
        self.ok(self.at(810, 24000))

    def test_payload_fail(self):
        self.bad([("payload", None, 1)], self.at(810, 24001))

    def test_lateral_ok(self):
        # Yuk merkezi W/2'den 30 cm: 4800*30/(7200+4800) = tam 12
        self.ok(self.at(595, 4800, y=102.5))
        self.ok(self.at(595, 4800, y=42.5))

    def test_lateral_fail(self):
        # 4800*30.1/12000 = 12.04
        self.bad([("lateral", None, 0.04)], self.at(595, 4800, y=102.6))
        self.bad([("lateral", None, 0.04)], self.at(595, 4800, y=42.4))


class TestR5(Base):
    def test_corridor_ok(self):
        self.ok(B("A", 0, 0, 0, 100, 100, 100, stop=2), B("C", 100, 0, 0, 100, 100, 100, stop=1))
        self.ok(B("A", 0, 0, 0, 100, 100, 100, stop=1),
                B("C", 100, 99.99, 0, 100, 100, 100, stop=2))  # koridora tolerans kadar tasar
        self.ok(B("A", 0, 0, 0, 100, 100, 100), B("C", 100, 0, 0, 100, 100, 100))

    def test_corridor_fail(self):
        # Y kesisimi 0.02, Z kesisimi 100 -> 2 cm2; araya bosluk girmesi engeli kaldirmaz
        self.bad([("corridor", "A#1", 2)],
                 B("A", 0, 0, 0, 100, 100, 100, stop=1), B("C", 500, 99.98, 0, 100, 100, 100, stop=2))

    def _bridge(self, stop):
        return (B("A", 0, 0, 0, 100, 100, 50, stop=2), B("M", 0, 100, 0, 100, 40, 30, stop=stop),
                B("D", 0, 140, 0, 100, 100, 50, stop=2), B("E", 0, 20, 50, 100, 200, 20, stop=2))

    def test_above_ok(self):
        self.ok(*self._bridge(2))
        self.ok(B("A", 0, 0, 0, 100, 100, 50, stop=2), B("C", 0, 0, 50, 100, 100, 50, stop=1))

    def test_above_fail(self):
        # E, M'ye degmiyor (20 cm bosluk) ama ustunde: 100x40 = 4000 cm2
        self.bad([("above", "M#1", 4000)], *self._bridge(1))


class TestR6(Base):
    def _two(self, g, h, truck=1):
        return (B("A", 0, 0, 0, 100, 100, 100, incompatible_group=g),
                B("C", 200 if truck == 1 else 0, 0, 0, 100, 100, 100, truck=truck,
                  incompatible_group=h))

    def test_groups_ok(self):
        self.ok(*self._two("gida", "gida"))
        self.ok(*self._two("gida", None))
        self.ok(*self._two("gida", "kimya", truck=2))

    def test_groups_fail(self):
        self.bad([("groups", "C#1", 1)], *self._two("gida", "kimya"))


class TestPhysics(unittest.TestCase):
    """Formullerin ara degerleri; mutation_proof.py formul mutantlari bunlara karsi calisir."""

    def boxes(self, *bs):
        m, p = scene(*bs)
        return engine.parse_plan(p, engine.parse_items(m))[0][0]

    def test_axle_empty(self):
        a = engine.axle_loads([], engine.parse_vehicle({"vehicle": VEHICLE}))
        self.assertAlmostEqual(a["bogie"], 4303.448276, places=6)
        self.assertAlmostEqual(a["kingpin"], 2896.551724, places=6)
        self.assertAlmostEqual(a["front"], 5437.241379, places=6)
        self.assertAlmostEqual(a["drive"], 5259.310345, places=6)

    def test_axle_two_boxes(self):
        # P: 8700 kg, x=595 (tam orta: 435/870) -> bogie +4350, kingpin +4350
        # Q: 870 kg, x=460 (300/870)            -> bogie +300,  kingpin +570
        # bogie = 4303.448276+4650 = 8953.448276; kingpin = 2896.551724+4920 = 7816.551724
        # front = 4800+0.22*7816.551724 = 6519.641379; drive = 3000+0.78*... = 9096.910345
        # Denge: 6519.641379+9096.910345+8953.448276 = 24570 = 4800+3000+7200+8700+870
        # Yanal: P merkezi y=122.5 (0), Q merkezi y=50 (-72.5)
        #   870*72.5/(7200+9570) = 63075/16770 = 3.761181; yalniz yuk 63075/9570 = 6.590909
        t = self.boxes(B("P", 545, 72.5, 0, 100, 100, 100, kg=8700),
                       B("Q", 410, 0, 0, 100, 100, 100, kg=870))
        a = engine.axle_loads(t.boxes, engine.parse_vehicle({"vehicle": VEHICLE}))
        self.assertAlmostEqual(a["bogie"], 8953.448276, places=6)
        self.assertAlmostEqual(a["front"], 6519.641379, places=6)
        self.assertAlmostEqual(a["drive"], 9096.910345, places=6)
        self.assertAlmostEqual(a["front"] + a["drive"] + a["bogie"], 24570, places=6)
        self.assertAlmostEqual(a["lateral"], 3.761181, places=6)
        self.assertAlmostEqual(a["cargo_lateral"], 6.590909, places=6)

    def test_crush_diamond(self):
        t = self.boxes(*diamond())
        got = {b.id[0]: round(x, 9) for b, x in zip(t.boxes, engine.stack_loads(t))}
        self.assertEqual(got, {"A": 110, "B": 220, "C": 60, "D": 140, "E": 0})

    def test_crush_overhang(self):
        # %80 temasli ust kutu yukunun tamamini (100 kg) tek destegine verir
        t = self.boxes(B("A", 0, 0, 0, 100, 100, 50), B("C", 20, 0, 50, 100, 100, 50, kg=100))
        self.assertAlmostEqual(engine.stack_loads(t)[0], 100, places=9)

    def test_score(self):
        # Ortali tek kutu: 100. Bir TIR'lik yuk iki TIR'da: 100*1/2 = 50.
        a, c = B("A", 0, 72.5, 0, 100, 100, 100), B("C", 100, 72.5, 0, 100, 100, 100)
        r = engine.evaluate(*scene(a, c))
        self.assertEqual((r["truck_count"], r["total_score"]), (1, 100))
        # 2e6 / (1360*245*270 = 89964000) = %2.223111
        self.assertAlmostEqual(r["volume_utilization_pct"], 2.223111, places=6)
        self.assertAlmostEqual(r["trucks"][0]["volume_utilization_pct"], 2.223111, places=6)
        r = engine.evaluate(*scene(a, (2,) + c[1:]))
        self.assertEqual((r["truck_count"], r["total_score"]), (2, 50))
        self.assertAlmostEqual(r["volume_utilization_pct"], 1.111556, places=6)
        # Sapma sinirda (12/12): 100/(1+0.5) = 66.666667
        r = engine.evaluate(*scene(TestR4.at(595, 4800, y=102.5)))
        self.assertAlmostEqual(r["total_score"], 66.666667, places=6)


class TestCli(unittest.TestCase):
    def cli(self, manifest, plan):
        with tempfile.TemporaryDirectory(dir=HERE, prefix=".cli-") as d:
            paths = []
            for name, doc in (("m.json", manifest), ("p.json", plan)):
                paths.append(os.path.join(d, name))
                with open(paths[-1], "w") as fh:
                    fh.write(doc if isinstance(doc, str) else json.dumps(doc))
            return subprocess.run([os.path.join(HERE, "run"), "--manifest", paths[0],
                                   "--plan", paths[1]], capture_output=True, text=True)

    def test_exit_codes_and_schema(self):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100))
        r = self.cli(m, p)
        out = json.loads(r.stdout)
        self.assertEqual((r.returncode, out["valid"], out["violation_count"]), (0, True, 0))
        self.assertLessEqual({"valid", "violation_count", "violations", "truck_count",
                              "total_score", "volume_utilization_pct"}, set(out))
        self.assertLessEqual({"front_kg", "drive_kg", "bogie_kg", "lateral_cg_offset_cm",
                              "volume_utilization_pct"}, set(out["trucks"][0]))
        p["trucks"][0]["placements"][0]["x"] = 1300
        r = self.cli(m, p)
        v = json.loads(r.stdout)["violations"][0]
        self.assertEqual(r.returncode, 1)
        self.assertEqual((v["instance_id"], v["coordinate"], v["deviation"]),
                         ("A#1", {"x": 1300, "y": 0, "z": 0}, 40))

    def test_bad_input_is_never_valid(self):
        m, p = scene(B("A", 0, 0, 0, 100, 100, 100))
        nan = json.dumps(p).replace('"x": 0', '"x": NaN')
        self.assertIn("NaN", nan)
        dup = copy.deepcopy(p)
        dup["trucks"].append({"truck_index": 1, "placements": []})
        for plan in ("{", nan, dup, {"trucks": [{}]}, []):
            r = self.cli(m, plan)
            self.assertEqual(r.returncode, 2)
            self.assertFalse(json.loads(r.stdout)["valid"])

    def test_deterministic_and_order_independent(self):
        m, p = scene(*diamond(109, 219, 59))
        first = self.cli(m, p)
        p["trucks"][0]["placements"].reverse()
        m["items"].reverse()
        self.assertEqual(first.returncode, 1)
        self.assertEqual(first.stdout, self.cli(m, p).stdout)


if __name__ == "__main__":
    unittest.main()
