# Senaryolar hazır

12 senaryonun hepsi `CONTRACT.md` şemasına uyuyor ve çözülebilir. Her biri için 0 ihlalli bir tanık plan var; tanığın araç sayısı kanıtlı alt sınıra eşit, yani "Alt sınır" sütunu aynı zamanda en iyi araç sayısı.

## Özet

| Senaryo | Alt sınır (belirleyen) | Tanık araç | Baseline araç | SKU / adet | Toplam kg | Toplam m³ | Alt sınırda doluluk | Yanal limit cm |
|---|---|---|---|---|---|---|---|---|
| `dev_01_inegol_mobilya_beyaz_esya` | 1 (agirlik+hacim+taban) | 1 | 2 | 9 / 137 | 7.361 | 79,4 | %88 | 12 |
| `dev_02_gebze_agir_metal_hafif_ambalaj` | 1 (agirlik+hacim+taban) | 1 | 2 | 5 / 85 | 22.196 | 77,7 | %86 | 12 |
| `dev_03_istanbul_bursa_izmir_parsiyel` | 1 (agirlik+hacim+taban) | 1 | 3 | 8 / 121 | 19.180 | 76,3 | %85 | 12 |
| `dev_04_seramik_cam_kirilgan` | 1 (agirlik+hacim+taban) | 1 | 2 | 7 / 220 | 22.768 | 59,3 | %66 | 12 |
| `dev_05_kimya_gida_coklu_arac` | 2 (agirlik+hacim+grup) | 2 | 4 | 7 / 392 | 42.357 | 152,6 | %85 | 12 |
| `dev_06_konteyner_40hc_karma_koli` | 1 (agirlik+hacim) | 1 | 2 | 12 / 542 | 9.690 | 62,1 | %82 | 12 |
| `held_01_siteler_mobilya_beyaz_esya` | 2 (hacim) | 2 | 3 | 9 / 255 | 14.440 | 165,9 | %92 | 10 |
| `held_02_gebze_celik_rulo_plastik` | 2 (agirlik) | 2 | 4 | 6 / 96 | 46.316 | 88,6 | %49 | 8 |
| `held_03_istanbul_bursa_izmir_siki_lifo` | 1 (agirlik+hacim+taban) | 1 | 2 | 10 / 123 | 21.854 | 79,6 | %89 | 10 |
| `held_04_seramik_cam_kumulatif_ezilme` | 1 (agirlik+hacim+taban) | 1 | 3 | 8 / 224 | 23.680 | 66,9 | %74 | 8 |
| `held_05_kimya_gida_uc_arac_iki_durak` | 3 (agirlik+hacim+grup) | 3 | 5 | 9 / 600 | 67.465 | 219,4 | %81 | 9 |
| `held_06_konteyner_40hc_yogun_koli` | 1 (agirlik+hacim) | 1 | 2 | 12 / 570 | 11.271 | 68,7 | %90 | 8 |

