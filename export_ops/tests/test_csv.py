import json
import os
import subprocess
import sys
import tempfile
import unittest
from decimal import Decimal as D

sys.dont_write_bytecode = True
KOK = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, KOK)
import csv_manifest as cm  # noqa: E402

BAS = "SKU;Ürün Adı;Boy;En;Yükseklik;Ağırlık;Adet;Durak;Döndürülebilir;Kırılgan;Max İstif Yükü;Uyumsuz Grup\n"


def calistir(metin, *ek, kodlama="utf-8"):
    """(çıkış kodu, manifest | None, stderr)"""
    with tempfile.TemporaryDirectory() as t:
        g, c = os.path.join(t, "liste.csv"), os.path.join(t, "alt", "m.json")
        with open(g, "wb") as f:
            f.write(metin.encode(kodlama))
        r = subprocess.run([os.path.join(KOK, "run_csv"), "--input", g, "--output", c, *ek],
                           capture_output=True, text=True)
        m = None
        if os.path.exists(c):
            with open(c, encoding="utf-8") as f:
                m = json.load(f)
        return r.returncode, m, r.stderr


class Sayilar(unittest.TestCase):
    def test_uzunluk_ve_agirlik(self):
        for ham, birim, vars_, bek in [
            ("120,5", cm.UZUNLUK, "cm", "120.5"), ("80 cm", cm.UZUNLUK, "cm", "80"),
            ("800mm", cm.UZUNLUK, "cm", "80"), ("1,2 m", cm.UZUNLUK, "cm", "120"),
            ("1.200 m", cm.UZUNLUK, "cm", "120"), ("1.200", cm.UZUNLUK, "mm", "120"),
            ("1.200 kg", cm.AGIRLIK, "kg", "1200"), ("1.200,50 KG", cm.AGIRLIK, "kg", "1200.5"),
            ("1,200.50", cm.AGIRLIK, "kg", "1200.5"), ("420.5", cm.AGIRLIK, "kg", "420.5"),
            ("0.500", cm.AGIRLIK, "kg", "0.5"), ("1 200 kg", cm.AGIRLIK, "kg", "1200"),
            ("1\u00a0200,5", cm.AGIRLIK, "kg", "1200.5"), ("0,95 ton", cm.AGIRLIK, "kg", "950"),
            ("750 gr", cm.AGIRLIK, "kg", "0.75"), ("1.234.567", cm.AGIRLIK, "kg", "1234567"),
            ("kg 90", cm.AGIRLIK, "kg", "90"), ("4,0 ADET", cm.ADET, "adet", "4"),
        ]:
            with self.subTest(ham):
                self.assertEqual(cm.olculu(ham, birim, vars_)[0], D(bek))

    def test_bozuk_sayilar(self):
        for ham in ("abc", "-5", "0", "1.20.3", "12,3,4", "80 kg", "~100", "12a5", "5-6", "1.2.", "nan", "120 cm x"):
            with self.subTest(ham), self.assertRaises(cm.OkumaHatasi):
                cm.olculu(ham, cm.UZUNLUK, "cm")


class Basliklar(unittest.TestCase):
    def test_varyasyonlar(self):
        for b, alan in {
            "STOK KODU": "sku", "Malzeme No": "sku", "ÜRÜN ADI": "name", "Malın Cinsi": "name", "Açıklama": "name",
            "UZUNLUK (mm)": "length", "GENİŞLİK": "width", "Yük. (cm)": "height", "H": None, "KG": "weight",
            "Brüt Ağırlık kg/adet": "weight", "Toplam Kg": "total_weight", "Miktar": "quantity",
            "Koli Sayısı": "quantity", "Koli İçi Adet": None, "Teslimat Sırası": "stop", "DURAK": "stop",
            "Teslim Tarihi": None, "Müşteri Adı": None, "ÇEVRİLEBİLİR": "rotatable", "Döndürülemez": "not_rotatable",
            "KIRILGAN MI?": "fragile", "kırılacak eşya": "fragile", "Döner mi": "rotatable", "SIRA": None, "Üst Yük Limiti (kg)": "max_stack", "İstiflenebilir": "stackable",
            "İstif Katı": None, "Tehlike Sınıfı": "group", "Ebat (cm)": "dims", "En x Boy x Yükseklik": "dims",
            "ExBxY": "dims", "Ölçü Birimi": "len_unit", "Hacim (m3)": None,
        }.items():
            with self.subTest(b):
                t = cm.basligi_tani(b)
                self.assertEqual(t and t[0], alan)


