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

vgc-coach analyzes Pokémon Showdown replays for the current VGC format (Regulation Set M-B / Pokémon Champions) and helps you play better. It ingests a replay, reconstructs the battle, computes the hard facts that decide a turn (damage rolls, speed order, type matchups, item and ability reveals), and lets a local language model reason over those facts to point out misplays and stronger lines.

The design is tool-grounded: the model never guesses at numbers. Every damage calc, speed comparison, and type interaction is computed in code and handed to the model as ground truth, so the analysis stays accurate and explainable. It runs entirely on a local LLM through Ollama, with no API keys, no cost, and no rate limits.

## How it works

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

A side project to get sharper at VGC, and to keep exercising the same tool-grounded, agentic patterns from my larger work on a problem I actually care about.
