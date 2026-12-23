#!/usr/bin/env python3
"""Made-up test data: make_samples.py FOLDER. The same every time."""
import random
import sys

folder = sys.argv[1]
r = random.Random(33)
SITES = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Ginkgo", "Hazel"]
KINDS = ["bolt", "nut", "washer", "bracket", "hinge", "spring"]


def orders(n):
    out = ["sheet Orders", "", "Net := Qty * Price", "Tax := Net * TaxRate", "Total := Net + Tax", ""]
    cols = ["Id", "Site", "Item", "Qty", "Price", "Net", "Tax", "Total", "Weight", "Ratio", "Score", "Batch", "Note"]
    out.append("| " + " | ".join(cols) + " |")
    out.append("| " + " | ".join("-" * len(c) for c in cols) + " |")
    for i in range(n):
        weight = r.uniform(0.1, 90)
        ratio = "= [*-1; *] / 90" if i % 10 == 0 else f"{r.uniform(0, 1):.4f}"
        out.append("| " + " | ".join([
            str(1000 + i), r.choice(SITES), r.choice(KINDS), str(r.randint(1, 500)), f"{r.uniform(0.05, 40):.2f}",
            "*", "*", "*", f"{weight:.3f}", ratio, str(r.randint(0, 100)), f"B{i // 50:04d}",
            f"made up {r.randint(1, 9999)}"]) + " |")
    return out


def summary():
    out = ["", "sheet BySite", "", "Count := Orders[; Site == Name].Id.count()",
           "Total := Orders[; Site == Name].Total.sum()", "", "| Name | Count | Total |", "| ---- | ----- | ----- |"]
    out += [f"| {s} | * | * |" for s in SITES]
    return out + ["", "plot Sites", "type: bar", "data: BySite", "x: Name", "y: Total", ""]


for name, n in (("sample.omx", 40), ("big20k.omx", 20000)):
    text = "// Made-up data for a prototype.\n\nconst TaxRate = 0.2\n\n" + "\n".join(orders(n) + summary())
    open(f"{folder}/{name}", "w").write(text)
