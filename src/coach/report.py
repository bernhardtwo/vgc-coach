"""Aggregate report over the battle store. Numbers only, no generated prose.

Every rate carries its n. With fewer than MIN_N cases the counts are shown but no
rate is given: the row says "muestra insuficiente".
"""

import json
import sqlite3
from collections import Counter, defaultdict
from dataclasses import asdict, dataclass, field

from coach.battlelog import base_species
from coach.detectors import Detected, Finding, SeenSets, Settings, detect
from coach.facts import damage
from coach.facts.dex import to_id
from coach.parse import parse

MIN_N = 3
INSUFFICIENT = "muestra insuficiente"

# order and labels of the report; the detectors own the kinds
PATTERNS = {
    "protect_seguido": "Protect consecutivo",
    "ataque_a_protect": "Ataque a Protect",
    "fake_out_a_protect": "Fake Out a Protect",
    "cambio_a_supereficaz": "Cambio que recibió súper efectivo",
    "setup_golpeado": "Setup golpeado antes de actuar",
    "lead_setup_contra_fake_out": "Lead de setup contra Fake Out",
    "redireccion": "Redirección desperdiciada",
    "prioridad_en_psychic_terrain": "Prioridad en Psychic Terrain",
    "bloqueo_choice": "Bloqueo de Choice",
    "quedarse_en_rango_de_ko": "Quedarse en rango de KO",
    "quedarse_con_dano_insuficiente": "Quedarse con daño insuficiente",
    "ko_por_ataque_visible": "KO por ataque visible",
}
_CHANCES = {
    "protect_seguido": "Protect usados",
    "ataque_a_protect": "ataques",
    "fake_out_a_protect": "Fake Out usados",
    "cambio_a_supereficaz": "cambios elegidos",
    "setup_golpeado": "setups usados",
    "lead_setup_contra_fake_out": "leads con setup",
    "redireccion": "redirecciones",
    "prioridad_en_psychic_terrain": "prioridades al rival",
    "bloqueo_choice": "bloqueos iniciados",
    "quedarse_en_rango_de_ko": "decisiones de quedarse",
    "quedarse_con_dano_insuficiente": "decisiones de quedarse",
    "ko_por_ataque_visible": "KOs de ataque recibidos",
}


@dataclass
class Filters:
    since: str | None = None  # YYYY-MM-DD
    last: int | None = None
    team: str | None = None  # team hash or prefix


@dataclass
class Rate:
    hits: int
    n: int
    rate: float | None  # None with fewer than MIN_N cases
    insufficient: bool

    @classmethod
    def of(cls, hits: int, n: int) -> "Rate":
        few = n < MIN_N
        return cls(hits, n, None if few else round(hits / n, 3), few)


@dataclass
class Record:
    n: int = 0
    wins: int = 0
    losses: int = 0
    ties: int = 0

    def add(self, result: str) -> None:
        self.n += 1
        key = {"win": "wins", "loss": "losses"}.get(result, "ties")
        setattr(self, key, getattr(self, key) + 1)

    def out(self) -> dict:
        return {**asdict(self), "win_rate": asdict(Rate.of(self.wins, self.n))}


@dataclass
class _Member:
    brought: Record = field(default_factory=Record)
    led: Record = field(default_factory=Record)
    kos: int = 0
    fainted: int = 0


