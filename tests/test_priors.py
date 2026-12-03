import json
from pathlib import Path

from scripts.ingest_usage import default_out, reg_label, usage_note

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


def test_move_pct_is_per_pokemon_not_per_slot() -> None:
    g = distill(_CHAOS, _META)["species"]["garchomp"]
    assert {m["name"]: m["pct"] for m in g["moves"]} == {
        "earthquake": 90.0,
        "dragonclaw": 60.0,
        "protect": 30.0,
    }


def test_spreads_keep_runner_up_natures() -> None:
    chaos = {
        "data": {
            "X": {
                "Abilities": {"a": 100},
                "Spreads": {
                    "Adamant:32/32/2/0/0/0": 40,
                    "Adamant:30/32/4/0/0/0": 30,
                    "Adamant:28/32/6/0/0/0": 20,
                    "Adamant:26/32/8/0/0/0": 6,
                    "Jolly:0/32/2/0/0/32": 4,
                },
            }
        }
    }
    x = distill(chaos, _META)["species"]["x"]
    assert [s["nature"] for s in x["spreads"]] == ["Adamant"] * 3 + ["Jolly"]
    assert {n["name"]: n["pct"] for n in x["natures"]} == {
        "Adamant": 96.0,
        "Jolly": 4.0,
    }


def test_bridge_note_names_both_regulations() -> None:
    mc, md = "gen9championsvgc2026regmc", "gen9championsvgc2026regmd"
    assert usage_note(mc, md) == "Reg M-C (puente, aproximado para M-D)"
    assert usage_note(md, md) == "Reg M-D"
    assert reg_label("gen9championsvgc2026regmcbo3") == "Reg M-C Bo3"
    assert default_out(md).name == "usage-regmd.json"
