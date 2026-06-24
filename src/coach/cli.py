import argparse
import json
import sys
from pathlib import Path

from pydantic import ValidationError

from coach import analyze as analyze_mod
from coach.facts import damage, dex, speed, stats, teams, types
from coach.ingest import load
from coach.llm import coach as coach_mod
from coach.llm.client import LLMError, OllamaClient
from coach.parse import ParsedReplay, parse


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="coach",
        description="Genera reportes de coaching de replays de Pokémon VGC.",
    )
    sub = parser.add_subparsers(dest="command")

    dump_p = sub.add_parser(
        "dump", help="Imprime la secuencia estructurada de un replay."
    )
    dump_p.add_argument(
        "replay",
        help="URL del replay o ruta a un archivo (.html/.json/.log).",
    )

    analyze_p = sub.add_parser(
        "analyze",
        help="Volcado de hechos por turno (parse -> state -> facts) de un replay.",
    )
    analyze_p.add_argument(
        "replay", help="URL del replay o ruta a un archivo (.html/.json/.log)."
    )
    analyze_p.add_argument(
        "--json", action="store_true", help="Emite el bundle como JSON."
    )
    analyze_p.add_argument(
        "--team",
        help="Export de Showdown de tu equipo; fija tu lado con datos reales (SP).",
    )

    review_p = sub.add_parser(
        "review",
        help="Reporte de coaching (LLM) sobre los hechos de un replay.",
    )
    review_p.add_argument(
        "replay", help="URL del replay o ruta a un archivo (.html/.json/.log)."
    )
    review_p.add_argument(
        "--json", action="store_true", help="Emite el CoachReport como JSON."
    )
    review_p.add_argument(
        "--team",
        help="Export de Showdown de tu equipo; fija tu lado con datos reales (SP).",
    )

    calc_p = sub.add_parser(
        "calc", help="Bundle de hechos (daño, tipo, velocidad) de un matchup."
    )
    calc_p.add_argument("attacker", help="Especie atacante, p. ej. Garchomp.")
    calc_p.add_argument("defender", help="Especie defensora.")
    calc_p.add_argument("move", help="Movimiento, p. ej. Earthquake.")
    calc_p.add_argument("--weather", choices=["rain", "sun", "sand", "snow"])
    calc_p.add_argument("--terrain", choices=["electric", "grassy", "psychic", "misty"])
    calc_p.add_argument("--atk-item")
    calc_p.add_argument("--def-item")
    calc_p.add_argument("--atk-ability")
    calc_p.add_argument("--def-ability")
    calc_p.add_argument("--atk-nature")
    calc_p.add_argument("--def-nature")
    calc_p.add_argument("--atk-evs", help='Stat Points, p. ej. "atk=32,spe=32".')
    calc_p.add_argument("--def-evs", help='Stat Points, p. ej. "hp=32,spd=32".')
    calc_p.add_argument("--tailwind", action="store_true")
    calc_p.add_argument("--trick-room", action="store_true")

    args = parser.parse_args(argv)
    if args.command == "dump":
        return _cmd_dump(args.replay)
    if args.command == "analyze":
        return _cmd_analyze(args)
    if args.command == "review":
        return _cmd_review(args)
    if args.command == "calc":
        return _cmd_calc(args)
    parser.print_help()
    return 0


def _cmd_dump(replay: str) -> int:
    print(_render_dump(parse(load(replay))))
    return 0


def _load_team(path: str | None) -> dict | None:
    if not path:
        return None
    return teams.parse_team(Path(path).read_text(encoding="utf-8"))


def _cmd_analyze(args: argparse.Namespace) -> int:
    replay = parse(load(args.replay))
    team = _load_team(args.team)
    with damage.DamageCalculator() as calc:
        reports = analyze_mod.analyze(replay, calc, team)
    if args.json:
        print(json.dumps(analyze_mod.report_to_dict(reports), ensure_ascii=False))
    else:
        print(_render_analyze(reports))
    return 0


