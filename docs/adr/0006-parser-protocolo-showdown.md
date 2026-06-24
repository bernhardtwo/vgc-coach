# ADR-0006 — Parser ligero del protocolo de Showdown, sin simulación

Estado: Aceptada — 2026-06-23

## Contexto
El log de Showdown ya dice qué pasó. Simular el combate sería redundante y
costoso.

## Decisión
Parsear solo las líneas del protocolo que importan: `|move|`, `|switch|`,
`|-damage|`, `|faint|`, `|turn|`, reveals de objeto/habilidad, boosts, clima y
terreno. `poke-env` queda como opción futura, no para el MVP.

## Consecuencias
- Simple y suficiente para el MVP.
- El estado observado se limita a lo que el log expone.
- Si necesitamos más, ampliamos el parser o evaluamos poke-env.
