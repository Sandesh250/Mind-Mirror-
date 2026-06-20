"""Thin httpx wrappers around GitHub's Device Flow + REST endpoints.

No state persisted. Tokens are caller-supplied on every call.
"""
from __future__ import annotations

import base64
import logging
import time
import urllib.parse
from typing import Any

import httpx

log = logging.getLogger("mindmirror.github")

_GH_API = "https://api.github.com"
_GH_OAUTH = "https://github.com"
_UA = "mindmirror/1.0 (+https://github.com/anthropics/claude-code)"
_ACCEPT = "application/vnd.github+json"
_DEFAULT_TIMEOUT = httpx.Timeout(15.0, connect=5.0)

# Scopes requested during Device Flow. read:user lets us show name/avatar;
# repo lets us read public + private repos and their contents.
DEVICE_FLOW_SCOPES = "repo read:user"

# Caps to keep the demo bounded — huge files / huge commits are not useful.
MAX_FILES_PER_COMMIT = 6
MAX_FILE_BYTES = 200_000


class GithubError(Exception):
    def __init__(self, status: int, payload: Any):
        self.status = status
        self.payload = payload
        super().__init__(f"GitHub error {status}: {payload}")


async def start_device_flow(client_id: str) -> dict:
    url = f"{_GH_OAUTH}/login/device/code"
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        r = await client.post(
            url,
            data={"client_id": client_id, "scope": DEVICE_FLOW_SCOPES},
            headers={"Accept": "application/json", "User-Agent": _UA},
        )
    if r.status_code != 200:
        raise GithubError(r.status_code, r.text)
    body = r.json()
    return {
        "user_code": body["user_code"],
        "device_code": body["device_code"],
        "verification_uri": body["verification_uri"],
        "verification_uri_complete": body.get("verification_uri_complete"),
        "interval": int(body.get("interval", 5)),
        "expires_in": int(body.get("expires_in", 900)),
    }


async def poll_access_token(client_id: str, device_code: str) -> dict:
    """One poll attempt. Returns a dict with a `status` key.

    Possible statuses: pending, slow_down, success, expired, denied, error.
    """
    url = f"{_GH_OAUTH}/login/oauth/access_token"
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        r = await client.post(
            url,
            data={
                "client_id": client_id,
                "device_code": device_code,
                "grant_type": "urn:ietf:params:oauth:grant-type:device_code",
            },
            headers={"Accept": "application/json", "User-Agent": _UA},
        )
    if r.status_code != 200:
        return {"status": "error", "message": f"github {r.status_code}"}
    body = r.json()
    if "access_token" in body:
        return {"status": "success", "access_token": body["access_token"]}
    err = body.get("error")
    if err == "authorization_pending":
        return {"status": "pending", "interval": int(body.get("interval", 5))}
    if err == "slow_down":
        return {"status": "slow_down", "interval": int(body.get("interval", 10))}
    if err == "expired_token":
        return {"status": "expired", "message": "Device code expired — restart sign-in."}
    if err == "access_denied":
        return {"status": "denied", "message": "You cancelled the authorization."}
    return {"status": "error", "message": body.get("error_description") or str(body)}


def _auth_headers(token: str) -> dict:
    return {
        "Authorization": f"Bearer {token}",
        "Accept": _ACCEPT,
        "User-Agent": _UA,
        "X-GitHub-Api-Version": "2022-11-28",
    }


async def _get(client: httpx.AsyncClient, url: str, token: str, **kwargs) -> Any:
    r = await client.get(url, headers=_auth_headers(token), **kwargs)
    if r.status_code >= 400:
        raise GithubError(r.status_code, _safe_json(r))
    return r.json()


def _safe_json(r: httpx.Response) -> Any:
    try:
        return r.json()
    except Exception:
        return r.text


async def fetch_user(token: str) -> dict:
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        body = await _get(client, f"{_GH_API}/user", token)
    return {
        "login": body["login"],
        "name": body.get("name"),
        "avatar_url": body.get("avatar_url"),
        "html_url": body.get("html_url"),
    }


async def fetch_repos(token: str, per_page: int = 100, max_repos: int = 300) -> list[dict]:
    url = f"{_GH_API}/user/repos"
    body: list[dict] = []
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        page = 1
        while len(body) < max_repos:
            chunk = await _get(client, url, token, params={
                "sort": "updated",
                "direction": "desc",
                "per_page": per_page,
                "page": page,
                "visibility": "all",
                "affiliation": "owner,collaborator,organization_member",
            })
            if not chunk:
                break
            body.extend(chunk)
            if len(chunk) < per_page:
                break
            page += 1
    body = body[:max_repos]
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "full_name": r["full_name"],
            "private": r["private"],
            "default_branch": r.get("default_branch") or "main",
            "pushed_at": r.get("pushed_at"),
            "html_url": r.get("html_url"),
            "description": r.get("description"),
            "language": r.get("language"),
        }
        for r in body
    ]