Alt sınır; ağırlık, hacim, taban alanı (H/2'den yüksek kutular üst üste gelemez) ve uyumsuz grup sınırlarının en büyüğüdür.

## Tanık planların kantar değerleri

Sınırlar: ön 5.200-7.500, tahrik ≤ 11.500, boji ≤ 24.000 kg. Yanal sapma yalnız yük üzerinden hesaplandı (dara katılırsa daha küçük çıkar). "Ezilme", en çok zorlanan kutunun limitine oranıdır.

| Senaryo / araç | Yük kg | Ön | Tahrik | Boji | Yanal cm | Yük CG x cm | Ezilme |
|---|---|---|---|---|---|---|---|
| `dev_01` / 1 | 7.361 | 6.084 | 7.552 | 8.725 | 1,3 | 683 | %99 |
| `dev_02` / 1 | 22.196 | 6.636 | 9.508 | 21.052 | 0,0 | 816 | %93 |
| `dev_03` / 1 | 19.180 | 7.155 | 11.351 | 15.674 | 3,1 | 676 | %97 |
| `dev_04` / 1 | 22.768 | 6.843 | 10.242 | 20.684 | 0,0 | 786 | %99 |
| `dev_05` / 1 | 20.100 | 6.600 | 9.381 | 19.119 | 0,0 | 801 | %98 |
| `dev_05` / 2 | 22.257 | 6.953 | 10.632 | 19.673 | 0,0 | 761 | %98 |
| `dev_06` / 1 | 9.690 | 6.385 | 8.620 | 11.685 | 0,1 | 593 | %99 |
| `held_01` / 1 | 7.320 | 6.275 | 8.228 | 7.817 | 0,0 | 578 | %100 |
| `held_01` / 2 | 7.120 | 6.074 | 7.517 | 8.529 | 0,0 | 676 | %100 |
| `held_02` / 1 | 23.692 | 6.804 | 10.105 | 21.783 | 0,0 | 802 | %93 |
| `held_02` / 2 | 22.624 | 7.036 | 10.928 | 19.660 | 0,0 | 751 | %88 |
| `held_03` / 1 | 21.854 | 7.128 | 11.253 | 18.473 | 4,1 | 724 | %98 |
| `held_04` / 1 | 23.680 | 6.737 | 9.869 | 22.074 | 0,0 | 813 | %100 |
| `held_05` / 1 | 21.556 | 7.013 | 10.846 | 18.698 | 0,0 | 741 | %99 |
| `held_05` / 2 | 23.184 | 6.500 | 9.026 | 22.658 | 0,0 | 849 | %96 |
| `held_05` / 3 | 22.725 | 7.026 | 10.891 | 19.809 | 0,0 | 754 | %98 |
| `held_06` / 1 | 11.271 | 6.446 | 8.834 | 12.991 | 0,1 | 621 | %98 |

## Tuzaklar gerçekten çalışıyor mu?

Baseline'ın kantar düzeltmesi ve durak sıralaması kapatılarak ölçüldü. "yok", saf dizilişin o senaryoda kantara takılmadığını gösterir. Yanal sütunu, tanık planın aynalama yapılmadan sol duvara yaslanmış halidir.

| Senaryo | Düzeltmesiz kantar ihlali | Durak sırası yok sayılırsa LIFO ihlali | Sola yaslı dizilişte yanal cm / limit |
|---|---|---|---|
| `dev_01_inegol_mobilya_beyaz_esya` | yok | - | 14,7 / 12 **ihlal** |
| `dev_02_gebze_agir_metal_hafif_ambalaj` | arac 2: front 8789; arac 2: drive 17143 | - | 13,9 / 12 **ihlal** |
| `dev_03_istanbul_bursa_izmir_parsiyel` | arac 1: drive 11773 | 250 | 5,6 / 12 |
| `dev_04_seramik_cam_kirilgan` | arac 1: drive 11541 | - | 3,7 / 12 |
| `dev_05_kimya_gida_coklu_arac` | arac 1: front 8503; arac 1: drive 16128; arac 2: front 8990; arac 2: drive 17856 | - | 2,5 / 12 |
| `dev_06_konteyner_40hc_karma_koli` | yok | - | 6,0 / 12 |
| `held_01_siteler_mobilya_beyaz_esya` | yok | - | 2,0 / 10 |
| `held_02_gebze_celik_rulo_plastik` | arac 1: bogie 24387 | - | 28,1 / 8 **ihlal** |
| `held_03_istanbul_bursa_izmir_siki_lifo` | yok | 45 | 7,3 / 10 |
| `held_04_seramik_cam_kumulatif_ezilme` | arac 1: drive 12282 | - | 5,6 / 8 |
| `held_05_kimya_gida_uc_arac_iki_durak` | arac 1: front 9308; arac 1: drive 18982; arac 3: front 9318; arac 3: drive 19017 | 48 | 5,2 / 9 |
| `held_06_konteyner_40hc_yogun_koli` | yok | - | 3,6 / 8 |

## Baseline

`./scenarios/run_baseline --input <manifest.json> --output <plan.json>`: her sıraya tek SKU koyar, sıraları ortalar, ilk uyan araca yükler. 12 senaryoda da geçerli plan üretir ama yer israf eder. Kasıtlı olarak zayıftır: buna göre hesaplanan tasarruf, deneyimli bir yükleme ekibine göre tasarruf demek değildir.

## Kirli CSV'ler: beklenen değerler

| Dosya | Ürün satırı | Toplam adet | Toplam kg | Toplam m³ | Baseline araç |
|---|---|---|---|---|---|
| `01_inegol_mobilya_ceki_listesi.csv` | 7 | 76 | 3.193,10 | 46,018 | 1 |
| `02_gebze_metal_ambalaj_ceki_listesi.csv` | 6 | 37 | 16.686,00 | 34,166 | 1 |
| `03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv` | 7 | 98 | 9.624,70 | 28,601 | 2 |

- `1.200 kg` = 1200 kg (nokta binlik), `120,5` = 120.5 cm; `1.050,5 kg` = 1050.5 kg.
- 02'de sütun sırası EN, sonra BOY.
- 03'te UTF-8 BOM, başlıktan önce iki satır ve sonda `TOPLAM` satırı var; `KİMYA` ve `Gıda` yazımları `kimya` ve `gida` olmalı.

## Kullanım notları

- `witness/` ve `tools/catalog.py` çözümleri içerir; `held_out/` ile birlikte çözücü geliştirirken okunmamalı.
- Yeniden üretim: `python3 -B scenarios/tools/generate.py && python3 -B scenarios/tools/verify.py` (`jsonschema` gerekir).
- 40'HC konteynerde araç geometrisi ve dara varsayılandan farklıdır; değerler manifestten okunmalı. Şasi değerleri (dara 9.200 kg, kingpin 90, boji 940 cm) benim varsayımımdır.
