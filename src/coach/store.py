"""Local battle store (SQLite) fed by the extension's logger files.

One record per battle, keyed by the Showdown room id: ingesting the same folder
again changes nothing. The per-turn facts are the same bundle as `coach analyze`.
"""

import contextlib
import hashlib
import json
import sqlite3
from collections.abc import Iterator
from dataclasses import asdict, dataclass, field
from pathlib import Path

from coach import analyze as analyze_mod
from coach.battlelog import base_species, read_battle
from coach.facts import damage, dex, stats
from coach.facts.dex import to_id
from coach.facts.teams import TeamMember, parse_team
from coach.llm.schema import CoachReport
from coach.parse import ParsedReplay, parse
from coach.replays import SUFFIXES, fingerprint, record_from_replay

DEFAULT_DB = Path(__file__).resolve().parents[2] / "data" / "battles.db"

_SCHEMA = """
CREATE TABLE IF NOT EXISTS battles (
    id TEXT PRIMARY KEY, record_hash TEXT NOT NULL, date TEXT NOT NULL, format TEXT,
    my_side TEXT NOT NULL, me TEXT, rival TEXT,
    my_rating_before INTEGER, my_rating_after INTEGER,
    rival_rating_before INTEGER, rival_rating_after INTEGER,
    result TEXT NOT NULL, forfeit INTEGER NOT NULL, turns INTEGER NOT NULL,
    ots INTEGER NOT NULL, team_hash TEXT NOT NULL,
    my_spreads TEXT, fingerprint TEXT,
    my_six TEXT, my_four TEXT, my_lead TEXT,
    rival_six TEXT, rival_four TEXT, rival_lead TEXT,
    record TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS turns (
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    turn INTEGER NOT NULL, my_alive INTEGER, rival_alive INTEGER,
    my_hp REAL, rival_hp REAL, facts TEXT NOT NULL,
    PRIMARY KEY (battle_id, turn)
);
CREATE TABLE IF NOT EXISTS decisions (
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    turn INTEGER NOT NULL, seq INTEGER NOT NULL, mine INTEGER NOT NULL,
    pos TEXT, species TEXT, kind TEXT NOT NULL, move TEXT, target_pos TEXT,
    target TEXT, spread INTEGER, called INTEGER, reason TEXT,
    PRIMARY KEY (battle_id, turn, seq)
);
CREATE TABLE IF NOT EXISTS kos (
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    ord INTEGER NOT NULL, turn INTEGER NOT NULL, mine INTEGER NOT NULL,
    species TEXT, cause TEXT, source TEXT, by_mine INTEGER, by_species TEXT,
    PRIMARY KEY (battle_id, ord)
);
CREATE TABLE IF NOT EXISTS rival_sets (
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    species TEXT NOT NULL, brought INTEGER, ots INTEGER, moves TEXT, item TEXT,
    ability TEXT, ability_source TEXT, nature TEXT, formes TEXT,
    PRIMARY KEY (battle_id, species)
);
CREATE TABLE IF NOT EXISTS reviews (
    battle_id TEXT PRIMARY KEY REFERENCES battles(id) ON DELETE CASCADE,
    report TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS misplays (
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    ord INTEGER NOT NULL, turn INTEGER NOT NULL,
    what_happened TEXT, better_line TEXT, reasoning TEXT,
    PRIMARY KEY (battle_id, ord)
);
"""


@dataclass
class IngestResult:
    added: list[str] = field(default_factory=list)
    updated: list[str] = field(default_factory=list)
    unchanged: list[str] = field(default_factory=list)
    recomputed: list[str] = field(default_factory=list)
    errors: list[str] = field(default_factory=list)
    notes: list[str] = field(default_factory=list)


@contextlib.contextmanager
def connect(path: Path | str = DEFAULT_DB) -> Iterator[sqlite3.Connection]:
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.executescript(_SCHEMA)
    _migrate(db)
    try:
        yield db
    finally:
        db.close()


def _migrate(db: sqlite3.Connection) -> None:
    have = {r["name"] for r in db.execute("PRAGMA table_info(battles)")}
    with db:
        for column in ("my_spreads", "fingerprint"):
            if column not in have:
                db.execute(f"ALTER TABLE battles ADD COLUMN {column} TEXT")
        for r in db.execute(
            "SELECT id, record FROM battles WHERE fingerprint IS NULL"
        ).fetchall():
            record = json.loads(r["record"])
            db.execute(
                "UPDATE battles SET my_spreads = ?, fingerprint = ? WHERE id = ?",
                (my_spreads(record), fingerprint(parse(record["log"])), r["id"]),
            )


