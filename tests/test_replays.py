import json
import sqlite3
from pathlib import Path

import pytest

from coach import cli, store
from coach.detectors import detect
from coach.facts.damage import DamageCalculator
from coach.ingest import load
from coach.parse import parse
from coach.replays import my_side, record_from_replay, rival_sets

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_RIVAL2 = _FIXTURES / "regmd-bernhardtwo-rival2.json"
_RIVAL1 = _FIXTURES / "regmd-bernhardtwo-rival1.html"
_TEAM = """Latias @ Latiasite
Ability: Levitate
EVs: 20 HP / 32 Atk / 14 Spe
Adamant Nature
- Dragon Dance
- Dragon Claw
- Zen Headbutt
- Protect

Sinistcha @ Sitrus Berry
Ability: Hospitality
EVs: 32 HP / 18 Def / 16 SpD
Bold Nature
- Matcha Gotcha
- Rage Powder
- Strength Sap
- Protect

Incineroar @ Leftovers
Ability: Intimidate
EVs: 32 HP / 16 Def / 18 SpD
Careful Nature
- Fake Out
- Darkest Lariat
- Will-O-Wisp
- Parting Shot

Heatran @ Choice Specs
Ability: Flash Fire
EVs: 10 HP / 32 SpA / 24 Spe
Modest Nature
- Heat Wave
- Earth Power
- Flash Cannon
- Overheat

Archaludon @ Assault Vest
Ability: Stamina
EVs: 32 HP / 32 SpA / 2 SpD
Modest Nature
- Thunderbolt
- Draco Meteor
- Flash Cannon
- Electro Shot

Ceruledge @ Focus Sash
Ability: Flash Fire
EVs: 2 HP / 32 Atk / 32 Spe
Adamant Nature
- Bitter Blade
- Clear Smog
- Shadow Sneak
- Protect
"""


@pytest.fixture(autouse=True)
def no_usage(tmp_path, monkeypatch):
    monkeypatch.setenv("COACH_USAGE_PATH", str(tmp_path / "none.json"))


@pytest.fixture
def db(tmp_path):
    with store.connect(tmp_path / "b.db") as conn:
        yield conn


@pytest.fixture
def folder(tmp_path) -> Path:
    path = tmp_path / "in"
    path.mkdir()
    (path / "r.html").write_bytes(_RIVAL1.read_bytes())
    return path


def ingest(db, path: Path, team: str | None = None, me: str | None = None):
    with DamageCalculator() as calc:
        return store.ingest_dir(db, path, calc, team, me)


def row(db):
    return db.execute("SELECT * FROM battles").fetchone()


def facts(db, turn: int) -> dict:
    sql = "SELECT facts FROM turns WHERE turn = ?"
    return json.loads(db.execute(sql, (turn,)).fetchone()[0])


def test_replay_record(tmp_path) -> None:
    r = record_from_replay(_RIVAL1, set())
    assert (r["mySide"], r["result"], r["forfeit"]) == ("p1", "win", True)
    assert r["rival"]["name"] == "rival1"
    assert r["me"]["rating"]["after"] in (1040, None)
    assert len(r["rivalSets"]) == 6
    assert all(s["ots"] for s in r["rivalSets"])
    assert not any(x.startswith(("|c|", "|j|", "|l|")) for x in r["log"].splitlines())


def test_rival_sets_match_what_the_logger_wrote() -> None:
    record = json.loads(_RIVAL2.read_text(encoding="utf-8"))
    mine = {s["species"]: s for s in rival_sets(parse(record["log"]), "p2")}
    assert set(mine) == {s["species"] for s in record["rivalSets"]}
    for s in record["rivalSets"]:
        got = mine[s["species"]]
        for key in ("brought", "ots", "moves", "item", "nature"):
            assert got[key] == s[key], (s["species"], key)
        if s["ability"]:
            assert (got["ability"], got["abilitySource"]) == (s["ability"], "revealed")
    assert mine["Latios"]["abilitySource"] == "unique"
    assert mine["Latios"]["formes"][0]["forme"] == "Latios-Mega"


def test_without_team_my_side_is_marked(db, folder) -> None:
    assert len(ingest(db, folder).added) == 1
    assert row(db)["my_spreads"] == "prior/molde"
    assert {a["spread_source"] for a in facts(db, 1)["actives"]} == {"molde"}
    # the open sheet already identifies the team
    assert row(db)["team_hash"] == store.team_hash(
        {"mySide": "p1", "team": _TEAM}, parse("")
    )


def test_team_upgrades_and_is_never_downgraded(db, folder) -> None:
    ingest(db, folder)
    assert len(ingest(db, folder, _TEAM).updated) == 1
    assert row(db)["my_spreads"] == "equipo"
    latias = [e for e in facts(db, 1)["speed_order"] if e["pos"] == "p1a"]
    assert latias[0]["speed"] == 144
    rival = [a for a in facts(db, 1)["actives"] if a["pos"] == "p2b"]
    assert rival[0]["spread_source"] == "molde"  # my export is not applied to theirs
    assert len(ingest(db, folder, _TEAM).unchanged) == 1
    assert len(ingest(db, folder).unchanged) == 1
    assert row(db)["my_spreads"] == "equipo"


