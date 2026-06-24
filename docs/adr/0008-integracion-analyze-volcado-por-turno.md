# ADR-0008 — Integración parse → state → facts y volcado por turno

Estado: Aceptada — 2026-06-24

## Contexto
Las Fases 1 (parser) y 2 (capa de hechos) ya existen por separado. Falta
conectarlas: reconstruir el estado observado por turno y, sobre él, computar el
bundle de hechos. Tres puntos exigían una decisión de diseño explícita.

## Decisión

### 1. Estado observado en `state.py`, sin simular
`reconstruct(ParsedReplay) -> list[TurnState]` reproduce solo lo que el log
expone (activos, HP, boosts, status, campo, lados, reveals). No se simula el
combate (coherente con ADR-0006). El snapshot por turno es el estado al final del
turno; el orden de velocidad se computa sobre el `board` = activos que entran al
turno (snapshot del fin del turno anterior).

### 2. HP asimétrico y honesto; contraste con denominador limpio
Tus Pokémon traen HP exacto (`x/ymax`); los del rival, porcentaje. Se detecta por
token: denominador `!= 100` es HP real (`exact=True`); `/100` es porcentaje. No se
fabrica el valor faltante. El daño se expone como contraste OBSERVADO (delta de HP
del log) vs ESPERADO (rango de `@smogon/calc`), sin interpretarlo.

Para que la señal no se contamine con supuestos donde ya hay dato real, al calc se
le enchufan los stats conocidos antes de caer en defaults: objeto y habilidad
revelados, boosts/drops del estado y, cuando el HP es exacto, el `maxHP` real. El
`maxHP` se fija directo sobre el defensor (HP no entra en la fórmula de daño, así
que no se deduce spread: solo fija el denominador de %/KO); Def/SpD siguen
asumidos (0 EV, neutra) y se etiquetan. Así esperado% y observado% van contra el
MISMO maxHP real. Donde el rival solo da %, el `maxHP` queda asumido: el esperado
se expone en puntos crudos con su maxHP asumido etiquetado y el observado como %,
marcados para no compararse ingenuamente. Inferir el spread es Fase 3.

### 3. Ilusión: marcar, no adivinar
El caso común (evento `replace`) voltea el hueco a la especie real, levanta un
flag `illusion` y agrega una nota; las atribuciones previas al nombre mostrado se
dejan como estaban, marcadas como ambiguas, no se reescriben (YAGNI).

### Schema del volcado
`coach analyze <replay>` emite un objeto por turno (campo, activos, orden de
velocidad, ataques con tipo/esperado/observado, notas), serializable a JSON
(`--json`) y con render legible en español. Vuelca todos los turnos. Se reutiliza
una sola instancia del sidecar de daño para toda la corrida; si Node no está, el
daño degrada a "no disponible" sin romper el resto.

> Nota: el supuesto de "spread neutro" para el esperado fue refinado por
> [ADR-0010](0010-mecanica-champions-stat-points.md) (stats de Champions por SP,
> reveals retroactivos, `--team`, molde 32/32/2).

## Consecuencias
- El bundle queda listo para los priors (Fase 3) y el coach LLM (Fase 4).
- El contraste observado-vs-esperado es explícito pero crudo; interpretarlo (p.
  ej. inferir crítico o inversión del rival) es trabajo posterior.
- Los supuestos de spread y de velocidad viajan en el volcado, no se entierran.
