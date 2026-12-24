"""Forklift Yükleme Föyü ve Tasarruf Kanıt Raporu (yazdırılabilir HTML)."""
import argparse
import datetime
import hashlib
import json
import os
import sys
from decimal import ROUND_HALF_UP, Decimal
from html import escape

import hesap

FOY = "forklift_yukleme_foyu.html"
KANIT = "tasarruf_kanit_raporu.html"
# Açık dolgular: siyah-beyaz baskıda da yazı okunur, durak ayrıca "D1" ile yazılır.
RENK = ["#cfe3f5", "#fbe0b5", "#d3ecd0", "#ecd5ee", "#f7cfc8", "#dcdcc4", "#c9ebe8", "#e2dcf6"]


def yuvarla(v, hane=0):
    return Decimal(str(v)).quantize(Decimal(1).scaleb(-hane), ROUND_HALF_UP)


def tr(v, hane=0, kirp=False):
    """1234.5 -> 1.234,5 ; kirp: sondaki sıfırları at"""
    s = format(yuvarla(v, hane) + 0, ",f")  # + 0: "-0,0" yazılmasın
    if kirp and "." in s:
        s = s.rstrip("0").rstrip(".")
    s = s.replace(",", "\0").replace(".", ",").replace("\0", ".")
    return s


def cm(v):
    return tr(v, 1, True)


def yuzde(v):
    return "%" + tr(v, 1)


def eur(v):
    return tr(v, 2 if yuvarla(v, 2) != yuvarla(v) else 0) + " €"


CSS = """
*{box-sizing:border-box}
body{font:10pt/1.4 "Helvetica Neue",Arial,"Liberation Sans",sans-serif;color:#1a1a1a;margin:0;background:#e9e9e6}
main{background:#fff;margin:8mm auto;padding:10mm}
h1{font-size:17pt;line-height:1.2;margin:0 0 1mm}
h2{font-size:12pt;margin:6mm 0 2mm;break-after:avoid}
p{margin:0 0 2mm}
.alt{color:#555;font-size:9pt}
table{border-collapse:collapse;width:100%;font-size:9pt}
th,td{padding:1mm 1.6mm;border-bottom:.25mm solid #c8c8c8;text-align:left;vertical-align:top}
th{font-weight:600;border-bottom:.5mm solid #1a1a1a;vertical-align:bottom}
thead{display:table-header-group}
tr{break-inside:avoid}
.s{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
.kotu{font-weight:700;color:#a11212}
.kutu{border:.5mm solid #1a1a1a;padding:2.5mm 3mm;margin:3mm 0;break-inside:avoid}
.kutu.kotu-k{border-color:#a11212}
.kutu ul{margin:1mm 0 0;padding-left:5mm}
svg{display:block;width:100%;height:auto}
figure{margin:0 0 2mm;break-inside:avoid}
figcaption{font-size:9pt;font-weight:600;margin-bottom:.5mm}
@media print{body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
main{margin:0;padding:0;width:auto!important}}
"""


def sayfa(baslik, css, govde):
    return ('<!DOCTYPE html>\n<html lang="tr"><head><meta charset="utf-8">'
            '<meta name="viewport" content="width=device-width,initial-scale=1">'
            "<title>%s</title><style>%s%s</style></head><body>%s</body></html>\n" % (escape(baslik), CSS, css, govde))


def liste(maddeler, azami=12):
    m = ["<li>%s</li>" % escape(str(x)) for x in maddeler[:azami]]
    if len(maddeler) > azami:
        m.append("<li>… ve %d bulgu daha</li>" % (len(maddeler) - azami))
    return "<ul>%s</ul>" % "".join(m)


# ------------------------------------------------------------------ çizim

def _kutu_svg(k, x, y, g, yuk, renk):
    etiket = str(k["adim"])
    boy = max(8, min(26, g / (0.62 * len(etiket) + 0.3), yuk * 0.75))
    alt = g >= 34 and yuk >= 2.1 * boy
    s = ['<rect x="%.2f" y="%.2f" width="%.2f" height="%.2f" fill="%s" stroke="#1a1a1a" stroke-width="%s"%s/>' % (
        x, y, g, yuk, renk[k["durak"]], 3.5 if k["kirilgan"] else 1.3,
        ' stroke-dasharray="9 5"' if k["kirilgan"] else "")]
    ox, oy = x + g / 2, y + yuk / 2
    s.append('<text x="%.2f" y="%.2f" font-size="%.1f" font-weight="700" text-anchor="middle">%s</text>' % (
        ox, oy + (0 if alt else boy * 0.35), boy, etiket))
    if alt:
        s.append('<text x="%.2f" y="%.2f" font-size="%.1f" text-anchor="middle">D%s</text>' % (
            ox, oy + boy * 0.85, boy * 0.7, k["durak"]))
    return "".join(s)


