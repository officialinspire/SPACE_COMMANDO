// One versioned document commits the three local slots and legacy import together.
(function (root) {
  'use strict';
  const KEY = 'space-commando.profiles';
  const record = value => value && typeof value === 'object' && !Array.isArray(value);
  const nameOf = value => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, 20);
  const id = () => root.crypto?.randomUUID?.() || Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);

  function open(storage, notice, legacy) {
    const slots = [null, null, null];
    let source = null;
    let blocked = false;
    const read = key => storage?.getItem(key) ?? null;
    const parse = text => { try { return JSON.parse(text); } catch { return null; } };
    try {
      source = read(KEY);
      const data = parse(source);
      if (source !== null && (data?.version !== 1 || !Array.isArray(data.slots))) {
        blocked = true;
        notice('Profile data could not be read. Changes last for this session.');
      } else if (data) {
        const ids = new Set();
        data.slots.slice(0, 3).forEach((slot, index) => {
          if (!record(slot) || typeof slot.id !== 'string' || !slot.id || ids.has(slot.id)) return;
          ids.add(slot.id);
          slots[index] = {
            id: slot.id, name: nameOf(slot.name) || `Commando ${index + 1}`,
            campaign: record(slot.campaign) ? slot.campaign : null,
            firefight: record(slot.firefight) ? slot.firefight : null,
            awards: record(slot.awards) ? slot.awards : null,
            ...(record(slot.loadout) ? { loadout: slot.loadout } : {})
          };
        });
      } else {
        const oldCampaign = legacy.campaign(parse(read(legacy.campaignKey)));
        const oldFirefight = legacy.firefight(parse(read(legacy.firefightKey)));
        if (oldCampaign || oldFirefight) {
          slots[0] = { id: id(), name: 'Commando 1', campaign: oldCampaign, firefight: oldFirefight, awards: null };
          flush();
        }
      }
    } catch {
      blocked = true;
      notice('Profiles cannot be saved here. Changes last for this session.');
    }

    function flush() {
      if (!storage || blocked) return false;
      try {
        if (read(KEY) !== source) {
          notice('Profiles changed in another tab. Reload before making more saved changes.');
          return false;
        }
        const next = JSON.stringify({ version: 1, slots });
        storage.setItem(KEY, next);
        source = next;
        return true;
      } catch {
        notice('Profiles cannot be saved here. Changes last for this session.');
        return false;
      }
    }
    return {
      slots, flush,
      create(index, name) {
        if (!Number.isInteger(index) || index < 0 || index >= slots.length || slots[index]) return null;
        const slot = { id: id(), name: nameOf(name) || `Commando ${index + 1}`, campaign: null, firefight: null, awards: null };
        slots[index] = slot;
        flush();
        return slot;
      },
      rename(slot, name) {
        if (slots.includes(slot) && nameOf(name)) { slot.name = nameOf(name); flush(); }
      },
      remove(slot) {
        const index = slots.indexOf(slot);
        if (slot && index >= 0) { slots[index] = null; flush(); }
      }
    };
  }
  root.SpaceProfiles = { KEY, open };
})(globalThis);
