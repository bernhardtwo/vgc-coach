# vgc-coach

> A local-LLM coach for competitive VGC. It parses Pokémon Showdown replays and reasons over computed battle facts to surface misplays and better lines.

<p>
  <img src="https://img.shields.io/badge/status-in_development-F5A623?style=flat-square"/>
  <img src="https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white"/>
  <img src="https://img.shields.io/badge/Ollama-local_LLM-000000?style=flat-square"/>
  <img src="https://img.shields.io/badge/Showdown-replays-2E6CC4?style=flat-square"/>
  <img src="https://img.shields.io/badge/Ruff-D7FF64?style=flat-square&logo=ruff&logoColor=black"/>
  <img src="https://img.shields.io/badge/uv-DE5FE9?style=flat-square"/>
</p>

## What it is

<<<<<<< HEAD
vgc-coach analyzes Pokémon Showdown replays for the current VGC format (Regulation Set M-B / Pokémon Champions) and helps you play better. It ingests a replay, reconstructs the battle, computes the hard facts that decide a turn (damage rolls, speed order, type matchups, item and ability reveals), and lets a local language model reason over those facts to point out misplays and stronger lines.
=======
Fase 2 (capa de hechos). El plan completo y los criterios de aceptación están en
[`docs/spec-0000.md`](docs/spec-0000.md). La guía de setup de Ollama y de uso
llega en la Fase 6.
>>>>>>> 0f77457 (docs: sidecar setup and spread-assumptions note)

The design is tool-grounded: the model never guesses at numbers. Every damage calc, speed comparison, and type interaction is computed in code and handed to the model as ground truth, so the analysis stays accurate and explainable. It runs entirely on a local LLM through Ollama, with no API keys, no cost, and no rate limits.

## How it works

<<<<<<< HEAD
```
replay  ->  ingest  ->  parse  ->  facts  ->  LLM analysis
```

- **ingest** loads a replay from a Showdown URL, a raw `.log`, a `.json`, or a downloaded `.html`, normalizing them all to one flat battle protocol.
- **parse** turns the battle log into a structured replay: team preview, turn-by-turn events, the winner, and per-Pokémon reveals (item, ability, mega).
- **facts** (in progress) computes damage, speed tiers, and type matchups from that structure.
- **LLM analysis** (planned) reasons over the computed facts to surface misplays and better lines.

## Usage

```bash
coach dump <replay>
```

Renders the parsed, structured sequence of a replay (team preview, turns, reveals). Accepts a Showdown replay URL or a local `.log`, `.json`, or `.html` file. More subcommands land as the facts and analysis layers come online.

## Status

Early and in active development, built in phases:

- [x] Phase 1: replay ingest and parsing, plus the `coach dump` CLI
- [ ] Phase 2: facts layer (damage via `@smogon/calc`, speed, types)
- [ ] Phase 3+: analysis and local-LLM coaching

## Why

<<<<<<< HEAD
A side project to get sharper at VGC, and to keep exercising the same tool-grounded, agentic patterns from my larger work on a problem I actually care about.
=======
```sh
uv run coach --help
uv run coach dump data/replays/replay-01.html
uv run coach calc Garchomp Pelipper Earthquake --weather rain
```

## Sidecar de daño (Node)

El daño se calcula con [`@smogon/calc`](https://github.com/smogon/damage-calc) a
través de un sidecar de Node (`node/`). Instálalo una vez:

```sh
cd node && npm install
```

El dex de Gen 9 que consumen `speed.py` y `types.py` se vuelca a
`data/dex-gen9.json` desde ese mismo paquete (una sola fuente de verdad). Está
versionado en el repo; para regenerarlo tras subir `@smogon/calc`:

```sh
cd node && npm run export-dex
```

Los tests que necesitan el sidecar llevan el marker `node`. Sin Node instalado se
saltan solos; para deseleccionarlos a mano: `uv run pytest -m "not node"`.

## Supuestos de spread (coach honesto)

Cuando un replay no revela EVs, naturaleza o IVs, la capa de hechos **no los
inventa en silencio**: asume por defecto la inversión máxima en el stat relevante
(252 EV + naturaleza favorable, 31 IV) y **lista el supuesto** en cada resultado
de velocidad. Es configurable vía `SpeedAssumptions`. Para daño, pasa el spread
que quieras evaluar; el cliente reenvía exactamente lo que recibe.
>>>>>>> 0f77457 (docs: sidecar setup and spread-assumptions note)
=======
A side project to get sharper at VGC, and to keep exercising the same tool-grounded, agentic patterns from my larger work on a problem I actually care about.
>>>>>>> 0a5242c (docs: sidecar setup and spread-assumptions note)
