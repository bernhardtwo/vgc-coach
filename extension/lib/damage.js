// The damage engine: Champions stats over the vendored calculator passed in.
// Shared by the preview advisor and the battle insights.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const NATURES = {
    Adamant: ['atk', 'spa'], Bold: ['def', 'atk'], Brave: ['atk', 'spe'], Calm: ['spd', 'atk'], Careful: ['spd', 'spa'], Gentle: ['spd', 'def'],
    Hasty: ['spe', 'def'], Impish: ['def', 'spa'], Jolly: ['spe', 'spa'], Lax: ['def', 'spd'], Lonely: ['atk', 'def'], Mild: ['spa', 'def'],
    Modest: ['spa', 'atk'], Naive: ['spe', 'spd'], Naughty: ['atk', 'spd'], Quiet: ['spa', 'spe'], Rash: ['spa', 'spd'], Relaxed: ['def', 'spe'],
    Sassy: ['spd', 'spe'], Timid: ['spe', 'atk'], Serious: [null, null],
  };
  const STATS = ['atk', 'def', 'spa', 'spd', 'spe'];

  // Champions: 1 SP is +1 at level 50 (ADR-0010).
  function statsOf(base, sp, nature) {
    const [up, down] = NATURES[Object.keys(NATURES).find((n) => toID(n) === toID(nature)) || 'Serious'];
    const out = { hp: base.hp + 75 + ((sp && sp.hp) || 0) };
    for (const k of STATS) {
      const raw = base[k] + 20 + ((sp && sp[k]) || 0);
      out[k] = Math.floor(raw * (k === up ? 1.1 : k === down ? 0.9 : 1));
    }
    return out;
  }

  // SP and nature that give those final stats, or null.
  function inferSpread(base, stats) {
    let best = null;
    for (const nature of Object.keys(NATURES)) {
      const sp = { hp: stats.hp - base.hp - 75 };
      for (const k of STATS) {
        sp[k] = [...Array(33).keys()].find((n) => statsOf(base, { [k]: n }, nature)[k] === stats[k]);
      }
      const total = Object.values(sp).reduce((a, b) => a + b, 0);
      if (!(total <= 66) || sp.hp < 0 || sp.hp > 32) continue; // NaN is not a spread
      if (!best || total > best.total) best = { nature, sp, total };
    }
    return best && { nature: best.nature, sp: best.sp };
  }

  function engine(calc) {
    const gen = calc.Generations.get(9);
    const moveOf = (id) => gen.moves.get(toID(id)) || null;
    const speciesOf = (name) => gen.species.get(toID(name)) || null;
    const proper = (table, name) => (name ? (gen[table].get(toID(name)) || { name }).name : undefined);

    function pin(p, stats, hp, types) {
      p.rawStats = { ...stats };
      p.stats = { ...stats };
      p.originalCurHP = hp || stats.hp;
      if (types) p.types = [...types]; // an override would be merged with its own types
      const inner = p.clone.bind(p);
      p.clone = () => pin(inner(), stats, hp, types);
      return p;
    }

    const build = (mon) =>
      pin(new calc.Pokemon(gen, mon.forme, {
        level: 50, item: proper('items', mon.item), ability: proper('abilities', mon.ability), boosts: mon.boosts || {}, status: mon.status || '',
      }), mon.stats);

    // { move, min, max, target, type, category } in percent of the target, or null
    function damage(from, to, id, { weather, terrain, helpingHand } = {}) {
      const info = moveOf(id);
      if (!info || info.category === 'Status' || !info.basePower || !from.stats || !to.stats) return null;
      const used = VGC.moveType(id, info.type, {
        species: from.forme, types: from.types, ability: from.ability, item: from.item, weather: weather || '', terrain: terrain || '',
      });
      // a type change the pinned calc does not know
      const overrides = from.ability && !gen.abilities.get(toID(from.ability)) && used.type !== info.type ? { type: used.type } : undefined;
      try {
        const field = new calc.Field({ gameType: 'Doubles', weather, terrain, attackerSide: { isHelpingHand: Boolean(helpingHand) } });
        const [min, max] = calc.calculate(gen, build(from), build(to), new calc.Move(gen, info.name, { overrides }), field).range();
        const share = (n) => Math.round((n / to.stats.hp) * 1000) / 10;
        return { id: info.id, move: info.name, min: share(min), max: share(max), target: info.target || 'normal', type: used.type, category: info.category };
      } catch {
        return null;
      }
    }

    // The sixteen rolls of one hit right now, in HP, or null. `now`: { hp } current
    // HP of the target, { whole } without the area reduction, screens and so on.
    function rolls(from, to, id, now = {}) {
      const info = moveOf(id);
      if (!info || info.category === 'Status' || !from.stats || !to.stats) return null;
      const used = VGC.moveType(id, info.type, {
        species: from.forme, types: from.types, ability: from.ability, item: from.item, weather: now.weather || '', terrain: now.terrain || '',
      });
      const overrides = {};
      if (from.ability && !gen.abilities.get(toID(from.ability)) && used.type !== info.type) overrides.type = used.type;
      if (now.whole) overrides.target = 'normal';
      const boosts = { ...from.boosts };
      // the calculator adds this stage itself; a released charge already has it
      if (from.preparing === info.id && ['electroshot', 'meteorbeam'].includes(info.id)) boosts.spa = (boosts.spa || 0) - 1;
      const make = (mon, hp, stages) => {
        const p = new calc.Pokemon(gen, mon.forme, {
          level: 50, item: proper('items', mon.item), ability: proper('abilities', mon.ability), boosts: stages || {}, status: mon.status || '',
          abilityOn: Boolean(mon.abilityOn),
        });
        return pin(p, mon.stats, hp, mon.types);
      };
      const { reflect, lightscreen, auroraveil } = now.screens || {};
      try {
        const field = new calc.Field({
          gameType: 'Doubles', weather: now.weather, terrain: now.terrain,
          defenderSide: { isReflect: Boolean(reflect), isLightScreen: Boolean(lightscreen), isAuroraVeil: Boolean(auroraveil), isFriendGuard: Boolean(now.friendGuard) },
        });
        const hit = calc.calculate(gen, make(from, from.hp, boosts), make(to, now.hp, to.boosts), new calc.Move(gen, info.name, { overrides }), field).damage;
        if (typeof hit === 'number') return Array(16).fill(hit);
        return Array.isArray(hit[0]) ? hit[0].map((_, i) => hit.reduce((n, one) => n + one[i], 0)) : [...hit];
      } catch {
        return null;
      }
    }

    function effectiveness(type, mon) {
      if (VGC.ABILITY_IMMUNITY[toID(mon.ability)] === type) return 0;
      if (type === 'Ground' && toID(mon.item) === 'airballoon') return 0;
      const table = gen.types.get(toID(type));
      return table ? mon.types.reduce((m, t) => m * (table.effectiveness[t] ?? 1), 1) : 1;
    }

    // My Mega from the stone I carry.
    function megaOf(species, item) {
      const stones = calc.MEGA_STONES || {};
      const hit = stones[proper('items', item)];
      const name = typeof hit === 'string' ? hit : hit && (hit[species] || Object.values(hit)[0]);
      return name && speciesOf(name) && toID(name).startsWith(toID(species)) ? name : null;
    }

    const modeled = (name) => !name || Boolean(gen.abilities.get(toID(name)));
    return { damage, rolls, effectiveness, moveOf, speciesOf, megaOf, modeled };
  }

  // raw: { species, stats, ability, item, moves } from my own request
  function myMon(raw, e) {
    const base = e.speciesOf(raw.species);
    const out = { ...raw, name: raw.species, forme: raw.species, types: base ? [...base.types] : [] };
    const mega = base && e.megaOf(raw.species, raw.item);
    const spread = mega && inferSpread(base.baseStats, raw.stats);
    if (spread) {
      const m = e.speciesOf(mega);
      out.forme = mega;
      out.types = [...m.types];
      out.stats = statsOf(m.baseStats, spread.sp, spread.nature);
      out.ability = (m.abilities && Object.values(m.abilities)[0]) || raw.ability;
    }
    return out;
  }

  // raw: { name, forme, ability, item, spread, moves: [{ id, p }], abilities, source }
  function rivalMon(raw, e) {
    const s = e.speciesOf(raw.forme) || e.speciesOf(raw.name);
    if (!s) return { ...raw, types: [], stats: null };
    const spread = raw.spread || { sp: { hp: 32 }, nature: null };
    return { ...raw, forme: s.name, types: [...s.types], stats: statsOf(s.baseStats, spread.sp, spread.nature) };
  }

  const SKY = { sunnyday: 'Sun', desolateland: 'Harsh Sunshine', raindance: 'Rain', primordialsea: 'Heavy Rain', sandstorm: 'Sand', snowscape: 'Snow', snow: 'Snow' };
  const GROUND = { grassyterrain: 'Grassy', psychicterrain: 'Psychic', electricterrain: 'Electric', mistyterrain: 'Misty' };

  Object.assign(VGC, { statsOf, inferSpread, engine, myMon, rivalMon, SKY, GROUND });
})();
