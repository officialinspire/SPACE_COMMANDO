#!/usr/bin/env node
// Measured playthroughs of the authored campaign missions (Playwright,
// Chromium). A bot plays a mission from the normal entry point with
// keyboard input in the game's fixed simulation step: it routes over the
// validated movement graph (with each phase's doors shut), fights what is
// in front of it (jumping to shoot rangers on ledges), interacts with the
// story anchors, holds where a hold step asks and runs to the exit. Game
// time is measured per room and per pacing segment (missions.js `pacing`);
// it is a skilled-player lower bound, reported separately from the
// design budget.
//
//   node tests/playthrough.mjs                                   Station, both branches, Normal, desktop
//   node tests/playthrough.mjs --stage=jungle --route=canopy --phone
//   node tests/playthrough.mjs --stage=cyber --difficulty=hard
//
// A route is one of the mission's `branches`; the bot follows its `via`
// points. Stages after the first are entered as a fresh campaign entry
// (Star Map → Continue → film).
import { createRequire } from 'node:module';
import fs from 'node:fs';
import vm from 'node:vm';
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const stage = arg('stage', 'station');
const routeArg = arg('route', '');
const difficulty = arg('difficulty', 'normal');
const phone = process.argv.includes('--phone');

// The bot, evaluated inside the game's scope.
const BOT = String.raw`
window.__kills = 0;
{ const sp = spawnPickups; spawnPickups = e => { window.__kills++; return sp(e); }; }
window.__shots = 0; window.__hits = 0;
{ const fr = fireRound; fireRound = (k, w, u) => { window.__shots++; return fr(k, w, u); }; }
{ const de = damageEnemy; damageEnemy = (e, a, w, d) => { if (w !== 'grenade') window.__hits++; return de(e, a, w, d); }; }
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
  const pacing = window.SpaceMissions[layout.mission].pacing;
  let hpBefore = player.health, action = null, target = null, waypoints = [...opts.waypoints], waypoint = waypoints.shift() || null, startT = elapsedTime;
  const seg = (name) => { if (!(name in log.segments)) log.segments[name] = Math.round(elapsedTime - startT); };
  const kills0 = () => fallenSprites.length;
  const foeNear = () => enemies.some(e => Math.abs(e.x - player.x) < 260 && Math.abs(e.y - player.y) < 60);
  for (let t = 0; t < opts.maxTicks && gameState !== 'gameover'; t++) {
    if (gameState === 'scene') { log.scenes.push(scene.id); closeScene(false); continue; }
    if (gameState !== 'play') break;
    // Milestones.
    const room = roomAt(player.x + 16, player.y + 32)?.id;
    if (room && !log.route.includes(room)) log.route.push(room);
    if (room && room !== log.lastRoom) { (log.trail ||= []).push(room + '@' + Math.round((elapsedTime - startT) / 1000) + 's(' + Math.round(player.x) + ',' + Math.round(player.y + player.height) + ')' + (waypoint ? '[wp]' : '') + (action ? '[' + action.kind + ']' : '') + (story.locks.length ? '[L:' + story.locks.map(l => l.id) + ']' : '')); log.lastRoom = room; }
    const step = story.data.steps[story.step];
    const stepId = step?.id;
    // Pacing: a segment starts on first entering one of its rooms, or when its step begins.
    for (const sg of pacing) if ((sg.from.room || []).includes(room) || sg.from.step === stepId) seg(sg.id);
    if (room) log.rooms[room] = (log.rooms[room] || 0) + STEP_MS;
    if (step?.timer && log.escapeStart == null) log.escapeStart = elapsedTime;
    // Target for this step.
    const anchorFor = id => storyPlan.anchors[id];
    if (waypoint && Math.abs(player.x - waypoint[0]) < 40 && surfaceAt(player.x, player.y + player.height)?.id === surfaceAt(waypoint[0], waypoint[1])?.id) waypoint = waypoints.shift() || null;
    let goal = waypoint ? { x: waypoint[0], y: waypoint[1] } : step.type === 'reach' ? { x: (layout.exit.x0 + layout.exit.x1) / 2 - 16, y: layout.exit.y } : anchorFor(step.anchors ? step.anchors[0] : step.anchor);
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
    const cy = player.y + 14;
    const foe = enemies.filter(e => Math.abs((e.y + e.height / 2) - (player.y + player.height / 2)) < 22 && Math.abs(e.x - player.x) < 320 && !sightBlocked(player.x + 16, cy, e.x + e.width / 2, e.y + e.height / 2))
      .sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
    // A ranger on a ledge above: jump and fire near the top of the arc.
    const high = !foe && enemies.find(e => { if (e.type === 'ghost' || !e.onGround || e.ladder) return false; const dy = (player.y + player.height) - (e.y + e.height); return dy > 30 && dy < 75 && Math.abs(e.x - player.x) < 300 && Math.abs(e.x - player.x) > 40; });
    if (high && !action && (player.onGround || log.hopping)) {
      const dir = high.x > player.x ? 1 : -1;
      if (player.facing !== dir) keys.add(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
      else if (player.onGround && !player.isClimbing) { pressedKeys.add('Space'); log.hopping = true; }
    }
    if (high && player.ammoInClip[player.weapon] === 0 && !player.reloading) pressedKeys.add('x');
    if (log.hopping && !player.onGround && player.vy > -2.5) { if (player.shootCooldown <= 0 && !player.reloading) pressedKeys.add('z'); keys.add('z'); }
    if (log.hopping && player.onGround && player.vy >= 0 && !high) log.hopping = false;
    // A foe turning up while walking to a ladder or jump: stand and fight first.
    if (foe && action && action.phase === 'approach' && player.onGround && !player.isClimbing) action = null;
    if (foe && player.onGround && !player.isClimbing && !action && !dry) {
      const dir = foe.x > player.x ? 1 : -1;
      if (player.facing !== dir) keys.add(dir > 0 ? 'ArrowRight' : 'ArrowLeft');
      else if (player.ammoInClip[player.weapon] === 0) { if (!player.reloading) pressedKeys.add('x'); }
      else { keys.add('z'); if (!player.reloading && player.shootCooldown <= 0) pressedKeys.add('z'); }
    } else if (player.onGround && !player.isClimbing || action) {
      const here = player.onGround ? surfaceAt(player.x, player.y + player.height) : null;
      const there = surfaceAt(goal.x, goal.y);
      // A held sector lock on this room: stay and fight rather than route around it.
      const heldHere = room && encounterState['lock:' + room + ':' + stepId]?.state === 'held';
      if (heldHere && !action) {
        const near = enemies.filter(e => Math.abs(e.y + e.height - player.y - player.height) < 30).sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
        if (near && Math.abs(near.x - player.x) > 200) keys.add(near.x > player.x ? 'ArrowRight' : 'ArrowLeft');
        log.holdTicks = (log.holdTicks || 0) + 1;
      } else if (!action && here && there && here.id !== there.id) {
        const plan = SS.shortestPath(graph().edges, here.id, there.id);
        if (plan?.length) action = { ...plan[0], phase: 'approach', started: t, key: graphKey };
        else if (story.locks.length) { log.lockWait = (log.lockWait || 0) + 1; }   // a sealed room: hold and fight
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
        else if (step.type === 'interact' && !waypoint && story.near) pressedKeys.add('e');
      }
    }
    // Re-planned while on a ladder: finish the climb toward the goal's level.
    if (!player.isClimbing) log.climbDir = 0;
    if (player.isClimbing && !action) { log.climbDir ||= goal.y < player.y + player.height ? -1 : 1; keys.add(log.climbDir < 0 ? 'ArrowUp' : 'ArrowDown'); log.ladderResume = (log.ladderResume || 0) + 1; }
    window.__lastAction = action && { kind: action.kind, phase: action.phase, x: action.x, dir: action.dir, age: t - action.started };
    keyboardKeys.clear();
    for (const k of keys) keyboardKeys.set(k, 1);
    const hp = player.health;
    updateGame(STEP_MS);
    if (player.health < hp) log.damage += hp - player.health;
    // Keep the bot alive for timing; count how often it would have needed healing.
    if (player.health < 25) { player.health = 60; log.heals++; }
    if (step?.timer && story?.timer !== null) log.escapeLeft = Math.round(story.timer);
    for (const e of enemies) log.types[e.type] = (log.types[e.type] || 0) + (e.__seen ? 0 : (e.__seen = 1));
  }
  keyboardKeys.clear();
  log.endAt = Math.round(elapsedTime - startT);
  log.kills = window.__kills || 0;
  log.locks = Object.entries(encounterState).filter(([k]) => k.startsWith('lock:')).map(([k, v]) => k.slice(5) + ' ' + v.state + (v.why ? ' (' + v.why + ' @' + Math.round(v.at / 1000) + 's)' : ''));
  log.budgets = Object.entries(encounterState).filter(([k]) => !k.startsWith('lock:')).map(([k, v]) => k + ' ' + v.spawned + '/' + (v.spawned + v.left));
  log.shots = window.__shots; log.hits = window.__hits; log.gold = player.gold;
  log.end = gameState + ':' + endKind;
  log.total = Math.round(elapsedTime - startT);
  log.escapeTime = log.escapeStart ? Math.round(elapsedTime - log.escapeStart) : null;
  return log;
};`;

