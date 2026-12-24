# QA sonda bulguları

Tarih: 2026-12-24. Sınanan modüller: `evaluator/`, `solver/`, `export_ops/run_csv`. Komutlar proje kökünden çalışır.

## Sonuç

- **`evaluator/`**: 6 değişmezde kanıtlı hata bulunamadı.
- **`solver/`**: Geçerli girdide geçersiz plan ürettirilemedi. Üç hata var: çok kutulu yükte süre aşımı (8), gereksiz ikinci TIR (9), bozuk girdinin sessizce yorumlanması (10).
- **`export_ops/run_csv`**: En zayıf nokta. Yedi hatanın hepsinde çıkış kodu 0'dır ve hatalı değer için uyarı yazılmaz (1-7). Yanlış ağırlık manifeste girince aks ve ezilme denetimi de yanlış sayı üzerinde "geçerli" der.

| # | Önem | Bulgu | Tekrar vakası |
|---|---|---|---|
| 1 | Yüksek | Tırnaksız `420,5` satırı kaydırır; ağırlık, adet, durak ve grup yanlış okunur | `01_csv_virgul_kaymasi.py` |
| 2 | Yüksek | Aynı sütunda `0.850` 0,85 kg, `1.250` 1250 kg okunur | `02_csv_uc_haneli_ondalik.py` |
| 3 | Yüksek | `Ağırlık (t)` başlığında ton yok sayılır; 1,2 t yerine 1,2 kg | `03_csv_ton_t_basligi.py` |
| 4 | Yüksek | Tanınmayan birim (`"`, `ft`, `dm`, `lbs`) cm veya kg sayılır | `04_csv_taninmayan_birim.py` |
| 5 | Yüksek | `Ağırlık Toplamı` birim ağırlık sanılır; yük adet katı kadar şişer | `05_csv_toplam_agirlik_basligi.py` |
| 6 | Orta | `Döndürülmesin` ve `Kırılgan Değil` başlıkları ters okunur | `06_csv_olumsuz_baslik.py` |
| 7 | Düşük | Çok küçük pozitif ağırlık 0 kg'a yuvarlanır | `07_csv_agirlik_sifira_yuvarlanir.py` |
| 8 | Orta | 20.000 ve üzeri kolide 3000 ms sınırı aşılır | `08_solver_sure_asimi.py` |
| 9 | Orta | Yanal sapma dara hariç hesaplanır; 1 TIR yeterken 2 TIR kullanılır | `09_solver_yanal_dara_haric.py` |
| 10 | Orta | Eksik veya bozuk alan sessizce yorumlanır; `max_stack_load_kg` yoksa sınırsız sayılır | `10_solver_bozuk_girdi_sessiz.py` |

Vakalar hata sürdükçe çıkış 1 (`BASARISIZ`), hata düzelince çıkış 0 verir. Onu da çalıştırıldı ve hepsi çıkış 1 verdi. Hepsini çalıştırmak için:

```bash
for f in qa_probe/repro_cases/[0-9]*.py; do echo "## $f"; python3 "$f"; done
```

CSV bulgularının ortak kuralı: `CONTRACT.md` bölüm 3, manifest alanlarının birimini belirler (`weight_kg` kg, `length_cm` cm). Dönüştürücünün kendi ilkesi de hiçbir satırın sessizce kaybolmamasıdır (`csv_manifest.py:3-4`). `export_ops/READY.md`, iki türlü okunabilen değerlerin uyarı verdiğini söyler.

## Bulgular

### 1. Tırnaksız ondalık virgül satırı sessizce kaydırıyor

