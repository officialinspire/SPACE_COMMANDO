#!/usr/bin/env node
// Room captures for level-art reviews (Playwright, Chromium). Each named
// room is framed the same way on every run: the player stands at the
// room's capture point, the camera snaps to them, enemies and comms are
// cleared, and one frame is drawn. A second "combat" view adds a live
// enemy windup and a pickup, so readability can be judged in the fight.
//
//   node tests/capture-rooms.mjs --out=DIR                   all rooms, all three devices
//   node tests/capture-rooms.mjs --out=DIR --only=station    one mission
//   node tests/capture-rooms.mjs --out=DIR --devices=desktop
//   node tests/capture-rooms.mjs --out=DIR --block=assets/environments/**   (missing-art views)
//
// Devices: desktop 1280×720, phone portrait 390×844 (Pixel 5), short landscape 844×390.
// Output: DIR/<device>/<mission>-<room>[-combat].png and DIR/index.json.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium, devices } = require('playwright');

const args = process.argv.slice(2);
const arg = (k, d) => (args.find(a => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || d;
const OUT = path.resolve(arg('out', 'captures'));
const ONLY = arg('only', '').split(',').filter(Boolean);
const DEVICES = arg('devices', 'desktop,portrait,landscape').split(',');
const BLOCK = arg('block', '').split(',').filter(Boolean);
const COMBAT = !args.includes('--no-combat');

// [room id, player x, feet y, facing]: a point inside each room the views frame on.
export const ROOMS = {
  station: [['docking-collar', 420, 528, 1], ['quarantine-deck', 1180, 528, 1], ['cargo-catwalk', 2460, 388, 1], ['observation-bay', 3420, 388, 1], ['reactor-floor', 4700, 528, 1], ['scuttle-console', 5560, 108, 1]],
  jungle: [['crash-basin', 700, 528, 1], ['ravine-floor', 2150, 528, 1], ['canopy', 2500, 248, 1], ['research-annex', 3420, 528, 1], ['relay-chamber', 5380, 528, 1], ['freight-gantry', 6080, 528, 1]],
  cyber: [['scan-lane', 640, 528, 1], ['toll-alley', 1500, 528, 1], ['utility-tunnel', 2900, 528, 1], ['neon-roof', 2700, 388, 1], ['impound', 4500, 528, 1], ['courier-berth', 6050, 528, 1]],
  desert: [['dunes', 820, 528, 1], ['terrace', 2250, 388, 1], ['antechamber', 2850, 388, 1], ['lower-tunnel', 3500, 528, 1], ['pillared-gallery', 3700, 248, 1], ['archive', 5100, 388, 1]]
};
const DEVICE = {
  desktop: { viewport: { width: 1280, height: 720 } },
  portrait: { ...devices['Pixel 5'] },
  landscape: { ...devices['Pixel 5'], viewport: { width: 844, height: 390 } }
};
const globPath = glob => { const re = new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '\u0000').replace(/\*/g, '[^/]*').replace(/\u0000/g, '.*') + '$'); return url => re.test(url.pathname); };
const wait = ms => new Promise(r => setTimeout(r, ms));

const server = await start(0);
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const close = () => server.close();
const browser = await chromium.launch();
const index = [];
try {
  for (const dev of DEVICES) {
    const context = await browser.newContext({ ...DEVICE[dev], deviceScaleFactor: 1 });
    await context.addInitScript(() => { let v; Object.defineProperty(window, 'SpaceStory', { configurable: true, get: () => v, set: x => { v = x; if (x) x.FILMS = {}; } }); });
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(String(e)));
    await p.route(globPath('**/index.js'), async route => {
      const resp = await route.fetch();
      const body = (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1');
      route.fulfill({ response: resp, body, headers: { ...resp.headers(), 'content-type': 'text/javascript' } });
    });
    for (const b of BLOCK) await p.route(globPath('**/' + b), r => r.abort());
    await p.goto(ORIGIN + '/SPACE_COMMANDO/');
    await p.click('#launch-game');
    await p.click('#skip-intro', { timeout: 4000 }).catch(() => {});
    await p.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready', null, { timeout: 20000 });
    fs.mkdirSync(path.join(OUT, dev), { recursive: true });
    for (const [mission, rooms] of Object.entries(ROOMS)) {
      if (ONLY.length && !ONLY.includes(mission)) continue;
      await p.evaluate(id => window.__ev(`(() => { const ids = STAGES.map(s => s.id); campaign.unlocked = ids; campaign.cleared = ids.slice(0, ids.indexOf('${id}')); campaign.entry = null;
        startStage('campaign', '${id}', 2024, defaultLoadout()); if (scene) closeScene(true); return 1; })()`), mission);
      // The stage's art arrives in the background; give it time (or its failure).
      await p.evaluate(id => window.__ev(`warmStageArt('${id}')`), mission);
      await wait(2500);
      for (const [room, x, y, facing] of rooms) {
        for (const combat of COMBAT ? [false, true] : [false]) {
          const info = await p.evaluate(src => window.__ev(src), `(() => {
            enemies = []; enemyBullets = []; pickups = []; floatingTexts = []; particles = []; spawnCooldown = 1e9; player.invulnTimer = 1e9; player.health = 100;
            for (const v of Object.values(encounterState)) if ('left' in v) { v.left = 0; v.next = Infinity; }
            if (story) { story.caption = null; } captionBox.hidden = true;
            player.x = ${x}; player.y = ${y} - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; player.facing = ${facing};
            snapCamera();
            let note = null;
            if (${combat}) {
              const ids = Object.keys(window.SpaceMissions['${mission}'].roster); const r = layout.rooms.find(k => k.id === '${room}');
              const allowed = (r.enemies && r.enemies.length ? r.enemies : ids);
              const base = window.SpaceMissions['${mission}'].roster[allowed[0]].base;
              const reg = layout.regions.find(g => Math.abs(g.y - ${y}) < 1 && g.x0 <= ${x} && g.x1 >= ${x}) || layout.regions[0];
              spawnEnemy({ type: base, points: [{ x: ${x} + 1000, y: ${y}, region: reg.id, room: '${room}' }] });
              const e = enemies.at(-1);
              if (e) { e.x = ${x} + 190; e.y = ${y} - e.height; e.dir = -1; e.targetDir = -1; e.spawnGrace = 0; e.onGround = true; note = e.type;
                if (EXPANSION[e.type]) { e.special = null; } else e.windupTimer = 200; }
              pickups.push({ x: ${x} + 90, y: ${y} - 16, width: 14, height: 14, type: 'ammo', ammoType: 'pistol', amount: 6, life: 1e9 });
            }
            return { room: roomAt(player.x + 16, player.y + player.height)?.id, enemy: note };
          })()`);
          // Let a few real frames draw (art, foreground fades).
          await wait(260);
          await p.evaluate(() => window.__ev(`gameState = 'play'; 1`));
          await wait(120);
          const file = path.join(dev, `${mission}-${room}${combat ? '-combat' : ''}.png`);
          await p.locator('#game-canvas').screenshot({ path: path.join(OUT, file) });
          index.push({ device: dev, mission, room, combat, file, at: info });
          if (info.room !== room) console.warn(`warn: ${dev} ${mission} ${room}: player is in ${info.room}`);
        }
      }
    }
    if (errors.length) console.warn(`${dev}: page errors: ${errors.join(' | ')}`);
    await context.close();
  }
} finally {
  fs.writeFileSync(path.join(OUT, 'index.json'), JSON.stringify(index, null, 1));
  await browser.close();
  close();
}
console.log(`captured ${index.length} views into ${OUT}`);
