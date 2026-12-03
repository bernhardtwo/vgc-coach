# vgc-replay-coach

> A local-LLM coach for Pokémon VGC (Pokémon Champions). It analyzes one battle and points out the key moments, the misplays and the better lines, shows the rival's probable sets while you play, and finds decision patterns across your own battles.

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

Four things make it more than a wrapper around a calculator. First, it is calibrated to the real mechanics of Pokémon Champions, which replaced the classic EV/IV system with Stat Points (1 SP equals one point at level 50, IVs fixed at 31, every battle at level 50), so the expected damage stops being wrong by construction. Second, it does Bayesian inference: when the opponent has no revealed set, it starts from real usage data and reweights a small space of spread hypotheses using the speed order and the damage actually observed in that replay, so it can read "this Garchomp is probably the faster variant" from what happened on the field. Third, it judges a decision only with what was known when it was made, and keeps hindsight in a separate section. Fourth, it is fully local, so a portfolio reviewer can run it end to end without signing up for anything.

## How it works

```
ingest -> parse -> state -> facts -> priors / bayes -> LLM -> report
```

- **ingest** loads a replay from a Showdown URL, a raw `.log`, a `.json`, or a downloaded `.html`, and normalizes them all to one flat battle protocol.
- **parse** turns the protocol into a structured replay: team preview, per-turn events, the winner, and per-Pokémon reveals of item, ability, and mega. It reads the log, it does not simulate the battle.
- **state** reconstructs the observed battle state per turn. It is doubles-aware (two active Pokémon per side) and honest about partial information: your Pokémon carry exact HP, the opponent's come as a percentage, and it keeps whichever the log gave. It tracks boosts, status, weather, terrain, screens, Trick Room, accumulated reveals, and flags Zoroark's Illusion where attribution is ambiguous.
- **facts** computes, per damaging move, the `@smogon/calc` damage range against the damage observed in the log, the speed order of the four active Pokémon, and type effectiveness, carrying every assumption up instead of burying it.
- **priors / bayes** fill in what the replay does not reveal. For an opponent Pokémon with no team file and no reveal, it uses the most probable item, ability, and spread from usage stats, then treats the spread as a weighted set of hypotheses and reweights them with the replay's own evidence.
- **live** (the Firefox / Zen extension) captures your battles and shows the rival's probable sets; **store**, **detectors** and **report** turn those files into rates and decision patterns, with no LLM involved.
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

**4. Usage prior (run once).** The opponent prior comes from Smogon usage stats, ingested offline into `data/usage-regmd.json` (gitignored). Generate it once:

```sh
uv run python scripts/ingest_usage.py
```

The defaults ingest Reg M-C (2026-11, cutoff 1760) as a bridge: Reg M-D started on 2026-12-02 and has no usage stats yet. Species that are new in M-D have no data and stay on the generic mold. Re-run with `--format gen9championsvgc2026regmd --month 2026-12` once M-D is published; `--target` and `--out` cover other regulations, and `COACH_USAGE_PATH` points the coach at a different file. Without the file the coach still runs, it just falls back to a generic 32/32/2 mold instead of the prior.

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

## Live extension (Firefox / Zen)

`extension/` is a WebExtension for `play.pokemonshowdown.com`. It reads the battle protocol from the incoming socket messages (it never sends anything), shows a floating panel with the rival's probable sets, and saves every finished battle as JSON. Every number carries its source, in this order: open team sheet, revealed this game, own history smoothed with Smogon usage (or inferred STAB), Smogon usage alone. Species without public data say so.

```sh
uv run python scripts/ingest_usage.py --extension   # builds extension/data/usage.json (gitignored)
cd extension
npm ci
npm test
npm run lint
npm start        # Zen with a throwaway profile
npm run build    # web-ext-artifacts/vgc-coach-live.xpi
```

