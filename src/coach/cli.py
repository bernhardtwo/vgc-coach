import argparse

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
    args = parser.parse_args(argv)

    if args.command == "dump":
        return _cmd_dump(args.replay)
    parser.print_help()
    return 0


def _cmd_dump(replay: str) -> int:
    print(_render(parse(load(replay))))
    return 0


def _render(replay: ParsedReplay) -> str:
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

    revealed = list(_render_reveals(replay))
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
