# ADR-0011 — Prior de usage desde Smogon chaos (Fase 3a)

Estado: Aceptada — 2026-06-24

## Contexto
Para un Pokémon del rival sin team file ni reveal, el molde genérico 32/32/2 es un
default pobre. Hay datos reales de uso. Fase 3 se parte en 3a (prior de usage),
3b (espacio de hipótesis: 2-3 sets) y 3c (actualización bayesiana). Esto es solo
3a.

## Decisión

### Fuente y ingesta
El chaos JSON oficial de Smogon (`/stats/{mes}/chaos/{formato}-{corte}.json`), no
scrapeo de terceros. La ingesta es un script MANUAL y offline
(`scripts/ingest_usage.py`): baja el JSON (~20 MB) UNA vez, lo cachea en
`data/cache/` y lo destila a `data/usage-regmb.json`. El coach nunca baja nada en
el camino caliente. El cache crudo y el destilado se generan por el usuario y no
se commitean (gitignore); si el destilado no existe, `priors.py` devuelve `None` y
se cae al molde — el coach funciona igual, solo sin prior.

### Puente Reg M-A
M-B arrancó el 2026-06-17 y aún no tiene stats limpias. Como puente se ingesta Reg
M-A maduro (`--format gen9championsvgc2026regma --month 2026-05`): el meta base de
M-B es M-A más las Megas nuevas, así que es una aproximación honesta. La
procedencia (`source, month, format, cutoff, downloaded_at, note`) se sella en el
header del destilado y la etiqueta viaja a cada supuesto.

### Stat Points con detección de unidad
Los spreads se guardan SIEMPRE en SP. Por spread: si algún valor supera 32 o la
suma supera 66, son EVs clásicos y se convierten (1 SP ≈ 8 EV, tope 32);
si no, ya son SP y se usan tal cual. (Los chaos de Champions ya vienen en SP; la
conversión cubre formatos en EV.)

### Jerarquía de certeza (estricta)
revelado en replay > team file (lado propio) > prior de usage > molde 32/32/2.
El prior NUNCA pisa algo conocido o revelado: reemplaza solo el molde. Se aplica
por campo (un objeto revelado gana al objeto del prior aunque el spread venga del
prior). El destilado guarda los 2-3 spreads top para 3b; 3a usa solo el primero.
Cada supuesto se etiqueta `revelado` / `equipo` / `prior` / `molde`.

## Consecuencias
- El default del rival deja de ser genérico: objeto, habilidad y spread más
  probables, etiquetados como `prior` y aproximados.
- Mientras el puente M-A esté vigente, los priors son una aproximación (marcada);
  al publicarse M-B limpio, se re-ingesta sin tocar código.
- 3b (varios sets) y 3c (bayes con lo observado) quedan pendientes; la estructura
  destilada ya los habilita.
