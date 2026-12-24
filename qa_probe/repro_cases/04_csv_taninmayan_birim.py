"""Baslikta taninmayan birim (", lbs, ft, dm) sessizce cm/kg sayilir."""
from _ortak import *
kod, it, uy = csv_cevir('Kod;Boy (");En (");Yükseklik (");Ağırlık (kg);Adet;Durak\nA;48;40;50;400;4;1\n')
print('(") cikis', kod, "| boy", it and it[0]["length_cm"], "| uyarilar", uy)
bekle(bool(uy) or (it and it[0]["length_cm"] == 121.92), '48 inc -> 121,92 cm olmali ya da uyari/ret')
for birim in ("ft", "dm"):
    kod, it, uy = csv_cevir("Kod;Boy ({0});En ({0});Yükseklik ({0});Ağırlık;Adet;Durak\nA;12;8;8;100;4;1\n".format(birim))
    print("(%s) cikis" % birim, kod, "| boy", it and it[0]["length_cm"], "| uyarilar", uy)
    bekle(bool(uy), "taninmayan '%s' birimi uyari/ret uretmeli, cm sayilmamali" % birim)
kod, it, uy = csv_cevir("Kod;Boy;En;Yükseklik;Ağırlık (lbs);Adet;Durak\nA;120;80;100;1000;4;1\n")
print("(lbs) cikis", kod, "| weight_kg", it and it[0]["weight_kg"], "| uyarilar", uy)
bekle(bool(uy), "1000 lbs (453,6 kg) sessizce 1000 kg sayilmamali")
bitir()