def _cmd_review(args: argparse.Namespace) -> int:
    replay = parse(load(args.replay))
    team = _load_team(args.team)
    with damage.DamageCalculator() as calc:
        reports = analyze_mod.analyze(replay, calc, team)
    try:
        report = coach_mod.review(reports, OllamaClient(), replay)
    except (LLMError, ValidationError) as exc:
        print(f"No se pudo generar el reporte: {exc}", file=sys.stderr)
        return 1
    if args.json:
        print(report.model_dump_json(indent=2))
    else:
        print(_render_report(report))
    return 0


def _cmd_calc(args: argparse.Namespace) -> int:
    atk_evs = _parse_evs(args.atk_evs)
    def_evs = _parse_evs(args.def_evs)
    sections = [
        _calc_damage_section(args, atk_evs, def_evs),
        _calc_type_section(args),
        _calc_speed_section(args, atk_evs, def_evs),
    ]
    print("\n\n".join(s for s in sections if s))
    return 0


def _parse_evs(text: str | None) -> dict[str, int] | None:
    if not text:
        return None
    out: dict[str, int] = {}
    for pair in text.split(","):
        key, _, value = pair.partition("=")
        out[key.strip()] = int(value)
    return out


def _champions_pokemon(
    species: str,
    sp: dict | None,
    nature: str | None,
    item: str | None,
    ability: str | None,
) -> damage.Pokemon:
    final = stats.compute_stats(dex.species(species).base_stats, sp or {}, nature)
    return damage.Pokemon(species, item=item, ability=ability, stats=final)


def _calc_damage_section(
    args: argparse.Namespace, atk_sp: dict | None, def_sp: dict | None
) -> str:
    head = f"Daño: {args.attacker} {args.move} vs. {args.defender}"
    try:
        attacker = _champions_pokemon(
            args.attacker, atk_sp, args.atk_nature, args.atk_item, args.atk_ability
        )
        defender = _champions_pokemon(
            args.defender, def_sp, args.def_nature, args.def_item, args.def_ability
        )
    except KeyError as exc:
        return f"{head}\n  no disponible ({exc})"
    field = damage.Field(
        weather=args.weather.capitalize() if args.weather else None,
        terrain=args.terrain.capitalize() if args.terrain else None,
    )
    try:
        facts = damage.calc(attacker, defender, args.move, field)
    except RuntimeError as exc:
        return f"{head}\n  no disponible ({exc})"
    if facts.max_damage == 0:
        return f"{head}\n  sin daño (inmune o movimiento sin daño)"
    # the @smogon desc is omitted: with injected Champions stats it would show
    # the EV spread (0 EV) instead of the real SP build.
    body = (
        f"  {facts.min_damage}-{facts.max_damage} "
        f"({facts.min_pct}%-{facts.max_pct}%)  ·  {facts.ko_text}"
    )
    return f"{head}\n{body}"


def _calc_type_section(args: argparse.Namespace) -> str:
    try:
        mv = dex.move(args.move)
        sp = dex.species(args.defender)
    except KeyError as exc:
        return f"Tipo: no disponible ({exc})"
    facts = types.effectiveness(mv.type, sp.types, defender_ability=args.def_ability)
    lines = [
        f"Tipo: {mv.type} vs {sp.name} [{'/'.join(sp.types)}] -> {facts.label}",
        *(f"  {note}" for note in facts.notes),
    ]
    return "\n".join(lines)


def _calc_speed_section(
    args: argparse.Namespace, atk_evs: dict | None, def_evs: dict | None
) -> str:
    field = speed.SpeedField(
        weather=args.weather,
        terrain=args.terrain,
        tailwind=args.tailwind,
        trick_room=args.trick_room,
    )
    a = speed.SpeedSpec(
        args.attacker,
        nature=args.atk_nature,
        spe_sp=(atk_evs or {}).get("spe"),
        item=args.atk_item,
        ability=args.atk_ability,
    )
    b = speed.SpeedSpec(
        args.defender,
        nature=args.def_nature,
        spe_sp=(def_evs or {}).get("spe"),
        item=args.def_item,
        ability=args.def_ability,
    )
    try:
        comparison = speed.outspeeds(a, b, field)
    except KeyError as exc:
        return f"Velocidad: no disponible ({exc})"
    verdict = {"a": args.attacker, "b": args.defender, "tie": "empate"}[
        comparison.faster
    ]
    lines = [
        f"Velocidad: {args.attacker} {comparison.a.value} vs "
        f"{args.defender} {comparison.b.value} -> {verdict}",
        *(f"  {note}" for note in comparison.assumptions),
    ]
    return "\n".join(lines)


