"""End-to-end per-turn fact bundle: parse -> state -> facts.

For every turn it computes, reusing the fact layer, the speed order of the four
actives and, for each damaging move, the type effectiveness plus the computed
damage range contrasted against the damage OBSERVED in the log. The
observed-vs-expected gap is the most useful signal for the coach; it is exposed
here, not interpreted.

The expected damage is fed correct, complete inputs so it is not underestimated:
final Champions stats (facts.stats), all revealed items/abilities applied
retroactively (an item's identity is constant), state boosts/drops, and the real
maxHP when the log gives it exactly. A Pokémon with no data uses the Champions
32/32/2 mold, never "max in everything". Every input is labelled known vs assumed
and the labels are carried up. The damage sidecar is reused for the whole run.
"""

from dataclasses import asdict, dataclass

from coach import priors
from coach.facts import damage, dex, speed, stats, types
from coach.facts.teams import TeamMember
from coach.parse import ParsedReplay, parse_actor
from coach.state import HP, Mon, MoveEvent, TurnState, reconstruct

_DMG_BOOSTS = ("atk", "def", "spa", "spd", "spe")


@dataclass
class SpreadHypothesis:
    nature: str
    sp: dict[str, int]
    weight: float  # renormalized among the kept hypotheses; sums to 1
    source: str  # "prior" — what the chaos marginal proposed (3c will reweight)


@dataclass
class ActiveOut:
    pos: str
    species: str
    hp: dict | None
    boosts: dict[str, int]
    status: str | None
    item: str | None
    item_source: str  # "revelado" | "equipo" | "prior" | "ninguno"
    ability: str | None
    ability_source: str  # "revelado" | "equipo" | "prior" | "molde"
    mega: str | None
    spread_source: str  # "equipo" | "prior" | "molde" | "desconocido"
    spread_hypotheses: list[SpreadHypothesis]  # >1 only for a rival's open spread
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
    max_hp_known: bool  # True: real maxHP; False: mold-assumed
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
    identity_uncertain: bool = False  # a slot here was a revealed Illusion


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


@dataclass
class _Resolved:
    """A Pokémon's resolved facts for a turn, with PER-FIELD provenance: item,
    ability and spread are sourced independently (a revealed item stands even when
    the spread is a prior). The spread also carries its hypothesis space."""

    species: dex.Species | None
    spread: stats.Spread | None
    final_stats: dict[str, int] | None
    item: str | None
    ability: str | None
    item_source: str  # "revelado" | "equipo" | "prior" | "ninguno"
    ability_source: str  # "revelado" | "equipo" | "prior" | "molde"
    spread_source: str  # "equipo" | "prior" | "molde" | "desconocido"
    hp_known: bool
    hypotheses: list[SpreadHypothesis]
    prior_source: str | None = None  # usage label when a field came from the prior


class RevealBook:
    """Item/ability reveals collected over the whole replay, with turn stamps.

    An item/ability identity is constant, so it applies to every turn. Resolution
    prefers the latest reveal at or before the asked turn and back-fills with the
    earliest later one — which keeps the Illusion case honest (a slot shown as the
    same species but revealing different items keeps each turn's own reveal).
    """

    def __init__(self) -> None:
        self._rows: dict[str, list[tuple[int, str, str]]] = {}

    def add(self, turn: int, key: str, field: str, value: str) -> None:
        if key and value:
            self._rows.setdefault(key, []).append((turn, field, value))

    def resolve(
        self, player: str, base_species: str, field: str, turn: int
    ) -> str | None:
        rows = [
            (t, v)
            for (t, f, v) in self._rows.get(f"{player}: {base_species}", [])
            if f == field
        ]
        if not rows:
            return None
        prior = [r for r in rows if r[0] <= turn]
        chosen = (
            max(prior, key=lambda r: r[0]) if prior else min(rows, key=lambda r: r[0])
        )
        return chosen[1]


def analyze(
    replay: ParsedReplay,
    calc: damage.DamageCalculator,
    team: dict[str, TeamMember] | None = None,
) -> list[TurnReport]:
    states = reconstruct(replay)
    book = _collect_reveals(replay)
    illusion = _illusion_reveals(replay)
    owner = _detect_owner(states)
    team = team or {}
    return [_turn_report(ts, calc, book, team, owner, illusion) for ts in states]


def report_to_dict(reports: list[TurnReport]) -> list[dict]:
    return [asdict(r) for r in reports]


