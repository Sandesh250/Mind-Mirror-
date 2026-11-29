"""Reinforcement Learning agent — tabular Q-learning.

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

Q-table
-------
Stored in  backend/data/q_table.json  as a flat dict  "s_key" → [q0..q5].
On first boot it is seeded from SEED_EXPERIENCES (expert demonstrations that
encode the same knowledge the old rule table had).  After that every call runs
one Bellman update so the table keeps improving from live traffic — online RL.

The agent uses ε-greedy exploration (ε decays as the table matures) so it
occasionally tries non-greedy actions to gather experience.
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

# Hyperparameters
ALPHA   = 0.15   # learning rate
GAMMA   = 0.85   # discount factor (episode is 1 step, so this down-weights future a bit)
EPS_MAX = 0.15   # max exploration rate (new table)
EPS_MIN = 0.02   # floor as table matures
EPS_DECAY_STEPS = 500  # visits to decay over

# Q-table path — stored alongside the other data files
_HERE = Path(__file__).resolve().parent.parent
Q_TABLE_PATH = _HERE / "data" / "q_table.json"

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
# Expert seed experiences
# ---------------------------------------------------------------------------
# Each entry: (state_key, optimal_action_index)
# These encode the same knowledge the old rule matrix had, so the Q-table
# starts sensible even on the very first request.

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
            return raw.get("q", {}), int(raw.get("visits", 0))
        except Exception:
            pass
    return {}, 0

def _save_table(q: dict[str, list[float]], visits: int) -> None:
    Q_TABLE_PATH.parent.mkdir(parents=True, exist_ok=True)
    Q_TABLE_PATH.write_text(
        json.dumps({"q": q, "visits": visits}, separators=(",", ":")),
        encoding="utf-8",
    )

def _seed_table(q: dict[str, list[float]]) -> None:
    """Apply expert demonstrations to any unseen state."""
    for key, opt_idx in _SEED:
        if key not in q:
            row = _empty_q()
            # Give the expert action a head-start of +2.0
            row[opt_idx] = 2.0
            q[key] = row

# ---------------------------------------------------------------------------
# In-process cache (avoid file I/O on every request)
# ---------------------------------------------------------------------------

_Q: dict[str, list[float]] = {}
_VISITS: int = 0
_DIRTY: bool = False

def _ensure_loaded() -> None:
    global _Q, _VISITS
    if not _Q:
        _Q, _VISITS = _load_table()
        _seed_table(_Q)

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
# Policy: ε-greedy
# ---------------------------------------------------------------------------

def _epsilon() -> float:
    """Decay ε from EPS_MAX → EPS_MIN as visits grow."""
    t = min(_VISITS / EPS_DECAY_STEPS, 1.0)
    return EPS_MAX + (EPS_MIN - EPS_MAX) * t

def _greedy_action(state_key: str) -> tuple[int, bool]:
    """Return (action_index, was_greedy)."""
    row = _Q.get(state_key, _empty_q())
    if random.random() < _epsilon():
        return random.randrange(len(ACTIONS)), False
    # argmax — break ties randomly
    max_q = max(row)
    bests = [i for i, v in enumerate(row) if v == max_q]
    return random.choice(bests), True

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
    global _VISITS, _DIRTY

    t0 = time.perf_counter()
    _ensure_loaded()

    state_key = _state_key(risk, blast, blame, branch)

    # --- pick action ---
    action_idx, greedy = _greedy_action(state_key)
    action = ACTIONS[action_idx]

    # Hard safety overrides (non-negotiable, never learned away)
    if risk.get("exposed_secrets"):
        action = "BLOCK_BUILD"
        action_idx = ACTION_IDX["BLOCK_BUILD"]
    if blast.get("user_impact_pct", 0) > 75 and action == "ALERT_TEAM":
        action = "BLOCK_BUILD"
        action_idx = ACTION_IDX["BLOCK_BUILD"]

    # --- online Bellman update ---
    r = _reward(action, risk, blast)
    _bellman_update(state_key, action_idx, r)
    _VISITS += 1

    # Persist asynchronously every 10 visits (avoid blocking the request)
    if _VISITS % 10 == 0:
        _persist_if_needed()

    took = max(1, int((time.perf_counter() - t0) * 1000))

    # Build human-readable reasoning
    q_row   = _Q.get(state_key, _empty_q())
    q_val   = q_row[action_idx]
    conf    = _confidence(action, q_val, risk)
    explore_note = "" if greedy else " [explored]"

    reason_parts: list[str] = [
        f"Q-state ({state_key})",
        f"Q-value {q_val:.3f}",
        f"visits {_VISITS}",
        f"ε={_epsilon():.3f}{explore_note}",
    ]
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
