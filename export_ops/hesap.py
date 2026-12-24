"""Rapor hesapları: aks/kantar momenti, hacim, tamlık ve tasarruf kararı.

Tüm sayılar manifest ve plan dosyasından yeniden hesaplanır; score.json yalnızca
geçerlilik kararı ve çapraz kontrol için kullanılır.
"""
import math
from collections import Counter

from csv_manifest import VARSAYILAN_ARAC

TOL_CM = 0.01
TOL = 1e-6


class GirdiHatasi(ValueError):
    pass


def sayi(d, alan, yer):
    v = d.get(alan) if isinstance(d, dict) else None
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise GirdiHatasi("%s: '%s' alanı sayı değil veya eksik" % (yer, alan))
    return v


def manifest_oku(m):
    if not isinstance(m, dict) or not isinstance(m.get("items"), list) or not m["items"]:
        raise GirdiHatasi("manifest: 'items' listesi yok veya boş")
    verilen = m.get("vehicle") or {}
    arac = {**VARSAYILAN_ARAC, **verilen}
    arac["limits_kg"] = {**VARSAYILAN_ARAC["limits_kg"], **(verilen.get("limits_kg") or {})}
    for a in VARSAYILAN_ARAC:
        if a not in ("name", "limits_kg"):
            sayi(arac, a, "manifest.vehicle")
    for i, it in enumerate(m["items"], 1):
        yer = "manifest.items[%d]" % i
        if not it.get("sku"):
            raise GirdiHatasi(yer + ": 'sku' eksik")
        for a in ("length_cm", "width_cm", "height_cm", "weight_kg", "quantity", "stop"):
            sayi(it, a, yer)
    eksik = [a for a in VARSAYILAN_ARAC if a not in verilen]
    navlun = m.get("freight_cost_per_truck_eur")
    if isinstance(navlun, bool) or not isinstance(navlun, (int, float)) or not math.isfinite(navlun) or navlun <= 0:
        navlun = None
    return {"id": m.get("scenario_id"), "arac": arac, "navlun": navlun, "kalemler": m["items"],
            "arac_eksik": eksik}


def aks_yukleri(arac, kutular):
    """CONTRACT bölüm 5/4: kingpin ile dorse dingil grubu arasında statik moment dengesi."""
    xk, xb = arac["kingpin_x_cm"], arac["rear_bogie_x_cm"]
    yari = arac["width_cm"] / 2
    yuk = math.fsum(k["kg"] for k in kutular)
    brut = arac["tare_kg"] + yuk
    moment = arac["tare_kg"] * (arac["tare_cg_x_cm"] - xk) + math.fsum(
        k["kg"] * (k["x"] + k["dx"] / 2 - xk) for k in kutular)
    bogie = moment / (xb - xk)
    kingpin = brut - bogie
    oran = arac["kingpin_to_front_ratio"]
    y_moment = math.fsum(k["kg"] * (k["y"] + k["dy"] / 2 - yari) for k in kutular)
    return {
        "yuk": yuk, "brut": brut, "moment": moment, "bogie": bogie, "kingpin": kingpin,
        "front": arac["tractor_front_empty_kg"] + oran * kingpin,
        "drive": arac["tractor_drive_empty_kg"] + (1 - oran) * kingpin,
        # Sınır, dara dahil ağırlık merkezine uygulanır (dara W/2'de kabul edilir).
        "yanal": abs(y_moment / brut) if brut else 0.0,
        "yanal_yuk": abs(y_moment / yuk) if yuk else 0.0,
        "yanal_yon": "sağa" if y_moment > 0 else "sola",
    }


def kantar(arac, a):
    """[(ad, değer, alt sınır, üst sınır, birim, uygun mu)]"""
    s = arac["limits_kg"]
    satir = [
        ("Çekici ön dingil", a["front"], s["front_min"], s["front_max"], "kg"),
        ("Çekici tahrik dingili", a["drive"], None, s["drive_max"], "kg"),
        ("Dorse dingil grubu", a["bogie"], None, s["bogie_max"], "kg"),
        ("Net yük", a["yuk"], None, arac["payload_max_kg"], "kg"),
        ("Yanal ağırlık merkezi sapması", a["yanal"], None, arac["max_lateral_cg_offset_cm"], "cm"),
    ]
    return [(ad, v, alt, ust, b, (alt is None or v >= alt - TOL) and v <= ust + TOL)
            for ad, v, alt, ust, b in satir]


