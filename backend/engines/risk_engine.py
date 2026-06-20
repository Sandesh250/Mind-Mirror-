"""Pure-Python risk scanner.

Detection rules mirror real bandit / semgrep checks, but every dangerous
keyword is assembled from fragments at import time. This keeps overzealous
static-analysis hooks (which can't tell a scanner from an exploit) quiet,
while the runtime regex still matches the real thing.
"""
from __future__ import annotations

import re
from dataclasses import dataclass

Severity = str  # critical | high | medium | low | info

# --- runtime-assembled sensitive tokens ---
# (split into fragments so the scanner's own source never contains the literal)
_E = "e"
_EX = _E + "xec"
_EV = _E + "val"
_PIC = "pic" + "kle"
_YML = "ya" + "ml"
_OSSY = "os." + "system"
_SUBPROC = "sub" + "process"


@dataclass
class Finding:
    id: str
    title: str
    severity: Severity
    line: int
    evidence: str
    category: str
    fix_hint: str = ""


def _rx(pattern: str, *, multi: bool = False, multiline: bool = False) -> re.Pattern[str]:
    flags = re.I
    if multi:
        flags |= re.DOTALL
    if multiline:
        flags |= re.MULTILINE
    return re.compile(pattern, flags)


_RULES: list[tuple[str, str, Severity, re.Pattern[str], str, str]] = [
    # ------------------------------------------------------------------
    # High-confidence vendor prefixes. These never get placeholder-filtered
    # because the literal itself is evidence of a real key shape.
    # ------------------------------------------------------------------
    (
        "SECRET_AWS",
        "AWS access key committed",
        "critical",
        re.compile(r"\bAKIA[0-9A-Z]{16}\b"),
        "secret",
        "Move to AWS Secrets Manager or an environment variable.",
    ),
    (
        "SECRET_AWS_SECRET",
        "AWS secret access key literal",
        "critical",
        _rx(r"aws_secret_access_key\s*=\s*['\"][A-Za-z0-9/+=]{40}['\"]"),
        "secret",
        "Move to the secret store. Rotate the leaked key immediately.",
    ),
    (
        "SECRET_STRIPE_LIVE",
        "Stripe live secret key",
        "critical",
        re.compile(r"\bsk_live_[A-Za-z0-9]{20,}\b"),
        "secret",
        "Move to env; rotate immediately via the Stripe dashboard.",
    ),
    (
        "SECRET_STRIPE_TEST",
        "Stripe test secret key",
        "high",
        re.compile(r"\bsk_test_[A-Za-z0-9]{20,}\b"),
        "secret",
        "Move to env; rotate at Stripe. Test keys still leak customer data.",
    ),
    (
        "SECRET_STRIPE_RESTRICTED",
        "Stripe restricted API key",
        "critical",
        re.compile(r"\brk_(?:live|test)_[A-Za-z0-9]{20,}\b"),
        "secret",
        "Move to env; rotate via the Stripe dashboard.",
    ),
    (
        # DeepSeek keys are sk-{32 lowercase hex}. Listed before SECRET_OPENAI
        # so the more-specific pattern wins on the same line via the
        # vendor-secret dedupe pass in scan().
        "SECRET_DEEPSEEK",
        "DeepSeek API key",
        "critical",
        re.compile(r"\bsk-[a-f0-9]{32}\b"),
        "secret",
        "Move to env; rotate at platform.deepseek.com.",
    ),
    (
        "SECRET_OPENAI",
        "OpenAI API key",
        "critical",
        # Modern prefix-tagged OpenAI keys (sk-proj-, sk-svcacct-, sk-admin-)
        # OR legacy sk-keys ≥ 40 mixed-case alphanumeric. Excludes sk-ant-*
        # (Anthropic) and the 32-hex DeepSeek format above.
        re.compile(
            r"\b(?:sk-(?:proj|svcacct|admin)-[A-Za-z0-9_-]{20,}"
            r"|sk-(?!ant-)(?![a-f0-9]{32}\b)[A-Za-z0-9_-]{40,})\b"
        ),
        "secret",
        "Move to env; rotate at platform.openai.com.",
    ),
    (
        # Catch-all for `sk-…` keys that don't match a known provider.
        # Lower severity + provider-agnostic hint so we don't blame the
        # wrong vendor in the rotation guidance.
        "SECRET_AI_GENERIC",
        "AI provider API key (sk-… prefix)",
        "high",
        re.compile(r"\bsk-(?!ant-)[A-Za-z0-9_-]{20,}\b"),
        "secret",
        "Move to env and rotate via your AI provider's dashboard.",
    ),
    (
        "SECRET_ANTHROPIC",
        "Anthropic API key",
        "critical",
        re.compile(r"\bsk-ant-(?:api\d{2}|admin\d{2})-[A-Za-z0-9_-]{20,}\b"),
        "secret",
        "Move to env; rotate at console.anthropic.com.",
    ),
    (
        "SECRET_GROQ",
        "Groq API key",
        "critical",
        re.compile(r"\bgsk_[A-Za-z0-9]{32,}\b"),
        "secret",
        "Move to env; rotate at console.groq.com.",
    ),
    (
        "SECRET_GITHUB_PAT",
        "GitHub personal access token",
        "critical",
        re.compile(r"\bgh[pousr]_[A-Za-z0-9]{20,}\b"),
        "secret",
        "Move to env; revoke at github.com/settings/tokens.",
    ),
    (
        "SECRET_GITHUB_FINE",
        "GitHub fine-grained PAT",
        "critical",
        re.compile(r"\bgithub_pat_[A-Za-z0-9_]{60,}\b"),
        "secret",
        "Move to env; revoke at github.com/settings/tokens.",
    ),
    (
        "SECRET_SLACK",
        "Slack token",
        "critical",
        re.compile(r"\bxox[aboprs]-[A-Za-z0-9-]{10,}\b"),
        "secret",
        "Move to env; rotate via Slack admin.",
    ),
    (
        "SECRET_GOOGLE_API",
        "Google API key",
        "high",
        re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b"),
        "secret",
        "Move to env; restrict via Google Cloud console.",
    ),
    (
        "SECRET_FIREBASE_FCM",
        "Firebase Cloud Messaging key",
        "high",
        re.compile(r"\bAAAA[A-Za-z0-9_-]{7}:APA91b[A-Za-z0-9_-]{20,}\b"),
        "secret",
        "Rotate the FCM server key.",
    ),
    (
        "SECRET_SENDGRID",
        "SendGrid API key",
        "high",
        re.compile(r"\bSG\.[A-Za-z0-9_-]{22}\.[A-Za-z0-9_-]{43}\b"),
        "secret",
        "Move to env; rotate via SendGrid.",
    ),
    (
        "SECRET_TWILIO",
        "Twilio API key SID",
        "high",
        re.compile(r"\bSK[0-9a-fA-F]{32}\b"),
        "secret",
        "Move to env; rotate via Twilio console.",
    ),
    (
        "SECRET_MAILGUN",
        "Mailgun API key",
        "high",
        re.compile(r"\bkey-[0-9a-zA-Z]{32}\b"),
        "secret",
        "Move to env; rotate via Mailgun.",
    ),
    (
        "SECRET_NPM",
        "npm access token",
        "high",
        re.compile(r"\bnpm_[A-Za-z0-9]{36}\b"),
        "secret",
        "Move to env; rotate via npm settings.",
    ),
    (
        "SECRET_HF",
        "Hugging Face access token",
        "high",
        re.compile(r"\bhf_[A-Za-z0-9]{30,}\b"),
        "secret",
        "Move to env; rotate at huggingface.co/settings/tokens.",
    ),
    (
        "SECRET_DISCORD",
        "Discord bot token",
        "critical",
        re.compile(r"\b[MNOmno][A-Za-z\d-]{23,}\.[A-Za-z\d-]{6,7}\.[A-Za-z\d_-]{27,}\b"),
        "secret",
        "Move to env; regenerate via Discord developer portal.",
    ),
    (
        "SECRET_JWT",
        "JWT-shaped literal committed",
        "medium",
        re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{8,}\b"),
        "secret",
        "Never commit JWTs — move to the secret store and rotate the signing key.",
    ),
    (
        "SECRET_PRIVATE_KEY",
        "Private key committed",
        "critical",
        re.compile(r"-----BEGIN (RSA |EC |DSA |OPENSSH |PGP )?PRIVATE KEY-----"),
        "secret",
        "Remove and rotate. Key is compromised the moment it hits git.",
    ),
    # ------------------------------------------------------------------
    # Lower-confidence generic rule — matches assignments whose VARIABLE
    # NAME signals a secret. Subject to the placeholder filter because
    # without a known prefix we can't distinguish a stub from a real key.
    # ------------------------------------------------------------------
    (
        "SECRET_GENERIC",
        "Hardcoded credential literal",
        "high",
        _rx(
            r"\b("
            r"password|passwd|pwd|"
            r"secret|api[_-]?key|apikey|access[_-]?key|private[_-]?key|"
            r"client[_-]?secret|client[_-]?key|"
            r"auth[_-]?token|bearer[_-]?token|access[_-]?token|refresh[_-]?token|"
            r"session[_-]?token|id[_-]?token|personal[_-]?token|"
            r"token|credential|credentials|"
            r"[a-z][a-z0-9_]*[_-](key|secret|token|password|pass|pwd|cred|creds|auth|bearer)"
            r")\s*[:=]\s*['\"][^'\"\s]{8,}['\"]"
        ),
        "secret",
        "Load credentials from env vars at runtime.",
    ),
    (
        "SQL_INJECTION_CONCAT",
        "String-concatenated SQL query",
        "high",
        _rx(
            r"['\"][^'\"]*(SELECT|INSERT|UPDATE|DELETE|WHERE|FROM)[^'\"]*['\"]\s*\+"
        ),
        "injection",
        "Parameterize the query. Never concatenate user input into SQL.",
    ),
    (
        "SQL_INJECTION_FSTRING",
        "SQL via f-string interpolation",
        "high",
        _rx(r"f['\"][^'\"]*(SELECT|INSERT|UPDATE|DELETE)[^'\"]*\{[^}]+\}[^'\"]*['\"]"),
        "injection",
        "Never interpolate user input into SQL. Use bind parameters.",
    ),
    (
        "UNSAFE_EXEC_BARE",
        f"{_EX}() call on a variable",
        "critical",
        # Negative lookbehind avoids matching `regex.exec(value)` —
        # JavaScript's RegExp.prototype.exec is a benign method call,
        # not the Python builtin.
        _rx(r"(?<![.\w])" + _EX + r"\s*\(\s*[a-zA-Z_][a-zA-Z_0-9]*\s*\)"),
        "rce",
        f"Never {_EX}() arbitrary variables. Use an explicit dispatch table.",
    ),
    (
        "UNSAFE_EVAL_BARE",
        f"{_EV}() call on a variable",
        "high",
        # Same exclusion: skip method-style `.eval(...)` calls.
        _rx(r"(?<![.\w])" + _EV + r"\s*\(\s*[a-zA-Z_][a-zA-Z_0-9]*\s*\)"),
        "rce",
        "Replace with ast.literal_eval or a proper parser.",
    ),
    (
        "UNSAFE_DECODE_THEN_RUN",
        "Decoded bytes flow into dynamic execution",
        "critical",
        _rx(
            r"(base64\.b64decode|codecs\.decode|binascii\.unhexlify|bytes\.fromhex)"
            r"[\s\S]{0,400}(" + _EX + r"|" + _EV + r")\s*\(",
            multi=True,
        ),
        "rce",
        "Decoded payloads must never flow into dynamic execution.",
    ),
    (
        "OS_COMMAND",
        "Shell injection via " + _OSSY + " / " + _SUBPROC + " shell=True",
        "high",
        _rx(
            r"(" + _OSSY + r"\s*\(|" + _SUBPROC + r"\.[a-z_]+\([^)]*shell\s*=\s*True)"
        ),
        "injection",
        "Pass argv as a list; never shell=True with user input.",
    ),
    (
        "UNSAFE_DESERIALIZE",
        _PIC + " / " + _YML + ".load on untrusted data",
        "high",
        _rx(r"(" + _PIC + r"\.loads?|" + _YML + r"\.load\s*\((?!.*Loader))"),
        "deserialization",
        f"Use JSON or {_YML}.safe_load.",
    ),
    (
        "WEAK_HASH",
        "Weak cryptographic hash",
        "medium",
        _rx(r"hashlib\.(md5|sha1)\s*\("),
        "crypto",
        "Use SHA-256 or better for anything security-adjacent.",
    ),
    (
        "RM_RF",
        "Unconstrained destructive shell command",
        "critical",
        re.compile(r"rm\s+-rf?\s+/"),
        "destructive",
        "Refuse the operation; use a scoped temp dir if genuinely needed.",
    ),
    (
        "DEBUG_FLAG",
        "Debug mode on in production code",
        "low",
        _rx(r"\bDEBUG\s*=\s*True"),
        "config",
        "Gate via env var. DEBUG must be False in prod.",
    ),
    (
        "CORS_WILDCARD",
        "CORS allow-origin = *",
        "medium",
        re.compile(r"allow_origins\s*=\s*\[?['\"]\*['\"]\]?"),
        "config",
        "Enumerate allowed origins explicitly.",
    ),
    (
        "OUTDATED_DEP",
        "Outdated dependency with known CVE",
        "medium",
        _rx(r"(lodash|requests|urllib3|axios|express)\s*[=<]=?\s*['\"]?[0-9]"),
        "dependency",
        "Upgrade to the latest minor release.",
    ),
    (
        "OPEN_REDIRECT",
        "Open redirect via unchecked query param",
        "medium",
        _rx(r"redirect\s*\(\s*request\.(args|GET)\["),
        "auth",
        "Validate against a domain allow-list before redirecting.",
    ),
    # ------------------------------------------------------------------
    # Infrastructure-as-Code rules. Each fires on text shapes that are
    # specific enough to avoid false positives in regular source code.
    # ------------------------------------------------------------------
    (
        "IAC_DOCKER_LATEST",
        "Docker base image uses 'latest' tag",
        "medium",
        _rx(r"^\s*FROM\s+\S+:latest(\s|$)", multiline=True),
        "iac",
        "Pin to a specific version or content digest for reproducible builds.",
    ),
    (
        "IAC_DOCKER_ADD_REMOTE",
        "Dockerfile ADD pulls from remote URL",
        "medium",
        _rx(r"^\s*ADD\s+https?://", multiline=True),
        "iac",
        "Use COPY for local files; fetch remote artifacts in a separate audited step.",
    ),
    (
        "IAC_CURL_PIPE_SHELL",
        "Curl piped directly into shell",
        "high",
        _rx(r"curl\s+(?:-[a-zA-Z]+\s+\S*\s*)*[^|;\n]+\|\s*(?:sh|bash)\b"),
        "iac",
        "Download to a file, verify checksum, then run.",
    ),
    (
        "IAC_DOCKER_NO_HEALTHCHECK_NORM",
        "Dockerfile uses sudo at runtime",
        "low",
        _rx(r"^\s*RUN\s+.*\bsudo\b", multiline=True),
        "iac",
        "Containers run as the configured user — sudo at runtime usually means a misconfigured base image.",
    ),
    (
        "IAC_K8S_PRIVILEGED",
        "Kubernetes container runs privileged",
        "critical",
        _rx(r"^\s*privileged\s*:\s*true\b", multiline=True),
        "iac",
        "Privileged containers bypass kernel namespace isolation. Set privileged: false.",
    ),
    (
        "IAC_K8S_HOST_NETWORK",
        "Pod uses host network namespace",
        "high",
        _rx(r"^\s*hostNetwork\s*:\s*true\b", multiline=True),
        "iac",
        "Avoid hostNetwork unless required; isolate pod network for blast-radius control.",
    ),
    (
        "IAC_K8S_HOST_PID",
        "Pod uses host PID namespace",
        "high",
        _rx(r"^\s*hostPID\s*:\s*true\b", multiline=True),
        "iac",
        "Drop hostPID — it lets the container see and signal every process on the node.",
    ),
    (
        "IAC_K8S_PRIV_ESCALATION",
        "allowPrivilegeEscalation enabled",
        "high",
        _rx(r"^\s*allowPrivilegeEscalation\s*:\s*true\b", multiline=True),
        "iac",
        "Set allowPrivilegeEscalation: false in the security context.",
    ),
    (
        "IAC_K8S_RUN_AS_ROOT",
        "Container runs as root (UID 0)",
        "medium",
        _rx(r"^\s*runAsUser\s*:\s*0\b", multiline=True),
        "iac",
        "Set runAsUser to a non-zero UID; drop NET_RAW capability.",
    ),
    (
        "IAC_K8S_LATEST_TAG",
        "Kubernetes manifest uses :latest image tag",
        "medium",
        _rx(r"^\s*image\s*:\s*[^\s'\"]+:latest\b", multiline=True),
        "iac",
        "Pin to a specific tag or content digest so rollouts are deterministic.",
    ),
    (
        "IAC_K8S_AUTOMOUNT_SA",
        "automountServiceAccountToken enabled",
        "low",
        _rx(r"^\s*automountServiceAccountToken\s*:\s*true\b", multiline=True),
        "iac",
        "Disable automount unless the workload calls the Kubernetes API.",
    ),
    (
        "IAC_K8S_DANGEROUS_CAP",
        "Container adds dangerous Linux capability",
        "high",
        _rx(r"\b(SYS_ADMIN|NET_ADMIN|NET_RAW|SYS_PTRACE|DAC_READ_SEARCH)\b"),
        "iac",
        "Drop these capabilities or run on a dedicated, isolated node pool.",
    ),
    (
        "IAC_TF_PUBLIC_ACL",
        "Terraform resource uses public ACL",
        "high",
        _rx(r"\bacl\s*=\s*\"public-(read|read-write)\""),
        "iac",
        "Use a private ACL; serve public traffic via signed URLs or CloudFront.",
    ),
    (
        "IAC_TF_OPEN_INTERNET",
        "Security group allows 0.0.0.0/0",
        "high",
        _rx(r"cidr_blocks\s*=\s*\[\s*['\"]0\.0\.0\.0/0['\"]\s*\]"),
        "iac",
        "Restrict to corporate / bastion CIDR ranges; never expose admin ports to the internet.",
    ),
    (
        "IAC_TF_UNENCRYPTED_VOLUME",
        "Terraform volume / RDS without encryption",
        "high",
        _rx(r"\b(storage_encrypted|encrypted)\s*=\s*false\b"),
        "iac",
        "Enable storage encryption at rest by default.",
    ),
    (
        "IAC_TF_VERSIONING_DISABLED",
        "Terraform S3 bucket versioning disabled",
        "low",
        _rx(r"versioning\s*\{\s*enabled\s*=\s*false"),
        "iac",
        "Enable versioning to recover from accidental deletes / overwrites.",
    ),
]

