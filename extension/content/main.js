// Glue: socket events -> battle state -> panel, and the logger.
(function () {
  'use strict';
  const VGC = globalThis.VGC;
  const { toID } = VGC;
  const store = new VGC.BattleStore();
  const lookups = new Map(); // room -> { key, data }
  const advices = new Map(); // room -> { key, data }
  const reaches = new Map(); // room + slot -> { key, data }
  const saved = new Set();
  const timers = new Map();
  let current = null;
  let spectatorSide = 'p2';
  let scheduled = false;
  let settings = { threshold: 30, sprites: 'ani', historyK: 3, amber: true };

  function dexQuery(query) {
    let reply = null;
    const onReply = (e) => (reply = JSON.parse(e.detail));
    document.addEventListener('vgc-coach:dex-reply', onReply);
    document.dispatchEvent(new CustomEvent('vgc-coach:dex-request', { detail: JSON.stringify(query) }));
    document.removeEventListener('vgc-coach:dex-reply', onReply);
    return reply;
  }

  const marks = VGC.createMoveMarks({ onControls: () => schedule() });

  const panel = VGC.createPanel({
    onSelect: (room) => {
      current = room;
      schedule();
    },
    onFlip: () => {
      spectatorSide = spectatorSide === 'p1' ? 'p2' : 'p1';
      schedule();
    },
    onImport: async (file) => {
      try {
        const data = JSON.parse(await file.text());
        const { added, results } = await browser.runtime.sendMessage({ type: 'import-history', data });
        lookups.clear();
        advices.clear();
        panel.notice(`Historial importado: sets de ${added} partidas nuevas y récords de ${results}`);
        schedule();
      } catch (err) {
        panel.notice(`No se pudo importar: ${err.message}`);
      }
    },
    onSettings: (next) => {
      settings = { ...settings, ...next };
      browser.storage.local.set({ settings });
      schedule();
    },
    onExport: async () => {
      try {
        const { count } = await browser.runtime.sendMessage({ type: 'export-all' });
        panel.notice(count ? `Exportadas ${count} partidas` : 'Todavía no hay partidas guardadas');
      } catch (err) {
        panel.notice(`No se pudo exportar: ${err.message}`);
      }
    },
  });

  browser.storage.local.get('settings').then((stored) => {
    settings = { ...settings, ...(stored.settings || {}) };
    schedule();
  });

  const viewSide = (b) => b.rivalSide || spectatorSide;

  async function refreshLookup(battle, species) {
    const key = JSON.stringify(species);
    const cached = lookups.get(battle.room);
    if (cached && cached.key === key) return;
    lookups.set(battle.room, { key, data: cached ? cached.data : null });
    const data = await browser.runtime.sendMessage({ type: 'lookup', species, format: battle.formatId });
    lookups.set(battle.room, { key, data });
    schedule();
  }

  // Only before anything is on the field: later it would not be a prediction.
  async function refreshAdvice(battle, usageName) {
    const req = battle.requests.preview;
    const choosing = battle.mySide && req && !battle.ended && battle.turn === 0 && !Object.keys(battle.active).length;
    if (!choosing) return void advices.delete(battle.room);
    const maxHP = (p) => Number((/\/(\d+)/.exec(p.condition) || [])[1]);
    const mine = req.side.pokemon.filter((p) => p.stats && maxHP(p)).map((p) => ({
      species: p.details.split(',')[0], stats: { hp: maxHP(p), ...p.stats }, ability: p.baseAbility || p.ability, item: p.item, moves: p.moves,
    }));
    const rivals = battle.team[battle.rivalSide].map((m) => ({ name: plain(m.species), usageName: usageName(m), ots: m.ots }));
    if (mine.length < 4 || !rivals.length) return;
    const ask = { room: battle.room, format: battle.formatId, mine, rivals, historyK: settings.historyK, threshold: settings.threshold / 100 };
    const key = JSON.stringify(ask);
    const cached = advices.get(battle.room);
    if (cached && cached.key === key) return;
    advices.set(battle.room, { key, data: null });
    const data = await browser.runtime.sendMessage({ type: 'advise', ...ask });
    const now = advices.get(battle.room);
    if (!now || now.key !== key) return;
    advices.set(battle.room, { key, data: data && data.four ? data : null });
    schedule();
  }

  const plain = (name) => name.replace(/-\*$/, '');

  // Legal abilities of an exact forme, for the record.
  function abilitiesOf(battle) {
    return (species) => {
      const reply = dexQuery({ format: battle.formatId, species: [plain(species)] });
      const s = reply && reply.species[plain(species)];
      return s ? s.abilities : null;
    };
  }

  // My active Pokémon with what the request says about them.
  function myActives(battle, dex) {
    if (!battle.mySide) return [];
    const out = [];
    for (const slot of ['a', 'b']) {
      const mon = battle.active[battle.mySide + slot];
      if (!mon || mon.fainted) continue;
      const req = battle.mine(mon);
      const s = dex && dex.species[plain(mon.forme)];
      const info = {
        mon,
        name: mon.forme,
        types: s ? s.types : [],
        ability: req ? req.ability || req.baseAbility : mon.ability,
        item: mon.itemGone ? null : req ? req.item : mon.item,
      };
      info.speed = req && req.stats
        ? VGC.applySpeed(req.stats.spe, {
            boost: mon.boosts.spe,
            item: info.item,
            itemLost: mon.itemLostNow,
            ability: info.ability,
            status: mon.status,
            tailwind: Boolean(battle.field.tailwind[battle.mySide]),
            weather: battle.field.weather && battle.field.weather.id,
            terrain: battle.field.terrain && battle.field.terrain.id,
          })
        : null;
      out.push(info);
    }
    return out;
  }

  function viewModel(battle) {
    const side = viewSide(battle);
    const other = side === 'p1' ? 'p2' : 'p1';
    const mons = battle.team[side];
    const mineNames = ['a', 'b'].map((s) => battle.active[other + s]).filter(Boolean).map((m) => plain(m.forme));
    const monNames = [...new Set(mons.flatMap((m) => [plain(m.species), plain(m.forme)]))];
    const dex = dexQuery({
      format: battle.formatId,
      species: [...new Set([...monNames, ...mineNames])],
      sprites: [...new Set([...monNames, ...mineNames])],
      animated: settings.sprites === 'ani',
      chart: true,
    });
    const usageName = (m) => {
      const s = dex && dex.species[plain(m.species)];
      return s ? s.usageSpecies : plain(m.species);
    };
    refreshLookup(battle, mons.map(usageName)).catch((err) => panel.notice(err.message));
    if (dex) refreshAdvice(battle, usageName).catch((err) => panel.notice(`Asesor: ${err.message}`));
    const { data } = lookups.get(battle.room) || {};
    const known = battle.knownItems(side);
    const actives = myActives(battle, dex);
    const field = battle.field;
    const trickRoom = Boolean(field.trickRoom);
    const psychicBlocks =
      Boolean(field.terrain && field.terrain.id === 'psychicterrain') &&
      actives.length > 0 && actives.every((a) => VGC.grounded(a));
    const allSeen = battle.broughtKnown(side);

    const rows = mons.map((m) => {
      const base = dex && dex.species[plain(m.species)];
      const forme = (dex && dex.species[plain(m.forme)]) || base;
      const changed = Boolean(base && forme && forme.name !== base.name);
      const id = toID(usageName(m));
      const usage = data && VGC.usageFor({
        base: data.usage[id],
        megas: data.megas && data.megas[id],
        item: m.ots ? m.ots.item : m.item,
        forme: plain(m.forme),
      });
      const mix = usage && usage.mix ? `; mezcla ${usage.mix.map((x) => `${x.name} ${Math.round(x.pct * 100)}%`).join(', ')}` : '';
      const excluded = new Set();
      if (battle.hasItemClause) for (const [item, owner] of known) if (owner !== m) excluded.add(item);
      const est = VGC.estimate({
        known: { moves: m.moves, item: m.item, ability: m.ability, ots: m.ots },
        usage,
        history: data && data.history[id],
        stab: data && data.stab && data.stab[id],
        historyK: settings.historyK,
        usageLabel: data && data.meta ? `Smogon ${data.meta.note}, ${data.meta.month}${mix}` : 'Smogon',
        excludedItems: excluded,
        possibleAbilities: base ? base.abilities : [],
      });
      // each forme is judged on its own abilities
      const abilities = changed ? VGC.formeAbility(forme.abilities, m.formeAbilities[m.forme]) : est.abilities;
      const sure = abilities.length === 1 && abilities[0].confirmed ? abilities[0].name || abilities[0].id : null;
      let range = null;
      if (forme) {
        const r = VGC.speedRange(forme.baseStats.spe, usage && usage.spreads, m.ots ? m.ots.nature : null);
        const mods = {
          boost: m.boosts.spe,
          item: m.itemGone || m.itemForeign ? null : m.ots ? m.ots.item : m.item,
          itemLost: m.itemLostNow,
          ability: sure,
          status: m.status,
          tailwind: Boolean(field.tailwind[side]),
          weather: field.weather && field.weather.id,
          terrain: field.terrain && field.terrain.id,
        };
        range = { ...r, min: VGC.applySpeed(r.min, mods), max: VGC.applySpeed(r.max, mods) };
      }
      return {
        mon: m,
        base,
        forme,
        changed,
        est,
        abilities,
        range,
        notBrought: allSeen && !m.brought,
        versus: range
          ? actives.filter((a) => a.speed !== null).map((a) => ({ ...a, order: VGC.compareSpeed(range, a.speed, trickRoom) }))
          : [],
        threats: VGC.threats({ mon: m, est, team: mons, threshold: settings.threshold / 100, psychicBlocks }),
        types: forme && dex.chart ? VGC.matchups(forme.types, dex.chart, sure) : null,
        sprite: dex && dex.sprites[plain(m.forme)],
      };
    });
    const names = dexQuery({
      format: battle.formatId,
      moves: [...new Set(rows.flatMap((r) => r.est.moves.map((x) => x.name || x.id)))],
      items: [...new Set(rows.flatMap((r) => r.est.items.slice(0, 5).map((x) => x.name || x.id)))],
      abilities: [...new Set(rows.flatMap((r) => [
        ...r.abilities.map((x) => x.name || x.id),
        ...(r.forme ? r.forme.abilities : []),
      ]))],
    });
    const live = Object.values(battle.active).filter((m) => m && !m.fainted);
    for (const r of rows) {
      const sky = {
        species: plain(r.mon.forme),
        types: r.forme ? r.forme.types : [],
        item: r.mon.itemGone ? null : r.mon.ots ? r.mon.ots.item : r.mon.item,
        weather: field.weather && field.weather.id,
        terrain: field.terrain && field.terrain.id,
        others: live.filter((m) => m !== r.mon).map((m) => m.formeAbilities[m.forme] || (m.forme === m.species ? m.ability : null)),
      };
      const certain = r.abilities.length === 1 && r.abilities[0].confirmed;
      for (const x of r.est.moves) {
        const info = names && names.moves[x.name || x.id];
        if (!info || !info.type) continue;
        // without a certain ability, each candidate that changes the type is told
        const plainType = VGC.moveType(x.id, info.type, sky);
        const options = r.abilities.map((a) => ({ p: a.p, ...VGC.moveType(x.id, info.type, { ...sky, ability: a.name || a.id }) }));
        x.used = certain ? options[0] : plainType;
        x.maybe = certain ? [] : options.filter((o) => o.type !== plainType.type);
        const hits = info.category !== 'Status' && dex && dex.chart;
        x.versus = hits
          ? actives.filter((a) => a.types.length).map((a) => ({ name: a.name, mult: VGC.effectiveness(x.id, x.used.type, a.types, dex.chart, a.ability) }))
          : [];
      }
    }
    return {
      room: battle.room,
      rooms: [...store.battles.values()].map((b) => ({ room: b.room, label: label(b) })),
      battle,
      side,
      spectator: !battle.mySide,
      dexReady: Boolean(dex),
      usageMeta: data ? data.meta : null,
      usageApplies: data ? data.applies : false,
      ots: Boolean(battle.sheets[side]),
      banner: VGC.banner(battle, side),
      sprites: (dex && dex.sprites) || {},
      settings,
      advice: (advices.get(battle.room) || {}).data || null,
      actives,
      rows,
      names,
    };
  }

  // My best damage on each rival now, from the calculator in the background.
  // Null until it answers; the answer redraws.
  function reachOf(battle, vm, slot, mine, ally, weather, terrain) {
    const stats = battle.mine(mine.mon);
    const active = battle.requests.last && battle.requests.last.active && battle.requests.last.active[slot];
    const rows = vm.rows.filter((r) => r.mon.active && !r.mon.fainted);
    if (!stats || !stats.stats || !active || mine.mon.transformed || rows.some((r) => !r.forme)) return null;
    const first = (list) => (list[0] ? list[0].name || list[0].id : null);
    const ask = {
      me: {
        species: plain(mine.mon.forme), stats: { hp: Number((/\/(\d+)/.exec(stats.condition) || [])[1]) || 100, ...stats.stats }, ability: mine.ability, item: mine.item,
        moves: active.moves.map((m) => toID(m.id || m.move)), mega: Boolean(active.canMegaEvo), boosts: mine.mon.boosts, status: mine.mon.status,
      },
      ally: Boolean(ally),
      foes: rows.map((r) => ({
        name: plain(r.mon.forme), forme: plain(r.mon.forme), ability: r.mon.abilityForeign ? null : first(r.abilities),
        item: r.mon.itemGone || r.mon.itemForeign ? null : first(r.est.items),
        spread: r.est.spreads[0] ? { nature: r.est.spreads[0].nature, sp: r.est.spreads[0].sp } : null,
        boosts: r.mon.boosts, status: r.mon.status, moves: [],
      })),
      weather, terrain,
    };
    const place = `${battle.room} ${slot}`;
    const key = JSON.stringify(ask);
    const cached = reaches.get(place);
    if (cached && cached.key === key) return cached.data;
    const entry = { key, data: null };
    reaches.set(place, entry);
    browser.runtime.sendMessage({ type: 'reach', ...ask }).then((data) => {
      entry.data = Array.isArray(data) ? data : null;
      schedule();
    }).catch((err) => panel.notice(`Daño: ${err.message}`));
    return null;
  }

  // Everything the rules need about one of my moves, as plain data.
  function warningsFor(battle, vm, controls) {
    const foes = vm.rows
      .filter((r) => r.mon.active && !r.mon.fainted && r.forme)
      .map((r) => {
        const m = r.mon;
        return {
          loc: battle.posOf(m) === `${vm.side}a` ? 1 : 2,
          name: plain(m.forme),
          types: r.forme.types,
          abilities: m.abilityForeign || m.transformed ? [] : r.abilities.map((a) => ({ ...a, name: dexName(vm.names, 'abilities', a) })),
          item: m.itemGone || m.itemForeign ? null : m.ots ? m.ots.item : m.item,
          status: m.status,
          moves: r.est.moves.map((x) => ({ ...x, ...((vm.names && vm.names.moves[x.name || x.id]) || {}) })),
        };
      });
    const req = battle.requests.last;
    const wanted = [...controls.moves, ...(controls.target ? [controls.target] : [])];
    const asked = (slot) => (req && req.active && req.active[slot] && req.active[slot].moves) || [];
    const idOf = (m) => toID(m.id || m.move);
    const every = [0, 1].flatMap((n) => asked(n).map((m) => m.move || m.id));
    const infos = dexQuery({ format: battle.formatId, moves: [...new Set([...wanted.map((w) => w.move), ...every])], chart: true });
    return ({ slot, move }) => {
      const info = infos && infos.moves[move];
      const active = (n) => {
        const mon = battle.active[battle.mySide + 'ab'[n]];
        return mon && !mon.fainted ? mon : null;
      };
      const mon = active(slot);
      const mine = mon && vm.actives.find((a) => a.mon === mon);
      if (!info || !info.type || !mine || !mine.types.length || !foes.length || !infos.chart) return null;
      const mate = active(1 - slot);
      const ally = mate && vm.actives.find((a) => a.mon === mate && a.types.length);
      const own = asked(slot).find((m) => idOf(m) === toID(move));
      const others = Object.values(battle.active).filter((m) => m && m !== mon && !m.fainted);
      const around = others.map((m) => m.formeAbilities[m.forme] || (m.forme === m.species ? m.ability : null));
      const sky = battle.field.weather && battle.field.weather.id;
      const terrain = battle.field.terrain && battle.field.terrain.id;
      const weather = [mine.ability, ...around].some((a) => ['cloudnine', 'airlock'].includes(toID(a))) ? null : sky;
      const typeOf = (id, type) => VGC.moveType(id, type, {
        species: plain(mon.forme), types: mine.types, ability: mine.ability, item: mine.item, weather: sky, terrain, others: around,
      }).type;
      const moves = asked(slot).flatMap((m) => {
        const x = infos.moves[m.move || m.id];
        return x && x.type ? [{ ...x, id: idOf(m), type: typeOf(idOf(m), x.type), disabled: Boolean(m.disabled) }] : [];
      });
      return VGC.moveWarnings({
        me: {
          types: mine.types, ability: mine.ability, item: mine.item, status: mon.status, hpPct: mon.hp && mon.hp.pct,
          acted: mon.acted, lastMove: mon.lastMove, protectedTurn: mon.protectedTurn, moves,
        },
        ally: ally || null,
        foes,
        move: { ...info, id: toID(move), type: typeOf(move, info.type), disabled: Boolean(own && own.disabled) },
        field: { terrain, weather },
        reach: VGC.ATTACK_SETUP.has(toID(move)) ? reachOf(battle, vm, slot, mine, ally, weather, terrain) : null,
        chart: infos.chart,
        turn: battle.turn,
        threshold: settings.threshold / 100,
        showAmber: settings.amber,
      });
    };
  }

  const dexName = (names, table, r) => (names && names[table][r.name || r.id] && names[table][r.name || r.id].name) || r.name || r.id;

  function markButtons(battle, vm) {
    if (!battle.mySide || battle.ended || !vm.dexReady) return;
    const controls = marks.read(battle.room);
    if (!controls || (!controls.moves.length && !controls.target)) return;
    const of = warningsFor(battle, vm, controls);
    const target = controls.target && of(controls.target);
    marks.apply(battle.room, {
      moves: (slot, move) => {
        const w = of({ slot, move });
        return w && w.move;
      },
      targets: target ? target.targets : {},
    });
  }

  function label(b) {
    const { p1, p2 } = b.players;
    return `${p1 ? p1.name : '?'} vs ${p2 ? p2.name : '?'}${b.ended ? ' (fin)' : ''}`;
  }

  function render() {
    scheduled = false;
    const battle = store.battles.get(current);
    if (!battle || (!battle.team.p1.length && !battle.team.p2.length)) return;
    const vm = viewModel(battle);
    panel.render(vm);
    markButtons(battle, vm);
    if (!vm.dexReady) setTimeout(schedule, 1500);
  }

  function schedule() {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => {
      try {
        render();
      } catch (err) {
        scheduled = false;
        console.error('[vgc-coach]', err);
      }
    }, 50);
  }

  function maybeSave(battle, force) {
    if (!battle.ended || !battle.mySide || saved.has(battle.room)) return;
    clearTimeout(timers.get(battle.room));
    if (!force && VGC.ratingsPending(battle)) {
      timers.set(battle.room, setTimeout(() => maybeSave(battle, true), 8000));
      return;
    }
    const record = VGC.buildRecord(battle, abilitiesOf(battle));
    if (!record) return;
    saved.add(battle.room);
    browser.runtime
      .sendMessage({ type: 'save', record, filename: VGC.fileName(record) })
      .then((r) => {
        panel.notice(r.exported ? `Partida guardada: ${VGC.fileName(record)}` : 'Partida ya guardada, actualizada');
        lookups.delete(battle.room);
      })
      .catch((err) => {
        saved.delete(battle.room);
        panel.notice(`No se pudo guardar: ${err.message}`);
      });
  }

  document.addEventListener('vgc-coach:socket', (event) => {
    for (const item of JSON.parse(event.detail)) {
      try {
        const isNew = item.type === 'battle' && !store.battles.has(item.room);
        const battle = store.accept(item);
        if (!battle) continue;
        if (isNew || !current) current = battle.room;
        if (item.lines.some((l) => l.startsWith('|init|'))) current = battle.room;
        maybeSave(battle, false);
        if (item.lines.some((l) => l.startsWith('|deinit|'))) {
          maybeSave(battle, true);
          store.battles.delete(battle.room);
          lookups.delete(battle.room);
          advices.delete(battle.room);
          for (const n of [0, 1]) reaches.delete(`${battle.room} ${n}`);
          if (current === battle.room) {
            current = [...store.battles.keys()].pop() || null;
            if (!current) panel.hide();
          }
        }
        schedule();
      } catch (err) {
        console.error('[vgc-coach]', err);
      }
    }
  });
})();
