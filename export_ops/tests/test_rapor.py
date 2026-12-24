import copy
import json
import os
import re
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, KOK)
import hesap  # noqa: E402
import rapor  # noqa: E402
from csv_manifest import VARSAYILAN_ARAC  # noqa: E402

MAN = {"scenario_id": "T", "freight_cost_per_truck_eur": 4200, "vehicle": VARSAYILAN_ARAC, "stops": [1], "items": [
    {"sku": "P", "name": "<b>Palet</b>", "length_cm": 100, "width_cm": 245, "height_cm": 100, "weight_kg": 1000,
     "quantity": 4, "stop": 1, "rotatable_xy": False, "fragile": False, "max_stack_load_kg": 5000,
     "incompatible_group": None}]}


def kutu(n, x, adim, z=0):
    return {"instance_id": "P#%d" % n, "sku": "P", "stop": 1, "load_step": adim, "x": x, "y": 0, "z": z,
            "dx": 100, "dy": 245, "dz": 100, "weight_kg": 1000}


def plan(*araclar):
    return {"scenario_id": "T", "trucks": [{"truck_index": i, "placements": a} for i, a in enumerate(araclar, 1)],
            "unplaced": []}


TEK = plan([kutu(1, 400, 1), kutu(2, 500, 2), kutu(3, 600, 3), kutu(4, 700, 4)])
IKI = plan([kutu(1, 400, 1), kutu(2, 500, 2)], [kutu(3, 600, 1), kutu(4, 700, 2)])
UC = plan([kutu(1, 400, 1), kutu(2, 500, 2)], [kutu(3, 600, 1)], [kutu(4, 700, 1)])
GECERLI = {"valid": True, "violations": []}


def hesapla(p, b, skor=GECERLI, man=MAN):
    m = hesap.manifest_oku(man)
    op, bz = hesap.plan_oku(p, m, "Optimize plan"), hesap.plan_oku(b, m, "Referans plan")
    s = hesap.skor_oku(skor, op, m)
    return m, op, bz, s, hesap.karar_ver(m, op, bz, s)


def kanit(*a, **kw):
    m, op, bz, s, k = hesapla(*a, **kw)
    return re.sub(r"<[^>]+>", " ", rapor.kanit_uret(m, op, bz, k, s, "01.01.2026", []))


class Matematik(unittest.TestCase):
    def test_elle_hesaplanmis_degerler(self):
        _, op, bz, _, k = hesapla(TEK, IKI)
        a = op["araclar"][0]["aks"]
        # moment = 7200*(680-160) + 1000*(290+390+490+590) = 3.744.000 + 1.760.000
        self.assertEqual((a["yuk"], a["brut"], a["moment"]), (4000, 11200, 5504000))
        self.assertAlmostEqual(a["bogie"], 6326.436782, 5)     # 5.504.000 / 870
        self.assertAlmostEqual(a["kingpin"], 4873.563218, 5)   # 11.200 - 6.326,436782
        self.assertAlmostEqual(a["front"], 5872.183908, 5)     # 4.800 + 0,22 * 4.873,563218
        self.assertAlmostEqual(a["drive"], 6801.379310, 5)     # 3.000 + 0,78 * 4.873,563218
        # Tüm ağırlık dingillere dağılmalı: 11.200 + 4.800 + 3.000
        self.assertAlmostEqual(a["front"] + a["drive"] + a["bogie"], 19000, 6)
        self.assertAlmostEqual(op["hacim"], 9.8, 9)            # 4 * 1,00*2,45*1,00
        self.assertAlmostEqual(op["doluluk"], 10.893246, 5)    # 9,8 / 89,964
        self.assertAlmostEqual(bz["doluluk"], 5.446623, 5)
        self.assertEqual((k["tur"], k["fark"], k["tutar"]), ("tasarruf", 1, 4200))

    def test_yanal_dara_dahil(self):
        a = hesap.aks_yukleri(VARSAYILAN_ARAC, [{"x": 0, "dx": 100, "y": 0, "dy": 80, "kg": 800}])
        self.assertAlmostEqual(a["yanal"], 800 * 82.5 / 8000, 9)
        self.assertAlmostEqual(a["yanal_yuk"], 82.5, 9)

    def test_bicim(self):
        self.assertEqual([rapor.tr(1234.5, 1), rapor.tr(0.05, 1), rapor.tr(-0.01, 1), rapor.cm(120.0), rapor.eur(1150.5)],
                         ["1.234,5", "0,1", "0,0", "120", "1.150,50 €"])


