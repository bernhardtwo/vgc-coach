"""Champions stat calculation: Stat Points (SP) replace classic EV/IV.

Pokémon Champions changed stat building. Every Pokémon has IV 31 in all stats and
fights at level 50; investment is in Stat Points, where 1 SP = +1 to the stat at
level 50 — so 32 SP equals the old 252 EV cap exactly, with none of the cap's
off-by-one rounding (which matters for speed ties). 66 SP total, cap 32 per stat.
Natures (Stat Alignment) are unchanged; Serious is neutral. See ADR-0010.

This is the single source of truth for the formula; both speed.py and the damage
path (which feeds final stats to the @smogon/calc sidecar) compute through here.
"""

from dataclasses import dataclass
from math import floor

from coach.facts.dex import Species, to_id

STATS = ("hp", "atk", "def", "spa", "spd", "spe")

# nature id -> (boosted stat, lowered stat); neutral natures are simply absent.
_NATURES = {
    "lonely": ("atk", "def"),
    "brave": ("atk", "spe"),
    "adamant": ("atk", "spa"),
    "naughty": ("atk", "spd"),
    "bold": ("def", "atk"),
    "relaxed": ("def", "spe"),
    "impish": ("def", "spa"),
    "lax": ("def", "spd"),
    "timid": ("spe", "atk"),
    "hasty": ("spe", "def"),
    "jolly": ("spe", "spa"),
    "naive": ("spe", "spd"),
    "modest": ("spa", "atk"),
    "mild": ("spa", "def"),
    "quiet": ("spa", "spe"),
    "rash": ("spa", "spd"),
    "calm": ("spd", "atk"),
    "gentle": ("spd", "def"),
    "sassy": ("spd", "spe"),
    "careful": ("spd", "spa"),
}


@dataclass
class Spread:
    """A Champions build: stat points per stat plus nature/item/ability."""

    sp: dict[str, int]
    nature: str | None = None
    item: str | None = None
    ability: str | None = None


def nature_mult(nature: str | None, stat: str) -> float:
    pair = _NATURES.get(to_id(nature)) if nature else None
    if pair is None:
        return 1.0
    plus, minus = pair
    if stat == plus:
        return 1.1
    if stat == minus:
        return 0.9
    return 1.0


def stat_value(base: int, sp: int, nature: str | None, stat: str) -> int:
    inner = (2 * base + 31) // 2 + sp  # L50, IV 31, plus SP added directly
    if stat == "hp":
        return inner + 60
    return floor((inner + 5) * nature_mult(nature, stat))


def compute_stats(
    base_stats: dict[str, int], sp: dict[str, int], nature: str | None
) -> dict[str, int]:
    return {s: stat_value(base_stats[s], sp.get(s, 0), nature, s) for s in STATS}


def default_mold(species: Species) -> Spread:
    """Champions 32/32/2: 32 SP in the main offensive stat, 32 Spe, 2 HP, nature
    toward that offensive stat. The assumed build for a Pokémon with no data."""
    base = species.base_stats
    if base["atk"] >= base["spa"]:
        sp, nature = {"atk": 32, "spe": 32, "hp": 2}, "Adamant"
    else:
        sp, nature = {"spa": 32, "spe": 32, "hp": 2}, "Modest"
    ability = species.abilities[0] if species.abilities else None
    return Spread(sp=sp, nature=nature, item=None, ability=ability)
