"""Decision patterns of one battle, found by code over the event log.

Each finding carries the numbers it rests on and no prose. A decision is judged
with what was known when it was made: open sheet, earlier reveals, usage, own
history of earlier battles and, for species without usage, inferred STAB. A second
pass with the whole game finds what only exists with later information: those
findings are marked retrospective and stay out of the rates.
"""

import functools
from dataclasses import dataclass, field, replace

from coach import analyze as an
from coach import priors
from coach.battlelog import BattleLog, base_species, read_battle
from coach.facts import damage, dex, movetype, types
from coach.facts.dex import to_id
from coach.parse import ParsedReplay, parse, parse_actor
from coach.state import Mon, MoveEvent, TurnState, reconstruct
from coach.store import request_pokemon, team_of

PROTECT = {
    "protect",
    "detect",
    "spikyshield",
    "kingsshield",
    "banefulbunker",
    "silktrap",
    "burningbulwark",
    "obstruct",
}
_BLOCKS = PROTECT | {"wideguard", "quickguard", "matblock"}
SETUP = {
    "dragondance",
    "swordsdance",
    "nastyplot",
    "calmmind",
    "bulkup",
    "quiverdance",
    "shellsmash",
    "coil",
    "shiftgear",
    "irondefense",
    "agility",
    "rockpolish",
    "curse",
    "tailglow",
    "geomancy",
    "victorydance",
    "filletaway",
    "bellydrum",
    "workup",
    "growth",
    "cosmicpower",
    "acidarmor",
    "amnesia",
    "honeclaws",
}
_REDIRECT = {"ragepowder", "followme"}
_CHOICE = {"choiceband", "choicespecs", "choicescarf"}
_FLINCH_PROOF = {"innerfocus", "shielddust", "goodasgold"}
_SIDE_PRIORITY_PROOF = {"armortail", "queenlymajesty", "dazzling", "psychicsurge"}


@dataclass(frozen=True)
class Settings:
    likely: float = 0.30  # a move counts as probable from here on
    history_k: float = 3.0  # games of own history that the prior is worth
    weak_pct: float = 25.0  # best attack below this is "daño insuficiente"


@dataclass
class Finding:
    battle: str
    turn: int
    detector: str
    kind: str
    species: str
    rival: str | None = None
    move: str | None = None
    evidence: dict = field(default_factory=dict)
    retrospective: bool = False  # only exists with information of later turns


@dataclass(frozen=True)
class SeenSets:
    """Own history of one species before a battle."""

    n: int  # battles where it was seen
    n_ots: int
    moves: dict[str, int]
    ots_moves: dict[str, int]


History = dict[str, SeenSets]  # by species id


@dataclass
class Detected:
    findings: list[Finding]
    chances: dict[str, int]  # how many times each pattern could have happened
    # damage results by unmodeled ability: they may also hide a finding
    approximate: dict[str, int] = field(default_factory=dict)


@dataclass
class _Use:
    """One move as it happened, with what it did to each target."""

    turn: int
    side: str
    pos: str
    species: str
    move: str
    target_pos: str | None
    target: str | None
    spread: bool
    called: bool
    hit: list[str] = field(default_factory=list)  # damaged positions
    blocked: dict[str, str] = field(default_factory=dict)  # pos -> blocking effect
    super_effective: list[str] = field(default_factory=list)

    @property
    def id(self) -> str:
        return to_id(self.move)


def detect(
    record: dict,
    calc: damage.DamageCalculator,
    settings: Settings | None = None,
    history: History | None = None,
) -> Detected:
    args = (record, calc, settings or Settings(), history or {})
    out = _Battle(*args).run()
    known = {_same(f) for f in out.findings}
    for f in _Battle(*args, hindsight=True).run().findings:
        if _same(f) not in known:
            out.findings.append(replace(f, retrospective=True))
    out.findings.sort(key=lambda f: (f.turn, f.detector))
    return out


def _same(f: Finding) -> tuple:
    stay = f.detector == "quedarse_en_rango_de_ko"  # its kind depends on the rolls
    return (f.turn, f.detector, None if stay else f.kind, f.species, f.rival)


def smooth_moves(prior: dict[str, float], past: SeenSets, k: float) -> dict[str, float]:
    """p = (count + k * prior) / (n + k), as in the panel. A sheet is a whole set, so
    a move missing from it is evidence against it; moves seen without a sheet are a
    lower bound and only raise."""
    names = set(prior) | set(past.moves)
    n_seen, weight = past.n - past.n_ots, k + past.n_ots
    out = {}
    for m in names:
        sheets = past.ots_moves.get(m, 0)
        p = prior.get(m, 0.0)
        if past.n_ots:
            p = (sheets + k * p) / weight
        seen = past.moves.get(m, 0) - sheets
        if seen > 0:
            p = max(p, (seen + weight * p) / (n_seen + weight))
        out[m] = p
    return dict(sorted(out.items(), key=lambda x: (-x[1], x[0])))


