#!/usr/bin/env node
// In-play audio auditions (Playwright, Chromium). Each scenario plays a
// stretch of the real game in real time with a simple autopilot (face the
// nearest threat, fire, hop now and then) and records what actually came
// out: the Web Audio sound-effects output (post-limiter, every bus) and the
// music elements, tapped where they reach the speakers. It writes, per
// scenario, a listenable mix and its stems, the cue log, and measurements:
//
//   node tests/audio-audition.mjs --out=DIR                 all five scenarios
//   node tests/audio-audition.mjs --out=DIR --only=station,ruins
//   node tests/audio-audition.mjs --out=DIR --block=assets/audio/**   (missing audio)
//   node tests/audio-audition.mjs --out=DIR --sampler --only=none   (every synthesized cue in turn)
//
// Output: DIR/<scenario>-mix.wav, -sfx.wav, -music.wav (22.05 kHz mono),
// DIR/<scenario>.json (cue log with times, caption log) and DIR/report.json.
// Measurements (in report.json, see tests/audio-analyze.py):
//   tells     every attack tell: its band level (1–4 kHz) in the 250 ms after
//             it starts against the mix in the 250 ms before (gunfire and
//             music included), in dB
//   peaks     the mix's peak and the share of samples at or over -1 dBFS
// Headless Chromium renders audio without a speaker: these are recordings of
// the game's own output, not of a device.
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { start } from './serve.mjs';
const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const args = process.argv.slice(2);
const arg = (k, d) => (args.find(a => a.startsWith(`--${k}=`)) || '').slice(k.length + 3) || d;
const OUT = path.resolve(arg('out', 'audition'));
const ONLY = arg('only', '').split(',').filter(Boolean);
const BLOCK = arg('block', '').split(',').filter(Boolean);
const RATE = 22050;

// In the page before any script: tap every connection into a destination.
function captureInit(rate) {
  const origConnect = AudioNode.prototype.connect;
  const cap = window.__cap = { sfx: [], music: [], marks: [] };
  const taps = new Map();
  let musicCtx = null;
  function tapFor(ctx) {
    if (taps.has(ctx)) return taps.get(ctx);
    const kind = ctx === musicCtx ? 'music' : 'sfx';
    const sp = ctx.createScriptProcessor(4096, 2, 1);
    sp.__tap = true;
    const step = ctx.sampleRate / rate;
    sp.onaudioprocess = e => {
      const l = e.inputBuffer.getChannelData(0), r = e.inputBuffer.getChannelData(1);
      const n = Math.floor(l.length / step), out = new Float32Array(n);
      for (let i = 0; i < n; i++) { const j = Math.floor(i * step); out[i] = (l[j] + r[j]) / 2; }
      cap[kind].push({ at: performance.now() - (l.length / ctx.sampleRate) * 1000, data: out });
    };
    origConnect.call(sp, ctx.destination);
    taps.set(ctx, sp);
    return sp;
  }
  AudioNode.prototype.connect = function (dest, ...rest) {
    const r = origConnect.call(this, dest, ...rest);
    if (dest instanceof AudioDestinationNode && !this.__tap) origConnect.call(this, tapFor(this.context));
    return r;
  };
  const origPlay = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    if (!this.__routed && !(this instanceof HTMLVideoElement)) {
      this.__routed = true;
      try {
        musicCtx ||= new AudioContext();
        musicCtx.resume().catch(() => {});
        musicCtx.createMediaElementSource(this).connect(musicCtx.destination);
      } catch {}
    }
    return origPlay.call(this);
  };
}

