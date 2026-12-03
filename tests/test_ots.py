import json
from pathlib import Path

import pytest

from coach.analyze import analyze
from coach.facts.damage import DamageCalculator
from coach.ingest import load
from coach.parse import parse, parse_sheet
from coach.priors import distill

_ROOT = Path(__file__).resolve().parents[1]
_REPLAY = _ROOT / "tests" / "fixtures" / "regmd-bernhardtwo-rival1.html"


@pytest.fixture
def replay():
    return parse(load(str(_REPLAY)))


def _reports(replay):
    with DamageCalculator() as calc:
        return analyze(replay, calc)


def _active(reports, turn, pos):
    return next(a for a in reports[turn].actives if a.pos == pos)


def test_sheet_is_unpacked_per_pokemon(replay) -> None:
    assert [e.species for e in replay.sheets["p2"]] == [
        "Heatran",
        "Rillaboom",
        "Latias",
        "Sylveon",
        "Milotic",
        "Terrakion",
    ]
    rilla = replay.sheets["p2"][1]
    assert (rilla.item, rilla.ability, rilla.nature) == (
        "Assault Vest",
        "Grassy Surge",
        "Adamant",
    )
    assert "High Horsepower" in rilla.moves


def test_sheet_uses_species_over_nickname() -> None:
    entry = parse_sheet("Bob|Garchomp|LifeOrb|RoughSkin|Earthquake|Jolly||M|||50|")[0]
    assert (entry.species, entry.item) == ("Garchomp", "Life Orb")


def test_ots_fixes_fields_and_leaves_spread_assumed(replay, monkeypatch) -> None:
    monkeypatch.setenv("COACH_USAGE_PATH", "/no/such/usage.json")
    syl = _active(_reports(replay), 3, "p2a")
    assert (syl.item, syl.item_source) == ("Fairy Feather", "ots")
    assert (syl.ability, syl.ability_source) == ("Pixilate", "ots")
    assert (syl.nature, syl.nature_source) == ("Modest", "ots")
    assert syl.spread_source == "molde"
    assert syl.ots_moves == ["Hyper Voice", "Moonblast", "Quick Attack", "Protect"]


def test_ots_nature_filters_spread_hypotheses(replay, tmp_path, monkeypatch) -> None:
    chaos = {
        "data": {
            "Sylveon": {
                "Abilities": {"pixilate": 10},
                "Items": {"leftovers": 10},
                "Moves": {},
                "Spreads": {
                    "Calm:32/0/2/0/32/0": 6,
                    "Modest:2/0/0/32/0/32": 3,
                    "Modest:32/0/0/32/2/0": 1,
                },
            }
        }
    }
    path = tmp_path / "usage.json"
    path.write_text(json.dumps(distill(chaos, {})))
    monkeypatch.setenv("COACH_USAGE_PATH", str(path))
    syl = _active(_reports(replay), 3, "p2a")
    assert syl.spread_source == "prior"
    assert [(h.nature, h.weight) for h in syl.spread_hypotheses] == [
        ("Modest", 0.75),
        ("Modest", 0.25),
    ]
    assert syl.item == "Fairy Feather"


def test_pixilate_from_sheet_retypes_hyper_voice(replay) -> None:
    voice = next(a for a in _reports(replay)[3].attacks if a.move == "Hyper Voice")
    assert (voice.type.move_type, voice.type.multiplier) == ("Fairy", 0.25)
