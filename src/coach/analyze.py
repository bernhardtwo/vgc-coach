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

from dataclasses import asdict, dataclass, field

from coach import priors
from coach.battlelog import base_species
from coach.facts import damage, dex, movetype, speed, stats, types
from coach.facts.teams import TeamMember
from coach.parse import ParsedReplay, SheetEntry, parse_actor
from coach.state import HP, Mon, MoveEvent, TurnState, reconstruct

_DMG_BOOSTS = ("atk", "def", "spa", "spd", "spe")


@dataclass
class SpreadHypothesis:
    nature: str
    sp: dict[str, int]
    weight: float  # prior weight (3b), renormalized among kept hypotheses; sums to 1
    source: str  # "prior" — the chaos marginal that proposed it
    posterior: float = 0.0  # 3c weight after the replay evidence; sums to 1


@dataclass
class ActiveOut:
    pos: str
    species: str
    hp: dict | None
    boosts: dict[str, int]
    status: str | None
    item: str | None
    item_source: str  # "revelado" | "ots" | "equipo" | "prior" | "ninguno"
    ability: str | None
    ability_source: str  # "revelado" | "ots" | "equipo" | "prior" | "molde"
    nature: str | None
    nature_source: str  # "ots" | "equipo" | "prior" | "molde" | "desconocido"
    mega: str | None
    spread_source: str  # "equipo" | "prior" | "molde" | "desconocido"
    spread_hypotheses: list[SpreadHypothesis]  # >1 only for a rival's open spread
    spread_trace: list[str]  # 3c: short notes of what evidence moved the weights
    spread_read: str | None  # 3c: coach-language conclusion (no weights/names)
    fainted: bool
    illusion: bool
    ots_moves: list[str]  # full moveset when the team sheet is open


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
    # "aproximado: habilidad X no modelada", one per ability the calc ignores
    approximate: list[str] = field(default_factory=list)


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
    speed_trick_room: bool  # Trick Room when the turn's order was decided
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
    item_source: str  # "revelado" | "ots" | "equipo" | "prior" | "ninguno"
    ability_source: str  # "revelado" | "ots" | "equipo" | "prior" | "molde"
    spread_source: str  # "equipo" | "prior" | "molde" | "desconocido"
    nature_source: str  # "ots" | "equipo" | "prior" | "molde" | "desconocido"
    hp_known: bool
    hypotheses: list[SpreadHypothesis]
    sheet: SheetEntry | None = None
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
        self._sheets: dict[tuple[str, str], SheetEntry] = {}

    def add_sheet(self, player: str, entry: SheetEntry) -> None:
        self._sheets[player, dex.to_id(entry.species)] = entry

    def sheet(self, player: str, species: str) -> SheetEntry | None:
        return self._sheets.get((player, dex.to_id(species)))

    def add(self, turn: int, key: str, field: str, value: str) -> None:
        if key and value:
            self._rows.setdefault(key, []).append((turn, field, value))

    def items(self, player: str, base_species: str) -> set[str]:
        """Every item of that Pokémon the log or its sheet gave away."""
        rows = self._rows.get(f"{player}: {base_species}", [])
        sheet = self.sheet(player, base_species)
        own = {sheet.item} if sheet and sheet.item else set()
        return own | {v for _, f, v in rows if f == "item"}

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
    owner: str | None = None,
) -> list[TurnReport]:
    states = reconstruct(replay)
    book = _collect_reveals(replay)
    illusion = _illusion_reveals(replay)
    owner = owner or _detect_owner(states)
    team = team or {}
    estimates = _bayesian_update(states, calc, book, team, owner, illusion)
    return [
        _turn_report(ts, calc, book, team, owner, illusion, estimates) for ts in states
    ]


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
    for player, entries in replay.sheets.items():
        for entry in entries:
            book.add_sheet(player, entry)
    for turn in replay.turns:
        for ev in turn.events:
            if not ev.args:
                continue
            player, _, name = parse_actor(ev.args[0])
            if ev.kind in ("-item", "-enditem") and len(ev.args) > 1:
                book.add(turn.number, f"{player}: {name}", "item", ev.args[1])
            elif ev.kind == "-ability" and len(ev.args) > 1:
                book.add(turn.number, f"{player}: {name}", "ability", ev.args[1])
            elif ev.kind == "-mega" and len(ev.args) > 2:
                # by species, not nickname; certain for the base forme before it too
                key = f"{player}: {base_species(ev.args[1])}"
                book.add(turn.number, key, "item", ev.args[2])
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
    estimates: dict[str, "_Estimate"],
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
        _active_out(mon, ts.number, book, team, owner, estimates)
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
        speed_trick_room=ts.entry_field.trick_room,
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
    sheet = book.sheet(mon.player, mon.base_species)
    # certainty order for the spread: team > usage prior > 32/32/2 mold
    prior = None
    if member is None:
        prior = priors.get_prior(
            mon.base_species,
            items=book.items(mon.player, mon.base_species),
            forme=mon.species,
        )
    prior_source = prior.source if prior is not None else None

    # spread: team > usage prior (top of its hypothesis space) > 32/32/2 mold
    hypotheses: list[SpreadHypothesis] = []
    if member is None and prior is not None:
        hypotheses = _hypotheses(prior, sheet.nature if sheet else None)
    if member is not None:
        spread, spread_source = member.spread, "equipo"
    elif hypotheses:
        top = hypotheses[0]
        spread = stats.Spread(sp=dict(top.sp), nature=top.nature)
        spread_source = "prior"
    elif species is not None:
        spread, spread_source = stats.default_mold(species), "molde"
    else:
        spread, spread_source = None, "desconocido"
    nature_source = spread_source
    if sheet and sheet.nature and member is None and spread is not None:
        # the sheet fixes the nature; the Stat Points stay an assumption
        spread.nature, nature_source = sheet.nature, "ots"
    final_stats = (
        stats.compute_stats(species.base_stats, spread.sp, spread.nature)
        if species is not None and spread is not None
        else None
    )

    hp_known = spread_source == "equipo"
    if final_stats is not None and mon.hp and mon.hp.exact:
        final_stats["hp"] = mon.hp.max  # the log's exact HP wins over any spread
        hp_known = True

    item, item_source = _resolve_item(mon, member, book, turn, prior, sheet)
    ability, ability_source = _resolve_ability(
        mon, member, book, turn, species, prior, sheet
    )
    return _Resolved(
        species,
        spread,
        final_stats,
        item,
        ability,
        item_source,
        ability_source,
        spread_source,
        nature_source,
        hp_known,
        hypotheses,
        sheet,
        prior_source,
    )


