import argparse

from coach.facts import damage, dex, speed, types
from coach.ingest import load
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

    calc_p = sub.add_parser(
        "calc", help="Bundle de hechos (daño, tipo, velocidad) de un matchup."
    )
    calc_p.add_argument("attacker", help="Especie atacante, p. ej. Garchomp.")
    calc_p.add_argument("defender", help="Especie defensora.")
    calc_p.add_argument("move", help="Movimiento, p. ej. Earthquake.")
    calc_p.add_argument("--level", type=int, default=50)
    calc_p.add_argument("--weather", choices=["rain", "sun", "sand", "snow"])
    calc_p.add_argument("--terrain", choices=["electric", "grassy", "psychic", "misty"])
    calc_p.add_argument("--atk-item")
    calc_p.add_argument("--def-item")
    calc_p.add_argument("--atk-ability")
    calc_p.add_argument("--def-ability")
    calc_p.add_argument("--atk-nature")
    calc_p.add_argument("--def-nature")
    calc_p.add_argument("--atk-evs", help='Spread, p. ej. "atk=252,spe=4".')
    calc_p.add_argument("--def-evs", help='Spread, p. ej. "hp=252,def=252".')
    calc_p.add_argument("--tailwind", action="store_true")
    calc_p.add_argument("--trick-room", action="store_true")

    args = parser.parse_args(argv)
    if args.command == "dump":
        return _cmd_dump(args.replay)
    if args.command == "calc":
        return _cmd_calc(args)
    parser.print_help()
    return 0


def _cmd_dump(replay: str) -> int:
    print(_render_dump(parse(load(replay))))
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


def _calc_damage_section(
    args: argparse.Namespace, atk_evs: dict | None, def_evs: dict | None
) -> str:
    attacker = damage.Pokemon(
        args.attacker,
        level=args.level,
        item=args.atk_item,
        ability=args.atk_ability,
        nature=args.atk_nature,
        evs=atk_evs,
    )
    defender = damage.Pokemon(
        args.defender,
        level=args.level,
        item=args.def_item,
        ability=args.def_ability,
        nature=args.def_nature,
        evs=def_evs,
    )
    field = damage.Field(
        weather=args.weather.capitalize() if args.weather else None,
        terrain=args.terrain.capitalize() if args.terrain else None,
    )
    head = f"Daño: {args.attacker} {args.move} vs. {args.defender}"
    try:
        facts = damage.calc(attacker, defender, args.move, field)
    except RuntimeError as exc:
        return f"{head}\n  no disponible ({exc})"
    if facts.max_damage == 0:
        return f"{head}\n  sin daño (inmune o movimiento sin daño)"
    body = (
        f"  {facts.min_damage}-{facts.max_damage} "
        f"({facts.min_pct}%-{facts.max_pct}%)  ·  {facts.ko_text}"
    )
    return f"{head}\n{body}\n  {facts.desc}" if facts.desc else f"{head}\n{body}"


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
        level=args.level,
        nature=args.atk_nature,
        spe_ev=(atk_evs or {}).get("spe"),
        item=args.atk_item,
        ability=args.atk_ability,
    )
    b = speed.SpeedSpec(
        args.defender,
        level=args.level,
        nature=args.def_nature,
        spe_ev=(def_evs or {}).get("spe"),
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


if __name__ == "__main__":
    raise SystemExit(main())
