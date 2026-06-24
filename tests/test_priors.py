import json
from pathlib import Path

from coach.priors import distill, get_prior, spread_to_sp

_CHAOS = json.loads(
    (Path(__file__).resolve().parent / "fixtures" / "chaos-sample.json").read_text()
)
_META = {
    "source": "smogon",
    "month": "2026-05",
    "format": "gen9championsvgc2026regma",
    "cutoff": 1760,
    "note": "Reg M-A (puente, aproximado para M-B)",
}


def test_unit_detection_converts_evs_keeps_sp() -> None:
    # classic EVs (252/252/4) -> ~32/32/0 SP
    nature, sp = spread_to_sp("Brave:252/252/4/0/0/0")
    assert nature == "Brave"
    assert sp == {"hp": 32, "atk": 32}  # 4 EV -> 0 SP (dropped)
    # already SP (32/32/2) -> untouched
    _, sp_sp = spread_to_sp("Adamant:32/32/2/0/0/0")
    assert sp_sp == {"hp": 32, "atk": 32, "def": 2}


def test_distill_ranks_top_and_seals_provenance() -> None:
    out = distill(_CHAOS, _META)
    assert out["meta"] == _META  # provenance sealed
    g = out["species"]["garchomp"]
    assert g["items"][0]["name"] == "choicescarf"  # top, no-item "" skipped
    assert g["abilities"][0]["name"] == "roughskin"
    assert g["spreads"][0]["sp"] == {"atk": 32, "spe": 32}  # EVs converted


def _usage_path(tmp_path: Path) -> Path:
    path = tmp_path / "usage.json"
    path.write_text(json.dumps(distill(_CHAOS, _META)), encoding="utf-8")
    return path


def test_get_prior_returns_top_item_ability_spread(tmp_path: Path) -> None:
    p = get_prior("Garchomp", path=_usage_path(tmp_path))
    assert p is not None
    assert p.item == "choicescarf"
    assert p.ability == "roughskin"
    assert (p.spreads[0].nature, p.spreads[0].sp) == ("Adamant", {"atk": 32, "spe": 32})
    assert len(p.spreads) >= 2  # 3b will use the runner-up spreads
    assert "Reg M-A" in p.source


def test_absent_species_returns_none(tmp_path: Path) -> None:
    assert get_prior("Pikachu", path=_usage_path(tmp_path)) is None


def test_missing_file_returns_none() -> None:
    assert get_prior("Garchomp", path="/no/such/usage.json") is None
