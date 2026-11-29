# SPACE COMMANDO smoke tests

The game ships as static files with no build step. These checks exercise
that build exactly as it's served: from the repository root, at both `/`
and `/SPACE_COMMANDO/` (as on GitHub Pages).

| File | What it is | Needs |
| --- | --- | --- |
| `serve.mjs` | Static server mounting the repo at `/` and `/SPACE_COMMANDO/`, with Range support for media | Node 18+ |
| `node-checks.mjs` | Manifests and image bounds, story data cross-references, media files, layouts and story anchors over edge and random seeds, and the authored campaign missions | Node 18+ |
| `smoke.mjs` | Browser suite: entry paths, story, Armory, saves, keyboard, touch, asset failures, pause, optional throttled perf | Node 18+, Playwright + Chromium |
| `playthrough.mjs` | A bot that plays an authored campaign mission (Station, Jungle Planet, CyberCity) from the normal entry point (splash, intro, Star Map, Continue, film and opening scene skipped) to the clear, and reports times per room and per pacing segment | Node 18+, Playwright + Chromium |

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
- `smoke.mjs` takes about 65 s. `--perf` adds a throttled startup and frame-pacing report, and `--list` prints the group names.
- `serve.mjs` serves the game for manual play at http://localhost:8080/ and http://localhost:8080/SPACE_COMMANDO/.

Both scripts exit non-zero on any failure. `smoke.mjs` starts its own server on a free port.

The browser suite changes nothing on disk. It adds one test hook to the copy of `index.js` it serves to the browser, exposing the game's scope as `window.__ev` so it can set up states and read results.

- `playthrough.mjs` plays every branch of the stage's mission unless `--route=` names one (a `branches` id in missions.js); each run takes 1–3 minutes. It fails if a run doesn't clear, logs a script error, or meets an enemy off the stage's allowlist. Add `--debug` for the bot's room trail and the final encounter state.

## Authored missions (node checks)

Station, Jungle Planet and CyberCity each name a `mission` in story.js. For each one, the node checks build the mission from missions.js with full validation and check:

- start → exit route, ladders, headroom, no softlocks, and every room, anchor and encounter entry reachable;
- every story anchor placed by name and reachable in its phase;
- each door's solid filling its connector;
- each story door blocking when shut and reaching when open, with the Station service shortcut shorter open than shut;
- each room's encounter locks sealing the way on;
- each branch alone reaching the rejoin room, and both branch entrances shut making it unreachable;
- an idealized escape run from the console against the countdown, which must use under half of it (Station);
- enemy eligibility: every roster family is on the stage's allowlist, each encounter draws only from its room's list, and the dinosaurs get a run of their minimum length at an entry of every set they're in;
- story wiring: trigger zones, checkpoint marks and the four pacing segments resolve.

## Campaign playthrough times

Each mission has a design budget of about 15 active minutes for a first clear on Normal (12–18 is the playtest target), in four segments of 3/4/5/3 minutes:

| Mission | Segments |
| --- | --- |
| Station | ingress (collar, quarantine, a branch) · investigation (the bay, analyst, lockdown) · engineering (gantry to the console) · extraction (the 75 s countdown) |
| Jungle Planet | landing (crash basin) · traversal (ravine floor or canopy) · facility and relay (annex, perimeter, upload) · extraction (freight gantry to the hauler) |
| CyberCity | entry (scan lane, toll alley) · bypass (utility tunnel or neon roof) · impound (lockdown, climb, terminal, response team) · launch (the courier berth) |

A segment starts when the player first enters one of its rooms, or when its story step begins. Measured with `playthrough.mjs` on Normal:

| Mission · route | Entry | Segments (budget 3/4/5/3) | Total |
| --- | --- | --- | --- |
| Station · crawlway | desktop | 1:07 · 0:33 · 1:52 · 0:35 | 4:06 |
| Station · catwalk | desktop | 2:25 · 0:32 · 0:28 · 0:34 | 4:00 |
| Jungle · ravine floor | desktop | 1:46 · 1:50 · 2:20 · 1:44 | 7:40 |
| Jungle · ravine floor | phone 844×390 | 1:24 · 1:49 · 2:20 · 1:44 | 7:18 |
| Jungle · canopy | desktop | 1:48 · 0:16 · 1:04 · 1:44 | 4:51 |
| Jungle · canopy | phone 844×390 | 1:46 · 0:16 · 1:05 · 1:44 | 4:50 |
| CyberCity · utility tunnel | desktop | 0:26 · 1:49 · 1:41 · 0:20 | 4:16 |
| CyberCity · utility tunnel | phone 844×390 | 0:26 · 1:49 · 1:41 · 0:20 | 4:16 |
| CyberCity · neon roof | desktop | 0:28 · 0:33 · 1:41 · 1:48 | 4:30 |
| CyberCity · neon roof | phone 844×390 | 0:28 · 0:32 · 1:41 · 1:48 | 4:29 |

The Station escape left 0:40–0:41 of the 75 s countdown; the idealized run in the node checks uses 33 s.

These are bot times, not a forecast of human play:

- The bot knows the route, aims instantly, takes almost no damage, skips optional rooms (the Station crew quarters, the Jungle recorder) and ignores captions.
- It also fights badly where humans fight well: dinosaurs, and rangers on ledges. Several Jungle rooms only opened on the lock's 100 s safety timeout (the `locks` line of each run), so Jungle times there measure that timeout, not a clear.
- Human first-clear times still need a playtest.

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