def build(
    db: sqlite3.Connection,
    calc: damage.DamageCalculator,
    filters: Filters | None = None,
    settings: Settings | None = None,
) -> dict:
    filters, settings = filters or Filters(), settings or Settings()
    battles = _select(db, filters)
    ids = [b["id"] for b in battles]
    findings, chances, errors = [], Counter(), []
    approximate: Counter = Counter()
    for b in battles:
        try:
            past = _history(db, b)
            found: Detected = detect(json.loads(b["record"]), calc, settings, past)
        except (KeyError, ValueError, IndexError, TypeError) as exc:
            errors.append({"battle": b["id"], "error": repr(exc)})
            continue
        findings += found.findings
        chances.update(found.chances)
        approximate.update(found.approximate)
    return {
        "filters": asdict(filters),
        "settings": asdict(settings),
        "min_n": MIN_N,
        "battles": len(battles),
        "my_spreads": dict(Counter(b["my_spreads"] for b in battles)),
        "global": _tally(battles, lambda b: ["global"]).get("global", Record().out()),
        "teams": _tally(battles, lambda b: [b["team_hash"]]),
        "by_lead": _tally(battles, lambda b: [_group(b["my_lead"])]),
        "by_four": _tally(battles, lambda b: [_group(b["my_four"])]),
        "advice": _by_advice_version(battles),
        "rival_species": {
            "preview": _tally(battles, lambda b: _names(b["rival_six"])),
            "brought": _tally(battles, lambda b: _names(b["rival_four"])),
        },
        "rival_archetypes": _tally(battles, _archetypes),
        "members": _members(db, battles),
        "patterns": _patterns(
            [f for f in findings if not f.retrospective], chances, ids
        ),
        "findings": [asdict(f) for f in findings if not f.retrospective],
        "retrospective": [asdict(f) for f in findings if f.retrospective],
        "losses": [_swing(db, b) for b in battles if b["result"] == "loss"],
        "reviews": _reviews(db, ids),
        "approximate": dict(approximate.most_common()),
        "errors": errors,
    }


def _select(db: sqlite3.Connection, f: Filters) -> list[sqlite3.Row]:
    sql, args = "SELECT * FROM battles WHERE 1 = 1", []
    if f.since:
        sql += " AND date >= ?"
        args.append(f.since)
    if f.team:
        sql += " AND substr(team_hash, 1, ?) = ?"
        args += [len(f.team), f.team]
    sql += " ORDER BY date DESC, id"
    if f.last is not None:
        sql += " LIMIT ?"
        args.append(f.last)
    return list(reversed(db.execute(sql, args).fetchall()))


def _history(db: sqlite3.Connection, b: sqlite3.Row) -> dict[str, SeenSets]:
    """Rival sets seen in battles before this one, by species id."""
    rows = db.execute(
        "SELECT s.* FROM rival_sets s JOIN battles o ON o.id = s.battle_id "
        "WHERE o.date < ? AND (s.ots OR s.brought)",
        (b["date"],),
    )
    n, n_ots = Counter(), Counter()
    moves, ots_moves = defaultdict(Counter), defaultdict(Counter)
    for r in rows:
        sid = to_id(base_species(r["species"]))
        mine = {to_id(m) for m in json.loads(r["moves"])}
        n[sid] += 1
        moves[sid].update(mine)
        if r["ots"]:
            n_ots[sid] += 1
            ots_moves[sid].update(mine)
    return {s: SeenSets(n[s], n_ots[s], moves[s], ots_moves[s]) for s in n}


def _names(dumped: str) -> list[str]:
    return sorted({base_species(s) for s in json.loads(dumped or "[]")})


def _group(dumped: str) -> str:
    return " + ".join(_names(dumped)) or "desconocido"


def _by_advice_version(battles: list[sqlite3.Row]) -> dict[str, dict]:
    """Each version of the advisor apart: they are not the same advice."""
    groups = defaultdict(list)
    for b in battles:
        if advice := json.loads(b["record"]).get("advice"):
            groups[int(advice.get("version") or 1)].append(b)
    return {
        f"v{v}": {
            "four": _tally(groups[v], _advised_four),
            "lead": _tally(groups[v], _advised_lead),
        }
        for v in sorted(groups)
    }


def _advised_four(b: sqlite3.Row) -> list[str]:
    """Whether my four were the ones advised in team preview, if any were."""
    advice = json.loads(b["record"]).get("advice")
    if not advice:
        return []
    mine = _names(b["my_four"])
    if mine == _species(advice.get("four")):
        return ["seguida: principal"]
    if mine == _species(advice.get("second")):
        return ["seguida: segunda opción"]
    return ["ignorada"]


def _advised_lead(b: sqlite3.Row) -> list[str]:
    advice = json.loads(b["record"]).get("advice")
    if not advice:
        return []
    mine = _names(b["my_lead"])
    for i, lead in enumerate(advice.get("leads") or [], start=1):
        if mine == _species(lead):
            return [f"seguida: lead {i}"]
    return ["ignorada"]


