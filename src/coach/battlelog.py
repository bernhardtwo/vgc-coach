"""Decisions, KOs and team HP of a parsed battle, straight from its events.

Complements state.py (end-of-turn snapshots) with what the store and the report
need: who chose what, whether a switch was a choice, and who caused each KO.
"""

from dataclasses import dataclass, field

from coach.facts.dex import to_id
from coach.parse import ParsedReplay, parse_actor

_FORCED_EXIT = {
    "ejectbutton",
    "ejectpack",
    "redcard",
    "emergencyexit",
    "wimpout",
}


@dataclass
class Decision:
    turn: int
    seq: int
    side: str
    pos: str
    species: str
    kind: str  # "move" | "switch" | "pivot" | "replacement" | "drag" | "mega" | "cant"
    move: str | None = None
    target_pos: str | None = None
    target: str | None = None
    spread: bool = False
    called: bool = False  # used through another move or ability, not chosen
    reason: str | None = None  # for "cant"


@dataclass
class KO:
    turn: int
    seq: int
    side: str
    species: str
    cause: str  # "move" | "residual" | "unknown"
    source: str | None = None  # move name, or the residual effect
    by_side: str | None = None
    by_species: str | None = None


@dataclass
class TurnTotals:
    turn: int
    alive: dict[str, int]
    hp: dict[str, float]  # sum of % over the team brought; unseen Pokémon count 100


@dataclass
class BattleLog:
    decisions: list[Decision] = field(default_factory=list)
    kos: list[KO] = field(default_factory=list)
    totals: list[TurnTotals] = field(default_factory=list)
    leads: dict[str, list[str]] = field(default_factory=dict)
    brought: dict[str, list[str]] = field(default_factory=dict)


def base_species(details: str) -> str:
    name = details.split(",", 1)[0].strip()
    for suffix in ("-Mega-X", "-Mega-Y", "-Mega-Z", "-Mega"):
        if name.endswith(suffix):
            return name[: -len(suffix)]
    return name


def read_battle(replay: ParsedReplay, team_size: int = 4) -> BattleLog:
    return _Reader(team_size).run(replay)