def _cerceve(L, yuk, ust, alt, icerik, altbosluk=0):
    """Ön duvar solda, arka kapı sağda ortak çizim alanı."""
    cizgi = "".join('<line x1="%d" y1="%d" x2="%d" y2="%d" stroke="#777"/><text x="%d" y="%d" font-size="13" '
                    'text-anchor="middle" fill="#555">%d</text>' % (x, yuk, x, yuk + 7, x, yuk + 20, x)
                    for x in range(0, int(L) + 1, 100))
    return ('<svg viewBox="-42 -26 %g %g" role="img" font-family="Helvetica Neue,Arial,sans-serif">'
            '<text x="4" y="-9" font-size="15" fill="#333">%s</text>'
            '<text transform="translate(-14 %g) rotate(-90)" font-size="16" font-weight="700" text-anchor="middle">ÖN DUVAR</text>'
            '<text transform="translate(%g %g) rotate(90)" font-size="16" font-weight="700" text-anchor="middle">ARKA KAPI</text>'
            '%s<rect x="0" y="0" width="%g" height="%g" fill="none" stroke="#1a1a1a" stroke-width="4"/>%s%s</svg>') % (
        L + 84, yuk + 48 + altbosluk, ust, yuk / 2, L + 14, yuk / 2, icerik, L, yuk, cizgi,
        '<text x="%g" y="-9" font-size="15" text-anchor="end" fill="#333">%s</text>' % (L, alt))


def ustten(arac, kutular, kat, renk):
    """Kuş bakışı. Ön duvar solda olduğundan aracın SOL duvarı çizimin ALTINDADIR (ayna görüntüsü olmasın)."""
    W = arac["width_cm"]
    ic = ['<rect x="%g" y="%g" width="%g" height="%g" fill="none" stroke="#bbb" stroke-dasharray="3 3"/>' % (
        k["x"], W - k["y"] - k["dy"], k["dx"], k["dy"]) for k in kutular if k["kat"] == kat - 1]
    ic += [_kutu_svg(k, k["x"], W - k["y"] - k["dy"], k["dx"], k["dy"], renk)
           for k in sorted(kutular, key=lambda k: k["z"]) if k["kat"] == kat]
    return _cerceve(arac["length_cm"], W, "üst kenar: SAĞ DUVAR", "alt kenar: SOL DUVAR", "".join(ic))


def yandan(arac, kutular, renk):
    H = arac["height_cm"]
    ic = [_kutu_svg(k, k["x"], H - k["z"] - k["dz"], k["dx"], k["dz"], renk)
          for k in sorted(kutular, key=lambda k: (-k["y"], k["z"]))]
    for x, ad in ((arac["kingpin_x_cm"], "kingpin"), (arac["rear_bogie_x_cm"], "dorse dingil grubu")):
        ic.append('<path d="M%g %g l-9 14 h18 z" fill="#1a1a1a"/><text x="%g" y="%g" font-size="13">%s</text>' % (
            x, H + 23, x + 14, H + 36, ad))
    return _cerceve(arac["length_cm"], H, "sol duvar tarafından bakış; sağdaki kutular arkada kalabilir",
                    "yükseklik %s cm" % cm(H), "".join(ic), 22)


# ------------------------------------------------------------------ föy

def kantar_tablosu(a):
    s = []
    for ad, v, alt, ust, birim, uygun in a["kantar"]:
        h = 1 if birim == "cm" else 0
        sinir = ("%s – %s" % (tr(alt), tr(ust))) if alt is not None else "en çok %s" % tr(ust, h, True)
        pay = min(ust - v, v - alt) if alt is not None else ust - v
        s.append('<tr><td>%s</td><td class="s">%s %s</td><td class="s">%s</td><td class="s">%s</td><td%s>%s</td></tr>' % (
            ad, tr(v, h), birim, sinir, tr(pay, h), "" if uygun else ' class="kotu"', "UYGUN" if uygun else "SINIR AŞIMI"))
    return ("<table><thead><tr><th>Kantar</th><th class='s'>Hesaplanan</th><th class='s'>Yasal/teknik sınır</th>"
            "<th class='s'>Sınıra pay</th><th>Durum</th></tr></thead><tbody>%s</tbody></table>" % "".join(s))