def _detect_owner(states: list[TurnState]) -> str | None:
    """The player whose Pokémon show exact HP — i.e. whose replay this is."""
    for ts in states:
        for side in ts.sides.values():
            for mon in side.active.values():
                if mon.hp and mon.hp.exact:
                    return mon.player
    return None


def _collect_reveals(replay: ParsedReplay) -> RevealBook:
    book = RevealBook()
    for turn in replay.turns:
        for ev in turn.events:
            if not ev.args:
                continue
            player, _, name = parse_actor(ev.args[0])
            if ev.kind in ("-item", "-enditem") and len(ev.args) > 1:
                book.add(turn.number, f"{player}: {name}", "item", ev.args[1])
            elif ev.kind == "-ability" and len(ev.args) > 1:
                book.add(turn.number, f"{player}: {name}", "ability", ev.args[1])
            field_value = _from_effect(ev.args)
            if field_value:
                of = _of_actor(ev.args)
                key = f"{of[0]}: {of[2]}" if of else f"{player}: {name}"
                book.add(turn.number, key, field_value[0], field_value[1])
    return book


def _illusion_reveals(replay: ParsedReplay) -> dict[str, int]:
    """Position -> turn at which a `replace` unmasked an Illusion there. Attacks by
    (or against) that slot at or before the reveal turn have an uncertain identity."""
    reveals: dict[str, int] = {}
    for turn in replay.turns:
        for ev in turn.events:
            if ev.kind == "replace" and ev.args:
                _, pos, _ = parse_actor(ev.args[0])
                reveals[pos] = turn.number
    return reveals


def _from_effect(args: list[str]) -> tuple[str, str] | None:
    for a in args:
        if a.startswith("[from] item:"):
            return "item", a.split(":", 1)[1].strip()
        if a.startswith("[from] ability:"):
            return "ability", a.split(":", 1)[1].strip()
    return None


def _of_actor(args: list[str]) -> tuple[str, str, str] | None:
    for a in args:
        if a.startswith("[of] "):
            return parse_actor(a[len("[of] ") :])
    return None


def _turn_report(
    ts: TurnState,
    calc: damage.DamageCalculator,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
    illusion: dict[str, int],
) -> TurnReport:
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
        _active_out(mon, ts.number, book, team, owner)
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
        speed_order=_speed_order(ts, book, team, owner),
        attacks=[
            a
            for mv in ts.moves
            if (a := _attack_out(mv, ts, calc, book, team, owner, illusion))
        ],
        notes=list(ts.notes),
    )


def _hp_dict(hp: HP | None) -> dict | None:
    return asdict(hp) if hp is not None else None


def _resolve(
    mon: Mon,
    turn: int,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
) -> _Resolved:
    is_owner = owner is None or mon.player == owner
    member = team.get(dex.to_id(mon.base_species)) if (team and is_owner) else None
    try:
        species = dex.species(mon.species)
    except KeyError:
        species = None
    # certainty order for the spread: team > usage prior > 32/32/2 mold
    prior = None if member is not None else priors.get_prior(mon.base_species)
    prior_source = prior.source if prior is not None else None

    # spread: team > usage prior (top of its hypothesis space) > 32/32/2 mold
    hypotheses: list[SpreadHypothesis] = []
    if member is not None:
        spread, spread_source = member.spread, "equipo"
    elif prior is not None and prior.spreads:
        hypotheses = _hypotheses(prior)
        top = prior.spreads[0]
        spread, spread_source = (
            stats.Spread(sp=dict(top.sp), nature=top.nature),
            "prior",
        )
    elif species is not None:
        spread, spread_source = stats.default_mold(species), "molde"
    else:
        spread, spread_source = None, "desconocido"
    final_stats = (
        stats.compute_stats(species.base_stats, spread.sp, spread.nature)
        if species is not None and spread is not None
        else None
    )

    hp_known = spread_source == "equipo"
    if final_stats is not None and mon.hp and mon.hp.exact:
        final_stats["hp"] = mon.hp.max  # the log's exact HP wins over any spread
        hp_known = True

    item, item_source = _resolve_item(mon, member, book, turn, prior)
    ability, ability_source = _resolve_ability(mon, member, book, turn, species, prior)
    return _Resolved(
        species,
        spread,
        final_stats,
        item,
        ability,
        item_source,
        ability_source,
        spread_source,
        hp_known,
        hypotheses,
        prior_source,
    )


