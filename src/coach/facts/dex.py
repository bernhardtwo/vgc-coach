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

_DATA = Path(__file__).resolve().parents[3] / "data"
_DEFAULT_PATH = _DATA / "dex-gen9.json"
_ABILITIES_PATH = _DATA / "abilities-gen9.json"
_ATTACKS_PATH = _DATA / "stab-attacks-gen9.json"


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


@functools.lru_cache(maxsize=1)
def _abilities() -> dict:
    path = Path(os.environ.get("COACH_ABILITIES_PATH", _ABILITIES_PATH))
    return json.loads(path.read_text(encoding="utf-8"))["abilities"]


def possible_abilities(forme: str) -> list[str]:
    """Every legal ability of that exact forme; a Mega never inherits its base's."""
    return list(_abilities().get(to_id(forme), []))


@functools.lru_cache(maxsize=1)
def _attacks() -> dict:
    path = Path(os.environ.get("COACH_ATTACKS_PATH", _ATTACKS_PATH))
    return json.loads(path.read_text(encoding="utf-8"))["attacks"]


def legal_stab_attacks(forme: str) -> list[str]:
    return list(_attacks().get(to_id(forme), []))


def ability_override(forme: str) -> str | None:
    """Showdown's ability when the one @smogon/calc carries is not legal there."""
    raw = _data()["species"].get(to_id(forme))
    legal = possible_abilities(forme)
    if raw is None or not legal or not raw["abilities"]:
        return None
    return None if raw["abilities"][0] in legal else legal[0]


def species_ids() -> list[str]:
    return list(_data()["species"])


def species(name: str) -> Species:
    raw = _data()["species"].get(to_id(name))
    if raw is None:
        raise KeyError(f"especie desconocida en el dex: {name}")
    return Species(
        name=raw["name"],
        types=raw["types"],
        base_stats=raw["baseStats"],
        abilities=possible_abilities(name) or raw["abilities"],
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