def conditional_moves(
    rows: list[tuple[str, float]], revealed: set[str]
) -> dict[str, float]:
    """Same model as the panel (extension/lib/probs.js): independent moves
    conditioned on a set of four; unlisted mass counts as several rare moves."""
    sure = dict.fromkeys(revealed, 1.0)
    slots = 4 - len(revealed)
    if slots <= 0:
        return sure
    rest = [(m, p) for m, p in rows if m not in revealed and p > 0]
    if not revealed:
        return dict(rest)
    odds = [min(p, 0.999) / (1 - min(p, 0.999)) for _, p in rest]
    unlisted, rare = 4 - sum(p for _, p in rows), []
    while unlisted > 1e-9:
        p = min(0.04, unlisted)
        rare.append(p / (1 - p))
        unlisted -= 0.04
    pool = odds + rare
    total = _fill(pool, slots)
    for i, (move, _) in enumerate(rest):
        others = pool[:i] + pool[i + 1 :]
        sure[move] = odds[i] * _fill(others, slots - 1) / total if total > 0 else 1.0
    return sure


def _fill(odds: list[float], slots: int) -> float:
    ways = [1.0] + [0.0] * slots
    for w in odds:
        for k in range(slots, 0, -1):
            ways[k] += ways[k - 1] * w
    return ways[slots]


