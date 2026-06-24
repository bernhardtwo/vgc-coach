# ADR-0004 — Salida estructurada con Pydantic + JSON mode + retry

Estado: Aceptada — 2026-06-23

## Contexto
Necesitamos JSON confiable, no prosa. No podemos asumir que el modelo "se porte
bien".

## Decisión
Definir el output con modelos Pydantic; pedir `format: json` a Ollama; validar.
Si el parseo o la validación fallan, reintentar una vez con un mensaje de
corrección.

## Consecuencias
- Salida validada y tipada.
- Un reintento extra en el peor caso.
- El esquema acopla código y prompt; cambiarlo obliga a tocar ambos.