// In-page helpers: stage setup and the autopilot.
const HELPERS = `
  window.calm = () => { enemies = []; enemyBullets = []; spawnCooldown = 1e9; };
  window.at = (x, y) => { player.x = x; player.y = y - player.height; player.vx = player.vy = 0; player.onGround = true; player.isClimbing = false; player.ladder = null; snapCamera(); };
  window.campaignAt = id => { const ids = STAGES.map(s => s.id); campaign.unlocked = ids; campaign.cleared = ids.slice(0, ids.indexOf(id)); campaign.entry = null; startStage('campaign', id, 2024, defaultLoadout()); if (scene) closeScene(true); return 1; };
  window.tp = id => { const def = story.data.anchors[id]; if (def.after) story.heard.add(def.after); const a = storyPlan.anchors[id]; at(a.x, a.y); };
  window.finish = id => { story.done.add(id); };
  // Log every cue the game asks for, with the page clock.
  window.__cues = [];
  const wrap = (obj, name, tag) => { const f = obj[name]; if (!f) return; obj[name] = function (...a) { const r = f.apply(this, a); window.__cues.push({ t: performance.now(), kind: tag, name: a[0], ok: Boolean(r), extra: r }); return r; }; };
  wrap(window.combatAudio, 'play', 'combat'); wrap(window.combatAudio, 'playStory', 'story'); wrap(window.combatAudio, 'playUi', 'ui'); wrap(window.combatAudio, 'playFx', 'fx'); wrap(window.combatAudio, 'setBed', 'bed');
  window.__captions = []; let lastCap = null;
  // The autopilot: face the nearest live enemy, fire while it is in view and level, hop now and then.
  window.autopilot = (opts = {}) => { clearInterval(window.__ap); let hop = 0;
    window.__ap = setInterval(() => {
      const cap = story?.caption?.line.id || (scene?.stage ? 'scene' : null); if (cap !== lastCap) { lastCap = cap; if (cap) window.__captions.push({ t: performance.now(), id: cap, speaker: story?.caption?.line.speaker || null }); }
      if (gameState !== 'play') { keyboardKeys.clear(); return; }
      player.health = Math.max(player.health, 60);
      if (!player.reloading && player.ammoInClip[player.weapon] === 0) pressedKeys.add('c');
      for (const w of Object.keys(player.reserveAmmo)) player.reserveAmmo[w] = Math.max(player.reserveAmmo[w], 60);
      keyboardKeys.clear();
      const live = enemies.filter(e => e.health > 0 && Math.abs(e.y + e.height - (player.y + player.height)) < 60);
      const e = live.sort((a, b) => Math.abs(a.x - player.x) - Math.abs(b.x - player.x))[0];
      if (e && Math.abs(e.x - player.x) < 420) {
        const dir = Math.sign(e.x - player.x) || 1;
        keyboardKeys.set(dir > 0 ? 'ArrowRight' : 'ArrowLeft', 1);
        if (Math.abs(e.x - player.x) < 150) keyboardKeys.set(dir > 0 ? 'ArrowLeft' : 'ArrowRight', 1);
        keyboardKeys.set('z', 1);
        if (hop % 3 === 0) pressedKeys.add('v');   // semi-automatic weapons fire on fresh presses
      } else if (opts.walk) keyboardKeys.set(opts.walk > 0 ? 'ArrowRight' : 'ArrowLeft', 1);
      ++hop;
      if (hop % 40 === 0) pressedKeys.add('Space');
      if (hop % 40 === 6) pressedKeys.add('Space');
    }, 50); return 1; };
  window.stopPilot = () => { clearInterval(window.__ap); keyboardKeys.clear(); return 1; };
  1`;

// Each scenario: setup (in page), then seconds of real-time play.
const SCENARIOS = {
  // The breach handoff (the Squad Leader's radio lines) into the quarantine fight.
  station: { secs: 30, setup: `campaignAt('station'); story.fired.add('corridor'); at(900, 528); autopilot({ walk: 1 })` },
  // The relay comes up by hand (staged scene), then the upload defense.
  jungle: { secs: 34, setup: `campaignAt('jungle'); for (const id of Object.keys(story.data.anchors)) if (story.data.anchors[id].optional) finish(id); tp('relay'); pressedKeys.add('Enter'); autopilot()` },
  // The impound lockdown call, the police patrol on the mid deck and the fight.
  cyber: { secs: 30, setup: `campaignAt('cyber'); story.step = story.data.steps.findIndex(s => s.id === 'terminal'); at(3900, 528); autopilot({ walk: 1 })` },
  // Both terminals done, the drive goes in: the staged insert, then the reveal stills.
  ruins: { secs: 34, setup: `campaignAt('desert'); const step = story.data.steps[story.step]; for (const id of step.anchors) story.done.add(id); completeStep(step.anchors.at(-1)); closeCaption(); tp('archive'); pressedKeys.add('Enter'); autopilot()` },
  // Masking: sustained automatic rifle fire over the stage theme, with one
  // tell from each family every 1.5 s, 200 units ahead (no enemies about).
  tells: { secs: 14, setup: `campaignAt('station'); calm(); spawnCooldown = 1e9; for (const v of Object.values(encounterState)) if ('left' in v) { v.left = 0; v.next = Infinity; } at(2300, 468);
    player.weapon = 'rifle'; player.ownedWeapons.rifle = true; player.ammoInClip.rifle = 999; player.reserveAmmo.rifle = 999; WEAPONS.rifle.magazine = 9999;
    window.__tellIv = setInterval(() => { if (gameState !== 'play') return; keyboardKeys.set('z', 1); player.ammoInClip.rifle = 999; player.health = 100; }, 30);
    let k = 0; const names = ['zombieWarn', 'robotWarn', 'ghostWarn', 'alienWarn']; window.__tellTimes = [];
    setTimeout(() => { window.__tellIv2 = setInterval(() => { if (gameState !== 'play') return; window.__tellTimes.push(performance.now()); playCueAt(player.x + 216, player.y + 20, names[k++ % 4], 'Warn'); }, 1500); }, 1000); 1` },
  // One FIREFIGHT run on the Jungle arena, first waves.
  firefight: { secs: 32, setup: `campaign.cleared = STAGES.map(s => s.id); startFirefight('jungle', 1); autopilot({ walk: 1 })` }
};