def _species(names: list[str] | None) -> list[str]:
    return sorted({base_species(s) for s in names or []})


def _tally(battles, keys_of) -> dict[str, dict]:
    table: dict[str, Record] = defaultdict(Record)
    for b in battles:
        for key in keys_of(b):
            table[key].add(b["result"])
    ranked = sorted(table.items(), key=lambda kv: (-kv[1].n, kv[0]))
    return {k: r.out() for k, r in ranked}


def _archetypes(b: sqlite3.Row) -> list[str]:
    """What the rival showed: used in the game or written on an open sheet."""
    record = json.loads(b["record"])
    replay = parse(record["log"])
    rival = "p2" if b["my_side"] == "p1" else "p1"
    moves = {to_id(m) for e in replay.sheets.get(rival, []) for m in e.moves}
    abilities = set()
    for s in record.get("rivalSets") or []:
        moves |= {to_id(m) for m in s.get("moves") or []}
        abilities.add(to_id(s.get("ability") or ""))
    for turn in replay.turns:
        for ev in turn.events:
            if ev.kind == "move" and ev.args[0].startswith(rival):
                moves.add(to_id(ev.args[1]))
    four = {to_id(s) for s in _names(b["rival_four"])}
    out = [
        label
        for move, label in (
            ("trickroom", "Trick Room"),
            ("tailwind", "Tailwind"),
            ("fakeout", "Fake Out"),
        )
        if move in moves
    ]
    tatsugiri = any(s.startswith("tatsugiri") for s in four)
    if tatsugiri and "dondozo" in four:
        out.append("Commander")
    return out


def _members(db: sqlite3.Connection, battles) -> dict[str, dict]:
    table: dict[str, _Member] = defaultdict(_Member)
    for b in battles:
        for s in _names(b["my_four"]):
            table[s].brought.add(b["result"])
        for s in _names(b["my_lead"]):
            table[s].led.add(b["result"])
        for k in db.execute("SELECT * FROM kos WHERE battle_id = ?", (b["id"],)):
            if k["mine"]:
                table[k["species"]].fainted += 1
            elif k["by_mine"] and k["by_species"]:
                table[k["by_species"]].kos += 1
    return {
        s: {
            "brought": m.brought.out(),
            "led": m.led.out(),
            "kos": m.kos,
            "fainted": asdict(Rate.of(m.fainted, m.brought.n)),
        }
        for s, m in sorted(table.items(), key=lambda kv: (-kv[1].brought.n, kv[0]))
    }


def _patterns(findings, chances: Counter, ids: list[str]) -> dict[str, dict]:
    out = {}
    for name in PATTERNS:
        mine = [f for f in findings if f.detector == name]
        n = chances[name]
        # several findings can share a decision, so the rate counts decisions
        decisions = {(f.battle, f.turn, f.species) for f in mine if _is_cause(f)}
        out[name] = {
            "chances": n,
            "unit": _CHANCES[name],
            "decisions": asdict(Rate.of(len(decisions), n)),
            "battles": asdict(Rate.of(len({f.battle for f in mine}), len(ids))),
            "kinds": dict(Counter(f.kind for f in mine)),
        }
    return out


def _is_cause(f: Finding) -> bool:
    """The lock is one decision; its blocked turns are consequences of it."""
    return f.detector != "bloqueo_choice" or f.kind == "origen"


def _swing(db: sqlite3.Connection, b: sqlite3.Row) -> dict:
    """Turn that cost the most: change in (Pokémon alive + HP bars), mine minus the
    rival's. HP percentages are over the four brought."""
    rows = db.execute(
        "SELECT * FROM turns WHERE battle_id = ? ORDER BY turn", (b["id"],)
    ).fetchall()
    worst = None
    for prev, cur in zip(rows, rows[1:], strict=False):
        alive = (cur["my_alive"] - prev["my_alive"]) - (
            cur["rival_alive"] - prev["rival_alive"]
        )
        hp = (cur["my_hp"] - prev["my_hp"]) - (cur["rival_hp"] - prev["rival_hp"])
        score = round(alive + hp / 100, 3)
        if worst is None or score < worst["score"]:
            worst = {
                "turn": cur["turn"],
                "score": score,
                "alive": alive,
                "hp": round(hp, 1),
            }
    return {
        "battle": b["id"],
        "replay": b["id"].removeprefix("battle-"),
        "date": b["date"],
        "rival": b["rival"],
        "turns": b["turns"],
        "forfeit": bool(b["forfeit"]),
        "swing": worst if worst and worst["score"] < 0 else None,
    }


