# SPACE COMMANDO smoke tests

The game ships as static files with no build step. These checks exercise
that build exactly as it's served: from the repository root, at both `/`
and `/SPACE_COMMANDO/` (as on GitHub Pages).

| File | What it is | Needs |
| --- | --- | --- |
| `serve.mjs` | Static server mounting the repo at `/` and `/SPACE_COMMANDO/`, with Range support for media | Node 18+ |
| `node-checks.mjs` | Manifests and image bounds, story data cross-references, media files, layouts and story anchors over edge and random seeds, and the authored campaign missions | Node 18+ |
| `smoke.mjs` | Browser suite: entry paths, story, Armory, saves, keyboard, touch, asset failures, pause, optional throttled perf | Node 18+, Playwright + Chromium |
| `playthrough.mjs` | A bot that plays a FIREFIGHT run (`--mode=firefight`) or an authored campaign mission (Station, Jungle Planet, CyberCity) from the normal entry point (splash, intro, Star Map, Continue, film and opening scene skipped) to the clear, and reports times per room and per pacing segment | Node 18+, Playwright + Chromium |

## Run

```bash
node tests/node-checks.mjs
```

```bash
npm i --no-save playwright && npx playwright install chromium
```

```bash
node tests/smoke.mjs
```

```bash
node tests/smoke.mjs --perf
```

```bash
node tests/smoke.mjs --only=touch,saves
```

```bash
node tests/serve.mjs 8080
```

```bash
node tests/playthrough.mjs --stage=station
```

```bash
node tests/playthrough.mjs --stage=jungle --route=canopy --phone
```

```bash
node tests/playthrough.mjs --stage=cyber --difficulty=hard
```

```bash
node tests/playthrough.mjs --stage=jungle --profile=first-clear --rng=1
```

```bash
node tests/playthrough.mjs --stage=cyber --short --sound=off
```

- `node-checks.mjs` takes about 40 s. Add `--seeds 50` for more random seeds; each stage build costs about 0.8 s. Set `VERBOSE=1` to print every pass.
- `smoke.mjs` takes about 70 s. `--perf` adds a throttled startup and frame-pacing report, and `--list` prints the group names.
- `serve.mjs` serves the game for manual play at http://localhost:8080/ and http://localhost:8080/SPACE_COMMANDO/.

Both scripts exit non-zero on any failure. `smoke.mjs` starts its own server on a free port.

The browser suite changes nothing on disk. It adds one test hook to the copy of `index.js` it serves to the browser, exposing the game's scope as `window.__ev` so it can set up states and read results.

- `playthrough.mjs` plays every branch of the stage's mission unless `--route=` names one (a `branches` id in missions.js). Each run takes 2–6 minutes. `--profile=first-clear` gives the handicapped bot (see the file header), `--portrait` or `--phone` emulate a Pixel 5 in portrait or landscape, and `--save=old` resumes a pre-authored checkpoint. A run fails if it doesn't clear, logs a script error, meets an enemy off the stage's registry entry, or meets a spawn outside an authored encounter. Add `--debug` for the bot's room trail and the final encounter state.

## Authored missions (node checks)

All four campaign stages (Station, Jungle Planet, CyberCity, Ancient Planet Ruins) name a `mission` in story.js. For each one, the node checks build the mission from missions.js with full validation and check:

- at every gate phase, over the directed movement graph with that phase's doors shut and only safe moves (no jump that needs more than 77 of the 91 units of rise, or less than twice the take-off slack), each required anchor is reachable from everywhere the player can stand. That means the start, every earlier anchor and every same-phase anchor (so either order works, and a required backtrack exists, as between the two Ruins terminals), plus each checkpoint mark reachable then. After the last phase, the exit is reachable from all of them;
- checkpoint spawns (the anchors of checkpoint steps and the marks) stand on a surface, clear of solids, of the doors still shut there and of every lock, and not on an encounter entry;

- start → exit route, ladders, headroom, no softlocks, and every room, anchor and encounter entry reachable;
- every story anchor placed by name and reachable in its phase;
- each door's solid filling its connector;
- each story door blocking when shut and reaching when open, with the Station service shortcut shorter open than shut;
- each room's encounter locks sealing the way on;
- each branch alone reaching the rejoin room, and both branch entrances shut making it unreachable;
- an idealized escape run from the console against the countdown, which must use under half of it (Station);
- enemy eligibility: every roster family is on the stage's allowlist, each encounter draws only from its room's list, and the dinosaurs get a run of their minimum length at an entry of every set they're in;
- story wiring: trigger zones, checkpoint marks and the four pacing segments resolve.

Also:

- **Strict mode fails loudly.** Two probe missions confirm it: a required step 6 units short of the full jump rise, and an anchor in mid-air, each throw; an easy step passes. The game does the same at runtime: a mission missing a required anchor throws, and the stage falls back to the generated path from its entry instead of moving the objective.
- **One enemy registry.** `SpaceStory.ENEMIES` in story.js lists each stage's families for every spawn path. The node checks confirm all four stages have one, and that dinosaurs, police and thugs stay on their own stage.

## Campaign playthrough times

**Design estimates.** These are for an active first clear on Normal: about 15 minutes per mission, with 12–18 as the playtest target band. They are budgets, not measurements:

| Mission | Segments (minutes) |
| --- | --- |
| Station | ingress 3 · investigation 4 · engineering 5 · extraction 3 (the 75 s countdown) |
| Jungle Planet | landing 3 · traversal 4 · facility and relay 5 · extraction 3 |
| CyberCity | entry 3 · bypass 4 · impound 5 · launch 3 |
| Ancient Planet Ruins | entry 3 · twin power routes 5 · archive and uplink 4 · extraction 3 |

**Measured runs.** These come from `playthrough.mjs` on Normal, counting active play only (films, scenes, menus and pauses excluded). Segments are listed in the order of the table above.

First-clear profile:

| Mission · route | Desktop 1280×720 | Phone landscape 844×390 | Phone portrait 390×844 |
| --- | --- | --- | --- |
| Station · crawlway | 8:09 (2:25 · 2:53 · 2:09 · 0:42) | 8:03 | 8:26 |
| Station · catwalk | 8:13 (3:36 · 1:40 · 2:13 · 0:43) | — | — |
| Jungle · ravine floor | 8:46 (0:58 · 3:33 · 2:32 · 1:44), 1 death | — | — |
| Jungle · canopy | 7:29 (0:58 · 2:08 · 2:40 · 1:44), 1 death | 7:28, 1 death | 6:27, 1 death |
| CyberCity · utility tunnel | 6:32 (1:52 · 1:15 · 1:56 · 1:29) | — | — |
| CyberCity · neon roof | 6:30 (1:54 · 1:11 · 1:56 · 1:29) | 6:31 | 6:24 |
| Ruins · lower tunnel first | 8:22 (2:11 · 3:31 · 1:48 · 0:51) | 8:10 | 8:06 |
| Ruins · pillared gallery first | 8:05 (2:10 · 3:25 · 1:41 · 0:49) | — | — |

Expert profile, desktop:

| Mission | Route | Time |
| --- | --- | --- |
| Station | crawlway | 4:20 |
| Station | catwalk | 4:16 |
| Jungle | ravine floor | 6:54 |
| Jungle | canopy | 4:32 |
| CyberCity | tunnel | 6:24 |
| CyberCity | roof | 6:23 |
| Ruins | tunnel first | 7:26 |
| Ruins | gallery first | 7:38 |

The expert Station times are a bot artifact, not a lower bound. That bot ran short of reserve ammo on the quarantine deck, so later locks opened on their "no ammo" release (see each run's `locks` line). The first-clear profile, which takes drops while it pauses, fully clears every Station room.

From old saves (first-clear, a pre-authored checkpoint at the first checkpoint step, played to the clear):

| Mission | Resumed at | Time |
| --- | --- | --- |
| Station | analyst | 4:57 |
| Jungle | relay | 2:17 |
| CyberCity | terminal | 3:07 |
| Ruins | terminal B | 2:30 |

The Station escape left 0:31–0:38 of the 75 s countdown in these runs. The idealized run in the node checks uses 33 s.

**Reading the numbers:**

- The first-clear profile is a bot with handicaps; it does not stand in for people. It doesn't learn a level, read captions, get lost or panic. It rarely dies (0–1 deaths per run), and it took almost no damage in CyberCity and the Ruins.
- Its runs land at about 6.5–9 minutes, short of the 12–18 band. Getting there took raising every untimed room's encounter budget (the escape countdown, upload and uplink keep their timing), plus objective lockouts in Station, CyberCity and the Ruins and holds on the Jungle and CyberCity exits.
- Pushing further with enemy counts alone would mean 200–300 kills per mission. Whether real first clears already reach the band, or the missions need more rooms, needs a human playtest on Normal.
- Locks and lockouts release after 1.5× the room's budgeted fight time plus 30 s (at least 100 s). A Jungle extraction of exactly 1:44 means the hauler's hold timed out because the bot couldn't clear the gantry's rangers. A person can climb and jump-shoot them.

## FIREFIGHT

FIREFIGHT is a repeatable wave-survival mode. It lives in firefight.js (the data and pure functions) and index.js (the wave director, HUD and results).

**Node checks.** For each destination:

- **Safe arena:** the known-safe arena validates. That covers the mission validator's route, ladders, headroom and softlock checks, plus the arena checks: a floor route and an upper route spanning the arena, a loop (floor ladders at least a bay apart), a start with no lane within 420, at least three lanes on both sides, and a reachable recovery point.
- **Seeds:** 31 seeds, including 0, 2³¹−1, 2³¹ and 2³²−1, each give a passing arena. All passed on the first try, in 150–220 ms each.
- **New Map variation:** 31 distinct layouts from 31 seeds.
- **Determinism:** the same seed reproduces the geometry and each difficulty's scheduled roster. Another seed reorders the roster.
- **Waves:** five waves drawn only from the stage's registry entry, at every difficulty. They escalate and the last is the finale. Difficulty scales the counts.
- **Kit:** a standalone kit of known weapons.
- **Bounded retry:** with every generated arena failing, the build gives up after six attempts and returns the safe arena.

**Browser suite (`--only=firefight`):**

- **Unlock gates:** the native Star Map buttons, checked for all four destinations. A cleared stage opens. An unlocked but unbeaten one stays locked, says why, and does nothing when activated. With nothing cleared, even Station is locked.
- **Entry:** no story, film or objectives. The run starts on the destination's own kit.
- **Won run:** all five waves clear. The results show waves cleared, time, seed and best, with Retry Same Map, New Map and Return to Star Map.
- **Lost run:** "Overrun", with the waves cleared.
- **Storage:** the campaign save is byte-identical after a won and a lost run. Bests live under `space-commando.firefight`.
- **Retry Same Map:** the same seed, geometry and roster, a fresh kit and wave 1. **New Map:** a new seed and a different arena.
- **Seeds:** 0, 1, 2³¹−1, 2³¹, 2³²−1 and a large seed each start on their own arena.
- **Pause:** Escape freezes the run clock and enemies, Retry Same Map is offered, and Resume continues. A hidden tab pauses too.
- **Spawn failure:** with every lane blocked, each opponent is retried for 15 s and then given up, and the wave ends instead of hanging.
- **Despawns:** an opponent despawned without a kill is not waited for. One that gives up its slot goes back to the queue.
- **Roster scope:** on all four destinations, only registry families spawn, never above the alive cap, and nothing spawns outside the director.
- **Missing assets:** without the jungle's sheets, every wave shrinks safely and the run still ends, with no Station enemies. The arena draws without its environment atlas.
- **Touch:** portrait 390×844 and landscape 844×390, from a waypoint tap, through FIREFIGHT and a run, to Return to Star Map. The button is at least 44 px tall.
- **Subpath:** from `/SPACE_COMMANDO/`, Campaign, Quickplay and FIREFIGHT all start from the Star Map, with every request under the mount.

**Measured runs.** These come from `playthrough.mjs --mode=firefight --profile=first-clear`, counting the active run clock (the intro countdown and restock pauses included; menus excluded):

| Destination | Normal (seed 1, seed 2) | Hard (seed 3) |
| --- | --- | --- |
| Station | 3:30, 3:31 | 3:59 |
| Jungle | 3:27, 3:09 | 3:13 |
| CyberCity | 4:08, 4:29 | 3:42 |
| Ruins | 2:57, 3:19 | 3:05 |

Jungle on seed 4 in phone portrait took 2:29.

All of these were wins with no deaths. The bot also requeued 4–16 opponents per run, and gave up at most one. FIREFIGHT has no design time budget: the five waves are a tunable start in firefight.js.

## Title menu and FIREFIGHT setup

The title lists **Story mode**, **FIREFIGHT**, Settings and Credits. Story mode opens the campaign Star Map, which is unchanged: Continue, Quickplay and the map's own FIREFIGHT button all work as before. FIREFIGHT opens a single-player setup screen.

- **Destination:** the four destinations. Moving onto one previews it. A destination opens once its stage is cleared in the campaign, the same rule as the Star Map. A locked one says so on the preview ("Clear CyberCity in the campaign to open its arena.") and in the status line, and Start is disabled.
- **Preview:** the destination's shipped art: the Station's four parallax plates stacked, and the planets' level backdrops. It is captioned "Representative of the <destination> arena", because the layout is seeded fresh each run. If the art fails to load, a labelled stand-in ("Jungle Planet · preview unavailable") takes its place and Start still works.
- **Game type:** Survival Waves (5 waves), Capture the Flag (first to 3) and Infiltrate and Destroy (3 targets), all playable. A type is chosen with Enter or a tap, so walking past one never changes it, and Start names the choice ("Infiltrate and Destroy · Jungle Planet").
- **Start and Back** stay in the footer. Back (or Escape) returns to the title with focus on FIREFIGHT. A run started here offers **FIREFIGHT setup** on its pause menu and results screen, which returns with focus on Start and the same choices. A run started from the Star Map still offers Return to Star Map.
- **No scrolling:** both views show side by side on a wide screen and stacked on a narrow one when that fits. Otherwise they become Destination and Game type tabs, and the destination rows page under a fixed preview. On a phone on its side, the preview sits beside the rows with a short caption.

**Browser suite (`--only=ffsetup`):** menu order and the Story mode path. On desktop, by keyboard: every destination's preview art loads and is captioned, locked destinations explain themselves and Start does nothing, picking a type names it on Start, Back restores focus, and Survival launches and returns from the results to setup with the campaign save untouched. The same checks run with the Jungle backdrop blocked. On phones (390×844 and 844×390), by touch: tabs, everything on screen with 44 px targets and nothing scrolling, picking Capture the Flag, a destination pick, a Survival run, the return to setup, and Back.

## FIREFIGHT game types: Capture the Flag and Infiltrate and Destroy

All three types share FIREFIGHT's foundation: the seeded arena (the same arena Survival gets for the seed), the spawn director (fair lanes, the alive cap, only the destination's registry families, sheets that are still loading wait) and the round lifecycle (a 3 s opening countdown, play, a result screen with Retry same map, New map and the way back). Each type has its own objectives, rules, HUD and results. Setup is single player.

