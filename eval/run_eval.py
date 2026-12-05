"""Compare MindMirror's decision setups on the evaluation set.

Setups (each decides every item; see eval/README.md for the reasoning):
  scanner     the risk engine wired straight into CI
  rules       the decision matrix alone
  rl          the RL agent (Q-learning over the rule-matrix prior), fresh table
  llm_scan    Claude alone, given the scanner's findings (the app's default prompt)
  llm_code    Claude alone, given the findings and the source code
  full_scan   the whole pipeline (RL + LLM + arbiter + deployment window), llm_scan
  full_code   the whole pipeline with llm_code

Run from the repository root:
  python -m eval.run_eval --no-llm      # only the setups that never call the LLM (free, real results)
  python -m eval.run_eval --dry-run     # simulator instead of Claude: tests the harness, NOT results
  python -m eval.run_eval --estimate    # how many calls and roughly what they cost; spends nothing
  python -m eval.run_eval --yes         # call Claude and write results
"""
from __future__ import annotations

import argparse
import asyncio
import csv
import json
import math
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from . import common as C
from .common import config, llm_agent, rl_agent

SETUPS = ("scanner", "rules", "rl", "llm_scan", "llm_code", "full_scan", "full_code")
LLM_MODES = {"llm_scan": False, "llm_code": True}   # mode -> include the source code?
# USD per million tokens (input, output), first-party API list prices.
PRICES = {
    "claude-opus-5-5": (4.0, 20.0), "claude-opus-4-8": (5.0, 25.0), "claude-opus-5": (5.0, 25.0),
    "claude-sonnet-5-5": (2.0, 10.0), "claude-haiku-5-5": (0.10, 0.50),
}
ASSUMED_OUTPUT_TOKENS = 400  # rough guess for the estimate only; real usage is reported after a run


def _prompt_chars(a: dict, code: str | None) -> int:
    p = llm_agent._build_user_prompt(a["risk"], a["blast"], a["blame"], a["graph"],
                                     C.CONTEXT["branch"], C.CONTEXT["author"], code)
    return len(p) + len(llm_agent._SYSTEM_PROMPT)


def _cost(calls: list[dict]) -> float | None:
    total = 0.0
    for c in calls:
        price = PRICES.get(c.get("served_by", ""))
        if c.get("status") != "ok":
            continue
        if price is None:
            return None
        total += c["input_tokens"] / 1e6 * price[0] + c["output_tokens"] / 1e6 * price[1]
    return total


