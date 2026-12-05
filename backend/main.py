"""MindMirror FastAPI server."""
from __future__ import annotations

import json
import logging
import time
import uuid
from datetime import datetime, timedelta
from pathlib import Path

from fastapi import Body, FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from . import config
from .engines import (
    arbiter,
    ast_parser,
    blame_intel,
    blast_radius,
    debt_tracker,
    deploy_window,
    github as github_engine,
    github_visualize,
    llm_agent,
    risk_engine,
    rl_agent,
    rollback,
    sarif_ingest,
)
from .schemas import (
    AIExploitationRequest,
    AnalyzeRequest,
    GithubAnalyzeCommitRequest,
    GithubAutofixPRRequest,
    GithubPollRequest,
    HistoryEntry,
    SarifAnalyzeRequest,
)

log = logging.getLogger("mindmirror.api")

app = FastAPI(title="MindMirror", version="1.0.0", description="Autonomous CI/CD decision engine")

_wildcard = config.ALLOWED_ORIGINS == ["*"]
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    # CORS spec forbids credentials with a wildcard origin; only enable them
    # when we've enumerated specific origins (the dev case).
    allow_credentials=not _wildcard,
    allow_methods=["*"],
    allow_headers=["*"],
)


def _ensure_data_seeded() -> None:
    if not config.HISTORY_PATH.exists():
        config.HISTORY_PATH.write_text('{"entries": []}', encoding="utf-8")


_ensure_data_seeded()


def _load_scenarios() -> list[dict]:
    if not config.SCENARIOS_PATH.exists():
        return []
    return json.loads(config.SCENARIOS_PATH.read_text(encoding="utf-8")).get("scenarios", [])


def _load_history() -> list[dict]:
    if not config.HISTORY_PATH.exists():
        return []
    try:
        return json.loads(config.HISTORY_PATH.read_text(encoding="utf-8")).get("entries", [])
    except Exception:
        return []


def _save_history(entries: list[dict]) -> None:
    config.HISTORY_PATH.write_text(
        json.dumps({"entries": entries[-100:]}, indent=2), encoding="utf-8"
    )


def _pick_final_action(agent_action: str, window: dict, risk: dict) -> str:
    """Reconcile the arbiter's verdict with the deployment window.

    Rules, in order:
    1. Secrets exposed or any agent says BLOCK → BLOCK.
    2. Tight deadline → window's action is final (time pressure kings).
    3. Comfortable deadline with enough buffer (>=14h) and a rollout plan
       from the window (STAGED_DEPLOY / NEGOTIATE_WINDOW) → use the window.
    4. Otherwise, the agents' verdict.
    """
    if risk["exposed_secrets"]:
        return "BLOCK_BUILD"
    if window["mode"] == "tight":
        # tight deadlines: the window's time-critical call kings
        return window["action"]
    if agent_action == "BLOCK_BUILD" or window["action"] == "BLOCK_BUILD":
        return "BLOCK_BUILD"
    if (
        window["action"] in {"STAGED_DEPLOY", "NEGOTIATE_WINDOW"}
        and window.get("hours_available", 0) >= 14
    ):
        return window["action"]
    return agent_action


@app.get("/api/health")
def health() -> dict:
    return {
        "status": "ok",
        "llm_enabled": config.LLM_ENABLED,
        "llm_provider": f"anthropic/{config.LLM_MODEL}" if config.LLM_ENABLED else "simulation",
        "github_enabled": config.GITHUB_ENABLED,
        "time": datetime.utcnow().isoformat() + "Z",
    }


@app.get("/api/scenarios")
def list_scenarios() -> dict:
    return {"scenarios": _load_scenarios()}


@app.get("/api/debt")
def get_debt() -> dict:
    return debt_tracker.read(config.DEBT_PATH)


@app.post("/api/debt/reset")
def reset_debt(body: dict = Body(default={})) -> dict:
    to = 28
    try:
        to = int(body.get("to", 28))
    except (TypeError, ValueError):
        pass
    to = max(0, min(100, to))
    return debt_tracker.reset(config.DEBT_PATH, to=to)


