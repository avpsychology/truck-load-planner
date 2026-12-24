#!/usr/bin/env python3
"""Koruma sökme kanıtı: yeni yamanan her kural geçici kopyada bozulur, ilgili test DÜŞMELİDİR.

"Yakalandı" ölçütü: adı verilen test AssertionError ile düşer (ERROR sayılmaz) ve aynı kopyada sağlam-girdi
kontrol testi geçer. Bozulmamış kopyada bütün hedef testler geçmelidir. Kopyalar iş bitince silinir.
Kullanım: python3 export_ops/tests/mutasyon_kaniti.py [--json sonuc.json]
"""
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from concurrent.futures import ThreadPoolExecutor

KOK = os.path.abspath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", ".."))
CSV, RAPOR = "export_ops/csv_manifest.py", "export_ops/rapor.py"
MODEL, ANA, JSN = "solver/src/model.hpp", "solver/src/main.cpp", "solver/src/json.hpp"
C, D, S = "test_regresyon.CsvBulgulari.", "test_regresyon.DenetimBulgulari.", "test_solver.Cozucu."

M = [  # (bulgu, sökülen koruma, dosya, eski, yeni, düşmesi gereken test)
    ("CSV 1", "boş taşan hücre reddi", CSV, ' or (len(satir) > n and self.ayirici == ",")', "", C + "test_01_bos_tasma"),
    ("CSV 1", "metin sütununda sayı uyarısı", CSV, "if self.h(satir, alan).isdigit():", "if False:", C + "test_01_gizli_kayma"),
    ("CSV 1", "eksik hücre uyarısı", CSV, "if len(satir) != n:", "if False:", C + "test_01_eksik_hucre"),
    ("CSV 2", "0.850 noktalı ondalık kanıtı", CSV, r"|0+\.\d+)", ")", C + "test_02_uc_haneli_ondalik"),
    ("CSV 2", "adet sütununda ondalık kanıtı", CSV, '"max_stack", "quantity"):\n            if any(re.match', '"max_stack"):\n            if any(re.match', C + "test_02_adet_sutunu"),
    ("CSV 2", "binlik okuma bildirimi", CSV, 'if notu == "binlik" and alan not in self.nokta_ondalik:', "if False:", C + "test_02_kanitsiz_binlik_bildirilir"),
    ("CSV 3", "(t) birimi, ağırlık", CSV, 'ag_birim = ag or ("t" if "t" in k else None)', "ag_birim = ag", C + "test_03_ton_basligi"),
    ("CSV 3", "(t) birimi, istif", CSV, 'bul("max_stack", birim=ag_birim)', 'bul("max_stack", birim=ag)', C + "test_03_ton_istif"),
    ("CSV 4", 'inç (") başlığı', CSV, "        uz = '\"'\n", "        pass\n", C + "test_04_inc_basligi"),
    ("CSV 4", "ft/dm/lbs reddi", CSV, "if sorun[0]:", "if False:", C + "test_04_yabanci_birim_reddedilir"),
    ("CSV 4", "bilinmeyen birim uyarısı", CSV, "return False, parca.strip()", "return None", C + "test_04_bilinmeyen_birim_uyarir"),
    ("CSV 5", "Ağırlık Toplamı", CSV, 'any(x.startswith("toplam") for x in kel)', '"toplam" in k', C + "test_05_agirlik_toplami"),
    ("CSV 5", "Top. Ağırlık", CSV, r' or re.search(r"\btop\.", s)', "", C + "test_05_top_kisaltmasi"),
    ("CSV 6", "Döndürülmesin", CSV, '"not_rotatable" if OLUMSUZ.search(s)', '"not_rotatable" if var("mez", "sabit")', C + "test_06_dondurulmesin"),
    ("CSV 6", "Kırılgan Değil", CSV, '"not_fragile" if OLUMSUZ.search(s) else "fragile"', '"fragile"', C + "test_06_kirilgan_degil"),
    ("CSV 6", "İstiflenmesin", CSV, 'if var("istiflen", "stackable") and OLUMSUZ.search(s):', 'if var("istiflenemez", "istiflenmez"):', C + "test_06_istiflenmesin"),
    ("CSV 7", "0'a yuvarlanan hücre reddi", CSV, "if json_sayi(deger) <= 0:", "if False:", C + "test_07_sifira_yuvarlanan_agirlik"),
    ("CSV 7", "toplam/adet 0'a yuvarlanma reddi", CSV, "if kg is not None and json_sayi(kg) <= 0:", "if False:", C + "test_07_toplamdan_sifira_bolunme"),
    ("Çözücü 9", "yanal paydada dara", MODEL, "return moment / (wt + tare);", "return moment / wt;", S + "test_09_yanal_dara_dahil"),
    ("Çözücü 9", "yanal sınırın kendisi", MODEL, "return moment / (wt + tare);", "return 0 * moment * wt;", S + "test_09_yanal_sinir_hala_korunur"),
    ("Çözücü 10", "istif sınırı zorunluluğu", ANA, 't.cap = t.frag && bos ? 0 :', 't.cap = bos ? 1e9 :', S + "test_10_istif_siniri_zorunlu"),
    ("Çözücü 10", "metin sayı reddi", JSN, 'if (p.k != NUM) throw', 'if (p.k == STR) return atof(p.s.c_str()); if (p.k != NUM) throw', S + "test_10_metin_sayi_reddedilir"),
    ("Çözücü 10", "tam sayı adet", JSN, "if (v != std::floor(v) || std::fabs(v) > 1e9)", "if (false)", S + "test_10_kesirli_adet_reddedilir"),
    ("Çözücü 10", "eksik ağırlık reddi", ANA, 't.kg = e.num("weight_kg", I, 0);', 't.kg = e.numOr("weight_kg", I, 0);', S + "test_10_agirlik_zorunlu"),
    ("Çözücü 10", "mantıksal alan reddi", JSN, "if (p.k != BOOL) throw", "if (false) throw", S + "test_10_mantiksal_alanlar_zorunlu"),
    ("Çözücü 10", "belge sonu denetimi", JSN, 'if (i != t.size()) err("belge sonunda fazlalik");', "", S + "test_10_bozuk_belge"),
    ("Denetim 1.4", "fark ham değerden", RAPOR, "yuvarla(Decimal(str(o)) - Decimal(str(b)), hane)", "yuvarla(o, hane) - yuvarla(b, hane)", D + "test_fark_ham_degerden"),
    ("Denetim 3.3", "basit referans notu", RAPOR, 'g.append("<p class=\'alt\'>%s</p>" % escape(" ".join(referans_notu(plan, baz, n, karar))))', "pass", D + "test_referansin_basit_oldugu_yazilir"),
    ("Denetim 5", "sentetik örnek damgası", RAPOR, 'if "sentetik" in str(man["id"]).lower():', "if False:", D + "test_sentetik_ornek_damgalanir"),
]
KONTROL = {"test_regresyon": C + "test_01_duzgun_satir_uyarisiz", "test_solver": S + "test_saglam_manifest"}


