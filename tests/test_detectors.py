import json
from pathlib import Path

import pytest

from coach import report
from coach.detectors import (
    SeenSets,
    Settings,
    _Battle,
    conditional_moves,
    detect,
    smooth_moves,
)
from coach.facts.damage import DamageCalculator
from coach.ingest import load

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_USAGE = {
    "meta": {"note": "test"},
    "species": {
        "indeedeef": {
            "name": "Indeedee-F",
            "spreads": [{"nature": "Bold", "sp": {"hp": 32, "def": 32}, "pct": 50}],
            "moves": [
                {"name": "followme", "pct": 99.6},
                {"name": "helpinghand", "pct": 87.7},
                {"name": "psychic", "pct": 86.3},
                {"name": "trickroom", "pct": 53.6},
            ],
        },
        "archaludon": {
            "name": "Archaludon",
            "n": 100,
            "spreads": [{"nature": "Modest", "sp": {"spa": 32}, "pct": 50}],
            "moves": [{"name": "flashcannon", "pct": 40}],
        },
        "sneasler": {
            "name": "Sneasler",
            "spreads": [{"nature": "Adamant", "sp": {"atk": 32}, "pct": 50}],
            "moves": [
                {"name": "closecombat", "pct": 99.9},
                {"name": "fakeout", "pct": 50.4},
            ],
        },
    },
}
# my private data of that game, copied by hand: the fixture does not carry it
_ME = {
    "Latias": (
        175,
        (145, 110, 117, 150, 144),
        "latiasite",
        "levitate",
        "dragondance dragonclaw zenheadbutt protect",
    ),
    "Sinistcha": (
        178,
        (72, 158, 141, 116, 90),
        "sitrusberry",
        "hospitality",
        "matchagotcha ragepowder strengthsap protect",
    ),
    "Incineroar": (
        202,
        (135, 126, 90, 140, 80),
        "leftovers",
        "intimidate",
        "fakeout darkestlariat willowisp partingshot",
    ),
    "Heatran": (
        176,
        (99, 126, 200, 126, 121),
        "choicespecs",
        "flashfire",
        "heatwave earthpower flashcannon overheat",
    ),
}


@pytest.fixture(scope="module")
def calc():
    with DamageCalculator() as c:
        yield c


@pytest.fixture(autouse=True)
def usage(tmp_path, monkeypatch):
    path = tmp_path / "usage.json"
    path.write_text(json.dumps(_USAGE))
    monkeypatch.setenv("COACH_USAGE_PATH", str(path))


def rival2(**changes) -> dict:
    path = _FIXTURES / "regmd-bernhardtwo-rival2.json"
    record = json.loads(path.read_text(encoding="utf-8"))
    pokemon = [
        {
            "details": f"{name}, L50",
            "condition": f"{hp}/{hp}",
            "stats": dict(zip(("atk", "def", "spa", "spd", "spe"), st, strict=True)),
            "item": changes.get(name, item),
            "baseAbility": ability,
            "moves": moves.split(),
        }
        for name, (hp, st, item, ability, moves) in _ME.items()
    ]
    return {**record, "request": {"preview": {"side": {"pokemon": pokemon}}}}


def rival1() -> dict:
    log = load(str(_FIXTURES / "regmd-bernhardtwo-rival1.html"))
    return {"id": "f1", "mySide": "p1", "log": log}


def synthetic(body: str, preview: str = "|poke|p2|Garchomp, L50|") -> dict:
    head = f"""|player|p1|me
|player|p2|foe
|poke|p1|Amoonguss, L50|
|poke|p1|Incineroar, L50|
{preview}
|start
|switch|p1a: Amoonguss|Amoonguss, L50|220/220
|switch|p1b: Incineroar|Incineroar, L50|202/202
|switch|p2a: Garchomp|Garchomp, L50|100/100
|switch|p2b: Talonflame|Talonflame, L50|100/100
|turn|1
"""
    return {"id": "s", "mySide": "p1", "log": head + body}


def rows(found, detector: str) -> list[tuple]:
    return [
        (f.turn, f.kind, f.species, f.rival)
        for f in found.findings
        if f.detector == detector
    ]