def foy_uret(man, plan, karar, skor, tarih):
    arac = man["arac"]
    duraklar = sorted({k["durak"] for a in plan["araclar"] for k in a["kutular"]})
    renk = {d: RENK[i % len(RENK)] for i, d in enumerate(duraklar)}
    engel = ""
    if karar["plan_engel"]:
        engel = ('<div class="kutu kotu-k"><strong class="kotu">BU PLANLA YÜKLEME YAPMAYIN.</strong>%s</div>'
                 % liste(karar["plan_engel"] + skor["mesajlar"] + plan["sorunlar"]))
    bolum = []
    for i, a in enumerate(plan["araclar"], 1):
        kutular = a["kutular"]
        ozet = []
        for d in sorted({k["durak"] for k in kutular}):
            dk = [k for k in kutular if k["durak"] == d]
            ozet.append('<tr><td><span class="renk" style="background:%s"></span>D%s</td><td class="s">%d</td>'
                        '<td class="s">%s</td></tr>' % (renk[d], d, len(dk), tr(sum(k["kg"] for k in dk), 1, True)))
        sorun = hesap.sira_sorunlari(kutular)
        notlar = {}
        for k, m in sorun:
            notlar.setdefault(id(k), []).append(m)
        satir = []
        for k in kutular:
            n = []
            if k["kirilgan"]:
                n.append("<strong>KIRILGAN, üstüne yük koyma</strong>")
            if k["cevrildi"]:
                n.append("90° çevrilmiş")
            n += ['<span class="kotu">Dikkat: %s</span>' % escape(m) for m in notlar.get(id(k), [])]
            destek = "adım " + ", ".join(str(d["adim"]) for d in sorted(k["destek"], key=lambda d: d["adim"])) \
                if k["destek"] else "taban" if k["z"] <= hesap.TOL_CM else "?"
            satir.append(
                '<tr><td class="s"><strong>%s</strong></td><td class="ok"></td><td>%s</td><td>%s</td><td>D%s</td>'
                '<td class="s">%s</td><td class="s">%s × %s × %s</td><td class="s">%s</td><td class="s">%s</td>'
                '<td class="s">%s</td><td>%s</td><td>%s</td></tr>' % (
                    k["adim"], escape(k["id"]), escape(k["ad"]), k["durak"], tr(k["kg"], 2, True),
                    cm(k["dx"]), cm(k["dy"]), cm(k["dz"]), cm(k["x"]), cm(k["y"]), cm(k["z"]), destek, "; ".join(n)))
        katlar = "".join("<figure><figcaption>Üstten görünüş, %d. kat%s</figcaption>%s</figure>" % (
            kat, " (taban)" if kat == 1 else " (kesik gri çizgi: bir alt kat)", ustten(arac, kutular, kat, renk))
            for kat in range(1, max(k["kat"] for k in kutular) + 1))
        uyari = ""
        if sorun:
            uyari = ('<div class="kutu"><strong>Sıra uyarısı:</strong> %d adım bu sırayla forklift için sorunlu '
                     'görünüyor. Tabloda "Dikkat" ile işaretli; yüklemeden önce planlamaya sorun.</div>'
                     % len({id(k) for k, _ in sorun}))
        bolum.append(
            '<section><header><h1>Forklift Yükleme Föyü: Araç %s</h1><p class="alt">%s. araç / toplam %d · Sevkiyat: %s · '
            '%s (%s × %s × %s cm) · %s</p></header>%s%s'
            '<div class="iki"><div>%s</div><div><table><thead><tr><th>Durak</th><th class="s">Kutu</th><th class="s">kg</th>'
            '</tr></thead><tbody>%s<tr><td><strong>Toplam</strong></td><td class="s"><strong>%d</strong></td>'
            '<td class="s"><strong>%s</strong></td></tr></tbody></table>'
            '<p class="alt">D1 ilk boşaltılır. Hacim doluluğu %s. Arka kapı önünde %s cm boş.</p></div></div>'
            "<figure><figcaption>Yandan görünüş (kutudaki sayı: yükleme adımı; kalın kesik çerçeve: kırılgan)</figcaption>%s</figure>%s"
            '<h2>Yükleme sırası</h2><table class="adim"><thead><tr><th class="s">Adım</th><th>✓</th><th>Kutu no</th><th>Ürün</th>'
            '<th>Durak</th><th class="s">kg</th><th class="s">Boy × En × Yük. (cm)</th><th class="s">Önden</th>'
            '<th class="s">Soldan</th><th class="s">Yerden</th><th>Nereye</th><th>Not</th></tr></thead><tbody>%s</tbody></table>'
            '<p class="alt">Önden / Soldan / Yerden: kutunun ön duvara, sol duvara ve tabana en yakın köşesinin uzaklığı (cm). '
            'Sol ve sağ, arka kapıdan içeri bakana göredir. Boy, araç boyunca ölçülür.</p>'
            '<div class="imza"><div>Forklift operatörü</div><div>Yükleme sorumlusu</div><div>Tarih / saat</div></div></section>' % (
                escape(str(a["no"])), i, plan["n"], escape(str(man["id"])), escape(str(arac["name"])),
                cm(arac["length_cm"]), cm(arac["width_cm"]), cm(arac["height_cm"]), tarih, engel, uyari,
                kantar_tablosu(a), "".join(ozet), len(kutular), tr(a["aks"]["yuk"], 1, True), yuzde(a["doluluk"]),
                cm(a["bos_boy"]), yandan(arac, kutular, renk), katlar, "".join(satir)))
    if not bolum:
        bolum = ["<section><h1>Forklift Yükleme Föyü</h1>%s</section>" % engel]
    css = """@page{size:A4 landscape;margin:9mm}
main{width:297mm}section+section{break-before:page;margin-top:12mm}
.iki{display:grid;grid-template-columns:2fr 1fr;gap:8mm;margin:0 0 2mm}
.iki td{padding-top:.6mm;padding-bottom:.6mm}figure svg{width:93%;margin:0 auto}
.renk{display:inline-block;width:4mm;height:3mm;border:.25mm solid #1a1a1a;margin-right:1.5mm}
.adim{font-size:8.5pt}.ok{min-width:6mm;border:.25mm solid #888}
.imza{display:grid;grid-template-columns:repeat(3,1fr);gap:10mm;margin-top:14mm;break-inside:avoid}
.imza div{border-top:.25mm solid #1a1a1a;padding-top:1mm;font-size:9pt}
@media print{section+section{margin-top:0}}"""
    return sayfa("Forklift Yükleme Föyü - %s" % man["id"], css, "<main>%s</main>" % "".join(bolum))


