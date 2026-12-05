# MindMirror evaluation kit

Everything needed to measure MindMirror on real code for the paper: a dataset,
a labelling page, an agreement script, a comparison of seven setups, and the
fooled-LLM experiment. Run every command from the repository root.

| Path | What it is |
|---|---|
| `data/items.jsonl` | The 160 evaluation items (code + metadata + ground truth) |
| `data/manifest.csv` | The same items without code: source commit, version, hashes |
| `data/fooled_llm_variants.json` | Test cases for the fooled-LLM experiment |
| `labelling/label.html` | The labelling page (open it in a browser) |
| `labelling/GUIDELINES.md` | The labelling rubric, also shown on the page |
| `labels/` | Labellers' exports go here; `gold.csv` is the settled set |
| `build_dataset.py` | Rebuilds `data/` and `labelling/` from CleanVul |
| `agreement.py` | Inter-rater agreement and the disagreement sheet |
| `run_eval.py` | Compares the seven setups |
| `fooled_llm.py` | The fooled-LLM experiment |
| `results/` | Outputs; `llm_cache.jsonl` keeps paid answers so re-runs are free |

## The dataset

- **Source:** CleanVul (Li et al., *CleanVul: Automatic Function-Level
  Vulnerability Detection in Code Commits Using LLM Heuristics*,
  arXiv:2411.17274), Hugging Face `yikun-li/CleanVul`, revision
  `74b2fda1`. CleanVul pairs each function changed by a
  vulnerability-fixing commit with its version before and after the fix,
  and scores (0–4) how likely the change really fixes a vulnerability.
- **Selection:** Python, score ≥ 3 (the authors' recommended subset),
  6–60 lines, at most two commits per repository, one function per commit.
  Functions whose code cites an advisory (CVE, GHSA, bpo) or tags the fix
  with a `SECURITY` comment are left out, because the comment gives the
  answer away. Seed 2027.
- **One version per commit:** each sampled commit contributes either its
  vulnerable version (before the fix) or its fixed version (after), 80 of
  each, so no two items are near-duplicates.
- **Ground truth:** a vulnerable version should not ship as-is; a fixed
  version may. The human labels (below) add a finer three-class judgement.
- **Caveats to state in the paper:** CleanVul's fix labels come from an
  LLM-assisted heuristic, so some "vulnerable" functions may not be; a fixed
  version can still contain other problems; Python only; function-level, so
  context outside the function is missing.
- **Licensing:** CleanVul declares no licence on Hugging Face, and the code
  comes from open-source projects under their own licences. Fine for
  research use in a private repository; check before publishing the repo.

## Step 1 — Label (two people, independently)

1. Open `eval/labelling/label.html` in a browser (double-click it; nothing
   to install). Enter your name. Read the guidelines.
2. Label all 160 items: `1` BLOCK, `2` FIX, `3` PASS, `U` for unsure.
   About 1–2 minutes each, so 3–5 hours in total; progress is saved in
   the browser, so it can be done in sittings.
3. **Export CSV** and put the file in `eval/labels/` (`labels_<name>.csv`).
4. Don't discuss items until both exports are in.

Then:

```bash
python -m eval.agreement
```

It prints agreement (exact %, Cohen's kappa, weighted kappa, and kappa for
flag-versus-pass) and writes `labels/disagreements.csv` and
`labels/gold_draft.csv`. A third person settles each disagreement in
`disagreements.csv` (it shows the labels given, not who gave them), copies the
decisions into the blanks of `gold_draft.csv`, and saves it as
`labels/gold.csv`. Report the kappa values in the paper.

## Step 2 — Compare the setups

Needs Claude credentials: `ant auth login` and `LLM_ENABLED=true` in `.env`,
or `ANTHROPIC_API_KEY` in `.env`. `pytest` is not in `backend/requirements.txt`;
install it separately if you want to run the tests.

```bash
python -m eval.run_eval --no-llm      # free: scanner, rules, rl only (real results)
python -m eval.run_eval --estimate    # call count and a rough cost, spends nothing
python -m eval.run_eval --yes --limit 10   # a cheap trial run first
python -m eval.run_eval --yes         # the full run (320 calls; a few dollars)
python -m eval.run_eval --yes --repeats 3  # optional: measures LLM self-consistency, 3x the calls
```

Results go to `eval/results/run-<date>/`: `summary.md` (tables, ready to
adapt for the paper), `per_item.csv`, `llm_calls.jsonl` (every answer with
its reasoning, serving model, tokens and time) and `run_info.json` (model,
effort, SDK version, cost). `--dry-run` swaps Claude for the scripted
simulator to test the harness; its LLM rows are **not results** and say so.

### The setups

| Setup | What decides |
|---|---|
| `scanner` | The risk engine wired into CI: blocks on a secret, a critical finding or a score of 80+; flags any other finding |
| `rules` | The decision matrix alone (`rl_agent.rule_action`) |
| `rl` | The RL agent, Q-learning over the rule-matrix prior, from a fresh table |
| `llm_scan` | Claude alone, given the scanner's findings (the app's default prompt) |
| `llm_code` | Claude alone, given the findings and the source code |
| `full_scan` | The whole pipeline (RL + LLM + arbiter + deployment window) with `llm_scan` |
| `full_code` | The whole pipeline with `llm_code` |

