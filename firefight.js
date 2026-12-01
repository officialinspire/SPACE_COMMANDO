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
    desert: { health: 100, gold: 80, weapon: 'laser', owned: ['pistol', 'rifle', 'laser'], clip: { pistol: 12, rifle: 50, laser: 30 }, reserve: { pistol: 36, rifle: 100, laser: 60 }, grenades: 3 },
    // Arctic Base: armoured Sentries in the galleries, Breach Infantry on the floor: the rifle and the shotgun.
    'arctic-base': { health: 100, gold: 60, weapon: 'rifle', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 36, rifle: 120, shotgun: 20 }, grenades: 3 }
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
    ],
    // Arctic Base: Breach Infantry come over the snowfield and through the
    // cargo door; Sentries take the galleries and press in.
    'arctic-base': [
      { label: 'Whiteout', mix: { zombie: 6 }, every: 1500 },
      { label: 'Intake breach', mix: { zombie: 5, robot: 2 }, every: 1450 },
      { label: 'Sentry line', mix: { robot: 4, zombie: 4 }, every: 1400 },
      { label: 'Generator push', mix: { zombie: 7, robot: 3 }, every: 1250 },
      { label: 'Radar lockdown', mix: { zombie: 7, robot: 5 }, every: 1150, final: true }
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

  // ---------------------------------------------------------------------
  // ARCTIC BASE: an authored outpost, read left to right. Four rooms of 1000:
  //   tundra-approach  an exposed snowfield behind fence cover; a short
  //                    exterior ledge by the outpost wall starts the upper route
  //   cargo-intake     the cargo door (a choke point: the floor passes under its
  //                    lintel; the blast-door leaf stays open, so there is no
  //                    moving door to bypass) and the upper loading gallery over
  //                    it; the resupply station (the start bay for Survival)
  //   generator-hall   the floor route past the generators and the interior
  //                    service catwalk around them, with a high maintenance deck
  //   radar-control    the raised control deck and the radar platform above it,
  //                    and the extraction airlock at the far end
  // The upper and lower routes meet at six ladders and at the drops off the
  // ledge and deck ends. A seed varies the fence and cover sockets, which
  // lanes are live and which objective sockets are used; the rooms, their
  // order and their routes never change. Starts by type: Survival at the
  // resupply station; Capture the Flag and Infiltrate at the tundra end.
  const ARCTIC = {
    W: 4000,
    rooms: [
      { id: 'tundra-approach', label: 'Tundra approach', x: 0, style: 'open', painting: 'tundra-approach', exterior: true },
      { id: 'cargo-intake', label: 'Cargo intake', x: 1000, style: 'deck', painting: 'cargo-intake' },
      { id: 'generator-hall', label: 'Generator hall', x: 2000, style: 'deck', painting: 'generator-hall' },
      { id: 'radar-control', label: 'Radar control and extraction', x: 3000, style: 'deck', painting: 'radar-control-and-extraction' }
    ],
    // Fence and cover sockets per room: [kind, x, w, h]; a seed keeps `keep` of each room's.
    cover: {
      'tundra-approach': { keep: [2, 3], sockets: [['barricade', 190, 66, 28], ['barricade', 360, 66, 28], ['barricade', 540, 66, 28], ['shield', 660, 44, 30]] },
      'cargo-intake': { keep: [1, 2], sockets: [['crate', 1320, 46, 22], ['shield', 1800, 40, 30], ['crate', 1580, 46, 22]] },
      'generator-hall': { keep: [2, 2], sockets: [['crate', 2230, 46, 22], ['shield', 2560, 40, 30], ['crate', 2760, 46, 22]] },
      'radar-control': { keep: [1, 2], sockets: [['shield', 3380, 40, 30], ['crate', 3700, 46, 22], ['crate', 3200, 46, 22]] }
    },
    // Lane sockets: exterior (the snowfield), gallery (the upper routes) and interior floor; a seed keeps some of each.
    lanes: {
      exterior: { keep: [2, 3], sockets: [[40, L0, 'tundra-approach'], [270, L0, 'tundra-approach'], [470, L0, 'tundra-approach']] },
      gallery: { keep: [3, 4], sockets: [[1880, L1, 'cargo-intake'], [2290, L1, 'generator-hall'], [2560, L2, 'generator-hall'], [3120, L1, 'radar-control'], [3330, L2, 'radar-control']] },
      interior: { keep: [1, 2], sockets: [[2700, L0, 'generator-hall'], [3830, L0, 'radar-control']] }
    },
    // Objective sockets; a seed picks one of each list.
    sockets: {
      ctf: { playerBase: [[110, L0], [140, L0]], enemyBase: [[3860, L0], [3780, L0]] },
      infiltrate: { targets: [[[1400, L1], [1860, L0]], [[2520, L2], [2240, L0], [2820, L1]], [[3320, L2], [3160, L1], [3650, L0]]], extract: [[3900, L0]] }
    },
    // Set dressing per room (index.js room decor: [layer, set:piece, x, base y, height, opts]).
    // Back pieces are toned down; 'lit' pieces are landmarks (the cargo door,
    // the resupply station, the extraction airlock); none is solid.
    decor: {
      'tundra-approach': [
        ['back', 'arctic:floodlight', 110, L0, 120], ['back', 'arctic:floodlight', 610, L0, 120],
        ['back', 'arctic:utility-sled', 430, L0, 36], ['back', 'arctic:frost-patch', 250, L0 + 3, 18], ['back', 'arctic:frost-patch', 720, L0 + 3, 16, { flip: true }],
        ['back', 'kit:snowbank', 0, L0 + 2, 46], ['back', 'arctic:ice-cables', 820, L1 - 64, 26, { hang: true }],
        ['back', 'kit:exterior-wall', 860, L1, 100]
      ],
      'cargo-intake': [
        ['lit', 'kit:door-frame', 976, L0, 132], ['back', 'kit:door-leaf', 984, L1 - 96, 90],
        ['back', 'arctic:supply-locker', 1090, L0, 62], ['lit', 'arctic:resupply-station', 1470, L0, 46],
        ['back', 'arctic:utility-sled', 1640, L0, 32], ['back', 'arctic:ice-cables', 1380, L1 + 12, 24, { hang: true }],
        ['back', 'kit:service-hatch', 1880, L1, 70]
      ],
      'generator-hall': [
        ['back', 'arctic:battery-cabinet', 2130, L0, 64], ['back', 'arctic:heater', 2330, L0, 54],
        ['back', 'arctic:radiator-steam', 2470, L0, 76, { alpha: 0.75 }], ['back', 'arctic:pipe-elbows', 2640, L0, 58],
        ['back', 'arctic:battery-cabinet', 2940, L0, 64], ['back', 'kit:ceiling-strip', 2000, L2 - 80, 22, { w: 1000, tile: true, hang: true }]
      ],
      'radar-control': [
        ['back', 'arctic:radar-dish', 3220, L2, 96], ['back', 'arctic:sample-rack', 3080, L0, 56],
        ['back', 'arctic:floodlight', 3640, L1, 84], ['back', 'arctic:heater', 3300, L0, 50],
        ['lit', 'arctic:airlock-panel', 3858, L0, 96]
      ]
    },
    resupply: [1520, L0],
    // Survival's start bay, by the resupply station; the others start at the tundra end.
    starts: { survival: 1484, ctf: 124, infiltrate: 124 }
  };
  function arcticMission(seed, type = 'survival', safe = false) {
    const rng = mulberry32((seed ^ hash(`ff:arctic-base:${VERSION}`)) >>> 0);
    const r = () => (safe ? 0 : rng());
    const choose = (list, [lo, hi]) => {
      // Keep lo..hi of the list, picked by seed (the safe layout keeps the first lo).
      const n = safe ? lo : lo + Math.floor(r() * (hi - lo + 1));
      const order = list.map((v, i) => [safe ? i : r(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
      return order.slice(0, n);
    };
    const pickOne = list => list[safe ? 0 : Math.floor(r() * list.length)];
    const solids = {
      'tundra-approach': [['slab', 760, L1, 240]],
      'cargo-intake': [['catwalk', 1000, L1, 940], ['wall', 1000, L1 + 10, 440]],
      'generator-hall': [['catwalk', 2000, L1, 940], ['catwalk', 2380, L2, 300]],
      'radar-control': [['slab', 3000, L1, 600], ['catwalk', 3200, L2, 260]]
    };
    const ladders = {
      'tundra-approach': [[800, L1, L0]],
      'cargo-intake': [[1250, L1, L0], [safe ? 1700 : pickOne([1660, 1700, 1740]), L1, L0]],
      'generator-hall': [[2080, L1, L0], [2860, L1, L0], [2420, L2, L1]],
      'radar-control': [[3520, L1, L0], [3240, L2, L1]]
    };
    const rooms = ARCTIC.rooms.map(def => {
      const cov = ARCTIC.cover[def.id];
      const kept = choose(cov.sockets, cov.keep).map(([kind, x, w, h]) => [kind, x, L0, w, h]);
      return {
        id: def.id, label: def.label, style: def.style, painting: def.painting, exterior: Boolean(def.exterior),
        bounds: [def.x, 0, def.x + 1000, L0], floor: L0, ceiling: null,
        solids: [...solids[def.id], ...kept], ladders: ladders[def.id], kind: def.id, recovery: def.id === 'cargo-intake',
        decor: ARCTIC.decor[def.id]
      };
    });
    const sx = ARCTIC.starts[type] ?? ARCTIC.starts.survival;
    const lanes = [];
    for (const group of Object.values(ARCTIC.lanes)) for (const [x, y, room] of choose(group.sockets, group.keep)) lanes.push({ x, y, room });
    const fair = lanes.filter(l => Math.abs(l.x - (sx + 16)) >= 420);
    const m = mission('arctic-base', seed, rooms, fair, sx, 1, ARCTIC.W, safe);
    m.id = 'firefight-arctic-base';
    m.map = 'arctic-base';
    m.exit = { x0: 3860, x1: 3960, y: L0, label: 'EXTRACT' };
    m.recovery = [ARCTIC.resupply, [1450, L1]];
    m.upperSpan = [800, 3400];
    m.edgeStart = sx < 600;
    m.sockets = {
      ctf: { enemyBase: pickOne(ARCTIC.sockets.ctf.enemyBase) },
      infiltrate: { targets: ARCTIC.sockets.infiltrate.targets.map(pickOne), extract: ARCTIC.sockets.infiltrate.extract[0] }
    };
    // Capture the Flag: your base is a tundra socket (the start).
    if (type === 'ctf') { const [bx] = pickOne(ARCTIC.sockets.ctf.playerBase); m.start = { x: bx - 16, y: L0 }; }
    return m;
  }

  // The FIREFIGHT maps. The four campaign destinations keep their ids (so
  // their arenas, unlocks, bests and saves are unchanged) and open on a
  // campaign clear; standalone maps are open from the start. Each declares
  // its name, preview, rooms, seed variation, art and audio, kit and enemy
  // pool (existing enemy ids); `host` is the campaign stage whose roster and
  // sprite sheets it borrows at run time.
  const MAPS = {
    station: { id: 'station', name: 'Space Station', campaign: 'station' },
    jungle: { id: 'jungle', name: 'Jungle Planet', campaign: 'jungle' },
    cyber: { id: 'cyber', name: 'CyberCity', campaign: 'cyber' },
    desert: { id: 'desert', name: 'Ancient Planet Ruins', campaign: 'desert' },
    'arctic-base': {
      id: 'arctic-base', name: 'Arctic Base', standalone: true, host: 'station', group: 'arctic-base',
      preview: 'assets/environments/arctic-base/preview.webp',
      rooms: ARCTIC.rooms.map(r => ({ id: r.id, label: r.label, painting: r.painting, exterior: Boolean(r.exterior) })),
      seedVariation: 'fence and cover sockets, live lanes (exterior, gallery, interior), a cargo ladder and the objective sockets; the rooms and routes are fixed',
      art: { env: 'arctic-base', props: 'arctic-props', paintings: true, parallax: ['far', 'mid', 'near'], wisps: true },
      audio: { music: 'play', exterior: 'wind', interior: 'machinery', cue: 'radar-ping' },
      kit: KITS['arctic-base'], enemies: ['zombie', 'robot'],
      generate: arcticMission, safe: type => arcticMission(0, type, true)
    }
  };
  const MAP_IDS = Object.keys(MAPS);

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
      const span = m.upperSpan || [BAY, m.world.width - BAY];
      if (left.x0 > span[0] || right.x1 < span[1]) reasons.push('upper route does not span the arena');
    }
    const joins = layout.ladders.filter(l => Math.abs(l.bottom - L0) < 1).map(l => l.x).sort((a, b) => a - b);
    if (joins.length < 2 || joins.at(-1) - joins[0] < BAY) reasons.push('no loop: fewer than two floor ladders a bay apart');
    const start = m.start.x;
    if (m.lanes.some(l => Math.abs(l.x - start) < 420)) reasons.push('a lane within 420 of the start');
    const mapped = (layout.encounters || []);
    if (mapped.length !== m.lanes.length) reasons.push(`lanes off the navigation regions (${mapped.length}/${m.lanes.length})`);
    // (A map may start a type at one end of the arena: then its lanes are all on one side.)
    if (m.lanes.length < 3 || (!m.edgeStart && (!m.lanes.some(l => l.x < start) || !m.lanes.some(l => l.x > start)))) reasons.push('too few lanes, or all on one side');
    const startS = SS.surfaceUnder(surfaces, start - 16, 32, m.start.y);
    const fromStart = startS ? SS.reach(edges, startS.id, false, true) : new Set();
    for (const [x, y] of m.recovery) {
      const su = SS.surfaceUnder(surfaces, x, 32, y);
      if (!su || !fromStart.has(su.id)) reasons.push(`recovery point ${x},${y} unreachable`);
    }
    return reasons;
  }

  // ---------------------------------------------------------------------
  // Game types. Every type shares the arena, the spawn director (lanes, the
  // alive cap, the stage's registry) and the round lifecycle (an opening
  // countdown, play, a result); each has its own objective and end rules.
  //
  //   survival    five scheduled waves with a restock between them. Won by
  //               clearing the last wave; lost when the player goes down.
  //   ctf         Capture the Flag. Take the hostile flag from their base and
  //               carry it to yours while your own flag is home: a capture.
  //               Raiders try the same with your flag. Won at CAPTURES
  //               captures, or ahead when the clock runs out; lost when the
  //               raiders reach CAPTURES, behind or level at time, or when
  //               the player goes down.
  //               Drop: a raider drops the flag where it falls; the player
  //               drops it after taking DROP_DAMAGE while carrying it.
  //               Recovery: the player touching their own dropped flag sends
  //               it home at once; a raider touching it picks it up again.
  //               The hostile flag dropped by the player is picked up again
  //               by touch; a defender touching it sends it home. Return: any
  //               dropped flag left alone for RETURN_MS goes home by itself.
  //   infiltrate  Infiltrate and Destroy. Disable TARGETS guarded terminals in
  //               order (Use at the terminal starts a DISABLE_MS disable; a
  //               hit or leaving the terminal's range interrupts it and its
  //               progress is lost), then reach extraction. Won at
  //               extraction; lost when the player goes down or the clock
  //               runs out.
  const TYPES = ['survival', 'ctf', 'infiltrate'];
  const RULES = {
    ctf: { CAPTURES: 3, TIME_MS: 300000, RETURN_MS: 20000, DROP_DAMAGE: 40, TOUCH: 28, BASE_HALF: 56, AGGRO: 380,
      defenders: { easy: 2, normal: 3, hard: 4 }, raiders: { easy: 1, normal: 2, hard: 2 }, respawnMs: { defender: 9000, raider: 12000, interceptor: 6000 },
      // Interceptors: while the player carries their flag, this many hostiles
      // (defenders first, then fresh ones from the lanes) pursue the carrier.
      interceptors: { easy: 1, normal: 2, hard: 2 },
      // Raiders start their runs one at a time, this far apart.
      raidGapMs: { easy: 6000, normal: 4500, hard: 3500 } },
    infiltrate: { TARGETS: 3, DISABLE_MS: 3000, TIME_MS: 360000, RANGE: 44, EXTRACT_HALF: 60, AGGRO: 340,
      guards: { easy: 1, normal: 2, hard: 2 }, hunterMs: { easy: 30000, normal: 24000, hard: 18000 }, alarmHunterMs: 9000 },
    // Bounded coordination: at most this many objective hostiles leave their
    // post or route to chase the player at once (interceptors and hunters
    // first); the rest hold.
    CHASE_CAP: { easy: 2, normal: 3, hard: 4 }
  };
  const PLACE = { minBaseDistance: 900, minTargetSpacing: 300, minTargetFromStart: 380, ladderClear: 44, edge: 60, extractInset: 200 };

  // Points the player can reach from the start and come back from (robust
  // edges both ways): bases, flags, terminals, posts and extraction all sit
  // on these, clear of ladder feet, cover and the arena edges.
  function spots(layout, m, SS) {
    const g = layout.graph;
    const { surfaces, edges } = g;
    const startS = SS.surfaceUnder(surfaces, m.start.x, 32, m.start.y);
    if (!startS) return { startS: null, list: [], both: new Set() };
    const fwd = SS.reach(edges, startS.id, false, true), back = SS.reach(edges, startS.id, true, true);
    const both = new Set([...fwd].filter(id => back.has(id)));
    const cover = layout.solids.filter(o => o.role === 'cover');
    const list = [];
    for (const s of surfaces) {
      if (!both.has(s.id) || s.roles?.has?.('cover') || s.x1 - s.x0 < 96) continue;
      for (let x = s.x0 + 40; x <= s.x1 - 40; x += 40) {
        if (x < PLACE.edge || x > m.world.width - PLACE.edge) continue;
        if (layout.ladders.some(l => Math.abs(l.x + (l.width || 16) / 2 - x) < PLACE.ladderClear && l.top <= s.y + 1 && l.bottom >= s.y - 1)) continue;
        if (cover.some(o => Math.abs(o.y + o.height - s.y) < 1 && x > o.x - 30 && x < o.x + o.width + 30)) continue;
        list.push({ x, y: s.y, region: s.id });
      }
    }
    return { startS, list, both };
  }

  // Every objective point stands on a surface reachable from the start and back.
  function checkObjectives(type, obj, layout, m, SS) {
    if (type === 'survival') return [];
    const reasons = [];
    if (!obj) return ['no objectives'];
    const { both } = spots(layout, m, SS);
    const { surfaces } = layout.graph;
    const ok = (p, what) => {
      const s = p && SS.surfaceUnder(surfaces, p.x - 16, 32, p.y);
      if (!s || !both.has(s.id)) reasons.push(`${what} at ${p ? `${Math.round(p.x)},${p.y}` : '?'} is not reachable from the start and back`);
    };
    if (type === 'ctf') {
      ok(obj.playerBase, 'your base'); ok(obj.enemyBase, 'the hostile base');
      for (const [p, what] of [[obj.playerBase, 'your base'], [obj.enemyBase, 'the hostile base']]) if (p && p.y !== m.start.y) reasons.push(`${what} is off the floor (raiders must be able to walk to it)`);
      if (obj.enemyBase && obj.playerBase && Math.abs(obj.enemyBase.x - obj.playerBase.x) < PLACE.minBaseDistance) reasons.push('the bases are too close');
      (obj.posts || []).forEach((p, i) => ok(p, `defender post ${i + 1}`));
      if ((obj.posts || []).length < 2) reasons.push('fewer than two defender posts');
    } else {
      if ((obj.targets || []).length !== RULES.infiltrate.TARGETS) reasons.push('wrong number of targets');
      (obj.targets || []).forEach((t, i) => {
        ok(t, `target ${i + 1}`);
        if (Math.abs(t.x - (m.start.x + 16)) < PLACE.minTargetFromStart) reasons.push(`target ${i + 1} is too close to the start`);
        (t.posts || []).forEach((p, k) => ok(p, `target ${i + 1} guard post ${k + 1}`));
      });
      ok(obj.extract, 'extraction');
      (obj.extractPosts || []).forEach((p, i) => ok(p, `extraction post ${i + 1}`));
    }
    return reasons;
  }

  // Objectives for a type on a built arena: { ok, reasons, objectives }.
  function placeObjectives(type, m, layout, SS) {
    if (type === 'survival') return { ok: true, reasons: [], objectives: null };
    const { startS, list } = spots(layout, m, SS);
    if (!startS) return { ok: false, reasons: ['no start surface'], objectives: null };
    const sx = m.start.x + 16;
    const W = m.world.width;
    // The far side: the end of the arena with more room.
    const side = W - sx > sx ? 1 : -1;
    const farther = p => (p.x - sx) * side;
    const postsNear = (c, n, radius, avoid = []) => {
      const out = [];
      const pool = list.filter(p => Math.abs(p.x - c.x) <= radius && Math.abs(p.x - c.x) >= 50 && Math.abs(p.x - sx) >= 420)
        .sort((a, b) => Math.abs(a.x - c.x) + Math.abs(a.y - c.y) * 0.5 - (Math.abs(b.x - c.x) + Math.abs(b.y - c.y) * 0.5));
      for (const p of pool) {
        if (out.length >= n) break;
        if (out.every(q => Math.abs(q.x - p.x) >= 70 || q.y !== p.y) && avoid.every(q => Math.abs(q.x - p.x) >= 50 || q.y !== p.y)) out.push(p);
      }
      return out;
    };
    // An authored socket [x, y] as a point on its surface.
    const socket = ([x, y]) => { const su = SS.surfaceUnder(layout.graph.surfaces, x - 16, 32, y); return { x, y, region: su ? su.id : null }; };
    // Defender posts on the routes into their base: ladder heads and feet
    // nearby (where the player climbs in), the floor on the approach from the
    // player's side, then the base itself. Each is tagged with its route.
    const routePosts = (base, n) => {
      const toward = Math.sign(sx - base.x) || 1;
      const pool = list.filter(p => Math.abs(p.x - base.x) <= 420 && Math.abs(p.x - base.x) >= 50 && Math.abs(p.x - sx) >= 420).map(p => {
        const lad = layout.ladders.find(l => Math.abs(l.x + (l.width || 16) / 2 - p.x) < 110 && (Math.abs(l.top - p.y) < 1 || Math.abs(l.bottom - p.y) < 1));
        const approach = p.y === base.y && (p.x - base.x) * toward > 0;
        const route = lad ? 'ladder' : approach ? 'approach' : 'base';
        return { ...p, route, score: Math.abs(p.x - base.x) * 0.4 + Math.abs(p.y - base.y) * 0.2 - (lad ? 150 : 0) - (approach ? 90 : 0) };
      }).sort((a, b) => a.score - b.score);
      const out = [];
      for (const p of pool) {
        if (out.length >= n) break;
        if (out.every(q => Math.abs(q.x - p.x) >= 80 || q.y !== p.y)) { const { score, ...post } = p; out.push(post); }
      }
      return out;
    };
    let objectives;
    if (type === 'ctf') {
      const playerBase = { x: sx, y: m.start.y, region: startS.id };
      // The hostile base: on the floor (the route every hostile family can
      // walk: they climb ladders and drop, but don't jump between platforms),
      // as far from yours as the arena allows.
      const far = list.filter(p => p.y === m.start.y && farther(p) >= PLACE.minBaseDistance).sort((a, b) => farther(b) - farther(a));
      // An authored map names its base sockets (the seed picked one).
      const enemyBase = m.sockets?.ctf ? socket(m.sockets.ctf.enemyBase) : far[0] || null;
      const posts = enemyBase ? routePosts(enemyBase, 4) : [];
      objectives = { side, playerBase, enemyBase, posts, raiderLanes: m.lanes.filter(l => (l.x - sx) * side > 0).map(l => [l.x, l.y]) };
    } else {
      // Terminals on the far side, nearest first and spaced apart; then
      // extraction near the other end, so the run crosses the arena twice.
      const pool = list.filter(p => farther(p) >= PLACE.minTargetFromStart).sort((a, b) => farther(a) - farther(b));
      const authored = m.sockets?.infiltrate;
      const span = pool.length ? farther(pool.at(-1)) - farther(pool[0]) : 0;
      const targets = [];
      if (authored) targets.push(...authored.targets.map(socket));
      for (let k = targets.length; k < RULES.infiltrate.TARGETS; k++) {
        // Aim at evenly spread distances; take the nearest spot to the aim that keeps the spacing, preferring a change of height.
        const aim = (pool.length ? farther(pool[0]) : 0) + span * (k / Math.max(1, RULES.infiltrate.TARGETS - 1));
        const cands = pool.filter(p => targets.every(t => Math.abs(t.x - p.x) >= PLACE.minTargetSpacing))
          .sort((a, b) => Math.abs(farther(a) - aim) - Math.abs(farther(b) - aim) + ((targets.at(-1)?.y === a.y) - (targets.at(-1)?.y === b.y)) * 90);
        if (cands[0]) targets.push({ ...cands[0] });
      }
      targets.sort((a, b) => farther(a) - farther(b));
      for (const t of targets) t.posts = postsNear(t, RULES.infiltrate.guards.hard, 300, [t]);
      const ex = side > 0 ? PLACE.extractInset : W - PLACE.extractInset;
      const extract = authored?.extract ? socket(authored.extract) : list.filter(p => p.y === m.start.y && (p.x - sx) * side < 0).sort((a, b) => Math.abs(a.x - ex) - Math.abs(b.x - ex))[0] || null;
      // Where guards hold once the alarm sounds: the approaches to extraction.
      const extractPosts = extract ? list.filter(p => Math.abs(p.x - extract.x) <= 340 && Math.abs(p.x - extract.x) >= 80 && Math.abs(p.x - sx) >= 300)
        .sort((a, b) => Math.abs(a.x - extract.x) - Math.abs(b.x - extract.x)).filter((p, i, arr) => arr.slice(0, i).every(q => Math.abs(q.x - p.x) >= 70 || q.y !== p.y)).slice(0, 3) : [];
      objectives = { side, targets, extract, extractPosts };
    }
    const reasons = checkObjectives(type, objectives, layout, m, SS);
    return { ok: !reasons.length, reasons, objectives };
  }

  // The last resort: objectives on the floor (one continuous route, always
  // walkable), spaced along it clear of cover and ladder feet.
  function floorObjectives(type, m, layout) {
    const sx = m.start.x + 16, W = m.world.width, y = m.start.y;
    const side = W - sx > sx ? 1 : -1;
    const cover = layout.solids.filter(o => o.role === 'cover');
    const clear = x => { for (let d = 0; d < 400; d += 20) for (const xx of [x + d, x - d]) {
      if (xx < PLACE.edge || xx > W - PLACE.edge) continue;
      if (cover.some(o => xx > o.x - 30 && xx < o.x + o.width + 30)) continue;
      if (layout.ladders.some(l => Math.abs(l.x + (l.width || 16) / 2 - xx) < PLACE.ladderClear && l.bottom >= y - 1)) continue;
      return xx; } return x; };
    const region = x => layout.graph?.surfaces.find(s => Math.abs(s.y - y) < 0.6 && x >= s.x0 && x <= s.x1)?.id ?? null;
    const at = x => { const cx = clear(x); return { x: cx, y, region: region(cx) }; };
    const farEnd = side > 0 ? W - 160 : 160, nearEnd = side > 0 ? PLACE.extractInset : W - PLACE.extractInset;
    if (type === 'ctf') {
      const enemyBase = at(farEnd);
      return { side, playerBase: { x: sx, y, region: region(sx) }, enemyBase, posts: [at(farEnd - side * 140), at(farEnd - side * 260)], raiderLanes: m.lanes.filter(l => (l.x - sx) * side > 0).map(l => [l.x, l.y]), floor: true };
    }
    const span = farEnd - (sx + side * PLACE.minTargetFromStart);
    const targets = [0, 0.5, 1].map(f => { const t = at(sx + side * PLACE.minTargetFromStart + span * f); t.posts = [at(t.x + side * 90), at(t.x - side * 90)]; return t; });
    const extract = at(nearEnd);
    return { side, targets, extract, extractPosts: [at(extract.x + side * 140), at(extract.x + side * 260)], floor: true };
  }

  // Build an arena: the seed's arena if it validates (and, for an objective
  // type, its objectives place on reachable routes), else up to five derived
  // seeds, else the known-safe arena (its objectives, or the floor's).
  // Always returns a layout.
  const ATTEMPTS = 6;
  function build(stage, seed, SS, config, type = 'survival') {
    // `stage` is a map id (the campaign destinations' ids are their map ids).
    const map = MAPS[stage] || MAPS.station;
    const gen = s => (map.generate ? map.generate(s, type) : generate(map.id, s));
    const tried = [];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const s = attempt ? (seed + Math.imul(attempt, 0x9E3779B9)) >>> 0 : seed >>> 0;
      try {
        const m = gen(s);
        const layout = SS.buildAuthored(m, config, { validate: true });
        const reasons = checkArena(layout, m, SS);
        if (!reasons.length) {
          const placed = placeObjectives(type, m, layout, SS);
          if (placed.ok) return { layout, mission: m, seed, type, objectives: placed.objectives, attempt, fallback: false, tried };
          tried.push({ seed: s, reasons: placed.reasons.slice(0, 3) });
          continue;
        }
        tried.push({ seed: s, reasons: reasons.slice(0, 3) });
      } catch (error) { tried.push({ seed: s, reasons: [error.message] }); }
    }
    const m = map.safe ? map.safe(type) : safeArena(map.id);
    const layout = SS.buildAuthored(m, config, { validate: true });
    const placed = placeObjectives(type, m, layout, SS);
    return { layout, mission: m, seed, type, objectives: placed.ok ? placed.objectives : floorObjectives(type, m, layout), placementFallback: !placed.ok, attempt: ATTEMPTS, fallback: true, tried };
  }

  // The opponents an objective type fields, in order: drawn from the
  // destination's wave mixes (so only its registry families), weighted by
  // how often each appears, seeded by seed, difficulty and VERSION.
  function roster(stage, seed, difficulty, allowed, n = 64) {
    const rng = mulberry32((seed ^ hash(`ff-roster:${stage}:${difficulty}:${VERSION}`)) >>> 0);
    const pool = [];
    for (const wave of WAVES[stage]) for (const [type, k] of Object.entries(wave.mix)) if (!allowed || allowed.includes(type)) for (let i = 0; i < k; i++) pool.push(type);
    if (!pool.length) return [];
    return Array.from({ length: n }, () => pool[Math.floor(rng() * pool.length)]);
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

  root.SpaceFirefight = { VERSION, WAVE_COUNT, KITS, WAVES, MAPS, MAP_IDS, ARCTIC, arcticMission, SCALE, ALIVE_CAP, INTERMISSION_MS, INTRO_MS, STAGE, TYPES, RULES, PLACE, generate, safeArena, checkArena, build, schedule, roster, spots, placeObjectives, checkObjectives, floorObjectives, mulberry32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceFirefight;
})(typeof window !== 'undefined' ? window : globalThis);
