# Equipos propios

Todo lo que hay en esta carpeta está fuera de git, salvo este archivo.

## Formato

Un export de Showdown por archivo `.txt`, con los seis Pokémon separados por una
línea en blanco. En Champions la línea `EVs:` se lee como **Stat Points**: máximo 32
por stat y 66 en total. No son EVs clásicos y no se convierten.

```
Garchomp @ Life Orb
Ability: Rough Skin
Level: 50
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Earthquake
- Dragon Claw
- Rock Slide
- Protect
```

La naturaleza es obligatoria para `ingest-dir`. `Level`, `Shiny` y similares se
ignoran.

## Uso de --team

```sh
uv run coach analyze replay.html --team teams/mi-equipo.txt
uv run coach review replay.html --team teams/mi-equipo.txt
uv run coach ingest-dir carpeta-o-archivo --team teams/mi-equipo.txt
```

En `ingest-dir` fija tu lado solo en partidas sin `|request|`, y solo si el export
encaja con las seis especies, la hoja abierta y el HP exacto del log. Si no encaja,
avisa y la partida queda marcada `prior/molde`.

En `coach report`, `--team` es otra cosa: el hash del equipo guardado en la base.
