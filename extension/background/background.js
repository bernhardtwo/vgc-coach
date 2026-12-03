'use strict';
(function () {
  const VGC = globalThis.VGC;
  const { importGames, emptyHistory, addSightings, importHistory, toID } = VGC;

  const usage = fetch(browser.runtime.getURL('data/usage.json'))
    .then((r) => (r.ok ? r.json() : null))
    .catch(() => null);

  // Writes go one at a time: several tabs may finish battles at once.
  let queue = Promise.resolve();
  const serial = (fn) => (queue = queue.then(fn, fn));

  async function getHistory() {
    const { history } = await browser.storage.local.get('history');
    return history || emptyHistory();
  }

  async function download(filename, data) {
    const url = URL.createObjectURL(new Blob([JSON.stringify(data)], { type: 'application/json' }));
    try {
      const id = await browser.downloads.download({ url, filename, saveAs: false, conflictAction: 'overwrite' });
      await new Promise((resolve) => {
        const done = (delta) => {
          if (delta.id !== id || !delta.state || delta.state.current === 'in_progress') return;
          browser.downloads.onChanged.removeListener(done);
          resolve();
        };
        browser.downloads.onChanged.addListener(done);
        setTimeout(resolve, 10000);
      });
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function save({ record, filename }) {
    const key = `battle:${record.id}`;
    const stored = await browser.storage.local.get(key);
    const previous = stored[key];
    // a rejoined room replays the whole log without my requests
    if (previous && previous.request && !record.request.last) record.request = previous.request;
    const advised = `advice:${record.id}`;
    const advice = (await browser.storage.local.get(advised))[advised];
    if (advice) record.advice = VGC.adviceOutcome(advice, record.myFour || [], VGC.leadOf(record));
    else if (previous && previous.advice) record.advice = previous.advice;
    const history = await getHistory();
    addSightings(history, record.id, record.rivalSets);
    await browser.storage.local.set({ [key]: record, history });
    if (advice) await browser.storage.local.remove(advised);
    if (previous) return { saved: true, exported: false };
    await download(filename, record);
    return { saved: true, exported: true };
  }

  async function exportAll() {
    const all = await browser.storage.local.get(null);
    const battles = Object.keys(all).filter((k) => k.startsWith('battle:')).map((k) => all[k]);
    if (!battles.length) return { count: 0 };
    const day = new Date().toISOString().slice(0, 10);
    await download(`vgc-coach/battles/export_${day}.json`, { version: 1, battles, history: all.history || null });
    return { count: battles.length };
  }

  async function mergeHistory({ data }) {
    const history = await getHistory();
    const added = importHistory(history, data);
    const games = (await browser.storage.local.get('games')).games || {};
    // battles recorded here already count from their own record
    const local = new Set(Object.keys(await browser.storage.local.get(null)).filter((k) => k.startsWith('battle:')).map((k) => k.slice('battle:'.length)));
    const fresh = Object.fromEntries(Object.entries(data.games || {}).filter(([id]) => !local.has(id)));
    const results = importGames(games, { games: fresh });
    await browser.storage.local.set({ history, games });
    return { added, results };
  }

  async function lookup({ species, format }) {
    const data = await usage;
    const fmt = String(format).replace(/bo3$/, '');
    const meta = data && data.meta;
    const applies = meta && [meta.target, meta.format].includes(fmt);
    const history = await getHistory();
    const out = { meta: meta || null, applies: Boolean(applies), usage: {}, megas: {}, stab: {}, history: {} };
    const megaBase = { floetteeternal: 'floette' };
    for (const name of species) {
      const id = toID(name);
      out.usage[id] = (applies && data.species[id]) || null;
      const mega = new RegExp(`^${megaBase[id] || id}mega[xyz]?$`);
      out.megas[id] = applies ? Object.keys(data.species).filter((k) => mega.test(k)).sort().map((k) => data.species[k]) : [];
      out.stab[id] = (applies && data.stab && data.stab[id]) || null;
      out.history[id] = history.species[id] || null;
    }
    return out;
  }

  // Runs here, so the calculator is loaded once and not in every Showdown tab.
  async function advise({ room, format, mine, rivals, historyK, threshold }) {
    const data = await lookup({ species: rivals.map((r) => r.usageName), format });
    const usageLabel = data.meta ? `Smogon ${data.meta.note}, ${data.meta.month}` : 'Smogon';
    const sets = rivals.map((r) => {
      const id = toID(r.usageName);
      const entry = { usage: data.usage[id], megas: data.megas[id], stab: data.stab[id], history: data.history[id] };
      return VGC.rivalSet(r, entry, { historyK, usageLabel });
    });
    const all = await browser.storage.local.get(null);
    // a battle recorded here wins over the same one imported
    const played = { ...(all.games || {}) };
    for (const k of Object.keys(all)) if (k.startsWith('battle:')) played[k.slice('battle:'.length)] = all[k];
    delete played[room];
    const past = Object.values(played);
    const advice = VGC.advise({ mine, rivals: sets, history: VGC.pastRecords(past), threshold }, globalThis.SmogonCalc);
    const kept = {
      version: 2, // 2: falls before acting, inferred STAB at half, openers
      four: advice.four.names,
      second: advice.second && advice.second.names,
      leads: advice.leads.map((l) => l.names),
      scores: { four: advice.four.score, second: advice.second && advice.second.score },
    };
    await browser.storage.local.set({ [`advice:${room}`]: kept });
    return advice;
  }

  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'save') return serial(() => save(msg));
    if (msg.type === 'export-all') return serial(exportAll);
    if (msg.type === 'import-history') return serial(() => mergeHistory(msg));
    if (msg.type === 'lookup') return lookup(msg);
    if (msg.type === 'advise') return advise(msg);
    if (msg.type === 'reach') return Promise.resolve(VGC.reach(msg, globalThis.SmogonCalc));
    if (msg.type === 'insights') return Promise.resolve(VGC.insights(msg, globalThis.SmogonCalc));
    return undefined;
  });
})();
