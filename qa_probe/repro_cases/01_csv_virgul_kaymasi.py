"""Virgul ayiricili satirda tirnaksiz 420,5 -> sonraki tum sutunlar bir saga kayar; son sutun bossa fark edilmez."""
from _ortak import *
kod, it, uy = csv_cevir("Kod,Boy,En,Yükseklik,Ağırlık,Adet,Durak,Uyumsuz Grup\nA,120,80,100,420,5,4,1,\n")
print("cikis", kod, "| items", it, "| uyarilar", uy)
bekle(kod != 0 or bool(uy), "9 hucreli satir (8 baslik) reddedilmeli ya da uyari vermeli; 420,5 kg x 4 adet durak 1 idi")
bitir()
