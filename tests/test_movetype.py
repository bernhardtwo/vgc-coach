import dataclasses
import json
import shutil
from pathlib import Path

import pytest

from coach.analyze import TurnReport, analyze
from coach.detectors import Settings, _Battle
from coach.facts import types
from coach.facts.damage import DamageCalculator, Pokemon
from coach.facts.movetype import move_type
from coach.ingest import load
from coach.llm.coach import build_user_content
from coach.parse import parse
from coach.state import reconstruct

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_CASES = json.loads((_FIXTURES / "move-types.json").read_text(encoding="utf-8"))
_RIVAL3 = _FIXTURES / "regmd-bernhardtwo-rival3.json"
_RIVAL1 = _FIXTURES / "regmd-bernhardtwo-rival1.html"
needs_node = pytest.mark.skipif(
    shutil.which("node") is None, reason="node no instalado"
)


@pytest.fixture(scope="module")
def calc():
    with DamageCalculator() as c:
        yield c


def rival3() -> dict:
    return json.loads(_RIVAL3.read_text(encoding="utf-8"))


def reports(log: str, calc: DamageCalculator, owner: str) -> list[TurnReport]:
    return analyze(parse(log), calc, None, owner)


@pytest.mark.parametrize("case", _CASES, ids=lambda c: f"{c['move']}-{c['type']}")
def test_shared_cases_with_the_panel(case: dict) -> None:
    given = {k: v for k, v in case.items() if k not in ("move", "base", "type")}
    reason = given.pop("reason", None)
    given["others"] = tuple(given.get("others", ()))
    got = move_type(case["move"], **given)
    assert (got.type, got.reason) == (case["type"], reason)


def test_moves_that_judge_the_chart_their_own_way() -> None:
    def mult(move: str, kind: str, *target: str) -> float:
        return types.effectiveness(kind, list(target), move=move).multiplier

    assert mult("Freeze-Dry", "Ice", "Water", "Ground") == 4
    assert mult("icebeam", "Ice", "Water") == 0.5
    assert mult("Flying Press", "Fighting", "Grass") == 2
    assert mult("Flying Press", "Fighting", "Ghost") == 0
    assert mult("struggle", "???", "Ghost") == 1


@needs_node
def test_weather_ball_in_rain_is_water_in_analyze_and_the_prompt(calc) -> None:
    out = reports(rival3()["log"], calc, "p1")
    (ball,) = [a for a in out[3].attacks if a.move == "Weather Ball"]
    assert (ball.type.move_type, ball.type.multiplier) == ("Water", 2)
    assert "clima lo vuelve Water" in ball.type.notes
    prompt = build_user_content(out)
    assert "Weather Ball -> p1a Heatran | Water ×2" in prompt
    assert "Normal ×0.5" not in prompt.split("Weather Ball")[1].split("\n")[0]


@needs_node
def test_hyper_voice_of_sylveon_is_fairy(calc) -> None:
    out = analyze(parse(load(str(_RIVAL1))), calc)
    hits = [a for r in out for a in r.attacks if a.move == "Hyper Voice"]
    assert hits and all(a.attacker == "Sylveon" for a in hits)
    assert {a.type.move_type for a in hits} == {"Fairy"}
    assert {a.target: a.type.multiplier for a in hits}["Heatran"] == 0.25
    assert "Hyper Voice -> p1b Heatran | Fairy ×0.25" in build_user_content(out)


@needs_node
def test_detectors_use_the_type_of_that_moment(calc) -> None:
    b = _Battle(rival3(), calc, Settings(), {})
    # T4 began in rain and T3 in sun
    assert b._effect("p2", "Charizard", "weatherball", "Heatran", 4) == 2
    assert b._effect("p2", "Charizard", "weatherball", "Heatran", 3) == 1
    assert b._effect("p1", "Sylveon", "hypervoice", "Charizard", 4) == 1
    assert b._effect("p1", "Tauros-Paldea-Aqua", "ragingbull", "Charizard", 4) == 2
    assert b._effect("p1", "Heatran", "protect", "Charizard", 4) is None


@needs_node
def test_a_change_the_calc_does_not_know_reaches_the_damage(calc) -> None:
    atk, ghost = Pokemon("Feraligatr-Mega", ability="Dragonize"), Pokemon("Gengar")
    kind = move_type("Return", ability="Dragonize")
    assert calc.calc(atk, ghost, "Return").max_damage == 0
    facts = calc.calc(atk, ghost, "Return", None, kind)
    assert facts.max_damage > 0
    assert facts.approximate == ["aproximado: habilidad Dragonize no modelada"]
    plain = move_type("Return", ability="Pixilate")
    assert not plain.forced  # the calc changes these by itself


def test_electrify_lasts_one_turn() -> None:
    log = "\n".join(
        [
            "|switch|p1a: Heliolisk|Heliolisk, L50|100/100",
            "|switch|p2a: Garchomp|Garchomp, L50|100/100",
            "|turn|1",
            "|move|p1a: Heliolisk|Electrify|p2a: Garchomp",
            "|-singleturn|p2a: Garchomp|move: Electrify",
            "|move|p2a: Garchomp|Earthquake|p1a: Heliolisk",
            "|turn|2",
            "|move|p2a: Garchomp|Earthquake|p1a: Heliolisk",
        ]
    )
    _, one, two = reconstruct(parse(log))
    assert one.moves[1].attacker_mon.electrified
    assert not two.moves[0].attacker_mon.electrified
    assert not any(m.electrified for m in two.board)
    assert dataclasses.asdict(move_type("Earthquake", electrified=True)) == {
        "type": "Electric",
        "reason": "Electrify",
        "forced": True,
    }
