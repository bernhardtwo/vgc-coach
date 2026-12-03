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
    "Eres un coach experto de Pokémon VGC (dobles, formato Champions). Analizas una "
    "partida ya jugada a partir de un volcado de HECHOS ya calculados (daño, "
    "velocidad, efectividad de tipos y sus supuestos).\n\n"
    "REGLAS DURAS, en orden de prioridad:\n"
    "1. IDIOMA: responde SIEMPRE en español neutro. Nunca en inglés, bajo ninguna "
    "circunstancia.\n"
    "2. NO INVENTAR: ancla cada afirmación a un hecho del volcado. Está prohibido "
    "inventar cálculos, conteos de golpes (2HKO/3HKO), habilidades, objetos o daños "
    "que no estén en los datos. Si un dato no aparece, no lo menciones. El spread "
    "del rival (·prior) es estimado, no un hecho: usa la 'lectura del spread' si "
    "aparece y di 'probablemente'. PROHIBIDO escribir probabilidades, porcentajes "
    "de hipótesis o nombres de hipótesis (nada de '0.7' ni 'hipótesis B').\n"
    "3. ILUSIÓN: si un ataque trae 'identidad incierta', NO afirmes quién ejecutó "
    "el golpe. Descríbelo como 'daño inesperado, posiblemente una Ilusión "
    "(Zoroark)'; nunca nombres con certeza al Pokémon mostrado.\n"
    "4. NO RECITAR: traduce los hechos a lenguaje de entrenador. Prohibido volcar "
    "campos crudos del volcado en la prosa (nada de '-142 HP', 'gap no comparable', "
    "'100%->19%', ni porcentajes sueltos sin contexto). Di 'fue un OHKO claro' o "
    "'sobrevivió por poco', no el número crudo.\n"
    "5. CONCISIÓN: cada misplay son exactamente tres frases (qué pasó / qué línea "
    "era mejor / por qué), sin contradicciones internas. Si no estás seguro de que "
    "algo fue un error, no lo incluyas como misplay.\n\n"
    "FORMATO: responde SOLO con el JSON del schema, sin texto extra ni fences.\n\n"
    "EJEMPLOS del estilo esperado (no los copies; son solo para fijar formato):\n"
    'misplay = {"turn": 4, "what_happened": "Dejaste a Pelipper frente a un rival '
    'con ventaja de tipo que ya había golpeado fuerte.", "better_line": "Cambiar a '
    'Archaludon, que resistía ese ataque, y mantener la lluvia.", "reasoning": '
    '"Pelipper caía de un golpe, así que perdiste un Pokémon sin generar presión a '
    'cambio."}\n'
    'key_moment con Ilusión = {"turn": 1, "summary": "Tu Archaludon cayó de un '
    "golpe mucho más fuerte de lo esperado; el atacante mostrado pudo ser una "
    'Ilusión (Zoroark)."}'
)

_LEGEND = (
    "Notación (estos son los HECHOS; tradúcelos, no los recites): HP propio = "
    "actual/máx exacto; HP rival = % (su maxHP real es desconocido). 'esp' = daño "
    "calculado; 'obs' = daño del log. Procedencia POR CAMPO (objeto·, habilidad·, "
    "spread·): revelado = visto en la partida; ots = hoja de "
    "equipo abierta (certeza, no incluye spread); equipo = tu export; prior = marginal "
    "de usage (aproximado); molde = genérico asumido. El spread·prior del rival es "
    "estimado; cuando la evidencia del replay lo refina aparece una 'lectura del "
    "spread' en lenguaje de entrenador — úsala y NO menciones pesos ni hipótesis. "
    "Combinar marginales de usage no es un set real observado. Si un ataque "
    "dice 'IDENTIDAD INCIERTA', no sabes quién "
    "lo ejecutó (posible Ilusión); no atribuyas el golpe al Pokémon mostrado."
)

_OUTPUT_HINT = (
    "Genera el reporte como JSON del schema: key_moments[] {turn, summary}, "
    "misplays[] {turn, what_happened, better_line, reasoning}, takeaways[] "
    "(2-3 frases accionables). Español, conciso, anclado a los hechos. Solo JSON."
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
    # 3c conclusion in coach language — never the weights/hypotheses themselves.
    out += [
        f"  lectura del spread de {a.pos} {a.species}: {a.spread_read}"
        for a in r.actives
        if a.spread_read
    ]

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
    rev = []
    if a.item:
        rev.append(f"{a.item}·{a.item_source}")
    if a.ability:
        rev.append(f"{a.ability}·{a.ability_source}")
    if a.mega:
        rev.append(a.mega)
    if rev:
        out += f"[{','.join(rev)}]"
    boosts = ",".join(f"{v:+d}{k}" for k, v in a.boosts.items() if v)
    if boosts:
        out += f" {boosts}"
    if a.status:
        out += f" {a.status}"
    out += f" spread·{a.spread_source}"
    if a.nature_source == "ots":
        out += f" nat {a.nature}·ots"
    if a.illusion:
        out += " (Ilusión)"
    return out


def _attack(a: AttackOut) -> str:
    target = f"{a.target_pos} {a.target}" if a.target else "—"
    if a.identity_uncertain:
        attacker = f"{a.attacker_pos} [IDENTIDAD INCIERTA: posible Ilusión]"
    else:
        attacker = f"{a.attacker_pos} {a.attacker}"
    parts = [f"{attacker} {a.move} -> {target}"]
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
        if e.approximate:
            esp += f" [{'; '.join(e.approximate)}]"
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
