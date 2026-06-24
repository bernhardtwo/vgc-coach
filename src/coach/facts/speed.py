"""Effective Speed and speed order on Gen 9 dex data (pure Python).

Honest-assumptions policy: when a Speed spread is unknown the default is maximum
investment (252 EV + boosting nature, 31 IV), configurable via SpeedAssumptions.
Every result carries the list of assumptions it relied on, so the coach never
states a false precision. Paradox abilities use the highest *base* stat as a
proxy for the booster's target (the real spread is unknown).
"""

from dataclasses import dataclass
from math import floor

from coach.facts import dex

_PLUS_SPE = {"timid", "hasty", "jolly", "naive"}
_MINUS_SPE = {"brave", "relaxed", "quiet", "sassy"}
_WEATHER_ABILITY = {
    "swiftswim": "rain",
    "chlorophyll": "sun",
    "sandrush": "sand",
    "slushrush": "snow",
}


@dataclass
class SpeedAssumptions:
    max_investment: bool = True


@dataclass
class SpeedSpec:
    species: str
    level: int = 50
    nature: str | None = None
    spe_ev: int | None = None
    spe_iv: int = 31
    item: str | None = None
    ability: str | None = None
    boost: int = 0
    status: str | None = None
    booster_energy: bool = False


@dataclass
class SpeedField:
    weather: str | None = None
    terrain: str | None = None
    tailwind: bool = False
    trick_room: bool = False


@dataclass
class SpeedValue:
    value: int
    assumptions: list[str]


@dataclass
class SpeedComparison:
    a: SpeedValue
    b: SpeedValue
    faster: str
    trick_room: bool
    assumptions: list[str]


def effective_speed(
    spec: SpeedSpec,
    field: SpeedField | None = None,
    assume: SpeedAssumptions | None = None,
) -> SpeedValue:
    field = field or SpeedField()
    assume = assume or SpeedAssumptions()
    notes: list[str] = []
    base = dex.species(spec.species).base_stats["spe"]

    ev = spec.spe_ev
    if ev is None:
        ev = 252 if assume.max_investment else 0
        notes.append(f"supuesto: {ev} EV en Velocidad")

    nature_mult = _nature_spe_mult(spec.nature)
    if spec.nature is None and assume.max_investment:
        nature_mult = 1.1
        notes.append("supuesto: naturaleza +Velocidad")

    stat = _calc_stat(base, spec.spe_iv, ev, spec.level, nature_mult)
    stat = _apply_boost(stat, spec.boost)
    stat = _apply_modifiers(stat, spec, field, notes)
    return SpeedValue(value=stat, assumptions=notes)


def outspeeds(
    a: SpeedSpec,
    b: SpeedSpec,
    field: SpeedField | None = None,
    assume: SpeedAssumptions | None = None,
) -> SpeedComparison:
    field = field or SpeedField()
    av = effective_speed(a, field, assume)
    bv = effective_speed(b, field, assume)

    if av.value == bv.value:
        faster = "tie"
    elif (av.value > bv.value) != field.trick_room:
        faster = "a"
    else:
        faster = "b"

    notes = [f"A {a.species}: {n}" for n in av.assumptions]
    notes += [f"B {b.species}: {n}" for n in bv.assumptions]
    if field.trick_room:
        notes.append("Trick Room activo: invierte el orden")
    return SpeedComparison(
        a=av, b=bv, faster=faster, trick_room=field.trick_room, assumptions=notes
    )


def _nature_spe_mult(nature: str | None) -> float:
    n = dex.to_id(nature) if nature else ""
    if n in _PLUS_SPE:
        return 1.1
    if n in _MINUS_SPE:
        return 0.9
    return 1.0


def _calc_stat(base: int, iv: int, ev: int, level: int, nature_mult: float) -> int:
    inner = floor((2 * base + iv + ev // 4) * level / 100) + 5
    return floor(inner * nature_mult)


def _apply_boost(stat: int, boost: int) -> int:
    if boost > 0:
        return floor(stat * (2 + boost) / 2)
    if boost < 0:
        return floor(stat * 2 / (2 - boost))
    return stat


def _apply_modifiers(
    stat: int, spec: SpeedSpec, field: SpeedField, notes: list[str]
) -> int:
    item = dex.to_id(spec.item) if spec.item else ""
    ability = dex.to_id(spec.ability) if spec.ability else ""

    if item == "choicescarf":
        stat = floor(stat * 1.5)
        notes.append("Choice Scarf: x1.5")

    if ability in _WEATHER_ABILITY and field.weather == _WEATHER_ABILITY[ability]:
        stat = floor(stat * 2)
        notes.append(f"{spec.ability}: x2 con {field.weather}")
    elif ability in ("protosynthesis", "quarkdrive") and _paradox_active(
        ability, spec, field
    ):
        if _speed_is_top(spec.species):
            stat = floor(stat * 1.5)
            notes.append(f"{spec.ability}: x1.5 (Velocidad como mejor stat base)")

    if field.tailwind:
        stat = floor(stat * 2)
        notes.append("Tailwind: x2")

    if spec.status and dex.to_id(spec.status) == "par":
        stat = floor(stat * 0.5)
        notes.append("Paralizado: x0.5")

    return stat


def _paradox_active(ability: str, spec: SpeedSpec, field: SpeedField) -> bool:
    if spec.booster_energy:
        return True
    if ability == "protosynthesis":
        return field.weather == "sun"
    return field.terrain == "electric"


def _speed_is_top(species: str) -> bool:
    bs = dex.species(species).base_stats
    return bs["spe"] >= max(bs["atk"], bs["def"], bs["spa"], bs["spd"])