def kopya(ust):
    k = tempfile.mkdtemp(dir=ust)
    for ad in ("export_ops", "solver", "evaluator"):
        shutil.copytree(os.path.join(KOK, ad), os.path.join(k, ad), ignore=shutil.ignore_patterns("__pycache__", "kapali_sinav"))
    return k


def testler(k, adlar):
    modul = adlar[0].split(".")[0]
    d = os.path.join(k, "solver" if modul == "test_solver" else "export_ops", "tests")
    r = subprocess.run([sys.executable, "-B", "-m", "unittest", "-v", *adlar], cwd=d, capture_output=True, text=True, timeout=120)
    # Alt testler tek tek FAIL yazar; son hüküm için "FAIL:/ERROR:" başlıkları esas alınır.
    kotu = {t: tur for tur, t in re.findall(r"^(FAIL|ERROR): (test_\w+)", r.stderr, re.M)}
    if not re.search(r"^Ran %d test" % len(adlar), r.stderr, re.M):
        return {a: "ÇALIŞMADI" for a in adlar}
    return {a: kotu.get(a.split(".")[-1], "ok") for a in adlar}


def dene(ust, m):
    bulgu, ad, dosya, eski, yeni, test = m
    k = kopya(ust)
    try:
        yol = os.path.join(k, dosya)
        with open(yol, encoding="utf-8") as f:
            s = f.read()
        if s.count(eski) != 1:
            return False, "koruma metni %d kez bulundu" % s.count(eski)
        with open(yol, "w", encoding="utf-8") as f:
            f.write(s.replace(eski, yeni))
        if dosya.startswith("solver/"):
            b = subprocess.run([os.path.join(k, "solver", "build")], capture_output=True, text=True)
            if b.returncode:
                return False, "derlenmedi: " + b.stderr[-300:]
        kontrol = KONTROL[test.split(".")[0]]
        r = testler(k, [test, kontrol])
        return r[test] == "FAIL" and r[kontrol] == "ok", "%s; kontrol %s" % (r[test], r[kontrol])
    finally:
        shutil.rmtree(k)


def main():
    with tempfile.TemporaryDirectory(prefix="mm-mutasyon-") as ust:
        k = kopya(ust)
        temiz = {}
        for modul in KONTROL:
            hedef = sorted({m[5] for m in M if m[5].startswith(modul)} | {KONTROL[modul]})
            temiz.update(testler(k, hedef))
        bozuk = [t for t, s in temiz.items() if s != "ok"]
        print("Bozulmamış kopya: %d/%d hedef test geçti" % (len(temiz) - len(bozuk), len(temiz)), *bozuk)
        with ThreadPoolExecutor(4) as h:
            sonuc = list(h.map(lambda m: dene(ust, m), M))
    for m, (tamam, ne) in zip(M, sonuc):
        print("%-10s %-12s %-36s %s (%s)" % ("yakalandı" if tamam else "KAÇTI", m[0], m[1], m[5].split(".")[-1], ne))
    n = sum(t for t, _ in sonuc)
    print("Sökülen koruma: %d/%d yakalandı. Geçici kopya kaldı mı: %s" % (n, len(M), "evet" if os.path.exists(ust) else "hayır"))
    if "--json" in sys.argv:
        with open(sys.argv[sys.argv.index("--json") + 1], "w", encoding="utf-8") as f:
            json.dump([dict(bulgu=m[0], koruma=m[1], test=m[5].split(".")[-1], yakalandi=t, ayrinti=a)
                       for m, (t, a) in zip(M, sonuc)], f, ensure_ascii=False)
    return 0 if n == len(M) and not bozuk else 1


if __name__ == "__main__":
    sys.exit(main())
