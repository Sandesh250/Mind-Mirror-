"""Pre-armed rollback plan (spec §13)."""
from __future__ import annotations


_SERVICE_STEPS = {
    "auth_service": "Invalidate session store, rotate service JWT signing key.",
    "payment_service": "Pause new charges, refund in-flight PaymentIntents, notify risk team.",
    "checkout_flow": "Disable checkout entrypoint and surface the status banner.",
    "subscription_service": "Freeze renewals for the affected cohort.",
    "user_service": "Clear user-cache; re-seed read replicas from primary.",
    "profile_api": "Disable write endpoints; force-refresh avatar CDN.",
    "db_service": "Confirm replication lag < 2s, roll migrations backward.",
    "api_gateway": "Drain traffic, reload config, verify 5xx falls below 0.5%.",
    "recommendation_engine": "Fall back to last stable model snapshot.",
}


def generate(blast: dict, branch: str, commit_hint: str = "HEAD") -> dict:
    services = blast.get("affected_services", []) + blast.get("downstream_services", [])
    services = list(dict.fromkeys(services))

    steps = [_SERVICE_STEPS[s] for s in services if s in _SERVICE_STEPS]
    if not steps:
        steps = ["Restart the affected deployment; no service-specific steps required."]

    health = [
        "GET /health returns 200 within 30s of revert",
        "error_rate settles within ± baseline × 1.05 over 5 minutes",
        "p99 latency returns to baseline within 10 minutes",
    ]

    return {
        "git_command": f"git revert {commit_hint} --no-edit && git push origin {branch}",
        "recovery_minutes": blast.get("recovery_minutes", 15),
        "steps": steps[:6],
        "health_checks": health,
        "notify_channels": ["#oncall-engineering", "PagerDuty · SEV-2", "statuspage.io"],
        "affected_services": services,
    }