# ------------------------------------------------------------------ kanıt raporu

def kiyas(baz, opt, hane, dusuk_iyi=True):
    """Değerlendirme, ekranda görünen yuvarlanmış değerlere göre yapılır."""
    b, o = yuvarla(baz, hane), yuvarla(opt, hane)
    if b == o:
        return "değişmedi"
    return "iyileşti" if (o < b) == dusuk_iyi else "geriledi"


def kiyas_sinirli(baz, opt, sinir):
    """Düşük değeri iyi olan ama asıl ölçütü yasal sınır olan büyüklükler için."""
    d = kiyas(baz, opt, 1)
    return "arttı, sınır içinde" if d == "geriledi" and opt <= sinir + hesap.TOL else d


def kazanimlar(plan, baz, arac):
    """Para dışındaki gerçek değişimler; gerilemeler de yazılır."""
    c = []
    bi, oi = len(baz["ihlalli"]), len(plan["ihlalli"])
    if bi != oi:
        c.append("Kantar sınırını aşan araç sayısı %d → %d." % (bi, oi))
    b, o = baz["azami_aks"], plan["azami_aks"]
    if kiyas(b[0], o[0], 1) != "değişmedi":
        c.append("En yüklü dingil, sınırının %s düzeyinden %s düzeyine %s." % (
            yuzde(b[0]), yuzde(o[0]), "indi" if o[0] < b[0] else "çıktı"))
    b, o = baz["azami_yanal"][0], plan["azami_yanal"][0]
    if kiyas(b, o, 1) != "değişmedi":
        c.append("En büyük yanal ağırlık merkezi sapması %s cm → %s cm (%s)." % (
            tr(b, 1), tr(o, 1), kiyas_sinirli(b, o, arac["max_lateral_cg_offset_cm"])))
    if kiyas(baz["doluluk"], plan["doluluk"], 1) != "değişmedi":
        c.append("Araç başına ortalama hacim doluluğu %s → %s." % (yuzde(baz["doluluk"]), yuzde(plan["doluluk"])))
    elif plan["n"] == baz["n"]:
        c.append("Ortalama hacim doluluğu değişmedi (%s): aynı yük aynı sayıda araca bölünüyor." % yuzde(plan["doluluk"]))
    return c