def load_records(
    source: Path,
    errors: list[str],
    my_names: frozenset[str] = frozenset(),
) -> list[dict]:
    """Every battle in a folder (or one file): logger records, full exports and
    replays. Repeated battles keep the copy that knows most about my side."""
    paths = sorted(source.iterdir()) if source.is_dir() else [source]
    found: list[dict] = []
    names = set(my_names)
    for path in (p for p in paths if p.suffix.lower() == ".json"):
        try:
            data = json.loads(path.read_text(encoding="utf-8"))
            for record in data["battles"] if "battles" in data else [data]:
                _check(record)
                found.append(record)
                names.add(to_id((record.get("me") or {}).get("name") or ""))
        except (ValueError, KeyError, TypeError) as exc:
            errors.append(f"{path.name}: {exc!r}")
    names.discard("")
    for path in (p for p in paths if p.suffix.lower() in SUFFIXES):
        try:
            record = record_from_replay(path, names)
            _check(record)
            found.append(record)
        except (ValueError, KeyError, TypeError, IndexError) as exc:
            errors.append(f"{path.name}: {exc!r}")
    best: dict[str, dict] = {}
    for record in found:
        old = best.get(record["id"])
        if old is None or _rank(record) > _rank(old):
            best[record["id"]] = record
    return sorted(best.values(), key=lambda r: r["date"])


def my_spreads(record: dict) -> str:
    """Where my side's spreads come from in the stored facts."""
    if _has_request(record):
        return "request"
    return "equipo" if record.get("team") else "prior/molde"


def _rank(record: dict) -> tuple[int, bool]:
    quality = ("prior/molde", "equipo", "request").index(my_spreads(record))
    return quality, record.get("source") != "replay"


def check_team(text: str) -> dict[str, TeamMember]:
    """The export, or ValueError with what makes it unusable."""
    team = parse_team(text)
    bad = [] if team else ["no hay ningún Pokémon"]
    for m in team.values():
        try:
            dex.species(m.species)
        except KeyError:
            bad.append(f"{m.species}: especie desconocida")
        sp = m.spread.sp
        if sum(sp.values()) > 66 or any(v > 32 for v in sp.values()):
            bad.append(f"{m.species}: Stat Points inválidos {sp}")
        if to_id(m.spread.nature or "") not in {to_id(n) for n in stats.NATURES} | {
            "serious",
            "hardy",
            "docile",
            "bashful",
            "quirky",
        }:
            bad.append(f"{m.species}: naturaleza {m.spread.nature}")
    if bad:
        raise ValueError("; ".join(bad))
    return team


def team_conflicts(record: dict, team: dict[str, TeamMember]) -> list[str]:
    """Why that export cannot be my team in this battle; empty when it fits the
    preview, the open sheet and every exact HP of the log."""
    replay, mine = parse(record["log"]), record["mySide"]
    six = {to_id(d.split(",", 1)[0]) for d in replay.team_preview.get(mine, [])}
    if six != set(team):
        return ["las seis especies no coinciden"]
    out = []
    for e in replay.sheets.get(mine, []):
        m = team[to_id(e.species)]
        for label, a, b in (
            ("objeto", e.item, m.spread.item),
            ("habilidad", e.ability, m.spread.ability),
            ("naturaleza", e.nature, m.spread.nature),
        ):
            if to_id(a or "") != to_id(b or ""):
                out.append(f"{e.species}: {label} {a} en la hoja, {b} en el export")
        if {to_id(x) for x in e.moves} != {to_id(x) for x in m.moves}:
            out.append(f"{e.species}: movimientos distintos")
    for species, top in _exact_hp(replay, mine).items():
        m = team.get(to_id(species))
        if m is None:
            continue
        base = dex.species(m.species).base_stats
        hp = stats.compute_stats(base, m.spread.sp, m.spread.nature)["hp"]
        if hp != top:
            out.append(f"{species}: {top} HP en el log, {hp} en el export")
    return out


def _exact_hp(replay: ParsedReplay, side: str) -> dict[str, int]:
    out: dict[str, int] = {}
    for turn in replay.turns:
        for ev in turn.events:
            if ev.kind in ("switch", "drag") and len(ev.args) > 2:
                top = ev.args[2].split()[0].partition("/")[2]
                if ev.args[0].startswith(side) and top.isdigit() and top != "100":
                    out[base_species(ev.args[1])] = int(top)
    return out