- **(a) İhlal edilen kural:** Bölüm 3 (`weight_kg`, `quantity`, `stop`, `incompatible_group` doğru olmalı). Durak ve grup bozulduğu için değişmez 5 ve 6 da yanlış veriyle denetlenir.
- **(b) Yer:** `export_ops/csv_manifest.py:425`. `if any(satir[n:])` yalnızca fazla hücre **doluysa** satırı reddeder. Son sütun boşsa taşan hücre de boştur ve kayma görülmez. Taşan hücrenin hiç yazılmadığı satır da (sondaki virgül yok) aynı yanlış sonucu verdi.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/01_csv_virgul_kaymasi.py`

  Girdi satırı `A,120,80,100,420,5,4,1,` ve anlamı 420,5 kg, 4 adet, durak 1, grup yok.
  ```
  cikis 0 | items [{'sku': 'A', ..., 'weight_kg': 420, 'quantity': 5, 'stop': 4, ..., 'incompatible_group': '1'}] | uyarilar []
  ```
- **(d) Beklenen:** Hücre sayısı başlıktan farklı olan satır, fazla hücre boş olsa da reddedilmeli veya uyarı vermeli. Sondaki virgülün hiç yazılmadığı biçimde hücre sayısı başlıkla aynıdır ve bu kuralla yakalanmaz. O biçim için virgül ayırıcılı dosyada ek bir makullük uyarısı gerekir.

### 2. Üç haneli ondalık aynı sütunda iki farklı ölçekte okunuyor

- **(a) İhlal edilen kural:** Bölüm 3 (`weight_kg`) ve READY.md'deki "iki türlü okunabilen değerler uyarı verir" beyanı.
- **(b) Yer:** `export_ops/csv_manifest.py:389`. Noktalı ondalık sütununu tanıyan desen yalnızca 1-2 veya 4+ kesir hanesini arar. `0.850` gibi başında sıfır olan üç haneli kesir kanıt sayılmaz. `1.250` ise `:117-120` satırlarında binlik okunur ve uyarı koşulu (`:330`) oluşmaz.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/02_csv_uc_haneli_ondalik.py`
  ```
  cikis 0 | agirliklar [('A', 0.85), ('B', 1250)] | uyarilar []
  ```
- **(d) Beklenen:** `0.850` sütunun noktalı ondalık kullandığını gösterir. `1.250` ya 1,25 okunmalı ya da uyarı vermeli.
- **Aynı kökten iki açık daha:**
  - Sütunda hiç kanıt yoksa da uyarı çıkmaz: `12.500` ve `8.750` içeren sütun 12.500 kg ve 8.750 kg okundu. Belgelenmiş Türkçe kural budur, ama kullanıcı belirsizliği görmez.
  - `quantity`, `:388`'deki alan listesinde yoktur. `4.00` içeren adet sütununda `2.000` uyarısız 2000 adet oldu.

### 3. `Ağırlık (t)` başlığında ton birimi yok sayılıyor

- **(a) İhlal edilen kural:** Bölüm 3 (`weight_kg`, `max_stack_load_kg` kg cinsindendir). Değişmez 3 ve 4 bin kat yanlış ağırlıkla denetlenir.
- **(b) Yer:** `export_ops/csv_manifest.py:167`. `x != "t"` koşulu başlıktaki `t` birimini atar ve bunu bildirmez. Hücre içinde `t` ise geçerli birimdir (`:41`).
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/03_csv_ton_t_basligi.py`
  ```
  kontrol (ton): 0 1200
  (t): cikis 0 | weight_kg 1.2 | uyarilar []
  istif (t): cikis 0 | max_stack_load_kg 1.5 | uyarilar []
  ```
- **(d) Beklenen:** `(t)` ile `(ton)` aynı sonucu vermeli: 1200 kg ve 1500 kg. Emin olunamıyorsa uyarı veya ret gerekir.

### 4. Tanınmayan başlık birimi cm veya kg sayılıyor

- **(a) İhlal edilen kural:** Bölüm 3 (`length_cm`, `weight_kg`).
- **(b) Yer:** `export_ops/csv_manifest.py:164-167`. Birim yalnızca tanınan sözcüklerden seçilir; tanınmayan birim için `None` döner. `:338` ve `:543` satırları da varsayılan `cm` veya `kg` kullanır. `"` işareti `UZUNLUK` tablosunda vardır (`:36`), ama başlık `[a-z0-9]+` ile parçalandığı için hiç eşleşmez.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/04_csv_taninmayan_birim.py`
  ```
  (") cikis 0 | boy 48 | uyarilar []
  (ft) cikis 0 | boy 12 | uyarilar []
  (dm) cikis 0 | boy 12 | uyarilar []
  (lbs) cikis 0 | weight_kg 1000 | uyarilar []
  ```
