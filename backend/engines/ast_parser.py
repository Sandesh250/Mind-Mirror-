"""Turn a code snippet into the 5-layer flow graph the visualiser expects.

The parser is best-effort: for valid Python we use the stdlib `ast` module,
and for anything else (JS, broken Python, 3-liner snippets) we fall back to a
heuristic line-by-line builder. Either way the output matches the shape in
the frontend's `FlowGraph` contract.
"""
from __future__ import annotations

import ast
import re
from dataclasses import dataclass, field

from .risk_engine import Finding, RiskResult


@dataclass
class Node:
    id: str
    name: str
    kind: str
    risk: str
    line: int | None = None
    layers: list[str] = field(default_factory=list)
    detail: str = ""
    data_sensitivity: list[str] = field(default_factory=list)


@dataclass
class Edge:
    id: str
    source: str
    target: str
    tainted: bool = False
    label: str | None = None
    layer: str = "attack"


# ---------- heuristics ----------
_INPUT_SOURCES = re.compile(
    r"(request\.(args|form|json|GET|POST)|input\(|sys\.argv|os\.environ|"
    r"req\.body|params\.|\.query|event\[|process\.argv)",
    re.I,
)
_SINK_PATTERNS = re.compile(
    r"(execute|query|cursor\.execute|db\.|eval\(|exec\(|os\.system|"
    r"subprocess\.|open\(|requests\.|fetch\(|redirect\()",
    re.I,
)
_PII_HINTS = re.compile(r"(email|phone|ssn|dob|address|name|user_id)", re.I)
_PCI_HINTS = re.compile(r"(card|cvv|payment|charge|amount|bill|invoice)", re.I)
_HIPAA_HINTS = re.compile(r"(diagnosis|patient|health|record|mrn)", re.I)
_CRED_HINTS = re.compile(r"(password|token|session|secret)", re.I)


def _severity_to_risk(sev: str) -> str:
    return {
        "critical": "critical",
        "high": "high",
        "medium": "medium",
        "low": "low",
    }.get(sev, "safe")


def _classify_sensitivity(text: str) -> list[str]:
    tags: list[str] = []
    if _PII_HINTS.search(text):
        tags.append("PII")
    if _PCI_HINTS.search(text):
        tags.append("PCI-DSS")
    if _HIPAA_HINTS.search(text):
        tags.append("HIPAA")
    if _CRED_HINTS.search(text):
        tags.append("Credentials")
    return tags


def _find_dead_funcs(tree: ast.AST) -> list[str]:
    defined: dict[str, int] = {}
    called: set[str] = set()
    for node in ast.walk(tree):
        if isinstance(node, (ast.FunctionDef, ast.AsyncFunctionDef)):
            defined[node.name] = node.lineno
        elif isinstance(node, ast.Call):
            # bare call foo() and method call obj.foo() both count as "used"
            if isinstance(node.func, ast.Name):
                called.add(node.func.id)
            elif isinstance(node.func, ast.Attribute):
                called.add(node.func.attr)
    return [n for n in defined if n not in called and not n.startswith("_")]


def _find_privilege_gaps(code: str) -> list[str]:
    gaps: list[str] = []
    lines = code.splitlines()
    admin_seen = False
    for i, ln in enumerate(lines, 1):
        if re.search(r"(admin|root|superuser|is_staff|elevated)", ln, re.I):
            admin_seen = True
        if admin_seen and re.search(r"(def |function )", ln) and "check" not in ln.lower():
            if not re.search(r"(authorize|require_role|is_admin)", ln, re.I):
                gaps.append(f"Line {i}: role check missing after admin context")
                if len(gaps) >= 3:
                    break
    return gaps


