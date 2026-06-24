"""Normalize any replay source into a single flat Showdown protocol string."""

import json
import re
import urllib.request
from pathlib import Path

_BATTLE_LOG_RE = re.compile(
    r'<script[^>]*class="battle-log-data"[^>]*>(.*?)</script>', re.DOTALL
)


def load(source: str) -> str:
    if source.startswith(("http://", "https://")):
        return _from_url(source)
    return _from_file(Path(source))


def _from_url(url: str) -> str:
    if not url.endswith((".json", ".log")):
        url = url.rstrip("/") + ".json"
    with urllib.request.urlopen(url) as resp:
        raw = resp.read().decode("utf-8")
    return json.loads(raw)["log"] if url.endswith(".json") else raw


def _from_file(path: Path) -> str:
    text = path.read_text(encoding="utf-8")
    suffix = path.suffix.lower()
    if suffix == ".log":
        return text
    if suffix == ".json":
        return json.loads(text)["log"]
    if suffix in (".html", ".htm") or "battle-log-data" in text:
        return _from_html(text)
    return text


def _from_html(text: str) -> str:
    match = _BATTLE_LOG_RE.search(text)
    if match is None:
        raise ValueError("no se encontró el bloque battle-log-data en el HTML")
    # ponytail: Showdown escapa '/' como '\/' para no cerrar el <script>; revertir.
    return match.group(1).replace("\\/", "/")
