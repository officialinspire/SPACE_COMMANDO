#!/usr/bin/env node
// The runtime asset inventory: every art, audio and film file Campaign,
// Quickplay and FIREFIGHT can load, resolved from the game's own data (no
// hand-kept list), grouped and ordered for the preload queue and the
// service worker. Source sheets (assets/characters, assets/environments/
// source, the PNG and MP4 originals at the root) and unused exports are not
// in it: only what the code references.
//
//   node tools/assets.mjs            print the inventory summary
//   node tools/assets.mjs --json     print runtime-assets.json as it would be written
//
// Groups, in preload order (preload.js):
//   shell     the page, its code, styles, fonts, data manifests, icons and the
//             title art: precached by the service worker on install
//   boot      the sprite atlases, weapon icons, Squad Leader, star map, combat
//             sound and the menu theme: wanted on the title and Star Map
//   station / jungle / cyber / desert
//             each stage's art, music, story stills, portraits and its
//             approach film: a stage starts once its group is in
//   arctic-base
//             a standalone FIREFIGHT map's art (firefight.js MAPS: rooms,
//             parallax, wisps, terrain and prop atlases, preview); it plays
//             on its host stage's group (the Station's enemies and music)
//   films     the films a stage plays later on (fetched last)
//   fallback  stand-ins used only when a primary file fails (the legacy
//             parallax, music and HTML-audio effects): never preloaded,
//             cached by the service worker if they are ever fetched
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const json = f => JSON.parse(read(f));
const exists = f => fs.existsSync(path.join(ROOT, f));
const size = f => fs.statSync(path.join(ROOT, f)).size;
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 12);
export const GROUPS = ['shell', 'boot', 'station', 'jungle', 'cyber', 'desert', 'arctic-base', 'films', 'fallback'];
const STAGE_IDS = ['station', 'jungle', 'cyber', 'desert'];

function data() {
  const sb = { console }; sb.window = sb; vm.createContext(sb);
  for (const f of ['story.js', 'missions.js', 'firefight.js']) vm.runInContext(read(f), sb, { filename: f });
  return { STORY: sb.SpaceStory, MISSIONS: sb.SpaceMissions, FIREFIGHT: sb.SpaceFirefight };
}

