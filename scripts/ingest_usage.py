"""Manual, offline ingestion of Smogon chaos usage stats into data/usage-regmb.json.

Run this yourself with network access; the coach never downloads on the hot path.
The raw chaos JSON (~20 MB) is cached under data/cache/ and re-distilled offline.

Bridge: until Reg M-B stats are clean (the format started 2026-06-17), ingest the
mature Reg M-A as an honest approximation — M-B is M-A plus the new Megas:

    uv run python scripts/ingest_usage.py \
        --format gen9championsvgc2026regma --month 2026-05
"""

import argparse
import json
import urllib.error
import urllib.request
from datetime import UTC, datetime
from pathlib import Path

from coach.priors import distill

_ROOT = Path(__file__).resolve().parents[1]
_CACHE = _ROOT / "data" / "cache"
_OUT = _ROOT / "data" / "usage-regmb.json"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--month", default="2026-05")
    ap.add_argument("--format", default="gen9championsvgc2026regmb")
    ap.add_argument("--cutoff", type=int, default=1760)
    args = ap.parse_args(argv)

    url = f"https://www.smogon.com/stats/{args.month}/chaos/{args.format}-{args.cutoff}.json"
    cache = _CACHE / f"{args.format}-{args.cutoff}-{args.month}.json"
    chaos = _fetch(url, cache)
    if chaos is None:
        return 1

    bridge = args.format.endswith("regma")
    meta = {
        "source": "smogon",
        "month": args.month,
        "format": args.format,
        "cutoff": args.cutoff,
        "downloaded_at": datetime.now(UTC).isoformat(timespec="seconds"),
        "note": "Reg M-A (puente, aproximado para M-B)" if bridge else "Reg M-B",
    }
    out = distill(chaos, meta)
    _OUT.write_text(json.dumps(out, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"Escrito {_OUT.name}: {len(out['species'])} especies ({meta['note']}).")
    return 0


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
                "Ese formato/mes no está disponible aún. Usa el puente Reg M-A:\n"
                "  --format gen9championsvgc2026regma --month 2026-05"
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
