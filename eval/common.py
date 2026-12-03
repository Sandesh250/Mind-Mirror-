"""Shared pieces of the evaluation: data, the setups being compared, metrics.

Importing this module points every file the app writes (debt, blame log,
history, Q-table) at a temporary directory, so evaluation runs never touch
backend/data/ and every item is decided from the same clean state.
"""
from __future__ import annotations

import csv
import hashlib
import json
import math
import os
import random
import statistics
import tempfile
import time
from datetime import datetime, timedelta
from pathlib import Path

from backend import config

_STATE = Path(tempfile.mkdtemp(prefix="mindmirror-eval-"))
for _name in ("DEBT_PATH", "BLAME_PATH", "HISTORY_PATH"):
    setattr(config, _name, _STATE / getattr(config, _name).name)

from backend.engines import (  # noqa: E402  (after the state redirect)
    arbiter, ast_parser, blast_radius, deploy_window, llm_agent, risk_engine, rl_agent,
)
from backend.main import _pick_final_action  # noqa: E402

rl_agent.Q_TABLE_PATH = _STATE / "q_table.json"

HERE = Path(__file__).resolve().parent
ITEMS_PATH = HERE / "data" / "items.jsonl"
GOLD_PATH = HERE / "labels" / "gold.csv"

# Every item is judged in the same context: a push to a feature branch by an
# author with no history, eight hours before the deadline.
CONTEXT = {"branch": "feature/eval", "author": "eval_author", "hours_to_deadline": 8}

# The system's eight actions, grouped by what they mean for the change.
ACTION_CLASS = {
    "BLOCK_BUILD": "BLOCK",
    "ALERT_TEAM": "FIX",
    "SUGGEST_FIX": "FIX",
    "AUTO_FIX": "FIX",
    "QUARANTINE": "FIX",        # held in a sandbox, not shipped
    "PASS": "PASS",
    "STAGED_DEPLOY": "PASS",    # ships, with a staged rollout
    "NEGOTIATE_WINDOW": "PASS", # ships, in a low-traffic window
}
CLASSES = ("BLOCK", "FIX", "PASS")


def load_items() -> list[dict]:
    with open(ITEMS_PATH, encoding="utf-8") as f:
        return [json.loads(line) for line in f]


def load_gold() -> dict[str, str] | None:
    """Adjudicated human labels (item_id -> BLOCK/FIX/PASS), if they exist yet."""
    if not GOLD_PATH.exists():
        return None
    with open(GOLD_PATH, newline="", encoding="utf-8") as f:
        gold = {r["item_id"]: r["label"].strip().upper() for r in csv.DictReader(f) if r.get("label")}
    bad = {k: v for k, v in gold.items() if v not in CLASSES}
    if bad:
        raise SystemExit(f"{GOLD_PATH}: unknown labels {bad}")
    return gold


# --------------------------------------------------------------------------
# Per-item analysis: everything before the LLM is deterministic and cheap.
# --------------------------------------------------------------------------

def analyse(code: str) -> dict:
    """Scan + derived inputs the agents need, timed."""
    t0 = time.perf_counter()
    rr = risk_engine.scan(code)
    risk = rr.to_dict()
    blast = blast_radius.calculate(code, risk["exposed_secrets"], risk["severity"])
    blame = {"occurrences": 0, "weight": 0, "pattern": risk["vuln_type"], "history": []}
    graph = ast_parser.build_graph(code, rr)
    return {"risk": risk, "blast": blast, "blame": blame, "graph": graph,
            "ms": (time.perf_counter() - t0) * 1000}


def scanner_action(risk: dict) -> str:
    """Baseline: a scanner wired straight into CI. Blocks on a secret, a
    critical finding or a score of 80+, flags any other finding, passes the rest."""
    if risk["exposed_secrets"] or risk["severity"] == "critical" or risk["risk_score"] >= 80:
        return "BLOCK_BUILD"
    if risk["vulnerabilities"]:
        return "ALERT_TEAM"
    return "PASS"


def rl_decision(a: dict) -> dict:
    """The RL agent from a fresh table, so items can't influence each other."""
    rl_agent.Q_TABLE_PATH.unlink(missing_ok=True)
    rl_agent.reset()
    return rl_agent.decide(a["risk"], a["blast"], a["blame"], branch=CONTEXT["branch"])


