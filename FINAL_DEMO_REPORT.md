# MM final demo raporu

Tarih: 24.12.2026. Kapalı sınav 2026-12-24 04:07:12 itibarıyla bir kez çalıştırıldı.

## Sonuç

- **Kapalı sınav:** Çözücü 6 senaryonun 6'sında 0 ihlalli plan verdi. Toplam 11 araç kullandı; baseline 19, kanıtlı en az 10 araç.
- **Zayıf nokta:** `held_06` 2 araçta kaldı. Bu yük 1 araca sığabiliyor; çözücü burada baseline'ı geçemedi ve tasarruf 0 €. Sonuçtan sonra ayar yapılmadı, sınav tekrarlanmadı.
- **Navlun farkı:** Basit açgözlü baseline'a göre 30.550 €. Baseline bilerek zayıftır; deneyimli bir yükleme ekibine göre tasarruf bundan düşük olur (Bölüm 2.4).
- **Doğrulama:** `./run_all_checks` ilk çalıştırmada 18/18 yeşil (16 sn).
- **Bulgular:** QA'daki 10 bulgu ve denetim raporundaki 3 düzeltme maddesi kapandı. Sökülen 29 korumanın 29'unu regresyon testleri yakaladı.

## 1. Kapalı sınav karnesi

Her senaryo için sırayla `./scenarios/run_baseline`, `./solver/run --time-limit-ms 3000` ve iki plan için `./evaluator/run` çalıştırıldı.

| Senaryo | Kutu | Yük kg | Baseline araç | Çözücü araç | Kanıtlı en az | İhlal (baseline / çözücü) | Puan baseline | Puan çözücü | Çözücü ms | Navlun €/araç | Navlun farkı € |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `held_01_siteler_mobilya_beyaz_esya` | 255 / 255 | 14.440 | 3 | 2 | 2 | 0 / 0 | 66,67 | 100,00 | 230 | 4.200 | 4.200 |
| `held_02_gebze_celik_rulo_plastik` | 96 / 96 | 46.316 | 4 | 2 | 2 | 0 / 0 | 50,00 | 100,00 | 321 | 4.200 | 8.400 |
| `held_03_istanbul_bursa_izmir_siki_lifo` | 123 / 123 | 21.854 | 2 | 1 | 1 | 0 / 0 | 50,00 | 100,00 | 438 | 1.150 | 1.150 |
| `held_04_seramik_cam_kumulatif_ezilme` | 224 / 224 | 23.680 | 3 | 1 | 1 | 0 / 0 | 33,33 | 100,00 | 309 | 4.200 | 8.400 |
| `held_05_kimya_gida_uc_arac_iki_durak` | 600 / 600 | 67.465 | 5 | 3 | 3 | 0 / 0 | 60,00 | 100,00 | 354 | 4.200 | 8.400 |
| `held_06_konteyner_40hc_yogun_koli` | 570 / 570 | 11.271 | 2 | 2 | 1 | 0 / 0 | 50,00 | 50,00 | 886 | 2.900 | 0 |
| **Toplam** | 1.868 | 185.026 | **19** | **11** | **10** | 0 / 0 |  |  |  |  | **30.550** |

- "Kutu" sütunu yerleşen / istenen adettir. Bütün planlarda `unplaced` boş.
- "Kanıtlı en az", `scenarios/READY.md` içindeki alt sınırdır; her biri için o araç sayısında geçerli bir tanık plan var.
- Puan, evaluator'ın kendi formülüdür: `100 × N_min / (N + p)`, `p = 0,5 × ort(yanal sapma / sınır)`. Sözleşmede tanımlı değildir.
- Süre, süreç başlangıcından bitişine duvar saatidir. Sınır 3000 ms.

