// Permanent IDs match the Service Record source art.
(function (root) {
  'use strict';
  const catalog = [
    ["01", "First Contact", "Combat", "ribbon", "Defeat hostiles across playable modes", [25, 150, 500]],
    ["02", "Sidearm Service", "Combat", "ribbon", "Defeat hostiles with the pistol", [10, 50, 150]],
    ["03", "Rifle Service", "Combat", "ribbon", "Defeat hostiles with the rifle", [25, 125, 400]],
    ["04", "Breach Service", "Combat", "ribbon", "Defeat hostiles with the shotgun", [10, 60, 200]],
    ["05", "Directed Energy", "Combat", "medal", "Defeat hostiles with the laser", [15, 75, 250]],
    ["06", "Grenadier", "Combat", "ribbon", "Defeat hostiles with grenades", [5, 30, 100]],
    ["07", "Sentry Breaker", "Combat", "ribbon", "Defeat robot sentries", [10, 50, 150]],
    ["08", "Echo Hunter", "Combat", "ribbon", "Defeat Phase Echoes", [10, 50, 150]],
    ["09", "Ravel Watch", "Combat", "ribbon", "Defeat Ravel Scouts", [10, 50, 150]],
    ["10", "Ranger Breaker", "Combat", "medal", "Defeat Dark Elf rangers", [15, 75, 225]],
    ["11", "Station Service", "Campaign", "ribbon", "Clear Space Station in Story Mode", [1, 3, 5]],
    ["12", "Jungle Service", "Campaign", "ribbon", "Clear Jungle Planet in Story Mode", [1, 3, 5]],
    ["13", "City Service", "Campaign", "ribbon", "Clear CyberCity in Story Mode", [1, 3, 5]],
    ["14", "Ruins Service", "Campaign", "ribbon", "Clear Ancient Planet Ruins in Story Mode", [1, 3, 5]],
    ["15", "Campaign Distinction", "Campaign", "medal", "Complete the full campaign on Easy or higher", [1, 2, 3]],
    ["16", "Standard Commission", "Campaign", "ribbon", "Complete the full campaign on Normal or higher", [1, 2, 3]],
    ["17", "Hard Commission", "Campaign", "ribbon", "Clear individual Story missions on Hard", [2, 6, 12]],
    ["18", "Station-to-Ruins Tour", "Campaign", "ribbon", "Complete full campaigns using one consistent difficulty per run", [1, 2, 3]],
    ["19", "Hard Tour", "Campaign", "ribbon", "Clear distinct Story missions on Hard, counting each destination once per profile", [2, 3, 4]],
    ["20", "Fleet Order of Merit", "Campaign", "medal", "Complete the full campaign on Hard", [1, 2, 3]],
    ["21", "Firefight Service", "FIREFIGHT", "ribbon", "Win FIREFIGHT rounds in any of the three game types", [3, 15, 50]],
    ["22", "Hold the Line", "FIREFIGHT", "ribbon", "Win Survival Waves rounds", [3, 12, 30]],
    ["23", "Colors Secured", "FIREFIGHT", "ribbon", "Win Capture the Flag rounds", [2, 10, 25]],
    ["24", "Objective Secured", "FIREFIGHT", "ribbon", "Win Infiltrate and Destroy rounds", [2, 10, 25]],
    ["25", "Veteran of the Line", "FIREFIGHT", "medal", "Win FIREFIGHT rounds played entirely on Hard", [3, 15, 40]],
    ["26", "Arctic Detachment", "FIREFIGHT", "ribbon", "Win on Arctic Base in any FIREFIGHT game type", [2, 8, 20]],
    ["27", "District Detachment", "FIREFIGHT", "ribbon", "Win on Neo Hong Kong in any FIREFIGHT game type", [2, 8, 20]],
    ["28", "Vault Detachment", "FIREFIGHT", "ribbon", "Win on Elf Space Ship in any FIREFIGHT game type", [2, 8, 20]],
    ["29", "Fleet Detachment", "FIREFIGHT", "ribbon", "Win on Human Space Ship in any FIREFIGHT game type", [2, 8, 20]],
    ["30", "Frontier Sweep", "FIREFIGHT", "medal", "Complete sets of wins across all four custom FIREFIGHT arenas", [1, 3, 5]],
    ["31", "Flag Runner", "Objectives", "ribbon", "Personally score a Capture the Flag capture", [3, 15, 40]],
    ["32", "Colors Recovered", "Objectives", "ribbon", "Personally return your dropped flag by touching it", [2, 10, 25]],
    ["33", "Circuit Breaker", "Objectives", "ribbon", "Complete a terminal disable in Infiltrate and Destroy", [3, 15, 45]],
    ["34", "Last Wave Standing", "Objectives", "ribbon", "Clear individual Survival waves, including the final wave", [10, 50, 150]],
    ["35", "Clean Extraction", "Objectives", "medal", "Win Infiltrate and Destroy without an interrupted disable", [1, 5, 12]],
    ["36", "Shutout", "Objectives", "ribbon", "Win Capture the Flag without conceding a capture", [1, 5, 12]],
    ["37", "Rapid Exit", "Objectives", "ribbon", "Win Infiltrate and Destroy with at most 90 seconds on the report clock", [1, 4, 10]],
    ["38", "Final Hold", "Objectives", "ribbon", "Win Survival with at least 75 health at the final wave clear", [1, 5, 12]],
    ["39", "Three Ways Through", "Objectives", "ribbon", "Complete sets of wins with one in each FIREFIGHT game type", [1, 3, 8]],
    ["40", "Classic Sweep", "Objectives", "medal", "Complete sets of wins across all four campaign FIREFIGHT arenas", [1, 3, 5]],
    ["41", "Ammunition Detail", "Fieldcraft", "ribbon", "Collect pickups that add ammo", [10, 50, 150]],
    ["42", "Medical Detail", "Fieldcraft", "ribbon", "Collect pickups that restore health", [5, 25, 75]],
    ["43", "Quartermaster", "Fieldcraft", "ribbon", "Earn gold through collected pickups", [100, 600, 2000]],
    ["44", "Armory Patron", "Fieldcraft", "ribbon", "Complete Armory purchases, including ammo and grenades", [5, 25, 75]],
    ["45", "Complete Loadout", "Fieldcraft", "medal", "Win a FIREFIGHT round while owning all four standard weapons", [1, 5, 12]],
    ["46", "Field Resupply", "Fieldcraft", "ribbon", "Restore health from the Survival intermission health pickup", [2, 10, 25]],
    ["47", "Airborne Marksman", "Fieldcraft", "ribbon", "Defeat a hostile with a player projectile fired while airborne", [5, 25, 75]],
    ["48", "Overwatch", "Fieldcraft", "ribbon", "Defeat a hostile with a player projectile fired while crouched", [5, 25, 75]],
    ["49", "Blast Efficiency", "Fieldcraft", "ribbon", "Defeat at least two hostiles with one grenade, counting that grenade once", [1, 5, 15]],
    ["50", "Full Spectrum", "Fieldcraft", "medal", "Win a FIREFIGHT round with confirmed kills from at least three distinct weapon IDs in that round", [1, 5, 12]],
  ].map(([id, title, category, type, criterion, thresholds]) => ({ id, title, category, type, criterion, thresholds }));
  const byId = Object.fromEntries(catalog.map(a => [a.id, a]));
  const tierNames = ['Bronze', 'Silver', 'Gold'];
  const stageIds = ['station', 'jungle', 'cyber', 'desert'];
  const frontier = ['arctic-base', 'neo-hong-kong', 'elf-space-ship', 'human-space-ship'];
  const count = value => Number.isSafeInteger(value) && value >= 0 ? value : 0;
  const rank = value => ['easy', 'normal', 'hard'].indexOf(value);
  function restore(raw) {
    const stats = {}, earned = {};
    if (raw?.version === 1) for (const award of catalog) {
      const id = award.id;
      if (count(raw.stats?.[id])) stats[id] = raw.stats[id];
      if (Array.isArray(raw.earned?.[id])) earned[id] = raw.earned[id].slice(0, 3)
        .map(date => typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null);
    }
    const run = raw?.version === 1 ? raw.campaignRun : null;
    const validRun = run && typeof run.id === 'string' && run.id.length <= 100 && stageIds.includes(run.expected) &&
      Number.isInteger(run.low) && run.low >= 0 && run.high >= run.low && run.high <= 2 && Number.isInteger(run.high);
    const difficulty = raw?.version === 1 ? raw.missionDifficulty : null;
    const validDifficulty = difficulty && stageIds.includes(difficulty.stage) && Number.isInteger(difficulty.low) && difficulty.low >= 0 && difficulty.low <= 2;
    return {
      version: 1, stats, earned,
      hardClears: raw?.version === 1 && Array.isArray(raw.hardClears) ? stageIds.filter(id => raw.hardClears.includes(id)) : [],
      campaignRun: validRun ? { id: run.id, expected: run.expected, low: run.low, high: run.high } : null,
      missionDifficulty: validDifficulty ? { stage: difficulty.stage, low: difficulty.low } : null
    };
  }

  function metrics(state, campaign, bests) {
    const staged = bests.stages || {};
    const types = [staged, bests.types?.ctf || {}, bests.types?.infiltrate || {}];
    const typeTotals = types.map(t => Object.values(t).reduce((sum, item) => sum + count(item.wins), 0));
    const mapWins = id => types.reduce((sum, type) => sum + count(type[id]?.wins), 0);
    const totals = {
      ...state.stats,
      '19': state.hardClears.length,
      '21': typeTotals.reduce((a, b) => a + b, 0),
      '22': typeTotals[0], '23': typeTotals[1], '24': typeTotals[2],
      '26': mapWins(frontier[0]), '27': mapWins(frontier[1]), '28': mapWins(frontier[2]), '29': mapWins(frontier[3]),
      '30': Math.min(...frontier.map(mapWins)),
      '39': Math.min(...typeTotals), '40': Math.min(...stageIds.map(mapWins))
    };
    // Old records give these lower bounds. Use a separate live counter and
    // seed it once so subsequent confirmed events build on that history.
    for (const [i, stage] of stageIds.entries()) totals[String(11 + i)] = Math.max(count(totals[String(11 + i)]), Number(campaign.cleared.includes(stage)));
    return totals;
  }

  function grant(state, totals, date) {
    const changes = [];
    for (const { id, thresholds } of catalog) {
      const tiers = state.earned[id] || [];
      const unlocked = thresholds.filter(required => count(totals[id]) >= required).length;
      if (unlocked > tiers.length) {
        state.earned[id] = tiers.concat(Array(unlocked - tiers.length).fill(date));
        changes.push({ id, tier: unlocked });
      }
    }
    return changes;
  }

  function add(state, deltas) {
    for (const [id, value] of Object.entries(deltas)) if (Object.hasOwn(byId, id) && count(value))
      state.stats[id] = Math.min(Number.MAX_SAFE_INTEGER, count(state.stats[id]) + value);
  }
  function importHistory(state, campaign, bests) {
    const delta = {};
    for (const [i, id] of stageIds.entries()) if (campaign.cleared.includes(id)) delta[String(i + 11)] = 1;
    if (campaign.cleared.includes(stageIds.at(-1))) delta['15'] = 1;
    delta['31'] = Object.values(bests.types.ctf).reduce((sum, best) => sum + count(best.bestCaptures), 0);
    delta['33'] = Object.values(bests.types.infiltrate).reduce((sum, best) => sum + Math.max(count(best.bestTargets), count(best.wins) * 3), 0);
    delta['34'] = Object.values(bests.stages).reduce((sum, best) => sum + Math.max(count(best.bestWaves), count(best.wins) * 5), 0);
    delta['37'] = Object.values(bests.types.infiltrate).filter(best => best.wins > 0 && best.bestTime !== null && best.bestTime <= 90000).length;
    add(state, delta);
    grant(state, metrics(state, campaign, bests), null);
  }
  root.SpaceAchievements = { catalog, byId, tierNames, stageIds, rank, restore, metrics, add, grant, importHistory };
})(globalThis);
