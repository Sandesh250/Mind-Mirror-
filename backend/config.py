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

# LLM provider — Nebius Token Factory (OpenAI-compatible API).
NEBIUS_API_KEY = os.getenv("NEBIUS_API_KEY", "").strip()
NEBIUS_BASE_URL = os.getenv(
    "NEBIUS_BASE_URL", "https://api.tokenfactory.nebius.com/v1/"
).strip()
NEBIUS_MODEL = os.getenv("NEBIUS_MODEL", "deepseek-ai/DeepSeek-V4-Pro").strip()
LLM_TIMEOUT_SEC = float(os.getenv("LLM_TIMEOUT_SEC", "20"))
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

LLM_ENABLED = bool(NEBIUS_API_KEY)
LLM_PROVIDER = "nebius"

# RL agent exploration. Off unless explicitly enabled: the agent always returns
# its best-known action. When on, it also learns about actions it did not take,
# so over time its reward function, not the decision matrix, shapes the policy.
RL_EXPLORE = os.getenv("RL_EXPLORE", "").strip().lower() in {"1", "true", "yes", "on"}

GITHUB_CLIENT_ID = os.getenv("GITHUB_CLIENT_ID", "").strip()
GITHUB_ENABLED = bool(GITHUB_CLIENT_ID)
