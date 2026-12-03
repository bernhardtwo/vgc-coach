(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const TYPE_NAMES = {
    Normal: 'Normal', Fire: 'Fuego', Water: 'Agua', Electric: 'Eléctrico', Grass: 'Planta', Ice: 'Hielo', Fighting: 'Lucha', Poison: 'Veneno', Ground: 'Tierra',
    Flying: 'Volador', Psychic: 'Psíquico', Bug: 'Bicho', Rock: 'Roca', Ghost: 'Fantasma', Dragon: 'Dragón', Dark: 'Siniestro', Steel: 'Acero', Fairy: 'Hada',
  };
  const typeName = (type) => TYPE_NAMES[type] || type;

  // dark enough for white text (contrast 4.5 or more)
  const TYPE_COLORS = {
    Normal: '#757558', Fire: '#b8580a', Water: '#476fd2', Electric: '#8f7100', Grass: '#3f8120', Ice: '#3b7d7b',
    Fighting: '#c22e28', Poison: '#a33ea1', Ground: '#8e6e22', Flying: '#7964bc', Psychic: '#c6406a', Bug: '#6f790e',
    Rock: '#817124', Ghost: '#735797', Dragon: '#6f35fc', Dark: '#705746', Steel: '#71718d', Fairy: '#b24f7e',
  };

  // Showdown's damageTaken codes: 0 neutral, 1 weak, 2 resists, 3 immune.
  const CODE = { 0: 1, 1: 2, 2: 0.5, 3: 0 };

  const ABILITY_IMMUNITY = {
    levitate: 'Ground', eartheater: 'Ground', flashfire: 'Fire', wellbakedbody: 'Fire',
    waterabsorb: 'Water', stormdrain: 'Water', dryskin: 'Water', voltabsorb: 'Electric',
    lightningrod: 'Electric', motordrive: 'Electric', sapsipper: 'Grass',
  };

  // { mult: [types] } without neutral matchups. `ability` only when certain.
  function matchups(types, chart, ability) {
    const out = {};
    const immune = ABILITY_IMMUNITY[toID(ability)];
    for (const id of Object.keys(chart)) {
      const atk = id[0].toUpperCase() + id.slice(1);
      let mult = 1;
      for (const t of types) {
        const taken = chart[toID(t)];
        if (taken) mult *= CODE[taken[atk] ?? 0];
      }
      if (atk === immune) mult = 0;
      if (mult !== 1) (out[mult] = out[mult] || []).push(atk);
    }
    return out;
  }

  const ATE = { aerilate: 'Flying', dragonize: 'Dragon', galvanize: 'Electric', pixilate: 'Fairy', refrigerate: 'Ice' };
  const NO_WEATHER = ['cloudnine', 'airlock'];
  const WEATHER = {
    Fire: ['sun', 'sunnyday', 'desolateland', 'harshsunshine'],
    Water: ['rain', 'raindance', 'primordialsea', 'heavyrain'],
    Rock: ['sand', 'sandstorm'],
    Ice: ['snow', 'snowscape', 'hail'],
  };
  const TERRAIN = { electric: 'Electric', grassy: 'Grass', misty: 'Fairy', psychic: 'Psychic' };
  const RAGING_BULL = { taurospaldeacombat: 'Fighting', taurospaldeablaze: 'Fire', taurospaldeaaqua: 'Water' };
  const FIXED = ['weatherball', 'terrainpulse', 'struggle'];
  const SOUND = new Set([
    'alluringvoice', 'boomburst', 'bugbuzz', 'clangingscales', 'disarmingvoice', 'echoedvoice', 'eeriespell', 'hypervoice',
    'overdrive', 'psychicnoise', 'relicsong', 'round', 'snarl', 'snore', 'sparklingaria', 'torchsong', 'uproar',
  ]);

  // The type a move really has when it is used, with what changed it. Same as
  // src/coach/facts/movetype.py; tests/fixtures/move-types.json holds both to it.
  function moveType(move, base, { species, types, ability, item, weather, terrain, electrified, others } = {}) {
    const [id, ab, it] = [toID(move), toID(ability), toID(item)];
    let out = { type: base, reason: null };
    if (id === 'struggle') return { type: '???', reason: 'Struggle' };
    if (id === 'weatherball') {
      const off = [ab, ...(others || []).map(toID)].some((a) => NO_WEATHER.includes(a));
      const sky = off ? null : Object.keys(WEATHER).find((t) => WEATHER[t].includes(toID(weather)));
      if (ab === 'megasol') out = { type: 'Fire', reason: 'Mega Sol' };
      else if (sky && !(it === 'utilityumbrella' && ['Fire', 'Water'].includes(sky))) out = { type: sky, reason: 'clima' };
    } else if (id === 'terrainpulse') {
      const ground = TERRAIN[toID(terrain).replace(/terrain$/, '')];
      const flying = (types || []).includes('Flying') || ab === 'levitate' || it === 'airballoon';
      if (ground && (it === 'ironball' || !flying)) out = { type: ground, reason: 'terreno' };
    } else if (id === 'ragingbull' && RAGING_BULL[toID(species)]) {
      out = { type: RAGING_BULL[toID(species)], reason: 'forma' };
    } else if (id === 'aurawheel' && toID(species) === 'morpekohangry') {
      out = { type: 'Dark', reason: 'forma' };
    }
    if (!FIXED.includes(id)) {
      let to = null;
      if (ab === 'normalize') to = 'Normal';
      else if (ab === 'liquidvoice' && SOUND.has(id)) to = 'Water';
      else if (out.type === 'Normal') to = ATE[ab];
      if (to && to !== out.type) out = { type: to, reason: ability };
    }
    return electrified ? { type: 'Electric', reason: 'Electrify' } : out;
  }

  // Every type a move counts as; Flying Press is also Flying.
  const moveTypes = (move, type) => (toID(move) === 'flyingpress' && type !== 'Flying' ? [type, 'Flying'] : [type]);
  const effectNote = (move) => (toID(move) === 'freezedry' ? 'x2 contra Agua' : null);

  // Multiplier of a move of that type against those types.
  function effectiveness(move, type, types, chart, ability) {
    if (ABILITY_IMMUNITY[toID(ability)] === type) return 0;
    const one = (atk, t) => CODE[(chart[toID(t)] || {})[atk] ?? 0];
    return types.reduce((m, t) => {
      if (toID(move) === 'freezedry' && t === 'Water') return m * 2;
      return m * one(type, t) * (toID(move) === 'flyingpress' ? one('Flying', t) : 1);
    }, 1);
  }

  Object.assign(VGC, { ABILITY_IMMUNITY, TYPE_NAMES, TYPE_COLORS, typeName, matchups, moveType, moveTypes, effectNote, effectiveness });
})();
