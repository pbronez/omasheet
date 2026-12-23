#!/usr/bin/env python3
"""Makes the file the prototypes are timed on: 20,000 rows and 11 columns of
made-up data. It is the same every time.

    python3 apple/make-test-file.py big.omx
"""
import random
import sys

random.seed(7)
CATEGORIES = ["Rent", "Food", "Transport", "Energy", "Leisure", "Travel"]
REGIONS = ["North", "South", "East", "West"]

out = """// Made-up data for the frontend prototypes.

sheet Ledger

Amount : Currency[$USD; .2f]

| Quantity | Category | Item | Amount | Region | Note | Score | Batch | Weight | Code | Total |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
"""
for i in range(20_000):
    # The order of the random calls decides the data.
    out += (
        f"| {random.randint(1, 99)} | {random.choice(CATEGORIES)} | Item {i}"
        f" | {random.randint(100, 99999) / 100:.2f} | {random.choice(REGIONS)}"
        f" | note {random.randint(1, 999)} | {random.random():.3f} | {i // 50}"
        f" | {random.randint(1, 500) / 10} | C{random.randint(1000, 9999)} | * |\n"
    )
out += """
Total := Quantity * Amount

sheet Spend

Amount : Currency[$USD; .0f]

| Category | Amount |
| --- | --- |
"""
for category, amount in zip(CATEGORIES, [1200, 450, 180, 130, 240, 310]):
    out += f"| {category} | {amount} |\n"
out += """
plot Spending
type: bar
data: Spend
title: Spending by category
"""
with open(sys.argv[1], "w") as file:
    file.write(out)
