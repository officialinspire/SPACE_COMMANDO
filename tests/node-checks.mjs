#!/usr/bin/env node
// Dependency-free checks of the static build: manifests and image bounds,
// story data cross-references, media files, and generated layouts plus story
// anchors over representative and edge seeds, using the game's own
// station-layout.js and story.js with the configuration from index.js.
//
//   node tests/node-checks.mjs              edge seeds + 3 random per stage (about 40 s)
//   node tests/node-checks.mjs --seeds 50   more random seeds (each stage build costs ~0.8 s)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { ROOT } from './serve.mjs';

let pass = 0, fail = 0;
const failures = [];
function check(name, ok, detail = '') {
  if (ok) pass++; else { fail++; failures.push(name); }
  if (!ok || process.env.VERBOSE) console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
}
const file = rel => path.join(ROOT, rel);
const exists = rel => fs.existsSync(file(rel));
const json = rel => JSON.parse(fs.readFileSync(file(rel), 'utf8'));

// Image size from the header (PNG, WebP VP8/VP8L/VP8X, JPEG).
function imageSize(rel) {
  const b = fs.readFileSync(file(rel));
  if (b.toString('ascii', 1, 4) === 'PNG') return [b.readUInt32BE(16), b.readUInt32BE(20)];
  if (b.toString('ascii', 0, 4) === 'RIFF' && b.toString('ascii', 8, 12) === 'WEBP') {
    const kind = b.toString('ascii', 12, 16);
    if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
    if (kind === 'VP8L') { const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)]; }
    if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  }
  if (b[0] === 0xff && b[1] === 0xd8) {
    for (let i = 2; i < b.length;) {
      const marker = b[i + 1], len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xc3) return [b.readUInt16BE(i + 7), b.readUInt16BE(i + 5)];
      i += 2 + len;
    }
  }
  throw new Error('unknown image format: ' + rel);
}
const inside = ([x, y, w, h], [W, H]) => Number.isInteger(x) && x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= W && y + h <= H;

// ------------------------------------------------------------------ manifests
{
  const m = json('assets/sprites/manifest.json');
  for (const name of ['player', 'enemies', 'pickups']) {
    const img = `assets/sprites/${m[name].image}`;
    check(`sprites: ${name} sheet exists`, exists(img), img);
    const size = imageSize(img);
    const bad = Object.entries(m[name].clips).flatMap(([clip, frames]) => frames.filter(f => !inside(f.slice(0, 4), size) || !(f[6] > 0)).map(() => clip));
    check(`sprites: every ${name} frame inside ${size.join('×')} with a duration`, !bad.length, [...new Set(bad)].join());
  }
  const x = json('assets/sprites/expansion-enemies/manifest.json');
  for (const [type, e] of Object.entries(x.enemies)) {
    const img = `assets/sprites/expansion-enemies/${e.sheet}`;
    check(`expansion: ${type} sheet exists`, exists(img), img);
    const size = imageSize(img);
    const bad = Object.entries(e.clips).flatMap(([clip, frames]) => frames.filter(f => !inside(f.rect, size) || !(f.ms > 0)).map(() => clip));
    check(`expansion: ${type} frames inside ${size.join('×')}`, !bad.length, [...new Set(bad)].join());
    check(`expansion: ${type} special has windup, trigger and recovery`, e.clips.special?.length > (e.specialAttack?.triggerFrame ?? 99));
  }
  const env = json('assets/environments/manifest.json');
  for (const [id, level] of Object.entries(env.levels)) {
    for (const key of ['background', 'objects']) check(`environment: ${id} ${key} exists`, exists(`assets/environments/${level[key]}`));
    const size = imageSize(`assets/environments/${level.objects}`);
    check(`environment: ${id} declared objects size matches the file`, size.join() === level.objectsSize.join(), `${size} vs ${level.objectsSize}`);
    const bad = Object.entries(level.sprites).filter(([, r]) => !inside(r, size)).map(([k]) => k);
    check(`environment: ${id} sprite rects inside the objects sheet`, !bad.length, bad.join());
  }
  const icons = json('assets/ui/weapon-icons/manifest.json');
  const isize = imageSize(`assets/ui/weapon-icons/${icons.image}`);
  for (const w of ['pistol', 'rifle', 'shotgun', 'laser']) {
    const v = icons.weapons[w];
    check(`weapon icons: ${w} profile, silhouette and ammo glyphs inside the atlas`, v && ['profile', 'silhouette', 'ammo', 'ammoEmpty'].every(k => inside(v[k], isize)));
  }
  for (const f of ['assets/ui/star-map-campaign.webp', 'assets/ui/orbital-breach.webp', 'inspiresoftwareintro.mp4', 'assets/fonts/Barlow-Medium.woff2', 'assets/fonts/BarlowCondensed-Bold.woff2', 'assets/fonts/OFL.txt'])
    check(`file present: ${f}`, exists(f));
}

