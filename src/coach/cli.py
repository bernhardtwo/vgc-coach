import argparse


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        prog="coach",
        description="Genera reportes de coaching de replays de Pokémon VGC.",
    )
    parser.add_argument(
        "replay",
        nargs="?",
        help="URL del replay de Pokémon Showdown o ruta a un archivo local.",
    )
    parser.parse_args(argv)
    print("coach: aún no implementado.")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
