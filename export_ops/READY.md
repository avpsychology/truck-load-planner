# export_ops: çalıştırma

Gereken: Python 3.9+ (yalnız standart kütüphane). Komutlar proje kökünden çalışır.

## 1. CSV çeki listesi → manifest.json

```bash
./export_ops/run_csv --input export_ops/ornekler/kirli_ceki_listesi.csv --output artifacts/reports/ornek_manifest.json
```

Bu örnekte 4 satır bilerek bozuktur; her biri satır numarasıyla raporlanır ve çıkış kodu 2 olur.

| Çıkış kodu | Anlamı |
|---|---|
| 0 | Tüm satırlar çevrildi |
| 2 | Manifest yazıldı ama **eksik**: bazı satırlar reddedildi (stderr'de `HATA satır N`) |
| 1 | Manifest yazılmadı (başlık yok, zorunlu sütun eksik, geçerli satır yok) |

İsteğe bağlı: `--freight-cost-eur 3950`, `--scenario-id SEVK-42`, `--default-stack-kg 500`

Reddedilen veya uyarı veren başlık ve satırlar:

- Virgül ayırıcılı satırda fazladan hücre varsa (boş olsa da) satır reddedilir: tırnaksız `420,5` satırı kaydırır.
- Başlıkta `ft`, `dm`, `lbs` gibi desteklenmeyen birim varsa dosya reddedilir; bilinmeyen birim uyarı verir. `(t)` ton, `(")` inçtir.
- `Ağırlık Toplamı` ve `Top. Ağırlık` toplam sayılır, adede bölünür. `Döndürülmesin`, `Kırılgan Değil` olumsuz okunur.
- Manifestte 0'a yuvarlanan ağırlık veya ölçü reddedilir.

Bilinmesi gereken varsayımlar (hepsi çalışırken `UYARI` olarak da yazılır):

- `1.200` = 1200, `120,5` = 120,5. İki türlü okunabilen değerler (`1,200` gibi) uyarı verir.
- Navlun verilmezse 4.200 € alınır. Tasarruf tutarı buna dayanır, gerçek değeri girin.
- İstif yükü bilinmiyorsa 0 kg alınır (üstüne yük konmaz). Güvenlidir ama araç sayısını artırabilir.
- Araç her zaman sözleşmedeki standart 13,60 m TIR'dır; başka araç için manifestteki `vehicle` bölümünü değiştirin.
- Durak sayı olmalıdır (1 = ilk boşaltılan). Şehir adından sıra tahmin edilmez, satır reddedilir.

## 2. Plan → yükleme föyü ve tasarruf raporu

Hazır örnekle:

```bash
./export_ops/run_report --manifest export_ops/ornekler/manifest.json --plan export_ops/ornekler/plan.json --baseline export_ops/ornekler/baseline.plan.json --score export_ops/ornekler/score.json --out-dir artifacts/reports/ornek_sentetik
```

Klasöre iki dosya yazılır; tarayıcıda açıp yazdırın (A4, sayfa yönü ayarlıdır):

- `forklift_yukleme_foyu.html`: araç başına kantar tablosu, yandan ve kat kat üstten şema, yükleme sırası
- `tasarruf_kanit_raporu.html`: referans ve optimize plan kıyası, hesap adımları, dayanak ve sınırlar

Çıkış kodu: 0 = raporlar yazıldı, 1 = girdi hatası (rapor yazılmadı).

Para tasarrufu yalnızca şu koşulların tümü sağlanırsa yazılır: denetçi planı geçerli bulmuş, tüm kutular
yerleşmiş, kantar sınırları aşılmamış, araç sayısı azalmış. Araç sayısı aynıysa tutar 0 €'dur. Plan
geçersizse föyün başına "BU PLANLA YÜKLEME YAPMAYIN" yazılır.

## 3. Uçtan uca

```bash
./solver/run --input M.json --output P.json --time-limit-ms 3000
./scenarios/run_baseline --input M.json --output B.plan.json
./evaluator/run --manifest M.json --plan P.json > S.json
./export_ops/run_report --manifest M.json --plan P.json --baseline B.plan.json --score S.json --out-dir artifacts/reports/SEVK
```

## Testler

```bash
python3 -B -m unittest discover -s export_ops/tests
```

Koruma sökme kanıtı: `python3 export_ops/tests/mutasyon_kaniti.py`. Bütün proje için: `./run_all_checks`
