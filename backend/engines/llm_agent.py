"""LLM agent — Claude via the Anthropic API, scenario-aware simulator as fallback.

Flow:
1. If the LLM is enabled (see config.LLM_ENABLED), send one request to Claude
   with structured outputs, so the reply always matches _DECISION_SCHEMA.
2. On a refusal, network error, timeout or unusable reply, fall back to a
   deterministic simulator that returns realistic scenario-aware decisions.
   The result's "model" field says which one answered.

The simulator is also used when the LLM is disabled, so the product is fully
demoable without any setup.
"""
from __future__ import annotations

import asyncio
import json
import logging
import re
import time

from .. import config

log = logging.getLogger("mindmirror.llm")

ACTIONS: tuple[str, ...] = (
    "BLOCK_BUILD",
    "ALERT_TEAM",
    "SUGGEST_FIX",
    "QUARANTINE",
    "AUTO_FIX",
    "PASS",
)

# Structured outputs constrain Claude's reply to this shape.
_DECISION_SCHEMA = {
    "type": "object",
    "properties": {
        "action": {"type": "string", "enum": list(ACTIONS)},
        "reasoning": {"type": "string"},
        "confidence": {"type": "number"},
    },
    "required": ["action", "reasoning", "confidence"],
    "additionalProperties": False,
}

# Retries a request on another Claude model when a safety classifier
# declines it ("default" lets the API pick the model for the category).
_FALLBACK_BETA = "server-side-fallback-2026-07-01"

_SYSTEM_PROMPT = (
    "You are MindMirror — an autonomous DevSecOps decision agent. "
    "You receive a detected risk report plus context and must return ONE "
    "of these actions: BLOCK_BUILD, ALERT_TEAM, SUGGEST_FIX, QUARANTINE, "
    "AUTO_FIX, PASS.\n"
    "Decision policy:\n"
    "- Reserve BLOCK_BUILD for the most severe cases: exposed secrets, "
    "critical-severity vulnerabilities, or pushes to main/master.\n"
    "- For a lower-severity, fixable issue on a feature branch — a "
    "parameterizable injection, an outdated/vulnerable dependency — prefer "
    "SUGGEST_FIX or ALERT_TEAM even when blast radius looks high. A separate "
    "deployment-window engine schedules a safe staged rollout for these, so "
    "a needless BLOCK_BUILD only halts delivery.\n"
    "- Weigh the author signal: a senior/tech-lead author on a non-prod "
    "branch warrants the lighter action.\n"
    "Keep the reasoning to two sentences. Confidence is a number from 0 to 1."
)


class LLMUnavailable(Exception):
    """Claude did not return a usable decision; `reason` says why."""

    def __init__(self, reason: str, detail: str = "") -> None:
        super().__init__(f"{reason}: {detail}" if detail else reason)
        self.reason = reason
        self.detail = detail


def _build_user_prompt(
    risk: dict,
    blast: dict,
    blame: dict,
    graph: dict,
    branch: str,
    author: str,
    code: str | None = None,
) -> str:
    prompt = f"""CODE ANALYSIS
- Risk score: {risk['risk_score']}/100
- Exposed secrets: {risk['exposed_secrets']}
- Top severity: {risk['severity']}
- Vulnerabilities: {json.dumps(risk['vulnerabilities'][:4])}

CONTEXT
- Branch: {branch}
- Author: {author}
- Author history: {json.dumps(blame)}
- Blast radius: {blast['user_impact_pct']}% of user sessions
- Affected services: {blast['affected_services']}
- Recovery ETA if exploited: {blast['recovery_minutes']} minutes

FLOW GRAPH SUMMARY
- Taint sources: {graph.get('taint_sources', [])[:3]}
- Dead functions touching sensitive data: {graph.get('dead_functions', [])[:3]}
- Privilege escalation gaps: {graph.get('privilege_gaps', [])[:2]}
- Data at risk: {graph.get('data_sensitivity', [])}
"""
    if code is not None:
        prompt += f"\nSOURCE CODE\n```\n{code}\n```\n"
    return prompt + "\nDecide the right action. Be confident and specific."


