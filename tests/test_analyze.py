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
    assert by_pos["p1a"].spread_source == "equipo"
    assert by_pos["p2b"].spread_source == "molde"


def test_per_field_provenance_keeps_revealed_item_over_prior_spread(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    reports = _resolve_reports(parse(load(str(FIXTURES[0]))))
    whim = next(a for r in reports for a in r.actives if a.species == "Whimsicott")
    # the bug 3b fixes: a revealed item is no longer collapsed under a prior spread
    assert whim.item == "Focus Sash"
    assert whim.item_source == "revelado"
    assert whim.spread_source == "prior"
    assert whim.ability == "prankster"
    assert whim.ability_source == "prior"


def test_hypothesis_space_has_weighted_spreads_summing_to_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    reports = _resolve_reports(parse(load(str(FIXTURES[0]))))
    whim = next(a for r in reports for a in r.actives if a.species == "Whimsicott")
    assert 2 <= len(whim.spread_hypotheses) <= 3
    assert abs(sum(h.weight for h in whim.spread_hypotheses) - 1.0) < 1e-6
    assert whim.spread_hypotheses[0].source == "prior"


def test_known_spread_generates_no_hypotheses(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    replay = parse(load(str(FIXTURES[0])))
    team = parse_team(_TEAM.read_text(encoding="utf-8"))
    reports = _resolve_reports(replay, team)
    actives = [a for r in reports for a in r.actives]
    # team file fixes your side -> no hypothesis space
    basc = next(a for a in actives if a.species == "Basculegion" and a.pos[:2] == "p1")
    assert basc.spread_source == "equipo"
    assert basc.spread_hypotheses == []


def test_hypotheses_and_provenance_travel_to_json(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    reports = _resolve_reports(parse(load(str(FIXTURES[0]))))
    data = report_to_dict(reports)
    whim = next(a for t in data for a in t["actives"] if a["species"] == "Whimsicott")
    assert whim["item_source"] == "revelado"
    assert whim["spread_source"] == "prior"
    assert whim["spread_hypotheses"]
    assert "weight" in whim["spread_hypotheses"][0]


def test_posterior_travels_to_json_alongside_prior(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    data = report_to_dict(_resolve_reports(parse(load(str(FIXTURES[0])))))
    whim = next(a for t in data for a in t["actives"] if a["species"] == "Whimsicott")
    h = whim["spread_hypotheses"][0]
    assert "weight" in h and "posterior" in h  # 3c posterior rides next to 3b prior
    assert "spread_trace" in whim and "spread_read" in whim


@pytest.mark.node
@pytest.mark.skipif(not _has_node, reason="sidecar Node no instalado")
def test_evidence_shifts_rival_posterior_but_not_team(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _usage_env(tmp_path, monkeypatch)
    replay = parse(load(str(FIXTURES[0])))
    team = parse_team(_TEAM.read_text(encoding="utf-8"))
    actives = [a for r in _resolve_reports(replay, team) for a in r.actives]
    garchomp = next(a for a in actives if a.species == "Garchomp")
    # (d) posteriors renormalize, and the replay evidence moved them off the prior
    assert sum(h.posterior for h in garchomp.spread_hypotheses) == pytest.approx(1.0)
    assert any(abs(h.posterior - h.weight) > 0.01 for h in garchomp.spread_hypotheses)
    # (e) your team Pokémon has a fixed spread: no hypotheses, nothing to update
    basc = next(a for a in actives if a.species == "Basculegion" and a.pos[:2] == "p1")
    assert basc.spread_hypotheses == []
    assert basc.spread_trace == []


def _resolve_reports(replay, team=None):
    with DamageCalculator() as calc:
        return analyze(replay, calc, team)
