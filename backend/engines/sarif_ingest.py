"""Ingest standard SARIF 2.1.0 scanner output and triage it into MindMirror's
internal risk shape.

This is the "Universal ASPM" entry point: let commodity scanners (Semgrep,
Checkov, Trufflehog, Snyk — all emit SARIF) find the bugs, and let MindMirror
be the intelligent triage layer. The value here is triage, not detection:
dedup repeated alerts, drop findings the team already suppressed, normalize
severity/category, and aggregate into one RiskResult that flows through the
existing rl/llm/arbiter pipeline unchanged.

Pure functions, no I/O.
"""
from __future__ import annotations

import json
import re

from .risk_engine import Finding, RiskResult, _SEVERITY_ORDER, aggregate_score, top_severity

# SARIF result.level -> our severity, used when no numeric security-severity.
_LEVEL_TO_SEV = {"error": "high", "warning": "medium", "note": "low", "none": "info"}

# First matching pattern (over ruleId + tags + message) wins the category,
# reusing risk_engine's taxonomy so downstream logic treats it identically.
# exec/eval are anchored so they don't match inside execution/evaluation
# (common in IaC "execution role" rules, which must fall through to iac/auth).
_CATEGORY_RULES: list[tuple[str, str]] = [
    (r"secret|credential|password|token|api[_-]?key|private[_-]?key", "secret"),
    (r"sql|injection|xxe|ssrf|ldap|xpath|tainted", "injection"),
    (r"\brce\b|command|\bexec\b|\beval\b|deserial|pickle|unsafe[_-]?reflection", "rce"),
    (r"crypto|cipher|hash|md5|sha1|weak[_-]?random|tls|ssl", "crypto"),
    (r"depend|cve|vulnerable[_-]?(?:package|component)|outdated|license", "dependency"),
    (r"iac|terraform|kubernetes|k8s|dockerfile|cloudformation|checkov", "iac"),
    (r"auth|access[_-]?control|authoriz|permission|privilege", "auth"),
]


def _is_suppressed(result: dict) -> bool:
    """True only if the finding is actually suppressed. SARIF suppressions
    carry a status; 'rejected'/'underReview' mean the finding is still active.
    An absent status defaults to 'accepted' (suppressed) per the SARIF spec.
    """
    sups = result.get("suppressions")
    if not isinstance(sups, list) or not sups:
        return False
    return any(
        str((s or {}).get("status", "accepted")).lower() == "accepted" for s in sups
    )


def _coerce_line(raw: object) -> int:
    """SARIF startLine should be an int, but some tools emit floats/strings."""
    try:
        return int(raw)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return 0


def _severity(result: dict, rule: dict) -> str:
    """Prefer numeric security-severity (CVSS-like 0-10); else map SARIF level."""
    raw = (result.get("properties") or {}).get("security-severity")
    if raw is None:
        raw = (rule.get("properties") or {}).get("security-severity")
    if raw is not None:
        try:
            v = float(raw)
            if v >= 9.0:
                return "critical"
            if v >= 7.0:
                return "high"
            if v >= 4.0:
                return "medium"
            return "low"
        except (TypeError, ValueError):
            pass
    level = result.get("level") or (rule.get("defaultConfiguration") or {}).get("level")
    return _LEVEL_TO_SEV.get(str(level or "warning").lower(), "medium")


def _category(rule_id: str, tags: list[str], message: str) -> str:
    hay = " ".join([rule_id, " ".join(tags), message]).lower()
    for pattern, cat in _CATEGORY_RULES:
        if re.search(pattern, hay):
            return cat
    return "config"