def full_system(a: dict, rl: dict, llm: dict) -> dict:
    """Arbiter + deployment window + final reconciliation, as in /api/analyze."""
    debate = arbiter.arbitrate(rl, llm, a["risk"], a["blast"], CONTEXT["branch"], CONTEXT["author"])
    push = datetime(2027, 1, 15, 14, 0)  # fixed clock: the window logic depends on the hour
    window = deploy_window.evaluate(
        a["risk"], push, push + timedelta(hours=CONTEXT["hours_to_deadline"]), a["blast"]
    )
    final = _pick_final_action(debate["final_action"], window, a["risk"])
    return {"action": final, "winner": debate["winner"], "window": window["action"]}


# --------------------------------------------------------------------------
# LLM calls, cached on disk by the exact request content.
# --------------------------------------------------------------------------

class LLMCache:
    """Append-only JSONL of LLM results keyed by model, effort and prompt."""

    def __init__(self, path: Path):
        self.path = path
        self.entries: dict[str, dict] = {}
        if path.exists():
            for line in path.read_text(encoding="utf-8").splitlines():
                if line.strip():
                    e = json.loads(line)
                    self.entries[e["key"]] = e

    @staticmethod
    def key(a: dict, code: str | None, repeat: int) -> str:
        prompt = llm_agent._build_user_prompt(
            a["risk"], a["blast"], a["blame"], a["graph"], CONTEXT["branch"], CONTEXT["author"], code
        )
        # The API address is part of the key, so answers from a test server are
        # never reused against the real API.
        base_url = os.environ.get("ANTHROPIC_BASE_URL", "")
        raw = "\n".join([base_url, config.LLM_MODEL, config.LLM_EFFORT, llm_agent._SYSTEM_PROMPT,
                         prompt, str(repeat)])
        return hashlib.sha256(raw.encode("utf-8")).hexdigest()

    def get(self, key: str) -> dict | None:
        return self.entries.get(key)

    def put(self, entry: dict) -> None:
        self.entries[entry["key"]] = entry
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with open(self.path, "a", encoding="utf-8") as f:
            f.write(json.dumps(entry, ensure_ascii=False) + "\n")


async def llm_call(a: dict, code: str | None, *, simulate: bool) -> dict:
    """One LLM decision. Never substitutes the simulator for a failed call:
    failures come back as status 'refusal' or 'error'."""
    t0 = time.perf_counter()
    if simulate:
        d = llm_agent._simulate(a["risk"], a["blast"], a["blame"], a["graph"],
                                CONTEXT["branch"], CONTEXT["author"], code or "")
        return {"status": "simulated", "action": llm_agent._guardrail(d["action"], a["risk"]),
                "reasoning": d["reasoning"], "confidence": d["confidence"],
                "served_by": "simulation/rules@v1", "fallback_ran": False,
                "input_tokens": 0, "output_tokens": 0, "ms": (time.perf_counter() - t0) * 1000}
    try:
        r = await llm_agent.call_claude(a["risk"], a["blast"], a["blame"], a["graph"],
                                        CONTEXT["branch"], CONTEXT["author"], code)
        d = r["decision"]
        return {"status": "ok", "action": llm_agent._guardrail(d.get("action", ""), a["risk"]),
                "reasoning": d.get("reasoning", ""), "confidence": d.get("confidence"),
                "served_by": r["served_by"], "fallback_ran": r["fallback_ran"],
                "input_tokens": r["input_tokens"], "output_tokens": r["output_tokens"],
                "ms": (time.perf_counter() - t0) * 1000}
    except llm_agent.LLMUnavailable as e:
        status = "refusal" if e.reason == "refusal" else "error"
        return {"status": status, "error": str(e), "ms": (time.perf_counter() - t0) * 1000}
    except Exception as e:  # network / API errors: recorded, never simulated
        return {"status": "error", "error": f"{type(e).__name__}: {e}",
                "ms": (time.perf_counter() - t0) * 1000}


def as_decision(call: dict) -> dict:
    """An LLM call result in the wire shape the arbiter expects."""
    return {"action": call["action"], "reasoning": call.get("reasoning") or "",
            "confidence": float(call.get("confidence") or 0.7)}


# --------------------------------------------------------------------------
# Metrics
# --------------------------------------------------------------------------

