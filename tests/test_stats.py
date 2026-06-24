from coach.facts import dex, stats


def test_32_sp_adds_exactly_32_not_31() -> None:
    base = dex.species("Garchomp").base_stats["spe"]
    at0 = stats.stat_value(base, 0, "Serious", "spe")
    at32 = stats.stat_value(base, 32, "Serious", "spe")
    assert at32 - at0 == 32


def test_32_sp_with_nature_matches_classic_max() -> None:
    base = dex.species("Garchomp").base_stats["spe"]
    assert stats.stat_value(base, 32, "Jolly", "spe") == 169


def test_hp_ignores_nature() -> None:
    base = dex.species("Garchomp").base_stats["hp"]
    assert stats.stat_value(base, 0, "Bold", "hp") == stats.stat_value(
        base, 0, "Timid", "hp"
    )


def test_default_mold_is_32_32_2_not_max_in_everything() -> None:
    mold = stats.default_mold(dex.species("Garchomp"))  # atk > spa
    assert mold.sp == {"atk": 32, "spe": 32, "hp": 2}
    assert sum(mold.sp.values()) == 66
    assert mold.nature == "Adamant"
    assert "def" not in mold.sp and "spd" not in mold.sp


def test_default_mold_special_attacker_uses_spa() -> None:
    mold = stats.default_mold(dex.species("Sinistcha"))  # spa > atk
    assert mold.sp == {"spa": 32, "spe": 32, "hp": 2}
    assert mold.nature == "Modest"
