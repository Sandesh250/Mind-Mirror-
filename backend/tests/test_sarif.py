"""SARIF triage test — pure ingest assertions + live end-to-end via :8000.

Run:  uv run python backend/tests/test_sarif.py   (backend must be on :8000)
"""
from __future__ import annotations

import json
import sys

import httpx

from backend.engines import sarif_ingest

# Fixture: 1 secret + an exact duplicate of it + 1 SQL finding + 1 suppressed.
# Expect: ingested=4, duplicates=1, suppressed=1, kept=2, exposed_secrets=True.
_SARIF = json.dumps({
    "version": "2.1.0",
    "runs": [{
        "tool": {"driver": {"name": "Trufflehog", "rules": [
            {"id": "aws-access-key", "properties": {"tags": ["secret"], "security-severity": "9.1"}},
            {"id": "sql-injection", "properties": {"tags": ["injection"], "security-severity": "7.5"}},
            {"id": "weak-hash", "properties": {"tags": ["crypto"], "security-severity": "3.0"}},
        ]}},
        "results": [
            {"ruleId": "aws-access-key", "level": "error",
             "message": {"text": "AWS access key committed"},
             "locations": [{"physicalLocation": {
                 "artifactLocation": {"uri": "app/config.py"},
                 "region": {"startLine": 12, "snippet": {"text": "AKIAIOSFODNN7EXAMPLE"}}}}]},
            # exact duplicate (same rule + file + line) -> collapsed
            {"ruleId": "aws-access-key", "level": "error",
             "message": {"text": "AWS access key committed"},
             "locations": [{"physicalLocation": {
                 "artifactLocation": {"uri": "app/config.py"},
                 "region": {"startLine": 12, "snippet": {"text": "AKIAIOSFODNN7EXAMPLE"}}}}]},
            {"ruleId": "sql-injection", "level": "error",
             "message": {"text": "SQL string concatenation"},
             "locations": [{"physicalLocation": {
                 "artifactLocation": {"uri": "app/db.py"},
                 "region": {"startLine": 40, "snippet": {"text": "\"SELECT * FROM u WHERE id=\" + uid"}}}}]},
            # already triaged by the team -> dropped
            {"ruleId": "weak-hash", "level": "warning",
             "suppressions": [{"kind": "external"}],
             "message": {"text": "MD5 used"},
             "locations": [{"physicalLocation": {
                 "artifactLocation": {"uri": "app/util.py"},
                 "region": {"startLine": 5}}}]},
        ],
    }],
})


def test_pure_ingest() -> int:
    risk, triage, _ctx = sarif_ingest.ingest(_SARIF)
    checks = {
        "tool": triage["tool"] == "Trufflehog",
        "ingested==4": triage["ingested"] == 4,
        "duplicates==1": triage["duplicates"] == 1,
        "suppressed==1": triage["suppressed"] == 1,
        "kept==2": triage["kept"] == 2,
        "exposed_secrets": risk.exposed_secrets is True,
        "severity==critical": risk.severity == "critical",  # 9.1 security-severity
    }
    fails = [k for k, ok in checks.items() if not ok]
    print(f"[pure ] triage={triage} severity={risk.severity} score={risk.risk_score}")
    for k in fails:
        print(f"  FAIL: {k}")
    return len(fails)


def test_edges() -> int:
    """Regression tests for the triage hardening fixes (#1-#4)."""
    doc = {
        "version": "2.1.0",
        "runs": [{
            "tool": {"driver": {"name": "Mixed", "rules": [
                {"id": "rejected-rule"},
                {"id": "iam-execution-role", "properties": {"tags": ["iac"]}},
            ]}},
            "results": [
                # #1: a REJECTED suppression means the finding is still active -> keep it.
                {"ruleId": "rejected-rule", "level": "warning",
                 "suppressions": [{"kind": "external", "status": "rejected"}],
                 "message": {"text": "still active"},
                 "locations": [{"physicalLocation": {
                     "artifactLocation": {"uri": "a.py"}, "region": {"startLine": 3}}}]},
                # #2: a null location entry must not crash ingest.
                {"ruleId": "iam-execution-role", "level": "error",
                 "message": {"text": "IAM execution role too broad"},
                 "locations": [None]},
                # #3: float startLine must coerce to int 12, not zero out.
                # #4: "execution" must NOT be miscategorized as rce.
                {"ruleId": "iam-execution-role", "level": "warning",
                 "message": {"text": "floatline"},
                 "locations": [{"physicalLocation": {
                     "artifactLocation": {"uri": "b.tf"}, "region": {"startLine": 12.0}}}]},
            ],
        }],
    }
    risk, triage, _ = sarif_ingest.ingest(json.dumps(doc))
    by_title = {f.title: f for f in risk.findings}
    iam = next((f for f in risk.findings if f.title.startswith("IAM execution")), None)
    checks = {
        "rejected suppression kept": triage["kept"] == 3 and triage["suppressed"] == 0,
        "null location no crash": iam is not None,
        "float startLine coerced to 12": by_title.get("floatline") is not None
            and by_title["floatline"].line == 12,
        "execution NOT rce": iam is not None and iam.category != "rce",
    }
    fails = [k for k, ok in checks.items() if not ok]
    print(f"[edges] kept={triage['kept']} suppressed={triage['suppressed']} "
          f"iam_category={iam.category if iam else None}")
    for k in fails:
        print(f"  FAIL: {k}")
    return len(fails)


def test_live() -> int:
    try:
        r = httpx.post(
            "http://127.0.0.1:8000/api/analyze/sarif",
            json={"sarif_json": _SARIF, "author": "dev", "branch": "feature/x", "repo": "acme/api"},
            timeout=20.0,
        )
        r.raise_for_status()
    except httpx.HTTPError as e:
        print(f"[live ] backend not reachable / error: {e}")
        return 1
    body = r.json()
    checks = {
        "final_action==BLOCK_BUILD": body["final_action"] == "BLOCK_BUILD",
        "risk.exposed_secrets": body["risk"]["exposed_secrets"] is True,
        "triage.kept==2": body["triage"]["kept"] == 2,
        "transcript==3": len(body["debate"]["transcript"]) == 3,
    }
    fails = [k for k, ok in checks.items() if not ok]
    print(f"[live ] final={body['final_action']} triage={body['triage']} "
          f"rl={body['rl']['action']} llm={body['llm']['action']}")
    for k in fails:
        print(f"  FAIL: {k}")
    return len(fails)


if __name__ == "__main__":
    fails = test_pure_ingest() + test_edges() + test_live()
    print("\n" + ("OK" if fails == 0 else f"{fails} FAILED"))
    sys.exit(1 if fails else 0)
