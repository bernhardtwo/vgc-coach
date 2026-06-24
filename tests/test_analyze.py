import json
import shutil
from pathlib import Path

import pytest

from coach.analyze import RevealBook, analyze, report_to_dict
from coach.facts.damage import DamageCalculator
from coach.facts.teams import parse_team
from coach.ingest import load
from coach.parse import parse
from coach.priors import distill

_ROOT = Path(__file__).resolve().parents[1]
_NODE_DIR = _ROOT / "node"
FIXTURES = sorted((_ROOT / "data" / "replays").glob("replay-*.html"))
_TEAM = _ROOT / "data" / "teams" / "replay-01-p1.txt"
_CHAOS = _ROOT / "tests" / "fixtures" / "chaos-sample.json"
_has_node = shutil.which("node") is not None and (_NODE_DIR / "node_modules").exists()


def _usage_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """Point the priors at a distilled fixture (hermetic, no committed usage)."""
    chaos = json.loads(_CHAOS.read_text(encoding="utf-8"))
    meta = {"source": "test", "month": "2026-05", "format": "gen9test", "note": "fix"}
    path = tmp_path / "usage.json"
    path.write_text(json.dumps(distill(chaos, meta)), encoding="utf-8")
    monkeypatch.setenv("COACH_USAGE_PATH", str(path))


def test_revealbook_applies_late_reveal_to_early_turn() -> None:
    book = RevealBook()
    book.add(5, "p2: Garchomp", "item", "Life Orb")  # revealed turn 5
    assert book.resolve("p2", "Garchomp", "item", 1) == "Life Orb"  # used at turn 1


def test_revealbook_prefers_reveal_at_or_before_turn() -> None:
    book = RevealBook()
    book.add(1, "p2: Garchomp", "item", "Life Orb")
    book.add(3, "p2: Garchomp", "item", "Roseli Berry")
    assert book.resolve("p2", "Garchomp", "item", 1) == "Life Orb"
    assert book.resolve("p2", "Garchomp", "item", 2) == "Life Orb"
    assert book.resolve("p2", "Garchomp", "item", 3) == "Roseli Berry"


def test_identity_uncertain_flows_from_illusion_to_dump() -> None:
    # replay-01: p2b is a Zoroark Illusion (shown as Garchomp, revealed T2).
    replay = parse(load(str(FIXTURES[0])))
    with DamageCalculator() as calc:
        reports = analyze(replay, calc)
    shadow_ball = next(a for a in reports[1].attacks if a.move == "Shadow Ball")
    assert shadow_ball.identity_uncertain is True
    assert any("Ilusión" in note for note in shadow_ball.assumptions)
    # the real Garchomp's later attacks are not flagged
    late = [a for r in reports if r.turn >= 3 for a in r.attacks]
    assert late and not any(a.identity_uncertain for a in late)


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.name)
def test_analyze_runs_without_crashing(path: Path) -> None:
    replay = parse(load(str(path)))
    with DamageCalculator() as calc:
        reports = analyze(replay, calc)
    assert len(reports) == len(replay.turns)
    assert any(r.attacks for r in reports)
    assert all(r.speed_order for r in reports if r.actives)
    # serializable
    assert isinstance(report_to_dict(reports), list)


@pytest.mark.node
@pytest.mark.skipif(not _has_node, reason="sidecar Node no instalado")
def test_analyze_emits_computed_damage() -> None:
    replay = parse(load(str(FIXTURES[0])))
    with DamageCalculator() as calc:
        reports = analyze(replay, calc)
    damaging = [a for r in reports for a in r.attacks if a.expected]
    assert damaging
    assert all(a.expected.max_damage >= 0 for a in damaging)


@pytest.mark.node
@pytest.mark.skipif(not _has_node, reason="sidecar Node no instalado")
def test_contrast_uses_real_maxhp_when_known_else_labels_assumed() -> None:
    # replay-01: p1 has exact HP, p2 only percentages.
    replay = parse(load(str(FIXTURES[0])))
    with DamageCalculator() as calc:
        reports = analyze(replay, calc)
    attacks = [a for r in reports for a in r.attacks if a.expected and a.observed]
    exact = [a for a in attacks if a.observed.exact]
    percent = [a for a in attacks if not a.observed.exact]
    assert exact and percent
    for a in exact:
        # expected% and observed% share the same real denominator
        assert a.expected.max_hp_known is True
        assert a.expected.defender_max_hp == a.observed.vs_max_hp
    for a in percent:
        # real maxHP unknown: denominator labeled assumed, observed left as %
        assert a.expected.max_hp_known is False
        assert a.observed.vs_max_hp is None


@pytest.mark.node
@pytest.mark.skipif(not _has_node, reason="sidecar Node no instalado")
def test_team_file_applies_real_data_over_mold(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("COACH_USAGE_PATH", "/no/such/usage.json")  # priors off
    replay = parse(load(str(FIXTURES[0])))
    team = parse_team(_TEAM.read_text(encoding="utf-8"))
    with DamageCalculator() as calc:
        mold = analyze(replay, calc)
        teamed = analyze(replay, calc, team)

    def aqua(reports):
        return next(a for r in reports for a in r.attacks if a.move == "Aqua Jet")

    # your Basculegion: team Adaptability (2x STAB) beats the mold's default
    assert aqua(teamed).expected.max_damage > aqua(mold).expected.max_damage
    # your side is labelled known; with priors off the rival stays on the mold
    by_pos = {act.pos: act for act in teamed[1].actives}
    assert by_pos["p1a"].source == "equipo"
    assert by_pos["p2b"].source == "molde"


def test_prior_replaces_mold_for_rival_without_data(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    reports = _resolve_reports(parse(load(str(FIXTURES[0]))))
    whimsicott = next(
        a for r in reports for a in r.actives if a.species == "Whimsicott"
    )
    assert whimsicott.source == "prior"  # usage prior, not 32/32/2 mold
    assert whimsicott.ability == "prankster"  # from prior (never revealed in replay)


def test_prior_does_not_override_reveal_or_team(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    replay = parse(load(str(FIXTURES[0])))
    team = parse_team(_TEAM.read_text(encoding="utf-8"))
    reports = _resolve_reports(replay, team)
    actives = [a for r in reports for a in r.actives]
    # revealed item wins over the prior (Focus Sash from the log, not prior focussash)
    whimsicott = next(a for a in actives if a.species == "Whimsicott")
    assert whimsicott.item == "Focus Sash"
    # team file wins over the prior on your own side
    basculegion = next(
        a for a in actives if a.species == "Basculegion" and a.pos.startswith("p1")
    )
    assert basculegion.source == "equipo"


def _resolve_reports(replay, team=None):
    with DamageCalculator() as calc:
        return analyze(replay, calc, team)