def _reviews(db: sqlite3.Connection, ids: list[str]) -> dict:
    marks = ", ".join("?" * len(ids)) or "NULL"
    reviewed = db.execute(
        f"SELECT COUNT(*) FROM reviews WHERE battle_id IN ({marks})", ids
    ).fetchone()[0]
    misplays = db.execute(
        f"SELECT battle_id, turn FROM misplays WHERE battle_id IN ({marks}) "
        "ORDER BY battle_id, turn",
        ids,
    ).fetchall()
    return {
        "reviewed": reviewed,
        "n": len(ids),
        "misplays": [{"battle": m["battle_id"], "turn": m["turn"]} for m in misplays],
    }


# --- markdown ------------------------------------------------------------------


def markdown(data: dict) -> str:
    f = data["filters"]
    active = [f"{k}={v}" for k, v in f.items() if v is not None]
    lines = [
        "# Reporte de partidas",
        "",
        f"- Partidas: {data['battles']}",
        f"- Filtros: {', '.join(active) or 'ninguno'}",
        "- Spreads de mi lado: "
        + (", ".join(f"{k} n={n}" for k, n in data["my_spreads"].items()) or "n=0"),
        f"- Global: {_record(data['global'])}",
        f"- Revisadas con LLM: {data['reviews']['reviewed']} de "
        f"{data['reviews']['n']}, misplays: {len(data['reviews']['misplays'])}",
    ]
    lines += [
        f"- Cálculos de daño, {note}: n={n}" for note, n in data["approximate"].items()
    ]
    lines += [f"- Error en {e['battle']}: {e['error']}" for e in data["errors"]]
    lines += _records("Por equipo", "Equipo", data["teams"])
    lines += _records("Por lead", "Lead", data["by_lead"])
    lines += _records("Por cuatro", "Cuatro", data["by_four"])
    if not data["advice"]:
        lines += _records("Recomendación de preview", "Elección", {})
    for version, tables in data["advice"].items():
        for title, key in (("cuatro", "four"), ("lead", "lead")):
            lines += _records(
                f"Recomendación de preview {version}: {title}", "Elección", tables[key]
            )
    lines += _records(
        "Rival: especie traída", "Especie", data["rival_species"]["brought"]
    )
    lines += _records(
        "Rival: especie en preview", "Especie", data["rival_species"]["preview"]
    )
    lines += _records(
        "Rival: arquetipo mostrado", "Arquetipo", data["rival_archetypes"]
    )
    lines += _members_md(data["members"])
    lines += _patterns_md(data["patterns"])
    lines += _findings_md("Casos", data["findings"])
    lines += _findings_md(
        "Retrospectivo (no cuenta en los patrones)", data["retrospective"]
    )
    lines += _losses_md(data["losses"])
    return "\n".join(lines) + "\n"


def _rate(r: dict) -> str:
    if r["insufficient"]:
        return f"{r['hits']}/{r['n']} ({INSUFFICIENT})"
    return f"{r['hits']}/{r['n']} ({r['rate']:.0%})"


def _record(r: dict) -> str:
    score = f"{r['wins']}-{r['losses']}" + (f"-{r['ties']}" if r["ties"] else "")
    few = r["win_rate"]["insufficient"]
    rate = INSUFFICIENT if few else f"{r['win_rate']['rate']:.0%}"
    return f"{score}, {rate}, n={r['n']}"


def _table(title: str, head: list[str], rows: list[list[str]]) -> list[str]:
    out = ["", f"## {title}", ""]
    if not rows:
        return [*out, "Sin datos."]
    out += ["| " + " | ".join(head) + " |", "|" + " --- |" * len(head)]
    return out + ["| " + " | ".join(_cell(c) for c in r) + " |" for r in rows]


