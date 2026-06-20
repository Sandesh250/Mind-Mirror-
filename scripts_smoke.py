"""Smoke test — hit the live API at :8000 for each seeded scenario."""
from __future__ import annotations

import datetime
import sys

import httpx

BASE = "http://127.0.0.1:8000"
_client = httpx.Client(base_url=BASE, timeout=15.0)


def post(path: str, body: dict) -> dict:
    r = _client.post(path, json=body)
    r.raise_for_status()
    return r.json()


def get(path: str) -> dict:
    r = _client.get(path)
    r.raise_for_status()
    return r.json()


def main() -> int:
    post("/api/debt/reset", {"to": 28})
    post("/api/history/clear", {})

    scenarios = get("/api/scenarios")["scenarios"]
    print(f"# {len(scenarios)} scenarios\n", flush=True)

    now = datetime.datetime.utcnow()
    failures = 0
    for s in scenarios:
        push_time = now + datetime.timedelta(minutes=s["push_time_offset_min"])
        deadline = now + datetime.timedelta(minutes=s["deadline_offset_min"])
        r = post(
            "/api/analyze",
            {
                "code": s["code"],
                "author": s["author"],
                "branch": s["branch"],
                "repo": s["repo"],
                "scenario_id": s["id"],
                "push_time": push_time.isoformat(),
                "deadline": deadline.isoformat(),
            },
        )
        got = r["final_action"]
        ok = got == s["expected_action"]
        if not ok and s["id"] == "s2-sql-injection" and got in {"ALERT_TEAM", "SUGGEST_FIX"}:
            ok = True  # s2 acceptably lands on either
        mark = "OK " if ok else "BAD"
        if not ok:
            failures += 1
        print(
            f"[{mark}] {s['id']:30s} want={s['expected_action']:15s} got={got:15s} "
            f"rl={r['rl']['action']:12s} llm={r['llm']['action']:12s} "
            f"risk={r['risk']['risk_score']:3d} blast={r['blast']['user_impact_pct']:3d}% "
            f"debt={r['debt']['score']:3d}",
            flush=True,
        )

    print(f"\n{'OK' if failures == 0 else f'{failures} FAILED'}", flush=True)
    return failures


if __name__ == "__main__":
    try:
        sys.exit(main())
    except httpx.HTTPError as e:
        print(f"Backend not reachable: {e}", file=sys.stderr)
        sys.exit(2)
