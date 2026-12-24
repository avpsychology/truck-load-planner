"""Reference side of the parity test: runs the ORIGINAL Python evaluator, CSV parser and baseline. stdin/stdout JSON."""
import importlib.machinery
import importlib.util
import json
import os
import sys

sys.dont_write_bytecode = True
ROOT = os.path.abspath(os.path.join(os.path.dirname(os.path.realpath(__file__)), "..", ".."))
sys.path[:0] = [os.path.join(ROOT, "evaluator"), os.path.join(ROOT, "export_ops")]
import csv  # noqa: E402

import csv_manifest as cm  # noqa: E402
import engine  # noqa: E402

loader = importlib.machinery.SourceFileLoader("run_baseline", os.path.join(ROOT, "scenarios", "run_baseline"))
base = importlib.util.module_from_spec(importlib.util.spec_from_loader("run_baseline", loader))
loader.exec_module(base)


def ev(c):
    try:
        return engine.evaluate(c["manifest"], c["plan"])
    except engine.InputError as e:
        return {"input_error": str(e)}


def parse(c):
    d = cm.Donusturucu()
    try:
        d.cevir(c["text"])
    except (cm.OkumaHatasi, csv.Error) as e:
        return {"fatal": str(e)}
    return {"items": [i for _, i in d.kalemler], "infos": sorted(d.bilgiler, key=lambda x: x[0]),
            "warnings": sorted(d.uyarilar, key=lambda x: x[0] or 0), "errors": [[n, h] for n, _, h in d.hatalar],
            "rows": d.veri_satiri, "blank": d.bos_satir}


def rigid(c):
    """Two-axle truck, solved the other way round from gear.js: moments about the REAR axle, exact fractions, one box at a time."""
    from fractions import Fraction as F
    g, out = c["gear"], []
    for t in c["plan"]["trucks"]:
        front, rear = F(g["front_empty_kg"]), F(g["rear_empty_kg"])
        for p in t["placements"]:
            kg, arm = F(p["weight_kg"]), F(g["rear_axle_x_cm"]) - F(p["x"]) - F(p["dx"]) / 2
            share = kg * arm / (F(g["rear_axle_x_cm"]) - F(g["front_axle_x_cm"]))
            front, rear = front + share, rear + kg - share
        out.append([float(front), float(rear)])
    return out


req = json.load(sys.stdin)
json.dump({"evaluate": [ev(c) for c in req.get("evaluate", [])], "csv": [parse(c) for c in req.get("csv", [])],
           "baseline": [base.to_plan(m, base.pack(m)) for m in req.get("baseline", [])],
           "rigid": [rigid(c) for c in req.get("rigid", [])]}, sys.stdout)
