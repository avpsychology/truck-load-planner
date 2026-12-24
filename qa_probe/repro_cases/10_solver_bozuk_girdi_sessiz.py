"""Sema disi alanlar cozucude sessizce yorumlanir; evaluator ayni manifesti exit 2 ile reddeder."""
from _ortak import *
def dene(ad, it):
    m = manifest([it])
    kod, p, _ = coz(m)
    if p is None:
        print(ad, "| cozucu cikis", kod); bekle(kod != 0, ad); return
    ek, s = denetle(m, p)
    pl = [b for t in p["trucks"] for b in t["placements"]]
    print(ad, "| cozucu cikis", kod, "| kutu", len(pl), "| weight_kg", pl[0]["weight_kg"], "| azami z", max(b["z"] for b in pl),
          "| evaluator cikis", ek, s.get("error"))
    bekle(kod != 0, ad + ": cozucu reddetmeli")
dene("max_stack_load_kg=null (sinirsiz sayilir)", kalem("A", 120, 80, 60, 900, 40, max_stack_load_kg=None))
eksik = kalem("A", 120, 80, 60, 900, 40); del eksik["max_stack_load_kg"]
dene("max_stack_load_kg eksik (sinirsiz sayilir)", eksik)
dene('weight_kg="420,5" (420 okunur)', kalem("A", 100, 100, 100, "420,5", 3))
dene("quantity=2.5 (2 okunur)", kalem("A", 100, 100, 100, 100, 2.5))
eksik = kalem("A", 100, 100, 100, 100, 3); del eksik["weight_kg"]
dene("weight_kg eksik (0 kg sayilir)", eksik)
bitir()