**Sınavın tarafsızlığı.** Sınavdan önce kapalı senaryo dosyalarının içeriği okunmadı, yalnız SHA-256 özetleri alındı. `scenarios/READY.md` içindeki özet tablo ise bulguları incelerken görüldü: kapalı senaryoların adlarını, toplam yüklerini ve en az araç sayılarını içeriyor. Bu bilgiyle ayar yapılmadı. Çözücü ikilisi, kaynakları ve `engine.py` sınav öncesi ve sonrası aynı özeti verdi; `scenarios/held_out/` ve `CONTRACT.md` de değişmedi.

## 2. Ara hesaplar

### 2.1 Araç bazında aks ve denge (çözücü planları)

Değerler plan koordinatlarından kesirli aritmetikle, evaluator kodu kullanılmadan yeniden hesaplandı.

- Moment = dara × (dara merkezi − kingpin) + Σ kg × (x + dx/2 − kingpin)
- Dorse = moment ÷ (dorse dingili − kingpin); kingpin yükü = dara + yük − dorse
- Ön = boş ön + oran × kingpin yükü; tahrik = boş tahrik + (1 − oran) × kingpin yükü

| Senaryo / araç | Kutu | Yük kg | Moment kg·cm | Kingpin kg | Ön kg | Tahrik kg | Dorse kg | Yanal cm / sınır | Hacim m³ | Doluluk |
|---|---|---|---|---|---|---|---|---|---|---|
| `held_01` / 1 | 156 | 8.728,0 | 10.208.024 | 4.194,6 | 5.722,8 | 6.271,8 | 11.733,4 | 0,000 / 10 | 85,588 | %95,1 |
| `held_01` / 2 | 99 | 5.712,0 | 7.584.180 | 4.194,6 | 5.722,8 | 6.271,8 | 8.717,4 | 0,000 / 10 | 80,340 | %89,3 |
| `held_02` / 1 | 66 | 23.996,0 | 18.885.323 | 9.488,7 | 6.887,5 | 10.401,2 | 21.707,3 | 0,000 / 8 | 62,443 | %69,4 |
| `held_02` / 2 | 30 | 22.320,0 | 17.981.880 | 8.851,2 | 6.747,3 | 9.903,9 | 20.668,8 | 0,000 / 8 | 26,204 | %29,1 |
| `held_03` / 1 | 123 | 21.854,0 | 15.929.831 | 10.743,8 | 7.163,6 | 11.380,2 | 18.310,2 | 0,000 / 10 | 79,646 | %88,5 |
| `held_04` / 1 | 224 | 23.680,0 | 18.715.080 | 9.368,4 | 6.861,1 | 10.307,4 | 21.511,6 | 0,000 / 8 | 66,905 | %74,4 |
| `held_05` / 1 | 56 | 22.140,0 | 17.885.440 | 8.782,0 | 6.732,0 | 9.850,0 | 20.558,0 | 0,000 / 9 | 72,520 | %80,6 |
| `held_05` / 2 | 284 | 23.900,0 | 18.833.336 | 9.452,5 | 6.879,5 | 10.372,9 | 21.647,5 | 0,000 / 9 | 70,678 | %78,6 |
| `held_05` / 3 | 260 | 21.425,0 | 17.499.427 | 8.510,7 | 6.672,4 | 9.638,4 | 20.114,3 | 0,000 / 9 | 76,244 | %84,7 |
| `held_06` / 1 | 289 | 5.732,0 | 9.126.587 | 4.194,8 | 5.722,9 | 6.272,0 | 10.737,2 | 0,000 / 8 | 34,010 | %44,7 |
| `held_06` / 2 | 281 | 5.539,0 | 8.962.702 | 4.194,6 | 5.722,8 | 6.271,8 | 10.544,4 | 0,000 / 8 | 34,707 | %45,6 |

Yeniden hesap ile evaluator arasındaki en büyük fark 4.9e-07 (kg veya cm); bu, skor dosyasının 6 haneye yuvarlanmasından gelir. Kontrol, 11 çözücü ve 19 baseline aracının hepsini kapsar.

Sınıra en yakın değerler:

