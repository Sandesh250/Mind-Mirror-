"""Security-aware repo visualizer — pulls the file tree, scans each code file
through the risk engine, and builds a node/edge graph with import relations.
"""
from __future__ import annotations

import asyncio
import base64
import json
import logging
import re
from pathlib import PurePosixPath
from typing import Any

import httpx

from . import risk_engine
from .github import _auth_headers, _safe_json, GithubError

log = logging.getLogger("mindmirror.visualize")

_GH_API = "https://api.github.com"
_TIMEOUT = httpx.Timeout(20.0, connect=5.0)

# Cap the repo fetch so huge monorepos don't melt the demo. 200 files is
# roughly 5× the old cap and covers most real-world repos end-to-end while
# staying well under GitHub's 5000 req/hr rate limit and finishing the
# scan in ~8–12 s on a warm connection.
MAX_FILES = 200
MAX_FILE_BYTES = 120_000
CONCURRENCY = 8

# Extensions we understand (scanner or import heuristics).
# The import-graph builder only runs on the first block below. The second
# block is scanned by the risk engine for secret literals — markdown /
# env files / configs are common secret-leak surfaces (README examples,
# committed .env files, Kubernetes manifests with inline tokens, etc.)
# even though they have no import relations to chart.
CODE_EXTS = {
    # --- Source code: scanned + charted ---
    ".py": "python",
    ".js": "javascript",
    ".jsx": "javascript",
    ".ts": "typescript",
    ".tsx": "typescript",
    ".mjs": "javascript",
    ".cjs": "javascript",
    ".go": "go",
    ".rs": "rust",
    ".java": "java",
    ".rb": "ruby",
    ".php": "php",
    ".cs": "csharp",
    ".c": "c",
    ".cc": "cpp",
    ".cpp": "cpp",
    ".h": "c",
    ".hpp": "cpp",
    ".sol": "solidity",
    ".sql": "sql",
    ".sh": "shell",
    # --- Text / docs / config: scanned for secrets, not charted ---
    ".md": "markdown",
    ".markdown": "markdown",
    ".mdx": "markdown",
    ".txt": "text",
    ".yml": "yaml",
    ".yaml": "yaml",
    ".toml": "toml",
    ".ini": "config",
    ".cfg": "config",
    ".conf": "config",
    ".properties": "properties",
    ".env": "env",
    ".dockerfile": "docker",
    ".tf": "terraform",
    ".tfvars": "terraform",
}

# Directories we skip outright (noisy, gigantic, or non-authored).
SKIP_DIR_PARTS = {
    "node_modules", ".venv", "venv", "__pycache__", ".git", "dist",
    "build", ".next", ".turbo", ".cache", "coverage", "target",
    ".idea", ".vscode", "vendor", "vendors", "third_party", "third-party",
    "bower_components", "fixtures",
    ".playwright-mcp", ".pytest_cache",
}

# File suffixes that mean a file is generated / minified / a vendored
# bundle — never authored by hand, never appropriate for autofix patches.
SKIP_FILE_SUFFIXES = (
    ".min.js", ".min.mjs", ".min.cjs", ".min.css",
    ".bundle.js", ".bundle.mjs", ".bundle.css",
    "-min.js", "-min.css",
    ".prod.js", ".production.js",
    ".compiled.js",
    ".lock",  # package-lock.json, yarn.lock, etc. — caught by extension too
    ".map",   # source maps
)

# Prefer scanning these "interesting" directories first when we hit the cap.
PRIORITY_DIRS = ("src", "app", "lib", "backend", "server", "api", "core", "internal")


