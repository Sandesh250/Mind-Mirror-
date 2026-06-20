"""Deadline-aware deployment window engine (spec §10)."""
from __future__ import annotations

from datetime import datetime, timedelta


def _simple_fix_classes() -> set[str]:
    return {"sql injection", "sql injection_concat", "sql injection_fstring"}


def _classify_fix(vulnerabilities: list[dict]) -> tuple[str, str]:
    """Return (complexity, preview). Complexity: simple | environment | refactor | dependency | none."""
    if not vulnerabilities:
        return ("none", "")
    top = vulnerabilities[0]
    cat = str(top.get("category", "")).lower()
    title = str(top.get("title", "")).lower()

    if "sql" in title or "sql" in cat:
        return (
            "simple",
            'cursor.execute("SELECT * FROM users WHERE id=%s", (user_id,))',
        )
    if "secret" in cat or "credential" in title:
        return (
            "environment",
            'db_password = os.environ["DB_PASSWORD"]  # rotate the leaked value first',
        )
    if "dependency" in cat or "outdated" in title or "cve" in title:
        return ("dependency", "# bump the package version and run the test suite")
    if "rce" in cat or "exec" in title or "eval" in title:
        return ("refactor", "# replace dynamic execution with an explicit dispatch table")
    if "crypto" in cat:
        return (
            "simple",
            "hashlib.sha256(data.encode('utf-8')).hexdigest()",
        )
    return ("refactor", "# multi-line refactor required — not a one-liner")


def evaluate(
    risk: dict,
    push_time: datetime,
    deadline: datetime,
    blast: dict,
) -> dict:
    hours = (deadline - push_time).total_seconds() / 3600.0
    exposed = risk["exposed_secrets"]
    score = risk["risk_score"]
    user_impact = blast.get("user_impact_pct", 0)
    fix_complexity, fix_preview = _classify_fix(risk["vulnerabilities"])

    # --- TIGHT MODE ---
    if hours < 2:
        if score >= 80 or exposed:
            return _wrap(
                mode="tight",
                action="BLOCK_BUILD",
                hours=hours,
                reason="No time buffer for this level of risk — block.",
                fix_complexity=fix_complexity,
                fix_preview=None,
            )
        if score >= 60:
            if user_impact > 50:
                return _wrap(
                    mode="tight",
                    action="BLOCK_BUILD",
                    hours=hours,
                    reason=f"High risk + {user_impact}% blast. Too late to gamble.",
                    fix_complexity=fix_complexity,
                    fix_preview=None,
                )
            return _wrap(
                mode="tight",
                action="ALERT_TEAM",
                hours=hours,
                reason="High risk but contained blast — alert the team, don't block.",
                fix_complexity=fix_complexity,
                fix_preview=None,
            )
        if score >= 40:
            if fix_complexity in {"simple", "environment"}:
                return _wrap(
                    mode="tight",
                    action="AUTO_FIX",
                    hours=hours,
                    reason="Simple one-line fix — auto-applied, push continues.",
                    fix_complexity=fix_complexity,
                    fix_preview=fix_preview,
                )
            return _wrap(
                mode="tight",
                action="BLOCK_BUILD",
                hours=hours,
                reason="Complex fix with no test window left — block rather than ship blind.",
                fix_complexity=fix_complexity,
                fix_preview=None,
            )
        return _wrap(
            mode="tight",
            action="PASS",
            hours=hours,
            reason="Low risk — proceed with production monitoring armed.",
            fix_complexity="none",
            fix_preview=None,
        )

    # --- COMFORTABLE MODE ---
    optimal = _optimal_window(push_time, deadline)
    if exposed or score >= 80:
        return _wrap(
            mode="comfortable",
            action="BLOCK_BUILD",
            hours=hours,
            reason="Critical severity — never offer a deployment window for this.",
            fix_complexity=fix_complexity,
            fix_preview=None,
            window_start=None,
        )
    if score >= 60:
        return _wrap(
            mode="comfortable",
            action="NEGOTIATE_WINDOW",
            hours=hours,
            reason=(
                f"High risk with a safe path: deploy at {optimal.strftime('%H:%M')} "
                "with a 5% canary and auto-rollback armed."
            ),
            fix_complexity=fix_complexity,
            fix_preview=fix_preview,
            window_start=optimal,
            canary=[
                {"name": "Canary", "traffic_pct": 5, "duration_min": 10,
                 "health_checks": ["error_rate < 1.1× baseline", "p99 latency < 1.1× baseline", "crash rate = 0"]},
                {"name": "Rollback if fail", "traffic_pct": 0, "duration_min": 2,
                 "health_checks": ["auto revert via pre-armed plan"]},
            ],
        )
    if score >= 40:
        return _wrap(
            mode="comfortable",
            action="STAGED_DEPLOY",
            hours=hours,
            reason=(
                f"Medium risk — staged rollout at {optimal.strftime('%H:%M')}: "
                "5% → 25% → 100% with rollback armed."
            ),
            fix_complexity=fix_complexity,
            fix_preview=fix_preview,
            window_start=optimal,
            canary=[
                {"name": "Canary", "traffic_pct": 5, "duration_min": 10,
                 "health_checks": ["error_rate", "p99 latency", "crash rate"]},
                {"name": "Staged", "traffic_pct": 25, "duration_min": 20,
                 "health_checks": ["error_rate", "p99 latency", "crash rate"]},
                {"name": "Full rollout", "traffic_pct": 100, "duration_min": 30,
                 "health_checks": ["continuous monitoring"]},
            ],
        )
    return _wrap(
        mode="comfortable",
        action="PASS",
        hours=hours,
        reason=(
            "Clean change — approve with minor fixes attached as non-blocking recommendations."
        ),
        fix_complexity=fix_complexity,
        fix_preview=fix_preview,
        window_start=optimal,
    )


def _optimal_window(push_time: datetime, deadline: datetime) -> datetime:
    """Next 02:00 local time between push and deadline (lowest-traffic window)."""
    target = push_time.replace(hour=2, minute=0, second=0, microsecond=0)
    if target <= push_time:
        target += timedelta(days=1)
    if target >= deadline:
        # deadline is too close — fall back to 30 min buffer
        target = push_time + timedelta(minutes=30)
    return target


def _wrap(
    *,
    mode: str,
    action: str,
    hours: float,
    reason: str,
    fix_complexity: str,
    fix_preview: str | None = None,
    window_start: datetime | None = None,
    canary: list[dict] | None = None,
) -> dict:
    return {
        "mode": mode,
        "action": action,
        "hours_available": round(hours, 2),
        "window_start": window_start.isoformat() if window_start else None,
        "canary_plan": canary or [],
        "fix_complexity": fix_complexity,
        "fix_preview": fix_preview,
        "reasoning": reason,
    }
