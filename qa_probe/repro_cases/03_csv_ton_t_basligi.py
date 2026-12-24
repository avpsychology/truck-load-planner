"""'Agirlik (t)' basligindaki ton birimi yok sayilir; 1,2 t -> 1,2 kg."""
from _ortak import *
B = "Kod;Boy;En;Yükseklik;%s;Adet;Durak%s\nA;120;80;100;%s;4;1%s\n"
kod, it, uy = csv_cevir(B % ("Brüt Ağırlık (ton)", "", "1,2", ""))
print("kontrol (ton):", kod, it[0]["weight_kg"])
kod, it, uy = csv_cevir(B % ("Brüt Ağırlık (t)", "", "1,2", ""))
print("(t): cikis", kod, "| weight_kg", it and it[0]["weight_kg"], "| uyarilar", uy)
bekle(bool(uy) or it[0]["weight_kg"] == 1200, "Agirlik (t) 1,2 -> 1200 kg olmali ya da uyari/ret")
kod, it, uy = csv_cevir(B % ("Ağırlık (kg)", ";Max İstif (t)", "100", ";1,5"))
print("istif (t): cikis", kod, "| max_stack_load_kg", it and it[0]["max_stack_load_kg"], "| uyarilar", uy)
bekle(bool(uy) or it[0]["max_stack_load_kg"] == 1500, "Max Istif (t) 1,5 -> 1500 kg olmali ya da uyari/ret")
bitir()
