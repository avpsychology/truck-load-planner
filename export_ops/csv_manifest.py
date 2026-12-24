"""Müşteriden gelen kirli Türkçe CSV çeki listesini manifest.json şemasına çevirir.

İlke: hiçbir satır sessizce kaybolmaz. Her satır ya manifeste girer, ya "HATA"
olarak satır numarasıyla reddedilir, ya da "BİLGİ" ile neden atlandığı yazılır.
"""
import argparse
import csv
import json
import os
import re
import sys
import unicodedata
from decimal import Decimal

AYIRICILAR = [";", ",", "\t", "|"]
AYIRICI_ADI = {";": "noktalı virgül", ",": "virgül", "\t": "sekme", "|": "dikey çizgi"}

# CONTRACT.md bölüm 2-3'teki standart 13,60 m TIR.
VARSAYILAN_ARAC = {
    "name": "Standart 13,60 m TIR",
    "length_cm": 1360, "width_cm": 245, "height_cm": 270,
    "payload_max_kg": 24000,
    "tare_kg": 7200, "tare_cg_x_cm": 680,
    "kingpin_x_cm": 160, "rear_bogie_x_cm": 1030,
    "tractor_front_empty_kg": 4800, "tractor_drive_empty_kg": 3000,
    "kingpin_to_front_ratio": 0.22,
    "limits_kg": {"front_min": 5200, "front_max": 7500, "drive_max": 11500, "bogie_max": 24000},
    "max_lateral_cg_offset_cm": 12,
}
VARSAYILAN_NAVLUN = Decimal(4200)

UZUNLUK = {  # -> cm
    "cm": "1", "santim": "1", "santimetre": "1",
    "mm": "0.1", "milim": "0.1", "milimetre": "0.1",
    "m": "100", "mt": "100", "metre": "100",
    "inc": "2.54", "inch": "2.54", "inches": "2.54", '"': "2.54",
}
AGIRLIK = {  # -> kg
    "kg": "1", "kgs": "1", "kilo": "1", "kilogram": "1",
    "g": "0.001", "gr": "0.001", "gram": "0.001",
    "t": "1000", "tn": "1000", "ton": "1000",
}
ADET = {b: "1" for b in (
    "adet", "ad", "koli", "palet", "plt", "kutu", "paket", "pk", "cuval", "kap",
    "sandik", "varil", "bidon", "rulo", "pcs", "parca", "tane")}
# Başlıkta görülürse dosya reddedilir: cm/kg saymak ölçüyü sessizce bozar.
YABANCI_BIRIM = {"ft", "feet", "foot", "dm", "desimetre", "km", "yd", "yard", "lb", "lbs", "libre", "pound",
                 "pounds", "oz", "ons", "mg", "kental"}
# Parantez içinde birim olmadığı bilinen sözcükler.
BIRIM_DEGIL = {"net", "brut", "dis", "ic", "birim", "adet", "koli", "kutu", "palet", "paket", "tane", "max", "maks",
               "azami", "x", "en", "boy", "yukseklik", "basina", "basi", "her", "bir", "1", "ortalama", "yaklasik"}
OLUMSUZ = re.compile(r"m[ae]z|m[ae]s[iı]n|m[ae]y[iı]n|sabit|degil|yasak|\b(not|non)\b")
BUYUK_BIRIM = {"m", "mt", "metre", "t", "tn", "ton"}

EVET = {"evet", "e", "var", "x", "1", "true", "dogru", "yes", "y", "✓", "✔", "olur", "serbest"}
HAYIR = {"hayir", "h", "yok", "0", "false", "yanlis", "no", "n", "-", "olmaz", "sabit"}
BOS_DEGER = {"", "-", "--", "yok", "n/a", "na", "null", "none", "#yok", "#n/a", "hayir", "h", "0"}

ALAN_ADI = {
    "sku": "Ürün kodu", "name": "Ürün adı", "length": "Boy", "width": "En",
    "height": "Yükseklik", "dims": "Ölçü", "weight": "Ağırlık",
    "total_weight": "Toplam ağırlık", "quantity": "Adet", "stop": "Durak",
    "rotatable": "Döndürülebilir", "not_rotatable": "Döndürülemez",
    "fragile": "Kırılgan", "not_fragile": "Kırılgan değil", "max_stack": "Azami istif yükü",
    "stackable": "İstiflenebilir", "not_stackable": "İstiflenemez",
    "group": "Uyumsuz grup", "len_unit": "Ölçü birimi", "wt_unit": "Ağırlık birimi",
}


class OkumaHatasi(ValueError):
    """Bir hücrenin veya dosyanın okunamadığını açıklayan Türkçe hata."""