def _check(record: dict) -> None:
    if not isinstance(record, dict):
        raise ValueError("no es una partida")
    for key in ("id", "date", "mySide", "result", "log"):
        if not record.get(key):
            raise ValueError(f"falta el campo {key}")
    if record["mySide"] not in ("p1", "p2"):
        raise ValueError(f"mySide inválido: {record['mySide']}")


def _has_request(record: dict) -> bool:
    request = record.get("request") or {}
    return bool(request.get("preview") or request.get("last"))


def ingest_dir(
    db: sqlite3.Connection,
    source: Path,
    calc: damage.DamageCalculator,
    team: str | None = None,
    me: str | None = None,
    force: bool = False,
) -> IngestResult:
    result = IngestResult()
    names = (
        {to_id(me)}
        if me
        else {
            to_id(r["me"]) for r in db.execute("SELECT me FROM battles WHERE me <> ''")
        }
    )
    members = check_team(team) if team else None
    for record in load_records(source, result.errors, frozenset(names)):
        try:
            if members and not _has_request(record):
                conflicts = team_conflicts(record, members)
                if conflicts:
                    result.notes.append(
                        f"{record['id']}: --team no aplicado ({'; '.join(conflicts)})"
                    )
                else:
                    record = {**record, "team": team}
            status = ingest_record(db, record, calc, force)
        except (KeyError, ValueError, IndexError, TypeError) as exc:
            result.errors.append(f"{record['id']}: {exc!r}")
            continue
        getattr(result, status).append(record["id"])
    return result


def ingest_record(
    db: sqlite3.Connection,
    record: dict,
    calc: damage.DamageCalculator,
    force: bool = False,
) -> str:
    """With `force`, a battle that brings nothing new is computed again from the
    stored record, which may know more than the file. Its review is kept."""
    digest = hashlib.sha256(
        json.dumps(record, sort_keys=True, ensure_ascii=False).encode()
    ).hexdigest()
    replay = parse(record["log"])
    mark = fingerprint(replay)
    rows = db.execute(
        "SELECT id, record_hash, record FROM battles WHERE id = ?1 OR "
        # room ids identify a battle; a .log without one is matched by content
        "(fingerprint = ?2 AND (id LIKE 'battle-local-%' OR ?1 LIKE 'battle-local-%'))",
        (record["id"], mark),
    ).fetchall()
    recomputed = False
    for row in rows:
        # never trade exact data for a poorer copy
        stored = json.loads(row["record"])
        old = _rank(stored)
        worse = old > _rank(record)
        other = row["id"] != record["id"] and old == _rank(record)
        if row["record_hash"] == digest or worse or other:
            if not force:
                return "unchanged"
            record, digest, rows = stored, row["record_hash"], [row]
            replay, recomputed = parse(stored["log"]), True
            break

    team = team_of(record, replay)
    reports = analyze_mod.analyze(replay, calc, team, record["mySide"])
    with db:
        for row in rows:
            reviews = _reviews(db, row["id"]) if recomputed else {}
            db.execute("DELETE FROM battles WHERE id = ?", (row["id"],))
        _insert(db, record, digest, replay, reports)
        if recomputed:
            for table, saved in reviews.items():
                for values in saved:
                    _row(db, table, values)
    if recomputed:
        return "recomputed"
    return "updated" if rows else "added"


def _reviews(db: sqlite3.Connection, battle: str) -> dict[str, list[dict]]:
    return {
        table: [
            dict(r)
            for r in db.execute(f"SELECT * FROM {table} WHERE battle_id = ?", (battle,))
        ]
        for table in ("reviews", "misplays")
    }


