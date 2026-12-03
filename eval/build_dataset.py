"""Build the evaluation set from CleanVul's Python vulnerability-fix pairs.

CleanVul (Li et al., arXiv:2411.17274) pairs each function changed by a
vulnerability-fixing commit with its version before and after the fix, and
scores how likely the change really fixes a vulnerability (0-4). We use the
authors' recommended high-confidence subset (score >= 3), Python only.

Functions whose code cites an advisory (CVE, GHSA, bpo) or tags the fix
with a SECURITY comment are left out, since the comment gives the answer.

Each sampled commit contributes ONE function in ONE version — the vulnerable
version (before the fix) or the fixed version (after) — so the set holds no
near-duplicate pairs a labeller could diff against each other. The version
gives an objective ground truth: vulnerable code should not ship as-is.

Run from the repository root:
    python -m eval.build_dataset            # writes eval/data and eval/labelling
    python -m eval.build_dataset --stats    # only report how many functions qualify
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import json
import random
import re
import sys
import urllib.parse
import urllib.request
from collections import Counter
from pathlib import Path

HERE = Path(__file__).resolve().parent
CACHE = HERE / ".cache"
DATA = HERE / "data"

DATASET = "yikun-li/CleanVul"
REVISION = "74b2fda1c51eea0f99987df6924ca60c6e9f92d2"  # revision the committed sample came from
# The Hugging Face dataset viewer filters the rows server-side: Python, score >= 3.
FILTER_URL = "https://datasets-server.huggingface.co/filter"
WHERE = "\"extension\"='py' AND \"vulnerability_score\">=3"

MIN_LINES, MAX_LINES = 6, 60   # short enough for a person to read carefully
PER_REPO_CAP = 2               # keep one project from dominating
# A comment citing an advisory or tagging the fix gives the answer away.
ADVISORY = re.compile(r"\bCVE-\d{4}-\d+|\bGHSA-[0-9a-z]{4}-|\bbpo-\d+|#\s*SECURITY\b", re.I)
DEFAULT_N = 160
SEED = 2027


def _get_json(url: str) -> dict:
    with urllib.request.urlopen(url, timeout=120) as r:
        return json.load(r)


def _rows() -> list[dict]:
    """CleanVul's Python rows with score >= 3, fetched once and cached."""
    CACHE.mkdir(exist_ok=True)
    cache = CACHE / "cleanvul-python-score3plus.json"
    if not cache.exists():
        current = _get_json(f"https://huggingface.co/api/datasets/{DATASET}").get("sha")
        if current != REVISION:
            print(f"warning: {DATASET} is now at revision {current}, not {REVISION}; "
                  "a new sample may differ from the committed one", file=sys.stderr)
        rows, offset, total = [], 0, None
        while total is None or offset < total:
            query = urllib.parse.urlencode({
                "dataset": DATASET, "config": "default", "split": "train",
                "where": WHERE, "offset": offset, "length": 100,
            })
            page = _get_json(f"{FILTER_URL}?{query}")
            total = page["num_rows_total"]
            rows += [r["row"] for r in page["rows"]]
            offset += 100
            print(f"fetched {len(rows)}/{total} rows", file=sys.stderr)
        cache.write_text(json.dumps({"revision": current, "rows": rows}), encoding="utf-8")
    return json.loads(cache.read_text(encoding="utf-8"))["rows"]


def _lines(code: str) -> int:
    return len(code.strip("\n").splitlines())


def _norm(code: str) -> str:
    return re.sub(r"\s+", " ", code).strip()


def _repo(commit_url: str) -> str:
    m = re.match(r"https?://github\.com/([^/]+/[^/]+)/commit/", commit_url or "")
    return m.group(1) if m else (commit_url or "unknown")