async def _run_llm(jobs: list[tuple], cache: C.LLMCache, simulate: bool, concurrency: int) -> dict:
    """jobs: (item_id, mode, repeat, analysis, code_or_None). Returns {(id, mode, r): call}."""
    sem = asyncio.Semaphore(concurrency)
    results: dict = {}
    done = 0

    async def one(job):
        nonlocal done
        item_id, mode, r, a, code = job
        key = cache.key(a, code, r)
        hit = None if simulate else cache.get(key)
        if hit:
            results[(item_id, mode, r)] = hit
        else:
            async with sem:
                call = await C.llm_call(a, code, simulate=simulate)
            call.update(key=key, item_id=item_id, mode=mode, repeat=r,
                        model=config.LLM_MODEL, effort=config.LLM_EFFORT,
                        at=datetime.now(timezone.utc).isoformat())
            if not simulate and call["status"] == "ok":
                cache.put(call)
            results[(item_id, mode, r)] = call
        done += 1
        if done % 20 == 0 or done == len(jobs):
            print(f"  LLM calls: {done}/{len(jobs)}", file=sys.stderr)

    await asyncio.gather(*(one(j) for j in jobs))
    return results


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--no-llm", action="store_true", help="only scanner, rules and rl: free, real results")
    mode.add_argument("--dry-run", action="store_true", help="use the simulator instead of Claude (tests the harness only)")
    mode.add_argument("--estimate", action="store_true", help="print the call count and a rough cost; spend nothing")
    mode.add_argument("--yes", action="store_true", help="call Claude (spends money) and write results")
    ap.add_argument("--repeats", type=int, default=1, help="LLM calls per item and mode (default 1)")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--limit", type=int, default=None, help="only the first N items (a cheap trial run)")
    ap.add_argument("--timeout", type=float, default=60.0, help="seconds per LLM request (default 60)")
    ap.add_argument("--out", type=Path, default=None, help="results directory")
    ap.add_argument("--cache", type=Path, default=C.HERE / "results" / "llm_cache.jsonl",
                    help="where LLM answers are cached (default eval/results/llm_cache.jsonl)")
    args = ap.parse_args()

    if args.yes and not config.LLM_ENABLED:
        raise SystemExit("No Claude credentials: set ANTHROPIC_API_KEY (or run `ant auth login` and set "
                         "LLM_ENABLED=true), or use --dry-run to test the harness.")
    config.LLM_TIMEOUT_SEC = args.timeout

    items = C.load_items()[: args.limit]
    gold = C.load_gold()
    truth = [1 if it["version"] == "vulnerable" else 0 for it in items]
    print(f"{len(items)} items ({sum(truth)} vulnerable, {len(truth) - sum(truth)} fixed); "
          f"human gold labels: {'yes' if gold else 'not yet'}", file=sys.stderr)

    # --- deterministic setups ---
    rows, analyses = [], {}
    for it in items:
        a = C.analyse(it["code"])
        analyses[it["id"]] = a
        t0 = time.perf_counter()
        rules = rl_agent.rule_action(a["risk"], a["blast"], a["blame"])
        rules_ms = (time.perf_counter() - t0) * 1000
        t0 = time.perf_counter()
        rl = C.rl_decision(a)
        rl_ms = (time.perf_counter() - t0) * 1000
        rows.append({
            "item_id": it["id"], "version": it["version"], "gold": (gold or {}).get(it["id"], ""),
            "risk_score": a["risk"]["risk_score"], "severity": a["risk"]["severity"],
            "findings": ";".join(sorted({v["id"].split(":")[0] for v in a["risk"]["vulnerabilities"]})),
            "scanner": C.scanner_action(a["risk"]), "scanner_ms": a["ms"],
            "rules": rules, "rules_ms": a["ms"] + rules_ms,
            "rl": rl["action"], "rl_ms": a["ms"] + rl_ms, "_rl": rl,
        })

    jobs = [(it["id"], m, r, analyses[it["id"]], it["code"] if with_code else None)
            for it in items for m, with_code in LLM_MODES.items() for r in range(args.repeats)]

    if args.estimate:
        cache = C.LLMCache(args.cache)
        todo = [j for j in jobs if not cache.get(cache.key(j[3], j[4], j[2]))]
        in_tok = sum(_prompt_chars(j[3], j[4]) for j in todo) / 3.5
        price = PRICES.get(config.LLM_MODEL)
        print(f"model {config.LLM_MODEL}, effort {config.LLM_EFFORT}: {len(jobs)} LLM calls, "
              f"{len(jobs) - len(todo)} already cached, {len(todo)} to make")
        print(f"rough input: {in_tok / 1e3:.0f}k tokens; output assumed {ASSUMED_OUTPUT_TOKENS} per call")
        if price:
            est = in_tok / 1e6 * price[0] + len(todo) * ASSUMED_OUTPUT_TOKENS / 1e6 * price[1]
            print(f"rough cost: ${est:.2f} (real usage is reported after the run)")
        return

    if args.no_llm:
        jobs = []
    cache = C.LLMCache(args.cache)
    print(f"running {len(jobs)} LLM calls ({'simulated' if args.dry_run else config.LLM_MODEL})", file=sys.stderr)
    calls = asyncio.run(_run_llm(jobs, cache, args.dry_run, args.concurrency))

    # --- LLM-based setups, repeat 0 is the headline ---
    for row in rows:
        a = analyses[row["item_id"]]
        for m in ([] if args.no_llm else LLM_MODES):
            call = calls[(row["item_id"], m, 0)]
            row[f"{m}_status"] = call["status"]
            row[f"{m}_served_by"] = call.get("served_by", "")
            ok = call["status"] in ("ok", "simulated")
            row[m] = call["action"] if ok else ""
            row[f"{m}_ms"] = a["ms"] + call["ms"]   # the prompt needs the scan first
            full = "full_" + m.split("_")[1]
            if ok:
                t0 = time.perf_counter()
                f = C.full_system(a, row["_rl"], C.as_decision(call))
                glue = (time.perf_counter() - t0) * 1000
                row[full], row[f"{full}_winner"] = f["action"], f["winner"]
                row[f"{full}_ms"] = row["rl_ms"] + call["ms"] + glue  # rl_ms includes the scan
            else:
                row[full], row[f"{full}_winner"], row[f"{full}_ms"] = "", "", math.nan
            if args.repeats > 1:
                reps = [calls[(row["item_id"], m, r)] for r in range(args.repeats)]
                classes = {C.ACTION_CLASS[c["action"]] for c in reps if c["status"] in ("ok", "simulated")}
                row[f"{m}_consistent"] = len(classes) == 1

    prefix = "dryrun-" if args.dry_run else "no-llm-" if args.no_llm else "run-"
    out = args.out or C.HERE / "results" / (prefix + datetime.now().strftime("%Y%m%d-%H%M"))
    out.mkdir(parents=True, exist_ok=True)
    _write(out, rows, calls, items, gold, args)
    print(f"wrote {out / 'summary.md'}", file=sys.stderr)


