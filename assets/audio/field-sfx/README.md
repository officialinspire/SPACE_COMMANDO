# SPACE COMMANDO combat sound sources

These MP3s are trimmed, faded and gain-adjusted mono game cues. Every source in the table except the war horn is labeled [CC0 1.0](https://creativecommons.org/publicdomain/zero/1.0/) by its uploader or pack; the horn came from the project owner with no licence record (see its row). The YouTube links show where three clips were discovered. The file inputs came from the linked Freesound high-quality previews and the Kenney and Ogrebane source packs.

| File | Suggested event | Source and creator | YouTube preview |
| --- | --- | --- | --- |
| [pistol-fire.mp3](pistol-fire.mp3) | Pistol round | [Single Pistol Gunshot 3.2.wav by morganpurkis](https://freesound.org/people/morganpurkis/sounds/388194/) | [Pistol preview](https://www.youtube.com/watch?v=MA70sPBdzgI) |
| [rifle-fire.mp3](rifle-fire.mp3) | One rifle round for automatic fire | [Machine Gun 001 - single shot.ogg by pgi](https://freesound.org/people/pgi/sounds/212601/) | [Rifle preview](https://www.youtube.com/watch?v=qgl5Ju4h_UY&t=44s) |
| [shotgun-fire.mp3](shotgun-fire.mp3) | One shotgun shell, regardless of pellet count | [shotgun-one-shot.wav by DeltaCode](https://freesound.org/people/DeltaCode/sounds/668353/) |  |
| [laser-fire.mp3](laser-fire.mp3) | One laser discharge | [Kenney, Sci-Fi Sounds, laserSmall_003.ogg](https://opengameart.org/content/sci-fi-sounds) |  |
| [grenade-explosion.mp3](grenade-explosion.mp3) | Grenade detonation (the throwable, through the capped `blast` group) | [Explosion / Gun by SamsterBirdies](https://freesound.org/people/SamsterBirdies/sounds/587445/) |  |
| [pistol-reload.mp3](pistol-reload.mp3) | Pistol reload start | [Taurus G2c Magazine Release by NoonerBear](https://freesound.org/people/NoonerBear/sounds/589845/) |  |
| [rifle-reload.mp3](rifle-reload.mp3) | Rifle reload start | [Assault Rifle Reload by qubodup](https://freesound.org/people/qubodup/sounds/815879/) |  |
| [shotgun-pump.mp3](shotgun-pump.mp3) | Shotgun reload completion | [R870 Pump 1 by qubodup](https://freesound.org/people/qubodup/sounds/844178/) |  |
| [laser-reload.mp3](laser-reload.mp3) | Laser cell recharge start | [Power Charge by Sojan](https://freesound.org/people/Sojan/sounds/407052/) |  |
| [alien-hurt.mp3](alien-hurt.mp3) | Ravel Scout hurt | [Creature Monster Alien Vocal FX-6.wav by CVLTIV8R](https://freesound.org/people/CVLTIV8R/sounds/803033/) |  |
| [ghost-hurt.mp3](ghost-hurt.mp3) | Phase Echo hurt | [Creepy Ghost Hit by gmoney514093](https://freesound.org/people/gmoney514093/sounds/363175/) | [Ghost preview](https://www.youtube.com/watch?v=ijxM06JGxOc&t=564s) |
| [robot-damaged.mp3](robot-damaged.mp3) | Sentry Unit hurt | [videogame sci-fi metalish damage efect by saangosu](https://freesound.org/people/saangosu/sounds/781093/) |  |
| [robot-move.mp3](robot-move.mp3) | One Sentry Unit locomotion cue | [MnG - Mech Step.wav by SergeyIonov](https://freesound.org/people/SergeyIonov/sounds/467401/) |  |
| [zombie-hurt.mp3](zombie-hurt.mp3) | Breach Infantry hurt | [Ogrebane, Monster Sound Effects Pack, monster-3.wav](https://opengameart.org/content/monster-sound-effects-pack) |  |
| [war-horn.mp3](war-horn.mp3) | The ranger patrol's horn, far off, in the Jungle canopy (story cue `war-horn`, low-passed, played only with no line on screen) | `War Horn Dark Cinematic Sound Effect.mp3`, uploaded by the project owner; no creator or licence record (not CC0-confirmed) |  |

Use the gun sounds once per confirmed round. Apply a short per-enemy cooldown to hurt cues. Trigger robot locomotion on steps or movement transitions so it stays sparse. The current weapon list has no grenade event. Use the detonation clip once that event exists.

## Faction special cues

Each special plays its cues once per event through `combat-audio.js`, within the existing voice limits (enemy 6, hurt 3, move 2; the oldest voice in a full group is cut). When a cue name has no field clip it plays from `combat-bank.mp3`, which has every name below. If Web Audio is unavailable, only defeats fall back to `enemy_death.mp3`; the other cues stay silent.

| Event | When it plays | CyberCity Police | CyberCity Thug | Jungle Dinosaur | Dark Elf Ranger |
| --- | --- | --- | --- | --- | --- |
| Charge (tell) | Windup starts; a tell that cancels and restarts within 0.9 s does not repeat it | `robotWarn` | `zombieWarn` | `alienWarn` | `ghostWarn` |
| Attack / movement | Trigger frame resolves: shot, dash launch or pounce leap | `rifleFire` (Breach Pulse) | `robotAttack` (Shock Dash) | `alienAttack` (Pounce Bite) | `laserFire` (Violet Lance) |
| Landing | Pounce touches down, starting the vulnerable recovery | — | — | `robotMove` (heavy step, *move* group) | — |
| Impact on a solid | Dash or pounce stops on cover or a wall; Breach Pulse breaks on a solid | `robotAttack` | `robotDown` | `robotMove` | — (the lance ends in sparks) |
| Player hit | The special's one hit lands | `player_damage.mp3` (shared) | same | same | same |
| Hurt | One per enemy per 260 ms | `robotHurt` | `zombieHurt` | `alienHurt` | `ghostHurt` |
| Defeat | Once, when the enemy is removed | `robotDown` | `zombieDown` | `alienDown` | `ghostDown` |

## Music tracks

Music plays through HTML audio elements, separate from these cues, so the Music and Sound effects levels stay independent. Stage themes are chosen by stage ID: menu, `station` (Space Station Level 1 Ambient), `jungle`, `cyber`, `desert`. The story cues are the docking scene (Orbital Station Ambient Cutscene), the CyberCity launch scene and the CyberCity clear screen (CyberCity Escape, Cloudline Break), the archive reveal (Desolate Desert Ruins), the Space Station clear screen (Jungle Planet Emergency Crash Landing), and Mission complete (Iron and Sand, Instrumental Credits). If a story cue can't load, the matching stage theme stands in; if a stage theme and its legacy fallback can't load, the menu theme stands in. Either way the missing track is retried 15 s later the next time it's wanted.

### Director behaviour

Each frame the director turns the screen into one desired track plus an entry key. A new key (a new stage entry, scene opening, clear screen or completion) starts a story cue or stage theme from the top. The same key (pause, Shop, Settings from pause, game over and Retry, a hidden tab, mute and unmute) continues from the same position.

- **Fades:** linear in gain from wherever the track is, so any fade can be cancelled or reversed. Fade-in is 900 ms and only advances once the track is actually playing. Fade-out is 700 ms. At most one track fades in and one fades out; any older one stops.
- **Ducking:** pause, pause Settings and game over duck the current track to 0.45, the Shop to 0.6, major radio beats to 0.72, and an attack tell near the player to 0.62 for 700 ms. Each track eases its own duck with a 120 ms attack and a 300 ms release time constant. An outgoing track keeps the duck it had.
- **Music level:** eases over 150 ms, so muting fades out.
- **Stale playback:** a play request or media event that arrives after a track stopped being wanted, or after the tab was hidden, can't restart it.
- **Failures:** a track that hasn't started within 10 s hands over to its stand-in and is retried later.
- **Streaming:** sources are set only when a track is first wanted, so boot fetches no music and only active tracks stream.
- **Credits:** Mission complete starts Iron and Sand (Instrumental Credits). Its Credits screen continues the same track without restarting it, and Credits opened from the title starts it fresh.


## Story cues

Story events (radio key-ups, doors, the scuttle, the courier launch and the archive) play short cues defined in `story.js` (`SFX`). They play through a story bus in `combat-audio.js`, on the same Sound effects master and limiter as combat. The bus holds at most 4 voices, ducks to 0.55 while a caption is on screen, and stops every pending, delayed or looping cue on Skip, scene close, retry, stage transitions, the star map, Sound effects off, and a hidden tab.

| Cue | When | Source | License |
| --- | --- | --- | --- |
| `radio-in` / `radio-out` | A radio exchange opens / closes (once each per exchange; see Dialogue channels) | Synthesized (`commsOpen`: a soft 1.25 → 1.85 kHz chirp and a breath of band-limited carrier; `commsClose`: a release breath and one falling step) | Original, part of the game code |
| `comms-switch` | Another remote voice takes an open channel | Synthesized (one soft band-passed key click) | Original |
| `playback-start` / `playback-stop` | A recovered recording starts / ends | Synthesized (tape spin-up over 60 Hz hum, then the archive stutter / a transport click and wow down) | Original |
| `analyst-signature` | Both plays of the Analyst's packet-six recording; renders sample-identical every time | Synthesized (1.4 kHz carrier with two knocks and a hiss bed) | Original |
| `playback-glitch` | Inside `playback-start` (no longer on every recorder and archive line) | Synthesized (fixed stutter of short square blips) | Original |
| `bulkhead-servo` | A story door opening (once per real unlock; checkpoint reloads are silent) | `robot-move.mp3` at 0.62× rate, low-passed | CC0 1.0 (SergeyIonov) |
| `seal-release` | 0.32 s after the servo | Synthesized (decaying high hiss) | Original |
| `relay-startup` | Jungle relay power, each archive terminal | `laser-reload.mp3` at 0.85× rate | CC0 1.0 (Sojan) |
| `station-alarm` | Arming the self-destruct (six restrained pulses) | Synthesized (two-tone square through a low-pass) | Original |
| `distant-blast` | 50 s and 22 s left on the countdown | `grenade-explosion.mp3` at 0.72×, low-pass 600 Hz (about 12 dB under the station theme) | CC0 1.0 (SamsterBirdies) |
| `station-blast` | Space Station clear screen | `grenade-explosion.mp3` at 0.6×, low-pass 1.3 kHz | CC0 1.0 (SamsterBirdies) |
| `courier-ignition` | CyberCity launch scene, first frame | Synthesized (low rumble sweep over a sub tone) | Original |
| `ship-fire` | One second into the launch: three brief exterior shots | `laser-fire.mp3` at 0.6×, low-passed | CC0 1.0 (Kenney) |
| `archive-wake` | Archive reveal, first frame | Synthesized (detuned saw drone, opening filter) | Original |
| `fly-buzz` | Archive reveal, host frame (very faint) | Synthesized (saw with a 28 Hz flutter) | Original |

Missing files: if a field clip fails to load or decode, its cue is silent (no fallback). The synthesized cues need no files. Dialogue never depends on these cues; every line is a caption.

## Dialogue channels

There is no recorded speech: every line is a caption, readable with Sound effects off. The cues only say *how* a line arrives, by the speaker's `channel` in `story.js`.

| Channel | Speakers | What plays |
| --- | --- | --- |
| `radio` (remote) | Squad Leader, Squad channel, Fleet Commander, Police Commander, Interference | **Open:** `radio-in` once when the exchange opens. **Close:** `radio-out` once nobody has followed for 650 ms; a line queued within that time keeps the channel open. **Changes:** another remote voice is one `comms-switch` click; the same voice again gets nothing. **Bed:** a faint band-passed carrier hiss, 1.9 kHz at about −33 dB before the master, under remote lines. |
| `present` (here, in person) | Commando, Dark Elf Priestess, Thug Leader, narration | Nothing: dry. An open radio exchange stays open around a reply, and its bed pauses under the reply. |
| `recording` (recovered) | Unknown signal, Analyst's log, Colonial recorder, Archive | **Start:** `playback-start` (spin-up and stutter) when a recording starts; a radio exchange is closed first. **End:** `playback-stop` when it ends. **Bed:** tape hiss over a 60 Hz hum underneath. The Analyst's `analyst-signature` still plays on her two lines. |

**Where the beds sit:** they play on the story bus (ducked under captions, capped, Sound effects master). They stop on pause, Skip, scene close, retry, stage changes, Sound effects off and a hidden tab, and come back with the next tick of the line they belong to. A scene's lines open their own exchange; a scene that ends by itself closes it, and Skip cuts everything.

## Gameplay foley

All original recipes in `combat-audio.js`, played on the sound-effects master in small capped groups: foley 2, self 1, pickup 2. Each has a minimum gap so repeats never stack.

| Cue | When | Recipe |
| --- | --- | --- |
| `jumpGround` | A ground jump that happens (buffered and coyote jumps included) | Boot push-off (120 → 62 Hz thump, rubber scuff) and two small kit ticks, 0.12 s |
| `jumpAir` | The air jump, when it fires | Suit assist: a restrained 230 → 380 Hz triangle pulse with a soft high air puff, 0.15 s, quieter than the ground jump |
| `suitHit` | The player takes damage | A dull suit impact and an armour crackle, 0.12 s, at most one per 120 ms |
| `interact` | Using a story console, switch or terminal | A dry key press and a low acknowledge tone |
| `pickupAmmo` / `pickupGold` / `pickupHealth` | Collecting a pickup | Two magazine clicks / a small 1.57 → 2.35 kHz credit chime / a warm rising pair |
| `grenadeThrow` | A grenade leaves the hand | The pin's ting and a short low whoosh |
| `alert` (interface bus) | A fresh critical status: a sealed exit, a locked console | A soft two-note fall in the mid band, never on counter updates or repeats |

## Attack tells through gunfire and music

- **Their own group:** tells (`*Warn`) have a `tell` voice group (cap 3), so attacks and defeats filling the enemy group can't cut them.
- **Level:** they play at 0.56 (was 0.48) before distance attenuation.
- **Gun-bus dip:** a tell dips the gun bus to 0.32 within 25 ms, holds for 0.3 s (a windup's length) and recovers over 0.4 s. The dip was 0.55 before.
- **Music dip:** a tell also dips the music to 0.62 for 700 ms.
- **Measured** with `tests/audio-audition.mjs` (the `tells` scenario: sustained automatic rifle fire over the Station theme), in the 1–4 kHz band, against what plays underneath:

  | | Median margin |
  | --- | --- |
  | Before | 5.0 dB |
  | After | 7.4–8.7 dB (run to run) |

  Tells stay at least 7.7 dB over the music in every run.

## Audit: every shipped cue

The cues were measured from the files (length, peak, RMS, loudest 150 ms, spectral centroid) and the bank segments. They were then checked in context with `tests/audio-audition.mjs`, which records the game's own output while it plays, and `--sampler`, which renders every synthesized cue in turn. The audition is measured and rendered, not listened to on a device.

### Menus and transitions

| Cue | Decision | Why |
| --- | --- | --- |
| UI `tick`, `confirm`, `back`, `denied` (synth) | Keep | Distinct from gunfire and speech, capped at two, deterministic |
| UI `alert` | Added | Critical status notices (sealed exit, locked console) were silent |
| Music director (stage themes, story cues) | Keep, remix | A tell now dips the theme briefly (above) |
| `War Horn Dark Cinematic Sound Effect.mp3` (repository root) | Not wired | A 12 s cinematic horn with no place in the cue set; left unused. It has no source record |

### Movement

| Cue | Decision | Why |
| --- | --- | --- |
| `player_jump.mp3` (legacy HTML clip) | Retire, replace | One clip served both jumps (the air jump was the same clip at 1.3×). It has no source record, ran 0.56 s, and went through HTML audio outside the buses. Replaced by `jumpGround` and `jumpAir`; the file is removed |
| Landing, footsteps, ladders | No cue, by design | Frequent and already clear on screen; a cue each would clutter the mix |
| `robot-move.mp3` (Sentry steps) | Keep | Sparse cadence, clear |

### Weapons and reloads

| Cue | Decision | Why |
| --- | --- | --- |
| `pistol-fire`, `rifle-fire`, `shotgun-fire`, `laser-fire` | Keep | Cleared CC0 clips, peaks −4.6 to −9.1 dBFS, level-matched |
| `pistol_shoot.mp3`, `rifle_shoot.mp3`, `shotgun_shoot.mp3`, `laser_shoot.mp3` | Keep (fallback only) | Used only without Web Audio. They clip (+1.2 to +2.7 dBFS peaks) and have no source record: retire them when the no-Web-Audio path goes |
| Reload clips and the bank's `*Ready` and `shotgunReload` | Keep | Short, distinct |
| `dryFire` (bank) | Keep, remix | Hammering an empty trigger played a click per tap (about 95 in 30 s in the Jungle audition). Now one per tap, never closer than 120 ms |

### Grenade

| Cue | Decision | Why |
| --- | --- | --- |
| `grenade-explosion.mp3` | Keep | Clear and capped (`blast` 2) |
| Grenade throw | Added `grenadeThrow` | The throw itself was silent |
| No grenades left | Keep (the dry click) | |

### Enemy tells and impacts

| Cue | Decision | Why |
| --- | --- | --- |
| Bank `*Warn` (all families and factions) | Keep, remix | Their own group, a higher level, and deeper gun and music dips (above) |
| Bank `*Attack`, `*Down` and the field `*Hurt` clips | Keep | Short, readable; hurt cues are already limited per enemy |
| `enemy_death.mp3` | Keep (fallback only) | Plays a defeat only without Web Audio; no source record |
| `combat-bank.mp3` provenance | Flag | No source record. It supplies the tells, attacks and defeats; recover its source, or replace it with original or cleared cues |

### Player damage

| Cue | Decision | Why |
| --- | --- | --- |
| `player_damage.mp3` | Replace (kept as fallback) | It clips (+0.2 dBFS peak), has no source record, and played through HTML audio outside the voice caps and hidden-tab stop. Replaced by `suitHit` |

### Dialogue

| Cue | Decision | Why |
| --- | --- | --- |
| `radio-in` / `radio-out` | Remix | They keyed on every speaker change and after any interruption: four squelches for the four breach lines, and the Jungle channel reopened mid-exchange. Now one open and one close per exchange (`commsOpen` / `commsClose`) |
| `squelch` recipe | Retire | Superseded by the comms recipes |
| `comms-switch`, the radio bed, the recording bed, `playback-start`, `playback-stop` | Added | The dialogue channels (above) |
| `playback-glitch` | Remix | It played on every recorder and archive line; now once, inside `playback-start` |
| `analyst-signature` | Keep | Story-critical, sample-identical each play |

### Doors and objectives

| Cue | Decision | Why |
| --- | --- | --- |
| `bulkhead-servo`, `seal-release`, `relay-startup`, `station-alarm`, `distant-blast`, `station-blast`, `courier-ignition`, `ship-fire`, `archive-wake`, `fly-buzz` | Keep | Each heard once per event in the auditions, under captions |
| `select_sfx.mp3` (in-world interaction) | Replace (kept as fallback) | A 1.9 s file with a long tail and no source record, through HTML audio. Replaced by `interact` |

### Pickups

| Cue | Decision | Why |
| --- | --- | --- |
| Ammo, gold, health | Added `pickupAmmo`, `pickupGold`, `pickupHealth` | Collecting was silent (a floating label only) |

### UI warnings

| Cue | Decision | Why |
| --- | --- | --- |
| `denied` | Keep | |
| `alert` | Added | See Menus |
