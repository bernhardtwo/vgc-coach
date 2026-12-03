# Backlog

Hallazgos de la fase en vivo que no se tocaron. Nada de esto está en el código.

## Por confirmar
- Mega Sol: los JSON públicos de Showdown no traen el texto de las habilidades. Se
  asume que Weather Ball sale Fuego; su daño sigue marcado como aproximado.
- Importar `history.json` en la extensión: comprobado con el código sobre el historial
  exportado (agrega 1 partida), falta hacerlo en Zen.
- `coach --review` con Ollama solo está probado con un mock.

- `history.json` tiene 13 partidas y `battles/` 40 JSON sueltos más 2 exports. Hipótesis: es
  una foto que `coach export-history` escribe a mano, no un archivo que se actualice. Se generó
  el 2026-12-03 a las 04:39 UTC; las 12 partidas con JSON que contiene empezaron antes y las 28
  que faltan empezaron después (la 13.ª viene de un replay sin JSON). Falta ingerir y exportar.

## Modelo
- El condicionamiento a cuatro movimientos acentúa las probabilidades altas: Weather
  Ball en Charizard-Mega-Y pasa de 97% a 99% al ver Heat Wave, que no aporta nada.
- El usage guarda 12 movimientos por forma. En la mezcla, uno que no está en la lista
  de una forma cuenta como 0 en ella.
- El historial propio no separa la base de sus Megas, y se suaviza con ambas juntas.
- La habilidad de la forma base se toma solo de los sets sin Mega.
- Objetos del historial: lo que se revela solo (Leftovers) sale de más.
- Zen Headbutt de T4 contra rival3 quitó 57% y lo esperado con el spread más
  usado de Charizard-Mega-Y es menos.
- El daño esperado usa el spread más usado aunque la evidencia lo descarte: Rillaboom
  de rival4 hizo 64 y 66 con esperado 74-88, y su Brave 5 Atk ya tenía 99,8%.

## Asesor de preview
- Criterio de rival5 sin cumplir: con el set más usado, Hyper Voice con Helping Hand hace
  69,7-82,6% a Sinistcha y en la partida la debilitó de un golpe. El test está como `todo`.
- Se usa un solo set por rival (el más usado), no la distribución de objetos y spreads.
- Electro Shot cuenta como inmediato; fuera de lluvia carga un turno.
- El bloqueo de Choice y la segunda Mega del equipo no entran en la puntuación.
- Commander solo avisa: sus +2 no están en el cálculo.
- Daño observado como evidencia del set: el historial por especie debe guardar también
  el daño observado de sus ataques (atacante, defensor con stats conocidos, condiciones)
  y usarlo como evidencia del set, con la misma inferencia bayesiana que ya usa Python,
  en el panel y en el asesor. Caso: Sylveon de rival5 hizo 178 a Sinistcha con Hyper
  Voice + Helping Hand, fuera del rango del set más usado.
- Modelo congelado (advice v2): hasta tener unas 10 partidas con v2 no se toca ninguna
  puntuación. Entonces, revisar el test `todo` de rival5 y los pesos de `lib/advisor.js` con
  `coach report` (seguir contra ignorar, v2 aparte). Se evalúa un solo set por rival.
- "Caigo antes de actuar" usa la tirada máxima y no mira el orden del Tailwind rival (si yo
  debilito antes a quien lo pone), mi propia prioridad ni Trick Room en la velocidad.
- Solo hay asimetría en contra: si yo debilito antes de que el rival actúe, su daño aún resta.
- La caída de SpA tras Overheat y Draco Meteor no cuenta.
- El terreno de Grassy Surge baja mi Earthquake, no el del rival; para el resto, clima y
  terreno siguen contando a medias en `field`.
- Asesor (cuando se descongele): considerar el clima que pongo yo contra el rival; hoy
  `field` solo mira el que trae su equipo. Mi lluvia potencia sus ataques de Agua (Wave Crash
  de Dondozo, Muddy Water de Tatsugiri; Order Up no, es Dragón) y hace instantáneo el Electro
  Shot del Archaludon rival. Caso: la partida contra rival32, donde recomendó Pelipper + Garchomp de lead
  contra Dondozo + Tatsugiri.

## Bloque 1: casos de la partida contra rival11
- Rojo discontinuo: Intimidate entrando contra Inner Focus, Oblivious, Own Tempo o Scrappy
  (no baja Ataque), y Fake Out solo contra Inner Focus, y contra Shield Dust o Covert Cloak
  si se ven en los datos (no hace retroceder).
