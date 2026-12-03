"""Reinforcement Learning agent — tabular Q-learning over a rule-matrix prior.

State space
-----------
A compact discrete state vector built from the scan outputs:

  s = (risk_band, severity, blast_band, secrets, blame_band, branch_type)

  risk_band    : 0=low(0-24)  1=medium(25-49)  2=high(50-74)  3=critical(75-100)
  severity     : 0=info/low   1=medium          2=high         3=critical
  blast_band   : 0=low(<25%)  1=med(25-50%)     2=high(50-75%) 3=severe(>75%)
  secrets      : 0/1
  blame_band   : 0=none  1=light(+1-9)  2=heavy(+10+)
  branch_type  : 0=feature  1=main/master  2=hotfix/release

That gives 4×4×4×2×3×3 = 1 152 possible states.

Action space (indices map to labels)
--------------------------------------
  0 → PASS
  1 → SUGGEST_FIX
  2 → AUTO_FIX
  3 → ALERT_TEAM
  4 → STAGED_DEPLOY
  5 → BLOCK_BUILD

Prior
-----
Every decision starts from a deterministic prior, so the agent never has to
guess: the expert demonstration in _SEED if the state has one, otherwise the
action the decision matrix (rule_action) returns for the exact input.

Q-table
-------
Stored in  backend/data/q_table.json  as a flat dict  "s_key|prior" → [q0..q5],
where prior is the index of the prior action.  The bands above are coarser
than the decision matrix's thresholds, so two inputs can share a state and
still get different verdicts from the matrix; keeping the prior in the key
means they never share a row.

A row is created on first use with its prior action given a head start, so a
row that has never been visited returns exactly the prior.  After that every
call runs one Bellman update so the table keeps improving from live traffic —
online RL.

Action selection is greedy and deterministic.  Exploration is off by default
(RL_EXPLORE, see config.py); when on, it adds a learning update for an action
the agent did not take.  It never changes the action returned.
"""
from __future__ import annotations

import json
import logging
import math
import os
import random
import time
from pathlib import Path
from typing import Any

from .. import config

log = logging.getLogger("mindmirror.rl")

# ---------------------------------------------------------------------------
# Constants
# ---------------------------------------------------------------------------

ACTIONS: list[str] = [
    "PASS",          # 0
    "SUGGEST_FIX",   # 1
    "AUTO_FIX",      # 2
    "ALERT_TEAM",    # 3
    "STAGED_DEPLOY", # 4
    "BLOCK_BUILD",   # 5
]
ACTION_IDX: dict[str, int] = {a: i for i, a in enumerate(ACTIONS)}

# Least → most cautious. Only used to break exact ties between Q-values.
_CAUTION: dict[str, int] = {
    a: i
    for i, a in enumerate(
        ("PASS", "STAGED_DEPLOY", "AUTO_FIX", "SUGGEST_FIX", "ALERT_TEAM", "BLOCK_BUILD")
    )
}

# Hyperparameters
ALPHA   = 0.15   # learning rate
GAMMA   = 0.85   # discount factor (episode is 1 step, so this down-weights future a bit)
EPS_MAX = 0.15   # max exploration rate (new table); only used when RL_EXPLORE is on
EPS_MIN = 0.02   # floor as table matures
EPS_DECAY_STEPS = 500  # visits to decay over
PRIOR_Q = 2.0    # head start the prior action gets in a new row

# Q-table path — stored alongside the other data files
_HERE = Path(__file__).resolve().parent.parent
Q_TABLE_PATH = _HERE / "data" / "q_table.json"

# Bumped when the row layout changes; a file in any other format is ignored.
# Format 1 (files with no "format" field) had no priors, so its rows hold
# whatever a random first action happened to learn.
TABLE_FORMAT = 2

# ---------------------------------------------------------------------------
# State discretisation
# ---------------------------------------------------------------------------

def _risk_band(score: int) -> int:
    if score >= 75: return 3
    if score >= 50: return 2
    if score >= 25: return 1
    return 0

def _severity_band(sev: str) -> int:
    return {"critical": 3, "high": 2, "medium": 1}.get(sev.lower(), 0)

def _blast_band(pct: float) -> int:
    if pct > 75: return 3
    if pct > 50: return 2
    if pct > 25: return 1
    return 0

def _blame_band(weight: int) -> int:
    if weight >= 10: return 2
    if weight >= 1:  return 1
    return 0

def _branch_type(branch: str) -> int:
    b = branch.lower()
    if any(k in b for k in ("main", "master", "prod")): return 1
    if any(k in b for k in ("hotfix", "release", "rc")):  return 2
    return 0