def _insert(
    db: sqlite3.Connection,
    record: dict,
    digest: str,
    replay: ParsedReplay,
    reports: list[analyze_mod.TurnReport],
) -> None:
    mine = record["mySide"]
    rival = "p2" if mine == "p1" else "p1"
    log = read_battle(replay)
    me, foe = record.get("me") or {}, record.get("rival") or {}
    my_rating, foe_rating = me.get("rating") or {}, foe.get("rating") or {}

    def names(side: str) -> list[str]:
        return [d.split(",", 1)[0] for d in replay.team_preview.get(side, [])]

    values = {
        "id": record["id"],
        "record_hash": digest,
        "date": record["date"],
        "format": record.get("format"),
        "my_side": mine,
        "me": me.get("name"),
        "rival": foe.get("name"),
        "my_rating_before": my_rating.get("before"),
        "my_rating_after": my_rating.get("after"),
        "rival_rating_before": foe_rating.get("before"),
        "rival_rating_after": foe_rating.get("after"),
        "result": record["result"],
        "forfeit": int(bool(record.get("forfeit"))),
        "turns": max((t.number for t in replay.turns), default=0),
        "ots": int(rival in replay.sheets),
        "team_hash": team_hash(record, replay),
        "my_spreads": my_spreads(record),
        "fingerprint": fingerprint(replay),
        "my_six": _dump(names(mine)),
        "my_four": _dump(record.get("myFour") or log.brought[mine]),
        "my_lead": _dump(log.leads[mine]),
        "rival_six": _dump(names(rival)),
        "rival_four": _dump(log.brought[rival]),
        "rival_lead": _dump(log.leads[rival]),
        "record": _dump(record),
    }
    _row(db, "battles", values)
    bid = record["id"]
    facts = {r.turn: r for r in reports}
    for t in log.totals:
        _row(
            db,
            "turns",
            {
                "battle_id": bid,
                "turn": t.turn,
                "my_alive": t.alive[mine],
                "rival_alive": t.alive[rival],
                "my_hp": t.hp[mine],
                "rival_hp": t.hp[rival],
                "facts": _dump(asdict(facts[t.turn])),
            },
        )
    for d in log.decisions:
        _row(
            db,
            "decisions",
            {
                "battle_id": bid,
                "turn": d.turn,
                "seq": d.seq,
                "mine": int(d.side == mine),
                "pos": d.pos,
                "species": d.species,
                "kind": d.kind,
                "move": d.move,
                "target_pos": d.target_pos,
                "target": d.target,
                "spread": int(d.spread),
                "called": int(d.called),
                "reason": d.reason,
            },
        )
    for i, k in enumerate(log.kos):
        _row(
            db,
            "kos",
            {
                "battle_id": bid,
                "ord": i,
                "turn": k.turn,
                "mine": int(k.side == mine),
                "species": k.species,
                "cause": k.cause,
                "source": k.source,
                "by_mine": None if k.by_side is None else int(k.by_side == mine),
                "by_species": k.by_species,
            },
        )
    for s in record.get("rivalSets") or []:
        _row(
            db,
            "rival_sets",
            {
                "battle_id": bid,
                "species": s["species"],
                "brought": int(bool(s.get("brought"))),
                "ots": int(bool(s.get("ots"))),
                "moves": _dump(s.get("moves") or []),
                "item": s.get("item"),
                "ability": s.get("ability"),
                "ability_source": s.get("abilitySource"),
                "nature": s.get("nature"),
                "formes": _dump(s.get("formes") or []),
            },
        )


def _row(db: sqlite3.Connection, table: str, values: dict) -> None:
    cols = ", ".join(values)
    marks = ", ".join("?" * len(values))
    # table and columns are literals of this module, never input
    db.execute(f"INSERT INTO {table} ({cols}) VALUES ({marks})", list(values.values()))


def _dump(value) -> str:
    return json.dumps(value, ensure_ascii=False)


# --- my team -----------------------------------------------------------------


def request_pokemon(record: dict) -> list[dict]:
    request = record.get("request") or {}
    chosen = request.get("preview") or request.get("last") or {}
    return (chosen.get("side") or {}).get("pokemon") or []


def team_of(record: dict, replay: ParsedReplay) -> dict[str, TeamMember] | None:
    """My exact team: from the logged request, whose stats are solved back to Stat
    Points and nature (any solution gives the same final stats), or the export."""
    if not _has_request(record):
        return parse_team(record["team"]) if record.get("team") else None
    natures = {
        to_id(e.species): e.nature for e in replay.sheets.get(record["mySide"], [])
    }
    team: dict[str, TeamMember] = {}
    for p in request_pokemon(record):
        species = p["details"].split(",", 1)[0]
        top = p.get("condition", "").split(" ")[0].partition("/")[2]
        try:
            base = dex.species(species).base_stats
        except KeyError:
            continue
        final = dict(p.get("stats") or {})
        if top.isdigit():
            final["hp"] = int(top)
        solved = solve_spread(base, final, natures.get(to_id(species)))
        if solved is None:
            continue
        solved.item = p.get("item") or None
        solved.ability = p.get("baseAbility") or p.get("ability")
        team[to_id(species)] = TeamMember(species=species, spread=solved)
    return team or None


