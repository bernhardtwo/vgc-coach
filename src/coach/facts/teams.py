"""Parse a Pokémon Showdown team export into Champions builds.

CRITICAL: in Champions the export's ``EVs:`` line carries Stat Points (summing to
66), not classic EVs. They are read as SP and fed through the Champions stat calc
(facts.stats); they are never treated as raw EVs.
"""

import re
from dataclasses import dataclass, field

from coach.facts.dex import to_id
from coach.facts.stats import Spread

_STAT_TOKENS = {
    "hp": "hp",
    "atk": "atk",
    "def": "def",
    "spa": "spa",
    "spd": "spd",
    "spe": "spe",
}
_GENDER_RE = re.compile(r"\s*\((?:M|F)\)\s*$")
_PAREN_RE = re.compile(r"\(([^)]+)\)\s*$")


@dataclass
class TeamMember:
    species: str
    spread: Spread
    moves: list[str] = field(default_factory=list)


def parse_team(text: str) -> dict[str, TeamMember]:
    members: dict[str, TeamMember] = {}
    for block in re.split(r"\n\s*\n", text.strip()):
        member = _parse_block(block)
        if member is not None:
            members[to_id(member.species)] = member
    return members


def _parse_block(block: str) -> TeamMember | None:
    lines = [ln.strip() for ln in block.splitlines() if ln.strip()]
    if not lines:
        return None
    species, item = _parse_header(lines[0])
    if not species:
        return None
    nature = ability = None
    sp: dict[str, int] = {}
    moves: list[str] = []
    for line in lines[1:]:
        if line.startswith("Ability:"):
            ability = line.split(":", 1)[1].strip()
        elif line.startswith("EVs:"):  # Champions: these numbers are SP
            sp = _parse_sp(line.split(":", 1)[1])
        elif line.endswith(" Nature"):
            nature = line[: -len(" Nature")].strip()
        elif line.startswith("- "):
            moves.append(line[2:].strip())
    spread = Spread(sp=sp, nature=nature, item=item, ability=ability)
    return TeamMember(species=species, spread=spread, moves=moves)


def _parse_header(line: str) -> tuple[str, str | None]:
    item = None
    if " @ " in line:
        line, item = line.split(" @ ", 1)
        item = item.strip()
    line = _GENDER_RE.sub("", line.strip())
    match = _PAREN_RE.search(line)  # "Nickname (Species)" form
    species = (match.group(1) if match else line).strip()
    return species, item


def _parse_sp(text: str) -> dict[str, int]:
    sp: dict[str, int] = {}
    for part in text.split("/"):
        num, _, name = part.strip().partition(" ")
        key = _STAT_TOKENS.get(name.strip().lower())
        if key and num.isdigit():
            sp[key] = int(num)
    return sp
