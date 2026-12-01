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
    ["51", "Breach Specialist", "Combat", "ribbon", "Defeat hostiles with the Warden Breacher", [5, 30, 100]],
    ["52", "Coil Service", "Combat", "ribbon", "Defeat hostiles with the Lancer Coilgun", [5, 30, 100]],
    ["53", "Thorn Service", "Combat", "ribbon", "Defeat hostiles with the Thorn Needler", [5, 30, 100]],
    ["54", "Eclipse Service", "Combat", "ribbon", "Defeat hostiles with the Eclipse Lance", [5, 30, 100]],
    ["55", "Through the Line", "Combat", "ribbon", "Defeat two hostiles with the same Eclipse Lance projectile", [1, 5, 15]],
    ["56", "Plate Breaker", "Combat", "medal", "Defeat a robot sentry with a frontal Lancer shot while it is braced", [1, 5, 15]],
    ["57", "Apex Detail", "Combat", "ribbon", "Defeat Jungle dinosaurs", [5, 30, 100]],
    ["58", "Through the Reeds", "Combat", "ribbon", "Defeat a dinosaur in tall grass before it emerges", [1, 5, 15]],
    ["59", "Ambush Reversal", "Combat", "medal", "Defeat a dinosaur within 2.5 seconds of its tall-grass reveal", [1, 5, 15]],
    ["60", "Second Lift", "Combat", "ribbon", "Defeat a hostile with a shot fired during the first 400 ms of a double jump", [2, 12, 35]],
    ["61", "Ballistic Detail", "Fieldcraft", "ribbon", "Absorb hits with the Ballistic Shield", [5, 25, 75]],
    ["62", "Hardlight Detail", "Fieldcraft", "ribbon", "Absorb energy hits with the Energy Shield", [3, 15, 50]],
    ["63", "Shield Sidearm", "Fieldcraft", "ribbon", "Defeat hostiles with pistol rounds fired while a shield is raised", [3, 20, 60]],
    ["64", "Damage Denied", "Fieldcraft", "ribbon", "Stop damage across both shield types", [50, 250, 750]],
    ["65", "Last Barrier", "Fieldcraft", "medal", "Survive a hit that would have been lethal without your shield", [1, 5, 15]],
    ["66", "Fixed Defense", "Fieldcraft", "ribbon", "Defeat hostiles with a deployed Sentry Gun", [5, 30, 100]],
    ["67", "Wingman Service", "Fieldcraft", "ribbon", "Defeat hostiles with a deployed Sentry Drone", [5, 30, 100]],
    ["68", "Combined Deployment", "FIREFIGHT", "medal", "Win a FIREFIGHT round after deploying both a Sentry Gun and a Sentry Drone in that round", [1, 5, 15]],
    ["69", "Last Belt", "Fieldcraft", "ribbon", "Fire the final round from a deployed Sentry Gun", [1, 5, 15]],
    ["70", "Air Launch", "Fieldcraft", "ribbon", "Successfully deploy a Sentry Drone while airborne", [1, 5, 15]],
    ["71", "Airborne Grenadier", "Combat", "ribbon", "Defeat hostiles with grenades thrown while airborne", [2, 10, 30]],
    ["72", "Extinction Charge", "Combat", "medal", "Defeat a dinosaur with a grenade blast", [1, 5, 15]],
    ["73", "Triple Blast", "Combat", "ribbon", "Defeat at least three hostiles with one grenade, counting each grenade once", [1, 4, 12]],
    ["74", "Broken Guard", "Fieldcraft", "ribbon", "Survive a hit that breaks a raised shield", [1, 5, 15]],
    ["75", "Protected Position", "FIREFIGHT", "medal", "Win one FIREFIGHT round with both a shield block and a sentry kill during the round", [1, 5, 15]],
    ["76", "Quarantine Revisit", "FIREFIGHT", "ribbon", "Win in the rebuilt Space Station FIREFIGHT arena", [1, 5, 15]],
    ["77", "Ravine Revisit", "FIREFIGHT", "ribbon", "Win in the rebuilt Jungle Planet FIREFIGHT arena", [1, 5, 15]],
    ["78", "Freight Revisit", "FIREFIGHT", "ribbon", "Win in the rebuilt CyberCity FIREFIGHT arena", [1, 5, 15]],
    ["79", "Archive Revisit", "FIREFIGHT", "ribbon", "Win in the rebuilt Ancient Planet Ruins FIREFIGHT arena", [1, 5, 15]],
    ["80", "Revisit Tour", "FIREFIGHT", "medal", "Complete sets of wins with one win at each of the four rebuilt FIREFIGHT arenas", [1, 3, 8]],
    ["81", "Station Operations", "Objectives", "ribbon", "Win Capture the Flag or Infiltrate and Destroy at the rebuilt Space Station arena", [1, 4, 12]],
    ["82", "Jungle Operations", "Objectives", "ribbon", "Win Capture the Flag or Infiltrate and Destroy at the rebuilt Jungle Planet arena", [1, 4, 12]],
    ["83", "City Operations", "Objectives", "ribbon", "Win Capture the Flag or Infiltrate and Destroy at the rebuilt CyberCity arena", [1, 4, 12]],
    ["84", "Ruins Operations", "Objectives", "ribbon", "Win Capture the Flag or Infiltrate and Destroy at the rebuilt Ancient Planet Ruins arena", [1, 4, 12]],
    ["85", "Operations Tour", "Objectives", "medal", "Complete sets of objective-mode wins across all four rebuilt FIREFIGHT arenas", [1, 3, 8]],
    ["86", "Automated Hold", "FIREFIGHT", "ribbon", "Win Survival at a rebuilt campaign arena with at least one sentry kill in the round", [1, 4, 12]],
    ["87", "Shielded Colors", "Objectives", "ribbon", "Personally score a flag capture with your shield raised", [1, 5, 15]],
    ["88", "Shielded Disable", "Objectives", "ribbon", "Finish disabling a terminal with your shield raised", [1, 5, 15]],
    ["89", "Elite Requisition", "FIREFIGHT", "medal", "Win a round played entirely on Hard with a confirmed rare-weapon kill in that round", [1, 5, 12]],
    ["90", "Fast Way Out", "Objectives", "medal", "Win Infiltrate and Destroy at a rebuilt campaign arena in 150 seconds or less", [1, 4, 12]],
    ["91", "Station Field Trial", "Campaign", "ribbon", "Clear Space Station with a rare weapon equipped at the exit", [1, 3, 6]],
    ["92", "Jungle Field Trial", "Campaign", "ribbon", "Clear Jungle Planet with a rare weapon equipped at the exit", [1, 3, 6]],
    ["93", "City Field Trial", "Campaign", "ribbon", "Clear CyberCity with a rare weapon equipped at the exit", [1, 3, 6]],
    ["94", "Ruins Field Trial", "Campaign", "ribbon", "Clear Ancient Planet Ruins with a rare weapon equipped at the exit", [1, 3, 6]],
    ["95", "Field Trials Tour", "Campaign", "medal", "Complete sets of Story clears across all four missions with a rare weapon equipped at each exit", [1, 2, 4]],
    ["96", "Shield Requisition", "Fieldcraft", "ribbon", "Purchase a Ballistic Shield or Energy Shield", [2, 10, 30]],
    ["97", "Rare Ordnance", "Fieldcraft", "ribbon", "Buy ammunition for a rare weapon", [3, 15, 50]],
    ["98", "Support Requisition", "Fieldcraft", "ribbon", "Purchase a Sentry Gun or Sentry Drone", [2, 10, 30]],
    ["99", "Rare Arsenal", "FIREFIGHT", "medal", "Win a FIREFIGHT round while owning all four rare weapons", [1, 5, 12]],
    ["100", "Rare Spectrum", "FIREFIGHT", "medal", "Win a FIREFIGHT round with confirmed kills using at least two different rare weapons in that round", [1, 5, 12]],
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
      '39': Math.min(...typeTotals), '40': Math.min(...stageIds.map(mapWins)),
      '80': Math.min(...stageIds.map((_, i) => count(state.stats[String(76 + i)]))),
      '85': Math.min(...stageIds.map((_, i) => count(state.stats[String(81 + i)]))),
      '95': Math.min(...stageIds.map((_, i) => count(state.stats[String(91 + i)])))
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
