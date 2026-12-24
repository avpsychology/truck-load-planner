#!/usr/bin/env python3
"""Koruma sokme kaniti: her denetimi gecici kopyada boz, ilgili testin DUSTUGUNU goster.

Bir mutant ancak su kosulda "yakalandi" sayilir: ilgili *_fail testlerinin hepsi
AssertionError ile duser (import/calisma hatasi sayilmaz) VE *_ok testleri gecmeye devam eder.
Sonda tam paket degistirilmemis motorda bir kez calisir ve READY.md yazilir.
"""
import hashlib
import os
import re
import shutil
import subprocess
import sys
import tempfile

HERE = os.path.dirname(os.path.realpath(__file__))
FILES = ("engine.py", "run", "test_engine.py")
GUARD = re.compile(r"^( *)(if|elif) (.+):  # GUARD:(R\d)\.(\w+)$", re.M)
RESULT = re.compile(r"^(test_\w+) \(.*\) \.\.\. (ok|FAIL|ERROR)$", re.M)

FORMULAS = [  # (aciklama, eski, yeni, dusmesi gereken test)
    ("ust katman yuku asagi aktarilmaz", "transmitted = boxes[u].kg + loads[u]",
     "transmitted = boxes[u].kg", "test_crush_diamond"),
    ("temas alani orani yok sayilir", "transmitted * area / total_area",
     "transmitted / len(truck.contacts[u])", "test_crush_diamond"),
    ("yuk temas yerine taban alanina bolunur", "total_area = math.fsum(c[2] for c in truck.contacts[u])",
     "total_area = boxes[u].dx * boxes[u].dy", "test_crush_overhang"),
    ("dara momenti atlanir", "bogie = (tare_moment + load_moment)", "bogie = (load_moment)",
     "test_axle_empty"),
    ("kaldirac kolu kingpin yerine x=0'dan", "/ (xb - xk)\n", "/ xb\n", "test_axle_empty"),
    ("yuk momenti kutu merkezinden degil kosesinden", "b.kg * (b.x + b.dx / 2.0 - xk)",
     "b.kg * (b.x - xk)", "test_axle_two_boxes"),
    ("kingpin payi on/tahrik ters", "+ ratio * kingpin", "+ (1.0 - ratio) * kingpin",
     "test_axle_empty"),
    ("yanal sapmada dara atlanir", "abs(y_moment / gross)", "abs(y_moment / payload)",
     "test_axle_two_boxes"),
]


def run_tests(folder, names):
    p = subprocess.run([sys.executable, "-B", "test_engine.py", "-v"] + names, cwd=folder,
                       capture_output=True, text=True, timeout=120)
    return dict(RESULT.findall(p.stderr)), p


def mutant(source, names):
    with tempfile.TemporaryDirectory(dir=HERE, prefix=".mutant-") as d:
        for f in FILES:
            shutil.copy2(os.path.join(HERE, f), d)
        with open(os.path.join(d, "engine.py"), "w", encoding="utf-8") as fh:
            fh.write(source)
        return run_tests(d, names)[0]


def judge(results, must_fail, must_pass):
    return (bool(must_fail) and all(results.get(t) == "FAIL" for t in must_fail)
            and all(results.get(t) == "ok" for t in must_pass))


def replace_once(source, old, new):
    if source.count(old) != 1:
        raise SystemExit("mutasyon hedefi tekil degil: %r" % old)
    return source.replace(old, new)


