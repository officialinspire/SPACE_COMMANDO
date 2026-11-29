# SPACE COMMANDO smoke tests

The game ships as static files with no build step. These checks exercise
that build exactly as it's served: from the repository root, at both `/`
and `/SPACE_COMMANDO/` (as on GitHub Pages).

| File | What it is | Needs |
| --- | --- | --- |
| `serve.mjs` | Static server mounting the repo at `/` and `/SPACE_COMMANDO/`, with Range support for media | Node 18+ |
| `node-checks.mjs` | Manifests and image bounds, story data cross-references, media files, layouts and story anchors over edge and random seeds, and the authored campaign missions | Node 18+ |
| `smoke.mjs` | Browser suite: entry paths, story, Armory, saves, keyboard, touch, asset failures, pause, optional throttled perf | Node 18+, Playwright + Chromium |
| `playthrough.mjs` | A bot that plays the authored Station campaign from the normal entry point (splash, intro, Star Map, Continue, film and docking scene skipped) to extraction, and reports segment times | Node 18+, Playwright + Chromium |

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
node tests/playthrough.mjs --route=crawlway,catwalk
```

```bash
node tests/playthrough.mjs --route=crawlway --phone --difficulty=hard
```

- `node-checks.mjs` takes about 40 s. Add `--seeds 50` for more random seeds; each stage build costs about 0.8 s. Set `VERBOSE=1` to print every pass.
- `smoke.mjs` takes about 80 s. `--perf` adds a throttled startup and frame-pacing report, and `--list` prints the group names.
- `serve.mjs` serves the game for manual play at http://localhost:8080/ and http://localhost:8080/SPACE_COMMANDO/.

Both scripts exit non-zero on any failure. `smoke.mjs` starts its own server on a free port.

The browser suite changes nothing on disk. It adds one test hook to the copy of `index.js` it serves to the browser, exposing the game's scope as `window.__ev` so it can set up states and read results.

- `playthrough.mjs` takes about 2 minutes for the two routes. Add `--debug` for the bot's room trail and the final encounter state.

## Authored missions (node checks)

For each stage with a `mission` in story.js, the node checks build the mission from missions.js with full validation and check:

- start → exit route, ladders, headroom, no softlocks, and every room, anchor and encounter entry reachable;
- every story anchor placed by name and reachable in its phase;
- each door's solid filling its connector;
- each story door blocking when shut and reaching when open, with the Station service shortcut shorter open than shut;
- each room's encounter locks sealing the way on;
- each branch alone reaching the rejoin room, and both branch entrances shut making it unreachable;
- an idealized escape run from the console against the countdown, which must use under half of it.

## Station playthrough times

The estimated budget for an active first clear on Normal is about 15 minutes (12–18 is the playtest target). It splits into 3 minutes of ingress (collar, quarantine deck, either branch), 4 of investigation (the observation bay, analyst and lockdown), 5 of engineering (gantry to the upper console) and 3 of extraction (the 75 s countdown included).

Measured with `playthrough.mjs` on Normal (seed and spawns vary per run):

| Route | Entry | Ingress | Investigation | Engineering | Extraction | Total | Escape left |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Crawlway | desktop 1280×720 | 1:08 | 0:32 | 0:30 | 0:33 | 2:43 | 0:42 of 1:15 |
| Crawlway | phone 844×390 | 1:07 | 0:33 | 0:28 | 0:34 | 2:42 | 0:41 of 1:15 |
| Catwalk | desktop 1280×720 | 2:25 | 0:31 | 0:29 | 0:33 | 3:59 | 0:42 of 1:15 |

These are bot times: a lower bound, not a forecast of human play. The bot knows the route, never explores the crew quarters or reads a caption, aims instantly, and takes almost no damage. The idealized escape from the node checks is 33 s. The bot used 33–34 s, which leaves a margin of about 40 s for touch play. Human timings still need a playtest.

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
  - Missing station backdrop (falls back to the legacy parallax), sprite manifest, atlases, environment and expansion art, or every SFX file: the game stays playable with no script errors.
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
