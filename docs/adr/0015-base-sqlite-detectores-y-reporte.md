# ADR-0015: Base SQLite, detectores y reporte

Estado: Aceptada, 2026-12-02

## Contexto
Un replay suelto no muestra hábitos. Con las partidas del logger (ADR-0014) se
pueden contar decisiones repetidas, con el riesgo de sacar tendencias de muy pocas
partidas o de juzgar una decisión con lo que se supo después.

## Decisión

### Base local
`coach ingest-dir` lee los JSON del logger y las exportaciones completas, y los
guarda en `data/battles.db` (SQLite, fuera de git). La clave es el id de la sala:
repetir no duplica, y una copia sin `|request|` nunca reemplaza a una que lo tiene.
Se guardan hechos por turno (el mismo bundle de `coach analyze`), decisiones, KOs
con causa, leads, sets vistos del rival y, con `--review`, los misplays. Los stats
del `|request|` se resuelven a Stat Points para que los hechos usen el spread real.

### Detectores
Funciones sobre el log, sin LLM y sin prosa. Cada hallazgo lleva sus números.
Calculan al generar el reporte, así que cambiar un umbral no exige reingestar.

- **Información del momento.** Se usa solo lo sabido al empezar el turno: OTS,
  revelado previo, usage, historial de partidas anteriores y STAB inferido.
- **STAB inferido:** para especies sin usage, el ataque legal más común de cada tipo
  propio que aún no mostró, según la cuota de sets entre las especies con usage que
  lo aprenden con STAB. Se incluyen otros solo si pasan el umbral. Su probabilidad
  es siempre menor que la de un revelado. Sirve de prior al historial (ADR-0014).
- **Retrospectivo:** una segunda pasada con toda la partida marca lo que solo existe
  con información posterior. Va en sección aparte y no cuenta en los porcentajes.
- **Quedarse en desventaja:** dos patrones separados, en rango de KO (con Helping Hand
  revelado o probable) y daño insuficiente (menos de 25%, configurable). Ambos
  exigen en banca un Pokémon que resista todos los STAB del rival y lo golpee súper
  efectivo. Fake Out y todo movimiento de estado quedan fuera de daño insuficiente.
  Los turnos de Protect quedan fuera de los dos.
- **Bloqueo de Choice:** marca el origen si un inmune ya era visible y el bloqueo tuvo
  consecuencias, los usos bloqueados y los turnos sin actuar. La tasa cuenta
  orígenes: los turnos bloqueados son consecuencia de una sola decisión.
- **Prioridad en Psychic Terrain:** distingue terreno ya activo de terreno puesto ese
  mismo turno.

### Reporte
`coach report` en markdown o `--json`, con `--since`, `--last` y `--team`. Todo
número lleva su n. Con n menor que 3 se muestra el conteo y "muestra
insuficiente", sin porcentaje. En las derrotas, el turno de mayor giro suma el
cambio de Pokémon vivos y de HP, propio menos rival, sobre los cuatro traídos.

### Datos de Showdown
`data/abilities-gen9.json` y `data/stab-attacks-gen9.json` salen del JSON público
de Showdown con `scripts/ingest_showdown.py`, sin ejecutar su código. En 39 formas,
todas Mega, la habilidad de `@smogon/calc` 0.11.0 no es legal según Showdown
(Heatran-Mega: Flash Fire frente a Water Compaction). Ahí se pasa la de Showdown al
calc, que sigue fijado.

## Consecuencias
- Los learnsets y habilidades son los de gen 9 (o la última generación de la
  especie), no una lista propia de Champions: Showdown no publica esa como JSON.
- El calc ignora las habilidades que no conoce (hoy 8, en 10 Megas). Esos daños se
  marcan "aproximado: habilidad X no modelada" en `analyze`, en el prompt del coach y
  en los hallazgos, el reporte los cuenta y no mueven el posterior del spread. Las
  inmunidades por habilidad solo cubren las de `facts/types.py`.
- Las tasas cuentan decisiones: una sola partida puede dar un porcentaje. La columna
  "Partidas" lleva el n de partidas.
- Las partidas anteriores a la certeza `unique` conservan la habilidad vacía.

## Nota sobre el historial
El cuerpo del commit `c109fa5` dice "the T10 hits before the return of the terrain".
Es un error: son los golpes de T9, porque el terreno vuelve al final de T9, antes
del turno 10. El código y los tests son correctos. El mensaje no se corrigió porque
el proyecto no reescribe commits.