// --sampler: every synthesized cue, rendered offline one after another with
// a short gap, into DIR/sampler.wav (and the order into sampler.json).
const SAMPLER = args.includes('--sampler');

const server = await start(0);
const ORIGIN = `http://127.0.0.1:${server.address().port}`;
const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
fs.mkdirSync(OUT, { recursive: true });
const report = {};
if (SAMPLER) {
  const p = await browser.newPage();
  await p.goto(ORIGIN + '/SPACE_COMMANDO/');
  await p.waitForFunction(() => window.combatAudio?.renderSamples && window.SpaceStory);
  const out = await p.evaluate(async () => {
    const list = [['fx', 'jumpGround'], ['fx', 'jumpAir'], ['fx', 'jumpGround'], ['fx', 'jumpAir'], ['fx', 'suitHit'], ['fx', 'interact'], ['fx', 'pickupAmmo'], ['fx', 'pickupGold'], ['fx', 'pickupHealth'], ['fx', 'grenadeThrow'],
      ['story', 'radio-in'], ['story', 'comms-switch'], ['story', 'radio-out'], ['story', 'playback-start'], ['story', 'playback-stop'], ['story', 'analyst-signature'], ['story', 'seal-release'], ['story', 'station-alarm'],
      ['ui', 'tick'], ['ui', 'confirm'], ['ui', 'back'], ['ui', 'denied'], ['ui', 'alert']];
    const parts = [], order = [];
    for (const [kind, name] of list) {
      const data = await window.combatAudio.renderSamples(kind, kind === 'story' ? window.SpaceStory.SFX[name] : name);
      if (!data) continue;
      order.push({ kind, name, at: +(parts.reduce((n, d) => n + d.length, 0) / 44100).toFixed(2) });
      parts.push(data, new Array(Math.round(44100 * 0.45)).fill(0));
    }
    const flat = parts.flat();
    const pcm = new Int16Array(flat.length);
    for (let i = 0; i < flat.length; i++) pcm[i] = Math.max(-32768, Math.min(32767, Math.round(flat[i] * 32767)));
    let bin = ''; const u8 = new Uint8Array(pcm.buffer); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000));
    return { b64: btoa(bin), order };
  });
  const pcm = Buffer.from(out.b64, 'base64');
  const header = Buffer.alloc(44);
  header.write('RIFF', 0); header.writeUInt32LE(36 + pcm.length, 4); header.write('WAVE', 8); header.write('fmt ', 12); header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22); header.writeUInt32LE(44100, 24); header.writeUInt32LE(88200, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36); header.writeUInt32LE(pcm.length, 40);
  fs.writeFileSync(path.join(OUT, 'sampler.wav'), Buffer.concat([header, pcm]));
  fs.writeFileSync(path.join(OUT, 'sampler.json'), JSON.stringify(out.order, null, 1));
  console.log(`sampler: ${out.order.length} cues into ${path.join(OUT, 'sampler.wav')}`);
  await p.close();
}
try {
  for (const [name, sc] of Object.entries(SCENARIOS)) {
    if (ONLY.length && !ONLY.includes(name)) continue;
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await context.addInitScript(() => { let v; Object.defineProperty(window, 'SpaceStory', { configurable: true, get: () => v, set: x => { v = x; if (x) x.FILMS = {}; } }); });
    await context.addInitScript(captureInit, RATE);
    const p = await context.newPage();
    const errors = [];
    p.on('pageerror', e => errors.push(String(e)));
    await p.route(u => u.pathname.endsWith('/index.js'), async route => {
      const resp = await route.fetch();
      route.fulfill({ response: resp, body: (await resp.text()).replace(/(\n    requestAnimationFrame\(loop\);\n  \})/, '\n    window.__ev = s => eval(s);$1'), headers: { ...resp.headers(), 'content-type': 'text/javascript' } });
    });
    for (const b of BLOCK) await p.route(u => new RegExp('^' + b.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*\*/g, '.*').replace(/\*/g, '[^/]*') + '$').test(u.pathname.replace(/^\/SPACE_COMMANDO\//, '')), r => r.abort());
    await p.goto(ORIGIN + '/SPACE_COMMANDO/');
    await p.click('#launch-game');
    await p.click('#skip-intro', { timeout: 4000 }).catch(() => {});
    await p.waitForFunction(() => window.__ev && document.body.dataset.boot === 'ready', null, { timeout: 20000 });
    const ev = s => p.evaluate(x => window.__ev(x), s);
    // Let the cue bank and clips decode (they need the unlocked context).
    await p.keyboard.press('Shift');
    await p.waitForFunction(() => window.__ev(`Boolean(window.combatAudio.source('zombieWarn'))`), null, { timeout: 20000 }).catch(() => {});
    await ev(HELPERS);
    for (const id of ['station', 'jungle', 'cyber', 'desert']) await ev(`warmStageArt('${id}')`);
    await p.waitForTimeout(1500);
    const t0 = await p.evaluate(() => { window.__cap.sfx.length = 0; window.__cap.music.length = 0; return performance.now(); });
    await ev(sc.setup);
    await p.waitForTimeout(sc.secs * 1000);
    await ev(`stopPilot()`);
    const dump = await p.evaluate(t0 => {
      const join = list => { const total = list.reduce((n, c) => n + c.data.length, 0); const out = new Int16Array(total); let o = 0; const starts = [];
        for (const c of list) { starts.push([o, c.at - t0]); for (let i = 0; i < c.data.length; i++) out[o++] = Math.max(-32768, Math.min(32767, Math.round(c.data[i] * 32767))); }
        let bin = ''; const u8 = new Uint8Array(out.buffer); for (let i = 0; i < u8.length; i += 0x8000) bin += String.fromCharCode.apply(null, u8.subarray(i, i + 0x8000)); return { b64: btoa(bin), starts }; };
      return { sfx: join(window.__cap.sfx), music: join(window.__cap.music),
        cues: window.__cues.filter(c => c.t >= t0).map(c => ({ ...c, t: Math.round(c.t - t0), extra: typeof c.extra === 'string' ? c.extra : undefined })),
        captions: window.__captions.filter(c => c.t >= t0).map(c => ({ ...c, t: Math.round(c.t - t0) })) };
    }, t0);
    const state = await ev(`({ gs: gameState, scene: scene?.id || null, step: story?.data.steps[story.step]?.id || null, sfx: SETTINGS.sfx, music: SETTINGS.audio })`);
    for (const kind of ['sfx', 'music']) fs.writeFileSync(path.join(OUT, `${name}-${kind}.raw`), Buffer.from(dump[kind].b64, 'base64'));
    const meta = { name, secs: sc.secs, rate: RATE, starts: { sfx: dump.sfx.starts, music: dump.music.starts }, cues: dump.cues, captions: dump.captions, state, errors };
    fs.writeFileSync(path.join(OUT, `${name}.json`), JSON.stringify(meta, null, 1));
    report[name] = { cues: dump.cues.length, captions: dump.captions.length, errors: errors.length, state };
    console.log(`${name}: ${dump.cues.length} cue calls, ${dump.captions.length} captions, ${errors.length} errors`);
    await context.close();
  }
} finally {
  await browser.close();
  server.close();
}
fs.writeFileSync(path.join(OUT, 'capture.json'), JSON.stringify(report, null, 1));
console.log(`raw captures in ${OUT}; run: python3 tests/audio-analyze.py ${OUT}`);