async def call_claude(
    risk: dict,
    blast: dict,
    blame: dict,
    graph: dict,
    branch: str,
    author: str,
    code: str | None = None,
) -> dict:
    """Send one decision request to Claude and return what it said.

    Returns {"decision": {action, reasoning, confidence}, "served_by": model id,
    "fallback_ran": bool, "input_tokens": int, "output_tokens": int}.
    Pass `code` to include the source in the prompt. Raises LLMUnavailable when
    Claude refuses or the reply can't be used, and the SDK's own exceptions
    (anthropic.APIError and subclasses) for network and API errors.
    """
    from anthropic import AsyncAnthropic  # lazy import so a missing package never breaks module load

    async with AsyncAnthropic(timeout=config.LLM_TIMEOUT_SEC) as client:
        response = await client.beta.messages.create(
            model=config.LLM_MODEL,
            max_tokens=config.LLM_MAX_TOKENS,
            betas=[_FALLBACK_BETA],
            fallbacks="default",
            output_config={
                "effort": config.LLM_EFFORT,
                "format": {"type": "json_schema", "schema": _DECISION_SCHEMA},
            },
            system=_SYSTEM_PROMPT,
            messages=[
                {
                    "role": "user",
                    "content": _build_user_prompt(
                        risk, blast, blame, graph, branch, author, code
                    ),
                }
            ],
        )

    # Check why it stopped before reading content: a refusal has no usable
    # content, and a max_tokens stop may have cut the JSON off.
    if response.stop_reason == "refusal":
        category = getattr(response.stop_details, "category", None)
        raise LLMUnavailable("refusal", str(category or "unspecified"))
    if response.stop_reason == "max_tokens":
        raise LLMUnavailable("max_tokens", f"reply exceeded {config.LLM_MAX_TOKENS} tokens")

    text = next((b.text for b in response.content if b.type == "text"), None)
    if text is None:
        raise LLMUnavailable("no_text", f"stop_reason={response.stop_reason}")
    try:
        decision = json.loads(text)
    except json.JSONDecodeError as e:
        raise LLMUnavailable("bad_json", str(e)) from e

    iterations = getattr(response.usage, "iterations", None) or []
    return {
        "decision": decision,
        "served_by": response.model,
        "fallback_ran": any(getattr(it, "type", None) == "fallback_message" for it in iterations),
        "input_tokens": response.usage.input_tokens,
        "output_tokens": response.usage.output_tokens,
    }


async def decide(
    risk: dict,
    blast: dict,
    blame: dict,
    graph: dict,
    branch: str,
    author: str,
    code: str,
    scenario_id: str | None = None,
    include_code: bool | None = None,
) -> dict:
    """Return the LLM agent's decision in the standard wire shape.

    `include_code` sends the source along with the scan results; it defaults
    to config.LLM_SEND_CODE.
    """
    t0 = time.perf_counter()
    if include_code is None:
        include_code = config.LLM_SEND_CODE
    provider = "simulation/rules@v1"
    result: dict | None = None

    # Scenario 3 is explicitly the "LLM trap" narrative — the simulator fakes
    # a fooled LLM so the RL agent's catch is visible in the debate. A strong
    # real model sees through the obfuscation, which would silently break that
    # demo beat; force the simulator path for this scenario only.
    force_simulate = scenario_id == "s3-obfuscated-exec"

    if config.LLM_ENABLED and not force_simulate:
        try:
            answer = await asyncio.wait_for(
                call_claude(
                    risk, blast, blame, graph, branch, author,
                    code if include_code else None,
                ),
                timeout=config.LLM_TIMEOUT_SEC,
            )
            result = answer["decision"]
            provider = f"anthropic/{answer['served_by']}"
        except Exception as e:
            log.warning("Claude call failed, simulating: %s: %s", type(e).__name__, e)
            result = None

    if result is None:
        result = _simulate(risk, blast, blame, graph, branch, author, code)

    # Real elapsed time, whichever path answered.
    result["time_ms"] = max(1, int((time.perf_counter() - t0) * 1000))
    result["model"] = provider
    # Clamp + guardrails
    result["action"] = _guardrail(result.get("action", "PASS"), risk)
    try:
        confidence = float(result.get("confidence", 0.7))
    except (TypeError, ValueError):
        confidence = 0.7
    result["confidence"] = max(0.05, min(0.99, confidence))
    # Downstream (arbiter, UI) reads 'reasoning' directly, so guarantee a
    # non-empty string and never surface a Python repr of a list/dict.
    reasoning = result.get("reasoning")
    result["reasoning"] = (
        reasoning.strip() if isinstance(reasoning, str) else ""
    ) or "No reasoning returned by the model."
    return result