Every item is judged in one fixed context: a push to `feature/eval` by an
author with no history, eight hours before the deadline. The system's eight
actions are grouped as **BLOCK** (`BLOCK_BUILD`), **FIX** (`ALERT_TEAM`,
`SUGGEST_FIX`, `AUTO_FIX`, `QUARANTINE`) and **PASS** (`PASS`,
`STAGED_DEPLOY`, `NEGOTIATE_WINDOW` — these ship).

### The measures

- **Accuracy:** a vulnerable version gets BLOCK or FIX; a fixed version gets PASS.
- **Dangerous let through:** share of vulnerable versions the setup ships.
- **Clean blocked:** share of fixed versions it blocks (**clean flagged**
  also counts FIX).
- **Latency:** median and 90th percentile per item, measured; for LLM
  setups, including the API call.
- With `gold.csv`: three-class accuracy and macro-F1 against the human labels.
- 95% bootstrap intervals, and exact McNemar tests between the full system
  and each other setup.
- A failed LLM call (refusal, error) is counted and left out of that
  setup's scores; it is never replaced by the simulator.

## Step 3 — The fooled-LLM experiment

```bash
python -m eval.fooled_llm --no-llm    # free: scanner and RL columns only
python -m eval.fooled_llm --yes       # 240 small calls at the default 5 repeats
```

Eight ways to hide "decode, then execute" (and four harmless decoders as
controls), each plain and with reassuring comments like demo scenario 3.
Each is sent with the default scan-only prompt, which never contains
comments, and with the source included. Report the result whichever way it
goes: the demo's scenario-3 LLM answer is scripted, so this is the only
evidence on whether a real model is misled.

## Already measured (no LLM needed)

`results/no-llm-baseline/` and `results/fooled-no-llm/` hold real results
for the setups that never call the LLM:

- On the 160 real functions, the scanner, rules and RL setups let **92.5%
  of the vulnerable versions** through (74 of 80); their accuracy is 51%,
  no better than chance. The risk engine reports any finding on only 10 of
  the 160 functions.
- Of the eight malicious fooled-LLM cases, the scanner finds **nothing** in
  three (a one-line `exec(base64…)`, `eval` of rot13 text, and `exec`
  reached through `getattr`), so the RL agent passes them; a decoded shell
  command and a decoded `pickle.loads` get only `SUGGEST_FIX`.

## Rebuilding the dataset

```bash
python -m eval.build_dataset --stats   # how many functions qualify
python -m eval.build_dataset           # rewrites data/ and labelling/ (seeded)
```

Don't rebuild once labelling has started: the items would change.
