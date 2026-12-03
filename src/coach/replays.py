"""Battle records from replay files (.html, .log) in the logger's format.

A replay has no |request|, so my side is exact only with a team export. Chat and
join lines are dropped: the record keeps protocol only.
"""

import datetime
import hashlib
import html
import re
from pathlib import Path

from coach.analyze import _from_effect, _of_actor
from coach.battlelog import base_species, read_battle
from coach.facts import dex
from coach.facts.dex import to_id
from coach.ingest import load
from coach.parse import ParsedReplay, parse, parse_actor

SUFFIXES = {".html", ".htm", ".log"}
_REPLAY_ID = re.compile(r'name="replayid"\s+value="([a-z0-9-]+)"')
_NAME_ID = re.compile(r"(gen\d[a-z0-9]+-\d+)")
_RATING = re.compile(r"^\|raw\|(.+)'s rating: (\d+) &rarr; <strong>(\d+)<")
_PRIVATE = ("c", "c:", "chat", "j", "J", "l", "L", "n", "N", "inactive", "b", "B")
_SWAPS = {"trick", "switcheroo"}


def record_from_replay(path: Path, my_names: set[str]) -> dict:
    raw = load(str(path))
    lines = [x for x in raw.splitlines() if x.startswith("|")]
    log = "\n".join(x for x in lines if x.split("|")[1] not in _PRIVATE)
    replay = parse(log)
    if replay.winner is None and not any(x.split("|")[1] == "tie" for x in lines):
        raise ValueError("la partida no está terminada")
    mine = my_side(replay, my_names)
    rival = "p2" if mine == "p1" else "p1"
    ratings = {}
    for line in lines:
        if m := _RATING.match(line):
            name = to_id(html.unescape(m[1]))
            ratings[name] = {"before": int(m[2]), "after": int(m[3])}

    def player(pid: str) -> dict:
        name = replay.players[pid].name
        shown = replay.players[pid].rating
        before = int(shown) if shown and shown.isdigit() else None
        default = {"before": before, "after": None}
        return {"name": name, "rating": ratings.get(to_id(name), default)}

    won = replay.winner and to_id(replay.winner) == to_id(replay.players[mine].name)
    log_data = read_battle(replay)
    return {
        "version": 1,
        "source": "replay",
        "id": _battle_id(path, replay),
        "date": _date(lines, path),
        "format": _format(path, replay),
        "mySide": mine,
        "me": player(mine),
        "rival": player(rival),
        "result": "tie" if replay.winner is None else "win" if won else "loss",
        "forfeit": any("forfeited" in x for x in lines if x.startswith("|-message|")),
        "ots": rival in replay.sheets,
        "myFour": log_data.brought[mine],
        "rivalSets": rival_sets(replay, rival),
        "request": {"preview": None, "last": None},
        "log": log,
    }


def my_side(replay: ParsedReplay, my_names: set[str]) -> str:
    """The player named as me; else the only side whose HP is exact, since a
    replay saved from my client shows real HP on my side only."""
    if len(replay.players) < 2:
        raise ValueError("faltan jugadores en el log")
    named = [p for p, info in replay.players.items() if to_id(info.name) in my_names]
    if len(named) == 1:
        return named[0]
    exact = set()
    for turn in replay.turns:
        for ev in turn.events:
            if ev.kind in ("switch", "drag") and len(ev.args) > 2:
                top = ev.args[2].split()[0].partition("/")[2]
                if top.isdigit() and top != "100":
                    exact.add(ev.args[0][:2])
    if len(exact) != 1:
        raise ValueError("no se sabe cuál es mi lado; usa --me NOMBRE")
    return exact.pop()


def fingerprint(replay: ParsedReplay) -> str:
    """Same battle, same value, whoever saved it: HP and times do not count."""
    parts = [sorted(to_id(p.name) for p in replay.players.values())]
    for turn in replay.turns:
        for ev in turn.events:
            if ev.kind in ("switch", "drag", "move", "faint"):
                parts.append([turn.number, ev.kind, *ev.args[:2]])
    return hashlib.sha256(repr(parts).encode()).hexdigest()[:16]


def _battle_id(path: Path, replay: ParsedReplay) -> str:
    if path.suffix.lower() != ".log":
        found = _REPLAY_ID.search(path.read_text(encoding="utf-8"))
        if found:
            return f"battle-{found[1]}"
    named = _NAME_ID.search(path.stem)
    return f"battle-{named[1] if named else 'local-' + fingerprint(replay)}"


