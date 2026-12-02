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
        // The Hard-only cache, behind the barricade the fight is held from: on
        // Hard the deck's quota (23 Breach Infantry) outlasted the starting
        // rounds, and the supply audit saw first-clear runs dry for 1-12 s at
        // 19-21 of 23 here, held at that barricade with both caches out of
        // reach (one beyond it, one up on the deck). Normal keeps its two.
        supplies: [['ammo', 'pistol', 1180, L0], ['ammo', 'pistol', 1700, L1], ['ammo', 'pistol', 936, L0, 12, { difficulty: ['hard'] }]],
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
      ranger: { base: 'jungle-dark-elf', label: 'Rangers' }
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
        // Spare rounds from the wreck cover the basin's first pack.
        supplies: [['ammo', 'pistol', 250, L0, 36], ['ammo', 'rifle', 290, L0, 25], ['health', 1100, L0, 15]],
        zones: { mast: [260, 0, 620, L0] },
        foreground: [[520, 300, 60, 120, 'hanging-vines']],
        encounters: [
          // `firstDelay`: after the opening talk's Continue, a moment before the first dinosaur
          // (the fight still starts before anyone can cross the basin, so its gate holds).
          { quota: { id: 'jungle/crash-basin', kills: 9 }, steps: ['relay'], firstDelay: 2500, budget: 12, cap: 2, every: 4200, roster: { dinosaur: 1 }, entries: [[1180, L0], [1240, L0], [820, L0]] }
        ]
      },
      {
        // The ground route: boulder ledges to hop and two dinosaur runs.
        id: 'ravine-floor', label: 'Ravine floor', style: 'open', bounds: [1300, L1, 3000, L0], floor: L0, ceiling: null,
        enemies: ['dinosaur'],
        solids: [['shield', 1700, L0, 84, 34], ['barricade', 2010, L0, 52, 26], ['shield', 2350, L0, 84, 34]],
        shade: [[1300, 402, 1700, 126, 0.16]],
        anchors: { 'ravine-mouth': [1420, L0] },
        supplies: [['ammo', 'pistol', 1350, L0, 24], ['ammo', 'rifle', 1400, L0, 25]],
        zones: { ravine: [1310, 0, 1500, L0] },
        foreground: [[1580, 420, 70, 108, 'fern-clump'], [2560, 430, 64, 98, 'fern-clump']],
        encounters: [
          { quota: { id: 'jungle/ravine-floor', kills: 11 }, steps: ['relay'], budget: 15, cap: 2, every: 3400, roster: { dinosaur: 1 }, entries: [[2100, L0], [2240, L0], [2700, L0], [2880, L0]],
            // Local pounce tuning (index.js pounceSpeed): the ravine's open floor let
            // dinosaurs crowd in and leap from point blank, where no dodge works (the
            // documented Hard death loop). Here they hold off (~150 from centre),
            // never start closer than 90 and aim the leap at where the player stood.
            tuning: { pounce: { minGap: 90, holdRange: 150, aim: true } } }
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
          // Not before the hauler is seen and the boarding order given.
          { quota: { id: 'jungle/freight-gantry', kills: 13 }, steps: ['hauler'], after: 'hauler-reveal', budget: 17, cap: 2, every: 2200, roster: { ranger: 2, dinosaur: 1 }, entries: [[6220, L1], [6420, L2], [6500, L0], [6560, L2], [5980, L0]] }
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
          { quota: { id: 'cyber/scan-lane', kills: 10 }, steps: ['terminal'], firstDelay: 2000, budget: 14, cap: 2, every: 3400, roster: { police: 1 }, entries: [[1120, L0], [1190, L0]] }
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
      ranger: { base: 'jungle-dark-elf', label: 'Rangers' },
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

  // ------------------------------------------------------------ Set dressing
  // Each room's `decor`: hand-placed, non-solid set dressing in depth layers
  // (record formats in index.js, above drawDecorDepth). Sprites name a set:
  // props (assets/environments/industrial), city and ruins (the CyberCity
  // and Ruins parallax strips) or kit (the stage's own objects atlas).
  // Composition rules:
  //   - detail gathers at entrances, machinery, objectives and landmark
  //     reveals; the stretches between stay quiet;
  //   - back-wall pieces are dimmed and kept off walkable heights, so no
  //     prop reads as a ledge or as cover;
  //   - nothing front-layer sits over a door, ladder, anchor or enemy entry,
  //     and front pieces fade while they cover the player or an enemy.
  // Decor never changes collision, routes, gates or checkpoints.
  function decorate(mission, byRoom) {
    for (const room of mission.rooms) if (byRoom[room.id]) room.decor = byRoom[room.id];
    const unknown = Object.keys(byRoom).filter(id => !mission.rooms.some(r => r.id === id));
    if (unknown.length) throw new Error(`${mission.id}: decor for unknown rooms: ${unknown.join(', ')}`);
  }
  const AMBER = 'rgba(244,190,110,0.5)', ALARM = 'rgba(255,92,72,0.42)', SCREEN = 'rgba(120,230,235,0.45)';

  // Space Station: one orbital facility. The collar's clamps and cable run
  // lead into quarantine, whose doors are framed in ribbed columns under
  // red warning lights; observation is a console and its broken instruments
  // against the planet; one amber power run climbs from the reactor coupling
  // up the gantry to the scuttle console, where every tray converges.
  decorate(station, {
    'docking-collar': [
      ['back', 'props:truss-beam', 0, 248, 18, { hang: true, w: 780, tile: true, alpha: 0.85 }],
      // Docking clamps beside the shuttle hatch.
      ['back', 'props:rail-endcap', 196, 492, 24, { flip: true }],
      // The collar's cable run feeds the door's breaker cabinet.
      ['back', 'props:cable-tray', 300, 410, 12, { w: 352, tile: true, alpha: 0.75 }],
      ['back', 'props:conduit-junction', 650, 424, 22],
      ['back', 'props:breaker-cabinet', 694, 528, 60],
      ['back', 'props:bulkhead-trim', 752, 528, 104],
      ['back', 'props:wall-lamp', 718, 430, 22],
      ['glow', 730, 444, 44, AMBER, { flicker: true }],
      ['glow', 110, 474, 80, 'rgba(244,195,123,0.22)'],
      // Route cue: the shuttle hatch lights once the escape is on.
      ['cue', 214, 432, { step: 'escape' }]
    ],
    'quarantine-deck': [
      // The breached door: a lintel and a ribbed column, red light either side.
      ['back', 'props:truss-beam', 806, 438, 14, { w: 70 }],
      ['back', 'props:ribbed-column', 806, 528, 150, { tone: 'shade' }],
      ['glow', 812, 430, 64, ALARM, { pulse: 2400 }],
      // The cable run carries on from the collar to the deck's vent stack.
      ['back', 'props:cable-tray', 860, 302, 14, { w: 300, tile: true }],
      ['back', 'props:vent-panel', 1160, 322, 40],
      // Under the deck: one vent, one lamp, one cabinet; quiet between.
      ['back', 'props:vent-panel', 1420, 474, 40],
      ['back', 'props:wall-lamp', 1500, 424, 18],
      ['glow', 1510, 436, 40, AMBER, { flicker: true }],
      ['back', 'props:breaker-cabinet', 1690, 528, 56],
      // The far exits framed: a column at the crawlway, trim at the catwalk.
      ['back', 'props:ribbed-column', 1838, 528, 120, { tone: 'shade' }],
      ['back', 'props:bulkhead-trim', 1842, 388, 136],
      ['back', 'props:cable-tray', 1260, 262, 12, { hang: true, w: 570, tile: true, alpha: 0.8 }],
      ['glow', 1864, 470, 52, ALARM, { pulse: 2400 }]
    ],
    'service-crawlway': [
      ['back', 'props:cable-tray', 1900, 482, 10, { hang: true, w: 1220, tile: true, alpha: 0.7 }],
      ['back', 'props:vent-panel', 2300, 520, 24],
      ['back', 'props:vent-panel', 2780, 520, 24],
      ['glow', 2312, 506, 30, AMBER, { flicker: true, alpha: 0.7 }],
      ['glow', 2792, 506, 30, AMBER, { flicker: true, alpha: 0.7 }]
    ],
    'cargo-catwalk': [
      ['back', 'props:truss-beam', 1960, 232, 16, { w: 1100, tile: true, alpha: 0.7 }],
      ['back', 'props:rail-endcap', 2196, 376, 18],
      ['back', 'props:rail-endcap', 2860, 376, 18],
      ['back', 'props:wall-lamp', 2470, 300, 20],
      ['glow', 2480, 312, 46, AMBER, { flicker: true }]
    ],
    'bay-plenum': [
      ['back', 'props:cable-tray', 3230, 402, 12, { hang: true, w: 640, tile: true, alpha: 0.75 }],
      ['back', 'props:vent-panel', 3460, 476, 38],
      ['back', 'props:wall-lamp', 3660, 432, 18],
      ['glow', 3670, 444, 42, AMBER, { flicker: true }],
      ['back', 'props:breaker-cabinet', 3820, 528, 56]
    ],
    'observation-bay': [
      // The analyst's console behind her, its twin knocked dark, an
      // instrument mast and the frame's pipework against the planet.
      ['back', 'props:cable-tray', 3150, 248, 12, { hang: true, w: 720, tile: true, alpha: 0.8 }],
      ['lit', 'props:observation-console', 3482, 388, 52],
      ['glow', 3512, 360, 46, SCREEN, { flicker: true }],
      ['back', 'props:observation-console', 3646, 388, 40, { flip: true, tone: 'shade' }],
      ['glow', 3668, 368, 26, SCREEN, { flicker: true, alpha: 0.6 }],
      ['back', 'props:bulkhead-trim', 3300, 388, 110, { tone: 'shade' }],
      ['back', 'props:vent-panel', 3770, 340, 30]
    ],
    'crew-quarters': [
      ['back', 'props:vent-panel', 3640, 210, 32],
      ['back', 'props:wall-lamp', 3460, 200, 18],
      ['glow', 3470, 212, 40, AMBER, { flicker: true }]
    ],
    'engineering-entry': [
      ['back', 'props:breaker-cabinet', 3934, 388, 56],
      ['back', 'props:conduit-junction', 4236, 330, 22],
      ['back', 'props:wall-lamp', 4320, 310, 20],
      ['glow', 4330, 322, 44, AMBER, { flicker: true }]
    ],
    'reactor-floor': [
      // The reactor coupling: the power run's source.
      ['back', 'props:conduit-junction', 5360, 492, 30],
      ['back', 'props:breaker-cabinet', 5290, 528, 60],
      ['back', 'props:breaker-cabinet', 5428, 528, 60, { flip: true }],
      ['glow', 5404, 476, 70, 'rgba(255,170,90,0.4)', { pulse: 3200 }],
      // Run high on the wall (well above head height), so it never reads as a wire across the lane.
      ['trace', [[5396, 470], [5396, 414], [4486, 414], [4486, 130], [4876, 130], [4876, 60], [5660, 60]], { lamp: 'rgba(255,190,110,0.7)', width: 5 }],
      // A service stop on the way, and the drop from the console.
      ['back', 'props:breaker-cabinet', 4700, 528, 52],
      ['back', 'props:rail-endcap', 5980, 470, 24, { flip: true }],
      ['back', 'props:wall-lamp', 6080, 430, 20],
      ['glow', 6090, 442, 44, AMBER, { flicker: true }],
      // Route cue: the service gate home, lit once it opens with the countdown.
      ['cue', 3922, 426, { open: 'service-gate' }]
    ],
    'gantry-landing': [
      ['back', 'props:wall-lamp', 4640, 180, 18],
      ['glow', 4650, 192, 40, AMBER, { flicker: true }]
    ],
    'upper-gantry': [
      ['back', 'props:conduit-junction', 4880, 72, 20],
      ['back', 'props:wall-lamp', 5160, 70, 18],
      ['glow', 5170, 82, 40, AMBER, { flicker: true }]
    ],
    'scuttle-console': [
      // Every route ends here: trays from both sides into the console.
      ['back', 'props:cable-tray', 5320, 48, 12, { w: 270, tile: true }],
      ['back', 'props:cable-tray', 5780, 48, 12, { w: 250, tile: true }],
      ['back', 'props:breaker-cabinet', 5592, 108, 54],
      ['lit', 'props:observation-console', 5648, 108, 62],
      ['back', 'props:breaker-cabinet', 5740, 108, 54, { flip: true }],
      ['back', 'props:conduit-junction', 5604, 54, 20],
      ['back', 'props:conduit-junction', 5750, 54, 20, { flip: true }],
      ['glow', 5684, 74, 56, SCREEN, { flicker: true }],
      ['glow', 5684, 40, 90, ALARM, { pulse: 1800, alpha: 0.6 }],
      // Route cue: the drop to the reactor floor, the way out once armed.
      ['cue', 6030, 84, { step: 'escape' }]
    ]
  });

  // Jungle Planet: a research colony being swallowed. The basin and ravine
  // are big shaded stone and root masses at scale; the canopy closes in
  // with hanging vines; the colony's hardware (pylons, cabinets, vents,
  // junctions) appears from the annex on, grown over, and one green power
  // run leaves the annex generator for the relay. The upload defense keeps
  // its four entries and the hauler climb its ledges clear.
  const MOSS = 'rgba(130,255,190,0.32)', RELAY = 'rgba(140,240,190,0.42)';
  decorate(jungle, {
    'crash-basin': [
      ['mid', 'kit:mossy-boulder', 60, 528, 230, { tone: 'haze', alpha: 0.8 }],
      ['mid', 'kit:fallen-trunk', 760, 548, 110, { tone: 'haze', alpha: 0.5, flip: true }],
      // A colony survey pylon, already under the vines.
      ['back', 'props:bulkhead-trim', 300, 528, 132],
      ['back', 'kit:hanging-vines', 280, 396, 76, { hang: true }],
      ['back', 'kit:fern-clump', 150, 528, 24],
      ['back', 'kit:glowing-fungi', 720, 528, 20],
      ['glow', 732, 518, 30, MOSS, { pulse: 4200 }]
    ],
    'ravine-floor': [
      // The open ravine: walls of stone at a scale the canopy never shows.
      ['mid', 'kit:stone-ledge', 1330, 540, 270, { tone: 'haze', alpha: 0.85 }],
      ['mid', 'kit:stone-ledge', 2520, 540, 300, { tone: 'haze', alpha: 0.85, flip: true }],
      ['near', 'kit:mossy-boulder', 1960, 556, 140, { alpha: 0.7 }],
      ['back', 'kit:fern-clump', 1480, 528, 26],
      ['back', 'kit:fern-clump', 1860, 528, 22, { flip: true }],
      ['back', 'kit:glowing-fungi', 2780, 528, 20],
      ['glow', 2792, 518, 30, MOSS, { pulse: 4200 }]
    ],
    'canopy': [
      // The canopy passage: close, hung with vines; glow fungi under the boughs.
      ['back', 'kit:hanging-vines', 1420, 0, 120, { hang: true }],
      ['back', 'kit:hanging-vines', 2050, 0, 150, { hang: true, flip: true }],
      ['back', 'kit:hanging-vines', 2740, 0, 110, { hang: true }],
      ['back', 'kit:glowing-fungi', 1880, 258, 16, { hang: true }],
      ['glow', 1890, 268, 26, MOSS, { pulse: 3600 }],
      ['back', 'kit:glowing-fungi', 2470, 258, 16, { hang: true, flip: true }],
      ['glow', 2480, 268, 26, MOSS, { pulse: 3600 }],
      // Route cue (quiet: the hidden way): the annex roof hatch.
      ['cue', 2966, 208, { open: 'canopy-roof', quiet: true }],
      // Hangs over the high bough walk: it fades whenever someone is under it.
      ['front', 'kit:hanging-vines', 1900, 140, 90, { hang: true }]
    ],
    'research-annex': [
      // Colony hardware, worn and grown over: the generator stack under the
      // deck sends the power run out of the annex door toward the relay.
      ['back', 'props:breaker-cabinet', 3220, 528, 58],
      ['back', 'kit:hanging-vines', 3206, 262, 64, { hang: true }],
      ['back', 'props:vent-panel', 3360, 474, 40],
      ['back', 'props:wall-lamp', 3480, 412, 18],
      ['glow', 3490, 424, 38, AMBER, { flicker: true, alpha: 0.7 }],
      ['back', 'props:breaker-cabinet', 3910, 528, 56],
      ['back', 'props:conduit-junction', 3964, 470, 22],
      ['glow', 3986, 458, 34, RELAY, { pulse: 2600 }],
      ['trace', [[3990, 456], [4060, 456], [4060, 446], [4258, 446], [4258, 300], [5080, 300], [5520, 300], [5520, 470]], { lamp: 'rgba(140,240,190,0.75)', color: '#14211b', width: 5 }],
      ['back', 'props:cable-tray', 3620, 402, 10, { hang: true, w: 440, tile: true, alpha: 0.7 }]
    ],
    'relay-perimeter': [
      ['mid', 'kit:mossy-boulder', 4560, 560, 220, { tone: 'haze', alpha: 0.8 }],
      // Pylons carrying the power run over the perimeter.
      ['back', 'props:bulkhead-trim', 4232, 528, 236],
      ['back', 'props:conduit-junction', 4238, 312, 22],
      ['back', 'props:conduit-junction', 5052, 312, 22, { flip: true }],
      ['back', 'kit:hanging-vines', 5020, 290, 60, { hang: true, flip: true }],
      ['back', 'kit:fern-clump', 4200, 528, 22]
    ],
    'relay-chamber': [
      // The relay: its console lit at the anchor, the run arriving from above;
      // the four entries (both blocks, both floor ends) stay bare.
      ['back', 'props:conduit-junction', 5498, 316, 24],
      ['lit', 'props:observation-console', 5462, 528, 58],
      ['glow', 5496, 496, 60, RELAY, { pulse: 2600 }],
      ['back', 'props:breaker-cabinet', 5390, 528, 54],
      ['back', 'props:breaker-cabinet', 5566, 528, 54, { flip: true }],
      ['back', 'props:vent-panel', 5250, 330, 34],
      ['back', 'props:vent-panel', 5700, 330, 34, { flip: true }],
      ['back', 'kit:hanging-vines', 5140, 262, 70, { hang: true }],
      // Route cue: the facility fence, the freight shortcut once the relay has power.
      ['cue', 5880, 426, { open: 'freight-fence' }]
    ],
    'freight-gantry': [
      ['mid', 'kit:stone-ledge', 6320, 560, 260, { tone: 'haze', alpha: 0.8, flip: true }],
      // The hauler's side: its rail under the high slab, lamps at the climb.
      ['back', 'props:truss-beam', 6250, 262, 16, { hang: true, w: 350, tile: true, alpha: 0.8 }],
      ['back', 'props:wall-lamp', 6080, 330, 18],
      ['glow', 6090, 342, 40, AMBER, { flicker: true }],
      ['back', 'props:wall-lamp', 6460, 200, 18],
      ['glow', 6470, 212, 40, AMBER, { flicker: true }]
    ]
  });

  // CyberCity: the far skyline and its transit ring, the freight district
  // in the middle distance, and the utility blocks near. Exposed routes
  // (scan lane, neon roof, courier berth) show the ring and gantries; the
  // utility tunnel is ductwork, wet bulkheads and dim maintenance lamps.
  // Each stop reads at a glance: the scan lane's blue checkpoint, the toll
  // alley's magenta and amber, the impound's red warning lamps over its
  // cargo rails, the courier berth's cyan berth lights.
  const POLICE = 'rgba(90,150,255,0.4)', TOLL = 'rgba(255,90,200,0.34)', WARN = 'rgba(255,70,60,0.42)', BERTH = 'rgba(110,230,255,0.4)';
  decorate(cyber, {
    'scan-lane': [
      ['far', 'city:far-skyline', -120, 470, 190],
      ['mid', 'city:freight-district', 80, 520, 150],
      // The checkpoint: scanner cabinets either side, blue police light.
      ['back', 'props:breaker-cabinet', 300, 528, 58],
      ['back', 'props:breaker-cabinet', 608, 528, 58, { flip: true }],
      ['glow', 330, 460, 46, POLICE, { pulse: 1500 }],
      ['glow', 636, 460, 46, POLICE, { pulse: 1500 }],
      ['back', 'props:cable-tray', 360, 470, 12, { w: 240, tile: true, alpha: 0.8 }]
    ],
    'toll-alley': [
      // Street tax: a lit toll cabinet, neon, hanging cables, magenta and amber.
      ['lit', 'props:breaker-cabinet', 1430, 528, 62],
      ['glow', 1456, 470, 56, TOLL, { flicker: true }],
      ['lit', 'kit:neon-fixture', 1560, 330, 30],
      ['glow', 1592, 316, 60, TOLL, { flicker: true }],
      ['back', 'kit:cables-and-pipes', 1700, 262, 46, { hang: true }],
      ['back', 'kit:cables-and-pipes', 1300, 262, 40, { hang: true, flip: true }],
      ['back', 'props:vent-panel', 1880, 340, 38],
      ['lit', 'kit:neon-fixture', 1760, 420, 26, { flip: true }],
      ['glow', 1788, 408, 52, 'rgba(255,170,80,0.32)', { flicker: true }],
      ['back', 'props:wall-lamp', 2000, 300, 20],
      ['glow', 2010, 312, 44, AMBER, { flicker: true }],
      // Route cues at the fork, once the toll is paid: the tunnel lit, the roof stair quieter.
      ['cue', 2286, 426, { open: 'alley-tunnel' }],
      ['cue', 2286, 286, { open: 'alley-stair', quiet: true }]
    ],
    'utility-tunnel': [
      ['back', 'props:cable-tray', 2324, 454, 12, { hang: true, w: 1476, tile: true, alpha: 0.75 }],
      ['wet', 2480, 466, 528, 90], ['wet', 3060, 466, 528, 120], ['wet', 3560, 466, 528, 80],
      ['back', 'props:wall-lamp', 2560, 500, 16], ['glow', 2568, 510, 30, AMBER, { flicker: true, alpha: 0.6 }],
      ['back', 'props:vent-panel', 2860, 482, 18],
      ['back', 'props:wall-lamp', 3200, 500, 16], ['glow', 3208, 510, 30, AMBER, { flicker: true, alpha: 0.6 }],
      ['back', 'props:conduit-junction', 3460, 486, 16],
      // Route cue: the shutter into the impound (it replaces the last maintenance lamp).
      ['cue', 3786, 468, { open: 'tunnel-impound' }]
    ],
    'neon-roof': [
      // The exposed route: the transit ring over the towers, the freight
      // gantries between, a utility block close by.
      ['far', 'city:far-skyline', 2150, 360, 240],
      ['mid', 'city:freight-district', 2350, 400, 150],
      ['near', 'city:utility-right', 3380, 404, 120],
      ['cue', 3786, 352, { open: 'roof-impound', quiet: true }]
    ],
    'impound': [
      ['far', 'city:far-skyline', 4400, 176, 130, { p: 0.3 }],
      // Cargo rails under the decks, capped at their ends; red lamps at the
      // lockdown door and at the terminal's breaker cabinet.
      ['back', 'props:truss-beam', 4400, 262, 16, { hang: true, w: 840, tile: true, alpha: 0.8 }],
      ['back', 'props:rail-endcap', 5214, 262, 22, { hang: true, flip: true }],
      ['back', 'props:rail-endcap', 4424, 402, 22, { hang: true, flip: true }],
      ['glow', 3880, 448, 50, WARN, { pulse: 1400 }],
      ['lit', 'props:breaker-cabinet', 5010, 248, 56],
      ['glow', 5032, 200, 46, WARN, { pulse: 1400 }],
      ['back', 'props:wall-lamp', 4260, 440, 18], ['glow', 4270, 452, 40, AMBER, { flicker: true }],
      ['back', 'props:vent-panel', 4800, 480, 40],
      // Impound bays on the floor: dividers, each with its red lamp.
      ['back', 'props:bulkhead-trim', 4196, 528, 126], ['glow', 4210, 410, 36, WARN, { pulse: 1400 }],
      ['back', 'props:bulkhead-trim', 4616, 528, 126], ['glow', 4630, 410, 36, WARN, { pulse: 1400 }],
      ['back', 'props:bulkhead-trim', 5036, 528, 126], ['glow', 5050, 410, 36, WARN, { pulse: 1400 }],
      // Route cues. The climb: a conduit from the lockdown door up beside
      // each ladder to the terminal cabinet, pulsing toward it until it is used.
      ['trace', [[3880, 470], [4022, 470], [4022, 404], [4422, 404], [4422, 176], [5010, 176]], { lead: 'terminal', lamp: 'rgba(255,190,110,0.75)', width: 4 }],
      // Then the berth: a cyan run along the cargo rail toward it, and a lamp at each way through, once they open.
      ['trace', [[4420, 272], [5560, 272]], { open: 'impound-gate', lamp: 'rgba(110,230,255,0.8)', width: 3 }],
      ['cue', 5262, 146, { open: 'terminal-chute' }],
      ['cue', 5262, 426, { open: 'impound-gate' }]
    ],
    'courier-berth': [
      ['far', 'city:far-skyline', 5300, 450, 200],
      ['mid', 'city:freight-district', 5420, 500, 160],
      ['near', 'city:utility-left', 6060, 540, 140],
      ['back', 'props:rail-endcap', 5504, 262, 20, { hang: true, flip: true }],
      ['glow', 6420, 470, 60, BERTH, { pulse: 2200 }],
      ['glow', 6540, 470, 60, BERTH, { pulse: 2200 }]
    ]
  });

  // Ancient Planet Ruins: mesas far off, then the broken ring gateway as the
  // approach's landmark, near colonnades on the terrace. Inside, the lower
  // tunnel is low rubble under warm bronze lamps, the gallery tall and lit
  // pale from above; small mineral glints grow brighter toward each power
  // terminal. The archive is framed dark; the extraction opens out again.
  const MINERAL = a => `rgba(110,230,210,${a})`, LAMP = 'rgba(255,180,90,0.42)', DAY = 'rgba(255,225,170,0.22)';
  decorate(desert, {
    'dunes': [
      // Depth from the exterior in: mesas far off, a broken colonnade between
      // (the painted backdrop carries the distant gateway).
      ['far', 'ruins:far-mesas', -60, 470, 200],
      ['mid', 'ruins:colonnade-ruin', 260, 592, 170, { tone: 'haze', alpha: 0.7 }]
    ],
    'terrace': [
      // The gateway revealed close: it stands over the climb to the temple
      // doors, the landmark the dunes were heading for.
      ['far', 'ruins:far-mesas', 1400, 450, 180],
      ['near', 'ruins:ring-gateway', 1930, 430, 290, { p: 0.72, tone: 'shade', alpha: 0.92 }]
    ],
    'antechamber': [
      ['back', 'kit:bronze-lamp', 2690, 262, 26, { hang: true }], ['glow', 2698, 290, 44, LAMP, { flicker: true }],
      // Mineral glints by the two ways down and up: the routes to the terminals.
      ['glow', 2776, 380, 22, MINERAL(0.3)], ['glow', 3306, 262, 22, MINERAL(0.3)],
      // Route cues: a dark conduit from each way to its terminal, lit when
      // that terminal has power, both into the inner threshold; its lamp
      // comes on when it opens.
      ['trace', [[2792, 380], [2792, 276], [3354, 276], [3354, 300]], { powered: 'terminal-a', lamp: 'rgba(110,230,210,0.8)', color: '#1d2224', width: 4 }],
      ['trace', [[3318, 262], [3318, 318], [3354, 318]], { powered: 'terminal-b', lamp: 'rgba(110,230,210,0.8)', color: '#1d2224', width: 4 }],
      ['cue', 3362, 280, { open: 'inner-threshold' }]
    ],
    'lower-tunnel': [
      // Collapsed and low: rubble, warm lamps, glints toward terminal A.
      ['back', 'kit:collapsed-wall', 2880, 528, 40],
      ['back', 'kit:masonry-pile', 3560, 528, 30],
      ['back', 'kit:collapsed-wall', 4250, 528, 34, { flip: true }],
      ['back', 'kit:bronze-lamp', 2850, 402, 24, { hang: true }], ['glow', 2858, 428, 40, LAMP, { flicker: true }],
      ['back', 'kit:bronze-lamp', 3600, 402, 24, { hang: true }], ['glow', 3608, 428, 40, LAMP, { flicker: true }],
      ['glow', 3900, 500, 16, MINERAL(0.22)], ['glow', 4250, 470, 18, MINERAL(0.3)], ['glow', 4470, 490, 22, MINERAL(0.4)],
      ['glow', 4576, 480, 34, MINERAL(0.5), { pulse: 2800 }],
      // Route cue: the conduit under the roof from the hub ladder to terminal A.
      ['trace', [[2800, 414], [4576, 414], [4576, 452]], { lead: 'terminal-a', lamp: 'rgba(110,230,210,0.8)', color: '#1d2224', width: 4 }]
    ],
    'pillared-gallery': [
      // Tall and pale-lit from above; glints toward terminal B.
      ['back', 'ruins:near-glyph-colonnade', 2700, 248, 118, { tone: 'dim' }],
      ['back', 'ruins:near-arch-colonnade', 3980, 248, 118, { tone: 'dim', flip: true }],
      ['glow', 3040, 150, 70, DAY], ['glow', 3640, 150, 70, DAY],
      ['glow', 3950, 236, 16, MINERAL(0.22)], ['glow', 4300, 230, 18, MINERAL(0.3)], ['glow', 4470, 236, 22, MINERAL(0.4)],
      ['glow', 4576, 212, 34, MINERAL(0.5), { pulse: 2800 }],
      // Route cue: the conduit under the ceiling from the hub ladder to terminal B.
      ['trace', [[3320, 136], [4576, 136], [4576, 184]], { lead: 'terminal-b', lamp: 'rgba(110,230,210,0.8)', color: '#1d2224', width: 4 }]
    ],
    'sanctum': [
      ['back', 'ruins:near-arch-colonnade', 3720, 388, 122, { tone: 'dim' }],
      ['back', 'kit:bronze-lamp', 4150, 262, 24, { hang: true }], ['glow', 4158, 288, 40, LAMP, { flicker: true }]
    ],
    'archive': [
      // The reveal, framed dark: shadowed arches around one mineral light.
      ['back', 'ruins:near-arch-colonnade', 4930, 388, 240, { tone: 'shade' }],
      ['glow', 5266, 340, 90, MINERAL(0.42), { pulse: 3600 }],
      // Route cue (quiet, optional): the crypt ladder down.
      ['cue', 5132, 368, { step: 'activate', quiet: true }]
    ],
    'crypt': [
      ['back', 'kit:bronze-lamp', 5000, 402, 22, { hang: true }], ['glow', 5008, 426, 36, LAMP, { flicker: true }],
      ['back', 'kit:masonry-pile', 5716, 528, 28]
    ],
    'extraction-passage': [
      // Out into the open again, toward the courier.
      ['far', 'ruins:far-mesas', 5900, 470, 210],
      ['mid', 'ruins:colonnade-ruin', 6300, 520, 230],
      ['glow', 6880, 440, 120, DAY]
    ]
  });

  // Narrative landmarks sit behind the route. Only Jungle grass overlaps the
  // combat plane, where its visibility is managed by the foreground pass.
  const fieldDetails = {
    station: {
      'docking-collar': [['lit', 'field:umbilical', 360, 513, 53, { w: 142, alpha: 0.84 }]],
      'quarantine-deck': [['lit', 'field:quarantine', 840, 528, 103, { w: 96, alpha: 0.84 }]],
      'observation-bay': [['lit', 'field:analyst-case', 3628, 388, 31, { w: 59 }]],
      'reactor-floor': [['lit', 'field:manifold', 5100, 528, 59, { w: 174, alpha: 0.88 }]]
    },
    jungle: {
      'crash-basin': [
        ['back', 'field:crash-hull', 495, 528, 110, { w: 172, alpha: 0.94 }],
        ['front', 'field:grass', 825, 540, 71, { w: 218, grass: true, tone: 'dim', alpha: 0.94 }],
        ['front', 'field:grass', 1070, 540, 67, { w: 180, grass: true, tone: 'dim', alpha: 0.91, flip: true }]
      ],
      'ravine-floor': [
        ['front', 'field:grass', 1430, 540, 78, { w: 234, grass: true, tone: 'dim', alpha: 0.96 }],
        ['front', 'field:grass', 2090, 540, 74, { w: 225, grass: true, tone: 'dim', alpha: 0.96, flip: true }],
        ['front', 'field:grass', 2590, 540, 80, { w: 255, grass: true, tone: 'dim', alpha: 0.96 }]
      ],
      'research-annex': [['lit', 'field:survey-beacon', 3160, 528, 96, { w: 76, alpha: 0.85 }]],
      'relay-perimeter': [
        ['back', 'field:survey-beacon', 4238, 528, 75, { w: 59, flip: true }],
        ['front', 'field:grass', 4660, 540, 70, { w: 158, grass: true, tone: 'dim', alpha: 0.94 }]
      ]
    },
    cyber: {
      'scan-lane': [['lit', 'field:scanner', 545, 528, 96, { w: 114, alpha: 0.9 }]],
      'toll-alley': [['lit', 'field:toll', 1518, 528, 77, { w: 95, alpha: 0.88 }]],
      impound: [['lit', 'field:evidence', 4270, 388, 41, { w: 69 }]],
      'courier-berth': [['lit', 'field:courier', 5940, 528, 84, { w: 116, alpha: 0.92 }]]
    },
    desert: {
      dunes: [['near', 'field:horizon', 760, 547, 108, { w: 144, alpha: 0.82 }]],
      'pillared-gallery': [['lit', 'field:relief', 3910, 248, 88, { w: 149, alpha: 0.8 }]],
      archive: [['lit', 'field:archive', 5155, 388, 79, { w: 123 }]],
      crypt: [['lit', 'field:cradle', 5430, 528, 100, { w: 147, alpha: 0.86 }]]
    }
  };
  for (const mission of [station, jungle, cyber, desert]) {
    for (const room of mission.rooms) {
      const additions = fieldDetails[mission.id][room.id];
      if (additions) room.decor = [...(room.decor || []), ...additions];
    }
  }

  root.SpaceMissions = { station, jungle, cyber, desert };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceMissions;
})(typeof window !== 'undefined' ? window : globalThis);
