/*
 * SPACE COMMANDO – Canvas Edition
 *
 * This version of the game implements a complete side‑scrolling shooter
 * using the HTML5 Canvas API. It loads actor and pickup atlases and
 * a parallax background, then draws and animates each layer. There
 * are four enemy types (zombie, ghost, robot, alien) and four weapons
 * (pistol, assault rifle, shotgun and laser). Enemies drop gold and
 * ammo crates on death, and gold can be spent on new weapons via the
 * purchase menu.
 *
 * Controls:
 *   - Left/Right arrows or A/D: Move
 *   - Space: Jump
 *   - V: Shoot/hold to fire automatic weapons
 *   - C: Reload current weapon
 *   - P: Open/close purchase menu
 *   - Up/Down: Navigate menu
 *   - Enter: Confirm purchase or restart after game over
 */

(() => {
  const legacySprites = loadSpriteImage(new URL('space-commando-sprite-sheet.png', document.baseURI));
  const atlases = {};
  // The release's build ID (tools/release.mjs stamps it into index.html):
  // data manifests are fetched with it, so a new release never pairs new
  // code with a cached manifest. Images resolve against the manifest's path.
  const BUILD_QUERY = document.querySelector('meta[name="commando-build"]')?.content || '';
  const versioned = file => { const url = new URL(file, document.baseURI); if (BUILD_QUERY) url.searchParams.set('v', BUILD_QUERY); return url; };
  const manifestURL = versioned('assets/sprites/manifest.json');
  let artReady = false;

  // Runs fn once the boot screen is done, including when that happened
  // before this script arrived (the splash and intro don't wait for it).
  function onReady(fn) {
    if (document.body.dataset.boot === 'ready') queueMicrotask(fn);
    else document.addEventListener('commando-ready', fn, { once: true });
  }

  function loadSpriteImage(url) {
    const image = new Image();
    const ready = new Promise((resolve, reject) => {
      image.onload = () => {
        if (image.decode) image.decode().then(resolve, reject);
        else resolve();
      };
      image.onerror = reject;
    });
    image.src = url.href;
    return { image, ready };
  }

  let legacyReady = false;
  legacySprites.ready.then(() => { legacyReady = true; }, () => {});

  async function preloadAtlases() {
    let timeout;
    const load = async () => {
      const response = await fetch(manifestURL);
      if (!response.ok) throw new Error('Sprite manifest unavailable');
      const manifest = await response.json();
      await Promise.allSettled(['player', 'enemies', 'pickups'].map(async name => {
        const entry = manifest?.[name];
        if (entry?.image !== name + '.webp' || !entry.clips) return;
        const asset = loadSpriteImage(versioned('assets/sprites/' + entry.image));
        await asset.ready;
        // A sheet that arrives after the title's wait still replaces the
        // fallback art (lookups happen per frame), rather than being dropped.
        atlases[name] = { image: asset.image, clips: entry.clips };
      }));
    };
    const loading = load();
    atlasesLoaded = loading.catch(() => {});
    try {
      await Promise.race([
        loading,
        new Promise(resolve => { timeout = setTimeout(resolve, 3500); })
      ]);
    } catch {
      // The legacy atlas and basic shapes remain available offline or on errors.
    } finally {
      artReady = true;
      clearTimeout(timeout);
      // The start screen's status: every atlas in, or playing on fallbacks for now.
      const complete = ['player', 'enemies', 'pickups'].every(name => atlases[name]);
      document.body.dataset.assets = complete ? 'ready' : 'partial';
      document.dispatchEvent(new CustomEvent('commando-assets', { detail: { complete } }));
    }
  }

  // The title waits up to 3.5 s for the atlases (artReady); the first
  // stage's art and the warm-up wait for them to finish (up to 12 s).
  let atlasesLoaded = null;
  preloadAtlases();
  const atlasesSettled = Promise.race([atlasesLoaded, new Promise(r => setTimeout(r, 12000))]);

  // Load the parallax background. This large image is drawn behind
  // everything else and scrolls slower than the foreground to give a
  // sense of depth.  If it fails to load, the game falls back to a
  // simple dark starfield.
  // It is 4.5 MB, so it is requested only if the station's own distant
  // layer fails to load.
  const legacyBackground = { image: null };
  let bgLoaded = false;
  function loadLegacyBackground() {
    if (legacyBackground.image) return;
    const asset = loadSpriteImage(new URL('space_station_parallax.png', document.baseURI));
    legacyBackground.image = asset.image;
    asset.ready.then(() => { bgLoaded = true; }, () => {});
  }

  // Tile indexes are used only for the original atlas fallback.
  const LEGACY = {
    playerIdle: [0], playerRun: [0, 1, 2, 3], playerJump: [7, 8],
    zombie: [18, 19, 21], ghost: [23, 24, 25, 26],
    robot: [14, 15, 16, 17], alien: [28, 29, 30, 31],
    gold: 41, pistol: 36, rifle: 37, shotgun: 38, laser: 39
  };

  const STATION_LAYERS = [['distant', 0.12], ['middle', 0.35], ['near', 0.65]];
  const TERRAIN = {
    deckCap: [2, 2, 256, 15], deckBody: [2, 21, 256, 42], deckEnd: [262, 21, 115, 48],
    platform: [2, 73, 256, 28], ladder: [262, 73, 36, 156], crate: [302, 73, 112, 62],
    shield: [2, 233, 112, 48], barricade: [118, 233, 112, 42]
  };
  const TERRAIN_COLOR = { crate: '#544939', platform: '#2c3b51', shield: '#325b6b', barricade: '#514d43' };
  const AMMO_COLOR = { warden: '#ecae7c', lancer: '#eab668', thorn: '#ed9bc6', eclipse: '#ad9dfb', pistol: '#eccc87', rifle: '#c3cfe4', shotgun: '#e7a07d', laser: '#8ddfff' };
  // The first stage's art follows the sprite atlases (which the title waits
  // for), so the two don't compete for a slow connection.
  const station = {};
  atlasesSettled.then(() => {
    for (const name of [...STATION_LAYERS.map(([key]) => key), 'terrain']) {
      const asset = loadSpriteImage(new URL(`assets/station/${name}.webp`, document.baseURI));
      asset.ready.then(() => { station[name] = asset.image; }, () => { if (name === 'distant') loadLegacyBackground(); });
    }
  });

  // The campaign route, in order, keyed by stable stage IDs (see the story
  // draft): Space Station, Jungle Planet, CyberCity, then the Ancient Planet
  // Ruins, which use the Desert Temple Ruins art. Everything that depends on
  // a stage looks it up by id; the array order is only the route.
  //   map       waypoint position on the star-map art, as fractions of its size
  //   briefing  map and Quickplay text; it never previews unreached story beats
  //   quickplay the fixed standalone loadout for a Quickplay session
  const STAGES = [
    { id: 'station', name: 'Space Station', music: 'play', map: [0.446, 0.155, 0.052, 'left'],
      objective: 'Recover the analyst’s research, then reach the shuttle.',
      briefing: 'Our contact missed a scheduled check-in. The docking cradle still answers, but life-support telemetry is dead.',
      quickplay: { health: 100, gold: 0, weapon: 'pistol', owned: ['pistol'], clip: { pistol: 12 }, reserve: { pistol: 24 } } },
    { id: 'jungle', name: 'Jungle Planet', env: 'jungle-planet', music: 'jungle', map: [0.518, 0.366, 0.062, 'right'],
      objective: 'Reach the abandoned research facility and restore its relay.',
      briefing: 'The damaged shuttle could only make the nearest planet. A colonial research site stands empty under the canopy.',
      quickplay: { health: 100, gold: 30, weapon: 'rifle', owned: ['pistol', 'rifle'], clip: { pistol: 12, rifle: 50 }, reserve: { pistol: 24, rifle: 60 } } },
    { id: 'cyber', name: 'CyberCity', env: 'cyberpunk-city', music: 'cyber', map: [0.455, 0.597, 0.061, 'left'],
      objective: 'Slip through the freight district and reach an impounded courier.',
      briefing: 'A CyberCity cargo hauler is the only ride off-world. The port says freight inspection. The police are scanning for a beacon.',
      quickplay: { health: 100, gold: 55, weapon: 'shotgun', owned: ['pistol', 'rifle', 'shotgun'], clip: { pistol: 12, rifle: 50, shotgun: 5 }, reserve: { pistol: 24, rifle: 60, shotgun: 15 } } },
    { id: 'desert', name: 'Ancient Planet Ruins', env: 'desert-temple-ruins', music: 'desert', map: [0.518, 0.823, 0.063, 'right'],
      objective: 'Open the archive, record it and reach extraction.',
      briefing: 'HQ decrypted the analyst’s coordinates to a ruined desert world. Wind cuts across the terraces. Someone may be there first.',
      quickplay: { health: 100, gold: 80, weapon: 'laser', owned: ['pistol', 'rifle', 'shotgun', 'laser'], clip: { pistol: 12, rifle: 50, shotgun: 5, laser: 30 }, reserve: { pistol: 24, rifle: 60, shotgun: 15, laser: 30 } } }
  ];
  const stageById = id => STAGES.find(stage => stage.id === id);

  // Closing credits. Only confirmed attributions: sound effects from
  // assets/audio/field-sfx/README.md and the font from assets/fonts/README.md.
  // The repository records no composer or artist names or licences for the
  // music and art, so those are listed without names. No story spoilers: the
  // roll is also reachable from the title.
  const CREDITS = [
    ['SPACE COMMANDO', ['A teamInspire project.']],
    ['Development', ['teamInspire', 'AI-assisted development with Claude (Anthropic) and Codex (OpenAI).']],
    ['Music', ['Space Commando: Main Menu', 'Space Station: Level 1 Ambient', 'Jungle Planet: Level Theme',
      'Cyber City: Urban Warfare', 'Desert Ruins: Ancient Temple', 'Orbital Station (Ambient Cutscene)',
      'Jungle Planet: Emergency Crash Landing', 'CyberCity Escape (Cloudline Break)', 'Desolate Desert Ruins',
      'Iron and Sand (Instrumental Credits)']],
    ['Art', ['Commando, enemy and pickup sprites', 'Orbital station, Jungle Planet, CyberCity and desert ruins environments',
      'Story stills, radio portraits, title art and star map', 'Stage approach films generated with Google Veo']],
    ['Sound effects · CC0 1.0', [
      'Pistol fire: “Single Pistol Gunshot 3.2” by morganpurkis (Freesound)',
      'Rifle fire: “Machine Gun 001 - single shot” by pgi (Freesound)',
      'Shotgun fire: “shotgun-one-shot” by DeltaCode (Freesound)',
      'Laser fire: Sci-Fi Sounds, “laserSmall_003” by Kenney (OpenGameArt)',
      'Pistol reload: “Taurus G2c Magazine Release” by NoonerBear (Freesound)',
      'Rifle reload: “Assault Rifle Reload” by qubodup (Freesound)',
      'Shotgun pump: “R870 Pump 1” by qubodup (Freesound)',
      'Laser recharge: “Power Charge” by Sojan (Freesound)',
      'Alien hurt: “Creature Monster Alien Vocal FX-6” by CVLTIV8R (Freesound)',
      'Ghost hurt: “Creepy Ghost Hit” by gmoney514093 (Freesound)',
      'Robot hurt: “videogame sci-fi metalish damage efect” by saangosu (Freesound)',
      'Robot movement: “MnG - Mech Step” by SergeyIonov (Freesound)',
      'Zombie hurt: Monster Sound Effects Pack, “monster-3” by Ogrebane (OpenGameArt)',
      'Grenade and station blasts: “Explosion / Gun” by SamsterBirdies (Freesound)',
      'Radio, alarm, ignition and archive cues: synthesized for SPACE COMMANDO']],
    ['Typefaces', ['Barlow Condensed and Barlow by The Barlow Project Authors, SIL Open Font License 1.1, packaged by Fontsource (@fontsource/barlow-condensed and @fontsource/barlow 5.1.0).']],
    ['Software', ['No third-party code libraries ship with the game.']],
    ['Thanks for playing', ['']]
  ];
  const stageOrder = id => STAGES.findIndex(stage => stage.id === id);

  // Campaign progress: versioned unlocks, clears and the last stage entry
  // (stage, seed and loadout) in localStorage. Bad or foreign data resets to
  // a fresh campaign; without storage, progress lasts for the session only.
  const SAVE_KEY = 'space-commando.campaign';
  const SAVE_VERSION = 1;
  const STANDARD_WEAPONS = ['pistol', 'rifle', 'shotgun', 'laser'];
  const RARE_WEAPONS = ['warden', 'lancer', 'thorn', 'eclipse'];
  const WEAPON_KEYS = [...STANDARD_WEAPONS, ...RARE_WEAPONS];
  const emptyAmmo = () => Object.fromEntries(WEAPON_KEYS.map(key => [key, 0]));
  let storageNotice = '';
  const saveStorage = (() => {
    try {
      const probe = '__space-commando-probe__';
      window.localStorage.setItem(probe, '1');
      window.localStorage.removeItem(probe);
      return window.localStorage;
    } catch {
      storageNotice = 'Progress can’t be saved in this browser. It lasts until you close the page.';
      return null;
    }
  })();
  const FF_BEST_KEY = 'space-commando.firefight';
  let activeProfile = null;
  let profiles;

  const STORY = window.SpaceStory;

  // Required anchors in the order the objectives ask for them.
  function storyPhases(data) {
    return data.steps.filter(step => step.type !== 'reach').map(step => step.anchors || [step.anchor])
      .filter((list, i, all) => all.findIndex(other => other.join() === list.join()) === i);
  }

  // A mid-stage checkpoint from untrusted data, or null. A bad checkpoint
  // only drops back to the stage entry; it never resets the campaign.
  function sanitizeCheckpoint(stageId, raw) {
    const data = STORY.STAGES[stageId];
    if (!data || !raw || typeof raw !== 'object') return null;
    const step = raw.step;
    // A checkpoint mark (a trigger's `checkpoint`) may stand within any step;
    // otherwise the checkpoint follows a finished checkpoint step.
    const mark = data.triggers.find(t => t.checkpoint && t.checkpoint === raw.at);
    if (!Number.isInteger(step) || step < 0 || step >= data.steps.length) return null;
    if (!mark && (step < 1 || !data.steps[step - 1].checkpoint)) return null;
    const loadout = sanitizeLoadout(raw.loadout);
    if (!loadout || !(mark || raw.at in data.anchors)) return null;
    const list = (value, allowed) => Array.isArray(value) ? [...new Set(value.filter(v => allowed.includes(v)))] : [];
    const done = list(raw.done, Object.keys(data.anchors));
    // Every anchor of the finished steps must be done.
    const needed = data.steps.slice(0, step).flatMap(s => s.anchors || []);
    if (!needed.every(id => done.includes(id))) return null;
    // Fired one-shots: the triggers, and the steps' reveals (played once).
    const fired = list(raw.fired, [...data.triggers.map(t => t.id), ...data.steps.filter(st => st.reveal).map(st => st.reveal.id)]);
    if (mark && !fired.includes(mark.id)) return null;
    const elapsed = Number.isFinite(raw.elapsed) && raw.elapsed >= 0 ? Math.min(raw.elapsed, 3.6e7) : 0;
    // An authored checkpoint names its layout (mission@version); older
    // checkpoints have none and are checked against the current layout.
    const layout = typeof raw.layout === 'string' && /^[\w-]+@\d+$/.test(raw.layout) ? raw.layout : null;
    return { step, at: raw.at, done, fired, loadout, elapsed, ...(layout ? { layout } : {}) };
  }

  function freshCampaign() {
    return { unlocked: ['station'], cleared: [], entry: null };
  }

  // A loadout from untrusted data: known weapons only, sane non-negative ammo.
  function sanitizeLoadout(raw) {
    if (!raw || typeof raw !== 'object') return null;
    // Out-of-range values are clamped rather than trusted.
    const int = (value, min, max, fallback) => Number.isFinite(value) ? Math.max(min, Math.min(max, Math.floor(value))) : fallback;
    const owned = Array.isArray(raw.owned) ? WEAPON_KEYS.filter(key => raw.owned.includes(key)) : [];
    if (!owned.includes('pistol')) owned.unshift('pistol');
    const weapon = owned.includes(raw.weapon) ? raw.weapon : 'pistol';
    const clip = {};
    const reserve = {};
    for (const key of WEAPON_KEYS) {
      const has = owned.includes(key);
      clip[key] = has ? int(raw.clip?.[key], 0, WEAPONS[key].magazine, 0) : 0;
      reserve[key] = has ? int(raw.reserve?.[key], 0, 9999, 0) : 0;
    }
    // Grenades are optional: older saves without the field get the starting
    // stock; a saved zero stays zero.
    const grenades = int(raw.grenades, 0, GRENADE_MAX, GRENADE_START);
    const equipment = {};
    for (const [id, item] of Object.entries(EQUIPMENT)) {
      const stock = int(raw.equipment?.[id], 0, item.capacity, 0);
      if (stock) equipment[id] = stock;
    }
    const shield = SHIELD_IDS.includes(raw.shield) && equipment[raw.shield]
      ? raw.shield : SHIELD_IDS.find(id => equipment[id]);
    return { health: int(raw.health, 1, 100, 100), gold: int(raw.gold, 0, 1e6, 0), weapon, owned, clip, reserve, grenades,
      ...(Object.keys(equipment).length ? { equipment } : {}), ...(shield ? { shield } : {}) };
  }

  function loadCampaign() { return readCampaign(activeProfile?.campaign); }

  function readCampaign(data) {
    if (!data) return freshCampaign();
    try {
      if (data?.version !== SAVE_VERSION) throw new Error('version');
      // Clears are a prefix of the route, and only clears unlock the next
      // stage, so an edited unlock list can't skip ahead.
      const ids = STAGES.map(stage => stage.id);
      let clearedCount = 0;
      while (clearedCount < ids.length && Array.isArray(data.cleared) && data.cleared.includes(ids[clearedCount])) clearedCount++;
      const cleared = ids.slice(0, clearedCount);
      const unlocked = ids.slice(0, Math.min(ids.length, clearedCount + 1));
      let entry = null;
      if (data.entry) {
        const seed = Number.isInteger(data.entry.seed) && data.entry.seed >= 0 ? data.entry.seed >>> 0 : null;
        if (seed === null || !unlocked.includes(data.entry.stage)) throw new Error('entry');
        const loadout = sanitizeLoadout(data.entry.loadout) || sanitizeLoadout(stageById(data.entry.stage).quickplay);
        // Elapsed play time at entry keeps the difficulty ramp where it was.
        const elapsed = Number.isFinite(data.entry.elapsed) && data.entry.elapsed >= 0 ? Math.min(data.entry.elapsed, 3.6e7) : 0;
        entry = { stage: data.entry.stage, seed, loadout, elapsed, checkpoint: sanitizeCheckpoint(data.entry.stage, data.entry.checkpoint) };
      }
      return { unlocked, cleared, entry };
    } catch {
      storageNotice = 'Saved progress couldn’t be read, so the campaign was reset.';
      return freshCampaign();
    }
  }

  // True when the write reached durable storage; false when progress lasts
  // for this session only (no storage, or the write failed).
  function saveCampaign(campaign) {
    if (!activeProfile) return false;
    activeProfile.campaign = { version: SAVE_VERSION, ...campaign };
    return profiles.flush();
  }

  function readFirefightBests(raw) {
    const clean = { version: 1, stages: {}, types: { ctf: {}, infiltrate: {} } };
    if (raw?.version !== 1) return clean;
    const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
    const fields = { survival: ['bestWaves'], ctf: ['bestCaptures', 'bestMargin'], infiltrate: ['bestTargets'] };
    for (const type of Object.keys(fields)) {
      const source = type === 'survival' ? raw.stages : raw.types?.[type];
      const target = type === 'survival' ? clean.stages : clean.types[type];
      for (const [id, value] of Object.entries(source || {})) {
        if (!/^[a-z][a-z0-9-]{0,39}$/.test(id) || ['constructor', 'prototype'].includes(id) || !value || typeof value !== 'object') continue;
        const runs = count(value.runs);
        target[id] = { runs, wins: Math.min(count(value.wins), runs),
          bestTime: Number.isSafeInteger(value.bestTime) && value.bestTime >= 0 ? value.bestTime : null };
        for (const field of fields[type]) target[id][field] = field === 'bestMargin'
          ? (Number.isSafeInteger(value[field]) ? value[field] : null) : count(value[field]);
      }
    }
    return clean;
  }

  // How each kit's sprites map onto the game. Rectangles come from
  // assets/environments/manifest.json. The numbers here were measured from
  // each sprite's alpha channel inside its manifest rectangle:
  //   box      opaque bounds [x, y, w, h] relative to the manifest rectangle
  //   body     rows of the box that form the solid part; the first is the
  //            walkable surface. The body is scaled to fill the collision
  //            rectangle, so rows above (rails, grass) and below (supports,
  //            vines) are non-solid trim.
  //   rails    columns of a ladder's two rails, mapped onto the ladder width
  //   surface  first solid row of a cover sprite (anything above is trim)
  // Cover types keep the sprite's width-to-height ratio (coverAspect).
  const ENV_ART = {
    'cyberpunk-city': {
      deck: { sprite: 'street-deck', box: [10, 6, 379, 104], body: [0, 104] },
      catwalk: { sprite: 'catwalk', box: [5, 6, 381, 124], body: [60, 100] },
      ladder: { sprite: 'access-ladder', box: [5, 5, 95, 349], rails: [12, 84] },
      wall: { sprite: 'utility-cabinet', box: [10, 12, 241, 227] },
      cover: {
        crate: { sprite: 'cargo-crate', box: [9, 12, 279, 210], surface: 8 },
        shield: { sprite: 'utility-cabinet', box: [10, 12, 241, 227], surface: 2 },
        barricade: { sprite: 'barricade', box: [8, 6, 389, 168], surface: 9 }
      },
      floorDecor: [{ sprite: 'vent', box: [5, 6, 320, 244], height: 34 }],
      hangDecor: [{ sprite: 'neon-fixture', box: [7, 9, 378, 172], height: 18 }, { sprite: 'cables-and-pipes', box: [8, 8, 377, 206], height: 22 }],
      tint: '#0b1020'
    },
    'jungle-planet': {
      deck: { sprite: 'root-deck', box: [8, 8, 386, 159], body: [20, 156] },
      catwalk: { sprite: 'stone-ledge', box: [8, 11, 389, 166], body: [12, 76] },
      ladder: { sprite: 'vine-ladder', box: [8, 7, 185, 386], rails: [30, 159] },
      wall: { sprite: 'mossy-boulder', box: [6, 7, 396, 194] },
      cover: {
        crate: { sprite: 'overgrown-crate', box: [10, 13, 381, 220], surface: 33 },
        shield: { sprite: 'mossy-boulder', box: [6, 7, 396, 194], surface: 33 },
        barricade: { sprite: 'fallen-trunk', box: [6, 8, 346, 187], surface: 16 }
      },
      floorDecor: [{ sprite: 'fern-clump', box: [7, 8, 377, 248], height: 30 }, { sprite: 'glowing-fungi', box: [5, 8, 224, 197], height: 26 }],
      hangDecor: [{ sprite: 'hanging-vines', box: [8, 10, 369, 359], height: 40 }],
      tint: '#07130d'
    },
    'desert-temple-ruins': {
      deck: { sprite: 'sandstone-deck', box: [7, 11, 389, 169], body: [4, 168] },
      catwalk: { sprite: 'lintel-platform', box: [6, 6, 387, 196], body: [0, 84] },
      ladder: { sprite: 'rope-ladder', box: [7, 5, 117, 365], rails: [6, 114] },
      wall: { sprite: 'cover-block', box: [6, 9, 263, 243] },
      cover: {
        crate: { sprite: 'cover-block', box: [6, 9, 263, 243], surface: 1 },
        shield: { sprite: 'cover-block', box: [6, 9, 263, 243], surface: 1 },
        barricade: { sprite: 'collapsed-wall', box: [5, 10, 414, 161], surface: 2 }
      },
      floorDecor: [{ sprite: 'clay-urn', box: [8, 7, 211, 302], height: 34 }, { sprite: 'pillar-base', box: [5, 8, 291, 289], height: 40 }],
      hangDecor: [{ sprite: 'bronze-lamp', box: [6, 8, 166, 265], height: 20 }],
      tint: '#1a1208'
    }
  };
  for (const art of Object.values(ENV_ART)) {
    art.coverAspect = Object.fromEntries(Object.entries(art.cover).map(([type, c]) => [type, +(c.box[2] / (c.box[3] - c.surface)).toFixed(3)]));
  }

  // Environment images load in the background; a stage whose art is
  // missing draws with the station terrain or flat colours instead.
  const envArt = {};
  const envManifestURL = versioned('assets/environments/manifest.json');
  // The manifests are small and read at once; each stage's images are
  // requested by warmStageArt(): when that stage is entered or picked on the
  // Star Map, and otherwise one stage at a time once play has started.
  const envManifest = fetch(envManifestURL).then(r => r.ok ? r.json() : null).catch(() => null);
  const envLevels = envManifest.then(manifest => {
    const levels = {};
    for (const [id, level] of Object.entries(manifest?.levels || {})) {
      if (!ENV_ART[id]) continue;
      envArt[id] = { rects: level.sprites || {} };
      levels[id] = level;
    }
    return levels;
  }).catch(() => ({}));

  // Level-art sets (the manifest's `sets`): the industrial prop atlas and the
  // CyberCity and Ruins parallax strips. Each is requested with the stage
  // that uses it; room decor naming a set that hasn't loaded (or failed)
  // is simply not drawn, so the kit art and flat fallbacks stay as they were.
  // Decor names a sprite as `<set>:<name>`: props, city and ruins name these
  // sets; kit names the stage's own objects atlas.
  const SET_ALIAS = { props: 'industrial-props', city: 'cyberpunk-city-strips', ruins: 'desert-temple-ruins-strips' };
  const STAGE_SETS = { station: ['industrial-props', 'station-field-details'], jungle: ['industrial-props', 'jungle-field-details'], cyber: ['industrial-props', 'cyberpunk-city-strips', 'cyber-field-details'], desert: ['desert-temple-ruins-strips', 'desert-field-details'] };
  const artSets = {};
  const artSetRequested = {};
  function warmArtSet(id) {
    if (artSetRequested[id]) return artSetRequested[id];
    return (artSetRequested[id] = envManifest.then(manifest => {
      const set = manifest?.sets?.[id];
      if (!set?.image || !set.sprites) return;
      const asset = loadSpriteImage(versioned('assets/environments/' + set.image));
      return asset.ready.then(() => { artSets[id] = { image: asset.image, rects: set.sprites, tones: {} }; }, () => {});
    }));
  }
  // Tones are made once per set on first use: an offscreen copy with a
  // colour laid over its own pixels (source-atop), so dimming costs nothing
  // per frame. 'lit' is the art as painted.
  const DECOR_TONES = {
    dim: ['#0a1019', 0.56],     // back-wall props: present, never louder than the lane
    shade: ['#04060a', 0.8],    // near silhouettes and framing occluders
    haze: [null, 0.5]           // far pieces: toward the stage's haze colour
  };
  const STAGE_HAZE = { station: '#121c2b', jungle: '#10241b', cyber: '#1a2240', desert: '#7a5a48' };
  // Toned copies are cut per piece (only the pieces a room uses, at their own
  // size), never whole sheets, so the extra texture memory stays small.
  function toneImage(source, cache, tone, haze, rect) {
    if (tone === 'lit' || !DECOR_TONES[tone]) return null;
    const key = rect.join() + tone + (tone === 'haze' ? haze : '');
    if (cache[key]) return cache[key];
    const [color, alpha] = DECOR_TONES[tone];
    const [sx, sy, sw, sh] = rect;
    const c = document.createElement('canvas');
    c.width = sw;
    c.height = sh;
    const x = c.getContext('2d');
    x.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
    x.globalCompositeOperation = 'source-atop';
    x.globalAlpha = alpha;
    x.fillStyle = color || haze;
    x.fillRect(0, 0, sw, sh);
    return (cache[key] = c);
  }

  // The Squad Leader (assets/sprites/squad-leader): a presentation actor for
  // stagings. Without the sheet his lines stay radio calls, as before.
  let leaderArt = null;
  let leaderRequested = null;
  const leaderManifestURL = versioned('assets/sprites/squad-leader/manifest.json');
  function warmLeaderArt() {
    if (leaderRequested) return leaderRequested;
    return (leaderRequested = fetch(leaderManifestURL).then(r => r.ok ? r.json() : null).then(entry => {
      if (!entry?.sheet || !entry.clips?.idle) return;
      const sheet = loadSpriteImage(new URL(entry.sheet, leaderManifestURL));
      return sheet.ready.then(() => { leaderArt = { image: sheet.image, scale: entry.drawScale, clips: entry.clips }; });
    }).catch(() => {}));
  }
  function warmEnvArt(id) {
    return envLevels.then(levels => {
      const level = levels[id];
      const entry = envArt[id];
      if (!level || !entry || entry.requested) return entry?.requested;
      const bg = loadSpriteImage(new URL(level.background, envManifestURL));
      const objects = loadSpriteImage(new URL(level.objects, envManifestURL));
      entry.requested = Promise.allSettled([
        bg.ready.then(() => { entry.background = bg.image; }),
        objects.ready.then(() => { entry.objects = objects.image; })
      ]);
      return entry.requested;
    });
  }

  const ACTOR_SCALE = 0.5;
  const ENEMY_COLOR = { zombie: '#00aa00', ghost: '#aaaaff', robot: '#ff8844', alien: '#55ff55' };
  const ENEMY_FALL = { zombie: 540, ghost: 440, robot: 540, alien: 540 };

  // Expansion enemies (assets/sprites/expansion-enemies/manifest.json). Frame
  // rectangles, origins, muzzles, contact points, draw scale and the special
  // clip's frame timing come from the manifest. Frames 0 and 1 of the special
  // clip are the windup, triggerFrame (2) resolves the attack once, and the
  // last frame is the recovery. The values below tune behaviour only.
  //   body      physics box [w, h]; hurt projectile hit area [w, h] from the art
  //   economy   existing family whose gold, ammo and health drops they use
  //   audio     existing family whose cues they use when a cue set has no entry
  //   cues      per-event cue names: field-sfx clips where a recording fits the
  //             attack (carbine, laser, armour damage), bank cues otherwise
  const EXPANSION = {
    // Police pressure clear lanes: they hold while the lane is open and push in once it has been blocked for `pressure` ms.
    'cybercity-police': { kind: 'projectile', body: [32, 32], hurt: [28, 50], health: 7, speed: 0.9, pressure: 700, pushRange: 110,
      preferredRange: 230, reach: 520, damage: 7, shotSpeed: 4.6, firstDelay: [1200, 700], cooldown: [1900, 900],
      economy: 'robot', audio: 'robot', climbs: true,
      cues: { Warn: 'robotWarn', Attack: 'rifleFire', Hurt: 'robotHurt', Down: 'robotDown' } },
    // Thugs commit: a longer telegraphed dash, and a whiff holds the recovery pose.
    'cybercity-thug': { kind: 'dash', body: [32, 32], hurt: [30, 52], health: 6, speed: 1.15, whiff: 650,
      preferredRange: 36, reach: 105, damage: 7, dashSpeed: 8.5, firstDelay: [600, 600], cooldown: [1400, 600],
      economy: 'zombie', audio: 'zombie', climbs: true, hops: true,
      cues: { Warn: 'zombieWarn', Attack: 'robotAttack', Impact: 'robotDown', Hurt: 'zombieHurt', Down: 'zombieDown' } },
    // Dinosaurs need landing room (floor and a clear arc) and hold an exposed landing for `landHold` ms.
    // Up close they bite instead: a longer, readable windup (the jaw rears back
    // for `bite.tellMs` past the clip's windup), a heavy hit and a long exposed
    // recovery. Exposed (after a landing or a bite), hits land harder, the
    // hardest-hitting weapons most (`exposed`, a damage multiplier per weapon).
    'jungle-dinosaur': { kind: 'pounce', body: [64, 40], hurt: [84, 52], health: 36, speed: 1.0, minRun: 260, landHold: 600,
      preferredRange: 40, reach: 190, damage: 9, landDamage: 12, pounce: [4.2, -4.6], firstDelay: [700, 600], cooldown: [1800, 700],
      bite: { range: 44, tellMs: 200, damage: 13, recoverMs: 750, push: 24 },
      exposed: { shotgun: 2.25, laser: 2, grenade: 2, rifle: 1.5, pistol: 1.25 },
      economy: 'alien', audio: 'alien', climbs: false, hops: true,
      cues: { Warn: 'alienWarn', Attack: 'alienAttack', Land: 'robotMove', Impact: 'robotMove', Hurt: 'alienHurt', Down: 'alienDown' } },
    // Laser rangers lead the jungle roster and return as guests at the ruins.
    // A lance broken by cover or leaving its line costs the ranger `losPenalty` ms before it can try again.
    // Tough and quick: they vault low cover and leap up ladders (the same
    // ladder edges the navigation uses). They evade a shot they can see coming
    // (`dodge`): a short crouch tell, then a high leap back, only with headroom
    // and only when the shot is far enough out to clear; then a recovery on
    // landing with no attack and no dodge, and a cooldown before the next. A
    // player baits the leap with one shot and lands the follow-up.
    'jungle-dark-elf': { guestWeight: [0.35, 0.15], kind: 'laser', body: [32, 32], hurt: [28, 50], health: 16, speed: 1.4, losPenalty: 1500,
      preferredRange: 210, reach: 520, damage: 8, firstDelay: [1100, 700], cooldown: [2100, 900],
      dodge: { tellMs: 120, vy: -6.8, drift: 1.4, recoverMs: 700, cooldown: { easy: 3800, normal: 3000, hard: 2400 }, react: 420, clearTicks: 9, headroom: 78 },
      leap: { up: 4.2, down: 3.2 },
      economy: 'robot', audio: 'alien', climbs: true, hops: true,
      cues: { Warn: 'ghostWarn', Attack: 'laserFire', Hurt: 'ghostHurt', Down: 'ghostDown' } }
  };
  for (const type of Object.keys(EXPANSION)) ENEMY_FALL[type] = 700;
  // Which enemies each stage may field: the registry in story.js.
  const ORIGINAL_ENEMIES = ['zombie', 'ghost', 'robot', 'alien'];
  const stageEnemies = stageId => window.SpaceFirefight?.CUSTOM_MAPS[stageId]?.enemies || STORY.ENEMIES?.[stageId] || (stageId === 'station' ? ORIGINAL_ENEMIES : []);
  function enemyEligible(stageId, type) {
    return stageEnemies(stageId).includes(type) && (!EXPANSION[type] || Boolean(expansionArt[type]));
  }
  const expansionArt = {};
  const expansionManifestURL = versioned('assets/sprites/expansion-enemies/manifest.json');
  const expansionEntries = fetch(expansionManifestURL).then(r => r.ok ? r.json() : null)
    .then(manifest => Object.entries(manifest?.enemies || {}).filter(([type, entry]) => EXPANSION[type] && entry.clips?.special && entry.specialAttack))
    .catch(() => []);
  const expansionRequested = {};
  // A stage's expansion enemies (its own and its guests). Until a sheet has
  // loaded, that stage fields the original four, as before.
  // A sheet that failed (or has no manifest entry) is 'failed'; encounters
  // then field the stage's other family instead of waiting for it.
  const expansionFailed = {};
  function warmExpansionArt(stageId) {
    return expansionEntries.then(list => {
      for (const type of stageEnemies(stageId)) {
        if (EXPANSION[type] && !list.some(([t]) => t === type)) expansionFailed[type] = true;
      }
      return list;
    }).then(list => Promise.allSettled(list.filter(([type]) => stageEnemies(stageId).includes(type)).map(([type, entry]) => {
      if (expansionRequested[type]) return expansionRequested[type];
      const sheet = loadSpriteImage(new URL(entry.sheet, expansionManifestURL));
      return (expansionRequested[type] = sheet.ready.then(() => {
        const special = entry.clips.special;
        const trigger = entry.specialAttack.triggerFrame;
        const at = special.slice(0, trigger).reduce((sum, f) => sum + f.ms, 0);
        expansionArt[type] = {
          image: sheet.image, scale: entry.drawScale, clips: entry.clips, trigger,
          // Windup ends and the attack resolves here; recovery follows the trigger frame.
          triggerAt: at, triggerEnd: at + special[trigger].ms,
          total: special.reduce((sum, f) => sum + f.ms, 0)
        };
      }, () => { expansionFailed[type] = true; }));
    })));
  }
  // Everything a stage draws beyond the shared atlases.
  const warmedStages = {};
  const storyProps = {};
  function warmStoryProps(stageId) {
    return Promise.allSettled(Object.values(window.SpaceStory.STAGES[stageId]?.anchors || {}).map(async ({ art }) => {
      if (!art) return;
      const asset = loadSpriteImage(versioned(art));
      await asset.ready;
      storyProps[art] = asset.image;
    }));
  }
  function warmStageArt(stageId) {
    if (warmedStages[stageId]) return warmedStages[stageId];
    const stage = STAGES.find(s => s.id === stageId);
    return (warmedStages[stageId] = Promise.allSettled([stage?.env ? warmEnvArt(stage.env) : null, warmExpansionArt(stageId),
      ...(STAGE_SETS[stageId] || []).map(warmArtSet), stageId === 'station' ? warmLeaderArt() : null, warmStoryProps(stageId)]));
  }
  // After the title screen is up, later stages warm one at a time in
  // route order, so they never compete with the first screen or each other.
  // Once the title is up and its sprite atlases have settled, combat audio
  // (combat-audio.js listens) and the HTML clips load. Later stages wait
  // until play has started, so they never hold up the Star Map, the
  // approach film or the first stage.
  onReady(() => {
    // The Star Map is the next screen: its art (28 KB) is requested now.
    loadSpriteImage(new URL('assets/ui/star-map-campaign.webp', document.baseURI)).ready.catch(() => {});
    atlasesSettled.then(() => new Promise(r => setTimeout(r, 300))).then(() => {
      document.body.dataset.warm = '';
      document.dispatchEvent(new Event('commando-warm'));
    });
  });
  document.addEventListener('commando-play', () => {
    setTimeout(async () => { for (const stage of STAGES) await warmStageArt(stage.id); }, 2500);
  }, { once: true });


  // Packed records contain x, y, width, height, origin x/y, duration, and optional muzzle x/y.
  function clipFrame(atlas, name, time = 0, loop = false) {
    const frames = atlases[atlas]?.clips[name];
    if (!Array.isArray(frames) || !frames.length) return null;
    if (frames.some(frame => !Array.isArray(frame) || !Number.isFinite(frame[6]) || frame[6] <= 0)) return null;
    if (loop) time %= frames.reduce((sum, frame) => sum + frame[6], 0);
    for (const frame of frames) {
      if (time < frame[6]) return frame;
      time -= frame[6];
    }
    return frames.at(-1);
  }

  /**
   * Define weapons. Each weapon has a cost (gold), damage per bullet,
   * magazine size, reload time (ms), bullet speed, fire rate (ms per
   * shot) and whether it fires automatically when the shoot key is held.
   * The ammoDrop property indicates how many units of ammo a pickup gives.
   */
  const WEAPONS = {
    // Pistol: starting weapon.  Fires a single bullet with low to medium
    // damage, reloads quickly and holds a dozen shots.  The ammoDrop
    // reflects a single bullet dropped by enemies.
    pistol:  { name:'Pistol',  cost:0,   damage:3, magazine:12, reloadTime:550,  bulletSpeed:7, fireRate:220, auto:false, ammoDrop:1 },
    // Assault rifle: first purchase.  Fully automatic, fires rapidly and
    // holds fifty rounds.  Reloads quickly and deals similar damage to
    // the pistol.  Enemies drop ammo cartridges containing ten rounds.
    rifle:   { name:'Rifle',   cost:50, damage:4, magazine:50, reloadTime:800,  bulletSpeed:8.5, fireRate:90, auto:true,  ammoDrop:10 },
    // Shotgun: second purchase.  Fires a high‑powered blast once per
    // trigger pull.  Holds five shells and takes longer to reload.  Each
    // pellet deals significant damage.  Enemies drop shells in packs of five.
    shotgun: { name:'Shotgun', cost:105, damage:8, magazine:5,  reloadTime:2100, bulletSpeed:6, fireRate:620, auto:false, pellets:5, spread:0.26, ammoDrop:5 },
    // Laser beam: third purchase.  Slow reload emphasises the need to
    // conserve shots.  The beam fires continuously while the trigger is
    // held until the magazine is depleted.  A reload time of four
    // seconds slows the pace relative to the other guns.  The high
    // damage per shot reflects the weapon's futuristic lethality.
    laser:   { name:'Laser',   cost:145, damage:11, magazine:30, reloadTime:4000, bulletSpeed:13, fireRate:60, auto:true,  ammoDrop:1 },
    warden: { name: 'Warden Breacher', cost: 185, damage: 9, magazine: 4, reloadTime: 1950, bulletSpeed: 7, fireRate: 720,
      pellets: 6, spread: 0.19, range: 190, sound: 'shotgun', ammoDrop: 2, gate: 1, ammo: 'Breach shells', pack: 3, price: 8,
      trait: 'Human · close-range scatter' },
    lancer: { name: 'Lancer Coilgun', cost: 225, damage: 16, magazine: 7, reloadTime: 1500, bulletSpeed: 18, fireRate: 420,
      armorFloor: 0.82, range: 520, sound: 'rifle', ammoDrop: 2, gate: 1, ammo: 'Coil slugs', pack: 4, price: 12,
      trait: 'Human · defeats armor' },
    thorn: { name: 'Thorn Needler', cost: 265, damage: 3, magazine: 20, reloadTime: 1300, bulletSpeed: 10, fireRate: 150,
      auto: true, pellets: 3, spread: 0.10, range: 300, sound: 'pistol', ammoDrop: 5, gate: 2, ammo: 'Needle shards', pack: 8, price: 12,
      trait: 'Dark Elf · rapid three-needle bursts' },
    eclipse: { name: 'Eclipse Lance', cost: 340, damage: 24, magazine: 5, reloadTime: 2600, bulletSpeed: 20, fireRate: 550,
      pierce: 1, range: 560, sound: 'laser', ammoDrop: 2, gate: 3, ammo: 'Eclipse cells', pack: 3, price: 15,
      trait: 'Dark Elf · pierces one extra hostile' }
  };

  const RARE_ART = 'assets/sprites/rare-weapons/';
  const rareArt = {};
  const rareArtReady = loadItemArt(RARE_ART, RARE_WEAPONS, rareArt);
  let weaponAtlas;
  const weaponIconsReady = loadWeaponIcons();

  async function loadWeaponIcons() {
    try {
      const url = versioned('assets/ui/weapon-icons/manifest.json');
      const response = await fetch(url);
      if (!response.ok) return;
      const manifest = await response.json();
      if (manifest.image !== 'atlas.webp') return;
      const asset = loadSpriteImage(new URL(manifest.image, url));
      await asset.ready;
      weaponAtlas = { image: asset.image, weapons: manifest.weapons };
    } catch {
      // The Armory labels and HUD readouts also work without icon art.
    }
  }

  function drawWeaponIcon(context, id, variant, x, y, width, height) {
    if (RARE_WEAPONS.includes(id)) {
      const frame = variant === 'ammo' ? 2 : variant === 'ammoEmpty' ? 4 : 0;
      return drawItemSprite(context, rareArt[id], frame, x, y, width, height);
    }
    if (!weaponAtlas || !Object.hasOwn(WEAPONS, id)) return false;
    const { image, weapons } = weaponAtlas;
    const frame = weapons?.[id]?.[variant];
    if (!Array.isArray(frame) || frame.length !== 4 || !frame.every(Number.isInteger)) return false;
    const [sx, sy, sw, sh] = frame;
    if (sx < 0 || sy < 0 || sw < 1 || sh < 1 ||
        sx + sw > image.naturalWidth || sy + sh > image.naturalHeight) return false;
    const scale = Math.min(width / sw, height / sh);
    const dw = sw * scale;
    const dh = sh * scale;
    context.drawImage(image, sx, sy, sw, sh, x + (width - dw) / 2, y + (height - dh) / 2, dw, dh);
    return true;
  }

  // Velocities and acceleration are expressed per simulation tick.
  const STEP_MS = 1000 / 60;
  const MAX_FRAME_MS = 5 * STEP_MS;
  const MOVEMENT = {
    runSpeed: 3.35, walkSpeed: 1.9, crouchSpeed: 1.65, climbSpeed: 2.5,
    groundAccel: 0.9, groundBrake: 1.15,
    airAccel: 0.46, airBrake: 0.18,
    jumpSpeed: 8, gravity: 0.35,
    jumpBufferMs: 110, coyoteMs: 85,
    // One air jump per landing: a fresh press while airborne. Its impulse
    // is smaller than the ground jump's, so even at the apex the two
    // together rise ~127 units, under the 140 between decks: it extends a
    // jump, it never reaches a deck the ground jump can't.
    airJumpSpeed: 5, airJumps: 1
  };
  // World camera. The 800×450 canvas shows a zoomed window onto the world;
  // the HUD and screen overlays are drawn afterwards without the zoom.
  // At 1.75× the 800×450 canvas shows 457×257 world units: the player's
  // deck, the next deck's surface with ~85 units of standing room above it,
  // and 64% of the width ahead of the player (~310 units with lead).
  const CAMERA = {
    zoom: 1.75,
    anchor: 0.36,      // player centre as a fraction of view width when facing right (64% ahead)
    lead: 28,          // world units of extra look-ahead at full run speed
    leadMs: 240,       // lead smoothing time constant
    turnMs: 380,       // critically damped settle when the player turns
    turnHoldMs: 140,   // a facing must hold this long before the view swings (quick turns don't pump)
    followXMs: 60,     // horizontal follow time constant
    followYMs: 150,    // vertical settle time
    fallFollowMs: 105, // vertical settle time while falling toward a lower landing
    hudPx: 60,         // screen-space HUD band (canvas px); converted to world units by the zoom
    footroom: 22,      // dead zone: keep this much space below the next landing
    supportDeadband: 40 // landings closer than this to the resting deck (cover tops) don't move the view
  };
  // Dead zone above the collision top: sprite overhang (16), the screen-space
  // band (HUD, plus the objective panel when it sits over the playfield) in
  // world units, and a margin, for a band height in canvas px.
  CAMERA.headroomFor = bandPx => Math.round(16 + bandPx / CAMERA.zoom + 10);
  // Per-round feedback. recoil/duration drive the shoulder recoil pose;
  // kick/kickMs drive a short camera kick opposite the shot (canvas px);
  // pulse is the haptic length in ms (one pulse per round, not per pellet).
  const SHOT_FEEDBACK = {
    pistol:  { recoil: 1.4, duration: 85,  trail: 9,  kick: 1.5, kickMs: 85,  pulse: 12 },
    rifle:   { recoil: 1.8, duration: 70,  trail: 13, kick: 1.2, kickMs: 65,  pulse: 8 },
    shotgun: { recoil: 3.2, duration: 125, trail: 6,  kick: 3.5, kickMs: 130, pulse: 28 },
    laser:   { recoil: 0.65, duration: 48, trail: 24, kick: 0.6, kickMs: 50,  pulse: 6 },
    warden:  { recoil: 4, duration: 150, trail: 7, kick: 4, kickMs: 135, pulse: 30 },
    lancer:  { recoil: 2.5, duration: 115, trail: 23, kick: 2, kickMs: 95, pulse: 15 },
    thorn:   { recoil: 1, duration: 80, trail: 14, kick: 0.8, kickMs: 65, pulse: 9 },
    eclipse: { recoil: 2, duration: 145, trail: 36, kick: 2.4, kickMs: 130, pulse: 20 }
  };
  // Combined kick and shake never move the world more than this (canvas px);
  // the background is drawn with matching overscan so edges stay covered.
  const RENDER_OFFSET_CAP = 5;
  const HAPTIC_MIN_GAP_MS = 70;

  const ENEMY_DROP_TABLES = {
    zombie: [
      { item: 'pistol', weight: 0.6 },
      { item: 'rifle', weight: 0.4 }
    ],
    robot: [
      { item: 'rifle', weight: 0.65 },
      { item: 'laser', weight: 0.35 }
    ],
    alien: [
      { item: 'shotgun', weight: 0.6 },
      { item: 'laser', weight: 0.4 }
    ],
    dinosaur: [
      { item: 'pistol', weight: 0.35 },
      { item: 'rifle', weight: 0.45 },
      { item: 'shotgun', weight: 0.2 }
    ]
  };

  function weightedChoice(entries) {
    if (!entries || !entries.length) return null;
    let total = 0;
    for (let i = 0; i < entries.length; i++) total += entries[i].weight;
    if (total <= 0) return null;
    let roll = Math.random() * total;
    for (let i = 0; i < entries.length; i++) {
      roll -= entries[i].weight;
      if (roll <= 0) return entries[i].item;
    }
    return entries[entries.length - 1].item;
  }

  /**
   * Shop items definition.  Extends the weapon list with purchasable
   * ammunition.  Each entry contains a type (weapon or ammo),
   * identifying key, display name, cost in gold and a quantity for
   * ammo purchases.  Weapons refer back to the WEAPONS object for
   * magazine sizes and other stats.
   */
  // Grenade stock and price, shared by saves, the Armory and the GRENADE
  // tuning in the game.
  const GRENADE_START = 2;
  const GRENADE_MAX = 4;
  const GRENADE_PRICE = 28;

  const EQUIPMENT = {
    ballistic: { name: 'Ballistic Shield', cost: 32, capacity: 44, kinetic: 0.56, energy: 0.32 },
    energy: { name: 'Energy Shield', cost: 60, capacity: 54, kinetic: 0.83, energy: 0.54 },
    turret: { name: 'Sentry Gun', cost: 50, capacity: 1, rounds: 36, damage: 9, cadence: 420, range: 350, width: 38, height: 36 },
    drone: { name: 'Sentry Drone', cost: 75, capacity: 1, health: 42, damage: 6, cadence: 340, range: 300, width: 31, height: 22 }
  };
  const SHIELD_IDS = ['ballistic', 'energy'];
  const SUPPORT_IDS = ['turret', 'drone'];
  const EQUIPMENT_ART = 'assets/sprites/equipment/';
  const EQUIPMENT_KEYS = { ballistic: 'H', energy: 'H', turret: 'T', drone: 'B' };
  const equipmentArt = {};
  const equipmentArtReady = loadItemArt(EQUIPMENT_ART, Object.keys(EQUIPMENT), equipmentArt);

  async function loadItemArt(directory, ids, output) {
    try {
      const url = versioned(directory + 'manifest.json');
      const response = await fetch(url);
      if (!response.ok) return;
      const entries = await response.json();
      await Promise.allSettled(ids.map(async id => {
        const entry = entries[id];
        if (!entry || entry.file !== id + '.webp' || !Array.isArray(entry.frames) || entry.frames.length < 4) return;
        const asset = loadSpriteImage(new URL(entry.file, url));
        await asset.ready;
        const image = asset.image;
        const frames = entry.frames;
        if (frames.every(f => f?.length === 4 && f.every(Number.isInteger) &&
            f[0] >= 0 && f[1] >= 0 && f[2] > 0 && f[3] > 0 &&
            f[0] + f[2] <= image.naturalWidth && f[1] + f[3] <= image.naturalHeight)) {
          output[id] = { image, frames };
        }
      }));
    } catch {
      // The controls and world silhouettes also work if art is unavailable.
    }
  }

  function drawEquipmentSprite(context, id, frame, x, y, w, h, facing = 1) {
    return drawItemSprite(context, equipmentArt[id], frame, x, y, w, h, facing);
  }

  function drawItemSprite(context, art, frame, x, y, w, h, facing = 1) {
    if (!art?.frames[frame]) return false;
    const [sx, sy, sw, sh] = art.frames[frame];
    const scale = Math.min(w / sw, h / sh);
    const dw = sw * scale, dh = sh * scale;
    context.save();
    context.translate(x + w / 2, y + h);
    context.scale(facing < 0 ? -1 : 1, 1);
    context.drawImage(art.image, sx, sy, sw, sh, -dw / 2, -dh, dw, dh);
    context.restore();
    return true;
  }

  const SHOP_ITEMS = [
    // Weapons – names and costs are pulled from WEAPONS
    { type: 'weapon', key: 'pistol' },
    { type: 'weapon', key: 'rifle' },
    { type: 'weapon', key: 'shotgun' },
    { type: 'weapon', key: 'laser' },
    ...RARE_WEAPONS.map(key => ({ type: 'weapon', key })),
    // Ammo – each entry defines a human‑readable name, cost per purchase
    // and the quantity of rounds provided.  These values reflect
    // balanced pricing: pistol bullets and shotgun shells are cheap,
    // rifle cartridges are mid‑priced and batteries (laser ammo) are
    // expensive.
    { type: 'ammo', ammoType: 'pistol', name: 'Pistol ammo', cost: 2, qty: 1 },
    { type: 'ammo', ammoType: 'rifle', name: 'Rifle ammo', cost: 7, qty: 10 },
    { type: 'ammo', ammoType: 'shotgun', name: 'Shotgun shells', cost: 4, qty: 5 },
    { type: 'ammo', ammoType: 'laser', name: 'Battery', cost: 7, qty: 1 },
    ...RARE_WEAPONS.map(key => ({ type: 'ammo', ammoType: key, name: WEAPONS[key].ammo, cost: WEAPONS[key].price, qty: WEAPONS[key].pack })),
    // One grenade per purchase, up to the carry cap.
    { type: 'grenade', name: 'Grenade', cost: GRENADE_PRICE, qty: 1 },
    ...Object.entries(EQUIPMENT).map(([key, item]) => ({ type: 'equipment', key, ...item }))
  ];

  /**
   * Global game settings adjustable via the settings menu.  Difficulty
   * affects enemy health and spawn rate.  Audio toggles music
   * playback.  Particles toggles explosion effects.  musicVolume
   * controls the baseline volume for both music tracks.
   */
  const SETTINGS = {
    difficulty: 'normal',
    audio: true,
    particles: true,
    effects: 'system',
    sfx: true,
    haptics: true,
    blood: true,
    musicVolume: 0.6,
    // Independent levels: 0 Off, 1 Low, 2 Medium, 3 High (the original mix).
    musicLevel: 3,
    sfxLevel: 3
  };
  const AUDIO_LEVELS = [0, 0.35, 0.7, 1];
  const AUDIO_LEVEL_NAMES = ['Off', 'Low', 'Medium', 'High'];

  const SETTING_KEYS = ['difficulty', 'audio', 'particles', 'effects', 'sfx', 'haptics', 'touchPreset', 'touchSize', 'touchSpacing', 'blood'];
  const CONTROL_KEY = 'space-commando.control-preferences';
  const TOUCH_SIZES = [['Small', 0.85], ['Standard', 1], ['Large', 1.18]];
  const TOUCH_SPACING = [['Farther', 0], ['Standard', 10], ['Closer', 28]];
  const TOUCH_PRESETS = [
    { name: 'Compact', size: 0, spacing: 2 },
    { name: 'Balanced', size: 1, spacing: 1 },
    { name: 'Wide grip', size: 2, spacing: 0 }
  ];
  const touchLayout = { size: 1, spacing: 1 };
  try {
    const saved = JSON.parse(saveStorage?.getItem(CONTROL_KEY) || 'null');
    if (saved?.version === 1) {
      if (Object.hasOwn(TOUCH_SIZES, saved.size) && Number.isInteger(saved.size)) touchLayout.size = saved.size;
      if (Object.hasOwn(TOUCH_SPACING, saved.spacing) && Number.isInteger(saved.spacing)) touchLayout.spacing = saved.spacing;
      if (typeof saved.blood === 'boolean') SETTINGS.blood = saved.blood;
    }
  } catch { /* defaults remain usable */ }
  function touchPresetIndex() {
    return TOUCH_PRESETS.findIndex(p => p.size === touchLayout.size && p.spacing === touchLayout.spacing);
  }
  function applyTouchLayout() {
    document.body.style.setProperty('--stick-scale', TOUCH_SIZES[touchLayout.size][1]);
    document.body.style.setProperty('--stick-inset', `${TOUCH_SPACING[touchLayout.spacing][1]}px`);
  }
  function saveControlPreferences() {
    try { saveStorage?.setItem(CONTROL_KEY, JSON.stringify({ version: 1, ...touchLayout, blood: SETTINGS.blood })); }
    catch { /* the chosen settings still apply for this session */ }
  }
  function adjustTouchLayout(key, step) {
    if (key === 'touchPreset') {
      const current = touchPresetIndex();
      const index = current < 0 ? step > 0 ? 0 : TOUCH_PRESETS.length - 1 : (current + step + TOUCH_PRESETS.length) % TOUCH_PRESETS.length;
      const { size, spacing } = TOUCH_PRESETS[index];
      Object.assign(touchLayout, { size, spacing });
    } else {
      const field = key === 'touchSize' ? 'size' : 'spacing';
      const count = key === 'touchSize' ? TOUCH_SIZES.length : TOUCH_SPACING.length;
      touchLayout[field] = (touchLayout[field] + step + count) % count;
    }
    applyTouchLayout();
    saveControlPreferences();
  }
  const hapticsSupported = typeof navigator.vibrate === 'function';
  const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');

  function effectsReduced() {
    return SETTINGS.effects === 'reduced' || (SETTINGS.effects === 'system' && motionPreference.matches);
  }

  // Background music. Tracks stream from same-origin relative URLs and are
  // routed from the game state: the level theme plays during play, the
  // menu theme behind the start screen, pause, shop, settings and game
  // over, and nothing during the intro video. Each track loops inside its
  // silent tail, falls back to the previous file if it fails to load, and
  // has a gain trim that levels it with the other music.
  const MUSIC_TRACKS = {
    menu: { src: 'Space Commando_ Main Menu.mp3', tail: 2.69, gain: 0.74,
            fallback: 'menu_background_music.mp3', fallbackTail: 0, fallbackGain: 1 },
    play: { src: 'Space Station_ Level 1 Ambient.mp3', tail: 1.67, gain: 0.59,
            fallback: 'game-background-music.mp3', fallbackTail: 6.9, fallbackGain: 1 },
    // Stage themes fall back to the original game music if they fail to load.
    cyber: { src: 'Cyber City_ Urban Warfare.mp3', tail: 2.72, gain: 0.8,
             fallback: 'game-background-music.mp3', fallbackTail: 6.9, fallbackGain: 1 },
    jungle: { src: 'Jungle Planet_ Level Theme.mp3', tail: 1.81, gain: 0.78,
              fallback: 'game-background-music.mp3', fallbackTail: 6.9, fallbackGain: 1 },
    desert: { src: 'Desert Ruins_ Ancient Temple.mp3', tail: 1.25, gain: 0.68,
              fallback: 'game-background-music.mp3', fallbackTail: 6.9, fallbackGain: 1 },
    // Story cues: the three scenes, the shuttle's crash landing after the
    // station and the end credits. Each restarts from the top when it comes
    // in. Gains match the stage themes at about -18.6 LUFS; tails are the
    // measured trailing silence. A cue that can't load is replaced by its
    // `instead` track and retried later.
    dock: { src: 'Orbital Station (Ambient Cutscene).mp3', tail: 0.42, gain: 0.6, restart: true, instead: 'play' },
    escape: { src: 'CyberCity Escape (Cloudline Break).mp3', tail: 0.92, gain: 0.56, restart: true, instead: 'cyber' },
    reveal: { src: 'Desolate Desert Ruins.mp3', tail: 0.47, gain: 0.65, restart: true, instead: 'desert' },
    crash: { src: 'Jungle Planet_ Emergency Crash Landing.mp3', tail: 0, gain: 0.59, restart: true, instead: 'menu' },
    credits: { src: 'Iron and Sand (Instrumental Credits).mp3', tail: 1.48, gain: 0.63, restart: true, instead: 'menu' }
  };
  // Stage themes that can't play at all fall back to the menu theme.
  for (const name of ['play', 'cyber', 'jungle', 'desert']) MUSIC_TRACKS[name].instead = 'menu';
  // Fades are linear in gain from wherever the track is now, so any fade
  // can be reversed or cancelled mid-way. A fade-in only advances while the
  // track is actually playing. At most one track fades in and one fades out;
  // anything older is cut in `cutMs`.
  const MUSIC_FADE = { inMs: 900, outMs: 700, cutMs: 120 };
  // A track that hasn't started playing within this long (stalled or never
  // decodes) is treated as unavailable and its stand-in plays instead.
  const MUSIC_START_TIMEOUT_MS = 10000;
  // Changes to the Music level ease with this time constant.
  const MUSIC_LEVEL_MS = 150;
  // A track with nothing playable is retried after this long.
  const MUSIC_RETRY_MS = 15000;
  // Ducks scale the active track. Pause, pause settings and game over sit at
  // 0.45, the shop at 0.6, a major radio beat at 0.72. The duck eases in with
  // a 120 ms time constant (about 0.35 s to settle) and releases with 300 ms
  // (about 0.9 s), so leaving a menu swells the music back rather than jumping.
  // An attack tell dips the music to 0.62 for 700 ms so the windup reads
  // over the theme (the gun bus dips too, in combat-audio.js).
  // lull: the music dips for lullMs after a sector clears (presentation only; nothing waits on it).
  const MUSIC_DUCK = { pause: 0.45, shop: 0.6, radio: 0.72, tell: 0.62, tellMs: 700, attackMs: 120, releaseMs: 300, lull: 0.6, lullMs: 2600 };
  let tellDuckUntil = 0;
  // The short lull after a sector clears, on the simulation clock (a pause holds it).
  let lullUntil = -Infinity;

  // -----------------------------------------------------------------------------
  // Sound effects
  //
  // Define short audio clips used throughout the game.  These include a jump
  // sound, four different weapon fire sounds and a selection click used when
  // interacting with menus.  If the corresponding audio files are not
  // available in the current directory they simply won't play, but keeping
  // these objects defined avoids errors when attempting to call .play().  All
  // clips are set to not loop and a modest volume by default.  Volume can be
  // tweaked here if needed.
  // Created with preload 'none' before the source is set, so nothing is
  // fetched (or aborted) until the title is up; a play before then still works.
  function quietAudio(src) {
    const a = new Audio();
    a.preload = 'none';
    a.src = src;
    return a;
  }
  const pistolSfx  = quietAudio('pistol_shoot.mp3');
  const rifleSfx   = quietAudio('rifle_shoot.mp3');
  const shotgunSfx = quietAudio('shotgun_shoot.mp3');
  const laserSfx   = quietAudio('laser_shoot.mp3');
  const selectSfx  = quietAudio('select_sfx.mp3');
  // Additional sound effects for damage and death.  These clips play when
  // the player is hit or when an enemy dies.  They are initialised here
  // to share the same default volume and looping configuration as the
  // other effects.  If the files are missing, playback is simply
  // ignored without throwing an error.
  const playerDamageSfx = quietAudio('player_damage.mp3');
  const enemyDeathSfx   = quietAudio('enemy_death.mp3');
  [pistolSfx, rifleSfx, shotgunSfx, laserSfx, selectSfx, playerDamageSfx, enemyDeathSfx].forEach(a => {
    if (a) {
      // Fetched once the title and its sprites are up; never interrupts a play.
      // (Raising preload starts the fetch by itself; an extra load() would
      // abort and restart it.)
      document.addEventListener('commando-warm', () => { a.preload = 'auto'; }, { once: true });
      a.loop = false;
      a.volume = 0.6;
      a.baseVolume = 0.6;
    }
  });

  // Automatic weapons rotate through a fixed number of overlapping voices.
  const shotVoices = {
    pistol: [pistolSfx],
    rifle: [rifleSfx, ...Array.from({ length: 3 }, () => rifleSfx.cloneNode())],
    shotgun: [shotgunSfx],
    laser: [laserSfx, ...Array.from({ length: 3 }, () => laserSfx.cloneNode())]
  };
  const nextShotVoice = { pistol: 0, rifle: 0, shotgun: 0, laser: 0 };
  for (const key of ['rifle', 'laser']) {
    shotVoices[key].forEach(voice => { voice.volume = voice.baseVolume = key === 'rifle' ? 0.28 : 0.22; });
  }

  // Apply the Sound effects level to Web Audio cues and the HTML clips.
  function applySfxLevel() {
    const level = AUDIO_LEVELS[SETTINGS.sfxLevel];
    window.combatAudio?.setVolume(level);
    const clips = [selectSfx, playerDamageSfx, enemyDeathSfx, ...Object.values(shotVoices).flat()];
    for (const clip of clips) clip.volume = (clip.baseVolume ?? 0.6) * level;
  }

  function playShot(key) {
    if (!SETTINGS.sfx) return;
    key = WEAPONS[key]?.sound || key;
    const level = key === 'shotgun' ? 0.60 : key === 'laser' ? 0.34 : 0.46;
    if (window.combatAudio?.play(key + 'Fire', 'fire', level)) return;
    const voices = shotVoices[key];
    const index = nextShotVoice[key];
    const voice = voices[index];
    nextShotVoice[key] = (index + 1) % voices.length;
    voice.currentTime = 0;
    voice.play().catch(() => {});
  }

  // Interface cues (combat-audio.js): tick for moving focus with the keys,
  // confirm, back and denied. Only from deliberate actions: key presses and
  // activations (a click or tap runs through handleMenuInput once), never
  // from hover, pointer focus or the focus a re-render moves. Off with
  // Sound effects; silent until a gesture unlocks audio.
  function uiCue(name) {
    if (!SETTINGS.sfx) return false;
    return Boolean(window.combatAudio?.playUi(name));
  }

  function playLegacyEffect(clip) {
    if (!SETTINGS.sfx) return;
    clip.currentTime = 0;
    clip.play().catch(() => {});
  }

  // The empty click: one per tap, but never closer than 120 ms, so a hammered
  // trigger on an empty magazine reads as clicks rather than a buzz.
  let dryFireAt = -Infinity;
  function playDryFire() {
    if (!SETTINGS.sfx || performance.now() - dryFireAt < 120) return;
    dryFireAt = performance.now();
    window.combatAudio?.play('dryFire', 'fire', 0.32);
  }

  // A foley cue (combat-audio.js): true if it sounded. Without Web Audio a
  // legacy clip stands in where one is given; otherwise the cue is silent.
  function playFoley(name, fallback = null, pan = 0) {
    if (!SETTINGS.sfx) return false;
    if (window.combatAudio?.playFx?.(name, pan)) return true;
    if (fallback && !window.combatAudio?.fxNames) playLegacyEffect(fallback);
    return false;
  }

  function stopEffects() {
    window.combatAudio?.stop();
    for (const voices of Object.values(shotVoices)) {
      for (const voice of voices) voice.pause();
    }
    for (const clip of [selectSfx, playerDamageSfx, enemyDeathSfx]) clip.pause();
  }

  // Track total elapsed play time in milliseconds.  This value is incremented
  // during gameplay and used to scale enemy spawn rates and mix of enemy
  // types so that the game becomes more challenging the longer it is
  // played.
  let elapsedTime = 0;
  /**
   * Initialize and run the game. This function sets up the canvas,
   * event listeners, game entities, and the main loop. All of the
   * gameplay logic lives within the nested helper functions.
   */
  function init() {
    const canvas = document.getElementById('game-canvas');
    const ctx = canvas.getContext('2d');
    // Type tokens shared with styles.css: :root --display, --body and --data
    // are read once styles apply, so Canvas text uses the same faces and
    // fallbacks as the DOM. Canvas has no tabular-figure switch, so numbers
    // go through fillData(), which sets each digit in a fixed-width cell.
    const FONT = {
      display: '"Barlow Condensed", "Barlow Condensed Fallback", "Arial Narrow", sans-serif',
      body: '"Barlow", "Barlow Fallback", system-ui, sans-serif',
      data: '"Barlow", "Barlow Fallback", system-ui, sans-serif'
    };
    (() => {
      const css = getComputedStyle(document.documentElement);
      for (const kind of Object.keys(FONT)) {
        const value = css.getPropertyValue(`--${kind}`).trim();
        if (value && !value.startsWith('var(')) FONT[kind] = value;
      }
      // Canvas only uses a face the document has loaded; ask for the HUD's.
      for (const spec of ['600 12px "Barlow Condensed"', '700 12px "Barlow Condensed"', '500 12px Barlow', '600 12px Barlow']) {
        document.fonts?.load(spec).catch(() => {});
      }
    })();
    const font = (weight, size, kind = 'body') => `${weight} ${size}px ${FONT[kind]}`;
    const digitCells = new Map();
    // Fill `text` with tabular digits; returns the drawn width.
    function fillData(c, text, x, y, align = 'left') {
      const str = String(text);
      let cell = digitCells.get(c.font);
      if (cell === undefined) {
        cell = Math.max(...'0123456789'.split('').map(d => c.measureText(d).width));
        if (digitCells.size > 64) digitCells.clear();
        digitCells.set(c.font, cell);
      }
      const isDigit = ch => ch >= '0' && ch <= '9';
      let w = 0;
      for (const ch of str) w += isDigit(ch) ? cell : c.measureText(ch).width;
      let cx = align === 'right' ? x - w : align === 'center' ? x - w / 2 : x;
      const saved = c.textAlign;
      c.textAlign = 'left';
      for (const ch of str) {
        const cw = c.measureText(ch).width;
        if (isDigit(ch)) { c.fillText(ch, cx + (cell - cw) / 2, y); cx += cell; }
        else { c.fillText(ch, cx, y); cx += cw; }
      }
      c.textAlign = saved;
      return w;
    }
    const width = canvas.width;
    const height = canvas.height;
    // The procedural stages are 5000 wide; an authored mission sets its own
    // width (camera, physics, projectiles and rendering all read this).
    const DEFAULT_WORLD_WIDTH = 5000;
    let worldWidth = DEFAULT_WORLD_WIDTH;
    // Three decks: lower (the continuous station floor), middle and upper.
    // Deck spacing exceeds jump height, so ladders are the way up.
    const worldHeight = 560;
    const DECK_Y = [528, 388, 248];
    const groundY = DECK_Y[0];
    const physicsWorld = { width: worldWidth, groundY };
    const viewWidth = width / CAMERA.zoom;
    const viewHeight = height / CAMERA.zoom;
    const maxViewY = worldHeight - viewHeight;
    // Unshaken view in world units. Gameplay checks read this directly.
    // Canvas px from the top covered by screen-space UI over the playfield.
    let screenBandPx = CAMERA.hudPx;
    // Canvas px covered by the HUD band (0 when it sits above the playfield).
    let hudBandPx = CAMERA.hudPx;
    const camera = { x: 0, y: maxViewY, look: 1, lookVelocity: 0, lead: 0, yVelocity: 0, support: groundY, facing: 1, facingFor: 0 };

    // ---------------------------------------------------------------------
    // Music director. Each frame turns the screen into one desired state:
    // a track name and an entry key. A new key for a story cue or a stage
    // theme starts it from the top; the same key (pause, shop, retry, hidden
    // tab, mute) continues from where it was.
    //
    //   boot / intro             nothing (the intro video has its own sound)
    //   title, star map,
    //   title settings           menu theme
    //   stage gameplay           the stage theme, keyed by stage entry
    //   pause, pause settings,
    //   game over                the stage theme, ducked (retry continues it)
    //   shop                     the stage theme, ducked less
    //   stage-entry film         nothing (the clip has its own sound)
    //   cutscene                 its cue (dock, escape, reveal), keyed per opening
    //   stage clear              the stage's clear cue (station: crash landing;
    //                            CyberCity: the launch cue carries on), else menu
    //   mission complete         credits (Iron and Sand), keyed per completion
    //   credits screen           the same credits key, so it never restarts
    //   quickplay                the stage theme; its clear screen uses menu
    //
    // Sources are set only when a track is first wanted, so nothing streams
    // at boot and only the active tracks download.
    const music = {};
    let musicBlocked = false;
    let musicLast = null;
    let musicSeq = 0;
    // The track fading in (or playing) and the one fading out.
    // `level` eases toward the Music setting, so muting fades rather than cuts.
    const director = { current: null, outgoing: null, duck: 1, level: null };
    // Entry keys: a new stage entry, scene opening or end screen gets a new key.
    const musicEntry = { stage: 0, scene: 0, end: 0, credits: 0 };

    function trackSource(track) {
      const def = MUSIC_TRACKS[track.name];
      return track.failed ? def.fallback : def.src;
    }

    function ensureSource(track) {
      if (track.srcSet) return;
      track.srcSet = true;
      track.audio.preload = 'auto';
      track.audio.src = encodeURI(trackSource(track));
    }

    // Stop a track now and forget any play request still in flight.
    function stopTrack(track) {
      track.token = ++musicSeq;
      track.pending = false;
      track.ready = false;
      track.fade = 0;
      track.requestedAt = 0;
      if (!track.audio.paused) track.audio.pause();
      track.audio.volume = 0;
    }

    const isActive = track => director.current === track.name || director.outgoing === track.name;

    function startTrack(track) {
      if (track.pending || !track.audio.paused) return;
      ensureSource(track);
      const token = track.token = ++musicSeq;
      track.pending = true;
      track.requestedAt ||= performance.now();
      track.audio.volume = 0;
      let attempt;
      try { attempt = track.audio.play(); } catch { attempt = null; }
      const settle = ok => {
        if (token !== track.token) return;
        track.pending = false;
        // A play that resolves after the track stopped being wanted, or after
        // the tab was hidden, must not start it.
        if (ok && (!isActive(track) || document.hidden)) track.audio.pause();
      };
      if (attempt?.then) {
        attempt.then(() => settle(true), err => {
          settle(false);
          // Autoplay rejection waits for the next gesture instead of retrying
          // every frame. Missing or undecodable files are handled by 'error'.
          // A blocked start is waiting for a gesture, not failing.
          if (token === track.token && err?.name === 'NotAllowedError') { musicBlocked = true; track.requestedAt = 0; }
        });
      } else settle(true);
    }

    function markUnavailable(track) {
      track.unavailableUntil = performance.now() + MUSIC_RETRY_MS;
      stopTrack(track);
    }

    for (const [name, def] of Object.entries(MUSIC_TRACKS)) {
      const audio = new Audio();
      audio.preload = 'none';
      const track = { name, audio, fade: 0, duck: 1, gain: def.gain, tail: def.tail, restart: Boolean(def.restart),
        failed: false, pending: false, ready: false, srcSet: false, token: 0, key: null, requestedAt: 0, unavailableUntil: 0 };
      audio.addEventListener('error', () => {
        if (!track.srcSet) return;
        if (!track.failed && def.fallback) {
          // Primary file failed: switch to the legacy fallback and keep going.
          track.failed = true;
          track.gain = def.fallbackGain;
          track.tail = def.fallbackTail;
          track.pending = false;
          track.ready = false;
          track.requestedAt = isActive(track) ? performance.now() : 0;
          audio.src = encodeURI(def.fallback);
          audio.load();
          return;
        }
        // Nothing playable right now: its stand-in plays until a retry.
        markUnavailable(track);
      });
      // Fade-ins wait for real playback; buffering holds the fade where it is.
      audio.addEventListener('playing', () => {
        if (!isActive(track) || document.hidden) { audio.pause(); return; }
        track.ready = true;
        track.requestedAt = 0;
      });
      audio.addEventListener('waiting', () => { track.ready = false; });
      audio.addEventListener('pause', () => { track.ready = false; });
      // Loop inside the measured silent tail rather than waiting for the file end.
      audio.addEventListener('timeupdate', () => {
        if (track.tail && audio.duration && audio.currentTime >= audio.duration - track.tail + 0.12) audio.currentTime = 0;
      });
      audio.addEventListener('ended', () => {
        audio.currentTime = 0;
        // Only the current track loops; a late 'ended' can't revive anything else.
        if (director.current === name && !document.hidden) startTrack(track);
      });
      music[name] = track;
    }
    for (const event of ['pointerdown', 'keydown']) {
      window.addEventListener(event, () => { musicBlocked = false; }, { capture: true, passive: true });
    }
    // Hidden tabs stop everything at once. On return the desired state is
    // picked up again, continuing from the same positions with a fresh fade.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) { musicLast = null; return; }
      for (const track of Object.values(music)) stopTrack(track);
      director.current = null;
      director.outgoing = null;
    });

    // The desired music state for the current screen.
    function wantedState() {
      if (document.body.dataset.boot !== 'ready' || !SETTINGS.audio || !SETTINGS.musicLevel || document.hidden) return null;
      const stageTrack = { name: STAGES[stageIndex].music, key: `stage:${musicEntry.stage}` };
      const campaignStory = playMode === 'campaign' ? STORY.STAGES[STAGES[stageIndex].id] : null;
      // A stage-entry film has its own score; the director stays silent.
      if (gameState === 'cinematic') return null;
      if (gameState === 'scene') {
        const cue = scene && STORY.SCENES[scene.id].music;
        return cue ? { name: cue, key: `scene:${musicEntry.scene}` } : stageTrack;
      }
      const inRunGear = loadoutFrom === 'menu' && (gameState === 'loadout' || (gameState === 'shop' && shopFrom === 'loadout'));
      if (gameState === 'play' || gameState === 'menu' || (gameState === 'shop' && shopFrom === 'play') ||
          inRunGear || (gameState === 'record' && recordReturn === 'menu')) return stageTrack;
      if (gameState === 'settings') return prevSettingsState === 'menu' ? stageTrack : { name: 'menu', key: 'menu' };
      if (gameState === 'credits') return { name: 'credits', key: `credits:${musicEntry.credits}` };
      if (gameState === 'gameover') {
        if (endKind === 'dead') return stageTrack;
        if (campaignStory && endKind === 'complete') return { name: campaignStory.endMusic || 'credits', key: `credits:${musicEntry.credits}` };
        if (campaignStory && endKind === 'cleared' && campaignStory.clearMusic) {
          // A cue already playing (CyberCity's launch) carries on under its clear screen.
          const name = campaignStory.clearMusic;
          return { name, key: director.current === name ? music[name].key : `end:${musicEntry.end}` };
        }
      }
      return { name: 'menu', key: 'menu' };
    }

    function wantedMusic() {
      return wantedState()?.name ?? null;
    }

    // The wanted track, or the one standing in while it is unavailable. An
    // unavailable track is retried once its wait is over and it is wanted.
    function playableMusic(name) {
      for (let hops = 0; name && hops < 4; hops++) {
        const track = music[name];
        if (!track.unavailableUntil) return name;
        if (performance.now() >= track.unavailableUntil) {
          const def = MUSIC_TRACKS[name];
          track.unavailableUntil = 0;
          track.failed = false;
          track.gain = def.gain;
          track.tail = def.tail;
          track.srcSet = false;
          return name;
        }
        name = MUSIC_TRACKS[name].instead;
      }
      return null;
    }

    function musicDuck() {
      if (gameState === 'menu' || (gameState === 'settings' && prevSettingsState === 'menu')) return MUSIC_DUCK.pause;
      if (gameState === 'gameover' && endKind === 'dead') return MUSIC_DUCK.pause;
      if (gameState === 'shop') return MUSIC_DUCK.shop;
      if (gameState === 'play' && performance.now() < tellDuckUntil) return MUSIC_DUCK.tell;
      if (gameState === 'play' && elapsedTime < lullUntil) return MUSIC_DUCK.lull;
      if (gameState === 'play' && story?.caption?.major) return MUSIC_DUCK.radio;
      return 1;
    }

    // Make `name` the current track. The previous current one becomes the
    // outgoing track; an older outgoing track is cut.
    function bringIn(name, key) {
      const incoming = music[name];
      // An older outgoing track stops at once: never more than two audible.
      if (director.outgoing && director.outgoing !== name && director.outgoing !== director.current) {
        stopTrack(music[director.outgoing]);
        director.outgoing = null;
      }
      if (director.current && director.current !== name) director.outgoing = director.current;
      if (director.outgoing === name) director.outgoing = null;
      director.current = name;
      // A new entry key restarts story cues and stage themes from the top.
      // Re-entered while still fading out, it simply continues: no cut.
      if (key !== incoming.key) {
        const fresh = incoming.restart || name !== 'menu';
        if (fresh && incoming.key !== null && incoming.fade === 0) {
          try { incoming.audio.currentTime = 0; } catch {}
        }
        incoming.key = key;
      }
    }

    // Called every frame: one desired state, at most two audible tracks.
    function updateMusic(now) {
      const dt = musicLast === null ? 0 : Math.min(100, now - musicLast);
      musicLast = now;
      const state = wantedState();
      let name = state ? playableMusic(state.name) : null;
      // A stand-in keeps its own position instead of restarting.
      const key = name && name === state?.name ? state.key : (name ? music[name].key ?? 'standin' : null);
      if (name !== director.current || (name && key !== music[name].key)) {
        if (name) bringIn(name, key);
        else {
          if (director.current) {
            if (director.outgoing && director.outgoing !== director.current) stopTrack(music[director.outgoing]);
            director.outgoing = director.current;
          }
          director.current = null;
        }
      }
      // Duck: each track eases its own duck, faster down than back up. Only
      // the current track follows the screen; an outgoing track holds the
      // duck it had, so handing over never makes it jump louder.
      const duckTarget = musicDuck();
      const easeDuck = track => {
        const tau = duckTarget < track.duck ? MUSIC_DUCK.attackMs : MUSIC_DUCK.releaseMs;
        track.duck += (duckTarget - track.duck) * (dt ? 1 - Math.exp(-dt / tau) : 0);
        if (Math.abs(track.duck - duckTarget) < 0.002) track.duck = duckTarget;
      };
      // The Music level eases (150 ms time constant); while muting, the last
      // audible level carries the outgoing fade so it fades instead of cutting.
      const levelTarget = SETTINGS.audio ? SETTINGS.musicVolume * AUDIO_LEVELS[SETTINGS.musicLevel] : 0;
      if (director.level === null) director.level = levelTarget;
      if (levelTarget > 0 || director.current) director.level += (levelTarget - director.level) * (dt ? 1 - Math.exp(-dt / MUSIC_LEVEL_MS) : 0);
      if (Math.abs(director.level - levelTarget) < 0.002 && levelTarget > 0) director.level = levelTarget;
      const level = director.level;
      for (const track of Object.values(music)) {
        const role = track.name === director.current ? 'in' : (track.name === director.outgoing ? 'out' : (track.fade > 0 || !track.audio.paused ? 'cut' : null));
        if (!role) continue;
        if (role === 'in') {
          // A track coming in from silence takes the screen's duck at once.
          if (track.fade === 0) track.duck = duckTarget;
          else easeDuck(track);
          director.duck = track.duck;
          if (track.audio.paused && !track.pending && !musicBlocked && !document.hidden) startTrack(track);
          // A start that never gets going hands over to the stand-in.
          if (!track.ready && !musicBlocked && track.requestedAt && now - track.requestedAt > MUSIC_START_TIMEOUT_MS) { markUnavailable(track); continue; }
          if (track.ready && !track.audio.paused) track.fade = Math.min(1, track.fade + dt / MUSIC_FADE.inMs);
        } else {
          // Outgoing fades from its current gain; a stray track is cut quickly.
          track.fade = Math.max(0, track.fade - dt / (role === 'cut' ? MUSIC_FADE.cutMs : MUSIC_FADE.outMs));
          if (track.fade === 0) {
            stopTrack(track);
            if (role === 'out') director.outgoing = null;
            continue;
          }
        }
        track.audio.volume = Math.max(0, Math.min(1, track.fade * track.gain * track.duck * level));
      }
    }

    window.commandoMusic = { tracks: music, director, wanted: wantedMusic, state: wantedState, playing: () => director.current, duck: musicDuck };
    // Update now (from the title): every track stops and lets go of its stream, so the old build's worker is idle for the handover.
    document.addEventListener('commando-update-applying', () => {
      for (const track of Object.values(music)) { stopTrack(track); try { track.audio.removeAttribute('src'); track.audio.load(); } catch {} track.srcSet = false; }
      stopEffects();
    });

    // Menu music starts after the intro video ends (see index.html), so the
    // two never overlap.
    // Used only when neither distant background can be loaded.
    const stars = [];
    for (let i=0; i<600; i++) {
      stars.push({
        x: Math.random() * worldWidth,
        y: Math.random() * height * 0.82,
        size: 0.7 + Math.random() * 1.5,
        alpha: 0.22 + Math.random() * 0.55
      });
    }
    // Track keyboard and touch independently so releasing either input
    // source cannot cancel a key still held by the other.
    const keyboardKeys = new Map();
    const touchKeys = new Map();
    const pressedKeys = new Set();
    let clearTouchInputs = () => {};
    // Crouch as a stance request (the touch Crouch toggle), separate from a
    // held Down or aim-down and from ladder intent. While latched the body
    // crouches on the ground; a successful jump or ladder grab clears it.
    // Releasing it under a low ceiling keeps the body crouched until it can
    // stand. Pause, blur, rotation and fullscreen changes release held
    // contacts but keep the latch, so a paused player resumes in the stance
    // the button shows; stage entry, retry, death and mode changes reset it.
    let crouchLatch = false;
    let stanceBlocked = false;
    let syncCrouchToggle = () => {};
    function setCrouchLatch(value) {
      crouchLatch = Boolean(value);
      syncCrouchToggle();
    }
    let jumpBuffer = 0;
    let coyoteTime = 0;
    // Air jumps left before the next confirmed landing; a log of jump sound
    // events (ground and air are separate cues) for tests and the audio pass.
    let airJumpsLeft = MOVEMENT.airJumps;
    const jumpEvents = [];
    let groundJumpAt = -Infinity, airJumpAt = -Infinity, crouchAt = -Infinity;
    let gaitDistance = 0;
    let airJumpFx = [];
    // Jump sounds: one event per jump that happens, 'jump-ground' or
    // 'jump-air' (called only once the jump has taken effect). The ground
    // jump is a boot-and-gear push-off, the air jump a restrained suit-assist
    // pulse (combat-audio.js jumpGround / jumpAir).
    function playJumpCue(kind) {
      if (kind === 'jump-air') airJumpAt = elapsedTime;
      else groundJumpAt = elapsedTime;
      jumpEvents.push({ kind, t: Math.round(elapsedTime) });
      if (jumpEvents.length > 100) jumpEvents.shift();
      document.dispatchEvent(new CustomEvent('commando-sfx', { detail: { event: kind } }));
      if (!SETTINGS.sfx) return;
      window.combatAudio?.playFx?.(kind === 'jump-air' ? 'jumpAir' : 'jumpGround');
    }
    let accumulator = 0;
    let lastTime = null;

    function gameplayKey(key) {
      if (key === ' ' || key === 'Spacebar') return 'Space';
      return key.length === 1 ? key.toLowerCase() : key;
    }

    function held(key) {
      return keyboardKeys.has(key) || touchKeys.has(key);
    }

    function pressGameplayKey(source, key) {
      const wasHeld = held(key);
      source.set(key, (source.get(key) || 0) + 1);
      if (!wasHeld && gameState === 'play') pressedKeys.add(key);
    }

    function releaseGameplayKey(source, key) {
      const count = source.get(key) || 0;
      if (count <= 1) source.delete(key);
      else source.set(key, count - 1);
    }

    // Held keys and touches let go (each needs a fresh press), nothing else.
    function releaseHeldInput() {
      keyboardKeys.clear();
      clearTouchInputs();
      pressedKeys.clear();
      jumpBuffer = 0;
    }
    function resetGameplayInput() {
      keyboardKeys.clear();
      clearTouchInputs();
      pressedKeys.clear();
      jumpBuffer = 0;
      coyoteTime = 0;
      accumulator = 0;
      lastTime = null;
      stopEffects();
      clearShotFeedback();
    }

    // Shot feedback: camera kicks and haptic pulses. Kicks age with
    // simulation time and are drawn as a render offset, so they never
    // touch the camera, aim, collision or projectiles.
    let shotKicks = [];
    let lastPulseAt = -Infinity;

    function clearShotFeedback() {
      shotKicks = [];
      lastPulseAt = -Infinity;
      // A frozen shake would otherwise hold the world off-centre behind menus.
      screenShakeTimer = 0;
      cameraShakeX = 0;
      cameraShakeY = 0;
      if (hapticsSupported && SETTINGS.haptics) {
        try { navigator.vibrate(0); } catch {}
      }
    }

    function canPulse() {
      // Browsers only allow vibration after the page has had a user gesture.
      return hapticsSupported && SETTINGS.haptics && (navigator.userActivation?.hasBeenActive ?? true);
    }

    function pulse(ms, force = false) {
      if (!canPulse()) return;
      // Rate-limited in game time, which follows the fixed simulation steps.
      const now = elapsedTime;
      if (!force && now - lastPulseAt < HAPTIC_MIN_GAP_MS) return;
      lastPulseAt = now;
      try { navigator.vibrate(ms); } catch {}
    }

    function addShotKick(key, dirX, dirY) {
      const feedback = SHOT_FEEDBACK[key];
      // The view kicks opposite the shot, like the shoulder recoil.
      shotKicks.push({ x: -dirX, y: -dirY, amp: feedback.kick, ms: feedback.kickMs, age: 0 });
      // The shotgun fires one stronger pulse per shell.
      pulse(feedback.pulse, key === 'shotgun');
    }

    function updateShotKicks(dt) {
      for (let i = shotKicks.length - 1; i >= 0; i--) {
        shotKicks[i].age += dt;
        if (shotKicks[i].age >= shotKicks[i].ms) shotKicks.splice(i, 1);
      }
    }

    // World render offset in canvas px: kicks plus damage/impact shake,
    // capped in magnitude. Reduced effects suppress both.
    function renderOffset(reduced) {
      if (reduced) return { x: 0, y: 0 };
      let x = cameraShakeX;
      let y = 0;
      for (const k of shotKicks) {
        const left = 1 - k.age / k.ms;
        const amount = k.amp * left * left; // same ease as the shoulder recoil
        x += k.x * amount;
        y += k.y * amount;
      }
      const length = Math.hypot(x, y);
      const scale = length > RENDER_OFFSET_CAP ? RENDER_OFFSET_CAP / length : 1;
      return { x: x * scale, y: y * scale };
    }

    /**
     * Handle menu navigation and selection. When the shop is open,
     * arrow keys cycle through weapons and Enter purchases the selected
     * weapon if the player has enough gold. P toggles the shop.
     */
    function handleMenuInput(e) {
      if (document.body.dataset.boot !== 'ready') return;
      const previousState = gameState;
      const previousRow = selectedRow();
      // Page Up / Page Down turn a paged menu's pages (Credits has its own keys).
      if ((e.key === 'PageUp' || e.key === 'PageDown') && menuView && gameState !== 'credits' && gameState !== 'play') {
        turnPage(e.key === 'PageDown' ? 1 : -1, true);
        return;
      }
      if (gameState === 'shop') {
        // Purchase menu navigation for both weapons and ammo items
        if (e.key === 'ArrowUp') {
          menuSelection = (menuSelection + SHOP_ITEMS.length - 1) % SHOP_ITEMS.length;
        } else if (e.key === 'ArrowDown') {
          menuSelection = (menuSelection + 1) % SHOP_ITEMS.length;
        } else if ((e.key === 'ArrowLeft' || e.key === 'ArrowRight') && menuView && !menuView.merged) {
          const next = menuView.tabs[menuView.active + (e.key === 'ArrowRight' ? 1 : -1)];
          if (next) menuSelection = menuRows.findIndex(entry => entry.row === next.items[0]);
        } else if (e.key === 'Enter') {
          const item = SHOP_ITEMS[menuSelection];
          shopNotice = '';
          const beforePurchase = player.gold;
          if (item.type === 'weapon') {
            const key = item.key;
            const w = WEAPONS[key];
            const alreadyOwned = !!player.ownedWeapons[key];
            // Enter on a weapon row buys+equips if not owned, otherwise just equips.
            if (alreadyOwned) {
              equipPlayerWeapon(key);
              shopNotice = `${w.name} equipped`;
            } else if (w.gate && campaign.cleared.length < w.gate) {
              shopNotice = requisitionLock(key);
            } else if (player.gold >= w.cost) {
              player.gold -= w.cost;
              player.ownedWeapons[key] = true;
              equipPlayerWeapon(key);
              // refill clip and grant two extra magazines of reserve
              player.ammoInClip[key] = w.magazine;
              player.reserveAmmo[key] += w.magazine * (w.gate ? 1 : 2);
              shopNotice = `${w.name} purchased and equipped`;
            } else {
              shopNotice = `Requires ${w.cost} gold`;
            }
          } else if (item.type === 'grenade') {
            if (player.grenades >= GRENADE_MAX) shopNotice = `Grenade pouch full (${GRENADE_MAX})`;
            else if (player.gold >= item.cost) {
              player.gold -= item.cost;
              player.grenades = Math.min(GRENADE_MAX, player.grenades + item.qty);
              shopNotice = `Grenade added (${player.grenades}/${GRENADE_MAX})`;
            } else {
              shopNotice = `Requires ${item.cost} gold`;
            }
          } else if (item.type === 'equipment') {
            purchaseEquipment(item);
          } else if (item.type === 'ammo') {
            if (RARE_WEAPONS.includes(item.ammoType) && !player.ownedWeapons[item.ammoType]) {
              shopNotice = `Requires ${WEAPONS[item.ammoType].name}`;
            } else if (player.gold >= item.cost) {
              player.gold -= item.cost;
              player.reserveAmmo[item.ammoType] += item.qty;
              shopNotice = `Added ${item.qty} to reserve`;
            } else {
              shopNotice = `Requires ${item.cost} gold`;
            }
          }
          persistInventory(shopFrom === 'loadout' && loadoutFrom === 'start');
          if (player.gold < beforePurchase) {
            const delta = { '44': 1 };
            if (item.type === 'equipment') delta[SHIELD_IDS.includes(item.key) ? '96' : '98'] = 1;
            if (item.type === 'ammo' && RARE_WEAPONS.includes(item.ammoType)) delta['97'] = 1;
            recordAwards(delta);
          }
          // A purchase or equip confirms; a refused one (short of gold, pouch full) is denied.
          uiCue(/^Requires|^Clear|full/.test(shopNotice) ? 'denied' : 'confirm');
        } else if (e.key === 'p' || e.key === 'P' || e.key === 'Escape') {
          uiCue('back');
          gameState = shopFrom;
        }
      } else if (gameState === 'play' && e.key === 'Shop') {
        openPauseShop();
      } else if (gameState === 'play' && e.key.toLowerCase() === 'p') {
        uiCue('tick');
        gameState = 'menu';
        mainMenuSelection = 0;
      } else if (gameState === 'play' && talkOpen()) {
        if (['e', 'E', 'Enter', ' ', 'Space', 'ArrowRight'].includes(e.key)) pressTalk(false);
        else if (e.key === 'Escape') pressTalk(true);
      } else if (gameState === 'play' && e.key === 'Escape') {
        uiCue('tick');
        gameState = 'menu';
        mainMenuSelection = 0;
      } else if (gameState === 'menu') {
        const actions = pauseActions();
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          const step = e.key === 'ArrowUp' ? -1 : 1;
          mainMenuSelection = (mainMenuSelection + step + actions.length) % actions.length;
        } else if (e.key === 'Enter') {
          uiCue(mainMenuSelection === 0 ? 'back' : 'confirm');
          actions[mainMenuSelection][1]();
        } else if (e.key === 'Escape' || e.key.toLowerCase() === 'p') {
          uiCue('back');
          gameState = 'play';
        }
      } else if (gameState === 'loadout') {
        if (e.key === 'Escape') gameState = loadoutFrom;
        else if (e.key.toLowerCase() === 'p') openLoadoutShop();
      } else if (gameState === 'settings') {
        const at = SETTINGS_ORDER.indexOf(settingsSelection);
        if (e.key === 'ArrowUp') {
          settingsSelection = SETTINGS_ORDER[(at + SETTINGS_ORDER.length - 1) % SETTINGS_ORDER.length];
        } else if (e.key === 'ArrowDown') {
          settingsSelection = SETTINGS_ORDER[(at + 1) % SETTINGS_ORDER.length];
        } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight' || e.key === 'Enter') {
          const key = SETTING_KEYS[settingsSelection];
          if (key === 'difficulty') {
            const difficulties = ['easy', 'normal', 'hard'];
            let idx = difficulties.indexOf(SETTINGS.difficulty);
            // cycle difficulty in direction based on arrow keys
            if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') idx = (idx + difficulties.length - 1) % difficulties.length;
            else idx = (idx + 1) % difficulties.length;
            SETTINGS.difficulty = difficulties[idx];
          } else if (key === 'audio' || key === 'sfx') {
            // Music and Sound effects step independently through Off/Low/Medium/High.
            const levelKey = key === 'audio' ? 'musicLevel' : 'sfxLevel';
            const step = e.key === 'ArrowLeft' ? -1 : 1;
            SETTINGS[levelKey] = (SETTINGS[levelKey] + step + AUDIO_LEVELS.length) % AUDIO_LEVELS.length;
            SETTINGS[key] = SETTINGS[levelKey] > 0;
            if (key === 'sfx') {
              applySfxLevel();
              if (!SETTINGS.sfx) {
                stopEffects();
                window.combatAudio?.stopStory();
                window.combatAudio?.stopUi();
              }
            }
            // The music director follows the music level on the next frame.
          } else if (key.startsWith('touch')) {
            adjustTouchLayout(key, e.key === 'ArrowLeft' ? -1 : 1);
          } else if (key === 'blood') {
            SETTINGS.blood = !SETTINGS.blood;
            saveControlPreferences();
          } else if (key === 'particles') {
            SETTINGS.particles = !SETTINGS.particles;
          } else if (key === 'haptics') {
            if (SETTINGS.haptics) clearShotFeedback();
            SETTINGS.haptics = !SETTINGS.haptics;
          } else {
            const modes = ['system', 'reduced', 'full'];
            const step = e.key === 'ArrowLeft' ? -1 : 1;
            SETTINGS.effects = modes[(modes.indexOf(SETTINGS.effects) + step + modes.length) % modes.length];
          }
          clearShotFeedback();
          // A changed value ticks (turning Sound effects off is silent).
          uiCue('tick');
        } else if (e.key === 'Escape') {
          // Exit settings and return to the previous menu
          uiCue('back');
          gameState = prevSettingsState || 'start';
        }
      } else if (gameState === 'start') {
        // Start menu options: 0 Story mode (the Star Map), 1 FIREFIGHT, 2 Settings, 3 Credits
        const optionsCount = START_OPTIONS.length;
        if (e.key === 'ArrowUp') {
          startMenuSelection = (startMenuSelection + optionsCount - 1) % optionsCount;
        } else if (e.key === 'ArrowDown') {
          startMenuSelection = (startMenuSelection + 1) % optionsCount;
        } else if (e.key === 'Enter') {
          if (startMenuSelection === 0 || startMenuSelection === START_OPTIONS.indexOf('FIREFIGHT')) {
            if (!artReady) { uiCue('denied'); return; }
            if (startMenuSelection === 0) openStarMap(); else openFirefightSetup();
          } else if (startMenuSelection === START_OPTIONS.indexOf('Sound')) {
            toggleTitleSound();
          } else if (startMenuSelection === START_OPTIONS.indexOf('Settings')) {
            // open settings from start menu
            prevSettingsState = 'start';
            settingsSelection = 0;
            gameState = 'settings';
          } else if (startMenuSelection === START_OPTIONS.indexOf('Credits')) {
            openCredits('start');
          } else if (startMenuSelection === START_OPTIONS.indexOf('Service Record')) {
            openServiceRecord('start');
          } else if (startMenuSelection === START_OPTIONS.indexOf('Loadout')) {
            openLoadout('start');
          } else if (startMenuSelection === START_OPTIONS.indexOf('Change Profile')) {
            gameState = 'profiles';
          }
          uiCue('confirm');
        }
        // no escape action on start menu
      } else if (gameState === 'credits') {
        // The arrow and Page keys turn the pages; Home and End jump; Enter or Escape leaves.
        const turns = { ArrowRight: 1, ArrowDown: 1, PageDown: 1, ArrowLeft: -1, ArrowUp: -1, PageUp: -1 };
        if (e.key in turns) turnPage(turns[e.key]);
        else if ((e.key === 'Home' || e.key === 'End') && menuView) { const tab = menuView.tabs[0]; const target = e.key === 'Home' ? 0 : viewPages(tab) - 1; if (target !== tab.page) turnPage(target - tab.page); }
        else if (e.key === 'Enter' || e.key === 'Escape') {
          uiCue('back');
          leaveCredits();
        }
      } else if (gameState === 'gameover') {
        const count = endOptions.length || 1;
        if (e.key === 'ArrowUp') endSelection = (endSelection + count - 1) % count;
        else if (e.key === 'ArrowDown') endSelection = (endSelection + 1) % count;
        else if (e.key === 'Enter' && endOptions[endSelection]) {
          const early = (endKind === 'dead' || endKind === 'firefight') && performance.now() - playerDownAt < END_ARM_MS;
          if (endActed || early || e.repeat) return;
          endActed = true;
          uiCue('confirm');
          endOptions[endSelection][1]();
        }
      } else if (gameState === 'cinematic') {
        if (e.key === 'Escape' || e.key === 'Enter' || e.key === ' ' || e.key === 'Space') finishFilm(film?.ended ? 'ended' : 'skip');
      } else if (gameState === 'scene') {
        if (sceneGuarded()) return;
        if (e.key === 'Escape') closeScene(true);
        // One line per press: not within TALK_PRESS_GUARD_MS of the last one appearing.
        else if ((e.key === 'Enter' || e.key === ' ' || e.key === 'Space' || e.key === 'ArrowRight') && performance.now() - (scene?.shownAt || 0) >= TALK_PRESS_GUARD_MS) advanceScene();
      } else if (gameState === 'ffsetup') {
        // Rows: the destinations, the game types, Start and Back. Moving onto a
        // destination previews it (as the Star Map's waypoints do); a game type
        // is chosen with Enter or a tap, so walking past one never changes it.
        const rows = FF_ROW.back + 1;
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') ffSetup.row = (ffSetup.row + rows - 1) % rows;
        else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') ffSetup.row = (ffSetup.row + 1) % rows;
        if (ffSetup.row < ffMaps.length && e.key.startsWith('Arrow')) ffSetup.dest = ffMaps[ffSetup.row].id;
        if (e.key === 'Enter') {
          const row = ffSetup.row;
          if (row < ffMaps.length) { ffSetup.dest = ffMaps[row].id; uiCue('tick'); }
          else if (row < FF_ROW.start) { ffSetup.type = FF_TYPES[row - FF_ROW.types].id; uiCue('tick'); }
          else if (row === FF_ROW.start) launchFirefightSetup();
          else { uiCue('back'); leaveFirefightSetup(); }
        } else if (e.key === 'Escape') {
          uiCue('back');
          leaveFirefightSetup();
        }
      } else if (gameState === 'map') {
        // Rows: the four waypoints, then Continue, Quickplay, FIREFIGHT and Back.
        const rows = STAGES.length + 4;
        if (e.key === 'ArrowUp' || e.key === 'ArrowLeft') mapRow = (mapRow + rows - 1) % rows;
        else if (e.key === 'ArrowDown' || e.key === 'ArrowRight') mapRow = (mapRow + 1) % rows;
        if (mapRow < STAGES.length && e.key.startsWith('Arrow')) mapPick = mapRow;
        if (e.key === 'Enter') {
          const picked = STAGES[mapPick].id;
          if (mapRow < STAGES.length) { mapPick = mapRow; uiCue('tick'); }
          else if (mapRow === STAGES.length) { uiCue('confirm'); prepareStage(campaign.entry?.stage || 'station', continueCampaign); }
          // A locked Quickplay or FIREFIGHT is refused audibly (and does nothing).
          else if (mapRow === STAGES.length + 1) { uiCue(campaign.unlocked.includes(picked) ? 'confirm' : 'denied'); if (campaign.unlocked.includes(picked)) prepareStage(picked, () => startQuickplay(picked)); }
          else if (mapRow === STAGES.length + 2) { uiCue(firefightOpen(picked) ? 'confirm' : 'denied'); if (firefightOpen(picked)) prepareStage(picked, () => { ffOrigin = 'map'; startFirefight(picked); }); }
          else { uiCue('back'); gameState = 'start'; startMenuSelection = 0; }
        } else if (e.key === 'Escape') {
          uiCue('back');
          gameState = 'start';
          startMenuSelection = 0;
        }
      }
      // Moving focus with the keys ticks (only when the selection really moved).
      if (e.key?.startsWith('Arrow') && gameState === previousState && ['start', 'menu', 'settings', 'shop', 'map', 'ffsetup', 'gameover'].includes(gameState) && selectedRow() !== previousRow) uiCue('tick');
      if (gameState !== previousState && (previousState === 'play' || gameState === 'play')) {
        resetGameplayInput();
        // Story cues (the self-destruct alarm, door seals) stop with play
        // rather than sounding over the pause menu or the shop.
        if (previousState === 'play') { persistInventory(); stopStorySfx(); }
      }
      syncMenu(e.key.startsWith('Arrow'));
    }

    const scrollKeys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Space'];
    document.addEventListener('keydown', e => {
      if (document.body.dataset.boot !== 'ready') return;
      if (gameState === 'profiles' || gameState === 'record') {
        if (e.key === 'Escape' && activeProfile && !document.querySelector('dialog[open]')) {
          if (gameState === 'record') closeServiceRecord();
          else { gameState = 'start'; syncMenu(); }
        }
        return;
      }
      const key = gameplayKey(e.key);
      if (e.target?.closest?.('button') && (key === 'Space' || key === 'Enter')) return;
      if (scrollKeys.includes(key)) e.preventDefault();
      if (e.repeat || keyboardKeys.has(key)) return;
      if (gameState === 'play' && !talkOpen()) pressGameplayKey(keyboardKeys, key);
      // The game handles this Enter or Space itself. If a menu rebuild moves
      // focus to a button, the same press must not also activate it (that
      // turned one Enter on the start screen into Star map + Start campaign).
      if ((key === 'Enter' || key === 'Space') && gameState !== 'play') e.preventDefault();
      handleMenuInput(e);
    });
    document.addEventListener('keyup', e => {
      const key = gameplayKey(e.key);
      releaseGameplayKey(keyboardKeys, key);
      if (scrollKeys.includes(key) && !(key === 'Space' && e.target?.closest?.('button'))) e.preventDefault();
    });
    // Losing focus releases held input and pauses play, so timers and holds
    // never run while the player can't see or control the game.
    function autoPause() {
      resetGameplayInput();
      if (gameState === 'play') persistInventory();
      if (gameState === 'play' && document.body.dataset.boot === 'ready') {
        gameState = 'menu';
        mainMenuSelection = 0;
        stopStorySfx();
        syncMenu();
      }
    }
    window.addEventListener('pagehide', () => persistInventory());
    window.addEventListener('blur', () => { windowFocused = false; autoPause(); });
    window.addEventListener('focus', () => { windowFocused = true; });
    document.addEventListener('visibilitychange', () => { if (document.hidden) autoPause(); else resetGameplayInput(); });
    document.addEventListener('fullscreenchange', resetGameplayInput);
    window.addEventListener('orientationchange', resetGameplayInput);
    window.screen.orientation?.addEventListener('change', resetGameplayInput);
    // ---------------------------------------------------------------------
    // Mobile controls
    const isMobile =
      /Mobi|Android|iPhone|iPad|iPod|Tablet/i.test(navigator.userAgent) ||
      (navigator.maxTouchPoints > 0 && (window.matchMedia('(pointer: coarse)').matches ||
        /^Mac/i.test(navigator.platform)));

    if (isMobile) {
      applyTouchLayout();
      const ctrlBar = document.getElementById('mobile-controls');
      ctrlBar.hidden = false;
      document.body.setAttribute('data-touch', '');
      const buttons = [...ctrlBar.querySelectorAll('.control-btn'), ...document.querySelectorAll('.equipment-controls button')];
      // These open or leave a menu, so they also go through the menu input.
      const menuKeys = new Set(['Escape', 'Shop']);
      // A pointer press is followed by a compatibility click; remember when
      // each control was last pressed so that click isn't counted twice.
      const pointerActivity = new WeakMap();
      const POINTER_CLICK_WINDOW = 1000;

      // A press that opens a menu hides the controls under the finger, so the
      // browser's click after it would land on the new menu (and could buy
      // something in the shop). That one click is swallowed.
      const swallowAfterUp = new Set();
      let swallowClicksUntil = 0;
      document.addEventListener('pointerup', event => {
        if (swallowAfterUp.delete(event.pointerId)) swallowClicksUntil = performance.now() + 400;
      }, true);
      document.addEventListener('click', event => {
        if (performance.now() < swallowClicksUntil && !ctrlBar.contains(event.target)) {
          event.preventDefault();
          event.stopPropagation();
          swallowClicksUntil = 0;
        }
      }, true);

      const vibrate = pointerType => {
        if ((pointerType === 'touch' || pointerType === 'pen') && canPulse()) navigator.vibrate(10);
      };

      // ------------------------------------------------ buttons: one pointer each
      const buttonPointers = new Map();
      const releaseButton = pointerId => {
        const btn = buttonPointers.get(pointerId);
        if (!btn) return;
        buttonPointers.delete(pointerId);
        releaseGameplayKey(touchKeys, btn.dataset.key);
        if (![...buttonPointers.values()].includes(btn)) btn.classList.remove('pressed');
      };
      for (const btn of buttons) {
        const key = btn.dataset.key;
        btn.addEventListener('pointerdown', event => {
          if (event.cancelable) event.preventDefault();
          event.stopPropagation();
          if (buttonPointers.has(event.pointerId)) return;
          pointerActivity.set(btn, performance.now());
          buttonPointers.set(event.pointerId, btn);
          btn.classList.add('pressed');
          try { btn.setPointerCapture(event.pointerId); } catch {}
          vibrate(event.pointerType);
          pressGameplayKey(touchKeys, key);
          if (menuKeys.has(key)) {
            swallowAfterUp.add(event.pointerId);
            handleMenuInput({ key, repeat: false });
          }
        }, { passive: false });
        for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
          btn.addEventListener(type, event => {
            pointerActivity.set(btn, performance.now());
            releaseButton(event.pointerId);
          });
        }
        btn.addEventListener('contextmenu', event => event.preventDefault());
        // Keyboard and assistive activations have no pointer press.
        btn.addEventListener('click', event => {
          event.stopPropagation();
          if (performance.now() - (pointerActivity.get(btn) ?? -Infinity) < POINTER_CLICK_WINDOW) return;
          pressGameplayKey(touchKeys, key);
          if (menuKeys.has(key)) handleMenuInput({ key });
          releaseGameplayKey(touchKeys, key);
        });
      }

      // ------------------------------------------------------- thumb sticks
      // Each stick is a ring you drag and a fixed centre button, siblings in
      // one assembly. Positions are measured from the assembly's centre as a
      // fraction of its radius. Inside the dead zone nothing is held.
      // Horizontal input needs HORIZONTAL; up and down need VERTICAL and an
      // angle within 55° of straight up or down, so a sideways drag never
      // crouches or climbs.
      //   move ring    ArrowLeft/Right, ArrowUp/Down (climb, a held crouch)
      //   Crouch centre a toggle: a tap latches or releases crouch; a touch
      //                that drags from it moves instead (and never toggles)
      //   aim ring     AimUp/AimDown: aim high or low without firing
      //   Fire centre  z (one round, held for automatics); dragging from it
      //                aims too, for one-thumb aim and fire
      // Every contact owns the keys it holds, by pointer ID, through the
      // counted touchKeys, so letting go of one never drops another's (or a
      // keyboard key).
      const STICK = { dead: 0.24, horizontal: 0.3, vertical: 0.5, verticalSlope: Math.tan(55 * Math.PI / 180), travel: 0.42 };
      const contacts = new Map();
      const sticks = [];
      const holdKeys = (contact, next) => {
        for (const k of contact.keys) if (!next.has(k)) releaseGameplayKey(touchKeys, k);
        for (const k of next) if (!contact.keys.has(k)) pressGameplayKey(touchKeys, k);
        contact.keys = next;
      };
      // How a contact ends decides whether it was a tap: only a pointerup
      // counts. A cancel, lost capture or forced release (pause, blur,
      // rotation) never acts.
      const TAP = { slop: 0.22, ms: 600 };
      function endContact(pointerId, reason = 'cancel') {
        const contact = contacts.get(pointerId);
        if (!contact) return;
        contacts.delete(pointerId);
        if (reason === 'up' && contact.onTap && !contact.moved && performance.now() - contact.t0 < TAP.ms) contact.onTap();
        holdKeys(contact, new Set());
        try { if (contact.target.hasPointerCapture?.(pointerId)) contact.target.releasePointerCapture(pointerId); } catch {}
        pointerActivity.set(contact.target, performance.now());
        contact.stick?.sync();
      }
      // A contact on `target` holding `base` keys, plus drag directions when
      // it belongs to a stick.
      function startContact(event, target, base, stick = null) {
        if (event.cancelable) event.preventDefault();
        event.stopPropagation();
        if (contacts.has(event.pointerId)) return null;
        const contact = { pointerId: event.pointerId, target, base, stick, keys: new Set(), v: null, t0: performance.now(), start: null, moved: false, onTap: null };
        contacts.set(event.pointerId, contact);
        pointerActivity.set(target, performance.now());
        try { target.setPointerCapture(event.pointerId); } catch {}
        if (base.size) vibrate(event.pointerType);
        moveContact(contact, event);
        return contact;
      }
      function moveContact(contact, event) {
        const next = new Set(contact.base);
        if (contact.stick) {
          contact.v = contact.stick.vector(event);
          contact.start ??= contact.v;
          const dirs = contact.stick.directions(contact.v);
          for (const k of dirs) next.add(k);
          contact.stick.last = contact;
          // Past the tap slop, or holding a direction at all: a drag, not a tap.
          if (dirs.length || Math.hypot(contact.v.x - contact.start.x, contact.v.y - contact.start.y) > TAP.slop) contact.moved = true;
        }
        holdKeys(contact, next);
        contact.stick?.sync();
      }
      function watchContact(target) {
        target.addEventListener('pointermove', event => {
          const contact = contacts.get(event.pointerId);
          if (!contact || contact.target !== target) return;
          if (event.cancelable) event.preventDefault();
          moveContact(contact, event);
        }, { passive: false });
        // Lifting, a cancel (system gesture, palm) or losing capture ends
        // that one contact only.
        for (const [type, reason] of [['pointerup', 'up'], ['pointercancel', 'cancel'], ['lostpointercapture', 'lost']]) {
          target.addEventListener(type, event => {
            const contact = contacts.get(event.pointerId);
            if (contact && contact.target === target) endContact(event.pointerId, reason);
          });
        }
        target.addEventListener('contextmenu', event => event.preventDefault());
      }
      // Wherever a pointer's end lands (its control hidden mid-press, or
      // capture taken by another element), it ends that pointer's contact.
      for (const [type, reason] of [['pointerup', 'up'], ['pointercancel', 'cancel']]) {
        document.addEventListener(type, event => endContact(event.pointerId, reason), true);
      }
      // Keyboard and assistive activation of a native button: one press of
      // its key. The compatibility click after a pointer press is ignored.
      function nativeActivation(btn, key) {
        btn.addEventListener('click', event => {
          event.stopPropagation();
          if (performance.now() - (pointerActivity.get(btn) ?? -Infinity) < POINTER_CLICK_WINDOW) return;
          pressGameplayKey(touchKeys, key);
          releaseGameplayKey(touchKeys, key);
        });
      }

      function makeStick(el, kind) {
        const ring = el.querySelector('.stick-ring');
        const center = el.querySelector('.stick-center');
        const stick = { el, kind, ring, center, last: null };
        stick.vector = event => {
          const box = el.getBoundingClientRect();
          const r = box.width / 2;
          return { x: (event.clientX - box.left - r) / r, y: (event.clientY - box.top - r) / r, r };
        };
        stick.directions = v => {
          const keys = [];
          if (Math.hypot(v.x, v.y) < STICK.dead) return keys;
          const vertical = Math.abs(v.y) >= STICK.vertical && Math.abs(v.x) <= Math.abs(v.y) * STICK.verticalSlope;
          if (kind === 'move') {
            if (Math.abs(v.x) >= STICK.horizontal) {
              keys.push(v.x < 0 ? 'ArrowLeft' : 'ArrowRight');
              if (Math.abs(v.x) < 0.62) keys.push('Walk');
            }
            if (vertical) keys.push(v.y < 0 ? 'ArrowUp' : 'ArrowDown');
          } else if (vertical) keys.push(v.y < 0 ? 'AimUp' : 'AimDown');
          return keys;
        };
        // The ring follows the contact that moved last; the centre stays put.
        stick.sync = () => {
          const mine = [...contacts.values()].filter(c => c.stick === stick);
          const shown = mine.includes(stick.last) ? stick.last : mine.at(-1);
          const v = shown?.v;
          const d = v ? Math.min(1, Math.hypot(v.x, v.y)) : 0;
          const angle = v ? Math.atan2(v.y, v.x) : 0;
          el.style.setProperty('--kx', `${(Math.cos(angle) * d * STICK.travel * (v?.r || 0)).toFixed(1)}px`);
          el.style.setProperty('--ky', `${(Math.sin(angle) * d * STICK.travel * (v?.r || 0)).toFixed(1)}px`);
          el.dataset.ring = String(mine.some(c => c.target === ring));
          el.dataset.center = String(mine.some(c => c.target === center));
          el.dataset.active = String(mine.length > 0);
        };
        // The ring takes one contact at a time; a second finger is ignored.
        ring.addEventListener('pointerdown', event => {
          if ([...contacts.values()].some(c => c.target === ring)) { event.stopPropagation(); if (event.cancelable) event.preventDefault(); return; }
          startContact(event, ring, new Set(), stick);
        }, { passive: false });
        const crouch = center.dataset.action === 'crouch';
        center.addEventListener('pointerdown', event => {
          // The Crouch centre takes one contact at a time, holding no key: a
          // tap toggles, a drag moves like the ring.
          if (crouch && [...contacts.values()].some(c => c.target === center)) { event.stopPropagation(); if (event.cancelable) event.preventDefault(); return; }
          const contact = startContact(event, center, crouch ? new Set() : new Set([center.dataset.key]), stick);
          if (contact && crouch) contact.onTap = () => { if (gameState === 'play') setCrouchLatch(!crouchLatch); };
        }, { passive: false });
        watchContact(ring);
        watchContact(center);
        if (crouch) {
          // Keyboard and assistive activation toggle once; the compatibility
          // click after a touch is ignored (the tap already decided).
          center.addEventListener('click', event => {
            event.stopPropagation();
            if (performance.now() - (pointerActivity.get(center) ?? -Infinity) < POINTER_CLICK_WINDOW) return;
            if (gameState === 'play') setCrouchLatch(!crouchLatch);
          });
          let shown = '';
          syncCrouchToggle = () => {
            const stance = crouchLatch ? 'latched' : stanceBlocked ? 'blocked' : 'standing';
            if (stance === shown) return;
            shown = stance;
            center.setAttribute('aria-pressed', String(crouchLatch));
            center.dataset.stance = stance;
          };
          syncCrouchToggle();
        } else nativeActivation(center, center.dataset.key);
        stick.sync();
        sticks.push(stick);
        return stick;
      }
      makeStick(document.getElementById('stick-move'), 'move');
      makeStick(document.getElementById('stick-aim'), 'aim');

      // The Jump bar: the touch Jump (a buffered Space). With the keyboard's
      // Space held as well it is one held Space, so it never jumps twice.
      const jumpBar = document.getElementById('jump-bar');
      jumpBar.addEventListener('pointerdown', event => {
        const contact = startContact(event, jumpBar, new Set(['Space']));
        if (contact) jumpBar.classList.add('pressed');
      }, { passive: false });
      watchContact(jumpBar);
      for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
        jumpBar.addEventListener(type, () => {
          if (![...contacts.values()].some(c => c.target === jumpBar)) jumpBar.classList.remove('pressed');
        });
      }
      nativeActivation(jumpBar, 'Space');

      // Called on blur, hidden tab, pause and other state changes, rotation
      // and fullscreen changes: every held control lets go.
      clearTouchInputs = () => {
        for (const pointerId of [...contacts.keys()]) endContact(pointerId);
        for (const stick of sticks) { stick.last = null; stick.sync(); }
        jumpBar.classList.remove('pressed');
        for (const pointerId of [...buttonPointers.keys()]) releaseButton(pointerId);
        for (const btn of buttons) btn.classList.remove('pressed');
        touchKeys.clear();
      };
      window.commandoTouch = { contacts, touchKeys };
    }

    // Collections for dynamic entities
    let bullets = [];
    let enemyBullets = [];
    let enemies = [];
    let pickups = [];
    let fallenSprites = [];
    let lastLanding = -Infinity;
    // The highest point of the current fall (world y), for the hard landing.
    let airPeakY = Infinity;
    // Hard: 200 units or more (a jump off a deck, or two decks down). A
    // plain step off one deck (140) is routine here and stays quiet, and
    // thumps keep 1.2 s apart, so a vertical room never chatters.
    const HARD_LANDING = 200, HARD_LANDING_REST = 1200;
    const landLog = [];
    let lastHardLanding = -Infinity;
    function hardLanding(fell) {
      if (elapsedTime - lastHardLanding < HARD_LANDING_REST && elapsedTime >= lastHardLanding) return;
      lastHardLanding = elapsedTime;
      const sounded = playFoley('landHard');
      landLog.push({ fell: Math.round(fell), sounded, t: Math.round(elapsedTime) });
      if (landLog.length > 100) landLog.shift();
      // A little grit at the boots, with particles on and full effects.
      if (!SETTINGS.particles || effectsReduced()) return;
      for (let i = 0; i < 5; i++) {
        const life = 260 + Math.random() * 140, side = i % 2 ? 1 : -1;
        particles.push({ x: player.x + player.width / 2 + side * (4 + Math.random() * 8), y: player.y + player.height - 2, vx: side * (0.5 + Math.random() * 0.7), vy: -0.3 - Math.random() * 0.4,
          drag: 0.92, gravity: 0.012, life, maxLife: life, color: 'rgba(190,180,160,0.8)', kind: 'pickup', size: 1 + Math.random() * 1.2, glow: 0 });
      }
    }
    let playerDownAt = 0;
    let playerShot = null;
    // Visual feedback lists for combat readability and impact.
    let floatingTexts = [];
    let shotFlashes = [];
    let screenShakeTimer = 0;
    let screenShakeStrength = 0;
    let cameraShakeX = 0;
    let cameraShakeY = 0;
    let damageOverlayTimer = 0;
    // Particle effects list. Each particle has x, y, vx, vy, life, maxLife
    // and a color string. Particles are spawned when enemies are destroyed
    // to create a simple explosion effect.
    let particles = [];
    const FIRST_ATTACK_GRACE = 850;
    // Combat tuning (see tests/README.md, "Combat and economy tuning").
    // Ranged and close threats ask for different answers: close ones are
    // dodged or punished after a whiff, ranged ones are broken by leaving
    // their lane or line of sight. Every attack starts only in sight, in the
    // camera view, past spawn grace and under the threat cap, and checks
    // again when it resolves.
    //   windup     telegraph before the attack resolves (ms)
    //   recovery   cooldown after an attack (ms)
    const RANGED = {
      // Sentry: holds its lane, braces visibly (longer windup), fires one
      // bolt, then stands down for `hold` before moving again.
      // Armoured and heavy: frontal plating (`armor.front`), closed tighter
      // while it braces (`armor.brace`); after each bolt it vents for
      // `armor.ventMs` (the glowing window: hits land at `armor.vent`). Hits
      // from behind skip the plating; grenades always do. It isn't knocked
      // back, and it presses in: each bolt shortens its range by
      // `pressure.step`, down to `pressure.min`.
      robot: { windup: 560, speed: 4.1, damage: 8, recovery: 1900, hold: 520, laneBand: 70,
        armor: { front: 0.5, brace: 0.35, vent: 1.5, ventMs: 1100 }, pressure: { step: 40, min: 130 } },
      // Ravel Scout: a brief two-bolt volley (the same total damage as its
      // old single bolt) from a fair lane, never point-blank (`minRange`),
      // then repositions for `reposition` ms before it can volley again.
      alien: { windup: 300, speed: 5.1, damage: 6, volley: 2, volleyGap: 200, recovery: 2200, minRange: 90, reposition: 700 }
    };
    const CLOSE_ATTACK = {
      // Breach Infantry: a committed short rush (locked direction, faster
      // over a longer strike); a whiff leaves it rooted for `whiff` ms.
      zombie: { windup: 320, range: 72, rush: 3.6, strike: 320, recovery: 780, whiff: 720 },
      // Phase Echo: a slower approach in close and a longer feint windup;
      // after every strike, hit or miss, it backs off for `retreat` ms.
      ghost: { windup: 440, range: 50, rush: 1.55, strike: 200, recovery: 920, retreat: 950, approach: 0.6 }
    };
    // At most this many high-threat attacks (a windup, strike, volley or
    // expansion special) run at once; others wait for a free slot.
    const THREAT_CAP = { easy: 1, normal: 2, hard: 3 };
    let threatCount = 0;
    function countThreats() {
      let n = 0;
      for (const e of enemies) {
        if (e.special || e.queuedShot || e.volleyLeft > 0 || e.windupTimer > 0 || (CLOSE_ATTACK[e.type] && e.attackTimer > 115)) n++;
      }
      return n;
    }
    const threatFree = () => threatCount < (THREAT_CAP[SETTINGS.difficulty] || THREAT_CAP.normal);
    let spawnCooldown = 0;
    let openingEnemyPending = true;
    // Game state machine.  Additional states include:
    // 'start'  – initial start menu shown on page load
    // 'play'   – active gameplay
    // 'shop'   – purchase menu
    // 'menu'   – pause menu invoked with Escape
    // 'settings' – game settings menu
    // 'gameover' – player has died
    let gameState = 'profiles';
    // Selection indices for various menus
    let menuSelection = 0;        // for shop menu (weapon list)
    let mainMenuSelection = 0;    // for pause menu options
    let startMenuSelection = 0;   // for initial start menu
    let settingsSelection = 0;
    let shopNotice = '';

    // Track the previous state when entering the settings menu so
    // Escaping settings returns the player to the correct screen
    let prevSettingsState = 'start';

    // World solids and ladders come from the station layout: deck slabs,
    // catwalks, bulkheads and cover. The opening corridor is authored and
    // later rooms vary with a reproducible seed (?seed=N in the page URL
    // repeats a layout). Everything is rebuilt on restart.
    let obstacles = [];
    let ladders = [];
    let layout = null;
    let levelSeed = 0;
    const urlSeed = Number.parseInt(new URLSearchParams(location.search).get('seed'), 10);

    // Stage seeds derive from a base seed and the stage's stable id, so the
    // route order never changes a layout. The station uses the base seed
    // itself, so ?seed=N repeats the same station as before.
    let runSeed = 0;
    let stageIndex = 0;
    let stageBanner = null;
    let runComplete = false;
    let decorations = [];
    const EXIT_WIDTH = 46;
    // 'campaign', 'quickplay' or 'firefight'. Quickplay and FIREFIGHT never
    // read or write campaign data.
    let playMode = 'campaign';
    const awards = SpaceAchievements;
    let awardTimer = null;
    let awardQueue = new Map();
    function flushAwards() {
      clearTimeout(awardTimer);
      awardTimer = null;
      if (activeProfile) profiles.flush();
    }
    window.addEventListener('pagehide', () => { if (awardTimer !== null) flushAwards(); });

    function recordAwards(deltas = {}, commit = false) {
      const record = activeProfile?.awards;
      if (!record) return;
      awards.add(record, deltas);
      const totals = awards.metrics(record, campaign, firefightBests);
      const today = new Date();
      const date = [today.getFullYear(), String(today.getMonth() + 1).padStart(2, '0'), String(today.getDate()).padStart(2, '0')].join('-');
      const changes = awards.grant(record, totals, date);
      for (const { id, tier } of changes) awardQueue.set(id, tier);
      if (commit || changes.length) flushAwards();
      else if (awardTimer === null) awardTimer = setTimeout(flushAwards, 450);
    }

    function trackCampaignDifficulty() {
      if (!activeProfile?.awards || playMode !== 'campaign' || !sessionEntry) return;
      const record = activeProfile.awards;
      const run = record.campaignRun;
      const difficulty = record.missionDifficulty;
      const rank = awards.rank(SETTINGS.difficulty);
      let changed = false;
      if (run?.expected === sessionEntry.stage && (rank < run.low || rank > run.high)) {
        run.low = Math.min(run.low, rank);
        run.high = Math.max(run.high, rank);
        changed = true;
      }
      if (difficulty?.stage === sessionEntry.stage && rank < difficulty.low) {
        difficulty.low = rank;
        changed = true;
      }
      if (changed) flushAwards();
    }

    function recordCampaignClear(id, next) {
      const record = activeProfile?.awards;
      if (!record) return {};
      const index = awards.stageIds.indexOf(id);
      const delta = { [String(11 + index)]: 1 };
      if (index >= 0 && RARE_WEAPONS.includes(player.weapon)) delta[String(91 + index)] = 1;
      if (record.missionDifficulty?.stage === id && record.missionDifficulty.low === 2) {
        delta['17'] = 1;
        if (!record.hardClears.includes(id)) record.hardClears.push(id);
      }
      record.missionDifficulty = null;
      const run = record.campaignRun;
      if (run?.expected === id) {
        if (next) run.expected = next.id;
        else {
          delta['15'] = 1;
          if (run.low >= 1) delta['16'] = 1;
          if (run.low === run.high) delta['18'] = 1;
          if (run.low === 2) delta['20'] = 1;
          record.campaignRun = null;
        }
      }
      return delta;
    }

    let campaign = loadCampaign();
    // How the current stage was entered, for Retry: { stage, seed, loadout, elapsed }.
    let sessionEntry = null;
    // End screen: 'dead', 'cleared', 'complete' or 'quickplay', with its actions.
    let endKind = null;
    let endOptions = [];
    let endSelection = 0;
    // One action per end screen: a second tap or a held key can't run a
    // retry twice. On a death screen, presses in the first moments after
    // going down (a thumb still mashing Fire) are ignored.
    let endActed = false;
    const END_ARM_MS = 280;
    let mapRow = 0;
    let mapPick = 0;
    // FIREFIGHT setup (title → FIREFIGHT): the destination, the game type and
    // the selected row; kept for the session, so a run returns to the same
    // choices. `ffOrigin` is where the run was launched from (its results and
    // pause menu go back there).
    const ffSetup = { dest: null, type: 'survival', row: 0 };
    let ffOrigin = 'map';
    // Campaign story: placement, the running attempt and the open scene.
    let storyPlan = null;
    let story = null;
    let scene = null;
    let endReason = '';
    let leaving = false;
    let windowFocused = true;

    function stageSeed(id, base) {
      if (id === 'station') return base >>> 0;
      let hash = 0x811c9dc5;
      for (const char of id) hash = Math.imul(hash ^ char.charCodeAt(0), 0x01000193);
      return (base ^ hash) >>> 0;
    }

    function freshSeed(id) {
      const base = Number.isFinite(urlSeed) ? urlSeed >>> 0 : (Math.random() * 2 ** 32) >>> 0;
      return stageSeed(id, base);
    }

    function defaultLoadout() {
      return { health: 100, gold: 0, weapon: 'pistol', owned: ['pistol'],
        clip: { pistol: WEAPONS.pistol.magazine, rifle: 0, shotgun: 0, laser: 0 },
        reserve: { pistol: WEAPONS.pistol.magazine * 2, rifle: 0, shotgun: 0, laser: 0 }, grenades: GRENADE_START };
    }

    let shopFrom = 'play';
    let loadoutFrom = 'start';
    let inventorySignature = '';
    let inventorySaveAt = 0;

    // Only inventory is shared. World state and health still come from the
    // mission checkpoint (or the arena's entry health).
    function inventoryOf(loadout) {
      const clean = sanitizeLoadout(loadout);
      if (!clean) return null;
      delete clean.health;
      return clean;
    }

    function storedInventory() {
      return inventoryOf(activeProfile?.loadout || campaign.entry?.checkpoint?.loadout || campaign.entry?.loadout);
    }

    function sharedKit(fallback, health = fallback.health) {
      return { ...fallback, ...storedInventory(), health };
    }

    function persistInventory(fromTitle = false) {
      if (!activeProfile || (!fromTitle && (!sessionEntry || playMode === 'quickplay'))) return;
      const inventory = inventoryOf(captureLoadout());
      const signature = JSON.stringify(inventory);
      if (signature === inventorySignature) return;
      inventorySignature = signature;
      activeProfile.loadout = inventory;
      profiles.flush();
    }

    function requisitionLock(key) {
      const gate = WEAPONS[key]?.gate;
      return gate && campaign.cleared.length < gate ? `Clear ${STAGES[gate - 1].name} to requisition` : '';
    }

    function captureLoadout() {
      return sanitizeLoadout({
        health: Math.max(1, Math.min(100, Math.ceil(player.health))), gold: player.gold, weapon: player.weapon,
        owned: WEAPON_KEYS.filter(key => player.ownedWeapons[key]),
        clip: { ...player.ammoInClip }, reserve: { ...player.reserveAmmo }, grenades: player.grenades, equipment: player.equipment, shield: player.shield
      });
    }

    function applyLoadout(loadout) {
      const l = sanitizeLoadout(loadout) || defaultLoadout();
      player.health = l.health;
      player.gold = l.gold;
      player.weapon = l.weapon;
      player.ownedWeapons = Object.fromEntries(WEAPON_KEYS.map(key => [key, l.owned.includes(key)]));
      player.ammoInClip = { ...emptyAmmo(), ...l.clip };
      player.reserveAmmo = { ...emptyAmmo(), ...l.reserve };
      player.grenades = l.grenades;
      player.equipment = l.equipment || {};
      player.shield = l.shield || null;
    }

    // Begin a stage in either mode from a known seed and loadout. Campaign
    // entries are saved so Continue and Retry restore exactly this start.
    // A checkpoint resumes the same seed mid-stage with its own loadout.
    // A retry continues the stage theme; any other entry starts it fresh.
    function startStage(mode, id, seed, loadout, elapsed = 0, checkpoint = null, retry = false) {
      if (!retry) musicEntry.stage++;
      resetRunState();
      playMode = mode;
      ffMapId = mode === 'firefight' ? id : null;
      applyLoadout(loadout);
      sessionEntry = { stage: id, seed, loadout: captureLoadout(), elapsed, checkpoint: mode === 'campaign' ? checkpoint || null : null };
      if (sessionEntry.checkpoint) applyLoadout(checkpoint.loadout);
      inventorySignature = JSON.stringify(inventoryOf(captureLoadout()));
      inventorySaveAt = 0;
      elapsedTime = sessionEntry.checkpoint ? checkpoint.elapsed : elapsed;
      if (mode === 'campaign') {
        const record = activeProfile?.awards;
        if (record) {
          const rank = awards.rank(SETTINGS.difficulty);
          if (id === 'station' && !campaign.entry && !retry) {
            record.campaignRun = { id: crypto.randomUUID?.() || String(Date.now()), expected: id, low: rank, high: rank };
          }
          if (record.missionDifficulty?.stage !== id) record.missionDifficulty = { stage: id, low: checkpoint ? 0 : rank };
        }
        campaign.entry = sessionEntry;
        saveCampaign(campaign);
      }
      enterStage(stageOrder(ffMapId ? FF.legacyStage(id) : id), seed);
      // A retry is the same stage: no title card over the first moments of play.
      if (retry) stageBanner = null;
      // A checkpoint from another layout version (or from before the
      // authored mission) is kept only if its objective state, anchor and
      // position still hold here; otherwise the mission resumes from its
      // entry with the checkpoint's loadout and every earlier clear.
      if (sessionEntry.checkpoint && !checkpointFits(sessionEntry.checkpoint)) {
        const loadout = sessionEntry.checkpoint.loadout;
        sessionEntry = { ...sessionEntry, loadout, checkpoint: null };
        campaign.entry = sessionEntry;
        saveCampaign(campaign);
        applyLoadout(loadout);
        elapsedTime = sessionEntry.elapsed;
        checkpointReset = true;
      }
      // A fresh campaign entry plays the stage's film first; the opening
      // (its scene, if any) runs once the film ends, is skipped or fails.
      const withFilm = Boolean(mode === 'campaign' && !sessionEntry.checkpoint && !checkpointReset && !retry && STORY.FILMS?.[id]?.src);
      // A retry or restart has already seen the opening: it isn't replayed.
      setupStory(sessionEntry.checkpoint, withFilm, retry);
      if (checkpointReset && story) {
        checkpointReset = false;
        // A system notice, not a line: it goes to the status lane.
        showStatus('resume', STORY.STAGES[STAGES[stageIndex].id].layoutChanged || 'This stage’s layout changed since this save. Resuming from the stage entry.', { ms: 7000 });
      }
      if (withFilm) openFilm(id, () => openStageOpening());
    }

    let checkpointReset = false;
    function checkpointFits(cp) {
      // On the generated fallback a checkpoint holds only at an anchor it places (not a mission mark).
      if (!layout.authored || !storyPlan) return !storyPlan || Boolean(storyPlan.anchors[cp.at]);
      if (cp.layout === `${layout.mission}@${layout.version}`) return true;
      const data = STORY.STAGES[STAGES[stageIndex].id];
      const anchor = storyPlan.anchors[cp.at] || layout.anchors?.[cp.at];
      // Objective state: the anchor exists here and belongs to a finished
      // step, or it is a checkpoint mark whose trigger had fired.
      const stepMark = data.steps.slice(0, cp.step).some(st => (st.anchors || [st.anchor]).includes(cp.at));
      const triggerMark = data.triggers.some(t => t.checkpoint === cp.at && cp.fired.includes(t.id));
      if (!anchor || !(stepMark || triggerMark)) return false;
      // Position: the anchor stands on a surface, clear of every solid and of the doors still shut at that point.
      const surface = window.SpaceStation.surfaceUnder(layout.surfaces, anchor.x, 32, anchor.y);
      const shut = storyPlan.doors.filter(d => !d.until.every(id => cp.done.includes(id))).map(d => d.solid);
      const body = { x: anchor.x, y: anchor.y - 32, width: 32, height: 32 };
      return Boolean(surface) && ![...layout.solids, ...shut].some(o => rectIntersect(body, o));
    }

    // ---- A stage starts once its art and audio are in (preload.js puts that
    // stage first in its queue). Until then the Star Map says so, with real
    // progress; a file that failed after its retries doesn't hold the start
    // (the game's fallbacks cover it). One request at a time.
    let preparing = null;
    function prepareStage(id, go, name = stageById(id)?.name || id, decode) {
      const P = window.commandoPreload;
      if (preparing) return;
      if (!decode && (!P || !id || P.ready(id))) { go(); return; }
      const request = preparing = { id, name, from: gameState, profile: activeProfile };
      syncMenu();
      (async () => {
        if (P && !P.ready(id)) await P.ensure(id);
        if (decode) await decode();
      })().finally(() => {
        if (preparing !== request) return;
        preparing = null;
        if (gameState === request.from && activeProfile === request.profile) go(); else syncMenu();
      });
    }
    function preparingText() {
      if (!preparing) return '';
      const g = window.commandoPreload?.status().groups[preparing.id];
      return `Preparing ${preparing.name} · ${Math.floor((g?.progress || 0) * 100)}%`;
    }
    document.addEventListener('commando-preload', () => { if (preparing && (gameState === 'map' || gameState === 'ffsetup' || gameState === 'gameover')) syncMenu(); });

    function continueCampaign() {
      const entry = campaign.entry;
      if (entry) {
        const checkpoint = entry.checkpoint && { ...entry.checkpoint, loadout: sharedKit(entry.checkpoint.loadout) };
        startStage('campaign', entry.stage, entry.seed, sharedKit(entry.loadout), entry.elapsed || 0, checkpoint);
      } else startStage('campaign', 'station', freshSeed('station'), sharedKit(defaultLoadout()));
    }

    // Retry stage starts over from the stage entry: objectives, timer, doors
    // and one-shot triggers all reset, and any checkpoint is dropped.
    function retryStage() {
      const entry = sessionEntry || { stage: 'station', seed: freshSeed('station'), loadout: defaultLoadout(), elapsed: 0 };
      startStage(playMode, entry.stage, entry.seed, retryKit(entry.loadout), entry.elapsed, null, Boolean(sessionEntry));
    }

    function retryCheckpoint() {
      const entry = sessionEntry;
      if (!entry?.checkpoint) { retryStage(); return; }
      const checkpoint = { ...entry.checkpoint, loadout: retryKit(entry.checkpoint.loadout) };
      startStage(playMode, entry.stage, entry.seed, retryKit(entry.loadout), entry.elapsed, checkpoint, true);
    }

    function retryKit(fallback) {
      if (playMode === 'quickplay') return fallback;
      const kit = sharedKit(fallback);
      if (!kit.grenades && kit.owned.every(key => !kit.clip[key] && !kit.reserve[key])) {
        kit.reserve = { ...kit.reserve, pistol: 6 };
      }
      return kit;
    }

    // FIREFIGHT: a destination is open only once its campaign stage is
    // cleared (unlocked is not enough). Each run starts from the
    // destination's own kit on a seeded arena.
    const FF = window.SpaceFirefight;
    const ffMaps = [...STAGES, ...Object.entries(FF?.CUSTOM_MAPS || {}).map(([id, map]) => ({ id, ...map }))];
    const ffMapById = id => ffMaps.find(map => map.id === id);
    let ffMapId = null;
    const customArenaMap = () => playMode === 'firefight' ? FF.CUSTOM_MAPS[ffMapId] : null;
    function firefightOpen(id) { return Boolean(FF) && (Boolean(FF.CUSTOM_MAPS[id]) || campaign.cleared.includes(id)); }
    const arenaArt = {};
    let arenaBed = null;
    function stopArenaBed() {
      if (!arenaBed) return;
      window.combatAudio?.setBed(null);
      arenaBed = null;
    }
    function syncArenaBed() {
      const map = customArenaMap();
      if (!map || gameState !== 'play' || document.hidden || !SETTINGS.sfx || !SETTINGS.sfxLevel) {
        stopArenaBed();
        return;
      }
      const room = layout.rooms.find(r => player.x + player.width / 2 < r.x1) || layout.rooms.at(-1);
      const kind = map.rooms.find(r => r.id === room.id)?.bed;
      if (arenaBed !== kind || window.combatAudio?.bed() !== kind) {
        arenaBed = window.combatAudio?.setBed(kind);
      }
    }
    function arenaSignal() {
      const cue = customArenaMap()?.cue;
      if (cue) playFoley(cue);
    }
    function warmArena(id) {
      if (arenaArt[id]) return arenaArt[id].ready;
      const art = arenaArt[id] = { images: {} };
      const names = FF.mapAssets(id).filter(name => name !== 'preview');
      art.ready = Promise.allSettled([
        warmExpansionArt(FF.legacyStage(id)),
        ...names.map(name => {
          const { image, ready } = loadSpriteImage(versioned(FF.mapPath(id, name)));
          return ready.then(() => { art.images[name] = image; });
        })
      ]);
      return art.ready;
    }
    // The game type of the run being started (Survival Waves from the Star Map).
    let ffType = 'survival';
    function startFirefight(id, seed = freshSeed(id), type = 'survival') {
      if (!firefightOpen(id)) return;
      ffType = FF.TYPES?.includes(type) ? type : 'survival';
      const stock = storedInventory();
      const fallback = FF.KITS[id];
      let kit = sharedKit(fallback);
      if (stock && !kit.grenades && kit.owned.every(key => !kit.clip[key] && !kit.reserve[key])) {
        kit = { ...kit, reserve: { ...kit.reserve, pistol: 6 } };
      }
      startStage('firefight', id, seed >>> 0, kit);
      if (activeProfile && !stock) {
        activeProfile.loadout = inventoryOf(captureLoadout());
        profiles.flush();
      }
    }
    // Retry Same Map: the same destination, type and seed. New Map: the same type, a new seed.
    function retrySameMap() { startFirefight(ff.stage, ff.seed, ff.type); }

    // ---- FIREFIGHT setup: title → FIREFIGHT. Pick a destination (its arena
    // opens once that stage is cleared in the campaign, as on the Star Map),
    // see a representative preview made from the destination's shipped art,
    // pick a game type and Start. Survival Waves is the current mode; the
    // other two are listed for the next pass and can't be started yet.
    const FF_TYPES = [
      { name: 'Survival Waves', id: 'survival', ready: true,
        text: () => `Hold a seeded arena through ${FF?.WAVE_COUNT || 5} waves drawn from the destination's own hostiles. Recovery points refill between waves.` },
      { name: 'Capture the Flag', id: 'ctf', ready: true,
        text: () => `Take the hostile flag from their base and carry it to yours while your own flag is home. Raiders try the same with yours. First to ${FF_RULES.ctf?.CAPTURES ?? 3} captures, or ahead when ${Math.round((FF_RULES.ctf?.TIME_MS ?? 300000) / 60000)} minutes are up.` },
      { name: 'Infiltrate and Destroy', id: 'infiltrate', ready: true,
        text: () => `Disable ${FF_RULES.infiltrate?.TARGETS ?? 3} guarded terminals in order with Use, then reach extraction within ${Math.round((FF_RULES.infiltrate?.TIME_MS ?? 360000) / 60000)} minutes. A hit or leaving the terminal interrupts a disable.` }
    ];
    const FF_ROW = { types: ffMaps.length, start: ffMaps.length + FF_TYPES.length, back: ffMaps.length + FF_TYPES.length + 1 };
    // Preview art per destination, bottom layer first: the Station's parallax
    // plates stacked, the planets' level backdrops. (All shipped runtime art.)
    const FF_PREVIEW = {
      station: ['assets/station/distant.webp', 'assets/station/middle.webp', 'assets/station/near.webp', 'assets/station/terrain.webp'],
      jungle: ['assets/environments/jungle-planet/background.webp'],
      cyber: ['assets/environments/cyberpunk-city/background.webp'],
      desert: ['assets/environments/desert-temple-ruins/background.webp']
    };
    const ffTypeById = id => FF_TYPES.find(t => t.id === id) || FF_TYPES[0];
    function firefightLockText(stage) { return `Clear ${stage.name} in the campaign to open its arena.`; }
    // Why Start can't run, or '' when it can.
    function firefightBlock() {
      const stage = ffMapById(ffSetup.dest), type = ffTypeById(ffSetup.type);
      if (!FF) return 'FIREFIGHT is unavailable in this build';
      if (!firefightOpen(stage.id)) return 'Locked';
      if (!type.ready) return 'Coming in the next pass';
      return '';
    }
    function openFirefightSetup(fromRun = false) {
      resetGameplayInput();
      stopStorySfx();
      if (!ffSetup.dest || !ffMapById(ffSetup.dest)) {
        // The furthest destination already open, else the first.
        const open = STAGES.filter(stage => firefightOpen(stage.id));
        ffSetup.dest = (open.at(-1) || ffMaps.find(map => map.stage) || STAGES[0]).id;
      }
      // Back from a run: on Start; from the title: on the destination.
      ffSetup.row = fromRun ? FF_ROW.start : ffMaps.findIndex(map => map.id === ffSetup.dest);
      gameState = 'ffsetup';
    }
    function leaveFirefightSetup() {
      gameState = 'start';
      startMenuSelection = START_OPTIONS.indexOf('FIREFIGHT');
    }
    function launchFirefightSetup() {
      const id = ffSetup.dest;
      if (firefightBlock()) { uiCue('denied'); return; }
      uiCue('confirm');
      const type = ffSetup.type;
      prepareStage(id, () => {
        if (ffSetup.dest !== id || ffSetup.type !== type) { syncMenu(); return; }
        ffOrigin = 'setup';
        startFirefight(id, freshSeed(id), type);
      },
        ffMapById(id).name, FF.CUSTOM_MAPS[id] ? () => warmArena(id) : undefined);
    }
    function newFirefightMap() {
      const id = ff.stage;
      let seed = freshSeed(id);
      if (seed === ff.seed) seed = (seed + 0x9E3779B9) >>> 0;
      startFirefight(id, seed, ff.type);
    }

    function startQuickplay(id) {
      const stage = stageById(id);
      if (!stage || !campaign.unlocked.includes(id)) return;
      startStage('quickplay', id, freshSeed(id), stage.quickplay);
    }

    // Credits: after Mission complete the credits track carries on; from the
    // title it starts fresh.
    let creditsFrom = 'start';
    // Credits are fixed pages (see setupViews): nothing scrolls, by hand or on its own.
    function openCredits(from) {
      if (from !== 'complete') musicEntry.credits++;
      creditsFrom = from;
      resetGameplayInput();
      gameState = 'credits';
    }

    // Leaving returns where Credits was opened: the Mission complete summary
    // (whose credits track carries on) or the title.
    function leaveCredits() {
      if (creditsFrom === 'complete') { gameState = 'gameover'; endSelection = Math.max(0, endOptions.length - 1); }
      else { gameState = 'start'; startMenuSelection = START_OPTIONS.indexOf('Credits'); }
    }

    function returnToMainMenu() {
      closeCaption();
      resetGameplayInput();
      stopStorySfx();
      gameState = 'start';
      startMenuSelection = 0;
    }

    function openPauseShop() {
      shopFrom = gameState;
      shopNotice = '';
      menuSelection = Math.max(0, SHOP_ITEMS.findIndex(item => item.type === 'weapon' && item.key === player.weapon));
      gameState = 'shop';
    }

    function pauseActions() {
      const firefightSetup = playMode === 'firefight' && ffOrigin === 'setup';
      return [
        ['Resume', () => { gameState = 'play'; }],
        ['Shop', openPauseShop],
        ['Settings', () => {
          prevSettingsState = 'menu';
          settingsSelection = 0;
          gameState = 'settings';
        }],
        [playMode === 'firefight' ? 'Retry same map' : 'Retry stage', retryStage],
        ...(activeProfile ? [['Service Record', () => openServiceRecord('menu')], ['Loadout', () => openLoadout('menu')]] : []),
        ['Return to Main Menu', returnToMainMenu],
        ['End Mission', () => {
          closeCaption();
          if (firefightSetup) openFirefightSetup(true);
          else openStarMap();
        }]
      ];
    }

    function openStarMap() {
      resetGameplayInput();
      stopStorySfx();
      gameState = 'map';
      mapPick = Math.max(0, stageOrder(campaign.entry?.stage || campaign.unlocked.at(-1)));
      mapRow = STAGES.length; // Campaign Continue
    }

    // End screens list their actions; Enter runs the selected one.
    function showEnd(kind) {
      persistInventory();
      endKind = kind;
      setCrouchLatch(false);
      endSelection = 0;
      endActed = false;
      const next = STAGES[stageIndex + 1];
      const checkpoint = playMode === 'campaign' && sessionEntry?.checkpoint;
      endOptions = {
        // Retry checkpoint is the primary, focused action; Restart and Back stay one step away.
        dead: playMode !== 'campaign' ? [['Retry stage', retryStage], ['Star map', openStarMap]]
          : checkpoint ? [['Retry checkpoint', retryCheckpoint], ['Restart mission', retryStage], ['Back', openStarMap]]
          : [['Restart mission', retryStage], ['Back', openStarMap]],
        quickplay: [['Retry stage', retryStage], ['Star map', openStarMap]],
        firefight: [['Retry same map', retrySameMap], ['New map', newFirefightMap], ffOrigin === 'setup' ? ['FIREFIGHT setup', () => openFirefightSetup(true)] : ['Return to Star Map', openStarMap]],
        cleared: [[`Continue to ${next?.name}`, () => prepareStage(next?.id, continueCampaign)], ['Star map', openStarMap]],
        complete: [['Credits', () => openCredits('complete')], ['Star map', openStarMap]]
      }[kind];
      // Each clear screen is a new entry for its cue; a completion starts the credits.
      if (kind === 'cleared') musicEntry.end++;
      if (kind === 'complete') musicEntry.credits++;
      runComplete = kind === 'complete';
      if (kind !== 'dead') endReason = '';
      closeCaption();
      clearStatus();
      stopStorySfx();
      const endData = playMode === 'campaign' ? STORY.STAGES[STAGES[stageIndex].id] : null;
      if (kind === 'cleared' && endData?.clearSfx) storySfx(endData.clearSfx);
      gameState = 'gameover';
      playerDownAt = performance.now();
      resetGameplayInput();
    }

    function generateEnvironment() {
      const stage = STAGES[stageIndex];
      if (playMode === 'firefight') { buildArena(stage); return; }
      const data = playMode === 'campaign' ? STORY.STAGES[stage.id] : null;
      const mission = data?.mission && window.SpaceMissions?.[data.mission];
      if (mission) {
        try { buildMission(stage, data, mission); return; } catch (error) {
          // Bad mission data at runtime: the stage still plays, on the
          // established procedural path, from its entry.
          console.warn(`SPACE COMMANDO: mission ${data.mission} could not be built (${error.message}); using the generated stage.`);
          layoutFallback = data.mission;
        }
      }
      buildGenerated(stage, data);
    }

    // The hand-authored campaign mission (Quickplay keeps the generated
    // path). Every required story anchor must be placed by name, or this
    // throws rather than moving the story anywhere else.
    let layoutFallback = null;
    function buildMission(stage, data, mission) {
      {
        const config = { worldWidth: DEFAULT_WORLD_WIDTH, worldHeight, deckY: DECK_Y, movement: MOVEMENT, body: { width: 32, height: 32 } };
        layout = window.SpaceStation.buildAuthored(mission, config);
        worldWidth = layout.world.width;
        physicsWorld.width = worldWidth;
        obstacles = layout.solids;
        ladders = layout.ladders;
        // Set dressing is the rooms' own `decor` (missions.js): placed by hand,
        // the same on every retry. The seeded props stay with Quickplay and FIREFIGHT.
        decorations = [];
        const plan = window.SpaceStation.placeNamed(layout, config, { anchors: data.anchors, doors: data.doors, phases: storyPhases(data) });
        const missing = Object.keys(data.anchors).filter(id => !data.anchors[id].optional && !plan.anchors[id]);
        if (missing.length) throw new Error(`required anchors not in the mission: ${missing.join(', ')}`);
        storyPlan = plan;
        obstacles = [...layout.solids, ...storyPlan.doors.map(door => door.solid)];
      }
    }

    // A FIREFIGHT arena: the seed's arena, a bounded retry or the
    // destination's known-safe arena (see firefight.js).
    function buildArena(stage) {
      const config = { worldWidth: DEFAULT_WORLD_WIDTH, worldHeight, deckY: DECK_Y, movement: MOVEMENT, body: { width: 32, height: 32 } };
      const built = FF.build(ffMapId, levelSeed, window.SpaceStation, config, ffType);
      layout = built.layout;
      layout.arena = built;
      worldWidth = layout.world.width;
      physicsWorld.width = worldWidth;
      obstacles = layout.solids;
      ladders = layout.ladders;
      storyPlan = null;
      decorations = !customArenaMap() && stage.env && !built.mission.rooms.some(room => room.sourceRoom) ? placeDecorations(stage.env).filter(d => !d.floor || !layout.solids.some(o => o.role === 'cover' && d.x + d.w > o.x - 60 && d.x < o.x + o.width + 60)).map(d => ({ ...d, dim: true })) : [];
    }

    function buildGenerated(stage, data) {
      worldWidth = DEFAULT_WORLD_WIDTH;
      physicsWorld.width = worldWidth;
      layout = window.SpaceStation.build({
        seed: levelSeed, stage: stage.id, coverAspect: stage.env ? ENV_ART[stage.env].coverAspect : null,
        worldWidth, worldHeight, deckY: DECK_Y,
        movement: MOVEMENT, body: { width: 32, height: 32 }
      });
      obstacles = layout.solids;
      ladders = layout.ladders;
      decorations = stage.env ? placeDecorations(stage.env) : [];
      // Story anchors and doors exist only in the campaign.
      storyPlan = data ? window.SpaceStation.placeStory(layout, {
        worldWidth, worldHeight, deckY: DECK_Y, movement: MOVEMENT, body: { width: 32, height: 32 }
      }, { anchors: data.anchors, doors: data.doors, phases: storyPhases(data) }) : null;
      if (storyPlan) obstacles = [...layout.solids, ...storyPlan.doors.map(door => door.solid)];
    }

    // Non-solid props: floor pieces on walkable decks and hanging pieces
    // under slabs and catwalks, kept clear of ladders, cover and the exit.
    function placeDecorations(env) {
      const art = ENV_ART[env];
      const rng = window.SpaceStation.mulberry32(levelSeed ^ 0x5bd1e995);
      const list = [];
      const nearLadder = x => ladders.some(l => x > l.x - 48 && x < l.x + l.width + 48);
      const nearCover = (x, w) => obstacles.some(o => o.role === 'cover' && x + w > o.x - 8 && x < o.x + o.width + 8);
      for (const surface of layout.dropSurfaces) {
        for (let x = surface.x0 + 40 + rng() * 120; x < surface.x1 - 60; x += 220 + rng() * 260) {
          const decor = art.floorDecor[Math.floor(rng() * art.floorDecor.length)];
          const w = decor.height * decor.box[2] / decor.box[3];
          if (nearLadder(x + w / 2) || nearCover(x, w) || x > worldWidth - 160 || (surface.y === groundY && x < 240)) continue;
          list.push({ decor, x, y: surface.y - decor.height, w, h: decor.height, flip: rng() < 0.5, floor: true });
        }
      }
      for (const ob of obstacles) {
        if (!['slab', 'catwalk', 'terrace'].includes(ob.type) || ob.y >= groundY) continue;
        for (let x = ob.x + 30 + rng() * 80; x < ob.x + ob.width - 50; x += 260 + rng() * 260) {
          const decor = art.hangDecor[Math.floor(rng() * art.hangDecor.length)];
          const w = decor.height * decor.box[2] / decor.box[3];
          if (nearLadder(x + w / 2)) continue;
          list.push({ decor, x, y: ob.y + ob.height, w, h: decor.height, flip: rng() < 0.5 });
        }
      }
      return list;
    }

    // Enter a stage: build it, clear stage-local threats and effects, and
    // place the player at the start. Health, gold, weapons, ammo and
    // difficulty carry over.
    function enterStage(index, seed = stageSeed(STAGES[index].id, runSeed)) {
      airJumpsLeft = MOVEMENT.airJumps;
      groundJumpAt = airJumpAt = crouchAt = -Infinity;
      gaitDistance = 0;
      airJumpFx = [];
      groupLastAttack.clear();
      // Its art jumps the queue (a no-op once requested).
      warmStageArt(STAGES[index].id);
      stageIndex = index;
      levelSeed = seed >>> 0;
      bullets = [];
      enemyBullets = [];
      // Active throws and blasts never carry into another stage or attempt.
      grenades = [];
      blasts = [];
      resetEquipment();
      enemies = [];
      pickups = [];
      floatingTexts = [];
      shotFlashes = [];
      particles = [];
      fallenSprites = [];
      beams = [];
      slashes = [];
      damageOverlayTimer = 0;
      // A new attempt starts with no damage context: no markers, no last or fatal hit.
      clearHits();
      // Nor a door hiss or a lull held over from the last attempt's clock.
      lastDoorAt = -Infinity;
      lullUntil = -Infinity;
      hudGains.health = hudGains.gold = hudGains.ammo = null;
      activeQuotaHint = null;
      lockoutHint = null;
      // The opening zombie belongs to the station, wherever it sits in the route.
      const opening = STAGES[index].id === 'station';
      openingEnemyPending = opening;
      spawnCooldown = opening ? 900 : 1800;
      player.x = 100;
      player.height = player.baseHeight;
      player.y = groundY - player.height;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;
      player.facing = 1;
      player.ladder = null;
      player.isClimbing = false;
      player.isDucking = false;
      player.invulnTimer = 0;
      player.hitFlashTimer = 0;
      lastLanding = -Infinity;
      airPeakY = Infinity;
      resetGameplayInput();
      setCrouchLatch(false);
      story = null;
      encounterState = {};
      generateEnvironment();
      if (layout.authored) {
        const start = layout.arena ? layout.arena.mission.start : window.SpaceMissions[layout.mission].start;
        player.x = start.x;
        player.y = start.y - player.height;
        placeSupplies();
      }
      snapCamera();
      stageBanner = { text: playMode === 'quickplay' ? `Quickplay · ${STAGES[index].name}` : playMode === 'firefight' ? `FIREFIGHT · ${ffMapById(ffMapId).name}` : `Stage ${index + 1} · ${STAGES[index].name}`, at: performance.now() };
      ff = playMode === 'firefight' ? newFirefightRun() : null;
    }

    // The exit sits at the end of the upper deck on the stage's right edge.
    function atStageExit() {
      const goal = layout.goal;
      if (layout.exit) {
        const cx = player.x + player.width / 2;
        return player.onGround && !player.isClimbing && Math.abs(player.y + player.height - layout.exit.y) < 1 && cx >= layout.exit.x0 && cx <= layout.exit.x1;
      }
      return player.onGround && !player.isClimbing && Math.abs(player.y + player.height - goal.y) < 1 &&
        player.x + player.width >= worldWidth - EXIT_WIDTH;
    }

    // Reaching the exit. A campaign clear unlocks the next waypoint and saves
    // its entry with the loadout carried out of this stage; a Quickplay clear
    // changes nothing in the campaign.
    function leaveStage() {
      // One clear per attempt, however the exit and its scene are reached.
      if (leaving) return;
      leaving = true;
      if (playMode === 'quickplay') { showEnd('quickplay'); return; }
      const id = STAGES[stageIndex].id;
      trackCampaignDifficulty();
      const next = STAGES[stageIndex + 1];
      persistInventory();
      const delta = recordCampaignClear(id, next);
      if (!campaign.cleared.includes(id)) campaign.cleared.push(id);
      if (next) {
        if (!campaign.unlocked.includes(next.id)) campaign.unlocked.push(next.id);
        campaign.entry = { stage: next.id, seed: freshSeed(next.id), loadout: captureLoadout(), elapsed: elapsedTime };
        if (activeProfile) activeProfile.campaign = { version: SAVE_VERSION, ...campaign };
        recordAwards(delta, true);
        showEnd('cleared');
      } else {
        campaign.entry = null;
        if (activeProfile) activeProfile.campaign = { version: SAVE_VERSION, ...campaign };
        recordAwards(delta, true);
        showEnd('complete');
      }
    }

    // ---------------------------------------------------------------------
    // Campaign story. story.js holds the captions, speakers, one-shot
    // triggers, objectives and scenes; this runs one attempt of a stage.
    const storyHud = document.getElementById('story-hud');
    const objectivePanel = storyHud.querySelector('.story-objective');
    const objectiveText = document.getElementById('story-objective-text');
    const objectiveMeta = document.getElementById('story-objective-meta');
    const objectiveBar = storyHud.querySelector('.objective-progress');
    const captionBox = document.getElementById('story-caption');
    const liveRegion = document.getElementById('story-live');
    const storyLanes = storyHud.querySelector('.story-lanes');
    const statusBox = document.getElementById('story-status');
    const statusLive = document.getElementById('status-live');
    const alertLive = document.getElementById('alert-live');
    const interactButton = document.getElementById('interact-btn');
    const gameContainer = document.getElementById('game-container');
    const sceneLayer = document.getElementById('story-scene');
    const sceneArt = sceneLayer.querySelector('.scene-art');
    const sceneTitle = document.getElementById('scene-title');
    const sceneCaption = sceneLayer.querySelector('.scene-caption');
    const sceneNext = document.getElementById('scene-next');
    const sceneSkip = document.getElementById('scene-skip');
    const hudCache = new Map();

    function setCached(key, value, apply) {
      if (hudCache.get(key) === value) return;
      hudCache.set(key, value);
      apply(value);
    }

    // Three announcement paths, one message each: dialogue (spoken lines
    // only), status (polite system notices) and alerts (critical prompts).
    // Two messages for one region in quick succession (a resume notice and
    // the objective on the same frame) are joined, so neither is lost.
    const announceLog = [];
    const spokenAt = new Map();
    function speak(region, text) {
      const now = performance.now();
      const last = spokenAt.get(region);
      const joined = last && now - last.at < 400 && last.text !== text ? `${last.text} ${text}` : text;
      spokenAt.set(region, { at: now, text: joined });
      // A repeated message still re-announces.
      region.textContent = region.textContent === joined ? `${joined}​` : joined;
      announceLog.push({ region: region.id, text, t: Math.round(elapsedTime) });
      if (announceLog.length > 300) announceLog.shift();
    }
    function announce(text) { speak(liveRegion, text); }
    function announceStatus(text, critical = false) { speak(critical ? alertLive : statusLive, text); }

    // ---- Status lane: exit lockouts, locked consoles, sector locks, resume
    // notices, countdown marks. Never in the dialogue queue, so it can't
    // delay, cut or pose as a speaking line. One slot: a critical notice
    // replaces anything; an info notice waits behind a critical one. The
    // same notice refreshed while visible (an exit bumped again) extends it
    // silently; a key is announced at most once per `quiet` window.
    const statusState = { current: null, pending: null, said: new Map() };
    const statusLog = [];
    function showStatus(key, text, { critical = false, ms = 4500, quiet = 12000, silentUpdate = false, award = null } = {}) {
      const cur = statusState.current;
      if (cur && cur.key === key && cur.text === text) { cur.left = Math.max(cur.left, ms); return; }
      // A counter ticking over: new text in place, no announcement, no entrance.
      if (silentUpdate && cur && cur.key === key && cur.critical === critical) {
        cur.text = text; cur.left = Math.max(cur.left, ms);
        statusBox.querySelector('.status-text').textContent = text;
        return;
      }
      const note = { key, text, critical, left: ms, award };
      if (cur && (cur.critical || cur.award) && !critical && cur.key !== key) {
        statusState.pending = note;
        return;
      }
      if (cur?.award && critical) {
        const [id, tier] = cur.award;
        awardQueue.set(id, Math.max(tier, awardQueue.get(id) || 0));
      }
      statusState.current = note;
      statusBox.dataset.priority = critical ? 'critical' : award ? 'award' : 'info';
      statusBox.querySelector('.status-award-preview')?.remove();
      statusBox.querySelector('.status-tag').textContent = critical ? 'Alert' : award ? 'Earned award' : 'Status';
      if (award) {
        const [id, tier] = award;
        const preview = awardSprite(awards.byId[id], tier);
        preview.classList.add('status-award-preview');
        statusBox.insertBefore(preview, statusBox.querySelector('.status-text'));
      }
      statusBox.querySelector('.status-text').textContent = text;
      statusBox.hidden = false;
      statusBox.classList.remove('enter');
      void statusBox.offsetWidth;
      statusBox.classList.add('enter');
      const last = statusState.said.get(key);
      const fresh = !last || last.text !== text || elapsedTime - last.at > quiet;
      if (fresh) {
        statusState.said.set(key, { text, at: elapsedTime }); announceStatus(award ? `Earned award. ${text}` : text, critical);
        if (award && gameState === 'play') uiCue('award');
        // A fresh alert gets one soft warning cue (never for a counter ticking over or a repeat).
        if (critical && gameState === 'play') uiCue('alert');
      }
      statusLog.push({ key, text, critical, announced: fresh, t: Math.round(elapsedTime) });
      if (statusLog.length > 200) statusLog.shift();
    }
    // Ages with simulation time, like captions: pause and menus hold it.
    function updateStatus(dt) {
      const cur = statusState.current;
      if (!cur) return;
      cur.left -= dt;
      if (cur.left > 0) return;
      statusState.current = null;
      statusBox.hidden = true;
      const next = statusState.pending;
      statusState.pending = null;
      if (next) showStatus(next.key, next.text, { critical: next.critical, ms: next.left, award: next.award });
    }
    function hideStatus(key) {
      if (statusState.current?.key === key) { statusState.current.left = 0; updateStatus(0); }
      if (statusState.pending?.key === key) statusState.pending = null;
    }
    function clearStatus() {
      statusState.current = statusState.pending = null;
      statusState.said.clear();
      statusBox.hidden = true;
    }

    // Every line a scene can speak: its frames' and its staged beats'.
    function sceneLines(id) {
      const data = STORY.SCENES[id];
      if (!data) return [];
      const staged = data.staged ? (STORY.STAGED?.[data.staged]?.beats || []).filter(b => b.do === 'say').map(b => b.line) : [];
      return [...new Set([...data.frames.flatMap(f => f.lines), ...staged, ...(data.next ? sceneLines(data.next) : [])])];
    }

    function lineFor(id) {
      return STORY.LINES[id] ? { id, ...STORY.LINES[id] } : { id, speaker: 'narration', text: String(id) };
    }

    // Radio lines are brief and clear on their own.
    // A reveal can ask for a longer minimum with `hold`.
    function lineDuration(line) {
      return Math.max(line.hold || 2600, Math.min(6000, 1400 + line.text.length * 46));
    }

    // How a line is carried, as a word, not only a colour: an open radio
    // channel, a recording or archive playback, an unidentified signal, a
    // voice in the room, or the narrator (no speaker at all).
    function lineChannel(line) {
      const speaker = STORY.SPEAKERS[line.speaker];
      if (!speaker || !speaker.label) return 'narration';
      if (speaker.radio) return 'radio';
      // An unidentified voice is a signal; a known one on a recording is playback.
      if (line.speaker === 'signal') return 'signal';
      if (speaker.channel === 'recording' || line.signature) return 'log';
      return 'voice';
    }
    const CHANNEL_LABEL = { radio: 'Radio', log: 'Playback', signal: 'Signal', voice: 'Voice', narration: '' };
    // A portrait's frame keeps its size whether the art loads or not; a
    // missing or failed portrait shows the speaker's initials instead.
    const monogram = label => label.split('·')[0].split(/\s+/).filter(w => /^[A-Za-z]/.test(w)).slice(0, 2).map(w => w[0].toUpperCase()).join('');
    // A speaker as shown right now: a name withheld until its line has been
    // heard (`namedAfter`; the Priestess's people), or once the campaign is through.
    function namedNow(lineId) {
      return Boolean(story?.heard.has(lineId) || (story?.caption?.line.id === lineId) || campaign.cleared.includes('desert'));
    }
    function speakerOf(id) {
      const sp = STORY.SPEAKERS[id];
      return sp?.namedLabel && namedNow(sp.namedAfter) ? { ...sp, label: sp.namedLabel } : sp;
    }
    function fillCaption(box, line) {
      const speaker = speakerOf(line.speaker) || { label: '' };
      const portrait = box.querySelector('.caption-portrait');
      const frame = box.querySelector('.comms-frame');
      const channel = lineChannel(line);
      const showArt = art => { if (frame) frame.dataset.art = art ? 'portrait' : 'monogram'; };
      if (speaker.portrait) {
        const src = versioned(`assets/story/portrait-${speaker.portrait}.webp`).href;
        portrait.onerror = () => { if (portrait.dataset.src === src) { portrait.hidden = true; showArt(false); } };
        portrait.dataset.src = src;
        portrait.src = src;
        portrait.hidden = false;
        showArt(true);
      } else { portrait.hidden = true; portrait.removeAttribute('data-src'); showArt(false); }
      if (frame) frame.querySelector('.comms-monogram').textContent = monogram(speaker.label || '');
      box.dataset.kind = channel === 'narration' ? 'narration' : 'comms';
      box.dataset.channel = channel;
      const mode = box.querySelector('.comms-mode');
      if (mode) mode.textContent = CHANNEL_LABEL[channel];
      box.querySelector('.caption-speaker').textContent = speaker.label;
      box.querySelector('.caption-text').textContent = line.text;
      // Each side has its own speaker colour and edge.
      box.dataset.faction = speaker.faction || 'neutral';
      // A recording's signature tag, so a repeat reads as the same signal.
      let tag = box.querySelector('.caption-signature');
      if (line.signature) {
        if (!tag) { tag = element('span', 'caption-signature'); box.querySelector('p').append(tag); }
        tag.textContent = line.signature;
        tag.hidden = false;
      } else if (tag) tag.hidden = true;
    }

    // Major beats duck the music slightly while their lines are on screen.
    // Priority: urgent 0, essential 1, banter 2. A said block keeps its own
    // order and goes after everything of equal or higher priority. An urgent
    // block drops queued banter (and cuts a banter caption) but keeps
    // essential lines. `staleX` marks a trigger's `until` point.
    const lineRank = line => line.urgent ? 0 : (line.priority === 'essential' ? 1 : 2);
    function say(ids, major = false, urgent = false, staleX = null) {
      if (!story || !ids.length) return;
      if (urgent) {
        story.queue = story.queue.filter(line => lineRank(line) < 2);
        if (story.caption && lineRank(story.caption.line) === 2) story.caption.left = 0;
      }
      const block = ids.map(id => ({ ...lineFor(id), major, urgent, staleX }));
      const rank = Math.min(...block.map(lineRank));
      let at = story.queue.length;
      while (at > 0 && lineRank(story.queue[at - 1]) > rank) at--;
      story.queue.splice(at, 0, ...block);
    }

    // A line that went stale before its turn is dropped unheard.
    function lineStale(line) {
      if (line.urgent) return false;
      // Only banter expires at its trigger's point; essential lines wait.
      if (lineRank(line) === 2 && line.staleX !== null && line.staleX !== undefined && player.x + player.width / 2 > line.staleX) return true;
      if (line.untilStep) {
        const index = story.data.steps.findIndex(step => step.id === line.untilStep);
        if (index >= 0 && story.step > index) return true;
      }
      return false;
    }

    // Story sound cues: [id, delay] pairs (or ids) from story.js. They play
    // only with sound effects on and never carry information a caption
    // doesn't. Tests read the log.
    const storySfxLog = [];
    function storySfx(list) {
      if (!list || !SETTINGS.sfx) return;
      for (const item of list) {
        const [id, delay = 0] = Array.isArray(item) ? item : [item, 0];
        const spec = STORY.SFX[id];
        if (!spec) continue;
        const result = window.combatAudio?.playStory(id, spec, delay) ?? false;
        storySfxLog.push({ id, delay, result, t: Math.round(elapsedTime) });
        if (storySfxLog.length > 200) storySfxLog.shift();
      }
    }
    function stopStorySfx() {
      window.combatAudio?.stopStory();
    }

    // The cues around a caption, by its speaker's channel (story.js
    // SPEAKERS): one comms open per radio exchange (and one close, once
    // nobody follows; see closeTalk), a soft click when another remote
    // voice takes the open channel, nothing for a present speaker, and
    // playback start/stop around a recovered recording. A line's or a
    // speaker's own `sfx` plays on top. `state` (the story or a scene)
    // holds the open channel. Captions carry everything; these are texture.
    const channelOf = speaker => { const sp = STORY.SPEAKERS[speaker] || {}; return sp.channel || (sp.radio ? 'radio' : 'present'); };
    function lineSfx(line, state) {
      const speaker = STORY.SPEAKERS[line.speaker] || {};
      const channel = channelOf(line.speaker);
      const cues = [];
      if (channel === 'radio') {
        if (state.channel === 'recording') cues.push('playback-stop');
        if (state.channel !== 'radio') cues.push('radio-in');
        else if (state.voice !== line.speaker) cues.push('comms-switch');
        state.channel = 'radio';
        state.voice = line.speaker;
      } else if (channel === 'recording') {
        if (state.channel === 'radio') cues.push('radio-out');
        if (state.channel !== 'recording' || state.voice !== line.speaker) cues.push('playback-start');
        state.channel = 'recording';
        state.voice = line.speaker;
      } else if (state.channel === 'recording') {
        // A present reply ends a recording; an open radio exchange stays open around it.
        cues.push('playback-stop');
        state.channel = null;
        state.voice = null;
      }
      state.channelIdle = 0;
      if (line.sfx) cues.push(line.sfx);
      else if (speaker.sfx) cues.push(speaker.sfx);
      storySfx(cues);
      syncChannelBed(line);
    }
    // The faint bed under a remote or recorded line; a present line is dry.
    function syncChannelBed(line) {
      const kind = line && SETTINGS.sfx ? channelOf(line.speaker) : null;
      window.combatAudio?.setBed?.(kind === 'radio' || kind === 'recording' ? kind : null);
    }
    // Close the open channel: comms-close or playback-stop.
    const CHANNEL_IDLE_MS = 650;
    function closeChannel(state) {
      if (!state?.channel) return;
      storySfx([state.channel === 'radio' ? 'radio-out' : 'playback-stop']);
      state.channel = null;
      state.voice = null;
      syncChannelBed(null);
    }

    function closeCaption() {
      if (story) {
        story.queue = [];
        story.caption = null;
        story.talk = null;
      }
      captionBox.hidden = true;
      talkActions.hidden = true;
      document.body.removeAttribute('data-talk');
    }

    // ---- Press-paced dialogue (a "talk"). Campaign lines never advance on
    // a timer. Queued lines wait for a safe moment in play (the current
    // combat beat finished: no shot about to land, nobody on top of the
    // player, no hit just taken, no grenade in the air; after
    // TALK_SAFE_WAIT_MS, only the incoming shots count), then open in the
    // comms panel over the frozen game, one line per explicit press of Next
    // (Continue on the last): the button, Enter, Space or E. Skip (or
    // Escape) passes the banter and goes to the next essential line, or
    // closes. While a talk is open the simulation stands still: combat,
    // spawning, projectiles, grenade fuses, mission and hold timers.
    // Objectives and the status lane stay as they are (never a talk). The
    // final Continue restores the controls once, with nothing held over,
    // and no new arrival comes for TALK_RESUME_GRACE_MS.
    const talkActions = captionBox.querySelector('.comms-actions');
    const talkNext = document.getElementById('comms-next');
    const talkSkip = document.getElementById('comms-skip');
    const TALK_PRESS_GUARD_MS = 300;
    const TALK_SAFE_WAIT_MS = 6000;
    const TALK_RESUME_GRACE_MS = 900;
    const talkLog = [];
    function talkOpen() { return Boolean(story?.talk); }
    const essential = line => line.priority === 'essential' || Boolean(line.urgent);
    function nextTalkLine() {
      let line = story.queue.shift();
      while (line && lineStale(line)) { story.heard.add(line.id); line = story.queue.shift(); }
      return line || null;
    }
    function talkSafe() {
      const cx = player.x + player.width / 2, cy = player.y + player.height / 2;
      if (enemyBullets.some(b => Math.hypot(b.x - cx, b.y - cy) < 240)) return false;
      if (story.talkWait >= TALK_SAFE_WAIT_MS) return true;
      if (elapsedTime - (lastHit?.at ?? -Infinity) < 900) return false;
      if (grenades.length || blasts.length) return false;
      return !enemies.some(e => e.health > 0 && !e.defeated && Math.abs(e.x + e.width / 2 - cx) < 170 && Math.abs(e.y + e.height - (player.y + player.height)) < 90);
    }
    // Called each tick in play: opens a talk at the first safe moment.
    function updateTalk(dt) {
      if (story.talk) return;
      if (!story.queue.some(l => !lineStale(l))) {
        story.talkWait = 0;
        if (story.queue.length) nextTalkLine();
        return;
      }
      story.talkWait = (story.talkWait || 0) + dt;
      if (talkSafe()) openTalk();
    }
    function openTalk() {
      const line = nextTalkLine();
      if (!line) return;
      story.talk = { openedAt: elapsedTime, waited: Math.round(story.talkWait || 0), lines: 0 };
      story.talkWait = 0;
      // Held controls let go (sound carries on); the game is frozen under the panel from here.
      releaseHeldInput();
      document.body.setAttribute('data-talk', '');
      showTalkLine(line);
      talkLog.push({ open: line.id, t: Math.round(elapsedTime), waited: story.talk.waited });
      if (talkLog.length > 200) talkLog.shift();
    }
    function showTalkLine(line) {
      lineSfx(line, story);
      story.caption = { line, left: lineDuration(line), major: Boolean(line.major) };
      story.talk.lines++;
      story.talk.shownAt = performance.now();
      fillCaption(captionBox, line);
      captionBox.classList.toggle('major', Boolean(line.major));
      captionBox.classList.remove('enter');
      void captionBox.offsetWidth;
      captionBox.classList.add('enter');
      captionBox.hidden = false;
      const more = story.queue.some(l => !lineStale(l));
      talkNext.textContent = more ? 'Next' : 'Continue';
      talkSkip.hidden = !more;
      talkActions.hidden = false;
      if (isMobile || document.activeElement === document.body || !document.activeElement || captionBox.contains(document.activeElement)) talkNext.focus({ preventScroll: true });
      const label = speakerOf(line.speaker)?.label;
      announce(label ? `${label}: ${line.text}` : line.text);
    }
    // The next line, or the close. (Input goes through pressTalk, which guards rapid presses.)
    function advanceTalk() {
      if (!story?.talk) return false;
      if (story.caption) story.heard.add(story.caption.line.id);
      const next = nextTalkLine();
      if (next) showTalkLine(next); else closeTalk();
      return true;
    }
    // Skip: the banter is passed (and counts as heard, so nothing gated on it
    // stalls); the next essential line, if any, still shows.
    function skipTalk() {
      if (!story?.talk) return false;
      if (story.caption) story.heard.add(story.caption.line.id);
      const keep = [];
      for (const l of story.queue) { if (lineStale(l) || !essential(l)) story.heard.add(l.id); else keep.push(l); }
      story.queue = keep;
      talkLog.push({ skip: true, kept: keep.map(l => l.id), t: Math.round(elapsedTime) });
      const next = nextTalkLine();
      if (next) showTalkLine(next); else closeTalk();
      return true;
    }
    function closeTalk() {
      const t = story.talk;
      story.talk = null;
      story.caption = null;
      captionBox.hidden = true;
      talkActions.hidden = true;
      document.body.removeAttribute('data-talk');
      closeChannel(story);
      syncChannelBed(null);
      if (captionBox.contains(document.activeElement)) document.activeElement.blur();
      // Once: nothing held carries into play (a held Fire or arrow waits for a fresh press).
      releaseHeldInput();
      story.resumeAt = elapsedTime;
      talkLog.push({ close: true, lines: t?.lines || 0, t: Math.round(elapsedTime) });
    }
    // One explicit press: never sooner than TALK_PRESS_GUARD_MS after a line
    // appeared, so a rapid double tap, a held key or the press that opened
    // a menu can't pass two lines.
    function pressTalk(skip = false) {
      if (!story?.talk) return false;
      if (performance.now() - (story.talk.shownAt || 0) < TALK_PRESS_GUARD_MS) return true;
      if (skip) skipTalk(); else advanceTalk();
      return true;
    }
    talkNext.addEventListener('click', () => pressTalk(false));
    talkSkip.addEventListener('click', () => pressTalk(true));

    function setupStory(checkpoint, deferOpening = false, seenOpening = false) {
      const data = playMode === 'campaign' && storyPlan ? STORY.STAGES[STAGES[stageIndex].id] : null;
      closeCaption();
      clearStatus();
      ambient = [];
      hudCache.clear();
      if (!data) {
        story = null;
        storyHud.hidden = true;
        interactButton.hidden = true;
        return;
      }
      story = { data, step: 0, done: new Set(), fired: new Set(), timer: null, hold: 0, cues: new Set(), warned: new Set(),
        queue: [], caption: null, near: null, announcedNear: null, exitHintAt: -Infinity, closedDoors: [], locks: [], heard: new Set() };
      if (checkpoint) {
        story.step = checkpoint.step;
        checkpoint.done.forEach(id => story.done.add(id));
        checkpoint.fired.forEach(id => story.fired.add(id));
        // Lines behind the checkpoint count as heard, so gated anchors open.
        for (const step of data.steps.slice(0, checkpoint.step)) {
          for (const id of [...(step.done?.lines || []), ...(step.done?.scene ? sceneLines(step.done.scene) : []), ...(step.progress?.lines || []), ...(step.cues || []).flatMap(cue => cue.lines)]) story.heard.add(id);
        }
        for (const trigger of data.triggers) if (story.fired.has(trigger.id)) [...trigger.lines, ...(trigger.then || [])].forEach(id => story.heard.add(id));
        const at = storyPlan.anchors[checkpoint.at] || layout.anchors?.[checkpoint.at];
        if (at) {
          player.x = at.x;
          player.y = at.y - player.height;
          snapCamera();
          // Gate state is derived, not saved: rooms behind the checkpoint
          // with nothing left to do count as cleared (older saves too).
          restoreGates(at.x);
        }
      }
      syncDoors(true);
      beginStep();
      if (!checkpoint && !deferOpening) openStageOpening(seenOpening);
    }

    // The stage's opening: its still-image scene, if it has one. Already
    // seen this session (Restart mission), only its essential lines replay,
    // as radio over play, the same as a skipped scene.
    function openStageOpening(seen = false) {
      const start = story?.data.start;
      // A spoken opening (radio over play, no scene) plays on every entry: it is the objective.
      if (start?.lines) say(start.lines, true);
      if (!start?.scene) return;
      if (!seen) { openScene(start.scene); return; }
      say(STORY.SCENES[start.scene]?.essential || [], true);
    }

    // A step's timer and hold progress always start fresh, including after
    // a checkpoint retry.
    function beginStep() {
      const step = story.data.steps[story.step];
      story.revealWait = 0;
      story.timer = step?.timer ? step.timer * 1000 : null;
      story.hold = 0;
      story.cues = new Set();
      story.warned = new Set();
    }

    // A door that opens plays its servo and seal once. The first sync of an
    // attempt (including a checkpoint reload) only records what is open.
    function syncDoors(initial = false) {
      const wasClosed = new Set((story.closedDoors || []).map(door => door.id));
      // `untilStep`: also shut until that step is complete (the extraction
      // passage after the uplink, not just the archive's activation).
      const stepDone = id => { const i = story.data.steps.findIndex(st => st.id === id); return i >= 0 && story.step > i; };
      story.closedDoors = storyPlan.doors.filter(door => !door.until.every(id => story.done.has(id)) || (door.untilStep && !stepDone(door.untilStep)));
      // Encounter locks (authored) are doors too while they hold.
      const shut = [...story.closedDoors, ...(story.locks || [])];
      obstacles = [...layout.solids, ...shut.map(door => door.solid)];
      // Authored doors fill their connector; enemy navigation sees the same
      // solid, so walkers never route through a shut door.
      if (layout.authored) Object.assign(layout, window.SpaceStation.authoredNavigation(layout, shut.map(door => door.solid)));
      if (initial) return;
      const nowClosed = new Set(story.closedDoors.map(door => door.id));
      const opened = [...wasClosed].filter(id => !nowClosed.has(id));
      if (opened.length) doorOpened(opened.join());
    }

    // A door that really opens (a story door unsealing, or an encounter lock
    // releasing): the bulkhead servo and one brief hiss. Several opening in
    // the same moment share it; restoring state on entry or retry is silent.
    let lastDoorAt = -Infinity;
    const doorLog = [];
    function doorOpened(what) {
      const played = elapsedTime - lastDoorAt >= 500;
      if (played) { lastDoorAt = elapsedTime; storySfx(STORY.DOOR_SFX); }
      doorLog.push({ what, played, t: Math.round(elapsedTime) });
      if (doorLog.length > 100) doorLog.shift();
    }
    // A sector clear: the music dips for a moment (a lull in the
    // presentation only: doors, input and spawns carry on at once).
    const lullLog = [];
    function sectorLull(room) {
      lullUntil = elapsedTime + MUSIC_DUCK.lullMs;
      lullLog.push({ room, t: Math.round(elapsedTime) });
      if (lullLog.length > 100) lullLog.shift();
    }

    function closedDoorX() {
      if (layout.authored) return Infinity;
      return story?.closedDoors.length ? Math.min(...story.closedDoors.map(door => door.solid.x)) : Infinity;
    }

    function storyExitOpen() {
      const step = story?.data.steps[story.step];
      return !story || (step?.type === 'reach' && !roomSecured(layout.exit?.clearOf) && !(step.reveal && !story.fired.has(step.reveal.id)));
    }

    function anchorInRange(a) {
      const feet = player.y + player.height;
      return !player.isClimbing && Math.abs(feet - a.y) < 3 && Math.abs(player.x + player.width / 2 - (a.x + 16)) < 40;
    }

    function inHoldZone(id) {
      const a = storyPlan.anchors[id];
      const zone = story.data.anchors[id].zone || 140;
      return Math.abs(player.y + player.height - a.y) < 3 && Math.abs(player.x + player.width / 2 - (a.x + 16)) < zone;
    }

    // Anchors the player can use right now: the current step's unfinished
    // ones, plus optional extras such as the jungle recorder.
    // `clearOf: room` (authored missions): the anchor stays locked out while
    // that room's encounter for the current step is still under way.
    function anchorSecured(id, step = story.data.steps[story.step]) {
      return roomSecured(story.data.anchors[id].clearOf, step);
    }
    // The same rule for an authored exit (`clearOf` on the mission's exit).
    function roomSecured(room, step = story?.data.steps[story.step]) {
      if (!room || !layout.authored || !step) return false;
      // A quota room: secured from its first spawn until its gate opens.
      const gate = gateProgress(room, step.id);
      // (Before that, entered with hostiles still to come, as for any room.)
      if (gate) return gate.state === 'active' || (gate.state === 'idle' && Boolean(encounterState[gate.key]) && (gate.left > 0 || gate.alive > 0));
      const def = layout.rooms.find(r => r.id === room);
      // As with room locks, the lockout lifts after the room's lock limit from the
      // first spawn, or when the player has nothing left to fight with.
      if (playerOutOfAmmo()) return false;
      return (def?.encounters || []).some((set, i) => {
        const st = set.steps.includes(step.id) && encounterState[`${room}#${i}`];
        if (st?.startedAt != null && elapsedTime - st.startedAt > lockLimit(def, step.id)) return false;
        return st && (st.left > 0 || enemies.some(e => e.encounter === `${room}#${i}`));
      });
    }

    function activeAnchors() {
      const step = story.data.steps[story.step];
      // An anchor with `after` waits until that line has played (or was
      // already behind a checkpoint).
      const ready = id => (!story.data.anchors[id].after || story.heard.has(story.data.anchors[id].after)) && !anchorSecured(id, step);
      const ids = step?.type === 'interact' ? step.anchors.filter(id => !story.done.has(id) && ready(id)) : [];
      for (const [id, a] of Object.entries(story.data.anchors)) {
        if (a.optional && !story.done.has(id) && storyPlan.anchors[id]) ids.push(id);
      }
      return ids;
    }

    function updateStory(dt, interactTap) {
      const data = story.data;
      for (const trigger of data.triggers) {
        if (story.fired.has(trigger.id)) continue;
        let fire, staleX = null;
        const zone = trigger.zone && layout.zones?.[trigger.zone];
        // Zone-only triggers (checkpoint marks) exist only on an authored mission.
        if (trigger.authored && !zone) continue;
        if (zone) {
          // Authored: the player's centre inside the named zone.
          const cx = player.x + player.width / 2, cy = player.y + player.height / 2;
          fire = cx >= zone.x0 && cx <= zone.x1 && cy >= zone.y0 && cy <= zone.y1;
          const until = trigger.untilZone && layout.zones[trigger.untilZone];
          staleX = until ? until.x0 : null;
        } else {
          const chunk = layout.chunks[trigger.at.chunk];
          fire = player.x + player.width / 2 >= chunk.x0 + trigger.at.f * (chunk.x1 - chunk.x0);
          const until = trigger.until && layout.chunks[trigger.until.chunk];
          staleX = until ? until.x0 + trigger.until.f * (until.x1 - until.x0) : null;
        }
        if (fire) {
          story.fired.add(trigger.id);
          say(trigger.lines, Boolean(trigger.duck), Boolean(trigger.urgent), staleX);
          if (trigger.then) say(trigger.then, Boolean(trigger.duck), false, staleX);
          // A walk-and-talk staging tied to this beat (once: the trigger is spent).
          // Its `stagedLines` wait for the staging's `speak` beat; with no staging, they play now.
          if (trigger.stage && !startAmbient(trigger.stage) && trigger.stagedLines) say(trigger.stagedLines);
          // A checkpoint mark: saved at a mission anchor on the way between
          // objectives, unless a later checkpoint already stands.
          if (trigger.checkpoint && layout.anchors?.[trigger.checkpoint] && !(sessionEntry?.checkpoint?.step > story.step)) saveCheckpoint(trigger.checkpoint);
        }
      }
      story.near = activeAnchors().find(id => anchorInRange(storyPlan.anchors[id])) || null;
      // At a locked-out anchor: say why, now and then.
      // (Not one already used; each console keeps its own 5 s rhythm.)
      const lockedOut = !story.near && (data.steps[story.step]?.anchors || []).find(id => !story.done.has(id) && anchorSecured(id) && anchorInRange(storyPlan.anchors[id]));
      if (lockedOut && (story.securedHint?.id !== lockedOut || elapsedTime - story.securedHint.at > 5000)) {
        story.securedHint = { id: lockedOut, at: elapsedTime };
        const def = data.anchors[lockedOut];
        const where = def.clearOf ? lockoutWhere(def.clearOf) : null;
        showStatus('locked:' + lockedOut, (def.clearHint || 'Locked out. Clear the area first.') + (where ? ' ' + where : ''), { critical: true, ms: 5200 });
      }
      if (lockoutHint && (elapsedTime > lockoutHint.until || lockoutHint.enemies.some(e => e.health > 0 && inCameraView(e, 0)) || lockoutHint.enemies.every(e => e.health <= 0 || e.defeated))) lockoutHint = null;
      // The Use prompt is shown in the objective lane; it is announced there too.
      if (story.near && story.announcedNear !== story.near) announceStatus(`${isMobile ? 'Use' : 'Press E'}: ${data.anchors[story.near].prompt}`);
      story.announcedNear = story.near;
      if (interactTap && story.near) {
        interact(story.near);
        if (gameState !== 'play') return;
      }
      const step = data.steps[story.step];
      if (step?.type === 'hold') {
        if (inHoldZone(step.anchor)) story.hold += dt;
        const progress = story.hold / (step.seconds * 1000);
        for (const cue of step.cues || []) {
          if (progress >= cue.at && !story.cues.has(cue.at)) {
            story.cues.add(cue.at);
            say(cue.lines, Boolean(cue.duck), Boolean(cue.urgent));
          }
        }
        if (progress >= 1) completeStep(step.anchor);
      } else if (story.timer !== null) {
        story.timer -= dt;
        const left = Math.ceil(story.timer / 1000);
        for (const mark of [30, 10]) {
          if (left <= mark && !story.warned.has(mark)) {
            story.warned.add(mark);
            showStatus('timer', `${mark} seconds left.`, { critical: true, ms: 3200 });
          }
        }
        for (const cue of step.timerSfx || []) {
          if (left <= cue.left && !story.warned.has('sfx' + cue.left)) {
            story.warned.add('sfx' + cue.left);
            storySfx([cue.sfx]);
          }
        }
        if (story.timer <= 0) {
          endReason = step.fail;
          showEnd('dead');
          return;
        }
      }
      // A step's reveal (a film, then its still scene): once, when the fight
      // around the player has settled (no hostile in view, no hit for 1.5 s),
      // or after `maxWaitMs` regardless. The film never cuts into combat or a timer.
      if (step?.reveal && !story.fired.has(step.reveal.id) && gameState === 'play' && story.timer === null) {
        story.revealWait = (story.revealWait || 0) + dt;
        const calm = !enemies.some(e => e.health > 0 && !e.defeated && inCameraView(e, 0)) && elapsedTime - (lastHit?.at ?? -Infinity) > 1500;
        if ((calm && story.revealWait > 400) || story.revealWait >= (step.reveal.maxWaitMs ?? 9000)) { playReveal(step.reveal); return; }
      }
      if (gameState === 'play') updateTalk(dt);
    }

    // The reveal: its film through the stage-film runner (fades, Skip, the
    // stall and block fallbacks), then its still scene, which holds the
    // film's last frame and carries the lines. A film that is skipped,
    // blocked, stalls or is missing leads to the same scene; a skipped scene
    // replays its essential lines as radio. Either way `after` plays once
    // and the checkpoint is saved past it, so a retry never replays it.
    const revealLog = [];
    function playReveal(r) {
      story.fired.add(r.id);
      revealLog.push({ id: r.id, t: Math.round(elapsedTime) });
      const after = () => {
        if (!story) return;
        say(r.after || []);
        const cp = sessionEntry?.checkpoint;
        if (cp && cp.step === story.step) saveCheckpoint(cp.at);
      };
      const toScene = () => { if (story && STORY.SCENES[r.scene]) openScene(r.scene, after); else after(); };
      if (r.film && STORY.FILMS?.[r.film]?.src) openFilm(r.film, toScene);
      else toScene();
    }

    function interact(id) {
      story.done.add(id);
      playFoley('interact', selectSfx);
      const step = story.data.steps[story.step];
      if (story.data.anchors[id].optional) {
        say(story.data.interactions?.[id]?.lines || []);
        return;
      }
      if (step.anchors.every(a => story.done.has(a))) completeStep(id);
      else {
        syncDoors();
        say(step.progress?.lines || []);
        storySfx(step.progress?.sfx);
      }
    }

    function completeStep(at) {
      const step = story.data.steps[story.step];
      const done = step.done || {};
      // A scene supersedes any banter still waiting on the radio.
      if (done.scene) closeCaption();
      say(done.lines || [], Boolean(done.duck), Boolean(done.urgent));
      storySfx(done.sfx);
      story.step += 1;
      syncDoors();
      beginStep();
      const save = () => { if (step.checkpoint) saveCheckpoint(at); };
      // A scene's checkpoint is saved once it closes, so leaving mid-scene
      // replays it.
      if (done.scene) openScene(done.scene, save);
      else save();
    }

    function saveCheckpoint(at) {
      if (playMode !== 'campaign' || !sessionEntry) return;
      const required = [...story.done].filter(id => !story.data.anchors[id].optional);
      sessionEntry.checkpoint = { step: story.step, at, done: required, fired: [...story.fired], loadout: captureLoadout(), elapsed: elapsedTime };
      // Which authored layout the checkpoint belongs to (mission@version).
      if (layout.authored) sessionEntry.checkpoint.layout = `${layout.mission}@${layout.version}`;
      campaign.entry = sessionEntry;
      const durable = saveCampaign(campaign);
      // One short notice per checkpoint, in the status lane (never the
      // dialogue queue). Without durable storage it is still a checkpoint
      // for this session, so it says "reached", not "saved".
      const mark = `${story.step}:${at}`;
      if (story.checkpointNote !== mark) {
        story.checkpointNote = mark;
        showStatus('checkpoint', durable ? 'Checkpoint saved' : 'Checkpoint reached', { ms: 2400 });
      }
    }

    // An exit that isn't open yet holds the player back and says why.
    function blockExit() {
      if (layout.exit) {
        // An authored exit holds the player just outside it, on the side they came from.
        const left = (layout.exit.x0 + layout.exit.x1) / 2 < worldWidth / 2;
        if (left) { player.x = Math.max(player.x, layout.exit.x1 - player.width / 2 + 2); player.vx = Math.max(0, player.vx); }
        else { player.x = Math.min(player.x, layout.exit.x0 - player.width / 2 - 2); player.vx = Math.min(0, player.vx); }
      } else {
        player.x = Math.min(player.x, worldWidth - EXIT_WIDTH - player.width - 2);
        player.vx = Math.min(0, player.vx);
      }
      if (elapsedTime - story.exitHintAt > 4500) {
        story.exitHintAt = elapsedTime;
        const reach = story.data.steps[story.step]?.type === 'reach';
        showStatus('exit', reach && layout.exit?.clearHint ? layout.exit.clearHint : story.data.exitLocked, { critical: true });
      }
    }

    // Objective panel, captions and the contextual Interact button.
    function syncStoryHud() {
      // Story cues sit lower while a radio caption or scene caption is up.
      window.combatAudio?.duckStory(Boolean(scene) || (Boolean(story) && !captionBox.hidden));
      const notice = statusState.current;
      const show = Boolean(story || ff || notice?.award || notice?.key.startsWith('equipment-')) && gameState === 'play';
      objectivePanel.hidden = !story && !ff;
      setCached('show', show, v => { storyHud.hidden = !v; });
      setCached('motion', effectsReduced(), v => { storyHud.classList.toggle('reduce-motion', v); });
      const prompt = show && story?.near ? story.data.anchors[story.near].prompt : show ? ffPrompt() : '';
      setCached('interact', prompt, v => {
        interactButton.hidden = !v;
        interactButton.setAttribute('aria-label', v ? `Use: ${v}` : 'Use');
      });
      const band = Math.max(CAMERA.hudPx, hudBandPx);
      if (!show) { screenBandPx = band; return; }
      // When the objective panel covers the top of the playfield (it sits
      // above it in portrait), the camera keeps the player's head below it.
      const canvasBox = canvas.getBoundingClientRect();
      // The status lane counts too while it shows (under the objective in
      // landscape, at the top of the playfield in portrait).
      let covered = band;
      for (const el of [objectivePanel, statusBox]) {
        if (el.hidden) continue;
        const box = el.getBoundingClientRect();
        const bottom = (box.bottom - canvasBox.top) * height / canvasBox.height;
        if (box.top >= canvasBox.top - 1 && bottom > covered) covered = bottom;
      }
      screenBandPx = Math.min(height * 0.4, covered);
      setCached('label', ff ? ({ ctf: 'Capture the Flag', infiltrate: 'Infiltrate and Destroy' }[ff.type] || 'FIREFIGHT') : 'Objective', v => { objectivePanel.querySelector('.objective-label').textContent = v; });
      if (ff) { syncFirefightHud(); return; }
      if (!story) return;
      const step = story.data.steps[story.step];
      setCached('objective', step?.text || '', v => { objectiveText.textContent = v; if (v) announceStatus(`Objective: ${v}`); });
      const parts = [];
      let urgent = false;
      if (story.timer !== null) {
        const sec = Math.max(0, Math.ceil(story.timer / 1000));
        parts.push(`${step.meter || 'Time'} ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`);
        urgent = sec <= 10;
      }
      let progress = null;
      if (step?.type === 'hold') {
        progress = Math.min(1, story.hold / (step.seconds * 1000));
        parts.push(`${step.meter || 'Progress'} ${Math.floor(progress * 100)}%${inHoldZone(step.anchor) ? '' : ' · stay in range'}`);
      } else if (step?.type === 'interact' && step.anchors.length > 1) {
        parts.push(`${step.anchors.filter(id => story.done.has(id)).length} of ${step.anchors.length}`);
      }
      if (prompt) parts.push(`${isMobile ? 'Use' : 'E'} · ${prompt}`);
      setCached('meta', parts.join(' · '), v => { objectiveMeta.textContent = v; });
      setCached('urgent', urgent, v => { objectivePanel.dataset.urgent = String(v); });
      setCached('bar', progress === null ? -1 : Math.round(progress * 100), v => {
        objectiveBar.hidden = v < 0;
        objectiveBar.firstElementChild.style.width = `${Math.max(0, v)}%`;
      });
    }

    // Where a point lies from the player: an arrow, metres and above/below.
    function ffBearing(p) {
      if (!p) return '';
      const dx = p.x - (player.x + player.width / 2), dy = p.y - (player.y + player.height);
      const m = Math.round(Math.abs(dx) / 40);
      const v = dy < -60 ? ' · above' : dy > 60 ? ' · below' : '';
      return m < 1 ? `here${v}` : `${dx < 0 ? '◀' : '▶'} ${m} m${v}`;
    }
    // The Use prompt: only at Infiltrate and Destroy's next terminal.
    function ffPrompt() {
      const inf = ff?.inf;
      if (!inf || ff.result || ff.phase !== 'active' || inf.disabling) return '';
      return ffNearTerminal(inf.targets[inf.index]) ? 'Disable terminal' : '';
    }
    // The point the objective panel and the edge pointer lead to.
    function ffObjectivePoint() {
      if (!ff || ff.phase !== 'active') return null;
      if (ff.ctf) {
        const { enemy: theirs, player: ours } = ff.ctf.flags;
        if (ours.state !== 'home' && ours.carrier !== 'player') return { x: ours.x, y: ours.y, kind: 'ours' };
        if (theirs.carrier === 'player') return { ...ff.ctf.playerBase, kind: 'base' };
        return { x: theirs.x, y: theirs.y, kind: 'theirs' };
      }
      if (ff.inf) return ff.inf.alarm ? { ...ff.inf.extract, kind: 'extract' } : { ...ff.inf.targets[ff.inf.index], kind: 'target' };
      return null;
    }
    function syncObjectiveHud(title, meta, urgent, bar) {
      setCached('objective', title, v => { objectiveText.textContent = v; });
      setCached('meta', meta, v => { objectiveMeta.textContent = v; });
      setCached('urgent', urgent, v => { objectivePanel.dataset.urgent = String(v); });
      setCached('bar', bar, v => {
        objectiveBar.hidden = v < 0;
        objectiveBar.firstElementChild.style.width = `${Math.max(0, v)}%`;
      });
    }
    // Capture the Flag: the score, both flags' states and the clock.
    function syncCtfHud() {
      const run = ff, c = run.ctf, R = FF_RULES.ctf;
      const left = Math.max(0, R.TIME_MS - Math.max(0, run.time - FF.INTRO_MS));
      if (run.phase === 'intro') { syncObjectiveHud(`Capture the Flag · first to ${R.CAPTURES}`, `Round starts in ${Math.ceil(run.timer / 1000)} · ${clockText(R.TIME_MS)} on the clock`, false, -1); return; }
      const { enemy: theirs, player: ours } = c.flags;
      const back = s => `returns in ${Math.max(0, Math.ceil((R.RETURN_MS - (run.time - s.droppedAt)) / 1000))} s`;
      const theirText = theirs.carrier === 'player' ? `Their flag: yours · your base ${ffBearing(c.playerBase)}`
        : theirs.state === 'dropped' ? `Their flag: dropped ${ffBearing(theirs)} · ${back(theirs)}` : `Their flag: at their base ${ffBearing(theirs)}`;
      const ourText = ours.state === 'home' ? 'Your flag: home'
        : ours.state === 'carried' ? `Your flag: stolen ${ffBearing(ours)}` : `Your flag: dropped ${ffBearing(ours)} · touch it · ${back(ours)}`;
      const urgent = ours.state !== 'home' || left <= 30000;
      syncObjectiveHud(`You ${c.score.player} – ${c.score.enemy} Raiders · first to ${R.CAPTURES}`, `${theirText} · ${ourText} · ${clockText(left)} left`, urgent, Math.round((1 - left / R.TIME_MS) * 100));
    }
    // Infiltrate and Destroy: the next target (or extraction), the disable and the clock.
    function syncInfiltrateHud() {
      const run = ff, inf = run.inf, R = FF_RULES.infiltrate;
      const left = Math.max(0, R.TIME_MS - Math.max(0, run.time - FF.INTRO_MS));
      if (run.phase === 'intro') { syncObjectiveHud(`Infiltrate and Destroy · ${inf.targets.length} targets`, `Moving in ${Math.ceil(run.timer / 1000)} · ${clockText(R.TIME_MS)} on the clock`, false, -1); return; }
      if (inf.alarm) { syncObjectiveHud('Extraction open · get out', `Extraction ${ffBearing(inf.extract)} · ${clockText(left)} left`, true, -1); return; }
      const t = inf.targets[inf.index];
      const title = `Target ${inf.index + 1} of ${inf.targets.length} · disable the terminal`;
      if (inf.disabling) { syncObjectiveHud(title, `Disabling ${Math.floor(inf.progress / R.DISABLE_MS * 100)}% · stay at the terminal · ${clockText(left)} left`, true, Math.round(inf.progress / R.DISABLE_MS * 100)); return; }
      const prompt = ffPrompt();
      syncObjectiveHud(title, `${prompt ? `${isMobile ? 'Use' : 'E'} · ${prompt}` : `Terminal ${ffBearing(t)}`} · extraction locked · ${clockText(left)} left`, left <= 30000, -1);
    }
    // FIREFIGHT's panel: the wave, what is left of it, and the next wave.
    function syncFirefightHud() {
      const run = ff;
      if (run.type === 'ctf') { syncCtfHud(); return; }
      if (run.type === 'infiltrate') { syncInfiltrateHud(); return; }
      const wave = run.waves[Math.min(run.wave, FF.WAVE_COUNT - 1)];
      const n = Math.min(run.wave + 1, FF.WAVE_COUNT);
      let title, meta, bar = -1;
      if (run.phase === 'intro') { title = `Wave 1 of ${FF.WAVE_COUNT} · ${wave.label}`; meta = `Hostiles inbound in ${Math.ceil(run.timer / 1000)}`; }
      else if (run.phase === 'intermission') {
        title = `Wave ${run.wave} of ${FF.WAVE_COUNT} cleared`;
        meta = `Restocked · ${wave.final ? 'final wave' : `wave ${n}`} in ${Math.ceil(run.timer / 1000)} s`;
        bar = Math.round((1 - run.timer / FF.INTERMISSION_MS) * 100);
      } else {
        title = wave.final ? `Final wave · ${wave.label}` : `Wave ${n} of ${FF.WAVE_COUNT} · ${wave.label}`;
        const left = firefightRemaining();
        meta = `${left} ${left === 1 ? 'hostile' : 'hostiles'} left · ${clockText(run.time)}`;
        bar = Math.round((1 - left / Math.max(1, wave.list.length)) * 100);
      }
      setCached('objective', title, v => { objectiveText.textContent = v; });
      setCached('meta', meta, v => { objectiveMeta.textContent = v; });
      setCached('urgent', Boolean(wave.final && run.phase === 'active'), v => { objectivePanel.dataset.urgent = String(v); });
      setCached('bar', bar, v => {
        objectiveBar.hidden = v < 0;
        objectiveBar.firstElementChild.style.width = `${Math.max(0, v)}%`;
      });
    }

    // Still-image scenes pause the simulation. Next advances, Skip (or
    // Escape) closes and replays the scene's essential lines as captions.
    function openScene(id, onDone = null, returnFocus = document.activeElement, from = null) {
      const data = STORY.SCENES[id];
      // A staged lead-in with no stills and no staging available goes
      // straight to the scene it leads into.
      if (data.staged && !data.frames.length && data.next && !stageReady(data.staged)) { stageLog.push({ id, fallback: 'skipped to ' + data.next }); return openScene(data.next, onDone, returnFocus, from); }
      // A chained scene with the same cue keeps the music running.
      if (!from || STORY.SCENES[from]?.music !== data.music) musicEntry.scene++;
      resetGameplayInput();
      const beats = data.frames.flatMap((frame, f) => frame.lines.map(line => ({ frame: f, line })));
      const fromPlay = gameState === 'play';
      // A staged scene plays in the engine when its art and every mark are
      // there; otherwise its still frames play, as for any scene.
      const stage = data.staged ? stagePlan(data.staged) : null;
      scene = { id, data, beats, index: -1, left: 0, onDone, returnFocus, stage, fallback: Boolean(data.staged && !stage), channel: null, voice: null };
      // The scene's lines open their own exchange; play's open channel ends here, quietly.
      if (story) { story.channel = null; story.voice = null; }
      gameState = 'scene';
      sceneTitle.textContent = data.title;
      reclaim(sceneLayer);
      sceneArt.removeAttribute('data-frame');
      sceneLayer.classList.toggle('staged', Boolean(stage));
      sceneLayer.hidden = false;
      // Into a story scene from play: up from black (a film's own dip is
      // already handing over when it opens one). A staged scene stays in
      // the room it was entered from: no dip.
      if (fromPlay && !curtainRun && !stage) dipCurtain('reveal');
      gameContainer.inert = true;
      menuLayer.inert = true;
      // A staged scene's caption stays hidden until its first line (no
      // text left over from an earlier scene while the actor walks in).
      sceneCaption.hidden = Boolean(stage);
      if (stage) stageAdvance(0);
      else showBeat(0);
      syncMenu();
      sceneNext.focus({ preventScroll: true });
    }

    // ---------------------------------------------------------------------
    // Staged scenes (story.js STAGED): declarative beats played over the
    // live room. The simulation is paused (gameState 'scene'), so enemies,
    // projectiles, encounter and objective timers all hold; the actors are
    // presentation only and never enter enemy AI, collision, drops or kill
    // credit. The camera frames marks and actors, then snaps back to the
    // player at the end.
    const STAGE_WALK = 1.9;       // world units per 1/60 s, a deliberate walk
    const STAGE_MOVE_MAX = 4000;  // a move that hasn't arrived by then snaps there
    const stageLog = [];
    function stageMark(def, spec) {
      if (!spec || !layout.authored) return null;
      const room = layout.rooms.find(r => r.id === def.room);
      if (!room) return null;
      let x, y;
      if (spec.anchor) {
        const a = storyPlan?.anchors[spec.anchor] || layout.anchors?.[spec.anchor];
        if (!a) return null;
        x = a.x + (spec.dx || 0); y = a.y;
      } else if (spec.room) {
        x = spec.room === 'right' ? room.x1 - 32 - (spec.dx || 0) : room.x0 + (spec.dx || 0); y = spec.floor ?? room.floor;
      } else return null;
      // Room-local and standable: inside the room, on a walkable floor there.
      if (roomAt(x + 16, y)?.id !== room.id) return null;
      if (!layout.regions.some(r => Math.abs(r.y - y) < 1 && x >= r.x0 - 0.5 && x + 32 <= r.x1 + 0.5)) return null;
      return { x, y };
    }
    // Art for an actor: the Commando's atlas, or a faction's expansion sheet.
    const actorArt = sprite => sprite === 'player' ? Boolean(atlases.player && clipFrame('player', 'idle') && clipFrame('player', 'crouch'))
      : sprite === 'squad-leader' ? Boolean(leaderArt) : Boolean(expansionArt[sprite]);
    // Nothing solid (a wall, a crate, a bulkhead) across a walk at body height.
    function stagePathClear(x0, x1, feet) {
      const lo = Math.min(x0, x1), hi = Math.max(x0, x1) + 32;
      return !obstacles.some(ob => ob.x < hi && ob.x + ob.width > lo && ob.y < feet - 2 && ob.y + ob.height > feet - 40);
    }
    // Would this staging play right now? (Planned without side effects.)
    function stageReady(id) {
      const before = stageLog.length;
      const plan = stagePlan(id);
      stageLog.length = before;
      return Boolean(plan);
    }
    function stagePlan(id) {
      const def = STORY.STAGED?.[id];
      const fail = why => { stageLog.push({ id, fallback: why }); return null; };
      if (!def) return fail('no staging');
      for (const a of Object.values(def.actors)) if (!actorArt(a.sprite)) return fail('actor art');
      const marks = {};
      for (const [name, spec] of Object.entries(def.marks)) {
        marks[name] = stageMark(def, spec);
        if (!marks[name]) return fail('mark ' + name);
      }
      // 'player': where the player stands, when that is in the room on its floor.
      const here = { x: player.x, y: player.y + player.height };
      const inRoom = roomAt(here.x + 16, here.y)?.id === def.room && layout.regions.some(r => Math.abs(r.y - here.y) < 1 && here.x >= r.x0 - 0.5 && here.x + 32 <= r.x1 + 0.5);
      marks.player = inRoom ? here : null;
      const actors = Object.fromEntries(Object.entries(def.actors).map(([name, a]) => [name, { ...a, x: 0, y: 0, facing: player.facing || 1, pose: 'idle', visible: false, t: 0 }]));
      // Every walk is checked before anything plays: on one floor, and
      // clear of walls (so no actor walks into one).
      const at = {};
      for (const b of def.beats) {
        if (b.do === 'reveal') at[b.actor] = marks[b.at] || marks[b.or];
        if ((b.do === 'move' || b.do === 'exit') && at[b.actor]) {
          const to = marks[b.to];
          if (Math.abs(to.y - at[b.actor].y) > 1 || !stagePathClear(at[b.actor].x, to.x, to.y)) return fail('path ' + b.actor + ' to ' + b.to);
          at[b.actor] = to;
        }
      }
      stageLog.push({ id, staged: true });
      return { id, def, marks, actors, i: 0, t: 0, shown: -1, said: new Set(), marker: null, cam: null, openRoom: roomAt(player.x + 16, player.y + player.height)?.id || null };
    }
    const stagePoint = (st, ref) => st.actors[ref] ? { x: st.actors[ref].x, y: st.actors[ref].y } : st.marks[ref];
    // One beat. Returns true once it is finished.
    function stageBeat(st, beat, ms) {
      st.t += ms;
      const actor = beat.actor && st.actors[beat.actor];
      switch (beat.do) {
        case 'reveal': {
          const at = st.marks[beat.at] || st.marks[beat.or];
          Object.assign(actor, { x: at.x, y: at.y, visible: true, pose: 'idle' });
          return true;
        }
        case 'frame': {
          const p = stagePoint(st, beat.on);
          st.cam = { x: p.x + 16, y: p.y };
          // Where the camera can't lift a floor clear of the caption (the
          // world's lowest deck), the caption moves to the top instead.
          const ty = clamp(p.y - viewHeight * 0.6, 0, maxViewY);
          sceneLayer.classList.toggle('caption-top', (p.y - ty) / viewHeight > 0.68);
          return true;
        }
        case 'move': {
          const to = st.marks[beat.to];
          const dx = to.x - actor.x;
          const step = STAGE_WALK * ms / (1000 / 60);
          if (Math.abs(dx) <= step || st.t >= STAGE_MOVE_MAX) { actor.x = to.x; actor.y = to.y; actor.pose = 'idle'; return true; }
          actor.facing = Math.sign(dx);
          actor.x += Math.sign(dx) * step;
          actor.pose = 'run';
          return false;
        }
        case 'turn': {
          const p = beat.face === 'player' ? { x: player.x } : st.marks[beat.face];
          actor.facing = beat.face === 'left' ? -1 : beat.face === 'right' ? 1 : (p && Math.sign(p.x - actor.x)) || actor.facing;
          return true;
        }
        case 'pose': if (actor.pose !== beat.pose) { actor.pose = beat.pose; actor.poseAt = performance.now(); } return !beat.hold || st.t >= beat.hold;
        case 'hide': actor.visible = false; return true;
        case 'await': {
          const m = st.marks[beat.mark];
          if (m.x + 32 > camera.x + 16 && m.x < camera.x + viewWidth - 16) return true;
          if (st.t >= beat.ms) { st.abort = true; return true; }
          return false;
        }
        case 'exit': {
          st.t -= ms;
          const done = stageBeat(st, { ...beat, do: 'move' }, ms);
          if (done) actor.visible = false;
          return done;
        }
        case 'wait': return st.t >= beat.ms;
        // A story sound, once. With `clear`, it waits (at most that many ms)
        // until no line is on screen or waiting, so it never covers dialogue;
        // still busy then, it stays silent.
        case 'speak': say(beat.lines || []); return true;
        case 'sfx': {
          const busy = Boolean(story?.caption || story?.queue.length);
          if (beat.clear && busy && st.t < beat.clear) return false;
          if (!busy || !beat.clear) storySfx([beat.id]);
          return true;
        }
        // Walk-and-talk: hold until that line is in the comms panel (or has
        // played); after `ms` carry on regardless, so a staging never stalls.
        case 'cue': return story?.caption?.line.id === beat.line || Boolean(story?.heard.has(beat.line)) || st.t >= (beat.ms ?? 8000);
        case 'say': {
          const index = st.i;
          if (st.shown !== index) {
            st.shown = index;
            const line = lineFor(beat.line);
            lineSfx(line, scene);
            fillCaption(sceneCaption, line);
            sceneCaption.hidden = false;
            st.wait = lineDuration(line) + 700;
            st.marker = beat.by ? { actor: beat.by } : beat.at ? { mark: beat.at, recording: true } : null;
            if (scene) scene.shownAt = performance.now();
          }
          // The line stays until Next (stageAdvance with `next`); it never times out.
          return false;
        }
        default: return true;
      }
    }
    // Run beats until one is still under way. Next (`next`) finishes the
    // line on screen, then plays every non-speaking beat up to the next
    // line at once (walks arrive, holds end), and shows that line.
    function stageAdvance(ms, next = false) {
      const st = scene?.stage;
      if (!st) return;
      const beats = st.def.beats;
      if (next) {
        const beat = beats[st.i];
        if (beat?.do === 'say' && st.shown === st.i) { st.said.add(beat.line); st.i++; st.t = 0; }
        for (let guard = 0; guard < 64; guard++) {
          const b = beats[st.i];
          if (!b) { closeScene(false); return; }
          if (b.do === 'say') { stageBeat(st, b, 0); break; }
          stageBeat(st, b, Infinity);
          st.i++; st.t = 0;
        }
      } else {
        let budget = ms;
        for (let guard = 0; guard < 64; guard++) {
          const b = beats[st.i];
          // The last beat played: it holds on Continue.
          if (!b) { st.end = true; break; }
          if (!stageBeat(st, b, budget)) break;
          st.i++; st.t = 0; budget = 0;
        }
      }
      if (scene?.stage === st) sceneNext.textContent = beats.slice(st.i + 1).some(b => b.do === 'say') ? 'Next' : 'Continue';
    }
    // The camera eases onto the framed point; reduced motion cuts.
    function stageCamera(ms) {
      const st = scene?.stage;
      if (!st?.cam) return;
      const tx = clamp(st.cam.x - viewWidth / 2, 0, worldWidth - viewWidth);
      // The floor sits at ~60% of the view: actor and remains stay above the caption.
      const ty = clamp(st.cam.y - viewHeight * 0.6, 0, maxViewY);
      const k = motionOff() ? 1 : 1 - Math.exp(-ms / 220);
      camera.x += (tx - camera.x) * k;
      camera.y += (ty - camera.y) * k;
    }
    // One presentation actor: the Commando with the player's clips (idle,
    // walk, crouch, hands at work), a faction actor with its sheet (idle,
    // walk, its windup as a gesture).
    function drawActor(a) {
      const now = performance.now();
      if (a.sprite === 'player') {
        const key = player.weapon;
        const get = (name, loop) => clipFrame('player', name, now, loop);
        const frame = a.pose === 'crouch' ? get('crouch', true) : a.pose === 'run' ? ((key === 'rifle' && get('rifleRun', true)) || get('run', true))
          : a.pose === 'work' ? (get(key + 'Reload', true) || get('idle', true)) : (get(key + 'Fire') || get('idle', true));
        if (!drawSprite('player', frame, a.x + 16, a.y, a.facing, ACTOR_SCALE, 0)) { ctx.fillStyle = '#0077ff'; ctx.fillRect(a.x, a.y - 32, 32, 32); }
        return;
      }
      if (a.sprite === 'squad-leader') { drawLeader(a, now); return; }
      const art = expansionArt[a.sprite];
      if (!art) return;
      const cycle = (frames, loop = true) => { const total = frames.reduce((n, f) => n + f.ms, 0); let t = loop ? now % total : now; for (const f of frames) { if (t < f.ms) return f; t -= f.ms; } return frames.at(-1); };
      const frame = a.pose === 'run' ? cycle(art.clips.walk) : a.pose === 'gesture' ? cycle(art.clips.special.slice(0, art.trigger)) : art.clips.idle[0];
      const body = EXPANSION[a.sprite]?.body || [32, 32];
      drawExpansionFrame(a.sprite, frame, a.x + body[0] / 2, a.y, a.facing);
    }
    // The Squad Leader: walk while moving; a pose names its clip (idle,
    // alert, hold, go, radio, beckon, ready, crouch, brace, rise), and
    // 'gesture' is his "go". Frames stand on the boot sole.
    function drawLeader(a, now) {
      const art = leaderArt;
      if (!art) return;
      const name = a.pose === 'run' ? 'walk' : a.pose === 'gesture' ? 'go' : art.clips[a.pose] ? a.pose : 'idle';
      const frames = art.clips[name];
      const total = frames.reduce((n, f) => n + f.ms, 0);
      let t = (now - (a.poseAt || 0)) % total;
      let frame = frames[0];
      for (const f of frames) { if (t < f.ms) { frame = f; break; } t -= f.ms; }
      const [sx, sy, w, h] = frame.rect;
      const [ox, oy] = frame.origin;
      ctx.save();
      ctx.translate(a.x + 16, a.y);
      ctx.scale(a.facing || 1, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(art.image, sx, sy, w, h, -ox * art.scale, -oy * art.scale, w * art.scale, h * art.scale);
      ctx.restore();
    }
    // A small chevron over a present speaker (the Commando here).
    function drawSpeakerChevron(x, y) {
      ctx.save();
      ctx.globalAlpha = 0.9;
      ctx.fillStyle = '#f4c37b';
      ctx.beginPath(); ctx.moveTo(x - 4, y - 5); ctx.lineTo(x + 4, y - 5); ctx.lineTo(x, y); ctx.closePath(); ctx.fill();
      ctx.restore();
    }
    function drawStageActors() {
      const st = scene?.stage;
      if (!st) return;
      for (const a of Object.values(st.actors)) if (a.visible) drawActor(a);
      // A restrained speaker marker: a small chevron over the speaking actor,
      // or a REC tag over the source of a recording.
      const m = st.marker;
      if (!m) return;
      const p = m.actor ? st.actors[m.actor] : st.marks[m.mark];
      if (!p || (m.actor && !p.visible)) return;
      const x = p.x + 16, y = p.y - (m.actor ? 58 : 30);
      if (!m.recording) { drawSpeakerChevron(x, y); return; }
      ctx.save();
      ctx.globalAlpha = 0.9;
      if (m.recording) {
        ctx.font = font(700, 8);
        ctx.textAlign = 'center';
        const w = ctx.measureText('REC').width + 12;
        ctx.fillStyle = 'rgba(8,12,16,0.82)';
        ctx.fillRect(x - w / 2, y - 9, w, 12);
        ctx.fillStyle = '#7fe0c5';
        ctx.beginPath(); ctx.arc(x - w / 2 + 5, y - 3, 2, 0, Math.PI * 2); ctx.fill();
        ctx.fillText('REC', x + 3, y);
      }
      ctx.restore();
    }

    // ---- Walk-and-talk stagings (STAGED entries with `ambient`): started
    // by a story trigger's `stage`, once (fired triggers are saved with a
    // checkpoint, so a reload never replays one). They run in simulation
    // time alongside play: no camera, no pause, no input change; the lines
    // are the trigger's own, in the comms panel as ever. Their actors are
    // drawn only: no AI, collision, drops or credit.
    let ambient = [];
    function startAmbient(id) {
      const def = STORY.STAGED?.[id];
      if (!def?.ambient || !story) return false;
      const marks = {};
      for (const [name, spec] of Object.entries(def.marks)) { marks[name] = stageMark(def, spec); if (!marks[name]) { stageLog.push({ id, fallback: 'mark ' + name }); return false; } }
      for (const a of Object.values(def.actors)) if (!actorArt(a.sprite)) { stageLog.push({ id, fallback: 'actor art' }); return false; }
      const at = {};
      for (const b of def.beats) {
        if (b.do === 'reveal') at[b.actor] = marks[b.at];
        if ((b.do === 'move' || b.do === 'exit') && at[b.actor]) {
          if (Math.abs(marks[b.to].y - at[b.actor].y) > 1 || !stagePathClear(at[b.actor].x, marks[b.to].x, marks[b.to].y)) { stageLog.push({ id, fallback: 'path ' + b.actor }); return false; }
          at[b.actor] = marks[b.to];
        }
      }
      const actors = Object.fromEntries(Object.entries(def.actors).map(([name, a]) => [name, { ...a, x: 0, y: 0, facing: -1, pose: 'idle', visible: false }]));
      ambient.push({ id, def, marks, actors, i: 0, t: 0, shown: -1, said: new Set() });
      stageLog.push({ id, ambient: true });
      return true;
    }
    function updateAmbient(dt) {
      for (const st of [...ambient]) {
        let budget = dt;
        for (let guard = 0; guard < 32; guard++) {
          const b = st.def.beats[st.i];
          if (!b) { ambient.splice(ambient.indexOf(st), 1); stageLog.push({ id: st.id, ended: true }); break; }
          if (b.do === 'say' || b.do === 'frame') { st.i++; continue; }
          if (!stageBeat(st, b, budget)) break;
          if (st.abort) { ambient.splice(ambient.indexOf(st), 1); stageLog.push({ id: st.id, ended: true, unseen: true }); break; }
          st.i++; st.t = 0; budget = 0;
        }
      }
    }
    function drawAmbientActors() {
      for (const st of ambient) for (const a of Object.values(st.actors)) {
        if (!a.visible) continue;
        drawActor(a);
        // A named actor speaking in the comms panel gets the speaker chevron.
        if (a.speaker && gameState === 'play' && story?.caption?.line.speaker === a.speaker && !captionBox.hidden) drawSpeakerChevron(a.x + 16, a.y - 60);
      }
    }

    // Missing story art falls back to an existing environment image.
    function setSceneArt(frame) {
      if (sceneArt.dataset.frame === frame.art) return;
      // A new frame within the scene crossfades from black.
      if (sceneArt.dataset.frame && !motionOff()) { sceneArt.style.setProperty('--enter-ms', `${VEIL_MS.art}ms`); restartClass(sceneArt, 'is-entering'); }
      sceneArt.dataset.frame = frame.art;
      sceneArt.hidden = false;
      sceneArt.onerror = () => {
        if (sceneArt.dataset.frame !== frame.art) return;
        if (frame.fallback && !sceneArt.src.endsWith(frame.fallback)) sceneArt.src = frame.fallback;
        else sceneArt.hidden = true;
      };
      sceneArt.src = frame.art;
    }

    function showBeat(index) {
      const previous = scene.index >= 0 ? scene.beats[scene.index] : null;
      scene.index = index;
      const beat = scene.beats[index];
      setSceneArt(scene.data.frames[beat.frame]);
      // A new frame plays its cues once; each beat plays its line's cue.
      if (!previous || previous.frame !== beat.frame) storySfx(scene.data.frames[beat.frame].sfx);
      const line = lineFor(beat.line);
      lineSfx(line, scene);
      fillCaption(sceneCaption, line);
      scene.left = lineDuration(line) + 900;
      scene.shownAt = performance.now();
      sceneNext.textContent = index === scene.beats.length - 1 ? 'Continue' : 'Next';
    }

    function advanceScene() {
      if (!scene) return;
      if (scene.stage) { stageAdvance(0, true); return; }
      if (scene.index + 1 < scene.beats.length) showBeat(scene.index + 1);
      else closeScene(false);
    }

    function closeSceneView(instant = false) {
      const closed = scene;
      scene = null;
      // Back to play: the scene fades fast over the live game.
      if (instant) { reclaim(sceneLayer, false); sceneLayer.hidden = true; } else fadeAway(sceneLayer, VEIL_MS.fast);
      if (closed?.stage) sceneLayer.classList.remove('staged', 'caption-top');
      gameContainer.inert = false;
      menuLayer.inert = false;
      return closed;
    }

    function closeScene(skipped) {
      if (!scene) return;
      // Scene cues (and anything delayed or still sounding) stop with it.
      stopStorySfx();
      const closed = closeSceneView();
      // A scene that ends by itself closes its exchange (Skip cuts everything).
      if (!skipped) closeChannel(closed);
      gameState = 'play';
      resetGameplayInput();
      // A staged scene hands back where its actor stands (a checked,
      // room-local floor spot), with the camera back on the player.
      if (closed.stage) {
        // (Only within the room the player was already in: never across a gate.)
        const a = Object.values(closed.stage.actors).find(x => x.sprite === 'player' && x.visible && roomAt(x.x + 16, x.y)?.id === closed.stage.openRoom);
        if (a) { player.x = a.x; player.y = a.y - player.height; player.vx = player.vy = 0; player.onGround = true; player.facing = a.facing; player.isDucking = false; }
        snapCamera();
        camera.y = cameraTargetY();
        // Every line it finished counts as heard (gated anchors open).
        if (story) for (const id of closed.stage.said) story.heard.add(id);
        if (!skipped && story) for (const b of closed.stage.def.beats) if (b.do === 'say') story.heard.add(b.line);
      } else if (!skipped && story && closed.fallback) for (const id of sceneLines(closed.id)) story.heard.add(id);
      stageLog.push({ id: closed.id, closed: skipped ? 'skip' : 'complete' });
      // Skipped: the scene's essential lines play first, before anything
      // queued during it (a staged scene's only those it hadn't finished).
      if (skipped && story) {
        const queued = story.queue;
        story.queue = [];
        say((closed.data.essential || []).filter(id => !closed.stage?.said.has(id)), true);
        story.queue.push(...queued);
      }
      // A scene with `next` hands over to that scene (the reveal or launch
      // stills after a staged lead-in); the last one runs the callback.
      if (closed.data.next && STORY.SCENES[closed.data.next]) { openScene(closed.data.next, closed.onDone, closed.returnFocus, closed.id); return; }
      const back = closed.returnFocus;
      if (back?.isConnected && back !== document.body && !sceneLayer.contains(back)) back.focus({ preventScroll: true });
      else if (sceneLayer.contains(document.activeElement)) document.activeElement.blur();
      syncMenu();
      closed.onDone?.();
    }

    // Just after a film closes, a second tap or press meant for the film's
    // Skip must not also skip or advance the scene it opened.
    function sceneGuarded() {
      return performance.now() - filmClosedAt < filmHandoffGuardMs();
    }
    // An ignored tap must not leave focus on Skip either.
    // A pointer click counts only if its press began on this scene's own
    // controls: a late click from taps aimed at the film's Skip (which sat
    // in the same place) never presses the scene's. Keyboard and assistive
    // clicks (detail 0) need no press.
    for (const btn of [sceneNext, sceneSkip]) btn.addEventListener('pointerdown', () => { if (scene && !sceneGuarded()) scene.pressed = btn; });
    const sceneClick = (btn, event) => !sceneGuarded() && (event.detail === 0 || scene?.pressed === btn);
    sceneNext.addEventListener('click', event => { if (sceneClick(sceneNext, event) && performance.now() - (scene?.shownAt || 0) >= TALK_PRESS_GUARD_MS) advanceScene(); });
    sceneSkip.addEventListener('click', event => {
      if (sceneClick(sceneSkip, event)) closeScene(true);
      else sceneNext.focus({ preventScroll: true });
    });
    // Keep keyboard focus inside the open scene.
    document.addEventListener('keydown', e => {
      if (e.key !== 'Tab' || !scene) return;
      e.preventDefault();
      const items = [sceneNext, sceneSkip];
      const i = items.indexOf(document.activeElement);
      items[(i + (e.shiftKey ? -1 : 1) + items.length) % items.length].focus();
    });


    // ---------------------------------------------------------------------
    // Visual handoffs. The game state always changes at once, with one owner
    // per change (finishFilm, closeScene, openScene, syncMenu); these only
    // dress it, so a Skip, ended, error or visibility event arriving with
    // another can't complete anything twice. An outgoing layer stays up as
    // an inert ghost and fades; the curtain dips through black above it.
    // Timers end every one (animationend can be absent), a new curtain
    // settles the old one at once, and with reduced effects, reduced motion
    // or a hidden tab there is no motion at all.
    const curtainEl = document.getElementById('curtain');
    const VEIL_MS = { dip: 760, reveal: 460, fast: 160, art: 260, video: 460 };
    const veilLog = [];
    const ghosts = new Map();   // layer → { timer, onGone }
    let curtainRun = null;      // { kind, timers, ghost }
    const motionOff = () => effectsReduced() || document.hidden;

    function restartClass(el, cls) {
      el.classList.remove(cls);
      void el.offsetWidth;   // restart the animation
      el.classList.add(cls);
    }
    // An outgoing layer: inert, unannounced and fading; hidden by a timer.
    function fadeAway(el, ms = VEIL_MS.fast, onGone = null) {
      reclaim(el, false);
      if (el.contains(document.activeElement)) document.activeElement.blur();
      const gone = () => {
        ghosts.delete(el);
        el.hidden = true;
        el.inert = false;
        el.removeAttribute('aria-hidden');
        el.classList.remove('is-leaving');
        el.style.removeProperty('--leave-ms');
        onGone?.();
      };
      if (motionOff() || el.hidden) { gone(); return; }
      el.inert = true;
      el.setAttribute('aria-hidden', 'true');
      el.style.setProperty('--leave-ms', `${ms}ms`);
      restartClass(el, 'is-leaving');
      ghosts.set(el, { timer: setTimeout(gone, ms + 40), gone });
      veilLog.push({ kind: 'fade', layer: el.id, at: Math.round(performance.now()) });
    }
    // A layer coming back while its ghost still fades: stop the fade, keep it
    // up and live (or, with `finish`, run the fade's end now).
    function reclaim(el, keep = true) {
      const g = ghosts.get(el);
      if (!g) return;
      clearTimeout(g.timer);
      ghosts.delete(el);
      if (!keep) { g.gone(); return; }
      el.inert = false;
      el.removeAttribute('aria-hidden');
      el.classList.remove('is-leaving');
      el.style.removeProperty('--leave-ms');
    }
    function settleCurtain() {
      const run = curtainRun;
      if (!run) return;
      curtainRun = null;
      run.timers.forEach(clearTimeout);
      if (run.ghost) reclaim(run.ghost, false);
      curtainEl.hidden = true;
      curtainEl.removeAttribute('data-kind');
      curtainEl.removeAttribute('data-dark');
    }
    // 'dip': to black over `ghost` (which goes once covered), then up into
    // the new state. 'reveal': from black up into it. Taps while it is dark
    // land on the curtain, never on the destination's controls.
    function dipCurtain(kind, ghost = null, onGhostGone = null) {
      settleCurtain();
      if (ghost) {
        reclaim(ghost, false);
        ghost.inert = true;
        ghost.setAttribute('aria-hidden', 'true');
        if (ghost.contains(document.activeElement)) document.activeElement.blur();
        ghosts.set(ghost, { timer: null, gone: () => { ghosts.delete(ghost); ghost.hidden = true; ghost.inert = false; ghost.removeAttribute('aria-hidden'); onGhostGone?.(); } });
      }
      if (motionOff()) { if (ghost) reclaim(ghost, false); return; }
      const total = kind === 'dip' ? VEIL_MS.dip : VEIL_MS.reveal;
      const covered = kind === 'dip' ? Math.round(total * 0.36) : 0;
      const light = kind === 'dip' ? Math.round(total * 0.52) : 120;
      curtainEl.hidden = false;
      curtainEl.dataset.kind = kind;
      curtainEl.dataset.dark = 'true';
      curtainEl.style.setProperty('--t-dip', `${VEIL_MS.dip}ms`);
      restartClass(curtainEl, 'run');
      const run = { kind, ghost, timers: [] };
      curtainRun = run;
      if (ghost) run.timers.push(setTimeout(() => { if (curtainRun === run) { run.ghost = null; reclaim(ghost, false); } }, covered));
      run.timers.push(setTimeout(() => { if (curtainRun === run) curtainEl.dataset.dark = 'false'; }, light));
      run.timers.push(setTimeout(() => { if (curtainRun === run) settleCurtain(); }, total + 40));
      veilLog.push({ kind, ghost: ghost?.id || null, at: Math.round(performance.now()) });
    }
    // A hidden tab ends every handoff where it was going.
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) return;
      settleCurtain();
      for (const el of [...ghosts.keys()]) reclaim(el, false);
    });
    window.commandoVeil = { log: veilLog, busy: () => Boolean(curtainRun) || ghosts.size > 0, ghosts: () => [...ghosts.keys()].map(el => el.id), curtain: () => curtainRun?.kind || null };

    // ---------------------------------------------------------------------
    // Stage-entry films. The video loads only when its entry starts and is
    // released when it closes. Combat, objectives and timers stay paused
    // (the state is not 'play'). Ending, Skip, an error, a blocked start or
    // a stall all close it the same way, and the stage opening runs once.
    const filmLayer = document.getElementById('stage-film');
    const filmVideo = filmLayer.querySelector('.film-video');
    const filmTitle = document.getElementById('film-title');
    const filmCaption = filmLayer.querySelector('.film-caption');
    const filmSkip = document.getElementById('film-skip');
    // No first frame after this long (slow network, missing file that never
    // errors) or no progress for this long while visible: carry on.
    const FILM_START_MS = 8000;
    const FILM_STALL_MS = 5000;
    // Until the handoff dip has revealed the scene (or 400 ms without
    // motion): the scene's Skip sits where the film's was, so spam meant for
    // one never presses the other.
    const filmHandoffGuardMs = () => (motionOff() ? 400 : VEIL_MS.dip + 60);
    let film = null;
    let playStarted = false;
    let filmClosedAt = -Infinity;
    const filmLog = [];

    // The clip carries score and effects, so it follows the louder of the
    // Music and Sound effects levels; both off plays it muted.
    function filmVolume() {
      const musicLevel = SETTINGS.audio ? AUDIO_LEVELS[SETTINGS.musicLevel] : 0;
      const sfxLevel = SETTINGS.sfx ? AUDIO_LEVELS[SETTINGS.sfxLevel] : 0;
      return 0.8 * Math.max(musicLevel, sfxLevel);
    }

    function openFilm(id, onDone) {
      const data = STORY.FILMS[id];
      stopStorySfx();
      resetGameplayInput();
      const now = performance.now();
      film = { id, data, onDone, progressAt: now, lastTime: -1, started: false, caption: null, ended: false };
      filmSkip.textContent = 'Skip';
      filmSkip.classList.remove('primary-button');
      gameState = 'cinematic';
      filmTitle.textContent = data.title;
      filmCaption.hidden = true;
      const volume = filmVolume();
      filmVideo.volume = Math.min(1, volume);
      filmVideo.muted = volume === 0;
      reclaim(filmLayer);
      filmVideo.src = data.src;
      filmLayer.hidden = false;
      // From black: the menu is already gone; the footage fades up.
      if (!motionOff()) restartClass(filmVideo, 'is-entering');
      gameContainer.inert = true;
      menuLayer.inert = true;
      syncMenu();
      filmSkip.focus({ preventScroll: true });
      playFilm();
    }

    function playFilm() {
      if (!film || document.hidden) return;
      const current = film;
      filmVideo.play()?.catch(err => {
        if (film !== current) return;
        // Paused by a tab hide before it started: resumes on return.
        if (err?.name === 'AbortError') return;
        // Sound not allowed without a gesture: try once more, muted.
        if (err?.name === 'NotAllowedError' && !filmVideo.muted) {
          filmVideo.muted = true;
          playFilm();
          return;
        }
        finishFilm(err?.name === 'NotAllowedError' ? 'blocked' : 'error');
      });
    }

    function finishFilm(reason) {
      if (!film) return;
      const done = film;
      film = null;
      filmClosedAt = performance.now();
      filmLog.push({ id: done.id, reason, at: Math.round(filmVideo.currentTime * 1000) / 1000 });
      filmVideo.pause();
      // The last frame dips to black (an inert ghost), then the media is
      // released; whatever the film opens is already live underneath.
      const release = () => {
        if (film) return;   // a new film has the element now
        filmVideo.removeAttribute('src');
        filmVideo.load();
        filmVideo.classList.remove('is-entering');
      };
      filmCaption.hidden = true;
      dipCurtain('dip', filmLayer, release);
      gameContainer.inert = false;
      menuLayer.inert = false;
      if (filmLayer.contains(document.activeElement)) document.activeElement.blur();
      gameState = 'play';
      resetGameplayInput();
      syncMenu();
      done.onDone?.();
    }

    // Called each frame while a film is up: stall watch and captions.
    function updateFilm(now) {
      if (document.hidden || film.ended) { film.progressAt = now; return; }
      const t = filmVideo.currentTime;
      if (t !== film.lastTime) {
        film.lastTime = t;
        film.progressAt = now;
        if (t > 0) film.started = true;
      } else if (now - film.progressAt > (film.started ? FILM_STALL_MS : FILM_START_MS)) {
        finishFilm(film.started ? 'stall' : 'timeout');
        return;
      }
      const cue = (film.data.captions || []).find(c => t >= c.start && t < c.end) || null;
      if (cue !== film.caption) {
        film.caption = cue;
        filmCaption.hidden = !cue;
        if (cue) fillCaption(filmCaption, { speaker: cue.speaker, text: cue.text });
      }
    }

    // Played to the end: the last frame holds on Continue before the action starts.
    filmVideo.addEventListener('ended', () => {
      if (!film || film.ended) return;
      film.ended = true;
      filmSkip.textContent = 'Continue';
      filmSkip.classList.add('primary-button');
      filmSkip.focus({ preventScroll: true });
    });
    // A play request that settles after its film closed must not leave the element playing.
    filmVideo.addEventListener('play', () => { if (!film) filmVideo.pause(); });
    filmVideo.addEventListener('error', () => { if (film && filmVideo.getAttribute('src')) finishFilm('error'); });
    filmSkip.addEventListener('click', () => finishFilm(film?.ended ? 'ended' : 'skip'));
    // A hidden tab pauses the film; it resumes where it was on return.
    document.addEventListener('visibilitychange', () => {
      if (!film) return;
      if (document.hidden) filmVideo.pause();
      else { film.progressAt = performance.now(); playFilm(); }
    });
    document.addEventListener('keydown', e => {
      // A held Enter or Space (the press that chose Continue, or Next)
      // must not click straight through a film or a scene.
      if (e.repeat && (film || scene) && (e.key === 'Enter' || e.key === ' ')) e.preventDefault();
      if (e.key === 'Tab' && film) {
        e.preventDefault();
        filmSkip.focus();
      }
    }, true);
    window.commandoFilm = { log: filmLog, open: () => film && { id: film.id, src: film.data.src, started: film.started }, video: filmVideo };

    function drawStory(view) {
      if (!story) return;
      const reduced = effectsReduced();
      const now = performance.now();
      for (const door of story.closedDoors) {
        // Drawn at the connector's own size (the solid may rise above it).
        const s = door.solid.vis ? { ...door.solid, ...door.solid.vis } : door.solid;
        if (!onScreen(view, s.x, s.y, s.width, s.height)) continue;
        ctx.fillStyle = '#18212d';
        ctx.fillRect(s.x, s.y, s.width, s.height);
        ctx.fillStyle = 'rgba(244,195,123,0.55)';
        for (let y = s.y + 10; y < s.y + s.height; y += 30) ctx.fillRect(s.x + 2, y, s.width - 4, 6);
        // Status lights at each deck the door spans.
        ctx.fillStyle = '#ff9f86';
        for (const deck of [...DECK_Y, 108]) if (deck - 52 >= s.y && deck <= s.y + s.height + 1) ctx.fillRect(s.x + s.width / 2 - 2, deck - 52, 4, 4);
      }
      // Encounter locks read differently from story doors: a red energy
      // barrier between two posts that fades out when the fight is over.
      for (const door of story.locks || []) {
        const s = door.solid.vis ? { ...door.solid, ...door.solid.vis } : door.solid;
        if (!onScreen(view, s.x, s.y, s.width, s.height)) continue;
        const pulse = effectsReduced() ? 0.6 : 0.5 + 0.25 * Math.sin(performance.now() / 180);
        ctx.fillStyle = `rgba(255,96,76,${0.22 + pulse * 0.25})`;
        ctx.fillRect(s.x + 3, s.y, s.width - 6, s.height);
        ctx.fillStyle = `rgba(255,170,150,${0.5 + pulse * 0.4})`;
        for (let y = s.y + 6; y < s.y + s.height; y += 14) ctx.fillRect(s.x + 3, y, s.width - 6, 2);
        ctx.fillStyle = '#2a1416';
        ctx.fillRect(s.x, s.y, 3, s.height);
        ctx.fillRect(s.x + s.width - 3, s.y, 3, s.height);
      }
      const step = story.data.steps[story.step];
      const active = new Set(activeAnchors());
      const holding = step?.type === 'hold' ? step.anchor : null;
      if (holding) {
        const a = storyPlan.anchors[holding];
        const zone = story.data.anchors[holding].zone || 140;
        const progress = Math.min(1, story.hold / (step.seconds * 1000));
        ctx.fillStyle = 'rgba(138,221,223,0.16)';
        ctx.fillRect(a.x + 16 - zone, a.y - 4, zone * 2, 4);
        ctx.fillStyle = 'rgba(138,221,223,0.75)';
        ctx.fillRect(a.x + 16 - zone, a.y - 4, zone * 2 * progress, 4);
      }
      for (const [id, a] of Object.entries(storyPlan.anchors)) {
        if (!onScreen(view, a.x - 20, a.y - 100, 84, 100)) continue;
        const def = story.data.anchors[id];
        const live = active.has(id) || holding === id;
        const color = live ? '#f4c37b' : (story.done.has(id) ? '#8fd486' : '#6f8197');
        if (def.kind === 'remains') {
          const remains = storyProps[def.art];
          if (remains) {
            const width = 64;
            const height = width * remains.naturalHeight / remains.naturalWidth;
            ctx.drawImage(remains, a.x, a.y - height, width, height);
          } else {
            ctx.fillStyle = '#3a4350';
            ctx.fillRect(a.x + 2, a.y - 7, 28, 7);
            ctx.fillStyle = '#56606d';
            ctx.fillRect(a.x + 24, a.y - 10, 8, 8);
            ctx.fillStyle = color;
            ctx.fillRect(a.x + 8, a.y - 9, 4, 3);
          }
        } else {
          const wide = def.kind === 'archive';
          if (def.kind === 'switch') {
            ctx.fillStyle = '#3b4a55';
            ctx.fillRect(a.x + 15, a.y - 96, 3, 70);
            const blink = reduced || Math.floor(now / 520) % 2 === 0;
            ctx.fillStyle = blink ? '#ff6b5e' : '#5a2b28';
            ctx.fillRect(a.x + 13, a.y - 100, 7, 5);
          }
          ctx.fillStyle = wide ? '#5b4a33' : '#243243';
          ctx.fillRect(a.x + (wide ? -4 : 6), a.y - (wide ? 20 : 28), wide ? 40 : 20, wide ? 20 : 28);
          ctx.fillStyle = color;
          ctx.fillRect(a.x + (wide ? 4 : 9), a.y - (wide ? 16 : 25), wide ? 24 : 14, wide ? 4 : 9);
        }
        if (live && !story.done.has(id)) {
          const bob = reduced ? 0 : Math.sin(now / 240) * 2;
          const cx = a.x + 16;
          const top = a.y - 46 + bob;
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.moveTo(cx - 5, top);
          ctx.lineTo(cx + 5, top);
          ctx.lineTo(cx, top + 6);
          ctx.closePath();
          ctx.fill();
          if (story.near === id) {
            ctx.font = font(700, 9, 'display');
            ctx.textAlign = 'center';
            ctx.fillStyle = '#ffe3b8';
            ctx.fillText(isMobile ? 'USE' : 'E', cx, top - 4);
            ctx.textAlign = 'left';
          }
        }
      }
    }

    // The nav region (structural walkable surface) under a body, projecting
    // down through cover or air to the highest region below.
    function regionAt(body) {
      const centre = body.x + body.width / 2;
      const feet = body.y + body.height;
      let best = null;
      for (const r of layout.regions) {
        if (r.x0 > centre || r.x1 < centre || r.y < feet - 0.6) continue;
        if (!best || r.y < best.y) best = r;
      }
      return best;
    }

    // The first nav edge on a route from one region to another.
    function nextNavEdge(from, to, ladders = true) {
      if (!from || !to || from === to) return null;
      const first = new Map([[from.id, null]]);
      const queue = [from.id];
      while (queue.length) {
        const node = queue.shift();
        if (node === to.id) return first.get(node);
        for (const edge of layout.navEdges[node]) {
          if (first.has(edge.to) || (!ladders && edge.kind === 'ladder')) continue;
          first.set(edge.to, first.get(node) || edge);
          queue.push(edge.to);
        }
      }
      return null;
    }

    // Encounter roles share attack windows. Infantry advance in formation,
    // rangers split between firing lines and alternate routes, and Sentries
    // advance in the gap between shots. Navigation stays on the deck graph.
    const STAGGER_MS = { easy: 900, normal: 550, hard: 380 };
    const ARRIVAL_SIZE = { easy: 2, normal: 3, hard: 4 };
    const arrivalSize = () => ARRIVAL_SIZE[SETTINGS.difficulty] || ARRIVAL_SIZE.normal;
    const groupLastAttack = new Map();
    const isRangedType = type => Boolean(RANGED[type]) || ['projectile', 'laser'].includes(EXPANSION[type]?.kind);
    const isMeleeType = type => Boolean(CLOSE_ATTACK[type]) || ['dash', 'pounce'].includes(EXPANSION[type]?.kind);
    const attackGroup = e => e.encounter || (e.firefight != null ? 'ff' : 'roam');
    function assignTactics(e, rank) {
      e.flank = rank % 2 === 1 && (e.type === 'jungle-dark-elf' || (isMeleeType(e.type) && e.type !== 'zombie'));
      e.ambusher = e.type === 'jungle-dinosaur' && rank % 2 === 1;
      e.tank = e.type === 'robot';
    }
    function attackWindowOpen(e) {
      const group = attackGroup(e);
      if (elapsedTime - (groupLastAttack.get(group) ?? -Infinity) < (STAGGER_MS[SETTINGS.difficulty] || STAGGER_MS.normal)) return false;
      if (isRangedType(e.type)) {
        for (const o of enemies) {
          if (o === e || attackGroup(o) !== group || !isMeleeType(o.type)) continue;
          if (o.windupTimer > 0 || (CLOSE_ATTACK[o.type] && o.attackTimer > 115) || o.special) return false;
        }
      }
      return true;
    }
    function markAttack(e) { groupLastAttack.set(attackGroup(e), elapsedTime); }
    // A firing spot on the enemy's own region: the best of a few candidates.
    function firingSpot(e, region) {
      const w = e.width, px = player.x + player.width / 2, py = player.y + player.height / 2;
      const lo = region.x0, hi = region.x1 - w, boltY = e.y + e.height / 2 - 1;
      const pref = e.preferredRange;
      const candidates = [e.x, px - pref - w / 2, px + pref - w / 2, e.x + (e.x < px ? -60 : 60)].map(x => clamp(x, lo, hi));
      let best = null;
      const ecx = e.x + w / 2, side = Math.sign(ecx - px) || 1, waist = e.y + e.height - 10;
      // The player's level shot (standing muzzle height) must reach the spot's
      // hurtbox: no perch where it can hit and can't be hit back.
      const muzzleY = player.y + Math.max(2, 14.5 - (player.baseHeight - player.height)) - (player.baseHeight - player.height);
      const hurtH = EXPANSION[e.type]?.hurt?.[1] ?? e.height, feet = e.y + e.height;
      const answerable = cx => muzzleY >= feet - hurtH && muzzleY <= feet && firstSolidAlong(px, cx, muzzleY) === null;
      const reach = EXPANSION[e.type]?.reach ?? 520;
      const hops = e.type === 'alien' || EXPANSION[e.type]?.hops;
      for (let x of candidates) {
        // Only spots on its own side of the player, and only as far as it can
        // walk: a Sentry or a cop stops at the first crate on the way.
        if (Math.sign(x + w / 2 - px) !== side) continue;
        const wall = Math.abs(x + w / 2 - ecx) > 1 ? firstSolidAlong(ecx, x + w / 2, waist) : null;
        if (wall !== null && !hops) x = clamp(x < e.x ? wall + 1 : wall - w - 1, lo, hi);
        const cx = x + w / 2, dist = Math.abs(cx - px), dy = Math.abs(py - boltY);
        if (dist < 70) continue;
        // A spot counts only where its attack can fire (within reach and 55 of
        // the player's height, the same test the attack makes), which is also
        // where the player's level shots answer it.
        const reachable = dist <= reach && dy <= 55;
        const los = reachable && !sightBlocked(cx, boltY, px, py) && answerable(cx);
        let score = (los ? 400 : 0) - Math.abs(dist - pref) * 0.6 - Math.abs(x - e.x) * 0.25;
        for (const o of enemies) if (o !== e && o.goalX != null && Math.abs(o.goalX - x) < 60 && Math.abs(o.y + o.height - (e.y + e.height)) < 2) score -= 200;
        if (!best || score > best.score) best = { x, score, los };
      }
      return best;
    }
    // Shortest route by edges, optionally avoiding a first edge (the flank).
    function navRoute(from, to, ladders = true, avoid = null) {
      if (!from || !to || from === to) return null;
      const first = new Map([[from.id, null]]), depth = new Map([[from.id, 0]]);
      const queue = [from.id];
      while (queue.length) {
        const node = queue.shift();
        if (node === to.id) return { edge: first.get(node), depth: depth.get(node) };
        for (const edge of layout.navEdges[node]) {
          if (first.has(edge.to) || (!ladders && edge.kind === 'ladder') || (node === from.id && edge === avoid)) continue;
          first.set(edge.to, first.get(node) || edge);
          depth.set(edge.to, depth.get(node) + 1);
          queue.push(edge.to);
        }
      }
      return null;
    }

    // A wing ranger can leave a deck by one ladder and return behind the
    // player by another. Keep both edges until it returns or the route expires.
    function rangerFlankEdge(e, region, target) {
      if (!e.flank || e.type !== 'jungle-dark-elf' || !region) return null;
      const old = e.flankRoute;
      if (old && elapsedTime < old.until) {
        if (region.id === old.via) { old.returning = true; return old.exit; }
        if (region.id === old.from && !old.returning) return old.entry;
      }
      if (old) e.flankRoute = null;
      if (elapsedTime < (e.flankRetryAt ?? 0) || region !== target || !e.onGround || e.special || e.dodge) return null;
      e.flankRetryAt = elapsedTime + 1600;
      const px = player.x + player.width / 2;
      const ex = e.x + e.width / 2;
      const side = Math.sign(ex - px);
      if (Math.abs(ex - px) < 90 || Math.abs(ex - px) > 640) return null;
      // Someone on this side keeps the pressure up while the ranger moves.
      if (!enemies.some(ally => ally !== e && isRangedType(ally.type) && attackGroup(ally) === attackGroup(e) &&
        !ally.flankRoute && Math.sign(ally.x + ally.width / 2 - px) === side && Math.abs(ally.x - e.x) < 480)) return null;
      let plan = null;
      for (const entry of layout.navEdges[region.id]) {
        if (entry.kind !== 'ladder' || Math.sign(entry.x - px) !== side || Math.abs(entry.x - ex) > 280) continue;
        for (const exit of layout.navEdges[entry.to]) {
          if (exit.kind !== 'ladder' || exit.to !== region.id || Math.sign(exit.x - px) === side || Math.abs(exit.x - px) < 125) continue;
          const cost = Math.abs(entry.x - ex) + Math.abs(exit.x - entry.x);
          if (cost <= 760 && (!plan || cost < plan.cost)) plan = { entry, exit, cost };
        }
      }
      if (!plan) return null;
      e.flankRoute = { ...plan, from: region.id, via: plan.entry.to, until: elapsedTime + 11500 };
      e.flankRetryAt = elapsedTime + 14000;
      return plan.entry;
    }

    function routeExists(from, to, ladders = true) {
      return Boolean(from && to && (from === to || nextNavEdge(from, to, ladders)));
    }

    // Lowest solid underside above a point (the ceiling of the room it is in).
    function ceilingAbove(x, y) {
      let ceiling = 0;
      for (const ob of obstacles) {
        if (ob.role === 'cover' || x < ob.x || x > ob.x + ob.width) continue;
        const bottom = ob.y + ob.height;
        if (bottom <= y && bottom > ceiling) ceiling = bottom;
      }
      return ceiling;
    }

    // Player stats and physics
    const player = {
      x: 100,
      y: groundY - 32,
      vx: 0,
      vy: 0,
      width: 32,
      height: 32,
      onGround: false,
      health: 100,
      gold: 0,
      weapon: 'pistol',
      ammoInClip: { pistol: WEAPONS.pistol.magazine, rifle: 0, shotgun: 0, laser: 0 },
      reserveAmmo: { pistol: WEAPONS.pistol.magazine * 2, rifle: 0, shotgun: 0, laser: 0 },
      grenades: GRENADE_START,
      equipment: {}, shield: null,
      reloading: false,
      reloadTimer: 0,
      reloadWeaponKey: null,
      shootCooldown: 0,
      recoilTimer: 0,
      recoilUp: false,
      recoilFacing: 1,
      facing: 1,
      animTime: 0
      ,
      // The ladder being climbed, if any. isClimbing is true while the
      // player is on it; gravity and collisions are suppressed only within
      // that ladder's span.
      ladder: null,
      isClimbing: false
      ,
      /**
       * Track whether the player is currently ducking.  When ducking the
       * player's height is reduced so they can hide behind low cover.
       * baseHeight stores the normal standing height so it can be
       * restored when the player stands back up.
       */
      isDucking: false,
      baseHeight: 32,
      // Owned weapons persist for the current run and prevent re-buying.
      ownedWeapons: { pistol: true, rifle: false, shotgun: false, laser: false },
      // Brief invulnerability window after taking damage.
      invulnTimer: 0,
      // Flash timer used for visible hit feedback.
      hitFlashTimer: 0
    };

    // Initial environment creation.  This call populates the obstacles
    // and ladders arrays with randomised platforms and cover.  Without
    // this call the world would be empty at the first launch.
    runSeed = Number.isFinite(urlSeed) ? urlSeed >>> 0 : (Math.random() * 2 ** 32) >>> 0;
    levelSeed = stageSeed('station', runSeed);
    generateEnvironment();
    snapCamera();

    /**
     * Reset all entities and player stats to their initial values. Called
     * when restarting after game over.
     */
    // A fresh campaign attempt from the station (unlocks are kept).
    function restart() {
      startStage('campaign', 'station', freshSeed('station'), sharedKit(defaultLoadout()));
    }

    // Clear everything a stage attempt touches; startStage applies the loadout.
    function resetRunState() {
      // A film still up (a mid-stage reveal) never outlives its attempt.
      if (film) { film = null; filmVideo.pause(); filmVideo.removeAttribute('src'); filmVideo.load(); filmLayer.hidden = true; filmCaption.hidden = true; }
      elapsedTime = 0;
      fallenSprites = [];
      lastLanding = -Infinity;
      airPeakY = Infinity;
      playerDownAt = 0;
      playerShot = null;
      bullets = [];
      enemyBullets = [];
      // Active throws and blasts never carry into another stage or attempt.
      grenades = [];
      blasts = [];
      resetEquipment();
      enemies = [];
      pickups = [];
      floatingTexts = [];
      shotFlashes = [];
      particles = [];
      beams = [];
      slashes = [];
      screenShakeTimer = 0;
      screenShakeStrength = 0;
      cameraShakeX = 0;
      cameraShakeY = 0;
      damageOverlayTimer = 0;
      spawnCooldown = 900;
      openingEnemyPending = true;
      gameState = 'play';
      runComplete = false;
      endKind = null;
      endReason = '';
      leaving = false;
      story = null;
      storyPlan = null;
      stopStorySfx();
      if (scene) closeSceneView(true);
      settleCurtain();
      stageBanner = null;
      player.x = 100;
      player.height = player.baseHeight;
      player.y = groundY - player.height;
      player.vx = 0;
      player.vy = 0;
      player.onGround = true;
      player.health = 100;
      player.gold = 0;
      player.equipment = {};
      player.shield = null;
      player.weapon = 'pistol';
      player.ammoInClip = { ...emptyAmmo(), pistol: WEAPONS.pistol.magazine };
      player.reserveAmmo = { ...emptyAmmo(), pistol: WEAPONS.pistol.magazine * 2 };
      player.ownedWeapons = Object.fromEntries(WEAPON_KEYS.map(key => [key, key === 'pistol']));
      player.reloading = false;
      player.reloadTimer = 0;
      player.reloadWeaponKey = null;
      player.shootCooldown = 0;
      player.recoilTimer = 0;
      player.facing = 1;
      player.animTime = 0;
      player.ladder = null;
      player.isClimbing = false;
      player.isDucking = false;
      player.invulnTimer = 0;
      player.hitFlashTimer = 0;
      resetGameplayInput();
      menuSelection = 0;
      mainMenuSelection = 0;
    }

    /**
     * Spawn a new enemy outside the frame. The type is selected
     * according to weights. Each enemy has its own speed, health and
     * attack behaviour. Returns false when no fair position exists so the
     * caller can retry shortly instead.
     */
    // `opts` (authored encounters): { type, points } fixes the family and the
    // entry points; the procedural pacing below is skipped.
    function spawnEnemy(opts = null) {
      // Choose enemy type from a smooth, time-based distribution so difficulty
      // ramps up steadily instead of jumping between hard thresholds.
      const minutes = elapsedTime / 60000;
      const progress = Math.min(1, minutes / 3);
      const typeWeights = {
        zombie: 0.45 - progress * 0.23,
        ghost: 0.27 - progress * 0.12,
        robot: 0.17 + progress * 0.18,
        alien: 0.11 + progress * 0.17
      };
      // Every spawn (the opening walk-in, authored encounters and the
      // supplemental spawner) draws from the stage's allowlist, and an
      // expansion enemy only once its sheet has loaded.
      const stageId = ffMapId || STAGES[stageIndex].id;
      const allowed = stageEnemies(stageId);
      if (opts?.type && !enemyEligible(stageId, opts.type)) return false;
      const ready = allowed.filter(t => enemyEligible(stageId, t));
      if (!ready.length) return false;
      const openingType = ready.includes('zombie') ? 'zombie' : ready.find(t => ['dash', 'pounce'].includes(EXPANSION[t]?.kind));
      const teach = !opts && openingEnemyPending && elapsedTime < 4000 && player.x < 464 && Boolean(openingType);
      // CyberCity and Jungle Planet field their own pair; the ramp shifts
      // from the melee to the ranged member like the original roster. If one
      // sheet failed, the other member fields alone. Station and Desert
      // Temple Ruins keep the original four.
      // With original families on the list, expansion families join them as
      // guests (the rangers at the ruins); otherwise they are the local pair.
      const originalsListed = allowed.some(t => !EXPANSION[t]);
      const local = originalsListed ? [] : ready.filter(t => EXPANSION[t]);
      const melee = local.find(t => ['dash', 'pounce'].includes(EXPANSION[t].kind));
      const shooter = local.find(t => ['projectile', 'laser'].includes(EXPANSION[t].kind));
      // Guests (the returning elf rangers at the ruins) join that stage's
      // original roster with a small weight that grows with the ramp.
      const guests = originalsListed ? ready.filter(t => EXPANSION[t])
        .map(t => ({ item: t, weight: (EXPANSION[t].guestWeight || [0.2, 0.12])[0] + progress * (EXPANSION[t].guestWeight || [0.2, 0.12])[1] })) : [];
      const originals = ORIGINAL_ENEMIES.filter(t => ready.includes(t)).map(t => ({ item: t, weight: typeWeights[t] }));
      const type = opts?.type || (teach ? openingType : (originals.length ? weightedChoice([...originals, ...guests])
        : (melee && shooter ? weightedChoice([
          { item: melee, weight: 0.6 - progress * 0.2 },
          { item: shooter, weight: 0.4 + progress * 0.2 }
        ]) : (melee || shooter))));
      if (!type) return false;
      const spawnDir = Math.random() < 0.65 ? 1 : -1;
      // Distances keep the gap beyond the view edge the zoom-1.40 camera had,
      // so enemies arrive on screen as quickly at any zoom.
      const spawnOffset = viewWidth * (1 - CAMERA.anchor) + 590 + Math.random() * 280;
      const spawnX = teach ? Math.max(camera.x + viewWidth + 110, player.x + 240) : player.x + spawnDir * spawnOffset;
      const e = {
        type: type,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        width: 32,
        height: 32,
        health: 2,
        animTime: 0,
        // Time remaining for red flash when taking damage (ms). Set
        // when the enemy is hit and decremented each update.
        hitTimer: 0,
        // When an enemy fires it briefly enters an attack state.  This
        // timer counts down and is used to select attack frames in
        // drawGame().  For melee enemies this is set when they hit
        // the player.
        attackTimer: 0,
        shootTimer: 0,
        windupTimer: 0,
        queuedShot: false,
        targetDir: -1,
        spawnGrace: FIRST_ATTACK_GRACE,
        contactDamageTimer: 0,
        preferredRange: 120,
        baseY: 0,
        // Ladder navigation: the ladder being climbed and its direction.
        ladder: null,
        climbDir: 0,
        navEdge: null,
        offRouteTimer: 0,
        phase: Math.random() * Math.PI * 2,
        // Horizontal direction: -1 moves left, 1 moves right.  All
        // enemies spawn moving towards the player from the right.  This
        // value may be flipped at random intervals to make enemies roam.
        dir: -1,
        // Timer controlling when the enemy will randomly change
        // direction.  A random initial value is used so enemies do not
        // synchronise their turns.
        changeDirTimer: 1200 + Math.random() * 1600,
        pathRecalcTimer: 0,
        animVariance: 0.85 + Math.random() * 0.35
      };
      // Track whether the enemy is on the ground/platform.  Only used for
      // non‑floating enemies; ghosts float so this flag is ignored.
      e.onGround = false;
      if (type === 'zombie') {
        e.y = groundY - e.height;
        e.health = 3;
        e.speed = 1.05 + Math.random() * 0.28;
        e.preferredRange = 28;
      } else if (type === 'ghost') {
        // Ghosts float above the ground and bob while weaving around the player.
        e.baseY = groundY - e.height - 90 - Math.random() * 140;
        e.y = e.baseY;
        e.health = 2;
        e.speed = 0.95 + Math.random() * 0.2;
        e.preferredRange = 38;
        e.changeDirTimer = 900 + Math.random() * 900;
      } else if (type === 'robot') {
        e.y = groundY - e.height;
        e.health = 34;
        e.speed = 0.72;
        e.preferredRange = 240;
        e.shootTimer = 1200 + Math.random() * 700;
      } else if (type === 'alien') {
        e.y = groundY - e.height;
        e.health = 5;
        e.speed = 1.2;
        e.preferredRange = 190;
        e.shootTimer = 1000 + Math.random() * 700;
      } else if (EXPANSION[type]) {
        const def = EXPANSION[type];
        [e.width, e.height] = def.body;
        e.y = groundY - e.height;
        e.health = def.health;
        e.speed = def.speed * (0.92 + Math.random() * 0.16);
        e.preferredRange = def.preferredRange;
        // shootTimer is the special's cooldown for these enemies.
        e.shootTimer = def.firstDelay[0] + Math.random() * def.firstDelay[1];
        e.special = null;
      }
      // Scale the difficulty adjustment with the enemy's base health.
      const healthStep = Math.max(1, Math.round(e.health * 0.2));
      if (SETTINGS.difficulty === 'easy') e.health = Math.max(1, e.health - healthStep);
      else if (SETTINGS.difficulty === 'hard') e.health += healthStep;
      e.maxHealth = e.health;
      // The frame covers the unshaken view and where the camera is heading,
      // on both axes, so an enemy cannot appear inside a view that is still
      // panning or on a deck the camera is moving to.
      const targetX = cameraTargetX();
      const targetY = cameraTargetY();
      const frame = {
        x0: Math.min(camera.x, targetX) - 40, x1: Math.max(camera.x, targetX) + viewWidth + 40,
        y0: Math.min(camera.y, targetY) - 24, y1: Math.max(camera.y, targetY) + viewHeight + 24
      };
      const clearance = 16;
      const fair = (x, y) => {
        // Authored entries are vents and doorways: in a room narrower than
        // the view an enemy may breach in on screen, but never close by.
        if (opts && !opts.cameraSafe) { if (Math.hypot(x - player.x, y - player.y) < (opts.near ?? 220)) return false; }
        else if (x + e.width > frame.x0 && x < frame.x1 && y + e.height > frame.y0 && y < frame.y1) return false;
        if (Math.abs(x - player.x) < (opts?.near ?? 196)) return false;
        const zone = { x: x - clearance, y, width: e.width + clearance * 2, height: e.height };
        return !obstacles.some(obstacle => rectIntersect(zone, obstacle)) &&
          !enemies.some(enemy => rectIntersect(zone, enemy));
      };
      const place = (x, y) => {
        e.x = x;
        e.y = y;
        e.baseY = y;
        e.dir = x < player.x ? 1 : -1;
        e.targetDir = e.dir;
        e.onGround = type !== 'ghost';
        enemies.push(e);
        openingEnemyPending = false;
        return true;
      };
      if (teach) {
        // The introductory zombie walks in along the opening corridor.
        const y = groundY - e.height;
        for (let offset = 0; offset <= 256; offset += 32) {
          const x = Math.min(worldWidth - e.width - 32, spawnX + offset);
          if (fair(x, y)) return place(x, y);
        }
        return false;
      }
      // Later enemies use the station's encounter points. Walkers need a
      // ladder or drop route to the player's deck; ghosts fly but stay in
      // the room's clear height.
      const playerRegion = regionAt(player);
      let best = null;
      const barrier = closedDoorX();
      for (const point of opts?.points || layout.encounters) {
        const dx = point.x - player.x;
        if ((!opts?.far && Math.abs(dx) > 1400) || point.x + e.width > barrier) continue;
        let y = point.y - e.height;
        if (type === 'ghost') {
          const low = point.y - e.height - 12;
          const high = ceilingAbove(point.x + e.width / 2, point.y) + 26;
          y = Math.max(Math.min(high, low), Math.min(low, point.y - e.height - 90 - Math.random() * 140));
        } else {
          const region = layout.regions[point.region];
          // Wide bodies need the whole footprint on the surface; non-climbers
          // need a route without ladders.
          if (point.x < region.x0 + 4 || point.x + e.width > region.x1 - 4) continue;
          // Large bodies need a long enough run to be seen and dodged.
          if (EXPANSION[type]?.minRun && region.x1 - region.x0 < EXPANSION[type].minRun) continue;
          if (!routeExists(region, playerRegion, EXPANSION[type]?.climbs ?? true)) continue;
        }
        if (!fair(point.x, y)) continue;
        const center = point.x + e.width / 2;
        if (point.formation && point.room && roomAt(center, point.y)?.id !== point.room) continue;
        // Authored entries prefer the nearest point that is out of view.
        const sidePenalty = opts?.side && Math.sign(dx) !== opts.side ? 480 : 0;
        const score = opts ? Math.abs(dx) + Math.abs(point.y - player.y) * 0.5 + sidePenalty + (point.formation ? 80 : 0) + Math.random() * 60
          : Math.abs(dx - spawnDir * spawnOffset) + Math.abs(point.y - player.y) * 0.5 + Math.random() * 60;
        if (!best || score < best.score) best = { x: point.x, y, score };
      }
      return best ? place(best.x, best.y) : false;
    }


    // Reserve a little room beside each authored doorway for simultaneous
    // arrivals. Offsets still use spawnEnemy's same-deck and clearance checks.
    function formationPoints(points, spacing) {
      return points.flatMap(p => {
        const away = Math.sign(p.x - player.x) || 1;
        return [p, ...[away, -away, away * 2, -away * 2, away * 3].map(offset =>
          ({ ...p, x: p.x + offset * spacing, formation: true }))];
      });
    }

    // Leave two or more for the next breach when the remaining budget is odd.
    function swarmSize(pending, slots) {
      const size = Math.min(pending, slots, arrivalSize());
      if (size < 2) return 0;
      if (pending - size !== 1) return size;
      return size > 2 ? size - 1 : slots >= pending ? pending : 0;
    }

    function spawnSwarm(size, opts) {
      if (size < 2) return [];
      const start = enemies.length;
      const opening = openingEnemyPending;
      const preferred = point => Math.sign(point.x - player.x) === opts.side;
      const entries = opts.side ? [...opts.points].sort((a, b) => Number(preferred(b)) - Number(preferred(a))) : opts.points;
      for (const entry of entries) {
        const points = formationPoints([entry], 64);
        while (enemies.length - start < size && spawnEnemy({ ...opts, type: 'zombie', points })) { /* reserve the pack */ }
        if (enemies.length - start === size) {
          const pack = enemies.slice(start);
          const swarm = {};
          for (const e of pack) e.swarm = swarm;
          return pack;
        }
        enemies.splice(start);
        openingEnemyPending = opening;
      }
      return [];
    }

    function warnArrival(e) {
      spawnHitSparks(e.x + e.width / 2, e.y + e.height / 2, 'enemy');
      playEnemyCue(e, 'Warn');
    }

    // ---------------------------------------------------------------------
    // FIREFIGHT. The wave director alone spawns in this mode: five scheduled
    // waves (firefight.js), each drawn from the stage's registry entry. A
    // wave is over when nothing is pending and nothing it spawned is alive;
    // living opponents are counted from `enemies`, so one that despawns is
    // never waited for. A spawn that finds no fair lane retries the others,
    // then waits, and after 15 s gives that opponent up. One lost from view
    // for 20 s, or idle for 30 s (neither hit nor attacking), goes back to
    // the queue to re-enter from a fair lane (twice), then is given up too.
    let ff = null;
    const FF_RULES = FF?.RULES || {};
    function newFirefightRun() {
      const stageId = ffMapId;
      const type = layout.arena?.type || 'survival';
      const run = {
        seed: levelSeed, stage: stageId, type, difficulty: SETTINGS.difficulty, version: FF.arenaVersion(stageId),
        hardOnly: SETTINGS.difficulty === 'hard', weaponsWithKills: new Set(),
        revisit: layout.rooms.some(room => room.sourceRoom), deployedGear: new Set(),
        shieldBlocks: 0, supportKills: 0,
        waves: type === 'survival' ? FF.schedule(stageId, levelSeed, SETTINGS.difficulty, stageEnemies(stageId)) : [],
        wave: 0, phase: 'intro', timer: FF.INTRO_MS, pending: [], next: 0, failSince: null, laneIndex: 0,
        spawned: 0, dropped: 0, requeued: 0, substituted: 0, kills: 0, time: 0, result: null, reason: null,
        fallback: Boolean(layout.arena?.fallback), placementFallback: Boolean(layout.arena?.placementFallback), attempt: layout.arena?.attempt ?? 0,
        obj: layout.arena?.objectives || null,
        roster: type === 'survival' ? [] : FF.roster(stageId, levelSeed, SETTINGS.difficulty, stageEnemies(stageId)), rosterIndex: 0
      };
      // The armory blast door and Elf iris open in the scenery well
      // ahead of the player. Collision and objective routes stay open.
      run.doors = customArenaMap()?.rooms.flatMap((room, i) => (room.doors || []).map(([frame, leaves, at, y, h]) =>
        ({ frame, leaves, x: layout.rooms[i].x0 + at, y, h, target: false, open: 0 }))) || [];
      const region = p => p ? layout.regions.find(r => r.id === p.region) || regionAt({ x: p.x - 16, y: p.y - 32, width: 32, height: 32 }) : null;
      const point = p => p && { x: p.x, y: p.y, reg: region(p) };
      if (type === 'ctf') {
        const o = run.obj;
        const flag = (home, team) => ({ team, home: point(home), x: home.x, y: home.y, state: 'home', carrier: null, droppedAt: 0 });
        run.ctf = { score: { player: 0, enemy: 0 }, playerBase: point(o.playerBase), enemyBase: point(o.enemyBase), posts: o.posts.map(point),
          flags: { enemy: flag(o.enemyBase, 'enemy'), player: flag(o.playerBase, 'player') }, carryDamage: 0, timers: { defender: 0, raider: 0 }, captures: [] };
      } else if (type === 'infiltrate') {
        run.extractPosts = (run.obj.extractPosts || []).map(point);
        run.inf = { targets: run.obj.targets.map(t => ({ ...point(t), posts: (t.posts || []).map(point), done: false })), extract: point(run.obj.extract),
          index: 0, disabling: false, progress: 0, interrupts: 0, alarm: false, hunterTimer: 0 };
      }
      return run;
    }
    // An opponent that left without a kill goes back to the queue (twice at
    // most). An objective role isn't queued: its mode refills the role (a
    // carrier drops its flag first).
    function firefightRequeue(e) {
      if (!ff || ff.result) return;
      if (e.ffRole) { ffCarrierLost(e); return; }
      if ((e.ffRequeue || 0) < 2) { ff.pending.unshift({ type: e.type, requeue: (e.ffRequeue || 0) + 1 }); ff.requeued++; } else ff.dropped++;
    }
    const firefightLiving = () => enemies.filter(e => e.firefight != null).length;
    const firefightRemaining = () => ff ? ff.pending.length + firefightLiving() : 0;
    const ffAlive = role => enemies.filter(e => e.ffRole === role && !e.defeated).length;
    let ffUseTap = false;

    function updateArenaDoors(run, dt) {
      if (!run.doors.length) return;
      const still = effectsReduced();
      const x = player.x + player.width / 2;
      const y = player.y + player.height;
      for (const door of run.doors) {
        const distance = Math.abs(x - door.x);
        const target = distance < (door.target ? 234 : 210) && Math.abs(y - door.y) < 70;
        if (target && !door.target) playFoley('shipServo');
        door.target = target;
        door.open = still ? Number(target) : clamp(door.open + (target ? 1 : -0.64) * dt / 390, 0, 1);
      }
    }

    function updateFirefight(dt) {
      const run = ff;
      if (!run || run.result) return;
      run.time += dt;
      if (SETTINGS.difficulty !== 'hard') run.hardOnly = false;
      updateArenaDoors(run, dt);
      if (run.phase === 'intro') {
        run.timer -= dt;
        if (run.timer <= 0) {
          if (run.type === 'ctf') beginCtf(); else if (run.type === 'infiltrate') beginInfiltrate(); else beginFirefightWave();
        }
        return;
      }
      if (run.type === 'survival' && run.phase !== 'active') {
        run.timer -= dt;
        if (run.timer <= 0) beginFirefightWave();
        return;
      }
      // Out of sight too long (stuck behind a ledge, wandered off): requeue.
      // Posted defenders and guards hold their ground and are left alone.
      const view = { x: camera.x - 40, y: camera.y - 40, width: viewWidth + 80, height: viewHeight + 80 };
      for (const e of [...enemies]) {
        if (e.firefight == null) continue;
        e.ffHidden = rectIntersect(e, view) ? 0 : (e.ffHidden || 0) + dt;
        // Idle: neither hit nor attacking nor on its way (stranded on a ledge nobody can reach, say).
        const moving = Math.abs(e.x - (e.ffLastX ?? e.x)) > 0.2;
        e.ffLastX = e.x;
        e.ffIdle = e.hitTimer > 0 || e.attackTimer > 0 || e.special || moving ? 0 : (e.ffIdle || 0) + dt;
        if (e.ffRole === 'defender' || e.ffRole === 'guard' || (e.ffRole === 'raider' && !e.ffRunning)) continue;
        if (e.ffHidden < (e.ffRole ? 40000 : 20000) && e.ffIdle < 30000) continue;
        enemies.splice(enemies.indexOf(e), 1);
        firefightRequeue(e);
      }
      if (run.type === 'ctf') { updateCtf(dt); return; }
      if (run.type === 'infiltrate') { updateInfiltrate(dt); return; }
      const wave = run.waves[run.wave];
      // A stalemate (the player holed up where ranged fire can't reach) is
      // broken the same way as in the objective types: wave opponents walk in.
      for (const e of enemies) if (e.firefight != null && !e.ffRole && !e.defeated) ffPress(e);
      run.next -= dt;
      const cap = FF.ALIVE_CAP[SETTINGS.difficulty] || FF.ALIVE_CAP.normal;
      const room = cap - firefightLiving();
      if (run.pending.length && run.next <= 0 && room > 0) spawnFirefightGroup(run, wave, room);
      if (!run.pending.length && firefightLiving() === 0) completeFirefightWave();
    }

    function spawnFirefightGroup(run, wave, slots) {
      const lanes = layout.encounters || [];
      const approach = wave.approach;
      let arrived = 0;
      let waitingForSpace = false;
      let blocked = [];
      while (run.pending.length && arrived < Math.min(slots, arrivalSize())) {
        const item = run.pending[0];
        let type = item.type;
        const zombies = type === 'zombie' ? run.pending.filter(p => p.type === 'zombie') : [];
        if (!enemyEligible(run.stage, type) || zombies.length === 1) {
          if (EXPANSION[type] && !expansionArt[type] && !expansionFailed[type]) break;
          type = [...wave.list, ...stageEnemies(run.stage)].find(t => t !== 'zombie' && enemyEligible(run.stage, t));
          if (!type) { run.pending.shift(); run.dropped++; continue; }
        }
        const points = lanes.map((_, k) => lanes[(wave.laneShift + run.laneIndex + k) % lanes.length]);
        const preferred = approach ? points.filter(lane => (lane.y === groundY) === (approach === 'ground')) : [];
        const routes = preferred.length && preferred.length !== points.length ? [preferred, points] : [points];
        const side = arrived ? -(Math.sign(enemies.at(-1).x - player.x) || 1) : 0;
        const size = type === 'zombie' ? swarmSize(zombies.length, slots - arrived) : 1;
        if (!size) { waitingForSpace = true; break; }
        let group = [];
        for (const route of routes) {
          if (type === 'zombie') group = spawnSwarm(size, { points: route, side });
          else if (spawnEnemy({ type, points: formationPoints(route, 88), side })) group = [enemies.at(-1)];
          if (group.length) break;
        }
        if (!group.length) {
          blocked = type === 'zombie' ? zombies.slice(0, size) : [item];
          break;
        }
        group.forEach((e, i) => {
          const pending = type === 'zombie' ? zombies[i] : item;
          e.firefight = run.wave;
          assignTactics(e, run.spawned);
          e.ffRequeue = pending.requeue || 0;
          if (type !== pending.type) run.substituted++;
          if (i === 0 || !e.swarm) warnArrival(e);
          run.pending.splice(run.pending.indexOf(pending), 1);
          run.spawned++;
        });
        arrived += group.length;
        run.laneIndex += group.length;
      }
      if (arrived) {
        run.next = wave.every;
        run.failSince = null;
      } else if (waitingForSpace) {
        run.next = 300;
        run.failSince = null;
      } else {
        run.next = 400;
        run.failSince ??= run.time;
        if (run.time - run.failSince > 15000) {
          // Retire the blocked arrival together, avoiding a lone leftover
          // when every entrance for an infantry pack stays blocked.
          const missed = blocked.length ? blocked : run.pending.slice(0, 1);
          run.pending = run.pending.filter(item => !missed.includes(item));
          run.dropped += missed.length;
          run.failSince = null;
        }
      }
    }

    // An objective role from the seeded roster, at given points (posts or the
    // raiders' lanes): the next eligible family, a fair point, the role set.
    function spawnRole(role, points, extra = {}, slots = 1) {
      const run = ff;
      const cap = (FF.ALIVE_CAP[SETTINGS.difficulty] || FF.ALIVE_CAP.normal) + (role === 'hunter' ? 2 : role === 'interceptor' ? 1 : 0);
      const free = Math.min(slots, cap - firefightLiving());
      if (free < 1 || !points.length) return null;
      const canSwarm = free >= 2 && (role === 'raider' || role === 'hunter');
      const eligible = t => (t !== 'zombie' || canSwarm) && enemyEligible(run.stage, t);
      let type;
      for (let k = 0; k < run.roster.length; k++) {
        const t = run.roster[(run.rosterIndex + k) % run.roster.length];
        if (eligible(t)) { type = t; run.rosterIndex = (run.rosterIndex + k + 1) % run.roster.length; break; }
      }
      const pts = points.map(p => ({ x: p.x - 16, y: p.y, region: p.reg?.id ?? regionAt({ x: p.x - 16, y: p.y - 32, width: 32, height: 32 })?.id })).filter(p => p.region != null);
      const near = role === 'raider' || role === 'hunter' ? 260 : 300;
      const group = type === 'zombie' ? spawnSwarm(Math.min(free, arrivalSize()), { points: pts, far: true, near }) : [];
      if (type === 'zombie' && !group.length) type = null;
      if (!group.length) {
        type ||= stageEnemies(run.stage).find(t => t !== 'zombie' && eligible(t));
        if (!type || !spawnEnemy({ type, points: pts, far: true, near })) return null;
        group.push(enemies.at(-1));
      }
      group.forEach((e, i) => {
        Object.assign(e, { firefight: 0, ffRole: role, ffRequeue: 0 }, extra);
        assignTactics(e, run.spawned++);
        if (i === 0 || !e.swarm) warnArrival(e);
      });
      return group[0];
    }

    function reinforceRole(role, points, slots) {
      const before = firefightLiving();
      while (slots > 0) {
        const alive = firefightLiving();
        if (!spawnRole(role, points, {}, slots)) break;
        slots -= firefightLiving() - alive;
      }
      return firefightLiving() > before;
    }
    // Distance tests on feet: a body's centre within dx of a point, its feet within dy.
    const nearPoint = (b, p, dx, dy = 40) => Math.abs(b.x + b.width / 2 - p.x) <= dx && Math.abs(b.y + b.height - p.y) <= dy;
    // The highest surface at or below a point (where a dropped flag comes to rest).
    function restingY(x, y) {
      let best = groundY;
      for (const o of obstacles) if (o.y >= y - 4 && o.y < best && x >= o.x && x <= o.x + o.width) best = o.y;
      return best;
    }
    // A post the player is close to draws its guard out; otherwise it holds.
    const ffEngaged = (post, radius) => post && Math.abs(player.x + player.width / 2 - post.x) < radius && Math.abs(player.y + player.height - post.y) < 170;
    const ffGoalAt = p => p && ({ x: p.x, y: p.y, reg: p.reg || regionAt({ x: p.x - 16, y: p.y - 32, width: 32, height: 32 }) });
    // Hunters and interceptors normally hunt the player by the usual means.
    // In a stalemate (no hit on the player for 8 s: the player holed up behind
    // cover where ranged fire can't reach), they walk in on the player's spot,
    // vaulting cover on the way, until a hit lands again.
    function ffPress(e) {
      const calm = elapsedTime - (lastHit?.at ?? -Infinity) > 8000 && elapsedTime - (e.ffSince ??= elapsedTime) > 8000;
      e.ffGoal = calm && !e.flankRoute ? ffGoalAt({ x: player.x + player.width / 2, y: player.y + player.height }) : null;
    }
    // Bounded coordination: who may leave its post to chase the player. The
    // always-on chasers (interceptors, hunters) count first; then the posted
    // roles that want to engage, most urgent and nearest first, up to the cap.
    const ffChaseLog = [];
    function ffEngagement(wanting) {
      const cap = FF_RULES.CHASE_CAP?.[SETTINGS.difficulty] ?? 3;
      const always = enemies.filter(e => !e.defeated && (e.ffRole === 'interceptor' || e.ffRole === 'hunter')).length;
      const px = player.x + player.width / 2;
      const order = wanting.sort((a, b) => b.urgent - a.urgent || Math.abs(a.e.x - px) - Math.abs(b.e.x - px));
      const engaged = new Set(order.slice(0, Math.max(0, cap - always)).map(w => w.e));
      const total = always + engaged.size;
      if (!ffChaseLog.length || ffChaseLog.at(-1).n !== total) { ffChaseLog.push({ t: Math.round(ff.time), n: total, cap }); if (ffChaseLog.length > 200) ffChaseLog.shift(); }
      return engaged;
    }

    // ---- Capture the Flag.
    function beginCtf() {
      const run = ff, R = FF_RULES.ctf, c = run.ctf, d = SETTINGS.difficulty;
      run.phase = 'active';
      for (let i = 0; i < (R.defenders[d] ?? 3); i++) spawnRole('defender', [c.posts[i % c.posts.length]], { ffPost: c.posts[i % c.posts.length] });
      stageBanner = { text: 'Capture the Flag', at: performance.now() };
      announceStatus(`Capture the Flag. Take their flag and bring it to your base. First to ${R.CAPTURES} captures.`);
    }
    function flagHome(flag) { Object.assign(flag, { state: 'home', carrier: null, x: flag.home.x, y: flag.home.y }); }
    function dropFlag(flag, x, y) {
      Object.assign(flag, { state: 'dropped', carrier: null, x: clamp(x, 24, worldWidth - 24), droppedAt: ff.time });
      flag.y = restingY(flag.x, y);
    }
    // A carrier gone (downed, despawned) drops its flag where it was.
    function ffCarrierLost(e) {
      const c = ff?.ctf;
      if (!c) return;
      for (const flag of Object.values(c.flags)) if (flag.state === 'carried' && flag.carrier === e) {
        dropFlag(flag, e.x + e.width / 2, e.y + e.height);
        showStatus('flag', flag.team === 'player' ? 'Raider down. Your flag dropped: touch it to send it home.' : 'Their flag dropped.', { ms: 3600 });
      }
    }
    // The player's own hits while carrying: DROP_DAMAGE knocks the flag loose.
    function ffPlayerHit(amount) {
      if (!ff || ff.result) return;
      const c = ff.ctf;
      if (c && c.flags.enemy.state === 'carried' && c.flags.enemy.carrier === 'player') {
        c.carryDamage += amount;
        if (c.carryDamage >= FF_RULES.ctf.DROP_DAMAGE && player.health > 0) {
          dropFlag(c.flags.enemy, player.x + player.width / 2, player.y + player.height);
          showStatus('flag', 'Hit hard: you dropped their flag. Touch it to pick it up.', { critical: true, ms: 3600 });
        }
      }
      const inf = ff.inf;
      if (inf?.disabling) interruptDisable('Hit: the disable was interrupted. Use the terminal again.');
    }
    function updateCtf(dt) {
      const run = ff, R = FF_RULES.ctf, c = run.ctf, d = SETTINGS.difficulty;
      const { enemy: theirs, player: ours } = c.flags;
      // Carriers that fell drop their flags.
      for (const flag of [theirs, ours]) if (flag.state === 'carried' && flag.carrier !== 'player' && (flag.carrier.defeated || !enemies.includes(flag.carrier))) ffCarrierLost(flag.carrier);
      // Carried flags ride on their carrier.
      for (const flag of [theirs, ours]) if (flag.state === 'carried') {
        const b = flag.carrier === 'player' ? player : flag.carrier;
        flag.x = b.x + b.width / 2; flag.y = b.y + b.height;
      }
      // Dropped flags left alone go home.
      for (const flag of [theirs, ours]) if (flag.state === 'dropped' && run.time - flag.droppedAt >= R.RETURN_MS) {
        flagHome(flag);
        showStatus('flag', flag.team === 'player' ? 'Your flag returned to your base.' : 'Their flag returned to their base.', { ms: 3000 });
      }
      // The player touches flags: theirs is taken; their own dropped one goes home.
      if (theirs.state !== 'carried' && nearPoint(player, theirs, R.TOUCH, 44)) {
        Object.assign(theirs, { state: 'carried', carrier: 'player' });
        c.carryDamage = 0;
        playFoley('interact', selectSfx);
        showStatus('flag', ours.state === 'home' ? 'You have their flag. Bring it to your base.' : 'You have their flag. Your own must be home to score.', { ms: 3600 });
      }
      if (ours.state === 'dropped' && nearPoint(player, ours, R.TOUCH, 44)) {
        flagHome(ours);
        recordAwards({ '32': 1 });
        playFoley('interact', selectSfx);
        showStatus('flag', 'Your flag recovered and sent home.', { ms: 3000 });
      }
      // A capture: their flag carried onto your base while yours is home.
      if (theirs.carrier === 'player' && nearPoint(player, c.playerBase, R.BASE_HALF, 6)) {
        if (ours.state === 'home') {
          c.score.player++;
          recordAwards({ '31': 1, '87': Number(shieldRaised) });
          c.captures.push({ by: 'player', at: Math.round(run.time) });
          flagHome(theirs);
          addFloatingText(player.x + player.width / 2, player.y - 10, 'CAPTURE', '#8adddf');
          if (customArenaMap()) arenaSignal();
          else storySfx([['seal-release', 0]]);
          announceStatus(`Capture. You ${c.score.player}, raiders ${c.score.enemy}.`);
          if (c.score.player >= R.CAPTURES) { endFirefight(true, 'captures'); return; }
        } else if (!c.waitHint || run.time - c.waitHint > 5000) { c.waitHint = run.time; showStatus('flag', 'Your flag must be home to score. Get it back.', { critical: true, ms: 3600 }); }
      }
      // Hostiles. Defenders hold the routes into their base and send a dropped
      // flag of theirs home. While the player carries their flag, interceptors
      // (defenders first) pursue the carrier. Raiders go for your flag one at a
      // time (a staggered start), and escort a raider that has it. Engaging
      // the player is bounded (ffEngagement).
      const carrying = theirs.carrier === 'player';
      const wantI = carrying ? (R.interceptors?.[d] ?? 2) : 0;
      let interceptors = enemies.filter(e => e.ffRole === 'interceptor' && !e.defeated);
      if (!carrying) for (const e of interceptors) { e.ffRole = 'defender'; e.ffPost ||= c.posts[0]; }
      else if (interceptors.length < wantI) {
        const px = player.x + player.width / 2;
        for (const e of enemies.filter(x => x.ffRole === 'defender' && !x.defeated).sort((a, b) => Math.abs(a.x - px) - Math.abs(b.x - px)).slice(0, wantI - interceptors.length)) e.ffRole = 'interceptor';
      }
      const raiders = enemies.filter(e => e.ffRole === 'raider' && !e.defeated);
      const carrier = raiders.find(e => ours.carrier === e);
      // Stagger the raids. A Breach Infantry pack is released together.
      if (!raiders.some(e => e.ffRunning && ours.carrier !== e) && run.time >= (c.nextRaid || 0)) {
        const next = raiders.find(e => !e.ffRunning);
        if (next) {
          for (const e of raiders) if (e === next || (next.swarm && e.swarm === next.swarm)) e.ffRunning = true;
          c.nextRaid = run.time + (R.raidGapMs?.[d] ?? 4500);
        }
      }
      const wanting = [];
      for (const e of enemies) {
        if (!e.ffRole || e.defeated) continue;
        if (e.ffRole === 'interceptor') { ffPress(e); continue; }
        if (e.ffRole === 'defender') {
          if (theirs.state === 'dropped' && nearPoint(e, theirs, R.TOUCH, e.type === 'ghost' ? 80 : 44)) { flagHome(theirs); showStatus('flag', 'A defender returned their flag.', { ms: 3000 }); }
          e.ffGoal = theirs.state === 'dropped' ? ffGoalAt(theirs) : ffGoalAt(e.ffPost);
          if (ffEngaged(e.ffPost, R.AGGRO)) wanting.push({ e, urgent: 0 });
        } else if (e.ffRole === 'raider') {
          const tol = e.type === 'ghost' ? 80 : 44;
          if (ours.state !== 'carried' && e.ffRunning && nearPoint(e, ours, R.TOUCH, tol)) {
            Object.assign(ours, { state: 'carried', carrier: e });
            showStatus('flag', 'Your flag has been taken!', { critical: true, ms: 3600 });
            storySfx([['station-alarm', 0]]);
          }
          if (ours.carrier === e) {
            e.ffGoal = c.enemyBase;
            if (nearPoint(e, c.enemyBase, R.BASE_HALF, tol) && theirs.state === 'home') {
              c.score.enemy++;
              c.captures.push({ by: 'enemy', at: Math.round(run.time) });
              flagHome(ours);
              e.ffRunning = false;
              showStatus('flag', `Raiders captured your flag. You ${c.score.player}, raiders ${c.score.enemy}.`, { critical: true, ms: 4200 });
              if (c.score.enemy >= R.CAPTURES) { endFirefight(false, 'captures'); return; }
            }
          } else if (carrier) {
            // Escort: a step behind the raider carrying your flag.
            e.ffGoal = ffGoalAt({ x: carrier.x + carrier.width / 2 - Math.sign(c.enemyBase.x - carrier.x) * 60, y: carrier.y + carrier.height });
          } else if (e.ffRunning) e.ffGoal = ffGoalAt(ours);
          else e.ffGoal = e.ffStage || (e.ffStage = ffGoalAt({ x: e.x + e.width / 2, y: e.y + e.height }));   // waits its turn where it entered
        }
      }
      const engaged = ffEngagement(wanting);
      for (const w of wanting) if (engaged.has(w.e)) w.e.ffGoal = null;
      // Roles refill over time: defenders at their posts, raiders from the lanes on their side.
      c.timers.defender -= dt; c.timers.raider -= dt; c.timers.interceptor = (c.timers.interceptor ?? 0) - dt;
      // Not enough hostiles to intercept the carrier: fresh ones from the lanes nearest your base.
      if (carrying && ffAlive('interceptor') < wantI && !enemies.some(e => e.ffRole === 'defender' && !e.defeated) && c.timers.interceptor <= 0) {
        const lanes = (layout.encounters || []).map(l => ({ x: l.x + 16, y: l.y })).sort((a, b) => Math.abs(a.x - c.playerBase.x) - Math.abs(b.x - c.playerBase.x)).slice(0, 4);
        c.timers.interceptor = spawnRole('interceptor', lanes) ? R.respawnMs.interceptor : 1500;
      }
      if (ffAlive('defender') < (R.defenders[d] ?? 3) && c.timers.defender <= 0) {
        const taken = enemies.filter(e => e.ffRole === 'defender').map(e => e.ffPost);
        const post = c.posts.find(p => !taken.includes(p)) || c.posts[0];
        c.timers.defender = spawnRole('defender', [post], { ffPost: post }) ? R.respawnMs.defender : 1200;
      }
      if (ffAlive('raider') < (R.raiders[d] ?? 2) && c.timers.raider <= 0) {
        const lanes = (run.obj.raiderLanes || []).map(([x, y]) => ({ x: x + 16, y }));
        const slots = (R.raiders[d] ?? 3) - ffAlive('raider');
        c.timers.raider = reinforceRole('raider', lanes.length ? lanes : [c.enemyBase], slots) ? R.respawnMs.raider : 1500;
      }
      if (run.time >= R.TIME_MS + FF.INTRO_MS) endFirefight(c.score.player > c.score.enemy, 'time');
    }

    // ---- Infiltrate and Destroy.
    function beginInfiltrate() {
      const run = ff, R = FF_RULES.infiltrate, inf = run.inf, d = SETTINGS.difficulty;
      run.phase = 'active';
      // Every terminal's guards; any that can't enter yet (a sheet still loading, the cap) wait their turn.
      inf.pendingGuards = [];
      inf.targets.forEach((t, i) => { for (let k = 0; k < (R.guards[d] ?? 2) && k < t.posts.length; k++) inf.pendingGuards.push({ post: t.posts[k], target: i }); });
      inf.pendingGuards = inf.pendingGuards.filter(g => !spawnRole('guard', [g.post], { ffPost: g.post, ffTarget: g.target }));
      inf.guardTimer = 500;
      inf.hunterTimer = R.hunterMs[d] ?? 24000;
      stageBanner = { text: 'Infiltrate and Destroy', at: performance.now() };
      announceStatus(`Infiltrate and Destroy. Disable ${R.TARGETS} terminals in order, then reach extraction.`);
    }
    function ffNearTerminal(t) { return t && !player.isClimbing && nearPoint(player, t, FF_RULES.infiltrate.RANGE, 4); }
    function interruptDisable(text) {
      const inf = ff.inf;
      inf.disabling = false;
      inf.progress = 0;
      inf.interrupts++;
      showStatus('disable', text, { critical: true, ms: 3600 });
    }
    // Guards rotate toward the active terminal, or after the alarm toward
    // extraction's approaches, each to its own post.
    function ffRotateGuards() {
      const inf = ff.inf;
      const t = inf.targets[inf.index];
      const posts = t ? (t.posts.length ? t.posts : [t]) : (ff.extractPosts?.length ? ff.extractPosts : [inf.extract]);
      let k = 0;
      for (const e of enemies) {
        if (e.ffRole !== 'guard' || e.defeated || (t && e.ffTarget === inf.index)) continue;
        if (t && e.ffTarget > inf.index) continue;   // later terminals keep their own guards
        e.ffTarget = t ? inf.index : -1;
        e.ffPost = posts[k++ % posts.length];
        e.ffRotated = (e.ffRotated || 0) + 1;
      }
    }
    function updateInfiltrate(dt) {
      const run = ff, R = FF_RULES.infiltrate, inf = run.inf, d = SETTINGS.difficulty;
      const t = inf.targets[inf.index];
      if (t) {
        if (!inf.disabling && ffUseTap && ffNearTerminal(t)) {
          inf.disabling = true; inf.progress = 0;
          playFoley('interact', selectSfx);
          announceStatus('Disabling. Stay at the terminal.');
        }
        if (inf.disabling) {
          if (!ffNearTerminal(t)) interruptDisable('You left the terminal: the disable was interrupted.');
          else {
            inf.progress += dt;
            if (inf.progress >= R.DISABLE_MS) {
              t.done = true; inf.disabling = false; inf.progress = 0; inf.index++;
              recordAwards({ '33': 1, '88': Number(shieldRaised) });
              addFloatingText(t.x, t.y - 46, 'OFFLINE', '#ffcf7a');
              if (customArenaMap()) arenaSignal();
              else storySfx([['bulkhead-servo', 0]]);
              // Its guards rotate: to the next active terminal, or (after the
              // last) to the approaches to extraction.
              ffRotateGuards();
              if (inf.index >= inf.targets.length) {
                inf.alarm = true;
                inf.hunterTimer = 2000;
                storySfx([['station-alarm', 0]]);
                showStatus('disable', 'All targets down. Extraction is open: get out.', { critical: true, ms: 4200 });
              } else announceStatus(`Target ${inf.index} down. Next: target ${inf.index + 1} of ${inf.targets.length}.`);
            }
          }
        }
      }
      // Guards still waiting to enter (only for terminals not yet down).
      inf.guardTimer -= dt;
      if (inf.pendingGuards.length && inf.guardTimer <= 0) {
        inf.guardTimer = 500;
        inf.pendingGuards = inf.pendingGuards.filter(g => g.target >= inf.index && !spawnRole('guard', [g.post], { ffPost: g.post, ffTarget: g.target }));
      }
      for (const e of enemies) if (e.ffRole === 'hunter' && !e.defeated) ffPress(e);
      // Guards hold their posts; the ones at the terminal being disabled press
      // in first; any near the player may engage, within the chase cap.
      const wanting = [];
      for (const e of enemies) {
        if (e.ffRole !== 'guard' || e.defeated) continue;
        e.ffGoal = ffGoalAt(e.ffPost);
        if (inf.disabling && e.ffTarget === inf.index) wanting.push({ e, urgent: 2 });
        else if (ffEngaged(e.ffPost, R.AGGRO)) wanting.push({ e, urgent: inf.alarm ? 1 : 0 });
      }
      const engaged = ffEngagement(wanting);
      for (const w of wanting) if (engaged.has(w.e)) w.e.ffGoal = null;
      // Hunters come in from the lanes now and then; after the alarm, often.
      inf.hunterTimer -= dt;
      if (inf.hunterTimer <= 0) {
        const lanes = (layout.encounters || []).map(l => ({ x: l.x + 16, y: l.y }));
        const slots = Math.min(arrivalSize(), Math.max(0, (FF_RULES.CHASE_CAP[d] ?? 3) - ffAlive('hunter')));
        inf.hunterTimer = reinforceRole('hunter', lanes, slots) ? (inf.alarm ? R.alarmHunterMs : R.hunterMs[d] ?? 24000) : 1500;
      }
      if (inf.alarm && nearPoint(player, inf.extract, R.EXTRACT_HALF, 6)) { endFirefight(true, 'extracted'); return; }
      if (run.time >= R.TIME_MS + FF.INTRO_MS) endFirefight(false, 'time');
    }

    function beginFirefightWave() {
      const run = ff;
      const wave = run.waves[run.wave];
      run.phase = 'active';
      run.pending = wave.list.map(type => ({ type }));
      run.next = 600;
      run.failSince = null;
      const text = wave.final ? `Final wave · ${wave.label}` : `Wave ${run.wave + 1} · ${wave.label}`;
      stageBanner = { text, at: performance.now() };
      announceStatus(`${text}. ${wave.list.length} hostiles.`);
      if (wave.final) {
        if (customArenaMap()) arenaSignal();
        else storySfx([['station-alarm', 0]]);
      }
    }

    function completeFirefightWave() {
      const run = ff;
      run.wave++;
      if (activeProfile?.awards) awards.add(activeProfile.awards, { '34': 1 });
      if (run.wave >= FF.WAVE_COUNT) { endFirefight(true); return; }
      run.phase = 'intermission';
      recordAwards({}, true);
      run.timer = FF.INTERMISSION_MS;
      // A short restock: the kit's reserves, some health, a grenade, and a
      // medkit at the start bay's recovery point.
      const kit = FF.KITS[run.stage];
      for (const key of WEAPON_KEYS) if (player.ownedWeapons[key]) player.reserveAmmo[key] = Math.max(player.reserveAmmo[key], kit.reserve[key] || (RARE_WEAPONS.includes(key) ? WEAPONS[key].magazine : 0));
      player.health = Math.min(100, player.health + 30);
      player.grenades = Math.min(GRENADE_MAX, player.grenades + 1);
      const [rx, ry] = layout.arena.mission.recovery[0];
      if (!pickups.some(pk => pk.type === 'health' && Math.abs(pk.x - rx) < 8)) pickups.push({ type: 'health', resupply: true, value: 25, x: rx, y: ry - 20, restY: ry - 20, vy: 0, width: 12, height: 12 });
      addFloatingText(player.x + player.width / 2, player.y - 10, 'RESTOCK', '#8adddf');
      announceStatus(`Wave ${run.wave} cleared. Restocked. Next wave in ${Math.round(FF.INTERMISSION_MS / 1000)} seconds.`);
    }

    // Records, by game type and destination, under their own key (the
    // campaign save is never touched). Survival's stay under `stages`, where
    // they always were; the other types under `types.<type>`.
    function loadFirefightBests() { return readFirefightBests(activeProfile?.firefight); }
    let firefightBests = loadFirefightBests();
    const ffRecords = type => (type === 'survival' || !type ? firefightBests.stages : firefightBests.types[type]);
    const ffRecord = (type, stage) => ffRecords(type)?.[stage];
    function endFirefight(won, reason = won ? 'cleared' : 'downed') {
      const run = ff;
      if (!run || run.result) return;
      run.result = won ? 'won' : 'lost';
      run.reason = reason;
      if (run.inf) run.inf.disabling = false;
      const t = Math.round(run.time);
      const faster = best => won && (best.bestTime === null || t < best.bestTime);
      const records = ffRecords(run.type);
      if (run.type === 'ctf') {
        const c = run.ctf, margin = c.score.player - c.score.enemy;
        const best = records[run.stage] ||= { runs: 0, wins: 0, bestCaptures: 0, bestMargin: null, bestTime: null };
        best.runs++;
        run.newBest = c.score.player > best.bestCaptures || (best.bestMargin === null || margin > best.bestMargin) || faster(best);
        best.bestCaptures = Math.max(best.bestCaptures, c.score.player);
        best.bestMargin = best.bestMargin === null ? margin : Math.max(best.bestMargin, margin);
        if (won) { best.wins++; best.bestTime = best.bestTime === null ? t : Math.min(best.bestTime, t); }
      } else if (run.type === 'infiltrate') {
        const done = run.inf.targets.filter(x => x.done).length;
        const best = records[run.stage] ||= { runs: 0, wins: 0, bestTargets: 0, bestTime: null };
        best.runs++;
        run.newBest = done > best.bestTargets || faster(best);
        best.bestTargets = Math.max(best.bestTargets, done);
        if (won) { best.wins++; best.bestTime = best.bestTime === null ? t : Math.min(best.bestTime, t); }
      } else {
        run.cleared = won ? FF.WAVE_COUNT : run.wave;
        const best = records[run.stage] ||= { runs: 0, wins: 0, bestWaves: 0, bestTime: null };
        best.runs++;
        run.newBest = run.cleared > best.bestWaves || faster(best);
        best.bestWaves = Math.max(best.bestWaves, run.cleared);
        if (won) { best.wins++; best.bestTime = best.bestTime === null ? t : Math.min(best.bestTime, t); }
      }
      if (activeProfile) activeProfile.firefight = firefightBests;
      const delta = won ? {
        '25': Number(run.hardOnly),
        '35': Number(run.type === 'infiltrate' && run.inf.interrupts === 0),
        '36': Number(run.type === 'ctf' && run.ctf.score.enemy === 0),
        '37': Number(run.type === 'infiltrate' && t <= 90000),
        '38': Number(run.type === 'survival' && player.health >= 75),
        '45': Number(STANDARD_WEAPONS.every(key => player.ownedWeapons[key])),
        '50': Number(run.weaponsWithKills.size >= 3)
      } : {};
      if (won) {
        const rareKills = RARE_WEAPONS.filter(key => run.weaponsWithKills.has(key)).length;
        delta['68'] = Number(run.deployedGear?.size === SUPPORT_IDS.length);
        delta['75'] = Number(run.shieldBlocks > 0 && run.supportKills > 0);
        delta['89'] = Number(run.hardOnly && rareKills > 0);
        delta['99'] = Number(RARE_WEAPONS.every(key => player.ownedWeapons[key]));
        delta['100'] = Number(rareKills >= 2);
        const classic = awards.stageIds.indexOf(run.stage);
        if (run.revisit && classic >= 0) {
          delta[String(76 + classic)] = 1;
          if (run.type !== 'survival') delta[String(81 + classic)] = 1;
          if (run.type === 'survival' && run.supportKills > 0) delta['86'] = 1;
          if (run.type === 'infiltrate' && t <= 150000) delta['90'] = 1;
        }
      }
      recordAwards(delta, true);
      showEnd('firefight');
    }
    // A record in a few words: for a destination row (short) or a status line.
    function ffBestText(type, best, short = false) {
      if (type === 'ctf') return short ? `${best.wins} won · best ${best.bestCaptures} flags` : `${best.wins} of ${best.runs} won · best ${best.bestCaptures} captures${best.bestTime !== null ? ` · fastest ${clockText(best.bestTime)}` : ''}`;
      if (type === 'infiltrate') return short ? `${best.wins} won · best ${best.bestTargets}/${FF_RULES.infiltrate.TARGETS}` : `${best.wins} of ${best.runs} extracted · best ${best.bestTargets}/${FF_RULES.infiltrate.TARGETS} targets${best.bestTime !== null ? ` · fastest ${clockText(best.bestTime)}` : ''}`;
      return short ? `Best ${best.bestWaves}/${FF?.WAVE_COUNT || 5}` : `best ${best.bestWaves}/${FF.WAVE_COUNT} waves`;
    }
    function ffHeading() {
      if (!ff) return 'Overrun';
      if (ff.type === 'ctf') return ff.result === 'won' ? 'Flags taken' : ff.reason === 'downed' ? 'Downed' : ff.reason === 'time' ? 'Time up' : 'Flag lost';
      if (ff.type === 'infiltrate') return ff.result === 'won' ? 'Extracted' : ff.reason === 'time' ? 'Window closed' : 'Mission failed';
      return ff.result === 'won' ? 'Arena held' : 'Overrun';
    }
    function ffHudTag() {
      if (ff?.type === 'ctf') return `FLAGS ${ff.ctf.score.player}–${ff.ctf.score.enemy}`;
      if (ff?.type === 'infiltrate') return ff.inf.alarm ? 'EXTRACT' : `TARGET ${Math.min(ff.inf.index + 1, ff.inf.targets.length)}/${ff.inf.targets.length}`;
      return `WAVE ${Math.min(FF.WAVE_COUNT, (ff?.wave ?? 0) + 1)}/${FF.WAVE_COUNT}`;
    }
    // The results of a Capture the Flag or Infiltrate and Destroy run.
    function ffReport() {
      const run = ff, stage = ffMapById(run.stage), out = [];
      const diff = `${SETTINGS.difficulty[0].toUpperCase()}${SETTINGS.difficulty.slice(1)}`;
      const best = ffRecord(run.type, run.stage);
      if (run.type === 'ctf') {
        const c = run.ctf, R = FF_RULES.ctf;
        out.push(['gameover-story', run.result === 'won'
          ? (run.reason === 'time' ? `Time ran out with you ahead on ${stage.name}.` : `${R.CAPTURES} flags carried home across ${stage.name}.`)
          : run.reason === 'downed' ? `Downed on ${stage.name} with the score at ${c.score.player}–${c.score.enemy}.`
          : run.reason === 'time' ? `Time ran out on ${stage.name} without a lead.` : `The raiders carried your flag home ${R.CAPTURES} times.`]);
        if (run.reason === 'downed' && fatalHit) out.push(['gameover-summary', `Downed by ${article(fatalHit.label)}.`]);
        out.push(['gameover-summary', `Captures ${c.score.player}–${c.score.enemy} · Time ${clockText(run.time)} · ${diff}`]);
      } else {
        const inf = run.inf, done = inf.targets.filter(t => t.done).length;
        out.push(['gameover-story', run.result === 'won' ? `All ${inf.targets.length} targets down on ${stage.name}, and out through extraction.`
          : run.reason === 'time' ? `The extraction window closed with ${done} of ${inf.targets.length} targets down.` : `Downed on ${stage.name} with ${done} of ${inf.targets.length} targets down.`]);
        if (run.reason === 'downed' && fatalHit) out.push(['gameover-summary', `Downed by ${article(fatalHit.label)}.`]);
        out.push(['gameover-summary', `Targets ${done}/${inf.targets.length} · Time ${clockText(run.time)} · Interruptions ${inf.interrupts} · ${diff}`]);
      }
      out.push(['gameover-summary', `${run.type === 'ctf' ? 'Capture the Flag' : 'Infiltrate and Destroy'} · Seed ${run.seed} · Map v${run.version}${run.fallback ? ' · standby arena' : ''}`]);
      if (best) out.push(['gameover-summary', `${run.newBest ? 'New best · ' : 'Best · '}${ffBestText(run.type, best)} · campaign progress unchanged`]);
      return out;
    }
    const clockText = ms => { const sec = Math.max(0, Math.round(ms / 1000)); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };

    // ---------------------------------------------------------------------
    // Authored encounters: each room's budgets run only during their story
    // steps and only while the player is in that room. A budget is finite,
    // so a cleared room stays quiet; recovery rooms have none.
    let encounterState = {};
    const ENCOUNTER_SCALE = { easy: 0.8, normal: 1, hard: 1.25 };
    const encounterCap = set => set.cap + arrivalSize() - 1;
    function roomAt(x, y) {
      let best = null;
      for (const room of layout.rooms || []) {
        if (x < room.x0 || x > room.x1 || y <= room.y0 || y > room.y1 + 1) continue;   // feet on a room's top edge stand in the room above
        const area = (room.x1 - room.x0) * (room.y1 - room.y0);
        if (!best || area < best.area) best = { room, area };
      }
      return best?.room || null;
    }
    function updateAuthoredEncounters(dt) {
      const room = roomAt(player.x + player.width / 2, player.y + player.height);
      const stepId = story?.data.steps[story.step]?.id;
      if (!stepId) return;
      if (!room) { updateGates(null, stepId); syncLocks(null, stepId); return; }
      const roster = window.SpaceMissions[layout.mission].roster;
      const rate = story.data.steps[story.step]?.spawnRate || 1;
      const maxEnemies = 4 + arrivalSize() * 2;
      const stageId = STAGES[stageIndex].id;
      (room.encounters || []).forEach((set, i) => {
        if (!set.steps.includes(stepId)) return;
        // `after`: held until that story trigger has fired (the elves' first
        // appearance waits for their confrontation).
        if (set.after && !story.fired.has(set.after)) return;
        const key = `${room.id}#${i}`;
        // `firstDelay`: ms before the first arrival (default 900), so an opening line lands before the fight.
        const st = encounterState[key] ||= { left: Math.round(set.budget * (ENCOUNTER_SCALE[SETTINGS.difficulty] || 1)), next: set.firstDelay ?? 900, spawned: 0, stalled: 0, startedAt: elapsedTime, kills: 0 };
        // A quota gate that has opened (met or released) sends nobody more.
        if (set.quota && gateProgress(room.id, stepId)?.open) return;
        st.next -= dt * rate;
        if (st.left <= 0 || st.next > 0) return;
        // Not straight after a talk closes: the player gets their bearings first.
        if (elapsedTime - (story.resumeAt ?? -Infinity) < TALK_RESUME_GRACE_MS) return;
        // A budget that can't find a fair entry for 6 s gives up one spawn,
        // so a locked room always clears (a quota gate then degrades).
        if (st.stalled > 6000) { st.left--; st.skipped = (st.skipped || 0) + 1; st.stalled = 0; return; }
        const alive = enemies.filter(e => e.encounter === key).length;
        const slots = Math.min(encounterCap(set) - alive, maxEnemies - enemies.length);
        if (slots <= 0) { st.next = 300; return; }
        // The room's allowlist (roster ids) narrows the stage's; a family
        // whose sheet failed to load drops out, and the rest of the roster
        // stands in. With nobody eligible the budget is spent quietly, so a
        // locked room still opens.
        const allow = id => roster[id] && (!room.enemies || room.enemies.includes(id)) && enemyEligible(stageId, roster[id].base);
        const options = Object.entries(set.roster).filter(([id]) => allow(id));
        if (!options.length) {
          const loading = Object.keys(set.roster).some(id => roster[id] && EXPANSION[roster[id].base] && !expansionArt[roster[id].base] && !expansionFailed[roster[id].base]);
          if (loading) { st.next = 400; return; }
          st.left = 0; st.reduced = true; return;
        }
        const entries = options.map(([id, weight]) => ({ item: roster[id].base, weight }));
        const points = layout.encounters.filter(p => p.room === room.id && set.entries.some(([x, y]) => x === p.x && y === p.y));
        const spread = formationPoints(points, 88);
        let arrived = 0;
        while (arrived < Math.min(slots, arrivalSize()) && st.left > 0) {
          const pick = weightedChoice(entries);
          const sides = arrived ? -(Math.sign(enemies.at(-1).x - player.x) || 1) : 0;
          const types = [...new Set([pick, ...entries.map(entry => entry.item)])];
          let group = [];
          for (const type of types) {
            if (type === 'zombie') {
              const size = swarmSize(st.left, slots - arrived);
              group = spawnSwarm(size, { points, side: sides });
            } else if (spawnEnemy({ type, points: spread, side: sides })) group = [enemies.at(-1)];
            if (group.length) break;
          }
          if (!group.length) break;
          group.forEach((e, j) => {
            e.encounter = key;
            if (set.tuning?.pounce && EXPANSION[e.type]?.kind === 'pounce') {
              e.pounceTune = set.tuning.pounce;
              if (set.tuning.pounce.holdRange) e.preferredRange = set.tuning.pounce.holdRange;
            }
            assignTactics(e, st.spawned++);
            if (j === 0 || !e.swarm) warnArrival(e);
          });
          arrived += group.length;
          st.left -= group.length;
        }
        if (arrived > 0) {
          st.next = set.every * (1.2 + Math.random() * 0.3);
          st.stalled = 0;
        } else if (slots < 2 && entries.every(entry => entry.item === 'zombie') && st.left >= 2) {
          st.next = 300;
        } else if (st.left === 1 && entries.every(entry => entry.item === 'zombie')) {
          // A requeued orphan cannot make a pack on its own.
          st.left = 0;
          st.skipped = (st.skipped || 0) + 1;
        } else { st.next = 350; st.stalled += 350; }
      });
      updateGates(room, stepId);
      syncLocks(room, stepId);
    }

    // Connectors with a `lock` seal while their room's encounter for the
    // step is under way and the player is inside; cleared, they open with
    // the door cue. A lock never closes on the player.
    // A room locks once per attempt: from its first spawn while the player
    // is inside until it's cleared; once released it never re-locks. As a
    // safety it also opens after LOCK_MAX_MS, or when the player has nothing
    // left to fight with (no rounds in any weapon, no grenades).
    const LOCK_MAX_MS = 100000;
    // The safety limit grows with the room's own fight: 1.5× its budgets at
    // their cadence, plus 30 s, and never under LOCK_MAX_MS.
    function lockLimit(room, stepId) {
      const step = story.data.steps.find(st => st.id === stepId);
      const scale = ENCOUNTER_SCALE[SETTINGS.difficulty] || 1;
      const work = (room?.encounters || []).filter(set => set.steps.includes(stepId)).reduce((sum, set) => sum + set.budget * scale * set.every / (step?.spawnRate || 1), 0);
      return Math.max(LOCK_MAX_MS, work * 1.5 + 30000);
    }
    // ---------------------------------------------------------------------
    // Kill quotas (opt-in `quota: { id, kills }` on an authored encounter
    // set). One query, gateProgress(), answers for the room's doors, the
    // consoles and exit that wait on the room (`clearOf`) and the status
    // lane, so they can never disagree.
    //   active    the set has spawned and its target isn't met
    //   met       credited defeats reached the target
    //   released  a failsafe opened it early: `why` says which, and the true
    //             count stays as it was (never shown as met)
    //   degraded  fewer hostiles can still arrive than the target needs
    //             (blocked lanes, missing art, lost slots): it opens once
    //             everything that can come has been dealt with
    // Credit: only through the shared defeat path (damageEnemy), once per
    // enemy, for an enemy of this set standing in the room. A despawned
    // enemy gives its slot back (at most QUOTA_REQUEUE times per set).
    const QUOTA_REQUEUE = 3;
    function quotaTarget(set) {
      const scale = ENCOUNTER_SCALE[SETTINGS.difficulty] || 1;
      const budget = Math.round(set.budget * scale);
      return Math.max(1, Math.min(budget, Math.round(set.quota.kills * scale)));
    }
    // The quota set of a room for a step, if any.
    function quotaSet(roomId, stepId) {
      const room = layout.rooms?.find(r => r.id === roomId);
      const i = (room?.encounters || []).findIndex(set => set.quota && set.steps.includes(stepId));
      return i < 0 ? null : { room, set: room.encounters[i], key: `${roomId}#${i}` };
    }
    const QUOTA_WHY = { timeout: 'the fight ran long', 'no ammo': 'you are out of ammo', short: 'no more hostiles are coming', 'no art': 'no hostiles could deploy', restored: 'cleared before this checkpoint' };
    function gateProgress(roomId, stepId = story?.data.steps[story.step]?.id) {
      const q = roomId && stepId && layout.authored ? quotaSet(roomId, stepId) : null;
      if (!q) return null;
      const st = encounterState[q.key];
      const gate = encounterState[`gate:${q.set.quota.id}:${stepId}`] || {};
      const target = quotaTarget(q.set);
      const kills = st?.kills || 0;
      const alive = enemies.filter(e => e.encounter === q.key).length;
      const left = st ? Math.max(0, st.left) : Math.round(q.set.budget * (ENCOUNTER_SCALE[SETTINGS.difficulty] || 1));
      const met = kills >= target;
      const state = met ? 'met' : gate.state === 'released' ? 'released' : st?.spawned > 0 ? 'active' : 'idle';
      const lockConn = layout.connectors.find(c => c.lock?.room === roomId && c.lock.steps.includes(stepId));
      return { id: q.set.quota.id, key: q.key, room: roomId, step: stepId, target, kills, alive, left, state, why: met ? 'quota' : gate.why || null,
        degraded: !met && kills + alive + left < target, open: met || gate.state === 'released',
        label: q.set.quota.label || lockConn?.lock.label || q.room.label };
    }
    // A defeat through damageEnemy: credited once, to its own set, inside its room.
    function creditDefeat(e) {
      if (!e.encounter || e.credited) return false;
      const st = encounterState[e.encounter];
      if (!st) return false;
      const roomId = e.encounter.slice(0, e.encounter.lastIndexOf('#'));
      if (roomAt(e.x + e.width / 2, e.y + e.height)?.id !== roomId) { st.outside = (st.outside || 0) + 1; return false; }
      e.credited = true;
      st.kills = (st.kills || 0) + 1;
      st.lastCreditAt = elapsedTime;
      return true;
    }
    // An encounter enemy removed without a defeat (despawned off route or far behind).
    function releaseEncounterSlot(e) {
      const st = e.encounter && encounterState[e.encounter];
      if (!st || e.defeated) return;
      if ((st.requeued || 0) < QUOTA_REQUEUE) { st.left++; st.requeued = (st.requeued || 0) + 1; }
      else st.lost = (st.lost || 0) + 1;
    }
    // One defeat short and stalled: when a required fight has gone
    // QUOTA_STALL_MS with no credited defeat, no hit on its last eligible
    // enemy, and that enemy out of view (but alive, in the room and on a
    // route the player can follow), the status line points out the deck and
    // the ladder, drop or doorway to it, once per stall. It clears when the
    // fight resumes (a hit on it, a defeat, it in view on the player's deck),
    // when the gate opens, or when the player leaves the room. An enemy that
    // despawned, has no route, or hasn't spawned yet gets no hint: the
    // existing recovery (requeue, stalled spawns, the lock limit) handles it,
    // and the count only ever moves through creditDefeat.
    const QUOTA_STALL_MS = 8000;
    let activeQuotaHint = null;
    const QUOTA_HINT_MS = 6000;
    const quotaHintLog = [];
    function quotaHint(g) {
      const st = encounterState[g.key];
      if (!st) return null;
      const eligible = enemies.filter(e => e.encounter === g.key && e.health > 0 && !e.defeated && roomAt(e.x + e.width / 2, e.y + e.height)?.id === g.room);
      // One short, or every hostile the room can field already out and hiding
      // (its cap reached or its budget spent): either way nobody more comes until they are found.
      const set = quotaSet(g.room, g.step)?.set;
      const held = eligible.length && set && (st.left <= 0 || eligible.length >= encounterCap(set));
      if (g.state !== 'active' || (g.kills !== g.target - 1 && !held)) { if (st.hint) st.hint.active = false; return null; }
      const last = g.kills === g.target - 1;
      const pr = regionAt(player);
      const h = st.hint;
      if (h?.active) {
        const e = h.enemy;
        const found = eligible.includes(e) && inCameraView(e, 0) && regionAt(e) === pr;
        const resumed = !eligible.includes(e) || (e.lastHurtAt ?? -Infinity) > h.at || found;
        if (resumed) { h.active = false; st.resumeAt = elapsedTime; quotaHintLog.push({ key: g.key, cleared: 'resumed', t: Math.round(elapsedTime) }); return null; }
        if (elapsedTime - h.at > QUOTA_HINT_MS) { h.active = false; return null; }
        return h;
      }
      const since = Math.max(st.lastCreditAt ?? st.startedAt ?? 0, st.resumeAt ?? -Infinity, ...eligible.map(e => e.lastHurtAt ?? -Infinity));
      if (elapsedTime - since < QUOTA_STALL_MS || h?.token === since) return null;
      if (!pr || !eligible.length || eligible.some(e => inCameraView(e, 0))) return null;
      const w = hostileWay(eligible);
      if (!w) return null;
      st.hint = { token: since, at: elapsedTime, active: true, enemy: w.e, text: last ? `Last hostile: ${w.deck}, ${w.way}` : `${eligible.length} hostiles held up: ${w.deck}, ${w.way}`, point: w.point, kind: w.kind, side: w.side };
      quotaHintLog.push({ key: g.key, text: st.hint.text, t: Math.round(elapsedTime) });
      if (quotaHintLog.length > 50) quotaHintLog.shift();
      return st.hint;
    }

    // Which way to the nearest of these hostiles by the route (fewest
    // ladders and drops, then the nearest): the deck it is on and the way
    // there, said from where the player stands, and the point to mark.
    function hostileWay(eligible) {
      const pr = regionAt(player);
      if (!pr) return null;
      let best = null;
      for (const e of eligible) {
        const er = regionAt(e);
        if (!er) continue;
        const route = er === pr ? { depth: 0, edge: null } : navRoute(pr, er, true);
        if (!route) continue;
        if (!best || route.depth < best.route.depth || (route.depth === best.route.depth && Math.abs(e.x - player.x) < Math.abs(best.e.x - player.x))) best = { e, route, er };
      }
      if (!best) return null;
      const { e, route, er } = best;
      const centre = player.x + player.width / 2;
      const edge = route.edge;
      const point = edge ? { x: edge.kind === 'ladder' ? edge.ladder.x + edge.ladder.width / 2 : edge.x, y: player.y + player.height } : { x: e.x + e.width / 2, y: player.y + player.height };
      const side = point.x < centre ? 'left' : 'right';
      const deck = er.y < pr.y - 1 ? 'upper deck' : er.y > pr.y + 1 ? 'lower deck' : 'this deck';
      // A doorway on the way (a connector opening at the player's height between them and the point).
      const feet = player.y + player.height;
      const door = layout.connectors.find(c => ['doorway', 'tunnel', 'shortcut'].includes(c.kind) && c.at[2] >= feet - 1 && c.at[1] < feet - 20 &&
        Math.min(centre, point.x) < c.at[0] && c.at[0] < Math.max(centre, point.x));
      const way = edge?.kind === 'ladder' ? `ladder to your ${side}` : edge?.kind === 'drop' ? `drop down to your ${side}` : door ? `through the doorway to your ${side}` : `to your ${side}`;
      const kind = edge?.kind === 'ladder' ? (er.y < pr.y ? 'up' : 'down') : edge?.kind === 'drop' ? 'down' : 'side';
      return { e, point, kind, side, deck, way };
    }
    // At a console locked out by hostiles the player can't see (the last of
    // a room's security on another deck, say), the lockout line also says
    // where they are, and the same chevron marks the ladder or drop. It
    // lasts as long as the line, and ends once one of them is in view.
    let lockoutHint = null;
    function lockoutWhere(roomId) {
      const left = enemies.filter(e => e.health > 0 && !e.defeated && roomAt(e.x + e.width / 2, e.y + e.height)?.id === roomId);
      if (!left.length || left.some(e => inCameraView(e, 0))) return null;
      const w = hostileWay(left);
      if (!w) return null;
      lockoutHint = { at: elapsedTime, until: elapsedTime + 5200, enemies: left, point: w.point, kind: w.kind, side: w.side };
      return `${left.length} left: ${w.deck}, ${w.way}.`;
    }

    // The hint's mark in the world: a chevron over the ladder or drop it
    // names (up or down), at the player's deck. A shape, not only colour;
    // reduced effects hold it still.
    function drawQuotaHint(view) {
      const h = activeQuotaHint || lockoutHint;
      if (!h || h.kind === 'side' || gameState !== 'play') return;
      const { x, y } = h.point;
      if (!onScreen(view, x - 20, y - 90, 40, 90)) return;
      const bob = effectsReduced() ? 0 : Math.sin(performance.now() / 260) * 3;
      const cy = y - 62 + bob, up = h.kind === 'up';
      ctx.save();
      ctx.fillStyle = 'rgba(8,12,18,0.8)';
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, cy, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#ffd27a';
      ctx.beginPath();
      if (up) { ctx.moveTo(x - 6, cy + 4); ctx.lineTo(x, cy - 5); ctx.lineTo(x + 6, cy + 4); }
      else { ctx.moveTo(x - 6, cy - 4); ctx.lineTo(x, cy + 5); ctx.lineTo(x + 6, cy - 4); }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }

    // Gate transitions for the current step, and the one contextual counter
    // in the status lane: the gate of the room the player stands in.
    function updateGates(room, stepId) {
      let shown = null;
      for (const r of layout.rooms || []) {
        const g = gateProgress(r.id, stepId);
        if (!g) continue;
        const gk = `gate:${g.id}:${stepId}`;
        const gate = encounterState[gk] ||= { state: 'idle' };
        const st = encounterState[g.key];
        if (gate.state === 'idle' && g.state === 'active') { gate.state = 'active'; gate.since = elapsedTime; }
        if (gate.state === 'active') {
          let why = null;
          if (g.state === 'met') why = 'quota';
          else if (playerOutOfAmmo()) why = 'no ammo';
          else if (elapsedTime - (st?.startedAt ?? elapsedTime) > lockLimit(r, stepId)) why = 'timeout';
          else if (g.degraded && g.left === 0 && g.alive === 0) why = st?.reduced ? 'no art' : 'short';
          if (why) {
            gate.state = why === 'quota' ? 'met' : 'released';
            gate.why = why;
            gate.at = elapsedTime;
            gate.kills = g.kills;
            if (room?.id === r.id) {
              if (why === 'quota') showStatus('quota', `${g.label} clear · ${Math.min(g.kills, g.target)} / ${g.target} eliminated`, { ms: 3500 });
              else showStatus('quota', `${g.label} released: ${QUOTA_WHY[why]} · ${g.kills} / ${g.target}`, { ms: 5000 });
            }
          }
        }
        if (room?.id === r.id && gate.state === 'active') shown = gateProgress(r.id, stepId);
        // A hint belongs to the room the player is in, while its gate is active.
        else if (st?.hint?.active) st.hint.active = false;
      }
      // Count updates are quiet; the first sight of a gate, its result, and a
      // stall hint (once) are announced. A count never reads past its target.
      const hint = shown ? quotaHint(shown) : null;
      activeQuotaHint = hint;
      if (shown) {
        const count = `ELIMINATE HOSTILES · ${Math.min(shown.kills, shown.target)} / ${shown.target}${shown.degraded ? ' · reinforcements thinning' : ''}`;
        if (hint) showStatus('quota', `${count} · ${hint.text}`, { ms: 700 });
        else showStatus('quota', count, { ms: 700, silentUpdate: true });
      } else if (statusState.current?.key === 'quota' && /^ELIMINATE/.test(statusState.current.text)) hideStatus('quota');
    }
    // After a checkpoint restore: a quota gate in a room wholly behind the
    // checkpoint, with no unfinished objective waiting on it, counts as
    // cleared (it stays quiet and never re-seals behind the player). Every
    // other gate of the step starts fresh.
    function restoreGates(checkpointX) {
      const step = story?.data.steps[story.step];
      if (!step || !layout.authored) return;
      const waiting = new Set([...(step.anchors || [step.anchor]).filter(id => id && !story.done.has(id)).map(id => story.data.anchors[id]?.clearOf), step.type === 'reach' ? layout.exit?.clearOf : null].filter(Boolean));
      for (const r of layout.rooms || []) {
        const q = quotaSet(r.id, step.id);
        if (!q || r.x1 > checkpointX || waiting.has(r.id)) continue;
        encounterState[q.key] = { left: 0, next: Infinity, spawned: 0, stalled: 0, startedAt: elapsedTime, kills: 0, restored: true };
        encounterState[`gate:${q.set.quota.id}:${step.id}`] = { state: 'released', why: 'restored', at: elapsedTime, kills: 0 };
        encounterState[`lock:${r.id}:${step.id}`] = { state: 'done', why: 'restored', at: elapsedTime };
      }
    }
    function playerOutOfAmmo() {
      return player.grenades === 0 && WEAPON_KEYS.every(k => !player.ownedWeapons[k] || (player.ammoInClip[k] === 0 && player.reserveAmmo[k] === 0));
    }
    function syncLocks(room, stepId) {
      const want = [];
      for (const conn of layout.connectors) {
        if (!conn.lock || !conn.lock.steps.includes(stepId)) continue;
        const lockRoom = layout.rooms.find(r => r.id === conn.lock.room);
        const lockKey = `lock:${lockRoom.id}:${stepId}`;
        const ls = encounterState[lockKey] ||= { state: 'idle', since: 0 };
        if (ls.state === 'done') continue;
        // A quota room holds while its gate is active; any other room while its sets are under way.
        const gate = gateProgress(lockRoom.id, stepId);
        const busy = gate ? gate.state === 'active' : (lockRoom.encounters || []).some((set, i) => {
          if (!set.steps.includes(stepId)) return false;
          const key = `${lockRoom.id}#${i}`;
          const st = encounterState[key];
          return st && st.spawned > 0 && (st.left > 0 || enemies.some(e => e.encounter === key));
        });
        if (gate && gate.open && ls.state === 'held') { ls.state = 'done'; ls.why = gate.why === 'quota' ? 'quota' : gate.why; ls.at = elapsedTime; continue; }
        const inside = room?.id === lockRoom.id;
        // Left by an unsealed way (a drop between catwalks, say): budgets only
        // run where the player is, so a lock behind them would never clear.
        if (ls.state === 'held') ls.outside = inside ? 0 : (ls.outside || 0) + STEP_MS;
        const gone = ls.state === 'held' && ls.outside > 10000;
        if (ls.state === 'held' && (!busy || gone || elapsedTime - ls.since > lockLimit(lockRoom, stepId) || playerOutOfAmmo())) {
          ls.state = 'done';
          ls.why = !busy ? 'cleared' : gone ? 'left' : (playerOutOfAmmo() ? 'no ammo' : 'timeout');
          ls.at = elapsedTime;
          continue;
        }
        if (ls.state === 'idle') {
          if (!busy) continue;
          // Started but the player already left: this room won't lock.
          if (!inside) { ls.state = 'done'; ls.why = 'left before the first spawn'; ls.at = elapsedTime; continue; }
        }
        const [x, top, bottom] = conn.at;
        const solid = window.SpaceStation.gateSolid(layout.solids, x, top, bottom, { door: conn.id });
        const held = story.locks.some(l => l.id === conn.id);
        if (!held && rectIntersect(player, solid)) continue;
        if (ls.state === 'idle') { ls.state = 'held'; ls.since = elapsedTime; }
        want.push({ id: conn.id, label: conn.lock.label || 'Sector lockdown', solid, lock: true });
      }
      const before = story.locks.map(l => l.id).join();
      if (before === want.map(l => l.id).join()) return;
      const released = story.locks.length > want.length;
      const engaged = want.find(l => !story.locks.some(o => o.id === l.id));
      story.locks = want;
      syncDoors(true);
      // A quota room's own status line carries the count and the result.
      const quotaRoom = room && gateProgress(room.id, stepId);
      if (engaged) showStatus('lock', quotaRoom ? `${engaged.label} sealed · eliminate ${quotaRoom.target} hostiles` : `${engaged.label}. Clear the room to open the doors.`, { critical: true, ms: quotaRoom ? 2500 : 4500 });
      else if (released && !want.length && !quotaRoom) showStatus('lock', 'Sector clear. Doors open.', { ms: 3000 });
      if (released && !want.length) {
        doorOpened('locks');
        sectorLull(room?.id || null);
        addFloatingText(player.x + player.width / 2, player.y - 10, 'SECTOR CLEAR', '#8adddf');
      }
    }

    // Authored supply caches placed on stage entry: ['health', x, y, hp] or
    // ['ammo', weapon, x, y, rounds] (a full magazine by default). A record
    // may end with { difficulty: [...] }: an emergency cache placed only on
    // those difficulties (where the supply audit showed a fight running dry).
    function placeSupplies() {
      for (const room of layout.rooms || []) for (const entry of room.supplies || []) {
        const opts = entry.at(-1) && typeof entry.at(-1) === 'object' ? entry.at(-1) : null;
        if (opts?.difficulty && !opts.difficulty.includes(SETTINGS.difficulty)) continue;
        const item = opts ? entry.slice(0, -1) : entry;
        const [kind] = item;
        const [x, y] = kind === 'ammo' ? item.slice(2, 4) : item.slice(1, 3);
        const pickup = kind === 'ammo'
          ? { type: 'ammo', ammoType: item[1], value: item[4] || WEAPONS[item[1]].magazine }
          : { type: 'health', value: item[3] || 15 };
        pickups.push({ ...pickup, x, y: y - 20, restY: y - 20, vy: 0, width: 12, height: 12, cache: room.id });
      }
    }
    const cacheLog = [];

    /**
     * Spawn gold and ammo pickups at an enemy's location. Always drops
     * gold and randomly drops an ammo crate for a random weapon type.
     */
    // Drops fall from the enemy and settle 8 units above an accessible floor
    // or catwalk (never on cover), the way they rested on the old deck.
    function dropPickup(enemy, pickup) {
      const startY = enemy.y + enemy.height - 20;
      const centre = pickup.x + pickup.width / 2;
      let best = null;
      for (const surface of layout.dropSurfaces) {
        if (surface.y < startY + 19.5) continue;
        const reachX = Math.max(0, surface.x0 + 6 - centre, centre - (surface.x1 - 6));
        // Prefer the first surface directly below, then the nearest one.
        const score = reachX ? 10000 + reachX + (surface.y - startY) * 0.1 : surface.y;
        if (!best || score < best.score) best = { surface, score };
      }
      if (!best) {
        for (const surface of layout.dropSurfaces) {
          const reachX = Math.max(0, surface.x0 - centre, centre - surface.x1) + Math.abs(surface.y - startY);
          if (!best || reachX < best.score) best = { surface, score: reachX };
        }
      }
      const surface = best.surface;
      pickup.x = clamp(pickup.x, surface.x0, surface.x1 - pickup.width);
      pickup.restY = surface.y - 20;
      pickup.y = Math.min(startY, pickup.restY);
      pickup.vy = 0;
      pickups.push(pickup);
    }

    // Gold rewards follow the enemy's tier, then difficulty and mode.
    // Stochastic rounding preserves the fractional average above the one-gold floor.
    // Ammo rolls still use the owned weapons plus the next weapon for sale.
    // Per family (every family has its own row; the expansion families no
    // longer borrow another's): gold range, Normal ammo chance (Easy +0.08,
    // Hard −0.08), which ammo table, rounds per pack (× the weapon's pack),
    // health chance multiplier and the health pack's value. Tougher families
    // pay more: the armoured Sentry, the dinosaur and the dark elf take more
    // to bring down and carry more.
    const FAMILY_DROPS = {
      zombie:             { gold: [2, 4],  ammo: 0.7,  table: 'zombie', rounds: 1.5, health: 1,    heal: 5 },
      ghost:              { gold: [3, 6], ammo: 0,    table: 'ghost',  rounds: 1,   health: 1.25, heal: 5 },
      robot:              { gold: [4, 10], ammo: 0.85, table: 'robot',  rounds: 2, health: 1.25, heal: 10 },
      alien:              { gold: [3, 6],  ammo: 0.66, table: 'alien',  rounds: 1,   health: 1,    heal: 5 },
      'cybercity-police': { gold: [3, 5],  ammo: 0.72, table: 'robot',  rounds: 1,   health: 1,    heal: 5 },
      'cybercity-thug':   { gold: [2, 4],  ammo: 0.62, table: 'zombie', rounds: 1,   health: 1,    heal: 5 },
      'jungle-dinosaur':  { gold: [6, 10], ammo: 0.82, table: 'dinosaur', rounds: 2,   health: 1.5,  heal: 10 },
      'jungle-dark-elf':  { gold: [5, 10], ammo: 0.72, table: 'robot',  rounds: 1,   health: 1,    heal: 5 }
    };
    // Per game type: Survival restocks between waves, so its kills pay less
    // health and a little less ammo; Capture the Flag has no restocks and long
    // runs; Infiltrate and Destroy sits between. The campaign and Quickplay are 1.
    const MODE_DROPS = {
      campaign:   { gold: 1,    ammo: 1,    health: 1 },
      survival:   { gold: 0.85, ammo: 0.9,  health: 0.6 },
      ctf:        { gold: 0.9,  ammo: 1.15, health: 1.3 },
      infiltrate: { gold: 1,    ammo: 1.1,  health: 1.15 }
    };
    const dropMode = () => (playMode === 'firefight' ? MODE_DROPS[ff?.type || 'survival'] : MODE_DROPS.campaign) || MODE_DROPS.campaign;
    const MAX_KILL_GOLD = 10;
    const GOLD_SCALE = { easy: 1, normal: 0.94, hard: 0.8 };
    const AMMO_DROP_CHANCE = Object.fromEntries([['easy', 0.08], ['normal', 0], ['hard', -0.08]].map(([d, step]) =>
      [d, Object.fromEntries(Object.entries(FAMILY_DROPS).map(([k, v]) => [k, v.ammo ? +(v.ammo + step).toFixed(2) : 0]))]));
    const AMMO_SCALE = { easy: 1, normal: 0.88, hard: 0.95 };
    const HEALTH_CHANCE = { easy: 0.22, normal: 0.16, hard: 0.1 };
    function nextWeapon() {
      return STANDARD_WEAPONS.filter(k => !player.ownedWeapons[k]).sort((a, b) => WEAPONS[a].cost - WEAPONS[b].cost)[0] || null;
    }
    const relevantAmmo = key => Boolean(WEAPONS[key]) && (player.ownedWeapons[key] || key === nextWeapon());
    function rollKillDrops(family, mode = dropMode()) {
      const diff = SETTINGS.difficulty in AMMO_DROP_CHANCE ? SETTINGS.difficulty : 'normal';
      const fam = FAMILY_DROPS[family] || FAMILY_DROPS.zombie;
      const [goldMin, goldMax] = fam.gold;
      const raw = (goldMin + Math.floor(Math.random() * (goldMax - goldMin + 1))) * GOLD_SCALE[diff] * mode.gold;
      const gold = clamp(Math.floor(raw + Math.random()), 1, MAX_KILL_GOLD);
      let ammo = null;
      const table = ENEMY_DROP_TABLES[fam.table] || [];
      const owned = table.filter(entry => relevantAmmo(entry.item));
      const total = table.reduce((sum, entry) => sum + entry.weight, 0);
      const ownedWeight = owned.reduce((sum, entry) => sum + entry.weight, 0);
      // Same expected rounds per owned type as the old roll, times the scale.
      const chance = total > 0 ? Math.min(1, (AMMO_DROP_CHANCE[diff][family] ?? 0.6) * AMMO_SCALE[diff] * mode.ammo * ownedWeight / total) : 0;
      if (owned.length && Math.random() < chance) {
        const key = weightedChoice(owned);
        ammo = { key, value: Math.max(1, Math.round(WEAPONS[key].ammoDrop * fam.rounds)) };
      }
      const health = Math.random() < Math.min(1, HEALTH_CHANCE[diff] * fam.health * mode.health);
      const rare = RARE_WEAPONS.includes(player.weapon) && player.ownedWeapons[player.weapon];
      if (rare && ['robot', 'jungle-dark-elf', 'jungle-dinosaur'].includes(family) && Math.random() < 0.12 * mode.ammo) {
        ammo = { key: player.weapon, value: WEAPONS[player.weapon].ammoDrop };
      }
      return { gold, ammo, health, heal: fam.heal };
    }

    function spawnPickups(enemy) {
      // Each family rolls its own row, scaled by the game type.
      const drop = rollKillDrops(enemy.type);
      dropPickup(enemy, { x: enemy.x, width:12, height:12, type:'gold', value: drop.gold });
      if (drop.ammo) dropPickup(enemy, { x: enemy.x + 16, width:12, height:12, type:'ammo', ammoType: drop.ammo.key, value: drop.ammo.value });
      if (drop.health) dropPickup(enemy, { x: enemy.x + 8, width:12, height:12, type:'health', value: drop.heal || 5 });
      return drop;
    }

    /**
     * Spawn a burst of particles at the given enemy's position. Each enemy
     * type has its own colour. The number of particles and their initial
     * velocities are randomised. Particles fade and fall under gravity.
     */
    function spawnParticles(enemy) {
      // Skip spawning particles when disabled in settings
      if (!SETTINGS.particles) return;
      const colours = {
        zombie: '#55aa55',
        ghost:  '#a6c0ff',
        robot:  '#b7c7dc',
        alien:  '#72ff88'
      };
      const col = colours[enemy.type] || '#ffaa55';
      const count = 11 + Math.floor(Math.random() * 7);
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.2 + Math.random() * 3.4;
        const life = 300 + Math.random() * 260;
        particles.push({
          x: enemy.x + enemy.width / 2,
          y: enemy.y + enemy.height / 2,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.7,
          drag: 0.972,
          gravity: 0.068,
          life,
          maxLife: life,
          color: col,
          kind: 'death',
          size: 1.8 + Math.random() * 2.2,
          glow: 0.45 + Math.random() * 0.35
        });
      }
    }

    const BLOOD_PALETTE = {
      zombie: ['#9f3b3a', '#603033'],
      'jungle-dark-elf': ['#ab536e', '#682d49'],
      'jungle-dinosaur': ['#b14038', '#762b2e']
    };

    function spawnBlood(enemy, direction, lethal) {
      const palette = BLOOD_PALETTE[enemy.type];
      if (!palette || !SETTINGS.particles || !SETTINGS.blood) return false;
      if (!lethal && elapsedTime - (enemy.bloodAt ?? -Infinity) < 72) return false;
      if (particles.length > 180) return false;
      enemy.bloodAt = elapsedTime;
      const reduced = effectsReduced();
      const count = reduced ? 3 : lethal ? 12 : 6;
      // Visual variation uses the hit position and clock without advancing
      // the random stream used for gameplay, enemy behavior or drops.
      const phase = Math.floor(elapsedTime / 17) + Math.round(enemy.x);
      for (let i = 0; i < count; i++) {
        const spread = Math.sin(phase + i * 2.4);
        const amount = 1 + (Math.cos(phase * 0.43 + i * 3.3) + 1) * (lethal ? 1.65 : 0.95);
        const life = (reduced ? 155 : 245) + i * 11;
        particles.push({
          kind: 'blood', x: enemy.x + enemy.width / 2, y: enemy.y + enemy.height * 0.42,
          vx: (direction || 1) * amount * (reduced ? 0.5 : 1), vy: spread * amount - 0.9,
          gravity: 0.15, drag: 0.96, life, maxLife: life,
          color: palette[i % palette.length], size: 1.2 + (i % 4) * (lethal ? 0.7 : 0.4)
        });
      }
      return true;
    }

    function spawnHitSparks(x, y, weapon) {
      if (!SETTINGS.particles) return;
      const tint = { laser: '#9dfdff', shotgun: '#ffd8a0', police: '#6fc8ff', elf: '#c58bff', thug: '#ffb36b', armor: '#c9d6e6' }[weapon] || '#fff59a';
      const count = weapon === 'shotgun' ? 8 : 5;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1 + Math.random() * (weapon === 'shotgun' ? 3.8 : 2.6);
        const life = 120 + Math.random() * 90;
        particles.push({
          x,
          y,
          vx: Math.cos(angle) * speed,
          vy: Math.sin(angle) * speed - 0.35,
          drag: 0.94,
          gravity: 0.055,
          life,
          maxLife: life,
          color: tint,
          kind: 'spark',
          size: 1.4 + Math.random() * 1.4,
          glow: 0.35
        });
      }
    }

    function spawnMuzzleParticles(x, y, dirX, dirY, kind) {
      if (!SETTINGS.particles) return;
      const count = kind === 'shotgun' ? 10 : (kind === 'laser' ? 7 : 5);
      const color = SHOT_COLORS[kind]?.[1] || '#ffdca8';
      for (let i = 0; i < count; i++) {
        const spread = (Math.random() - 0.5) * (kind === 'shotgun' ? 1.1 : 0.55);
        const speed = 1 + Math.random() * (kind === 'shotgun' ? 4 : 2.6);
        const vx = dirX * speed + spread;
        const vy = dirY * speed + spread * 0.45 - 0.25;
        const life = 80 + Math.random() * 60;
        particles.push({
          x,
          y,
          vx,
          vy,
          drag: 0.92,
          gravity: 0.035,
          life,
          maxLife: life,
          color,
          kind: 'muzzle',
          size: 1.1 + Math.random() * 1.4,
          glow: 0.42
        });
      }
    }

    function spawnPickupSparkle(pickup) {
      if (!SETTINGS.particles) return;
      const col = pickup.type === 'gold' ? '#ffe589' : (pickup.type === 'health' ? '#9bff9f' : '#8ddfff');
      const life = 220 + Math.random() * 160;
      particles.push({
        x: pickup.x + pickup.width * 0.5,
        y: pickup.y + pickup.height * 0.45,
        vx: (Math.random() - 0.5) * 0.55,
        vy: -0.15 - Math.random() * 0.35,
        drag: 0.965,
        gravity: -0.002,
        life,
        maxLife: life,
        color: col,
        kind: 'pickup',
        size: 0.9 + Math.random() * 1.2,
        glow: 0.3
      });
    }

    /**
     * Axis‑aligned bounding box collision detection.
     */
    function rectIntersect(a,b) {
      return (a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y);
    }

    function addFloatingText(x, y, text, color) {
      floatingTexts.push({ x, y, text, color: color || '#ffffff', life: 700, maxLife: 700, vy: -0.35 });
    }

    function addShotFlash(x, y, dirX, dirY, kind) {
      shotFlashes.push({
        x, y, dirX, dirY,
        kind: kind || 'default',
        life: kind === 'shotgun' ? 90 : (kind === 'laser' ? 75 : 60),
        maxLife: kind === 'shotgun' ? 90 : (kind === 'laser' ? 75 : 60)
      });
    }

    // ---------------------------------------------------------------------
    // Enemy hits. Shots and grenade blasts share one path, so a kill drops
    // its pickups exactly once however many hits land on the same tick.
    // Expansion enemies are hit on an area sized from their art; the
    // original four keep their collision boxes.
    // The original walkers' 32-unit physics boxes are shorter than their art
    // (and than the production atlas's muzzle height, which put standing
    // rounds over their heads). Their hit areas follow the art, anchored at
    // the feet like the expansion enemies'. Ghosts float and keep their box.
    const ORIGINAL_HURT = { zombie: [28, 42], robot: [30, 38], alien: [28, 42] };
    function enemyTargets() {
      return enemies.map(e => {
        const def = EXPANSION[e.type];
        if (!def && ORIGINAL_HURT[e.type]) {
          const [w, h] = ORIGINAL_HURT[e.type];
          return { x: e.x + e.width / 2 - w / 2, y: e.y + e.height - h, width: w, height: h, enemy: e };
        }
        if (!def) return e;
        const [w, h] = def.hurt;
        return { x: e.x + e.width / 2 - w / 2, y: e.y + e.height - h, width: w, height: h, enemy: e };
      });
    }

    const HIT_FORCE = { shotgun: 4.2, laser: 2.8, grenade: 4.5 };
    // Returns true when this hit defeats the enemy.
    const AMMO_LABEL = { pistol: 'PISTOL', rifle: 'RIFLE', shotgun: 'SHELLS', laser: 'CELL' };
    function dropLabel(drop) {
      if (!drop) return '+DROP';
      return [`+${drop.gold}G`, drop.ammo && `+${AMMO_LABEL[drop.ammo.key] || drop.ammo.key.toUpperCase()}`, drop.health && '+HP'].filter(Boolean).join(' ');
    }

    // How much of a hit lands. A dinosaur exposed after a landing or a bite
    // takes more, by weapon. A Sentry's frontal plating turns part of a hit
    // (more while it braces); hits from behind skip it, grenades always do,
    // and while it vents every hit lands harder.
    function hitMultiplier(enemy, weapon, direction) {
      const def = EXPANSION[enemy.type];
      if (def?.exposed && enemy.special?.vulnerable) return def.exposed[weapon] ?? 1.5;
      const armor = RANGED[enemy.type]?.armor;
      if (armor) {
        if (enemy.ventTimer > 0) return armor.vent;
        if (weapon === 'grenade') return 1;
        const facing = (enemy.tank && !enemy.queuedShot ? enemy.dir : enemy.targetDir) || 1;
        const fromFront = direction === -facing || direction === 0;
        if (!fromFront) return 1;
        return Math.max(WEAPONS[weapon]?.armorFloor || 0, enemy.queuedShot ? armor.brace : armor.front);
      }
      return 1;
    }
    const robotArmored = e => e.type === 'robot' && !(e.ventTimer > 0);

    const WEAPON_AWARDS = {
      pistol: '02', rifle: '03', shotgun: '04', laser: '05', grenade: '06',
      warden: '51', lancer: '52', thorn: '53', eclipse: '54'
    };

    function damageEnemy(enemy, amount, weapon, direction, shot = null) {
      const index = enemies.indexOf(enemy);
      if (index < 0 || enemy.defeated) return false;
      const mult = hitMultiplier(enemy, weapon, direction);
      enemy.health -= amount * mult;
      enemy.hitTimer = 170;
      enemy.lastHurtAt = elapsedTime;
      if (enemy.health > 0) playEnemyHurt(enemy);
      // Plating that turned a hit shows it (sparks; a callout at most every 1.2 s).
      if (mult < 1 && enemy.health > 0) {
        spawnHitSparks(enemy.x + enemy.width / 2 - direction * 10, enemy.y + enemy.height / 2, 'armor');
        if (elapsedTime - (enemy.armorTextAt ?? -Infinity) > 1200) { enemy.armorTextAt = elapsedTime; addFloatingText(enemy.x + enemy.width / 2, enemy.y - 10, 'ARMOR', '#b7c7dc'); }
      }
      // A Sentry is too heavy to knock back.
      if (enemy.type !== 'robot') {
        const force = HIT_FORCE[weapon] ?? 1.8;
        enemy.x = Math.max(0, Math.min(worldWidth - enemy.width, enemy.x + direction * force));
        if (enemy.type !== 'ghost') enemy.vx = (enemy.vx || 0) + direction * (weapon === 'grenade' ? 0.5 : 0.15);
      }
      if (weapon === 'shotgun') {
        screenShakeTimer = Math.max(screenShakeTimer, 55);
        screenShakeStrength = Math.max(screenShakeStrength, 2.2);
      }
      const lethal = enemy.health <= 0;
      const blood = spawnBlood(enemy, direction, lethal);
      if (!lethal) return false;
      enemy.defeated = true;
      if (shot) {
        const weaponAward = WEAPON_AWARDS[weapon];
        const familyAward = { robot: '07', ghost: '08', alien: '09', 'jungle-dark-elf': '10' }[enemy.type];
        const delta = { '01': 1, '47': Number(Boolean(shot.airborne)), '48': Number(Boolean(shot.crouched)) };
        if (weaponAward) delta[weaponAward] = 1;
        if (familyAward) delta[familyAward] = 1;
        if (playMode === 'firefight' && WEAPON_KEYS.includes(weapon)) ff?.weaponsWithKills.add(weapon);
        if (weapon === 'eclipse') {
          shot.confirmedKills = (shot.confirmedKills || 0) + 1;
          if (shot.confirmedKills === 2) delta['55'] = 1;
        }
        if (weapon === 'lancer' && enemy.type === 'robot' && enemy.queuedShot && !enemy.ventTimer &&
            direction === -(enemy.targetDir || enemy.dir || 1)) delta['56'] = 1;
        if (enemy.type === 'jungle-dinosaur') {
          delta['57'] = 1;
          if (enemy.inTallGrass && !enemy.grassRevealed) delta['58'] = 1;
          if (enemy.grassRevealed && elapsedTime - enemy.grassRevealAt <= 2500) delta['59'] = 1;
          if (weapon === 'grenade') delta['72'] = 1;
        }
        if (shot.afterDoubleJump) delta['60'] = 1;
        if (weapon === 'pistol' && shot.shielded) delta['63'] = 1;
        if (shot.support === 'turret' || shot.support === 'drone') {
          delta[shot.support === 'turret' ? '66' : '67'] = 1;
          if (playMode === 'firefight' && ff && !ff.result) ff.supportKills = (ff.supportKills || 0) + 1;
        }
        if (weapon === 'grenade' && shot.thrownAirborne) delta['71'] = 1;
        recordAwards(delta);
      }
      creditDefeat(enemy);
      if (!blood) spawnParticles(enemy);
      // The drop callout names what actually spawned.
      const drop = spawnPickups(enemy);
      addFloatingText(enemy.x + enemy.width / 2, enemy.y - 8, dropLabel(drop), '#ffd66b');
      playEnemyCue(enemy, 'Down');
      fallenSprites.push({
        type: enemy.type, x: enemy.x, y: enemy.y, width: enemy.width, height: enemy.height,
        facing: enemySprite(enemy).facing, at: elapsedTime
      });
      enemies.splice(index, 1);
      return true;
    }

    // ---------------------------------------------------------------------
    // Grenades: a limited throwable, one per new press of G (or the touch
    // Grenade button). World units and simulation ticks throughout; the
    // grenade is updated in the fixed step, so it pauses with gameplay.
    const GRENADE = {
      start: GRENADE_START, max: GRENADE_MAX, price: GRENADE_PRICE, // fresh-loadout stock, carry cap, Armory price each
      size: 7,                      // collision box (world units)
      gravity: 0.3,                 // per tick (the player's is 0.35)
      // Launch velocity per tick by aim intent; the player's run adds a share.
      throws: { level: [4.6, -4.2], high: [3.0, -6.6], low: [5.0, -1.7] },
      carry: 0.4,
      bounce: 0.45, wallBounce: 0.5, // restitution off floors/ceilings and walls
      skid: 0.7, roll: 0.88,        // horizontal keep on each floor bounce, and per tick while rolling
      settle: 0.9,                  // landing slower than this stops bouncing
      maxStep: 2.5,                 // substep length: thinner than any solid (catwalks are 10)
      fuseMs: 1600,
      radius: 84,                   // blast radius to the nearest point of an enemy's hit area
      damage: 7, edge: 0.4,         // centre damage; the share left at the edge of the radius
      selfDamage: false             // off for mobile playability
    };
    let grenades = [];
    let blasts = [];
    const grenadeLog = [];

    const solidAt = box => obstacles.some(ob => rectIntersect(box, ob));

    // Where a grenade can start: just ahead of the player's hands, clear of
    // the player's collider. Beside a wall the free gap is used; flush
    // against one it starts above the head (or inside the player as a last
    // resort, which it never collides with) and bounces back.
    function grenadeSpawn(facing) {
      const s = GRENADE.size;
      const hand = player.y + (player.isDucking ? 4 : 9);
      const ahead = { x: facing > 0 ? player.x + player.width + 1 : player.x - s - 1, y: hand, width: s, height: s };
      if (!solidAt(ahead) && ahead.x >= 0 && ahead.x + s <= worldWidth) return { box: ahead, blocked: false };
      const overhead = { x: player.x + player.width / 2 - s / 2, y: player.y - s - 1, width: s, height: s };
      if (!solidAt(overhead) && overhead.y >= 0) return { box: overhead, blocked: true };
      return { box: { x: player.x + player.width / 2 - s / 2, y: hand, width: s, height: s }, blocked: true };
    }

    function throwGrenade(aimUp, aimLow) {
      if (player.grenades <= 0) {
        addFloatingText(player.x + player.width / 2, player.y - 6, 'NO GRENADES', '#f4c37b');
        const live = document.getElementById('hud-live');
        if (live) live.textContent = live.textContent === 'No grenades.' ? 'No grenades.\u200b' : 'No grenades.';
        playDryFire();
        grenadeLog.push({ t: elapsedTime, thrown: false });
        return false;
      }
      player.grenades--;
      playFoley('grenadeThrow');
      const facing = player.facing || 1;
      const [vx, vy] = GRENADE.throws[aimUp ? 'high' : (aimLow ? 'low' : 'level')];
      const { box, blocked } = grenadeSpawn(facing);
      const g = { ...box, vx: vx * facing + player.vx * GRENADE.carry, vy, fuse: GRENADE.fuseMs, resting: false, bounces: 0,
        id: grenadeLog.length + 1, thrownAirborne: !player.onGround && !player.isClimbing };
      // Flush against a wall: it rebounds off it at once.
      if (blocked) g.vx = -g.vx * GRENADE.wallBounce;
      grenades.push(g);
      grenadeLog.push({ t: elapsedTime, thrown: true, aim: aimUp ? 'high' : (aimLow ? 'low' : 'level'), blocked });
      pulse(14);
      return true;
    }

    // Move along one axis in substeps, stopping on the first solid; returns
    // the solid hit (the grenade sits flush against it) or null.
    function grenadeMoveAxis(g, axis, distance) {
      const steps = Math.max(1, Math.ceil(Math.abs(distance) / GRENADE.maxStep));
      const step = distance / steps;
      for (let i = 0; i < steps; i++) {
        g[axis] += step;
        let hit = null;
        for (const ob of obstacles) if (rectIntersect(g, ob)) { hit = ob; break; }
        const out = axis === 'x' ? (g.x < 0 || g.x + g.width > worldWidth) : g.y < 0;
        if (hit || out) {
          g[axis] -= step;
          // Close the remaining gap so it rests flush.
          if (hit) {
            if (axis === 'x') g.x = step > 0 ? hit.x - g.width : hit.x + hit.width;
            else g.y = step > 0 ? hit.y - g.height : hit.y + hit.height;
            if (rectIntersect(g, hit)) g[axis] -= step;
          }
          return hit || { wall: true };
        }
      }
      return null;
    }

    function updateGrenades(dt) {
      for (let i = grenades.length - 1; i >= 0; i--) {
        const g = grenades[i];
        g.fuse -= dt;
        if (g.fuse <= 0) {
          grenades.splice(i, 1);
          detonate(g);
          continue;
        }
        // A resting grenade wakes if what it rests on goes away.
        if (g.resting && !solidAt({ x: g.x, y: g.y + g.height, width: g.width, height: 1 })) g.resting = false;
        if (g.resting) { g.vx *= GRENADE.roll; if (Math.abs(g.vx) < 0.05) g.vx = 0; }
        else g.vy += GRENADE.gravity;
        if (g.vx && grenadeMoveAxis(g, 'x', g.vx)) { g.vx = -g.vx * GRENADE.wallBounce; g.bounces++; }
        if (!g.resting) {
          const hit = grenadeMoveAxis(g, 'y', g.vy);
          if (hit) {
            if (g.vy > 0) {
              g.vx *= GRENADE.skid;
              if (g.vy < GRENADE.settle) { g.vy = 0; g.resting = true; }
              else { g.vy = -g.vy * GRENADE.bounce; g.bounces++; }
            } else g.vy = -g.vy * GRENADE.bounce;
          }
        }
      }
    }

    // Segment from (x0, y0) to (x1, y1) crosses a solid?
    function sightBlocked(x0, y0, x1, y1) {
      const ray = { width: 0, height: 0 };
      return obstacles.some(ob => projectileEntry(x0, y0, x1 - x0, y1 - y0, ray, ob) < 1);
    }

    function detonate(g) {
      const cx = g.x + g.width / 2;
      // A grenade on a floor bursts a little above it, so the floor itself
      // never blocks the blast's line of sight along the deck.
      const cy = g.y + g.height / 2 - 4;
      const hits = [];
      for (const target of enemyTargets()) {
        const enemy = target.enemy || target;
        const nx = Math.max(target.x, Math.min(cx, target.x + target.width));
        const ny = Math.max(target.y, Math.min(cy, target.y + target.height));
        const distance = Math.hypot(nx - cx, ny - cy);
        if (distance > GRENADE.radius) continue;
        // Any clear line to the hit area's centre, head or nearest point counts; solid cover blocks.
        const tx = target.x + target.width / 2;
        const lines = [[tx, target.y + target.height / 2], [tx, target.y + 4], [nx, ny]];
        if (lines.every(([x, y]) => sightBlocked(cx, cy, x, y))) { hits.push({ type: enemy.type, blocked: true }); continue; }
        const damage = GRENADE.damage * (1 - (1 - GRENADE.edge) * distance / GRENADE.radius);
        const direction = Math.sign(tx - cx) || 1;
        const killed = damageEnemy(enemy, damage, 'grenade', direction, g);
        hits.push({ type: enemy.type, damage: +damage.toFixed(2), killed });
      }
      const defeated = hits.filter(hit => hit.killed).length;
      if (defeated >= 2) recordAwards({ '49': 1, '73': Number(defeated >= 3) });
      const reduced = effectsReduced();
      blasts.push({ x: cx, y: cy, at: elapsedTime, life: reduced ? 260 : 420, reduced });
      if (!reduced) {
        screenShakeTimer = Math.max(screenShakeTimer, 160);
        screenShakeStrength = Math.max(screenShakeStrength, 4);
      }
      spawnBlastParticles(cx, cy, reduced);
      pulse(45, true);
      // The shared field recording, through the capped combat path. Story
      // cues that reuse it play on their own bus and cap.
      playCueAt(cx, cy, 'grenadeExplosion', 'Blast');
      grenadeLog.push({ t: elapsedTime, blast: { x: Math.round(cx), y: Math.round(cy) }, hits });
    }

    function spawnBlastParticles(x, y, reduced) {
      if (!SETTINGS.particles) return;
      const count = reduced ? 8 : 18;
      for (let i = 0; i < count; i++) {
        const angle = Math.random() * Math.PI * 2;
        const speed = 1.4 + Math.random() * (reduced ? 2 : 3.6);
        const life = 220 + Math.random() * 200;
        particles.push({ x, y, vx: Math.cos(angle) * speed, vy: Math.sin(angle) * speed - 0.8, drag: 0.93, gravity: 0.06,
          life, maxLife: life, color: i % 3 ? '#ffcf8a' : '#8adddf', kind: 'spark', size: 1.4 + Math.random() * 1.6, glow: 0.4 });
      }
    }

    // A grenade glyph: a body with a lever and pin ring. Filled or hollow.
    function drawGrenadeGlyph(c, x, y, size, filled, color) {
      const r = size * 0.36;
      const cx = x + size / 2, cy = y + size * 0.6;
      c.lineWidth = Math.max(1, size / 12);
      c.strokeStyle = color;
      c.fillStyle = color;
      c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2);
      if (filled) c.fill(); else c.stroke();
      // Lever and cap.
      c.fillRect(cx - r * 0.45, cy - r - size * 0.12, r * 0.9, size * 0.12);
      c.beginPath(); c.moveTo(cx + r * 0.35, cy - r - size * 0.08); c.lineTo(cx + r * 1.05, cy - r * 0.2); c.stroke();
      // Pin ring.
      c.beginPath(); c.arc(cx - r * 0.75, cy - r - size * 0.06, size * 0.09, 0, Math.PI * 2); c.stroke();
    }

    function drawGrenades(view) {
      const reduced = effectsReduced();
      for (const g of grenades) {
        if (!onScreen(view, g.x, g.y, g.width, g.height, 12)) continue;
        const cx = g.x + g.width / 2, cy = g.y + g.height / 2;
        ctx.fillStyle = 'rgba(8,14,26,0.85)';
        ctx.beginPath(); ctx.arc(cx, cy, g.width / 2 + 1.2, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#5f6e54';
        ctx.beginPath(); ctx.arc(cx, cy, g.width / 2, 0, Math.PI * 2); ctx.fill();
        // The fuse light blinks faster as it burns down (steady when reduced).
        const left = g.fuse / GRENADE.fuseMs;
        const on = reduced || Math.floor(elapsedTime / (left > 0.4 ? 180 : 70)) % 2 === 0;
        ctx.fillStyle = on ? '#ffcf8a' : '#7a5a33';
        ctx.fillRect(cx - 1, g.y - 1.5, 2, 2);
      }
      for (let i = blasts.length - 1; i >= 0; i--) {
        const b = blasts[i];
        const age = elapsedTime - b.at;
        if (age > b.life) { blasts.splice(i, 1); continue; }
        const t = age / b.life;
        const r = GRENADE.radius * (b.reduced ? 0.55 + 0.45 * t : 0.25 + 0.75 * Math.sqrt(t));
        // A hot core, then a ring that reads the blast radius.
        if (age < 120) {
          ctx.globalAlpha = (1 - age / 120) * (b.reduced ? 0.4 : 0.85);
          ctx.fillStyle = '#ffe3b8';
          ctx.beginPath(); ctx.arc(b.x, b.y, 14 + age / 8, 0, Math.PI * 2); ctx.fill();
        }
        ctx.globalAlpha = (1 - t) * (b.reduced ? 0.45 : 0.8);
        ctx.strokeStyle = '#f4c37b';
        ctx.lineWidth = b.reduced ? 2 : 3;
        ctx.beginPath(); ctx.arc(b.x, b.y, r, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = '#8adddf';
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.arc(b.x, b.y, r * 0.72, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;
      }
    }
    window.commandoGrenade = { tuning: GRENADE, log: grenadeLog, active: () => grenades, blasts: () => blasts };

    // What hurt the player: one name per family attack, used by the hit
    // indicator's log and the results screen ("Downed by a Jungle dinosaur
    // pounce."). Keyed by enemy type and attack.
    const ATTACK_NAME = {
      zombie: { melee: 'Breach Infantry lunge', contact: 'Breach Infantry lunge' },
      ghost: { melee: 'Phase Echo strike', contact: 'Phase Echo strike' },
      robot: { shot: 'Sentry bolt', contact: 'Sentry collision' },
      alien: { shot: 'Ravel Scout volley', contact: 'Ravel Scout contact' },
      'cybercity-police': { special: 'CyberCity police breach pulse' },
      'cybercity-thug': { special: 'CyberCity thug shock dash' },
      'jungle-dinosaur': { special: 'Jungle dinosaur pounce', bite: 'Jungle dinosaur bite' },
      // A ranger, until the Fleet Commander names her people (see SPEAKERS.priestess).
      'jungle-dark-elf': { special: 'Ranger violet lance' }
    };
    let shieldRaised = false;
    let shieldImpact = -Infinity;
    let shieldBreak = null;
    const supportUnits = [];
    const equipmentButtons = [...document.querySelectorAll('.equipment-controls button')];
    let gearReadout = '';
    if (!isMobile) for (const button of equipmentButtons) {
      button.addEventListener('click', () => {
        if (gameState !== 'play' || talkOpen()) return;
        const key = button.dataset.key;
        pressGameplayKey(touchKeys, key);
        releaseGameplayKey(touchKeys, key);
      });
    }

    function resetEquipment() {
      shieldRaised = false;
      shieldImpact = -Infinity;
      shieldBreak = null;
      supportUnits.length = 0;
    }

    function purchaseEquipment(item) {
      const { key: id, name, cost, capacity } = item;
      if (player.equipment[id]) {
        if (SHIELD_IDS.includes(id)) {
          if (player.shield !== id) shieldRaised = false;
          player.shield = id;
          shopNotice = `${name} equipped`;
        } else shopNotice = `${name} kit slot full`;
        return;
      }
      if (player.gold < cost) { shopNotice = `Requires ${cost} gold`; return; }
      player.gold -= cost;
      player.equipment[id] = capacity;
      if (SHIELD_IDS.includes(id)) {
        player.shield = id;
        shieldRaised = false;
      }
      shopNotice = `${name} purchased`;
    }

    function equipmentNotice(key, text, ms = 1800) {
      showStatus('equipment-' + key, text, { ms, quiet: 1200 });
    }

    function equipPlayerWeapon(key) {
      if (key !== 'pistol') shieldRaised = false;
      if (key === player.weapon) return;
      player.weapon = key;
      // Switching preserves each magazine and cancels any pending reload.
      player.reloading = false;
      player.reloadTimer = 0;
      player.reloadWeaponKey = null;
      player.recoilTimer = 0;
      playerShot = null;
    }

    function toggleShield() {
      if (!player.equipment[player.shield]) { equipmentNotice('shield-empty', 'No shield equipped'); return; }
      const needsSidearm = !shieldRaised && player.weapon !== 'pistol';
      if (needsSidearm) equipPlayerWeapon('pistol');
      shieldRaised = !shieldRaised;
      if (shieldRaised) shieldImpact = elapsedTime;
      const action = shieldRaised ? 'raised' : 'lowered';
      equipmentNotice('shield-toggle', `${EQUIPMENT[player.shield].name} ${action}${needsSidearm ? ' · Pistol equipped' : ''}`, 1600);
    }

    function absorbWithShield(amount, source) {
      const id = player.shield;
      if (!shieldRaised || player.weapon !== 'pistol' || !source || !player.equipment[id]) return amount;
      const center = player.x + player.width / 2;
      if (!Number.isFinite(source.x) || (source.x - center) * player.facing < -2) return amount;
      const energy = source.energy;
      const item = EQUIPMENT[id];
      const protection = energy ? item.energy : source.kind === 'shot' ? item.kinetic : id === 'ballistic' ? 0.40 : 0.20;
      const wear = id === 'energy' ? (energy ? 1.25 : 0.22) : 0.85;
      const stopped = Math.min(Math.round(amount * protection), Math.ceil(player.equipment[id] / wear));
      if (!stopped) return amount;
      const remaining = Math.max(0, player.equipment[id] - Math.ceil(stopped * wear));
      shieldImpact = elapsedTime;
      spawnHitSparks(center + player.facing * 15, player.y + player.height * 0.4, energy ? 'laser' : 'armor');
      if (remaining) player.equipment[id] = remaining;
      else {
        delete player.equipment[id];
        shieldRaised = false;
        shieldBreak = { id, until: elapsedTime + 240 };
        player.shield = SHIELD_IDS.find(key => player.equipment[key]) || null;
        equipmentNotice('shield-break', `${item.name} destroyed`);
      }
      const survived = amount - stopped < player.health;
      recordAwards({ '61': Number(id === 'ballistic'), '62': Number(id === 'energy' && Boolean(energy)),
        '64': stopped, '65': Number(survived && amount >= player.health), '74': Number(survived && !remaining) });
      if (playMode === 'firefight' && ff && !ff.result) ff.shieldBlocks = (ff.shieldBlocks || 0) + 1;
      return amount - stopped;
    }

    function equipmentFits(unit) {
      return unit.x >= 0 && unit.x + unit.width <= worldWidth && unit.y >= 0 &&
        !obstacles.some(solid => rectIntersect(unit, solid));
    }

    function deploySupport(id) {
      const item = EQUIPMENT[id];
      if (!player.equipment[id]) { equipmentNotice(id, `No ${item.name.toLowerCase()} kit`); return false; }
      if (supportUnits.some(unit => unit.id === id && unit.shutdown === null)) {
        equipmentNotice(id, `${item.name} already deployed`); return false;
      }
      if (id === 'turret' && (!player.onGround || player.isClimbing)) {
        equipmentNotice(id, 'Stand on a deck to deploy the sentry gun'); return false;
      }
      const unit = {
        id, width: item.width, height: item.height, facing: player.facing,
        x: player.x + player.width / 2 - item.width / 2 + (id === 'turret' ? player.facing * 33 : -player.facing * 30),
        y: id === 'turret' ? player.y + player.height - item.height : player.y - 12,
        rounds: item.rounds, health: item.health, deployed: elapsedTime, nextScan: elapsedTime + 230,
        shot: -Infinity, hit: -Infinity, shutdown: null
      };
      // A gun needs room for its tripod and support directly below its feet.
      const supported = id !== 'turret' || obstacles.some(s => Math.abs(s.y - unit.y - unit.height) < 3 &&
        s.x <= unit.x + 4 && s.x + s.width >= unit.x + unit.width - 4);
      if (!equipmentFits(unit) || !supported) {
        equipmentNotice(id, 'No room to deploy here'); return false;
      }
      delete player.equipment[id];
      supportUnits.push(unit);
      if (playMode === 'firefight' && ff && !ff.result) ff.deployedGear?.add(id);
      if (id === 'drone' && !player.onGround && !player.isClimbing) recordAwards({ '70': 1 });
      equipmentNotice(id, `${item.name} deployed`);
      return true;
    }

    function damageDrone(unit, amount) {
      if (elapsedTime - unit.hit < 360) return;
      unit.hit = elapsedTime;
      unit.health = Math.max(0, unit.health - amount);
      if (unit.health) return;
      unit.shutdown = elapsedTime;
      spawnHitSparks(unit.x + unit.width / 2, unit.y + unit.height / 2, 'armor');
      equipmentNotice('drone-down', 'Sentry Drone destroyed');
    }

    function moveDrone(unit) {
      const targetX = clamp(player.x + (player.facing < 0 ? 58 : -51), 0, worldWidth - unit.width);
      const targetY = Math.max(0, player.y - 14 + Math.sin(elapsedTime / 155) * 3);
      const dx = targetX - unit.x, dy = targetY - unit.y;
      // Catch up after a long drop or a change of deck where a bulkhead separated the pair.
      if (Math.hypot(dx, dy) > 280 && equipmentFits({ ...unit, x: targetX, y: targetY })) {
        unit.x = targetX;
        unit.y = targetY;
        return;
      }
      const x = unit.x + clamp(dx * 0.12, -7, 7), y = Math.max(0, unit.y + clamp(dy * 0.12, -6, 6));
      if (equipmentFits({ ...unit, x })) unit.x = x;
      if (equipmentFits({ ...unit, y })) unit.y = y;
    }

    function updateSupport() {
      for (let i = supportUnits.length - 1; i >= 0; i--) {
        const unit = supportUnits[i];
        if (unit.shutdown !== null) {
          if (elapsedTime - unit.shutdown > 400) supportUnits.splice(i, 1);
          continue;
        }
        const item = EQUIPMENT[unit.id];
        if (unit.id === 'drone') {
          moveDrone(unit);
          const striker = enemies.find(e => e.attackTimer > 0 && !e.defeated &&
            (CLOSE_ATTACK[e.type] || ['cybercity-thug', 'jungle-dinosaur'].includes(e.type)) &&
            Math.abs(e.x + e.width / 2 - unit.x - unit.width / 2) < 42 &&
            Math.abs(e.y + e.height / 2 - unit.y - unit.height / 2) < 32);
          if (striker && solidOnSegment(striker.x + striker.width / 2, striker.y + striker.height / 2,
            unit.x + unit.width / 2, unit.y + unit.height / 2) === null) damageDrone(unit, 10);
        }
        if (unit.shutdown !== null || elapsedTime < unit.nextScan) continue;
        const x = unit.x + unit.width / 2, y = unit.y + unit.height * 0.38;
        let best = item.range, aim = null;
        for (const enemy of enemies) {
          if (enemy.spawnGrace > 0 || enemy.defeated || !inCameraView(enemy)) continue;
          const dx = enemy.x + enemy.width / 2 - x, dy = enemy.y + enemy.height / 2 - y;
          const distance = Math.hypot(dx, dy);
          if (distance < 8 || distance >= best || projectileHit({ width: 2, height: 2 }, x, y, dx, dy, [])) continue;
          best = distance;
          aim = { x: dx / distance, y: dy / distance };
        }
        unit.nextScan = elapsedTime + (aim ? item.cadence : 110);
        if (!aim) continue;
        unit.facing = aim.x < 0 ? -1 : 1;
        unit.shot = elapsedTime;
        const muzzleX = x + aim.x * 12, muzzleY = y + aim.y * 12;
        bullets.push({
          x: muzzleX - 1, y: muzzleY - 1, width: 2, height: 2, vx: aim.x * WEAPONS.rifle.bulletSpeed,
          vy: aim.y * WEAPONS.rifle.bulletSpeed, damage: item.damage, weapon: 'rifle', support: unit.id,
          origin: { x, y }, muzzleX, muzzleY
        });
        // A localized sound with no player recoil, rumble or camera kick.
        const pan = clamp((x - player.x - player.width / 2) / 330, -0.72, 0.72);
        if (SETTINGS.sfx) window.combatAudio?.play('rifleFire', 'fire', unit.id === 'turret' ? 0.26 : 0.19, pan);
        if (unit.id === 'turret' && --unit.rounds === 0) {
          // Let the final shot pose play before showing the shutdown frame.
          unit.shutdown = elapsedTime + 110;
          equipmentNotice('turret-empty', 'Sentry Gun depleted');
          recordAwards({ '69': 1 });
        }
      }
    }

    function gearMeter(x, y, width, ratio, color) {
      ctx.fillStyle = '#080e17';
      ctx.fillRect(x - 1, y - 1, width + 2, 5);
      ctx.fillStyle = color;
      ctx.fillRect(x, y, width * clamp(ratio, 0, 1), 3);
    }

    function drawSupport(view, reduced) {
      for (const unit of supportUnits) {
        if (!onScreen(view, unit.x, unit.y, unit.width, unit.height, 28)) continue;
        const item = EQUIPMENT[unit.id];
        const frame = unit.shutdown !== null && elapsedTime >= unit.shutdown ? 3
          : elapsedTime - unit.shot < 110 && !reduced ? 2 : elapsedTime - unit.deployed < 220 ? 0 : 1;
        const w = unit.id === 'turret' ? 58 : 46, h = unit.id === 'turret' ? 42 : 32;
        const x = unit.x + (unit.width - w) / 2, y = unit.y + unit.height - h;
        if (!drawEquipmentSprite(ctx, unit.id, frame, x, y, w, h, unit.facing)) {
          ctx.fillStyle = '#293d4a';
          ctx.fillRect(unit.x + 3, y + 12, unit.width - 6, 13);
          ctx.fillStyle = frame === 3 ? '#4b5260' : '#72daef';
          ctx.fillRect(unit.x + (unit.facing === 1 ? unit.width - 11 : 5), y + 16, 6, 4);
          if (unit.id === 'turret') {
            ctx.fillStyle = '#526375';
            ctx.fillRect(unit.x + 5, unit.y + unit.height - 15, 4, 15);
            ctx.fillRect(unit.x + unit.width - 9, unit.y + unit.height - 15, 4, 15);
          }
        }
        if (frame !== 3) gearMeter(unit.x, y - 4, unit.width,
          unit.id === 'turret' ? unit.rounds / item.rounds : unit.health / item.health, unit.id === 'turret' ? '#ffc587' : '#73ddf1');
      }
    }

    function drawActiveShield(reduced) {
      const broken = shieldBreak && shieldBreak.until > elapsedTime;
      if (!shieldRaised && !broken) return;
      const id = shieldRaised ? player.shield : shieldBreak.id;
      const item = EQUIPMENT[id];
      const stock = player.equipment[id] || 0;
      const frame = !shieldRaised ? 3 : stock < item.capacity * 0.33 ? 2
        : ((id === 'ballistic' && stock < item.capacity * 0.7) || (elapsedTime - shieldImpact < 180 && !reduced)) ? 1 : 0;
      const center = player.x + player.width / 2, w = 32, h = player.height + 7;
      const x = center + player.facing * 19 - w / 2;
      const y = player.y + player.height - h;
      if (!drawEquipmentSprite(ctx, id, frame, x, y, w, h, player.facing)) {
        ctx.fillStyle = id === 'energy' ? '#5ce2ff99' : '#778692';
        ctx.fillRect(x + 12, y + 6, 9, h - 9);
      }
      if (shieldRaised) gearMeter(center - 12, y - 6, 24, stock / item.capacity, id === 'energy' ? '#73ddf1' : '#ffc587');
    }

    function syncEquipmentControls() {
      const next = [player.shield, shieldRaised, ...Object.keys(EQUIPMENT).map(id => player.equipment[id] || 0)].join(':');
      if (next === gearReadout) return;
      gearReadout = next;
      for (const button of equipmentButtons) {
        const id = button.dataset.equipment === 'shield' ? player.shield : button.dataset.equipment;
        button.hidden = !id || !player.equipment[id];
        if (button.hidden) continue;
        if (SHIELD_IDS.includes(id)) {
          button.textContent = `Shield ${player.equipment[id]}`;
          button.setAttribute('aria-label', `${shieldRaised ? 'Lower' : 'Raise'} ${EQUIPMENT[id].name}, ${player.equipment[id]} integrity`);
          button.setAttribute('aria-pressed', String(shieldRaised));
        }
      }
    }

    const NAMED_ATTACK = { 'jungle-dark-elf': { special: 'Dark elf violet lance' } };
    // A damage source: its name and the world x it came from (null: unknown,
    // and the indicator shows the neutral cue).
    function attackSource(type, kind, x = null) {
      const names = (NAMED_ATTACK[type] && namedNow(STORY.SPEAKERS.priestess?.namedAfter) ? NAMED_ATTACK[type] : ATTACK_NAME[type]) || {};
      const energy = kind === 'special' && (type === 'cybercity-police' || type === 'jungle-dark-elf');
      return { label: names[kind] || Object.values(names)[0] || 'an unknown attack', type, kind, x, energy };
    }
    // The last hit taken and the one that ended the run (cleared on stage entry and retry).
    let lastHit = null;
    let fatalHit = null;
    const hitLog = [];

    // Apply damage to the player while respecting invulnerability frames.
    // Only damage that lands is recorded and indicated; a hit absorbed by
    // invulnerability (or by cover, which never reaches here) leaves no trace.
    function damagePlayer(amount, source = null) {
      if (player.invulnTimer > 0) return false;
      amount = absorbWithShield(amount, source);
      player.health -= amount;
      player.invulnTimer = 520;
      player.hitFlashTimer = 180;
      damageOverlayTimer = 120;
      screenShakeTimer = Math.max(screenShakeTimer, 130);
      screenShakeStrength = Math.max(screenShakeStrength, 5);
      const center = player.x + player.width / 2;
      const side = source && Number.isFinite(source.x) && Math.abs(source.x - center) > 4 ? Math.sign(source.x - center) : 0;
      lastHit = { label: source?.label || 'an unknown attack', type: source?.type || null, side, amount, at: elapsedTime, fatal: player.health <= 0 };
      hitLog.push(lastHit);
      if (hitLog.length > 100) hitLog.shift();
      markHit(side);
      if (playMode === 'firefight') ffPlayerHit(amount);
      if (player.health <= 0) {
        fatalHit = lastHit;
        // The cause goes in the results screen; a mission's own failure reasons (the countdown) are set elsewhere.
        if (playMode !== 'firefight') endReason = `Downed by ${article(fatalHit.label)}.`;
        if (playMode === 'firefight') endFirefight(false); else showEnd('dead');
      }
      playFoley('suitHit', playerDamageSfx);
      return true;
    }
    const article = label => (/^an? /.test(label) ? label : (/^[AEIOU]/i.test(label) ? 'an ' : 'a ') + label);

    // The hit indicator: a brief marker at the screen edge on the side the
    // damage came from (left or right), or a neutral one at the centre when
    // the direction is unknown. A shape and a word, not only colour or sound.
    const HIT_MARK_MS = 700;
    const hitMarks = { '-1': null, '0': null, '1': null };
    function markHit(side) {
      const prev = hitMarks[side];
      hitMarks[side] = { at: elapsedTime, count: prev && elapsedTime - prev.at < HIT_MARK_MS ? prev.count + 1 : 1 };
    }
    function clearHits() {
      hitMarks['-1'] = hitMarks['0'] = hitMarks['1'] = null;
      lastHit = null;
      fatalHit = null;
    }

    // Sweep the projectile center against a rectangle expanded by its
    // half extents. Return the first fraction of the step in contact.
    function projectileEntry(x, y, dx, dy, bullet, target) {
      const left = target.x - bullet.width / 2;
      const top = target.y - bullet.height / 2;
      const right = target.x + target.width + bullet.width / 2;
      const bottom = target.y + target.height + bullet.height / 2;
      if ((!dx && (x < left || x > right)) || (!dy && (y < top || y > bottom))) {
        return Infinity;
      }
      const tx = dx > 0 ? (left - x) / dx : (right - x) / dx;
      const ty = dy > 0 ? (top - y) / dy : (bottom - y) / dy;
      const exitX = dx > 0 ? (right - x) / dx : (left - x) / dx;
      const exitY = dy > 0 ? (bottom - y) / dy : (top - y) / dy;
      const entry = Math.max(0, dx ? tx : -Infinity, dy ? ty : -Infinity);
      const exit = Math.min(1, dx ? exitX : Infinity, dy ? exitY : Infinity);
      return entry <= exit && exit > 0 ? entry : Infinity;
    }

    function projectileHit(bullet, x, y, dx, dy, targets) {
      let time = Infinity;
      let target = null;
      for (const group of [obstacles, targets]) {
        for (const candidate of group) {
          if (bullet.struck?.has(candidate.enemy || candidate)) continue;
          const contact = projectileEntry(x, y, dx, dy, bullet, candidate);
          if (contact < time) {
            time = contact;
            target = candidate;
          }
        }
      }
      return target ? { target, x: x + dx * time, y: y + dy * time } : null;
    }

    function advanceProjectiles(projectiles, targets, onHit) {
      for (let i = projectiles.length - 1; i >= 0; i--) {
        const b = projectiles[i];
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        let hit = null;
        // Check the path to the muzzle on the first tick so the barrel
        // cannot put a projectile on the far side of a thin blocker.
        if (b.origin) {
          const origin = b.origin;
          hit = projectileHit(b, origin.x, origin.y, x - origin.x, y - origin.y, targets);
          b.origin = null;
        }
        if (!hit) hit = projectileHit(b, x, y, b.vx, b.vy, targets);
        if (hit) {
          const pierces = b.pierce > 0 && targets.includes(hit.target);
          if (pierces) {
            b.pierce--;
            (b.struck ||= new Set()).add(hit.target.enemy || hit.target);
            b.x = hit.x - b.width / 2;
            b.y = hit.y - b.height / 2;
          } else projectiles.splice(i, 1);
          onHit(b, hit);
          if (gameState !== 'play') return;
          continue;
        }
        b.x += b.vx;
        b.y += b.vy;
        if (b.x < 0 || b.x > worldWidth || b.y < -50 || b.y > worldHeight + 50 ||
            (b.range && Math.hypot(b.x - b.muzzleX, b.y - b.muzzleY) > b.range)) {
          projectiles.splice(i, 1);
        }
      }
    }

    function playerMuzzle(up, frame, kick) {
      const center = player.x + player.width / 2;
      const mount = weaponMount(frame, up, kick, true);
      if (mount) {
        const tipX = mount.width - mount.back, tipY = -mount.height * 0.19;
        return {
          x: center + (mount.x + (up ? tipY : tipX)) * player.facing,
          y: player.y + player.height + mount.y + (up ? -tipX : tipY)
        };
      }
      const offset = frameMuzzle(frame, player.facing, kick);
      if (RARE_WEAPONS.includes(player.weapon)) {
        return { x: center + (up ? 0 : 24 * player.facing), y: player.y + (up ? -12 : player.height * 0.49) };
      }
      if (offset) {
        return { x: center + offset.x, y: player.y + player.height + offset.y };
      }
      // Aim-specific positions for the legacy atlas and poses without a weapon.
      return {
        x: center + (up ? 0 : 7 * player.facing),
        y: player.y + (up ? 0 : Math.max(2, 14.5 - (player.baseHeight - player.height)))
      };
    }

    function fireRound(key, weapon, up) {
      player.ammoInClip[key]--;
      player.recoilTimer = SHOT_FEEDBACK[key].duration;
      player.recoilUp = up;
      player.recoilFacing = player.facing;
      playerShot = { key, at: elapsedTime, up, facing: player.facing };
      const { frame, kick } = playerSprite();
      const muzzle = playerMuzzle(up, frame, kick);
      const dirX = up ? 0 : player.facing;
      const dirY = up ? -1 : 0;
      const origin = { x: player.x + player.width / 2, y: player.y + player.height / 2 };
      const pellets = weapon.pellets || 1;
      const size = key === 'shotgun' ? 3 : (key === 'laser' ? 4 : 2);
      for (let pellet = 0; pellet < pellets; pellet++) {
        const angle = pellets > 1 ? (2 * pellet / (pellets - 1) - 1) * weapon.spread : 0;
        bullets.push({
          x: muzzle.x - size / 2, y: muzzle.y - size / 2,
          vx: (dirX + dirY * angle) * weapon.bulletSpeed,
          vy: (dirY - dirX * angle) * weapon.bulletSpeed,
          width: size, height: size, damage: weapon.damage, weapon: key, origin, range: weapon.range, pierce: weapon.pierce,
          airborne: !player.onGround && !player.isClimbing, crouched: player.isDucking,
          afterDoubleJump: !player.onGround && !player.isClimbing && elapsedTime - airJumpAt <= 400,
          shielded: key === 'pistol' && shieldRaised,
          muzzleX: muzzle.x, muzzleY: muzzle.y
        });
      }
      const kind = key;
      addShotFlash(muzzle.x, muzzle.y, dirX, dirY, kind);
      spawnMuzzleParticles(muzzle.x, muzzle.y, dirX, dirY, kind);
      addShotKick(key, dirX, dirY);
      playShot(key);
    }

    function updatePlayer(dt) {
      // Raise/switch before reading weapon input so a same-tick shot uses the pistol.
      if (pressedKeys.has('h')) toggleShield();
      const key = player.weapon;
      const weapon = WEAPONS[key];
      const wasGrounded = player.onGround;
      const wasDucking = player.isDucking;
      const previousX = player.x;
      const wasClimbing = player.isClimbing;
      const up = held('ArrowUp') || held('w');
      const down = held('ArrowDown') || held('s');
      const left = held('ArrowLeft') || held('a');
      const right = held('ArrowRight') || held('d');
      // The touch aim ring holds AimUp/AimDown: aim high or low without the
      // ladder and crouch meanings of the arrows. Aiming low crouches.
      const aimUp = held('AimUp');
      const aimDown = held('AimDown');
      const shootTap = pressedKeys.has('v');
      const trigger = shootTap || (weapon.auto && held('v'));
      const aimingUp = (up || aimUp) && (shootTap || held('v'));

      const jumpPressed = pressedKeys.has('Space') || (keyboardKeys.has('ArrowUp') && pressedKeys.has('ArrowUp'));
      if (jumpPressed) jumpBuffer = MOVEMENT.jumpBufferMs;
      if (wasGrounded) coyoteTime = MOVEMENT.coyoteMs;

      const bottom = player.y + player.height;
      const touching = lad => player.x + player.width > lad.x && player.x < lad.x + lad.width;
      // Up+Fire aims upward and Down+Fire crouch-fires, so neither climbs.
      const wantsUp = up && !aimingUp;
      const wantsDown = down && !up && !held('v') && !shootTap;
      // Ladders have explicit endpoints: up takes a ladder that continues
      // above the feet, down one that continues below them, which is how
      // the player descends from an upper landing.
      let ladder = player.isClimbing ? player.ladder : null;
      if (!ladder && wantsUp) ladder = ladders.find(lad => touching(lad) && bottom > lad.top + 0.5 && bottom <= lad.bottom + 0.5);
      if (!ladder && wantsDown) ladder = ladders.find(lad => touching(lad) && bottom >= lad.top - 0.5 && bottom < lad.bottom - 0.5);
      const stand = { x: player.x, y: bottom - player.baseHeight, width: player.width, height: player.baseHeight };
      const canStand = !player.isDucking || !obstacles.some(obstacle => rectIntersect(stand, obstacle));
      const climbIntent = wantsUp || (down && !held('v') && !shootTap);
      // Stepping sideways off a ladder is only allowed where the body is clear
      // of solids, so the player can never let go inside a deck slab.
      const embedded = player.isClimbing && obstacles.some(obstacle => rectIntersect(player, obstacle));
      const letGo = left !== right && !embedded;
      player.isClimbing = Boolean(canStand && ladder && !letGo && (player.isClimbing || wantsUp || wantsDown));
      player.ladder = player.isClimbing ? ladder : null;
      if (player.isClimbing) {
        jumpBuffer = 0;
        coyoteTime = 0;
      }

      // A ladder grab is a deliberate stand: it clears the latch.
      if (player.isClimbing && !wasClimbing) setCrouchLatch(false);
      player.isDucking = !player.isClimbing && ((wasGrounded && (((down || aimDown) && !(up || aimUp)) || crouchLatch)) || !canStand);
      if (player.isDucking && !wasDucking) crouchAt = elapsedTime;
      player.height = player.isDucking ? Math.floor(player.baseHeight * 0.6) : player.baseHeight;
      player.y = bottom - player.height;
      // The toggle shows when standing is requested but blocked overhead.
      stanceBlocked = player.isDucking && !canStand && !crouchLatch;
      syncCrouchToggle();

      if (player.isClimbing) {
        player.vx = 0;
        player.vy = climbIntent ? (up ? -MOVEMENT.climbSpeed : MOVEMENT.climbSpeed) : 0;
      } else {
        const direction = Number(right) - Number(left);
        const speed = player.isDucking ? MOVEMENT.crouchSpeed : (held('Shift') || held('Walk')) ? MOVEMENT.walkSpeed : MOVEMENT.runSpeed;
        if (direction) player.facing = direction;
        window.SpaceStation.steer(player, direction, speed, wasGrounded, MOVEMENT);
        if (jumpBuffer > 0 && coyoteTime > 0 && canStand) {
          player.vy = -MOVEMENT.jumpSpeed;
          jumpBuffer = 0;
          coyoteTime = 0;
          // Jumping stands up for good: the latch doesn't re-crouch on landing.
          setCrouchLatch(false);
          playJumpCue('jump-ground');
        } else if (jumpPressed && !wasGrounded && coyoteTime <= 0 && airJumpsLeft > 0 && canStand) {
          // The air jump: a fresh press in the air (held keys and repeats
          // never press), once per landing. It replaces any fall speed and
          // keeps the run; the press is spent, so it never also buffers a
          // ground jump on landing.
          airJumpsLeft--;
          player.vy = Math.min(player.vy, -MOVEMENT.airJumpSpeed);
          jumpBuffer = 0;
          airJumpFx.push({ x: player.x + player.width / 2, y: player.y + player.height, life: 280, maxLife: 280 });
          playJumpCue('jump-air');
        }
        player.vy += MOVEMENT.gravity;
      }
      if (pressedKeys.has('c') && !player.reloading && player.ammoInClip[key] < weapon.magazine && player.reserveAmmo[key] > 0) {
        player.reloading = true;
        player.reloadTimer = weapon.reloadTime;
        player.reloadWeaponKey = key;
        if (SETTINGS.sfx) window.combatAudio?.play((WEAPONS[key].sound || key) + 'Reload', 'reload', 0.42);
      }

      if (player.isClimbing) {
        // Within the ladder span collisions are skipped: the only solid the
        // validated climb column crosses is the landing slab at the top.
        player.onGround = false;
        const target = ladder.x + ladder.width / 2 - player.width / 2;
        player.x += clamp(target - player.x, -2, 2);
        player.y += player.vy;
        const feet = player.y + player.height;
        if (player.vy < 0 && feet <= ladder.top) {
          player.y = ladder.top - player.height;
          player.isClimbing = false;
          player.ladder = null;
          player.onGround = true;
          player.vy = 0;
        } else if (player.vy > 0 && feet >= ladder.bottom) {
          player.y = ladder.bottom - player.height;
          player.isClimbing = false;
          player.ladder = null;
          player.onGround = true;
          player.vy = 0;
        }
      } else {
        window.SpaceStation.moveBody(player, obstacles, physicsWorld);
        // Recharged only by a landing the collision confirms (standing on a
        // surface): not by grabbing a ladder, touching a wall, a pause or a scene.
        if (player.onGround && player.vy >= 0) {
          airJumpsLeft = MOVEMENT.airJumps;
          gaitDistance += Math.abs(player.x - previousX);
        }
      }

      const cooldown = player.shootCooldown - dt;
      const cooldownWasRunning = player.shootCooldown > 0;
      player.shootCooldown = Math.max(0, cooldown);
      if (player.reloading) {
        player.reloadTimer = Math.max(0, player.reloadTimer - dt);
        if (!player.reloadTimer) {
          const reloadKey = player.reloadWeaponKey;
          const needed = WEAPONS[reloadKey].magazine - player.ammoInClip[reloadKey];
          const used = Math.min(needed, player.reserveAmmo[reloadKey]);
          if (SETTINGS.sfx) window.combatAudio?.play((WEAPONS[reloadKey].sound || reloadKey) + 'Ready', 'reload', 0.46);
          player.ammoInClip[reloadKey] += used;
          player.reserveAmmo[reloadKey] -= used;
          player.reloading = false;
          player.reloadWeaponKey = null;
        }
      } else if (trigger) {
        if (player.ammoInClip[key] > 0 && player.shootCooldown <= 0) {
          const cadenceCarry = weapon.auto && !shootTap && cooldownWasRunning ? cooldown : 0;
          fireRound(key, weapon, aimingUp);
          player.shootCooldown = weapon.fireRate + cadenceCarry;
        } else if (shootTap && player.ammoInClip[key] === 0) {
          playDryFire();
          addFloatingText(player.x + player.width / 2, player.y - 6,
            player.reserveAmmo[key] ? 'RELOAD' : 'NO AMMO', '#ffd66b');
        }
      }
      // One grenade per new press of G: high with Up (or the aim ring high),
      // low and flat with Down or while crouched, otherwise a level lob.
      if (pressedKeys.has('g')) throwGrenade(up || aimUp, !(up || aimUp) && (down || aimDown || player.isDucking));
      if (pressedKeys.has('t')) deploySupport('turret');
      if (pressedKeys.has('b')) deploySupport('drone');
      jumpBuffer = Math.max(0, jumpBuffer - dt);
      coyoteTime = Math.max(0, coyoteTime - dt);
      pressedKeys.clear();
    }

    function clamp(value, min, max) {
      return Math.max(min, Math.min(max, value));
    }

    // Fraction of the remaining distance covered in dt for an exponential follow.
    function settle(dt, ms) {
      return 1 - Math.exp(-dt / ms);
    }

    // Critically damped approach used for turns and vertical moves so the
    // camera eases in and out instead of starting at full speed.
    function smoothDamp(value, velocity, target, ms, dt) {
      const omega = 2 / ms;
      const t = omega * dt;
      const decay = 1 / (1 + t + 0.48 * t * t + 0.235 * t * t * t);
      const change = value - target;
      const temp = (velocity + omega * change) * dt;
      return [target + (change + temp) * decay, (velocity - omega * temp) * decay];
    }

    // The highest surface under the player's feet: the ground or the
    // top of a platform or crate the player is above.
    function nextLanding() {
      const feet = player.y + player.height;
      let landing = groundY;
      for (const ob of obstacles) {
        if (ob.x < player.x + player.width && ob.x + ob.width > player.x &&
            ob.y >= feet - 1 && ob.y < landing) landing = ob.y;
      }
      return landing;
    }

    // Where the current arc comes down, assuming the player keeps their
    // horizontal speed: the first surface top the feet cross on the way down.
    // Framing this instead of the floor straight below keeps a hop over a
    // gap, or onto cover, from dipping the view toward the floor beneath.
    function predictedLanding() {
      let x = player.x, y = player.y + player.height, vy = player.vy;
      for (let t = 0; t < 120; t++) {
        vy += MOVEMENT.gravity;
        const next = y + vy;
        x = clamp(x + player.vx, 0, worldWidth - player.width);
        if (vy > 0) {
          for (const ob of obstacles) {
            if (ob.y >= y - 0.01 && ob.y <= next && x + player.width > ob.x && x < ob.x + ob.width) return ob.y;
          }
        }
        if (next >= groundY) return groundY;
        y = next;
      }
      return nextLanding();
    }

    function cameraTargetX() {
      const anchor = 0.5 - (0.5 - CAMERA.anchor) * camera.look;
      const x = player.x + player.width / 2 - viewWidth * anchor + camera.lead;
      return clamp(x, 0, worldWidth - viewWidth);
    }

    // Vertical dead zone. The view rests on the deck and only rises when
    // the player's head would enter the headroom band, while keeping the
    // feet and the surface below them in frame.
    function cameraTargetY() {
      // While rising, frame the predicted apex so the camera starts moving at take-off.
      const rising = !player.isClimbing && player.vy < 0;
      const head = rising ? player.y - player.vy * player.vy / (2 * MOVEMENT.gravity) : player.y;
      const feet = player.y + player.height;
      // Rest with the supporting deck where the lower deck sat at the old
      // single-deck framing. The support only changes on landing or while
      // climbing, so ordinary jumps stay inside the dead zone.
      const rest = clamp(camera.support + 32 - viewHeight, 0, maxViewY);
      let y = Math.min(rest, head - CAMERA.headroomFor(screenBandPx));
      // In the air the view frames where the arc lands, but never below the
      // take-off deck until the apex: rising past a crate's side can stall
      // the horizontal speed and briefly point the prediction into a gap.
      const airborne = !player.onGround && !player.isClimbing;
      const landing = !airborne ? nextLanding() : (player.vy < 0 ? Math.min(predictedLanding(), camera.support) : predictedLanding());
      y = Math.max(y, landing + CAMERA.footroom - viewHeight);
      y = Math.min(y, head - 24);
      return clamp(Math.max(y, feet + 8 - viewHeight), 0, maxViewY);
    }

    function snapCamera() {
      camera.look = player.facing;
      camera.facing = player.facing;
      camera.facingFor = CAMERA.turnHoldMs;
      camera.lookVelocity = 0;
      camera.lead = 0;
      camera.yVelocity = 0;
      camera.support = player.y + player.height;
      camera.x = cameraTargetX();
      camera.y = cameraTargetY();
    }

    function updateCamera(dt) {
      // The resting deck follows landings and climbs, but not hops onto
      // cover or other small steps, so short hops don't pump the view.
      const feet = player.y + player.height;
      if (player.isClimbing || (player.onGround && Math.abs(feet - camera.support) >= CAMERA.supportDeadband)) camera.support = feet;
      // The view swings only after a turn has held briefly.
      if (player.facing !== camera.facing) {
        camera.facingFor += dt;
        if (camera.facingFor >= CAMERA.turnHoldMs) camera.facing = player.facing;
      } else camera.facingFor = 0;
      [camera.look, camera.lookVelocity] = smoothDamp(camera.look, camera.lookVelocity, camera.facing, CAMERA.turnMs, dt);
      const leadTarget = clamp(player.vx / MOVEMENT.runSpeed, -1, 1) * CAMERA.lead;
      camera.lead += (leadTarget - camera.lead) * settle(dt, CAMERA.leadMs);
      camera.x += (cameraTargetX() - camera.x) * settle(dt, CAMERA.followXMs);
      // Falls are followed a little faster so the landing below reads sooner.
      const targetY = cameraTargetY();
      const falling = !player.onGround && !player.isClimbing && player.vy > 0 && targetY > camera.y;
      [camera.y, camera.yVelocity] = smoothDamp(camera.y, camera.yVelocity, targetY, falling ? CAMERA.fallFollowMs : CAMERA.followYMs, dt);
      // Hard limits: the whole player always stays in frame.
      const centre = player.x + player.width / 2;
      camera.x = clamp(camera.x, centre + 24 - viewWidth, centre - 24);
      camera.y = clamp(camera.y, player.y + player.height + 4 - viewHeight, player.y + player.height - 52);
      camera.x = clamp(camera.x, 0, worldWidth - viewWidth);
      camera.y = clamp(camera.y, 0, maxViewY);
    }

    // True when a rectangle is inside the unshaken view, shrunk by inset.
    function inCameraView(rect, inset = 0) {
      return rect.x >= camera.x + inset && rect.x + rect.width <= camera.x + viewWidth - inset &&
        rect.y >= camera.y && rect.y + rect.height <= camera.y + viewHeight;
    }

    const ENEMY_CUE_LEVEL = { Warn: 0.56, Attack: 0.42, Down: 0.42, Hurt: 0.36, Move: 0.26, Land: 0.34, Impact: 0.3, Blast: 0.5 };
    // A tell that cancels and restarts quickly warns only once.
    const WARN_CUE_GAP_MS = 900;
    const HURT_CUE_GAP_MS = 260;
    // Sentry Unit footsteps: on starting to move, then at a walking cadence.
    const ROBOT_STEP_MS = 1500;
    const ROBOT_START_GAP_MS = 1000;

    function playEnemyCue(enemy, cue) {
      const def = EXPANSION[enemy.type];
      const name = def?.cues?.[cue] ?? (def?.audio || enemy.type) + cue;
      return playCueAt(enemy.x + enemy.width / 2, enemy.y + enemy.height / 2, name, cue);
    }

    // A positional cue: panned and attenuated by distance from the player.
    function playCueAt(x, y, name, cue) {
      if (!SETTINGS.sfx) return false;
      const offset = x - player.x - player.width / 2;
      // Threats in or just outside the frame, or close to the player even
      // when the tighter view leaves them off screen, stay audible.
      const nearView = x >= camera.x - 48 && x <= camera.x + viewWidth + 48 &&
        y >= camera.y - 48 && y <= camera.y + viewHeight + 48;
      if (!nearView && Math.abs(offset) > 420) return false;
      const pan = Math.max(-0.72, Math.min(0.72, offset / 330));
      const gain = (ENEMY_CUE_LEVEL[cue] ?? 0.42) / (1 + Math.abs(offset) / 720);
      const group = cue === 'Hurt' ? 'hurt' : (cue === 'Move' || cue === 'Land' ? 'move' : (cue === 'Blast' ? 'blast' : 'enemy'));
      const played = Boolean(window.combatAudio?.play(name, group, gain, pan));
      if (!played && cue === 'Down') playLegacyEffect(enemyDeathSfx);
      // A tell also dips the music briefly (gunfire is dipped in combat-audio.js).
      if (played && cue === 'Warn') tellDuckUntil = performance.now() + MUSIC_DUCK.tellMs;
      return played;
    }

    // A burst or a shotgun's pellets play one hurt cue per enemy per window.
    function playEnemyHurt(enemy) {
      if (elapsedTime - (enemy.hurtCueAt ?? -Infinity) < HURT_CUE_GAP_MS) return;
      enemy.hurtCueAt = elapsedTime;
      playEnemyCue(enemy, 'Hurt');
    }

    // ---------------------------------------------------------------------
    // Expansion enemy specials

    let beams = [];
    let slashes = [];

    // The special-clip frame for an elapsed time, and its index.
    function specialFrame(type, t) {
      const frames = expansionArt[type].clips.special;
      for (let i = 0; i < frames.length; i++) {
        if (t < frames[i].ms) return [frames[i], i];
        t -= frames[i].ms;
      }
      return [frames.at(-1), frames.length - 1];
    }

    // A frame point (muzzle or contact) in world units, mirrored with facing.
    function framePoint(e, frame, point, facing) {
      const art = expansionArt[e.type];
      return {
        x: e.x + e.width / 2 + (point[0] - frame.origin[0]) * art.scale * facing,
        y: e.y + e.height + (point[1] - frame.origin[1]) * art.scale
      };
    }

    // The muzzle of the nearest special frame that has one.
    function specialMuzzle(e, facing, index) {
      const frames = expansionArt[e.type].clips.special;
      for (let i = index; i >= 0; i--) if (frames[i].muzzle) return framePoint(e, frames[i], frames[i].muzzle, facing);
      const first = frames.find(f => f.muzzle);
      return first ? framePoint(e, first, first.muzzle, facing) : { x: e.x + e.width / 2 + facing * e.width / 2, y: e.y + e.height * 0.35 };
    }

    // First solid crossing a horizontal shot from x0 toward x1 at height y.
    function firstSolidAlong(x0, x1, y) {
      const left = Math.min(x0, x1);
      const right = Math.max(x0, x1);
      let hit = null;
      for (const ob of obstacles) {
        if (y < ob.y || y > ob.y + ob.height || ob.x + ob.width < left || ob.x > right) continue;
        const face = x1 > x0 ? ob.x : ob.x + ob.width;
        const edge = x1 > x0 ? Math.max(face, x0) : Math.min(face, x0);
        if (!hit || Math.abs(edge - x0) < Math.abs(hit - x0)) hit = edge;
      }
      return hit;
    }

    // Distance along a segment to the first solid it crosses, or null.
    function solidOnSegment(x0, y0, x1, y1) {
      const length = Math.hypot(x1 - x0, y1 - y0);
      const steps = Math.max(1, Math.ceil(length / 3));
      for (let i = 1; i <= steps; i++) {
        const x = x0 + (x1 - x0) * i / steps;
        const y = y0 + (y1 - y0) * i / steps;
        if (x < 0 || x > worldWidth) return length * i / steps;
        for (const ob of obstacles) {
          if (x >= ob.x && x <= ob.x + ob.width && y >= ob.y && y <= ob.y + ob.height) return length * i / steps;
        }
      }
      return null;
    }

    // Ranged specials aim from the muzzle at the player's centre, within a
    // shallow angle, and need that whole line free of solids.
    const AIM_SLOPE = 0.5;
    function shotLine(muzzle, dir) {
      const tx = player.x + player.width / 2;
      const ty = player.y + player.height / 2;
      const run = (tx - muzzle.x) * dir;
      if (run < 8 || Math.abs(ty - muzzle.y) > run * AIM_SLOPE) return null;
      const blocked = solidOnSegment(muzzle.x, muzzle.y, tx, ty);
      const length = Math.hypot(tx - muzzle.x, ty - muzzle.y);
      return { clear: blocked === null, tx, ty, ux: (tx - muzzle.x) / length, uy: (ty - muzzle.y) / length, length };
    }
    const shotLineClear = (muzzle, dir) => Boolean(shotLine(muzzle, dir)?.clear);

    // A base damage with the usual difficulty step (±2).
    function scaledDamage(base) {
      if (SETTINGS.difficulty === 'easy') return Math.max(1, base - 2);
      if (SETTINGS.difficulty === 'hard') return base + 2;
      return base;
    }
    function specialDamage(def) {
      if (SETTINGS.difficulty === 'easy') return Math.max(1, def.damage - 2);
      if (SETTINGS.difficulty === 'hard') return def.damage + 2;
      return def.damage;
    }

    // A dash or pounce hitting a solid: sparks and one impact cue.
    function stopSpecialMove(e, x, y) {
      if (!e.moveVx) return;
      e.moveVx = 0;
      spawnHitSparks(x, y, 'enemy');
      playEnemyCue(e, 'Impact');
    }

    function endSpecial(e, def) {
      e.special = null;
      e.moveVx = 0;
      e.shootTimer = def.cooldown[0] + Math.random() * def.cooldown[1];
    }

    // One melee contact zone per attack; it can only hurt the player once.
    function meleeHit(e, def, zone, damage = specialDamage(def), pushPx = 14) {
      if (e.special.hit || !rectIntersect(zone, player)) return;
      e.special.hit = true;
      if (damagePlayer(damage, attackSource(e.type, e.special.kind === 'bite' ? 'bite' : 'special', e.x + e.width / 2))) {
        const push = pushPx * e.special.dir;
        const from = player.x;
        player.x = clamp(player.x + push, 0, worldWidth - player.width);
        if (!player.isClimbing && obstacles.some(ob => rectIntersect(player, ob))) player.x = from;
      }
    }

    // Runs in the fixed simulation step. Start: grace over, cooldown done,
    // standing, visible in the unshaken view, on the player's level and in
    // reach; ranged attacks also need a clear shot line.
    function updateSpecial(e, dt, visible, dx, absDx, dy) {
      const def = EXPANSION[e.type];
      const art = expansionArt[e.type];
      if (!art) return;
      if (!e.special) {
        e.shootTimer = Math.max(0, e.shootTimer - dt);
        const dir = dx < 0 ? -1 : 1;
        const ranged = def.kind === 'projectile' || def.kind === 'laser';
        // Police: how long their lane on the player has been blocked (cover, a wall, a deck).
        if (def.pressure) {
          const inLane = visible && absDx <= def.reach && Math.abs(dy) <= 55;
          e.laneBlockedFor = inLane && !shotLineClear(specialMuzzle(e, dir, 0), dir) ? (e.laneBlockedFor || 0) + dt : 0;
        }
        if (e.shootTimer || e.spawnGrace || e.grassHidden || e.lurking || e.flankRoute || e.dodge || !visible || !e.onGround || e.ladder || !threatFree() || !attackWindowOpen(e)) return;
        let kind = def.kind;
        if (ranged) {
          if (absDx > def.reach || Math.abs(dy) > 55 || !shotLineClear(specialMuzzle(e, dir, 0), dir)) return;
        } else {
          const gap = dir > 0 ? player.x - (e.x + e.width) : e.x - (player.x + player.width);
          if (gap > def.reach || gap < -8 || Math.abs(dy) > 30) return;
          // Up close a dinosaur bites (no leap, no landing needed).
          if (def.bite && gap <= def.bite.range) kind = 'bite';
        }
        if (kind === 'bite') {
          if (firstSolidAlong(e.x + e.width / 2, player.x + player.width / 2, e.y + e.height - 10) !== null) return;
        } else if (!ranged) {
          const gap = dir > 0 ? player.x - (e.x + e.width) : e.x - (player.x + player.width);
          // A locally tuned pounce never starts from point blank: it needs room to land.
          if (e.pounceTune && gap < e.pounceTune.minGap) return;
          if (firstSolidAlong(e.x + e.width / 2, player.x + player.width / 2, e.y + e.height - 10) !== null) return;
          // A pounce needs floor all the way to where it lands, so it never
          // leaps off a ledge and its vulnerable landing is always reachable.
          if (def.kind === 'pounce' && !pounceLandingSupported(e, def, dir)) return;
        }
        threatCount++;
        markAttack(e);
        e.special = { kind, t: 0, dir, fired: false, hit: false, airborne: false, tell: kind === 'bite' ? def.bite.tellMs : 0 };
        e.targetDir = dir;
        e.dir = dir;
        if (elapsedTime - (e.warnCueAt ?? -Infinity) >= WARN_CUE_GAP_MS) {
          e.warnCueAt = elapsedTime;
          playEnemyCue(e, 'Warn');
        }
        return;
      }
      const sp = e.special;
      const wasFired = sp.fired;
      // A pounce holds its trigger frame until it lands.
      if (!(sp.kind === 'pounce' && sp.fired && sp.airborne)) sp.t += dt;
      if (!sp.fired) {
        const ranged = sp.kind === 'projectile' || sp.kind === 'laser';
        // Windup tells cancel when the enemy leaves the view, is knocked off
        // its feet, or cover comes between it and the player.
        const [, index] = specialFrame(e.type, Math.min(sp.t, art.triggerAt - 1));
        const lineBroken = ranged && !shotLineClear(specialMuzzle(e, sp.dir, index), sp.dir);
        if (!visible || !e.onGround || lineBroken) {
          e.special = null;
          // Breaking a lance's line of sight buys a longer window.
          e.shootTimer = lineBroken && def.losPenalty ? def.losPenalty : 360;
          return;
        }
        if (sp.t < art.triggerAt) return;
        // A bite holds its reared-back frame a little longer: the readable tell.
        if (sp.tell > 0) { sp.tell -= dt; sp.t = art.triggerAt - 1; return; }
        // Checked again as it resolves: a pounce whose landing has gone, or
        // whose target left its level, stands down instead of leaping.
        if (sp.kind === 'pounce' && (!pounceLandingSupported(e, def, sp.dir) || Math.abs(dy) > 30)) {
          e.special = null;
          e.shootTimer = 360;
          return;
        }
        // The trigger frame resolves exactly once.
        sp.fired = true;
        resolveSpecial(e, def, art, sp);
      }
      if (sp.kind === 'dash' && sp.t < art.triggerEnd) {
        const [frame] = specialFrame(e.type, sp.t);
        const contact = frame.contact ? framePoint(e, frame, frame.contact, sp.dir) : { x: e.x + (sp.dir > 0 ? e.width : 0), y: e.y + e.height / 2 };
        meleeHit(e, def, { x: Math.min(contact.x, e.x + e.width / 2), y: contact.y - 10, width: Math.abs(contact.x - (e.x + e.width / 2)) + 6, height: 20 });
        if (SETTINGS.particles && Math.random() < 0.6) spawnHitSparks(contact.x, contact.y, 'thug');
      } else if (sp.kind === 'dash') e.moveVx = 0;
      if (sp.kind === 'bite' && sp.fired && !wasFired) {
        // The bite resolves once at the jaw, then a long exposed recovery.
        const frame = art.clips.special[art.trigger];
        const jaw = framePoint(e, frame, frame.contact, sp.dir);
        const chest = e.x + e.width / 2;
        meleeHit(e, def, { x: Math.min(chest, jaw.x) - 6, y: e.y - 4, width: Math.abs(jaw.x - chest) + 18, height: e.height + 8 }, scaledDamage(def.bite.damage), def.bite.push);
        sp.t = art.triggerEnd;
        sp.vulnerable = true;
        sp.hold = def.bite.recoverMs;
        slashes.push({ e, life: 200, maxLife: 200 });
      }
      if (sp.kind === 'pounce' && sp.fired) {
        if (wasFired && sp.airborne && e.onGround) {
          // Landing: the bite closes from the chest to the jaw (it can still
          // only hit once), then a vulnerable recovery begins. Without this a
          // mid-range arc carried the jaw over the player's head.
          sp.airborne = false;
          e.moveVx = 0;
          const frame = art.clips.special[art.trigger];
          const jaw = framePoint(e, frame, frame.contact, sp.dir);
          const chest = e.x + e.width / 2;
          meleeHit(e, def, { x: Math.min(chest, jaw.x), y: e.y, width: Math.abs(jaw.x - chest) + 4, height: e.height }, def.landDamage ? scaledDamage(def.landDamage) : specialDamage(def));
          sp.t = art.triggerEnd;
          sp.vulnerable = true;
          // The landing recovery is held a while: the punish window.
          sp.hold = def.landHold || 0;
          playEnemyCue(e, 'Land');
        }
        if (sp.airborne) {
          const frame = art.clips.special[art.trigger];
          const jaw = framePoint(e, frame, frame.contact, sp.dir);
          meleeHit(e, def, { x: jaw.x - 14, y: jaw.y - 11, width: 28, height: 22 });
        }
      }
      // A thug's dash that missed holds its recovery pose (the punish window).
      if (sp.kind === 'dash' && sp.t >= art.total && !sp.hit && def.whiff && sp.hold === undefined) sp.hold = def.whiff;
      if (sp.hold > 0) {
        sp.hold = Math.max(0, sp.hold - dt);
        sp.t = Math.min(sp.t, sp.kind === 'dash' ? art.total - 1 : art.triggerEnd);
        return;
      }
      if (sp.t >= art.total) endSpecial(e, def);
    }

    // A pounce's forward speed. Encounters may tune it locally (missions.js
    // `tuning.pounce`, today only the Jungle ravine): `aim` lands the jaw on
    // where the player stood at launch instead of the fixed full-length arc,
    // which overshot anyone more than ~60 away and left a point-blank leap as
    // the only real hit. Elsewhere it is the fixed arc, unchanged.
    function pounceSpeed(e, def, dir) {
      if (!e.pounceTune?.aim) return def.pounce[0];
      const airTicks = Math.ceil(-2 * def.pounce[1] / 0.25);
      const target = player.x + player.width / 2;
      const front = dir > 0 ? e.x + e.width : e.x;
      const travel = Math.max(0, (target - front) * dir + (e.pounceTune.overreach ?? 10));
      return clamp(travel / airTicks, e.pounceTune.minSpeed ?? 1.8, def.pounce[0]);
    }

    // The pounce arc's landing span at the same feet height: ballistic
    // flight from the pounce velocity under enemy gravity (0.25 per tick).
    function pounceLandingSupported(e, def, dir) {
      const airTicks = Math.ceil(-2 * def.pounce[1] / 0.25);
      const travel = def.pounce[0] * airTicks;
      const feet = e.y + e.height;
      const x0 = dir > 0 ? e.x : e.x - travel;
      const x1 = dir > 0 ? e.x + e.width + travel : e.x + e.width;
      if (x0 < 0 || x1 > worldWidth) return false;
      // Room for the arc itself: no wall (a bulkhead or door, not low cover,
      // which the arc clears) across the leap at body height.
      const midY = e.y + e.height / 2;
      if (obstacles.some(ob => ob.role !== 'cover' && ob.x < x1 && ob.x + ob.width > x0 && midY >= ob.y && midY <= ob.y + ob.height)) return false;
      if (feet >= groundY - 0.5) return true;
      // Merged walkable surfaces at this height must cover the whole span.
      const spans = obstacles.filter(ob => Math.abs(ob.y - feet) < 0.6 && ob.role !== 'cover').map(ob => [ob.x, ob.x + ob.width]).sort((a, b) => a[0] - b[0]);
      let reach = x0;
      for (const [a, b] of spans) { if (a > reach + 0.5) break; reach = Math.max(reach, b); }
      return spans.length > 0 && spans[0][0] <= x0 + 0.5 && reach >= x1 - 0.5;
    }

    // The Dark Elf's evasive leap. It reacts to a player shot it can see:
    // coming at it on its level, from in front, inside `react` px and far
    // enough out that a leap clears it (`clearTicks` after the tell). Only on
    // its feet, with headroom, off cooldown and outside spawn grace; a lance
    // still winding up is abandoned. Tell, leap, then a recovery on landing.
    const dodgeLog = [];
    function updateDodge(e, dt) {
      const def = EXPANSION[e.type], D = def.dodge;
      const d = e.dodge;
      if (d) {
        d.t += dt;
        if (d.phase === 'tell' && d.t >= D.tellMs) {
          d.phase = 'air'; d.t = 0;
          e.vy = D.vy; e.onGround = false;
          // Back, away from the shot, when the floor carries on behind; else straight up.
          const back = -d.from;
          const feet = e.y + e.height, aheadX = back > 0 ? e.x + e.width + 60 : e.x - 60;
          const floor = feet >= groundY - 0.5 || obstacles.some(o => Math.abs(o.y - feet) < 0.6 && aheadX >= o.x && aheadX <= o.x + o.width);
          e.moveVx = floor ? back * D.drift : 0;
          dodgeLog.push({ at: Math.round(elapsedTime), phase: 'leap', x: Math.round(e.x) });
        } else if (d.phase === 'air' && d.t > 50 && e.onGround) {
          d.phase = 'recover'; d.t = 0; e.moveVx = 0;
        } else if (d.phase === 'recover' && d.t >= D.recoverMs) e.dodge = null;
        return;
      }
      if (e.dodgeCooldown > 0 || !e.onGround || e.ladder || e.spawnGrace || (e.special && e.special.fired) || e.stagger > 0) return;
      const cx = e.x + e.width / 2, top = e.y + e.height - def.hurt[1], feet = e.y + e.height;
      const tellTicks = Math.ceil(D.tellMs / STEP_MS);
      const threat = bullets.find(b => {
        if (!b.vx) return false;
        const bx = b.x + b.width / 2, by = b.y + b.height / 2;
        const gap = (cx - bx) * Math.sign(b.vx);
        return gap > 0 && gap <= D.react && by >= top - 4 && by <= feet + 2 && gap / Math.abs(b.vx) >= tellTicks + D.clearTicks;
      });
      if (!threat || !inCameraView(e, 0)) return;
      // Headroom for the leap.
      if (e.y - ceilingAbove(cx, e.y) < D.headroom) return;
      if (e.special) { e.special = null; e.shootTimer = Math.max(e.shootTimer, 600); }
      e.dodge = { phase: 'tell', t: 0, from: Math.sign(threat.vx) * -1 };
      e.dodgeCooldown = D.cooldown[SETTINGS.difficulty] ?? D.cooldown.normal;
      dodgeLog.push({ at: Math.round(elapsedTime), phase: 'tell', x: Math.round(e.x) });
      if (dodgeLog.length > 50) dodgeLog.shift();
    }

    function resolveSpecial(e, def, art, sp) {
      const frame = art.clips.special[art.trigger];
      playEnemyCue(e, 'Attack');
      if (sp.kind === 'projectile' || sp.kind === 'laser') {
        const muzzle = framePoint(e, frame, frame.muzzle, sp.dir);
        // Aim is taken when the trigger frame starts; the windup checks kept the line clear.
        const aim = shotLine(muzzle, sp.dir) || { ux: sp.dir, uy: 0 };
        if (sp.kind === 'projectile') {
          // One blue pulse from the carbine muzzle; it flies and can be blocked like any shot.
          enemyBullets.push({ x: muzzle.x - 5, y: muzzle.y - 2, vx: aim.ux * def.shotSpeed, vy: aim.uy * def.shotSpeed,
            width: 10, height: 4, damage: specialDamage(def), kind: 'police', source: e.type, origin: { x: e.x + e.width / 2, y: muzzle.y } });
          addShotFlash(muzzle.x, muzzle.y, aim.ux, aim.uy, 'police');
          spawnHitSparks(muzzle.x, muzzle.y, 'police');
        } else {
          // One brief violet lance: it ends at the first solid or at the player.
          let reach = def.reach;
          const wall = solidOnSegment(muzzle.x, muzzle.y, muzzle.x + aim.ux * reach, muzzle.y + aim.uy * reach);
          if (wall !== null) reach = wall;
          let hit = false;
          const drone = supportUnits.find(unit => unit.id === 'drone' && unit.shutdown === null);
          for (let d = 0; d <= reach; d += 3) {
            const point = { x: muzzle.x + aim.ux * d, y: muzzle.y + aim.uy * d, width: 1, height: 1 };
            if (rectIntersect(point, player)) { reach = d; hit = true; break; }
            if (drone && rectIntersect(point, drone)) { reach = d; damageDrone(drone, specialDamage(def)); break; }
          }
          if (hit) damagePlayer(specialDamage(def), attackSource(e.type, 'special', muzzle.x));
          const end = { x: muzzle.x + aim.ux * reach, y: muzzle.y + aim.uy * reach };
          addShotFlash(muzzle.x, muzzle.y, aim.ux, aim.uy, 'elf');
          beams.push({ x0: muzzle.x, y0: muzzle.y, x1: end.x, y1: end.y, life: frame.ms, maxLife: frame.ms, hit });
          spawnHitSparks(end.x, end.y, 'elf');
        }
      } else if (sp.kind === 'dash') {
        e.moveVx = sp.dir * def.dashSpeed;
      } else if (sp.kind === 'pounce') {
        e.moveVx = sp.dir * pounceSpeed(e, def, sp.dir);
        e.vy = def.pounce[1];
        e.onGround = false;
        sp.airborne = true;
        slashes.push({ e, life: 260, maxLife: 260 });
      }
    }

    function updateGame(dt) {
      trackCampaignDifficulty();
      // A talk holds the world still (see openTalk); only presentation runs.
      if (story?.talk) {
        syncChannelBed(story.caption?.line || null);
        if (ambient.length) updateAmbient(dt);
        return;
      }
      elapsedTime += dt;
      player.animTime += dt;
      player.invulnTimer = Math.max(0, player.invulnTimer - dt);
      player.hitFlashTimer = Math.max(0, player.hitFlashTimer - dt);
      player.recoilTimer = Math.max(0, player.recoilTimer - dt);
      const wasGrounded = player.onGround;
      const interactTap = pressedKeys.has('e') || pressedKeys.has('Enter');
      // Age kicks before this tick's shots so a new kick shows at full strength.
      updateShotKicks(dt);
      updatePlayer(dt);
      updateCamera(dt);
      if (playMode !== 'firefight' && atStageExit()) {
        if (story && !storyExitOpen()) blockExit();
        else {
          const exitScene = story?.data.steps[story.step]?.exitScene;
          if (exitScene) openScene(exitScene, leaveStage);
          else leaveStage();
          return;
        }
      }
      updateStatus(dt);
      if (ambient.length) updateAmbient(dt);
      ffUseTap = interactTap;
      if (story) {
        updateStory(dt, interactTap);
        if (gameState !== 'play') return;
      }
      if (!wasGrounded && player.onGround) {
        lastLanding = elapsedTime;
        // A hard landing: a long fall (see HARD_LANDING).
        if (!player.isClimbing && player.y - airPeakY >= HARD_LANDING) hardLanding(player.y - airPeakY);
      }
      airPeakY = player.onGround || player.isClimbing ? player.y : Math.min(airPeakY, player.y);
      fallenSprites = fallenSprites.filter(enemy => elapsedTime - enemy.at < ENEMY_FALL[enemy.type]);
      // Update enemies against the unshaken view. Walkers route to the
      // player's deck by ladders and safe drops.
      const playerRegion = regionAt(player);
      const playerCeiling = ceilingAbove(player.x + player.width / 2, player.y);
      threatCount = countThreats();
      for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i];
        e.animTime += dt;
        // The first-attack grace starts once the enemy has entered the frame.
        if (inCameraView(e)) e.spawnGrace = Math.max(0, (e.spawnGrace || 0) - dt);
        if (e.type === 'jungle-dinosaur') updateGrassReveal(e);
        const ranged = RANGED[e.type];
        const closeAttack = CLOSE_ATTACK[e.type];
        const wantsStrike = closeAttack && e.attackTimer > 115;
        // Expansion specials hold the enemy in place except for their own dash or pounce.
        // Downtime after a Sentry's shot, a whiff's rooted recovery and a lane held: no walking.
        // (A raider on its way to a flag or a base keeps moving while it shoots.)
        const braced = Boolean(e.dodge && e.dodge.phase !== 'air') || (ranged && !(e.ffRole === 'raider' && e.ffGoal) && (e.queuedShot || e.volleyLeft > 0 || e.attackTimer > 75 || e.holdTimer > 0 || e.holdsLane)) || Boolean(e.special) || e.recoverTimer > 0 || e.stagger > 0;
        const closeWindup = closeAttack && e.windupTimer > 0;
        for (const k of ['recoverTimer', 'retreatTimer', 'holdTimer', 'repositionTimer', 'stagger', 'ventTimer', 'dodgeCooldown']) if (e[k] > 0) e[k] = Math.max(0, e[k] - dt);
        // A Dark Elf's evasive leap (its tell, the leap, the landing recovery).
        if (EXPANSION[e.type]?.dodge) updateDodge(e, dt);
        // A close strike that ends without landing is a whiff: rooted (Breach
        // Infantry), and every Phase Echo strike, hit or not, ends in a retreat.
        if (closeAttack && e.strikeOpen && e.attackTimer <= 115) {
          e.strikeOpen = false;
          if (!e.strikeHit && closeAttack.whiff) e.recoverTimer = closeAttack.whiff;
          if (closeAttack.retreat) e.retreatTimer = closeAttack.retreat;
        }
        if (e.attackTimer > 0) e.attackTimer = Math.max(0, e.attackTimer - dt);
        if (e.contactDamageTimer > 0) e.contactDamageTimer = Math.max(0, e.contactDamageTimer - dt);

        const prevX = e.x;
        const prevY = e.y;
        const wasEnemyGrounded = e.onGround;
        const playerMidY = player.y + player.height / 2;
        const enemyMidY = e.y + e.height / 2;
        const dx = player.x - e.x;
        const absDx = Math.abs(dx);

        e.changeDirTimer -= dt;
        e.pathRecalcTimer -= dt;

        // A FIREFIGHT objective role (a post, a flag, a base) walks to its
        // goal by the same navigation; with no goal it hunts the player.
        const goal = e.ffGoal || null;
        e.lurking = !goal && dinosaurLurks(e, absDx, playerMidY - enemyMidY);
        if (e.type === 'ghost' && goal) {
          const gdx = goal.x - (e.x + e.width / 2);
          e.dir = Math.abs(gdx) < 8 ? 0 : Math.sign(gdx);
          e.phase += dt * 0.0017;
          const hover = goal.y - e.height - 22;
          if (!closeWindup) { e.baseY += (hover - e.baseY) * 0.04; e.x += e.speed * e.dir; }
          e.y = clamp(e.baseY + Math.sin(e.phase * 4) * 6, 4, groundY - e.height - 12);
        } else if (e.type === 'ghost') {
          if (e.pathRecalcTimer <= 0) {
            const comfort = e.preferredRange;
            if (absDx > comfort + 20) e.dir = dx < 0 ? -1 : 1;
            else if (absDx < comfort - 20) e.dir = dx < 0 ? 1 : -1;
            else if (Math.random() < 0.15) e.dir *= -1;
            e.pathRecalcTimer = 220 + Math.random() * 220;
          }
          e.phase += dt * 0.0017;
          const bob = Math.sin(e.phase * 4) * 22;
          // Ghosts phase through decks toward the player's level, hovering
          // below the ceiling of the player's room.
          const farHover = camera.support - e.height - 115;
          const hover = Math.max(playerCeiling + 26, absDx < 154 ? playerMidY - e.height / 2 - 8 : farHover);
          if (!closeWindup) e.baseY += (hover - e.baseY) * 0.032;
          // Retreat: straight back, away from the player; in close, a slower drift.
          if (!closeWindup) {
            if (e.retreatTimer > 0) e.x += e.speed * 1.15 * (dx < 0 ? 1 : -1);
            else e.x += wantsStrike ? closeAttack.rush * e.targetDir : e.speed * e.dir * (absDx < 150 ? closeAttack.approach : 1);
          }
          e.y = clamp(e.baseY + bob, 4, groundY - e.height - 12);
        } else if (e.ladder) {
          // Climbing follows the ladder's own span, then steps off at its end.
          const lad = e.ladder;
          e.x = lad.x + lad.width / 2 - e.width / 2;
          const leap = EXPANSION[e.type]?.leap;
          e.y += e.climbDir * (leap ? (e.climbDir < 0 ? leap.up : leap.down) : e.type === 'alien' ? 1.7 : (e.type === 'robot' ? 1.35 : 1.2));
          e.vy = 0;
          e.onGround = false;
          const feet = e.y + e.height;
          const end = e.climbDir < 0 ? (feet <= lad.top ? lad.top : null) : (feet >= lad.bottom ? lad.bottom : null);
          if (end !== null) {
            e.y = end - e.height;
            e.ladder = null;
            e.navEdge = null;
            e.onGround = true;
            e.pathRecalcTimer = 0;
          }
        } else {
          e.decideTimer = (e.decideTimer ?? 0) - dt;
          if (e.pathRecalcTimer <= 0) {
            const region = regionAt(e);
            const climbs = EXPANSION[e.type]?.climbs ?? true;
            const targetRegion = goal ? (goal.reg || playerRegion) : playerRegion;
            const primary = e.onGround && region !== targetRegion ? navRoute(region, targetRegion, climbs) : null;
            e.navEdge = primary?.edge || null;
            // A flanker takes the other way round when it is not much longer.
            let flanking = false;
            if (e.flank && !goal) {
              const detour = rangerFlankEdge(e, region, playerRegion);
              const alt = !detour && primary ? navRoute(region, playerRegion, climbs, primary.edge) : null;
              const edge = detour || (alt?.depth <= primary?.depth + 2 ? alt.edge : null);
              if (edge) { e.navEdge = edge; e.goalX = null; flanking = true; }
            }
            if (goal) {
              e.flankRoute = null;
              e.goalX = region === targetRegion && region ? clamp(goal.x - e.width / 2, region.x0, region.x1 - e.width) : null;
            }
            // A ranged anchor decides its firing spot (bounded: about once a second).
            else if (!flanking && isRangedType(e.type) && e.onGround && region && e.decideTimer <= 0) {
              e.decideTimer = 900 + Math.random() * 400;
              const spot = firingSpot(e, region);
              const ex = EXPANSION[e.type];
              if (region !== playerRegion) {
                // A clear line from this deck (a catwalk over the player): stay and pressure it.
                e.goalX = spot?.los ? spot.x : null;
                if (spot?.los) e.navEdge = null;
              } else if (ex?.pressure && e.laneBlockedFor > ex.pressure && !spot?.los) {
                // Police with every lane blocked push in.
                e.goalX = clamp(player.x + (e.x < player.x ? -ex.pushRange : ex.pushRange), region.x0, region.x1 - e.width);
              } else e.goalX = spot?.los ? spot.x : null;   // no fair spot: the usual lane approach
            }
            if (e.goalX != null && region !== targetRegion && e.navEdge) e.goalX = null;
            e.offRoute = region !== targetRegion && !e.navEdge && e.goalX == null;
            if (e.navEdge) {
              const edgeX = e.navEdge.kind === 'drop' ? e.navEdge.x + e.navEdge.dir * 30 : e.navEdge.x;
              e.dir = edgeX > e.x + e.width / 2 ? 1 : -1;
            } else if (goal && e.goalX != null) {
              // At its goal: hold there, facing the player.
              const off = e.goalX - e.x;
              e.holdPos = Math.abs(off) <= 6;
              e.holdsLane = false;
              e.dir = e.holdPos ? (dx < 0 ? -1 : 1) : Math.sign(off);
            } else if (e.type === 'zombie') {
              e.dir = dx < 0 ? -1 : 1;
            } else if (e.goalX != null) {
              // Walk to the chosen firing spot, then hold it facing the player.
              const off = e.goalX - e.x;
              e.holdPos = Math.abs(off) <= 8;
              e.holdsLane = e.holdPos && Boolean(RANGED[e.type]);
              e.dir = e.holdPos ? (dx < 0 ? -1 : 1) : Math.sign(off);
            } else {
              e.holdPos = false;
              const ex = EXPANSION[e.type];
              // Police push in once their lane has been blocked for a while.
              const prefer = ex?.pressure && e.laneBlockedFor > ex.pressure ? ex.pushRange : e.preferredRange;
              // A Sentry on the player's level holds a wide band: it stands its lane.
              const band = RANGED[e.type]?.laneBand && Math.abs(playerMidY - enemyMidY) <= 55 ? RANGED[e.type].laneBand : 24;
              e.holdsLane = false;
              if (e.repositionTimer > 0) { /* a Ravel Scout keeps its new heading */ }
              else if (absDx > prefer + band) e.dir = dx < 0 ? -1 : 1;
              else if (absDx < prefer - band) e.dir = dx < 0 ? 1 : -1;
              else if (band > 24) { e.holdsLane = true; e.dir = dx < 0 ? -1 : 1; }
              else if (Math.random() < 0.18) e.dir *= -1;
            }
            e.pathRecalcTimer = 180 + Math.random() * 180;
          }
          if (e.navEdge) { e.holdsLane = false; e.holdPos = false; }
          if (!e.swarm && !e.navEdge && !e.holdsLane && !e.holdPos && e.goalX == null && !(e.repositionTimer > 0) && e.changeDirTimer <= 0 && Math.random() < 0.25) {
            e.dir *= -1;
            e.changeDirTimer = 1000 + Math.random() * 1000;
          }

          if (e.moveVx) {
            // Dash: stop at a ledge rather than running off it.
            if (e.special?.kind === 'dash' && e.onGround) {
              const lead = e.moveVx > 0 ? e.x + e.width + e.moveVx : e.x + e.moveVx;
              const feet = e.y + e.height;
              const supported = feet >= groundY - 0.5 || obstacles.some(ob => Math.abs(ob.y - feet) < 0.6 && lead >= ob.x && lead <= ob.x + ob.width);
              if (!supported) e.moveVx = 0;
            }
            e.x += e.moveVx;
          } else if (!braced && !closeWindup && !e.holdPos && !e.lurking) {
            const ladderEdge = e.navEdge?.kind === 'ladder' ? e.navEdge : null;
            if (ladderEdge) {
              const offset = ladderEdge.x - (e.x + e.width / 2);
              e.x += clamp(offset, -e.speed, e.speed);
              if (Math.abs(offset) < 1.5 && e.onGround) {
                e.ladder = ladderEdge.ladder;
                e.climbDir = ladderEdge.dir;
              }
            } else {
              // Regular movement queues behind the nearest infantry body;
              // a committed lunge can still burst out of the pack.
              const queued = e.swarm && !goal && !e.navEdge && enemies.some(ally => {
                const gap = (ally.x - e.x) * e.dir;
                return ally.swarm === e.swarm && gap > 0 && gap < 32 && Math.abs(ally.y - e.y) < 8;
              });
              if (!queued || wantsStrike) e.x += wantsStrike ? closeAttack.rush * e.targetDir : e.speed * e.dir;
            }
          }

          if (!e.ladder) {
            e.vy += 0.25;
            e.y += e.vy;
            e.onGround = false;
            let hop = false;

            for (let oi = 0; oi < obstacles.length; oi++) {
              const ob = obstacles[oi];
              const overX = e.x + e.width > ob.x && e.x < ob.x + ob.width;
              if (overX && prevY + e.height <= ob.y && e.y + e.height >= ob.y) {
                e.y = ob.y - e.height;
                e.vy = 0;
                e.onGround = true;
              } else if (overX && prevY >= ob.y + ob.height && e.y < ob.y + ob.height) {
                // Hops stop against deck undersides.
                e.y = ob.y + ob.height;
                e.vy = 0;
              }
              if (rectIntersect(e, ob)) {
                // Zombies and aliens hop low cover, as does any FIREFIGHT role on
                // its way to an objective; bulkheads turn everyone back.
                const canHop = ob.role === 'cover' && wasEnemyGrounded && !braced && !closeWindup &&
                  (e.type === 'zombie' || e.type === 'alien' || EXPANSION[e.type]?.hops || Boolean(e.ffRole && e.ffGoal));
                if (prevX + e.width <= ob.x) {
                  e.x = ob.x - e.width;
                  if (canHop && !e.special) hop = true;
                  else e.dir = -1;
                  stopSpecialMove(e, ob.x, e.y + e.height / 2);
                } else if (prevX >= ob.x + ob.width) {
                  e.x = ob.x + ob.width;
                  if (canHop && !e.special) hop = true;
                  else e.dir = 1;
                  stopSpecialMove(e, ob.x + ob.width, e.y + e.height / 2);
                }
              }
            }

            if (!e.onGround && e.y + e.height >= groundY) {
              e.y = groundY - e.height;
              e.vy = 0;
              e.onGround = true;
            }
            if (hop) e.vy = EXPANSION[e.type]?.leap ? -6.4 : -5.6;
          }
        }

        e.walking = e.onGround && !e.special && Math.abs(e.x - prevX) > 0.15;
        if (e.type === 'robot') {
          const moving = Boolean(e.ladder) || (e.onGround && Math.abs(e.x - prevX) > 0.2);
          const since = elapsedTime - (e.stepCueAt ?? -Infinity);
          // A start plays a step unless one just did; walking repeats at a cadence.
          if (moving && since >= (e.wasMoving ? ROBOT_STEP_MS : ROBOT_START_GAP_MS)) {
            playEnemyCue(e, 'Move');
            e.stepCueAt = elapsedTime;
          }
          e.wasMoving = moving;
        }

        const visible = inCameraView(e, 20);
        if (EXPANSION[e.type]) {
          updateSpecial(e, dt, visible, dx, absDx, playerMidY - enemyMidY);
        } else if (ranged) {
          // The lane: on the player's level, in range (a Ravel Scout never
          // point-blank) and with a clear level line at bolt height.
          const laneOpen = () => absDx < 520 && Math.abs(playerMidY - enemyMidY) <= 55 && (!ranged.minRange || absDx >= ranged.minRange) &&
            firstSolidAlong(e.x + e.width / 2, player.x + player.width / 2, e.y + e.height / 2 - 1) === null;
          const fireBolt = () => {
            // Difficulty moves the attack's total damage; a volley splits it.
            let total = ranged.damage;
            if (SETTINGS.difficulty === 'easy') total = Math.max(1, total - 2);
            else if (SETTINGS.difficulty === 'hard') total += 2;
            enemyBullets.push({
              x: e.x + (e.targetDir < 0 ? -8 : e.width), y: e.y + e.height / 2 - 2,
              vx: e.targetDir * ranged.speed, vy: 0, width: 8, height: 4,
              damage: Math.max(1, Math.round(total / (ranged.volley || 1))), kind: e.type, source: e.type,
              origin: { x: e.x + e.width / 2, y: e.y + e.height / 2 }
            });
            addShotFlash(e.x + (e.targetDir < 0 ? 0 : e.width), e.y + e.height / 2, e.targetDir, 0, e.type);
            playEnemyCue(e, 'Attack');
            e.attackTimer = 140;
          };
          const finish = () => {
            e.volleyLeft = 0;
            e.shootTimer = ranged.recovery + Math.random() * 900;
            if (ranged.hold) e.holdTimer = ranged.hold;
            // A Sentry vents after its bolt (its open window), then presses in.
            if (ranged.armor) e.ventTimer = ranged.armor.ventMs;
            if (ranged.pressure) {
              e.preferredRange = Math.max(e.tank ? 105 : ranged.pressure.min, e.preferredRange - ranged.pressure.step);
              if (e.tank) {
                // An advancing Sentry drops its old firing spot as soon as
                // it cools. Its vent remains exposed while it moves.
                e.holdTimer = 180;
                e.holdsLane = e.holdPos = false;
                e.goalX = null;
                e.pathRecalcTimer = e.decideTimer = 0;
              }
            }
            if (ranged.reposition) {
              // Off to a new spot: away when crowded, otherwise either way.
              e.repositionTimer = ranged.reposition;
              e.dir = absDx < e.preferredRange ? (dx < 0 ? 1 : -1) : (Math.random() < 0.5 ? 1 : -1);
              e.pathRecalcTimer = Math.max(e.pathRecalcTimer, ranged.reposition);
            }
          };
          if (e.queuedShot) {
            e.windupTimer = Math.max(0, e.windupTimer - dt);
            if (!visible || !e.onGround) {
              e.queuedShot = false;
              e.windupTimer = 0;
              e.attackTimer = 0;
              e.shootTimer = 360;
            } else if (!e.windupTimer) {
              e.queuedShot = false;
              // Checked again as it resolves: a lane the player left is a wasted brace.
              if (!laneOpen()) { e.attackTimer = 0; e.shootTimer = 360; if (ranged.hold) e.holdTimer = ranged.hold; }
              else {
                fireBolt();
                e.volleyLeft = (ranged.volley || 1) - 1;
                e.volleyTimer = ranged.volleyGap || 0;
                if (!e.volleyLeft) finish();
              }
            }
          } else if (e.volleyLeft > 0) {
            e.volleyTimer -= dt;
            if (e.volleyTimer <= 0) {
              if (visible && e.onGround && laneOpen()) { fireBolt(); e.volleyLeft--; e.volleyTimer = ranged.volleyGap; }
              else e.volleyLeft = 0;
              if (!e.volleyLeft) finish();
            }
          } else {
            e.shootTimer = Math.max(0, e.shootTimer - dt);
            if (!e.shootTimer && !e.spawnGrace && !(e.repositionTimer > 0) && visible && e.onGround && laneOpen() && threatFree() && attackWindowOpen(e)) {
              markAttack(e);
              e.targetDir = dx < 0 ? -1 : 1;
              e.queuedShot = true;
              e.windupTimer = ranged.windup;
              e.attackTimer = ranged.windup;
              threatCount++;
              playEnemyCue(e, 'Warn');
            }
          }
        } else if (closeAttack) {
          // Contact reach: in front, on the player's level, nothing solid between.
          const inReach = () => absDx < closeAttack.range && Math.abs(playerMidY - enemyMidY) < 36 &&
            firstSolidAlong(e.x + e.width / 2, player.x + player.width / 2, enemyMidY) === null;
          if (closeWindup) {
            e.windupTimer = Math.max(0, e.windupTimer - dt);
            if (!e.windupTimer) {
              // Checked again as it resolves; once it strikes, it is committed.
              if (!visible || !inReach()) { e.attackTimer = 0; e.recoverTimer = 300; }
              else {
                e.attackTimer = closeAttack.strike || 200;
                e.strikeOpen = true;
                e.strikeHit = false;
                playEnemyCue(e, 'Attack');
              }
            }
          } else if (!e.attackTimer && !e.contactDamageTimer && !e.spawnGrace && !(e.recoverTimer > 0) && !(e.retreatTimer > 0) &&
                     visible && inReach() && threatFree() && attackWindowOpen(e)) {
            markAttack(e);
            e.targetDir = dx < 0 ? -1 : 1;
            e.windupTimer = closeAttack.windup;
            threatCount++;
            playEnemyCue(e, 'Warn');
          }
        }
        e.x = Math.max(0, Math.min(worldWidth - e.width, e.x));

        // Walkers with no route to the player's deck give up their slot once
        // they have been out of view for a while.
        e.offRouteTimer = e.offRoute && !e.ladder && !inCameraView(e) ? e.offRouteTimer + dt : 0;
        // (A FIREFIGHT arena is small enough to keep everyone; its director
        // requeues an opponent that gives up its slot.)
        const far = playMode !== 'firefight' && (e.x + e.width < player.x - width * 2 || e.x > player.x + width * 3);
        if (far || e.offRouteTimer > 4000) {
          if (e.firefight != null) firefightRequeue(e);
          else releaseEncounterSlot(e);
          enemies.splice(i, 1);
          continue;
        }
      }
      updateSupport();
      advanceProjectiles(bullets, enemyTargets(), (b, hit) => {
        spawnHitSparks(hit.x, hit.y, b.weapon);
        const enemy = hit.target.enemy || hit.target;
        if (enemies.indexOf(enemy) < 0) return;
        damageEnemy(enemy, b.damage, b.support ? 'support' : b.weapon, Math.sign(b.vx) || (player.x < enemy.x ? 1 : -1), b);
      });
      updateGrenades(dt);
      const drone = supportUnits.find(unit => unit.id === 'drone' && unit.shutdown === null);
      advanceProjectiles(enemyBullets, drone ? [player, drone] : [player], (b, hit) => {
        spawnHitSparks(hit.x, hit.y, 'enemy');
        // A shot's side is where it was travelling from (its muzzle when known).
        if (hit.target === player) damagePlayer(b.damage, attackSource(b.source || b.kind, b.kind === 'police' ? 'special' : 'shot', b.origin?.x ?? (b.vx ? hit.x - Math.sign(b.vx) * 40 : null)));
        else if (hit.target === drone && drone.shutdown === null) damageDrone(drone, b.damage);
        // A Breach Pulse breaking on cover or a wall plays one impact cue.
        else if (b.kind === 'police') playCueAt(hit.x, hit.y, 'robotAttack', 'Impact');
      });
      if (gameState !== 'play') return;
      // Decrement hit timers on enemies
      for (let i = enemies.length - 1; i >= 0; i--) {
        const e = enemies[i];
        if (e.hitTimer > 0) {
          e.hitTimer = Math.max(0, e.hitTimer - dt);
        }
      }
      // Update particle effects if enabled; otherwise clear list
      if (!SETTINGS.particles) {
        particles = [];
      } else {
        for (let i = particles.length - 1; i >= 0; i--) {
          const p = particles[i];
          const sec = Math.min(0.033, dt / 1000);
          p.x += p.vx * (sec * 60);
          p.y += p.vy * (sec * 60);
          p.vx *= p.drag || 0.97;
          p.vy = p.vy * (p.drag || 0.97) + (p.gravity || 0.05);
          p.life -= dt;
          if (p.life <= 0) {
            particles.splice(i, 1);
          }
        }
      }
      // Enemies vs player contact with per-enemy contact cooldown so overlap
      // does not rapidly drain HP.
      for (let i=enemies.length-1; i>=0; i--) {
        const e = enemies[i];
        if (rectIntersect(e, player)) {
          const closeAttack = CLOSE_ATTACK[e.type];
          const inStrike = e.attackTimer > 115 && (player.x - e.x) * e.targetDir >= -6;
          if (closeAttack && inStrike) e.strikeHit = true;
          // Expansion enemies only hurt through their specials.
          if (!EXPANSION[e.type] && !e.spawnGrace && e.contactDamageTimer <= 0 && (!closeAttack || inStrike)) {
            const baseDamage = e.type === 'zombie' ? 5 : (e.type === 'ghost' ? 4 : (e.type === 'robot' ? 6 : 5));
            if (damagePlayer(baseDamage, attackSource(e.type, closeAttack ? 'melee' : 'contact', e.x + e.width / 2))) {
              const push = e.type === 'robot' ? 12 : 9;
              const pushedFrom = player.x;
              player.x = Math.max(0, Math.min(worldWidth - player.width, player.x + (player.x < e.x ? -push : push)));
              if (!player.isClimbing && obstacles.some(ob => rectIntersect(player, ob))) player.x = pushedFrom;
              e.contactDamageTimer = closeAttack?.recovery || 780;
            }
          }
        }
      }
      if (gameState !== 'play') return;
      // Pickups settle onto their surface, then are collected on contact.
      for (let i=pickups.length-1; i>=0; i--) {
        const p = pickups[i];
        if (p.y < p.restY) {
          p.vy = Math.min(9, p.vy + MOVEMENT.gravity);
          p.y = Math.min(p.restY, p.y + p.vy);
        }
        if (rectIntersect(p, player)) {
          if (p.cache) cacheLog.push({ room: p.cache, type: p.type, ammoType: p.ammoType, t: Math.round(elapsedTime) });
          // The actual gain goes to the HUD, beside the readout it changes.
          if (p.type === 'gold') {
            player.gold += p.value;
            addGain('gold', p.value);
            recordAwards({ '43': p.value });
          } else if (p.type === 'ammo') {
            const key = p.ammoType;
            player.reserveAmmo[key] += p.value;
            addGain('ammo', p.value, key);
            recordAwards({ '41': Number(p.value > 0) });
          } else if (p.type === 'health') {
            // Health packs restore a small amount of HP but cannot exceed the maximum
            const before = player.health;
            player.health = Math.min(player.health + (p.value || 5), 100);
            addGain('health', Math.round(player.health - before));
            if (player.health > before) recordAwards({ '42': 1, '46': Number(Boolean(p.resupply)) });
          }
          playFoley(p.type === 'gold' ? 'pickupGold' : p.type === 'health' ? 'pickupHealth' : 'pickupAmmo');
          screenShakeTimer = Math.max(screenShakeTimer, 30);
          screenShakeStrength = Math.max(screenShakeStrength, 1.4);
          pickups.splice(i,1);
        }
      }
      // Update short-lived shot flashes and floating pickup/combat text.
      for (let i = shotFlashes.length - 1; i >= 0; i--) {
        const f = shotFlashes[i];
        f.life -= dt;
        if (f.life <= 0) shotFlashes.splice(i, 1);
      }
      for (const list of [beams, slashes, airJumpFx]) {
        for (let i = list.length - 1; i >= 0; i--) {
          list[i].life -= dt;
          if (list[i].life <= 0) list.splice(i, 1);
        }
      }
      for (let i = floatingTexts.length - 1; i >= 0; i--) {
        const t = floatingTexts[i];
        t.life -= dt;
        t.y += t.vy;
        if (t.life <= 0) floatingTexts.splice(i, 1);
      }
      if (SETTINGS.particles && pickups.length) {
        const spawnChance = Math.min(0.3, (dt / 16.67) * 0.08);
        for (let i = 0; i < pickups.length; i++) {
          if (Math.random() < spawnChance) spawnPickupSparkle(pickups[i]);
        }
      }
      screenShakeTimer = Math.max(0, screenShakeTimer - dt);
      screenShakeStrength = Math.max(0.35, screenShakeStrength * Math.pow(0.94, dt / 16.67));
      const shakeFalloff = Math.max(0, Math.min(1, screenShakeTimer / 150));
      if (screenShakeTimer > 0.01) {
        cameraShakeX = (Math.random() * 2 - 1) * screenShakeStrength * shakeFalloff;
        cameraShakeY = (Math.random() * 2 - 1) * screenShakeStrength * 0.55 * shakeFalloff;
      } else {
        cameraShakeX *= 0.7;
        cameraShakeY *= 0.7;
      }
      damageOverlayTimer = Math.max(0, damageOverlayTimer - dt);

      // Spawn new enemies periodically with a smoother ramp and cap to avoid
      // sudden overcrowding.
      // FIREFIGHT's wave director has the only say over spawns in that mode.
      if (playMode === 'firefight') {
        if (gameState === 'play') updateFirefight(dt);
      } else if (layout.authored) {
        if (gameState === 'play') updateAuthoredEncounters(dt);
      } else spawnCooldown -= dt * (story?.data.steps[story.step]?.spawnRate || 1);
      if (!layout.authored && spawnCooldown <= 0 && gameState === 'play') {
        const maxEnemies = SETTINGS.difficulty === 'easy' ? 8 : (SETTINGS.difficulty === 'hard' ? 14 : 11);
        const slots = maxEnemies - enemies.length;
        let delayed = false;
        if (slots > 0) {
          const opening = openingEnemyPending;
          delayed = !spawnEnemy();
          if (!delayed) {
            const e = enemies.at(-1);
            if (e.type === 'zombie') {
              enemies.pop();
              openingEnemyPending = opening;
              const region = regionAt(e);
              const points = region ? [{ x: e.x, y: e.y + e.height, region: region.id }, ...layout.encounters] : layout.encounters;
              const pack = spawnSwarm(Math.min(slots, arrivalSize()), { points, cameraSafe: true });
              delayed = !pack.length;
              if (!delayed) warnArrival(pack[0]);
            } else assignTactics(e, enemies.length - 1);
          }
        }
        const difficultyScale = SETTINGS.difficulty === 'easy' ? 1.22 : (SETTINGS.difficulty === 'hard' ? 0.82 : 1);
        const progress = Math.min(1, elapsedTime / 180000);
        const minCooldown = 650;
        const maxCooldown = 1650;
        const cooldown = maxCooldown - (maxCooldown - minCooldown) * progress;
        // Without a fair position the spawn waits briefly and tries again.
        spawnCooldown = delayed ? 350 : (cooldown + Math.random() * 300) * difficultyScale;
      }
    }

    /**
     * Draw the entire scene. Handles parallax background, stars,
     * ground, pickups, enemies, bullets, player, HUD and overlays.
     */
    function recoilShear(frame, scale, kick) {
      return kick / Math.max(1, frame[5] * scale);
    }

    function frameMuzzle(frame, facing, kick) {
      if (!frame || frame.length !== 9) return null;
      const x = (frame[7] - frame[4]) * ACTOR_SCALE;
      const y = (frame[8] - frame[5]) * ACTOR_SCALE;
      return { x: (x + y * recoilShear(frame, ACTOR_SCALE, kick)) * facing, y };
    }

    function drawSprite(atlas, frame, x, y, facing = 1, scale = ACTOR_SCALE, kick = 0) {
      const image = atlases[atlas]?.image;
      if (!image || !Array.isArray(frame) || frame.length < 7) return false;
      const [sx, sy, w, h, ax, ay] = frame;
      if (![sx, sy, w, h, ax, ay].every(Number.isFinite) || sx < 0 || sy < 0 ||
          w <= 0 || h <= 0 || sx + w > image.naturalWidth || sy + h > image.naturalHeight) return false;
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(facing, 1);
      ctx.imageSmoothingEnabled = true;
      if (kick) ctx.transform(1, 0, recoilShear(frame, scale, kick), 1, 0, 0);
      ctx.drawImage(image, sx, sy, w, h, -ax * scale, -ay * scale, w * scale, h * scale);
      ctx.restore();
      return true;
    }

    function drawLegacy(tile, x, y, w, h, facing = 1) {
      if (!legacyReady || !Number.isInteger(tile)) return false;
      ctx.save();
      ctx.translate(x + (facing < 0 ? w : 0), y);
      ctx.scale(facing, 1);
      ctx.imageSmoothingEnabled = false;
      ctx.drawImage(legacySprites.image, tile % 7 * 32, Math.floor(tile / 7) * 32, 32, 32, 0, 0, w, h);
      ctx.restore();
      return true;
    }

    // Appended frames carry a glove anchor at indices 7–8 and an angle at 9.
    // The old nine-value frames keep their baked weapon and muzzle anchor.
    function weaponMount(frame, up, kick, firing = false) {
      if (frame?.length !== 10) return null;
      const key = player.weapon;
      const art = RARE_WEAPONS.includes(key) ? rareArt[key]?.frames[0] : weaponAtlas?.weapons?.[key]?.profile;
      const width = key === 'pistol' ? 16 : key === 'shotgun' ? 27 : 32;
      const height = art ? width * art[3] / art[2] : width * 0.48;
      const y = (frame[8] - frame[5]) * ACTOR_SCALE;
      const x = (frame[7] - frame[4]) * ACTOR_SCALE + y * recoilShear(frame, ACTOR_SCALE, kick);
      return { x, y, width, height, back: width * (key === 'pistol' ? 0.46 : 0.53), angle: up ? -Math.PI / 2 : firing ? 0 : frame[9] };
    }

    function drawCarriedWeapon(frame, kick) {
      const key = player.weapon;
      if (player.isClimbing || player.health <= 0 || gameState === 'start' || (player.hitFlashTimer > 0 && frame?.length !== 10)) return;
      const shot = playerShot?.key === key && playerShot.facing === player.facing &&
        elapsedTime - playerShot.at < SHOT_FEEDBACK[key].duration;
      const up = shot && playerShot.up;
      const mount = weaponMount(frame, up, kick, shot);
      if (mount) {
        ctx.save();
        ctx.translate(player.x + player.width / 2, player.y + player.height);
        ctx.scale(player.facing, 1);
        ctx.translate(mount.x, mount.y);
        ctx.rotate(mount.angle);
        if (!shot || !drawItemSprite(ctx, rareArt[key], 1, -mount.back, -mount.height * 0.58, mount.width, mount.height)) {
          const drawn = drawWeaponIcon(ctx, key, 'profile', -mount.back, -mount.height * 0.58, mount.width, mount.height);
          if (!drawn) {
            ctx.fillStyle = '#39485a';
            ctx.fillRect(-mount.back, -mount.height * 0.4, mount.width, mount.height * 0.4);
            ctx.fillRect(-2, -1, 4, mount.height * 0.35);
          }
        }
        ctx.restore();
        return;
      }
      // Older atlases still have the rare-weapon overlay during fire.
      if (!rareArt[key] || !shot) return;
      const center = player.x + player.width / 2;
      const y = player.y + player.height * 0.49;
      ctx.save();
      ctx.translate(center, y);
      if (up) ctx.rotate(-Math.PI / 2);
      else ctx.scale(player.facing, 1);
      const recoil = shot ? SHOT_FEEDBACK[key].recoil * (player.recoilTimer / SHOT_FEEDBACK[key].duration) : 0;
      drawItemSprite(ctx, rareArt[key], shot ? 1 : 0, (up ? 5 : -3) - recoil, -10, 32, 15);
      ctx.restore();
    }

    function playerSprite() {
      const get = (name, time, loop) => clipFrame('player', name, time, loop);
      const key = player.weapon;
      const speed = Math.abs(player.vx);
      const moving = speed > 0.1;
      const walking = speed <= MOVEMENT.walkSpeed + 0.05;
      const shotAge = playerShot ? elapsedTime - playerShot.at : Infinity;
      const shot = playerShot?.key === key && playerShot.facing === player.facing && shotAge < SHOT_FEEDBACK[key].duration;
      const shielding = shieldRaised && key === 'pistol' && player.onGround;
      const impactAge = elapsedTime - shieldImpact;
      let frame;
      if (gameState === 'start') frame = get('idle', performance.now(), true);
      else if (gameState === 'gameover' && endKind === 'dead') frame = get('down', performance.now() - playerDownAt);
      else if (player.hitFlashTimer > 0 && (!shielding || impactAge >= 180)) frame = get('hit', 180 - player.hitFlashTimer);
      else if (player.isClimbing) frame = get('climb', Math.abs(player.vy) > 0.1 ? player.animTime : 0, true);
      else if (shielding) {
        frame = player.isDucking ? get('shieldCrouched')
          : impactAge < 180 ? get('shieldBrace', impactAge) : get('shieldReady');
      } else if (!player.onGround) {
        const boostAge = elapsedTime - airJumpAt;
        const rising = player.vy < -1.7;
        const falling = player.vy > 1.7;
        frame = (boostAge < 200 && !falling ? get('jumpBoost', boostAge)
          : rising || elapsedTime - groundJumpAt < 95 ? get('jumpRise')
          : falling ? get('jumpFall') : get('jumpApex'))
          || get('jump', rising ? 0 : falling ? 200 : 100);
      } else if (player.reloading && !player.isDucking) {
        frame = get(key + 'Reload', WEAPONS[key].reloadTime - player.reloadTimer);
      } else if (shot) {
        if (playerShot.up && key === 'rifle' && !player.isDucking) frame = get('rifleUp', shotAge);
        else if (player.isDucking && key === 'rifle' && !playerShot.up) frame = get('rifleCrouchFire', shotAge);
        else if (player.isDucking) frame = get('crouchReady');
        else if (key === 'pistol') frame = get('pistolRecoil', shotAge) || get('pistolFire', shotAge);
        else if (key === 'rifle' && moving && !walking && !playerShot.up) frame = get('rifleRun', gaitDistance * 5, true);
        else frame = (key === 'rifle' || RARE_WEAPONS.includes(key)) ? get('rifleRecoil', shotAge) : get(key + 'Fire', shotAge);
      }
      if (!frame) {
        if (player.isDucking) {
          frame = moving ? get('crouchWalk', gaitDistance * 4.8, true)
            : (elapsedTime - crouchAt < 85 ? get('crouch') : get('crouchReady')) || get('crouch');
        } else if (elapsedTime - lastLanding < 132) {
          frame = get('land', elapsedTime - lastLanding);
        } else if (moving) {
          frame = (walking ? get('walk', gaitDistance * 5.2, true) : get('runExtended', gaitDistance * 5, true))
            || get('run', player.animTime, true);
        } else {
          frame = get(key === 'pistol' ? 'pistolReady' : 'rifleReady') || get(key + 'Fire') || get('idle', player.animTime, true);
        }
      }
      const recoil = player.recoilFacing === player.facing && !player.recoilUp
        ? SHOT_FEEDBACK[key].recoil * (player.recoilTimer / SHOT_FEEDBACK[key].duration) ** 2 : 0;
      return { frame, kick: shot && !player.hitFlashTimer && !player.isClimbing && gameState !== 'gameover' ? recoil : 0 };
    }

    // Expansion poses: the special clip while attacking (windup, trigger,
    // recovery), hurt while flinching, walk while moving, idle otherwise.
    function expansionPose(enemy) {
      const art = expansionArt[enemy.type];
      const sp = enemy.special;
      const facing = sp ? sp.dir : (enemy.dir || 1);
      if (sp) return { frame: specialFrame(enemy.type, sp.t)[0], facing };
      if (enemy.hitTimer > 0) return { frame: art.clips.hurt[0], facing };
      if (enemy.walking) {
        const walk = art.clips.walk;
        const cycle = walk.reduce((sum, f) => sum + f.ms, 0);
        let t = (enemy.animTime / (enemy.animVariance || 1)) % cycle;
        for (const f of walk) { if (t < f.ms) return { frame: f, facing }; t -= f.ms; }
      }
      return { frame: art.clips.idle[0], facing };
    }

    // Draw an expansion frame with its origin on the feet; mirroring flips
    // the anchor offsets with the sprite.
    function drawExpansionFrame(type, frame, footX, footY, facing) {
      const art = expansionArt[type];
      if (!art || !frame) return false;
      const [sx, sy, w, h] = frame.rect;
      const [ox, oy] = frame.origin;
      ctx.save();
      ctx.translate(footX, footY);
      ctx.scale(facing, 1);
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(art.image, sx, sy, w, h, -ox * art.scale, -oy * art.scale, w * art.scale, h * art.scale);
      ctx.restore();
      return true;
    }

    function enemySprite(enemy) {
      if (EXPANSION[enemy.type] && expansionArt[enemy.type]) return expansionPose(enemy);
      const get = (name, time, loop) => clipFrame('enemies', enemy.type + name, time, loop);
      const ranged = RANGED[enemy.type];
      const attacking = enemy.windupTimer > 0 || enemy.attackTimer > 0;
      const facing = attacking ? enemy.targetDir : enemy.dir;
      let frame;
      const attack = atlases.enemies?.clips?.[enemy.type + 'Attack'];
      const close = CLOSE_ATTACK[enemy.type];
      if (attack?.length) {
        const trigger = attack[0][6] + (enemy.type === 'ghost' ? 0 : attack[1][6]);
        const total = attack.reduce((sum, f) => sum + f[6], 0);
        if (enemy.windupTimer > 0) {
          const charge = clamp(1 - enemy.windupTimer / (ranged || close).windup, 0, 1);
          frame = get('Attack', charge * (trigger - 1));
        } else if (enemy.attackTimer > 0) {
          const progress = clamp(1 - enemy.attackTimer / (ranged ? 140 : close.strike), 0, 1);
          frame = get('Attack', trigger + progress * (total - trigger));
        } else if (enemy.recoverTimer > 0) frame = attack.at(-1);
      }
      if (!frame && enemy.hitTimer > 0) frame = get('Hit', 170 - enemy.hitTimer);
      frame ||= get('Move', enemy.animTime / (enemy.animVariance || 1), true);
      return { frame, facing: facing || 1 };
    }

    function enemyOrigin(enemy) {
      return enemy.type === 'ghost' ? enemy.y + enemy.height * 0.36 : enemy.y + enemy.height;
    }

    // Reflection gives identical edge samples at every repeat, including the planet
    // horizon and translucent trusses. Each panel overlaps its neighbour by one
    // pixel so fractional scroll positions never open a seam.
    // cropHeight limits a layer's height from its top (the ceiling truss);
    // other layers are never clipped, since a lifted layer starts above the canvas.
    function drawLayer(image, scroll, scale = 1, top = 0, cropHeight = Infinity) {
      const tileWidth = width * scale;
      const tileHeight = image.height * tileWidth / image.width;
      let tile = Math.floor(scroll / tileWidth);
      const clipBottom = Math.min(height, top + cropHeight);
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if (clipBottom < top + tileHeight) {
        ctx.beginPath();
        ctx.rect(0, 0, width, clipBottom);
        ctx.clip();
      }
      for (let x = tile * tileWidth - scroll; x < width; x += tileWidth, tile++) {
        const flip = tile % 2 !== 0;
        ctx.save();
        ctx.translate(x + (flip ? tileWidth + 1 : 0), top);
        if (flip) ctx.scale(-1, 1);
        ctx.drawImage(image, 0, 0, tileWidth + 1, tileHeight);
        ctx.restore();
      }
      ctx.restore();
    }

    // Station layers stay in screen space. Each scrolls with the zoomed deck
    // at its parallax rate and magnifies in proportion, so distant layers
    // barely change while the near truss tracks the foreground.
    function drawStation(view) {
      const screenX = view.x * CAMERA.zoom;
      const rise = (maxViewY - view.y) * CAMERA.zoom;
      const env = STAGES[stageIndex].env;
      if (env) {
        // Environment stages: one painted backdrop with slow parallax.
        const bg = envArt[env]?.background;
        if (bg) {
          const scale = 1 + (CAMERA.zoom - 1) * 0.15;
          const tileHeight = bg.height * width * scale / bg.width;
          const lift = Math.min(rise * 0.15, Math.max(0, tileHeight - height));
          drawLayer(bg, screenX * 0.15, scale, height - tileHeight + lift);
        } else drawStars(screenX);
        ctx.fillStyle = 'rgba(5,10,18,0.2)';
        ctx.fillRect(0, 0, width, height);
        return;
      }
      if (!station.distant) {
        if (bgLoaded) drawLayer(legacyBackground.image, screenX * 0.12);
        else drawStars(screenX);
      }
      for (const [name, speed] of STATION_LAYERS) {
        const image = station[name];
        if (!image) continue;
        const scale = 1 + (CAMERA.zoom - 1) * speed;
        const tileHeight = image.height * width * scale / image.width;
        if (name === 'near') {
          // The ceiling truss hangs from the top edge.
          drawLayer(image, screenX * speed, scale, 0, 100 * scale);
        } else {
          // Deck-anchored layers rise with the camera without exposing their top edge.
          const lift = Math.min(rise * speed, Math.max(0, tileHeight - height));
          drawLayer(image, screenX * speed, scale, height - tileHeight + lift);
        }
      }
      // The station stack sits behind the combat silhouettes. A small neutral
      // veil makes the deck-level silhouettes readable against the blue planet.
      ctx.fillStyle = 'rgba(5,10,18,0.17)';
      ctx.fillRect(0, 0, width, height);
    }

    // Used only when neither distant background can be loaded.
    function drawStars(screenX) {
      ctx.fillStyle = '#080f20';
      ctx.fillRect(0, 0, width, height);
      for (const star of stars) {
        const x = star.x - screenX * 0.12;
        if (x >= 0 && x < width) {
          ctx.fillStyle = `rgba(205,230,255,${star.alpha})`;
          ctx.fillRect(x, star.y, star.size, star.size);
        }
      }
    }

    function envSource(env, def) {
      const art = envArt[env];
      const rect = art?.rects[def.sprite];
      if (!art?.objects || !rect) return null;
      return { image: art.objects, sx: rect[0] + def.box[0], sy: rect[1] + def.box[1], sw: def.box[2], sh: def.box[3] };
    }

    function drawEnvImage(src, x, y, w, h, flip) {
      if (!flip) { ctx.drawImage(src.image, src.sx, src.sy, src.sw, src.sh, x, y, w, h); return; }
      ctx.save();
      ctx.translate(x + w, y);
      ctx.scale(-1, 1);
      ctx.drawImage(src.image, src.sx, src.sy, src.sw, src.sh, 0, 0, w, h);
      ctx.restore();
    }

    // A deck or ledge: the sprite's body rows fill the solid's height and
    // tiles repeat along its width, clipped exactly at the solid's ends.
    // Trim above and below the body draws outside the solid and is not solid.
    function drawEnvBand(env, def, ob, view) {
      const src = envSource(env, def);
      if (!src) return false;
      const [top, bottom] = def.body;
      const scale = ob.height / (bottom - top);
      const tileW = src.sw * scale;
      const drawTop = ob.y - top * scale;
      const first = Math.max(0, Math.floor((view.x - WORLD_OVERSCAN - ob.x) / tileW));
      const last = Math.min(ob.x + ob.width, view.x + viewWidth + WORLD_OVERSCAN);
      ctx.save();
      ctx.beginPath();
      ctx.rect(ob.x, drawTop - 1, ob.width, src.sh * scale + 2);
      ctx.clip();
      for (let i = first, x = ob.x + first * tileW; x < last; i++, x += tileW) {
        drawEnvImage(src, x, drawTop, tileW + 0.5, src.sh * scale, i % 2 === 1);
      }
      ctx.restore();
      return true;
    }

    function drawEnvTerrain(view, env) {
      const art = ENV_ART[env];
      const deckDepth = worldHeight - groundY;
      const floor = { x: 0, y: groundY, width: worldWidth, height: deckDepth };
      ctx.fillStyle = art.tint;
      ctx.fillRect(view.x - WORLD_OVERSCAN, groundY, viewWidth + WORLD_OVERSCAN * 2, deckDepth + WORLD_OVERSCAN);
      drawEnvBand(env, art.deck, floor, view);
      // Walls and blocks (stone ledges, cabinet stacks) tile the wall art.
      for (const ob of layout.solids) {
        if ((ob.role !== 'wall' && ob.role !== 'block') || !onScreen(view, ob.x, ob.y, ob.width, ob.height)) continue;
        // A long block (a tunnel's roof walkway) reads as a deck, not a stack of tiles.
        if (ob.role === 'block' && ob.width > ob.height * 3) { drawEnvBand(env, art.deck, ob, view); continue; }
        const src = envSource(env, art.wall);
        if (!src) continue;
        const tileH = src.sh * ob.width / src.sw;
        ctx.save();
        ctx.beginPath();
        ctx.rect(ob.x, ob.y, ob.width, ob.height);
        ctx.clip();
        for (let y = ob.y + ob.height - tileH, i = 0; y > ob.y - tileH; y -= tileH, i++) drawEnvImage(src, ob.x, y, ob.width, tileH + 0.5, i % 2 === 1);
        ctx.restore();
      }
      // Ladder rails map onto the ladder's width; rungs repeat to its ends.
      const ladderSrc = envSource(env, art.ladder);
      for (const ladder of ladders) {
        const top = ladder.top - 12;
        if (!onScreen(view, ladder.x, top, ladder.width, ladder.bottom - top)) continue;
        if (!ladderSrc) continue;
        const [r0, r1] = art.ladder.rails;
        const scale = ladder.width / (r1 - r0);
        const w = ladderSrc.sw * scale;
        const tileH = ladderSrc.sh * scale;
        ctx.save();
        ctx.beginPath();
        ctx.rect(ladder.x - r0 * scale, top, w, ladder.bottom - top);
        ctx.clip();
        for (let y = top; y < ladder.bottom; y += tileH - 2) drawEnvImage(ladderSrc, ladder.x - r0 * scale, y, w, tileH, false);
        ctx.restore();
      }
      for (const ob of layout.solids) {
        if (ob.role === 'wall' || ob.role === 'block' || ob.type === 'deck' || !onScreen(view, ob.x, ob.y, ob.width, ob.height, 24)) continue;
        if (ob.role === 'cover') {
          const def = art.cover[ob.type] || art.cover.crate;
          const src = envSource(env, def);
          if (!src) continue;
          const scaleY = ob.height / (src.sh - def.surface);
          drawEnvImage(src, ob.x, ob.y - def.surface * scaleY, ob.width, src.sh * scaleY, false);
        } else {
          drawEnvBand(env, ob.type === 'slab' || ob.role === 'ceiling' ? art.deck : art.catwalk, ob, view);
        }
      }
      // Floor props are dimmed so they read as scenery, not cover.
      for (const d of decorations) {
        if (!onScreen(view, d.x, d.y, d.w, d.h)) continue;
        const src = envSource(env, d.decor);
        if (!src) continue;
        ctx.globalAlpha = d.floor ? (d.dim ? 0.55 : 0.72) : 0.9;
        drawEnvImage(src, d.x, d.y, d.w, d.h, d.flip);
        ctx.globalAlpha = 1;
      }
    }

    // An authored exit: the shuttle's hatch, lit once it will open.
    function drawShuttleHatch(view) {
      const { x0, x1, y } = layout.exit;
      const top = y - 64;
      if (!onScreen(view, x0 - 40, top - 30, x1 - x0 + 80, 94)) return;
      const open = !story || storyExitOpen();
      const pulse = 0.55 + Math.sin(performance.now() / 260) * (effectsReduced() ? 0 : 0.15);
      // Hull, then the hatch frame.
      ctx.fillStyle = '#1b2533';
      ctx.fillRect(x0 - 26, top - 22, x1 - x0 + 52, 86);
      ctx.fillStyle = '#2c3a4d';
      ctx.fillRect(x0 - 26, top - 22, x1 - x0 + 52, 6);
      ctx.fillStyle = open ? `rgba(244,195,123,${0.32 * pulse + 0.1})` : 'rgba(255,159,134,0.18)';
      ctx.fillRect(x0, top, x1 - x0, 64);
      ctx.fillStyle = '#3a4656';
      ctx.fillRect(x0 - 4, top - 4, 4, 68); ctx.fillRect(x1, top - 4, 4, 68); ctx.fillRect(x0 - 4, top - 4, x1 - x0 + 8, 4);
      ctx.font = font(700, 9, 'display');
      ctx.textAlign = 'center';
      ctx.fillStyle = open ? '#ffe3b8' : '#ff9f86';
      ctx.fillText(open ? layout.exit.label || 'EXIT' : 'SEALED', (x0 + x1) / 2, top - 9);
      ctx.textAlign = 'left';
    }

    // Authored rooms: a back wall over the parallax (open where a room has
    // glass), panel seams and bulkhead posts, then each room's shade, so the
    // interior reads as enclosed while actors stay bright on top.
    // Outdoor rooms (style 'open': the jungle basin, a CyberCity street)
    // keep the parallax behind them and draw only their shade.
    const ROOM_WALL = {
      hangar: '#0c1522', deck: '#101925', duct: '#080d14', hold: '#0d1520', bay: '#0b1420', quarters: '#111924', gantry: '#0e1520', console: '#0d131d',
      annex: '#0b1610', relay: '#0a1513', alley: '#0c0b18', tunnel: '#07070e', impound: '#0d0f1d', berth: '#0b0e19',
      temple: '#1a1209', gallery: '#1c140a', archive: '#140e07', crypt: '#0e0a05', dig: '#0f0b06'
    };
    // Foreground struts take the room's material: sandstone in the temple.
    const ROOM_FG = { temple: '#3a2914', gallery: '#3d2b15', archive: '#33240f', crypt: '#2a1d0e', dig: '#2a1d0e' };
    function drawInteriors(view) {
      for (const room of layout.rooms) {
        const w = room.x1 - room.x0, h = room.y1 - room.y0;
        if (!onScreen(view, room.x0, room.y0, w, h)) continue;
        if (room.style === 'open') {
          for (const [sx, sy, sw, sh, a] of room.shade || []) { ctx.fillStyle = `rgba(3,6,11,${a})`; ctx.fillRect(sx, sy, sw, sh); }
          continue;
        }
        const glass = room.glass || [];
        ctx.save();
        // Cut the glass out of the back wall so space shows through.
        ctx.beginPath();
        ctx.rect(room.x0, room.y0, w, h);
        for (const [gx, gy, gw, gh] of glass) ctx.rect(gx + gw, gy, -gw, gh);
        ctx.clip('evenodd');
        ctx.fillStyle = ROOM_WALL[room.style] || ROOM_WALL.deck;
        ctx.globalAlpha = 0.93;
        ctx.fillRect(room.x0, room.y0, w, h);
        ctx.globalAlpha = 1;
        // Panel seams every 96 units and a darker skirting above the floor.
        ctx.fillStyle = 'rgba(150,180,205,0.06)';
        for (let x = Math.ceil(room.x0 / 96) * 96; x < room.x1; x += 96) ctx.fillRect(x, room.y0, 1.2, h);
        ctx.fillStyle = 'rgba(0,0,0,0.25)';
        ctx.fillRect(room.x0, room.floor - 18, w, 18);
        ctx.restore();
        // Glass: a faint tint, a frame and mullions.
        for (const [gx, gy, gw, gh] of glass) {
          ctx.fillStyle = 'rgba(138,221,223,0.05)';
          ctx.fillRect(gx, gy, gw, gh);
          ctx.strokeStyle = '#2b394b';
          ctx.lineWidth = 3;
          ctx.strokeRect(gx, gy, gw, gh);
          ctx.fillStyle = '#2b394b';
          for (let mx = gx + 120; mx < gx + gw - 20; mx += 120) ctx.fillRect(mx - 1.5, gy, 3, gh);
          ctx.fillStyle = 'rgba(220,240,255,0.05)';
          ctx.beginPath(); ctx.moveTo(gx + 20, gy + gh); ctx.lineTo(gx + 60, gy); ctx.lineTo(gx + 80, gy); ctx.lineTo(gx + 40, gy + gh); ctx.fill();
        }
        // Shade: darker interiors (the crawlway, the plenum).
        for (const [sx, sy, sw, sh, a] of room.shade || []) {
          ctx.fillStyle = `rgba(3,6,11,${a})`;
          ctx.fillRect(sx, sy, sw, sh);
        }
      }
    }

    // ---- Room decor (missions.js `decor`): authored set dressing in depth
    // layers, the same on every retry. Entries:
    //   [layer, sprite, x, y, h, opts?]   a set piece; x is its left edge, y
    //                                     its base (opts.hang: its top), h its height;
    //                                     the width follows the art unless opts.w
    //                                     (opts.tile repeats it along w)
    //   ['glow', x, y, r, colour, opts?]  a soft light pool (opts.flicker, opts.pulse ms)
    //   ['trace', [[x, y], ...], opts?]   a power run: a dark conduit with a slow
    //                                     pulse travelling toward its last point
    //   ['wet', x, y0, y1, w]             condensation sheen down a bulkhead
    //   ['cue', x, y, opts]               a route cue lamp: a small steady lamp by a way
    //                                     on, unlit until it is usable (see cueLit)
    // Route cues (a 'cue' lamp, or a trace with a state option) follow the
    // story, so each confusing transition gets one clear pointer to the next
    // action and nothing more:
    //   open: connector  lit once that way on is usable (its story door open,
    //                    its encounter lock released for this step)
    //   step: id         lit from that step on
    //   lead: anchor     a trace whose pulse runs toward its end (the anchor)
    //                    until the anchor is done; then it holds steady, powered
    //   powered: anchor  a trace that stays dark until the anchor is done, then
    //                    carries its pulse toward its end
    //   quiet            an optional route: smaller and dimmer, found by looking
    // Layers, back to front:
    //   far, mid, near  parallax set pieces behind the room (rates 0.25,
    //                   0.55, 0.8 unless opts.p), clipped to the room's span;
    //                   far defaults to the 'haze' tone, near to 'shade'
    //   back            on the back wall, 'dim' by default: never brighter than the lane
    //   lit             a landmark at full brightness behind the actors (a console, a gate)
    //   front           in front of the actors; fades while it covers the
    //                   player or a live enemy
    // opts: tone ('lit'|'dim'|'shade'|'haze'), alpha, flip, p.
    const DECOR_RATE = { far: 0.25, mid: 0.55, near: 0.8 };
    const DECOR_TONE = { far: 'haze', mid: 'dim', near: 'shade', back: 'dim', lit: 'lit', front: 'shade' };
    function decorSource(name) {
      const [setKey, sprite] = name.split(':');
      if (setKey === 'kit') {
        const env = STAGES[stageIndex].env;
        const art = env && envArt[env];
        const rect = art?.objects && art.rects[sprite];
        return rect ? { image: art.objects, rect, cache: (art.tones ||= {}) } : null;
      }
      const id = setKey === 'field' ? STAGES[stageIndex].id + '-field-details' : SET_ALIAS[setKey];
      const set = artSets[id];
      const rect = set?.rects[sprite];
      return rect ? { image: set.image, rect, cache: set.tones } : null;
    }
    // The drawn box of a piece, with its parallax offset for this view.
    function decorBox(d, view) {
      const [layer, name, x, y, h, opts = {}] = d;
      const src = decorSource(name);
      if (!src) return null;
      const w = opts.w ?? h * src.rect[2] / src.rect[3];
      let dx = x, dy = opts.hang ? y : y - h;
      const p = opts.p ?? DECOR_RATE[layer];
      if (p !== undefined) {
        // At p, a piece sits at its authored spot with the view centred on it.
        const cx = view.x + viewWidth / 2, cy = view.y + viewHeight / 2;
        dx += (cx - (x + w / 2)) * (1 - p);
        dy += (cy - (y - h / 2)) * (1 - p) * 0.3;
      }
      return { src, x: dx, y: dy, w, h, opts, layer };
    }
    function drawDecorPiece(b, alpha = 1) {
      const tone = b.opts.tone || DECOR_TONE[b.layer];
      const toned = toneImage(b.src.image, b.src.cache, tone, STAGE_HAZE[STAGES[stageIndex].id], b.src.rect);
      const image = toned || b.src.image;
      const [sx, sy, sw, sh] = toned ? [0, 0, b.src.rect[2], b.src.rect[3]] : b.src.rect;
      ctx.globalAlpha = alpha * (b.opts.alpha ?? 1);
      const tileW = b.opts.tile ? b.h * sw / sh : b.w;
      for (let tx = b.x, i = 0; tx < b.x + b.w - 0.5; tx += tileW, i++) {
        const span = Math.min(tileW, b.x + b.w - tx);
        const flip = Boolean(b.opts.flip) !== (b.opts.tile && i % 2 === 1);
        ctx.save();
        ctx.translate(flip ? tx + span : tx, b.y);
        if (flip) ctx.scale(-1, 1);
        ctx.drawImage(image, sx, sy, sw * span / tileW, sh, 0, 0, span + 0.5, b.h);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }
    // Parallax pieces, behind the rooms' back walls (they show in open rooms
    // and through glass). Each stays inside its own room's span.
    function drawDecorDepth(view) {
      for (const room of layout.rooms) {
        if (!room.decor) continue;
        let clipped = false;
        for (const d of room.decor) {
          if (!(d[0] in DECOR_RATE)) continue;
          const b = decorBox(d, view);
          if (!b || !onScreen(view, b.x, b.y, b.w, b.h)) continue;
          if (!clipped) {
            ctx.save();
            ctx.beginPath();
            // Open rooms reach the sky; enclosed ones keep to their walls.
            const top = room.style === 'open' ? view.y - WORLD_OVERSCAN : room.y0;
            ctx.rect(room.x0, top, room.x1 - room.x0, room.floor - top + 2);
            ctx.clip();
            clipped = true;
          }
          drawDecorPiece(b);
        }
        if (clipped) ctx.restore();
      }
    }
    // Glow sprites, one per colour (a radial falloff drawn once).
    const glowCache = {};
    function glowSprite(color) {
      if (glowCache[color]) return glowCache[color];
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const x = c.getContext('2d');
      const g = x.createRadialGradient(32, 32, 0, 32, 32, 32);
      g.addColorStop(0, color);
      g.addColorStop(0.35, color.replace(/[\d.]+\)$/, m => `${parseFloat(m) * 0.45})`));
      g.addColorStop(1, 'rgba(0,0,0,0)');
      x.fillStyle = g;
      x.fillRect(0, 0, 64, 64);
      return (glowCache[color] = c);
    }
    function drawGlow(x, y, r, color, opts, now, still) {
      let k = 1;
      if (!still && opts.flicker) k = 0.82 + 0.18 * Math.sin(now / 97 + x) * Math.sin(now / 263 + y);
      if (!still && opts.pulse) k *= 0.7 + 0.3 * Math.sin(now / opts.pulse * Math.PI * 2 + x * 0.01);
      ctx.globalAlpha = k * (opts.alpha ?? 1);
      ctx.drawImage(glowSprite(color), x - r, y - r, r * 2, r * 2);
    }
    const traceBoxes = new WeakMap();
    function traceBox(points) {
      if (!traceBoxes.has(points)) {
        const xs = points.map(p => p[0]), ys = points.map(p => p[1]);
        traceBoxes.set(points, { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
      }
      return traceBoxes.get(points);
    }
    // A power run: a dark conduit along its points, a lighter seam, and one
    // slow pulse heading for the end (still under reduced motion: evenly
    // spaced lit taps instead).
    function drawTrace(points, opts, now, still) {
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.strokeStyle = opts.color || '#1a2229';
      ctx.lineWidth = opts.width || 4;
      ctx.beginPath();
      points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.stroke();
      ctx.strokeStyle = 'rgba(150,180,170,0.22)';
      ctx.lineWidth = 1;
      ctx.stroke();
      const lengths = points.slice(1).map(([x, y], i) => Math.hypot(x - points[i][0], y - points[i][1]));
      const total = lengths.reduce((a, b) => a + b, 0);
      const at = s => { for (let i = 0; i < lengths.length; i++) { if (s <= lengths[i]) { const f = s / lengths[i]; return [points[i][0] + (points[i + 1][0] - points[i][0]) * f, points[i][1] + (points[i + 1][1] - points[i][1]) * f]; } s -= lengths[i]; } return points.at(-1); };
      const lamp = opts.lamp || 'rgba(140,240,190,0.9)';
      ctx.globalCompositeOperation = 'lighter';
      // Route state: dark until usable or powered; a lead holds steady once its anchor is done.
      const hasState = opts.open || opts.step || opts.powered || opts.lead;
      if (hasState && !cueLit(opts)) { ctx.restore(); return; }
      if (opts.lead && story?.done.has(opts.lead)) still = true;
      const tap = opts.quiet ? 0.32 : 0.5, pulse = opts.quiet ? 0.5 : 0.85;
      if (still) {
        for (let s = 40; s < total; s += 120) { const [x, y] = at(s); drawGlow(x, y, 7, lamp, { alpha: tap }, now, true); }
      } else {
        const speed = opts.speed || 0.06;
        for (let s = (now * speed) % 260; s < total; s += 260) { const [x, y] = at(s); drawGlow(x, y, 10, lamp, { alpha: pulse }, now, true); }
      }
      ctx.restore();
    }
    // Route cue state (see the record formats above). Outside the campaign
    // story every cue reads as usable.
    function connectorOpen(id) {
      if (!story) return true;
      if (story.closedDoors.some(d => d.connector === id) || story.locks.some(l => l.id === id)) return false;
      const conn = layout.connectors?.find(c => c.id === id);
      const stepId = story.data.steps[story.step]?.id;
      if (conn?.lock && conn.lock.steps.includes(stepId)) {
        const ls = encounterState[`lock:${conn.lock.room}:${stepId}`];
        // In the room whose encounter will seal it, before that encounter has released: not yet.
        const here = roomAt(player.x + player.width / 2, player.y + player.height)?.id === conn.lock.room;
        if (here && (!ls || ls.state !== 'done')) return (layout.rooms.find(r => r.id === conn.lock.room)?.encounters || []).every(e => !e.steps.includes(stepId));
      }
      return true;
    }
    function stepReached(id) {
      if (!story) return true;
      const i = story.data.steps.findIndex(st => st.id === id);
      return i >= 0 && story.step >= i;
    }
    function cueLit(opts) {
      if (opts.open && !connectorOpen(opts.open)) return false;
      if (opts.step && !stepReached(opts.step)) return false;
      if (opts.powered && story && !story.done.has(opts.powered)) return false;
      return true;
    }
    // When each cue came on (performance time), for its one brightening.
    const cueOnAt = new WeakMap();
    const CUE_AMBER = 'rgba(255,184,92,0.9)';
    function drawCue(x, y, opts, now, still) {
      const lit = cueLit(opts);
      const quiet = Boolean(opts.quiet);
      if (lit && !cueOnAt.has(opts)) cueOnAt.set(opts, now);
      if (!lit) cueOnAt.delete(opts);
      // The housing: a small dark bracket with its lens, so the lamp reads as a fixture, not a pickup.
      const s = quiet ? 0.8 : 1;
      ctx.fillStyle = '#151a1f';
      ctx.fillRect(x - 6 * s, y - 4 * s, 12 * s, 8 * s);
      ctx.fillStyle = lit ? (opts.color || '#ffcf86') : '#3a2f22';
      ctx.fillRect(x - 3 * s, y - 2 * s, 6 * s, 4 * s);
      if (!lit) return;
      // Steady (never flickering, unlike the set dressing's lamps); one easing up as it comes on.
      const age = now - cueOnAt.get(opts);
      const rise = still ? 1 : Math.min(1, age / 600);
      const flare = still ? 0 : Math.max(0, 1 - Math.abs(age - 450) / 450) * 0.35;
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      drawGlow(x, y, (quiet ? 18 : 30) * (1 + flare * 0.4), opts.glow || CUE_AMBER, { alpha: (quiet ? 0.42 : 0.8) * rise + flare }, now, true);
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // Back-wall pieces, landmarks, power runs, sheen and lights: after the
    // back walls, before the floors, ledges and actors.
    function drawDecorWall(view) {
      const now = performance.now();
      const still = effectsReduced();
      for (const room of layout.rooms) {
        if (!room.decor) continue;
        for (const d of room.decor) {
          const layer = d[0];
          if (layer === 'back' || layer === 'lit') {
            const b = decorBox(d, view);
            if (b && onScreen(view, b.x, b.y, b.w, b.h)) drawDecorPiece(b);
          } else if (layer === 'trace') {
            const box = traceBox(d[1]);
            if (onScreen(view, box.x, box.y, box.w, box.h, 12)) drawTrace(d[1], d[2] || {}, now, still);
          } else if (layer === 'cue') {
            const [, x, y, opts = {}] = d;
            if (onScreen(view, x - 32, y - 32, 64, 64)) drawCue(x, y, opts, now, still);
          } else if (layer === 'wet') {
            const [, x, y0, y1, w] = d;
            if (!onScreen(view, x, y0, w, y1 - y0)) continue;
            const g = ctx.createLinearGradient(0, y0, 0, y1);
            g.addColorStop(0, 'rgba(150,190,220,0)');
            g.addColorStop(0.5, 'rgba(150,190,220,0.07)');
            g.addColorStop(1, 'rgba(150,190,220,0.13)');
            ctx.fillStyle = g;
            for (let sx = x; sx < x + w; sx += 9) ctx.fillRect(sx + ((sx * 7) % 5), y0 + ((sx * 13) % 23), 1.4, y1 - y0 - ((sx * 13) % 23));
          }
        }
      }
      // Lights last, added over the wall art.
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      for (const room of layout.rooms) {
        for (const d of room.decor || []) {
          if (d[0] !== 'glow') continue;
          const [, x, y, r, color, opts = {}] = d;
          if (onScreen(view, x - r, y - r, r * 2, r * 2)) drawGlow(x, y, r, color, opts, now, still);
        }
      }
      ctx.restore();
      ctx.globalAlpha = 1;
    }

    // Foreground occluders ease toward a see-through alpha while they cover
    // the player or a live enemy, and back when clear; reduced motion cuts.
    const occluderFade = new Map();
    function occluderAlpha(key, covers, full) {
      const now = performance.now();
      const dt = Math.min(100, now - (occluderFade.get('__t') ?? now));
      const target = covers ? 0.28 : full;
      const prev = occluderFade.get(key) ?? target;
      const next = effectsReduced() ? target : prev + (target - prev) * (1 - Math.exp(-dt / 90));
      occluderFade.set(key, next);
      return next;
    }
    const GRASS_REVEAL_RANGE = 190;
    const GRASS_REVEAL_MS = 430;

    function dinosaurLurks(e, dx, dy) {
      if (!e.ambusher || e.ambushSpent || !e.onGround || e.special || Math.abs(dy) > 36) return false;
      if (e.hitTimer > 0 || dx <= 218 || (e.ambushUntil != null && elapsedTime >= e.ambushUntil)) {
        e.ambushSpent = true;
        if (e.ambushUntil != null) e.shootTimer = Math.min(e.shootTimer, 140);
        return false;
      }
      if (e.ambushUntil == null) {
        const cover = dx < 410 && obstacles.some(o => o.role === 'cover' &&
          Math.abs(o.x + o.width / 2 - (e.x + e.width / 2)) < 112 && Math.abs(o.y + o.height - (e.y + e.height)) < 8);
        if (!e.grassHidden && !cover) return false;
        e.ambushUntil = elapsedTime + 1800;
      }
      return true;
    }

    function updateGrassReveal(enemy) {
      if (!artSets['jungle-field-details']?.rects.grass || enemy.grassRevealed) {
        enemy.grassHidden = false;
        return;
      }
      const beds = layout.grassBeds ??= (layout.rooms || []).flatMap(room =>
        (room.decor || []).filter(entry => entry[5]?.grass));
      const x = enemy.x + enemy.width / 2;
      const feet = enemy.y + enemy.height;
      const bed = beds.find(([, , left, base, , opts]) => x > left + 14 && x < left + opts.w - 14 &&
        Math.abs(feet - (base - 12)) < 18);
      enemy.inTallGrass = Boolean(bed);
      const gap = Math.hypot(x - player.x - player.width / 2, feet - player.y - player.height);
      const disturbed = enemy.special || enemy.hitTimer > 0;
      if (bed && gap > GRASS_REVEAL_RANGE && !disturbed && !effectsReduced()) {
        enemy.grassHidden = true;
        enemy.grassBed = bed;
        return;
      }
      if (!enemy.grassHidden && (!bed || (gap > GRASS_REVEAL_RANGE && !disturbed))) return;
      enemy.grassHidden = false;
      enemy.grassRevealed = true;
      enemy.grassBed = bed || enemy.grassBed;
      enemy.grassRevealAt = elapsedTime;
      // The grass parts before the normal attack windup can start.
      if (!enemy.special) {
        enemy.spawnGrace = Math.max(enemy.spawnGrace || 0, GRASS_REVEAL_MS);
        if (inCameraView(enemy)) playEnemyCue(enemy, 'Warn');
      }
    }

    function occluderCovers(box, grass = false) {
      const body = { x: player.x - 6, y: player.y - 6, width: player.width + 12, height: player.height + 12 };
      if (rectIntersect(body, box)) return true;
      return enemies.some(e => e.health > 0 && (!grass || !e.grassHidden) && rectIntersect({ x: e.x - 4, y: e.y - 4, width: e.width + 8, height: e.height + 8 }, box));
    }

    // Foreground struts and pipes in front of the actors. Where one covers
    // the player or a live enemy it fades, so their silhouettes always read.
    function drawForeground(view) {
      for (const room of layout.rooms) {
        for (const d of room.decor || []) {
          if (d[0] !== 'front') continue;
          const grass = Boolean(d[5]?.grass);
          const reveal = grass && enemies.find(enemy => enemy.grassBed === d && elapsedTime - enemy.grassRevealAt < 560);
          let b = reveal ? decorBox([d[0], 'field:grass-parted', ...d.slice(2)], view) : null;
          b ??= decorBox(d, view);
          if (!b) {
            // Art missing: a framing column keeps its place as a plain strut.
            const [, , x, y, h, o = {}] = d;
            if (o.strut && onScreen(view, x, o.hang ? y : y - h, o.strut, h)) {
              const box = { x, y: o.hang ? y : y - h, width: o.strut, height: h };
              drawStrut(room, box.x, box.y, box.width, box.height, occluderAlpha(d, occluderCovers(box), 0.92));
            }
            continue;
          }
          if (!onScreen(view, b.x, b.y, b.w, b.h)) continue;
          const a = occluderAlpha(d, occluderCovers({ x: b.x, y: b.y, width: b.w, height: b.h }, grass), 1);
          if (reveal && !effectsReduced()) {
            const age = elapsedTime - reveal.grassRevealAt;
            b.x += Math.sin(age / 23) * 3 * (1 - age / 560);
          }
          drawDecorPiece(b, a);
        }
        for (const entry of room.foreground || []) {
          const [fx, fy, fw, fh, sprite] = entry;
          if (!onScreen(view, fx, fy, fw, fh)) continue;
          const covers = occluderCovers({ x: fx, y: fy, width: fw, height: fh });
          // A named sprite from the stage's objects atlas (hanging vines,
          // cables); without it, a plain strut.
          const env = STAGES[stageIndex].env;
          const src = sprite && env && envArt[env]?.objects ? envSource(env, { sprite, box: [0, 0, envArt[env].rects[sprite]?.[2] || 1, envArt[env].rects[sprite]?.[3] || 1] }) : null;
          if (src) {
            ctx.globalAlpha = occluderAlpha(entry, covers, 0.95);
            drawEnvImage(src, fx, fy, fw, fh, false);
            ctx.globalAlpha = 1;
            continue;
          }
          drawStrut(room, fx, fy, fw, fh, occluderAlpha(entry, covers, 0.92));
        }
      }
      occluderFade.set('__t', performance.now());
    }
    // A plain foreground strut (no art): the room's material, lit edge left.
    function drawStrut(room, fx, fy, fw, fh, alpha) {
      ctx.globalAlpha = alpha;
      ctx.fillStyle = ROOM_FG[room.style] || '#16202c';
      ctx.fillRect(fx, fy, fw, fh);
      ctx.fillStyle = 'rgba(150,180,205,0.22)';
      ctx.fillRect(fx, fy, 1.2, fh);
      ctx.fillStyle = 'rgba(0,0,0,0.35)';
      ctx.fillRect(fx + fw - 2, fy, 2, fh);
      ctx.globalAlpha = 1;
    }

    // The stage exit: a lit gate at the right end of the final upper deck.
    function drawExitGate(view) {
      if (layout.arena) return;   // a FIREFIGHT arena has no exit
      if (layout.exit?.style === 'hatch') { drawShuttleHatch(view); return; }
      // A lit gate: at the right end of the final upper deck, or an
      // authored exit's span (the hauler's ramp, the courier berth).
      const x = layout.exit ? layout.exit.x0 : worldWidth - EXIT_WIDTH;
      const x1 = layout.exit ? layout.exit.x1 : worldWidth;
      const w = x1 - x;
      const top = (layout.exit ? layout.exit.y : layout.goal.y) - 58;
      if (!onScreen(view, x, top, w, 58)) return;
      const pulse = 0.55 + Math.sin(performance.now() / 260) * 0.15;
      const glow = ctx.createLinearGradient(x, 0, x1, 0);
      glow.addColorStop(0, 'rgba(244,195,123,0)');
      glow.addColorStop(1, `rgba(244,195,123,${0.38 * pulse})`);
      ctx.fillStyle = glow;
      ctx.fillRect(x, top, w, 58);
      ctx.fillStyle = '#2a2f3a';
      ctx.fillRect(x, top - 4, 4, 62);
      ctx.fillRect(x1 - 6, top - 4, 6, 62);
      ctx.fillRect(x, top - 6, w, 5);
      ctx.fillStyle = `rgba(255,227,184,${0.75 + pulse * 0.25})`;
      ctx.font = font(700, 9, 'display');
      ctx.textAlign = 'center';
      const sealed = story && !storyExitOpen();
      if (sealed) ctx.fillStyle = '#ff9f86';
      ctx.fillText(sealed ? 'SEALED' : (layout.exit?.label || (playMode === 'campaign' && stageIndex + 1 === STAGES.length ? 'EXTRACT' : 'EXIT')), x + w / 2, top - 9);
      ctx.textAlign = 'left';
    }

    function drawTerrainTile(type, x, y, w, h, flip = false) {
      if (!station.terrain) return false;
      ctx.save();
      ctx.imageSmoothingEnabled = true;
      if (flip) {
        ctx.translate(x + w, y);
        ctx.scale(-1, 1);
        x = y = 0;
      }
      ctx.drawImage(station.terrain, ...TERRAIN[type], x, y, w, h);
      ctx.restore();
      return true;
    }

    // Rectangle test against the drawn view, expanded by margin, for culling.
    function onScreen(view, x, y, w, h, margin = 0) {
      margin += WORLD_OVERSCAN;
      return x + w >= view.x - margin && x <= view.x + viewWidth + margin &&
        y + h >= view.y - margin && y <= view.y + viewHeight + margin;
    }

    // Tile a terrain texture along a long solid so it never stretches.
    function drawTiled(type, x, y, w, h, tileWidth) {
      for (let tx = x, tile = 0; tx < x + w; tx += tileWidth, tile++) {
        const span = Math.min(tileWidth, x + w - tx) + 0.5;
        drawTerrainTile(type, tx, y, span, h, tile % 2 !== 0);
      }
    }

    // Bulkheads reuse the deck plating turned on end.
    function drawWall(ob) {
      if (!station.terrain) return;
      const [sx, sy, sw, sh] = TERRAIN.deckBody;
      ctx.save();
      ctx.beginPath();
      ctx.rect(ob.x, ob.y, ob.width, ob.height);
      ctx.clip();
      ctx.translate(ob.x + ob.width, ob.y);
      ctx.rotate(Math.PI / 2);
      for (let ty = 0; ty < ob.height; ty += 96) {
        ctx.drawImage(station.terrain, sx, sy, sw, sh, ty, 0, 96.5, ob.width);
      }
      ctx.restore();
    }

    function arenaFrame(name, x, y, w, h) {
      const rect = customArenaMap()?.frames[name];
      const atlas = arenaArt[ffMapId]?.images.atlas;
      if (!rect || !atlas) return false;
      ctx.drawImage(atlas, ...rect, x, y, w, h);
      return true;
    }

    function arenaProp(name, footX, footY, h) {
      const frame = customArenaMap().frames[name];
      if (!frame) return false;
      const w = h * frame[2] / frame[3];
      return arenaFrame(name, footX - w / 2, footY - h, w, h);
    }

    function arenaStrip(name, x, y, w, h, tile = 112) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(x, y, w, h);
      ctx.clip();
      for (let dx = 0; dx < w; dx += tile) arenaFrame(name, x + dx, y, tile + 0.6, h);
      ctx.restore();
    }

    function drawArenaDoors(room) {
      const frames = customArenaMap().frames;
      for (const door of ff.doors) {
        const { x, y, h, open, frame, leaves } = door;
        if (x < room.x0 || x >= room.x1) continue;
        const rect = frames[frame];
        const w = h * rect[2] / rect[3];
        ctx.save();
        ctx.beginPath();
        ctx.rect(x - w * 0.4, y - h * 0.87, w * 0.8, h * 0.84);
        ctx.clip();
        if (leaves.length === 1) arenaProp(leaves[0], x, y - h * (0.04 + open * 0.84), h * 0.83);
        else {
          const offset = w * (0.19 + open * 0.47);
          arenaProp(leaves[0], x - offset, y - 4, h * 0.84);
          arenaProp(leaves[1], x + offset, y - 4, h * 0.84);
        }
        ctx.restore();
        arenaProp(frame, x, y, h);
      }
    }

    function drawArenaBackdrop(view) {
      const map = customArenaMap();
      const images = arenaArt[ffMapId]?.images || {};
      const still = effectsReduced();
      const now = elapsedTime * 0.001;
      for (const [i, room] of layout.rooms.entries()) {
        const { x0, x1 } = room;
        if (!onScreen(view, x0, 0, x1 - x0, worldHeight, 50)) continue;
        const def = map.rooms[i];
        const span = x1 - x0;
        const bg = images[room.id];
        const phase = clamp((view.x + viewWidth / 2 - x0) / span, 0, 1);
        ctx.save();
        ctx.beginPath();
        ctx.rect(i ? x0 : x0 - WORLD_OVERSCAN, -WORLD_OVERSCAN,
          span + ((!i || i === layout.rooms.length - 1) ? WORLD_OVERSCAN : 0), worldHeight + WORLD_OVERSCAN * 2);
        ctx.clip();
        ctx.fillStyle = map.art.backdrop;
        ctx.fillRect(x0 - WORLD_OVERSCAN, -WORLD_OVERSCAN, span + WORLD_OVERSCAN * 2, worldHeight + WORLD_OVERSCAN * 2);
        if (bg) {
          const h = (span + 160) * bg.height / bg.width;
          ctx.drawImage(bg, x0 - 162 * phase, groundY + 89 - h, span + 162, h);
        } else {
          // Readable silhouettes survive missing room art.
          ctx.fillStyle = '#22384a';
          for (let x = x0; x < x1; x += 160) ctx.fillRect(x, 115 + i * 32, 88, 350 - i * 32);
        }
        if (def.parallax) {
          for (const [j, layer] of map.layers.entries()) {
            if (!images[layer]) continue;
            const shift = [22, 47, 88][j];
            ctx.globalAlpha = j === 2 ? 0.39 : 0.28;
            ctx.drawImage(images[layer], x0 - phase * shift, 12 + j * 75, span + shift, (span + shift) / 3);
          }
        }
        ctx.globalAlpha = 1;
        ctx.fillStyle = 'rgba(4,11,22,0.29)';
        ctx.fillRect(x0, 0, span, groundY);
        for (const [sprite, at, y, h] of def.props) {
          ctx.globalAlpha = 0.78;
          arenaProp(sprite, x0 + at, y, h);
        }
        if (ff?.doors.length) drawArenaDoors(room);
        for (const [kind, at, y] of def.fx) {
          const x = x0 + at;
          const wave = still ? 0 : Math.sin(now * 0.6 + x * 0.014);
          const drift = still ? 0.5 : (now * (kind === 'rain' ? 0.78 : 0.22) + at * 0.001) % 1;
          const image = images[kind === 'snow' ? `snow-${(i + (at > 300 ? 2 : 0)) % 4 + 1}` : kind];
          ctx.globalAlpha = still ? 0.16 : 0.18 + wave * 0.08;
          if (image) {
            const widths = { haze: 250, motes: 175, filaments: 114, shimmer: 112, 'warning-glow': 54 };
            const w = kind === 'rain' || kind === 'snow' ? 260 : kind === 'jade' ? 95 : widths[kind] || 66;
            const h = w * image.height / image.width;
            const weather = kind === 'rain' || kind === 'snow';
            if (weather) ctx.globalAlpha = 0.29 * Math.sin(drift * Math.PI);
            const dx = kind === 'snow' ? drift * 120 - 60 : kind === 'rain' ? (drift - 0.5) * 13 : 0;
            const dy = kind === 'rain' ? (drift - 0.5) * 64 : wave * 7;
            ctx.drawImage(image, x - w / 2 + dx, y - h / 2 + dy, w, h);
          } else if (kind === 'steam') arenaProp('vent', x, y - wave * 7, 53);
          else if (kind === 'arcs' || kind === 'pips') {
            ctx.globalAlpha = still ? 0.12 : 0.16 + wave * 0.12;
            arenaProp(kind, x, y, kind === 'arcs' ? 34 : 13);
          }
          else if (kind === 'beacon') {
            const glow = ctx.createRadialGradient(x, y, 1, x, y, 28);
            glow.addColorStop(0, '#ffd080');
            glow.addColorStop(1, '#ffd08000');
            ctx.fillStyle = glow;
            ctx.fillRect(x - 28, y - 28, 56, 56);
          }
        }
        ctx.restore();
        // A seam reads as a bulkhead / building edge, above the play lane.
        if (i) {
          ctx.fillStyle = '#142535';
          ctx.fillRect(x0 - 5, 0, 10, 345);
          ctx.fillStyle = '#486173';
          ctx.fillRect(x0, 0, 1, 345);
        }
      }
    }

    function drawArenaTerrain(view) {
      const map = customArenaMap();
      if (!arenaArt[ffMapId]?.images.atlas) { drawTerrainBase(view); return; }
      ctx.fillStyle = '#111a28';
      ctx.fillRect(view.x - WORLD_OVERSCAN, groundY, viewWidth + WORLD_OVERSCAN * 2, worldHeight - groundY + WORLD_OVERSCAN);
      const rampRanges = [];
      for (const [i, { x0, x1, ramps }] of layout.rooms.entries()) {
        if (!onScreen(view, x0, groundY, x1 - x0, 38, 100)) continue;
        const deck = map.rooms[i].floorArt || map.art.floor;
        for (const [at, w, rise, landing] of ramps || []) {
          const x = x0 + at;
          rampRanges.push([x, x + w, x + w + landing]);
          arenaFrame('ramp', x, groundY - rise, w, rise);
          arenaStrip(deck, x + w, groundY - rise, landing, rise);
        }
        const left = Math.max(x0, x0 + Math.floor((view.x - x0 - 122) / 112) * 112);
        const right = Math.min(x1, view.x + viewWidth + 122);
        if (right > left) {
          arenaStrip(deck, left, groundY - 2, right - left, 33);
          ctx.fillStyle = '#9bbacb55';
          ctx.fillRect(left, groundY, right - left, 1);
        }
      }
      for (const ob of layout.solids) {
        if (ob.type === 'deck' || !onScreen(view, ob.x, ob.y, ob.width, ob.height)) continue;
        const { x, y, width: w, height: h } = ob;
        const ramp = rampRanges.find(([start, , end]) => x >= start && x + w <= end && ob.role === 'cover');
        if (ramp) {
          // The treads show the actual collision tops over the painted slope.
          if (x < ramp[1]) {
            ctx.fillStyle = '#263a4a';
            ctx.fillRect(x, y, w, 6);
          }
        } else if (ob.role === 'cover') {
          const tile = map.art.cover[ob.type];
          arenaFrame(tile, x, y, w, h);
        } else {
          const room = map.rooms.find(def => def.id === ob.room);
          const tile = (ob.y > 350 && room?.deckArt) || map.art.decks[ob.type];
          arenaStrip(tile, x, y, w, Math.min(h, 28));
        }
        ctx.fillStyle = '#9bbacb88';
        ctx.fillRect(x, y, w, 1.5);
      }
      for (const ladder of ladders) {
        const top = ladder.top - 8;
        if (!onScreen(view, ladder.x, top, ladder.width, ladder.bottom - top)) continue;
        const rect = map.frames.ladder;
        const w = ladder.width + 4;
        const x = ladder.x - 2;
        const tile = Math.round(w * rect[3] / rect[2]);
        ctx.save();
        ctx.beginPath();
        ctx.rect(x, top, w, ladder.bottom - top);
        ctx.clip();
        for (let yy = top; yy < ladder.bottom; yy += tile) arenaFrame('ladder', x, yy, w, tile + 0.5);
        ctx.restore();
      }
    }

    function drawArenaResupply(view) {
      if (!customArenaMap() || ff?.type !== 'survival') return;
      const [x, y] = layout.arena.mission.recovery[0];
      if (!onScreen(view, x - 35, y - 55, 70, 55)) return;
      if (!arenaProp('resupply', x, y, 42)) {
        ctx.fillStyle = '#284557';
        ctx.fillRect(x - 17, y - 29, 34, 29);
      }
      ctx.fillStyle = '#92e6dd';
      ctx.font = font(700, 9);
      ctx.textAlign = 'center';
      ctx.fillText('RESUPPLY', x, y - 47);
    }

    // Drawn in world units under the camera transform.
    function drawTerrain(view) {
      if (customArenaMap()) { drawArenaTerrain(view); return; }
      const env = STAGES[stageIndex].env;
      if (env && envArt[env]?.objects) {
        drawEnvTerrain(view, env);
        drawExitGate(view);
        return;
      }
      drawTerrainBase(view);
      drawExitGate(view);
    }

    // Station terrain, also the fallback when a stage's kit art is missing.
    function drawTerrainBase(view) {
      const left = view.x - WORLD_OVERSCAN;
      const right = view.x + viewWidth + WORLD_OVERSCAN;
      // The lower deck runs past the world bottom to fill the overscan.
      const deckDepth = worldHeight - groundY + WORLD_OVERSCAN;
      ctx.fillStyle = '#101b2b';
      ctx.fillRect(left, groundY, right - left, deckDepth);
      const tileWidth = 128;
      for (let tile = Math.floor(left / tileWidth); tile * tileWidth < right; tile++) {
        // A half-unit overlap hides antialiased seams between scaled tiles.
        const x = tile * tileWidth;
        drawTerrainTile('deckBody', x, groundY + 6, tileWidth + 0.5, deckDepth - 6, tile % 2 !== 0);
        drawTerrainTile('deckCap', x, groundY, tileWidth + 0.5, 7, tile % 2 !== 0);
      }
      if (left < 51) drawTerrainTile('deckEnd', 0, groundY, 51, deckDepth, true);
      if (right > worldWidth - 51) drawTerrainTile('deckEnd', worldWidth - 51, groundY, 51, deckDepth);

      for (const ob of layout.solids) {
        if ((ob.role !== 'wall' && ob.role !== 'block') || !onScreen(view, ob.x, ob.y, ob.width, ob.height)) continue;
        ctx.fillStyle = '#1a2738';
        ctx.fillRect(ob.x, ob.y, ob.width, ob.height);
        drawWall(ob);
        ctx.fillStyle = 'rgba(178,205,224,0.4)';
        ctx.fillRect(ob.x, ob.y, 1 / CAMERA.zoom, ob.height);
        ctx.fillRect(ob.x + ob.width - 1 / CAMERA.zoom, ob.y, 1 / CAMERA.zoom, ob.height);
      }
      // Ladders run between their endpoints; the rails rise above the top
      // landing to mark where the player can climb back down.
      for (const ladder of ladders) {
        const top = ladder.top - 12;
        const span = ladder.bottom - top;
        if (!onScreen(view, ladder.x, top, ladder.width, span)) continue;
        const x = ladder.x;
        if (drawTerrainTile('ladder', x, top, ladder.width, span)) continue;
        ctx.fillStyle = '#65788a';
        ctx.fillRect(x, top, 3, span);
        ctx.fillRect(x + ladder.width - 3, top, 3, span);
        for (let rung = 4; rung < span; rung += 8) {
          ctx.fillRect(x + 3, top + rung, ladder.width - 6, 2);
        }
      }
      for (const obstacle of layout.solids) {
        if (obstacle.role === 'wall' || obstacle.role === 'block' || obstacle.type === 'deck') continue;
        if (!onScreen(view, obstacle.x, obstacle.y, obstacle.width, obstacle.height)) continue;
        const x = obstacle.x;
        ctx.fillStyle = TERRAIN_COLOR[obstacle.type] || TERRAIN_COLOR.platform;
        ctx.fillRect(x, obstacle.y, obstacle.width, obstacle.height);
        if (obstacle.type === 'slab' || obstacle.type === 'catwalk' || obstacle.type === 'terrace') {
          // Long decks tile the catwalk truss with a deck cap on top.
          drawTiled('platform', x, obstacle.y, obstacle.width, obstacle.height, 128);
          if (obstacle.type === 'slab') drawTiled('deckCap', x, obstacle.y, obstacle.width, 4, 128);
        } else {
          drawTerrainTile(obstacle.type, x, obstacle.y, obstacle.width, obstacle.height);
        }
        ctx.fillStyle = 'rgba(178,205,224,0.66)';
        ctx.fillRect(x, obstacle.y, obstacle.width, 1 / CAMERA.zoom);
      }
    }

    // The drawn view is the unshaken camera. Shake and shot kicks are a
    // separate screen-space render offset (see renderOffset).
    function renderView() {
      return { x: camera.x, y: camera.y };
    }

    // Overscan that keeps the frame edges covered under the largest offset.
    const WORLD_OVERSCAN = RENDER_OFFSET_CAP / CAMERA.zoom + 1;
    const BACKGROUND_OVERSCAN = 1 + 2 * (RENDER_OFFSET_CAP + 1) / height;

    function drawExpansionEnemy(e) {
      const { frame, facing } = expansionPose(e);
      const art = expansionArt[e.type];
      const footX = e.x + e.width / 2;
      const footY = e.y + e.height;
      const top = footY - frame.origin[1] * art.scale;
      const healthPct = Math.max(0, e.health) / e.maxHealth;
      const barW = Math.max(28, EXPANSION[e.type].hurt[0] * 0.7);
      if (!e.grassHidden) {
        ctx.fillStyle = 'rgba(50,50,50,0.8)';
        ctx.fillRect(footX - barW / 2, top - 7, barW, 4);
        ctx.fillStyle = healthPct > 0.5 ? '#33cc33' : (healthPct > 0.25 ? '#ddbb00' : '#cc3333');
        ctx.fillRect(footX - barW / 2, top - 7, barW * healthPct, 4);
      }
      const sp = e.special;
      // Windup tell: the ranged pair show a charging aim line toward the player.
      if (sp && !sp.fired && (sp.kind === 'projectile' || sp.kind === 'laser')) {
        const [, index] = specialFrame(e.type, sp.t);
        const muzzle = specialMuzzle(e, sp.dir, index);
        const line = shotLine(muzzle, sp.dir);
        const charge = Math.min(1, sp.t / art.triggerAt);
        if (line) {
          const reach = 26 + charge * 34;
          ctx.strokeStyle = sp.kind === 'laser' ? `rgba(197,139,255,${0.25 + charge * 0.55})` : `rgba(111,200,255,${0.25 + charge * 0.55})`;
          ctx.lineWidth = 1.5;
          ctx.beginPath(); ctx.moveTo(muzzle.x, muzzle.y); ctx.lineTo(muzzle.x + line.ux * reach, muzzle.y + line.uy * reach); ctx.stroke();
        }
        ctx.fillStyle = sp.kind === 'laser' ? `rgba(214,170,255,${0.35 + charge * 0.6})` : `rgba(160,220,255,${0.35 + charge * 0.6})`;
        ctx.beginPath(); ctx.arc(muzzle.x, muzzle.y, 1.5 + charge * 2.2, 0, Math.PI * 2); ctx.fill();
      }
      // A Dark Elf's dodge tell: a violet crouch flare and a rising chevron; its landing recovery: a dim, slowed flicker.
      if (e.dodge?.phase === 'tell') {
        ctx.fillStyle = 'rgba(197,139,255,0.35)';
        ctx.fillRect(footX - 18, footY - 8, 36, 8);
        ctx.strokeStyle = '#d9b8ff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(footX - 7, top - 12); ctx.lineTo(footX, top - 19); ctx.lineTo(footX + 7, top - 12); ctx.stroke();
      }
      // A bite's tell: the jaw rears back under a red flare.
      if (sp?.kind === 'bite' && !sp.fired) {
        const charge = Math.min(1, sp.t / (expansionArt[e.type].triggerAt || 1));
        ctx.fillStyle = `rgba(255,90,70,${0.18 + charge * 0.3})`;
        ctx.beginPath(); ctx.arc(footX + sp.dir * 30, footY - 30, 12 + charge * 8, 0, Math.PI * 2); ctx.fill();
      }
      drawExpansionFrame(e.type, frame, footX, footY, facing);
      if (e.dodge?.phase === 'recover' && (effectsReduced() || Math.floor(elapsedTime / 90) % 2)) {
        ctx.fillStyle = 'rgba(120,110,140,0.35)';
        ctx.fillRect(footX - 16, footY - 50, 32, 50);
      }
      // A pulsing glow marks the dinosaur's vulnerable landing.
      if (sp?.vulnerable) {
        ctx.globalAlpha = effectsReduced() ? 0.18 : 0.25 + Math.sin(elapsedTime / 70) * 0.12;
        ctx.fillStyle = '#ffe27a';
        ctx.fillRect(footX - 36, footY - 46, 72, 46);
        ctx.globalAlpha = 1;
      }
    }

    // Keep high-energy rounds distinct through shape, hue and a pale core.
    const SHOT_COLORS = {
      pistol: ['#ffbd69', '#fff2cd'], rifle: ['#ffc258', '#ffffe2'], shotgun: ['#ff9c52', '#ffe3b6'],
      warden: ['#ec773b', '#fff2c5'], lancer: ['#eab668', '#fdf4d6'],
      thorn: ['#ed6cb9', '#ffe9fd'], eclipse: ['#9377ef', '#eaf1ff'],
      laser: ['#4bd9f1', '#d7ffff'], robot: ['#ff684c', '#ffd3a4'], alien: ['#ffc14a', '#fff3b8'],
      police: ['#67abff', '#d1eeff'], elf: ['#b38aff', '#ede2ff']
    };

    function drawShotTrace(x, y, endX, endY, colors, core, alpha, reduced) {
      ctx.save();
      ctx.lineCap = 'round';
      const line = new Path2D();
      line.moveTo(x, y);
      line.lineTo(endX, endY);
      ctx.strokeStyle = colors[0];
      ctx.lineWidth = core * (reduced ? 1.35 : 3.6);
      ctx.globalAlpha = alpha * (reduced ? 0.35 : 0.37);
      ctx.stroke(line);
      ctx.strokeStyle = colors[1];
      ctx.lineWidth = core;
      ctx.globalAlpha = alpha;
      ctx.stroke(line);
      ctx.restore();
    }

    function drawMuzzleFlash(f, reduced) {
      const [color, core] = SHOT_COLORS[f.kind] || SHOT_COLORS.pistol;
      const life = Math.max(0, f.life / f.maxLife);
      const energy = ['laser', 'elf', 'police', 'robot', 'alien'].includes(f.kind);
      const wide = f.kind === 'shotgun';
      const len = (energy ? 19 : wide ? 15 : 12) * (0.68 + life * 0.32);
      const alpha = life * (reduced ? 0.4 : 0.86);
      ctx.save();
      ctx.translate(f.x, f.y);
      ctx.rotate(Math.atan2(f.dirY, f.dirX));
      ctx.globalAlpha = alpha;
      if (!reduced && drawItemSprite(ctx, rareArt[f.kind], 3, -2, -13, 32, 26)) { ctx.restore(); return; }
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.moveTo(-2, 0);
      ctx.lineTo(3, -3);
      ctx.lineTo(len, 0);
      ctx.lineTo(3, 3);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = core;
      ctx.lineWidth = 1.2;
      ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(len * 0.64, 0); ctx.stroke();
      if (!reduced && (energy || wide)) {
        ctx.globalAlpha = alpha * 0.52;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.ellipse(4 + (1 - life) * 11, 0, 2.2, (wide ? 9 : 6) - life * 2.2, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    function drawSwipe(x, y, dir, radius, tint, progress, reduced) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(dir, 1);
      ctx.rotate(-0.35 + progress * 0.62);
      for (const [delta, w, a] of [[0, 2, 0.75], [4, 1, 0.34]]) {
        ctx.strokeStyle = tint;
        ctx.globalAlpha = a * (1 - progress) * (reduced ? 0.48 : 1);
        ctx.lineWidth = w;
        ctx.beginPath(); ctx.arc(0, 0, radius + delta, -0.92, 0.78); ctx.stroke();
      }
      ctx.restore();
    }

    function drawSpecialEffects(view, reduced) {
      for (const b of beams) {
        if (!onScreen(view, Math.min(b.x0, b.x1), Math.min(b.y0, b.y1), Math.abs(b.x1 - b.x0), Math.abs(b.y1 - b.y0), 22)) continue;
        const t = b.life / b.maxLife;
        drawShotTrace(b.x0, b.y0, b.x1, b.y1, SHOT_COLORS.elf, reduced ? 1.3 : 2.4, t, reduced);
        ctx.save();
        ctx.strokeStyle = SHOT_COLORS.elf[0];
        ctx.globalAlpha = t * (reduced ? 0.35 : 0.7);
        ctx.beginPath(); ctx.arc(b.x1, b.y1, 3 + (1 - t) * 8, 0, Math.PI * 2); ctx.stroke();
        ctx.restore();
      }
      for (const s of slashes) {
        const e = s.e;
        if (!enemies.includes(e) || !e.special || !onScreen(view, e.x, e.y, e.width, e.height, 70)) continue;
        const art = expansionArt[e.type];
        const frame = art.clips.special[art.trigger];
        const jaw = framePoint(e, frame, frame.contact, e.special.dir);
        drawSwipe(jaw.x - e.special.dir * 6, jaw.y, e.special.dir, 15, '#ffe4b8', 1 - s.life / s.maxLife, reduced);
      }
    }

    // FIREFIGHT objectives in the world: bases as lit floor strips, flags on
    // poles (riding on a carrier's back), terminals as consoles, extraction
    // as a beacon. Colours pair with labels and shapes (cyan yours, red
    // theirs; amber the next terminal, grey the later ones, dim when done).
    function drawBaseStrip(p, half, color, label) {
      ctx.fillStyle = color + '55';
      ctx.fillRect(p.x - half, p.y - 4, half * 2, 4);
      ctx.fillStyle = color;
      ctx.fillRect(p.x - half, p.y - 2, 6, 2); ctx.fillRect(p.x + half - 6, p.y - 2, 6, 2);
      ctx.font = font(700, 9); ctx.textAlign = 'center';
      ctx.fillText(label, p.x, p.y + 12);
    }
    function drawFlag(f, color, now, still) {
      const carried = f.state === 'carried';
      const h = carried ? 30 : 44;
      const x = carried ? f.x - (f.carrier === 'player' ? player.facing || 1 : f.carrier.dir || 1) * 10 : f.x;
      const top = f.y - h - (carried ? 22 : 0);
      ctx.fillStyle = '#d7dde3';
      ctx.fillRect(x - 1, top, 2, h);
      const wave = still ? 0 : Math.sin(now * 0.008 + f.x) * 3;
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.moveTo(x + 1, top); ctx.lineTo(x + 22, top + 7 + wave); ctx.lineTo(x + 1, top + 15); ctx.closePath(); ctx.fill();
      if (f.state === 'dropped') {
        ctx.font = font(700, 9); ctx.textAlign = 'center'; ctx.fillStyle = color;
        ctx.fillText('DROPPED', f.x, f.y - h - 6);
      }
    }
    function drawObjectives(view) {
      const now = performance.now(), still = effectsReduced();
      if (ff.ctf) {
        const c = ff.ctf, half = FF_RULES.ctf.BASE_HALF;
        drawBaseStrip(c.playerBase, half, '#5fd4d8', 'YOUR BASE');
        drawBaseStrip(c.enemyBase, half, '#ff6f5e', 'THEIR BASE');
        for (const [flag, base, color, sprite] of [
          [c.flags.player, c.playerBase, '#5fd4d8', 'flag-friendly'],
          [c.flags.enemy, c.enemyBase, '#ff6f5e', 'flag-hostile']
        ]) {
          const painted = customArenaMap() && arenaProp(flag.state === 'home' ? sprite : 'flag-neutral', base.x, base.y, 43);
          if (!painted || flag.state !== 'home' || customArenaMap()?.art.flagsOnPedestals) drawFlag(flag, color, now, still);
        }
        return;
      }
      const inf = ff.inf;
      inf.targets.forEach((t, i) => {
        if (!onScreen(view, t.x - 20, t.y - 50, 40, 50, 30)) return;
        const next = i === inf.index && !inf.alarm;
        const x = t.x - 14, top = t.y - 38;
        if (!(customArenaMap() && arenaProp(t.done ? 'terminal-off' : 'terminal', t.x, t.y, 38))) {
          ctx.fillStyle = t.done ? '#1a1d22' : '#232c36';
          ctx.fillRect(x, top, 28, 38);
          ctx.fillStyle = t.done ? '#3a2422' : next ? (still || Math.sin(now * 0.006) > -0.4 ? '#ffcf7a' : '#c99a4a') : '#5a6673';
          ctx.fillRect(x + 4, top + 5, 20, 12);
          ctx.fillStyle = '#0c1014';
          ctx.fillRect(x + 6, top + 22, 16, 3); ctx.fillRect(x + 6, top + 28, 16, 3);
        }
        ctx.font = font(700, 9); ctx.textAlign = 'center';
        ctx.fillStyle = t.done ? '#a86b62' : next ? '#ffcf7a' : '#8c97a3';
        ctx.fillText(t.done ? 'OFFLINE' : `TARGET ${i + 1}`, t.x, top - 6);
        if (next && inf.disabling) {
          const f = inf.progress / FF_RULES.infiltrate.DISABLE_MS;
          ctx.strokeStyle = '#ffcf7a'; ctx.lineWidth = 3;
          ctx.beginPath(); ctx.arc(t.x, top - 22, 9, -Math.PI / 2, -Math.PI / 2 + f * Math.PI * 2); ctx.stroke();
          ctx.lineWidth = 1;
        }
      });
      const ex = inf.extract, half = FF_RULES.infiltrate.EXTRACT_HALF;
      const open = inf.alarm;
      ctx.fillStyle = open ? '#7ee08f44' : '#5a667333';
      ctx.fillRect(ex.x - half, ex.y - 70, half * 2, 70);
      ctx.fillStyle = open ? '#7ee08f' : '#5a6673';
      ctx.fillRect(ex.x - half, ex.y - 3, half * 2, 3);
      ctx.font = font(700, 10); ctx.textAlign = 'center';
      ctx.fillText(open ? 'EXTRACTION' : 'EXTRACTION · LOCKED', ex.x, ex.y - 78);
    }
    // When the objective is off screen, a small arrow at the playfield edge points to it.
    function drawObjectivePointer(view, zoom, offset) {
      const p = ffObjectivePoint();
      if (!p || onScreen(view, p.x - 10, p.y - 40, 20, 40, 0)) return;
      const sx = (p.x - view.x) * zoom + offset.x, sy = (p.y - 30 - view.y) * zoom + offset.y;
      const pad = 22, x = clamp(sx, pad, width - pad), y = clamp(sy, pad + screenBandPx, height - pad);
      const a = Math.atan2(sy - y, sx - x);
      ctx.save();
      ctx.translate(x, y); ctx.rotate(a);
      ctx.fillStyle = { ours: '#5fd4d8', base: '#5fd4d8', theirs: '#ff6f5e', target: '#ffcf7a', extract: '#7ee08f' }[p.kind] || '#ffffff';
      ctx.beginPath(); ctx.moveTo(10, 0); ctx.lineTo(-6, -7); ctx.lineTo(-6, 7); ctx.closePath(); ctx.fill();
      ctx.restore();
    }

    function drawGame() {
      const reduced = effectsReduced();
      const view = renderView();
      const offset = renderOffset(reduced);
      const zoom = CAMERA.zoom;
      // The background moves with the offset and is drawn slightly enlarged
      // about the centre so its edges never show.
      ctx.save();
      ctx.translate(width / 2 + offset.x, height / 2 + offset.y);
      ctx.scale(BACKGROUND_OVERSCAN, BACKGROUND_OVERSCAN);
      ctx.translate(-width / 2, -height / 2);
      if (!customArenaMap()) drawStation(view);
      else { ctx.fillStyle = '#121c28'; ctx.fillRect(0, 0, width, height); }
      ctx.restore();
      // One transform maps world units to canvas pixels for everything in the
      // world. The HUD and overlays below are drawn after it is removed.
      ctx.save();
      ctx.setTransform(zoom, 0, 0, zoom, offset.x - view.x * zoom, offset.y - view.y * zoom);
      if (customArenaMap() && layout.arena) drawArenaBackdrop(view);
      else if (layout.authored) { drawDecorDepth(view); drawInteriors(view); drawDecorWall(view); }
      drawTerrain(view);
      drawStory(view);
      drawQuotaHint(view);
      if (ff && ff.type !== 'survival') drawObjectives(view);
      drawArenaResupply(view);
      // Draw pickups: each type on its own plate silhouette, so they tell
      // apart without colour at phone size: ammo an upright capsule, health
      // a bold cross, gold a round coin. On small screens the plate grows to
      // stay at least PICKUP_MIN_CSS tall (the pickup's box is unchanged).
      // Reduced effects: no bob or pulse.
      const still = reduced;
      const fieldScale = (() => { const f = canvas.getBoundingClientRect(); return f.width ? f.width / width : 1; })();
      const minWorld = PICKUP_MIN_CSS / Math.max(0.01, fieldScale * zoom);
      pickups.forEach(p => {
        if (!onScreen(view, p.x, p.y, p.width, p.height, 24)) return;
        const wave = (elapsedTime * 0.006) + p.x * 0.02;
        const bob = still ? 0 : Math.sin(wave) * 2.4;
        const pulse = still ? 1 : 1 + Math.sin(wave * 0.8) * 0.06;
        const size = Math.max(p.height, minWorld) * pulse;
        const cx = p.x + p.width / 2, cy = p.y + p.height / 2 + bob - (size - p.height) / 2;
        drawPickup(p, cx, cy, size);
      });


      drawSupport(view, reduced);
      // Draw enemies. Sprites extend past the collision box, hence the margin.
      enemies.forEach(e => {
        if (!onScreen(view, e.x, e.y, e.width, e.height, 90)) return;
        if (EXPANSION[e.type] && expansionArt[e.type]) { drawExpansionEnemy(e); return; }
        const px = e.x;
        const { frame, facing } = enemySprite(e);
        const originY = enemyOrigin(e);
        const barY = Math.min(e.y, frame ? originY - frame[5] * ACTOR_SCALE : e.y) - 8;
        const healthPct = Math.max(0, e.health) / e.maxHealth;
        ctx.fillStyle = 'rgba(50,50,50,0.8)';
        ctx.fillRect(px, barY, e.width, 4);
        ctx.fillStyle = healthPct > 0.5 ? '#33cc33' : (healthPct > 0.25 ? '#ddbb00' : '#cc3333');
        ctx.fillRect(px, barY, e.width * healthPct, 4);

        if (e.queuedShot && e.windupTimer > 0) {
          const chargePct = 1 - e.windupTimer / RANGED[e.type].windup;
          const aimDir = e.targetDir || (player.x < e.x ? -1 : 1);
          const eyeX = px + (aimDir < 0 ? 2 : e.width - 2);
          const eyeY = e.y + e.height / 2;
          ctx.strokeStyle = e.type === 'robot' ? `rgba(255,170,90,${0.25 + chargePct * 0.55})` : `rgba(255,207,105,${0.2 + chargePct * 0.5})`;
          ctx.lineWidth = e.type === 'robot' ? 2 : 1.5;
          ctx.beginPath();
          ctx.moveTo(eyeX, eyeY);
          ctx.lineTo(eyeX + aimDir * (28 + chargePct * 20), eyeY);
          ctx.stroke();
        }

        // A Sentry's plating: a bright plate on the side facing the player (tighter
        // while it braces); venting, it glows orange behind (the open window).
        if (e.type === 'robot') {
          const f = e.targetDir || e.dir || 1;
          if (e.ventTimer > 0) {
            ctx.globalAlpha = reduced ? 0.35 : 0.35 + Math.sin(elapsedTime / 60) * 0.15;
            ctx.fillStyle = '#ff8a3d';
            ctx.fillRect(px + (f > 0 ? -6 : e.width - 2), e.y + 2, 8, e.height - 4);
            ctx.globalAlpha = 1;
          } else {
            ctx.fillStyle = e.queuedShot ? 'rgba(220,232,245,0.85)' : 'rgba(183,199,220,0.55)';
            ctx.fillRect(px + (f > 0 ? e.width + 1 : -4), e.y + 3, 3, e.height - 6);
          }
        }
        const close = CLOSE_ATTACK[e.type];
        if (close && !e.windupTimer && e.attackTimer > close.strike * 0.53) {
          const progress = clamp((1 - e.attackTimer / close.strike) / 0.47, 0, 1);
          drawSwipe(px + e.width / 2 + facing * 10, e.y + e.height * 0.44, facing, 19,
            e.type === 'ghost' ? '#a4c8ff' : '#e8b790', progress, reduced);
        }
        const kick = !reduced && RANGED[e.type] && !e.windupTimer && e.attackTimer > 0 ? 3 * (e.attackTimer / 140) ** 2 : 0;
        if (!drawSprite('enemies', frame, px + e.width / 2, originY, facing, ACTOR_SCALE, kick)) {
          const frames = LEGACY[e.type];
          const tile = frames?.[Math.floor(e.animTime / 140) % frames.length];
          if (!drawLegacy(tile, px, e.y, e.width, e.height, facing)) {
            ctx.fillStyle = ENEMY_COLOR[e.type];
            ctx.fillRect(px, e.y, e.width, e.height);
          }
        }
      });
      for (const enemy of fallenSprites) {
        if (!onScreen(view, enemy.x, enemy.y, enemy.width, enemy.height, 90)) continue;
        if (EXPANSION[enemy.type] && expansionArt[enemy.type]) {
          drawExpansionFrame(enemy.type, expansionArt[enemy.type].clips.downed[0], enemy.x + enemy.width / 2, enemy.y + enemy.height, enemy.facing);
          continue;
        }
        const frame = clipFrame('enemies', enemy.type + 'Down', elapsedTime - enemy.at);
        drawSprite('enemies', frame, enemy.x + enemy.width / 2, enemyOrigin(enemy), enemy.facing);
      }
      // Draw particle effects if enabled
      if (SETTINGS.particles) {
        particles.forEach(p => {
          const size = p.size || 2.2;
          if (!onScreen(view, p.x, p.y, 0, 0, size * 2)) return;
          const alpha = Math.max(0, p.life / p.maxLife);
          if (p.kind === 'blood') {
            if (!SETTINGS.blood) return;
            ctx.save();
            ctx.translate(p.x, p.y);
            ctx.rotate(Math.atan2(p.vy, p.vx));
            ctx.globalAlpha = alpha * 0.86;
            ctx.fillStyle = p.color;
            ctx.beginPath();
            ctx.ellipse(0, 0, size * (1 + Math.abs(p.vx) * 0.21), size * 0.57, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.restore();
            return;
          }
          ctx.globalAlpha = alpha * (p.glow ? 0.38 + p.glow : 0.5);
          ctx.fillStyle = p.color;
          ctx.beginPath();
          ctx.arc(p.x, p.y, size * 1.7, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = alpha;
          ctx.fillRect(p.x - size * 0.5, p.y - size * 0.5, size, size);
          ctx.globalAlpha = 1;
        });
      }
      // A short, velocity-aligned tracer follows each bright projectile core.
      bullets.forEach(b => {
        if (!onScreen(view, b.x, b.y, b.width, b.height, 26)) return;
        const x = b.x + b.width / 2;
        const y = b.y + b.height / 2;
        const speed = Math.hypot(b.vx, b.vy) || 1;
        const laser = b.weapon === 'laser' || b.weapon === 'eclipse';
        const trail = Math.min(SHOT_FEEDBACK[b.weapon].trail * (laser && !reduced ? 1.35 : 1), Math.hypot(x - b.muzzleX, y - b.muzzleY));
        drawShotTrace(x - b.vx / speed * trail, y - b.vy / speed * trail, x, y,
          SHOT_COLORS[b.weapon], laser ? 1.8 : 1, 0.9, reduced);
        ctx.fillStyle = 'rgba(8,14,26,0.8)';
        ctx.fillRect(x - b.width / 2 - 0.7, y - b.height / 2 - 0.7, b.width + 1.4, b.height + 1.4);
        ctx.fillStyle = laser ? '#d1ffff' : '#fff6ce';
        ctx.fillRect(x - b.width / 2, y - b.height / 2, b.width, b.height);
      });
      drawGrenades(view);
      for (const flash of shotFlashes) {
        if (onScreen(view, flash.x, flash.y, 0, 0, 28)) drawMuzzleFlash(flash, reduced);
      }
      drawSpecialEffects(view, reduced);
      for (const bolt of enemyBullets) {
        if (!onScreen(view, bolt.x, bolt.y, bolt.width, bolt.height, 24)) continue;
        const x = bolt.x + bolt.width / 2, y = bolt.y + bolt.height / 2;
        const speed = Math.hypot(bolt.vx, bolt.vy) || 1;
        const length = bolt.kind === 'police' ? 16 : 12;
        const colors = SHOT_COLORS[bolt.kind] || SHOT_COLORS.robot;
        drawShotTrace(x - bolt.vx * length / speed, y - bolt.vy * length / speed,
          x + bolt.vx * 3 / speed, y + bolt.vy * 3 / speed, colors, 2.3, 0.9, reduced);
      }
      // Draw player (a staged scene's actor stands in for it).
      const ppx = player.x;
      const { frame, kick } = playerSprite();
      // The air jump's thruster ring: two short cyan arcs that open under the feet.
      for (const fx of airJumpFx) {
        const k = 1 - fx.life / fx.maxLife;
        ctx.save();
        ctx.globalAlpha = (1 - k) * 0.85;
        ctx.strokeStyle = '#8adddf';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.ellipse(fx.x, fx.y + 2 + k * 6, 8 + k * 14, 2.5 + k * 3, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      if (ambient.length) drawAmbientActors();
      if (scene?.stage) drawStageActors();
      else if (!drawSprite('player', frame, ppx + player.width / 2, player.y + player.height, player.facing, ACTOR_SCALE, kick)) {
        const frames = !player.onGround ? LEGACY.playerJump
          : Math.abs(player.vx) > 0.1 ? LEGACY.playerRun : LEGACY.playerIdle;
        const tile = frames[Math.floor(player.animTime / 110) % frames.length];
        if (!drawLegacy(tile, ppx, player.y, player.width, player.height, player.facing)) {
          ctx.fillStyle = '#0077ff';
          ctx.fillRect(ppx, player.y, player.width, player.height);
        }
      }
      if (!scene?.stage) {
        drawActiveShield(reduced);
        drawCarriedWeapon(frame, kick);
      }
      // In play, a line the Commando speaks is marked over the player (a
      // present speaker); remote speakers stay in the comms panel only.
      if (gameState === 'play' && story?.caption && story.caption.line.speaker === 'commando' && !captionBox.hidden) drawSpeakerChevron(ppx + player.width / 2, player.y - 6);
      if (layout.authored && !customArenaMap()) drawForeground(view);
      ctx.restore();

      // Screen space from here on. Floating text keeps its canvas size and
      // follows its world position.
      ctx.font = font(600, 12);
      ctx.textAlign = 'center';
      floatingTexts.forEach(t => {
        ctx.globalAlpha = Math.max(0, t.life / t.maxLife);
        ctx.fillStyle = t.color;
        ctx.fillText(t.text, (t.x - view.x) * zoom + offset.x, (t.y - view.y) * zoom + offset.y);
      });
      ctx.globalAlpha = 1;
      ctx.textAlign = 'left';
      if (ff && ff.type !== 'survival' && gameState === 'play') drawObjectivePointer(view, zoom, offset);

      if (damageOverlayTimer > 0) {
        const alpha = (damageOverlayTimer / 120) * (reduced ? 0.055 : 0.18);
        ctx.fillStyle = `rgba(255,45,40,${alpha})`;
        ctx.fillRect(0, 0, width, height);
      }
      if (gameState === 'play') drawHitMarks(reduced);
      if (gameState === 'play') {
        renderHud();
        drawStageBanner();
      } else hideHud();
    }

    // Hit markers, in canvas space. They sit at the top of the band every
    // layout keeps clear (below the HUD, objective and status lanes and the
    // comms panel; above the touch controls, whose landscape Shop and Reload
    // buttons reach up to y 243), at the screen edge on the damage's side, or
    // centred for an unknown direction. Each is a chevron and the word HIT
    // on a dark plate, so it reads without colour or sound; at least 30 CSS
    // px tall on any screen. Reduced effects: no slide, a plain cut.
    const HIT_BAND = { top: 182, bottom: 243 };
    function hitMarkRects() {
      const field = canvas.getBoundingClientRect();
      const scale = field.width ? field.width / width : 1;
      const size = Math.max(44, 30 / scale);
      const y = HIT_BAND.top;
      const w = size * 2.3;
      return { size, '-1': { x: 8, y, w, h: size }, '1': { x: width - 8 - w, y, w, h: size }, '0': { x: width / 2 - w / 2, y, w, h: size } };
    }
    function drawHitMarks(reduced) {
      let rects = null;
      for (const side of ['-1', '0', '1']) {
        const m = hitMarks[side];
        if (!m) continue;
        const age = elapsedTime - m.at;
        if (age >= HIT_MARK_MS || age < 0) { hitMarks[side] = null; continue; }
        rects ||= hitMarkRects();
        const r = rects[side];
        const k = age / HIT_MARK_MS;
        const alpha = reduced ? 1 : (k < 0.5 ? 1 : 1 - (k - 0.5) / 0.5);
        const slide = reduced ? 0 : (side === '0' ? 0 : Number(side) * k * 6);
        const s = rects.size;
        ctx.save();
        ctx.globalAlpha = alpha;
        ctx.translate(r.x + slide, r.y);
        // Plate.
        ctx.fillStyle = 'rgba(8,12,18,0.82)';
        ctx.strokeStyle = 'rgba(255,214,170,0.9)';
        ctx.lineWidth = Math.max(1.5, s * 0.05);
        ctx.beginPath();
        ctx.roundRect ? ctx.roundRect(0, 0, r.w, r.h, s * 0.18) : ctx.rect(0, 0, r.w, r.h);
        ctx.fill();
        ctx.stroke();
        // Chevron toward the source: "<" on the left, ">" on the right, a diamond when unknown.
        ctx.fillStyle = '#fff1d6';
        ctx.strokeStyle = '#ff6a4d';
        ctx.lineWidth = Math.max(1, s * 0.04);
        const cy = r.h / 2, a = s * 0.34;
        ctx.beginPath();
        if (side === '-1') { const x = s * 0.18; ctx.moveTo(x, cy); ctx.lineTo(x + a, cy - a); ctx.lineTo(x + a, cy - a * 0.45); ctx.lineTo(x + a * 0.55, cy); ctx.lineTo(x + a, cy + a * 0.45); ctx.lineTo(x + a, cy + a); }
        else if (side === '1') { const x = r.w - s * 0.18; ctx.moveTo(x, cy); ctx.lineTo(x - a, cy - a); ctx.lineTo(x - a, cy - a * 0.45); ctx.lineTo(x - a * 0.55, cy); ctx.lineTo(x - a, cy + a * 0.45); ctx.lineTo(x - a, cy + a); }
        else { const x = s * 0.18 + a * 0.5; ctx.moveTo(x, cy - a * 0.7); ctx.lineTo(x + a * 0.7, cy); ctx.lineTo(x, cy + a * 0.7); ctx.lineTo(x - a * 0.7, cy); }
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
        // The word, with a count when hits stack on one side.
        ctx.font = font(700, Math.round(s * 0.36), 'display');
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillStyle = '#fff1d6';
        const tx = side === '-1' ? r.w * 0.64 : side === '1' ? r.w * 0.36 : r.w * 0.62;
        ctx.fillText(m.count > 1 ? `HIT ×${m.count}` : 'HIT', tx, cy + s * 0.02);
        ctx.restore();
      }
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
    }

    const PICKUP_MIN_CSS = 18;
    const PICKUP_TINT = { gold: '#ffd700', health: '#8dff8d' };
    function drawPickup(p, cx, cy, s) {
      const tint = p.type === 'ammo' ? (AMMO_COLOR[p.ammoType] || AMMO_COLOR.rifle) : PICKUP_TINT[p.type];
      ctx.save();
      // The plate's silhouette: a tinted outer rim (it follows the shape, so
      // a capsule never reads as a round blob), a dark inner rim, the fill.
      ctx.lineJoin = 'round';
      ctx.beginPath();
      if (p.type === 'health') {
        const a = s * 0.5, b = s * 0.19;
        ctx.moveTo(cx - b, cy - a); ctx.lineTo(cx + b, cy - a); ctx.lineTo(cx + b, cy - b); ctx.lineTo(cx + a, cy - b); ctx.lineTo(cx + a, cy + b); ctx.lineTo(cx + b, cy + b);
        ctx.lineTo(cx + b, cy + a); ctx.lineTo(cx - b, cy + a); ctx.lineTo(cx - b, cy + b); ctx.lineTo(cx - a, cy + b); ctx.lineTo(cx - a, cy - b); ctx.lineTo(cx - b, cy - b);
        ctx.closePath();
        ctx.fillStyle = '#f4fff4';
      } else if (p.type === 'gold') {
        ctx.arc(cx, cy, s * 0.5, 0, Math.PI * 2);
        ctx.fillStyle = '#3a2c10';
      } else {
        const w = s * 0.62, h = s * 1.08, r = w / 2;
        ctx.roundRect ? ctx.roundRect(cx - w / 2, cy - h / 2, w, h, r) : ctx.rect(cx - w / 2, cy - h / 2, w, h);
        ctx.fillStyle = '#152230';
      }
      ctx.globalAlpha = 0.7;
      ctx.lineWidth = Math.max(2, s * 0.2);
      ctx.strokeStyle = tint;
      ctx.stroke();
      ctx.globalAlpha = 1;
      ctx.lineWidth = Math.max(1, s * 0.08);
      ctx.strokeStyle = 'rgba(6,9,14,0.95)';
      ctx.stroke();
      ctx.fill();
      // Inside: the type's icon (or its mark).
      if (p.type === 'health') {
        ctx.fillStyle = '#e8413a';
        const a = s * 0.33, b = s * 0.09;
        ctx.fillRect(cx - a, cy - b, a * 2, b * 2);
        ctx.fillRect(cx - b, cy - a, b * 2, a * 2);
      } else {
        const icon = p.type === 'ammo' ? p.ammoType : 'gold';
        const frame = clipFrame('pickups', icon);
        const fit = p.type === 'gold' ? s * 0.74 : s * 0.86;
        const scale = frame ? fit / Math.max(frame[2], frame[3]) : 1;
        if (!drawSprite('pickups', frame, cx, cy, 1, scale) && !drawLegacy(LEGACY[icon], cx - s * 0.3, cy - s * 0.3, s * 0.6, s * 0.6)) {
          ctx.fillStyle = tint;
          if (p.type === 'gold') { ctx.beginPath(); ctx.arc(cx, cy, s * 0.32, 0, Math.PI * 2); ctx.fill(); }
          else ctx.fillRect(cx - s * 0.12, cy - s * 0.34, s * 0.24, s * 0.68);
        }
        if (p.type === 'ammo') {
          // The ammo type's colour band at the capsule's foot.
          ctx.fillStyle = tint;
          ctx.fillRect(cx - s * 0.2, cy + s * 0.4, s * 0.4, Math.max(1, s * 0.06));
        }
      }
      ctx.restore();
    }

    // Pickup gains, shown in the HUD next to the readout they change
    // ("RIFLE +10" in the ammo row, "+15" for HP, "GOLD +12" in the status
    // row) for HUD_GAIN_MS. A repeat of the same gain inside that window
    // adds up and restarts it, so a spray of drops reads as one number.
    const HUD_GAIN_MS = 1600;
    const hudGains = { health: null, gold: null, ammo: null };
    const gainLog = [];
    function addGain(kind, amount, key = null) {
      if (!(amount > 0)) return;
      const cur = hudGains[kind];
      const fresh = !cur || elapsedTime - cur.at > HUD_GAIN_MS || (kind === 'ammo' && cur.key !== key);
      hudGains[kind] = fresh ? { amount, key, at: elapsedTime, n: 1 } : { ...cur, amount: cur.amount + amount, at: elapsedTime, n: cur.n + 1 };
      gainLog.push({ kind, key, amount, total: hudGains[kind].amount, t: Math.round(elapsedTime) });
      if (gainLog.length > 100) gainLog.shift();
      // The same words for assistive tech, once the run of drops settles.
      clearTimeout(addGain.timer);
      addGain.timer = setTimeout(() => {
        const live = document.getElementById('hud-live');
        const parts = Object.entries(hudGains).filter(([, g]) => g && elapsedTime - g.at <= HUD_GAIN_MS).map(([k, g]) => gainText(k, g));
        if (live && parts.length) live.textContent = parts.join(', ') + '.';
      }, 400);
    }
    const gainText = (kind, g) => kind === 'health' ? `Health +${g.amount}` : kind === 'gold' ? `Gold +${g.amount}` : `${WEAPONS[g.key]?.name || g.key} +${g.amount}`;
    function activeGain(kind) {
      const g = hudGains[kind];
      return g && elapsedTime - g.at <= HUD_GAIN_MS && elapsedTime >= g.at ? g : null;
    }

    // A short title card when a stage begins.
    function drawStageBanner() {
      if (!stageBanner) return;
      const age = performance.now() - stageBanner.at;
      if (age > 2600) { stageBanner = null; return; }
      const alpha = Math.min(1, age / 250, (2600 - age) / 500);
      ctx.globalAlpha = alpha;
      ctx.font = font(700, 26, 'display');
      ctx.textAlign = 'center';
      const w = ctx.measureText(stageBanner.text).width + 36;
      ctx.fillStyle = 'rgba(10,18,29,0.82)';
      // Below the HUD and objective panel, above the player's deck.
      ctx.fillRect(width / 2 - w / 2, 150, w, 40);
      ctx.fillStyle = '#ffe3b8';
      ctx.fillText(stageBanner.text, width / 2, 179);
      ctx.textAlign = 'left';
      ctx.globalAlpha = 1;
    }

    // ---------------------------------------------------------------------
    // HUD. One graphite band: vitals, the equipped weapon with its live
    // magazine, then stage and gold. Everything is read from the player
    // each frame (ammoInClip, reserveAmmo, reload state), so a shot, pickup,
    // switch or finished reload shows at once. The band is drawn on the
    // playfield at the top left; on portrait screens it moves to a strip
    // above the playfield, at a readable size, clear of the action.
    //
    // Magazines: pistol rounds and shotgun shells are one mark per round;
    // rifle ticks are five rounds each (two groups of five ticks, the last
    // one part-filled); the laser is a ten-segment energy cell. Filled marks
    // are solid and spent ones hollow; low ammo turns the marks amber and
    // adds a LOW tag; an empty magazine is struck through with an EMPTY tag.
    const HUD_W = 402;
    const HUD_H = 50;
    const HUD = {
      panel: 'rgba(13,16,20,0.9)', edge: '#3a424b', divider: '#272d34', text: '#eef1f4', muted: '#8f9aa6',
      cyan: '#8adddf', amber: '#f4c37b', amberInk: '#241805', danger: '#ff9f86', spent: '#5c6670', track: '#20262d',
      brass: '#c9a86a', gold: '#f3e7cf'
    };
    // HUD type sizes in HUD units. The band is drawn at device resolution,
    // and these keep the smallest label at about 9 CSS px on a 667 px
    // landscape phone (11 × 0.83) and above 8.5 on a 568 px one.
    const HUD_TYPE = { tag: 10.5, label: 11, name: 13.5, nameMin: 11, stage: 12, reserve: 14 };
    const MAG_KIND = { warden: 'shells', lancer: 'rounds', thorn: 'ticks', eclipse: 'rounds', pistol: 'rounds', shotgun: 'shells', rifle: 'ticks', laser: 'cell' };
    const MAG_PER = { rounds: 1, shells: 1, ticks: 5, cell: 3 };

    // The HUD's view of the player: exact values plus what the marks show.
    function hudModel() {
      const key = player.weapon;
      const weapon = WEAPONS[key];
      const mag = Math.max(0, Math.floor(player.ammoInClip[key] || 0));
      const reserve = Math.max(0, Math.floor(player.reserveAmmo[key] || 0));
      const kind = MAG_KIND[key] || 'rounds';
      const per = MAG_PER[kind];
      const lowAt = Math.max(1, Math.floor(weapon.magazine * 0.25));
      const reloadKey = player.reloading ? (player.reloadWeaponKey || key) : null;
      const progress = reloadKey ? Math.max(0, Math.min(1, 1 - player.reloadTimer / WEAPONS[reloadKey].reloadTime)) : null;
      const slots = Array.from({ length: Math.ceil(weapon.magazine / per) }, (_, i) => Math.max(0, Math.min(1, (mag - i * per) / per)));
      const health = Math.max(0, Math.ceil(player.health));
      return {
        key, name: weapon.name, kind, per, mag, magazine: weapon.magazine, reserve, slots,
        status: mag === 0 ? 'empty' : (mag <= lowAt ? 'low' : 'ok'),
        dry: mag === 0 && reserve === 0,
        reloading: Boolean(reloadKey), progress,
        health, healthStatus: health <= 30 ? 'low' : 'ok',
        gold: player.gold,
        grenades: player.grenades, grenadeMax: GRENADE_MAX,
        stage: playMode === 'quickplay' ? 'QUICKPLAY' : playMode === 'firefight' ? ffHudTag() : `STAGE ${stageIndex + 1}/${STAGES.length}`
      };
    }

    function hudRoundRect(c, x, y, w, h, r) {
      c.beginPath();
      if (c.roundRect) c.roundRect(x, y, w, h, r);
      else c.rect(x, y, w, h);
    }

    // One magazine mark of `kind` in the box (x, y, w, h), `fill` 0..1.
    function drawMagMark(c, kind, x, y, w, h, fill, color) {
      c.lineWidth = 1;
      if (kind === 'rounds') {
        // A round: case with a rounded tip.
        const r = w / 2;
        const path = () => {
          c.beginPath();
          c.moveTo(x, y + h);
          c.lineTo(x, y + r + 1);
          c.arc(x + r, y + r + 1, r, Math.PI, 0);
          c.lineTo(x + w, y + h);
          c.closePath();
        };
        path();
        if (fill > 0) { c.fillStyle = color; c.fill(); c.fillStyle = 'rgba(0,0,0,0.35)'; c.fillRect(x, y + h - 2.5, w, 1); }
        else { c.strokeStyle = HUD.spent; path(); c.stroke(); }
      } else if (kind === 'shells') {
        // A shell: hull over a brass base.
        const base = 3.5;
        if (fill > 0) {
          c.fillStyle = color; hudRoundRect(c, x, y, w, h - base, 2); c.fill();
          c.fillStyle = HUD.brass; c.fillRect(x - 0.5, y + h - base, w + 1, base);
        } else {
          c.strokeStyle = HUD.spent; hudRoundRect(c, x + 0.5, y + 0.5, w - 1, h - base - 0.5, 2); c.stroke();
          c.strokeRect(x, y + h - base + 0.5, w, base - 1);
        }
      } else if (kind === 'ticks') {
        // A tick: dark well, filled from the bottom.
        c.fillStyle = HUD.track; c.fillRect(x, y, w, h);
        if (fill > 0) { c.fillStyle = color; c.fillRect(x, y + h * (1 - fill), w, h * fill); }
        if (fill < 1) { c.strokeStyle = HUD.spent; c.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1); }
      } else {
        // A cell segment: filled from the left.
        c.fillStyle = HUD.track; c.fillRect(x, y, w, h);
        if (fill > 0) { c.fillStyle = color; c.fillRect(x, y, w * fill, h); }
      }
    }

    // The active magazine, in the box (x, y, w, h).
    function drawMagazine(c, m, x, y, w, h) {
      const color = m.status === 'low' ? HUD.amber : (m.kind === 'cell' ? HUD.cyan : HUD.text);
      const n = m.slots.length;
      if (m.kind === 'rounds' || m.kind === 'shells') {
        const markW = m.kind === 'rounds' ? 5 : 9;
        const pitch = Math.min(m.kind === 'rounds' ? 11 : 18, w / n);
        m.slots.forEach((f, i) => drawMagMark(c, m.kind, x + i * pitch + (pitch - markW) / 2, y, markW, h, f, color));
      } else if (m.kind === 'ticks') {
        const tickW = 8, gap = 3, groupGap = 8;
        let tx = x;
        m.slots.forEach((f, i) => {
          if (i && i % 5 === 0) tx += groupGap - gap;
          drawMagMark(c, 'ticks', tx, y, tickW, h, f, color);
          tx += tickW + gap;
        });
      } else {
        const bodyW = Math.min(w, 132) - 4;
        c.strokeStyle = m.status === 'empty' ? HUD.spent : HUD.cyan;
        c.lineWidth = 1;
        hudRoundRect(c, x + 0.5, y + 0.5, bodyW, h - 1, 2);
        c.stroke();
        c.fillStyle = c.strokeStyle;
        c.fillRect(x + bodyW + 1, y + h / 2 - 3, 3, 6);
        const segGap = 2;
        const segW = (bodyW - 4 - segGap * (n - 1)) / n;
        m.slots.forEach((f, i) => drawMagMark(c, 'cell', x + 2.5 + i * (segW + segGap), y + 2.5, segW, h - 5, f, color));
      }
      if (m.status === 'empty') {
        // Struck through: a shape cue, not only a colour.
        c.strokeStyle = HUD.amber;
        c.lineWidth = 1.5;
        c.beginPath();
        c.moveTo(x - 1, y + h);
        c.lineTo(x + Math.min(w, 138), y);
        c.stroke();
      }
    }

    function drawHudTag(c, text, x, y, style) {
      c.font = font(700, HUD_TYPE.tag, 'display');
      const w = c.measureText(text).width + 9;
      if (style === 'solid' || style === 'danger') {
        c.fillStyle = style === 'danger' ? HUD.danger : HUD.amber;
        hudRoundRect(c, x - w, y - 10, w, 13, 2); c.fill();
        c.fillStyle = HUD.amberInk;
      } else {
        c.strokeStyle = HUD.amber; c.lineWidth = 1.2;
        hudRoundRect(c, x - w + 0.5, y - 9.5, w - 1, 12, 2); c.stroke();
        c.fillStyle = HUD.amber;
      }
      c.textAlign = 'center';
      c.fillText(text, x - w / 2, y);
      c.textAlign = 'left';
      return w;
    }

    function drawHUD(c, m, ox, oy, scale) {
      const reduced = effectsReduced();
      c.save();
      c.translate(ox, oy);
      c.scale(scale, scale);
      c.textBaseline = 'alphabetic';
      if ('letterSpacing' in c) c.letterSpacing = '0px';
      // Panel, with a cyan corner tick and two dividers.
      c.fillStyle = HUD.panel;
      hudRoundRect(c, 0, 0, HUD_W, HUD_H, 3); c.fill();
      c.strokeStyle = HUD.edge; c.lineWidth = 1;
      hudRoundRect(c, 0.5, 0.5, HUD_W - 1, HUD_H - 1, 3); c.stroke();
      c.fillStyle = HUD.cyan;
      c.fillRect(0, 0, 14, 2);
      c.fillStyle = HUD.divider;
      c.fillRect(84, 7, 1, HUD_H - 14);
      c.fillRect(298, 7, 1, HUD_H - 14);
      c.fillRect(328, 7, 1, HUD_H - 14);

      // Vitals: cross (warning triangle when low), value, ten segments.
      const lowHp = m.healthStatus === 'low';
      const hpColor = lowHp ? HUD.amber : HUD.text;
      c.fillStyle = lowHp ? HUD.amber : HUD.cyan;
      if (lowHp) {
        c.beginPath(); c.moveTo(16, 8); c.lineTo(22, 20); c.lineTo(10, 20); c.closePath(); c.fill();
        c.fillStyle = HUD.amberInk; c.fillRect(15.25, 12, 1.5, 4.5); c.fillRect(15.25, 17.5, 1.5, 1.5);
      } else {
        c.fillRect(14, 9, 4, 11); c.fillRect(10.5, 12.5, 11, 4);
      }
      c.font = font(600, 19, 'data');
      c.fillStyle = hpColor;
      const hpW = fillData(c, m.health, 27, 22);
      c.font = font(600, HUD_TYPE.label, 'display');
      // A health gain takes the HP label's place for a moment: "+15".
      const hpGain = activeGain('health');
      c.fillStyle = hpGain ? '#8dff8d' : HUD.muted;
      c.fillText(hpGain ? `+${hpGain.amount}` : 'HP', 30 + hpW, 22);
      const segs = 10, segGap = 1.6, barX = 10, barW = 64, segW = (barW - segGap * (segs - 1)) / segs;
      for (let i = 0; i < segs; i++) {
        const f = Math.max(0, Math.min(1, m.health / 10 - i));
        const sx = barX + i * (segW + segGap);
        c.fillStyle = HUD.track; c.fillRect(sx, 31, segW, 8);
        if (f > 0) { c.fillStyle = lowHp ? HUD.amber : HUD.cyan; c.fillRect(sx, 31, segW * f, 8); }
      }

      // Weapon: silhouette, name, tag, magazine or reload, count, reserve.
      const wx = 84;
      const hasIcon = drawWeaponIcon(c, m.key, 'silhouette', wx + 8, 5, 32, 16);
      // The name shares its row with a status tag: it steps down a size or
      // two when both would not fit, never under HUD_TYPE.nameMin.
      const tag = m.reloading ? null : (m.dry ? 'NO AMMO' : (m.status === 'empty' ? 'EMPTY' : (m.status === 'low' ? 'LOW' : null)));
      c.font = font(700, HUD_TYPE.tag, 'display');
      const tagW = tag ? c.measureText(tag).width + 9 + 5 : 0;
      const nameX = wx + (hasIcon ? 46 : 9);
      const name = m.name.toUpperCase();
      if ('letterSpacing' in c) c.letterSpacing = '0.8px';
      let size = HUD_TYPE.name;
      c.font = font(700, size, 'display');
      while (size > HUD_TYPE.nameMin && nameX + c.measureText(name).width > wx + 150 - tagW) { size -= 0.5; c.font = font(700, size, 'display'); }
      c.fillStyle = HUD.text;
      c.fillText(name, nameX, 18);
      if ('letterSpacing' in c) c.letterSpacing = '0px';
      if (!m.reloading) {
        if (m.dry) drawHudTag(c, 'NO AMMO', wx + 150, 18, 'danger');
        else if (m.status === 'empty') {
          c.globalAlpha = reduced ? 1 : 0.75 + 0.25 * Math.sin(performance.now() / 160);
          drawHudTag(c, 'EMPTY', wx + 150, 18, 'solid');
          c.globalAlpha = 1;
        } else if (m.status === 'low') drawHudTag(c, 'LOW', wx + 150, 18, 'outline');
      }
      if (m.reloading) {
        c.font = font(700, HUD_TYPE.label, 'display');
        if ('letterSpacing' in c) c.letterSpacing = '0.6px';
        c.fillStyle = HUD.cyan;
        c.fillText('RELOADING', wx + 9, 39);
        if ('letterSpacing' in c) c.letterSpacing = '0px';
        const bx = wx + 72, bw = 76;
        c.fillStyle = HUD.track; c.fillRect(bx, 31, bw, 6);
        c.fillStyle = HUD.cyan; c.fillRect(bx, 31, bw * m.progress, 6);
        c.fillStyle = HUD.text; c.fillRect(bx + bw * m.progress - 1, 29, 2, 10);
      } else if (activeGain('ammo')) {
        // An ammo gain takes the magazine row for a moment: "RIFLE +10".
        const g = activeGain('ammo');
        c.fillStyle = 'rgba(119,221,255,0.14)';
        hudRoundRect(c, wx + 7, 25, 144, 16, 3); c.fill();
        c.font = font(700, 13, 'display');
        if ('letterSpacing' in c) c.letterSpacing = '0.6px';
        c.fillStyle = AMMO_COLOR[g.key] || HUD.cyan;
        c.fillText(`${(WEAPONS[g.key]?.name || g.key).toUpperCase()} +${g.amount}`, wx + 12, 38);
        if ('letterSpacing' in c) c.letterSpacing = '0px';
      } else {
        drawMagazine(c, m, wx + 9, 26, 140, 14);
      }
      // Exact count, then reserve with its ammo glyph.
      c.font = font(600, 19, 'data');
      c.fillStyle = m.status === 'ok' ? HUD.text : HUD.amber;
      fillData(c, m.mag, wx + 206, 21, 'right');
      const glyph = m.reserve > 0 ? 'ammo' : 'ammoEmpty';
      if (!drawWeaponIcon(c, m.key, glyph, wx + 160, 28, 8, 13)) {
        drawMagMark(c, m.kind === 'cell' ? 'ticks' : m.kind, wx + 161, 29, m.kind === 'shells' ? 7 : 5, 11, m.reserve > 0 ? 1 : 0, m.kind === 'cell' ? HUD.cyan : HUD.text);
      }
      c.font = font(600, HUD_TYPE.reserve, 'data');
      c.fillStyle = m.reserve > 0 ? '#c9d2db' : HUD.amber;
      fillData(c, m.reserve, wx + 206, 40, 'right');

      // Grenades: a glyph (hollow and amber when out) over the stock.
      const gx = 298;
      const out = m.grenades === 0;
      drawGrenadeGlyph(c, gx + 6, 4, 18, !out, out ? HUD.amber : HUD.text);
      c.font = font(600, 15, 'data');
      c.fillStyle = out ? HUD.amber : HUD.text;
      fillData(c, m.grenades, gx + 15, 40, 'center');

      // Status: stage, then gold.
      const sx = 328;
      c.font = font(700, HUD_TYPE.stage, 'display');
      if ('letterSpacing' in c) c.letterSpacing = '0.8px';
      // A gold gain takes the stage label for a moment: "GOLD +12".
      const goldGain = activeGain('gold');
      c.fillStyle = goldGain ? HUD.gold : HUD.cyan;
      c.fillText(goldGain ? `GOLD +${goldGain.amount}` : m.stage, sx + 9, 18);
      if ('letterSpacing' in c) c.letterSpacing = '0px';
      // Credit chip: a small hexagon.
      const hx = sx + 14, hy = 34.5, hr = 5.5;
      c.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = Math.PI / 6 + i * Math.PI / 3;
        c[i ? 'lineTo' : 'moveTo'](hx + hr * Math.cos(a), hy + hr * Math.sin(a));
      }
      c.closePath();
      c.fillStyle = '#2b2418'; c.fill();
      c.strokeStyle = HUD.brass; c.lineWidth = 1.2; c.stroke();
      c.fillStyle = HUD.brass; c.fillRect(hx - 1, hy - 2.5, 2, 5);
      c.font = font(600, 15, 'data');
      c.fillStyle = HUD.gold;
      fillData(c, m.gold, sx + 24, 40);
      c.restore();
    }

    // Where the HUD goes: on the playfield, or the portrait strip.
    const hudStrip = document.getElementById('hud-strip');
    const hudStripCtx = hudStrip.getContext('2d');
    const portraitView = window.matchMedia('(orientation: portrait)');
    // The touch Grenade button shows the same stock.
    const grenadeButton = document.getElementById('grenade-btn');
    const grenadeCount = grenadeButton?.querySelector('.grenade-count');
    let shownGrenades = null;
    function syncGrenadeButton(n) {
      if (!grenadeButton || n === shownGrenades) return;
      shownGrenades = n;
      grenadeCount.textContent = String(n);
      grenadeButton.toggleAttribute('data-empty', n === 0);
      grenadeButton.setAttribute('aria-label', n === 0 ? 'Grenade, none left' : `Grenade, ${n} left`);
    }
    function renderHud() {
      const m = hudModel();
      syncHudReadout(m);
      syncGrenadeButton(m.grenades);
      syncEquipmentControls();
      // Always the overlay canvas, at device resolution: over the playfield's
      // top left in landscape, above the playfield in portrait.
      if (hudStrip.hidden) hudStrip.hidden = false;
      if (!portraitView.matches) {
        const box = hudStrip.getBoundingClientRect();
        const field = canvas.getBoundingClientRect();
        hudBandPx = field.height ? Math.ceil((box.bottom - field.top) * height / field.height) + 2 : CAMERA.hudPx;
      } else hudBandPx = 0;
      const dpr = Math.min(3, window.devicePixelRatio || 1);
      const w = Math.max(1, Math.round(hudStrip.clientWidth * dpr));
      const h = Math.max(1, Math.round(w * HUD_H / HUD_W));
      if (hudStrip.width !== w || hudStrip.height !== h) { hudStrip.width = w; hudStrip.height = h; }
      hudStripCtx.clearRect(0, 0, w, h);
      drawHUD(hudStripCtx, m, 0, 0, w / HUD_W);
    }
    function hideHud() {
      if (!hudStrip.hidden) hudStrip.hidden = true;
      hudLast = null;
    }

    // Exact counts for assistive tech: a full readout the playfield points
    // to (aria-describedby), and short announcements on changes that matter.
    const hudReadout = document.getElementById('hud-readout');
    const hudLive = document.getElementById('hud-live');
    let hudLast = null;
    function syncHudReadout(m) {
      const text = `Health ${m.health} percent. ${m.name}: ${m.mag} of ${m.magazine} in the magazine, ${m.reserve} in reserve` +
        `${m.reloading ? `, reloading ${Math.round(m.progress * 100)} percent` : ''}. ${m.grenades === 1 ? '1 grenade' : `${m.grenades} grenades`}. ${m.gold} gold. ${m.stage === 'QUICKPLAY' ? 'Quickplay' : m.stage.replace('STAGE ', 'Stage ').replace('WAVE ', 'FIREFIGHT wave ').replace('/', ' of ')}.`;
      if (hudReadout.textContent !== text) hudReadout.textContent = text;
      const prev = hudLast;
      hudLast = { key: m.key, status: m.status, reloading: m.reloading, dry: m.dry, low: m.healthStatus, grenades: m.grenades };
      if (!prev) return;
      let say = '';
      if (prev.key !== m.key) say = `${m.name}: ${m.mag} in the magazine, ${m.reserve} in reserve.`;
      else if (prev.reloading && !m.reloading && m.mag > 0) say = `Reloaded: ${m.mag} rounds.`;
      else if (m.dry && !prev.dry) say = 'Out of ammo.';
      else if (m.status !== prev.status && m.status === 'empty' && !m.reloading) say = 'Magazine empty. Reload.';
      else if (m.status !== prev.status && m.status === 'low') say = `Low ammo: ${m.mag} left.`;
      else if (m.healthStatus !== prev.low && m.healthStatus === 'low') say = `Health low: ${m.health} percent.`;
      else if (m.grenades === 0 && prev.grenades > 0) say = 'Last grenade thrown.';
      if (say) hudLive.textContent = hudLive.textContent === say ? `${say}​` : say;
    }
    window.commandoHud = { model: hudModel, readout: () => hudReadout.textContent, live: () => hudLive.textContent, font: FONT,
      fonts: () => ({ smallest: HUD_TYPE.tag, name: HUD_TYPE.name, reserve: HUD_TYPE.reserve, numbers: 19 }) };

    // Native menu controls sit over the Canvas, sharing the game's keyboard
    // selection indices and shop actions with the touch controls.
    const menuLayer = document.getElementById('game-menu');
    let menuMode;
    let menuRows = [];
    let shopGold;
    let shopStatus;

    function element(tag, className, value) {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (value) node.textContent = value;
      return node;
    }

    function selectedRow() {
      if (gameState === 'start') return startMenuSelection;
      if (gameState === 'menu') return mainMenuSelection;
      if (gameState === 'settings') return settingsSelection;
      if (gameState === 'shop') return menuSelection;
      if (gameState === 'map') return mapRow;
      if (gameState === 'ffsetup') return ffSetup.row;
      if (gameState === 'gameover') return endSelection;
      if (gameState === 'credits') return 0;
      return 0;
    }

    function selectRow(index, preview = true) {
      if (gameState === 'start') startMenuSelection = index;
      if (gameState === 'menu') mainMenuSelection = index;
      if (gameState === 'settings') settingsSelection = index;
      if (gameState === 'shop') menuSelection = index;
      if (gameState === 'map') {
        mapRow = index;
        if (index < STAGES.length) mapPick = index;
      }
      if (gameState === 'ffsetup') {
        ffSetup.row = index;
        if (preview && index < ffMaps.length) ffSetup.dest = ffMaps[index].id;
      }
      if (gameState === 'gameover') endSelection = index;
    }

    // Waypoint status for the campaign: cleared, available or locked.
    function waypointStatus(stage) {
      if (campaign.cleared.includes(stage.id)) return 'cleared';
      return campaign.unlocked.includes(stage.id) ? 'available' : 'locked';
    }

    function unlockCondition(stage) {
      const previous = STAGES[stageOrder(stage.id) - 1];
      return previous ? `Clear ${previous.name} in the campaign to unlock.` : '';
    }

    let mapParts = null;
    function buildStarMap(panel) {
      const body = element('div', 'map-body');
      const chart = element('div', 'star-map');
      const plane = element('div', 'map-plane');
      const art = element('img', 'star-map-art');
      art.alt = '';
      art.decoding = 'async';
      // Without the backdrop the waypoints become a plain list over the title art.
      art.addEventListener('load', () => chart.classList.add('has-art'));
      art.addEventListener('error', () => {
        chart.classList.add('no-art');
        if (menuView?.panel === panel) {
          menuLayer.classList.add('map-fallback');
          fitMenu();
        }
      });
      art.src = 'assets/ui/star-map-campaign.webp';
      plane.append(art);
      const svgNS = 'http://www.w3.org/2000/svg';
      const route = document.createElementNS(svgNS, 'svg');
      route.setAttribute('class', 'map-route');
      route.setAttribute('viewBox', '0 0 100 100');
      route.setAttribute('preserveAspectRatio', 'none');
      route.setAttribute('aria-hidden', 'true');
      const segments = [];
      for (let i = 1; i < STAGES.length; i++) {
        const line = document.createElementNS(svgNS, 'line');
        const [x1, y1] = STAGES[i - 1].map;
        const [x2, y2] = STAGES[i].map;
        line.setAttribute('x1', x1 * 100); line.setAttribute('y1', y1 * 100);
        line.setAttribute('x2', x2 * 100); line.setAttribute('y2', y2 * 100);
        line.setAttribute('vector-effect', 'non-scaling-stroke');
        route.append(line);
        segments.push(line);
      }
      plane.append(route);
      const list = element('ol', 'waypoints');
      list.setAttribute('aria-label', 'Waypoints');
      STAGES.forEach((stage, i) => {
        const item = element('li');
        const row = addMenuRow(item, stage.name, i, true);
        row.classList.add('waypoint');
        // Positions and planet sizes are measured on the map art itself.
        const [x, y, r, side] = stage.map;
        row.style.setProperty('--x', `${x * 100}%`);
        row.style.setProperty('--y', `${y * 100}%`);
        row.style.setProperty('--r', String(r));
        row.dataset.side = side;
        // The ring frames the planet; only the label carries a background.
        const label = element('span', 'wp-label');
        label.append(...row.childNodes);
        row.append(element('span', 'wp-marker'), label);
        list.append(item);
      });
      plane.append(list);
      chart.append(plane);
      const side = element('div', 'map-side');
      const brief = element('article', 'map-brief');
      brief.id = 'map-brief';
      brief.setAttribute('aria-live', 'polite');
      const briefName = element('h3');
      const briefStatus = element('p', 'map-status');
      const briefObjective = element('p', 'map-objective');
      const briefText = element('p', 'map-text');
      brief.append(briefName, briefStatus, briefObjective, briefText);
      const actions = element('div', 'menu-options map-actions');
      // Campaign Continue is the amber primary action; Quickplay is a
      // separate cyan-outlined run that never touches campaign progress.
      addMenuRow(actions, 'Continue', STAGES.length, true).classList.add('action-campaign');
      addMenuRow(actions, 'Quickplay', STAGES.length + 1, true).classList.add('action-quickplay');
      // FIREFIGHT: wave survival on a seeded arena, open once a destination's campaign stage is cleared.
      addMenuRow(actions, 'FIREFIGHT', STAGES.length + 2, true).classList.add('action-firefight');
      const back = addMenuRow(element('div'), 'Back', STAGES.length + 3, false);
      back.classList.add('action-back');
      const notice = element('p', 'map-notice');
      notice.setAttribute('role', 'status');
      side.append(brief, actions, notice);
      body.append(chart, side);
      panel.append(body);
      // Back stays in view whatever the layout; on a screen too small for
      // the whole map, the waypoints and the mission details are two tabs.
      const footer = element('div', 'menu-options map-footer');
      footer.append(back);
      panel.append(footer);
      // Tabbed, the campaign's Continue joins Back in the footer: the
      // primary action never sits on a later page.
      const cont = actions.firstElementChild;
      const mission = { label: 'Mission', host: side, items: [brief, ...actions.children] };
      const mapTab = { label: 'Map', host: chart, items: [chart] };
      const landscape = matchMedia('(orientation: landscape)');
      const compactLandscape = matchMedia('(orientation: landscape) and (max-height: 560px)');
      setupViews(panel, { tabs: [mapTab, mission], merge: true, tabsLabel: 'Star map', tabsBefore: body, pagerBefore: footer,
        onLayout: merged => {
          (merged && !compactLandscape.matches ? actions : footer).prepend(cont);
          mission.items = [brief, ...actions.children];
          // If a tab is too short for the chart's touch targets, page the
          // destinations over the same artwork. Failed art uses that list too.
          const listTab = !merged && (chart.classList.contains('no-art') ||
            (landscape.matches ? compactLandscape.matches : menuLayer.clientHeight < 400));
          chart.classList.toggle('as-list', listTab);
          for (const li of list.children) li.hidden = false;
          mapTab.items = listTab ? [...list.children] : [chart];
        } });
      mapParts = { segments, briefName, briefStatus, briefObjective, briefText, notice };
    }

    function syncStarMap() {
      // The picked waypoint (and the campaign's next stage) warm first, so
      // a Quickplay or Continue usually finds its art already loaded.
      if (campaign.unlocked.includes(STAGES[mapPick]?.id)) warmStageArt(STAGES[mapPick].id);
      if (campaign.entry?.stage) warmStageArt(campaign.entry.stage);
      const statusText = { cleared: 'Cleared', available: 'Available', locked: 'Locked' };
      STAGES.forEach((stage, i) => {
        const { row, value } = menuRows[i];
        const status = waypointStatus(stage);
        const next = campaign.entry?.stage === stage.id;
        row.dataset.status = status;
        row.dataset.next = String(next);
        row.setAttribute('aria-pressed', String(i === mapPick));
        const picked = i === mapPick;
        // Every state is written out, not only coloured.
        // The status word always shows; Next and Selected drop on narrow maps,
        // where the ring and the briefing carry them.
        const extra = (next ? ' · Next' : '') + (picked ? ' · Selected' : '');
        value.replaceChildren(element('span', 'wp-status', (status === 'locked' ? '🔒 ' : status === 'cleared' ? '✓ ' : '') + statusText[status]),
          ...(extra ? [element('span', 'wp-extra', extra)] : []));
        // Spoken state: name, status and, when locked, how to unlock it.
        row.setAttribute('aria-label', `${stage.name}. ${statusText[status]}${next ? ', next campaign stop' : ''}${picked ? ', selected' : ''}. ${status === 'locked' ? unlockCondition(stage) : ''}`.trim());
      });
      mapParts.segments.forEach((line, i) => line.setAttribute('class', campaign.unlocked.includes(STAGES[i + 1].id) ? 'open' : 'locked'));
      const picked = STAGES[mapPick];
      const status = waypointStatus(picked);
      mapParts.briefName.textContent = picked.name;
      mapParts.briefStatus.textContent = status === 'locked' ? `Locked · ${unlockCondition(picked)}` : statusText[status];
      mapParts.briefObjective.textContent = status === 'locked' ? '' : picked.objective;
      mapParts.briefText.textContent = status === 'locked' ? '' : picked.briefing;
      const entry = campaign.entry;
      const complete = STAGES.every(stage => campaign.cleared.includes(stage.id));
      const cont = menuRows[STAGES.length];
      cont.name.textContent = entry ? `Continue · ${stageById(entry.stage).name}` : (complete ? 'Replay campaign' : 'Start campaign');
      const kit = entry && sharedKit(entry.checkpoint?.loadout || entry.loadout);
      cont.value.textContent = entry ? `${entry.checkpoint ? 'Checkpoint · ' : ''}${WEAPONS[kit.weapon].name} · ${kit.health}% · ${kit.gold} G` : 'From Space Station';
      const quick = menuRows[STAGES.length + 1];
      const locked = status === 'locked';
      quick.row.setAttribute('aria-label', `Quickplay · ${picked.name}`);
      quick.value.textContent = locked ? 'Locked' : 'Standalone loadout';
      quick.row.setAttribute('aria-disabled', String(locked));
      const fire = menuRows[STAGES.length + 2];
      const fireOpen = firefightOpen(picked.id);
      const best = ffRecord('survival', picked.id);
      fire.row.setAttribute('aria-label', `FIREFIGHT · ${picked.name}`);
      fire.value.textContent = !FF ? 'Unavailable' : !fireOpen ? 'Locked · clear this mission first' : best ? `${FF.WAVE_COUNT} waves · best ${best.bestWaves}/${FF.WAVE_COUNT}` : `${FF.WAVE_COUNT} waves · seeded arena`;
      fire.row.setAttribute('aria-disabled', String(!fireOpen));
      mapParts.notice.textContent = preparing ? preparingText() : storageNotice;
    }

    // ---- FIREFIGHT setup screen. Two views: Destination (the preview and the
    // map list) and Game type (the three types and what each is).
    // The preview stays beside both views in landscape. The fitter pages
    // their rows while Start and Back stay in the footer.
    let ffParts = null;
    const ffPreviewFailed = new Set();
    function buildFirefightSetup(panel) {
      const body = element('div', 'ff-body');
      const controls = element('div', 'ff-controls');
      const where = element('section', 'ff-col ff-where');
      const preview = element('figure', 'ff-preview');
      const frame = element('div', 'ff-frame');
      frame.setAttribute('role', 'img');
      const layers = element('div', 'ff-layers');
      const lock = element('p', 'ff-lock');
      const missing = element('p', 'ff-missing');
      frame.append(layers, missing, lock);
      const caption = element('figcaption', 'ff-caption');
      preview.append(frame, caption);
      const destHead = element('h3', 'ff-head', 'Destination');
      const dests = element('div', 'menu-options ff-dests');
      dests.setAttribute('role', 'group');
      dests.setAttribute('aria-label', 'Destination');
      ffMaps.forEach((stage, i) => {
        const row = addMenuRow(dests, stage.name, i, true);
        row.classList.add('ff-dest');
        row.dataset.map = stage.id;
      });
      where.append(destHead, dests);
      const how = element('section', 'ff-col ff-how');
      const typeHead = element('h3', 'ff-head', 'Game type');
      const types = element('div', 'menu-options ff-types');
      types.setAttribute('role', 'group');
      types.setAttribute('aria-label', 'Game type');
      FF_TYPES.forEach((type, i) => {
        const row = addMenuRow(types, type.name, FF_ROW.types + i, true);
        row.classList.add('ff-type');
        row.dataset.type = type.id;
        row.dataset.ready = String(type.ready);
      });
      const typeText = element('p', 'ff-type-text');
      typeText.id = 'ff-type-text';
      const status = element('p', 'ff-status');
      status.id = 'ff-status';
      const notice = element('p', 'map-notice ff-notice');
      notice.setAttribute('role', 'status');
      how.append(typeHead, types, typeText, status, notice);
      controls.append(where, how);
      body.append(preview, controls);
      panel.append(body);
      const footer = element('div', 'menu-options ff-footer');
      const back = addMenuRow(footer, 'Back', FF_ROW.back, false);
      back.classList.add('ff-back');
      const start = addMenuRow(footer, 'Start', FF_ROW.start, true);
      start.classList.add('primary', 'ff-start');
      start.setAttribute('aria-describedby', 'ff-status');
      panel.append(footer);
      const destRows = [...dests.children];
      const typeRows = [...types.children];
      setupViews(panel, {
        tabs: [{ label: 'Destination', host: where, items: [destHead, ...destRows] }, { label: 'Game type', host: how, items: [typeHead, ...typeRows, typeText, status] }],
        merge: true, tabsLabel: 'FIREFIGHT setup', tabsBefore: body, pagerAt: controls
      });
      ffParts = { frame, layers, lock, missing, caption, typeText, status, notice, start, shown: null };
    }

    // The preview: the destination's art, bottom layer first. A base layer
    // that fails shows a labelled stand-in; a failed overlay is just left out.
    function showFirefightPreview(stage) {
      const P = ffParts;
      if (P.shown === stage.id) return;
      P.shown = stage.id;
      const srcs = stage.stage ? [FF.mapPath(stage.id, 'preview')] : FF_PREVIEW[stage.id] || [];
      const fail = () => { P.frame.classList.add('no-art'); P.frame.classList.remove('has-art'); };
      P.frame.classList.remove('has-art', 'no-art');
      P.layers.replaceChildren();
      if (!srcs.length || ffPreviewFailed.has(srcs[0])) { fail(); return; }
      srcs.forEach((src, i) => {
        const img = element('img', 'ff-layer');
        img.alt = '';
        img.decoding = 'async';
        img.draggable = false;
        img.src = versioned(src).href;
        P.layers.append(img);
        img.decode().then(() => {
          if (i === 0 && img.parentElement === P.layers) P.frame.classList.add('has-art');
        }, () => {
          const current = img.parentElement === P.layers;
          img.remove();
          if (i === 0 && current) {
            ffPreviewFailed.add(src);
            fail();
          }
        });
      });
    }

    function syncFirefightSetup() {
      const P = ffParts;
      const stage = ffMapById(ffSetup.dest);
      const type = ffTypeById(ffSetup.type);
      const open = firefightOpen(stage.id);
      if (open && !stage.stage) warmStageArt(stage.id);
      ffMaps.forEach((s, i) => {
        const { row, value } = menuRows[i];
        const isOpen = firefightOpen(s.id);
        const best = ffRecord(ffSetup.type, s.id);
        const picked = s.id === stage.id;
        row.dataset.status = isOpen ? 'open' : 'locked';
        row.setAttribute('aria-pressed', String(picked));
        value.textContent = !isOpen ? '🔒 Locked' : best ? ffBestText(ffSetup.type, best, true) : 'Open';
        row.setAttribute('aria-label', `${s.name}. ${isOpen ? 'Open' : 'Locked'}${picked ? ', selected' : ''}.${isOpen ? '' : ' ' + firefightLockText(s)}`);
      });
      FF_TYPES.forEach((t, i) => {
        const { row, value } = menuRows[FF_ROW.types + i];
        const picked = t.id === type.id;
        row.setAttribute('aria-pressed', String(picked));
        value.textContent = !t.ready ? 'Coming in the next pass' : t.id === 'ctf' ? `First to ${FF_RULES.ctf?.CAPTURES ?? 3}` : t.id === 'infiltrate' ? `${FF_RULES.infiltrate?.TARGETS ?? 3} targets` : `${FF?.WAVE_COUNT || 5} waves`;
        row.setAttribute('aria-label', `${t.name}. ${t.ready ? 'Available' : 'Coming in the next pass, not playable yet'}${picked ? ', selected' : ''}.`);
      });
      showFirefightPreview(stage);
      P.frame.dataset.locked = String(!open);
      P.frame.setAttribute('aria-label', `Representative view of the ${stage.name} arena${open ? '' : ', locked'}`);
      // Long and short wordings: the short ones fit a phone on its side.
      const both = (el, long, short) => el.replaceChildren(...(long ? [element('span', 'ff-long', long), element('span', 'ff-short', short)] : []));
      both(P.lock, open ? '' : `🔒 Locked · ${firefightLockText(stage)}`, `🔒 Locked · clear ${stage.name} first`);
      P.missing.textContent = `${stage.name} · preview unavailable`;
      both(P.caption, `Representative of the ${stage.name} arena · the layout is seeded fresh each run`, stage.name);
      P.typeText.textContent = type.text() + (type.ready ? '' : ' Coming in the next pass.');
      const block = firefightBlock();
      const best = ffRecord(type.id, stage.id);
      P.status.textContent = block === 'Locked' ? `${stage.name} is locked. ${firefightLockText(stage)}`
        : block === 'Coming in the next pass' ? `${type.name} is coming in the next pass. Choose Survival Waves to play now.`
        : block ? `${block}.`
        : `${type.name} on ${stage.name}${best ? ` · ${ffBestText(type.id, best)}` : ''} · campaign progress unchanged`;
      P.status.dataset.blocked = String(Boolean(block));
      P.start.setAttribute('aria-disabled', String(Boolean(block)));
      menuRows[FF_ROW.start].value.textContent = block || `${type.name} · ${stage.name}`;
      P.notice.textContent = preparing ? preparingText() : '';
    }

    function addMenuRow(parent, label, index, detail) {
      const row = element('button', 'menu-row');
      row.type = 'button';
      const name = element('span', '', label);
      row.append(name);
      const value = detail ? element('span', 'menu-detail') : null;
      if (value) row.append(value);
      row.addEventListener('focus', () => {
        // Fitting a tab can restore focus to a different destination row.
        // Keep the chosen map until a deliberate selection or arrow move.
        selectRow(index, false);
        syncMenu();
      });
      row.addEventListener('click', () => {
        selectRow(index);
        handleMenuInput({ key: 'Enter' });
      });
      parent.append(row);
      menuRows[index] = { row, name, value };
      return row;
    }

    // ---------------------------------------------------------------------
    // Menu views: nothing in a menu scrolls. A screen declares its views
    // (tabs) and the items in each; the fitter measures the real space
    // (after fonts load, on resize and rotation) and shows each view one
    // page at a time, as many items per page as fit. A `merge` screen shows
    // every view at once when that fits (the Armory's two columns on a wide
    // screen) and becomes tabs when it doesn't. Fixed parts (heading, tabs,
    // page controls, Back) always stay in view. Keyboard selection, taps
    // and focus move the view to the selected row; tab and page changes are
    // announced once.
    let menuView = null;
    function menuAnnounce(text) {
      const live = menuLayer.querySelector('.menu-live');
      if (live) live.textContent = live.textContent === text ? `${text}​` : text;
    }
    function setupViews(panel, spec) {
      const live = element('p', 'visually-hidden menu-live');
      live.setAttribute('aria-live', 'polite');
      live.setAttribute('aria-atomic', 'true');
      menuLayer.append(live);
      // (Tabs are kept as given, so a layout hook can update their items.)
      const view = { panel, tabs: spec.tabs.map(t => Object.assign(t, { bounds: [0], page: 0 })), active: 0, merge: Boolean(spec.merge), merged: Boolean(spec.merge), label: spec.label || 'Page', onLayout: spec.onLayout };
      if (spec.tabs.length > 1) {
        const bar = element('div', 'menu-tabs');
        bar.setAttribute('role', 'tablist');
        bar.setAttribute('aria-label', spec.tabsLabel || 'Sections');
        view.tabs.forEach((tab, i) => {
          const b = element('button', 'menu-tab', tab.label);
          b.type = 'button';
          b.setAttribute('role', 'tab');
          b.addEventListener('click', event => { event.stopPropagation(); showTab(i, true, true); });
          tab.button = b;
          bar.append(b);
        });
        (spec.tabsAt || panel).insertBefore(bar, spec.tabsBefore || null);
        view.tabBar = bar;
      }
      const nav = element('div', 'menu-pager');
      const prev = element('button', 'system-button pager-prev', '‹ Previous');
      const next = element('button', 'system-button pager-next', 'Next ›');
      const where = element('span', 'pager-status');
      prev.type = next.type = 'button';
      prev.addEventListener('click', event => { event.stopPropagation(); turnPage(-1, true); });
      next.addEventListener('click', event => { event.stopPropagation(); turnPage(1, true); });
      nav.append(prev, where, next);
      (spec.pagerAt || panel).insertBefore(nav, spec.pagerBefore || null);
      Object.assign(view, { nav, prev, next, where });
      menuView = view;
      renderMenuView();
    }
    // A tab's pages: `bounds` holds each page's first item (pages are
    // measured one by one, so a page of tall sections holds fewer).
    function viewPages(tab) { return Math.max(1, tab.bounds.length); }
    function pageOf(tab, j) { let p = 0; while (p + 1 < tab.bounds.length && tab.bounds[p + 1] <= j) p++; return p; }
    function onPage(tab, j, page = tab.page) { return j >= tab.bounds[page] && j < (tab.bounds[page + 1] ?? tab.items.length); }
    function renderMenuView() {
      const v = menuView;
      if (!v) return;
      v.panel.classList.toggle('views-merged', v.merged);
      v.panel.classList.toggle('views-tabbed', !v.merged && v.tabs.length > 1);
      v.tabs.forEach((tab, i) => {
        const on = v.merged || i === v.active;
        tab.host?.toggleAttribute('hidden', !on);
        tab.items.forEach((el, j) => { el.hidden = !on || (!v.merged && !onPage(tab, j)); });
        // A group box (a Credits section) shows only while one of its items does.
        for (const group of new Set(tab.items.map(el => el.parentElement).filter(g => g?.classList.contains('view-group')))) group.hidden = [...group.children].every(c => c.hidden);
        if (tab.button) { tab.button.setAttribute('aria-selected', String(i === v.active)); tab.button.tabIndex = i === v.active ? 0 : -1; }
      });
      if (v.tabBar) v.tabBar.hidden = v.merged;
      const tab = v.tabs[v.active], pages = v.merged ? 1 : viewPages(tab);
      // A tab holding the star chart sizes the chart to the room left for it.
      v.panel.style.removeProperty('--view-room');
      if (!v.merged && tab.host?.classList.contains('star-map') && !tab.host.classList.contains('as-list')) {
        const cs = getComputedStyle(menuLayer);
        const room = menuLayer.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
        const fixed = v.panel.offsetHeight - tab.host.offsetHeight;
        v.panel.style.setProperty('--view-room', `${Math.max(120, Math.floor(room - fixed - 2))}px`);
        // Once more, with the chart at its new size.
        const fixed2 = v.panel.offsetHeight - tab.host.offsetHeight;
        v.panel.style.setProperty('--view-room', `${Math.max(120, Math.floor(room - fixed2 - 2))}px`);
      }
      v.nav.hidden = pages <= 1;
      v.where.textContent = `${v.label} ${tab.page + 1} of ${pages}`;
      v.prev.setAttribute('aria-disabled', String(tab.page <= 0));
      v.next.setAttribute('aria-disabled', String(tab.page >= pages - 1));
    }
    // Does the panel fit the menu layer's content box, with nothing spilling?
    function menuOverflows() {
      const layer = menuLayer, cs = getComputedStyle(layer);
      const room = layer.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const panel = layer.querySelector('.menu-panel');
      if (!panel) return false;
      return panel.offsetHeight > room + 0.5 || layer.scrollHeight > layer.clientHeight + 0.5 || layer.scrollWidth > layer.clientWidth + 0.5 || panel.scrollWidth > panel.clientWidth + 1;
    }
    // Pages for the active tab, greedily: each takes as many items as fit.
    function paginate(tab) {
      tab.bounds = [];
      let start = 0;
      while (start < tab.items.length) {
        tab.bounds.push(start);
        tab.page = tab.bounds.length - 1;
        let end = start + 1;
        // Grow the page while the next item still fits.
        const probe = e => { tab.bounds[tab.page + 1] = e; renderMenuView(); return !menuOverflows(); };
        while (end < tab.items.length && probe(end + 1)) end++;
        tab.bounds.length = tab.page + 1;
        // A heading never ends a page: it moves to the next one with its lines.
        if (end < tab.items.length && end - start > 1 && /^H[1-6]$/.test(tab.items[end - 1].tagName)) end--;
        start = end;
      }
      if (!tab.bounds.length) tab.bounds = [0];
    }
    function fitMenu() {
      const v = menuView;
      if (menuLayer.hidden) return;
      // Re-fitting (a rotation, a page that changed the panel's height)
      // keeps the item at the top of the current page in view.
      const keep = v && !v.merged ? v.tabs[v.active].items[v.tabs[v.active].bounds[v.tabs[v.active].page]] : null;
      // One tier: everything at once if `merge` allows, else the active
      // view in measured pages. Returns [fits, pages].
      const tryTier = compact => {
        menuLayer.classList.toggle('menu-compact', compact);
        if (!v) return [!menuOverflows(), 1];
        if (v.merge) {
          v.merged = true; v.onLayout?.(true); v.tabs.forEach(t => { t.bounds = [0]; t.page = 0; }); renderMenuView();
          if (!menuOverflows()) return [true, 0];
          v.merged = false; v.onLayout?.(false);
        }
        const tab = v.tabs[v.active];
        paginate(tab);
        // Every page must fit on its own.
        let fits = true;
        for (let p = 0; p < tab.bounds.length; p++) { tab.page = p; renderMenuView(); if (menuOverflows()) fits = false; }
        tab.page = 0;
        return [fits, tab.bounds.length];
      };
      // The regular layout unless the compact one needs fewer pages.
      const [fitsA, pagesA] = tryTier(false);
      const [fitsB, pagesB] = tryTier(true);
      if (fitsA && (pagesA <= pagesB || !fitsB)) tryTier(false);
      if (v && !v.merged) {
        const tab = v.tabs[v.active], at = keep ? tab.items.indexOf(keep) : -1;
        tab.page = at >= 0 ? pageOf(tab, at) : Math.min(tab.page, viewPages(tab) - 1);
        renderMenuView();
      }
      menuLayer.scrollTop = 0;
      menuLayer.scrollLeft = 0;
      // The selected row is brought into view only when focus is on it (not
      // on a tab or page control the player is using).
      if (!document.activeElement?.closest?.('.menu-pager, .menu-tabs')) revealRow(selectedRow(), false);
      // Focus that a re-fit hid (a rotation) goes to the selected row, else the first visible control.
      const active = document.activeElement;
      if (!active || active === document.body || (menuLayer.contains(active) && !isShown(active))) {
        const row = menuRows[selectedRow()]?.row;
        if (row && isShown(row) && !row.disabled) row.focus({ preventScroll: true });
        else menuLayer.querySelector('.menu-panel button:not([hidden])')?.focus({ preventScroll: true });
      }
    }
    function showTab(i, announce = false, focusFirst = false) {
      const v = menuView;
      if (!v || i === v.active && !v.merged && !focusFirst) return;
      v.active = i;
      if (!v.merged) {
        const tab = v.tabs[i];
        paginate(tab);
        tab.page = 0;
        renderMenuView();
      }
      if (announce) menuAnnounce(`${v.tabs[i].label} tab${v.merged ? '' : viewPages(v.tabs[i]) > 1 ? `, ${v.label.toLowerCase()} 1 of ${viewPages(v.tabs[i])}` : ''}`);
      if (focusFirst) focusFirstVisible();
    }
    function turnPage(step, focus = false) {
      const v = menuView;
      if (!v || v.merged) return false;
      const tab = v.tabs[v.active], pages = viewPages(tab), page = tab.page + step;
      if (page < 0 || page >= pages) return false;
      tab.page = page;
      renderMenuView();
      uiCue('tick');
      menuAnnounce(`${v.label} ${page + 1} of ${pages}`);
      if (focus) {
        // Focus stays on the button pressed while it still works, else the other one.
        // The selection is left alone (paging the waypoints never picks one).
        const btn = step > 0 ? v.next : v.prev;
        (btn.getAttribute('aria-disabled') === 'true' ? (step > 0 ? v.prev : v.next) : btn).focus({ preventScroll: true });
      }
      return true;
    }
    const isShown = el => Boolean(el && el.getClientRects().length && !el.closest('[hidden]'));
    function focusFirstVisible() {
      const first = menuRows.findIndex(r => r && isShown(r.row) && !r.row.disabled);
      if (first >= 0) { selectRow(first, false); syncMenu(); menuRows[first].row.focus({ preventScroll: true }); }
      else menuView?.tabs[menuView.active].button?.focus({ preventScroll: true });
    }
    // Bring the selected row into view: its tab, then its page.
    function revealRow(index, announce = true) {
      const v = menuView, row = menuRows[index]?.row;
      if (!v || !row) return;
      const ti = v.tabs.findIndex(t => t.items.some(el => el === row || el.contains(row)));
      if (ti < 0) return;
      if (ti !== v.active && !v.merged) showTab(ti, announce);
      else if (v.merged) v.active = ti;
      const tab = v.tabs[ti];
      const j = tab.items.findIndex(el => el === row || el.contains(row));
      const page = v.merged ? 0 : pageOf(tab, j);
      if (page !== tab.page) { tab.page = page; renderMenuView(); if (announce) menuAnnounce(`${v.label} ${page + 1} of ${viewPages(tab)}`); }
      else renderMenuView();
    }
    // Re-fit whenever the space changes (rotation, resize, fonts).
    new ResizeObserver(() => { if (!menuLayer.hidden) fitMenu(); }).observe(menuLayer);
    // And when a panel's own content changes size (late text, icons).
    let fitting = false;
    const panelObserver = new ResizeObserver(() => { if (fitting || menuLayer.hidden) return; fitting = true; fitMenu(); requestAnimationFrame(() => { fitting = false; }); });
    document.fonts?.ready.then(() => { if (!menuLayer.hidden) fitMenu(); });
    // Nothing in a menu scrolls: wheel and swipe gestures never move it,
    // and a focus change that tries to is put back.
    for (const type of ['wheel', 'touchmove']) menuLayer.addEventListener(type, event => { if (event.cancelable) event.preventDefault(); }, { passive: false });
    menuLayer.addEventListener('scroll', () => { menuLayer.scrollTop = 0; menuLayer.scrollLeft = 0; });

    function addBackButton(parent, label, className) {
      const back = element('button', className, label);
      back.type = 'button';
      back.addEventListener('click', () => handleMenuInput({ key: 'Escape' }));
      parent.append(back);
    }

    let previousMusicLevel = 3;
    let previousSfxLevel = 3;
    function toggleTitleSound() {
      const mute = SETTINGS.audio || SETTINGS.sfx;
      if (mute) {
        previousMusicLevel = SETTINGS.musicLevel;
        previousSfxLevel = SETTINGS.sfxLevel;
        stopEffects();
        window.combatAudio?.stopStory();
        window.combatAudio?.stopUi();
      }
      SETTINGS.musicLevel = mute ? 0 : previousMusicLevel;
      SETTINGS.sfxLevel = mute ? 0 : previousSfxLevel;
      SETTINGS.audio = SETTINGS.musicLevel > 0;
      SETTINGS.sfx = SETTINGS.sfxLevel > 0;
      applySfxLevel();
    }

    const START_OPTIONS = ['Story mode', 'Sound', 'FIREFIGHT', 'Settings', 'Credits', 'Service Record', 'Change Profile', 'Loadout'];

    function openLoadout(from) {
      loadoutFrom = from;
      gameState = 'loadout';
    }

    function openLoadoutShop() {
      if (loadoutFrom === 'start') {
        applyLoadout(sharedKit(defaultLoadout()));
        inventorySignature = JSON.stringify(inventoryOf(captureLoadout()));
      }
      shopFrom = 'loadout';
      shopNotice = '';
      menuSelection = SHOP_ITEMS.findIndex(item => item.type === 'weapon' && item.key === player.weapon);
      gameState = 'shop';
      syncMenu(true);
    }

    function buildLoadout(panel) {
      const live = loadoutFrom === 'menu';
      const kit = live ? captureLoadout() : sharedKit(defaultLoadout());
      panel.classList.add('loadout-panel');
      const summary = element('p', 'loadout-summary', `${activeProfile.name} · ${kit.gold} gold`);
      panel.append(summary);
      const list = element('div', 'loadout-list');
      const footer = element('div', 'loadout-footer');
      const output = element('output', 'loadout-notice');
      const shop = element('button', 'system-button', 'Open shop');
      shop.type = 'button';
      shop.setAttribute('aria-keyshortcuts', 'P');
      shop.addEventListener('click', openLoadoutShop);
      footer.append(shop);
      addBackButton(footer, 'Back', 'system-button');
      function equip(key, gear) {
        if (gear) {
          kit.shield = key;
          if (live && player.shield !== key) shieldRaised = false;
          if (live) player.shield = key;
        } else {
          kit.weapon = key;
          if (live) equipPlayerWeapon(key);
        }
        if (live) persistInventory();
        else {
          activeProfile.loadout = inventoryOf(kit);
          profiles.flush();
        }
        output.textContent = storageNotice || `${(gear ? EQUIPMENT : WEAPONS)[key].name} equipped`;
        for (const button of list.querySelectorAll('button[data-equip]')) {
          const selected = button.dataset.equip === (button.dataset.shield ? kit.shield : kit.weapon);
          button.setAttribute('aria-pressed', String(selected));
          button.textContent = selected ? 'Equipped' : 'Equip';
        }
      }
      function card(name, detail, key, gear, canEquip, artReady, draw) {
        const row = element('article', 'loadout-card');
        const info = element('div', 'loadout-info');
        const image = element('canvas', 'loadout-art');
        image.width = 148;
        image.height = 72;
        image.setAttribute('aria-hidden', 'true');
        artReady.then(() => { if (row.isConnected) draw(image.getContext('2d')); });
        info.append(element('h3', '', name), element('p', '', detail));
        row.append(image, info);
        if (canEquip) {
          const selected = key === (gear ? kit.shield : kit.weapon);
          const button = element('button', 'system-button', selected ? 'Equipped' : 'Equip');
          button.type = 'button';
          button.dataset.equip = key;
          if (gear) button.dataset.shield = 'true';
          button.setAttribute('aria-label', `Equip ${name}`);
          button.setAttribute('aria-pressed', String(selected));
          button.addEventListener('click', () => equip(key, gear));
          row.append(button);
        }
        list.append(row);
        return row;
      }
      const weapons = WEAPON_KEYS.map(key => {
        const weapon = WEAPONS[key];
        const owned = kit.owned.includes(key);
        const ammo = `${kit.clip[key] || 0}/${weapon.magazine} loaded · ${kit.reserve[key] || 0} reserve`;
        const text = owned ? ammo : requisitionLock(key) || `${weapon.cost} gold · Not owned`;
        return card(weapon.name, text, key, false, owned, weapon.gate ? rareArtReady : weaponIconsReady, context => {
          drawWeaponIcon(context, key, 'profile', 0, 0, 116, 72);
          drawWeaponIcon(context, key, 'ammo', 123, 22, 20, 27);
        });
      });
      const gear = Object.entries(EQUIPMENT).map(([key, item]) => {
        const shield = SHIELD_IDS.includes(key);
        const quantity = kit.equipment?.[key] || 0;
        const active = live && supportUnits.find(unit => unit.id === key && unit.shutdown === null);
        const detail = shield ? quantity ? `${quantity}/${item.capacity} integrity` : 'Not carried'
          : [quantity ? '1 kit carried' : 'No kit carried', active ? key === 'turret' ? `deployed · ${active.rounds} rounds` : `deployed · ${active.health} integrity` : ''].filter(Boolean).join(' · ');
        return card(item.name, detail, key, true, shield && quantity > 0, equipmentArtReady,
          context => drawEquipmentSprite(context, key, shield ? 0 : 1, 8, 1, 128, 69));
      });
      gear.push(card('Grenades', `${kit.grenades}/${GRENADE_MAX} carried`, 'grenade', true, false, Promise.resolve(),
        context => drawGrenadeGlyph(context, 45, 5, 60, kit.grenades > 0, '#d0d9df')));
      panel.append(list, output, footer);
      setupViews(panel, { tabs: [{ label: 'Weapons', items: weapons }, { label: 'Gear', items: gear }], tabsLabel: 'Loadout', tabsBefore: list, pagerBefore: footer });
      menuView.tabBar.addEventListener('keydown', e => {
        if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
        e.preventDefault();
        showTab(1 - menuView.active, true, true);
        menuView.tabs[menuView.active].button.focus({ preventScroll: true });
      });
    }

    function selectProfile(slot) {
      if (!slot || !profiles.slots.includes(slot)) return;
      preparing = null;
      if (awardTimer !== null) flushAwards();
      awardQueue = new Map();
      lastAwardToast = -Infinity;
      resetRunState();
      playMode = 'campaign';
      ff = null;
      ffMapId = null;
      sessionEntry = null;
      checkpointReset = false;
      ffSetup.dest = null;
      ffSetup.type = 'survival';
      ffSetup.row = mapRow = mapPick = startMenuSelection = 0;
      activeProfile = slot;
      campaign = loadCampaign();
      inventorySignature = JSON.stringify(storedInventory());
      firefightBests = loadFirefightBests();
      const imported = !slot.awards || slot.awards.version !== 1;
      slot.awards = awards.restore(slot.awards);
      if (imported) {
        awards.importHistory(slot.awards, campaign, firefightBests);
        profiles.flush();
      }
      stageIndex = 0;
      generateEnvironment();
      snapCamera();
      gameState = 'start';
      uiCue('confirm');
      syncMenu();
    }

    function buildProfiles(panel) {
      const slots = element('div', 'profile-slots');
      const controls = element('div', 'profile-controls');
      const notice = element('p', 'profile-notice', storageNotice);
      notice.setAttribute('role', 'status');
      panel.append(slots, controls, notice);
      const button = (parent, text, action) => {
        const b = element('button', 'system-button', text);
        b.type = 'button';
        parent.append(b);
        b.addEventListener('click', action);
        return b;
      };
      let index = Math.max(0, activeProfile ? profiles.slots.indexOf(activeProfile) : profiles.slots.findIndex(Boolean));
      function edit(slot, remove = false) {
        const dialog = element('dialog', 'profile-dialog');
        const heading = element('h3', '', remove ? `Delete ${slot.name}?` : slot ? 'Rename profile' : 'Create profile');
        dialog.append(heading);
        dialog.setAttribute('aria-label', heading.textContent);
        const form = element('form', 'profile-form');
        dialog.append(form);
        const input = element('input', '');
        if (remove) form.append(element('p', '', 'This removes the campaign, FIREFIGHT records, loadout, and awards in this slot.'));
        else {
          const label = element('label', '', 'Profile name');
          input.maxLength = 20;
          input.value = slot?.name || `Commando ${index + 1}`;
          input.required = true;
          input.name = 'profileName';
          label.append(input);
          form.append(label);
        }
        const actions = element('div', 'profile-controls');
        button(actions, 'Cancel', () => dialog.close());
        const confirm = element('button', 'system-button', remove ? 'Delete profile' : 'Save profile');
        confirm.type = 'submit';
        actions.append(confirm);
        form.append(actions);
        form.addEventListener('submit', e => {
          e.preventDefault();
          if (!remove && !input.value.trim()) { input.focus(); return; }
          if (remove) {
            profiles.remove(slot);
            if (slot === activeProfile) activeProfile = null;
          } else if (slot) profiles.rename(slot, input.value);
          else {
            const created = profiles.create(index, input.value);
            dialog.close();
            selectProfile(created);
            return;
          }
          dialog.close();
          render(true);
        });
        dialog.addEventListener('close', () => dialog.remove(), { once: true });
        panel.append(dialog);
        dialog.showModal();
        if (remove) actions.firstElementChild.focus();
        else { input.focus(); input.select(); }
      }

      function render(focus = false) {
        slots.replaceChildren();
        controls.replaceChildren();
        notice.textContent = storageNotice;
        profiles.slots.forEach((slot, i) => {
          const b = button(slots, slot?.name || `Slot ${i + 1} · Empty`, () => {
            index = i;
            render(true);
          });
          b.classList.add('profile-slot');
          b.setAttribute('aria-pressed', String(i === index));
          if (slot) {
            const wins = Object.values(slot.firefight?.stages || {}).concat(...Object.values(slot.firefight?.types || {}).map(v => Object.values(v || {})))
              .reduce((n, best) => n + (Number.isInteger(best?.wins) ? best.wins : 0), 0);
            b.append(element('small', '', `${slot.campaign?.cleared?.length || 0}/4 missions · ${wins} FIREFIGHT wins`));
          }
        });
        const slot = profiles.slots[index];
        button(controls, slot ? 'Select profile' : 'Create profile', () => slot ? selectProfile(slot) : edit(null)).classList.add('primary');
        if (slot) {
          button(controls, 'Rename', () => edit(slot));
          button(controls, 'Delete', () => edit(slot, true));
        }
        if (activeProfile) button(controls, 'Back', () => { gameState = 'start'; syncMenu(); });
        if (focus) slots.children[index].focus({ preventScroll: true });
      }
      render();
      slots.children[index].focus({ preventScroll: true });
    }

    const awardPath = 'assets/ui/achievements/runtime/';
    const awardManifest = awardPath + 'manifest.json';
    let awardArt;
    function loadAwardArt() {
      return awardArt ||= fetch(versioned(awardManifest)).then(async response => {
        if (!response.ok) return null;
        const manifest = await response.json();
        if (manifest.version !== 1) return null;
        const sheets = {};
        await Promise.allSettled(Object.entries(manifest.sheets).map(async ([key, { file }]) => {
          const { image, ready } = loadSpriteImage(versioned(awardPath + file));
          await ready;
          sheets[key] = image;
        }));
        return { manifest, sheets };
      }).catch(() => null);
    }

    function awardSprite(entry, tier, frameKind = 'awards') {
      const wrap = element('span', 'record-sprite');
      wrap.setAttribute('aria-hidden', 'true');
      wrap.classList.toggle('record-medal', entry.type === 'medal');
      const fallback = frameKind === 'awards' ? entry.type === 'medal' ? '◆' : '▰' : entry.id.startsWith('star') ? '★' : '❧';
      wrap.append(element('span', 'record-symbol', fallback));
      if (frameKind === 'awards' && tier) {
        const devices = element('span', 'record-devices');
        const shape = entry.type === 'medal' ? 'oak' : 'star';
        for (const name of awards.tierNames.slice(0, tier)) {
          const id = `${shape}-${name.toLowerCase()}`;
          const device = awardSprite({ id }, 0, 'devices');
          device.dataset.metal = name.toLowerCase();
          devices.append(device);
        }
        wrap.append(devices);
      }
      loadAwardArt().then(data => {
        const frame = data?.manifest[frameKind]?.[entry.id];
        if (!wrap.isConnected || !frame) return;
        const [key, x, y, w, h] = frame;
        const image = data.sheets[key];
        if (!image || w <= 0 || h <= 0 || x < 0 || y < 0 || x + w > image.width || y + h > image.height) return;
        const canvas = element('canvas', 'record-sprite-image');
        canvas.width = w;
        canvas.height = h;
        canvas.getContext('2d').drawImage(image, x, y, w, h, 0, 0, w, h);
        wrap.firstElementChild.replaceWith(canvas);
      });
      return wrap;
    }

    let recordReturn = 'start';
    function openServiceRecord(from) {
      recordReturn = from;
      gameState = 'record';
    }
    function closeServiceRecord() {
      gameState = recordReturn;
      uiCue('back');
      syncMenu();
    }
    function buildServiceRecord(panel) {
      const record = activeProfile.awards;
      const totals = awards.metrics(record, campaign, firefightBests);
      const title = element('p', 'record-summary', `${activeProfile.name} · ${Object.values(record.earned).filter(t => t.length).length}/${awards.catalog.length} awards earned`);
      const categories = ['All', ...new Set(awards.catalog.map(a => a.category))];
      const filters = element('div', 'record-filters');
      filters.setAttribute('role', 'group');
      filters.setAttribute('aria-label', 'Achievement categories');
      const grid = element('div', 'record-rack');
      grid.setAttribute('aria-label', 'Awards');
      const footer = element('div', 'record-footer');
      const count = element('span', 'record-page');
      count.setAttribute('aria-live', 'polite');
      const portrait = element('img', 'record-portrait');
      portrait.src = versioned(awardPath + 'commando.webp').href;
      portrait.alt = 'The Commando';
      portrait.addEventListener('error', () => { portrait.hidden = true; });
      const body = element('div', 'record-body');
      const showButton = (parent, label, action) => {
        const b = element('button', 'system-button', label);
        b.type = 'button';
        b.addEventListener('click', action);
        parent.append(b);
        return b;
      };
      let category = 'All', page = 0;
      function inspect(entry) {
        const detail = element('dialog', 'profile-dialog record-detail');
        const heading = element('h3', '', entry.title);
        const earned = record.earned[entry.id] || [];
        const progress = totals[entry.id] || 0;
        const next = entry.thresholds[earned.length];
        detail.setAttribute('aria-label', entry.title);
        detail.append(heading, awardSprite(entry, earned.length), element('p', 'record-criterion', entry.criterion),
          element('p', 'record-progress', next === undefined ? 'All three tiers earned' :
            `${progress.toLocaleString()} / ${next.toLocaleString()} toward ${awards.tierNames[earned.length]}`));
        const tiers = element('ul', 'record-tiers');
        entry.thresholds.forEach((n, i) => {
          const label = i >= earned.length ? 'Locked' : earned[i] ? `Earned ${earned[i]}` : 'Earned';
          tiers.append(element('li', '', `${awards.tierNames[i]} · ${n.toLocaleString()} · ${label}`));
        });
        detail.append(tiers);
        showButton(detail, 'Close', () => detail.close());
        detail.addEventListener('close', () => detail.remove(), { once: true });
        panel.append(detail);
        detail.showModal();
        detail.querySelector('button').focus();
        uiCue('confirm');
      }
      function render() {
        const entries = category === 'All' ? awards.catalog : awards.catalog.filter(a => a.category === category);
        const pageSize = 4;
        const pages = Math.ceil(entries.length / pageSize);
        page = clamp(page, 0, pages - 1);
        for (const chip of filters.children) chip.setAttribute('aria-pressed', String(chip.textContent === category));
        grid.replaceChildren();
        for (const entry of entries.slice(page * pageSize, (page + 1) * pageSize)) {
          const tier = record.earned[entry.id]?.length || 0;
          const card = showButton(grid, '', () => inspect(entry));
          card.classList.add('record-award');
          card.dataset.tier = String(tier);
          card.setAttribute('aria-label', `${entry.title}. ${awards.tierNames[tier - 1] || 'Locked'}`);
          card.append(awardSprite(entry, tier), element('span', 'record-award-name', entry.title),
            element('small', 'record-award-state', awards.tierNames[tier - 1] || 'Locked'));
        }
        count.textContent = `${page + 1} / ${pages}`;
        previous.setAttribute('aria-disabled', String(page === 0));
        next.setAttribute('aria-disabled', String(page === pages - 1));
      }
      for (const name of categories) showButton(filters, name, () => {
        category = name; page = 0; uiCue('tick'); render();
      });
      showButton(footer, 'Back', closeServiceRecord);
      const previous = showButton(footer, '‹ Previous', () => { if (page > 0) { page--; uiCue('tick'); render(); } });
      footer.append(count);
      const next = showButton(footer, 'Next ›', () => { if (next.getAttribute('aria-disabled') !== 'true') { page++; uiCue('tick'); render(); } });
      body.append(portrait, grid);
      panel.append(title, filters, body, footer);
      render();
      filters.firstElementChild.focus({ preventScroll: true });
    }

    let awardToast = null;
    let lastAwardToast = -Infinity;
    function syncAwardToast(now) {
      const play = document.body.dataset.boot === 'ready' && gameState === 'play' && !talkOpen();
      if (play && !statusState.current && awardQueue.size && now - lastAwardToast >= 3600) {
        const [id, tier] = awardQueue.entries().next().value;
        awardQueue.delete(id);
        lastAwardToast = now;
        const title = awards.byId[id].title;
        const grade = awards.tierNames[tier - 1];
        showStatus(`award-${id}-${tier}`, `${title} · ${grade}`, { ms: 3500, award: [id, tier] });
      }
      const safe = document.body.dataset.boot === 'ready' && gameState === 'gameover';
      if (awardToast && (!safe || now - lastAwardToast > 3500)) {
        awardToast.remove();
        awardToast = null;
      }
      if (!safe || awardToast || !awardQueue.size || now - lastAwardToast < 3800) return;
      const [id, tier] = awardQueue.entries().next().value;
      awardQueue.delete(id);
      lastAwardToast = now;
      awardToast = element('div', 'record-toast');
      const label = element('span', '', `Award earned · ${awards.byId[id].title} · ${awards.tierNames[tier - 1]}`);
      label.setAttribute('role', 'status');
      const dismiss = element('button', 'system-button', '×');
      dismiss.type = 'button';
      dismiss.setAttribute('aria-label', 'Dismiss award notification');
      dismiss.addEventListener('click', () => { awardToast?.remove(); awardToast = null; });
      awardToast.append(awardSprite(awards.byId[id], tier), label, dismiss);
      document.body.append(awardToast);
      uiCue('award');
    }

    function buildMenu(mode) {
      menuRows = [];
      menuView = null;
      menuLayer.classList.remove('menu-compact');
      menuLayer.replaceChildren();
      menuLayer.classList.toggle('title-art', mode === 'start');
      menuLayer.classList.toggle('map-layer', mode === 'map' || mode === 'ffsetup');
      menuLayer.classList.remove('map-fallback');
      menuLayer.hidden = mode === 'play' || mode === 'boot' || mode === 'scene' || mode === 'cinematic';
      if (menuLayer.hidden) return;

      const panel = element('section', mode === 'shop' ? 'menu-panel shop-panel' : (mode === 'map' ? 'menu-panel map-panel' : mode === 'ffsetup' ? 'menu-panel ff-panel' : 'menu-panel'));
      const endHeading = { dead: 'Game over', quickplay: 'Quickplay clear', cleared: 'Stage clear', complete: 'Mission complete', firefight: ffHeading() }[endKind] || 'Game over';
      const heading = element(mode === 'start' ? 'h1' : 'h2', '', {
        start: 'SPACE COMMANDO', menu: 'Paused', settings: 'Settings', shop: 'Shop', map: 'Star map', ffsetup: 'FIREFIGHT', credits: 'Credits',
        profiles: 'Select Profile', record: 'Service Record', loadout: 'Loadout', gameover: endHeading
      }[mode]);
      heading.id = 'menu-heading';
      panel.setAttribute('aria-labelledby', heading.id);
      if (mode === 'profiles') {
        panel.classList.add('profiles-panel');
        panel.append(heading);
        menuLayer.append(panel);
        buildProfiles(panel);
        return;
      }
      if (mode === 'record' && activeProfile) {
        panel.classList.add('record-panel');
        panel.append(heading);
        menuLayer.append(panel);
        buildServiceRecord(panel);
        return;
      }
      menuLayer.append(panel);
      // A short tactical label above each heading.
      const kicker = {
        menu: 'Operation on hold', settings: 'Systems', shop: 'Armory · requisition', map: 'Operation map', ffsetup: 'Single player · setup', credits: 'Roll call',
        gameover: { dead: 'Mission report · KIA', quickplay: 'Quickplay report', cleared: 'Mission report', complete: 'Operation complete', firefight: 'FIREFIGHT report' }[endKind] || 'Mission report'
      }[mode];
      if (kicker) panel.append(element('p', 'kicker', kicker));
      if (mode === 'start') {
        const drift = element('div', 'title-drift');
        drift.setAttribute('aria-hidden', 'true');
        drift.append(element('span', 'title-light'));
        menuLayer.prepend(drift);
        // Wordmark: a tracked SPACE over a heavy COMMANDO, then a short line.
        heading.textContent = '';
        heading.classList.add('wordmark');
        heading.setAttribute('aria-label', 'SPACE COMMANDO');
        heading.append(element('span', 'wordmark-top', 'SPACE'), element('span', 'wordmark-main', 'COMMANDO'));
      }
      if (mode === 'loadout') {
        panel.append(heading);
        buildLoadout(panel);
        return;
      }
      if (mode === 'shop') {
        const header = element('div', 'shop-heading');
        shopGold = element('span', 'shop-gold');
        header.append(heading, shopGold);
        panel.append(header);
        const grid = element('div', 'shop-grid');
        const shopTabs = [];
        const groups = [
          ['Weapons', 'Weapons', item => item.type === 'weapon'],
          ['Ammunition', 'Ammo', item => item.type === 'ammo' || item.type === 'grenade'],
          ['Gear', 'Gear', item => item.type === 'equipment']
        ];
        for (const [column, [title, label, includes]] of groups.entries()) {
          const group = element('section', 'shop-group');
          group.append(element('h3', '', title));
          const list = element('div', 'menu-options');
          shopTabs.push({ label, host: group, items: [], list });
          SHOP_ITEMS.filter(includes).forEach(item => {
            const weapon = WEAPONS[item.key];
            const row = addMenuRow(list, weapon?.name || item.name, SHOP_ITEMS.indexOf(item), true);
            row.classList.add('shop-row');
            shopTabs[column].items.push(row);
            // Ammo shows its quantity as a chip beside the price.
            if (item.qty) row.insertBefore(element('span', 'shop-qty', `+${item.qty}`), row.lastChild);
            const detail = weapon?.trait ? weapon.trait : weapon ? `DMG ${weapon.damage} · MAG ${weapon.magazine}${weapon.auto ? ' · AUTO' : ''}` : '';
            row.append(element('small', 'shop-stats', detail));
            if (item.type === 'grenade') {
              // Drawn, so it needs no icon art.
              const icon = element('canvas', 'shop-icon');
              icon.width = 64;
              icon.height = 48;
              icon.setAttribute('aria-hidden', 'true');
              drawGrenadeGlyph(icon.getContext('2d'), 12, 2, 40, true, '#e3e8ed');
              row.classList.add('has-icon');
              row.append(icon);
              return;
            }
            const gear = item.type === 'equipment';
            (gear ? equipmentArtReady : RARE_WEAPONS.includes(item.key || item.ammoType) ? rareArtReady : weaponIconsReady).then(() => {
              if (!row.isConnected) return;
              const icon = element('canvas', 'shop-icon');
              icon.width = 64;
              icon.height = 48;
              icon.setAttribute('aria-hidden', 'true');
              const context = icon.getContext('2d');
              const drawn = gear ? drawEquipmentSprite(context, item.key, SHIELD_IDS.includes(item.key) ? 0 : 1, 4, 2, 56, 44)
                : drawWeaponIcon(context, item.key ?? item.ammoType, weapon ? 'silhouette' : 'ammo', 0, 0, 64, 48);
              if (drawn) {
                row.classList.add('has-icon');
                row.append(icon);
              }
            });
          });
          group.append(list);
          grid.append(group);
        }
        panel.append(grid);
        const footer = element('div', 'shop-footer');
        shopStatus = element('output');
        footer.append(shopStatus);
        addBackButton(footer, 'Close shop', 'system-button');
        panel.append(footer);
        // Weapons and Ammo tabs when both columns don't fit.
        // (The pager shares the footer row with Close shop.)
        setupViews(panel, { tabs: shopTabs, merge: true, tabsLabel: 'Armory', tabsBefore: grid, pagerAt: footer, pagerBefore: footer.firstChild });
        return;
      }

      panel.append(heading);
      if (mode === 'start') panel.append(element('p', 'title-tagline', 'Orbital breach. Four worlds. One drive.'));
      if (mode === 'map') {
        buildStarMap(panel);
        return;
      }
      if (mode === 'ffsetup') {
        buildFirefightSetup(panel);
        return;
      }
      if (mode === 'credits') {
        panel.classList.add('credits-panel');
        // Fixed pages, as many sections as fit; Previous / Next and the arrow keys turn them.
        const roll = element('div', 'credits-roll');
        roll.setAttribute('role', 'region');
        roll.setAttribute('aria-label', 'Credits');
        // Pages break between lines, so a long section can span pages; its
        // heading never ends a page on its own.
        const sections = [];
        for (const [title, lines] of CREDITS) {
          const section = element('section', 'view-group');
          section.append(element('h3', '', title));
          for (const line of lines) if (line) section.append(element('p', '', line));
          roll.append(section);
          sections.push(...section.children);
        }
        panel.append(roll);
        const options = element('div', 'menu-options');
        addMenuRow(options, creditsFrom === 'complete' ? 'Skip credits' : 'Back', 0, false).classList.add('primary');
        panel.append(options);
        setupViews(panel, { tabs: [{ label: 'Credits', items: sections }], label: 'Page', pagerBefore: options });
        return;
      }
      const options = element('div', 'menu-options');
      const labels = {
        start: START_OPTIONS,
        menu: mode === 'menu' ? pauseActions().map(([label]) => label) : [],
        settings: ['Difficulty', 'Music', 'Particles', 'Camera shake and flashes', 'Sound effects', 'Haptics',
          'Touch preset', 'Joystick size', 'Distance from Jump', 'Blood effects'],
        gameover: endOptions.map(([label]) => label)
      }[mode];
      if (mode === 'gameover' && endKind === 'firefight' && ff && ff.type !== 'survival') {
        for (const [cls, text] of ffReport()) panel.append(element('p', cls, text));
      } else if (mode === 'gameover' && endKind === 'firefight' && ff) {
        const stage = ffMapById(ff.stage);
        const best = ffRecord('survival', ff.stage);
        const lastWave = ff.waves[Math.min(ff.wave, FF.WAVE_COUNT - 1)];
        panel.append(element('p', 'gameover-story', ff.result === 'won'
          ? `Five waves broke on ${stage.name}. Nothing else is coming through.`
          : `Overrun on wave ${ff.wave + 1}, ${lastWave.label}. The arena falls quiet without you.`));
        if (ff.result !== 'won' && fatalHit) panel.append(element('p', 'gameover-summary', `Downed by ${article(fatalHit.label)}.`));
        panel.append(element('p', 'gameover-summary', `Waves cleared ${ff.cleared}/${FF.WAVE_COUNT} · Time ${clockText(ff.time)} · ${SETTINGS.difficulty[0].toUpperCase()}${SETTINGS.difficulty.slice(1)}`));
        panel.append(element('p', 'gameover-summary', `Seed ${ff.seed} · Map v${ff.version}${ff.fallback ? ' · standby arena' : ''}`));
        if (best) panel.append(element('p', 'gameover-summary', `${ff.newBest ? 'New best · ' : 'Best · '}${best.bestWaves}/${FF.WAVE_COUNT} waves${best.bestTime !== null ? ` · fastest clear ${clockText(best.bestTime)}` : ''} · campaign progress unchanged`));
      } else if (mode === 'gameover') {
        const stage = STAGES[stageIndex];
        const next = STAGES[stageIndex + 1];
        const summary = {
          dead: playMode === 'quickplay' ? `Quickplay · ${stage.name}` : `Reached stage ${stageIndex + 1} · ${stage.name}`,
          quickplay: `${stage.name} cleared · campaign progress unchanged`,
          cleared: `${stage.name} cleared · ${next?.name} unlocked`,
          complete: `All ${STAGES.length} stages cleared`
        }[endKind] || stage.name;
        const data = playMode === 'campaign' ? STORY.STAGES[stage.id] : null;
        if (endKind === 'dead' && endReason) panel.append(element('p', 'gameover-summary', endReason));
        if (data && (endKind === 'cleared' || endKind === 'complete')) panel.append(element('p', 'gameover-story', data.clear));
        panel.append(element('p', 'gameover-summary', `${summary} · Gold: ${player.gold}`));
        if (data && endKind === 'complete' && data.endCard) panel.append(element('p', 'gameover-card', data.endCard));
      }
      // Settings rows go in their tabs' order (Game, Audio, Display).
      const order = mode === 'settings' ? SETTINGS_ORDER : labels.map((_, i) => i);
      order.forEach(index => {
        const row = addMenuRow(options, labels[index], index, mode === 'settings');
        // The first action on the start, pause and results screens is the primary one.
        if (index === 0 && (mode === 'start' || mode === 'menu' || mode === 'gameover')) row.classList.add('primary');
      });
      panel.append(options);
      if (mode === 'settings') {
        addBackButton(panel, 'Back', 'system-button menu-back');
        const rows = index => menuRows[index].row;
        setupViews(panel, { tabs: SETTINGS_GROUPS.map(([label, ids]) => ({ label, items: ids.map(rows) })), merge: true, tabsLabel: 'Settings', tabsBefore: options, pagerBefore: panel.querySelector('.menu-back') });
      } else if (mode === 'gameover') {
        // A long report pages; the actions stay put.
        const report = [...panel.querySelectorAll('.gameover-story, .gameover-summary, .gameover-card')];
        if (report.length) setupViews(panel, { tabs: [{ label: 'Report', items: report }], label: 'Report', pagerBefore: options });
      }
      if (mode === 'start') {
        panel.append(element('p', 'profile-active', activeProfile?.name || ''));
        if (storageNotice) panel.append(element('p', 'profile-notice', storageNotice));
      }
      if (mode === 'start' && !isMobile) {
        panel.append(element('p', 'menu-hint', 'Move: A/D or arrows · Walk: Shift · Jump: Space / ↑ · Fire: V · Reload: C · Grenade: G · Use: E / Enter · Pause: P / Esc'));
      }
      if (mode === 'menu') {
        setupViews(panel, { tabs: [{ label: 'Menu', items: menuRows.map(entry => entry.row) }], merge: true, label: 'Menu' });
      }
    }

    // Touch layout rows appear only on phones and tablets. Keyboard bindings
    // are independent and remain available on all devices.
    const SETTINGS_GROUPS = [['Game', [0, 5]], ['Audio', [1, 4]], ['Display', [2, 3, 9]],
      ...(isMobile ? [['Touch', [6, 7, 8]]] : [])];
    const SETTINGS_ORDER = SETTINGS_GROUPS.flatMap(([, ids]) => ids);

    function syncMenu(moveFocus = false) {
      const mode = document.body.dataset.boot === 'ready' ? gameState : 'boot';
      const changed = mode !== menuMode;
      if (changed) {
        const previous = menuMode;
        menuMode = mode;
        buildMenu(mode);
        // Menus fade in fast; coming back to the title dips up from black.
        const panel = menuLayer.hidden ? null : menuLayer.querySelector('.menu-panel');
        if (panel && !motionOff()) panel.classList.add('is-entering');
        if (panel) panelObserver.observe(panel);
        if (mode === 'start' && ['gameover', 'map', 'ffsetup', 'menu', 'credits'].includes(previous)) dipCurtain('reveal');
        document.body.toggleAttribute('data-playing', mode === 'play' || mode === 'scene' || mode === 'cinematic');
        document.body.dataset.effects = effectsReduced() ? 'reduced' : 'full';
        document.body.dataset.state = mode;
      }
      if (menuLayer.hidden) return;
      const selected = selectedRow();
      menuRows.forEach(({ row }, i) => {
        row.dataset.selected = String(i === selected);
      });

      if (mode === 'start') {
        menuRows[0].row.disabled = !artReady;
        menuRows[START_OPTIONS.indexOf('FIREFIGHT')].row.disabled = !artReady;
        const sound = menuRows[START_OPTIONS.indexOf('Sound')];
        const enabled = SETTINGS.audio || SETTINGS.sfx;
        sound.name.textContent = enabled ? 'Sound On' : 'Sound Off';
        sound.row.setAttribute('aria-pressed', String(enabled));
        menuRows[0].name.textContent = artReady ? 'Story mode' : 'Loading sprites…';
      } else if (mode === 'ffsetup') {
        syncFirefightSetup();
      } else if (mode === 'settings') {
        const effectText = SETTINGS.effects === 'system' ? (effectsReduced() ? 'System · Reduced' : 'System · Full') :
          SETTINGS.effects === 'full' ? 'Full' : 'Reduced';
        const hapticText = hapticsSupported ? (SETTINGS.haptics ? 'On' : 'Off') : (SETTINGS.haptics ? 'On · not supported' : 'Off');
        const values = [SETTINGS.difficulty, AUDIO_LEVEL_NAMES[SETTINGS.musicLevel], SETTINGS.particles ? 'On' : 'Off', effectText, AUDIO_LEVEL_NAMES[SETTINGS.sfxLevel], hapticText,
          TOUCH_PRESETS[touchPresetIndex()]?.name || 'Custom', TOUCH_SIZES[touchLayout.size][0], TOUCH_SPACING[touchLayout.spacing][0], SETTINGS.blood ? 'On' : 'Off'];
        menuRows.forEach(({ value }, i) => { value.textContent = values[i]; });
      } else if (mode === 'map') {
        syncStarMap();
      } else if (mode === 'shop') {
        shopGold.textContent = `${player.gold} gold`;
        shopStatus.textContent = shopNotice;
        SHOP_ITEMS.forEach((item, i) => {
          const owned = item.type === 'weapon' && player.ownedWeapons[item.key];
          const locked = item.type === 'weapon' && !owned ? requisitionLock(item.key)
            : item.type === 'ammo' && RARE_WEAPONS.includes(item.ammoType) && !player.ownedWeapons[item.ammoType] ? 'Weapon required' : '';
          const cost = item.cost ?? WEAPONS[item.key].cost;
          const gear = item.type === 'equipment';
          const stock = gear ? player.equipment[item.key] || 0 : 0;
          const shieldOwned = gear && SHIELD_IDS.includes(item.key) && stock > 0;
          const full = (item.type === 'grenade' && player.grenades >= GRENADE_MAX) || (gear && !shieldOwned && stock >= item.capacity);
          const state = shieldOwned ? (player.shield === item.key ? 'equipped' : 'owned') : full ? 'full' : owned ? (player.weapon === item.key ? 'equipped' : 'owned') : (player.gold >= cost ? 'buy' : 'short');
          const value = state === 'equipped' ? 'Equipped' : (state === 'owned' ? 'Equip' : (state === 'full' ? 'Full' : `${cost} G`));
          const { row } = menuRows[i];
          row.dataset.state = state;
          menuRows[i].value.textContent = locked ? 'Locked' : value;
          if (item.type === 'weapon' && WEAPONS[item.key].trait) {
            row.querySelector('.shop-stats').textContent = locked || WEAPONS[item.key].trait;
          }
          if (item.type === 'ammo') row.querySelector('.shop-stats').textContent = `In reserve ${player.reserveAmmo[item.ammoType]}`;
          if (item.type === 'grenade') row.querySelector('.shop-stats').textContent = `Carried ${player.grenades} of ${GRENADE_MAX}`;
          if (gear) {
            menuRows[i].value.textContent = shieldOwned ? (player.shield === item.key ? `${stock}/${item.capacity} · Ready` : 'Equip')
              : state === 'full' ? 'Carried' : `${cost} G`;
            const effect = SHIELD_IDS.includes(item.key)
              ? `${Math.round(item.kinetic * 100)}% ballistic · ${Math.round(item.energy * 100)}% laser`
              : item.key === 'turret' ? `${item.rounds} rounds · ground deploy` : `Follows · ${item.health} integrity`;
            row.querySelector('.shop-stats').textContent = `${effect}${isMobile ? '' : ` · ${EQUIPMENT_KEYS[item.key]}`}`;
          }
        });
      }
      // Fitted once the screen's own text is in (the briefing, the prices).
      if (changed) fitMenu();
      if (changed || moveFocus) {
        // The selected row's tab and page come into view first.
        revealRow(selected, !changed);
        const row = menuRows[selected]?.row;
        if (row && !row.disabled && isShown(row)) row.focus({ preventScroll: true });
        menuLayer.scrollTop = 0;
      }
    }

    profiles = SpaceProfiles.open(saveStorage, text => { storageNotice = text; }, {
        campaignKey: SAVE_KEY, firefightKey: FF_BEST_KEY,
        campaign: raw => raw?.version === SAVE_VERSION ? { version: SAVE_VERSION, ...readCampaign(raw) } : null,
        firefight: raw => raw?.version === 1 ? readFirefightBests(raw) : null
      });
    document.addEventListener('commando-ready', () => syncMenu());
    motionPreference.addEventListener?.('change', () => syncMenu());
    syncMenu();

    // Fixed simulation ticks keep input, movement, enemy AI and shot cadence
    // consistent on fast and slow displays. Drop excess time after a stall.
    function loop(now) {
      const frameMs = lastTime === null ? 0 : Math.min(MAX_FRAME_MS, now - lastTime);
      lastTime = now;
      if (gameState === 'play' && !document.hidden) {
        accumulator += frameMs;
        while (accumulator + 0.000001 >= STEP_MS && gameState === 'play') {
          accumulator = Math.max(0, accumulator - STEP_MS);
          updateGame(STEP_MS);
        }
      } else {
        accumulator = 0;
      }
      if (gameState === 'cinematic' && film) updateFilm(now);
      if (gameState === 'play' && !playStarted) { playStarted = true; document.dispatchEvent(new Event('commando-play')); }
      if (gameState === 'scene' && scene && !document.hidden && windowFocused) {
        // Walks and holds play out on their own; every line waits for Next.
        if (scene.stage) { stageAdvance(frameMs); stageCamera(frameMs); }
      }
      if (gameState === 'play' && now >= inventorySaveAt) {
        inventorySaveAt = now + 1500;
        persistInventory();
      }
      syncAwardToast(now);
      syncStoryHud();
      if ((document.body.dataset.boot === 'ready' && gameState !== menuMode) ||
          (menuMode === 'start' && menuRows[0].row.disabled !== !artReady)) syncMenu();
      updateMusic(now);
      syncArenaBed();
      drawGame();
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }
  // Wait for DOM to be ready then initialize
  // The scripts sit at the end of the body, so the DOM is ready; images
  // keep loading in the background (init used to wait for all of them).
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
