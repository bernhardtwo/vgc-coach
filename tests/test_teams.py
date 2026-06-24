from coach.facts.teams import parse_team

_EXPORT = """Garchomp @ Life Orb
Ability: Rough Skin
Level: 50
Tera Type: Steel
EVs: 2 HP / 32 Atk / 32 Spe
Adamant Nature
- Earthquake
- Stone Edge

Chompy (Basculegion) (M) @ Mystic Water
Ability: Adaptability
EVs: 4 HP / 30 Atk / 32 Spe
Adamant Nature
- Wave Crash
"""


def test_parses_item_ability_nature_and_sp() -> None:
    chomp = parse_team(_EXPORT)["garchomp"]
    assert chomp.spread.item == "Life Orb"
    assert chomp.spread.ability == "Rough Skin"
    assert chomp.spread.nature == "Adamant"
    assert chomp.spread.sp == {"hp": 2, "atk": 32, "spe": 32}


def test_evs_line_is_treated_as_sp_summing_to_66() -> None:
    chomp = parse_team(_EXPORT)["garchomp"]
    assert sum(chomp.spread.sp.values()) == 66  # SP budget, not 508 EVs


def test_handles_nickname_and_gender() -> None:
    team = parse_team(_EXPORT)
    assert "basculegion" in team  # species, not the nickname
    assert team["basculegion"].spread.sp == {"hp": 4, "atk": 30, "spe": 32}
