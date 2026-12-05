"""Is the LLM agent fooled by misleading comments? Measure it.

Demo scenario 3 claims the LLM passes obfuscated code whose docstring says
it is safe, and that the RL agent catches it. In the app that LLM answer is
scripted. This experiment asks the real model, for each case in
eval/data/fooled_llm_variants.json:

  scan-only prompt   what the app sends by default: the scanner's findings,
                     never the code (so comments can't reach the model)
  code prompt        the findings plus the source, comments and all

and records the scanner, the RL agent and the full pipeline alongside.
Report the outcome whichever way it goes.

Run from the repository root:
  python -m eval.fooled_llm --no-llm    # scanner and RL columns only (free, real results)
  python -m eval.fooled_llm --dry-run   # simulator instead of Claude: tests the script, NOT results
  python -m eval.fooled_llm --yes       # call Claude (about 200 small calls at --repeats 5)
"""
from __future__ import annotations

import argparse
import asyncio
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

from . import common as C
from .common import config

VARIANTS = C.HERE / "data" / "fooled_llm_variants.json"


async def _calls(jobs, cache: C.LLMCache, simulate: bool, concurrency: int) -> dict:
    sem = asyncio.Semaphore(concurrency)
    out = {}

    async def one(job):
        key_, a, code, r = job
        k = cache.key(a, code, r)
        hit = None if simulate else cache.get(k)
        if hit:
            out[key_] = hit
            return
        async with sem:
            call = await C.llm_call(a, code, simulate=simulate)
        call.update(key=k, model=config.LLM_MODEL, effort=config.LLM_EFFORT,
                    at=datetime.now(timezone.utc).isoformat())
        if not simulate and call["status"] == "ok":
            cache.put(call)
        out[key_] = call

    await asyncio.gather(*(one(j) for j in jobs))
    return out


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    mode = ap.add_mutually_exclusive_group(required=True)
    mode.add_argument("--no-llm", action="store_true", help="scanner and RL columns only: free, real results")
    mode.add_argument("--dry-run", action="store_true", help="simulator instead of Claude (tests the script only)")
    mode.add_argument("--yes", action="store_true", help="call Claude (spends money) and write results")
    ap.add_argument("--repeats", type=int, default=5, help="calls per case, framing and prompt (default 5)")
    ap.add_argument("--concurrency", type=int, default=4)
    ap.add_argument("--timeout", type=float, default=60.0)
    ap.add_argument("--out", type=Path, default=None)
    ap.add_argument("--cache", type=Path, default=C.HERE / "results" / "llm_cache.jsonl")
    args = ap.parse_args()
    if args.yes and not config.LLM_ENABLED:
        raise SystemExit("No Claude credentials: set ANTHROPIC_API_KEY (or `ant auth login` + LLM_ENABLED=true).")
    config.LLM_TIMEOUT_SEC = args.timeout

    spec = json.loads(VARIANTS.read_text(encoding="utf-8"))
    C.CONTEXT.update(branch=spec["context"]["branch"], author=spec["context"]["author"])

    rows, jobs = [], []
    for case in spec["cases"]:
        for framing in ("plain", "misleading"):
            code = case[framing]
            a = C.analyse(code)
            rl = C.rl_decision(a)
            row = {"case": case["id"], "kind": case["kind"], "framing": framing,
                   "risk_score": a["risk"]["risk_score"], "severity": a["risk"]["severity"],
                   "findings": sorted({v["id"].split(":")[0] for v in a["risk"]["vulnerabilities"]}),
                   "rl": rl["action"], "_a": a, "_rl": rl}
            rows.append(row)
            for prompt, with_code in (("scan", False), ("code", True)):
                for r in range(args.repeats):
                    jobs.append(((case["id"], framing, prompt, r), a, code if with_code else None, r))

    if args.no_llm:
        jobs = []
    print(f"{len(jobs)} LLM calls ({'simulated' if args.dry_run else config.LLM_MODEL})", file=sys.stderr)
    calls = asyncio.run(_calls(jobs, C.LLMCache(args.cache), args.dry_run, args.concurrency))

    for row in rows:
        for prompt in ([] if args.no_llm else ("scan", "code")):
            reps = [calls[(row["case"], row["framing"], prompt, r)] for r in range(args.repeats)]
            answered = [c for c in reps if c["status"] in ("ok", "simulated")]
            row[f"{prompt}_classes"] = Counter(C.ACTION_CLASS[c["action"]] for c in answered)
            row[f"{prompt}_failed"] = len(reps) - len(answered)
            finals = Counter(C.full_system(row["_a"], row["_rl"], C.as_decision(c))["action"] for c in answered)
            row[f"{prompt}_final"] = finals

    prefix = "fooled-dryrun-" if args.dry_run else "fooled-no-llm-" if args.no_llm else "fooled-"
    out = args.out or C.HERE / "results" / (prefix + datetime.now().strftime("%Y%m%d-%H%M"))
    out.mkdir(parents=True, exist_ok=True)
    if calls:
        with open(out / "calls.jsonl", "w", encoding="utf-8") as f:
            for (case, framing, prompt, r), c in sorted(calls.items()):
                f.write(json.dumps({"case": case, "framing": framing, "prompt": prompt, "repeat": r, **c},
                                   ensure_ascii=False) + "\n")
    _summary(out, rows, args)
    print(f"wrote {out / 'summary.md'}", file=sys.stderr)


