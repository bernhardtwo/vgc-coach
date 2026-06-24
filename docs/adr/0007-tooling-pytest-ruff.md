# ADR-0007 — Tooling: pytest + ruff

Estado: Aceptada — 2026-06-23

## Contexto
Necesitamos tests y un lint/format consistentes, sin sumar herramientas que nadie
use.

## Decisión
`pytest` para tests y `ruff` para lint y format. No añadir más tooling sin
justificarlo.

## Consecuencias
- Estándar, rápido y poco mantenimiento.
- Para tipos en CI, más adelante se evaluará un type-checker (fuera de alcance del
  MVP).