- Tahrik dingili: `held_03` araç 1, sınırın %98,96 düzeyinde.
- Toplam yük: `held_02` araç 1, 23.996 / 24.000 kg (%99,98). Gerçek palet ağırlıkları beyandan az da olsa ağır çıkarsa bu araç sınırı aşar; yükleme öncesi tartım gerekir.

### 2.2 Baseline planları

| Senaryo / araç | Kutu | Yük kg | Ön kg | Tahrik kg | Dorse kg | Yanal cm | Doluluk |
|---|---|---|---|---|---|---|---|
| `held_01` / 1 | 41 | 3.892,0 | 5.728,0 | 6.290,1 | 6.873,9 | 0,000 | %88,2 |
| `held_01` / 2 | 46 | 2.016,0 | 5.739,0 | 6.329,1 | 4.947,9 | 0,000 | %44,1 |
| `held_01` / 3 | 168 | 8.532,0 | 6.693,2 | 9.712,3 | 7.126,5 | 0,000 | %52,2 |
| `held_02` / 1 | 20 | 17.480,0 | 5.982,1 | 7.191,0 | 19.306,9 | 0,000 | %38,9 |
| `held_02` / 2 | 68 | 20.596,0 | 5.888,2 | 6.858,2 | 22.849,6 | 0,000 | %54,5 |
| `held_02` / 3 | 4 | 4.320,0 | 6.369,8 | 8.565,8 | 4.384,4 | 0,000 | %1,7 |
| `held_02` / 4 | 4 | 3.920,0 | 6.421,1 | 8.747,4 | 3.751,5 | 0,000 | %3,5 |
| `held_03` / 1 | 59 | 19.314,0 | 6.899,6 | 10.443,9 | 16.970,5 | 0,000 | %71,5 |
| `held_03` / 2 | 64 | 2.540,0 | 5.998,1 | 7.247,8 | 4.294,2 | 0,000 | %17,0 |
| `held_04` / 1 | 112 | 20.800,0 | 7.162,0 | 11.374,4 | 17.263,5 | 0,000 | %61,8 |
| `held_04` / 2 | 108 | 2.768,0 | 6.025,0 | 7.343,2 | 4.399,7 | 0,000 | %11,7 |
| `held_04` / 3 | 4 | 112,0 | 5.465,3 | 5.358,8 | 4.287,9 | 0,000 | %0,9 |
| `held_05` / 1 | 40 | 19.360,0 | 7.186,3 | 11.460,6 | 15.713,1 | 0,000 | %59,0 |
| `held_05` / 2 | 110 | 22.704,0 | 6.955,5 | 10.642,1 | 20.106,4 | 0,000 | %86,8 |
| `held_05` / 3 | 216 | 22.176,0 | 7.186,8 | 11.462,3 | 18.526,8 | 0,000 | %46,3 |
| `held_05` / 4 | 210 | 1.785,0 | 5.837,6 | 6.678,6 | 4.268,8 | 0,000 | %18,0 |
| `held_05` / 5 | 24 | 1.440,0 | 5.724,9 | 6.279,2 | 4.435,9 | 0,000 | %33,8 |
| `held_06` / 1 | 212 | 6.084,0 | 6.145,1 | 7.769,2 | 9.169,7 | 0,000 | %57,9 |
| `held_06` / 2 | 358 | 5.187,0 | 5.917,2 | 6.961,1 | 9.308,7 | 0,000 | %32,5 |

### 2.3 Navlun farkı

| Senaryo | Hesap | Sonuç € |
|---|---|---|
| `held_01` | (3 − 2) × 4.200 | 4.200 |
| `held_02` | (4 − 2) × 4.200 | 8.400 |
| `held_03` | (2 − 1) × 1.150 | 1.150 |
| `held_04` | (3 − 1) × 4.200 | 8.400 |
| `held_05` | (5 − 3) × 4.200 | 8.400 |
| `held_06` | (2 − 2) × 2.900 | 0 |
| **Toplam** |  | **30.550** |