**Reading the panel.** A closed row shows the rival's speed (a range when the spread is unknown) and one mark per Pokémon of mine on the field: ▲ it acts first, ▼ it acts later, ≈ it depends on its spread. Boosts, Tailwind, Trick Room and known items count. Badges (Fake Out, redirection, Tailwind, Trick Room, Commander) appear once revealed or above a threshold (30% by default, under "Ajustes", next to animated or static sprites). Fake Out is solid on its first active turn, dashed while it waits on the bench, and crossed out under Psychic Terrain. After a reveal, move odds treat moves as independent and condition on a set of four.

**Marks on my own buttons.** Move and target buttons get a note with the reason not to use them: red when it has no effect, dashed red when it fails against one rival only, amber when it is possible but a bad idea. Amber also covers Earthquake or Bulldoze under Grassy Terrain (naming my Ground attack that does more), Fire in the rain, Water in the sun, and attack setup when some rival on the field takes 25% or less of my best attack (best roll, their most used set). Likely abilities (80% or more) are amber with their share; only certain ones are red. Marks never block a click, and "Ajustes" turns the amber ones off. The rules are pure functions in `lib/warnings.js`; only `content/move-marks.js` touches the Showdown buttons.

**Team preview advice.** Before you choose, the panel suggests four, a second four and up to two leads, each with the numbers behind it, plus the threats without an answer and the matrix of my six against theirs. The damage is `@smogon/calc` 0.11.0 packed in `vendor/` (`npm run vendor` rebuilds it from the sidecar's copy) and runs in the background page. The rules and their weights are in `lib/advisor.js`. My Earthquake counts the area reduction and, when the rival has a near-certain Grassy Surge (80%), the terrain. A rival that takes me down in one hit (best roll) before I act, by speed, priority, or with Tailwind or Choice Scarf at 30% or more, makes the cell -1.15 whatever I would do to it. A rival known only by inferred STAB counts half and is marked. A lead that falls that way to a likely opener pays, more without Protect; openers come from my games (n of 3 or more), else from Fake Out, Tailwind, Trick Room, weather or terrain. The weights are a judgement, not fitted to games. A lead whose area attack hits its partner x2 or x4 never comes out. What was advised is saved with the battle, and `coach report` compares the record of following it or not, with each version of the advisor apart.

**Moves in battle.** Each move of mine and of the rival carries its current type (weather, terrain, ability and Mega included), with the two types of Flying Press and the Freeze-Dry exception. On my buttons, each attack also gets one line: its best target, the damage range in percent of the current HP, and the fewest hits to KO with their chance. The star marks the best option of that Pokémon: KO chance times accuracy, then damage, minus what an area attack does to my ally. The breakdown by target is in the tooltip and on the target menu. A Fake Out warning names my biggest threat this turn and marks its Protect. It only suggests: nothing is clicked, moved or blocked.

- `≈` set inferred, or open team sheet with estimated Stat Points (sheets carry no Stat Points). The range is the central 90%; KO chances use every weighted spread, item and ability.
- `?` no public spreads: the range goes from the bulkiest to the frailest possible, without a KO chance.
- Rolls only, no critical hits. My own stat changes count between hits. So do Leftovers and Sitrus Berry when the item is certain or at least 80% likely, and Grassy Terrain while it lasts.
- Follow Me and Rage Powder move the star to the redirector when revealed or at least 80% likely.

**Install in Zen, permanent.** Zen 1.24.3b is built with `MOZ_REQUIRE_SIGNING: false`, so it accepts the unsigned package:

1. `npm run build`.
2. In `about:config`, set `xpinstall.signatures.required` to `false`.
3. In `about:addons`, gear menu, "Install Add-on From File", pick `extension/web-ext-artifacts/vgc-coach-live.xpi`.
4. Reload Showdown. To update, build again and repeat step 3: the id is the same, so the history stays.

**Install in Firefox** (142 or later). Release and Beta ignore that preference and need a signed package:

- **Signed:** sign it as unlisted on AMO with your own keys, `npx web-ext sign --channel unlisted --api-key ... --api-secret ...`, and install the resulting xpi from `about:addons`. The same works if a later Zen enforces signing.
- **Developer Edition, Nightly or ESR:** same steps as Zen.
- **Temporary, any edition (Zen too):** open `about:debugging#/runtime/this-firefox`, "Load Temporary Add-on", pick `extension/manifest.json`. It goes away when the browser closes, and its `storage.local` may go with it: the exported JSON files are the durable copy.

**Logger.** On `|win|` or `|tie|` in your own battles it writes `~/Downloads/vgc-coach/battles/<date>_<battle-id>.json` with the raw log (in `log`, so `coach analyze` reads the file as is), ratings, both fours, the rival's known sets and your own `|request|`. All of it stays on your machine. The "Exportar" button writes the whole history to one file. Disable "Always ask where to save files" if Zen prompts on each battle.

Limits: replays do not go through the battle socket, so the panel only works in live or spectated battles, and spectated ones are not recorded. The SockJS fallback without WebSocket is not captured. Open team sheets carry no Stat Points, so the spread stays a probability filtered by the nature.

## Battle store

`coach ingest-dir` loads the logger's files into a local SQLite database, and `coach export-history` sends back to the extension the rival sets seen there, my records per species and lead, and who opened for the rival.

```sh
uv run coach ingest-dir ~/Downloads/vgc-coach/battles            # into data/battles.db (gitignored)
uv run coach ingest-dir ~/Downloads/vgc-coach/battles --review   # plus the LLM report of pending ones
uv run coach ingest-dir ~/Downloads/vgc-coach/battles --force    # recompute the stored facts; reviews are kept
uv run coach export-history ~/Downloads/vgc-coach/history.json   # import it under "Ajustes" in the panel
```

Replays work too: `.html` downloads and `.log` files in the same folder, or a single file. They carry no `|request|`, so pass your Showdown export to fix your side:

```sh
uv run coach ingest-dir ~/Downloads/replay.html --team teams/my-team.txt   # format: teams/README.md
```

The export is only applied where it fits the six species, the open sheet and every exact HP in the log; otherwise a warning says why. Each battle stores where your spreads come from (`request`, `equipo` or `prior/molde`) and a better copy is never replaced by a poorer one. Your side is the one with exact HP or a known name; `--me NAME` settles public replays. Chat is dropped. The team hash covers species, item, ability and moves, so two spreads of the same sets share it.

Battles are keyed by room id, so ingesting again changes nothing; single files and full exports can live in the same folder. Your exact stats come from the logged `|request|`: they are solved back to Stat Points, so the facts use your real spread. The store keeps turns, both sides' decisions (chosen switches apart from pivots and replacements), KOs with their cause (a burn is not credited to a move), leads, the rival's seen sets and, after `--review`, the misplays.

## Report

```sh
uv run coach report [--since 2026-12-01] [--last 20] [--team 9a765fc06e] [--json]
uv run coach report --weak-pct 25 --likely 30   # detector thresholds, in percent
uv run coach report --history-k 3               # games the prior weighs against your history
```

`coach report` works on the store: win rates (global, by lead, by the four brought, by rival species and archetype), your own Pokémon, decision patterns, and the losses with their biggest swing turn. Numbers only, no generated prose. Every rate carries its n; below n=3 it prints "muestra insuficiente". A decision is judged with what was known when it was made: preview, open sheet, earlier reveals, usage, your own history of earlier battles and, for species without usage, the most common legal STAB attacks ("STAB inferido"). What only exists with later information goes to a "Retrospectivo" section and stays out of the rates. Legal abilities and STAB attacks come from Showdown's JSON (regenerate with `uv run python scripts/ingest_showdown.py`).

The pinned `@smogon/calc` 0.11.0 does not know every ability. Where it carries one that is not legal for a Mega, the coach passes Showdown's. Where it cannot model the ability at all (Special Order on Mega Tatsugiri), the damage is marked `aproximado: habilidad X no modelada` in `analyze`, in `calc` and in the findings, and it is not used as evidence for the rival's spread.

## Engineering notes on the live phase

**Reading the socket, not the page.** The extension wraps `WebSocket` before the Showdown client captures it, and only listens. The protocol it sees is the one `parse` already understood from replays, so a logged battle goes through the same pipeline. Everything that touches the client's internals (dex tables, sprites) sits in one file, `dex-adapter.js`. The first panel showed all the data at once and was too dense to use mid-turn; the second puts one alert line per rival and the rest one or two clicks away. See [ADR-0014](docs/adr/0014-captura-del-socket-y-cascada-de-probabilidades.md).

**A probability cascade with sources.** Open team sheet, then revealed this game, then own history smoothed with the next source, then Smogon usage. Own history has few games per species, so each count is weighed against a prior worth k=3 games: a move seen once in one game, with a 16% prior, reads 37% and not 100%. A sheet also counts against what is not on it; moves seen without one can only raise. The first version rescaled the remaining moves in proportion after each reveal, and that was wrong: Follow Me on Indeedee-F (on 99.6% of sets) fell to 56% after three other moves were seen. Moves are now independent and conditioned on a set of exactly four, which keeps it at 99%. A forme with a single legal ability is certain, and a Mega is judged apart from its base. Smogon counts each Mega apart from its base, so before the Mega is seen the base and all its Megas are mixed by their number of sets; the Mega or its stone leaves only that forme. The type of a move is resolved when it is used (Weather Ball, -ate abilities and the rest) by one function shared by every consumer.

**Detectors without hindsight.** It is easy to call a move a mistake once the answer is on the screen. Each detector sees only what was known when the turn began: sheet, earlier reveals, usage, earlier battles of your own, and for species without usage the most common legal STAB attacks. A second pass over the whole game collects what only later information explains; that goes to its own section and never enters a rate. The example that forced the rule: a Latias that stayed in front of a Heatran that had shown no moves. Flash Cannon looked obvious only because it came next; with inferred STAB (16%) and Helping Hand from usage, the finding stands on what could be known. See [ADR-0015](docs/adr/0015-base-sqlite-detectores-y-reporte.md).

## Data sources and provenance

The opponent prior is distilled from Smogon's official chaos JSON (`https://www.smogon.com/stats/{month}/chaos/{format}-{cutoff}.json`), not from scraping a third party. It uses the 1760 cutoff, which weights the stats toward higher-rated ladder play. The 20 MB file is downloaded once, cached under `data/cache/`, and distilled per species to the top items, abilities, and moves plus the top two or three spreads, each with its frequency and a sealed provenance header (source, month, format, cutoff, date).

The prior is frequency-based on purpose: it answers "what is the opponent likely holding", so it uses how often each set is actually run and deliberately ignores winrate and viability signals, which answer a different and more confounded question. The goal is to infer what was brought, not what performs best.

The dex (`data/dex-gen9.json`) is dumped from the same `@pkmn` data `@smogon/calc` uses, so the pure-Python speed and type modules share one source of truth without a Node runtime: species base stats, types, and abilities, and moves with type, category, base power, and priority.

## Known limitations

These are deliberate and tracked in the ADRs and spec.

- The prior is Reg M-C as a bridge until Reg M-D usage stats exist. It is an approximation, labeled as such; re-ingesting M-D is one command when the data is out.
- The headline damage and speed numbers use the prior's top spread. The Bayesian posterior is computed, exposed in `--json`, and translated for the coach, but it does not drive the headline calc yet.
- Damage facts cover the named target. Spread moves get the doubles 0.75 modifier, but per-target enumeration of a spread move is not done.
- Illusion handling is partial. Attributions to a disguised slot are flagged as uncertain and excluded from the Bayesian evidence, but the Illusion is not fully resolved.
- No learnset specific to Champions is published as JSON: inferred STAB uses gen 9 learnsets, or the last generation the species was in.
- The panel and the logger need the WebSocket connection, and the extension is unsigned.
- Local only: a CLI plus the browser extension. Quality and latency track your hardware, Gemma 4's thinking is turned off for speed, and there is no hosted web UI. The misplay-detection eval harness is built and unit-tested, but its gold set still ships a single example case to be filled with real hand-labeled misplays.

## Design decisions

The thesis, the phase plan, and every decision with its trade-offs live in [`docs/spec-0000.md`](docs/spec-0000.md) and the ADRs under [`docs/adr/`](docs/adr/) (0001 to 0015).
