# ADR-0002 — Python + uv, librería + CLI, sin web en el MVP

Estado: Aceptada — 2026-06-23

## Contexto
Necesitamos un core reutilizable y una forma de ejecutarlo. Una web no aporta al
MVP.

## Decisión
Proyecto Python gestionado con uv. Core como librería (`src/coach`) y una CLI
(`coach`). Web/FastAPI quedan en backlog.

## Consecuencias
- Foco en el core; setup reproducible con uv.
- Sin UI hasta una fase posterior.
