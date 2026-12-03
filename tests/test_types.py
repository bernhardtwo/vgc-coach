from coach.facts import dex
from coach.facts.types import effectiveness


def test_double_super_effective() -> None:
    assert effectiveness("Water", ["Fire", "Ground"]).multiplier == 4


def test_dual_type_neutral() -> None:
    assert effectiveness("Ground", ["Dragon", "Ground"]).multiplier == 1


def test_type_immunity() -> None:
    result = effectiveness("Ground", ["Water", "Flying"])
    assert result.multiplier == 0
    assert result.immune


def test_ability_immunity() -> None:
    result = effectiveness("Ground", ["Steel"], defender_ability="Levitate")
    assert result.multiplier == 0
    assert result.immune


def test_thick_fat_halves_fire() -> None:
    assert (
        effectiveness("Fire", ["Grass"], defender_ability="Thick Fat").multiplier == 1
    )


def test_possible_abilities_are_per_forme() -> None:
    assert dex.possible_abilities("Latios") == ["Levitate"]
    assert len(dex.possible_abilities("Heatran")) == 2
    assert dex.possible_abilities("Mawile-Mega") == ["Huge Power"]
    assert dex.possible_abilities("Nadie") == []
