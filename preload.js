// SPACE COMMANDO preload queue: from the title screen, the game's runtime
// art and audio (runtime-assets.json, from tools/assets.mjs) download in
// priority order with at most three requests at a time, so the first
// playable scene (the boot set and Space Station) is in before anything
// else and nothing floods a slow connection.
//
// Order: boot, station, jungle, cyber, desert, then the later films. The
// shell is the page's own (the service worker precaches it); fallbacks are
// never preloaded. A stage asked for (ensure) jumps the queue. Each file is
// read through once, which puts it in the service worker's cache (or the
// HTTP cache without one), so the game's own loaders find it there: nothing
// downloads twice. A failed file is retried twice (0.8 s, then 2.4 s), then
// counted as failed; the game's fallbacks cover it. With Save-Data on, only
// the boot set and the next stage come ahead of time.
//
// Progress is real: bytes read over bytes listed, per group and overall,
// as a `commando-preload` event (at most every 150 ms) and through
// window.commandoPreload.
(() => {
  const BUILD = document.querySelector('meta[name="commando-build"]')?.content || '';
  const LIMIT = 3;
  const RETRY_MS = [800, 2400];
  const ORDER = ['boot', 'station', 'jungle', 'cyber', 'desert', 'arctic-base', 'neo-hong-kong', 'elf-space-ship', 'human-space-ship', 'films'];
  const saveData = Boolean(navigator.connection?.saveData);
  const files = [];
  const byGroup = Object.fromEntries(ORDER.map(g => [g, []]));
  const waiters = {};
  const log = [];
  let active = 0, maxActive = 0, listed = false, failedList = false, lastEmit = 0, emitTimer = 0, filled = false;
  let queue = [];

  const settled = f => f.state === 'done' || f.state === 'failed';
  function groupStat(g) {
    const list = byGroup[g] || [];
    const total = list.reduce((n, f) => n + f.b, 0), got = list.reduce((n, f) => n + Math.min(f.b, f.got), 0);
    return { files: list.length, done: list.filter(f => f.state === 'done').length, failed: list.filter(f => f.state === 'failed').length,
      bytes: total, got, progress: total ? got / total : (listed ? 1 : 0), ready: listed && list.every(settled) };
  }
  function status() {
    const groups = Object.fromEntries(ORDER.map(g => [g, groupStat(g)]));
    const total = files.reduce((n, f) => n + f.b, 0), got = files.reduce((n, f) => n + Math.min(f.b, f.got), 0);
    // The first playable scene: the boot set and Space Station.
    const first = ['boot', 'station'].map(g => groups[g]);
    const fb = first.reduce((n, s) => n + s.bytes, 0), fg = first.reduce((n, s) => n + s.got, 0);
    return { listed, failedList, saveData, active, maxActive, groups,
      first: { progress: fb ? fg / fb : (listed ? 1 : 0), ready: first.every(s => s.ready) },
      overall: { progress: total ? got / total : (listed ? 1 : 0), ready: listed && files.every(settled), bytes: total, got },
      failed: files.filter(f => f.state === 'failed').map(f => f.p) };
  }
  function emit(force = false) {
    const now = performance.now();
    if (!force && now - lastEmit < 150) { if (!emitTimer) emitTimer = setTimeout(() => { emitTimer = 0; emit(true); }, 150); return; }
    lastEmit = now;
    document.dispatchEvent(new CustomEvent('commando-preload', { detail: status() }));
  }
  function resolveWaiters() {
    for (const [g, list] of Object.entries(waiters)) {
      if (!groupStat(g).ready) continue;
      for (const fn of list) fn(groupStat(g));
      delete waiters[g];
    }
  }

  // One read through; a request that stalls 30 s without a byte is abandoned (and retried).
  const STALL_MS = 30000;
  async function fetchOnce(f) {
    const abort = new AbortController();
    let timer = setTimeout(() => abort.abort(), STALL_MS);
    const poke = () => { clearTimeout(timer); timer = setTimeout(() => abort.abort(), STALL_MS); };
    try {
      const res = await fetch(new URL(f.p, document.baseURI), { credentials: 'same-origin', signal: abort.signal });
      if (!res.ok) throw new Error(String(res.status));
      if (!res.body?.getReader) { const buf = await res.arrayBuffer(); f.got = buf.byteLength; return; }
      const reader = res.body.getReader();
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        poke();
        f.got += value.byteLength;
        emit();
      }
    } finally { clearTimeout(timer); }
  }
  async function run(f) {
    active++; maxActive = Math.max(maxActive, active);
    f.state = 'loading';
    for (let attempt = 0; ; attempt++) {
      f.got = 0;
      f.tries = attempt + 1;
      try { await fetchOnce(f); f.state = 'done'; f.got = Math.max(f.got, f.b); break; }
      catch (err) {
        if (attempt >= RETRY_MS.length) { f.state = 'failed'; f.got = f.b; log.push({ failed: f.p, why: String(err?.message || err) }); break; }
        await new Promise(r => setTimeout(r, RETRY_MS[attempt]));
      }
    }
    active--;
    emit(true);
    resolveWaiters();
    pump();
  }
  function pump() {
    while (active < LIMIT && queue.length) run(queue.shift());
    if (listed && !queue.length && !active && !filled) {
      filled = true;
      // Anything read before the service worker took control goes into its cache now.
      navigator.serviceWorker?.controller?.postMessage({ type: 'fill', files: files.filter(f => f.state === 'done').map(f => f.p) });
    }
  }
  // Bring a group to the front of the queue; resolves once every file in it has settled.
  function ensure(g) {
    if (!byGroup[g]) return Promise.resolve(null);
    goNow?.();
    const queued = queue.filter(f => f.g === g);
    if (queued.length) queue = [...queued, ...queue.filter(f => f.g !== g)];
    pump();
    if (groupStat(g).ready) return Promise.resolve(groupStat(g));
    return new Promise(r => (waiters[g] ||= []).push(r));
  }

  // Started early by a stage asked for before the service worker took control.
  let goNow = null;
  async function start() {
    let list = null;
    for (let attempt = 0; attempt < 3 && !list; attempt++) {
      try {
        const url = new URL('runtime-assets.json', document.baseURI);
        if (BUILD) url.searchParams.set('v', BUILD);
        const res = await fetch(url);
        if (res.ok) list = await res.json();
      } catch { await new Promise(r => setTimeout(r, 800 * (attempt + 1))); }
    }
    // On a first visit, wait (briefly) for the service worker to take
    // control, so what downloads now is what plays offline later; a stage
    // asked for meanwhile doesn't wait (the worker's fill catches up later).
    if (list && 'serviceWorker' in navigator && !navigator.serviceWorker.controller && !Object.keys(waiters).length
      && await navigator.serviceWorker.getRegistration().catch(() => null)) {
      await new Promise(r => {
        const done = () => { clearTimeout(t); goNow = null; r(); };
        const t = setTimeout(done, 5000);
        goNow = done;
        navigator.serviceWorker.addEventListener('controllerchange', done, { once: true });
      });
    }
    if (!list) { failedList = true; listed = true; emit(true); resolveWaiters(); return; }
    for (const f of list.files) {
      if (!byGroup[f.g]) continue;
      const entry = { p: f.p, b: f.b, g: f.g, state: 'queued', got: 0, tries: 0 };
      files.push(entry);
      byGroup[f.g].push(entry);
    }
    listed = true;
    const wanted = saveData ? ['boot', 'station'] : ORDER;
    queue = ORDER.filter(g => wanted.includes(g)).flatMap(g => byGroup[g]);
    // Ahead of the queue: anything already asked for.
    for (const g of Object.keys(waiters)) { const q = queue.filter(f => f.g === g); queue = [...q, ...queue.filter(f => f.g !== g)]; }
    emit(true);
    resolveWaiters();
    pump();
  }

  window.commandoPreload = { ensure, status, ready: g => groupStat(g).ready, files, log, limit: LIMIT };
  start();
})();
