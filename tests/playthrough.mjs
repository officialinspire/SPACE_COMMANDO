#!/usr/bin/env node
// Measured playthrough of the authored Space Station (Playwright, Chromium).
// A bot plays the campaign mission from the normal entry point with
// keyboard input in the game's fixed simulation step: it routes over the
// validated movement graph (with each phase's doors shut), fights what is
// in front of it, interacts with the story anchors and runs the escape.
// Game time is measured per segment; it is a skilled-player lower bound,
// reported separately from the design budget in missions.js.
//
//   node tests/playthrough.mjs                          both branches, Normal, desktop
//   node tests/playthrough.mjs --route=crawlway --difficulty=hard --phone
//
// Prints segment times (ingress, investigation, engineering, extraction),
// the escape's remaining countdown, kills and the bot's damage taken.
import { createRequire } from 'node:module';
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const arg = (k, d) => (process.argv.find(a => a.startsWith(`--${k}=`)) || '').split('=')[1] || d;
const routes = arg('route', 'crawlway,catwalk').split(',');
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
  const log = { segments: {}, kills: 0, damage: 0, heals: 0, escapeLeft: null, scenes: [], stuck: null, route: [] };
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
    if (room === 'observation-bay' || room === 'bay-plenum') seg('ingress');
    const stepId = story.data.steps[story.step]?.id;
    // Investigation: the observation bay (the analyst, the drive, the lockdown) until engineering.
    if (room === 'engineering-entry') seg('investigation');
    if (stepId === 'escape') { seg('engineering'); if (log.escapeLeft === null) log.escapeStart = elapsedTime; }
    // Target for this step.
    const anchorFor = id => storyPlan.anchors[id];
    if (waypoint && Math.abs(player.x - waypoint[0]) < 40 && surfaceAt(player.x, player.y + player.height)?.id === surfaceAt(waypoint[0], waypoint[1])?.id) waypoint = waypoints.shift() || null;
    let goal = waypoint ? { x: waypoint[0], y: waypoint[1] } : stepId === 'escape' ? { x: (layout.exit.x0 + layout.exit.x1) / 2 - 16, y: layout.exit.y } : anchorFor(story.data.steps[story.step].anchors[0]);
    const keys = new Set();
    // Shopping, as a player would between fights: the rifle once affordable,
    // then ammo for the weapon in hand.
    if (t % 120 === 0 && !foeNear()) {
      const buy = i => { gameState = 'shop'; menuSelection = i; handleMenuInput({ key: 'Enter' }); gameState = 'play'; log.buys = (log.buys || 0) + 1; };
      if (!player.ownedWeapons.rifle && player.gold >= WEAPONS.rifle.cost) buy(SHOP_ITEMS.findIndex(i => i.key === 'rifle'));
      const ammoIdx = SHOP_ITEMS.findIndex(i => i.type === 'ammo' && i.ammoType === player.weapon);
      while (player.reserveAmmo[player.weapon] < WEAPONS[player.weapon].magazine && player.gold >= SHOP_ITEMS[ammoIdx].cost && (log.buys || 0) < 400) buy(ammoIdx);
    }
    // Combat: an enemy in front on this level, in range and in sight → stop and fire.
    const cy = player.y + 14;
    const foe = enemies.filter(e => Math.abs((e.y + e.height / 2) - (player.y + player.height / 2)) < 22 && Math.abs(e.x - player.x) < 320 && !sightBlocked(player.x + 16, cy, e.x + e.width / 2, e.y + e.height / 2))
      .sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
    // A foe turning up while walking to a ladder or jump: stand and fight first.
    if (foe && action && action.phase === 'approach' && player.onGround && !player.isClimbing) action = null;
    if (foe && player.onGround && !player.isClimbing && !action) {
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
        else if (stepId !== 'escape' && !waypoint && story.near) pressedKeys.add('e');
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
    if (stepId === 'escape' && story?.timer !== null) log.escapeLeft = Math.round(story.timer);
  }
  keyboardKeys.clear();
  seg('extraction');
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
    await page.locator('.menu-layer button', { hasText: 'Star map' }).click();
    await page.locator('.menu-layer button', { hasText: /Continue|Start/ }).first().click();
    await page.waitForTimeout(800);
    const entry = await ev(`gameState + ':' + (window.commandoFilm.open()?.src || '')`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(400);       // skip the film
    const sceneState = await ev(`gameState + ':' + (scene && scene.id)`);
    await page.keyboard.press('Escape'); await page.waitForTimeout(300);       // skip the docking scene
    await ev(BOT);
    await ev(`window.__frozen = true; 1`);
    // Through the branch: the crawlway's floor, or onto the first catwalk and along it.
    const waypoints = route === 'crawlway' ? [[2500, 528]] : [[2100, 388], [2700, 388]];
    const maxTicks = Number(arg('ticks', 60 * 60 * 30));
    const log = await ev(`__bot({ maxTicks: ${maxTicks}, waypoints: ${JSON.stringify(waypoints)} })`);
    if (process.argv.includes('--debug')) console.log('trail', (log.trail || []).join(' > '));
    if (process.argv.includes('--debug')) console.log('debug', JSON.stringify(await ev(`({ locks: story.locks.map(l => l.id), enc: encounterState, enemies: enemies.map(e => [e.type, Math.round(e.x), Math.round(e.y), e.encounter, e.health]), p: [Math.round(player.x), Math.round(player.y), player.facing, player.weapon, player.ammoInClip[player.weapon], player.reserveAmmo[player.weapon]], ps: { climbing: player.isClimbing, ladder: player.ladder && [player.ladder.x, player.ladder.top, player.ladder.bottom], vy: player.vy, h: player.height, ground: player.onGround, keys: [...keyboardKeys.keys()], hp: player.health, step: story.data.steps[story.step]?.id, gs: gameState, lastAction: window.__lastAction } })`)));
    results.push({ route, entry, sceneState, ...log, errors: errors.length });
    await context.close();
  }
  await browser.close(); server.close();
  const fmt = ms => { if (ms == null || Number.isNaN(ms)) return '—'; const sec = Math.round(ms / 1000); return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`; };
  for (const r of results) {
    const s = r.segments;
    console.log(`\nroute ${r.route} · ${difficulty} · ${phone ? 'phone 844×390' : 'desktop'} · entry ${r.entry} → ${r.sceneState}`);
    console.log(`  ingress ${fmt(s.ingress)} · investigation ${fmt(s.investigation - s.ingress)} · engineering ${fmt(s.engineering - s.investigation)} · extraction ${fmt(s.extraction - s.engineering)} · total ${fmt(r.total)}`);
    console.log(`  escape: ${fmt(r.escapeTime)} used of 1:15, ${fmt(r.escapeLeft)} left · kills ${r.kills} (shots ${r.shots}, hits ${r.hits}) · damage taken ${Math.round(r.damage)} (bot healed ${r.heals}×) · end ${r.end}${r.stuck ? ' · ' + r.stuck : ''} · errors ${r.errors}`);
    console.log(`  rooms: ${r.route.join(' → ')}`);
    console.log(`  locks: ${r.locks.join(' · ')}`);
    console.log(`  spawned/budget: ${r.budgets.join(' · ')}`);
  }
  console.log('\n' + JSON.stringify(results.map(r => ({ route: r.route, segments: r.segments, total: r.total, escapeTime: r.escapeTime, escapeLeft: r.escapeLeft, kills: r.kills, end: r.end, stuck: r.stuck }))));
  process.exit(results.every(r => r.end === 'gameover:cleared' && !r.errors) ? 0 : 1);
})();