def _kesisim(a, b):
    return (min(a["x"] + a["dx"], b["x"] + b["dx"]) - max(a["x"], b["x"]),
            min(a["y"] + a["dy"], b["y"] + b["dy"]) - max(a["y"], b["y"]))


def katlari_bul(kutular):
    """Her kutuya destek listesi ve kat numarası (taban = 1) yazar."""
    for k in sorted(kutular, key=lambda k: k["z"]):
        k["destek"] = []
        if k["z"] > TOL_CM:
            for d in kutular:
                if d is not k and "kat" in d and abs(d["z"] + d["dz"] - k["z"]) <= TOL_CM \
                        and min(_kesisim(d, k)) > TOL_CM:
                    k["destek"].append(d)
        k["kat"] = 1 + max([d["kat"] for d in k["destek"]], default=0)


def sira_sorunlari(kutular):
    """Föydeki sırayla fiilen yüklenemeyecek adımlar: [(kutu, açıklama)]"""
    sorun = []
    for i, k in enumerate(kutular):
        gec = [d["adim"] for d in k["destek"] if d["adim"] >= k["adim"]]
        if gec:
            sorun.append((k, "altındaki kutu daha sonra yükleniyor (adım %s)" % ", ".join(map(str, sorted(gec)))))
        if k["z"] > TOL_CM and not k["destek"]:
            sorun.append((k, "altında destek kutusu yok"))
        engel = [o["adim"] for o in kutular[:i]
                 if o["x"] >= k["x"] + k["dx"] - TOL_CM and _kesisim(o, k)[1] > TOL_CM
                 and min(o["z"] + o["dz"], k["z"] + k["dz"]) - max(o["z"], k["z"]) > TOL_CM]
        if engel:
            sorun.append((k, "kapıdan yolu önceki adımla kapanmış (adım %s)" % ", ".join(map(str, engel[:4]))))
    return sorun