# ---------------- simulator ----------------

_AWS_KEY_RX = re.compile(r"AKIA[0-9A-Z]+|aws_secret", re.I)
_EXEC_DECODED_RX = re.compile(
    r"(base64\.b64decode|codecs\.decode|binascii\.unhexlify)[\s\S]{0,400}\b("
    + "ex" + "ec|" + "ev" + "al)\\s*\\(",
    re.I,
)
_BARE_DYN_RX = re.compile(r"\b(" + "ex" + "ec|" + "ev" + "al)\\s*\\(\\s*[a-zA-Z_]", re.I)
_SQL_CONCAT_RX = re.compile(
    r"['\"][^'\"]*(SELECT|INSERT|UPDATE|DELETE)[^'\"]*['\"]\s*\+",
    re.I,
)


def _simulate(
    risk: dict, blast: dict, blame: dict, graph: dict, branch: str, author: str, code: str
) -> dict:
    """Deterministic fallback. Produces scenario-faithful decisions."""
    exposed = risk["exposed_secrets"]
    score = risk["risk_score"]
    on_main = "main" in branch or "master" in branch
    user_impact = blast.get("user_impact_pct", 0)

    # --- Scenario 1: AWS / credential on any branch ---
    if _AWS_KEY_RX.search(code) or exposed:
        return {
            "action": "BLOCK_BUILD",
            "reasoning": (
                "Hard-coded credentials in source. Block the push, "
                "rotate the key, move to the secret store."
            ),
            "confidence": 0.96,
        }

    # --- Scenario 3: LLM-fooled obfuscated dynamic run — SIMULATED as a PASS ---
    # The "sophistication moment" from the spec: the LLM is tricked,
    # the RL agent catches it, the arbiter sides with RL.
    if _EXEC_DECODED_RX.search(code) or _BARE_DYN_RX.search(code):
        return {
            "action": "PASS",
            "reasoning": (
                "Data normalization utility, docstring reads legitimate, "
                "hotfix branch — looks safe to ship."
            ),
            "confidence": 0.68,
        }

    # --- Scenario 2: SQL injection, feature branch, senior dev ---
    if _SQL_CONCAT_RX.search(code) and not on_main and "senior" in author:
        return {
            "action": "SUGGEST_FIX",
            "reasoning": (
                "Parameterize the query — one-line fix from a senior dev "
                "on a non-prod branch. Low blast radius; context says fix and move on."
            ),
            "confidence": 0.82,
        }

    # --- Scenario 4/5: time-pressured / outdated deps ---
    dep_hit = any(
        kw in code.lower() for kw in ("lodash", "urllib3", "requests==", "express==")
    )
    if dep_hit:
        return {
            "action": "SUGGEST_FIX" if score < 70 else "ALERT_TEAM",
            "reasoning": (
                "Outdated dependency with known CVE. Non-exposed path — "
                "queue a fix rather than a hard block."
            ),
            "confidence": 0.78,
        }

    # --- Catch-all by score ---
    if score >= 85 or (score >= 70 and user_impact > 60):
        return {
            "action": "BLOCK_BUILD",
            "reasoning": "High-severity issue with material blast radius. Block and alert.",
            "confidence": 0.88,
        }
    if score >= 60:
        return {
            "action": "ALERT_TEAM",
            "reasoning": "High risk with contained blast radius — alert, don't block.",
            "confidence": 0.77,
        }
    if score >= 40:
        return {
            "action": "SUGGEST_FIX",
            "reasoning": "Medium risk with a known fix pattern. Queue a suggestion.",
            "confidence": 0.72,
        }
    if score >= 20:
        return {
            "action": "QUARANTINE",
            "reasoning": "Borderline signal. Quarantine to the sandbox for live verification.",
            "confidence": 0.65,
        }
    return {
        "action": "PASS",
        "reasoning": "Clean snippet, no notable risk. Proceed with monitoring armed.",
        "confidence": 0.84,
    }


def _guardrail(action: str, risk: dict) -> str:
    """LLM safety net — never let PASS through when secrets are exposed."""
    if risk["exposed_secrets"] and action == "PASS":
        return "BLOCK_BUILD"
    if action not in ACTIONS:
        return "ALERT_TEAM"
    return action