class _Battle:
    def __init__(
        self,
        record: dict,
        calc: damage.DamageCalculator,
        cfg: Settings,
        history: History,
        hindsight: bool = False,
    ) -> None:
        self.record, self.calc, self.cfg = record, calc, cfg
        self.history, self.hindsight = history, hindsight
        self.me: str = record["mySide"]
        self.foe = "p2" if self.me == "p1" else "p1"
        self.replay: ParsedReplay = parse(record["log"])
        self.log: BattleLog = read_battle(self.replay)
        self.states: dict[int, TurnState] = {
            ts.number: ts for ts in reconstruct(self.replay)
        }
        self.team = team_of(record, self.replay) or {}
        self.uses = _read_uses(self.replay)
        self.my_sets, self.sets_complete = self._my_sets()
        self.out: list[Finding] = []
        self.chances: dict[str, int] = {}
        self.approximate: dict[str, int] = {}

    def run(self) -> Detected:
        for detector in (
            self.protect_streak,
            self.into_protect,
            self.switch_into_super_effective,
            self.setup_hit,
            self.lead_setup_vs_fake_out,
            self.redirection,
            self.priority_in_psychic_terrain,
            self.choice_lock,
            self.stayed_in,
            self.ko_by_visible_move,
        ):
            detector()
        return Detected(self.out, self.chances, self.approximate)

    # --- shared facts ---------------------------------------------------------

    def _add(self, turn: int, detector: str, kind: str, species: str, **extra) -> None:
        evidence = extra.pop("evidence", {})
        self.out.append(
            Finding(
                self.record["id"],
                turn,
                detector,
                kind,
                species,
                **extra,
                evidence=evidence,
            )
        )

    def _chance(self, detector: str, n: int = 1) -> None:
        self.chances[detector] = self.chances.get(detector, 0) + n

    def _my_sets(self) -> tuple[dict[str, dict], bool]:
        """species id -> moves, item and ability. Incomplete without a request or
        a sheet: then only what the log showed."""
        found = {
            to_id(base_species(p["details"])): {
                "moves": [to_id(m) for m in p.get("moves") or []],
                "item": to_id(p.get("item") or ""),
                "ability": p.get("baseAbility") or p.get("ability"),
            }
            for p in request_pokemon(self.record)
        }
        if found:
            return found, True
        sheet = self.replay.sheets.get(self.me)
        if sheet:
            return {
                to_id(e.species): {
                    "moves": [to_id(m) for m in e.moves],
                    "item": to_id(e.item or ""),
                    "ability": e.ability,
                }
                for e in sheet
            }, True
        if self.team:
            return {
                sid: {
                    "moves": [to_id(m) for m in t.moves],
                    "item": to_id(t.spread.item or ""),
                    "ability": t.spread.ability,
                }
                for sid, t in self.team.items()
            }, True
        for u in self.uses:
            if u.side == self.me and not u.called:
                entry = found.setdefault(
                    to_id(u.species), {"moves": [], "item": "", "ability": None}
                )
                if u.id not in entry["moves"]:
                    entry["moves"].append(u.id)
        return found, False

    def _set(self, species: str) -> dict:
        empty = {"moves": [], "item": "", "ability": None}
        return self.my_sets.get(to_id(base_species(species)), empty)

    @functools.cache  # noqa: B019 - lives as long as the battle
    def _book(self, turn: int) -> an.RevealBook:
        """Reveals made before that turn began (all of them in hindsight)."""
        turns = [t for t in self.replay.turns if self.hindsight or t.number < turn]
        return an._collect_reveals(replace(self.replay, turns=turns))

    def _board(self, turn: int, side: str) -> list[Mon]:
        ts = self.states[turn]
        return [m for m in ts.board if m.player == side and not m.fainted]

    def _partner(self, mon: Mon, turn: int) -> Mon | None:
        rest = [m for m in self._board(turn, mon.player) if m.pos != mon.pos]
        return rest[0] if rest else None

    def _fainted(self, side: str, turn: int) -> set[str]:
        return {k.species for k in self.log.kos if k.side == side and k.turn < turn}

    def _seen_moves(self, side: str, species: str, before: int) -> set[str]:
        return {
            u.id
            for u in self.uses
            if u.side == side
            and u.turn < before
            and not u.called
            and u.species == base_species(species)
        }

    def _rival_moves(self, species: str, turn: int) -> dict[str, tuple[str, float]]:
        """Probable moves of a rival at that moment -> (source, probability)."""
        base = base_species(species)
        sheet = self._book(turn).sheet(self.foe, base)
        if sheet is not None and sheet.moves:
            return {to_id(m): ("ots", 1.0) for m in sheet.moves}
        seen = self._seen_moves(self.foe, base, turn)
        out = {m: ("revelado", 1.0) for m in seen}
        if len(seen) < 4:
            for move, p, source in self._estimates(species, seen, turn):
                out.setdefault(move, (source, round(p, 3)))
        if self.hindsight:
            for move in self._seen_moves(self.foe, base, 10**6) - seen:
                out[move] = ("visto después", 1.0)
        return out

    def _estimates(
        self, species: str, seen: set[str], turn: int
    ) -> list[tuple[str, float, str]]:
        base = base_species(species)
        items = self._book(turn).items(self.foe, base)
        usage = dict(priors.move_rates(base, items=items, forme=species))
        stab = {} if usage else priors.stab_rates(base)
        prior = usage or {m: min(p, 0.99) for r in stab.values() for m, p in r}
        label = "usage" if usage else "STAB inferido"
        past = self.history.get(to_id(base))
        rates = smooth_moves(prior, past, self.cfg.history_k) if past else prior
        # without usage, only whole sheets give sets of four to condition on
        if usage or (past and past.n_ots):
            probs = conditional_moves(list(rates.items()), seen)
        else:
            probs = rates

        def source(move: str) -> str:
            if past is None or not (past.n_ots or move in past.moves):
                return label
            return f"historial n={past.n}" + (" + prior" if prior else ", sin prior")

        out = [
            (m, min(p, 0.99), source(m))  # never as sure as a reveal
            for m, p in probs.items()
            if m not in seen and p >= self.cfg.likely
        ]
        # the most probable STAB of each type not shown yet always counts
        known = seen | {m for m, _, _ in out}
        shown = {
            self._move_type(self.foe, species, m, turn)
            for m in known
            if self._category(m) != "Status"
        }
        for kind, rows in stab.items():
            move = max((m for m, _ in rows), key=lambda m: probs.get(m, 0.0))
            if kind not in shown and probs.get(move, 0.0) > 0:
                out.append((move, min(probs[move], 0.99), source(move)))
        return out

    def _certain_ability(self, side: str, forme: str, turn: int) -> str | None:
        """Unique, on the sheet or revealed before; judged per forme."""
        options = dex.possible_abilities(forme)
        if len(options) == 1:
            return options[0]
        base = base_species(forme)
        if forme != base:
            return None
        if side == self.me and self._set(base)["ability"]:
            return self._set(base)["ability"]
        book = self._book(turn)
        sheet = book.sheet(side, base)
        if sheet is not None and sheet.ability:
            return sheet.ability
        rows = book._rows.get(f"{side}: {base}", [])
        seen = [v for _, f, v in rows if f == "ability"]
        return seen[-1] if seen else None

    def _effect(
        self, side: str, user: str, move: str, forme: str, turn: int
    ) -> float | None:
        """Multiplier of a move of `user` against the other side's `forme` with the
        field that turn began with; None if it deals no direct damage."""
        foe = self.foe if side == self.me else self.me
        ability = self._certain_ability(foe, forme, turn)
        try:
            if dex.move(move).category == "Status":
                return None
            target = dex.species(forme).types
            kind = self._move_type(side, user, move, turn, ability)
        except KeyError:
            return None
        return types.effectiveness(
            kind, target, defender_ability=ability, move=move
        ).multiplier

    def _move_type(
        self, side: str, user: str, move: str, turn: int, foe_ability: str | None = None
    ) -> str:
        fld = self.states[turn].entry_field
        sheet = self._book(turn).sheet(side, base_species(user))
        try:
            kinds = dex.species(user).types
        except KeyError:
            kinds = []
        item = self._set(user)["item"] if side == self.me else sheet and sheet.item
        return movetype.move_type(
            move,
            species=user,
            types=kinds,
            ability=self._certain_ability(side, user, turn),
            item=item,
            weather=fld.weather,
            terrain=fld.terrain,
            others=(foe_ability,),
        ).type

    def _damage(
        self, atk: Mon, dfn: Mon, move: str, turn: int, helping_hand: bool = False
    ) -> damage.DamageFacts | None:
        ts = self.states[turn]
        book = self._book(turn)
        a = an._resolve(atk, turn, book, self.team, self.me)
        d = an._resolve(dfn, turn, book, self.team, self.me)
        if a.final_stats is None or d.final_stats is None:
            return None
        try:
            if dex.move(move).category == "Status":
                return None
            name = dex.move(move).name
        except KeyError:
            return None
        prev = self.states.get(turn - 1)
        shields = prev.sides[dfn.player] if prev else None
        event = MoveEvent(
            attacker_pos=atk.pos,
            attacker=atk.species,
            attacker_mon=atk,
            move=name,
            target_pos=dfn.pos,
            target=dfn.species,
            weather=ts.entry_field.weather,
            terrain=ts.entry_field.terrain,
            screens={
                dfn.player: {
                    s
                    for s in ("reflect", "light_screen", "aurora_veil")
                    if shields and getattr(shields, s)
                }
            },
        )
        fld = an._to_field(event, dfn.player)
        if helping_hand:
            fld.attacker_side = {"isHelpingHand": True}
        try:
            facts = self.calc.calc(
                an._to_pokemon(atk, a),
                an._to_pokemon(dfn, d),
                name,
                fld,
                an.move_type_of(name, event, a, d),
            )
        except RuntimeError:
            return None
        for note in facts.approximate:
            self.approximate[note] = self.approximate.get(note, 0) + 1
        return facts

    # --- protect --------------------------------------------------------------

    def protect_streak(self) -> None:
        last: dict[str, tuple[int, str]] = {}
        for u in self.uses:
            if u.side != self.me or u.called:
                continue
            if u.id in PROTECT:
                self._chance("protect_seguido")
                prev = last.get(u.pos)
                if prev == (u.turn - 1, u.species):
                    ok = not any(
                        d.side == self.foe and u.pos in d.hit
                        for d in self.uses
                        if d.turn == u.turn
                    )
                    self._add(
                        u.turn,
                        "protect_seguido",
                        "aguantó" if ok else "falló",
                        u.species,
                        move=u.move,
                    )
                last[u.pos] = (u.turn, u.species)

    def into_protect(self) -> None:
        for u in self.uses:
            if u.side != self.me or self._category(u.move) == "Status":
                continue
            fake = u.id == "fakeout"
            name = "fake_out_a_protect" if fake else "ataque_a_protect"
            self._chance(name)
            shields = {p: e for p, e in u.blocked.items() if e in _BLOCKS}
            if shields:
                kind = "todos" if not u.hit else "parcial"
                self._add(
                    u.turn,
                    name,
                    kind,
                    u.species,
                    move=u.move,
                    rival=self._at(u.turn, next(iter(shields))),
                    evidence={"bloqueos": sorted(set(shields.values()))},
                )

    def _at(self, turn: int, pos: str) -> str | None:
        for u in self.uses:
            if u.turn == turn and u.target_pos == pos and u.target:
                return u.target
        mon = self.states[turn].sides[pos[:2]].active.get(pos[2:3])
        return mon.base_species if mon else None

    def _category(self, move: str) -> str:
        try:
            return dex.move(move).category
        except KeyError:
            return "Status"

    # --- switches and setup ---------------------------------------------------

    def switch_into_super_effective(self) -> None:
        for d in self.log.decisions:
            if d.side != self.me or d.kind != "switch":
                continue
            self._chance("cambio_a_supereficaz")
            for u in self.uses:
                if (
                    u.turn == d.turn
                    and u.side == self.foe
                    and d.pos in u.super_effective
                    and d.pos in u.hit
                ):
                    self._add(
                        d.turn,
                        "cambio_a_supereficaz",
                        "recibió",
                        d.target or "?",
                        rival=u.species,
                        move=u.move,
                        evidence={"salió": d.species},
                    )
                    break

    def setup_hit(self) -> None:
        for i, u in enumerate(self.uses):
            if u.side != self.me or u.id not in SETUP or u.called:
                continue
            self._chance("setup_golpeado")
            hits = [
                h
                for h in self.uses[:i]
                if h.turn == u.turn and h.side == self.foe and u.pos in h.hit
            ]
            if hits:
                self._add(
                    u.turn,
                    "setup_golpeado",
                    "antes de actuar",
                    u.species,
                    move=u.move,
                    rival=hits[0].species,
                    evidence={"ataques": [h.move for h in hits]},
                )

    def lead_setup_vs_fake_out(self) -> None:
        if 1 not in self.states:
            return
        mine = self._board(1, self.me)
        if any(
            to_id(self._certain_ability(self.me, m.species, 1) or "")
            in _SIDE_PRIORITY_PROOF
            for m in mine
        ):
            return
        preview = [base_species(d) for d in self.replay.team_preview.get(self.foe, [])]
        threats = {
            s: known[0]
            for s in preview
            if (known := self._rival_moves(s, 1).get("fakeout"))
        }
        for mon in mine:
            moves = [m for m in self._set(mon.species)["moves"] if m in SETUP]
            if not moves:
                continue
            self._chance("lead_setup_contra_fake_out")
            ability = to_id(self._certain_ability(self.me, mon.species, 1) or "")
            try:
                ghost = "Ghost" in dex.species(mon.species).types
            except KeyError:
                ghost = False
            item = self._set(mon.species)["item"]
            if not threats or ghost or ability in _FLINCH_PROOF:
                continue
            if item == "covertcloak":
                continue
            lead = [s for s in self.log.leads[self.foe] if s in threats]
            flinched = any(
                d.turn == 1 and d.pos == mon.pos and d.reason == "flinch"
                for d in self.log.decisions
            )
            self._add(
                1,
                "lead_setup_contra_fake_out",
                "Fake Out en su lead" if lead else "Fake Out en su banca",
                mon.base_species,
                rival=(lead or list(threats))[0],
                move=dex.move(moves[0]).name,
                evidence={"fuentes": threats, "flinch": flinched},
            )

    # --- redirection ----------------------------------------------------------

    def redirection(self) -> None:
        for i, u in enumerate(self.uses):
            if u.side != self.me or u.id not in _REDIRECT or u.called:
                continue
            self._chance("redireccion")
            turn = [x for x in self.uses if x.turn == u.turn and x.side == self.foe]
            after = [x for x in self.uses[i + 1 :] if x in turn]
            before = [x for x in turn if x not in after]
            for x in before:
                if x.id == "fakeout" and x.target_pos not in (None, u.pos):
                    self._add(
                        u.turn,
                        "redireccion",
                        "Fake Out antes",
                        u.species,
                        move=u.move,
                        rival=x.species,
                        evidence={"objetivo": x.target},
                    )
            attacks = [x for x in turn if self._category(x.move) != "Status"]
            if not attacks:
                self._add(
                    u.turn,
                    "redireccion",
                    "nada que redirigir",
                    u.species,
                    move=u.move,
                )
            for x in after:
                if x.spread and self._category(x.move) != "Status":
                    self._add(
                        u.turn,
                        "redireccion",
                        "ataque de área",
                        u.species,
                        move=u.move,
                        rival=x.species,
                        evidence={"ataque": x.move},
                    )
            if u.id == "ragepowder":
                self._powder_immune(u, after)

    def _powder_immune(self, u: _Use, after: list[_Use]) -> None:
        for mon in self._board_now(u):
            why = self._powder_reason(mon, u.turn)
            if why is None:
                continue
            through = [
                x.move
                for x in after
                if x.pos == mon.pos
                and not x.spread
                and x.target_pos
                and x.target_pos[:2] == self.me
                and x.target_pos != u.pos
            ]
            self._add(
                u.turn,
                "redireccion",
                "rival inmune",
                u.species,
                move=u.move,
                rival=mon.base_species,
                evidence={"motivo": why, "pasó": through},
            )

    def _board_now(self, u: _Use) -> list[Mon]:
        """Rivals on the field when the move was used: switches already happened."""
        now = {m.pos: m for m in self._board(u.turn, self.foe)}
        for d in self.log.decisions:
            if d.turn == u.turn and d.side == self.foe and d.kind == "switch":
                now[d.pos] = Mon(d.pos, d.target or "?", d.target or "?")
        return list(now.values())

    def _powder_reason(self, mon: Mon, turn: int) -> str | None:
        try:
            if "Grass" in dex.species(mon.species).types:
                return "tipo Planta"
        except KeyError:
            return None
        ability = self._certain_ability(self.foe, mon.species, turn)
        if to_id(ability or "") == "overcoat":
            return "Overcoat"
        sheet = self._book(turn).sheet(self.foe, mon.base_species)
        item = (
            sheet.item
            if sheet
            else self._book(turn).resolve(self.foe, mon.base_species, "item", turn)
        )
        return "Safety Goggles" if to_id(item or "") == "safetygoggles" else None

    # --- priority in Psychic Terrain -------------------------------------------

    def priority_in_psychic_terrain(self) -> None:
        name = "prioridad_en_psychic_terrain"
        for u in self.uses:
            if u.side != self.me:
                continue
            try:
                if (
                    dex.move(u.move).priority > 0
                    and u.target_pos
                    and (u.target_pos[:2] == self.foe)
                ):
                    self._chance(name)
            except KeyError:
                continue
            blocked = [p for p, e in u.blocked.items() if e == "psychicterrain"]
            if blocked:
                known = self.states[u.turn].entry_field.terrain == "psychic"
                self._add(
                    u.turn,
                    name,
                    "terreno ya activo" if known else "terreno puesto ese turno",
                    u.species,
                    move=u.move,
                    rival=self._at(u.turn, blocked[0]),
                )

    # --- choice lock ------------------------------------------------------------

    def choice_lock(self) -> None:
        lock: dict[str, _Use] = {}
        hits: dict[str, list[int]] = {}
        for turn in sorted(t for t in self.states if t > 0):
            for pos in list(lock):
                self._locked_turn(turn, pos, lock[pos], hits.setdefault(pos, []))
            for ev in self._timeline(turn):
                if isinstance(ev, _Use):
                    if ev.pos in lock or ev.called or ev.side != self.me:
                        continue
                    item = self._set(ev.species)["item"]
                    if item in _CHOICE and ev.id != "struggle":
                        self._chance("bloqueo_choice")
                        lock[ev.pos] = ev
                        hits[ev.pos] = []
                elif ev in lock:
                    self._origin(lock.pop(ev), hits.pop(ev, []))
        for pos, start in lock.items():
            self._origin(start, hits.get(pos, []))

    def _timeline(self, turn: int) -> list:
        """My moves of the turn, and the positions whose lock ended, in order."""
        out: list = []
        pending = [u for u in self.uses if u.turn == turn]
        for ev in next(t for t in self.replay.turns if t.number == turn).events:
            if not ev.args or ": " not in ev.args[0]:
                continue
            _, pos, _ = parse_actor(ev.args[0])
            if ev.kind == "move":
                out.append(pending.pop(0))
            elif ev.kind in ("switch", "drag", "faint"):
                out.append(pos)
            elif ev.kind == "-enditem" and len(ev.args) > 1:
                if to_id(ev.args[1]) in _CHOICE:
                    out.append(pos)
        return out

    def _locked_turn(self, turn: int, pos: str, start: _Use, hits: list[int]) -> None:
        immune = [
            m.species
            for m in self._board(turn, self.foe)
            if self._immune(start.species, start.move, m.species, turn)
        ]
        if not immune:
            return
        mine = [
            d
            for d in self.log.decisions
            if d.turn == turn and d.pos == pos and d.kind in ("move", "switch")
        ]
        first = next((d for d in mine), None)
        if first is not None and first.kind == "switch":
            return
        kind = "uso bloqueado" if first else "bloqueado sin actuar"
        hits.append(turn)
        self._add(
            turn,
            "bloqueo_choice",
            kind,
            start.species,
            move=start.move,
            rival=immune[0],
            evidence={"inmunes": immune, "desde": start.turn},
        )

    def _immune(self, user: str, move: str, forme: str, turn: int) -> bool:
        return self._effect(self.me, user, move, forme, turn) == 0

    def _origin(self, start: _Use, hits: list[int]) -> None:
        if not hits:
            return
        out = self._fainted(self.foe, start.turn)
        seen = {base_species(d) for d in self.replay.team_preview.get(self.foe, [])}
        seen |= {m.species for m in self._board(start.turn, self.foe)}
        immune = sorted(
            s
            for s in seen
            if base_species(s) not in out
            and self._immune(start.species, start.move, s, start.turn)
        )
        if immune:
            self._add(
                start.turn,
                "bloqueo_choice",
                "origen",
                start.species,
                move=start.move,
                rival=immune[0],
                evidence={"inmunes": immune, "consecuencias": hits},
            )

    # --- stayed in with a better switch ------------------------------------------

    def stayed_in(self) -> None:
        for turn in sorted(t for t in self.states if t > 0):
            for mon in self._board(turn, self.me):
                action = self._action(turn, mon)
                if action is None:
                    continue
                self._chance("quedarse_en_rango_de_ko")
                if self.sets_complete and self._looks_for_damage(action):
                    self._chance("quedarse_con_dano_insuficiente")
                for foe in self._board(turn, self.foe):
                    self._judge_stay(turn, mon, foe, action)

    def _action(self, turn: int, mon: Mon) -> str | None:
        """What it did instead of switching; None when it left or protected."""
        mine = [d for d in self.log.decisions if d.turn == turn and d.pos == mon.pos]
        for d in mine:
            if d.kind in ("switch", "drag"):
                return None
            if d.kind == "replacement" and d.species != mon.base_species:
                continue
            if d.kind == "move" and not d.called:
                return None if to_id(d.move or "") in PROTECT else d.move
            if d.kind == "cant":
                return f"sin actuar ({d.reason})"
        dead = any(
            k.turn == turn and k.side == self.me and k.species == mon.base_species
            for k in self.log.kos
        )
        return "KO antes de actuar" if dead else None

    def _judge_stay(self, turn: int, mon: Mon, foe: Mon, action: str) -> None:
        threat = self._ko_threat(turn, mon, foe)
        best = self._best_attack(turn, mon, foe)
        attacks = self._looks_for_damage(action)
        weak = attacks and best is not None and best[1] < self.cfg.weak_pct
        if threat is None and not weak:
            return
        answers = self._answers(turn, foe)
        if not answers:
            return
        source = an._resolve(
            mon, turn, self._book(turn), self.team, self.me
        ).spread_source
        common = {
            "mi_spread": source,
            "acción": action,
            "cambios": answers,
            "hp": round(mon.hp.cur / mon.hp.max * 100, 1) if mon.hp else None,
        }
        if best is not None:
            common["mejor_ataque"] = {
                "mov": best[0],
                "max_pct": best[1],
                "aproximado": best[2],
            }
        if threat is not None:
            self._add(
                turn,
                "quedarse_en_rango_de_ko",
                "seguro" if threat["seguro"] else "posible",
                mon.base_species,
                rival=foe.species,
                move=threat["mov"],
                evidence={**common, "amenaza": threat},
            )
        if weak:
            self._add(
                turn,
                "quedarse_con_dano_insuficiente",
                "con cambio mejor",
                mon.base_species,
                rival=foe.species,
                move=best[0],
                evidence=common,
            )

    def _looks_for_damage(self, action: str) -> bool:
        """Support turns are not judged by damage. A turn without acting hides what
        was chosen, so it is not judged either."""
        return self._category(action) != "Status" and to_id(action) != "fakeout"

    def _ko_threat(self, turn: int, mon: Mon, foe: Mon) -> dict | None:
        if mon.hp is None:
            return None
        partner = self._partner(foe, turn)
        helper = (
            self._rival_moves(partner.species, turn).get("helpinghand")
            if partner
            else None
        )
        best = None
        for move, (basis, p) in self._rival_moves(foe.species, turn).items():
            for hand in [None, helper] if helper else [None]:
                facts = self._damage(foe, mon, move, turn, hand is not None)
                if facts is None or not facts.max_damage:
                    continue
                left = mon.hp.cur / mon.hp.max * facts.defender_max_hp
                if facts.max_damage < left:
                    continue
                row = {
                    "mov": dex.move(move).name,
                    "base": basis,
                    "p": p,
                    "min_pct": facts.min_pct,
                    "max_pct": facts.max_pct,
                    "seguro": facts.min_damage >= left,
                    "helping_hand": hand and hand[0],
                    "aproximado": facts.approximate,
                }
                # a KO that needs no help is the stronger statement
                # and a known move beats an inferred one
                rank = (p, hand is None, row["seguro"], row["max_pct"])
                if best is None or rank > best[0]:
                    best = (rank, row)
        return best[1] if best else None

    def _best_attack(
        self, turn: int, mon: Mon, foe: Mon
    ) -> tuple[str, float, list[str]] | None:
        moves = self._set(mon.species)["moves"]
        if not self.sets_complete or not moves:
            return None
        locked = self._locked_move(turn, mon)
        found = [
            (dex.move(m).name, facts.max_pct, facts.approximate)
            for m in ([locked] if locked else moves)
            if (facts := self._damage(mon, foe, m, turn)) is not None
        ]
        return max(found, key=lambda x: x[1], default=("ninguno", 0.0, []))

    def _locked_move(self, turn: int, mon: Mon) -> str | None:
        if self._set(mon.species)["item"] not in _CHOICE:
            return None
        entered = max(
            (
                d.turn
                for d in self.log.decisions
                if d.pos == mon.pos
                and d.turn < turn
                and d.target == mon.base_species
                and d.kind in ("switch", "pivot", "replacement", "drag")
            ),
            default=0,
        )
        for u in self.uses:
            if (
                u.pos == mon.pos
                and entered <= u.turn < turn
                and (u.species == mon.base_species and not u.called)
            ):
                return u.id
        return None

    def _answers(self, turn: int, foe: Mon) -> list[dict]:
        """Bench members that resist every STAB of that rival and hit it super
        effectively. Entering through the other slot is told apart."""
        try:
            stabs = dex.species(foe.species).types
        except KeyError:
            return []
        active = {m.base_species for m in self._board(turn, self.me)}
        gone = self._fainted(self.me, turn)
        four = self.record.get("myFour") or self.log.brought[self.me]
        out = []
        for species in four:
            if species in active or base_species(species) in gone:
                continue
            ability = self._certain_ability(self.me, species, turn)
            try:
                mine = dex.species(species).types
            except KeyError:
                continue
            worst = max(
                types.effectiveness(t, mine, defender_ability=ability).multiplier
                for t in stabs
            )
            hits = {
                m: eff
                for m in self._set(species)["moves"]
                if (eff := self._effect(self.me, species, m, foe.species, turn))
                and eff >= 2
            }
            if worst <= 0.5 and hits:
                top = max(hits, key=hits.get)
                out.append(
                    {
                        "especie": species,
                        "peor_stab": worst,
                        "mov": dex.move(top).name,
                        "eficacia": hits[top],
                        "entró_ese_turno": any(
                            d.turn == turn
                            and d.side == self.me
                            and d.target == species
                            and d.kind in ("switch", "pivot")
                            for d in self.log.decisions
                        ),
                    }
                )
        return out

    # --- KO by a move I could see --------------------------------------------------

    def ko_by_visible_move(self) -> None:
        for k in [] if self.hindsight else self.log.kos:
            if k.side != self.me or k.cause != "move" or k.by_side != self.foe:
                continue
            self._chance("ko_por_ataque_visible")
            mon = next(
                (
                    m
                    for m in self._board(k.turn, self.me)
                    if m.base_species == k.species
                ),
                None,
            )
            use = next(
                (
                    u
                    for u in self.uses
                    if u.turn == k.turn
                    and u.side == self.foe
                    and u.move == k.source
                    and u.species == k.by_species
                    and mon is not None
                    and mon.pos in u.super_effective
                ),
                None,
            )
            if use is None:
                continue
            known = self._rival_moves(k.by_species or "", k.turn).get(use.id)
            basis = known[0] if known else None
            if basis in ("ots", "revelado"):
                self._add(
                    k.turn,
                    "ko_por_ataque_visible",
                    basis,
                    k.species,
                    rival=k.by_species,
                    move=use.move,
                )


