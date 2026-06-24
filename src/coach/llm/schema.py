"""Pydantic contract for the coach report (Fase 4 output).

Deliberately concise: the string fields are length-bounded to force one sentence
each (the model is told the same in the prompt). ``turn`` fields stay plain ints
so the Fase 5 eval can match predicted misplays against labelled ones.
"""

from typing import Annotated

from pydantic import BaseModel, Field

_Sentence = Annotated[str, Field(max_length=200)]


class KeyMoment(BaseModel):
    turn: int = Field(description="Turno del momento clave")
    summary: _Sentence = Field(description="Qué pasó y por qué importa, en una frase")


class Misplay(BaseModel):
    turn: int = Field(description="Turno donde ocurre el error")
    what_happened: _Sentence = Field(description="La jugada subóptima, en una frase")
    better_line: _Sentence = Field(description="La línea alternativa, en una frase")
    reasoning: _Sentence = Field(description="Por qué es mejor, anclado a los hechos")


class CoachReport(BaseModel):
    key_moments: list[KeyMoment]
    misplays: list[Misplay]
    takeaways: list[_Sentence] = Field(
        min_length=2, max_length=3, description="2-3 conclusiones accionables"
    )
