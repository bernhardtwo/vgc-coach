"""Python client for the Node @smogon/calc sidecar (node/calc.mjs).

Manages one long-lived Node process and turns a matchup into structured damage
facts. Unknown EV/nature/IV spreads are the caller's responsibility: this module
forwards exactly what it is given and never invents a spread.
"""

import atexit
import json
import os
import subprocess
from dataclasses import dataclass, field
from pathlib import Path

from coach.facts import dex
from coach.facts.movetype import MoveType

_NODE_DIR = Path(__file__).resolve().parents[3] / "node"


@dataclass
class Pokemon:
    species: str
    level: int = 50
    ability: str | None = None
    item: str | None = None
    nature: str | None = None
    evs: dict[str, int] | None = None
    ivs: dict[str, int] | None = None
    boosts: dict[str, int] | None = None
    status: str | None = None
    tera_type: str | None = None
    cur_hp: int | None = None
    max_hp: int | None = None  # known real maxHP; pins %/KO without inferring spread
    stats: dict[str, int] | None = None  # final Champions stats; pins all stats


@dataclass
class Field:
    weather: str | None = None
    terrain: str | None = None
    game_type: str = "Doubles"
    is_gravity: bool = False
    attacker_side: dict | None = None
    defender_side: dict | None = None


@dataclass
class DamageFacts:
    min_damage: int
    max_damage: int
    min_pct: float
    max_pct: float
    defender_max_hp: int
    max_hp_known: bool
    ko_text: str | None
    ko_chance: float | None
    ko_hits: int | None
    desc: str | None
    unmodeled: list[str] = field(default_factory=list)  # abilities the calc ignores

    @property
    def approximate(self) -> list[str]:
        return [f"aproximado: habilidad {a} no modelada" for a in self.unmodeled]


def _pokemon_json(p: Pokemon) -> dict:
    out: dict = {"species": p.species, "level": p.level}
    optional = {
        "ability": p.ability or dex.ability_override(p.species),
        "item": p.item,
        "nature": p.nature,
        "evs": p.evs,
        "ivs": p.ivs,
        "boosts": p.boosts,
        "status": p.status,
        "teraType": p.tera_type,
        "curHP": p.cur_hp,
    }
    out.update({k: v for k, v in optional.items() if v is not None})
    return out


def _field_json(f: Field) -> dict:
    out: dict = {"gameType": f.game_type, "isGravity": f.is_gravity}
    optional = {
        "weather": f.weather,
        "terrain": f.terrain,
        "attackerSide": f.attacker_side,
        "defenderSide": f.defender_side,
    }
    out.update({k: v for k, v in optional.items() if v is not None})
    return out


class DamageCalculator:
    def __init__(self, node_dir: Path | None = None) -> None:
        self._node_dir = node_dir or Path(os.environ.get("COACH_NODE_DIR", _NODE_DIR))
        self._proc: subprocess.Popen | None = None

    def _ensure(self) -> subprocess.Popen:
        if self._proc is None or self._proc.poll() is not None:
            try:
                self._proc = subprocess.Popen(
                    ["node", "calc.mjs"],
                    cwd=self._node_dir,
                    stdin=subprocess.PIPE,
                    stdout=subprocess.PIPE,
                    stderr=subprocess.PIPE,
                    text=True,
                )
            except FileNotFoundError as exc:
                raise RuntimeError(
                    "no se encontró 'node'; instala Node y corre `npm install` en node/"
                ) from exc
            atexit.register(self.close)
        return self._proc

    def calc(
        self,
        attacker: Pokemon,
        defender: Pokemon,
        move: str,
        field: Field | None = None,
        move_type: MoveType | None = None,
    ) -> DamageFacts:
        proc = self._ensure()
        request = {
            "op": "calc",
            "attacker": _pokemon_json(attacker),
            "defender": _pokemon_json(defender),
            "move": move,
            "field": _field_json(field or Field()),
        }
        if move_type is not None and move_type.forced:
            request["moveType"] = move_type.type
        if defender.max_hp is not None:
            request["defenderMaxHP"] = defender.max_hp
        if attacker.stats is not None:
            request["attackerStats"] = attacker.stats
        if defender.stats is not None:
            request["defenderStats"] = defender.stats
        proc.stdin.write(json.dumps(request) + "\n")
        proc.stdin.flush()
        line = proc.stdout.readline()
        if not line:
            # ponytail: stderr only read on failure; calc.mjs keeps it near-silent.
            err = proc.stderr.read() if proc.stderr else ""
            raise RuntimeError(f"el sidecar no respondió: {err.strip()}")
        response = json.loads(line)
        if not response.get("ok"):
            raise RuntimeError(f"el calc falló: {response.get('error')}")
        r = response["result"]
        return DamageFacts(
            min_damage=r["minDamage"],
            max_damage=r["maxDamage"],
            min_pct=r["minPct"],
            max_pct=r["maxPct"],
            defender_max_hp=r["defenderMaxHP"],
            max_hp_known=r.get("maxHPKnown", False),
            ko_text=r["koText"],
            ko_chance=r["koChance"],
            ko_hits=r["koHits"],
            desc=r["desc"],
            unmodeled=r["unmodeled"],
        )

    def close(self) -> None:
        if self._proc and self._proc.poll() is None:
            if self._proc.stdin:
                self._proc.stdin.close()
            self._proc.terminate()
            try:
                self._proc.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self._proc.kill()
        self._proc = None

    def __enter__(self) -> "DamageCalculator":
        return self

    def __exit__(self, *exc: object) -> None:
        self.close()


_shared: DamageCalculator | None = None


def calc(
    attacker: Pokemon,
    defender: Pokemon,
    move: str,
    field: Field | None = None,
    move_type: MoveType | None = None,
) -> DamageFacts:
    global _shared
    if _shared is None:
        _shared = DamageCalculator()
    return _shared.calc(attacker, defender, move, field, move_type)
