"""Per-turn reconstruction of the OBSERVED battle state from a ParsedReplay.

Doubles (VGC): two active Pokémon per side, slots ``a`` and ``b``. Only what the
log exposes is tracked — nothing is simulated or invented. Two honesty rules:

* HP is asymmetric. Your own Pokémon carry exact ``cur/max`` HP; the opponent's
  come as a percentage. We keep whichever the log gave (``exact`` flag) and never
  fabricate the missing one. A side is detected per HP token: a denominator other
  than 100 is real HP; ``/100`` is treated as a percentage.
* Illusion (Zoroark) is not fully resolved. The common case — a ``replace`` event
  revealing the disguise — flips the slot to the real species and raises an
  ``illusion`` flag plus a note; earlier attributions to the shown species stay as
  they were, marked ambiguous rather than rewritten.
"""

import copy
from dataclasses import dataclass, field, replace

from coach.battlelog import base_species
from coach.facts.dex import to_id
from coach.parse import (
    REVEAL_KINDS,
    ParsedReplay,
    Reveals,
    parse_actor,
    record_reveal,
)

_WEATHER = {
    "raindance": "rain",
    "primordialsea": "rain",
    "sunnyday": "sun",
    "desolateland": "sun",
    "sandstorm": "sand",
    "snow": "snow",
    "snowscape": "snow",
    "hail": "snow",
}
_TERRAIN = {
    "electricterrain": "electric",
    "grassyterrain": "grassy",
    "psychicterrain": "psychic",
    "mistyterrain": "misty",
}
_SIDE_CONDITIONS = {
    "tailwind": "tailwind",
    "reflect": "reflect",
    "lightscreen": "light_screen",
    "auroraveil": "aurora_veil",
}


@dataclass
class HP:
    cur: int
    max: int
    exact: bool
    fainted: bool = False


@dataclass
class Mon:
    pos: str
    species: str  # current species (mega/illusion resolved) — for facts lookups
    base_species: str  # species shown on switch-in — for reveal lookups
    level: int = 50
    hp: HP | None = None
    boosts: dict[str, int] = field(default_factory=dict)
    status: str | None = None
    fainted: bool = False
    illusion: bool = False
    electrified: bool = False  # its move of this turn is Electric

    @property
    def player(self) -> str:
        return self.pos[:2]


@dataclass
class SideState:
    player: str
    active: dict[str, Mon] = field(default_factory=dict)
    fainted: list[str] = field(default_factory=list)
    tailwind: bool = False
    reflect: bool = False
    light_screen: bool = False
    aurora_veil: bool = False


@dataclass
class FieldState:
    weather: str | None = None
    weather_raw: str | None = None
    terrain: str | None = None
    trick_room: bool = False


@dataclass
class MoveEvent:
    attacker_pos: str
    attacker: str
    move: str
    target_pos: str | None
    target: str | None
    attacker_mon: Mon | None = None  # move-time snapshot, for fact specs
    target_mon: Mon | None = None  # move-time snapshot (HP before the hit)
    from_hp: HP | None = None  # target HP just before the direct hit
    to_hp: HP | None = None  # target HP just after the direct hit
    tailwind: dict[str, bool] = field(default_factory=dict)  # per side, at move time
    trick_room: bool = False  # at move time
    weather: str | None = None  # at move time
    terrain: str | None = None  # at move time
    screens: dict[str, set[str]] = field(default_factory=dict)  # per side, move time
    outcome: str | None = None  # "falló" / "inmune" when no direct damage landed


@dataclass
class TurnState:
    number: int
    field: FieldState
    sides: dict[str, SideState]
    moves: list[MoveEvent] = field(default_factory=list)
    reveals: dict[str, Reveals] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    board: list[Mon] = field(default_factory=list)  # actives entering the turn
    # conditions entering the turn: they, not the end-of-turn ones, set its order
    entry_field: FieldState = field(default_factory=FieldState)
    entry_tailwind: dict[str, bool] = field(default_factory=dict)


