// Team preview advice: which four, which leads, against the six of the rival.
// Pure functions over plain data and the damage calculator passed in; every
// reason is a number of the matrix, nothing is written freely.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const WEIGHTS = {
    speed: 0.15, // acting first (or last) when either side does half or more
    cover: 1 / 3, // best answer of the four to each rival
    area: 0.25, // each of mine that falls to a near-certain area attack
    areaShared: 0.5, // the same, when two or more fall to the same attack
    allyHit: 0.15, // each partner weak to an area attack of mine
    blocked: 0.2, // priority that Psychic Terrain stops
    fakeOut: 0.2, // a setup lead in front of a likely Fake Out
    field: 0.5, // what the weather and terrain of the rival take or give
    redirect: 0.5, // value a single target attack loses to a certain redirector
    inferred: 0.5, // what a rival known only by inferred STAB counts
    leadFalls: 0.5, // a lead that falls before acting to a likely opener, as areaShared
    leadBare: 0.25, // the same one when it cannot Protect, as area
  };
  const NEAR = 0.8;
  const LIKELY = 0.3;
  const ANSWER = 0.3;
  const SPREAD = new Set(['allAdjacent', 'allAdjacentFoes']);
  const RECHARGE = new Set([
    'blastburn', 'eternabeam', 'frenzyplant', 'gigaimpact', 'hydrocannon', 'hyperbeam', 'meteorassault', 'prismaticlaser', 'roaroftime', 'rockwrecker',
  ]);
  const WEATHER = { drought: 'Sun', orichalcumpulse: 'Sun', drizzle: 'Rain', sandstream: 'Sand', snowwarning: 'Snow' };
  const TERRAIN = { psychicsurge: 'Psychic', grassysurge: 'Grassy', electricsurge: 'Electric', hadronengine: 'Electric', mistysurge: 'Misty' };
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

    function pin(p, stats) {
      p.rawStats = { ...stats };
      p.stats = { ...stats };
      p.originalCurHP = stats.hp;
      const inner = p.clone.bind(p);
      p.clone = () => pin(inner(), stats);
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
    return { damage, effectiveness, moveOf, speciesOf, megaOf, modeled };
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

  const OPENING_MOVES = [
    'fakeout', 'tailwind', 'trickroom', 'sunnyday', 'raindance', 'sandstorm', 'snowscape', 'grassyterrain', 'psychicterrain', 'electricterrain', 'mistyterrain',
  ];
  const MIN_GAMES = 3;

  const speed = (m) => (m.stats ? Math.floor(m.stats.spe * (toID(m.item) === 'choicescarf' ? 1.5 : 1)) : null);
  const mid = (x) => (x ? Math.min(1, (x.min + x.max) / 200) : 0);
  const top = (list) => list.filter(Boolean).sort((a, b) => b.max - a.max)[0] || null;
  const pOf = (mon, id) => Math.max(0, ...(mon.moves || []).filter((m) => m.id === id).map((m) => m.p));
  const abilityP = (mon, ids) => (mon.abilities || []).filter((a) => ids(a.id)).reduce((s, a) => s + a.p, 0);
  const sum = (list) => list.reduce((a, b) => a + b, 0);
  const pct = (x) => `${Math.round(x.min)}-${Math.round(x.max)}%`;

  function redirector(me, rivals, j, opts) {
    const immune = me.types.includes('Grass') || toID(me.ability) === 'overcoat' || toID(me.item) === 'safetygoggles';
    return Math.max(0, ...rivals.map((r, k) => {
      if (k === j) return 0;
      const p = Math.max(pOf(r, 'followme'), immune ? 0 : pOf(r, 'ragepowder'));
      return p >= opts.threshold ? p : 0;
    }));
  }

  // How a rival takes me down in one hit before I act, or null: by its own speed,
  // with a priority attack, with likely Tailwind on its side or a likely Scarf.
  function fallsFirst(me, foe, e, opts, field) {
    if (!me.stats || !foe.stats || toID(me.item) === 'focussash' || toID(me.ability) === 'sturdy') return null;
    const scarf = (foe.items || []).some((x) => toID(x.id) === 'choicescarf' && x.p >= opts.threshold) && toID(foe.item) !== 'choicescarf';
    const scarfed = { ...foe, item: 'choicescarf' };
    const ways = [
      { mon: foe, k: 1, how: 'por velocidad' },
      ...(opts.tailwind ? [{ mon: foe, k: 2, how: `con Tailwind de ${opts.tailwind}` }] : []),
      ...(scarf ? [{ mon: scarfed, k: 1, how: 'con Choice Scarf' }] : []),
      ...(scarf && opts.tailwind ? [{ mon: scarfed, k: 2, how: `con Choice Scarf y Tailwind de ${opts.tailwind}` }] : []),
    ];
    const ahead = (m, way) => {
      if (speed(way.mon) * way.k > speed(me)) return way.how;
      const info = e.moveOf(m.id);
      const glide = m.id === 'grassyglide' && opts.grassy && VGC.grounded(foe);
      return info && (info.priority > 0 || glide) && !(opts.psychic && VGC.grounded(me)) ? 'por prioridad' : null;
    };
    for (const way of ways) {
      const worst = top(foe.moves.filter((m) => m.p >= opts.threshold).map((m) => {
        const how = ahead(m, way);
        const hit = how && e.damage(way.mon, me, m.id, field);
        return hit && hit.max >= 100 && !RECHARGE.has(hit.id) ? { ...hit, how } : null;
      }));
      if (worst) return worst;
    }
    return null;
  }

  // Why a rival usually opens, or null. My own games first, then what it carries.
  function opens(r, past, opts) {
    const seen = past.openers && past.openers[toID(r.name)];
    if (seen && seen.n >= MIN_GAMES) return seen.led / seen.n >= 0.5 ? `abrió ${seen.led} de ${seen.n}` : null;
    return OPENING_MOVES.find((id) => pOf(r, id) >= opts.threshold)
      || Object.keys({ ...WEATHER, ...TERRAIN }).find((id) => abilityP(r, (x) => x === id) >= opts.threshold) || null;
  }

  const canProtect = (me) => toID(me.item) !== 'assaultvest' && !VGC.CHOICE.has(toID(me.item))
    && me.moves.some((m) => VGC.PROTECT.has(toID(m)) && toID(m) !== 'endure');

  function cell(me, foe, rivals, j, e, opts, field) {
    // my Earthquake meets the terrain their team brings, in every comparison
    const at = (m) => (opts.grassy && VGC.GRASSY_HALVES.has(toID(m)) ? { ...field, terrain: 'Grassy' } : field);
    const mine = me.moves.map((m) => e.damage(me, foe, m, at(m))).filter(Boolean);
    const theirs = foe.moves.filter((m) => m.p >= opts.threshold).map((m) => e.damage(foe, me, m.id, field)).filter(Boolean);
    const p = redirector(me, rivals, j, opts);
    const counts = (x) => !RECHARGE.has(x.id);
    const reach = mine.filter(counts).map((x) => {
      const k = SPREAD.has(x.target) ? 1 : 1 - WEIGHTS.redirect * p;
      return { ...x, value: mid({ min: x.min * k, max: x.max * k }) };
    });
    const out = Math.max(0, ...reach.map((x) => x.value));
    const taken = top(theirs.filter(counts));
    const [a, b] = [speed(me), speed(foe)];
    const order = a === null || b === null || a === b ? 0 : a > b ? 1 : -1;
    const matters = out >= 0.5 || mid(taken) >= 0.5;
    const falls = fallsFirst(me, foe, e, opts, field);
    // down before acting, what I would have done is worth nothing
    const value = falls ? -1 - WEIGHTS.speed : out - mid(taken) + (matters ? order * WEIGHTS.speed : 0);
    return {
      best: top(mine), worst: top(theirs), taken, order, falls,
      known: Boolean(foe.stats && theirs.length),
      score: foe.stats ? value * (foe.inferred ? WEIGHTS.inferred : 1) : 0,
    };
  }

  function areaAttacks(mine, rivals, e, opts) {
    const out = [];
    rivals.forEach((r, j) => {
      const helper = rivals.find((x, k) => k !== j && pOf(x, 'helpinghand') >= opts.threshold);
      for (const m of r.moves.filter((x) => x.p >= NEAR)) {
        const info = e.moveOf(m.id);
        if (!info || info.category === 'Status' || !SPREAD.has(info.target) || RECHARGE.has(info.id)) continue;
        const hits = mine.map((me) => e.damage(r, me, m.id, { helpingHand: Boolean(helper) }));
        out.push({ rival: r.name, move: info.name, p: m.p, helper: helper ? helper.name : null, hits, falls: hits.map((h) => Boolean(h && h.max >= 100)) });
      }
    });
    return out;
  }

  // Which of mine each of my area attacks would hit hard, as [from][to] = { move, mult }.
  function friendlyFire(mine, e) {
    return mine.map((me) => mine.map((ally) => {
      if (ally === me || toID(ally.ability) === 'telepathy') return null;
      let worst = null;
      for (const id of me.moves) {
        const info = e.moveOf(id);
        if (!info || info.target !== 'allAdjacent' || info.category === 'Status') continue;
        const type = VGC.moveType(id, info.type, { species: me.forme, types: me.types, ability: me.ability, item: me.item }).type;
        const mult = e.effectiveness(type, ally);
        if (mult >= 2 && (!worst || mult > worst.mult)) worst = { move: info.name, mult };
      }
      return worst;
    }));
  }

  // { penalty, fallen } of a group against the area attacks: each Pokémon pays
  // once, for the attack that costs it the most.
  function areaPenalty(group, attacks) {
    const cost = new Map();
    for (const a of attacks) {
      const down = group.filter((i) => a.falls[i]);
      const each = down.length > 1 ? WEIGHTS.areaShared : WEIGHTS.area;
      for (const i of down) cost.set(i, Math.max(cost.get(i) || 0, each));
    }
    return sum([...cost.values()]);
  }

  const pairs = (list) => list.flatMap((a, i) => list.slice(i + 1).map((b) => [a, b]));
  function combos(n, k, from = 0) {
    if (k === 0) return [[]];
    const out = [];
    for (let i = from; i <= n - k; i += 1) for (const rest of combos(n, k - 1, i + 1)) out.push([i, ...rest]);
    return out;
  }

  function commander(mine, rivals, e) {
    const has = (id) => rivals.some((r) => toID(r.name.split('-')[0]) === id);
    if (!has('tatsugiri') || !has('dondozo')) return null;
    const dondozo = rivals.find((r) => toID(r.name) === 'dondozo');
    const hits = [];
    for (const me of mine) {
      for (const id of me.moves) {
        const info = e.moveOf(id);
        if (!info || info.category === 'Status' || !info.basePower) continue;
        const type = VGC.moveType(id, info.type, { species: me.forme, types: me.types, ability: me.ability, item: me.item }).type;
        const mult = e.effectiveness(type, dondozo);
        if (mult > 1) hits.push({ name: me.name, move: info.name, mult, category: info.category });
      }
    }
    return { hits: hits.sort((a, b) => (a.category === 'Special' ? 0 : 1) - (b.category === 'Special' ? 0 : 1)) };
  }

  // input: { mine: [raw], rivals: [raw], history, threshold }
  function advise(input, calc) {
    const e = engine(calc);
    const opts = { threshold: input.threshold ?? LIKELY };
    const mine = input.mine.map((m) => myMon(m, e));
    const rivals = input.rivals.map((r) => rivalMon(r, e));
    opts.grassy = rivals.some((r) => abilityP(r, (id) => id === 'grassysurge') >= NEAR);
    opts.psychic = rivals.some((r) => abilityP(r, (id) => id === 'psychicsurge') >= NEAR);
    opts.tailwind = (rivals.filter((r) => pOf(r, 'tailwind') >= opts.threshold).sort((a, b) => pOf(b, 'tailwind') - pOf(a, 'tailwind'))[0] || {}).name || null;
    const past = input.history || { mons: {}, leads: {} };
    const openers = rivals.map((r) => opens(r, past, opts));
    const table = (field) => mine.map((me) => rivals.map((r, j) => cell(me, r, rivals, j, e, opts, field)));
    const matrix = table();
    const mean = (row) => sum(row.map((c) => c.score)) / (row.length || 1);
    const areas = areaAttacks(mine, rivals, e, opts);
    const fire = friendlyFire(mine, e);

    const setter = (abilities) => {
      for (const r of rivals) for (const id of Object.keys(abilities)) if (abilityP(r, (x) => x === id) >= NEAR) return { name: r.name, effect: abilities[id], id };
      return null;
    };
    const weather = setter(WEATHER);
    const terrain = setter(TERRAIN);
    const field = weather || terrain ? { weather: weather && weather.effect, terrain: terrain && terrain.effect } : null;
    const under = field && table({ weather: field.weather || undefined, terrain: field.terrain || undefined });
    const shift = mine.map((_, i) => (under ? WEIGHTS.field * (mean(under[i]) - mean(matrix[i])) : 0));
    const priority = mine.map((me) => me.moves.map(e.moveOf).find((m) => m && m.priority > 0 && m.category !== 'Status') || null);
    const blocked = (i) => Boolean(terrain && terrain.effect === 'Psychic' && priority[i]);
    const fakeOuters = rivals.filter((r) => pOf(r, 'fakeout') >= opts.threshold);
    const setup = mine.map((me) => me.moves.find((m) => VGC.SETUP.has(toID(m))) || null);

    const fours = combos(mine.length, Math.min(4, mine.length)).map((set) => {
      const parts = {
        base: sum(set.map((i) => mean(matrix[i]))),
        cover: WEIGHTS.cover * sum(rivals.map((_, j) => Math.max(...set.map((i) => matrix[i][j].score)))),
        field: sum(set.map((i) => shift[i])),
        area: -areaPenalty(set, areas),
        allyHit: -WEIGHTS.allyHit * sum(set.map((i) => set.filter((k) => fire[i][k]).length)),
        blocked: -WEIGHTS.blocked * set.filter(blocked).length,
      };
      return { set, parts, score: sum(Object.values(parts)) };
    }).sort((a, b) => b.score - a.score);

    // each lead pays once, for the likely opener that costs it the most
    const dangers = mine.map((_, i) => rivals
      .map((r, j) => ({ j, hit: matrix[i][j].falls, k: r.inferred ? WEIGHTS.inferred : 1 }))
      .filter((x) => x.hit && openers[x.j])
      .sort((a, b) => b.k - a.k || b.hit.max - a.hit.max)[0] || null);
    const bare = mine.map((me) => !canProtect(me));
    const leadsOf = (set) => pairs(set)
      .filter(([a, b]) => !fire[a][b] && !fire[b][a])
      .map((set2) => {
        const parts = {
          average: sum(set2.map((i) => mean(matrix[i]))),
          field: sum(set2.map((i) => shift[i])),
          blocked: -WEIGHTS.blocked * set2.filter(blocked).length,
          fakeOut: -WEIGHTS.fakeOut * set2.filter((i) => setup[i] && fakeOuters.length).length,
          area: -areaPenalty(set2, areas),
          falls: -WEIGHTS.leadFalls * sum(set2.map((i) => (dangers[i] ? dangers[i].k : 0))),
          bare: -WEIGHTS.leadBare * sum(set2.map((i) => (dangers[i] && bare[i] ? dangers[i].k : 0))),
        };
        return { set: set2, parts, score: sum(Object.values(parts)) };
      })
      .sort((a, b) => b.score - a.score);

    const name = (i) => mine[i].name;
    const answers = (group, j) => group.filter((i) => matrix[i][j].score >= ANSWER).map(name);

    // the cells that carry the choice, one per Pokémon and per rival
    function strong(set, n) {
      const cells = set.flatMap((i) => rivals.map((r, j) => ({ i, j, c: matrix[i][j] }))).filter((x) => x.c.best && x.c.score > 0 && x.c.known);
      const out = [];
      for (const x of cells.sort((a, b) => b.c.score - a.c.score)) {
        if (out.length < n && !out.some((y) => y.i === x.i || y.j === x.j)) out.push(x);
      }
      return out.map(({ i, j, c }) => {
        const taken = c.taken ? `; recibe ${pct(c.taken)} de ${c.taken.move}` : '';
        return `${name(i)}: ${c.best.move} ${pct(c.best)} a ${rivals[j].name}${taken}`;
      });
    }

    function areaNotes(set) {
      return areas.filter((a) => set.some((i) => a.falls[i])).map((a) => {
        const down = set.filter((i) => a.falls[i]).map((i) => `${pct(a.hits[i])} a ${name(i)}`);
        return `${a.move} de ${a.rival}${a.helper ? ` con Helping Hand de ${a.helper}` : ''}: ${down.join(' y ')}`;
      });
    }

    const rounded = (parts) => Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v * 100) / 100 || 0]));

    function fourOut(f) {
      const fires = f.set.flatMap((i) => f.set.filter((k) => fire[i][k]).map((k) => `${fire[i][k].move} de ${name(i)} golpea a ${name(k)} x${fire[i][k].mult}`));
      const stops = f.set.filter(blocked).map((i) => `${priority[i].name} de ${name(i)}: no sirve contra objetivos en el suelo con Psychic Terrain de ${terrain.name}`);
      return {
        names: f.set.map(name),
        score: Math.round(f.score * 100) / 100,
        parts: rounded(f.parts),
        reasons: strong(f.set, 3),
        warnings: [...areaNotes(f.set), ...fires, ...stops].slice(0, 4),
      };
    }

    function leadOut(l) {
      const first = rivals.filter((_, j) => l.set.every((i) => matrix[i][j].order > 0)).map((r) => r.name);
      const worst = areas.map((a) => ({ a, max: Math.max(...l.set.map((i) => (a.hits[i] ? a.hits[i].max : 0))) })).sort((x, y) => y.max - x.max)[0];
      const fo = l.set.filter((i) => setup[i] && fakeOuters.length).map((i) => `${name(i)} con setup frente a Fake Out de ${fakeOuters.map((r) => r.name).join(', ')}`);
      const risks = l.set.filter((i) => dangers[i]).map((i) => {
        const { j, hit } = dangers[i];
        return `${name(i)} cae antes de actuar: ${hit.move} de ${rivals[j].name} ${pct(hit)}, ${hit.how}${bare[i] ? '; sin Protect' : ''}`;
      });
      const key = l.set.map((i) => toID(name(i))).sort().join('+');
      return {
        names: l.set.map(name),
        score: Math.round(l.score * 100) / 100,
        parts: rounded(l.parts),
        reasons: [
          ...strong(l.set, 2),
          ...(worst ? [`${worst.a.move} de ${worst.a.rival}${worst.a.helper ? ' con Helping Hand' : ''}: ${l.set.filter((i) => worst.a.hits[i]).map((i) => `${pct(worst.a.hits[i])} a ${name(i)}`).join(', ')}`] : []),
          ...(first.length ? [`Los dos actúan antes que ${first.join(', ')}`] : []),
        ].slice(0, 3),
        warnings: [...risks, ...fo],
        record: (past.leads && past.leads[key]) || { w: 0, l: 0, t: 0, n: 0 },
        versus: rivals.map((r) => ({ rival: r.name, ...((past.leadVs && past.leadVs[`${key}|${toID(r.name)}`]) || { n: 0 }) })).filter((x) => x.n),
      };
    }

    const [main, second] = fours;
    const six = mine.map((_, i) => i);
    return {
      four: fourOut(main),
      second: second ? fourOut(second) : null,
      ranking: fours.map((f) => ({ names: f.set.map(name), score: Math.round(f.score * 100) / 100, parts: fourOut(f).parts })),
      leads: leadsOf(main.set).slice(0, 2).map(leadOut),
      leadRanking: leadsOf(main.set).map((l) => ({ names: l.set.map(name), score: Math.round(l.score * 100) / 100, parts: rounded(l.parts) })),
      openers: rivals.map((r, j) => ({ rival: r.name, why: openers[j] })).filter((x) => x.why),
      threats: {
        team: rivals.filter((r, j) => r.stats && !answers(six, j).length).map((r) => r.name),
        four: rivals.filter((r, j) => r.stats && !answers(main.set, j).length).map((r) => r.name),
        single: rivals.map((r, j) => ({ rival: r.name, by: answers(main.set, j) })).filter((x) => x.by.length === 1).map((x) => ({ rival: x.rival, by: x.by[0] })),
      },
      field: [weather, terrain].filter(Boolean),
      commander: commander(mine, rivals, e),
      areas: areas.map(({ rival, move, p, helper, hits, falls }) => ({ rival, move, p, helper, hits: hits.map((h, i) => ({ name: name(i), min: h && h.min, max: h && h.max, falls: falls[i] })) })),
      matrix: mine.map((me, i) => ({
        name: me.name, forme: me.forme, speed: speed(me),
        cells: rivals.map((r, j) => {
          const c = matrix[i][j];
          const brief = (x) => x && { move: x.move, min: x.min, max: x.max, counted: !RECHARGE.has(x.id) };
          return { best: brief(c.best), worst: brief(c.worst), order: c.order, falls: c.falls && { move: c.falls.move, min: c.falls.min, max: c.falls.max, how: c.falls.how }, score: Math.round(c.score * 100) / 100 };
        }),
      })),
      rivals: rivals.map((r) => ({ name: r.name, forme: r.forme, source: r.source, inferred: Boolean(r.inferred), speed: speed(r), known: Boolean(r.stats) })),
      history: mine.map((me) => ({
        name: me.name,
        versus: rivals.map((r) => ({ rival: r.name, ...((past.mons && past.mons[`${toID(me.name)}|${toID(r.name)}`]) || { n: 0 }) })).filter((x) => x.n),
      })).filter((x) => x.versus.length),
      approximate: [...new Set([...mine, ...rivals].map((m) => m.ability).filter((a) => !e.modeled(a)))],
    };
  }

  const SKY = { sunnyday: 'Sun', desolateland: 'Harsh Sunshine', raindance: 'Rain', primordialsea: 'Heavy Rain', sandstorm: 'Sand', snowscape: 'Snow', snow: 'Snow' };
  const GROUND = { grassyterrain: 'Grassy', psychicterrain: 'Psychic', electricterrain: 'Electric', mistyterrain: 'Misty' };

  // The best roll of one of mine on each rival on the field, right now:
  // [{ name, max }]. Null when any number is missing, so nothing is claimed.
  // input: { me: { species, stats, ability, item, moves, mega, boosts, status },
  //   ally, foes: [{ name, forme, ability, item, spread, boosts, status }], weather, terrain }
  function reach(input, calc) {
    const e = engine(calc);
    const base = e.speciesOf(input.me.species);
    if (!base || !input.foes.length) return null;
    const me = input.me.mega ? myMon(input.me, e) : { ...input.me, forme: input.me.species, types: [...base.types] };
    const attacks = input.me.moves.filter((id) => (e.moveOf(id) || {}).category !== 'Status');
    if (!attacks.length) return null;
    const field = { weather: SKY[toID(input.weather)], terrain: GROUND[toID(input.terrain)] };
    const alone = input.foes.length === 1;
    const out = [];
    for (const raw of input.foes) {
      const foe = rivalMon(raw, e);
      const all = attacks.map((id) => e.damage(me, foe, id, field));
      if (all.some((x) => !x)) return null;
      // the calculator always takes the area reduction in doubles
      const whole = (x) => alone && (x.target === 'allAdjacentFoes' || (x.target === 'allAdjacent' && !input.ally));
      out.push({ name: raw.name, max: Math.max(...all.map((x) => (whole(x) ? (x.max * 4) / 3 : x.max))) });
    }
    return out;
  }

  // The likely set of a rival from the same sources as the panel. `entry` fields
  // come from the background: usage of the base and its Megas, history, STAB.
  function rivalSet({ name, usageName, ots }, entry, { historyK, usageLabel } = {}) {
    const all = [entry.usage, ...(entry.megas || [])].filter(Boolean);
    const byStone = ots && ots.item && (entry.megas || []).find((m) => m.items && m.items[0] && toID(m.items[0].name) === toID(ots.item));
    const chosen = ots && ots.item ? byStone || entry.usage || null : all.sort((a, b) => (b.n || 1) - (a.n || 1))[0] || null;
    const isMega = Boolean(chosen && chosen !== entry.usage);
    const est = VGC.estimate({
      known: { moves: [], item: null, ability: null, ots },
      usage: chosen, history: entry.history, stab: entry.stab, historyK, usageLabel,
    });
    // without any public data nor history, STAB attacks stand in, and it is told
    const inferred = !chosen && !ots && !(entry.history && entry.history.n);
    const moves = est.moves.length ? est.moves : (entry.stab || []).map((m) => ({ id: toID(m.name), p: m.pct / 100 }));
    const abilities = isMega ? (chosen.abilities || []).map((a) => ({ id: toID(a.name), p: a.pct / 100 })) : est.abilities;
    const first = (list) => (list[0] ? list[0].name || list[0].id : null);
    return {
      name, usageName, inferred,
      forme: isMega ? chosen.name : name,
      source: est.moves.length ? est.source : inferred && moves.length ? 'STAB inferido' : est.source,
      moves: moves.map((m) => ({ id: m.id, p: m.p })),
      abilities: abilities.map((a) => ({ id: a.id, p: a.p })),
      ability: first(abilities),
      item: first(est.items),
      items: (isMega ? [] : est.items).map((x) => ({ id: x.id, p: x.p })),
      spread: est.spreads[0] ? { nature: est.spreads[0].nature, sp: est.spreads[0].sp } : null,
    };
  }

  // My record per Pokémon and per lead against each species the rival brought.
  function pastRecords(records) {
    const out = { mons: {}, leads: {}, leadVs: {}, openers: {} };
    const add = (table, key, result) => {
      const r = (table[key] = table[key] || { w: 0, l: 0, t: 0, n: 0 });
      r[{ win: 'w', loss: 'l' }[result] || 't'] += 1;
      r.n += 1;
    };
    for (const r of records) {
      const lead = r.myLead || leadOf(r);
      const key = lead.map(toID).sort().join('+');
      if (lead.length === 2) add(out.leads, key, r.result);
      const opened = (r.rivalLead || leadOf(r, r.mySide === 'p1' ? 'p2' : 'p1')).map(toID);
      for (const foe of r.rivalFour || []) {
        if (opened.length === 2) {
          const seen = (out.openers[toID(foe)] = out.openers[toID(foe)] || { led: 0, n: 0 });
          seen.n += 1;
          if (opened.includes(toID(foe))) seen.led += 1;
        }
        for (const m of r.myFour || []) add(out.mons, `${toID(m)}|${toID(foe)}`, r.result);
        if (lead.length === 2) add(out.leadVs, `${key}|${toID(foe)}`, r.result);
      }
    }
    return out;
  }

  // The two a side sent first, mine by default, from the log.
  function leadOf(record, side = record.mySide) {
    const out = new Map();
    for (const line of String(record.log || '').split('\n')) {
      if (line.startsWith('|turn|')) break;
      const [, kind, actor, details] = line.split('|');
      const slot = (actor || '').slice(0, 3);
      if (kind === 'switch' && slot.startsWith(side) && !out.has(slot)) out.set(slot, details.split(',')[0]);
    }
    return [...out.values()];
  }

  // What was advised against what was chosen.
  function adviceOutcome(advice, myFour, lead) {
    const same = (a, b) => a && b && a.length === b.length && a.map(toID).sort().join() === b.map(toID).sort().join();
    return {
      ...advice,
      followedFour: same(advice.four, myFour) ? 'principal' : same(advice.second, myFour) ? 'segunda' : 'otra',
      followedLead: lead.length === 2 && (advice.leads || []).some((l) => same(l, lead)),
      chosenFour: myFour,
      chosenLead: lead,
    };
  }

  Object.assign(VGC, { advise, reach, rivalSet, pastRecords, leadOf, adviceOutcome, inferSpread, statsOf, ADVISOR_WEIGHTS: WEIGHTS });
})();