def _render_dump(replay: ParsedReplay) -> str:
    lines = [f"Formato: {replay.format} (gen {replay.gen}, {replay.gametype})"]
    for pid in ("p1", "p2"):
        player = replay.players.get(pid)
        if player:
            rating = f" ({player.rating})" if player.rating else ""
            lines.append(f"  {pid}: {player.name}{rating}")
    if replay.rules:
        lines.append(f"Reglas: {'; '.join(replay.rules)}")

    lines.append("\nTeam preview:")
    for pid in ("p1", "p2"):
        species = [d.split(",", 1)[0] for d in replay.team_preview.get(pid, [])]
        lines.append(f"  {pid}: {', '.join(species)}")

    for turn in replay.turns:
        if not turn.events:
            continue
        label = "inicio" if turn.number == 0 else f"turno {turn.number}"
        lines.append(f"\n[{label}]")
        lines += [f"  {ev.kind:<14} {' | '.join(ev.args)}" for ev in turn.events]

    if replay.winner:
        lines.append(f"\nGanador: {replay.winner}")

    revealed = _render_reveals(replay)
    if revealed:
        lines.append("\nRevelado:")
        lines += revealed
    return "\n".join(lines)


def _render_reveals(replay: ParsedReplay) -> list[str]:
    rows = []
    for key, reveal in replay.reveals.items():
        bits = []
        if reveal.item:
            bits.append(f"objeto {reveal.item}")
        if reveal.ability:
            bits.append(f"habilidad {reveal.ability}")
        if reveal.mega:
            bits.append(f"mega {reveal.mega}")
        if bits:
            rows.append(f"  {key} — {', '.join(bits)}")
    return rows


def _render_analyze(reports: list[analyze_mod.TurnReport]) -> str:
    blocks = [_render_turn(r) for r in reports]
    return "\n\n".join(blocks)


def _render_turn(r: analyze_mod.TurnReport) -> str:
    lines = [f"═══ {r.label} ═══"]
    field_bits = []
    if r.weather:
        field_bits.append(f"clima {r.weather}")
    if r.terrain:
        field_bits.append(f"terreno {r.terrain}")
    if r.trick_room:
        field_bits.append("Trick Room")
    if field_bits:
        lines.append("Campo: " + " · ".join(field_bits))
    side_bits = [
        f"{pid} {cond}"
        for pid in ("p1", "p2")
        for cond, on in (
            ("Tailwind", r.sides[pid].tailwind),
            ("Reflect", r.sides[pid].reflect),
            ("Light Screen", r.sides[pid].light_screen),
            ("Aurora Veil", r.sides[pid].aurora_veil),
        )
        if on
    ]
    if side_bits:
        lines.append("Lados: " + " | ".join(side_bits))

    lines.append("Activos:")
    for a in r.actives:
        lines += _active_lines(a)

    lines += _speed_lines(r)
    lines += _attack_lines(r.attacks)
    if r.notes:
        lines.append("Notas:")
        lines += [f"  - {n}" for n in r.notes]
    return "\n".join(lines)


def _hp_str(hp: dict | None) -> str:
    if hp is None:
        return "?"
    if hp.get("fainted"):
        return "KO"
    return f"{hp['cur']}/{hp['max']}" if hp["exact"] else f"{hp['cur']}%"


def _boosts_str(boosts: dict[str, int]) -> str:
    return " ".join(f"{v:+d} {k}" for k, v in boosts.items() if v)


_SRC_TAG = {"revelado": "rev", "equipo": "eq", "prior": "prior", "molde": "molde"}


def _hyp_str(h: analyze_mod.SpreadHypothesis) -> str:
    sp = ",".join(f"{k}{v}" for k, v in h.sp.items())
    return f"{h.nature} {{{sp}}} prior {h.weight:.0%}→post {h.posterior:.0%}"


