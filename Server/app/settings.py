"""Local LLM settings without overriding deployment env."""

import os
from pathlib import Path

from dotenv import dotenv_values

PROVIDER_KEYS = {"openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY"}
LLM_KEYS = ("LLM_PROVIDER", "LLM_MODEL", *PROVIDER_KEYS.values(), "OLLAMA_BASE_URL")
ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


def allowed_origins() -> list[str]:
    raw = os.getenv("CLIENT_ORIGIN", "http://localhost:5173")
    origins = [item.strip().rstrip("/") for item in raw.split(",") if item.strip()]
    return origins or ["http://localhost:5173"]


def load_llm_settings(path: Path = ENV_FILE):
    if not path.is_file():
        return
    values = dotenv_values(path, interpolate=False)
    for key in LLM_KEYS:
        if key not in os.environ and isinstance(values.get(key), str):
            os.environ[key] = values[key]


def configuration_status():
    provider = os.getenv("LLM_PROVIDER", "openai")
    key_name = PROVIDER_KEYS.get(provider, "OPENAI_API_KEY")
    required = ("LLM_MODEL",) if provider == "ollama" else (key_name, "LLM_MODEL")
    missing = [key for key in required if not os.getenv(key, "").strip()]
    supported = provider in PROVIDER_KEYS or provider == "ollama"
    return {
        "configured": not missing and supported,
        "missing": missing,
        "providerSupported": supported,
        "keyPresent": bool(os.getenv(key_name, "").strip()),
        "modelPresent": bool(os.getenv("LLM_MODEL", "").strip()),
    }
