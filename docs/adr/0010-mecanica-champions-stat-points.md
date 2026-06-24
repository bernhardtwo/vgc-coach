# ADR-0010 — Mecánica de Champions (Stat Points) y calibración del daño

Estado: Aceptada — 2026-06-24

## Contexto
El formato es Pokémon Champions, que cambió la construcción de stats. El daño
ESPERADO estaba subestimado porque el calc recibía inputs incompletos (sin spread
real, sin objeto/habilidad revelados, con maxHP asumido). Hay que darle inputs
correctos sin romper la tesis tool-grounded ni inventar datos.

## Mecánica de Champions (verificada)
- Los EV/IV clásicos se reemplazan por **Stat Points (SP)**: 66 por Pokémon, tope
  32 por stat.
- Cada SP suma **+1 al stat a nivel 50**. No hay IVs: todos tienen IV 31 en todo.
  Todas las batallas son a nivel 50.
- Equivalencia: 1 SP ≈ 8 EV clásicos; 32 SP = el viejo cap de 252, exacto.
- Naturalezas iguales (Stat Alignment); Serious es la neutral.

## Decisión

### 1. Cálculo de stats directo desde SP
`facts/stats.py` es la única fuente de la fórmula: `stat = floor((⌊(2·base+31)/2⌋
+ SP + 5)·naturaleza)` a L50, IV 31 (HP sin naturaleza, +60). La usan tanto
`speed.py` como la ruta de daño. Se prefiere el cálculo directo a `EV = SP·8`
porque el tope de 252 introduce un off-by-one a SP máximo que decide speed ties.

Para @smogon/calc, los stats finales se computan en Python y se **fijan** sobre el
Pokémon (rawStats/stats). Como `calculate()` clona y `clone()` recomputa, el pin
se reaplica en cada clon. Boosts y multiplicadores de objeto/habilidad los sigue
aplicando @smogon/calc encima.

### 2. Reveals retroactivos
Un primer pase recolecta items/habilidades de todo el replay con su turno
(incluyendo los tags `[from] item:/ability:` y `[of]`, que el parser temporal no
captura). La identidad es constante, así que se aplica a cualquier turno: se elige
el reveal más reciente ≤ turno y, si no hay, el más temprano (back-fill). Ese
orden mantiene honesto el caso Ilusión (un mismo nombre con items distintos
conserva el de cada turno). Los stat drops/boosts del estado se siguen aplicando.

### 3. `--team <export de Showdown>`
La línea `EVs:` del export son **SP** (suman 66), no EVs clásicos; se pasan por la
conversión del punto 1. Para cada especie que matchee, se usan su nature/item/
habilidad/SP reales, fijando el lado propio (detectado por el HP exacto). El
volcado etiqueta cada Pokémon como `·equipo` (conocido) o `·molde` (asumido).

### 4. Default para desconocidos: molde 32/32/2
Sin datos ni reveal: 32 SP en el stat ofensivo principal, 32 en velocidad, 2 en
HP, naturaleza hacia ese stat; habilidad estándar del dex (etiquetada asumida).
Nunca el clásico "máximo en todo".

## Consecuencias
- El daño esperado deja de estar subestimado y los porcentajes van contra el HP
  real cuando se conoce (refina el supuesto de spread neutro de ADR-0008).
- La inferencia de spreads del rival (probabilística) sigue siendo Fase 3; aquí
  solo se usan datos conocidos o el molde fijo.
- Bajo Ilusión, el atacante disfrazado se calcula como la especie mostrada; el
  hueco residual grande es, de hecho, señal de la Ilusión (ya marcada), no un bug.