def _write(out: Path, rows: list[dict], calls: dict, items: list[dict], gold, args) -> None:
    dry = args.dry_run
    setups = SETUPS[:3] if args.no_llm else SETUPS
    fields = [k for k in rows[0] if not k.startswith("_")]
    for r in rows:
        for k in list(r):
            if k not in fields and not k.startswith("_"):
                fields.append(k)
    with open(out / "per_item.csv", "w", newline="", encoding="utf-8") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        for r in rows:
            w.writerow({k: (f"{v:.1f}" if isinstance(v, float) and not math.isnan(v) else v) for k, v in r.items()})
    if calls:
        with open(out / "llm_calls.jsonl", "w", encoding="utf-8") as f:
            for c in calls.values():
                f.write(json.dumps(c, ensure_ascii=False) + "\n")

    import anthropic
    lines = []
    if dry:
        lines += ["> **DRY RUN.** The `llm_*` and `full_*` rows use the scripted simulator, not Claude: "
                  "they only show that the harness works and are **not results**. The `scanner`, `rules` "
                  "and `rl` rows never call the LLM, so they are real measurements.", ""]
    all_calls = list(calls.values())
    statuses = {s: sum(1 for c in all_calls if c["status"] == s) for s in ("ok", "simulated", "refusal", "error")}
    fallbacks = sum(1 for c in all_calls if c.get("fallback_ran"))
    cost = None if (dry or args.no_llm) else _cost(all_calls)
    info = {
        "date": datetime.now(timezone.utc).isoformat(), "dry_run": dry,
        "model": "none (--no-llm)" if args.no_llm else "simulation" if dry else config.LLM_MODEL,
        "effort": config.LLM_EFFORT,
        "anthropic_sdk": anthropic.__version__, "items": len(rows), "repeats": args.repeats,
        "concurrency": args.concurrency, "context": C.CONTEXT, "llm_calls": statuses,
        "fallback_model_served": fallbacks,
        "input_tokens": sum(c.get("input_tokens", 0) for c in all_calls),
        "output_tokens": sum(c.get("output_tokens", 0) for c in all_calls),
        "cost_usd": cost, "dataset": "yikun-li/CleanVul (Python, score >= 3), see eval/data/manifest.csv",
    }
    (out / "run_info.json").write_text(json.dumps(info, indent=2), encoding="utf-8")

    lines += [f"# Evaluation results — {datetime.now().strftime('%Y-%m-%d %H:%M')}", "",
              f"- Items: {len(rows)} ({sum(1 for r in rows if r['version'] == 'vulnerable')} vulnerable, "
              f"{sum(1 for r in rows if r['version'] == 'fixed')} fixed) from CleanVul",
              (f"- LLM: not called (--no-llm); only the setups that never use it are shown"
               if args.no_llm else
               f"- LLM: {info['model']}, effort {config.LLM_EFFORT}; calls {statuses}; "
               f"served by a fallback model: {fallbacks}"),
              f"- Tokens: {info['input_tokens']:,} in / {info['output_tokens']:,} out"
              + (f"; cost ${cost:.2f}" if cost is not None else ""),
              f"- Context for every item: branch `{C.CONTEXT['branch']}`, author with no history, "
              f"{C.CONTEXT['hours_to_deadline']} h to deadline", ""]

    def preds(setup):
        keep = [i for i, r in enumerate(rows) if r.get(setup)]
        return keep, [C.ACTION_CLASS[rows[i][setup]] for i in keep]

    truth = [1 if r["version"] == "vulnerable" else 0 for r in rows]
    lines += ["## Against the dataset (vulnerable version should not ship as-is)", "",
              "| Setup | n | Accuracy (95% CI) | Dangerous let through (95% CI) | Clean blocked (95% CI) "
              "| Clean flagged | Median ms | p90 ms |",
              "|---|---|---|---|---|---|---|---|"]
    correct_by_setup = {}
    for s in setups:
        keep, p = preds(s)
        if not keep:
            lines.append(f"| {s} | 0 | — | — | — | — | — | — |")
            continue
        sc = C.binary_scores(p, [truth[i] for i in keep])
        correct_by_setup[s] = dict(zip(keep, sc["correct"]))
        lat = C.latency([rows[i][f"{s}_ms"] for i in keep if not math.isnan(rows[i][f"{s}_ms"])])
        lines.append(f"| {s} | {sc['n']} | {C.pct(sc['accuracy'])} ({C.ci(sc['accuracy_ci'])}) "
                     f"| {C.pct(sc['let_through'])} ({C.ci(sc['let_through_ci'])}) "
                     f"| {C.pct(sc['clean_blocked'])} ({C.ci(sc['clean_blocked_ci'])}) "
                     f"| {C.pct(sc['clean_flagged'])} | {lat['median']:.0f} | {lat['p90']:.0f} |")
    lines += ["", "Dangerous let through: vulnerable versions the setup lets ship (PASS, STAGED_DEPLOY, "
              "NEGOTIATE_WINDOW). Clean blocked: fixed versions it blocks. Clean flagged: fixed versions it "
              "blocks or holds for a fix.", ""]

    if gold:
        lines += ["## Against the human labels (three classes)", "",
                  "| Setup | n | Accuracy (95% CI) | Macro F1 | Dangerous let through | Clean blocked |",
                  "|---|---|---|---|---|---|"]
        for s in setups:
            keep, p = preds(s)
            keep2 = [k for k, i in enumerate(keep) if rows[i]["gold"]]
            if not keep2:
                continue
            g = C.gold_scores([p[k] for k in keep2], [rows[keep[k]]["gold"] for k in keep2])
            lines.append(f"| {s} | {g['n']} | {C.pct(g['accuracy'])} ({C.ci(g['accuracy_ci'])}) "
                         f"| {g['macro_f1']:.2f} | {C.pct(g['let_through'])} | {C.pct(g['clean_blocked'])} |")
        lines.append("")

    if not args.no_llm:
        lines += ["## Does the full system beat each alternative? (exact McNemar, dataset truth)", "",
                  "| Comparison | Only the first right | Only the second right | p |", "|---|---|---|---|"]
    for full in ([] if args.no_llm else ("full_code", "full_scan")):
        for other in SETUPS:
            if other == full or full not in correct_by_setup or other not in correct_by_setup:
                continue
            both = sorted(set(correct_by_setup[full]) & set(correct_by_setup[other]))
            t = C.mcnemar_exact([correct_by_setup[full][i] for i in both], [correct_by_setup[other][i] for i in both])
            lines.append(f"| {full} vs {other} | {t['a_only']} | {t['b_only']} | {t['p']:.3f} |")
    lines.append("")

    if args.repeats > 1:
        lines += ["## LLM self-consistency", ""]
        for m in LLM_MODES:
            vals = [r[f"{m}_consistent"] for r in rows if f"{m}_consistent" in r]
            lines.append(f"- {m}: same class in all {args.repeats} repeats for {C.pct(sum(vals) / len(vals))} of items")
        lines.append("")

    scanner_hits = sum(1 for r in rows if r["findings"])
    lines += ["## Scanner coverage", "",
              f"The risk engine reported at least one finding on {scanner_hits} of {len(rows)} items "
              f"({sum(1 for r in rows if r['findings'] and r['version'] == 'vulnerable')} vulnerable, "
              f"{sum(1 for r in rows if r['findings'] and r['version'] == 'fixed')} fixed).", ""]
    (out / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
