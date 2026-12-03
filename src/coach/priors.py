"""Usage priors from Smogon chaos stats (ingested offline by scripts/ingest_usage.py).

For a rival Pokémon with no team file and no in-replay reveal, the most probable
real set (item, ability, spread) replaces the generic 32/32/2 mold — a better,
data-grounded default. The prior NEVER overrides anything revealed or known; the
certainty order is revealed > team file > usage prior > mold.

Spreads are stored in Stat Points. Source spreads in classic EVs are converted on
ingestion (1 SP ≈ 8 EV, capped at 32). Several spreads per nature are kept so the
hypotheses can be filtered when the nature is known.
"""

import functools
import json
import os
import re
from collections.abc import Iterable
from dataclasses import dataclass
from pathlib import Path

from coach.facts import dex
from coach.facts.dex import to_id

_DEFAULT_PATH = Path(__file__).resolve().parents[2] / "data" / "usage-regmd.json"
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


# the Mega of Floette-Eternal is listed as Floette-Mega
_MEGA_BASE = {"floetteeternal": "floette"}


def mega_ids(species: str, known: Iterable[str]) -> list[str]:
    sid = to_id(species)
    form = re.compile(re.escape(_MEGA_BASE.get(sid, sid)) + "mega[xyz]?$")
    return sorted(k for k in known if form.match(k))


def usage_entry(
    species: str,
    items: Iterable[str] = (),
    forme: str | None = None,
    path: str | os.PathLike | None = None,
) -> dict | None:
    """Usage of a species given what is known of it: Smogon counts each Mega apart
    from its base. A Mega seen, or its stone, leaves only that Mega; any other item
    leaves only the base; otherwise all are mixed by their number of sets. Same as
    extension/lib/probs.js."""
    data = _load(str(path or os.environ.get("COACH_USAGE_PATH", _DEFAULT_PATH)))
    table = data.get("species", {})
    base = table.get(to_id(species))
    megas = {k: table[k] for k in mega_ids(species, table)}
    if to_id(forme or "") in megas:
        return _as_mega(megas[to_id(forme)], base)
    known = {to_id(i) for i in items if i}
    for mega in megas.values():
        if known & {to_id(r["name"]) for r in (mega.get("items") or [])[:1]}:
            return _as_mega(mega, base)
    if known or not megas:
        return base
    return _mix([e for e in (base, *megas.values()) if e], base)


def _as_mega(mega: dict, base: dict | None) -> dict:
    # its ability belongs to the Mega; before it, the base forme's counts
    return {**mega, "abilities": (base or {}).get("abilities") or []}


def _mix(entries: list[dict], base: dict | None) -> dict:
    if len(entries) == 1:
        return _as_mega(entries[0], base)
    total = sum(e.get("n") or 1 for e in entries)

    def rows(key: str) -> list[tuple[dict, float]]:
        return [
            (r, r["pct"] * (e.get("n") or 1) / total)
            for e in entries
            for r in e.get(key) or []
        ]

    def named(key: str) -> list[dict]:
        out: dict[str, float] = {}
        for r, pct in rows(key):
            out[r["name"]] = out.get(r["name"], 0.0) + pct
        return [
            {"name": k, "pct": v} for k, v in sorted(out.items(), key=lambda x: -x[1])
        ]

    spreads: dict[str, dict] = {}
    for r, pct in rows("spreads"):
        key = json.dumps([r["nature"], r["sp"]], sort_keys=True)
        seen = spreads.setdefault(key, {"nature": r["nature"], "sp": r["sp"], "pct": 0})
        seen["pct"] += pct
    return {
        "name": (base or entries[0])["name"],
        "usage_pct": sum(e.get("usage_pct") or 0.0 for e in entries),
        "n": total,
        "mix": [{"name": e["name"], "pct": (e.get("n") or 1) / total} for e in entries],
        "items": named("items"),
        "abilities": (base or {}).get("abilities") or [],
        "moves": named("moves"),
        "natures": named("natures"),
        "spreads": sorted(spreads.values(), key=lambda s: -s["pct"]),
    }


def get_prior(
    species: str,
    path: str | os.PathLike | None = None,
    items: Iterable[str] = (),
    forme: str | None = None,
) -> UsagePrior | None:
    data = _load(str(path or os.environ.get("COACH_USAGE_PATH", _DEFAULT_PATH)))
    entry = usage_entry(species, items, forme, path)
    if entry is None:
        return None
    ranked = entry.get("items") or []
    abilities = entry.get("abilities") or []
    source = _source_label(data.get("meta", {}))
    if entry.get("mix"):
        parts = ", ".join(f"{m['name']} {m['pct']:.0%}" for m in entry["mix"])
        source += f"; mezcla {parts}"
    return UsagePrior(
        species=entry.get("name", species),
        item=ranked[0]["name"] if ranked else None,
        ability=abilities[0]["name"] if abilities else None,
        spreads=[SpreadPrior(s["nature"], s["sp"], s["pct"]) for s in entry["spreads"]],
        usage_pct=entry.get("usage_pct", 0.0),
        source=source,
    )


def move_rates(
    species: str,
    path: str | os.PathLike | None = None,
    items: Iterable[str] = (),
    forme: str | None = None,
) -> list[tuple[str, float]]:
    """(move id, share of sets that carry it); empty without data."""
    entry = usage_entry(species, items, forme, path) or {}
    return [(to_id(m["name"]), m["pct"] / 100) for m in entry.get("moves") or []]