class Durustluk(unittest.TestCase):
    def test_tasarruf(self):
        t = kanit(TEK, IKI)
        self.assertIn("1 sefer azaldı: 4.200 € navlun tasarrufu", t)
        self.assertIn("(2 − 1) araç × 4.200 € = 4.200 €", t)

    def test_esit_aracta_para_yok(self):
        diger = plan([kutu(1, 0, 1), kutu(2, 100, 2)], [kutu(3, 0, 1), kutu(4, 100, 2)])
        t = kanit(IKI, diger)
        self.assertIn("Araç sayısı aynı (2): navlun tasarrufu yok", t)
        self.assertIn("Ortalama hacim doluluğu değişmedi (%5,4)", t)
        self.assertNotRegex(t, r"[1-9][\d.]* € (navlun )?tasarruf")
        self.assertEqual(hesapla(IKI, diger)[4]["tutar"], 0)

    def test_fazla_arac(self):
        self.assertIn("Optimize plan 1 araç fazla kullanıyor: 4.200 € ek navlun", kanit(UC, IKI))

    def test_bos_arac_sefer_sayilmaz(self):
        b = copy.deepcopy(TEK)
        b["trucks"].append({"truck_index": 2, "placements": []})
        self.assertIn("navlun tasarrufu yok", kanit(TEK, b))

    def test_kanitlanamayan_durumlar(self):
        eksik = plan([kutu(1, 400, 1), kutu(2, 500, 2), kutu(3, 600, 3)])
        agir = copy.deepcopy(MAN)
        agir["items"][0]["weight_kg"] = 6500
        for ad, arg, kw in (
                ("ihlal", (TEK, IKI, {"valid": False, "violations": [{"message": "çakışma"}]}), {}),
                ("çelişkili", (TEK, IKI, {"valid": True, "violation_count": 2}), {}),
                ("kararsız", (TEK, IKI, {"total_score": 90}), {}),
                ("eksik kutu", (eksik, IKI), {}),
                ("başka planın skoru", (TEK, IKI, {"valid": True, "trucks": [{"truck_index": 1, "front_kg": 7000}]}), {}),
                ("aşırı yük", (TEK, IKI), {"man": agir})):
            with self.subTest(ad):
                k = hesapla(*arg, **kw)[4]
                self.assertEqual((k["tur"], k["tutar"]), ("engelli", None))
                self.assertTrue(k["plan_engel"])
                t = kanit(*arg, **kw)
                self.assertIn("Tasarruf kanıtlanamadı", t)
                self.assertNotIn("navlun tasarrufu", t)
                self.assertNotIn("−4.200", t)

    def test_navlun_yoksa_tutar_yok(self):
        m = copy.deepcopy(MAN)
        del m["freight_cost_per_truck_eur"]
        t = kanit(TEK, IKI, man=m)
        self.assertIn("1 sefer azaldı", t)
        self.assertNotIn("€", t)

    def test_eksik_referans_ayni_yuk_sayilmaz(self):
        b = plan([kutu(1, 400, 1)], [kutu(2, 500, 1)])
        t = kanit(TEK, b)
        self.assertNotIn("Aynı yük", t)
        self.assertIn("Referans plan 2 kutuyu açıkta bıraktığı", t)


