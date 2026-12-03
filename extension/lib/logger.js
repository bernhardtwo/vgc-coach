// Builds the JSON record of a finished battle. `log` is the same protocol as the
// battle-log-data of an HTML replay, so `coach` reads the file as is.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  function myTeam(b) {
    const side = b.mySide;
    if (b.sheets[side]) return { source: 'showteam', sets: b.sheets[side] };
    const req = b.requests.preview || b.requests.last;
    if (req && req.side.pokemon) {
      return {
        source: 'request',
        sets: req.side.pokemon.map((p) => ({
          species: p.details.split(',')[0],
          item: p.item,
          ability: p.baseAbility || p.ability,
          moves: p.moves,
          stats: p.stats,
        })),
      };
    }
    return { source: 'poke', sets: b.team[side].map((m) => ({ species: m.species })) };
  }

  function myFour(b) {
    const req = b.requests.last;
    if (req && req.side.pokemon) return req.side.pokemon.map((p) => p.details.split(',')[0].replace(/-Mega(-[XYZ])?$/, ''));
    return b.team[b.mySide].filter((m) => m.brought).map((m) => m.species);
  }

  // abilitiesOf(species) -> legal abilities of that exact forme, or null when the
  // client's dex is not available.
  function abilityFacts(species, seen, seenSource, abilitiesOf) {
    if (seen) return { ability: seen, abilitySource: seenSource };
    const only = VGC.uniqueAbility(abilitiesOf && abilitiesOf(species));
    return only ? { ability: only[0].name, abilitySource: 'unique' } : { ability: null, abilitySource: null };
  }

  function formes(m, abilitiesOf) {
    const names = new Set([...Object.keys(m.formeAbilities), ...(toID(m.forme) !== toID(m.species) ? [m.forme] : [])]);
    return [...names].map((forme) => ({
      forme,
      ...abilityFacts(forme, m.formeAbilities[forme], 'revealed', abilitiesOf),
    }));
  }

  function sightings(b, abilitiesOf) {
    return b.team[b.rivalSide]
      .filter((m) => m.brought || m.ots)
      .map((m) =>
        m.ots
          ? { species: m.species, brought: m.brought, ots: true, moves: m.ots.moves, item: m.ots.item, ability: m.ots.ability, abilitySource: 'ots', nature: m.ots.nature, formes: formes(m, abilitiesOf) }
          : { species: m.species, brought: m.brought, ots: false, moves: [...m.moves], item: m.item, ...abilityFacts(m.species, m.ability, 'revealed', abilitiesOf), nature: null, formes: formes(m, abilitiesOf) },
      );
  }

  // Waits for both rating lines in rated games: they come after |win|.
  function ratingsPending(b) {
    const rated = b.lines.some((l) => l.startsWith('|rated|'));
    return rated && Object.keys(b.ratings).length < 2;
  }

  function buildRecord(b, abilitiesOf) {
    if (!b.ended || !b.mySide) return null;
    const me = b.players[b.mySide];
    const rival = b.players[b.rivalSide];
    const rating = (p) => {
      const r = b.ratings[toID(p.name)];
      return { before: r ? r.before : p.rating, after: r ? r.after : null };
    };
    const result = b.winner === null ? 'tie' : toID(b.winner) === toID(me.name) ? 'win' : 'loss';
    const at = new Date((b.startedAt || b.lastAt || Date.now() / 1000) * 1000);
    return {
      version: 1,
      id: b.room,
      date: at.toISOString(),
      format: b.formatId,
      formatName: b.formatName,
      mySide: b.mySide,
      me: { name: me.name, rating: rating(me) },
      rival: { name: rival.name, rating: rating(rival) },
      result,
      forfeit: b.forfeit,
      turns: b.turn,
      ots: Boolean(b.sheets[b.rivalSide]),
      myTeam: myTeam(b),
      myFour: myFour(b),
      rivalFour: b.team[b.rivalSide].filter((m) => m.brought).map((m) => m.species),
      rivalSix: b.team[b.rivalSide].map((m) => m.species),
      rivalSets: sightings(b, abilitiesOf),
      request: b.requests,
      log: b.lines.join('\n'),
    };
  }

  function fileName(record) {
    const d = new Date(record.date);
    const pad = (n) => String(n).padStart(2, '0');
    const day = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    return `vgc-coach/battles/${day}_${record.id.replace(/[^a-z0-9-]/gi, '')}.json`;
  }

  Object.assign(VGC, { buildRecord, ratingsPending, fileName });
})();