// ----------------------------------------------------------------- story data
const sandbox = { console };
sandbox.window = sandbox; sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(file('story.js'), 'utf8'), sandbox, { filename: 'story.js' });
vm.runInContext(fs.readFileSync(file('station-layout.js'), 'utf8'), sandbox, { filename: 'station-layout.js' });
const STORY = sandbox.SpaceStory;
const LAYOUT = sandbox.SpaceStation;
{
  const lineIds = new Set(Object.keys(STORY.LINES));
  const missing = [];
  const needLine = (id, where) => { if (!lineIds.has(id)) missing.push(`${where}:${id}`); };
  for (const [id, l] of Object.entries(STORY.LINES)) if (!STORY.SPEAKERS[l.speaker]) missing.push(`speaker ${l.speaker} (${id})`);
  for (const [id, sc] of Object.entries(STORY.SCENES)) {
    sc.frames.forEach((f, i) => { f.lines.forEach(l => needLine(l, `scene ${id}`)); if (!exists(f.art) && !(f.fallback && exists(f.fallback))) missing.push(`scene ${id} frame ${i} art`); });
    (sc.essential || []).forEach(l => needLine(l, `scene ${id} essential`));
  }
  const sfxIds = new Set(Object.keys(STORY.SFX));
  const clipNames = new Set([...fs.readFileSync(file('combat-audio.js'), 'utf8').matchAll(/^\s{4}(\w+): \['[\w-]+\.mp3'/gm)].map(m => m[1]));
  for (const [id, s] of Object.entries(STORY.SFX)) if (s.clip && !clipNames.has(s.clip)) missing.push(`sfx ${id} clip ${s.clip}`);
  const refSfx = (list, where) => (list || []).forEach(item => { const id = Array.isArray(item) ? item[0] : item; if (!sfxIds.has(id)) missing.push(`${where} sfx ${id}`); });
  STORY.DOOR_SFX.forEach(([id]) => sfxIds.has(id) || missing.push('door sfx ' + id));
  for (const [stage, d] of Object.entries(STORY.STAGES)) {
    const anchors = new Set(Object.keys(d.anchors));
    if (d.start?.scene && !STORY.SCENES[d.start.scene]) missing.push(`${stage} start scene`);
    for (const step of d.steps) {
      for (const a of step.anchors || (step.anchor ? [step.anchor] : [])) if (!anchors.has(a)) missing.push(`${stage} step ${step.id} anchor ${a}`);
      for (const l of [...(step.done?.lines || []), ...(step.progress?.lines || []), ...(step.cues || []).flatMap(c => c.lines)]) needLine(l, `${stage} ${step.id}`);
      if (step.exitScene && !STORY.SCENES[step.exitScene]) missing.push(`${stage} exit scene ${step.exitScene}`);
      refSfx(step.done?.sfx, `${stage} ${step.id}`);
    }
    for (const t of d.triggers) [...t.lines, ...(t.then || [])].forEach(l => needLine(l, `${stage} trigger ${t.id}`));
    for (const [id, a] of Object.entries(d.anchors)) if (a.after) needLine(a.after, `${stage} anchor ${id} after`);
    for (const door of d.doors || []) for (const u of door.until) if (!anchors.has(u)) missing.push(`${stage} door ${door.id} until ${u}`);
    check(`story ${stage}: has a reach step last and at least one checkpoint`, d.steps.at(-1).type === 'reach' && d.steps.some(s => s.checkpoint));
  }
  check('story: every referenced line, speaker, scene, art, anchor and cue exists', !missing.length, missing.slice(0, 12).join('; '));
  for (const [stage, f] of Object.entries(STORY.FILMS)) {
    const ok = exists(f.src);
    check(`film ${stage}: ${f.src} present, ≤ 10 MB, faststart (moov before mdat)`, ok && (() => {
      const b = fs.readFileSync(file(f.src));
      if (b.length > 10e6) return false;
      let i = 0, order = [];
      while (i + 8 <= b.length && order.length < 12) { let size = b.readUInt32BE(i); const t = b.toString('ascii', i + 4, i + 8); if (size === 1) size = Number(b.readBigUInt64BE(i + 8)); order.push(t); if (size < 8) break; i += size; }
      return order.indexOf('moov') >= 0 && order.indexOf('moov') < order.indexOf('mdat');
    })());
  }
}

// --------------------------------------------- layouts and anchors over seeds
{
  const src = fs.readFileSync(file('index.js'), 'utf8');
  // The environment configuration as the game defines it (a plain literal).
  const envSrc = src.slice(src.indexOf('  const ENV_ART = {'), src.indexOf('  for (const art of Object.values(ENV_ART))'));
  const movSrc = src.slice(src.indexOf('  const MOVEMENT = {'), src.indexOf('};', src.indexOf('  const MOVEMENT = {')) + 2);
  const cfg = vm.runInNewContext(`${envSrc}\n${movSrc}\nfor (const art of Object.values(ENV_ART)) art.coverAspect = Object.fromEntries(Object.entries(art.cover).map(([t, c]) => [t, +(c.box[2] / (c.box[3] - c.surface)).toFixed(3)]));\n({ ENV_ART, MOVEMENT })`);
  const stageEnv = Object.fromEntries([...src.matchAll(/\{ id: '(\w+)', name: '[^']+',(?: env: '([\w-]+)',)?/g)].map(m => [m[1], m[2] || null]));
  check('index.js: four stages read for the seed sweep', Object.keys(stageEnv).join() === 'station,jungle,cyber,desert', Object.keys(stageEnv).join());
  const DECK_Y = [528, 388, 248];
  const base = { worldWidth: 5000, worldHeight: 560, deckY: DECK_Y, movement: cfg.MOVEMENT, body: { width: 32, height: 32 } };
  const n = process.argv.includes('--seeds') ? Number(process.argv[process.argv.indexOf('--seeds') + 1]) : 3;
  const rng = LAYOUT.mulberry32(20241128);
  const seeds = [0, 1, 2, 7, 2024, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, ...Array.from({ length: n }, () => Math.floor(rng() * 2 ** 32))];
  for (const [stage, env] of Object.entries(stageEnv)) {
    const data = STORY.STAGES[stage];
    const phases = data.steps.filter(s => s.type !== 'reach').map(s => s.anchors || [s.anchor]).filter((l, i, all) => all.findIndex(o => o.join() === l.join()) === i);
    const bad = [], fallbacks = [], same = [];
    for (const seed of seeds) {
      try {
        const layout = LAYOUT.build({ ...base, seed, stage, coverAspect: env ? cfg.ENV_ART[env].coverAspect : null });
        const plan = LAYOUT.placeStory(layout, base, { anchors: data.anchors, doors: data.doors, phases });
        const anchorsOk = Object.keys(data.anchors).every(id => { const a = plan.anchors[id]; return a && a.x >= 0 && a.x + 32 <= 5000 && DECK_Y.includes(a.y); });
        const doorsOk = (data.doors || []).every(d => plan.doors.some(p => p.id === d.id));
        const solidsOk = layout.solids.every(s => [s.x, s.y, s.width, s.height].every(Number.isFinite) && s.width > 0 && s.height > 0);
        if (!layout.report?.ok || !plan.ok || !anchorsOk || !doorsOk || !solidsOk || !layout.goal) bad.push(`${seed}:${[!layout.report?.ok && 'route', !plan.ok && 'plan', !anchorsOk && 'anchors', !doorsOk && 'doors', !solidsOk && 'solids'].filter(Boolean)}`);
        if (Object.values(plan.anchors).some(a => a.fallback)) fallbacks.push(seed);
        // Determinism: the same seed builds the same level.
        if (seed === 2024) { const again = LAYOUT.build({ ...base, seed, stage, coverAspect: env ? cfg.ENV_ART[env].coverAspect : null }); if (JSON.stringify(again.solids) !== JSON.stringify(layout.solids)) same.push(seed); }
      } catch (e) { bad.push(`${seed}: ${e.message}`); }
    }
    check(`layout ${stage}: ${seeds.length} seeds (incl. 0, 2^31−1, 2^31, 2^32−1) build a validated route with every story anchor and door`, !bad.length, bad.slice(0, 6).join('; '));
    check(`layout ${stage}: same seed, same level`, !same.length);
    if (fallbacks.length) console.log(`note: layout ${stage}: anchor fallback placement used for ${fallbacks.length}/${seeds.length} seeds`);
  }
}

console.log(`\nnode checks: ${pass} passed, ${fail} failed${fail ? '\n  ' + failures.join('\n  ') : ''}`);
process.exit(fail ? 1 : 0);
