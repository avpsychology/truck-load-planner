"""QA sondası (qa_probe/FINDINGS.md) CSV bulguları 1-7 ve denetim raporu bulguları için regresyon testleri.

Her korumanın gerçekten bu testlerle tutulduğunu mutasyon_kaniti.py gösterir.
"""
import os
import re
import sys
import unittest

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import test_rapor as tr  # noqa: E402
from test_csv import calistir  # noqa: E402

BASLIK = "Kod;Boy;En;Yükseklik;%s;Adet;Durak\n"


def sorunlar(e):
    return [s for s in e.splitlines() if s.startswith(("UYARI", "HATA")) and "satır" in s]


class CsvBulgulari(unittest.TestCase):
    V = "Kod,Boy,En,Yükseklik,Ağırlık,Adet,Durak,Uyumsuz Grup\n"

    def test_01_bos_tasma(self):
        """Tırnaksız 420,5 satırı kaydırır; taşan hücre boş olsa da satır reddedilir."""
        kod, m, e = calistir(self.V + "A,120,80,100,420,5,4,1,\n")
        self.assertEqual((kod, m), (1, None))
        self.assertRegex(e, r"HATA   satır 2 \(A\): 8 sütun bekleniyordu, 9 bulundu")

    def test_01_gizli_kayma(self):
        """Sondaki virgül yazılmadığında hücre sayısı tutar; grup sütunundaki sayı uyarı verir."""
        kod, m, e = calistir(self.V + "A,120,80,100,420,5,4,1\n")
        self.assertRegex(e, r'UYARI  satır 2: Uyumsuz grup: "1" sayı; ondalık virgül')

    def test_01_eksik_hucre(self):
        kod, m, e = calistir("Kod;Boy;En;Yükseklik;Ağırlık;Adet;Durak;Kırılgan\nA;120;80;100;40;4;1\n")
        self.assertRegex(e, r"UYARI  satır 2: 8 sütun bekleniyordu, 7 bulundu")

    def test_01_duzgun_satir_uyarisiz(self):
        kod, m, e = calistir(self.V + 'A,120,80,100,"420,5",4,1,\n')
        self.assertEqual((kod, m["items"][0]["weight_kg"], sorunlar(e)), (0, 420.5, []))

    def test_02_uc_haneli_ondalik(self):
        kod, m, e = calistir(BASLIK % "Ağırlık (kg)" + "A;40;30;20;0.850;4;1\nB;40;30;20;1.250;4;1\n")
        self.assertEqual(m["items"][0]["weight_kg"], 0.85)
        self.assertRegex(e, r'UYARI  satır 3: Ağırlık: "1\.250" iki türlü okunabilir')

    def test_02_adet_sutunu(self):
        kod, m, e = calistir(BASLIK % "Ağırlık" + "A;40;30;20;5;4.00;1\nB;40;30;20;5;2.000;1\n")
        self.assertRegex(e, r'UYARI  satır 3: Adet: "2\.000" iki türlü okunabilir')

    def test_02_kanitsiz_binlik_bildirilir(self):
        kod, m, e = calistir(BASLIK % "Ağırlık" + "A;40;30;20;12.500;1;1\n")
        self.assertEqual(m["items"][0]["weight_kg"], 12500)
        self.assertRegex(e, r'BİLGİ  satır 2: Ağırlık: "12\.500" gibi .* binlik ayırıcı sayıldı')

    def test_03_ton_basligi(self):
        _, m, _ = calistir(BASLIK % "Brüt Ağırlık (t)" + "A;120;80;100;1,2;4;1\n")
        self.assertEqual(m["items"][0]["weight_kg"], 1200)

    def test_03_ton_istif(self):
        _, m, _ = calistir("Kod;Ebat;Ağırlık (kg);Max İstif (t)\nA;120x80x100;100;1,5\n")
        self.assertEqual(m["items"][0]["max_stack_load_kg"], 1500)

    def test_04_inc_basligi(self):
        _, m, _ = calistir('Kod;Boy (");En (");Yükseklik (");Ağırlık\nA;48;40;50;400\n')
        self.assertEqual([m["items"][0][k] for k in ("length_cm", "width_cm", "height_cm")], [121.92, 101.6, 127])

    def test_04_yabanci_birim_reddedilir(self):
        for b in ("ft", "dm"):
            with self.subTest(b):
                kod, m, e = calistir("Kod;Boy ({0});En ({0});Yükseklik ({0});Ağırlık\nA;12;8;8;100\n".format(b))
                self.assertEqual((kod, m), (1, None))
                self.assertIn('"%s" birimi desteklenmiyor' % b, e)
        kod, m, e = calistir(BASLIK % "Ağırlık (lbs)" + "A;120;80;100;1000;4;1\n")
        self.assertEqual((kod, m), (1, None))

    def test_04_bilinmeyen_birim_uyarir(self):
        kod, m, e = calistir("Kod;Boy (arşın);En;Yükseklik;Ağırlık\nA;120;80;80;100\n")
        self.assertRegex(e, r'UYARI  satır 1: başlık "Boy \(arşın\)": "arsin" birim olarak tanınmadı')

    def test_05_agirlik_toplami(self):
        for b in ("Toplam Ağırlık (kg)", "Ağırlık Toplamı (kg)"):
            with self.subTest(b):
                _, m, _ = calistir(BASLIK % b + "A;120;80;100;4000;10;1\n")
                self.assertEqual(m["items"][0]["weight_kg"], 400)

    def test_05_top_kisaltmasi(self):
        _, m, _ = calistir(BASLIK % "Top. Ağırlık (kg)" + "A;120;80;100;4000;10;1\n")
        self.assertEqual(m["items"][0]["weight_kg"], 400)

    def olumsuz(self, basliklar, alan, evet, hayir):
        for b in basliklar:
            for deger, bek in (("Evet", evet), ("Hayır", hayir)):
                with self.subTest(b + "=" + deger):
                    _, m, _ = calistir("Kod;Ebat;Ağırlık;Max İstif;%s\nA;120x80x100;40;90;%s\n" % (b, deger))
                    self.assertEqual(m["items"][0][alan], bek)

    def test_06_dondurulmesin(self):
        self.olumsuz(("Döndürülmesin", "Döndürülemez", "Çevirmeyin"), "rotatable_xy", False, True)
        self.olumsuz(("Döndürülebilir", "Döner mi"), "rotatable_xy", True, False)

    def test_06_kirilgan_degil(self):
        self.olumsuz(("Kırılgan Değil", "Kırılmaz"), "fragile", False, True)
        self.olumsuz(("Kırılgan",), "fragile", True, False)

    def test_06_istiflenmesin(self):
        self.olumsuz(("İstiflenmesin", "İstiflenebilir Değil"), "max_stack_load_kg", 0, 90)

    def test_07_sifira_yuvarlanan_agirlik(self):
        kod, m, e = calistir(BASLIK % "Ağırlık (g)" + "A;40;30;20;0,04;1;1\n")
        self.assertEqual((kod, m), (1, None))
        self.assertIn("0'a yuvarlanıyor", e)

    def test_07_toplamdan_sifira_bolunme(self):
        kod, m, e = calistir(BASLIK % "Toplam Ağırlık (kg)" + "A;40;30;20;0,001;100;1\n")
        self.assertEqual((kod, m), (1, None))


class DenetimBulgulari(unittest.TestCase):
    def test_fark_ham_degerden(self):
        """10,8932 - 5,4466 = 5,4466 -> 5,4; yuvarlanmış ikiliden 10,9 - 5,4 = 5,5 çıkardı."""
        t = re.sub(r"\s+", " ", tr.kanit(tr.TEK, tr.IKI))
        self.assertIn("%5,4 %10,9 +5,4 puan", t)

    def test_referansin_basit_oldugu_yazilir(self):
        t = tr.kanit(tr.TEK, tr.UC)
        self.assertIn("basit, açgözlü bir yerleştirmedir", t)
        self.assertIn("Referans bir araç eksilirse fark 1 sefer, 4.200 € olur", t)

    def test_sentetik_ornek_damgalanir(self):
        man = dict(tr.MAN, scenario_id="ornek_sentetik")
        p, b = (dict(x, scenario_id="ornek_sentetik") for x in (tr.TEK, tr.IKI))
        self.assertIn("ÖRNEK VERİ", tr.kanit(p, b, man=man))
        self.assertNotIn("ÖRNEK VERİ", tr.kanit(tr.TEK, tr.IKI))


if __name__ == "__main__":
    unittest.main()
