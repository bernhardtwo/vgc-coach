// Set probabilities for one rival Pokémon. Pure functions, probabilities in 0..1.
// Cascade: open team sheet > revealed this game > own history smoothed with the
// next source (Smogon usage, else inferred STAB) > Smogon usage.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const SLOTS = 4;

  // Ways to fill `slots` with the given odds (elementary symmetric polynomial).
  function fill(odds, slots) {
    const ways = [1, ...Array(slots).fill(0)];
    for (const w of odds) for (let k = slots; k > 0; k--) ways[k] += ways[k - 1] * w;
    return ways[slots];
  }

  // rows: [{ id, p }] with p = share of sets that carry the move. With reveals,
  // each move is taken as independent and conditioned on a set of exactly four,
  // so a move on 99% of the sets stays near 99% whatever else was seen. Smogon
  // does not publish which moves go together, so it remains an approximation.
  function conditionMoves(rows, revealed) {
    const known = new Map(revealed.map((name) => [toID(name), name]));
    const sure = [...known].map(([id, name]) => ({ id, name, p: 1, confirmed: true }));
    const slots = SLOTS - known.size;
    if (slots <= 0) return sure;
    const rest = rows.filter((r) => !known.has(r.id) && r.p > 0);
    if (!known.size) return rest.map((r) => ({ ...r, confirmed: false }));

    const odds = rest.map((r) => Math.min(r.p, 0.999)).map((p) => p / (1 - p));
    // moves that are not listed, as several rare ones
    let unlisted = SLOTS - rows.reduce((s, r) => s + r.p, 0);
    const rare = [];
    for (; unlisted > 1e-9; unlisted -= 0.04) {
      const p = Math.min(0.04, unlisted);
      rare.push(p / (1 - p));
    }
    const all = [...odds, ...rare];
    const total = fill(all, slots);
    return sure.concat(
      rest
        .map((r, i) => ({
          ...r,
          p: total > 0 ? (odds[i] * fill(all.filter((_, k) => k !== i), slots - 1)) / total : 1,
          confirmed: false,
        }))
        .sort((a, b) => b.p - a.p),
    );
  }

  // Usage of a species given what is known of it: Smogon counts each Mega apart
  // from its base. A Mega seen, or its stone, leaves only that Mega; any other
  // item leaves only the base; otherwise all are mixed by their number of sets.
  // Same as usage_entry in src/coach/priors.py.
  function usageFor({ base, megas, item, forme }) {
    const list = megas || [];
    const abilities = (base && base.abilities) || []; // a Mega's ability is not the base forme's
    const seen = list.find((m) => toID(m.name) === toID(forme))
      || (item && list.find((m) => m.items && m.items[0] && toID(m.items[0].name) === toID(item)));
    if (seen) return { ...seen, abilities };
    if (item || !list.length) return base || null;
    const entries = [base, ...list].filter(Boolean);
    if (entries.length === 1) return { ...entries[0], abilities };
    const size = (e) => e.n || 1;
    const total = entries.reduce((s, e) => s + size(e), 0);
    const merge = (key, idOf) => {
      const out = new Map();
      for (const e of entries) {
        for (const r of e[key] || []) {
          const id = idOf(r);
          const row = out.get(id) || { ...r, pct: 0 };
          row.pct += (r.pct * size(e)) / total;
          out.set(id, row);
        }
      }
      return byP([...out.values()].map((r) => ({ ...r, p: r.pct }))).map(({ p, ...r }) => r);
    };
    const spread = (r) => JSON.stringify([r.nature, Object.entries(r.sp).sort()]);
    return {
      name: (base || entries[0]).name,
      n: total,
      mix: entries.map((e) => ({ name: e.name, pct: size(e) / total })),
      items: merge('items', (r) => r.name),
      abilities,
      moves: merge('moves', (r) => r.name),
      natures: merge('natures', (r) => r.name),
      spreads: merge('spreads', spread),
    };
  }

  // One-of-N field (item, ability). Excluded ids (Item Clause) lose their mass.
  function conditionSingle(rows, revealed, excluded) {
    if (revealed) return [{ id: toID(revealed), name: revealed, p: 1, confirmed: true, source: 'revealed' }];
    const gone = excluded || new Set();
    const lost = rows.filter((r) => gone.has(r.id)).reduce((s, r) => s + r.p, 0);
    const kept = rows.filter((r) => !gone.has(r.id));
    const scale = lost > 0 && lost < 1 ? 1 / (1 - lost) : 1;
    return kept.map((r) => ({ ...r, p: Math.min(1, r.p * scale), confirmed: false }));
  }

  // Top spreads; with a known nature they are renormalized inside that nature.
  function conditionSpreads(spreads, natures, nature, top) {
    const rows = nature ? spreads.filter((s) => toID(s.nature) === toID(nature)) : spreads;
    let total = 100;
    if (nature) {
      const row = (natures || []).find((n) => toID(n.name) === toID(nature));
      total = Math.max(row ? row.pct : 0, rows.reduce((s, r) => s + r.pct, 0));
    }
    return rows.slice(0, top || 3).map((s) => ({ nature: s.nature, sp: s.sp, p: total ? s.pct / total : 0 }));
  }

  // A forme with one legal ability: certain, but not seen. Base forme and Mega
  // are judged apart, each with its own list.
  function uniqueAbility(possible) {
    if (!possible || possible.length !== 1) return null;
    return [{ id: toID(possible[0]), name: possible[0], p: 1, confirmed: true, source: 'unique' }];
  }

  // Ability of the forme on the field when it is not the base one.
  function formeAbility(possible, revealed) {
    if (revealed) return [{ id: toID(revealed), name: revealed, p: 1, confirmed: true, source: 'revealed' }];
    return uniqueAbility(possible) || [];
  }

  const fromPct = (rows) => (rows || []).map((r) => ({ id: toID(r.name), p: r.pct / 100 }));
  const byP = (rows) => rows.sort((a, b) => b.p - a.p);

  // p = (count + k * prior) / (n + k): n observations against a prior worth k.
  function smooth(prior, counts, n, k) {
    if (!n) return prior;
    const base = new Map(prior.map((r) => [r.id, r]));
    const ids = new Set([...base.keys(), ...Object.keys(counts || {})]);
    return byP([...ids].map((id) => {
      const count = (counts && counts[id]) || 0;
      return { id, ...base.get(id), p: (count + k * (base.has(id) ? base.get(id).p : 0)) / (n + k), count, n };
    }));
  }

  // A sheet is a whole set: a move that is not on it is evidence against it.
  // Moves seen without a sheet are a lower bound, so they only raise.
  function smoothMoves(prior, h, k) {
    const sheets = smooth(prior, h.otsMoves, h.nOts, k);
    const seen = {};
    for (const [id, c] of Object.entries(h.moves || {})) {
      const only = c - ((h.otsMoves && h.otsMoves[id]) || 0);
      if (only > 0) seen[id] = only;
    }
    const raised = new Map(smooth(sheets, seen, h.n - h.nOts, k + h.nOts).map((r) => [r.id, r]));
    const before = new Map(sheets.map((r) => [r.id, r]));
    const ids = new Set([...before.keys(), ...Object.keys(seen)]);
    return byP([...ids].map((id) => {
      const [a, b] = [before.get(id), seen[id] ? raised.get(id) : null];
      return !a || (b && b.p > a.p) ? b : a;
    }));
  }

  // known: { moves, item, ability, nature, ots } ; usage, history and stab may be null.
  function estimate({ known, usage, history, usageLabel, excludedItems, possibleAbilities, stab, historyK }) {
    const spreadsOf = (nature) =>
      usage ? conditionSpreads(usage.spreads || [], usage.natures, nature) : [];
    const spreadSource = usage ? usageLabel : 'sin datos públicos';

    if (known.ots) {
      const sure = (name) => ({ id: toID(name), name, p: 1, confirmed: true, source: 'ots' });
      return {
        source: 'OTS',
        n: null,
        kind: 'ots',
        moves: known.ots.moves.map(sure),
        items: known.ots.item ? [sure(known.ots.item)] : [],
        abilities: known.ots.ability ? [sure(known.ots.ability)] : [],
        nature: known.ots.nature || null,
        spreads: spreadsOf(known.ots.nature),
        spreadSource: usage && known.ots.nature ? `${spreadSource}, filtrado por ${known.ots.nature}` : spreadSource,
      };
    }

    const past = history && history.n ? history : null;
    const k = historyK ?? 3;
    const prior = usage ? fromPct(usage.moves) : past ? fromPct(stab) : [];
    const rates = past ? smoothMoves(prior, past, k) : prior;
    // without usage, seen moves are only a lower bound: not renormalized
    const lowerBound = Boolean(past && !usage && !past.nOts);
    const moves = lowerBound ? mergeSeen(rates, known.moves) : conditionMoves(rates, known.moves);
    const single = (field, counts, n) => {
      const base = fromPct(usage && usage[field]);
      return past ? smooth(base, counts, n, k) : base;
    };
    const items = conditionSingle(single('items', past && past.items, past && past.nItem), known.item, excludedItems);
    let abilities = conditionSingle(single('abilities', past && past.abilities, past && past.nAbility), known.ability);
    let [source, kind, n] = usage ? [usageLabel, 'smogon', usage.n ?? null] : ['sin datos públicos', 'none', null];
    if (past) {
      const from = usage ? usageLabel : prior.length ? 'STAB inferido' : null;
      source = `historial n=${past.n}${from ? ` + prior (${from})` : ', sin prior'}`;
      [kind, n] = ['history', null];
    }
    if (!known.ability) abilities = uniqueAbility(possibleAbilities) || abilities;
    return {
      source,
      kind,
      n,
      lowerBound,
      moves,
      items,
      abilities,
      nature: null,
      spreads: spreadsOf(null),
      spreadSource,
    };
  }

  function mergeSeen(rows, revealed) {
    const ids = new Set(revealed.map(toID));
    return revealed
      .map((name) => ({ id: toID(name), name, p: 1, confirmed: true }))
      .concat(ids.size >= SLOTS ? [] : rows.filter((r) => !ids.has(r.id)).map((r) => ({ ...r, confirmed: false })));
  }

  Object.assign(VGC, { conditionMoves, formeAbility, uniqueAbility, conditionSingle, conditionSpreads, smoothMoves, usageFor, estimate });
})();
