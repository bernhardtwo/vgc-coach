import json
from pathlib import Path

import pytest

from coach import cli, report, store
from coach.facts.damage import DamageCalculator

_RIVAL2 = Path(__file__).resolve().parent / "fixtures" / "regmd-bernhardtwo-rival2.json"


@pytest.fixture(autouse=True)
def no_usage(tmp_path, monkeypatch):
    monkeypatch.setenv("COACH_USAGE_PATH", str(tmp_path / "none.json"))


@pytest.fixture
def make(tmp_path):
    """Builds a database with the fixture repeated under other ids and results."""

    def build(*results: str) -> Path:
        folder = tmp_path / "in"
        folder.mkdir()
        base = json.loads(_RIVAL2.read_text(encoding="utf-8"))
        for i, result in enumerate(results):
            record = {
                **base,
                "id": f"battle-x-{i}",
                "date": f"2026-12-0{i + 1}T10:00:00.000Z",
                "result": result,
            }
            (folder / f"{i}.json").write_text(json.dumps(record), encoding="utf-8")
        path = tmp_path / "b.db"
        assert cli.main(["ingest-dir", str(folder), "--db", str(path)]) == 0
        return path

    return build


def run(path: Path, **filters) -> dict:
    with store.connect(path) as db, DamageCalculator() as calc:
        return report.build(db, calc, report.Filters(**filters))


def test_under_three_games_there_is_no_rate(make) -> None:
    data = run(make("win", "loss"))
    assert data["global"]["n"] == 2
    assert data["global"]["win_rate"] == {
        "hits": 1,
        "n": 2,
        "rate": None,
        "insufficient": True,
    }
    text = report.markdown(data)
    assert "- Global: 1-1, muestra insuficiente, n=2" in text


def test_three_games_give_a_rate_with_its_n(make) -> None:
    data = run(make("win", "loss", "tie"))
    assert data["global"]["win_rate"]["rate"] == 0.333
    assert "- Global: 1-1-1, 33%, n=3" in report.markdown(data)
    (lead,) = data["by_lead"]
    assert lead == "Latias + Sinistcha"
    assert data["rival_species"]["brought"]["Latios"]["n"] == 3
    assert data["rival_species"]["preview"]["Virizion"]["n"] == 3
    assert "Virizion" not in data["rival_species"]["brought"]
    assert {k: v["n"] for k, v in data["rival_archetypes"].items()} == {
        "Fake Out": 3,
        "Tailwind": 3,
    }
    heatran = data["members"]["Heatran"]
    assert (heatran["kos"], heatran["led"]["n"]) == (9, 0)
    assert heatran["fainted"]["rate"] == 1.0


def test_filters(make) -> None:
    path = make("win", "loss", "loss")
    assert run(path, last=1)["global"]["losses"] == 1
    assert run(path, since="2026-12-02")["battles"] == 2
    (team,) = run(path)["teams"]
    assert run(path, team=team[:4])["battles"] == 3
    assert run(path, team="%")["battles"] == 0


def test_losses_show_the_biggest_swing_and_the_replay(make) -> None:
    data = run(make("win", "loss"))
    (lost,) = data["losses"]
    assert lost["replay"] == "x-1"
    assert lost["swing"] == {"turn": 2, "score": -1.85, "alive": -1, "hp": -85.0}


def test_every_pattern_row_carries_n(make) -> None:
    data = run(make("loss"))
    assert set(data["patterns"]) == set(report.PATTERNS)
    for p in data["patterns"].values():
        assert p["decisions"]["n"] == p["chances"]
        assert p["battles"]["n"] == 1


def test_empty_and_missing_database(make, tmp_path, capsys) -> None:
    assert cli.main(["report", "--db", str(tmp_path / "no.db")]) == 2
    path = make("loss")
    capsys.readouterr()
    assert cli.main(["report", "--db", str(path), "--team", "zzz"]) == 0
    assert "- Partidas: 0" in capsys.readouterr().out
    assert cli.main(["report", "--db", str(path), "--json"]) == 0
    assert json.loads(capsys.readouterr().out)["battles"] == 1
    with pytest.raises(SystemExit):
        cli.main(["report", "--db", str(path), "--last", "0"])


