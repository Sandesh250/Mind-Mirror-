"""Sanity tests — exercise the full /api/analyze pipeline for each scenario."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from pathlib import Path

from fastapi.testclient import TestClient

from backend.main import app

ROOT = Path(__file__).resolve().parent.parent
SCENARIOS = json.loads((ROOT / "data" / "scenarios.json").read_text(encoding="utf-8"))["scenarios"]


def _run(client: TestClient, scenario: dict) -> dict:
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    push_time = now + timedelta(minutes=int(scenario.get("push_time_offset_min", 0)))
    deadline = now + timedelta(minutes=int(scenario["deadline_offset_min"]))
    body = {
        "code": scenario["code"],
        "author": scenario["author"],
        "branch": scenario["branch"],
        "repo": scenario["repo"],
        "push_time": push_time.isoformat(),
        "deadline": deadline.isoformat(),
        "scenario_id": scenario["id"],
    }
    resp = client.post("/api/analyze", json=body)
    resp.raise_for_status()
    return resp.json()


def test_all_scenarios():
    client = TestClient(app)
    # reset debt so tests are idempotent
    client.post("/api/debt/reset", json={"to": 28})
    client.post("/api/history/clear")

    results: dict[str, dict] = {}
    for s in SCENARIOS:
        r = _run(client, s)
        results[s["id"]] = r
        print(
            f"\n== {s['id']} ==\n"
            f"  expected:    {s['expected_action']}\n"
            f"  risk:        {r['risk']['risk_score']} ({r['risk']['severity']})\n"
            f"  rl action:   {r['rl']['action']}\n"
            f"  llm action:  {r['llm']['action']}\n"
            f"  window:      {r['window']['mode']} / {r['window']['action']}\n"
            f"  FINAL:       {r['final_action']}\n"
            f"  blast:       {r['blast']['user_impact_pct']}% sessions\n"
            f"  debt:        {r['debt']['score']} (Δ{r['debt']['delta']:+d})"
        )

    assert results["s1-aws-secret"]["final_action"] == "BLOCK_BUILD"
    assert results["s2-sql-injection"]["final_action"] in {"SUGGEST_FIX", "ALERT_TEAM"}
    assert results["s3-obfuscated-exec"]["final_action"] == "BLOCK_BUILD"
    assert results["s4-tight-deadline"]["final_action"] == "AUTO_FIX"
    assert results["s5-comfortable-window"]["final_action"] == "STAGED_DEPLOY"

    # debate must always produce 3 transcript lines
    for r in results.values():
        assert len(r["debate"]["transcript"]) == 3

    # risk debt must be a number within 0..100
    for r in results.values():
        assert 0 <= r["debt"]["score"] <= 100


if __name__ == "__main__":
    test_all_scenarios()
    print("\nAll scenarios passed end-to-end invariants.")
