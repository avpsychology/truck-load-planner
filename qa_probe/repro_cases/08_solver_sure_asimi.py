"""20.000 ve 30.000 kucuk koli, --time-limit-ms 3000: surec suresi siniri asar."""
from _ortak import *
for adet in (500, 1000, 1500):
    m = manifest([kalem("S%d" % i, 20 + i % 7, 15 + i % 5, 10 + i % 6, 1, adet, stop=1 + i % 3) for i in range(20)])
    kod, p, ms = coz(m)
    print(adet * 20, "koli | cikis", kod, "| duvar saati %.0f ms | plan.runtime_ms %s" % (ms, p and p["runtime_ms"]))
    bekle(ms <= 3000, "%d koli 3000 ms icinde bitmeli" % (adet * 20))
bitir()
