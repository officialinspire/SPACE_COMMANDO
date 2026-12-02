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

  const VERSION = 2;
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
    station: { health: 100, gold: 25, weapon: 'rifle', owned: ['pistol', 'rifle'], clip: { pistol: 12, rifle: 50 }, reserve: { pistol: 36, rifle: 100 }, grenades: 3 },
    jungle: { health: 100, gold: 40, weapon: 'rifle', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 36, rifle: 100, shotgun: 15 }, grenades: 3 },
    cyber: { health: 100, gold: 40, weapon: 'shotgun', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 36, rifle: 100, shotgun: 20 }, grenades: 3 },
    desert: { health: 100, gold: 55, weapon: 'laser', owned: ['pistol', 'rifle', 'laser'], clip: { pistol: 12, rifle: 50, laser: 30 }, reserve: { pistol: 36, rifle: 100, laser: 60 }, grenades: 3 }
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
  const SCALE = { easy: 0.9, normal: 1.25, hard: 1.55 };
  // Alive at once (living opponents), by difficulty.
  const ALIVE_CAP = { easy: 6, normal: 9, hard: 12 };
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

  // Coordinates in each room are relative to its left edge. A continuous
  // lower lane supports every hostile; the upper route rewards traversal.
  const CUSTOM_MAPS = {
    'arctic-base': {
      name: 'Arctic Base', stage: 'station', cue: 'arcticBeacon', enemies: ['zombie', 'robot', 'alien'],
      start: [1004, 1], recovery: [[1130, L0], [1070, L1]],
      bases: [160, 3030], targets: [[1460, L1], [2070, L0], [2690, L1]], extract: [2990, L0],
      art: { backdrop: '#192d3d', floor: 'grate', decks: { slab: 'grate', catwalk: 'catwalk' },
        cover: { crate: 'barricade', barricade: 'barricade', shield: 'shield' } },
      layers: ['far-mountains', 'mid-outpost', 'near-framing'],
      effects: ['snow-1', 'snow-2', 'snow-3', 'snow-4'],
      frames: {
        "deck": [2, 2, 140, 51], "left": [146, 2, 140, 63], "right": [290, 2, 140, 64], "grate": [434, 2, 140, 38], "ceiling": [578, 2, 140, 34], "wall": [722, 2, 140, 105],
        "ladder": [866, 2, 49, 132], "hatch": [1010, 2, 140, 127], "catwalk": [2, 138, 140, 54], "ramp": [146, 138, 140, 72], "snowbank": [290, 138, 140, 53], "door": [434, 138, 140, 106],
        "doorleaf": [578, 138, 140, 115], "barricade": [722, 138, 140, 60], "shield": [866, 138, 140, 94], "dish": [1010, 138, 139, 132], "pipes": [2, 274, 136, 132], "floodlight": [146, 274, 86, 132],
        "panel": [290, 274, 140, 102], "heater": [434, 274, 140, 116], "battery": [578, 274, 133, 132], "rack": [722, 274, 140, 111], "sled": [866, 274, 140, 64], "locker": [1010, 274, 140, 108],
        "cables": [2, 410, 140, 69], "frost": [146, 410, 140, 49], "wisp": [290, 410, 140, 71], "vent": [434, 410, 109, 132], "resupply": [578, 410, 140, 88], "flag-neutral": [722, 410, 115, 132],
        "flag-friendly": [866, 410, 116, 132], "flag-hostile": [1010, 410, 116, 132], "terminal": [2, 546, 140, 93], "terminal-off": [146, 546, 140, 92], "ice": [290, 546, 140, 103]
      },
      rooms: [
        { id: 'tundra-approach', label: 'Tundra approach', bed: 'wind', parallax: true, floorArt: 'deck',
          decks: [['catwalk', 105, L1, 695]], ladders: [[260, L1, L0], [680, L1, L0]],
          cover: [['barricade', 310, 54, 24], ['crate', 528, 40, 23]],
          lanes: [[65, L0], [465, L1], [470, L0]],
          props: [['floodlight', 145, L0, 95], ['frost', 428, L0, 16], ['sled', 586, L0, 33]], fx: [['snow', 120, 215], ['snow', 615, 325]] },
        { id: 'cargo-intake', label: 'Cargo intake', bed: 'ventilation',
          decks: [['slab', 0, L1, 800]], ladders: [[156, L1, L0], [560, L1, L0]],
          cover: [['barricade', 445, 65, 26]], lanes: [[680, L1], [740, L0]],
          props: [['door', 72, L0, 122], ['panel', 146, L0, 45], ['locker', 471, L1, 47]], fx: [['steam', 702, 486]] },
        { id: 'generator-hall', label: 'Generator hall', bed: 'generator',
          decks: [['catwalk', 0, L1, 305], ['catwalk', 361, L1, 439], ['slab', 410, 322, 320]],
          ladders: [[120, L1, L0], [463, 322, L1], [601, 322, L1], [645, L1, L0]],
          cover: [['shield', 299, 40, 35], ['crate', 519, 42, 24]], lanes: [[202, L1], [452, L0], [742, L1]],
          props: [['battery', 227, L0, 53], ['heater', 575, L0, 36], ['cables', 620, L1, 35]], fx: [['steam', 213, 499], ['steam', 689, 350]] },
        { id: 'radar-control-and-extraction', label: 'Radar control and extraction', bed: 'ventilation',
          decks: [['slab', 0, L1, 735]], ladders: [[158, L1, L0], [617, L1, L0]],
          cover: [['barricade', 398, 66, 26]], lanes: [[355, L1], [720, L0]],
          props: [['dish', 430, L1, 92], ['rack', 276, L0, 48], ['floodlight', 575, L0, 72]], fx: [['beacon', 584, 446]] }
      ]
    },
    'neo-hong-kong': {
      name: 'Neo Hong Kong', stage: 'cyber', cue: 'districtRelay', enemies: ['cybercity-thug', 'cybercity-police'],
      start: [605, 0], recovery: [[658, L0], [610, L1]],
      bases: [140, 3040], targets: [[155, L0], [1970, L1], [2670, L1]], extract: [2930, L1],
      art: { backdrop: '#111d29', floor: 'deck', decks: { slab: 'catwalk', catwalk: 'catwalk' },
        cover: { crate: 'crate', barricade: 'shield', shield: 'shield' } },
      layers: ['far-towers', 'mid-blocks-and-transit', 'near-awning-framing'],
      effects: ['rain', 'steam', 'glint', 'jade', 'sparks'],
      frames: {
        "left": [2, 2, 140, 73], "deck": [146, 2, 140, 43], "right": [290, 2, 140, 77], "wall": [434, 2, 140, 114], "tenant": [578, 2, 132, 132], "storefront": [722, 2, 140, 120],
        "shutter": [866, 2, 140, 116], "shutterleaf": [1010, 2, 140, 117], "stairs": [2, 138, 140, 118], "catwalk": [146, 138, 140, 101], "ladder": [290, 138, 52, 132], "landing": [434, 138, 140, 118],
        "bridge": [578, 138, 140, 55], "grate": [722, 138, 140, 29], "shield": [866, 138, 98, 132], "crate": [1010, 138, 140, 115], "closed-kiosk": [2, 274, 130, 132], "ac": [146, 274, 119, 132],
        "awning": [290, 274, 140, 78], "meters": [434, 274, 110, 132], "gutter": [578, 274, 118, 132], "dish": [722, 274, 101, 132], "tank": [866, 274, 125, 132], "junction": [1010, 274, 106, 132],
        "neon": [2, 410, 130, 132], "cart": [146, 410, 140, 93], "puddle": [290, 410, 140, 44], "vent": [434, 410, 104, 132], "sparks": [578, 410, 97, 106], "light": [722, 410, 108, 132],
        "resupply": [866, 410, 140, 125], "flag-neutral": [1010, 410, 101, 132], "flag-friendly": [2, 546, 101, 132], "flag-hostile": [146, 546, 101, 132], "terminal": [290, 546, 118, 132], "terminal-off": [434, 546, 117, 132]
      },
      rooms: [
        { id: 'street-market', label: 'Street market', bed: 'rain', parallax: true,
          decks: [['slab', 95, L1, 305], ['catwalk', 457, L1, 343]], ladders: [[258, L1, L0], [713, L1, L0]],
          cover: [['crate', 346, 43, 23]], lanes: [[70, L0], [114, L1]],
          props: [['awning', 280, 443, 36], ['closed-kiosk', 455, L0, 58], ['cart', 510, L1, 28], ['neon', 663, 470, 24]], fx: [['rain', 335, 220], ['glint', 473, 523]] },
        { id: 'service-alley', label: 'Service alley', bed: 'ventilation',
          decks: [['catwalk', 0, L1, 800], ['slab', 292, 304, 425]],
          ladders: [[205, L1, L0], [533, L1, L0], [365, 304, L1], [646, 304, L1]],
          cover: [['crate', 300, 41, 26], ['shield', 604, 37, 34]], lanes: [[414, L0], [730, L1], [466, 304]],
          props: [['shutter', 135, L0, 99], ['meters', 295, 468, 45], ['ac', 445, 343, 35], ['gutter', 785, L0, 93]], fx: [['steam', 408, 491], ['glint', 609, 525]] },
        { id: 'bridge-and-transit-underpass', label: 'Bridge and transit underpass', bed: 'transit', deckArt: 'bridge',
          decks: [['slab', 0, L1, 800], ['catwalk', 108, 300, 425]],
          ladders: [[130, L1, L0], [674, L1, L0], [170, 300, L1], [466, 300, L1]],
          cover: [['barricade', 295, 58, 26], ['shield', 527, 41, 37]], lanes: [[245, L0], [465, L1], [380, 300]],
          props: [['junction', 250, 464, 30], ['neon', 395, 459, 29], ['ac', 693, 330, 34]], fx: [['rain', 310, 240], ['jade', 580, 393], ['sparks', 555, 315]] },
        { id: 'rooftop-relay-and-extraction', label: 'Rooftop relay and extraction', bed: 'rain', parallax: true,
          decks: [['slab', 0, L1, 762]], ladders: [[135, L1, L0], [674, L1, L0]],
          cover: [['barricade', 417, 60, 24]], lanes: [[236, L0], [382, L1], [735, L0]],
          props: [['tank', 206, L1, 87], ['dish', 452, L1, 48], ['junction', 545, L0, 48]], fx: [['rain', 615, 225], ['steam', 214, 478]] }
      ]
    },
    'elf-space-ship': {
      name: 'Elf Space Ship', stage: 'desert', cue: 'elfPowerDown', enemies: ['jungle-dark-elf', 'robot'],
      start: [1000, 1], recovery: [[1095, L0], [1110, L1]],
      bases: [150, 3040], targets: [[1485, L1], [2100, L1], [2770, 302]], extract: [3050, L0],
      art: { backdrop: '#191525', floor: 'deck', decks: { slab: 'deck', catwalk: 'catwalk' },
        cover: { crate: 'crate', barricade: 'barricade', shield: 'shield' } },
      layers: ['far-ship-cavity', 'mid-machinery-and-bridges', 'near-vault-framing'],
      effects: ['haze', 'filaments', 'motes'],
      frames: {
        "deck": [2, 2, 140, 43], "left": [146, 2, 135, 132], "right": [290, 2, 140, 132], "wall": [434, 2, 140, 107], "ceiling": [578, 2, 140, 37], "hatch": [722, 2, 140, 109],
        "rib": [866, 2, 52, 132], "catwalk": [1010, 2, 140, 24], "ladder": [2, 138, 41, 132], "door": [146, 138, 140, 119], "iris-left": [290, 138, 63, 132], "iris-right": [434, 138, 63, 132],
        "divider": [578, 138, 140, 114], "barricade": [722, 138, 140, 60], "shield": [866, 138, 140, 106], "cell": [1010, 138, 127, 132], "window": [2, 274, 140, 85], "slab": [146, 274, 140, 76],
        "pipes": [290, 274, 140, 130], "lamp": [434, 274, 67, 132], "relief": [578, 274, 129, 132], "bunk": [722, 274, 140, 84], "helmet": [866, 274, 140, 131], "crate": [1010, 274, 140, 84],
        "vent": [2, 410, 62, 132], "pips": [146, 410, 140, 35], "arcs": [290, 410, 140, 69], "resupply": [434, 410, 140, 98], "flag-neutral": [578, 410, 80, 132], "flag-hostile": [722, 410, 77, 132],
        "flag-friendly": [866, 410, 77, 132], "terminal": [1010, 410, 140, 126], "terminal-off": [2, 546, 140, 127]
      },
      rooms: [
        { id: 'docking-spine', label: 'Docking spine', bed: 'elfHull', parallax: true,
          decks: [['catwalk', 82, L1, 718]], ladders: [[227, L1, L0], [635, L1, L0]],
          cover: [['crate', 305, 57, 26], ['barricade', 552, 63, 24]],
          lanes: [[64, L0], [365, L1], [467, L0]],
          props: [['rib', 123, L0, 170], ['lamp', 396, 438, 56], ['pipes', 715, L1, 46]],
          fx: [['haze', 330, 317], ['motes', 561, 405]] },
        { id: 'dark-elf-living-deck', label: 'Dark Elf living deck', bed: 'elfHull',
          decks: [['slab', 0, L1, 246], ['catwalk', 301, L1, 499]],
          ladders: [[128, L1, L0], [508, L1, L0]], cover: [['barricade', 383, 58, 22]],
          lanes: [[665, L1], [742, L0]],
          props: [['bunk', 220, L0, 51], ['relief', 374, 438, 100], ['lamp', 593, 429, 46]],
          doors: [['door', ['iris-left', 'iris-right'], 680, L0, 124]], fx: [['motes', 191, 440]] },
        { id: 'detention-and-observation', label: 'Detention and observation', bed: 'elfHull',
          decks: [['catwalk', 0, L1, 800], ['slab', 278, 303, 420]],
          ladders: [[156, L1, L0], [646, L1, L0], [346, 303, L1], [535, 303, L1]],
          cover: [['shield', 350, 44, 40], ['crate', 548, 50, 24]],
          lanes: [[64, L0], [246, L1], [431, 303], [742, L0]],
          props: [['cell', 106, L0, 107], ['divider', 265, L0, 106], ['helmet', 451, L0, 17], ['window', 450, 360, 55], ['lamp', 747, 450, 53]],
          fx: [['pips', 454, 393], ['motes', 257, 373]] },
        { id: 'nerve-center-and-escape', label: 'Nerve center and escape', bed: 'elfCore', parallax: true,
          decks: [['catwalk', 0, L1, 730], ['slab', 165, 302, 467]],
          ladders: [[101, L1, L0], [654, L1, L0], [248, 302, L1], [550, 302, L1]],
          cover: [['barricade', 417, 66, 27]],
          lanes: [[134, L0], [340, L1], [439, 302], [725, L0]],
          props: [['rib', 200, L0, 150], ['slab', 325, 366, 35], ['pipes', 498, L0, 56], ['hatch', 707, L0, 89]],
          fx: [['filaments', 245, 353], ['arcs', 486, 281], ['haze', 460, 413]] }
      ]
    },
    'human-space-ship': {
      name: 'Human Space Ship', stage: 'station', cue: 'fleetRelay', enemies: ['zombie', 'robot', 'alien'],
      start: [1180, 1], recovery: [[1265, L0], [1200, L1]],
      bases: [145, 3850], targets: [[452, L1], [1990, L0], [2840, L1]], extract: [1470, L0],
      art: { backdrop: '#152331', floor: 'deck', flagsOnPedestals: true,
        decks: { slab: 'deck', catwalk: 'catwalk', platform: 'deck' },
        cover: { crate: 'locker', barricade: 'barricade', shield: 'shield' } },
      layers: ['far-hull', 'middle-machinery', 'near-gantry'],
      effects: ['shimmer', 'indicator', 'steam', 'warning-glow'],
      frames: {
        "deck": [2, 2, 140, 32], "left": [146, 2, 140, 36], "right": [290, 2, 140, 36], "catwalk": [434, 2, 140, 33], "ramp": [578, 2, 140, 21], "ceiling": [722, 2, 140, 34],
        "wall": [866, 2, 140, 79], "ladder": [1010, 2, 41, 132], "hatch": [2, 138, 140, 79], "hatch-leaf": [146, 138, 140, 72], "door": [290, 138, 140, 101], "door-leaf": [434, 138, 140, 104],
        "rail": [578, 138, 140, 61], "barricade": [722, 138, 140, 55], "shield": [866, 138, 106, 132], "chair": [1010, 138, 98, 132], "console": [2, 274, 140, 108], "display": [146, 274, 140, 104],
        "locker": [290, 274, 140, 77], "bench": [434, 274, 140, 110], "cart": [578, 274, 140, 108], "chock": [722, 274, 140, 105], "tie-down": [866, 274, 140, 127], "engine": [1010, 274, 140, 84],
        "valves": [2, 410, 140, 105], "conduit": [146, 410, 140, 51], "bunk": [290, 410, 140, 122], "footlocker": [434, 410, 140, 69], "mess": [578, 410, 140, 100], "vent": [722, 410, 116, 132],
        "warning": [866, 410, 140, 85], "resupply": [1010, 410, 113, 132], "flag-neutral": [2, 546, 114, 132], "flag-friendly": [146, 546, 112, 132], "flag-hostile": [290, 546, 112, 132], "terminal": [434, 546, 140, 91],
        "terminal-off": [578, 546, 140, 91]
      },
      rooms: [
        { id: 'command-deck', label: 'Command deck', bed: 'fleetVent',
          decks: [['slab', 70, L1, 730], ['catwalk', 226, 304, 420]],
          ladders: [[178, L1, L0], [678, L1, L0], [304, 304, L1], [571, 304, L1]],
          cover: [['barricade', 370, 55, 22]], lanes: [[65, L0], [451, 304], [589, L1], [720, L0]],
          props: [['console', 228, L1, 43], ['chair', 356, 304, 45], ['display', 480, 345, 51], ['console', 640, L0, 43]],
          fx: [['indicator', 648, 491]] },
        { id: 'aircraft-hangar', label: 'Aircraft hangar', bed: 'hangarFan', parallax: true,
          decks: [['catwalk', 0, L1, 313], ['catwalk', 376, L1, 424]],
          ladders: [[416, L1, L0], [663, L1, L0]], ramps: [[70, 192, 40, 87]],
          cover: [['shield', 550, 42, 36]], lanes: [[205, L1], [741, L0]],
          props: [['tie-down', 182, L0, 11], ['chock', 330, 488, 14], ['cart', 533, L1, 35], ['rail', 719, L1, 21]],
          fx: [['warning-glow', 694, 343], ['steam', 555, 494]] },
        { id: 'arsenal-armory', label: 'Arsenal and armory', bed: 'fleetVent',
          decks: [['slab', 0, L1, 800]], ladders: [[118, L1, L0], [618, L1, L0]],
          cover: [['crate', 257, 55, 26], ['barricade', 522, 65, 25]],
          lanes: [[68, L0], [384, L1], [731, L0]],
          props: [['locker', 235, L1, 59], ['bench', 430, L0, 53], ['conduit', 552, 443, 30]],
          doors: [['door', ['door-leaf'], 721, L0, 123]], fx: [['indicator', 428, 480]] },
        { id: 'engine-room', label: 'Engine room', bed: 'drive', parallax: true, floorArt: 'catwalk',
          decks: [['catwalk', 0, L1, 800], ['catwalk', 190, 311, 425]],
          ladders: [[114, L1, L0], [666, L1, L0], [252, 311, L1], [547, 311, L1]],
          cover: [['shield', 362, 42, 42]], lanes: [[79, L0], [302, 311], [472, L1], [735, L0]],
          props: [['engine', 225, L0, 75], ['valves', 497, L0, 63], ['conduit', 481, 300, 21], ['rail', 588, L1, 22]],
          fx: [['shimmer', 341, 356], ['steam', 472, 457], ['warning-glow', 731, 411]] },
        { id: 'living-quarters', label: 'Living quarters and mess', bed: 'fleetVent',
          decks: [['slab', 0, L1, 727]], ladders: [[127, L1, L0], [648, L1, L0]],
          cover: [['crate', 433, 48, 26]], lanes: [[70, L0], [341, L1], [738, L0]],
          props: [['bunk', 205, L0, 81], ['footlocker', 325, L0, 25], ['mess', 547, L0, 50], ['hatch', 739, L1, 68]],
          fx: [['indicator', 740, 343]] }
      ]
    }
  };
  const mapPath = (id, name) => `assets/environments/${id}/runtime/${name}.webp`;
  function mapAssets(id) {
    const map = CUSTOM_MAPS[id];
    return ['preview', 'atlas', ...map.layers, ...map.effects, ...map.rooms.map(r => r.id)];
  }
  const arenaVersion = id => CUSTOM_MAPS[id] ? 1 : VERSION;
  const legacyStage = id => CUSTOM_MAPS[id]?.stage || id;
  for (const [id, map] of Object.entries(CUSTOM_MAPS)) KITS[id] = KITS[map.stage];
  WAVES['arctic-base'] = [
    { label: 'Fence breach', mix: { zombie: 5 }, every: 1650, approach: 'ground' },
    { label: 'Cargo sweep', mix: { zombie: 5, robot: 2 }, every: 1550 },
    { label: 'Gallery probe', mix: { alien: 4, zombie: 4 }, every: 1450, approach: 'upper' },
    { label: 'Generator assault', mix: { robot: 4, alien: 3, zombie: 3 }, every: 1350 },
    { label: 'Whiteout', mix: { robot: 4, alien: 4, zombie: 5 }, every: 1250, final: true }
  ];
  WAVES['neo-hong-kong'] = [
    { label: 'Market rush', mix: { 'cybercity-thug': 5 }, every: 1700, approach: 'ground' },
    { label: 'Transit patrol', mix: { 'cybercity-police': 4, 'cybercity-thug': 3 }, every: 1600, approach: 'upper' },
    { label: 'Alley crossfire', mix: { 'cybercity-thug': 5, 'cybercity-police': 3 }, every: 1500 },
    { label: 'Bridge lockdown', mix: { 'cybercity-police': 6, 'cybercity-thug': 4 }, every: 1400 },
    { label: 'Rooftop siege', mix: { 'cybercity-thug': 6, 'cybercity-police': 7 }, every: 1250, final: true }
  ];

  WAVES['elf-space-ship'] = [
    { label: 'Docking patrol', mix: { 'jungle-dark-elf': 3 }, every: 2100, approach: 'ground' },
    { label: 'Vault sentries', mix: { 'jungle-dark-elf': 3, robot: 2 }, every: 1800, approach: 'upper' },
    { label: 'Observation sweep', mix: { 'jungle-dark-elf': 5, robot: 2 }, every: 1650, approach: 'upper' },
    { label: 'Lockdown', mix: { 'jungle-dark-elf': 6, robot: 3 }, every: 1500 },
    { label: 'Nerve center guard', mix: { 'jungle-dark-elf': 7, robot: 4 }, every: 1400, final: true }
  ];
  WAVES['human-space-ship'] = [
    { label: 'Boarding alarm', mix: { zombie: 5 }, every: 1680, approach: 'ground' },
    { label: 'Gantry raid', mix: { alien: 4, zombie: 3 }, every: 1580, approach: 'upper' },
    { label: 'Armory breach', mix: { robot: 3, zombie: 5 }, every: 1460 },
    { label: 'Engine deck assault', mix: { robot: 4, alien: 3, zombie: 3 }, every: 1370 },
    { label: 'Hold the fleet', mix: { robot: 4, alien: 4, zombie: 5 }, every: 1260, final: true }
  ];

  function customArena(id, seed, safe) {
    const map = CUSTOM_MAPS[id], width = map.rooms.length * 800;
    const rng = mulberry32(seed ^ hash(`ff:${id}:${arenaVersion(id)}`));
    const jitter = amount => safe ? 0 : Math.floor(rng() * (amount * 2 + 1)) - amount;
    const lanes = [];
    const rooms = map.rooms.map((room, i) => {
      const x = i * 800;
      const solids = room.decks.map(([type, at, y, w]) => [type, x + at, y, w]);
      // The hangar's shallow ramp uses four low solid treads. Small
      // jumps traverse the grade without changing global slope physics.
      for (const [at, width, rise, landing] of room.ramps || []) {
        for (let n = 0; n < 4; n++) solids.push(['barricade', x + at + n * width / 4, L0, width / 4, (n + 1) * rise / 4]);
        solids.push(['barricade', x + at + width, L0, landing, rise]);
      }
      for (const [type, at, w, h] of room.cover) solids.push([type, x + at + jitter(12), L0, w, h]);
      for (const [at, y] of room.lanes) {
        const lx = x + at + jitter(9);
        if (Math.abs(lx - map.start[0]) >= 420) lanes.push({ x: lx, y, room: room.id });
      }
      return { id: room.id, label: room.label, kind: room.id, bounds: [x, 0, x + 800, L0], floor: L0,
        solids, ramps: room.ramps, ladders: room.ladders.map(([at, a, b]) => [x + at, a, b]), recovery: i === map.start[1] };
    });
    if (!safe) for (let i = lanes.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [lanes[i], lanes[j]] = [lanes[j], lanes[i]];
    }
    const arena = mission(id, seed, rooms, lanes, map.start[0], map.start[1], width, safe);
    arena.recovery = map.recovery;
    return arena;
  }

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

  // Campaign revisits retain room identities, materials, dressing and floor
  // cover from their sources. The upper bypasses and recovery decks are
  // rebuilt as connected arena routes without Story doors or triggers.
  const REVISITS = {
    station: [['docking-collar', 'deck'], ['quarantine-deck', 'split'], ['cargo-catwalk', 'catwalks'],
      ['observation-bay', 'start'], ['engineering-entry', 'gallery'], ['reactor-floor', 'deck'], ['scuttle-console', 'split']],
    jungle: [['crash-basin', 'deck'], ['ravine-floor', 'catwalks'], ['canopy', 'gallery'],
      ['research-annex', 'start'], ['relay-perimeter', 'deck'], ['relay-chamber', 'split'], ['freight-gantry', 'catwalks']],
    cyber: [['scan-lane', 'deck'], ['toll-alley', 'split'], ['utility-tunnel', 'catwalks'],
      ['neon-roof', 'start'], ['impound', 'gallery'], ['courier-berth', 'catwalks'], ['courier-berth', 'split', 'Courier apron']],
    desert: [['dunes', 'deck'], ['terrace', 'split'], ['lower-tunnel', 'catwalks'],
      ['antechamber', 'start'], ['pillared-gallery', 'gallery'], ['archive', 'split'], ['extraction-passage', 'deck']]
  };

  function revisitDecor(source, x) {
    if (!source) return [];
    const [left, , right] = source.bounds;
    return (source.decor || []).flatMap(([layer, sprite, at, y, h, opts = {}]) => {
      if (!['far', 'mid', 'near', 'back', 'lit', 'front'].includes(layer)) return [];
      if (typeof sprite !== 'string' || at < left || at >= right || h > 260) return [];
      const width = opts.w;
      const maxX = BAY - Math.min(275, width || 135) - 15;
      const local = Math.min(maxX, Math.max(20, Math.round((at - left) / (right - left) * BAY)));
      const scale = ['far', 'mid', 'near'].includes(layer) ? 0.9 : Math.min(1, 205 / h);
      const anchor = opts.grass ? L0 + 12 : opts.hang ? Math.max(120, Math.min(390, y - source.floor + L0)) : Math.max(L2, Math.min(L0, y - source.floor + L0));
      return [[layer, sprite, x + local, anchor, Math.round(h * scale),
        { ...opts, ...(width ? { w: Math.min(275, Math.round(width * scale)) } : {}) }]];
    });
  }

  function revisit(stage, seed, safe = false) {
    const rng = mulberry32((seed ^ hash(`ff:${stage}:${VERSION}`)) >>> 0);
    const order = REVISITS[stage];
    const startIndex = order.findIndex(([, type]) => type === 'start');
    const width = order.length * BAY, startX = startIndex * BAY + 284;
    const sourceRooms = root.SpaceMissions?.[stage]?.rooms || [];
    const lanes = [];
    const rooms = order.map(([sourceId, type, label], index) => {
      const x = index * BAY;
      const source = sourceRooms.find(room => room.id === sourceId);
      const safeTypes = ['deck', 'catwalks', 'deck', 'start', 'split', 'deck', 'deck'];
      const pattern = safe ? safeTypes[index] : type;
      const b = bay(pattern, x, safe ? () => 0.25 : rng);
      const id = `bay-${index}`;
      if (type === 'start') {
        const [kind, w, h] = STAGE[stage].cover[1];
        b.solids.push([kind, x + 150, L0, w, h], [kind, x + 450 - w, L0, w, h]);
      } else {
        const cover = (source?.solids || []).find(([kind, , y]) => ['crate', 'barricade', 'shield'].includes(kind) && y === L0);
        const span = source ? source.bounds[2] - source.bounds[0] : BAY;
        if (cover && !safe) {
          const [kind, srcX, , w, h] = cover;
          const off = Math.max(125, Math.min(BAY - w - 105, Math.round((srcX - source.bounds[0]) / span * BAY)));
          const at = x + off;
          if (b.ladders.every(([lx]) => at + w < lx - 48 || at > lx + 64)) b.solids.push([kind, at, L0, w, h]);
        }
        const occupied = b.solids.filter(([, , y]) => y === L0).map(([, at, , w]) => [at - 50, at + w + 50]);
        addCover(stage, b.solids, b.ladders, x, rng, safe ? 1 : 1 + Math.floor(rng() * 2), occupied);
        for (const [lx, y] of b.spots) lanes.push({ x: lx, y, room: id });
        if (Math.abs(index - startIndex) >= 2) {
          const ground = [85, 495].map(dx => x + dx).find(px =>
            !b.solids.some(([, sx, y, w]) => y === L0 && px + 40 > sx && px < sx + w + 20));
          if (ground !== undefined) lanes.push({ x: ground, y: L0, room: id });
        }
      }
      return { id, sourceRoom: sourceId, label: label || source?.label || sourceId,
        style: source?.style || STAGE[stage].style, bounds: [x, 0, x + BAY, L0], floor: L0, ceiling: null,
        solids: b.solids, ladders: b.ladders, kind: pattern, recovery: index === startIndex,
        decor: revisitDecor(source, x) };
    });
    const fair = lanes.filter(lane => Math.abs(lane.x - startX) >= 420);
    for (let i = fair.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [fair[i], fair[j]] = [fair[j], fair[i]];
    }
    return mission(stage, seed, rooms, fair, startX, startIndex, width, safe);
  }

  function generate(stage, seed) {
    return CUSTOM_MAPS[stage] ? customArena(stage, seed, false) : revisit(stage, seed);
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
      id: `firefight-${stage}`, version: arenaVersion(stage), mapId: stage, arena: true, seed, safe,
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

  // If a seed fails validation, keep the same campaign rooms and dressing
  // with a fixed traversal loop and deterministic cover.
  function safeArena(stage) {
    return CUSTOM_MAPS[stage] ? customArena(stage, 0, true) : revisit(stage, 0, true);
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
      defenders: { easy: 3, normal: 4, hard: 5 }, raiders: { easy: 2, normal: 3, hard: 4 }, respawnMs: { defender: 9000, raider: 12000, interceptor: 6000 },
      // Interceptors: while the player carries their flag, this many hostiles
      // (defenders first, then fresh ones from the lanes) pursue the carrier.
      interceptors: { easy: 1, normal: 2, hard: 2 },
      // Raiders start one raid at a time. Infantry packs move together.
      raidGapMs: { easy: 6000, normal: 4500, hard: 3500 } },
    infiltrate: { TARGETS: 3, DISABLE_MS: 3000, TIME_MS: 360000, RANGE: 44, EXTRACT_HALF: 60, AGGRO: 340,
      guards: { easy: 2, normal: 3, hard: 3 }, hunterMs: { easy: 30000, normal: 24000, hard: 18000 }, alarmHunterMs: 9000 },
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
        if (i > 0 && obj.targets.slice(0, i).some(p => Math.abs(t.x - p.x) < PLACE.minTargetSpacing)) reasons.push(`target ${i + 1} is too close to another target`);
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
    const map = CUSTOM_MAPS[m.mapId];
    const nearest = (x, y) => list.filter(p => p.y === y).sort((a, b) => Math.abs(a.x - x) - Math.abs(b.x - x))[0] || null;
    // The far side: the end of the arena with more room.
    const side = map ? 1 : W - sx > sx ? 1 : -1;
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
      const playerBase = map ? nearest(map.bases[0], m.start.y) : { x: sx, y: m.start.y, region: startS.id };
      // The hostile base: on the floor (the route every hostile family can
      // walk: they climb ladders and drop, but don't jump between platforms),
      // as far from yours as the arena allows.
      const far = list.filter(p => p.y === m.start.y && farther(p) >= PLACE.minBaseDistance).sort((a, b) => farther(b) - farther(a));
      const enemyBase = map ? nearest(map.bases[1], m.start.y) : far[0] || null;
      const posts = enemyBase ? routePosts(enemyBase, RULES.ctf.defenders.hard) : [];
      objectives = { side, playerBase, enemyBase, posts, raiderLanes: m.lanes.filter(l => (l.x - sx) * side > 0).map(l => [l.x, l.y]) };
    } else if (map) {
      const targets = map.targets.map(([x, y]) => nearest(x, y)).filter(Boolean)
        .map(t => ({ ...t, posts: postsNear(t, RULES.infiltrate.guards.hard, 340, [t]) }));
      const extract = nearest(...map.extract);
      objectives = { side, targets, extract, extractPosts: extract ? postsNear(extract, 3, 340) : [] };
    } else {
      // Terminals on the far side, nearest first and spaced apart; then
      // extraction near the other end, so the run crosses the arena twice.
      const pool = list.filter(p => farther(p) >= PLACE.minTargetFromStart).sort((a, b) => farther(a) - farther(b));
      const span = pool.length ? farther(pool.at(-1)) - farther(pool[0]) : 0;
      const targets = [];
      for (let k = 0; k < RULES.infiltrate.TARGETS; k++) {
        // Aim at evenly spread distances; take the nearest spot to the aim that keeps the spacing, preferring a change of height.
        const aim = (pool.length ? farther(pool[0]) : 0) + span * (k / Math.max(1, RULES.infiltrate.TARGETS - 1));
        const cands = pool.filter(p => targets.every(t => Math.abs(t.x - p.x) >= PLACE.minTargetSpacing))
          .sort((a, b) => Math.abs(farther(a) - aim) - Math.abs(farther(b) - aim) + ((targets.at(-1)?.y === a.y) - (targets.at(-1)?.y === b.y)) * 90);
        if (cands[0]) targets.push({ ...cands[0] });
      }
      targets.sort((a, b) => farther(a) - farther(b));
      for (const t of targets) t.posts = postsNear(t, RULES.infiltrate.guards.hard, 300, [t]);
      const ex = side > 0 ? PLACE.extractInset : W - PLACE.extractInset;
      const extract = list.filter(p => p.y === m.start.y && (p.x - sx) * side < 0).sort((a, b) => Math.abs(a.x - ex) - Math.abs(b.x - ex))[0] || null;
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
    const tried = [];
    for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
      const s = attempt ? (seed + Math.imul(attempt, 0x9E3779B9)) >>> 0 : seed >>> 0;
      try {
        const m = generate(stage, s);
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
    const m = safeArena(stage);
    const layout = SS.buildAuthored(m, config, { validate: true });
    const placed = placeObjectives(type, m, layout, SS);
    return { layout, mission: m, seed, type, objectives: placed.ok ? placed.objectives : floorObjectives(type, m, layout), placementFallback: !placed.ok, attempt: ATTEMPTS, fallback: true, tried };
  }

  // The opponents an objective type fields, in order: drawn from the
  // destination's wave mixes (so only its registry families), weighted by
  // how often each appears, seeded by seed, difficulty and VERSION.
  function roster(stage, seed, difficulty, allowed, n = 64) {
    const rng = mulberry32((seed ^ hash(`ff-roster:${stage}:${difficulty}:${arenaVersion(stage)}`)) >>> 0);
    const pool = [];
    for (const wave of WAVES[stage]) for (const [type, k] of Object.entries(wave.mix)) if (!allowed || allowed.includes(type)) for (let i = 0; i < k; i++) pool.push(type);
    if (!pool.length) return [];
    return Array.from({ length: n }, () => pool[Math.floor(rng() * pool.length)]);
  }

  // The scheduled roster: per wave, the opponents in spawn order. Seeded by
  // seed, difficulty and VERSION only; `allowed` (the stage's registry
  // entry) filters it, so nothing outside the stage can be scheduled.
  function schedule(stage, seed, difficulty, allowed) {
    const rng = mulberry32((seed ^ hash(`ff-waves:${stage}:${difficulty}:${arenaVersion(stage)}`)) >>> 0);
    const scale = SCALE[difficulty] || 1;
    return WAVES[stage].map((wave, index) => {
      const list = [];
      for (const [type, n] of Object.entries(wave.mix)) {
        if (allowed && !allowed.includes(type)) continue;
        for (let k = 0; k < Math.max(1, Math.round(n * scale)); k++) list.push(type);
      }
      for (let i = list.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [list[i], list[j]] = [list[j], list[i]]; }
      return { index, label: wave.label, final: Boolean(wave.final), every: wave.every, ...(wave.approach ? { approach: wave.approach } : {}), list, laneShift: Math.floor(rng() * 1000) };
    });
  }

  root.SpaceFirefight = { VERSION, WAVE_COUNT, KITS, WAVES, SCALE, ALIVE_CAP, INTERMISSION_MS, INTRO_MS, STAGE, CUSTOM_MAPS, mapPath, mapAssets, legacyStage, arenaVersion, TYPES, RULES, PLACE, generate, safeArena, checkArena, build, schedule, roster, spots, placeObjectives, checkObjectives, floorObjectives, mulberry32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceFirefight;
})(typeof window !== 'undefined' ? window : globalThis);
