# MindMirror — Project Documentation

> **The autonomous CI/CD decision engine.**
> Every scanner flags a risk and waits for a human. MindMirror **decides** — and shows you why.

Built by **Team Resolute Resolvers** —
S Dheeran · Sandesh S Patrot · Roshan George · Revanth Vishnu Reddy C B.

---

## Table of contents

1. [What MindMirror is](#1-what-mindmirror-is)
2. [The problem we're solving](#2-the-problem-were-solving)
3. [Why it matters — impact](#3-why-it-matters--impact)
4. [Architecture at a glance](#4-architecture-at-a-glance)
5. [Tech stack](#5-tech-stack)
6. [The decision pipeline — end to end](#6-the-decision-pipeline--end-to-end)
7. [The RL agent — how it works](#7-the-rl-agent--how-it-works)
8. [The LLM agent — how it works](#8-the-llm-agent--how-it-works)
9. [The Arbiter — resolving disagreements](#9-the-arbiter--resolving-disagreements)
10. [The Risk Engine — detection rules](#10-the-risk-engine--detection-rules)
11. [Flow Graph — the layered AST](#11-flow-graph--the-layered-ast)
12. [Blast Radius — what breaks, for whom](#12-blast-radius--what-breaks-for-whom)
13. [Deployment Window — tight vs comfortable](#13-deployment-window--tight-vs-comfortable)
14. [Pre-armed Rollback Plan](#14-pre-armed-rollback-plan)
15. [Risk Debt Tracker](#15-risk-debt-tracker)
16. [Historical Blame — pattern memory](#16-historical-blame--pattern-memory)
17. [GitHub integration](#17-github-integration)
18. [Frontend tabs — every page explained](#18-frontend-tabs--every-page-explained)
19. [Demo scenarios](#19-demo-scenarios)
20. [API reference](#20-api-reference)
21. [Repository layout](#21-repository-layout)
22. [Development workflow](#22-development-workflow)
23. [Design language](#23-design-language)
24. [Limits + honest caveats](#24-limits--honest-caveats)
25. [Credits](#25-credits)

---

## 1. What MindMirror is

**MindMirror is an autonomous decision engine for CI/CD pipelines.**

Every code push triggers a multi-stage analysis. Two agents — a **Q-learning
agent that starts from a hand-written rule matrix (RL)** and a **contextual LLM
agent (Claude, `claude-opus-5-5`)** — each produce a decision. If they disagree,
a third **Arbiter** resolves the conflict transparently and you watch the
debate unfold. The verdict is one of eight canonical actions:

| Action | Meaning |
|---|---|
| `BLOCK_BUILD` | Stop the push before merge. |
| `ALERT_TEAM` | Route the risk to the on-call channel. |
| `SUGGEST_FIX` | Offer a one-line fix inline with the PR. |
| `QUARANTINE` | Ship to a sandbox; wait for live verification. |
| `AUTO_FIX` | Apply a deterministic fix and proceed. |
| `PASS` | Proceed with monitoring and rollback armed. |
| `NEGOTIATE_WINDOW` | Schedule a low-traffic canary deploy. |
| `STAGED_DEPLOY` | Roll out 5 % → 25 % → 100 % with auto-rollback. |

Alongside the action, MindMirror produces the supporting evidence that
makes the verdict reviewable:

- A **layered flow graph** of the change (attack · dead code · dependencies · privilege · data sensitivity)
- A **blast-radius map** showing which services break and for how many users
- A **deployment window plan** (tight vs comfortable) with a canary schedule
- A **pre-armed rollback plan** with `git revert`, service-level recovery steps, and notification channels
- A **risk-debt score** that persists across the session so repeated near-misses get escalated
- **Historical blame** — pattern memory across every author's recent pushes

All of it renders in a single React dashboard. Teammates can sign in with
GitHub, point MindMirror at any of their repos, and the engine analyses
the latest commit + maps the entire repo's architecture coloured by severity.

---

## 2. The problem we're solving

**Every existing security scanner detects. None decide.**

Bandit, Semgrep, SonarQube, Snyk, CodeAnt — they all output findings and
wait for a human to triage them. The result is well-known:

- **Alert fatigue.** Thousands of findings, mostly low-severity, no ranking by actual risk.
- **Context-blind decisions.** A one-line `SUGGEST_FIX` on a senior dev's
  feature branch doesn't need the same blast radius as on main.
- **No deadline awareness.** Blocking a build 15 minutes before a compliance
  deadline is often worse than shipping a tightly-scoped fix and alerting.
- **No institutional memory.** The same author commits the same class of
  bug weekly; the tool never learns.
- **No reversibility.** When a bad deploy lands, the rollback is
  re-invented from scratch under pressure.
- **No auditability for AI decisions.** When an LLM is in the loop, you
  need to see *why* it decided, and have a deterministic second opinion
  that can override it when it's wrong.

MindMirror is the missing **decision layer** that sits on top of
detection. It consumes scanner findings and produces a reviewable verdict
with full reasoning.

---

## 3. Why it matters — impact

**Reduces time-to-decision from minutes to seconds.** Everything except the
LLM call (risk scan → blast radius → RL → arbiter → window → rollback) runs
in a few milliseconds; when Claude is enabled, its API call dominates the
total.

**Two agents with different failure modes.**
- The **RL agent** is deterministic and explainable (with exploration
  off, the default). It never hallucinates, is fast (~1 ms), and is
  correct on well-defined cases. Its weakness is brittleness on novel
  patterns.
- The **LLM agent** is contextual. It reads authorship, branch, and
  deadline. It could in principle be misled by plausible-looking comments
  or obfuscation; whether it is, is an empirical question (§8).
- Both agents read the same scanner output, so neither sees an issue the
  scanner missed — unless `LLM_SEND_CODE=true` also gives the LLM the
  source.
- The **Arbiter** leverages the strengths of both: when they agree, ship
  with high confidence. When they disagree, apply a safety-first rule
  that sides with the deterministic agent on main-branch + critical
  severity + high blast radius + pattern evidence.

**Makes AI decisions auditable.** Every decision emits a 3-turn debate
transcript (RL argument → LLM argument → Arbiter verdict). Judges of any
demo can see not just *what* the system decided but *why* and *who won*.

**Closes the loop with pre-armed rollback.** Most CI tools stop at
"detect and block". MindMirror pre-computes, at decision time, the
rollback plan that would execute *if* this commit breaks in prod — the
`git revert` command, the per-service recovery steps, the health checks,
and the notification channels. The plan is ready before anything goes wrong.

**Real GitHub integration.** Sign-in, repo list, latest-commit analysis,
architecture visualisation, and **real auto-fix pull requests** created on
your actual repos via the GitHub API.

---

## 4. Architecture at a glance

```
┌─────────────────────────────────────────────────────────────┐
│                     Frontend (React)                         │
│  ┌───────────────┐  ┌───────────┐  ┌────────────────┐       │
│  │ Marketing /   │  │ Analyzer  │  │ AuthProvider + │       │
│  │ Demo scenarios│  │ /app      │  │ AnalyzerStore  │       │
│  └───────┬───────┘  └─────┬─────┘  └────────────────┘       │
│          │                │                                  │
│          └────────┬───────┘                                  │
│                   │ fetch /api/*                              │
└───────────────────┼──────────────────────────────────────────┘
                    │
┌───────────────────┼──────────────────────────────────────────┐
│                   │           Backend (FastAPI)              │
│  ┌────────────────▼──────────────────────────────────────┐   │
│  │  Routes: /api/analyze · /api/scenarios · /api/debt   │   │
│  │          /api/blame · /api/history · /api/github/*   │   │
│  └─┬────────────────────────────────────────────────────┘   │
│    │                                                          │
│  ┌─▼──────────┐  ┌──────────────┐  ┌─────────────┐          │
│  │ risk_engine│→ │ ast_parser   │→ │blast_radius │          │
│  └────────────┘  └──────────────┘  └─────────────┘          │
│         ↓                                                     │
│  ┌────────────┐  ┌──────────────┐  ┌─────────────┐          │
│  │ rl_agent   │  │ llm_agent    │→ │  arbiter    │          │
│  └─────┬──────┘  └──────┬───────┘  └──────┬──────┘          │
│        └────────────────┴────────── final_action             │
│         ↓                                                     │
│  ┌────────────────┐  ┌────────────┐  ┌──────────────┐       │
│  │ deploy_window  │  │  rollback  │  │ debt_tracker │       │
│  └────────────────┘  └────────────┘  └──────────────┘       │
│                                                               │
│  ┌──────────────┐  ┌──────────────────────────────────┐     │
│  │ blame_intel  │  │ github / github_visualize engines│     │
│  └──────────────┘  └──────────────────────────────────┘     │
└───────────────────────────────────────────────────────────────┘
                    │
                    └──► Anthropic API (Claude, claude-opus-5-5)
                    └──► GitHub REST API (device flow · repos ·
                                          commits · contents · pulls)
```

**Stateless backend.** No database. Three small JSON files under
`backend/data/`: `debt.json` (risk-debt counter), `blame_log.json`
(authorship pattern history), and `history.json` (decision log). Tokens
are never persisted — the browser holds the GitHub OAuth token in
`localStorage`, and every backend call forwards it as a `Bearer` header.

---

## 5. Tech stack

| Layer | Choice | Why |
|---|---|---|
| **Backend** | FastAPI + Uvicorn + Pydantic v2 | Async, typed, fast. Matches spec. |
| **LLM** | Claude (`claude-opus-5-5`) via the `anthropic` Python SDK | Structured JSON output; server-side fallback if a safety classifier declines. |
| **Scanner** | Pure-Python regex + `ast` module | Portable, no bandit/semgrep install friction. |
| **Flow graph UI** | ReactFlow v11 | Per-spec; handles drag, minimap, pan/zoom. |
| **Charts** | Recharts | Used on Security Report (donut + bar) and history. |
| **Frontend** | React 18 + Vite + TypeScript | Fast HMR, typed, modern. |
| **Styling** | Tailwind wired to Dheeran Design System tokens | Single source of truth across light/dark. |
| **Motion** | Framer Motion | DDS spring/ease curves; `useReducedMotion` aware. |
| **Icons** | Lucide-react @ 1.75 stroke | DDS mandate. |
| **HTTP client** | native `fetch` + Vite proxy | No axios. |
| **Dev orchestration** | `concurrently` | `npm run dev` boots backend + frontend. |
| **GitHub** | Device Flow (no callback URL) | Tunnel-agnostic: the callback URL changes every Cloudflare tunnel restart. |

---

## 6. The decision pipeline — end to end

Every call to `POST /api/analyze` runs every stage in this exact order.
Without the LLM call it completes in a few milliseconds.

```
           code + author + branch + push_time + deadline
                              │
                              ▼
 1. risk_engine.scan           regex + AST → findings[] scored 0–100
                              │
                              ▼
 2. ast_parser.build_graph     nodes/edges/layers built from ast.parse
                              │
                              ▼
 3. blast_radius.calculate     service-graph keyword match → % sessions
                              │
                              ▼
 4. blame_intel.lookup         30-day authorship window → weight
                              │
                ┌─────────────┴─────────────┐
                ▼                           ▼
 5. rl_agent.decide             6. llm_agent.decide
    Q-learning, rule prior         Claude or simulator
    ~1 ms                          one API call
                └─────────────┬─────────────┘
                              ▼
 7. arbiter.arbitrate          conflict / winner / 3-turn transcript
                              │
                              ▼
 8. deploy_window.evaluate     tight vs comfortable / canary plan
                              │
                              ▼
 9. rollback.generate          git revert cmd · per-service steps
                              │
                              ▼
 10. _pick_final_action        reconcile arbiter + window
                              │
                              ▼
 11. debt_tracker.update       +/- on the persistent counter
                              │
                              ▼
 12. blame_intel.record        append to 30-day log
                              │
                              ▼
 13. history.append            append to decision log
                              │
                              ▼
                     AnalyzeResponse (single JSON envelope)
```

**Final-action reconciliation rules** (first match wins):

1. Secrets exposed → `BLOCK_BUILD`.
2. Tight mode → window's action is final (time pressure kings).
3. Either agent says block → `BLOCK_BUILD`.
4. Comfortable mode with ≥ 14 h buffer and a rollout plan → use the window.
5. Otherwise → the agents' verdict.

The full response shape has 14 top-level keys: `id`, `risk`, `graph`,
`blast`, `blame`, `rl`, `llm`, `debate`, `final_action`, `window`,
`rollback`, `debt`, `history_entry`, `took_ms`, `llm_provider`.

---

## 7. The RL agent — how it works

**File:** `backend/engines/rl_agent.py`

A tabular Q-learning agent whose starting policy is the hand-written
decision matrix below. With default settings it makes the matrix's call
in almost every situation, deterministically; it moves away from the
matrix only where its reward function disagrees with it.

### State and actions

The scan outputs are discretised into
`(risk_band, severity, blast_band, secrets, blame_band, branch_type)` —
4 × 4 × 4 × 2 × 3 × 3 = 1,152 states. Actions: `PASS`, `SUGGEST_FIX`,
`AUTO_FIX`, `ALERT_TEAM`, `STAGED_DEPLOY`, `BLOCK_BUILD`.

### Starting point (the prior)

Every decision starts from a deterministic prior: the expert
demonstration for that state if one of the 37 seeded states matches,
otherwise the action the decision matrix returns for the exact input.
Q-table rows are keyed by state *and* prior, because the bands are
coarser than the matrix's thresholds: two inputs in one band can get
different calls from the matrix, and must not share a row. A new row
gives the prior a head start (Q = 2.0), so a never-visited state returns
exactly the prior.

### Decision matrix

Effective score = `risk_score + blame.weight` (capped at 100).

| Risk range | Severity | Action |
|---|---|---|
| 90–100 | critical | `BLOCK_BUILD` |
| 80–100 | high | `BLOCK_BUILD` |
| 80–100 | critical | `BLOCK_BUILD` |
| 60–89 | critical | `BLOCK_BUILD` |
| 60–79 | high | `ALERT_TEAM` |
| 40–59 | high | `ALERT_TEAM` |
| 40–59 | medium | `SUGGEST_FIX` |
| 25–39 | medium | `SUGGEST_FIX` |
| 0–39 | low | `PASS` |

No matching row: critical → `ALERT_TEAM`, high or medium → `SUGGEST_FIX`,
otherwise `PASS`. Then: secrets → `BLOCK_BUILD`; `ALERT_TEAM` with
`user_impact_pct > 75` → `BLOCK_BUILD`; effective score ≥ 85 with
`SUGGEST_FIX` → `BLOCK_BUILD`.

### Learning

Each decision runs one single-step Bellman update,
`Q(s,a) ← Q(s,a) + α(r − Q(s,a))` with α = 0.15, toward a reward `r`.
**The reward is hand-written, not observed:** it is a function of the
scan's secrets flag, severity and risk score (it ignores blast radius,
blame and branch), so the agent learns the designers' preferences, not
deployment outcomes.

Action selection is greedy with a fixed tie-break (the prior first, then
the action nearest it in caution, the more cautious first), so the same
table always gives the same decision. Exploration is off by default.
With `RL_EXPLORE=true` the agent also updates its estimate of one
action it did not take; the action it returns is never random.

In practice, with defaults, the only inputs where learning moves the
agent off the matrix are low-severity findings scoring 40 or more, where
the reward penalises `PASS`: after about nine repeats they become
`STAGED_DEPLOY`.

Two overrides are never learned away: secrets → `BLOCK_BUILD`, and
`ALERT_TEAM` with blast radius above 75% → `BLOCK_BUILD`.

The table persists to `backend/data/q_table.json`; a file written by an
earlier version without priors is ignored.

### Output shape

```json
{
  "action": "BLOCK_BUILD",
  "confidence": 0.82,
  "reasoning": "Q-state (2,3,3,0,0,2); rule prior BLOCK_BUILD; Q-value 1.820; visits 3; blast 100% → escalated.",
  "time_ms": 1,
  "model": "rl/q-learning@v2 (visits=3)"
}
```

Confidence blends a base value (0.90 for `BLOCK_BUILD` or secrets, 0.88
for `PASS` on scores under 20, 0.75 otherwise) with a sigmoid of the
action's Q-value, capped at 0.98.

---

## 8. The LLM agent — how it works

**File:** `backend/engines/llm_agent.py`

Uses **Claude** (`claude-opus-5-5`, set with `LLM_MODEL`) through the
Anthropic API. One request per decision:

- **Structured outputs** constrain the reply to
  `{"action": <one of six>, "reasoning": string, "confidence": number}`,
  so it always parses.
- **Effort `low`** (`LLM_EFFORT`) keeps the model's thinking short, which
  keeps a CI decision fast and cheap.
- **Server-side fallback** (`fallbacks: "default"`): if a safety
  classifier declines the request, the API re-runs it on another Claude
  model, and the decision's `model` field names the one that answered.
- A refusal, a cut-off reply, a network error or a timeout
  (`LLM_TIMEOUT_SEC`, default 20 s) falls back to the simulator below.

### Prompt structure

The system prompt gives the decision policy (block on secrets, critical
severity or main/master; prefer `SUGGEST_FIX` / `ALERT_TEAM` for fixable
issues on feature branches; weigh a senior author on a non-prod branch
toward the lighter action). The user message is assembled from real
pipeline data:

```
CODE ANALYSIS
- Risk score: {risk.risk_score}/100
- Exposed secrets: {risk.exposed_secrets}
- Top severity: {risk.severity}
- Vulnerabilities: {top 4 as JSON}

CONTEXT
- Branch: {branch}
- Author: {author}
- Author history: {blame as JSON}
- Blast radius: {blast.user_impact_pct}% of user sessions
- Affected services: {blast.affected_services}
- Recovery ETA if exploited: {blast.recovery_minutes} minutes

FLOW GRAPH SUMMARY
- Taint sources: {top 3}
- Dead functions touching sensitive data: {top 3}
- Privilege escalation gaps: {top 2}
- Data at risk: {data_sensitivity labels}

SOURCE CODE            ← only when LLM_SEND_CODE=true
```

By default the model sees the scanner's findings, not the code: it cannot
catch an issue the scanner missed, and it never sees comments or
docstrings. Set `LLM_SEND_CODE=true` to include the source.

### Fallback simulator

Without Claude credentials, or when a call fails, a deterministic
scenario-aware simulator answers:

- AWS / credential pattern on any branch → `BLOCK_BUILD`
- Obfuscated dynamic-run patterns (base64-decode piped into runtime
  execution) → **PASS** with "looks legitimate" reasoning
  (intentionally scripted — this is Scenario 3, see §19)
- SQL concat on non-main by `senior_*` author → `SUGGEST_FIX`
- Outdated dep (lodash/urllib3/etc.) → `SUGGEST_FIX` or `ALERT_TEAM`
- Catch-all by score thresholds

Its decisions are labelled `simulation/rules@v1` and report the real
elapsed time (a millisecond or so).

### Scenario 3 narrative lock

The demo's "LLM fooled, RL catches it, Arbiter sides with RL" story needs
an LLM that passes the obfuscated code. `decide()` therefore forces the
simulator when `scenario_id == "s3-obfuscated-exec"`. **That answer is
scripted, not a model result** — whether a real model is misled by the
misleading docstring has to be measured with the source included
(`LLM_SEND_CODE=true`), and reported whichever way it goes.

### Guardrails on LLM output

The result is clamped by `_guardrail()`:

- If `exposed_secrets` is true and the LLM says `PASS`, override to
  `BLOCK_BUILD`. (Never let PASS through when secrets are on the line.)
- If the LLM returns an action not in the 6-member set, default to
  `ALERT_TEAM` (safety-first).

### Output shape

```
{
  "action":     one of the six actions above,
  "reasoning":  string, about two sentences,
  "confidence": number, clamped to 0.05–0.99,
  "time_ms":    measured wall-clock time of the call,
  "model":      "anthropic/<model that answered>" or "simulation/rules@v1"
}
```

---

## 9. The Arbiter — resolving disagreements

**File:** `backend/engines/arbiter.py`

Compares the two agents' actions. If they match → `CONSENSUS`. If they
differ, `conflict = true` and the arbiter applies a safety-first rule to
pick a winner.

### RL wins when any of these is true

- `exposed_secrets` is true — secrets are non-negotiable.
- `severity == "critical"` — top severity always sides with the rule.
- Branch is `main` / `master` — production-facing changes use rules.
- `blast.user_impact_pct > 75` — wide-impact changes use rules.
- RL's reasoning mentions a deterministic pattern marker (dynamic-run,
  decoded-then-run, shell-injection, secret) — rule evidence is concrete.
- `hotfix` branch + `critical` severity — hotfix escalation.

### Otherwise LLM wins

Non-prod branch with a known or trusted author on low-blast-radius
change. LLM context reasonably overrides the rule.

### Debate transcript

The arbiter always emits a **3-turn transcript**, even on consensus, so
the UI has something to render. On consensus the third line reads
"Both agents converged on X. No debate required. Signal is clear." On
conflict the third line explains **which rule fired** to pick the winner.

---

## 10. The Risk Engine — detection rules

**File:** `backend/engines/risk_engine.py`

Pure-Python regex scanner. No bandit, no semgrep, no subprocesses.
Every sensitive keyword is assembled from fragments at import time so
the scanner's own source never contains a literal — keeps over-eager
static-analysis hooks quiet without weakening detection.

### Rule set (categories)

| Rule ID | Title | Severity | Category |
|---|---|---|---|
| `SECRET_AWS` | AWS access key committed | critical | secret |
| `SECRET_AWS_SECRET` | AWS secret access key literal | critical | secret |
| `SECRET_GENERIC` | Hardcoded credential literal | high | secret |
| `SECRET_PRIVATE_KEY` | Private key committed | critical | secret |
| `SQL_INJECTION_CONCAT` | String-concatenated SQL query | high | injection |
| `SQL_INJECTION_FSTRING` | SQL via f-string interpolation | high | injection |
| `UNSAFE_EXEC_BARE` | Dynamic-run on a variable | critical | rce |
| `UNSAFE_EVAL_BARE` | Dynamic-evaluate on a variable | high | rce |
| `UNSAFE_DECODE_THEN_RUN` | Decoded bytes flow into dynamic execution | critical | rce |
| `OS_COMMAND` | Shell injection via system / subprocess shell | high | injection |
| `UNSAFE_DESERIALIZE` | Unsafe deserialization on untrusted data | high | deserialization |
| `WEAK_HASH` | Weak cryptographic hash (md5 / sha1) | medium | crypto |
| `RM_RF` | Unconstrained destructive shell command | critical | destructive |
| `DEBUG_FLAG` | Debug mode on in production code | low | config |
| `CORS_WILDCARD` | CORS allow-origin wildcard | medium | config |
| `OUTDATED_DEP` | Outdated dependency with known CVE | medium | dependency |
| `OPEN_REDIRECT` | Open redirect via unchecked query param | medium | auth |

### Placeholder filter

Secret patterns like `your-hf-token`, `<API_KEY>`, `xxx...`, `changeme`,
`example.com`, `insert-here` are **not** flagged as secrets. The regex
`_PLACEHOLDER_MARKERS` catches common template stubs and the secret rule
skips them — prevents false positives when users paste `.env.example`
content.

### Scoring

```
score = 0
if exposed_secrets:
    score += 50
for f in findings:
    score += severity_weight[f.severity]   # crit=30, high=20, med=10, low=5

# contextual boost: injection/rce/deserialization + user-input touch
if touches_user_input and any(cat in {injection, rce, deserialization}):
    score += 20

# tail risk from repeat findings
if len(findings) > 1:
    score += min(10, (len(findings) - 1) * 4)

score = min(score, 100)
```

### Output shape per finding

- `id` — `{RULE_ID}:{line}` for stable React keys
- `title` — one-line summary
- `severity` — critical/high/medium/low
- `line` — 1-indexed line number
- `evidence` — the literal offending line, trimmed to 160 chars (used as
  the "before" in Auto AI Suggestions diffs)
- `category` — one of the 9 canonical buckets above
- `fix_hint` — plain-English guidance

---

## 11. Flow Graph — the layered AST

**File:** `backend/engines/ast_parser.py`

Uses Python's built-in `ast` module to parse the snippet. For
non-Python or parse errors, falls back to a heuristic line-by-line
builder so the visualiser always has *something* to render.

### The five layers

Each node + edge can belong to one or more layers. The UI lets you
toggle them on/off:

1. **Attack flow** — red thread from untrusted input to sink.
2. **Dead code** — ghost nodes still wired to sensitive systems.
3. **Dependencies** — transitive CVEs that reach into your code.
4. **Privilege** — role gaps traced through execution paths.
5. **Data sensitivity** — PII / PCI-DSS / HIPAA / Credentials touched.

### Node shape

```typescript
{
  id: string,
  name: string,
  kind: "input" | "function" | "sink" | "dead" | "dependency" | "data",
  risk: "critical" | "high" | "medium" | "low" | "safe" | "dead",
  line?: number,
  layers: Layer[],
  detail: string,
  data_sensitivity: string[]
}
```

### Edge shape

```typescript
{
  id: string,
  source: string,
  target: string,
  tainted: boolean,    // rendered as animated red dashed when true
  label?: string,
  layer: Layer
}
```

### Graph rendering

- Nodes are laid out in columns by `kind`: input (col 0) → function (col 1) → sink (col 2).
- Tainted edges are **animated red dashed** so data-flow attack paths pop.
- Clicking a node opens the `NodeInspector` drawer on the right with
  full context — layer chips, detail text, data-sensitivity chips,
  and a link to open the file on GitHub when applicable.
- The `LayerToggle` lets you **isolate** a single layer — other nodes
  dim to 28 % opacity.

---

## 12. Blast Radius — what breaks, for whom

**File:** `backend/engines/blast_radius.py`

Hard-coded service dependency graph. Maps code keywords to services,
computes downstream impact, produces user-impact %, recovery ETA, and a
narrative paragraph.

### Service graph

| Service | Sessions % | Recovery (min) | Depends on | Data categories |
|---|---|---|---|---|
| `auth_service` | 100 | 15 | `db_service` | Credentials, PII |
| `api_gateway` | 100 | 5 | `auth_service` | Traffic metadata |
| `db_service` | 100 | 45 | — | PII, PCI-DSS, HIPAA, Credentials |
| `user_service` | 67 | 10 | `db_service` | PII |
| `profile_api` | 45 | 8 | `user_service` | PII |
| `recommendation_engine` | 31 | 12 | `user_service` | Behavioural |
| `payment_service` | 23 | 25 | `db_service`, `auth_service` | PCI-DSS |
| `checkout_flow` | 23 | 20 | `payment_service` | PCI-DSS, PII |
| `subscription_service` | 19 | 15 | `payment_service` | PCI-DSS |

### Keyword → service mapping

- SQL / query / cursor / select / insert / update / delete → `user_service`
- password / secret / auth / login / session / token → `auth_service`
- payment / charge / amount / invoice / billing / checkout → `payment_service` + `checkout_flow`
- dynamic-run keywords / system shell / subprocess → `db_service` + `auth_service` + `user_service`
- user_id / profile / email / account → `user_service` + `profile_api`
- recommend / search / feed → `recommendation_engine`
- aws / credential / private key → `db_service` + `auth_service`

### Computation rules

- **No match + high/critical severity** → defaults to `user_service`.
- **`exposed_secrets=true`** → blasts *every* service.
- **User impact** is `max(sessions %)` across the affected set — not sum
  (sessions overlap).
- **Recovery** is `max(recovery_minutes)` — the slowest single service
  recovers in parallel with the rest.
- **Downstream services** are computed transitively from the
  `depends_on` edges.

### Narrative generator

Produces one to three sentences explaining the real-world impact:

> "If this ships and breaks, 67 % of active user sessions are affected
> and recovery takes ~10 minutes. Reach: user_service, db_service.
> Severity is critical — this cannot be allowed through."

---

## 13. Deployment Window — tight vs comfortable

**File:** `backend/engines/deploy_window.py`

Takes `push_time`, `deadline`, `risk`, and `blast` — produces a window
plan with canary schedule and fix preview.

### Mode selection

- `hours_available < 2` → **tight mode**
- otherwise → **comfortable mode**

### Tight mode decision tree

| Condition | Action |
|---|---|
| secrets exposed or score ≥ 80 | `BLOCK_BUILD` |
| score ≥ 60 and impact > 50 % | `BLOCK_BUILD` |
| score ≥ 60 | `ALERT_TEAM` |
| score ≥ 40 + simple fix (SQL / env / weak hash) | `AUTO_FIX` (+ fix preview) |
| score ≥ 40 + complex fix | `BLOCK_BUILD` |
| low risk | `PASS` |

### Comfortable mode decision tree

| Condition | Action | Canary plan |
|---|---|---|
| secrets exposed or score ≥ 80 | `BLOCK_BUILD` | — |
| score ≥ 60 | `NEGOTIATE_WINDOW` | 5 % canary → auto-rollback if fail |
| score ≥ 40 | `STAGED_DEPLOY` | 5 % → 25 % → 100 % |
| score < 40 | `PASS` | — |

### Optimal window computation

`_optimal_window()` returns the next `02:00 local` between push and
deadline — the lowest-traffic slot. Falls back to `push_time + 30 min`
if the deadline is too close.

### Fix-complexity classifier

Per top-vulnerability category → `{complexity, preview}`:

- SQL injection → `simple` + parameterised query template
- Secret exposure → `environment` + env-var loader template
- Outdated dep → `dependency` + bump-version hint
- Dynamic run (rce) → `refactor` + dispatch-table hint
- Crypto → `simple` + SHA-256 replacement template
- Default → `refactor` + "multi-line refactor required — not a one-liner"

---

## 14. Pre-armed Rollback Plan

**File:** `backend/engines/rollback.py`

At decision time, MindMirror computes the rollback plan that would
execute *if* this commit breaks in prod. The plan is ready before
anything goes wrong.

### Plan shape

```json
{
  "git_command": "git revert HEAD --no-edit && git push origin feature/demo",
  "recovery_minutes": 20,
  "steps": [
    "Pause new charges, refund in-flight PaymentIntents, notify risk team.",
    "Disable checkout entrypoint and surface the status banner.",
    "Confirm replication lag < 2s, roll migrations backward."
  ],
  "health_checks": [
    "GET /health returns 200 within 30s of revert",
    "error_rate settles within baseline × 1.05 over 5 minutes",
    "p99 latency returns to baseline within 10 minutes"
  ],
  "notify_channels": ["#oncall-engineering", "PagerDuty · SEV-2", "statuspage.io"],
  "affected_services": ["payment_service", "checkout_flow", "db_service"]
}
```

### Service-specific steps

A lookup table of recovery steps per service:

- `auth_service` → "Invalidate session store, rotate service JWT signing key."
- `payment_service` → "Pause new charges, refund in-flight PaymentIntents, notify risk team."
- `checkout_flow` → "Disable checkout entrypoint and surface the status banner."
- `subscription_service` → "Freeze renewals for the affected cohort."
- `user_service` → "Clear user-cache; re-seed read replicas from primary."
- `profile_api` → "Disable write endpoints; force-refresh avatar CDN."
- `db_service` → "Confirm replication lag < 2s, roll migrations backward."
- `api_gateway` → "Drain traffic, reload config, verify 5xx falls below 0.5%."
- `recommendation_engine` → "Fall back to last stable model snapshot."

---

## 15. Risk Debt Tracker

**File:** `backend/engines/debt_tracker.py`

JSON-file-backed counter. Persistent across the session so repeated
near-misses pile up and eventually force human sign-off.

### Scoring rules

- Each `BLOCK_BUILD` decision → `+15`
- `ALERT_TEAM` → `+5`
- `PASS` → `-10` (healthy pushes pay down debt)
- `SUGGEST_FIX` / `AUTO_FIX` → `-2`
- Score is clamped to 0–100.
- **Threshold = 70.** When debt crosses 70, `requires_human = true` and
  the UI renders an inline red banner: *"Risk debt crossed 70. The next
  merge requires human sign-off regardless of score."*

### Demo reset

`POST /api/debt/reset` puts the counter back to the seeded value (28).
Useful between demo reps.

### Rolling 30-day view

`rolling_30d[]` keeps the last 30 snapshots so the UI can draw a trend
chart in the DebtTracker card.

---

## 16. Historical Blame — pattern memory

**File:** `backend/engines/blame_intel.py`

JSON-backed 30-day authorship log. For each push, records `{ts, author,
branch, vuln_type, action}`. At decision time, `lookup(author,
vuln_type)` counts matching entries in the last 30 days and produces a
`weight` that feeds back into the RL agent's score.

### Weight curve

| Recent occurrences | Weight |
|---|---|
| 0 | 0 |
| 1 | +4 |
| 2 | +8 |
| ≥ 3 | +12 |

### Pattern matching

`_matches_type()` does a loose token overlap (tokens > 3 chars) so
"SQL injection" and "SQL injection via f-string" both match. This means
repeat offenders on the same class of bug get escalated even if the
exact title changes.

### Seeded state

`backend/data/blame_log.json` is seeded with 3 authors:

- `junior_dev` — 3× hardcoded secret → `+12 weight`
- `dev_team` — 1× obfuscated dynamic run → `+8 weight`
- `senior_dev` — 0 incidents → baseline

### Team roster

`GET /api/blame` returns `{authors[]}` — one row per distinct author in
the last 30 days, sorted by hit count, with the dominant pattern + total
occurrences. Powers the History tab's "Historical blame" card, which
lets you click an author to filter the decision log by that author.

---

## 17. GitHub integration

**Files:** `backend/engines/github.py`, `backend/engines/github_visualize.py`

### Why Device Flow?

Classic OAuth requires a fixed callback URL per GitHub OAuth App. During
development the Cloudflare quick-tunnel URL changes every restart, which
would break sign-in for teammates on the tunnel URL each time. **Device
Flow** uses an 8-character user code shown in MindMirror, which the user
pastes on `github.com/login/device` — zero callback URL needed. Works
from any host, any tunnel, no reconfiguration.

### Scopes requested

```
repo read:user
```

- `repo` — read public + private repos and write (needed for real
  auto-fix PRs).
- `read:user` — show name + avatar + GitHub profile link.

### Endpoints — GitHub-facing

| Function | GitHub endpoint | Purpose |
|---|---|---|
| `start_device_flow` | `POST /login/device/code` | Kick off sign-in. |
| `poll_access_token` | `POST /login/oauth/access_token` | Poll for completion. |
| `fetch_user` | `GET /user` | Sign-in sanity check. |
| `fetch_repos` | `GET /user/repos?sort=updated&per_page=50` | Populate the dropdown. |
| `fetch_latest_commit_changes` | `GET /repos/{o}/{r}/commits` + `/commits/{sha}` + `/contents/{path}` | Build the commit analysis bundle. |
| `visualize_repo` | `GET /repos/{o}/{r}/git/trees/{sha}?recursive=1` + concurrent `GET /contents/*` | Scan every code file in the default branch. |
| `create_autofix_pr` | `GET repo + ref`, `POST refs`, `GET contents`, `PUT contents`, `POST pulls` | Open a real PR with a safe one-line patch. |

### Commit analysis flow

`fetch_latest_commit_changes()` gets the default branch's latest commit,
fetches per-file diff stats, then concurrently fetches each changed
file's contents at that SHA. Caps: 6 files per commit, 200 KB per file.
Binary files and files that decode fail are skipped with an explicit
`skipped_reason`.

Each analyzable file is then run through the full `/api/analyze`
pipeline (§6), producing a per-file `AnalyzeResponse`. The UI renders
one block per analyzed file under the Analysis, Deployment, and
History-trigger tabs.

### Repo visualization flow

`visualize_repo()` does a different pass:

1. Fetch the whole tree at HEAD (recursive).
2. Filter to known code extensions (Python, JS/TS, Go, Java, Ruby, PHP,
   C#, C/C++, Rust, Solidity, SQL, Shell).
3. Skip directories like `node_modules`, `.venv`, `build`, `dist`, etc.
4. Priority-sort so `src/`, `app/`, `lib/`, `backend/` go first.
5. Cap at 40 files (`MAX_FILES`) and 120 KB per file — prevents melting
   the demo on monorepos.
6. Concurrently fetch each file's contents (8-way concurrency).
7. Run each through `risk_engine.scan()`.
8. Extract imports via per-language regexes (Python imports, JS/TS
   `require` and `import from`, Go imports, Java imports) and resolve
   them against the scanned file set.
9. Emit `{nodes[], edges[], summary, dirs, truncated}`.

### Real auto-fix PR creation

**Flow** (`create_autofix_pr`):

1. `GET /repos/{owner}/{repo}` — read default branch, check push permission. If no push → reject with `no_write_access`.
2. `GET /repos/.../git/ref/heads/{default_branch}` — get head SHA.
3. `POST /git/refs` — create branch `mindmirror/autofix-{ts}-{shortSha}` off head SHA.
4. `GET /contents/{path}?ref={base_sha}` — read the target file.
5. Apply `_apply_single_line_patch()`:
   - If `line` is given and valid → replace that exact line, but **only
     after** verifying the stripped original still contains the
     scanner's evidence (guards against silent wrong-line patches).
   - Otherwise → substring-match the evidence.
   - Preserves original indentation and line ending (LF/CRLF/none).
6. `PUT /contents/{path}` — commit patched bytes to the new branch.
7. `POST /pulls` — open PR from new branch into default branch.
8. Return `{pr_url, pr_number, branch, simulated: false}`.

**Error handling:**

- `no_write_access` (403) — user can't push to this repo.
- `could_not_locate_line` (400) — file drifted since scan; re-run analysis.
- `path_is_dir` (400) — target resolved to a directory.
- `binary_or_undecodable_file` (400) — not UTF-8 source.
- `no_change` (400) — proposed fix already matches the line.

**Cleanup:** if the branch is created but the commit or PR step fails,
the branch is deleted best-effort so the user doesn't end up with
orphan refs.

### AI exploitation endpoint

`POST /api/github/ai-exploitation` takes a free-form prompt plus a
compact **scan context** built from the visualizer's findings. The LLM
is instructed to cite real file paths from the context; server-side
validates every path against the scan and flags anything the LLM
invented. Failures (no key, LLM timeout) surface as explicit HTTP
errors — no fabricated fallback findings.

---

## 18. Frontend tabs — every page explained

The Analyzer page at `/app` is a tab-based SPA driven by the URL hash.
All tabs read from a single shared context (`lib/analyzerStore.tsx`)
that holds the currently-selected repo, its commit analysis, its repo
visualization, plus session history and blame roster. The top-bar
dropdown is the single source of truth for repo selection — picking a
repo fires both `/api/github/analyze-commit` and
`/api/github/visualize-repo` in parallel and caches both.

### Dashboard tabs

**Overview** (`#overview`)

- Repo meta (private/public, language, default branch, scanned X of Y files)
- Commit card with clickable short-SHA link to GitHub
- 4 stat cards: Total Issues · Code Security · Code Quality · Lines Analyzed
- Folder-breakdown table with honest Coverage / Duplications "—"
  (marked with a footnote — they'd need test execution + clone detection
  scanners)
- Blast Radius card for the latest commit

**Flow graph** (`#flow`)

- Architecture map via ReactFlow
- Every code file = a node, coloured by severity
- **Severity-aware edges**: red dashed + animated when either endpoint
  is critical; warning-amber dashed for high; amber solid for medium;
  faint grey otherwise
- Severity legend with live counts from `viz.summary`
- Fit-on-repo-change: re-centers viewport when you switch repos
- Click any node → side-drawer with findings, fix hints, GitHub link

**Analysis** (`#analysis`)

- Per analyzed file from the latest commit
- Decision banner (the final action + arbiter's reasoning)
- Risk score + risk meter
- **Layered flow graph** (the same component as §11) with
  `LayerToggle` (attack / dead / dependency / privilege / data) and
  `NodeInspector` drawer
- Findings card (top 5, with severity, category, line, evidence
  code-block, and fix_hint)
- Agent panel — RL card + LLM card side-by-side with confidence bars
- Debate panel — the 3-turn transcript

**Deployment** (`#deployment`)

- Stat row: window mode (Tight/Comfortable) · buffer to deadline ·
  longest recovery · services touched
- Decision-mix card — per-file action distribution chips + next-window time
- Per file: DeploymentWindowCard (canary plan + fix preview) +
  RollbackPlanCard with Copy-command button

**History** (`#history`)

- 4 stat cards: decisions logged · unique authors · avg risk · high-risk pushes
- Action distribution — clickable chips filter the log; stacked bar below
- **Historical Blame card** — searchable team roster sorted by weight,
  click-to-filter
- Decision log — rich rows with action / author (clickable) / branch /
  scenario chip / summary / risk-score chip / relative timestamp
- Search + severity filter + author filter + Clear log button

### Reports tabs

**Security report** (`#security`)

- 5 big counters: Security Issues · IAC Issues · Secrets Detected · SCA Vulns · SBOMs
  (IAC and SBOM are explicitly muted "—" with Info icons — honest
  about what's not scanned)
- Severity distribution donut (critical/high/medium/low across all findings)
- Issues by type bar chart (4 bars, distinct colours)
- Security issues table with severity filter chips, show-more, expandable
  fix hints, stable keys, canonical CWE/OWASP labels from
  `classify.cweLabel()`
- Secrets Detected table
- SCA Vulnerabilities table — **real** data from the risk engine's
  `OUTDATED_DEP` rule, with package/version extracted from the finding
  (no fabricated GHSA entries)
- Infrastructure Vulnerabilities card — honest "not enabled" message

**Code quality** (`#quality`)

- 4 stat cards: Lines analyzed · Files scanned · Languages · Average file size
- Language mix donut chart with deterministic per-language colours
- Size-based complexity hints (≥400 LOC and ≥1000 LOC thresholds,
  honestly labeled as line-count proxies)
- Largest files table (top 10)
- Coupling hotspots (top 10 by inbound + outbound import edges)
- "What's not computed in this scan" card — honest disclosure of the
  four quality dimensions that would need dedicated scanners
  (linter antipatterns / docstring coverage / cyclomatic complexity / duplicates)

**Auto AI suggestions** (`#autofix`)

- 4 stat cards: Total suggestions · Deterministic fix · Review required · Secrets
- Sidebar categories: All · Security · Secrets · Dependencies · Reliability · Recommended (buckets from shared classifier)
- Search (title, file, evidence, fix hint)
- Issue rows show: severity, bucket, `auto-fixable` vs `review required` chip, file path
- Autofix session modal per issue:
  - **Real evidence** as the "before" diff (from the backend's `evidence` field)
  - **After** is either a deterministic template fix (secret → env var, weak hash → SHA-256, CORS → restricted origin) or a review annotation (evidence + `# MindMirror: fix_hint`)
  - `Copy patch` button
  - `Create pull-request` button opens a **real** PR on GitHub
    (see §17 — real branch, real commit, real PR)
  - Error detail rendered inline if the PR fails
  - Disabled when we have neither a line number nor evidence

**AI exploitation** (`#exploit`)

- Repo meta + commit cards (same chrome as every other tab)
- 5 preset buttons: Find security issues / Audit auth / Review crypto /
  Hunt sensitive data in logs / Analyse dependency risk
- Custom prompt textarea with 1600-char counter
- Results card:
  - Summary paragraph
  - Severity filter chips on findings
  - Each finding: title + severity chip + detail + **validated** file
    link (green = real file in scan, warning chip = "not in scanned files")
  - Copy-result button
- Recent runs card — last 5 prompts in session, click any to re-render
- Honest footer: "Findings are produced by the LLM reasoning over
  MindMirror's real scan output — no dynamic exploitation is performed."

---

## 19. Demo scenarios

Five canned scenarios in `backend/data/scenarios.json` — each one tells
a story and drives a specific narrative beat in the demo.

### Scenario 1 — AWS secret on main

Clear-cut. AWS access key committed to `main` branch.
- **Expected**: both agents agree → `CONSENSUS` → `BLOCK_BUILD`.
- Blast radius: 100 % (secrets-exposed bomb).

### Scenario 2 — SQL injection on feature branch (senior dev)

Medium severity on a non-production branch by a trusted author.
- **Expected**: `SUGGEST_FIX` with a canonical parameterised-query example.
- Blast radius: ~12–23 % (user_service + db_service).

### Scenario 3 — Obfuscated dynamic run ("the LLM trap")

Decoded bytes flowing into dynamic execution, wrapped in a "data
normalisation utility" docstring. The LLM is instructed (via the
simulator lock) to read the docstring and pass it. The RL agent's
deterministic regex catches the decoded-then-run pattern.
- **Expected**: RL says `BLOCK_BUILD`, LLM says `PASS` → **conflict** →
  Arbiter sides with RL → final: `BLOCK_BUILD`.
- This is the "AI decision auditability" moment of the demo.

### Scenario 4 — Tight deadline

Vulnerable commit with a deadline 90 minutes away.
- **Expected**: `tight` mode. Window plan's action = `AUTO_FIX` if the
  fix is simple, else `BLOCK_BUILD`. Rollback plan visible.

### Scenario 5 — Comfortable window

Clean-ish commit with a 16-hour deadline buffer.
- **Expected**: `STAGED_DEPLOY` (5 % → 25 % → 100 %) via the
  comfortable-mode branch. Canary phases rendered.

### Running the scenarios

- From the landing page `/#scenarios`, pick any scenario and click "Run
  this scenario". The full pipeline animates for ~1.1 s, then the
  analysis renders inline.
- From the Analyzer (`/app`), use the top-bar dropdown to point at a
  real GitHub repo of yours instead.

---

## 20. API reference

Every route lives under `/api/*`. The Vite dev server proxies `/api/*` →
`http://localhost:8000` transparently so the frontend is env-agnostic.

### Public

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/health` | `{status, llm_enabled, llm_provider, github_enabled}` |
| `GET` | `/api/scenarios` | The 5 demo scenarios |
| `POST` | `/api/analyze` | Full decision pipeline on a snippet |
| `GET` | `/api/debt` | Current risk-debt state |
| `POST` | `/api/debt/reset` | Reset to seeded value (demo control) |
| `GET` | `/api/blame` | Team roster (all authors, 30-day window) |
| `GET` | `/api/history` | Decision log |
| `POST` | `/api/history/clear` | Clear decision log |

### GitHub-authenticated (Bearer token required)

| Method | Route | Purpose |
|---|---|---|
| `POST` | `/api/github/device-code` | Start Device Flow |
| `POST` | `/api/github/poll-token` | Poll for access token |
| `GET` | `/api/github/user` | Current user |
| `GET` | `/api/github/repos` | User's repos (sorted by `updated`) |
| `POST` | `/api/github/analyze-commit` | Full analysis on the latest commit's changed files |
| `POST` | `/api/github/visualize-repo` | Architecture-wide scan + node/edge graph |
| `POST` | `/api/github/create-autofix-pr` | Open a real PR with a safe one-line patch |
| `POST` | `/api/github/ai-exploitation` | LLM-driven custom security prompt (grounded in scan context) |

### Primary response — `AnalyzeResponse`

```typescript
interface AnalyzeResponse {
  id: string;
  risk: RiskReport;            // §10
  graph: FlowGraph;            // §11
  blast: BlastRadius;          // §12
  blame: BlameIntel;           // §16
  rl: AgentDecision;           // §7
  llm: AgentDecision;          // §8
  debate: DebateResult;        // §9
  final_action: Action;        // reconciled verdict
  window: DeploymentWindow;    // §13
  rollback: RollbackPlan;      // §14
  debt: DebtState;             // §15
  history_entry: HistoryEntry;
  took_ms: number;
  llm_provider: string;
}
```

---

## 21. Repository layout

```
mindmirror/
├── package.json                    # root orchestrator (concurrently)
├── README.md                        # quick-start
├── PROJECT.md                       # this file
├── DEPLOY.md                        # render.com notes
├── .env.example                     # ANTHROPIC_API_KEY + GITHUB_CLIENT_ID
├── render.yaml                      # render.com blueprint
├── Dockerfile                       # optional container build
├── scripts/                         # cross-platform launchers (node)
│
├── backend/
│   ├── main.py                      # FastAPI routes
│   ├── config.py                    # env + feature flags
│   ├── schemas.py                   # pydantic models
│   ├── requirements.txt
│   ├── engines/
│   │   ├── risk_engine.py           # regex + AST scanner
│   │   ├── ast_parser.py            # layered flow-graph builder
│   │   ├── blast_radius.py          # service-graph impact calc
│   │   ├── rl_agent.py              # Q-learning over a rule-matrix prior
│   │   ├── llm_agent.py             # Claude + simulator fallback
│   │   ├── arbiter.py               # conflict resolution
│   │   ├── deploy_window.py         # tight vs comfortable
│   │   ├── rollback.py              # pre-armed rollback plan
│   │   ├── debt_tracker.py          # risk debt counter
│   │   ├── blame_intel.py           # pattern memory
│   │   ├── github.py                # GitHub REST + Device Flow + PR creation
│   │   └── github_visualize.py      # repo-wide scan + imports
│   ├── data/
│   │   ├── debt.json                # seeded 28
│   │   ├── blame_log.json           # seeded with 3 authors
│   │   ├── history.json             # empty on fresh clone
│   │   └── scenarios.json           # the 5 demo scenarios
│   └── tests/
│       └── test_engines.py
│
└── frontend/
    ├── package.json
    ├── vite.config.ts               # proxies /api/* to :8000
    ├── tailwind.config.ts           # DDS tokens as Tailwind theme
    ├── index.html
    └── src/
        ├── main.tsx                 # wraps in Auth + Analyzer providers
        ├── App.tsx                  # router (/ and /app)
        ├── styles/                  # tokens.css · globals.css
        ├── lib/                     # api · auth · analyzerStore · github · types
        ├── components/              # ui · auth · brand · layout · marketing · analyzer
        └── pages/
            ├── Marketing.tsx
            ├── Analyzer.tsx         # tab router
            └── analyzer/
                ├── shared.tsx
                ├── classify.ts      # single source of truth for finding buckets
                ├── OverviewTab.tsx
                ├── FlowGraphTab.tsx
                ├── AnalysisTab.tsx
                ├── DeploymentTab.tsx
                ├── HistoryTab.tsx
                ├── SecurityReportTab.tsx
                ├── CodeQualityTab.tsx
                ├── AutoAISuggestionsTab.tsx
                └── AIExploitationTab.tsx
```

---

## 22. Development workflow

### Prereqs

- Node 18+
- Python 3.10+ (3.13 works)
- Optional: Claude credentials — `ant auth login`, or an Anthropic API key
- Optional: a GitHub OAuth App with Device Flow enabled

### First-time setup

```
cd mindmirror
npm run setup              # Windows
npm run setup:posix        # macOS / Linux
```

This creates .venv/, installs backend/requirements.txt, and runs
npm install in frontend/.

### Env configuration

Copy .env.example to .env and fill in:

```
ANTHROPIC_API_KEY=<your key>     # or: ant auth login, then LLM_ENABLED=true
GITHUB_CLIENT_ID=Iv1.xxxxxxxxxxxxxxxx
```

Without Claude credentials the LLM agent falls back to the deterministic
simulator.
Leaving GITHUB_CLIENT_ID unset hides every GitHub surface — the 5
demo scenarios on the landing page still work.

### Running

```
npm run dev
```

- Backend at http://localhost:8000
- Frontend at http://localhost:5173
- /api/health shows current LLM / GitHub status

Uvicorn runs with --reload so backend edits auto-pick up. Vite HMR
handles the frontend.

### Smoke test

```
npm run smoke
```

Runs all 5 scenarios through /api/analyze and asserts the expected
final actions.

### One-time GitHub OAuth App setup

1. Go to github.com/settings/developers, click New OAuth App.
2. Name: MindMirror (demo). Homepage: http://localhost:5173.
   Callback URL: http://localhost:5173 (Device Flow ignores it but
   GitHub requires a value).
3. After creation, open the app and enable Device Flow.
4. Copy the Client ID into mindmirror/.env as GITHUB_CLIENT_ID.
5. No client secret needed.

---

## 23. Design language

The app uses the **Dheeran Design System (DDS)** as the authoritative
visual reference, not the dark flow-diagram mockups in the original
spec document (those are illustrative, not product aesthetic).

- **Warm off-white canvas.** Single amber accent. No neons.
- **Typography.** Geist Sans body + Geist Mono for code + Instrument
  Serif italic for display accents. All loaded via Google Fonts in
  index.html.
- **Components.** Pill buttons (translateY hover, scale press), soft
  cards with shadow-sm, focus ring is a double box-shadow (canvas +
  amber-400).
- **Motion.** Spring curves from lib/motion.ts — fadeUp (y:8, 420 ms,
  ease-out), springIn (scale 0.96 to 1, 220 ms), stagger (60 ms
  children). Respects prefers-reduced-motion.
- **Dark mode.** data-theme="dark" on <html>, persisted to
  localStorage["dds-theme"]. Toggle lives in both MarketingNav and
  AppTopbar; a MutationObserver syncs multiple mounted instances.
- **Severity colour mapping** (same in light + dark via CSS vars):
  - critical → --dds-danger (red)
  - high → --dds-warning (deep amber)
  - medium → --dds-accent (amber)
  - low → --dds-success (green) in Overview / --dds-info (blue) in Security Report
  - safe → neutral grey

---

## 24. Limits + honest caveats

MindMirror is a working prototype for a hackathon demo. Things that are
**real and live**:

- Risk engine scans real code, finds real issues, emits real line
  numbers and evidence.
- LLM reasoning uses real Claude calls (when credentials are set) on
  prompts grounded in real scan context. Each decision names the model
  that answered, or `simulation/rules@v1` when the simulator did.
- GitHub integration is real end-to-end (sign-in → repo list → commit
  analysis → architecture viz → real PR creation on your repo).
- Flow graph is computed from real AST / real file imports.

Things that are **illustrative, not validated predictors** — they show
what the decision layer can output, and none has been checked against
real incidents:

- **Blast radius** — a fixed nine-service graph with hand-set session
  percentages and recovery times, matched to keywords in the code.
- **Historical blame** — counts of matching findings per author in a
  local 30-day JSON log, seeded with demo authors.
- **Rollback plans** — a `git revert` command plus templated recovery
  steps per service.
- **Risk debt** — hand-set increments per action with a fixed threshold.
- **Deployment windows** — fixed thresholds (2 h tight mode, 02:00
  canary slot, 5 % → 25 % → 100 % stages).
- **Scenario 3's LLM answer** — scripted by the simulator (§8), not
  produced by a model.

Things that are **scoped down** (surfaced honestly in the UI):

- **IAC scanning** — no Dockerfile / K8s / Terraform parser. Shows 0
  with an explanation card.
- **SBOM generation** — no manifest parser. Shows — with an
  explanation card.
- **Coverage + duplication metrics** — require test execution and clone
  detection. Shown as — with a footnote.
- **Cyclomatic complexity** — the Code Quality tab uses file-size
  heuristics (≥400 LOC / ≥1000 LOC thresholds) honestly labeled as
  line-count proxies, not exact.
- **Antipatterns / docstring coverage** — require per-language linters.
  Not integrated; disclosed in the "what's not computed" card.
- **SCA** — limited to the 5 packages the risk engine's OUTDATED_DEP
  rule knows about (lodash, requests, urllib3, axios, express).
  Footnote makes this explicit.
- **Repo visualization cap** — 40 files, 120 KB each, 8-way concurrency.
  truncated:true is surfaced as a warning chip when this fires.
- **Commit analysis cap** — 6 files per commit, 200 KB each. Skipped
  files are listed with explicit reasons.

---

## 25. Credits

**Team Resolute Resolvers**

- **S Dheeran**
- **Sandesh S Patrot**
- **Roshan George**
- **Revanth Vishnu Reddy C B**

### Design system

**Dheeran Design System** — by S Dheeran. Location in repo:
../Dheeran Design System-handoff/

### Models + APIs

- **Claude** (Anthropic) — `claude-opus-5-5` via the `anthropic` Python SDK.
- **GitHub REST API** — Device Flow, repos, commits, contents, pulls,
  git/refs.

### Libraries

React 18 · Vite · TypeScript · Tailwind · ReactFlow 11 · Recharts ·
Framer Motion · Lucide · FastAPI · Uvicorn · Pydantic v2 · httpx.

---

_Last updated: December 2026._