def sonuc_metni(man, plan, baz, karar):
    f, n = karar["fark"], man["navlun"]
    yuk = "Aynı yük" if not baz["eksik"] else "Referans plan %d kutuyu açıkta bıraktığı hâlde yük" % baz["eksik"]
    if karar["tur"] == "engelli":
        return "Tasarruf kanıtlanamadı", "Aşağıdaki nedenlerle bu rapor para veya sefer tasarrufu beyan etmez:", \
            karar["engel"]
    if karar["tur"] == "tasarruf":
        bas = "%d sefer azaldı" % f
        if n is None:
            return bas, "Referans plan %d, optimize plan %d araç kullanıyor. Manifestte araç başı navlun olmadığı " \
                        "için para tutarı hesaplanmadı." % (baz["n"], plan["n"]), []
        return bas + ": %s navlun tasarrufu" % eur(karar["tutar"]), \
            "%s referans planda %d, optimize planda %d araçla taşınıyor. Tutar, manifestteki araç başı %s " \
            "navlunla hesaplandı." % (yuk, baz["n"], plan["n"], eur(n)), []
    if karar["tur"] == "esit":
        return "Araç sayısı aynı (%d): navlun tasarrufu yok" % plan["n"], \
            "Sefer sayısı değişmediği için para tasarrufu 0 €. Optimize planın farkı yalnızca aşağıdaki " \
            "yükleme değerleridir.", []
    ek = "" if n is None else ": %s ek navlun" % eur(-karar["tutar"])
    return "Optimize plan %d araç fazla kullanıyor%s" % (-f, ek), \
        "Referans plan %d, optimize plan %d araç kullanıyor. Tasarruf yoktur." % (baz["n"], plan["n"]), []


SEYREK = 10  # %; bu doluluğun altındaki referans aracı ayrıca bildirilir


def referans_notu(plan, baz, navlun, karar):
    """Kıyas noktasının ne olduğunu ve kazancın ona ne kadar duyarlı olduğunu yazar."""
    ad = baz.get("cozucu")
    if not ad or "greedy" in ad.lower():
        c = ["Referans plan basit, açgözlü bir yerleştirmedir (naive greedy baseline); deneyimli bir planlamacının işi "
             "değildir. Kıyas bu referansa göredir."]
    else:
        c = ['Referans planı "%s" üretti; kıyas bu referansa göredir.' % ad]
    seyrek = [a for a in baz["araclar"] if a["doluluk"] < SEYREK]
    if seyrek and karar["tur"] == "tasarruf":
        c.append("Referansın %d aracı %%%d'dan az dolu (araç %s); yükü daha sıkı dizen bir referans daha az araç "
                 "kullanabilir ve kazanç küçülebilir." % (len(seyrek), SEYREK, ", ".join(str(a["no"]) for a in seyrek)))
        if navlun is not None:
            alt = max(0, karar["fark"] - 1)
            c.append("Referans bir araç eksilirse fark %d sefer, %s olur." % (alt, eur(alt * navlun)))
    return c


def arac_tablosu(p):
    s = []
    for a in p["araclar"]:
        k = {x[0]: x for x in a["kantar"]}

        def h(ad, hane=0):
            return '<td class="s%s">%s</td>' % ("" if k[ad][5] else " kotu", tr(k[ad][1], hane))
        s.append("<tr><td>%s</td><td class='s'>%d</td>%s<td class='s'>%s</td><td class='s'>%s</td>%s%s%s%s<td%s>%s</td></tr>" % (
            escape(str(a["no"])), len(a["kutular"]), h("Net yük"), tr(a["hacim"], 2), yuzde(a["doluluk"]),
            h("Çekici ön dingil"), h("Çekici tahrik dingili"), h("Dorse dingil grubu"),
            h("Yanal ağırlık merkezi sapması", 1),
            *(("", "uygun") if all(x[5] for x in a["kantar"]) else (' class="kotu"', "sınır aşımı"))))
    return ("<table><thead><tr><th>Araç</th><th class='s'>Kutu</th><th class='s'>Yük kg</th><th class='s'>Hacim m³</th>"
            "<th class='s'>Doluluk</th><th class='s'>Ön kg</th><th class='s'>Tahrik kg</th><th class='s'>Dorse kg</th>"
            "<th class='s'>Yanal cm</th><th>Kantar</th></tr></thead><tbody>%s</tbody></table>" % "".join(s))


