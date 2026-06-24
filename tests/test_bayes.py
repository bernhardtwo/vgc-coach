import pytest

from coach.analyze import _dmg_likelihood, _posterior, _speed_likelihood


def test_speed_likelihood_floors_a_ruled_out_spread() -> None:
    # your mon moved first, no Trick Room: a faster rival spread is inconsistent
    assert _speed_likelihood(150, 200, your_first=True, trick_room=False) == 0.1
    assert _speed_likelihood(150, 120, your_first=True, trick_room=False) == 1.0


def test_speed_likelihood_trick_room_inverts() -> None:
    # in TR, moving first means being slower, so a faster spread is consistent
    assert _speed_likelihood(150, 200, your_first=True, trick_room=True) == 1.0


def test_dmg_likelihood_in_range_else_floor() -> None:
    assert _dmg_likelihood(50, 45, 55, fainted=False) == 1.0
    assert _dmg_likelihood(80, 45, 55, fainted=False) == 0.1
    # a KO observation is only a lower bound: compatible if the hit could reach it
    assert _dmg_likelihood(100, 0, 120, fainted=True) == 1.0
    assert _dmg_likelihood(100, 0, 70, fainted=True) == 0.1


def test_posterior_lowers_ruled_out_spread_but_not_to_zero() -> None:  # (a) + (d)
    post = _posterior([0.5, 0.5], [[1.0, 0.1]])
    assert post[1] > 0  # floored, never zero
    assert post[1] < 0.5  # but lowered
    assert sum(post) == pytest.approx(1.0)


def test_posterior_raises_the_only_compatible_spread() -> None:  # (b)
    post = _posterior([0.4, 0.4, 0.2], [[1.0, 0.1, 0.1]])
    assert post[0] > 0.4
    assert sum(post) == pytest.approx(1.0)


def test_posterior_non_discriminating_leaves_weights() -> None:  # (c)
    assert _posterior([0.3, 0.7], [[1.0, 1.0]]) == pytest.approx([0.3, 0.7])
    assert _posterior([0.3, 0.7], [[0.1, 0.1]]) == pytest.approx([0.3, 0.7])
