"""Readable Spanish report for the eval run."""

from eval.metrics import CaseScore, Totals, mean_range


def render(
    repeats: int,
    per_repeat_totals: list[Totals],
    detail: list[CaseScore],
    judge: tuple[int, int] | None,
) -> str:
    lines = ["═══ Eval del coach ═══"]
    lines.append(f"Casos: {len(detail)} · repeticiones: {repeats}")

    lines.append("\nGlobal (a nivel de turno, micro-promedio):")
    for label, attr in (("precision", "precision"), ("recall", "recall"), ("F1", "f1")):
        mr = mean_range([getattr(t, attr) for t in per_repeat_totals])
        lines.append(f"  {label:<10} {_fmt_mr(mr, repeats)}")

    suffix = " (del primer run)" if repeats > 1 else ""
    lines.append(f"\nPor caso{suffix}:")
    for s in detail:
        lines.append(
            f"  {s.case}: P {_fmt(s.precision)} · R {_fmt(s.recall)} · "
            f"F1 {_fmt(s.f1)}  (gold {s.gold_total}, coach {s.coach_total}, "
            f"cazados {s.caught})"
        )

    fns = [(s.case, g) for s in detail for g in s.false_negatives]
    lines.append("\nFalsos negativos (misplays gold no cazados):")
    lines += [f"  {case} T{g.turn}: {g.description}" for case, g in fns] or [
        "  ninguno"
    ]

    fps = [(s.case, m) for s in detail for m in s.false_positives]
    lines.append("\nFalsos positivos (misplays del coach sin etiqueta en ese turno):")
    lines += [f"  {case} T{m.turn}: {m.what_happened}" for case, m in fps] or [
        "  ninguno"
    ]

    if judge is not None:
        pairs, matched = judge
        lines.append("\nCapa semántica (--judge, SECUNDARIA y ruidosa: un LLM juzga a")
        lines.append("otro LLM; el backbone es el match por turno de arriba):")
        lines.append(
            f"  pares casados por turno: {pairs} · coinciden en la razón: {matched}"
        )

    lines.append(
        "\nQué mide: acuerdo a nivel de turno con TUS etiquetas, nada más. Es "
        "estocástico (por eso --repeats) y con N chico, así que tómalo como señal, "
        "no como nota. No juzga la prosa salvo con --judge, que es secundario."
    )
    return "\n".join(lines)


def _fmt(value: float | None) -> str:
    return "N/A" if value is None else f"{value:.2f}"


def _fmt_mr(mr: tuple[float, float, float] | None, repeats: int) -> str:
    if mr is None:
        return "N/A"
    mean, lo, hi = mr
    if repeats <= 1:
        return f"{mean:.2f}"
    return f"{mean:.2f} [{lo:.2f}–{hi:.2f}]"
