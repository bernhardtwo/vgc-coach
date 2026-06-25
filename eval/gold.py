"""Gold-label cases for the eval harness: schema and loader (JSON or YAML).

A case labels every real misplay in one replay (see metrics for why that matters).
Paths inside a case are resolved relative to the repo root (where you run the
harness).
"""

import json
from pathlib import Path

from pydantic import BaseModel, Field


class GoldMisplay(BaseModel):
    turn: int
    description: str


class GoldCase(BaseModel):
    name: str = ""  # set by the loader from the filename
    replay: str
    team: str | None = None
    misplays: list[GoldMisplay] = Field(default_factory=list)
    notes: str | None = None


def load_case(path: str | Path) -> GoldCase:
    path = Path(path)
    text = path.read_text(encoding="utf-8")
    if path.suffix in (".yaml", ".yml"):
        import yaml

        data = yaml.safe_load(text)
    else:
        data = json.loads(text)
    case = GoldCase.model_validate(data)
    case.name = path.stem
    return case


def load_cases(target: str | Path) -> list[GoldCase]:
    path = Path(target)
    if path.is_dir():
        files = sorted(
            p for p in path.iterdir() if p.suffix in (".json", ".yaml", ".yml")
        )
    else:
        files = [path]
    return [load_case(p) for p in files]
