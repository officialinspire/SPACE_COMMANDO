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
    exit: { x0: 30, x1: 190, y: L0, label: 'SHUTTLE' },
    // Estimated active first-clear play on Normal, minutes (a design budget, not a measurement).
    budget: { ingress: 3, investigation: 4, engineering: 5, extraction: 3 },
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
        shade: [[804, 402, 436, 126, 0.25]],
        foreground: [[1120, 248, 16, 140], [1480, 402, 14, 126]],
        encounters: [
          { steps: ['recover'], budget: 12, cap: 3, every: 2400, roster: { 'breach-infantry': 1 }, entries: [[870, L0], [1450, L0], [1760, L0], [1520, L1], [1820, L1]] },
          { steps: ['escape'], budget: 4, cap: 3, every: 1500, roster: { 'breach-infantry': 2, 'ravel-scout': 1 }, entries: [[870, L0], [1450, L0], [1760, L0]] }
        ]
      },
      {
        // Route A: a low service duct along the deck (46 clear), dark and close.
        id: 'service-crawlway', label: 'Service crawlway', style: 'duct', bounds: [1900, 468, 3120, L0], floor: L0, ceiling: 482,
        solids: [['slab', 1900, 468, 1220]],
        shade: [[1900, 482, 1220, 46, 0.45]],
        encounters: [
          { steps: ['recover'], budget: 10, cap: 3, every: 2600, roster: { 'breach-infantry': 2, 'phase-echo': 1 }, entries: [[2120, L0], [2520, L0], [2900, L0]] },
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
          { steps: ['recover'], budget: 10, cap: 3, every: 2500, roster: { sentry: 1, 'breach-infantry': 1, 'phase-echo': 1 }, entries: [[2000, 468], [2700, 468], [2320, L1], [2700, L1], [2450, L2]] }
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
          { steps: ['scuttle'], budget: 10, cap: 3, every: 2600, roster: { 'phase-echo': 2, sentry: 1 }, entries: [[3300, L1], [3720, L1]] }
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
          { steps: ['scuttle'], budget: 7, cap: 3, every: 2300, roster: { 'ravel-scout': 2, 'breach-infantry': 1 }, entries: [[4100, L1], [4440, L1]] }
        ]
      },
      {
        id: 'reactor-floor', label: 'Reactor floor', style: 'gantry', bounds: [3904, 402, 6200, L0], floor: L0, ceiling: null,
        solids: [['crate', 4600, L0, 42, 22], ['shield', 5000, L0, 36, 34], ['barricade', 5500, L0, 70, 26]],
        shade: [[3904, 402, 2296, 126, 0.18]],
        encounters: [
          { steps: ['scuttle'], budget: 6, cap: 2, every: 2800, roster: { sentry: 1, 'ravel-scout': 1 }, entries: [[4500, L0], [5200, L0], [5800, L0]] },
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
          { steps: ['scuttle'], budget: 8, cap: 3, every: 2400, roster: { 'ravel-scout': 2, 'phase-echo': 1 }, entries: [[5060, L3], [5240, L3]] }
        ]
      },
      {
        // The scuttle console; past it, a service drop to the reactor floor.
        id: 'scuttle-console', label: 'Upper scuttle console', style: 'console', bounds: [5300, 0, 6050, L3], floor: L3, ceiling: null,
        anchors: { scuttle: [5700, L3] },
        glass: [[5340, 10, 660, 80]],
        encounters: [
          { steps: ['scuttle'], budget: 5, cap: 2, every: 2600, roster: { 'phase-echo': 1, 'ravel-scout': 1 }, entries: [[5450, L3], [5950, L3]] }
        ]
      }
    ],
    // The split: each route alone must reach the observation bay floor.
    branches: [
      { id: 'service-crawlway', closes: ['quarantine-catwalk'], reach: [3560, L1], rejoin: 'observation-bay' },
      { id: 'cargo-catwalk', closes: ['quarantine-crawlway'], reach: [3560, L1], rejoin: 'observation-bay' }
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

  root.SpaceMissions = { station };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SpaceMissions;
})(typeof window !== 'undefined' ? window : globalThis);
