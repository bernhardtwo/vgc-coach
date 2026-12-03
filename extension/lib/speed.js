// Champions speed: 1 SP = +1 at level 50 (ADR-0010), then in-battle modifiers.
(function () {
  'use strict';
  const VGC = (globalThis.VGC = globalThis.VGC || {});
  const { toID } = VGC;

  const FASTER = new Set(['timid', 'hasty', 'jolly', 'naive']);
  const SLOWER = new Set(['brave', 'relaxed', 'quiet', 'sassy']);
  const ITEMS = { choicescarf: 1.5, ironball: 0.5, machobrace: 0.5, poweranklet: 0.5 };
  const WEATHER_ABILITY = {
    swiftswim: ['raindance', 'primordialsea'],
    chlorophyll: ['sunnyday', 'desolateland'],
    sandrush: ['sandstorm'],
    slushrush: ['snow', 'snowscape', 'hail'],
  };
  const COVERAGE = 0.95;

  function natureMult(nature) {
    const id = toID(nature);
    return FASTER.has(id) ? 1.1 : SLOWER.has(id) ? 0.9 : 1;
  }

  function statSpeed(base, sp, nature) {
    return Math.floor((Math.floor((2 * base + 31) / 2) + sp + 5) * natureMult(nature));
  }

  // Unmodified range of a rival. With spreads: the most common ones that cover
  // 95% of what is listed. Without: everything the species (and nature) allows.
  function speedRange(base, spreads, nature) {
    const rows = (spreads || [])
      .filter((s) => !nature || toID(s.nature) === toID(nature))
      .map((s) => ({ v: statSpeed(base, s.sp.spe || 0, s.nature), w: s.pct }))
      .sort((a, b) => b.w - a.w);
    const total = rows.reduce((s, r) => s + r.w, 0);
    if (!total) {
      return {
        min: statSpeed(base, 0, nature || 'brave'),
        max: statSpeed(base, 32, nature || 'timid'),
        source: 'posible',
      };
    }
    let mass = 0;
    const kept = [];
    for (const r of rows) {
      if (mass / total >= COVERAGE) break;
      kept.push(r.v);
      mass += r.w;
    }
    return { min: Math.min(...kept), max: Math.max(...kept), source: 'usage' };
  }

  // mods: { boost, item, itemLost, ability, status, tailwind, weather, terrain }
  function applySpeed(value, mods) {
    let v = value;
    const b = mods.boost || 0;
    v = Math.floor(b >= 0 ? (v * (2 + b)) / 2 : (v * 2) / (2 - b));
    v = Math.floor(v * (ITEMS[toID(mods.item)] || 1));
    const ability = toID(mods.ability);
    if ((WEATHER_ABILITY[ability] || []).includes(mods.weather)) v *= 2;
    if (ability === 'surgesurfer' && mods.terrain === 'electricterrain') v *= 2;
    if (ability === 'unburden' && mods.itemLost) v *= 2;
    if (ability === 'quickfeet' && mods.status) v = Math.floor(v * 1.5);
    else if (mods.status === 'par') v = Math.floor(v / 2);
    if (mods.tailwind) v *= 2;
    return v;
  }

  // Who acts first between a rival range and my value, Trick Room included.
  function compareSpeed(range, mine, trickRoom) {
    if (range.min > mine) return trickRoom ? 'after' : 'before';
    if (range.max < mine) return trickRoom ? 'before' : 'after';
    if (range.min === mine && range.max === mine) return 'tie';
    return 'unknown';
  }

  Object.assign(VGC, { statSpeed, speedRange, applySpeed, compareSpeed });
})();
