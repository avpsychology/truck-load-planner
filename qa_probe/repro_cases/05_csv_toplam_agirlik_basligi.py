"""'Agirlik Toplami' / 'Top. Agirlik' birim agirlik sanilir; toplam yuk adet kati kadar siser."""
from _ortak import *
for b in ("Toplam Ağırlık (kg)", "Ağırlık Toplamı (kg)", "Top. Ağırlık (kg)"):
    kod, it, uy = csv_cevir("Kod;Boy;En;Yükseklik;%s;Adet;Durak\nA;120;80;100;4000;10;1\n" % b)
    print(b, "| cikis", kod, "| weight_kg", it and it[0]["weight_kg"], "| uyarilar", uy)
    bekle(bool(uy), "%s: 4000 kg / 10 adet = 400 kg olmali ya da uyari/ret" % b)
bitir()