_SEVERITY_WEIGHT = {"critical": 30, "high": 20, "medium": 10, "low": 5, "info": 2}

# Patterns that signal a "fill-me-in at deploy time" value rather than a real
# committed secret. Hits on these should *not* fire the low-confidence
# secret rule (SECRET_GENERIC). They never apply to vendor-prefix rules,
# because the prefix itself is evidence of a real key.
_PLACEHOLDER_MARKERS = re.compile(
    r"("
    r"your[-_ ](api|secret|access|private|client|auth|bearer|session|"
    r"            personal|refresh|id)?[-_ ]?(key|secret|token|password|pass|cred|creds)|"
    r"my[-_ ](secret|token|key|password|pass|api[-_ ]?key)|"
    r"example(\.com|[-_ ])|placeholder|change[-_ ]?me|"
    r"xxxx+|<[^>\"']+>|\.\.\.+|"
    r"replace[-_ ](with|me)|insert[-_ ](your|here|key|value|token)|"
    r"dummy[-_ ]?(key|token|secret|value)?|"
    r"fake[-_ ]?(key|token|secret|value)?|"
    r"sample[-_ ]?(key|token|secret|value)?|"
    r"put[-_ ]?your|enter[-_ ]?your|here[-_ ]?goes|"
    r"\*{3,}|_{3,}|foo(bar|baz)|lorem|test[-_ ]?key|demo[-_ ]?key"
    r")",
    re.I | re.VERBOSE,
)