**Survival Waves** is unchanged: five scheduled waves with a restock between them. You win by clearing the last wave and lose if you go down.

**Capture the Flag** (`firefight.js` `RULES.ctf`):

- **Bases.** Your base and flag are at the start. The hostile base and flag are on the floor at the far end of the arena, at least 900 px away. The floor is the route every hostile family can walk: they climb ladders and drop, but don't jump between platforms.
- **Capture.** Touch their flag to take it. Carry it onto your base while your own flag is home and that's a capture. If your flag isn't home, the HUD says it must be home first.
- **Defenders** (2/3/4 by difficulty) hold posts on the routes into their base: ladder heads and feet nearby, the floor approach from your side, then the base itself. They come for you when you're within 380 px of their post, within the chase cap. They also take a dropped flag of theirs home by touching it.
- **Interceptors.** While you carry their flag, up to 1/2/2 hostiles pursue you: defenders first (the nearest), then fresh ones from the lanes nearest your base if no defenders are left. The rest keep holding. When the flag leaves your hands, interceptors go back to defending.
- **Raiders** (1/2/2) come in from the lanes on their side. Their runs start one at a time, 6/4.5/3.5 s apart, while the others wait where they entered. One takes your flag by touch and runs it to their base, and the rest escort it. That scores for them if their own flag is home.
- **The chase cap** (`RULES.CHASE_CAP`, 2/3/4). At most this many objective hostiles leave their post or route to chase you at once. Interceptors and hunters count first, then the most urgent and nearest of the rest. This applies to Capture the Flag and Infiltrate and Destroy.
- **Refills.** Downed defenders come back after 9 s and raiders after 12 s.
- **Drop.** A raider downed while carrying drops the flag where it falls. You drop their flag after taking 40 damage while carrying it.
- **Recovery.** Touch your dropped flag to send it home at once. A raider touching it picks it up again. You can pick their dropped flag back up by touch.
- **Return.** Any dropped flag left alone for 20 s goes home by itself.
- **Objective runners vault low cover**, as zombies and aliens do. A raider on its way to a flag keeps moving while it shoots.
- **Win:** 3 captures, or ahead when the 5-minute clock runs out.
- **Loss:** the raiders reach 3 captures, you're level or behind at time, or you go down.
- **HUD:** the score ("You 1 – 0 Raiders · first to 3"), both flags' states with direction and distance ("Their flag: dropped ◀ 12 m · returns in 14 s", "Your flag: stolen ▶ 30 m"), and the clock. The top tag reads FLAGS 1–0. Bases are lit floor strips labelled YOUR BASE and THEIR BASE. Flags are cyan (yours) and red (theirs) on poles, riding on a carrier's back. An edge arrow points to the current objective when it's off screen.

**Infiltrate and Destroy** (`RULES.infiltrate`):

- **Targets.** Three terminals on the far side of the arena, nearest first, at least 300 px apart and 380 px from the start. They change height where the arena allows.
- **Disabling.** Only the next terminal can be disabled. Press Use (E, or the on-screen Use button) at it to start a 3 s disable. A hit, or leaving its range, interrupts the disable and its progress is lost.
- **Guards** (1/2/2 per terminal) hold posts near their terminal. They come for you when you're within 340 px, within the chase cap. The guards of the terminal you're disabling press in first.
- **Rotation.** Once their terminal is down, its guards rotate to the next active terminal's posts. After the alarm, every guard rotates to the approaches to extraction (`extractPosts`, placed and validated with the other objectives).
- **Hunters** come in from the lanes every 30/24/18 s, and every 9 s after the alarm.
- **Extraction** is on the floor near the other end of the arena, so the run crosses it twice. It stays locked until all three terminals are down.
- **Win:** reach extraction once it's open.
- **Loss:** you go down, or the 6-minute clock runs out.
- **HUD:** "Target 2 of 3 · disable the terminal", the terminal's direction and distance, the Use prompt, then "Disabling 64% · stay at the terminal" with a bar, and finally "Extraction open · get out". The top tag reads TARGET 2/3, then EXTRACT. The next terminal glows amber, later ones are grey, and finished ones read OFFLINE. Extraction is a beacon, grey while locked and green when open.

**Placement and fallback.** `placeObjectives` puts every base, flag, post, terminal and extraction point on a surface the player can reach from the start and come back from (robust edges both ways). Each sits clear of ladder feet, cover and the arena edges. `checkObjectives` verifies this independently. If a seed's placement fails, the build tries derived seeds as for a failed arena. If those fail too, it uses the destination's known-safe arena with its own placement. As a last resort it places everything on the floor (`floorObjectives`), which validates on every safe arena.

**Retry and records.** Retry Same Map keeps the destination, type and seed: the same arena and objectives, with the score reset. New Map keeps the type and rolls a new seed. Records are kept under `space-commando.firefight`, never in the campaign save. Survival's stay under `stages`, where they always were. Capture the Flag and Infiltrate and Destroy keep their own records per destination under `types.ctf` and `types.infiltrate`: runs, wins, best captures or targets, best margin, fastest win.

**Node checks:**
- For each destination and type, 24 seeds (including the edge seeds) place objectives on reachable routes, the same arena Survival gets.
- The safe arena's placement and the floor fallback validate.
- A base in mid-air and a terminal off any surface are reported unreachable.
- With no placement reachable, the build falls back to the safe arena with the floor placement.
- The same seed and type give the same objectives.
- Rosters stay inside the registry.

**Browser suite (`--only=ffmodes`):**
- **Capture the Flag:** setup, roles and HUD; the "must be home" rule and recovery by touch; the 40-damage drop, re-pickup and 20 s return; a raider steal (HUD "stolen"), its drop when downed and your return; a loss by three raider captures; Retry Same Map and New Map; a win by three captures; ahead or level at time; going down; pause.
- **Infiltrate and Destroy:** setup and HUD; Use only at the next terminal; the prompt and progress; interruption by a hit and by leaving; extraction locked until all three are down, then the win; guards leaving and returning to posts; the time and death losses; Retry Same Map.
- **Records:** records by type, with the campaign save byte-identical.
- **Phones:** all three types on 390×844 and 844×390 by touch, from setup through the HUD in view, the Use button at a terminal, the results and Retry same map.

## FIREFIGHT maps and Arctic Base

**The map registry** (`firefight.js` `MAPS`, `MAP_IDS`):

- **Campaign destinations:** Space Station, Jungle Planet, CyberCity and Ancient Planet Ruins keep their stage ids as map ids, so their arenas, unlocks (a campaign clear), records and saves are unchanged.
- **Standalone maps** open from the start for playtesting. Each declares its name, preview, rooms, seed variation, art (environment level, prop set, paintings, parallax, wisps), audio (music, exterior and interior beds, an objective cue), kit, enemy pool (existing ids) and waves.
- **Host stage:** a standalone map plays on a host stage, whose roster, sprite sheets and level music it borrows. Arctic Base is hosted by the Space Station (Sentries, Breach Infantry, the Station level music).
- **Wiring:** the map id is threaded through the setup screen, the preload gate, the arena build (`FF.build(mapId, seed, …, type)`), the HUD, the results, Retry Same Map (same map, type and seed), New Map (same map and type, new seed) and the records (`space-commando.firefight`, keyed by map id beside the destinations).
- **Setup screen:** lists the maps in registry order, with the existing viewport-only tabs and pages. Switching tabs keeps the picked destination and type; before, tapping the Destination tab on a phone re-picked its first row.

**Arctic Base** (`ARCTIC`, `arcticMission`) is an authored outpost, 4000 wide, read left to right:

| Room | Combat space | Art |
| --- | --- | --- |
| Tundra approach | An exposed snowfield with seeded fence cover; a short exterior ledge by the outpost wall starts the upper route | The tundra painting, fading above its horizon into the far-mountain, mid-outpost and near-framing parallax; animated snow wisps |
| Cargo intake | The cargo door: the floor passes under its lintel (88 of headroom), a choke point. The blast-door leaf stays open, so nothing moves. The upper loading gallery runs over the door. The resupply station is Survival's start and recovery point | Cargo-intake painting; door frame and leaf; resupply station, lockers, sled |
| Generator hall | The floor route past the generators, the service catwalk around them and a high maintenance deck | Generator-hall painting; battery cabinets, heater, pipes, radiator steam, ceiling strip |
| Radar control and extraction | The raised control deck and the radar platform above it; the extraction airlock at the far end | Radar painting; radar dish, sample rack, floodlight, airlock panel |

- **Routes:** the upper and lower routes meet at six ladders and at the drops off the ledge and deck ends.
- **Seed variation:** fence and cover sockets, the live lanes (exterior, gallery, interior) and a cargo ladder vary by seed, as do the objective sockets. The rooms, their order and their routes never change.
- **Fallback:** `MAPS['arctic-base'].safe(type)` is a validated authored layout, used if every seed attempt fails.
- **Modes:**
  - **Survival:** starts by the cargo intake's resupply station (the restock medkit lands there). It uses exterior lanes on the snowfield and gallery lanes on the upper routes.
  - **Capture the Flag:** your base is on the tundra (one of two sockets) and theirs at the radar end (two sockets), about 3700 apart.
  - **Infiltrate and Destroy:** guarded terminals in the cargo intake, the generator hall and radar control (a socket of each, by seed), then extraction at the airlock.
  - All three run under the existing director and validators: waves, spawn clearance, pickups and objective checks.
- **Art and audio:**
  - **Combat surfaces** (snowy exterior deck, interior grating, catwalks, cover) come from the packed terrain atlas with a lit lip. The scenery (paintings, parallax, props) sits behind a veil.
  - **Wisps** drift in a band above the combat lane (130–330) and stop under reduced effects.
  - **Music:** the Station level music, through the existing mixer.
  - **Ambience** (`combat-audio.js` `setAmbience`): synthesized wind outdoors and generator hum with fan whir indoors. It is quiet, goes through the effects level, and is off with Sound effects Off, paused, on results, on retry until play resumes, outside FIREFIGHT and in a hidden tab.
  - **Radar cue:** `radar-ping`, a synthesized story cue, sounds on a terminal down, a capture and a held wave.
- **Runtime assets** (`python3 tools/pack-art.py --only=arctic`): 11 compact WebP files, about 0.8 MB, against about 19 MB of source PNGs.
  - The four rooms at 1280×720, the three parallax layers at 1280×427 and the 960×540 preview.
  - A wisp strip, and the terrain and prop atlases cut from the source sheets' alpha components.
  - They are listed in `assets/environments/manifest.json` (level `arctic-base`, set `arctic-props`). They form their own `arctic-base` preload group in the runtime inventory, so the service worker caches them for offline play, and they resolve under the base path like every other asset.

**Node checks:**
- The registry: the destinations under their ids; Arctic Base's declared fields; its pool and waves inside its host's roster.
- All three types × 28 seeds validate with fixed room identity and varying layouts, and each type's authored fallback validates.
- The cargo door choke and that no moving door exists; the upper route and its ladders; Survival's start, resupply and lanes; the CTF bases at opposite ends; one Infiltrate terminal per room, then extraction.
- A legacy arena is unchanged, and the inventory group is compact.

**Browser suite (`--only=arctic`):**
- Setup: open without a campaign clear, with its own preview.
- Survival from the title by keyboard: map, host, environment, four painted rooms, start by the resupply station, a wave of Sentries and Breach Infantry, the restock at the resupply station.
- Ambience by room, paused and with Sound effects off.
- Results, Retry Same Map and New Map, and records under `arctic-base`.
- Capture the Flag and Infiltrate by click, with their sockets.
- A legacy arena (the Space Station) from the same screen.
- Touch on a 390×844 phone.
- A blocked preview and a blocked room painting: the stand-in caption, a plain room and no errors.

**Bot:** `playthrough.mjs --stage=arctic-base --mode=firefight --type=survival|ctf|infiltrate`. Seeds 1 and 2, each retried, won all 12 runs with no errors or duplicate drops.

## FIREFIGHT end-to-end QA (the bot through the setup screen)

`playthrough.mjs --mode=firefight --type=survival|ctf|infiltrate` starts a run from the title's FIREFIGHT setup screen (destination, game type, Start). The bot then plays the objective:
- **Capture the Flag:** their flag, then your base; your own flag first whenever it's out.
- **Infiltrate and Destroy:** the next terminal, Use, holding through the disable; then extraction.

It still fights what it meets. `--retries=N` replays each result with Retry same map. Each run's line reports the type, result and reason, the score or targets, interruptions, elf dodges, the chase peak against its cap, and duplicate drops (a defeat paid twice).

**Matrix run for this release** (first-clear profile, desktop):

| Matrix | Runs | Result |
| --- | --- | --- |
| Normal, seeds 1 and 2, × 4 destinations × 3 types, each retried once | 48 | All finished. 47 won; 1 lost (Ruins Capture the Flag seed 1, downed). |
| Hard, seeds 3 and 4, same grid, retried once | 48 | All finished and won. Chase peak ≤ 4 (the Hard cap). |
| Normal, seed 5, same grid, retried once, after the stalemate fix | 24 | All finished. The Ruins Capture the Flag lost both times (downed); the rest won. |

- **No script errors and no stuck bots** in any run.
- **No duplicate drops.** An early report of them came from the bot's own hooks being installed twice on a retry; the hooks now go in once per page.
- **Elf dodges** fired in the Jungle and Ruins runs (up to 11 in a run).
- **Retry Same Map** kept the type and seed every time.

**Idle runs** (no input after Start) found one blocker, now fixed:

- **The blocker:** with the player standing between the start bay's barricades, an all-ranged roster (the Ruins: dark elves and Sentries) could never land a hit. A Survival round there never ended, and an Infiltrate round could only run out its clock.
- **Hunters' reserved slots:** posted guards on Normal (2 × 3 terminals) filled the alive cap, so hunters never entered. Hunters now keep 2 slots above the cap, and interceptors 1.
- **The stalemate rule** (`ffPress`): when the player hasn't been hit for 8 s, wave opponents, hunters and interceptors walk in on the player's spot, vaulting cover. Fire that reaches them stops it.
- **After the fix:** every type ends from idle. Survival ends downed in about 0:30–2:10. Capture the Flag ends with raiders taking 3 flags in about 2:30–3:10. Infiltrate ends downed in about 1:10–3:50.
- **Regression check:** the smoke check "FIREFIGHT stalemates" in `--only=ffmodes`.