@app.get("/api/blame")
def get_blame() -> dict:
    return {"authors": blame_intel.all_authors(config.BLAME_PATH)}


@app.get("/api/history")
def get_history() -> dict:
    return {"entries": list(reversed(_load_history()))[:25]}


@app.post("/api/history/clear")
def clear_history() -> dict:
    _save_history([])
    return {"ok": True}


async def _decide(
    risk_result: "risk_engine.RiskResult",
    context_code: str,
    *,
    author: str,
    branch: str,
    push_time: datetime,
    deadline: datetime,
    t0: float,
    scenario_id: str | None = None,
    extra: dict | None = None,
) -> dict:
    """Run the post-scan decision pipeline shared by /api/analyze and
    /api/analyze/sarif. `risk_result` is the already-built RiskResult;
    `context_code` is the source (or a SARIF-synthesized context) that
    blast_radius / ast_parser / llm_agent need.
    """
    risk = risk_result.to_dict()

    # 1. parallel inputs (cheap — run sequentially)
    blast = blast_radius.calculate(context_code, risk["exposed_secrets"], risk["severity"])
    blame = blame_intel.lookup(config.BLAME_PATH, author, risk["vuln_type"])
    graph = ast_parser.build_graph(context_code, risk_result)

    # 2. agents
    rl = rl_agent.decide(risk, blast, blame, branch=branch)
    llm = await llm_agent.decide(
        risk, blast, blame, graph, branch, author, context_code,
        scenario_id=scenario_id,
    )

    # 3. arbiter
    debate = arbiter.arbitrate(rl, llm, risk, blast, branch, author)
    agent_action = debate["final_action"]

    # 4. deployment window
    window = deploy_window.evaluate(risk, push_time, deadline, blast)

    # 5. final action — time pressure + agent consensus + window's rollout plan
    final_action = _pick_final_action(agent_action, window, risk)
    debate["final_action"] = final_action

    # 6. rollback plan
    rb = rollback.generate(blast, branch)

    # 7. debt update — AUTO_FIX counts as "fixed"
    was_fixed = final_action == "AUTO_FIX"
    debt = debt_tracker.update(config.DEBT_PATH, final_action, was_fixed=was_fixed)

    # 8. blame log
    blame_intel.record(config.BLAME_PATH, author, branch, risk["vuln_type"], final_action)

    # 9. history entry
    entry = {
        "timestamp": datetime.utcnow().isoformat(),
        "action": final_action,
        "author": author,
        "branch": branch,
        "risk_score": risk["risk_score"],
        "scenario_id": scenario_id,
        "summary": risk["summary"],
    }
    history = _load_history()
    history.append(entry)
    _save_history(history)

    took = int((time.perf_counter() - t0) * 1000)

    resp = {
        "id": str(uuid.uuid4()),
        "risk": risk,
        "graph": graph,
        "blast": blast,
        "blame": blame,
        "rl": rl,
        "llm": llm,
        "debate": debate,
        "final_action": final_action,
        "window": window,
        "rollback": rb,
        "debt": debt,
        "history_entry": entry,
        "took_ms": took,
        "llm_provider": llm.get("model", "simulation"),
    }
    if extra:
        resp.update(extra)
    return resp


@app.post("/api/analyze")
async def analyze(req: AnalyzeRequest) -> dict:
    t0 = time.perf_counter()
    code = req.code or ""
    push_time = req.push_time or datetime.utcnow()
    deadline = req.deadline or (push_time + timedelta(hours=8))

    risk_result = risk_engine.scan(code)
    return await _decide(
        risk_result, code,
        author=req.author, branch=req.branch,
        push_time=push_time, deadline=deadline,
        t0=t0, scenario_id=req.scenario_id,
    )


@app.post("/api/analyze/sarif")
async def analyze_sarif(req: SarifAnalyzeRequest) -> dict:
    """Ingest SARIF scanner output, triage it (dedup + drop suppressed), and
    run the survivors through the same dual-agent decision pipeline."""
    t0 = time.perf_counter()
    push_time = req.push_time or datetime.utcnow()
    deadline = req.deadline or (push_time + timedelta(hours=8))

    try:
        risk_result, triage, context = sarif_ingest.ingest(req.sarif_json)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))

    return await _decide(
        risk_result, context,
        author=req.author, branch=req.branch,
        push_time=push_time, deadline=deadline,
        t0=t0, extra={"triage": triage},
    )


