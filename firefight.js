/*
 * SPACE COMMANDO – FIREFIGHT
 *
 * A repeatable wave-survival mode on seeded arenas, separate from the
 * campaign. This file is data and pure functions: each destination's
 * standalone kit and five-wave compositions, the arena generator, the
 * arena checks layered on the mission validator, a known-safe arena per
 * destination, and the deterministic wave schedule. index.js runs the
 * mode (the wave director, HUD and results).
 *
 * Arenas are built in the authored-mission format (station-layout.js
 * compiles and validates them) from bays: a safe starting bay with a
 * recovery point and two ladders, and seeded bays of stage-compatible
 * types with platforms, ladders and cover. The floor is one continuous
 * route; the upper platforms form a second route above it, joined to the
 * floor at several ladders, so the arena always has a loop. Arenas have no
 * doors. Spawn lanes sit at the arena ends and on the bays' platforms,
 * never near the start.
 *
 * Same seed, difficulty and VERSION: same geometry and the same scheduled
 * wave roster. Change VERSION whenever either would change.
 */
(function (root) {
  'use strict';

  const VERSION = 1;
  const L0 = 528, L1 = 388, L2 = 248;
  const BAY = 600;
  const WAVE_COUNT = 5;

  function mulberry32(a) {
    return function () {
      a |= 0; a = (a + 0x6D2B79F5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }
  const hash = text => { let h = 0x811c9dc5; for (const c of text) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193); return h >>> 0; };

  // Each destination's standalone kit: never the campaign's loadout.
  const KITS = {
    station: { health: 100, gold: 40, weapon: 'rifle', owned: ['pistol', 'rifle'], clip: { pistol: 12, rifle: 50 }, reserve: { pistol: 36, rifle: 100 }, grenades: 3 },
    jungle: { health: 100, gold: 60, weapon: 'rifle', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 36, rifle: 100, shotgun: 15 }, grenades: 3 },
    cyber: { health: 100, gold: 60, weapon: 'shotgun', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 36, rifle: 100, shotgun: 20 }, grenades: 3 },
    desert: { health: 100, gold: 80, weapon: 'laser', owned: ['pistol', 'rifle', 'laser'], clip: { pistol: 12, rifle: 50, laser: 30 }, reserve: { pistol: 36, rifle: 100, laser: 60 }, grenades: 3 }
  };

  // Five waves per destination, drawn only from that stage's registry entry
  // (story.js ENEMIES). Counts are Normal; difficulty scales them. `every`
  // is the spawn cadence in ms; the last wave is the readable finale.
  const WAVES = {
    station: [
      { label: 'Breach', mix: { zombie: 6 }, every: 1500 },
      { label: 'Echoes', mix: { zombie: 6, ghost: 3 }, every: 1400 },
      { label: 'Sentry line', mix: { robot: 4, zombie: 4, ghost: 2 }, every: 1350 },
      { label: 'Ravel push', mix: { alien: 5, robot: 3, ghost: 3 }, every: 1250 },
      { label: 'Last stand', mix: { zombie: 6, alien: 4, robot: 4, ghost: 3 }, every: 1100, final: true }
    ],
    jungle: [
      { label: 'Tracks', mix: { 'jungle-dinosaur': 2, 'jungle-dark-elf': 2 }, every: 2200 },
      { label: 'Rangers', mix: { 'jungle-dark-elf': 5 }, every: 1700 },
      { label: 'Pack', mix: { 'jungle-dinosaur': 3, 'jungle-dark-elf': 3 }, every: 1800 },
      { label: 'Crossfire', mix: { 'jungle-dinosaur': 2, 'jungle-dark-elf': 6 }, every: 1500 },
      { label: 'Apex hunt', mix: { 'jungle-dinosaur': 4, 'jungle-dark-elf': 6 }, every: 1400, final: true }
    ],
    cyber: [
      { label: 'Toll', mix: { 'cybercity-thug': 5 }, every: 1600 },
      { label: 'Patrol', mix: { 'cybercity-police': 4, 'cybercity-thug': 3 }, every: 1500 },
      { label: 'Shakedown', mix: { 'cybercity-thug': 6, 'cybercity-police': 3 }, every: 1350 },
      { label: 'Response', mix: { 'cybercity-police': 6, 'cybercity-thug': 4 }, every: 1250 },
      { label: 'Lockdown', mix: { 'cybercity-thug': 7, 'cybercity-police': 6 }, every: 1100, final: true }
    ],
    desert: [
      { label: 'Scouts', mix: { 'jungle-dark-elf': 4 }, every: 1700 },
      { label: 'Wardens', mix: { 'jungle-dark-elf': 4, robot: 2 }, every: 1600 },
      { label: 'Ambush', mix: { 'jungle-dark-elf': 6, robot: 2 }, every: 1400 },
      { label: 'Sentinels', mix: { 'jungle-dark-elf': 7, robot: 3 }, every: 1300 },
      { label: 'Guardians wake', mix: { 'jungle-dark-elf': 8, robot: 4 }, every: 1200, final: true }
    ]
  };
  const SCALE = { easy: 0.75, normal: 1, hard: 1.3 };
  // Alive at once (living opponents), by difficulty.
  const ALIVE_CAP = { easy: 4, normal: 6, hard: 8 };
  // Between waves: the restock pause and the opening countdown, ms.
  const INTERMISSION_MS = 7000;
  const INTRO_MS = 3000;

  // Per destination: the bay types it uses, its interior style and cover
  // records sized to its art (the cover sprites' aspect ratios).
  const STAGE = {
    station: { style: 'deck', bays: ['deck', 'catwalks', 'split', 'gallery'], cover: [['crate', 42, 22], ['barricade', 70, 26], ['shield', 36, 34]] },
    jungle: { style: 'open', bays: ['catwalks', 'split', 'gallery', 'deck'], cover: [['crate', 45, 22], ['barricade', 52, 26], ['shield', 84, 34]] },
    cyber: { style: 'open', bays: ['deck', 'gallery', 'catwalks', 'split'], cover: [['crate', 41, 30], ['barricade', 64, 26], ['shield', 43, 40]] },
    desert: { style: 'open', bays: ['split', 'deck', 'gallery', 'catwalks'], cover: [['crate', 34, 31], ['barricade', 68, 26], ['shield', 37, 34]] }
  };

  // A bay at x of a given type: its solids, ladders and platform spots (for
  // lanes). Every type keeps an upper surface within 60 of both bay edges,
  // so the upper route runs the whole arena, and every ladder lands with
  // room on both sides.
  function bay(type, x, rng) {
    const pick = (a, b) => Math.round(a + rng() * (b - a));
    const solids = [], ladders = [], spots = [];
    if (type === 'start') {
      // A broad deck over the start with a ladder at each end: a loop of its own.
      solids.push(['slab', x + 20, L1, 560]);
      ladders.push([x + 60, L1, L0], [x + 520, L1, L0]);
    } else if (type === 'deck') {
      solids.push(['slab', x + 20, L1, 560]);
      ladders.push([pick(x + 70, x + 220), L1, L0]);
      spots.push([pick(x + 300, x + 500), L1]);
    } else if (type === 'catwalks') {
      // Two catwalks with a jump between; sometimes a high catwalk over the first.
      solids.push(['catwalk', x, L1, 270], ['catwalk', x + 340, L1, 260]);
      ladders.push([rng() < 0.5 ? x + 60 : x + 500, L1, L0]);
      if (rng() < 0.6) { solids.push(['catwalk', x + 120, L2, 260]); ladders.push([x + 180, L2, L1]); spots.push([x + 300, L2]); }
      spots.push([x + 420, L1]);
    } else if (type === 'split') {
      // A deck with a high catwalk over one side, its floor ladder on the other.
      solids.push(['slab', x + 20, L1, 560]);
      if (rng() < 0.5) { solids.push(['catwalk', x + 60, L2, 260]); ladders.push([x + 120, L2, L1], [x + 460, L1, L0]); spots.push([x + 240, L2]); }
      else { solids.push(['catwalk', x + 280, L2, 260]); ladders.push([x + 470, L2, L1], [x + 110, L1, L0]); spots.push([x + 340, L2]); }
    } else if (type === 'gallery') {
      // Two catwalks under a long high gallery.
      solids.push(['catwalk', x + 20, L1, 250], ['catwalk', x + 350, L1, 230], ['slab', x + 150, L2, 300]);
      ladders.push([x + 190, L2, L1], [x + 500, L1, L0]);
      spots.push([pick(x + 260, x + 400), L2]);
    }
    return { solids, ladders, spots };
  }

  // Cover on the floor, clear of ladder feet, of lane spots and of each other.
  function addCover(stage, solids, ladders, x0, rng, count, keepClear = []) {
    const kinds = STAGE[stage].cover;
    const placed = [];
    for (let n = 0, tries = 0; n < count && tries < 30; tries++) {
      const [kind, w, h] = kinds[Math.floor(rng() * kinds.length)];
      const x = Math.round(x0 + 120 + rng() * (BAY - 240 - w));
      const clear = ladders.every(([lx]) => x + w < lx - 44 || x > lx + 16 + 44) && placed.every(([px, pw]) => x + w < px - 60 || x > px + pw + 60)
        && keepClear.every(([a, b]) => x + w < a || x > b);
      if (!clear) continue;
      solids.push([kind, x, L0, w, h]);
      placed.push([x, w]);
      n++;
    }
  }

  // The arena for a seed: 5 or 6 bays, the start bay in an inner position,
  // seeded bay types (no type twice in a row) and lanes.
  function generate(stage, seed) {
    const rng = mulberry32((seed ^ hash(`ff:${stage}:${VERSION}`)) >>> 0);
    const count = rng() < 0.5 ? 5 : 6;
    const startIndex = 1 + Math.floor(rng() * (count - 2));
    const width = count * BAY;
    const pool = STAGE[stage].bays;
    const rooms = [];
    const lanes = [];
    let last = null;
    for (let i = 0; i < count; i++) {
      const x = i * BAY;
      let type = 'start';
      if (i !== startIndex) { do type = pool[Math.floor(rng() * pool.length)]; while (type === last && pool.length > 1); }
      last = type;
      const b = bay(type, x, rng);
      // A floor lane mid-bay, by seed, in bays at least two from the start.
      const floorLane = Math.abs(i - startIndex) >= 2 && rng() < 0.5;
      if (floorLane) lanes.push({ x: x + 280, y: L0, room: `bay-${i}` });
      if (type === 'start') {
        b.solids.push(['barricade', x + 150, L0, STAGE[stage].cover[1][1], STAGE[stage].cover[1][2]], ['barricade', x + 450 - STAGE[stage].cover[1][1], L0, STAGE[stage].cover[1][1], STAGE[stage].cover[1][2]]);
      } else addCover(stage, b.solids, b.ladders, x, rng, 1 + Math.floor(rng() * 2), floorLane ? [[x + 220, x + 372]] : []);
      const room = {
        id: `bay-${i}`, label: type === 'start' ? 'Start' : `Bay ${i + 1}`, style: STAGE[stage].style, bounds: [x, 0, x + BAY, L0], floor: L0, ceiling: null,
        solids: b.solids, ladders: b.ladders, kind: type, recovery: type === 'start'
      };
      rooms.push(room);
      if (type !== 'start') for (const spot of b.spots) lanes.push({ x: spot[0], y: spot[1], room: room.id });
    }
    // Floor lanes: both arena ends and, by seed, inside the outer bays.
    lanes.push({ x: 40, y: L0, room: 'bay-0' }, { x: width - 72, y: L0, room: `bay-${count - 1}` });
    const startX = startIndex * BAY + 284;
    // Lanes keep away from the start and are ordered by seed.
    const fair = lanes.filter(l => Math.abs(l.x - startX) >= 420);
    for (let i = fair.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [fair[i], fair[j]] = [fair[j], fair[i]]; }
    return mission(stage, seed, rooms, fair, startX, startIndex, width, false);
  }

  function mission(stage, seed, rooms, lanes, startX, startIndex, width, safe) {
    // Lanes become an encounter set that never runs on its own (no steps),
    // so the validator checks each one is reachable and the game maps it to
    // a navigation region.
    for (const room of rooms) {
      const mine = lanes.filter(l => l.room === room.id).map(l => [l.x, l.y]);
      room.encounters = mine.length ? [{ steps: [], budget: 0, cap: 0, every: 0, roster: {}, entries: mine }] : [];
    }
    const sx = startIndex * BAY;
    return {
      id: `firefight-${stage}`, version: VERSION, arena: true, seed, safe,
      world: { width },
      roster: {},
      start: { x: startX, y: L0 },
      // The validator needs an exit; FIREFIGHT never shows or uses it.
      exit: { x0: width - 150, x1: width - 10, y: L0, label: '' },
      rooms, connectors: [], lanes,
      recovery: [[sx + 300, L0], [sx + 300, L1]],
      startBay: startIndex
    };
  }

  // The known-safe arena per destination: five bays, start in the middle,
  // fixed bay types and lanes. The node checks validate all four.
  function safeArena(stage) {
    const rng = mulberry32(hash(`ff-safe:${stage}`));
    const types = ['deck', 'catwalks', 'start', 'split', 'deck'];
    const rooms = types.map((type, i) => {
      const x = i * BAY;
      const b = bay(type, x, () => 0.25);
      if (type === 'start') b.solids.push(['barricade', x + 150, L0, STAGE[stage].cover[1][1], STAGE[stage].cover[1][2]], ['barricade', x + 450 - STAGE[stage].cover[1][1], L0, STAGE[stage].cover[1][1], STAGE[stage].cover[1][2]]);
      else addCover(stage, b.solids, b.ladders, x, rng, 1);
      return { id: `bay-${i}`, label: type === 'start' ? 'Start' : `Bay ${i + 1}`, style: STAGE[stage].style, bounds: [x, 0, x + BAY, L0], floor: L0, ceiling: null,
        solids: b.solids, ladders: b.ladders, kind: type, recovery: type === 'start' };
    });
    const lanes = [{ x: 40, y: L0, room: 'bay-0' }, { x: 3000 - 72, y: L0, room: 'bay-4' }, { x: 400, y: L1, room: 'bay-0' }, { x: 2600, y: L1, room: 'bay-4' }];
    return mission(stage, 0, rooms, lanes, 2 * BAY + 284, 2, 3000, true);
  }

  // Arena checks beyond the mission validator, on its built layout and graph:
  // two connected routes (the floor, and the upper platforms end to end
  // without touching it), a loop (the upper route meets the floor at ladders
  // at least a bay apart), a safe start (no lane within 420; a recovery
  // point in reach), and fair lanes (reachable, mapped to a region, at
  // least three of them, on both sides of the start).
  function checkArena(layout, m, SS) {
    const reasons = [];
    if (!layout.report.ok) reasons.push(...layout.report.reasons);
    const g = layout.graph;
    if (!g) return reasons.concat('not validated');
    const { surfaces, edges } = g;
    const upper = surfaces.filter(s => s.y < L0 - 60 && !s.roles?.has?.('cover'));
    const upperIds = new Set(upper.map(s => s.id));
    const left = upper.slice().sort((a, b) => a.x0 - b.x0)[0], right = upper.slice().sort((a, b) => b.x1 - a.x1)[0];
    if (!left || !right) reasons.push('no upper route');
    else {
      const seen = new Set([left.id]), queue = [left.id];
      while (queue.length) for (const e of edges[queue.shift()]) if (e.safe && upperIds.has(e.to) && !seen.has(e.to)) { seen.add(e.to); queue.push(e.to); }
      if (!seen.has(right.id)) reasons.push(`upper route breaks between ${Math.round(left.x0)} and ${Math.round(right.x1)}`);
      if (left.x0 > BAY || right.x1 < m.world.width - BAY) reasons.push('upper route does not span the arena');
    }
    const joins = layout.ladders.filter(l => Math.abs(l.bottom - L0) < 1).map(l => l.x).sort((a, b) => a - b);
    if (joins.length < 2 || joins.at(-1) - joins[0] < BAY) reasons.push('no loop: fewer than two floor ladders a bay apart');
    const start = m.start.x;
    if (m.lanes.some(l => Math.abs(l.x - start) < 420)) reasons.push('a lane within 420 of the start');
    const mapped = (layout.encounters || []);
    if (mapped.length !== m.lanes.length) reasons.push(`lanes off the navigation regions (${mapped.length}/${m.lanes.length})`);
    if (m.lanes.length < 3 || !m.lanes.some(l => l.x < start) || !m.lanes.some(l => l.x > start)) reasons.push('too few lanes, or all on one side');
    const startS = SS.surfaceUnder(surfaces, start - 16, 32, m.start.y);
    const fromStart = startS ? SS.reach(edges, startS.id, false, true) : new Set();
    for (const [x, y] of m.recovery) {
      const su = SS.surfaceUnder(surfaces, x, 32, y);
      if (!su || !fromStart.has(su.id)) reasons.push(`recovery point ${x},${y} unreachable`);
    }
    return reasons;
  }

  // Build an arena: the seed's arena if it validates, else up to five
  // derived seeds, else the known-safe arena. Always returns a layout.
  const ATTEMPTS = 6;
  function build(stage, seed, SS, config) {
    const tried = [];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const s = attempt ? (seed + Math.imul(attempt, 0x9E3779B9)) >>> 0 : seed >>> 0;
      try {
        const m = generate(stage, s);
        const layout = SS.buildAuthored(m, config, { validate: true });
        const reasons = checkArena(layout, m, SS);
        if (!reasons.length) return { layout, mission: m, seed, attempt, fallback: false, tried };
        tried.push({ seed: s, reasons: reasons.slice(0, 3) });
      } catch (error) { tried.push({ seed: s, reasons: [error.message] }); }
    }
    const m = safeArena(stage);
    return { layout: SS.buildAuthored(m, config, { validate: true }), mission: m, seed, attempt: ATTEMPTS, fallback: true, tried };
  }

  // The scheduled roster: per wave, the opponents in spawn order. Seeded by
  // seed, difficulty and VERSION only; `allowed` (the stage's registry
  // entry) filters it, so nothing outside the stage can be scheduled.
  function schedule(stage, seed, difficulty, allowed) {
    const rng = mulberry32((seed ^ hash(`ff-waves:${stage}:${difficulty}:${VERSION}`)) >>> 0);
    const scale = SCALE[difficulty] || 1;
    return WAVES[stage].map((wave, index) => {
      const list = [];
      for (const [type, n] of Object.entries(wave.mix)) {
        if (allowed && !allowed.includes(type)) continue;
        for (let k = 0; k < Math.max(1, Math.round(n * scale)); k++) list.push(type);
      }
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      return { index, label: wave.label, final: Boolean(wave.final), every: wave.every, list, laneShift: Math.floor(rng() * 1000) };
    });
  }

  root.SpaceFirefight = { VERSION, WAVE_COUNT, KITS, WAVES, SCALE, ALIVE_CAP, INTERMISSION_MS, INTRO_MS, STAGE, generate, safeArena, checkArena, build, schedule, mulberry32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceFirefight;
})(typeof window !== 'undefined' ? window : globalThis);
