"""Pydantic contract for the coach report (Fase 4 output).

Deliberately concise. ``turn`` fields are plain ints so the Fase 5 eval can match
predicted misplays against labelled ones without parsing prose.
"""

from pydantic import BaseModel, Field


class KeyMoment(BaseModel):
    turn: int = Field(description="Turno del momento clave")
    summary: str = Field(description="Qué pasó y por qué importa, en una frase")


class Misplay(BaseModel):
    turn: int = Field(description="Turno donde ocurre el error")
    what_happened: str = Field(description="La jugada subóptima que hizo el jugador")
    better_line: str = Field(description="La línea alternativa que debió jugar")
    reasoning: str = Field(description="Por qué es mejor, según los hechos provistos")


class CoachReport(BaseModel):
    key_moments: list[KeyMoment]
    misplays: list[Misplay]
    takeaways: list[str] = Field(
        min_length=2, max_length=3, description="2-3 conclusiones accionables"
    )