# ---------------- GitHub integration ----------------


def _require_github() -> None:
    if not config.GITHUB_ENABLED:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "github_not_configured",
                "message": (
                    "GitHub sign-in is not configured. Set GITHUB_CLIENT_ID in "
                    ".env (from an OAuth App with Device Flow enabled) and "
                    "restart the backend."
                ),
            },
        )


def _bearer(authorization: str | None) -> str:
    if not authorization or not authorization.lower().startswith("bearer "):
        raise HTTPException(status_code=401, detail="missing GitHub bearer token")
    return authorization.split(" ", 1)[1].strip()


def _github_error_to_http(e: github_engine.GithubError) -> HTTPException:
    # Translate GitHub errors into friendlier HTTP responses.
    if e.status == 401:
        return HTTPException(status_code=401, detail="github token invalid or revoked")
    if e.status == 403:
        return HTTPException(status_code=403, detail=e.payload)
    if e.status == 404:
        return HTTPException(status_code=404, detail=e.payload)
    return HTTPException(status_code=502, detail={"github_status": e.status, "body": e.payload})


@app.post("/api/github/device-code")
async def github_device_code() -> dict:
    _require_github()
    try:
        return await github_engine.start_device_flow(config.GITHUB_CLIENT_ID)
    except github_engine.GithubError as e:
        raise _github_error_to_http(e)


@app.post("/api/github/poll-token")
async def github_poll_token(body: GithubPollRequest) -> dict:
    _require_github()
    return await github_engine.poll_access_token(config.GITHUB_CLIENT_ID, body.device_code)


@app.get("/api/github/user")
async def github_user(authorization: str | None = Header(default=None)) -> dict:
    _require_github()
    token = _bearer(authorization)
    try:
        return await github_engine.fetch_user(token)
    except github_engine.GithubError as e:
        raise _github_error_to_http(e)


@app.get("/api/github/repos")
async def github_repos(authorization: str | None = Header(default=None)) -> dict:
    _require_github()
    token = _bearer(authorization)
    try:
        repos = await github_engine.fetch_repos(token)
    except github_engine.GithubError as e:
        raise _github_error_to_http(e)
    return {"repos": repos}