async def fetch_latest_commit_changes(
    token: str, owner: str, repo: str
) -> dict:
    """Get the latest commit on the default branch + per-file diff stats and
    the full file contents at that commit SHA (capped per file).
    """
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        # Resolve the default branch from the repo metadata (the caller may
        # not have it if they came from a deep link).
        repo_meta = await _get(client, f"{_GH_API}/repos/{owner}/{repo}", token)
        branch = repo_meta.get("default_branch") or "main"

        # Latest commit on that branch.
        commits = await _get(
            client,
            f"{_GH_API}/repos/{owner}/{repo}/commits",
            token,
            params={"sha": branch, "per_page": 1},
        )
        if not commits:
            raise GithubError(404, {"error": "no_commits", "repo": repo})
        head = commits[0]
        sha = head["sha"]

        # Detail including the files array with additions/deletions/patch.
        detail = await _get(
            client,
            f"{_GH_API}/repos/{owner}/{repo}/commits/{sha}",
            token,
        )

        files_meta = detail.get("files") or []
        out_files: list[dict] = []
        for f in files_meta[:MAX_FILES_PER_COMMIT]:
            path = f.get("filename")
            if not path:
                continue
            status = f.get("status", "modified")
            additions = int(f.get("additions") or 0)
            deletions = int(f.get("deletions") or 0)

            if status == "removed":
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None,
                    "skipped_reason": "file removed in this commit — nothing to analyze",
                })
                continue

            # Fetch the file contents at this commit SHA.
            try:
                content_resp = await _get(
                    client,
                    f"{_GH_API}/repos/{owner}/{repo}/contents/{path}",
                    token,
                    params={"ref": sha},
                )
            except GithubError as e:
                log.warning("content fetch failed for %s: %s", path, e)
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None, "skipped_reason": f"content fetch failed ({e.status})",
                })
                continue

            if isinstance(content_resp, list):
                # directory — shouldn't happen for a file path
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None, "skipped_reason": "path resolved to a directory",
                })
                continue

            size = int(content_resp.get("size") or 0)
            if size > MAX_FILE_BYTES:
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None,
                    "skipped_reason": f"file too large ({size} bytes, cap {MAX_FILE_BYTES})",
                })
                continue

            encoding = content_resp.get("encoding") or "base64"
            raw = content_resp.get("content") or ""
            try:
                if encoding == "base64":
                    body_bytes = base64.b64decode(raw)
                else:
                    body_bytes = raw.encode("utf-8")
            except Exception as e:
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None, "skipped_reason": f"decode failed: {e}",
                })
                continue

            # Best-effort decode to text; binary files skipped.
            try:
                text = body_bytes.decode("utf-8")
            except UnicodeDecodeError:
                out_files.append({
                    "path": path, "status": status,
                    "additions": additions, "deletions": deletions,
                    "content": None,
                    "skipped_reason": "binary file — not analyzed",
                })
                continue

            out_files.append({
                "path": path, "status": status,
                "additions": additions, "deletions": deletions,
                "content": text,
                "skipped_reason": None,
            })

        # Commit meta for the response envelope.
        commit = detail.get("commit") or {}
        author = commit.get("author") or {}
        committer_login = (detail.get("author") or {}).get("login")

    return {
        "repo": f"{owner}/{repo}",
        "branch": branch,
        "sha": sha,
        "short_sha": sha[:7],
        "message": (commit.get("message") or "").split("\n", 1)[0][:240],
        "author": author.get("name") or committer_login or "unknown",
        "author_login": committer_login,
        "committed_at": author.get("date"),
        "html_url": detail.get("html_url") or f"https://github.com/{owner}/{repo}/commit/{sha}",
        "files": out_files,
    }


