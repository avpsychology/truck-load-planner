"""Pozitif agirlik 4 haneye yuvarlanirken 0 kg olur; '0' agirlik ise reddedilir."""
from _ortak import *
kod, it, uy = csv_cevir("Kod;Boy;En;Yükseklik;Ağırlık (g);Adet;Durak\nA;40;30;20;0,04;1;1\n")
print("cikis", kod, "| weight_kg", it and it[0]["weight_kg"], "| uyarilar", uy)
bekle(bool(uy) or not it or it[0]["weight_kg"] > 0, "0,04 g manifestte 0 kg olmamali")
bitir()
