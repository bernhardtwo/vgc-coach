import json
import shutil
from pathlib import Path

import pytest

from coach import cli, store
from coach.battlelog import read_battle
from coach.facts import dex, stats
from coach.facts.damage import DamageCalculator
from coach.ingest import load
from coach.llm.client import LLMError
from coach.parse import parse

_FIXTURES = Path(__file__).resolve().parent / "fixtures"
_RIVAL2 = _FIXTURES / "regmd-bernhardtwo-rival2.json"
_RIVAL1 = _FIXTURES / "regmd-bernhardtwo-rival1.html"
_HP = {"Latias": 175, "Sinistcha": 178, "Incineroar": 202, "Heatran": 176}
_STATS = {  # copied by hand from my request: the fixture does not carry it
    "Latias": {"atk": 145, "def": 110, "spa": 117, "spd": 150, "spe": 144},
    "Sinistcha": {"atk": 72, "def": 158, "spa": 141, "spd": 116, "spe": 90},
    "Incineroar": {"atk": 135, "def": 126, "spa": 90, "spd": 140, "spe": 80},
    "Heatran": {"atk": 99, "def": 126, "spa": 200, "spd": 126, "spe": 121},
}


@pytest.fixture
def record() -> dict:
    return json.loads(_RIVAL2.read_text(encoding="utf-8"))


def with_request(record: dict) -> dict:
    pokemon = [
        {
            "details": f"{name}, L50",
            "condition": f"{_HP[name]}/{_HP[name]}",
            "stats": values,
            "item": "leftovers",
            "baseAbility": "levitate",
            "moves": ["protect"],
        }
        for name, values in _STATS.items()
    ]
    preview = {"teamPreview": True, "side": {"id": "p1", "pokemon": pokemon}}
    return {**record, "request": {"preview": preview, "last": None}}


@pytest.fixture
def db(tmp_path):
    with store.connect(tmp_path / "b.db") as conn:
        yield conn


def _ingest(db, folder: Path) -> store.IngestResult:
    with DamageCalculator() as calc:
        return store.ingest_dir(db, folder, calc)


def _write(folder: Path, name: str, data) -> None:
    (folder / name).write_text(json.dumps(data), encoding="utf-8")


def _one(db, sql: str, *args):
    return db.execute(sql, args).fetchone()


def test_ingest_stores_the_battle_and_is_idempotent(db, tmp_path, record) -> None:
    folder = tmp_path / "in"
    folder.mkdir()
    _write(folder, "a.json", record)
    _write(folder, "export.json", {"version": 1, "battles": [record]})
    assert _ingest(db, folder).added == [record["id"]]
    assert _ingest(db, folder).unchanged == [record["id"]]
    b = _one(db, "SELECT * FROM battles")
    assert (b["result"], b["turns"], b["rival"], b["ots"]) == (
        "loss",
        10,
        "rival2",
        0,
    )
    assert (b["my_rating_before"], b["my_rating_after"]) == (1040, 1025)
    assert json.loads(b["my_lead"]) == ["Latias", "Sinistcha"]
    assert json.loads(b["rival_lead"]) == ["Sneasler", "Latios"]
    assert _one(db, "SELECT COUNT(*) FROM turns")[0] == 11
    assert json.loads(_one(db, "SELECT facts FROM turns WHERE turn = 6")[0])["attacks"]


def test_kos_and_totals(db, tmp_path, record) -> None:
    _write(tmp_path, "a.json", record)
    _ingest(db, tmp_path)
    kos = db.execute("SELECT * FROM kos ORDER BY ord").fetchall()
    assert [(k["turn"], k["mine"], k["species"], k["source"]) for k in kos][:3] == [
        (2, 1, "Sinistcha", "Draco Meteor"),
        (4, 1, "Latias", "Flash Cannon"),
        (6, 0, "Heatran", "Earth Power"),
    ]
    t7 = _one(db, "SELECT * FROM turns WHERE turn = 7")
    assert (t7["my_alive"], t7["rival_alive"]) == (1, 2)


def test_residual_ko_is_not_credited_to_a_move() -> None:
    log = read_battle(parse(load(str(_RIVAL1))))
    sylveon = next(k for k in log.kos if k.species == "Sylveon")
    assert (sylveon.turn, sylveon.cause, sylveon.source) == (9, "residual", "brn")