class Donusum(unittest.TestCase):
    def test_ornek_dosya(self):
        with open(os.path.join(KOK, "ornekler", "kirli_ceki_listesi.csv"), encoding="utf-8") as f:
            kod, m, e = calistir(f.read())
        self.assertEqual(kod, 2)
        self.assertEqual([(i["sku"], i["weight_kg"], i["quantity"]) for i in m["items"]],
                         [("PLT-001", 1200, 8), ("PLT-002", 420.5, 6), ("KTU-003", 85.25, 12), ("BRU-006", 950, 2)])
        self.assertEqual(m["stops"], [1, 2, 3])
        for satir in (8, 9, 12, 13):
            self.assertRegex(e, r"HATA   satır %d " % satir)
        self.assertIn("8 veri satırı: 4 kabul, 4 ret; 3 boş satır", e)

    def test_sema_ve_temiz_cikis(self):
        kod, m, e = calistir(BAS + "A;Kutu;120;80;100;420,5;4;1;Evet;Hayır;900;Kimya\nB;Gıda;60;40;50;10;1;2;H;E;;-\n",
                             "--freight-cost-eur", "3950.5", "--scenario-id", "S1")
        self.assertEqual(kod, 0, e)
        self.assertEqual(m["items"][0], {
            "sku": "A", "name": "Kutu", "length_cm": 120, "width_cm": 80, "height_cm": 100, "weight_kg": 420.5,
            "quantity": 4, "stop": 1, "rotatable_xy": True, "fragile": False, "max_stack_load_kg": 900.0,
            "incompatible_group": "Kimya"})
        self.assertEqual((m["scenario_id"], m["freight_cost_per_truck_eur"]), ("S1", 3950.5))
        self.assertEqual(m["vehicle"], cm.VARSAYILAN_ARAC)
        self.assertIsNone(m["items"][1]["incompatible_group"])

    def test_virgul_ayirici_ve_tirnakli_ondalik(self):
        kod, m, e = calistir('Kod,Ad,Ebat (cm),Kilo,Adet\nA,Kutu,"120,5x80x100","1.200,5",2\nB,Kutu,120,5x80x100,10,2\n')
        self.assertEqual(kod, 2)
        self.assertEqual((m["items"][0]["length_cm"], m["items"][0]["weight_kg"]), (120.5, 1200.5))
        self.assertRegex(e, r"HATA   satır 3 \(B\): 5 sütun bekleniyordu, 6 bulundu")

    def test_farkli_ayiricili_satir_ve_kodlama(self):
        kod, m, e = calistir("Ürün Kodu;Ağırlık;Ölçü\r\nŞİŞE;5;10x20x30 mm\r\nB\t6\t10x20x30\r\n", kodlama="cp1254")
        self.assertEqual(kod, 0, e)
        self.assertEqual(m["items"][0]["sku"], "ŞİŞE")
        self.assertEqual(m["items"][0]["height_cm"], 3)
        self.assertEqual(m["items"][1]["weight_kg"], 6)

    def test_en_boy_sirasi_basliktan_okunur(self):
        _, m, _ = calistir("Kod;En x Boy x Yükseklik;Kg\nA;80x120x100;5\n")
        self.assertEqual([m["items"][0][k] for k in ("length_cm", "width_cm", "height_cm")], [120, 80, 100])

    def test_kapanmamis_tirnak_sonraki_satirlari_yutmaz(self):
        kod, m, _ = calistir('Kod;Ad;Ebat;Kg\nA;"bozuk;10x10x10;5\nB;iyi;10x10x10;5\nC;"iyi";10x10x10;5\n')
        self.assertEqual([i["sku"] for i in m["items"]], ["A", "B", "C"])

    def test_cok_satirli_hucrede_satir_numarasi(self):
        kod, m, e = calistir('Kod;Ad;Ebat;"Ağırlık\n(kg)"\nA;"iki\nsatır";10x10x10;5\nB;x;10x10x10;?\n')
        self.assertEqual(m["items"][0]["name"], "iki satır")
        self.assertIn("HATA   satır 5 (B)", e)

    def test_toplam_agirlik(self):
        _, m, e = calistir("Kod;Ebat;Toplam Ağırlık;Adet\nA;10x10x10;100;4\n")
        self.assertEqual(m["items"][0]["weight_kg"], 25)
        _, m, e = calistir("Kod;Ebat;Ağırlık;Toplam Ağırlık;Adet\nA;10x10x10;25;90;4\n")
        self.assertEqual(m["items"][0]["weight_kg"], 25)
        self.assertIn("toplam ağırlık tutmuyor", e)

    def test_yinelenen_kod(self):
        s = "A;K;50;50;50;%s;3;%s;E;H;0;\n"
        _, m, e = calistir(BAS + s % (10, 1) + s % (10, 1) + s % (10, 2) + s % (12, 2))
        self.assertEqual([(i["sku"], i["quantity"]) for i in m["items"]], [("A", 6), ("A-D2", 3), ("A-D2-2", 3)])

    def test_belirsiz_ve_eksik_degerler(self):
        s = BAS + ("A;K;50;50;50;10;1;Ankara;E;H;0;\nB;K;50;50;50;10;1;;E;H;0;\nC;K;50;50;50;10;1;1;belki;H;0;\n"
                   ";;50;50;50;10;1;1;E;H;0;\n;Adlı;50;50;50;10;1;1;E;H;;\n")
        kod, m, e = calistir(s)
        self.assertEqual(e.count("HATA "), 4)
        self.assertEqual(m["items"][0]["sku"], "SATIR-006")
        self.assertIn("UYARI  satır 6: azami istif yükü boş", e)

    def test_okunamayan_dosya_manifest_yazmaz(self):
        for metin, mesaj in (("", "Başlık satırı bulunamadı"), ("a;b\n1;2\n", "Başlık satırı bulunamadı"),
                             ("Kod;Boy;En;Kg\nA;1;2;3\n", "zorunlu sütun eksik: Yükseklik"),
                             ("Kod;Ebat;Kg\nA;?;5\n", "Geçerli satır kalmadığı")):
            kod, m, e = calistir(metin)
            self.assertEqual((kod, m), (1, None))
            self.assertIn(mesaj, e)


if __name__ == "__main__":
    unittest.main()