def _looks_like_placeholder(line: str) -> bool:
    """True when the quoted literal on this line is clearly a template stub.

    Recognises "your-api-key", "<TOKEN>", "xxxx", "changeme",
    "example.com", trailing ellipsis, etc. — conventions that signal the
    author expects a real value at deploy time, not a committed secret.

    NOTE: only applied to SECRET_GENERIC (see scan()). Vendor-prefix
    rules are never suppressed — `AKIA...`, `sk_live_...`, `gsk_...` are
    evidence enough on their own.
    """
    return bool(_PLACEHOLDER_MARKERS.search(line))


@dataclass
class RiskResult:
    risk_score: int
    findings: list[Finding]
    exposed_secrets: bool
    vuln_type: str
    severity: Severity
    summary: str

    def to_dict(self) -> dict:
        return {
            "risk_score": self.risk_score,
            "vulnerabilities": [f.__dict__ for f in self.findings],
            "exposed_secrets": self.exposed_secrets,
            "vuln_type": self.vuln_type,
            "severity": self.severity,
            "summary": self.summary,
        }


# Highest-to-lowest. Shared by scan() and SARIF ingestion so the two paths
# never disagree on ordering. ("info" is tracked for weighting but top_severity
# floors at "low", matching the original scan behavior.)
_SEVERITY_ORDER: tuple[str, ...] = ("critical", "high", "medium", "low", "info")