def _hypotheses(
    prior: priors.UsagePrior, nature: str | None = None
) -> list[SpreadHypothesis]:
    spreads = [
        s
        for s in prior.spreads
        if nature is None or dex.to_id(s.nature) == dex.to_id(nature)
    ][:3]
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
    sheet: SheetEntry | None,
) -> tuple[str | None, str]:
    revealed = book.resolve(mon.player, mon.base_species, "item", turn)
    if revealed:
        return revealed, "revelado"
    if sheet is not None and sheet.item:
        return sheet.item, "ots"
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
    sheet: SheetEntry | None,
) -> tuple[str | None, str]:
    # order: forme-fixed (observed mega) > revealed > sheet > team > prior > default
    if mon.species != mon.base_species and species is not None and species.abilities:
        return species.abilities[0], "revelado"  # the mega evolution was observed
    revealed = book.resolve(mon.player, mon.base_species, "ability", turn)
    if revealed:
        return revealed, "revelado"
    if sheet is not None and sheet.ability:
        return sheet.ability, "ots"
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
    estimates: dict[str, "_Estimate"],
) -> ActiveOut:
    r = _resolve(mon, turn, book, team, owner)
    mega = (
        mon.species if (mon.species != mon.base_species and not mon.illusion) else None
    )
    hyps, trace, read = _apply_estimate(r, dex.to_id(mon.base_species), estimates)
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
        nature=r.spread.nature if r.spread else None,
        nature_source=r.nature_source,
        mega=mega,
        spread_source=r.spread_source,
        spread_hypotheses=hyps,
        spread_trace=trace,
        spread_read=read,
        fainted=mon.fainted,
        illusion=mon.illusion,
        ots_moves=list(r.sheet.moves) if r.sheet else [],
    )


