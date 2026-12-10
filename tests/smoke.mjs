#!/usr/bin/env node
// Browser smoke suite for the static build (Playwright, Chromium). It starts
// tests/serve.mjs itself and exercises the game as shipped; the only change
// it makes is a test hook that exposes init()'s scope (window.__ev), added
// to the served copy of index.js in the browser, never to the file.
//
//   node tests/smoke.mjs                      all groups (about 6 min)
//   node tests/smoke.mjs --only=touch,saves   some groups
//   node tests/smoke.mjs --perf               also the throttled startup and frame-pacing report
//   node tests/smoke.mjs --list               group names
//
// Needs Playwright with Chromium: `npm i --no-save playwright && npx playwright install chromium`
// (or a global install). Exits non-zero on any failure.
import { createRequire } from 'node:module';
import { start, ROOT as REPO } from './serve.mjs';
import fs from 'node:fs';
import os from 'node:os';
import pathMod from 'node:path';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');
// Route patterns match the URL's path, whatever its query (the release's ?v=<build>).
const globPath = glob => { const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$'); return url => re.test(url.origin + url.pathname); };

const args = process.argv.slice(2);
const only = (args.find(a => a.startsWith('--only=')) || '').slice(7).split(',').filter(Boolean);
const PERF = args.includes('--perf');
let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) pass++; else { fail++; failures.push(name); }
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail !== '' && (!ok || process.env.VERBOSE) ? ' — ' + detail : ''}`);
}
const wait = ms => new Promise(r => setTimeout(r, ms));

let ORIGIN, browser;
const BASE = '/SPACE_COMMANDO/';

// A page on the build. `films: false` empties the stage-entry films (for
// groups that drive stage entries directly); `boot: true` taps through the
// splash and skips the intro as a player would.
// `sw: true` lets the service worker run (it serves index.js from its cache,
// so the test hook below then only reaches what the network serves);
// `preload: true` gives the preload queue the real asset list (otherwise an
// empty one, so a page doesn't download the whole game for every test).
async function chooseProfile(p) {
  const create = p.getByRole('button', { name: 'Create profile', exact: true });
  if (await create.isVisible()) {
    await create.click();
    await p.getByRole('button', { name: 'Save profile', exact: true }).click();
  } else await p.getByRole('button', { name: 'Select profile', exact: true }).click();
  await p.waitForFunction(() => document.body.dataset.state === 'start');
}

async function page({ base = BASE, device, viewport, films = true, boot = true, block = [], init, initArg, reducedMotion, sw = false, preload = false, context: shared, pickProfile = true, beforeLoad } = {}) {
  const ctxOpts = device ? { ...devices[device] } : { viewport: viewport || { width: 1280, height: 720 } };
  if (device && viewport) ctxOpts.viewport = viewport;
  if (!sw) ctxOpts.serviceWorkers = 'block';
  const context = shared || await browser.newContext(ctxOpts);
  if (!films) await context.addInitScript(() => { let v; Object.defineProperty(window, 'SpaceStory', { configurable: true, get: () => v, set: x => { v = x; if (x) x.FILMS = {}; } }); });
  if (init) await context.addInitScript(init, initArg);
  const p = await context.newPage();
  if (reducedMotion) await p.emulateMedia({ reducedMotion });
  const errors = [], requests = [], failed = [];
  p.on('pageerror', e => errors.push(String(e)));
  p.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  p.on('request', r => requests.push(r.url()));
  p.on('requestfailed', r => failed.push(`${r.url()} ${r.failure()?.errorText}`));
  p.on('response', r => { if (r.status() >= 400) failed.push(`${r.url()} ${r.status()}`); });
  await p.route(globPath(`**${base}index.js`), async route => {
    const resp = await route.fetch();
    const body = (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1');
    route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-type': 'text/javascript' } });
  });
  for (const pattern of block) await p.route(globPath(pattern), r => r.abort());
  if (!preload) await p.route(globPath(`**${base}runtime-assets.json`), async route => {
    const resp = await route.fetch(); const m = await resp.json(); route.fulfill({ response: resp, body: JSON.stringify({ ...m, files: m.files.filter(f => f.g === 'shell') }) });
  });
  if (beforeLoad) await beforeLoad(p);
  await p.goto(ORIGIN + base);
  // Story pacing in the game is press-paced (one line per Next). Most groups
  // test other things, so the harness presses Next for them at the old
  // reading pace (a line's duration, in simulation or scene time). A group
  // that tests the pacing itself sets window.__autoTalk = false.
  const AUTO_TALK = `(() => { if (window.__autoTalkOn) return 1; window.__autoTalkOn = true; window.__autoTalk = true;
    // (A talk's open and close let go of held input; legacy tests hold keys across ticks, so not for them.)
    { const rel = releaseHeldInput; releaseHeldInput = () => { if (!window.__autoTalk) rel(); }; }
    // (Nor does a line on screen take the keys from them: in legacy pacing it is not modal.)
    { const to = talkOpen; talkOpen = () => (window.__autoTalk ? false : to()); }
    // (Legacy pacing: the line shows for its duration while the world runs under it; queued lines wait their turn.)
    { const ug = updateGame; updateGame = dt => {
        if (!(window.__autoTalk && story && story.talk && story.caption)) return ug(dt);
        story.caption.left -= dt; if (story.caption.left <= 0) advanceTalk();
        if (!(story && story.talk)) return ug(dt);
        const t = story.talk, q = story.queue, cap = story.caption; story.talk = null; story.queue = [];
        // (If the story closed the line meanwhile, a scene opening say, the talk stays closed.)
        try { ug(dt); } finally { if (story) { const said = story.queue; if (story.caption === cap && cap) { story.queue = q.concat(said); if (!story.talk) story.talk = t; syncChannelBed(cap.line); } } }
      }; }
    { const sa = stageAdvance; stageAdvance = (ms, next) => { sa(ms, next); const st = scene && scene.stage; if (next || !window.__autoTalk || !st) return;
        const b = st.def.beats[st.i]; if (b && b.do === 'say' && st.shown === st.i && st.t >= st.wait) { st.said.add(b.line); st.i++; st.t = 0; sa(0); } else if (!b && st.end) closeScene(false); }; }
    // The audio group's caption stepper, at the old pace.
    window.updateCaptions = dt => { if (!story) return; if (!story.talk) updateTalk(dt); if (story.talk && story.caption) { story.caption.left -= dt; if (story.caption.left <= 0) advanceTalk(); } };
    // (Legacy pacing keeps the world running, so the touch controls stay up under a line.)
    setInterval(() => { if (window.__autoTalk) document.body.removeAttribute('data-talk'); }, 30);
    { const so = openTalk; openTalk = () => { so(); if (window.__autoTalk) document.body.removeAttribute('data-talk'); }; }
    { const sl = showTalkLine; showTalkLine = line => { sl(line); if (window.__autoTalk) talkActions.hidden = true; }; }
    setInterval(() => { if (window.__autoTalk && scene && !scene.stage && gameState === 'scene' && performance.now() - (scene.shownAt || 0) > scene.left) advanceScene(); }, 50);
    return 1; })()`;
  // Installed on the first evaluation of each page load (a reload resets it).
  const ev = async s => { await p.evaluate(a => { if (window.__ev && !window.__autoTalkOn) window.__ev(a); }, AUTO_TALK).catch(() => {}); return p.evaluate(x => window.__ev(x), s); };
  const g = { context, page: p, ev, errors, requests, failed, close: () => context.close() };
  g.autoTalk = () => ev(AUTO_TALK);
  if (boot) {
    await p.click('#launch-game');
    await p.waitForFunction(() => !document.getElementById('skip-intro').closest('[hidden]') || document.body.dataset.boot === 'ready', null, { timeout: 15000 });
    await p.click('#skip-intro', { timeout: 3000 }).catch(() => {});
    await p.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready', null, { timeout: 20000 });
    await p.waitForFunction(() => window.__ev('artReady'), null, { timeout: 10000 });
    if (pickProfile) await chooseProfile(p);
  } else await p.waitForFunction(() => window.__ev, null, { timeout: 20000 });
  await g.autoTalk().catch(() => {});
  return g;
}

// In-page helpers for driving stages deterministically.
const HELPERS = `
  window.calm = () => { enemies = []; enemyBullets = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 100; };
  window.tick = (n, key) => { for (let i = 0; i < n && gameState === 'play'; i++) { if (key) keyboardKeys.set(key, 1); updateGame(STEP_MS); } if (key) keyboardKeys.delete(key); return gameState; };
  window.tp = id => { const def = story.data.anchors[id]; if (def.after) story.heard.add(def.after); const a = storyPlan.anchors[id];
    player.x = a.x; player.y = a.y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
  // Interact at an anchor. The analyst's staged recovery scene is played through (Next) unless \`keep\` asks to leave it open.
  window.use = (id, keep = false) => { tp(id); tick(2); for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; enemies = []; pressedKeys.add('Enter'); updateGame(STEP_MS);
    if (!keep) { let guard = 0; while (scene && scene.stage && guard++ < 40) advanceScene(); } tick(3); };
  window.toExit = () => { if (layout.exit?.clearOf) layout.exit = { ...layout.exit, clearOf: null }; const ax = layout.exit ? (layout.exit.x0 + layout.exit.x1) / 2 - 16 : null; player.x = ax ?? worldWidth - 90; player.y = layout.goal.y - player.height; player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); return tick(60, ax === null ? 'ArrowRight' : null); };
  // Play the current campaign stage to its end: interact, hold and reach steps; scenes skipped as they open.
  window.drive = () => { const seen = { timers: [], scenes: [], steps: [] }; let guard = 0;
    // A mid-stage film (the hauler reveal) is skipped like a scene; its still scene follows.
    const skipFilm = () => { if (window.commandoFilm.open()) { seen.scenes.push('film:' + window.commandoFilm.open().src.split('/').pop()); finishFilm('t'); } if (scene) { seen.scenes.push(scene.id); closeScene(true); } };
    while ((gameState === 'play' || gameState === 'cinematic' || gameState === 'scene') && guard++ < 40) {
      skipFilm(); if (gameState !== 'play') continue;
      calm(); const step = story.data.steps[story.step]; seen.steps.push(step.id);
      if (story.timer !== null) seen.timers.push(Math.round(story.timer));
      if (step.type === 'interact') for (const id of step.anchors) { if (!story.done.has(id)) use(id); if (scene) { seen.scenes.push(scene.id); closeScene(true); } }
      else if (step.type === 'hold') { tp(step.anchor); for (let i = 0; i < (step.seconds + 3) * 60 && story.data.steps[story.step] === step; i++) { player.health = 100; updateGame(STEP_MS); if (scene) { seen.scenes.push(scene.id); closeScene(true); } } }
      else { const t0 = story.timer; tick(30); if (t0 !== null) seen.timers.push(Math.round(story.timer)); toExit(); }
      if (scene) { seen.scenes.push(scene.id); closeScene(true); }
    }
    if (scene) { seen.scenes.push(scene.id); closeScene(true); }
    return { ...seen, state: gameState, end: endKind }; };
  1`;

// A menu target on another tab or page: tap (or click) through the tabs and
// Next pages as a player would, until it is visible. Returns the presses used.
async function reveal(g, target, { tap = true } = {}) {
  const press = async loc => { if (tap) await loc.tap(); else await loc.click(); await wait(80); };
  const presses = [];
  if (await target.isVisible()) return presses;
  const tabs = g.page.locator('.menu-layer .menu-tab');
  const tabCount = await tabs.count();
  for (let t = 0; t < Math.max(1, tabCount); t++) {
    if (tabCount && await tabs.nth(t).isVisible()) { await press(tabs.nth(t)); presses.push('tab ' + t); }
    for (let i = 0; i < 12 && !(await target.isVisible()); i++) {
      const next = g.page.locator('.menu-layer .pager-next');
      if (!(await next.isVisible()) || (await next.getAttribute('aria-disabled')) === 'true') break;
      await press(next); presses.push('next');
    }
    if (await target.isVisible()) return presses;
  }
  return presses;
}

// CDP touch for real multi-touch.
async function touch(g) {
  const cdp = await g.context.newCDPSession(g.page);
  const pts = new Map();
  const send = type => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: [...pts.values()] });
  const box = async sel => g.page.locator(sel).boundingBox();
  return {
    at: async (sel, fx = 0, fy = 0) => { const b = await box(sel); return [b.x + b.width / 2 + fx * b.width / 2, b.y + b.height / 2 + fy * b.height / 2]; },
    down: async (id, [x, y]) => { pts.set(id, { id, x, y }); await send('touchStart'); },
    move: async (id, [x, y]) => { pts.set(id, { id, x, y }); await send('touchMove'); },
    up: async id => { const pt = pts.get(id); pts.delete(id); if (pt) await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [pt] }); },
    cancel: async () => { pts.clear(); await cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }).catch(() => {}); }
  };
}

// The combat arena helpers (a clear stretch with one enemy; see combat and tactics).
const CB = `window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.quiet = () => { for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; story.locks = []; for (const k of Object.keys(encounterState)) if (k.startsWith('lock:')) encounterState[k].state = 'done'; enemies = []; syncDoors(true); };
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      // A clear stretch of floor with one enemy of the given family \`gap\` ahead of the player.
      window.arena = (stage, type, gap, keepCover = false) => { campaignAt(stage); quiet(); layout.rooms.forEach(r => { r.encounters = []; }); for (const k of Object.keys(encounterState)) delete encounterState[k];
        enemies = []; enemyBullets = []; spawnCooldown = 1e9; player.invulnTimer = 0; player.health = 100;
        const span = Math.abs(gap) + 260;
        // The first stretch (lowest deck first) clear of walls at body height for the whole fight, cover aside.
        let region = null, px = 0;
        const solidIn = (r, x0, x1) => obstacles.some(o => o.role !== 'cover' && o.x < x1 && o.x + o.width > x0 && o.y < r.y - 2 && o.y + o.height > r.y - 140);
        for (const r of [...layout.regions].sort((a, b) => b.y - a.y)) {
          for (let x = r.x0 + 300; x + Math.abs(gap) + 300 < r.x1; x += 40) { const lo = Math.min(x, x + gap) - 300, hi = Math.max(x, x + gap) + 300; if (!solidIn(r, lo, hi)) { region = r; px = x; break; } }
          if (region) break;
        }
        if (!region) return null;
        const ex = px + gap;
        const lo = Math.min(px, ex) - 300, hi = Math.max(px, ex) + 300;
        if (!keepCover) { const gone = o => o.role === 'cover' && o.x < hi && o.x + o.width > lo && o.y < region.y + 1 && o.y > region.y - 140; layout.solids = layout.solids.filter(o => !gone(o)); obstacles = obstacles.filter(o => !gone(o)); }
        feet(px, region.y); player.facing = gap > 0 ? 1 : -1;
        // Spawns keep 220 px from the player; the enemy is then walked in to the gap.
        const far = px + Math.sign(gap || 1) * Math.max(260, Math.abs(gap));
        if (!spawnEnemy({ type, points: [{ x: far, y: region.y, region: region.id, room: 'x' }] })) return null;
        const e = enemies.at(-1); e.x = ex; e.spawnGrace = 0; e.shootTimer = 0; e.pathRecalcTimer = 0; window.__px = px; window.__py = region.y; window.__e = e; return { px, ex, y: region.y };
      };
      window.hold = () => { player.x = __px; player.vx = 0; };
      1`;

const GROUPS = {
  async playerAnimation() {
    const g = await page({ films: false });
    const p = g.page;
    await g.ev(HELPERS);
    await g.ev("startQuickplay('station'); calm(); 1");
    const result = await g.ev(`(() => {
      const clips = atlases.player.clips;
      const pose = clip => clips[clip].includes(playerSprite().frame);
      const shapes = Object.keys(clips).filter(key => !['idle','run','jump','land','crouch','crouchWalk','climb','hit','down'].includes(key));
      const extra = [...new Set(shapes.flatMap(k => clips[k]).filter(f => f[1] > 647).map(f => f.slice(0, 4).join()))];
      const floor = layout.regions.find(r => r.x1 - r.x0 > 220);
      player.x = floor.x0 + 25; player.y = floor.y - player.height; player.facing = 1; player.onGround = true;
      player.hitFlashTimer = 0; player.reloading = false; lastLanding = -Infinity;
      const pistol = pose('pistolReady') && weaponMount(playerSprite().frame, false, 0) !== null;
      const ready = playerSprite().frame;
      const right = playerMuzzle(false, ready, 0);
      player.facing = -1;
      const left = playerMuzzle(false, ready, 0);
      const mirrored = Math.abs(right.x + left.x - 2 * (player.x + player.width / 2)) < 0.01 && left.y === right.y;
      player.facing = 1;
      equipPlayerWeapon('rifle');
      const rifle = pose('rifleReady');
      player.vx = MOVEMENT.walkSpeed;
      const walk = pose('walk');
      player.vx = MOVEMENT.runSpeed;
      const run = pose('runExtended');
      const allMovementMounted = ['walk', 'run', 'runExtended', 'crouchWalk', 'jump', 'land'].every(name =>
        clips[name].every(frame => weaponMount(frame, false, 0)?.angle > 0));
      const carried = WEAPON_KEYS.every(key => {
        equipPlayerWeapon(key);
        const frame = playerSprite().frame;
        let drawn = false;
        const drawImage = ctx.drawImage, fillRect = ctx.fillRect;
        ctx.drawImage = () => { drawn = true; };
        ctx.fillRect = () => { drawn = true; };
        try { drawCarriedWeapon(frame, 0); } finally { ctx.drawImage = drawImage; ctx.fillRect = fillRect; }
        return clips.runExtended.includes(frame) && drawn;
      });
      equipPlayerWeapon('rifle');
      player.vx = 0; player.onGround = false; player.vy = -5;
      groundJumpAt = elapsedTime; airJumpAt = -Infinity;
      const rise = pose('jumpRise');
      elapsedTime += 120; player.vy = 0;
      const apex = pose('jumpApex');
      player.vy = 4;
      const fall = pose('jumpFall');
      airJumpAt = elapsedTime; player.vy = -5;
      const boost = pose('jumpBoost');
      player.onGround = true; player.vy = 0; player.isDucking = true;
      const crouch = pose('crouchReady');
      player.equipment.ballistic = 44; player.shield = 'ballistic';
      player.ownedWeapons.rifle = true;
      player.ammoInClip.pistol = 5; player.ammoInClip.rifle = 12; player.shootCooldown = 0;
      player.isDucking = false; player.height = player.baseHeight;
      bullets.length = 0;
      pressedKeys.add('h'); pressedKeys.add('v');
      updatePlayer(STEP_MS);
      const pistolOnly = shieldRaised && player.weapon === 'pistol' && player.ammoInClip.pistol === 4 &&
        player.ammoInClip.rifle === 12 && bullets.at(-1)?.weapon === 'pistol';
      const brace = pose('shieldBrace');
      player.isDucking = true;
      const low = pose('shieldCrouched');
      handleMenuInput({ key: 'p' });
      menuSelection = SHOP_ITEMS.findIndex(item => item.key === 'rifle' && item.type === 'weapon');
      handleMenuInput({ key: 'Enter' });
      const lowers = !shieldRaised && player.weapon === 'rifle';
      return { frames: extra.length, pistol, mirrored, rifle, walk, run, allMovementMounted, carried, rise, apex, fall, boost, crouch, pistolOnly, brace, low, lowers };
    })()`);
    check('player atlas: 20 new frames packed below the original art', result.frames === 20, JSON.stringify(result));
    check('player animation: walking, running, jumping, double jumping, crouch and both ready poses play with mirrored glove anchors',
      ['walk','run','rise','apex','fall','boost','crouch','pistol','rifle','mirrored'].every(k => result[k]), JSON.stringify(result));
    check('player animation: movement frames carry a weapon, and every weapon renders while running', result.allMovementMounted && result.carried, JSON.stringify(result));
    check('pistol shield: a simultaneous raise and shot spends a pistol round, braced and crouched stances show, and switching to a rifle lowers it',
      result.pistolOnly && result.brace && result.low && result.lowers, JSON.stringify(result));
    await p.keyboard.press('Escape');
    await wait(100);
    check('player animation: no browser errors', !g.errors.length, g.errors.join(' | '));
    await g.close();

    const phone = await page({ device: 'iPhone 13', viewport: { width: 844, height: 390 } });
    await phone.ev(`startQuickplay('station'); enemies = []; spawnCooldown = 1e9;
      obstacles = [{ x: 0, y: groundY, width: worldWidth, height: 48 }];
      player.x = 120; player.y = groundY - player.height; player.onGround = true; 1`);
    const thumb = await touch(phone);
    await thumb.down(1, await thumb.at('#stick-move', 0.9, 0));
    await thumb.move(1, await thumb.at('#stick-move', 0.47, 0));
    await phone.page.waitForFunction(() => window.__ev("Math.abs(player.vx - MOVEMENT.walkSpeed) < 0.1"), null, { timeout: 3000 });
    const walks = await phone.ev("atlases.player.clips.walk.includes(playerSprite().frame)");
    await thumb.move(1, await thumb.at('#stick-move', 0.9, 0));
    await phone.page.waitForFunction(() => window.__ev("Math.abs(player.vx - MOVEMENT.runSpeed) < 0.1"), null, { timeout: 3000 });
    const runs = await phone.ev("atlases.player.clips.runExtended.includes(playerSprite().frame)");
    await thumb.up(1);
    check('player animation touch: shallow stick deflection walks and full deflection runs', walks && runs);
    await phone.close();
  },

  async loadout() {
    const g = await page({ films: false });
    const p = g.page;
    const button = name => p.getByRole('button', { name, exact: true });
    await reveal(g, button('Loadout'), { tap: false });
    await button('Loadout').click({ timeout: 6000 });
    check('loadout: profile balance, eight weapon cards and five gear cards', /Commando 1 · 0 gold/.test(await p.locator('.loadout-summary').innerText()) &&
      await p.locator('.loadout-card').count() === 13);
    await button('Open shop').click();
    const warden = p.locator('.shop-row', { hasText: 'Warden Breacher' });
    await reveal(g, warden, { tap: false });
    await warden.click();
    check('rare procurement: locked before the required Story clear', /Clear Space Station/.test(await p.locator('.shop-status, .shop-footer output').first().innerText()));
    await g.ev(`campaign.cleared = ['station', 'jungle', 'cyber']; campaign.unlocked = STAGES.map(stage => stage.id); saveCampaign(campaign); player.gold = 1400; syncMenu(true); 1`);
    const names = ['Warden Breacher', 'Lancer Coilgun', 'Thorn Needler', 'Eclipse Lance'];
    for (const name of names) {
      const row = p.locator('.shop-row', { hasText: name });
      await reveal(g, row, { tap: false });
      await row.locator('canvas').waitFor();
      await row.click();
    }
    const shield = p.locator('.shop-row', { hasText: 'Ballistic Shield' });
    await reveal(g, shield, { tap: false }); await shield.click();
    await button('Close shop').click();
    check('loadout shop roundtrip: purchases save gold, weapons and equipment in the selected profile',
      await g.ev(`activeProfile.loadout.gold === 353 && RARE_WEAPONS.every(key => activeProfile.loadout.owned.includes(key)) && activeProfile.loadout.equipment.ballistic === 44`));
    const coil = p.getByRole('button', { name: 'Equip Lancer Coilgun', exact: true });
    await reveal(g, coil, { tap: false });
    await coil.click();
    check('loadout: equipped weapon and ammo are saved', (await coil.getAttribute('aria-pressed')) === 'true' &&
      await g.ev(`activeProfile.loadout.weapon === 'lancer' && activeProfile.loadout.clip.lancer === 7`));

    const combat = await g.ev(`(async () => {
      await rareArtReady;
      continueCampaign();
      if (gameState === 'cinematic') finishFilm('test');
      if (scene) closeScene(true);
      if (story?.talk) closeCaption();
      const loaded = player.weapon === 'lancer' && player.gold === 353 && player.equipment.ballistic === 44;
      const shots = RARE_WEAPONS.map(key => {
        const weapon = WEAPONS[key];
        player.weapon = key;
        bullets.length = 0;
        const before = player.ammoInClip[key];
        fireRound(key, weapon, false);
        drawGame();
        return [key, bullets.length, player.ammoInClip[key] === before - 1, rareArt[key]?.frames.length];
      });
      const armor = hitMultiplier({ type: 'robot', queuedShot: true, dir: 1 }, 'lancer', -1);
      const floor = obstacles;
      obstacles = [];
      gameState = 'play';
      const targets = [{ x: 25, y: 20, width: 8, height: 20 }, { x: 48, y: 20, width: 8, height: 20 }, { x: 70, y: 20, width: 8, height: 20 }];
      const probe = [{ x: 0, y: 25, width: 4, height: 2, vx: 20, vy: 0, pierce: 1 }];
      const hit = [];
      for (let i = 0; i < 8; i++) advanceProjectiles(probe, targets, (b, impact) => hit.push(impact.target.x));
      obstacles = floor;
      player.gold += 10;
      persistInventory();
      startFirefight('arctic-base', 420, 'survival');
      return { loaded, shots, armor, hit, shared: player.weapon === 'eclipse' && player.gold === 363 && player.ammoInClip.eclipse === 4 };
    })()`);
    check('rare combat: all four fire, consume one round, and use five-frame atlases', combat.loaded &&
      JSON.stringify(combat.shots.map(r => r.slice(1))) === JSON.stringify([[6,true,5],[1,true,5],[3,true,5],[1,true,5]]), JSON.stringify(combat));
    check('rare mechanics: Lancer beats braced armor and Eclipse pierces exactly two enemies', combat.armor === 0.82 && combat.hit.join() === '25,48');
    check('shared loadout: Story inventory carries into FIREFIGHT', combat.shared);
    await p.keyboard.press('Escape');
    await button('Loadout').click();
    check('paused FIREFIGHT loadout shows live inventory', /363 gold/.test(await p.locator('.loadout-summary').innerText()));
    await p.getByRole('button', { name: 'Back', exact: true }).click();
    await g.ev(`player.gold += 7; persistInventory(); 1`);
    await p.reload();
    await p.click('#launch-game');
    await p.waitForFunction(() => !document.getElementById('skip-intro').closest('[hidden]') || document.body.dataset.boot === 'ready');
    await p.click('#skip-intro', { timeout: 3000 }).catch(() => {});
    await p.waitForFunction(() => document.body.dataset.boot === 'ready');
    await chooseProfile(p);
    await reveal(g, button('Loadout'), { tap: false });
    await button('Loadout').click({ timeout: 6000 });
    check('shared loadout: browser reload restores the correct profile gold and selection',
      /370 gold/.test(await p.locator('.loadout-summary').innerText()) && await g.ev(`activeProfile.loadout.weapon === 'eclipse' && activeProfile.loadout.clip.eclipse === 4`));
    const restored = await g.ev(`(() => {
      continueCampaign();
      const storyKit = player.weapon === 'eclipse' && player.gold === 370;
      selectProfile(profiles.create(1, 'Separate profile'));
      return storyKit && sharedKit(defaultLoadout()).gold === 0 && sharedKit(defaultLoadout()).owned.join() === 'pistol';
    })()`);
    check('shared loadout: FIREFIGHT progress carries to Story, and other profiles are isolated', restored);
    check('loadout: no browser errors', !g.errors.length, g.errors.join(' | '));
    await g.close();

    for (const viewport of [{ width: 320, height: 568 }, { width: 568, height: 320 }]) {
      const m = await page({ device: 'iPhone 13', viewport, films: false });
      const b = m.page.getByRole('button', { name: 'Loadout', exact: true });
      await reveal(m, b);
      await b.tap();
      await m.page.getByRole('tab', { name: 'Gear' }).tap();
      const fit = await m.page.evaluate(() => {
        const layer = document.querySelector('.menu-layer');
        const boxes = [...layer.querySelectorAll('button, .loadout-card')].filter(el => !el.closest('[hidden]')).map(el => el.getBoundingClientRect());
        return boxes.length > 5 && boxes.every(r => r.left >= -1 && r.right <= innerWidth + 1 && r.top >= -1 && r.bottom <= innerHeight + 1) &&
          layer.scrollHeight <= layer.clientHeight + 1 && layer.scrollWidth <= layer.clientWidth + 1;
      });
      check(`loadout ${viewport.width}×${viewport.height}: tabs, items and Shop fit without scrolling`, fit);
      await m.close();
    }
  },

  async equipment() {
    const g = await page({ films: false });
    const p = g.page;
    await g.ev("startQuickplay('station'); player.gold = 400; 1");
    await p.keyboard.press('p');
    await p.getByRole('button', { name: 'Shop', exact: true }).click();
    const row = name => p.locator('.shop-row', { hasText: name });
    for (const name of ['Ballistic Shield', 'Energy Shield', 'Sentry Gun', 'Sentry Drone']) {
      const item = row(name);
      await reveal(g, item, { tap: false });
      await item.locator('canvas').waitFor();
      await item.click();
    }
    check('gear shop: four artworks, purchases, auto-equipping, and one-kit limit',
      await g.ev(`(() => {
        const before = player.gold;
        purchaseEquipment(SHOP_ITEMS.find(item => item.key === 'turret'));
        return before === 183 && player.gold === before && player.shield === 'energy' &&
          JSON.stringify(player.equipment) === '{"ballistic":44,"energy":54,"turret":1,"drone":1}';
      })()`));
    await p.keyboard.press('Escape');
    await p.keyboard.press('h');
    await p.waitForFunction(() => window.__ev('shieldRaised'));
    await p.getByRole('button', { name: /Lower Energy Shield/ }).click();
    await p.waitForFunction(() => !window.__ev('shieldRaised'));
    await p.getByRole('button', { name: /Raise Energy Shield/ }).click();
    await p.waitForFunction(() => window.__ev('shieldRaised'));
    const shields = await g.ev(`(() => {
      player.facing = 1;
      const front = player.x + player.width / 2 + 40, back = player.x - 40;
      const bullet = attackSource('robot', 'shot', front);
      const laser = attackSource('jungle-dark-elf', 'special', front);
      const energyBullet = absorbWithShield(20, bullet);
      const rear = absorbWithShield(20, { ...bullet, x: back });
      const energyLaser = absorbWithShield(20, laser);
      let hits = 0;
      while (player.equipment.energy && hits < 8) { absorbWithShield(20, laser); hits++; }
      const laserBreak = !player.equipment.energy && !shieldRaised && player.shield === 'ballistic';
      toggleShield();
      const ballisticBullet = absorbWithShield(20, bullet);
      hits = 0;
      while (player.equipment.ballistic && hits < 8) { absorbWithShield(20, bullet); hits++; }
      return { energyBullet, rear, energyLaser, laserBreak, ballisticBullet, ballisticBreak: !player.equipment.ballistic };
    })()`);
    check('shields: kinetic and laser absorption differ, rear hits bypass, both shields break',
      shields.energyBullet === 3 && shields.rear === 20 && shields.energyLaser === 9 &&
      shields.laserBreak && shields.ballisticBullet === 9 && shields.ballisticBreak, JSON.stringify(shields));

    const support = await g.ev(`(() => {
      const previousObstacles = obstacles;
      obstacles = [{ x: 0, y: groundY, width: worldWidth, height: 42 }];
      enemies.length = 0;
      bullets.length = 0;
      player.x = 150; player.y = groundY - player.height; player.facing = 1; snapCamera();
      player.onGround = false;
      const denied = !deploySupport('turret') && player.equipment.turret === 1;
      player.onGround = true;
      const deployed = deploySupport('turret') && deploySupport('drone') && !player.equipment.turret && !player.equipment.drone;
      if (!deployed) {
        obstacles = previousObstacles;
        return { denied, deployed, shopNotice, status: statusState.current };
      }
      const turret = supportUnits.find(u => u.id === 'turret'), drone = supportUnits.find(u => u.id === 'drone');
      const e = { x: player.x + 225, y: player.y, width: 32, height: 32, type: 'zombie' };
      enemies.push(e);
      const wall = { x: player.x + 155, y: player.y - 18, width: 16, height: 75 };
      obstacles.push(wall);
      elapsedTime += 1000;
      updateSupport();
      const cover = bullets.length === 0 && turret.rounds === 36;
      obstacles.splice(obstacles.indexOf(wall), 1);
      elapsedTime += 120;
      updateSupport();
      const firing = bullets.length === 2 && bullets.every(b => b.support) && turret.rounds === 35;
      const remaining = turret.rounds;
      updateSupport();
      const cooldown = turret.rounds === remaining && bullets.length === 2;
      turret.rounds = 1;
      elapsedTime += 500;
      updateSupport();
      const depleted = turret.rounds === 0 && turret.shutdown !== null;
      const oldX = drone.x;
      player.x += 48;
      for (let i = 0; i < 20; i++) { elapsedTime += STEP_MS; updateSupport(); }
      const follows = drone.x > oldX + 20;
      damageDrone(drone, 42);
      const destroyed = drone.shutdown !== null && drone.health === 0;
      enemies.length = 0;
      elapsedTime += 600;
      updateSupport();
      obstacles = previousObstacles;
      return { denied, deployed, cover, firing, cooldown, depleted, follows, destroyed, cleanup: supportUnits.length === 0 };
    })()`);
    check('support units: safe deployment, cover, fire cadence, gun depletion, drone follow, destruction and cleanup',
      Object.keys(support).length === 9 && Object.values(support).every(Boolean), JSON.stringify(support));
    const saved = await g.ev(`(() => {
      const old = captureLoadout();
      const clean = sanitizeLoadout({ ...old, equipment: { ballistic: 22, energy: -3, turret: 23, drone: 1, bad: 4 }, shield: 'ballistic' });
      applyLoadout(clean);
      const roundtrip = captureLoadout();
      campaign.cleared = ['station'];
      startFirefight('station', 131);
      return { roundtrip: roundtrip.equipment, shield: roundtrip.shield, ffClean: Object.keys(player.equipment).length === 0 };
    })()`);
    check('gear save: durability and stock round-trip, invalid entries cannot enter saves, FIREFIGHT starts fresh',
      saved.shield === 'ballistic' && saved.ffClean && JSON.stringify(saved.roundtrip) === '{"ballistic":22,"turret":1,"drone":1}', JSON.stringify(saved));
    check('gear desktop: no script or art errors', !g.errors.length && !g.failed.some(f => f.includes('/equipment/')), [...g.errors, ...g.failed].join(' | '));
    await g.close();

    const m = await page({ device: 'iPhone 13', viewport: { width: 568, height: 320 } });
    await m.ev("startQuickplay('station'); player.shield = 'ballistic'; player.equipment = { ballistic: 44, turret: 1, drone: 1 }; 1");
    const gear = m.page.locator('.equipment-controls');
    const shield = gear.getByRole('button', { name: /Raise Ballistic Shield/ });
    await shield.tap();
    await gear.getByRole('button', { name: /Lower Ballistic Shield/ }).waitFor();
    check('gear touch: one tap raises equipped shield and exposes the integrity',
      (await gear.getByRole('button', { name: /Lower Ballistic Shield, 44 integrity/ }).getAttribute('aria-pressed')) === 'true');
    for (const size of [{ width: 568, height: 320 }, { width: 320, height: 568 }]) {
      await m.page.setViewportSize(size);
      const fits = await m.ev(`(() => {
        const boxes = [...document.querySelectorAll('#mobile-controls button:not([hidden]), .equipment-controls button, .stick')];
        const visible = boxes.filter(x => x.getBoundingClientRect().width && !x.classList.contains('stick-center'));
        const gear = [...document.querySelectorAll('.equipment-controls button')];
        return gear.every(el => {
          const r = el.getBoundingClientRect();
          return r.width >= 44 && r.height >= 44 && r.top >= 0 && r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
            visible.every(other => {
              if (el === other) return true;
              const o = other.getBoundingClientRect();
              return r.right <= o.left || o.right <= r.left || r.bottom <= o.top || o.bottom <= r.top;
            });
        });
      })()`);
      check(`gear touch: all three targets fit without overlap at ${size.width}×${size.height}`, fits);
    }
    await m.close();
  },

  async finalPolish() {
    const g = await page({ films: false });
    const p = g.page;
    await g.ev("startQuickplay('station'); clearStatus(); recordAwards({ '01': 25 }, true); 1");
    const notice = p.locator('#story-status');
    await notice.getByText('Earned award', { exact: true }).waitFor();
    await notice.locator('.status-award-preview canvas').first().waitFor();
    check('award in play: objective status shows the earned tier, preview and one bugle',
      (await notice.innerText()).includes('First Contact · Bronze') &&
      (await g.ev("window.combatAudio.uiLog.filter(cue => cue === 'award').length")) === 1);
    await p.keyboard.press('Escape');
    const before = await g.ev('JSON.stringify([elapsedTime, player.x, player.y])');
    await p.getByRole('button', { name: 'Service Record', exact: true }).click();
    await p.getByRole('button', { name: 'First Contact. Bronze', exact: true }).waitFor();
    await p.getByRole('button', { name: 'Back', exact: true }).click();
    check('paused Service Record: Back returns to pause with the same simulation state',
      (await g.ev('gameState')) === 'menu' && (await g.ev('JSON.stringify([elapsedTime, player.x, player.y])')) === before);
    await p.getByRole('button', { name: 'Settings', exact: true }).click();
    check('desktop Settings: keyboard play does not show joystick layout options',
      (await p.getByText('Joystick size', { exact: true }).count()) === 0);
    await p.keyboard.press('Escape');
    await p.keyboard.press('Escape');
    const splatter = await g.ev(`(() => {
      const sample = type => ({ type, x: player.x, y: player.y, width: 30, height: 50 });
      particles.length = 0;
      const families = ['zombie', 'jungle-dark-elf', 'jungle-dinosaur'].every(type => spawnBlood(sample(type), -1, true));
      const directional = particles.length > 0 && particles.every(p => p.kind === 'blood' && p.vx < 0);
      const robot = spawnBlood(sample('robot'), 1, true);
      SETTINGS.blood = false;
      const disabled = spawnBlood(sample('zombie'), 1, true);
      return families && directional && !robot && !disabled;
    })()`);
    check('organic-only blood: the three families emit directional splatter and Display can disable it', splatter);
    await wait(150);
    check('award and combat effect smoke: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();

    const mobile = await page({ device: 'iPhone 13', films: false });
    const mp = mobile.page;
    await mp.getByRole('button', { name: 'Settings', exact: true }).tap();
    const preset = mp.locator('button.menu-row', { hasText: 'Touch preset' });
    const size = mp.locator('button.menu-row', { hasText: 'Joystick size' });
    const spacing = mp.locator('button.menu-row', { hasText: 'Distance from Jump' });
    await reveal(mobile, preset);
    await preset.tap();
    check('touch settings: Wide grip preset selects the largest and farthest options',
      (await mobile.ev('touchPresetIndex()')) === 2);
    await reveal(mobile, size);
    await size.tap();
    await reveal(mobile, spacing);
    await spacing.tap();
    check('touch settings: changing size and distance independently persists a custom layout',
      (await mobile.ev("touchPresetIndex() === -1 && JSON.parse(localStorage.getItem('space-commando.control-preferences')).spacing === 1")));
    const reopened = await page({ context: mobile.context, films: false });
    check('touch settings: an existing browser session restores the full saved layout on a new page',
      (await reopened.ev('touchLayout.size === 0 && touchLayout.spacing === 1')));
    await reopened.ev("startQuickplay('station'); 1");
    for (const [width, height] of [[320, 568], [390, 844], [568, 320], [844, 390], [1024, 768]]) {
      await reopened.page.setViewportSize({ width, height });
      const fits = await reopened.ev(`(() => {
        for (const preset of TOUCH_PRESETS) {
          Object.assign(touchLayout, { size: preset.size, spacing: preset.spacing });
          applyTouchLayout();
          const [move, jump, aim, grenade] = ['stick-move', 'jump-bar', 'stick-aim', 'grenade-btn']
            .map(id => document.getElementById(id).getBoundingClientRect());
          const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
          if (!(move.left >= 0 && move.right <= jump.left && jump.right <= aim.left && aim.right <= innerWidth &&
                [move, jump, aim, grenade].every(r => r.width > 0 && r.top >= 0 && r.bottom <= innerHeight) &&
                ![move, jump, aim].some(r => overlaps(r, grenade)))) return false;
        }
        return true;
      })()`);
      check(`touch presets fit ${width}×${height} without overlapping Jump or Grenade`, fits);
    }
    await mobile.close();
  },

  // -------------------------------------------------------------- mounts
  async mounts() {
    for (const base of ['/', BASE]) {
      const g = await page({ base });
      await g.page.locator('.menu-layer button', { hasText: 'Story mode' }).click();
      await g.page.waitForSelector('.star-map.has-art', { timeout: 10000 });
      const waypoints = await g.page.locator('.waypoint').count();
      await g.ev(`campaign.unlocked = ['station','jungle','cyber','desert']; startQuickplay('station'); handleMenuInput({ key: 'p' }); 1`);
      await wait(1200);
      const icons = await g.page.evaluate(() => [...document.querySelectorAll('.shop-row')].map(r => [r.querySelector('span')?.textContent, r.classList.contains('has-icon')]));
      const weaponIcons = icons.filter(([n, has]) => /^(pistol|rifle|shotgun|laser)$/i.test(n) && has).length;
      const off = g.requests.filter(u => !u.startsWith(ORIGIN + base) && !u.startsWith('data:'));
      // A media element may cancel a range request it no longer needs (the
      // intro skipped mid-download): reported, not a failure.
      const mediaAborts = g.failed.filter(f => /\.(mp4|mp3) net::ERR_ABORTED$/.test(f));
      g.failed.splice(0, g.failed.length, ...g.failed.filter(f => !mediaAborts.includes(f)));
      if (mediaAborts.length) console.log(`note: mount ${base}: ${mediaAborts.length} media range request(s) cancelled by the browser`);
      check(`mount ${base}: boots, Star Map shows its art and four waypoints`, waypoints === 4, `${waypoints}`);
      check(`mount ${base}: the Armory shows all four weapon icons and the grenade`, weaponIcons === 4 && icons.some(([n, has]) => /grenade/i.test(n) && has), JSON.stringify(icons));
      check(`mount ${base}: every request stays under the mount, none fail`, !off.length && !g.failed.length, [...off, ...g.failed].slice(0, 4).join(' | '));
      check(`mount ${base}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------------- campaign entry paths
  async campaign() {
    const g = await page({});
    await g.ev(HELPERS);
    const k = g.page.keyboard;
    // Fresh campaign: Star map → Continue → station film → docking still → play.
    await k.press('Enter'); await wait(150);
    await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await k.press('Enter'); await wait(800);
    let s = await g.ev(`({ gs: gameState, src: window.commandoFilm.video.getAttribute('src') })`);
    check('fresh campaign: Continue opens the station approach film', s.gs === 'cinematic' && /station-hangar/.test(s.src), JSON.stringify(s));
    await k.press('Escape'); await wait(500);
    check('station: skip → docking still scene, once', (await g.ev(`gameState + ':' + (scene && scene.id) + ':' + window.commandoFilm.log.length`)) === 'scene:docking:1');
    // (Past the handoff guard: a second Escape within it would only have been meant for the film.)
    await wait(400); await k.press('Escape'); await wait(200);
    check('station: skip scene → play', (await g.ev(`gameState`)) === 'play');
    // Each later stage from its predecessor's clear screen: film → play, once.
    for (const [id, file] of [['jungle', 'jungle-flyover'], ['cyber', 'cyber-megacity'], ['desert', 'desert-temple-approach']]) {
      await g.ev(`calm(); if (scene) closeScene(true); leaveStage(); 1`); await wait(200);
      const label = await g.ev(`endOptions[endSelection][0]`);
      await k.press('Enter'); await wait(700);
      s = await g.ev(`({ gs: gameState, stage: STAGES[stageIndex].id, src: window.commandoFilm.video.getAttribute('src') })`);
      check(`${id}: "${label}" opens its film`, s.gs === 'cinematic' && s.stage === id && s.src.includes(file), JSON.stringify(s));
      const before = await g.ev(`window.commandoFilm.log.length`);
      await k.press('Escape'); await wait(400);
      check(`${id}: skip → play once`, (await g.ev(`gameState`)) === 'play' && (await g.ev(`window.commandoFilm.log.length`)) === before + 1);
    }
    // Continue after a reload resumes the saved entry (desert), with its film.
    await g.page.reload(); await g.page.click('#launch-game'); await g.page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
    await g.page.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready' && window.__ev('artReady'));
    await chooseProfile(g.page);
    await g.ev(HELPERS);
    await k.press('Enter'); await wait(150); await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await k.press('Enter'); await wait(600);
    s = await g.ev(`({ gs: gameState, stage: STAGES[stageIndex].id })`);
    check('reload → Continue: the saved stage (desert), entered fresh', s.gs === 'cinematic' && s.stage === 'desert', JSON.stringify(s));
    await k.press('Escape'); await wait(300);
    // Checkpoint, death, retry from checkpoint, restart stage, pause-menu retry.
    await g.ev(`campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); calm(); use('analyst'); 1`);
    s = await g.ev(`({ step: story.step, cp: sessionEntry.checkpoint?.step, saved: loadCampaign().entry?.checkpoint?.step })`);
    check('checkpoint: recovering the drive saves a checkpoint', s.step === 1 && s.cp === 1 && s.saved === 1, JSON.stringify(s));
    await g.ev(`player.invulnTimer = 0; damagePlayer(1e6); 1`); await wait(200);
    const deadOpts = await g.ev(`endKind + ':' + endOptions.map(o => o[0]).join('|')`);
    check('death: game over offers checkpoint retry (primary), restart and back', deadOpts === 'dead:Retry checkpoint|Restart mission|Back', deadOpts);
    await wait(150); await k.press('Enter'); await wait(300);
    s = await g.ev(`({ gs: gameState, step: story.step, film: !!window.commandoFilm.open(), scene: scene && scene.id, hp: player.health })`);
    check('retry from checkpoint: at the checkpoint, no film or opening scene', s.gs === 'play' && s.step === 1 && !s.film && !s.scene && s.hp > 0, JSON.stringify(s));
    await g.ev(`player.invulnTimer = 0; damagePlayer(1e6); endSelection = 1; 1`); await wait(400); await k.press('Enter'); await wait(300);
    s = await g.ev(`({ gs: gameState, step: story.step, film: !!window.commandoFilm.open(), scene: scene && scene.id, orders: story.queue.concat(story.caption ? [story.caption.line] : []).map(l => l.id) })`);
    check('restart mission: from the start, no film and no replay of the opening scene (its order comes over the radio)', s.gs === 'play' && !s.scene && s.step === 0 && !s.film && s.orders.includes('dock-orders'), JSON.stringify(s));
    // (Escape on an open line is Skip; with the line closed it pauses.)
    await g.ev(`while (story.talk) advanceTalk(); handleMenuInput({ key: 'Escape' }); 1`); await wait(150);
    const rows = await g.page.evaluate(() => [...document.querySelectorAll('.menu-layer .menu-row')].map(r => r.textContent.trim().split('\n')[0]));
    await g.page.locator('.menu-row', { hasText: 'Retry stage' }).click(); await wait(300);
    check('pause → Retry stage restarts the stage (in play, no scene replay)', (await g.ev(`gameState + ':' + (scene && scene.id) + ':' + story.step`)) === 'play:null:0', rows.join('|'));
    // Quickplay: no film, no story, campaign untouched.
    await g.ev(`closeScene(true); 1`);
    const saved = await g.ev(`JSON.stringify(activeProfile?.campaign)`);
    await g.ev(`campaign.unlocked = ['station','jungle','cyber','desert']; openStarMap(); 1`); await wait(150);
    await g.page.locator('.menu-layer button', { hasText: /Quickplay/ }).first().click(); await wait(400);
    s = await g.ev(`({ gs: gameState, mode: playMode, story: !!story, film: !!window.commandoFilm.open() })`);
    await g.ev(`leaveStage(); 1`); await wait(100);
    check('Quickplay: straight into play, no film or story', s.gs === 'play' && s.mode === 'quickplay' && !s.story && !s.film, JSON.stringify(s));
    check('Quickplay clear leaves the saved campaign unchanged', (await g.ev(`JSON.stringify(activeProfile?.campaign)`)) === saved && (await g.ev(`endKind`)) === 'quickplay');
    check('campaign: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // --------------------------------------- the authored Station mission
  async station() {
    for (const [label, opts] of [['desktop', {}], ['phone', { device: 'Pixel 5', viewport: { width: 844, height: 390 } }]]) {
      const g = await page({ films: false, ...opts });
      await g.ev(HELPERS);
      await g.ev(`window.__frozen = true;
        window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
        window.drain = () => { for (let i = 0; i < 60 * 90 && (story.caption || story.queue.length) && gameState === 'play'; i++) { enemies = []; enemyBullets = []; player.health = 100; updateGame(STEP_MS); } };
        window.shut = () => [...story.closedDoors.map(d => d.id), ...story.locks.map(l => l.id)];
        window.blocks = id => { const d = storyPlan.doors.find(x => x.id === id); return obstacles.includes(d.solid); };
        campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); if (scene) closeScene(true); calm(); 1`);
      let s = await g.ev(`({ authored: layout.authored, mission: layout.mission, width: worldWidth, phys: physicsWorld.width, rooms: layout.rooms.length, named: storyPlan.named, start: [player.x, player.y + player.height] })`);
      check(`station ${label}: the campaign plays the authored mission (named anchors, its own world width)`, s.authored && s.mission === 'station' && s.named && s.width === 6200 && s.phys === 6200 && s.rooms >= 10, JSON.stringify(s));
      // Gates: the observation lockdown and the service shortcut are shut, and solid, at the start.
      s = await g.ev(`({ shut: shut(), bay: blocks('bay-lock'), gate: blocks('dock-seal') })`);
      check(`station ${label}: bay lockdown and service shortcut start shut, as solids`, s.shut.includes('bay-lock') && s.shut.includes('dock-seal') && s.bay && s.gate, JSON.stringify(s));
      // Captions in story order through the zones: corridor, breach (Packet Six heard), packet, then the analyst.
      await g.ev(`feet(640, 528); tick(3); drain(); feet(940, 528); tick(3); drain(); feet(3040, 528); tick(3); drain(); use('analyst'); drain(); 1`);
      s = await g.ev(`({ heard: [...story.heard], step: story.data.steps[story.step].id, shut: shut(), bay: blocks('bay-lock'), gate: blocks('dock-seal') })`);
      const at = id => s.heard.indexOf(id);
      check(`station ${label}: captions in order (corridor → breach → Packet Six → the knock → the analyst and her pocket)`, at('corridor-tomb') >= 0 && at('corridor-tomb') < at('breach-hold') && at('breach-hold') < at('packet-heard') && at('packet-heard') < at('packet-knock') && at('packet-knock') < at('analyst-found') && at('analyst-found') < at('analyst-pocket'), s.heard.join(' '));
      check(`station ${label}: the analyst opens the bay lockdown (the bay's own encounter lock may hold it meanwhile); the shortcut stays shut`, s.step === 'scuttle' && !s.shut.includes('bay-lock') && !s.bay && s.shut.includes('dock-seal') && s.gate, JSON.stringify(s));
      await g.ev(`enemies = []; story.locks = []; for (const k of Object.keys(encounterState)) if (k.startsWith('lock:')) encounterState[k].state = 'done'; syncDoors(true); use('scuttle'); drain(); 1`);
      s = await g.ev(`({ heard: [...story.heard], step: story.data.steps[story.step].id, timer: story.timer, shut: shut(), gate: blocks('dock-seal') })`);
      check(`station ${label}: the pocket beat comes before arming; arming opens the service shortcut and starts the 75 s countdown`, s.heard.indexOf('analyst-pocket') < s.heard.indexOf('scuttle-arm') && s.step === 'escape' && !s.shut.includes('dock-seal') && !s.gate && s.timer > 60000 && s.timer <= 75000, JSON.stringify({ ...s, heard: s.heard.slice(-4) }));
      // Extraction: walk into the shuttle hatch at the left end.
      s = await g.ev(`(() => { toExit(); tick(30); return { gs: gameState, end: endKind, cleared: campaign.cleared.includes('station') }; })()`);
      check(`station ${label}: extraction at the shuttle clears the stage`, s.gs === 'gameover' && s.end === 'cleared' && s.cleared, JSON.stringify(s));
      check(`station ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Checkpoints across layout versions.
    const g = await page({ films: false });
    await g.ev(HELPERS);
    let q = await g.ev(`(() => { campaign.unlocked = ['station']; startStage('quickplay', 'station', 2024, defaultLoadout()); const r = { authored: !!layout.authored, width: worldWidth, story: !!story }; leaveStage(); return r; })()`);
    check('station Quickplay: still the procedural builder (5000 wide, no story)', !q.authored && q.width === 5000 && !q.story, JSON.stringify(q));
    const resume = cp => g.ev(`(() => { const lo = { ...defaultLoadout(), gold: 777 };
      campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: { stage: 'station', seed: 2024, loadout: lo, elapsed: 0, checkpoint: ${cp} } }; saveCampaign(campaign);
      continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true);
      return { step: story.step, gold: player.gold, x: Math.round(player.x), cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at, saved: loadCampaign().entry.checkpoint, cleared: loadCampaign().cleared, note: statusLog.some(n => n.key === 'resume' && /changed/.test(n.text)) && !story.queue.concat(story.caption ? [story.caption.line] : []).some(l => /changed/.test(l.text)) }; })()`);
    const lo = `{ ...defaultLoadout(), gold: 555 }`;
    let s = await resume(`{ step: 1, at: 'analyst', done: ['analyst'], fired: ['corridor', 'breach', 'packet'], loadout: ${lo}, elapsed: 0, layout: 'station@1' }`);
    check('station checkpoint: a current-version checkpoint resumes at the analyst', s.step === 1 && s.cp === 'analyst' && s.gold === 555 && !s.note, JSON.stringify(s));
    s = await resume(`{ step: 1, at: 'analyst', done: ['analyst'], fired: [], loadout: ${lo}, elapsed: 0 }`);
    check('station checkpoint: an untagged older checkpoint whose anchor and state still hold is kept', s.step === 1 && s.cp === 'analyst' && s.gold === 555, JSON.stringify(s));
    s = await resume(`{ step: 1, at: 'drive', done: ['drive'], fired: [], loadout: ${lo}, elapsed: 0, layout: 'station@0' }`);
    check('station checkpoint: an older checkpoint that no longer fits resumes the mission from its entry, with its loadout and earlier clears', s.step === 0 && s.cp === null && s.saved === null && s.gold === 555 && s.cleared.includes('station') && s.note && s.x < 400, JSON.stringify(s));
    check('station checkpoint: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ---------------------------------- the authored Jungle and CyberCity missions
  async missions() {
    const MH = `window.__frozen = true;
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.drain = () => { for (let i = 0; i < 60 * 90 && (story.caption || story.queue.length) && gameState === 'play'; i++) { enemies = []; enemyBullets = []; player.health = 100; updateGame(STEP_MS); } };
      window.shut = () => story.closedDoors.map(d => d.id);
      window.blocks = id => { const d = storyPlan.doors.find(x => x.id === id); return obstacles.includes(d.solid); };
      window.quiet = () => { for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; story.locks = []; for (const k of Object.keys(encounterState)) if (k.startsWith('lock:')) encounterState[k].state = 'done'; enemies = []; syncDoors(true); };
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      window.__die = () => { player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); return endKind + ':' + endOptions.map(o => o[0]).join('|'); };
      window.__retryCp = () => { endSelection = 0; handleMenuInput({ key: 'Enter' }); if (scene) closeScene(true); return { step: story.step, x: Math.round(player.x), y: Math.round(player.y + player.height), fired: [...story.fired], gs: gameState }; };
      1`;
    for (const [label, opts] of [['desktop', {}], ['phone', { device: 'Pixel 5', viewport: { width: 844, height: 390 } }]]) {
      const g = await page({ films: false, ...opts });
      await g.ev(HELPERS); await g.ev(MH);
      // ---- Jungle Planet
      await g.ev(`campaignAt('jungle')`);
      let s = await g.ev(`({ authored: layout.authored, mission: layout.mission, width: worldWidth, named: storyPlan.named, rooms: layout.rooms.length, shut: shut(), fence: blocks('relay-fence') })`);
      check(`jungle ${label}: the campaign plays the authored mission (named anchors, 6600 wide); the facility fence starts shut and solid`, s.authored && s.mission === 'jungle' && s.named && s.width === 6600 && s.rooms >= 5 && s.shut.includes('relay-fence') && s.fence, JSON.stringify(s));
      // The fork's far side: the canopy reaches the annex over its roof, and the mark saves a checkpoint.
      await g.ev(`feet(400, 528); tick(3); drain(); quiet(); feet(3100, 248); tick(3); 1`);
      s = await g.ev(`({ cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at, step: sessionEntry.checkpoint && sessionEntry.checkpoint.step, saved: loadCampaign().entry?.checkpoint?.at })`);
      check(`jungle ${label}: arriving over the annex roof (canopy route) saves the annex checkpoint`, s.cp === 'annex-door' && s.step === 0 && s.saved === 'annex-door', JSON.stringify(s));
      await g.ev(`drain(); use('recorder'); drain(); feet(4200, 528); tick(3); drain(); quiet(); use('relay'); 1`);
      s = await g.ev(`({ step: story.data.steps[story.step].id, shut: shut(), fence: blocks('relay-fence') })`);
      check(`jungle ${label}: restoring the relay opens the facility fence (the freight shortcut)`, s.step === 'upload' && !s.shut.includes('relay-fence') && !s.fence, JSON.stringify(s));
      // The upload: something answers during the hold; once the defense settles, the hauler reveal
      // (films off here: its still scene) explains it and gives the boarding order, once.
      s = await g.ev(`(() => { tp('relay'); let replyAt = null; for (let i = 0; i < 60 * 40 && story.data.steps[story.step].id === 'upload'; i++) { enemies = []; enemyBullets = []; player.health = 100; updateGame(STEP_MS); if (replyAt === null && story.heard.has('relay-answer')) replyAt = story.hold / (story.data.steps[story.step].seconds * 1000); }
        let n = 0; while (gameState === 'play' && n++ < 60 * 12) { enemies = []; player.health = 100; updateGame(STEP_MS); }
        const reveal = { gs: gameState, scene: scene && scene.id, gantry: Boolean(encounterState['freight-gantry#0']) }; const shown = [];
        for (let i = 0; i < 10 && scene; i++) { shown.push(sceneCaption.querySelector('.caption-text').textContent.slice(0, 60)); advanceScene(); }
        drain(); return { step: story.data.steps[story.step].id, replyAt, reveal, shown, fired: story.fired.has('hauler-reveal'), cp: sessionEntry.checkpoint && sessionEntry.checkpoint.fired.includes('hauler-reveal'), heard: [...story.heard] }; })()`);
      const at = id => s.heard.indexOf(id);
      check(`jungle ${label}: order — mast, recorder, the elves, relay power, an answer during the upload, then the hauler reveal (who, why, the cargo bay) and the elf question after it`, at('jungle-mast') >= 0 && at('jungle-mast') < at('recorder-log') && at('recorder-log') < at('elf-kneel') && at('elf-kneel') < at('relay-up') && at('relay-up') < at('relay-answer') && at('relay-answer') < at('relay-elves') && s.replyAt > 0 && s.replyAt < 1 && s.step === 'hauler'
        && s.reveal.gs === 'scene' && s.reveal.scene === 'hauler-arrival' && !s.reveal.gantry && s.shown.length === 3 && /CyberCity survey hauler/.test(s.shown[0]) && /cargo bay/.test(s.shown[2]) && s.fired && s.cp, JSON.stringify({ replyAt: s.replyAt, step: s.step, reveal: s.reveal, shown: s.shown, fired: s.fired, cp: s.cp, heard: s.heard }));
      // The hauler holds its ramp while the gantry's wave is under way.
      s = await g.ev(`(() => { quiet(); encounterState['freight-gantry#0'] = { left: 3, next: 1e9, spawned: 1, stalled: 0 }; const e = layout.exit; feet((e.x0 + e.x1) / 2 - 16, e.y); tick(20); return { gs: gameState, x: Math.round(player.x), hint: statusLog.some(n => n.key === 'exit' && n.critical && /ramp/.test(n.text)) && !story.queue.concat(story.caption ? [story.caption.line] : []).some(l => /ramp/.test(l.text)) }; })()`);
      check(`jungle ${label}: the hauler won't take the player while the gantry is under fire (and says why)`, s.gs === 'play' && s.x < 6440 && s.hint, JSON.stringify(s));
      s = await g.ev(`(() => { quiet(); toExit(); tick(30); return { gs: gameState, end: endKind }; })()`);
      check(`jungle ${label}: boarding the hauler clears the stage`, s.gs === 'gameover' && s.end === 'cleared', JSON.stringify(s));
      // The fork's near side: the ground route's doorway; checkpoint, death, retry there.
      await g.ev(`campaignAt('jungle'); feet(3040, 528); tick(3); 1`);
      const opts1 = await g.ev(`__die()`); await wait(700);
      s = await g.ev(`__retryCp()`);
      check(`jungle ${label}: the ground route's annex doorway saves the same checkpoint; retry restores it (step, mark, position)`, opts1.startsWith('dead:Retry checkpoint') && s.gs === 'play' && s.step === 0 && s.fired.includes('annex') && s.x === 3060 && s.y === 528, JSON.stringify({ opts1, ...s }));
      // ---- CyberCity
      await g.ev(`campaignAt('cyber')`);
      s = await g.ev(`({ authored: layout.authored, width: worldWidth, shut: shut(), gate: blocks('impound'), chute: blocks('security-chute') })`);
      check(`cyber ${label}: the campaign plays the authored mission; the impound gate and the security chute start shut and solid`, s.authored && s.width === 6600 && s.shut.includes('impound') && s.shut.includes('security-chute') && s.gate && s.chute, JSON.stringify(s));
      // Scan, toll, then the fork from its upper side (the roof doorway), which saves a checkpoint.
      await g.ev(`feet(400, 528); tick(3); drain(); feet(1350, 528); tick(3); drain(); quiet(); feet(2330, 388); tick(3); 1`);
      s = await g.ev(`({ cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at })`);
      check(`cyber ${label}: the bypass tip at the fork (roof side) saves a checkpoint`, s.cp === 'fork', JSON.stringify(s));
      await g.ev(`drain(); feet(3880, 528); tick(3); drain(); 1`);
      s = await g.ev(`({ cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at })`);
      check(`cyber ${label}: entering the impound (lockdown) saves a checkpoint`, s.cp === 'impound-door', JSON.stringify(s));
      // The terminal is locked out while impound security is up.
      s = await g.ev(`(() => { encounterState['impound#0'] = { left: 2, next: 1e9, spawned: 1, stalled: 0 }; tp('terminal'); tick(3); pressedKeys.add('Enter'); updateGame(STEP_MS); tick(3); return { step: story.step, near: story.near }; })()`);
      check(`cyber ${label}: the terminal stays locked out while impound security is up`, s.step === 0 && s.near === null, JSON.stringify(s));
      await g.ev(`quiet(); use('terminal'); drain(); 1`);
      s = await g.ev(`({ step: story.data.steps[story.step].id, shut: shut(), gate: storyPlan.doors.find(d => d.id === 'impound').solid, heard: [...story.heard] })`);
      const ca = id => s.heard.indexOf(id);
      check(`cyber ${label}: order — scan, toll, bypass tip, lockdown, then the gate opens`, ca('cyber-scan') >= 0 && ca('cyber-scan') < ca('cyber-toll') && ca('cyber-toll') < ca('cyber-bypass') && ca('cyber-bypass') < ca('cyber-lockdown') && ca('cyber-lockdown') < ca('cyber-gate') && s.step === 'courier' && !s.shut.includes('impound') && !s.shut.includes('security-chute'), JSON.stringify(s.heard));
      // The boarding lead-in (staged), then the launch stills: skipping each in turn still clears the stage.
      s = await g.ev(`(() => { quiet(); toExit(); tick(30); const chain = []; while (scene && chain.length < 4) { chain.push(scene.id); closeScene(true); } tick(5); return { sc: chain.join('>'), gs: gameState, end: endKind, desert: /desert/i.test(STORY.STAGES.cyber.clear) }; })()`);
      check(`cyber ${label}: the courier launch plays its scene, clears the stage and diverts to the desert`, s.sc === 'courier-board>escape' && s.gs === 'gameover' && s.end === 'cleared' && s.desert, JSON.stringify(s));
      // The fork's lower side (the tunnel doorway): checkpoint, death, retry there.
      await g.ev(`campaignAt('cyber'); feet(2330, 528); tick(3); 1`);
      await g.ev(`__die()`); await wait(700);
      s = await g.ev(`__retryCp()`);
      check(`cyber ${label}: the tunnel side of the fork saves the same checkpoint; retry restores it`, s.gs === 'play' && s.step === 0 && s.fired.includes('bypass') && s.x === 2340 && s.y === 528, JSON.stringify(s));
      // ---- Ancient Planet Ruins
      await g.ev(`campaignAt('desert')`);
      s = await g.ev(`({ authored: layout.authored, width: worldWidth, shut: shut(), threshold: blocks('threshold'), seal: blocks('extraction-seal') })`);
      check(`ruins ${label}: the campaign plays the authored temple (7000 wide); the inner threshold and the extraction passage start shut and solid`, s.authored && s.width === 7000 && s.threshold && s.seal && s.shut.includes('threshold') && s.shut.includes('extraction-seal'), JSON.stringify(s));
      await g.ev(`feet(400, 528); tick(3); drain(); quiet(); feet(2450, 388); tick(3); drain(); feet(2700, 388); tick(3); 1`);
      s = await g.ev(`({ cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at })`);
      check(`ruins ${label}: the antechamber (the hub of the twin routes) saves a checkpoint`, s.cp === 'antechamber', JSON.stringify(s));
      // Gallery first, then the tunnel: one terminal leaves the threshold shut; both open it.
      s = await g.ev(`(() => { quiet(); use('terminal-b'); drain(); const one = { step: story.step, shut: shut() }; quiet(); use('terminal-a'); drain(); return { one, step: story.data.steps[story.step].id, shut: shut(), cp: sessionEntry.checkpoint.at }; })()`);
      check(`ruins ${label}: gallery then tunnel — one terminal keeps the threshold shut, both open it (checkpoint at the last terminal)`, s.one.step === 0 && s.one.shut.includes('threshold') && s.step === 'activate' && !s.shut.includes('threshold') && s.shut.includes('extraction-seal') && s.cp === 'terminal-a', JSON.stringify(s));
      // The archive: locked out while rangers hold it; then the drive, the reveal scene, the uplink.
      s = await g.ev(`(() => { feet(3460, 388); tick(3); encounterState['archive#0'] = { left: 2, next: 1e9, spawned: 1, stalled: 0, startedAt: elapsedTime }; tp('archive'); tick(3); pressedKeys.add('Enter'); updateGame(STEP_MS); tick(3); const locked = story.step; quiet(); tp('archive'); tick(2); pressedKeys.add('Enter'); updateGame(STEP_MS); tick(3); const lead = scene && scene.id; let k = 0; while (scene && scene.stage && k++ < 20) advanceScene(); return { locked, lead, sc: scene && scene.id, frames: scene ? STORY.SCENES.archive.frames.flatMap(f => f.lines) : [] }; })()`);
      check(`ruins ${label}: the archive is locked out while rangers hold it; the drive goes in on screen (staged), then the reveal (host, FLYZRDS, the seeded human record) in order`, s.locked === 1 && s.lead === 'archive-insert' && s.sc === 'archive' && s.frames.join() === 'archive-architect,archive-operator,archive-driving,archive-human,archive-program', JSON.stringify(s));
      s = await g.ev(`(() => { while (scene) closeScene(true); tick(3); const step = story.data.steps[story.step]; const at = {}; tp('archive');
        for (let i = 0; i < 60 * 40 && story.data.steps[story.step].id === 'uplink'; i++) { enemies = []; enemyBullets = []; player.health = 100; updateGame(STEP_MS); for (const id of ['uplink-cut', 'uplink-lying', 'uplink-done']) if (at[id] == null && (story.heard.has(id) || story.queue.some(l => l.id === id) || story.caption?.line.id === id)) at[id] = +(story.hold / (step.seconds * 1000)).toFixed(2); }
        return { stepWas: step.id, seconds: step.seconds, at, now: story.data.steps[story.step].id, shut: shut(), cp: sessionEntry.checkpoint.at }; })()`);
      check(`ruins ${label}: the uplink keeps its 22 s and its cue timing (cut ≈0.4, lying ≈0.6, done ≈0.9), then opens the extraction passage`, s.stepWas === 'uplink' && s.seconds === 22 && Math.abs(s.at['uplink-cut'] - 0.4) < 0.03 && Math.abs(s.at['uplink-lying'] - 0.6) < 0.03 && Math.abs(s.at['uplink-done'] - 0.9) < 0.03 && s.now === 'extract' && !s.shut.includes('extraction-seal') && s.cp === 'archive', JSON.stringify(s));
      s = await g.ev(`(() => { quiet(); encounterState['extraction-passage#0'] = { left: 3, next: 1e9, spawned: 1, stalled: 0, startedAt: elapsedTime }; const e = layout.exit; feet((e.x0 + e.x1) / 2 - 16, e.y); tick(20); const held = gameState; quiet(); toExit(); tick(30); return { held, gs: gameState, end: endKind }; })()`);
      check(`ruins ${label}: the courier holds while the passage is under fire, then extraction completes the campaign`, s.held === 'play' && s.gs === 'gameover' && s.end === 'complete', JSON.stringify(s));
      // Tunnel first, then the gallery; die after the terminals and retry there.
      s = await g.ev(`(() => { campaignAt('desert'); quiet(); use('terminal-a'); drain(); quiet(); use('terminal-b'); drain(); return { step: story.data.steps[story.step].id, shut: shut() }; })()`);
      check(`ruins ${label}: tunnel then gallery also opens the threshold`, s.step === 'activate' && !s.shut.includes('threshold'), JSON.stringify(s));
      await g.ev(`__die()`); await wait(700);
      s = await g.ev(`__retryCp()`);
      check(`ruins ${label}: death after the terminals retries at the last terminal (gallery deck), threshold open`, s.gs === 'play' && s.step === 1 && s.y === 248, JSON.stringify(s));
      check(`missions ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Campaign-wide: no endless pressure, eligibility in the ruins, old saves, data failure.
    {
      const g3 = await page({ films: false });
      await g3.ev(HELPERS); await g3.ev(MH);
      await g3.ev(`['jungle', 'cyber', 'desert'].forEach(id => warmExpansionArt(id)); 1`);
      await g3.page.waitForFunction(() => window.__ev(`!!expansionArt['jungle-dark-elf'] && !!expansionArt['jungle-dinosaur'] && !!expansionArt['cybercity-police'] && !!expansionArt['cybercity-thug']`), null, { timeout: 15000 }).catch(() => {});
      let r = await g3.ev(`(() => { const out = {}; for (const id of ['station', 'jungle', 'cyber', 'desert']) { campaignAt(id); player.invulnTimer = 1e9; const tagged = new Set(), untagged = [];
        // Live budgets: every spawn belongs to an authored encounter.
        for (const [x, y] of { station: [[1400, 528]], jungle: [[2300, 528]], cyber: [[1800, 528]], desert: [[3400, 528]] }[id]) { feet(x, y); for (let i = 0; i < 60 * 20; i++) { player.health = 100; updateGame(STEP_MS); for (const e of enemies) { if (e.encounter) tagged.add(e.encounter); else untagged.push(e.type); } } }
        // Spent budgets: nothing more arrives, anywhere.
        enemies = []; for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0;
        layout.rooms.forEach(rm => (rm.encounters || []).forEach((set, i) => { encounterState[rm.id + '#' + i] = { left: 0, next: 1e9, spawned: 1, stalled: 0, startedAt: elapsedTime }; }));
        let after = 0; for (let i = 0; i < 60 * 30; i++) { player.health = 100; updateGame(STEP_MS); after = Math.max(after, enemies.length); }
        out[id] = { tagged: tagged.size, untagged: untagged.length, after }; } return out; })()`);
      check('campaign pressure: every spawn belongs to an authored room encounter, and with the budgets spent nothing more arrives (no endless spawner stacking)', Object.values(r).every(v => v.tagged > 0 && v.untagged === 0 && v.after === 0), JSON.stringify(r));
      r = await g3.ev(`(() => { campaignAt('desert'); player.invulnTimer = 1e9; const seen = {}; const run = (x, y, step) => { story.step = step; feet(x, y); enemies = []; for (let i = 0; i < 60 * 14; i++) { player.health = 100; updateGame(STEP_MS); for (const e of enemies) seen[roomAt(x + 16, y).id + ':' + e.type] = 1; } };
        run(3400, 528, 0); run(3600, 248, 0); quiet(); story.done.add('terminal-a'); story.done.add('terminal-b'); syncDoors(true); run(5250, 528, 1); return Object.keys(seen); })()`);
      check('ruins eligibility: rangers in the tunnel and gallery, Sentries only as the crypt\'s guardians, nothing from another stage', r.some(k => k === 'lower-tunnel:jungle-dark-elf') && r.some(k => k === 'crypt:robot') && r.every(k => /:(jungle-dark-elf|robot)$/.test(k)) && r.every(k => !k.endsWith(':robot') || k.startsWith('crypt:')), JSON.stringify(r));
      // Old saves: a checkpoint written before the authored missions (no layout tag) resumes where it fits, and the stage plays to its end.
      r = await g3.ev(`(() => { const out = {}; for (const id of ['station', 'jungle', 'cyber', 'desert']) { const ids = STAGES.map(st => st.id); const i = ids.indexOf(id); const data = STORY.STAGES[id];
        const k = data.steps.findIndex(st => st.checkpoint); const anchors = data.steps.slice(0, k + 1).flatMap(st => st.anchors || [st.anchor]);
        campaign = { unlocked: ids.slice(0, i + 1), cleared: ids.slice(0, i), entry: { stage: id, seed: 7, loadout: { ...defaultLoadout(), gold: 77 }, elapsed: 0, checkpoint: { step: k + 1, at: anchors.at(-1), done: anchors, fired: [], loadout: { ...defaultLoadout(), gold: 88 }, elapsed: 0 } } }; saveCampaign(campaign);
        continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); window.__frozen = true;
        const resumed = { step: story.step, at: sessionEntry.checkpoint && sessionEntry.checkpoint.at, gold: player.gold, x: Math.round(player.x) };
        const d = drive(); out[id] = { ...resumed, end: d.state + ':' + d.end }; } return out; })()`);
      check('old saves: an untagged checkpoint from before the authored missions resumes at its anchor (with its loadout) on all four missions, and each plays to its clear', Object.entries(r).every(([id, v]) => v.step === 1 && v.gold === 88 && v.at && /^gameover:(cleared|complete)$/.test(v.end)), JSON.stringify(r));
      // Bad mission data at runtime: the stage falls back to the generated path from its entry, still playable.
      r = await g3.ev(`(() => { const cyber = SpaceMissions.cyber; const room = cyber.rooms.find(rm => rm.id === 'impound'); const saved = room.anchors; room.anchors = { 'impound-door': saved['impound-door'] };
        campaignAt('cyber'); const out = { authored: !!layout.authored, fallback: layoutFallback, story: !!story, gs: gameState, anchor: !!storyPlan.anchors.terminal }; room.anchors = saved; campaignAt('cyber'); out.restored = !!layout.authored; return out; })()`);
      check('mission data failure: a mission missing a required anchor falls back to the generated stage (story intact) instead of moving the objective', !r.authored && r.fallback === 'cyber' && r.story && r.gs === 'play' && r.anchor && r.restored, JSON.stringify(r));
      check('campaign: no console errors', !g3.errors.length, g3.errors.join(' | '));
      await g3.close();
      const g4 = await page({ films: false, block: ['**/missions.js'] });
      await g4.ev(HELPERS);
      r = await g4.ev(`(() => { campaign.unlocked = ['station', 'jungle']; campaign.cleared = ['station']; startStage('campaign', 'jungle', 2024, defaultLoadout()); if (scene) closeScene(true); return { authored: !!layout.authored, story: !!story, gs: gameState }; })()`);
      check('missions.js missing: the campaign plays the generated stages (story intact)', !r.authored && r.story && r.gs === 'play', JSON.stringify(r));
      check('missions.js missing: no script errors', !g4.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g4.errors.join(' | '));
      await g4.close();
    }
    // ---- Checkpoint marks from saves; ranged cover; enemy eligibility.
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(MH);
    const resume = (stage, cp) => g.ev(`(() => { campaign = { unlocked: ['station', 'jungle', 'cyber'], cleared: ['station', 'jungle'], entry: { stage: '${stage}', seed: 2024, loadout: { ...defaultLoadout(), gold: 321 }, elapsed: 0, checkpoint: ${cp} } }; saveCampaign(campaign);
      continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true);
      return { step: story.step, x: Math.round(player.x), cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at, gold: player.gold }; })()`);
    const lo = `{ ...defaultLoadout(), gold: 654 }`;
    let s = await resume('cyber', `{ step: 0, at: 'fork', done: [], fired: ['scan', 'toll', 'bypass'], loadout: ${lo}, elapsed: 0, layout: 'cyber@1' }`);
    check('mission checkpoint: a saved mark mid-step (the fork) resumes there', s.step === 0 && s.cp === 'fork' && s.x === 2340 && s.gold === 654, JSON.stringify(s));
    s = await resume('cyber', `{ step: 0, at: 'fork', done: [], fired: ['scan'], loadout: ${lo}, elapsed: 0 }`);
    check('mission checkpoint: a mark whose trigger never fired is refused (the stage entry, with the saved loadout)', s.step === 0 && s.cp === null && s.x < 400, JSON.stringify(s));
    s = await resume('jungle', `{ step: 0, at: 'annex-door', done: [], fired: ['mast', 'annex'], loadout: ${lo}, elapsed: 0, layout: 'jungle@0' }`);
    check('mission checkpoint: an older-version mark that still fits is kept', s.step === 0 && s.cp === 'annex-door' && s.x === 3060, JSON.stringify(s));
    // Ranged cover: with the crate between them a police officer never resolves a shot; without it, it does.
    await g.page.waitForFunction(() => window.__ev(`!!expansionArt['cybercity-police'] && !!expansionArt['jungle-dark-elf']`), null, { timeout: 15000 }).catch(() => {});
    const duel = (stage, type, px, ex, coverX, keep) => g.ev(`(() => { campaignAt('${stage}'); quiet(); layout.rooms.forEach(r => { r.encounters = []; }); for (const k of Object.keys(encounterState)) delete encounterState[k];
      const cover = obstacles.find(o => o.role === 'cover' && o.x === ${coverX}); ${keep ? '' : 'layout.solids = layout.solids.filter(o => o !== cover); obstacles = obstacles.filter(o => o !== cover);'}
      feet(${px}, 528); const region = layout.regions.find(r => Math.abs(r.y - 528) < 1 && r.x0 <= ${ex} && r.x1 >= ${ex} + 32);
      if (!spawnEnemy({ type: '${type}', points: [{ x: ${ex}, y: 528, region: region.id, room: 'x' }] })) return { spawned: false };
      const e = enemies.at(-1); e.spawnGrace = 0; e.shootTimer = 0; let fired = 0, hp0 = player.health; player.invulnTimer = 0;
      for (let i = 0; i < 60 * 8; i++) { updateGame(STEP_MS); if (e.special && e.special.fired) { fired++; e.special = null; e.shootTimer = 0; } player.x = ${px}; player.health = 100; if (!enemies.includes(e)) break; }
      return { spawned: true, fired, cover: !!cover, ex: Math.round(e.x) }; })()`);
    for (const [stage, type, px, ex, coverX] of [['cyber', 'cybercity-police', 955, 1200, 1000], ['jungle', 'jungle-dark-elf', 870, 1200, 960]]) {
      const behind = await duel(stage, type, px, ex, coverX, true);
      const open = await duel(stage, type, px, ex, coverX, false);
      check(`ranged cover (${type}): behind cover no shot resolves; in the open it does`, behind.spawned && behind.cover && behind.fired === 0 && open.spawned && open.fired > 0, JSON.stringify({ behind, open }));
    }
    // Eligibility with the sheets loaded: every spawn path fields only the stage's own pair.
    s = await g.ev(`(() => { const out = {}; for (const id of ['jungle', 'cyber', 'station']) { campaign.unlocked = ['station','jungle','cyber','desert']; startQuickplay(id); const seen = new Set(); for (let k = 0; k < 40; k++) { enemies = []; openingEnemyPending = k === 0; if (spawnEnemy()) seen.add(enemies.at(-1).type); } out[id] = [...seen]; leaveStage(); } return out; })()`);
    check('enemy eligibility: Quickplay spawns (opening included) stay on each stage\'s allowlist', s.jungle.length && s.jungle.every(t => ['jungle-dinosaur', 'jungle-dark-elf'].includes(t)) && s.cyber.length && s.cyber.every(t => ['cybercity-thug', 'cybercity-police'].includes(t)) && s.station.every(t => ['zombie', 'ghost', 'robot', 'alien'].includes(t)), JSON.stringify(s));
    check('missions: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // Art failure: one family's sheet missing → the other stands in where the room allows; a room of only that family stays quiet and its lock never holds.
    for (const [stage, missing, onlyRoom, onlyAt, mixedAt, mixedStep, other] of [
      ['jungle', 'jungle-dinosaur', 'crash-basin', [600, 528], [5480, 528], 1, 'jungle-dark-elf'],
      ['cyber', 'cybercity-thug', 'toll-alley', [1400, 528], [2700, 528], 0, 'cybercity-police']]) {
      const g2 = await page({ films: false, block: [`**/expansion-enemies/${missing}.webp`] });
      await g2.ev(HELPERS); await g2.ev(MH);
      await g2.ev(`warmExpansionArt('${stage}'); 1`);
      await g2.page.waitForFunction(([m, o]) => window.__ev(`!!expansionFailed['${m}'] && !!expansionArt['${o}']`), [missing, other], { timeout: 15000 }).catch(() => {});
      const r = await g2.ev(`(() => { campaignAt('${stage}'); story.heard.add('jungle-orders'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; feet(${onlyAt[0]}, ${onlyAt[1]});
        for (let i = 0; i < 60 * 8; i++) { player.health = 100; updateGame(STEP_MS); }
        const only = { types: enemies.map(e => e.type), state: encounterState['${onlyRoom}#0'], lock: (encounterState['lock:${onlyRoom}:' + story.data.steps[story.step].id] || {}).state || 'none', locks: story.locks.length };
        enemies = []; story.step = ${mixedStep}; ${mixedStep ? "story.timer = null; story.hold = 0;" : ''} feet(${mixedAt[0]}, ${mixedAt[1]}); const seen = new Set();
        for (let i = 0; i < 60 * 12; i++) { player.health = 100; updateGame(STEP_MS); enemies.forEach(e => seen.add(e.type)); }
        return { only, mixed: [...seen], gs: gameState }; })()`);
      check(`art failure (${missing} sheet): the ${onlyRoom} encounter is reduced safely (no spawns, no lock); mixed rooms field ${other} instead`, r.gs === 'play' && !r.only.types.length && r.only.state && r.only.state.reduced && r.only.locks === 0 && r.mixed.length > 0 && r.mixed.every(t => t === other), JSON.stringify(r));
      check(`art failure (${missing} sheet): no script errors`, !g2.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g2.errors.join(' | '));
      await g2.close();
    }
  },

  // ------------------------------------------------- title → FIREFIGHT setup
  // The title lists Story mode (the Star Map) then FIREFIGHT; FIREFIGHT has
  // its own setup screen: destination, a representative preview made from the
  // destination's shipped art, game type and Start. Survival Waves plays;
  // Capture the Flag and Infiltrate and Destroy are listed for the next pass.
  async landscapeMaps() {
    const sizes = [
      ['568×320 phone', 'iPhone SE', 568, 320, 0],
      ['568×320 with safe insets', 'iPhone SE', 568, 320, 42],
      ['844×390 phone', 'Pixel 5', 844, 390, 0],
      ['1024×768 tablet', 'iPad Mini', 1024, 768, 0]
    ];
    const fit = p => p.evaluate(() => {
      const menu = document.querySelector('#game-menu');
      const css = getComputedStyle(menu);
      const inside = e => {
        const r = e.getBoundingClientRect();
        return r.left >= parseFloat(css.paddingLeft) - 1 && r.right <= innerWidth - parseFloat(css.paddingRight) + 1 &&
          r.top >= parseFloat(css.paddingTop) - 1 && r.bottom <= innerHeight - parseFloat(css.paddingBottom) + 1;
      };
      const art = menu.querySelector('.star-map, .ff-frame');
      const img = art?.querySelector('img');
      const buttons = [...menu.querySelectorAll('button')].filter(b => b.getClientRects().length);
      return { art: Boolean(img?.naturalWidth && img.getClientRects().length && inside(art)),
        scroll: [menu.scrollTop, menu.scrollLeft, menu.scrollHeight - menu.clientHeight, menu.scrollWidth - menu.clientWidth, scrollY],
        bad: buttons.filter(b => b.getBoundingClientRect().height < 43.5 || !inside(b)).map(b => b.textContent.trim()) };
    });
    const noScroll = layout => layout.art && layout.scroll.every(n => n <= 1) && !layout.bad.length;
    for (const [label, device, width, height, inset] of sizes) {
      const g = await page({ films: false, device, viewport: { width, height }, reducedMotion: 'reduce' });
      const p = g.page;
      if (inset) await p.evaluate(px => {
        const style = document.documentElement.style;
        style.setProperty('--safe-left', `${px}px`);
        style.setProperty('--safe-right', `${px}px`);
        style.setProperty('--safe-bottom', '20px');
      }, inset);
      await g.ev(`campaign = { unlocked: ['station', 'jungle', 'cyber'], cleared: ['station', 'jungle'], entry: null }; saveCampaign(campaign); 1`);
      await p.getByRole('button', { name: 'Story mode', exact: true }).tap();
      await p.locator('.star-map.has-art').waitFor();
      const story = [];
      const waypoints = p.locator('.waypoint');
      for (let i = 0; i < await waypoints.count(); i++) {
        const target = waypoints.nth(i);
        await reveal(g, target);
        await target.tap();
        await p.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        story.push({ ...(await fit(p)), picked: await target.getAttribute('aria-pressed'),
          continueVisible: await p.locator('.action-campaign').isVisible(), backVisible: await p.locator('.action-back').isVisible() });
      }
      check(`landscape ${label}: artwork stays visible with all four selectable waypoints, Continue and Back, and no overflow`,
        story.length === 4 && story.every(s => noScroll(s) && s.picked === 'true' && s.continueVisible && s.backVisible), JSON.stringify(story));
      check(`landscape ${label}: a locked Story waypoint still disables Quickplay and FIREFIGHT`,
        await p.locator('.action-quickplay').getAttribute('aria-disabled') === 'true' && await p.locator('.action-firefight').getAttribute('aria-disabled') === 'true');
      await p.locator('.action-back').tap();
      await p.getByRole('button', { name: 'FIREFIGHT', exact: true }).tap();
      const destinations = p.locator('.ff-dest');
      const previews = [];
      for (let i = 0; i < await destinations.count(); i++) {
        const target = destinations.nth(i);
        await reveal(g, target);
        await target.tap();
        await p.locator('.ff-frame.has-art').waitFor();
        previews.push({ ...(await fit(p)), picked: await target.getAttribute('aria-pressed'),
          source: await p.locator('.ff-layer').first().getAttribute('src') });
      }
      check(`landscape ${label}: all eight FIREFIGHT destinations load different previews through Destination pages`,
        previews.length === 8 && new Set(previews.map(s => s.source)).size === 8 && previews.every(s => noScroll(s) && s.picked === 'true'), JSON.stringify(previews));
      const typeTab = p.getByRole('tab', { name: 'Game type' });
      if (await typeTab.isVisible()) await typeTab.tap();
      const type = p.locator('.ff-type[data-type="infiltrate"]');
      await reveal(g, type);
      await type.tap();
      const mode = await fit(p);
      check(`landscape ${label}: preview remains visible when choosing a game type, with Start and Back inside the safe area`,
        noScroll(mode) && await type.getAttribute('aria-pressed') === 'true' && await p.locator('.ff-start').getAttribute('aria-disabled') === 'false' &&
        await p.locator('.ff-layer').first().getAttribute('src') === previews.at(-1).source, JSON.stringify(mode));
      check(`landscape ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    const missing = await page({ films: false, device: 'iPhone SE', viewport: { width: 568, height: 320 }, block: ['**/assets/ui/star-map-campaign.webp'] });
    await missing.page.getByRole('button', { name: 'Story mode', exact: true }).tap();
    await missing.page.locator('.star-map.no-art').waitFor();
    const fallback = missing.page.locator('.waypoint').last();
    await reveal(missing, fallback);
    await fallback.tap();
    await missing.page.evaluate(() => document.fullscreenElement && document.exitFullscreen()).catch(() => {});
    await wait(200);
    await missing.page.setViewportSize({ width: 844, height: 390 });
    check('landscape missing chart: the text destinations survive reflow, selection, and the shared footer',
      await missing.page.locator('.star-map.no-art').isVisible() && await fallback.getAttribute('aria-pressed') === 'true' && await missing.page.locator('.action-campaign').isVisible());
    await missing.close();
  },

  async ffsetup() {
    const SETUP = `
      window.ffRun = (maxSec = 400) => { window.__frozen = true; for (let t = 0; t < 60 * maxSec && ff && !ff.result && gameState === 'play'; t++) { player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS);
        for (const e of enemies) if (e.firefight != null) { e.__t = (e.__t || 0) + 1; if (e.__t > 90) damageEnemy(e, 99, 'rifle', 1); } } window.__frozen = false; syncMenu(); return ff && ff.result; };
      window.ffState = () => { const q = s => document.querySelector(s); const frame = q('.ff-frame'); const rows = [...document.querySelectorAll('.menu-layer .menu-row')];
        const inside = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; };
        const layer = q('.menu-layer');
        return { gs: gameState, heading: q('#menu-heading')?.textContent, dest: ffSetup.dest, type: ffSetup.type, row: ffSetup.row,
          focus: document.activeElement?.querySelector?.('span')?.textContent || document.activeElement?.textContent?.trim(),
          art: frame?.classList.contains('has-art') || false, noArt: frame?.classList.contains('no-art') || false, locked: frame?.dataset.locked,
          layers: [...document.querySelectorAll('.ff-layer')].map(i => ({ src: i.getAttribute('src'), w: i.naturalWidth })),
          caption: q('.ff-caption .ff-long')?.textContent || '', lock: q('.ff-lock .ff-long')?.textContent || '', missing: q('.ff-missing')?.textContent || '',
          label: frame?.getAttribute('aria-label'), status: q('.ff-status')?.textContent, start: q('.ff-start')?.getAttribute('aria-disabled'), startDetail: q('.ff-start .menu-detail')?.textContent,
          dests: [...document.querySelectorAll('.ff-dest')].map(r => r.textContent), types: [...document.querySelectorAll('.ff-type')].map(r => [r.querySelector('span').textContent, r.querySelector('.menu-detail').textContent, r.getAttribute('aria-pressed')]),
          tabs: [...document.querySelectorAll('.menu-tab')].filter(t => t.getClientRects().length).map(t => t.textContent),
          fits: layer.scrollHeight <= layer.clientHeight + 0.5 && layer.scrollWidth <= layer.clientWidth + 0.5,
          shownInside: rows.filter(r => r.getClientRects().length && !r.closest('[hidden]')).every(inside) && (!frame || !frame.getClientRects().length || inside(frame)),
          small: rows.filter(r => r.getClientRects().length && !r.closest('[hidden]')).map(r => Math.round(r.getBoundingClientRect().height)).filter(h => h < 44) }; };
      1`;
    const SAVE = `campaign = { unlocked: ['station', 'jungle', 'cyber'], cleared: ['station', 'jungle'], entry: null }; saveCampaign(campaign); syncMenu(); 1`;
    const titleRows = g => g.page.$$eval('.menu-layer .menu-row', r => r.map(x => x.textContent.trim()));
    const key = async (g, k, n = 1) => { for (let i = 0; i < n; i++) { await g.page.keyboard.press(k); await wait(60); } };
    // ---- Desktop, keyboard.
    {
      const g = await page({ films: false });
      await g.ev(SETUP); await g.ev(SAVE);
      const rows = await titleRows(g);
      check('setup menu order: the title reads Story mode, FIREFIGHT, Settings, Credits', rows.join('|') === 'Story mode|FIREFIGHT|Settings|Credits|Service Record|Change Profile|Loadout', rows.join('|'));
      await g.page.locator('.menu-layer .menu-row', { hasText: 'Story mode' }).focus(); await key(g, 'Enter'); await wait(150);
      const map = await g.ev(`({ gs: gameState, heading: document.querySelector('#menu-heading').textContent, cont: !!document.querySelector('.action-campaign') })`);
      await key(g, 'Escape'); await wait(150);
      const back1 = await g.ev(`ffState()`);
      check('setup Story mode: opens the campaign Star Map (Continue and all); Back returns focus to Story mode', map.gs === 'map' && /Star map/i.test(map.heading) && map.cont && back1.gs === 'start' && back1.focus === 'Story mode', JSON.stringify({ map, back1 }));
      await key(g, 'ArrowDown'); await key(g, 'Enter'); await wait(250);
      let s = await g.ev(`ffState()`);
      check('setup open: FIREFIGHT opens its setup screen on the furthest open destination (focus there), Survival Waves chosen, viewport fits in columns or tabs', s.gs === 'ffsetup' && s.heading === 'FIREFIGHT' && s.dest === 'jungle' && /Jungle Planet/.test(s.focus || '') && s.type === 'survival' && (!s.tabs.length || s.tabs.join('|') === 'Destination|Game type') && s.fits && s.shownInside, JSON.stringify(s));
      check('setup game types: Survival Waves (5 waves), Capture the Flag (first to 3) and Infiltrate and Destroy (3 targets), all playable; Survival chosen', s.types.map(t => t[0]).join('|') === 'Survival Waves|Capture the Flag|Infiltrate and Destroy' && s.types[0][2] === 'true' && /waves/.test(s.types[0][1]) && s.types[1][1] === 'First to 3' && s.types[2][1] === '3 targets' && !s.types.some(t => /next pass/.test(t[1])), JSON.stringify(s.types));
      // Every destination's preview, by moving onto it.
      const previews = {};
      await key(g, 'ArrowUp'); // Space Station
      for (const id of ['station', 'jungle', 'cyber', 'desert']) {
        await g.page.waitForFunction(() => document.querySelector('.ff-frame')?.classList.contains('has-art'), null, { timeout: 8000 }).catch(() => {});
        await wait(150);
        previews[id] = await g.ev(`ffState()`);
        if (id !== 'desert') await key(g, 'ArrowDown');
      }
      const want = { station: 4, jungle: 1, cyber: 1, desert: 1 };
      const names = { station: 'Space Station', jungle: 'Jungle Planet', cyber: 'CyberCity', desert: 'Ancient Planet Ruins' };
      check('setup previews: each destination shows its own shipped art (the Station\'s four parallax plates, the planets\' backdrops), loaded, labelled "Representative of the <destination> arena"',
        Object.entries(previews).every(([id, p]) => p.dest === id && p.art && p.layers.length === want[id] && p.layers.every(l => l.w > 0) && p.caption.startsWith(`Representative of the ${names[id]} arena`) && p.label.includes(names[id])),
        JSON.stringify(Object.fromEntries(Object.entries(previews).map(([id, p]) => [id, { dest: p.dest, art: p.art, layers: p.layers, caption: p.caption }]))));
      const lockedP = previews.cyber;
      check('setup locked: CyberCity (unlocked but not cleared) explains itself on the preview and in the status; Start is disabled and says Locked', lockedP.locked === 'true' && /Clear CyberCity in the campaign/.test(lockedP.lock) && /CyberCity is locked/.test(lockedP.status) && lockedP.start === 'true' && lockedP.startDetail === 'Locked' && lockedP.dests[2].includes('Locked') && lockedP.dests[0].includes('Open'), JSON.stringify(lockedP));
      // On Ancient Planet Ruins (locked): Start does nothing.
      await g.ev(`ffSetup.row = FF_ROW.start; syncMenu(true); 1`); await key(g, 'Enter'); await wait(150);
      s = await g.ev(`ffState()`);
      check('setup locked Start: Enter on a disabled Start stays on the setup screen', s.gs === 'ffsetup' && s.dest === 'desert', JSON.stringify(s));
      // Game types: walking past them changes nothing; Enter on one picks it and Start names it.
      await g.ev(`ffSetup.row = 1; ffSetup.dest = 'jungle'; syncMenu(true); 1`); // Jungle
      const { startRow, lastMap } = await g.ev('({ startRow: FF_ROW.start, lastMap: ffMaps.at(-1).id })');
      await key(g, 'ArrowDown', startRow - 1); // Walk through every destination and type to Start
      s = await g.ev(`ffState()`);
      const walked = { type: s.type, row: s.row, dest: s.dest };
      await g.ev(`ffSetup.dest = 'jungle'; syncMenu(); 1`); // (an open destination)
      await key(g, 'ArrowUp'); await key(g, 'Enter'); await wait(100); // pick Infiltrate and Destroy
      const picked = await g.ev(`ffState()`);
      check('setup types: walking past the types keeps Survival Waves; Enter picks Infiltrate and Destroy, and Start is enabled for it ("Infiltrate and Destroy · Jungle Planet")', walked.type === 'survival' && walked.row === startRow && walked.dest === lastMap && picked.type === 'infiltrate' && picked.start === 'false' && picked.startDetail === 'Infiltrate and Destroy · Jungle Planet' && /Infiltrate and Destroy on Jungle Planet/.test(picked.status), JSON.stringify({ walked, picked }));
      // Back (Escape) returns focus to FIREFIGHT on the title; the choices are kept.
      await key(g, 'Escape'); await wait(150);
      const back2 = await g.ev(`ffState()`);
      check('setup Back: Escape returns to the title with focus on FIREFIGHT', back2.gs === 'start' && back2.focus === 'FIREFIGHT', JSON.stringify(back2));
      // Survival launch by keyboard: Jungle, Survival Waves, Start.
      await key(g, 'Enter'); await wait(200);
      const kept = await g.ev(`ffState()`);
      await g.ev(`ffSetup.dest = 'jungle'; ffSetup.row = FF_ROW.types; syncMenu(true); 1`); await key(g, 'Enter'); // Survival Waves
      await key(g, 'ArrowDown', 3); await key(g, 'Enter');
      await g.page.waitForFunction(() => window.__ev('gameState') === 'play', null, { timeout: 10000 }).catch(() => {});
      const run = await g.ev(`({ gs: gameState, mode: playMode, stage: STAGES[stageIndex].id, save: JSON.stringify(activeProfile?.campaign) })`);
      check('setup Survival launch (desktop, keyboard): the setup kept its choices; Start runs Survival Waves on Jungle Planet as FIREFIGHT', kept.dest === 'jungle' && kept.type === 'infiltrate' && run.gs === 'play' && run.mode === 'firefight' && run.stage === 'jungle', JSON.stringify({ kept: { dest: kept.dest, type: kept.type }, run: { gs: run.gs, mode: run.mode, stage: run.stage } }));
      const pauseLabel = await g.ev(`handleMenuInput({ key: 'Escape' }); syncMenu(); const l = menuRows[2].name.textContent; handleMenuInput({ key: 'Escape' }); syncMenu(); l`);
      const result = await g.ev(`ffRun()`); await wait(450);
      const opts = await g.ev(`endOptions.map(o => o[0])`);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT setup' }).click(); await wait(200);
      s = await g.ev(`ffState()`);
      const save2 = await g.ev(`JSON.stringify(activeProfile?.campaign)`);
      check('setup return: the pause menu and the results offer FIREFIGHT setup, which returns with focus on Start and the same choices; the campaign save is untouched', pauseLabel === 'FIREFIGHT setup' && result && opts[2] === 'FIREFIGHT setup' && s.gs === 'ffsetup' && s.dest === 'jungle' && s.type === 'survival' && s.focus === 'Start' && save2 === run.save, JSON.stringify({ pauseLabel, result, opts, s: { gs: s.gs, dest: s.dest, type: s.type, focus: s.focus } }));
      check('setup desktop: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Missing preview art: the Jungle backdrop fails; a labelled stand-in shows and Survival still starts.
    {
      const g = await page({ films: false, block: ['**/jungle-planet/background.webp'] });
      await g.ev(SETUP); await g.ev(SAVE);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT' }).click(); await wait(200);
      await g.page.waitForFunction(() => document.querySelector('.ff-frame')?.classList.contains('no-art'), null, { timeout: 8000 }).catch(() => {});
      const s = await g.ev(`ffState()`);
      await g.page.locator('.ff-dest', { hasText: 'Space Station' }).click(); await wait(100);
      await g.page.waitForFunction(() => document.querySelector('.ff-frame')?.classList.contains('has-art'), null, { timeout: 8000 }).catch(() => {});
      const st = await g.ev(`ffState()`);
      await g.page.locator('.ff-dest', { hasText: 'Jungle Planet' }).click(); await wait(100);
      const again = await g.ev(`ffState()`);
      await g.page.locator('.ff-start').click();
      await g.page.waitForFunction(() => window.__ev('gameState') === 'play', null, { timeout: 10000 }).catch(() => {});
      const run = await g.ev(`({ gs: gameState, mode: playMode, stage: STAGES[stageIndex].id })`);
      check('setup missing preview: a failed backdrop shows "Jungle Planet · preview unavailable" (still captioned as the arena\'s representative view); other previews still load; returning shows the stand-in at once; Survival still starts',
        s.dest === 'jungle' && s.noArt && !s.art && s.missing === 'Jungle Planet · preview unavailable' && /Representative of the Jungle Planet arena/.test(s.caption) && s.start === 'false' && st.art && again.noArt && run.gs === 'play' && run.mode === 'firefight' && run.stage === 'jungle',
        JSON.stringify({ s: { noArt: s.noArt, missing: s.missing, caption: s.caption }, st: st.art, again: again.noArt, run }));
      check('setup missing preview: no script errors', !g.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Phones, by touch: portrait and landscape.
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['landscape 844×390', { width: 844, height: 390 }]]) {
      const g = await page({ films: false, device: 'Pixel 5', viewport });
      await g.ev(SETUP); await g.ev(SAVE);
      const rows = await titleRows(g);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT' }).tap(); await wait(300);
      await g.page.waitForFunction(() => document.querySelector('.ff-frame')?.classList.contains('has-art'), null, { timeout: 8000 }).catch(() => {});
      const open = await g.ev(`ffState()`);
      // Game type tab: Capture the Flag is playable (Start names it); then back to Survival.
      const typeTab = g.page.locator('.menu-layer .menu-tab', { hasText: 'Game type' });
      if (await typeTab.isVisible()) { await typeTab.tap(); await wait(120); }
      const ctf = g.page.locator('.ff-type', { hasText: 'Capture the Flag' });
      await reveal(g, ctf); await ctf.tap(); await wait(100);
      const coming = await g.ev(`ffState()`);
      const surv = g.page.locator('.ff-type', { hasText: 'Survival Waves' });
      await reveal(g, surv); await surv.tap(); await wait(100);
      // Destination tab: tap Space Station (paging if needed); the preview follows.
      { const t = g.page.locator('.menu-layer .menu-tab', { hasText: 'Destination' }); if (await t.isVisible()) { await t.tap(); await wait(120); } }
      const station = g.page.locator('.ff-dest', { hasText: 'Space Station' });
      const presses = await reveal(g, station); await station.tap(); await wait(150);
      await g.page.waitForFunction(() => document.querySelector('.ff-frame')?.classList.contains('has-art'), null, { timeout: 8000 }).catch(() => {});
      const picked = await g.ev(`ffState()`);
      const startBox = await g.page.locator('.ff-start').boundingBox();
      await g.page.locator('.ff-start').tap();
      await g.page.waitForFunction(() => window.__ev('gameState') === 'play', null, { timeout: 10000 }).catch(() => {});
      const run = await g.ev(`({ gs: gameState, mode: playMode, stage: STAGES[stageIndex].id })`);
      await g.ev(`ffRun(); 1`); await wait(450);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT setup' }).tap(); await wait(250);
      const back = await g.ev(`ffState()`);
      await g.page.locator('.ff-back').tap(); await wait(200);
      const title = await g.ev(`ffState()`);
      check(`setup phone ${label}: title order Story mode, FIREFIGHT, Settings, Credits; the setup opens with the preview (stacked, or as Destination / Game type tabs when it doesn't fit), everything inside the screen, nothing scrolls, 44px targets`,
        rows.join('|') === 'Story mode|FIREFIGHT|Settings|Credits|Service Record|Change Profile|Loadout' && open.gs === 'ffsetup' && (open.tabs.join('|') === 'Destination|Game type' || !open.tabs.length) && open.art && open.fits && open.shownInside && !open.small.length && picked.fits && picked.shownInside, JSON.stringify({ rows, open: { tabs: open.tabs, art: open.art, fits: open.fits, inside: open.shownInside, small: open.small }, picked: { fits: picked.fits, inside: picked.shownInside } }));
      check(`setup phone ${label}: tapping Capture the Flag picks it with Start enabled; tapping Space Station (${presses.join(', ') || 'in view'}) shows its preview`,
        coming.type === 'ctf' && coming.start === 'false' && /Capture the Flag/.test(coming.startDetail) && picked.dest === 'station' && picked.art && picked.layers.length === 4, JSON.stringify({ coming: { type: coming.type, start: coming.start }, picked: { dest: picked.dest, art: picked.art } }));
      check(`setup phone ${label}: tapping Start (a ${Math.round(startBox?.height || 0)}px target) runs Survival Waves on Space Station; FIREFIGHT setup returns from the results with focus on Start; Back returns focus to FIREFIGHT`,
        startBox && startBox.height >= 44 && run.gs === 'play' && run.mode === 'firefight' && run.stage === 'station' && back.gs === 'ffsetup' && back.focus === 'Start' && title.gs === 'start' && title.focus === 'FIREFIGHT', JSON.stringify({ run, back: { gs: back.gs, focus: back.focus }, title: { gs: title.gs, focus: title.focus } }));
      check(`setup phone ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  async ffcustom() {
    const cases = [
      { id: 'arctic-base', room: 'cargo-intake', music: 'play', bed: 'ventilation',
        device: 'Pixel 5', viewport: { width: 844, height: 390 } },
      { id: 'neo-hong-kong', room: 'street-market', music: 'cyber', bed: 'rain',
        device: 'Pixel 5', viewport: { width: 390, height: 844 } },
      { id: 'elf-space-ship', room: 'dark-elf-living-deck', music: 'desert', bed: 'elfHull',
        device: 'Pixel 5', viewport: { width: 844, height: 390 } },
      { id: 'human-space-ship', room: 'aircraft-hangar', music: 'play', bed: 'hangarFan',
        device: 'Pixel 5', viewport: { width: 390, height: 844 } },
      { id: 'elf-space-ship', room: 'dark-elf-living-deck', music: 'desert', bed: 'elfHull', missing: true }
    ];
    for (const { id, room, music, bed, device, viewport, missing } of cases) {
      const block = missing ? [`**/${id}/runtime/preview.webp`, `**/${id}/runtime/${room}.webp`] : [];
      const g = await page({ films: false, device, viewport, block, reducedMotion: 'reduce' });
      const click = loc => device ? loc.tap() : loc.click();
      await g.ev(`ffSetup.dest = 'station'; 1`); // Reaching a new map must work through the paginated destination list.
      await click(g.page.locator('.action-firefight, .menu-layer .menu-row').filter({ hasText: /^FIREFIGHT$/ }).first());
      const target = g.page.locator(`.ff-dest[data-map="${id}"]`);
      await reveal(g, target, { tap: Boolean(device) });
      await click(target);
      await g.page.waitForFunction(bad => document.querySelector('.ff-frame')?.classList.contains(bad ? 'no-art' : 'has-art'), Boolean(missing));
      const menu = await g.ev(`({ unlock: firefightOpen('${id}') && !firefightOpen('station'), fits: menuLayer.scrollHeight <= menuLayer.clientHeight + 1 })`);
      const before = await g.ev(`JSON.stringify(activeProfile?.campaign)`);
      await click(g.page.locator('.ff-start'));
      await g.page.waitForFunction(() => window.__ev('gameState') === 'play');
      await g.page.waitForFunction(name => window.combatAudio.bed() === name, bed, { timeout: 4000 });
      const run = await g.ev(`({ id: ff.stage, room: Boolean(arenaArt[ff.stage].images['${room}']), music: wantedMusic(),
        noStory: !story, reduced: effectsReduced(), atlas: Boolean(arenaArt[ff.stage].images.atlas) })`);
      check(`custom FIREFIGHT ${id}${missing ? ' with preview and room art blocked' : ''}: selectable without campaign clear; menu fits, campaign music and arena ambience work, room has a fallback`,
        menu.unlock && menu.fits && run.id === id && run.room === !missing && run.music === music && run.noStory && run.reduced && run.atlas,
        JSON.stringify({ menu, run }));
      const lifecycle = await g.ev(`(() => {
        const sig = () => JSON.stringify([layout.solids, layout.encounters]);
        const original = sig(), seed = ff.seed;
        handleMenuInput({ key: 'Escape' }); syncArenaBed(); const stopped = !window.combatAudio.bed();
        retrySameMap(); const same = ff.seed === seed && sig() === original;
        newFirefightMap(); return { stopped, same, fresh: ff.seed !== seed, sameId: ff.stage === '${id}' };
      })()`);
      check(`custom FIREFIGHT ${id}: pause silences the ambience, Retry keeps geometry, New Map refreshes the seed, campaign save is unchanged`,
        Object.values(lifecycle).every(Boolean) && before === await g.ev(`JSON.stringify(activeProfile?.campaign)`), JSON.stringify(lifecycle));
      if (device) {
        const y = await g.ev('player.y');
        await g.page.locator('#jump-bar').tap();
        await g.page.waitForFunction(previous => window.__ev('player.y') < previous - 2, y, { timeout: 2000 }).catch(() => {});
        check(`custom FIREFIGHT ${id}: touch jump works in the arena`, await g.ev('player.y') < y - 2);
      }
      check(`custom FIREFIGHT ${id}: no script errors`, !g.errors.filter(e => !/ERR_FAILED|failed to load resource/i.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
  },

  async ffships() {
    const g = await page({ films: false });
    const choose = async locator => {
      await reveal(g, locator, { tap: false });
      await locator.click();
    };
    await g.page.getByRole('button', { name: 'FIREFIGHT', exact: true }).click();
    const save = await g.ev('JSON.stringify(activeProfile?.campaign)');
    await g.ev(`
      window.shipPlace = (x, y) => {
        player.x = x - player.width / 2; player.y = y - player.height;
        player.vx = player.vy = 0; player.onGround = true; player.ladder = null; player.isClimbing = false;
        snapCamera();
      };
      window.shipTicks = (n, keys = []) => {
        for (const k of keys) keyboardKeys.set(k, 1);
        for (let i = 0; i < n && gameState === 'play'; i++) updateGame(STEP_MS);
        for (const k of keys) keyboardKeys.delete(k);
      };
      1`);
    for (const id of ['arctic-base', 'neo-hong-kong', 'elf-space-ship', 'human-space-ship']) {
      await choose(g.page.locator(`[data-map="${id}"]`));
      for (const type of ['survival', 'ctf', 'infiltrate']) {
        await choose(g.page.locator(`.ff-type[data-type="${type}"]`));
        await g.page.locator('.ff-start').click();
        await g.page.waitForFunction(() => window.__ev('gameState') === 'play');
        const first = await g.ev('({ id: ff.stage, type: ff.type, standby: ff.fallback, cached: Boolean(arenaArt[ff.stage]?.images.atlas) })');
        if (id === 'elf-space-ship' && type === 'ctf') {
          const flag = await g.ev(`(() => {
            ff.timer = 0; shipTicks(2); enemies.length = 0;
            const base = ff.ctf.enemyBase;
            shipPlace(base.x, base.y); shipTicks(2);
            const carried = ff.ctf.flags.enemy.carrier === 'player';
            const ladder = ladders.find(l => l.room === 'nerve-center-and-escape');
            shipPlace(ladder.x + 9, ladder.top); shipTicks(1); player.invulnTimer = 0; damagePlayer(45);
            const f = ff.ctf.flags.enemy, level = f.y;
            const dropped = f.state === 'dropped' && Math.abs(f.x - ladder.x) < 20;
            shipPlace(f.x, f.y); shipTicks(2);
            return { carried, dropped, upper: level === ladder.top, recovered: f.carrier === 'player' };
          })()`);
          check('Elf ship CTF: a dropped flag rests on the ladder landing and can be picked back up', Object.values(flag).every(Boolean), JSON.stringify(flag));
        }
        if (id === 'elf-space-ship' && type === 'infiltrate') {
          const stop = await g.ev(`(() => {
            ff.timer = 0; shipTicks(2); enemies.length = 0;
            const t = ff.inf.targets[0];
            shipPlace(t.x, t.y); pressedKeys.add('Enter'); shipTicks(14);
            const started = ff.inf.disabling && ff.inf.progress > 0;
            player.invulnTimer = 0; damagePlayer(5);
            return { started, interrupted: ff.inf.interrupts === 1 && !ff.inf.disabling && ff.inf.progress === 0 };
          })()`);
          check('Elf ship Infiltrate: taking a hit interrupts an active disable', stop.started && stop.interrupted, JSON.stringify(stop));
        }
        if (id === 'elf-space-ship' && type === 'survival') {
          const traversal = await g.ev(`(() => {
            ff.timer = 1e8;
            const door = ff.doors[0];
            shipPlace(door.x - 135, door.y); shipTicks(32);
            const doorOpens = door.open >= 0.99 && !layout.solids.some(o => o.role === 'wall' && door.x >= o.x && door.x < o.x + o.width);
            const lane = layout.encounters.find(l => l.room === 'docking-spine' && l.y === groundY && l.x < 100);
            shipPlace(530, 388);
            if (!spawnEnemy({type:'jungle-dark-elf', points:[lane]})) return { doorOpens, spawned: false, range: [lane.x, camera.x] };
            const elf = enemies.at(-1);
            player.invulnTimer = 1e8; elf.shootTimer = 1e8;
            let climbs = false, upper = false, lower = false;
            for (let i = 0; i < 660 && !upper; i++) { shipTicks(1); climbs ||= Boolean(elf.ladder); upper = elf.onGround && Math.abs(elf.y + elf.height - 388) < 1; }
            shipPlace(420, groundY);
            for (let i = 0; i < 660 && !lower; i++) { shipTicks(1); lower = elf.onGround && Math.abs(elf.y + elf.height - groundY) < 1; }
            return { doorOpens, spawned: true, climbs, upper, lower };
          })()`);
          check('Elf ship Survival: an Elf navigates from the lower deck to the gallery and back; iris opens without blocking the lane', Object.values(traversal).every(v => v === true), JSON.stringify(traversal));
        }
        if (id === 'human-space-ship' && type === 'survival') {
          const ramp = await g.ev(`(() => {
            ff.timer = 1e8;
            const room = layout.rooms.find(r => r.id === 'aircraft-hangar');
            const [at, run, rise, landing] = room.ramps[0];
            const x = room.x0 + at;
            const solids = layout.solids.filter(o => o.x >= x && o.x + o.width <= x + run + landing);
            shipPlace(x + run + landing / 2, groundY - rise - 44); player.onGround = false;
            shipTicks(55);
            return { profile: solids.filter(o => o.role === 'cover').map(o => o.height), lands: player.onGround && Math.abs(player.y + player.height - (groundY - rise)) < 1 };
          })()`);
          check('Human ship hangar: the ramp rises in four physical steps and supports the player on the apron', ramp.profile.join(',') === '10,20,30,40,40' && ramp.lands, JSON.stringify(ramp));
        }
        const outcome = await g.ev(`(() => {
          player.invulnTimer = 0; damagePlayer(1000); syncMenu(); syncArenaBed();
          return { lost: ff.result === 'lost' && ff.reason === 'downed' && gameState === 'gameover',
            stopped: !window.combatAudio.bed(), saved: Boolean(ffRecord(ff.type, ff.stage)?.runs) };
        })()`);
        check(`FIREFIGHT ${id}/${type}: launches from setup and resolves defeat with its own record and stopped ambience`,
          first.id === id && first.type === type && !first.standby && first.cached && Object.values(outcome).every(Boolean),
          JSON.stringify({ first, outcome }));
        await wait(410);
        await choose(g.page.getByRole('button', { name: 'FIREFIGHT setup', exact: true }));
      }
    }
    check('FIREFIGHT outcomes leave the campaign save untouched and log no script errors',
      await g.ev('JSON.stringify(activeProfile?.campaign)') === save && !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ------------------------------------------- Capture the Flag, Infiltrate and Destroy
  // Both share FIREFIGHT's arena, spawn director and round lifecycle; each
  // has its own objectives, rules, HUD and results. Driven through the
  // game's own state (teleports stand in for walking).
  async ffmodes() {
    const H = `
      window.tick = (n = 1) => { for (let i = 0; i < n && gameState === 'play'; i++) updateGame(STEP_MS); };
      window.toPoint = p => { player.x = p.x - player.width / 2; player.y = p.y - player.height; player.vx = 0; player.vy = 0; player.onGround = true; player.isClimbing = false; };
      window.godMode = () => { player.health = 100; player.invulnTimer = 1e9; };
      window.calm = () => { enemies.length = 0; };
      window.go = (stage, seed, type) => { campaign = { unlocked: STAGES.map(s => s.id), cleared: STAGES.map(s => s.id), entry: null }; startFirefight(stage, seed, type); syncMenu(); ff.timer = 0; tick(2); return ff.phase; };
      window.hud = () => ({ label: document.querySelector('.objective-label')?.textContent, title: objectiveText.textContent, meta: objectiveMeta.textContent, tag: ffHudTag(), use: !interactButton.hidden });
      window.endInfo = () => { syncMenu(); return { result: ff.result, reason: ff.reason, end: endKind, gs: gameState, heading: document.querySelector('#menu-heading')?.textContent, opts: endOptions.map(o => o[0]), lines: [...document.querySelectorAll('.menu-layer p')].map(p => p.textContent) }; };
      window.geo = () => JSON.stringify([layout.solids.map(o => [o.type, o.x, o.y, o.width, o.height]), layout.ladders.map(l => [l.x, l.top, l.bottom])]);
      1`;
    const g = await page({ films: false });
    await g.ev(H);
    await g.ev(`campaign = { unlocked: STAGES.map(s => s.id), cleared: STAGES.map(s => s.id), entry: { stage: 'desert', seed: 5, loadout: defaultLoadout(), elapsed: 0, checkpoint: null } }; saveCampaign(campaign); 1`);
    const saved = await g.ev(`JSON.stringify(activeProfile?.campaign)`);
    // ---- Capture the Flag: objectives, roles and HUD.
    let r = await g.ev(`(() => { go('station', 99, 'ctf'); tick(60 * 4); syncStoryHud(); const c = ff.ctf;
      const reach = p => { const s = window.SpaceStation.surfaceUnder(layout.graph.surfaces, p.x - 16, 32, p.y); return Boolean(s); };
      return { type: ff.type, phase: ff.phase, bases: [c.playerBase.x, c.enemyBase.x], dist: Math.abs(c.playerBase.x - c.enemyBase.x), onSurfaces: [c.playerBase, c.enemyBase, ...c.posts].every(reach),
        defenders: enemies.filter(e => e.ffRole === 'defender').map(e => Math.abs(e.x + e.width / 2 - e.ffPost.x)), raiderGoal: enemies.filter(e => e.ffRole === 'raider' && e.ffRunning).map(e => e.ffGoal && Math.round(e.ffGoal.x)), flagX: c.flags.player.x, hud: hud() }; })()`);
    check('CTF setup: bases at least 900 apart on reachable surfaces, defenders spawned at and holding their posts, raiders heading for your flag; HUD shows the score, both flags and the clock', r.type === 'ctf' && r.phase === 'active' && r.dist >= 900 && r.onSurfaces && r.defenders.length >= 2 && r.defenders.every(d => d < 80) && r.raiderGoal.every(x => x === r.flagX) && r.hud.label === 'Capture the Flag' && /You 0 – 0 Raiders · first to 3/.test(r.hud.title) && /Their flag: at their base/.test(r.hud.meta) && /Your flag: home/.test(r.hud.meta) && /left/.test(r.hud.meta) && r.hud.tag === 'FLAGS 0–0', JSON.stringify(r));
    // Your flag must be home to score; recovering it by touch sends it home.
    r = await g.ev(`(() => { godMode(); calm(); const c = ff.ctf, F = c.flags; toPoint(F.enemy); tick(2); const carried = F.enemy.carrier === 'player';
      F.player.state = 'dropped'; F.player.x = c.playerBase.x + 300; F.player.y = c.playerBase.y; F.player.droppedAt = ff.time;
      toPoint(c.playerBase); tick(2); const blocked = c.score.player; const hint = statusBox.textContent;
      toPoint(F.player); tick(2); const recovered = F.player.state; toPoint(c.playerBase); tick(2);
      return { carried, blocked, hint, recovered, score: c.score.player, enemyFlag: F.enemy.state }; })()`);
    check('CTF capture rule: carrying their flag to your base scores only while your own flag is home ("must be home"); touching your dropped flag sends it home; then the capture counts and their flag resets', r.carried && r.blocked === 0 && /must be home/.test(r.hint) && r.recovered === 'home' && r.score === 1 && r.enemyFlag === 'home', JSON.stringify(r));
    // Drop rule: 40 damage while carrying drops their flag; it is picked up again by touch; left alone it returns after 20 s.
    r = await g.ev(`(() => { calm(); const c = ff.ctf, F = c.flags; player.invulnTimer = 0; player.health = 100; toPoint(F.enemy); tick(2);
      player.invulnTimer = 0; damagePlayer(25); player.invulnTimer = 0; damagePlayer(25); const dropped = F.enemy.state; const dx = F.enemy.x;
      player.health = 100; godMode(); toPoint(F.enemy); tick(2); const again = F.enemy.carrier === 'player';
      player.invulnTimer = 0; damagePlayer(45); godMode(); toPoint({ x: F.enemy.x + 400, y: c.playerBase.y }); tick(1); const t0 = ff.time; while (F.enemy.state === 'dropped' && ff.time - t0 < 25000) { calm(); tick(30); }
      return { dropped, again, returned: F.enemy.state, after: Math.round(ff.time - t0), home: F.enemy.x === c.enemyBase.x }; })()`);
    check('CTF drop and return: 40 damage while carrying drops their flag where you stand; touching it picks it up again; a dropped flag left alone goes home after 20 s', r.dropped === 'dropped' && r.again && r.returned === 'home' && r.home && r.after >= 19000 && r.after <= 21000, JSON.stringify(r));
    // Raiders: one takes your flag, is downed and drops it; you return it by touch. Three raider captures lose the round.
    r = await g.ev(`(() => { calm(); godMode(); const c = ff.ctf, F = c.flags; const side = c.playerBase.x > c.enemyBase.x ? 1 : -1; toPoint({ x: c.enemyBase.x + side * 200, y: c.playerBase.y });
      const a = spawnRole('raider', [{ x: c.playerBase.x + (c.playerBase.x > c.enemyBase.x ? -400 : 400), y: c.playerBase.y }]) ;
      if (!a) return { spawned: false };
      a.ffRunning = true; a.x = F.player.x - a.width / 2; a.y = a.baseY = F.player.y - a.height - (a.type === 'ghost' ? 22 : 0); tick(1); const stolen = F.player.carrier === a; const hud1 = (syncStoryHud(), hud());
      damageEnemy(a, 99, 'rifle', 1); tick(2); const dropped = F.player.state;
      toPoint(F.player); tick(2); const back = F.player.state;
      const caps = [];
      for (let k = 0; k < 3 && !ff.result; k++) { calm(); const b = spawnRole('raider', [{ x: c.playerBase.x + (c.playerBase.x > c.enemyBase.x ? -400 : 400), y: c.playerBase.y }]); toPoint({ x: c.enemyBase.x + side * 200, y: c.playerBase.y });
        if (!b) { caps.push('nospawn'); continue; } b.ffRunning = true; b.x = F.player.x - b.width / 2; b.y = b.baseY = F.player.y - b.height - (b.type === 'ghost' ? 22 : 0); tick(1); b.x = c.enemyBase.x - b.width / 2; b.y = b.baseY = c.enemyBase.y - b.height - (b.type === 'ghost' ? 22 : 0); tick(1); caps.push(c.score.enemy); }
      return { spawned: true, stolen, hud1, dropped, back, caps, ...endInfo() }; })()`);
    check('CTF raiders: a raider takes your flag (HUD: "stolen"); downed, it drops it; your touch sends it home', r.spawned && r.stolen && /Your flag: stolen/.test(r.hud1.meta) && r.dropped === 'dropped' && r.back === 'home', JSON.stringify(r));
    check('CTF loss: three raider captures end the round "Flag lost", with the score, Retry same map, New map and Return to Star Map', r.result === 'lost' && r.reason === 'captures' && r.heading === 'Flag lost' && r.lines.some(l => /Captures 1–3/.test(l)) && r.opts.join('|') === 'Retry same map|New map|Return to Star Map', JSON.stringify(r));
    // Roles: defenders on routes; interceptors while you carry; staggered raiders; the chase cap.
    r = await g.ev(`(() => { go('station', 99, 'ctf'); godMode(); tick(60 * 3); const c = ff.ctf, F = c.flags, out = {};
      out.routes = layout.arena.objectives.posts.map(p => p.route);
      const defs = () => enemies.filter(e => e.ffRole === 'defender'), ints = () => enemies.filter(e => e.ffRole === 'interceptor');
      out.before = { d: defs().length, i: ints().length };
      toPoint(F.enemy); tick(2); tick(20); out.carrying = { d: defs().length, i: ints().length, iGoals: ints().every(e => !e.ffGoal), held: defs().filter(e => e.ffGoal).length };
      toPoint(c.playerBase); tick(2); tick(5); out.after = { d: defs().length, i: ints().length, score: c.score.player };
      return out; })()`);
    check('CTF roles: defender posts sit on routes into their base (ladder heads and feet, the approach); while you carry their flag two defenders turn interceptor and pursue you (the rest hold); after the capture they return to defending', r.routes.length >= 2 && r.routes.every(x => ['ladder', 'approach', 'base'].includes(x)) && r.routes.filter(x => x !== 'base').length >= 2 && r.carrying.i === Math.min(2, r.before.d) && r.carrying.iGoals && r.carrying.d === r.before.d - r.carrying.i && r.after.i === 0 && r.after.score === 1, JSON.stringify(r));
    r = await g.ev(`(() => { go('station', 5, 'ctf'); godMode(); calm(); const c = ff.ctf; toPoint({ x: c.enemyBase.x + Math.sign(c.playerBase.x - c.enemyBase.x) * 200, y: c.playerBase.y });
      const pts = [{ x: c.playerBase.x + Math.sign(c.enemyBase.x - c.playerBase.x) * 330, y: c.playerBase.y }, { x: c.playerBase.x + Math.sign(c.enemyBase.x - c.playerBase.x) * 400, y: c.playerBase.y }];
      const a = spawnRole('raider', [pts[0]]), b = spawnRole('raider', [pts[1]]); if (!a || !b) return { spawned: false, a: !!a, b: !!b, n: enemies.length, living: firefightLiving(), px: Math.round(player.x), pts, base: [c.playerBase.x, c.enemyBase.x], regs: pts.map(p => regionAt({ x: p.x - 16, y: p.y - 32, width: 32, height: 32 })?.id) };
      c.nextRaid = 0; tick(1); const first = [a.ffRunning, b.ffRunning].filter(Boolean).length; let both = null; const t0 = ff.time;
      for (let i = 0; i < 600 && both === null; i++) { tick(1); if (enemies.includes(a) && enemies.includes(b) && a.ffRunning && b.ffRunning) both = Math.round(ff.time - t0); if (!enemies.includes(a) || !enemies.includes(b)) break; }
      return { spawned: true, first, both, gap: FF.RULES.ctf.raidGapMs.normal, released: [a.ffRunning, b.ffRunning] }; })()`);
    check('CTF raiders: their runs start one at a time (the second only after the raid gap, or when the first is out of the way)', r.spawned && r.first === 1 && (r.both === null || r.both >= r.gap - 50), JSON.stringify(r));
    r = await g.ev(`(() => { go('desert', 99, 'ctf'); godMode(); tick(60 * 2); const c = ff.ctf; const R = FF.RULES;
      // Crowd the posts: every defender wants the player standing among them; at most CHASE_CAP may leave.
      for (let i = 0; i < 4; i++) spawnRole('defender', [c.posts[i % c.posts.length]], { ffPost: c.posts[i % c.posts.length] });
      toPoint(c.posts[0]); let peak = 0; for (let i = 0; i < 120; i++) { tick(1); const n = enemies.filter(e => e.ffRole && !e.ffGoal && !e.defeated && e.ffRole !== 'raider').length; peak = Math.max(peak, n); }
      return { peak, cap: R.CHASE_CAP.normal, defenders: enemies.filter(e => e.ffRole === 'defender').length }; })()`);
    check('FIREFIGHT chase cap: however many defenders the player stands among, at most 3 (Normal) leave their posts to chase at once', r.peak <= r.cap && r.peak >= 1, JSON.stringify(r));
    // Retry Same Map keeps the map, type and seed; New Map keeps the type with a new seed.
    r = await g.ev(`(() => { const g1 = geo(), o1 = JSON.stringify(ff.obj); retrySameMap(); const same = { type: ff.type, seed: ff.seed, geo: geo() === g1, obj: JSON.stringify(ff.obj) === o1, score: ff.ctf.score.player + ff.ctf.score.enemy };
      newFirefightMap(); const fresh = { type: ff.type, seed: ff.seed, geo: geo() !== g1 }; return { same, fresh }; })()`);
    check('CTF Retry Same Map: same type, seed, arena and objectives, score reset; New Map: same type, new seed and arena', r.same.type === 'ctf' && r.same.seed === 99 && r.same.geo && r.same.obj && r.same.score === 0 && r.fresh.type === 'ctf' && r.fresh.seed !== 99 && r.fresh.geo, JSON.stringify(r));
    // Win: three captures.
    r = await g.ev(`(() => { go('station', 99, 'ctf'); godMode(); const c = ff.ctf; for (let k = 0; k < 3 && !ff.result; k++) { calm(); toPoint(c.flags.enemy); tick(2); toPoint(c.playerBase); tick(2); } return endInfo(); })()`);
    const classicVersion = await g.ev("FF.arenaVersion('station')");
    check('CTF win: three captures end the round "Flags taken" with the score and the seed', r.result === 'won' && r.reason === 'captures' && r.heading === 'Flags taken' && r.lines.some(l => /Captures 3–0 · Time \d+:\d\d/.test(l)) && r.lines.some(l => l.includes(`Capture the Flag · Seed 99 · Map v${classicVersion}`)), JSON.stringify(r));
    // Time: ahead wins, level loses; death loses.
    r = await g.ev(`(() => { const out = {}; go('cyber', 7, 'ctf'); godMode(); ff.ctf.score.player = 1; ff.time = FF.RULES.ctf.TIME_MS + FF.INTRO_MS - 5; tick(2); out.ahead = endInfo();
      go('cyber', 7, 'ctf'); godMode(); ff.time = FF.RULES.ctf.TIME_MS + FF.INTRO_MS - 5; tick(2); out.level = endInfo();
      go('cyber', 7, 'ctf'); player.invulnTimer = 0; damagePlayer(1e6); tick(2); out.dead = endInfo(); return out; })()`);
    check('CTF time and death: ahead at time wins; level at time loses ("Time up"); going down loses ("Downed")', r.ahead.result === 'won' && r.ahead.reason === 'time' && r.level.result === 'lost' && r.level.heading === 'Time up' && r.dead.result === 'lost' && r.dead.heading === 'Downed' && r.dead.lines.some(l => /Downed on CyberCity/.test(l)), JSON.stringify({ ahead: r.ahead.heading, level: r.level.heading, dead: r.dead.heading }));
    // Pause: the round clock and the flags stand still; Resume carries on.
    await g.ev(`go('jungle', 3, 'ctf'); godMode(); 1`);
    await g.page.keyboard.press('Escape'); await wait(100);
    const p0 = await g.ev(`({ gs: gameState, t: ff.time })`); await wait(700);
    const p1 = await g.ev(`({ gs: gameState, t: ff.time, label: menuRows[1]?.name.textContent })`);
    await g.page.keyboard.press('Escape'); await wait(300);
    const p2 = await g.ev(`({ gs: gameState, t: ff.time })`);
    check('CTF pause: Escape pauses (Retry same map offered); the round clock stops; Escape resumes it', p0.gs === 'menu' && p1.t === p0.t && p1.label === 'Retry same map' && p2.gs === 'play' && p2.t > p1.t, JSON.stringify({ p0, p1, p2 }));
    // ---- Infiltrate and Destroy.
    r = await g.ev(`(() => { go('desert', 99, 'infiltrate'); tick(60 * 4); syncStoryHud(); const inf = ff.inf;
      return { type: ff.type, targets: inf.targets.map(t => [t.x, t.y]), spacing: inf.targets.every((t, i) => !i || Math.abs(t.x - inf.targets[i - 1].x) >= 300), extract: [inf.extract.x, inf.extract.y],
        guards: enemies.filter(e => e.ffRole === 'guard').map(e => Math.abs(e.x + e.width / 2 - e.ffPost.x)), hud: hud() }; })()`);
    check('Infiltrate setup: three terminals spaced apart and an extraction point; guards at their posts; HUD shows the next target and "extraction locked"', r.type === 'infiltrate' && r.targets.length === 3 && r.spacing && r.guards.length >= 2 && r.guards.every(d => d < 80) && r.hud.label === 'Infiltrate and Destroy' && /Target 1 of 3/.test(r.hud.title) && /extraction locked/.test(r.hud.meta) && r.hud.tag === 'TARGET 1/3', JSON.stringify(r));
    // Use only works at the next terminal; a hit or leaving interrupts and loses the progress.
    r = await g.ev(`(() => { godMode(); calm(); const inf = ff.inf, R = FF.RULES.infiltrate, out = {};
      toPoint(inf.targets[1]); tick(1); pressedKeys.add('Enter'); tick(1); out.wrong = inf.disabling;
      toPoint(inf.targets[0]); tick(1); syncStoryHud(); out.prompt = hud();
      pressedKeys.add('Enter'); tick(1); out.started = inf.disabling; tick(Math.round(R.DISABLE_MS / 2 / STEP_MS)); out.half = Math.round(inf.progress / R.DISABLE_MS * 100); syncStoryHud(); out.mid = hud();
      player.invulnTimer = 0; damagePlayer(5); godMode(); out.hit = { disabling: inf.disabling, progress: inf.progress, interrupts: inf.interrupts, status: statusBox.textContent };
      pressedKeys.add('Enter'); tick(1); tick(30); toPoint({ x: inf.targets[0].x + 200, y: inf.targets[0].y }); tick(1); out.left = { disabling: inf.disabling, progress: inf.progress, interrupts: inf.interrupts };
      return out; })()`);
    check('Infiltrate disable: Use at a later terminal does nothing; at the next one the Use prompt shows and starts a disable with a progress bar', !r.wrong && r.prompt.use && /Disable terminal/.test(r.prompt.meta) && r.started && r.half >= 45 && r.half <= 55 && /Disabling \d+%/.test(r.mid.meta), JSON.stringify(r));
    check('Infiltrate interrupt: a hit stops the disable and its progress is lost; walking away does the same', !r.hit.disabling && r.hit.progress === 0 && r.hit.interrupts === 1 && /interrupted/.test(r.hit.status) && !r.left.disabling && r.left.progress === 0 && r.left.interrupts === 2, JSON.stringify(r));
    // All three in order, extraction locked until then, then extraction wins.
    r = await g.ev(`(() => { godMode(); const inf = ff.inf, R = FF.RULES.infiltrate, out = { steps: [] };
      toPoint(inf.extract); calm(); tick(2); out.early = ff.result;
      for (let i = 0; i < 3; i++) { calm(); toPoint(inf.targets[i]); tick(1); pressedKeys.add('Enter'); tick(1); tick(Math.ceil(R.DISABLE_MS / STEP_MS) + 2); out.steps.push([inf.index, inf.targets[i].done]); }
      syncStoryHud(); out.hud = hud(); out.alarm = inf.alarm; calm(); toPoint(inf.extract); tick(2); return { ...out, ...endInfo() }; })()`);
    check('Infiltrate win: extraction stays locked until all three terminals are down in order; then the HUD says "Extraction open" and reaching it wins ("Extracted")', r.early === null && r.steps.map(s => s.join(':')).join() === '1:true,2:true,3:true' && r.alarm && /Extraction open/.test(r.hud.title) && r.hud.tag === 'EXTRACT' && r.result === 'won' && r.heading === 'Extracted' && r.lines.some(l => /Targets 3\/3 · Time \d+:\d\d · Interruptions 2/.test(l)), JSON.stringify(r));
    // Guards: hold posts; come for a player close by; after a disable its guards hunt.
    r = await g.ev(`(() => { go('desert', 99, 'infiltrate'); godMode(); tick(60 * 3); const inf = ff.inf; const gs = () => enemies.filter(e => e.ffRole === 'guard');
      const t0 = gs().filter(e => e.ffTarget === 0); toPoint(inf.targets[0]); tick(20); const engaged = t0.filter(e => enemies.includes(e) && !e.ffGoal).length;
      toPoint({ x: inf.targets[0].x + (inf.targets[0].x > inf.extract.x ? 1600 : -1600), y: inf.targets[0].y }); tick(20); const holding = gs().filter(e => e.ffTarget === 0 && e.ffGoal).length;
      return { n: t0.length, engaged, holding }; })()`);
    check('Infiltrate guards: a terminal\'s guards leave their posts for a player close by and return to them when the player is far away', r.n >= 1 && r.engaged === r.n && r.holding >= 1, JSON.stringify(r));
    r = await g.ev(`(() => { go('desert', 99, 'infiltrate'); godMode(); tick(60 * 2); const inf = ff.inf, Rr = FF.RULES.infiltrate, out = {};
      const g0 = enemies.filter(e => e.ffRole === 'guard' && e.ffTarget === 0);
      toPoint(inf.targets[0]); tick(1); pressedKeys.add('Enter'); tick(1); for (let i = 0; i < 400 && !inf.targets[0].done; i++) { player.health = 100; tick(1); if (!inf.disabling) { toPoint(inf.targets[0]); pressedKeys.add('Enter'); } }
      out.rotated = g0.filter(e => enemies.includes(e)).map(e => ({ target: e.ffTarget, atNext: inf.targets[1].posts.includes(e.ffPost) || e.ffPost === inf.targets[1] }));
      for (const i of [1, 2]) { inf.targets[i].done = true; } inf.index = 3; inf.alarm = true; ffRotateGuards();
      out.alarm = enemies.filter(e => e.ffRole === 'guard').map(e => ff.extractPosts.includes(e.ffPost) || e.ffPost === inf.extract);
      return out; })()`);
    check('Infiltrate rotation: a disabled terminal\'s guards rotate to the next active terminal\'s posts; after the alarm every guard rotates to the extraction approaches', (r.rotated.length === 0 || r.rotated.every(x => x.target === 1 && x.atNext)) && r.alarm.length > 0 && r.alarm.every(Boolean), JSON.stringify(r));
    // Losses: time and death; Retry Same Map keeps the type and seed.
    r = await g.ev(`(() => { const out = {}; go('station', 12, 'infiltrate'); godMode(); ff.time = FF.RULES.infiltrate.TIME_MS + FF.INTRO_MS - 5; tick(2); out.time = endInfo();
      retrySameMap(); syncMenu(); out.retry = { type: ff.type, seed: ff.seed, index: ff.inf.index, result: ff.result }; ff.timer = 0; tick(2); player.invulnTimer = 0; damagePlayer(1e6); tick(2); out.dead = endInfo(); return out; })()`);
    check('Infiltrate losses: the clock running out ends it "Window closed"; going down "Mission failed"; Retry Same Map restarts the same type and seed from target 1', r.time.result === 'lost' && r.time.heading === 'Window closed' && r.retry.type === 'infiltrate' && r.retry.seed === 12 && r.retry.index === 0 && r.retry.result === null && r.dead.result === 'lost' && r.dead.heading === 'Mission failed', JSON.stringify({ time: r.time.heading, retry: r.retry, dead: r.dead.heading }));
    // Records: per type and destination, apart from Survival's and from the campaign save.
    r = await g.ev(`({ same: JSON.stringify(activeProfile?.campaign) === ${JSON.stringify(saved)}, bests: activeProfile.firefight })`);
    const b = r.bests;
    check('FIREFIGHT records by type: Capture the Flag and Infiltrate and Destroy keep their own records per destination (wins, runs, best, fastest), Survival\'s are untouched, and the campaign save is byte-identical', r.same && b.types.ctf.station.wins === 1 && b.types.ctf.station.runs >= 2 && b.types.ctf.station.bestCaptures === 3 && b.types.ctf.cyber.wins === 1 && b.types.infiltrate.desert.wins === 1 && b.types.infiltrate.desert.bestTargets === 3 && b.types.infiltrate.station.wins === 0 && !Object.keys(b.stages).length, JSON.stringify(b));
    // Stalemates: a player holed up behind the start bay's cover against an all-ranged roster (the Ruins) still has the round end.
    await g.page.waitForFunction(() => window.__ev(`Boolean(expansionArt['jungle-dark-elf']) || (warmExpansionArt('desert'), false)`), null, { timeout: 20000 }).catch(() => {});
    r = await g.ev(`(() => { const out = {}; for (const type of ['survival', 'infiltrate', 'ctf']) { go('desert', 7, type); window.__frozen = true; let t = 0; for (; t < 60 * 60 * 7 && !ff.result; t++) updateGame(STEP_MS); window.__frozen = false; out[type] = { result: ff.result, reason: ff.reason, clock: Math.round(ff.time / 1000) }; } return out; })()`);
    check('FIREFIGHT stalemates: with the player idle behind cover against the Ruins\' ranged roster, every type still ends (Survival: downed; Infiltrate: downed or the clock; CTF: raider captures, the clock or downed) — no round left unfinishable', r.survival.result === 'lost' && r.survival.reason === 'downed' && r.infiltrate.result === 'lost' && r.ctf.result === 'lost', JSON.stringify(r));
    check('FIREFIGHT modes: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Every mode on phones, by touch: setup → run → HUD in view → (a terminal by the Use button) → results → Retry same map.
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['landscape 844×390', { width: 844, height: 390 }]]) {
      const m = await page({ films: false, device: 'Pixel 5', viewport });
      await m.ev(H);
      await m.ev(`campaign = { unlocked: STAGES.map(s => s.id), cleared: STAGES.map(s => s.id), entry: null }; saveCampaign(campaign); syncMenu(); 1`);
      const res = [];
      for (const [type, name] of [['survival', 'Survival Waves'], ['ctf', 'Capture the Flag'], ['infiltrate', 'Infiltrate and Destroy']]) {
        await m.ev(`gameState = 'start'; startMenuSelection = 1; syncMenu(true); 1`); await wait(150);
        await m.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT' }).tap(); await wait(250);
        { const t = m.page.locator('.menu-layer .menu-tab', { hasText: 'Game type' }); if (await t.isVisible()) { await t.tap(); await wait(120); } }
        const row = m.page.locator('.ff-type', { hasText: name });
        await reveal(m, row); await row.tap(); await wait(100);
        await m.page.locator('.ff-start').tap();
        await m.page.waitForFunction(() => window.__ev('gameState') === 'play', null, { timeout: 10000 }).catch(() => {});
        await m.ev(`ff.timer = 0; godMode(); tick(2); 1`); await wait(200);
        const inView = await m.page.evaluate(() => { const r = document.querySelector('.story-objective')?.getBoundingClientRect(); return Boolean(r && r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5); });
        const h = await m.ev(`hud()`);
        let used = null;
        if (type === 'infiltrate') {
          await m.ev(`calm(); toPoint(ff.inf.targets[0]); tick(1); syncStoryHud(); 1`); await wait(150);
          const btn = m.page.locator('#interact-btn');
          const shown = await btn.isVisible();
          if (shown) { await btn.tap(); await wait(120); }
          used = await m.ev(`({ shown: ${shown}, disabling: ff.inf.disabling })`);
        }
        // Lose (down) and retry from the results by touch.
        await m.ev(`player.invulnTimer = 0; damagePlayer(1e6); tick(2); syncMenu(); 1`); await wait(450);
        await m.page.locator('.menu-layer .menu-row', { hasText: 'Retry same map' }).tap(); await wait(250);
        const after = await m.ev(`({ gs: gameState, type: ff.type })`);
        res.push({ type, mode: await m.ev(`playMode`), runType: after.type, gs: after.gs, inView, label: h.label, used });
        await m.ev(`handleMenuInput({ key: 'Escape' }); syncMenu(); 1`); await wait(100);
        await m.page.locator('.menu-layer .menu-row', { hasText: 'FIREFIGHT setup' }).tap(); await wait(200);
        await m.page.locator('.ff-back').tap(); await wait(150);
      }
      check(`FIREFIGHT modes phone ${label}: all three types start from the setup screen by touch, show their own HUD inside the screen, and Retry same map keeps the type; the terminal is disabled with the on-screen Use button`,
        res.every(x => x.runType === x.type && x.gs === 'play' && x.inView) && res[0].label === 'FIREFIGHT' && res[1].label === 'Capture the Flag' && res[2].label === 'Infiltrate and Destroy' && res[2].used?.shown && res[2].used?.disabling, JSON.stringify(res));
      check(`FIREFIGHT modes phone ${label}: no console errors`, !m.errors.length, m.errors.join(' | '));
      await m.close();
    }
  },

  // ----------------------------------------------------------- FIREFIGHT
  async firefight() {
    const FH = `
      // A forced run (the loop frozen meanwhile): the player can't die; each living opponent is struck down after a short while.
      window.ffRun = (maxSec = 400, lose = false) => { window.__frozen = true; const types = new Set(); for (let t = 0; t < 60 * maxSec && ff && !ff.result && gameState === 'play'; t++) { if (!lose) { player.health = 100; player.invulnTimer = 1e9; } updateGame(STEP_MS);
        for (const e of enemies) if (e.firefight != null) { types.add(e.type); e.__t = (e.__t || 0) + 1; if (!lose && e.__t > 90) damageEnemy(e, 99, 'rifle', 1); } } window.__frozen = false; syncMenu(); return [...types]; };
      window.geo = () => JSON.stringify([layout.solids.map(o => [o.type, o.x, o.y, o.width, o.height]), layout.ladders.map(l => [l.x, l.top, l.bottom]), layout.arena.mission.lanes]);
      1`;
    // Unlock gates, through the Star Map's own buttons: unlocked is not enough, only a campaign clear opens a destination.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS); await g.ev(FH);
      const before = await g.ev(`campaign = { unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle', 'cyber'], entry: null }; saveCampaign(campaign); openStarMap(); syncMenu(true); JSON.stringify(activeProfile?.campaign)`);
      const gate = [];
      for (const [i, id] of ['station', 'jungle', 'cyber', 'desert'].entries()) {
        await g.page.locator('.waypoint').nth(i).click(); await wait(80);
        const btn = g.page.locator('.map-actions .action-firefight');
        const state = { id, tag: await btn.evaluate(b => b.tagName), disabled: await btn.getAttribute('aria-disabled'), text: (await btn.textContent()).trim() };
        // A locked button stays focusable (its reason is read out); activating it must do nothing.
        await btn.click({ force: state.disabled === 'true' }); await wait(200);
        state.after = await g.ev(`gameState + ':' + playMode`);
        if (state.after.startsWith('play')) { state.arena = await g.ev(`({ w: worldWidth, story: !!story, film: !!window.commandoFilm.open(), lanes: layout.encounters.length, kit: player.weapon, gold: player.gold })`); await g.ev(`openStarMap(); syncMenu(true); 1`); await wait(80); }
        gate.push(state);
      }
      const open = gate.filter(x => x.after.startsWith('play:firefight'));
      check('FIREFIGHT gates: a native button on the Star Map; Station, Jungle and CyberCity (cleared) open; the Ruins (unlocked, unbeaten) stays locked and does nothing', gate.every(x => x.tag === 'BUTTON') && open.length === 3 && gate[3].disabled === 'true' && /Locked · clear/.test(gate[3].text) && gate[3].after.startsWith('map:'), JSON.stringify(gate));
      check('FIREFIGHT entry: no story, film or objectives; the destination\'s own kit', open.every(x => !x.arena.story && !x.arena.film && x.arena.lanes >= 3), JSON.stringify(open.map(x => x.arena)));
      const gate0 = await g.ev(`(() => { campaign = { unlocked: ['station'], cleared: [], entry: null }; startFirefight('station'); return gameState; })()`);
      check('FIREFIGHT gates: with nothing cleared, even Station stays locked', gate0 !== 'play', gate0);
      // A full won run, then a lost one: campaign storage untouched, bests under their own key.
      await g.ev(`campaign = { unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle', 'cyber', 'desert'], entry: { stage: 'desert', seed: 5, loadout: defaultLoadout(), elapsed: 0, checkpoint: null } }; saveCampaign(campaign); 1`);
      const saved = await g.ev(`JSON.stringify(activeProfile?.campaign)`);
      let r = await g.ev(`(() => { startFirefight('cyber', 777); const types = ffRun(); return { types, result: ff.result, cleared: ff.cleared, time: ff.time, end: endKind, opts: endOptions.map(o => o[0]), heading: document.querySelector('#menu-heading')?.textContent, lines: [...document.querySelectorAll('.menu-layer p')].map(p => p.textContent), spawned: ff.spawned, total: ff.waves.reduce((n, w) => n + w.list.length, 0) }; })()`);
      const classicVersion = await g.ev("FF.arenaVersion('cyber')");
      check('FIREFIGHT won: all five waves clear; the results show waves, time and seed with Retry Same Map, New Map and Return to Star Map', r.result === 'won' && r.cleared === 5 && r.heading === 'Arena held' && r.opts.join('|') === 'Retry same map|New map|Return to Star Map' && r.lines.some(l => /Waves cleared 5\/5 · Time \d+:\d\d/.test(l)) && r.lines.some(l => l.includes(`Seed 777 · Map v${classicVersion}`)) && r.spawned === r.total, JSON.stringify(r));
      check('FIREFIGHT roster (CyberCity): only thugs and police', r.types.length && r.types.every(t => ['cybercity-thug', 'cybercity-police'].includes(t)), r.types.join());
      r = await g.ev(`(() => { startFirefight('station', 31337); ffRun(20); const wave = ff.wave; player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); syncMenu(); return { wave, result: ff.result, cleared: ff.cleared, end: endKind, heading: document.querySelector('#menu-heading')?.textContent, lines: [...document.querySelectorAll('.menu-layer p')].map(p => p.textContent) }; })()`);
      check('FIREFIGHT lost: death ends the run with Overrun, the waves cleared and the time', r.result === 'lost' && r.end === 'firefight' && r.heading === 'Overrun' && r.cleared === r.wave && r.lines.some(l => /Overrun on wave \d/.test(l)) && r.lines.some(l => new RegExp(`Waves cleared ${r.wave}/5`).test(l)), JSON.stringify(r));
      r = await g.ev(`({ same: JSON.stringify(activeProfile?.campaign) === ${JSON.stringify(saved)}, cleared: campaign.cleared.join(), entry: campaign.entry && campaign.entry.stage, bests: activeProfile.firefight })`);
      check('FIREFIGHT storage: the campaign save is byte-identical after a won and a lost run; bests are kept under their own key', r.same && r.entry === 'desert' && r.bests.stages.cyber.wins === 1 && r.bests.stages.station.runs === 1 && r.bests.stages.station.wins === 0, JSON.stringify(r));
      check('FIREFIGHT gate storage: the Star Map visits left the save as it was', before === (await g.ev(`JSON.stringify({ unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle', 'cyber'], entry: null })`)) || /"cleared":\["station","jungle","cyber"\]/.test(before), before);
      // Retry Same Map and New Map from the results screen.
      r = await g.ev(`(() => { startFirefight('jungle', 4242); const g1 = geo(), s1 = JSON.stringify(ff.waves); ffRun(20); player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS);
        endSelection = 0; playerDownAt = -Infinity; handleMenuInput({ key: 'Enter' }); const same = { seed: ff.seed, geo: geo() === g1, sched: JSON.stringify(ff.waves) === s1, wave: ff.wave, kit: player.weapon, hp: player.health };
        player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); endSelection = 1; playerDownAt = -Infinity; handleMenuInput({ key: 'Enter' });
        return { same, fresh: { seed: ff.seed, geo: geo() !== g1, gs: gameState } }; })()`);
      check('FIREFIGHT Retry Same Map: same seed, same geometry and scheduled roster, a fresh kit from wave 1', r.same.seed === 4242 && r.same.geo && r.same.sched && r.same.wave === 0 && r.same.hp === 100, JSON.stringify(r.same));
      check('FIREFIGHT New Map: a new seed and a different arena', r.fresh.seed !== 4242 && r.fresh.geo && r.fresh.gs === 'play', JSON.stringify(r.fresh));
      // Seeds: representative and edge.
      r = await g.ev(`(() => { const out = []; for (const [id, seed] of [['station', 0], ['jungle', 1], ['cyber', 0x7fffffff], ['desert', 0x80000000], ['station', 0xffffffff], ['jungle', 123456789]]) { startFirefight(id, seed); out.push([id, ff.seed, ff.fallback, gameState, layout.encounters.length]); } return out; })()`);
      check('FIREFIGHT seeds (0, 1, 2^31−1, 2^31, 2^32−1, …): each starts on its own seed\'s arena', r.every(([id, seed, fb, gs, lanes], i) => gs === 'play' && !fb && lanes >= 3 && seed === [0, 1, 0x7fffffff, 0x80000000, 0xffffffff, 123456789][i]), JSON.stringify(r));
      // Pause and hidden: the clock, the wave and the enemies stand still.
      r = await g.ev(`(() => { startFirefight('station', 99); window.__frozen = false; return 1; })()`);
      await wait(4500);
      const a = await g.ev(`({ t: ff.time, phase: ff.phase, n: enemies.length, x: enemies.map(e => Math.round(e.x)).join() })`);
      await g.page.keyboard.press('Escape'); await wait(150);
      const p1 = await g.ev(`({ gs: gameState, t: ff.time, x: enemies.map(e => Math.round(e.x)).join() })`);
      await wait(1500);
      const p2 = await g.ev(`({ gs: gameState, t: ff.time, x: enemies.map(e => Math.round(e.x)).join(), retry: [...document.querySelectorAll('.menu-layer .menu-row')].map(b => b.textContent.trim()) })`);
      await g.page.keyboard.press('Enter'); await wait(800);
      const p3 = await g.ev(`({ gs: gameState, t: ff.time })`);
      await g.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
      await wait(150);
      const h1 = await g.ev(`({ gs: gameState, t: ff.time })`);
      await wait(1200);
      const h2 = await g.ev(`({ gs: gameState, t: ff.time })`);
      await g.page.evaluate(() => { delete document.hidden; });
      check('FIREFIGHT pause: Escape pauses (Retry Same Map offered); the run clock and enemies stand still; Resume carries on', a.t > 1000 && p1.gs === 'menu' && p1.t === p2.t && p1.x === p2.x && p2.retry.some(t => /Retry same map/.test(t)) && p3.gs === 'play' && p3.t > p2.t, JSON.stringify({ a, p1, p2, p3 }));
      check('FIREFIGHT hidden: a hidden tab pauses the run and its clock', h1.gs === 'menu' && h1.t === h2.t, JSON.stringify({ h1, h2 }));
      await g.ev(`window.__frozen = true; 1`);
      // Spawn failure: every lane blocked → each opponent is retried, then given up, and the wave still ends; a despawned opponent is never waited for.
      r = await g.ev(`(() => { startFirefight('station', 5150); const blockers = [...formationPoints(layout.encounters, 64), ...formationPoints(layout.encounters, 88)].map(l => ({ type: 'probe', role: 'cover', x: l.x - 20, y: l.y - 60, width: 80, height: 60 }));
        ff.timer = 0; updateGame(STEP_MS); obstacles = [...obstacles, ...blockers]; const n0 = ff.pending.length; let t = 0; for (; t < 60 * 400 && ff.wave === 0; t++) { player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); obstacles = obstacles.includes(blockers[0]) ? obstacles : [...obstacles, ...blockers]; }
        return { n0, dropped: ff.dropped, wave: ff.wave, phase: ff.phase, sec: Math.round(t / 60), spawned: ff.spawned }; })()`);
      check('FIREFIGHT spawn failure: with every lane blocked, each opponent is retried for 15 s, then given up; the wave ends instead of waiting forever', r.wave === 1 && r.dropped === r.n0 && r.spawned === 0 && r.sec < 60 * 3 && r.sec > 14, JSON.stringify(r));
      r = await g.ev(`(() => { startFirefight('station', 6160); ff.timer = 0; let t = 0; for (; t < 60 * 60 && !enemies.some(e => e.firefight != null); t++) { player.invulnTimer = 1e9; updateGame(STEP_MS); }
        ff.pending = []; const gone = enemies.filter(e => e.firefight != null).length; enemies = enemies.filter(e => e.firefight == null); for (let i = 0; i < 30; i++) updateGame(STEP_MS); return { gone, wave: ff.wave, phase: ff.phase }; })()`);
      check('FIREFIGHT despawn: an opponent removed without a kill is not waited for; the wave ends', r.gone > 0 && r.wave === 1 && r.phase === 'intermission', JSON.stringify(r));
      r = await g.ev(`(() => { startFirefight('jungle', 8080); ff.timer = 0; let t = 0; for (; t < 60 * 30 && !enemies.some(e => e.firefight != null); t++) { player.invulnTimer = 1e9; updateGame(STEP_MS); }
        const e = enemies.find(e => e.firefight != null); const far = player.x < worldWidth / 2 ? worldWidth - 80 : 40; e.ffHidden = 0; const p0 = ff.pending.length; for (let i = 0; i < 60 * 21; i++) { player.invulnTimer = 1e9; player.health = 100; e.x = far; e.y = 528 - e.height; updateGame(STEP_MS); if (!enemies.includes(e)) break; }
        return { gone: !enemies.includes(e), requeued: ff.requeued, pending: ff.pending.length >= p0 - 3 }; })()`);
      check('FIREFIGHT stuck opponent: one out of sight that gives up its slot (off route, or 20 s unseen) goes back to the queue, not lost', r.gone && r.requeued >= 1, JSON.stringify(r));
      // Every stage's run stays on its registry entry; alive cap respected.
      const registry = await g.ev(`STORY.ENEMIES`);
      r = await g.ev(`(() => { const out = {}; for (const id of ['station', 'jungle', 'cyber', 'desert']) { startFirefight(id, 2024); let peak = 0; const types = new Set(); for (let t = 0; t < 60 * 300 && !ff.result; t++) { player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); peak = Math.max(peak, enemies.filter(e => e.firefight != null).length); for (const e of enemies) if (e.firefight != null) { types.add(e.type); e.__t = (e.__t || 0) + 1; if (e.__t > 150) damageEnemy(e, 99, 'rifle', 1); } }
        out[id] = { types: [...types], peak, untagged: enemies.filter(e => e.firefight == null).length, result: ff.result, cap: FF.ALIVE_CAP[SETTINGS.difficulty] }; } return out; })()`);
      check('FIREFIGHT roster scope: every stage spawns only its registry families, never above the alive cap, with nothing outside the director', Object.entries(r).every(([id, v]) => v.types.length && v.types.every(t => registry[id].includes(t)) && v.peak <= v.cap && v.untagged === 0 && v.result === 'won'), JSON.stringify(r));
      check('FIREFIGHT: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Missing assets: the jungle's enemy sheets and the environment atlases — the run still plays and ends, with nobody from another stage.
    {
      const g = await page({ films: false, block: ['**/expansion-enemies/*.webp', '**/assets/environments/**'] });
      await g.ev(HELPERS); await g.ev(FH);
      await g.ev(`warmExpansionArt('jungle'); 1`);
      await g.page.waitForFunction(() => window.__ev(`!!expansionFailed['jungle-dinosaur'] && !!expansionFailed['jungle-dark-elf']`), null, { timeout: 15000 }).catch(() => {});
      const r = await g.ev(`(() => { campaign = { unlocked: ['station', 'jungle'], cleared: ['station', 'jungle'], entry: null }; startFirefight('jungle', 11); const types = ffRun(120); renderView(); return { types, result: ff.result, dropped: ff.dropped, gs: gameState }; })()`);
      check('FIREFIGHT missing assets: without the jungle\'s sheets every wave shrinks safely to nothing and the run ends (no Station enemies); the arena draws without its atlas', r.result === 'won' && !r.types.length && r.dropped > 0, JSON.stringify(r));
      check('FIREFIGHT missing assets: no script errors', !g.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // Mobile navigation: portrait and landscape, by touch through the Star Map to a run and back from the results.
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['landscape 844×390', { width: 844, height: 390 }]]) {
      const g = await page({ films: false, device: 'Pixel 5', viewport });
      await g.ev(HELPERS); await g.ev(FH);
      await g.ev(`campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: null }; saveCampaign(campaign); openStarMap(); syncMenu(true); 1`);
      await g.page.locator('.waypoint').nth(0).tap(); await wait(80);
      const btn = g.page.locator('.map-actions .action-firefight');
      await reveal(g, btn);
      const box = await btn.boundingBox();
      await btn.tap(); await wait(300);
      const s1 = await g.ev(`({ gs: gameState, mode: playMode, hud: !document.getElementById('story-hud').hidden || null })`);
      // (Past the results screen's 280 ms arming window, whenever the run ended.)
      await g.ev(`ffRun(400); 1`); await wait(450);
      const back = g.page.locator('.menu-layer .menu-row', { hasText: 'Return to Star Map' });
      await back.tap(); await wait(200);
      const s2 = await g.ev(`gameState`);
      check(`FIREFIGHT touch ${label}: tap the waypoint and FIREFIGHT (a ${Math.round(box?.height || 0)}px target), play a run, tap Return to Star Map`, s1.gs === 'play' && s1.mode === 'firefight' && box && box.height >= 44 && s2 === 'map', JSON.stringify({ s1, s2, box }));
      check(`FIREFIGHT touch ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // From the usual subpath, the three modes from real clicks: Campaign Continue, Quickplay and FIREFIGHT.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS);
      await g.ev(`campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: null }; saveCampaign(campaign); openStarMap(); syncMenu(true); 1`);
      const modes = {};
      for (const [name, sel] of [['campaign', '.action-campaign'], ['quickplay', '.action-quickplay'], ['firefight', '.action-firefight']]) {
        await g.page.locator('.waypoint').nth(0).click(); await wait(60);
        await g.page.locator(`.map-actions ${sel}`).click(); await wait(400);
        await g.ev(`if (scene) closeScene(true); 1`);
        modes[name] = await g.ev(`gameState + ':' + playMode`);
        await g.ev(`openStarMap(); syncMenu(true); 1`); await wait(60);
      }
      const urls = g.requests.filter(u => u.startsWith(ORIGIN) && !u.startsWith(ORIGIN + BASE));
      check(`subpath ${BASE}: Campaign, Quickplay and FIREFIGHT all start from the Star Map, every request under the mount`, modes.campaign === 'play:campaign' && modes.quickplay === 'play:quickplay' && modes.firefight === 'play:firefight' && !urls.length && g.requests.some(u => u.includes(BASE + 'firefight.js')), JSON.stringify({ modes, urls: urls.slice(0, 3) }));
      check('subpath: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------------------ story spot checks
  async story() {
    const g = await page({ films: false });
    await g.ev(HELPERS);
    const run = id => g.ev(`(() => { campaign.unlocked = ['station','jungle','cyber','desert']; startStage('campaign', '${id}', 2024, defaultLoadout()); if (scene) closeScene(true); window.__frozen = true; return drive(); })()`);
    const st = await run('station');
    check('station: countdown runs down during the escape', st.timers.length >= 2 && st.timers[0] > st.timers.at(-1) && st.timers[0] <= 75000, JSON.stringify(st.timers));
    check('station: extraction clears the stage', st.state === 'gameover' && st.end === 'cleared', JSON.stringify(st));
    const cy = await run('cyber');
    check('cyber: gate terminal, then the launch scene, then cleared', cy.steps.includes('terminal') && cy.scenes.includes('escape') && cy.end === 'cleared', JSON.stringify(cy));
    const de = await run('desert');
    check('desert: archive scene, uplink hold, ending', de.scenes.includes('archive') && de.steps.includes('uplink') && de.end === 'complete', JSON.stringify(de));
    check('desert ending: Credits offered', (await g.ev(`endOptions.map(o => o[0]).join('|')`)).startsWith('Credits'));
    const ju = await run('jungle');
    check('jungle: relay, upload hold, cleared', ju.steps.includes('upload') && ju.end === 'cleared', JSON.stringify(ju));
    // Generated layouts and anchors at edge seeds, as the game builds them.
    const seeds = [0, 1, 0x7fffffff, 0x80000000, 0xffffffff];
    const res = await g.ev(`(() => { const out = []; for (const id of ['station','jungle','cyber','desert']) for (const seed of ${JSON.stringify(seeds)}) {
      startStage('campaign', id, seed, defaultLoadout()); if (scene) closeScene(true);
      const ok = layout.report.ok && storyPlan.ok && Object.keys(story.data.anchors).every(a => storyPlan.anchors[a]) && player.x >= 0 && !obstacles.some(o => rectIntersect(player, o));
      if (!ok) out.push(id + ':' + seed); } return out; })()`);
    check(`layouts: every stage at seeds ${seeds.join(', ')} builds with all anchors and a clear spawn`, !res.length, res.join());
    check('story: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ------------------------------------------------------ Armory and grenades
  async armory() {
    const g = await page({ films: false });
    await g.ev(`campaign.unlocked = ['station']; startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.gold = 400; player.grenades = 2; handleMenuInput({ key: 'p' }); 1`); await wait(1000);
    const idx = await g.ev(`SHOP_ITEMS.findIndex(i => i.type === 'grenade')`);
    for (let i = 0; i < 3; i++) await g.ev(`menuSelection = ${idx}; handleMenuInput({ key: 'Enter' }); 1`);
    const s = await g.ev(`({ n: player.grenades, gold: player.gold, value: (syncMenu(), menuRows[${idx}].value.textContent) })`);
    check('Armory: grenades refill one per purchase and stop at 4', s.n === 4 && s.gold === 400 - 2 * 28 && s.value === 'Full', JSON.stringify(s));
    await g.ev(`handleMenuInput({ key: 'Escape' }); window.__frozen = true; 1`);
    const blast = await g.ev(`(() => { enemies = []; for (let i = 0; i < 6 && !enemies.some(e => e.type === 'zombie'); i++) spawnEnemy(); const e = enemies.find(x => x.type === 'zombie'); enemies = [e];
      obstacles = obstacles.filter(o => o.role !== 'cover'); e.x = player.x + 120; e.y = 528 - e.height; e.health = 100; player.y = 528 - player.height; player.facing = 1; player.grenades = 1;
      pressedKeys.add('g'); updateGame(STEP_MS); const thrown = grenades.length;
      // Step the fuse down; just before it ends, stand the enemy 30 units from the grenade.
      for (let i = 0; i < 200 && grenades.length; i++) { if (grenades[0].fuse < 120 && !e.placed) { e.x = grenades[0].x + 30; e.y = 528 - e.height; e.placed = true; } updateGame(STEP_MS); }
      return { thrown, left: player.grenades, damage: +(100 - e.health).toFixed(2), log: window.commandoGrenade.log.at(-1) }; })()`);
    check('grenade: one press throws one, stock 1 → 0', blast.thrown === 1 && blast.left === 0);
    check('grenade: the blast damages an enemy in range', blast.damage > 0 && blast.damage <= 7, JSON.stringify(blast));
    const empty = await g.ev(`(() => { pressedKeys.add('g'); updateGame(STEP_MS); return { n: grenades.length, stock: player.grenades }; })()`);
    check('grenade: zero stock throws nothing', empty.n === 0 && empty.stock === 0);
    await g.close();
  },

  async awardExpansion() {
    const g = await page({ films: false });
    const p = g.page;
    const click = name => p.getByRole('button', { name, exact: true }).click();
    const progress = await g.ev(`(() => {
      window.__frozen = true;
      campaign.cleared = ['station'];
      startFirefight('station', 18, 'survival');
      const target = () => ({ type: 'zombie', x: player.x + 90, y: player.y, width: 32, height: 32,
        health: 1, maxHealth: 3, speed: 0, dir: 1, onGround: true, animTime: 0 });
      const first = target(), second = target(), third = target();
      enemies = [first, second, third];
      const shot = {};
      damageEnemy(first, 99, 'eclipse', 1, shot);
      damageEnemy(second, 99, 'eclipse', 1, shot);
      damageEnemy(second, 99, 'eclipse', 1, shot);
      damageEnemy(third, 99, 'support', 1, { support: 'turret' });
      player.weapon = 'pistol';
      player.shield = 'ballistic';
      player.equipment.ballistic = 44;
      shieldRaised = true;
      player.facing = 1;
      player.health = 7;
      const incoming = absorbWithShield(10, { x: player.x + 100, kind: 'shot' });
      ff.deployedGear.add('turret').add('drone');
      ff.weaponsWithKills.add('warden');
      endFirefight(true, 'waves');
      endFirefight(true, 'waves');
      startFirefight('station', 18, 'survival');
      endFirefight(false, 'defeat');
      const awards = activeProfile.awards;
      return { stats: awards.stats, earned: awards.earned, incoming, pierced: shot.confirmedKills };
    })()`);
    check('expanded awards: a piercing kill pair, sentry kill and potentially lethal shield block get distinct credit',
      progress.pierced === 2 && progress.stats['54'] === 2 && progress.stats['55'] === 1 &&
      progress.stats['66'] === 1 && progress.stats['65'] === 1 && progress.incoming < 7, JSON.stringify(progress));
    check('expanded awards: combined gear, rare weapon variety, and rebuilt arena credit only one victory',
      ['68', '75', '76', '86', '100'].every(id => progress.stats[id] === 1 && progress.earned[id]?.length === 1), JSON.stringify(progress));
    await g.ev(`gameState = 'start'; syncMenu(); window.__frozen = false; 1`);
    await click('Service Record');
    await click('Combat');
    const ribbon = p.getByRole('button', { name: 'Through the Line. Bronze', exact: true });
    for (let i = 0; i < 7 && !(await ribbon.isVisible()); i++) await click('Next ›');
    await ribbon.click();
    const frame = p.locator('dialog .record-sprite > .record-sprite-image').first();
    await frame.waitFor();
    check('expanded awards: the Service Record renders new artwork and a Bronze device',
      await frame.evaluate(canvas => canvas.width > 100 && canvas.height > 40) &&
      await p.locator('dialog [data-metal="bronze"]').count() === 1);
    await g.close();
  },

  async serviceRecord() {
    const legacyCampaign = { version: 1, cleared: ['station'], entry: { stage: 'jungle', seed: 77 } };
    const legacyBests = { version: 1, stages: { 'arctic-base': { runs: 8, wins: 8, bestWaves: 5, bestTime: 123456 } },
      types: { ctf: {}, infiltrate: { cyber: { runs: 1, wins: 1, bestTargets: 3, bestTime: 89000 } } } };
    const g = await page({ films: false, pickProfile: false, init: ([campaign, bests]) => {
      if (!localStorage.getItem('space-commando.campaign')) localStorage.setItem('space-commando.campaign', JSON.stringify(campaign));
      if (!localStorage.getItem('space-commando.firefight')) localStorage.setItem('space-commando.firefight', JSON.stringify(bests));
    }, initArg: [legacyCampaign, legacyBests] });
    const p = g.page;
    const click = text => p.getByRole('button', { name: text, exact: true }).click();
    const slot = p.locator('.profile-slot');
    const saveName = async name => { await p.getByRole('textbox', { name: 'Profile name' }).fill(name); await click('Save profile'); };
    await click('Select profile');
    const importState = await g.ev(`({ stage: campaign.entry.stage, wins: ffRecord('survival', 'arctic-base').wins,
      first: activeProfile.awards.earned['11'], arctic: activeProfile.awards.earned['26'], speed: activeProfile.awards.earned['37'] })`);
    check('service record migration: campaign, FIREFIGHT bests and documented achievement lower bounds go to slot 1',
      importState.stage === 'jungle' && importState.wins === 8 && JSON.stringify(importState.first) === '[null]' &&
      JSON.stringify(importState.arctic) === '[null,null]' && JSON.stringify(importState.speed) === '[null]', JSON.stringify(importState));
    const firstId = await g.ev('activeProfile.id');

    await g.ev(`recordAwards({ '01': 500, '05': 250 }, true); 1`);
    await click('Service Record');
    await p.locator('.record-award').first().locator('.record-sprite-image').first().waitFor();
    let art = await p.locator('.record-award').first().locator('.record-devices canvas').count();
    await p.getByRole('button', { name: 'First Contact. Gold', exact: true }).press('Enter');
    const gold = await p.locator('dialog').innerText();
    check('service record art: fitted ribbon and three cumulative devices load, and keyboard opens its tier details',
      art === 3 && /All three tiers earned/.test(gold) && ['Bronze', 'Silver', 'Gold'].every(t => gold.includes(t)), gold);
    await p.keyboard.press('Escape');
    await click('Next ›');
    await p.getByRole('button', { name: 'Directed Energy. Gold', exact: true }).click();
    await p.locator('dialog .record-medal .record-devices canvas').first().waitFor();
    art = await p.locator('dialog .record-medal .record-devices canvas').count();
    check('service record art: medal uses three oak clusters', art === 3, art);
    await click('Close');
    await click('Campaign');
    await p.getByRole('button', { name: 'Jungle Service. Locked', exact: true }).click();
    check('service record locked awards disclose criteria and next progress', /0 \/ 1 toward Bronze/.test(await p.locator('dialog').innerText()));
    await click('Close');
    await click('Back');
    await click('Change Profile');
    await slot.nth(1).click();
    await click('Create profile');
    await saveName('Echo');
    const echoId = await g.ev('activeProfile.id');
    const echo = await g.ev(`({ noCampaign: !campaign.entry, noWins: !ffRecord('survival', 'arctic-base'), earned: Object.keys(activeProfile.awards.earned).length })`);
    check('service record isolation: campaign, bests and earned awards are empty in the second slot', echo.noCampaign && echo.noWins && echo.earned === 0);

    const kills = await g.ev(`(() => {
      startFirefight('arctic-base', 9, 'survival');
      const target = (x, y) => ({ type: 'zombie', x, y, width: 32, height: 32,
        health: 1, maxHealth: 3, speed: 0, dir: 1, onGround: true, spawnGrace: 1e6, animTime: 0 });
      const a = target(player.x + 62, player.y);
      enemies = [a];
      const passed = damageEnemy(a, 99, 'rifle', 1, { airborne: true, crouched: true });
      const duplicate = damageEnemy(a, 99, 'rifle', 1, { airborne: true, crouched: true });
      const debug = target(player.x + 62, player.y);
      enemies = [debug];
      damageEnemy(debug, 99, 'rifle', 1);
      const x = player.x + 50, y = groundY - 16;
      enemies = [target(x + 18, y - 16), target(x - 33, y - 16)];
      detonate({ x, y, width: 7, height: 7 });
      const stats = activeProfile.awards.stats;
      return { passed, duplicate, total: stats['01'], rifle: stats['03'], airborne: stats['47'],
        crouched: stats['48'], grenade: stats['06'], multikill: stats['49'] };
    })()`);
    check('service record combat: confirmed kills, firing stance and grenade multikill count once; debug defeats do not count',
      kills.passed && !kills.duplicate && kills.total === 3 && kills.rifle === 1 && kills.airborne === 1 &&
      kills.crouched === 1 && kills.grenade === 2 && kills.multikill === 1, JSON.stringify(kills));

    const result = await g.ev(`(() => {
      startFirefight('arctic-base', 9, 'ctf');
      let round = ff;
      round.ctf.score.player = 3;
      endFirefight(true, 'captures');
      endFirefight(true, 'captures');
      const single = ffRecord('ctf', 'arctic-base').wins;
      startFirefight('arctic-base', 9, 'ctf');
      endFirefight(true, 'captures');
      return { single, twice: ffRecord('ctf', 'arctic-base').wins, shutout: activeProfile.awards.stats['36'] };
    })()`);
    check('service record scoring: one win per finalized round and a same-map replay counts separately',
      result.single === 1 && result.twice === 2 && result.shutout === 2, JSON.stringify(result));
    const difficulty = await g.ev(`(() => {
      const finish = () => { if (scene) closeScene(true); leaveStage(); };
      SETTINGS.difficulty = 'hard';
      continueCampaign();
      const savedRun = activeProfile.awards.campaignRun.id;
      retryStage();
      const stable = activeProfile.awards.campaignRun.id === savedRun;
      finish();
      continueCampaign(); finish();
      continueCampaign(); SETTINGS.difficulty = 'normal'; trackCampaignDifficulty(); SETTINGS.difficulty = 'hard'; finish();
      continueCampaign(); finish();
      const stats = activeProfile.awards.stats;
      return { stable, any: stats['15'], standard: stats['16'], consistent: stats['18'] || 0, hard: stats['20'] || 0, unique: activeProfile.awards.hardClears.length };
    })()`);
    check('service record campaign: retries keep the run ID and a lower difficulty invalidates Hard and consistent-difficulty credit',
      difficulty.stable && difficulty.any === 1 && difficulty.standard === 1 && difficulty.consistent === 0 && difficulty.hard === 0 && difficulty.unique === 3,
      JSON.stringify(difficulty));

    await p.reload();
    await p.click('#launch-game');
    await p.click('#skip-intro', { timeout: 5000 }).catch(() => {});
    await p.waitForFunction(() => document.body.dataset.state === 'profiles');
    await slot.nth(1).click();
    await click('Rename');
    await saveName('Echo Prime');
    await click('Select profile');
    check('service record reload: rename preserves slot identity and stored progress',
      await g.ev(`activeProfile.id === '${echoId}' && activeProfile.name === 'Echo Prime' && ffRecord('ctf', 'arctic-base').wins === 2`));
    await click('Change Profile');
    await slot.nth(2).click();
    await click('Create profile');
    await saveName('Talon');
    await click('Change Profile');
    await slot.nth(0).click();
    await click('Delete');
    await p.getByRole('dialog', { name: 'Delete Commando 1?' }).waitFor();
    await click('Delete profile');
    await p.reload();
    await p.click('#launch-game');
    await p.click('#skip-intro', { timeout: 5000 }).catch(() => {});
    await p.waitForFunction(() => document.body.dataset.state === 'profiles');
    check('service record deletion: imported slot stays empty after reload; both other profiles and recovery copy survive',
      await g.ev(`profiles.slots[0] === null && profiles.slots[1].id === '${echoId}' &&
        profiles.slots[2].name === 'Talon' && localStorage.getItem(SAVE_KEY) !== null && !profiles.slots.some(p=>p?.id === '${firstId}')`));
    check('service record desktop logs no JavaScript errors', !g.errors.length, g.errors.join(' | '));
    await g.close();

    for (const [width, height, missing] of [[390, 844, false], [568, 320, true]]) {
      const mobile = await page({ device: 'Pixel 5', viewport: { width, height }, reducedMotion: 'reduce', pickProfile: false,
        block: missing ? ['**/achievements/runtime/sheet-a.webp'] : [] });
      const q = mobile.page;
      const fits = () => q.evaluate(() => {
        const pane = document.querySelector('.menu-panel');
        const surface = document.querySelector('dialog[open]') || pane;
        const r = surface.getBoundingClientRect();
        return document.scrollingElement.scrollHeight <= innerHeight + 1 &&
          surface.scrollHeight <= surface.clientHeight + 1 && r.top >= -1 && r.bottom <= innerHeight + 1;
      });
      const profilesFit = await fits();
      await q.getByRole('button', { name: 'Create profile', exact: true }).tap();
      await q.getByRole('button', { name: 'Save profile', exact: true }).tap();
      const titleFit = await fits();
      await q.getByRole('button', { name: 'Service Record', exact: true }).tap();
      const recordFits = await fits();
      await q.locator('.record-award').first().tap();
      if (!missing) await q.locator('dialog .record-sprite-image').waitFor();
      const detailFits = await fits();
      const fallback = Boolean(await q.locator('dialog .record-symbol').count());
      check(`service record ${width}×${height}: profile picker, title, award rack and detail fit by touch${missing ? ' with missing-art fallback' : ''}`,
        profilesFit && titleFit && recordFits && detailFits && fallback === missing,
        JSON.stringify({ profilesFit, titleFit, recordFits, detailFits, fallback }));
      await mobile.close();
    }
  },

  // ---------------------------------------------------------------- saves
  async saves() {
    const KEY = 'space-commando.campaign';
    const cases = [
      ['old save without grenades', JSON.stringify({ version: 1, unlocked: ['station', 'jungle'], cleared: ['station'], entry: { stage: 'jungle', seed: 5, elapsed: 0, loadout: { health: 90, gold: 30, weapon: 'pistol', owned: ['pistol'], clip: { pistol: 12 }, reserve: { pistol: 24 } }, checkpoint: null } }),
        c => c.entry?.stage === 'jungle' && c.entry.loadout.grenades === 2 && c.cleared.join() === 'station' && !c.notice],
      ['saved zero grenades', JSON.stringify({ version: 1, unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 5, elapsed: 0, loadout: { grenades: 0 }, checkpoint: null } }),
        c => c.entry?.loadout.grenades === 0],
      ['invalid JSON', '{not json', c => c.unlocked.join() === 'station' && !c.entry],
      ['wrong version', JSON.stringify({ version: 99, unlocked: ['station', 'jungle', 'cyber', 'desert'] }), c => c.unlocked.join() === 'station' && !c.entry],
      ['tampered unlocks', JSON.stringify({ version: 1, unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['cyber'], entry: null }), c => c.unlocked.join() === 'station' && !c.cleared.length],
      ['out-of-range loadout', JSON.stringify({ version: 1, unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 5, elapsed: -4, loadout: { health: 900, gold: -5, weapon: 'bazooka', owned: ['bazooka'], clip: { pistol: 999 }, reserve: { pistol: -1 }, grenades: 99 }, checkpoint: { step: 7 } } }),
        c => { const l = c.entry?.loadout; return l && l.health === 100 && l.gold === 0 && l.weapon === 'pistol' && l.clip.pistol === 12 && l.reserve.pistol === 0 && l.grenades === 4 && c.entry.checkpoint === null && c.entry.elapsed === 0; }]
    ];
    for (const [label, raw, ok] of cases) {
      const g = await page({ films: false, init: ([k, v]) => { try { localStorage.setItem(k, v); } catch {} }, initArg: [KEY, raw] });
      const c = await g.ev(`({ ...campaign, notice: storageNotice })`).catch(() => null);
      check(`save: ${label}`, c && ok(c), JSON.stringify(c));
      await g.close();
    }
    // Storage unavailable: playable, says progress lasts for the session.
    const g = await page({ films: false, init: () => { const deny = () => { throw new DOMException('denied', 'SecurityError'); }; Object.defineProperty(window, 'localStorage', { configurable: true, get: deny }); } });
    const s = await g.ev(`(() => { startStage('campaign', 'station', 7, defaultLoadout()); if (scene) closeScene(true); leaveStage(); return { notice: storageNotice, unlocked: campaign.unlocked.join(), end: endKind }; })()`);
    check('save: storage unavailable → playable, progress kept for the session', /can’t be saved/.test(s.notice) && s.unlocked === 'station,jungle' && s.end === 'cleared', JSON.stringify(s));
    check('save: no console errors without storage', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ------------------------------------------- checkpoints, Retry and Restart
  // The notice, the death-screen actions, what a retry restores and what it
  // leaves behind, old saves, storage failure, rapid taps, repeated failures,
  // FIREFIGHT Retry Same Map, Quickplay's restart and input-to-playable time.
  async checkpoint() {
    const CP = `${HELPERS}
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); calm(); return 1; };
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.die = () => { player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); syncMenu(); return endKind + ':' + endOptions.map(o => o[0]).join('|'); };
      window.notes = () => statusLog.filter(n => n.key === 'checkpoint').map(n => n.text);
      // What a retry must not carry: damage context, held input, comms, stale notices, old sounds.
      window.carry = () => ({ hit: Boolean(lastHit || fatalHit || hitMarks['-1'] || hitMarks['0'] || hitMarks['1']), overlay: damageOverlayTimer, keys: keyboardKeys.size + touchKeys.size + pressedKeys.size,
        caption: Boolean(story && story.caption), status: statusState.current && statusState.current.key, fx: window.combatAudio && window.combatAudio.fxVoices ? window.combatAudio.fxVoices() : 0, bullets: enemyBullets.length + bullets.length + grenades.length, banner: Boolean(stageBanner) });
      // Footing: on a floor after a second of standing still, clear of solids and shut doors, unhurt, objective shown.
      window.footing = () => { const hp0 = player.health; calm(); player.invulnTimer = 0; const y0 = player.y; for (let i = 0; i < 60; i++) { enemies = []; enemyBullets = []; updateGame(STEP_MS); }
        const body = { x: player.x, y: player.y, width: player.width, height: player.height };
        const inside = obstacles.some(o => rectIntersect(body, o));
        syncStoryHud();
        return { ground: player.onGround && !player.isClimbing, fell: Math.round(player.y - y0), inside, hurt: player.health < hp0, objective: !storyHud.hidden && objectiveText.textContent.trim(), stepId: story.data.steps[story.step].id, gs: gameState }; };
      1`;
    {
      const g = await page({ films: true });
      await g.ev(CP);
      // ---- The notice: once per checkpoint, in the status lane, never over dialogue.
      let s = await g.ev(`(() => { campaignAt('station'); statusLog.length = 0; say(['dock-orders']); updateGame(STEP_MS); const line = story.caption && story.caption.line.id;
        story.step = 1; beginStep(); saveCheckpoint('analyst'); saveCheckpoint('analyst'); updateGame(STEP_MS);
        return { notes: notes(), lane: !statusBox.hidden && statusBox.textContent, caption: story.caption && story.caption.line.id, line, live: statusLive.textContent, queue: story.queue.map(l => l.id) }; })()`);
      check('checkpoint notice: "Checkpoint saved" once in the status lane; the line already speaking carries on', s.notes.join() === 'Checkpoint saved' && /Checkpoint saved/.test(s.lane) && s.line === 'dock-orders' && s.caption === 'dock-orders' && /Checkpoint saved/.test(s.live), JSON.stringify(s));
      s = await g.ev(`(() => { updateStatus(5000); statusLog.length = 0; story.step = 2; beginStep(); saveCheckpoint('scuttle'); return notes(); })()`);
      check('checkpoint notice: a later checkpoint gets its own notice', s.join() === 'Checkpoint saved', JSON.stringify(s));
      // A trigger mark (Jungle's annex doorway) saves and says so once, however long the player stands in it.
      s = await g.ev(`(() => { campaignAt('jungle'); statusLog.length = 0; feet(3040, 528); for (let i = 0; i < 120; i++) { calm(); updateGame(STEP_MS); } return { notes: notes(), at: sessionEntry.checkpoint && sessionEntry.checkpoint.at }; })()`);
      check('checkpoint notice: a trigger mark (Jungle annex doorway) notices once', s.notes.join() === 'Checkpoint saved' && s.at === 'annex-door', JSON.stringify(s));

      // ---- Death just before a checkpoint: nothing saved, Restart mission is the primary action.
      s = await g.ev(`(() => { campaignAt('jungle'); feet(2700, 528); tick(3); calm(); const cp = sessionEntry.checkpoint; const opts = die(); return { cp, opts, sel: endSelection }; })()`);
      check('death before the first checkpoint: no checkpoint saved; Restart mission (focused) and Back', !s.cp && s.opts === 'dead:Restart mission|Back' && s.sel === 0, JSON.stringify(s));
      await wait(400); await g.page.keyboard.press('Enter'); await wait(250);
      s = await g.ev(`({ gs: gameState, step: story.step, scene: scene && scene.id, film: !!window.commandoFilm.open(), x: Math.round(player.x), start: window.SpaceMissions[layout.mission].start.x, carry: carry() })`);
      check('restart mission: from the mission entry, no approach film, no scene, nothing carried', s.gs === 'play' && s.step === 0 && !s.scene && !s.film && s.x === s.start && !s.carry.hit && !s.carry.keys && !s.carry.bullets, JSON.stringify(s));
      // ---- Death just after it: Retry checkpoint is primary, focused, and resumes there.
      s = await g.ev(`(() => { feet(3040, 528); for (let i = 0; i < 3; i++) { calm(); updateGame(STEP_MS); } player.invulnTimer = 0; const opts = die(); return { opts, sel: endSelection }; })()`);
      await wait(150);
      const focus = await g.page.evaluate(() => ({ text: document.activeElement?.textContent.trim(), primary: document.activeElement?.classList.contains('primary') }));
      check('death just after a checkpoint: Retry checkpoint | Restart mission | Back, the first primary and keyboard-focused', s.opts === 'dead:Retry checkpoint|Restart mission|Back' && s.sel === 0 && focus.text === 'Retry checkpoint' && focus.primary, JSON.stringify({ ...s, focus }));
      await wait(250); await g.page.keyboard.press('Enter'); await wait(250);
      s = await g.ev(`({ gs: gameState, scene: scene && scene.id, film: !!window.commandoFilm.open(), x: Math.round(player.x), fired: story.fired.has('annex'), carry: carry(), ...footing() })`);
      check('retry checkpoint: at the annex doorway, on its floor, objective shown; no film, scene, title card or carried state', s.gs === 'play' && !s.scene && !s.film && s.x === 3060 && s.fired && s.ground && !s.inside && !s.hurt && s.objective && !s.carry.hit && !s.carry.keys && !s.carry.caption && !s.carry.bullets && !s.carry.banner, JSON.stringify(s));

      // ---- Every checkpoint in all four missions resumes on valid footing with its objective and gates.
      const missions = await g.ev(`(() => { const out = [];
        for (const id of ['station', 'jungle', 'cyber', 'desert']) {
          campaignAt(id); const marks = [];
          const sv = saveCheckpoint; saveCheckpoint = at => { sv(at); marks.push(JSON.parse(JSON.stringify(sessionEntry.checkpoint))); };
          // Trigger marks: stand at each mark (in its step), then the steps' own checkpoints by playing the stage through.
          for (const t of story.data.triggers.filter(t => t.checkpoint)) { const a = layout.anchors[t.checkpoint]; if (!a) continue; campaignAt(id); feet(a.x, a.y); for (let i = 0; i < 4; i++) { calm(); updateGame(STEP_MS); } }
          campaignAt(id); drive();
          saveCheckpoint = sv;
          for (const cp of marks) {
            startStage('campaign', id, 2024, defaultLoadout(), 0, cp, true);
            const at = storyPlan.anchors[cp.at] || layout.anchors[cp.at];
            const held = Object.entries(encounterState).filter(([k, v]) => k.startsWith('lock:') && v.state === 'held').map(([k]) => k);
            const f = footing();
            // Saved before a step's reveal played: the reveal (film, then its still) is what resumes, once.
            const rv = story.data.steps[cp.step]?.reveal; const due = rv && !cp.fired.includes(rv.id);
            if (due) { out.push({ id, at: cp.at, step: cp.step, reveal: true, ok: (Boolean(window.commandoFilm.open()) || scene?.id === rv.scene) && story.fired.has(rv.id) && f.ground && !f.hurt, f }); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); continue; }
            out.push({ id, at: cp.at, step: cp.step, ok: gameState === 'play' && !scene && !window.commandoFilm.open() && story.step === cp.step && f.ground && !f.inside && !f.hurt && Boolean(f.objective) && Math.abs(player.x - at.x) < 200 && !held.length, f, held });
          }
        }
        return out; })()`);
      const by = id => missions.filter(m => m.id === id);
      for (const id of ['station', 'jungle', 'cyber', 'desert']) {
        const list = by(id);
        check(`retry checkpoint (${id}): all ${list.length} checkpoints resume on their floor, objective shown, no film or scene, no lock held`, list.length >= 2 && list.every(m => m.ok), JSON.stringify(list.filter(m => !m.ok).concat(list.length < 2 ? [{ n: list.length }] : [])));
      }

      // ---- Repeated failures on the same fight: each retry is the same fight, nothing accumulates.
      const reps = await g.ev(`(() => { campaignAt('jungle'); feet(3040, 528); for (let i = 0; i < 3; i++) { calm(); updateGame(STEP_MS); }
        const runs = [];
        for (let n = 0; n < 4; n++) {
          // Fight a little in the annex, take hits, then go down mid-fight.
          spawnCooldown = 0; player.invulnTimer = 0; for (let i = 0; i < 90; i++) { keyboardKeys.set('ArrowRight', 1); updateGame(STEP_MS); if (gameState !== 'play') break; } keyboardKeys.clear();
          if (gameState === 'play') die();
          endSelection = 0; playerDownAt = -Infinity; handleMenuInput({ key: 'Enter' });
          const enc = JSON.stringify(Object.entries(encounterState).filter(([k]) => /^(gate|lock):/.test(k) || /#/.test(k)).map(([k, v]) => [k, v.state || null, v.left ?? null, v.spawned ?? null]).sort());
          runs.push({ x: Math.round(player.x), y: Math.round(player.y), hp: player.health, t: Math.round(elapsedTime), step: story.step, enc, enemies: enemies.length, carry: carry(), checkpoint: sessionEntry.checkpoint.at, fired: [...story.fired].sort().join() });
        }
        return runs; })()`);
      const same = reps.every(r => r.x === reps[0].x && r.y === reps[0].y && r.hp === reps[0].hp && r.t === reps[0].t && r.step === reps[0].step && r.enc === reps[0].enc && r.fired === reps[0].fired && r.checkpoint === 'annex-door');
      check('repeated failures on the same fight: four retries restore the identical position, health, timer, step and encounter state', same, JSON.stringify(reps.map(r => ({ ...r, enc: r.enc.length }))));
      check('repeated failures: no damage context, held input, bullets or comms carried into any retry', reps.every(r => !r.carry.hit && !r.carry.keys && !r.carry.bullets && !r.carry.caption && !r.carry.overlay), JSON.stringify(reps.map(r => r.carry)));

      // ---- Rapid taps: a double click, an extra Enter and an early tap run one retry.
      // (The early tap is dispatched in the same task as the death, well inside the arming window.)
      s = await g.ev(`(() => { window.__starts = 0; { const ss = startStage; startStage = (...a) => { window.__starts++; return ss(...a); }; } die(); syncMenu(true);
        [...document.querySelectorAll('.menu-layer .menu-row')].find(r => /Retry checkpoint/.test(r.textContent)).click(); return { gs: gameState, starts: __starts }; })()`);
      check('rapid taps: a tap in the first moments after going down is ignored (no accidental retry)', s.gs === 'gameover' && s.starts === 0, JSON.stringify(s));
      await wait(350);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'Retry checkpoint' }).dblclick();
      await g.page.keyboard.press('Enter');
      await wait(250);
      s = await g.ev(`({ gs: gameState, starts: __starts, scene: scene && scene.id, menu: menuLayer.hidden, x: Math.round(player.x) })`);
      check('rapid taps: a double click plus Enter on Retry checkpoint starts exactly one retry, straight into play', s.gs === 'play' && s.starts === 1 && !s.scene && s.menu && s.x === 3060, JSON.stringify(s));

      // ---- Input-to-playable time for a representative checkpoint retry (keydown → first simulation step).
      await g.ev(`window.__t0 = window.__t1 = 0; { const u = updateGame; updateGame = dt => { if (window.__t0 && !window.__t1) window.__t1 = performance.now(); return u(dt); }; }
        document.addEventListener('keydown', e => { if (e.key === 'Enter' && gameState === 'gameover') window.__t0 = performance.now(); }, true); 1`);
      const times = [];
      for (let i = 0; i < 3; i++) {
        await g.ev(`window.__t0 = window.__t1 = 0; die(); 1`); await wait(400);
        await g.page.keyboard.press('Enter'); await wait(300);
        times.push(await g.ev(`Math.round(window.__t1 - window.__t0)`));
      }
      check('input-to-playable: Retry checkpoint reaches the first simulation step within 150 ms (one or two frames)', times.every(t => t > 0 && t < 150), times.join(' ms, ') + ' ms');
      check('checkpoint group: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }

    // ---- Old saves: a checkpoint from before layout versions resumes where it holds, or falls back to the entry.
    {
      const KEY = 'space-commando.campaign';
      const lo = { health: 70, gold: 40, weapon: 'pistol', owned: ['pistol'], clip: { pistol: 9 }, reserve: { pistol: 20 }, grenades: 1 };
      const good = JSON.stringify({ version: 1, unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 2024, elapsed: 0, loadout: lo, checkpoint: { step: 1, at: 'analyst', done: ['analyst'], fired: [], loadout: lo, elapsed: 61000 } } });
      const bad = JSON.stringify({ version: 1, unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 2024, elapsed: 0, loadout: lo, checkpoint: { step: 1, at: 'analyst', done: [], fired: [], loadout: lo, elapsed: 61000, layout: 'station@0' } } });
      for (const [label, raw, want] of [['old save (no layout tag) at a valid checkpoint', good, 'resume'], ['old save with an unusable checkpoint', bad, 'entry']]) {
        const g = await page({ films: false, init: ([k, v]) => { try { localStorage.setItem(k, v); } catch {} }, initArg: [KEY, raw] });
        await g.ev(CP);
        const s = await g.ev(`(() => { continueCampaign(); if (scene) closeScene(true); const r = { gs: gameState, step: story.step, cp: Boolean(sessionEntry.checkpoint), hp: player.health, resume: statusLog.some(n => n.key === 'resume'), ...footing() }; r.opts = die(); return r; })()`);
        const ok = want === 'resume' ? s.step === 1 && s.cp && s.hp === 70 && !s.resume && s.ground && s.objective && s.opts === 'dead:Retry checkpoint|Restart mission|Back'
          : s.step === 0 && !s.cp && s.hp === 70 && s.ground && s.objective && s.opts === 'dead:Restart mission|Back';
        check(`checkpoint: ${label} → ${want === 'resume' ? 'resumes there, Retry checkpoint offered' : 'mission entry with its loadout; Restart mission offered'}`, ok, JSON.stringify(s));
        check(`checkpoint: ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
        await g.close();
      }
    }

    // ---- Storage failure: a refused write says "Checkpoint reached"; retry works from the session copy.
    for (const [label, init] of [
      ['writes refused (quota)', () => { const set = Storage.prototype.setItem; Storage.prototype.setItem = function (k, v) { if (k === 'space-commando.profiles') throw new DOMException('full', 'QuotaExceededError'); return set.call(this, k, v); }; }],
      ['storage unavailable', () => { const deny = () => { throw new DOMException('denied', 'SecurityError'); }; Object.defineProperty(window, 'localStorage', { configurable: true, get: deny }); }]
    ]) {
      const g = await page({ films: false, init });
      await g.ev(CP);
      const s = await g.ev(`(() => { campaignAt('station'); statusLog.length = 0; use('analyst'); const n = notes(); const mem = activeProfile.campaign.entry.checkpoint; const opts = die(); playerDownAt = -Infinity; handleMenuInput({ key: 'Enter' });
        return { n, mem: mem && mem.at, opts, gs: gameState, step: story.step, notice: storageNotice, ...footing() }; })()`);
      check(`checkpoint, ${label}: "Checkpoint reached" (not "saved"), the session copy holds it, Retry checkpoint resumes there`, s.n.join() === 'Checkpoint reached' && s.mem === 'analyst' && s.opts.startsWith('dead:Retry checkpoint') && s.gs === 'play' && s.step === 1 && s.ground && /saved/.test(s.notice), JSON.stringify(s));
      check(`checkpoint, ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }

    // ---- Held touch controls, FIREFIGHT Retry Same Map and Quickplay's restart on a phone.
    {
      const g = await page({ films: false, device: 'Pixel 5', viewport: { width: 844, height: 390 } });
      await g.ev(CP);
      const t = await touch(g);
      await g.ev(`campaignAt('jungle'); feet(3040, 528); for (let i = 0; i < 3; i++) { calm(); updateGame(STEP_MS); } 1`); await wait(250);
      // One thumb holds the move stick right and the other Fire, through death and the retry tap.
      await t.down(1, await t.at('#stick-move', 0.85)); await t.down(2, await t.at('#stick-aim .stick-center')); await wait(120);
      const held = await g.ev(`touchKeys.size`);
      await g.ev(`die(); 1`); await wait(400);
      // Fire lifts; the move thumb stays down. (Chrome makes no tap while another finger is down, so Retry is clicked.)
      await t.up(2); await g.page.locator('.menu-layer .menu-row', { hasText: 'Retry checkpoint' }).click(); await wait(250);
      await t.move(1, await t.at('#stick-move', 0.85, 0.05)); await wait(100);
      let s = await g.ev(`(() => { const x0 = player.x; for (let i = 0; i < 30; i++) { calm(); updateGame(STEP_MS); } return { gs: gameState, keys: touchKeys.size + keyboardKeys.size, moved: Math.round(player.x - x0), shots: bullets.length }; })()`);
      await t.cancel();
      check('touch: controls held through death and the Retry tap do not carry into the retry (no keys held, no walking or firing)', held > 0 && s.gs === 'play' && s.keys === 0 && s.moved === 0 && s.shots === 0, JSON.stringify({ held, ...s }));
      // FIREFIGHT: Retry Same Map by tap.
      s = await g.ev(`(() => { campaign.cleared = ['station', 'jungle']; startFirefight('jungle', 4242); const seed = ff.seed; for (let i = 0; i < 600 && ff.wave < 1; i++) { player.health = 100; updateGame(STEP_MS); } window.__ff = { seed, wave: ff.wave }; return die(); })()`);
      await wait(400);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'Retry same map' }).tap(); await wait(250);
      const ffs = await g.ev(`({ gs: gameState, mode: playMode, seed: ff.seed, wave: ff.wave, result: ff.result, hp: player.health, carry: carry(), was: window.__ff })`);
      check('FIREFIGHT: Retry same map (first option) restarts the same seed from wave 1 at full health, nothing carried', s.startsWith('firefight:Retry same map') && ffs.gs === 'play' && ffs.mode === 'firefight' && ffs.seed === ffs.was.seed && ffs.wave === 0 && !ffs.result && ffs.hp === 100 && !ffs.carry.hit && !ffs.carry.keys && !ffs.carry.bullets, JSON.stringify({ s, ...ffs }));
      // Quickplay: its restart keeps the run's stage and seed, its own kit, no story.
      s = await g.ev(`(() => { campaign.unlocked = ['station', 'jungle']; startQuickplay('jungle'); window.__qp = { seed: levelSeed, gold: player.gold }; for (let i = 0; i < 60; i++) updateGame(STEP_MS); player.gold += 50; return die(); })()`);
      await wait(400);
      await g.page.locator('.menu-layer .menu-row', { hasText: 'Retry stage' }).tap(); await wait(250);
      const qp = await g.ev(`({ gs: gameState, mode: playMode, seed: levelSeed, gold: player.gold, story: Boolean(story), film: !!window.commandoFilm.open(), carry: carry(), t: elapsedTime, was: window.__qp, stage: STAGES[stageIndex].id })`);
      check('Quickplay: Retry stage restarts the same stage and map with its kit, no story or film, nothing carried', s === 'dead:Retry stage|Star map' && qp.gs === 'play' && qp.mode === 'quickplay' && qp.stage === 'jungle' && qp.seed === qp.was.seed && qp.gold === qp.was.gold && !qp.story && !qp.film && !qp.carry.hit && !qp.carry.keys, JSON.stringify({ s, ...qp }));
      check('checkpoint touch: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // -------------------------------- route cues and three feedback moments
  // Cue lamps and conduits follow the story; a hard landing, a door that
  // really opens and a sector clear each give one restrained response.
  async feedback() {
    const FB = `${HELPERS}
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); calm(); return 1; };
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.cue = (room, pick) => layout.rooms.find(r => r.id === room).decor.filter(d => d[0] === 'cue' || d[0] === 'trace').find(pick);
      window.lit = d => cueLit(d[0] === 'cue' ? d[3] : d[2]);
      window.fx = name => window.combatAudio.fxLog.filter(e => e.name === name).length;
      window.sfx = id => storySfxLog.filter(e => e.id === id).length;
      // Run a room's quota gate to its release: spawns without waits, each arrival defeated.
      window.clearRoom = (roomId, x) => { const r = layout.rooms.find(o => o.id === roomId); spawnCooldown = 1e9; player.invulnTimer = 1e9; feet(x, r.floor);
        for (let i = 0; i < 60 * 240 && story.locks.length + (gateProgress(roomId)?.open ? 0 : 1) > 0; i++) {
          for (const [k, v] of Object.entries(encounterState)) if (k.startsWith(roomId + '#') && v.next > 0) v.next = 0;
          for (const e of enemies) if (e.encounter && e.encounter.startsWith(roomId)) damageEnemy(e, 999, 'rifle', 1);
          player.health = 100; player.x = x; player.vx = 0; updateGame(STEP_MS);
          if (gateProgress(roomId)?.open && !story.locks.length) break; }
        return { open: Boolean(gateProgress(roomId)?.open), locks: story.locks.length }; };
      1`;
    const g = await page({ films: false });
    await g.ev(FB);
    await g.page.keyboard.press('Shift');   // unlock audio
    // The CyberCity families' sheets load first, so its rooms spawn.
    await g.ev(`campaignAt('cyber'); warmStageArt('cyber'); 1`); await g.page.waitForFunction(() => window.__ev(`enemyEligible('cyber', 'cybercity-thug')`), null, { timeout: 15000 }).catch(() => {});
    // ---- Route cues follow the story.
    let s = await g.ev(`(() => { campaignAt('cyber'); const tunnel = cue('toll-alley', d => d[0] === 'cue' && d[3].open === 'alley-tunnel'), stair = cue('toll-alley', d => d[0] === 'cue' && d[3].open === 'alley-stair');
      feet(1600, 528); tick(2); const before = [lit(tunnel), lit(stair)];
      const r = clearRoom('toll-alley', 1400); const after = [lit(tunnel), lit(stair)];
      return { before, after, r, quiet: Boolean(stair[3].quiet) && !tunnel[3].quiet }; })()`);
    check('cues: the toll-alley fork lamps stay dark until the toll is paid, then light (the roof stair quieter)', s.before.join() === 'false,false' && s.after.join() === 'true,true' && s.quiet, JSON.stringify(s));
    s = await g.ev(`(() => { const climb = cue('impound', d => d[0] === 'trace' && d[2].lead === 'terminal'), rail = cue('impound', d => d[0] === 'trace' && d[2].open === 'impound-gate'), chute = cue('impound', d => d[0] === 'cue' && d[3].open === 'terminal-chute');
      feet(4200, 528); tick(2); const before = { climb: lit(climb), rail: lit(rail), chute: lit(chute) };
      story.done.add('terminal'); story.step = 1; beginStep(); syncDoors(); feet(4980, 248); tick(2); const during = { rail: lit(rail), chute: lit(chute) };
      return { before, during }; })()`);
    check('cues: the impound climb conduit leads to the terminal; the berth rail and chute lamp wait for the way through', s.before.climb && !s.before.rail && !s.before.chute, JSON.stringify(s));
    s = await g.ev(`(() => { campaignAt('desert'); const a = cue('antechamber', d => d[0] === 'trace' && d[2].powered === 'terminal-a'), b = cue('antechamber', d => d[0] === 'trace' && d[2].powered === 'terminal-b'), door = cue('antechamber', d => d[0] === 'cue');
      feet(3000, 388); tick(2); const s0 = [lit(a), lit(b), lit(door)];
      story.done.add('terminal-a'); syncDoors(); tick(2); const s1 = [lit(a), lit(b), lit(door)];
      story.done.add('terminal-b'); story.step = 1; beginStep(); syncDoors(); tick(2); const s2 = [lit(a), lit(b), lit(door)];
      return { s0, s1, s2 }; })()`);
    check('cues: the Ruins hub conduits light per terminal powered; the threshold lamp only once both are', s.s0.join() === 'false,false,false' && s.s1.join() === 'true,false,false' && s.s2.join() === 'true,true,true', JSON.stringify(s));
    s = await g.ev(`(() => { campaignAt('station'); const gate = cue('reactor-floor', d => d[0] === 'cue'), hatch = cue('docking-collar', d => d[0] === 'cue');
      const s0 = [lit(gate), lit(hatch)]; story.done.add('analyst'); story.done.add('scuttle'); story.step = 2; beginStep(); syncDoors(); const s1 = [lit(gate), lit(hatch)]; return { s0, s1 }; })()`);
    check('cues: the Station service gate and shuttle hatch lamps light with the escape', s.s0.join() === 'false,false' && s.s1.join() === 'true,true', JSON.stringify(s));

    // ---- Hard landing: a drop of a deck or more, once; never a jump on the flat or a ladder.
    s = await g.ev(`(() => { campaignAt('station'); calm(); landLog.length = 0; const f0 = fx('landHard');
      // A ground jump and a double jump on the flat.
      feet(1200, 528); tick(5); pressedKeys.add('Space'); tick(16); pressedKeys.add('Space'); tick(80); const flat = landLog.length;
      // Off the quarantine deck's upper level, landing on cover first: two short falls, no thump.
      feet(1300, 388); tick(2); keyboardKeys.set('ArrowLeft', 1); let n = 0; while (player.onGround && n++ < 200) updateGame(STEP_MS); keyboardKeys.clear(); tick(90); const staged = landLog.length;
      // The console drop to the reactor floor (three decks).
      feet(5990, 108); tick(2); keyboardKeys.set('ArrowRight', 1); n = 0; while (player.onGround && n++ < 200) updateGame(STEP_MS); keyboardKeys.clear(); tick(90);
      return { flat, staged, after: landLog.slice(), sounded: fx('landHard') - f0 }; })()`);
    check('hard landing: no thump for a jump, a double jump, a one-deck step off or a drop broken by cover; one boot-and-gear thump for the console drop', s.flat === 0 && s.staged === 0 && s.after.length === 1 && s.after[0].fell >= 200 && s.after[0].sounded && s.sounded === 1, JSON.stringify(s));
    // Drop again with SFX Off and with reduced effects.
    s = await g.ev(`(() => { const drop = () => { feet(5990, 108); tick(2); keyboardKeys.set('ArrowRight', 1); let n = 0; while (player.onGround && n++ < 200) updateGame(STEP_MS); keyboardKeys.clear(); particles = []; let peak = 0; for (let i = 0; i < 90; i++) { updateGame(STEP_MS); peak = Math.max(peak, particles.filter(q => q.color === 'rgba(190,180,160,0.8)').length); } return peak; };
      landLog.length = 0; const f0 = fx('landHard'); SETTINGS.sfx = false; const p1 = drop(); SETTINGS.sfx = true; tick(90);
      const fxOff = fx('landHard') - f0; const prev = SETTINGS.effects; SETTINGS.effects = 'reduced'; const p2 = drop(); SETTINGS.effects = prev;
      return { log: landLog.map(l => l.sounded), fxOff, dustOn: p1, dustReduced: p2 }; })()`);
    check('hard landing: SFX Off makes no sound; reduced effects drop the grit (each landing still counted once)', s.log.length === 2 && !s.log[0] && s.fxOff === 0 && s.dustOn > 0 && s.dustReduced === 0, JSON.stringify(s));

    // ---- The bulkhead hiss: once per real opening, silent on restore.
    s = await g.ev(`(() => { campaignAt('station'); calm(); storySfxLog.length = 0; doorLog.length = 0;
      story.done.add('analyst'); syncDoors(); const one = { servo: sfx('bulkhead-servo'), hiss: sfx('seal-release') };
      story.done.add('scuttle'); syncDoors(); syncDoors(); const two = { servo: sfx('bulkhead-servo'), hiss: sfx('seal-release'), log: doorLog.map(d => d.played) };
      storySfxLog.length = 0; retryStage(); syncDoors(true); const restore = sfx('seal-release');
      return { one, two, restore, spec: STORY.SFX['seal-release'] }; })()`);
    check('door hiss: a real opening plays the servo and one brief hiss; two doors in one moment share it; a restart restores silently', s.one.servo === 1 && s.one.hiss === 1 && s.two.hiss === 1 && s.two.log.join() === 'true,false' && s.restore === 0 && s.spec.dur <= 0.5, JSON.stringify(s));
    s = await g.ev(`(() => { advance = n => { for (let i = 0; i < n; i++) updateGame(STEP_MS); }; advance(40); storySfxLog.length = 0; SETTINGS.sfx = false; story.done.add('analyst'); syncDoors(); const off = storySfxLog.length; SETTINGS.sfx = true; return off; })()`);
    check('door hiss: none with SFX Off', s === 0, String(s));

    // ---- The lull after a sector clear: music dips, nothing waits.
    s = await g.ev(`(() => { campaignAt('cyber'); lullLog.length = 0; storySfxLog.length = 0; const r = clearRoom('toll-alley', 1400);
      tellDuckUntil = 0; const lulling = elapsedTime < lullUntil, duck = musicDuck(); const lulls = lullLog.length, hiss = sfx('seal-release');
      // The way on is open at once and the player moves at once.
      const shut = story.locks.length; const x0 = player.x; keyboardKeys.set('ArrowRight', 1); for (let i = 0; i < 20; i++) updateGame(STEP_MS); keyboardKeys.clear(); const moved = player.x - x0;
      for (let i = 0; i < 60 * 3; i++) { enemies = []; updateGame(STEP_MS); } tellDuckUntil = 0; const after = elapsedTime < lullUntil;
      return { r, lulls, lulling, duck, after, shut, moved: Math.round(moved), hiss }; })()`);
    check('lull: a sector clear dips the music once (and hisses the doors once); the doors are open and the player moves at once; the music returns', s.lulls === 1 && s.lulling && s.duck === 0.6 && !s.after && s.shut === 0 && s.moved > 20 && s.hiss === 1, JSON.stringify(s));
    // ---- A console locked out by guards out of sight says where they are (the CyberCity impound stall).
    s = await g.ev(`(() => { campaignAt('cyber'); calm(); for (const k of Object.keys(encounterState)) delete encounterState[k];
      // The impound's gate under way (4 of 18 down, more to come), two police left on the floor, the player at the terminal on the top deck.
      encounterState['impound#0'] = { left: 10, next: Infinity, spawned: 6, stalled: 0, startedAt: elapsedTime, kills: 4 };
      encounterState['gate:cyber/impound:terminal'] = { state: 'active', since: elapsedTime, kills: 4 };
      encounterState['lock:impound:terminal'] = { state: 'done', why: 'left', at: 0 };
      const a = storyPlan.anchors.terminal; feet(a.x, a.y);
      const floor = layout.regions.find(r => Math.abs(r.y - 528) < 1 && r.x0 <= 4300 && r.x1 >= 4700);
      for (const x of [4300, 4700]) { const n0 = enemies.length; spawnEnemy({ type: 'cybercity-police', points: [{ x: 3880, y: 528, region: floor?.id, room: 'impound' }] }); const e = enemies.length > n0 ? enemies.at(-1) : null; if (e) { e.x = x; e.y = 528 - e.height; e.onGround = true; e.encounter = 'impound#0'; e.spawnGrace = 1e9; } }
      const seen = enemies.map(e => inCameraView(e, 0));
      story.securedHint = null; for (let i = 0; i < 3; i++) { for (const e of enemies) { e.x = e.x; e.attackTimer = 0; } player.invulnTimer = 1e9; updateGame(STEP_MS); }
      return { n: enemies.length, seen, status: statusBox.hidden ? null : statusBox.querySelector('.status-text').textContent, hint: lockoutHint && { kind: lockoutHint.kind, side: lockoutHint.side } }; })()`);
    check('lockout hint: a terminal locked by guards out of sight names how many are left and where (lower deck, by the ladder), with the chevron', s.n === 2 && s.seen.every(v => !v) && /Take down impound security\. 2 left: lower deck, ladder to your left\./.test(s.status || '') && s.hint?.kind === 'down', JSON.stringify(s));
    // ---- A quota gate stalled with every hostile it can field out of sight (its cap reached) points the way too, not only at one short.
    s = await g.ev(`(() => { campaignAt('cyber'); calm(); for (const k of Object.keys(encounterState)) delete encounterState[k];
      encounterState['impound#0'] = { left: 10, next: Infinity, spawned: 7, stalled: 0, startedAt: elapsedTime, kills: 4, lastCreditAt: elapsedTime };
      encounterState['gate:cyber/impound:terminal'] = { state: 'active', since: elapsedTime, kills: 4 };
      encounterState['lock:impound:terminal'] = { state: 'done', why: 'left', at: 0 };
      feet(4700, 248);
      const floor = layout.regions.find(r => Math.abs(r.y - 528) < 1 && r.x0 <= 4300 && r.x1 >= 4900); const spots = [4300, 4560, 4860];
      for (const x of spots) { const n0 = enemies.length; spawnEnemy({ type: 'cybercity-police', points: [{ x: 3880, y: 528, region: floor?.id, room: 'impound' }] }); const e = enemies.length > n0 ? enemies.at(-1) : null; if (e) { e.x = x; e.y = 528 - e.height; e.onGround = true; e.encounter = 'impound#0'; } }
      let text = null;
      for (let i = 0; i < 60 * 9 && !text; i++) { enemies.forEach((e, j) => { e.x = spots[j]; e.y = 528 - e.height; e.vx = 0; e.attackTimer = 0; }); player.invulnTimer = 1e9; player.x = 4700; updateGame(STEP_MS);
        const t = statusBox.hidden ? '' : statusBox.querySelector('.status-text').textContent; if (/held up/.test(t)) text = t; }
      return { n: enemies.length, text, chevron: activeQuotaHint && activeQuotaHint.kind }; })()`);
    check('stall hint: a gate stalled 8 s with its cap of hostiles out of sight adds "3 hostiles held up: lower deck, …" and the chevron', s.n === 3 && /3 hostiles held up: lower deck, ladder to your left/.test(s.text || '') && s.chevron === 'down', JSON.stringify(s));
    check('feedback group: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ------------------------------------- the narrative and cinematic pass
  // The Jungle hauler reveal (film, then its still; skipped, missing,
  // stalled; once; checkpoint), the openings, the stagings (Squad Leader at
  // point, the canopy ranger and the horn), missing NPC art, the elf naming,
  // and the reveal's captions on phones.
  async narrative() {
    const NV = `${HELPERS}
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); calm(); return 1; };
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      // Straight to the moment the upload completes (the checkpoint saved there, as in play).
      window.toHauler = () => { campaignAt('jungle'); story.heard.add('jungle-orders'); story.done.add('relay'); story.step = story.data.steps.findIndex(st => st.id === 'hauler'); beginStep(); syncDoors(); saveCheckpoint('relay'); feet(5480, 528); enemies = []; story.queue = []; story.caption = null; return 1; };
      window.playFor = n => { for (let i = 0; i < n && gameState === 'play'; i++) { enemyBullets = []; player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); } return gameState; };
      window.__sayN = {}; { const sv = say; say = (ids, ...a) => { for (const id of ids) __sayN[id] = (__sayN[id] || 0) + 1; return sv(ids, ...a); }; }
      window.__sfxAt = []; { const sv = storySfx; storySfx = list => { for (const it of list || []) __sfxAt.push({ id: Array.isArray(it) ? it[0] : it, caption: Boolean(story && story.caption), queued: story ? story.queue.length : 0 }); return sv(list); }; }
      1`;
    // ---- The reveal with the film: held while a hostile is in view, then film, Skip spam, the still, once.
    {
      const g = await page({ films: true });
      await g.ev(NV);
      await g.ev(`warmStageArt('jungle'); 1`); await g.page.waitForFunction(() => window.__ev(`!!expansionArt['jungle-dinosaur']`), null, { timeout: 15000 }).catch(() => {});
      // Under fire (a hit every moment): no film for the first seconds, the exit shut and no gantry fight; at 9 s it plays
      // anyway (paused, never cut); once the fire stops it plays as soon as things settle.
      let s = await g.ev(`(() => { toHauler(); const hitAt = () => { lastHit = { label: 'test', at: elapsedTime, side: 0 }; };
        for (let i = 0; i < 60 * 5 && gameState === 'play'; i++) { hitAt(); player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); }
        const held = { gs: gameState, exit: storyExitOpen(), gantry: Boolean(encounterState['freight-gantry#0']) };
        let at = null; for (let i = 0; i < 60 * 6 && gameState === 'play'; i++) { hitAt(); player.health = 100; updateGame(STEP_MS); } at = Math.round(story.revealWait);
        return { held, at, gs: gameState, film: window.commandoFilm.open(), reveals: revealLog.length }; })()`);
      check('hauler reveal: held while the player is under fire (no film, the exit shut, no gantry fight); at the 9 s cap it plays once regardless', s.held.gs === 'play' && !s.held.exit && !s.held.gantry && s.at >= 8900 && s.at < 9300 && (s.gs === 'cinematic' || s.gs === 'scene') && s.reveals === 1, JSON.stringify(s));
      const filmSrc = s.film?.src || null;
      // Skip pressed three times fast: the film skips, the still scene opens and survives the spam.
      await g.page.keyboard.press('Escape'); await g.page.keyboard.press('Escape'); await g.page.keyboard.press('Escape'); await wait(200);
      s = await g.ev(`({ gs: gameState, scene: scene && scene.id, index: scene && scene.index, art: sceneArt.dataset.frame, films: window.commandoFilm.log.filter(f => f.id === 'jungle-hauler').map(f => f.reason) })`);
      check('hauler reveal: the jungle-hauler film plays through the stage-film runner; Skip spam skips it and leaves the still scene open on its first line', (filmSrc === null || /jungle-hauler\.mp4$/.test(filmSrc)) && s.gs === 'scene' && s.scene === 'hauler-arrival' && s.index === 0 && /hauler\.webp$/.test(s.art) && s.films.length === 1, JSON.stringify({ filmSrc, ...s }));
      await wait(500);
      s = await g.ev(`(() => { const shown = []; for (let i = 0; i < 8 && scene; i++) { shown.push(sceneCaption.querySelector('.caption-speaker').textContent + ': ' + sceneCaption.querySelector('.caption-text').textContent); advanceScene(); }
        const after = { gs: gameState, queue: story.queue.map(l => l.id), fired: story.fired.has('hauler-reveal'), cp: sessionEntry.checkpoint.fired.includes('hauler-reveal'), exit: storyExitOpen(), keys: keyboardKeys.size + touchKeys.size + pressedKeys.size, cam: Math.abs(camera.x - cameraTargetX()) < 2 };
        const x0 = player.x; keyboardKeys.set('ArrowRight', 1); for (let i = 0; i < 20; i++) updateGame(STEP_MS); keyboardKeys.clear(); after.moved = Math.round(player.x - x0);
        playFor(60 * 14); return { shown, after, reveals: revealLog.length, cargo: __sayN['relay-cargo'] || 0, gantry: Boolean(encounterState['freight-gantry#0']) || null }; })()`);
      check('hauler reveal: the still carries who sent the ship and why (Fleet Commander), the Commando\'s reaction, then the boarding order (cargo bay, freight gantry)', s.shown.length === 3 && /^Fleet Commander: .*CyberCity survey hauler/.test(s.shown[0]) && /^Commando: /.test(s.shown[1]) && /cargo bay.*freight gantry/.test(s.shown[2]), JSON.stringify(s.shown));
      check('hauler reveal: back in play with input clear and the camera on the player; the elf question follows on the radio; the exit opens; the checkpoint is saved past the reveal; it played once', s.after.gs === 'play' && s.after.keys === 0 && s.after.cam && s.after.moved > 10 && s.after.queue[0] === 'relay-elves' && s.after.fired && s.after.cp && s.after.exit && s.reveals === 1, JSON.stringify(s));
      // Checkpoint retry after the reveal: it never replays; the boarding order stands in the objective.
      s = await g.ev(`(() => { player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); playerDownAt = -Infinity; endSelection = 0; handleMenuInput({ key: 'Enter' }); playFor(60 * 3); syncStoryHud();
        return { gs: gameState, film: !!window.commandoFilm.open(), scene: scene && scene.id, reveals: revealLog.length, objective: objectiveText.textContent }; })()`);
      check('hauler reveal: a checkpoint retry after it resumes in play with no film or scene, and the objective names the cargo bay at the freight gantry', s.gs === 'play' && !s.film && !s.scene && s.reveals === 1 && /cargo bay at the freight gantry/.test(s.objective), JSON.stringify(s));
      check('hauler reveal (film): no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Missing and stalled footage: the shipped still plays instead; a skipped still replays its essential lines once.
    for (const [label, opts, prep] of [['missing', { block: ['**/jungle-hauler.mp4'] }, null], ['stalled', {}, async p => p.route(globPath('**/jungle-hauler.mp4'), () => {})]]) {
      const g = await page({ films: true, ...opts });
      if (prep) await prep(g.page);
      await g.ev(NV);
      await g.ev(`toHauler(); playFor(60 * 2); 1`);
      await g.page.waitForFunction(() => window.__ev(`gameState === 'scene'`), null, { timeout: 15000 }).catch(() => {});
      let s = await g.ev(`({ gs: gameState, scene: scene && scene.id, reason: window.commandoFilm.log.filter(f => f.id === 'jungle-hauler').map(f => f.reason).join() })`);
      await wait(500);
      const r = await g.ev(`(() => { closeScene(true); const q = story.queue.map(l => l.id); playFor(60 * 30); return { q, cargo: __sayN['relay-cargo'] || 0, heard: story.heard.has('relay-cargo'), reveals: revealLog.length, gs: gameState, gantry: Boolean(encounterState['freight-gantry#0']) || 'idle' }; })()`);
      check(`hauler reveal ${label} film: the still scene plays in its place, once; skipped, its essential lines (who sent it, the boarding order) replay on the radio before the elf question, the order exactly once`, s.gs === 'scene' && s.scene === 'hauler-arrival' && /error|timeout|stall/.test(s.reason) && r.q.slice(0, 3).join() === 'relay-heard,relay-cargo,relay-elves' && r.cargo === 1 && r.heard && r.reveals === 1 && r.gs === 'play', JSON.stringify({ s, r }));
      check(`hauler reveal ${label} film: no script errors`, !g.errors.filter(e => !/Failed to load|ERR_FAILED|404|media/i.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Openings, stagings and the naming, desktop.
    {
      const g = await page({ films: false });
      await g.ev(NV);
      await g.ev(`warmStageArt('station'); warmStageArt('jungle'); warmLeaderArt(); 1`); await g.page.waitForFunction(() => window.__ev(`!!expansionArt['jungle-dark-elf'] && !!expansionArt['jungle-dinosaur'] && !!leaderArt`), null, { timeout: 15000 }).catch(() => {});
      // Jungle: the crash and the orders open as a talk before anything moves; the first dinosaur comes a moment after the last Continue.
      let s = await g.ev(`(() => { window.__autoTalk = false; campaignAt('jungle'); feet(600, 528); spawnCooldown = 1e9; updateGame(STEP_MS); const open = { talk: Boolean(story.talk), line: story.caption && story.caption.line.id };
        for (let i = 0; i < 60 * 20; i++) { player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); } const frozen = { t: Math.round(elapsedTime), enemies: enemies.length };
        const shown = []; while (story.talk && shown.length < 6) { shown.push(story.caption.line.id); advanceTalk(); } const t0 = elapsedTime; let firstSpawn = null;
        for (let i = 0; i < 60 * 20 && firstSpawn === null; i++) { player.health = 100; player.invulnTimer = 1e9; player.x = 600; updateGame(STEP_MS); if (enemies.length) firstSpawn = Math.round(elapsedTime - t0); }
        window.__autoTalk = true; return { open, frozen, shown, firstSpawn }; })()`);
      check('jungle opening: the crash and the Commander\'s orders open as a talk over a frozen basin (no dinosaur for as long as it is read); the first one comes ~2.5 s after the last Continue', s.open.talk && s.open.line === 'jungle-down' && s.frozen.enemies === 0 && s.frozen.t < 50 && s.shown.slice(0, 2).join() === 'jungle-down,jungle-orders' && s.firstSpawn >= 2400 && s.firstSpawn < 4000, JSON.stringify(s));
      s = await g.ev(`(() => { campaignAt('cyber'); return story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []); })()`);
      check('cyber opening: where the Commando is, the impounded courier, and why it matters (the transmitter for the drive)', s.includes('cyber-brief') && s.includes('cyber-why'), JSON.stringify(s));
      // Station: the Squad Leader takes point at the collar door, signals the halt, then goes through; movement stays responsive.
      s = await g.ev(`(() => { campaignAt('station'); story.queue = []; story.caption = null; feet(570, 528); updateGame(STEP_MS); const started = ambient.map(a => a.id); const st = ambient.find(a => a.id === 'collar-point'); const poses = new Set(); let passed = false, shown = false;
        const x0 = player.x; keyboardKeys.set('ArrowLeft', 1); for (let i = 0; i < 10; i++) updateGame(STEP_MS); keyboardKeys.clear(); const moved = Math.round(player.x - x0);
        for (let i = 0; i < 60 * 14 && ambient.includes(st); i++) { player.x = 560; player.vx = 0; updateGame(STEP_MS); if (story.caption?.line.id === 'collar-halt') shown = true; if (st) { const a = st.actors.leader; if (a.visible) { poses.add(a.pose); if (a.x > 560) passed = true; } } }
        return { started, poses: [...poses], passed, ended: !ambient.includes(st), moved, asEnemy: enemies.some(e => e.presentation), heard: shown || story.heard.has('collar-halt') }; })()`);
      check('station staging: the Squad Leader takes point past the Commando at the collar, signals the halt (hold) on his line, and goes through the door; input stays live; never an enemy', s.started.includes('collar-point') && s.passed && s.poses.includes('hold') && s.ended && s.moved < 0 && !s.asEnemy && s.heard, JSON.stringify(s));
      // Jungle: the first ranger crosses the canopy, looks, withdraws; the horn sounds once, only with no line up.
      s = await g.ev(`(() => { campaignAt('jungle'); story.heard.add('jungle-orders'); story.queue = []; story.caption = null; __sfxAt.length = 0; feet(1420, 528); updateGame(STEP_MS); const started = ambient.map(a => a.id);
        const early = (__sayN['canopy-move'] || 0); feet(2560, 248); const st = ambient.find(a => a.id === 'canopy-watcher'); const seen = { visible: false, faced: false, gap: Infinity, linesWhenSeen: false };
        for (let i = 0; i < 60 * 40 && ambient.includes(st); i++) { player.health = 100; player.invulnTimer = 1e9; player.x = 2560; player.vx = 0; updateGame(STEP_MS); const a = st?.actors.ranger;
          if (a?.visible) { seen.visible = true; seen.gap = Math.min(seen.gap, Math.round(a.x - player.x)); if (a.facing === -1 && a.pose === 'idle') { seen.faced = true; if (__sayN['canopy-move']) seen.linesWhenSeen = true; } } }
        const horn = __sfxAt.filter(e => e.id === 'war-horn'); return { started, early, ...seen, ended: !ambient.includes(st), horn, log: stageLog.filter(l => l.id === 'canopy-watcher'), enemies: enemies.map(e => e.type) }; })()`);
      check('jungle staging: the first ranger crosses the far canopy catwalk (across a gap, out of the line of fire), stops facing the Commando, and the lines come as it is seen; it withdraws before any fight; the horn answers once, with no line up or waiting', s.started.includes('canopy-watcher') && !s.early && s.visible && s.faced && s.linesWhenSeen && s.gap > 200 && s.ended && !s.log.some(l => l.unseen) && s.horn.length === 1 && !s.horn[0].caption && !s.horn[0].queued && !s.enemies.length, JSON.stringify(s));
      // The naming: a title and a ranger until the Commander says it; the name after.
      s = await g.ev(`(() => { campaignAt('jungle'); fillCaption(captionBox, lineFor('elf-kneel')); const before = { label: captionBox.querySelector('.caption-speaker').textContent, attack: attackSource('jungle-dark-elf', 'special').label };
        campaignAt('desert'); story.heard.add('uplink-lying'); fillCaption(captionBox, lineFor('uplink-cut')); const after = { label: captionBox.querySelector('.caption-speaker').textContent, attack: attackSource('jungle-dark-elf', 'special').label }; return { before, after }; })()`);
      check('naming: the Priestess and the rangers are unnamed ("Priestess", "Ranger violet lance") until the Commander says "dark elves" during the uplink; named after', s.before.label === 'Priestess' && s.before.attack === 'Ranger violet lance' && s.after.label === 'Dark Elf Priestess' && s.after.attack === 'Dark elf violet lance', JSON.stringify(s));
      check('narrative (desktop): no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Missing NPC art: the stagings don't appear, their lines stay radio calls.
    {
      const g = await page({ films: false, block: ['**/sprites/squad-leader/**', '**/expansion-enemies/jungle-dark-elf.webp'] });
      await g.ev(NV);
      const s = await g.ev(`(() => { campaignAt('station'); story.queue = []; story.caption = null; feet(570, 528); updateGame(STEP_MS); const a = ambient.map(x => x.id); const q1 = story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []);
        campaignAt('jungle'); story.heard.add('jungle-orders'); story.queue = []; story.caption = null; feet(1420, 528); updateGame(STEP_MS); const b = ambient.map(x => x.id); const q2 = story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []);
        return { a, b, q1, q2, falls: stageLog.filter(l => l.fallback).map(l => l.id + ':' + l.fallback) }; })()`);
      check('missing NPC art: no Squad Leader or ranger appears; the halt and the canopy lines still play as radio; nothing else changes', !s.a.length && !s.b.length && s.q1.includes('collar-halt') && s.q2.includes('canopy-move') && s.falls.some(f => /collar-point:actor art/.test(f)) && s.falls.some(f => /canopy-watcher:actor art/.test(f)), JSON.stringify(s));
      check('missing NPC art: no script errors', !g.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // ---- The reveal's still and captions within the viewport on phones (no scroll).
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['short landscape 568×320', { width: 568, height: 320 }]]) {
      const g = await page({ films: false, device: 'Pixel 5', viewport });
      await g.ev(NV);
      await g.ev(`toHauler(); playFor(60 * 2); 1`); await wait(400);
      const s = await g.page.evaluate(() => { const box = el => { const r = document.querySelector(el)?.getBoundingClientRect(); return r && { t: Math.round(r.top), b: Math.round(r.bottom), l: Math.round(r.left), r: Math.round(r.right) }; };
        return { gs: window.__ev('gameState + ":" + (scene && scene.id)'), caption: box('.scene-caption:not(.film-caption)'), skip: box('#scene-skip'), next: box('#scene-next'), w: innerWidth, h: innerHeight, scroll: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1 }; });
      const inside = b => b && b.t >= 0 && b.l >= 0 && b.b <= s.h && b.r <= s.w;
      check(`hauler reveal ${label}: the still scene's caption and its Next and Skip sit within the viewport, nothing scrolls`, s.gs === 'scene:hauler-arrival' && inside(s.caption) && inside(s.skip) && inside(s.next) && !s.scroll, JSON.stringify(s));
      await g.close();
    }
  },

  // ------------------------------------------------- press-paced dialogue
  // Real pacing (the harness's auto-advance off): one line or beat per
  // explicit press, nothing on a timer, the world frozen under a talk, a
  // safe moment to open, Skip keeping the instructions, held input never
  // carrying over, films holding on Continue, and the panel on screen.
  async dialogue() {
    const DL = `${HELPERS}
      window.__autoTalk = false;
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); calm(); return 1; };
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.T = () => ({ open: Boolean(story && story.talk), line: story && story.caption && story.caption.line.id, label: talkNext.textContent, skip: !talkSkip.hidden, q: story ? story.queue.map(l => l.id) : [] });
      1`;
    const k = g => g.page.keyboard;
    {
      const g = await page({ films: false });
      await g.ev(DL);
      // ---- A still scene never moves on by itself; one press, one line; a double press is one.
      await g.ev(`(() => { campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); return 1; })()`); await wait(300);
      let a = await g.ev(`({ gs: gameState, scene: scene && scene.id, i: scene && scene.index })`); await wait(7000);
      let b = await g.ev(`({ gs: gameState, i: scene && scene.index })`);
      await k(g).press('Enter'); await wait(120); await k(g).press('Enter'); await wait(400);
      let c = await g.ev(`({ i: scene && scene.index })`);
      await k(g).press('Enter'); await wait(400);
      const d = await g.ev(`({ i: scene && scene.index })`);
      check('dialogue scenes: a still scene waits on its line however long it is read (7 s); Enter shows the next; a second press within 300 ms is ignored, a later one counts', a.gs === 'scene' && a.scene === 'docking' && a.i === 0 && b.i === 0 && c.i === 1 && d.i === 2, JSON.stringify({ a, b, c, d }));
      // Skip twice: the scene closes; its instructions come up as a talk over the frozen deck, one per press.
      await k(g).press('Escape'); await wait(150); await k(g).press('Escape'); await wait(400);
      const t0 = await g.ev(`({ ...T(), gs: gameState, t: Math.round(elapsedTime) })`); await wait(6000);
      const t1 = await g.ev(`({ ...T(), t: Math.round(elapsedTime), controls: getComputedStyle(document.getElementById('mobile-controls')).display })`);
      check('dialogue: Skip closes the scene and its instructions open as a talk (the orders first, Next to the beacon line), over a frozen game: 6 s of reading moves nothing', t0.gs === 'play' && t0.open && t0.line === 'dock-orders' && t0.label === 'Next' && t0.skip && t1.open && t1.line === 'dock-orders' && t1.t === t0.t, JSON.stringify({ t0, t1 }));
      // Hold Fire through the talk; the closing press neither fires, jumps nor carries the held key into play.
      await k(g).down('v'); await wait(100);
      await k(g).press('Enter'); await wait(400);
      const t2 = await g.ev(`T()`);
      await k(g).press('Space'); await wait(400);
      const t3 = await g.ev(`({ ...T(), gs: gameState, shots: bullets.length, vy: player.vy, ground: player.onGround, keys: keyboardKeys.size })`);
      await wait(500);
      const t4 = await g.ev(`({ shots: bullets.length, keys: keyboardKeys.size, t: Math.round(elapsedTime) })`);
      await k(g).up('v'); await k(g).press('v'); await wait(200);
      const t5 = await g.ev(`({ shots: bullets.length + (player.ammoInClip.pistol < WEAPONS.pistol.magazine ? 1 : 0) })`);
      check('dialogue: Enter gives the beacon line (Continue, no Skip on the last); Space closes the talk without a jump; Fire held through it does not fire on resume; a fresh press does', t2.line === 'dock-beacon' && t2.label === 'Continue' && !t2.skip && !t3.open && t3.gs === 'play' && t3.ground && t3.shots === 0 && t3.keys === 0 && t4.shots === 0 && t4.t > 0 && t5.shots > 0, JSON.stringify({ t2, t3, t4, t5 }));
      // ---- A designated trigger mid-fight: it waits for the combat beat to finish, then freezes everything, then the next arrival waits.
      const f = await g.ev(`(() => { campaignAt('station'); closeCaption(); story.done.add('analyst'); story.done.add('scuttle'); story.step = 2; beginStep(); syncDoors(); feet(4300, 528); player.invulnTimer = 1e9; player.grenades = 2;
        // A shot about to land and a hit just taken: not yet.
        enemyBullets.push({ x: player.x + 120, y: player.y + 10, vx: -0.5, vy: 0, width: 6, height: 6, damage: 0, life: 1e9 }); lastHit = { at: elapsedTime, label: 'x' };
        say(['scuttle-route']); for (let i = 0; i < 20; i++) { enemyBullets[0] && (enemyBullets[0].x = player.x + 120); updateGame(STEP_MS); } const held = T().open;
        enemyBullets = []; lastHit = null; for (let i = 0; i < 70 && !story.talk; i++) updateGame(STEP_MS); const opened = T();
        // Frozen: the countdown, a thrown grenade's fuse, a far shot and the clock stand still for a second of ticks.
        story.talk && (story.talk.shownAt = 0); const gr = { x: player.x + 200, y: player.y, width: 8, height: 8, vx: 0, vy: 0, fuse: 1500, resting: true, bounces: 0, id: 99 }; grenades.push(gr); enemyBullets.push({ x: player.x + 600, y: player.y, vx: -2, vy: 0, width: 6, height: 6, damage: 0, life: 1e9 });
        const before = { timer: Math.round(story.timer), fuse: gr.fuse, bx: Math.round(enemyBullets[0].x), t: Math.round(elapsedTime) };
        for (let i = 0; i < 60; i++) updateGame(STEP_MS);
        const after = { timer: Math.round(story.timer), fuse: gr.fuse, bx: Math.round(enemyBullets[0].x), t: Math.round(elapsedTime) };
        grenades = []; enemyBullets = []; advanceTalk(); const closed = !story.talk; return { held, opened, before, after, closed, resumeAt: Math.round(story.resumeAt) }; })()`);
      check('dialogue: a trigger mid-fight waits while a shot is about to land or a hit was just taken, then opens; under it the countdown, a grenade fuse, a shot in flight and the clock all stand still', !f.held && f.opened.open && f.opened.line === 'scuttle-route' && JSON.stringify(f.before) === JSON.stringify(f.after) && f.closed, JSON.stringify(f));
      await g.ev(`warmStageArt('jungle'); 1`); await g.page.waitForFunction(() => window.__ev(`!!expansionArt['jungle-dinosaur']`), null, { timeout: 15000 }).catch(() => {});
      const sp = await g.ev(`(() => { campaignAt('jungle'); closeCaption(); feet(600, 528); const k0 = 'crash-basin#0'; updateGame(STEP_MS); encounterState[k0].next = 0; say(['jungle-mast']); updateGame(STEP_MS); const open = Boolean(story.talk);
        for (let i = 0; i < 120; i++) updateGame(STEP_MS); const during = enemies.length; while (story.talk) advanceTalk(); let first = null; const t0 = elapsedTime;
        for (let i = 0; i < 180 && first === null; i++) { player.invulnTimer = 1e9; updateGame(STEP_MS); if (enemies.length) first = Math.round(elapsedTime - t0); } return { open, during, first }; })()`);
      check('dialogue: an encounter due during a talk holds until the final Continue, then waits a moment more (≈0.9 s) before the arrival', sp.open && sp.during === 0 && sp.first >= 850 && sp.first < 1500, JSON.stringify(sp));
      // ---- Skip in a talk: the banter goes (counted as heard); the instruction still shows.
      const sk = await g.ev(`(() => { campaignAt('station'); closeCaption(); say(['corridor-tomb', 'dock-hotel', 'breach-go']); updateGame(STEP_MS); const first = T(); story.talk.shownAt = 0; pressTalk(true); const after = T(); story.talk && (story.talk.shownAt = 0); pressTalk(true); return { first, after, closed: !story.talk, heard: ['corridor-tomb', 'dock-hotel'].every(id => story.heard.has(id)) }; })()`);
      check('dialogue: Skip passes the banter and goes to the next essential line (the Squad Leader\'s "Go"); Skip again closes; the banter counts as heard', sk.first.line === 'corridor-tomb' && sk.after.line === 'breach-go' && sk.closed && sk.heard, JSON.stringify(sk));
      // ---- A staged scene: walks play, lines wait for Next, the end holds on Continue.
      const st = await g.ev(`(() => { campaignAt('station'); closeCaption(); tp('analyst'); tick(2); pressedKeys.add('Enter'); updateGame(STEP_MS); return { gs: gameState, id: scene && scene.id, staged: Boolean(scene && scene.stage) }; })()`);
      await wait(6000);
      const st1 = await g.ev(`({ i: scene.stage.i, beat: scene.stage.def.beats[scene.stage.i].do, line: sceneCaption.querySelector('.caption-text').textContent.slice(0, 20), label: sceneNext.textContent })`);
      await wait(2500);
      const st2 = await g.ev(`({ i: scene.stage.i })`);
      for (let n = 0; n < 12; n++) { const open = await g.ev(`Boolean(scene)`); if (!open) break; await k(g).press('Enter'); await wait(380); }
      const st3 = await g.ev(`({ gs: gameState, scene: scene && scene.id, step: story.data.steps[story.step].id })`);
      check('dialogue staged: the walk plays by itself, then the first line waits for Next (8.5 s untouched, same beat); pressing on reaches the last line, Continue closes, and scuttle is next', st.gs === 'scene' && st.staged && st1.beat === 'say' && /Found her/.test(st1.line) && st2.i === st1.i && st3.gs === 'play' && !st3.scene && st3.step === 'scuttle', JSON.stringify({ st, st1, st2, st3 }));
      // ---- A film that plays to its end holds on Continue; Continue opens what follows.
      const fm = await g.ev(`(() => { STORY.FILMS.test = { src: 'assets/cinematics/jungle-hauler.mp4', title: 'Test', captions: [] }; let after = 0; openFilm('test', () => { after++; }); filmVideo.dispatchEvent(new Event('ended')); return { gs: gameState, label: filmSkip.textContent, primary: filmSkip.classList.contains('primary-button'), after }; })()`);
      await wait(600);
      const fm1 = await g.ev(`({ gs: gameState })`);
      await k(g).press('Enter'); await wait(300);
      const fm2 = await g.ev(`({ gs: gameState, reason: window.commandoFilm.log.at(-1).reason })`);
      check('dialogue film: played to its end, the film holds on a Continue screen (no auto-advance); Enter continues into the game', fm.gs === 'cinematic' && fm.label === 'Continue' && fm.primary && fm.after === 0 && fm1.gs === 'cinematic' && fm2.gs === 'play' && fm2.reason === 'ended', JSON.stringify({ fm, fm1, fm2 }));
      // ---- Checkpoint retry: no talk carried over, nothing frozen.
      const rt = await g.ev(`(() => { campaignAt('station'); closeCaption(); story.step = 1; beginStep(); saveCheckpoint('analyst'); say(['scuttle-route']); updateGame(STEP_MS); const open = Boolean(story.talk); player.invulnTimer = 0; story.talk = null; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); playerDownAt = -Infinity; endSelection = 0; handleMenuInput({ key: 'Enter' });
        const t0 = elapsedTime; for (let i = 0; i < 30; i++) updateGame(STEP_MS); return { open, gs: gameState, talk: Boolean(story.talk), caption: !captionBox.hidden, attr: document.body.hasAttribute('data-talk'), moved: elapsedTime > t0 }; })()`);
      check('dialogue retry: a checkpoint retry leaves no talk, panel or frozen clock behind', rt.open && rt.gs === 'play' && !rt.talk && !rt.caption && !rt.attr && rt.moved, JSON.stringify(rt));
      check('dialogue (desktop): no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Phones: tap to read on; the panel and its buttons inside the viewport; the controls stand down, then come back.
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['short landscape 568×320', { width: 568, height: 320 }]]) {
      const g = await page({ films: false, device: 'Pixel 5', viewport });
      await g.ev(DL);
      await g.ev(`(() => { campaignAt('station'); closeCaption(); say(['dock-orders', 'dock-beacon']); updateGame(STEP_MS); return 1; })()`); await wait(400);
      const lay = await g.page.evaluate(() => { const r = el => { const b = el.getBoundingClientRect(); return { t: Math.round(b.top), b: Math.round(b.bottom), l: Math.round(b.left), r: Math.round(b.right), h: Math.round(b.height) }; };
        return { panel: r(document.getElementById('story-caption')), next: r(document.getElementById('comms-next')), skip: r(document.getElementById('comms-skip')), w: innerWidth, h: innerHeight, controls: getComputedStyle(document.getElementById('mobile-controls')).display, scroll: document.scrollingElement.scrollHeight > innerHeight + 1 || document.scrollingElement.scrollWidth > innerWidth + 1 }; });
      const inside = b => b.t >= 0 && b.l >= 0 && b.b <= lay.h && b.r <= lay.w;
      check(`dialogue ${label}: the line, Next and Skip sit inside the viewport (44 px targets), nothing scrolls, the touch controls stand down`, inside(lay.panel) && inside(lay.next) && inside(lay.skip) && lay.next.h >= 44 && lay.skip.h >= 44 && !lay.scroll && lay.controls === 'none', JSON.stringify(lay));
      // (The second press comes straight after the first, well inside the 300 ms guard, whatever the machine's load.)
      await g.page.locator('#comms-next').tap(); await g.page.evaluate(() => document.getElementById('comms-next').click()); await wait(450);
      const a = await g.ev(`T()`);
      await g.page.locator('#comms-next').tap(); await wait(400);
      const b = await g.ev(`({ ...T(), controls: getComputedStyle(document.getElementById('mobile-controls')).display, gs: gameState })`);
      check(`dialogue ${label}: a tap on Next shows the next line (a quick second tap is ignored); Continue closes and the controls come back`, a.open && a.line === 'dock-beacon' && a.label === 'Continue' && !b.open && b.gs === 'play' && b.controls !== 'none', JSON.stringify({ a, b }));
      check(`dialogue ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Missing video: the stage still starts (the scene, then the talk), nothing stuck.
    {
      const g = await page({ films: true, block: ['**/station-hangar-approach.mp4'] });
      await g.ev(DL);
      await g.ev(`campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); 1`);
      await g.page.waitForFunction(() => window.__ev(`gameState === 'scene'`), null, { timeout: 15000 }).catch(() => {});
      const s = await g.ev(`({ gs: gameState, scene: scene && scene.id, reason: window.commandoFilm.log.at(-1)?.reason })`);
      check('dialogue missing video: the approach film fails over to the docking scene, which waits for Next', s.gs === 'scene' && s.scene === 'docking' && /error/.test(s.reason), JSON.stringify(s));
      await g.close();
    }
  },

  // ------------------------------------------------------ desktop keyboard
  async keyboard() {
    const g = await page({ films: false });
    const k = g.page.keyboard;
    await g.ev(`campaign.unlocked = ['station']; startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.health = 1e6; obstacles = obstacles.filter(o => o.role !== 'cover'); player.x = 1300; player.y = 496; snapCamera();
      window.__jumps = 0; let last = 0; const t = () => { if (player.vy < -2 && last >= -0.01) __jumps++; last = player.vy; requestAnimationFrame(t); }; t();
      window.__shots = []; const o = fireRound; fireRound = (a, b, u) => { __shots.push(u); return o(a, b, u); }; 1`);
    check('desktop: touch controls hidden', await g.page.locator('#mobile-controls').isHidden());
    await k.down('ArrowRight'); await wait(250); const vx = await g.ev(`player.vx`);
    await k.down(' '); await wait(1100); await k.up(' '); await k.up('ArrowRight'); await wait(300);
    check('keyboard: move right; held Space jumps once', vx > 0 && (await g.ev(`__jumps`)) === 1);
    await k.press('v'); await wait(450); await k.down('ArrowUp'); await wait(60); await k.press('v'); await wait(60); await k.up('ArrowUp'); await wait(450);
    await k.down('ArrowDown'); await wait(80); await k.press('v'); await k.up('ArrowDown'); await wait(80);
    check('keyboard: V fires level, Up+V high, Down crouch-fires level', JSON.stringify(await g.ev(`__shots`)) === '[false,true,false]');
    await k.press('c'); await wait(50); check('keyboard: C reloads', await g.ev(`player.reloading`));
    await g.ev(`player.grenades = 2; 1`); await k.press('g'); await wait(100);
    check('keyboard: G throws one grenade', (await g.ev(`player.grenades`)) === 1 && (await g.ev(`grenades.length`)) === 1);
    await k.press('p'); await wait(150);
    check('keyboard: P pauses', (await g.ev('gameState')) === 'menu');
    await k.press('ArrowDown'); await k.press('Enter'); await wait(150); const shop = await g.ev(`gameState`);
    await k.press('Escape'); await wait(150);
    check('keyboard: Shop returns to pause', shop === 'shop' && (await g.ev(`gameState`)) === 'menu');
    await k.press('ArrowUp'); await k.press('Enter'); await wait(150);
    check('keyboard: Enter on Resume returns to play', (await g.ev(`gameState`)) === 'play');
    await k.press('e');
    check('keyboard: E ends the run at the title', (await g.ev('gameState')) === 'start');
    await g.close();
  },

  // ------------------------------------------------------------- touch
  async touch() {
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['landscape 844×390', { width: 844, height: 390 }], ['short landscape 568×320', { width: 568, height: 320 }]]) {
      const g = await page({ device: 'Pixel 5', viewport, films: false });
      const t = await touch(g);
      const P = () => g.ev(`({ held: [...touchKeys.keys()].sort().join(), kb: [...keyboardKeys.keys()].join(), vx: player.vx, gs: gameState, contacts: window.commandoTouch.contacts.size })`);
      await g.ev(`campaign.unlocked = ['station']; startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.health = 1e6; player.x = 1300; player.y = 496; snapCamera();
        window.__shots = []; const o = fireRound; fireRound = (a, b, u) => { __shots.push(u); return o(a, b, u); }; player.weapon = 'rifle'; player.ownedWeapons.rifle = true; player.ammoInClip.rifle = 50; 1`);
      // Three contacts at once.
      await t.down(1, await t.at('#stick-move', 0.85)); await t.down(2, await t.at('#jump-bar')); await t.down(3, await t.at('#stick-aim .stick-center')); await wait(120);
      let s = await P();
      check(`${label}: move + Jump bar + Fire held together`, s.held === 'ArrowRight,Space,v' && s.contacts === 3, JSON.stringify(s));
      // Release one: the others stay held.
      await t.up(2); await wait(60); s = await P();
      check(`${label}: lifting Jump keeps move and fire`, s.held === 'ArrowRight,v', s.held);
      // Centre-to-ring: Fire dragged up aims high while firing.
      // (A round already in flight as the drag lands may still be level: count from just after.)
      await t.move(3, await t.at('#stick-aim', 0, -0.85)); await wait(60); await g.ev(`__shots = []; 1`); await wait(250);
      const shots = await g.ev(`__shots.slice()`);
      check(`${label}: Fire dragged onto the ring aims high while firing`, shots.length >= 2 && shots.every(Boolean), JSON.stringify(shots));
      await t.up(3); await t.up(1); await wait(60);
      // Cancel and lost capture end only that contact.
      await t.down(1, await t.at('#stick-move', 0.85)); await t.down(2, await t.at('#jump-bar')); await wait(60);
      await g.ev(`(() => { for (const c of window.commandoTouch.contacts.values()) if (c.target.id === 'jump-bar') c.target.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: c.pointerId, bubbles: true })); return 1; })()`); await wait(40);
      s = await P(); check(`${label}: lost capture drops only that contact`, s.held === 'ArrowRight' && s.contacts === 1, JSON.stringify(s));
      await t.cancel(); await wait(60); s = await P();
      check(`${label}: touch cancel releases everything`, s.held === '' && s.contacts === 0, JSON.stringify(s));
      // Lifecycle: blur, orientation change and a hidden tab clear inputs (keyboard too).
      for (const [what, js, paused] of [['blur', `window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))`, true], ['orientation change', `window.dispatchEvent(new Event('orientationchange'))`, false]]) {
        await g.page.keyboard.down('ArrowLeft'); await t.down(1, await t.at('#stick-move', 0.85)); await wait(60);
        await g.ev(`${js}; 1`); await wait(60); s = await P();
        check(`${label}: ${what} clears touch and keyboard`, s.held === '' && s.kb === '' && s.contacts === 0 && (paused ? s.gs === 'menu' : s.gs === 'play'), JSON.stringify(s));
        await g.page.keyboard.up('ArrowLeft'); await t.cancel(); if (paused) { await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(100); }
      }
      // A cancelled Shop press, then a legitimate tap on an Armory row: it buys once.
      await g.ev(`player.gold = 500; player.grenades = 1; 1`);
      await t.down(4, await t.at('[data-key="Shop"]')); await wait(60); await t.cancel(); await wait(200);
      s = await P();
      const gate = await g.page.locator('#mobile-controls').evaluate(e => getComputedStyle(e).display);
      check(`${label}: Shop opens on press; controls hidden and cleared`, s.gs === 'shop' && gate === 'none' && s.held === '', JSON.stringify({ s, gate }));
      await reveal(g, g.page.locator('.shop-row', { hasText: 'Grenade' }));
      await g.page.locator('.shop-row', { hasText: 'Grenade' }).tap(); await wait(150);
      check(`${label}: after a cancelled press, a legitimate tap buys exactly one`, (await g.ev(`player.grenades`)) === 2 && (await g.ev(`player.gold`)) === 472);
      await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(150);
      // A normal Shop tap: its follow-up click buys nothing.
      await t.down(5, await t.at('[data-key="Shop"]')); await wait(40); await t.up(5); await wait(400);
      check(`${label}: Shop tap's follow-up click buys nothing`, (await g.ev(`gameState`)) === 'shop' && (await g.ev(`player.gold`)) === 472);
      await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(150);
      // Pause and stage-clear gate the controls.
      await t.down(6, await t.at('[data-key="Escape"]')); await wait(40); await t.up(6); await wait(300);
      check(`${label}: Menu pauses and hides the controls`, (await g.ev(`gameState`)) === 'menu' && await g.page.locator('#stick-move').isHidden());
      await g.ev(`handleMenuInput({ key: 'Escape' }); leaveStage(); 1`); await wait(150);
      check(`${label}: stage clear hides the controls`, await g.page.locator('#stick-move').isHidden() && (await P()).held === '');
      check(`${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------- stall hints, pickup silhouettes and HUD gains
  async lasthostile() {
    const LH = `window.campaignAt = (id, diff = 'normal') => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids; campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; SETTINGS.difficulty = diff; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true);
        for (const v of Object.values(encounterState)) if ('left' in v) { v.left = 0; v.next = Infinity; } enemies = []; enemyBullets = []; spawnCooldown = 1e9; return 1; };
      window.at = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.statusText = () => { const el = document.getElementById('story-status'); return el.hidden ? '' : el.querySelector('.status-text').textContent; };
      // The quarantine deck's required fight, one defeat short (or n short), with the last hostiles placed by hand.
      window.qsetup = (n = 1, spots = [[1700, 388]]) => { campaignAt('station'); const q = quotaSet('quarantine-deck', 'recover'); const target = quotaTarget(q.set);
        encounterState[q.key] = { left: 0, next: Infinity, spawned: target, stalled: 0, startedAt: elapsedTime, kills: target - n };
        at(900, 528); player.invulnTimer = 1e9; player.facing = -1; snapCamera();
        const far = layout.regions.find(k => Math.abs(k.y - 528) < 1 && k.x0 <= 1850 && k.x1 >= 1850); const placed = spots.map(([x, y]) => { const n0 = enemies.length; spawnEnemy({ type: 'zombie', points: [{ x: 1850, y: 528, region: far.id, room: 'quarantine-deck' }] }); if (enemies.length === n0) throw new Error('spawn refused'); const e = enemies.at(-1); e.encounter = q.key; e.x = x; e.y = y - e.height; e.spawnGrace = 1e9; return e; });
        window.__pin = placed.map(e => [e, e.x, e.y]); return { key: q.key, target }; };
      window.run = ms => { for (let i = 0; i < ms / STEP_MS && gameState === 'play'; i++) { player.vx = 0; for (const [e, x, y] of window.__pin || []) if (enemies.includes(e)) { e.x = x; e.y = y; e.vx = 0; } updateGame(STEP_MS); } };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(LH);
    // ---- The final enemy on another deck: one hint, pointing at the ladder, once per stall; cleared by a hit, the gate or leaving.
    const deck = await g.ev(`(() => { const out = {}; const q = qsetup(1); run(3000); out.early = statusText();
      run(5600); out.hint = statusText(); out.mark = activeQuotaHint && { kind: activeQuotaHint.kind, x: Math.round(activeQuotaHint.point.x), side: activeQuotaHint.side };
      const n0 = quotaHintLog.length; const e = window.__pin[0][0]; damageEnemy(e, 0.5, 'pistol', 1); run(100); out.afterHit = { text: statusText(), mark: activeQuotaHint, logged: quotaHintLog.length - n0 };
      run(8500); out.second = statusText(); run(6500); out.expired = statusText(); run(9000); out.notAgain = statusText(); out.hints = quotaHintLog.filter(h => h.text).length;
      at(500, 528); run(200); out.left = { text: statusText(), mark: activeQuotaHint }; at(900, 528); run(300); out.back = statusText();
      out.killsBefore = encounterState[q.key].kills; damageEnemy(e, 99, 'pistol', 1); run(200); out.gate = { text: statusText(), mark: activeQuotaHint, kills: encounterState[q.key].kills, target: q.target, open: gateProgress('quarantine-deck').open };
      return out; })()`);
    check('last hostile: one short with the last Breach Infantry up on the deck, after 8 s of stall the status line adds "Last hostile: upper deck, ladder to your right" and an up-chevron marks the ladder', /ELIMINATE HOSTILES · 22 \/ 23$|ELIMINATE HOSTILES · \d+ \/ \d+$/.test(deck.early) && /· Last hostile: upper deck, ladder to your right$/.test(deck.hint) && deck.mark?.kind === 'up' && deck.mark.side === 'right' && Math.abs(deck.mark.x - 1316) < 20, JSON.stringify({ early: deck.early, hint: deck.hint, mark: deck.mark }));
    check('last hostile: a hit on it clears the hint (the fight resumed); a fresh stall hints once more; an expired hint is not repeated within its stall', !/Last hostile/.test(deck.afterHit.text) && deck.afterHit.mark === null && /Last hostile/.test(deck.second) && !/Last hostile/.test(deck.expired) && !/Last hostile/.test(deck.notAgain) && deck.hints === 2, JSON.stringify({ a: deck.afterHit, s: deck.second, e: deck.expired, n: deck.notAgain, hints: deck.hints }));
    check('last hostile: leaving the room clears it (and it is not re-shown on return within the same stall); the last defeat opens the gate and the line reads clear, with the count exact', !/Last hostile/.test(deck.left.text) && deck.left.mark === null && !/Last hostile/.test(deck.back) && deck.gate.kills === deck.gate.target && deck.gate.open && /clear · (\d+) \/ \1 eliminated/.test(deck.gate.text) && deck.gate.mark === null, JSON.stringify({ l: deck.left, b: deck.back, g: deck.gate }));
    // ---- Unreachable, despawned, not yet spawned: no hint; the existing recovery and an exact count.
    const rec = await g.ev(`(() => { const out = {}; const q = qsetup(1); const h0 = quotaHintLog.length; const nr = navRoute; navRoute = () => null; window.__pin = []; run(9000); const st = encounterState[q.key];
      // No route: no hint; out of view and off route, the game's own despawn gives the slot back.
      out.unreachable = { text: statusText(), mark: activeQuotaHint, hints: quotaHintLog.slice(h0).filter(h => h.text).length }; navRoute = nr;
      out.despawn = { left: st.left, kills: st.kills, requeued: st.requeued, alive: enemies.filter(x => x.encounter === q.key).length };
      run(9000); out.waiting = { text: statusText(), alive: enemies.filter(x => x.encounter === q.key).length };
      st.next = 0; run(400); out.respawn = { alive: enemies.filter(x => x.encounter === q.key).length, left: st.left, kills: st.kills };
      // The lock limit still applies: the gate releases as before, with the true count.
      st.startedAt = elapsedTime - lockLimit(layout.rooms.find(r => r.id === 'quarantine-deck'), 'recover') - 1000; run(100);
      const gate = encounterState['gate:station/quarantine-deck:recover']; out.timeout = { state: gate.state, why: gate.why, kills: gate.kills, text: statusText() };
      return out; })()`);
    check('last hostile: with no route to it (unreachable) no hint shows and the game despawns it, giving the slot back with the count unchanged; no hint while none is left; it respawns from the set; the lock limit still releases the gate with the true count', !/Last hostile/.test(rec.unreachable.text) && rec.unreachable.mark === null && rec.unreachable.hints === 0 && rec.despawn.alive === 0 && rec.despawn.left === 1 && rec.despawn.requeued === 1 && rec.waiting.alive === 0 && !/Last hostile/.test(rec.waiting.text) && rec.respawn.alive === 1 && rec.respawn.left === 0 && rec.timeout.state === 'released' && rec.timeout.why === 'timeout' && rec.timeout.kills === rec.despawn.kills, JSON.stringify(rec));
    // ---- A grenade double kill at one short: both credited, the count never reads past the target.
    const gren = await g.ev(`(() => { const q = qsetup(1, [[1240, 528], [1272, 528]]); run(3000); const before = encounterState[q.key].kills;
      detonate({ x: 1262, y: 528 - 8, width: 8, height: 8 }); run(100); const st = encounterState[q.key]; return { before, kills: st.kills, target: q.target, text: statusText(), alive: enemies.filter(x => x.encounter === q.key).length, open: gateProgress('quarantine-deck').open }; })()`);
    check('last hostile: a grenade double kill at one short credits both defeats and opens the gate; the status reads "T / T", never past it', gren.kills === gren.before + 2 && gren.alive === 0 && gren.open && new RegExp(`${gren.target} \\/ ${gren.target} eliminated`).test(gren.text), JSON.stringify(gren));
    // ---- FIREFIGHT keeps its wave tracker: no quota hint there.
    const ffw = await g.ev(`(() => { campaign.cleared = STAGES.map(s => s.id); startFirefight('jungle', 3); const n = quotaHintLog.length; player.invulnTimer = 1e9; for (let i = 0; i < 60 * 12 && gameState === 'play'; i++) updateGame(STEP_MS); return { hints: quotaHintLog.length - n, phase: ff.phase, wave: ff.wave }; })()`);
    check('last hostile: FIREFIGHT keeps its wave tracking and never shows a quota hint', ffw.hints === 0 && typeof ffw.wave === 'number' && ffw.phase, JSON.stringify(ffw));
    // ---- Stacked pickups: one combined gain per readout, the actual amount, shown in the HUD.
    const stack = await g.ev(`(() => { campaignAt('station'); at(1200, 528); player.health = 95; pickups = []; const y = 528 - 12;
      for (let i = 0; i < 3; i++) pickups.push({ type: 'ammo', ammoType: 'rifle', value: 10, x: 1205, y, restY: y, vy: 0, width: 12, height: 12 });
      pickups.push({ type: 'gold', value: 7, x: 1205, y, restY: y, vy: 0, width: 12, height: 12 }, { type: 'gold', value: 5, x: 1205, y, restY: y, vy: 0, width: 12, height: 12 }, { type: 'health', value: 15, x: 1205, y, restY: y, vy: 0, width: 12, height: 12 });
      updateGame(STEP_MS); const texts = []; const f = hudStripCtx.fillText; hudStripCtx.fillText = function (t, ...a) { texts.push(String(t)); return f.call(this, t, ...a); }; renderHud(); hudStripCtx.fillText = f;
      const out = { texts: texts.filter(t => /\\+/.test(t)), health: player.health, floating: floatingTexts.filter(t => /RIFLE|GOLD|HP/.test(t.text)).length };
      for (let i = 0; i < 30; i++) updateGame(STEP_MS); pickups.push({ type: 'ammo', ammoType: 'rifle', value: 10, x: player.x + 4, y, restY: y, vy: 0, width: 12, height: 12 }); updateGame(STEP_MS); out.repeat = activeGain('ammo')?.amount;
      pickups.push({ type: 'ammo', ammoType: 'pistol', value: 6, x: player.x + 4, y, restY: y, vy: 0, width: 12, height: 12 }); updateGame(STEP_MS); out.other = { key: activeGain('ammo')?.key, amount: activeGain('ammo')?.amount };
      for (let i = 0; i < 120; i++) updateGame(STEP_MS); out.gone = [activeGain('ammo'), activeGain('gold'), activeGain('health')].every(x => !x); return out; })()`);
    check('pickups stacked: three rifle packs, two gold and a health pack in one step read "RIFLE +30", "GOLD +12" and "+5" (the health actually gained, capped at 100) in the HUD, with no floating text over the player', stack.texts.includes('RIFLE +30') && stack.texts.includes('GOLD +12') && stack.texts.includes('+5') && stack.health === 100 && stack.floating === 0, JSON.stringify(stack));
    check('pickups repeats: another rifle pack inside the window adds up ("+40"); a different ammo type starts its own gain; all gains clear after 1.6 s', stack.repeat === 40 && stack.other.key === 'pistol' && stack.other.amount === 6 && stack.gone, JSON.stringify(stack));
    // ---- Sound off: the hint and the gains still read (and are announced), with no cue.
    await g.ev(`SETTINGS.sfx = false; 1`);
    const quiet = await g.ev(`(() => { qsetup(1); window.combatAudio.fxLog.length = 0; run(8700); const hint = statusText(); pickups.push({ type: 'gold', value: 9, x: player.x + 4, y: 516, restY: 516, vy: 0, width: 12, height: 12 }); updateGame(STEP_MS); return { hint, gain: activeGain('gold')?.amount, fx: window.combatAudio.fxLog.length }; })()`);
    await wait(500);
    const live = await g.ev(`({ live: document.getElementById('hud-live').textContent, status: document.getElementById('status-live').textContent })`);
    await g.ev(`SETTINGS.sfx = true; 1`);
    check('sound off: the last-hostile hint shows in the status lane and the gold gain in the HUD, both announced to assistive tech, with no cue played', /Last hostile/.test(quiet.hint) && quiet.gain === 9 && quiet.fx === 0 && /Gold \+9/.test(live.live) && /Last hostile/.test(live.status), JSON.stringify({ quiet, live }));
    check('last hostile: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Pickup silhouettes at phone size: a capsule, a cross, a coin; at least 18 px tall on screen.
    for (const [label, opts] of [['portrait 390×844', { device: 'Pixel 5', viewport: { width: 390, height: 844 } }], ['landscape 844×390', { device: 'Pixel 5', viewport: { width: 844, height: 390 } }], ['desktop', {}]]) {
      const m = await page({ films: false, ...opts });
      await m.ev(HELPERS); await m.ev(LH);
      const r = await m.ev(`(() => { campaignAt('station'); at(1200, 528); pickups = []; const y = 516;
        for (const [i, q] of [[0, { type: 'ammo', ammoType: 'rifle', value: 10 }], [1, { type: 'health', value: 15 }], [2, { type: 'gold', value: 5 }]]) pickups.push({ x: 1260 + i * 40, y, restY: y, vy: 0, width: 12, height: 12, life: 1e9, ...q });
        const shapes = {}; let cur = null; const sizes = {}; const dp = drawPickup; drawPickup = (p, cx, cy, s) => { cur = p.type; sizes[p.type] = s; shapes[p.type] = { arc: 0, rr: 0, line: 0 }; const r = dp(p, cx, cy, s); cur = null; return r; };
        const a = ctx.arc, rr = ctx.roundRect, li = ctx.lineTo; ctx.arc = function (...x) { if (cur && !shapes[cur].first) shapes[cur].first = 'arc'; if (cur) shapes[cur].arc++; return a.apply(this, x); }; ctx.roundRect = function (...x) { if (cur && !shapes[cur].first) shapes[cur].first = 'capsule'; if (cur) shapes[cur].rr++; return rr.apply(this, x); }; ctx.lineTo = function (...x) { if (cur && !shapes[cur].first) shapes[cur].first = 'polygon'; if (cur) shapes[cur].line++; return li.apply(this, x); };
        drawGame(); ctx.arc = a; ctx.roundRect = rr; ctx.lineTo = li; drawPickup = dp;
        const f = canvas.getBoundingClientRect(); const k = f.width / width * CAMERA.zoom;
        return { first: Object.fromEntries(Object.entries(shapes).map(([t, v]) => [t, v.first])), crossCorners: shapes.health?.line, css: Object.fromEntries(Object.entries(sizes).map(([t, s]) => [t, Math.round(s * k * 10) / 10])) }; })()`);
      check(`pickups ${label}: ammo draws as an upright capsule, health as a 12-corner cross and gold as a round coin, each at least 18 px tall on screen`, r.first.ammo === 'capsule' && r.first.health === 'polygon' && r.crossCorners === 11 && r.first.gold === 'arc' && Object.values(r.css).every(v => v >= 17.9), JSON.stringify(r));
      check(`pickups ${label}: no console errors`, !m.errors.length, m.errors.join(' | '));
      await m.close();
    }
  },

  // ------------------------------------------- hits: damage sources, the hit indicator, the fatal hit, the ravine tuning
  async hits() {
    const HX = `window.campaignAt = (id, diff = 'normal') => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids; campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; SETTINGS.difficulty = diff; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true);
        for (const v of Object.values(encounterState)) if ('left' in v) { v.left = 0; v.next = Infinity; } enemies = []; enemyBullets = []; spawnCooldown = 1e9; return 1; };
      window.at = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.step = (n = 1) => { for (let i = 0; i < n && gameState === 'play'; i++) updateGame(STEP_MS); };
      window.marks = () => Object.fromEntries(Object.entries(hitMarks).filter(([, m]) => m).map(([k, m]) => [k, m.count]));
      window.drawnWords = () => { const words = []; const f = ctx.fillText; ctx.fillText = function (t, ...a) { if (/^HIT/.test(t)) words.push(t); return f.call(this, t, ...a); }; drawGame(); ctx.fillText = f; return words; };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(HX);
    await g.ev(`warmStageArt('jungle'); warmStageArt('cyber'); 1`);
    await g.page.waitForFunction(() => window.__ev(`Boolean(expansionArt['jungle-dinosaur'])`), null, { timeout: 15000 });
    // ---- Real attacks from both sides: a Sentry bolt from the right, a dinosaur pounce from the left.
    const sides = await g.ev(`(() => { const out = {}; campaignAt('station'); at(1200, 528); player.facing = 1; player.invulnTimer = 0; const hp = player.health;
      enemyBullets.push({ x: player.x + 120, y: player.y + 14, vx: -4.1, vy: 0, width: 8, height: 4, damage: 8, kind: 'robot', source: 'robot', origin: { x: player.x + 300, y: player.y + 16 } });
      for (let i = 0; i < 60 && player.health === hp; i++) step(); out.bolt = { label: lastHit?.label, side: lastHit?.side, marks: marks(), words: drawnWords() };
      campaignAt('jungle'); at(2600, 528); player.facing = -1; player.invulnTimer = 0; clearHits();
      const reg = layout.regions.find(k => Math.abs(k.y - 528) < 1 && k.x0 <= 2600 && k.x1 >= 2600);
      spawnEnemy({ type: 'jungle-dinosaur', points: [{ x: 2200, y: 528, region: reg.id, room: 'ravine-floor' }] }); const e = enemies.at(-1); e.x = player.x - e.width - 2; e.y = 528 - e.height; e.dir = 1; e.spawnGrace = 0; e.shootTimer = 0; e.onGround = true;
      const hp2 = player.health; for (let i = 0; i < 90 && player.health === hp2; i++) step(); out.pounce = { label: lastHit?.label, side: lastHit?.side, marks: marks(), words: drawnWords() };
      return out; })()`);
    check('hits sides: a Sentry bolt from the right marks the right edge ("Sentry bolt"); a dinosaur from the left marks the left edge ("Jungle dinosaur pounce", or "bite" up close); each draws the word HIT', sides.bolt.label === 'Sentry bolt' && sides.bolt.side === 1 && sides.bolt.marks['1'] === 1 && sides.bolt.words.join() === 'HIT' && /^Jungle dinosaur (pounce|bite)$/.test(sides.pounce.label) && sides.pounce.side === -1 && sides.pounce.marks['-1'] === 1, JSON.stringify(sides));
    // ---- Blocked and invulnerable hits leave no trace; overlapping hits stack or show both sides; unknown is neutral.
    const blk = await g.ev(`(() => { const out = {}; campaignAt('station'); clearHits(); at(1040, 528); player.facing = -1; player.invulnTimer = 0; const hp = player.health; const n0 = hitLog.length;
      // A bolt from the left into the barricade at 980.
      enemyBullets.push({ x: 900, y: player.y + 20, vx: 4.1, vy: 0, width: 8, height: 4, damage: 8, kind: 'robot', source: 'robot', origin: { x: 880, y: player.y + 20 } });
      step(60); out.blocked = { hp: player.health === hp, log: hitLog.length - n0, marks: marks() };
      player.invulnTimer = 300; out.invuln = { took: damagePlayer(5, attackSource('zombie', 'melee', player.x - 30)), log: hitLog.length - n0, marks: marks() };
      player.invulnTimer = 0; damagePlayer(3, attackSource('zombie', 'melee', player.x - 30)); step(Math.ceil(540 / STEP_MS)); damagePlayer(3, attackSource('zombie', 'melee', player.x - 30)); out.stack = marks();
      player.invulnTimer = 0; damagePlayer(3, attackSource('robot', 'shot', player.x + 400)); out.both = { marks: marks(), words: drawnWords() };
      player.invulnTimer = 0; damagePlayer(2, null); out.neutral = { side: lastHit.side, label: lastHit.label, marks: marks() };
      step(Math.ceil(800 / STEP_MS)); out.faded = drawnWords(); return out; })()`);
    check('hits blocked/invulnerable: a bolt stopped by cover and a hit during invulnerability take no health and add no record or marker', blk.blocked.hp && blk.blocked.log === 0 && Object.keys(blk.blocked.marks).length === 0 && blk.invuln.took === false && blk.invuln.log === 0 && Object.keys(blk.invuln.marks).length === 0, JSON.stringify({ b: blk.blocked, i: blk.invuln }));
    check('hits overlapping: two hits from one side within the marker window read "HIT ×2"; a hit from the other side shows its own marker alongside; an unknown direction shows the neutral marker; all clear after 0.7 s', blk.stack['-1'] === 2 && blk.both.marks['-1'] === 2 && blk.both.marks['1'] === 1 && blk.both.words.includes('HIT ×2') && blk.both.words.includes('HIT') && blk.neutral.side === 0 && blk.neutral.marks['0'] === 1 && blk.neutral.label === 'an unknown attack' && blk.faded.length === 0, JSON.stringify(blk));
    // ---- Sound off: the marker and its word still show; no suit-hit cue.
    const quiet = await g.ev(`(() => { SETTINGS.sfx = false; campaignAt('station'); at(1200, 528); player.invulnTimer = 0; window.combatAudio.fxLog.length = 0; damagePlayer(3, attackSource('zombie', 'melee', player.x + 50)); const r = { marks: marks(), words: drawnWords(), fx: window.combatAudio.fxLog.map(e => e.name) }; SETTINGS.sfx = true; return r; })()`);
    check('hits sound off: with Sound effects off the marker and the word HIT still show, and no hit cue plays', quiet.marks['1'] === 1 && quiet.words.join() === 'HIT' && quiet.fx.length === 0, JSON.stringify(quiet));
    // ---- Death: the fatal source in the results; retry clears it; the Station countdown keeps its own reason.
    const death = await g.ev(`(() => { const out = {}; campaignAt('jungle'); at(2600, 528); player.health = 3; player.invulnTimer = 0; damagePlayer(9, attackSource('jungle-dinosaur', 'special', player.x - 40));
      syncMenu(true); out.state = gameState; out.summary = [...document.querySelectorAll('.gameover-summary')].map(p => p.textContent);
      retryStage(); if (scene) closeScene(true); syncMenu(); out.retry = { last: lastHit, fatal: fatalHit, reason: endReason, marks: marks() };
      campaignAt('station'); syncMenu(); const esc = story.data.steps.findIndex(st => st.id === 'escape'); story.step = esc; beginStep(); story.timer = 1; player.invulnTimer = 1e9; step(5);
      syncMenu(true); out.countdown = [...document.querySelectorAll('.gameover-summary')].map(p => p.textContent); out.countdownFatal = fatalHit;
      return out; })()`);
    check('hits death: the results screen names the fatal hit ("Downed by a Jungle dinosaur pounce."); a retry starts with no last hit, fatal hit, reason or marker; the Station countdown still reports its own failure', death.state === 'gameover' && death.summary.includes('Downed by a Jungle dinosaur pounce.') && death.retry.last === null && death.retry.fatal === null && death.retry.reason === '' && Object.keys(death.retry.marks).length === 0 && death.countdown.some(t => /self-destruct/i.test(t)) && !death.countdown.some(t => /Downed by/.test(t)) && death.countdownFatal === null, JSON.stringify(death));
    const ffd = await g.ev(`(() => { campaign.cleared = STAGES.map(s => s.id); startFirefight('jungle', 3); syncMenu(); enemies = []; spawnCooldown = 1e9; player.health = 2; player.invulnTimer = 0; damagePlayer(8, attackSource('jungle-dark-elf', 'special', player.x + 200)); syncMenu(true); return { state: gameState, kind: endKind, text: [...document.querySelectorAll('.gameover-summary')].map(p => p.textContent) }; })()`);
    check('hits FIREFIGHT: an overrun run names its fatal hit too ("Downed by a Dark elf violet lance.")', ffd.kind === 'firefight' && ffd.text.includes('Downed by a Dark elf violet lance.'), JSON.stringify(ffd));
    // ---- The ravine tuning: its dinosaurs hold off, never leap from under 90, and aim; nowhere else changes.
    const rv = await g.ev(`(() => { const out = {}; campaignAt('jungle', 'hard'); at(2150, 528); player.invulnTimer = 1e9; for (const v of Object.values(encounterState)) if ('left' in v) { v.left = 15; v.next = 0; }
      let bites = 0; const starts = []; const seen = new Set();
      for (let i = 0; i < 60 * 40; i++) { keyboardKeys.clear(); updateGame(STEP_MS); if (scene) closeScene(true); for (const e of enemies) if (e.special && !seen.has(e.special)) { seen.add(e.special); if (e.special.kind !== 'pounce') { bites++; continue; } const dir = e.special.dir; starts.push(Math.round(dir > 0 ? player.x - (e.x + e.width) : e.x - (player.x + player.width))); } }
      out.starts = starts; out.tuned = enemies.filter(e => e.type === 'jungle-dinosaur').every(e => e.pounceTune?.minGap === 90);
      const perim = layout.rooms.find(r => r.id === 'relay-perimeter'); const gantry = layout.rooms.find(r => r.id === 'freight-gantry');
      out.elsewhere = [...(perim.encounters || []), ...(gantry.encounters || [])].every(s => !s.tuning) && EXPANSION['jungle-dinosaur'].pounce[0] === 4.2 && EXPANSION['jungle-dinosaur'].preferredRange === 40;
      campaign.cleared = STAGES.map(s => s.id); startFirefight('jungle', 3); out.ffUntuned = true; SETTINGS.difficulty = 'normal'; return out; })()`);
    check('hits ravine: on Hard its dinosaurs pounce from 90 units or more, never point blank (their close bites, a separate attack, aside) and carry the local tuning; other rooms, the base dinosaur and FIREFIGHT are untouched', rv.starts.length >= 3 && rv.starts.every(gap => gap >= 89) && rv.tuned && rv.elsewhere, JSON.stringify(rv));
    const dodge = await g.ev(`(() => { const out = {}; for (const [name, act] of [['stand', null], ['stepBack', 300], ['doubleJump', 250]]) {
        campaignAt('jungle', 'hard'); at(2600, 528); player.facing = 1; player.invulnTimer = 0; player.health = 100;
        const reg = layout.regions.find(k => Math.abs(k.y - 528) < 1 && k.x0 <= 2600 && k.x1 >= 2600);
        spawnEnemy({ type: 'jungle-dinosaur', points: [{ x: 2900, y: 528, region: reg.id, room: 'ravine-floor' }] }); const e = enemies.at(-1); e.x = player.x + player.width + 120; e.y = 528 - e.height; e.dir = -1; e.spawnGrace = 0; e.shootTimer = 0; e.onGround = true;
        e.pounceTune = layout.rooms.find(r => r.id === 'ravine-floor').encounters[0].tuning.pounce; e.preferredRange = e.pounceTune.holdRange;
        let t0 = null, hit = false, fired = false;
        for (let i = 0; i < 150; i++) { keyboardKeys.clear(); if (e.special && t0 === null) t0 = elapsedTime; const since = t0 === null ? -1 : elapsedTime - t0;
          if (act !== null && since >= act && since < act + 500) { if (name === 'stepBack') keyboardKeys.set('ArrowLeft', 1); if (name === 'doubleJump' && since - act < STEP_MS) pressedKeys.add('Space'); if (name === 'doubleJump' && since - act - 230 >= 0 && since - act - 230 < STEP_MS) pressedKeys.add('Space'); }
          const hp = player.health; updateGame(STEP_MS); if (player.health < hp) hit = true; if (e.special?.fired) fired = true; }
        out[name] = { hit, fired }; } SETTINGS.difficulty = 'normal'; return out; })()`);
    check('hits ravine response: a tuned pounce from 120 lands on a player who stands still, and a step back at 300 ms reaction escapes it (a double jump is timing-sensitive and not relied on)', dodge.stand.hit && dodge.stand.fired && !dodge.stepBack.hit && dodge.stepBack.fired, JSON.stringify(dodge));
    check('hits: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Phones: the markers are readable size and clear of the HUD, objective, status, comms panel and touch controls; reduced effects hold still.
    for (const [label, opts] of [['portrait 390×844', { device: 'Pixel 5', viewport: { width: 390, height: 844 } }], ['landscape 844×390', { device: 'Pixel 5', viewport: { width: 844, height: 390 } }]]) {
      for (const reducedMotion of [null, 'reduce']) {
        const m = await page({ films: false, ...opts, reducedMotion: reducedMotion || undefined });
        await m.ev(HELPERS); await m.ev(HX);
        await m.ev(`campaignAt('station'); at(1200, 528); say(['dock-orders']); showStatus('x', 'Quarantine deck sealed · eliminate 18 hostiles', { critical: true }); 1`);
        await wait(600);
        const r = await m.ev(`(() => { player.invulnTimer = 0; damagePlayer(2, attackSource('zombie', 'melee', player.x - 40)); player.invulnTimer = 0; damagePlayer(2, attackSource('robot', 'shot', player.x + 300)); player.invulnTimer = 0; damagePlayer(2, null); player.invulnTimer = 1e9;
          const field = canvas.getBoundingClientRect(); const k = field.width / width; const R = hitMarkRects();
          const css = ['-1', '0', '1'].map(sd => { const q = R[sd]; return [field.left + q.x * k, field.top + q.y * k, q.w * k, q.h * k]; });
          const boxes = [...document.querySelectorAll('#hud-strip, #story-objective-text, #story-status, #story-caption, .touch-controls button, .touch-controls [data-key]')].filter(el => !el.closest('[hidden]') && el.getBoundingClientRect().width).map(el => { const b = el.getBoundingClientRect(); return [el.id || el.textContent.trim().slice(0, 8), b.left, b.top, b.width, b.height]; });
          const hit = (a, b) => a[0] < b[1] + b[3] && a[0] + a[2] > b[1] && a[1] < b[2] + b[4] && a[1] + a[3] > b[2];
          const clashes = []; css.forEach((c, i) => boxes.forEach(b => { if (hit(c, b)) clashes.push(['-1', '0', '1'][i] + ' vs ' + b[0]); }));
          const inside = css.every(c => c[0] >= field.left - 0.5 && c[0] + c[2] <= field.right + 0.5 && c[1] >= field.top - 0.5 && c[1] + c[3] <= field.bottom + 0.5);
          // Reduced effects: the same position and opacity early and late in the marker's life.
          const pos = []; const tr = ctx.translate; ctx.translate = function (x, y) { pos.push(Math.round(x * 10) / 10 + ':' + Math.round(ctx.globalAlpha * 100)); return tr.call(this, x, y); };
          drawHitMarks(effectsReduced()); const early = pos.splice(0); for (const s of ['-1', '0', '1']) if (hitMarks[s]) hitMarks[s].at -= 500; drawHitMarks(effectsReduced()); const late = pos.splice(0); ctx.translate = tr;
          return { minPx: Math.min(...css.map(c => c[3])), clashes, inside, reduced: effectsReduced(), still: early.join() === late.join(), early, late }; })()`);
        check(`hits ${label}${reducedMotion ? ' (reduced effects)' : ''}: the left, neutral and right markers sit inside the playfield, at least 30 px tall, clear of the HUD, objective, status lane, comms panel and every touch control${reducedMotion ? '; with reduced effects they hold still (no slide or fade)' : '; with effects on they slide and fade'}`,
          r.inside && r.minPx >= 29.5 && r.clashes.length === 0 && (reducedMotion ? r.reduced && r.still : !r.still), JSON.stringify(r));
        check(`hits ${label}${reducedMotion ? ' (reduced)' : ''}: no console errors`, !m.errors.length, m.errors.join(' | '));
        await m.close();
      }
    }
  },

  // ------------------------------------------- audio: foley, jumps, comms channels, buses and cleanup
  async audio() {
    const AU = `window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.step = (n = 1) => { for (let i = 0; i < n; i++) updateGame(STEP_MS); };
      window.fx = () => window.combatAudio.fxLog.map(e => e.name);
      window.openFloor = (len = 500) => { const r = layout.regions.filter(r => r.x1 - r.x0 > len).sort((a, b) => b.y - a.y)[0]; return r; };
      window.capLines = (ids, ticks) => { closeCaption(); story.channel = null; story.voice = null; storySfxLog.length = 0; const beds = []; say(ids); for (let i = 0; i < ticks; i++) { updateCaptions(STEP_MS); const b = window.combatAudio.bed(); if (beds.at(-1)?.[0] !== b) beds.push([b, story.caption?.line.id || null]); }
        return { cues: storySfxLog.map(e => e.id), beds }; };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(AU);
    // ---- The new recipes: short, under -1 dBFS at their gains, deterministic.
    const rec = await g.ev(`(async () => { const out = {}; for (const n of window.combatAudio.fxNames()) { const a = await window.combatAudio.renderFx(n), b = await window.combatAudio.renderFx(n); out[n] = { len: +a.length.toFixed(3), peak: +a.peak.toFixed(3), same: a.hash === b.hash, hash: a.hash }; }
      for (const n of ['commsOpen', 'commsClose', 'commsSwitch', 'playbackStart', 'playbackStop']) { const a = await window.combatAudio.renderStory({ synth: n, gain: 0.2 }); out[n] = { len: +a.length.toFixed(3), peak: +a.peak.toFixed(3) }; }
      for (const n of ['alert', 'award']) { const a = await window.combatAudio.renderUi(n); out[n] = { len: +a.length.toFixed(3), peak: +a.peak.toFixed(3) }; }
      return out; })()`);
    const arenaSignals = new Set(['arcticBeacon', 'districtRelay', 'elfPowerDown', 'fleetRelay']);
    check('audio recipes: short cues, peaks under -1 dBFS, and deterministic foley and arena signals',
      Object.entries(rec).every(([name, r]) => r.len > 0 && r.len <= (arenaSignals.has(name) ? 0.5 : 0.45) && r.peak > 0.005 && r.peak < 0.89) &&
      Object.entries(rec).filter(([name]) => !/^(comms|playback|alert|award)/.test(name)).every(([, r]) => r.same), JSON.stringify(rec));
    check('audio recipes: the ground jump (boot and gear, ~0.12 s) and the air jump (suit assist, ~0.15 s) are different sounds, the air one the quieter', rec.jumpGround.hash !== rec.jumpAir.hash && rec.jumpGround.len < rec.jumpAir.len && rec.jumpAir.peak < rec.jumpGround.peak, JSON.stringify({ g: rec.jumpGround, a: rec.jumpAir }));
    // ---- Jumps sound only when they happen.
    // (The foley repeat guard runs on the audio clock, so presses are spaced in real time.)
    const J = async src => { await wait(130); return g.ev(`(() => { const take = () => { const l = fx().filter(n => /^jump/.test(n)); window.combatAudio.fxLog.length = 0; return l.join(); }; ${src} })()`); };
    await g.ev(`(() => { campaign.unlocked = STAGES.map(s => s.id); startQuickplay('station'); calm(); const r = openFloor(); feet(r.x0 + 80, r.y); step(3); window.combatAudio.fxLog.length = 0; return 1; })()`);
    const j = {};
    j.ground = await J(`pressedKeys.add('Space'); step(1); return take();`);
    j.air = await J(`step(8); pressedKeys.add('Space'); step(1); return take();`);
    j.spent = await J(`step(8); pressedKeys.add('Space'); step(1); const t = take(); for (let i = 0; i < 200 && !player.onGround; i++) step(); step(2); take(); return t;`);
    j.held = await J(`pressedKeys.add('Space'); keyboardKeys.set('Space', 1); step(40); keyboardKeys.delete('Space'); const t = take(); for (let i = 0; i < 200 && !player.onGround; i++) step(); return t;`);
    j.off = await J(`SETTINGS.sfx = false; feet(500, 528); step(2); pressedKeys.add('Space'); step(1); const t = take(); SETTINGS.sfx = true; for (let i = 0; i < 200 && !player.onGround; i++) step(); return t;`);
    check('audio jumps: a ground jump plays the boot-and-gear cue, a fresh press in the air the suit-assist pulse, a press with the air jump spent nothing (no jump, no sound); a held key sounds once, never repeating; nothing with Sound effects off', j.ground === 'jumpGround' && j.air === 'jumpAir' && j.spent === '' && j.held === 'jumpGround' && j.off === '', JSON.stringify(j));
    // ---- Comms: one open per exchange, a click per new remote voice, nothing for the same voice or a present reply; playback has its own texture.
    const c = await g.ev(`(() => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids; campaign.cleared = []; campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); if (scene) closeScene(true); calm();
      return capLines(['dock-orders', 'scuttle-time', 'dock-door', 'scuttle-time', 'dock-seal', 'dock-seal', 'analyst-log', 'dock-door'], 60 * 70); })()`);
    check('audio comms: commander, commander, a Commando reply, commander, Squad Leader ×2, a recording, a reply → open once, no cue for the same voice or the present reply, one click when the Squad Leader takes the channel, the radio closes as the recording starts (its own start and stop), and nothing more', c.cues.join() === 'radio-in,comms-switch,radio-out,playback-start,analyst-signature,playback-stop', JSON.stringify(c.cues));
    check('audio comms beds: a faint carrier bed under remote lines (one bed across both remote voices), tape texture under the recording, dry (none) under the Commando, none once the exchange ends', JSON.stringify(c.beds.map(b => b[0])) === JSON.stringify(['radio', null, 'radio', 'recording', null]), JSON.stringify(c.beds));
    const gap = await g.ev(`(() => { closeCaption(); story.channel = null; storySfxLog.length = 0; say(['dock-orders']); for (let i = 0; i < 60 * 9; i++) updateCaptions(STEP_MS); say(['scuttle-time']); for (let i = 0; i < 60 * 9; i++) updateCaptions(STEP_MS); return storySfxLog.map(e => e.id); })()`);
    check('audio comms: a line queued within a moment of the last keeps the channel; one after a real pause closes and reopens it', gap.join() === 'radio-in,radio-out,radio-in,radio-out', gap.join());
    const quiet = await g.ev(`(() => { SETTINGS.sfx = false; const r = capLines(['dock-orders', 'analyst-log'], 60 * 3); const shown = !captionBox.hidden && captionBox.textContent.length > 20; SETTINGS.sfx = true; return { ...r, shown }; })()`);
    check('audio comms: with Sound effects off the captions still show in full, and no comms cue or bed plays', quiet.shown && quiet.cues.length === 0 && quiet.beds.every(b => b[0] === null), JSON.stringify(quiet));
    // ---- Levels are independent; caps hold; tells have their own group (once the cue bank has decoded).
    await g.page.waitForFunction(() => window.__ev(`Boolean(window.combatAudio.source('zombieAttack'))`), null, { timeout: 20000 });
    const lv = await g.ev(`(() => { const out = {}; const m0 = SETTINGS.musicLevel, s0 = SETTINGS.sfxLevel; SETTINGS.sfxLevel = 1; applySfxLevel(); out.sfx = window.combatAudio.level(); out.music = SETTINGS.musicVolume * AUDIO_LEVELS[SETTINGS.musicLevel];
      SETTINGS.musicLevel = 0; applySfxLevel(); out.sfxAfterMusic = window.combatAudio.level(); SETTINGS.musicLevel = m0; SETTINGS.sfxLevel = s0; applySfxLevel(); out.restored = window.combatAudio.level(); return out; })()`);
    check('audio levels: the Sound effects level sets the effects master only, and the Music level leaves it alone', Math.abs(lv.sfx - 0.35) < 1e-6 && lv.sfxAfterMusic === lv.sfx && lv.restored === 1, JSON.stringify(lv));
    const caps = await g.ev(`(() => { const out = {}; window.combatAudio.stop(); for (let i = 0; i < 9; i++) window.combatAudio.play('zombieAttack', 'enemy', 0.3); out.enemy = window.combatAudio.voices('enemy');
      out.warn = window.combatAudio.play('zombieWarn', 'enemy', 0.3); for (let i = 0; i < 4; i++) window.combatAudio.play('zombieAttack', 'enemy', 0.3); out.tell = window.combatAudio.voices('tell');
      for (const n of ['pickupAmmo', 'pickupGold', 'pickupHealth']) window.combatAudio.playFx(n); out.pickup = window.combatAudio.fxVoices('pickup');
      out.gap = [window.combatAudio.playFx('suitHit'), window.combatAudio.playFx('suitHit')]; window.combatAudio.stop(); out.after = window.combatAudio.voices() + window.combatAudio.fxVoices(); return out; })()`);
    check('audio caps: enemy cues hold at 6; a tell lives in its own group so later attacks never cut it; pickups hold at 2; a second suit hit within 120 ms is dropped; stop() clears everything', caps.enemy === 6 && caps.warn && caps.tell === 1 && caps.pickup <= 2 && caps.gap.join() === 'true,false' && caps.after === 0, JSON.stringify(caps));
    const duck = await g.ev(`(() => { tellDuckUntil = 0; const before = musicDuck(); playCueAt(player.x + 120, player.y + 20, 'zombieWarn', 'Warn'); return { before, during: musicDuck(), tell: MUSIC_DUCK.tell }; })()`);
    check('audio tells: a tell near the player dips the music (and the gun bus) for its windup', duck.before === 1 && duck.during === duck.tell, JSON.stringify(duck));
    // ---- Skip, pause/resume and a hidden tab leave nothing playing.
    const sk = await g.ev(`(() => { const out = {}; closeCaption(); story.channel = null; say(['dock-orders']); updateCaptions(STEP_MS); out.bed = window.combatAudio.bed();
      // (Escape on an open line is Skip; the pause comes from losing focus here.)
      autoPause(); out.paused = [gameState, window.combatAudio.bed(), window.combatAudio.storyVoices()]; handleMenuInput({ key: 'Escape' }); updateGame(STEP_MS); out.resumed = [gameState, window.combatAudio.bed()];
      openScene('docking'); out.scene = window.combatAudio.storyVoices(); closeScene(true); out.skipped = [window.combatAudio.storyVoices(), window.combatAudio.bed()]; return out; })()`);
    check('audio skip/pause: pausing cuts the comms bed and story cues, resuming brings the bed back under the line; Skip on a scene stops every scene cue and bed', sk.bed === 'radio' && sk.paused[0] === 'menu' && sk.paused[1] === null && sk.paused[2] === 0 && sk.resumed.join() === 'play,radio' && sk.scene > 0 && sk.skipped.join() === '0,', JSON.stringify(sk));
    await g.ev(`closeCaption(); story.channel = null; say(['dock-orders']); updateCaptions(STEP_MS); window.combatAudio.playFx('pickupGold'); 1`);
    await g.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
    const hid = await g.ev(`({ bed: window.combatAudio.bed(), story: window.combatAudio.storyVoices(), fx: window.combatAudio.fxVoices(), ui: window.combatAudio.uiVoices(), play: window.combatAudio.playFx('pickupAmmo') })`);
    await g.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
    check('audio hidden tab: the bed, story, foley and interface cues all stop, and none start while hidden', hid.bed === null && hid.story === 0 && hid.fx === 0 && hid.ui === 0 && hid.play === false, JSON.stringify(hid));
    check('audio: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Before a gesture: nothing. Missing audio files: everything carries on, foley and comms are synthesized.
    {
      const b = await page({ boot: false });
      const r = await b.ev(`({ fx: window.combatAudio.playFx('jumpGround'), story: window.combatAudio.playStory('radio-in', { synth: 'commsOpen' }) })`);
      check('audio unlock: no foley or comms cue plays before a gesture unlocks audio', r.fx === false && r.story === false, JSON.stringify(r));
      await b.close();
    }
    {
      const m = await page({ films: false, block: ['**/assets/audio/**', '**/*.mp3'] });
      await m.ev(HELPERS); await m.ev(AU);
      await wait(1500);
      const r = await m.ev(`(() => { campaign.unlocked = STAGES.map(s => s.id); startQuickplay('station'); calm(); const f = openFloor(); feet(f.x0 + 80, f.y); step(2); window.combatAudio.fxLog.length = 0; pressedKeys.add('Space'); step(1);
        const jump = fx().join(); const src = window.combatAudio.source('pistolFire'); playShot('pistol'); damagePlayer(1); step(30);
        const ids = STAGES.map(st => st.id); campaign.cleared = []; campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); if (scene) closeScene(true); calm(); const cap = capLines(['dock-orders'], 30);
        return { jump, src, cap: cap.cues, shown: !captionBox.hidden, state: gameState }; })()`);
      check('audio missing files: with every MP3 blocked the game plays on: jumps and comms are synthesized, combat cues fall silent (no bank), captions show, no errors', r.jump === 'jumpGround' && r.src === null && r.cap.join() === 'radio-in' && r.shown && r.state === 'play', JSON.stringify(r));
      check('audio missing files: no console errors beyond the blocked loads', !m.errors.filter(e => !/Failed to load|ERR_FAILED|net::/.test(e)).length, m.errors.join(' | '));
      await m.close();
    }
  },

  // ------------------------------------------- level art: room decor, art sets, the Squad Leader
  async storyFieldArt() {
    const g = await page({ films: false });
    const result = await g.ev(`(async () => {
      const fields = {};
      for (const stage of STAGES) {
        await warmStageArt(stage.id);
        startStage('campaign', stage.id, 18, defaultLoadout());
        if (scene) closeScene(true);
        closeCaption();
        const rows = layout.rooms.flatMap(room => room.decor || []).filter(d => typeof d[1] === 'string' && d[1].startsWith('field:'));
        fields[stage.id] = [rows.length, rows.every(d => {
          const art = decorSource(d[1]);
          const [x, y, w, h] = art?.rect || [];
          return w > 0 && h > 0 && x + w <= art.image.naturalWidth && y + h <= art.image.naturalHeight;
        })];
      }
      startStage('campaign', 'jungle', 18, defaultLoadout());
      if (scene) closeScene(true);
      closeCaption();
      SETTINGS.effects = 'full';
      const bed = layout.rooms.flatMap(room => room.decor || []).find(d => d[5]?.grass);
      const [ , , left, base] = bed;
      const enemy = { type: 'jungle-dinosaur', x: left + 55, y: base - 44, width: 32, height: 32,
        health: 9, maxHealth: 9, spawnGrace: 0, shootTimer: 0, onGround: true, hitTimer: 0 };
      player.y = enemy.y; player.x = enemy.x - 250;
      updateGrassReveal(enemy);
      const hides = enemy.grassHidden && !enemy.grassRevealed;
      updateSpecial(enemy, STEP_MS, true, -90, 90, 0);
      const gated = !enemy.special;
      const box = { x: left, y: base - bed[4], width: bed[5].w, height: bed[4] };
      enemies = [enemy];
      const grassStays = !occluderCovers(box, true);
      player.x = enemy.x - 130;
      updateGrassReveal(enemy);
      const reveals = !enemy.grassHidden && enemy.grassRevealed && enemy.grassBed === bed &&
        enemy.spawnGrace >= GRASS_REVEAL_MS && occluderCovers(box, true) && Boolean(decorSource('field:grass-parted'));
      player.x -= 180;
      updateGrassReveal(enemy);
      const remainsVisible = !enemy.grassHidden;
      SETTINGS.effects = 'reduced';
      const fallbackEnemy = { ...enemy, grassHidden: false, grassRevealed: false };
      updateGrassReveal(fallbackEnemy);
      const reduced = !fallbackEnemy.grassHidden;
      const arena = {};
      for (const stage of STAGES) {
        const mission = FF.generate(stage.id, 18);
        const source = new Set(SpaceMissions[stage.id].rooms.map(r => r.id));
        arena[stage.id] = {
          count: mission.rooms.length, width: mission.world.width,
          reuse: mission.rooms.every(r => source.has(r.sourceRoom)),
          field: mission.rooms.some(r => r.decor.some(d => typeof d[1] === 'string' && d[1].startsWith('field:'))),
          grass: mission.rooms.some(r => r.decor.some(d => d[5]?.grass)),
          withoutLocks: mission.connectors.length === 0 && mission.rooms.every(r => !r.anchors && !r.zones)
        };
      }
      return { fields, hides, gated, grassStays, reveals, remainsVisible, reduced, arena };
    })()`);
    check('story field art: every authored campaign has four or more staged props with valid atlas bounds',
      Object.values(result.fields).every(([count, valid]) => count >= 4 && valid), JSON.stringify(result.fields));
    check('jungle grass: dormant dinos stay concealed, part the blades with attack grace, and remain revealed',
      result.hides && result.gated && result.grassStays && result.reveals && result.remainsVisible && result.reduced, JSON.stringify(result));
    check('FIREFIGHT revisits: four expanded arenas use campaign rooms and field art, with grass on the Jungle floor and no story locks',
      Object.values(result.arena).every(r => r.count === 7 && r.width === 4200 && r.reuse && r.field && r.withoutLocks) && result.arena.jungle.grass,
      JSON.stringify(result.arena));
    check('story field art: no runtime errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  async levelart() {
    const LA = `window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids; campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      window.frame = () => { drawGame(); };
      window.pieces = () => { let n = 0; const f = drawDecorPiece; drawDecorPiece = (b, a) => { n++; return f(b, a); }; drawGame(); drawDecorPiece = f; return n; };
      window.at = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(LA);
    // ---- Sets load with their destination: nothing new on the title screen.
    const sets = /assets\/environments\/(industrial\/props|cyberpunk-city\/strips|desert-temple-ruins\/strips)\.webp|squad-leader\.webp/;
    check('level art: no prop atlas, strip set or Squad Leader sheet is requested on the title screen', !g.requests.some(u => sets.test(u)), g.requests.filter(u => sets.test(u)).join());
    await g.ev(`campaignAt('desert'); 1`);
    await wait(400);
    const early = g.requests.filter(u => sets.test(u)).map(u => u.replace(/.*assets\//, '').replace(/\?.*/, ''));
    check('level art: entering the Ruins requests the Ruins strips only (no industrial props, no Squad Leader)', early.length === 1 && /desert-temple-ruins\/strips/.test(early[0]), early.join());
    await g.ev(`campaignAt('station'); 1`); await g.page.waitForFunction(() => window.__ev('Boolean(artSets["industrial-props"] && leaderArt)'), null, { timeout: 10000 });
    check('level art: entering the Station loads the industrial props and the Squad Leader', await g.ev(`Boolean(artSets['industrial-props'] && leaderArt)`));
    // ---- Every mission draws its decor; set dressing is data, the same on every retry.
    const missions = {};
    for (const [id, x, y] of [['station', 3420, 388], ['jungle', 5380, 528], ['cyber', 2700, 388], ['desert', 2250, 388]]) {
      await g.ev(`campaignAt('${id}'); warmStageArt('${id}'); 1`);
      await g.page.waitForFunction(id => window.__ev(`(STAGE_SETS['${id}'] || []).every(k => artSets[k])`), id, { timeout: 15000 });
      missions[id] = await g.ev(`(() => { at(${x}, ${y}); const n = pieces(); const decor = JSON.stringify(layout.rooms.map(r => r.decor || null)); const seeded = decorations.length;
        retryStage(); if (scene) closeScene(true); calm(); at(${x}, ${y}); const again = JSON.stringify(layout.rooms.map(r => r.decor || null));
        return { n, same: decor === again, seeded, rooms: layout.rooms.filter(r => r.decor?.length).length, of: layout.rooms.length }; })()`);
    }
    check('level art: every campaign mission draws its rooms\' set pieces at a framed spot, every room has decor, and none use the old seeded floor props', Object.values(missions).every(m => m.n >= 3 && m.rooms === m.of && m.seeded === 0), JSON.stringify(missions));
    check('level art: room decor is identical after a retry (placement is room data, not a roll)', Object.values(missions).every(m => m.same));
    const qp = await g.ev(`(() => { startQuickplay('cyber'); calm(); const q = decorations.length; startFirefight('jungle', 7); calm(); return { q, ff: decorations.length, rooms: layout.rooms.filter(room => room.sourceRoom && room.decor?.length).length, authored: Boolean(layout.authored) }; })()`);
    check('level art: Quickplay uses seeded kit props and the FIREFIGHT revisit draws authored room decor', qp.q > 0 && qp.ff === 0 && qp.rooms >= 5 && qp.authored, JSON.stringify(qp));
    // ---- Front occluders ease out over the player or a live enemy, and back.
    await g.page.waitForFunction(() => window.__ev('Boolean(envArt["jungle-planet"]?.objects)'), null, { timeout: 15000 });
    const fade = await g.ev(`(() => { campaignAt('jungle'); const room = layout.rooms.find(r => r.id === 'canopy'); const d = room.decor.find(e => e[0] === 'front');
      const reg = layout.regions.find(k => Math.abs(k.y - 248) < 1 && k.x0 <= d[2] + 10 && k.x1 >= d[2] + 60);
      at(d[2] + 160, 248); frame(); const clear = occluderFade.get(d) ?? 1;
      const box = { x: d[2], y: d[3], width: 92, height: d[4] };
      const fake = { x: d[2] + 20, y: 248 - 40, width: 32, height: 40, health: 3 }; enemies = [fake]; const byEnemy = occluderCovers(box); fake.health = 0; const byDead = occluderCovers(box); enemies = [];
      at(d[2] + 30, 248); const e = byEnemy && !byDead;
      const t0 = performance.now(); let first = null; for (let i = 0; i < 12; i++) { const t = t0 + i * 16; occluderFade.set('__t', t - 16); const n = performance.now; performance.now = () => t; frame(); performance.now = n; if (first === null) first = occluderFade.get(d); }
      const covered = occluderFade.get(d); enemies = []; return { clear: +clear.toFixed(2), first: +first.toFixed(2), covered: +covered.toFixed(2), enemy: Boolean(e) }; })()`);
    check('level art: a front-layer vine eases to see-through over the player (not a pop) and is opaque when clear; a live enemy under it counts as covered, a dead one does not', fade.enemy && fade.clear > 0.9 && fade.first > 0.4 && fade.covered < 0.4, JSON.stringify(fade));
    // ---- The breach handoff: the Squad Leader at the quarantine bulkhead, his poses on his own lines.
    const ld = await g.ev(`(() => { campaignAt('station'); at(900, 528); const poses = []; let shown = false;
      for (let i = 0; i < 60 * 24 && !(poses.includes('go') && !ambient.length); i++) { enemies = []; updateGame(STEP_MS); const st = ambient.find(a => a.id === 'breach-handoff'); const a = st && st.actors.leader;
        if (a?.visible) { shown = true; const cap = story.caption?.line.id || ''; const tag = a.pose + (cap.startsWith('breach-') ? '@' + cap : ''); if (poses.at(-1) !== tag) poses.push(tag); } }
      return { shown, poses, fired: story.fired.has('breach'), log: stageLog.filter(l => l.id === 'breach-handoff') }; })()`);
    check('level art: the breach handoff stages the Squad Leader at the quarantine door, braced on "Breach!" and signalling on "Go", then he steps back out', ld.shown && ld.poses.includes('brace@breach-hold') && ld.poses.includes('go@breach-go') && ld.log.some(l => l.ended), JSON.stringify(ld));
    check('level art: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Missing art: the new sheets blocked. Rooms draw with kit art, the breach lines stay radio, nothing throws.
    {
      const m = await page({ films: false, block: ['**/assets/environments/industrial/**', '**/assets/environments/cyberpunk-city/strips.webp', '**/assets/environments/desert-temple-ruins/strips.webp', '**/assets/environments/field-details/*.webp', '**/assets/sprites/squad-leader/**'] });
      await m.ev(HELPERS); await m.ev(LA);
      const out = await m.ev(`(() => { const r = {}; for (const id of ['station', 'jungle', 'cyber', 'desert']) { campaignAt(id); warmStageArt(id); } return 1; })()`);
      await wait(2500);
      const miss = await m.ev(`(() => { const r = {}; for (const [id, x, y] of [['station', 3420, 388], ['jungle', 5380, 528], ['cyber', 2700, 388], ['desert', 2250, 388]]) { campaignAt(id); at(x, y); r[id] = pieces(); }
        campaignAt('station'); at(900, 528); const seen = []; for (let i = 0; i < 60 * 14; i++) { enemies = []; updateGame(STEP_MS); const c = story.caption?.line.id; if (c && seen.at(-1) !== c) seen.push(c); }
        return { r, sets: Object.keys(artSets), leader: Boolean(leaderArt), seen, log: stageLog.filter(l => l.id === 'breach-handoff'), kit: Boolean(envArt['jungle-planet']?.objects) }; })()`);
      check('level art: with the new sheets missing, no new-set piece draws (kit pieces still can), the kit art stays, and the breach lines play as radio with no actor', miss.sets.length === 0 && !miss.leader && miss.r.station === 0 && miss.kit && miss.seen.includes('breach-hold') && miss.seen.includes('breach-go') && miss.log.some(l => l.fallback === 'actor art'), JSON.stringify(miss));
      check('level art (missing sheets): no console errors', !m.errors.filter(e => !/Failed to load resource/.test(e)).length, m.errors.join(' | '));
      await m.close();
    }
    // ---- Reduced motion: lights hold still, power runs show still taps, occluders cut.
    {
      const r = await page({ films: false, reducedMotion: 'reduce' });
      await r.ev(HELPERS); await r.ev(LA);
      await r.ev(`campaignAt('station'); warmStageArt('station'); 1`);
      await r.page.waitForFunction(() => window.__ev('Boolean(artSets["industrial-props"])'), null, { timeout: 10000 });
      const still = await r.ev(`(() => { at(5560, 108); const snap = () => { const calls = []; const f = ctx.drawImage; ctx.drawImage = function (...a) { if (a[0] && a[0].width === 64 && a[0].height === 64) calls.push([a[1], a[2], a[3], +ctx.globalAlpha.toFixed(3)].join()); return f.apply(this, a); }; const n = performance.now; const t = window.__t = (window.__t || 1000) + 777; performance.now = () => t; drawGame(); performance.now = n; ctx.drawImage = f; return calls.join('|'); };
        const a = snap(), b = snap(); return { same: a === b, n: a.split('|').length }; })()`);
      check('level art: under reduced motion, lights and power-run taps are identical frame to frame (no flicker, pulse or travel)', still.same && still.n > 3, JSON.stringify(still));
      check('level art (reduced motion): no console errors', !r.errors.length, r.errors.join(' | '));
      await r.close();
    }
  },

  // ------------------------------------------- double jump and encounter roles
  async airjump() {
    const AJ = `window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      window.step = (n = 1) => { for (let i = 0; i < n; i++) updateGame(STEP_MS); };
      window.press = k => { pressedKeys.add(k); };
      // A clear stretch of floor at least 'len' long on the lowest deck.
      window.openFloor = (len = 500) => { const r = layout.regions.filter(r => r.x1 - r.x0 > len).sort((a, b) => b.y - a.y)[0]; for (const o of obstacles.filter(o => o.role === 'cover' && o.x < r.x0 + len && o.x + o.width > r.x0 && Math.abs(o.y + o.height - r.y) < 2)) obstacles.splice(obstacles.indexOf(o), 1); return r; };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(AJ);
    // ---- Keyboard: one fresh press in the air, a smaller impulse, lateral speed kept, held and repeated presses ignored.
    const k = await g.ev(`(() => { campaign.unlocked = STAGES.map(s => s.id); startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; const r = openFloor(); feet(r.x0 + 60, r.y); step(3);
      jumpEvents.length = 0; const e0 = 0; keyboardKeys.set('ArrowRight', 1); step(20); const vxRun = player.vx;
      press('Space'); keyboardKeys.set('Space', 1); step(1); const ground = player.vy;
      step(8); const vxAir = player.vx; const holdOnly = player.vy; step(1); const heldNoAir = player.vy > holdOnly - 0.5;   // still held: no new press
      press('Space'); step(1); const air = player.vy; const fx = airJumpFx.length;
      for (let i = 0; i < 5; i++) { press('Space'); step(2); }
      const ev = jumpEvents.slice(e0).map(e => e.kind);
      keyboardKeys.delete('Space'); let landed = 0; for (let i = 0; i < 200 && !player.onGround; i++) step(); landed = player.onGround;
      const left = airJumpsLeft; keyboardKeys.delete('ArrowRight');
      return { ground: +ground.toFixed(2), air: +air.toFixed(2), vxRun: +vxRun.toFixed(2), vxAir: +vxAir.toFixed(2), heldNoAir, fx, ev, landed, left }; })()`);
    check('double jump keyboard: Space jumps (vy −8); a fresh press in the air jumps again with a smaller impulse (−5); a held key and five more taps add nothing; run speed is kept; the thruster ring shows; a landing recharges it; ground and air sound events are separate', k.ground < -7.5 && k.air <= -4.5 && k.air > -5.5 && Math.abs(k.vxAir - k.vxRun) < 0.6 && k.heldNoAir && k.fx === 1 && k.ev.join() === 'jump-ground,jump-air' && k.landed && k.left === 1, JSON.stringify(k));
    // ---- Coyote time and buffering kept: a press just after walking off a ledge is the ground jump; a buffered press before landing jumps on landing.
    const c = await g.ev(`(() => { const out = {}; startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9;
      const ledge = layout.regions.filter(r => r.y < 520 && r.x1 - r.x0 > 120).sort((a, b) => b.y - a.y)[0]; feet(ledge.x1 - 34, ledge.y); step(2);
      keyboardKeys.set('ArrowRight', 1); let off = 0; for (let i = 0; i < 40 && player.onGround; i++) { step(); off++; } jumpEvents.length = 0; const e0 = 0; press('Space'); step(1); keyboardKeys.delete('ArrowRight');
      out.coyote = jumpEvents.slice(e0).map(e => e.kind).join(); out.vy = +player.vy.toFixed(2);
      // Falling onto the floor, Space pressed ~3 ticks before touchdown: a buffered ground jump, not an air jump.
      const r = openFloor(); feet(r.x0 + 100, r.y - 120); player.onGround = false; airJumpsLeft = 0; let t = 0; for (; t < 200; t++) { if (player.y + player.height > r.y - 6 && player.vy > 0) break; step(); }
      jumpEvents.length = 0; const e1 = 0; press('Space'); for (let i = 0; i < 8; i++) step(); out.buffered = jumpEvents.slice(e1).map(e => e.kind).join();
      return out; })()`);
    check('double jump keeps coyote time (a press just after walking off is a full ground jump) and the jump buffer (a press before touchdown jumps on landing)', c.coyote === 'jump-ground' && c.vy < -7 && c.buffered === 'jump-ground', JSON.stringify(c));
    // ---- No recharge from ladders, walls, pause or scenes; low ceilings stop it cleanly.
    const x = await g.ev(`(() => { const out = {}; campaignAt('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9;
      const lad = ladders.find(l => l.bottom - l.top > 100); feet(lad.x + lad.width / 2 - 16, lad.bottom); step(2); press('Space'); step(6); press('Space'); step(1); const spent = airJumpsLeft;
      keyboardKeys.set('ArrowUp', 1); for (let i = 0; i < 20 && !player.isClimbing; i++) step(); const climbing = player.isClimbing; step(10); const onLadder = airJumpsLeft; keyboardKeys.delete('ArrowUp');
      keyboardKeys.set('ArrowRight', 1); step(2); keyboardKeys.delete('ArrowRight'); const offLadder = { left: airJumpsLeft, ground: player.onGround, climbing: player.isClimbing };
      out.ladder = { spent, climbing, onLadder, offLadder };
      // A wall: jump into it with the air jump spent; touching it never recharges.
      const r = openFloor(500); const wall = { x: r.x0 + 200, y: r.y - 300, width: 30, height: 300, role: 'wall' }; obstacles.push(wall);
      feet(Math.min(wall.x - 40, r.x1 - 40), r.y); step(2); keyboardKeys.set('ArrowRight', 1); press('Space'); step(4); press('Space'); step(1); const wallSpent = airJumpsLeft; step(10); out.wall = { spent: wallSpent, touching: airJumpsLeft, airborne: !player.onGround }; keyboardKeys.delete('ArrowRight');
      for (let i = 0; i < 200 && !player.onGround; i++) step(); obstacles.splice(obstacles.indexOf(wall), 1);
      // Pause and resume mid-air: still spent until the landing.
      const f = openFloor(); feet(f.x0 + 80, f.y); step(2); press('Space'); step(5); press('Space'); step(1); handleMenuInput({ key: 'Escape' }); const paused = gameState; handleMenuInput({ key: 'Escape' }); out.pause = { paused, after: airJumpsLeft, airborne: !player.onGround };
      for (let i = 0; i < 200 && !player.onGround; i++) step();
      return out; })()`);
    check('double jump: a ladder grab and step-off, a wall contact, and pause/resume never recharge the air jump (only a landing does)', x.ladder.spent === 0 && x.ladder.climbing && x.ladder.onLadder === 0 && x.wall.spent === 0 && x.wall.touching === 0 && x.pause.paused === 'menu' && x.pause.after === 0 && x.pause.airborne, JSON.stringify(x));
    const lc = await g.ev(`(() => { campaignAt('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; const duct = layout.rooms.find(r => r.id === 'service-crawlway');
      feet(duct.x0 + 300, duct.floor); step(2); const ceiling = 482; let minTop = Infinity, stuck = false; press('Space'); step(3); press('Space');
      for (let i = 0; i < 80; i++) { step(); minTop = Math.min(minTop, player.y); if (obstacles.some(o => rectIntersect(player, o))) stuck = true; } return { minTop: Math.round(minTop), ceiling, stuck, ground: player.onGround, jumps: jumpEvents.slice(-2).map(e => e.kind) }; })()`);
    check('double jump under a low ceiling (the 46-unit service crawlway): the head stops at the duct roof, never inside a solid, and the player lands', lc.minTop >= lc.ceiling - 0.5 && !lc.stuck && lc.ground && lc.jumps.join() === 'jump-ground,jump-air', JSON.stringify(lc));
    // ---- No gate is bypassed: at every encounter seal of every mission, run and double-jump at it for 4 s from both of its floors.
    const gates = await g.ev(`(() => { const out = []; for (const id of ['station', 'jungle', 'cyber', 'desert']) { campaignAt(id); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 1e9;
        for (const conn of layout.connectors.filter(k => k.lock)) { const [x, top, bottom] = conn.at; const solid = window.SpaceStation.gateSolid(layout.solids, x, top, bottom, { door: conn.id });
          story.locks = [{ id: conn.id, label: 'probe', solid, lock: true }]; obstacles = [...layout.solids, ...story.closedDoors.map(d => d.solid), solid];
          for (const side of [-1, 1]) { const r = layout.regions.find(g => Math.abs(g.y - bottom) < 1 && (side < 0 ? g.x1 >= x - 1 && g.x0 < x - 40 : g.x0 <= x + 17 && g.x1 > x + 56)); if (!r) continue;
            feet(side < 0 ? x - 48 : x + 32, bottom); const startSide = Math.sign(player.x + 16 - (x + 8)); let crossed = false;
            for (let i = 0; i < 240; i++) { keyboardKeys.set(side < 0 ? 'ArrowRight' : 'ArrowLeft', 1); if (i % 24 === 0) press('Space'); if (i % 24 === 9) press('Space'); updatePlayer(STEP_MS); if (Math.sign(player.x + 16 - (x + 8)) !== startSide && player.x + 32 > x && player.x < x + 16 === false) crossed = true; }
            keyboardKeys.clear(); out.push({ id: id + ':' + conn.id + (side < 0 ? '>' : '<'), crossed }); } }
        story.locks = []; } return out; })()`);
    check(`double jump: running and double-jumping at every encounter seal in all four missions from either floor (${gates.length} attempts) never gets past it`, gates.length >= 16 && gates.every(gg => !gg.crossed), JSON.stringify(gates.filter(gg => gg.crossed)));
    // ---- All modes.
    const modes = await g.ev(`(() => { const out = {}; const trial = () => { enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; const r = openFloor(); feet(r.x0 + 80, r.y); step(2); jumpEvents.length = 0; press('Space'); step(6); press('Space'); step(1); const k = jumpEvents.map(e => e.kind).join(); for (let i = 0; i < 200 && !player.onGround; i++) step(); return k; };
      campaignAt('station'); out.campaign = trial(); campaign.unlocked = STAGES.map(s => s.id); startQuickplay('cyber'); out.quickplay = trial(); campaign.cleared = STAGES.map(s => s.id); startFirefight('jungle', 5); out.firefight = trial(); return out; })()`);
    check('double jump works the same in Campaign, Quickplay and FIREFIGHT', Object.values(modes).every(v => v === 'jump-ground,jump-air'), JSON.stringify(modes));
    // ---- Enemy roles: a Sentry facing cover takes a spot with a clear line; decisions are bounded; HP and damage are as before.
    const role = await g.ev(`(() => { startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 1e9; const r = openFloor(900); const out = {};
      const run = (ex, crate) => { enemies = []; feet(r.x0 + 100, r.y); if (crate) obstacles.push(crate);
        spawnEnemy({ type: 'robot', points: [{ x: r.x0 + 760, y: r.y, region: r.id, room: 'x' }] }); const e = enemies.at(-1); e.x = ex; e.spawnGrace = 0; e.shootTimer = 1e9;
        let calls = 0; const fs = firingSpot; firingSpot = (a, b) => { calls++; return fs(a, b); }; const xs = [];
        for (let i = 0; i < 60 * 4; i++) { player.x = r.x0 + 100; player.vx = 0; updateGame(STEP_MS); xs.push(e.x); }
        firingSpot = fs; if (crate) obstacles.splice(obstacles.indexOf(crate), 1);
        return { calls, holds: !!e.holdPos, range: Math.round(e.x + e.width / 2 - (r.x0 + 116)), minX: Math.round(Math.min(...xs) - r.x0), line: firstSolidAlong(e.x + e.width / 2, r.x0 + 116, e.y + e.height / 2 - 1) === null }; };
      out.close = run(r.x0 + 230);
      out.blocked = run(r.x0 + 420, { x: r.x0 + 250, y: r.y - 30, width: 30, height: 30, role: 'cover' });
      // A perch on a 48-unit block: inside the attack's own height band, but above the player's level shots.
      enemies = []; feet(r.x0 + 100, r.y); const block = { x: r.x0 + 300, y: r.y - 48, width: 110, height: 48, role: 'wall' }; obstacles.push(block);
      spawnEnemy({ type: 'robot', points: [{ x: r.x0 + 760, y: r.y, region: r.id, room: 'x' }] }); const elf = enemies.at(-1); elf.x = r.x0 + 330; elf.y = block.y - elf.height;
      out.perch = firingSpot(elf, { x0: block.x, x1: block.x + block.width }); obstacles.splice(obstacles.indexOf(block), 1); enemies = [];
      return out; })()`);
    check('enemy roles: a Sentry on a perch the player\u2019s level shots can\u2019t reach (a 48-unit block) gets no firing spot there', role.perch && role.perch.los === false, JSON.stringify(role.perch));
    check('enemy roles: a Sentry too close backs off to a firing spot near its preferred range with a clear line and holds it; one whose lane is blocked by a crate it can\'t cross never walks into it or past the player; it re-decides at most about once a second (≤ 5 decisions in 4 s)', role.close.line && role.close.holds && role.close.range > 180 && role.close.range < 300 && role.blocked.minX >= 280 && role.close.calls <= 5 && role.close.calls >= 2 && role.blocked.calls <= 5, JSON.stringify(role));
    const stag = await g.ev(`(() => { startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 1e9; const r = openFloor(700); feet(r.x0 + 300, r.y);
      for (const [t, dx] of [['zombie', 60], ['zombie', -60], ['robot', 250]]) { spawnEnemy({ type: t, points: [{ x: r.x0 + 300 + (dx > 0 ? 300 : -260), y: r.y, region: r.id, room: 'x' }] }); const e = enemies.at(-1); e.x = r.x0 + 300 + dx; e.spawnGrace = 0; e.shootTimer = 0; e.encounter = 'probe#0'; }
      const starts = [], overlapRangedMelee = []; const prev = new Map();
      for (let i = 0; i < 60 * 6; i++) { player.x = r.x0 + 300; player.vx = 0; player.health = 1e9; updateGame(STEP_MS);
        for (const e of enemies) { const w = e.windupTimer > 0 || e.queuedShot; if (w && !prev.get(e)) starts.push([e.type, Math.round(elapsedTime)]); prev.set(e, w); }
        const melee = enemies.some(e => e.type === 'zombie' && (e.windupTimer > 0 || e.attackTimer > 115)); const robotStarts = starts.at(-1) && starts.at(-1)[0] === 'robot' && starts.at(-1)[1] === Math.round(elapsedTime); if (melee && robotStarts) overlapRangedMelee.push(Math.round(elapsedTime)); }
      const gaps = starts.slice(1).map((s, i) => s[1] - starts[i][1]); return { starts: starts.slice(0, 8), minGap: Math.min(...gaps), overlap: overlapRangedMelee.length }; })()`);
    check('enemy roles: in a mixed group (two Breach Infantry and a Sentry) attacks start at least 550 ms apart on Normal, and the Sentry never starts its brace while an infantry strike is under way', stag.starts.length >= 3 && stag.minGap >= 540 && stag.overlap === 0, JSON.stringify(stag));
    const flank = await g.ev(`(() => { campaignAt('cyber'); enemies = []; spawnCooldown = 1e9; const out = [];
      // Every region pair with two different first moves: a primary route and a flank route of similar length.
      let pairs = 0, found = null; for (const a of layout.regions) for (const b of layout.regions) { if (a === b) continue; const p = navRoute(a, b); if (!p) continue; const q = navRoute(a, b, true, p.edge); if (q && q.depth <= p.depth + 2) { pairs++; if (!found) found = { a, b, p, q }; } }
      return { pairs, differ: found ? found.p.edge !== found.q.edge : false }; })()`);
    check('enemy roles: CyberCity offers flank routes (pairs of decks with a second way of similar length), and a flanker’s first move differs from the primary route', flank.pairs > 0 && flank.differ, JSON.stringify(flank));
    const stats = await g.ev(`JSON.stringify([RANGED, CLOSE_ATTACK, Object.fromEntries(Object.entries(EXPANSION).map(([k, v]) => [k, [v.health, v.damage]]))])`);
    check('enemy roles: the updated health values preserve damage, Sentry plating, vent, and pressure', stats === JSON.stringify([{ robot: { windup: 560, speed: 4.1, damage: 8, recovery: 1900, hold: 520, laneBand: 70, armor: { front: 0.5, brace: 0.35, vent: 1.5, ventMs: 1100 }, pressure: { step: 40, min: 130 } }, alien: { windup: 300, speed: 5.1, damage: 6, volley: 2, volleyGap: 200, recovery: 2200, minRange: 90, reposition: 700 } }, { zombie: { windup: 320, range: 72, rush: 3.6, strike: 320, recovery: 780, whiff: 720 }, ghost: { windup: 440, range: 50, rush: 1.55, strike: 200, recovery: 920, retreat: 950, approach: 0.6 } }, { 'cybercity-police': [7, 7], 'cybercity-thug': [6, 7], 'jungle-dinosaur': [36, 9], 'jungle-dark-elf': [16, 8] }]), stats);
    check('airjump: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Multitouch: move held, Fire held, Jump tapped twice (the second airborne), Grenade tapped in the air.
    {
      const t0 = await page({ device: 'Pixel 5', viewport: { width: 844, height: 390 }, films: false });
      await t0.ev(HELPERS); await t0.ev(AJ);
      const t = await touch(t0);
      await t0.ev(`campaign.unlocked = STAGES.map(s => s.id); startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; const r = openFloor(); feet(r.x0 + 60, r.y); player.weapon = 'rifle'; player.ownedWeapons.rifle = true; player.ammoInClip.rifle = 50; window.__shots = 0; { const o = fireRound; fireRound = (a, b, u) => { __shots++; return o(a, b, u); }; } 1`);
      await t.down(1, await t.at('#stick-move', 0.85)); await t.down(3, await t.at('#stick-aim .stick-center')); await wait(150);
      const e0 = await t0.ev(`jumpEvents.length`);
      await t.down(2, await t.at('#jump-bar')); await wait(40); await t.up(2); await wait(180);
      const mid = await t0.ev(`({ vy: player.vy, ground: player.onGround, shots: __shots })`);
      await t.down(2, await t.at('#jump-bar')); await wait(40); await t.up(2); await wait(40);
      await t.down(4, await t.at('#grenade-btn')); await wait(40); await t.up(4); await wait(300);
      const after = await t0.ev(`({ events: jumpEvents.slice(${e0}).map(e => e.kind), shots: __shots, grenades: player.grenades, vx: player.vx, held: [...touchKeys.keys()].sort().join() })`);
      await t.up(1); await t.up(3);
      check('double jump multitouch: with move and Fire held, two Jump-bar taps give a ground jump then an air jump; firing continues, a Grenade tap in the air throws, and the run speed holds', after.events.join() === 'jump-ground,jump-air' && after.shots > mid.shots && after.grenades === 1 && after.vx > 2 && /ArrowRight/.test(after.held), JSON.stringify({ mid, after }));
      check('airjump touch: no console errors', !t0.errors.length, t0.errors.join(' | '));
      await t0.close();
    }
  },

  // ------------------------------------------- viewport: no scrolling, everything reachable
  async viewport() {
    const VH = `window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      // Each screen, as a player reaches it.
      window.toScreen = mode => { if (scene) closeScene(true); campaign = { unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle'], entry: null }; endKind = null;
        if (mode === 'start') gameState = 'start';
        else if (mode === 'settings') { prevSettingsState = 'start'; settingsSelection = 0; gameState = 'settings'; }
        else if (mode === 'credits') openCredits('start');
        else if (mode === 'map') { mapRow = 0; mapPick = 0; openStarMap(); }
        else if (mode === 'shop') { startQuickplay('station'); player.gold = 999; menuSelection = 0; gameState = 'shop'; }
        else if (mode === 'menu') { startQuickplay('station'); mainMenuSelection = 0; gameState = 'menu'; }
        else if (mode === 'results') { campaignAt('desert'); showEnd('complete'); }
        else if (mode === 'firefight') { startFirefight('station', 3); ff.result = 'lost'; ff.cleared = 2; showEnd('firefight'); }
        syncMenu(true); return gameState; };
      // Scroll state, and every visible control: fully inside the viewport, a full-size target, nothing clipped.
      window.vpCheck = (touch) => { const L = menuLayer, vw = innerWidth, vh = innerHeight;
        const vis = [...document.querySelectorAll('#game-menu button, #story-scene button, #game-menu .menu-row')].filter(b => b.getClientRects().length && !b.closest('[hidden]'));
        const off = vis.filter(b => { const r = b.getBoundingClientRect(); return r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5; }).map(b => b.textContent.trim().slice(0, 24));
        const small = touch ? vis.filter(b => b.getBoundingClientRect().height < 43.5).map(b => b.textContent.trim().slice(0, 24)) : [];
        const clipped = [...L.querySelectorAll('.menu-panel *')].filter(e => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).overflow !== 'visible' && !e.classList.contains('star-map') && !e.classList.contains('map-plane') && e.tagName !== 'IMG' && e.tagName !== 'CANVAS' && (e.scrollHeight > e.clientHeight + 1 || e.scrollWidth > e.clientWidth + 1)).map(e => e.className);
        return { scroll: [L.scrollTop, Math.max(0, L.scrollHeight - L.clientHeight), Math.max(0, L.scrollWidth - L.clientWidth), Math.round(scrollY), document.scrollingElement.scrollTop, document.scrollingElement.scrollHeight - innerHeight > 0.5 ? 1 : 0], off, small, clipped, n: vis.length }; };
      // Every row of the screen: brought into view when selected, focused, fully on screen.
      window.vpRows = () => { const bad = []; for (let i = 0; i < menuRows.length; i++) { if (!menuRows[i]) continue; selectRow(i); syncMenu(true); const r = menuRows[i].row, b = r.getBoundingClientRect();
          if (!isShown(r) || document.activeElement !== r && !r.disabled || b.top < -0.5 || b.bottom > innerHeight + 0.5 || b.left < -0.5 || b.right > innerWidth + 0.5) bad.push(i + ':' + r.textContent.trim().slice(0, 16) + ':' + [isShown(r), document.activeElement === r, Math.round(b.top), Math.round(b.bottom), innerHeight, document.activeElement && document.activeElement.className].join('/')); } return { rows: menuRows.filter(Boolean).length, bad }; };
      1`;
    const sizes = [['320×568', 'iPhone SE', { width: 320, height: 568 }], ['390×844', 'Pixel 5', { width: 390, height: 844 }], ['568×320', 'iPhone SE', { width: 568, height: 320 }], ['844×390', 'Pixel 5', { width: 844, height: 390 }], ['desktop', null, null]];
    for (const [label, device, viewport] of sizes) {
      const touch = Boolean(device);
      const g = await page({ films: false, ...(device ? { device, viewport } : {}) });
      await g.ev(HELPERS); await g.ev(VH);
      await g.page.evaluate(() => document.fonts.ready);
      const bad = [];
      for (const mode of ['start', 'settings', 'credits', 'map', 'shop', 'menu', 'results', 'firefight']) {
        await g.ev(`toScreen('${mode}'); 1`); await wait(160);
        // A wheel and a swipe over the menu never move it.
        const mid = await g.page.evaluate(() => [innerWidth / 2, innerHeight / 2]);
        await g.page.mouse.move(mid[0], mid[1]); await g.page.mouse.wheel(0, 600); await wait(60);
        const c = await g.ev(`vpCheck(${touch})`);
        const rows = await g.ev(`vpRows()`);
        if (c.scroll.some(v => v) || c.off.length || c.small.length || c.clipped.length || rows.bad.length) bad.push({ mode, c, rows });
      }
      check(`viewport ${label}: every screen (title, Settings, Credits, Star Map, Armory, pause, results, FIREFIGHT report) stays at scroll 0 under wheel input; every visible control is fully on screen${touch ? ' and ≥ 44 px' : ''}; nothing is clipped; every row is reachable, focused and on screen`, !bad.length, JSON.stringify(bad).slice(0, 1500));
      // Real keyboard: Down through the whole Armory, focus always on a visible row; Left/Right switch its tabs.
      await g.ev(`toScreen('shop'); 1`); await wait(120);
      const kb = [];
      for (let i = 0; i < 12; i++) { await g.page.keyboard.press('ArrowDown'); await wait(30); kb.push(await g.page.evaluate(() => { const a = document.activeElement; const r = a.getBoundingClientRect(); return a.classList.contains('menu-row') && r.bottom <= innerHeight + 0.5 && r.top >= -0.5 && !a.closest('[hidden]'); })); }
      check(`viewport ${label}: ArrowDown through the whole Armory keeps focus on a visible, on-screen row (tabs and pages follow)`, kb.every(Boolean), JSON.stringify(kb));
      // Real taps or clicks: Ammo tab and its pages; buy a grenade on whatever page it sits.
      const before = await g.ev(`player.grenades`);
      const grenade = g.page.locator('.menu-layer .shop-row', { hasText: 'Grenade' });
      const presses = await reveal(g, grenade, { tap: touch });
      if (touch) await grenade.tap(); else await grenade.click();
      await wait(150);
      const live = await g.page.evaluate(() => document.querySelector('.menu-layer .menu-live')?.textContent || '');
      check(`viewport ${label}: the grenade is reached by real ${touch ? 'taps' : 'clicks'} (${presses.join(', ') || 'already shown'}) and bought once; tab and page changes are announced`, (await g.ev(`player.grenades`)) === before + 1 && (!presses.length || /tab|Page/.test(live)), JSON.stringify({ presses, live }));
      // Settings: every tab by touch or click, a value changed, Back returns focus to Settings on the title.
      await g.ev(`toScreen('start'); startMenuSelection = 2; syncMenu(true); 1`); await wait(80);
      if (touch) await g.page.locator('.menu-layer .menu-row', { hasText: 'Settings' }).tap(); else await g.page.keyboard.press('Enter');
      await wait(150);
      const tabs = await g.page.locator('.menu-layer .menu-tab').count();
      const seen = [];
      for (let t = 0; t < tabs; t++) { const tab = g.page.locator('.menu-layer .menu-tab').nth(t); if (await tab.isVisible()) { if (touch) await tab.tap(); else await tab.click(); await wait(80); } seen.push(await g.page.locator('.menu-layer .menu-row:visible').count()); }
      const music0 = await g.ev(`SETTINGS.musicLevel`);
      const musicRow = g.page.locator('.menu-layer .menu-row', { hasText: 'Music' });
      await reveal(g, musicRow, { tap: touch });
      if (touch) await musicRow.tap(); else await musicRow.click();
      await wait(80);
      const music1 = await g.ev(`SETTINGS.musicLevel`);
      const backBtn = g.page.locator('.menu-layer .menu-back');
      if (touch) await backBtn.tap(); else await backBtn.click();
      await wait(150);
      const focus = await g.page.evaluate(() => document.activeElement?.textContent?.trim());
      check(`viewport ${label}: Settings tabs (${tabs || 'one view'}) each show their rows, a value changes by ${touch ? 'tap' : 'click'}, and Back returns to the title with focus on Settings`, seen.every(n => n >= 1) && music1 !== music0 && (await g.ev(`gameState`)) === 'start' && /Settings/.test(focus || ''), JSON.stringify({ seen, music0, music1, focus }));
      await g.ev(`SETTINGS.musicLevel = ${music0}; 1`);
      // Credits: every page by Next (and the arrow keys), each fully on screen, then Back.
      await g.ev(`toScreen('credits'); 1`); await wait(120);
      const pages = [];
      for (let i = 0; i < 20; i++) { const st = await g.page.evaluate(() => ({ where: document.querySelector('.menu-layer .pager-status')?.textContent || 'single', shown: [...document.querySelectorAll('.credits-roll section > *')].filter(e => !e.hidden && !e.parentElement.hidden).map(e => e.textContent), ok: [...document.querySelectorAll('.credits-roll section > *')].filter(e => !e.hidden && !e.parentElement.hidden).every(e => e.getBoundingClientRect().bottom <= innerHeight + 0.5) }));
        pages.push(st); const next = g.page.locator('.menu-layer .pager-next'); if (!(await next.isVisible()) || (await next.getAttribute('aria-disabled')) === 'true') break; if (touch) await next.tap(); else await next.click(); await wait(80); }
      await g.page.keyboard.press('Home'); await wait(60);
      const homed = await g.page.evaluate(() => document.querySelector('.menu-layer .pager-status')?.textContent || 'single');
      const sections = await g.ev(`CREDITS.reduce((n, [, lines]) => n + 1 + lines.filter(Boolean).length, 0)`);
      check(`viewport ${label}: Credits are fixed pages (${pages.length}), every heading and line shown on exactly one page and fully on screen, Home returns to page 1, nothing scrolls on its own`, pages.flatMap(p => p.shown).length === sections && new Set(pages.flatMap(p => p.shown)).size >= sections - 2 && pages.every(p => p.ok) && (pages.length === 1 || /1 of/.test(homed)), JSON.stringify(pages.map(p => p.where + ':' + p.shown.length)));
      // Star Map: Mission tab (when tabbed) by real input; Back returns to the title with focus on Story mode.
      await g.ev(`toScreen('map'); 1`); await wait(120);
      const fire = g.page.locator('.menu-layer .action-firefight');
      await reveal(g, fire, { tap: touch });
      const fireOn = await fire.isVisible();
      const back = g.page.locator('.menu-layer .action-back');
      const backOn = await back.isVisible();
      if (touch) await back.tap(); else await back.click();
      await wait(150);
      const mapFocus = await g.page.evaluate(() => document.activeElement?.textContent?.trim());
      check(`viewport ${label}: on the Star Map, FIREFIGHT is reached by real input with Back still in view; Back returns focus to Story mode`, fireOn && backOn && (await g.ev(`gameState`)) === 'start' && /Story mode/.test(mapFocus || ''), JSON.stringify({ fireOn, backOn, mapFocus }));
      // Scenes (a still and a staged one) and play: captions, Next and Skip, HUD lanes and controls inside the viewport.
      const sc = await g.ev(`(() => { const out = {}; const inside = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= -0.5 && r.top >= -0.5 && r.right <= innerWidth + 0.5 && r.bottom <= innerHeight + 0.5; };
        campaignAt('station'); openScene('docking'); syncMenu(); out.still = [sceneNext, sceneSkip, sceneCaption].every(inside);
        closeScene(true); window.__saves = 0; use('analyst', true); syncMenu(); for (let t = 0; t < 4000; t += 100) { stageAdvance(100); stageCamera(100); } out.staged = !!(scene && scene.stage) && [sceneNext, sceneSkip].every(inside) && (sceneCaption.hidden || inside(sceneCaption));
        while (scene) closeScene(true); syncMenu(); syncStoryHud();
        const els = [canvas, objectivePanel, ...document.querySelectorAll('#mobile-controls .control-btn, #mobile-controls .stick')].filter(e => e.getClientRects().length && !e.closest('[hidden]') && getComputedStyle(e).display !== 'none');
        out.play = els.every(inside); out.n = els.length; return out; })()`);
      check(`viewport ${label}: a still scene and a staged scene keep Next, Skip and the caption inside the viewport; in play the canvas, objective and ${touch ? 'touch controls' : 'HUD'} stay inside it`, sc.still && sc.staged && sc.play, JSON.stringify(sc));
      check(`viewport ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Rotation and larger text: the Armory re-fits, focus stays on a visible control.
    {
      const g = await page({ films: false, device: 'Pixel 5', viewport: { width: 390, height: 844 } });
      await g.ev(HELPERS); await g.ev(VH);
      await g.ev(`toScreen('shop'); menuSelection = SHOP_ITEMS.length - 1; syncMenu(true); 1`); await wait(120);
      // (Tap to start went fullscreen; a rotation is emulated by resizing the restored window.)
      await g.page.evaluate(() => document.fullscreenElement && document.exitFullscreen()).catch(() => {}); await wait(200);
      await g.page.setViewportSize({ width: 844, height: 390 }); await wait(400);
      const rot = await g.ev(`({ ...vpCheck(true), focus: isShown(document.activeElement) && document.activeElement.classList.contains('menu-row'), sel: isShown(menuRows[menuSelection].row) })`);
      await g.page.setViewportSize({ width: 568, height: 320 }); await wait(300);
      await g.page.addStyleTag({ content: '.menu-layer { zoom: 1.25 }' }); await wait(400);
      const big = await g.ev(`(() => { fitMenu(); const c = vpCheck(true); return { scroll: c.scroll, off: c.off, rows: vpRows().bad }; })()`);
      check('viewport rotation: portrait → landscape re-fits the Armory (no scroll, nothing off screen) with the selected row still shown and focused; at 125% text on 568×320 it pages further and every row stays reachable', !rot.scroll.some(Boolean) && !rot.off.length && rot.focus && rot.sel && !big.scroll.some(Boolean) && !big.off.length && !big.rows.length, JSON.stringify({ rot, big }));
      check('viewport rotation: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Continue, Skip, checkpoint retry, Quickplay and FIREFIGHT by taps on the shortest landscape.
    {
      const g = await page({ device: 'iPhone SE', viewport: { width: 568, height: 320 } });
      await g.ev(HELPERS); await g.ev(VH);
      await g.ev(`campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: null }; saveCampaign(campaign); mapRow = 0; mapPick = 0; openStarMap(); syncMenu(true); 1`); await wait(150);
      await g.page.locator('.menu-layer .action-campaign').tap(); await wait(700);
      if (await g.page.locator('#film-skip').isVisible()) { await g.page.locator('#film-skip').tap(); await wait(900); }
      if (await g.page.locator('#scene-skip').isVisible()) { await g.page.locator('#scene-skip').tap(); await wait(500); }
      const cont = await g.ev(`gameState + ':' + playMode`);
      await g.ev(`calm(); story.step = 1; beginStep(); saveCheckpoint('analyst'); player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); syncMenu(true); 1`); await wait(350);
      const retry = g.page.locator('.menu-layer .menu-row', { hasText: 'Retry checkpoint' });
      const retryOn = await retry.isVisible(); await retry.tap(); await wait(400);
      const cp = await g.ev(`gameState + ':' + story.data.steps[story.step].id`);
      await g.ev(`mapRow = 0; mapPick = 0; openStarMap(); syncMenu(true); 1`); await wait(150);
      const quick = g.page.locator('.menu-layer .action-quickplay'); await reveal(g, quick); await quick.tap(); await wait(400);
      const qp = await g.ev(`gameState + ':' + playMode`);
      await g.ev(`mapRow = 0; mapPick = 0; openStarMap(); syncMenu(true); 1`); await wait(150);
      const fire = g.page.locator('.menu-layer .action-firefight'); await reveal(g, fire); await fire.tap(); await wait(400);
      const ff = await g.ev(`gameState + ':' + playMode`);
      check('viewport 568×320 flows by tap: Continue (film and scene skipped) starts the campaign, checkpoint retry resumes on scuttle, Quickplay and FIREFIGHT start from the paged Star Map', cont === 'play:campaign' && retryOn && cp === 'play:scuttle' && qp === 'play:quickplay' && ff === 'play:firefight', JSON.stringify({ cont, retryOn, cp, qp, ff }));
      check('viewport flows: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------- staged story beats: Jungle, CyberCity, Ruins
  async storystage() {
    const SS = `window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.quiet = () => { for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; story.locks = []; for (const k of Object.keys(encounterState)) if (k.startsWith('lock:')) encounterState[k].state = 'done'; enemies = []; syncDoors(true); };
      { const sv = saveCheckpoint; saveCheckpoint = at => { window.__saves = (window.__saves || 0) + 1; return sv(at); }; }
      window.toStep = (stage, stepId) => { campaignAt(stage); quiet(); const i = story.data.steps.findIndex(s => s.id === stepId); while (story.step < i) { story.step++; } beginStep(); syncDoors(true); window.__saves = 0; };
      // Screen box of a staged actor vs the scene caption (both in CSS px).
      window.actorBox = a => { const cb = canvas.getBoundingClientRect(), sx = cb.width / width, z = CAMERA.zoom; return { l: cb.left + (a.x - camera.x) * z * sx, r: cb.left + (a.x + 32 - camera.x) * z * sx, t: cb.top + (a.y - 50 - camera.y) * z * sx, b: cb.top + (a.y - camera.y) * z * sx }; };
      // Play a staged scene through on its own clock, recording poses, view and caption clearance.
      window.playStage = () => { const st = scene.stage; const out = { poses: new Set(), inView: true, clear: true, said: [] };
        for (let t = 0; t < 60000 && scene && scene.stage === st; t += 100) { stageAdvance(100); stageCamera(100); if (!scene || scene.stage !== st) break;
          for (const a of Object.values(st.actors)) { if (!a.visible) continue; out.poses.add(a.pose); const b = actorBox(a), vb = canvas.getBoundingClientRect();
            if (b.l < vb.left - 1 || b.r > vb.right + 1) out.inView = false; if (!sceneCaption.hidden) { const c = sceneCaption.getBoundingClientRect(); if (b.l < c.right && c.left < b.r && b.t < c.bottom - 2 && c.top + 2 < b.b) out.clear = false; } } }
        return { poses: [...out.poses], inView: out.inView, clear: out.clear, said: [...st.said] }; };
      1`;
    for (const [label, opts] of [['desktop', {}], ['landscape 844×390', { device: 'Pixel 5', viewport: { width: 844, height: 390 } }], ['portrait 390×844', { device: 'Pixel 5', viewport: { width: 390, height: 844 } }]]) {
      const g = await page({ films: false, ...opts });
      await g.ev(HELPERS); await g.ev(SS);
      await g.ev(`warmStageArt('cyber'); warmStageArt('jungle'); 1`);
      await g.page.waitForFunction(() => window.__ev(`['cybercity-police', 'jungle-dark-elf'].every(t => expansionArt[t])`), null, { timeout: 20000 }).catch(() => {});
      // ---- Jungle relay: the Commando works the console, then the upload defense.
      const jr = await g.ev(`(() => { toStep('jungle', 'relay'); const room = layout.rooms.find(r => r.id === 'relay-chamber'); use('relay', true); const open = { id: scene && scene.id, staged: !!(scene && scene.stage) };
        const play = playStage(); return { open, play, step: story.data.steps[story.step].id, saves: __saves, room: roomAt(player.x + 16, player.y + player.height)?.id, gs: gameState, heard: story.heard.has('relay-up'), inHold: inHoldZone('relay') }; })()`);
      check(`story staging ${label} · Jungle relay: a staged console scene (walk, hands at work, "Relay live"), framed in view and clear of the caption; hands back in the relay chamber inside the upload zone, upload next, one checkpoint`, jr.open.id === 'relay-boot' && jr.open.staged && jr.play.poses.includes('work') && jr.play.inView && jr.play.clear && jr.play.said.includes('relay-up') && jr.step === 'upload' && jr.saves === 1 && jr.room === 'relay-chamber' && jr.gs === 'play' && jr.heard && jr.inHold, JSON.stringify(jr));
      const js = await g.ev(`(() => { toStep('jungle', 'relay'); use('relay', true); closeScene(true); closeScene(true); const q = story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []); return { gs: gameState, step: story.data.steps[story.step].id, saves: __saves, relayUp: q.filter(id => id === 'relay-up').length }; })()`);
      check(`story staging ${label} · Jungle relay skipped (twice): the same outcome once (upload, one checkpoint) and "Relay live" replays once`, js.gs === 'play' && js.step === 'upload' && js.saves === 1 && js.relayUp === 1, JSON.stringify(js));
      // ---- Ruins archive: the drive goes in (staged), the reveal stills follow, then the uplink.
      const da = await g.ev(`(() => { toStep('desert', 'activate'); use('archive', true); const lead = scene && scene.id; const play = playStage(); const reveal = scene && scene.id; const handRoom = roomAt(player.x + 16, player.y + player.height)?.id; while (scene) advanceScene();
        return { lead, play, reveal, handRoom, step: story.data.steps[story.step].id, saves: __saves, hold: inHoldZone('archive'), queued: story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []) }; })()`);
      check(`story staging ${label} · Ruins archive: the drive goes in on screen (hands at work), then the reveal stills, then the uplink with the hold line queued; the player is handed back in the archive's hold zone, one checkpoint`, da.lead === 'archive-insert' && da.play.poses.includes('work') && da.play.inView && da.reveal === 'archive' && da.handRoom === 'archive' && da.step === 'uplink' && da.saves === 1 && da.hold && da.queued.includes('archive-hold'), JSON.stringify(da));
      const dk = await g.ev(`(() => { toStep('desert', 'activate'); use('archive', true); const chain = []; while (scene && chain.length < 4) { chain.push(scene.id); closeScene(true); } return { chain: chain.join('>'), step: story.data.steps[story.step].id, saves: __saves, gs: gameState }; })()`);
      check(`story staging ${label} · Ruins archive skipped: insert > reveal, then the uplink, one checkpoint`, dk.chain === 'archive-insert>archive' && dk.step === 'uplink' && dk.saves === 1 && dk.gs === 'play', JSON.stringify(dk));
      // ---- CyberCity: the lockdown patrol (walk-and-talk), then boarding at the berth and the launch stills.
      const cp = await g.ev(`(() => { toStep('cyber', 'terminal'); const z = layout.zones.lockdown; const n0 = stageLog.length; feet(z.x0 + 40, 528); const x0 = player.x;
        let seen = false, gesture = false, kb = 0, inView = 0; for (let i = 0; i < 60 * 10; i++) { if (player.x < 3990) keyboardKeys.set('ArrowRight', 1); else keyboardKeys.delete('ArrowRight'); updateGame(STEP_MS); for (const st of ambient) for (const a of Object.values(st.actors)) if (a.visible && a.x + 32 > camera.x && a.x < camera.x + viewWidth) inView++; if (i === 30) kb = player.x - x0; for (const st of ambient) for (const a of Object.values(st.actors)) { if (a.visible) seen = true; if (a.pose === 'gesture') gesture = true; } } keyboardKeys.clear();
        const started = stageLog.slice(n0).filter(e => e.id === 'impound-patrol' && e.ambient).length, ended = stageLog.slice(n0).some(e => e.id === 'impound-patrol' && e.ended);
        feet(z.x0 + 40, 528); for (let i = 0; i < 60; i++) updateGame(STEP_MS);
        return { started, inView, again: stageLog.slice(n0).filter(e => e.id === 'impound-patrol' && e.ambient).length, ended, seen, gesture, moved: Math.round(kb), lockdown: story.heard.has('cyber-lockdown') || story.queue.some(l => l.id === 'cyber-lockdown') || story.caption?.line.id === 'cyber-lockdown', asEnemy: enemies.some(e => e.type === 'cybercity-police' && e.encounter == null && e.firefight == null) }; })()`);
      check(`story staging ${label} · CyberCity lockdown: a police patrol crosses the gantry (walks, gestures, exits) once, with the lockdown call on the radio; the player keeps moving (keyboard) and the patrol is never an enemy`, cp.started === 1 && cp.again === 1 && cp.ended && cp.seen && cp.inView > 60 && cp.gesture && cp.moved > 20 && cp.lockdown && !cp.asEnemy, JSON.stringify(cp));
      const cb = await g.ev(`(() => { toStep('cyber', 'courier'); quiet(); toExit(); tick(30); const lead = scene && scene.id; const st = scene && scene.stage; const play = st ? playStage() : null; const hidden = st ? !st.actors.commando.visible : null; const next = scene && scene.id; while (scene) advanceScene(); tick(5);
        return { lead, play, hidden, next, gs: gameState, end: endKind }; })()`);
      check(`story staging ${label} · CyberCity boarding: at the berth the Commando walks to the hatch, keys it and boards (gone), then the launch stills, then the clear`, cb.lead === 'courier-board' && cb.play && cb.play.poses.includes('work') && cb.play.inView && cb.hidden && cb.next === 'escape' && cb.gs === 'gameover' && cb.end === 'cleared', JSON.stringify(cb));
      check(`story staging ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Jungle walk-and-talk: the elf patrol on the confrontation, once; essential lines survive a fast crossing; checkpoints never replay it.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS); await g.ev(SS);
      await g.ev(`warmStageArt('jungle'); 1`);
      await g.page.waitForFunction(() => window.__ev(`!!expansionArt['jungle-dark-elf']`), null, { timeout: 20000 }).catch(() => {});
      const ep = await g.ev(`(() => { toStep('jungle', 'relay'); const z = layout.zones.elves, gate = layout.zones['relay-gate']; const n0 = stageLog.length;
        // A fast crossing: through the confrontation zone and past its end in two ticks.
        feet(z.x0 + 30, 528); updateGame(STEP_MS); feet(gate.x1 + 20, 528); updateGame(STEP_MS);
        const queued = story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []);
        // Back in the perimeter, walking on: the patrol enters once its post is in view.
        feet(z.x1 + 20, 528); let visibleOnCatwalk = false; for (let i = 0; i < 60 * 10; i++) { player.health = 100; player.invulnTimer = 1e9; enemies = []; if (player.x < 4420) keyboardKeys.set('ArrowRight', 1); else keyboardKeys.delete('ArrowRight'); updateGame(STEP_MS); for (const st of ambient) for (const a of Object.values(st.actors)) if (a.visible && Math.abs(a.y - 388) < 1 && roomAt(a.x + 16, a.y)?.id === 'relay-perimeter' && a.x + 32 > camera.x && a.x < camera.x + viewWidth) visibleOnCatwalk = true; }
        return { started: stageLog.slice(n0).filter(e => e.id === 'elf-patrol' && e.ambient).length, ended: stageLog.slice(n0).some(e => e.id === 'elf-patrol' && e.ended), visibleOnCatwalk, queued, fired: story.fired.has('elves') }; })()`);
      check('story staging Jungle elves: crossing the confrontation in two ticks still fires it once — the ranger patrol enters on the perimeter catwalk once it is in view, then withdraws; the Priestess lines are all queued in the comms panel (none dropped as stale)', ep.started === 1 && ep.ended && ep.visibleOnCatwalk && ep.fired && ['elf-kneel', 'elf-you-first', 'elf-mudborn', 'elf-ears', 'elf-drive'].every(id => ep.queued.includes(id)), JSON.stringify(ep));
      // Checkpoint reload past the confrontation and the relay: no patrol replay, the scene's line counted as heard.
      const cr = await g.ev(`(() => { campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: { stage: 'jungle', seed: 2024, loadout: defaultLoadout(), elapsed: 0, checkpoint: { step: 1, at: 'relay', done: ['relay'], fired: ['mast', 'ravine', 'annex', 'elves'], loadout: defaultLoadout(), elapsed: 0 } } };
        saveCampaign(campaign); continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); const n0 = stageLog.length; for (let i = 0; i < 120; i++) updateGame(STEP_MS);
        return { step: story.data.steps[story.step].id, relayUp: story.heard.has('relay-up'), patrol: ambient.length + stageLog.slice(n0).filter(e => e.ambient).length }; })()`);
      check('story staging checkpoint: an old-style save past the relay resumes on the upload with "Relay live" counted as heard and no walk-and-talk replay', cr.step === 'upload' && cr.relayUp && cr.patrol === 0, JSON.stringify(cr));
      // A wall across a staged walk: the scene falls back (stills) rather than walking into it.
      const wl = await g.ev(`(() => { toStep('jungle', 'relay'); const a = storyPlan.anchors.relay; feet(a.x, a.y); const wall = { x: a.x - 30, y: a.y - 60, width: 10, height: 60, role: 'wall' }; obstacles.push(wall);
        const ok = stageReady('relay-boot'); obstacles = obstacles.filter(o => o !== wall); return { ok, plain: stageReady('relay-boot') }; })()`);
      check('story staging paths: a wall across a staged walk makes the scene fall back instead of walking through it', wl.ok === false && wl.plain === true, JSON.stringify(wl));
      // Every staging resolves room-local marks on its room's floor, in all four missions' layouts.
      const all = await g.ev(`(() => { const out = {}; for (const [stage, ids] of [['jungle', ['relay-boot', 'elf-patrol']], ['cyber', ['courier-board', 'impound-patrol']], ['desert', ['archive-insert']], ['station', ['analyst-recovery']]]) { campaignAt(stage);
        for (const id of ids) { const def = STORY.STAGED[id]; out[id] = Object.entries(def.marks).map(([k, m]) => [k, !!stageMark(def, m)]).filter(([, ok]) => !ok).map(([k]) => k); } } return out; })()`);
      check('story staging marks: every mark of every staging lands in its own room on a walkable floor', Object.values(all).every(v => !v.length), JSON.stringify(all));
      // Quickplay and FIREFIGHT carry no campaign staging.
      const iso = await g.ev(`(() => { const n0 = stageLog.length; campaign.unlocked = STAGES.map(s => s.id); campaign.cleared = STAGES.map(s => s.id); startQuickplay('jungle'); for (let i = 0; i < 600; i++) { player.x += 8; enemies = []; updateGame(STEP_MS); }
        const quick = { story: !!story, ambient: ambient.length }; startFirefight('cyber', 4); for (let i = 0; i < 300; i++) { enemies = []; updateGame(STEP_MS); } return { quick, ff: { story: !!story, ambient: ambient.length }, logged: stageLog.length - n0 }; })()`);
      check('story staging isolation: Quickplay and FIREFIGHT run no stagings or walk-and-talk', !iso.quick.story && !iso.quick.ambient && !iso.ff.story && !iso.ff.ambient && iso.logged === 0, JSON.stringify(iso));
      check('story staging walk-and-talk: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // ---- Missing art: patrols simply don't appear (lines still play); a staged lead-in without the Commando atlas falls back or goes straight to its stills.
    {
      const g = await page({ films: false, block: ['**/assets/sprites/player*.webp', '**/expansion-enemies/*.webp'] });
      await g.ev(HELPERS); await g.ev(SS);
      await g.ev(`warmStageArt('cyber'); 1`);
      await g.page.waitForFunction(() => window.__ev(`!!expansionFailed['cybercity-police']`), null, { timeout: 15000 }).catch(() => {});
      const r = await g.ev(`(() => { toStep('cyber', 'terminal'); const n0 = stageLog.length; feet(layout.zones.lockdown.x0 + 40, 528); for (let i = 0; i < 30; i++) updateGame(STEP_MS);
        const patrol = stageLog.slice(n0).find(e => e.id === 'impound-patrol'); const radio = story.queue.some(l => l.id === 'cyber-lockdown') || story.caption?.line.id === 'cyber-lockdown' || story.heard.has('cyber-lockdown');
        toStep('jungle', 'relay'); use('relay', true); const relay = { id: scene && scene.id, staged: !!(scene && scene.stage), art: !sceneArt.hidden }; while (scene) advanceScene();
        toStep('desert', 'activate'); use('archive', true); const archive = scene && scene.id; while (scene) advanceScene();
        return { patrol, radio, relay, relayStep: 'n/a', archive, step: story.data.steps[story.step].id }; })()`);
      check('story staging missing art: without the faction sheets the patrol is skipped (its radio line still plays); without the Commando atlas the relay plays as stills and the archive goes straight to its reveal', r.patrol && r.patrol.fallback === 'actor art' && r.radio && r.relay.id === 'relay-boot' && !r.relay.staged && r.relay.art && r.archive === 'archive' && r.step === 'uplink', JSON.stringify(r));
      const errs = g.errors.filter(e => !/Failed to load resource/.test(e));
      check('story staging missing art: no script errors (only the blocked downloads)', !errs.length, errs.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------- staged (in-engine) scenes: the Station pilot
  async staged() {
    const SH = `window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      // To the analyst with the bay quiet, counting checkpoint saves; returns once the recovery scene is open.
      { const sv = saveCheckpoint; saveCheckpoint = at => { window.__saves++; return sv(at); }; }
      window.toAnalyst = () => { campaignAt('station'); window.__saves = 0; use('analyst', true); return { gs: gameState, id: scene && scene.id, staged: !!(scene && scene.stage) }; };
      // Drive the scene's own clock (the frame loop's work) in 100 ms steps.
      window.drain = () => { for (let i = 0; i < 60 * 90 && (story.caption || story.queue.length) && gameState === 'play'; i++) { enemies = []; enemyBullets = []; player.health = 100; updateGame(STEP_MS); } };
      window.runScene = (maxMs = 60000, onStep) => { const seen = []; for (let t = 0; t < maxMs && scene && scene.stage; t += 100) { stageAdvance(100); stageCamera(100); if (onStep) onStep(seen); } return seen; };
      window.outcome = () => ({ gs: gameState, scene: scene && scene.id, step: story.data.steps[story.step].id, saves: __saves, cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at, heardPocket: story.heard.has('analyst-pocket'), bayOpen: !story.closedDoors.some(d => d.id === 'bay-lock'),
        px: Math.round(player.x), py: Math.round(player.y + player.height), focusInScene: sceneLayer.contains(document.activeElement), keys: keyboardKeys.size + touchKeys.size + pressedKeys.size, camOk: Math.abs(camera.x - cameraTargetX()) < 1, staged: sceneLayer.classList.contains('staged') });
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(SH);
    await g.ev("warmStageArt('station')");
    const remainsArt = await g.ev(`(() => {
      toAnalyst();
      const anchor = storyPlan.anchors.analyst;
      const sprite = storyProps[story.data.anchors.analyst.art];
      let draw = null;
      const drawImage = ctx.drawImage;
      ctx.drawImage = (image, ...rect) => { if (image === sprite) draw = rect; };
      try { drawStory({ x: anchor.x - 120, y: anchor.y - 120 }); }
      finally { ctx.drawImage = drawImage; closeScene(true); }
      return sprite?.complete && draw?.[0] === anchor.x && Math.abs(draw[1] + draw[3] - anchor.y) < 0.01;
    })()`);
    check('analyst recovery: the skeleton is drawn at the story anchor with its base on the deck', remainsArt);
    // ---- Normal completion: the Commando walks up, kneels, hears the recording; the camera frames actor and room; same objective outcome.
    const a = await g.ev(`(() => { const open = toAnalyst(); const enemiesBefore = JSON.stringify(enemies.map(e => [Math.round(e.x), Math.round(e.y)])); const t0 = elapsedTime;
      const st = scene.stage; const kneel = st.marks.kneel, remains = st.marks.remains; const log = { poses: new Set(), lines: [], marker: {}, inView: true, framed: false, mode: {} };
      const firstCaption = sceneCaption.hidden; runScene(60000, () => { const c = st.actors.commando; log.poses.add(c.pose); if (sceneCaption.hidden) return; const line = sceneCaption.querySelector('.caption-text').textContent; const sp = sceneCaption.querySelector('.caption-speaker').textContent;
        if (!log.lines.length || log.lines.at(-1) !== sp + ':' + line) { log.lines.push(sp + ':' + line); log.mode[sp] = sceneCaption.querySelector('.comms-mode').textContent; }
        if (st.marker) log.marker[st.marker.actor || st.marker.mark] = st.marker.recording ? 'REC' : 'chevron';
        if (c.visible && (c.x < camera.x || c.x + 32 > camera.x + viewWidth)) log.inView = false;
        if (remains.x >= camera.x && remains.x + 32 <= camera.x + viewWidth && Math.abs(camera.x - clamp(kneel.x + 16 - viewWidth / 2, 0, worldWidth - viewWidth)) < 4) log.framed = true; });
      return { open, firstCaption, kneel, approach: st.marks.approach, poses: [...log.poses], lines: log.lines, marker: log.marker, mode: log.mode, inView: log.inView, framed: log.framed, out: outcome(), frozen: JSON.stringify(enemies.map(e => [Math.round(e.x), Math.round(e.y)])) === enemiesBefore && elapsedTime === t0, actorsAsEnemies: enemies.some(e => e.presentation) }; })()`);
    check('staged pilot: interacting with the remains opens the in-engine recovery scene (not a still) with the simulation paused', a.open.gs === 'scene' && a.open.id === 'analyst-recovery' && a.open.staged && a.frozen && !a.actorsAsEnemies, JSON.stringify(a.open));
    check('staged pilot: the Commando walks up, crouches at the remains and stands again; the camera frames the bay with actor and remains in view throughout', a.poses.includes('run') && a.poses.includes('crouch') && a.poses.includes('idle') && a.inView && a.framed, JSON.stringify({ poses: a.poses, inView: a.inView, framed: a.framed }));
    check('staged pilot: all six lines in order, ending on the order to scuttle; the analyst is a recording (Playback, PKT-06 signature, a REC marker over the remains); the Commando\'s lines get a chevron', a.firstCaption && a.lines.length === 6 && /Found her/.test(a.lines[0]) && /Packet six/.test(a.lines[1]) && /left pocket/.test(a.lines[2]) && /self-destruct/.test(a.lines[5]) && a.mode['Analyst · recovered log'] === 'Playback' && a.marker.remains === 'REC' && a.marker.commando === 'chevron', JSON.stringify({ lines: a.lines, mode: a.mode, marker: a.marker }));
    check('staged pilot: completion hands back in play where the Commando stepped back toward the door, camera on the player, focus out of the scene, inputs clear; scuttle is next, the checkpoint saved once, the bay lock open, the pocket line heard', a.out.gs === 'play' && !a.out.scene && a.out.step === 'scuttle' && a.out.saves === 1 && a.out.cp === 'analyst' && a.out.heardPocket && a.out.bayOpen && a.out.px === a.approach.x && a.out.camOk && !a.out.focusInScene && a.out.keys === 0 && !a.out.staged, JSON.stringify(a.out));
    // ---- Next spam: every line still shown once, same outcome.
    const n = await g.ev(`(() => { toAnalyst(); const lines = []; for (let i = 0; i < 30 && scene; i++) { advanceScene(); if (scene) lines.push(sceneCaption.querySelector('.caption-text').textContent); } return { distinct: new Set(lines).size, out: outcome() }; })()`);
    check('staged Next: pressing Next through the scene shows each line, then the same outcome (scuttle, one checkpoint, pocket heard)', n.distinct === 6 && n.out.step === 'scuttle' && n.out.saves === 1 && n.out.heardPocket && n.out.gs === 'play', JSON.stringify(n));
    // ---- Rapid Skip: real presses, Escape spam; the same outcome exactly once and the essential lines replayed once.
    await g.ev(`toAnalyst(); 1`);
    await g.page.click('#scene-skip').catch(() => {});
    for (let i = 0; i < 4; i++) { await g.page.keyboard.press('Escape'); await wait(20); await g.ev(`if (gameState === 'menu') handleMenuInput({ key: 'Escape' }); 1`); }
    const k = await g.ev(`(() => { const queued = story.queue.map(l => l.id).concat(story.caption ? [story.caption.line.id] : []); const out = outcome(); const essential = STORY.SCENES['analyst-recovery'].essential;
      drain(); return { out, counts: essential.map(id => queued.filter(x => x === id).length), heardAfter: story.heard.has('analyst-pocket'), scuttleReady: activeAnchors().includes('scuttle') || anchorSecured('scuttle') || story.heard.has('analyst-pocket') }; })()`);
    check('staged Skip spam: Skip then Escape ×4 reaches the same outcome exactly once (scuttle, one checkpoint, bay open, focus and inputs clean); each essential line replays once; the scuttle prerequisite is heard after', k.out.gs === 'play' && k.out.step === 'scuttle' && k.out.saves === 1 && k.out.bayOpen && !k.out.focusInScene && k.out.keys === 0 && k.out.camOk && k.counts.every(c => c === 1) && k.heardAfter, JSON.stringify(k));
    // ---- Checkpoint retry after the scene: resumes at the analyst on scuttle, no replay, the prerequisite counted as heard.
    const r = await g.ev(`(() => { toAnalyst(); runScene(); player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); retryCheckpoint(); if (window.commandoFilm.open()) finishFilm('t');
      return { gs: gameState, scene: scene && scene.id, step: story.data.steps[story.step].id, pocket: story.heard.has('analyst-pocket'), at: sessionEntry.checkpoint.at }; })()`);
    check('staged checkpoint retry: back at the analyst on the scuttle step, the scene not replayed, its lines counted as heard (the console prerequisite holds)', r.gs === 'play' && !r.scene && r.step === 'scuttle' && r.pocket && r.at === 'analyst', JSON.stringify(r));
    // An older save resuming past the recovery counts the scene's lines too.
    const o = await g.ev(`(() => { campaign = { unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 2024, loadout: defaultLoadout(), elapsed: 0, checkpoint: { step: 1, at: 'analyst', done: ['analyst'], fired: ['corridor', 'breach', 'packet'], loadout: defaultLoadout(), elapsed: 0 } } };
      saveCampaign(campaign); continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); return { step: story.data.steps[story.step].id, pocket: story.heard.has('analyst-pocket') }; })()`);
    check('staged old save: an untagged checkpoint past the recovery resumes on scuttle with the scene\'s lines heard', o.step === 'scuttle' && o.pocket, JSON.stringify(o));
    // ---- A missing mark (off the room's floor): the still fallback plays, with the same outcome.
    const m = await g.ev(`(() => { const marks = STORY.STAGED['analyst-recovery'].marks; const keep = marks.approach; marks.approach = { anchor: 'analyst', dx: -2600 };
      const open = toAnalyst(); const art = sceneArt.hidden ? null : sceneArt.dataset.frame; let i = 0; while (scene && i++ < 20) advanceScene(); marks.approach = keep;
      return { open, art, log: stageLog.filter(x => x.fallback).at(-1), out: outcome() }; })()`);
    check('staged missing mark: a mark outside the room falls back to the still scene (readable art, same lines) and the same outcome', m.open.gs === 'scene' && !m.open.staged && /distant\.webp|orbital-breach/.test(m.art || '') && m.log && /mark approach/.test(m.log.fallback) && m.out.step === 'scuttle' && m.out.saves === 1 && m.out.heardPocket, JSON.stringify(m));
    check('staged: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Missing actor art: the player atlas blocked → the still fallback.
    {
      const b = await page({ films: false, block: ['**/assets/sprites/player*.webp', '**/assets/sprites/player*.png'] });
      await b.ev(HELPERS); await b.ev(SH);
      const r2 = await b.ev(`(() => { const open = toAnalyst(); const log = stageLog.filter(x => x.fallback).at(-1); let i = 0; while (scene && i++ < 20) advanceScene(); return { open, log, out: outcome(), atlas: !!atlases.player }; })()`);
      check('staged missing art: without the Commando atlas the recovery plays as stills, reaching the same outcome', !r2.atlas && r2.open.gs === 'scene' && !r2.open.staged && r2.log && r2.log.fallback === 'actor art' && r2.out.step === 'scuttle' && r2.out.heardPocket && r2.out.saves === 1, JSON.stringify(r2));
      await b.close();
    }
    // ---- Held touch inputs on a phone: a stick held into the scene is dropped, never moves the actor or the player, and needs a fresh press after.
    {
      const t0 = await page({ device: 'Pixel 5', viewport: { width: 844, height: 390 }, films: false });
      await t0.ev(HELPERS); await t0.ev(SH);
      const t = await touch(t0);
      await t0.ev(`campaignAt('station'); window.__saves = 0; tp('analyst'); tick(2); for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; enemies = []; 1`);
      await wait(300);
      await t.down(1, await t.at('#stick-move', 0.85)); await wait(120);
      const held = await t0.ev(`[...touchKeys.keys()].join()`);
      await t0.ev(`pressedKeys.add('Enter'); updateGame(STEP_MS); 1`);
      const during = await t0.ev(`({ gs: gameState, keys: touchKeys.size + keyboardKeys.size, x: player.x, actor: scene && scene.stage && Math.round(scene.stage.actors.commando.x) })`);
      await wait(1500);
      const later = await t0.ev(`({ keys: touchKeys.size, actor: scene && scene.stage && Math.round(scene.stage.actors.commando.x), visibleControls: getComputedStyle(document.getElementById('mobile-controls')).display !== 'none' })`);
      await t0.page.locator('#scene-skip').tap(); await wait(400);
      const after = await t0.ev(`(() => { const x = player.x; for (let i = 0; i < 30; i++) updateGame(STEP_MS); return { gs: gameState, moved: Math.round(player.x - x), keys: [...touchKeys.keys()].join() }; })()`);
      await t.up(1);
      check('staged held touch: a move stick held into the scene is cleared on entry, hidden controls take no input during it, and after Skip the still-held stick does not move the player until pressed again', held === 'ArrowRight' && during.gs === 'scene' && during.keys === 0 && !later.visibleControls && later.keys === 0 && after.gs === 'play' && after.moved === 0, JSON.stringify({ held, during, later, after }));
      check('staged touch: no console errors', !t0.errors.length, t0.errors.join(' | '));
      await t0.close();
    }
  },

  // ------------------------------------------- splash: check for update
  async updater() {
    const fs = await import('node:fs');
    const BUILD = JSON.parse(fs.readFileSync(new URL('../version.json', import.meta.url), 'utf8')).build;
    const NEWER = BUILD.split('.').map((n, i, a) => i === a.length - 1 ? Number(n) + 1 : n).join('.');
    // A splash page with version.json answered by `marker` (an object, a status number, 'abort', or 'hang').
    const open = async ({ base = BASE, query = '', marker = null, device, viewport, delay = 0, doc = null } = {}) => {
      // (As page(): no service worker, and the preload queue gets the shell only; `pwaupdate` covers the worker's updates.)
      const context = await browser.newContext({ serviceWorkers: 'block', ...(device ? { ...devices[device], ...(viewport ? { viewport } : {}) } : { viewport: viewport || { width: 1280, height: 720 } }) });
      const p = await context.newPage();
      await p.route(globPath('**/runtime-assets.json'), async route => {
        const resp = await route.fetch(); const m = await resp.json(); route.fulfill({ response: resp, body: JSON.stringify({ ...m, files: m.files.filter(f => f.g === 'shell') }) });
      });
      const errors = [], navs = [], markers = [], requests = [], loads = [];
      p.on('load', () => loads.push(p.url()));
      p.on('pageerror', e => errors.push(String(e)));
      p.on('framenavigated', f => { if (f === p.mainFrame()) navs.push(f.url()); });
      p.on('request', r => requests.push(r.url()));
      await p.route(globPath('**/version.json'), async route => {
        markers.push(route.request().url());
        const m = typeof marker === 'function' ? marker() : marker;
        if (delay) await new Promise(r => setTimeout(r, delay));
        if (m === 'abort') return route.abort('internetdisconnected');
        if (m === 'hang') return;   // never answers
        if (typeof m === 'number') return route.fulfill({ status: m, body: 'Not found' });
        if (m) return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(m) });
        return route.continue();
      });
      // The destination of an update: `doc(url)` may rewrite the served HTML (a fresh or a stale deployment).
      if (doc) await p.route(url => url.pathname === base && url.searchParams.has('cu'), async route => {
        const resp = await route.fetch(); const body = doc(await resp.text(), new URL(route.request().url()));
        if (body === null) return;   // held: an in-flight navigation
        route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-type': 'text/html' } });
      });
      await p.goto(ORIGIN + base + query);
      await p.evaluate(() => { localStorage.setItem('updater-probe', 'kept'); });
      const state = () => p.evaluate(() => ({ state: document.getElementById('update-status').dataset.state, text: document.getElementById('update-status').textContent, button: document.getElementById('update-check').textContent, disabled: document.getElementById('update-check').getAttribute('aria-disabled') === 'true', focus: document.activeElement && document.activeElement.id, boot: document.body.dataset.boot, url: location.href }));
      const waitState = (...states) => p.waitForFunction(s => s.includes(document.getElementById('update-status').dataset.state), states, { timeout: 12000 }).catch(() => {});
      return { context, p, errors, navs, markers, requests, loads, state, waitState, close: () => context.close() };
    };
    for (const base of ['/SPACE_COMMANDO/', '/']) {
      // Up to date: the live marker matches the page; the marker is fetched below the page's own path, bypassing caches.
      const a = await open({ base });
      await a.p.click('#update-check'); await a.waitState('current', 'error');
      const s = await a.state();
      const req = a.markers[0] && new URL(a.markers[0]);
      const busted = a.requests.filter(u => /\.(js|css)(\?|$)/.test(new URL(u).pathname + '?') && new URL(u).origin === ORIGIN && !/version\.json/.test(u)).filter(u => /(index|story|missions|firefight|station-layout|combat-audio)\.js|styles\.css/.test(u));
      check(`updater ${base}: "Up to date · build ${BUILD}" against the live marker, fetched at ${base}version.json with a cache-busting query; the stylesheet and scripts load with ?v=${BUILD}`, s.state === 'current' && s.text === `Up to date · build ${BUILD}` && req && req.pathname === base + 'version.json' && req.searchParams.has('t') && s.boot === 'start' && busted.length >= 7 && busted.every(u => new URL(u).searchParams.get('v') === BUILD), JSON.stringify({ s, marker: a.markers[0], busted: busted.length }));
      check(`updater ${base}: no console errors`, !a.errors.length, a.errors.join(' | '));
      await a.close();
    }
    // Missing marker, offline, a hung server, a malformed marker: "Could not check"; Tap to start still works after.
    for (const [label, marker] of [['missing marker (404)', 404], ['offline', 'abort'], ['malformed marker', { build: 'latest' }]]) {
      const b = await open({ marker });
      await b.p.click('#update-check'); await b.waitState('error', 'current', 'available');
      const s = await b.state();
      await b.p.click('#launch-game');
      check(`updater ${label}: "Could not check for updates · try again"; the button stays usable and Tap to start still starts`, s.state === 'error' && /Could not check/.test(s.text) && !s.disabled && (await b.state()).boot === 'intro', JSON.stringify(s));
      await b.close();
    }
    {
      const b = await open({ marker: 'hang' });
      await b.p.click('#update-check'); const mid = await b.state(); await wait(8600); const s = await b.state();
      check('updater timeout: a marker that never answers shows "Checking" (button disabled), then gives up after 8 s with "Could not check"', mid.state === 'checking' && mid.disabled && s.state === 'error', JSON.stringify({ mid, s }));
      await b.close();
    }
    // Tap to start during a check: the game starts; the late answer changes nothing.
    {
      const b = await open({ marker: { build: NEWER }, delay: 1500 });
      await b.p.click('#update-check'); const mid = await b.state(); await b.p.click('#launch-game'); await wait(2200);
      const s = await b.state();
      check('updater concurrency: Tap to start works while checking; the answer arriving after the game started leaves the splash state alone (no stale "Update available")', mid.state === 'checking' && s.boot === 'intro' && s.state === 'checking', JSON.stringify({ mid, s }));
      await b.close();
    }
    // The update control never starts the game itself, by click, Enter or Space.
    {
      const b = await open({ marker: 404 });
      await b.p.click('#update-check'); await b.waitState('error'); await b.p.focus('#update-check'); await b.p.keyboard.press('Enter'); await b.p.keyboard.press('Space'); await b.waitState('error'); await b.p.keyboard.press('Space'); await b.waitState('error');
      const s = await b.state();
      check('updater input: clicking, Enter and Space on Check for update (also while it is busy) never start the game, and keyboard focus stays on it', s.boot === 'start' && s.focus === 'update-check', JSON.stringify(s));
      await b.close();
    }
    // Update available → Update now: a cache-busted navigation that keeps the URL's own parameters and hash.
    // Fresh deployment: the destination is the new build → "Updated to build N". Stale HTML (CDN still old) → "still reaching this server", no further reload.
    for (const [label, fresh] of [['fresh deployment', true], ['stale HTML after the update', false]]) {
      const b = await open({ query: '?lang=en&debug=0#title', marker: { build: NEWER }, doc: html => fresh ? html.replace(/<meta name="commando-build" content="[^"]*">/, `<meta name="commando-build" content="${NEWER}">`) : html });
      await b.p.click('#update-check'); await b.waitState('available');
      const av = await b.state();
      await Promise.all([b.p.waitForNavigation({ timeout: 10000 }).catch(() => {}), b.p.click('#update-check')]);
      await b.p.waitForFunction(() => ['updated', 'propagating'].includes(document.getElementById('update-status').dataset.state), null, { timeout: 10000 }).catch(() => {});
      await wait(1200);
      const s = await b.state();
      const dest = b.navs.find(u => /[?&]cu=/.test(u)) || '';
      const kept = await b.p.evaluate(() => localStorage.getItem('updater-probe'));
      const u = new URL(s.url);
      check(`updater ${label}: "Update available · build ${NEWER}" → Update now navigates with cu/cb added and lang, debug and #title kept; ${fresh ? `"Updated to build ${NEWER}"` : '"still reaching this server · try again"'}; the URL is tidied, localStorage kept, exactly one navigation (no reload loop)`,
        av.state === 'available' && av.button === 'Update now' && /[?&]cu=/.test(dest) && /[?&]cb=/.test(dest) && /lang=en/.test(dest) && /debug=0/.test(dest) &&
        s.state === (fresh ? 'updated' : 'propagating') && (fresh ? s.text === `Updated to build ${NEWER}` : /still reaching this server/.test(s.text)) &&
        !u.searchParams.has('cu') && !u.searchParams.has('cb') && u.searchParams.get('lang') === 'en' && u.searchParams.get('debug') === '0' && u.hash === '#title' && kept === 'kept' && b.loads.length === 2 && s.boot === 'start',
        JSON.stringify({ av, s, navs: b.navs, loads: b.loads, kept }));
      await b.close();
    }
    // In-flight navigation: Tap to start while the update is still loading keeps this build and drops the navigation.
    // (Playwright can't evaluate while a navigation is pending, so the page reports its states on the console.)
    {
      const b = await open({ marker: { build: NEWER } });
      const seen = [];
      b.p.on('console', m => { if (m.text().startsWith('UPD ')) seen.push(m.text().slice(4)); });
      await b.p.route(url => url.pathname === BASE && url.searchParams.has('cu'), async route => { await wait(1500); route.abort(); });
      await b.p.click('#update-check'); await b.waitState('available');
      await b.p.evaluate(() => {
        new MutationObserver(() => console.log('UPD ' + document.getElementById('update-status').dataset.state + '|' + document.body.dataset.boot)).observe(document.body, { subtree: true, attributes: true, attributeFilter: ['data-state', 'data-boot'] });
        setTimeout(() => document.getElementById('update-check').click(), 0);
        setTimeout(() => document.getElementById('launch-game').click(), 400);
      });
      await wait(2600);
      const s = await b.state();
      check('updater in-flight: Tap to start during "Updating…" plays the current build (the pending navigation is dropped, no false success)', seen.some(x => x.startsWith('applying|start')) && s.boot !== 'start' && !/[?&]cu=/.test(s.url) && s.state !== 'updated' && b.loads.length === 1, JSON.stringify({ seen, s, loads: b.loads }));
      await b.close();
    }
    // Saves survive an update; mobile readability of the splash with the control.
    {
      const b = await open({ marker: { build: NEWER }, doc: html => html.replace(/<meta name="commando-build" content="[^"]*">/, `<meta name="commando-build" content="${NEWER}">`) });
      await b.p.evaluate(() => { localStorage.setItem('spaceCommandoCampaign', JSON.stringify({ probe: 1 })); });
      const before = await b.p.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]))));
      await b.p.click('#update-check'); await b.waitState('available');
      await Promise.all([b.p.waitForNavigation({ timeout: 10000 }).catch(() => {}), b.p.click('#update-check')]); await wait(800);
      const after = await b.p.evaluate(() => JSON.stringify(Object.fromEntries(Object.keys(localStorage).sort().map(k => [k, localStorage.getItem(k)]))));
      check('updater storage: every localStorage key (campaign, settings, FIREFIGHT records, the probe) is identical after an update', before === after && /updater-probe/.test(after), JSON.stringify({ before: before.slice(0, 200), after: after.slice(0, 200) }));
      await b.close();
    }
    for (const [label, device, viewport] of [['320×568', 'iPhone SE', { width: 320, height: 568 }], ['568×320', 'iPhone SE', { width: 568, height: 320 }], ['390×844', 'Pixel 5', { width: 390, height: 844 }]]) {
      const b = await open({ device, viewport, marker: { build: NEWER } });
      await b.p.tap('#update-check'); await b.waitState('available');
      const r = await b.p.evaluate(() => { const box = id => document.getElementById(id).getBoundingClientRect(); const els = ['launch-game', 'update-check', 'update-status', 'boot-status'].map(id => [id, box(id)]);
        const vw = innerWidth, vh = innerHeight; const off = els.filter(([, b]) => b.left < 0 || b.right > vw || b.top < 0 || b.bottom > vh).map(([id]) => id);
        const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom; const over = [];
        for (let i = 0; i < els.length; i++) for (let j = i + 1; j < els.length; j++) if (hit(els[i][1], els[j][1])) over.push(els[i][0] + '/' + els[j][0]);
        return { off, over, button: Math.round(box('update-check').height), font: parseFloat(getComputedStyle(document.getElementById('update-status')).fontSize) }; });
      const s = await b.state();
      check(`updater ${label}: Tap to start, the boot status, Check for update and its status all on screen without overlap; the button ≥ 40 px tall; tapping it shows "Update available" and leaves the splash up`, !r.off.length && !r.over.length && r.button >= 40 && r.font >= 12 && s.state === 'available' && s.boot === 'start', JSON.stringify({ r, s }));
      await b.close();
    }
  },

  // ------------------------------------------- kill quotas on authored gates
  async quota() {
    const QH = `window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      // Into a gate room (x on its floor), the supplemental spawner off, the player unhurt and armed.
      window.Q = {
        enter(stage, roomId, x) { campaignAt(stage); spawnCooldown = 1e9; player.invulnTimer = 1e9; player.reserveAmmo.pistol = 999; const r = layout.rooms.find(o => o.id === roomId); window.__room = r; Q.place(x); return r; },
        // On the room's floor; with no x given, the spot farthest from the set's entries (spawns keep their distance).
        place(x) { const r = __room; const set = (r.encounters || []).find(s => s.quota && s.steps.includes(story.data.steps[story.step].id));
          if (x == null) { let best = -1; for (let px = r.x0 + 40; px < r.x1 - 72; px += 20) { const reg = layout.regions.find(g => Math.abs(g.y - r.floor) < 1 && g.x0 <= px && g.x1 >= px + 32); if (!reg) continue; const d = Math.min(...set.entries.map(([ex, ey]) => Math.hypot(ex - px, ey - r.floor))); if (d > best) { best = d; x = px; } } }
          feet(x, r.floor); window.__x = x; },
        // Past the 2.5 s "sealed" alert, so the lane shows the gate's own line.
        settle() { Q.pump(160); },
        g: () => gateProgress(__room.id),
        key: () => quotaSet(__room.id, story.data.steps[story.step].id).key,
        st: () => encounterState[Q.key()],
        // Run the room, spawning without the cadence's waits.
        pump(n = 1, hold = true) { for (let i = 0; i < n; i++) { const st = encounterState[Q.key()]; if (st && st.next > 0) st.next = 0; player.health = 100; if (hold) { player.x = __x; player.vx = 0; } updateGame(STEP_MS); } },
        alive: () => enemies.filter(e => e.encounter === Q.key()),
        // One credited kill through the shared defeat path.
        killOne() { for (let i = 0; i < 400 && !Q.alive().length; i++) Q.pump(); const e = Q.alive()[0]; if (!e) return false; damageEnemy(e, 999, 'rifle', 1); Q.pump(); return true; },
        view: () => ({ g: Q.g(), locks: story.locks.map(l => l.id), secured: roomSecured(__room.id), status: statusBox.hidden ? null : statusBox.querySelector('.status-text').textContent })
      };
      1`;
    const g = await page({ films: false });
    await g.ev(HELPERS); await g.ev(QH);
    // The CyberCity and Jungle families' sheets, loaded before their rooms are run.
    await g.ev(`warmStageArt('cyber'); warmStageArt('jungle'); 1`);
    await g.page.waitForFunction(() => window.__ev(`['cybercity-police', 'cybercity-thug', 'jungle-dark-elf', 'jungle-dinosaur'].every(t => expansionArt[t])`), null, { timeout: 20000 }).catch(() => {});
    // ---- Exact threshold, with the doors, the clear rule and the status lane agreeing at every step.
    const ex = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); Q.pump(5); Q.settle(); const T = Q.g().target; const seen = [];
      while (Q.g().kills < T - 1 && seen.length < 60) { if (!Q.killOne()) break; const v = Q.view(); seen.push([v.g.kills, v.g.state, v.locks.length, v.secured, v.status]); }
      const before = Q.view(); Q.killOne(); const after = Q.view(); Q.pump(3); const later = Q.view();
      return { T, id: before.g.id, before, after, later, agree: seen.every(([k, st, locks, sec, status]) => st === 'active' && locks > 0 && sec && status === 'ELIMINATE HOSTILES · ' + k + ' / ' + T), n: seen.length, spawnsAfter: (Q.pump(200), Q.st().spawned) - Q.st().spawned }; })()`);
    check('quota exact threshold: Station quarantine (stable id station/quarantine-deck, 18 on Normal) holds its locks, its clear rule and an ELIMINATE HOSTILES · k / 18 counter at every kill up to 17; the 18th opens all three at once and confirms', ex.id === 'station/quarantine-deck' && ex.T === 18 && ex.agree && ex.n === 17 && ex.before.g.state === 'active' && ex.before.locks.length > 0 && ex.after.g.state === 'met' && ex.after.locks.length === 0 && !ex.after.secured && /clear · 18 \/ 18/.test(ex.after.status), JSON.stringify({ ...ex, before: ex.before.g, after: ex.after }));
    // ---- Multi-enemy grenade: three of the set in one blast, credited once each; hitting the dead again adds nothing.
    const gr = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); for (let i = 0; i < 400 && Q.alive().length < 3; i++) Q.pump();
      const three = Q.alive().slice(0, 3); three.forEach((e, i) => { e.x = 1300 + i * 14; e.y = __room.floor - e.height; e.health = 1; e.vx = 0; });
      const k0 = Q.g().kills; grenades.push({ x: 1314, y: __room.floor - 10, width: 7, height: 7, vx: 0, vy: 0, fuse: 1, resting: true, bounces: 0, id: 990 });
      updateGame(STEP_MS); updateGame(STEP_MS); const k1 = Q.g().kills;
      for (const e of three) damageEnemy(e, 999, 'rifle', 1); for (const e of three) creditDefeat(e);
      return { k0, k1, k2: Q.g().kills, gone: three.every(e => !enemies.includes(e)), credited: three.every(e => e.credited) }; })()`);
    check('quota grenade: one blast killing three of the set credits exactly three; further hits and credits on the dead add nothing', gr.k1 - gr.k0 === 3 && gr.k2 === gr.k1 && gr.gone && gr.credited, JSON.stringify(gr));
    // ---- Non-eligible and out-of-room defeats don't count.
    const ne = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); for (let i = 0; i < 400 && !Q.alive().length; i++) Q.pump();
      const k0 = Q.g().kills;
      // A stray from the supplemental spawner (no encounter), killed in the room.
      spawnEnemy({ type: 'zombie', points: [{ x: 1500, y: __room.floor, region: regionAt(Q.alive()[0]).id, room: 'x' }] }); const stray = enemies.at(-1); stray.encounter = undefined; damageEnemy(stray, 999, 'rifle', 1);
      // One of the set, chased out of the room and killed there.
      const e = Q.alive()[0]; e.x = __room.x1 + 300; damageEnemy(e, 999, 'rifle', 1);
      return { k0, k1: Q.g().kills, outside: Q.st().outside || 0 }; })()`);
    check('quota eligibility: a stray enemy outside the set and a set enemy killed outside its room are not credited (the out-of-room loss is recorded)', ne.k1 === ne.k0 && ne.outside === 1, JSON.stringify(ne));
    // ---- Despawn gives the slot back (bounded); the true count never moves.
    const ds = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); Q.pump(5); const out = [];
      for (let r = 0; r < 5; r++) { for (let i = 0; i < 400 && !Q.alive().length; i++) Q.pump(); const e = Q.alive()[0]; const left = Q.st().left + Q.st().spawned; const k = Q.g().kills;
        e.offRoute = true; e.offRouteTimer = 5000; e.x = __room.x1 + 2000; Q.pump(1); out.push({ despawned: !enemies.includes(e), left: Q.st().left + Q.st().spawned - left, kills: Q.g().kills - k }); }
      return { out, requeued: Q.st().requeued, lost: Q.st().lost || 0 }; })()`);
    // Include reinforcements that spawned on the despawn tick in the balance.
    check('quota despawn: a despawned set enemy is not credited and gives its slot back (three times per set, then the slot is lost and recorded)', ds.out.every(o => o.despawned && o.kills === 0) && ds.requeued === 3 && ds.lost === 2 && ds.out.slice(0, 3).every(o => o.left === 1) && ds.out.slice(3).every(o => o.left === 0), JSON.stringify(ds));
    // ---- Every lane blocked: spawns give up, the gate degrades and releases with its true count and the reason.
    const bl = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); Q.pump(5); Q.settle(); Q.killOne(); Q.killOne(); const k = Q.g().kills;
      const real = spawnEnemy; spawnEnemy = () => false; for (const e of Q.alive()) damageEnemy(e, 999, 'rifle', 1); const kk = Q.g().kills; Q.st().left = Math.min(Q.st().left, 2);
      let t = 0; for (; t < 60 * 30 && Q.g().state === 'active'; t++) Q.pump(); spawnEnemy = real; Q.pump(1);
      const v = Q.view(); return { k, kk, t: Math.round(t / 60), g: v.g, locks: v.locks, status: v.status, skipped: Q.st().skipped }; })()`);
    check('quota blocked lanes: spawns that never happen degrade the gate; it releases ("no more hostiles are coming") with the true count, never a full one, and the doors open', bl.g.state === 'released' && bl.g.why === 'short' && bl.g.kills === bl.kk && bl.g.kills < bl.g.target && !bl.locks.length && /released: no more hostiles are coming · \d+ \/ 18/.test(bl.status) && bl.skipped >= 2, JSON.stringify(bl));
    // ---- Out of ammo: released, says why, keeps the count.
    const am = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); Q.pump(5); Q.settle(); Q.killOne(); Q.killOne(); Q.killOne(); const k = Q.g().kills;
      for (const w of WEAPON_KEYS) { player.ammoInClip[w] = 0; player.reserveAmmo[w] = 0; } player.grenades = 0; Q.pump(2);
      const v = Q.view(); return { k, g: v.g, locks: v.locks, status: v.status, lock: encounterState['lock:quarantine-deck:recover'] }; })()`);
    check('quota out of ammo: the gate releases ("you are out of ammo") with the true count; doors open; the lock records why', am.g.state === 'released' && am.g.why === 'no ammo' && am.g.kills === am.k && !am.locks.length && /out of ammo · 3 \/ 18/.test(am.status) && am.lock.state === 'done', JSON.stringify(am));
    // ---- Difficulty: targets scale with the budget, ordered, never above it; the gate opens at exactly its target on each.
    const df = await g.ev(`(() => { const out = {}; for (const d of ['easy', 'normal', 'hard']) { SETTINGS.difficulty = d; Q.enter('station', 'quarantine-deck', 1150); Q.pump(5);
        const T = Q.g().target; let k = 0; while (Q.g().kills < T - 1 && k++ < 80) Q.killOne(); const held = Q.g().state; Q.killOne(); out[d] = { T, held, open: Q.g().state, budget: Math.round(24 * ENCOUNTER_SCALE[d]) }; }
      SETTINGS.difficulty = 'normal';
      const all = {}; for (const d of ['easy', 'normal', 'hard']) { SETTINGS.difficulty = d; for (const m of Object.values(window.SpaceMissions)) for (const r of m.rooms) for (const set of r.encounters || []) if (set.quota) (all[set.quota.id + ':' + set.steps] ||= {})[d] = [quotaTarget(set), Math.round(set.budget * ENCOUNTER_SCALE[d])]; }
      SETTINGS.difficulty = 'normal'; return { out, all }; })()`);
    const allOk = Object.values(df.all).every(v => v.easy[0] <= v.normal[0] && v.normal[0] <= v.hard[0] && ['easy', 'normal', 'hard'].every(d => v[d][0] <= v[d][1] && v[d][0] >= 3));
    check('quota difficulty: Easy < Normal < Hard targets (quarantine 14 / 18 / 23), each opening at exactly its target; all 23 quotas stay within their scaled budget', df.out.easy.T === 14 && df.out.normal.T === 18 && df.out.hard.T === 23 && ['easy', 'normal', 'hard'].every(d => df.out[d].held === 'active' && df.out[d].open === 'met') && Object.keys(df.all).length === 23 && allOk, JSON.stringify(df.out));
    // ---- Leaving and re-entering: one contextual counter, never stale; a met gate never re-seals.
    const re = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); Q.pump(5); Q.settle(); Q.killOne(); Q.killOne();
      const inside = Q.view().status; feet(600, 528); Q.pump(2, false); const outside = statusBox.hidden ? null : statusBox.querySelector('.status-text').textContent;
      feet(1150, __room.floor); Q.pump(2); const back = Q.view(); while (Q.g().state === 'active') Q.killOne(); Q.pump(5);
      feet(600, 528); Q.pump(30, false); feet(1150, __room.floor); Q.pump(120); const again = Q.view();
      return { inside, outside, back: back.status, met: again.g.state, locks: again.locks, counter: /ELIMINATE/.test(again.status || '') }; })()`);
    check('quota re-entry: the counter shows only inside the room (none outside, the same true count on return); a met gate stays open with no counter or new seal', /ELIMINATE HOSTILES · 2 \/ 18/.test(re.inside) && !/ELIMINATE/.test(re.outside || '') && /ELIMINATE HOSTILES · 2 \/ 18/.test(re.back) && re.met === 'met' && !re.locks.length && !re.counter, JSON.stringify(re));
    // ---- A lock never closes on the player standing in its doorway.
    const dw = await g.ev(`(() => { Q.enter('station', 'quarantine-deck', 1150); const c = layout.connectors.find(c => c.id === 'quarantine-crawlway'); feet(c.at[0] - 20, __room.floor); window.__x = player.x;
      let held = false; for (let i = 0; i < 200 && !Q.alive().length; i++) { Q.pump(); if (story.locks.some(l => l.id === c.id)) held = true; } Q.pump(20);
      return { held, alive: Q.alive().length, gate: Q.g().state }; })()`);
    check('quota locks: a lock never seals on the player standing in its doorway (the gate still counts)', !dw.held && dw.alive > 0 && dw.gate === 'active', JSON.stringify(dw));
    // ---- Objectives and exits: a clearOf console and exit wait on the same gate; the timed escape has no quota.
    const ob = await g.ev(`(() => { const out = {};
      // CyberCity: the impound terminal waits on the impound gate.
      Q.enter('cyber', 'impound'); Q.pump(5); out.terminal = { gate: Q.g().id, locked: anchorSecured('terminal'), near: activeAnchors().includes('terminal') };
      while (Q.g().state === 'active') if (!Q.killOne()) break; out.terminal.after = anchorSecured('terminal'); out.terminal.state = Q.g().state;
      // Jungle: the hauler exit waits on the freight gantry gate during the hauler step.
      campaignAt('jungle'); story.step = story.data.steps.findIndex(s => s.id === 'hauler'); beginStep(); story.fired.add('hauler-reveal'); syncDoors(true); window.__room = layout.rooms.find(o => o.id === 'freight-gantry'); Q.place(); spawnCooldown = 1e9; player.invulnTimer = 1e9;
      Q.pump(5); out.exit = { gate: Q.g() && Q.g().id, open: storyExitOpen() }; let k = 0; while (Q.g().state === 'active' && k++ < 60) Q.killOne(); out.exit.after = storyExitOpen(); out.exit.state = Q.g().state;
      // Station: the timed escape step has no quota anywhere, and its encounters never hold the shuttle.
      campaignAt('station'); story.step = story.data.steps.findIndex(s => s.timer); beginStep(); out.escape = layout.rooms.filter(r => gateProgress(r.id)).length;
      return out; })()`);
    check('quota objectives: the impound terminal stays locked out until the impound gate opens; the Jungle exit waits on the freight gantry gate; the timed escape has no quota', ob.terminal.gate === 'cyber/impound' && ob.terminal.locked && ob.terminal.after === false && ob.exit.gate === 'jungle/freight-gantry' && ob.exit.open === false && ob.exit.after === true && ob.escape === 0, JSON.stringify(ob));
    // ---- Checkpoint retry: unfinished gates reset deterministically; gates behind the checkpoint are derived as cleared (old saves too).
    const cp = await g.ev(`(() => { const run = tagged => { campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: { stage: 'jungle', seed: 2024, loadout: defaultLoadout(), elapsed: 0,
          checkpoint: { step: 0, at: 'annex-door', done: [], fired: ['mast', 'annex'], loadout: defaultLoadout(), elapsed: 0, ...(tagged ? { layout: 'jungle@' + window.SpaceMissions.jungle.version } : {}) } } };
        saveCampaign(campaign); continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true);
        const states = Object.fromEntries(['crash-basin', 'ravine-floor', 'relay-perimeter'].map(id => [id, gateProgress(id)?.state + '/' + (gateProgress(id)?.why || '')]));
        return { at: sessionEntry.checkpoint && sessionEntry.checkpoint.at, states }; };
      const a = run(true), b = run(false);
      // Partial progress, then a checkpoint retry: the unfinished gate starts from zero.
      window.__room = layout.rooms.find(o => o.id === 'relay-perimeter'); Q.place(); story.fired.add('elves'); spawnCooldown = 1e9; player.invulnTimer = 1e9;
      Q.pump(5); Q.killOne(); Q.killOne(); const mid = Q.g().kills; player.invulnTimer = 0; damagePlayer(1e6); for (let i = 0; i < 5; i++) updateGame(STEP_MS); retryCheckpoint(); if (scene) closeScene(true);
      return { a, b, mid, after: gateProgress('relay-perimeter'), lockAfter: encounterState['lock:relay-perimeter:relay'] || null }; })()`);
    check('quota checkpoint: resuming at the annex door (current or untagged old save) derives the basin and ravine gates as cleared, leaves the perimeter fresh; a retry mid-fight resets its count to zero', cp.a.at === 'annex-door' && cp.b.at === 'annex-door' && cp.a.states['crash-basin'] === 'released/restored' && cp.a.states['ravine-floor'] === 'released/restored' && cp.a.states['relay-perimeter'].startsWith('idle') && JSON.stringify(cp.a.states) === JSON.stringify(cp.b.states) && cp.mid === 2 && cp.after.kills === 0 && cp.after.state === 'idle' && !cp.lockAfter, JSON.stringify(cp));
    // ---- FIREFIGHT and Quickplay keep their own rules: no gate, no credit, no quota line.
    const ff = await g.ev(`(() => { campaign = { unlocked: STAGES.map(s => s.id), cleared: STAGES.map(s => s.id), entry: null }; startFirefight('station', 3); for (let i = 0; i < 60 * 8 && !enemies.length; i++) updateGame(STEP_MS);
      const e = enemies[0]; if (e) damageEnemy(e, 999, 'rifle', 1); for (let i = 0; i < 10; i++) updateGame(STEP_MS);
      syncStoryHud(); const out = { killed: !!e, gates: (layout.rooms || []).filter(r => gateProgress(r.id)).length, quotaKeys: Object.keys(encounterState).filter(k => k.startsWith('gate:')).length, label: objectivePanel.querySelector('.objective-label').textContent, quotaLine: /ELIMINATE/.test(statusBox.querySelector('.status-text').textContent) && !statusBox.hidden };
      startQuickplay('cyber'); for (let i = 0; i < 60; i++) updateGame(STEP_MS); out.quick = { story: !!story, gates: Object.keys(encounterState).filter(k => k.startsWith('gate:')).length };
      return out; })()`);
    check('quota isolation: FIREFIGHT kills credit no gate and show no quota line (its wave tracker stays); Quickplay has no gates', ff.killed && ff.gates === 0 && ff.quotaKeys === 0 && ff.label === 'FIREFIGHT' && !ff.quotaLine && !ff.quick.story && ff.quick.gates === 0, JSON.stringify(ff));
    check('quota: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Missing art: a gate whose families can't deploy releases ("no hostiles could deploy") at 0, never a full count.
    {
      const m = await page({ films: false, block: ['**/expansion-enemies/*.webp'] });
      await m.ev(HELPERS); await m.ev(QH);
      await m.ev(`Q.enter('jungle', 'crash-basin'); 1`);
      await m.page.waitForFunction(() => window.__ev(`expansionFailed['jungle-dinosaur'] && expansionFailed['jungle-dark-elf']`), null, { timeout: 15000 }).catch(() => {});
      const r = await m.ev(`(() => { Q.pump(120); const v = Q.view(); return { g: v.g, locks: v.locks, st: Q.st() }; })()`);
      check('quota missing art: with both Jungle sheets gone the basin spawns nobody; its gate never seals and reports 0 / target, never met', r.g && r.g.kills === 0 && r.g.state !== 'met' && !r.locks.length && r.st.reduced, JSON.stringify(r));
      await m.close();
    }
  },

  // ------------------------------------------- combat behaviours and the kill economy
  async combat() {
    // Seeded Math.random for every page in this group: rolls repeat run to run.
    const seeded = seed => { let a = seed >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
    const g = await page({ films: false, init: seeded, initArg: 7 });
    await g.ev(HELPERS); await g.ev(CB);
    await g.page.waitForFunction(() => window.__ev(`['cybercity-police', 'cybercity-thug', 'jungle-dark-elf', 'jungle-dinosaur'].every(t => expansionArt[t] || (warmExpansionArt(t.startsWith('cyber') ? 'cyber' : 'jungle'), false))`), null, { timeout: 20000 }).catch(() => {});

    // ---- Economy: expected drops per kill against the old roll (analytic), over a large seeded sample.
    const econ = await g.ev(`(() => {
      const OLD_GOLD = { zombie: [4, 7], ghost: [6, 10], robot: [5, 8], alien: [5, 9] };
      const OLD_CHANCE = { easy: { zombie: 0.7, ghost: 0, robot: 0.8, alien: 0.75 }, normal: { zombie: 0.62, ghost: 0, robot: 0.72, alien: 0.66 }, hard: { zombie: 0.54, ghost: 0, robot: 0.64, alien: 0.58 } };
      const value = k => WEAPONS[k].ammoDrop * WEAPONS[k].damage * (WEAPONS[k].pellets || 1);
      // Relevant: owned, or the next weapon to buy (its rounds bank toward it).
      const rel = owned => [...owned, WEAPON_KEYS.filter(k => !owned.includes(k)).sort((a, b) => WEAPONS[a].cost - WEAPONS[b].cost)[0]].filter(Boolean);
      const oldUsable = (d, fam, owned) => { const t = ENEMY_DROP_TABLES[fam] || []; const W = t.reduce((s, x) => s + x.weight, 0); return W ? OLD_CHANCE[d][fam] * t.filter(x => rel(owned).includes(x.item)).reduce((s, x) => s + x.weight / W * value(x.item), 0) : 0; };
      const loadouts = { pistol: ['pistol'], rifle: ['pistol', 'rifle'], shotgun: ['pistol', 'rifle', 'shotgun'], all: ['pistol', 'rifle', 'shotgun', 'laser'] };
      const N = 20000, out = {};
      for (const d of ['easy', 'normal', 'hard']) { SETTINGS.difficulty = d; out[d] = {};
        for (const [name, owned] of Object.entries(loadouts)) { for (const k of WEAPON_KEYS) player.ownedWeapons[k] = owned.includes(k);
          for (const fam of ['zombie', 'ghost', 'robot', 'alien']) { let gold = 0, usable = 0, wasted = 0, health = 0;
            for (let i = 0; i < N; i++) { const r = rollKillDrops(fam); gold += r.gold; if (r.ammo) { if (rel(owned).includes(r.ammo.key)) usable += value(r.ammo.key); else wasted++; } if (r.health) health++; }
            const oldGold = (OLD_GOLD[fam][0] + OLD_GOLD[fam][1]) / 2;
            out[d][name + ':' + fam] = { gold: gold / N / oldGold, usable: oldUsable(d, fam, owned) ? usable / N / oldUsable(d, fam, owned) : (usable ? Infinity : 1), wasted, health: health / N, goldPerKill: +(gold / N).toFixed(2), usablePerKill: +(usable / N).toFixed(2) }; } } }
      SETTINGS.difficulty = 'normal'; out.scale = AMMO_SCALE; return out; })()`);
    // These families still use the prior ammunition tables.
    const SAME = ['zombie', 'ghost', 'alien'];
    const kept = (d, families = SAME) => Object.entries(econ[d]).filter(([k]) => families.includes(k.split(':')[1])).map(([, v]) => v);
    check('economy gold: common families pay at least 30% less in Normal than the previous build',
      kept('normal').every(v => v.gold <= 0.88 * 0.7), JSON.stringify(kept('normal').map(v => v.gold)));
    const goldBounds = await g.ev(`(() => {
      const random = Math.random, prior = SETTINGS.difficulty;
      const ranges = [];
      try {
        for (const difficulty of ['easy', 'normal', 'hard']) {
          SETTINGS.difficulty = difficulty;
          for (const [mode, modifier] of Object.entries(MODE_DROPS)) {
            for (const family of Object.keys(FAMILY_DROPS)) {
              Math.random = () => 0;
              const min = rollKillDrops(family, modifier).gold;
              Math.random = () => 0.99999;
              const max = rollKillDrops(family, modifier).gold;
              ranges.push({ difficulty, mode, family, min, max });
            }
          }
        }
        return { ranges, futureBoost: rollKillDrops('jungle-dinosaur', { ...MODE_DROPS.campaign, gold: 3 }).gold };
      } finally { Math.random = random; SETTINGS.difficulty = prior; }
    })()`);
    const strongest = ['robot', 'jungle-dinosaur', 'jungle-dark-elf'];
    check('economy gold cap: every family and mode stays at 1–10, only the toughest can reach 10, and the cap survives a boosted mode',
      goldBounds.ranges.every(r => r.min >= 1 && r.max <= 10 && (r.max < 10 || strongest.includes(r.family))) &&
      strongest.every(f => goldBounds.ranges.some(r => r.difficulty === 'normal' && r.mode === 'campaign' && r.family === f && r.max === 10)) &&
      goldBounds.futureBoost === 10, JSON.stringify(goldBounds));
    check('economy purchasing power: the first rifle needs more typical kills, while one common kill pays for a pistol refill',
      50 / econ.normal['pistol:zombie'].goldPerKill > 75 / (5.5 * 0.88) &&
      2 <= econ.normal['pistol:zombie'].goldPerKill);
    check('economy ammo (unchanged families): usable ammo per kill is AMMO_SCALE × the old roll for every loadout (±3%), never for a weapon beyond the next purchase', ['normal', 'hard', 'easy'].every(d => kept(d, ['ghost', 'alien']).filter(v => v.usablePerKill).every(v => Math.abs(v.usable - econ.scale[d]) <= 0.03 + 1e-9) && kept(d).every(v => v.wasted === 0)), JSON.stringify(kept('normal').map(v => v.usable)));
    check('economy difficulty order: usable ammo and gold per kill Easy ≥ Normal ≥ Hard for every loadout and family', Object.keys(econ.normal).every(k => econ.easy[k].usablePerKill >= econ.normal[k].usablePerKill - 0.05 && econ.normal[k].usablePerKill >= econ.hard[k].usablePerKill - 0.05 && econ.easy[k].goldPerKill >= econ.normal[k].goldPerKill - 0.05 && econ.normal[k].goldPerKill >= econ.hard[k].goldPerKill - 0.05), '');
    // Every family has its own row; the tough ones pay more; game types scale the drops.
    const fam = await g.ev(`(() => { const N = 8000, out = {}; SETTINGS.difficulty = 'normal'; for (const k of WEAPON_KEYS) player.ownedWeapons[k] = ['pistol', 'rifle', 'shotgun'].includes(k);
      const value = k => WEAPONS[k].damage * (WEAPONS[k].pellets || 1);
      for (const [mode, m] of Object.entries(MODE_DROPS)) { out[mode] = {};
        for (const f of Object.keys(FAMILY_DROPS)) { let gold = 0, ammo = 0, health = 0, heal = 0;
          for (let i = 0; i < N; i++) { const r = rollKillDrops(f, m); gold += r.gold; if (r.ammo) ammo += r.ammo.value * value(r.ammo.key); if (r.health) { health++; heal += r.heal; } }
          out[mode][f] = { gold: +(gold / N).toFixed(2), ammo: +(ammo / N).toFixed(2), health: +(health / N).toFixed(3), heal: health ? heal / health : 0 }; } }
      return out; })()`);
    const C = fam.campaign;
    check('economy families: every family rolls its own row; the tough families (Sentry, dinosaur, dark elf) pay more gold per kill than the light ones (Breach Infantry, thug), and the Sentry and dinosaur drop 10-point health packs', ['robot', 'jungle-dinosaur', 'jungle-dark-elf'].every(f => ['zombie', 'cybercity-thug'].every(l => C[f].gold > C[l].gold * 1.4)) && C.robot.heal === 10 && C['jungle-dinosaur'].heal === 10 && C.zombie.heal === 5 && C.robot.ammo > C.zombie.ammo, JSON.stringify(C));
    const ratio = (mode, key) => Object.keys(C).filter(f => C[f][key] > 0).map(f => fam[mode][f][key] / C[f][key]);
    const near = (xs, want, tol) => xs.every(x => Math.abs(x - want) <= tol);
    check('economy game types: Survival (restocks) pays ~0.85× gold, ~0.9× ammo and ~0.6× health of the campaign; Capture the Flag ~0.9× gold, ~1.15× ammo, ~1.3× health; Infiltrate and Destroy ~1× gold, ~1.1× ammo, ~1.15× health', near(ratio('survival', 'gold'), 0.85, 0.05) && near(ratio('survival', 'health'), 0.6, 0.12) && near(ratio('ctf', 'health'), 1.3, 0.15) && near(ratio('infiltrate', 'gold'), 1, 0.05) && ratio('ctf', 'ammo').every(x => x > 1.05) && ratio('survival', 'ammo').every(x => x < 0.97), JSON.stringify({ survival: ratio('survival', 'ammo'), ctf: ratio('ctf', 'ammo') }));

    // ---- The single defeat path: bullet and grenade kills drop, and the callout names what spawned.
    const kills = await g.ev(`(() => { const out = [];
      for (const weapon of ['rifle', 'grenade']) { arena('station', 'zombie', 120); const e = __e; const n = pickups.length, f = floatingTexts.length;
        const dir = 1; if (weapon === 'grenade') { e.health = 1; grenades.push({ x: e.x + 8, y: e.y + e.height - 8, width: 7, height: 7, vx: 0, vy: 0, fuse: 1, resting: true, bounces: 0, id: 999 }); for (let i = 0; i < 4; i++) updateGame(STEP_MS); }
        else damageEnemy(e, 99, 'rifle', dir);
        const spawned = pickups.slice(n).map(p => p.type === 'ammo' ? 'ammo:' + p.ammoType : p.type + (p.type === 'gold' ? ':' + p.value : ''));
        const label = floatingTexts.slice(f).map(t => t.text).find(t => /^\\+\\d+G/.test(t));
        out.push({ weapon, gone: !enemies.includes(e), spawned, label }); }
      return out; })()`);
    const labelOk = k => { const gold = k.spawned.find(x => x.startsWith('gold:'))?.slice(5); return k.label && k.label.startsWith('+' + gold + 'G') && /\+(PISTOL|RIFLE|SHELLS|CELL)/.test(k.label) === k.spawned.some(x => x.startsWith('ammo')) && /\+HP/.test(k.label) === k.spawned.includes('health'); };
    check('defeat path: bullet and grenade kills both remove the enemy, drop gold, and show a callout that names exactly what spawned', kills.length === 2 && kills.every(k => k.gone && labelOk(k)), JSON.stringify(kills));

    // ---- Breach Infantry: committed rush; a whiff leaves it rooted in its recovery pose.
    const zb = await g.ev(`(() => { const run = dodge => { arena('station', 'zombie', 64); const e = __e; let wind = null, strike = null, hp = 100, rooted = null, x0 = null, pose = null;
        for (let i = 0; i < 60 * 4; i++) { hold(); updateGame(STEP_MS);
          if (e.windupTimer > 0 && wind === null) wind = i;
          if (e.attackTimer > 115 && strike === null) { strike = i; if (dodge) { player.x = __px - 140; __px -= 140; } }
          if (e.recoverTimer > 400 && rooted === null) { rooted = e.recoverTimer; x0 = e.x; pose = enemySprite(e).frame === clipFrame('enemies', 'zombieAttack', 1e6); }
          if (rooted !== null && e.recoverTimer > 0) { if (Math.abs(e.x - x0) > 0.5) rooted = -1; }
          if (strike !== null && i > strike + 60) break; }
        return { wind, strike, telegraphMs: strike !== null && wind !== null ? Math.round((strike - wind) * STEP_MS) : null, hit: player.health < 100, rooted, pose }; };
      return { stand: run(false), dodge: run(true) }; })()`);
    check('Breach Infantry: a ≥300 ms windup telegraphs the rush; standing still it lands; dodged, it whiffs and stays rooted ~700 ms in its recovery pose', zb.stand.telegraphMs >= 300 && zb.stand.hit && !zb.dodge.hit && zb.dodge.rooted >= 600 && zb.dodge.pose, JSON.stringify(zb));
    // Rechecked as it resolves: a crate dropped between them during the windup cancels the strike.
    const zc = await g.ev(`(() => { arena('station', 'zombie', 64); const e = __e; let canceled = null;
      for (let i = 0; i < 60 * 2; i++) { hold(); updateGame(STEP_MS); if (e.windupTimer > 0 && e.windupTimer < 120 && !window.__crate) { window.__crate = { x: e.x - 14, y: __py - 30, width: 10, height: 30, role: 'cover' }; obstacles.push(__crate); }
        if (window.__crate && e.windupTimer === 0) { canceled = { strike: e.attackTimer, recover: e.recoverTimer }; break; } }
      obstacles = obstacles.filter(o => o !== window.__crate); window.__crate = null; return canceled; })()`);
    check('Breach Infantry: cover placed during the windup cancels the strike when it resolves', zc && zc.strike === 0 && zc.recover > 0, JSON.stringify(zc));

    // ---- Phase Echo: slower in close, a long feint, then a clean retreat after every strike.
    const gh = await g.ev(`(() => { arena('station', 'ghost', 110); const e = __e; let wind = null, strike = null, retreat = null, d0 = null, d1 = null, attackedDuring = false;
      for (let i = 0; i < 60 * 8; i++) { hold(); player.health = 100; updateGame(STEP_MS);
        if (e.windupTimer > 0 && wind === null) wind = i;
        if (e.attackTimer > 115 && strike === null) strike = i;
        if (e.retreatTimer > 0 && retreat === null) { retreat = e.retreatTimer; d0 = Math.abs(e.x - player.x); }
        if (retreat !== null && e.retreatTimer > 0) { d1 = Math.abs(e.x - player.x); if (e.windupTimer > 0 || e.attackTimer > 115) attackedDuring = true; }
        if (retreat !== null && e.retreatTimer === 0) break; }
      return { telegraphMs: strike !== null ? Math.round((strike - wind) * STEP_MS) : null, retreat, opened: d1 - d0, attackedDuring }; })()`);
    check('Phase Echo: a ≥400 ms feint before contact, then a ~950 ms retreat that opens distance with no attack in it', gh.telegraphMs >= 400 && gh.retreat >= 900 && gh.opened > 40 && !gh.attackedDuring, JSON.stringify(gh));

    // ---- Sentry: holds its lane, a visible brace, downtime after the shot; a lane left mid-brace wastes it.
    const se = await g.ev(`(() => { const run = leave => { arena('station', 'robot', 240); const e = __e; let brace = null, shot = null, held = 0, moved = 0, bullets = 0, x0 = null, still = 0;
        for (let i = 0; i < 60 * 5; i++) { hold(); player.health = 100; const nb = enemyBullets.length; const ex = e.x; updateGame(STEP_MS);
          if (enemyBullets.length > nb) { bullets++; if (shot === null) shot = i; }
          if (e.queuedShot && brace === null) brace = i;
          if (leave && brace !== null) { player.y = __py - 200 - player.height; player.vy = 0; }
          if (shot !== null && e.holdTimer > 0) { held++; if (Math.abs(e.x - ex) > 0.01) moved++; }
          if (brace === null && e.holdsLane) { still++; if (Math.abs(e.x - ex) > 0.01) moved++; }
          if (leave && brace !== null && i > brace + 60) break; if (!leave && shot !== null && i > shot + 50) break; }
        return { braceMs: shot !== null ? Math.round((shot - brace) * STEP_MS) : null, heldMs: Math.round(held * STEP_MS), moved, bullets, still }; };
      return { open: run(false), left: run(true) }; })()`);
    check('Sentry: holds its lane standing still, braces ≥550 ms before the bolt, stands down ≥500 ms after; a lane left mid-brace fires nothing', se.open.braceMs >= 550 && se.open.heldMs >= 500 && se.open.moved === 0 && se.open.bullets === 1 && se.left.bullets === 0, JSON.stringify(se));

    // ---- Ravel Scout: a two-bolt volley from a fair lane (same total damage), then repositions; never point-blank.
    const rs = await g.ev(`(() => { arena('station', 'alien', 220); const e = __e; const times = [], dmg = []; let repo = null, windDuring = false;
      for (let i = 0; i < 60 * 5; i++) { hold(); player.health = 100; const nb = enemyBullets.length; updateGame(STEP_MS);
        for (const b of enemyBullets.slice(nb)) { times.push(i); dmg.push(b.damage); }
        if (e.repositionTimer > 0 && repo === null) repo = { left: e.repositionTimer, x: e.x };
        if (repo && e.repositionTimer > 0 && e.queuedShot) windDuring = true;
        if (repo && e.repositionTimer === 0) { repo.moved = Math.round(Math.abs(e.x - repo.x)); break; } }
      const close = (() => { arena('station', 'alien', 60); const c = __e; let wound = false; for (let i = 0; i < 60 * 2; i++) { hold(); c.x = __px + 60; updateGame(STEP_MS); if (c.queuedShot) wound = true; } return wound; })();
      return { volley: times.length, gapMs: times.length > 1 ? Math.round((times[1] - times[0]) * STEP_MS) : null, total: dmg.reduce((a, b) => a + b, 0), repo, windDuring, pointBlank: close }; })()`);
    check('Ravel Scout: a two-bolt volley ~200 ms apart totalling 6 on Normal, then a ~700 ms reposition that moves it with no windup; no volley from point-blank (60 px)', rs.volley === 2 && rs.gapMs >= 180 && rs.gapMs <= 240 && rs.total === 6 && rs.repo && rs.repo.left >= 650 && rs.repo.moved > 20 && !rs.windDuring && !rs.pointBlank, JSON.stringify(rs));

    // ---- Threat cap: five Sentries in one lane never brace more than the cap at once, per difficulty.
    const cap = await g.ev(`(() => { const out = {}; for (const d of ['easy', 'normal', 'hard']) { SETTINGS.difficulty = d; arena('station', 'robot', 200);
        for (let k = 1; k < 5; k++) { const e0 = __e; spawnEnemy({ type: 'robot', points: [{ x: __px + 260 + k * 90, y: __py, region: regionAt(e0).id, room: 'x' }] }); const r = enemies.at(-1); if (r !== e0) { r.x = __px + 200 + k * 36; r.spawnGrace = 0; r.shootTimer = 0; } }
        let peak = 0, shots = 0; for (let i = 0; i < 60 * 8; i++) { hold(); player.health = 100; player.invulnTimer = 1e9; const nb = enemyBullets.length; updateGame(STEP_MS); shots += enemyBullets.length > nb ? 1 : 0; peak = Math.max(peak, countThreats()); }
        out[d] = { peak, shots, n: enemies.length }; } SETTINGS.difficulty = 'normal'; return out; })()`);
    check('threat cap: at most 1 / 2 / 3 high-threat attacks at once on Easy / Normal / Hard (five Sentries in a lane), and they still fire', cap.easy.peak === 1 && cap.normal.peak === 2 && cap.hard.peak <= 3 && cap.easy.shots > 0 && cap.normal.shots > 0 && cap.hard.shots > 0, JSON.stringify(cap));

    // ---- Pause holds a windup; retry clears every attack.
    const pr = await g.ev(`(() => { arena('station', 'robot', 240); const e = __e; for (let i = 0; i < 200 && !e.queuedShot; i++) { hold(); updateGame(STEP_MS); }
      const w0 = e.windupTimer; handleMenuInput({ key: 'Escape' }); const paused = gameState; return { w0, paused }; })()`);
    await wait(700);
    const pr2 = await g.ev(`(() => { const w1 = __e.windupTimer; handleMenuInput({ key: 'Escape' }); const resumed = gameState; retryStage(); if (scene) closeScene(true);
      return { w1, resumed, threats: countThreats(), enemies: enemies.filter(e => e.queuedShot || e.special || e.windupTimer > 0).length, bullets: enemyBullets.length }; })()`);
    check('pause/retry: a Sentry\'s brace is frozen while paused; a retry leaves no attack, threat or bolt in flight', pr.w0 > 0 && pr.paused === 'menu' && pr2.w1 === pr.w0 && pr2.resumed === 'play' && pr2.threats === 0 && pr2.enemies === 0 && pr2.bullets === 0, JSON.stringify({ pr, pr2 }));

    // ---- Expansion families.
    const ex = await g.ev(`(() => { const out = {};
      // Thug: a committed dash from further out; a miss holds its recovery pose ~650 ms.
      { arena('cyber', 'cybercity-thug', 100); const e = __e; let start = null, held = null, hit = false;
        for (let i = 0; i < 60 * 4; i++) { hold(); player.health = 100; updateGame(STEP_MS); const sp = e.special;
          if (sp && start === null) { start = Math.round(Math.abs(e.x - player.x)); player.y -= 120; }   // out of its level: the dash misses
          if (sp && sp.hold > 0 && held === null) held = sp.hold; if (sp && sp.hit) hit = true; if (start !== null && !sp) break; }
        out.thug = { start, held, hit }; }
      // Dinosaur: no pounce without landing room; a landing holds exposed ~600 ms (heavier weapons land more; see tactics).
      { arena('jungle', 'jungle-dinosaur', 150); const e = __e; let landed = null, held = 0, dmg = null;
        for (let i = 0; i < 60 * 5; i++) { hold(); player.health = 100; player.invulnTimer = 1e9; updateGame(STEP_MS); const sp = e.special;
          if (sp && sp.vulnerable) { held++; if (dmg === null) { const h = e.health; damageEnemy(e, 1, 'pistol', 1); dmg = h - e.health; } }
          if (landed === null && sp && sp.vulnerable) landed = i; if (landed !== null && !sp) break; }
        out.dino = { vulnerableMs: Math.round(held * STEP_MS), dmg };
        arena('jungle', 'jungle-dinosaur', 150); const d = __e; const wall = { x: d.x - 70, y: __py - 60, width: 16, height: 60, role: 'wall' }; obstacles.push(wall);
        let pounced = false; for (let i = 0; i < 60 * 3; i++) { hold(); updateGame(STEP_MS); if (d.special && d.special.fired) pounced = true; } obstacles = obstacles.filter(o => o !== wall);
        out.dino.blocked = pounced; }
      // Dark Elf: breaking the lance's line during its windup costs it 1.5 s.
      { arena('jungle', 'jungle-dark-elf', 220); const e = __e; let after = null, beam = false;
        for (let i = 0; i < 60 * 3; i++) { hold(); player.health = 100; const nb = beams.length; updateGame(STEP_MS); if (beams.length > nb) beam = true;
          if (e.special && !e.special.fired && e.special.t > 60 && !window.__wall) { window.__wall = { x: e.x - 30, y: __py - 80, width: 16, height: 80, role: 'wall' }; obstacles.push(__wall); }
          if (window.__wall && !e.special) { after = e.shootTimer; break; } }
        obstacles = obstacles.filter(o => o !== window.__wall); window.__wall = null; out.elf = { cooldown: after, beam }; }
      // Police: with the lane blocked they push in; with it open they hold.
      { arena('cyber', 'cybercity-police', 300); const e = __e; const wall = { x: __px + 60, y: __py - 80, width: 16, height: 80, role: 'cover' }; obstacles.push(wall);
        const d0 = Math.abs(e.x - player.x); let shots = 0; for (let i = 0; i < 60 * 4; i++) { hold(); const nb = enemyBullets.length; updateGame(STEP_MS); if (enemyBullets.length > nb && enemyBullets.at(-1).kind === 'police') shots++; }
        out.police = { d0: Math.round(d0), d1: Math.round(Math.abs(e.x - player.x)), blocked: Math.round(e.laneBlockedFor || 0), shotsBehindCover: 0 };
        obstacles = obstacles.filter(o => o !== wall); }
      return out; })()`);
    check('thug: a committed dash from ~100 px; when it misses it holds its recovery ~650 ms', ex.thug.start >= 80 && ex.thug.held >= 600 && !ex.thug.hit, JSON.stringify(ex.thug));
    check('dinosaur: its landing stays exposed (a pistol\'s 1 lands as 1.25) for ≥600 ms; a wall in the arc means no pounce at all', ex.dino.vulnerableMs >= 600 && ex.dino.dmg === 1.25 && ex.dino.blocked === false, JSON.stringify(ex.dino));
    check('dark elf: breaking line of sight mid-windup cancels the lance (no beam) and costs it 1.5 s', ex.elf.cooldown >= 1400 && !ex.elf.beam, JSON.stringify(ex.elf));
    check('police: with their lane blocked by cover they push in (closer than they started)', ex.police.d1 < ex.police.d0 - 30 && ex.police.blocked > 0, JSON.stringify(ex.police));

    // ---- Damage steps by difficulty: modest, ordered.
    const steps = await g.ev(`(() => { const out = {}; for (const d of ['easy', 'normal', 'hard']) { SETTINGS.difficulty = d; out[d] = Object.fromEntries(Object.entries(EXPANSION).map(([t, def]) => [t, specialDamage(def)])); } SETTINGS.difficulty = 'normal'; return out; })()`);
    check('damage steps: every expansion attack is Easy < Normal < Hard and no ranged or dash hit exceeds 11 (the dinosaur\'s close bite and landing, up to 15 on Hard, are the deliberate exception)', Object.keys(steps.normal).every(t => steps.easy[t] < steps.normal[t] && steps.normal[t] < steps.hard[t] && steps.hard[t] <= 11) && (await g.ev(`[scaledDamage(EXPANSION['jungle-dinosaur'].bite.damage), scaledDamage(EXPANSION['jungle-dinosaur'].landDamage)]`)).every(v => v <= 15), JSON.stringify(steps));
    check('combat: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ------------------------------------------- family tactics (Dark Elf, Dinosaur, Sentry)
  async combatGroups() {
    const g = await page({ films: false, device: 'Pixel 5', viewport: { width: 844, height: 390 } });
    await g.ev(HELPERS);
    await g.ev(CB);
    await g.ev("warmStageArt('jungle')");
    const groups = await g.ev(`(() => {
      SETTINGS.difficulty = 'normal';
      const members = () => enemies.map(e => ({ type: e.type, packed: Boolean(e.swarm), distance: Math.round(Math.abs(e.x - player.x)),
        overlaps: enemies.some(other => other !== e && rectIntersect(e, other)) }));
      campaignAt('station'); feet(1150, 528);
      updateAuthoredEncounters(2500);
      const story = { members: members(), count: encounterState['quarantine-deck#0']?.spawned };
      campaign.cleared = ['station'];
      startFirefight('station', 9); updateFirefight(FF.INTRO_MS); updateFirefight(600);
      const survival = { members: members(), count: ff.spawned, pending: ff.pending.length, total: ff.waves[0].list.length };
      return { story, survival };
    })()`);
    const valid = side => side.count >= 2 && side.count === side.members.length &&
      side.members.every(e => e.type === 'zombie' && e.packed && e.distance >= 220 && !e.overlaps);
    check('group arrivals: Campaign quarantine and Survival admit a full swarm in one director update, separated and outside the spawn exclusion zone',
      valid(groups.story) && valid(groups.survival) && groups.survival.count + groups.survival.pending === groups.survival.total, JSON.stringify(groups));

    const roles = await g.ev(`(() => {
      startFirefight('station', 9, 'ctf');
      updateFirefight(FF.INTRO_MS);
      const defenders = ffAlive('defender');
      ff.roster = ['zombie'];
      updateFirefight(STEP_MS);
      const raiders = enemies.filter(e => e.ffRole === 'raider');
      updateFirefight(STEP_MS);
      const raid = { count: raiders.length, allPresent: raiders.every(e => enemies.includes(e)),
        swarm: raiders.length > 0 && raiders.every(e => e.swarm === raiders[0].swarm && e.swarm),
        together: raiders.length > 0 && raiders.every(e => e.ffRunning) };
      startFirefight('station', 9, 'infiltrate');
      updateFirefight(FF.INTRO_MS);
      const guards = ffAlive('guard');
      enemies = [];
      ff.inf.hunterTimer = 0;
      ff.roster = ['zombie'];
      updateFirefight(STEP_MS);
      return { defenders, raid, guards, hunters: ffAlive('hunter'), chaseCap: FF.RULES.CHASE_CAP.normal };
    })()`);
    check('objective reinforcements: CTF raiders swarm together and Infiltrate sends a group of hunters within the chase cap',
      roles.defenders >= 2 && roles.raid.count >= 2 && roles.raid.allPresent && roles.raid.swarm && roles.raid.together &&
      roles.guards >= 2 && roles.hunters >= 2 && roles.hunters <= roles.chaseCap, JSON.stringify(roles));

    const tells = await g.ev(`(() => {
      arena('jungle', 'jungle-dinosaur', 280);
      const dino = __e;
      assignTactics(dino, 1);
      dino.grassHidden = true;
      dino.shootTimer = 800;
      const ambushHold = dinosaurLurks(dino, 280, 0);
      const release = !dinosaurLurks(dino, 200, 0) && dino.ambushSpent && dino.shootTimer === 140;
      arena('jungle', 'jungle-dark-elf', 210);
      const elf = __e;
      assignTactics(elf, 1);
      const region = regionAt(elf);
      const nav = layout.navEdges;
      const via = { id: nav.length };
      const px = player.x + player.width / 2;
      const entry = { kind: 'ladder', to: via.id, x: px + 155 };
      const exit = { kind: 'ladder', to: region.id, x: px - 150 };
      enemies.push({ ...elf, x: elf.x + 100, type: 'robot', flank: false });
      layout.navEdges = [...nav, [exit]];
      layout.navEdges[region.id] = [entry];
      const flank = rangerFlankEdge(elf, region, region) === entry && rangerFlankEdge(elf, via, region) === exit;
      const returned = rangerFlankEdge(elf, region, region) === null && !elf.flankRoute;
      layout.navEdges = nav;
      arena('station', 'robot', 245);
      const sentry = __e;
      assignTactics(sentry, 0);
      let vent = false, advanced = false, from;
      for (let n = 0; n < 360; n++) {
        hold(); player.invulnTimer = 1e9; updateGame(STEP_MS);
        if (sentry.ventTimer > 0 && !vent) { vent = sentry.holdTimer === 180; from = sentry.x; }
        if (vent && sentry.ventTimer > 0 && sentry.x < from - 10) { advanced = true; break; }
      }
      return { ambushHold, release, flank, returned, vent, advanced };
    })()`);
    check('group tactics: a dinosaur waits then springs its ambush, a supported elf commits to both ends of a flank route, and a venting tank closes on the player',
      Object.values(tells).every(Boolean), JSON.stringify(tells));
    check('group tactics on a landscape phone: no browser errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  async tactics() {
    const seeded = seed => { let a = seed >>> 0; Math.random = () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; };
    const T = `window.shot = (weapon, dir, y, x) => { const W = WEAPONS[weapon]; bullets.push({ x: x ?? (player.x + (dir > 0 ? player.width : -4)), y: y ?? (player.y + 14), vx: dir * W.bulletSpeed, vy: 0, width: 4, height: 4, damage: W.damage, weapon, origin: { x: player.x, y: player.y } }); };
      window.step = (n = 1) => { for (let i = 0; i < n; i++) { hold(); updateGame(STEP_MS); } };
      1`;
    const g = await page({ films: false, init: seeded, initArg: 11 });
    await g.ev(HELPERS); await g.ev(CB); await g.ev(T);
    await g.page.waitForFunction(() => window.__ev(`['jungle-dark-elf', 'jungle-dinosaur'].every(t => expansionArt[t] || (warmExpansionArt('jungle'), false))`), null, { timeout: 20000 }).catch(() => {});
    // ---- Dark Elf.
    let r = await g.ev(`(() => { arena('jungle', 'jungle-dark-elf', 260); const e = __e; e.shootTimer = 5000; dodgeLog.length = 0; const out = { hp: e.maxHealth, speed: +e.speed.toFixed(2) };
      step(5); const hp0 = e.health; shot('rifle', 1, e.y + e.height - 22); let tell = null, leap = null, peak = 0, rec = null, recMs = 0, attacked = false; const feet0 = e.y + e.height;
      for (let i = 0; i < 160; i++) { player.health = 100; step(); const d = e.dodge; if (d?.phase === 'tell' && tell === null) tell = i; if (d?.phase === 'air' && leap === null) leap = i;
        peak = Math.max(peak, feet0 - (e.y + e.height)); if (d?.phase === 'recover') { if (rec === null) rec = i; recMs += STEP_MS; if (e.special) attacked = true; } if (rec !== null && !d) break; }
      out.tellMs = tell !== null && leap !== null ? Math.round((leap - tell) * STEP_MS) : null; out.peak = Math.round(peak); out.evaded = e.health === hp0; out.recoverMs = Math.round(recMs); out.attacked = attacked;
      // The follow-up: a second shot right after the landing, during the cooldown, lands.
      out.cooldown = Math.round(e.dodgeCooldown); const hp1 = e.health; shot('rifle', 1, e.y + e.height - 22); for (let i = 0; i < 80 && e.health === hp1; i++) step(); out.followUp = hp1 - e.health;
      return out; })()`);
    check('Dark Elf: tough and quick (16 HP, speed 1.4); a visible shot from range draws a ≥100 ms crouch tell, then a high leap (≥60 px) that evades it', r.hp === 16 && r.speed >= 1.3 && r.tellMs >= 100 && r.peak >= 60 && r.evaded, JSON.stringify(r));
    check('Dark Elf: after the leap a ≥650 ms recovery with no attack, then a cooldown; a follow-up shot then lands (bait, then punish)', r.recoverMs >= 650 && !r.attacked && r.cooldown > 0 && r.followUp > 0, JSON.stringify(r));
    r = await g.ev(`(() => { const out = {};
      // Too close to clear: the shot lands, no dodge.
      { arena('jungle', 'jungle-dark-elf', 90); const e = __e; e.shootTimer = 5000; e.preferredRange = 90; step(3); dodgeLog.length = 0; const hp = e.health; shot('rifle', 1, e.y + e.height - 22); for (let i = 0; i < 30; i++) step(); out.close = { dodged: dodgeLog.length > 0, hit: e.health < hp }; }
      // No headroom (a deck just above): no leap.
      { arena('jungle', 'jungle-dark-elf', 260); const e = __e; e.shootTimer = 5000; step(3); const lid = { x: e.x - 40, y: e.y - 46, width: 112, height: 10, role: 'deck' }; obstacles.push(lid);
        const hp = e.health; shot('rifle', 1, e.y + e.height - 22); for (let i = 0; i < 60; i++) step(); out.lid = { dodged: e.dodge !== null && e.dodge !== undefined, hit: e.health < hp }; obstacles = obstacles.filter(o => o !== lid); }
      // A lance winding up is abandoned for the leap.
      { arena('jungle', 'jungle-dark-elf', 260); const e = __e; let wound = false; for (let i = 0; i < 200 && !wound; i++) { player.health = 100; step(); if (e.special && !e.special.fired) wound = true; }
        shot('rifle', 1, e.y + e.height - 22); step(2); out.cancel = { wound, special: Boolean(e.special), dodging: Boolean(e.dodge) }; }
      return out; })()`);
    check('Dark Elf: no dodge when the shot is too close to clear (it lands) or with a deck overhead; a dodge abandons a lance mid-windup', !r.close.dodged && r.close.hit && !r.lid.dodged && r.lid.hit && r.cancel.wound && !r.cancel.special && r.cancel.dodging, JSON.stringify(r));
    r = await g.ev(`(() => { arena('jungle', 'jungle-dark-elf', 320); const e = __e; const lad = ladders.find(l => l.bottom - l.top > 100); if (!lad) return null; e.ladder = lad; e.climbDir = -1; e.x = lad.x; e.y = lad.bottom - e.height; let ticks = 0;
      while (e.ladder && ticks < 300) { updateGame(STEP_MS); ticks++; } return { span: lad.bottom - lad.top, ticks, pxPerTick: +((lad.bottom - lad.top) / ticks).toFixed(2) }; })()`);
    check('Dark Elf: leaps up a ladder edge (≥3.5 px per tick against the others\' 1.2–1.7), staying on the navigation\'s own ladder', r && r.pxPerTick >= 3.5, JSON.stringify(r));
    // ---- Dinosaur.
    r = await g.ev(`(() => { arena('jungle', 'jungle-dinosaur', 30); const e = __e; let start = null, hitAt = null, exposed = 0, dmg = null;
      for (let i = 0; i < 200; i++) { const hp = player.health; step(); if (e.special && start === null) start = { i, kind: e.special.kind };
        if (hitAt === null && player.health < hp) { hitAt = i; dmg = hp - player.health; player.invulnTimer = 1e9; }
        if (e.special?.vulnerable) exposed++; if (hitAt !== null && !e.special) break; }
      return { kind: start?.kind, windupMs: start && hitAt !== null ? Math.round((hitAt - start.i) * STEP_MS) : null, dmg, exposedMs: Math.round(exposed * STEP_MS), label: lastHit?.label }; })()`);
    check('Dinosaur: up close it bites, with a readable ≥600 ms windup, for 13 on Normal ("Jungle dinosaur bite"), then holds a ≥700 ms exposed recovery', r.kind === 'bite' && r.windupMs >= 600 && r.dmg === 13 && r.exposedMs >= 700 && /bite/.test(r.label || ''), JSON.stringify(r));
    r = await g.ev(`(() => { const out = {};
      // Stepping back out of reach during the tell: the bite whiffs and the recovery is still exposed.
      { arena('jungle', 'jungle-dinosaur', 30); const e = __e; let moved = false, exposedHits = {}; for (let i = 0; i < 200; i++) { step(); if (e.special && !moved) { moved = true; __px -= 140; player.x = __px; } if (e.special?.vulnerable) break; }
        out.whiff = { health: player.health, exposed: Boolean(e.special?.vulnerable) };
        // Weapon choice during the exposed window: the same base 4 lands as more with heavier weapons.
        for (const w of ['pistol', 'rifle', 'shotgun', 'laser']) { const h = e.health; e.health = 99; damageEnemy(e, 4, w, 1); exposedHits[w] = +(99 - e.health).toFixed(2); e.health = h; }
        out.exposedHits = exposedHits; }
      // Not exposed: the same hits land as dealt.
      { arena('jungle', 'jungle-dinosaur', 300); const e = __e; e.health = 99; damageEnemy(e, 4, 'shotgun', 1); out.normal = 99 - e.health; }
      return out; })()`);
    check('Dinosaur: stepping back during the bite\'s tell makes it whiff and leaves it exposed; exposed, heavier weapons land far more (pistol 1.25×, rifle 1.5×, laser 2×, shotgun 2.25×) than when it isn\'t (1×)', r.whiff.health === 100 && r.whiff.exposed && r.exposedHits.pistol === 5 && r.exposedHits.rifle === 6 && r.exposedHits.laser === 8 && r.exposedHits.shotgun === 9 && r.normal === 4, JSON.stringify(r));
    // ---- Sentry.
    r = await g.ev(`(() => { arena('station', 'robot', 260); const e = __e; const out = { hp: e.maxHealth, speed: e.speed };
      const hit = (w, dir) => { const h = e.health; e.health = 99; const x0 = e.x; damageEnemy(e, 4, w, dir); const d = +(99 - e.health).toFixed(2); const moved = e.x !== x0; e.health = h; return { d, moved }; };
      e.targetDir = -1; out.front = hit('rifle', 1); out.back = hit('rifle', -1); out.grenade = hit('grenade', 1);
      // Brace, bolt, vent, pressure.
      let braced = null, vented = null, range0 = e.preferredRange;
      for (let i = 0; i < 60 * 6; i++) { player.health = 100; step(); if (e.queuedShot && braced === null) { braced = hit('rifle', 1); } if (e.ventTimer > 0 && vented === null) { vented = { hit: hit('rifle', 1), ms: Math.round(e.ventTimer) }; } if (vented && braced) break; }
      out.braced = braced; out.vented = vented; out.range = [range0, e.preferredRange]; return out; })()`);
    check('Sentry: 34 HP and heavy (no knockback); frontal plating turns half a hit (2 of 4), more while bracing (1.4), none from behind (4) or from a grenade (4)', r.hp === 34 && r.speed < 0.8 && r.front.d === 2 && !r.front.moved && r.back.d === 4 && r.grenade.d === 4 && r.braced?.d === 1.4, JSON.stringify(r));
    check('Sentry: after its bolt it vents for ~1.1 s (hits land at 1.5×: 6 of 4) and then presses in (its range shortens by 40)', r.vented && r.vented.ms >= 1000 && r.vented.hit.d === 6 && r.range[1] === r.range[0] - 40, JSON.stringify(r));
    const durability = await g.ev(`(() => {
      const hp = (stage, type) => ['easy', 'normal', 'hard'].map(difficulty => {
        SETTINGS.difficulty = difficulty; arena(stage, type, 260); return __e.maxHealth;
      });
      const robot = hp('station', 'robot'), dinosaur = hp('jungle', 'jungle-dinosaur');
      const shots = (stage, type, vulnerable) => {
        SETTINGS.difficulty = 'normal'; arena(stage, type, 260);
        const enemy = __e; enemy.targetDir = -1;
        if (vulnerable && type === 'robot') enemy.ventTimer = 1100;
        if (vulnerable && type === 'jungle-dinosaur') enemy.special = { vulnerable: true };
        let hits = 0;
        while (enemies.includes(enemy) && hits < 20) { hits++; damageEnemy(enemy, WEAPONS.rifle.damage, 'rifle', 1); }
        return hits;
      };
      return { robot, dinosaur, robotHits: [shots('station', 'robot', false), shots('station', 'robot', true)],
        dinoHits: [shots('jungle', 'jungle-dinosaur', false), shots('jungle', 'jungle-dinosaur', true)] };
    })()`);
    check('heavy enemies: health scales with difficulty, and exploiting openings takes fewer rifle hits',
      durability.robot.join() === '27,34,41' && durability.dinosaur.join() === '29,36,43' &&
      durability.robotHits.join() === '17,6' && durability.dinoHits.join() === '9,6', JSON.stringify(durability));
    // ---- One credited reward per defeat, however many hits arrive at once.
    r = await g.ev(`(() => { arena('station', 'zombie', 120); const e = __e; e.health = 1; const n = pickups.length, credits = (window.__credited || 0);
      const golds = () => pickups.slice(n).filter(p => p.type === 'gold').length; for (let k = 0; k < 5; k++) damageEnemy(e, 8, 'shotgun', 1); return { gold: golds(), gone: !enemies.includes(e) }; })()`);
    check('defeat reward: five shotgun pellets landing on one enemy in the same tick credit one defeat and drop one gold', r.gold === 1 && r.gone, JSON.stringify(r));
    check('tactics: no console errors', !g.errors.length, g.errors.join(' | '));
    await g.close();
    // ---- Counterplay on a phone, with the on-screen controls (CDP touch).
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['landscape 844×390', { width: 844, height: 390 }]]) {
      const m = await page({ films: false, device: 'Pixel 5', viewport, init: seeded, initArg: 5 });
      await m.ev(HELPERS); await m.ev(CB); await m.ev(T);
      await m.page.waitForFunction(() => window.__ev(`['jungle-dark-elf', 'jungle-dinosaur'].every(t => expansionArt[t] || (warmExpansionArt('jungle'), false))`), null, { timeout: 20000 }).catch(() => {});
      const t = await touch(m);
      const fire = async () => { await t.down(2, await t.at('#stick-aim .stick-center')); await m.ev(`step(2); 1`); await t.up(2); await m.ev(`step(1); 1`); };
      // Sentry: fire into the plating (little), then into the vent (more).
      await m.ev(`arena('station', 'robot', 200); window.__r = __e; __r.targetDir = -1; __r.shootTimer = 99999; player.weapon = 'pistol'; player.facing = 1; 1`);
      // (A tap until one round lands, then that round's damage.)
      const landed = async setup => { for (let k = 0; k < 4; k++) { await m.ev(`__r.health = 50; ${setup} 1`); await fire(); await m.ev(`for (let i = 0; i < 40; i++) { step(); if (__r.health < 50) break; } 1`); const d = await m.ev(`+(50 - __r.health).toFixed(2)`); if (d > 0) return d; } return 0; };
      const front = await landed('');
      const vent = await landed('__r.ventTimer = 1100;');
      // Dark Elf: one tap baits the leap; a tap after it lands connects.
      await m.ev(`arena('jungle', 'jungle-dark-elf', 240); window.__d = __e; __d.shootTimer = 99999; player.facing = 1; dodgeLog.length = 0; 1`);
      await fire(); await m.ev(`for (let i = 0; i < 120 && !(__d.dodge && __d.dodge.phase === 'recover'); i++) step(); 1`);
      const baited = await m.ev(`({ dodged: dodgeLog.some(l => l.phase === 'leap'), hp: __d.health, max: __d.maxHealth, phase: __d.dodge && __d.dodge.phase })`);
      await fire(); await m.ev(`for (let i = 0; i < 60; i++) step(); 1`);
      const punished = await m.ev(`__d.health`);
      // Dinosaur: drag the move stick away during the bite's tell; the bite whiffs.
      await m.ev(`arena('jungle', 'jungle-dinosaur', 30); window.__z = __e; for (let i = 0; i < 90 && !(__z.special && __z.special.kind === 'bite'); i++) step(); 1`);
      const told = await m.ev(`Boolean(__z.special && __z.special.kind === 'bite' && !__z.special.fired)`);
      await t.down(1, await t.at('#stick-move', -0.9)); 
      const dino = await m.ev(`(() => { const hp = player.health; for (let i = 0; i < 70; i++) updateGame(STEP_MS); return { hp, after: player.health, gap: Math.round(Math.abs(__z.x - player.x)), exposed: Boolean(__z.special && __z.special.vulnerable) }; })()`);
      await t.up(1); await t.cancel();
      check(`counterplay phone ${label}: a Fire tap into a Sentry's plating lands half (1.5), into its vent 1.5× (4.5)`, front === 1.5 && vent === 4.5, JSON.stringify({ front, vent }));
      check(`counterplay phone ${label}: a Fire tap baits the Dark Elf's leap (no damage), a tap after it lands connects`, baited.dodged && baited.hp === baited.max && punished < baited.hp, JSON.stringify({ baited, punished }));
      check(`counterplay phone ${label}: holding the move stick away during the dinosaur's bite tell gets out of reach; the bite whiffs and the dinosaur is left exposed`, told && dino.after === dino.hp && dino.exposed, JSON.stringify({ told, dino }));
      check(`counterplay phone ${label}: no console errors`, !m.errors.length, m.errors.join(' | '));
      await m.close();
    }
  },

  // ------------------------------------------- comms panel, objective and status lanes
  async comms() {
    const CH = `window.feet = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
      window.quiet = () => { for (const v of Object.values(encounterState)) if ('left' in v) v.left = 0; story.locks = []; for (const k of Object.keys(encounterState)) if (k.startsWith('lock:')) encounterState[k].state = 'done'; enemies = []; syncDoors(true); };
      window.campaignAt = id => { const ids = STAGES.map(st => st.id); campaign.unlocked = ids.slice(0, ids.indexOf(id) + 1); campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); calm(); return 1; };
      // Every announcement, by region (the game's own log of what it spoke).
      const REG = { 'story-live': 'story', 'status-live': 'status', 'alert-live': 'alert' };
      window.__said = { story: [], status: [], alert: [] };
      const push = announceLog.push.bind(announceLog);
      announceLog.push = e => { __said[REG[e.region]].push(e.text); return push(e); };
      window.hudNow = () => (syncStoryHud(), { caption: captionBox.hidden ? null : { kind: captionBox.dataset.kind, channel: captionBox.dataset.channel, mode: captionBox.querySelector('.comms-mode').textContent, speaker: captionBox.querySelector('.caption-speaker').textContent, text: captionBox.querySelector('.caption-text').textContent, art: captionBox.querySelector('.comms-frame').dataset.art, mono: captionBox.querySelector('.comms-monogram').textContent, id: story && story.caption && story.caption.line.id },
        status: statusBox.hidden ? null : { priority: statusBox.dataset.priority, tag: statusBox.querySelector('.status-tag').textContent, text: statusBox.querySelector('.status-text').textContent },
        objective: objectiveText.textContent, meta: objectiveMeta.textContent,
        queue: story ? story.queue.map(l => l.text) : [] });
      1`;
    // Real events at once: a spoken line, a locked console's hint and objective progress.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS); await g.ev(CH);
      const r = await g.ev(`(async () => { campaignAt('desert'); quiet(); use('terminal-a');
        // The gallery is still held: the other terminal is locked out.
        encounterState['pillared-gallery#0'] = { left: 3, next: 1e9, spawned: 1, stalled: 0 };
        tp('terminal-b'); tick(8);
        const both = hudNow(); const line0 = story.caption && story.caption.line.id, left0 = story.caption && story.caption.left;
        // Then the exit: still locked. Its notice replaces the console hint in the status lane, not the line.
        toExitLocked(); const exit = hudNow(); const line1 = story.caption && story.caption.line.id, left1 = story.caption && story.caption.left;
        await new Promise(res => setTimeout(res, 0));
        return { both, exit, line0, line1, left0, left1, said: JSON.parse(JSON.stringify(__said)) }; })()`.replace('toExitLocked();', `{ const e = layout.exit; feet((e.x0 + e.x1) / 2 - 16, e.y); tick(6); }`));
      const b = r.both;
      check('comms + lanes together: the Commando\'s line in the comms panel (Voice, name), the locked terminal as an Alert in the status lane, and "1 of 2" in the objective lane, all visible at once', b.caption && b.caption.id === 'ruins-power' && b.caption.speaker === 'Commando' && b.caption.mode === 'Voice' && b.caption.kind === 'comms' && b.status && b.status.priority === 'critical' && b.status.tag === 'Alert' && /gallery/.test(b.status.text) && /1 of 2/.test(b.meta), JSON.stringify(b));
      check('exit lockout: the notice goes to the status lane (critical), never into the dialogue queue, and the spoken line keeps playing uninterrupted', r.exit.status && r.exit.status.priority === 'critical' && /archive record/.test(r.exit.status.text) && !r.exit.queue.some(t => /archive record|Rangers/.test(t)) && r.line1 === r.line0 && r.left1 < r.left0 && r.left1 > 0, JSON.stringify({ exit: r.exit, line0: r.line0, line1: r.line1, left0: r.left0, left1: r.left1 }));
      check('announcements: the line on the dialogue region (with its speaker), the hint and the exit on the alert region, the Use prompt and objective on the status region; no system text in dialogue', r.said.story.some(t => t === 'Commando: One terminal live. One to go.') && r.said.alert.some(t => /gallery/.test(t)) && r.said.alert.some(t => /archive record/.test(t)) && !r.said.story.some(t => /gallery|archive record|Objective|Press E/.test(t)), JSON.stringify(r.said));
      // Held at the console and bumping the exit for 30 s: each notice is announced once, not every refresh.
      const rep = await g.ev(`(async () => { await new Promise(res => setTimeout(res, 0)); __said.alert.length = 0; const e = layout.exit;
        for (let i = 0; i < 30 * 60; i++) { feet((e.x0 + e.x1) / 2 - 16 + (i % 120 < 60 ? 0 : -40), e.y); updateGame(STEP_MS); }
        tp('terminal-b'); for (let i = 0; i < 30 * 60; i++) { player.vx = 0; updateGame(STEP_MS); }
        await new Promise(res => setTimeout(res, 0));
        return { alert: __said.alert.slice(), log: statusLog.filter(n => n.t > 0).slice(-40).map(n => n.key + (n.announced ? '!' : '')) }; })()`);
      const counts = rep.alert.reduce((m, t) => (m[t] = (m[t] || 0) + 1, m), {});
      check('no repeated chatter: 30 s against the locked exit and 30 s at the locked console announce each notice at most three times (12 s quiet window), while the lane stays up', Object.values(counts).every(n => n <= 3) && Object.keys(counts).length >= 2, JSON.stringify({ counts, log: rep.log.slice(-8) }));
      // Countdown: the 30 and 10 marks only, as alerts; the ticking clock stays silent in the objective lane.
      const t = await g.ev(`(async () => { campaignAt('station'); quiet(); const i = story.data.steps.findIndex(st => st.timer); story.step = i; beginStep(); __said.alert.length = 0; __said.status.length = 0;
        story.timer = 32000; for (let k = 0; k < 26 * 60; k++) { calm(); updateGame(STEP_MS); }
        syncStoryHud(); await new Promise(res => setTimeout(res, 0));
        return { alert: __said.alert.slice(), status: __said.status.filter(x => /second|0:/.test(x)), meta: objectiveMeta.textContent, live: objectiveMeta.getAttribute('aria-live') || objectiveText.getAttribute('aria-live') }; })()`);
      check('countdown: exactly two alerts (30 and 10 seconds), no per-second announcements; the clock shows in the objective lane', t.alert.join('|') === '30 seconds left.|10 seconds left.' && !t.status.length && /\d:\d\d/.test(t.meta) && !t.live, JSON.stringify(t));
      // Sector lock: engaging and releasing it are status notices.
      check('comms lanes: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Old-layout resume: a status notice, never a line; the opening dialogue is not delayed by it.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS); await g.ev(CH);
      const r = await g.ev(`(async () => { const lo = defaultLoadout();
        campaign = { unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle', 'cyber'], entry: { stage: 'desert', seed: 2024, loadout: lo, elapsed: 0, checkpoint: { step: 2, at: 'no-such-anchor', done: ['terminal-a', 'terminal-b', 'archive'], fired: [], loadout: lo, elapsed: 0, layout: 'desert@0' } } };
        saveCampaign(campaign); continueCampaign(); if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true);
        const now = hudNow(); tick(2); const after = hudNow();
        await new Promise(res => setTimeout(res, 0));
        return { now, after, step: story.step, said: JSON.parse(JSON.stringify(__said)) }; })()`);
      check('old-layout resume: the notice is in the status lane (Status, info), not the dialogue queue or panel; resumed from the entry', r.step === 0 && r.now.status && r.now.status.priority === 'info' && r.now.status.tag === 'Status' && /ruins changed/.test(r.now.status.text) && !r.now.queue.some(t => /changed/.test(t)) && !(r.after.caption && /changed/.test(r.after.caption.text)) && r.said.status.some(t => /ruins changed/.test(t)) && !r.said.story.some(t => /changed/.test(t)), JSON.stringify(r));
      await g.close();
    }
    // Missing portrait art: the frame keeps its size and shows initials; the name, channel and line stay.
    {
      const sizes = {};
      for (const blocked of [false, true]) {
        const g = await page({ films: false, block: blocked ? ['**/assets/story/portrait-*'] : [] });
        await g.ev(HELPERS); await g.ev(CH);
        await g.ev(`campaignAt('jungle'); quiet(); story.queue = []; say(['elf-kneel']); tick(2); 1`);
        await wait(500);
        const r = await g.ev(`(() => { tick(1); const f = captionBox.querySelector('.comms-frame').getBoundingClientRect(); const c = captionBox.getBoundingClientRect(); return { ...hudNow().caption, frame: [Math.round(f.width), Math.round(f.height)], box: Math.round(c.height), img: !captionBox.querySelector('.caption-portrait').hidden, said: __said.story.slice(-1)[0] }; })()`);
        sizes[blocked ? 'missing' : 'loaded'] = r;
        await g.close();
      }
      const { loaded: a, missing: m } = sizes;
      check('missing portrait: speaker identity survives (her title, Priestess, Voice, initial "P" in the same-size frame); the panel height is unchanged; the line is announced with the name', a.art === 'portrait' && a.img && m.art === 'monogram' && !m.img && m.mono === 'P' && m.speaker === 'Priestess' && m.mode === 'Voice' && m.frame.join() === a.frame.join() && Math.abs(m.box - a.box) <= 1 && m.said === 'Priestess: Kneel, human. I like my blasphemers at eye level.', JSON.stringify(sizes));
    }
    // Channels and the narrator: words, not only colour.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS); await g.ev(CH);
      const r = await g.ev(`(() => { campaignAt('station'); const out = {};
        for (const id of ['dock-orders', 'packet-heard', 'analyst-log', 'recorder-log', 'elf-kneel']) { fillCaption(captionBox, lineFor(id)); out[id] = captionBox.dataset.channel + ':' + captionBox.querySelector('.comms-mode').textContent; }
        fillCaption(captionBox, lineFor('Somewhere above, the relay keeps blinking.')); captionBox.hidden = false;
        const frame = getComputedStyle(captionBox.querySelector('.comms-frame')).display, head = getComputedStyle(captionBox.querySelector('.comms-head')).display, style = getComputedStyle(captionBox.querySelector('.caption-text')).fontStyle;
        out.narration = { kind: captionBox.dataset.kind, frame, head, style }; return out; })()`);
      const rm = await g.ev(`(() => { SETTINGS.effects = 'reduced'; syncStoryHud(); captionBox.hidden = false; story.queue = []; say(['dock-orders']); story.caption = null; updateCaptions(0); showStatus('rm', 'Reduced motion check.', { critical: true }); return { status: statusBox.getAnimations().length, caption: captionBox.getAnimations().length, reduced: storyHud.classList.contains('reduce-motion') }; })()`);
      check('reduced motion: comms and status appear without animation', rm.reduced && rm.status === 0 && rm.caption === 0, JSON.stringify(rm));
      check('channel words: Fleet Commander Radio, unknown signal Signal, the Analyst\'s log and the recorder Playback, the Priestess Voice; the narrator has no frame or name and reads italic', r['dock-orders'] === 'radio:Radio' && r['packet-heard'] === 'signal:Signal' && r['analyst-log'] === 'log:Playback' && r['recorder-log'] === 'log:Playback' && r['elf-kneel'] === 'voice:Voice' && r.narration.kind === 'narration' && r.narration.frame === 'none' && r.narration.head === 'none' && r.narration.style === 'italic', JSON.stringify(r));
      const portraits = await g.ev(`Promise.all(['commando', 'squad', 'signal', 'recorder', 'interference', 'archive'].map(async speaker => {
        const panel = captionBox.cloneNode(true);
        fillCaption(panel, { speaker, text: 'Test line.' });
        const portrait = panel.querySelector('.caption-portrait');
        await portrait.decode();
        return !portrait.hidden && portrait.naturalWidth === 192;
      }))`);
      check('comms: each new speaker portrait decodes in its caption', portraits.every(Boolean));
      // Skip replays the scene's essential lines once each, through the comms panel with their speakers.
      const s = await g.ev(`(() => { campaign.entry = null; startStage('campaign', 'station', 2024, defaultLoadout()); if (window.commandoFilm.open()) finishFilm('t'); calm();
        const id = scene ? scene.id : null; const ess = STORY.SCENES[id].essential || []; closeScene(true); closeScene(true);
        const shown = []; for (let i = 0; i < 60 * 40 && (story.caption || story.queue.length); i++) { calm(); updateGame(STEP_MS); if (story.caption && shown[shown.length - 1] !== story.caption.line.id) shown.push(story.caption.line.id); }
        return { id, ess, shown, speakers: ess.map(e => STORY.SPEAKERS[STORY.LINES[e].speaker].label) }; })()`);
      check('scene Skip: each essential line plays once as a comms caption (with its speaker), even after a second Skip', s.ess.length > 0 && s.ess.every(e => s.shown.filter(x => x === e).length === 1) && s.speakers.every(Boolean), JSON.stringify(s));
      await g.close();
    }
    // Layout: worst caption, longest speaker name, longest status and the objective with progress, all at once,
    // at 320×568, 390×844, 568×320 and desktop: nothing clipped or off screen, no overlaps with each other,
    // the touch controls or the player.
    for (const [label, opts] of [['320×568', { device: 'iPhone SE', viewport: { width: 320, height: 568 } }], ['390×844', { device: 'Pixel 5', viewport: { width: 390, height: 844 } }], ['568×320', { device: 'iPhone SE', viewport: { width: 568, height: 320 } }], ['desktop', {}]]) {
      const g = await page({ films: false, ...opts });
      await g.ev(HELPERS); await g.ev(CH);
      await g.ev(`(() => { campaignAt('desert'); quiet(); use('terminal-a'); closeCaption(); tp('terminal-b'); tick(2); closeCaption();
        const lines = Object.entries(STORY.LINES).sort((a, b) => b[1].text.length - a[1].text.length);
        const longName = Object.entries(STORY.SPEAKERS).sort((a, b) => b[1].label.length - a[1].label.length)[0][0];
        story.queue.push({ ...lineFor(lines[0][0]), speaker: longName, signature: 'PKT-06 · 1.4 kHz carrier', id: 'worst' });
        const hints = [...Object.values(STORY.STAGES).flatMap(st => Object.values(st.anchors).map(a => a.clearHint || '')), ...Object.values(STORY.STAGES).map(st => st.exitLocked || ''), ...Object.values(STORY.STAGES).map(st => st.layoutChanged || '')].sort((a, b) => b.length - a.length);
        showStatus('worst', hints[0], { critical: true, ms: 60000 });
        tick(2); return 1; })()`);
      await wait(400);
      const r = await g.ev(`(() => { tick(1); const vw = innerWidth, vh = innerHeight; const rect = el => { const b = el.getBoundingClientRect(); return { l: b.left, t: b.top, r: b.right, b: b.bottom }; };
        const els = { caption: captionBox, status: statusBox, objective: objectivePanel };
        const boxes = {}, clip = [], off = [];
        for (const [k, el] of Object.entries(els)) { if (el.hidden) { off.push(k + ' hidden'); continue; } boxes[k] = rect(el);
          for (const c of [el, ...el.querySelectorAll('*')]) if (c.getClientRects().length && (c.scrollHeight > c.clientHeight + 1 && getComputedStyle(c).overflow !== 'visible' || c.scrollWidth > c.clientWidth + 1 && c.clientWidth)) { if (c.tagName !== 'IMG' && !c.classList.contains('comms-frame')) clip.push(k + ':' + c.className); }
          const b = boxes[k]; if (b.l < -0.5 || b.t < -0.5 || b.r > vw + 0.5 || b.b > vh + 0.5) off.push(k); }
        const hit = (a, b) => a.l < b.r - 0.5 && b.l < a.r - 0.5 && a.t < b.b - 0.5 && b.t < a.b - 0.5;
        const overlaps = [];
        const ks = Object.keys(boxes); for (let i = 0; i < ks.length; i++) for (let j = i + 1; j < ks.length; j++) if (hit(boxes[ks[i]], boxes[ks[j]])) overlaps.push(ks[i] + '/' + ks[j]);
        const controls = document.getElementById('mobile-controls').hidden ? [] : [...document.querySelectorAll('#mobile-controls .control-btn, #mobile-controls .stick')].filter(el => el.getClientRects().length && !el.closest('[hidden]')).map(el => ({ name: el.id || el.className, ...rect(el) }));
        for (const c of controls) for (const k of ks) if (hit(c, boxes[k])) overlaps.push(k + '/' + c.name);
        const cb = canvas.getBoundingClientRect(), sx = cb.width / width, z = CAMERA.zoom;
        const pl = { l: cb.left + (player.x - camera.x) * z * sx, t: cb.top + (player.y - camera.y) * z * sx, r: cb.left + (player.x + player.width - camera.x) * z * sx, b: cb.top + (player.y + player.height - camera.y) * z * sx };
        for (const k of ks) if (hit(pl, boxes[k])) overlaps.push(k + '/player');
        return { boxes, clip, off, overlaps, controls: controls.length, cap: hudNow().caption, meta: objectiveMeta.textContent }; })()`);
      check(`comms layout ${label}: worst caption + longest speaker name + longest alert + objective progress all on screen, unclipped, apart from each other, the touch controls and the player`, !r.clip.length && !r.off.length && !r.overlaps.length && r.cap && r.cap.id === 'worst' && /1 of 2/.test(r.meta) && (label === 'desktop' || r.controls > 0), JSON.stringify(r));
      check(`comms layout ${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------- UI cues, loading status, title motion
  async polish() {
    // Cue recipes, rendered offline: short, distinct, pitched apart from gunfire and speech.
    {
      const g = await page({});
      const r = await g.ev(`(async () => { const out = {}; for (const n of ['tick', 'confirm', 'back', 'denied']) out[n] = await window.combatAudio.renderUi(n); return out; })()`);
      const v = Object.values(r);
      check('UI cues: four original recipes, each under 0.25 s, audible and distinct', v.every(x => x && x.length < 0.25 && x.peak > 0.02 && x.peak < 0.5) && new Set(v.map(x => x.hash)).size === 4, JSON.stringify(r));
      check('UI cues: navigation and confirm are pitched high, back lower, denied lowest (below speech fundamentals-plus-formants and clear of broadband gunfire)', r.tick.pitch > 2000 && r.confirm.pitch > 1200 && r.back.pitch < r.confirm.pitch && r.denied.pitch < 400, JSON.stringify(Object.fromEntries(Object.entries(r).map(([k, x]) => [k, x.pitch]))));
      // Keyboard: arrows tick only when the selection moves; Enter confirms; Escape goes back; a value change ticks.
      const log = () => g.ev(`window.combatAudio.uiLog.slice()`);
      const clear = () => g.ev(`window.combatAudio.uiLog.length = 0; 1`);
      await clear();
      await g.page.keyboard.press('ArrowDown'); await wait(120);
      await g.page.keyboard.press('Enter'); await wait(120);
      await g.page.keyboard.press('ArrowRight'); await wait(120);
      await g.page.keyboard.press('Escape'); await wait(120);
      let l = await log();
      check('UI cues keyboard: ArrowDown ticks, Enter (Settings) confirms, a changed value ticks, Escape goes back', l.join() === 'tick,confirm,tick,back', l.join());
      // Hover and re-render focus are silent; a click confirms exactly once (no pointer + compatibility click double).
      await clear();
      const rows = g.page.locator('.menu-layer .menu-row');
      for (let i = 0; i < 3; i++) { const b = await rows.nth(i).boundingBox(); await g.page.mouse.move(b.x + 10, b.y + 10); await wait(60); }
      await g.ev(`syncMenu(true); buildMenu('start'); syncMenu(true); 1`); await wait(60);
      const quiet = await log();
      await rows.nth(1).click(); await wait(200);
      l = await log();
      check('UI cues pointer: hover and focus moved by a re-render are silent; one click confirms once', quiet.length === 0 && l.join() === 'confirm', JSON.stringify({ quiet, l }));
      // Locked actions are denied: Quickplay and FIREFIGHT on a locked or unbeaten destination; Star map before the art is ready.
      await g.ev(`handleMenuInput({ key: 'Escape' }); campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: null }; openStarMap(); syncMenu(true); mapPick = 1; syncMenu(); 1`); await wait(100);
      await clear();
      await g.page.locator('.map-actions .action-firefight').click({ force: true }); await wait(120);
      await g.ev(`mapPick = 3; syncMenu(); 1`);
      await g.page.locator('.map-actions .action-quickplay').click({ force: true }); await wait(120);
      l = await log();
      check('UI cues locked: an unbeaten FIREFIGHT and a locked Quickplay sound denied and do nothing', l.join() === 'denied,denied' && (await g.ev(`gameState`)) === 'map', l.join());
      // SFX Off: nothing; caps: at most two at once; ticks rate-limited; a hidden tab stops and blocks them.
      const caps = await g.ev(`(() => { const out = {}; SETTINGS.sfx = false; out.off = uiCue('confirm'); SETTINGS.sfx = true;
        for (let i = 0; i < 8; i++) window.combatAudio.playUi('confirm'); out.voices = window.combatAudio.uiVoices();
        let ticks = 0; for (let i = 0; i < 6; i++) if (window.combatAudio.playUi('tick')) ticks++; out.ticks = ticks; return out; })()`);
      await g.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
      const hidden = await g.ev(`({ voices: window.combatAudio.uiVoices(), played: window.combatAudio.playUi('confirm') })`);
      await g.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      check('UI cues limits: Sound effects Off is silent; eight confirms leave at most two voices; a burst of ticks plays once; a hidden tab stops them and plays none', caps.off === false && caps.voices <= 2 && caps.ticks === 1 && hidden.voices === 0 && hidden.played === false, JSON.stringify({ caps, hidden }));
      // Gameplay and story cues are untouched.
      const story = await g.ev(`(async () => ({ story: await window.combatAudio.renderStory({ synth: 'commsOpen', gain: 0.2 }), legacy: typeof selectSfx }))()`);
      check('UI cues: story recipes still render; the in-world interact clip is kept as the no-Web-Audio fallback', story.story && story.story.peak > 0 && story.legacy === 'object', JSON.stringify(story));
      check('UI cues: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Before a gesture: no context, no cue.
    {
      const g = await page({ boot: false });
      const r = await g.ev(`({ played: window.combatAudio.playUi('confirm') })`);
      check('UI cues: nothing plays before a user gesture unlocks audio', r.played === false, JSON.stringify(r));
      await g.close();
    }
    // Touch: a tap on a menu row confirms once; the touch Menu button ticks once (not again for its click).
    {
      const g = await page({ device: 'Pixel 5', viewport: { width: 390, height: 844 }, films: false });
      await g.ev(`window.combatAudio.uiLog.length = 0; 1`);
      await g.page.locator('.menu-layer .menu-row').nth(1).tap(); await wait(300);
      const a = await g.ev(`window.combatAudio.uiLog.slice()`);
      await g.ev(`handleMenuInput({ key: 'Escape' }); campaign.unlocked = ['station']; startQuickplay('station'); window.combatAudio.uiLog.length = 0; 1`); await wait(200);
      await g.page.locator('[data-key="Escape"]').tap(); await wait(400);
      const b = await g.ev(`({ log: window.combatAudio.uiLog.slice(), gs: gameState })`);
      check('UI cues touch: a tapped row confirms once; the Menu button opens the pause menu with one tick', a.join() === 'confirm' && b.log.join() === 'tick' && b.gs === 'menu', JSON.stringify({ a, b }));
      await g.close();
    }
    // Loading status: tied to the atlases; Tap to start usable while loading; settles on fallbacks or a timeout; announced once per change.
    const statusWatch = () => { window.__statusChanges = []; document.addEventListener('DOMContentLoaded', () => new MutationObserver(() => window.__statusChanges.push(document.querySelector('.boot-status-text').textContent)).observe(document.getElementById('boot-status'), { subtree: true, childList: true, characterData: true })); };
    {
      const g = await page({ boot: false, init: statusWatch });
      await g.page.route(globPath('**/assets/sprites/manifest.json'), async r => { await new Promise(res => setTimeout(res, 2500)); r.continue(); });
      await g.page.reload(); await wait(400);
      const loading = await g.page.evaluate(() => ({ state: document.getElementById('boot-status').dataset.state, role: document.getElementById('boot-status').getAttribute('role'), spinner: getComputedStyle(document.querySelector('.boot-status .spinner')).display }));
      await g.page.click('#launch-game');
      const intro = await g.page.evaluate(() => ({ boot: document.body.dataset.boot }));
      await g.page.waitForFunction(() => document.body.dataset.assets, null, { timeout: 15000 });
      const after = await g.page.evaluate(() => ({ state: document.getElementById('boot-status').dataset.state, changes: window.__statusChanges.slice(), spinner: getComputedStyle(document.querySelector('.boot-status .spinner')).display }));
      check('loading status: a spinner and "Loading game data…" while the atlases load; Tap to start works meanwhile; then Ready, announced once', loading.state === 'loading' && loading.role === 'status' && loading.spinner !== 'none' && intro.boot === 'intro' && ['ready', 'complete'].includes(after.state) && after.changes.join('|') === 'Ready' && after.spinner === 'none', JSON.stringify({ loading, intro, after }));
      await g.close();
    }
    {
      const g = await page({ boot: false, block: ['**/assets/sprites/*.webp'], init: statusWatch });
      await g.page.waitForFunction(() => document.body.dataset.assets, null, { timeout: 15000 });
      const r = await g.page.evaluate(() => ({ state: document.getElementById('boot-status').dataset.state, text: document.querySelector('.boot-status-text').textContent, changes: window.__statusChanges.length }));
      check('loading status: missing atlases settle as "Ready · some art is still on its way" (fallback art), once', r.state === 'partial' && /still on its way/.test(r.text) && r.changes === 1, JSON.stringify(r));
      await g.close();
    }
    {
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const p = await context.newPage();
      await p.route(globPath('**/SPACE_COMMANDO/index.js'), r => r.abort());
      await p.goto(ORIGIN + BASE);
      const g = { page: p, close: () => context.close() };
      await wait(15600);
      const r = await g.page.evaluate(() => ({ state: document.getElementById('boot-status').dataset.state, text: document.querySelector('.boot-status-text').textContent }));
      await g.page.click('#launch-game');
      const boot = await g.page.evaluate(() => document.body.dataset.boot);
      check('loading status: with the game script unavailable it settles after 15 s ("Still loading · you can start now") and Tap to start still works', r.state === 'slow' && /you can start now/.test(r.text) && boot === 'intro', JSON.stringify({ r, boot }));
      await g.close();
    }
    // Title motion: running on the title, paused when hidden or covered, a still under reduced motion; labels and focus never move.
    {
      const g = await page({});
      const anim = () => g.page.evaluate(() => document.getAnimations().filter(a => /title-(drift|light)/.test(a.animationName) && a.effect.target.closest(".menu-layer")).map(a => a.animationName + ':' + a.playState).sort().join());
      const box = async () => JSON.stringify(await g.page.locator('.menu-layer .menu-row').first().boundingBox());
      await wait(800); const run = await anim(); const b0 = await box(); await wait(2500); const b1 = await box();  // past the panel's own entrance
      await g.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
      const hid = await anim();
      await g.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await g.ev(`openStarMap(); syncMenu(true); 1`); await wait(100);
      const covered = await g.page.evaluate(() => document.querySelectorAll('.menu-layer .title-drift').length);
      await g.ev(`gameState = 'start'; SETTINGS.effects = 'reduced'; syncMenu(true); 1`); await wait(100);
      const red = await anim();
      check('title motion: the backdrop drift and light run on the title; paused while hidden; gone under the Star Map; none with reduced effects; the menu labels stay put', /title-drift:running/.test(run) && /title-light:running/.test(run) && /title-drift:paused/.test(hid) && covered === 0 && red === '' && b0 === b1, JSON.stringify({ run, hid, covered, red, b0, b1 }));
      await g.close();
    }
    {
      const g = await page({ reducedMotion: 'reduce' });
      const anim = await g.page.evaluate(() => document.getAnimations().filter(a => /title-(drift|light)/.test(a.animationName)).length);
      check('title motion: prefers-reduced-motion shows the still', anim === 0, String(anim));
      await g.close();
    }
    // Repeated start/retry cycles across every mode: no errors, nothing left over.
    {
      const g = await page({ films: false });
      await g.ev(HELPERS);
      const r = await g.ev(`(() => { campaign = { unlocked: ['station', 'jungle', 'cyber', 'desert'], cleared: ['station', 'jungle', 'cyber', 'desert'], entry: null }; const out = [];
        for (let i = 0; i < 6; i++) { for (const id of ['station', 'jungle', 'cyber', 'desert']) { startStage('campaign', id, 100 + i, defaultLoadout()); if (scene) closeScene(true); for (let k = 0; k < 30; k++) updateGame(STEP_MS); retryStage(); if (scene) closeScene(true); startQuickplay(id); for (let k = 0; k < 30; k++) updateGame(STEP_MS); startFirefight(id, 7 + i); for (let k = 0; k < 30; k++) updateGame(STEP_MS); } }
        return { gs: gameState, mode: playMode, ghosts: window.commandoVeil.ghosts().length, curtain: !document.getElementById('curtain').hidden, scene: !!scene, film: !!window.commandoFilm.open(), keys: touchKeys.size + keyboardKeys.size }; })()`);
      await wait(1000);
      const settled = await g.ev(`({ ghosts: window.commandoVeil.ghosts().length, curtain: !document.getElementById('curtain').hidden, music: Object.values(window.commandoMusic.tracks).filter(t => !t.audio.paused).length })`);
      check('repeated start/retry cycles (6 × four stages × campaign, retry, Quickplay, FIREFIGHT): ends cleanly in FIREFIGHT, nothing left over, at most two music tracks', r.gs === 'play' && r.mode === 'firefight' && !r.scene && !r.film && settled.ghosts === 0 && !settled.curtain && settled.music <= 2, JSON.stringify({ r, settled }));
      check('repeated cycles: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ----------------------------------------------------- transitions
  async transitions() {
    const STATE = `({ gs: gameState, boot: document.body.dataset.boot, scene: scene && scene.id, sceneIndex: scene ? scene.index : null, film: !!window.commandoFilm.open(), films: window.commandoFilm.log.length,
      curtain: !document.getElementById('curtain').hidden, dark: document.getElementById('curtain').dataset.dark || null, busy: window.commandoVeil.busy(), ghosts: window.commandoVeil.ghosts(),
      filmHidden: document.getElementById('stage-film').hidden, filmInert: document.getElementById('stage-film').inert, sceneHidden: document.getElementById('story-scene').hidden,
      introHidden: document.getElementById('intro-layer').hidden, splashHidden: document.getElementById('tap-to-start').hidden, src: !!window.commandoFilm.video.getAttribute('src'), videoPaused: window.commandoFilm.video.paused,
      focus: document.activeElement && (document.activeElement.id || document.activeElement.className || document.activeElement.tagName), focusLive: !document.activeElement || document.activeElement === document.body || !document.activeElement.closest('[hidden], [inert], [aria-hidden="true"]'),
      leaving: document.querySelectorAll('.is-leaving').length, held: [...touchKeys.keys()].join(), contacts: window.commandoTouch ? window.commandoTouch.contacts.size : 0,
      veils: window.commandoVeil.log.map(v => v.kind + (v.ghost ? ':' + v.ghost : v.layer ? ':' + v.layer : '')).join(' ') })`;
    const settled = s => !s.curtain && !s.busy && !s.ghosts.length && !s.leaving;
    // Boot: splash → studio intro → title. The title is live at once; the intro fades out as an inert ghost and is gone shortly after.
    {
      const g = await page({ boot: false });
      await g.page.click('#launch-game'); await wait(40);
      const splash = await g.page.evaluate(() => ({ splash: document.getElementById('tap-to-start').className, inert: document.getElementById('tap-to-start').inert, intro: !document.getElementById('intro-layer').hidden }));
      await g.page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
      await g.page.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready', null, { timeout: 20000 });
      const leaving = await g.page.evaluate(() => ({ cls: document.getElementById('intro-layer').className, inert: document.getElementById('intro-layer').inert, hidden: document.getElementById('intro-layer').hidden }));
      await g.page.waitForFunction(() => window.__ev('artReady'), null, { timeout: 10000 });
      await wait(700);
      const s = await g.ev(STATE);
      check('transitions boot: the splash fades out inert, the intro fades in; skipping leaves the title live at once while the intro fades as an inert ghost, gone within 0.7 s; focus on the title', /is-leaving/.test(splash.splash) && splash.inert && splash.intro && (leaving.hidden || (/is-leaving/.test(leaving.cls) && leaving.inert)) && s.introHidden && s.splashHidden && s.boot === 'ready' && s.gs === 'start' && /menu-row/.test(s.focus) && !s.leaving, JSON.stringify({ splash, leaving, s }));
      // Normal playback: Continue → film (fading up) → it plays → Skip → a dip to black over the last frame into the docking scene.
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter'); await wait(1500);
      const playing = await g.ev(`({ ...${STATE}, t: window.commandoFilm.video.currentTime, entering: window.commandoFilm.video.classList.contains('is-entering') })`);
      await g.page.click('#film-skip');
      const during = await g.ev(STATE);
      await wait(1100);
      const after = await g.ev(STATE);
      check('transitions film: the footage fades up from black and plays; Skip hands over at once (the scene is live) while the film dips to black as an inert ghost; the media is released and nothing is left over', playing.film && playing.gs === 'cinematic' && playing.entering && during.gs === 'scene' && during.scene === 'docking' && !during.film && during.curtain && during.dark === 'true' && during.filmInert && !during.filmHidden && after.filmHidden && !after.src && after.videoPaused && settled(after) && after.focus === 'scene-next' && after.focusLive, JSON.stringify({ playing, during, after }));
      check('transitions film: one stage opening (the docking scene) and one film close', after.films === 1 && after.scene === 'docking' && after.sceneIndex === 0, JSON.stringify(after));
      // Closing the scene: back to play at once, the scene fades fast over the live game; focus leaves it.
      await g.page.click('#scene-skip'); await wait(10);
      const closing = await g.ev(STATE);
      await wait(350);
      const played = await g.ev(STATE);
      check('transitions scene → play: play resumes at once while the scene fades (inert) for a moment; then nothing is left over and focus is outside it', closing.gs === 'play' && !closing.scene && (closing.sceneHidden || closing.ghosts.includes('story-scene')) && played.sceneHidden && settled(played) && played.focusLive, JSON.stringify({ closing, played }));
      // Return to the title from the Star Map: a brief dip up from black; the title takes focus.
      await g.ev(`openStarMap(); syncMenu(true); 1`); await wait(200);
      await g.ev(`handleMenuInput({ key: 'Escape' }); syncMenu(true); 1`); await wait(30);
      const title = await g.ev(STATE);
      await wait(650);
      const titled = await g.ev(STATE);
      check('transitions return to title: a reveal from black, then settled with focus on the title', title.gs === 'start' && title.curtain && settled(titled) && /menu-row/.test(titled.focus), JSON.stringify({ title, titled }));
      check('transitions boot/film: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Enter spam: one film, one opening; the scene isn't advanced or skipped by the presses meant for the film.
    {
      const g = await page({});
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`);
      for (let i = 0; i < 6; i++) { await g.page.keyboard.press('Enter'); await wait(25); }
      // More presses through the handoff (within its guard): none reaches the scene.
      await wait(120);
      for (let i = 0; i < 8; i++) { await g.page.keyboard.press('Enter'); await wait(20); }
      await wait(1100);
      const s = await g.ev(STATE);
      check('transitions Enter spam: one film, closed once; one docking scene, still on its first beat (the presses meant for the film never reach it); settled', s.films === 1 && s.scene === 'docking' && s.sceneIndex === 0 && settled(s), JSON.stringify(s));
      // Skip-scene spam: the essential lines are replayed exactly once.
      await g.ev(`window.__essential = STORY.SCENES.docking.essential || []; 1`);
      await g.page.click('#scene-skip').catch(() => {});
      for (let i = 0; i < 4; i++) { await g.page.keyboard.press('Escape'); await wait(20); await g.ev(`if (gameState === 'menu') handleMenuInput({ key: 'Escape' }); 1`); }
      const ess = await g.ev(`(() => { const all = [...story.queue.map(l => l.id), story.caption && story.caption.line.id].filter(Boolean); return { essential: __essential, counts: __essential.map(id => all.filter(x => x === id).length + (story.heard.has(id) && !all.includes(id) ? 1 : 0)), gs: gameState }; })()`);
      check('transitions scene skip spam: each essential line is replayed once, no more', ess.essential.length > 0 && ess.counts.every(n => n === 1), JSON.stringify(ess));
      // No stray music: once settled, only the director's current (and outgoing) track sounds; the film is silent.
      await wait(1500);
      const music = await g.ev(`(() => { const m = window.commandoMusic; const live = Object.values(m.tracks).filter(t => !t.audio.paused).map(t => t.name); return { current: m.playing(), outgoing: m.director.outgoing, live, film: !window.commandoFilm.video.paused }; })()`);
      check('transitions music: after the film and scene, only the director\'s tracks sound (no stray track), and the film is silent', music.live.every(n => n === music.current || n === music.outgoing) && !music.film, JSON.stringify(music));
      check('transitions spam: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Tap spam on the film's Skip (touch): one close, one opening, none of the taps press the scene's controls; held touches are released.
    {
      const g = await page({ device: 'Pixel 5', viewport: { width: 390, height: 844 } });
      const t = await touch(g);
      await g.ev(`campaign.entry = null; mapRow = STAGES.length; openStarMap(); syncMenu(true); 1`); await wait(150);
      await g.page.locator('.menu-layer .action-campaign').tap(); await wait(600);
      const at = await t.at('#film-skip');
      await g.ev(`window.__closes = []; { const c = closeScene; closeScene = sk => { __closes.push((sk ? 'skip' : 'end') + ' @' + Math.round(performance.now() - filmClosedAt)); return c(sk); }; const a = advanceScene; advanceScene = () => { __closes.push('adv @' + Math.round(performance.now() - filmClosedAt)); return a(); }; } 1`);
      for (let i = 0; i < 6; i++) { await t.down(1, at); await wait(15); await t.up(1); await wait(35); }
      const spam = await g.ev(`Math.round(performance.now() - filmClosedAt)`);
      await wait(1100);
      const s = await g.ev(STATE);
      check('transitions tap spam on Skip: one film close, one docking scene on its first beat (taps in the dark land on the curtain), settled', s.films === 1 && s.scene === 'docking' && s.sceneIndex === 0 && settled(s), JSON.stringify({ s, spam, closes: await g.ev(`__closes`) }));
      // A held stick while a scene opens from play: the contact is released and stays released through the reveal.
      await g.ev(`closeScene(false); 1`); await wait(300);
      await t.down(2, await t.at('#stick-move', 0.85, 0)); await wait(80);
      const held = await g.ev(STATE);
      await g.ev(`openScene('docking'); 1`); await wait(40);
      const opened = await g.ev(STATE);
      await wait(600); await t.up(2); await wait(80);
      const after = await g.ev(STATE);
      check('transitions touch: a scene opening from play dips up from black and releases a held stick (no keys held through it); settled after', held.held === 'ArrowRight' && opened.gs === 'scene' && opened.curtain && opened.held === '' && opened.contacts === 0 && after.held === '' && settled(after), JSON.stringify({ held, opened, after }));
      check('transitions touch: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // A late play promise: the film is skipped before play() settles; when it finally resolves nothing reopens or replays.
    {
      const g = await page({ init: () => { const play = HTMLMediaElement.prototype.play; HTMLMediaElement.prototype.play = function () { if (!this.classList.contains('film-video')) return play.call(this); const el = this; return new Promise(resolve => setTimeout(() => { play.call(el).catch(() => {}); resolve(); }, 2500)); }; } });
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter'); await wait(400);
      await g.page.click('#film-skip'); await wait(3200);
      const s = await g.ev(STATE);
      check('transitions late play promise: the film closes once on Skip; the late resolve neither reopens it nor plays media; one opening', s.films === 1 && !s.film && s.scene === 'docking' && !s.src && s.videoPaused && settled(s), JSON.stringify(s));
      check('transitions late play: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Missing and stalled media: each reaches the docking scene once and nothing is left over.
    for (const [label, opts, prep, waitMs] of [['missing', { block: ['**/station-hangar-approach.mp4'] }, null, 1500], ['stalled', {}, async p => p.route(globPath('**/station-hangar-approach.mp4'), () => {}), 9800]]) {
      const g = await page(opts);
      if (prep) await prep(g.page);
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter');
      await wait(waitMs);
      const s = await g.ev(STATE);
      check(`transitions ${label} film: one close, one docking scene, no overlay left, focus in the scene`, s.films === 1 && s.scene === 'docking' && settled(s) && s.filmHidden && s.focus === 'scene-next', JSON.stringify(s));
      check(`transitions ${label}: no console errors`, !g.errors.filter(e => !/Failed to load|ERR_FAILED|404|ERR_ABORTED/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // A hidden tab mid-handoff settles it at once; showing the tab again finds no overlay. Menu reopen mid-fade.
    {
      const g = await page({});
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter'); await wait(500);
      await g.page.click('#film-skip'); await wait(60);
      const mid = await g.ev(STATE);
      await g.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
      const hidden = await g.ev(STATE);
      await g.page.evaluate(() => { delete document.hidden; document.dispatchEvent(new Event('visibilitychange')); });
      await wait(100);
      const shown = await g.ev(STATE);
      check('transitions hidden tab: a dip in progress settles at once to its destination (the scene), nothing left over on return', mid.curtain && settled(hidden) && hidden.filmHidden && !hidden.src && shown.scene === 'docking' && settled(shown), JSON.stringify({ mid, hidden, shown }));
      await wait(700); await g.page.click('#scene-skip'); await wait(20);
      await g.page.keyboard.press('Escape'); await wait(60);
      const menu = await g.ev(STATE);
      await wait(300);
      const menu2 = await g.ev(STATE);
      check('transitions menu reopen mid-fade: pausing while the scene fades opens the menu with focus on Resume; the fade still finishes', menu.gs === 'menu' && /menu-row/.test(menu.focus) && menu.focusLive && settled(menu2) && menu2.sceneHidden && menu2.gs === 'menu', JSON.stringify({ menu, menu2 }));
      check('transitions hidden/menu: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Reduced motion: the game's setting and the system preference both skip every fade and curtain.
    for (const [label, opts, set] of [['reduced-effects setting', {}, `SETTINGS.effects = 'reduced';`], ['prefers-reduced-motion', { reducedMotion: 'reduce' }, '']]) {
      const g = await page(opts);
      await g.ev(`${set} 1`);
      const n0 = await g.ev(`window.commandoVeil.log.length`);
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter'); await wait(500);
      await g.page.click('#film-skip'); await wait(10);
      const s = await g.ev(STATE);
      await wait(700); await g.page.click('#scene-skip'); await wait(10);
      const p = await g.ev(STATE);
      const n1 = await g.ev(`window.commandoVeil.log.length`);
      check(`transitions ${label}: no curtain, no ghost: the film and the scene go at once`, s.scene === 'docking' && s.filmHidden && settled(s) && p.gs === 'play' && p.sceneHidden && settled(p) && n1 === n0, JSON.stringify({ s, p, n0, n1 }));
      await g.close();
    }
    // Quickplay and FIREFIGHT go straight into play (no film, scene or curtain); a checkpoint retry has no film or opening.
    {
      const g = await page({});
      const r = await g.ev(`(() => { const n = window.commandoVeil.log.length; campaign = { unlocked: ['station', 'jungle'], cleared: ['station'], entry: null }; startQuickplay('station'); const q = { gs: gameState, film: !!window.commandoFilm.open(), scene: !!scene };
        startFirefight('station', 5); const f = { gs: gameState, film: !!window.commandoFilm.open(), scene: !!scene }; return { q, f, veils: window.commandoVeil.log.slice(n).filter(v => v.kind !== 'fade').length }; })()`);
      check('transitions direct entry: Quickplay and FIREFIGHT start in play with no film, scene or curtain', r.q.gs === 'play' && !r.q.film && !r.q.scene && r.f.gs === 'play' && !r.f.film && !r.f.scene && r.veils === 0, JSON.stringify(r));
      await g.close();
    }
  },

  // ------------------------------------------------------ crouch toggle
  async crouch() {
    const SETUP = `campaign.unlocked = ['station']; startQuickplay('station'); enemies = []; spawnCooldown = 1e9; player.health = 1e6; player.invulnTimer = 1e9;
      // A clear stretch of deck for the player, and a ladder found in the level.
      window.__spot = () => { player.x = 1300; player.y = 528 - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; obstacles = obstacles.filter(o => o.role !== 'cover' && !(o.x < 1420 && o.x + o.width > 1180 && o.y < 528 && o.y + o.height > 380)); snapCamera(); };
      // A low ceiling over the player: a crouched body fits under it, a standing one does not.
      window.__lowCeiling = on => { obstacles = obstacles.filter(o => o.type !== 'probe-ceiling'); if (on) obstacles.push({ type: 'probe-ceiling', role: 'platform', x: player.x - 40, y: 528 - 26 - 14, width: 112, height: 14 }); };
      window.__shots = []; { const o = fireRound; fireRound = (a, b, u) => { __shots.push({ up: u, ducking: player.isDucking }); return o(a, b, u); }; }
      __spot(); 1`;
    const S = `({ latch: crouchLatch, ducking: player.isDucking, h: player.height, feet: Math.round(player.y + player.height), climbing: player.isClimbing, vy: +player.vy.toFixed(2), pressed: document.querySelector('#stick-move .crouch-toggle').getAttribute('aria-pressed'), stance: document.querySelector('#stick-move .crouch-toggle').dataset.stance, held: [...touchKeys.keys()].sort().join(), kb: [...keyboardKeys.keys()].join(), gs: gameState, contacts: window.commandoTouch?.contacts.size ?? 0 })`;
    for (const [label, viewport] of [['portrait 390×844', { width: 390, height: 844 }], ['short landscape 568×320', { width: 568, height: 320 }]]) {
      const g = await page({ device: 'Pixel 5', viewport, films: false });
      const t = await touch(g);
      const st = () => g.ev(S);
      const tap = async (id, sel, fx = 0, fy = 0) => { await t.down(id, await t.at(sel, fx, fy)); await wait(70); await t.up(id); await wait(450); };
      await g.ev(SETUP);
      const btn = g.page.locator('#stick-move .crouch-toggle');
      const a11y = { tag: await btn.evaluate(b => b.tagName), label: await btn.getAttribute('aria-label'), pressed: await btn.getAttribute('aria-pressed'), jump: await g.page.locator('#jump-bar').getAttribute('aria-label') };
      check(`${label}: the left centre is a native Crouch toggle (aria-pressed) and the Jump bar is Jump`, a11y.tag === 'BUTTON' && a11y.label === 'Crouch' && a11y.pressed === 'false' && a11y.jump === 'Jump', JSON.stringify(a11y));
      // One tap, one toggle (the compatibility click after it is ignored); the feet stay put.
      await tap(1, '#stick-move .stick-center');
      let s1 = await st();
      await tap(2, '#stick-move .stick-center');
      let s2 = await st();
      check(`${label}: one tap latches crouch (pressed, crouched, feet anchored), the next releases it`, s1.latch && s1.pressed === 'true' && s1.stance === 'latched' && s1.ducking && s1.h === 19 && s1.feet === 528 && !s2.latch && s2.pressed === 'false' && !s2.ducking && s2.h === 32 && s2.feet === 528, JSON.stringify({ s1, s2 }));
      // Drag from centre: it moves, it doesn't toggle; down is a held crouch only while held.
      await t.down(3, await t.at('#stick-move .stick-center')); await wait(40); await t.move(3, await t.at('#stick-move', 0.85, 0)); await wait(200);
      const drag = { ...(await st()), vx: await g.ev(`player.vx`) };
      await t.move(3, await t.at('#stick-move', 0, 0.85)); await wait(120);
      const dragDown = await st();
      await t.up(3); await wait(450);
      const after = await st();
      check(`${label}: a drag from the centre moves (and held down crouches) but never toggles`, drag.held === 'ArrowRight' && drag.vx > 0 && dragDown.held === 'ArrowDown' && dragDown.ducking && !after.latch && !after.ducking && after.held === '', JSON.stringify({ drag, dragDown, after }));
      await g.ev(`__spot(); 1`);
      // Cancellation, lost capture, a second finger and a long press: no duplicate or stray toggles.
      await t.down(4, await t.at('#stick-move .stick-center')); await wait(60); await t.cancel(); await wait(450);
      const cancelled = await st();
      await t.down(5, await t.at('#stick-move .stick-center')); await wait(40);
      await g.ev(`(() => { for (const c of window.commandoTouch.contacts.values()) c.target.dispatchEvent(new PointerEvent('lostpointercapture', { pointerId: c.pointerId, bubbles: true })); return 1; })()`);
      await t.up(5); await wait(450);
      const lost = await st();
      await t.down(6, await t.at('#stick-move .stick-center')); await t.down(7, await t.at('#stick-move .stick-center', 0.1, 0.1)); await wait(60); await t.up(7); await t.up(6); await wait(450);
      const two = await st();
      await t.down(8, await t.at('#stick-move .stick-center')); await wait(800); await t.up(8); await wait(450);
      const long = await st();
      check(`${label}: a cancelled touch, lost capture and a long press toggle nothing; two fingers on the centre toggle once`, !cancelled.latch && !lost.latch && two.latch && two.latch === long.latch && long.contacts === 0, JSON.stringify({ cancelled, lost, two, long }));
      // Stand blocked, then cleared: released under a low ceiling the body stays crouched (dashed), and stands once clear.
      await g.ev(`__lowCeiling(true); 1`);
      await tap(9, '#stick-move .stick-center'); await wait(100);
      const blocked = await st();
      await g.ev(`__lowCeiling(false); 1`); await wait(150);
      const cleared = await st();
      check(`${label}: released under a low ceiling: not pressed, still crouched (blocked), feet anchored; it stands once clear`, !blocked.latch && blocked.pressed === 'false' && blocked.ducking && blocked.stance === 'blocked' && blocked.feet === 528 && !cleared.ducking && cleared.stance === 'standing' && cleared.feet === 528, JSON.stringify({ blocked, cleared }));
      // Jump priority: latched, the Jump bar stands and jumps and clears the latch; under a low ceiling it fails safely.
      await tap(10, '#stick-move .stick-center');
      await t.down(11, await t.at('#jump-bar')); await wait(90);
      const jumped = await st();
      await t.up(11); await wait(1400);
      const landed = await st();
      check(`${label}: latched, the Jump bar jumps, clears the latch and lands standing`, jumped.vy < 0 && !jumped.latch && jumped.pressed === 'false' && !landed.latch && !landed.ducking && landed.feet === 528, JSON.stringify({ jumped, landed }));
      await g.ev(`__spot(); 1`); await tap(12, '#stick-move .stick-center'); await g.ev(`__lowCeiling(true); 1`);
      await t.down(13, await t.at('#jump-bar')); await wait(200); await t.up(13); await wait(300);
      const noJump = await st();
      await g.ev(`__lowCeiling(false); 1`);
      check(`${label}: under a low ceiling the Jump bar does nothing: still latched and crouched, feet on the deck`, noJump.latch && noJump.ducking && noJump.feet === 528 && noJump.vy >= 0, JSON.stringify(noJump));
      // Climb priority: latched at a ladder's foot, pushing up climbs and clears the latch; under a low ceiling it doesn't.
      const lad = await g.ev(`(() => { const l = ladders.find(l => Math.abs(l.bottom - 528) < 1); player.x = l.x + l.width / 2 - 16; player.y = 528 - player.height; player.vx = player.vy = 0; player.onGround = true; snapCamera(); return [l.x, l.top]; })()`);
      await g.ev(`__lowCeiling(true); 1`); await wait(60);
      await t.down(14, await t.at('#stick-move', 0, -0.85)); await wait(300);
      const noClimb = await st();
      await g.ev(`__lowCeiling(false); 1`); await wait(300);
      const climb = await st();
      await t.up(14); await wait(100);
      check(`${label}: latched at a ladder: pushing up climbs and clears the latch once there is room, and fails safely until then`, noClimb.latch && noClimb.ducking && !noClimb.climbing && climb.climbing && !climb.latch && climb.pressed === 'false', JSON.stringify({ lad, noClimb, climb }));
      // Crouch and fire, crouch and throw.
      await g.ev(`__spot(); player.weapon = 'rifle'; player.ownedWeapons.rifle = true; player.ammoInClip.rifle = 50; player.grenades = 2; __shots = []; grenadeLog.length = 0; 1`);
      await tap(15, '#stick-move .stick-center');
      await tap(16, '#stick-aim .stick-center');
      await tap(17, '#grenade-btn');
      const fire = await g.ev(`({ shots: __shots.slice(), throws: grenadeLog.filter(x => x.thrown).map(x => x.aim), latch: crouchLatch, ducking: player.isDucking })`);
      check(`${label}: latched, Fire shoots level from the crouch and Grenade throws low, staying crouched`, fire.shots.length >= 1 && fire.shots.every(x => !x.up && x.ducking) && fire.throws.join() === 'low' && fire.latch && fire.ducking, JSON.stringify(fire));
      // Mixed keyboard and touch: each release only ends its own intent.
      await g.page.keyboard.down('ArrowDown'); await wait(60);
      await tap(18, '#stick-move .stick-center');
      const kbDown = await st();
      await g.page.keyboard.up('ArrowDown'); await wait(120);
      const kbUp = await st();
      await g.page.keyboard.down('ArrowRight'); await t.down(19, await t.at('#stick-move', 0.85, 0)); await wait(80); await g.page.keyboard.up('ArrowRight'); await wait(80);
      const mixed = { ...(await st()), vx: await g.ev(`player.vx`) };
      await t.up(19); await wait(100);
      check(`${label}: keyboard Down plus a toggle-off stays crouched until the key lifts; lifting a key keeps the touch's hold`, !kbDown.latch && kbDown.ducking && !kbUp.ducking && mixed.held === 'ArrowRight' && mixed.kb === '' && mixed.vx > 0, JSON.stringify({ kbDown, kbUp, mixed }));
      // Pause keeps the stance; held contacts are released; the button stays in sync. Rotation releases holds, keeps the latch.
      await g.ev(`__spot(); 1`); await tap(20, '#stick-move .stick-center');
      await t.down(21, await t.at('#stick-move', 0.85, 0)); await wait(60);
      await t.down(22, await t.at('[data-key="Escape"]')); await wait(40); await t.up(22); await wait(300);
      const paused = await st();
      await t.cancel(); await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(300);
      const resumed = await st();
      await t.down(23, await t.at('#stick-move', 0.85, 0)); await wait(60); await g.ev(`window.dispatchEvent(new Event('orientationchange')); 1`); await wait(80);
      const rotated = await st();
      await t.cancel();
      check(`${label}: pause releases held contacts but keeps the latch; resuming is crouched with the button still pressed; rotation the same`, paused.gs === 'menu' && paused.held === '' && paused.contacts === 0 && paused.latch && resumed.gs === 'play' && resumed.latch && resumed.ducking && resumed.pressed === 'true' && rotated.held === '' && rotated.latch, JSON.stringify({ paused, resumed, rotated }));
      // Shop isolation: the Shop tap's follow-up click neither buys nor toggles.
      await g.ev(`player.gold = 500; 1`);
      await t.down(24, await t.at('[data-key="Shop"]')); await wait(40); await t.up(24); await wait(450);
      const shop = { ...(await st()), gold: await g.ev(`player.gold`) };
      await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(300);
      const back = await st();
      check(`${label}: a Shop tap opens the shop; its click buys nothing and leaves the latch; back in play still crouched`, shop.gs === 'shop' && shop.gold === 500 && shop.latch && back.gs === 'play' && back.latch && back.ducking, JSON.stringify({ shop, back }));
      // Keyboard and assistive activation of the button: one toggle each; Space on it doesn't jump.
      const kb = await g.ev(`(() => { const b = document.querySelector('#stick-move .crouch-toggle'); const before = crouchLatch; b.click(); const one = crouchLatch; b.click(); return { before, one, two: crouchLatch }; })()`);
      await btn.focus(); await g.page.keyboard.press('Enter'); await wait(120);
      const enter = await st();
      await g.page.keyboard.press(' '); await wait(200);
      const space = { ...(await st()), vy: await g.ev(`player.vy`) };
      check(`${label}: assistive click and Enter or Space on the focused button toggle once each; Space there doesn't jump`, kb.one !== kb.before && kb.two === kb.before && enter.latch !== kb.two && space.latch === kb.two && space.vy >= 0, JSON.stringify({ kb, enter, space }));
      // Reset: stage entry, retry, death and a mode change all clear the latch.
      const resets = await g.ev(`(() => { const out = {}; const on = () => setCrouchLatch(true);
        on(); retryStage(); out.retry = crouchLatch; on(); startQuickplay('station'); out.entry = crouchLatch; on(); player.health = 1; player.invulnTimer = 0; damagePlayer(1e6); out.death = crouchLatch; campaign.cleared = ['station']; on(); startFirefight('station', 3); out.mode = crouchLatch;
        out.pressed = document.querySelector('#stick-move .crouch-toggle').getAttribute('aria-pressed'); return out; })()`);
      check(`${label}: retry, stage entry, death and a mode change reset the latch (and the button)`, !resets.retry && !resets.entry && !resets.death && !resets.mode && resets.pressed === 'false', JSON.stringify(resets));
      check(`${label}: no console errors`, !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
    // Desktop: no touch controls; Down stays a momentary crouch with the same stand clearance.
    {
      const g = await page({ films: false });
      const k = g.page.keyboard;
      await g.ev(SETUP);
      await k.down('ArrowDown'); await wait(120);
      const down = await g.ev(S);
      await g.ev(`__lowCeiling(true); 1`); await k.up('ArrowDown'); await wait(120);
      const blocked = await g.ev(S);
      await g.ev(`__lowCeiling(false); 1`); await wait(150);
      const up = await g.ev(S);
      check('desktop: touch controls hidden; held Down crouches (feet anchored), released under a ceiling stays down until clear; no latch', await g.page.locator('#mobile-controls').isHidden() && down.ducking && down.feet === 528 && blocked.ducking && blocked.feet === 528 && !up.ducking && !down.latch && !up.latch, JSON.stringify({ down, blocked, up }));
      check('desktop: no console errors', !g.errors.length, g.errors.join(' | '));
      await g.close();
    }
  },

  // ------------------------------------------------------ failing assets
  async assets() {
    const scenarios = [
      ['station backdrop missing', ['**/assets/station/distant.webp'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return 1; })()`).then(() => wait(1500)).then(() => g.ev(`({ gs: gameState, legacy: !!legacyBackground.image })`)), r => r.gs === 'play' && r.legacy],
      ['sprite manifest missing', ['**/assets/sprites/manifest.json'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return { gs: gameState, atlases: Object.keys(atlases).length }; })()`), r => r.gs === 'play' && r.atlases === 0],
      ['sprite atlases missing', ['**/assets/sprites/*.webp'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return { gs: gameState, atlases: Object.keys(atlases).length }; })()`), r => r.gs === 'play' && r.atlases === 0],
      // Without its own enemies' sheets the jungle fields nobody rather than Station enemies.
      ['environment and expansion art missing', ['**/assets/environments/**', '**/assets/sprites/expansion-enemies/**'], g => g.ev(`(() => { campaign.unlocked = ['station','jungle']; startQuickplay('jungle'); for (let i = 0; i < 60; i++) updateGame(STEP_MS); for (let i = 0; i < 4; i++) spawnEnemy(); return { gs: gameState, kinds: enemies.map(e => e.type) }; })()`), r => r.gs === 'play' && r.kinds.length === 0],
      // The authored missions' blocks and locks draw with the fallback terrain when their environment atlas is missing.
      ['environment atlases missing on the authored missions', ['**/assets/environments/**'], g => g.ev(`(() => { campaign.unlocked = ['station','jungle','cyber']; campaign.cleared = ['station','jungle']; const out = []; for (const [id, x, y] of [['cyber', 2600, 528], ['jungle', 4540, 480]]) { startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); player.x = x; player.y = y - player.height; snapCamera(); renderView(); out.push(gameState); } return { gs: out, blocks: layout.solids.filter(o => o.role === 'block').length }; })()`), r => r.gs.every(x => x === 'play') && r.blocks > 0],
      ['all SFX missing', ['**/*.mp3'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); player.grenades = 1; pressedKeys.add('v'); updateGame(STEP_MS); pressedKeys.add('g'); updateGame(STEP_MS); return { gs: gameState, ammo: player.ammoInClip.pistol }; })()`), r => r.gs === 'play' && r.ammo === 11]
    ];
    for (const [label, block, act, ok] of scenarios) {
      const g = await page({ films: false, block });
      const r = await act(g);
      check(`asset failure: ${label} → still playable`, ok(r), JSON.stringify(r));
      check(`asset failure: ${label} → no script errors`, !g.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // Films: skip, load failure and stall each reach the docking scene exactly once.
    for (const [label, opts, prep] of [['skipped', {}, null], ['missing', { block: ['**/station-hangar-approach.mp4'] }, null], ['stalled', {}, async p => p.route(globPath('**/station-hangar-approach.mp4'), () => {})]]) {
      const g = await page({ ...opts, boot: false });
      if (prep) await prep(g.page);
      await g.page.click('#launch-game'); await g.page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
      await g.page.waitForFunction(() => document.body.dataset.boot === 'ready' && window.__ev('artReady'));
      await chooseProfile(g.page);
      await g.page.keyboard.press('Enter'); await wait(150);
      await g.ev(`mapRow = STAGES.length; syncMenu(true); 1`); await g.page.keyboard.press('Enter'); await wait(500);
      if (label === 'skipped') { await g.page.keyboard.press('Escape'); await g.page.keyboard.press('Escape'); }
      await g.page.waitForFunction(() => window.__ev(`gameState === 'scene'`), null, { timeout: 15000 }).catch(() => {});
      await wait(600);
      const r = await g.ev(`({ gs: gameState, scene: scene && scene.id, films: window.commandoFilm.log.length, reason: window.commandoFilm.log[0]?.reason, opens: musicEntry.scene })`);
      check(`film ${label}: reaches the docking scene exactly once`, r.gs === 'scene' && r.scene === 'docking' && r.films === 1 && r.opens === 1, JSON.stringify(r));
      await g.close();
    }
    // Nothing keeps running in the wrong state: pause freezes the clock, fuses, story timers, music.
    const g = await page({ films: false });
    await g.ev(HELPERS);
    await g.ev(`startStage('campaign', 'station', 2024, defaultLoadout()); if (scene) closeScene(true); calm(); use('analyst'); use('scuttle'); player.grenades = 1; pressedKeys.add('g'); 1`); await wait(300);
    const a = await g.ev(`({ t: elapsedTime, timer: story.timer, fuse: grenades[0]?.fuse, track: window.commandoMusic.playing() })`);
    await g.page.keyboard.press('Escape'); await wait(200);
    const b = await g.ev(`({ gs: gameState, t: elapsedTime, timer: story.timer, fuse: grenades[0]?.fuse, voices: window.combatAudio.storyVoices(), fire: window.combatAudio.voices('fire'), track: window.commandoMusic.playing() })`);
    await wait(1000);
    const c = await g.ev(`({ t: elapsedTime, timer: story.timer, fuse: grenades[0]?.fuse })`);
    check('pause: game clock, countdown and grenade fuse stand still', b.gs === 'menu' && b.t === c.t && b.timer === c.timer && b.fuse === c.fuse && a.timer > 0, JSON.stringify({ a, b, c }));
    check('pause: same music track (ducked), no combat voices', b.track === a.track && b.fire === 0, JSON.stringify(b));
    // Arming the self-destruct starts the alarm and door cues; pausing stops them.
    check('pause: story cues (alarm, door seals) stop with play', b.voices === 0, JSON.stringify(b));
    check('assets: no console errors in the pause run', !g.errors.length, g.errors.join(' | '));
    await g.close();
  },

  // ---------------------------------------- startup traffic and frame pacing
  // ---------------------------------------- preload, install and offline
  // The runtime asset inventory against what the game really loads; the
  // bounded preload queue (order, limit, progress, retries, the stage gate);
  // installability; offline relaunch with cinematic playback or fallback;
  // and an update from an older build that never interrupts play.
  async pwa() {
    const assetList = JSON.parse(fs.readFileSync(pathMod.join(REPO, 'runtime-assets.json'), 'utf8'));
    const listed = new Set(assetList.files.map(f => f.p));
    const BUILD = assetList.build;
    // ---- Cold start: real progress, the first playable scene first, three at a time, then everything.
    {
      const g = await page({ sw: true, preload: true, boot: false });
      const samples = [];
      for (let i = 0; i < 240; i++) {
        const s = await g.page.evaluate(() => { const st = window.commandoPreload?.status(); return { state: document.getElementById('boot-status').dataset.state, now: document.querySelector('.boot-progress').getAttribute('aria-valuenow'), first: st ? st.first.progress : 0, firstReady: st?.first.ready, all: st ? st.overall.progress : 0, ready: st?.overall.ready, max: st?.maxActive || 0,
          desert: st ? st.groups.desert.progress : 0, ctrl: Boolean(navigator.serviceWorker.controller) }; });
        samples.push(s); if (s.ready) break; await wait(250);
      }
      const at = samples.findIndex(s => s.firstReady), last = samples.at(-1);
      const rising = samples.every((s, i) => !i || s.all >= samples[i - 1].all - 1e-9);
      check('preload cold start: real byte progress rises from 0 to 100%, three requests at most at a time; the first playable scene (boot set and Station) is in before the later missions; the title then reads "Ready · playable offline"', samples[0].all < 0.5 && rising && last.ready && last.max > 0 && last.max <= 3 && at >= 0 && samples[at].desert < 1 && last.state === 'offline' && last.ctrl, JSON.stringify({ n: samples.length, first: samples[0], atFirst: samples[at], last }));
      // Installable: the manifest and its icons, the worker's scope, Chromium's own verdict.
      const inst = await g.page.evaluate(async () => {
        const link = document.querySelector('link[rel="manifest"]'); const res = await fetch(link.href); const m = await res.json();
        const base = new URL(link.href);
        const icons = await Promise.all(m.icons.map(ic => new Promise(r => { const im = new Image(); im.onload = () => r({ src: ic.src, purpose: ic.purpose, w: im.naturalWidth, sizes: ic.sizes }); im.onerror = () => r({ src: ic.src, w: 0 }); im.src = new URL(ic.src, base).href; })));
        const reg = await navigator.serviceWorker.getRegistration();
        return { type: res.headers.get('content-type'), start: new URL(m.start_url, base).href, scope: new URL(m.scope, base).href, display: m.display, icons, swScope: reg?.scope, swScript: reg?.active?.scriptURL, rel: [m.start_url, m.scope, ...m.icons.map(i => i.src)].every(u => !u.startsWith('/') && !/^https?:/.test(u)) };
      });
      const cdp = await g.context.newCDPSession(g.page);
      const errs = await cdp.send('Page.getInstallabilityErrors').then(r => r.installabilityErrors.map(e => e.errorId)).catch(e => ['cdp: ' + e.message]);
      const scope = ORIGIN + BASE;
      check('install: the manifest (relative URLs) starts and is scoped at /SPACE_COMMANDO/; 192 and 512 icons in both standard and maskable form load at their sizes; the worker is registered with that scope; Chromium reports no installability errors', inst.start === scope && inst.scope === scope && inst.swScope === scope && inst.swScript === scope + 'sw.js' && inst.rel && ['any', 'maskable'].every(pp => [192, 512].every(sz => inst.icons.some(i => i.purpose === pp && i.w === sz))) && !errs.length, JSON.stringify({ inst, errs }));
      // Offline relaunch: from the worker's cache, same build; the campaign starts; the film plays from cache or falls back to its still.
      await g.context.setOffline(true);
      await g.page.reload();
      await g.page.waitForFunction(() => document.getElementById('boot-status').dataset.state === 'offline', null, { timeout: 20000 }).catch(() => {});
      const off = await g.page.evaluate(async () => { const r = await fetch('assets/cinematics/station-hangar-approach.mp4', { headers: { Range: 'bytes=1000-1999' } }); return { build: document.querySelector('meta[name="commando-build"]').content, state: document.getElementById('boot-status').dataset.state, film: r.status, len: (await r.arrayBuffer()).byteLength, range: r.headers.get('content-range') }; });
      await g.page.click('#launch-game'); await g.page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
      await g.page.waitForFunction(() => document.body.dataset.boot === 'ready', null, { timeout: 15000 });
      await chooseProfile(g.page);
      await g.page.getByRole('button', { name: 'Service Record', exact: true }).click();
      await g.page.locator('.record-award .record-sprite-image').first().waitFor();
      check('offline Service Record: saved profile and ribbon artwork load without a network', await g.page.locator('.record-summary').isVisible());
      const offlineSprites = directory => g.page.evaluate(async directory => {
        const url = new URL(`assets/sprites/${directory}/manifest.json`, document.baseURI);
        const response = await fetch(url);
        const manifest = await response.json();
        return Promise.all(Object.values(manifest).map(async entry => {
          const res = await fetch(new URL(entry.file, url));
          const bitmap = await createImageBitmap(await res.blob());
          const canvas = document.createElement('canvas');
          canvas.width = bitmap.width; canvas.height = bitmap.height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(bitmap, 0, 0);
          bitmap.close();
          return res.ok && entry.frames.every(([x, y, w, h]) =>
            ctx.getImageData(x - 1, y - 1, 1, 1).data[3] === 0 &&
            ctx.getImageData(x, y, w, h).data.some((v, i) => i % 4 === 3 && v > 220));
        }));
      }, directory);
      const [gear, rare] = await Promise.all(['equipment', 'rare-weapons'].map(offlineSprites));
      check('offline equipment: four transparent sheets and every animation frame load from the PWA cache', gear.length === 4 && gear.every(Boolean));
      check('offline rare weapons: four transparent sheets and every animation frame are in the PWA cache', rare.length === 4 && rare.every(Boolean));
      const props = await g.page.evaluate(async () => Promise.all(['station', 'jungle', 'cyber', 'desert'].map(async id => {
        const response = await fetch(`assets/environments/field-details/${id}.webp`);
        const bitmap = await createImageBitmap(await response.blob());
        const valid = response.ok && bitmap.width > 200;
        bitmap.close();
        return valid;
      })));
      check('offline campaign art: all four new Story prop atlases decode from cache', props.every(Boolean));
      await g.page.getByRole('button', { name: 'Back', exact: true }).click();
      await g.page.locator('.menu-layer button', { hasText: 'Story mode' }).click(); await wait(300);
      await g.page.locator('.menu-layer .action-campaign').click();
      await g.page.waitForFunction(() => ['cinematic', 'scene'].includes(document.body.dataset.state), null, { timeout: 15000 }).catch(() => {});
      const st0 = await g.page.evaluate(() => document.body.dataset.state);
      // The film: played (it holds on Continue at its end) or, where this browser can't play it, the docking still.
      await g.page.waitForFunction(() => document.body.dataset.state === 'scene' || document.getElementById('film-skip').textContent === 'Continue', null, { timeout: 30000 }).catch(() => {});
      if (await g.page.evaluate(() => document.body.dataset.state === 'cinematic')) await g.page.keyboard.press('Enter');
      await g.page.waitForFunction(() => document.body.dataset.state === 'scene', null, { timeout: 10000 }).catch(() => {});
      await g.page.waitForFunction(() => document.querySelector('.scene-art').naturalWidth > 0, null, { timeout: 8000 }).catch(() => {});
      const st1 = await g.page.evaluate(() => ({ state: document.body.dataset.state, art: document.querySelector('.scene-art').getAttribute('src'), loaded: document.querySelector('.scene-art').naturalWidth > 0 }));
      check('offline relaunch: the page, the build and every asset come from the worker\'s cache; a film byte range is answered (206); the campaign starts; the approach film plays or falls back, and the docking still shows', off.build === BUILD && off.state === 'offline' && off.film === 206 && off.len === 1000 && /^bytes 1000-1999\//.test(off.range) && st0 === 'cinematic' && st1.state === 'scene' && st1.loaded, JSON.stringify({ off, st0, st1 }));
      check('preload/offline: no console errors (beyond the offline network)', !g.errors.filter(e => !/ERR_INTERNET_DISCONNECTED|net::|Failed to load/.test(e)).length, g.errors.join(' | '));
      await g.context.setOffline(false);
      await g.close();
    }
    // ---- The inventory is complete: every file the game asks for, in every mode, is listed (or is a fallback).
    {
      const g = await page({ films: true, preload: true });
      await g.page.waitForFunction(() => window.commandoPreload?.status().overall.ready, null, { timeout: 120000 }).catch(() => {});
      await g.ev(`(() => { campaign.unlocked = STAGES.map(s => s.id); campaign.cleared = STAGES.map(s => s.id); return 1; })()`);
      for (const id of ['station', 'jungle', 'cyber', 'desert']) {
        await g.ev(`(() => { campaign.entry = null; startStage('campaign', '${id}', 2024, defaultLoadout()); warmStageArt('${id}'); return 1; })()`); await wait(1500);
        await g.ev(`(() => { if (window.commandoFilm.open()) finishFilm('t'); if (scene) closeScene(true); for (const sc of Object.keys(STORY.SCENES)) for (const f of STORY.SCENES[sc].frames) { const im = new Image(); im.src = f.art; } return 1; })()`); await wait(800);
        await g.ev(`(() => { startQuickplay('${id}'); return 1; })()`); await wait(800);
        await g.ev(`(() => { startFirefight('${id}', 7); return 1; })()`); await wait(800);
      }
      await g.ev(`(() => { for (const n of Object.keys(window.commandoMusic.tracks)) { const t = window.commandoMusic.tracks[n]; t.srcSet = false; } return 1; })()`);
      const asked = [...new Set(g.requests.map(u => new URL(u)).filter(u => u.origin === ORIGIN && u.pathname.startsWith(BASE)).map(u => decodeURIComponent(u.pathname.slice(BASE.length)) || 'index.html'))]
        .filter(p => !['version.json', 'sw.js', 'runtime-assets.json'].includes(p));
      const unlisted = asked.filter(p => !listed.has(p));
      const sources = assetList.files.filter(f => /^assets\/characters\/|^assets\/environments\/source\//.test(f.p) || /\.(png|mp4)$/.test(f.p) && !f.p.includes('/') && !['space-commando-sprite-sheet.png', 'space_station_parallax.png', 'inspiresoftwareintro.mp4'].includes(f.p));
      check('inventory: every file Campaign, Quickplay and FIREFIGHT requested (all four stages, their scenes, films and music) is in runtime-assets.json; no source sheet or original export is listed', asked.length > 40 && !unlisted.length && !sources.length, JSON.stringify({ asked: asked.length, unlisted, sources: sources.map(f => f.p) }));
      await g.close();
    }
    // ---- Failures: a file that won't load is retried twice, then counted as failed; the stage still starts, on its fallback.
    {
      const g = await page({ films: false, preload: true, block: ['**/assets/sprites/player.webp', '**/Jungle%20Planet_%20Level%20Theme.mp3'] });
      await g.page.waitForFunction(() => window.commandoPreload?.status().overall.ready, null, { timeout: 120000 }).catch(() => {});
      const s = await g.page.evaluate(() => { const st = window.commandoPreload.status(); return { failed: st.failed, tries: window.commandoPreload.files.filter(f => st.failed.includes(f.p)).map(f => f.tries), state: document.getElementById('boot-status').dataset.state, stationReady: st.groups.station.ready, jungleReady: st.groups.jungle.ready }; });
      await g.ev(`(() => { campaign.unlocked = ['station', 'jungle']; campaign.cleared = ['station']; campaign.entry = { stage: 'jungle', seed: 5, loadout: defaultLoadout(), elapsed: 0, checkpoint: null }; openStarMap(); syncMenu(true); return 1; })()`); await wait(200);
      await g.page.locator('.menu-layer .action-campaign').click(); await wait(800);
      const r = await g.ev(`({ gs: gameState, stage: STAGES[stageIndex].id, player: Boolean(atlases.player) })`);
      check('asset failure: a missing atlas and a missing stage theme are each tried 3 times, then listed as failed; the title says some art is still on its way; the stage gate still opens and the Jungle starts on fallbacks', s.failed.length === 2 && s.tries.every(t => t === 3) && s.state === 'partial' && s.stationReady && s.jungleReady && ['play', 'scene', 'cinematic'].includes(r.gs) && r.stage === 'jungle' && !r.player, JSON.stringify({ s, r }));
      check('asset failure: no script errors', !g.errors.filter(e => !/Failed to load|ERR_FAILED|404|net::/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // ---- The stage gate: Continue waits (with real progress on the Star Map) for that stage's art and audio.
    {
      let release; const held = new Promise(r => { release = r; });
      const g = await page({
        films: false, preload: true,
        beforeLoad: p => p.route(globPath('**/assets/environments/desert-temple-ruins/objects.webp'), async route => { await held; await route.continue(); })
      });
      await g.ev(`(() => { campaign.unlocked = STAGES.map(s => s.id); campaign.cleared = ['station', 'jungle', 'cyber']; campaign.entry = { stage: 'desert', seed: 5, loadout: defaultLoadout(), elapsed: 0, checkpoint: null }; openStarMap(); syncMenu(true); return 1; })()`); await wait(200);
      await g.page.locator('.menu-layer .action-campaign').click(); await wait(1500);
      const waiting = await g.page.evaluate(() => ({ state: document.body.dataset.state, notice: document.querySelector('.map-notice')?.textContent }));
      release(); await g.page.waitForFunction(() => document.body.dataset.state !== 'map', null, { timeout: 60000 }).catch(() => {});
      const after = await g.ev(`({ gs: gameState, stage: STAGES[stageIndex].id })`);
      check('stage gate: Continue on a stage still downloading stays on the Star Map with "Preparing Ancient Planet Ruins · N%", then starts it once its art and audio are in', waiting.state === 'map' && /^Preparing Ancient Planet Ruins · \d+%$/.test(waiting.notice || '') && after.stage === 'desert' && after.gs !== 'map', JSON.stringify({ waiting, after }));
      await g.close();
    }
  },

  // ---- Updating from an older build: nothing changes mid-play; on the title, Update now switches builds once; saves stay; unchanged media is not downloaded again.
  async pwaupdate() {
    const assetList = JSON.parse(fs.readFileSync(pathMod.join(REPO, 'runtime-assets.json'), 'utf8'));
    const BUILD = assetList.build;
    {
      const OLD = '2026.01.01.1';
      const tmp = fs.mkdtempSync(pathMod.join(os.tmpdir(), 'commando-old-'));
      for (const name of fs.readdirSync(REPO)) {
        if (name.startsWith('.') || ['index.html', 'sw.js', 'version.json', 'runtime-assets.json', 'node_modules'].includes(name)) continue;
        fs.symlinkSync(pathMod.join(REPO, name), pathMod.join(tmp, name));
      }
      const swap = t => t.split(BUILD).join(OLD);
      for (const f of ['index.html', 'sw.js', 'version.json', 'runtime-assets.json']) fs.writeFileSync(pathMod.join(tmp, f), swap(fs.readFileSync(pathMod.join(REPO, f), 'utf8')));
      const up = await start(0, { root: tmp });
      const log = []; up.on('request', req => log.push(decodeURIComponent(new URL(req.url, 'http://x').pathname)));
      const UP = `http://127.0.0.1:${up.address().port}${BASE}`;
      const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
      const p = await context.newPage();
      await p.goto(UP);
      await p.waitForFunction(() => window.commandoPreload?.status().overall.ready && navigator.serviceWorker.controller, null, { timeout: 120000 }).catch(() => {});
      const save = JSON.stringify({ version: 1, unlocked: ['station', 'jungle'], cleared: ['station'], entry: null });
      await p.evaluate(v => { localStorage.setItem('space-commando.campaign', v); window.__marker = 'same page'; }, save);
      // In play on the old build, the new one is published and installs; nothing happens to the game.
      await p.click('#launch-game'); await p.click('#skip-intro', { timeout: 5000 }).catch(() => {});
      await p.waitForFunction(() => document.body.dataset.boot === 'ready', null, { timeout: 15000 });
      await chooseProfile(p);
      const localProfile = await p.evaluate(() => localStorage.getItem('space-commando.profiles'));
      await p.locator('.menu-layer button', { hasText: 'Story mode' }).click(); await wait(300);
      log.length = 0;
      up.setRoot(REPO);
      const mid = await p.evaluate(async () => { const r = await navigator.serviceWorker.getRegistration(); await r.update(); for (let i = 0; i < 200 && !r.waiting; i++) await new Promise(x => setTimeout(x, 100)); await new Promise(x => setTimeout(x, 1500));
        return { waiting: Boolean(r.waiting), marker: window.__marker, build: document.querySelector('meta[name="commando-build"]').content, state: document.body.dataset.state, caches: await caches.keys() }; });
      // (The shell is always fetched fresh for a new build; everything else unchanged comes over from the old cache.)
      const shell = new Set(assetList.files.filter(f => f.g === 'shell').map(f => BASE + f.p));
      const media = log.filter(x => /\.(mp3|mp4|webp|png)$/.test(x) && !shell.has(x));
      check('update mid-play: the newer build installs in the background and waits; the running game is the same page and build, still on the Star Map; unchanged music, films and art are carried over, not downloaded again', mid.waiting && mid.marker === 'same page' && mid.build === OLD && mid.state === 'map' && mid.caches.length === 2 && !media.length, JSON.stringify({ mid, media: media.slice(0, 8) }));
      // Next visit to the title: it offers the update; Update now switches, once.
      await p.reload();
      for (let i = 0; i < 120; i++) { const st = await p.evaluate(() => document.getElementById('update-status')?.dataset.state).catch(() => null); if (st === 'available') break; await wait(500); }
      const offered = await p.evaluate(() => ({ text: document.getElementById('update-status').textContent, button: document.getElementById('update-check').textContent, build: document.querySelector('meta[name="commando-build"]').content }));
      await p.click('#update-check');
      // (Polled: the page navigates under us once.)
      for (let i = 0; i < 40; i++) { const b = await p.evaluate(() => document.querySelector('meta[name="commando-build"]')?.content).catch(() => null); if (b === BUILD) break; await wait(500); }
      await wait(800);
      const done = await p.evaluate(async () => ({ build: document.querySelector('meta[name="commando-build"]').content, status: document.getElementById('update-status').textContent, save: localStorage.getItem('space-commando.campaign'), profile: localStorage.getItem('space-commando.profiles'), caches: await caches.keys(), url: location.href }));
      check('update on the title: the older build offers "Update available · build N" and Update now; it reloads once into the new build ("Updated to build N"), the save is untouched and only the new build\'s cache is left', offered.build === OLD && offered.text === `Update available · build ${BUILD}` && offered.button === 'Update now' && done.build === BUILD && done.status === `Updated to build ${BUILD}` && done.save === save && done.profile === localProfile && Boolean(localProfile) && done.caches.length === 1 && done.caches[0] === 'space-commando-' + BUILD && !/[?&](cu|cb)=/.test(done.url), JSON.stringify({ offered, done }));
      await context.close(); up.close(); fs.rmSync(tmp, { recursive: true, force: true });
    }
  },

  async perf() {
    if (!PERF) { console.log('perf: skipped (run with --perf)'); return; }
    const context = await browser.newContext({ ...devices['Pixel 5'] });
    const p = await context.newPage();
    const cdp = await context.newCDPSession(p);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0; cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
    await p.route(globPath(`**${BASE}index.js`), async route => { const resp = await route.fetch(); route.fulfill({ response: resp, body: (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1') }); });
    const t0 = Date.now();
    await p.goto(ORIGIN + BASE, { waitUntil: 'commit' });
    await p.waitForSelector('#launch-game', { state: 'visible' }); const splash = Date.now() - t0;
    await p.click('#launch-game'); const tapOk = await p.evaluate(() => document.body.dataset.boot !== 'start');
    await p.click('#skip-intro', { timeout: 15000 }).catch(() => {});
    await p.waitForFunction(() => { const b = [...document.querySelectorAll('.menu-layer button')].find(x => /Story mode/.test(x.textContent)); return b && !b.disabled; }, null, { timeout: 60000 });
    const title = Date.now() - t0, kbTitle = Math.round(bytes / 1024);
    // Stage entry cost (layout generation is synchronous) and gameplay frame pacing at 4× CPU.
    const entry = await p.evaluate(() => { const t = performance.now(); window.__ev(`campaign.unlocked = ['station']; startQuickplay('station'); player.health = 1e6; 1`); return Math.round(performance.now() - t); });
    const frames = await p.evaluate(() => new Promise(done => { const d = []; let last = performance.now(); const f = now => { d.push(now - last); last = now; if (d.length < 300) requestAnimationFrame(f); else done(d); }; requestAnimationFrame(f); }));
    frames.sort((a, b) => a - b);
    const pct = q => +frames[Math.floor(frames.length * q)].toFixed(1);
    console.log(`perf (Pixel 5, 1.6 Mbps/150 ms, 4× CPU): splash ${splash} ms · first tap works ${tapOk} · title interactive ${title} ms · ${kbTitle} KB by then · stage entry ${entry} ms · frames p50 ${pct(0.5)} ms p95 ${pct(0.95)} ms max ${pct(0.999)} ms`);
    check('perf: the first tap starts the intro', tapOk);
    check('perf: title interactive within 15 s on the throttled profile', title < 15000, `${title} ms`);
    check('perf: gameplay p95 frame time under 50 ms at 4× CPU', pct(0.95) < 50, `${pct(0.95)} ms`);
    await context.close();
  }
};

(async () => {
  if (args.includes('--list')) { console.log(Object.keys(GROUPS).join('\n')); return; }
  const server = await start(0);
  ORIGIN = `http://127.0.0.1:${server.address().port}`;
  browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const started = Date.now();
  for (const [name, run] of Object.entries(GROUPS)) {
    if (only.length && !only.includes(name)) continue;
    console.log(`\n# ${name}`);
    try { await run(); } catch (e) { check(`${name}: group ran to completion`, false, String(e).split('\n').slice(0, 6).join(' / ')); }
  }
  const version = browser.version();
  await browser.close(); server.close();
  console.log(`\nsmoke: ${pass} passed, ${fail} failed in ${Math.round((Date.now() - started) / 1000)} s (${ORIGIN}, Chromium ${version})${fail ? '\n  ' + failures.join('\n  ') : ''}`);
  process.exit(fail ? 1 : 0);
})();
