# ADR-0001 — Arquitectura tool-grounded

Estado: Aceptada — 2026-06-23

## Contexto
El LLM no conoce mecánicas de Pokémon de forma confiable. Si las recuerda de
memoria, inventa daños, velocidades y efectividades.

## Decisión
El código computa los hechos (daño, orden de velocidad, efectividad de tipos,
priors de uso) y se los pasa al LLM en el prompt. El LLM solo razona sobre esos
hechos y redacta el reporte en JSON. La orquestación de hechos vive en código, no
en tool-calling del modelo.

## Consecuencias
- Reportes verificables y reproducibles; el modelo es intercambiable.
- Hay que construir y mantener la capa de hechos.
- El alcance del coaching queda acotado a los hechos que sepamos computar.