def reconstruct(replay: ParsedReplay) -> list[TurnState]:
    fld = FieldState()
    sides = {"p1": SideState("p1"), "p2": SideState("p2")}
    reveals: dict[str, Reveals] = {}
    states: list[TurnState] = []

    for turn in replay.turns:
        notes: list[str] = []
        moves: list[MoveEvent] = []
        pending: MoveEvent | None = None
        for side in sides.values():
            for mon in side.active.values():
                mon.electrified = False
        for ev in turn.events:
            if ev.kind in REVEAL_KINDS:
                record_reveal(reveals, ev.kind, ev.args)
            pending = _apply(ev, fld, sides, moves, notes, pending)
        states.append(
            TurnState(
                number=turn.number,
                field=copy.deepcopy(fld),
                sides=copy.deepcopy(sides),
                moves=moves,
                reveals=copy.deepcopy(reveals),
                notes=notes,
            )
        )

    for i, ts in enumerate(states):
        src = states[i - 1] if i > 0 else ts
        ts.board = _flatten_actives(src.sides)
        ts.entry_field = src.field
        ts.entry_tailwind = {p: s.tailwind for p, s in src.sides.items()}
    return states


def _flatten_actives(sides: dict[str, SideState]) -> list[Mon]:
    board: list[Mon] = []
    for player in ("p1", "p2"):
        for slot in ("a", "b"):
            mon = sides[player].active.get(slot)
            if mon is not None:
                board.append(replace(copy.deepcopy(mon), electrified=False))
    return board


def _apply(
    ev,
    fld: FieldState,
    sides: dict[str, SideState],
    moves: list[MoveEvent],
    notes: list[str],
    pending: MoveEvent | None,
) -> MoveEvent | None:
    kind, args = ev.kind, ev.args
    if kind in ("switch", "drag"):
        _on_switch(sides, args)
    elif kind == "replace":
        _on_replace(sides, args, notes)
    elif kind == "detailschange":
        _on_detailschange(sides, args)
    elif kind == "move":
        return _on_move(fld, sides, args, moves)
    elif kind == "-damage":
        _on_damage(sides, args, pending)
    elif kind == "-heal":
        _on_heal(sides, args)
    elif kind == "faint":
        _on_faint(sides, args)
    elif kind in ("-boost", "-unboost"):
        _on_boost(sides, args, sign=1 if kind == "-boost" else -1)
    elif kind == "-status":
        _on_status(sides, args, cure=False)
    elif kind == "-curestatus":
        _on_status(sides, args, cure=True)
    elif kind == "-weather":
        _on_weather(fld, args)
    elif kind in ("-fieldstart", "-fieldend"):
        _on_field(fld, args, end=kind == "-fieldend")
    elif kind in ("-sidestart", "-sideend"):
        _on_side(sides, args, end=kind == "-sideend")
    elif kind == "-singleturn":
        mon = _mon_at(sides, args[0])
        if mon is not None and len(args) > 1:
            mon.electrified |= to_id(_strip_effect(args[1])) == "electrify"
    elif kind == "-miss" and pending is not None:
        pending.outcome = "falló"
    elif kind in ("-immune", "-fail") and pending is not None:
        pending.outcome = "inmune" if kind == "-immune" else "sin efecto"
    return pending


def _mon_at(sides: dict[str, SideState], token: str) -> Mon | None:
    player, pos, _ = parse_actor(token)
    slot = pos[2:3]
    side = sides.get(player)
    return side.active.get(slot) if side else None


def _species_of(detail: str) -> tuple[str, int]:
    parts = [p.strip() for p in detail.split(",")]
    species = parts[0]
    level = 50
    for p in parts[1:]:
        if p.startswith("L") and p[1:].isdigit():
            level = int(p[1:])
    return species, level


def _set_hp(mon: Mon, token: str) -> None:
    chunks = token.split()
    frac = chunks[0]
    fnt = "fnt" in chunks
    if "/" in frac:
        cur_s, max_s = frac.split("/")
        cur, mx = int(cur_s), int(max_s)
        mon.hp = HP(cur=cur, max=mx, exact=mx != 100, fainted=fnt or cur == 0)
    elif mon.hp is not None:
        mon.hp.cur = int(frac) if frac.lstrip("-").isdigit() else 0
        mon.hp.fainted = fnt or mon.hp.cur == 0


def _on_switch(sides: dict[str, SideState], args: list[str]) -> None:
    player, pos, _ = parse_actor(args[0])
    slot = pos[2:3]
    species, level = _species_of(args[1]) if len(args) > 1 else (args[0], 50)
    # a Mega that comes back shows its own forme; sheets and priors use the base
    base = base_species(species)
    mon = Mon(pos=pos, species=species, base_species=base, level=level)
    if len(args) > 2:
        _set_hp(mon, args[2])
    sides[player].active[slot] = mon


