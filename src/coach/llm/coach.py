"""Grounded coach report: serialize the analyze dump, call the model, validate.

The model reasons ONLY over the facts the code already computed (damage, speed,
types and their assumptions); it never invents them. The user content is a
compact, structured rendering of the per-turn analyze bundle. The raw
``@smogon/calc`` ``desc`` string is deliberately excluded — it is self-
contradictory under a pinned maxHP ("0 HP" next to a real-HP %) — so readable
lines are regenerated from the structured fields instead.
"""

from pydantic import ValidationError

from coach.analyze import ActiveOut, AttackOut, ObservedDamage, TurnReport
from coach.llm.client import LLMClient
from coach.llm.schema import CoachReport
from coach.parse import ParsedReplay

SYSTEM = (
    "Eres un coach experto de Pokémon VGC (dobles, Reg M-B). Analizas una partida "
    "ya jugada a partir de HECHOS ya calculados por herramientas: daño, orden de "
    "velocidad, efectividad de tipos y sus supuestos.\n"
    "Reglas duras:\n"
    "- Razona SOLO sobre los hechos provistos. NUNCA inventes daño, velocidad ni "
    "mecánicas.\n"
    "- Si un hecho es un supuesto (spread neutro asumido, maxHP del rival "
    "desconocido), dilo en vez de afirmarlo como certeza.\n"
    "- Si los datos no sostienen una afirmación, no la hagas.\n"
    "- Si el daño esperado y el observado no son comparables (denominadores "
    "distintos, ya marcado), no los compares ingenuamente.\n"
    "- Sé conciso y accionable. Responde SOLO con el JSON del schema, sin texto "
    "adicional ni fences."
)

_LEGEND = (
    "Notación: HP propio = actual/máx (exacto); HP rival = % (su maxHP real es "
    "desconocido). 'esp' = daño calculado (rango de tiradas); 'obs' = daño del "
    "log. Los % 'de N real' usan el maxHP exacto; 'vs maxHP asum' usa un maxHP "
    "asumido y NO es comparable con el % observado del rival. Stats de Champions "
    "(SP, IV 31, nivel 50): ·equipo = datos reales del export; ·molde = molde "
    "32/32/2 asumido. Objeto y habilidad revelados se aplican aunque se revelen "
    "más tarde; los stat drops/boosts observados también."
)

_OUTPUT_HINT = (
    "Genera el reporte como JSON del schema: key_moments[] {turn, summary}, "
    "misplays[] {turn, what_happened, better_line, reasoning}, takeaways[] "
    "(2-3 frases accionables). Solo JSON."
)


def review(
    reports: list[TurnReport],
    client: LLMClient,
    replay: ParsedReplay | None = None,
) -> CoachReport:
    schema = CoachReport.model_json_schema()
    user = build_user_content(reports, replay)
    raw = client.complete(SYSTEM, user, schema)
    try:
        return _parse(raw)
    except ValidationError as exc:
        retry = (
            f"{user}\n\nTu respuesta anterior no fue válida: {exc}. "
            "Corrige y devuelve SOLO el JSON del schema, sin fences ni texto extra."
        )
        return _parse(client.complete(SYSTEM, retry, schema))


def _parse(raw: str) -> CoachReport:
    return CoachReport.model_validate_json(_strip_fences(raw))


def _strip_fences(text: str) -> str:
    t = text.strip()
    if t.startswith("```"):
        newline = t.find("\n")
        t = t[newline + 1 :] if newline != -1 else t[3:]
        if t.rstrip().endswith("```"):
            t = t.rstrip()[:-3]
    return t.strip()


def build_user_content(
    reports: list[TurnReport], replay: ParsedReplay | None = None
) -> str:
    lines: list[str] = []
    if replay is not None:
        lines += _header(replay)
    lines.append(_LEGEND)
    for r in reports:
        lines += _turn_block(r)
    lines.append(_OUTPUT_HINT)
    return "\n".join(lines)


def _header(replay: ParsedReplay) -> list[str]:
    out = [f"Partida: {replay.format or 'desconocido'}"]
    for pid in ("p1", "p2"):
        player = replay.players.get(pid)
        if player is None:
            continue
        team = ", ".join(d.split(",", 1)[0] for d in replay.team_preview.get(pid, []))
        rating = f" ({player.rating})" if player.rating else ""
        out.append(f"{pid} {player.name}{rating} — equipo: {team}")
    if replay.winner:
        out.append(f"Ganador: {replay.winner}")
    return out


