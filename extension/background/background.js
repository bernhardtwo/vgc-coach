'use strict';
(function () {
  const { emptyHistory, addSightings, importHistory, toID } = globalThis.VGC;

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
    const history = await getHistory();
    addSightings(history, record.id, record.rivalSets);
    await browser.storage.local.set({ [key]: record, history });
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
    await browser.storage.local.set({ history });
    return { added };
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

  browser.runtime.onMessage.addListener((msg) => {
    if (msg.type === 'save') return serial(() => save(msg));
    if (msg.type === 'export-all') return serial(exportAll);
    if (msg.type === 'import-history') return serial(() => mergeHistory(msg));
    if (msg.type === 'lookup') return lookup(msg);
    return undefined;
  });
})();