def test_priority_in_psychic_terrain(calc) -> None:
    found = detect(rival2(), calc)
    assert rows(found, "prioridad_en_psychic_terrain") == [
        (3, "terreno puesto ese turno", "Incineroar", "Indeedee-F"),
        (5, "terreno ya activo", "Incineroar", "Heatran"),
    ]
    assert not rows(detect(rival1(), calc), "prioridad_en_psychic_terrain")


def test_choice_lock_origin_uses_and_turn_without_acting(calc) -> None:
    found = detect(rival2(), calc)
    assert rows(found, "bloqueo_choice") == [
        (5, "origen", "Heatran", "Latios"),
        (8, "uso bloqueado", "Heatran", "Latios-Mega"),
        (9, "uso bloqueado", "Heatran", "Latios-Mega"),
        (10, "bloqueado sin actuar", "Heatran", "Latios-Mega"),
    ]
    origin = next(f for f in found.findings if f.kind == "origen")
    assert origin.evidence["consecuencias"] == [8, 9, 10]


def test_no_lock_without_a_choice_item(calc) -> None:
    assert not rows(detect(rival2(Heatran="leftovers"), calc), "bloqueo_choice")


@pytest.mark.parametrize("seen", [True, False])
def test_lock_origin_needs_the_immune_rival_to_be_visible(calc, seen) -> None:
    preview = "|poke|p2|Garchomp, L50|"
    if seen:
        preview += "\n|poke|p2|Corviknight, L50|"
    record = synthetic(
        """|move|p1b: Incineroar|Earthquake|p2a: Garchomp
|turn|2
|switch|p2a: Corviknight|Corviknight, L50|100/100
|switch|p2b: Gyarados|Gyarados, L50|100/100
|turn|3
|move|p1b: Incineroar|Earthquake|p2a: Corviknight
|-immune|p2a: Corviknight
|turn|4
|switch|p1b: Heatran|Heatran, L50|176/176
""".replace("Talonflame", "Gyarados"),
        preview,
    )
    record["log"] = record["log"].replace("Talonflame", "Krookodile")
    record["request"] = {
        "preview": {
            "side": {
                "pokemon": [
                    {
                        "details": "Incineroar, L50",
                        "condition": "202/202",
                        "item": "choiceband",
                        "moves": ["earthquake"],
                    }
                ]
            }
        }
    }
    got = [r[:2] for r in rows(detect(record, calc), "bloqueo_choice")]
    # switching out on T4 ends the lock without a finding
    assert got == [(1, "origen")] * seen + [(3, "uso bloqueado")]


def test_setup_lead_against_visible_fake_out(calc) -> None:
    for record, rival, source in (
        (rival2(), "Sneasler", "usage"),
        (rival1(), "Rillaboom", "ots"),
    ):
        found = detect(record, calc)
        name = "lead_setup_contra_fake_out"
        assert rows(found, name) == [(1, "Fake Out en su lead", "Latias", rival)]
        finding = next(f for f in found.findings if f.detector == name)
        assert finding.evidence == {"fuentes": {rival: source}, "flinch": True}
    strict = detect(rival2(), calc, Settings(likely=0.6))
    # under that threshold it was only known because it was used later
    assert [f.retrospective for f in strict.findings if f.detector == name] == [True]


def test_stayed_in_ko_range_counts_probable_helping_hand(calc) -> None:
    found = detect(rival2(), calc)
    (case,) = [f for f in found.findings if f.detector == "quedarse_en_rango_de_ko"]
    assert (case.turn, case.species, case.rival) == (4, "Latias", "Heatran")
    threat = case.evidence["amenaza"]
    assert threat["mov"] == "Flash Cannon"
    assert threat["helping_hand"] == "usage"
    # Heatran had shown nothing and has no usage: its common Steel attack counts
    assert (threat["base"], threat["p"]) == ("STAB inferido", 0.4)
    assert not case.retrospective
    (answer,) = case.evidence["cambios"]
    assert (answer["especie"], answer["mov"]) == ("Heatran", "Earth Power")
    assert (answer["eficacia"], answer["peor_stab"]) == (4, 0.25)


