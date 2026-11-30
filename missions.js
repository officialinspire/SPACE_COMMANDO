/*
 * SPACE COMMANDO – authored missions
 *
 * Hand-built campaign levels as data: named rooms with their floors,
 * ceilings, walls, platforms, ladders, cover, story anchors, trigger zones
 * and encounter entries, and the connectors between rooms. station-layout.js
 * compiles them to the same solids and ladders the procedural builder makes
 * (see buildAuthored there for the record formats). Quickplay keeps the
 * procedural builder.
 *
 * Levels (feet height in world units): L0 528 (the deck), L1 388, L2 248,
 * L3 108. Slabs are 14 thick, catwalks 10, bulkheads 24 wide.
 *
 * Encounters are finite: each room lists budgets that run only during the
 * named story steps, so a cleared room stays quiet and investigation gets
 * breathing room. `roster` weights use the stage roster's ids.
 *
 * `version` changes whenever the geometry, anchors or doors change in a way
 * that could invalidate a saved checkpoint position.
 *
 * Per room, beyond the geometry:
 *   enemies     the room's allowlist (roster ids). Encounters draw only from
 *               it, and only families on the stage's allowlist in index.js
 *               (STAGE_ENEMIES) whose sheets have loaded. If one family's
 *               sheet fails, the rest of the set stands in; a set left with
 *               nobody is spent quietly, so its lock never holds.
 *   encounters  { steps, budget, cap, every, roster, entries, after?, quota? }.
 *               `after` holds a set until that story trigger has fired.
 *               `quota: { id, kills }` (opt-in, on required gates only): the
 *               room's gate opens once `kills` credited defeats of this set
 *               (Normal; scaled with the budget on Easy and Hard, never above
 *               it) are made inside the room. The id is stable: tests and the
 *               status lane name the gate by it.
 *   anchors     story anchors and checkpoint marks (named by a trigger's
 *               `checkpoint` in story.js).
 *   foreground  [x, y, w, h, sprite?]: a sprite from the stage's objects
 *               atlas (hanging vines, neon), faded where it covers the player.
 * Connectors may carry `lock: { room, steps, label? }`. The exit may carry
 * `clearOf: room` (held while that room's encounter runs). `branches` name
 * each fork's routes (`closes`: the other route's entrance; `via`: points
 * the playthrough bot follows). `pacing` is the design budget per segment.
 */