class Foy(unittest.TestCase):
    def uret(self, p, skor=GECERLI):
        m, op, bz, s, k = hesapla(p, IKI, skor)
        return rapor.foy_uret(m, op, k, s, "01.01.2026")

    def test_sira_ve_kacis(self):
        p = copy.deepcopy(TEK)
        p["trucks"][0]["placements"].reverse()
        h = self.uret(p)
        self.assertEqual(re.findall(r"<td>(P#\d)</td>", h), ["P#1", "P#2", "P#3", "P#4"])
        self.assertNotIn("<b>Palet", h)
        self.assertNotIn("YÜKLEME YAPMAYIN", h)

    def test_gecersiz_plan_foyde_engellenir(self):
        self.assertIn("BU PLANLA YÜKLEME YAPMAYIN", self.uret(TEK, {"valid": False, "violation_count": 1}))

    def test_katlar_ve_sira_sorunu(self):
        p = plan([kutu(1, 400, 2), kutu(2, 400, 1, z=100), kutu(3, 700, 3), kutu(4, 500, 4)])
        k = hesapla(p, IKI)[1]["araclar"][0]["kutular"]
        self.assertEqual({x["id"]: x["kat"] for x in k}, {"P#1": 1, "P#2": 2, "P#3": 1, "P#4": 1})
        self.assertEqual([(s[0]["id"], s[1].split(" (")[0]) for s in hesap.sira_sorunlari(k)],
                         [("P#2", "altındaki kutu daha sonra yükleniyor"), ("P#4", "kapıdan yolu önceki adımla kapanmış")])

    def test_ustten_gorunus_ayna_degil(self):
        """Ön duvar solda iken sol duvar (y=0) çizimin altında olmalı."""
        k = {"x": 0, "y": 0, "z": 0, "dx": 100, "dy": 50, "dz": 50, "adim": 1, "kat": 1, "durak": 1, "kirilgan": False}
        self.assertIn('<rect x="0.00" y="195.00"', rapor.ustten(VARSAYILAN_ARAC, [k], 1, {1: "#fff"}))


class Cli(unittest.TestCase):
    def calistir(self, **degis):
        o = os.path.join(KOK, "ornekler")
        d = {"manifest": "manifest.json", "plan": "plan.json", "baseline": "baseline.plan.json", "score": "score.json"}
        with tempfile.TemporaryDirectory() as t:
            c = os.path.join(t, "yeni", "rapor")
            arg = [x for k, v in {**d, **degis}.items() for x in ("--" + k, os.path.join(o, v))]
            r = subprocess.run([os.path.join(KOK, "run_report"), *arg, "--out-dir", c], capture_output=True, text=True)
            return r, sorted(os.listdir(c)) if os.path.isdir(c) else []

    def test_ornek(self):
        r, dosya = self.calistir()
        self.assertEqual((r.returncode, r.stderr), (0, ""))
        self.assertEqual(dosya, [rapor.FOY, rapor.KANIT])
        self.assertIn("1 sefer azaldı: 4.200 €", r.stdout)

    def test_girdi_hatasi(self):
        for degis in ({"plan": "yok.json"}, {"plan": "kirli_ceki_listesi.csv"}, {"plan": "manifest.json"}):
            r, dosya = self.calistir(**degis)
            self.assertEqual((r.returncode, dosya), (1, []))
            self.assertRegex(r.stderr, r"^HATA   ")

    def test_baska_senaryo_reddedilir(self):
        m = hesap.manifest_oku(MAN)
        with self.assertRaises(hesap.GirdiHatasi):
            hesap.plan_oku({**TEK, "scenario_id": "X"}, m, "Optimize plan")


@unittest.skipUnless(os.path.exists(os.path.join(KOK, "..", "evaluator", "run")), "evaluator yok")
class DenetciylUyum(unittest.TestCase):
    def test_tum_dev_planlari(self):
        """Bağımsız yazılmış evaluator ile aks/yanal/hacim değerleri örtüşmeli."""
        kok = os.path.join(KOK, "..", "scenarios")
        tanik = os.path.join(kok, "witness", "dev")
        for ad in sorted(os.listdir(tanik)) if os.path.isdir(tanik) else []:
            with self.subTest(ad):
                mp, pp = os.path.join(kok, "dev", ad), os.path.join(tanik, ad)
                r = subprocess.run([os.path.join(KOK, "..", "evaluator", "run"), "--manifest", mp, "--plan", pp],
                                   capture_output=True, text=True)
                with open(mp, encoding="utf-8") as f, open(pp, encoding="utf-8") as g:
                    m = hesap.manifest_oku(json.load(f))
                    p = hesap.plan_oku(json.load(g), m, "Optimize plan")
                s = hesap.skor_oku(json.loads(r.stdout), p, m)
                self.assertEqual((s["farklar"], p["eksik"], p["sorunlar"]), ([], 0, []))
                self.assertEqual(s["kontrol"], 6 * p["n"])


if __name__ == "__main__":
    unittest.main()
