"""The type a move really has when it is used. Every consumer asks here.

Covers what is legal in Champions. The panel has the same function in
extension/lib/types.js; tests/fixtures/move-types.json holds both to one answer.
"""

from dataclasses import dataclass

from coach.facts import dex
from coach.facts.dex import to_id

ATE = {
    "aerilate": "Flying",
    "dragonize": "Dragon",
    "galvanize": "Electric",
    "pixilate": "Fairy",
    "refrigerate": "Ice",
}
NO_WEATHER = {"cloudnine", "airlock"}
_WEATHER = {
    "Fire": {"sun", "sunnyday", "desolateland", "harshsunshine"},
    "Water": {"rain", "raindance", "primordialsea", "heavyrain"},
    "Rock": {"sand", "sandstorm"},
    "Ice": {"snow", "snowscape", "hail"},
}
_TERRAIN = {
    "electric": "Electric",
    "grassy": "Grass",
    "misty": "Fairy",
    "psychic": "Psychic",
}
_RAGING_BULL = {
    "taurospaldeacombat": "Fighting",
    "taurospaldeablaze": "Fire",
    "taurospaldeaaqua": "Water",
}
# abilities leave these alone
_FIXED = {"weatherball", "terrainpulse", "struggle"}
SOUND = {
    "alluringvoice",
    "boomburst",
    "bugbuzz",
    "clangingscales",
    "disarmingvoice",
    "echoedvoice",
    "eeriespell",
    "hypervoice",
    "overdrive",
    "psychicnoise",
    "relicsong",
    "round",
    "snarl",
    "snore",
    "sparklingaria",
    "torchsong",
    "uproar",
}


@dataclass(frozen=True)
class MoveType:
    type: str
    reason: str | None = None  # what changed it, None when it keeps its own
    forced: bool = False  # the pinned calc does not know this change


def move_type(
    move: str,
    *,
    species: str | None = None,
    types: list[str] | tuple[str, ...] = (),
    ability: str | None = None,
    item: str | None = None,
    weather: str | None = None,
    terrain: str | None = None,
    electrified: bool = False,
    others: tuple[str | None, ...] = (),
) -> MoveType:
    """KeyError for a move out of the dex. `types`, `ability` and `item` are the
    user's; `others` are the abilities of the rest of the field."""
    md, mid, aid, iid = (
        dex.move(move),
        to_id(move),
        to_id(ability or ""),
        to_id(item or ""),
    )
    out = MoveType(md.type)
    if mid == "struggle":
        out = MoveType("???", "Struggle")
    elif mid == "weatherball":
        off = NO_WEATHER & {aid, *(to_id(a or "") for a in others)}
        now = "" if off else to_id(weather or "")
        sky = next((t for t, ids in _WEATHER.items() if now in ids), None)
        if aid == "megasol":
            out = MoveType("Fire", "Mega Sol", forced=True)
        elif sky and not (iid == "utilityumbrella" and sky in ("Fire", "Water")):
            out = MoveType(sky, "clima")
    elif mid == "terrainpulse":
        ground = _TERRAIN.get(to_id(terrain or "").removesuffix("terrain"))
        flying = "Flying" in types or aid == "levitate" or iid == "airballoon"
        if ground and (iid == "ironball" or not flying):
            out = MoveType(ground, "terreno")
    elif mid == "ragingbull" and to_id(species or "") in _RAGING_BULL:
        out = MoveType(_RAGING_BULL[to_id(species)], "forma")
    elif mid == "aurawheel" and to_id(species or "") == "morpekohangry":
        out = MoveType("Dark", "forma")

    if mid not in _FIXED:
        if aid == "normalize":
            if out.type != "Normal":
                out = MoveType("Normal", ability)
        elif aid == "liquidvoice" and mid in SOUND:
            if out.type != "Water":
                out = MoveType("Water", ability)
        elif aid in ATE and out.type == "Normal":
            out = MoveType(ATE[aid], ability, forced=aid == "dragonize")
    if electrified and mid != "struggle":
        out = MoveType("Electric", "Electrify", forced=True)
    return out
