"""Olumsuz anlamli baslik ters okunur: Dondurulmesin=Evet -> rotatable_xy=true; Kirilgan Degil=Evet -> fragile=true."""
from _ortak import *
for b, alan, dogru in (("Döndürülemez", "rotatable_xy", False), ("Döndürülmesin", "rotatable_xy", False),
                       ("Kırılgan Değil", "fragile", False)):
    kod, it, uy = csv_cevir("Kod;Boy;En;Yükseklik;Ağırlık;Adet;Durak;%s\nA;120;80;100;40;1;1;Evet\n" % b)
    print(b, "= Evet | cikis", kod, "|", alan, it and it[0][alan], "| uyarilar", uy)
    bekle(bool(uy) or it[0][alan] is dogru, "%s=Evet -> %s=%s olmali ya da uyari/ret" % (b, alan, dogru))
bitir()