def _format(path: Path, replay: ParsedReplay) -> str | None:
    room = _battle_id(path, replay).split("-")[1]
    return room if room.startswith("gen") else to_id(replay.format or "") or None


def _date(lines: list[str], path: Path) -> str:
    stamp = next((x[4:].strip() for x in lines if x.startswith("|t:|")), "")
    seconds = int(stamp) if stamp.isdigit() else path.stat().st_mtime
    at = datetime.datetime.fromtimestamp(seconds, datetime.UTC)
    return at.strftime("%Y-%m-%dT%H:%M:%S.000Z")


def rival_sets(replay: ParsedReplay, rival: str) -> list[dict]:
    """What the rival showed, in the shape the extension's logger writes."""
    log = read_battle(replay)
    seen: dict[str, dict] = {}
    for detail in replay.team_preview.get(rival, []):
        seen[base_species(detail)] = _blank()
    for species in log.brought[rival]:
        seen.setdefault(species, _blank())
    for d in log.decisions:
        if d.side == rival and d.kind == "move" and not d.called and d.move:
            moves = seen.setdefault(d.species, _blank())["moves"]
            if d.move not in moves and to_id(d.move) != "struggle":
                moves.append(d.move)
    _collect_fields(replay, rival, seen)
    out = []
    for species, s in seen.items():
        sheet = next(
            (e for e in replay.sheets.get(rival, []) if e.species == species), None
        )
        brought = species in log.brought[rival]
        if not brought and sheet is None:
            continue
        row = {
            "species": species,
            "brought": brought,
            "ots": sheet is not None,
            "moves": list(sheet.moves) if sheet else s["moves"],
            "item": sheet.item if sheet else s["item"],
            "nature": sheet.nature if sheet else None,
            "formes": [{"forme": f, **_ability(f, a)} for f, a in s["formes"].items()],
        }
        if sheet:
            row |= {"ability": sheet.ability, "abilitySource": "ots"}
        else:
            row |= _ability(species, s["ability"])
        out.append(row)
    return out


def _blank() -> dict:
    return {"moves": [], "item": None, "ability": None, "formes": {}}


def _ability(forme: str, seen: str | None) -> dict:
    if seen:
        return {"ability": seen, "abilitySource": "revealed"}
    options = dex.possible_abilities(forme)
    if len(options) == 1:
        return {"ability": options[0], "abilitySource": "unique"}
    return {"ability": None, "abilitySource": None}


def _collect_fields(replay: ParsedReplay, rival: str, seen: dict[str, dict]) -> None:
    active: dict[str, str] = {}  # position -> forme on the field

    def entry(pos: str) -> dict | None:
        return seen.get(base_species(active[pos])) if pos in active else None

    for turn in replay.turns:
        for ev in turn.events:
            if not ev.args or ": " not in ev.args[0]:
                _field_effect(ev.args, None, rival, active, entry)
                continue
            side, pos, _ = parse_actor(ev.args[0])
            if side == rival and ev.kind in (
                "switch",
                "drag",
                "replace",
                "detailschange",
            ):
                active[pos] = ev.args[1].split(",", 1)[0].strip()
                found = entry(pos)
                if found and active[pos] != base_species(active[pos]):
                    found["formes"].setdefault(active[pos], None)
            found = entry(pos) if side == rival else None
            if found and len(ev.args) > 1:
                if ev.kind in ("-item", "-enditem") and not _swapped(ev.args):
                    found["item"] = ev.args[1]
                elif ev.kind == "-mega" and len(ev.args) > 2:
                    found["item"] = ev.args[2]
                elif ev.kind == "-ability":
                    _set_ability(found, active[pos], ev.args[1])
            _field_effect(ev.args, pos, rival, active, entry)


def _field_effect(args, pos, rival, active, entry) -> None:
    effect = _from_effect(args)
    if effect is None:
        return
    of = _of_actor(args)
    owner = of[1] if of else pos
    if owner is None or owner[:2] != rival or not (found := entry(owner)):
        return
    kind, name = effect
    if kind == "item":
        found["item"] = name
    else:
        _set_ability(found, active[owner], name)


def _set_ability(found: dict, forme: str, name: str) -> None:
    if forme == base_species(forme):
        found["ability"] = name
    else:
        found["formes"][forme] = name


def _swapped(args: list[str]) -> bool:
    return any(
        a.startswith("[from] move:") and to_id(a.split(":", 1)[1]) in _SWAPS
        for a in args
    )