Yakıt, bekleme ve elleçleme dahil değildir. Navlunlar manifestten alınmıştır.

### 2.4 Tasarruf ne kadar referansa bağlı?

Baseline her sıraya tek ürün koyan basit bir plandır. Denetim raporu, dev setinde bu planın iki senaryoda yalnızca kutu taşıyarak bir araç azaldığını göstermişti. Aynı durum burada her senaryoda olsaydı, yani baseline birer araç eksilseydi, fark 30.550 € yerine 12.600 € olurdu. Bu bir duyarlılık hesabıdır; kapalı sette baseline'ın gerçekten toparlanabildiği sınanmadı.

## 3. Dev senaryoları

`./run_all_checks` çalışmasından. "Önceki puan", yamalardan önceki `artifacts/scores/` değeridir.

| Senaryo | Baseline araç | Çözücü araç | Puan baseline | Önceki puan | Yeni puan | İhlal |
|---|---|---|---|---|---|---|
| `dev_01_inegol_mobilya_beyaz_esya` | 2 | 1 | 50,00 | 99,9996 | 99,9996 | 0 |
| `dev_02_gebze_agir_metal_hafif_ambalaj` | 2 | 1 | 50,00 | 99,9999 | 99,9999 | 0 |
| `dev_03_istanbul_bursa_izmir_parsiyel` | 3 | 1 | 33,33 | 98,2541 | 99,9994 | 0 |
| `dev_04_seramik_cam_kirilgan` | 2 | 1 | 50,00 | 100,0000 | 100,0000 | 0 |
| `dev_05_kimya_gida_coklu_arac` | 4 | 2 | 50,00 | 99,9998 | 100,0000 | 0 |
| `dev_06_konteyner_40hc_karma_koli` | 2 | 1 | 50,00 | 99,9993 | 99,9991 | 0 |

## 4. Kapatılan bulgular

| Bulgu | Önem | Yapılan | Dosya |
|---|---|---|---|
| QA 1: tırnaksız `420,5` satırı kaydırır | Yüksek | Virgüllü dosyada boş taşan hücre de reddedilir. Hücre sayısı tutan kayma, metin sütunundaki sayıdan uyarı verir | `export_ops/csv_manifest.py` |
| QA 2: `0.850` ve `1.250` farklı ölçekte | Yüksek | `0.850` noktalı ondalık kanıtı sayılır, `1.250` uyarı verir. Adet sütunu da kapsanır. Kanıt yoksa binlik okuma `BİLGİ` olarak yazılır | aynı |
| QA 3: `(t)` yok sayılır | Yüksek | Ağırlık ve istif başlığında ton olarak çevrilir | aynı |
| QA 4: tanınmayan birim | Yüksek | `"` inç olarak çevrilir; `ft`, `dm`, `lbs` gibi birimlerde dosya reddedilir; bilinmeyen birim uyarı verir | aynı |
| QA 5: `Ağırlık Toplamı` | Yüksek | `Toplamı` ve `Top.` toplam sayılır, adede bölünür | aynı |
| QA 6: olumsuz başlıklar | Orta | `Döndürülmesin`, `Kırılgan Değil`, `İstiflenmesin` olumsuz okunur | aynı |
| QA 7: 0 kg'a yuvarlama | Düşük | Manifestte 0 olacak değer reddedilir | aynı |
| QA 8: 20.000+ kolide süre aşımı | Orta | Son doğrulama, LIFO ve yükleme sırası ızgaraya bölündü. 30.000 koli 4.319 ms yerine yaklaşık 1.800 ms | `solver/src/model.hpp`, `main.cpp` |
| QA 9: yanal sapmada dara yok | Orta | Payda dara + yük; örnek yük 2 yerine 1 araç | `solver/src/model.hpp`, `balance.hpp` |
| QA 10: bozuk manifest sessizce yorumlanır | Orta | Eksik alan, metin sayı ve kesirli adet çıkış 2 ile reddedilir | `solver/src/json.hpp`, `main.cpp` |
| Denetim 3.3: zayıf baseline yazılmıyor | Öncelik 1 | Rapor, referansın basit açgözlü plan olduğunu yazar; %10'dan az dolu referans aracı varsa bir araç eksilmiş farkı da verir | `export_ops/rapor.py` |
| Denetim 1.4: "fark" yuvarlaması | Düşük | Fark ham değerden hesaplanır | aynı |
| Denetim 5: sentetik örnek raporu | Öncelik 3 | Raporun başına "ÖRNEK VERİ" uyarısı konur | aynı |