def _hypotheses(prior: priors.UsagePrior) -> list[SpreadHypothesis]:
    spreads = prior.spreads[:3]
    total = sum(s.pct for s in spreads) or 1.0
    return [
        SpreadHypothesis(s.nature, dict(s.sp), round(s.pct / total, 3), "prior")
        for s in spreads
    ]


def _resolve_item(
    mon: Mon,
    member: TeamMember | None,
    book: RevealBook,
    turn: int,
    prior: priors.UsagePrior | None,
) -> tuple[str | None, str]:
    revealed = book.resolve(mon.player, mon.base_species, "item", turn)
    if revealed:
        return revealed, "revelado"
    if member is not None and member.spread.item:
        return member.spread.item, "equipo"
    if prior is not None and prior.item:
        return prior.item, "prior"
    return None, "ninguno"


def _resolve_ability(
    mon: Mon,
    member: TeamMember | None,
    book: RevealBook,
    turn: int,
    species: dex.Species | None,
    prior: priors.UsagePrior | None,
) -> tuple[str | None, str]:
    # order: forme-fixed (observed mega) > revealed > team > usage prior > default
    if mon.species != mon.base_species and species is not None and species.abilities:
        return species.abilities[0], "revelado"  # the mega evolution was observed
    revealed = book.resolve(mon.player, mon.base_species, "ability", turn)
    if revealed:
        return revealed, "revelado"
    if member is not None and member.spread.ability:
        return member.spread.ability, "equipo"
    if prior is not None and prior.ability:
        return prior.ability, "prior"
    if species is not None and species.abilities:
        return species.abilities[0], "molde"  # generic dex default (assumed)
    return None, "molde"


def _active_out(
    mon: Mon,
    turn: int,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
) -> ActiveOut:
    r = _resolve(mon, turn, book, team, owner)
    mega = (
        mon.species if (mon.species != mon.base_species and not mon.illusion) else None
    )
    return ActiveOut(
        pos=mon.pos,
        species=mon.species,
        hp=_hp_dict(mon.hp),
        boosts=dict(mon.boosts),
        status=mon.status,
        item=r.item,
        item_source=r.item_source,
        ability=r.ability,
        ability_source=r.ability_source,
        mega=mega,
        spread_source=r.spread_source,
        spread_hypotheses=r.hypotheses,
        fainted=mon.fainted,
        illusion=mon.illusion,
    )


def _speed_order(
    ts: TurnState,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
) -> list[SpeedEntry]:
    entries: list[SpeedEntry] = []
    for mon in ts.board:
        r = _resolve(mon, ts.number, book, team, owner)
        if r.species is None or r.spread is None:
            entries.append(
                SpeedEntry(mon.pos, mon.species, None, ["especie desconocida"])
            )
            continue
        side = ts.sides[mon.player]
        spec = speed.SpeedSpec(
            species=mon.species,
            spe_sp=r.spread.sp.get("spe", 0),
            nature=r.spread.nature,
            item=r.item,
            ability=r.ability,
            boost=mon.boosts.get("spe", 0),
            status=mon.status,
        )
        field = speed.SpeedField(
            weather=ts.field.weather,
            terrain=ts.field.terrain,
            tailwind=side.tailwind,
            trick_room=ts.field.trick_room,
        )
        sv = speed.effective_speed(spec, field)
        note = f"spread {_spread_label(r.spread_source)}"
        if r.spread_source == "prior":
            note += " (hipótesis top)"
        entries.append(
            SpeedEntry(mon.pos, mon.species, sv.value, [*sv.assumptions, note])
        )

    known = [e for e in entries if e.speed is not None]
    known.sort(key=lambda e: e.speed, reverse=not ts.field.trick_room)
    return known + [e for e in entries if e.speed is None]


