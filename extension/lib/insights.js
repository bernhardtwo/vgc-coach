// What each of my attacks does right now: damage, KO chance, hits to KO, the best
// option, and who a Fake Out would cost the most. Pure functions over plain data
// and the calculator passed in; it only suggests.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID, engine, myMon, statsOf, SKY, GROUND } = VGC;

  const HITS = 4; // the last one stands for "4 or more"
  const SURE = 0.8;
  const THREAT = 0.3;
  const SHOWN = 0.05;
  const AREA = new Set(['allAdjacent', 'allAdjacentFoes']);
  const AIMED = new Set(['normal', 'any', 'adjacentFoe']);
  // damage that depends on what already happened this turn
  const UNKNOWN = new Set(['counter', 'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'superfang', 'naturesmadness', 'ruination', 'endeavor', 'finalgambit', 'fissure', 'guillotine', 'horndrill', 'sheercold', 'futuresight', 'doomdesire', 'beatup', 'fling', 'spitup']);
  const CHARGE = {
    electroshot: ['Rain', 'Heavy Rain'], solarbeam: ['Sun', 'Harsh Sunshine'], solarblade: ['Sun', 'Harsh Sunshine'],
    meteorbeam: [], skyattack: [], fly: [], dig: [], dive: [], bounce: [], phantomforce: [], shadowforce: [], freezeshock: [], iceburn: [], razorwind: [],
  };
  // my own stages after each hit, always
  const OWN = {
    overheat: { spa: -2 }, dracometeor: { spa: -2 }, leafstorm: { spa: -2 }, psychoboost: { spa: -2 }, fleurcannon: { spa: -2 }, makeitrain: { spa: -1 },
    superpower: { atk: -1 }, electroshot: { spa: 1 }, meteorbeam: { spa: 1 }, torchsong: { spa: 1 }, poweruppunch: { atk: 1 },
  };
  const RESIST = new Set(['occa', 'passho', 'wacan', 'rindo', 'yache', 'chople', 'kebia', 'shuca', 'coba', 'payapa', 'tanga', 'charti', 'kasib', 'haban', 'colbur', 'babiri', 'chilan', 'roseli'].map((n) => `${n}berry`));
  const MATTERS = new Set([...RESIST, 'assaultvest', 'eviolite', 'focussash', 'leftovers', 'sitrusberry', 'airballoon', 'ironball', 'ringtarget', 'utilityumbrella']);
  const BY_ITEM = new Set(['knockoff', 'poltergeist']);
  const BY_STAT = new Set(['foulplay', 'gyroball', 'electroball']);
  const WEATHER_ABILITY = { drought: 'Sun', orichalcumpulse: 'Sun', drizzle: 'Rain', sandstream: 'Sand', snowwarning: 'Snow' };
  const NO_FLINCH = new Set(['innerfocus', 'shielddust']);
  const NO_PRIORITY = new Set(['armortail', 'queenlymajesty', 'dazzling']);

  const clamp = (n) => Math.max(-6, Math.min(6, n));

  // My Pokémon after n hits with that move.
  function afterHits(me, id, n) {
    const own = OWN[id];
    if (!own || !n) return me;
    const ability = toID(me.ability);
    const k = ability === 'contrary' ? -1 : ability === 'simple' ? 2 : 1;
    const boosts = { ...me.boosts };
    for (let i = 0; i < n; i += 1) for (const [stat, v] of Object.entries(own)) boosts[stat] = clamp((boosts[stat] || 0) + v * k);
    return { ...me, boosts, preparing: null };
  }

  // Chance to be down after each hit. `rolls[n]` are the sixteen of hit n.
  // heal: { max, leftovers, sitrus, grassy } with grassy the turns it lasts.
  function koChances(hp, rolls, { save = false, heal = {} } = {}) {
    const out = [];
    let down = 0;
    let alive = new Map([[hp * 2, 1]]); // twice the HP, plus one once the berry is gone
    const max = heal.max || hp;
    const odds = new Map();
    for (let n = 0; n < HITS; n += 1) {
      if (!odds.has(rolls[n])) {
        const each = new Map();
        for (const d of rolls[n]) each.set(d, (each.get(d) || 0) + 1 / 16);
        odds.set(rolls[n], each);
      }
      const next = new Map();
      for (const [key, p] of alive) {
        for (const [d, q] of odds.get(rolls[n])) {
          let left = (key >> 1) - d;
          let ate = key & 1;
          if (left <= 0 && save && n === 0) left = 1;
          if (left <= 0) {
            down += p * q;
            continue;
          }
          if (heal.sitrus && !ate && left <= max / 2) {
            left = Math.min(max, left + Math.floor(max / 4));
            ate = 1;
          }
          if (heal.grassy > n) left = Math.min(max, left + Math.floor(max / 16));
          if (heal.leftovers) left = Math.min(max, left + Math.floor(max / 16));
          next.set(left * 2 + ate, (next.get(left * 2 + ate) || 0) + p * q);
        }
      }
      alive = next;
      out.push(Math.min(1, down));
    }
    return out;
  }

  // Equal hypotheses for that move together.
  function grouped(hyps, id) {
    const out = new Map();
    for (const h of hyps) {
      const item = BY_ITEM.has(id) || MATTERS.has(toID(h.item)) ? toID(h.item) : '';
      const key = JSON.stringify([BY_STAT.has(id) ? h.stats : [h.stats.hp, h.stats.def, h.stats.spd], item, toID(h.ability)]);
      const row = out.get(key);
      if (row) row.w += h.w;
      else out.set(key, { ...h, item, w: h.w });
    }
    return [...out.values()];
  }

  // { lo, hi, exp, ko } of one move on weighted hypotheses; percent of current HP.
  // lo and hi hold the central 90% when there is more than one hypothesis.
  function outcome(e, me, hyps, id, now) {
    const spread = new Map();
    const ko = Array(HITS).fill(0);
    const rows = grouped(hyps, id);
    for (const h of rows) {
      const max = h.stats.hp;
      const hp = h.hp || Math.max(1, Math.min(max, Math.ceil((max * h.hpPct) / 100)));
      const item = toID(h.item);
      const ability = toID(h.ability);
      const hit = (n) => e.rolls(afterHits(me, id, n), n && (RESIST.has(item) || id === 'knockoff') ? { ...h, item: null } : h, id, { ...now, hp: n && ability === 'multiscale' ? Math.max(1, hp - 1) : hp });
      const first = hit(0);
      if (!first) return null;
      const changes = OWN[id] || RESIST.has(item) || id === 'knockoff' || (ability === 'multiscale' && hp === max);
      const rolls = [first];
      for (let n = 1; n < HITS; n += 1) rolls.push(OWN[id] ? hit(n) : n === 1 && changes ? hit(1) : rolls[n - 1]);
      for (const d of first) spread.set((d / hp) * 100, (spread.get((d / hp) * 100) || 0) + h.w / 16);
      const kept = id !== 'knockoff';
      const heal = {
        max,
        leftovers: kept && item === 'leftovers' && now.heals.has('leftovers'),
        sitrus: kept && item === 'sitrusberry' && now.heals.has('sitrusberry'),
        grassy: now.terrain === 'Grassy' && VGC.grounded({ types: h.types, ability: h.ability, item }) ? now.terrainTurns || 0 : 0,
      };
      const save = hp === max && !now.multihit && (item === 'focussash' || (ability === 'sturdy' && !['moldbreaker', 'teravolt', 'turboblaze'].includes(toID(me.ability))));
      koChances(hp, rolls, { save, heal }).forEach((p, n) => (ko[n] += p * h.w));
    }
    const sorted = [...spread].sort((a, b) => a[0] - b[0]);
    const at = (share) => {
      let mass = 0;
      for (const [value, p] of sorted) {
        mass += p;
        if (mass >= share - 1e-9) return value;
      }
      return sorted[sorted.length - 1][0];
    };
    const many = rows.length > 1;
    return {
      lo: many ? at(0.05) : sorted[0][0], hi: many ? at(0.95) : sorted[sorted.length - 1][0],
      exp: sorted.reduce((s, [value, p]) => s + value * p, 0), ko: ko.map((p) => Math.min(1, p)),
    };
  }

  // Without public spreads: the bulkiest and the frailest it can be.
  function bounds(e, me, foe, id, now) {
    const base = e.speciesOf(foe.forme).baseStats;
    const info = e.moveOf(id);
    const special = info.category === 'Special' && !['psyshock', 'psystrike', 'secretsword'].includes(info.id);
    const [stat, up, down] = special ? ['spd', 'Calm', 'Naughty'] : ['def', 'Bold', 'Hasty'];
    const abilities = foe.abilities.length ? foe.abilities.map((a) => a.id) : [null];
    const all = [[0, down], [32, up]].flatMap(([n, nature]) => abilities.map((ability) => outcome(e, me, [{
      ...foe, ability, w: 1, stats: statsOf(base, { hp: n, [stat]: n }, nature),
    }], id, now)));
    if (all.some((x) => !x)) return null;
    const value = (x) => x.exp + x.ko.reduce((a, b) => a + b, 0);
    all.sort((a, b) => value(a) - value(b));
    const [hard, soft] = [all[0], all[all.length - 1]];
    return { lo: hard.lo, hi: soft.hi, exp: (hard.lo + soft.hi) / 2, ko: hard.ko, best: soft.ko };
  }

  // Weighted sets of a rival, or [] without spreads. foe: { forme, types, hpPct,
  // boosts, status, spreads: [{ nature, sp, p }], items: [{ id, p }], abilities: [{ id, p }] }
  function hypotheses(e, foe) {
    const base = e.speciesOf(foe.forme);
    if (!base || !foe.spreads.length) return [];
    const unknown = [{ id: null, p: 1 }];
    const list = (rows) => (rows.some((r) => r.p >= 0.01) ? rows.filter((r) => r.p >= 0.01) : unknown);
    const out = [];
    for (const s of foe.spreads) {
      const stats = statsOf(base.baseStats, s.sp, s.nature);
      for (const i of list(foe.items)) for (const a of list(foe.abilities)) out.push({ ...foe, stats, item: i.id, ability: a.id, w: s.p * i.p * a.p });
    }
    const total = out.reduce((s, h) => s + h.w, 0);
    for (const h of out) h.w = total ? h.w / total : 0;
    return out;
  }

  // Items that heal between hits count only when certain or very likely.
  const healsOf = (items) => new Set(items.filter((i) => i.p >= SURE).map((i) => i.id));

  // Accuracy in percent: the move, the weather, and both stages.
  function accuracyOf(move, me, foe, weather) {
    if (move.accuracy === true || !move.accuracy || toID(me.ability) === 'noguard') return 100;
    let acc = move.accuracy;
    const [rain, sun] = [/Rain/.test(weather || ''), /Sun/.test(weather || '')];
    if (['hurricane', 'thunder', 'bleakwindstorm', 'wildboltstorm', 'sandsearstorm'].includes(move.id) && rain) return 100;
    if (['hurricane', 'thunder'].includes(move.id) && sun) acc = 50;
    if (move.id === 'blizzard' && weather === 'Snow') return 100;
    const stage = clamp(((me.boosts || {}).accuracy || 0) - ((foe.boosts || {}).evasion || 0));
    acc *= stage >= 0 ? (3 + stage) / 3 : 3 / (3 - stage);
    if (toID(me.ability) === 'compoundeyes') acc *= 1.3;
    if (toID(me.item) === 'widelens') acc *= 1.1;
    return Math.min(100, Math.round(acc));
  }

  // "OHKO 31%": the fewest hits with a real chance, and that chance.
  function hitsToKO(ko) {
    const n = ko.findIndex((p) => p >= SHOWN);
    return n < 0 || n === HITS - 1 ? { n: HITS, p: null } : { n: n + 1, p: ko[n] };
  }

  const charges = (id, me, weather) => Boolean(CHARGE[id]) && me.preparing !== id && toID(me.item) !== 'powerherb' && !CHARGE[id].includes(weather);

  function redirectorOf(me, move, foe, foes) {
    if (!AIMED.has(move.target) || move.id === 'snipeshot' || ['stalwart', 'propellertail'].includes(toID(me.ability))) return null;
    const powder = (me.types || []).includes('Grass') || toID(me.ability) === 'overcoat' || toID(me.item) === 'safetygoggles';
    return foes.find((x) => x !== foe && !x.inside && ((x.followme || 0) >= SURE || (!powder && (x.ragepowder || 0) >= SURE))) || null;
  }

  // One of mine against the field.
  function forMon(e, me, ally, foes, hyps, env) {
    const moves = me.moves.map((move) => {
      const info = e.moveOf(move.id);
      if (!info || info.category === 'Status' || UNKNOWN.has(info.id)) return null;
      const area = AREA.has(move.target);
      const hitsAlly = move.target === 'allAdjacent' && Boolean(ally);
      const whole = area && foes.length + (hitsAlly ? 1 : 0) === 1;
      const charge = charges(move.id, me, env.weather);
      const out = { id: move.id, area, charge, usable: !move.disabled && !charge, targets: [], ally: null };
      for (const foe of foes) {
        const acc = accuracyOf(move, me, foe, env.weather);
        const row = { loc: foe.loc, name: foe.name, acc, source: foe.source, state: null };
        const now = { ...env, whole, multihit: Boolean(info.multihit), screens: env.screens.foe, friendGuard: foes.some((x) => x !== foe && x.friendGuard), heals: healsOf(foe.items) };
        if (foe.inside) row.state = 'inside';
        else if ((move.blocked || []).includes(foe.loc)) row.state = 'blocked';
        else {
          const x = hyps.get(foe).length ? outcome(e, me, hyps.get(foe), move.id, now) : foe.known ? bounds(e, me, foe, move.id, now) : null;
          if (!x) row.state = 'unknown';
          else Object.assign(row, x, x.hi === 0 ? { state: 'immune' } : {});
        }
        const red = !area && redirectorOf(me, move, foe, foes);
        if (red && !row.state) Object.assign(row, { redirect: red.name });
        out.targets.push(row);
      }
      if (hitsAlly && toID(ally.ability) !== 'telepathy') {
        const now = { ...env, whole, screens: env.screens.mine, friendGuard: toID(me.ability) === 'friendguard', heals: new Set([toID(ally.item)]) };
        const x = outcome(e, me, [{ ...ally, w: 1 }], move.id, now);
        if (x && x.hi > 0) out.ally = { name: ally.name, lo: x.lo, hi: x.hi, exp: x.exp, ko: x.ko };
      }
      const value = (t) => ({ k: (t.acc / 100) * t.ko[0], d: (t.acc / 100) * Math.min(100, t.exp) });
      const legal = out.targets.filter((t) => !t.state && !t.redirect);
      if (area) {
        const sum = legal.map(value).reduce((a, b) => ({ k: a.k + b.k, d: a.d + b.d }), { k: 0, d: 0 });
        if (out.ally) {
          sum.k -= out.ally.ko[0];
          sum.d -= Math.min(100, out.ally.exp);
        }
        out.options = legal.length ? [{ loc: null, ...sum }] : [];
      } else out.options = legal.map((t) => ({ loc: t.loc, ...value(t) })).sort(order);
      out.best = out.options[0] || null;
      return out;
    }).filter(Boolean);
    const ranked = moves.filter((m) => m.usable && m.best).sort((a, b) => order(a.best, b.best));
    ranked.forEach((m, i) => (m.rank = i + 1));
    // nothing to gain: no star
    if (ranked[0] && ranked[0].best.d > 0) ranked[0].star = true;
    return moves;
  }

  // KO chance first, then damage; both weighted by accuracy.
  function order(a, b) {
    return Math.round(b.k * 100) - Math.round(a.k * 100) || b.d - a.d;
  }

  // Whether a Fake Out of that rival makes this one of mine lose its turn.
  function flinches(me, foe, mine, terrain) {
    const ability = toID(me.ability);
    const through = foe.abilities.some((a) => ['scrappy', 'mindseye'].includes(a.id) && a.p >= SURE);
    if ((me.types || []).includes('Ghost') && !through) return false;
    if (NO_FLINCH.has(ability) || toID(me.item) === 'covertcloak') return false;
    if (terrain === 'Psychic' && VGC.grounded(me)) return false;
    return !mine.some((m) => NO_PRIORITY.has(toID(m.ability)));
  }

  // The worst a rival does to one of mine: its likely attack most likely to KO.
  function worstHit(e, foe, rows, me, mine, foes, env) {
    let worst = null;
    for (const m of foe.moves) {
      const info = e.moveOf(m.id);
      if (!info || info.category === 'Status' || m.p < env.threshold || UNKNOWN.has(info.id) || charges(info.id, foe, env.weather)) continue;
      const whole = AREA.has(info.target) && mine.length + (info.target === 'allAdjacent' ? foes.length - 1 : 0) === 1;
      const now = { ...env, hp: me.hp, whole, screens: env.screens.mine };
      let p = 0;
      for (const h of rows) {
        const rolls = e.rolls(h, me, info.id, now);
        if (rolls) p += (h.w * rolls.filter((d) => d >= me.hp).length) / 16;
      }
      if (!worst || p > worst.p) worst = { p, move: info.name, foe: foe.name };
    }
    return worst && worst.p >= THREAT && !(toID(me.item) === 'focussash' && me.hp === me.stats.hp) ? worst : null;
  }

  // Who a Fake Out this turn would cost the most: my biggest threat, with why.
  function fakeOut(e, mine, foes, hyps, results, env) {
    const users = foes.filter((f) => !f.acted && !f.inside && f.fakeout >= env.threshold);
    if (!users.length) return null;
    const open = mine.map((me, i) => ({ me, moves: results[i], by: users.filter((f) => flinches(me, f, mine, env.terrain)) })).filter((x) => x.by.length);
    if (!open.length) return null;
    for (const x of open) {
      const star = x.moves.find((m) => m.star);
      x.value = star ? star.best : { k: 0, d: 0 };
      x.threat = star ? { move: star.id, name: (e.moveOf(star.id) || {}).name, ...threatOn(star) } : null;
      const partners = foes.filter((f) => !f.inside && users.some((u) => u !== f && x.by.includes(u)));
      const hits = partners.map((f) => worstHit(e, f, hyps.get(f), x.me, mine, foes, env)).filter(Boolean);
      x.falls = hits.sort((a, b) => b.p - a.p)[0] || null;
    }
    open.sort((a, b) => order(a.value, b.value) || (b.falls ? b.falls.p : 0) - (a.falls ? a.falls.p : 0));
    const { me, threat, falls, by } = open[0];
    const protect = me.moves.find((m) => VGC.PROTECT.has(m.id) && m.id !== 'endure' && !m.disabled);
    const seen = by.some((f) => f.fakeout === 1);
    return { slot: me.slot, name: me.name, by: by.map((f) => f.name), seen, threat, falls, protect: protect ? { id: protect.id, name: protect.name } : null };
  }

  // The target that makes the starred move a threat.
  function threatOn(move) {
    const open = move.targets.filter((t) => !t.state && !t.redirect && (move.best.loc === null || t.loc === move.best.loc));
    const t = [...open].sort((a, b) => b.ko[0] - a.ko[0] || b.exp - a.exp)[0];
    return { foe: t.name, lo: t.lo, hi: t.hi, ko: t.ko[0] };
  }

  // input: { mine: [{ slot, name, species, types, stats, hp, ability, item, boosts, status, preparing, abilityOn, mega,
  //   moves: [{ id, name, target, accuracy, disabled, blocked: [loc] }] }],
  // foes: [{ loc, name, forme, types, hpPct, boosts, status, abilities, items, spreads, moves, source, acted, inside, fakeout, followme, ragepowder, friendGuard }],
  // weather, terrain (protocol ids), terrainTurns, screens: { mine, foe }, threshold }
  function insights(input, calc) {
    const e = engine(calc);
    const env = { weather: SKY[toID(input.weather)], terrain: GROUND[toID(input.terrain)], terrainTurns: input.terrainTurns || 0, screens: input.screens || {}, threshold: input.threshold ?? 0.3 };
    const mine = input.mine.map((raw) => {
      const base = e.speciesOf(raw.species);
      if (!base) return null;
      const list = raw.moves.map((m) => m.id);
      const me = raw.mega ? { ...myMon({ ...raw, moves: list }, e), moves: raw.moves } : { ...raw, forme: raw.species };
      me.types = raw.mega && me.forme !== raw.species ? me.types : raw.types || [...base.types];
      if (raw.mega && WEATHER_ABILITY[toID(me.ability)] && !input.suppressed) env.weather = WEATHER_ABILITY[toID(me.ability)];
      return { ...me, name: raw.name };
    }).filter(Boolean);
    const foes = input.foes.map((f) => {
      const s = e.speciesOf(f.forme);
      return { ...f, known: Boolean(s), types: f.types || (s ? [...s.types] : []), item: f.items.some((i) => i.p >= SURE) ? f.items.find((i) => i.p >= SURE).id : null };
    });
    const hyps = new Map(foes.map((f) => [f, hypotheses(e, f)]));
    const results = mine.map((me) => forMon(e, me, mine.find((m) => m !== me) || null, foes, hyps, env));
    return { slots: mine.map((me, i) => ({ slot: me.slot, moves: results[i] })), fakeOut: input.turn === 0 ? null : fakeOut(e, mine, foes, hyps, results, env) };
  }

  Object.assign(VGC, { insights, koChances, hitsToKO, accuracyOf });
})();