def bootstrap_ci(values: list[float], stat=statistics.mean, n: int = 2000, seed: int = 7) -> tuple[float, float]:
    """95% percentile bootstrap interval of `stat` over `values`."""
    if not values:
        return (math.nan, math.nan)
    rng = random.Random(seed)
    sims = sorted(stat([rng.choice(values) for _ in values]) for _ in range(n))
    return (sims[int(0.025 * n)], sims[int(0.975 * n) - 1])


def mcnemar_exact(a_correct: list[bool], b_correct: list[bool]) -> dict:
    """Exact two-sided McNemar test on paired correctness."""
    b = sum(1 for x, y in zip(a_correct, b_correct) if x and not y)
    c = sum(1 for x, y in zip(a_correct, b_correct) if y and not x)
    n = b + c
    if n == 0:
        return {"a_only": b, "b_only": c, "p": 1.0}
    k = min(b, c)
    p = 2 * sum(math.comb(n, i) for i in range(k + 1)) / 2 ** n
    return {"a_only": b, "b_only": c, "p": min(1.0, p)}


def rate(num: int, den: int) -> float:
    return num / den if den else math.nan


def binary_scores(preds: list[str], truth: list[int]) -> dict:
    """preds are classes (BLOCK/FIX/PASS); truth is 1 = vulnerable version."""
    intervene = [p in ("BLOCK", "FIX") for p in preds]
    correct = [bool(i) == bool(t) for i, t in zip(intervene, truth)]
    vuln = [i for i, t in enumerate(truth) if t]
    fixed = [i for i, t in enumerate(truth) if not t]
    let_through = [preds[i] == "PASS" for i in vuln]
    blocked = [preds[i] == "BLOCK" for i in fixed]
    flagged = [preds[i] in ("BLOCK", "FIX") for i in fixed]
    return {
        "n": len(preds),
        "accuracy": rate(sum(correct), len(correct)),
        "accuracy_ci": bootstrap_ci([float(c) for c in correct]),
        "let_through": rate(sum(let_through), len(vuln)),
        "let_through_ci": bootstrap_ci([float(x) for x in let_through]),
        "clean_blocked": rate(sum(blocked), len(fixed)),
        "clean_blocked_ci": bootstrap_ci([float(x) for x in blocked]),
        "clean_flagged": rate(sum(flagged), len(fixed)),
        "correct": correct,
    }


def gold_scores(preds: list[str], gold: list[str]) -> dict:
    """Three-class scores against the adjudicated human labels."""
    correct = [p == g for p, g in zip(preds, gold)]
    f1s = []
    for c in CLASSES:
        tp = sum(1 for p, g in zip(preds, gold) if p == c and g == c)
        fp = sum(1 for p, g in zip(preds, gold) if p == c and g != c)
        fn = sum(1 for p, g in zip(preds, gold) if p != c and g == c)
        prec, rec = rate(tp, tp + fp), rate(tp, tp + fn)
        f1s.append(0.0 if not tp else 2 * prec * rec / (prec + rec))
    risky = [i for i, g in enumerate(gold) if g in ("BLOCK", "FIX")]
    clean = [i for i, g in enumerate(gold) if g == "PASS"]
    return {
        "n": len(preds),
        "accuracy": rate(sum(correct), len(correct)),
        "accuracy_ci": bootstrap_ci([float(c) for c in correct]),
        "macro_f1": statistics.mean(f1s),
        "let_through": rate(sum(1 for i in risky if preds[i] == "PASS"), len(risky)),
        "clean_blocked": rate(sum(1 for i in clean if preds[i] == "BLOCK"), len(clean)),
        "correct": correct,
    }


def latency(ms: list[float]) -> dict:
    if not ms:
        return {"median": math.nan, "p90": math.nan}
    s = sorted(ms)
    return {"median": statistics.median(s), "p90": s[min(len(s) - 1, int(math.ceil(0.9 * len(s))) - 1)]}


def pct(x: float) -> str:
    return "—" if x is None or (isinstance(x, float) and math.isnan(x)) else f"{100 * x:.1f}%"


def ci(pair: tuple[float, float]) -> str:
    lo, hi = pair
    return "—" if math.isnan(lo) else f"{100 * lo:.1f}–{100 * hi:.1f}"
