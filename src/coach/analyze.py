"""End-to-end per-turn fact bundle: parse -> state -> facts.

For every turn it computes, reusing the existing fact layer, the speed order of
the four actives, and for each damaging move the type effectiveness plus the
computed damage range contrasted against the damage actually OBSERVED in the log.
The observed-vs-expected gap is the most useful signal for the coach; it is only
exposed here, not yet interpreted. Every assumption from speed.py/damage.py is
carried up rather than buried.

One long-lived damage sidecar is reused for the whole run (passed in by the
caller). Unknown spreads are never invented: the damage calc runs with its
neutral defaults and that assumption is stated on every attack.
"""

from dataclasses import asdict, dataclass

from coach.facts import damage, dex, speed, types
from coach.parse import ParsedReplay, Reveals
from coach.state import HP, Mon, MoveEvent, TurnState, reconstruct

_DMG_BOOSTS = ("atk", "def", "spa", "spd", "spe")
_SPREAD_NOTE = "EVs/naturaleza/IVs no revelados (Atk/Def/SpA/SpD: 0 EV, neutra, 31 IV)"


@dataclass
class ActiveOut:
    pos: str
    species: str
    hp: dict | None
    boosts: dict[str, int]
    status: str | None
    item: str | None
    ability: str | None
    mega: str | None
    fainted: bool
    illusion: bool


@dataclass
class SpeedEntry:
    pos: str
    species: str
    speed: int | None
    assumptions: list[str]


@dataclass
class TypeOut:
    move_type: str
    multiplier: float
    label: str
    notes: list[str]


@dataclass
class ExpectedDamage:
    min_damage: int
    max_damage: int
    min_pct: float
    max_pct: float
    defender_max_hp: int  # denominator the percentages are taken against
    max_hp_known: bool  # True: real maxHP; False: assumed neutral spread
    ko_text: str | None
    desc: str | None


@dataclass
class ObservedDamage:
    from_hp: dict | None
    to_hp: dict | None
    delta: int | None
    pct: float | None  # against vs_max_hp (real) when exact, else against 100
    vs_max_hp: int | None  # real maxHP when exact; None when only a percentage
    exact: bool
    unit: str  # "hp" | "%"


@dataclass
class AttackOut:
    attacker_pos: str
    attacker: str
    move: str
    category: str
    target_pos: str | None
    target: str | None
    type: TypeOut | None
    expected: ExpectedDamage | None
    observed: ObservedDamage | None
    assumptions: list[str]
    outcome: str | None


@dataclass
class SideOut:
    tailwind: bool
    reflect: bool
    light_screen: bool
    aurora_veil: bool
    fainted: list[str]


@dataclass
class TurnReport:
    turn: int
    label: str
    weather: str | None
    weather_raw: str | None
    terrain: str | None
    trick_room: bool
    sides: dict[str, SideOut]
    actives: list[ActiveOut]
    speed_order: list[SpeedEntry]
    attacks: list[AttackOut]
    notes: list[str]


def analyze(replay: ParsedReplay, calc: damage.DamageCalculator) -> list[TurnReport]:
    return [_turn_report(ts, calc) for ts in reconstruct(replay)]


def report_to_dict(reports: list[TurnReport]) -> list[dict]:
    return [asdict(r) for r in reports]


def _turn_report(ts: TurnState, calc: damage.DamageCalculator) -> TurnReport:
    sides = {
        p: SideOut(
            tailwind=s.tailwind,
            reflect=s.reflect,
            light_screen=s.light_screen,
            aurora_veil=s.aurora_veil,
            fainted=list(s.fainted),
        )
        for p, s in ts.sides.items()
    }
    actives = [
        _active_out(mon, ts.reveals)
        for player in ("p1", "p2")
        for slot in ("a", "b")
        if (mon := ts.sides[player].active.get(slot)) is not None
    ]
    return TurnReport(
        turn=ts.number,
        label="inicio" if ts.number == 0 else f"turno {ts.number}",
        weather=ts.field.weather,
        weather_raw=ts.field.weather_raw,
        terrain=ts.field.terrain,
        trick_room=ts.field.trick_room,
        sides=sides,
        actives=actives,
        speed_order=_speed_order(ts),
        attacks=[a for mv in ts.moves if (a := _attack_out(mv, ts, calc))],
        notes=list(ts.notes),
    )


def _reveal(reveals: dict[str, Reveals], pos: str, base_species: str) -> Reveals | None:
    return reveals.get(f"{pos[:2]}: {base_species}")


def _hp_dict(hp: HP | None) -> dict | None:
    return asdict(hp) if hp is not None else None


def _active_out(mon: Mon, reveals: dict[str, Reveals]) -> ActiveOut:
    rev = _reveal(reveals, mon.pos, mon.base_species)
    return ActiveOut(
        pos=mon.pos,
        species=mon.species,
        hp=_hp_dict(mon.hp),
        boosts=dict(mon.boosts),
        status=mon.status,
        item=rev.item if rev else None,
        ability=rev.ability if rev else None,
        mega=rev.mega if rev else None,
        fainted=mon.fainted,
        illusion=mon.illusion,
    )


