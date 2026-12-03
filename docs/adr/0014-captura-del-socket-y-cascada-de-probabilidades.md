# ADR-0014: Captura del socket y cascada de probabilidades

Estado: Aceptada, 2026-12-02

## Contexto
El coach solo veía replays terminados. Para guardar las partidas propias con datos
exactos y mostrar durante la partida qué puede tener el rival, hace falta leer el
protocolo en vivo. Reglas del proyecto: el código calcula y el LLM solo
interpreta; nada de lo privado sale de la máquina; sin hosts externos.

## Decisión

### Captura
Extensión de Firefox/Zen (MV2) limitada a `play.pokemonshowdown.com`. Un script
del mundo de la página, en `document_start`, envuelve `WebSocket` y solo observa
los mensajes entrantes: no envía ni modifica nada. Los bloques de batalla (más la
línea `|updateuser|`, que dice cuál cuenta es la propia) pasan al mundo aislado por
eventos con cadenas JSON. No se scrapea el DOM.

Los internos del cliente (`Dex`, sprites, tablas) se usan solo en
`page/dex-adapter.js`: si Showdown los cambia, hay un único sitio que arreglar. Los
sprites salen como datos simples y solo del mismo origen, sin permisos nuevos.

### Registro y privacidad
Cada partida terminada se guarda en `storage.local` y se descarga como JSON con el
log del protocolo sin chat. El `|request|` propio se guarda porque da los stats
exactos; no sale de la máquina y no entra en los fixtures del repositorio. Los
permisos son `storage`, `unlimitedStorage` y `downloads`.

### Cascada por Pokémon del rival
Hoja abierta (OTS) > revelado en la partida > historial propio suavizado con la
fuente siguiente > usage de Smogon > sin datos. Cada dato muestra su fuente y su n.

- **Movimientos:** independientes y condicionados a un set de exactamente cuatro
  (Bernoulli condicionada). El reescalado proporcional bajaba Follow Me de
  Indeedee-F de 99.6% a 56% tras tres revelados. Smogon no publica qué movimientos
  van juntos, así que es una aproximación.
- **Historial suavizado, sin corte duro:** `p = (conteo + k * p_prior) / (n + k)`, con
  k=3 configurable en el panel y con `--history-k`. `p_prior` es el usage o, si no
  hay, el STAB inferido (ADR-0015). Flash Cannon en Heatran visto 1 de 1 con prior de
  16% da 37%, no 100%. Una hoja abierta es un set completo: lo que no está en ella
  cuenta en contra. Lo visto sin hoja es un mínimo observado y solo puede subir la
  probabilidad; sin usage no se renormaliza. Objetos y habilidades usan la misma
  fórmula, con n de las partidas en que se vieron. La fuente se muestra como
  "historial n=1 + prior". Antes el historial solo entraba sin usage y una única
  observación valía 100%.
- **Habilidad única:** certeza con fuente `unique`, también en el JSON. Se evalúa por
  forma: la Mega no hereda la certeza de su base, ni al revés.
- **Spreads:** con naturaleza conocida por OTS se filtran por ella.
- **Usage de las Megas:** Smogon cuenta cada Mega aparte de su base (Charizard 3.937
  sets, Mega-Y 303.672). Antes de revelarse se mezclan la base y todas sus Megas por
  número de sets. Vista la Mega o su piedra queda solo esa; con otro objeto, solo la
  base. La habilidad de la forma base sale siempre de los sets sin Mega. Igual en
  `priors.usage_entry` y en `usageFor` del panel.
- **Tipo efectivo del movimiento:** lo decide una sola función, con el usuario y el
  campo del momento: `facts/movetype.py` para analyze, detectores, prompt y `calc`, y
  `lib/types.js` para el panel. `tests/fixtures/move-types.json` obliga a ambas a dar la
  misma respuesta. Cubre lo legal en Champions: Weather Ball, Terrain Pulse, Raging
  Bull, Aura Wheel, Electrify, Struggle, las -ate, Dragonize, Normalize, Liquid Voice
  y Mega Sol. Cambios que el calc fijado no conoce (Dragonize, Electrify) se le pasan
  como tipo explícito.
- **STAB inferido en el panel:** solo como prior del historial. Sin historial ni usage
  el panel sigue diciendo que no hay datos.
- **Reg M-C como puente** para M-D, etiquetado como aproximado.

### Panel
Tres niveles: fila cerrada con una línea de alerta, detalle de activos y "Más
detalle". Los badges aparecen al estar revelados o al pasar un umbral configurable
(30%). Fake Out cuenta solo en el primer turno activo; en banca es potencial.

## Consecuencias
- El panel no da consejos ni usa LLM: muestra hechos y probabilidades con fuente.
- El respaldo XHR de SockJS no se captura: sin WebSocket no hay panel ni registro.
- Depende del formato de los mensajes de Showdown; los tests usan logs reales.
- La extensión no está firmada: instalarla de forma permanente exige
  `xpinstall.signatures.required=false`.
- El historial se sincroniza por archivo (`coach export-history` e importación en
  el panel), por id de partida, así que nada se cuenta dos veces.