def _state_key(risk: dict, blast: dict, blame: dict, branch: str = "feature") -> str:
    rb   = _risk_band(int(risk.get("risk_score", 0)))
    sev  = _severity_band(risk.get("severity", "low"))
    bb   = _blast_band(float(blast.get("user_impact_pct", 0)))
    sec  = 1 if risk.get("exposed_secrets") else 0
    blm  = _blame_band(int(blame.get("weight", 0)))
    brt  = _branch_type(branch)
    return f"{rb},{sev},{bb},{sec},{blm},{brt}"

# ---------------------------------------------------------------------------
# Reward function
# Used for Bellman updates (not shown to the user)
# ---------------------------------------------------------------------------

def _reward(action: str, risk: dict, blast: dict) -> float:
    """
    Positive reward for conservative decisions on dangerous code,
    negative for under- or over-reacting.
    """
    score   = int(risk.get("risk_score", 0))
    sev     = risk.get("severity", "low")
    secrets = bool(risk.get("exposed_secrets"))
    blast_pct = float(blast.get("user_impact_pct", 0))

    sev_num = _severity_band(sev)   # 0-3
    idx     = ACTION_IDX[action]

    # --- hard-safety rewards / penalties ---
    if secrets:
        return 1.0 if action == "BLOCK_BUILD" else -1.0

    if sev_num == 3 and score >= 75:          # critical + high score
        return 1.0 if action == "BLOCK_BUILD" else -0.8

    if sev_num >= 2 and score >= 60:          # high severity
        if action in ("BLOCK_BUILD", "ALERT_TEAM"): return 0.8
        if action == "SUGGEST_FIX":             return 0.3
        return -0.5

    if score >= 40 or sev_num >= 1:           # medium risk
        if action in ("SUGGEST_FIX", "AUTO_FIX", "ALERT_TEAM"): return 0.6
        if action == "PASS":                   return -0.7
        return 0.1

    # low risk — PASS / STAGED_DEPLOY are fine
    if action in ("PASS", "STAGED_DEPLOY", "SUGGEST_FIX"): return 0.5
    if action == "BLOCK_BUILD":                             return -0.4   # over-reaction
    return 0.2

# ---------------------------------------------------------------------------
# Rule-matrix prior
# ---------------------------------------------------------------------------
# The deterministic decision matrix this agent replaced. It is the prior for
# every state without an expert seed, and is usable on its own as the
# rules-only baseline.

# (risk_min, risk_max, severity) → action; first match wins.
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

# Severity floor — applied when no table row matches, so a real issue never
# silently PASSes just because its additive score falls below every threshold.
# Anything not listed (low, info) falls through to PASS.
_SEVERITY_FLOOR: dict[str, str] = {
    "critical": "ALERT_TEAM",
    "high": "SUGGEST_FIX",
    "medium": "SUGGEST_FIX",
}

def rule_action(risk: dict, blast: dict, blame: dict) -> str:
    """Action the decision matrix returns for this exact input."""
    score = min(100, int(risk.get("risk_score", 0)) + int(blame.get("weight", 0)))
    severity = str(risk.get("severity", "low")).lower()

    action = _SEVERITY_FLOOR.get(severity, "PASS")
    for rmin, rmax, sev, act in _DECISION_TABLE:
        if rmin <= score <= rmax and sev == severity:
            action = act
            break

    if risk.get("exposed_secrets"):
        action = "BLOCK_BUILD"
    if action == "ALERT_TEAM" and blast.get("user_impact_pct", 0) > 75:
        action = "BLOCK_BUILD"
    if score >= 85 and action == "SUGGEST_FIX":
        action = "BLOCK_BUILD"
    return action

# ---------------------------------------------------------------------------
# Expert seed experiences
# ---------------------------------------------------------------------------
# Each entry: (state_key, optimal_action_index)
# Expert demonstrations for specific states. Where a state has one, it is that
# state's prior in place of the rule matrix.

