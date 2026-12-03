# MindMirror

> **The autonomous CI/CD decision engine.** Every scanner flags a risk and waits for a human. MindMirror decides — and shows you why.

A production-grade prototype built by **Team Resolute
Resolvers** (S Dheeran · Sandesh S Patrot · Roshan George · Revanth Vishnu
Reddy C B). It runs a dual-agent decision pipeline (a Q-learning agent that
starts from a rule matrix + a contextual LLM agent), a live arbiter debate when
they disagree, blast-radius
prediction, deadline-aware deployment windows, pre-armed rollback plans, and
persistent risk-debt tracking — all behind a single React Flow dashboard.

## Stack at a glance

- **Backend** — FastAPI · Python 3.10+ · Claude (`claude-opus-5-5`, via the
  Anthropic API) with a scenario-aware simulator as fallback.
- **Frontend** — React 18 · Vite · TypeScript · Tailwind (wired to the
  Dheeran Design System tokens) · ReactFlow · Framer Motion · Lucide icons.
- **Zero hard deps.** No bandit, no semgrep, no Docker — the risk engine is a
  portable pure-Python scanner, and the LLM call degrades gracefully to a
  deterministic simulator when you don't have a key.

## Quick start

**Prereqs:** Node 18+, Python 3.10+.

```bash
# 1. Clone / cd into this folder.
cd mindmirror

# 2. Create virtualenv + install backend deps + install frontend deps.
npm run setup                 # Windows
# or:  npm run setup:posix    # macOS / Linux

# 3. (Optional) Use Claude for real LLM reasoning.
cp .env.example .env
# then either sign in with `ant auth login` and set LLM_ENABLED=true in .env,
# or paste a Claude Console API key into ANTHROPIC_API_KEY

# 4. Boot backend + frontend together.
npm run dev
```

The app is served at **http://localhost:5173**. The API lives at
`http://localhost:8000/api/*` and Vite proxies `/api/*` through transparently
so the frontend works the same in dev and production.

Without Claude credentials, the LLM agent simulates scenario-faithful
responses — you can demo the product with zero external dependencies. Every
decision says which one answered: `anthropic/<model>` or `simulation/rules@v1`.

### Running a quick scenario sanity check

```bash
# With the backend already running on :8000
npm run test:scenarios
```

You should see all five scenarios land on their expected final actions:

| Scenario | Expected | What happens |
|---|---|---|
| `s1-aws-secret` | `BLOCK_BUILD` | AWS key on main — both agents agree instantly |
| `s2-sql-injection` | `SUGGEST_FIX` | Senior dev, feature branch — LLM wins the debate |
| `s3-obfuscated-exec` | `BLOCK_BUILD` | LLM gets fooled by docstring — RL catches it |
| `s4-tight-deadline` | `AUTO_FIX` | 15 min to go — simple fix auto-applied |
| `s5-comfortable-window` | `STAGED_DEPLOY` | 16 h buffer — canary at 2 AM, 5% → 25% → 100% |

## (Optional) GitHub sign-in + real repo analysis

MindMirror can sign in with GitHub (Device Flow — no callback URL needed, so
it works through any Cloudflare quick tunnel) and then analyze the latest
commit diff of any repo you can access. If you skip this section, the
product works unchanged — just without the GitHub surface.

**One-time setup:**