def _apply_estimate(
    r: _Resolved, sp_id: str, estimates: dict[str, "_Estimate"]
) -> tuple[list[SpreadHypothesis], list[str], str | None]:
    """Attach 3c posteriors/trace/read to a mon's prior hypotheses. With no
    evidence the posterior just equals the prior weight."""
    if not r.hypotheses:
        return [], [], None
    est = estimates.get(sp_id) if r.spread_source == "prior" else None
    posts = est.weights if est else [h.weight for h in r.hypotheses]
    hyps = [
        SpreadHypothesis(h.nature, h.sp, h.weight, h.source, round(p, 3))
        for h, p in zip(r.hypotheses, posts, strict=True)
    ]
    return hyps, (est.trace if est else []), (est.read if est else None)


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
            weather=ts.entry_field.weather,
            terrain=ts.entry_field.terrain,
            tailwind=ts.entry_tailwind[mon.player],
            trick_room=ts.entry_field.trick_room,
        )
        sv = speed.effective_speed(spec, field)
        note = f"spread {_spread_label(r.spread_source)}"
        if r.spread_source == "prior":
            note += " (hipótesis top)"
        entries.append(
            SpeedEntry(mon.pos, mon.species, sv.value, [*sv.assumptions, note])
        )

    known = [e for e in entries if e.speed is not None]
    known.sort(key=lambda e: e.speed, reverse=not ts.entry_field.trick_room)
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
    expected, assumptions = _expected(md, mv, calc, atk_r, def_r)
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
        type=_type_out(mv, atk_r, def_r),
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


def move_type_of(
    move: str, mv: MoveEvent, atk: _Resolved | None, dfn: _Resolved | None = None
) -> movetype.MoveType:
    """The type of that move with the user and the field of that moment."""
    mon = mv.attacker_mon
    return movetype.move_type(
        move,
        species=mon.species if mon else mv.attacker,
        types=atk.species.types if atk and atk.species else (),
        ability=atk.ability if atk else None,
        item=atk.item if atk else None,
        weather=mv.weather,
        terrain=mv.terrain,
        electrified=bool(mon and mon.electrified),
        others=(dfn.ability,) if dfn else (),
    )


def _type_out(
    mv: MoveEvent, atk_r: _Resolved | None, def_r: _Resolved | None
) -> TypeOut | None:
    if def_r is None or def_r.species is None:
        return None
    mt = move_type_of(mv.move, mv, atk_r, def_r)
    tf = types.effectiveness(
        mt.type,
        def_r.species.types,
        defender_ability=def_r.ability,
        move=mv.move,
    )
    notes = list(tf.notes)
    if mt.reason:
        source = ""
        if atk_r and mt.reason == atk_r.ability:
            source = f" ({atk_r.ability_source})"
        notes.append(f"{mt.reason}{source} lo vuelve {mt.type}")
    return TypeOut(mt.type, tf.multiplier, tf.label, notes)