class _Reader:
    def __init__(self, team_size: int) -> None:
        self.out = BattleLog(leads={"p1": [], "p2": []}, brought={"p1": [], "p2": []})
        self.size = team_size
        self.active: dict[str, str] = {}  # pos -> species
        self.first_seen: dict[str, bool] = {}  # pos -> its stint was the first
        self.hp: dict[tuple[str, str], float] = {}
        self.fainted: set[tuple[str, str]] = set()
        self.forced_exit: set[str] = set()
        self.last_move: Decision | None = None
        self.last_hit: dict[tuple[str, str], KO] = {}
        self.turn = 0
        self.seq = 0

    def run(self, replay: ParsedReplay) -> BattleLog:
        for turn in replay.turns:
            self.turn, self.seq = turn.number, 0
            self.last_move = None
            self.forced_exit.clear()
            for ev in turn.events:
                handler = _HANDLERS.get(ev.kind)
                if handler and ev.args:
                    handler(self, ev.args)
            self.out.totals.append(self._totals())
        return self.out

    def _totals(self) -> TurnTotals:
        alive, hp = {}, {}
        for side in ("p1", "p2"):
            down = sum(1 for s, _ in self.fainted if s == side)
            seen = [v for (s, _), v in self.hp.items() if s == side]
            alive[side] = self.size - down
            hp[side] = round(sum(seen) + 100 * max(0, self.size - len(seen)), 1)
        return TurnTotals(self.turn, alive, hp)

    def _decision(self, pos: str, kind: str, **extra) -> Decision:
        d = Decision(
            self.turn, self.seq, pos[:2], pos, self.active.get(pos, "?"), kind, **extra
        )
        self.seq += 1
        self.out.decisions.append(d)
        return d

    def _set_hp(self, pos: str, condition: str) -> None:
        species = self.active.get(pos)
        if species is None or not condition:
            return
        frac = condition.split()[0]
        key = (pos[:2], species)
        if "fnt" in condition:
            self.hp[key] = 0.0
        elif "/" in frac:
            cur, top = frac.split("/")
            self.hp[key] = round(int(cur) / int(top) * 100, 1)

    def on_switch(self, args: list[str], drag: bool = False) -> None:
        side, pos, _ = parse_actor(args[0])
        species = base_species(args[1])
        left = self.active.get(pos)
        self.active[pos] = species
        new = species not in self.out.brought[side]
        self.first_seen[pos] = new
        if new:
            self.out.brought[side].append(species)
        if len(args) > 2:
            self._set_hp(pos, args[2])
        if self.turn == 0:
            self.out.leads[side].append(species)
            return
        if drag:
            kind = "drag"
        elif left is not None and (side, left) in self.fainted:
            kind = "replacement"
        elif any(a.startswith("[from]") for a in args[3:]):
            kind = "pivot"
        elif pos in self.forced_exit:
            kind = "replacement"
        else:
            kind = "switch"
        d = self._decision(pos, kind)
        d.target, d.species = species, left or "?"

    def on_drag(self, args: list[str]) -> None:
        self.on_switch(args, drag=True)

    def on_replace(self, args: list[str]) -> None:
        side, pos, _ = parse_actor(args[0])
        shown, real = self.active.get(pos), base_species(args[1])
        if shown and self.first_seen.get(pos):
            brought = self.out.brought[side]
            if shown in brought:
                brought.remove(shown)
            if self.turn == 0 or shown in self.out.leads[side]:
                self.out.leads[side] = [
                    real if s == shown else s for s in self.out.leads[side]
                ]
            if (side, shown) in self.hp:
                self.hp[side, real] = self.hp.pop((side, shown))
        if real not in self.out.brought[side]:
            self.out.brought[side].append(real)
        self.active[pos] = real

    def on_move(self, args: list[str]) -> None:
        _, pos, _ = parse_actor(args[0])
        target_pos = target = None
        if len(args) > 2 and ": " in args[2]:
            _, target_pos, _ = parse_actor(args[2])
            target = self.active.get(target_pos)
        called = any(
            a.startswith("[from]") and "lockedmove" not in to_id(a) for a in args[2:]
        )
        self.last_move = self._decision(
            pos,
            "move",
            move=args[1],
            target_pos=target_pos,
            target=target,
            spread=any(a.startswith("[spread]") for a in args[2:]),
            called=called,
        )

    def on_cant(self, args: list[str]) -> None:
        _, pos, _ = parse_actor(args[0])
        d = self._decision(pos, "cant", move=args[2] if len(args) > 2 else None)
        d.reason = args[1] if len(args) > 1 else None

    def on_mega(self, args: list[str]) -> None:
        _, pos, _ = parse_actor(args[0])
        self._decision(pos, "mega", move=args[2] if len(args) > 2 else None)

    def on_damage(self, args: list[str]) -> None:
        side, pos, _ = parse_actor(args[0])
        species = self.active.get(pos)
        if species is None:
            return
        self._set_hp(pos, args[1] if len(args) > 1 else "")
        origin = next((a[6:].strip() for a in args[2:] if a.startswith("[from]")), None)
        of = next((a[4:].strip() for a in args[2:] if a.startswith("[of]")), None)
        hit = KO(self.turn, self.seq, side, species, "unknown")
        if origin is not None:
            hit.cause, hit.source = "residual", origin.split(":", 1)[-1].strip()
            if of:
                hit.by_side, of_pos, _ = parse_actor(of)
                hit.by_species = self.active.get(of_pos)
        elif self.last_move is not None:
            m = self.last_move
            hit.cause, hit.source = "move", m.move
            hit.by_side, hit.by_species = m.side, m.species
        self.last_hit[side, species] = hit

    def on_heal(self, args: list[str]) -> None:
        _, pos, _ = parse_actor(args[0])
        self._set_hp(pos, args[1] if len(args) > 1 else "")

    def on_faint(self, args: list[str]) -> None:
        side, pos, _ = parse_actor(args[0])
        species = self.active.get(pos)
        if species is None:
            return
        self.hp[side, species] = 0.0
        self.fainted.add((side, species))
        hit = self.last_hit.get((side, species))
        self_ko = self.last_move is not None and self.last_move.pos == pos
        if hit is None or hit.turn != self.turn:
            source = self.last_move.move if self_ko else None
            hit = KO(self.turn, self.seq, side, species, "unknown", source)
        self.out.kos.append(hit)

    def on_item_or_activate(self, args: list[str]) -> None:
        if len(args) > 1 and to_id(args[1].split(":", 1)[-1]) in _FORCED_EXIT:
            self.forced_exit.add(parse_actor(args[0])[1])


_HANDLERS = {
    "switch": _Reader.on_switch,
    "drag": _Reader.on_drag,
    "replace": _Reader.on_replace,
    "move": _Reader.on_move,
    "cant": _Reader.on_cant,
    "-mega": _Reader.on_mega,
    "-damage": _Reader.on_damage,
    "-heal": _Reader.on_heal,
    "-sethp": _Reader.on_heal,
    "faint": _Reader.on_faint,
    "-enditem": _Reader.on_item_or_activate,
    "-activate": _Reader.on_item_or_activate,
    "-ability": _Reader.on_item_or_activate,
}
