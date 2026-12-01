# SPACE COMMANDO Service Record

The player selects one of three local profiles before play. Their Service Record shows the shipped Commando portrait with an inspectable rack of ribbons and medals. The first release includes 50 awards, with three cumulative tiers each.

## Implementation sequence

1. **Profiles and migration.** Give each local slot a stable profile ID and editable name. Scope campaign progress, checkpoints, saved loadouts, FIREFIGHT records, and award data to the active profile. Keep device settings shared. Confirm deletion by profile name. Flush writes and invalidate in-flight run callbacks before switching slots. Import valid `space-commando.campaign` and `space-commando.firefight` records into slot 1 once. Preserve the original keys as recovery copies and prevent reimport after slot deletion. Retain session play with a storage notice if persistence fails.
2. **Achievement tracking.** Use permanent IDs and a declarative catalog. Store exact counters and earned tiers separately from award definitions. Attribute combat awards at confirmed hostile deaths, including the firing stance recorded on a projectile and a unique grenade ID for multikills. Count wins only at final resolution. Protect each kill, round, and campaign completion against repeat events. Track campaign run ID and difficulty history across retries and checkpoint resumes. Backfill only counts or lower bounds provable from migrated saves, with unknown earn dates left unknown.
3. **Service Record UI and release QA.** Use All, Combat, Campaign, FIREFIGHT, Objectives, and Fieldcraft tabs. Show unlocked count out of 50. Keep all awards inspectable with criteria, three thresholds, earned devices, and next-tier progress. Page the gallery and keep the detail view within the viewport. Queue concise award notifications at safe breaks and respect mute and reduced-motion preferences. Validate the art mapping and add compact exports to the existing preload/offline inventory when wiring the UI. Test migration, slot isolation, all three tiers, missing art, mobile orientations, keyboard/touch, offline use, and campaign and FIREFIGHT regressions. Stamp the release with `tools/release.mjs` when gameplay changes ship.

## Award and tier rules

- Thresholds are cumulative for one profile. Award each tier once. If several thresholds are crossed at once, grant all qualifying tiers and display one notification for that award.
- Attach a bronze device at tier 1, silver beside it at tier 2, and gold beside those at tier 3. Mount stars on ribbons and oak clusters on medals. Show explicit tier labels in details.
- Campaign full-clear awards start from a fresh Station run and end after the final mission. Retries and checkpoint resumes keep the campaign run ID. Qualify a run by its lowest played difficulty. Hard also qualifies for lower tiers of difficulty; 18 requires a consistent difficulty throughout. Award 17 qualifies only on Hard mission clears. Award 19 advances once per distinct mission cleared on Hard.
- FIREFIGHT wins count per round, even on a retried seed, with one finalized result per round. Hard-only award 25 requires the whole round to be played on Hard. For a sweep or mode set, use the minimum lifetime wins among its required maps or modes. Frontier covers Arctic Base, Neo Hong Kong, Elf Space Ship, and Human Space Ship. Classic covers the four campaign FIREFIGHT arenas. Award 37 uses the elapsed time shown on the results report.
- A valid pickup must change the relevant inventory or health counter. Track the dedicated Survival intermission health pickup separately. Include its final wave for award 34. Exclude despawns, requeues, friendly targets, test-only actions, and losses from win counters.

## Source art

[PNG source sheets and exact sprite crops](../assets/ui/achievements/source/README.md)

Use the shipped portrait or player sprite for the character display. The award sheets are standalone assets. The game can render built-in silhouettes and tier labels until the artwork is wired.

## 50-award catalog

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
