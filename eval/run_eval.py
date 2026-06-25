"""Eval runner: score the coach's misplay detection against gold labels.

Needs a live Ollama and the Node sidecar, so it is not a CI test. Run it as:

    uv run python -m eval.run_eval
    uv run python -m eval.run_eval --repeats 5
    COACH_MODEL=gemma4:e4b uv run python -m eval.run_eval --judge

The coach is stochastic; --repeats runs it several times and reports the mean and
range. --judge adds an optional, noisy semantic layer (a different model, default
gemma4:12b, grades whether the coach's reason matches the label); keep COACH_MODEL
different from it.
"""

import argparse
import sys
from pathlib import Path

from pydantic import ValidationError

from coach.analyze import analyze
from coach.facts.damage import DamageCalculator
from coach.facts.teams import parse_team
from coach.ingest import load
from coach.llm.client import LLMError, OllamaClient
from coach.llm.coach import review
from coach.parse import parse
from eval import report
from eval.gold import GoldCase, load_cases
from eval.judge import judge_pair
from eval.metrics import aggregate, score_case

_JUDGE_MODEL = "gemma4:12b"


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Eval del coach contra etiquetas gold.")
    ap.add_argument(
        "cases", nargs="?", default="eval/cases", help="archivo o carpeta de casos"
    )
    ap.add_argument("--repeats", type=int, default=1, help="corridas por caso")
    ap.add_argument(
        "--judge",
        action="store_true",
        help="capa semántica LLM-as-judge (secundaria, ruidosa)",
    )
    args = ap.parse_args(argv)

    cases = load_cases(args.cases)
    if not cases:
        print(f"No hay casos en {args.cases}", file=sys.stderr)
        return 1

    coach_client = OllamaClient()
    per_repeat_totals = []
    repeat0_scores = []
    coach_by_case: dict[str, list] = {}
    try:
        with DamageCalculator() as calc:
            for r in range(args.repeats):
                scores = []
                for case in cases:
                    misplays = _run_coach(case, coach_client, calc)
                    if r == 0:
                        coach_by_case[case.name] = misplays
                    scores.append(score_case(case.name, case.misplays, misplays))
                per_repeat_totals.append(aggregate(scores))
                if r == 0:
                    repeat0_scores = scores
    except LLMError as exc:
        print(f"No se pudo correr el coach: {exc}", file=sys.stderr)
        return 1

    judge_summary = None
    if args.judge:
        judge_summary = _judge(cases, coach_by_case, OllamaClient(model=_JUDGE_MODEL))

    print(report.render(args.repeats, per_repeat_totals, repeat0_scores, judge_summary))
    return 0


def _run_coach(case: GoldCase, client: OllamaClient, calc: DamageCalculator) -> list:
    replay = parse(load(case.replay))
    team = (
        parse_team(Path(case.team).read_text(encoding="utf-8")) if case.team else None
    )
    return review(analyze(replay, calc, team), client, replay).misplays


def _judge(
    cases: list[GoldCase], coach_by_case: dict[str, list], client: OllamaClient
) -> tuple[int, int]:
    pairs = matched = 0
    for case in cases:
        by_turn: dict[int, list] = {}
        for m in coach_by_case.get(case.name, []):
            by_turn.setdefault(m.turn, []).append(m)
        for gold in case.misplays:
            for coach_misplay in by_turn.get(gold.turn, []):
                pairs += 1
                try:
                    if judge_pair(client, gold.description, coach_misplay):
                        matched += 1
                except (LLMError, ValidationError):
                    pass
    return pairs, matched


if __name__ == "__main__":
    raise SystemExit(main())