def main():
    with open(os.path.join(HERE, "engine.py"), encoding="utf-8") as fh:
        source = fh.read()
    guards = list(GUARD.finditer(source))
    tags = len(re.findall(r"  # GUARD:R\d", source))
    if tags != len(guards) or {g.group(4) for g in guards} != {"R%d" % i for i in range(1, 7)}:
        raise SystemExit("GUARD etiketleri eksik ya da sokulemiyor")
    rows = []

    def record(kind, name, results, must_fail, must_pass):
        caught = judge(results, must_fail, must_pass)
        rows.append((kind, name, must_fail, len(must_pass), caught))
        print("%-10s %-46s %s" % (kind, name, "YAKALANDI" if caught else "KACTI %s" % results))

    for n in range(1, 7):
        rule = "R%d" % n
        checks = [g.group(5) for g in guards if g.group(4) == rule]
        src = replace_once(source, "    (%s, check_r%d),\n" % (rule, n), "")
        record("kural", rule + " tamami", mutant(src, ["Test" + rule]),
               ["test_%s_fail" % c for c in checks], ["test_%s_ok" % c for c in checks])
    for g in guards:
        indent, word, _cond, rule, check = g.groups()
        src = source[:g.start()] + "%s%s False:" % (indent, word) + source[g.end():]
        fail, ok = "test_%s_fail" % check, "test_%s_ok" % check
        record("koruma", "%s.%s" % (rule, check),
               mutant(src, ["Test%s.%s" % (rule, t) for t in (fail, ok)]), [fail], [ok])
    for label, old, new, test in FORMULAS:
        record("formul", label, mutant(replace_once(source, old, new), ["TestPhysics." + test]),
               [test], [])

    print("\nTam paket (degistirilmemis motor):")
    results, proc = run_tests(HERE, [])
    summary = " / ".join(proc.stderr.strip().splitlines()[-3::2])
    print(summary)
    leftovers = [f for f in os.listdir(HERE) if f.startswith((".mutant-", ".cli-"))]
    caught = sum(r[4] for r in rows)
    success = caught == len(rows) and proc.returncode == 0 and not leftovers

    def count(kind):
        return "%d/%d" % (sum(r[4] for r in rows if r[0] == kind),
                          sum(1 for r in rows if r[0] == kind))
    md = [
        "# evaluator: %s" % ("HAZIR" if success else "HAZIR DEGIL"), "",
        "```bash", "./evaluator/run --manifest <manifest.json> --plan <plan.json>", "```", "",
        "Cikis kodu: 0 = ihlal yok, 1 = en az bir ihlal, 2 = girdi okunamadi / sema disi.", "",
        "## Mutasyon kaniti", "",
        "- Sokulen kural: %s, sokulen tekil koruma: %s, bozulan formul: %s yakalandi."
        % (count("kural"), count("koruma"), count("formul")),
        "- Olcut: ilgili `_fail` testi AssertionError ile duser, `_ok` testi gecmeye devam eder.",
        "- Tam paket (degistirilmemis motor, en sonda 1 kez): %s" % summary,
        "- Gecici kopya kalintisi: %d" % len(leftovers),
        "- engine.py sha256: `%s`" % hashlib.sha256(source.encode()).hexdigest(),
        "- Yeniden uretmek icin: `python3 evaluator/mutation_proof.py`", "",
        "| Tur | Bozulan denetim | Dusen test | Sonuc |", "|---|---|---|---|",
    ]
    for kind, name, fails, _n, ok in rows:
        shown = "`%s`" % fails[0] if len(fails) == 1 else "%d `_fail` testinin tumu" % len(fails)
        md.append("| %s | %s | %s | %s |" % (kind, name, shown, "yakalandi" if ok else "KACTI"))
    md += [
        "", "## Sozlesmenin acik biraktigi noktalarda alinan kararlar", "",
        "- **Yanal sapma** dara dahil hesaplanir (degismez 4: \"tum dorse darasi + yukler dahil\"); "
        "dara Y merkezi semada olmadigi icin W/2 alinir. Yalniz yuke gore deger "
        "`cargo_only_lateral_cg_offset_cm` alaninda bilgi olarak verilir.",
        "- **total_score** (0-100, yuksek iyi): gecersiz plan 0; gecerli plan "
        "`100 * N_min / (N + p)`, `N_min` = hacim ve kapasitenin zorunlu kildigi en az TIR, "
        "`p = 0.5 * ort(yanal sapma / sinir)`. Az TIR her zaman kazanir, denge esitligi bozar.",
        "- **Arac veya manifest duzeyindeki ihlallerde** (aks, eksik adet) tek bir kutu suclu "
        "olmadigindan `instance_id` null olur; aks ihlalinde koordinat yukun agirlik merkezidir, "
        "eksik adette null'dur.", "",
    ]
    with open(os.path.join(HERE, "READY.md"), "w", encoding="utf-8") as fh:
        fh.write("\n".join(md))
    print("Mutant: %d/%d yakalandi, kalinti: %d -> %s"
          % (caught, len(rows), len(leftovers), "BASARILI" if success else "BASARISIZ"))
    return 0 if success else 1


if __name__ == "__main__":
    sys.exit(main())
