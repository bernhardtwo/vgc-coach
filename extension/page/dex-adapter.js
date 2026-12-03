// The ONLY module that touches the Showdown client's internals (window.Dex and
// its data tables). Answers synchronously: a request event gets a reply event
// before dispatchEvent returns. Everything missing comes back as null.
(function () {
  'use strict';

  const toID = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  // Dex getters cache misses into the page's own tables, so only ids already
  // present are ever asked for.
  const has = (table, name) => {
    const t = window[table];
    if (!t) return false;
    const alias = window.BattleAliases && window.BattleAliases[toID(name)];
    return toID(alias || name) in t;
  };

  function dexFor(format) {
    const champions = String(format).includes('champions');
    if (champions && window.BattleTeambuilderTable && window.BattleTeambuilderTable.champions) {
      return window.Dex.mod('champions');
    }
    return window.Dex;
  }

  function shortDesc(effect) {
    try {
      const text = window.Dex.text && window.Dex.text.get(effect);
      return (text && (text.shortDesc || text.desc)) || effect.shortDesc || effect.desc || '';
    } catch {
      return effect.shortDesc || effect.desc || '';
    }
  }

  function species(dex, name) {
    if (!has('BattlePokedex', name)) return null;
    const s = dex.species.get(name);
    let usageSpecies = s.name;
    if (s.baseSpecies && s.baseSpecies !== s.name && has('BattlePokedex', s.baseSpecies)) {
      const base = dex.species.get(s.baseSpecies);
      const key = (x) => JSON.stringify([x.types, x.baseStats, x.abilities]);
      if (key(base) === key(s)) usageSpecies = base.name;
    }
    return {
      name: s.name,
      baseSpecies: s.baseSpecies || s.name,
      usageSpecies,
      forme: s.forme || '',
      types: [...s.types],
      baseStats: { ...s.baseStats },
      abilities: Object.values(s.abilities || {}).filter(Boolean),
    };
  }

  function named(dex, table, kind, name, extra) {
    if (!has(table, name)) return null;
    const e = dex[kind].get(name);
    return { name: e.name, shortDesc: shortDesc(e), ...(extra ? extra(e) : {}) };
  }

  // Same-origin sprite data only, as plain values: never CSS or HTML from the page.
  function sprites(name, animated) {
    const out = { icon: null, sprite: null };
    const safe = (raw) => {
      const url = new URL(raw, location.href);
      return url.protocol === 'https:' && url.hostname === location.hostname ? url.href : null;
    };
    const m = /url\(["']?([^"')]+)["']?\).*?-(\d+)px -(\d+)px/.exec(window.Dex.getPokemonIcon(name) || '');
    if (m && safe(m[1])) out.icon = { url: safe(m[1]), x: Number(m[2]), y: Number(m[3]) };
    const s = has('BattlePokedex', name) && window.Dex.species.get(name);
    if (s && s.spriteid) {
      const still = safe(`${window.Dex.resourcePrefix}sprites/gen5/${s.spriteid}.png`);
      const data = animated ? window.Dex.getSpriteData(name, true, { gen: 6, noScale: true, gender: s.gender }) : null;
      out.sprite = { url: (data && safe(data.url)) || still, fallback: still };
    }
    return out;
  }

  function collect(names, fn) {
    const out = {};
    for (const n of names || []) {
      try {
        out[n] = fn(n);
      } catch {
        out[n] = null;
      }
    }
    return out;
  }

  function typeChart() {
    const chart = {};
    for (const [id, t] of Object.entries(window.BattleTypeChart || {})) {
      if (id === 'stellar' || !t.damageTaken) continue;
      chart[id] = { ...t.damageTaken };
    }
    return chart;
  }

  document.addEventListener('vgc-coach:dex-request', (event) => {
    let reply = null;
    try {
      const q = JSON.parse(event.detail);
      if (window.Dex && window.BattlePokedex && window.BattleMovedex && window.BattleAbilities && window.BattleItems) {
        const dex = dexFor(q.format);
        reply = {
          mod: dex.modid || 'gen9',
          species: collect(q.species, (n) => species(dex, n)),
          abilities: collect(q.abilities, (n) => named(dex, 'BattleAbilities', 'abilities', n)),
          items: collect(q.items, (n) => named(dex, 'BattleItems', 'items', n)),
          moves: collect(q.moves, (n) =>
            named(dex, 'BattleMovedex', 'moves', n, (m) => ({
              type: m.type,
              category: m.category,
              basePower: m.basePower,
              priority: m.priority,
              target: m.target,
              accuracy: m.accuracy,
            }))),
          sprites: collect(q.sprites, (n) => sprites(n, q.animated)),
          chart: q.chart ? typeChart() : null,
        };
      }
    } catch (err) {
      console.error('[vgc-coach]', err);
    }
    document.dispatchEvent(new CustomEvent('vgc-coach:dex-reply', { detail: JSON.stringify(reply) }));
  });
})();