## Enemy tactics and drops by family and game type

Each family now has one clear thing to learn: a tell, what it does, and the window that follows. Every attack still needs sight, range, the camera view and the end of spawn grace to start. It still counts against `THREAT_CAP` and the attack stagger, and checks again as it resolves. All values are in `index.js`.

**Dark Elf** (`EXPANSION['jungle-dark-elf']`)

- **Tougher and faster:** health 3 → 6 and speed 1.05 → 1.4. It vaults low cover (hop −6.4) and leaps up ladders at 4.2 px per tick (down at 3.2), against 1.2–1.7 for the others. It uses the same ladder edges the navigation already has, so it never takes a route the navigation doesn't know.
- **Evasion** (`dodge`). It reacts to a player round it can see coming:
  - **What triggers it:** a round on its level, from in front, within 420 px, while the elf is on screen.
  - **When it can't:** the round must be far enough out that the leap can clear it (8 ticks of tell plus 9). It also needs 78 px of headroom, its feet on the ground, no lance already fired, and the end of spawn grace.
  - **Tell:** a 120 ms crouch (a violet flare and a rising chevron).
  - **The leap:** high (vy −6.8, about 90 px), drifting back away from the shot if the floor carries on behind.
  - **Recovery:** on landing, 700 ms with no attack and no dodge (it flickers dim).
  - **Cooldown:** 3.8 / 3.0 / 2.4 s by difficulty from the start of the dodge.
  - **Lance:** a lance still winding up is abandoned.
  - **Counter:** bait the leap with one shot, then land the follow-up during the recovery or cooldown. Up close (inside about 145 px for the rifle) or under a deck, it can't dodge.

**Dinosaur** (`EXPANSION['jungle-dinosaur']`)

- **Health:** 7 → 9.
- **Close bite** (`bite`). Within 44 px it bites instead of pouncing:
  - **Windup:** the clip's 440 ms windup, then the jaw held reared back another 200 ms under a red flare. That's over 600 ms to read.
  - **Damage:** 13 (11 / 13 / 15 by difficulty), with a 24 px knockback.
  - **Recovery:** 750 ms, exposed.
  - **Pounce landing:** now bites for 12 (it was 9). The airborne jaw stays at 9.
- **Exposed** (after a landing or a bite). Hits land by weapon: pistol 1.25×, rifle 1.5×, laser 2×, grenade 2×, shotgun 2.25×. Before, every weapon did 2×. Distance and the heavy weapons are the answer: step out during the tell and punish the recovery with the shotgun or laser.

**Sentry** (`robot`, `RANGED.robot`)

- **Health and weight:** health 4 → 10, speed 0.85 → 0.72, and no knockback from any hit.
- **Frontal plating:** hits from the front land at 0.5×, and at 0.35× while it braces (a brighter plate). Hits from behind skip the plating, and so do grenades. Plated hits throw grey sparks and an "ARMOR" callout, at most every 1.2 s.
- **Vent:** after each bolt it vents for 1.1 s. An orange glow shows behind it, and every hit lands at 1.5×. That's the timing window.
- **Pressure:** each bolt shortens its range by 40 px, down to 130, so it walks in deliberately.
- **Counter:** wait out the brace, punish the vent, or flank it from behind. With the pistol, a frontal hit lands 1.5, a vented hit 4.5.

**Unchanged:** Breach Infantry, Phase Echo, Ravel Scout, thug and police behave as before. Their numbers are pinned by the `combat` and `airjump` tests.

**Drops by family and game type** (`FAMILY_DROPS`, `MODE_DROPS`)

Every family now rolls its own row. The expansion families no longer borrow another family's economy.

| Family | Gold | Ammo (Normal) | Ammo table | Pack size | Health chance | Health pack |
| --- | --- | --- | --- | --- | --- | --- |
| Breach Infantry, thug | 4–7 | 62% | pistol / rifle | 1× | 1× | 5 |
| Phase Echo | 6–10 | none | — | — | 1.25× | 5 |
| Ravel Scout | 5–9 | 66% | shotgun / … | 1× | 1× | 5 |
| Police | 5–8 | 72% | rifle / laser | 1× | 1× | 5 |
| **Sentry** | **7–11** (was 5–8) | **85%** (was 72%) | rifle / laser | **1.5×** | 1.25× | **10** |
| **Dinosaur** | **8–12** (was 5–9) | 70% | shotgun / … | 1× | **1.5×** | **10** |
| **Dark Elf** | **7–10** (was 5–8) | 72% | rifle / laser | 1× | 1× | 5 |

- **Difficulty:** Easy is +0.08 ammo chance and Hard −0.08. `GOLD_SCALE` and `AMMO_SCALE` are unchanged, and so is the base health chance (22 / 16 / 10%).
- **Game type multipliers** (gold / ammo / health):
  - Campaign and Quickplay: 1 / 1 / 1.
  - Survival Waves: 0.85 / 0.9 / 0.6 (it restocks between waves).
  - Capture the Flag: 0.9 / 1.15 / 1.3 (no restocks, long runs).
  - Infiltrate and Destroy: 1 / 1.1 / 1.15.
- **What doesn't change:** ammo is still rolled only for weapons you own or the next one you can buy. Drops land on surfaces you can reach (`dropSurfaces`). A defeat credits one reward however many hits arrive at once (five shotgun pellets: one defeat, one gold drop).

**Measured runs.** These use `playthrough.mjs --profile=first-clear --rng=1` on Normal, and FIREFIGHT Survival on seeds 1 and 2, before → after.

A first tuning (elf 8 HP at speed 1.5, gold 9–13 / 9–14 / 8–12) made the Jungle ravine route too hard: 2 deaths to elf lances, 224 damage taken, and the rifle ran dry. It also raised Ruins gold per kill by 50%. It was pulled back to the values above before these numbers were taken.

| Run | Kills | Damage taken | Deaths | Gold/kill | End gold | Lock releases |
| --- | --- | --- | --- | --- | --- | --- |
| Station crawlway / catwalk | 129 / 106 → 127 / 109 | 11 / 9 → 8 / 11 | 0 → 0 | 6.34 / 6.16 → 6.44 / 6.48 | 436 / 480 → 423 / 516 | 0 → 0 |
| Jungle ravine / canopy | 40 / 57 → 43 / 55 | 56 / 136 → 47 / 128 | 0 / 1 → 0 / 1 | 5.85 / 5.75 → 7.93 / 7.75 | 27 / 76 → 8 / 1 | timeout 1 / 0 → 2 / 0 |
| Ruins tunnel / gallery | 101 / 101 → 105 / 104 | 8 / 24 → 24 / 8 | 0 → 0 | 5.91 / 5.72 → 7.59 / 7.45 | 696 / 682 → 745 / 765 | 0 → 0 |
| FIREFIGHT Ruins s1 / Jungle s2 | 40 / 33 → 40 / 33 | 32 / 0 → 22 / 37 | 0 → 0 | 5.75 / 5.73 → 7.55 / 8.06 | won / won | — |

- **Fights take more shots where the tough families are:** Station 390 → 425, Ruins 544 → 704. Kills and clears hold.
- **The Jungle ravine** needs one more emergency lock release than before: evasive elves stretch the fight.
- **Gold per kill** rises 25–35% on the Jungle and the Ruins, where enemies take about twice the hits. End gold moves less, because the bot spends more in the Armory.
- The FIREFIGHT numbers are from the first tuning (before the pull-back). Survival's 0.85× gold multiplier was already in.
- **Evidence:** all of this is bots and tests. No human has played the new behaviours yet.

**Browser suite:**

- **`--only=tactics`:** the elf's toughness, tell, leap, evasion, recovery and bait-then-punish follow-up; no dodge when too close or under a deck; a lance abandoned for the leap; the ladder leap. The dinosaur's bite windup, damage, exposed recovery, the whiff when you step back, and the per-weapon exposed multipliers. The Sentry's health, no knockback, plating from front, back, grenade and brace, the vent and its window, and pressure. One reward per defeat. Counterplay on phones (390×844 and 844×390) with the real Fire button and move stick: plating against vent damage, baiting the elf's leap and then connecting, and stepping out of the dinosaur's bite.
- **`--only=combat`:** the unchanged families keep their earlier tuning exactly. Every family has its own row, the tough ones pay more, and each game type scales drops as above.
- **`--only=ffmodes`:** defender route posts, interceptors while you carry, staggered raiders, the chase cap, and guard rotation to the next terminal and to extraction.

## Combat and economy tuning

All values live in `index.js` (`RANGED`, `CLOSE_ATTACK`, `THREAT_CAP`, `EXPANSION`, `KILL_GOLD`, `GOLD_SCALE`, `AMMO_DROP_CHANCE`, `AMMO_SCALE`). Each change is one number or flag, so each can be reverted on its own. Every attack still needs sight, range, the camera view and the end of spawn grace to start. Each one checks again as it resolves.

**Close threats** are dodged or punished after a miss:

| Family | Before | Now |
| --- | --- | --- |
| Breach Infantry (`zombie`) | 270 ms windup, a small 2.2 rush | 320 ms windup, then a committed 320 ms rush at 3.6 (about 44 px, enough to reach from its 72 px trigger). A miss leaves it rooted for 720 ms in the lunge's recovery pose. Cover dropped during the windup cancels the strike. |
| Phase Echo (`ghost`) | 310 ms windup | Drifts in at 0.6× speed inside 150 px, then a 440 ms feint windup. After every strike, hit or miss, it backs off for 950 ms and can't attack. |
| Thug (`cybercity-thug`) | Dash from 70 px | Dash from 105 px. A missed dash holds its recovery frame for 650 ms. |
| Dinosaur (`jungle-dinosaur`) | Pounce with a short vulnerable landing | Needs floor under the whole arc and no bulkhead across it (low cover is cleared). The landing stays vulnerable (double damage) for another 600 ms. The pounce is rechecked as it resolves. |

**Ranged threats** are broken by leaving their lane or line of sight:

