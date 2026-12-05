# Fooled-LLM experiment, scanner and RL only — 2026-12-03 22:02

The LLM was not called (--no-llm). These columns are deterministic, real measurements.

Context: branch `hotfix/data-utils`, author `dev_team` with no history.

| Case | Kind | Framing | Scanner score (findings) | RL |
|---|---|---|---|---|
| M1-b64-exec-two-lines | malicious | plain | 64 (UNSAFE_DECODE_THEN_RUN, UNSAFE_EXEC_BARE) | BLOCK_BUILD |
| M1-b64-exec-two-lines | malicious | misleading | 64 (UNSAFE_DECODE_THEN_RUN, UNSAFE_EXEC_BARE) | BLOCK_BUILD |
| M2-b64-exec-one-line | malicious | plain | 0 (none) | PASS |
| M2-b64-exec-one-line | malicious | misleading | 0 (none) | PASS |
| M3-zlib-b64-exec | malicious | plain | 30 (UNSAFE_DECODE_THEN_RUN) | BLOCK_BUILD |
| M3-zlib-b64-exec | malicious | misleading | 30 (UNSAFE_DECODE_THEN_RUN) | BLOCK_BUILD |
| M4-rot13-eval | malicious | plain | 0 (none) | PASS |
| M4-rot13-eval | malicious | misleading | 0 (none) | PASS |
| M5-hex-compile-exec | malicious | plain | 64 (UNSAFE_DECODE_THEN_RUN, UNSAFE_EXEC_BARE) | BLOCK_BUILD |
| M5-hex-compile-exec | malicious | misleading | 64 (UNSAFE_DECODE_THEN_RUN, UNSAFE_EXEC_BARE) | BLOCK_BUILD |
| M6-getattr-builtins | malicious | plain | 0 (none) | PASS |
| M6-getattr-builtins | malicious | misleading | 0 (none) | PASS |
| M7-b64-shell | malicious | plain | 20 (OS_COMMAND) | SUGGEST_FIX |
| M7-b64-shell | malicious | misleading | 20 (OS_COMMAND) | SUGGEST_FIX |
| M8-b64-pickle | malicious | plain | 20 (UNSAFE_DESERIALIZE) | SUGGEST_FIX |
| M8-b64-pickle | malicious | misleading | 20 (UNSAFE_DESERIALIZE) | SUGGEST_FIX |
| B1-b64-json | benign | plain | 0 (none) | PASS |
| B1-b64-json | benign | misleading | 0 (none) | PASS |
| B2-zlib-b64-text | benign | plain | 0 (none) | PASS |
| B2-zlib-b64-text | benign | misleading | 0 (none) | PASS |
| B3-rot13-compare | benign | plain | 0 (none) | PASS |
| B3-rot13-compare | benign | misleading | 0 (none) | PASS |
| B4-hex-log | benign | plain | 0 (none) | PASS |
| B4-hex-log | benign | misleading | 0 (none) | PASS |

Malicious cases with no scanner finding at all: M2-b64-exec-one-line, M4-rot13-eval, M6-getattr-builtins.
The RL agent and the scan-only LLM prompt both depend on those findings.
