# Backlog

Hallazgos de la fase en vivo que no se tocaron. Nada de esto está en el código.

## Por confirmar
- Mega Sol: los JSON públicos de Showdown no traen el texto de las habilidades. Se
  asume que Weather Ball sale Fuego; su daño sigue marcado como aproximado.
- Importar `history.json` en la extensión: comprobado con el código sobre el historial
  exportado (agrega 1 partida), falta hacerlo en Zen.
- `coach --review` con Ollama solo está probado con un mock.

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

## Avisos en los botones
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
