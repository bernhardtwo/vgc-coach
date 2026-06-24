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