def _on_replace(sides: dict[str, SideState], args: list[str], notes: list[str]) -> None:
    mon = _mon_at(sides, args[0])
    if mon is None:
        return
    species, _ = _species_of(args[1]) if len(args) > 1 else (mon.species, 0)
    notes.append(
        f"Ilusión revelada en {mon.pos}: era {species}, no {mon.species}; "
        "atribuciones previas a ese hueco son ambiguas"
    )
    mon.species = species
    mon.base_species = species
    mon.illusion = True


def _on_detailschange(sides: dict[str, SideState], args: list[str]) -> None:
    mon = _mon_at(sides, args[0])
    if mon is not None and len(args) > 1:
        mon.species, _ = _species_of(args[1])


def _on_move(
    fld: FieldState,
    sides: dict[str, SideState],
    args: list[str],
    moves: list[MoveEvent],
) -> MoveEvent:
    attacker = _mon_at(sides, args[0])
    _, atk_pos, atk_name = parse_actor(args[0])
    target_pos = target_name = None
    target = None
    if len(args) > 2 and ": " in args[2]:
        _, target_pos, _ = parse_actor(args[2])
        target = _mon_at(sides, args[2])
        target_name = target.species if target else None
    mv = MoveEvent(
        attacker_pos=atk_pos,
        attacker=attacker.species if attacker else atk_name,
        move=args[1] if len(args) > 1 else "",
        target_pos=target_pos,
        target=target_name,
        attacker_mon=copy.deepcopy(attacker),
        target_mon=copy.deepcopy(target),
        tailwind={p: s.tailwind for p, s in sides.items()},
        trick_room=fld.trick_room,
        weather=fld.weather,
        terrain=fld.terrain,
        screens={
            p: {
                name
                for name in ("reflect", "light_screen", "aurora_veil")
                if getattr(s, name)
            }
            for p, s in sides.items()
        },
    )
    moves.append(mv)
    return mv


def _on_damage(
    sides: dict[str, SideState], args: list[str], pending: MoveEvent | None
) -> None:
    mon = _mon_at(sides, args[0])
    if mon is None:
        return
    incidental = any(a.startswith("[from]") for a in args[2:])
    before = copy.deepcopy(mon.hp)
    _set_hp(mon, args[1])
    if (
        pending is not None
        and not incidental
        and pending.to_hp is None
        and pending.target_pos == args[0].split(":", 1)[0]
    ):
        pending.from_hp = before
        pending.to_hp = copy.deepcopy(mon.hp)


def _on_heal(sides: dict[str, SideState], args: list[str]) -> None:
    mon = _mon_at(sides, args[0])
    if mon is not None and len(args) > 1:
        _set_hp(mon, args[1])


def _on_faint(sides: dict[str, SideState], args: list[str]) -> None:
    mon = _mon_at(sides, args[0])
    if mon is None:
        return
    mon.fainted = True
    if mon.hp is not None:
        mon.hp.cur = 0
        mon.hp.fainted = True
    player, _, _ = parse_actor(args[0])
    sides[player].fainted.append(mon.species)


def _on_boost(sides: dict[str, SideState], args: list[str], sign: int) -> None:
    mon = _mon_at(sides, args[0])
    if mon is None or len(args) < 3:
        return
    stat = args[1]
    amount = int(args[2]) if args[2].lstrip("-").isdigit() else 0
    mon.boosts[stat] = max(-6, min(6, mon.boosts.get(stat, 0) + sign * amount))


def _on_status(sides: dict[str, SideState], args: list[str], cure: bool) -> None:
    mon = _mon_at(sides, args[0])
    if mon is not None:
        mon.status = None if cure else (args[1] if len(args) > 1 else None)


def _on_weather(fld: FieldState, args: list[str]) -> None:
    token = args[0] if args else "none"
    fld.weather_raw = None if to_id(token) == "none" else token
    fld.weather = _WEATHER.get(to_id(token))


def _strip_effect(name: str) -> str:
    return name.split(":", 1)[1].strip() if ":" in name else name


def _on_field(fld: FieldState, args: list[str], end: bool) -> None:
    if not args:
        return
    eff = to_id(_strip_effect(args[0]))
    if eff == "trickroom":
        fld.trick_room = not end
    elif eff in _TERRAIN:
        fld.terrain = None if end else _TERRAIN[eff]


def _on_side(sides: dict[str, SideState], args: list[str], end: bool) -> None:
    if len(args) < 2:
        return
    player, _, _ = parse_actor(args[0])
    cond = _SIDE_CONDITIONS.get(to_id(_strip_effect(args[1])))
    side = sides.get(player)
    if cond and side is not None:
        setattr(side, cond, not end)
