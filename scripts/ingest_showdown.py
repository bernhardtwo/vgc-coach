"""Legal abilities and STAB attacks per forme, from Showdown's published JSON data.

The @smogon/calc dex carries one ability per species and no learnsets. Data only:
no Showdown code is executed.

Usage: uv run python scripts/ingest_showdown.py [pokedex.json learnsets.json]
"""

import json
import sys
import urllib.request
from pathlib import Path

BASE = "https://play.pokemonshowdown.com/data/"
DATA = Path(__file__).resolve().parents[1] / "data"


def main(argv: list[str]) -> int:
    pokedex, learnsets = (
        json.loads(_read(name, argv[i] if len(argv) == 2 else None))
        for i, name in enumerate(("pokedex.json", "learnsets.json"))
    )
    abilities = {
        sid: list(dict.fromkeys(entry["abilities"].values()))
        for sid, entry in sorted(pokedex.items())
        if entry.get("abilities")
    }
    _write("abilities-gen9.json", BASE + "pokedex.json", "abilities", abilities)
    moves = json.loads((DATA / "dex-gen9.json").read_text(encoding="utf-8"))["moves"]
    attacks = {}
    for sid in sorted(pokedex):
        legal = sorted(
            m
            for m in learned(sid, pokedex, learnsets)
            if m in moves
            and moves[m]["category"] != "Status"
            and moves[m]["type"] in pokedex[sid].get("types", ())
        )
        if legal:
            attacks[sid] = legal
    _write("stab-attacks-gen9.json", BASE + "learnsets.json", "attacks", attacks)
    return 0


def learned(sid: str, pokedex: dict, learnsets: dict) -> set[str]:
    """Gen 9 moves of the forme, its base forme and its pre-evolutions; the last
    generation it appeared in when it is not in gen 9."""
    out: set[str] = set()
    seen: set[str] = set()
    queue = [sid]
    while queue:
        cur = queue.pop()
        if cur in seen or cur not in pokedex:
            continue
        seen.add(cur)
        table = learnsets.get(cur, {}).get("learnset", {})
        gens = {s[0] for sources in table.values() for s in sources}
        last = max(gens, default="9")
        out |= {m for m, src in table.items() if any(s[0] == last for s in src)}
        entry = pokedex[cur]
        for key in ("baseSpecies", "changesFrom", "prevo"):
            if entry.get(key):
                queue.append("".join(c for c in entry[key].lower() if c.isalnum()))
    return out


def _read(name: str, path: str | None) -> str:
    if path:
        return Path(path).read_text(encoding="utf-8")
    with urllib.request.urlopen(BASE + name, timeout=60) as reply:
        return reply.read().decode("utf-8")


def _write(name: str, source: str, key: str, table: dict) -> None:
    (DATA / name).write_text(
        json.dumps({"source": source, key: table}, separators=(",", ":")),
        encoding="utf-8",
    )
    print(f"{DATA / name}: {len(table)} formas")


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
