# web

Static browser tool. No packages, no bundler, no server code.

```bash
node web/build.mjs            # writes web/dist
node web/build.mjs --serve    # same, then serves http://localhost:4173
node web/test/run.mjs         # equality with the Python engine; needs python3
node web/test/gear.mjs        # axle statics, vehicle limits; hand-worked numbers
node web/test/input.mjs       # typed lines, pasted blocks, rows, share link
node web/test/profiles.mjs    # every load in every vehicle, judged by the Python evaluator
node web/test/regress.mjs     # single box speed, van, axles on the way, tilting, clearance, dense cartons. One part: regress.mjs route "own kind"
node web/test/mutation.mjs    # removes protections of gear, reader, rows and link in a throw-away copy; a test must fail
node web/test/guards.mjs      # the same for the rules in regress.mjs and for the page; needs Chrome. One part: guards.mjs "route|height"
node web/test/browser.mjs     # the page itself in headless Chrome; build first. One part: flows "opening|phone"
```

`regress.mjs single` and `dense`, `browser.mjs speed` and the flow `fill up` measure time: run them with nothing else on the machine.

| Path | Role |
|---|---|
| `src/engine/solver.js` | Port of `solver/src`, extended (see Search) |
| `src/engine/walls.js` | Wall packer for dense loads of many boxes; proposes only, `solver.js` validates |
| `src/engine/evaluator.js` | Port of `evaluator/engine.py`, plus checks for optional fields the original does not have |
| `src/engine/csv.js` | Port of `export_ops/csv_manifest.py`, messages in TR and EN |
| `src/engine/baseline.js` | Port of `scenarios/run_baseline` |
| `src/engine/gear.js` | Running gear: 5-axle semi-trailer, 2-axle rigid truck, or unknown; fit of each row in the chosen vehicle; axles after every stop |
| `src/input/` | Reader for typed and pasted loads, the editable rows, the share link |
| `src/engine/worker.js`, `src/ui/engine-pool.js` | Four Web Workers and their conductor |
| `src/ui/` | Stage (three.js), controls, load list, vehicle register, details drawer, texts, samples and introduction, sharing, loading sheet |
| `src/ui/vehicles.js` | Vehicle profiles offered on the page |
| `src/pwa/` | Service worker template and its registration |
| `public/` | Icons and the picture for link previews |
| `presets.mjs` | Inputs of the three scenarios; plans are always computed live |

**First visit.** The page opens on the tool itself: an empty vehicle, the input line and common goods to tap. Samples and the introduction (`src/ui/intro.js`) wait behind one button, "Samples". The film in the introduction is not a recording: it drives the real 3D stage with the first sample, stays still under `prefers-reduced-motion`, and gives the visitor's own load back afterwards. Deleting the last row leaves an empty page. A shared link opens on its plan.

**The answer.** The headline says whether the load fits and in how many vehicles; below it stand volume, weight, free length at the door and loading metres of the truck in view. "By eye" is mentioned only where it would cost more vehicles. The rules are called met only when all cargo is on board and no axle goes over its limit on the way.

**Input.** Sizes may be typed with spaces, and goods such as "3 fridges" get typical figures, marked as typical. A bare number behind the size ("120x80x100 400") is asked about, never guessed. A row without a weight is planned by volume: the page and the sheet then say that weighbridge, axles and crush loads are not calculated.

**On the road.** `src/ui/road.js` adds up floor height, load space or cargo and anything on top, and states the height of the truck; the sheet uses the same function and settings. It passes no judgement on height limits, bridges or routes. Floor heights are typical figures per class and can be corrected on the panel. The same view removes the cargo stop by stop and weighs what is left. An axle over its limit after a stop is named on the main screen and on the sheet, with stop, axle and kilograms (`routeFaults` in `gear.js`). The six rules still judge the departing truck only. The solver avoids such plans where it can, but never adds a vehicle for it: `held_03` still goes over after its first stop. Stops can be named; names travel in the link and appear on the sheet.

**Search.** Every vehicle gets the same work per round, scaled down for loads under 60 boxes; a search that stops closing in is ended early. Work is counted in steps, not in time, so equal input gives equal output. Dense loads of 200 boxes and more also go through `walls.js`, which puts `held_06` into one container. Optional fields, all off by default: `tiltable` and `stack_same_sku_only` per item, `clearance_cm` per manifest, `obstacles_cm` per vehicle. A manifest without them is judged exactly as `engine.py` judges it.

**Languages.** The build writes `/` in English and `/tr/` in Turkish from one `index.html`, with the text already in the markup, plus `sitemap.xml`.

**Phone.** Up to 900 px the bar's children become cells of the page grid: load and input line on top, list, vehicle, CSV, share and sheet within reach of the thumb. Axle readings stand in one strip, each with its limit. A list row shows name, size and − / +; a tap opens the finer figures. One finger turns the truck and two zoom, inside the 3D view only; a phone on its side is too low for one screen, so there the page scrolls, also with a vertical swipe over the 3D view.

**Offline.** The build writes a web app manifest, icons and `sw.js` with a hash of all files as its version. After the first visit the page opens without a network. A new version waits until the visitor asks for it or closes the last tab.

**Share card.** The address and texts are in the head of `index.html`; `public/` holds the 1200x630 picture and the icons. Change the address there when hosting elsewhere.

**Axles.** A semi-trailer keeps the contract's kingpin equation. A 2-axle truck has its own: moments about the front axle give the rear reaction, the vertical balance gives the front. An own size has no known axle positions, so the page shows no axle load for it, only payload and the cargo's centre of gravity; every other rule still applies. Its empty weight can be typed; otherwise one usual for the payload counts in the lateral balance.

**Vehicle figures** for the van and the two rigid trucks are typical of their class, not of one plate. The van's wheel arches are solid obstacles: 135 cm apart, with an assumed 90 cm length and 30 cm height. Edit `src/ui/vehicles.js` to match your fleet.

**Sharing.** A link carries the rows and the vehicle after `#`, which browsers do not send to a server. The plan is computed again on opening. Links from earlier versions still open. On a phone, Share hands the plan in words and its link to the system's share sheet, or opens WhatsApp where a browser has none; on a desk it copies the link. The sheet opens as a print preview.

If a rule changes in the Python original, change it here too: the equality test fails until both agree.
