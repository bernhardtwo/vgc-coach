// Own history: what I saw each rival species carry. One sighting per battle and
// species; a battle is counted once.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const emptyHistory = () => ({ version: 1, ids: {}, species: {} });

  const bump = (table, name) => {
    const id = toID(name);
    if (id) table[id] = (table[id] || 0) + 1;
  };

  function addSightings(history, battleId, sightings) {
    if (history.ids[battleId]) return false;
    history.ids[battleId] = 1;
    for (const s of sightings) {
      const id = toID(s.species);
      const e = (history.species[id] = history.species[id] || {
        name: s.species, n: 0, nOts: 0, nItem: 0, nAbility: 0,
        moves: {}, otsMoves: {}, items: {}, abilities: {}, natures: {},
      });
      e.n += 1;
      if (s.ots) e.nOts += 1;
      for (const m of s.moves) {
        bump(e.moves, m);
        if (s.ots) bump(e.otsMoves, m);
      }
      if (s.item) {
        e.nItem += 1;
        bump(e.items, s.item);
      }
      if (s.ability) {
        e.nAbility += 1;
        bump(e.abilities, s.ability);
      }
      if (s.nature) bump(e.natures, s.nature);
    }
    return true;
  }

  const strings = (list) => (Array.isArray(list) ? list.filter((x) => typeof x === 'string' && x) : []);
  const text = (x) => (typeof x === 'string' && x ? x : null);

  // Merges a `coach export-history` file. Battles already counted are skipped.
  function importHistory(history, data) {
    if (!data || data.kind !== 'vgc-coach-history' || typeof data.sightings !== 'object' || !data.sightings) {
      throw new Error('no es un historial de vgc-coach');
    }
    let added = 0;
    for (const [id, sets] of Object.entries(data.sightings)) {
      if (!/^battle-[a-z0-9-]+$/.test(id) || !Array.isArray(sets)) continue;
      const clean = sets
        .filter((s) => s && text(s.species))
        .map((s) => ({
          species: s.species,
          ots: s.ots === true,
          moves: strings(s.moves),
          item: text(s.item),
          ability: text(s.ability),
          nature: text(s.nature),
        }));
      if (addSightings(history, id, clean)) added += 1;
    }
    return added;
  }

  // The results of a `coach export-history` file that are not in `games` yet:
  // what the advisor needs of each battle, without its log.
  function importGames(games, data) {
    let added = 0;
    for (const [id, g] of Object.entries((data && data.games) || {})) {
      if (!/^battle-[a-z0-9-]+$/.test(id) || games[id] || !g || !['win', 'loss', 'tie'].includes(g.result)) continue;
      games[id] = { result: g.result, myFour: strings(g.myFour), myLead: strings(g.myLead), rivalFour: strings(g.rivalFour), rivalLead: strings(g.rivalLead) };
      added += 1;
    }
    return added;
  }

  Object.assign(VGC, { importGames, emptyHistory, addSightings, importHistory });
})();