def test_switch_kinds() -> None:
    log = read_battle(parse(load(str(_RIVAL2))))
    mine = [
        (d.turn, d.kind, d.species, d.target)
        for d in log.decisions
        if d.side == "p1" and d.kind in ("switch", "pivot", "replacement")
    ]
    assert mine == [
        (2, "replacement", "Sinistcha", "Incineroar"),
        (4, "pivot", "Incineroar", "Heatran"),
        (4, "replacement", "Latias", "Incineroar"),
    ]
    own = [
        (d.turn, d.target)
        for d in read_battle(parse(load(str(_RIVAL1)))).decisions
        if d.side == "p1" and d.kind == "switch"
    ]
    assert own == [(3, "Heatran")]


def test_eject_button_is_not_a_choice_and_illusion_is_not_brought() -> None:
    log = read_battle(
        parse(
            """|start
|switch|p1a: A|Aggron, L50|100/150
|switch|p2a: Garchomp|Garchomp, L50|100/100
|turn|1
|-enditem|p1a: A|Eject Button
|switch|p1a: B|Blissey, L50|300/300
|replace|p2a: Z|Zoroark, L50
"""
        )
    )
    assert log.decisions[0].kind == "replacement"
    assert log.brought["p2"] == ["Zoroark"]
    assert log.leads["p2"] == ["Zoroark"]


@pytest.mark.parametrize("name", _STATS)
def test_request_stats_solve_to_a_legal_spread(name: str) -> None:
    base = dex.species(name).base_stats
    final = {**_STATS[name], "hp": _HP[name]}
    spread = store.solve_spread(base, final)
    assert spread is not None and sum(spread.sp.values()) <= 66
    assert stats.compute_stats(base, spread.sp, spread.nature) == final


def test_impossible_stats_are_not_forced() -> None:
    base = dex.species("Heatran").base_stats
    assert store.solve_spread(base, {"spe": 999}) is None


def test_my_side_uses_the_exact_team_in_the_facts(db, tmp_path, record) -> None:
    _write(tmp_path, "a.json", with_request(record))
    _ingest(db, tmp_path)
    facts = json.loads(_one(db, "SELECT facts FROM turns WHERE turn = 5")[0])
    sources = {a["pos"]: a["spread_source"] for a in facts["actives"]}
    assert sources["p1b"] == "equipo"
    heatran = [e for e in facts["speed_order"] if e["pos"] == "p1b"]
    assert heatran[0]["speed"] == 121


def test_a_copy_without_request_does_not_replace_the_exact_one(
    db, tmp_path, record
) -> None:
    _write(tmp_path, "a.json", with_request(record))
    assert _ingest(db, tmp_path).added
    _write(tmp_path, "a.json", record)
    assert _ingest(db, tmp_path).unchanged
    _write(tmp_path, "b.json", with_request(record))
    assert store.load_records(tmp_path, [])[0]["request"]["preview"]


def test_team_hash_matches_between_request_and_sheet(record) -> None:
    html = load(str(_RIVAL1))
    replay = parse(html)
    sheet_record = {"mySide": "p1"}
    pokemon = [
        {
            "details": f"{e.species}, L50",
            "item": dex.to_id(e.item),
            "baseAbility": dex.to_id(e.ability),
            "moves": [dex.to_id(m) for m in e.moves][::-1],
        }
        for e in reversed(replay.sheets["p1"])
    ]
    request_record = {
        "mySide": "p1",
        "request": {"preview": {"side": {"pokemon": pokemon}}},
    }
    bare = parse("\n".join(x for x in html.splitlines() if "|showteam|" not in x))
    assert store.team_hash(sheet_record, replay) == store.team_hash(
        request_record, bare
    )
    assert store.team_hash({"mySide": "p1"}, bare) != store.team_hash(
        request_record, bare
    )


def test_bad_files_are_reported_and_the_rest_goes_in(db, tmp_path, record) -> None:
    (tmp_path / "broken.json").write_text("{", encoding="utf-8")
    _write(tmp_path, "other.json", {"hello": 1})
    _write(tmp_path, "list.json", [1])
    _write(tmp_path, "ok.json", record)
    result = _ingest(db, tmp_path)
    assert result.added == [record["id"]]
    assert len(result.errors) == 3


def test_history_export_matches_the_one_the_extension_test_imports(
    db, tmp_path
) -> None:
    for n in (2, 3, 5, 6, 7):
        shutil.copy(_FIXTURES / f"regmd-bernhardtwo-rival{n}.json", tmp_path)
    assert len(_ingest(db, tmp_path).added) == 5
    expected = (_FIXTURES / "history-export.json").read_text(encoding="utf-8")
    assert store.export_history(db) == json.loads(expected)


