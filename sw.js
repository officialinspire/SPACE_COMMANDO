// SPACE COMMANDO service worker: offline play once the game has downloaded.
//
// Scope: the folder this file is served from (/SPACE_COMMANDO/ on GitHub
// Pages); every URL here is relative to it. One cache per build
// (`space-commando-<build>`, the build stamped by tools/release.mjs):
//   install   fetches the build's runtime-assets.json, precaches the shell
//             fresh from the network (refusing a page that isn't this build,
//             as a CDN still propagating may hand out), and carries over every
//             runtime file whose hash is unchanged from an earlier build's
//             cache, so an update never re-downloads the music and films
//   waiting   a new build waits while the old one runs: it activates only when
//             the page asks (Check for update → Update now, on the title) or
//             once every window of the old build has closed, never mid-play
//   activate  deletes the older builds' caches (saves live in localStorage,
//             never in a cache, so they are untouched) and takes control
//   fetch     same-origin GETs in scope: navigations get the cached page
//             (offline relaunch), everything else is cache-first with the
//             query ignored (it only busts caches between builds, and each
//             build has its own cache); a miss goes to the network and is
//             kept. Byte ranges (audio and video elements) are answered from
//             the cached file; an uncached file asked for by range is fetched
//             whole in the background for next time. version.json and this
//             file always go to the network.
const BUILD = '2026.12.01.34';
const PREFIX = 'space-commando-';
const CACHE = PREFIX + BUILD;
const SCOPE = new URL('./', self.location.href).href;
const SCOPE_PATH = new URL(SCOPE).pathname;

// The cache key for a URL: no query or hash; the folder itself is index.html.
function keyOf(input) {
  const url = new URL(input, SCOPE);
  url.search = '';
  url.hash = '';
  if (url.href === SCOPE) return SCOPE + 'index.html';
  return url.href;
}

async function readManifest(cache) {
  const res = await cache.match(SCOPE + 'runtime-assets.json');
  try { return res ? await res.json() : null; } catch { return null; }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const res = await fetch(new URL(`runtime-assets.json?v=${encodeURIComponent(BUILD)}`, SCOPE), { cache: 'no-store' });
    if (!res.ok) throw new Error('runtime-assets.json ' + res.status);
    const manifest = await res.json();
    if (manifest.build !== BUILD) throw new Error(`asset list is build ${manifest.build}, not ${BUILD}`);
    const cache = await caches.open(CACHE);
    // Unchanged runtime files come over from earlier builds.
    for (const name of await caches.keys()) {
      if (!name.startsWith(PREFIX) || name === CACHE) continue;
      const old = await caches.open(name);
      const oldList = await readManifest(old);
      if (!oldList) continue;
      const oldHash = new Map(oldList.files.map(f => [f.p, f.h]));
      for (const f of manifest.files) {
        if (f.g === 'shell' || !f.h || oldHash.get(f.p) !== f.h) continue;
        const key = keyOf(f.p);
        if (await cache.match(key)) continue;
        const hit = await old.match(key);
        if (hit) await cache.put(key, hit);
      }
    }
    // The shell, fresh: this build's page, code, styles, fonts, data and icons.
    await Promise.all(manifest.files.filter(f => f.g === 'shell' && f.p !== 'runtime-assets.json').map(async f => {
      const url = new URL(f.p, SCOPE);
      url.searchParams.set('v', BUILD);
      const r = await fetch(url, { cache: 'reload' });
      if (!r.ok) throw new Error(`${f.p} ${r.status}`);
      if (f.p === 'index.html') {
        const html = await r.clone().text();
        if (!html.includes(`name="commando-build" content="${BUILD}"`)) throw new Error('index.html is not this build yet');
      }
      await cache.put(keyOf(f.p), r);
    }));
    await cache.put(SCOPE + 'runtime-assets.json', new Response(JSON.stringify(manifest), { headers: { 'Content-Type': 'application/json' } }));
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) if (name.startsWith(PREFIX) && name !== CACHE) await caches.delete(name);
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  const msg = event.data || {};
  // Update now (from the title only): this build takes over.
  if (msg.type === 'activate') self.skipWaiting();
  else if (msg.type === 'build') event.source?.postMessage({ type: 'build', build: BUILD });
  // The preload queue finished: anything it fetched before this worker was
  // in control is copied in from the HTTP cache, so offline play is complete.
  // (Not held with waitUntil: background caching must never keep an outgoing
  // build alive, which would stall a waiting update's activation.)
  else if (msg.type === 'fill' && Array.isArray(msg.files)) fill(msg.files);
});

async function fill(files) {
  const cache = await caches.open(CACHE);
  for (const p of files) {
    const key = keyOf(p);
    if (await cache.match(key)) continue;
    try { const r = await fetch(new URL(p, SCOPE)); if (r.ok && r.status === 200) await cache.put(key, r); } catch { /* next time */ }
  }
}

const filling = new Set();
async function fetchWhole(url, key) {
  if (filling.has(key)) return;
  filling.add(key);
  try {
    const r = await fetch(url);
    if (r.ok && r.status === 200) await (await caches.open(CACHE)).put(key, r);
  } catch { /* the next play tries again */ } finally { filling.delete(key); }
}

// A cached whole file answering a byte range (206), as the server would.
async function ranged(response, header) {
  const blob = await response.blob();
  const size = blob.size;
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m || (m[1] === '' && m[2] === '')) return new Response(blob, { status: 200, headers: response.headers });
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - Number(m[2])); end = size - 1; }
  else { start = Number(m[1]); end = m[2] === '' ? size - 1 : Math.min(Number(m[2]), size - 1); }
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(blob.slice(start, end + 1), { status: 206, headers: {
    'Content-Type': response.headers.get('Content-Type') || 'application/octet-stream',
    'Content-Range': `bytes ${start}-${end}/${size}`, 'Content-Length': String(end - start + 1), 'Accept-Ranges': 'bytes' } });
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;
  const rel = url.pathname.slice(SCOPE_PATH.length);
  if (rel === 'version.json' || rel === 'sw.js') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = req.mode === 'navigate' ? SCOPE + 'index.html' : keyOf(url);
    const range = req.headers.get('range');
    const hit = await cache.match(key);
    if (hit) return range ? ranged(hit, range) : hit;
    if (range) {
      fetchWhole(url.href, key);
      return fetch(req);
    }
    try {
      const res = await fetch(req);
      if (res.ok && res.status === 200 && res.type === 'basic' && req.mode !== 'navigate') cache.put(key, res.clone()).catch(() => {});
      return res;
    } catch (err) {
      if (req.mode === 'navigate') { const page = await cache.match(SCOPE + 'index.html'); if (page) return page; }
      return Response.error();
    }
  })());
});
