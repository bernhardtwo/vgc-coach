import json
import shutil
from pathlib import Path

import pytest

from coach.analyze import RevealBook, _collect_reveals, analyze
from coach.detectors import Settings, _Battle
from coach.facts.damage import DamageCalculator
from coach.parse import parse

_RIVAL3 = Path(__file__).resolve().parent / "fixtures" / "regmd-bernhardtwo-rival3.json"
pytestmark = pytest.mark.skipif(
    shutil.which("node") is None, reason="node no instalado"
)


@pytest.fixture(scope="module")
def calc():
    with DamageCalculator() as c:
        yield c


@pytest.fixture(scope="module")
def record() -> dict:
    return json.loads(_RIVAL3.read_text(encoding="utf-8"))


def test_the_stone_beats_the_prior_before_and_after_the_mega(calc, record) -> None:
    out = analyze(parse(record["log"]), calc, None, "p1")
    seen = [
        (r.turn, a.species, a.item, a.item_source)
        for r in out
        for a in r.actives
        if a.species.startswith("Charizard")
    ]
    assert seen[0] == (0, "Charizard", "Charizardite Y", "revelado")
    assert (3, "Charizard-Mega-Y", "Charizardite Y", "revelado") in seen
    assert {s[2] for s in seen} == {"Charizardite Y"}
    (ball,) = [a for a in out[3].attacks if a.move == "Weather Ball"]
    assert (ball.expected.min_damage, ball.expected.max_damage) == (210, 248)


def test_a_decision_only_knows_the_stone_once_it_was_used(calc, record) -> None:
    b = _Battle(record, calc, Settings(), {})
    assert b._book(1).resolve("p2", "Charizard", "item", 1) is None
    assert b._book(2).resolve("p2", "Charizard", "item", 2) == "Charizardite Y"


def test_the_stone_is_filed_by_species_and_not_by_nickname() -> None:
    log = "|turn|1\n|-mega|p2a: Lizard|Charizard|Charizardite Y"
    book: RevealBook = _collect_reveals(parse(log))
    assert book.resolve("p2", "Charizard", "item", 1) == "Charizardite Y"
    assert parse(log).reveals["p2: Lizard"].item == "Charizardite Y"