def eligible() -> tuple[list[dict], Counter]:
    """Python, non-test functions whose two versions really differ and fit
    the length limits. Returns (rows, reasons-for-rejection)."""
    out, rejected = [], Counter()
    for row in _rows():
        if (row.get("extension") or "").lower() != "py":
            rejected["not python"] += 1
            continue
        if str(row.get("is_test", "")).strip().lower() in {"true", "1"}:
            rejected["test code"] += 1
            continue
        before, after = row.get("func_before") or "", row.get("func_after") or ""
        if not before.strip() or not after.strip():
            rejected["missing a version"] += 1
            continue
        if _norm(before) == _norm(after):
            rejected["whitespace-only change"] += 1
            continue
        if not all(MIN_LINES <= _lines(c) <= MAX_LINES for c in (before, after)):
            rejected[f"outside {MIN_LINES}-{MAX_LINES} lines"] += 1
            continue
        if ADVISORY.search(before) or ADVISORY.search(after):
            rejected["code cites an advisory or tags the fix"] += 1
            continue
        out.append(row)
    return out, rejected


def sample(rows: list[dict], n: int, seed: int) -> list[dict]:
    rng = random.Random(seed)
    by_commit: dict[str, list[dict]] = {}
    for row in rows:
        by_commit.setdefault(row["commit_url"], []).append(row)
    commits = sorted(by_commit)
    rng.shuffle(commits)

    picked, per_repo = [], Counter()
    for url in commits:
        repo = _repo(url)
        if per_repo[repo] >= PER_REPO_CAP:
            continue
        candidates = sorted(by_commit[url], key=lambda r: (r["file_name"], r["func_before"]))
        picked.append(rng.choice(candidates))
        per_repo[repo] += 1
        if len(picked) == n:
            break
    if len(picked) < n:
        raise SystemExit(f"only {len(picked)} commits qualify; asked for {n}")

    versions = ["vulnerable"] * (n // 2) + ["fixed"] * (n - n // 2)
    rng.shuffle(versions)

    items = []
    for i, (row, version) in enumerate(zip(picked, versions), start=1):
        code = row["func_before"] if version == "vulnerable" else row["func_after"]
        items.append({
            "id": f"MM-{i:03d}",
            "version": version,                      # ground truth: vulnerable must not ship as-is
            "code": code.strip("\n") + "\n",
            "repo": _repo(row["commit_url"]),
            "file": row["file_name"],
            "commit_url": row["commit_url"],
            "cve_id": row.get("cve_id") or None,
            "cwe_id": row.get("cwe_id") or None,
            "cleanvul_score": int(float(row["vulnerability_score"])),
            "lines": _lines(code),
            "sha256_before": hashlib.sha256(row["func_before"].encode()).hexdigest()[:16],
            "sha256_after": hashlib.sha256(row["func_after"].encode()).hexdigest()[:16],
        })
    return items


def write(items: list[dict]) -> None:
    DATA.mkdir(exist_ok=True)
    with open(DATA / "items.jsonl", "w", encoding="utf-8") as f:
        for it in items:
            f.write(json.dumps(it, ensure_ascii=False) + "\n")
    fields = [k for k in items[0] if k != "code"]
    with open(DATA / "manifest.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields)
        w.writeheader()
        for it in items:
            w.writerow({k: it[k] for k in fields})
    from .labelling_page import write_page
    write_page(items)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--n", type=int, default=DEFAULT_N, help=f"items to sample (default {DEFAULT_N})")
    ap.add_argument("--seed", type=int, default=SEED)
    ap.add_argument("--stats", action="store_true", help="report eligibility only")
    args = ap.parse_args()

    rows, rejected = eligible()
    commits = {r["commit_url"] for r in rows}
    repos = {_repo(r["commit_url"]) for r in rows}
    print(f"eligible functions: {len(rows)} from {len(commits)} commits in {len(repos)} repositories")
    for reason, count in rejected.most_common():
        print(f"  rejected ({reason}): {count}")
    if args.stats:
        return

    items = sample(rows, args.n, args.seed)
    write(items)
    v = Counter(it["version"] for it in items)
    print(f"wrote {len(items)} items ({v['vulnerable']} vulnerable, {v['fixed']} fixed) "
          f"from {len({it['repo'] for it in items})} repositories to {DATA.relative_to(HERE.parent)}/")


if __name__ == "__main__":
    main()
