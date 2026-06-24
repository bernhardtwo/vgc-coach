from pathlib import Path

import pytest

from coach.ingest import load
from coach.parse import parse

FIXTURES = sorted(
    (Path(__file__).resolve().parents[1] / "data" / "replays").glob("replay-*.html")
)


def test_fixtures_present() -> None:
    assert len(FIXTURES) == 3


@pytest.mark.parametrize("path", FIXTURES, ids=lambda p: p.name)
def test_parses_fixture(path: Path) -> None:
    log = load(str(path))
    assert "\\/" not in log

    replay = parse(log)

    assert any(turn.number >= 1 for turn in replay.turns)
    assert replay.players.get("p1") and replay.players["p1"].name
    assert replay.players.get("p2") and replay.players["p2"].name
    assert replay.winner
    assert len(replay.team_preview.get("p1", [])) == 6
    assert len(replay.team_preview.get("p2", [])) == 6