def test_retrospective_cases_stay_out_of_the_rates(make, monkeypatch) -> None:
    late = report.Finding(
        "battle-x-0",
        4,
        "quedarse_en_rango_de_ko",
        "seguro",
        "Latias",
        retrospective=True,
    )
    found = report.Detected([late], {"quedarse_en_rango_de_ko": 5})
    monkeypatch.setattr(report, "detect", lambda *args: found)
    data = run(make("loss"))
    row = data["patterns"]["quedarse_en_rango_de_ko"]
    assert (row["decisions"]["hits"], row["kinds"]) == (0, {})
    assert row["battles"]["hits"] == 0
    assert (len(data["findings"]), len(data["retrospective"])) == (0, 1)
    text = report.markdown(data)
    assert "| 4 |" in text.split("## Retrospectivo")[1]
    assert "| 4 |" not in text.split("## Retrospectivo")[0]


def test_history_only_uses_earlier_battles(make) -> None:
    with store.connect(make("win", "loss", "loss")) as db:
        battles = report._select(db, report.Filters())
        assert report._history(db, battles[0]) == {}
        latios = report._history(db, battles[2])["latios"]
        assert (latios.n, latios.n_ots, latios.moves["dracometeor"]) == (2, 0, 2)
        assert "virizion" not in report._history(db, battles[2])


def test_report_counts_calculations_with_unknown_abilities(make, monkeypatch) -> None:
    note = "aproximado: habilidad Fake Ability no modelada"
    found = report.Detected([], {}, {note: 3})
    monkeypatch.setattr(report, "detect", lambda *args: found)
    data = run(make("loss", "win"))
    assert data["approximate"] == {note: 6}
    assert f"- Cálculos de daño, {note}: n=6" in report.markdown(data)


def test_each_version_of_the_advice_is_counted_apart(make) -> None:
    path = make("win", "loss", "loss", "win")
    four = ["Incineroar", "Heatran", "Latias", "Sinistcha"]
    advice = {"four": four, "second": None, "leads": [["Latias", "Sinistcha"]]}
    versions = {"battle-x-0": {"version": 1}, "battle-x-1": {}}
    versions |= {"battle-x-2": {"version": 2, "leads": []}}
    with store.connect(path) as db, db:
        for bid, extra in versions.items():
            db.execute(
                "UPDATE battles SET record = json_set(record, '$.advice', json(?)) "
                "WHERE id = ?",
                (json.dumps({**advice, **extra}), bid),
            )
    data = run(path)["advice"]
    count = {
        (v, k): {c: (r["wins"], r["n"]) for c, r in t.items()}
        for v, tables in data.items()
        for k, t in tables.items()
    }
    assert count == {
        ("v1", "four"): {"seguida: principal": (1, 2)},
        ("v1", "lead"): {"seguida: lead 1": (1, 2)},
        ("v2", "four"): {"seguida: principal": (0, 1)},
        ("v2", "lead"): {"ignorada": (0, 1)},
    }
    text = report.markdown(run(path))
    assert text.index("preview v1: lead") < text.index("preview v2: cuatro")


def test_without_advice_the_report_says_so(make) -> None:
    data = run(make("win"))
    assert data["advice"] == {}
    assert "## Recomendación de preview\n\nSin datos" in report.markdown(data)


def test_record_when_the_preview_advice_was_followed_or_not(make, tmp_path) -> None:
    path = make("win", "loss", "loss", "win")
    four = ["Incineroar", "Heatran", "Latias", "Sinistcha"]
    other = ["Archaludon", "Heatran", "Latias", "Sinistcha"]
    advice = {
        "battle-x-0": {"four": four[::-1], "second": other, "leads": [["Latias", "X"]]},
        "battle-x-1": {"four": other, "second": four, "leads": []},
        "battle-x-2": {
            "four": other,
            "second": None,
            "leads": [["X", "Latias"], ["Sinistcha", "Latias"]],
        },
    }
    with store.connect(path) as db, db:
        for bid, value in advice.items():
            record = json.loads(
                db.execute(
                    "SELECT record FROM battles WHERE id = ?", (bid,)
                ).fetchone()[0]
            )
            db.execute(
                "UPDATE battles SET record = ? WHERE id = ?",
                (json.dumps({**record, "advice": value}), bid),
            )
    data = run(path)["advice"]
    assert list(data) == ["v1"]  # games from before the version was saved
    data = data["v1"]
    assert {k: (v["wins"], v["n"]) for k, v in data["four"].items()} == {
        "seguida: principal": (1, 1),
        "seguida: segunda opción": (0, 1),
        "ignorada": (0, 1),
    }
    assert {k: v["n"] for k, v in data["lead"].items()} == {
        "ignorada": 2,
        "seguida: lead 2": 1,
    }
    text = report.markdown(run(path))
    assert "## Recomendación de preview v1: cuatro" in text
    assert "| ignorada | 1 | 0 | 1 | 0 | muestra insuficiente |" in text