def _classify(path: str) -> str | None:
    lower = path.lower()
    base = PurePosixPath(lower).name

    # Filename-based matches for files that either have no extension
    # (Dockerfile, Makefile) or a variable-suffix env convention
    # (.env, .env.local, .env.production, .env.staging, …).
    if base == ".env" or base.startswith(".env."):
        return "env"
    if base == "dockerfile" or base.startswith("dockerfile."):
        return "docker"
    if base == "makefile":
        return "makefile"
    # Dependency manifests — included so the SBOM extractor can parse them.
    if base in MANIFEST_FILES:
        return MANIFEST_FILES[base]

    for ext, lang in CODE_EXTS.items():
        if lower.endswith(ext):
            return lang
    return None


# Filename → ecosystem label. Tracks every dependency manifest the SBOM
# extractor knows how to parse. Listed by basename so we catch them
# regardless of where they live in the tree.
MANIFEST_FILES: dict[str, str] = {
    "package.json": "manifest_npm",
    "composer.json": "manifest_composer",
    "go.mod": "manifest_go",
    "go.sum": "manifest_go",
    "gemfile": "manifest_ruby",
    "gemfile.lock": "manifest_ruby",
    "pipfile": "manifest_python",
    "pipfile.lock": "manifest_python",
    "pom.xml": "manifest_maven",
    "build.gradle": "manifest_gradle",
    "build.gradle.kts": "manifest_gradle",
    "cargo.toml": "manifest_rust",
}


def _should_skip(path: str) -> bool:
    parts = PurePosixPath(path).parts
    if any(p in SKIP_DIR_PARTS for p in parts):
        return True
    lower = path.lower()
    if any(lower.endswith(suf) for suf in SKIP_FILE_SUFFIXES):
        return True
    return False


def _is_minified(text: str) -> bool:
    """Heuristic: if the average non-empty line is unusually long, the file
    is almost certainly minified. Single-line bundles trigger immediately."""
    lines = [line for line in text.splitlines() if line.strip()]
    if not lines:
        return False
    if len(lines) == 1 and len(lines[0]) > 500:
        return True
    avg = sum(len(line) for line in lines) / len(lines)
    return avg > 300 and len(lines) > 4


def _priority(path: str) -> tuple:
    """Sort key: prioritized top-level dir, then by depth, then alphabetical."""
    parts = PurePosixPath(path).parts
    top = parts[0] if parts else ""
    is_priority = 0 if top in PRIORITY_DIRS else 1
    return (is_priority, len(parts), path)


async def _gh_get(client: httpx.AsyncClient, url: str, token: str, **kwargs) -> Any:
    r = await client.get(url, headers=_auth_headers(token), **kwargs)
    if r.status_code >= 400:
        raise GithubError(r.status_code, _safe_json(r))
    return r.json()


# --- import extraction (per language, cheap regex) ---

_PY_IMPORT_RX = re.compile(
    r"^\s*(?:from\s+(?P<from>[\w.]+)\s+import|import\s+(?P<imp>[\w.]+))",
    re.MULTILINE,
)
_JS_IMPORT_RX = re.compile(
    r"""(?:^|\s)(?:import\s+(?:[\w*{}\s,]+from\s+)?|require\s*\()\s*['"]([^'"]+)['"]""",
    re.MULTILINE,
)
_GO_IMPORT_RX = re.compile(r'import\s+(?:\(\s*([^)]*)\)|"([^"]+)")', re.MULTILINE | re.DOTALL)
_JAVA_IMPORT_RX = re.compile(r"^\s*import\s+([\w.]+);", re.MULTILINE)


def _extract_imports(path: str, lang: str, code: str) -> list[str]:
    """Return raw import specifiers (not yet resolved to files in the set)."""
    if lang == "python":
        hits: list[str] = []
        for m in _PY_IMPORT_RX.finditer(code):
            hits.append(m.group("from") or m.group("imp") or "")
        return [h for h in hits if h]
    if lang in ("javascript", "typescript"):
        return [m.group(1) for m in _JS_IMPORT_RX.finditer(code)]
    if lang == "go":
        out: list[str] = []
        for m in _GO_IMPORT_RX.finditer(code):
            block = m.group(1)
            single = m.group(2)
            if single:
                out.append(single.strip())
            if block:
                for line in block.splitlines():
                    line = line.strip()
                    if not line:
                        continue
                    q = re.search(r'"([^"]+)"', line)
                    if q:
                        out.append(q.group(1))
        return out
    if lang == "java":
        return [m.group(1) for m in _JAVA_IMPORT_RX.finditer(code)]
    return []


