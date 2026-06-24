"""Usage priors from Smogon chaos stats (ingested offline by scripts/ingest_usage.py).

For a rival Pokémon with no team file and no in-replay reveal, the most probable
real set (item, ability, spread) replaces the generic 32/32/2 mold — a better,
data-grounded default. The prior NEVER overrides anything revealed or known; the
certainty order is revealed > team file > usage prior > mold.

Spreads are stored in Stat Points. Source spreads in classic EVs are converted on
ingestion (1 SP ≈ 8 EV, capped at 32). 3b will use the 2-3 spreads distilled
here; 3a uses only the top one.
"""

import functools
import json
import os
from dataclasses import dataclass
from pathlib import Path

from coach.facts.dex import to_id

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "usage-regmb.json"
_SP_CAP = 32
_SP_TOTAL = 66
_SPREAD_STATS = ("hp", "atk", "def", "spa", "spd", "spe")
_NO_ITEM = {"", "nothing", "noitem"}


@dataclass
class SpreadPrior:
    nature: str
    sp: dict[str, int]
    pct: float


@dataclass
class UsagePrior:
    species: str
    item: str | None
    ability: str | None
    spreads: list[SpreadPrior]
    usage_pct: float
    source: str


@functools.lru_cache(maxsize=8)
def _load(path: str) -> dict:
    p = Path(path)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else {}


def get_prior(species: str, path: str | os.PathLike | None = None) -> UsagePrior | None:
    data = _load(str(path or os.environ.get("COACH_USAGE_PATH", _DEFAULT_PATH)))
    entry = data.get("species", {}).get(to_id(species))
    if entry is None:
        return None
    items = entry.get("items") or []
    abilities = entry.get("abilities") or []
    return UsagePrior(
        species=entry.get("name", species),
        item=items[0]["name"] if items else None,
        ability=abilities[0]["name"] if abilities else None,
        spreads=[SpreadPrior(s["nature"], s["sp"], s["pct"]) for s in entry["spreads"]],
        usage_pct=entry.get("usage_pct", 0.0),
        source=_source_label(data.get("meta", {})),
    )


def _source_label(meta: dict) -> str:
    note = meta.get("note") or f"{meta.get('format', '?')} {meta.get('month', '?')}"
    return f"usage: {note}"


# --- ingestion (used offline by scripts/ingest_usage.py) ---------------------


def distill(chaos: dict, meta: dict, moves_top: int = 10, spreads_top: int = 3) -> dict:
    species = {
        to_id(name): {
            "name": name,
            "usage_pct": round(d.get("usage", 0.0) * 100, 2),
            "items": _ranked(_cat(d, "Items"), skip=_NO_ITEM),
            "abilities": _ranked(_cat(d, "Abilities")),
            "moves": _ranked(_cat(d, "Moves"), top=moves_top),
            "spreads": _ranked_spreads(_cat(d, "Spreads"), spreads_top),
        }
        for name, d in chaos.get("data", {}).items()
    }
    return {"meta": meta, "species": species}


def _cat(species_data: dict, key: str) -> dict:
    """Chaos uses capitalized category keys ('Items', 'Spreads', ...); tolerate
    lowercase too so a hand-written fixture can use either."""
    return species_data.get(key) or species_data.get(key.lower()) or {}


def _ranked(
    counts: dict, top: int | None = None, skip: set[str] | None = None
) -> list[dict]:
    total = sum(counts.values()) or 1
    rows = sorted(counts.items(), key=lambda kv: kv[1], reverse=True)
    out = []
    for name, count in rows:
        if not name or (skip and to_id(name) in skip):
            continue
        out.append({"name": name, "pct": round(count / total * 100, 1)})
        if top and len(out) >= top:
            break
    return out


def _ranked_spreads(counts: dict, top: int) -> list[dict]:
    total = sum(counts.values()) or 1
    rows = sorted(
        ((k, c) for k, c in counts.items() if ":" in k),
        key=lambda kv: kv[1],
        reverse=True,
    )[:top]
    out = []
    for key, count in rows:
        nature, sp = spread_to_sp(key)
        out.append({"nature": nature, "sp": sp, "pct": round(count / total * 100, 1)})
    return out


def spread_to_sp(key: str) -> tuple[str, dict[str, int]]:
    """'Jolly:4/252/0/0/0/252' -> ('Jolly', {atk:32, spe:32}). Detects EV vs SP:
    values over the SP cap (or summing past the SP budget) are classic EVs and
    get converted (1 SP ≈ 8 EV, capped at 32); otherwise they are already SP."""
    nature, _, raw = key.partition(":")
    values = [int(v) for v in raw.split("/") if v.strip().lstrip("-").isdigit()]
    values = (values + [0] * 6)[:6]
    if max(values) > _SP_CAP or sum(values) > _SP_TOTAL:  # classic EVs
        values = [min(_SP_CAP, round(v / 8)) for v in values]
    sp = {stat: v for stat, v in zip(_SPREAD_STATS, values, strict=True) if v}
    return nature.strip(), sp