@pytest.mark.parametrize(
    ("old", "new", "why"),
    [
        ("Ceruledge @", "Garchomp @", "seis especies"),
        ("Choice Specs", "Leftovers", "Heatran: objeto"),
        ("20 HP / 32 Atk / 14", "21 HP / 32 Atk / 13", "175 HP en el log"),
        ("- Overheat", "- Magma Storm", "Heatran: movimientos"),
    ],
)
def test_a_team_that_does_not_fit_is_not_applied(db, folder, old, new, why) -> None:
    result = ingest(db, folder, _TEAM.replace(old, new))
    assert why in result.notes[0]
    assert row(db)["my_spreads"] == "prior/molde"


def test_invalid_team_stops_before_ingesting(folder, tmp_path, capsys) -> None:
    team = tmp_path / "t.txt"
    team.write_text(_TEAM.replace("32 HP / 32 SpA / 2 SpD", "32 HP / 32 SpA / 9 SpD"))
    path = tmp_path / "x.db"
    args = ["ingest-dir", str(folder), "--db", str(path), "--team", str(team)]
    assert cli.main(args) == 2
    assert "Archaludon" in capsys.readouterr().err
    assert not path.exists()


def test_log_file_and_logger_copy_are_one_battle(db, folder) -> None:
    (folder / "r.html").unlink()
    record = json.loads(_RIVAL2.read_text(encoding="utf-8"))
    (folder / "partida.log").write_text(record["log"], encoding="utf-8")
    (added,) = ingest(db, folder).added
    assert added.startswith("battle-local-")
    (folder / "a.json").write_text(json.dumps(record), encoding="utf-8")
    result = ingest(db, folder)
    assert result.errors == []
    assert db.execute("SELECT id FROM battles").fetchall()[0][0] == record["id"]
    assert db.execute("SELECT COUNT(*) FROM battles").fetchone()[0] == 1


def test_one_file_and_logger_json_with_team(db, tmp_path) -> None:
    record = json.loads(_RIVAL2.read_text(encoding="utf-8"))
    path = tmp_path / "one.json"
    path.write_text(json.dumps(record), encoding="utf-8")
    ingest(db, path, _TEAM)
    assert row(db)["my_spreads"] == "equipo"
    stored = store.get_record(db, record["id"])
    with DamageCalculator() as calc:
        found = detect(stored, calc)
    # the export gives the item and the moves, so the lock is visible
    assert [f.turn for f in found.findings if f.detector == "bloqueo_choice"] == [
        5,
        8,
        9,
        10,
    ]


def test_my_side_needs_a_name_when_hp_is_not_exact(db, folder) -> None:
    log = load(str(_RIVAL1))
    public = "\n".join(
        f"{x.rsplit('|', 1)[0]}|100/100" if x.startswith("|switch|p1") else x
        for x in log.splitlines()
    )
    with pytest.raises(ValueError, match="--me"):
        my_side(parse(public), set())
    assert my_side(parse(public), {"rival1"}) == "p2"
    (folder / "r.html").unlink()
    (folder / "p.log").write_text(public, encoding="utf-8")
    assert "--me" in ingest(db, folder).errors[0]
    assert len(ingest(db, folder, _TEAM, me="Bernhardtwo").added) == 1
    rival = [a for a in facts(db, 1)["actives"] if a["pos"] == "p2b"]
    assert rival[0]["spread_source"] == "molde"


def test_unfinished_replay_is_rejected(db, folder) -> None:
    (folder / "r.html").unlink()
    cut = load(str(_RIVAL1)).split("|win|")[0]
    (folder / "p.log").write_text(cut, encoding="utf-8")
    assert "no está terminada" in ingest(db, folder).errors[0]


def test_old_database_gets_the_new_columns(tmp_path, folder) -> None:
    path = tmp_path / "old.db"
    with store.connect(path) as conn:
        ingest(conn, folder)
    raw = sqlite3.connect(path)
    raw.execute("ALTER TABLE battles DROP COLUMN my_spreads")
    raw.execute("ALTER TABLE battles DROP COLUMN fingerprint")
    raw.commit()
    raw.close()
    with store.connect(path) as conn:
        assert row(conn)["my_spreads"] == "prior/molde"
        assert row(conn)["fingerprint"]


def test_report_filters_by_team_and_shows_the_sources(folder, tmp_path, capsys) -> None:
    record = json.loads(_RIVAL2.read_text(encoding="utf-8"))
    (folder / "a.json").write_text(json.dumps(record), encoding="utf-8")
    team = tmp_path / "t.txt"
    team.write_text(_TEAM)
    path = tmp_path / "x.db"
    args = ["ingest-dir", str(folder), "--db", str(path), "--team", str(team)]
    assert cli.main(args) == 0
    with store.connect(path) as conn:
        (one,) = {r[0] for r in conn.execute("SELECT team_hash FROM battles")}
    capsys.readouterr()
    assert cli.main(["report", "--db", str(path), "--team", one]) == 0
    out = capsys.readouterr().out
    assert "- Partidas: 2" in out
    assert "- Spreads de mi lado: equipo n=2" in out