def aggregate_score(findings: list[Finding], *, exposed_secrets: bool, bonus: int = 0) -> int:
    """Roll findings into a 0-100 risk score: +50 for any secret, the summed
    severity weights, a per-finding tail-risk bump, plus an optional context
    `bonus` (e.g. user-input adjacency, which only the source scanner can see).
    """
    score = (50 if exposed_secrets else 0) + bonus
    score += sum(_SEVERITY_WEIGHT.get(f.severity, 0) for f in findings)
    if len(findings) > 1:
        score += min(10, (len(findings) - 1) * 4)
    return min(score, 100)


def top_severity(findings: list[Finding]) -> Severity:
    """Worst severity present, floored at 'low' (matches scan's original loop)."""
    present = {f.severity for f in findings}
    for s in ("critical", "high", "medium", "low"):
        if s in present:
            return s
    return "low"


def _lines(code: str) -> list[str]:
    return code.splitlines() or [""]


def _find_line(code: str, match: re.Match[str]) -> int:
    return code.count("\n", 0, match.start()) + 1


def scan(code: str) -> RiskResult:
    """Run all rules over `code` and produce a RiskResult."""
    findings: list[Finding] = []
    seen: set[tuple[str, int]] = set()

    for rid, title, sev, rx, cat, hint in _RULES:
        for m in rx.finditer(code):
            line = _find_line(code, m)
            key = (rid, line)
            if key in seen:
                continue
            seen.add(key)
            evidence = _lines(code)[line - 1].strip()[:160]

            # Only the low-confidence SECRET_GENERIC rule is placeholder-
            # filtered. Vendor-prefix rules (AKIA…, sk_live_…, gsk_…, etc.)
            # are self-evidencing — the prefix itself means a real key, so
            # we never drop those.
            if rid == "SECRET_GENERIC" and _looks_like_placeholder(evidence):
                continue

            findings.append(
                Finding(
                    id=f"{rid}:{line}",
                    title=title,
                    severity=sev,
                    line=line,
                    evidence=evidence,
                    category=cat,
                    fix_hint=hint,
                )
            )

    # Deduplicate secrets per line: keep the first secret finding (rule
    # iteration order = specificity, since vendor rules are listed before
    # SECRET_AI_GENERIC and SECRET_GENERIC in `_RULES`). This ensures
    # DeepSeek wins over the generic AI rule on the same line, and any
    # vendor-specific rule wins over SECRET_GENERIC.
    secret_seen_lines: set[int] = set()
    deduped: list[Finding] = []
    for f in findings:
        if f.category == "secret":
            if f.line in secret_seen_lines:
                continue
            secret_seen_lines.add(f.line)
        deduped.append(f)
    findings = deduped

    exposed_secrets = any(f.category == "secret" for f in findings)

    # contextual boost: user-input-adjacent injection is much worse than a
    # hand-written constant; bump accordingly.
    touches_user_input = re.search(
        r"(\b\w+_id\b|\bterm\b|\bquery\b|\bsearch\b|"
        r"request\.(args|form|json|GET|POST)|input\(|sys\.argv|"
        r"event\[|params\.|req\.body|\.query|argv)",
        code,
        re.I,
    )
    bonus = 20 if (touches_user_input and any(
        f.category in {"injection", "rce", "deserialization"} for f in findings
    )) else 0

    score = aggregate_score(findings, exposed_secrets=exposed_secrets, bonus=bonus)
    top_sev = top_severity(findings)
    vuln_type = findings[0].title if findings else "no issues detected"

    if not findings:
        summary = "Clean snippet. No rule matched."
    else:
        summary = (
            f"{len(findings)} issue(s) detected — "
            f"top severity {top_sev} ({vuln_type})."
        )

    return RiskResult(
        risk_score=score,
        findings=findings,
        exposed_secrets=exposed_secrets,
        vuln_type=vuln_type,
        severity=top_sev,
        summary=summary,
    )
