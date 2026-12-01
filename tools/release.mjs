#!/usr/bin/env node
// Release procedure for the static site (GitHub Pages serves main as is).
//
//   node tools/release.mjs           bump the build ID, then stamp it everywhere
//   node tools/release.mjs --check   verify everything agrees (node-checks runs this)
//
// One build ID ties a release together:
//   - version.json        { build, files: { path: sha256-12 } } — the same-origin
//                         marker the splash's "Check for update" fetches
//   - index.html          <meta name="commando-build" content="…"> and a
//                         `?v=<build>` on the stylesheet and every script
//   - index.js            reads the meta and adds `?v=<build>` to the data
//                         manifests it fetches
//   - runtime-assets.json the runtime asset inventory (tools/assets.mjs) with
//                         each file's size and hash: the preload queue's list
//                         and what the service worker keeps across builds
//   - sw.js               `const BUILD = '…'`: a new build is a new worker and
//                         a new cache (the old one is kept until it activates)
// The check fails when a busted file changed without a release (its hash in
// version.json is stale), when the HTML and the marker disagree, or when a
// reference in index.html is missing its `?v=`. Build IDs are
// `YYYY.MM.DD.N`: a new day starts at 1, a second release that day is 2.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { manifest as assetManifest } from './assets.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// Files whose changes a release must carry (served with ?v=<build>).
export const BUSTED = ['styles.css', 'combat-audio.js', 'station-layout.js', 'missions.js', 'story.js', 'firefight.js', 'profiles.js', 'achievements.js', 'index.js',
  'assets/sprites/manifest.json', 'assets/environments/manifest.json', 'assets/sprites/expansion-enemies/manifest.json', 'assets/ui/weapon-icons/manifest.json',
  'assets/sprites/squad-leader/manifest.json', 'assets/sprites/equipment/manifest.json', 'assets/sprites/rare-weapons/manifest.json', 'preload.js', 'runtime-assets.json', 'manifest.webmanifest'];
const HTML_REFS = ['styles.css', 'preload.js', 'combat-audio.js', 'station-layout.js', 'missions.js', 'story.js', 'firefight.js', 'profiles.js', 'achievements.js', 'index.js'];

const read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const hash = f => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, f))).digest('hex').slice(0, 12);
const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export function compareBuild(a, b) {
  const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) { const d = (x[i] || 0) - (y[i] || 0); if (d) return Math.sign(d); }
  return 0;
}

export function check() {
  const problems = [];
  let marker = null;
  try { marker = JSON.parse(read('version.json')); } catch { problems.push('version.json missing or not JSON'); }
  const html = read('index.html');
  const meta = /<meta name="commando-build" content="([^"]+)">/.exec(html)?.[1];
  if (!meta) problems.push('index.html has no commando-build meta');
  if (marker && meta && marker.build !== meta) problems.push(`index.html build ${meta} ≠ version.json build ${marker.build}`);
  for (const ref of HTML_REFS) {
    const m = new RegExp(`(?:href|src)="${esc(ref)}(\\?v=([^"]*))?"`).exec(html);
    if (!m) problems.push(`index.html doesn't reference ${ref}`);
    else if (m[2] !== meta) problems.push(`index.html references ${ref} without ?v=${meta}`);
  }
  if (!/BUILD_QUERY/.test(read('index.js'))) problems.push('index.js no longer versions its manifest fetches');
  const swBuild = /const BUILD = '([^']*)';/.exec(read('sw.js'))?.[1];
  if (swBuild !== meta) problems.push(`sw.js build ${swBuild} ≠ ${meta}`);
  try {
    const want = JSON.stringify(assetManifest(meta));
    if (read('runtime-assets.json').trim() !== want) problems.push('runtime-assets.json is out of date (run node tools/release.mjs)');
  } catch (e) { problems.push('runtime assets: ' + e.message); }
  for (const f of BUSTED) if (marker && marker.files?.[f] !== hash(f)) problems.push(`${f} changed since build ${marker?.build} (run node tools/release.mjs)`);
  return { ok: !problems.length, problems, build: meta };
}

function release() {
  let prev = null;
  try { prev = JSON.parse(read('version.json')).build; } catch {}
  const d = new Date();
  const day = `${d.getUTCFullYear()}.${String(d.getUTCMonth() + 1).padStart(2, '0')}.${String(d.getUTCDate()).padStart(2, '0')}`;
  const n = prev && prev.startsWith(day + '.') ? Number(prev.split('.')[3]) + 1 : 1;
  const build = `${day}.${n}`;
  let html = read('index.html');
  if (/<meta name="commando-build" content="[^"]*">/.test(html)) html = html.replace(/<meta name="commando-build" content="[^"]*">/, `<meta name="commando-build" content="${build}">`);
  else html = html.replace('<meta charset="utf-8">', `<meta charset="utf-8">\n  <meta name="commando-build" content="${build}">`);
  for (const ref of HTML_REFS) html = html.replace(new RegExp(`((?:href|src)=")${esc(ref)}(\\?v=[^"]*)?"`), `$1${ref}?v=${build}"`);
  fs.writeFileSync(path.join(ROOT, 'index.html'), html);
  fs.writeFileSync(path.join(ROOT, 'sw.js'), read('sw.js').replace(/const BUILD = '[^']*';/, `const BUILD = '${build}';`));
  fs.writeFileSync(path.join(ROOT, 'runtime-assets.json'), JSON.stringify(assetManifest(build)));
  const files = Object.fromEntries(BUSTED.map(f => [f, hash(f)]));
  fs.writeFileSync(path.join(ROOT, 'version.json'), JSON.stringify({ build, files }, null, 2) + '\n');
  const result = check();
  console.log(`release ${prev || '(none)'} → ${build}: ${result.ok ? 'consistent' : result.problems.join('; ')}`);
  if (!result.ok) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.includes('--check')) {
    const r = check();
    console.log(r.ok ? `release check: build ${r.build} consistent` : `release check failed:\n  ${r.problems.join('\n  ')}`);
    process.exit(r.ok ? 0 : 1);
  } else release();
}
