#!/usr/bin/env node
// Measured playthroughs of the authored campaign missions (Playwright,
// Chromium). A bot plays a mission from the normal entry point (splash,
// intro, Star Map, Continue, film and opening scene skipped) with keyboard
// input in the game's fixed simulation step. It:
//   - routes over the validated movement graph (with each phase's doors shut);
//   - fights what its rounds can reach: level shots from the muzzle, jumps for
//     rangers on ledges, aiming up at ghosts overhead, the odd grenade;
//   - picks up nearby drops, interacts with the story anchors, holds where a
//     hold step asks, and runs to the exit.
// Only active play is counted (the bot's own clock: films, scenes, menus and
// pauses excluded), per room and per pacing segment (missions.js `pacing`),
// reported separately from the design budget.
//
// Profiles:
//   expert       instant reactions, every shot taken; healed to keep timing (a lower bound)
//   first-clear  a stand-in for a first run: 380 ms to react, 55% of chances to
//                fire taken, ~30% of rounds astray, a look round each new room
//                and a pause before each climb or jump. It visits the optional
//                rooms (`explore`), is never healed, and retries from the
//                checkpoint on death. It is a bot, not a measurement of people.
//
//   node tests/playthrough.mjs                                    Station, both branches, expert, desktop
//   node tests/playthrough.mjs --stage=desert --profile=first-clear
//   node tests/playthrough.mjs --stage=jungle --route=canopy --phone       (landscape 844×390; --portrait for 390×844)
//   node tests/playthrough.mjs --stage=cyber --save=old                    (resume a pre-authored checkpoint)
//   node tests/playthrough.mjs --stage=jungle --profile=first-clear --rng=1  (seeded Math.random: drops, rolls and misses repeat)
//   node tests/playthrough.mjs --stage=cyber --short --sound=off           (568×320 landscape; Music and Sound effects Off)
//   node tests/playthrough.mjs --stage=jungle --mode=firefight --type=ctf --seed=1,2 --retries=2   (Capture the Flag from the setup screen, retried)
//
// Each run also prints a rough-spots line: hits whose source was off camera
// when it landed (damage the player couldn't see coming), rooms re-entered
// (backtracking), the time from each death to play again, and the feedback
// moments that fired (hard landings, door hisses, sector-clear lulls).
//
// Each run also prints an economy line: gold and usable ammo per kill as
// rolled (usable: for a weapon owned or the next one to buy), end gold and
// rounds, shop buys, and emergency lock releases (no-ammo, timeout).
//
// A route is one of the mission's `branches`; the bot follows its `via`
// points. Stages after the first are entered as a fresh campaign entry with
// a representative carried loadout. A run fails if it doesn't clear, logs a
// script error, meets an enemy off the stage's registry entry, or meets a
// spawn outside an authored encounter.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
// Route patterns match the URL's path, whatever its query (the release's ?v=<build>).
const globPath = glob => { const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$'); return url => re.test(url.origin + url.pathname); };

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const stage = arg('stage', 'station');
const routeArg = arg('route', '');
const profile = arg('profile', 'expert');
// --mode=firefight: a FIREFIGHT run on the stage (all four campaign stages cleared), from the Star Map button.
const mode = arg('mode', 'campaign');
const ffSeed = arg('seed', '');
// --type=survival|ctf|infiltrate: the FIREFIGHT game type, started from the title's FIREFIGHT setup screen
// (without it, Survival Waves from the Star Map's button, as before). --retries=N: after each result,
// Retry same map N more times (same type and seed), each a run of its own.
const mapName = {
  'arctic-base': 'Arctic Base', 'neo-hong-kong': 'Neo Hong Kong',
  'elf-space-ship': 'Elf Space Ship', 'human-space-ship': 'Human Space Ship'
}[stage];
const ffType = arg('type', mapName ? 'survival' : '');
const retries = Number(arg('retries', 0));
const difficulty = arg('difficulty', 'normal');
const phone = process.argv.includes('--phone');
const portrait = process.argv.includes('--portrait');
// --short: the shortest supported landscape, 568×320 (iPhone SE).
const short = process.argv.includes('--short');
// --sound=off: Music and Sound effects both Off, as from Settings.
const soundOff = arg('sound', 'on') === 'off';
// --save=old: resume from a representative pre-authored checkpoint (no layout tag) at the first checkpoint step.
const saveKind = arg('save', 'clean');
// --rng=N: seed Math.random in the page (mulberry32), so drops, rolls and the bot's own misses repeat run to run.
const rngSeed = arg('rng', '');

// The bot, evaluated inside the game's scope.
const BOT = String.raw`
window.__kills = 0;
// Economy: every kill's drops, as rolled (gold, and ammo by type; usable = for a weapon owned at the time or the next one to buy).
window.__econ = { gold: 0, ammo: {}, usable: 0, usableDamage: 0, wasted: 0, ammoDrops: 0, health: 0, byFamily: {} };
window.__shots = 0; window.__hits = 0; window.__unseen = [];
window.__dupDrops = 0;
// (The hooks go in once per page: a retry re-runs this script, and a second wrap would count every kill twice.)
if (!window.__botHooks) { window.__botHooks = true;
{ const sp = spawnPickups; spawnPickups = e => { if (e.__dropped) window.__dupDrops++; e.__dropped = true; window.__kills++; const n = pickups.length; const r = sp(e); const E = window.__econ;
  const fam = (E.byFamily[e.type] ||= { kills: 0, gold: 0, usable: 0 }); fam.kills++;
  for (const pk of pickups.slice(n)) {
    if (pk.type === 'gold') { E.gold += pk.value; fam.gold += pk.value; }
    else if (pk.type === 'health') E.health++;
    else if (pk.type === 'ammo') { E.ammoDrops++; E.ammo[pk.ammoType] = (E.ammo[pk.ammoType] || 0) + pk.value;
      if (player.ownedWeapons[pk.ammoType] || pk.ammoType === WEAPON_KEYS.filter(k => !player.ownedWeapons[k]).sort((a, b) => WEAPONS[a].cost - WEAPONS[b].cost)[0]) { E.usable += pk.value; E.usableDamage += pk.value * WEAPONS[pk.ammoType].damage * (WEAPONS[pk.ammoType].pellets || 1); fam.usable += pk.value * WEAPONS[pk.ammoType].damage * (WEAPONS[pk.ammoType].pellets || 1); } else E.wasted += pk.value; }
  }
  return r; }; }
// Hits from a source outside the camera's view when they land (or with no position at all).
{ const dp = damagePlayer; damagePlayer = (amount, source) => { const before = player.health; const r = dp(amount, source);
  if (player.health < before) { const sx = source && Number.isFinite(source.x) ? source.x : null;
    if (sx === null || sx < camera.x - 4 || sx > camera.x + viewWidth + 4) window.__unseen.push((source?.label || '?') + ' in ' + (roomAt(player.x + 16, player.y + 32)?.id || '?') + '@' + Math.round(elapsedTime / 1000) + 's'); }
  return r; }; }
{ const fr = fireRound; fireRound = (k, w, u) => { window.__shots++; return fr(k, w, u); }; }
{ const de = damageEnemy; damageEnemy = (e, a, w, d) => { if (w !== 'grenade') window.__hits++; return de(e, a, w, d); }; }
}

window.__bot = (opts) => {
  const SS = window.SpaceStation;
  const cfg = { worldWidth, worldHeight, deckY: DECK_Y, movement: MOVEMENT, body: { width: 32, height: 32 }, world: { width: worldWidth, groundY } };
  let graphKey = null, G = null;
  const graph = () => {
    const key = obstacles.length;
    if (key !== graphKey) {
      const surfaces = SS.extractSurfaces(obstacles);
      const { edges } = SS.buildGraph({ ...cfg, _ladders: ladders }, obstacles, ladders, surfaces, { x0: -Infinity, x1: Infinity });
      G = { surfaces, edges }; graphKey = key;
    }
    return G;
  };
  const surfaceAt = (x, y) => SS.surfaceUnder(graph().surfaces, x, 32, y);
  const log = { segments: {}, rooms: {}, kills: 0, damage: 0, heals: 0, escapeLeft: null, escapeStart: null, scenes: [], stuck: null, route: [], types: {} };
  // FIREFIGHT has no story: its segments are the waves.
  const pacing = layout.arena ? Array.from({ length: FF.WAVE_COUNT }, (_, i) => ({ id: 'wave ' + (i + 1), minutes: 0, from: {} })) : window.SpaceMissions[layout.mission].pacing;
  let hpBefore = player.health, action = null, target = null, waypoints = [...opts.waypoints], waypoint = waypoints.shift() || null, startT = elapsedTime;
  // Active play only: the bot's own clock counts play ticks, so films, scenes, menus and pauses are excluded, and a retry's rewind of the game clock doesn't hide the time lost.
  let clock = 0;
  const fc = opts.profile === 'first-clear';
  log.deaths = 0; log.retries = [];
  const seg = (name) => { if (!(name in log.segments)) log.segments[name] = Math.round(clock); };
  const kills0 = () => fallenSprites.length;
  const foeNear = () => enemies.some(e => Math.abs(e.x - player.x) < 260 && Math.abs(e.y - player.y) < 60);
  for (let t = 0; t < opts.maxTicks; t++) {
    // A talk (press-paced dialogue over the frozen game): the bot reads on, one Next per line, as a player would.
    if (story?.talk) { log.talkLines = (log.talkLines || 0) + 1; advanceTalk(); continue; }
    // A mid-stage film (the hauler reveal) is watched through to its still scene: the bot skips it, as a player might.
    if (gameState === 'cinematic' && window.commandoFilm.open()) { log.scenes.push('film:' + window.commandoFilm.open().id); finishFilm('skip'); continue; }
    if (gameState === 'scene') { log.scenes.push(scene.id); closeScene(false); continue; }
    // First-clear: a death is retried from the checkpoint (or the stage start), as a player would.
    if (gameState === 'gameover' && endKind === 'dead' && fc && log.deaths < 15) {
      log.deaths++; log.retries.push((roomAt(player.x + 16, player.y + 32)?.id || '?') + '@' + Math.round(clock / 1000) + 's' + (typeof fatalHit !== 'undefined' && fatalHit ? ' ' + fatalHit.label : ''));
      const downAt = performance.now(); playerDownAt = -Infinity; endSelection = 0; handleMenuInput({ key: 'Enter' });
      (log.retryMs ||= []).push(Math.round(performance.now() - downAt));
      if (window.commandoFilm.open()) finishFilm('t');
      if (scene) closeScene(false);
      action = null; log.hesitate = 0; continue;
    }
    if (gameState === 'gameover') break;
    if (gameState !== 'play') break;
    // Milestones.
    const room = roomAt(player.x + 16, player.y + 32)?.id;
    if (room && !log.route.includes(room)) log.route.push(room);
    // First-clear: a new room is looked over before moving on.
    if (fc && room && !log.rooms[room]) log.hesitate = 90;
    if (room && room !== log.lastRoom) { (log.trail ||= []).push(room + '@' + Math.round(clock / 1000) + 's(' + Math.round(player.x) + ',' + Math.round(player.y + player.height) + ')' + (waypoint ? '[wp]' : '') + (action ? '[' + action.kind + ']' : '') + (story?.locks?.length ? '[L:' + story.locks.map(l => l.id) + ']' : '')); log.lastRoom = room; }
    const step = story ? story.data.steps[story.step] : { id: 'firefight', type: 'fight' };
    if (ff && ff.phase === 'active') seg('wave ' + (ff.wave + 1));
    const stepId = step?.id;
    // Pacing: a segment starts on first entering one of its rooms, or when its step begins.
    for (const sg of pacing) if ((sg.from.room || []).includes(room) || sg.from.step === stepId) seg(sg.id);
    if (room) log.rooms[room] = (log.rooms[room] || 0) + STEP_MS;
    // Supply audit: inside a required fight (an active quota gate), the fewest
    // usable rounds held (every owned weapon, magazine and reserve) and how
    // long the player stood with none at all.
    const gp = room && story && gateProgress(room);
    if (gp && gp.state === 'active') {
      const rounds = WEAPON_KEYS.filter(k => player.ownedWeapons[k]).reduce((n, k) => n + player.ammoInClip[k] + player.reserveAmmo[k], 0);
      const a = (log.supply ||= {})[room] ||= { min: Infinity, dryMs: 0, grenadesMin: Infinity };
      a.min = Math.min(a.min, rounds); a.grenadesMin = Math.min(a.grenadesMin, player.grenades);
      if (rounds === 0) { a.dryMs += STEP_MS; a.dryFrom ??= Math.round((elapsedTime - (encounterState[gp.key]?.startedAt ?? 0)) / 1000); a.killsAtDry ??= gp.kills + '/' + gp.target; }
      a.caches = cacheLog.filter(c => c.room === room).length + '/' + pickups.filter(pk => pk.cache === room).length;
    }
    if (step?.timer && log.escapeStart == null) log.escapeStart = elapsedTime;
    // Target for this step.
    const anchorFor = id => storyPlan.anchors[id];
    if (!waypoint && log.deferred?.length && t % 600 === 0) waypoint = log.deferred.shift();
    if (waypoint && Math.abs(player.x - waypoint[0]) < 40 && surfaceAt(player.x, player.y + player.height)?.id === surfaceAt(waypoint[0], waypoint[1])?.id) waypoint = waypoints.shift() || null;
    // Between fights, a drop close by on this floor is picked up first, as a player would.
    for (const pk of pickups) if (Math.abs(pk.x - (player.x + 6)) < 14) pk.__tried = true;   // reached: taken, or not takeable (a full reserve)
    // Down to the last few rounds, as a player would: the room's nearest
    // ammo on this floor is worth a dash even with hostiles about.
    const held = WEAPON_KEYS.filter(k => player.ownedWeapons[k]).reduce((n, k) => n + player.ammoInClip[k] + player.reserveAmmo[k], 0);
    const scrounge = held < 8;
    const drop = (!foeNear() || scrounge) && pickups.filter(pk => !pk.__tried && (!scrounge || pk.type === 'ammo' || !foeNear()) && Math.abs(pk.x - player.x) < (scrounge ? 600 : 260) && Math.abs((pk.y + pk.height) - (player.y + player.height)) < 24 && surfaceAt(pk.x, player.y + player.height)?.id === surfaceAt(player.x, player.y + player.height)?.id)
      .sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
    // FIREFIGHT: the objective (their flag, your base when carrying, your own
    // flag when it is out; the next terminal, then extraction), else the
    // nearest opponent, else hold the start bay.
    const prey = !story && enemies.filter(e => e.firefight != null).sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
    let objective = null;
    if (ff?.phase === 'active' && ff.ctf) { const c = ff.ctf, F = c.flags; const p = F.enemy.carrier === 'player' ? (F.player.state === 'home' ? c.playerBase : F.player) : F.player.state !== 'home' ? F.player : F.enemy; objective = { x: p.x - 16, y: p.y }; }
    if (ff?.phase === 'active' && ff.inf) { const p = ff.inf.alarm ? ff.inf.extract : ff.inf.targets[ff.inf.index]; if (p) objective = { x: p.x - 16, y: p.y }; }
    let goal = !story ? (drop && !objective ? { x: drop.x - 10, y: player.y + player.height } : objective || (prey ? { x: prey.x, y: prey.y + prey.height } : { x: layout.arena.mission.start.x, y: layout.arena.mission.start.y }))
      : drop ? { x: drop.x - 10, y: player.y + player.height } : waypoint ? { x: waypoint[0], y: waypoint[1] } : step.type === 'reach' ? { x: (layout.exit.x0 + layout.exit.x1) / 2 - 16, y: layout.exit.y } : anchorFor(step.anchors ? ([opts.prefer, ...step.anchors].find(id => id && step.anchors.includes(id) && !story.done.has(id)) || step.anchors[0]) : step.anchor);
    // Told a console is locked out (its line names where the last guards are), go after them, as a player would.
    if (story && step.anchors && story.securedHint && step.anchors.includes(story.securedHint.id) && !story.done.has(story.securedHint.id) && anchorSecured(story.securedHint.id)) {
      const holdRoom = story.data.anchors[story.securedHint.id].clearOf;
      const left = enemies.filter(e => e.health > 0 && !e.defeated && roomAt(e.x + e.width / 2, e.y + e.height)?.id === holdRoom).sort((a, b) => Math.hypot(a.x - player.x, a.y - player.y) - Math.hypot(b.x - player.x, b.y - player.y));
      if (left.length && !drop) { goal = { x: left[0].x, y: left[0].y + left[0].height }; log.hunts = (log.hunts || 0) + (log.huntTarget === left[0] ? 0 : 1); log.huntTarget = left[0]; }
    }
    // A stall hint on the status line ("Last hostile…", "3 hostiles held up…"): follow it, as a player would.
    if (story && !drop && activeQuotaHint?.active && activeQuotaHint.enemy?.health > 0) { const e = activeQuotaHint.enemy; goal = { x: e.x, y: e.y + e.height }; if (log.hintTarget !== e) { log.hints = (log.hints || 0) + 1; log.hintTarget = e; } }
    const keys = new Set();
    // Shopping, as a player would between fights: the rifle once affordable,
    // then ammo for the weapon in hand.
    const dry = player.ammoInClip[player.weapon] === 0 && player.reserveAmmo[player.weapon] === 0;
    if (t % 120 === 0 && (!foeNear() || dry)) {
      const buy = i => { gameState = 'shop'; menuSelection = i; handleMenuInput({ key: 'Enter' }); gameState = 'play'; log.buys = (log.buys || 0) + 1; };
      if (!player.ownedWeapons.rifle && player.gold >= WEAPONS.rifle.cost) buy(SHOP_ITEMS.findIndex(i => i.key === 'rifle'));
      const ammoIdx = SHOP_ITEMS.findIndex(i => i.type === 'ammo' && i.ammoType === player.weapon);
      while (player.reserveAmmo[player.weapon] < WEAPONS[player.weapon].magazine && player.gold >= SHOP_ITEMS[ammoIdx].cost && (log.buys || 0) < 400) buy(ammoIdx);
    }
    // Combat: an enemy in front on this level, in range and in sight → stop and fire.
    // Sight from the muzzle (it sits above the body box and clears low cover) to the lower body.
    // A round flies level from the muzzle: fire when that line meets the foe's hurt box with nothing solid before it.
    const cy = player.y + player.height - 38;
    const hurtTop = e => e.y + e.height - (EXPANSION[e.type]?.hurt?.[1] || ORIGINAL_HURT[e.type]?.[1] || e.height);
    const foe = enemies.filter(e => cy >= hurtTop(e) && cy <= e.y + e.height && Math.abs(e.x - player.x) < 320 && !sightBlocked(player.x + 16, cy, e.x + e.width / 2, cy))
      .sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
    // A grenade at a close group or a tough foe now and then, as a player would.
    const close = enemies.filter(e => Math.abs(e.x - player.x) < 200 && Math.abs(e.x - player.x) > 70 && Math.abs(e.y + e.height - player.y - player.height) < 30);
    if (player.grenades > 0 && player.onGround && close.length && (close.length > 1 || close[0].health > 3) && clock - (log.lastGrenade ?? -1e9) > 4000) {
      const dir = close[0].x > player.x ? 1 : -1;
      if (player.facing === dir) { pressedKeys.add('g'); log.lastGrenade = clock; log.grenades = (log.grenades || 0) + 1; }
    }
    // A ghost overhead: aim up and fire.
    const above = !foe && enemies.find(e => e.type === 'ghost' && Math.abs(e.x + e.width / 2 - player.x - 16) < 36 && player.y - (e.y + e.height) > -8 && player.y - (e.y + e.height) < 150);
    if (above && player.onGround && !player.isClimbing) { keys.add('AimUp'); keys.add('v'); if (player.ammoInClip[player.weapon] === 0) { if (!player.reloading) pressedKeys.add('c'); } else if (!player.reloading && player.shootCooldown <= 0) pressedKeys.add('v'); }
    // A ranger on a ledge above: jump and fire near the top of the arc.
    const high = !foe && enemies.find(e => { if (e.type === 'ghost' || !e.onGround || e.ladder) return false; const dy = (player.y + player.height) - (e.y + e.height); return dy > 30 && dy < 75 && Math.abs(e.x - player.x) < 300 && Math.abs(e.x - player.x) > 40; });
    if (high && !action && (player.onGround || log.hopping)) {
      const dir = high.x > player.x ? 1 : -1;
      if (player.facing !== dir) keys.add(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
      else if (player.onGround && !player.isClimbing) { pressedKeys.add('Space'); log.hopping = true; }
    }
    if (high && player.ammoInClip[player.weapon] === 0 && !player.reloading) pressedKeys.add('c');
    if (log.hopping && !player.onGround && player.vy > -2.5) { if (player.shootCooldown <= 0 && !player.reloading) pressedKeys.add('v'); keys.add('v'); }
    if (log.hopping && player.onGround && player.vy >= 0 && !high) log.hopping = false;
    // A foe turning up while walking to a ladder or jump: stand and fight first.
    if (foe && !dry && action && action.phase === 'approach' && player.onGround && !player.isClimbing) action = null;
    // First-clear: a foe has to be in sight a moment before it draws fire, and not every chance to fire is taken.
    if (foe) foe.__seenAt ??= clock;
    const reacted = !fc || (foe && clock - foe.__seenAt >= 380);
    if (foe && player.onGround && !player.isClimbing && !action && !dry && !(scrounge && drop)) {
      const dir = foe.x > player.x ? 1 : -1;
      if (player.facing !== dir) keys.add(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
      else if (player.ammoInClip[player.weapon] === 0) { if (!player.reloading) pressedKeys.add('c'); }
      else if (reacted) {
        // First-clear: not every chance to fire is taken, and about 30% of rounds go astray (fired high).
        const miss = fc && Math.random() < 0.3;
        keys.add('v'); if (miss) keys.add('AimUp');
        if (!player.reloading && player.shootCooldown <= 0 && (!fc || Math.random() < 0.55)) pressedKeys.add('v');
      }
    } else if (player.onGround && !player.isClimbing || action) {
      const here = player.onGround ? surfaceAt(player.x, player.y + player.height) : null;
      const there = surfaceAt(goal.x, goal.y);
      // A held sector lock on this room: stay and fight rather than route around it.
      const heldHere = room && encounterState['lock:' + room + ':' + stepId]?.state === 'held';
      if (heldHere && !action) {
        const near = enemies.filter(e => Math.abs(e.y + e.height - player.y - player.height) < 30).sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
        // Hold the middle of the room's floor (not a corner under a ledge), turning toward the nearest foe.
        const rm = layout.rooms.find(r => r.id === room), mid = rm ? (rm.x0 + rm.x1) / 2 - 16 : player.x;
        if (near && Math.abs(near.x - player.x) > 200) keys.add(near.x > player.x ? 'ArrowRight' : 'ArrowLeft');
        else if (!near && Math.abs(mid - player.x) > 60 && surfaceAt(mid, player.y + player.height)?.id === surfaceAt(player.x, player.y + player.height)?.id) keys.add(mid > player.x ? 'ArrowRight' : 'ArrowLeft');
        log.holdTicks = (log.holdTicks || 0) + 1;
      } else if (!action && here && there && here.id !== there.id) {
        const plan = SS.shortestPath(graph().edges, here.id, there.id);
        if (plan?.length) action = { ...plan[0], phase: 'approach', started: t, key: graphKey, wait: fc ? 24 : 0 };
        else if (!story) { /* an arena opponent out of reach: hold and fight */ }
        else if (story.locks.length) { log.lockWait = (log.lockWait || 0) + 1; }   // a sealed room: hold and fight
        // A side point not reachable yet (behind a door that opens later): try it again later.
        else if (waypoint) { (log.deferred ||= []).push(waypoint); waypoint = waypoints.shift() || null; }
        else { log.stuck = 'no path ' + here.id + '→' + there.id + ' step ' + stepId; break; }
      }
      // Doors or locks changed under a planned move, or it timed out: plan again.
      graph();
      if (action && (action.key !== graphKey || t - action.started > 900)) {
        if (t - action.started > 900) log.replans = (log.replans || 0) + 1;
        action = null;
        if (log.replans > 40) { log.stuck = 'stuck at ' + Math.round(player.x) + ',' + Math.round(player.y); break; }
      }
      if (action) {
        const dir = action.dir;
        if (action.kind === 'ladder') {
          const tx = action.ladder.x + action.ladder.width / 2 - player.width / 2;
          if (action.phase === 'approach') { const dx = tx - player.x; if (Math.abs(dx) > 6) keys.add(dx > 0 ? 'ArrowRight' : 'ArrowLeft'); else action.phase = 'climb'; }
          if (action.phase === 'climb') { keys.add(dir < 0 ? 'ArrowUp' : 'ArrowDown'); if (player.isClimbing) action.on = true; if (action.on && !player.isClimbing && player.onGround) action.phase = 'done'; }
        } else {
          const runUp = action.kind === 'jump' && action.vx;
          const standX = runUp ? action.x - dir * 30 : action.x;
          if (action.phase === 'approach') { const dx = standX - player.x; if (Math.abs(dx) > 2.5) keys.add(dx > 0 ? 'ArrowRight' : 'ArrowLeft'); else if (Math.abs(player.vx) < 0.05 || runUp) action.phase = 'go'; }
          if (action.phase === 'go') {
            if (dir > 0) keys.add('ArrowRight'); if (dir < 0) keys.add('ArrowLeft');
            const crossed = !runUp || (player.x - action.x) * dir >= -2;
            if (action.kind === 'jump' && crossed && !action.jumped) { pressedKeys.add('Space'); action.jumped = true; action.phase = 'air'; }
            else if (action.kind === 'drop') action.phase = 'air';
          }
          if (action.phase === 'air') { if (dir > 0) keys.add('ArrowRight'); if (dir < 0) keys.add('ArrowLeft'); if (!player.onGround) action.left = true; if (action.left && player.onGround) action.phase = 'done'; if (!action.left && t - action.started > 400) action.phase = 'done'; }
        }
        if (action.phase === 'done') action = null;
      } else if (here && there && !heldHere) {
        // On the goal's surface: walk to it; interact at anchors.
        const dx = goal.x - player.x;
        if (Math.abs(dx) > 8) keys.add(dx > 0 ? 'ArrowRight' : 'ArrowLeft');
        else if (step.type === 'interact' && !waypoint && story?.near) pressedKeys.add('Enter');
        else if (ff?.inf && ffPrompt()) { pressedKeys.add('Enter'); log.uses = (log.uses || 0) + 1; }
        else if (fc && story?.near && story.data.anchors[story.near].optional) pressedKeys.add('Enter');
      }
    }
    // Re-planned while on a ladder: finish the climb toward the goal's level.
    if (!player.isClimbing) log.climbDir = 0;
    if (player.isClimbing && !action) { log.climbDir ||= goal.y < player.y + player.height ? -1 : 1; keys.add(log.climbDir < 0 ? 'ArrowUp' : 'ArrowDown'); log.ladderResume = (log.ladderResume || 0) + 1; }
    // First-clear: a pause on entering a room and before each climb or jump (fighting still allowed).
    if (fc && (log.hesitate > 0 || action?.wait > 0) && !player.isClimbing && player.onGround) {
      if (log.hesitate > 0) log.hesitate--; else action.wait--;
      keys.delete('ArrowLeft'); keys.delete('ArrowRight'); keys.delete('ArrowUp'); keys.delete('ArrowDown');
      if (action && action.phase === 'approach') action.started = t;
    }
    window.__lastAction = action && { kind: action.kind, phase: action.phase, x: action.x, dir: action.dir, age: t - action.started };
    keyboardKeys.clear();
    for (const k of keys) keyboardKeys.set(k, 1);
    const hp = player.health;
    updateGame(STEP_MS);
    if (player.health < hp) log.damage += hp - player.health;
    // Keep the bot alive for timing; count how often it would have needed healing.
    if (player.health < 25 && !fc) { player.health = 60; log.heals++; }
    if (gameState === 'play') clock += STEP_MS;
    if (step?.timer && story?.timer !== null) log.escapeLeft = Math.round(story.timer);
    for (const e of enemies) if (!e.__seen) { e.__seen = 1; log.types[e.type] = (log.types[e.type] || 0) + 1; if (!e.encounter && e.firefight == null) log.untagged = (log.untagged || 0) + 1; }
  }
  keyboardKeys.clear();
  log.endAt = Math.round(clock);
  log.kills = window.__kills || 0;
  log.locks = Object.entries(encounterState).filter(([k]) => k.startsWith('lock:')).map(([k, v]) => k.slice(5) + ' ' + v.state + (v.why ? ' (' + v.why + ' @' + Math.round(v.at / 1000) + 's)' : ''));
  log.budgets = Object.entries(encounterState).filter(([k]) => !k.startsWith('lock:')).map(([k, v]) => k + ' ' + v.spawned + '/' + (v.spawned + v.left));
  log.shots = window.__shots; log.hits = window.__hits; log.gold = player.gold;
  log.econ = { ...window.__econ, reserve: Object.fromEntries(WEAPON_KEYS.filter(k => player.ownedWeapons[k]).map(k => [k, player.ammoInClip[k] + player.reserveAmmo[k]])), owned: WEAPON_KEYS.filter(k => player.ownedWeapons[k]), buys: log.buys || 0,
    noAmmoReleases: Object.entries(encounterState).filter(([k, v]) => k.startsWith('lock:') && v.why === 'no ammo').length, timeoutReleases: Object.entries(encounterState).filter(([k, v]) => k.startsWith('lock:') && v.why === 'timeout').length };
  log.end = gameState + ':' + endKind;
  log.unseen = window.__unseen;
  // A room re-entered after at least 8 s elsewhere (a ladder on a room boundary isn't a backtrack).
  { const tr = (log.trail || []).map(t => { const [id, rest] = t.split('@'); return { id, at: parseInt(rest, 10) }; });
    log.backtracks = tr.filter((e, i) => { const j = tr.slice(0, i).map(o => o.id).lastIndexOf(e.id); return j >= 0 && (i === j + 1 ? false : tr[j + 1].at <= e.at - 8); }).map(e => e.id + '@' + e.at + 's'); }
  log.feedback = { landings: landLog.length, doors: doorLog.filter(d => d.played).length, lulls: lullLog.length };
  if (ff) log.ff = { seed: ff.seed, type: ff.type, result: ff.result, reason: ff.reason, cleared: ff.cleared, time: Math.round(ff.time), spawned: ff.spawned, dropped: ff.dropped, requeued: ff.requeued, fallback: ff.fallback,
    score: ff.ctf ? ff.ctf.score.player + '–' + ff.ctf.score.enemy : null, targets: ff.inf ? ff.inf.targets.filter(t => t.done).length + '/' + ff.inf.targets.length : null, interrupts: ff.inf?.interrupts ?? null,
    dodges: dodgeLog.filter(d => d.phase === 'leap').length, chasePeak: ffChaseLog.reduce((m, c) => Math.max(m, c.n), 0), chaseCap: FF.RULES.CHASE_CAP[SETTINGS.difficulty],
    duplicateDrops: window.__dupDrops || 0, endReason: ff.reason };
  log.total = Math.round(clock);
  delete log.huntTarget; delete log.hintTarget;
  log.escapeTime = log.escapeStart ? Math.round(elapsedTime - log.escapeStart) : null;
  return log;
};`;

(async () => {
  const server = await start(0);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const results = [];
  // Every branch of the mission unless --route names some.
  const sb = {}; sb.window = sb;
  for (const f of ['../story.js', '../missions.js']) vm.runInNewContext(fs.readFileSync(new URL(f, import.meta.url), 'utf8'), sb);
  const routes = mode === 'firefight' ? (ffSeed ? ffSeed.split(',') : ['1', '2']) : routeArg ? routeArg.split(',') : sb.SpaceMissions[stage].branches.map(b => b.id);
  for (const route of routes) {
    const context = await browser.newContext(portrait ? { ...devices['Pixel 5'], viewport: { width: 390, height: 844 } } : short ? { ...devices['iPhone SE'], viewport: { width: 568, height: 320 } } : phone ? { ...devices['Pixel 5'], viewport: { width: 844, height: 390 } } : { viewport: { width: 1280, height: 720 } });
    if (rngSeed) await context.addInitScript(seed => { let a = 2166136261; for (const ch of String(seed)) a = Math.imul(a ^ ch.charCodeAt(0), 16777619) >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }, rngSeed + ':' + route);
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.route(globPath('**/SPACE_COMMANDO/index.js'), async r => { const resp = await r.fetch(); r.fulfill({ response: resp, body: (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1'), headers: { ...resp.headers(), 'content-type': 'text/javascript' } }); });
    await page.goto(origin + '/SPACE_COMMANDO/');
    // The normal entry point: splash, intro, title, Star Map, Continue, film, docking scene.
    if (phone || portrait || short) await page.tap('#launch-game'); else await page.click('#launch-game');
    await page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready' && window.__ev('artReady'));
    await page.getByRole('button', { name: 'Create profile', exact: true }).click();
    await page.getByRole('button', { name: 'Save profile', exact: true }).click();
    const ev = s => page.evaluate(x => window.__ev(x), s);
    await ev(`SETTINGS.difficulty = '${difficulty}'; 1`);
    if (soundOff) await ev(`SETTINGS.sfxLevel = 0; SETTINGS.sfx = false; applySfxLevel(); stopEffects(); SETTINGS.musicLevel = 0; SETTINGS.audio = false; 1`);
    // Menus and results stay within the viewport (no page or panel scroll), checked at each screen the run reaches.
    const fits = async label => { const f = await page.evaluate(() => { const el = document.querySelector('.menu-panel'); return { page: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1, panel: Boolean(el) && !el.closest('[hidden]') && (el.scrollHeight > el.clientHeight + 1 || el.getBoundingClientRect().bottom > innerHeight + 1 || el.getBoundingClientRect().top < -1) }; }); if (f.page || f.panel) (globalThis.__overflow ||= []).push(label + JSON.stringify(f)); };
    await fits('title');
    // A later stage: the earlier ones cleared, this stage the saved entry.
    // A later stage is entered with a representative carried loadout (what
    // the earlier clears typically leave: the rifle and some savings), not a
    // fresh campaign's pistol.
    await ev(`window.carried = i => ({ ...defaultLoadout(), gold: 150 * i, weapon: 'rifle', owned: ['pistol', 'rifle'], clip: { pistol: WEAPONS.pistol.magazine, rifle: WEAPONS.rifle.magazine, shotgun: 0, laser: 0 }, reserve: { pistol: WEAPONS.pistol.magazine * 2, rifle: WEAPONS.rifle.magazine * 2, shotgun: 0, laser: 0 } }); 1`);
    // An old save: the campaign entry carries a checkpoint written before the authored missions (no layout tag), at the first checkpoint step's anchor.
    if (saveKind === 'old') await ev(`(() => { const ids = STAGES.map(s => s.id); const i = ids.indexOf('${stage}'); const data = STORY.STAGES['${stage}'];
      const k = data.steps.findIndex(st => st.checkpoint); const anchors = data.steps.slice(0, k + 1).flatMap(st => st.anchors || [st.anchor]);
      campaign = { unlocked: ids.slice(0, i + 1), cleared: ids.slice(0, i), entry: { stage: '${stage}', seed: freshSeed('${stage}'), loadout: carried(i), elapsed: 0,
        checkpoint: { step: k + 1, at: anchors.at(-1), done: anchors, fired: data.triggers.filter(t => !t.authored).map(t => t.id).slice(0, 2), loadout: carried(i), elapsed: 0 } } }; saveCampaign(campaign); return 1; })()`);
    else if (stage !== 'station' && !mapName) await ev(`(() => { const ids = STAGES.map(s => s.id); const i = ids.indexOf('${stage}');
      campaign = { unlocked: ids.slice(0, i + 1), cleared: ids.slice(0, i), entry: { stage: '${stage}', seed: freshSeed('${stage}'), loadout: carried(i), elapsed: 0, checkpoint: null } }; saveCampaign(campaign); return 1; })()`);
    if (mode === 'firefight') await ev(`campaign = { unlocked: STAGES.map(s => s.id), cleared: STAGES.map(s => s.id), entry: null }; saveCampaign(campaign); window.__ffSeed = ${Number(route) >>> 0}; const f = freshSeed; freshSeed = id => window.__ffSeed ?? f(id); 1`);
    await page.locator('.menu-layer button', { hasText: 'Story mode' }).click();
    await page.waitForTimeout(200); await fits('star map');
    if (mode === 'firefight' && ffType) {
      // The title's FIREFIGHT setup screen: destination, game type, Start (through the DOM on a phone, as a tap would).
      await ev(`handleMenuInput({ key: 'Escape' }); syncMenu(); 1`); await page.waitForTimeout(200);
      await page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT' }).first().click(); await page.waitForTimeout(250); await fits('firefight setup');
      const names = { station: 'Space Station', jungle: 'Jungle Planet', cyber: 'CyberCity', desert: 'Ancient Planet Ruins' };
      const typeName = { survival: 'Survival Waves', ctf: 'Capture the Flag', infiltrate: 'Infiltrate and Destroy' }[ffType];
      await page.evaluate(([d, t]) => { [...document.querySelectorAll('.ff-dest')].find(b => b.textContent.startsWith(d)).click(); [...document.querySelectorAll('.ff-type')].find(b => b.textContent.startsWith(t)).click(); document.querySelector('.ff-start').click(); }, [mapName || names[stage], typeName]);
    } else if (mode === 'firefight') {
      // (On a phone the map pages; the waypoint and its action are pressed through the DOM, as a tap on the paged view would.)
      const pick = ['station', 'jungle', 'cyber', 'desert'].indexOf(stage);
      if (phone || portrait || short) { await page.evaluate(i => document.querySelectorAll('.waypoint')[i].click(), pick); await page.waitForTimeout(150); await page.evaluate(() => document.querySelector('.map-actions .action-firefight').click()); }
      else { await page.locator('.waypoint').nth(pick).click(); await page.locator('.map-actions .action-firefight').click(); }
    } else await page.locator('.menu-layer button', { hasText: /Continue|Start/ }).first().click();
    if (mode === 'firefight') await page.waitForFunction(() => window.__ev?.('gameState') === 'play', null, { timeout: 20000 });
    await page.waitForTimeout(800);
    const entry = await ev(`STAGES[stageIndex].id + ' ' + gameState + ':' + (window.commandoFilm.open()?.src || '') + (sessionEntry?.checkpoint ? ' checkpoint ' + sessionEntry.checkpoint.at + ' (step ' + sessionEntry.checkpoint.step + ')' : '')`);
    if (/cinematic/.test(entry)) { await page.keyboard.press('Escape'); await page.waitForTimeout(400); }   // skip the film (a checkpoint resume has none)
    const sceneState = await ev(`gameState + ':' + (scene && scene.id)`);
    if (sceneState.startsWith('scene')) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }   // skip the opening scene
    await ev(BOT);
    await ev(`window.__frozen = true; 1`);
    const mission = mode === 'firefight' ? { branches: [{ id: `seed ${route}` }], pacing: Array.from({ length: 5 }, (_, i) => ({ id: 'wave ' + (i + 1), minutes: 0 })) }
      : await ev(`JSON.stringify({ branches: SpaceMissions[layout.mission].branches, pacing: SpaceMissions[layout.mission].pacing, explore: SpaceMissions[layout.mission].explore })`).then(JSON.parse);
    const branch = mission.branches.find(b => b.id === route) || mission.branches[0];
    // First-clear also looks into each optional room and anchor (missions.js `explore`), in route order.
    const explore = profile === 'first-clear' ? (mission.explore || []).filter(p => !p[3] || p[3] === branch.id) : [];
    const waypoints = [...(branch.via || []), ...explore.map(p => [p[0], p[1]])].sort((a, b) => a[0] - b[0]);
    const maxTicks = Number(arg('ticks', 60 * 60 * 45));
    const log = await ev(`__bot({ maxTicks: ${maxTicks}, waypoints: ${JSON.stringify(waypoints)}, prefer: ${JSON.stringify(branch.anchor || null)}, profile: '${profile}' })`);
    // The results screen the run ended on.
    await ev(`syncMenu(true); 1`); await page.waitForTimeout(300); await fits('results ' + log.end);
    if (process.argv.includes('--debug')) console.log('trail', (log.trail || []).join(' > '));
    if (process.argv.includes('--debug')) console.log('debug', JSON.stringify(await ev(`({ locks: story.locks.map(l => l.id), enc: encounterState, enemies: enemies.map(e => [e.type, Math.round(e.x), Math.round(e.y), e.encounter, e.health]), p: [Math.round(player.x), Math.round(player.y), player.facing, player.weapon, player.ammoInClip[player.weapon], player.reserveAmmo[player.weapon]], ps: { climbing: player.isClimbing, ladder: player.ladder && [player.ladder.x, player.ladder.top, player.ladder.bottom], vy: player.vy, h: player.height, ground: player.onGround, keys: [...keyboardKeys.keys()], hp: player.health, step: story.data.steps[story.step]?.id, gs: gameState, lastAction: window.__lastAction } })`)));
    results.push({ branch: branch.id, pacing: mission.pacing, entry, sceneState, ...log, errors: errors.length });
    // Retry same map from the results screen, as a player would, and play it again.
    for (let k = 1; k <= retries && mode === 'firefight'; k++) {
      await page.waitForTimeout(350);
      await page.locator('.menu-layer .menu-row', { hasText: 'Retry same map' }).first().click();
      await page.waitForTimeout(300);
      const same = await ev(`JSON.stringify({ seed: ff.seed, type: ff.type })`);
      await ev(BOT); await ev(`window.__frozen = true; 1`);
      const again = await ev(`__bot({ maxTicks: ${maxTicks}, waypoints: [], prefer: null, profile: '${profile}' })`);
      await ev(`syncMenu(true); 1`); await page.waitForTimeout(300); await fits('results retry ' + k);
      results.push({ branch: branch.id + ' retry ' + k + ' ' + same, pacing: mission.pacing, entry, sceneState, ...again, errors: errors.length });
    }
    await context.close();
  }
  await browser.close(); server.close();
  const fmt = ms => { if (ms == null || Number.isNaN(ms)) return '—'; const sec = Math.round(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  for (const r of results) {
    const order = r.pacing.map(p => p.id);
    const at = order.map(id => r.segments[id]);
    // A segment lasts until the next one to start (by time: a resumed run can skip or reorder segments).
    const dur = order.map((id, i) => at[i] == null ? null : Math.min(r.endAt, ...at.filter(v => v != null && v > at[i])) - at[i]);
    console.log(`\n${stage} · route ${r.branch} · ${profile} · ${saveKind} save · ${difficulty} · ${portrait ? 'phone portrait 390×844' : short ? 'short landscape 568×320' : phone ? 'phone landscape 844×390' : 'desktop'}${soundOff ? ' · sound off' : ''} · entry ${r.entry} → ${r.sceneState}`);
    console.log('  ' + order.map((id, i) => `${id} ${fmt(dur[i])}${r.pacing[i].minutes ? ` (budget ${r.pacing[i].minutes}:00)` : ''}`).join(' · ') + ` · total ${fmt(r.total)}`);
    if (r.ff) console.log(`  FIREFIGHT ${r.ff.type} seed ${r.ff.seed}: ${r.ff.result} (${r.ff.reason})${r.ff.type === 'survival' ? ` · waves cleared ${r.ff.cleared}/5` : r.ff.score ? ` · captures ${r.ff.score}` : ` · targets ${r.ff.targets} · interrupts ${r.ff.interrupts}`} · run clock ${fmt(r.ff.time)} · spawned ${r.ff.spawned}, requeued ${r.ff.requeued}, given up ${r.ff.dropped}${r.ff.fallback ? ' · standby arena' : ''} · elf dodges ${r.ff.dodges} · chase peak ${r.ff.chasePeak}/${r.ff.chaseCap} · duplicate drops ${r.ff.duplicateDrops}`);
    if (r.escapeStart != null) console.log(`  countdown: ${fmt(r.escapeTime)} used, ${fmt(r.escapeLeft)} left`);
    console.log(`  kills ${r.kills} (shots ${r.shots}, hits ${r.hits}) · damage taken ${Math.round(r.damage)} (bot healed ${r.heals}×) · deaths ${r.deaths}${r.retries.length ? ' (' + r.retries.join(', ') + ')' : ''} · end ${r.end}${r.stuck ? ' · ' + r.stuck : ''} · errors ${r.errors}`);
    if (r.supply) console.log(`  supply in required fights (fewest rounds held · time dry): ${Object.entries(r.supply).map(([room, a]) => `${room} ${a.min}${a.dryMs ? ` · dry ${(a.dryMs / 1000).toFixed(1)}s from ${a.dryFrom}s into the fight at ${a.killsAtDry}` : ''}${a.caches && a.caches !== '0/0' ? ` · caches ${a.caches} taken/left` : ''}`).join(' · ')}`);
    if (r.econ) { const e = r.econ, k = Math.max(1, r.kills); console.log(`  economy: ${r.kills} kills · gold ${e.gold} (${(e.gold / k).toFixed(2)}/kill) · ammo drops ${e.ammoDrops}, usable ${e.usable} rds (${(e.usableDamage / k).toFixed(1)} dmg/kill), wasted ${e.wasted} rds · health ${e.health} · end gold ${r.gold} · end rounds ${JSON.stringify(e.reserve)} · buys ${e.buys} · lock releases: no-ammo ${e.noAmmoReleases}, timeout ${e.timeoutReleases}`); }
    console.log(`  rooms: ${r.route.map(id => `${id} ${fmt(r.rooms[id])}`).join(' → ')}`);
    console.log(`  rough spots: unseen hits ${r.unseen.length}${r.unseen.length ? ' (' + r.unseen.slice(0, 8).join(', ') + (r.unseen.length > 8 ? ', …' : '') + ')' : ''} · backtracks ${r.backtracks.length ? r.backtracks.join(', ') : 'none'} · retry to play ${r.retryMs?.length ? r.retryMs.join('/') + ' ms' : '—'} · talk lines ${r.talkLines || 0} · lockout hunts ${r.hunts || 0} · stall hints followed ${r.hints || 0} · feedback: ${r.feedback.landings} hard landings, ${r.feedback.doors} door hisses, ${r.feedback.lulls} lulls`);
    console.log(`  enemy types: ${Object.entries(r.types).map(([t, n]) => `${t} ×${n}`).join(', ')}`);
    if (r.locks.length) console.log(`  locks: ${r.locks.join(' · ')}`);
    console.log(`  spawned/budget: ${r.budgets.join(' · ')}`);
  }
  if (globalThis.__overflow?.length) { console.log('OVERFLOW: ' + globalThis.__overflow.join(' · ')); process.exitCode = 1; }
  console.log('\n' + JSON.stringify(results.map(r => ({ stage, profile, branch: r.branch, deaths: r.deaths, segments: r.segments, rooms: r.rooms, total: r.total, escapeLeft: r.escapeLeft, kills: r.kills, types: r.types, end: r.end, stuck: r.stuck }))));
  // Cleared, without errors, and only the stage's own enemies.
  const allowed = sb.SpaceStory.ENEMIES[stage];
  const foreign = results.flatMap(r => Object.keys(r.types).filter(t => allowed && !allowed.includes(t)));
  if (foreign.length) console.log('FOREIGN ENEMIES: ' + foreign.join(', '));
  // Campaign pressure comes only from authored room budgets: no spawn without an encounter.
  const untagged = results.reduce((n, r) => n + (r.untagged || 0), 0);
  if (untagged) console.log(`UNTAGGED SPAWNS: ${untagged} (an endless spawner stacked with the authored waves)`);
  process.exit(results.every(r => (mode === 'firefight' ? /^gameover:firefight$/.test(r.end) : /^gameover:(cleared|complete)$/.test(r.end)) && !r.errors) && !foreign.length && !untagged && !globalThis.__overflow?.length ? 0 : 1);
})();
