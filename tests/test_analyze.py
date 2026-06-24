import shutil
from pathlib import Path

import pytest

from coach.analyze import analyze, report_to_dict
from coach.facts.damage import DamageCalculator
from coach.ingest import load
from coach.parse import parse

_NODE_DIR = Path(__file__).resolve().parents[1] / "node"
FIXTURES = sorted(
    (Path(__file__).resolve().parents[1] / "data" / "replays").glob("replay-*.html")
)
_has_node = shutil.which("node") is not None and (_NODE_DIR / "node_modules").exists()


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