@app.post("/api/github/analyze-commit")
async def github_analyze_commit(
    body: GithubAnalyzeCommitRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _require_github()
    token = _bearer(authorization)
    log.info("github.analyze-commit owner=%s repo=%s", body.owner, body.repo)
    try:
        commit = await github_engine.fetch_latest_commit_changes(token, body.owner, body.repo)
    except github_engine.GithubError as e:
        log.warning("github.analyze-commit github-error status=%s body=%s", e.status, e.payload)
        raise _github_error_to_http(e)

    author = commit.get("author_login") or commit.get("author") or "github_user"
    branch = commit.get("branch") or "main"
    repo_slug = commit.get("repo") or f"{body.owner}/{body.repo}"
    log.info(
        "github.analyze-commit sha=%s branch=%s files=%d author=%s",
        commit.get("short_sha"), branch, len(commit["files"]), author,
    )

    files_out: list[dict] = []
    for f in commit["files"]:
        payload = {
            "path": f["path"],
            "status": f["status"],
            "additions": f["additions"],
            "deletions": f["deletions"],
            "analysis": None,
            "skipped_reason": f.get("skipped_reason"),
        }
        if f.get("content") is not None and f.get("skipped_reason") is None:
            req = AnalyzeRequest(
                code=f["content"],
                author=author,
                branch=branch,
                repo=repo_slug,
                scenario_id=None,
                language="auto",
            )
            res = await analyze(req)
            payload["analysis"] = res
            log.info(
                "github.analyze-commit file=%s risk=%s action=%s",
                f["path"], res["risk"]["risk_score"], res["final_action"],
            )
        else:
            log.info(
                "github.analyze-commit file=%s SKIPPED reason=%s",
                f["path"], f.get("skipped_reason"),
            )
        files_out.append(payload)

    return {
        "repo": repo_slug,
        "branch": branch,
        "sha": commit["sha"],
        "short_sha": commit["short_sha"],
        "message": commit["message"],
        "author": commit["author"],
        "author_login": commit.get("author_login"),
        "committed_at": commit.get("committed_at"),
        "html_url": commit["html_url"],
        "files": files_out,
    }


@app.post("/api/github/visualize-repo")
async def github_visualize_repo(
    body: GithubAnalyzeCommitRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    _require_github()
    token = _bearer(authorization)
    log.info("github.visualize-repo owner=%s repo=%s", body.owner, body.repo)
    try:
        viz = await github_visualize.visualize_repo(token, body.owner, body.repo)
    except github_engine.GithubError as e:
        log.warning("github.visualize-repo error status=%s body=%s", e.status, e.payload)
        raise _github_error_to_http(e)
    log.info(
        "github.visualize-repo done scanned=%d edges=%d summary=%s",
        viz["scanned_files"], len(viz["edges"]), viz["summary"],
    )
    return viz


@app.post("/api/github/deployments")
async def github_deployments(
    body: GithubAnalyzeCommitRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    """Return the real GitHub Deployments list for a repo.

    Distinct from MindMirror's predicted deploy-window plan: this is a
    passthrough of the GitHub Deployments API (+ latest status per row)
    so the Deployment tab can show deployment *history*, not just the
    next-step prediction.
    """
    _require_github()
    token = _bearer(authorization)
    log.info("github.deployments owner=%s repo=%s", body.owner, body.repo)
    try:
        deployments = await github_engine.fetch_deployments(
            token, body.owner, body.repo
        )
    except github_engine.GithubError as e:
        log.warning(
            "github.deployments failed status=%s payload=%s", e.status, e.payload
        )
        raise _github_error_to_http(e)
    return {"deployments": deployments, "total": len(deployments)}


@app.post("/api/github/create-autofix-pr")
async def github_create_autofix_pr(
    body: GithubAutofixPRRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    """Open a real pull-request applying a one-line patch.

    Uses the caller's OAuth token (device-flow `repo` scope) to create a
    branch, commit the patch against the real file, and open a PR. Errors
    from any step surface with the GitHub status code + a short detail
    object so the UI can show something useful.
    """
    _require_github()
    token = _bearer(authorization)
    log.info(
        "github.create-autofix-pr owner=%s repo=%s file=%s line=%s title=%r",
        body.owner, body.repo, body.file, body.line, body.title,
    )
    try:
        return await github_engine.create_autofix_pr(
            token=token,
            owner=body.owner,
            repo=body.repo,
            file=body.file,
            old_line=body.old_line,
            new_line=body.new_line,
            line=body.line,
            title=body.title,
            body=body.body,
        )
    except github_engine.GithubError as e:
        log.warning(
            "github.create-autofix-pr failed status=%s payload=%s", e.status, e.payload
        )
        raise _github_error_to_http(e)


_AI_EXPLOIT_SYSTEM_PROMPT = (
    "You are MindMirror's offensive-security analyst. You receive a "
    "repository name, a user prompt, and a compact scan context with the "
    "real files MindMirror's risk engine already analysed — including each "
    "file's top findings, category, severity, and line. Ground every "
    "finding you emit in that scan context: cite specific file paths from "
    "the list whenever possible, and never invent files that don't appear "
    "in the context. Set a finding's file to null when it isn't tied to "
    "one file. "
    "Max 6 findings. One sentence per detail. If the context is empty or "
    "nothing meaningful jumps out, emit fewer findings — don't pad."
)

# Structured outputs constrain the exploitation reply to this shape.
_AI_EXPLOIT_SCHEMA = {
    "type": "object",
    "properties": {
        "summary": {"type": "string"},
        "findings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "title": {"type": "string"},
                    "severity": {
                        "type": "string",
                        "enum": ["critical", "high", "medium", "low", "info"],
                    },
                    "file": {"anyOf": [{"type": "string"}, {"type": "null"}]},
                    "detail": {"type": "string"},
                },
                "required": ["title", "severity", "file", "detail"],
                "additionalProperties": False,
            },
        },
    },
    "required": ["summary", "findings"],
    "additionalProperties": False,
}


def _build_exploit_prompt(body: "AIExploitationRequest") -> str:
    """Lay out the user's prompt + the real scan context as a single message
    the LLM can reason over. Truncates aggressively to stay well under the
    model's context window on large repos."""
    preset_hint = ""
    preset = (body.preset or "").lower()
    if preset == "security":
        preset_hint = (
            "Prioritise authentication, authorisation, injection, secrets handling, "
            "insecure deserialisation, and PII exposure."
        )
    elif preset == "auth":
        preset_hint = "Focus on authentication + authorisation surface area."
    elif preset == "crypto":
        preset_hint = "Focus on cryptographic primitives and randomness."
    elif preset == "logging":
        preset_hint = "Focus on sensitive data being written to logs."
    elif preset == "deps":
        preset_hint = "Focus on outdated dependencies and CVE-adjacent risk."

    ctx = body.scan_context
    ctx_block = "No scan context was provided."
    if ctx is not None:
        # Compact representation: only files with findings or a severity
        # above "safe" — keeps the prompt short on noisy repos.
        interesting: list[dict] = []
        for f in (ctx.files or [])[:60]:
            has_signal = bool(f.findings) or f.exposed_secrets or (
                (f.severity or "safe") not in ("safe", "low")
            )
            if not has_signal:
                continue
            entry = {
                "path": f.path,
                "lang": f.lang,
                "severity": f.severity,
                "exposed_secrets": f.exposed_secrets,
                "findings": [
                    {
                        "title": ff.title[:120],
                        "category": ff.category,
                        "severity": ff.severity,
                        "line": ff.line,
                    }
                    for ff in (f.findings or [])[:4]
                ],
            }
            interesting.append(entry)
            if len(interesting) >= 30:
                break

        summary_line = (
            f"{ctx.scanned_files} of {ctx.total_files} files scanned"
            if ctx.scanned_files is not None and ctx.total_files is not None
            else ""
        )
        ctx_block = (
            f"Scan summary: {json.dumps(ctx.summary or {})}\n"
            f"{summary_line}\n"
            f"Interesting files (up to 30):\n"
            f"{json.dumps(interesting, indent=None)}"
        )

    return (
        f"Repository: {body.owner}/{body.repo}\n"
        f"Preset: {body.preset or 'custom'}\n"
        f"Preset hint: {preset_hint or '(none)'}\n"
        f"User prompt: {body.prompt}\n\n"
        f"=== SCAN CONTEXT ===\n{ctx_block}"
    )


@app.post("/api/github/ai-exploitation")
async def github_ai_exploitation(
    body: AIExploitationRequest,
    authorization: str | None = Header(default=None),
) -> dict:
    """Run a user-supplied security prompt against real scan context.

    The caller passes a compact view of the repo's MindMirror scan (the
    same data that drives the Security Report + Flow graph tabs). The LLM
    grounds its findings in that context rather than hallucinating about
    a repo it has never seen.

    If the LLM is disabled or errors out, we surface the failure rather
    than inventing fake findings.
    """
    _require_github()
    _bearer(authorization)
    t0 = time.perf_counter()
    log.info(
        "github.ai-exploitation owner=%s repo=%s preset=%s ctx_files=%s",
        body.owner,
        body.repo,
        body.preset,
        len(body.scan_context.files) if body.scan_context else 0,
    )

    if not config.LLM_ENABLED:
        raise HTTPException(
            status_code=503,
            detail={
                "error": "llm_not_configured",
                "detail": (
                    "MindMirror's LLM backend isn't configured. Add ANTHROPIC_API_KEY "
                    "to the backend .env (or sign in with `ant auth login` and set "
                    "LLM_ENABLED=true), then restart to enable AI exploitation."
                ),
            },
        )

    user_prompt = _build_exploit_prompt(body)
    result: dict | None = None
    model_label = f"anthropic/{config.LLM_MODEL}"

    try:
        import asyncio as _asyncio

        from anthropic import AsyncAnthropic

        async def _call() -> tuple[dict, str]:
            async with AsyncAnthropic(timeout=config.LLM_TIMEOUT_SEC) as client:
                resp = await client.beta.messages.create(
                    model=config.LLM_MODEL,
                    max_tokens=config.LLM_MAX_TOKENS,
                    betas=["server-side-fallback-2026-07-01"],
                    fallbacks="default",
                    output_config={
                        "effort": config.LLM_EFFORT,
                        "format": {"type": "json_schema", "schema": _AI_EXPLOIT_SCHEMA},
                    },
                    system=_AI_EXPLOIT_SYSTEM_PROMPT,
                    messages=[{"role": "user", "content": user_prompt}],
                )
            if resp.stop_reason in {"refusal", "max_tokens"}:
                category = getattr(resp.stop_details, "category", None)
                raise RuntimeError(
                    f"Claude stopped with {resp.stop_reason}"
                    + (f" ({category})" if category else "")
                )
            text = next((b.text for b in resp.content if b.type == "text"), "{}")
            return json.loads(text), resp.model

        result, served_by = await _asyncio.wait_for(_call(), timeout=config.LLM_TIMEOUT_SEC)
        model_label = f"anthropic/{served_by}"
    except Exception as e:  # noqa: BLE001
        log.warning("ai-exploitation claude failed: %s", e)
        raise HTTPException(
            status_code=502,
            detail={
                "error": "llm_call_failed",
                "detail": (
                    f"The LLM provider rejected the request or timed out: {e}. "
                    "Retry, or shorten your prompt."
                ),
            },
        )

    # Structured outputs guarantee an object; keep the check as a safety net.
    if not isinstance(result, dict):
        result = {}

    # Normalise and clamp the LLM's output. Also validate any file paths it
    # emits against the scan context so we don't display hallucinated files.
    real_paths: set[str] = set()
    if body.scan_context and body.scan_context.files:
        real_paths = {f.path for f in body.scan_context.files}

    took_ms = int((time.perf_counter() - t0) * 1000)
    summary = str(result.get("summary", ""))[:1200]
    findings_in = result.get("findings") or []
    findings_out: list[dict] = []
    for f in findings_in[:6]:
        if not isinstance(f, dict):
            continue
        sev = str(f.get("severity", "low")).lower()
        if sev not in {"critical", "high", "medium", "low", "info"}:
            sev = "low"
        raw_file = f.get("file")
        file_val: str | None = None
        file_exists: bool = False
        if raw_file:
            file_val = str(raw_file)[:240]
            # Strip a leading "./" or "/" for consistency, then check against
            # the real scan set.
            norm = file_val.lstrip("./").lstrip("/")
            if real_paths:
                file_exists = norm in real_paths or file_val in real_paths
            else:
                # No scan context provided — we can't verify; mark unknown.
                file_exists = False
        findings_out.append(
            {
                "title": str(f.get("title", "Finding"))[:160],
                "severity": sev,
                "file": file_val,
                "file_exists": file_exists,
                "detail": str(f.get("detail", ""))[:500],
            }
        )

    return {
        "summary": summary or "No summary produced.",
        "findings": findings_out,
        "model": model_label,
        "took_ms": took_ms,
        "context_files": len(real_paths) if real_paths else 0,
    }


# --- Serve built frontend in production (optional) ---
_FRONT_DIST = Path(__file__).resolve().parent.parent / "frontend" / "dist"
if _FRONT_DIST.exists():
    app.mount("/assets", StaticFiles(directory=_FRONT_DIST / "assets"), name="assets")

    @app.get("/")
    def index() -> FileResponse:
        return FileResponse(_FRONT_DIST / "index.html")

    @app.get("/{full_path:path}")
    def spa_catch_all(full_path: str) -> FileResponse:
        target = _FRONT_DIST / full_path
        if target.exists() and target.is_file():
            return FileResponse(target)
        return FileResponse(_FRONT_DIST / "index.html")
