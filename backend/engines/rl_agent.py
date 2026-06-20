"""Deterministic rule-based agent.

Mirrors the spec §20 decision matrix plus a blast-radius escalation rule.
Fast (~3ms), explainable, and doesn't hallucinate.
"""
from __future__ import annotations

import time

# (risk_min, risk_max, severity) → action
# The RL agent's "policy" the LLM will debate with.
_DECISION_TABLE: list[tuple[int, int, str, str]] = [
    (90, 100, "critical", "BLOCK_BUILD"),
    (80, 100, "high",     "BLOCK_BUILD"),
    (80, 100, "critical", "BLOCK_BUILD"),
    (60, 89,  "critical", "BLOCK_BUILD"),
    (60, 79,  "high",     "ALERT_TEAM"),
    (40, 59,  "high",     "ALERT_TEAM"),
    (40, 59,  "medium",   "SUGGEST_FIX"),
    (25, 39,  "medium",   "SUGGEST_FIX"),
    (0,  24,  "low",      "PASS"),
    (0,  39,  "low",      "PASS"),
]

# Severity floor — the finding's severity alone sets a minimum action, so a
# real issue never silently PASSes just because its additive score happens to
# fall below every table threshold (score is a sum of weights; severity is the
# max, so the two can diverge). Applied only when no table row matches;
# anything not listed (low, info) falls through to the PASS default.
_SEVERITY_FLOOR: dict[str, str] = {
    "critical": "ALERT_TEAM",
    "high": "SUGGEST_FIX",
    "medium": "SUGGEST_FIX",
}


def decide(risk: dict, blast: dict, blame: dict) -> dict:
    """Return the RL agent's decision in the standard wire shape."""
    t0 = time.perf_counter()

    score = min(100, int(risk["risk_score"]) + int(blame.get("weight", 0)))
    severity = risk["severity"]
    exposed = risk["exposed_secrets"]

    matched = None
    for rmin, rmax, sev, act in _DECISION_TABLE:
        if rmin <= score <= rmax and sev == severity:
            matched = act
            break
    action = matched if matched is not None else _SEVERITY_FLOOR.get(severity, "PASS")

    # Hard overrides
    if exposed:
        action = "BLOCK_BUILD"
    if action == "ALERT_TEAM" and blast.get("user_impact_pct", 0) > 75:
        action = "BLOCK_BUILD"
    if score >= 85 and action == "SUGGEST_FIX":
        action = "BLOCK_BUILD"

    reason_bits: list[str] = []
    if matched is not None:
        reason_bits.append(f"rule match: risk {score}, severity {severity}")
    else:
        reason_bits.append(f"severity floor: no rule for risk {score}, severity {severity}")
    if blame.get("weight", 0):
        reason_bits.append(f"blame weight +{blame['weight']} (repeat pattern)")
    if exposed:
        reason_bits.append("secrets exposed → BLOCK override")
    elif blast.get("user_impact_pct", 0) > 50 and action == "BLOCK_BUILD":
        reason_bits.append(f"blast radius {blast['user_impact_pct']}% → escalated")

    took = max(2, int((time.perf_counter() - t0) * 1000))

    return {
        "action": action,
        "confidence": _confidence(action, score, exposed),
        "reasoning": "; ".join(reason_bits) + ".",
        "time_ms": took,
        "model": "rl/decision-matrix@v1",
    }


def _confidence(action: str, score: int, exposed: bool) -> float:
    if exposed or action == "BLOCK_BUILD":
        return 0.93
    if action == "PASS" and score < 20:
        return 0.9
    if action in {"ALERT_TEAM", "SUGGEST_FIX"}:
        return 0.82
    return 0.76