- **(d) Beklenen:** 48 inç 121,92 cm olmalı. `ft`, `dm` ve `lbs` ya çevrilmeli ya da "birim tanınmadı" uyarısı veya reddi üretmeli. Hücre içindeki tanınmayan birim zaten reddediliyor (`:140`).

### 5. `Ağırlık Toplamı` birim ağırlık sanılıyor

- **(a) İhlal edilen kural:** Bölüm 3 (`weight_kg` tek kutunun ağırlığıdır). Değişmez 4'ün yük toplamı adet katı kadar şişer.
- **(b) Yer:** `export_ops/csv_manifest.py:219`. Toplam sütunu yalnızca `toplam` veya `total` sözcüğü tam eşleşirse tanınır. `toplamı` ve `top.` eşleşmez.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/05_csv_toplam_agirlik_basligi.py` (4000 kg toplam, 10 adet)
  ```
  Toplam Ağırlık (kg) | cikis 0 | weight_kg 400 | uyarilar ['UYARI  satır 2: birim ağırlık yok; toplam 4.000 kg / 10 adet = 400 kg alındı']
  Ağırlık Toplamı (kg) | cikis 0 | weight_kg 4000 | uyarilar []
  Top. Ağırlık (kg) | cikis 0 | weight_kg 4000 | uyarilar []
  ```
- **(d) Beklenen:** Üç başlık da kutu başına 400 kg vermeli. Şu an toplam yük 4.000 kg yerine 40.000 kg çıkıyor.

### 6. Olumsuz anlamlı başlıklar ters okunuyor

- **(a) İhlal edilen kural:** Bölüm 3 (`rotatable_xy`, `fragile`). Değişmez 1'e göre çevrilmemesi gereken kutu çevrilebilir hâle gelir.
- **(b) Yer:** `export_ops/csv_manifest.py:191` olumsuzluğu yalnızca `mez` veya `sabit` parçasıyla tanır. `:188-189` kırılgan başlığında olumsuzluğa hiç bakmaz.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/06_csv_olumsuz_baslik.py`
  ```
  Döndürülemez = Evet | cikis 0 | rotatable_xy False | uyarilar []
  Döndürülmesin = Evet | cikis 0 | rotatable_xy True | uyarilar []
  Kırılgan Değil = Evet | cikis 0 | fragile True | uyarilar []
  ```
- **(d) Beklenen:** `Döndürülmesin = Evet` için `rotatable_xy=false`, `Kırılgan Değil = Evet` için `fragile=false`. Emin olunamıyorsa uyarı gerekir. Kırılgan yönündeki hata güvenli taraftadır ama TIR sayısını artırabilir. Ters durum (`Kırılgan Değil = Hayır`) kod yoluna göre kırılgan ürünü kırılgan değil yapar; bu yönü ayrıca çalıştırmadım.

### 7. Pozitif ağırlık 0 kg'a yuvarlanıyor

