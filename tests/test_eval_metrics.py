from collections import namedtuple
from pathlib import Path

import pytest

from eval.gold import load_case, load_cases
from eval.metrics import aggregate, mean_range, score_case

_Gold = namedtuple("Gold", "turn description")
_Coach = namedtuple("Coach", "turn what_happened")


def _gold(*turns):
    return [_Gold(t, f"gold {t}") for t in turns]


def _coach(*turns):
    return [_Coach(t, f"coach {t}") for t in turns]


def test_perfect_match() -> None:
    s = score_case("c", _gold(1, 2), _coach(1, 2))
    assert (s.precision, s.recall, s.f1) == (1.0, 1.0, 1.0)
    assert s.false_negatives == [] and s.false_positives == []


def test_no_overlap() -> None:
    s = score_case("c", _gold(1), _coach(2))
    assert (s.precision, s.recall, s.f1) == (0.0, 0.0, 0.0)
    assert [g.turn for g in s.false_negatives] == [1]
    assert [m.turn for m in s.false_positives] == [2]


def test_partial_match() -> None:
    s = score_case("c", _gold(1, 2, 3), _coach(1, 4))
    assert s.caught == 1 and s.correct == 1
    assert s.recall == pytest.approx(1 / 3)
    assert s.precision == pytest.approx(1 / 2)
    assert s.f1 == pytest.approx(0.4)
    assert [g.turn for g in s.false_negatives] == [2, 3]
    assert [m.turn for m in s.false_positives] == [4]


def test_empty_gold_or_coach_gives_none_not_crash() -> None:
    no_gold = score_case("c", [], _coach(1))
    assert no_gold.recall is None and no_gold.precision == 0.0 and no_gold.f1 is None
    no_coach = score_case("c", _gold(1), [])
    assert no_coach.precision is None and no_coach.recall == 0.0 and no_coach.f1 is None


def test_aggregate_is_micro_averaged() -> None:
    a = score_case("a", _gold(1, 2), _coach(1))  # caught1 correct1 gold2 coach1
    b = score_case("b", _gold(3), _coach(3, 4))  # caught1 correct1 gold1 coach2
    total = aggregate([a, b])
    assert total.recall == pytest.approx(2 / 3)  # 2 caught / 3 gold
    assert total.precision == pytest.approx(2 / 3)  # 2 correct / 3 coach


def test_mean_range_ignores_none() -> None:
    assert mean_range([0.0, 0.5, 1.0]) == (0.5, 0.0, 1.0)
    assert mean_range([None, 0.4]) == (0.4, 0.4, 0.4)
    assert mean_range([None, None]) is None


def test_loader_reads_yaml_example() -> None:
    root = Path(__file__).resolve().parents[1]
    case = load_case(root / "eval" / "cases" / "replay-01.yaml")
    assert case.name == "replay-01"
    assert case.replay == "data/replays/replay-01.html"
    assert len(case.misplays) >= 1  # placeholder present
    assert load_cases(root / "eval" / "cases")  # directory load works
