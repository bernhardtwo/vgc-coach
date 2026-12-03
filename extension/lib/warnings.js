// Reasons not to use one of my moves. Pure functions: no DOM, no battle object.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const LIKELY = 0.8; // an ability not confirmed is only told from here on
  const SINGLE = new Set(['normal', 'any', 'adjacentFoe']);
  const SPREAD = new Set(['allAdjacent', 'allAdjacentFoes']);
  const CHOICE = new Set(['choiceband', 'choicescarf', 'choicespecs']);
  const IGNORES_ABILITY = new Set(['moldbreaker', 'teravolt', 'turboblaze']);
  const REDIRECT = { followme: 'Follow Me', ragepowder: 'Rage Powder' };
  const PROTECT = new Set([
    'protect', 'detect', 'endure', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct',
  ]);
  const PHYSICAL_SETUP = new Set([
    'dragondance', 'swordsdance', 'bulkup', 'bellydrum', 'coil', 'curse', 'honeclaws', 'shiftgear', 'shellsmash',
    'victorydance', 'howl', 'workup', 'growth', 'tidyup', 'filletaway', 'clangoroussoul', 'noretreat',
  ]);
  const SETUP = new Set([
    ...PHYSICAL_SETUP, 'nastyplot', 'calmmind', 'quiverdance', 'tailglow', 'geomancy', 'cosmicpower', 'irondefense',
    'acidarmor', 'amnesia', 'cottonguard', 'takeheart',
  ]);

  // Setup that raises an attack; the defensive one is not judged by damage.
  const ATTACK_SETUP = new Set([
    ...PHYSICAL_SETUP, 'nastyplot', 'calmmind', 'quiverdance', 'tailglow', 'geomancy', 'takeheart',
  ]);
  const WEAK = 25; // percent of the rival's HP
  const GRASSY_HALVES = new Set(['earthquake', 'bulldoze', 'magnitude']);
  const WEATHER_HALVES = {
    raindance: { type: 'Fire', text: `La lluvia reduce a la mitad el ${VGC.typeName('Fire')}` },
    sunnyday: { type: 'Water', text: `El sol reduce a la mitad el ${VGC.typeName('Water')}` },
  };

  const pct = (p) => `${Math.round(p * 100)}%`;
  const red = (text) => ({ level: 'red', text });
  const amber = (text) => ({ level: 'amber', text });

  // The ability of that group a Pokémon has for sure or very likely, else null.
  function abilityIn(mon, ids) {
    const rows = (mon.abilities || []).filter((a) => ids(a.id || toID(a.name)));
    const sure = rows.find((a) => a.confirmed);
    if (sure) return { name: sure.name, p: 1, confirmed: true };
    const p = rows.reduce((s, a) => s + a.p, 0);
    return p >= LIKELY ? { name: rows[0].name, p, confirmed: false } : null;
  }

  // Red when the ability is certain, amber with its share when it is only likely.
  const byAbility = (hit, text) => (hit.confirmed ? red(text(hit.name)) : amber(text(`${hit.name} ${pct(hit.p)}`)));

  const hits = (move) => move.category !== 'Status';
  const ability = (me) => toID(me.ability);

  function priorityOf(me, move) {
    let p = move.priority || 0;
    if (ability(me) === 'prankster' && !hits(move)) p += 1;
    if (ability(me) === 'galewings' && move.type === 'Flying' && me.hpPct === 100) p += 1;
    return p;
  }

  // Chance that the terrain reaches that Pokémon.
  function groundedP(foe) {
    if (!VGC.grounded({ types: foe.types, item: foe.item })) return 0;
    const floats = (foe.abilities || []).filter((a) => (a.id || toID(a.name)) === 'levitate');
    return 1 - (floats.some((a) => a.confirmed) ? 1 : floats.reduce((s, a) => s + a.p, 0));
  }

  function psychicTerrain({ me, move, foe, field }) {
    if (toID(field.terrain) !== 'psychicterrain' || priorityOf(me, move) <= 0) return null;
    const text = 'Psychic Terrain: la prioridad falla contra objetivos en el suelo';
    const p = groundedP(foe);
    if (p === 1) return red(text);
    return p >= LIKELY ? amber(`${text} (en el suelo ${pct(p)})`) : null;
  }

  // Multiplier by types alone, with the exceptions I can know.
  function typeMultiplier({ me, move, foe, chart }) {
    const known = foe.types.filter((t) => {
      if (move.type === 'Ground' && t === 'Flying') return !(toID(foe.item) === 'ironball' || move.id === 'thousandarrows');
      if (['Normal', 'Fighting'].includes(move.type) && t === 'Ghost') return !['scrappy', 'mindseye'].includes(ability(me));
      return true;
    });
    return VGC.effectiveness(move.id, move.type, known, chart);
  }

  function typeImmunity(ctx) {
    const { move, foe } = ctx;
    if (!hits(move) || toID(foe.item) === 'ringtarget' || typeMultiplier(ctx) !== 0) return null;
    return red(`${foe.types.map(VGC.typeName).join('/')}: inmune a ${VGC.typeName(move.type)}`);
  }

  function abilityImmunity({ me, move, foe, partner }) {
    if (IGNORES_ABILITY.has(ability(me)) || (!hits(move) && move.id !== 'willowisp')) return null;
    const blocks = (id) => {
      if (VGC.ABILITY_IMMUNITY[id] !== move.type) return false;
      return !(['levitate'].includes(id) && (move.id === 'thousandarrows' || toID(foe.item) === 'ironball'));
    };
    const own = abilityIn(foe, blocks);
    if (own) return byAbility(own, (name) => `${name}: inmune a ${VGC.typeName(move.type)}`);
    // the partner draws the move in and absorbs it
    const rod = partner && SINGLE.has(move.target) && abilityIn(partner, (id) => ['lightningrod', 'stormdrain'].includes(id) && blocks(id));
    return rod ? byAbility(rod, (name) => `${name} de ${partner.name}: absorbe el ataque`) : null;
  }

  function willOWisp({ move, foe }) {
    if (move.id !== 'willowisp') return null;
    if (foe.types.includes('Fire')) return red(`${VGC.typeName('Fire')}: no se quema`);
    return foe.status ? red(`Ya tiene estado (${foe.status.toUpperCase()})`) : null;
  }

  function powderImmunity({ move, foe }) {
    if (move.id !== 'ragepowder') return null;
    if (foe.types.includes('Grass')) return red(`${VGC.typeName('Grass')}: Rage Powder no le afecta`);
    if (toID(foe.item) === 'safetygoggles') return red('Safety Goggles: Rage Powder no le afecta');
    const coat = abilityIn(foe, (id) => id === 'overcoat');
    return coat ? byAbility(coat, (name) => `${name}: Rage Powder no le afecta`) : null;
  }

  // My attack on this rival would go to its partner instead.
  function redirected({ me, move, partner, threshold }) {
    if (!partner || !hits(move) || !SINGLE.has(move.target) || move.id === 'snipeshot') return null;
    if (['stalwart', 'propellertail'].includes(ability(me))) return null;
    const immune = me.types.includes('Grass') || ability(me) === 'overcoat' || toID(me.item) === 'safetygoggles';
    const rows = (partner.moves || []).filter((m) => REDIRECT[m.id] && !(m.id === 'ragepowder' && immune));
    const best = rows.sort((a, b) => b.p - a.p)[0];
    if (!best || (!best.confirmed && best.p < threshold)) return null;
    const name = REDIRECT[best.id];
    return amber(`${best.confirmed ? name : `${name} probable (${pct(best.p)})`}: el ataque irá a ${partner.name}`);
  }

  // Earthquake on the ground under Grassy Terrain, and my Ground attack that
  // does more to one target, if there is one I can choose.
  function grassyTerrain({ me, ally, foes, move, foe, field }) {
    if (toID(field.terrain) !== 'grassyterrain' || !GRASSY_HALVES.has(move.id)) return null;
    const p = groundedP(foe);
    if (p < LIKELY) return null;
    const many = foes.length + (ally ? 1 : 0) > 1;
    const power = (m, half) => (m.basePower || 0) * (SPREAD.has(m.target) && many ? 0.75 : 1) * (half ? 0.5 : 1);
    const better = (me.moves || [])
      .filter((m) => m.type === 'Ground' && m.category === move.category && !m.disabled && !GRASSY_HALVES.has(m.id) && power(m) > power(move, true))
      .sort((a, b) => power(b) - power(a))[0];
    return amber(`Grassy Terrain reduce a la mitad ${move.name}${better ? `; ${better.name} hace más` : ''}${p < 1 ? ` (en el suelo ${pct(p)})` : ''}`);
  }

  // field.weather comes empty when Cloud Nine or Air Lock is on the field.
  function weatherHalves({ me, move, foe, field }) {
    const rule = WEATHER_HALVES[toID(field.weather)];
    if (!rule || !hits(move) || move.type !== rule.type || move.id === 'hydrosteam') return null;
    return ability(me) === 'megasol' || toID(foe.item) === 'utilityumbrella' ? null : amber(rule.text);
  }

  const PER_TARGET = [psychicTerrain, typeImmunity, abilityImmunity, willOWisp, powderImmunity, redirected, grassyTerrain, weatherHalves];

  // Rules about the move itself, whoever it is aimed at.
  function moveRules(ctx) {
    const { me, ally, foes, move, chart, turn, threshold } = ctx;
    const out = [];
    if (move.id === 'fakeout' && me.acted) out.push(red('Fake Out: solo en el primer turno en campo'));
    if (move.disabled && CHOICE.has(toID(me.item)) && me.lastMove && toID(me.lastMove) !== move.id) {
      out.push(red(`Choice: bloqueado en ${me.lastMove}`));
    }
    if (PHYSICAL_SETUP.has(move.id) && me.status === 'brn' && ability(me) !== 'guts') {
      out.push(amber('Quemadura: tus ataques físicos hacen la mitad de daño'));
    }
    if (SETUP.has(move.id)) {
      for (const foe of foes) {
        const hit = abilityIn(foe, (id) => id === 'unaware');
        if (hit) out.push(amber(`Unaware${hit.confirmed ? '' : ` ${pct(hit.p)}`}: ${foe.name} ignora tus mejoras`));
      }
    }
    // reach: [{ name, max }], my best roll on each rival, or null when unknown
    if (ATTACK_SETUP.has(move.id) && ctx.reach && ctx.reach.length === foes.length && foes.length) {
      const weak = ctx.reach.filter((r) => r.max <= WEAK).map((r) => `${Math.round(r.max)}% a ${r.name}`);
      if (weak.length) out.push(amber(`Tu mejor ataque hace como máximo ${weak.join(' y ')}`));
    }
    if (PROTECT.has(move.id) && me.protectedTurn !== null && me.protectedTurn === turn - 1) {
      out.push(amber('Protect funcionó el turno anterior: ahora puede fallar'));
    }
    if (hits(move) && move.basePower !== 0 && foes.length > 1) {
      const mults = foes.map((foe) => typeMultiplier({ ...ctx, foe }));
      if (mults.every((m) => m > 0 && m < 1)) out.push(amber('Resistido por los dos rivales'));
    }
    if (ally && hits(move) && move.target === 'allAdjacent') {
      const m = toID(ally.ability) === 'telepathy' || (move.type === 'Ground' && !VGC.grounded(ally))
        ? 0
        : VGC.effectiveness(move.id, move.type, ally.types, chart, ally.ability);
      if (m > 1) out.push(amber(`Golpea a ${ally.name} x${m}`));
    }
    if (move.id === 'ragepowder') {
      for (const foe of foes) {
        const rows = (foe.moves || []).filter((m) => SPREAD.has(m.target) && m.category !== 'Status');
        const best = [...rows].sort((a, b) => b.p - a.p)[0];
        const p = 1 - rows.reduce((q, m) => q * (1 - m.p), 1);
        if (!best || p < threshold) continue;
        const name = best.confirmed ? best.name : `${best.name} probable (${pct(best.p)})`;
        out.push(amber(`Área de ${foe.name}: ${name}`));
      }
    }
    return out;
  }

  // { level: 'red' | 'partial' | 'amber', notes: [text] } or null.
  function pack(rows, level) {
    if (!rows.length) return null;
    const sorted = [...rows].sort((a, b) => (a.level === 'red' ? 0 : 1) - (b.level === 'red' ? 0 : 1));
    return { level, notes: [...new Set(sorted.map((r) => r.text))] };
  }

  // ctx: { me, ally, foes: [{ loc, name, types, abilities, item, status, moves }],
  // move: { id, type, category, priority, target, basePower, disabled },
  // field: { terrain, weather }, reach, chart, turn, threshold, showAmber }
  // Returns { move, targets: { loc: mark } }.
  function moveWarnings(ctx) {
    const keep = (rows) => rows.filter((r) => r && (r.level === 'red' || ctx.showAmber !== false));
    const { foes, move } = ctx;
    const own = keep(moveRules(ctx));
    const aimed = SINGLE.has(move.target) || SPREAD.has(move.target) || move.id === 'ragepowder';
    const per = foes.map((foe) => {
      const partner = foes.find((f) => f !== foe) || null;
      const rows = aimed ? keep(PER_TARGET.map((rule) => rule({ ...ctx, foe, partner }))) : [];
      // why it fails is enough: the rest would not change anything
      return { foe, rows: rows.some((r) => r.level === 'red') ? rows.filter((r) => r.level === 'red').slice(0, 1) : rows };
    });

    const targets = {};
    for (const { foe, rows } of per) {
      const all = [...own, ...rows];
      targets[foe.loc] = pack(all, all.some((r) => r.level === 'red') ? 'red' : 'amber');
    }

    const failing = per.filter((x) => x.rows.some((r) => r.level === 'red'));
    const failsAll = foes.length > 0 && failing.length === foes.length;
    const texts = new Map();
    for (const { foe, rows } of per) {
      for (const r of rows) {
        if (!texts.has(r.text)) texts.set(r.text, { ...r, names: [] });
        texts.get(r.text).names.push(foe.name);
      }
    }
    const named = [...texts.values()].map(({ level, text, names }) => ({
      level,
      text: names.length === foes.length ? text : `Contra ${names.join(' y ')}: ${text.replace(': ', ', ')}`,
    }));
    const rows = [...own, ...named];
    const level = own.some((r) => r.level === 'red') || failsAll ? 'red' : failing.length ? 'partial' : 'amber';
    return { move: pack(rows, level), targets };
  }

  Object.assign(VGC, { moveWarnings, SETUP, PROTECT, CHOICE, ATTACK_SETUP, GRASSY_HALVES });
})();