def test_weak_attack_threshold_is_separate_and_configurable(calc) -> None:
    name = "quedarse_con_dano_insuficiente"
    assert not rows(detect(rival2(), calc), name)
    loose = detect(rival2(), calc, Settings(weak_pct=40))
    assert (4, "con cambio mejor", "Latias", "Heatran") in rows(loose, name)


def test_staying_needs_an_answer_on_the_bench(calc) -> None:
    # without Flash Fire, Heatran takes neutral Fire: it no longer resists both STAB
    record = rival2()
    for p in record["request"]["preview"]["side"]["pokemon"]:
        if p["details"].startswith("Heatran"):
            p["baseAbility"] = "flamebody"
    assert not rows(detect(record, calc), "quedarse_en_rango_de_ko")


def test_unknown_sets_never_give_weak_damage(calc) -> None:
    record = {**rival2(), "request": {"preview": None, "last": None}}
    found = detect(record, calc, Settings(weak_pct=100))
    assert "quedarse_con_dano_insuficiente" not in found.chances


def test_redirection_cases_of_the_first_game(calc) -> None:
    assert rows(detect(rival1(), calc), "redireccion") == [
        (1, "Fake Out antes", "Sinistcha", "Rillaboom"),
        (1, "rival inmune", "Sinistcha", "Rillaboom"),
        (2, "nada que redirigir", "Sinistcha", None),
    ]


def test_redirection_against_a_spread_attack(calc) -> None:
    record = synthetic(
        """|move|p1a: Amoonguss|Rage Powder|p1a: Amoonguss
|move|p2a: Garchomp|Rock Slide|p1a: Amoonguss|[spread] p1a,p1b
|-damage|p1a: Amoonguss|180/220
|-damage|p1b: Incineroar|150/202
|upkeep
"""
    )
    assert rows(detect(record, calc), "redireccion") == [
        (1, "ataque de área", "Amoonguss", "Garchomp")
    ]


def test_protects(calc) -> None:
    found = detect(rival1(), calc)
    assert rows(found, "fake_out_a_protect") == [(5, "todos", "Incineroar", "Sylveon")]
    assert rows(found, "ataque_a_protect") == [
        (7, "parcial", "Sinistcha", "Sylveon"),
        (7, "todos", "Incineroar", "Sylveon"),
    ]
    # T9 and T11 are not consecutive
    assert not rows(found, "protect_seguido")
    assert found.chances["protect_seguido"] == 3


def test_consecutive_protect(calc) -> None:
    record = synthetic(
        """|move|p1a: Amoonguss|Protect|p1a: Amoonguss
|turn|2
|move|p1a: Amoonguss|Protect||[still]
|-fail|p1a: Amoonguss
|move|p2a: Garchomp|Dragon Claw|p1a: Amoonguss
|-damage|p1a: Amoonguss|100/220
|turn|3
"""
    )
    assert rows(detect(record, calc), "protect_seguido") == [
        (2, "falló", "Amoonguss", None)
    ]


def test_ko_by_a_move_on_the_open_sheet(calc) -> None:
    found = detect(rival1(), calc)
    assert rows(found, "ko_por_ataque_visible") == [(4, "ots", "Heatran", "Rillaboom")]


def test_switch_into_super_effective_and_setup_hit(calc) -> None:
    record = synthetic(
        """|switch|p1b: Heatran|Heatran, L50|176/176
|move|p2a: Garchomp|Earthquake|p1b: Heatran|[spread] p1a,p1b
|-supereffective|p1b: Heatran|2
|-damage|p1b: Heatran|1/176
|-damage|p1a: Amoonguss|150/220
|move|p1a: Amoonguss|Growth|p1a: Amoonguss
|turn|2
"""
    )
    found = detect(record, calc)
    assert rows(found, "cambio_a_supereficaz") == [
        (1, "recibió", "Heatran", "Garchomp")
    ]
    assert rows(found, "setup_golpeado") == [
        (1, "antes de actuar", "Amoonguss", "Garchomp")
    ]