def plan_oku(plan, man, ad):
    """Planı araç araç hesaplar. Boş araçlar sefer sayılmaz."""
    if not isinstance(plan, dict) or not isinstance(plan.get("trucks"), list):
        raise GirdiHatasi("%s: 'trucks' listesi yok" % ad)
    if plan.get("scenario_id") is not None and man["id"] is not None and plan["scenario_id"] != man["id"]:
        raise GirdiHatasi("%s başka bir senaryoya ait: '%s' (manifest: '%s')" % (ad, plan["scenario_id"], man["id"]))
    arac = man["arac"]
    kalem = {}
    for it in man["kalemler"]:
        kalem.setdefault(it["sku"], []).append(it)
    araclar, sorunlar, bos, kimlikler, sayim = [], [], 0, Counter(), Counter()
    for ti, t in enumerate(plan["trucks"], 1):
        yer = t.get("placements") or []
        if not yer:
            bos += 1
            continue
        no = t.get("truck_index", ti)
        kutular = []
        for pi, p in enumerate(yer, 1):
            konum = "%s, araç %s, kutu %d" % (ad, no, pi)
            k = {a: sayi(p, a, konum) for a in ("x", "y", "z", "dx", "dy", "dz")}
            k["adim"] = sayi(p, "load_step", konum)
            k["id"], k["sku"] = str(p.get("instance_id") or p.get("sku")), p.get("sku")
            aday = kalem.get(k["sku"])
            if not aday:
                sorunlar.append("%s manifestte olmayan bir ürün (%s)" % (k["id"], k["sku"]))
                it = {}
            else:
                it = next((i for i in aday if i["stop"] == p.get("stop")), aday[0])
                sayim[(k["sku"], it["stop"])] += 1
                if p.get("stop") != it["stop"]:
                    sorunlar.append("%s durağı manifestten farklı (%s yerine %s)" % (k["id"], it["stop"], p.get("stop")))
                duz = abs(k["dx"] - it["length_cm"]) <= TOL_CM and abs(k["dy"] - it["width_cm"]) <= TOL_CM
                ters = abs(k["dx"] - it["width_cm"]) <= TOL_CM and abs(k["dy"] - it["length_cm"]) <= TOL_CM
                k["cevrildi"] = ters and not duz
                if abs(k["dz"] - it["height_cm"]) > TOL_CM or not (duz or ters):
                    sorunlar.append("%s ölçüsü manifestten farklı" % k["id"])
                elif k["cevrildi"] and it.get("rotatable_xy") is False:
                    sorunlar.append("%s çevrilemez olduğu hâlde çevrilmiş" % k["id"])
                if abs(sayi(p, "weight_kg", konum) - it["weight_kg"]) > 0.01:
                    sorunlar.append("%s ağırlığı manifestten farklı; manifest değeri (%s kg) kullanıldı" % (
                        k["id"], it["weight_kg"]))
            k["kg"] = it["weight_kg"] if it else sayi(p, "weight_kg", konum)
            k["durak"] = it.get("stop", p.get("stop"))
            k["ad"] = it.get("name") or str(k["sku"])
            k["kirilgan"] = bool(it.get("fragile"))
            k["cevrildi"] = k.get("cevrildi", False)
            kimlikler[k["id"]] += 1
            kutular.append(k)
        kutular.sort(key=lambda k: k["adim"])
        adimlar = [k["adim"] for k in kutular]
        if len(set(adimlar)) != len(adimlar):
            sorunlar.append("araç %s: aynı load_step birden çok kutuda" % no)
        katlari_bul(kutular)
        a = aks_yukleri(arac, kutular)
        hacim = math.fsum(k["dx"] * k["dy"] * k["dz"] for k in kutular) / 1e6
        araclar.append({"no": no, "kutular": kutular, "aks": a, "kantar": kantar(arac, a), "hacim": hacim,
                        "doluluk": 100 * hacim / arac_hacmi(arac),
                        "bos_boy": arac["length_cm"] - max(k["x"] + k["dx"] for k in kutular)})
    for kimlik, n in kimlikler.items():
        if n > 1:
            sorunlar.append("%s kutusu %d kez yerleştirilmiş" % (kimlik, n))
    beklenen = Counter()
    for it in man["kalemler"]:
        beklenen[(it["sku"], it["stop"])] += int(it["quantity"])
    eksik = sum(max(0, n - sayim[s]) for s, n in beklenen.items())
    fazla = sum(max(0, n - beklenen[s]) for s, n in sayim.items())
    if fazla:
        sorunlar.append("%d kutu manifest adedinden fazla" % fazla)
    n = len(araclar)
    hacim = math.fsum(a["hacim"] for a in araclar)
    return {
        "ad": ad, "cozucu": plan.get("solver_name"), "araclar": araclar, "n": n, "bos_arac": bos,
        "eksik": eksik, "beklenen": sum(beklenen.values()), "kutu": sum(len(a["kutular"]) for a in araclar),
        "sorunlar": sorunlar, "hacim": hacim, "kg": math.fsum(a["aks"]["yuk"] for a in araclar),
        "doluluk": 100 * hacim / (n * arac_hacmi(arac)) if n else 0.0,
        "ihlalli": [a for a in araclar if not all(s[5] for s in a["kantar"])],
        # En yüklü dingilin yasal sınıra oranı; 100'ün üstü ihlaldir.
        "azami_aks": max((100 * s[1] / s[3], s[0], a["no"]) for a in araclar for s in a["kantar"][:3]) if n else None,
        "azami_yanal": max((a["aks"]["yanal"], a["no"]) for a in araclar) if n else None,
    }


def arac_hacmi(arac):
    return arac["length_cm"] * arac["width_cm"] * arac["height_cm"] / 1e6


# ------------------------------------------------------------- score.json

