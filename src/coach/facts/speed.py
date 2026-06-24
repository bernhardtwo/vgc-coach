"""Effective Speed and speed order on Champions mechanics (pure Python).

Stats follow Champions (facts.stats): IV 31, level 50, Stat Points instead of
EVs. When a Speed spread is unknown the default is 32 SP (the cap); callers that
know the build (team file) pass the real SP and nature. Every result carries the
assumptions it relied on, so the coach never states a false precision. Paradox
abilities use the highest *base* stat as a proxy for the booster's target.
"""

from dataclasses import dataclass
from math import floor

from coach.facts import dex, stats

_WEATHER_ABILITY = {
    "swiftswim": "rain",
    "chlorophyll": "sun",
    "sandrush": "sand",
    "slushrush": "snow",
}


@dataclass
class SpeedSpec:
    species: str
    level: int = 50  # Champions is always L50; kept for API symmetry, unused
    nature: str | None = None
    spe_sp: int | None = None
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


def effective_speed(spec: SpeedSpec, field: SpeedField | None = None) -> SpeedValue:
    field = field or SpeedField()
    notes: list[str] = []
    base = dex.species(spec.species).base_stats["spe"]

    sp = spec.spe_sp
    if sp is None:
        sp = 32
        notes.append("supuesto: 32 SP en Velocidad")
    if spec.nature is None:
        notes.append("supuesto: naturaleza neutra en Velocidad")

    stat = stats.stat_value(base, sp, spec.nature, "spe")
    stat = _apply_boost(stat, spec.boost)
    stat = _apply_modifiers(stat, spec, field, notes)
    return SpeedValue(value=stat, assumptions=notes)


def outspeeds(
    a: SpeedSpec, b: SpeedSpec, field: SpeedField | None = None
) -> SpeedComparison:
    field = field or SpeedField()
    av = effective_speed(a, field)
    bv = effective_speed(b, field)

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
