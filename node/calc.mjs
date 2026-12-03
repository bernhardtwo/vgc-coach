// Long-lived Gen 9 damage-calc bridge: one JSON request per stdin line,
// one JSON response per stdout line. Started once and reused by damage.py.
import readline from 'node:readline';
import pkg from '@smogon/calc';

const { calculate, Generations, Pokemon, Move, Field } = pkg;
const gen = Generations.get(9);

function clean(obj) {
  const out = {};
  for (const [k, v] of Object.entries(obj ?? {})) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return out;
}

const toID = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// @smogon/calc compares item and ability display names; an id such as
// "choicescarf" (usage priors, team sheets) would be ignored in silence.
function canonical(table, name) {
  return name ? (table.get(toID(name))?.name ?? name) : name;
}

// Abilities newer than the pinned calc: it accepts the name and ignores it.
function unmodeled(...specs) {
  const names = specs.map((s) => s.ability).filter((a) => a && !gen.abilities.get(toID(a)));
  return [...new Set(names)];
}

function buildPokemon(spec) {
  const { species, ...opts } = spec;
  opts.item = canonical(gen.items, opts.item);
  opts.ability = canonical(gen.abilities, opts.ability);
  return new Pokemon(gen, species, clean(opts));
}

// Champions stats are computed on the Python side (1 SP = +1, IV 31, L50) and
// pinned here directly. calculate() clones its inputs and clone() recomputes
// stats from EV/IV, so the pin re-applies through every (re)clone. Boosts and
// item/ability multipliers are still applied by @smogon/calc on top of these.
function pinStats(pokemon, stats) {
  if (!stats) return pokemon;
  const apply = (p) => {
    p.rawStats = { ...stats };
    p.stats = { ...stats };
    p.originalCurHP = stats.hp;
    const inner = p.clone.bind(p);
    p.clone = () => apply(inner());
    return p;
  };
  return apply(pokemon);
}

function runCalc(req) {
  const attacker = pinStats(buildPokemon(req.attacker), req.attackerStats);
  const defender = pinStats(buildPokemon(req.defender), req.defenderStats);
  const result = calculate(
    gen,
    attacker,
    defender,
    // a type change the pinned calc does not know (Dragonize, Electrify)
    new Move(gen, req.move, req.moveType ? { overrides: { type: req.moveType } } : {}),
    new Field(clean(req.field)),
  );
  // Legacy HP-only pin: when full stats aren't given, fix just the %/KO
  // denominator (HP is absent from the damage formula). Done post-calc because
  // kochance()/desc()/maxHP() read it lazily.
  const hpOnly =
    !req.defenderStats && typeof req.defenderMaxHP === 'number' && req.defenderMaxHP > 0;
  if (hpOnly) {
    result.defender.rawStats.hp = req.defenderMaxHP;
    result.defender.stats.hp = req.defenderMaxHP;
    result.defender.originalCurHP = req.defenderMaxHP;
  }
  const [min, max] = result.range();
  const maxHP = result.defender.maxHP();
  const out = {
    minDamage: min,
    maxDamage: max,
    minPct: Math.round((min / maxHP) * 1000) / 10,
    maxPct: Math.round((max / maxHP) * 1000) / 10,
    defenderMaxHP: maxHP,
    maxHPKnown: !!req.defenderStats || hpOnly,
    unmodeled: unmodeled(req.attacker, req.defender),
    desc: null,
    koText: null,
    koChance: null,
    koHits: null,
  };
  // @smogon/calc throws from desc()/kochance() when damage is all zero (immunity).
  if (max > 0) {
    out.desc = result.desc();
    const ko = result.kochance();
    out.koText = ko.text;
    out.koChance = ko.chance ?? null;
    out.koHits = ko.n ?? null;
  }
  return out;
}

const rl = readline.createInterface({ input: process.stdin });
rl.on('line', (line) => {
  line = line.trim();
  if (!line) return;
  let req;
  try {
    req = JSON.parse(line);
  } catch {
    process.stdout.write(JSON.stringify({ ok: false, error: 'invalid JSON' }) + '\n');
    return;
  }
  try {
    process.stdout.write(JSON.stringify({ id: req.id, ok: true, result: runCalc(req) }) + '\n');
  } catch (e) {
    process.stdout.write(JSON.stringify({ id: req.id, ok: false, error: String(e?.message ?? e) }) + '\n');
  }
});