(function (root) {
  'use strict';

  const L0 = 528, L1 = 388, L2 = 248, L3 = 108;

  const station = {
    id: 'station',
    version: 1,
    world: { width: 6200 },
    // Station roster: the four original families under their Station names.
    roster: {
      'breach-infantry': { base: 'zombie', label: 'Breach Infantry' },
      'phase-echo': { base: 'ghost', label: 'Phase Echoes' },
      sentry: { base: 'robot', label: 'Sentries' },
      'ravel-scout': { base: 'alien', label: 'Ravel Scouts' }
    },
    start: { x: 300, y: L0 },
    // The emergency shuttle, docked in the collar the player arrives through.
    exit: { x0: 30, x1: 190, y: L0, label: 'SHUTTLE', style: 'hatch' },
    // Estimated active first-clear play on Normal, minutes (a design budget,
    // not a measurement). A segment starts when the player first enters one
    // of its rooms, or when its story step begins.
    pacing: [
      { id: 'ingress', minutes: 3, from: { room: ['docking-collar'] } },
      { id: 'investigation', minutes: 4, from: { room: ['bay-plenum', 'observation-bay'] } },
      { id: 'engineering', minutes: 5, from: { room: ['engineering-entry'] } },
      { id: 'extraction', minutes: 3, from: { step: 'escape' } }
    ],
    rooms: [
      {
        id: 'docking-collar', label: 'Docking collar', style: 'hangar', bounds: [0, 248, 780, L0], floor: L0, ceiling: L2,
        recovery: true,
        solids: [['slab', 0, 234, 804], ['wall', 780, 248, 438], ['crate', 560, L0, 42, 22]],
        supplies: [['ammo', 'pistol', 440, L0], ['ammo', 'pistol', 470, L0]],
        zones: { corridor: [560, 248, 780, L0] },
        glass: [[48, 270, 600, 120]],
        foreground: [[220, 248, 14, 280], [700, 248, 12, 190]]
      },
      {
        id: 'quarantine-deck', label: 'Breached quarantine deck', style: 'deck', bounds: [804, 248, 1900, L0], floor: L0, ceiling: L2,
        solids: [['slab', 804, 234, 1096], ['wall', 1876, 0, 234], ['wall', 1876, 402, 482], ['slab', 1240, L1, 660], ['barricade', 980, L0, 70, 26], ['crate', 1150, L0, 42, 22], ['crate', 1600, L0, 42, 22], ['shield', 1700, L1, 36, 34]],
        ladders: [[1300, L1, L0]],
        zones: { breach: [880, 248, 1000, L0] },
        // The deck's long fight needs rounds on hand for a fresh pistol.
        supplies: [['ammo', 'pistol', 1180, L0], ['ammo', 'pistol', 1700, L1]],
        shade: [[804, 402, 436, 126, 0.25]],
        foreground: [[1120, 248, 16, 140], [1480, 402, 14, 126]],
        encounters: [
          { quota: { id: 'station/quarantine-deck', kills: 18 }, steps: ['recover'], budget: 24, cap: 3, every: 2400, roster: { 'breach-infantry': 1 }, entries: [[870, L0], [1450, L0], [1760, L0], [1520, L1], [1820, L1]] },
          { steps: ['escape'], budget: 4, cap: 3, every: 1500, roster: { 'breach-infantry': 2, 'ravel-scout': 1 }, entries: [[870, L0], [1450, L0], [1760, L0]] }
        ]
      },
      {
        // Route A: a low service duct along the deck (46 clear), dark and close.
        id: 'service-crawlway', label: 'Service crawlway', style: 'duct', bounds: [1900, 468, 3120, L0], floor: L0, ceiling: 482,
        solids: [['slab', 1900, 468, 1220]],
        shade: [[1900, 482, 1220, 46, 0.45]],
        encounters: [
          { quota: { id: 'station/service-crawlway', kills: 20 }, steps: ['recover'], budget: 27, cap: 3, every: 2600, roster: { 'breach-infantry': 2, 'phase-echo': 1 }, entries: [[2120, L0], [2520, L0], [2900, L0]] },
          { steps: ['escape'], budget: 3, cap: 2, every: 1600, roster: { 'breach-infantry': 1, 'phase-echo': 1 }, entries: [[2120, L0], [2520, L0], [2900, L0]] }
        ]
      },
      {
        // Route B: cargo catwalks over the duct roof, with gaps, a higher run and sentries.
        id: 'cargo-catwalk', label: 'Cargo catwalk', style: 'hold', bounds: [1900, L3, 3120, 468], floor: 468, ceiling: null,
        solids: [['catwalk', 1900, L1, 300], ['catwalk', 2270, L1, 260], ['catwalk', 2610, L1, 250], ['catwalk', 2920, L1, 200],
          ['catwalk', 2100, L2, 500], ['crate', 2380, L2, 42, 22], ['crate', 2060, 468, 42, 22], ['crate', 2760, 468, 42, 22],
          // The duct's far end: no climbing from the plenum onto the cargo floor.
          ['wall', 3096, 398, 468]],
        ladders: [[2150, L2, L1], [2400, L1, 468]],
        zones: { packet: [2980, 0, 3120, L0] },
        glass: [[1960, 120, 1100, 110]],
        foreground: [[2240, L2, 10, 150], [2880, 260, 12, 128]],
        encounters: [
          { quota: { id: 'station/cargo-catwalk', kills: 20 }, steps: ['recover'], budget: 27, cap: 3, every: 2500, roster: { sentry: 1, 'breach-infantry': 1, 'phase-echo': 1 }, entries: [[2000, 468], [2700, 468], [2320, L1], [2700, L1], [2450, L2]] }
        ]
      },
      {
        // Both routes rejoin under and on the observation bay; a calm plenum first.
        id: 'bay-plenum', label: 'Bay plenum', style: 'duct', bounds: [3120, 402, 3880, L0], floor: L0, ceiling: 402,
        recovery: true,
        ladders: [[3200, L1, L0]],
        supplies: [['ammo', 'pistol', 3400, L0], ['health', 3600, L0, 15]],
        shade: [[3120, 402, 760, 126, 0.3]]
      },
      {
        id: 'observation-bay', label: 'Observation bay', style: 'bay', bounds: [3120, 248, 3880, L1], floor: L1, ceiling: L2,
        solids: [['slab', 3120, L1, 784]],
        anchors: { analyst: [3560, L1] },
        glass: [[3150, 262, 700, 112]],
        // The lockdown breaks once the drive is out: the bay fills after the discovery, not before.
        encounters: [
          { quota: { id: 'station/observation-bay', kills: 23 }, steps: ['scuttle'], budget: 31, cap: 3, every: 2600, roster: { 'phase-echo': 2, sentry: 1 }, entries: [[3300, L1], [3720, L1]] }
        ]
      },
      {
        // Optional: crew quarters above the bay, supplies, rejoins the bay floor.
        id: 'crew-quarters', label: 'Crew quarters', style: 'quarters', bounds: [3300, L3, 3880, L2], floor: L2, ceiling: null,
        optional: true, recovery: true,
        solids: [['slab', 3300, L2, 580], ['wall', 3880, 0, 298], ['wall', 3880, 402, 438]],
        ladders: [[3800, L2, L1]],
        supplies: [['health', 3420, L2, 25], ['ammo', 'pistol', 3500, L2], ['ammo', 'rifle', 3560, L2]],
        shade: [[3300, 140, 580, 108, 0.2]]
      },
      {
        id: 'engineering-entry', label: 'Engineering gantry', style: 'gantry', bounds: [3904, L2, 4500, L1], floor: L1, ceiling: null,
        solids: [['slab', 3904, L1, 596], ['crate', 4020, L1, 42, 22]],
        ladders: [[4200, L1, L0]],
        foreground: [[4300, 262, 14, 126]],
        encounters: [
          { steps: ['scuttle'], budget: 17, cap: 3, every: 2300, roster: { 'ravel-scout': 2, 'breach-infantry': 1 }, entries: [[4100, L1], [4440, L1]] }
        ]
      },
      {
        id: 'reactor-floor', label: 'Reactor floor', style: 'gantry', bounds: [3904, 402, 6200, L0], floor: L0, ceiling: null,
        solids: [['crate', 4600, L0, 42, 22], ['shield', 5000, L0, 36, 34], ['barricade', 5500, L0, 70, 26]],
        shade: [[3904, 402, 2296, 126, 0.18]],
        encounters: [
          { steps: ['scuttle'], budget: 14, cap: 2, every: 2800, roster: { sentry: 1, 'ravel-scout': 1 }, entries: [[4500, L0], [5200, L0], [5800, L0]] },
          { steps: ['escape'], budget: 4, cap: 3, every: 1400, roster: { 'breach-infantry': 2, 'ravel-scout': 1 }, entries: [[4500, L0], [5200, L0], [5800, L0]] }
        ]
      },
      {
        // A quiet landing halfway up the gantry.
        id: 'gantry-landing', label: 'Gantry landing', style: 'gantry', bounds: [4400, L3, 4800, L2], floor: L2, ceiling: L3,
        recovery: true,
        solids: [['slab', 4400, L2, 600]],
        ladders: [[4440, L2, L1]],
        supplies: [['health', 4600, L2, 15]]
      },
      {
        id: 'upper-gantry', label: 'Upper gantry', style: 'gantry', bounds: [4800, 0, 5300, L2], floor: L3, ceiling: null,
        solids: [['slab', 4800, L3, 1250]],
        ladders: [[4900, L3, L2]],
        encounters: [
          { quota: { id: 'station/upper-gantry', kills: 18 }, steps: ['scuttle'], budget: 24, cap: 3, every: 2400, roster: { 'ravel-scout': 2, 'phase-echo': 1 }, entries: [[5060, L3], [5240, L3]] }
        ]
      },
      {
        // The scuttle console; past it, a service drop to the reactor floor.
        id: 'scuttle-console', label: 'Upper scuttle console', style: 'console', bounds: [5300, 0, 6050, L3], floor: L3, ceiling: null,
        anchors: { scuttle: [5700, L3] },
        glass: [[5340, 10, 660, 80]],
        encounters: [
          { quota: { id: 'station/scuttle-console', kills: 13 }, steps: ['scuttle'], budget: 17, cap: 2, every: 2600, roster: { 'phase-echo': 1, 'ravel-scout': 1 }, entries: [[5450, L3], [5950, L3]] }
        ]
      }
    ],
    // The split: each route alone must reach the observation bay floor.
    // `via`: points along the route (the playthrough bot follows them).
    // `explore`: optional rooms and rewards a first-time player looks into
    // ([x, floorY, note, branch?]); the first-clear playthrough visits them.
    explore: [[3500, L2, 'crew quarters']],
    branches: [
      { id: 'service-crawlway', closes: ['quarantine-catwalk'], reach: [3560, L1], rejoin: 'observation-bay', via: [[2500, L0]] },
      { id: 'cargo-catwalk', closes: ['quarantine-crawlway'], reach: [3560, L1], rejoin: 'observation-bay', via: [[2100, L1], [2700, L1]] }
    ],
    // The escape countdown starts at this anchor.
    escapeFrom: 'scuttle',
    connectors: [
      { id: 'collar-quarantine', from: 'docking-collar', to: 'quarantine-deck', kind: 'doorway', at: [784, 438, L0] },
      // `lock`: the room's exits seal while that room's encounter for those
      // steps is under way (the player inside, enemies left), then open.
      { id: 'quarantine-crawlway', from: 'quarantine-deck', to: 'service-crawlway', kind: 'tunnel', at: [1900, 482, L0], lock: { room: 'quarantine-deck', steps: ['recover'] } },
      { id: 'quarantine-catwalk', from: 'quarantine-deck', to: 'cargo-catwalk', kind: 'catwalk', at: [1900, 248, L1], lock: { room: 'quarantine-deck', steps: ['recover'] } },
      { id: 'crawlway-plenum', from: 'service-crawlway', to: 'bay-plenum', kind: 'tunnel', at: [3120, 482, L0], lock: { room: 'service-crawlway', steps: ['recover'] } },
      // Spans the cargo floor's edge too, so dropping into the plenum can't skip it.
      { id: 'catwalk-bay', from: 'cargo-catwalk', to: 'observation-bay', kind: 'catwalk', at: [3120, 248, 468], lock: { room: 'cargo-catwalk', steps: ['recover'] } },
      { id: 'plenum-bay', from: 'bay-plenum', to: 'observation-bay', kind: 'ladder', at: [3200, L1, L0] },
      { id: 'bay-quarters', from: 'observation-bay', to: 'crew-quarters', kind: 'ladder', at: [3800, L2, L1] },
      // The observation lockdown: the bay's way on to engineering.
      { id: 'bay-engineering', from: 'observation-bay', to: 'engineering-entry', kind: 'doorway', at: [3884, 298, L1], lock: { room: 'observation-bay', steps: ['scuttle'] } },
      // The service gate on the deck: shut until the self-destruct is armed,
      // then the shortcut from the reactor floor back to the shuttle.
      { id: 'service-gate', from: 'reactor-floor', to: 'bay-plenum', kind: 'shortcut', fromAnchor: 'scuttle', at: [3884, 438, L0] },
      { id: 'entry-reactor', from: 'engineering-entry', to: 'reactor-floor', kind: 'ladder', at: [4200, L1, L0] },
      { id: 'entry-landing', from: 'engineering-entry', to: 'gantry-landing', kind: 'ladder', at: [4440, L2, L1] },
      { id: 'landing-upper', from: 'gantry-landing', to: 'upper-gantry', kind: 'ladder', at: [4900, L3, L2] },
      { id: 'upper-console', from: 'upper-gantry', to: 'scuttle-console', kind: 'doorway', at: [5300, 0, L3], lock: { room: 'upper-gantry', steps: ['scuttle'] } },
      { id: 'console-drop', from: 'scuttle-console', to: 'reactor-floor', kind: 'drop', at: [6050, L3, L0] }
    ]
  };

  // ------------------------------------------------------------ Jungle Planet
  // Route shape: a long climb that dips into the facility and rises again.
  // The ravine splits into a fast ground route (dinosaur fights on broad
  // ground) and a slow canopy climb (vine ladders and ledge jumps, out of
  // the dinosaurs' reach) that rejoin at the annex. Rhythm: open-field
  // pounces, a quiet annex, then rangers sniping from stone ledges, the
  // upload defense, and a climb under fire to the hauler. After the relay,
  // the facility fence is the shortcut to the freight gantry; before it,
  // the only way there is the long climb over the relay chamber's roof.
  const jungle = {
    id: 'jungle',
    version: 1,
    world: { width: 6600 },
    roster: {
      dinosaur: { base: 'jungle-dinosaur', label: 'Dinosaurs' },
      ranger: { base: 'jungle-dark-elf', label: 'Dark Elf rangers' }
    },
    start: { x: 150, y: L0 },
    // The hauler's ramp holds until the gantry's last wave is down (with the room locks' safety timeout).
    exit: { x0: 6440, x1: 6600, y: L2, label: 'HAULER', clearOf: 'freight-gantry', clearHint: 'The hauler won’t lower its ramp under fire. Clear the gantry.' },
    pacing: [
      { id: 'landing', minutes: 3, from: { room: ['crash-basin'] } },
      { id: 'traversal', minutes: 4, from: { room: ['ravine-floor', 'canopy'] } },
      { id: 'facility', minutes: 5, from: { room: ['research-annex', 'relay-perimeter'] } },
      { id: 'extraction', minutes: 3, from: { step: 'hauler' } }
    ],
    rooms: [
      {
        // The crash site: broad, open ground for the first pounces, a wreck
        // and a boulder ledge to get above them.
        id: 'crash-basin', label: 'Crash basin', style: 'open', bounds: [0, L2, 1300, L0], floor: L0, ceiling: null,
        enemies: ['dinosaur'],
        // Boulders and the trunk are low cover the dinosaurs hop, so the basin
        // and ravine stay one broad run; stone blocks stand only where rangers perch.
        solids: [['barricade', 380, L0, 52, 26], ['shield', 960, L0, 84, 34], ['crate', 640, L0, 45, 22]],
        supplies: [['ammo', 'pistol', 250, L0], ['health', 1100, L0, 15]],
        zones: { mast: [260, 0, 620, L0] },
        foreground: [[520, 300, 60, 120, 'hanging-vines']],
        encounters: [
          { quota: { id: 'jungle/crash-basin', kills: 9 }, steps: ['relay'], budget: 12, cap: 2, every: 4200, roster: { dinosaur: 1 }, entries: [[1180, L0], [1240, L0], [820, L0]] }
        ]
      },
      {
        // The ground route: boulder ledges to hop and two dinosaur runs.
        id: 'ravine-floor', label: 'Ravine floor', style: 'open', bounds: [1300, L1, 3000, L0], floor: L0, ceiling: null,
        enemies: ['dinosaur'],
        solids: [['shield', 1700, L0, 84, 34], ['barricade', 2010, L0, 52, 26], ['shield', 2350, L0, 84, 34]],
        shade: [[1300, 402, 1700, 126, 0.16]],
        anchors: { 'ravine-mouth': [1420, L0] },
        zones: { ravine: [1310, 0, 1500, L0] },
        foreground: [[1580, 420, 70, 108, 'fern-clump'], [2560, 430, 64, 98, 'fern-clump']],
        encounters: [
          { quota: { id: 'jungle/ravine-floor', kills: 11 }, steps: ['relay'], budget: 15, cap: 2, every: 3400, roster: { dinosaur: 1 }, entries: [[2100, L0], [2240, L0], [2700, L0], [2880, L0]] }
        ]
      },
      {
        // The canopy: vines and stone ledges over the ravine; no dinosaur
        // reaches it, and its top ledge holds supplies.
        id: 'canopy', label: 'Canopy', style: 'open', bounds: [1300, 0, 3000, L1], floor: L1, ceiling: null,
        solids: [['catwalk', 1320, L1, 330], ['catwalk', 1760, L1, 260], ['catwalk', 1840, L2, 460], ['catwalk', 2420, L2, 280], ['catwalk', 2810, L2, 190]],
        ladders: [[1380, L1, L0], [1960, L2, L1]],
        supplies: [['ammo', 'rifle', 2500, L2], ['health', 2600, L2, 20]],
        foreground: [[2200, 120, 80, 128, 'hanging-vines']]
      },
      {
        // A quiet research annex; both routes rejoin here (ground door,
        // roof hatch). The recorder is optional, on the mezzanine.
        id: 'research-annex', label: 'Abandoned research annex', style: 'annex', bounds: [3000, L2, 4100, L0], floor: L0, ceiling: L2,
        recovery: true,
        solids: [['slab', 3000, L2, 1100], ['wall', 3000, 262, 438], ['wall', 4076, 262, 438], ['slab', 3600, L1, 476], ['crate', 3400, L0, 45, 22]],
        ladders: [[3150, L2, L0], [3640, L1, L0]],
        anchors: { recorder: [3950, L1], 'annex-door': [3060, L0] },
        zones: { annex: [3024, 0, 3300, L0] },
        supplies: [['ammo', 'pistol', 3500, L0], ['health', 3800, L0, 20], ['ammo', 'rifle', 3820, L1]],
        glass: [[3300, 290, 260, 70]],
        shade: [[3024, 402, 576, 126, 0.2]]
      },
      {
        // The relay perimeter: the rangers' first appearance, from stone
        // ledges, with boulders to break their line of sight.
        id: 'relay-perimeter', label: 'Relay perimeter', style: 'open', bounds: [4100, 0, 5100, L0], floor: L0, ceiling: null,
        enemies: ['ranger'],
        solids: [['shield', 4380, L0, 74, 30], ['block', 4480, L0, 130, 48], ['shield', 4756, L0, 74, 30], ['block', 4830, L0, 130, 48],
          ['catwalk', 4560, L1, 480], ['catwalk', 4900, L2, 200]],
        ladders: [[4660, L1, L0], [4980, L2, L1]],
        zones: { elves: [4110, 0, 4330, L0], 'relay-gate': [5060, 0, 5120, L0] },
        supplies: [['health', 4150, L0, 20]],
        foreground: [[4300, 300, 70, 120, 'hanging-vines']],
        encounters: [
          { quota: { id: 'jungle/relay-perimeter', kills: 13 }, steps: ['relay'], after: 'elves', budget: 17, cap: 2, every: 2800, roster: { ranger: 1 }, entries: [[4500, 480], [4860, 480], [5020, L0]] }
        ]
      },
      {
        // The relay chamber: the upload defense. Dinosaurs on the floor,
        // rangers on the corner ledges; the fence east is the shortcut.
        id: 'relay-chamber', label: 'Relay chamber', style: 'relay', bounds: [5100, 262, 5920, L0], floor: L0, ceiling: L2,
        enemies: ['dinosaur', 'ranger'],
        solids: [['slab', 5100, L2, 820], ['wall', 5100, 262, 438], ['wall', 5896, 262, 438], ['block', 5180, L0, 110, 48], ['block', 5730, L0, 110, 48]],
        anchors: { relay: [5480, L0] },
        supplies: [['ammo', 'pistol', 5220, 480], ['health', 5780, 480, 15]],
        glass: [[5300, 280, 420, 60]],
        encounters: [
          { steps: ['upload'], budget: 10, cap: 3, every: 2000, roster: { dinosaur: 1, ranger: 1 }, entries: [[5200, 480], [5760, 480], [5320, L0], [5660, L0]] }
        ]
      },
      {
        // The freight gantry: a climb to the hauler under ranger fire.
        id: 'freight-gantry', label: 'Freight gantry', style: 'open', bounds: [5920, 0, 6600, L0], floor: L0, ceiling: null,
        enemies: ['dinosaur', 'ranger'],
        solids: [['catwalk', 5920, L2, 200], ['catwalk', 6000, L1, 380], ['slab', 6250, L2, 350], ['crate', 6150, L1, 45, 22], ['barricade', 6400, L0, 52, 26], ['crate', 6370, L2, 45, 22]],
        ladders: [[6040, L1, L0], [6300, L2, L1]],
        supplies: [['health', 6100, L0, 15]],
        encounters: [
          { quota: { id: 'jungle/freight-gantry', kills: 13 }, steps: ['hauler'], budget: 17, cap: 2, every: 2200, roster: { ranger: 2, dinosaur: 1 }, entries: [[6220, L1], [6420, L2], [6500, L0], [6560, L2], [5980, L0]] }
        ]
      }
    ],
    explore: [[3950, L1, 'field recorder'], [2550, L2, 'canopy supplies', 'canopy']],
    branches: [
      { id: 'ravine-floor', closes: ['canopy-roof'], reach: [3600, L0], rejoin: 'research-annex', via: [[1500, L0], [2150, L0], [2650, L0]] },
      { id: 'canopy', closes: ['ravine-annex'], reach: [3600, L0], rejoin: 'research-annex', via: [[1500, L1], [2550, L2]] }
    ],
    connectors: [
      // `lock`: as on the station, a room's way on seals while its encounter runs.
      { id: 'basin-ravine', from: 'crash-basin', to: 'ravine-floor', kind: 'trail', at: [1300, 402, L0], lock: { room: 'crash-basin', steps: ['relay'], label: 'Root snare' } },
      { id: 'basin-canopy', from: 'crash-basin', to: 'canopy', kind: 'ladder', at: [1380, L1, L0] },
      { id: 'ravine-annex', from: 'ravine-floor', to: 'research-annex', kind: 'doorway', at: [3000, 438, L0], lock: { room: 'ravine-floor', steps: ['relay'], label: 'Annex shutter' } },
      { id: 'canopy-roof', from: 'canopy', to: 'research-annex', kind: 'hatch', at: [2984, 0, L2], lock: { room: 'ravine-floor', steps: ['relay'], label: 'Annex shutter' } },
      { id: 'annex-perimeter', from: 'research-annex', to: 'relay-perimeter', kind: 'doorway', at: [4076, 438, L0] },
      { id: 'perimeter-chamber', from: 'relay-perimeter', to: 'relay-chamber', kind: 'doorway', at: [5100, 438, L0], lock: { room: 'relay-perimeter', steps: ['relay'], label: 'Perimeter gate' } },
      { id: 'roof-gantry', from: 'relay-chamber', to: 'freight-gantry', kind: 'catwalk', at: [5920, 0, L2] },
      // The facility fence: shut until the relay has power, then the freight shortcut.
      { id: 'freight-fence', from: 'relay-chamber', to: 'freight-gantry', kind: 'shortcut', fromAnchor: 'relay', at: [5896, 438, L0] }
    ]
  };

  // ---------------------------------------------------------------- CyberCity
  // Route shape: a street that splits into a low, covered utility tunnel and
  // an exposed roof walkway, then climbs inside the impound. The tunnel is
  // tight cover and close thugs; the roof is long sight lines and police,
  // but it returns the player onto a safe ledge high in the impound. After
  // the terminal, the security chute is the shortcut down to the berth.
  const cyber = {
    id: 'cyber',
    version: 1,
    world: { width: 6600 },
    roster: {
      thug: { base: 'cybercity-thug', label: 'Toll thugs' },
      police: { base: 'cybercity-police', label: 'Police' }
    },
    start: { x: 150, y: L0 },
    exit: { x0: 6440, x1: 6600, y: L0, label: 'COURIER', clearOf: 'courier-berth', clearHint: 'The courier won’t launch with police on the berth. Clear it.' },
    pacing: [
      { id: 'entry', minutes: 3, from: { room: ['scan-lane'] } },
      { id: 'bypass', minutes: 4, from: { room: ['utility-tunnel', 'neon-roof'] } },
      { id: 'impound', minutes: 5, from: { room: ['impound'] } },
      { id: 'launch', minutes: 3, from: { step: 'courier' } }
    ],
    rooms: [
      {
        // The scan lane: a police checkpoint behind barricades.
        id: 'scan-lane', label: 'Scan lane', style: 'open', bounds: [0, L2, 1250, L0], floor: L0, ceiling: null,
        recovery: true,
        enemies: ['police'],
        solids: [['barricade', 780, L0, 64, 26], ['crate', 1000, L0, 41, 30]],
        supplies: [['ammo', 'pistol', 260, L0]],
        zones: { scan: [280, 0, 620, L0] },
        foreground: [[560, 300, 70, 34, 'neon-fixture']],
        encounters: [
          { quota: { id: 'cyber/scan-lane', kills: 10 }, steps: ['terminal'], budget: 14, cap: 2, every: 3400, roster: { police: 1 }, entries: [[1120, L0], [1190, L0]] }
        ]
      },
      {
        // The toll alley: an open floor so each thug's windup reads; the
        // fork's two doorways east. It seals while the toll is collected.
        id: 'toll-alley', label: 'Toll alley', style: 'alley', bounds: [1250, L2, 2324, L0], floor: L0, ceiling: L2,
        enemies: ['thug'],
        solids: [['slab', 1250, L2, 1074], ['wall', 1250, 262, 438], ['slab', 2050, L1, 250], ['wall', 2300, 262, 298], ['wall', 2300, 402, 438], ['crate', 1320, L0, 41, 30]],
        ladders: [[2120, L1, L0]],
        zones: { toll: [1280, 262, 1520, L0], bypass: [2240, 0, 2400, L0] },
        anchors: { fork: [2340, L0] },
        shade: [[1274, 262, 1026, 266, 0.12]],
        encounters: [
          { quota: { id: 'cyber/toll-alley', kills: 15 }, steps: ['terminal'], budget: 20, cap: 2, every: 2800, roster: { thug: 1 }, entries: [[1750, L0], [1950, L0], [1550, L0]] }
        ]
      },
      {
        // The lower bypass: a low utility tunnel, close crates, thugs and a
        // patrol at the far end.
        id: 'utility-tunnel', label: 'Utility tunnel', style: 'tunnel', bounds: [2324, 454, 3800, L0], floor: L0, ceiling: 454,
        enemies: ['thug', 'police'],
        solids: [['block', 2324, 454, 1476, 66], ['crate', 2620, L0, 30, 22], ['crate', 3020, L0, 30, 22], ['barricade', 3380, L0, 54, 22]],
        supplies: [['ammo', 'pistol', 2800, L0]],
        shade: [[2324, 454, 1476, 74, 0.32]],
        encounters: [
          { quota: { id: 'cyber/utility-tunnel', kills: 18 }, steps: ['terminal'], budget: 24, cap: 2, every: 2700, roster: { thug: 2, police: 1 }, entries: [[2900, L0], [3250, L0], [3650, L0]] }
        ]
      },
      {
        // The upper bypass: the tunnel's roof walkway, exposed, with a
        // neon sign to climb over; it ends on a safe ledge inside the impound.
        id: 'neon-roof', label: 'Neon roof', style: 'open', bounds: [2324, 0, 3800, L1], floor: L1, ceiling: null,
        enemies: ['police'],
        solids: [['wall', 3000, 258, L1], ['catwalk', 2860, L2, 360], ['catwalk', 3300, L2, 240]],
        ladders: [[2920, L2, L1], [3140, L2, L1]],
        supplies: [['ammo', 'rifle', 3400, L2], ['health', 3480, L2, 20]],
        foreground: [[2700, 340, 80, 38, 'neon-fixture'], [3500, 330, 80, 40, 'cables-and-pipes']],
        encounters: [
          { quota: { id: 'cyber/neon-roof', kills: 15 }, steps: ['terminal'], budget: 20, cap: 2, every: 3000, roster: { police: 1 }, entries: [[2700, L1], [3060, L2], [3600, L1]] }
        ]
      },
      {
        // The impound security room: a climb to the terminal past police on
        // the platforms. The gate east opens with the terminal; so does the
        // security chute from the terminal deck down to the berth.
        id: 'impound', label: 'Impound security', style: 'impound', bounds: [3800, 0, 5300, L0], floor: L0, ceiling: null,
        enemies: ['police', 'thug'],
        solids: [['slab', 3800, L1, 140], ['shield', 3900, L1, 40, 40], ['slab', 4000, L1, 480], ['slab', 4400, L2, 876],
          ['wall', 5276, 0, 158], ['wall', 5276, L2, 438], ['crate', 4300, L0, 41, 30], ['crate', 4700, L0, 41, 30], ['shield', 4600, L2, 40, 40]],
        ladders: [[3830, L1, L0], [4040, L1, L0], [4440, L2, L1]],
        anchors: { terminal: [4950, L2], 'impound-door': [3860, L0] },
        zones: { lockdown: [3810, 0, 4000, L0] },
        supplies: [['health', 4100, L1, 20], ['ammo', 'pistol', 4500, L0]],
        glass: [[4520, 40, 600, 120]],
        encounters: [
          { quota: { id: 'cyber/impound', kills: 18 }, steps: ['terminal'], budget: 24, cap: 3, every: 2400, roster: { police: 2, thug: 1 }, entries: [[4250, L1], [4800, L2], [5100, L2], [4500, L0], [5100, L0]] },
          // The response team, once the gate is open.
          { quota: { id: 'cyber/impound', kills: 15 }, steps: ['courier'], budget: 20, cap: 3, every: 2000, roster: { police: 1, thug: 1 }, entries: [[4250, L1], [4800, L2], [5100, L2], [4500, L0], [5100, L0]] }
        ]
      },
      {
        // The courier berth: the launch run past a last patrol.
        id: 'courier-berth', label: 'Courier berth', style: 'open', bounds: [5300, 0, 6600, L0], floor: L0, ceiling: null,
        enemies: ['police', 'thug'],
        solids: [['catwalk', 5300, L2, 260], ['crate', 5800, L0, 41, 30], ['barricade', 6150, L0, 64, 26]],
        foreground: [[6000, 300, 80, 38, 'neon-fixture']],
        encounters: [
          { quota: { id: 'cyber/courier-berth', kills: 15 }, steps: ['courier'], budget: 20, cap: 3, every: 2200, roster: { police: 1, thug: 1 }, entries: [[5700, L0], [6050, L0], [6350, L0], [5450, L2]] }
        ]
      }
    ],
    explore: [[3440, L2, 'roof supplies', 'neon-roof']],
    branches: [
      { id: 'utility-tunnel', closes: ['alley-stair'], reach: [4150, L0], rejoin: 'impound', via: [[3100, L0]] },
      { id: 'neon-roof', closes: ['alley-tunnel'], reach: [4150, L0], rejoin: 'impound', via: [[2600, L1], [3400, L2]] }
    ],
    connectors: [
      { id: 'lane-alley', from: 'scan-lane', to: 'toll-alley', kind: 'doorway', at: [1250, 438, L0], lock: { room: 'scan-lane', steps: ['terminal'], label: 'Scan gate' } },
      { id: 'alley-tunnel', from: 'toll-alley', to: 'utility-tunnel', kind: 'doorway', at: [2300, 438, L0], lock: { room: 'toll-alley', steps: ['terminal'] } },
      { id: 'alley-stair', from: 'toll-alley', to: 'neon-roof', kind: 'doorway', at: [2300, 298, L1], lock: { room: 'toll-alley', steps: ['terminal'] } },
      { id: 'tunnel-impound', from: 'utility-tunnel', to: 'impound', kind: 'doorway', at: [3800, 454, L0], lock: { room: 'utility-tunnel', steps: ['terminal'], label: 'Tunnel shutter' } },
      { id: 'roof-impound', from: 'neon-roof', to: 'impound', kind: 'ledge', at: [3800, 0, L1], lock: { room: 'neon-roof', steps: ['terminal'], label: 'Roof fence' } },
      // After the terminal the impound locks down once more: both ways to the berth hold until the response team is down.
      { id: 'impound-gate', from: 'impound', to: 'courier-berth', kind: 'doorway', at: [5276, 438, L0], lock: { room: 'impound', steps: ['courier'], label: 'Impound lockdown' } },
      // The security chute: shut until the terminal, then the shortcut to the berth.
      { id: 'terminal-chute', from: 'impound', to: 'courier-berth', kind: 'shortcut', fromAnchor: 'terminal', at: [5276, 158, L2], lock: { room: 'impound', steps: ['courier'], label: 'Impound lockdown' } }
    ]
  };

  // ------------------------------------------------------ Ancient Planet Ruins
  // Route shape: a climb up to a temple, a hub with two routes that branch
  // and come back (either order), then deeper in and out the far side. The
  // dunes and the stepped sandstone terrace rise to the temple doors; the
  // antechamber is the hub: down a rope ladder to the collapsed lower tunnel
  // (terminal A), up one to the pillared gallery (terminal B). Both power
  // the inner threshold, which leads through the sanctum to the archive
  // (the drive, the reveal, the uplink defense). Once the record has copied
  // the extraction passage opens and descends to the courier. Dark Elf
  // rangers are the pressure throughout; Sentries guard the optional crypt
  // under the archive, with its supplies.
  const desert = {
    id: 'desert',
    version: 1,
    world: { width: 7000 },
    roster: {
      ranger: { base: 'jungle-dark-elf', label: 'Dark Elf rangers' },
      guardian: { base: 'robot', label: 'Archive Sentries' }
    },
    start: { x: 150, y: L0 },
    exit: { x0: 6840, x1: 7000, y: L0, label: 'COURIER', clearOf: 'extraction-passage', clearHint: 'The courier can’t lift off under fire. Clear the passage.' },
    pacing: [
      { id: 'entry', minutes: 3, from: { room: ['dunes'] } },
      { id: 'power', minutes: 5, from: { room: ['antechamber'] } },
      { id: 'archive', minutes: 4, from: { step: 'activate' } },
      { id: 'extraction', minutes: 3, from: { step: 'extract' } }
    ],
    rooms: [
      {
        // The dunes: sand mounds the rangers hold, a toppled wall for cover.
        id: 'dunes', label: 'Dunes', style: 'open', bounds: [0, L2, 1500, L0], floor: L0, ceiling: null,
        enemies: ['ranger'],
        solids: [['barricade', 380, L0, 68, 26], ['block', 600, L0, 160, 40], ['crate', 900, L0, 34, 31], ['block', 1100, L0, 180, 46]],
        supplies: [['ammo', 'pistol', 250, L0]],
        zones: { arrival: [240, 0, 640, L0] },
        encounters: [
          { quota: { id: 'desert/dunes', kills: 13 }, steps: ['power'], budget: 17, cap: 2, every: 3200, roster: { ranger: 1 }, entries: [[640, 488], [1150, 482], [1430, L0]] }
        ]
      },
      {
        // The sandstone terrace: three steps up to the temple doors, rangers on top.
        id: 'terrace', label: 'Sandstone terrace', style: 'open', bounds: [1500, L2, 2600, L0], floor: L1, ceiling: null,
        enemies: ['ranger'],
        solids: [['block', 1560, L0, 200, 46], ['block', 1760, L0, 200, 92], ['block', 1960, L0, 640, 140], ['crate', 2180, L1, 37, 34], ['barricade', 2420, L1, 68, 26],
          ['wall', 2600, 122, 298]],
        supplies: [['health', 1640, 482, 15]],
        zones: { terrace: [1500, 0, 1560, L0], 'threshold-elf': [2350, 0, 2590, L1] },
        encounters: [
          { quota: { id: 'desert/terrace', kills: 15 }, steps: ['power'], budget: 20, cap: 2, every: 2900, roster: { ranger: 1 }, entries: [[1820, 436], [2300, L1], [2540, L1]] }
        ]
      },
      {
        // The antechamber: the hub. Down to the tunnel, up to the gallery,
        // and east the inner threshold. A quiet room with supplies.
        id: 'antechamber', label: 'Antechamber', style: 'temple', bounds: [2600, 262, 3392, L1], floor: L1, ceiling: L2,
        recovery: true,
        solids: [['slab', 2600, L3, 3200], ['slab', 2600, L1, 800], ['slab', 2600, L2, 2100]],
        ladders: [[2760, L1, L0], [3300, L2, L1]],
        anchors: { antechamber: [2900, L1] },
        zones: { antechamber: [2630, 262, 3000, L1] },
        supplies: [['health', 3050, L1, 20], ['ammo', 'pistol', 3120, L1], ['ammo', 'rifle', 3180, L1]],
        glass: [[2980, 280, 160, 60]],
        foreground: [[2700, 262, 20, 126], [3240, 262, 20, 126]]
      },
      {
        // The collapsed lower tunnel: rubble underfoot, fallen slabs overhead,
        // rangers in the dark; terminal A at its far end.
        id: 'lower-tunnel', label: 'Collapsed lower tunnel', style: 'dig', bounds: [2600, 402, 4700, L0], floor: L0, ceiling: 402,
        enemies: ['ranger'],
        solids: [['barricade', 3000, L0, 68, 26], ['block', 3300, 460, 160, 58], ['barricade', 3720, L0, 68, 26], ['block', 4100, 460, 140, 58], ['wall', 4676, 402, L0]],
        anchors: { 'terminal-a': [4560, L0] },
        shade: [[2600, 402, 2100, 126, 0.3]],
        encounters: [
          { quota: { id: 'desert/lower-tunnel', kills: 15 }, steps: ['power'], budget: 20, cap: 2, every: 2900, roster: { ranger: 1 }, entries: [[3200, L0], [3900, L0], [4380, L0]] }
        ]
      },
      {
        // The pillared gallery: long sight lines broken by pillar bases;
        // terminal B at its far end.
        id: 'pillared-gallery', label: 'Pillared gallery', style: 'gallery', bounds: [2600, 122, 4700, L2], floor: L2, ceiling: 122,
        enemies: ['ranger'],
        // Pillar bases: cover (low enough to jump, tall enough to break a ranger's line).
        solids: [['shield', 3520, L2, 37, 34], ['shield', 3920, L2, 37, 34], ['shield', 4270, L2, 37, 34], ['wall', 4676, 122, L2]],
        anchors: { 'terminal-b': [4560, L2] },
        foreground: [[3440, 122, 26, 126], [3840, 122, 26, 126], [4200, 122, 26, 126]],
        encounters: [
          { quota: { id: 'desert/pillared-gallery', kills: 15 }, steps: ['power'], budget: 20, cap: 2, every: 2900, roster: { ranger: 1 }, entries: [[3720, L2], [4100, L2], [4440, L2]] }
        ]
      },
      {
        // The sanctum: past the threshold, a corridor to the archive.
        id: 'sanctum', label: 'Sanctum', style: 'temple', bounds: [3392, 262, 4700, L1], floor: L1, ceiling: L2,
        solids: [['slab', 3400, L1, 1300]],
        anchors: { 'sanctum-door': [3460, L1] },
        zones: { sanctum: [3410, 262, 3700, L1] },
        foreground: [[3900, 262, 20, 126], [4400, 262, 20, 126]]
      },
      {
        // The archive: the drive, the reveal, then the uplink defense with
        // rangers on the lintels.
        id: 'archive', label: 'Archive', style: 'archive', bounds: [4700, 122, 5800, L1], floor: L1, ceiling: 122,
        enemies: ['ranger'],
        solids: [['slab', 4700, L1, 1100], ['catwalk', 4800, L2, 240], ['catwalk', 5460, L2, 240], ['crate', 5000, L1, 37, 34], ['crate', 5500, L1, 37, 34], ['wall', 5800, 122, 262]],
        ladders: [[4840, L2, L1], [5620, L2, L1], [5100, L1, L0]],
        anchors: { archive: [5250, L1] },
        glass: [[4900, 150, 800, 70]],
        encounters: [
          { quota: { id: 'desert/archive', kills: 10 }, steps: ['activate'], budget: 14, cap: 3, every: 2600, roster: { ranger: 1 }, entries: [[4760, L1], [5740, L1], [4860, L2], [5520, L2]] },
          { steps: ['uplink'], budget: 12, cap: 3, every: 1900, roster: { ranger: 1 }, entries: [[4860, L2], [5520, L2], [4760, L1], [5740, L1]] }
        ]
      },
      {
        // Optional: the crypt under the archive, guarded by Sentries, with supplies.
        id: 'crypt', label: 'Guardian crypt', style: 'crypt', bounds: [4700, 402, 5800, L0], floor: L0, ceiling: 402,
        optional: true,
        enemies: ['guardian'],
        solids: [['wall', 5776, 402, L0], ['crate', 5300, L0, 34, 31]],
        supplies: [['health', 5500, L0, 30], ['ammo', 'rifle', 5560, L0], ['ammo', 'pistol', 5620, L0]],
        shade: [[4700, 402, 1100, 126, 0.3]],
        encounters: [
          { steps: ['activate', 'uplink', 'extract'], budget: 7, cap: 2, every: 3000, roster: { guardian: 1 }, entries: [[4800, L0], [5650, L0]] }
        ]
      },
      {
        // The extraction passage: down the steps and out to the courier.
        id: 'extraction-passage', label: 'Extraction passage', style: 'open', bounds: [5800, L2, 7000, L0], floor: L0, ceiling: null,
        enemies: ['ranger'],
        solids: [['block', 5800, L0, 256, 140], ['block', 6056, L0, 200, 92], ['block', 6256, L0, 200, 46], ['barricade', 6620, L0, 68, 26]],
        encounters: [
          { quota: { id: 'desert/extraction-passage', kills: 15 }, steps: ['extract'], budget: 20, cap: 3, every: 2000, roster: { ranger: 1 }, entries: [[6100, 436], [6300, 482], [6560, L0], [6760, L0]] }
        ]
      }
    ],
    explore: [[5540, L0, 'guardian crypt']],
    branches: [
      { id: 'lower-tunnel', closes: ['hub-gallery'], reach: [4560, L0], rejoin: 'lower-tunnel', via: [[3600, L0]], anchor: 'terminal-a' },
      { id: 'pillared-gallery', closes: ['hub-tunnel'], reach: [4560, L2], rejoin: 'pillared-gallery', via: [[3700, L2]], anchor: 'terminal-b' }
    ],
    connectors: [
      { id: 'dunes-terrace', from: 'dunes', to: 'terrace', kind: 'trail', at: [1500, 402, L0], lock: { room: 'dunes', steps: ['power'], label: 'Ward line' } },
      { id: 'temple-doors', from: 'terrace', to: 'antechamber', kind: 'doorway', at: [2600, 298, L1], lock: { room: 'terrace', steps: ['power'], label: 'Temple doors' } },
      { id: 'hub-tunnel', from: 'antechamber', to: 'lower-tunnel', kind: 'ladder', at: [2752, 402, L0] },
      { id: 'hub-gallery', from: 'antechamber', to: 'pillared-gallery', kind: 'ladder', at: [3292, 122, 248] },
      { id: 'inner-threshold', from: 'antechamber', to: 'sanctum', kind: 'doorway', at: [3376, 262, L1] },
      { id: 'sanctum-archive', from: 'sanctum', to: 'archive', kind: 'doorway', at: [4700, 262, L1] },
      { id: 'archive-crypt', from: 'archive', to: 'crypt', kind: 'ladder', at: [5100, L1, L0] },
      { id: 'extraction-passage', from: 'archive', to: 'extraction-passage', kind: 'doorway', at: [5800, 262, L1] }
    ]
  };

  root.SpaceMissions = { station, jungle, cyber, desert };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceMissions;
})(typeof window !== 'undefined' ? window : globalThis);