def _expected(
    md: dex.MoveData,
    mv: MoveEvent,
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
            _to_field(mv, mv.target_mon.pos[:2]),
            move_type_of(mv.move, mv, atk_r, def_r),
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
        approximate=facts.approximate,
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
    if r.nature_source == "ots":
        spread += f", naturaleza {r.spread.nature} ots"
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


_SCREENS = {
    "reflect": "isReflect",
    "light_screen": "isLightScreen",
    "aurora_veil": "isAuroraVeil",
}


def _to_field(mv: MoveEvent, defender_player: str) -> damage.Field:
    """The field when the move was used, not the one left at the end of the turn."""
    screens = {_SCREENS[s]: True for s in mv.screens.get(defender_player, ())}
    return damage.Field(
        weather=mv.weather.capitalize() if mv.weather else None,
        terrain=mv.terrain.capitalize() if mv.terrain else None,
        game_type="Doubles",
        defender_side=screens or None,
    )


# --- Fase 3c: Bayesian reweighting of the rival's spread hypotheses -----------
#
# posterior(hyp) ∝ prior(hyp) · ∏ verosimilitud(evidencia | hyp). Evidence is
# soft (a likelihood floor, never zero) and only moves weights when it
# discriminates (equal likelihoods cancel on renormalization). Only the free
# spread is updated; revealed/team/mold fields are not. Damage evidence needs
# YOUR mon known (team file) to bound the rival's offense or bulk; speed evidence
# needs an observable, equal-priority turn order against your known speed.

_LIKELIHOOD_FLOOR = 0.1


@dataclass
class _Estimate:
    weights: list[float]  # posterior per hypothesis, renormalized to 1
    trace: list[str]  # short notes of what evidence moved the weights
    read: str | None  # coach-language conclusion (no weights/hypothesis names)


def _dmg_likelihood(observed: float, lo: float, hi: float, fainted: bool) -> float:
    if fainted:  # observed is only a lower bound on the real damage
        return 1.0 if hi >= observed else _LIKELIHOOD_FLOOR
    return 1.0 if lo <= observed <= hi else _LIKELIHOOD_FLOOR


def _speed_likelihood(your: int, hyp: int, your_first: bool, trick_room: bool) -> float:
    consistent = (hyp <= your) if (your_first != trick_room) else (hyp >= your)
    return 1.0 if consistent else _LIKELIHOOD_FLOOR


def _posterior(prior: list[float], likelihoods: list[list[float]]) -> list[float]:
    post = list(prior)
    for lik in likelihoods:
        post = [p * value for p, value in zip(post, lik, strict=True)]
    total = sum(post) or 1.0
    return [p / total for p in post]


def _bayesian_update(
    states: list[TurnState],
    calc: damage.DamageCalculator,
    book: RevealBook,
    team: dict[str, TeamMember],
    owner: str | None,
    illusion: dict[str, int],
) -> dict[str, _Estimate]:
    priors_by_sp: dict[str, list[SpreadHypothesis]] = {}
    for ts in states:
        for side in ts.sides.values():
            for mon in side.active.values():
                r = _resolve(mon, ts.number, book, team, owner)
                if r.spread_source == "prior" and r.hypotheses:
                    priors_by_sp.setdefault(dex.to_id(mon.base_species), r.hypotheses)
    if not priors_by_sp:
        return {}

    evidence: dict[str, list[tuple[list[float], str]]] = {sp: [] for sp in priors_by_sp}
    for ts in states:
        _damage_evidence(ts, calc, book, team, owner, illusion, priors_by_sp, evidence)
        _speed_evidence(ts, book, team, owner, illusion, priors_by_sp, evidence)

    out: dict[str, _Estimate] = {}
    for sp, hyps in priors_by_sp.items():
        liks = [lik for lik, _ in evidence[sp]]
        weights = _posterior([h.weight for h in hyps], liks)
        trace = [note for _, note in evidence[sp]]
        out[sp] = _Estimate(weights, trace, _spread_read(hyps, weights))
    return out


def _record(
    evidence: dict[str, list[tuple[list[float], str]]],
    sp: str,
    liks: list[float],
    note: str,
) -> None:
    if max(liks) - min(liks) > 1e-9:  # only discriminating evidence moves weights
        evidence[sp].append((liks, note))


def _hyp_pokemon(mon: Mon, r: _Resolved, hyp: SpreadHypothesis) -> damage.Pokemon:
    final = stats.compute_stats(r.species.base_stats, hyp.sp, hyp.nature)
    boosts = {k: v for k, v in mon.boosts.items() if k in _DMG_BOOSTS and v}
    return damage.Pokemon(
        species=mon.species,
        item=r.item,
        ability=r.ability,
        boosts=boosts or None,
        status=mon.status,
        stats=final,
    )


def _disguised(pos: str | None, turn: int, illusion: dict[str, int]) -> bool:
    """True if an Illusion was active at this slot through the reveal turn —
    evidence there belongs to the disguise, not the species shown."""
    reveal = illusion.get(pos) if pos else None
    return reveal is not None and reveal >= turn


def _damage_evidence(
    ts, calc, book, team, owner, illusion, priors_by_sp, evidence
) -> None:
    for mv in ts.moves:
        if mv.to_hp is None or mv.from_hp is None:
            continue
        if mv.attacker_mon is None or mv.target_mon is None:
            continue
        try:
            if dex.move(mv.move).category == "Status":
                continue
        except KeyError:
            continue
        atk = _resolve(mv.attacker_mon, ts.number, book, team, owner)
        dfn = _resolve(mv.target_mon, ts.number, book, team, owner)
        observed = mv.from_hp.cur - mv.to_hp.cur
        fainted = mv.to_hp.fainted
        field = _to_field(mv, mv.target_mon.pos[:2])
        kind = move_type_of(mv.move, mv, atk, dfn)

        sp = dex.to_id(mv.target_mon.base_species)  # rival bulk vs your known attacker
        if (
            sp in priors_by_sp
            and atk.spread_source == "equipo"
            and atk.final_stats
            and not _disguised(mv.target_pos, ts.number, illusion)
        ):
            attacker = _to_pokemon(mv.attacker_mon, atk)
            liks = []
            for hyp in priors_by_sp[sp]:
                defender = _hyp_pokemon(mv.target_mon, dfn, hyp)
                liks.append(
                    _calc_likelihood(
                        calc,
                        attacker,
                        defender,
                        mv.move,
                        field,
                        kind,
                        observed,
                        fainted,
                        pct=True,
                    )
                )
            _record(
                evidence, sp, liks, f"T{ts.number}: {mv.target} recibió {observed}%"
            )

        sp = dex.to_id(mv.attacker_mon.base_species)  # rival offense vs your known mon
        if (
            sp in priors_by_sp
            and dfn.spread_source == "equipo"
            and dfn.final_stats
            and not _disguised(mv.attacker_pos, ts.number, illusion)
        ):
            defender = _to_pokemon(mv.target_mon, dfn)
            liks = []
            for hyp in priors_by_sp[sp]:
                attacker = _hyp_pokemon(mv.attacker_mon, atk, hyp)
                liks.append(
                    _calc_likelihood(
                        calc,
                        attacker,
                        defender,
                        mv.move,
                        field,
                        kind,
                        observed,
                        fainted,
                        pct=False,
                    )
                )
            _record(
                evidence, sp, liks, f"T{ts.number}: {mv.attacker} hizo {observed} HP"
            )


def _calc_likelihood(
    calc, attacker, defender, move, field, move_type, observed, fainted, pct
) -> float:
    try:
        facts = calc.calc(attacker, defender, move, field, move_type)
    except RuntimeError:
        return 1.0  # sidecar unavailable: contributes nothing
    if facts.unmodeled:
        return 1.0  # a range known to be approximate is not evidence
    lo, hi = (
        (facts.min_pct, facts.max_pct) if pct else (facts.min_damage, facts.max_damage)
    )
    return _dmg_likelihood(observed, lo, hi, fainted)


def _speed_evidence(ts, book, team, owner, illusion, priors_by_sp, evidence) -> None:
    your_moves, rival_moves = [], []
    for idx, mv in enumerate(ts.moves):
        if mv.attacker_mon is None:
            continue
        try:
            prio = dex.move(mv.move).priority
        except KeyError:
            continue
        r = _resolve(mv.attacker_mon, ts.number, book, team, owner)
        sp = dex.to_id(mv.attacker_mon.base_species)
        if r.spread_source == "equipo":
            your_moves.append((idx, prio, mv.attacker_mon, r))
        elif sp in priors_by_sp and not _disguised(
            mv.attacker_pos, ts.number, illusion
        ):
            rival_moves.append((idx, prio, mv.attacker_mon, r, sp))

    for yi, yp, ymon, yr in your_moves:
        for ri, rp, rmon, rr, sp in rival_moves:
            if yp != rp:
                continue  # priority, not speed, decides this order
            # the order between both was decided when the first of them moved
            at = ts.moves[min(yi, ri)]
            your_speed = _speed_value(ymon, yr.spread, yr, at)
            liks = [
                _speed_likelihood(
                    your_speed,
                    _speed_value(
                        rmon, stats.Spread(sp=hyp.sp, nature=hyp.nature), rr, at
                    ),
                    yi < ri,
                    at.trick_room,
                )
                for hyp in priors_by_sp[sp]
            ]
            _record(
                evidence,
                sp,
                liks,
                f"T{ts.number}: orden de velocidad vs {ymon.species}",
            )


def _speed_value(mon: Mon, spread: stats.Spread, r: _Resolved, at: MoveEvent) -> int:
    spec = speed.SpeedSpec(
        species=mon.species,
        spe_sp=spread.sp.get("spe", 0),
        nature=spread.nature,
        item=r.item,
        ability=r.ability,
        boost=mon.boosts.get("spe", 0),
        status=mon.status,
    )
    field = speed.SpeedField(
        weather=at.weather,
        terrain=at.terrain,
        tailwind=at.tailwind[mon.player],
        trick_room=at.trick_room,
    )
    return speed.effective_speed(spec, field).value


def _spread_read(hyps: list[SpreadHypothesis], posteriors: list[float]) -> str | None:
    """Translate a posterior shift into coach language; None if no clear shift.
    Compares the favoured spread against the prior favourite — never weights."""
    prior_top = hyps[max(range(len(hyps)), key=lambda i: hyps[i].weight)]
    best = max(range(len(hyps)), key=lambda i: posteriors[i])
    post_top = hyps[best]
    if post_top is prior_top or posteriors[best] < 0.45:
        return None
    if _sp_sum(post_top, "hp", "def", "spd") > _sp_sum(prior_top, "hp", "def", "spd"):
        return (
            "parece llevar inversión defensiva: aguantó más de lo que "
            "aguantaría un spread ofensivo"
        )
    if _sp_sum(post_top, "atk", "spa") > _sp_sum(prior_top, "atk", "spa"):
        return (
            "parece llevar inversión ofensiva: pegó más fuerte de lo que "
            "esperaría un spread defensivo"
        )
    return "su spread observado difiere del más común del metajuego"


def _sp_sum(hyp: SpreadHypothesis, *keys: str) -> int:
    return sum(hyp.sp.get(k, 0) for k in keys)