_SEED: list[tuple[str, int]] = [
    # secrets exposed → always BLOCK (regardless of score)
    ("0,0,0,1,0,0", 5), ("1,1,1,1,0,0", 5), ("2,2,2,1,0,0", 5),
    ("3,3,3,1,0,0", 5), ("0,3,0,1,0,0", 5), ("3,2,0,1,0,1", 5),

    # critical severity, high score, main branch → BLOCK
    ("3,3,3,0,0,1", 5), ("3,3,2,0,0,1", 5), ("2,3,3,0,0,1", 5),
    ("3,3,0,0,0,1", 5), ("3,2,3,0,0,1", 5),

    # critical severity, high score, feature branch → still BLOCK
    ("3,3,3,0,0,0", 5), ("3,3,2,0,0,0", 5), ("2,3,2,0,0,0", 5),

    # high severity, medium score → ALERT_TEAM
    ("2,2,1,0,0,0", 3), ("1,2,2,0,0,0", 3), ("2,2,0,0,0,0", 3),
    ("1,2,1,0,1,0", 3), ("2,2,2,0,1,0", 3),

    # medium severity → SUGGEST_FIX
    ("1,1,1,0,0,0", 1), ("2,1,0,0,0,0", 1), ("1,1,0,0,0,0", 1),
    ("0,1,1,0,0,0", 1),

    # medium risk + tight deadline / simple fix → AUTO_FIX
    ("1,1,0,0,0,2", 2), ("1,1,1,0,1,2", 2),

    # comfortable window, low-medium risk → STAGED_DEPLOY
    ("1,0,0,0,0,0", 4), ("0,1,0,0,0,0", 4),

    # low risk, feature branch → PASS
    ("0,0,0,0,0,0", 0), ("0,0,1,0,0,0", 0),

    # blame weight escalates decision
    ("1,1,1,0,2,0", 3), ("2,1,0,0,2,0", 3), ("0,0,0,0,2,0", 1),

    # high blast radius escalates even medium scores
    ("1,1,3,0,0,0", 5), ("2,2,3,0,0,0", 5),

    # hotfix / release branch with any severity → conservative
    ("2,2,0,0,0,2", 5), ("1,2,0,0,0,2", 5), ("3,2,0,0,0,2", 5),
]
_SEED_ACTION: dict[str, int] = dict(_SEED)

def _prior(state_key: str, risk: dict, blast: dict, blame: dict) -> tuple[int, str]:
    """(action index, source) the agent starts from in this state."""
    seeded = _SEED_ACTION.get(state_key)
    if seeded is not None:
        return seeded, "seed"
    return ACTION_IDX[rule_action(risk, blast, blame)], "rule"

# ---------------------------------------------------------------------------
# Q-table persistence
# ---------------------------------------------------------------------------

def _empty_q() -> list[float]:
    return [0.0] * len(ACTIONS)

def _load_table() -> tuple[dict[str, list[float]], int]:
    """Return (q_table, visit_count)."""
    if Q_TABLE_PATH.exists():
        try:
            raw = json.loads(Q_TABLE_PATH.read_text(encoding="utf-8"))
            if raw.get("format") == TABLE_FORMAT:
                return raw.get("q", {}), int(raw.get("visits", 0))
            log.warning(
                "rl: ignoring %s (table format %r, expected %d); starting from the priors",
                Q_TABLE_PATH.name, raw.get("format"), TABLE_FORMAT,
            )
        except Exception:
            pass
    return {}, 0

def _save_table(q: dict[str, list[float]], visits: int) -> None:
    Q_TABLE_PATH.parent.mkdir(parents=True, exist_ok=True)
    Q_TABLE_PATH.write_text(
        json.dumps({"format": TABLE_FORMAT, "q": q, "visits": visits}, separators=(",", ":")),
        encoding="utf-8",
    )

# ---------------------------------------------------------------------------
# In-process cache (avoid file I/O on every request)
# ---------------------------------------------------------------------------

_Q: dict[str, list[float]] = {}
_VISITS: int = 0
_DIRTY: bool = False
_LOADED: bool = False

def _ensure_loaded() -> None:
    global _Q, _VISITS, _LOADED
    if not _LOADED:
        _Q, _VISITS = _load_table()
        _LOADED = True

def reset() -> None:
    """Forget the in-memory table; the next decide() reloads Q_TABLE_PATH."""
    global _Q, _VISITS, _DIRTY, _LOADED
    _Q, _VISITS, _DIRTY, _LOADED = {}, 0, False, False

def _persist_if_needed() -> None:
    global _DIRTY
    if _DIRTY:
        try:
            _save_table(_Q, _VISITS)
            _DIRTY = False
        except Exception as exc:
            log.warning("rl: could not save Q-table: %s", exc)

# ---------------------------------------------------------------------------
# Core Q-learning update
# ---------------------------------------------------------------------------

def _bellman_update(state_key: str, action_idx: int, reward: float) -> None:
    """Single-step Q-learning update: Q(s,a) ← Q(s,a) + α(r + γ·max Q(s') - Q(s,a)).
    
    Because MindMirror decisions are single-step (no next state), s' is treated
    as terminal and max Q(s') ≈ 0, simplifying to: Q(s,a) ← (1-α)Q(s,a) + α·r
    """
    global _DIRTY
    row = _Q.setdefault(state_key, _empty_q())
    old = row[action_idx]
    row[action_idx] = old + ALPHA * (reward + GAMMA * 0.0 - old)
    _DIRTY = True

# ---------------------------------------------------------------------------
# Policy: greedy, with optional exploration that only learns
# ---------------------------------------------------------------------------