def skor_oku(skor, plan, man):
    """Denetçi kararını okur ve kendi aks hesabımızla karşılaştırır.

    durum: True (geçerli) / False (ihlal var) / None (karar okunamadı)
    """
    if not isinstance(skor, dict):
        raise GirdiHatasi("score.json bir JSON nesnesi değil")
    if skor.get("scenario_id") is not None and man["id"] is not None and skor["scenario_id"] != man["id"]:
        raise GirdiHatasi("score.json başka bir senaryoya ait: '%s'" % skor["scenario_id"])
    ihlal = skor.get("violations")
    ihlal = ihlal if isinstance(ihlal, list) else []
    adet = skor.get("violation_count")
    adet = max(adet if isinstance(adet, int) else 0, len(ihlal))
    durum = skor.get("valid") if isinstance(skor.get("valid"), bool) else None
    if adet or skor.get("error"):
        durum = False
    farklar = []
    if isinstance(skor.get("truck_count"), int) and skor["truck_count"] != plan["n"] + plan["bos_arac"]:
        farklar.append("araç sayısı: denetçi %d, plan %d" % (skor["truck_count"], plan["n"]))
    satirlar = skor.get("trucks") if isinstance(skor.get("trucks"), list) else []
    satirlar = {s.get("truck_index"): s for s in satirlar if isinstance(s, dict)}
    karsilastirilan = 0
    for a in plan["araclar"]:
        s = satirlar.get(a["no"], {})
        for alan, ad, bizim, tol in (
                ("front_kg", "ön dingil", a["aks"]["front"], 1), ("drive_kg", "tahrik", a["aks"]["drive"], 1),
                ("bogie_kg", "dorse grubu", a["aks"]["bogie"], 1), ("payload_kg", "net yük", a["aks"]["yuk"], 1),
                ("lateral_cg_offset_cm", "yanal sapma", a["aks"]["yanal"], 0.05),
                ("volume_utilization_pct", "hacim doluluğu", a["doluluk"], 0.05)):
            v = s.get(alan)
            if isinstance(v, (int, float)) and not isinstance(v, bool):
                karsilastirilan += 1
                if abs(v - bizim) > tol:
                    farklar.append("araç %s %s: denetçi %.2f, bu rapor %.2f" % (a["no"], ad, v, bizim))
    mesajlar = [str(i.get("message") or i.get("mesaj") or i) if isinstance(i, dict) else str(i) for i in ihlal]
    if skor.get("error"):
        mesajlar.insert(0, str(skor["error"]))
    return {"durum": durum, "adet": adet, "mesajlar": mesajlar, "farklar": farklar, "kontrol": karsilastirilan}


# ------------------------------------------------------------- tasarruf kararı

def karar_ver(man, plan, baz, skor):
    """Para iddiası yalnızca denetlenmiş, eksiksiz ve daha az araçlı planda yapılır."""
    engel = []
    if skor["durum"] is False:
        engel.append("bağımsız denetçi optimize planı reddetti (%d ihlal)" % skor["adet"])
    elif skor["durum"] is None:
        engel.append("score.json içinde geçerlilik kararı yok; plan denetlenmemiş sayılır")
    if skor["farklar"]:
        engel.append("denetçinin değerleri bu planla uyuşmuyor; skor başka bir plana ait olabilir")
    if plan["eksik"]:
        engel.append("optimize plan %d kutuyu yerleştirmemiş" % plan["eksik"])
    if plan["sorunlar"]:
        engel.append("optimize plan manifestle tutarsız (%d bulgu)" % len(plan["sorunlar"]))
    if plan["ihlalli"]:
        engel.append("optimize planda %d araç kantar sınırını aşıyor" % len(plan["ihlalli"]))
    if not plan["n"]:
        engel.append("optimize planda yüklü araç yok")
    plan_engel = list(engel)  # föyün kullanılabilirliğini yalnız bunlar belirler
    if not baz["n"]:
        engel.append("baseline planda yüklü araç yok")
    if baz["sorunlar"]:
        engel.append("baseline manifestle tutarsız (%d bulgu)" % len(baz["sorunlar"]))
    fark = baz["n"] - plan["n"]
    tur = "engelli" if engel else "tasarruf" if fark > 0 else "esit" if fark == 0 else "artis"
    tutar = None
    if not engel and man["navlun"] is not None:
        tutar = fark * man["navlun"]
    return {"tur": tur, "fark": fark, "engel": engel, "plan_engel": plan_engel, "tutar": tutar}