def test_residual_damage_is_not_a_hit(calc) -> None:
    record = synthetic(
        """|move|p2a: Garchomp|Protect|p2a: Garchomp
|-damage|p1a: Amoonguss|190/220 brn|[from] brn
|move|p1a: Amoonguss|Growth|p1a: Amoonguss
|turn|2
"""
    )
    assert not rows(detect(record, calc), "setup_golpeado")


def test_conditional_moves_match_the_panel() -> None:
    usage = [
        ("followme", 0.996),
        ("helpinghand", 0.877),
        ("psychic", 0.863),
        ("trickroom", 0.536),
        ("protect", 0.484),
        ("imprison", 0.046),
    ]
    out = conditional_moves(usage, {"helpinghand", "protect", "psychic"})
    assert out["followme"] > 0.98
    assert out["trickroom"] < 0.01
    assert conditional_moves(usage, {"a", "b", "c", "d"}).keys() == set("abcd")


NAME = "quedarse_en_rango_de_ko"


def _no_steel(tmp_path, monkeypatch) -> None:
    species = {k: v for k, v in _USAGE["species"].items() if k != "archaludon"}
    path = tmp_path / "no-steel.json"
    path.write_text(json.dumps({**_USAGE, "species": species}))
    monkeypatch.setenv("COACH_USAGE_PATH", str(path))


def test_what_only_later_turns_reveal_is_retrospective(
    calc, tmp_path, monkeypatch
) -> None:
    _no_steel(tmp_path, monkeypatch)  # nothing left to infer Flash Cannon from
    found = detect(rival2(), calc)
    (case,) = [f for f in found.findings if f.detector == NAME]
    assert case.retrospective
    assert case.evidence["amenaza"]["base"] == "visto después"
    assert [f for f in found.findings if f.retrospective] == [case]


@pytest.mark.parametrize("ots", [True, False])
def test_own_history_counts_before_the_fact(calc, tmp_path, monkeypatch, ots) -> None:
    _no_steel(tmp_path, monkeypatch)
    seen = {"flashcannon": 2, "protect": 2}
    past = {"heatran": SeenSets(2, 2 * ots, seen, seen if ots else {})}
    found = detect(rival2(), calc, history=past)
    (case,) = [f for f in found.findings if f.detector == NAME]
    assert not case.retrospective
    threat = case.evidence["amenaza"]
    assert (threat["base"], threat["p"]) == ("historial n=2, sin prior", 0.4)


def test_inferred_stab_is_below_a_reveal_and_stops_once_shown(calc) -> None:
    b = _Battle(rival2(), calc, Settings(), {})
    at4, at5 = b._rival_moves("Heatran", 4), b._rival_moves("Heatran", 5)
    assert at4["flashcannon"] == ("STAB inferido", 0.4)
    assert all(p < 1 for _, p in at4.values())
    assert at5["flashcannon"] == ("revelado", 1.0)
    assert all(s != "STAB inferido" for m, (s, _) in at5.items() if m == "flashcannon")
    # with usage data nothing is inferred
    assert {s for s, _ in b._rival_moves("Sneasler", 1).values()} == {"usage"}


def test_support_turns_are_not_weak_damage_but_stay_in_ko_range(calc) -> None:
    name = "quedarse_con_dano_insuficiente"
    # Sinistcha used Rage Powder on T1 and T2 of the first game
    assert not [r for r in rows(detect(rival1(), calc), name) if r[0] <= 2]
    # a Fake Out or a status move never counts, whatever the threshold
    loose = detect(rival2(), calc, Settings(weak_pct=1000))
    turns = {(t, s) for t, _, s, _ in rows(loose, name)}
    assert not turns & {(1, "Sinistcha"), (2, "Latias"), (3, "Incineroar")}
    assert loose.chances[name] < loose.chances[NAME]