def test_history_export_is_per_battle(db, tmp_path, record) -> None:
    _write(tmp_path, "a.json", record)
    _ingest(db, tmp_path)
    data = store.export_history(db)
    assert data["kind"] == "vgc-coach-history"
    sets = {s["species"]: s for s in data["sightings"][record["id"]]}
    assert sets["Sneasler"]["item"] == "Psychic Seed"
    assert sets["Latios"]["moves"] == ["Draco Meteor", "Tailwind", "Luster Purge"]
    assert data["games"][record["id"]] == {
        "result": "loss",
        "myFour": record["myFour"],
        "myLead": ["Latias", "Sinistcha"],
        "rivalFour": ["Sneasler", "Latios", "Indeedee-F", "Heatran"],
        "rivalLead": ["Sneasler", "Latios"],
    }


class _Client:
    def __init__(self, reply: str | None) -> None:
        self.reply = reply
        self.calls = 0

    def complete(self, system: str, user: str, schema: dict) -> str:
        self.calls += 1
        if self.reply is None:
            raise LLMError("apagado")
        return self.reply


def test_review_stores_misplays_once(db, tmp_path, record) -> None:
    _write(tmp_path, "a.json", record)
    _ingest(db, tmp_path)
    reply = json.dumps(
        {
            "key_moments": [],
            "misplays": [
                {
                    "turn": 5,
                    "what_happened": "a",
                    "better_line": "b",
                    "reasoning": "c",
                }
            ],
            "takeaways": ["x", "y"],
        }
    )
    with DamageCalculator() as calc:
        assert cli._review_pending(db, calc, _Client(None)) is False
        assert store.pending_reviews(db) == [record["id"]]
        client = _Client(reply)
        assert cli._review_pending(db, calc, client) is True
        assert cli._review_pending(db, calc, client) is True
    assert client.calls == 1
    assert _one(db, "SELECT turn, better_line FROM misplays")[:] == (5, "b")


def test_cli_round_trip(tmp_path, record, capsys) -> None:
    folder = tmp_path / "in"
    folder.mkdir()
    _write(folder, "a.json", record)
    db, out = tmp_path / "x.db", tmp_path / "h.json"
    assert cli.main(["export-history", str(out), "--db", str(db)]) == 2
    assert cli.main(["ingest-dir", str(folder), "--db", str(db)]) == 0
    assert "1 nuevas" in capsys.readouterr().out
    assert cli.main(["export-history", str(out), "--db", str(db)]) == 0
    assert json.loads(out.read_text())["sightings"]
    assert cli.main(["ingest-dir", str(folder / "nope"), "--db", str(db)]) == 2
    shutil.rmtree(folder)


def _force(db, folder: Path) -> store.IngestResult:
    with DamageCalculator() as calc:
        return store.ingest_dir(db, folder, calc, force=True)


def test_force_recomputes_the_facts_and_keeps_the_review(db, tmp_path, record) -> None:
    folder = tmp_path / "in"
    folder.mkdir()
    _write(folder, "a.json", with_request(record))
    _ingest(db, folder)
    with db:
        db.execute("UPDATE turns SET facts = 'old'")
        db.execute("INSERT INTO reviews VALUES (?, 'r')", (record["id"],))
        db.execute(
            "INSERT INTO misplays VALUES (?, 0, 3, 'a', 'b', 'c')", (record["id"],)
        )
    assert _ingest(db, folder).unchanged == [record["id"]]
    assert db.execute("SELECT facts FROM turns").fetchone()[0] == "old"
    assert _force(db, folder).recomputed == [record["id"]]
    assert not db.execute("SELECT 1 FROM turns WHERE facts = 'old'").fetchone()
    assert db.execute("SELECT report FROM reviews").fetchone()[0] == "r"
    assert db.execute("SELECT turn FROM misplays").fetchone()[0] == 3


def test_force_never_trades_exact_data_for_a_poorer_copy(db, tmp_path, record) -> None:
    folder = tmp_path / "in"
    folder.mkdir()
    _write(folder, "a.json", with_request(record))
    _ingest(db, folder)
    _write(folder, "a.json", record)
    assert _force(db, folder).recomputed == [record["id"]]
    row = db.execute("SELECT my_spreads FROM battles").fetchone()
    assert row["my_spreads"] == "request"