- **(a) İhlal edilen kural:** Bölüm 3 (`weight_kg`). Dönüştürücü `0` ağırlığı kendisi reddeder, ama yuvarlamayla 0 üretir.
- **(b) Yer:** `export_ops/csv_manifest.py:88` (4 haneye yuvarlama) ve `:523`. Pozitiflik denetimi (`:143`) yuvarlamadan önce yapılır.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/07_csv_agirlik_sifira_yuvarlanir.py` (`Ağırlık (g)` = 0,04)
  ```
  cikis 0 | weight_kg 0 | uyarilar []
  ```
- **(d) Beklenen:** Yuvarlama sonrası 0 olan değer reddedilmeli veya uyarı vermeli. Gerçek yükte etkisi küçüktür; asıl değeri gram ile kg karışıklığını görünür kılmasıdır.

### 8. Çözücü çok kutulu yükte süre sınırını aşıyor

- **(a) İhlal edilen kural:** Bölüm 6: çözücü "verilen milisaniye sınırı içinde" plan üretmeli.
- **(b) Yer:** `solver/src/main.cpp:427`. Son doğrulama ve yazma için ayrılan pay sınırın %35'iyle kesilir. Arama bittikten sonraki O(n²) `validate` ve `loadOrder` (`:502-504`) saate bakmaz. 20.000 kolide `--verbose` aramanın 782-863 ms'de bittiğini, sürecin ise 3065-3434 ms sürdüğünü gösterdi. Aşımın kaynağı arama sonrası adımlardır.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/08_solver_sure_asimi.py`
  ```
  10000 koli | cikis 0 | duvar saati 1739 ms | plan.runtime_ms 1711
  20000 koli | cikis 0 | duvar saati 3034 ms | plan.runtime_ms 2991
  30000 koli | cikis 0 | duvar saati 4319 ms | plan.runtime_ms 4270
  ```
  Diğer ölçümler: 20.000 koli 3149, 3065 ve 3434 ms; 30.000 koli 5399 ms; 40.000 koli 3920 ve 4220 ms. 20.000 koli sınırın hemen üstündedir ve hızlı makinede geçebilir. 30.000 koli iki ölçümde de açık farkla aştı.
- **(d) Beklenen:** Süreç 3000 ms içinde bitmeli. 10.000 koliye kadar sorun görülmedi.
- **Çok kısa sınırlar:** 144 kutuda 1 ms sınırı 15-16 ms, 10 ms sınırı 16-18 ms sürdü. 20 ms sınırı 20-21 ms ile eşikte kaldı. 50 ms ve üstü sınıra uydu.
- **Yük altında:** 400 ms sınırlı 427 rastgele denemenin 4'ü 400, 403, 429 ve 454 ms sürdü. O sırada iki çözücü aynı anda çalışıyordu. Bu manifestleri saklamadım ve aşımı tek başına tekrarlamadım; bunu kanıtlı bulgu saymayın.

### 9. Çözücü yanal sapmada darayı saymıyor ve gereksiz TIR kullanıyor

