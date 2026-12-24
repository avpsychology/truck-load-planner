#!/usr/bin/env python3
"""Çözücü regresyon testleri: QA bulguları 8 (süre), 9 (yanal + dara), 10 (bozuk girdi)."""
import json
import os
import subprocess
import sys
import tempfile
import time
import unittest

sys.dont_write_bytecode = True
KOK = os.path.abspath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", ".."))
sys.path.insert(0, os.path.join(KOK, "export_ops"))
import hesap  # noqa: E402
from csv_manifest import VARSAYILAN_ARAC  # noqa: E402

SIL = object()


def kalem(sku, l, w, h, kg, adet, **ek):
    d = dict(sku=sku, name=sku, length_cm=l, width_cm=w, height_cm=h, weight_kg=kg, quantity=adet, stop=1,
             rotatable_xy=True, fragile=False, max_stack_load_kg=1000, incompatible_group=None)
    d.update(ek)
    return {k: v for k, v in d.items() if v is not SIL}


def manifest(items, **arac):
    return dict(scenario_id="qa", freight_cost_per_truck_eur=4200, vehicle=dict(VARSAYILAN_ARAC, **arac),
                stops=sorted({i.get("stop", 1) for i in items}), items=items)


def coz(m, ham=None):
    """(çıkış kodu, plan | None, stderr, süre ms, evaluator sonucu | None)"""
    with tempfile.TemporaryDirectory() as t:
        mp, pp = os.path.join(t, "m.json"), os.path.join(t, "p.json")
        with open(mp, "w", encoding="utf-8") as f:
            f.write(json.dumps(m) if ham is None else ham)
        t0 = time.monotonic()
        r = subprocess.run([KOK + "/solver/run", "--input", mp, "--output", pp, "--time-limit-ms", "3000"],
                           capture_output=True, text=True)
        ms = (time.monotonic() - t0) * 1000
        if not os.path.exists(pp):
            return r.returncode, None, r.stderr, ms, None
        with open(pp, encoding="utf-8") as f:
            p = json.load(f)
        s = None
        if sum(len(a["placements"]) for a in p["trucks"]) <= 3000:
            e = subprocess.run([KOK + "/evaluator/run", "--manifest", mp, "--plan", pp], capture_output=True, text=True)
            s = json.loads(e.stdout)
        return r.returncode, p, r.stderr, ms, s


class Cozucu(unittest.TestCase):
    def yanal(self, a, b, **arac):
        return coz(manifest([kalem(s, 1360, 120, 100, kg, 1, rotatable_xy=False, max_stack_load_kg=0)
                             for s, kg in (("A", a), ("B", b))], **arac))

    def test_saglam_manifest(self):
        kod, p, e, _, s = coz(manifest([kalem("A", 120, 80, 100, 420.5, 8),
                                        kalem("K", 60, 40, 40, 5, 4, fragile=True, max_stack_load_kg=None)]))
        self.assertEqual((kod, len(p["trucks"]), s["violation_count"]), (0, 1, 0), e)

    def test_09_yanal_dara_dahil(self):
        """Yük tek başına 20 cm, dara dahil 3,45 cm sapar: tek TIR geçerlidir."""
        kod, p, e, _, s = self.yanal(1000, 500)
        self.assertEqual((kod, len(p["trucks"]), s["violation_count"]), (0, 1, 0), e)

    def test_09_yanal_sinir_hala_korunur(self):
        """4000/500 kg dara dahil de en az 15 cm sapar: iki TIR şart."""
        kod, p, e, _, s = self.yanal(4000, 500)
        self.assertEqual((kod, len(p["trucks"]), s["violation_count"]), (0, 2, 0), e)

    def reddet(self, alan, m, ham=None):
        kod, p, e, _, _ = coz(m, ham)
        self.assertEqual((kod, p), (2, None), alan)
        self.assertIn(alan, e)

    def test_10_istif_siniri_zorunlu(self):
        for v in (None, SIL):
            self.reddet("max_stack_load_kg", manifest([kalem("A", 120, 80, 60, 900, 4, max_stack_load_kg=v)]))

    def test_10_agirlik_zorunlu(self):
        self.reddet("weight_kg eksik", manifest([kalem("A", 100, 100, 100, SIL, 3)]))

    def test_10_metin_sayi_reddedilir(self):
        self.reddet("weight_kg sonlu", manifest([kalem("A", 100, 100, 100, "420,5", 3)]))
        self.reddet("tare_kg sonlu", manifest([kalem("A", 100, 100, 100, 5, 3)], tare_kg="7200"))

    def test_10_kesirli_adet_reddedilir(self):
        self.reddet("quantity tam sayi", manifest([kalem("A", 100, 100, 100, 100, 2.5)]))

    def test_10_mantiksal_alanlar_zorunlu(self):
        self.reddet("fragile", manifest([kalem("A", 100, 100, 100, 100, 2, fragile=SIL)]))
        self.reddet("rotatable_xy", manifest([kalem("A", 100, 100, 100, 100, 2, rotatable_xy="false")]))

    def test_10_bozuk_belge(self):
        self.reddet("items", {"scenario_id": "x", "vehicle": {}})
        self.reddet("fazlalik", None, json.dumps(manifest([kalem("A", 100, 100, 100, 5, 1)])) + "}")
        self.reddet("gecersiz deger", None, json.dumps(manifest([kalem("A", 100, 100, 100, float("nan"), 1)])))

    def test_izgara_yolu(self):
        """400 kutudan büyük araçta kullanılan ızgaralı denetim: LIFO, destek ve kapı yolu sırası bağımsız doğrulanır."""
        m = manifest([kalem("S%d" % i, 40 + i % 3 * 5, 30 + i % 2 * 5, 25 + i % 4, 4, 120, stop=1 + i % 3) for i in range(9)])
        kod, p, e, ms, s = coz(m)
        self.assertGreater(max(len(t["placements"]) for t in p["trucks"]), 400)
        self.assertEqual((kod, s["violation_count"], p["unplaced"]), (0, 0, []), e)
        o = hesap.plan_oku(p, hesap.manifest_oku(m), "Optimize plan")
        self.assertEqual([hesap.sira_sorunlari(a["kutular"]) for a in o["araclar"]], [[]] * o["n"])


class Sure(unittest.TestCase):
    def test_08_cok_kutulu_yuk(self):
        for adet in (500, 1000, 1500):
            with self.subTest(adet * 20):
                kod, p, e, ms, _ = coz(manifest([kalem("S%d" % i, 20 + i % 7, 15 + i % 5, 10 + i % 6, 1, adet, stop=1 + i % 3)
                                                 for i in range(20)]))
                self.assertEqual((kod, sum(len(t["placements"]) for t in p["trucks"])), (0, adet * 20), e)
                self.assertLessEqual(ms, 3000)


if __name__ == "__main__":
    unittest.main()