`evaluator/` için kanıtlı bulgu yoktu, kodu değişmedi. Kodda sabit süreli `sleep` beklemesi bulunmadı; `ui_3d/` içindeki zamanlayıcılar oynatma ve bildirim içindir.

## 5. Mutasyon kanıtı

Her koruma geçici bir proje kopyasında söküldü. "Yakalandı" için hedef testin doğrulama hatasıyla düşmesi ve sağlam girdi testinin geçmesi gerekir. Bozulmamış kopyada 31/31 test geçti (29 hedef, 2 kontrol). Geçici kopyalar silindi.

| # | Bulgu | Sökülen koruma | Düşen test | Sonuç |
|---|---|---|---|---|
| 1 | CSV 1 | boş taşan hücre reddi | `test_01_bos_tasma` | yakalandı |
| 2 | CSV 1 | metin sütununda sayı uyarısı | `test_01_gizli_kayma` | yakalandı |
| 3 | CSV 1 | eksik hücre uyarısı | `test_01_eksik_hucre` | yakalandı |
| 4 | CSV 2 | 0.850 noktalı ondalık kanıtı | `test_02_uc_haneli_ondalik` | yakalandı |
| 5 | CSV 2 | adet sütununda ondalık kanıtı | `test_02_adet_sutunu` | yakalandı |
| 6 | CSV 2 | binlik okuma bildirimi | `test_02_kanitsiz_binlik_bildirilir` | yakalandı |
| 7 | CSV 3 | (t) birimi, ağırlık | `test_03_ton_basligi` | yakalandı |
| 8 | CSV 3 | (t) birimi, istif | `test_03_ton_istif` | yakalandı |
| 9 | CSV 4 | inç (") başlığı | `test_04_inc_basligi` | yakalandı |
| 10 | CSV 4 | ft/dm/lbs reddi | `test_04_yabanci_birim_reddedilir` | yakalandı |
| 11 | CSV 4 | bilinmeyen birim uyarısı | `test_04_bilinmeyen_birim_uyarir` | yakalandı |
| 12 | CSV 5 | Ağırlık Toplamı | `test_05_agirlik_toplami` | yakalandı |
| 13 | CSV 5 | Top. Ağırlık | `test_05_top_kisaltmasi` | yakalandı |
| 14 | CSV 6 | Döndürülmesin | `test_06_dondurulmesin` | yakalandı |
| 15 | CSV 6 | Kırılgan Değil | `test_06_kirilgan_degil` | yakalandı |
| 16 | CSV 6 | İstiflenmesin | `test_06_istiflenmesin` | yakalandı |
| 17 | CSV 7 | 0'a yuvarlanan hücre reddi | `test_07_sifira_yuvarlanan_agirlik` | yakalandı |
| 18 | CSV 7 | toplam/adet 0'a yuvarlanma reddi | `test_07_toplamdan_sifira_bolunme` | yakalandı |
| 19 | Çözücü 9 | yanal paydada dara | `test_09_yanal_dara_dahil` | yakalandı |
| 20 | Çözücü 9 | yanal sınırın kendisi | `test_09_yanal_sinir_hala_korunur` | yakalandı |
| 21 | Çözücü 10 | istif sınırı zorunluluğu | `test_10_istif_siniri_zorunlu` | yakalandı |
| 22 | Çözücü 10 | metin sayı reddi | `test_10_metin_sayi_reddedilir` | yakalandı |
| 23 | Çözücü 10 | tam sayı adet | `test_10_kesirli_adet_reddedilir` | yakalandı |
| 24 | Çözücü 10 | eksik ağırlık reddi | `test_10_agirlik_zorunlu` | yakalandı |
| 25 | Çözücü 10 | mantıksal alan reddi | `test_10_mantiksal_alanlar_zorunlu` | yakalandı |
| 26 | Çözücü 10 | belge sonu denetimi | `test_10_bozuk_belge` | yakalandı |
| 27 | Denetim 1.4 | fark ham değerden | `test_fark_ham_degerden` | yakalandı |
| 28 | Denetim 3.3 | basit referans notu | `test_referansin_basit_oldugu_yazilir` | yakalandı |
| 29 | Denetim 5 | sentetik örnek damgası | `test_sentetik_ornek_damgalanir` | yakalandı |

QA 8 (süre) bir performans düzeltmesi olduğu için mutasyon listesinde yok; doğrudan süre testiyle korunuyor. Yeniden üretmek için (yaklaşık 50 sn):

```bash
python3 export_ops/tests/mutasyon_kaniti.py
```

## 6. Ana doğrulama çıktısı

```
GEÇTİ  sözleşme   CONTRACT.md denetim kutusundaki kopyayla aynı
GEÇTİ  birim      evaluator: 6 değişmez | 56 test, 1.3 sn
GEÇTİ  birim      export_ops: CSV | 14 test, 2.1 sn
GEÇTİ  birim      export_ops: rapor | 18 test, 1.8 sn
GEÇTİ  birim      export_ops: CSV ve denetim regresyonu | 22 test, 5.0 sn
GEÇTİ  birim      solver: regresyon | 10 test, 3.5 sn
GEÇTİ  birim      solver: 10-30 bin kolide süre | 1 test, 2.7 sn
GEÇTİ  dev        6 senaryo bulundu
GEÇTİ  dev        dev_01_inegol_mobilya_beyaz_esya | araç 1 (baseline 2), puan 100.00, 391 ms
GEÇTİ  dev        dev_02_gebze_agir_metal_hafif_ambalaj | araç 1 (baseline 2), puan 100.00, 315 ms
GEÇTİ  dev        dev_03_istanbul_bursa_izmir_parsiyel | araç 1 (baseline 3), puan 100.00, 698 ms
GEÇTİ  dev        dev_04_seramik_cam_kirilgan | araç 1 (baseline 2), puan 100.00, 427 ms
GEÇTİ  dev        dev_05_kimya_gida_coklu_arac | araç 2 (baseline 4), puan 100.00, 352 ms
GEÇTİ  dev        dev_06_konteyner_40hc_karma_koli | araç 1 (baseline 2), puan 100.00, 404 ms
GEÇTİ  uçtan uca  01_inegol_mobilya_ceki_listesi.csv | araç 1 (baseline 1), puan 100.00, 393 ms
GEÇTİ  uçtan uca  02_gebze_metal_ambalaj_ceki_listesi.csv | araç 1 (baseline 1), puan 100.00, 501 ms
GEÇTİ  uçtan uca  03_parsiyel_istanbul_bursa_izmir_ceki_listesi.csv | araç 2 (baseline 2), puan 50.00, 395 ms
GEÇTİ  kokpit     ui_3d kantarı | 11 araçta kokpit kantarı evaluator ile aynı

YEŞİL: 18/18 denetim geçti, 16 sn
```

## 7. Canlı demo

Komutlar proje kökünden çalışır. Gerekenler: Python 3.9+, kokpit denetimi için Node, çözücü yeniden derlenecekse bir C++17 derleyicisi.

**1. Her şey yeşil mi?** (yaklaşık 16 sn)

```bash
./run_all_checks
```

**2. Kirli CSV'den rapora**

```bash
mkdir -p /tmp/mm_demo
./export_ops/run_csv --input scenarios/sample_dirty_csv/02_gebze_metal_ambalaj_ceki_listesi.csv --output /tmp/mm_demo/manifest.json --freight-cost-eur 4200
./solver/run --input /tmp/mm_demo/manifest.json --output /tmp/mm_demo/plan.json --time-limit-ms 3000
./scenarios/run_baseline --input /tmp/mm_demo/manifest.json --output /tmp/mm_demo/baseline.json
./evaluator/run --manifest /tmp/mm_demo/manifest.json --plan /tmp/mm_demo/plan.json > /tmp/mm_demo/score.json
./export_ops/run_report --manifest /tmp/mm_demo/manifest.json --plan /tmp/mm_demo/plan.json --baseline /tmp/mm_demo/baseline.json --score /tmp/mm_demo/score.json --out-dir /tmp/mm_demo/rapor
```

Bu CSV'de iki plan da 1 araç kullanır; rapor "navlun tasarrufu yok" yazar.

**3. 3D kokpit** (sunucu ve internet gerekmez)

```bash
./ui_3d/run
```

`./ui_3d/run` sayfayı varsayılan tarayıcıda dosya olarak açar. Tarayıcı bunu engellerse yerel sunucuyla açın, adres `http://127.0.0.1:8765/ui_3d/index.html`:

```bash
python3 -m http.server 8765 --bind 127.0.0.1
```

Kokpit yerel sunucu üzerinden `held_05` planıyla denendi: 3 TIR açıldı, 1. aracın kantar değerleri Bölüm 2.1 ile aynı, konsolda hata yok. `./ui_3d/run` komutunun kendisi denenmedi.

Kokpit örnek planla açılır. Sınav planını göstermek için "Dosya aç" ile şu iki dosyayı birlikte seçin:

- `scenarios/held_out/held_05_kimya_gida_uc_arac_iki_durak.json`
- `export_ops/kapali_sinav/held_05_kimya_gida_uc_arac_iki_durak.plan.json`

**4. Tasarrufun en büyük olduğu senaryolardan birinin raporu ve forklift föyü** (macOS)

```bash
open export_ops/kapali_sinav/rapor/held_05_kimya_gida_uc_arac_iki_durak/tasarruf_kanit_raporu.html
```

```bash
open export_ops/kapali_sinav/rapor/held_05_kimya_gida_uc_arac_iki_durak/forklift_yukleme_foyu.html
```

## 8. Bilinen sınırlar

- `held_06` (570 koli, en az araçta %90 doluluk) 2 araçta kaldı. Yoğun küçük koli yükünde çözücü en iyiyi garanti etmez.
- `artifacts/` yazma kapsamında olmadığı için eski çözücünün plan, skor ve raporlarını taşıyor. `artifacts/reports/ornek_sentetik` raporunda "ÖRNEK VERİ" uyarısı da yok. Müşteriye `artifacts/reports/` altından dosya vermeyin.
- Virgüllü CSV'de sondaki virgül yazılmamışsa kayma yalnız uyarı üretir. Metin sütunu boş veya hiç yoksa ve hücre sayısı da tutuyorsa fark edilmeyebilir.
- Çok kısa süre sınırlarında (yaklaşık 20 ms altı) çözücü sınırı aşabilir; QA bunu bulgu 8 altında not etti; değiştirilmedi.
- Süreler 8 çekirdekli bu makinede ölçüldü.

## 9. Dosyalar

- Sınav planları ve skorları: `export_ops/kapali_sinav/`
- Yeni testler: `export_ops/tests/test_regresyon.py`, `solver/tests/test_solver.py`, `ui_3d/test_hesap.js`
- Mutasyon betiği: `export_ops/tests/mutasyon_kaniti.py`
