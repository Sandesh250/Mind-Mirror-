"""Historical blame intelligence — tracks authors, repos, and vuln patterns."""
from __future__ import annotations

import json
import threading
from datetime import datetime, timedelta
from pathlib import Path

_LOCK = threading.RLock()


def _load(path: Path) -> dict:
    if not path.exists():
        return {"entries": []}
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except Exception:
        return {"entries": []}


def _save(path: Path, data: dict) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2), encoding="utf-8")


def _weight(occurrences: int) -> int:
    if occurrences >= 3:
        return 12
    if occurrences == 2:
        return 8
    if occurrences == 1:
        return 4
    return 0


def lookup(path: Path, author: str, vuln_type: str) -> dict:
    with _LOCK:
        data = _load(path)
        entries = data.get("entries", [])
        cutoff = datetime.utcnow() - timedelta(days=30)
        # Count exact author+vuln_type matches in the last 30 days
        recent = [
            e
            for e in entries
            if e.get("author") == author
            and _matches_type(e.get("vuln_type", ""), vuln_type)
            and _ts(e.get("ts")) >= cutoff
        ]
        history = [
            {
                "timestamp": e.get("ts"),
                "action": e.get("action"),
                "vuln_type": e.get("vuln_type"),
                "branch": e.get("branch"),
            }
            for e in entries
            if e.get("author") == author
        ][-6:]
        occurrences = len(recent)
        return {
            "occurrences": occurrences,
            "weight": _weight(occurrences),
            "pattern": vuln_type,
            "history": history,
        }


def record(
    path: Path, author: str, branch: str, vuln_type: str, action: str
) -> None:
    with _LOCK:
        data = _load(path)
        entries = data.get("entries", [])
        entries.append(
            {
                "ts": datetime.utcnow().isoformat(),
                "author": author,
                "branch": branch,
                "vuln_type": vuln_type,
                "action": action,
            }
        )
        data["entries"] = entries[-500:]
        _save(path, data)


def all_authors(path: Path) -> list[dict]:
    with _LOCK:
        data = _load(path)
        entries = data.get("entries", [])
        by_author: dict[str, dict] = {}
        cutoff = datetime.utcnow() - timedelta(days=30)
        for e in entries:
            if _ts(e.get("ts")) < cutoff:
                continue
            author = e.get("author", "unknown")
            bucket = by_author.setdefault(
                author, {"author": author, "patterns": {}, "occurrences": 0}
            )
            vt = e.get("vuln_type", "unknown")
            bucket["patterns"][vt] = bucket["patterns"].get(vt, 0) + 1
            bucket["occurrences"] += 1
        out: list[dict] = []
        for v in by_author.values():
            top_pattern = max(v["patterns"].items(), key=lambda kv: kv[1])[0] if v["patterns"] else ""
            out.append(
                {
                    "author": v["author"],
                    "pattern": top_pattern,
                    "occurrences": v["occurrences"],
                    "weight": _weight(max(v["patterns"].values()) if v["patterns"] else 0),
                }
            )
        return sorted(out, key=lambda r: r["occurrences"], reverse=True)


def _ts(v) -> datetime:
    if not v:
        return datetime.min
    try:
        return datetime.fromisoformat(v.replace("Z", ""))
    except Exception:
        return datetime.min


def _matches_type(stored: str, query: str) -> bool:
    s = (stored or "").lower()
    q = (query or "").lower()
    if not s or not q:
        return False
    if s == q:
        return True
    tokens = [t for t in q.split() if len(t) > 3]
    return any(t in s for t in tokens) or any(t in q for t in s.split() if len(t) > 3)
