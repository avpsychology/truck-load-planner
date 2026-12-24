# solver: blok kurucu + araç bazlı yık-yeniden kur araması

```bash
./solver/run --input <manifest.json> --output <plan.json> --time-limit-ms 3000
```

Ek seçenekler: `--seed N` (varsayılan 0), `--verbose` (stderr'e tur özeti). Çıkış kodu: 0 başarı, 2 girdi/argüman hatası, 3 iç doğrulama hatası, 4 derleme hatası.
`src/` değişirse `./solver/build` çalıştırılmalı; `run` yalnızca ikili yoksa derler.

## Nasıl çalışır

1. **Kurucu** (`builder.hpp`): Bir aracı aday noktalara aynı SKU'dan bloklar koyarak doldurur; son durak önce, ön duvardan kapıya doğru. Sınır, çakışma, destek, ezilme, LIFO, grup ve toplam yük her yerleştirmede kesin denetlenir. Geometri tamsayıdır (0,001 cm).
2. **Dengeleyici** (`balance.hpp`): Yükü X'te bağımsız dilimlere ayırır; dilimleri sıralar, aynalar, kaydırır. Aks yine sınır dışıysa üstü boş kutuları geri verir. Son aşamada tek kutu kaydırma, takas ve taşıma hamleleriyle kalan sapmayı azaltır; her hamle tam doğrulamadan geçer.
3. **Arama** (`main.cpp`): Açgözlü çözümden bir aracı boşaltıp kutularını havuza alır, 1-2 aracı havuzla birlikte yeniden kurarak havuzu eritir. Havuz boşalınca araç sayısı bir düşer. Alt sınıra ulaşılınca kalan bütçe dengeye gider.
4. **Son kontrol** (`model.hpp`): Plan, kurucudan bağımsız kaba kuvvet denetiminden geçer.

## Girdi denetimi

Eksik, metin olarak yazılmış veya kesirli olmaması gereken alanlar tahmin edilmez: çözücü alan adını yazar, plan üretmez ve çıkış 2 verir. Kurallar evaluator ile aynıdır; `max_stack_load_kg` yalnız kırılgan üründe boş olabilir. Yanal sapma dara dahil hesaplanır.

Testler: `python3 -B solver/tests/test_solver.py`

## Determinizm ve süre

Arama, duvar saatiyle değil sabit iş birimiyle sınırlıdır; 4 mantıksal işçi her turda sabit sırayla birleşir. Aynı girdi ve aynı `--time-limit-ms` aynı yerleşimi verir (yalnız `runtime_ms` değişir).
Duvar saati emniyet tavanıdır (sınırın yaklaşık %86'sı). Çok yavaş/yüklü makinede veya binlerce kutuda bu tavan devreye girerse plan yine geçerlidir ama birebir tekrar garanti değildir; `--verbose` bunu `saat-kesmesi=1` ile bildirir.

Araca hiç sığmayan ürünler `unplaced` listesine yazılır.