- **(a) İhlal edilen kural:** Değişmez 4, yanal sapmayı "tüm dorse darası + yükler dahil" tanımlar. Evaluator ve rapor darayı dahil eder (`evaluator/engine.py:276`, `export_ops/hesap.py:66`), çözücü etmez. Çözücünün kuralı daha sıkıdır; geçersiz plan üretmez ama geçerli planı eler.
- **(b) Yer:** `solver/src/model.hpp:60`. `r.lat = my / r.wt - W/2` yalnız yük ağırlığına böler; `:121` bu değeri sınırla karşılaştırır.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/09_solver_yanal_dara_haric.py` (1360×120×100 cm, istiflenmeyen ve çevrilmeyen iki yük: 1000 kg ve 500 kg)
  ```
  elle plan: evaluator cikis 0 | TIR 1 | yanal (dara dahil) 3.448276 | yalniz yuk 20.0 | ihlal 0
  kontrol, yanal sinir 25 cm: cozucu TIR 1
  sinir 12 cm: cozucu cikis 0 | TIR 2
  ```
  Kontrol satırı nedeni ayırır: yalnız yanal sınır gevşetilince aynı yük tek TIR'a sığıyor.
- **(d) Beklenen:** Yanal sapma `Σ w·(y−W/2) / (dara + yük)` olmalı ve çözücü 1 TIR bulmalı. Örnekte fark 1 sefer, varsayılan navlunla 4.200 €'dur. Etki, hafif ve dengesiz yükte büyüktür; ağır yükte daranın payı azalır.

### 10. Çözücü bozuk manifesti sessizce yorumluyor

- **(a) İhlal edilen kural:** Bölüm 3 şeması. En tehlikelisi değişmez 3'tür: istif sınırı bilinmeyen kutu sınırsız dayanıklı sayılır.
- **(b) Yer:**
  - `solver/src/main.cpp:53`: `max_stack_load_kg` yoksa veya `null` ise `1e9` kg.
  - `solver/src/main.cpp:51`: `weight_kg` yoksa 0 kg; kesirli `quantity` aşağı kesilir.
  - `solver/src/json.hpp:23`: metin olarak yazılmış sayı `atof` ile okunur ve virgülde kesilir.
- **(c) Tekrar ve çıktı:** `python3 qa_probe/repro_cases/10_solver_bozuk_girdi_sessiz.py`
  ```
  max_stack_load_kg=null | cozucu cikis 0 | kutu 40 | weight_kg 900 | azami z 180 | evaluator cikis 2 ... sonlu bir sayi olmali
  max_stack_load_kg eksik | cozucu cikis 0 | kutu 40 | weight_kg 900 | azami z 180 | evaluator cikis 2 ... eksik
  weight_kg="420,5" | cozucu cikis 0 | kutu 3 | weight_kg 420 | evaluator cikis 2 ... sonlu bir sayi olmali
  quantity=2.5 | cozucu cikis 0 | kutu 2 | weight_kg 100 | evaluator cikis 2 ... tam sayi olmali
  weight_kg eksik | cozucu cikis 0 | kutu 3 | weight_kg 0 | evaluator cikis 2 ... eksik
  ```
  İlk iki satırda 900 kg'lık kutular 4 kat dizildi (60 cm yükseklik, en üst z=180); en alttaki kutunun üstünde 2.700 kg olabilir.
- **(d) Beklenen:** Çözücü, evaluator gibi hatayı belirtip çıkış 2 vermeli. Evaluator bu manifestleri yakalar; risk, planın evaluator çalıştırılmadan kullanılmasıdır. `run_csv` bu alanları her zaman doldurur, dolayısıyla risk elle veya başka sistemden gelen manifesttedir.

## Sınanıp delinemeyen başlıklar

**Değişmezler (evaluator).** Beklenen sonuçları elle hesapladım. Tekrar için: `python3 qa_probe/sondalar/evaluator_kenar_vakalari.py`

- **Köprü desteği:** %74 destek reddedildi, %76 kabul edildi. Ağırlık merkezinin boşlukta kaldığı %76'lık köprü de kabul edildi. Bu bir açık değil: merkez, sözleşmenin dediği gibi destek alanının X ve Y sınırları içinde. Merkez desteklerin tamamen dışında kalsaydı destek en çok %50 olurdu ve %75 kuralı onu zaten elerdi.
- **`load_step` sırası:** Alttakinden önce yüklenen ve aynı adım numarasını taşıyan kutular reddedildi.
- **Dikey boşluk:** 0,01 cm temas sayıldı, 0,02 cm desteksiz sayıldı.
- **Çok katmanlı ezilme:** Elmas dizilimde alt kutuya tam 260 kg bindi. 260 kg sınırı geçti, 259,9 kg sınırı reddedildi; çifte sayım ve kayıp yok.
- **Eşit olmayan destek paylaşımı:** 75/25 paylaşım doğru hesaplandı.
- **Kırılgan kutu üstü:** 0, 0,005 ve 0,01 cm boşlukta temas yakalandı; 0,011 cm'de temas sayılmadı.
- **LIFO kısmi kesişim:** Y'de veya Z'de yalnızca 0,1 cm kesişen engelleyici kutu yakalandı. Üstteki geç durak kutusu da yakalandı. Yan yana duran ve yalnız X'te örtüşen kutular doğru biçimde geçti.
- **Aks uçları:** 9000 kg kapı ucunda ön dingil 4913,79 kg ile reddedildi. Aynı yük ön duvarda tahrik 12763,45 kg ve ön dingil 7553,79 kg ile reddedildi.
- **Yanal sınır:** 40,28 cm sapma reddedildi.
- **Uyumsuz grup, dolu `unplaced`, negatif ağırlık:** Hepsi yakalandı.

**Evaluator çapraz denetimi.** Kuralları bağımsız yazıp 41.500 rastgele yerleşimde karşılaştırdım; 6 fark çıktı. Yazdırılan 3 örnek, tam 0,01 cm sınırındaki kayan nokta yuvarlamasıyla uyumlu; kalan 3'ünü tek tek incelemedim. Tekrar için: `python3 qa_probe/sondalar/evaluator_capraz_fuzz.py`

**Çözücü.**

- **Geçerlilik ve `unplaced`:** 427 rastgele manifestte (ağır, uzun, karma, gruplu yük) fizik ihlali ve haksız `unplaced` yok. `unplaced` yazılan 7 kalem, 5 cm adımla denenen tek kutuluk yerleşimlerin hiçbirinde geçerli olmadı. Tekrar için: `python3 qa_probe/sondalar/solver_fuzz.py 1`
- **Determinizm:** 6 dev senaryosunun her birinde 1 tek başına ve 3 eşzamanlı çalıştırma aynı yerleşimi verdi (`runtime_ms` hariç). Saat kesmesinin devreye girdiği büyük yüklerde sınamadım; `solver/README.md` orada garanti olmadığını yazıyor. Tekrar için: `python3 qa_probe/sondalar/solver_determinizm.py`
- **Diğer:** Boş ürün listesi, 23.900 kg tek kutu, 4 uyumsuz grup ve kesirli ölçüler geçerli plan verdi. Dev planlarında kapı yolunu kapatan yükleme adımı yok.

**CSV.**

- **Reddedilenler:** Sıfır ve negatif boyut, boş ve sıfır ağırlık, `(10)`, `–10`, sıfır adet ve `2,5` adet satır numarasıyla reddedildi.
- **Doğru okunanlar:** `1.234,5`, `1,234.5`, `120,5`, `420.5` ve `1200x800x1000mm`.
- **Uyarı verenler:** `1,200`; ayrıca noktalı ondalık kullandığı anlaşılan sütunda `1.200`.

## Sözleşmede açık kalan noktalar

Bunlar hata değil; sözleşme açıkça yasaklamıyor. Evaluator dördünü de çıkış 0 ile kabul ediyor:

- **Kapı önce yükleme:** Kapı tarafındaki tam en, 200 cm yüksek kutu 1. adımda, onun önündeki kutu 2. adımda yüklenebiliyor. Fiilen imkânsızdır, ama değişmez 2'nin sıra tanımı yalnız alttaki desteği sayar. `export_ops/hesap.py:112-116` bunu ayrıca denetliyor.
- **Farklı senaryo:** Planın `scenario_id` değeri manifestten farklı olabiliyor. Rapor modülü bunu reddediyor (`hesap.py:124`).
- **Boş TIR:** Yerleşimsiz araç planda kalabiliyor.
- **Durak listesi:** Ürünün durağı `stops` listesinde olmayabiliyor.

## Kapsam ve sınırlar

- Yalnızca `qa_probe/` klasörüne yazdım. Üretim kodunu değiştirmedim, `scenarios/held_out/` içeriğine bakmadım.
- `scenarios/witness/held_out/` altındaki dosyaların adları ilk dosya listemde göründü; içeriklerini açmadım.
- Süreler 8 çekirdekli bu makinede ölçüldü.
- `export_ops/run_report` ve `ui_3d/` için canlı sonda yapmadım. `hesap.py`'yi okudum ve yalnız yükleme sırası denetimini dev planlarında çalıştırdım.