def _attack_out(
    mv: MoveEvent,
    ts: TurnState,
    calc: damage.DamageCalculator,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
    illusion: dict[str, int],
) -> AttackOut | None:
    try:
        md = dex.move(mv.move)
    except KeyError:
        return None
    if md.category == "Status":
        return None

    atk_r = (
        _resolve(mv.attacker_mon, ts.number, book, team, owner)
        if mv.attacker_mon
        else None
    )
    def_r = (
        _resolve(mv.target_mon, ts.number, book, team, owner) if mv.target_mon else None
    )
    expected, assumptions = _expected(md, mv, ts, calc, atk_r, def_r)
    uncertain, note = _identity(mv, ts.number, illusion)
    if note:
        assumptions = [*assumptions, note]
    return AttackOut(
        attacker_pos=mv.attacker_pos,
        attacker=mv.attacker,
        move=mv.move,
        category=md.category,
        target_pos=mv.target_pos,
        target=mv.target,
        type=_type_out(md, def_r),
        expected=expected,
        observed=_observed(mv),
        assumptions=assumptions,
        outcome=mv.outcome,
        identity_uncertain=uncertain,
    )


def _identity(
    mv: MoveEvent, turn: int, illusion: dict[str, int]
) -> tuple[bool, str | None]:
    for pos, who in ((mv.attacker_pos, "atacante"), (mv.target_pos, "objetivo")):
        reveal_turn = illusion.get(pos) if pos else None
        if reveal_turn is not None and reveal_turn >= turn:
            return True, (
                f"identidad incierta del {who}: posible Ilusión (Zoroark), "
                f"revelada en T{reveal_turn}"
            )
    return False, None


def _type_out(md: dex.MoveData, def_r: _Resolved | None) -> TypeOut | None:
    if def_r is None or def_r.species is None:
        return None
    tf = types.effectiveness(
        md.type, def_r.species.types, defender_ability=def_r.ability
    )
    return TypeOut(md.type, tf.multiplier, tf.label, tf.notes)


def _expected(
    md: dex.MoveData,
    mv: MoveEvent,
    ts: TurnState,
    calc: damage.DamageCalculator,
    atk_r: _Resolved | None,
    def_r: _Resolved | None,
) -> tuple[ExpectedDamage | None, list[str]]:
    if atk_r is None or def_r is None:
        return None, []
    if atk_r.final_stats is None or def_r.final_stats is None:
        return None, ["especie fuera del dex: daño no calculado"]
    try:
        facts = calc.calc(
            _to_pokemon(mv.attacker_mon, atk_r),
            _to_pokemon(mv.target_mon, def_r),
            mv.move,
            _to_field(ts, mv.target_mon.pos[:2]),
        )
    except RuntimeError as exc:
        return None, [f"daño no disponible ({exc})"]
    expected = ExpectedDamage(
        min_damage=facts.min_damage,
        max_damage=facts.max_damage,
        min_pct=facts.min_pct,
        max_pct=facts.max_pct,
        defender_max_hp=facts.defender_max_hp,
        max_hp_known=def_r.hp_known,
        ko_text=facts.ko_text,
        desc=facts.desc,
    )
    return expected, _assumptions(mv, atk_r, def_r)


def _spread_label(source: str) -> str:
    return {"equipo": "del equipo", "prior": "prior", "molde": "molde 32/32/2"}.get(
        source, "desconocido"
    )


def _field_provenance(name: str, r: _Resolved) -> str:
    spread = f"spread {_spread_label(r.spread_source)}"
    if r.spread_source == "prior" and r.hypotheses:
        spread += (
            f" (top de {len(r.hypotheses)} hipótesis, "
            f"peso {r.hypotheses[0].weight:.0%})"
        )
    fields = [spread, f"habilidad {r.ability_source}"]
    if r.item:
        fields.append(f"objeto {r.item_source}")
    line = f"{name}: " + " · ".join(fields)
    if [r.spread_source, r.ability_source, r.item_source].count("prior") >= 2:
        line += " — combinación de marginales del usage, no un set real"
    return line


def _assumptions(mv: MoveEvent, atk_r: _Resolved, def_r: _Resolved) -> list[str]:
    notes = [
        _field_provenance(mv.attacker, atk_r),
        _field_provenance(mv.target, def_r),
    ]
    if def_r.hp_known:
        notes.append("porcentajes contra el HP real del defensor")
    else:
        notes.append(
            "maxHP del defensor estimado: esperado% y observado% usan denominadores "
            "distintos; no los compares ingenuamente"
        )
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


def _to_pokemon(mon: Mon, r: _Resolved) -> damage.Pokemon:
    boosts = {k: v for k, v in mon.boosts.items() if k in _DMG_BOOSTS and v}
    return damage.Pokemon(
        species=mon.species,
        level=mon.level,
        item=r.item,
        ability=r.ability,
        boosts=boosts or None,
        status=mon.status,
        stats=r.final_stats,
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
