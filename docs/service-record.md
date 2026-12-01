# SPACE COMMANDO Service Record

The player selects one of three local profiles before play. Their Service Record shows the shipped Commando portrait with an inspectable rack of ribbons and medals. The Service Record includes 100 awards, with three cumulative tiers each.

## Implementation sequence

1. **Profiles and migration.** Give each local slot a stable profile ID and editable name. Scope campaign progress, checkpoints, saved loadouts, FIREFIGHT records, and award data to the active profile. Keep device settings shared. Confirm deletion by profile name. Flush writes and invalidate in-flight run callbacks before switching slots. Import valid `space-commando.campaign` and `space-commando.firefight` records into slot 1 once. Preserve the original keys as recovery copies and prevent reimport after slot deletion. Retain session play with a storage notice if persistence fails.
2. **Achievement tracking.** Use permanent IDs and a declarative catalog. Store exact counters and earned tiers separately from award definitions. Attribute combat awards at confirmed hostile deaths, including the firing stance recorded on a projectile and a unique grenade ID for multikills. Count wins only at final resolution. Protect each kill, round, and campaign completion against repeat events. Track campaign run ID and difficulty history across retries and checkpoint resumes. Backfill only counts or lower bounds provable from migrated saves, with unknown earn dates left unknown.
3. **Service Record UI and release QA.** Use All, Combat, Campaign, FIREFIGHT, Objectives, and Fieldcraft tabs. Show unlocked count out of 100. Keep all awards inspectable with criteria, three thresholds, earned devices, and next-tier progress. Page the gallery and keep the detail view within the viewport. Queue concise award notifications at safe breaks and respect mute and reduced-motion preferences. Validate the art mapping and add compact exports to the existing preload/offline inventory when wiring the UI. Test migration, slot isolation, all three tiers, missing art, mobile orientations, keyboard/touch, offline use, and campaign and FIREFIGHT regressions. Stamp the release with `tools/release.mjs` when gameplay changes ship.

## Award and tier rules

- Thresholds are cumulative for one profile. Award each tier once. If several thresholds are crossed at once, grant all qualifying tiers and display one notification for that award.
- Attach a bronze device at tier 1, silver beside it at tier 2, and gold beside those at tier 3. Mount stars on ribbons and oak clusters on medals. Show explicit tier labels in details.
- Campaign full-clear awards start from a fresh Station run and end after the final mission. Retries and checkpoint resumes keep the campaign run ID. Qualify a run by its lowest played difficulty. Hard also qualifies for lower tiers of difficulty; 18 requires a consistent difficulty throughout. Award 17 qualifies only on Hard mission clears. Award 19 advances once per distinct mission cleared on Hard.
- FIREFIGHT wins count per round, even on a retried seed, with one finalized result per round. Hard-only award 25 requires the whole round to be played on Hard. For a sweep or mode set, use the minimum lifetime wins among its required maps or modes. Frontier covers Arctic Base, Neo Hong Kong, Elf Space Ship, and Human Space Ship. Classic covers the four campaign FIREFIGHT arenas. Award 37 uses the elapsed time shown on the results report.
- A valid pickup must change the relevant inventory or health counter. Track the dedicated Survival intermission health pickup separately. Include its final wave for award 34. Exclude despawns, requeues, friendly targets, test-only actions, and losses from win counters.

Awards 51–100 track qualifying actions from this release onward. Existing profiles keep their prior award progress. A revisit win counts only in a rebuilt campaign arena. The new tours advance when all four required destinations have reached the next set.

## Source art

[PNG source sheets and exact sprite crops](../assets/ui/achievements/source/README.md)

Use the shipped portrait or player sprite for the character display. The award sheets are standalone assets. The game can render built-in silhouettes and tier labels until the artwork is wired.

## 100-award catalog

### Combat

| ID | Award | Type | Criterion | Bronze / Silver / Gold |
| --- | --- | --- | --- | --- |
| 01 | First Contact | Ribbon | Defeat hostiles across playable modes | 25 / 150 / 500 |
| 02 | Sidearm Service | Ribbon | Defeat hostiles with the pistol | 10 / 50 / 150 |
| 03 | Rifle Service | Ribbon | Defeat hostiles with the rifle | 25 / 125 / 400 |
| 04 | Breach Service | Ribbon | Defeat hostiles with the shotgun | 10 / 60 / 200 |
| 05 | Directed Energy | Medal | Defeat hostiles with the laser | 15 / 75 / 250 |
| 06 | Grenadier | Ribbon | Defeat hostiles with grenades | 5 / 30 / 100 |
| 07 | Sentry Breaker | Ribbon | Defeat robot sentries | 10 / 50 / 150 |
| 08 | Echo Hunter | Ribbon | Defeat Phase Echoes | 10 / 50 / 150 |
| 09 | Ravel Watch | Ribbon | Defeat Ravel Scouts | 10 / 50 / 150 |
| 10 | Ranger Breaker | Medal | Defeat Dark Elf rangers | 15 / 75 / 225 |