def _mock_dependency_cves(code: str) -> list[dict]:
    cves: list[dict] = []
    if re.search(r"lodash\s*[<=]\s*['\"]?4\.17\.19", code):
        cves.append(
            {
                "package": "lodash",
                "version": "4.17.19",
                "cve": "CVE-2020-8203",
                "severity": "high",
                "chain": ["your code", "lodash", "prototype pollution"],
            }
        )
    if re.search(r"requests\s*[<=]\s*['\"]?2\.19", code):
        cves.append(
            {
                "package": "requests",
                "version": "2.19.1",
                "cve": "CVE-2018-18074",
                "severity": "high",
                "chain": ["your code", "requests", "urllib3"],
            }
        )
    if re.search(r"express\s*[<=]\s*['\"]?4\.16", code):
        cves.append(
            {
                "package": "express",
                "version": "4.16.0",
                "cve": "CVE-2022-24999",
                "severity": "high",
                "chain": ["your code", "express", "qs"],
            }
        )
    return cves


def build_graph(code: str, risk: RiskResult) -> dict:
    """Construct nodes + edges that the frontend renders in ReactFlow."""
    nodes: list[Node] = []
    edges: list[Edge] = []
    taint_sources: list[str] = []
    dead_fns: list[str] = []
    privilege_gaps: list[str] = []
    data_sensitivity: list[str] = []

    # Always start with a synthetic "code push" entry node
    nodes.append(
        Node(
            id="entry",
            name="Code push",
            kind="input",
            risk="safe",
            layers=["attack"],
            detail="Entry point — the CI/CD webhook the pipeline was triggered by.",
        )
    )

    # 1. Try Python AST. Fall back to heuristic.
    functions: list[tuple[str, int]] = []
    try:
        tree = ast.parse(code)
        for n in ast.walk(tree):
            if isinstance(n, (ast.FunctionDef, ast.AsyncFunctionDef)):
                functions.append((n.name, n.lineno))
        dead_fns = _find_dead_funcs(tree)
    except SyntaxError:
        # Heuristic: pick `def NAME(` or `function NAME(`
        for i, ln in enumerate(code.splitlines(), 1):
            m = re.match(r"\s*(?:def|function)\s+(\w+)\s*\(", ln)
            if m:
                functions.append((m.group(1), i))

    privilege_gaps = _find_privilege_gaps(code)
    dep_cves = _mock_dependency_cves(code)

    # 2. Input / source detection (taint sources)
    for i, ln in enumerate(code.splitlines(), 1):
        m = _INPUT_SOURCES.search(ln)
        if m:
            taint_sources.append(f"line {i}: {ln.strip()[:80]}")
            nid = f"src-{i}"
            nodes.append(
                Node(
                    id=nid,
                    name=f"Input · line {i}",
                    kind="input",
                    risk="medium",
                    line=i,
                    layers=["attack", "privilege"],
                    detail=f"Untrusted input: {m.group(0)}",
                )
            )
            edges.append(Edge(id=f"e-entry-{nid}", source="entry", target=nid, tainted=True))

    # 3. Function nodes
    for name, line in functions[:6]:
        is_dead = name in dead_fns
        layers = ["attack"]
        if is_dead:
            layers.append("dead")
        nodes.append(
            Node(
                id=f"fn-{name}",
                name=f"{name}()",
                kind="function" if not is_dead else "dead",
                risk="dead" if is_dead else "safe",
                line=line,
                layers=layers,
                detail=(
                    "Dead function — defined but never called in this snippet. "
                    "Ghost nodes like these are how breaches hide."
                )
                if is_dead
                else f"User-defined function at line {line}",
                data_sensitivity=_classify_sensitivity(name),
            )
        )
        # Draw an edge from each input node to the first function
        if functions and name == functions[0][0]:
            for src in [n for n in nodes if n.kind == "input" and n.id != "entry"]:
                edges.append(
                    Edge(id=f"e-{src.id}-fn-{name}", source=src.id, target=f"fn-{name}", tainted=True)
                )

    # 4. Sink detection — one node per sink line
    sink_count = 0
    for i, ln in enumerate(code.splitlines(), 1):
        m = _SINK_PATTERNS.search(ln)
        if m:
            sink_count += 1
            sid = f"sink-{i}"
            # risk bump if any rule matches this line
            line_findings = [f for f in risk.findings if f.line == i]
            risk_level = (
                _severity_to_risk(line_findings[0].severity) if line_findings else "medium"
            )
            sensitivity = list({s for f in line_findings for s in _classify_sensitivity(f.evidence)})
            sensitivity += _classify_sensitivity(ln)
            data_sensitivity.extend(sensitivity)
            nodes.append(
                Node(
                    id=sid,
                    name=f"{m.group(0).rstrip('(')} · line {i}",
                    kind="sink",
                    risk=risk_level,
                    line=i,
                    layers=["attack", "data"],
                    detail=ln.strip()[:160],
                    data_sensitivity=sorted(set(sensitivity)),
                )
            )
            # link from last function or entry
            prev = next(
                (n.id for n in reversed(nodes) if n.kind == "function"), "entry"
            )
            edges.append(Edge(id=f"e-{prev}-{sid}", source=prev, target=sid, tainted=True))
            if sink_count >= 4:
                break

    # 5. Dependency chain — render as pill nodes on the graph
    for cve in dep_cves:
        did = f"dep-{cve['package']}"
        nodes.append(
            Node(
                id=did,
                name=f"{cve['package']} {cve['version']}",
                kind="dependency",
                risk=cve["severity"],
                layers=["dependency"],
                detail=f"{cve['cve']} · chain: {' → '.join(cve['chain'])}",
            )
        )
        edges.append(
            Edge(id=f"e-entry-{did}", source="entry", target=did, tainted=True, layer="dependency")
        )

    # 6. Dead functions that weren't already emitted (e.g. multiple)
    # already handled above.

    # 7. Privilege layer — add a guest→admin node pair
    if privilege_gaps:
        nodes.append(
            Node(
                id="priv-guest",
                name="Guest role",
                kind="function",
                risk="low",
                layers=["privilege"],
                detail="Unauthenticated user entering the API.",
            )
        )
        nodes.append(
            Node(
                id="priv-admin",
                name="Admin utilities",
                kind="sink",
                risk="high",
                layers=["privilege"],
                detail=privilege_gaps[0],
            )
        )
        edges.append(
            Edge(
                id="e-priv-guest-priv-admin",
                source="priv-guest",
                target="priv-admin",
                tainted=True,
                label="no re-check",
                layer="privilege",
            )
        )

    # 8. Data sensitivity fall-back — always emit something for Layer 5
    if not data_sensitivity:
        # infer from whole code
        data_sensitivity = _classify_sensitivity(code) or ["Operational"]

    # Stable-ish positions: grid layout (frontend also runs a layout pass)
    col_of_kind = {"input": 0, "function": 1, "dependency": 1, "sink": 2}
    row_counter: dict[int, int] = {}
    for n in nodes:
        col = col_of_kind.get(n.kind, 1)
        row = row_counter.get(col, 0)
        row_counter[col] = row + 1

    explanation = _build_explanation(risk, taint_sources, dep_cves, privilege_gaps, data_sensitivity)

    return {
        "nodes": [n.__dict__ for n in nodes],
        "edges": [e.__dict__ for e in edges],
        "taint_sources": taint_sources,
        "dead_functions": dead_fns,
        "dependency_cves": dep_cves,
        "privilege_gaps": privilege_gaps,
        "data_sensitivity": sorted(set(data_sensitivity)),
        "explanation": explanation,
    }


def _build_explanation(
    risk: RiskResult,
    taint: list[str],
    cves: list[dict],
    privilege: list[str],
    sensitivity: list[str],
) -> str:
    parts: list[str] = []
    if risk.exposed_secrets:
        parts.append("secrets are exposed — every downstream service is at risk")
    if taint:
        parts.append(f"{len(taint)} untrusted input(s) reach sensitive operations")
    if cves:
        names = ", ".join(c["package"] for c in cves)
        parts.append(f"dependency chain vulnerability in {names}")
    if privilege:
        parts.append("a role-check gap lets low-privilege callers reach admin utilities")
    if sensitivity:
        parts.append(f"data at risk: {', '.join(sensitivity)}")
    if not parts:
        return "No risky flow detected — this push is clean."
    return "This push matters because " + "; ".join(parts) + "."
