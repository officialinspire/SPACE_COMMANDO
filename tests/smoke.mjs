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
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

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
async function page({ base = BASE, device, viewport, films = true, boot = true, block = [], init, initArg, reducedMotion } = {}) {
  const ctxOpts = device ? { ...devices[device] } : { viewport: viewport || { width: 1280, height: 720 } };
  if (device && viewport) ctxOpts.viewport = viewport;
  const context = await browser.newContext(ctxOpts);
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
  await p.route(`**${base}index.js`, async route => {
    const resp = await route.fetch();
    const body = (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1');
    route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-type': 'text/javascript' } });
  });
  for (const pattern of block) await p.route(pattern, r => r.abort());
  await p.goto(ORIGIN + base);
  const ev = s => p.evaluate(x => window.__ev(x), s);
  const g = { context, page: p, ev, errors, requests, failed, close: () => context.close() };
  if (boot) {
    await p.click('#launch-game');
    await p.waitForFunction(() => !document.getElementById('skip-intro').closest('[hidden]') || document.body.dataset.boot === 'ready', null, { timeout: 15000 });
    await p.click('#skip-intro', { timeout: 3000 }).catch(() => {});
    await p.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready', null, { timeout: 20000 });
    await p.waitForFunction(() => window.__ev('artReady'), null, { timeout: 10000 });
  } else await p.waitForFunction(() => window.__ev, null, { timeout: 20000 });
  return g;
}

// In-page helpers for driving stages deterministically.
const HELPERS = `
  window.calm = () => { enemies = []; enemyBullets = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 100; };
  window.tick = (n, key) => { for (let i = 0; i < n && gameState === 'play'; i++) { if (key) keyboardKeys.set(key, 1); updateGame(STEP_MS); } if (key) keyboardKeys.delete(key); return gameState; };
  window.tp = id => { const def = story.data.anchors[id]; if (def.after) story.heard.add(def.after); const a = storyPlan.anchors[id];
    player.x = a.x; player.y = a.y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
  window.use = id => { tp(id); tick(2); pressedKeys.add('e'); updateGame(STEP_MS); tick(3); };
  window.toExit = () => { const ax = layout.exit ? (layout.exit.x0 + layout.exit.x1) / 2 - 16 : null; player.x = ax ?? worldWidth - 90; player.y = layout.goal.y - player.height; player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); return tick(60, ax === null ? 'ArrowRight' : null); };
  // Play the current campaign stage to its end: interact, hold and reach steps; scenes skipped as they open.
  window.drive = () => { const seen = { timers: [], scenes: [], steps: [] }; let guard = 0;
    while (gameState === 'play' && guard++ < 40) {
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

const GROUPS = {
  // -------------------------------------------------------------- mounts
  async mounts() {
    for (const base of ['/', BASE]) {
      const g = await page({ base });
      await g.page.locator('.menu-layer button', { hasText: 'Star map' }).click();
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
    await k.press('Escape'); await wait(200);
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
    check('death: game over offers checkpoint retry and restart', deadOpts === 'dead:Retry from checkpoint|Restart stage|Star map', deadOpts);
    await k.press('Enter'); await wait(300);
    s = await g.ev(`({ gs: gameState, step: story.step, film: !!window.commandoFilm.open(), scene: scene && scene.id, hp: player.health })`);
    check('retry from checkpoint: at the checkpoint, no film or opening scene', s.gs === 'play' && s.step === 1 && !s.film && !s.scene && s.hp > 0, JSON.stringify(s));
    await g.ev(`player.invulnTimer = 0; damagePlayer(1e6); endSelection = 1; 1`); await wait(200); await k.press('Enter'); await wait(300);
    s = await g.ev(`({ gs: gameState, step: story.step, film: !!window.commandoFilm.open(), scene: scene && scene.id })`);
    check('restart stage: from the start, opening scene but no film', s.gs === 'scene' && s.scene === 'docking' && s.step === 0 && !s.film, JSON.stringify(s));
    await g.ev(`closeScene(true); handleMenuInput({ key: 'Escape' }); 1`); await wait(150);
    const rows = await g.page.evaluate(() => [...document.querySelectorAll('.menu-layer .menu-row')].map(r => r.textContent.trim().split('\n')[0]));
    await g.page.locator('.menu-row', { hasText: 'Retry stage' }).click(); await wait(300);
    check('pause → Retry stage restarts the stage', (await g.ev(`gameState + ':' + (scene && scene.id)`)) === 'scene:docking', rows.join('|'));
    // Quickplay: no film, no story, campaign untouched.
    await g.ev(`closeScene(true); 1`);
    const saved = await g.ev(`localStorage.getItem(SAVE_KEY)`);
    await g.ev(`campaign.unlocked = ['station','jungle','cyber','desert']; openStarMap(); 1`); await wait(150);
    await g.page.locator('.menu-layer button', { hasText: /Quickplay/ }).first().click(); await wait(400);
    s = await g.ev(`({ gs: gameState, mode: playMode, story: !!story, film: !!window.commandoFilm.open() })`);
    await g.ev(`leaveStage(); 1`); await wait(100);
    check('Quickplay: straight into play, no film or story', s.gs === 'play' && s.mode === 'quickplay' && !s.story && !s.film, JSON.stringify(s));
    check('Quickplay clear leaves the saved campaign unchanged', (await g.ev(`localStorage.getItem(SAVE_KEY)`)) === saved && (await g.ev(`endKind`)) === 'quickplay');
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
      return { step: story.step, gold: player.gold, x: Math.round(player.x), cp: sessionEntry.checkpoint && sessionEntry.checkpoint.at, saved: loadCampaign().entry.checkpoint, cleared: loadCampaign().cleared, note: story.queue.concat(story.caption ? [story.caption.line] : []).some(l => /layout changed/.test(l.text)) }; })()`);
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
    check('Armory: grenades refill one per purchase and stop at 4', s.n === 4 && s.gold === 400 - 2 * 40 && s.value === 'Full', JSON.stringify(s));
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

  // ---------------------------------------------------------------- saves
  async saves() {
    const KEY = 'space-commando.campaign';
    const cases = [
      ['old save without grenades', JSON.stringify({ version: 1, unlocked: ['station', 'jungle'], cleared: ['station'], entry: { stage: 'jungle', seed: 5, elapsed: 0, loadout: { health: 90, gold: 30, weapon: 'pistol', owned: ['pistol'], clip: { pistol: 12 }, reserve: { pistol: 24 } }, checkpoint: null } }),
        c => c.entry?.stage === 'jungle' && c.entry.loadout.grenades === 2 && c.cleared.join() === 'station' && !c.notice],
      ['saved zero grenades', JSON.stringify({ version: 1, unlocked: ['station'], cleared: [], entry: { stage: 'station', seed: 5, elapsed: 0, loadout: { grenades: 0 }, checkpoint: null } }),
        c => c.entry?.loadout.grenades === 0],
      ['invalid JSON', '{not json', c => c.unlocked.join() === 'station' && !c.entry && /reset/.test(c.notice)],
      ['wrong version', JSON.stringify({ version: 99, unlocked: ['station', 'jungle', 'cyber', 'desert'] }), c => c.unlocked.join() === 'station' && /reset/.test(c.notice)],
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
    await k.press('z'); await wait(450); await k.down('ArrowUp'); await wait(60); await k.press('z'); await wait(60); await k.up('ArrowUp'); await wait(450);
    await k.down('ArrowDown'); await wait(80); await k.press('z'); await k.up('ArrowDown'); await wait(80);
    check('keyboard: Z fires level, Up+Z high, Down crouch-fires level', JSON.stringify(await g.ev(`__shots`)) === '[false,true,false]');
    await k.press('x'); await wait(50); check('keyboard: X reloads', await g.ev(`player.reloading`));
    await g.ev(`player.grenades = 2; 1`); await k.press('g'); await wait(100);
    check('keyboard: G throws one grenade', (await g.ev(`player.grenades`)) === 1 && (await g.ev(`grenades.length`)) === 1);
    await k.press('p'); await wait(150); const shop = await g.ev(`gameState`);
    await k.press('Escape'); await wait(150); await k.press('Escape'); await wait(150);
    check('keyboard: P opens the shop, Escape closes it then pauses', shop === 'shop' && (await g.ev(`gameState`)) === 'menu');
    await k.press('Enter'); await wait(150);
    check('keyboard: Enter on Resume returns to play', (await g.ev(`gameState`)) === 'play');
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
      check(`${label}: move + Jump bar + Fire held together`, s.held === 'ArrowRight,Space,z' && s.contacts === 3, JSON.stringify(s));
      // Release one: the others stay held.
      await t.up(2); await wait(60); s = await P();
      check(`${label}: lifting Jump keeps move and fire`, s.held === 'ArrowRight,z', s.held);
      // Centre-to-ring: Fire dragged up aims high while firing.
      await g.ev(`__shots = []; 1`); await t.move(3, await t.at('#stick-aim', 0, -0.85)); await wait(250);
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
      await t.down(4, await t.at('[data-key="p"]')); await wait(60); await t.cancel(); await wait(200);
      s = await P();
      const gate = await g.page.locator('#mobile-controls').evaluate(e => getComputedStyle(e).display);
      check(`${label}: Shop opens on press; controls hidden and cleared`, s.gs === 'shop' && gate === 'none' && s.held === '', JSON.stringify({ s, gate }));
      await g.page.locator('.shop-row', { hasText: 'Grenade' }).tap(); await wait(150);
      check(`${label}: after a cancelled press, a legitimate tap buys exactly one`, (await g.ev(`player.grenades`)) === 2 && (await g.ev(`player.gold`)) === 460);
      await g.ev(`handleMenuInput({ key: 'Escape' }); 1`); await wait(150);
      // A normal Shop tap: its follow-up click buys nothing.
      await t.down(5, await t.at('[data-key="p"]')); await wait(40); await t.up(5); await wait(400);
      check(`${label}: Shop tap's follow-up click buys nothing`, (await g.ev(`gameState`)) === 'shop' && (await g.ev(`player.gold`)) === 460);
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

  // ------------------------------------------------------ failing assets
  async assets() {
    const scenarios = [
      ['station backdrop missing', ['**/assets/station/distant.webp'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return 1; })()`).then(() => wait(1500)).then(() => g.ev(`({ gs: gameState, legacy: !!legacyBackground.image })`)), r => r.gs === 'play' && r.legacy],
      ['sprite manifest missing', ['**/assets/sprites/manifest.json'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return { gs: gameState, atlases: Object.keys(atlases).length }; })()`), r => r.gs === 'play' && r.atlases === 0],
      ['sprite atlases missing', ['**/assets/sprites/*.webp'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); return { gs: gameState, atlases: Object.keys(atlases).length }; })()`), r => r.gs === 'play' && r.atlases === 0],
      ['environment and expansion art missing', ['**/assets/environments/**', '**/assets/sprites/expansion-enemies/**'], g => g.ev(`(() => { campaign.unlocked = ['station','jungle']; startQuickplay('jungle'); for (let i = 0; i < 4; i++) spawnEnemy(); return { gs: gameState, kinds: enemies.map(e => e.type) }; })()`), r => r.gs === 'play' && r.kinds.every(k => ['zombie', 'ghost', 'robot', 'alien'].includes(k))],
      ['all SFX missing', ['**/*.mp3'], g => g.ev(`(() => { campaign.unlocked = ['station']; startQuickplay('station'); player.grenades = 1; pressedKeys.add('z'); updateGame(STEP_MS); pressedKeys.add('g'); updateGame(STEP_MS); return { gs: gameState, ammo: player.ammoInClip.pistol }; })()`), r => r.gs === 'play' && r.ammo === 11]
    ];
    for (const [label, block, act, ok] of scenarios) {
      const g = await page({ films: false, block });
      const r = await act(g);
      check(`asset failure: ${label} → still playable`, ok(r), JSON.stringify(r));
      check(`asset failure: ${label} → no script errors`, !g.errors.filter(e => !/Failed to load|ERR_FAILED|404/.test(e)).length, g.errors.join(' | '));
      await g.close();
    }
    // Films: skip, load failure and stall each reach the docking scene exactly once.
    for (const [label, opts, prep] of [['skipped', {}, null], ['missing', { block: ['**/station-hangar-approach.mp4'] }, null], ['stalled', {}, async p => p.route('**/station-hangar-approach.mp4', () => {})]]) {
      const g = await page({ ...opts, boot: false });
      if (prep) await prep(g.page);
      await g.page.click('#launch-game'); await g.page.click('#skip-intro', { timeout: 5000 }).catch(() => {});
      await g.page.waitForFunction(() => document.body.dataset.boot === 'ready' && window.__ev('artReady'));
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
  async perf() {
    if (!PERF) { console.log('perf: skipped (run with --perf)'); return; }
    const context = await browser.newContext({ ...devices['Pixel 5'] });
    const p = await context.newPage();
    const cdp = await context.newCDPSession(p);
    await cdp.send('Network.enable'); await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
    await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 150, downloadThroughput: 1.6e6 / 8, uploadThroughput: 750e3 / 8 });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    let bytes = 0; cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; });
    await p.route(`**${BASE}index.js`, async route => { const resp = await route.fetch(); route.fulfill({ response: resp, body: (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1') }); });
    const t0 = Date.now();
    await p.goto(ORIGIN + BASE, { waitUntil: 'commit' });
    await p.waitForSelector('#launch-game', { state: 'visible' }); const splash = Date.now() - t0;
    await p.click('#launch-game'); const tapOk = await p.evaluate(() => document.body.dataset.boot !== 'start');
    await p.click('#skip-intro', { timeout: 15000 }).catch(() => {});
    await p.waitForFunction(() => { const b = [...document.querySelectorAll('.menu-layer button')].find(x => /Star map/.test(x.textContent)); return b && !b.disabled; }, null, { timeout: 60000 });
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
    try { await run(); } catch (e) { check(`${name}: group ran to completion`, false, String(e).split('\n')[0]); }
  }
  const version = browser.version();
  await browser.close(); server.close();
  console.log(`\nsmoke: ${pass} passed, ${fail} failed in ${Math.round((Date.now() - started) / 1000)} s (${ORIGIN}, Chromium ${version})${fail ? '\n  ' + failures.join('\n  ') : ''}`);
  process.exit(fail ? 1 : 0);
})();
