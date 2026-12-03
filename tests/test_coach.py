import os

import pytest

from coach.analyze import (
    ActiveOut,
    AttackOut,
    ExpectedDamage,
    ObservedDamage,
    SideOut,
    SpeedEntry,
    TurnReport,
    TypeOut,
)
from coach.llm import coach as coach_mod
from coach.llm.schema import CoachReport

_GOOD = (
    '{"key_moments":[{"turn":1,"summary":"x"}],'
    '"misplays":[{"turn":2,"what_happened":"a","better_line":"b","reasoning":"c"}],'
    '"takeaways":["uno","dos"]}'
)
_RAW_DESC = "RAW_DESC_DO_NOT_LEAK vs. 0 HP / 0 SpD Archaludon: 72-85 (43.1%)"


class MockClient:
    """Records every call and replays canned responses in order."""

    def __init__(self, responses: list[str]) -> None:
        self.responses = list(responses)
        self.calls: list[dict] = []

    def complete(self, system: str, user: str, schema: dict) -> str:
        self.calls.append({"system": system, "user": user, "schema": schema})
        return self.responses.pop(0)


def _sample_reports() -> list[TurnReport]:
    side = SideOut(False, False, False, False, [])
    attack = AttackOut(
        attacker_pos="p2b",
        attacker="Garchomp",
        move="Shadow Ball",
        category="Special",
        target_pos="p1b",
        target="Archaludon",
        type=TypeOut("Ghost", 1.0, "neutral (x1)", []),
        expected=ExpectedDamage(72, 85, 36.5, 43.1, 197, True, "3HKO", _RAW_DESC),
        observed=ObservedDamage(
            {"cur": 197, "max": 197, "exact": True, "fainted": False},
            {"cur": 0, "max": 197, "exact": True, "fainted": True},
            197,
            100.0,
            197,
            True,
            "hp",
        ),
        assumptions=["EVs/naturaleza no revelados"],
        outcome=None,
    )
    turn = TurnReport(
        turn=1,
        label="turno 1",
        weather="rain",
        weather_raw="RainDance",
        terrain=None,
        trick_room=False,
        speed_trick_room=False,
        sides={"p1": side, "p2": side},
        actives=[
            ActiveOut(
                pos="p1b",
                species="Archaludon",
                hp=None,
                boosts={},
                status=None,
                item=None,
                item_source="ninguno",
                ability=None,
                ability_source="molde",
                nature=None,
                nature_source="molde",
                mega=None,
                spread_source="molde",
                spread_hypotheses=[],
                spread_trace=[],
                spread_read=None,
                fainted=False,
                illusion=False,
                ots_moves=[],
            )
        ],
        speed_order=[SpeedEntry("p2b", "Garchomp", 169, [])],
        attacks=[attack],
        notes=[],
    )
    return [turn]


def test_prompt_built_from_facts_without_raw_desc() -> None:
    client = MockClient([_GOOD])
    coach_mod.review(_sample_reports(), client)
    user = client.calls[0]["user"]
    assert "RAW_DESC_DO_NOT_LEAK" not in user  # raw @smogon desc never leaks
    assert "72-85" in user  # structured damage is present
    assert "Shadow Ball" in user
    assert "de 197 real" in user  # denominator is shown


def test_valid_json_parses_to_report() -> None:
    client = MockClient([_GOOD])
    report = coach_mod.review(_sample_reports(), client)
    assert isinstance(report, CoachReport)
    assert report.misplays[0].turn == 2
    assert len(report.takeaways) == 2


def test_bad_json_retries_once_then_succeeds() -> None:
    client = MockClient(["no soy json {", _GOOD])
    report = coach_mod.review(_sample_reports(), client)
    assert isinstance(report, CoachReport)
    assert len(client.calls) == 2
    assert "no fue válida" in client.calls[1]["user"]  # retry carries the error


def test_strips_code_fences_before_parsing() -> None:
    client = MockClient([f"```json\n{_GOOD}\n```"])
    report = coach_mod.review(_sample_reports(), client)
    assert isinstance(report, CoachReport)


def test_schema_passed_to_client() -> None:
    client = MockClient([_GOOD])
    coach_mod.review(_sample_reports(), client)
    props = client.calls[0]["schema"]["properties"]
    assert {"key_moments", "misplays", "takeaways"} <= props.keys()


def test_system_prompt_has_hard_rules_and_fewshot() -> None:
    s = coach_mod.SYSTEM
    for rule in ("IDIOMA", "NO INVENTAR", "ILUSIÓN", "NO RECITAR", "CONCISIÓN"):
        assert rule in s
    assert "español" in s
    assert '"what_happened"' in s  # a worked misplay example (few-shot)
    assert "Ilusión (Zoroark)" in s


def test_prompt_marks_identity_uncertain_without_naming_attacker() -> None:
    reports = _sample_reports()
    reports[0].attacks[0].identity_uncertain = True
    prompt = coach_mod.build_user_content(reports)
    assert "IDENTIDAD INCIERTA" in prompt


def test_ollama_base_url_normalizes_to_native() -> None:
    from coach.llm.client import OllamaClient

    # the documented /v1 default is routed to the native API (num_ctx + format)
    assert OllamaClient(base_url="http://x:11434/v1").base_url == "http://x:11434"
    assert OllamaClient(base_url="http://x:11434/").base_url == "http://x:11434"


@pytest.mark.ollama
@pytest.mark.skipif(
    not os.environ.get("COACH_OLLAMA_TEST"),
    reason="define COACH_OLLAMA_TEST para correr contra un Ollama real",
)
def test_real_ollama_end_to_end() -> None:
    from coach.llm.client import OllamaClient

    report = coach_mod.review(_sample_reports(), OllamaClient())
    assert isinstance(report, CoachReport)