### Campaign

| ID | Award | Type | Criterion | Bronze / Silver / Gold |
| --- | --- | --- | --- | --- |
| 11 | Station Service | Ribbon | Clear Space Station in Story Mode | 1 / 3 / 5 |
| 12 | Jungle Service | Ribbon | Clear Jungle Planet in Story Mode | 1 / 3 / 5 |
| 13 | City Service | Ribbon | Clear CyberCity in Story Mode | 1 / 3 / 5 |
| 14 | Ruins Service | Ribbon | Clear Ancient Planet Ruins in Story Mode | 1 / 3 / 5 |
| 15 | Campaign Distinction | Medal | Complete the full campaign on Easy or higher | 1 / 2 / 3 |
| 16 | Standard Commission | Ribbon | Complete the full campaign on Normal or higher | 1 / 2 / 3 |
| 17 | Hard Commission | Ribbon | Clear individual Story missions on Hard | 2 / 6 / 12 |
| 18 | Station-to-Ruins Tour | Ribbon | Complete full campaigns using one consistent difficulty per run | 1 / 2 / 3 |
| 19 | Hard Tour | Ribbon | Clear distinct Story missions on Hard, counting each destination once per profile | 2 / 3 / 4 |
| 20 | Fleet Order of Merit | Medal | Complete the full campaign on Hard | 1 / 2 / 3 |

### FIREFIGHT

| ID | Award | Type | Criterion | Bronze / Silver / Gold |
| --- | --- | --- | --- | --- |
| 21 | Firefight Service | Ribbon | Win FIREFIGHT rounds in any of the three game types | 3 / 15 / 50 |
| 22 | Hold the Line | Ribbon | Win Survival Waves rounds | 3 / 12 / 30 |
| 23 | Colors Secured | Ribbon | Win Capture the Flag rounds | 2 / 10 / 25 |
| 24 | Objective Secured | Ribbon | Win Infiltrate and Destroy rounds | 2 / 10 / 25 |
| 25 | Veteran of the Line | Medal | Win FIREFIGHT rounds played entirely on Hard | 3 / 15 / 40 |
| 26 | Arctic Detachment | Ribbon | Win on Arctic Base in any FIREFIGHT game type | 2 / 8 / 20 |
| 27 | District Detachment | Ribbon | Win on Neo Hong Kong in any FIREFIGHT game type | 2 / 8 / 20 |
| 28 | Vault Detachment | Ribbon | Win on Elf Space Ship in any FIREFIGHT game type | 2 / 8 / 20 |
| 29 | Fleet Detachment | Ribbon | Win on Human Space Ship in any FIREFIGHT game type | 2 / 8 / 20 |
| 30 | Frontier Sweep | Medal | Complete sets of wins across all four custom FIREFIGHT arenas | 1 / 3 / 5 |

### Objectives

| ID | Award | Type | Criterion | Bronze / Silver / Gold |
| --- | --- | --- | --- | --- |
| 31 | Flag Runner | Ribbon | Personally score a Capture the Flag capture | 3 / 15 / 40 |
| 32 | Colors Recovered | Ribbon | Personally return your dropped flag by touching it | 2 / 10 / 25 |
| 33 | Circuit Breaker | Ribbon | Complete a terminal disable in Infiltrate and Destroy | 3 / 15 / 45 |
| 34 | Last Wave Standing | Ribbon | Clear individual Survival waves, including the final wave | 10 / 50 / 150 |
| 35 | Clean Extraction | Medal | Win Infiltrate and Destroy without an interrupted disable | 1 / 5 / 12 |
| 36 | Shutout | Ribbon | Win Capture the Flag without conceding a capture | 1 / 5 / 12 |
| 37 | Rapid Exit | Ribbon | Win Infiltrate and Destroy with at most 90 seconds on the report clock | 1 / 4 / 10 |
| 38 | Final Hold | Ribbon | Win Survival with at least 75 health at the final wave clear | 1 / 5 / 12 |
| 39 | Three Ways Through | Ribbon | Complete sets of wins with one in each FIREFIGHT game type | 1 / 3 / 8 |
| 40 | Classic Sweep | Medal | Complete sets of wins across all four campaign FIREFIGHT arenas | 1 / 3 / 5 |

