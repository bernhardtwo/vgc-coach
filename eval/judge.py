"""Optional semantic layer: an LLM-as-judge for turn-matched pairs.

This is SECONDARY and noisy by design: one LLM judging another LLM's reasoning is
not a ground truth. The turn-level match in metrics.py is the backbone; this only
adds colour on whether the coach's stated reason lines up with the hand label. Run
it with a model DIFFERENT from the coach's (default gemma4:12b) to avoid a model
grading itself.
"""

from pydantic import BaseModel

from coach.llm.client import LLMClient

_SYSTEM = (
    "Eres un evaluador. Te doy la etiqueta humana de un error en una partida de "
    "Pokémon VGC y lo que un coach automático dijo del MISMO turno. Decide si "
    "señalan el MISMO error. Responde SOLO el JSON del schema {match, reason}, en "
    "español, sin texto extra."
)


class JudgeVerdict(BaseModel):
    match: bool
    reason: str


def judge_pair(client: LLMClient, gold_description: str, coach_misplay) -> bool:
    user = (
        f"Etiqueta humana: {gold_description}\n"
        f"Coach — qué pasó: {coach_misplay.what_happened}\n"
        f"Coach — mejor línea: {coach_misplay.better_line}\n"
        f"Coach — razón: {coach_misplay.reasoning}\n"
        "¿Señalan el mismo error?"
    )
    raw = client.complete(_SYSTEM, user, JudgeVerdict.model_json_schema())
    return JudgeVerdict.model_validate_json(_strip_fences(raw)).match


def _strip_fences(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        newline = t.find("\n")
        t = t[newline + 1 :] if newline != -1 else t[3:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()
