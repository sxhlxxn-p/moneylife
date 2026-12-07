"""Local LLM settings without overriding deployment env."""

import os
from pathlib import Path

from dotenv import dotenv_values

PROVIDER_KEYS = {"openai": "OPENAI_API_KEY", "gemini": "GEMINI_API_KEY"}
LLM_KEYS = ("LLM_PROVIDER", "LLM_MODEL", *PROVIDER_KEYS.values())
ENV_FILE = Path(__file__).resolve().parents[1] / ".env"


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
    missing = [key for key in (key_name, "LLM_MODEL") if not os.getenv(key, "").strip()]
    supported = provider in PROVIDER_KEYS
    return {
        "configured": not missing and supported,
        "missing": missing,
        "providerSupported": supported,
        "keyPresent": key_name not in missing,
        "modelPresent": bool(os.getenv("LLM_MODEL", "").strip()),
    }
