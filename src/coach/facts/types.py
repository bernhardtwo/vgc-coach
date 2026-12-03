"""Gen 9 type effectiveness of a move against a defender.

The 18x18 chart is canonical and static, so it lives here as a sparse table
(entries equal to 1.0 omitted). Defender typing comes from the dex. Common
ability modifiers are applied only when the ability is passed in explicitly;
they are never assumed. Terastal is supported via `tera_type` but the Reg M-B
case base does not use it.
"""

from dataclasses import dataclass

from coach.facts import dex

_CHART: dict[str, dict[str, float]] = {
    "Normal": {"Rock": 0.5, "Ghost": 0, "Steel": 0.5},
    "Fire": {
        "Fire": 0.5,
        "Water": 0.5,
        "Grass": 2,
        "Ice": 2,
        "Bug": 2,
        "Rock": 0.5,
        "Dragon": 0.5,
        "Steel": 2,
    },
    "Water": {
        "Fire": 2,
        "Water": 0.5,
        "Grass": 0.5,
        "Ground": 2,
        "Rock": 2,
        "Dragon": 0.5,
    },
    "Electric": {
        "Water": 2,
        "Electric": 0.5,
        "Grass": 0.5,
        "Ground": 0,
        "Flying": 2,
        "Dragon": 0.5,
    },
    "Grass": {
        "Fire": 0.5,
        "Water": 2,
        "Grass": 0.5,
        "Poison": 0.5,
        "Ground": 2,
        "Flying": 0.5,
        "Bug": 0.5,
        "Rock": 2,
        "Dragon": 0.5,
        "Steel": 0.5,
    },
    "Ice": {
        "Fire": 0.5,
        "Water": 0.5,
        "Grass": 2,
        "Ice": 0.5,
        "Ground": 2,
        "Flying": 2,
        "Dragon": 2,
        "Steel": 0.5,
    },
    "Fighting": {
        "Normal": 2,
        "Ice": 2,
        "Poison": 0.5,
        "Flying": 0.5,
        "Psychic": 0.5,
        "Bug": 0.5,
        "Rock": 2,
        "Ghost": 0,
        "Dark": 2,
        "Steel": 2,
        "Fairy": 0.5,
    },
    "Poison": {
        "Grass": 2,
        "Poison": 0.5,
        "Ground": 0.5,
        "Rock": 0.5,
        "Ghost": 0.5,
        "Steel": 0,
        "Fairy": 2,
    },
    "Ground": {
        "Fire": 2,
        "Electric": 2,
        "Grass": 0.5,
        "Poison": 2,
        "Flying": 0,
        "Bug": 0.5,
        "Rock": 2,
        "Steel": 2,
    },
    "Flying": {
        "Electric": 0.5,
        "Grass": 2,
        "Fighting": 2,
        "Bug": 2,
        "Rock": 0.5,
        "Steel": 0.5,
    },
    "Psychic": {"Fighting": 2, "Poison": 2, "Psychic": 0.5, "Dark": 0, "Steel": 0.5},
    "Bug": {
        "Fire": 0.5,
        "Grass": 2,
        "Fighting": 0.5,
        "Poison": 0.5,
        "Flying": 0.5,
        "Psychic": 2,
        "Ghost": 0.5,
        "Dark": 2,
        "Steel": 0.5,
        "Fairy": 0.5,
    },
    "Rock": {
        "Fire": 2,
        "Ice": 2,
        "Fighting": 0.5,
        "Ground": 0.5,
        "Flying": 2,
        "Bug": 2,
        "Steel": 0.5,
    },
    "Ghost": {"Normal": 0, "Psychic": 2, "Ghost": 2, "Dark": 0.5},
    "Dragon": {"Dragon": 2, "Steel": 0.5, "Fairy": 0},
    "Dark": {"Fighting": 0.5, "Psychic": 2, "Ghost": 2, "Dark": 0.5, "Fairy": 0.5},
    "Steel": {
        "Fire": 0.5,
        "Water": 0.5,
        "Electric": 0.5,
        "Ice": 2,
        "Rock": 2,
        "Steel": 0.5,
        "Fairy": 2,
    },
    "Fairy": {
        "Fire": 0.5,
        "Fighting": 2,
        "Poison": 0.5,
        "Dragon": 2,
        "Dark": 2,
        "Steel": 0.5,
    },
}

_IMMUNITY_ABILITY = {
    "levitate": "Ground",
    "flashfire": "Fire",
    "waterabsorb": "Water",
    "voltabsorb": "Electric",
    "stormdrain": "Water",
    "lightningrod": "Electric",
    "sapsipper": "Grass",
    "dryskin": "Water",
    "eartheater": "Ground",
    "motordrive": "Electric",
    "wellbakedbody": "Fire",
}


@dataclass
class TypeFacts:
    multiplier: float
    label: str
    immune: bool
    notes: list[str]


def effectiveness(
    move_type: str,
    defender_types: list[str],
    *,
    defender_ability: str | None = None,
    tera_type: str | None = None,
    move: str | None = None,
) -> TypeFacts:
    """`move_type` comes from movetype.move_type; `move` only matters for those that
    judge the chart their own way (Freeze-Dry, Flying Press)."""
    notes: list[str] = []
    types = [tera_type] if tera_type else list(defender_types)
    if tera_type:
        notes.append(f"Tera {tera_type}: tipos defensivos reemplazados")

    mult, mid = 1.0, dex.to_id(move or "")
    for t in types:
        one = _CHART.get(move_type, {}).get(t, 1.0)
        if mid == "freezedry" and t == "Water":
            one = 2.0
        if mid == "flyingpress":
            one *= _CHART["Flying"].get(t, 1.0)
        mult *= one

    ability = dex.to_id(defender_ability) if defender_ability else ""
    mult = _apply_ability(mult, move_type, ability, notes)

    return TypeFacts(multiplier=mult, label=_label(mult), immune=mult == 0, notes=notes)


def _apply_ability(
    mult: float, move_type: str, ability: str, notes: list[str]
) -> float:
    if _IMMUNITY_ABILITY.get(ability) == move_type:
        notes.append(f"{ability}: inmune a {move_type}")
        return 0.0
    if ability == "dryskin" and move_type == "Fire":
        notes.append("Dry Skin: +25% de daño de Fuego")
        return mult * 1.25
    if ability == "thickfat" and move_type in ("Fire", "Ice"):
        notes.append("Thick Fat: -50% de Fuego/Hielo")
        return mult * 0.5
    if ability == "wonderguard" and mult <= 1.0:
        notes.append("Wonder Guard: solo le entran ataques supereficaces")
        return 0.0
    return mult


def _label(mult: float) -> str:
    if mult == 0:
        return "inmune (x0)"
    if mult >= 2:
        return f"supereficaz (x{mult:g})"
    if mult <= 0.5:
        return f"poco eficaz (x{mult:g})"
    return f"neutral (x{mult:g})"