def _epsilon() -> float:
    """Decay ε from EPS_MAX → EPS_MIN as visits grow."""
    t = min(_VISITS / EPS_DECAY_STEPS, 1.0)
    return EPS_MAX + (EPS_MIN - EPS_MAX) * t

def _greedy_action(row: list[float], prior_idx: int) -> int:
    """Index of the highest-valued action.

    Exact ties go to the prior when it is among them, otherwise to the tied
    action closest to the prior in caution, the more cautious one first.
    """
    best = max(row)
    tied = [i for i, v in enumerate(row) if v == best]
    if prior_idx in tied:
        return prior_idx
    home = _CAUTION[ACTIONS[prior_idx]]
    return min(tied, key=lambda i: (abs(_CAUTION[ACTIONS[i]] - home), -_CAUTION[ACTIONS[i]]))

def _enforce_overrides(action: str, risk: dict, blast: dict) -> str:
    """Hard safety overrides (non-negotiable, never learned away)."""
    if risk.get("exposed_secrets"):
        return "BLOCK_BUILD"
    if action == "ALERT_TEAM" and blast.get("user_impact_pct", 0) > 75:
        return "BLOCK_BUILD"
    return action

# ---------------------------------------------------------------------------
# Public API — same contract as the old rule-based decide()
# ---------------------------------------------------------------------------

def decide(
    risk: dict,
    blast: dict,
    blame: dict,
    branch: str = "feature",
) -> dict:
    """Return the RL agent's decision in the standard wire shape.

    Compatible drop-in for the old deterministic rl_agent.decide(risk, blast, blame).
    """
    global _VISITS

    t0 = time.perf_counter()
    _ensure_loaded()

    state_key = _state_key(risk, blast, blame, branch)
    prior_idx, prior_source = _prior(state_key, risk, blast, blame)
    row_key = f"{state_key}|{prior_idx}"
    row = _Q.get(row_key)
    if row is None:
        # First use of this row: start from the prior, not from zeros.
        row = _empty_q()
        row[prior_idx] = PRIOR_Q
        _Q[row_key] = row

    # --- pick action: greedy, then the hard safety overrides ---
    learned = ACTIONS[_greedy_action(row, prior_idx)]
    action = _enforce_overrides(learned, risk, blast)
    action_idx = ACTION_IDX[action]

    # --- online Bellman update for the action taken ---
    _bellman_update(row_key, action_idx, _reward(action, risk, blast))

    # --- optional exploration: learn about one other action without taking it ---
    if config.RL_EXPLORE and random.random() < _epsilon():
        other = _enforce_overrides(random.choice(ACTIONS), risk, blast)
        if other != action:
            _bellman_update(row_key, ACTION_IDX[other], _reward(other, risk, blast))

    _VISITS += 1

    # Persist asynchronously every 10 visits (avoid blocking the request)
    if _VISITS % 10 == 0:
        _persist_if_needed()

    took = max(1, int((time.perf_counter() - t0) * 1000))

    # Build human-readable reasoning
    q_val   = row[action_idx]
    conf    = _confidence(action, q_val, risk)

    reason_parts: list[str] = [
        f"Q-state ({state_key})",
        f"{prior_source} prior {ACTIONS[prior_idx]}",
        f"Q-value {q_val:.3f}",
        f"visits {_VISITS}",
    ]
    if learned != ACTIONS[prior_idx]:
        reason_parts.append(f"learned {learned} over the prior")
    if config.RL_EXPLORE:
        reason_parts.append(f"ε={_epsilon():.3f} (learning only)")
    if risk.get("exposed_secrets"):
        reason_parts.append("secrets exposed → hard BLOCK override")
    if blast.get("user_impact_pct", 0) > 75:
        reason_parts.append(f"blast {blast['user_impact_pct']}% → escalated")
    blame_w = blame.get("weight", 0)
    if blame_w:
        reason_parts.append(f"blame weight +{blame_w}")

    return {
        "action":     action,
        "confidence": round(conf, 2),
        "reasoning":  "; ".join(reason_parts) + ".",
        "time_ms":    took,
        "model":      f"rl/q-learning@v2 (visits={_VISITS})",
    }


def _confidence(action: str, q_val: float, risk: dict) -> float:
    """Map Q-value → [0, 1] confidence using a sigmoid."""
    if risk.get("exposed_secrets") or action == "BLOCK_BUILD":
        base = 0.90
    elif action == "PASS" and int(risk.get("risk_score", 0)) < 20:
        base = 0.88
    else:
        base = 0.75
    # Sigmoid boost/dip around the seed value of 2.0
    boost = 1 / (1 + math.exp(-(q_val - 1.0)))  # 0.27 → 0.73 → 0.88 for q in [0,2,4]
    return round(min(0.98, base * 0.6 + boost * 0.4), 3)
