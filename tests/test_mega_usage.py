import json
import shutil
from pathlib import Path

import pytest

from coach import priors
from coach.analyze import analyze
from coach.detectors import Settings, _Battle
from coach.facts.damage import DamageCalculator
from coach.parse import parse

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_RIVAL3 = _FIXTURES / "regmd-bernhardtwo-rival3.json"
_USAGE = _FIXTURES / "usage-charizard.json"
_DATA = json.loads(_USAGE.read_text(encoding="utf-8"))["species"]


@pytest.fixture(autouse=True)
def _usage(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("COACH_USAGE_PATH", str(_USAGE))


def _wball(**known) -> float:
    return dict(priors.move_rates("Charizard", **known))["weatherball"]


def test_before_the_mega_base_and_both_megas_are_mixed_by_sets() -> None:
    def rate(e: dict) -> float:
        return next((m["pct"] for m in e["moves"] if m["name"] == "weatherball"), 0)

    total = sum(e["n"] for e in _DATA.values())
    expected = sum(rate(e) * e["n"] for e in _DATA.values()) / total / 100
    assert _wball() == pytest.approx(expected)
    prior = priors.get_prior("Charizard")
    assert prior.item == "charizarditey"
    assert prior.ability == "solarpower"  # Drought belongs to the Mega
    assert "Charizard-Mega-X 7%" in prior.source
    entry = priors.usage_entry("Charizard")
    assert sum(i["pct"] for i in entry["items"]) == pytest.approx(100, abs=1)
    assert entry["n"] == total


def test_a_seen_mega_or_its_stone_leaves_only_that_one() -> None:
    assert _wball(forme="Charizard-Mega-Y") == pytest.approx(0.968)
    assert _wball(items=["Charizardite Y"]) == pytest.approx(0.968)
    x = dict(priors.move_rates("Charizard", forme="Charizard-Mega-X"))
    assert x == {m["name"]: m["pct"] / 100 for m in _DATA["charizardmegax"]["moves"]}


def test_another_item_leaves_only_the_base() -> None:
    assert _wball(items=["Life Orb"]) == pytest.approx(0.534)


def test_mega_ids_do_not_catch_other_species() -> None:
    known = ["meganium", "meganiummega", "garchompmega", "garchompmegaz", "floettemega"]
    assert priors.mega_ids("Meganium", known) == ["meganiummega"]
    assert priors.mega_ids("Garchomp", known) == ["garchompmega", "garchompmegaz"]
    assert priors.mega_ids("Floette-Eternal", known) == ["floettemega"]
    assert priors.mega_ids("Mew", known) == []


@pytest.mark.skipif(shutil.which("node") is None, reason="node no instalado")
def test_detectors_and_analyze_follow_the_mega_of_the_battle() -> None:
    record = json.loads(_RIVAL3.read_text(encoding="utf-8"))
    with DamageCalculator() as calc:
        b = _Battle(record, calc, Settings(), {})
        assert b._rival_moves("Charizard", 1)["weatherball"][1] == pytest.approx(
            _wball(), abs=0.001
        )
        # after the Mega, by either name and before any move: that forme alone
        for name in ("Charizard-Mega-Y", "Charizard"):
            rates = {m: (s, p) for m, p, s in b._estimates(name, set(), 2)}
            assert rates["weatherball"] == ("usage", pytest.approx(0.968))
            assert "dragondance" not in rates
        out = analyze(parse(record["log"]), calc, None, "p1")
    zard = [a for r in out for a in r.actives if a.species.startswith("Charizard")]
    top = _DATA["charizardmegay"]["spreads"][0]
    for a in zard:  # the stone is known for the base forme too
        assert (a.spread_hypotheses[0].nature, a.spread_hypotheses[0].sp) == (
            top["nature"],
            top["sp"],
        )
