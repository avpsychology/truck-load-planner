# web

Static browser tool. No packages, no bundler, no server code.

```bash
node web/build.mjs            # writes web/dist
node web/build.mjs --serve    # same, then serves http://localhost:4173
node web/test/run.mjs         # equality with the Python engine; needs python3
node web/test/gear.mjs        # axle statics, vehicle limits; hand-worked numbers
node web/test/input.mjs       # typed lines, pasted blocks, rows, share link
node web/test/profiles.mjs    # every load in every vehicle, judged by the Python evaluator
node web/test/mutation.mjs    # removes each new protection in a throw-away copy; a test must fail
node web/test/browser.mjs     # the page itself in headless Chrome; build first. One part: flows "opening|phone"
```

| Path | Role |
|---|---|
| `src/engine/solver.js` | Port of `solver/src` |
| `src/engine/evaluator.js` | Port of `evaluator/engine.py` |
| `src/engine/csv.js` | Port of `export_ops/csv_manifest.py`, messages in TR and EN |
| `src/engine/baseline.js` | Port of `scenarios/run_baseline` |
| `src/engine/gear.js` | Running gear: 5-axle semi-trailer, 2-axle rigid truck, or unknown; fit of each row in the chosen vehicle |
| `src/input/` | Reader for typed and pasted loads, the editable rows, the share link |
| `src/engine/worker.js`, `src/ui/engine-pool.js` | Four Web Workers and their conductor |
| `src/ui/` | Opening, stage (three.js), controls, load list, vehicle register, details drawer, texts, loading sheet |
| `src/ui/vehicles.js` | Vehicle profiles offered on the page, and the search budget for each |
| `public/` | Icons and the picture for link previews |
| `presets.mjs` | Inputs of the three scenarios; plans are always computed live |

**First visit.** An opening (`src/ui/intro.js`) says what the tool does, shows the three steps and offers the ways in: an own line, a pasted table, a CSV, the "how many boxes fit" example, or skip. The film beside it is not a recording: it drives the real 3D stage with the first sample. It pauses, replays from any step and stays still under `prefers-reduced-motion`. Leaving it sets `mm.intro` in this browser; "How it works" (`?` on a phone) brings it back and returns the visitor's own load afterwards. A shared link opens on its plan, without the opening.

**On the road.** `src/ui/road.js` adds up floor height, load space or cargo and anything on top, and states the height of the truck. It passes no judgement on limits, bridges or routes. Floor heights are typical figures per class and can be corrected on the panel. The same view removes the cargo stop by stop and weighs what is left with `weighAt`, so an axle that goes over its limit after the first delivery shows up. These states are shown only: neither the solver nor the six rules judge them. Stops can be named; names travel in the link and appear on the sheet.

**Languages.** The build writes `/` in English and `/tr/` in Turkish from one `index.html`, with the text already in the markup, plus `sitemap.xml`.

**Phone.** Up to 900 px the bar's children become cells of the page grid: load and input line on top, list, vehicle, CSV, link and sheet within reach of the thumb. One finger turns the truck and two zoom, inside the 3D view only; a phone on its side is too low for one screen, so there the page scrolls, also with a vertical swipe over the 3D view.

**Share card.** The address and texts are in the head of `index.html`; `public/` holds the 1200x630 picture and the icons. Change the address there when hosting elsewhere.

**Axles.** A semi-trailer keeps the contract's kingpin equation. A 2-axle truck has its own: moments about the front axle give the rear reaction, the vertical balance gives the front. An own size has no known axle positions, so the page shows no axle load for it, only payload and the cargo's centre of gravity; every other rule still applies.

**Vehicle figures** for the van and the two rigid trucks are typical of their class, not of one plate. Wheel arches in the van are not modelled. Edit `src/ui/vehicles.js` to match your fleet.

**Sharing.** A link carries the rows and the vehicle after `#`, which browsers do not send to a server. The plan is computed again on opening.

If a rule changes in the Python or C++ original, change it here too: the equality test fails until both agree.