### Fieldcraft

| ID | Award | Type | Criterion | Bronze / Silver / Gold |
| --- | --- | --- | --- | --- |
| 41 | Ammunition Detail | Ribbon | Collect pickups that add ammo | 10 / 50 / 150 |
| 42 | Medical Detail | Ribbon | Collect pickups that restore health | 5 / 25 / 75 |
| 43 | Quartermaster | Ribbon | Earn gold through collected pickups | 100 / 600 / 2000 |
| 44 | Armory Patron | Ribbon | Complete Armory purchases, including ammo and grenades | 5 / 25 / 75 |
| 45 | Complete Loadout | Medal | Win a FIREFIGHT round while owning all four weapons | 1 / 5 / 12 |
| 46 | Field Resupply | Ribbon | Restore health from the Survival intermission health pickup | 2 / 10 / 25 |
| 47 | Airborne Marksman | Ribbon | Defeat a hostile with a player projectile fired while airborne | 5 / 25 / 75 |
| 48 | Overwatch | Ribbon | Defeat a hostile with a player projectile fired while crouched | 5 / 25 / 75 |
| 49 | Blast Efficiency | Ribbon | Defeat at least two hostiles with one grenade, counting that grenade once | 1 / 5 / 15 |
| 50 | Full Spectrum | Medal | Win a FIREFIGHT round with confirmed kills from at least three distinct weapon IDs in that round | 1 / 5 / 12 |
| 51 | Breach Specialist | Ribbon | Defeat hostiles with the Warden Breacher | 5 / 30 / 100 |
| 52 | Coil Service | Ribbon | Defeat hostiles with the Lancer Coilgun | 5 / 30 / 100 |
| 53 | Thorn Service | Ribbon | Defeat hostiles with the Thorn Needler | 5 / 30 / 100 |
| 54 | Eclipse Service | Ribbon | Defeat hostiles with the Eclipse Lance | 5 / 30 / 100 |
| 55 | Through the Line | Ribbon | Defeat two hostiles with the same Eclipse Lance projectile | 1 / 5 / 15 |
| 56 | Plate Breaker | Medal | Defeat a robot sentry with a frontal Lancer shot while it is braced | 1 / 5 / 15 |
| 57 | Apex Detail | Ribbon | Defeat Jungle dinosaurs | 5 / 30 / 100 |
| 58 | Through the Reeds | Ribbon | Defeat a dinosaur in tall grass before it emerges | 1 / 5 / 15 |
| 59 | Ambush Reversal | Medal | Defeat a dinosaur within 2.5 seconds of its tall-grass reveal | 1 / 5 / 15 |
| 60 | Second Lift | Ribbon | Defeat a hostile with a shot fired during the first 400 ms of a double jump | 2 / 12 / 35 |
| 61 | Ballistic Detail | Ribbon | Absorb hits with the Ballistic Shield | 5 / 25 / 75 |
| 62 | Hardlight Detail | Ribbon | Absorb energy hits with the Energy Shield | 3 / 15 / 50 |
| 63 | Shield Sidearm | Ribbon | Defeat hostiles with pistol rounds fired while a shield is raised | 3 / 20 / 60 |
| 64 | Damage Denied | Ribbon | Stop damage across both shield types | 50 / 250 / 750 |
| 65 | Last Barrier | Medal | Survive a hit that would have been lethal without your shield | 1 / 5 / 15 |
| 66 | Fixed Defense | Ribbon | Defeat hostiles with a deployed Sentry Gun | 5 / 30 / 100 |
| 67 | Wingman Service | Ribbon | Defeat hostiles with a deployed Sentry Drone | 5 / 30 / 100 |
| 68 | Combined Deployment | Medal | Win a FIREFIGHT round after deploying both a Sentry Gun and a Sentry Drone in that round | 1 / 5 / 15 |
| 69 | Last Belt | Ribbon | Fire the final round from a deployed Sentry Gun | 1 / 5 / 15 |
| 70 | Air Launch | Ribbon | Successfully deploy a Sentry Drone while airborne | 1 / 5 / 15 |
| 71 | Airborne Grenadier | Ribbon | Defeat hostiles with grenades thrown while airborne | 2 / 10 / 30 |
| 72 | Extinction Charge | Medal | Defeat a dinosaur with a grenade blast | 1 / 5 / 15 |
| 73 | Triple Blast | Ribbon | Defeat at least three hostiles with one grenade, counting each grenade once | 1 / 4 / 12 |
| 74 | Broken Guard | Ribbon | Survive a hit that breaks a raised shield | 1 / 5 / 15 |
| 75 | Protected Position | Medal | Win one FIREFIGHT round with both a shield block and a sentry kill during the round | 1 / 5 / 15 |
| 76 | Quarantine Revisit | Ribbon | Win in the rebuilt Space Station FIREFIGHT arena | 1 / 5 / 15 |
| 77 | Ravine Revisit | Ribbon | Win in the rebuilt Jungle Planet FIREFIGHT arena | 1 / 5 / 15 |
| 78 | Freight Revisit | Ribbon | Win in the rebuilt CyberCity FIREFIGHT arena | 1 / 5 / 15 |
| 79 | Archive Revisit | Ribbon | Win in the rebuilt Ancient Planet Ruins FIREFIGHT arena | 1 / 5 / 15 |
| 80 | Revisit Tour | Medal | Complete sets of wins with one win at each of the four rebuilt FIREFIGHT arenas | 1 / 3 / 8 |
| 81 | Station Operations | Ribbon | Win Capture the Flag or Infiltrate and Destroy at the rebuilt Space Station arena | 1 / 4 / 12 |
| 82 | Jungle Operations | Ribbon | Win Capture the Flag or Infiltrate and Destroy at the rebuilt Jungle Planet arena | 1 / 4 / 12 |
| 83 | City Operations | Ribbon | Win Capture the Flag or Infiltrate and Destroy at the rebuilt CyberCity arena | 1 / 4 / 12 |
| 84 | Ruins Operations | Ribbon | Win Capture the Flag or Infiltrate and Destroy at the rebuilt Ancient Planet Ruins arena | 1 / 4 / 12 |
| 85 | Operations Tour | Medal | Complete sets of objective-mode wins across all four rebuilt FIREFIGHT arenas | 1 / 3 / 8 |
| 86 | Automated Hold | Ribbon | Win Survival at a rebuilt campaign arena with at least one sentry kill in the round | 1 / 4 / 12 |
| 87 | Shielded Colors | Ribbon | Personally score a flag capture with your shield raised | 1 / 5 / 15 |
| 88 | Shielded Disable | Ribbon | Finish disabling a terminal with your shield raised | 1 / 5 / 15 |
| 89 | Elite Requisition | Medal | Win a round played entirely on Hard with a confirmed rare-weapon kill in that round | 1 / 5 / 12 |
| 90 | Fast Way Out | Medal | Win Infiltrate and Destroy at a rebuilt campaign arena in 150 seconds or less | 1 / 4 / 12 |
| 91 | Station Field Trial | Ribbon | Clear Space Station with a rare weapon equipped at the exit | 1 / 3 / 6 |
| 92 | Jungle Field Trial | Ribbon | Clear Jungle Planet with a rare weapon equipped at the exit | 1 / 3 / 6 |
| 93 | City Field Trial | Ribbon | Clear CyberCity with a rare weapon equipped at the exit | 1 / 3 / 6 |
| 94 | Ruins Field Trial | Ribbon | Clear Ancient Planet Ruins with a rare weapon equipped at the exit | 1 / 3 / 6 |
| 95 | Field Trials Tour | Medal | Complete sets of Story clears across all four missions with a rare weapon equipped at each exit | 1 / 2 / 4 |
| 96 | Shield Requisition | Ribbon | Purchase a Ballistic Shield or Energy Shield | 2 / 10 / 30 |
| 97 | Rare Ordnance | Ribbon | Buy ammunition for a rare weapon | 3 / 15 / 50 |
| 98 | Support Requisition | Ribbon | Purchase a Sentry Gun or Sentry Drone | 2 / 10 / 30 |
| 99 | Rare Arsenal | Medal | Win a FIREFIGHT round while owning all four rare weapons | 1 / 5 / 12 |
| 100 | Rare Spectrum | Medal | Win a FIREFIGHT round with confirmed kills using at least two different rare weapons in that round | 1 / 5 / 12 |
