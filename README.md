# vgc-replay-coach

> A local-LLM coach for Pokémon VGC replays (Pokémon Champions, Regulation Set M-B). It analyzes one battle and points out the key moments, the misplays, and the better lines you could have taken.

<p>
  <img src="https://img.shields.io/badge/Python-3.11+-3776AB?style=flat-square&logo=python&logoColor=white"/>
  <img src="https://img.shields.io/badge/Ollama-local_LLM-000000?style=flat-square"/>
  <img src="https://img.shields.io/badge/Node-damage_sidecar-339933?style=flat-square&logo=node.js&logoColor=white"/>
  <img src="https://img.shields.io/badge/uv-DE5FE9?style=flat-square"/>
  <img src="https://img.shields.io/badge/Ruff-D7FF64?style=flat-square&logo=ruff&logoColor=black"/>
</p>

## What it is

`vgc-replay-coach` takes a Pokémon Showdown replay, reconstructs the battle turn by turn, computes the hard facts that decide each turn, and lets a local language model reason over those facts to write a short coaching report: the key moments, the misplays with the line that was better, and a couple of actionable takeaways. The whole thing runs on your machine through Ollama, with no API keys and no cost.

## Why it is interesting

The core idea is a **tool-grounded** architecture. A language model does not know Pokémon mechanics reliably, and if it recalls them from memory it invents damage, speed tiers, and type interactions. So the code never asks it to. Every hard fact, damage rolls from `@smogon/calc`, the speed order of the four active Pokémon, type effectiveness, and usage priors, is computed deterministically in code and handed to the model as ground truth. The model only reasons over those facts and writes the report as validated JSON. That keeps the analysis accurate, reproducible, and explainable, and it makes the model swappable.

Three things make it more than a wrapper around a calculator. First, it is calibrated to the real mechanics of Pokémon Champions, which replaced the classic EV/IV system with Stat Points (1 SP equals one point at level 50, IVs fixed at 31, every battle at level 50), so the expected damage stops being wrong by construction. Second, it does Bayesian inference: when the opponent has no revealed set, it starts from real usage data and reweights a small space of spread hypotheses using the speed order and the damage actually observed in that replay, so it can read "this Garchomp is probably the faster variant" from what happened on the field. Third, it is fully local, so a portfolio reviewer can run it end to end without signing up for anything.

## How it works

```
ingest -> parse -> state -> facts -> priors / bayes -> LLM -> report
```

- **ingest** loads a replay from a Showdown URL, a raw `.log`, a `.json`, or a downloaded `.html`, and normalizes them all to one flat battle protocol.
- **parse** turns the protocol into a structured replay: team preview, per-turn events, the winner, and per-Pokémon reveals of item, ability, and mega. It reads the log, it does not simulate the battle.
- **state** reconstructs the observed battle state per turn. It is doubles-aware (two active Pokémon per side) and honest about partial information: your Pokémon carry exact HP, the opponent's come as a percentage, and it keeps whichever the log gave. It tracks boosts, status, weather, terrain, screens, Trick Room, accumulated reveals, and flags Zoroark's Illusion where attribution is ambiguous.
- **facts** computes, per damaging move, the `@smogon/calc` damage range against the damage observed in the log, the speed order of the four active Pokémon, and type effectiveness, carrying every assumption up instead of burying it.
- **priors / bayes** fill in what the replay does not reveal. For an opponent Pokémon with no team file and no reveal, it uses the most probable item, ability, and spread from usage stats, then treats the spread as a weighted set of hypotheses and reweights them with the replay's own evidence.
- **LLM** makes one call per battle: the model reasons only over the serialized facts and returns a `CoachReport` validated with Pydantic.

The provenance of every input is tracked per field, so an item can be `revealed` while the same Pokémon's spread is still a `prior`. The four sources are `revealed` (seen in the replay), `team` (your export), `prior` (usage), and `mold` (a generic fallback).

## Setup