(async () => {
  const server = await start(0);
  const origin = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const results = [];
  // Every branch of the mission unless --route names some.
  const sb = {}; sb.window = sb; vm.runInNewContext(fs.readFileSync(new URL('../missions.js', import.meta.url), 'utf8'), sb);
  const routes = routeArg ? routeArg.split(',') : sb.SpaceMissions[stage].branches.map(b => b.id);
  for (const route of routes) {
    const context = await browser.newContext(phone ? { ...devices['Pixel 5'], viewport: { width: 844, height: 390 } } : { viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e)));
    await page.route('**/SPACE_COMMANDO/index.js', async r => { const resp = await r.fetch(); r.fulfill({ response: resp, body: (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1'), headers: { ...resp.headers(), 'content-type': 'text/javascript' } }); });
    await page.goto(origin + '/SPACE_COMMANDO/');
    // The normal entry point: splash, intro, title, Star Map, Continue, film, docking scene.
    if (phone) await page.tap('#launch-game'); else await page.click('#launch-game');
    await page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
    await page.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready' && window.__ev('artReady'));
    const ev = s => page.evaluate(x => window.__ev(x), s);
    await ev(`SETTINGS.difficulty = '${difficulty}'; 1`);
    // A later stage: the earlier ones cleared, this stage the saved entry.
    if (stage !== 'station') await ev(`(() => { const ids = STAGES.map(s => s.id); const i = ids.indexOf('${stage}');
      campaign = { unlocked: ids.slice(0, i + 1), cleared: ids.slice(0, i), entry: { stage: '${stage}', seed: freshSeed('${stage}'), loadout: defaultLoadout(), elapsed: 0, checkpoint: null } }; saveCampaign(campaign); return 1; })()`);
    await page.locator('.menu-layer button', { hasText: 'Star map' }).click();
    await page.locator('.menu-layer button', { hasText: /Continue|Start/ }).first().click();
    await page.waitForTimeout(800);
    const entry = await ev(`STAGES[stageIndex].id + ' ' + gameState + ':' + (window.commandoFilm.open()?.src || '')`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);       // skip the film
    const sceneState = await ev(`gameState + ':' + (scene && scene.id)`);
    if (sceneState.startsWith('scene')) { await page.keyboard.press('Escape'); await page.waitForTimeout(300); }   // skip the opening scene
    await ev(BOT);
    await ev(`window.__frozen = true; 1`);
    const mission = await ev(`JSON.stringify({ branches: SpaceMissions[layout.mission].branches, pacing: SpaceMissions[layout.mission].pacing })`).then(JSON.parse);
    const branch = mission.branches.find(b => b.id === route) || mission.branches[0];
    const waypoints = branch.via || [];
    const maxTicks = Number(arg('ticks', 60 * 60 * 30));
    const log = await ev(`__bot({ maxTicks: ${maxTicks}, waypoints: ${JSON.stringify(waypoints)} })`);
    if (process.argv.includes('--debug')) console.log('trail', (log.trail || []).join(' > '));
    if (process.argv.includes('--debug')) console.log('debug', JSON.stringify(await ev(`({ locks: story.locks.map(l => l.id), enc: encounterState, enemies: enemies.map(e => [e.type, Math.round(e.x), Math.round(e.y), e.encounter, e.health]), p: [Math.round(player.x), Math.round(player.y), player.facing, player.weapon, player.ammoInClip[player.weapon], player.reserveAmmo[player.weapon]], ps: { climbing: player.isClimbing, ladder: player.ladder && [player.ladder.x, player.ladder.top, player.ladder.bottom], vy: player.vy, h: player.height, ground: player.onGround, keys: [...keyboardKeys.keys()], hp: player.health, step: story.data.steps[story.step]?.id, gs: gameState, lastAction: window.__lastAction } })`)));
    results.push({ branch: branch.id, pacing: mission.pacing, entry, sceneState, ...log, errors: errors.length });
    await context.close();
  }
  await browser.close(); server.close();
  const fmt = ms => { if (ms == null || Number.isNaN(ms)) return '—'; const sec = Math.round(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  for (const r of results) {
    const order = r.pacing.map(p => p.id);
    const at = order.map(id => r.segments[id]);
    const dur = order.map((id, i) => at[i] == null ? null : (at.slice(i + 1).find(v => v != null) ?? r.endAt) - at[i]);
    console.log(`\n${stage} · route ${r.branch} · ${difficulty} · ${phone ? 'phone 844×390' : 'desktop'} · entry ${r.entry} → ${r.sceneState}`);
    console.log('  ' + order.map((id, i) => `${id} ${fmt(dur[i])} (budget ${r.pacing[i].minutes}:00)`).join(' · ') + ` · total ${fmt(r.total)}`);
    if (r.escapeStart != null) console.log(`  countdown: ${fmt(r.escapeTime)} used, ${fmt(r.escapeLeft)} left`);
    console.log(`  kills ${r.kills} (shots ${r.shots}, hits ${r.hits}) · damage taken ${Math.round(r.damage)} (bot healed ${r.heals}×) · end ${r.end}${r.stuck ? ' · ' + r.stuck : ''} · errors ${r.errors}`);
    console.log(`  rooms: ${r.route.map(id => `${id} ${fmt(r.rooms[id])}`).join(' → ')}`);
    console.log(`  enemy types: ${Object.entries(r.types).map(([t, n]) => `${t} ×${n}`).join(', ')}`);
    if (r.locks.length) console.log(`  locks: ${r.locks.join(' · ')}`);
    console.log(`  spawned/budget: ${r.budgets.join(' · ')}`);
  }
  console.log('\n' + JSON.stringify(results.map(r => ({ stage, branch: r.branch, segments: r.segments, rooms: r.rooms, total: r.total, escapeLeft: r.escapeLeft, kills: r.kills, types: r.types, end: r.end, stuck: r.stuck }))));
  // Cleared, without errors, and only the stage's own enemies.
  const allowed = { station: ['zombie', 'ghost', 'robot', 'alien'], jungle: ['jungle-dinosaur', 'jungle-dark-elf'], cyber: ['cybercity-thug', 'cybercity-police'] }[stage];
  const foreign = results.flatMap(r => Object.keys(r.types).filter(t => allowed && !allowed.includes(t)));
  if (foreign.length) console.log('FOREIGN ENEMIES: ' + foreign.join(', '));
  process.exit(results.every(r => r.end === 'gameover:cleared' && !r.errors) && !foreign.length ? 0 : 1);
})();
