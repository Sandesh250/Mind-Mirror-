"""Compute blast radius — what breaks, for whom, for how long."""
from __future__ import annotations

import re

# Service dependency graph — see spec section 8.
SERVICES: dict[str, dict] = {
    "auth_service":          {"sessions": 100, "recovery": 15, "depends_on": ["db_service"],       "data": ["Credentials", "PII"]},
    "api_gateway":           {"sessions": 100, "recovery": 5,  "depends_on": ["auth_service"],     "data": ["Traffic metadata"]},
    "user_service":          {"sessions": 67,  "recovery": 10, "depends_on": ["db_service"],       "data": ["PII"]},
    "payment_service":       {"sessions": 23,  "recovery": 25, "depends_on": ["db_service", "auth_service"], "data": ["PCI-DSS"]},
    "checkout_flow":         {"sessions": 23,  "recovery": 20, "depends_on": ["payment_service"],  "data": ["PCI-DSS", "PII"]},
    "subscription_service":  {"sessions": 19,  "recovery": 15, "depends_on": ["payment_service"],  "data": ["PCI-DSS"]},
    "profile_api":           {"sessions": 45,  "recovery": 8,  "depends_on": ["user_service"],     "data": ["PII"]},
    "recommendation_engine": {"sessions": 31,  "recovery": 12, "depends_on": ["user_service"],     "data": ["Behavioural"]},
    "db_service":            {"sessions": 100, "recovery": 45, "depends_on": [],                   "data": ["PII", "PCI-DSS", "HIPAA", "Credentials"]},
}


def _match_services(code: str) -> list[str]:
    hits: list[str] = []
    text = code.lower()

    def add(svc: str) -> None:
        if svc in SERVICES and svc not in hits:
            hits.append(svc)

    if re.search(r"(sql|query|execute|cursor|select\s+|insert\s+|update\s+|delete\s+)", text):
        add("user_service")
    if re.search(r"(password|secret|auth|login|session|token)", text):
        add("auth_service")
    if re.search(r"(payment|charge|amount|invoice|billing|checkout)", text):
        add("payment_service")
        add("checkout_flow")
    if re.search(r"(\bexec\b|\beval\b|os\.system|subprocess)", text):
        add("db_service")
        add("auth_service")
        add("user_service")
    if re.search(r"(user_id|profile|email|account)", text):
        add("user_service")
        add("profile_api")
    if re.search(r"(recommend|search|feed)", text):
        add("recommendation_engine")
    if re.search(r"(aws|credential|private[\s_-]?key)", text):
        add("db_service")
        add("auth_service")
    return hits


def _downstream(services: list[str]) -> list[str]:
    out: set[str] = set()
    for svc in services:
        for other, meta in SERVICES.items():
            if svc in meta["depends_on"]:
                out.add(other)
    return sorted(out - set(services))


def calculate(code: str, exposed_secrets: bool, severity: str) -> dict:
    affected = _match_services(code)

    # If no service matched but there's risk, assume user_service
    if not affected and severity in {"high", "critical"}:
        affected = ["user_service"]

    # Secrets exposed blasts everything
    if exposed_secrets:
        affected = list(SERVICES.keys())

    downstream = _downstream(affected)
    all_affected = list(dict.fromkeys(affected + downstream))

    # User impact — use max of affected services (not sum, they overlap)
    user_impact = max((SERVICES[s]["sessions"] for s in all_affected), default=0)
    # Recovery is the slowest single service (parallel recovery)
    recovery = max((SERVICES[s]["recovery"] for s in all_affected), default=0)

    data_at_risk: list[dict] = []
    for s in all_affected:
        for cat in SERVICES[s]["data"]:
            data_at_risk.append(
                {"service": s, "category": cat, "estimated_records": _records_for(cat)}
            )

    narrative = _narrative(all_affected, user_impact, recovery, exposed_secrets, severity)

    return {
        "user_impact_pct": user_impact,
        "affected_services": affected,
        "downstream_services": downstream,
        "recovery_minutes": recovery,
        "data_at_risk": data_at_risk[:8],  # cap for readability
        "narrative": narrative,
    }


_RECORDS = {
    "Credentials": 48000,
    "PII": 50000,
    "PCI-DSS": 12000,
    "HIPAA": 800,
    "Traffic metadata": 250000,
    "Behavioural": 120000,
    "Operational": 10000,
}


def _records_for(category: str) -> int:
    return _RECORDS.get(category, 5000)


def _narrative(services: list[str], pct: int, recovery: int, secrets: bool, sev: str) -> str:
    if not services:
        return "No downstream services are affected by this change."
    head = (
        f"If this ships and breaks, {pct}% of active user sessions are affected"
        f" and recovery takes ~{recovery} minutes."
    )
    body = "Reach: " + ", ".join(services[:5]) + ("…" if len(services) > 5 else "") + "."
    if secrets:
        body += " Secrets are exposed — treat every downstream service as compromised."
    elif sev == "critical":
        body += " Severity is critical — this cannot be allowed through."
    return head + " " + body