def kanit_uret(man, plan, baz, karar, skor, tarih, dosyalar):
    arac, n = man["arac"], man["navlun"]
    bas, metin, nedenler = sonuc_metni(man, plan, baz, karar)
    g = ["<h1>%s</h1><p class='alt'>Tasarruf Kanıt Raporu · Sevkiyat: %s · %s · %s</p>" % (
        escape(bas), escape(str(man["id"])), escape(str(arac["name"])), tarih)]
    if "sentetik" in str(man["id"]).lower():
        g.append("<div class='kutu kotu-k'><p>ÖRNEK VERİ: Bu rapor sentetik girdiyle üretildi; gerçek sevkiyat veya "
                 "tasarruf kanıtı olarak kullanılamaz.</p></div>")
    g.append("<div class='kutu%s'><p>%s</p>%s</div>" % (
        " kotu-k" if nedenler else "", escape(metin), liste(nedenler) if nedenler else ""))
    if plan["n"] and baz["n"]:
        g.append("<p class='alt'>%s</p>" % escape(" ".join(referans_notu(plan, baz, n, karar))))
    ikisi = bool(plan["n"] and baz["n"])
    if ikisi:
        g.append("<h2>Yükleme kalitesindeki değişim</h2>" + liste(kazanimlar(plan, baz, arac)))
        satir = []

        def ekle(ad, b, o, fark, deger):
            satir.append("<tr><td>%s</td><td class='s'>%s</td><td class='s'>%s</td><td class='s'>%s</td><td>%s</td></tr>" % (
                ad, b, o, fark, deger))

        def fark(b, o, hane, ek=""):
            d = yuvarla(Decimal(str(o)) - Decimal(str(b)), hane)  # ham değerden; yuvarlanmış ikiliden değil
            return ("+" if d > 0 else "−") + tr(abs(d), hane) + ek if d else "0"
        guvenilir = karar["tur"] != "engelli"
        ekle("Araç (sefer) sayısı", baz["n"], plan["n"], fark(baz["n"], plan["n"], 0) if guvenilir else "",
             kiyas(baz["n"], plan["n"], 0) if guvenilir else "kıyas geçersiz")
        if n is not None:
            ekle("Navlun", eur(baz["n"] * n), eur(plan["n"] * n), eur((plan["n"] - baz["n"]) * n).replace("-", "−") if guvenilir else "",
                 kiyas(baz["n"], plan["n"], 0) if guvenilir else "kıyas geçersiz")
        ekle("Yerleşen kutu / istenen", "%d / %d" % (baz["kutu"], baz["beklenen"]),
             "%d / %d" % (plan["kutu"], plan["beklenen"]), fark(baz["kutu"], plan["kutu"], 0), "")
        ekle("Ortalama hacim doluluğu", yuzde(baz["doluluk"]), yuzde(plan["doluluk"]),
             fark(baz["doluluk"], plan["doluluk"], 1, " puan"),
             kiyas(baz["doluluk"], plan["doluluk"], 1, False) if guvenilir else "kıyas geçersiz")
        ekle("Kantar sınırını aşan araç", len(baz["ihlalli"]), len(plan["ihlalli"]),
             fark(len(baz["ihlalli"]), len(plan["ihlalli"]), 0), kiyas(len(baz["ihlalli"]), len(plan["ihlalli"]), 0))
        b, o = baz["azami_aks"], plan["azami_aks"]
        d = kiyas_sinirli(b[0], o[0], 100)
        ekle("En yüklü dingil / sınırı", "%s<br><span class='alt'>%s, araç %s</span>" % (yuzde(b[0]), b[1], b[2]),
             "%s<br><span class='alt'>%s, araç %s</span>" % (yuzde(o[0]), o[1], o[2]), fark(b[0], o[0], 1, " puan"), d)
        b, o = baz["azami_yanal"][0], plan["azami_yanal"][0]
        d = kiyas_sinirli(b, o, arac["max_lateral_cg_offset_cm"])
        ekle("En büyük yanal sapma", tr(b, 1) + " cm", tr(o, 1) + " cm", fark(b, o, 1, " cm"), d)
        g.append("<h2>Karşılaştırma</h2><table><thead><tr><th>Ölçüt</th><th class='s'>Referans (baseline)</th>"
                 "<th class='s'>Optimize</th><th class='s'>Fark</th><th>Değerlendirme</th></tr></thead><tbody>%s</tbody></table>"
                 % "".join(satir))
        V = hesap.arac_hacmi(arac)
        adim = ["Araç iç hacmi = %s × %s × %s cm = %s m³" % (
            cm(arac["length_cm"]), cm(arac["width_cm"]), cm(arac["height_cm"]), tr(V, 3))]
        for ad, p in (("Referans", baz), ("Optimize", plan)):
            adim.append("%s doluluk = %s m³ yük ÷ (%d araç × %s m³) = %s" % (
                ad, tr(p["hacim"], 3), p["n"], tr(V, 3), yuzde(p["doluluk"])))
        if n is None:
            adim.append("Manifestte geçerli freight_cost_per_truck_eur yok; para hesabı yapılmadı.")
        elif karar["tur"] == "engelli":
            adim.append("Para tasarrufu hesaplanmadı; nedenleri raporun başında.")
        else:
            adim.append("Navlun farkı = (%d − %d) araç × %s = %s" % (baz["n"], plan["n"], eur(n), eur(karar["tutar"])))
        g.append("<h2>Hesap adımları</h2>" + liste(adim))
    for ad, p in (("Optimize plan", plan), ("Referans plan (baseline)", baz)):
        if p["n"]:
            g.append("<h2>%s: araç bazında</h2>%s" % (ad, arac_tablosu(p)))
    if plan["n"]:
        s = "".join(
            "<tr><td>%s</td>%s</tr>" % (escape(str(a["no"])), "".join("<td class='s'>%s</td>" % tr(v) for v in (
                a["aks"]["brut"], a["aks"]["moment"], a["aks"]["bogie"], a["aks"]["kingpin"], a["aks"]["front"],
                a["aks"]["drive"]))) for a in plan["araclar"])
        r = arac["kingpin_to_front_ratio"]
        g.append(
            "<h2>Aks hesabının ara adımları (optimize plan)</h2><table><thead><tr><th>Araç</th><th class='s'>Dorse + yük kg</th>"
            "<th class='s'>Moment kg·cm</th><th class='s'>Dorse dingil kg</th><th class='s'>Kingpin kg</th><th class='s'>Ön kg</th>"
            "<th class='s'>Tahrik kg</th></tr></thead><tbody>%s</tbody></table><p class='alt'>Moment, kingpine (x = %s cm) göre alınır. "
            "Dorse dingil = moment ÷ (%s − %s). Kingpin = toplam − dorse dingil. Ön = %s + %s × kingpin. Tahrik = %s + %s × kingpin.</p>" % (
                s, cm(arac["kingpin_x_cm"]), cm(arac["rear_bogie_x_cm"]), cm(arac["kingpin_x_cm"]),
                tr(arac["tractor_front_empty_kg"]), tr(r, 4, True), tr(arac["tractor_drive_empty_kg"]), tr(1 - r, 4, True)))
    # Dayanak ve sınırlar
    d = []
    if skor["durum"]:
        d.append("Bağımsız denetçi (score.json) optimize planı geçerli buldu: 0 ihlal.")
    elif skor["durum"] is False:
        d.append("Bağımsız denetçi (score.json) optimize planı reddetti: %d ihlal." % skor["adet"])
        d += skor["mesajlar"][:8]
    else:
        d.append("score.json geçerlilik kararı içermiyor.")
    if skor["farklar"]:
        d += ["Denetçiyle uyuşmazlık: " + x for x in skor["farklar"][:8]]
    elif skor["kontrol"]:
        d.append("Aks, yük ve hacim değerleri bu raporda yeniden hesaplandı; denetçinin %d değeriyle uyuşuyor." % skor["kontrol"])
    d.append("Referans plan bu raporda tamlık, ağırlık ve kantar yönünden denetlendi; istif, ezilme ve durak sırası denetimi yapılmadı.")
    if baz["ihlalli"]:
        d.append("Referans planda %d araç kantar sınırını aşıyor; bu hâliyle yola çıkamaz." % len(baz["ihlalli"]))
    if baz["eksik"]:
        d.append("Referans plan %d kutuyu yerleştirememiş; iki plan aynı yükü taşımıyor. Açıkta kalan yük için ek araç "
                 "varsayılmadı, tutara eklenmedi." % baz["eksik"])
    for p in (plan, baz):
        if p["bos_arac"]:
            d.append("%s içinde %d boş araç var; sefer sayılmadı." % (p["ad"], p["bos_arac"]))
        d += ["%s: %s" % (p["ad"], x) for x in p["sorunlar"][:8]]
    if man["arac_eksik"]:
        d.append("Manifestte olmayan araç alanları için standart TIR değerleri kullanıldı: " + ", ".join(man["arac_eksik"]))
    if n is not None:
        d.append("Araç başı navlun (%s) manifestten alındı; yakıt, bekleme ve elleçleme maliyeti dahil değildir." % eur(n))
    g.append("<h2>Dayanak ve sınırlar</h2>" + liste(d, 40))
    g.append("<h2>Girdi dosyaları</h2><table><tbody>%s</tbody></table>" % "".join(
        "<tr><td>%s</td><td>%s</td><td class='alt'>SHA-256 %s…</td></tr>" % (ad, escape(yol), h) for ad, yol, h in dosyalar))
    css = "@page{size:A4 portrait;margin:12mm}main{width:210mm}"
    return sayfa("Tasarruf Kanıt Raporu - %s" % man["id"], css, "<main>%s</main>" % "".join(g))