def _resolve_python_import(
    importer: str, spec: str, index: dict[str, str]
) -> str | None:
    """Resolve `from pkg.sub import foo` against the scanned file set.

    Handles three styles:
      * Relative: `from .foo import x` / `from ..utils import y` — anchored
        to the importer's directory, walking up one dir per extra leading dot.
      * Absolute from repo root: `from backend.engines import risk_engine`.
      * Absolute package-local: `from engines import risk_engine` when the
        importer sits inside `backend/` and `backend/` is on sys.path at
        runtime. The resolver walks up the importer's ancestor directories
        and retries the lookup from each one.
    """
    parts = spec.split(".")
    importer_dir_str = str(PurePosixPath(importer).parent)
    dir_parts = [p for p in importer_dir_str.split("/") if p and p != "."]

    # --- Relative imports (leading dot(s)) ---
    if parts and parts[0] == "":
        ups = 0
        while ups < len(parts) and parts[ups] == "":
            ups += 1
        tail = parts[ups:]
        anchored = dir_parts[: len(dir_parts) - (ups - 1)] if ups > 1 else dir_parts
        candidates = ["/".join(anchored + tail)]
    else:
        # --- Absolute imports: try root first, then prepend each ancestor
        #     directory of the importer. Covers repos whose `src/` or
        #     `backend/` directory IS the package root at runtime. ---
        candidates = ["/".join(parts)]
        for i in range(len(dir_parts), 0, -1):
            prefix = "/".join(dir_parts[:i])
            candidates.append(f"{prefix}/{'/'.join(parts)}")

    seen: set[str] = set()
    for candidate in candidates:
        if not candidate or candidate in seen:
            continue
        seen.add(candidate)
        # Direct module hit.
        for guess in (f"{candidate}.py", f"{candidate}/__init__.py"):
            if guess in index:
                return guess
        # Drop the trailing segment — it's often a class/function symbol,
        # not a module (`from foo.bar import Baz` → look for foo/bar.py).
        sub = candidate.split("/")
        if len(sub) > 1:
            trimmed = "/".join(sub[:-1])
            for guess in (f"{trimmed}.py", f"{trimmed}/__init__.py"):
                if guess in index:
                    return guess
    return None


# Common source-root prefixes the `@/` and `~/` aliases remap to. Ordered
# by priority — the first existing root wins.
_JS_SRC_ROOTS = (
    "src",
    "frontend/src",
    "apps/web/src",
    "app/src",
    "web/src",
    "client/src",
    "packages/ui/src",
    "frontend",
    "app",
)


def _detect_js_src_roots(index: dict[str, str]) -> list[str]:
    """Pick the subset of common source roots that actually exist in the
    scanned file set so `@/…` aliases have a real target to aim at."""
    present = {
        "/".join(PurePosixPath(p).parts[:2])
        for p in index
        if len(PurePosixPath(p).parts) >= 2
    }
    present |= {PurePosixPath(p).parts[0] for p in index if PurePosixPath(p).parts}
    return [r for r in _JS_SRC_ROOTS if r in present]