@pytest.mark.parametrize(
    "action",
    [
        "Rage Powder",
        "Follow Me",
        "Protect",
        "Helping Hand",
        "Tailwind",
        "Trick Room",
        "Fake Out",
        "Parting Shot",
        "Will-O-Wisp",
        "Strength Sap",
        "Dragon Dance",
        "KO antes de actuar",
        "sin actuar (flinch)",
    ],
)
def test_actions_that_do_not_look_for_damage(calc, action) -> None:
    b = _Battle(rival2(), calc, Settings(), {})
    assert not b._looks_for_damage(action)
    assert b._looks_for_damage("Dragon Claw")


def test_damage_based_findings_carry_the_unknown_ability(calc) -> None:
    note = "aproximado: habilidad Fake Ability no modelada"
    record = rival2()
    start = "|switch|p2a: Heatran|"
    entry = next(x for x in record["log"].split("\n") if x.startswith(start))
    record["log"] = record["log"].replace(
        entry, f"{entry}\n|-ability|p2a: Heatran|Fake Ability"
    )
    found = detect(record, calc)
    (case,) = [f for f in found.findings if f.detector == NAME]
    assert case.evidence["amenaza"]["aproximado"] == [note]
    assert case.evidence["mejor_ataque"]["aproximado"] == [note]
    assert found.approximate[note] > 0
    assert note in report._evidence(case.evidence)
    clean = detect(rival2(), calc)
    assert clean.approximate == {}
    (case,) = [f for f in clean.findings if f.detector == NAME]
    assert "aproximado" not in report._evidence(case.evidence)


def _seen(n: int, n_ots: int, moves: dict, ots_moves: dict) -> SeenSets:
    return SeenSets(n, n_ots, moves, ots_moves)


def test_history_is_smoothed_like_the_panel() -> None:
    prior = {"heatwave": 0.36, "flashcannon": 0.16, "overheat": 0.12}
    sheet = {"heatwave": 1, "flashcannon": 1, "earthpower": 1}
    out = smooth_moves(prior, _seen(1, 1, sheet, sheet), 3)
    assert out["flashcannon"] == pytest.approx((1 + 3 * 0.16) / 4)
    assert out["earthpower"] == pytest.approx(1 / 4)
    assert out["overheat"] == pytest.approx(3 * 0.12 / 4)  # not on the sheet
    # without a sheet: only raises
    out = smooth_moves(prior, _seen(1, 0, {"flashcannon": 1}, {}), 3)
    assert out["flashcannon"] == pytest.approx((1 + 3 * 0.16) / 4)
    assert out["overheat"] == 0.12
    out = smooth_moves(prior, _seen(10, 0, {"heatwave": 1}, {}), 3)
    assert out["heatwave"] == 0.36
    # both kinds
    both = _seen(2, 1, {"overheat": 1, "flashcannon": 1}, {"overheat": 1})
    out = smooth_moves({"flashcannon": 0.16}, both, 3)
    assert out["flashcannon"] == pytest.approx((1 + 4 * 0.12) / 5)
    # k = 0 leaves the plain counts
    assert smooth_moves(prior, _seen(1, 1, sheet, sheet), 0)["flashcannon"] == 1


def test_one_battle_of_history_is_labelled_with_its_prior(calc) -> None:
    sheet = {"flashcannon": 1, "protect": 1}
    past = {"heatran": _seen(1, 1, sheet, sheet)}
    b = _Battle(rival2(), calc, Settings(), past)
    source, p = b._rival_moves("Heatran", 4)["flashcannon"]
    assert (source, p) == ("historial n=1 + prior", 0.55)  # (1 + 3 * 0.40) / 4
    strict = _Battle(rival2(), calc, Settings(history_k=0), past)
    assert strict._rival_moves("Heatran", 4)["flashcannon"][1] == 0.99


def test_history_also_moves_usage(calc) -> None:
    sheet = {"closecombat": 1, "direclaw": 1, "protect": 1, "uturn": 1}
    b = _Battle(rival2(), calc, Settings(), {"sneasler": _seen(1, 1, sheet, sheet)})
    moves = b._rival_moves("Sneasler", 1)
    assert moves["fakeout"] == ("historial n=1 + prior", 0.378)  # 3 * 0.504 / 4
