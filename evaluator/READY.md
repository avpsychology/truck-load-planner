# evaluator: HAZIR

```bash
./evaluator/run --manifest <manifest.json> --plan <plan.json>
```

Cikis kodu: 0 = ihlal yok, 1 = en az bir ihlal, 2 = girdi okunamadi / sema disi.

## Mutasyon kaniti

- Sokulen kural: 6/6, sokulen tekil koruma: 24/24, bozulan formul: 8/8 yakalandi.
- Olcut: ilgili `_fail` testi AssertionError ile duser, `_ok` testi gecmeye devam eder.
- Tam paket (degistirilmemis motor, en sonda 1 kez): Ran 56 tests in 0.925s / OK
- Gecici kopya kalintisi: 0
- engine.py sha256: `dd84e5b837e8f39863ea5e12a299f983bafda7d11285a029a576f6c194b6d6b5`
- Yeniden uretmek icin: `python3 evaluator/mutation_proof.py`

| Tur | Bozulan denetim | Dusen test | Sonuc |
|---|---|---|---|
| kural | R1 tamami | 10 `_fail` testinin tumu | yakalandi |
| kural | R2 tamami | 3 `_fail` testinin tumu | yakalandi |
| kural | R3 tamami | 2 `_fail` testinin tumu | yakalandi |
| kural | R4 tamami | 6 `_fail` testinin tumu | yakalandi |
| kural | R5 tamami | 2 `_fail` testinin tumu | yakalandi |
| kural | R6 tamami | `test_groups_fail` | yakalandi |
| koruma | R1.bounds | `test_bounds_fail` | yakalandi |
| koruma | R1.duplicate_id | `test_duplicate_id_fail` | yakalandi |
| koruma | R1.unknown_sku | `test_unknown_sku_fail` | yakalandi |
| koruma | R1.dimensions | `test_dimensions_fail` | yakalandi |
| koruma | R1.rotation | `test_rotation_fail` | yakalandi |
| koruma | R1.weight | `test_weight_fail` | yakalandi |
| koruma | R1.stop | `test_stop_fail` | yakalandi |
| koruma | R1.overlap | `test_overlap_fail` | yakalandi |
| koruma | R1.quantity | `test_quantity_fail` | yakalandi |
| koruma | R1.unplaced | `test_unplaced_fail` | yakalandi |
| koruma | R2.support | `test_support_fail` | yakalandi |
| koruma | R2.cg | `test_cg_fail` | yakalandi |
| koruma | R2.load_order | `test_load_order_fail` | yakalandi |
| koruma | R3.fragile | `test_fragile_fail` | yakalandi |
| koruma | R3.overload | `test_overload_fail` | yakalandi |
| koruma | R4.front_min | `test_front_min_fail` | yakalandi |
| koruma | R4.front_max | `test_front_max_fail` | yakalandi |
| koruma | R4.drive_max | `test_drive_max_fail` | yakalandi |
| koruma | R4.bogie_max | `test_bogie_max_fail` | yakalandi |
| koruma | R4.payload | `test_payload_fail` | yakalandi |
| koruma | R4.lateral | `test_lateral_fail` | yakalandi |
| koruma | R5.corridor | `test_corridor_fail` | yakalandi |
| koruma | R5.above | `test_above_fail` | yakalandi |
| koruma | R6.groups | `test_groups_fail` | yakalandi |
| formul | ust katman yuku asagi aktarilmaz | `test_crush_diamond` | yakalandi |
| formul | temas alani orani yok sayilir | `test_crush_diamond` | yakalandi |
| formul | yuk temas yerine taban alanina bolunur | `test_crush_overhang` | yakalandi |
| formul | dara momenti atlanir | `test_axle_empty` | yakalandi |
| formul | kaldirac kolu kingpin yerine x=0'dan | `test_axle_empty` | yakalandi |
| formul | yuk momenti kutu merkezinden degil kosesinden | `test_axle_two_boxes` | yakalandi |
| formul | kingpin payi on/tahrik ters | `test_axle_empty` | yakalandi |
| formul | yanal sapmada dara atlanir | `test_axle_two_boxes` | yakalandi |

## Sozlesmenin acik biraktigi noktalarda alinan kararlar

- **Yanal sapma** dara dahil hesaplanir (degismez 4: "tum dorse darasi + yukler dahil"); dara Y merkezi semada olmadigi icin W/2 alinir. Yalniz yuke gore deger `cargo_only_lateral_cg_offset_cm` alaninda bilgi olarak verilir.
- **total_score** (0-100, yuksek iyi): gecersiz plan 0; gecerli plan `100 * N_min / (N + p)`, `N_min` = hacim ve kapasitenin zorunlu kildigi en az TIR, `p = 0.5 * ort(yanal sapma / sinir)`. Az TIR her zaman kazanir, denge esitligi bozar.
- **Arac veya manifest duzeyindeki ihlallerde** (aks, eksik adet) tek bir kutu suclu olmadigindan `instance_id` null olur; aks ihlalinde koordinat yukun agirlik merkezidir, eksik adette null'dur.
