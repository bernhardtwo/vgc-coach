# ADR-0012 — Espacio de hipótesis de spread y procedencia por campo (Fase 3b)

Estado: Aceptada — 2026-06-24

## Contexto
El chaos de Smogon da marginales POR CAMPO (item%, ability%, spread%), no sets
correlacionados, así que no se pueden reconstruir "sets reales completos". La
variable latente que un replay sí permite inferir es el SPREAD: objeto y habilidad
se revelan al activarse, el spread nunca. Fase 3b construye el espacio de hipótesis
para que 3c (bayes) lo repese con lo observado. Esto NO incluye la actualización
bayesiana.

## Decisión

### Procedencia por campo (arregla un bug)
La procedencia era un escalar por Pokémon y colapsaba casos mixtos: el Whimsicott
de replay-01 (Focus Sash revelado en T1) salía como `prior`. Ahora cada campo
{item, ability, spread} lleva su propia fuente (revelado / equipo / prior / molde)
y se resuelve por separado. Verificado: ese Focus Sash queda
`item-source=revelado` mientras ability y spread siguen `prior`.

### Hipótesis sobre el spread, marginales para item/habilidad
Para un Pokémon sin spread conocido ni revelado, se conservan los TOP 2-3 spreads
del prior (nature + SP) como hipótesis, cada una con su peso = % del chaos
renormalizado entre las conservadas (suma 1). Item y habilidad NO son hipótesis:
van como prior marginal (el top) hasta que un reveal los fije, y ahí su fuente
pasa a `revelado`. Combinar spread-prior con item/habilidad-prior se etiqueta como
"combinación de marginales, no un set real".

### Qué viaja, qué calcula
El cálculo headline de daño/velocidad usa por ahora el spread top. Lo esencial de
3b es que las alternativas y sus pesos ESTÉN en el volcado (`--json` y render) por
cada Pokémon del rival, porque son exactamente lo que 3c va a repesar. El prompt
del coach explica que el spread del rival es una de varias hipótesis con peso, no
un hecho, y le pide no afirmarlo con certeza.

## Consecuencias
- La procedencia ya no miente en casos mixtos; cada supuesto es auditable.
- El espacio de hipótesis (spreads + pesos) queda listo para la actualización
  bayesiana de 3c; el headline sigue usando el top hasta entonces.
- Se mantiene la honestidad: nada se presenta como set observado del rival.
