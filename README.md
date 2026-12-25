# Truck load planner: 3D packing with six hard physical invariants and a mutation-proven validator

**[Open the live tool](https://avpsychology.github.io/truck-load-planner/)**: type or paste a load, get a 3D plan with axle loads and a loading sheet. No account, no upload.

[![Opening of the live tool: three steps, an input line, and a sample load being packed into a trailer with live axle loads](docs/screenshot.jpg)](https://avpsychology.github.io/truck-load-planner/)

Plans how boxes go into a 13.60 m trailer so that the truck is not only full but also **loadable, unloadable and within its axle limits**. A C++ solver proposes; a separate evaluator that shares no code with it decides. The same engine runs in the browser with no server, no account and no upload.

To run it locally:

```bash
node web/build.mjs --serve      # then open http://localhost:4173
```

Node 18+ is all the web app needs: no packages to install, and the output is a static folder.

## The six invariants

A plan with a single violation scores 0. The rules live in [CONTRACT.md](CONTRACT.md).

| # | Invariant | What is actually checked |
|---|---|---|
| 1 | Bounds, overlap, completeness | Every box placed once, inside the trailer, no 3D intersection (0.01 cm tolerance) |
| 2 | Gravity and support | At least 75% of the base rests on boxes directly below, centre of gravity inside the contact area, supports loaded first |
| 3 | Crush load | Load is passed down through all layers by contact area; nothing may touch the top of a fragile box |
| 4 | Axle scale and lateral balance | Static moments about the kingpin, tare included: steer, drive, tri-axle, payload and lateral CG |
| 5 | LIFO stop access | No later-stop box blocks the exit corridor of, or sits above, an earlier-stop box |
| 6 | Incompatible cargo | Two different incompatibility groups never share a truck |

## Evidence

All numbers come from [FINAL_DEMO_REPORT.md](FINAL_DEMO_REPORT.md), including the unflattering ones.

**Mutation proof.** A test that has never failed proves little, so protections were removed on purpose to see whether a test notices.

- Evaluator: 6/6 whole rules, 24/24 single guards and 8/8 altered formulas caught ([details](evaluator/READY.md)).
- Fixes from the QA and audit rounds: **29/29** removed protections caught.

**Closed exam.** Six held-out scenarios, run once, with no tuning afterwards.

| Scenario | Boxes | Naive baseline | Solver | Proven minimum | Violations |
|---|---:|---:|---:|---:|---:|
| `held_01` furniture, appliances | 255 | 3 | 2 | 2 | 0 |
| `held_02` steel coils, plastics | 96 | 4 | 2 | 2 | 0 |
| `held_03` three-stop tight LIFO | 123 | 2 | 1 | 1 | 0 |
| `held_04` ceramics, cumulative crush | 224 | 3 | 1 | 1 | 0 |
| `held_05` chemicals and food, two stops | 600 | 5 | 3 | 3 | 0 |
| **`held_06` dense 40'HC cartons** | 570 | 2 | **2** | **1** | 0 |
| Total | 1,868 | 19 | 11 | 10 | **0** |

**Speed.** Validation and load ordering moved from all-pairs to a grid: 30,000 boxes went from 4.3 s to about 1.8 s, inside the 3 s limit.

### Where it falls short

- **`held_06` was not solved optimally.** The load fits one truck (a witness plan exists) at 90% fill. The solver stayed at two, no better than the baseline, and saved €0. It was reported as it came out.
- **The baseline is weak on purpose.** It is a first-fit planner with one product per row, not an experienced loader. Against it the exam shows €30,550 less freight; if the baseline used one truck fewer in each scenario, that shrinks to €12,600. Read the savings as relative to a simple reference.
- **Axle values are calculated from declared weights.** One exam truck sits at 23,996 of 24,000 kg. Weigh the truck.
- **Limits are inputs.** The defaults describe one 5-axle combination. National rules, axle spacing and your own vehicle's plates differ; set them in the manifest.

## How it works

```
CSV packing list ─► csv_manifest ─► manifest.json ─► solver (C++17) ─► plan.json ─► evaluator (Python)
                                                                          │              6 invariants, 0 or reject
                                                                          └─► forklift sheet, savings report
```

- **Solver** ([solver/](solver/)): builds blocks of equal boxes at candidate points, orders and mirrors load slabs to meet the axles, then empties trucks one by one by ruin-and-recreate search. Integer geometry, and a work budget instead of a clock, so equal input gives equal output.
- **Evaluator** ([evaluator/](evaluator/)): 560 lines of standard-library Python. Reads weights, stops and limits from the manifest and does not trust what the plan claims.
- **CSV import** ([export_ops/](export_ops/)): reads real-world Turkish lists (`1.200 kg`, `120,5`, mixed separators, total rows). No row disappears silently; each is accepted, flagged or rejected with its line number.

### The browser version

[web/src/engine](web/src/engine) is a dependency-free JavaScript port. The solver runs as four logical workers in four Web Workers. WebAssembly was the alternative; a port avoids a toolchain and a multi-megabyte Python runtime, at the price of having to prove it equal. `node web/test/run.mjs` does that against the original Python code:

- **Evaluator:** 415 plans, 391 of them deliberately broken, give the same result to the last digit. All 24 guards fire at least once.
- **CSV import:** 1,503 lists (3 samples, 1,500 generated) give the same items and the same messages.
- **Solver:** every development scenario reaches the proven minimum truck count, and the *Python* evaluator finds 0 violations.

The browser solver has moved on from the C++ one: it also weighs the axles after every stop, keeps an optional clearance, tilts goods that allow it, and packs dense cartons in walls. That puts `held_06` into one container, after the exam and with that load in view, so it is not an exam result. Its plans differ from those of the command line, and can differ between browsers, because `log` and `exp` differ in the last bit between math libraries; each is audited before it is shown. More in [web/README.md](web/README.md).

The page's content security policy only allows requests to its own origin, so an uploaded list stays on the machine. It can be installed and works offline after the first visit. The browser tool stops at 6,000 boxes; use the command line beyond that.

## Command line

Needs Python 3.9+ and a C++17 compiler; Node for the cockpit check.

```bash
mkdir -p audit_box && cp CONTRACT.md audit_box/01_CONTRACT.md   # once per clone, see below
./run_all_checks                 # 18 checks: unit, regression, dev scenarios, CSV-to-report pipeline
./solver/run --input manifest.json --output plan.json --time-limit-ms 3000
./evaluator/run --manifest manifest.json --plan plan.json
python3 export_ops/tests/mutasyon_kaniti.py      # reproduce the 29/29 mutation proof
```

One of the 18 checks compares `CONTRACT.md` with a frozen audit copy that is kept out of this repository. On a clone the copy above only lets the script start, so that one check proves nothing there; the other 17 are unaffected.

| Folder | Contents |
|---|---|
| `solver/` `evaluator/` `export_ops/` | Core engine, validator, CSV import and reports |
| `web/` | Static browser tool, its build and its equality tests |
| `scenarios/` | Development and held-out loads, witness plans, naive baseline, messy sample CSVs |
| `qa_probe/` | Fuzzers and reproduction cases behind the fixed findings |
| `ui_3d/` | Earlier local plan viewer |

## Deploy

`web/dist` works on any static host and under any sub-path. The live site is served from the `gh-pages` branch, which holds exactly that folder:

```bash
node web/build.mjs
export GIT_INDEX_FILE=$(mktemp -u)
git --work-tree=web/dist add -A -f .
git push origin "$(git commit-tree "$(git write-tree)" -p origin/gh-pages -m 'Publish web/dist'):refs/heads/gh-pages"
unset GIT_INDEX_FILE
```

The included [workflow](.github/workflows/pages.yml) tests, builds and publishes on every push instead, once the Pages source of the repository is set to GitHub Actions. For Cloudflare Pages, use build command `node web/build.mjs` and output directory `web/dist`.

## Türkçe özet

**[Canlı aracı aç](https://avpsychology.github.io/truck-load-planner/)**

Bu araç 13,60 m TIR için 3D yükleme planı üretir ve planı altı sert fizik kuralıyla denetler: sınır ve çakışma, taban desteği, ezilme yükü, aks kantarı ve yanal denge, durak sırasına göre LIFO erişimi, uyumsuz yük ayrımı. Çözücü ile denetleyici ortak kod kullanmaz; tek ihlal planı geçersiz kılar.

- Kapalı sınavda 6 senaryonun 6'sı 0 ihlalle geçti: 11 araç, basit referans 19, kanıtlı en az 10.
- `held_06` sınavda tek araca sığabildiği hâlde 2 araçta kaldı. Web aracı bu yükü sonradan tek konteynere sığdırıyor; komut satırı çözücüsü hâlâ 2 veriyor.
- Referans plan bilerek basittir; tasarruf rakamları deneyimli bir yükleme ekibine göre değildir.
- Sökülen 29 korumanın 29'u testlerce yakalandı.
- Web aracı tamamen tarayıcıda çalışır; yüklenen çeki listesi bilgisayardan çıkmaz. İlk ziyaretten sonra internetsiz de açılır. Sağ üstten TR seçilebilir.

Yerelde açmak için: `node web/build.mjs --serve`

## License

[MIT](LICENSE). three.js is bundled under its own [MIT license](ui_3d/vendor/THREE_LICENSE).