def _resolve_js_import(
    importer: str, spec: str, index: dict[str, str], src_roots: list[str]
) -> str | None:
    exts = (".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs")

    def _probe(base: str) -> str | None:
        if base in index:
            return base
        for ext in exts:
            if f"{base}{ext}" in index:
                return f"{base}{ext}"
            if f"{base}/index{ext}" in index:
                return f"{base}/index{ext}"
        return None

    # --- Relative paths (./foo, ../bar) ---
    if spec.startswith(".") or spec.startswith("/"):
        importer_dir = PurePosixPath(importer).parent
        target = str(PurePosixPath((importer_dir / spec).as_posix()))
        return _probe(target)

    # --- Path aliases ---
    # Vite/Next/CRA convention: @/foo → {src}/foo
    # Nuxt / some configs: ~/foo or ~foo → {src}/foo
    # tsconfig paths aren't parsed; we cover the dominant @/ + ~/ case.
    aliased: str | None = None
    if spec.startswith("@/"):
        aliased = spec[2:]
    elif spec.startswith("~/"):
        aliased = spec[2:]
    elif spec.startswith("~") and not spec.startswith("~~"):
        aliased = spec[1:]
    if aliased:
        for root in src_roots:
            hit = _probe(f"{root}/{aliased}")
            if hit:
                return hit

    # --- Bare package-local imports (no prefix) that happen to match a
    #     file under any known src root. Example: `import x from "lib/util"`
    #     in repos where `lib/` is its own root. We only attempt this when
    #     the spec contains a path separator — single-word specs are
    #     almost always npm packages and matching them loosely would
    #     create huge false-positive edges. ---
    if "/" in spec and not spec.startswith("@"):
        for root in src_roots:
            hit = _probe(f"{root}/{spec}")
            if hit:
                return hit
        # Try at repo root too.
        hit = _probe(spec)
        if hit:
            return hit

    return None


def _resolve_go_import(spec: str, index: dict[str, str], go_module: str | None) -> str | None:
    """Strip the Go module prefix and look for matching .go files.

    If the spec starts with the detected module name, the remainder is a
    repo-relative path. We link to any `.go` file we scanned under that
    subtree.
    """
    if not go_module or not spec.startswith(go_module):
        return None
    sub = spec[len(go_module):].lstrip("/")
    if not sub:
        return None
    # A Go import points at a package directory — pick the first .go file
    # we scanned under that dir.
    for path in index:
        if path.startswith(f"{sub}/") and path.endswith(".go"):
            return path
        if path == f"{sub}.go":
            return path
    return None


def _resolve_java_import(spec: str, index: dict[str, str]) -> str | None:
    """Java packages map to directory structure. Try common Maven/Gradle
    source roots."""
    rel = spec.replace(".", "/") + ".java"
    for prefix in ("src/main/java", "src/java", "main/java", "java", ""):
        candidate = f"{prefix}/{rel}" if prefix else rel
        candidate = candidate.lstrip("/")
        if candidate in index:
            return candidate
    return None


def _detect_go_module(contents: dict[str, str]) -> str | None:
    """Grep go.mod (if scanned) for its module declaration."""
    for path, text in contents.items():
        if PurePosixPath(path).name == "go.mod":
            m = re.search(r"^\s*module\s+(\S+)", text, re.MULTILINE)
            if m:
                return m.group(1)
    return None


# --- SBOM extraction --------------------------------------------------
#
# Each parser takes a raw manifest's text + its repo path, returns a list
# of `{name, version, ecosystem, source}` entries. Parsers fail open —
# malformed manifests yield no entries instead of raising.