def _read_uses(replay: ParsedReplay) -> list[_Use]:
    active: dict[str, str] = {}
    out: list[_Use] = []
    for turn in replay.turns:
        current: _Use | None = None
        for ev in turn.events:
            a = ev.args
            if ev.kind in ("upkeep",):
                current = None
            if not a or ": " not in a[0]:
                continue
            side, pos, _ = parse_actor(a[0])
            if ev.kind in ("switch", "drag", "replace"):
                active[pos] = base_species(a[1])
                current = None
            elif ev.kind == "move":
                target_pos = None
                if len(a) > 2 and ": " in a[2]:
                    _, target_pos, _ = parse_actor(a[2])
                current = _Use(
                    turn=turn.number,
                    side=side,
                    pos=pos,
                    species=active.get(pos, "?"),
                    move=a[1],
                    target_pos=target_pos,
                    target=active.get(target_pos) if target_pos else None,
                    spread=any(x.startswith("[spread]") for x in a[2:]),
                    called=any(
                        x.startswith("[from]") and "lockedmove" not in to_id(x)
                        for x in a[2:]
                    ),
                )
                out.append(current)
            elif current is None:
                continue
            elif ev.kind == "-damage":
                if not any(x.startswith("[from]") for x in a[2:]):
                    current.hit.append(pos)
            elif ev.kind == "-supereffective":
                current.super_effective.append(pos)
            elif ev.kind == "-activate" and len(a) > 1:
                current.blocked[pos] = to_id(a[1].split(":", 1)[-1])
    return out


__all__ = ["Detected", "Finding", "Settings", "conditional_moves", "detect"]
