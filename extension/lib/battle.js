// Battle state rebuilt from protocol lines. One Battle per room.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  // Items gained through these are not part of the original set.
  const FOREIGN_ITEM = new Set([
    'trick', 'switcheroo', 'thief', 'covet', 'bestow', 'magician', 'pickpocket', 'symbiosis', 'pickup',
  ]);

  const other = (side) => (side === 'p1' ? 'p2' : 'p1');

  function parseActor(token) {
    const m = /^(p[12])([a-d]?): (.*)$/.exec(token || '');
    return m ? { side: m[1], pos: m[1] + m[2], slot: m[2], name: m[3] } : null;
  }

  function tag(args, name) {
    const prefix = `[${name}]`;
    const hit = args.find((a) => a.startsWith(prefix));
    return hit === undefined ? null : hit.slice(prefix.length).trim();
  }

  const SCREENS = new Set(['reflect', 'lightscreen', 'auroraveil']);
  const effectId = (text) => toID(String(text || '').replace(/^(move|ability|item):\s*/, ''));

  function clearStint(mon) {
    mon.volatiles = new Set();
    mon.typeOverride = null;
    mon.preparing = null;
    mon.commanding = null;
  }

  function speciesOf(details) {
    return (details || '').split(',')[0].trim();
  }

  function newMon(species) {
    return {
      species,
      forme: species,
      brought: false,
      active: false,
      fainted: false,
      hp: null,
      status: '',
      boosts: {},
      moves: [],
      item: null,
      itemGone: false,
      ability: null,
      formeAbilities: {},
      acted: false,
      lastMove: null,
      volatiles: new Set(),
      typeOverride: null,
      preparing: null,
      commanding: null,
      protectedTurn: null,
      itemLostNow: false,
      itemForeign: false,
      abilityForeign: false,
      transformed: false,
      ots: null,
    };
  }

  function unpackTeam(packed) {
    return packed
      .split(']')
      .map((chunk) => chunk.split('|'))
      .filter((f) => f.length >= 6 && (f[1] || f[0]))
      .map((f) => ({
        species: f[1] || f[0],
        item: f[2],
        ability: f[3],
        moves: f[4].split(',').filter(Boolean),
        nature: f[5],
      }));
  }

  class Battle {
    constructor(room) {
      this.room = room;
      this.reset();
    }

    reset() {
      this.lines = [];
      this.requests = this.requests || { preview: null, last: null };
      this.players = {};
      this.team = { p1: [], p2: [] };
      this.sheets = { p1: null, p2: null };
      this.active = {};
      this.stints = {};
      this.firstStint = {};
      this.field = { weather: null, terrain: null, trickRoom: null, tailwind: { p1: null, p2: null }, screens: { p1: {}, p2: {} } };
      this.afterUpkeep = false;
      this.lastMover = null;
      this.teamSize = { p1: null, p2: null };
      this.turn = 0;
      this.rules = [];
      this.formatName = '';
      this.startedAt = null;
      this.lastAt = null;
      this.winner = null;
      this.ended = false;
      this.forfeit = false;
      this.ratings = {};
      this.mySide = this.mySide || null;
    }

    get formatId() {
      const m = /^battle-([a-z0-9]+)-/.exec(this.room);
      return m ? m[1] : '';
    }

    get hasItemClause() {
      return this.rules.some((r) => r.startsWith('Item Clause'));
    }

    get rivalSide() {
      return this.mySide ? other(this.mySide) : null;
    }

    feed(lines, me) {
      for (const line of lines) this.line(line, me);
      if (me) this.identify(me);
    }

    identify(me) {
      for (const side of ['p1', 'p2']) {
        const p = this.players[side];
        if (p && toID(p.name) && toID(p.name) === toID(me)) this.mySide = side;
      }
    }

    line(line) {
      if (line.startsWith('|request|')) {
        this.onRequest(line.slice('|request|'.length));
        return; // private to me, kept apart from the raw log
      }
      if (line.startsWith('|init|')) this.reset();
      this.lines.push(line);
      if (!line.startsWith('|')) return;
      const parts = line.split('|');
      const kind = parts[1];
      const args = parts.slice(2);
      const handler = HANDLERS[kind];
      if (handler) handler(this, args, line);
      if (kind.startsWith('-') || kind === 'cant') this.onEffectTags(kind, args);
    }

    onRequest(json) {
      if (!json) return;
      let req;
      try {
        req = JSON.parse(json);
      } catch {
        return;
      }
      if (!req || !req.side) return;
      if (req.side.id) this.mySide = req.side.id;
      if (req.teamPreview) this.requests.preview = req;
      else this.requests.last = req;
    }

    findMon(side, species) {
      const id = toID(species);
      const list = this.team[side];
      const exact = list.find((m) => toID(m.species) === id);
      if (exact) return exact;
      const wild = list.find((m) => m.species.endsWith('-*') && id.startsWith(toID(m.species.slice(0, -2))));
      if (wild) {
        wild.species = species;
        wild.forme = species;
        return wild;
      }
      // a battle-only or unrevealed forme: fall back to the base name before "-"
      const base = toID(species.split('-')[0]);
      const loose = list.filter((m) => toID(m.species.split('-')[0]) === base);
      if (loose.length === 1) return loose[0];
      const mon = newMon(species);
      list.push(mon);
      return mon;
    }

    at(token) {
      const a = parseActor(token);
      if (!a) return null;
      if (a.slot) return this.active[a.pos] || null;
      return this.team[a.side].find((m) => m.nick === a.name || m.species === a.name) || null;
    }

    posOf(mon) {
      return Object.keys(this.active).find((p) => this.active[p] === mon);
    }

    // Every reveal is remembered for the current stint so that an Illusion can
    // be moved to the real Pokémon when it breaks.
    reveal(mon, field, value) {
      if (!mon || !value) return;
      if (field === 'moves') {
        if (mon.moves.some((m) => toID(m) === toID(value))) return;
        mon.moves.push(value);
      } else {
        if (mon[field]) return;
        mon[field] = value;
      }
      const pos = this.posOf(mon);
      if (pos && this.stints[pos]) this.stints[pos].push([field, value]);
    }

    revealItem(mon, item) {
      if (mon && !mon.itemForeign) this.reveal(mon, 'item', item);
    }

    revealAbility(mon, ability) {
      if (!mon || mon.abilityForeign || mon.transformed) return;
      if (toID(mon.forme) !== toID(mon.species)) {
        mon.formeAbilities[mon.forme] = mon.formeAbilities[mon.forme] || ability;
        return;
      }
      this.reveal(mon, 'ability', ability);
    }

    onEffectTags(kind, args) {
      const from = tag(args, 'from');
      if (!from) return;
      const m = /^(item|ability):\s*(.*)$/.exec(from);
      if (!m) return;
      const of = tag(args, 'of');
      const mon = this.at(of || args[0]);
      if (m[1] === 'item') {
        this.revealItem(mon, m[2]);
      } else if (toID(m[2]) === 'trace') {
        this.revealAbility(this.at(args[0]), 'Trace');
        if (of) this.revealAbility(this.at(of), args[1]);
      } else {
        this.revealAbility(mon, m[2]);
      }
    }

    // First turn an effect that starts now is counted on.
    effectStart() {
      return this.turn === 0 || this.afterUpkeep ? this.turn + 1 : this.turn;
    }

    // All the Pokémon a side brought are known, so the rest stayed home.
    broughtKnown(side) {
      const size = this.teamSize[side];
      return Boolean(size) && this.team[side].filter((m) => m.brought).length >= size;
    }

    // My Pokémon's private data (stats, item, ability) from the last request.
    mine(mon) {
      const find = (req) =>
        req && req.side.pokemon && req.side.pokemon.find((p) => {
          const name = p.details.split(',')[0].replace(/-Mega(-[XYZ])?$/, '');
          return toID(name) === toID(mon.species);
        });
      return find(this.requests.last) || find(this.requests.preview) || null;
    }

    // Items of the team known for sure, for the Item Clause.
    knownItems(side) {
      const out = new Map();
      for (const mon of this.team[side]) {
        const item = mon.ots ? mon.ots.item : mon.item;
        if (item) out.set(toID(item), mon);
      }
      return out;
    }
  }

  function setCondition(mon, text) {
    if (!mon || !text) return;
    const [hp, ...rest] = text.split(' ');
    if (rest.includes('fnt')) {
      mon.hp = { pct: 0, text: '0' };
      mon.fainted = true;
      mon.status = '';
      return;
    }
    const m = /^(\d+)\/(\d+)/.exec(hp);
    if (m) mon.hp = { pct: Math.round((m[1] / m[2]) * 1000) / 10, text: m[2] === '100' ? `${m[1]}%` : hp };
    mon.status = rest[0] || '';
  }

  function onSwitch(b, args) {
    const a = parseActor(args[0]);
    if (!a) return;
    const prev = b.active[a.pos];
    if (prev) {
      prev.active = false;
      prev.boosts = {};
      clearStint(prev);
      prev.transformed = false;
      prev.abilityForeign = false;
      prev.itemLostNow = false;
    }
    const species = speciesOf(args[1]);
    const base = species.replace(/-Mega(-[XYZ])?$/, '');
    const mon = b.findMon(a.side, base);
    mon.nick = a.name;
    mon.forme = species;
    mon.active = true;
    b.firstStint[a.pos] = !mon.brought;
    mon.brought = true;
    mon.acted = false;
    mon.lastMove = null;
    mon.protectedTurn = null;
    mon.boosts = {};
    clearStint(mon);
    b.active[a.pos] = mon;
    b.stints[a.pos] = [];
    setCondition(mon, args[2]);
  }

  function onReplace(b, args) {
    const a = parseActor(args[0]);
    if (!a) return;
    const shown = b.active[a.pos];
    const stint = b.stints[a.pos] || [];
    const real = b.findMon(a.side, speciesOf(args[1]));
    if (shown && shown !== real) {
      for (const [field, value] of stint) {
        if (field === 'moves') shown.moves = shown.moves.filter((m) => m !== value);
        else if (shown[field] === value) shown[field] = null;
      }
      shown.active = false;
      real.hp = shown.hp;
      shown.hp = null;
      if (b.firstStint[a.pos]) shown.brought = false;
      real.boosts = shown.boosts;
      real.acted = shown.acted;
      shown.boosts = {};
      for (const k of ['volatiles', 'typeOverride', 'preparing', 'commanding']) real[k] = shown[k];
      clearStint(shown);
    }
    real.nick = a.name;
    real.active = true;
    real.brought = true;
    b.active[a.pos] = real;
    b.stints[a.pos] = [];
    for (const [field, value] of stint) b.reveal(real, field, value);
  }

  const HANDLERS = {
    tier: (b, a) => (b.formatName = a[0] || ''),
    rule: (b, a) => a[0] && b.rules.push(a[0]),
    't:': (b, a) => {
      const t = Number(a[0]);
      if (!t) return;
      b.startedAt = b.startedAt || t;
      b.lastAt = t;
    },
    player: (b, a) => {
      if (!a[1]) return; // a player leaving at the end comes with an empty name
      const prev = b.players[a[0]];
      const rating = a[3] ? Number(a[3]) : prev && prev.name === a[1] ? prev.rating : null;
      b.players[a[0]] = { name: a[1], rating };
    },
    clearpoke: (b) => (b.team = { p1: [], p2: [] }),
    poke: (b, a) => b.team[a[0]] && b.team[a[0]].push(newMon(speciesOf(a[1]))),
    showteam: (b, a) => {
      const side = a[0];
      if (!b.team[side]) return;
      b.sheets[side] = unpackTeam(a.slice(1).join('|'));
      for (const set of b.sheets[side]) b.findMon(side, set.species).ots = set;
    },
    teamsize: (b, a) => (b.teamSize[a[0]] = Number(a[1])),
    upkeep: (b) => (b.afterUpkeep = true),
    turn: (b, a) => {
      b.turn = Number(a[0]);
      b.afterUpkeep = false;
    },
    switch: onSwitch,
    drag: onSwitch,
    replace: onReplace,
    detailschange: (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.forme = speciesOf(a[1]);
    },
    '-formechange': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.forme = speciesOf(a[1]);
    },
    '-mega': (b, a) => b.revealItem(b.at(a[0]), a[2]),
    '-transform': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.transformed = true;
    },
    move: (b, a) => {
      const mon = b.at(a[0]);
      b.lastMover = mon;
      if (mon) {
        mon.acted = true;
        mon.preparing = null;
      }
      if (!mon || mon.transformed || toID(a[1]) === 'struggle') return;
      const from = tag(a, 'from');
      if (from !== null && toID(from) !== 'lockedmove') return; // called, not known
      mon.lastMove = a[1];
      b.reveal(mon, 'moves', a[1]);
    },
    '-prepare': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.preparing = toID(a[1]);
    },
    // a charge that is released in the same turn
    '-anim': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.preparing = null;
    },
    '-start': (b, a) => {
      const mon = b.at(a[0]);
      if (!mon) return;
      const id = effectId(a[1]);
      mon.volatiles.add(id);
      if (id === 'typechange') mon.typeOverride = a[2] && !a[2].startsWith('[') ? a[2].split('/') : null;
    },
    '-end': (b, a) => {
      const mon = b.at(a[0]);
      if (!mon) return;
      mon.volatiles.delete(effectId(a[1]));
      if (effectId(a[1]) === 'typechange') mon.typeOverride = null;
    },
    swap: (b, a) => {
      const from = parseActor(a[0]);
      if (!from || !from.slot) return;
      const to = /^\d+$/.test(a[1] || '') ? from.side + 'abcd'[Number(a[1])] : (parseActor(a[1]) || {}).pos;
      if (!to || to === from.pos) return;
      for (const table of [b.active, b.stints, b.firstStint]) [table[from.pos], table[to]] = [table[to], table[from.pos]];
    },
    '-singleturn': (b, a) => {
      const mon = b.at(a[0]);
      if (mon && /^(move)?(protect|endure)$/.test(toID(a[1]))) mon.protectedTurn = b.turn;
    },
    '-item': (b, a) => {
      const mon = b.at(a[0]);
      if (!mon) return;
      const from = (tag(a, 'from') || '').replace(/^(move|ability|item):\s*/, '');
      mon.itemGone = false;
      if (FOREIGN_ITEM.has(toID(from))) {
        if (!mon.item) mon.itemForeign = true;
        return;
      }
      b.revealItem(mon, a[1]);
    },
    '-enditem': (b, a) => {
      const mon = b.at(a[0]);
      if (!mon) return;
      b.revealItem(mon, a[1]);
      mon.itemGone = true;
      mon.itemLostNow = true;
    },
    '-ability': (b, a) => {
      if (toID((tag(a, 'from') || '').replace(/^ability:\s*/, '')) === 'trace') return;
      b.revealAbility(b.at(a[0]), a[1]);
    },
    '-endability': (b, a) => b.revealAbility(b.at(a[0]), a[1]),
    '-activate': (b, a) => {
      const m = /^(item|ability|move):\s*(.*)$/.exec(a[1] || '');
      if (!m) return;
      const mon = b.at(a[0]);
      if (m[1] === 'item') b.revealItem(mon, m[2]);
      if (m[1] === 'ability') b.revealAbility(mon, m[2]);
      if (m[1] === 'ability' && toID(m[2]) === 'commander' && mon) mon.commanding = b.at(tag(a, 'of'));
      if (m[1] === 'move' && toID(m[2]) === 'skillswap') {
        const target = b.at(tag(a, 'of') || a[2]);
        for (const x of [mon, target]) if (x) x.abilityForeign = true;
      }
      if (m[1] === 'move' && ['trick', 'switcheroo'].includes(toID(m[2]))) {
        const target = b.at(tag(a, 'of'));
        for (const x of [mon, target]) if (x && !x.item) x.itemForeign = true;
      }
    },
    cant: (b, a) => {
      const stuck = b.at(a[0]);
      if (stuck) {
        stuck.acted = true;
        stuck.preparing = null;
      }
      const m = /^ability:\s*(.*)$/.exec(a[1] || '');
      if (m) b.revealAbility(b.at(tag(a, 'of') || a[0]), m[1]);
    },
    '-damage': (b, a) => setCondition(b.at(a[0]), a[1]),
    '-heal': (b, a) => setCondition(b.at(a[0]), a[1]),
    '-sethp': (b, a) => setCondition(b.at(a[0]), a[1]),
    faint: (b, a) => {
      const mon = b.at(a[0]);
      if (!mon) return;
      setCondition(mon, '0 fnt');
      mon.boosts = {};
      clearStint(mon);
      for (const m of Object.values(b.active)) if (m && m.commanding === mon) m.commanding = null;
    },
    '-status': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.status = a[1];
    },
    '-curestatus': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.status = '';
    },
    '-boost': (b, a) => boost(b.at(a[0]), a[1], Number(a[2])),
    '-unboost': (b, a) => boost(b.at(a[0]), a[1], -Number(a[2])),
    '-setboost': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.boosts[a[1]] = Number(a[2]);
    },
    '-clearboost': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) mon.boosts = {};
    },
    '-clearnegativeboost': (b, a) => keepBoosts(b.at(a[0]), (v) => v > 0),
    '-clearpositiveboost': (b, a) => keepBoosts(b.at(a[0]), (v) => v < 0),
    '-invertboost': (b, a) => {
      const mon = b.at(a[0]);
      if (mon) for (const k of Object.keys(mon.boosts)) mon.boosts[k] = -mon.boosts[k];
    },
    '-copyboost': (b, a) => {
      const [mon, from] = [b.at(a[0]), b.at(a[1])];
      if (mon && from) mon.boosts = { ...from.boosts };
    },
    '-swapboost': (b, a) => {
      const [x, y] = [b.at(a[0]), b.at(a[1])];
      if (!x || !y) return;
      const stats = a[2] && !a[2].startsWith('[') ? a[2].split(',').map(toID) : [...new Set([...Object.keys(x.boosts), ...Object.keys(y.boosts)])];
      for (const k of stats) [x.boosts[k], y.boosts[k]] = [y.boosts[k] || 0, x.boosts[k] || 0];
    },
    '-clearallboost': (b) => {
      for (const mon of Object.values(b.active)) mon.boosts = {};
    },
    '-weather': (b, a) => {
      const id = toID(a[0]);
      if (a.includes('[upkeep]')) return;
      const setter = b.at(tag(a, 'of')) || b.lastMover;
      b.field.weather = id === 'none' ? null : { id, start: b.effectStart(), setter };
    },
    '-fieldstart': (b, a) => {
      const id = toID(a[0].replace(/^move:\s*/, ''));
      const effect = { id, start: b.effectStart(), setter: b.at(tag(a, 'of')) || b.lastMover };
      if (id === 'trickroom') b.field.trickRoom = effect;
      else if (id.endsWith('terrain')) b.field.terrain = effect;
    },
    '-fieldend': (b, a) => {
      const id = toID(a[0].replace(/^move:\s*/, ''));
      if (id === 'trickroom') b.field.trickRoom = null;
      else if (b.field.terrain && b.field.terrain.id === id) b.field.terrain = null;
    },
    '-sidestart': (b, a) => {
      const [side, id] = [a[0].slice(0, 2), effectId(a[1])];
      if (id === 'tailwind') b.field.tailwind[side] = { id, start: b.effectStart() };
      else if (SCREENS.has(id)) b.field.screens[side] = { ...b.field.screens[side], [id]: true };
    },
    '-sideend': (b, a) => {
      const [side, id] = [a[0].slice(0, 2), effectId(a[1])];
      if (id === 'tailwind') b.field.tailwind[side] = null;
      else if (SCREENS.has(id)) delete b.field.screens[side][id];
    },
    '-swapsideconditions': (b) => {
      for (const key of ['tailwind', 'screens']) b.field[key] = { p1: b.field[key].p2, p2: b.field[key].p1 };
    },
    '-message': (b, a) => {
      if (/forfeited\.?$/.test(a[0] || '')) b.forfeit = true;
    },
    win: (b, a) => {
      b.winner = a[0] || '';
      b.ended = true;
    },
    tie: (b) => {
      b.winner = null;
      b.ended = true;
    },
    raw: (b, a) => {
      const m = /^(.+)'s rating: (\d+) (?:&rarr;|→) <strong>(\d+)/.exec(a.join('|'));
      if (m) b.ratings[toID(m[1])] = { before: Number(m[2]), after: Number(m[3]) };
    },
  };

  function keepBoosts(mon, keep) {
    if (mon) mon.boosts = Object.fromEntries(Object.entries(mon.boosts).filter(([, v]) => keep(v)));
  }

  function boost(mon, stat, n) {
    if (!mon || !n) return;
    mon.boosts[stat] = Math.max(-6, Math.min(6, (mon.boosts[stat] || 0) + n));
  }

  class BattleStore {
    constructor() {
      this.battles = new Map();
      this.me = null;
    }

    accept(item) {
      if (item.type === 'user') {
        this.me = item.name.replace(/^[^A-Za-z0-9]+/, '').replace(/@!?$/, '');
        for (const b of this.battles.values()) b.identify(this.me);
        return null;
      }
      let battle = this.battles.get(item.room);
      if (!battle) this.battles.set(item.room, (battle = new Battle(item.room)));
      battle.feed(item.lines, this.me);
      return battle;
    }
  }

  Object.assign(VGC, { Battle, BattleStore, parseActor, unpackTeam });
})();
