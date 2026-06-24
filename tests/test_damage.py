import shutil
from pathlib import Path

import pytest

from coach.facts.damage import DamageCalculator, Field, Pokemon

_NODE_DIR = Path(__file__).resolve().parents[1] / "node"
pytestmark = [
    pytest.mark.node,
    pytest.mark.skipif(
        shutil.which("node") is None or not (_NODE_DIR / "node_modules").exists(),
        reason="sidecar Node no instalado (npm install en node/)",
    ),
]


@pytest.fixture(scope="module")
def calc():
    with DamageCalculator() as calculator:
        yield calculator


def test_known_2hko_singles(calc: DamageCalculator) -> None:
    facts = calc.calc(
        Pokemon("Garchomp", nature="Adamant", evs={"atk": 252}, item="Choice Band"),
        Pokemon("Garchomp", nature="Jolly", evs={"hp": 4, "spe": 252}),
        "Earthquake",
        Field(game_type="Singles"),
    )
    assert (facts.min_damage, facts.max_damage) == (147, 174)
    assert facts.ko_hits == 2


def test_spread_reduction_in_doubles(calc: DamageCalculator) -> None:
    facts = calc.calc(
        Pokemon("Garchomp", nature="Adamant", evs={"atk": 252}, item="Choice Band"),
        Pokemon("Garchomp", nature="Jolly", evs={"hp": 4, "spe": 252}),
        "Earthquake",
        Field(game_type="Doubles"),
    )
    assert (facts.min_damage, facts.max_damage) == (109, 130)


def test_immunity_zero_damage(calc: DamageCalculator) -> None:
    facts = calc.calc(Pokemon("Garchomp"), Pokemon("Pelipper"), "Earthquake")
    assert facts.max_damage == 0
    assert facts.ko_text is None


def test_known_maxhp_pins_denominator(calc: DamageCalculator) -> None:
    atk = Pokemon("Garchomp", nature="Adamant", evs={"atk": 252}, item="Choice Band")
    defender = dict(nature="Jolly", evs={"hp": 4, "spe": 252})
    base = calc.calc(atk, Pokemon("Garchomp", **defender), "Earthquake")
    pinned = calc.calc(atk, Pokemon("Garchomp", max_hp=250, **defender), "Earthquake")
    assert base.max_hp_known is False
    assert pinned.max_hp_known is True
    assert pinned.defender_max_hp == 250
    # the HP pin changes only the denominator, never the raw damage
    assert (pinned.min_damage, pinned.max_damage) == (base.min_damage, base.max_damage)
    assert pinned.min_pct == round(pinned.min_damage / 250 * 100, 1)


def test_spread_modifier_only_affects_spread_moves(calc: DamageCalculator) -> None:
    atk = Pokemon("Garchomp", nature="Adamant", evs={"atk": 252})
    defender = Pokemon("Garchomp", nature="Jolly", evs={"hp": 4, "spe": 252})
    eq_singles = calc.calc(atk, defender, "Earthquake", Field(game_type="Singles"))
    eq_doubles = calc.calc(atk, defender, "Earthquake", Field(game_type="Doubles"))
    assert 0.7 <= eq_doubles.max_damage / eq_singles.max_damage <= 0.78
    # single-target moves get no spread reduction in Doubles
    out_singles = calc.calc(atk, defender, "Outrage", Field(game_type="Singles"))
    out_doubles = calc.calc(atk, defender, "Outrage", Field(game_type="Doubles"))
    assert (out_doubles.min_damage, out_doubles.max_damage) == (
        out_singles.min_damage,
        out_singles.max_damage,
    )
