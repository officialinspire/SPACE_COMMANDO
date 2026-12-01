import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const read = path => fs.readFileSync(new URL(path, import.meta.url), 'utf8');
const context = vm.createContext({});
for (const path of ['../profiles.js', '../achievements.js']) vm.runInContext(read(path), context);
const A = context.SpaceAchievements;
const P = context.SpaceProfiles;
const dir = '../assets/ui/achievements/';
const art = JSON.parse(read(dir + 'runtime/manifest.json'));
const source = JSON.parse(read(dir + 'source/frames.json'));
const names = [...read('../docs/service-record.md').matchAll(/^\| (\d\d) \| ([^|]+) \| (Ribbon|Medal) \| [^|]+ \| ([\d /]+) \|$/gm)];
assert.equal(A.catalog.length, 50);
assert.equal(names.length, 50);
assert.equal(Object.keys(art.awards).length, 50);
assert.equal(Object.keys(art.devices).length, 6);
let checked = 0;
for (const [{ id, title, type, thresholds }, [, idSpec, nameSpec, typeSpec, tiersSpec]] of A.catalog.map((award, i) => [award, names[i]])) {
  assert.equal(id, idSpec);
  assert.equal(title, nameSpec.trim());
  assert.equal(type, typeSpec.toLowerCase());
  assert.equal(thresholds.join(' / '), tiersSpec.trim());
  assert.equal(type, source.awards[id].type);
  const state = A.restore(null);
  for (const [i, n] of thresholds.entries()) {
    assert.equal(A.grant(state, { [id]: n - 1 }, null).length, 0);
    const changes = A.grant(state, { [id]: n }, '2026-12-01');
    assert.equal(changes.length, 1);
    assert.equal(changes[0].tier, i + 1);
    assert.equal(A.grant(state, { [id]: n }, null).length, 0);
    checked++;
  }
  assert.equal(A.grant(state, { [id]: 1e6 }, null).length, 0);
}
for (const kind of ['awards', 'devices']) for (const [id, value] of Object.entries(art[kind])) {
  const [sheet, x, y, w, h] = value;
  assert.deepEqual(value, [source[kind][id].sheet, ...source[kind][id].frame]);
  const [width, height] = art.sheets[sheet].size;
  assert(x >= 0 && y >= 0 && w > 0 && h > 0 && x + w <= width && y + h <= height);
}
const memory = new Map([['oldCampaign', JSON.stringify({ cleared: ['station'] })]]);
const backend = { getItem: key => memory.get(key) ?? null, setItem: (key, value) => memory.set(key, value) };
const legacy = { campaignKey: 'oldCampaign', firefightKey: 'oldFirefight', campaign: x => x, firefight: x => x };
const store = P.open(backend, assert.fail, legacy);
assert.equal(store.slots[0].campaign.cleared[0], 'station');
const other = store.create(1, 'Vanguard');
const staleNotices = [];
const stale = P.open(backend, text => staleNotices.push(text), legacy);
store.remove(store.slots[0]);
assert.equal(stale.flush(), false);
assert.equal(staleNotices.length, 1);
const reloaded = P.open(backend, assert.fail, legacy);
assert.equal(reloaded.slots[0], null);
assert.equal(reloaded.slots[1].id, other.id);
assert(memory.has('oldCampaign'));
const malformed = P.open({ getItem: () => '{bad', setItem: assert.fail }, () => {}, legacy);
assert.equal(malformed.flush(), false);
console.log(`Service Record: ${checked} tier boundaries, 56 art mappings, legacy import, deletion, and stale-write protection passed.`);
