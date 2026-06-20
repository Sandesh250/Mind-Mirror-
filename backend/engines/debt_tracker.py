"""Persistent risk-debt counter. JSON-file-backed."""
from __future__ import annotations

import json
import threading
from datetime import datetime
from pathlib import Path

_LOCK = threading.RLock()
_THRESHOLD = 70


def _load(path: Path) -> dict:
    if not path.exists():
        return {"score": 0, "history": [], "last_update": None}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"score": 0, "history": [], "last_update": None}


def _save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def _delta(action: str, was_fixed: bool) -> int:
    if was_fixed:
        return -10
    if action == "AUTO_FIX":
        return -4
    if action == "SUGGEST_FIX":
        return 15
    if action == "ALERT_TEAM":
        return 5
    if action == "QUARANTINE":
        return 8
    if action == "BLOCK_BUILD":
        return -2  # caught before merge → debt modestly reduced
    if action == "PASS":
        return -2
    if action in {"NEGOTIATE_WINDOW", "STAGED_DEPLOY"}:
        return 3  # pending deploy risk
    return 0


def read(path: Path) -> dict:
    with _LOCK:
        data = _load(path)
        score = int(data.get("score", 0))
        return {
            "score": score,
            "delta": 0,
            "requires_human": score >= _THRESHOLD,
            "threshold": _THRESHOLD,
            "rolling_30d": data.get("history", [])[-30:],
        }


def update(path: Path, action: str, was_fixed: bool = False) -> dict:
    with _LOCK:
        data = _load(path)
        prev = int(data.get("score", 0))
        delta = _delta(action, was_fixed)
        score = max(0, min(100, prev + delta))
        data["score"] = score
        hist = data.get("history", [])
        hist.append(
            {
                "ts": datetime.utcnow().isoformat(),
                "action": action,
                "delta": delta,
                "score": score,
            }
        )
        data["history"] = hist[-200:]
        data["last_update"] = data["history"][-1]["ts"]
        _save(path, data)
        return {
            "score": score,
            "delta": delta,
            "requires_human": score >= _THRESHOLD,
            "threshold": _THRESHOLD,
            "rolling_30d": [h["score"] for h in hist[-30:]],
        }


def reset(path: Path, to: int = 28) -> dict:
    with _LOCK:
        data = {
            "score": to,
            "history": [
                {"ts": datetime.utcnow().isoformat(), "action": "RESET", "delta": 0, "score": to}
            ],
            "last_update": datetime.utcnow().isoformat(),
        }
        _save(path, data)
        return read(path)