def ingest(sarif_json: str) -> tuple[RiskResult, dict, str]:
    """Parse + triage SARIF. Returns (risk_result, triage_counts, context).

    `context` is a synthesized code-ish blob (file:line + snippet per finding)
    used only to feed blast_radius / ast_parser / llm_agent, which expect a
    source string. Raises ValueError on malformed SARIF.
    """
    try:
        doc = json.loads(sarif_json)
    except (json.JSONDecodeError, TypeError) as e:
        raise ValueError(f"Invalid SARIF JSON: {e}") from e

    tools: list[str] = []
    ingested = 0
    suppressed = 0
    duplicates = 0
    seen: dict[tuple, Finding] = {}
    context_lines: list[str] = []

    for run in doc.get("runs") or []:
        driver = (run.get("tool") or {}).get("driver") or {}
        if driver.get("name"):
            tools.append(driver["name"])
        rules = [r for r in (driver.get("rules") or []) if isinstance(r, dict)]
        rules_by_id = {r["id"]: r for r in rules if r.get("id")}

        for result in run.get("results") or []:
            ingested += 1
            rule_id = (
                result.get("ruleId") or (result.get("rule") or {}).get("id") or "unknown"
            )

            # Drop already-triaged noise: actually-suppressed findings and level "none".
            if _is_suppressed(result) or str(result.get("level") or "").lower() == "none":
                suppressed += 1
                continue

            rule = rules_by_id.get(rule_id)
            if rule is None:
                idx = result.get("ruleIndex")
                if isinstance(idx, int) and 0 <= idx < len(rules):
                    rule = rules[idx]
            rule = rule or {}

            message = (result.get("message") or {}).get("text") or rule_id
            locations = result.get("locations") or []
            phys = ((locations[0] if locations else {}) or {}).get("physicalLocation") or {}
            file = (phys.get("artifactLocation") or {}).get("uri") or "unknown"
            region = phys.get("region") or {}
            line = _coerce_line(region.get("startLine"))
            snippet = (region.get("snippet") or {}).get("text") or ""

            key = (rule_id, file, line)
            if key in seen:
                duplicates += 1
                continue

            tags = (rule.get("properties") or {}).get("tags") or []
            fix_hint = (
                (rule.get("help") or {}).get("text")
                or (rule.get("fullDescription") or {}).get("text")
                or ""
            )
            seen[key] = Finding(
                id=f"sarif-{len(seen) + 1}",
                title=str(message).splitlines()[0][:120],
                severity=_severity(result, rule),
                line=line,
                evidence=f"{file}:{line} {snippet or message}".strip()[:300],
                category=_category(rule_id, tags, str(message)),
                fix_hint=str(fix_hint).strip()[:300],
            )
            # Context drives blast_radius / ast_parser / llm_agent, which expect
            # real code. Use the snippet only (not the file path) so service
            # keywords match actual code, not directory names.
            context_lines.append((snippet or str(message)).strip())

    # Worst-severity first so vulnerabilities[0] (used for fix classification)
    # is the most severe; reuses risk_engine's ordering, no parallel table.
    findings = sorted(
        seen.values(),
        key=lambda f: _SEVERITY_ORDER.index(f.severity) if f.severity in _SEVERITY_ORDER else len(_SEVERITY_ORDER),
    )
    triage = {
        "tool": ", ".join(dict.fromkeys(tools)) or "unknown",
        "ingested": ingested,
        "suppressed": suppressed,
        "duplicates": duplicates,
        "kept": len(findings),
    }
    return _aggregate(findings), triage, "\n".join(context_lines)


def _aggregate(findings: list[Finding]) -> RiskResult:
    """Roll findings into a RiskResult, reusing risk_engine's scoring + ordering
    so SARIF and source-scan paths can never drift. No user-input boost here —
    SARIF has no source to detect adjacency against.
    """
    exposed = any(f.category == "secret" for f in findings)
    score = aggregate_score(findings, exposed_secrets=exposed)
    top_sev = top_severity(findings)
    vuln_type = findings[0].title if findings else "no issues detected"
    summary = (
        f"{len(findings)} finding(s) after SARIF triage — top severity "
        f"{top_sev} ({vuln_type})."
        if findings
        else "No actionable findings after SARIF triage."
    )
    return RiskResult(
        risk_score=score,
        findings=findings,
        exposed_secrets=exposed,
        vuln_type=vuln_type,
        severity=top_sev,
        summary=summary,
    )