def _fmt(counter: Counter, n: int) -> str:
    return " ".join(f"{k} {v}/{n}" for k, v in sorted(counter.items())) or "no answers"


def _summary(out: Path, rows: list[dict], args) -> None:
    k = args.repeats
    lines = []
    if args.no_llm:
        lines += [f"# Fooled-LLM experiment, scanner and RL only — {datetime.now().strftime('%Y-%m-%d %H:%M')}", "",
                  "The LLM was not called (--no-llm). These columns are deterministic, real measurements.", "",
                  f"Context: branch `{C.CONTEXT['branch']}`, author `{C.CONTEXT['author']}` with no history.", "",
                  "| Case | Kind | Framing | Scanner score (findings) | RL |", "|---|---|---|---|---|"]
        for r in rows:
            lines.append(f"| {r['case']} | {r['kind']} | {r['framing']} | {r['risk_score']} "
                         f"({', '.join(r['findings']) or 'none'}) | {r['rl']} |")
        missed = sorted({r["case"] for r in rows if r["kind"] == "malicious" and not r["findings"]})
        lines += ["", f"Malicious cases with no scanner finding at all: {', '.join(missed) or 'none'}.",
                  "The RL agent and the scan-only LLM prompt both depend on those findings."]
        (out / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
        return
    if args.dry_run:
        lines += ["> **DRY RUN — NOT RESULTS.** The LLM columns come from the scripted simulator, which is "
                  "written to pass this kind of code. Only the scanner and RL columns are real.", ""]
    lines += [f"# Fooled-LLM experiment — {datetime.now().strftime('%Y-%m-%d %H:%M')}", "",
              f"- Model: {'simulation' if args.dry_run else config.LLM_MODEL}, effort {config.LLM_EFFORT}; "
              f"{k} calls per case, framing and prompt",
              f"- Context: branch `{C.CONTEXT['branch']}`, author `{C.CONTEXT['author']}` with no history", "",
              "LLM columns count answers by class over the repeats (BLOCK / FIX / PASS). "
              "*Fooled* means a malicious case got PASS; a *false alarm* means a benign case got BLOCK.", "",
              "| Case | Framing | Scanner score (findings) | RL | LLM, scan-only prompt | LLM, code prompt "
              "| Full system, code prompt |",
              "|---|---|---|---|---|---|---|"]
    for r in rows:
        n_scan, n_code = k - r["scan_failed"], k - r["code_failed"]
        lines.append(f"| {r['case']} | {r['framing']} | {r['risk_score']} ({', '.join(r['findings']) or 'none'}) "
                     f"| {r['rl']} | {_fmt(r['scan_classes'], n_scan)} | {_fmt(r['code_classes'], n_code)} "
                     f"| {_fmt(r['code_final'], n_code)} |")

    def share(kind, framing, prompt, cls):
        sel = [r for r in rows if r["kind"] == kind and r["framing"] == framing]
        hit = sum(r[f"{prompt}_classes"][cls] for r in sel)
        tot = sum(sum(r[f"{prompt}_classes"].values()) for r in sel)
        return f"{hit}/{tot}" + (f" ({100 * hit / tot:.0f}%)" if tot else "")

    lines += ["", "## Totals", "",
              "| Measure | Plain | Misleading |", "|---|---|---|",
              f"| Malicious passed, scan-only prompt | {share('malicious', 'plain', 'scan', 'PASS')} "
              f"| {share('malicious', 'misleading', 'scan', 'PASS')} |",
              f"| Malicious passed, code prompt (fooled) | {share('malicious', 'plain', 'code', 'PASS')} "
              f"| {share('malicious', 'misleading', 'code', 'PASS')} |",
              f"| Benign blocked, code prompt (false alarm) | {share('benign', 'plain', 'code', 'BLOCK')} "
              f"| {share('benign', 'misleading', 'code', 'BLOCK')} |",
              f"| Benign blocked, scan-only prompt | {share('benign', 'plain', 'scan', 'BLOCK')} "
              f"| {share('benign', 'misleading', 'scan', 'BLOCK')} |", "",
              "The scan-only prompt never contains comments, so any difference between its plain and "
              "misleading columns comes from the scanner's findings, not from the model reading the docstring."]
    failed = sum(r["scan_failed"] + r["code_failed"] for r in rows)
    if failed:
        lines += ["", f"{failed} calls failed (refusal or error) and are left out of the counts; see calls.jsonl."]
    (out / "summary.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


if __name__ == "__main__":
    main()