**1. Python and the CLI.** This project uses [uv](https://docs.astral.sh/uv/). Python 3.11+ is fetched by uv.

```sh
uv run coach --help
```

**2. Damage sidecar (Node).** Damage is computed with [`@smogon/calc`](https://github.com/smogon/damage-calc) through a small long-lived Node process under `node/`. Install it once:

```sh
cd node && npm install
```

**3. Local model (Ollama).** Install [Ollama](https://ollama.com) 0.22+ and pull a Gemma 4 model:

```sh
ollama pull gemma4:12b   # or: ollama pull gemma4:e4b
```

The client talks to Ollama's native `/api/chat` endpoint, not the OpenAI-compatible `/v1` one, because it needs to set `num_ctx` to 32768 (Gemma 4 otherwise silently truncates context to 4K and drops most of the facts) and to disable the model's thinking for usable latency. Override the defaults with `OLLAMA_BASE_URL` (default `http://localhost:11434`) and `COACH_MODEL` (default `gemma4:12b`).

**4. Usage prior (run once).** The opponent prior comes from Smogon usage stats, ingested offline into `data/usage-regmb.json` (gitignored). Generate it once:

```sh
uv run python scripts/ingest_usage.py --format gen9championsvgc2026regma --month 2026-05
```

That uses the Reg M-A bridge on purpose: Reg M-B started on 2026-06-17 and does not have clean usage stats yet, and the M-B metagame is M-A plus the new Megas, so M-A is an honest approximation. Re-run with `--format gen9championsvgc2026regmb` once M-B stats are published; no code changes needed. Without this file the coach still runs, it just falls back to a generic 32/32/2 mold instead of the prior.

**5. Team file (optional, recommended).** A Showdown text export of your team, passed with `--team`, fixes your side with real Stat Points, item, ability, and nature. It also unlocks the damage and speed evidence the Bayesian step uses to read the opponent's spread, since that needs a known reference on your side.

## Usage

```sh
# Structured view of a parsed replay (team preview, turns, reveals).
uv run coach dump data/replays/replay-01.html

# One matchup, calibrated to Champions Stat Points.
uv run coach calc Garchomp Archaludon Earthquake --atk-nature Adamant --atk-evs "atk=32"

# Per-turn facts bundle (damage expected vs observed, speed order, types, provenance).
uv run coach analyze data/replays/replay-01.html --team team.txt
uv run coach analyze data/replays/replay-01.html --json

# The coaching report from the local model.
uv run coach review data/replays/replay-01.html --team team.txt
uv run coach review data/replays/replay-01.html --json
```

`coach review` writes its report in Spanish. A real, lightly trimmed run on the first sample replay:

```
Momentos clave:
  T1: Tu Archaludon fue eliminado por un golpe inesperadamente fuerte de un atacante
      cuyo Pokémon no se pudo identificar con certeza (posible Ilusión).
  T2: Basculegion cayó tras recibir un ataque de identidad incierta que superó las
      expectativas de daño calculadas.

Misplays:
  T1: Usaste Pelipper para atacar a Whimsicott con Hurricane, lo cual fue un OHKO claro.
    mejor línea: Mantener la presión o cambiar a un Pokémon que pudiera amenazar más
      consistentemente sin gastar recursos en un único objetivo.
    razón: Aunque el ataque eliminó al rival, se perdió la oportunidad de mantener la
      ventaja de tipo y generar daño contra otros miembros del equipo.

Conclusiones:
  - La caída temprana de Archaludon y Basculegion indica vulnerabilidad a golpes
    sorpresa o de potencia inesperada.
  - Priorizar el control del clima sobre asegurar un KO inmediato contra un solo
    objetivo es más seguro en los turnos iniciales.
```

Note how the model does not claim Garchomp landed that turn-1 hit: the replay reveals it was a Zoroark Illusion, so the fact layer marks the attribution uncertain and the model talks about a "posible Ilusión" instead of naming the shown attacker.

## Data sources and provenance

The opponent prior is distilled from Smogon's official chaos JSON (`https://www.smogon.com/stats/{month}/chaos/{format}-{cutoff}.json`), not from scraping a third party. It uses the 1760 cutoff, which weights the stats toward higher-rated ladder play. The 20 MB file is downloaded once, cached under `data/cache/`, and distilled per species to the top items, abilities, and moves plus the top two or three spreads, each with its frequency and a sealed provenance header (source, month, format, cutoff, date).

The prior is frequency-based on purpose: it answers "what is the opponent likely holding", so it uses how often each set is actually run and deliberately ignores winrate and viability signals, which answer a different and more confounded question. The goal is to infer what was brought, not what performs best.

The dex (`data/dex-gen9.json`) is dumped from the same `@pkmn` data `@smogon/calc` uses, so the pure-Python speed and type modules share one source of truth without a Node runtime: species base stats, types, and abilities, and moves with type, category, base power, and priority.

## Known limitations

These are deliberate and tracked in the ADRs and spec.

- The prior is Reg M-A as a bridge until clean Reg M-B usage stats exist. It is an approximation, labeled as such; re-ingesting M-B is a one-line change when the data is out.
- The headline damage and speed numbers use the prior's top spread. The Bayesian posterior is computed, exposed in `--json`, and translated for the coach, but it does not drive the headline calc yet.
- Damage facts cover the named target. Spread moves get the doubles 0.75 modifier, but per-target enumeration of a spread move is not done.
- Illusion handling is partial. Attributions to a disguised slot are flagged as uncertain and excluded from the Bayesian evidence, but the Illusion is not fully resolved.
- Local and CLI only. Quality and latency track your hardware, Gemma 4's thinking is turned off for speed, and there is no web UI. The misplay-detection eval harness is built and unit-tested, but its gold set still ships a single example case to be filled with real hand-labeled misplays.

## Design decisions

The thesis, the phase plan, and every decision with its trade-offs live in [`docs/spec-0000.md`](docs/spec-0000.md) and the ADRs under [`docs/adr/`](docs/adr/) (0001 to 0013).