def _speed_order(ts: TurnState) -> list[SpeedEntry]:
    fld = speed.SpeedField(
        weather=ts.field.weather,
        terrain=ts.field.terrain,
        trick_room=ts.field.trick_room,
    )
    entries: list[SpeedEntry] = []
    for mon in ts.board:
        rev = _reveal(ts.reveals, mon.pos, mon.base_species)
        side = ts.sides[mon.pos[:2]]
        spec = speed.SpeedSpec(
            species=mon.species,
            level=mon.level,
            spe_ev=None,
            item=rev.item if rev else None,
            ability=rev.ability if rev else None,
            boost=mon.boosts.get("spe", 0),
            status=mon.status,
        )
        mon_field = speed.SpeedField(
            weather=fld.weather,
            terrain=fld.terrain,
            tailwind=side.tailwind,
            trick_room=fld.trick_room,
        )
        try:
            sv = speed.effective_speed(spec, mon_field)
            entries.append(SpeedEntry(mon.pos, mon.species, sv.value, sv.assumptions))
        except KeyError as exc:
            entries.append(SpeedEntry(mon.pos, mon.species, None, [str(exc)]))

    known = [e for e in entries if e.speed is not None]
    known.sort(key=lambda e: e.speed, reverse=not ts.field.trick_room)
    unknown = [e for e in entries if e.speed is None]
    return known + unknown


def _attack_out(
    mv: MoveEvent, ts: TurnState, calc: damage.DamageCalculator
) -> AttackOut | None:
    try:
        md = dex.move(mv.move)
    except KeyError:
        return None
    if md.category == "Status":
        return None

    type_out = _type_out(md, mv, ts)
    expected, assumptions = _expected(md, mv, ts, calc)
    return AttackOut(
        attacker_pos=mv.attacker_pos,
        attacker=mv.attacker,
        move=mv.move,
        category=md.category,
        target_pos=mv.target_pos,
        target=mv.target,
        type=type_out,
        expected=expected,
        observed=_observed(mv),
        assumptions=assumptions,
        outcome=mv.outcome,
    )


def _type_out(md: dex.MoveData, mv: MoveEvent, ts: TurnState) -> TypeOut | None:
    if mv.target_mon is None:
        return None
    try:
        sp = dex.species(mv.target_mon.species)
    except KeyError:
        return None
    rev = _reveal(ts.reveals, mv.target_mon.pos, mv.target_mon.base_species)
    tf = types.effectiveness(
        md.type, sp.types, defender_ability=rev.ability if rev else None
    )
    return TypeOut(md.type, tf.multiplier, tf.label, tf.notes)


def _expected(
    md: dex.MoveData, mv: MoveEvent, ts: TurnState, calc: damage.DamageCalculator
) -> tuple[ExpectedDamage | None, list[str]]:
    if mv.attacker_mon is None or mv.target_mon is None:
        return None, []
    defender_player = mv.target_mon.pos[:2]
    thp = mv.target_mon.hp
    known_max = thp.max if (thp is not None and thp.exact) else None
    try:
        facts = calc.calc(
            _to_pokemon(mv.attacker_mon, ts.reveals),
            _to_pokemon(mv.target_mon, ts.reveals, max_hp=known_max),
            mv.move,
            _to_field(ts, defender_player),
        )
    except RuntimeError as exc:
        return None, [f"daño no disponible ({exc})"]
    expected = ExpectedDamage(
        min_damage=facts.min_damage,
        max_damage=facts.max_damage,
        min_pct=facts.min_pct,
        max_pct=facts.max_pct,
        defender_max_hp=facts.defender_max_hp,
        max_hp_known=facts.max_hp_known,
        ko_text=facts.ko_text,
        desc=facts.desc,
    )
    return expected, _assumptions(mv, ts, known_max)


def _assumptions(mv: MoveEvent, ts: TurnState, known_max: int | None) -> list[str]:
    notes = [_SPREAD_NOTE]
    if known_max is not None:
        notes.append(
            f"HP del defensor: {known_max} real (Def/SpD aún asumidos); "
            "porcentajes contra el HP real"
        )
    else:
        notes.append(
            "maxHP del defensor asumido: esperado% va contra maxHP asumido y "
            "observado% contra el HP real (desconocido); no comparar directamente"
        )
    unrevealed = [
        who
        for who, mon in (("atacante", mv.attacker_mon), ("defensor", mv.target_mon))
        if mon is not None
        and not getattr(_reveal(ts.reveals, mon.pos, mon.base_species), "ability", None)
    ]
    if unrevealed:
        notes.append("habilidad asumida (no revelada): " + ", ".join(unrevealed))
    return notes


def _observed(mv: MoveEvent) -> ObservedDamage | None:
    if mv.from_hp is None or mv.to_hp is None:
        return None
    delta = mv.from_hp.cur - mv.to_hp.cur
    max_hp = mv.to_hp.max
    return ObservedDamage(
        from_hp=_hp_dict(mv.from_hp),
        to_hp=_hp_dict(mv.to_hp),
        delta=delta,
        pct=round(delta / max_hp * 100, 1) if max_hp else None,
        vs_max_hp=max_hp if mv.to_hp.exact else None,
        exact=mv.to_hp.exact,
        unit="hp" if mv.to_hp.exact else "%",
    )


def _to_pokemon(
    mon: Mon, reveals: dict[str, Reveals], max_hp: int | None = None
) -> damage.Pokemon:
    rev = _reveal(reveals, mon.pos, mon.base_species)
    boosts = {k: v for k, v in mon.boosts.items() if k in _DMG_BOOSTS and v}
    return damage.Pokemon(
        species=mon.species,
        level=mon.level,
        item=rev.item if rev else None,
        ability=rev.ability if rev else None,
        boosts=boosts or None,
        status=mon.status,
        max_hp=max_hp,
    )


def _to_field(ts: TurnState, defender_player: str) -> damage.Field:
    side = ts.sides[defender_player]
    screens: dict = {}
    if side.reflect:
        screens["isReflect"] = True
    if side.light_screen:
        screens["isLightScreen"] = True
    if side.aurora_veil:
        screens["isAuroraVeil"] = True
    return damage.Field(
        weather=ts.field.weather.capitalize() if ts.field.weather else None,
        terrain=ts.field.terrain.capitalize() if ts.field.terrain else None,
        game_type="Doubles",
        defender_side=screens or None,
    )