- Ámbar: atacar con un movimiento especial estando a -2 de Ataque Especial o peor: "cambiar
  borra las bajadas". Igual con ataques físicos a -2 de Ataque.
- Informativo en los botones de cambio: Shadow Tag rival en campo, no puedes cambiar. Por
  verificar al implementar: los Fantasma y quien lleva Shed Shell sí pueden.
- Asesor (cuando se descongele): si el rival tiene Snarl, Struggle Bug o Eerie Impulse en un
  ataque de área probable o revelado, subir el valor de mis atacantes físicos y bajar el de
  los especiales. Eerie Impulse no es de área: apunta a uno solo.

## Daño y recomendación en combate
- Recuperación entre golpes: solo Leftovers, Sitrus Berry y Grassy Terrain. Faltan Black Sludge,
  Aqua Ring, Regenerator, Leech Seed y las bayas de 1/3, y el daño de arena, veneno y quemadura.
- Sin críticos en el cálculo base.
- Objeto Choice desconocido del rival: un rival bloqueado en otro movimiento ya actuó, así que
  no afecta a Fake Out, pero su próximo ataque no se limita.
- Spreads, objetos y habilidades se tratan como independientes: Smogon no publica el set entero.
- Sin spreads públicos no hay % de KO y se supone que no lleva Assault Vest; un objeto al 80% o más sí entra.
- La defensa que sube el rival con cada golpe (Stamina) y Disguise no entran en los golpes.
- El daño observado en la partida aún no ajusta el spread.
- Los golpes múltiples usan el número por defecto de la calculadora y tiradas iguales.
- No entran Helping Hand, Battery, auras, Sand Spit ni la redirección por Lightning Rod probable.
- Electrify y Gravity no se siguen. La Mega marcada cambia badges y daño, no los avisos.
- Fake Out: el objetivo es mi mayor amenaza, no una lectura del rival. No mira mi propio Fake Out
  ni quién actúa antes; el daño del compañero usa solo sus movimientos por encima del umbral.
- El cliente nuevo de Showdown (preact) usa otro marcado y no está soportado.

## Avisos en los botones
- El daño del aviso de setup no cuenta Reflect, Light Screen ni Aurora Veil.
- La Mega marcada en el menú antes de atacar no cambia tipos ni habilidad del aviso.
- Gravity no se sigue: un rival volador bajo Gravity se trata como fuera del suelo.
- La redirección solo marca ataques; Will-O-Wisp y Parting Shot también se redirigen.
- Sin avisos para Armor Tail, Queenly Majesty, Dazzling ni Prankster contra Siniestro.

## Detectores
- "Lead de setup contra Fake Out": falso positivo contra rival4, donde Latias usó
  Protect en T1, la respuesta correcta. No marcar el lead si el Pokémon de setup usó
  Protect o salió del campo ese turno.
- "Redirección desperdiciada": distinguir el sacrificio intencional. Si el compañero
  protegido estaba en rango de KO del atacante redirigido y sobrevivió, la redirección
  cumplió su función. Referencia: T5 contra rival4 (Sinistcha recibe el Dark Pulse
  de Greninja y Latias lo debilita). Hoy ese turno no se marca: es el caso de prueba de
  lo que debe contar como acierto. El log no dice a quién apuntaba el ataque
  antes de redirigirse: el objetivo probable es el compañero que estaba en rango de KO
  de ese ataque, marcado como inferido.

## Reporte
- `coach report --out`: guardar el reporte en
  `reports/<YYYY-MM-DD>_<HHMM>_<hash del equipo o "all">.md` (gitignored) para comparar
  reportes entre bloques de partidas. Los filtros (team, since, last, umbrales, k) van
  en el encabezado del reporte, no en el nombre. Sin `--out` no se guarda nada.

## Lectura del log en Python
- Objetos y habilidades revelados se guardan por apodo; con apodo no se encuentran. La
  piedra Mega sí va por especie.
- Flash Fire anunciado con `-start` no cuenta como habilidad revelada.
- Cloud Nine y Air Lock solo se miran en el atacante y el objetivo; el panel mira todo
  el campo.
- Mold Breaker y Scrappy no entran en la eficacia de tipos (el daño sí los cuenta).
- Las fechas se guardan en UTC: una partida de la tarde figura al día siguiente.
