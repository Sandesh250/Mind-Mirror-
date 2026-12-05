# Evaluation results — 2026-12-03 22:02

- Items: 160 (80 vulnerable, 80 fixed) from CleanVul
- LLM: not called (--no-llm); only the setups that never use it are shown
- Tokens: 0 in / 0 out
- Context for every item: branch `feature/eval`, author with no history, 8 h to deadline

## Against the dataset (vulnerable version should not ship as-is)

| Setup | n | Accuracy (95% CI) | Dangerous let through (95% CI) | Clean blocked (95% CI) | Clean flagged | Median ms | p90 ms |
|---|---|---|---|---|---|---|---|
| scanner | 160 | 51.2% (43.1–59.4) | 92.5% (86.2–97.5) | 0.0% (0.0–0.0) | 5.0% | 1 | 3 |
| rules | 160 | 51.2% (43.1–59.4) | 92.5% (86.2–97.5) | 1.2% (0.0–3.8) | 5.0% | 1 | 3 |
| rl | 160 | 51.2% (43.1–59.4) | 92.5% (86.2–97.5) | 1.2% (0.0–3.8) | 5.0% | 1 | 3 |

Dangerous let through: vulnerable versions the setup lets ship (PASS, STAGED_DEPLOY, NEGOTIATE_WINDOW). Clean blocked: fixed versions it blocks. Clean flagged: fixed versions it blocks or holds for a fix.


## Scanner coverage

The risk engine reported at least one finding on 10 of 160 items (6 vulnerable, 4 fixed).

