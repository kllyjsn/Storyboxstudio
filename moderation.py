import json
import os
import re
import unicodedata
from pathlib import Path
from time import monotonic
from urllib.parse import urlsplit

import requests


POLICY = json.loads(Path(__file__).with_name("moderation-policy.json").read_text(encoding="utf-8"))
BLOCKLIST = [re.compile(pattern, re.IGNORECASE) for pattern in POLICY["patterns"]]
BLOCKLIST.extend(re.compile(pattern) for pattern in POLICY["caseSensitivePatterns"])
MODERATION_TIMEOUT = 5


def text_fields(*values):
    pending = list(reversed(values))
    while pending:
        value = pending.pop()
        if isinstance(value, str):
            yield value
        elif isinstance(value, dict):
            pending.extend(reversed(value.values()))
        elif isinstance(value, list):
            pending.extend(reversed(value))


def moderation_credentials() -> tuple[str, str] | None:
    url = os.environ.get("MODERATION_URL", "").strip()
    key = os.environ.get("MODERATION_API_KEY", "").strip()
    try:
        endpoint = urlsplit(url)
        port = endpoint.port
    except ValueError:
        return None
    if not key or endpoint.scheme != "https" or not endpoint.hostname or port == 0 or any(
        (endpoint.username, endpoint.password, endpoint.query, endpoint.fragment)
    ) or any(character.isspace() for character in url):
        return None
    return url, key


def moderation_configured() -> bool:
    return moderation_credentials() is not None


def run_moderation_provider(text: str, *, stage: str) -> bool:
    credentials = moderation_credentials()
    if credentials is None:
        raise ValueError("Moderation service not configured.")
    url, key = credentials
    deadline = monotonic() + MODERATION_TIMEOUT
    response = requests.post(
        url,
        headers={"Authorization": f"Bearer {key}"},
        json={"text": text, "stage": stage},
        timeout=MODERATION_TIMEOUT,
        allow_redirects=False,
    )
    if monotonic() > deadline:
        raise requests.Timeout("Moderation verdict arrived too late.")
    if not 200 <= response.status_code < 300:
        raise ValueError("Moderation service unavailable.")
    verdict = response.json()
    if not isinstance(verdict, dict) or not isinstance(verdict.get("allowed"), bool):
        raise ValueError("Invalid moderation verdict.")
    return verdict["allowed"]


def moderate(*values, stage: str):
    fields = [
        re.sub(r"\s+", " ", unicodedata.normalize("NFKC", field)).strip()
        for field in text_fields(*values)
    ]
    if any(pattern.search(field) for field in fields for pattern in BLOCKLIST):
        return {"code": "moderation_blocked", "error": POLICY["blocked"]}, 422
    try:
        allowed = run_moderation_provider("\n\n".join(dict.fromkeys(filter(None, fields))), stage=stage)
        if not isinstance(allowed, bool):
            raise ValueError("Invalid moderation verdict.")
    except Exception:
        return {"code": "moderation_unavailable", "error": POLICY["unavailable"]}, 503
    if not allowed:
        return {"code": "moderation_blocked", "error": POLICY["blocked"]}, 422
    return None