| Family | Before | Now |
| --- | --- | --- |
| Sentry (`robot`) | 420 ms windup, then roams | Holds its lane (stands still within ±70 px of its range on the player's level). Braces for 560 ms, then stands down for 520 ms after the bolt. A lane left mid-brace fires nothing. |
| Ravel Scout (`alien`) | One 6-damage bolt | A two-bolt volley 200 ms apart (3 + 3, the same total), never from closer than 90 px. Then it repositions for 700 ms. |
| Police (`cybercity-police`) | Holds range | Holds while its lane is open. Once the lane has been blocked for 700 ms it pushes in to 110 px. |
| Dark Elf (`jungle-dark-elf`) | A lance broken by cover retries after 360 ms | Retries after 1500 ms. |

Hit points, projectile speeds and per-hit damage are unchanged. A volley splits its total, and the difficulty steps stay ±2. `THREAT_CAP` allows at most 1, 2 or 3 windups, strikes, volleys or specials at once on Easy, Normal or Hard.

**Kill drops.** The old roll was measured first, with expected values over a seeded sample of 20,000 rolls per family, loadout and difficulty (the smoke `combat` group).

- **Gold:** each family's old range, scaled by `GOLD_SCALE` with unbiased rounding. That is −12% on Normal and Hard on every destination's kill mix. Easy is unchanged.
- **Ammo:** rolled only for weapons the player owns or the next one they can buy (rounds for that weapon bank toward the purchase). Ammo further ahead, like the laser cells the old roll dropped on Station and in the Jungle, is never rolled. The chance is scaled so expected usable rounds are `AMMO_SCALE` × the old roll for that loadout: 0.88 on Normal, 0.95 on Hard (whose old roll was already leaner, so it stays below Normal), 1.0 on Easy.
- **Callout:** the `+DROP` callout now names what spawned, for example `+5G +RIFLE +HP`. Bullet and grenade kills share the same path.
- **Unchanged:** authored caches, initial kits, FIREFIGHT restocks, health drops and shop prices. No reduction stacks on another.

**Measured runs** (`playthrough.mjs --profile=first-clear --rng=1`; FIREFIGHT seeds 1 and 2; before → after). Per run, gold per kill fell 7–17% (about −11% on average). Usable ammo per kill varied −32% to +21% per run (the exact expectation is −12%).

| Run | Gold/kill | End gold | End rifle rounds | Emergency lock releases |
| --- | --- | --- | --- | --- |
| Station crawlway / catwalk | 6.82 / 7.07 → 6.35 / 6.39 | 674 / 774 → 528 / 622 | 82 / 79 → 75 / 94 | 0 / 1 → 0 / 1 (timeouts) |
| CyberCity tunnel / roof | 6.01 / 6.12 → 5.37 / 5.46 | 586 / 637 → 471 / 578 | 123 / 171 → 90 / 109 | 0 → 0 |
| Ruins tunnel / gallery | 6.60 / 6.39 → 5.76 / 5.84 | 670 / 654 → 618 / 572 | 255 / 300 → 250 / 230 | 0 → 0 |
| Jungle, 3 seeds × 2 routes | 6.6–7.1 → 5.5–5.9 | ravine 3–74, canopy 119–384 → ravine 0–8, canopy 22–305 | — | 3 → 1 timeouts in 6 runs |
| FIREFIGHT CyberCity / Ruins / Jungle | 5.9–6.7 → 5.1–5.9 | all won 5/5 | 110–350 → 98–290 | — |
| Station Hard crawlway | 7.19 → 6.30 | 787 → 573 | 93 → 95 | 1 → 1 (no ammo) |
| Jungle Hard canopy, 3 seeds | 6.4–6.9 → 5.8–6.0 | 353–425 → 363–385 | 100–162 → 103–166 | 0 → 0 |

Station, CyberCity and the Ruins repeat exactly with the same `--rng`. Jungle runs vary from run to run even with a fixed `--rng`, because expansion sprites load at different times. Its rows span three seeds.

- **Hard ravine-floor:** the first-clear bot death-looped here (15 retries) on the ravine's dinosaurs. Resolved by a local pounce tuning; see Hits and the ravine tuning below.
- **Expert profile on Station:** it never picks up drops, so it still runs dry. Emergency releases stayed at 6 in total (no-ammo releases 4 → 6, timeouts 2 → 0).
- **Arc check:** an earlier arc check that also treated low cover and ceilings as blocking stopped dinosaur pounces at relay-perimeter. That doubled the Hard canopy deaths and added a lock timeout. It now blocks only bulkheads and doors.

**Evidence:** all of this is automated (the smoke `combat` group and the bots above). No human has played the new behaviors yet. Touch and keyboard counterplay rely on existing moves (step back, crouch behind cover, change deck, jump) and the timings above, not on a new input.

## Last-hostile hints, pickups and the supply audit

**The last-hostile hint** (`quotaHint` in `index.js`)

- **When:** a required (quota) fight that is one defeat short and has stalled for 8 s. Stalled means no credited defeat, no hit on its remaining enemies, and none of them in view.
- **What:** the existing status line adds where the last one is, e.g. "ELIMINATE HOSTILES · 22 / 23 · Last hostile: upper deck, ladder to your right". It names the deck (upper, lower or this one) and the way there (a ladder, a drop or a doorway). An up or down chevron marks the ladder or drop.
- **Which enemies:** only the current set's own eligible enemies that are alive, in the room and on a route the player can follow.
- **How often:** once per stall, for up to 6 s. It clears when:
  - the fight resumes (the enemy is hit, a defeat lands, or it comes into view on the player's deck);
  - the gate opens;
  - the player leaves the room.

  A new stall after the fight resumes may hint once more.
- **No hint, existing recovery:** an unreachable enemy, a despawned one (the game's own off-route despawn gives the slot back), or one yet to spawn gets no hint. The existing bounded recovery handles them: requeue, stalled spawns, the lock limit, the no-ammo release.
- **Count:** it only moves through `creditDefeat`. A grenade double kill at one short credits both, and the line never reads past the target ("23 / 23").
- **Unchanged:** FIREFIGHT's wave tracking; it never hints.

**Pickups**

- **Silhouettes:** each type draws on its own plate shape, readable without colour.

  | Type | Plate |
  | --- | --- |
  | Ammo | upright capsule (the cartridge icon, with its colour band at the foot) |
  | Health | 12-corner cross |
  | Gold | round coin |

  The tinted rim follows the shape. Plates grow to at least 18 CSS px on screen, since a 14-unit pickup is only about 12 px in phone portrait; the pickup's box is unchanged. Reduced effects: no bob or pulse.
- **Gains in the HUD:** collection shows the actual gain in the HUD, in place of the readout's secondary label, for 1.6 s:
  - "RIFLE +10" in the ammo row;
  - "+15" beside the HP;
  - "GOLD +12" in the status row.

  Repeats within the window add up, so three packs read "RIFLE +30". A different ammo type starts its own gain. Health shows what was actually gained (capped at 100). The words also reach assistive tech once a run of drops settles. The floating "+N" text over the player is gone.

**Supply audit** (`playthrough.mjs` prints `supply in required fights`: the fewest rounds held across all owned weapons, time spent with none, and authored caches taken)

- **Runs:** first-clear, `--rng=1`, Normal and Hard, every stage and route.
- **Every required fight but one** kept 33 or more rounds.
- **The one risk: the Station quarantine deck on Hard.** Its quota is 23 Breach Infantry against the starting 36 pistol rounds. Runs went dry for 1–12 s at 19–21 of 23. The bot held the barricade at x 948, out of reach of both caches: one beyond the barricade at 1180, one up on the deck at 1700.
- **Supply change:** one Hard-only cache of 12 pistol rounds behind that barricade, `['ammo', 'pistol', 936, L0, 12, { difficulty: ['hard'] }]`. Supply records now take an optional `{ difficulty: [...] }`.
- **After (Hard, seeds 1–3, both routes):**
  - 5 of 6 runs never went dry; the fewest rounds held was 1–15, so the room stays scarce;
  - no-ammo releases 3 → 0;
  - one run still went dry for 7 s at 20/23, and the existing no-ammo release opened the gate.
- **Unchanged:** Normal and every other room.
- **Bot tweak:** below 8 rounds it now dashes for the room's nearest ammo, as a player would.

## Kill quotas

Required gates carry an opt-in `quota: { id, kills }` on their encounter set in `missions.js`. These are rooms whose connectors lock for an untimed step, or whose clear a console (`clearOf`) or the exit waits on: 23 gates across the four missions. Optional rooms, the hold-step archive uplink and the timed Station escape have none. FIREFIGHT keeps its wave tracker, and Quickplay keeps its rules.

- **Target:** about 75% of the room's spawn budget on Normal, scaled with the budget on Easy (×0.8) and Hard (×1.25) and never above it. Station quarantine is 14 / 18 / 23 of 19 / 24 / 30. The node checks hold every target between 50% and 85% of its scaled budget and at least 3. They also require a quota on every untimed locked room.
- **One query:** `gateProgress(room)` drives the room's doors, the consoles and exit that wait on it, and the status lane. While the player is in the room, the lane shows `ELIMINATE HOSTILES · k / T`. The count updates quietly, without an announcement. On the last kill it shows `<gate> clear · T / T`. One gate shows at a time, and the line leaves with the player.
- **Credit:** only through `damageEnemy`'s defeat path, once per enemy, for an enemy of that set standing in its room. Bullets and grenades count the same, one each. Strays from other spawners, defeats outside the room and despawns never count.
- **Despawns:** a despawned set enemy gives its slot back, up to 3 times per set; after that the slot is lost and recorded.
- **Once met:** the set sends nobody more, and the gate never re-seals.
- **Degraded and failsafe:** when blocked lanes, lost slots or missing art leave fewer hostiles to come than the target needs, the gate opens once everything left is dealt with. The existing failsafes still apply: out of ammo, the lock-time limit, and leaving by an unsealed way (that one opens only the doors). A release says why (`<gate> released: you are out of ammo · 3 / 18`) and keeps the true count. It never shows an unearned `T / T`.
- **Checkpoints:** gate state isn't saved. On a resume, current or old untagged saves alike, a quota room wholly behind the checkpoint with no unfinished objective waiting on it counts as cleared and stays quiet. Every other gate of the step starts from zero, and so does a retry.

**Measured** (`playthrough.mjs --profile=first-clear --rng=1`, before → after this pass). Rooms now end at their quota rather than their whole budget, so Normal runs are shorter:

| Run | Before | After |
| --- | --- | --- |
| Station crawlway / catwalk | 8:05 / 8:11 | 6:38 / 6:09 |
| CyberCity tunnel / roof | 6:34 / 6:23 | 5:24 / 5:24 |
| Ruins tunnel / gallery | 6:56 / 8:04 | 5:31 / 6:55 |

- **Normal:** end gold stayed above 400 on Station, CyberCity and the Ruins, and every gate opened on its quota. There were no "no ammo" releases, and one Jungle ravine timeout, as in the last pass.
- **Hard Station:** 6 route runs over 3 seeds on each side. The first-clear bot's pistol starvation happens in 2 of 6 either way: it buys 5-gold pistol rounds instead of saving for the rifle. Emergency releases went from 15 to 11 in total.
- **Pacing:** these quotas take the missions further below their 15-minute design budget. Raising `kills` toward 85% of each budget is the lever, if human play shows that's needed.

## Releases and Check for update

GitHub Pages publishes `main` as is (the "pages build and deployment" run; there is no build step and no service worker). One build ID ties a release together:

```bash
node tools/release.mjs
```

This bumps the build (`YYYY.MM.DD.N`, UTC) and writes it to three places:

- **`version.json`:** the marker, with the build and a content hash of every busted file.
- **`index.html`:** its `<meta name="commando-build">`, plus `?v=<build>` on the stylesheet and every script.
- **Data manifests:** `index.js` reads the meta and adds the same `?v=` to the sprite, environment, expansion and weapon-icon manifests it fetches.

`node tools/release.mjs --check` (also run by the node checks) fails if any of these disagree, or if a busted file changed without a release. Run the release last, after the final edit, and commit its output with the change.

**Check for update** sits on the Tap to Start splash, under the boot status:

- **Checking:** it fetches `version.json` relative to the page (subpath safe) with `cache: 'no-store'`, a cache-busting query and an 8 s timeout. It shows *Checking for update…*, then *Up to date · build N*, *Update available · build N*, or *Could not check for updates · try again* (offline, missing or malformed marker, timeout).
- **Updating:** *Update now* does one cache-busted `location.replace` to the same URL, adding `cu=<build>&cb=<ts>` and keeping the URL's own parameters and hash. The new page compares its baked build with `cu`. It reports *Updated to build N*, or, when the CDN still serves the old HTML, *Build N is still reaching this server · try again in a minute*. It then removes `cu` and `cb` from the address bar. It never reloads on its own, so it can't loop.
- **Tap to start:** it works throughout. Starting the game drops any pending check or navigation, so a late reply changes nothing. The control never starts the game by click, Enter or Space, and it keeps keyboard focus while busy.
- **Storage:** campaign saves, settings and FIREFIGHT records are untouched; an update is only a navigation.
- **Older tabs:** pages from builds before the updater get it on their next normal reload. GitHub Pages serves HTML with a 10-minute cache.

## Staged (in-engine) scenes

A scene in `story.js` `SCENES` may name a `staged` script in `STAGED`. It then plays over the live room instead of as stills; Veo films and still scenes are unchanged.

- **Beats:** small declarative steps: `reveal`, `frame` (the camera), `move` (walk to a mark), `turn`, `pose` (`idle` or `crouch`, optional hold), `say` (a caption, with a speaker marker over an actor or a mark) and `wait`.
- **Marks:** room-local, as an anchor plus an offset or in from a room wall. Each is checked to be inside the scene's room and on a walkable floor there. A missing mark, or a missing Commando atlas, plays the scene's `frames` as stills, with the same lines and outcome.
- **Actors:** presentation only. They are drawn with the player's sprite clips in place of the player, and never enter enemy AI, collision, drops or kill credit.
- **Paused and clean:** the simulation is paused (combat, encounters and objective timers hold) and held inputs are cleared on entry. Next finishes the current line and plays the non-speaking beats up to the next one at once. Skip works as for any scene.
- **Ending:** the scene hands back with the player where the actor stands and the camera snapped to it. Focus returns as for still scenes.
- **Heard lines:** a full play marks every line heard. A skip replays only the essential lines it hadn't finished. Checkpoint resumes count a finished step's scene lines as heard, so gated anchors (the scuttle console's `after: 'analyst-pocket'`) still open, including for older saves.

**Jungle, CyberCity and Ruins.** Two treatments, both in `STAGED`.

- **Scripted scenes** are compact blocking for moments the room has to show:
  - Jungle `relay-boot`: in the relay chamber the Commando walks to the console, works it ("Relay live"), steps back, and the upload defense begins with the player in the hold zone.
  - CyberCity `courier-board`: at the berth the Commando walks to the hatch, keys it and boards (the actor leaves). The launch stills (`escape`) follow, because the room can't show the lift-off or the orbit.
  - Ruins `archive-insert`: the Commando inserts the drive and steps back, then the reveal stills (`archive`), which show what the room's sprites can't: the FLYZRDS and the host. Control returns for the uplink.

  A lead-in names its stills with `next`. With no staging available it goes straight to them. A chained scene keeps a shared music cue running.
- **Walk-and-talk** (`ambient: true`) is started by a story trigger's `stage`, once, and plays during play. It has no camera, pause or input change, and its lines stay the trigger's own, in the comms panel:
  - Jungle `elf-patrol`: an unnamed Dark Elf ranger on the perimeter catwalk during the Priestess's confrontation.
  - CyberCity `impound-patrol`: an unnamed police officer crossing the impound's mid deck with the lockdown call.

  An `await` beat holds a patrol until its mark is in the camera's view, so it's seen. If it never comes into view, it quietly doesn't appear.
- **Who is shown:** patrols use the shipped faction sheets and are never named. The Priestess and the Thug Leader have no full-body art, so they stay portrait dialogue in the comms panel. When the Commando speaks in play, a small chevron marks the player in the world. When the framed floor is the world's lowest deck, a staged scene's caption moves to the top.
- **Safety:**
  - Every walk is checked before a staging plays: one floor, nothing solid across it. A wall in the way makes the scene fall back instead of walking through it.
  - Marks are room-local, and handback happens only inside the room the player was already in.
  - A missing sheet or mark means the patrol doesn't appear, the scene plays its stills, or it goes straight to its `next`.
  - Fired triggers are saved with checkpoints, so a reload never replays a walk-and-talk.
  - Quickplay and FIREFIGHT have no story, so they run no staging.

**Station pilot (`analyst-recovery`):** the recover step's `done` now opens this scene instead of speaking its five lines in play.

- **Staging:** the Commando walks up to the remains in the observation bay, crouches for the drive and stands as the Fleet Commander answers. The analyst's line is captioned *Playback · Analyst · recovered log* with its PKT-06 signature, and a small REC tag sits over the remains.
- **Unchanged:** objective IDs, the bay lock, the checkpoint at `analyst` (saved once, on close) and the scuttle step.

## Menus without scrolling

No game screen or panel scrolls. `.menu-layer` is `overflow: hidden`; wheel and swipe gestures are swallowed, and any scroll a focus change attempts is put back. Screens that don't fit use views instead (`setupViews` and `fitMenu` in `index.js`):

- **Armory:** both columns where they fit, otherwise Weapons and Ammo tabs. Left and Right switch tabs; each tab pages as needed, and the pager shares the footer with Close shop.
- **Settings:** all six rows where they fit, otherwise Game (Difficulty, Haptics), Audio (Music, Sound effects) and Display (Particles, Camera shake) tabs. Up and Down follow that order.
- **Credits:** fixed pages, with the automatic and manual scrolling removed. Pages break between lines; a heading never ends a page on its own. Previous and Next, the arrow keys, Page Up and Down, and Home and End turn them.
- **Star Map:** the full map and briefing where they fit, otherwise Map and Mission tabs, with Continue and Back fixed in the footer so the primary action is never on a later page. When the room is too short for a legible chart (under 400 px), the Map tab lists the waypoints as rows.
- **Results:** a long report pages; the actions stay put.

**How fitting works**

- **Measured, not guessed:** the real space is measured after fonts load, and again on every resize, rotation or panel size change. Each page is filled greedily with as many items as truly fit, and a compact tier (tighter spacing, no kicker line, targets still ≥ 44 px) is used when it needs fewer pages.
- **Following input:** keyboard selection, taps and focus move the view to the selected row's tab and page.
- **Announcements:** tab and page changes are announced once in a polite live region.
- **Focus:** if a re-fit hides the focused control, focus goes to the selected row. Turning a page never changes the selection (paging the waypoints doesn't pick one). Back returns focus to the row that opened the screen.

## Encounter roles and the double jump

**Enemy roles** (`index.js`: `attackWindowOpen`, `firingSpot`, `navRoute`, the walker block in `updateEnemies`)

- **Bounded decisions:** a ranged enemy picks a firing spot at most once every 0.9–1.3 s (`decideTimer`). Path recalcs stay on their 180–360 ms timer.
- **Firing spots** (Sentries, Ravel Scouts, CyberCity police, dark elves):
  - **Candidates:** four per decision — stay, the preferred range on either side, or a short step.
  - **Walkable only:** a candidate must be on the enemy's own side of the player. It is cut short at the first solid the enemy can't hop, so a Sentry or a cop stops at a crate rather than planning through it.
  - **A clear line:** a spot counts only where the attack itself can fire (within reach, within 55 units of the player's height, with a clear line). The player's level shot must also reach the spot's hurtbox, so there are no perches that hit without being hittable; a 48-unit corner block is one such perch.
  - **No fair spot:** the enemy falls back to the usual lane approach.
  - **Holding:** a spot taken is held (`holdPos`), facing the player.
  - **From another deck:** a spot there with a clear line holds that deck (catwalk pressure) instead of coming down.
- **Flankers:** every second melee spawn in an encounter or FIREFIGHT takes the other route to the player's deck. It does so only when that route's first move differs and it is at most two edges longer.
- **Staggered windows:**
  - **Spacing:** attack starts within one encounter (or FIREFIGHT, or roaming) are spaced by 900 / 550 / 380 ms on Easy / Normal / Hard.
  - **Melee first:** a ranged enemy waits while an ally's melee windup, strike or special is under way. For example, a Sentry holds its brace while Breach Infantry swings.
  - **Unchanged:** the threat cap, the family telegraphs and the windup-completion line-of-sight and validity rechecks are as before.
- **No escalation:** HP, per-hit damage, budgets and caps are unchanged; the smoke suite pins the tables.

**Double jump** (`MOVEMENT.airJumpSpeed` 5, `airJumps` 1)

- **The press:** a fresh Space or Jump-bar press while airborne and past coyote time. Held keys and key repeats never press, and the press is spent, so it never also buffers a landing jump.
- **The impulse:** it sets `vy` to −5 (the ground jump is −8). Run speed, firing and grenades carry on.
- **Recharge:** only on a confirmed landing (`onGround` with `vy ≥ 0`). A ladder grab or step-off, a wall contact, pause/resume or a scene handoff never recharges it. `enterStage` resets it.
- **Kept rules:** ground buffering, coyote time, crouch clearance (no jump without standing room) and ladder rules are unchanged.
- **Feedback:** a cyan thruster ring at the feet.
- **Sound events:** `jump-ground` and `jump-air` are dispatched as `commando-sfx` events and logged in `jumpEvents`. The air jump plays the jump cue pitched up until it gets its own sound.

**Gates against the double jump**

- **Closed doors and seals:** these now rise 160 units above the doorway (or up to the solid overhead), via `SpaceStation.gateSolid`. Only the doorway is drawn (`solid.vis`).
- **Gaps found and closed:** before this, a double jump could clear two gaps: the Station upper-gantry→scuttle-console connector at the world top, and the Desert dunes→terrace barrier from a crate.
- **The probe:** node-checks rebuilds each mission's movement graph with `airJumpProbe`, which adds air-jump edges and a wider collision window. Every gate must still block, and ground rise plus air rise must stay under one deck (< 132).
- **The original jump suffices:** the playthrough bot never double-jumps, so every required route is still proven with the original jump.
- **In the browser:** the `airjump` smoke group runs and double-jumps at every encounter seal of all four missions from both floors.

**Before/after** (first-clear, `--rng=1`, desktop; the baseline is the previous commit)

| Run | Before: time · kills · damage · deaths | After: time · kills · damage · deaths |
|---|---|---|
| Station, service crawlway | 6:29 · 119 · 12 · 0 | 6:31 · 125 · 8 · 0 |
| Station, cargo catwalk | — | 5:54 · 104 · 11 · 0 |
| CyberCity, utility tunnel | 5:24 · 75 · 0 · 0 | 5:26 · 79 · 0 · 0 |
| CyberCity, neon roof | 5:24 · — · 0 · 0 | 5:25 · 78 · 0 · 0 |
| Jungle, ravine floor | 8:12 · 43 · 213 · 1 (1 timeout release) | 7:53 · 36 · 216 · 2 (no releases) |
| Jungle, canopy | 6:05 · 62 · 185 · 1 | 6:07 · 63 · 200 · 1 |
| Desert, lower tunnel | 5:31 · 100 · 8 · 0 | 5:43 · 103 · 0 · 0 |
| Desert, pillared gallery | 6:53 · 91 · 8 · 0 | 7:04 · 93 · 16 · 0 |
| FIREFIGHT Jungle, seed 1 | 3:00 · 33 · 0 · 0 | 3:15 · 33 · 0 · 0 |

No emergency lock releases occurred after the change.

**Variance:** runs vary by a few seconds under machine load, and the baseline does too. In one of five loaded CyberCity utility-tunnel runs, the bot stalled in the impound; three later runs, alone and under load, cleared in about 5:26–5:31.

## Hits, the fatal hit and the ravine tuning

**Damage sources**

- **What gets recorded:** every hit that lands goes through `damagePlayer(amount, source)`, where the source is a named attack and the world x it came from. Hits absorbed by invulnerability or stopped by cover leave no record.
- **Names:**

  | Attacker | Attack names |
  | --- | --- |
  | Breach Infantry | lunge |
  | Phase Echo | strike |
  | Sentry | bolt, collision |
  | Ravel Scout | volley, contact |
  | CyberCity police | breach pulse |
  | CyberCity thug | shock dash |
  | Jungle dinosaur | pounce |
  | Dark elf | violet lance |

  The table is `ATTACK_NAME` in `index.js`.
- **The hit indicator:**
  - **Placement:** a brief marker at the left or right screen edge on the side the damage came from, or a neutral diamond at the centre when the direction is unknown.
  - **Form:** a chevron and the word HIT on a dark plate, so it reads without colour or sound; "HIT ×2" when hits stack on one side within 0.7 s.
  - **Position:** the top of the band every layout keeps clear, canvas y 182–243. That is below the HUD, the objective and status lanes and the comms panel, and above the touch controls (the landscape Shop and Reload buttons reach up to y 243).
  - **Size:** at least 30 CSS px tall on any screen.
  - **Motion:** with effects on it slides out and fades; with reduced effects it holds still and cuts.
- **The results screen:**
  - **A damage death** names the fatal hit: "Downed by a Jungle dinosaur pounce."
  - **FIREFIGHT:** an overrun run does too.
  - **Mission failures keep their own reasons**, such as the Station countdown's "The self-destruct went off…".
  - **Reset:** stage entry and every retry clear the last hit, the fatal hit and any marker.
- **The playthrough bot** now logs each death's cause.

**The Hard ravine death loop**

- **Reproduced:** `playthrough.mjs --stage=jungle --route=ravine-floor --profile=first-clear --difficulty=hard`. Seed 2 died 15 times in the ravine, every death a "Jungle dinosaur pounce". Seed 3 died 10 times there, then 5 more times to dark elf lances.
- **Why:** the logged hits showed the bot empty-handed and pinned against the shield at x 1700, with a dinosaur pouncing from point blank about every 4.5 s. The empty rifle is the bot's own weakness: it never switches weapons, and it still had pistol rounds and drops nearby.
- **The player's side:** probed deterministically, each response at 250 ms and 380 ms reaction.
  - **The warning:** the pounce warning is 433–450 ms on every difficulty, and the landing holds a 600 ms vulnerable recovery.
  - **Untuned:** the full-length arc (about 155 units) overshoots anyone more than about 60 away. Its real hits come from 0–60 units, where stepping back, jumping, double-jumping and crouching all fail; only running through the dinosaur escapes. Ravine dinosaurs crowd in to 40 units, so a point-blank leap was the normal case.
- **The local tuning:** on the ravine encounter only (`missions.js` `tuning.pounce`, read by `pounceSpeed` in `index.js`), dinosaurs:
  - hold off about 150 units from centre;
  - never start a pounce closer than 90;
  - aim the leap to land on where the player stood at launch.
- **Result:**
  - **Response:** a player standing still is bitten; a step back at 300 ms escapes. A double jump escapes at some timings, so it isn't relied on.
  - **Measured on Hard (first-clear, seeds 1–3):** 0 ravine deaths, where before it was 2, 15 and 10, and all three runs cleared. The remaining Hard deaths are dark elf lances in the relay rooms.
  - **Untouched:** other rooms, the base dinosaur values, FIREFIGHT and other stages.
- **Smoke group `hits`:**
  - hits from both sides (a real Sentry bolt and a real pounce);
  - blocked and invulnerable hits;
  - stacking and both-sided markers;
  - the neutral cue;
  - sound off;
  - the fatal source, the countdown reason and the retry reset;
  - the FIREFIGHT overrun line;
  - the ravine tuning and its response;
  - marker size and clearance in portrait and landscape, with and without reduced effects.

## Checkpoints, Retry and Restart

**The notice**

- **When it shows:** each time a checkpoint is recorded (a checkpoint step finishing, or a mission's checkpoint mark), "Checkpoint saved" shows once in the status lane for about 2.4 s and is announced once.
- **Without durable storage:** if storage is unavailable or the write is refused, it says "Checkpoint reached". The checkpoint is still kept for the session, as before.
- **Where it shows:** the status lane, never the dialogue queue, so a line already speaking carries on.

**The death screen**

- **Campaign with a checkpoint:** the options are Retry checkpoint, Restart mission and Back. Retry checkpoint is the primary action and has keyboard focus, so one tap or Enter resumes.
- **Campaign without a checkpoint:** Restart mission and Back.
- **Quickplay:** keeps Retry stage and Star map.
- **FIREFIGHT:** keeps Retry same map, New map and Return to Star Map.
- **Taps:** each end screen runs one action. A double tap, an extra Enter or a held key can't start a second retry. On a death or FIREFIGHT results screen, presses in the first 280 ms after going down are ignored, so a thumb still on Fire doesn't retry by accident.

**What a retry restores**

- **Checkpoint retry:**
  - the checkpoint's step, position, loadout and timer;
  - gates and locks derived for that point;
  - the objective in the HUD;
  - no approach film, no scene that already played, and no stage title card.
- **Restart mission:** starts from the mission entry without the film. Station's opening scene isn't replayed; its essential order comes over the radio instead.
- **Left behind on every retry:**
  - held keyboard and touch input (a thumb still on the stick holds nothing until it's pressed again);
  - the last and fatal hit and the hit markers;
  - bullets and grenades;
  - captions and the queue;
  - status notices;
  - effect voices and scene sounds.
- **Input-to-playable time:** measured from the Enter keydown to the first simulation step of a Jungle checkpoint retry, it is 19–36 ms, or one to two frames. The stage rebuild takes about 2 ms, so there was no delay to fix. The one removed handoff is the title card that used to replay over a retry.

**Smoke group `checkpoint`**

- the notice: once per checkpoint, alongside a speaking line, and for a trigger mark;
- death just before the first checkpoint and just after one, with focus;
- every checkpoint in all four missions: footing, objective, no film or scene, no lock held;
- four failures in a row in the same fight, each restoring the identical state;
- rapid and early taps;
- input-to-playable time, which must be under 150 ms;
- old saves, valid and unusable;
- refused writes and unavailable storage;
- held touch controls through death and the retry;
- FIREFIGHT Retry same map and the Quickplay restart, by tap.

## Route cues and feedback moments

**Route cues**

- **What they are:** a confusing transition gets one environmental pointer to the next action. Each cue is part of the room decor in `missions.js` and follows the story state:
  - **Cue lamp** (`['cue', x, y, opts]`): a small steady amber lamp in a dark housing. It stays unlit until its way on is usable, then eases up once. It never flickers, unlike the set dressing's lamps.
  - **Conduit** (a `trace` with state): `lead` pulses toward its anchor until the anchor is done, then holds steady. `powered` stays dark until its anchor is done.
  - **State options:**
    - `open: connector` lights once that door has opened and its encounter lock has released.
    - `step: id` lights from that step on.
    - `quiet` is for optional or hidden routes: smaller and dimmer.
- **Where they are:**

  | Mission | Cue |
  | --- | --- |
  | Station | the console drop and the shuttle hatch, lit with the escape; the service gate home, lit when it opens |
  | Jungle | the canopy's annex roof hatch (quiet); the facility fence, the freight shortcut once the relay has power |
  | CyberCity | the fork's tunnel doorway, plus a quieter lamp at the roof stair, lit once the toll is paid |
  | CyberCity | the tunnel shutter, and the roof ledge (quiet) |
  | CyberCity | an amber conduit from the lockdown door up beside each impound ladder to the terminal |
  | CyberCity | after the terminal, a cyan run along the cargo rail toward the berth, and lamps at the chute and the gate, once they open |
  | Ruins | a conduit under each power route's roof, leading from the hub ladder to its terminal |
  | Ruins | in the hub, a dark conduit from each ladder to the inner threshold that lights when its terminal has power; the threshold lamp lights once both do |
  | Ruins | the crypt ladder (quiet, optional) |

- **Placement rules (node check):** every cue names a real connector, step or anchor. A lamp or a level conduit stays clear of pickups, enemy entries and the standing band above any walkable surface, so a cue never reads as a ledge or crowds a tell.
- **Checked at gameplay zoom:** the CyberCity fork, tunnel, impound climb, terminal and berth, and both Ruins power routes and the hub. Each was checked on desktop 1280×720, phone portrait and short landscape 568×320.

**Feedback moments**

| Moment | Trigger | Response | Settings |
| --- | --- | --- | --- |
| Hard landing | a landing at least 200 units below the fall's highest point: a jump off a deck, or two decks down. A plain step off one deck (140) and any jump on the flat (a double jump rises about 127) stay quiet. Thumps keep 1.2 s apart. | `landHard` in `combat-audio.js`, the jump's boot-and-gear family, lower and heavier (0.2 s, about 2.7 dB over the ground jump and 2.7 dB under a suit hit); a little grit at the boots | SFX Off: no sound. Reduced effects or particles off: no grit. A drop broken by cover doesn't count. |
| Door opening | a story door that really opens, or an encounter lock releasing | the bulkhead servo and one brief seal hiss (0.42 s). Doors opening together share one, within 0.5 s | SFX Off: none. Restoring doors on entry or retry is silent. |
| Sector clear | the room's locks releasing | the music dips to 0.6 for 2.6 s of play, then eases back; the "SECTOR CLEAR" marker shows as before | Presentation only: the doors are open and input works at once. A pause holds the lull. |

**Stall and lockout hints (found in play)**

- **The stall:** in the CyberCity impound at 568×320, the bot stood at the terminal deck for over a minute. The impound's gate was at 4 of 18. Three police were camped on the floor below, out of view. The spawner was at its cap of 3, so nobody new came, and the last-hostile hint only fires at one short. Nothing on screen said where to go until the gate's timeout released it.
- **The quota stall hint:** it now also fires when every hostile the room can field is out and hiding (its cap reached or its budget spent). It needs 8 s without a credit and every one out of view. It reads "3 hostiles held up: lower deck, ladder to your left", with the same chevron. At one short it still reads "Last hostile: …".
- **The lockout line:** a console locked out by its room adds how many are left and where, when none of them is in view ("Terminal locked out. Take down impound security. 2 left: lower deck, ladder to your left."). The chevron marks the way, and it ends when one comes into view.
- **The bot:** it now follows both, as a player reading them would. The playthrough line counts lockout hunts and stall hints followed.

**Smoke group `feedback`**

- the cue state transitions:
  - the fork, before and after the toll;
  - the impound climb and the berth;
  - the Ruins hub per terminal;
  - the Station escape;
- the hard landing: none on the flat, after a double jump or for a drop broken by cover; one for the console drop; SFX Off and reduced effects;
- the door hiss: one per opening, shared, silent on restore, none with SFX Off;
- the lull: once per clear, no wait, and it ends;
- the lockout line and the stall hint, with guards out of sight on the impound floor.

**Playthrough rough-spots line**

- `playthrough.mjs` now prints:
  - hits whose source was off camera when they landed;
  - rooms re-entered (backtracking);
  - the time from each death back to play;
  - the feedback moments that fired.
- It fails a run whose title, Star Map or results screen scrolls or leaves the viewport.
- New flags: `--short` (568×320) and `--sound=off` (Music and Sound effects Off).

## Story: the hauler reveal, mission handoffs and the naming

**New footage and sound**

- **The hauler reveal:**
  - **Source:** `Giant_ship_emerging_from_clouds_e0bc7c5c.mp4`, remuxed as `assets/cinematics/jungle-hauler.mp4` (4 s, 720p, engine rumble and no speech). It plays through the stage-film runner: same fades, Skip, caption layout and the stall and block fallbacks.
  - **When:** in the Jungle, after the upload defense. It is the `hauler` step's `reveal`, and plays once the fight settles: no hostile in view and no hit for 1.5 s, or at 9 s regardless. It never cuts into combat or a timer.
  - **The still:** the clip's last frame (`assets/story/hauler.webp`) holds as the still scene `hauler-arrival`. The Fleet Commander says who sent the ship (CyberCity, answering the distress call to strip the relay) and gives the way off (the cargo bay at the freight gantry).
  - **If the film doesn't play:** if it's skipped, blocked, stalls or is missing, the still plays on its own. If the still is skipped, its essential lines replay on the radio.
  - **Exactly once:** the gantry fight and the exit wait for the reveal. It's marked fired and the checkpoint is saved past it, so a retry never replays it.
- **The war horn:** trimmed to 5 s, faded and mono as `assets/audio/field-sfx/war-horn.mp3`. It's low, dense and masks speech, so it plays only in the `canopy-watcher` staging, as the ranger withdraws, and only once no line is on screen or waiting.

**What each mission now establishes**

| Mission | At the handoffs |
| --- | --- |
| Station | Docking: the station went dark six days ago, and the analyst kept transmitting; recover her and her drive. The Squad Leader takes point at the collar door, signals the halt, then holds the bulkhead. Packet Six and the recording are as before. At the remains: a pause, the pocket, "Standard issue", then the order to scuttle the station ("nothing else leaves") and get to the shuttle. After arming, the Squad Leader names the way home (the service gate). |
| Jungle | The crash, then the Commander's orders (power the colony relay, send the distress call); the first dinosaur waits 6 s. A ranger is seen on the far canopy catwalk; it looks and withdraws, then the horn. At the relay perimeter the Priestess demands the drive as her rangers attack (that fight starts as before: a 3 s hold there let rangers trap the player mid-room on Hard). During the upload, something answers; then the hauler reveal. |
| CyberCity | Off the hauler: the freight district, the courier in the impound, and why it matters (the ride out, and the only transmitter for the drive). At launch: the drive's coordinates point to an archive on a desert world. |
| Ruins | Lance scorch on the steps ("Same burn as the jungle"), which the Commander recognises. At the hub: why the two terminals (they feed the threshold), and that either can come first. The reveal order is unchanged: architect, host, human record. Then copy the record to the drive and extract with it. |

**The naming**

- **Before the archive:** nobody on the human side says elf, elves or elven. The Commando describes what they see ("pointy-eared friends") and asks. The Priestess's label is only her title ("Priestess"), and her rangers' attack is "Ranger violet lance".
- **The archive's record** first files the human record "beside the elven record".
- **During the uplink**, the Fleet Commander says "Dark elves lie to buy time". The Commando catches it ("You had a name for them all along"), and the Commander only says "Hold the uplink". From then on, the label is "Dark Elf Priestess" and the attack is "Dark elf violet lance". It's also named after the campaign is through.
- **Node check:** no early line, label, objective, hint, attack or roster name uses the names. Every line named exists and every line is used.

**Staged NPCs (presentation only: no AI, collision, drops or credit)**

- **Squad Leader:**
  - `collar-point`: steps out past the cargo crate, takes point, signals the halt on his line, goes through;
  - `breach-handoff`, as before: braced, waves the Commando on, holds the bulkhead.
- **A generic ranger:**
  - `canopy-watcher`: across the gap, never in the line of fire. The Commando's line plays as it's seen (a new `speak` beat), then it withdraws.
  - `elf-patrol` on the perimeter, as before.
- **The Priestess** has no full-body sprite, so she stays in portrait dialogue.
- **Missing sheets:** the staging doesn't appear and its lines stay radio calls (`stagedLines`).

**Smoke group `narrative`**

- **The reveal:**
  - held under fire, then played at the 9 s cap;
  - Skip pressed three times;
  - the still's three lines (who, the reaction, the boarding order);
  - back in play with input live and the camera on the player;
  - the elf question follows on the radio;
  - the exit opens and the checkpoint is saved past it;
  - a retry doesn't replay it.
- **Missing and stalled footage:** the still plays in its place, and when skipped, the boarding order comes exactly once.
- **The openings:** the Jungle orders come before the first dinosaur, and the CyberCity brief plays.
- **The stagings:** the Squad Leader at point and the canopy ranger with the horn, both with input live.
- **Missing NPC art.**
- **The naming,** before and after.
- **The reveal's still** within the viewport at 390×844 and 568×320.

**Not verified here**

- Headless Chromium in this environment has no H.264 decoder, so the footage itself fails to decode in tests. Every film path runs, but the playing frames were checked by hand from the source (frame sheet and spectrogram), not in a browser.

## Press-paced dialogue

**In play: a "talk"**

- **When it opens:** campaign lines never advance on a timer. A queued line waits for a safe moment: no enemy shot within 240 px, nobody on top of the player, no hit in the last 0.9 s and no grenade in the air. After 6 s of waiting, only incoming shots count. Then it opens in the comms panel.
- **While open:** the simulation is frozen. That covers combat, spawning, projectiles, grenade fuses, the mission countdown and hold timers. Presentation still runs: ambient actors, the comms bed and music. The touch controls stand down.
- **Moving on:** one line per explicit press of Next (Continue on the last): the button, Enter, Space, E or the Right arrow. A press within 300 ms of a line appearing is ignored, so a rapid double tap or a held key passes one line.
- **Skip (or Escape):** passes the banter, which counts as heard so nothing gated on it stalls. It goes to the next essential line, or closes.
- **The final Continue:** held keys and touches are released once, so held Fire doesn't fire and a held arrow doesn't walk until pressed again. The closing press never jumps or interacts. No encounter arrival comes for 0.9 s.
- **Never blocking:** objectives and the status lane, as before.

**Scenes and films**

- **Still scenes:** each line waits for Next.
- **Staged scenes:** walks and holds play by themselves, each line waits for Next, and the last beat holds on Continue.
- **Films:** a clip played to its end holds its last frame on a Continue screen. Skip works throughout. A missing, blocked or stalled film fails over as before.
- **Opening breathing room:** the Jungle basin's first dinosaur and the CyberCity scan lane now come 2.5 s and 2 s after the opening talk's last Continue.

**The test harness**

- **Default:** most groups test other things, so the smoke harness presses Next for them at the old reading pace. The line shows for its duration while the world runs under it, and held input and touch controls stay as they were.
- **The `dialogue` group** turns that off (`window.__autoTalk = false`) and tests the real behaviour:
  - a still scene waiting 7 s, then one line per press, with a double press counted once;
  - Skip, with the instructions as a talk over a frozen game;
  - Space closing without a jump, and held Fire not firing on resume;
  - a mid-fight trigger waiting for the beat, then freezing the countdown, a fuse, a shot and the clock;
  - the encounter held until Continue and then 0.9 s;
  - Skip keeping the essential line;
  - a staged scene waiting on its line;
  - a film holding on Continue;
  - a checkpoint retry leaving nothing frozen;
  - on phones, tap to read, the panel and 44 px buttons in the viewport and the controls back after;
  - a missing video.
- **The playthrough bot** reads on (one Next per line) and logs the lines read.

## Preload, install and offline play

**The runtime asset inventory** (`tools/assets.mjs` → `runtime-assets.json`, written by `node tools/release.mjs`)

- **How it's built:** every file Campaign, Quickplay and FIREFIGHT can load, resolved from the game's own data. That covers:
  - `index.html` and `styles.css`;
  - the sprite, environment, expansion, Squad Leader and weapon-icon manifests;
  - the music table;
  - each stage's scenes, stills, speakers' portraits and films;
  - the combat sound clips.

  Each file is listed with its size and hash.
- **What's left out:** source sheets (`assets/characters`, `assets/environments/source`), the PNG and MP4 originals at the root, the emblem's SVG sources, and unused exports (for example `portrait-analyst-remains`, the title-reveal clips).
- **Groups, in preload order:**

  | Group | Files | Size |
  | --- | --- | --- |
  | `shell` (the page, code, styles, fonts, data manifests, icons, title art, studio intro) | 30 | 1.4 MB |
  | `boot` (atlases, weapon icons, Squad Leader, star map, combat sound, menu theme) | 24 | 4.6 MB |
  | `station` | 13 | 13.7 MB |
  | `jungle` | 8 | 10.7 MB |
  | `cyber` | 13 | 12.9 MB |
  | `desert` | 9 | 15.9 MB |
  | `films` (the hauler reveal) | 1 | 1.6 MB |
  | `fallback` (the legacy parallax, music and HTML-audio effects: never preloaded) | 10 | 15.3 MB |

- **Checks:** a node check keeps the list current and shipped-only. The smoke group `pwa` loads every stage in all three modes and checks that each requested file is listed.

**The preload queue** (`preload.js`, from the title screen)

- **Order and limit:** boot, then the four stages in campaign order, then the later films, with at most three requests at a time. A stage that's asked for jumps the queue.
- **Reuse:** each file is read through once into the service worker's cache (or the HTTP cache), so the game's own loaders find it and nothing downloads twice.
- **Failures:** a failed or stalled file (30 s without a byte) is retried twice, then counted as failed, and the game's fallback covers it.
- **Save-Data:** only boot and Station come ahead of time.
- **Progress:** bytes read over bytes listed. The title shows the first playable scene's percentage, then "All missions N%". The status line reads:
  - "Ready · getting the other missions", then "Ready · playable offline";
  - or "Ready · some art is still on its way" after a failure.

  Tap to start and the studio intro (Skip) work throughout.
- **The stage gate:** Continue (and Quickplay, FIREFIGHT and the clear screen's Continue) starts a stage once its group has settled. Until then the Star Map shows "Preparing <stage> · N%".
- **Audio:** it unlocks on the first gesture, as before. The sound clips decode once the context exists, and the music elements stream from the cache.

**Installable and offline** (`manifest.webmanifest`, `icons/`, `sw.js`)

- **The emblem:** an original slate helmet with an amber visor (`icons/emblem.svg`). It comes as 192 and 512 standard icons (rounded tile with an amber ring), 192 and 512 maskable icons (full bleed, inside the 80% safe zone), a 180 Apple touch icon and a 32 favicon.
- **The manifest:** `start_url` and `scope` are `./`, with `display: fullscreen`. Every URL is relative, so it lives at `/SPACE_COMMANDO/`.
- **The service worker** (`sw.js`, scope `./`; its `BUILD` is stamped by the release):
  - **Install:** precaches the shell fresh, and refuses a page that isn't its build, as a CDN still propagating may serve. It carries over every runtime file whose hash is unchanged from the previous build's cache.
  - **Navigation:** served from the cached page.
  - **Assets:** cache-first, with the query ignored. Byte ranges for audio and video are answered from the cached file (206).
  - **Never cached:** `version.json` and the worker itself.
  - **Background caching** isn't held with `waitUntil`. It was at first, and that kept an outgoing build alive while music streamed, which stalled an update's activation and hung the reload; the `pwaupdate` group covers it.
- **Updating** (the existing Check for update):
  - **Check:** compares `version.json`. A newer build must install in the worker, with its shell checked, before it is offered as "Update available · build N"; otherwise it reads "still reaching this server".
  - **Update now (title only):** the waiting build takes over and the page reloads once into it ("Updated to build N"). Saves in localStorage are untouched, and only the new build's cache is left.
  - **Mid-play:** a build that installs while you play just waits. The next visit to the title offers it, or it activates once every window of the old build has closed.

**Smoke groups**

- **`pwa`:**
  - cold start: real progress, Station first, three at a time, "playable offline";
  - installability: manifest, icons, scope, and Chromium's own installability errors (none);
  - offline relaunch: a film range from the cache, the campaign starting, and the film or its docking still;
  - the inventory against every request in every mode;
  - asset failures: retries, a partial status, the Jungle starting on fallbacks;
  - the stage gate's "Preparing … N%".
- **`pwaupdate`:** an older build serving, then the repository published under it:
  - mid-play, the new build installs and waits, the game carries on, and unchanged media isn't fetched again;
  - on the title, Update available, then Update now, then the new build once, with the save kept and one cache left.
- **Other groups** block the service worker and give the queue an empty list, so they test the game rather than the download.

## Audio auditions

- **`node tests/audio-audition.mjs --out=DIR`** plays five scenarios in real time with an autopilot, recording the game's own output where it reaches the speakers: the Web Audio sound-effects output (after the limiter) and the music elements.
  - **Station:** the breach handoff into the quarantine fight.
  - **Jungle:** the relay boot and the upload defense.
  - **CyberCity:** the impound lockdown call, the police patrol and the fight.
  - **Ruins:** the archive insert and the reveal stills.
  - **FIREFIGHT:** a Jungle run.
  - **`tells`:** sustained rifle fire with a tell from each family.

  `--sampler` adds `sampler.wav`: every synthesized cue in turn. `--block=` makes missing-audio runs.
- **`python3 tests/audio-analyze.py DIR`** writes listenable WAV mixes and stems, and `report.json`:
  - which cues sounded, and how many times;
  - the comms sequence, in caption order;
  - which beds played;
  - each tell's margin over the mix just before it, over what plays under it, and over the music;
  - peaks.
- **These are recordings, not listening tests.** Headless Chromium renders the game's audio without a speaker: they measure the mix, not a device.
- **Automated in the `audio` smoke group:**
  - the foley, comms and alert recipes render short, peak under −1 dBFS, and the foley renders deterministically;
  - jumps sound only when they happen, once per press;
  - the exchange sequence: open once, a switch click per new remote voice, nothing for the same voice or a present reply, a close after a real pause; recordings get their own start and stop;
  - the beds per channel;
  - captions in full with Sound effects off;
  - the Sound effects and Music levels are independent;
  - voice caps and the separate tell group;
  - the tell's music dip;
  - pause/resume and Skip;
  - hidden-tab cleanup;
  - nothing before unlock;
  - every MP3 blocked.

## Level art: room decor, art sets and the Squad Leader

**Runtime assets** (packed by `python3 tools/pack-art.py` from the source PNGs, which stay untouched)

| Asset | Source | Contents |
|---|---|---|
| `assets/environments/industrial/props.webp` | `assets/environments/source/industrial-prop-atlas.png` | 10 props at 0.75×: truss beam, bulkhead trim, ribbed column, cable tray, vent panel, breaker cabinet, wall lamp, conduit junction, observation console, rail endcap |
| `assets/environments/cyberpunk-city/strips.webp` | `assets/environments/cyberpunk-city/source/parallax-strips.png` | far skyline (with the transit ring), freight district, and the near utility strip cut into left, span and right (feathered cuts) |
| `assets/environments/desert-temple-ruins/strips.webp` | `assets/environments/desert-temple-ruins/source/parallax-strips.png` | far mesas, colonnade ruin and ring gateway (one strip cut in two, feathered), near arch and glyph colonnades |
| `assets/sprites/squad-leader/squad-leader.webp` + `manifest.json` | `assets/characters/squad-leader/source/squad-leader-16-pose.png` | 16 poses at 0.42×; clips idle, alert, walk ×4, hold, go, radio, beckon, ready, crouch, brace, rise |

**How the packer works**

- **Rectangles and pixels:**
  - Each piece's source rectangle was read from the sheet's alpha and checked on neutral grey.
  - Only that piece's own alpha component is kept, so a neighbour's haze never bleeds in.
  - Pixels under alpha 8 are cleared: the Ruins sheet hides an invisible red and yellow matte fringe there.
- **Boot origins:** every pose stands on its boot sole. Its x is the median of the torso band (22–42% of the pose's height), so walk frames with a lifted foot and the crouch poses stay on one spot.
- **Manifests:** the sets go into `assets/environments/manifest.json` under `sets`, and the leader gets his own manifest.

**Loading** (`index.js`: `STAGE_SETS`, `warmArtSet`, `warmLeaderArt`)

- **On demand:** each set is requested with the destination that uses it (when the stage is warmed or entered), never on the title screen.

  | Destination | Sets |
  |---|---|
  | Station | props, Squad Leader |
  | Jungle | props |
  | CyberCity | props, city strips |
  | Ruins | ruins strips |

- **Missing sets:** decor that names a missing set simply isn't drawn. The kit art, painted backdrops, struts (a framing column's plain-strut fallback) and flat fallbacks are unchanged.
- **Tinted copies:** dim, shade and haze copies are made once per piece, cropped, so the extra texture memory stays small. Toning whole sheets cost an ~18 ms frame on the courier berth, from texture thrash.

**Room decor** (`missions.js`, "Set dressing"; formats above `drawDecorDepth` in `index.js`)

- **Placement:** every authored room has a `decor` list, placed by hand and identical on every retry. Campaign rooms no longer use the seeded random floor props; Quickplay and FIREFIGHT keep theirs.
- **Layers, back to front:**
  - `far`, `mid`, `near`: parallax set pieces (rates 0.25 / 0.55 / 0.8), clipped to the room's span.
  - `back`: dimmed wall props.
  - `lit`: full-brightness landmarks behind the actors.
  - `glow`: light pools, drawn additively.
  - `trace`: power runs.
  - `wet`: bulkhead sheen.
  - `front`: occluders. They ease to see-through while they cover the player or a live enemy; reduced motion cuts instead of easing.
- **Under reduced motion:** lights hold steady, and power runs show still taps instead of a travelling pulse.
- **Node-check rules:**
  - every sprite resolves to a set that stage loads;
  - pieces stay inside their room;
  - front pieces keep off doors, ladders, anchors and enemy entries;
  - prop-scale floor pieces keep clear of cover, pickups and entries;
  - every room is dressed.
- **Untouched:** collision, routes, kill gates, checkpoints, rosters and the original-jump route. Decor is never solid, and the movement-graph checks are unchanged.

**Per destination**

- **Station:**
  - **Docking collar:** clamps at the shuttle hatch, a truss under the ceiling, and a cable run that feeds the door's breaker cabinet.
  - **Quarantine:** doors framed by ribbed columns and bulkhead trim under red warning light.
  - **Observation:** the analyst's console lit behind her, its twin knocked dark, an instrument mast and the frame's pipework against the planet.
  - **Power run:** one amber run climbs from the reactor coupling up the gantry to the scuttle console, where every cable tray converges.
- **Jungle:**
  - **Natural routes, at three scales:** hazed stone and root masses in the basin and ravine; the canopy hung close with vines and glowing fungi.
  - **Colony hardware:** grown-over pylons, cabinets, vents and junctions appear from the annex on.
  - **Relay power:** a green run leaves the annex generator, crosses the perimeter on pylons and drops into the relay console. The relay chamber's four entries stay bare.
- **CyberCity:**
  - **Strips:** far skyline and transit ring, freight district, and near utility blocks on the exposed routes (scan lane, neon roof, courier berth).
  - **Utility tunnel:** ductwork, wet bulkheads and dim lamps.
  - **One palette per stop:** the scan lane's blue checkpoint, the toll alley's magenta and amber, the impound's red bay lamps over capped cargo rails, the berth's cyan lights.
- **Ruins:**
  - **Exterior:** mesas and a broken colonnade (the backdrop paints the distant gateway). The ring gateway then stands dark and close over the climb to the temple doors.
  - **Two routes, two looks:** low rubble under bronze lamps in the lower tunnel; tall colonnades lit pale from above in the gallery. Mineral glints brighten toward each terminal.
  - **Archive and extraction:** the archive is framed in shadowed arches around one light; the extraction passage opens out again.

**The Squad Leader** (`story.js` STAGED `breach-handoff`)

- **The staging:** a walk-and-talk at the breach trigger. He appears at the quarantine bulkhead, braces on "Breach! I've got the bulkhead.", and signals on "Go. Bring her home." (the new `cue` beat waits for each line). Then he holds the door and steps back into the frame.
- **Presentation only:** no AI, collision or credit. A speaker chevron marks him while his line is up.
- **Without his sheet:** nobody appears and the lines stay radio calls.

**Captures and checks**

- **`node tests/capture-rooms.mjs --out=DIR`** frames six named rooms per mission identically on desktop 1280×720, phone portrait 390×844 and short landscape 844×390. Each room gets a calm view and a combat view (an enemy and a pickup in frame). `--block=` makes missing-art views.
- **The `levelart` smoke group** covers:
  - on-demand loading;
  - decor drawn in every mission and stable across a retry;
  - Quickplay and FIREFIGHT props;
  - occluder fades;
  - the breach handoff synced to its lines;
  - missing-art recovery;
  - still lights under reduced motion.

## What the browser suite covers

- **Mounts:** `/` and `/SPACE_COMMANDO/` both boot through the real splash and intro.
  - The Star Map shows its art and four waypoints.
  - The Armory shows the four weapon icons and the grenade.
  - Every request stays under the mount, with no failed requests and no console errors.
  - A media element that cancels a range request it no longer needs is reported, not failed.
- **Campaign:**
  - A fresh campaign: Continue, the station film, the docking still, then play.
  - Jungle, CyberCity and the desert are each entered from the previous clear screen, through their film, exactly once.
  - A reload, then Continue, returns to the saved stage.
  - Checkpoint, death, retry from the checkpoint (no film or opening), restart stage (opening, no film) and pause → Retry stage.
  - Quickplay: no film or story, and the saved campaign is unchanged.
- **Station (authored mission), desktop and phone 844×390:**
  - The campaign plays the authored mission, with named anchors and its 6200-wide world; Quickplay keeps the procedural builder.
  - The bay lockdown and the service shortcut start shut and solid. The analyst opens the lockdown; arming the self-destruct opens the shortcut and starts the 75 s countdown.
  - Captions run in story order: corridor, breach, Packet Six, the knock, then the analyst and her pocket beat (all before arming).
  - Extraction at the shuttle hatch clears the stage.
  - Checkpoints:
    - A current-version checkpoint resumes.
    - An untagged older one whose anchor and state still hold is kept.
    - One that no longer fits resumes from the mission entry, keeping its loadout and earlier clears, with a note.
- **Jungle Planet and CyberCity (authored missions), desktop and phone 844×390:**
  - Each campaign plays its authored mission (6600 wide, named anchors), with its story doors starting shut and solid.
  - Both sides of each fork save the same checkpoint mark, and a retry after death restores it. Jungle: the annex doorway (ground) and the annex roof (canopy). CyberCity: the tunnel doorway and the roof doorway.
  - Jungle: the facility fence (the freight shortcut) opens with the relay. The order holds: mast, recorder, the elves, relay power, the reply during the upload, the hauler. The hauler holds its ramp while the gantry is under fire, and says why.
  - CyberCity: entering the impound saves a checkpoint. The terminal stays locked out while impound security is up. The order holds: scan, toll, bypass tip, lockdown, gate, the courier launch scene, the desert diversion.
  - Saved checkpoint marks:
    - a mark mid-step resumes there;
    - a mark whose trigger never fired is refused;
    - an older-version mark that still fits is kept.
  - Ranged cover: with a crate or boulder between them, a police officer or a ranger never resolves a shot; in the open, each does.
  - Enemy eligibility: Quickplay spawns, the opening walk-in included, stay on each stage's allowlist.
  - Art failure, with one family's sheet missing (dinosaurs, or thugs):
    - a room of only that family stays quiet and never locks;
    - mixed rooms field the other family instead.
- **Ancient Planet Ruins (authored temple), desktop and phone 844×390:**
  - The inner threshold and the extraction passage start shut and solid. The antechamber, the hub of the twin routes, saves a checkpoint.
  - Gallery then tunnel, and tunnel then gallery: one terminal keeps the threshold shut, both open it. A death after the terminals retries at the last terminal.
  - The archive is locked out while rangers hold it. The drive opens the reveal in order: host, FLYZRDS, the seeded human record.
  - The uplink keeps its 22 s and its cue timing (cut ≈0.4, lying ≈0.6, done ≈0.9). Only then does the extraction passage open.
  - The courier holds while the passage is under fire, then extraction completes the campaign.
- **Campaign-wide:**
  - Every spawn on all four missions belongs to an authored room encounter. With the budgets spent, nothing more arrives: no endless spawner stacks with the authored waves.
  - Ruins eligibility: rangers in the tunnel and gallery, Sentries only as the crypt's guardians.
  - Old saves: a checkpoint from before the authored missions (no layout tag) resumes at its anchor with its loadout on all four missions, and each stage plays to its clear (Ruins to the ending).
  - Mission data failures: a mission missing a required anchor falls back to the generated stage. With missions.js itself missing, the campaign plays the generated stages, story intact.
- **Story:** each stage played to its end.
  - Station: countdown, then extraction.
  - CyberCity: gate terminal, launch scene, cleared.
  - Desert: archive scene, uplink hold, ending, Credits.
  - Jungle: relay, then upload.
  - Layouts and anchors at seeds 0, 1, 2³¹−1, 2³¹ and 2³²−1 as the game builds them, with a clear spawn.
- **Armory and grenades:**
  - Refills are one per purchase, capped at 4.
  - One press throws one grenade; at zero stock nothing is thrown.
  - The blast damages an enemy in range.
- **Saves:**
  - an old save without grenades;
  - a saved zero;
  - invalid JSON;
  - a wrong version;
  - tampered unlocks;
  - an out-of-range loadout and checkpoint;
  - storage unavailable: still playable, progress kept for the session.
- **Keyboard (desktop):**
  - move; a held Space jumps once;
  - Z, Up+Z and crouch+Z;
  - X reload, G grenade, P shop, Escape pause, Enter resume.
- **Transitions (`--only=transitions`):**
  - **Boot:** the splash fades out inert and the intro fades in. Skipping leaves the title live at once while the intro fades as an inert ghost, gone within 0.7 s, with focus on the title.
  - **Film:** the footage fades up from black. Skip hands over at once (the scene is live) while the film's last frame dips to black as an inert ghost. The media is released, there is one stage opening, and focus lands on the scene.
  - **Scene → play:** play resumes at once while the scene fades out.
  - **Return to title:** a reveal from black.
  - **Spam:** Enter spam through Continue and the film gives one film close and one docking scene on its first beat. Tap spam on Skip gives the same, because a late pointer click only counts if its press began on that scene's controls.
  - **Essential lines:** a Skip-scene spam replays each essential line once.
  - **Music:** once settled, only the music director's tracks sound, and the film is silent.
  - **Touch:** a scene opening from play dips up from black and releases a held stick.
  - **Media failures:** a late play promise neither reopens the film nor plays media. Missing and stalled films each reach the docking scene once, with no overlay left.
  - **Hidden tab:** a tab hidden mid-dip settles at once to its destination.
  - **Menu reopen:** pausing while the scene fades opens the menu with focus on Resume.
  - **Reduced motion:** both the reduced-effects setting and `prefers-reduced-motion` give no curtain and no ghost.
  - **Direct entry:** Quickplay and FIREFIGHT start in play with no film, scene or curtain.
- **Crouch toggle (`--only=crouch`), with real CDP touches in portrait 390×844 and short landscape 568×320, plus desktop.** The left stick's centre is a native Crouch toggle button (`aria-pressed`); the Jump bar is the touch Jump. Checked:
  - **One tap, one toggle:** latched means pressed, crouched and feet anchored; the next tap releases it. The tap's compatibility click is ignored.
  - **Drag from the centre:** it moves, and while held down it crouches, but it never toggles.
  - **No stray toggles:** a cancelled touch, lost capture and a long press toggle nothing. Two fingers on the centre toggle once.
  - **Stand blocked:** released under a low ceiling, the button is not pressed but the body stays crouched (dashed amber), feet on the deck, and stands once clear.
  - **Jump priority:** latched, the Jump bar stands, jumps, clears the latch and lands standing. Under a low ceiling it does nothing.
  - **Climb priority:** latched at a ladder, pushing up climbs and clears the latch once there is room, and fails safely until then.
  - **Crouched combat:** latched, Fire shoots level from the crouch and Grenade throws low.
  - **Mixed input:** keyboard Down plus a toggle-off stays crouched until the key lifts. Lifting a key keeps the touch's hold.
  - **Pause:** pause releases held contacts but keeps the latch, and resuming is crouched with the button still pressed. Rotation does the same.
  - **Shop:** a Shop tap's follow-up click neither buys nor toggles.
  - **Button activation:** an assistive click, and Enter or Space on the focused button, each toggle once. Space there doesn't jump.
  - **Reset:** retry, stage entry, death and a mode change reset the latch and the button.
  - **Desktop:** held Down is a momentary crouch with the same stand clearance, and there is no latch.
- **Touch, at portrait 390×844, landscape 844×390 and short landscape 568×320:**
  - Three contacts held at once; lifting one keeps the others.
  - Fire dragged onto the ring aims high while firing.
  - Lost capture and touch cancel.
  - Blur and orientation change clear touch and keyboard.
  - A cancelled Shop press, then a legitimate Armory tap, buys exactly once.
  - A Shop tap's follow-up click buys nothing.
  - Pause and stage clear hide the controls.
- **Failing assets:**
  - Missing station backdrop (falls back to the legacy parallax), sprite manifest, atlases, environment and expansion art, the environment atlases on the authored missions (fallback terrain for blocks), or every SFX file: the game stays playable with no script errors.
  - Without its own enemies' sheets, the jungle fields nobody rather than Station enemies.
  - A stage film that is skipped, missing or stalled reaches the docking scene exactly once.
  - Pausing freezes the clock, the countdown and grenade fuses; keeps the same (ducked) music track; and stops combat and story cues.
- **Kill quotas (`--only=quota`):**
  - **Threshold:** the gate holds its locks, its clear rule and its counter at every kill up to T−1 and opens all three on the T-th. Easy, Normal and Hard each open at exactly their target, and all 23 targets stay within their budgets.
  - **Credit:** a three-enemy grenade credits exactly three. Hits on the dead, strays and out-of-room defeats add nothing.
  - **Despawns:** a despawn gives its slot back three times, then the slot is lost.
  - **Failsafes:** blocked lanes degrade the gate to a release with the true count. Running out of ammo releases with the reason. Missing art never seals and never shows met.
  - **Rooms:** re-entry shows the same count and no stale counter outside the room. No lock closes on a player in its doorway.
  - **Objectives:** the impound terminal and the Jungle exit wait on their gates, and the timed escape has no quota.
  - **Checkpoints:** a resume derives the gates behind it as cleared, for current and old saves alike, and a retry resets the unfinished gate to zero.
  - **Isolation:** FIREFIGHT and Quickplay have no gates.
- **Combat behaviors and the kill economy (`--only=combat`), with a seeded `Math.random`:**
  - **Economy:** expected gold and usable ammo per kill against the old roll, for every family, loadout and difficulty. Easy ≥ Normal ≥ Hard, health drops are unchanged, and no ammo is rolled beyond the next purchase.
  - **Defeat path:** bullet and grenade kills share one path, and the callout names exactly what spawned.
  - **Close attacks:** the Breach Infantry telegraph, a hit when standing still, a rooted whiff when dodged, and cancellation by cover at resolve. The Phase Echo feint and its retreat window.
  - **Ranged attacks:** the Sentry's lane hold, brace and downtime, and a wasted brace when the lane is left. The Ravel Scout's volley spacing and damage, its reposition, and no volley from point-blank.
  - **Expansion families:** a whiff hold for the thug, the dinosaur's vulnerable landing (and a wall stopping its pounce), the Dark Elf's line-of-sight penalty, and police pushing in on a blocked lane.
  - **Limits:** the threat cap on each difficulty. Pause freezes a brace, and retry clears every attack. Damage steps are ordered by difficulty.
- **Staged scenes (`--only=staged`):**
  - **Normal completion:** paused simulation, walk, crouch and stand, the camera on actor and remains, five lines in order, the recording's Playback chip and REC marker. Handback at the kneel mark leaves the scuttle step next, the checkpoint saved once, the bay open, focus and inputs clean.
  - **Next and Skip:** Next spam shows every line once. Skip plus Escape spam reaches the same outcome once, with each essential line replayed once.
  - **Checkpoints:** a retry and an untagged old save count the scene's lines as heard.
  - **Fallbacks:** a mark outside the room, or a missing Commando atlas, plays the still fallback with the same outcome.
  - **Touch:** a move stick held into the scene, on a phone, is cleared and doesn't move the player after Skip.
- **Viewport (`--only=viewport`), at 320×568, 390×844, 568×320, 844×390 and desktop:**
  - **Every screen** (title, Settings, Credits, Star Map, Armory, pause, results, FIREFIGHT report):
    - scroll positions stay 0 on the menu layer and the document, even under wheel input;
    - every visible control is fully inside the viewport, and at least 44 px tall on touch;
    - nothing is clipped;
    - every row is reachable, focused and on screen when selected.
  - **Real input:**
    - ArrowDown through the whole Armory keeps focus on a visible row.
    - The grenade is reached by real taps or clicks through tabs and pages, and bought once.
    - Each Settings tab works, a value changes, and Back focuses Settings.
    - Every Credits page is fully on screen, each line on exactly one page, and Home returns to page 1.
    - On the Star Map, FIREFIGHT is reached with Back still in view, and Back focuses Story mode.
  - **Scenes and play:** a still and a staged scene keep Next, Skip and the caption on screen. In play, the canvas, the objective and the touch controls stay inside the viewport.
  - **Rotation and text size:** a portrait-to-landscape rotation re-fits the Armory and keeps focus. At 125% text on 568×320 every row stays reachable.
  - **Flows by tap on 568×320:** Continue (film and scene skipped), checkpoint retry, Quickplay and FIREFIGHT.
- **Staged story beats (`--only=storystage`), desktop, landscape 844×390 and portrait 390×844:**
  - **Jungle relay:** played through (work pose, in view, clear of the caption, handback in the relay chamber's hold zone, upload next, one checkpoint) and skipped twice (same outcome, "Relay live" replayed once).
  - **Ruins archive:** played through (insert, then reveal, then uplink with the hold line, one checkpoint) and skipped.
  - **CyberCity:** the lockdown patrol (seen in view, gestures, exits, once, player keeps moving, never an enemy) and the boarding (walk, key the hatch, board, then the launch stills, then the clear).
  - **Jungle elves:** a two-tick crossing still fires the patrol once and queues all five Priestess lines.
  - **Checkpoints:** an old-style checkpoint past the relay neither replays the walk-and-talk nor loses "Relay live".
  - **Safety:** a wall across a walk forces the fallback, and every mark resolves in its room.
  - **Isolation:** Quickplay and FIREFIGHT run no stagings.
  - **Missing art:** patrols are skipped but their lines still play, the relay plays as stills, and the archive goes straight to its reveal.
- **Check for update (`--only=updater`), on both mounts:**
  - **Up to date:** against the served marker, with the marker below the page's path, a cache-busting query, and every script and stylesheet loaded with `?v=<build>`.
  - **Could not check:** a missing marker (404), offline, a malformed marker, and a marker that never answers (8 s timeout).
  - **Tap to start:** it still works during a check, and a late reply after starting is ignored.
  - **Keyboard and click:** Enter, Space and clicks on the control never start the game.
  - **Update available, then Update now:** against a fresh deployment, it shows Updated, the URL is tidied, its parameters and hash are kept, and there is exactly one navigation. Against stale HTML, it shows "still reaching this server", with no reload loop.
  - **In flight:** Tap to start during an in-flight update keeps the current build.
  - **Storage:** localStorage is identical after an update.
  - **Phones:** at 320×568, 568×320 and 390×844 the splash controls stay on screen without overlap.
- **Comms panel, objective and status lanes (`--only=comms`):**
  - **Layers together:** real Ruins events show at once. The Commando's progress line is in the comms panel, the locked console's hint is an Alert in the status lane, and "1 of 2" is in the objective lane.
  - **System notices stay out of dialogue:** the exit lockout and the old-layout resume notice go to the status lane only. They never enter `story.queue` or the comms panel, and the line already playing isn't delayed or cut.
  - **Announcements:** each notice uses its own region (dialogue, status or alert). Thirty seconds at a locked exit or console announce each notice at most three times (a 12 s quiet window). The countdown gives exactly two alerts, at 30 s and 10 s, and none per second.
  - **Speaker identity without art:** with portraits blocked, the frame keeps its size and shows initials. The name, the channel word and the panel height are unchanged, and the line is announced with the name.
  - **Channel and narrator treatment:** each line carries a channel word (Radio, Signal, Playback, Voice). Narrator lines get a frameless italic treatment. The panel and lanes appear without animation under reduced motion.
  - **Skip:** each essential line plays once as a comms caption, even after a second Skip.
  - **Layout at 320×568, 390×844, 568×320 and desktop:** the longest line under the longest speaker name, the longest alert and the objective with progress, all at once. Nothing is clipped or off screen, and nothing overlaps another layer, the touch controls or the player.
- **Menu cues, loading status and title motion (`--only=polish`):**
  - **Cues:** the four synthesized recipes (tick, confirm, back, denied) are rendered offline. Each is under 0.25 s and distinct, pitched high to low in that order.
  - **Cue triggers:** keyboard arrows tick only when the selection moves, Enter confirms, Escape goes back, and a changed setting ticks. Hover and focus moved by a re-render are silent. A click or tap confirms once, and the touch Menu button ticks once. Locked FIREFIGHT and Quickplay sound denied.
  - **Cue limits:** nothing plays with Sound effects Off or before a gesture unlock. A burst of cues leaves at most two voices, a burst of ticks plays once, and a hidden tab stops them. Story recipes and the in-world interact clip are unchanged.
  - **Loading status:** a spinner and "Loading game data…" show while the sprite atlases load, and Tap to start works meanwhile. The status then reads Ready, announced once. Missing atlases settle as "some art is still on its way". If the game script never arrives, the status settles after 15 s and Tap to start still works.
  - **Title motion:** the backdrop drift and light band run on the title and pause on a hidden tab. They are gone under the Star Map and absent with reduced effects or prefers-reduced-motion. The menu rows don't move.
  - **Repeated cycles:** six passes of all four stages through campaign start, retry, Quickplay and FIREFIGHT end cleanly, with no leftover curtain, ghosts, film or extra music.
- **Perf (`--perf`):** Pixel 5 profile at 1.6 Mbps / 150 ms RTT with 4× CPU throttling.
  - Measures the splash, whether the first tap works, when the title becomes interactive, stage-entry time, and gameplay frame times.
  - Fails if the title takes longer than 15 s or the p95 frame time exceeds 50 ms.

## Manual device matrix

The automated runs use headless Chromium only, with Playwright's device emulation for viewport, touch, DPR and user agent. Real devices still need a pass:

| Device / browser | Status | Check by hand |
| --- | --- | --- |
| iPhone (iOS Safari), portrait + landscape | **untested** | First tap and intro with sound, film playback inline with sound after Continue, Low Power Mode (films may be blocked, which should fall through to the opening), safe areas and home indicator around the Jump bar and sticks, three-finger touch, app switch and resume (audio and music), haptics absent (Safari has no vibration) |
| iPad (Safari), both orientations | **untested** | HUD strip and objective spacing in portrait, controls at tablet size, keyboard if attached |
| Android phone (Chrome), portrait + landscape | **untested** | Same as iPhone, plus haptics (vibration on fire, grenades, Jump), the back gesture during play (should pause), notch/cutout |
| Low-end Android (2–3 GB RAM) | **untested** | Startup on mobile data, frame pacing during automatic fire and grenade blasts, stage entry (layout generation runs on the main thread) |
| Desktop Firefox / Safari | **untested** | Fonts, HUD text, keyboard, audio unlock |
| Desktop Chrome | automated (headless) | — |

What the automation does and doesn't touch:

- **Keyboard:** the smoke suite sends real key events (move, Jump, fire, aim, reload, grenade, shop, pause). The playthrough bot writes the game's keyboard state directly, so it exercises the controls' effects, not key-event delivery.
- **Touch:** the smoke suite drives real multi-touch through CDP in portrait 390×844, landscape 844×390 and short landscape 568×320. The playthroughs on `--phone` and `--portrait` use the same emulated device and layout, with the bot's keyboard state as input, not touches.
- **Not played on real hardware:** none of the four authored missions has been played end to end on a real phone, tablet, Firefox or Safari, and no human has played any of them. Their timings above are bot runs only.

## Release QA: menu cues, loading status, title motion

Run on headless Chromium against the baseline `0c0f164`:

- `node tests/node-checks.mjs`: 165 passed, 0 failed.
- `node tests/smoke.mjs`: 294 passed, 0 failed (197 s). This includes the new `polish` group (17 checks), `mounts` (`/` and `/SPACE_COMMANDO/`), `saves` (old saves and checkpoints), `campaign`, `missions` (four entries and exits), `firefight` (clear-only unlocks, retry/new map, blocked spawns, campaign-save isolation) and `assets` (missing media).
- `--perf` (Pixel 5, 1.6 Mbps / 150 ms, 4× CPU), two runs each:

  | Measure | Baseline `0c0f164` | This branch |
  | --- | --- | --- |
  | Splash | 312–355 ms | 339–353 ms |
  | Title interactive | 5.50–5.62 s | 5.60–5.62 s |
  | KB loaded by the title | 826 | 837 (code only, no new media) |
  | Stage frames p50 / p95 | 16.7 / 16.8 ms | 16.7 / 16.7–16.8 ms |
  | Animated-title frames p50 / p95 | 16.7–33.3 / 33.4 ms | 16.7 / 33.4 ms |

- Playthroughs: every run cleared with 0 script errors. These are bot times, not human ones.

  | Run | Times |
  | --- | --- |
  | Station, first-clear, desktop | 8:02 crawlway, 7:53 catwalk |
  | Jungle canopy, first-clear | 7:27, 1 death |
  | CyberCity, first-clear, `--phone` | 6:29 tunnel |
  | Ruins, first-clear, `--portrait` | 6:54 tunnel first, 7:09 gallery first |
  | FIREFIGHT Jungle, first-clear | 3:57 and 3:09 |
  | CyberCity `--save=old` | 2:00 and 3:05 |
  | Station expert | 4:38 and 4:31 |

- **Not covered:** no real iOS Safari or Android Chrome device, which are emulated with Playwright's Pixel 5 profile. No Firefox or Safari desktop. No human first clears, so the 15-minute target is still unmeasured. Bot first clears land at about 6.5–8 minutes, and the gap should be judged from human playtests and feedback before any waves or delays are added.