@functools.lru_cache(maxsize=8)
def _stab_table(path: str) -> dict[tuple[str, str], list[tuple[float, float]]]:
    """(type, move) -> (sets, share) of the species with that type and data."""
    out: dict[tuple[str, str], list[tuple[float, float]]] = {}
    for sid, entry in _load(path).get("species", {}).items():
        try:
            own = dex.species(sid).types
        except KeyError:
            continue
        rates = {to_id(m["name"]): m["pct"] / 100 for m in entry.get("moves") or []}
        weight = entry.get("n") or 1
        for move in dex.legal_stab_attacks(sid):
            kind = dex.move(move).type
            if kind in own:
                out.setdefault((kind, move), []).append((weight, rates.get(move, 0.0)))
    return out


def stab_rates(
    species: str, path: str | os.PathLike | None = None
) -> dict[str, list[tuple[str, float]]]:
    """Type -> legal STAB attacks with the share of sets that carry them among the
    species with usage data that learn them with STAB, most common first. Attacks
    of its clearly worse offensive category are left out."""
    try:
        sp = dex.species(species)
    except KeyError:
        return {}
    table = _stab_table(str(path or os.environ.get("COACH_USAGE_PATH", _DEFAULT_PATH)))
    best = max(sp.base_stats["atk"], sp.base_stats["spa"])
    out: dict[str, list[tuple[str, float]]] = {t: [] for t in sp.types}
    for move in dex.legal_stab_attacks(species):
        md = dex.move(move)
        stat = "atk" if md.category == "Physical" else "spa"
        rows = table.get((md.type, move))
        if md.type not in out or not rows or sp.base_stats[stat] < 0.85 * best:
            continue
        rate = sum(w * p for w, p in rows) / sum(w for w, _ in rows)
        if rate > 0:
            out[md.type].append((move, rate))
    return {t: sorted(r, key=lambda x: (-x[1], x[0])) for t, r in out.items() if r}


def _source_label(meta: dict) -> str:
    note = meta.get("note") or f"{meta.get('format', '?')} {meta.get('month', '?')}"
    return f"usage: {note}"


# --- ingestion (used offline by scripts/ingest_usage.py) ---------------------


def distill(
    chaos: dict, meta: dict, moves_top: int = 12, spreads_per_nature: int = 3
) -> dict:
    """Percentages are per Pokémon: a move at 99.6 is on 99.6% of the sets, so the
    moves of a species add up to ~400. The set count is the Abilities total, since
    every set has exactly one ability."""
    species = {
        to_id(name): {
            "name": name,
            "usage_pct": round(d.get("usage", 0.0) * 100, 2),
            "n": d.get("Raw count"),
            "items": _ranked(_cat(d, "Items"), skip=_NO_ITEM),
            "abilities": _ranked(_cat(d, "Abilities")),
            "moves": _ranked(
                _cat(d, "Moves"),
                top=moves_top,
                total=sum(_cat(d, "Abilities").values()),
            ),
            "natures": _ranked_natures(_cat(d, "Spreads")),
            "spreads": _ranked_spreads(_cat(d, "Spreads"), spreads_per_nature),
        }
        for name, d in chaos.get("data", {}).items()
    }
    return {"meta": meta, "species": species}


def _cat(species_data: dict, key: str) -> dict:
    """Chaos uses capitalized category keys ('Items', 'Spreads', ...); tolerate
    lowercase too so a hand-written fixture can use either."""
    return species_data.get(key) or species_data.get(key.lower()) or {}


def _ranked(
    counts: dict,
    top: int | None = None,
    skip: set[str] | None = None,
    total: float | None = None,
) -> list[dict]:
    total = total or sum(counts.values()) or 1
    rows = sorted(counts.items(), key=lambda kv: kv[1], reverse=True)
    out = []
    for name, count in rows:
        if not name or (skip and to_id(name) in skip):
            continue
        out.append({"name": name, "pct": round(count / total * 100, 1)})
        if top and len(out) >= top:
            break
    return out


def _spread_rows(counts: dict) -> list[tuple[str, float]]:
    return sorted(
        ((k, c) for k, c in counts.items() if ":" in k),
        key=lambda kv: kv[1],
        reverse=True,
    )


def _ranked_natures(counts: dict) -> list[dict]:
    natures: dict[str, float] = {}
    for key, count in _spread_rows(counts):
        nature = key.partition(":")[0].strip()
        natures[nature] = natures.get(nature, 0.0) + count
    return [r for r in _ranked(natures, total=sum(counts.values())) if r["pct"] >= 1]


def _ranked_spreads(counts: dict, per_nature: int) -> list[dict]:
    """The top 3 overall plus the top `per_nature` of each nature, so the list can
    still be filtered once the nature is known (open team sheets)."""
    total = sum(counts.values()) or 1
    out = []
    seen: dict[str, int] = {}
    for rank, (key, count) in enumerate(_spread_rows(counts)):
        nature, sp = spread_to_sp(key)
        seen[nature] = seen.get(nature, 0) + 1
        pct = round(count / total * 100, 2)
        if rank < 3 or (seen[nature] <= per_nature and pct >= 0.1):
            out.append({"nature": nature, "sp": sp, "pct": pct})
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