def _active_lines(a: analyze_mod.ActiveOut) -> list[str]:
    parts = [a.pos, a.species, _hp_str(a.hp)]
    if a.status:
        parts.append(a.status)
    boosts = _boosts_str(a.boosts)
    if boosts:
        parts.append(boosts)
    rev = []
    if a.item:
        rev.append(f"obj {a.item}·{_SRC_TAG.get(a.item_source, a.item_source)}")
    if a.ability:
        rev.append(
            f"hab {a.ability}·{_SRC_TAG.get(a.ability_source, a.ability_source)}"
        )
    if a.mega:
        rev.append(f"mega {a.mega}")
    line = "  ".join(parts)
    if rev:
        line += f"  [{', '.join(rev)}]"
    line += f"  spread·{a.spread_source}"
    if a.illusion:
        line += "  (Ilusión)"
    out = [f"  {line}"]
    if a.spread_source == "prior" and a.spread_hypotheses:
        hyps = " · ".join(_hyp_str(h) for h in a.spread_hypotheses)
        out.append(f"      hipótesis spread: {hyps}")
        if a.spread_read:
            out.append(f"      lectura: {a.spread_read}")
    return out


def _speed_lines(r: analyze_mod.TurnReport) -> list[str]:
    if not r.speed_order:
        return []
    suffix = ", Trick Room" if r.trick_room else ""
    lines = [f"Velocidad (orden de acción{suffix}):"]
    assumed: list[str] = []
    for e in r.speed_order:
        mods = [a for a in e.assumptions if not a.startswith("supuesto:")]
        value = e.speed if e.speed is not None else "?"
        tail = f"  ({'; '.join(mods)})" if mods else ""
        lines.append(f"  {e.pos} {e.species} {value}{tail}")
        for a in e.assumptions:
            if a.startswith("supuesto:") and a not in assumed:
                assumed.append(a)
    if assumed:
        lines.append("  " + "; ".join(assumed))
    return lines


def _attack_lines(attacks: list[analyze_mod.AttackOut]) -> list[str]:
    if not attacks:
        return []
    lines = ["Ataques:"]
    for a in attacks:
        target = f"{a.target_pos} {a.target}" if a.target else "—"
        head = f"  {a.attacker_pos} {a.attacker} · {a.move} → {target}"
        if a.outcome:
            head += f"  ({a.outcome})"
        if a.identity_uncertain:
            head += "  [identidad incierta: posible Ilusión]"
        lines.append(head)
        if a.type:
            notes = f"  {' '.join(a.type.notes)}" if a.type.notes else ""
            lines.append(f"    tipo: {a.type.move_type} → {a.type.label}{notes}")
        if a.expected:
            e = a.expected
            ko = f" · {e.ko_text}" if e.ko_text else ""
            pts = f"{e.min_damage}-{e.max_damage}"
            pct = f"{e.min_pct}%-{e.max_pct}%"
            if e.max_hp_known:
                basis = f"{pct} de {e.defender_max_hp} HP"
            else:
                basis = f"{pct} vs maxHP asumido {e.defender_max_hp}"
                pts += " pts"
            lines.append(f"    esperado: {pts} ({basis}){ko}")
        if a.observed:
            o = a.observed
            tr = f"{_hp_str(o.from_hp)}→{_hp_str(o.to_hp)}"
            if o.exact:
                detail = f"−{o.delta} HP = {o.pct}% de {o.vs_max_hp}"
            else:
                detail = f"−{o.delta}% del HP real, desconocido"
            lines.append(f"    observado: {tr} ({detail})")
        for note in a.assumptions:
            lines.append(f"    {note}")
    return lines


def _render_report(report: coach_mod.CoachReport) -> str:
    lines = ["Momentos clave:"]
    lines += [f"  T{m.turn}: {m.summary}" for m in report.key_moments]
    lines.append("\nMisplays:")
    if not report.misplays:
        lines.append("  (ninguno detectado)")
    for m in report.misplays:
        lines.append(f"  T{m.turn}: {m.what_happened}")
        lines.append(f"    mejor línea: {m.better_line}")
        lines.append(f"    razón: {m.reasoning}")
    lines.append("\nConclusiones:")
    lines += [f"  - {t}" for t in report.takeaways]
    return "\n".join(lines)


if __name__ == "__main__":
    raise SystemExit(main())