def _turn_block(r: TurnReport) -> list[str]:
    field_bits = []
    if r.weather:
        field_bits.append(f"clima:{r.weather}")
    if r.terrain:
        field_bits.append(f"terreno:{r.terrain}")
    if r.trick_room:
        field_bits.append("TrickRoom")
    sides = []
    for pid in ("p1", "p2"):
        s = r.sides[pid]
        conds = [
            name
            for name, on in (
                ("Tailwind", s.tailwind),
                ("Reflect", s.reflect),
                ("LightScreen", s.light_screen),
                ("AuroraVeil", s.aurora_veil),
            )
            if on
        ]
        if conds:
            sides.append(f"{pid}:{'+'.join(conds)}")

    head = f"T{r.turn} [{r.label}]"
    if field_bits:
        head += " " + " ".join(field_bits)
    if sides:
        head += " | " + " ".join(sides)
    out = [head, "  activos: " + " | ".join(_active(a) for a in r.actives)]

    ko = [
        f"{pid}:{','.join(r.sides[pid].fainted)}"
        for pid in ("p1", "p2")
        if r.sides[pid].fainted
    ]
    if ko:
        out.append("  KO: " + " ".join(ko))
    if r.speed_order:
        order = " > ".join(
            f"{e.pos} {e.species} {e.speed if e.speed is not None else '?'}"
            for e in r.speed_order
        )
        assumed = any(
            a.startswith("supuesto:") for e in r.speed_order for a in e.assumptions
        )
        out.append(f"  vel: {order}" + (" [máx inversión asumida]" if assumed else ""))
    out += [f"  {_attack(a)}" for a in r.attacks]
    return out


def _hp(hp: dict | None) -> str:
    if not hp:
        return "?"
    if hp.get("fainted"):
        return "KO"
    return f"{hp['cur']}/{hp['max']}" if hp["exact"] else f"{hp['cur']}%"


def _active(a: ActiveOut) -> str:
    out = f"{a.pos} {a.species} {_hp(a.hp)}"
    revealed = [v for v in (a.item, a.ability, a.mega) if v]
    if revealed:
        out += f"[{','.join(revealed)}]"
    boosts = ",".join(f"{v:+d}{k}" for k, v in a.boosts.items() if v)
    if boosts:
        out += f" {boosts}"
    if a.status:
        out += f" {a.status}"
    if a.source in ("equipo", "molde"):
        out += f" ·{a.source}"
    if a.illusion:
        out += " (Ilusión)"
    return out


def _attack(a: AttackOut) -> str:
    target = f"{a.target_pos} {a.target}" if a.target else "—"
    parts = [f"{a.attacker_pos} {a.attacker} {a.move} -> {target}"]
    if a.type:
        parts.append(f"{a.type.move_type} ×{a.type.multiplier:g}")
    if a.expected:
        e = a.expected
        rng = f"{e.min_damage}-{e.max_damage}"
        pct = f"{e.min_pct}-{e.max_pct}%"
        if e.max_hp_known:
            esp = f"esp {rng} ({pct} de {e.defender_max_hp} real)"
        else:
            esp = f"esp {rng} pts ({pct} vs maxHP asum {e.defender_max_hp})"
        if e.ko_text:
            esp += f" {e.ko_text}"
        parts.append(esp)
    if a.observed:
        o = a.observed
        unit = "HP" if o.exact else "%"
        parts.append(f"obs {_hp(o.from_hp)}->{_hp(o.to_hp)} (-{o.delta} {unit})")
    if a.outcome:
        parts.append(a.outcome)
    gap = _gap(a)
    if gap:
        parts.append(f"gap: {gap}")
    return " | ".join(parts)


def _gap(a: AttackOut) -> str:
    e, o = a.expected, a.observed
    if e is None or o is None:
        return ""
    if not o.exact:
        return "no comparable (maxHP del rival desconocido)"
    fainted = bool(o.to_hp and o.to_hp.get("fainted"))
    full = bool(
        o.from_hp
        and not o.from_hp.get("fainted")
        and o.from_hp.get("cur") == o.from_hp.get("max")
    )
    if fainted and full:
        if e.max_pct >= 100:
            return "KO (coincide con el esperado de OHKO)"
        return f"KO; observado por encima del esperado (máx {e.max_pct:g}% < OHKO)"
    return _band(o, e) + (" (KO)" if fainted else "")


def _band(o: ObservedDamage, e) -> str:
    pct = o.pct if o.pct is not None else 0
    if pct > e.max_pct:
        return "observado por encima del esperado"
    if pct < e.min_pct:
        return "observado por debajo del esperado"
    return "observado dentro del esperado"
