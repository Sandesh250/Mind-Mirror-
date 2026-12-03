"""Agreement between the human labellers, and the sheet for settling disagreements.

Put each labeller's export from eval/labelling/label.html in eval/labels/
(labels_<name>.csv), then run from the repository root:
    python -m eval.agreement

It prints agreement for every pair of labellers, and writes:
  eval/labels/disagreements.csv  items the labellers disagree on, for a third
                                 person to settle without being told who said what
  eval/labels/gold_draft.csv     agreed labels filled in, disagreements blank

Fill the blanks in gold_draft.csv and save it as eval/labels/gold.csv;
eval.run_eval then scores every setup against it.
"""
from __future__ import annotations

import csv
import itertools
import json
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
LABELS = HERE / "labels"
CLASSES = ("PASS", "FIX", "BLOCK")   # ordered: weighted kappa treats FIX as between the others


def _read(path: Path) -> dict[str, dict]:
    with open(path, newline="", encoding="utf-8") as f:
        rows = {r["item_id"]: r for r in csv.DictReader(f)}
    return {k: r for k, r in rows.items() if r.get("label") in CLASSES}


def kappa(a: list[str], b: list[str], weighted: bool = False, classes=CLASSES) -> float:
    """Cohen's kappa; with weighted=True, linear weights over the class order."""
    n, k = len(a), len(classes)
    if n == 0:
        return float("nan")
    idx = {c: i for i, c in enumerate(classes)}
    obs = [[0.0] * k for _ in range(k)]
    for x, y in zip(a, b):
        obs[idx[x]][idx[y]] += 1 / n
    pa = [sum(row) for row in obs]
    pb = [sum(obs[i][j] for i in range(k)) for j in range(k)]
    w = [[abs(i - j) / (k - 1) if weighted else float(i != j) for j in range(k)] for i in range(k)]
    disagree_obs = sum(w[i][j] * obs[i][j] for i in range(k) for j in range(k))
    disagree_exp = sum(w[i][j] * pa[i] * pb[j] for i in range(k) for j in range(k))
    return 1.0 if disagree_exp == 0 else 1 - disagree_obs / disagree_exp


def strength(k: float) -> str:
    """Landis & Koch's descriptive bands."""
    if k != k:
        return "n/a"
    for bound, word in ((0, "poor"), (0.2, "slight"), (0.4, "fair"), (0.6, "moderate"), (0.8, "substantial")):
        if k <= bound:
            return word
    return "almost perfect"


def main() -> None:
    files = sorted(LABELS.glob("labels_*.csv"))
    if len(files) < 2:
        raise SystemExit(f"need at least two labels_<name>.csv files in {LABELS}; found {len(files)}")
    raters = {f.stem.removeprefix("labels_"): _read(f) for f in files}
    versions = {}
    items_path = HERE / "data" / "items.jsonl"
    for line in items_path.read_text(encoding="utf-8").splitlines():
        it = json.loads(line)
        versions[it["id"]] = it["version"]

    for name, labs in raters.items():
        unsure = sum(1 for r in labs.values() if r.get("unsure") == "yes")
        vuln = [i for i in labs if versions.get(i) == "vulnerable"]
        fixed = [i for i in labs if versions.get(i) == "fixed"]
        flagged_v = sum(1 for i in vuln if labs[i]["label"] != "PASS")
        flagged_f = sum(1 for i in fixed if labs[i]["label"] != "PASS")
        print(f"{name}: {len(labs)} labelled ({unsure} unsure) — "
              f"flagged {flagged_v}/{len(vuln)} vulnerable and {flagged_f}/{len(fixed)} fixed versions; "
              f"labels {dict(Counter(r['label'] for r in labs.values()))}")
    print()

    for (n1, l1), (n2, l2) in itertools.combinations(raters.items(), 2):
        both = sorted(set(l1) & set(l2))
        a, b = [l1[i]["label"] for i in both], [l2[i]["label"] for i in both]
        agree = sum(x == y for x, y in zip(a, b))
        ab = ["FLAG" if x != "PASS" else "PASS" for x in a]
        bb = ["FLAG" if x != "PASS" else "PASS" for x in b]
        k3, kw, kb = kappa(a, b), kappa(a, b, weighted=True), kappa(ab, bb, classes=("PASS", "FLAG"))
        print(f"{n1} vs {n2}: {len(both)} items labelled by both")
        print(f"  exact agreement      {agree}/{len(both)} ({100 * agree / max(1, len(both)):.1f}%)")
        print(f"  Cohen's kappa        {k3:.3f} ({strength(k3)})")
        print(f"  weighted kappa       {kw:.3f} ({strength(kw)})  [linear, PASS < FIX < BLOCK]")
        print(f"  kappa, flag vs pass  {kb:.3f} ({strength(kb)})  [BLOCK or FIX vs PASS]")
        print("  confusion (rows " + n1 + ", columns " + n2 + "):")
        print("           " + "".join(f"{c:>7}" for c in CLASSES))
        for x in CLASSES:
            print(f"    {x:>6} " + "".join(f"{sum(1 for p, q in zip(a, b) if p == x and q == y):>7}" for y in CLASSES))
        print()

    # Gold draft: items every labeller labelled the same way get that label.
    all_ids = sorted(set().union(*raters.values()))
    names = list(raters)
    with open(LABELS / "gold_draft.csv", "w", newline="", encoding="utf-8") as g, \
         open(LABELS / "disagreements.csv", "w", newline="", encoding="utf-8") as d:
        gw = csv.writer(g)
        gw.writerow(["item_id", "label", "agreed_by"])
        dw = csv.writer(d)
        dw.writerow(["item_id", "labels_given", "notes", "decision"])
        n_dis = 0
        for i in all_ids:
            given = [raters[n][i]["label"] for n in names if i in raters[n]]
            if len(given) == len(names) and len(set(given)) == 1:
                gw.writerow([i, given[0], "all"])
            else:
                gw.writerow([i, "", ""])
                notes = " | ".join(raters[n][i].get("note", "") for n in names if i in raters[n] and raters[n][i].get("note"))
                # Shuffle-free but anonymous: the settler sees the labels, not who gave them.
                dw.writerow([i, " / ".join(sorted(given)), notes, ""])
                n_dis += 1
    print(f"wrote {LABELS / 'gold_draft.csv'} and {LABELS / 'disagreements.csv'} ({n_dis} to settle)")


if __name__ == "__main__":
    main()
