"""Manual, offline ingestion of Smogon chaos usage stats into data/usage-<reg>.json.

Run this yourself with network access; the coach never downloads on the hot path.
The raw chaos JSON (~12-20 MB) is cached under data/cache/ and re-distilled offline.

Bridge: Reg M-D started on 2026-12-02 and has no stats yet, so the defaults ingest
the mature Reg M-C as an approximation. Species new to M-D are simply absent:

    uv run python scripts/ingest_usage.py
    uv run python scripts/ingest_usage.py \\
        --format gen9championsvgc2026regmd --month 2026-12
    uv run python scripts/ingest_usage.py --extension   # also extension/data/usage.json
"""

import argparse
import json
import re
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from coach.facts import dex
from coach.priors import distill, stab_rates

_ROOT = Path(__file__).resolve().parents[1]
_CACHE = _ROOT / "data" / "cache"
_EXTENSION = _ROOT / "extension" / "data" / "usage.json"
_REG_RE = re.compile(r"reg([a-z])([a-z])(bo3)?$")


def reg_label(fmt: str) -> str:
    """'gen9championsvgc2026regmc' -> 'Reg M-C'; unknown ids come back as is."""
    m = _REG_RE.search(fmt)
    if m is None:
        return fmt
    return f"Reg {m[1].upper()}-{m[2].upper()}" + (" Bo3" if m[3] else "")


def usage_note(fmt: str, target: str) -> str:
    if fmt == target:
        return reg_label(fmt)
    return f"{reg_label(fmt)} (puente, aproximado para {reg_label(target)[4:]})"


def default_out(target: str) -> Path:
    m = re.search(r"reg[a-z]+?(?=bo3|$)", target)
    return _ROOT / "data" / f"usage-{m[0] if m else target}.json"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter
    )
    ap.add_argument("--month", default="2026-11")
    ap.add_argument(
        "--format", default="gen9championsvgc2026regmc", help="formato de las stats"
    )
    ap.add_argument(
        "--target", default="gen9championsvgc2026regmd", help="formato que se juega"
    )
    ap.add_argument("--cutoff", type=int, default=1760)
    ap.add_argument("--out", type=Path, help="por defecto data/usage-<reg>.json")
    ap.add_argument(
        "--extension",
        action="store_true",
        help="además escribe extension/data/usage.json",
    )
    args = ap.parse_args(argv)

    url = f"https://www.smogon.com/stats/{args.month}/chaos/{args.format}-{args.cutoff}.json"
    cache = _CACHE / f"{args.format}-{args.cutoff}-{args.month}.json"
    chaos = _fetch(url, cache)
    if chaos is None:
        return 1

    meta = {
        "source": "smogon",
        "month": args.month,
        "format": args.format,
        "target": args.target,
        "cutoff": args.cutoff,
        "battles": chaos.get("info", {}).get("number of battles"),
        "downloaded_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "note": usage_note(args.format, args.target),
    }
    usage = distill(chaos, meta)
    out = args.out or default_out(args.target)
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps(usage, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Escrito {out}: {len(usage['species'])} especies ({meta['note']}).")
    if args.extension:
        data = {**usage, "stab": stab_table(usage, out)}
        compact = json.dumps(data, ensure_ascii=False, separators=(",", ":"))
        _EXTENSION.parent.mkdir(parents=True, exist_ok=True)
        _EXTENSION.write_text(compact, encoding="utf-8")
        print(f"Escrito {_EXTENSION}: {len(compact) // 1024} KB.")
    return 0


def stab_table(usage: dict, path: Path) -> dict[str, list[dict]]:
    """Inferred STAB of every species without usage: the panel's history prior."""
    out = {}
    for sid in dex.species_ids():
        if sid in usage["species"]:
            continue
        rows = [
            {"name": move, "pct": round(p * 100, 1)}
            for found in stab_rates(sid, path).values()
            for move, p in found
            if p >= 0.005
        ]
        if rows:
            out[sid] = sorted(rows, key=lambda r: -r["pct"])
    return out


def _fetch(url: str, cache: Path) -> dict | None:
    if cache.exists():
        return json.loads(cache.read_text(encoding="utf-8"))
    cache.parent.mkdir(parents=True, exist_ok=True)
    try:
        with urllib.request.urlopen(url, timeout=180) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        if exc.code == 404:
            print(
                f"No publicado: {url}\n"
                "Ese formato/mes no está disponible aún. Usa el puente Reg M-C:\n"
                "  --format gen9championsvgc2026regmc --month 2026-11"
            )
        else:
            print(f"Error HTTP {exc.code} al bajar {url}")
        return None
    except urllib.error.URLError as exc:
        print(f"No se pudo conectar a Smogon: {exc.reason}")
        return None
    cache.write_text(raw, encoding="utf-8")
    return json.loads(raw)


if __name__ == "__main__":
    raise SystemExit(main())
