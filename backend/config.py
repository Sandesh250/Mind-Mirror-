"""Runtime configuration for MindMirror."""
from __future__ import annotations

import logging
import os
from pathlib import Path

from dotenv import load_dotenv

BACKEND_DIR = Path(__file__).resolve().parent
PROJECT_DIR = BACKEND_DIR.parent
DATA_DIR = BACKEND_DIR / "data"
DATA_DIR.mkdir(exist_ok=True)

# Load from project root and backend dir (either is fine)
load_dotenv(PROJECT_DIR / ".env", override=True)
load_dotenv(BACKEND_DIR / ".env", override=True)

_TRUE = {"1", "true", "yes", "on"}
_FALSE = {"0", "false", "no", "off"}


def _flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in _TRUE


# LLM provider — Claude via the Anthropic API. The Anthropic SDK finds the
# credentials itself (ANTHROPIC_API_KEY, or a profile from `ant auth login`);
# this module never reads the key.
LLM_PROVIDER = "anthropic"
LLM_MODEL = os.getenv("LLM_MODEL", "claude-opus-5-5").strip()
# How much the model thinks before answering: low | medium | high | xhigh | max.
# Low keeps a CI decision fast and cheap; raise it if quality needs it.
LLM_EFFORT = os.getenv("LLM_EFFORT", "low").strip().lower()
if LLM_EFFORT not in {"low", "medium", "high", "xhigh", "max"}:
    LLM_EFFORT = "low"
# Thinking counts toward this limit too, so leave room above the short reply.
LLM_MAX_TOKENS = int(os.getenv("LLM_MAX_TOKENS", "16000"))
LLM_TIMEOUT_SEC = float(os.getenv("LLM_TIMEOUT_SEC", "20"))
# Send the source code to the LLM along with the scan results. Off by
# default: the agent then reasons over the scanner's findings only.
LLM_SEND_CODE = _flag("LLM_SEND_CODE")
ALLOWED_ORIGINS = [
    o.strip() for o in os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:4173",
    ).split(",") if o.strip()
]

DEBT_PATH = DATA_DIR / "debt.json"
BLAME_PATH = DATA_DIR / "blame_log.json"
SCENARIOS_PATH = DATA_DIR / "scenarios.json"
HISTORY_PATH = DATA_DIR / "history.json"

logging.basicConfig(
    level=os.getenv("LOG_LEVEL", "INFO"),
    format="%(asctime)s %(levelname)s %(name)s — %(message)s",
)
log = logging.getLogger("mindmirror")

# On when a key is in the environment. Signed in with `ant auth login` instead?
# Set LLM_ENABLED=true. LLM_ENABLED=false forces the simulator.
_llm_setting = os.getenv("LLM_ENABLED", "auto").strip().lower()
if _llm_setting in _TRUE:
    LLM_ENABLED = True
elif _llm_setting in _FALSE:
    LLM_ENABLED = False
else:
    LLM_ENABLED = bool(
        os.getenv("ANTHROPIC_API_KEY", "").strip()
        or os.getenv("ANTHROPIC_AUTH_TOKEN", "").strip()
    )

# RL agent exploration. Off unless explicitly enabled: the agent always returns
# its best-known action. When on, it also learns about actions it did not take,
# so over time its reward function, not the decision matrix, shapes the policy.
RL_EXPLORE = _flag("RL_EXPLORE")

GITHUB_CLIENT_ID = os.getenv("GITHUB_CLIENT_ID", "").strip()
GITHUB_ENABLED = bool(GITHUB_CLIENT_ID)