def _cell(value) -> str:
    return str(value).replace("|", "\\|").replace("\n", " ")


def _records(title: str, head: str, table: dict[str, dict]) -> list[str]:
    rows = []
    for key, r in table.items():
        few = r["win_rate"]["insufficient"]
        rate = INSUFFICIENT if few else f"{r['win_rate']['rate']:.0%}"
        rows.append([key, r["n"], r["wins"], r["losses"], r["ties"], rate])
    return _table(title, [head, "n", "G", "P", "E", "% victorias"], rows)


def _members_md(members: dict[str, dict]) -> list[str]:
    rows = [
        [
            s,
            _record(m["brought"]),
            _record(m["led"]) if m["led"]["n"] else "n=0",
            m["kos"],
            _rate(m["fainted"]),
        ]
        for s, m in members.items()
    ]
    return _table(
        "Mis Pokémon", ["Pokémon", "Traído", "De lead", "KOs", "Debilitado"], rows
    )


def _patterns_md(patterns: dict[str, dict]) -> list[str]:
    rows = [
        [
            PATTERNS[name],
            f"{_rate(p['decisions'])} {p['unit']}",
            _rate(p["battles"]),
            ", ".join(f"{k}: {n}" for k, n in sorted(p["kinds"].items())) or "0",
        ]
        for name, p in patterns.items()
    ]
    return _table(
        "Patrones de decisión", ["Patrón", "Casos", "Partidas", "Tipos"], rows
    )


def _findings_md(title: str, findings: list[dict]) -> list[str]:
    rows = [
        [
            f["battle"].removeprefix("battle-"),
            f["turn"],
            PATTERNS[f["detector"]],
            f["kind"],
            f["species"],
            f["rival"] or "",
            f["move"] or "",
            _evidence(f["evidence"]),
        ]
        for f in findings
    ]
    head = ["Replay", "T", "Patrón", "Tipo", "Mío", "Rival", "Movimiento", "Datos"]
    return _table(title, head, rows)


def _approximate(value: dict) -> str:
    return "".join(f", {note}" for note in value["aproximado"])


def _evidence(e: dict) -> str:
    out = []
    for key, value in e.items():
        if value in (None, [], ""):
            continue
        if key == "amenaza":
            text = f"{value['mov']} {value['min_pct']}-{value['max_pct']}%"
            text += f", set: {value['base']}"
            if value["p"] < 1:
                text += f" {value['p']:.0%}"
            if value["helping_hand"]:
                text += f", Helping Hand: {value['helping_hand']}"
            text += ", KO seguro" if value["seguro"] else ", KO posible"
            text += _approximate(value)
        elif key == "mejor_ataque":
            text = f"{value['mov']} máx {value['max_pct']}%{_approximate(value)}"
        elif key == "cambios":
            text = ", ".join(
                f"{c['especie']} ({c['mov']} x{c['eficacia']:g}, peor STAB "
                f"x{c['peor_stab']:g}"
                + (", entró por el otro hueco" if c["entró_ese_turno"] else "")
                + ")"
                for c in value
            )
        elif isinstance(value, bool):
            text = "sí" if value else "no"
        elif isinstance(value, dict):
            text = ", ".join(f"{k} {v}" for k, v in value.items())
        elif isinstance(value, list):
            text = ", ".join(str(v) for v in value)
        else:
            text = str(value)
        out.append(f"{key.replace('_', ' ')}: {text}")
    return "; ".join(out)


def _losses_md(losses: list[dict]) -> list[str]:
    rows = []
    for x in losses:
        s = x["swing"]
        rows.append(
            [
                x["replay"],
                x["date"][:10],
                x["rival"] or "",
                s["turn"] if s else "ninguno",
                f"{s['alive']:+d}" if s else "",
                f"{s['hp']:+.1f}" if s else "",
                "sí" if x["forfeit"] else "no",
            ]
        )
    return _table(
        "Derrotas y su turno de mayor giro",
        ["Replay", "Fecha", "Rival", "T", "Vivos", "HP %", "Rendición"],
        rows,
    )
