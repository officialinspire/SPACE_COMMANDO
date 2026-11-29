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
