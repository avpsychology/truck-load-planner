"""Ayni agirlik sutununda 0.850 -> 0,85 kg ama 1.250 -> 1250 kg; uyari yok."""
from _ortak import *
kod, it, uy = csv_cevir("Kod;Boy;En;Yükseklik;Ağırlık (kg);Adet;Durak\nA;40;30;20;0.850;4;1\nB;40;30;20;1.250;4;1\n")
print("cikis", kod, "| agirliklar", [(i["sku"], i["weight_kg"]) for i in it], "| uyarilar", uy)
bekle(any("1.250" in u for u in uy) or [i["weight_kg"] for i in it] == [0.85, 1.25],
      "0.850 sutunun noktali ondalik oldugunu kanitlar; 1.250 ya 1,25 okunmali ya da uyari vermeli")
bitir()
