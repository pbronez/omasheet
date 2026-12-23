"""Writes long.omx: made-up orders, 20,000 rows and 16 columns, 5 of them computed."""
import pathlib, random
random.seed(1)
regions, items = ["North", "South", "East", "West"], ["Bolt", "Hinge", "Bracket", "Washer", "Spring", "Clamp"]
names = "Order Day Region Item Qty Price Discount Weight Shipping Returned Note Net Tax Total Kilos Change".split()
out = """// Made-up orders, to try a long sheet.
const TaxRate = 20%

sheet Orders

Day   : Date
Price : Currency[$USD; .2f]

Net    := Price * Qty * (1 - Discount)
Tax    := Net * TaxRate
Total  := Net + Tax + Shipping
Kilos  := Weight * Qty
Change := Qty - ([Qty; *-1] // 0)

"""
rows = [names, ["---"] * len(names)]
for i in range(20000):
    rows.append([f"A{i:05}", f"2025-{i % 12 + 1:02}-{i % 28 + 1:02}", random.choice(regions), random.choice(items),
        str(random.randint(1, 40)), f"{random.randint(100, 9900) / 100:.2f}", random.choice(["0", "0.05", "0.1"]),
        f"{random.randint(1, 500) / 100}", f"${random.randint(0, 1500) / 100:.2f}", random.choice(["yes", "no", "no", "no"]),
        random.choice(["", "", "gift", "call first"])] + ["*"] * 5)
out += "\n".join("| " + " | ".join(r) + " |" for r in rows) + "\n"
out += """
sheet Regions

| Region | Sales |
| ------ | ----- |
| North  | = Orders[; Region == 'North'].Total.sum() |
| South  | = Orders[; Region == 'South'].Total.sum() |
| East   | = Orders[; Region == 'East'].Total.sum() |
| West   | = Orders[; Region == 'West'].Total.sum() |

plot ByRegion
type: bar
data: Regions
"""
pathlib.Path(__file__).with_name("long.omx").write_text(out)