def _parse_requirements_txt(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    for raw in text.splitlines():
        line = raw.split("#", 1)[0].strip()
        if not line or line.startswith("-") or line.startswith("git+"):
            continue
        # name(==|>=|<=|~=|>|<|!=)version  — tolerate extras like name[ext]==1.0
        m = re.match(
            r"^([A-Za-z0-9][A-Za-z0-9._-]*)(?:\[[^\]]+\])?\s*"
            r"(?:(==|>=|<=|~=|>|<|!=|===)\s*([A-Za-z0-9._\-+!*]+))?",
            line,
        )
        if not m:
            continue
        out.append(
            {
                "name": m.group(1),
                "version": m.group(3) or "*",
                "ecosystem": "pypi",
                "source": source,
            }
        )
    return out


def _parse_package_json(text: str, source: str) -> list[dict]:
    try:
        data = json.loads(text)
    except Exception:
        return []
    out: list[dict] = []
    for key in ("dependencies", "devDependencies", "peerDependencies", "optionalDependencies"):
        block = data.get(key) or {}
        if not isinstance(block, dict):
            continue
        for name, version in block.items():
            out.append(
                {
                    "name": str(name),
                    "version": str(version),
                    "ecosystem": "npm",
                    "source": source,
                }
            )
    return out


def _parse_composer_json(text: str, source: str) -> list[dict]:
    try:
        data = json.loads(text)
    except Exception:
        return []
    out: list[dict] = []
    for key in ("require", "require-dev"):
        block = data.get(key) or {}
        if not isinstance(block, dict):
            continue
        for name, version in block.items():
            if str(name).lower() == "php":
                continue
            out.append(
                {
                    "name": str(name),
                    "version": str(version),
                    "ecosystem": "packagist",
                    "source": source,
                }
            )
    return out


def _parse_go_mod(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    # Multi-line require block: require ( ... )
    for block in re.finditer(r"require\s*\(\s*([\s\S]*?)\s*\)", text):
        for raw in block.group(1).splitlines():
            line = raw.split("//", 1)[0].strip()
            if not line:
                continue
            parts = line.split()
            if len(parts) >= 2:
                out.append(
                    {
                        "name": parts[0],
                        "version": parts[1],
                        "ecosystem": "go",
                        "source": source,
                    }
                )
    # Single-line: require name version
    for m in re.finditer(r"^\s*require\s+(\S+)\s+(\S+)\s*$", text, re.MULTILINE):
        out.append(
            {
                "name": m.group(1),
                "version": m.group(2),
                "ecosystem": "go",
                "source": source,
            }
        )
    return out


def _parse_gemfile(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    for m in re.finditer(
        r"^\s*gem\s+['\"]([^'\"]+)['\"](?:\s*,\s*['\"]([^'\"]+)['\"])?",
        text,
        re.MULTILINE,
    ):
        out.append(
            {
                "name": m.group(1),
                "version": m.group(2) or "*",
                "ecosystem": "rubygems",
                "source": source,
            }
        )
    return out


def _parse_pipfile(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    section: str | None = None
    for raw in text.splitlines():
        line = raw.strip()
        if line.startswith("[") and line.endswith("]"):
            section = line[1:-1]
            continue
        if section not in ("packages", "dev-packages"):
            continue
        m = re.match(r'^\s*([A-Za-z0-9._-]+)\s*=\s*["\']([^"\']*)["\']', raw)
        if m:
            out.append(
                {
                    "name": m.group(1),
                    "version": m.group(2) or "*",
                    "ecosystem": "pypi",
                    "source": source,
                }
            )
    return out


def _parse_pyproject_toml(text: str, source: str) -> list[dict]:
    """Best-effort PEP 621 + Poetry parse without depending on a TOML lib."""
    out: list[dict] = []
    # PEP 621: [project] dependencies = ["foo>=1.0", "bar==2"]
    proj = re.search(r"\[project\]([\s\S]*?)(?:\n\[|\Z)", text)
    if proj:
        deps = re.search(r"^\s*dependencies\s*=\s*\[([\s\S]*?)\]", proj.group(1), re.MULTILINE)
        if deps:
            for m in re.finditer(r'["\']([^"\']+)["\']', deps.group(1)):
                spec = m.group(1)
                pm = re.match(
                    r"^([A-Za-z0-9][A-Za-z0-9._-]*)\s*"
                    r"(?:(==|>=|<=|~=|>|<|!=|===)\s*([A-Za-z0-9._\-+!*]+))?",
                    spec,
                )
                if pm:
                    out.append(
                        {
                            "name": pm.group(1),
                            "version": pm.group(3) or "*",
                            "ecosystem": "pypi",
                            "source": source,
                        }
                    )
    # Poetry: [tool.poetry.dependencies] foo = "^1"
    poetry = re.search(
        r"\[tool\.poetry\.dependencies\]([\s\S]*?)(?:\n\[|\Z)", text
    )
    if poetry:
        for m in re.finditer(
            r"^\s*([A-Za-z0-9._-]+)\s*=\s*[\"']([^\"']+)[\"']",
            poetry.group(1),
            re.MULTILINE,
        ):
            if m.group(1).lower() == "python":
                continue
            out.append(
                {
                    "name": m.group(1),
                    "version": m.group(2),
                    "ecosystem": "pypi",
                    "source": source,
                }
            )
    return out


def _parse_pom_xml(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    # Naïve: pull every <dependency>…<groupId>…</groupId>…<artifactId>…</artifactId>
    for m in re.finditer(
        r"<dependency>\s*[\s\S]*?<groupId>\s*([^<]+?)\s*</groupId>"
        r"\s*[\s\S]*?<artifactId>\s*([^<]+?)\s*</artifactId>"
        r"(?:\s*[\s\S]*?<version>\s*([^<]+?)\s*</version>)?",
        text,
    ):
        out.append(
            {
                "name": f"{m.group(1)}:{m.group(2)}",
                "version": m.group(3) or "*",
                "ecosystem": "maven",
                "source": source,
            }
        )
    return out


def _parse_gradle(text: str, source: str) -> list[dict]:
    out: list[dict] = []
    # implementation 'group:artifact:version' / api "group:artifact:version"
    for m in re.finditer(
        r"\b(?:implementation|api|compile|testImplementation)\s*[\(\s]\s*"
        r"['\"]([^'\":]+):([^'\":]+):([^'\"\s]+)['\"]",
        text,
    ):
        out.append(
            {
                "name": f"{m.group(1)}:{m.group(2)}",
                "version": m.group(3),
                "ecosystem": "maven",
                "source": source,
            }
        )
    return out


def _parse_cargo_toml(text: str, source: str) -> list[dict]:
    """Parse [dependencies] / [dev-dependencies] in Cargo.toml without a TOML lib."""
    out: list[dict] = []
    for header in ("dependencies", "dev-dependencies", "build-dependencies"):
        block = re.search(
            rf"\[{re.escape(header)}\]([\s\S]*?)(?:\n\[|\Z)", text
        )
        if not block:
            continue
        for m in re.finditer(
            r"^\s*([A-Za-z0-9._-]+)\s*=\s*"
            r"(?:[\"']([^\"']+)[\"']|\{[^}]*version\s*=\s*[\"']([^\"']+)[\"'][^}]*\})",
            block.group(1),
            re.MULTILINE,
        ):
            out.append(
                {
                    "name": m.group(1),
                    "version": m.group(2) or m.group(3) or "*",
                    "ecosystem": "crates",
                    "source": source,
                }
            )
    return out


def extract_sbom(contents: dict[str, str]) -> list[dict]:
    """Walk every scanned file, dispatch on the manifest type, and return a
    deduplicated list of dependency entries across the whole repo."""
    out: list[dict] = []
    for path, text in contents.items():
        base = PurePosixPath(path).name.lower()
        if base == "package.json":
            out.extend(_parse_package_json(text, path))
        elif base == "composer.json":
            out.extend(_parse_composer_json(text, path))
        elif base == "requirements.txt" or base.startswith("requirements") and base.endswith(".txt"):
            out.extend(_parse_requirements_txt(text, path))
        elif base == "pyproject.toml":
            out.extend(_parse_pyproject_toml(text, path))
        elif base in ("pipfile", "pipfile.lock"):
            out.extend(_parse_pipfile(text, path))
        elif base in ("gemfile", "gemfile.lock"):
            out.extend(_parse_gemfile(text, path))
        elif base == "go.mod":
            out.extend(_parse_go_mod(text, path))
        elif base == "pom.xml":
            out.extend(_parse_pom_xml(text, path))
        elif base in ("build.gradle", "build.gradle.kts"):
            out.extend(_parse_gradle(text, path))
        elif base == "cargo.toml":
            out.extend(_parse_cargo_toml(text, path))

    # Deduplicate by (ecosystem, name, version) — package can appear in
    # multiple manifests; keep the first source.
    seen: set[tuple[str, str, str]] = set()
    unique: list[dict] = []
    for e in out:
        key = (e["ecosystem"], e["name"].lower(), e["version"])
        if key in seen:
            continue
        seen.add(key)
        unique.append(e)
    # Stable sort: ecosystem, then name.
    unique.sort(key=lambda e: (e["ecosystem"], e["name"].lower()))
    return unique


def _resolve(
    lang: str,
    importer: str,
    spec: str,
    index: dict[str, str],
    *,
    js_src_roots: list[str],
    go_module: str | None,
) -> str | None:
    if lang == "python":
        return _resolve_python_import(importer, spec, index)
    if lang in ("javascript", "typescript"):
        return _resolve_js_import(importer, spec, index, js_src_roots)
    if lang == "go":
        return _resolve_go_import(spec, index, go_module)
    if lang == "java":
        return _resolve_java_import(spec, index)
    return None


# --- main pipeline ---


async def visualize_repo(token: str, owner: str, repo: str) -> dict:
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        repo_meta = await _gh_get(client, f"{_GH_API}/repos/{owner}/{repo}", token)
        branch = repo_meta.get("default_branch") or "main"
        # Resolve branch → commit SHA → tree.
        ref = await _gh_get(client, f"{_GH_API}/repos/{owner}/{repo}/branches/{branch}", token)
        commit = (ref or {}).get("commit") or {}
        head_sha = commit.get("sha")
        tree_sha = (((commit.get("commit") or {}).get("tree")) or {}).get("sha")
        if not head_sha or not tree_sha:
            raise GithubError(502, {"message": f"Branch '{branch}' has no resolvable commit tree."})

        tree = await _gh_get(
            client,
            f"{_GH_API}/repos/{owner}/{repo}/git/trees/{tree_sha}",
            token,
            params={"recursive": "1"},
        )

        all_files = [
            t for t in tree.get("tree", []) if t.get("type") == "blob" and t.get("path")
        ]
        truncated = bool(tree.get("truncated"))

        # Filter + prioritize.
        candidates: list[tuple[dict, str]] = []  # (tree_entry, lang)
        for t in all_files:
            path = t["path"]
            if _should_skip(path):
                continue
            lang = _classify(path)
            if not lang:
                continue
            size = int(t.get("size") or 0)
            if size > MAX_FILE_BYTES:
                continue
            candidates.append((t, lang))

        candidates.sort(key=lambda c: _priority(c[0]["path"]))
        picked = candidates[:MAX_FILES]

        # Parallel-fetch each file's contents, bounded by a semaphore.
        sem = asyncio.Semaphore(CONCURRENCY)

        async def _fetch_one(entry: dict) -> tuple[dict, str | None]:
            async with sem:
                url = f"{_GH_API}/repos/{owner}/{repo}/contents/{entry['path']}"
                try:
                    body = await _gh_get(client, url, token, params={"ref": head_sha})
                except GithubError as e:
                    log.warning("visualize: content fetch failed %s: %s", entry["path"], e)
                    return entry, None
                if isinstance(body, list):
                    return entry, None
                raw = body.get("content") or ""
                encoding = body.get("encoding") or "base64"
                try:
                    if encoding == "base64":
                        data = base64.b64decode(raw)
                    else:
                        data = raw.encode("utf-8")
                    text = data.decode("utf-8")
                except Exception:
                    return entry, None
                return entry, text

        fetched = await asyncio.gather(*[_fetch_one(e) for (e, _) in picked])

    # Now: scan each file and extract imports.
    index: dict[str, str] = {}  # path -> lang
    contents: dict[str, str] = {}
    lang_of: dict[str, str] = {}
    for (entry, _lang), (_, text) in zip(picked, fetched):
        if text is None:
            continue
        path = entry["path"]
        # Detect minified bundles after the fetch (the file size cap
        # alone doesn't catch e.g. a 100-KB single-line minified JS that
        # passes _should_skip's suffix check). Skip them entirely so the
        # scanner doesn't flag patterns inside vendored libraries and the
        # autofix tab doesn't propose patches that would corrupt them.
        if _is_minified(text):
            log.info("skipping minified file: %s", path)
            continue
        lang = _classify(path) or "unknown"
        index[path] = lang
        lang_of[path] = lang
        contents[path] = text

    nodes: list[dict] = []
    summary = {"critical": 0, "high": 0, "medium": 0, "low": 0, "safe": 0}
    for path, text in contents.items():
        scan = risk_engine.scan(text).to_dict()
        sev = scan["severity"]
        if scan["risk_score"] <= 0 and not scan["vulnerabilities"]:
            display_sev = "safe"
        else:
            display_sev = sev if sev in ("critical", "high", "medium", "low") else "low"
        summary[display_sev] = summary.get(display_sev, 0) + 1
        parts = PurePosixPath(path).parts
        directory = "/".join(parts[:-1]) if len(parts) > 1 else ""
        nodes.append({
            "id": path,
            "path": path,
            "name": PurePosixPath(path).name,
            "dir": directory,
            "lang": lang_of[path],
            "loc": len(text.splitlines()),
            "size": len(text),
            "risk_score": scan["risk_score"],
            "severity": display_sev,
            "exposed_secrets": scan["exposed_secrets"],
            "vuln_type": scan["vuln_type"],
            "findings": [
                {
                    "title": v["title"],
                    "severity": v["severity"],
                    "line": v.get("line"),
                    "category": v.get("category"),
                    "fix_hint": v.get("fix_hint"),
                    # The literal offending line from the user's source —
                    # surfaced so the Auto AI Suggestions tab shows a real
                    # "before" diff instead of a hardcoded template.
                    "evidence": v.get("evidence"),
                }
                for v in scan["vulnerabilities"][:6]
            ],
            "summary_line": scan["summary"],
        })

    # Edges from import resolution.
    # Precompute source roots (for @/ aliases) and Go module name (if any)
    # once — both are expensive to recompute per-import.
    js_src_roots = _detect_js_src_roots(index)
    go_module = _detect_go_module(contents)
    log.info(
        "visualize-repo: js_src_roots=%s go_module=%s",
        js_src_roots,
        go_module,
    )

    edges: list[dict] = []
    seen_edges: set[tuple[str, str]] = set()
    for path, text in contents.items():
        lang = lang_of[path]
        specs = _extract_imports(path, lang, text)
        for spec in specs:
            target = _resolve(
                lang,
                path,
                spec,
                index,
                js_src_roots=js_src_roots,
                go_module=go_module,
            )
            if not target or target == path:
                continue
            key = (path, target)
            if key in seen_edges:
                continue
            seen_edges.add(key)
            edges.append({
                "id": f"{path}->{target}",
                "source": path,
                "target": target,
                "kind": "import",
            })

    # Directory buckets (for frontend clustering).
    dir_set: dict[str, int] = {}
    for n in nodes:
        dir_set[n["dir"]] = dir_set.get(n["dir"], 0) + 1
    dirs = [
        {"id": d or "<root>", "name": d.split("/")[-1] if d else "<root>", "path": d, "count": c}
        for d, c in sorted(dir_set.items())
    ]

    return {
        "repo": f"{owner}/{repo}",
        "branch": branch,
        "sha": head_sha,
        "short_sha": head_sha[:7],
        "total_files": len(all_files),
        "scanned_files": len(nodes),
        "truncated": truncated,
        "summary": summary,
        "dirs": dirs,
        "nodes": nodes,
        "edges": edges,
        "sbom": extract_sbom(contents),
    }
