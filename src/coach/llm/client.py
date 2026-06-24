"""Swappable LLM client; the default impl talks to a local Ollama daemon.

The interface is a single provider-agnostic ``complete`` call, so swapping
providers means a new impl and nothing else. The Ollama impl uses the NATIVE
``/api/chat`` endpoint, not the OpenAI-compatible ``/v1`` one, because both
``num_ctx`` (without it Ollama silently truncates Gemma 4 to 4K and eats the
dump) and structured output via ``format`` are native-only options. A base URL
ending in ``/v1`` is normalized so the documented default still works.
"""

import json
import os
import urllib.error
import urllib.request
from typing import Protocol

_DEFAULT_BASE_URL = "http://localhost:11434"
_DEFAULT_MODEL = "gemma4:12b"


class LLMError(RuntimeError):
    """Actionable failure talking to the model (down, missing, bad response)."""


class LLMClient(Protocol):
    def complete(self, system: str, user: str, schema: dict) -> str:
        """Return the model's raw text response for the given prompts."""
        ...


class OllamaClient:
    def __init__(
        self,
        base_url: str | None = None,
        model: str | None = None,
        num_ctx: int = 32768,
        temperature: float = 0.2,
        timeout: float = 600,
        think: bool = False,
    ) -> None:
        raw = base_url or os.environ.get("OLLAMA_BASE_URL", _DEFAULT_BASE_URL)
        self.base_url = _normalize(raw)
        self.model = model or os.environ.get("COACH_MODEL", _DEFAULT_MODEL)
        self.num_ctx = num_ctx
        self.temperature = temperature
        self.timeout = timeout
        # Gemma 4 is a thinking model; the hidden reasoning is discarded (we read
        # `content`) and only adds latency, so it is off by default. Adherence is
        # enforced by the hard system rules, not the chain of thought.
        self.think = think

    def complete(self, system: str, user: str, schema: dict) -> str:
        body = {
            "model": self.model,
            "messages": [
                {"role": "system", "content": system},
                {"role": "user", "content": user},
            ],
            "format": schema,
            "think": self.think,
            "options": {"num_ctx": self.num_ctx, "temperature": self.temperature},
            "stream": False,
        }
        req = urllib.request.Request(
            f"{self.base_url}/api/chat",
            data=json.dumps(body).encode("utf-8"),
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=self.timeout) as resp:
                payload = json.loads(resp.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            raise _http_error(exc, self.model) from exc
        except urllib.error.URLError as exc:
            raise LLMError(
                f"no se pudo conectar a Ollama en {self.base_url}; "
                "¿está corriendo? Arráncalo con `ollama serve`."
            ) from exc
        return payload["message"]["content"]


def _normalize(url: str) -> str:
    url = url.rstrip("/")
    if url.endswith("/v1"):
        url = url[: -len("/v1")]
    return url


def _http_error(exc: urllib.error.HTTPError, model: str) -> LLMError:
    detail = ""
    try:
        detail = json.loads(exc.read().decode("utf-8")).get("error", "")
    except (ValueError, AttributeError):
        pass
    if exc.code == 404 or "not found" in detail.lower():
        return LLMError(
            f"el modelo '{model}' no está disponible; descárgalo con "
            f"`ollama pull {model}`."
        )
    return LLMError(f"Ollama respondió {exc.code}: {detail or exc.reason}")
