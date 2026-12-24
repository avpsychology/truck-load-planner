# MM — KANTAR & LIFO ONAYLI 3D TIR YUKLEME MOTORU SOZLESMESI (SALT OKUNUR)

## 1. Dizin Yetki Haritasi (Touch-Zone)
- evaluator/         : Yalniz Ajan 1 yazar
- scenarios/         : Yalniz Ajan 2 yazar (dev/, held_out/, sample_dirty_csv/)
- solver/            : Yalniz Ajan 3 yazar (+ artifacts/plans/ ve artifacts/scores/)
- ui_3d/             : Yalniz Ajan 4 yazar
- export_ops/        : Yalniz Ajan 5 yazar (+ artifacts/reports/)
- qa_probe/          : Yalniz Ajan 6 yazar
- audit_box/         : Salt okunur adli kutu (kaynak kod yok)
- audit_report/      : Yalniz Ajan 7 yazar

## 2. Standart Arac Profili (13,60 m TIR — Varsayilan Degerler, Senaryodan Okunur)
Koordinat ekseni (cm, sol-alt-on kose = 0,0,0):
- X: Dorse boyu (0 = on duvar/cekici tarafi, L = arka kapi). Standart L=1360 cm.
- Y: Dorse eni (0 = sol duvar, W = sag duvar). Standart W=245 cm.
- Z: Dorse yuksekligi (0 = taban, H = tavan). Standart H=270 cm.

Aks ve Kantar Parametreleri (5 aksli TIR):
- payload_max_kg: 24000 kg
- tare_kg (bos dorse): 7200 kg, tare_cg_x_cm: 680 cm
- kingpin_x_cm: 160 cm, rear_bogie_x_cm: 1030 cm
- tractor_front_empty_kg: 4800 kg, tractor_drive_empty_kg: 3000 kg
- kingpin_to_front_ratio: 0.22 (kalan 0.78 tahrik dingiline aktarilir)
- Sert Karayollari kantar sinirlari:
  - Cekici on dingil: 5200 kg <= front <= 7500 kg
  - Cekici tahrik dingili: drive <= 11500 kg
  - Dorse uclu dingil toplami: bogie <= 24000 kg
  - Yanal (Y ekseni) agirlik merkezi sapmasi: |cg_y - W/2| <= 12 cm

## 3. Girdi Semasi (manifest.json)
{
  "scenario_id": "string",
  "freight_cost_per_truck_eur": 4200,
  "vehicle": {
    "name": "string",
    "length_cm": 1360, "width_cm": 245, "height_cm": 270,
    "payload_max_kg": 24000,
    "tare_kg": 7200, "tare_cg_x_cm": 680,
    "kingpin_x_cm": 160, "rear_bogie_x_cm": 1030,
    "tractor_front_empty_kg": 4800, "tractor_drive_empty_kg": 3000,
    "kingpin_to_front_ratio": 0.22,
    "limits_kg": { "front_min": 5200, "front_max": 7500, "drive_max": 11500, "bogie_max": 24000 },
    "max_lateral_cg_offset_cm": 12
  },
  "stops": [1, 2, 3],
  "items": [
    {
      "sku": "string", "name": "string",
      "length_cm": 120, "width_cm": 80, "height_cm": 100,
      "weight_kg": 420.5, "quantity": 4,
      "stop": 1,
      "rotatable_xy": true,
      "fragile": false,
      "max_stack_load_kg": 900.0,
      "incompatible_group": null
    }
  ]
}

## 4. Cikti Semasi (plan.json)
{
  "scenario_id": "string",
  "solver_name": "string",
  "runtime_ms": 1420,
  "trucks": [
    {
      "truck_index": 1,
      "placements": [
        {
          "instance_id": "SKU-001#1", "sku": "SKU-001", "stop": 1,
          "load_step": 1,
          "x": 0, "y": 0, "z": 0,
          "dx": 120, "dy": 80, "dz": 100,
          "weight_kg": 420.5
        }
      ]
    }
  ],
  "unplaced": []
}

## 5. Alti Sert Fizik Degismezi (0 Ihlal Sarti)
1. Sinir, Cakisma ve Tamlik: Manifestteki her urun adedi (quantity) eksiksiz yerlesmeli (unplaced bos), her kutu [0,L]x[0,W]x[0,H] icinde kalmali, rotatable_xy=false ise X-Y cevrilmemeli, hicbir iki kutu 3D cakismamali (tolerans 0.01 cm).
2. Yercekimi ve Taban Destegi: z > 0 olan her kutunun alt yuzeyinin en az %75'i dogrudan altindaki kutularin ust yuzeylerine (z_alt_ust == z, tolerans 0.01 cm) temas etmeli VE kutunun agirlik merkezi (x+dx/2, y+dy/2) temas eden destek alaninin X ve Y sinirlari icinde kalmali. Ayrica load_step sirasi fiziksel olarak yuklenebilir olmali (bir kutunun altindaki tum destek kutulari ondan once yuklenmis olmali).
3. Ezilme Yuku: fragile=true kutularin ustune hicbir kutu temas edemez. Diger her kutunun ust yuzeyine (dogrudan ve ust katmanlardan temas alani oraniyla yukaridan asagiya aktarilan) kumulatif yuk <= max_stack_load_kg olmali.
4. Aks Kantar ve Yanal Denge: Statik moment denklemiyle (kingpin_x_cm ve rear_bogie_x_cm arasi kaldirac; tum dorse darasi + yukler dahil) hesaplanan front_kg, drive_kg, bogie_kg ve |cg_y - W/2| degerleri vehicle.limits_kg ve max_lateral_cg_offset_cm sinirlarinda olmali; toplam yuk <= payload_max_kg olmali.
5. Coklu-Durak LIFO Erisilebilirligi: Daha erken inecek duraktaki (kucuk stop numarasi) hicbir kutu, daha gec inecek (buyuk stop numarasi) bir kutunun arkasinda veya altinda sikisamaz. Tanim: Bir kutunun arka kapiya (+X yonunde, Y ve Z iz dusumu kesisen) cikis koridorunda kendisinden buyuk stop degerli kutu bulunamaz; ustunde (+Z yonunde, X ve Y iz dusumu kesisen) kendisinden buyuk stop degerli kutu bulunamaz.
6. Uyumsuz Yuk Ayrimi: incompatible_group degeri null olmayan ve birbirinden farkli iki grup ayni TIR'a yerlestirilemez.

## 6. Calistirilabilir CLI Arayuzleri (Dil ve Ic Mimari Tamamen Serbest)
Her modul kendi klasorunde calistirilabilir (chmod +x) tek bir giris noktasi sunmalidir:
- ./evaluator/run --manifest <manifest.json> --plan <plan.json>
  -> stdout'a JSON skor + ihlal listesi yazar. Gecerli (0 ihlal): exit 0. Ihlal var: exit 1.
- ./solver/run --input <manifest.json> --output <plan.json> --time-limit-ms 3000
  -> verilen milisaniye siniri icinde plan.json uretir.
- ./scenarios/run_baseline --input <manifest.json> --output <plan.json>
  -> kiyaslama icin basit acgozlu referans plani uretir.
- ./export_ops/run_csv --input <dirty.csv> --output <manifest.json>
- ./export_ops/run_report --manifest <manifest.json> --plan <plan.json> --baseline <base.plan.json> --score <score.json> --out-dir <klasor>
