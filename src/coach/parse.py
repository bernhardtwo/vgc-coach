"""Lightweight, line-by-line parser of the Pokémon Showdown sim protocol.

Captures the ordered event stream per turn plus a per-Pokémon registry of
revealed info (item / ability / mega). Full per-turn state reconstruction is out
of scope here (see spec-0000, Fase 1).
"""

import re
from dataclasses import dataclass, field


@dataclass
class PlayerInfo:
    pid: str
    name: str
    rating: str | None = None


@dataclass
class Event:
    kind: str
    args: list[str]


@dataclass
class Turn:
    number: int
    events: list[Event] = field(default_factory=list)


@dataclass
class Reveals:
    item: str | None = None
    ability: str | None = None
    mega: str | None = None


@dataclass
class SheetEntry:
    """One Pokémon of an open team sheet. Stat Points are never part of it."""

    species: str
    item: str | None
    ability: str | None
    moves: list[str]
    nature: str | None


@dataclass
class ParsedReplay:
    format: str | None = None
    gen: str | None = None
    gametype: str | None = None
    rules: list[str] = field(default_factory=list)
    players: dict[str, PlayerInfo] = field(default_factory=dict)
    team_preview: dict[str, list[str]] = field(default_factory=dict)
    turns: list[Turn] = field(default_factory=list)
    winner: str | None = None
    reveals: dict[str, Reveals] = field(default_factory=dict)
    sheets: dict[str, list[SheetEntry]] = field(default_factory=dict)


_NOISE = {
    "",
    "j",
    "l",
    "c",
    "c:",
    "t:",
    "inactive",
    "upkeep",
    "uhtml",
    "uhtmlchange",
    "raw",
    "rated",
    "clearpoke",
    "teampreview",
    "teamsize",
    "start",
    "-anim",
}

REVEAL_KINDS = {"-item", "-enditem", "-ability", "-mega", "detailschange"}


def parse(log: str) -> ParsedReplay:
    replay = ParsedReplay()
    current = Turn(number=0)
    replay.turns.append(current)

    for line in log.splitlines():
        if not line.startswith("|"):
            continue
        parts = line.split("|")
        kind = parts[1]
        args = parts[2:]

        if kind in _NOISE:
            continue
        if kind == "player":
            _handle_player(replay, args)
        elif kind == "poke":
            _handle_poke(replay, args)
        elif kind == "showteam" and len(args) > 1:
            replay.sheets[args[0]] = parse_sheet("|".join(args[1:]))
        elif kind == "gen":
            replay.gen = args[0] if args else None
        elif kind == "gametype":
            replay.gametype = args[0] if args else None
        elif kind == "tier":
            replay.format = args[0] if args else None
        elif kind == "rule" and args:
            replay.rules.append(args[0])
        elif kind == "turn":
            current = Turn(number=int(args[0]))
            replay.turns.append(current)
        elif kind == "win":
            replay.winner = args[0] if args else None
        else:
            current.events.append(Event(kind=kind, args=args))
            if kind in REVEAL_KINDS:
                record_reveal(replay.reveals, kind, args)

    return replay


def parse_actor(token: str) -> tuple[str, str, str]:
    """`"p1b: Mawile"` -> `("p1", "p1b", "Mawile")`."""
    if ": " in token:
        position, name = token.split(": ", 1)
    else:
        position, name = token, ""
    return position[:2], position, name


def parse_hp(token: str) -> tuple[int, int]:
    """`"50/100y"` -> `(50, 100)`. The letter is the colour of the bar."""
    cur, top = token.split("/")
    return int(cur), int(top.rstrip("gyr"))


def parse_sheet(packed: str) -> list[SheetEntry]:
    """Unpack a packed team: ``name|species|item|ability|moves|nature|...`` per
    Pokémon, joined by ``]``. Names come squashed ("FakeOut") and are respaced."""
    entries = []
    for chunk in packed.split("]"):
        f = chunk.split("|")
        if len(f) < 6 or not (f[1] or f[0]):
            continue
        entries.append(
            SheetEntry(
                species=f[1] or f[0],
                item=_respace(f[2]) or None,
                ability=_respace(f[3]) or None,
                moves=[_respace(m) for m in f[4].split(",") if m],
                nature=f[5] or None,
            )
        )
    return entries


def _respace(name: str) -> str:
    return re.sub(r"(?<=[a-z0-9])(?=[A-Z])|(?<=[A-Z])(?=[A-Z][a-z])", " ", name)


def _handle_player(replay: ParsedReplay, args: list[str]) -> None:
    if len(args) < 2 or not args[1]:
        return
    rating = args[3] if len(args) > 3 and args[3] else None
    replay.players[args[0]] = PlayerInfo(pid=args[0], name=args[1], rating=rating)


def _handle_poke(replay: ParsedReplay, args: list[str]) -> None:
    if len(args) < 2:
        return
    replay.team_preview.setdefault(args[0], []).append(args[1])


def record_reveal(reveals: dict[str, Reveals], kind: str, args: list[str]) -> None:
    if not args:
        return
    player, _, name = parse_actor(args[0])
    if not name:
        return
    entry = reveals.setdefault(f"{player}: {name}", Reveals())
    if kind in ("-item", "-enditem") and len(args) > 1:
        entry.item = args[1]
    elif kind == "-mega" and len(args) > 2:
        entry.item = args[2]
    elif kind == "-ability" and len(args) > 1:
        entry.ability = args[1]
    elif kind == "detailschange" and len(args) > 1:
        species = args[1].split(",", 1)[0].strip()
        # ponytail: en Reg M-B un detailschange es una Mega; otras formas no-Mega
        # no se marcan como mega.
        if "-Mega" in species or "-Primal" in species:
            entry.mega = species