def sade(metin):
    """Türkçe büyük/küçük harf ve aksan farklarını yok eden karşılaştırma anahtarı."""
    metin = metin.replace("İ", "i").replace("I", "i").replace("ı", "i").lower()
    metin = "".join(c for c in unicodedata.normalize("NFKD", metin) if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", metin).strip()


def temiz(metin):
    return re.sub(r"\s+", " ", metin.replace("\ufeff", "").replace("\u200b", "")).strip()


def tr_sayi(d):
    """Mesajlar için: 1234.5 -> 1.234,5"""
    s = format(Decimal(d).normalize(), "f")
    tam, _, kesir = s.partition(".")
    tam = re.sub(r"(?<=\d)(?=(\d{3})+$)", ".", tam)
    return tam + ("," + kesir if kesir else "")


def json_sayi(d):
    """Tam sayıysa int, değilse en çok 4 haneli float."""
    d = d.quantize(Decimal("0.0001"))
    return int(d) if d == d.to_integral_value() else float(d)


# ---------------------------------------------------------------- sayılar

def ondalik(ham, buyuk_birim=False):
    """Sayı metnini Decimal'e çevirir; (değer, belirsizlik notu | None) döner.

    Türkçe yazım esastır: virgül ondalık, üçlü gruplu nokta binlik ayırıcıdır.
    """
    s = ham.strip()
    if re.fullmatch(r"\d{1,3}([ ']\d{3})+([.,]\d+)?", s):
        s = re.sub(r"[ ']", "", s)
    if not re.fullmatch(r"\d[\d.,]*", s) or s[-1] in ".,":
        raise OkumaHatasi('"%s" sayı olarak okunamadı' % ham)
    if "," in s and "." in s:
        ond = "," if s.rfind(",") > s.rfind(".") else "."
        binlik = "." if ond == "," else ","
        tam, _, kesir = s.rpartition(ond)
        if not re.fullmatch(r"\d{1,3}(%s\d{3})+" % re.escape(binlik), tam):
            raise OkumaHatasi('"%s" sayısında nokta/virgül düzeni bozuk' % ham)
        return Decimal(tam.replace(binlik, "") + "." + kesir), None
    for isaret in ",.":
        if s.count(isaret) > 1:
            if not re.fullmatch(r"\d{1,3}(%s\d{3})+" % re.escape(isaret), s):
                raise OkumaHatasi('"%s" sayısında nokta/virgül düzeni bozuk' % ham)
            return Decimal(s.replace(isaret, "")), None
    uclu = re.fullmatch(r"[1-9]\d{0,2}[.,]\d{3}", s)
    if "." in s and uclu:
        if buyuk_birim:
            return Decimal(s), "ondalık"
        return Decimal(s.replace(".", "")), "binlik"
    deger = Decimal(s.replace(",", "."))
    return deger, ("ondalık" if uclu and not buyuk_birim else None)


def olculu(ham, birimler, varsayilan):
    """'80 cm', '1.200 kg', '4 adet' -> (temel birimde Decimal, not | None)"""
    s = temiz(ham)
    m = re.fullmatch(r"([^\d+\-]*)([+\-−]?)\s*(\d[\d.,' ]*?)\s*([^\d\s.,'][^\d]*)?", s)
    if not m:
        raise OkumaHatasi('"%s" sayı olarak okunamadı' % s)
    on, isaret, sayi, son = m.group(1).strip(), m.group(2), m.group(3), (m.group(4) or "").strip()
    if isaret in ("-", "−"):
        raise OkumaHatasi('"%s" negatif olamaz' % s)
    if on and son:
        raise OkumaHatasi('"%s" sayı olarak okunamadı' % s)
    birim = sade(on or son).strip(".:() ")
    if on and birim not in birimler:
        raise OkumaHatasi('"%s" kesin bir sayı değil' % s)
    if birim and birim not in birimler:
        raise OkumaHatasi('"%s" içindeki "%s" bu sütun için geçerli bir birim değil' % (s, on or son))
    birim = birim or varsayilan
    deger, notu = ondalik(sayi, birim in BUYUK_BIRIM)
    if deger <= 0:
        raise OkumaHatasi('"%s" sıfırdan büyük olmalı' % s)
    return deger * Decimal(birimler[birim]), notu


def mantiksal(ham):
    s = sade(temiz(ham)).strip(".")
    if s in EVET:
        return True
    if s in HAYIR:
        return False
    raise OkumaHatasi('"%s" Evet/Hayır olarak okunamadı' % temiz(ham))


# ---------------------------------------------------------------- başlıklar

def basligi_tani(baslik):
    """Başlık hücresi -> (alan, öncelik, birim, ölçü sırası) veya None."""
    s = sade(baslik)
    if not s:
        return None
    kel = re.findall(r"[a-z0-9]+", s)
    k = set(kel)
    uz = next((x for x in kel if x in UZUNLUK), None)
    ag = next((x for x in kel if x in AGIRLIK and x != "t"), None)
    # Tek başına "t" bir sütunu ağırlık yapmaz, ama ağırlık/istif sütununda birimi tondur.
    ag_birim = ag or ("t" if "t" in k else None)
    if not uz and re.search(r"[\"″”]", s):
        uz = '"'

    def var(*parcalar):
        return any(p in s for p in parcalar)

    def bul(alan, oncelik=5, birim=None, sira=None):
        return alan, oncelik, birim, sira

    if k & {"musteri", "siparis", "irsaliye", "fatura", "firma", "tarih", "tarihi", "hacim", "hacmi",
            "desi", "m3", "adres", "adresi", "telefon", "fiyat", "tutar", "ici", "icindeki"}:
        return None
    if var("uyumsuz", "tehlike", "ayrim grub", "yuk grubu", "incompatible") or "adr" in k:
        return bul("group")
    if var("istif", "ust yuk", "ustune", "uzerine", "stack"):
        if var("istiflen", "stackable") and OLUMSUZ.search(s):
            return bul("not_stackable")
        if var("istiflen", "stackable"):
            return bul("stackable")
        if k & {"kat", "kati", "adet", "adedi", "sayisi"}:
            return None  # kat sayısı kilogram değildir; tahmin etmiyoruz
        return bul("max_stack", birim=ag_birim)
    if var("kirilgan", "kirilabil", "kirilacak", "kirilir", "kirilmaz", "hassas", "fragile"):
        return bul("not_fragile" if OLUMSUZ.search(s) else "fragile")
    if var("dondur", "doner", "donebil", "donemez", "donmez", "cevril", "cevir", "rotat") or k & {"yon", "yonu"}:
        return bul("not_rotatable" if OLUMSUZ.search(s) else "rotatable")
    if var("birim") and var("olcu", "boyut", "ebat", "uzunluk"):
        return bul("len_unit")
    if var("agirlik birim"):
        return bul("wt_unit")
    # "Ölçü", "Ebat (cm)", "En x Boy x Yükseklik", "ExBxY"
    harf = {"b": "length", "l": "length", "u": "length", "e": "width", "w": "width", "g": "width",
            "y": "height", "h": "height"}
    kisa = re.search(r"\b([ebglwyhu]) ?[x*×/] ?([ebglwyhu]) ?[x*×/] ?([ebglwyhu])\b", s)
    yer = {}
    for i, x in enumerate(kel):
        for alan, adlar in (("length", ("boy", "uzunluk")), ("width", ("en", "genislik")),
                            ("height", ("yukseklik", "yuk", "yuks"))):
            if x in adlar:
                yer.setdefault(alan, i)
    if kisa and len({harf[h] for h in kisa.groups()}) == 3:
        return bul("dims", birim=uz, sira=[harf[h] for h in kisa.groups()])
    if len(yer) == 3:
        return bul("dims", birim=uz, sira=sorted(yer, key=yer.get))
    if var("olcu", "ebat", "boyut", "dimension"):
        return bul("dims", birim=uz)
    if k & {"boy", "boyu", "uzunluk", "uzunlugu", "derinlik", "length"}:
        return bul("length", birim=uz)
    if k & {"en", "eni", "genislik", "genisligi", "width"}:
        return bul("width", birim=uz)
    if k & {"yukseklik", "yuksekligi", "yuks", "height"} or ("yuk" in k and (uz or len(k) == 1)):
        return bul("height", birim=uz)
    if var("agirlik", "agirlig", "weight") or k & {"kilo", "kilosu", "brut", "net"} or ag:
        toplam = "total" in k or any(x.startswith("toplam") for x in kel) or re.search(r"\btop\.", s)
        return bul("total_weight" if toplam else "weight",
                   7 if k & {"brut", "gross"} else 3 if "net" in k else 5, ag_birim)
    if k & {"adet", "adedi", "miktar", "miktari", "sayisi", "qty", "quantity"}:
        return bul("quantity")
    if not k & {"adi", "ad", "il", "sehir"}:
        if k & {"durak", "duragi", "stop"} or (
                var("bosaltma", "teslim", "indirme", "ugrama") and k & {"sira", "sirasi", "no", "noktasi"}):
            return bul("stop")
    if k & {"kod", "kodu", "sku", "barkod", "referans", "ref"} or (
            k & {"stok", "urun", "malzeme", "parca", "kalem"} and k & {"no", "numarasi"}):
        return bul("sku", 3 if "barkod" in k else 5)
    if k & {"adi", "ad", "isim", "ismi", "name"}:
        return bul("name", 7)
    if var("aciklama", "tanim", "cins", "description") or k & {"urun", "malzeme", "mal"}:
        return bul("name")
    return None


def birim_sorunu(baslik):
    """Başlıkta tanınmayan birim -> (kesin yabancı birim mi, metin) veya None."""
    s = sade(baslik)
    for x in re.findall(r"[a-z0-9]+", s):
        if x in YABANCI_BIRIM:
            return True, x
    for parca in re.findall(r"[(\[]([^)\]]*)[)\]]", s):
        kel = re.findall(r"[^\s/.,;:*×-]+", parca)
        if kel and not any(x in UZUNLUK or x in AGIRLIK for x in kel) and set(kel) - BIRIM_DEGIL:
            return False, parca.strip()
    return None


def sutunlari_esle(hucreler):
    """Alan -> (sütun no, birim, sıra). Aynı alana iki aday varsa önceliklisi kazanır."""
    es = {}
    for i, h in enumerate(hucreler):
        t = basligi_tani(h)
        if t and (t[0] not in es or t[1] > es[t[0]][3]):
            es[t[0]] = (i, t[2], t[3], t[1])
    return es


# ---------------------------------------------------------------- satırlar

def metni_oku(yol):
    with open(yol, "rb") as f:
        ham = f.read()
    if ham[:2] in (b"\xff\xfe", b"\xfe\xff"):
        return ham.decode("utf-16"), "utf-16"
    try:
        return ham.decode("utf-8-sig"), "utf-8"
    except UnicodeDecodeError:
        return ham.decode("cp1254", errors="replace"), "windows-1254"


def bol(satir, ayirici, tirnaksiz=False):
    kip = csv.QUOTE_NONE if tirnaksiz else csv.QUOTE_MINIMAL
    return next(csv.reader([satir], delimiter=ayirici, quoting=kip, skipinitialspace=True), [])


def kayitlar(satirlar, ayirici, bas=0, beklenen=None):
    """(ilk satır no, son satır no, hücreler) üretir.

    Kapanmamış bir tırnağın dosyanın kalanını yutmasına izin verilmez: çok satırlı
    hücre ancak birleşim tutarlı sütun sayısı verirse kabul edilir.
    """
    i = bas
    while i < len(satirlar):
        satir, son = satirlar[i], i
        acik = satir.count('"') % 2 == 1 and re.search(r'(^|%s)\s*"' % re.escape(ayirici), satir)
        if not acik:
            hucre = bol(satir, ayirici)
        else:
            hucre = bol(satir, ayirici, True)
            if beklenen is None or len(hucre) != beklenen:
                for j in range(i + 1, min(i + 6, len(satirlar))):
                    parca = "\n".join(satirlar[i:j + 1])
                    if parca.count('"') % 2 == 0:
                        birlesik = bol(parca, ayirici)
                        if beklenen is None or len(birlesik) == beklenen:
                            hucre, son = birlesik, j
                        break
        if beklenen and beklenen > 1 and len(hucre) == 1 and ayirici in hucre[0]:
            hucre = bol(hucre[0], ayirici)  # satırın tamamı tırnak içine alınmış
        yield i + 1, son + 1, [temiz(h) for h in hucre]
        i = son + 1


def baslik_bul(satirlar):
    """En çok alan tanınan (ayırıcı, başlık satırı) ikilisini seçer."""
    en_iyi = None
    for ayirici in AYIRICILAR:
        for sira, (ilk, son, hucre) in enumerate(kayitlar(satirlar, ayirici)):
            if sira >= 40:
                break
            es = sutunlari_esle(hucre)
            if len(es) >= 2 and (en_iyi is None or len(es) > len(en_iyi[4])):
                en_iyi = (ayirici, ilk, son, hucre, es)
    return en_iyi


class Donusturucu:
    def __init__(self, istif_kg=None):
        self.istif_kg = istif_kg
        self.hatalar, self.uyarilar, self.bilgiler = [], [], []
        self.kalemler = []   # (satır no, item)
        self.bos_satir = 0
        self.veri_satiri = 0
        self.gruplar = {}
        self.nokta_ondalik = set()
        self.binlik = {}     # alan -> binlik ayırıcı sayılan ilk örnek
        self.sozel = set()   # Evet/Hayır sütunları (0/1 değil)
        self.ayirici = None

    # -- hücre erişimi
    def h(self, satir, alan):
        s = self.es.get(alan)
        return satir[s[0]] if s and s[0] < len(satir) else ""

    def olc(self, satir, no, alan, birimler, varsayilan, ham=None):
        ham = self.h(satir, alan) if ham is None else ham
        ad = ALAN_ADI[alan]
        if sade(ham) in ("", "-"):
            raise OkumaHatasi("%s boş" % ad)
        try:
            deger, notu = olculu(ham, birimler, varsayilan)
        except OkumaHatasi as e:
            raise OkumaHatasi("%s: %s" % (ad, e))
        if json_sayi(deger) <= 0:  # manifest 4 hane taşır; 0'a yuvarlanan değer sessizce geçmesin
            raise OkumaHatasi('%s: "%s" manifestte 0\'a yuvarlanıyor; birim hatalı olabilir' % (ad, ham))
        if notu == "binlik" and alan not in self.nokta_ondalik:
            self.binlik.setdefault(alan, (no, ham, deger))
        if notu == "ondalık" or (notu == "binlik" and alan in self.nokta_ondalik):
            self.uyarilar.append((no, '%s: "%s" iki türlü okunabilir; %s %s olarak alındı, teyit edin' % (
                ad, ham, tr_sayi(deger), "kg" if birimler is AGIRLIK else "cm" if birimler is UZUNLUK else "adet")))
        return deger

    def satir_birimi(self, satir, alan, birimler, sutun_birimi, temel):
        ham = sade(self.h(satir, alan)).strip(". ")
        if not ham:
            return sutun_birimi or temel
        if ham not in birimler:
            raise OkumaHatasi('%s: "%s" tanınmadı' % (ALAN_ADI[alan], self.h(satir, alan)))
        return ham

    def cevir(self, metin):
        satirlar = re.split(r"\r\n|\n|\r", metin)
        if satirlar and not satirlar[-1]:
            satirlar.pop()  # dosya sonundaki satır sonu, boş satır değildir
        bulunan = baslik_bul(satirlar)
        if not bulunan:
            raise OkumaHatasi("Başlık satırı bulunamadı. Boy, En, Yükseklik, Ağırlık ve Adet gibi "
                              "sütun başlıkları içeren bir satır gerekli.")
        ayirici, ilk, son, baslik, self.es = bulunan
        eksik = [] if "dims" in self.es else [ALAN_ADI[a] for a in ("length", "width", "height") if a not in self.es]
        if not {"weight", "total_weight"} & set(self.es):
            eksik.append(ALAN_ADI["weight"])
        if not {"sku", "name"} & set(self.es):
            eksik.append("Ürün kodu veya Ürün adı")
        if eksik:
            raise OkumaHatasi("Başlık satırında (satır %d) zorunlu sütun eksik: %s. Görülen başlıklar: %s" % (
                ilk, ", ".join(eksik), " | ".join(b for b in baslik if b)))
        for no, _, hucre in kayitlar(satirlar[:ilk - 1], ayirici):
            if any(hucre):
                self.bilgiler.append((no, 'başlıktan önceki metin atlandı: "%s"' % " ".join(x for x in hucre if x)))
            else:
                self.bos_satir += 1
        self.bilgiler.append((ilk, "başlık satırı; ayırıcı %s; eşleşen sütunlar: %s" % (
            AYIRICI_ADI[ayirici], ", ".join("%s→%s" % (baslik[v[0]], ALAN_ADI[a]) for a, v in self.es.items()))))
        kullanilan = {v[0] for v in self.es.values()}
        atil = [b for i, b in enumerate(baslik) if b and i not in kullanilan]
        if atil:
            self.uyarilar.append((ilk, "tanınmayan sütunlar manifeste alınmadı: " + ", ".join(atil)))
        self._varsayilan_uyarilari()
        self._birimleri_denetle(ilk, baslik)

        self.ayirici = ayirici
        n = len(baslik)
        kay = []
        for no, _, hucre in kayitlar(satirlar, ayirici, son, n):
            if not any(hucre):
                self.bos_satir += 1
                continue
            if len(hucre) == 1 and n > 1:
                for diger in AYIRICILAR:
                    aday = [temiz(x) for x in bol(satirlar[no - 1], diger)]
                    if diger != ayirici and len(aday) == n:
                        hucre = aday
                        self.bilgiler.append((no, "bu satırın ayırıcısı farklı (%s); ona göre okundu" % AYIRICI_ADI[diger]))
                        break
            kay.append((no, hucre))
        # "420.5" gibi noktalı ondalık kullanan sütunda "1.200" belirsizdir -> uyarı
        # "0.850" de kanıttır: binlik grup sıfırla başlamaz.
        kanit = r"(?:\d+\.(?:\d{1,2}|\d{4,})|0+\.\d+)(?!\d|[.,])"
        for alan in ("length", "width", "height", "weight", "total_weight", "max_stack", "quantity"):
            if any(re.match(kanit, self.h(x, alan)) for _, x in kay):
                self.nokta_ondalik.add(alan)
        if any(re.match(kanit, p.strip()) for _, x in kay for p in re.split(r"[xX×*/]", self.h(x, "dims"))):
            self.nokta_ondalik |= {"length", "width", "height"}
        for alan in ("rotatable", "not_rotatable", "fragile", "not_fragile", "stackable", "not_stackable"):
            if any(self.h(x, alan) and not self.h(x, alan).isdigit() for _, x in kay):
                self.sozel.add(alan)
        for no, hucre in kay:
            self._satir(no, hucre, n, baslik)
        for alan, (no, ham, deger) in self.binlik.items():
            self.bilgiler.append((no, '%s: "%s" gibi noktalı üçlü gruplar binlik ayırıcı sayıldı (ör. %s)' % (
                ALAN_ADI[alan], ham, tr_sayi(deger))))
        self._yinelenenler()

    def _birimleri_denetle(self, no, baslik):
        for alan in ("length", "width", "height", "dims", "weight", "total_weight", "max_stack"):
            if alan not in self.es or self.es[alan][1]:
                continue
            ad = baslik[self.es[alan][0]]
            sorun = birim_sorunu(ad)
            if not sorun:
                continue
            temel = "kg" if alan in ("weight", "total_weight", "max_stack") else "cm"
            if sorun[0]:
                raise OkumaHatasi('Başlık "%s" (satır %d): "%s" birimi desteklenmiyor; sütunu %s birimine çevirin' % (
                    ad, no, sorun[1], temel))
            self.uyarilar.append((no, 'başlık "%s": "%s" birim olarak tanınmadı; %s varsayıldı, teyit edin' % (
                ad, sorun[1], temel)))

    def _varsayilan_uyarilari(self):
        e = set(self.es)
        if "quantity" not in e:
            self.uyarilar.append((None, "Adet sütunu yok; her satır 1 adet sayıldı."))
        if "stop" not in e:
            self.uyarilar.append((None, "Durak sütunu yok; tüm yük tek durak (1) sayıldı."))
        if not e & {"rotatable", "not_rotatable"}:
            self.uyarilar.append((None, "Döndürülebilir sütunu yok; tüm ürünler yatayda çevrilebilir sayıldı."))
        if not e & {"fragile", "not_fragile"}:
            self.uyarilar.append((None, "Kırılgan sütunu yok; hiçbir ürün kırılgan işaretlenmedi."))
        if "max_stack" not in e:
            self.uyarilar.append((None, "Azami istif yükü sütunu yok; " + self._istif_aciklama()))

    def _istif_aciklama(self):
        if self.istif_kg is None:
            return "güvenli tarafta kalmak için 0 kg (üstüne yük konmaz) alındı. " \
                   "Başka değer için --default-stack-kg kullanın."
        return "--default-stack-kg ile verilen %s kg alındı." % tr_sayi(self.istif_kg)

    def _satir(self, no, satir, n, baslik):
        dolu = [x for x in satir if x]
        if [sade(x) for x in satir] == [sade(x) for x in baslik]:
            self.bilgiler.append((no, "tekrarlanan başlık satırı atlandı"))
            return
        olcu_var = any(self.h(satir, a) for a in ("length", "width", "height", "dims"))
        if re.match(r"(genel |ara )?(toplam|total)\b", sade(dolu[0])) and not olcu_var:
            self.bilgiler.append((no, 'toplam satırı atlandı: "%s"' % " ".join(dolu)))
            return
        self.veri_satiri += 1
        etiket = self.h(satir, "sku") or self.h(satir, "name")
        # Virgül ayırıcıda boş taşma da reddedilir: son sütun boşsa "420,5" kaymasının tek izi budur.
        if any(satir[n:]) or (len(satir) > n and self.ayirici == ","):
            self.hatalar.append((no, etiket, [
                "%d sütun bekleniyordu, %d bulundu. Ondalık virgül ayırıcıyla karışmış olabilir; "
                'sayıyı tırnak içine alın ("120,5") veya noktalı virgülle ayırın' % (n, len(satir))]))
            return
        uyari_basi = len(self.uyarilar)
        self._hucre_sayisi(no, satir, n)
        item, hatalar = self._item(no, satir)
        if hatalar:
            del self.uyarilar[uyari_basi:]  # reddedilen satırın uyarıları gürültüdür
            self.hatalar.append((no, etiket, hatalar))
        else:
            self.kalemler.append((no, item))

    def _hucre_sayisi(self, no, satir, n):
        if len(satir) != n:
            self.uyarilar.append((no, "%d sütun bekleniyordu, %d bulundu; %s, teyit edin" % (
                n, len(satir), "eksik hücreler boş sayıldı" if len(satir) < n else "sondaki boş hücreler atlandı")))
        if self.ayirici != ",":
            return
        # Kayan satırda hücre sayısı tutabilir (sondaki virgül yazılmamışsa); iz, metin sütunundaki sayıdır.
        for alan in ["group"] + sorted(self.sozel):
            if self.h(satir, alan).isdigit():
                self.uyarilar.append((no, '%s: "%s" sayı; ondalık virgül satırı kaydırmış olabilir, '
                                          "ağırlık, adet ve durağı teyit edin" % (ALAN_ADI[alan], self.h(satir, alan))))

    def _item(self, no, satir):
        hatalar = []

        def dene(f, *a, **kw):
            try:
                return f(*a, **kw)
            except OkumaHatasi as e:
                hatalar.append(str(e))
                return None

        sku, ad = self.h(satir, "sku"), self.h(satir, "name")
        if not sku and not ad:
            hatalar.append("Ürün kodu ve ürün adı boş")
        elif not sku:
            sku = "SATIR-%03d" % no
            self.uyarilar.append((no, 'ürün kodu boş; "%s" kodu verildi' % sku))

        boyut = dene(self._boyutlar, no, satir) or {}
        for h in boyut.pop("hatalar", []):
            hatalar.append(h)

        adet = Decimal(1)
        if "quantity" in self.es:
            adet = dene(self.olc, satir, no, "quantity", ADET, "adet")
            if adet is not None and adet != adet.to_integral_value():
                hatalar.append('Adet: "%s" tam sayı değil' % self.h(satir, "quantity"))
                adet = None

        kg = dene(self._agirlik, no, satir, adet)

        durak = 1
        if "stop" in self.es:
            ham = self.h(satir, "stop")
            m = re.fullmatch(r"(?:durak|d|stop)?[ .:\-#]*(\d+)(?:[.,]0+)?[ .]*(?:durak)?", sade(ham))
            if not ham:
                hatalar.append("Durak boş")
            elif not m or int(m.group(1)) < 1:
                hatalar.append('Durak: "%s" boşaltma sırası (1, 2, 3…) olarak okunamadı' % ham)
            else:
                durak = int(m.group(1))

        def secim(alan, ters, varsayilan):
            if self.h(satir, alan):
                return mantiksal(self.h(satir, alan))
            if ters and self.h(satir, ters):
                return not mantiksal(self.h(satir, ters))
            return varsayilan

        doner = dene(secim, "rotatable", "not_rotatable", True)
        kirilgan = dene(secim, "fragile", "not_fragile", False)
        istiflenir = dene(secim, "stackable", "not_stackable", True)

        ham = self.h(satir, "max_stack")
        if istiflenir is False:
            istif = Decimal(0)
        elif sade(ham) in ("0", "yok", "0 kg", "0,0"):
            istif = Decimal(0)
        elif sade(ham) not in ("", "-"):
            istif = dene(self.olc, satir, no, "max_stack", AGIRLIK, self.es["max_stack"][1] or "kg")
        else:
            istif = Decimal(0) if kirilgan else (self.istif_kg or Decimal(0))
            if "max_stack" in self.es and not kirilgan:
                self.uyarilar.append((no, "azami istif yükü boş; " + self._istif_aciklama()))

        grup = self.h(satir, "group")
        if sade(grup) in BOS_DEGER:
            grup = None
        else:  # "Kimya" / "KİMYA" aynı gruptur; ilk görülen yazım kullanılır
            grup = self.gruplar.setdefault(sade(grup), grup)

        if len(boyut) == 3:
            self._araca_sigar(boyut, doner, hatalar)
            for alan, d in boyut.items():
                if d < 5:
                    self.uyarilar.append((no, "%s %s cm çok küçük görünüyor; birim metre olabilir mi?" % (
                        ALAN_ADI[alan], tr_sayi(d))))
        if kg is not None and json_sayi(kg) <= 0:
            hatalar.append("Ağırlık: kutu başına değer manifestte 0 kg'a yuvarlanıyor")
        if kg is not None and kg > VARSAYILAN_ARAC["payload_max_kg"]:
            hatalar.append("Ağırlık: %s kg tek başına araç kapasitesini (%s kg) aşıyor" % (
                tr_sayi(kg), tr_sayi(VARSAYILAN_ARAC["payload_max_kg"])))
        if hatalar:
            return None, hatalar
        return {
            "sku": sku, "name": ad or sku,
            "length_cm": json_sayi(boyut["length"]), "width_cm": json_sayi(boyut["width"]),
            "height_cm": json_sayi(boyut["height"]),
            "weight_kg": json_sayi(kg), "quantity": int(adet), "stop": durak,
            "rotatable_xy": doner, "fragile": kirilgan,
            "max_stack_load_kg": float(istif), "incompatible_group": grup,
        }, []

    def _boyutlar(self, no, satir):
        sonuc, hatalar = {}, []
        ayri = [a for a in ("length", "width", "height") if a in self.es]
        ham = self.h(satir, "dims")
        if "dims" in self.es and (ham or len(ayri) < 3):
            _, birim, sira, _ = self.es["dims"]
            parca = [p.strip() for p in re.split(r"[xX×*/]", ham)]
            if len(parca) != 3:
                raise OkumaHatasi('Ölçü: "%s" Boy x En x Yükseklik biçiminde değil' % ham)
            son = re.search(r"[^\W\d_]+\.?$", parca[2])  # "120x80x100 cm": birim hepsine uygulanır
            birim = self.satir_birimi(satir, "len_unit", UZUNLUK, birim, "cm")
            if son and sade(son.group()).strip(".") in UZUNLUK:
                birim = sade(son.group()).strip(".")
            hucreler = [(a, p, birim) for a, p in zip(sira or ["length", "width", "height"], parca)]
        else:
            hucreler = [(a, None, self.satir_birimi(satir, "len_unit", UZUNLUK, self.es[a][1], "cm")) for a in ayri]
        for alan, p, birim in hucreler:
            try:
                sonuc[alan] = self.olc(satir, no, alan, UZUNLUK, birim, p)
            except OkumaHatasi as e:
                hatalar.append(str(e))
        sonuc["hatalar"] = hatalar
        return sonuc

    def _agirlik(self, no, satir, adet):
        def oku(alan):
            return self.olc(satir, no, alan, AGIRLIK,
                            self.satir_birimi(satir, "wt_unit", AGIRLIK, self.es[alan][1], "kg"))
        toplam_var = bool(self.h(satir, "total_weight"))
        if self.h(satir, "weight") or not toplam_var:
            alan = "weight" if "weight" in self.es else "total_weight"
            kg = oku(alan)
            if toplam_var and alan == "weight" and adet:
                toplam = oku("total_weight")
                if abs(toplam - kg * adet) > max(Decimal(1), toplam * Decimal("0.01")):
                    self.uyarilar.append((no, "toplam ağırlık tutmuyor: %s adet × %s kg = %s kg, listede %s kg. "
                                              "Birim ağırlık esas alındı, teyit edin" % (
                                                  tr_sayi(adet), tr_sayi(kg), tr_sayi(kg * adet), tr_sayi(toplam))))
            return kg
        toplam = oku("total_weight")
        if not adet:
            return None  # adet hatası zaten raporlandı
        self.uyarilar.append((no, "birim ağırlık yok; toplam %s kg / %s adet = %s kg alındı" % (
            tr_sayi(toplam), tr_sayi(adet), tr_sayi((toplam / adet).quantize(Decimal("0.0001"))))))
        return toplam / adet

    @staticmethod
    def _araca_sigar(b, doner, hatalar):
        L, W, H = (VARSAYILAN_ARAC[k] for k in ("length_cm", "width_cm", "height_cm"))
        duz = b["length"] <= L and b["width"] <= W
        ters = doner is not False and b["width"] <= L and b["length"] <= W
        if b["height"] > H or not (duz or ters):
            hatalar.append("%s×%s×%s cm ölçüsü araca (%d×%d×%d cm) sığmıyor; birim hatalı olabilir" % (
                tr_sayi(b["length"]), tr_sayi(b["width"]), tr_sayi(b["height"]), L, W, H))

    def _yinelenenler(self):
        """plan.json kutuları 'SKU#n' ile adlandırdığından her sku tek kalem olmalı."""
        sonuc, gorulen = [], {}
        kodlar = {it["sku"] for _, it in self.kalemler}
        for no, it in self.kalemler:
            onceki = next((k for k in gorulen.get(it["sku"], []) if all(
                k[1][a] == it[a] for a in it if a not in ("sku", "quantity", "name"))), None)
            if onceki:
                onceki[1]["quantity"] += it["quantity"]
                self.uyarilar.append((no, '"%s" satır %d ile aynı; adetler toplandı (%d). '
                                          "Mükerrer kayıtsa düzeltin" % (it["sku"], onceki[0], onceki[1]["quantity"])))
                continue
            asil = it["sku"]
            if asil in gorulen:
                taban = yeni = "%s-D%d" % (asil, it["stop"])
                i = 2
                while yeni in kodlar:
                    yeni, i = "%s-%d" % (taban, i), i + 1
                it["sku"] = yeni
                kodlar.add(yeni)
                self.uyarilar.append((no, '"%s" kodu satır %d\'de farklı özelliklerle geçiyor; bu satıra "%s" '
                                          "kodu verildi" % (asil, gorulen[asil][0][0], yeni)))
            gorulen.setdefault(asil, []).append((no, it))
            sonuc.append((no, it))
        self.kalemler = sonuc


def raporla(d, yaz):
    yaz_no = lambda no: "dosya geneli" if no is None else "satır %d" % no
    for no, m in sorted(d.bilgiler, key=lambda x: x[0]):
        yaz("BİLGİ  %s: %s" % (yaz_no(no), m))
    for no, m in sorted(d.uyarilar, key=lambda x: x[0] or 0):
        yaz("UYARI  %s: %s" % (yaz_no(no), m))
    for no, etiket, hatalar in d.hatalar:
        yaz("HATA   satır %d%s: %s" % (no, " (%s)" % etiket if etiket else "", "; ".join(hatalar)))


def main(argv=None):
    p = argparse.ArgumentParser(prog="run_csv", description="Kirli Türkçe CSV çeki listesini manifest.json'a çevirir.",
                                epilog="Çıkış kodu: 0 = tüm satırlar çevrildi, 2 = manifest yazıldı ama bazı satırlar "
                                       "reddedildi, 1 = manifest yazılamadı.")
    p.add_argument("--input", required=True, help="CSV dosyası")
    p.add_argument("--output", required=True, help="yazılacak manifest.json")
    p.add_argument("--scenario-id", help="varsayılan: CSV dosya adı")
    p.add_argument("--freight-cost-eur", type=Decimal, help="araç başı navlun (varsayılan 4200)")
    p.add_argument("--default-stack-kg", type=Decimal, help="istif yükü bilinmeyen ürünler için kg (varsayılan 0)")
    a = p.parse_args(argv)
    for ad, v in (("--freight-cost-eur", a.freight_cost_eur), ("--default-stack-kg", a.default_stack_kg)):
        if v is not None and (not v.is_finite() or v < 0):
            p.error("%s negatif olmayan bir sayı olmalı" % ad)

    yaz = lambda m: print(m, file=sys.stderr)
    d = Donusturucu(a.default_stack_kg)
    try:
        metin, kodlama = metni_oku(a.input)
        d.cevir(metin)
    except OSError as e:
        yaz("HATA   dosya okunamadı: %s (%s)" % (a.input, e.strerror))
        return 1
    except (OkumaHatasi, UnicodeError, csv.Error) as e:
        yaz("HATA   %s" % e)
        yaz("SONUÇ  manifest yazılmadı.")
        return 1
    if a.freight_cost_eur is None:
        d.uyarilar.append((None, "araç başı navlun verilmedi; %s € varsayıldı. Tasarruf hesabı buna dayanır, "
                                 "gerçek değeri --freight-cost-eur ile girin." % tr_sayi(VARSAYILAN_NAVLUN)))
    raporla(d, yaz)
    if kodlama != "utf-8":
        yaz("BİLGİ  dosya kodlaması %s olarak okundu" % kodlama)
    ozet = "%d veri satırı: %d kabul, %d ret; %d boş satır atlandı" % (
        d.veri_satiri, d.veri_satiri - len(d.hatalar), len(d.hatalar), d.bos_satir)
    if not d.kalemler:
        yaz("SONUÇ  %s. Geçerli satır kalmadığı için manifest yazılmadı." % ozet)
        return 1

    items = [it for _, it in d.kalemler]
    navlun = VARSAYILAN_NAVLUN if a.freight_cost_eur is None else a.freight_cost_eur
    manifest = {
        "scenario_id": a.scenario_id or os.path.splitext(os.path.basename(a.input))[0],
        "freight_cost_per_truck_eur": json_sayi(navlun),
        "vehicle": VARSAYILAN_ARAC,
        "stops": sorted({it["stop"] for it in items}),
        "items": items,
    }
    try:
        os.makedirs(os.path.dirname(os.path.abspath(a.output)), exist_ok=True)
        with open(a.output, "w", encoding="utf-8") as f:
            json.dump(manifest, f, ensure_ascii=False, indent=2)
            f.write("\n")
    except OSError as e:
        yaz("HATA   manifest yazılamadı: %s (%s)" % (a.output, e.strerror))
        return 1
    toplam_kg = sum(Decimal(str(i["weight_kg"])) * i["quantity"] for i in items)
    yaz("SONUÇ  %s. Manifest: %d kalem, %s adet, %s kg → %s" % (
        ozet, len(items), tr_sayi(sum(i["quantity"] for i in items)), tr_sayi(toplam_kg), a.output))
    if d.hatalar:
        yaz("DİKKAT manifest EKSİK: reddedilen %d satırdaki yük manifestte yok (çıkış kodu 2)." % len(d.hatalar))
        return 2
    return 0