1. Go to
   [github.com/settings/developers](https://github.com/settings/developers)
   → **New OAuth App**.
2. Name it (e.g., `MindMirror`). Homepage and Callback URL can be
   `http://localhost:5173` — Device Flow ignores the callback but GitHub
   requires a value.
3. Save, then open the app and check **"Enable Device Flow"**.
4. Copy the **Client ID** into `mindmirror/.env`:
   ```
   GITHUB_CLIENT_ID=Iv1.xxxxxxxxxxxxxxxx
   ```
   No client secret is required.
5. Restart the backend. `/api/health` now shows `github_enabled: true`.

**Use it:**

- Click **Sign in with GitHub** in the top nav (or in the analyzer sidebar).
- A modal shows an 8-character code and an **Open GitHub** button; click
  it, paste the code on `github.com/login/device`, approve the scopes.
- The modal auto-closes; your avatar + login appear in place of the
  Sign in button.
- In `/app`, a new **My repos** section lists your repositories. Each row
  has two actions:
  - **Analyze latest commit** — MindMirror fetches the most recent commit
    on the default branch, grabs the changed files (up to 6, capped at
    200 KB each), and runs each through the full decision pipeline.
  - **Visualize** — scans every code file in the repo (up to 40, capped
    at 120 KB each) through the risk engine and draws an interactive
    architecture graph: one node per file, colored by severity
    (critical/high/medium/low/safe), with edges for import relationships
    between files. Click any node for its findings and fix hints.

## Production build

```bash
npm run build
# The backend can serve the compiled React bundle directly:
npm run start
# → http://localhost:8000
```

This writes a static bundle to `frontend/dist/` and the backend's SPA
fall-through serves it. Single binary, single port — fine to host on one
small container.

## Project layout

```
mindmirror/
├── backend/
│   ├── main.py                   FastAPI app, all routes
│   ├── schemas.py                pydantic request/response models
│   ├── config.py                 env loading + logging
│   ├── engines/
│   │   ├── risk_engine.py        pure-Python OWASP-style scanner
│   │   ├── ast_parser.py         AST → 5-layer flow graph
│   │   ├── blast_radius.py       service dependency graph + impact
│   │   ├── rl_agent.py           Q-learning agent over a rule-matrix prior
│   │   ├── llm_agent.py          Claude + scenario-aware simulator fallback
│   │   ├── arbiter.py            conflict detection + debate transcript
│   │   ├── deploy_window.py      tight vs comfortable mode
│   │   ├── rollback.py           pre-armed rollback plan generator
│   │   ├── debt_tracker.py       persistent risk-debt
│   │   └── blame_intel.py        author/repo/vuln history
│   ├── data/
│   │   ├── scenarios.json        the 5 seeded demo scenarios
│   │   ├── debt.json             persistent risk-debt state
│   │   └── blame_log.json        author/vuln history
│   └── tests/test_engines.py     end-to-end API sanity tests
├── frontend/
│   ├── src/
│   │   ├── pages/                Marketing landing + Analyzer dashboard
│   │   ├── components/ui/        DDS primitives (Button, Card, Chip, …)
│   │   ├── components/layout/    sidebar · topbar · marketing nav
│   │   ├── components/marketing/ hero · features · flow · scenarios · pricing
│   │   ├── components/analyzer/  risk-meter · flow-graph · agents · debate · …
│   │   ├── lib/                  api client · types · motion variants · format
│   │   └── styles/tokens.css     DDS tokens — the single visual source of truth
├── scripts_smoke.py              five-scenario live smoke test
├── .env.example
├── package.json                  root dev orchestration
└── README.md
```

## How the decision gets made

```
Code push
  → Risk engine               (0–100 score + categorised findings)
  → AST parser                (5-layer flow graph: attack · dead · deps · priv · data)
  → Blast radius              (affected services, % sessions, recovery ETA)
  → Blame intel               (author/repo/vuln history — adds weight)
  → Parallel:
       RL agent               (Q-learning over a rule-matrix prior, ~1 ms)
       LLM agent              (Claude, structured JSON output — or simulator)
  → Arbiter                   (conflict? run debate; produce transcript)
  → Deployment window engine  (tight < 2h ▸ auto-fix/block; else ▸ canary)
  → Final action              (BLOCK · ALERT · SUGGEST_FIX · AUTO_FIX · QUARANTINE · STAGED_DEPLOY · NEGOTIATE_WINDOW · PASS)
  → Debt tracker              (update persistent score; over 70 ▸ human sign-off required)
  → Rollback plan             (pre-armed, git-revert-ready)
  → React dashboard
```

Every checkpoint is a JSON payload. Every decision is auditable end to end.

## Deploying

- **Vercel / Netlify for the frontend** — build with `npm run build`, publish
  `frontend/dist`. Set `VITE_API_BASE` at build time if your backend lives on
  a different origin, and use Vercel rewrites to proxy `/api/*`.
- **Fly / Railway / Render for the backend** — add `ANTHROPIC_API_KEY` as a secret,
  expose port 8000. The Dockerfile-less `npm run start` works fine on any
  Python 3.10+ host.
- **Single-container** — `npm run build && npm run start`. Uvicorn serves the
  SPA and the API on the same port.

## Design

The look is driven by the **Dheeran Design System** (`Dheeran Design
System-handoff/` at the repo root — warm off-white canvas, one amber accent,
Geist typography, pill buttons, soft 14 px cards, spring motion). All tokens
live in `frontend/src/styles/tokens.css`. Dark mode is supported via
`data-theme="dark"` (toggle in the top bar).

## License

MIT — do what you like with it. Credit Team Resolute Resolvers if you ship.