# ------------------------------------------------------------------ CLI

def json_oku(yol, ad):
    try:
        with open(yol, "rb") as f:
            ham = f.read()
        return json.loads(ham.decode("utf-8-sig")), hashlib.sha256(ham).hexdigest()[:16]
    except OSError as e:
        raise hesap.GirdiHatasi("%s dosyası okunamadı: %s (%s)" % (ad, yol, e.strerror))
    except ValueError as e:
        raise hesap.GirdiHatasi("%s geçerli JSON değil: %s (%s)" % (ad, yol, e))


def main(argv=None):
    p = argparse.ArgumentParser(prog="run_report", description="Forklift Yükleme Föyü ve Tasarruf Kanıt Raporu üretir.",
                                epilog="Çıkış kodu: 0 = raporlar yazıldı, 1 = girdi hatası (rapor yazılmadı).")
    for a, y in (("manifest", "manifest.json"), ("plan", "optimize plan.json"), ("baseline", "referans plan.json"),
                 ("score", "./evaluator/run çıktısı"), ("out-dir", "rapor klasörü")):
        p.add_argument("--" + a, required=True, help=y)
    a = p.parse_args(argv)
    try:
        ham, dosyalar = {}, []
        for ad in ("manifest", "plan", "baseline", "score"):
            ham[ad], h = json_oku(getattr(a, ad), ad)
            dosyalar.append((ad, os.path.basename(getattr(a, ad)), h))
        man = hesap.manifest_oku(ham["manifest"])
        plan = hesap.plan_oku(ham["plan"], man, "Optimize plan")
        baz = hesap.plan_oku(ham["baseline"], man, "Referans plan")
        skor = hesap.skor_oku(ham["score"], plan, man)
        karar = hesap.karar_ver(man, plan, baz, skor)
        tarih = datetime.date.today().strftime("%d.%m.%Y")
        cikti = {FOY: foy_uret(man, plan, karar, skor, tarih),
                 KANIT: kanit_uret(man, plan, baz, karar, skor, tarih, dosyalar)}
        os.makedirs(a.out_dir, exist_ok=True)
        for ad, icerik in cikti.items():
            with open(os.path.join(a.out_dir, ad), "w", encoding="utf-8") as f:
                f.write(icerik)
    except hesap.GirdiHatasi as e:
        print("HATA   %s" % e, file=sys.stderr)
        return 1
    except OSError as e:
        print("HATA   rapor yazılamadı: %s" % e, file=sys.stderr)
        return 1
    print("SONUÇ  %s" % sonuc_metni(man, plan, baz, karar)[0])
    for m in karar["engel"]:
        print("UYARI  %s" % m, file=sys.stderr)
    for ad in cikti:
        print("YAZILDI %s" % os.path.join(a.out_dir, ad))
    return 0
