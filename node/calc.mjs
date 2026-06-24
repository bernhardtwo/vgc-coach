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

function buildPokemon(spec) {
  const { species, ...opts } = spec;
  return new Pokemon(gen, species, clean(opts));
}

function runCalc(req) {
  const attacker = buildPokemon(req.attacker);
  const defender = buildPokemon(req.defender);
  const result = calculate(
    gen,
    attacker,
    defender,
    new Move(gen, req.move),
    new Field(clean(req.field)),
  );
  // Pin the defender's real maxHP (exact-HP side) without inferring a spread:
  // HP is absent from the damage formula, so this only fixes the %/KO
  // denominator and leaves Def/SpD as the assumed neutral spread. Done on the
  // post-calc clone because kochance()/desc()/maxHP() read it lazily.
  const known = typeof req.defenderMaxHP === 'number' && req.defenderMaxHP > 0;
  if (known) {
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
    maxHPKnown: known,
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
