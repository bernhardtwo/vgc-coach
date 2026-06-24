// Build-time dump of the Gen 9 dex (same @pkmn data the calc uses) so the pure
// Python fact modules (speed.py, types.py) share one source of truth without a
// Node runtime. Run via `npm run export-dex`.
import { writeFileSync } from 'node:fs';
import pkg from '@smogon/calc';

const { Generations } = pkg;
const gen = Generations.get(9);

const species = {};
for (const s of gen.species) {
  species[s.id] = {
    name: s.name,
    types: s.types,
    baseStats: s.baseStats,
    abilities: Object.values(s.abilities),
  };
}

const moves = {};
for (const m of gen.moves) {
  moves[m.id] = {
    name: m.name,
    type: m.type,
    category: m.category,
    bp: m.basePower,
    priority: m.priority ?? 0,
  };
}

const dest = process.argv[2] ?? new URL('../data/dex-gen9.json', import.meta.url).pathname;
writeFileSync(dest, JSON.stringify({ gen: 9, species, moves }));
process.stderr.write(
  `dex: ${Object.keys(species).length} species, ${Object.keys(moves).length} moves -> ${dest}\n`,
);
