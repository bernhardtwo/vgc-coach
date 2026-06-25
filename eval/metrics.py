"""Turn-level matching of coach misplays against gold labels (pure, testable).

The backbone metric is deliberately coarse and objective: a gold misplay counts as
caught when the coach flagged ANY misplay on the same turn. It measures agreement
with the hand labels, nothing about the prose (that is the optional, noisy --judge
layer). It assumes each case labels every real misplay, so an unlabelled turn is
treated as "no misplay" for precision.

Items only need a ``.turn``; the gold/coach objects are stored as-is so the report
can list the false negatives and false positives with their text.
"""

from dataclasses import dataclass


@dataclass
class CaseScore:
    case: str
    gold_total: int
    coach_total: int
    caught: int  # gold misplays whose turn the coach also flagged
    correct: int  # coach misplays landing on a gold turn
    false_negatives: list  # gold misplays the coach missed
    false_positives: list  # coach misplays on a non-gold turn

    @property
    def precision(self) -> float | None:
        return _ratio(self.correct, self.coach_total)

    @property
    def recall(self) -> float | None:
        return _ratio(self.caught, self.gold_total)

    @property
    def f1(self) -> float | None:
        return _f1(self.precision, self.recall)


@dataclass
class Totals:
    gold_total: int
    coach_total: int
    caught: int
    correct: int

    @property
    def precision(self) -> float | None:
        return _ratio(self.correct, self.coach_total)

    @property
    def recall(self) -> float | None:
        return _ratio(self.caught, self.gold_total)

    @property
    def f1(self) -> float | None:
        return _f1(self.precision, self.recall)


def score_case(case: str, gold: list, coach: list) -> CaseScore:
    gold_turns = {g.turn for g in gold}
    coach_turns = {m.turn for m in coach}
    return CaseScore(
        case=case,
        gold_total=len(gold),
        coach_total=len(coach),
        caught=sum(1 for g in gold if g.turn in coach_turns),
        correct=sum(1 for m in coach if m.turn in gold_turns),
        false_negatives=[g for g in gold if g.turn not in coach_turns],
        false_positives=[m for m in coach if m.turn not in gold_turns],
    )


def aggregate(scores: list[CaseScore]) -> Totals:
    """Micro-average across cases (sum the counts, then divide) so small cases do
    not get the same weight as large ones."""
    return Totals(
        gold_total=sum(s.gold_total for s in scores),
        coach_total=sum(s.coach_total for s in scores),
        caught=sum(s.caught for s in scores),
        correct=sum(s.correct for s in scores),
    )


def mean_range(values: list[float | None]) -> tuple[float, float, float] | None:
    """Mean and (min, max) of the non-None values, for stochastic repeats."""
    present = [v for v in values if v is not None]
    if not present:
        return None
    return sum(present) / len(present), min(present), max(present)


def _ratio(num: int, den: int) -> float | None:
    return num / den if den else None


def _f1(precision: float | None, recall: float | None) -> float | None:
    if precision is None or recall is None:
        return None
    if precision + recall == 0:
        return 0.0
    return 2 * precision * recall / (precision + recall)