export function inventory() {
  const index = read('index.js'), audio = read('combat-audio.js'), html = read('index.html'), css = read('styles.css');
  const { STORY, FIREFIGHT } = data();
  const out = new Map();
  const add = (group, file) => {
    file = file.replace(/^\.\//, '');
    if (!file || /^https?:/.test(file)) return;
    if (!exists(file)) throw new Error(`runtime asset missing: ${file} (${group})`);
    // A file in more than one group keeps the earliest (it is fetched there).
    if (!out.has(file) || GROUPS.indexOf(group) < GROUPS.indexOf(out.get(file))) out.set(file, group);
  };

  // ---- shell: the page and everything it loads to run.
  add('shell', 'index.html');
  for (const m of html.matchAll(/(?:src|href)="([^"?#]+)(?:\?[^"]*)?"/g)) if (!/^https?:|^#/.test(m[1])) add('shell', m[1]);
  for (const m of css.matchAll(/url\("?([^")?]+)"?\)/g)) add(/\.woff2$/.test(m[1]) ? 'shell' : 'shell', m[1]);
  for (const f of ['assets/sprites/manifest.json', 'assets/environments/manifest.json', 'assets/sprites/expansion-enemies/manifest.json',
    'assets/sprites/squad-leader/manifest.json', 'assets/ui/weapon-icons/manifest.json']) add('shell', f);
  for (const f of ['manifest.webmanifest', 'runtime-assets.json']) if (exists(f)) add('shell', f);
  // (The emblem's SVG sources stay out: the page and the manifest use the PNGs.)
  if (exists('icons')) for (const f of fs.readdirSync(path.join(ROOT, 'icons'))) if (f.endsWith('.png')) add('shell', 'icons/' + f);

  // ---- boot: what the title and the Star Map use.
  const sprites = json('assets/sprites/manifest.json');
  for (const name of ['player', 'enemies', 'pickups']) add('boot', 'assets/sprites/' + sprites[name].image);
  const icons = json('assets/ui/weapon-icons/manifest.json');
  add('boot', 'assets/ui/weapon-icons/' + icons.image);
  add('boot', 'assets/sprites/squad-leader/' + json('assets/sprites/squad-leader/manifest.json').sheet);
  for (const m of index.matchAll(/'(assets\/ui\/[\w-]+\.webp)'/g)) add('boot', m[1]);
  add('boot', /new URL\('([\w-]+\.png)', document\.baseURI\)\);\n  const atlases/.exec(index)?.[1] || 'space-commando-sprite-sheet.png');
  add('boot', 'assets/audio/' + /'assets\/audio\/([\w.-]+\.mp3)'/.exec(audio)[1]);
  for (const m of audio.matchAll(/(\w+): \['([\w-]+\.mp3)', [\d.]+\]/g)) add('boot', 'assets/audio/field-sfx/' + m[2]);

  // ---- music: the table in index.js (primary sources by role; fallbacks apart).
  const tracks = {};
  const table = /const MUSIC_TRACKS = \{([\s\S]*?)\n  \};/.exec(index)[1];
  for (const m of table.matchAll(/(\w+): \{ src: '([^']+)'(?:[^}]*?fallback: '([^']+)')?/g)) tracks[m[1]] = { src: m[2], fallback: m[3] };
  add('boot', tracks.menu.src);
  for (const t of Object.values(tracks)) if (t.fallback) add('fallback', t.fallback);

  // ---- stages: art, music, stills, portraits, films.
  const env = json('assets/environments/manifest.json');
  const stageSets = JSON.parse(/const STAGE_SETS = (\{[^\n]*\});/.exec(index)[1].replace(/(\w+):/g, '"$1":').replace(/'/g, '"'));
  const stageEnv = Object.fromEntries([...index.matchAll(/\{ id: '(\w+)', name: '[^']+', (?:env: '([\w-]+)', )?music: '(\w+)'/g)].map(m => [m[1], { env: m[2] || null, music: m[3] }]));
  const expansion = json('assets/sprites/expansion-enemies/manifest.json').enemies;
  const stationLayers = [...index.matchAll(/\['(distant|middle|near)', [\d.]+\]/g)].map(m => m[1]).concat('terrain');
  const sceneArt = id => {
    const out = [];
    for (let s = STORY.SCENES[id]; s; s = s.next ? STORY.SCENES[s.next] : null) {
      for (const f of s.frames) { out.push(f.art); if (f.fallback) out.push(f.fallback); }
      if (s.music && tracks[s.music]) out.push(tracks[s.music].src);
      if (s.next === undefined) break;
    }
    return out;
  };
  const sceneLinesOf = id => { const ids = []; for (let s = STORY.SCENES[id]; s; s = s.next ? STORY.SCENES[s.next] : null) { ids.push(...s.frames.flatMap(f => f.lines)); if (s.staged) ids.push(...STORY.STAGED[s.staged].beats.filter(b => b.line).map(b => b.line)); if (!s.next) break; } return ids; };
  for (const id of STAGE_IDS) {
    const st = STORY.STAGES[id], meta = stageEnv[id];
    if (id === 'station') for (const n of stationLayers) add(id, `assets/station/${n}.webp`);
    if (meta.env) { const lv = env.levels[meta.env]; add(id, 'assets/environments/' + lv.background); add(id, 'assets/environments/' + lv.objects); }
    for (const set of stageSets[id] || []) add(id, 'assets/environments/' + env.sets[set].image);
    for (const type of STORY.ENEMIES[id] || []) if (expansion[type]) add(id, 'assets/sprites/expansion-enemies/' + expansion[type].sheet);
    add(id, tracks[meta.music].src);
    if (st.clearMusic && tracks[st.clearMusic]) add(id, tracks[st.clearMusic].src);
    if (st.endMusic && tracks[st.endMusic]) add(id, tracks[st.endMusic].src);
    // Scenes and the lines this stage can speak (for portraits).
    const scenes = [st.start?.scene, ...st.steps.flatMap(x => [x.done?.scene, x.exitScene, x.reveal?.scene])].filter(Boolean);
    const lines = [...(st.start?.lines || []), ...st.steps.flatMap(x => [...(x.done?.lines || []), ...(x.progress?.lines || []), ...(x.cues || []).flatMap(c => c.lines), ...(x.reveal?.after || [])]),
      ...st.triggers.flatMap(t => [...t.lines, ...(t.then || []), ...(t.stagedLines || [])]), ...Object.values(st.interactions || {}).flatMap(i => i.lines), ...scenes.flatMap(sceneLinesOf)];
    for (const sc of scenes) for (const f of sceneArt(sc)) add(id, f);
    for (const l of lines) { const sp = STORY.SPEAKERS[STORY.LINES[l]?.speaker]; if (sp?.portrait) add(id, `assets/story/portrait-${sp.portrait}.webp`); }
    if (STORY.FILMS[id]) add(id, STORY.FILMS[id].src);
    for (const x of st.steps) if (x.reveal?.film && STORY.FILMS[x.reveal.film]) add('films', STORY.FILMS[x.reveal.film].src);
  }
  // ---- standalone FIREFIGHT maps (firefight.js MAPS with their own art): each its own group.
  for (const map of Object.values(FIREFIGHT?.MAPS || {})) {
    if (!map.art?.env || !map.group) continue;
    const lv = env.levels[map.art.env];
    if (!lv) throw new Error(`map ${map.id}: no environment level ${map.art.env}`);
    for (const rel of [lv.background, lv.objects, lv.preview, lv.wisps?.image, ...Object.values(lv.parallax || {}), ...Object.values(lv.rooms || {})]) if (rel) add(map.group, 'assets/environments/' + rel);
    if (map.art.props) add(map.group, 'assets/environments/' + env.sets[map.art.props].image);
    if (map.preview) add(map.group, map.preview);
  }
  // Stage themes Quickplay and FIREFIGHT also use (all already in a stage group), and the
  // station's distant layer stand-in (the legacy parallax) and HTML-audio effects as fallbacks.
  add('fallback', 'space_station_parallax.png');
  for (const m of index.matchAll(/'([\w-]+\.mp3)'/g)) if (!/^Space|^Cyber|^Jungle|^Desert|^Desolate|^Iron|^Orbital/.test(m[1])) add('fallback', m[1]);

  const files = [...out].map(([file, group]) => ({ p: file, b: size(file), h: hash(file), g: group }));
  files.sort((a, b) => GROUPS.indexOf(a.g) - GROUPS.indexOf(b.g) || a.p.localeCompare(b.p));
  return files;
}

// The file written by tools/release.mjs (its own entry is listed but carries no hash).
export function manifest(build) {
  const files = inventory().map(f => (f.p === 'runtime-assets.json' ? { ...f, b: 0, h: '' } : f));
  return { build, groups: GROUPS, files };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const files = inventory();
  if (process.argv.includes('--json')) { console.log(JSON.stringify(manifest('dev'), null, 1)); process.exit(0); }
  for (const g of GROUPS) {
    const list = files.filter(f => f.g === g);
    console.log(`${g.padEnd(9)} ${String(list.length).padStart(3)} files ${(list.reduce((n, f) => n + f.b, 0) / 1048576).toFixed(1).padStart(6)} MB`);
  }
  console.log(`total     ${String(files.length).padStart(3)} files ${(files.reduce((n, f) => n + f.b, 0) / 1048576).toFixed(1).padStart(6)} MB`);
}
