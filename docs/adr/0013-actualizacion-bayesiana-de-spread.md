# ADR-0013 — Actualización bayesiana del spread del rival (Fase 3c)

Estado: Aceptada — 2026-06-24

## Contexto
La 3b dejó, por cada Pokémon del rival sin spread conocido, 2-3 hipótesis de
spread con peso prior (del usage). La 3c las repesa con la evidencia observada en
el replay. Solo el SPREAD se actualiza; item y habilidad ya tienen su procedencia
y se fijan al revelarse, no son hipótesis.

## Decisión

### Regla
`posterior(h) ∝ prior(h) · ∏ verosimilitud(evidencia | h)`, renormalizado entre
las hipótesis de esa especie. La evidencia se acumula sobre todos los turnos
(producto de verosimilitudes), partiendo del prior de la 3a/3b.

### Evidencia
- **Velocidad** (la más dura): cuando el orden de turno es observable entre tu
  Pokémon (velocidad conocida del team file) y el del rival, con movimientos de
  IGUAL prioridad, acota la velocidad del rival. Para esto el dex ahora exporta la
  prioridad de cada movimiento; Scarf/Tailwind/parálisis/Trick Room ya están en la
  velocidad de cada hipótesis.
- **Daño**: el daño que TU Pokémon (bulk/ataque conocidos) hace al rival acota su
  bulk; el daño que el rival te hace acota su ataque. Por hipótesis se computa el
  rango (rolls 85-100%) y se compara con lo observado; un KO es cota inferior.

### Evidencia suave y solo discriminante (blindaje)
Nada de pesos cero: una observación fuera de rango baja la verosimilitud a un piso
(0.1), no a cero. La no-discriminación es automática: si todas las hipótesis dan
la misma verosimilitud, el producto se cancela al renormalizar (no mueve pesos), y
no se registra en el rastro. No se actualiza con campos revelados/molde ni con
evidencia de un hueco bajo Ilusión (esa evidencia es del disfraz, no de la especie
mostrada).

### Exposición y traducción
`--json` lleva, por Pokémon del rival, el posterior de cada hipótesis y un rastro
corto de qué evidencia movió qué (para depurar). El prompt del coach recibe SOLO
una "lectura del spread" en lenguaje de entrenador (p. ej. "parece inversión
defensiva"); NUNCA pesos, probabilidades ni nombres de hipótesis. Regla dura en el
system prompt. El cálculo headline sigue usando el spread top de la 3b.

## Consecuencias
- El coach puede leer el spread probable del rival a partir de lo que pasó, sin
  afirmarlo como certeza y sin exponer la maquinaria probabilística.
- Bajo el puente Reg M-A las hipótesis son aproximadas; la 3c igual discrimina
  entre ellas con la evidencia del replay.
- La Fase 3 (priors) queda completa: 3a prior, 3b espacio de hipótesis, 3c
  actualización bayesiana.
