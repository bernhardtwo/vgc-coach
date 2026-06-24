# ADR-0005 — Damage calc vía sidecar Node con @smogon/calc

Estado: Aceptada — 2026-06-23

## Contexto
La fórmula de daño es compleja y fácil de equivocar. Ya existe una implementación
de referencia mantenida (`@smogon/calc`).

## Decisión
No reimplementar la fórmula. Usar `@smogon/calc` desde un sidecar Node mínimo
(`node/calc.mjs`) invocado desde Python por stdin/stdout. Dejar la interfaz lista
para enchufar otra fuente si el dataset no cubre Reg M-B.

## Consecuencias
- Daño correcto sin mantener la fórmula.
- Dependencia de Node en runtime.
- Riesgo de cobertura de dex/Megas de Reg M-B (ver riesgos del spec).