async def fetch_deployments(
    token: str, owner: str, repo: str, limit: int = 30
) -> list[dict]:
    """List recent GitHub Deployments for a repo, enriched with the latest
    status per deployment.

    Hits `GET /repos/{o}/{r}/deployments?per_page={limit}` then fans out a
    `GET /deployments/{id}/statuses?per_page=1` per row (8-way concurrent)
    so the UI can render state chips (success/failure/queued/in_progress/
    inactive/error) without a second round-trip.
    """
    import asyncio

    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        try:
            deployments = await _get(
                client,
                f"{_GH_API}/repos/{owner}/{repo}/deployments",
                token,
                params={"per_page": min(max(limit, 1), 100)},
            )
        except GithubError as e:
            raise e

        if not isinstance(deployments, list):
            return []

        sem = asyncio.Semaphore(8)

        async def _fetch_status(d: dict) -> dict:
            dep_id = d.get("id")
            status: dict | None = None
            if dep_id is not None:
                async with sem:
                    try:
                        resp = await _get(
                            client,
                            f"{_GH_API}/repos/{owner}/{repo}/deployments/{dep_id}/statuses",
                            token,
                            params={"per_page": 1},
                        )
                        if isinstance(resp, list) and resp:
                            status = resp[0]
                    except GithubError:
                        # Missing / forbidden statuses → row still renders
                        # with a `state: "unknown"` chip.
                        status = None
            creator = d.get("creator") or {}
            sha = d.get("sha") or ""
            return {
                "id": dep_id,
                "ref": d.get("ref"),
                "sha": sha,
                "short_sha": sha[:7] if sha else "",
                "environment": d.get("environment") or "unknown",
                "production_environment": bool(d.get("production_environment")),
                "transient_environment": bool(d.get("transient_environment")),
                "description": (d.get("description") or "").strip() or None,
                "creator_login": creator.get("login"),
                "creator_avatar_url": creator.get("avatar_url"),
                "created_at": d.get("created_at"),
                "updated_at": d.get("updated_at"),
                "commit_url": (
                    f"https://github.com/{owner}/{repo}/commit/{sha}" if sha else None
                ),
                "deployment_url": (
                    f"https://github.com/{owner}/{repo}/deployments/{dep_id}"
                    if dep_id is not None
                    else None
                ),
                "state": (status or {}).get("state") or "unknown",
                "state_description": (
                    (status or {}).get("description") or ""
                ).strip()
                or None,
                "environment_url": (status or {}).get("environment_url"),
                "log_url": (status or {}).get("log_url"),
                "status_created_at": (status or {}).get("created_at"),
            }

        enriched = await asyncio.gather(*[_fetch_status(d) for d in deployments])

    # GitHub returns newest-first already, but enforce a stable sort by
    # created_at descending just in case.
    enriched.sort(
        key=lambda r: r.get("created_at") or "",
        reverse=True,
    )
    return enriched


async def create_autofix_pr(
    *,
    token: str,
    owner: str,
    repo: str,
    file: str,
    old_line: str,
    new_line: str,
    line: int | None,
    title: str,
    body: str,
) -> dict:
    """Create a real pull-request applying a one-line patch.

    Flow:
        1. Resolve the repo's default branch and its head SHA.
        2. Create a new branch off that SHA.
        3. Read the target file's contents at the head SHA.
        4. Apply the patch (by line number if given, otherwise by exact
           substring match against `old_line`).
        5. Commit the updated contents to the new branch.
        6. Open a PR from the new branch into the default branch.

    Raises GithubError on any step's HTTP failure or when the patch can't
    be located safely. Best-effort branch cleanup happens if the commit
    step fails after the branch was created.
    """
    async with httpx.AsyncClient(timeout=_DEFAULT_TIMEOUT) as client:
        # 1. Default branch + head SHA
        repo_info = await _get(client, f"{_GH_API}/repos/{owner}/{repo}", token)
        base_branch = repo_info.get("default_branch") or "main"
        perms = repo_info.get("permissions") or {}
        if perms and not (perms.get("push") or perms.get("admin") or perms.get("maintain")):
            raise GithubError(
                403,
                {
                    "error": "no_write_access",
                    "detail": (
                        "Your GitHub account doesn't have push access to this repo. "
                        "Only repos you own or can collaborate on accept auto-fix PRs."
                    ),
                },
            )

        base_ref = await _get(
            client,
            f"{_GH_API}/repos/{owner}/{repo}/git/ref/heads/{base_branch}",
            token,
        )
        base_sha = base_ref["object"]["sha"]

        # 2. Create a unique branch. The timestamp + short base SHA avoids
        #    collisions across retries and between users.
        new_branch = f"mindmirror/autofix-{int(time.time())}-{base_sha[:6]}"
        r = await client.post(
            f"{_GH_API}/repos/{owner}/{repo}/git/refs",
            headers=_auth_headers(token),
            json={"ref": f"refs/heads/{new_branch}", "sha": base_sha},
        )
        if r.status_code >= 400:
            raise GithubError(r.status_code, _safe_json(r))

        cleanup_branch_on_failure = True

        async def _cleanup_branch() -> None:
            if not cleanup_branch_on_failure:
                return
            try:
                await client.delete(
                    f"{_GH_API}/repos/{owner}/{repo}/git/refs/heads/{new_branch}",
                    headers=_auth_headers(token),
                )
            except Exception:
                # Non-fatal: the user can delete the dangling branch from
                # the UI. We'd rather surface the original error.
                pass

        try:
            # 3. Read file at base SHA
            enc_path = urllib.parse.quote(file, safe="/")
            file_resp = await _get(
                client,
                f"{_GH_API}/repos/{owner}/{repo}/contents/{enc_path}",
                token,
                params={"ref": base_sha},
            )
            if isinstance(file_resp, list):
                raise GithubError(
                    400, {"error": "path_is_dir", "detail": f"{file} is a directory."}
                )
            file_sha = file_resp["sha"]
            encoding = file_resp.get("encoding") or "base64"
            raw = file_resp.get("content") or ""
            if encoding != "base64":
                raise GithubError(
                    500,
                    {"error": "unexpected_encoding", "encoding": encoding},
                )
            try:
                content = base64.b64decode(raw).decode("utf-8")
            except (ValueError, UnicodeDecodeError) as e:
                raise GithubError(
                    400,
                    {
                        "error": "binary_or_undecodable_file",
                        "detail": f"Couldn't decode {file} as UTF-8: {e}.",
                    },
                )

            # 4. Apply the patch. Prefer line-number replacement (preserves
            #    indentation), fall back to exact substring match.
            patched = _apply_single_line_patch(content, old_line, new_line, line)
            if patched is None:
                raise GithubError(
                    400,
                    {
                        "error": "could_not_locate_line",
                        "detail": (
                            "The scanner's evidence line wasn't found at the expected "
                            "location. The file may have changed since the scan — "
                            "re-run the analysis to get a fresh patch."
                        ),
                    },
                )
            if patched == content:
                raise GithubError(
                    400,
                    {
                        "error": "no_change",
                        "detail": "The proposed fix already matches the current line.",
                    },
                )

            # 5. Commit to the new branch.
            r = await client.put(
                f"{_GH_API}/repos/{owner}/{repo}/contents/{enc_path}",
                headers=_auth_headers(token),
                json={
                    "message": title,
                    "content": base64.b64encode(patched.encode("utf-8")).decode("ascii"),
                    "sha": file_sha,
                    "branch": new_branch,
                },
            )
            if r.status_code >= 400:
                raise GithubError(r.status_code, _safe_json(r))

            # 6. Open the PR.
            r = await client.post(
                f"{_GH_API}/repos/{owner}/{repo}/pulls",
                headers=_auth_headers(token),
                json={
                    "title": title,
                    "body": body,
                    "head": new_branch,
                    "base": base_branch,
                },
            )
            if r.status_code >= 400:
                raise GithubError(r.status_code, _safe_json(r))
            pr = r.json()

            cleanup_branch_on_failure = False
            return {
                "pr_url": pr["html_url"],
                "pr_number": int(pr["number"]),
                "branch": new_branch,
                "simulated": False,
            }
        except GithubError:
            await _cleanup_branch()
            raise
        except Exception:
            await _cleanup_branch()
            raise


