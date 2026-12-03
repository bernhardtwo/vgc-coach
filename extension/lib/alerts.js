// Field banner and threat badges. Pure functions over the battle state.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const EXTENDERS = {
    raindance: 'damprock', sunnyday: 'heatrock', sandstorm: 'smoothrock', snow: 'icyrock', snowscape: 'icyrock',
    grassyterrain: 'terrainextender', psychicterrain: 'terrainextender',
    electricterrain: 'terrainextender', mistyterrain: 'terrainextender',
  };
  const ENDLESS = new Set(['primordialsea', 'desolateland', 'deltastream']);
  const NAMES = {
    raindance: 'Lluvia', sunnyday: 'Sol', sandstorm: 'Tormenta de arena', snow: 'Nieve', snowscape: 'Nieve',
    primordialsea: 'Lluvia intensa', desolateland: 'Sol extremo', deltastream: 'Vientos fuertes',
    grassyterrain: 'Grassy Terrain', psychicterrain: 'Psychic Terrain',
    electricterrain: 'Electric Terrain', mistyterrain: 'Misty Terrain',
  };
  const RULES = {
    psychicterrain: 'Sin prioridad contra objetivos en el suelo',
    grassyterrain: 'Cura en el suelo; Grassy Glide gana prioridad',
    electricterrain: 'Sin sueño en el suelo',
    mistyterrain: 'Sin estados en el suelo; Dragon a la mitad',
  };

  // Turns left as [min, max]. `item` is the setter's item when known; null if not.
  function turnsLeft(effect, turn, item) {
    if (ENDLESS.has(effect.id)) return null;
    const now = Math.max(1, turn);
    const base = effect.id === 'tailwind' ? 4 : 5;
    const left = (n) => effect.start + n - now;
    const extender = EXTENDERS[effect.id];
    if (!extender) return [Math.max(1, left(base)), Math.max(1, left(base))];
    if (item) {
      const n = left(toID(item) === extender ? 8 : base);
      return [Math.max(1, n), Math.max(1, n)];
    }
    return [left(base) > 0 ? left(base) : Math.max(1, left(8)), Math.max(1, left(8))];
  }

  // Item of whoever set the effect, if I can know it.
  function setterItem(battle, mon) {
    if (!mon) return null;
    if (mon.ots && mon.ots.item) return mon.ots.item;
    if (battle.mySide && battle.team[battle.mySide].includes(mon)) {
      const mine = battle.mine(mon);
      if (mine && mine.item) return mine.item;
    }
    return mon.itemForeign ? null : mon.item;
  }

  function banner(battle, side) {
    const { weather, terrain, trickRoom, tailwind } = battle.field;
    const out = [];
    const add = (kind, name, effect, note, item) => {
      const left = turnsLeft(effect, battle.turn, item);
      const turns = !left ? '' : left[0] === left[1] ? `${left[0]}` : `${left[0]} u ${left[1]}`;
      out.push({ kind, id: effect.id, name, turns, note });
    };
    if (terrain) add('terrain', NAMES[terrain.id] || terrain.id, terrain, RULES[terrain.id] || '', setterItem(battle, terrain.setter));
    if (weather) add('weather', NAMES[weather.id] || weather.id, weather, '', setterItem(battle, weather.setter));
    if (trickRoom) add('trickroom', 'Trick Room', trickRoom, 'Actúa antes el más lento');
    const other = side === 'p1' ? 'p2' : 'p1';
    if (tailwind[side]) add('tailwind-rival', 'Tailwind rival', tailwind[side], 'Velocidad x2, ya incluida');
    if (tailwind[other]) add('tailwind-mine', 'Tailwind propio', tailwind[other], 'Velocidad x2, ya incluida');
    return out;
  }

  // types/ability/item of one of the Pokémon a priority move would hit.
  function grounded({ types, ability, item }) {
    return !(types || []).includes('Flying') && toID(ability) !== 'levitate' && toID(item) !== 'airballoon';
  }

  const THREATS = [
    { id: 'fakeout', label: 'Fake Out', moves: ['fakeout'] },
    { id: 'redirection', label: 'Redir.', title: 'Redirección (Follow Me, Rage Powder)', moves: ['followme', 'ragepowder'] },
    { id: 'tailwind', label: 'Tailwind', moves: ['tailwind'] },
    { id: 'trickroom', label: 'TR', title: 'Trick Room', moves: ['trickroom'] },
  ];

  // state: 'now' usable threat, 'potential' not on its first turn yet (bench or
  // preview), 'blocked' by Psychic Terrain.
  function threats({ mon, est, team, threshold, psychicBlocks }) {
    const out = [];
    for (const t of THREATS) {
      const rows = est.moves.filter((m) => t.moves.includes(m.id));
      const confirmed = rows.some((m) => m.confirmed);
      const p = confirmed ? 1 : 1 - rows.reduce((q, m) => q * (1 - m.p), 1);
      if (!rows.length || (!confirmed && p < threshold)) continue;
      let state = 'now';
      if (t.id === 'fakeout') {
        if (mon.active && mon.acted) continue;
        if (!mon.active) state = 'potential';
        if (psychicBlocks) state = 'blocked';
      }
      out.push({ id: t.id, label: t.label, title: t.title || t.label, p, confirmed, state });
    }
    const commander = commanderThreat(mon, est, team, threshold);
    if (commander) out.push(commander);
    return out;
  }

  const baseName = (m) => toID(m.species.split('-')[0]);

  function commanderThreat(mon, est, team, threshold) {
    const other = { tatsugiri: 'dondozo', dondozo: 'tatsugiri' }[baseName(mon)];
    if (!other || !team.some((m) => baseName(m) === other && !m.fainted)) return null;
    const row = est.abilities.find((a) => a.id === 'commander');
    if (baseName(mon) === 'tatsugiri') {
      if (!row || (!row.confirmed && row.p < threshold)) return null;
      return { id: 'commander', label: 'Commander', title: 'Commander', p: row.p, confirmed: row.confirmed, state: 'now' };
    }
    return { id: 'commander', label: 'Commander', title: 'Tatsugiri puede activar Commander', p: null, confirmed: false, state: 'now' };
  }

  Object.assign(VGC, { banner, turnsLeft, threats, grounded });
})();
