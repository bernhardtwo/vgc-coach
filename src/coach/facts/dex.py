"""Read-only access to the Gen 9 dex dumped by node/export-dex.mjs.

Single source of truth: the JSON is generated from the same @pkmn data that
@smogon/calc uses, so the pure-Python fact modules never keep a second pokedex.
Regenerate with `npm run export-dex` in node/.
"""

import functools
import json
import os
import re
from dataclasses import dataclass
from pathlib import Path

_DEFAULT_PATH = Path(__file__).resolve().parents[3] / "data" / "dex-gen9.json"


@dataclass
class Species:
    name: str
    types: list[str]
    base_stats: dict[str, int]
    abilities: list[str]


@dataclass
class MoveData:
    name: str
    type: str
    category: str
    bp: int
    priority: int = 0


def to_id(name: str) -> str:
    """Match @pkmn's `toID`: lowercase, drop everything outside `[a-z0-9]`."""
    return re.sub(r"[^a-z0-9]", "", name.lower())


@functools.lru_cache(maxsize=1)
def _data() -> dict:
    path = Path(os.environ.get("COACH_DEX_PATH", _DEFAULT_PATH))
    return json.loads(path.read_text(encoding="utf-8"))


def species(name: str) -> Species:
    raw = _data()["species"].get(to_id(name))
    if raw is None:
        raise KeyError(f"especie desconocida en el dex: {name}")
    return Species(
        name=raw["name"],
        types=raw["types"],
        base_stats=raw["baseStats"],
        abilities=raw["abilities"],
    )


def move(name: str) -> MoveData:
    raw = _data()["moves"].get(to_id(name))
    if raw is None:
        raise KeyError(f"movimiento desconocido en el dex: {name}")
    return MoveData(
        name=raw["name"],
        type=raw["type"],
        category=raw["category"],
        bp=raw["bp"],
        priority=raw.get("priority", 0),
    )
