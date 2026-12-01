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
import * as RELEASE from '../tools/release.mjs';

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
  // Level-art sets (tools/pack-art.py) and the Squad Leader sheet.
  for (const [id, set] of Object.entries(env.sets || {})) {
    const img = `assets/environments/${set.image}`;
    check(`art set: ${id} sheet exists`, exists(img), img);
    const size = imageSize(img);
    check(`art set: ${id} declared size matches the file`, size.join() === set.size.join(), `${size} vs ${set.size}`);
    const bad = Object.entries(set.sprites).filter(([, r]) => !inside(r, size)).map(([k]) => k);
    check(`art set: ${id} pieces inside the sheet`, !bad.length, bad.join());
  }
  check('art sets: industrial props and both strip sets are in the manifest', ['industrial-props', 'cyberpunk-city-strips', 'desert-temple-ruins-strips'].every(k => env.sets?.[k]));
  for (const src of ['assets/characters/squad-leader/source/squad-leader-16-pose.png', 'assets/environments/source/industrial-prop-atlas.png', 'assets/environments/cyberpunk-city/source/parallax-strips.png', 'assets/environments/desert-temple-ruins/source/parallax-strips.png'])
    check(`source art kept: ${src}`, exists(src));
  {
    const leader = json('assets/sprites/squad-leader/manifest.json');
    const img = `assets/sprites/squad-leader/${leader.sheet}`;
    const size = imageSize(img);
    const frames = Object.values(leader.clips).flat();
    check('squad leader: 16 poses, every frame inside the sheet with a duration', frames.length === 16 && frames.every(f => inside(f.rect, size) && f.ms > 0), `${frames.length} frames`);
    check('squad leader: every origin is on the frame\'s boot sole (y = frame height) and inside it', frames.every(f => f.origin[1] === f.rect[3] && f.origin[0] > 0 && f.origin[0] < f.rect[2]));
    check('squad leader: idle, alert, walk, gesture and crouch/brace clips', ['idle', 'alert', 'walk', 'hold', 'go', 'radio', 'beckon', 'ready', 'crouch', 'brace', 'rise'].every(k => leader.clips[k]?.length));
    const h = frames.map(f => f.rect[3] * leader.drawScale);
    check('squad leader: stands about Commando height (45–56 world units)', Math.max(...h) <= 56 && Math.max(...h) >= 45, h.map(Math.round).join());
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
vm.runInContext(fs.readFileSync(file('missions.js'), 'utf8'), sandbox, { filename: 'missions.js' });
vm.runInContext(fs.readFileSync(file('firefight.js'), 'utf8'), sandbox, { filename: 'firefight.js' });
const STORY = sandbox.SpaceStory;

// ------------------------------------------------- installable, offline-ready
{
  const pngSize = f => { const b = fs.readFileSync(file(f)); return b.toString('ascii', 1, 4) === 'PNG' ? [b.readUInt32BE(16), b.readUInt32BE(20)] : null; };
  const man = JSON.parse(fs.readFileSync(file('manifest.webmanifest'), 'utf8'));
  const rel = u => typeof u === 'string' && !u.startsWith('/') && !/^[a-z]+:/i.test(u);
  const iconsOk = ['any', 'maskable'].every(pp => [192, 512].every(sz => man.icons.some(ic => ic.purpose === pp && ic.sizes === `${sz}x${sz}` && rel(ic.src) && String(pngSize(ic.src)) === `${sz},${sz}`)));
  check('pwa: the manifest names the game, starts and is scoped at its own folder (relative URLs), and lists 192 and 512 icons, standard and maskable, at their real pixel sizes', man.name === 'SPACE COMMANDO' && rel(man.start_url) && rel(man.scope) && man.scope === './' && rel(man.id) && iconsOk && /^#/.test(man.theme_color), JSON.stringify({ start: man.start_url, scope: man.scope, icons: man.icons.map(i => i.src + ':' + pngSize(i.src)) }));
  const html = fs.readFileSync(file('index.html'), 'utf8');
  check('pwa: the page links the manifest, a favicon and the Apple touch icon, and registers sw.js with scope "./"', /<link rel="manifest" href="manifest\.webmanifest">/.test(html) && /rel="icon"[^>]*href="icons\/favicon-32\.png"/.test(html) && /rel="apple-touch-icon" href="icons\/apple-touch-icon\.png"/.test(html) && /register\('sw\.js', \{ scope: '\.\/' \}\)/.test(html) && String(pngSize('icons/apple-touch-icon.png')) === '180,180');
  const sw = fs.readFileSync(file('sw.js'), 'utf8').replace(/^\s*\/\/.*$/gm, '').replace(/\/\/ .*$/gm, '');
  check('pwa: the service worker is versioned by the build, resolves every URL against its own folder (no absolute paths), keeps saves out of its caches and only activates on request', /const BUILD = '\d{4}\.\d{2}\.\d{2}\.\d+';/.test(sw) && /new URL\('\.\/', self\.location\.href\)/.test(sw) && !/['"`]\/SPACE_COMMANDO/.test(sw) && !/localStorage/.test(sw) && /msg\.type === 'activate'\) self\.skipWaiting\(\)/.test(sw) && (sw.match(/skipWaiting\(/g) || []).length === 1);
  const list = JSON.parse(fs.readFileSync(file('runtime-assets.json'), 'utf8'));
  const bad = list.files.filter(f => /^assets\/characters\/|^assets\/environments\/source\/|\.svg$/.test(f.p) || !fs.existsSync(file(f.p)));
  const groups = new Set(list.files.map(f => f.g));
  const arctic = list.files.filter(f => f.g === 'arctic-base');
  check(`pwa: the Arctic Base FIREFIGHT map's runtime art (${arctic.length} files, ${Math.round(arctic.reduce((n, f) => n + f.b, 0) / 1024)} KB) is its own preload group: four rooms, three parallax layers, wisps, terrain and prop atlases, the preview; no source PNG`, arctic.length === 11 && arctic.every(f => /^assets\/environments\/arctic-base\/(rooms\/)?[\w-]+\.webp$/.test(f.p)) && arctic.reduce((n, f) => n + f.b, 0) < 1.2 * 1048576, arctic.map(f => f.p).join());
  check(`pwa: the runtime inventory (${list.files.length} files) lists only shipped runtime files (no source sheets), every one present, in the shell, boot, four stage, Arctic Base, films and fallback groups`, !bad.length && ['shell', 'boot', 'station', 'jungle', 'cyber', 'desert', 'arctic-base', 'films', 'fallback'].every(g => groups.has(g)) && list.files.every(f => f.p === 'runtime-assets.json' || (f.b > 0 && /^[0-9a-f]{12}$/.test(f.h))), JSON.stringify(bad.map(f => f.p)));
}

// ------------------------------------------------------- who knows the elves
// Before the reveal, only the Fleet Commander knows who they are, and says
// nothing; the Commando and squad describe what they see. So no human-side
// line, label, objective, hint or attack name says elf, elves or elven until
// the archive's record ('archive-program') and the Commander's naming
// ('uplink-lying', the Priestess's `namedAfter`). Her own lines may.
{
  const NAME = /\b(dark[- ]?)?(elf|elves|elven)\b/i;
  const allowed = new Set(['archive-program', 'uplink-lying', 'uplink-named']);
  const early = Object.entries(STORY.LINES).filter(([id, l]) => l.speaker !== 'priestess' && !allowed.has(id) && NAME.test(l.text)).map(([id]) => id);
  const labels = Object.entries(STORY.SPEAKERS).filter(([, sp]) => NAME.test(sp.label || '')).map(([id]) => id);
  const texts = Object.values(STORY.STAGES).flatMap(st => [...st.steps.map(x => x.text), ...Object.values(st.anchors).map(a => a.clearHint || ''), st.exitLocked || '', st.clear || '']).filter(t => NAME.test(t));
  const indexSrc = fs.readFileSync(file('index.js'), 'utf8');
  const attack = indexSrc.match(/const ATTACK_NAME = \{([\s\S]*?)\n    \};/)[1];
  const rosters = Object.values(sandbox.SpaceMissions).flatMap(m => Object.values(m.roster).map(r => r.label)).filter(l => NAME.test(l));
  check('story: nobody human names the elves before the reveal (lines, speaker labels, objectives, hints, attack and roster names)', !early.length && !labels.length && !texts.length && !NAME.test(attack.replace(/\/\/.*$/gm, '').replace(/'jungle-dark-elf'/g, '')) && !rosters.length, JSON.stringify({ early, labels, texts, rosters }));
  const pr = STORY.SPEAKERS.priestess;
  check('story: the Priestess is her title until the Commander names her people; the name comes with the archive reveal', pr.label === 'Priestess' && /Dark Elf/.test(pr.namedLabel) && pr.namedAfter === 'uplink-lying' && STORY.STAGES.desert.steps.some(st => (st.cues || []).some(c => c.lines.includes('uplink-lying'))), JSON.stringify(pr));
  // The reveal order holds: FLYZRDS, the host, then the human record beside the elven one.
  const arch = STORY.SCENES.archive.frames.flatMap(f => f.lines);
  check('story: the archive reveals in order (architect, host, human record)', arch.indexOf('archive-architect') < arch.indexOf('archive-operator') && arch.indexOf('archive-operator') < arch.indexOf('archive-program'), arch.join());
  // Every step's reveal names a real film and scene; its scene holds the boarding order as an essential line.
  const reveals = Object.values(STORY.STAGES).flatMap(st => st.steps.filter(x => x.reveal).map(x => x.reveal));
  check('story: each step reveal names a real film (its file shipped) and a still scene whose essential lines carry the instruction', reveals.length === 1 && reveals.every(r => STORY.FILMS[r.film] && fs.existsSync(file(STORY.FILMS[r.film].src)) && STORY.SCENES[r.scene] && STORY.SCENES[r.scene].frames.every(f => fs.existsSync(file(f.art))) && STORY.SCENES[r.scene].essential.length >= 2), JSON.stringify(reveals));
  // Every line any stage, scene or staging names exists, and every line is used somewhere.
  const used = new Set();
  for (const st of Object.values(STORY.STAGES)) {
    (st.start?.lines || []).forEach(id => used.add(id));
    for (const x of st.steps) { [...(x.done?.lines || []), ...(x.progress?.lines || []), ...(x.cues || []).flatMap(c => c.lines), ...(x.reveal?.after || [])].forEach(id => used.add(id)); }
    for (const t of st.triggers) [...t.lines, ...(t.then || []), ...(t.stagedLines || [])].forEach(id => used.add(id));
    for (const i of Object.values(st.interactions || {})) i.lines.forEach(id => used.add(id));
  }
  for (const sc of Object.values(STORY.SCENES)) sc.frames.flatMap(f => f.lines).forEach(id => used.add(id));
  for (const sg of Object.values(STORY.STAGED)) sg.beats.forEach(b => { if (b.line) used.add(b.line); (b.lines || []).forEach(id => used.add(id)); });
  const missing = [...used].filter(id => !STORY.LINES[id]), unused = Object.keys(STORY.LINES).filter(id => !used.has(id));
  check('story: every line named exists, and every line is used', !missing.length && !unused.length, JSON.stringify({ missing, unused }));
}
const LAYOUT = sandbox.SpaceStation;

// ------------------------------------------------------------------ audio data
{
  const audioSrc = fs.readFileSync(file('combat-audio.js'), 'utf8');
  const indexSrc = fs.readFileSync(file('index.js'), 'utf8');
  const recipes = new Set([...audioSrc.matchAll(/^    (\w+)\(ctx, out, t/gm)].map(m => m[1]));
  const badSynth = Object.entries(STORY.SFX).filter(([, s]) => s.synth && !recipes.has(s.synth)).map(([id, s]) => `${id}:${s.synth}`);
  check('audio: every story cue\'s synth names a recipe in combat-audio.js', !badSynth.length, badSynth.join());
  const channels = new Set(['radio', 'present', 'recording']);
  const badCh = Object.entries(STORY.SPEAKERS).filter(([, sp]) => !channels.has(sp.channel)).map(([id]) => id);
  check('audio: every speaker declares its channel (radio, present or recording)', !badCh.length, badCh.join());
  check('audio: radio speakers are on the radio channel, and only they', Object.values(STORY.SPEAKERS).every(sp => Boolean(sp.radio) === (sp.channel === 'radio')));
  check('audio: the comms and playback cues exist', ['radio-in', 'radio-out', 'comms-switch', 'playback-start', 'playback-stop'].every(id => STORY.SFX[id]));
  const fx = [...audioSrc.matchAll(/(\w+): \[[\d.]+, '(foley|self|pickup)'/g)].map(m => m[1]);
  check('audio: foley cues for both jumps, the suit hit, interaction, pickups and the grenade throw', ['jumpGround', 'jumpAir', 'suitHit', 'interact', 'pickupAmmo', 'pickupGold', 'pickupHealth', 'grenadeThrow'].every(n => fx.includes(n)), fx.join());
  check('audio: the legacy jump clip is retired (no reference left in index.js)', !/player_jump\.mp3|jumpSfx/.test(indexSrc));
  const credits = fs.readFileSync(file('CREDITS.md'), 'utf8');
  const clipFiles = [...audioSrc.matchAll(/\['([\w-]+\.mp3)', [\d.]+\]/g)].map(m => m[1]);
  check('audio: every field clip combat-audio.js loads exists and is credited', clipFiles.length > 10 && clipFiles.every(f => exists('assets/audio/field-sfx/' + f) && credits.includes(f)), clipFiles.filter(f => !credits.includes(f)).join());
}

// ------------------------------------------------------------------ room decor
{
  const env = json('assets/environments/manifest.json');
  const indexSrc = fs.readFileSync(file('index.js'), 'utf8');
  const alias = Object.fromEntries([...indexSrc.match(/const SET_ALIAS = \{([^}]*)\}/)[1].matchAll(/(\w+): '([\w-]+)'/g)].map(m => [m[1], m[2]]));
  const stageSets = JSON.parse(indexSrc.match(/const STAGE_SETS = (\{[^\n]*\});/)[1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"'));
  const stageEnv = { station: null, jungle: 'jungle-planet', cyber: 'cyberpunk-city', desert: 'desert-temple-ruins' };
  const LAYERS = new Set(['far', 'mid', 'near', 'back', 'lit', 'front', 'glow', 'trace', 'wet', 'cue']);
  for (const [id, mission] of Object.entries(sandbox.SpaceMissions)) {
    const problems = [], crowd = [];
    const lookup = name => {
      const [set, sprite] = name.split(':');
      if (set === 'kit') return stageEnv[id] && env.levels[stageEnv[id]]?.sprites[sprite];
      if (!alias[set] || !(stageSets[id] || []).includes(alias[set])) return null;   // a set this stage never loads
      return env.sets[alias[set]]?.sprites[sprite];
    };
    const ladders = mission.rooms.flatMap(r => (r.ladders || []).map(([x, top, bottom]) => [x - 4, top - 12, 40, bottom - top + 12]));
    const doors = mission.connectors.filter(c => c.kind === 'doorway' || c.kind === 'shortcut' || c.kind === 'tunnel').map(c => [c.at[0] - 8, c.at[1], 40, c.at[2] - c.at[1]]);
    const anchors = mission.rooms.flatMap(r => Object.values(r.anchors || {}).map(([x, y]) => [x - 8, y - 56, 48, 56]));
    const entries = mission.rooms.flatMap(r => (r.encounters || []).flatMap(e => e.entries.map(([x, y]) => [x - 20, y - 56, 72, 56])));
    const hit = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
    let pieces = 0;
    for (const room of mission.rooms) {
      const [x0, y0, x1, y1] = room.bounds;
      const cover = (room.solids || []).filter(r => ['crate', 'shield', 'barricade'].includes(r[0])).map(([, x, y, w, h]) => [x - 6, y - h - 6, w + 12, h + 6]);
      const supplies = (room.supplies || []).map(r => { const x = r[0] === 'ammo' ? r[2] : r[1]; const y = r[0] === 'ammo' ? r[3] : r[2]; return [x - 6, y - 26, 28, 26]; });
      for (const d of room.decor || []) {
        const [layer] = d;
        if (!LAYERS.has(layer)) { problems.push(`${room.id}: layer ${layer}`); continue; }
        if (layer === 'glow' || layer === 'trace' || layer === 'wet' || layer === 'cue') continue;
        const [, name, x, y, h, opts = {}] = d;
        const r = lookup(name);
        if (!r) { problems.push(`${room.id}: ${name} (not in a set this stage loads)`); continue; }
        pieces++;
        const w = opts.w ?? h * r[2] / r[3];
        const box = [x, opts.hang ? y : y - h, w, h];
        if (['back', 'lit', 'front'].includes(layer) && (x < x0 - 2 || x + w > x1 + 2)) problems.push(`${room.id}: ${name} at ${x} leaves the room`);
        if (layer === 'front') for (const [what, list] of [['ladder', ladders], ['door', doors], ['anchor', anchors], ['enemy entry', entries]]) if (list.some(b => hit(box, b))) problems.push(`${room.id}: front ${name} over a ${what}`);
        // A prop-scale piece standing on the room's floor stays clear of cover, pickups and entries, so it never
        // reads as either (tall architecture behind them is backdrop, not a prop).
        if ((layer === 'back' || layer === 'lit') && !opts.hang && Math.abs(y - room.floor) < 1 && h <= 80)
          for (const [what, list] of [['cover', cover], ['pickup', supplies], ['enemy entry', entries]]) if (list.some(b => hit(box, b))) crowd.push(`${room.id}: ${name} at ${x} on a ${what}`);
      }
    }
    check(`decor: ${id} names real sprites in sets it loads, inside their rooms, front pieces clear of doors, ladders, anchors and entries`, !problems.length, problems.join('; '));
    check(`decor: ${id} floor props keep clear of cover, pickups and enemy entries`, !crowd.length, crowd.join('; '));
    check(`decor: ${id} dresses every room with a few intentional groups (${pieces} pieces)`, mission.rooms.every(r => r.decor?.length) && pieces < mission.rooms.length * 12);
  }
}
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
        const doorsOk = (data.doors || []).filter(d => !d.authored).every(d => plan.doors.some(p => p.id === d.id));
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


// ------------------------------------------------ authored campaign missions
const quotaIds = new Set();
{
  const src = fs.readFileSync(file('index.js'), 'utf8');
  const movSrc = src.slice(src.indexOf('  const MOVEMENT = {'), src.indexOf('};', src.indexOf('  const MOVEMENT = {')) + 2);
  const MOVEMENT = vm.runInNewContext(`${movSrc}\nMOVEMENT`);
  const config = { worldWidth: 5000, worldHeight: 560, deckY: [528, 388, 248], movement: MOVEMENT, body: { width: 32, height: 32 } };
  // The stage allowlists and expansion minimum runs, as index.js defines them.
  const STAGE_ENEMIES = STORY.ENEMIES;
  const minRun = Object.fromEntries([...src.matchAll(/'([\w-]+)': \{[^\n]*?minRun: (\d+)/g)].map(m => [m[1], Number(m[2])]));
  // One registry: every stage has a list, expansion families are known to index.js, and the stage-exclusive families stay home.
  const expansionTypes = [...src.matchAll(/^    '([\w-]+)': \{ (?:guestWeight|kind)/gm)].map(m => m[1]);
  const homes = { 'jungle-dinosaur': ['jungle'], 'cybercity-police': ['cyber'], 'cybercity-thug': ['cyber'] };
  check('story.js: one enemy registry for all four stages; dinosaurs, police and thugs stay on their own stage', ['station', 'jungle', 'cyber', 'desert'].every(id => Array.isArray(STAGE_ENEMIES[id]) && STAGE_ENEMIES[id].length)
    && Object.values(STAGE_ENEMIES).flat().every(t => ['zombie', 'ghost', 'robot', 'alien'].includes(t) || expansionTypes.includes(t))
    && Object.entries(homes).every(([t, home]) => Object.entries(STAGE_ENEMIES).every(([id, list]) => !list.includes(t) || home.includes(id))), JSON.stringify({ STAGE_ENEMIES, expansionTypes }));
  check('index.js: expansion minimum runs read', minRun['jungle-dinosaur'] > 0, JSON.stringify(minRun));
  // The validator fails loudly: a required step onto a ledge near the full jump height, or an anchor in mid-air, throws in strict mode.
  {
    const rise = LAYOUT.jumpHeight(MOVEMENT);
    const tiny = (h, anchorY) => ({ id: 'probe', version: 1, world: { width: 1400 }, roster: {}, start: { x: 100, y: 528 }, exit: { x0: 760, x1: 900, y: 528 - h },
      rooms: [{ id: 'yard', bounds: [0, 0, 1400, 528], floor: 528, solids: [['block', 640, 528, 400, h]], anchors: { probe: [300, anchorY] } }], connectors: [] });
    const strict = (h, anchorY) => { try { const l = LAYOUT.buildAuthored(tiny(h, anchorY), config); LAYOUT.placeNamed(l, config, { anchors: { probe: {} }, doors: [], phases: [['probe']], steps: [], triggers: [] }, { validate: true, strict: true }); return 'ok'; } catch (e) { return e.message; } };
    const easy = strict(Math.round(rise * 0.6), 528), tight = strict(Math.round(rise - 6), 528), air = strict(Math.round(rise * 0.6), 300);
    check(`validator: a ${Math.round(rise * 0.6)}-high step passes; a ${Math.round(rise - 6)}-high one (full rise ${rise.toFixed(1)}) and a mid-air anchor fail loudly`, easy === 'ok' && /exit unreachable from start by safe moves/.test(tight) && /probe/.test(air), JSON.stringify({ easy, tight, air }));
  }
  for (const [stage, data] of Object.entries(STORY.STAGES)) {
    if (!data.mission) continue;
    const mission = sandbox.SpaceMissions[data.mission];
    check(`mission ${data.mission}: defined for stage ${stage}, versioned`, Boolean(mission) && Number.isInteger(mission.version));
    if (!mission) continue;
    const ids = mission.rooms.map(r => r.id);
    check(`mission ${data.mission}: room and connector ids are unique and resolve`, new Set(ids).size === ids.length && mission.connectors.every(c => ids.includes(c.from) && ids.includes(c.to)) && new Set(mission.connectors.map(c => c.id)).size === mission.connectors.length);
    const layout = LAYOUT.buildAuthored(mission, config, { validate: true });
    check(`mission ${data.mission}: validated route (start → exit, ladders, headroom, no softlocks, every room/anchor/entry reachable)`, layout.report.ok, layout.report.reasons.join('; '));
    const phases = data.steps.filter(s => s.type !== 'reach').map(s => s.anchors || [s.anchor]).filter((l, i, all) => all.findIndex(o => o.join() === l.join()) === i);
    // Route cues (a 'cue' lamp or a trace with state): name real connectors, steps and anchors; stay clear of
    // pickups and enemy entries (their tells), and never sit on, or run just above, a walkable surface (no false ledges).
    {
      const bad = [];
      const conns = new Set(mission.connectors.map(c => c.id)), steps = new Set(data.steps.map(st => st.id)), anchorIds = new Set(Object.keys(data.anchors));
      const supplies = mission.rooms.flatMap(r => (r.supplies || []).map(e => { const x = e[0] === 'ammo' ? e[2] : e[1]; const y = e[0] === 'ammo' ? e[3] : e[2]; return [x - 8, y - 30, 32, 30]; }));
      const entries = mission.rooms.flatMap(r => (r.encounters || []).flatMap(e => e.entries.map(([x, y]) => [x - 20, y - 56, 72, 56])));
      const hit = (a, b) => a[0] < b[0] + b[2] && a[0] + a[2] > b[0] && a[1] < b[1] + b[3] && a[1] + a[3] > b[1];
      // Standing band over each walkable surface: a cue there would read as part of the ledge or crowd its edge.
      const ledges = layout.surfaces.map(sf => [sf.x0, sf.y - 10, sf.x1 - sf.x0, 12]);
      let n = 0;
      for (const room of mission.rooms) for (const d of room.decor || []) {
        const opts = d[0] === 'cue' ? d[3] || {} : d[0] === 'trace' ? d[2] || {} : null;
        if (!opts || (d[0] === 'trace' && !(opts.open || opts.step || opts.lead || opts.powered))) continue;
        n++;
        if (opts.open && !conns.has(opts.open)) bad.push(`${room.id}: open ${opts.open}`);
        if (opts.step && !steps.has(opts.step)) bad.push(`${room.id}: step ${opts.step}`);
        for (const k of ['lead', 'powered']) if (opts[k] && !anchorIds.has(opts[k])) bad.push(`${room.id}: ${k} ${opts[k]}`);
        const boxes = d[0] === 'cue' ? [[d[1] - 8, d[2] - 6, 16, 12]]
          : d[1].slice(1).map(([x, y], i) => { const [px, py] = d[1][i]; return [Math.min(x, px) - 3, Math.min(y, py) - 3, Math.abs(x - px) + 6, Math.abs(y - py) + 6]; });
        // (A vertical run may pass behind a deck, as a riser does; only lamps and level runs could pass for a ledge.)
        for (const b of boxes) for (const [what, list] of [['pickup', supplies], ['enemy entry', entries], ['walkable surface', ledges]]) {
          if (what === 'walkable surface' && b[3] > b[2]) continue;
          const o = list.find(o => hit(b, o));
          if (o) bad.push(`${room.id}: ${d[0]} at ${b[0] | 0},${b[1] | 0} on a ${what} (${o.map(v => v | 0)})`);
        }
      }
      check(`mission ${data.mission}: ${n} route cues name real ways, steps and anchors, clear of pickups, enemy entries and ledges`, n >= 2 && !bad.length, bad.join('; '));
    }
    const plan = LAYOUT.placeNamed(layout, config, { anchors: data.anchors, doors: data.doors, phases, steps: data.steps, triggers: data.triggers }, { validate: true });
    check(`mission ${data.mission}: at every gate phase, each required anchor (and finally the exit) is reachable by safe moves from the start, every earlier and same-phase anchor and every reachable checkpoint mark; checkpoint spawns are safe`, !plan.validation.reasons.length, plan.validation.reasons.slice(0, 8).join('; '));
    check(`mission ${data.mission}: every story anchor placed by name, reachable in its phase`, plan.ok && plan.named && Object.keys(data.anchors).every(id => plan.anchors[id] && !plan.anchors[id].fallback), plan.checks.filter(c => !c.ok).map(c => c.id).join());
    check(`mission ${data.mission}: each door's solid fills its connector`, (data.doors || []).every(d => { const p = plan.doors.find(x => x.id === d.id); const c = mission.connectors.find(k => k.id === d.connector); return p && c && p.solid.x === c.at[0] && (p.solid.vis || p.solid).y === c.at[1] && p.solid.y <= c.at[1] && p.solid.y + p.solid.height === c.at[2]; }));
    for (const g of plan.gates) check(`mission ${data.mission}: ${g.door ? `door ${g.door} (${g.connector}) ${g.shortcut ? `shortcut: ${g.stepsOpen} steps open vs ${g.stepsShut} shut` : `gates ${g.beyond}`}` : `lock ${g.lock} seals the way on`}: closed blocks, open reaches`, g.blockedWhenShut && g.reachableWhenOpen, JSON.stringify(g.leaks || ''));
    // Double jump: with every landing an air jump could add (the probe tries
    // it at six timings on every jump and walk-off, as full route edges),
    // every story door and encounter seal still holds when shut, and the
    // ground-plus-air rise stays under one deck (so it never skips a ladder).
    {
      const airCfg = { ...config, movement: { ...MOVEMENT }, airJumpProbe: true };
      const airLayout = LAYOUT.buildAuthored(mission, airCfg, { validate: true });
      const airPlan = LAYOUT.placeNamed(airLayout, airCfg, { anchors: data.anchors, doors: data.doors, phases, steps: data.steps, triggers: data.triggers }, { validate: true });
      const leaks = airPlan.gates.filter(g => !g.blockedWhenShut).map(g => (g.door || g.lock) + ' ' + JSON.stringify(g.leaks || ''));
      let vy = -MOVEMENT.jumpSpeed, rise = 0; while ((vy += MOVEMENT.gravity) < 0) rise -= vy;
      let vy2 = -MOVEMENT.airJumpSpeed, rise2 = 0; while ((vy2 += MOVEMENT.gravity) < 0) rise2 -= vy2;
      check(`mission ${data.mission}: the double jump bypasses no door or seal (${airPlan.gates.length} gates rechecked with air-jump landings) and its best rise ${(rise + rise2).toFixed(0)} stays under a deck (140)`, MOVEMENT.airJumpSpeed > 0 && MOVEMENT.airJumpSpeed < MOVEMENT.jumpSpeed && !leaks.length && rise + rise2 < 140 - 8, leaks.join(', '));
    }
    // Enemy eligibility: every roster family is on the stage's allowlist;
    // each room's allowlist uses roster ids; each encounter draws only from
    // its room's list; `after` names a trigger.
    const allowed = STAGE_ENEMIES[stage] || [];
    const rosterOk = Object.values(mission.roster).every(r => allowed.includes(r.base));
    check(`mission ${data.mission}: roster families are all on the ${stage} allowlist (${allowed.join(', ')})`, rosterOk, JSON.stringify(mission.roster));
    const badSets = [];
    for (const room of mission.rooms) {
      if (room.enemies && !room.enemies.every(id => mission.roster[id])) badSets.push(`${room.id}: enemies`);
      for (const [i, set] of (room.encounters || []).entries()) {
        if (!Object.keys(set.roster).every(id => mission.roster[id] && (!room.enemies || room.enemies.includes(id)))) badSets.push(`${room.id}#${i}: roster`);
        // `after`: a trigger or a step's reveal (both one-shots in story.fired); `firstDelay` at most 6 s.
        if (set.after && !data.triggers.some(t => t.id === set.after) && !data.steps.some(st => st.reveal?.id === set.after)) badSets.push(`${room.id}#${i}: after`);
        if (set.firstDelay != null && !(set.firstDelay >= 0 && set.firstDelay <= 6000)) badSets.push(`${room.id}#${i}: firstDelay`);
        if (!set.steps.every(id => data.steps.some(st => st.id === id))) badSets.push(`${room.id}#${i}: steps`);
      }
    }
    check(`mission ${data.mission}: every encounter draws from its room's allowlist and names real steps and triggers`, !badSets.length, badSets.join('; '));
    // Kill quotas: opt-in, on required gates only (a room whose connectors
    // lock for the step, or whose clear an anchor or the exit waits on),
    // never on optional rooms or timed steps; a stable id; one per room and
    // step; a target between half and 85% of the budget on every difficulty
    // (so blocked lanes or a stray enemy can't strand it); and every locked
    // room of an untimed step carries one.
    const SCALE = { easy: 0.8, normal: 1, hard: 1.25 };
    const quotaBad = [];
    const gateRoom = (roomId, stepId) => mission.connectors.some(c => c.lock?.room === roomId && c.lock.steps.includes(stepId)) ||
      Object.values(data.anchors).some(a => a.clearOf === roomId) || mission.exit.clearOf === roomId;
    for (const room of mission.rooms) for (const [i, set] of (room.encounters || []).entries()) {
      if (!set.quota) continue;
      const q = set.quota, where = `${room.id}#${i}`;
      if (q.id !== `${data.mission}/${room.id}` && !String(q.id).startsWith(`${data.mission}/${room.id}`)) quotaBad.push(`${where}: id ${q.id}`);
      if (quotaIds.has(q.id + ':' + set.steps.join())) quotaBad.push(`${where}: duplicate id`); quotaIds.add(q.id + ':' + set.steps.join());
      if (room.optional) quotaBad.push(`${where}: optional room`);
      if (set.steps.some(id => data.steps.find(st => st.id === id)?.timer)) quotaBad.push(`${where}: timed step`);
      if (!set.steps.some(id => gateRoom(room.id, id))) quotaBad.push(`${where}: not a gate`);
      if ((room.encounters || []).filter(o => o.quota && o.steps.some(id => set.steps.includes(id))).length > 1) quotaBad.push(`${where}: two quotas for a step`);
      for (const [d, k] of Object.entries(SCALE)) {
        const budget = Math.round(set.budget * k), target = Math.max(1, Math.min(budget, Math.round(q.kills * k)));
        if (!Number.isInteger(q.kills) || target < 3 || target > budget * 0.85 || target < budget * 0.5) quotaBad.push(`${where}: ${d} target ${target} of ${budget}`);
      }
    }
    for (const c of mission.connectors) for (const stepId of c.lock?.steps || []) {
      if (data.steps.find(st => st.id === stepId)?.timer) continue;
      const room = mission.rooms.find(r => r.id === c.lock.room);
      if (!(room.encounters || []).some(set => set.quota && set.steps.includes(stepId))) quotaBad.push(`lock ${c.id}: ${room.id} has no quota for ${stepId}`);
    }
    check(`mission ${data.mission}: kill quotas sit on required gates only, with stable ids and achievable difficulty-scaled targets; every untimed locked room has one`, !quotaBad.length, quotaBad.join('; '));
    // Wide bodies (the dinosaurs) need a long enough run at some entry of every set they're in.
    const runs = [];
    for (const room of mission.rooms) for (const [i, set] of (room.encounters || []).entries()) for (const id of Object.keys(set.roster)) {
      const base = mission.roster[id].base;
      if (!minRun[base]) continue;
      const ok = set.entries.some(([x, y]) => layout.regions.some(r => Math.abs(r.y - y) < 0.6 && r.x0 <= x + 4 && r.x1 >= x + 64 && r.x1 - r.x0 >= minRun[base]));
      if (!ok) runs.push(`${room.id}#${i}`);
    }
    check(`mission ${data.mission}: wide enemies have a run of their minimum length at an entry of every set`, !runs.length, runs.join(', '));
    // Story wiring: trigger zones, checkpoint marks and pacing rooms exist.
    const zonesOk = data.triggers.filter(t => t.zone).every(t => layout.zones[t.zone] && (!t.untilZone || layout.zones[t.untilZone]));
    const marksOk = data.triggers.filter(t => t.checkpoint).every(t => layout.anchors[t.checkpoint]);
    const pacingOk = (mission.pacing || []).every(seg => (seg.from.room || []).every(id => ids.includes(id)) && (!seg.from.step || data.steps.some(st => st.id === seg.from.step)));
    check(`mission ${data.mission}: trigger zones, checkpoint marks and pacing segments resolve`, zonesOk && marksOk && pacingOk && (mission.pacing || []).length === 4);
    // Branches: each route alone reaches the rejoin room.
    const surfaces = LAYOUT.extractSurfaces(layout.solids);
    const graphWith = extra => LAYOUT.buildGraph({ ...config, worldWidth: layout.world.width, world: { width: layout.world.width, groundY: 528 }, _ladders: layout.ladders }, [...layout.solids, ...extra], layout.ladders, LAYOUT.extractSurfaces([...layout.solids, ...extra]), { x0: -Infinity, x1: Infinity });
    const doorSolid = id => { const c = mission.connectors.find(k => k.id === id); return { type: 'door', role: 'door', x: c.at[0], y: c.at[1], width: 16, height: c.at[2] - c.at[1] }; };
    const branches = [...(mission.branches || [])];
    if (branches.length > 1) branches.push({ id: 'none', closes: [...new Set(branches.flatMap(b => b.closes))], reach: branches[0].reach, rejoin: branches[0].rejoin, expect: false });
    for (const branch of branches) {
      const extra = branch.closes.map(doorSolid);
      const all = [...layout.solids, ...extra];
      const surf = LAYOUT.extractSurfaces(all);
      const { edges } = graphWith(extra);
      const at = (x, y) => surf.findIndex(s => Math.abs(s.y - y) < 1 && x >= s.x0 - 1 && x + 32 <= s.x1 + 1);
      const from = at(layout.start.x, layout.start.y), to = at(branch.reach[0], branch.reach[1]);
      const got = from >= 0 && to >= 0 && LAYOUT.reach(edges, from, false, true).has(to);
      if (branch.expect === false) check(`mission ${data.mission}: with both branch entrances shut (${branch.closes.join(', ')}), ${branch.rejoin} is unreachable`, !got);
      else check(`mission ${data.mission}: branch ${branch.id} alone (${branch.closes.join(', ')} shut) reaches ${branch.rejoin}`, got);
    }
    // Escape: an idealized run from the console to the exit (with the shortcut open) against the countdown.
    const escapeStep = data.steps.find(s => s.timer);
    if (escapeStep && mission.escapeFrom) {
      const { edges } = graphWith((data.doors || []).filter(d => !d.until.includes(mission.escapeFrom)).map(d => doorSolid(d.connector)));
      const surf = LAYOUT.extractSurfaces([...layout.solids, ...(data.doors || []).filter(d => !d.until.includes(mission.escapeFrom)).map(d => doorSolid(d.connector))]);
      const a = plan.anchors[mission.escapeFrom];
      const at = (x, y) => surf.findIndex(s => Math.abs(s.y - y) < 1 && x >= s.x0 - 1 && x <= s.x1 + 1);
      const path = LAYOUT.shortestPath(edges, at(a.x, a.y), at((layout.exit.x0 + layout.exit.x1) / 2, layout.exit.y));
      let x = a.x, ticks = 0;
      for (const e of path || []) { ticks += Math.abs(e.x - x) / MOVEMENT.runSpeed + (e.ticks || 0); x = e.x + (e.dir || 0) * 24; }
      ticks += Math.abs((layout.exit.x0 + layout.exit.x1) / 2 - x) / MOVEMENT.runSpeed;
      const secs = ticks / 60, limit = escapeStep.timer;
      console.log(`note: mission ${data.mission}: idealized escape ${secs.toFixed(1)} s of ${limit} s (${path ? path.length : '—'} moves)`);
      check(`mission ${data.mission}: escape route exists and an ideal run uses under half the countdown (touch margin)`, Boolean(path) && secs < limit / 2, `${secs.toFixed(1)} s`);
    }
  }
}


// ------------------------------------------------------------------ FIREFIGHT
{
  const FF = sandbox.SpaceFirefight;
  const src = fs.readFileSync(file('index.js'), 'utf8');
  const movSrc = src.slice(src.indexOf('  const MOVEMENT = {'), src.indexOf('};', src.indexOf('  const MOVEMENT = {')) + 2);
  const MOVEMENT = vm.runInNewContext(`${movSrc}\nMOVEMENT`);
  const config = { worldWidth: 5000, worldHeight: 560, deckY: [528, 388, 248], movement: MOVEMENT, body: { width: 32, height: 32 } };
  const stages = ['station', 'jungle', 'cyber', 'desert'];
  const weapons = ['pistol', 'rifle', 'shotgun', 'laser'];
  for (const stage of stages) {
    const allowed = STORY.ENEMIES[stage];
    const safe = FF.safeArena(stage);
    const safeLayout = LAYOUT.buildAuthored(safe, config, { validate: true });
    const safeReasons = FF.checkArena(safeLayout, safe, LAYOUT);
    check(`firefight ${stage}: the known-safe arena validates (route, ladders, headroom, no softlocks, two routes, a loop, a safe start, fair lanes, reachable recovery)`, !safeReasons.length, safeReasons.join('; '));
    // Representative and edge seeds: each builds a passing arena, mostly on the first try.
    const seeds = [0, 1, 2, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, ...Array.from({ length: 24 }, (_, i) => Math.imul(i + 11, 2654435761) >>> 0)];
    const bad = [], sigs = new Set();
    let firstTry = 0, ms = 0;
    for (const seed of seeds) {
      const t0 = Date.now();
      const r = FF.build(stage, seed, LAYOUT, config);
      ms += Date.now() - t0;
      const reasons = FF.checkArena(r.layout, r.mission, LAYOUT);
      if (reasons.length) bad.push(`${seed}: ${reasons[0]}`);
      if (r.attempt === 0) firstTry++;
      sigs.add(JSON.stringify(r.mission.rooms.map(rm => [rm.kind, rm.solids.length, rm.ladders.map(l => l[0])])) + r.mission.lanes.map(l => l.x).join());
    }
    check(`firefight ${stage}: ${seeds.length} seeds (incl. 0, 2^31−1, 2^31, 2^32−1) each give a passing arena (${firstTry} on the first try, ${Math.round(ms / seeds.length)} ms each)`, !bad.length, bad.slice(0, 4).join('; '));
    check(`firefight ${stage}: New Map varies the arena (${sigs.size} distinct of ${seeds.length})`, sigs.size >= seeds.length * 0.8);
    // Same seed: same geometry and the same scheduled roster per difficulty.
    const a = FF.build(stage, 424242, LAYOUT, config), b = FF.build(stage, 424242, LAYOUT, config);
    const geo = r => JSON.stringify([r.layout.solids, r.layout.ladders, r.mission.lanes, r.mission.start]);
    const same = geo(a) === geo(b) && ['easy', 'normal', 'hard'].every(d => JSON.stringify(FF.schedule(stage, 424242, d, allowed)) === JSON.stringify(FF.schedule(stage, 424242, d, allowed)));
    const differs = JSON.stringify(FF.schedule(stage, 424242, 'normal', allowed)) !== JSON.stringify(FF.schedule(stage, 424243, 'normal', allowed));
    check(`firefight ${stage}: the same seed reproduces the geometry and each difficulty's scheduled roster; another seed changes the order`, same && differs);
    // Roster scope: every scheduled opponent, at every difficulty, is on the stage's registry entry; five waves, the last the finale, escalating.
    const scoped = ['easy', 'normal', 'hard'].every(d => FF.schedule(stage, 7, d, allowed).every(w => w.list.every(t => allowed.includes(t))));
    const waves = FF.schedule(stage, 7, 'normal', allowed);
    const declared = FF.WAVES[stage].every(w => Object.keys(w.mix).every(t => allowed.includes(t)));
    check(`firefight ${stage}: five waves from the stage's registry only (${allowed.join(', ')}), escalating, the last marked final`, scoped && declared && waves.length === FF.WAVE_COUNT && waves.at(-1).final && waves.every((w, i) => !i || w.list.length >= waves[i - 1].list.length) && waves.at(-1).list.length > waves[0].list.length,
      waves.map(w => w.list.length).join('/'));
    const hard = FF.schedule(stage, 7, 'hard', allowed).reduce((n, w) => n + w.list.length, 0), easy = FF.schedule(stage, 7, 'easy', allowed).reduce((n, w) => n + w.list.length, 0);
    check(`firefight ${stage}: difficulty scales the waves (easy ${easy} < hard ${hard})`, easy < hard);
    const kit = FF.KITS[stage];
    check(`firefight ${stage}: a standalone kit of known weapons`, kit && kit.owned.every(w => weapons.includes(w)) && kit.owned.includes(kit.weapon) && kit.health === 100);
  }
  // Objective types: bases, flags, posts, terminals and extraction on routes the player can reach and come back from.
  const oseeds = [0, 1, 2, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, ...Array.from({ length: 17 }, (_, i) => Math.imul(i + 11, 2654435761) >>> 0)];
  for (const stage of stages) for (const type of ['ctf', 'infiltrate']) {
    const bad = [];
    let firstTry = 0, sameAsSurvival = 0;
    for (const seed of oseeds) {
      const r = FF.build(stage, seed, LAYOUT, config, type);
      const reasons = [...FF.checkArena(r.layout, r.mission, LAYOUT), ...FF.checkObjectives(type, r.objectives, r.layout, r.mission, LAYOUT)];
      if (reasons.length) bad.push(`${seed}: ${reasons[0]}`);
      if (r.attempt === 0) firstTry++;
      const o = r.objectives;
      if (type === 'ctf' && (o.enemyBase.y !== r.mission.start.y || Math.abs(o.enemyBase.x - o.playerBase.x) < FF.PLACE.minBaseDistance || o.posts.length < 2)) bad.push(`${seed}: base or posts`);
      if (type === 'infiltrate' && (o.targets.length !== 3 || o.targets.some((t, i) => i && Math.abs(t.x - o.targets[i - 1].x) < FF.PLACE.minTargetSpacing) || !o.extract)) bad.push(`${seed}: targets or extraction`);
      // The arena itself is the one Survival gets for the seed (objectives are laid over it).
      if (r.attempt === 0 && JSON.stringify(r.layout.solids) === JSON.stringify(FF.build(stage, seed, LAYOUT, config).layout.solids)) sameAsSurvival++;
    }
    check(`firefight ${stage} ${type}: ${oseeds.length} seeds each place their objectives on reachable routes, both ways (${firstTry} on the first try; same arena as Survival on ${sameAsSurvival})`, !bad.length && sameAsSurvival === firstTry, bad.slice(0, 3).join('; '));
    const safe = FF.safeArena(stage);
    const safeLayout = LAYOUT.buildAuthored(safe, config, { validate: true });
    const placed = FF.placeObjectives(type, safe, safeLayout, LAYOUT);
    check(`firefight ${stage} ${type}: the known-safe arena places its objectives`, placed.ok, placed.reasons.join('; '));
    const floor = FF.floorObjectives(type, safe, safeLayout);
    const floorReasons = FF.checkObjectives(type, floor, safeLayout, safe, LAYOUT);
    check(`firefight ${stage} ${type}: the floor fallback placement (the last resort) validates on the safe arena`, !floorReasons.length, floorReasons.join('; '));
  }
  // Unreachable placements are rejected: a point in mid-air, or on a surface cut off from the start.
  {
    const r = FF.build('station', 5, LAYOUT, config, 'ctf');
    const air = { ...r.objectives, enemyBase: { x: r.objectives.enemyBase.x, y: 120, region: null } };
    const ra = FF.checkObjectives('ctf', air, r.layout, r.mission, LAYOUT);
    const ri = FF.build('desert', 5, LAYOUT, config, 'infiltrate');
    const cut = { ...ri.objectives, targets: ri.objectives.targets.map((t, i) => (i === 1 ? { ...t, y: t.y - 37 } : t)) };
    const rc = FF.checkObjectives('infiltrate', cut, ri.layout, ri.mission, LAYOUT);
    check('firefight objectives: a base in mid-air and a terminal off any surface are reported unreachable', ra.some(x => /hostile base .* not reachable/.test(x)) && rc.some(x => /target 2 .* not reachable/.test(x)), [...ra, ...rc].join('; '));
    // Every placement failing (no route from the start): the generated seeds are given up and the safe arena's floor placement is used, which validates.
    const blind = { ...LAYOUT, reach: (edges, from) => new Set([from]) };
    const fb = FF.build('jungle', 77, blind, config, 'infiltrate');
    const fbReasons = FF.checkObjectives('infiltrate', fb.objectives, fb.layout, fb.mission, LAYOUT);
    const fc = FF.build('cyber', 77, blind, config, 'ctf');
    const fcReasons = FF.checkObjectives('ctf', fc.objectives, fc.layout, fc.mission, LAYOUT);
    check('firefight objectives: when no placement can be reached, the build falls back to the known-safe arena with the floor placement, which validates', fb.fallback && fb.placementFallback && fb.objectives.floor && !fbReasons.length && fc.fallback && fc.placementFallback && !fcReasons.length, [...fbReasons, ...fcReasons].join('; '));
    // Same seed and type: the same objectives.
    check('firefight objectives: the same seed and type give the same objectives', JSON.stringify(FF.build('cyber', 4242, LAYOUT, config, 'infiltrate').objectives) === JSON.stringify(FF.build('cyber', 4242, LAYOUT, config, 'infiltrate').objectives));
    // Rosters for the objective types: only the destination's registry families, deterministic by seed.
    const rosterOk = stages.every(st => FF.roster(st, 9, 'normal', STORY.ENEMIES[st]).every(t => STORY.ENEMIES[st].includes(t))) && JSON.stringify(FF.roster('desert', 9, 'hard', STORY.ENEMIES.desert)) === JSON.stringify(FF.roster('desert', 9, 'hard', STORY.ENEMIES.desert));
    check('firefight objectives: defenders, raiders, guards and hunters come only from the destination\'s registry families, in a seeded order', rosterOk);
  }
  // ---- The FIREFIGHT map registry and Arctic Base.
  {
    const ids = FF.MAP_IDS;
    check('firefight maps: the registry lists the four campaign destinations under their stage ids (open on a campaign clear) and Arctic Base as a standalone map', ['station', 'jungle', 'cyber', 'desert'].every(id => FF.MAPS[id]?.campaign === id && ids.includes(id)) && FF.MAPS['arctic-base']?.standalone && ids.at(-1) === 'arctic-base', ids.join());
    const A = FF.MAPS['arctic-base'];
    const declared = ['name', 'preview', 'rooms', 'seedVariation', 'art', 'audio', 'kit', 'enemies'].every(k => A[k]);
    const known = A.enemies.every(t => STORY.ENEMIES[A.host].includes(t)) && FF.WAVES['arctic-base'].every(w => Object.keys(w.mix).every(t => A.enemies.includes(t)));
    check('Arctic Base: its entry declares a preview, rooms, seed variation, art, audio, kit and an enemy pool of existing ids its host (the Station) fields; its waves draw only from that pool', declared && known && exists(A.preview) && A.kit.owned.every(w => weapons.includes(w)), JSON.stringify({ declared, known }));
    const roomOrder = ['tundra-approach', 'cargo-intake', 'generator-hall', 'radar-control'];
    const aseeds = [0, 1, 2, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff, ...Array.from({ length: 21 }, (_, i) => Math.imul(i + 11, 2654435761) >>> 0)];
    for (const type of ['survival', 'ctf', 'infiltrate']) {
      const bad = [], sigs = new Set();
      let first = 0, identity = true;
      for (const seed of aseeds) {
        const r = FF.build('arctic-base', seed, LAYOUT, config, type);
        const reasons = [...FF.checkArena(r.layout, r.mission, LAYOUT), ...FF.checkObjectives(type, r.objectives, r.layout, r.mission, LAYOUT)];
        if (reasons.length) bad.push(`${seed}: ${reasons[0]}`);
        if (r.attempt === 0) first++;
        if (r.mission.rooms.map(x => x.id).join() !== roomOrder.join() || r.mission.world.width !== 4000) identity = false;
        sigs.add(JSON.stringify([r.mission.rooms.map(x => x.solids.length), r.mission.lanes.map(l => l.x), r.objectives && JSON.stringify(r.objectives).length]));
      }
      check(`Arctic Base ${type}: ${aseeds.length} seeds each validate (movement, headroom, two routes, a loop, a safe start, fair lanes, reachable recovery and objectives), ${first} on the first try; the rooms keep their identity and order while cover, lanes and sockets vary (${sigs.size} variants)`, !bad.length && identity && sigs.size >= aseeds.length * 0.6, bad.slice(0, 3).join('; '));
      const safe = A.safe(type), safeLayout = LAYOUT.buildAuthored(safe, config, { validate: true });
      const sr = [...FF.checkArena(safeLayout, safe, LAYOUT), ...FF.placeObjectives(type, safe, safeLayout, LAYOUT).reasons];
      check(`Arctic Base ${type}: the authored fallback layout validates`, !sr.length && safe.safe, sr.join('; '));
    }
    // The route design, on the authored layout.
    const m = A.safe('survival'), L = LAYOUT.buildAuthored(m, config, { validate: true });
    const lintel = L.solids.find(o => o.type === 'wall' && o.x === 1000);
    const floorUnder = LAYOUT.surfaceUnder(L.graph.surfaces, 990, 32, 528);
    const doors = L.solids.filter(o => /door|gate/.test(o.type || '') || o.role === 'door');
    check('Arctic Base cargo door: a choke point (the floor runs under its lintel with ≥ 80 of headroom, one walkable floor through it); its blast-door leaf stays open, so there is no moving door at all', lintel && 528 - (lintel.y + lintel.height) >= 80 && floorUnder && floorUnder.x0 <= 900 && floorUnder.x1 >= 1100 && !doors.length, JSON.stringify({ lintel, floor: floorUnder && [floorUnder.x0, floorUnder.x1], doors: doors.length }));
    const joins = L.ladders.filter(l => Math.abs(l.bottom - 528) < 1).length;
    const ledge = LAYOUT.surfaceUnder(L.graph.surfaces, 790, 32, 388), gallery = LAYOUT.surfaceUnder(L.graph.surfaces, 1300, 32, 388);
    check('Arctic Base routes: the upper route (tundra ledge, the cargo gallery over the door, the generator catwalk, the radar deck) meets the floor at ≥ 5 ladders; the exterior snowfield has fence cover and no upper deck over most of it', joins >= 5 && ledge && gallery && ledge.id === gallery.id && !L.graph.surfaces.some(su => su.y < 500 && su.x1 > 100 && su.x0 < 700) && m.rooms[0].solids.some(sd => sd[0] === 'barricade'), JSON.stringify({ joins }));
    const sv = FF.build('arctic-base', 7, LAYOUT, config, 'survival').mission;
    const ext = sv.lanes.filter(l => l.room === 'tundra-approach'), gal = sv.lanes.filter(l => l.y < 528);
    check('Arctic Base Survival: starts at the cargo intake\'s resupply station (its recovery point), with exterior lanes on the snowfield and gallery lanes on the upper routes, all ≥ 420 from the start', sv.start.x > 1000 && sv.start.x < 2000 && Math.abs(sv.recovery[0][0] - 1520) < 1 && ext.length >= 2 && gal.length >= 2 && sv.lanes.every(l => Math.abs(l.x - (sv.start.x + 16)) >= 420), JSON.stringify({ start: sv.start, ext: ext.length, gal: gal.length }));
    const ct = FF.build('arctic-base', 7, LAYOUT, config, 'ctf').objectives;
    check('Arctic Base CTF: bases at opposite ends (yours on the tundra, theirs by the radar room\'s far end), ≥ 3000 apart, reachable both ways', ct.playerBase.x < 300 && ct.enemyBase.x > 3700 && ct.enemyBase.x - ct.playerBase.x >= 3000, JSON.stringify([ct.playerBase, ct.enemyBase]));
    const inf = FF.build('arctic-base', 7, LAYOUT, config, 'infiltrate').objectives;
    const inRoom = (p, x0, x1) => p.x >= x0 && p.x < x1;
    check('Arctic Base Infiltrate: one guarded terminal in each of the cargo intake, the generator hall and radar control, in that order, then extraction at the airlock', inRoom(inf.targets[0], 1000, 2000) && inRoom(inf.targets[1], 2000, 3000) && inRoom(inf.targets[2], 3000, 4000) && inf.targets.every(t => t.posts.length >= 1) && inf.extract.x > 3800, JSON.stringify(inf.targets.map(t => [t.x, t.y])));
    // The legacy arenas are unchanged by the registry (the same geometry for the same seed).
    const leg = FF.build('jungle', 4242, LAYOUT, config), leg2 = FF.build('jungle', 4242, LAYOUT, config, 'survival');
    check('firefight maps: a campaign destination builds the same arena through the registry as before', JSON.stringify(leg.layout.solids) === JSON.stringify(leg2.layout.solids) && !leg.mission.map);
  }
  // Bounded retry: with every generated arena failing, the build gives up after its attempts and returns the destination's safe arena.
  let calls = 0;
  const flaky = { ...LAYOUT, buildAuthored: (m, c, o) => { calls++; if (!m.safe) throw new Error('probe'); return LAYOUT.buildAuthored(m, c, o); } };
  const fb = FF.build('cyber', 99, flaky, config);
  check('firefight: generation retries a bounded number of times, then uses the known-safe arena', fb.fallback && fb.mission.safe && fb.attempt === 6 && calls === 7 && fb.tried.length === 6);
}

// ------------------------------------------------ release marker
{
  // tools/release.mjs: version.json, the HTML's build meta and every ?v= agree, and no busted file changed since the build.
  const r = RELEASE.check();
  check(`release: version.json, index.html's commando-build meta and every ?v= agree on build ${r.build}, and no busted JS/CSS/manifest changed since it`, r.ok, r.problems.join('; '));
  check('release: build IDs compare numerically by segment', RELEASE.compareBuild('2026.11.30.2', '2026.11.30.10') < 0 && RELEASE.compareBuild('2026.12.01.1', '2026.11.30.9') > 0 && RELEASE.compareBuild('2026.11.30.1', '2026.11.30.1') === 0);
  // Subpath-safe: every busted reference is relative (no leading slash, no origin).
  const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
  check('release: the stylesheet, scripts and marker are referenced by relative URLs (subpath safe)', !/(?:href|src)="\/(?!\/)[^"]*\?v=/.test(html) && /new URL\('version.json', document.baseURI\)/.test(html));
}

console.log(`\nnode checks: ${pass} passed, ${fail} failed${fail ? '\n  ' + failures.join('\n  ') : ''}`);
process.exit(fail ? 1 : 0);