def _apply_single_line_patch(
    content: str, old_line: str, new_line: str, line: int | None
) -> str | None:
    """Apply a one-line replacement, preserving the original indentation.

    Priority:
        1. If `line` is provided and valid, replace that exact line after
           verifying its stripped content matches `old_line`'s stripped
           content. This guards against silently patching the wrong line
           if the file drifted since the scan.
        2. Otherwise, substring-match `old_line` (stripped) against the
           file — replace the first occurrence, preserving surrounding
           whitespace.

    Returns the patched content, or `None` if no safe match was found.
    """
    # splitlines(keepends=True) preserves each line's trailing newline (or
    # lack thereof on the last line).
    lines = content.splitlines(keepends=True)
    old_stripped = (old_line or "").strip()

    def _indent_of(text: str) -> str:
        i = 0
        while i < len(text) and text[i] in (" ", "\t"):
            i += 1
        return text[:i]

    if line is not None and 1 <= line <= len(lines):
        original = lines[line - 1]
        original_content = original.rstrip("\n").rstrip("\r")
        if old_stripped and old_stripped not in original_content.strip():
            # Line drift — the evidence isn't there anymore. Refuse rather
            # than patch the wrong line.
            return None
        indent = _indent_of(original_content)
        new_body = new_line.lstrip()
        # Re-attach the original line ending (LF / CRLF / empty).
        if original.endswith("\r\n"):
            tail = "\r\n"
        elif original.endswith("\n"):
            tail = "\n"
        else:
            tail = ""
        lines[line - 1] = f"{indent}{new_body}{tail}"
        return "".join(lines)

    if old_stripped:
        # Find the first line whose stripped form contains the evidence.
        for idx, text in enumerate(lines):
            if old_stripped in text.strip():
                indent = _indent_of(text)
                new_body = new_line.lstrip()
                if text.endswith("\r\n"):
                    tail = "\r\n"
                elif text.endswith("\n"):
                    tail = "\n"
                else:
                    tail = ""
                lines[idx] = f"{indent}{new_body}{tail}"
                return "".join(lines)

    return None