def solve_spread(
    base: dict[str, int], final: dict[str, int], nature: str | None = None
) -> stats.Spread | None:
    options = [nature] if nature else ["Serious", *(n.title() for n in stats.NATURES)]
    for option in options:
        sp: dict[str, int] = {}
        for stat, value in final.items():
            hit = next(
                (
                    n
                    for n in range(33)
                    if stats.stat_value(base[stat], n, option, stat) == value
                ),
                None,
            )
            if hit is None:
                break
            if hit:
                sp[stat] = hit
        else:
            if sum(sp.values()) <= 66:
                return stats.Spread(sp=sp, nature=option)
    return None


def team_hash(record: dict, replay: ParsedReplay) -> str:
    """Same six sets, same hash, whether they come from a request or a sheet."""
    sheet = replay.sheets.get(record["mySide"])
    if sheet:
        sets = [(e.species, e.item, e.ability, e.moves) for e in sheet]
    elif request := (record.get("request") or {}).get("preview"):
        sets = [
            (
                p["details"].split(",", 1)[0],
                p.get("item"),
                p.get("baseAbility"),
                p["moves"],
            )
            for p in request["side"]["pokemon"]
        ]
    elif record.get("team"):
        sets = [
            (m.species, m.spread.item, m.spread.ability, m.moves)
            for m in parse_team(record["team"]).values()
        ]
    else:
        sets = [
            (d.split(",", 1)[0], None, None, [])
            for d in replay.team_preview.get(record["mySide"], [])
        ]
    canon = sorted(
        [to_id(s), to_id(i or ""), to_id(a or ""), sorted(to_id(m) for m in moves)]
        for s, i, a, moves in sets
    )
    return hashlib.sha256(json.dumps(canon).encode()).hexdigest()[:10]


# --- reviews and own history --------------------------------------------------


def pending_reviews(db: sqlite3.Connection) -> list[str]:
    rows = db.execute(
        "SELECT id FROM battles WHERE id NOT IN (SELECT battle_id FROM reviews) "
        "ORDER BY date"
    )
    return [r["id"] for r in rows]


def get_record(db: sqlite3.Connection, battle_id: str) -> dict:
    row = db.execute("SELECT record FROM battles WHERE id = ?", (battle_id,)).fetchone()
    if row is None:
        raise KeyError(f"partida desconocida: {battle_id}")
    return json.loads(row["record"])


def save_review(db: sqlite3.Connection, battle_id: str, report: CoachReport) -> None:
    with db:
        db.execute("DELETE FROM reviews WHERE battle_id = ?", (battle_id,))
        db.execute("DELETE FROM misplays WHERE battle_id = ?", (battle_id,))
        _row(
            db,
            "reviews",
            {"battle_id": battle_id, "report": report.model_dump_json()},
        )
        for i, m in enumerate(report.misplays):
            _row(db, "misplays", {"battle_id": battle_id, "ord": i, **m.model_dump()})


def export_history(db: sqlite3.Connection) -> dict:
    """Rival sets seen and the result of each battle, with both fours and leads, in
    the format the extension imports. It merges by battle id, so importing twice or
    after a new game counts nothing twice."""
    sightings: dict[str, list[dict]] = {}
    for r in db.execute("SELECT * FROM rival_sets ORDER BY battle_id, rowid"):
        sightings.setdefault(r["battle_id"], []).append(
            {
                "species": r["species"],
                "brought": bool(r["brought"]),
                "ots": bool(r["ots"]),
                "moves": json.loads(r["moves"]),
                "item": r["item"],
                "ability": r["ability"],
                "abilitySource": r["ability_source"],
                "nature": r["nature"],
                "formes": json.loads(r["formes"]),
            }
        )
    games = {
        r["id"]: {
            "result": r["result"],
            "myFour": json.loads(r["my_four"] or "[]"),
            "myLead": json.loads(r["my_lead"] or "[]"),
            "rivalFour": json.loads(r["rival_four"] or "[]"),
            "rivalLead": json.loads(r["rival_lead"] or "[]"),
        }
        for r in db.execute("SELECT * FROM battles ORDER BY date, id")
    }
    return {
        "version": 2,
        "kind": "vgc-coach-history",
        "sightings": sightings,
        "games": games,
    }
