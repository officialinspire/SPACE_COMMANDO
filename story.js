// Campaign story data: speakers, radio lines, one-shot triggers, staged
// objectives and the three still-image scenes. index.js runs it; nothing
// here is shown on the star map or in Quickplay, which has no story.
//
// Anchors are placed by station-layout.js (placeStory) on validated
// surfaces: `chunks` are indexes into the stage plan, `decks` index DECK_Y
// (0 lower, 1 middle, 2 upper) in preference order, `f` is the position
// across the chunk. A door is a full-height barrier at the end of a chunk
// that stays shut until the listed anchors are done, so the player can't
// pass a required interaction they could no longer walk back to.
(function (root) {
  'use strict';

  // Speaker IDs are roles until the cast has names. `signal` is a voice the
  // player can't identify yet; the same recording later plays as `analyst`.
  const SPEAKERS = {
    // `channel` sets how a speaker's lines sound around their captions
    // (index.js lineSfx; captions read the same in silence):
    //   radio      remote, over comms: the exchange opens with comms-open and
    //              closes with comms-close once nobody follows; another remote
    //              voice on the open channel is one soft comms-switch click,
    //              never a new squelch; a faint carrier bed under it
    //   present    here, in person, visibly: dry, no channel cue; an open
    //              exchange stays open around a reply
    //   recording  a recovered recording: playback-start (spin-up and the
    //              archive stutter), tape hiss over hum while it plays,
    //              playback-stop when it ends
    // `sfx` still plays on each of a speaker's lines when set.
    commando: { label: 'Commando', faction: 'commando', channel: 'present' },
    'squad-leader': { label: 'Squad Leader', portrait: 'squad-leader', radio: true, channel: 'radio', faction: 'squad' },
    squad: { label: 'Squad channel', radio: true, channel: 'radio', faction: 'squad' },
    signal: { label: 'Unknown signal', faction: 'signal', channel: 'recording' },
    analyst: { label: 'Analyst · recovered log', portrait: 'analyst', faction: 'signal', channel: 'recording' },
    commander: { label: 'Fleet Commander', portrait: 'commander', radio: true, channel: 'radio', faction: 'fleet' },
    priestess: { label: 'Dark Elf Priestess', portrait: 'elf-leader', faction: 'elf', channel: 'present' },
    'police-commander': { label: 'Police Commander', portrait: 'police-commander', radio: true, channel: 'radio', faction: 'police' },
    'thug-leader': { label: 'Thug Leader', portrait: 'thug-leader', faction: 'thug', channel: 'present' },
    recorder: { label: 'Colonial recorder', faction: 'archive', channel: 'recording' },
    interference: { label: 'Interference', radio: true, channel: 'radio', faction: 'signal' },
    archive: { label: 'Archive', faction: 'archive', channel: 'recording' },
    narration: { label: '', channel: 'present' }
  };

  // The analyst's last transmission. Heard as an unknown signal on the way
  // in and again at her remains, with the same text and signature tag.
  const PACKET_SIX = 'Packet six. Observation bay. If you hear this, knock twice.';
  const PACKET_SIGNATURE = 'PKT-06 · 1.4 kHz carrier';

  // Every caption has a stable id. Banter plays on safe stretches; pressure
  // points get one short `urgent` line that cuts in. `hold` gives a reveal
  // a minimum reading time in ms.
  //
  // Queue priority: urgent, then `priority: 'essential'` (an instruction or
  // plot fact), then banter. An urgent line drops queued banter but never an
  // essential line; essential lines go ahead of banter already waiting. A
  // line is skipped if it went stale before its turn: `untilStep` (that
  // objective is done) or, for banter, its trigger's `until` point (the
  // player passed it).
  const LINES = {
    // Docking (scene)
    'dock-ramp': { speaker: 'squad-leader', text: 'Easy on the ramp.' },
    'dock-door': { speaker: 'commando', text: 'Last time you said “easy,” we bought a door.' },
    'dock-squad': { speaker: 'squad', text: 'That door had it coming.' },
    'dock-orders': { speaker: 'commander', text: 'Recover the analyst and her drive. If this channel drops, follow her beacon. Not the station’s.', priority: 'essential' },
    'dock-seal': { speaker: 'squad-leader', text: 'Seal’s open. No pressure on the other side.' },
    'dock-hotel': { speaker: 'squad', text: 'No air, no lights, no welcome party. Five stars.' },

    // Space Station
    'corridor-tomb': { speaker: 'squad', text: 'Smells like a tomb with good lighting.' },
    'breach-hold': { speaker: 'squad-leader', text: 'Breach! I’ve got the bulkhead.' },
    'breach-go': { speaker: 'squad-leader', text: 'Her last ping was observation. Go. Bring her home.', priority: 'essential' },
    'breach-static': { speaker: 'interference', text: 'CHAOS.' },
    'packet-heard': { speaker: 'signal', text: PACKET_SIX, signature: PACKET_SIGNATURE, sfx: 'analyst-signature', priority: 'essential' },
    'packet-knock': { speaker: 'commando', text: 'Knocking twice.', untilStep: 'recover' },
    'packet-dismiss': { speaker: 'commander', text: 'Don’t answer on that band. Get to observation.', untilStep: 'recover' },
    'analyst-found': { speaker: 'commando', text: 'Found her. Observation bay.', priority: 'essential' },
    'analyst-log': { speaker: 'analyst', text: PACKET_SIX, signature: PACKET_SIGNATURE, sfx: 'analyst-signature', priority: 'essential' },
    'analyst-pocket': { speaker: 'commander', text: 'Check her left pocket.', priority: 'essential' },
    'analyst-how': { speaker: 'commando', text: 'Drive’s in her left pocket. How did you know that?' },
    'analyst-standard': { speaker: 'commander', text: 'Standard issue. Move.' },
    'scuttle-arm': { speaker: 'commando', text: 'Self-destruct armed. Shuttle’s still green.' },
    'scuttle-time': { speaker: 'commander', text: 'Seventy-five seconds. You’ll make it.' },

    // Jungle Planet
    'jungle-mast': { speaker: 'commando', text: 'Relay mast’s still blinking. Somebody paid the power bill.' },
    'jungle-switch': { speaker: 'commander', text: 'Use the main switch. Leave the backup alone.', priority: 'essential', untilStep: 'relay' },
    'jungle-why': { speaker: 'commando', text: 'What’s wrong with the backup?' },
    'jungle-nothing': { speaker: 'commander', text: 'Nothing you need today.' },
    'recorder-log': { speaker: 'recorder', text: 'Evacuation stands. The fence stops trucks. It does not stop whatever ate one.' },
    'recorder-still': { speaker: 'recorder', text: 'Specimen four stopped mid-charge. Stood perfectly still. Then it moved like something else took the controls.' },
    'elf-kneel': { speaker: 'priestess', text: 'Kneel, human. I like my blasphemers at eye level.' },
    'elf-you-first': { speaker: 'commando', text: 'Sure. You first.' },
    'elf-mudborn': { speaker: 'priestess', text: 'Three centuries your fleets have bled on our moons, mudborn, and your people still tell bedtime stories about us.' },
    'elf-ears': { speaker: 'commando', text: 'Funny. Ours say you’re a tree cult with good cheekbones.' },
    'elf-drive': { speaker: 'priestess', text: 'Bring me the drive. I will make your ending a hymn.' },
    'relay-up': { speaker: 'commando', text: 'Relay live. Sending distress.' },
    'upload-hold': { speaker: 'commander', text: 'Hold the upload. Whatever she says about us, don’t answer.' },
    'relay-heard': { speaker: 'commander', text: 'Distress received. So did CyberCity. Their survey hauler is already inbound.', priority: 'essential' },
    'relay-war': { speaker: 'commando', text: 'We’re at war with CyberCity.' },
    'relay-cargo': { speaker: 'commander', text: 'Which is why you’ll be in their cargo bay, not their cockpit.', priority: 'essential' },
    'relay-elves': { speaker: 'commando', text: 'Anything I should know about the elves?' },
    'relay-offline': { speaker: 'commander', text: 'Nothing for an open channel.' },

    // CyberCity
    'cyber-scan': { speaker: 'police-commander', text: 'Freight Nine, hold for identity scan. Compliance is appreciated. Noncompliance is processed.' },
    'cyber-smell': { speaker: 'commando', text: 'Charming city. Smells like wet batteries.' },
    'cyber-bypass': { speaker: 'commander', text: 'Stay off the concourse. The scanners there run on four-twelve. The freight bypass doesn’t.', priority: 'essential', untilStep: 'terminal' },
    'cyber-toll': { speaker: 'thug-leader', text: 'Street tax. Pay here, or explain yourself to the people with badges.' },
    'cyber-rate': { speaker: 'commando', text: 'What’s the rate?' },
    'cyber-apology': { speaker: 'thug-leader', text: 'I take cash, contraband, or a sincere apology with cash.' },
    'cyber-long-way': { speaker: 'commando', text: 'I’ll take the long way.' },
    'cyber-teeth': { speaker: 'thug-leader', text: 'Long way’s taxed too. You just pay in teeth.' },
    'cyber-lockdown': { speaker: 'police-commander', text: 'Port breach logged. You are cleared to surrender. Launch remains unauthorized.' },
    'cyber-gate': { speaker: 'commando', text: 'Impound gate open.' },
    'cyber-fine': { speaker: 'police-commander', text: 'Unauthorized gate movement noted. A fine has been issued.' },
    // CyberCity launch (scene)
    'escape-sent': { speaker: 'commando', text: 'Clear sky. Full packet sent. Tell me we’re going home.' },
    'escape-stop': { speaker: 'commander', text: 'Not yet. Your analyst found an archive entrance on a desert world. Get there before anyone else.', priority: 'essential' },
    'escape-who': { speaker: 'commando', text: 'Anyone like who?' },
    'escape-anyone': { speaker: 'commander', text: 'Anyone.' },

    // Ancient Planet Ruins
    'ruins-scorch': { speaker: 'commando', text: 'Laser scorch on the steps. The elves beat us here.' },
    'ruins-faster': { speaker: 'commander', text: 'Then be faster inside.' },
    'ruins-elf': { speaker: 'priestess', text: 'This archive outlived three centuries of your wars, mudborn. It will outlive you.' },
    'ruins-door': { speaker: 'priestess', text: 'Kneel at the door, and I may let you watch me open it.' },
    'ruins-pass': { speaker: 'commando', text: 'Hard pass. I brought my own key.' },
    'ruins-power': { speaker: 'commando', text: 'One terminal live. One to go.' },
    // Archive (scene)
    'archive-architect': { speaker: 'archive', text: 'Architect designation: FLYZRDS. Galactic construction complete.', hold: 4200 },
    'archive-operator': { speaker: 'archive', text: 'Host accepted. Operator: FLYZRD.', hold: 4200 },
    'archive-driving': { speaker: 'commando', text: 'Something was driving that dinosaur.' },
    'archive-human': { speaker: 'commander', text: 'Pull the human record. Keep it off the open channel.' },
    'archive-program': { speaker: 'archive', text: 'Human record filed beside the elven record. One seeding program.', hold: 4200 },
    'archive-hold': { speaker: 'commander', text: 'Hold the uplink until the record copies.', priority: 'essential' },
    'uplink-cut': { speaker: 'priestess', text: 'Cut the transmission.' },
    'uplink-lying': { speaker: 'commander', text: 'Keep it running. Whatever she tells you, she’s lying.' },
    'uplink-everyone': { speaker: 'commando', text: 'Everyone keeps saying that about everyone.' },
    'uplink-done': { speaker: 'commando', text: 'Commander, I’m bringing you the drive. I’m also bringing you a lizard problem.', priority: 'essential' },
    'uplink-person': { speaker: 'commander', text: 'Bring the drive. We’ll discuss the lizard in person.' }
  };

  // Scene frames: art is a story still; fallback is an existing environment
  // image used when the still is missing. The stills carry the visuals, so
  // captions are dialogue, not description. `essential` lines replay as
  // radio captions after Skip so no instruction or reveal is lost.
  //
  // Staged scenes play in the engine instead, over the live room: `staged`
  // names the room, its marks and the beats (see STAGED below). If the
  // actor art or a mark is missing, the scene's `frames` play as stills.
  const SCENES = {
    docking: {
      title: 'Docking',
      frames: [
        { art: 'assets/story/docking.webp', fallback: 'assets/station/distant.webp', lines: ['dock-ramp', 'dock-door', 'dock-squad', 'dock-orders'] },
        { art: 'assets/station/distant.webp', fallback: 'assets/ui/orbital-breach.webp', lines: ['dock-seal', 'dock-hotel'] }
      ],
      music: 'dock',
      essential: ['dock-orders']
    },
    escape: {
      title: 'CyberCity launch',
      frames: [
        { art: 'assets/story/courier.webp', fallback: 'assets/environments/cyberpunk-city/background.webp', lines: ['escape-sent'],
          sfx: [['courier-ignition', 0], ['ship-fire', 1.0]] },
        { art: 'assets/story/orbit.webp', fallback: 'assets/ui/star-map-wide.webp', lines: ['escape-stop', 'escape-who', 'escape-anyone'] }
      ],
      music: 'escape',
      essential: ['escape-stop']
    },
    // The FLYZRDS and the host transfer are in the art; the captions name them.
    archive: {
      title: 'The archive',
      frames: [
        { art: 'assets/story/archive-masters.webp', fallback: 'assets/environments/desert-temple-ruins/background.webp', lines: ['archive-architect'],
          sfx: [['archive-wake', 0]] },
        { art: 'assets/story/archive-host.webp', fallback: 'assets/environments/desert-temple-ruins/background.webp', lines: ['archive-operator', 'archive-driving'],
          sfx: [['fly-buzz', 0.2]] },
        { art: 'assets/story/archive-masters.webp', fallback: 'assets/environments/desert-temple-ruins/background.webp', lines: ['archive-human', 'archive-program'] }
      ],
      music: 'reveal',
      essential: ['archive-architect', 'archive-operator', 'archive-program']
    },
    // The analyst's remains: the Commando walks up, kneels for the drive and
    // hears her recording, framed in the observation bay itself.
    'analyst-recovery': {
      title: 'Observation bay',
      staged: 'analyst-recovery',
      // Fallback stills, should the actor art or a mark be unavailable.
      frames: [
        { art: 'assets/station/distant.webp', fallback: 'assets/ui/orbital-breach.webp', lines: ['analyst-found', 'analyst-log', 'analyst-pocket', 'analyst-how', 'analyst-standard'] }
      ],
      essential: ['analyst-found', 'analyst-log', 'analyst-pocket']
    },
    // Jungle: the Commando brings the relay up by hand before the upload defense.
    'relay-boot': {
      title: 'Relay chamber',
      staged: 'relay-boot',
      frames: [{ art: 'assets/environments/jungle-planet/background.webp', fallback: 'assets/station/distant.webp', lines: ['relay-up'] }],
      essential: ['relay-up']
    },
    // CyberCity: boarding the courier at the berth, then the launch stills.
    // With no staging available it goes straight to the launch (`next`).
    'courier-board': {
      title: 'Courier berth',
      staged: 'courier-board',
      frames: [],
      next: 'escape'
    },
    // Ruins: the drive goes into the archive; the reveal stills follow,
    // because the room's sprites can't show the FLYZRDS or the host.
    'archive-insert': {
      title: 'The archive',
      staged: 'archive-insert',
      frames: [],
      next: 'archive',
      // The reveal cue starts as the drive goes in and carries on into the stills.
      music: 'reveal'
    }
  };

  // Staged (in-engine) scenes. A scene names one authored `room`; every mark
  // is local to it: `{ anchor, dx }` (an anchor's floor spot, shifted) or
  // `{ room: 'left'|'right', dx }` (in from that wall, on the room's floor).
  // A mark that falls outside the room or off its floor makes the scene
  // play its still `frames` instead, so no route or checkpoint can strand
  // an actor offscreen. Actors are presentation only: drawn with the
  // player's sprite clips, never seen by enemies, collision or drops.
  //   reveal { actor, at }             show the actor at a mark ('player': where the player stands, if in the room)
  //   frame  { on }                    ease the camera onto a mark or actor
  //   move   { actor, to }             walk to a mark (Next finishes it)
  //   turn   { actor, face }           face a mark, or 'left' / 'right'
  //   pose   { actor, pose, hold? }    'idle' or 'crouch', optionally waiting `hold` ms
  //   say    { line, by? , at? }       a caption; the marker sits over the actor `by` or the mark `at`
  //   wait   { ms }
  // The scene ends after its last beat, handing control back with the
  // player where the actor stands.
  //   exit   { actor, to }             walk to a mark, then leave the scene there
  //   hide   { actor }                 the actor is gone (boarded, withdrawn)
  //   cue    { line, ms? }             walk-and-talk only: wait until that line is in the comms panel
  //                                    (or has played), at most `ms` (default 8 s)
  //   await  { mark, ms }              walk-and-talk only: wait until the mark is in the camera's view
  //                                    (so the patrol is seen); after `ms` it quietly doesn't appear
  // `pose` also takes 'work' (hands busy at a console, the Commando only)
  // and 'gesture' (a faction actor's windup, a raised weapon). A walk-and-
  // talk staging (`ambient: true`) runs during play from a story trigger's
  // `stage`, once, with no camera, pause or input change; its actors are
  // faction patrols drawn from the shipped enemy sheets, or the Squad Leader
  // (sprite 'squad-leader', assets/sprites/squad-leader: poses idle, alert,
  // walk, hold, go, radio, beckon, ready, crouch, brace, rise). An actor
  // with a `speaker` gets the speaker chevron while that speaker's line is
  // in the comms panel. If a sheet or a mark is missing it simply doesn't
  // appear, and its lines stay radio calls.
  const STAGED = {
    'analyst-recovery': {
      room: 'observation-bay',
      marks: {
        entry: { room: 'left', dx: 90 },
        approach: { anchor: 'analyst', dx: -92 },
        kneel: { anchor: 'analyst', dx: -30 },
        remains: { anchor: 'analyst', dx: 0 }
      },
      actors: { commando: { sprite: 'player' } },
      beats: [
        { do: 'reveal', actor: 'commando', at: 'player', or: 'entry' },
        { do: 'frame', on: 'kneel' },
        { do: 'move', actor: 'commando', to: 'approach' },
        { do: 'say', line: 'analyst-found', by: 'commando' },
        { do: 'move', actor: 'commando', to: 'kneel' },
        { do: 'turn', actor: 'commando', face: 'remains' },
        { do: 'pose', actor: 'commando', pose: 'crouch', hold: 450 },
        { do: 'say', line: 'analyst-log', at: 'remains' },
        { do: 'say', line: 'analyst-pocket' },
        { do: 'pose', actor: 'commando', pose: 'idle', hold: 300 },
        { do: 'say', line: 'analyst-how', by: 'commando' },
        { do: 'say', line: 'analyst-standard' }
      ]
    },
    'relay-boot': {
      room: 'relay-chamber',
      marks: {
        entry: { anchor: 'relay', dx: -70 },
        console: { anchor: 'relay', dx: -6 },
        back: { anchor: 'relay', dx: -46 }
      },
      actors: { commando: { sprite: 'player' } },
      beats: [
        { do: 'reveal', actor: 'commando', at: 'player', or: 'entry' },
        { do: 'frame', on: 'console' },
        { do: 'move', actor: 'commando', to: 'console' },
        { do: 'turn', actor: 'commando', face: 'right' },
        { do: 'pose', actor: 'commando', pose: 'work', hold: 1100 },
        { do: 'say', line: 'relay-up', by: 'commando' },
        { do: 'pose', actor: 'commando', pose: 'idle' },
        { do: 'move', actor: 'commando', to: 'back' },
        { do: 'turn', actor: 'commando', face: 'left' },
        { do: 'wait', ms: 300 }
      ]
    },
    'courier-board': {
      room: 'courier-berth',
      marks: {
        entry: { room: 'right', dx: 180 },
        hatch: { room: 'right', dx: 70 }
      },
      actors: { commando: { sprite: 'player' } },
      beats: [
        { do: 'reveal', actor: 'commando', at: 'player', or: 'entry' },
        { do: 'frame', on: 'hatch' },
        { do: 'move', actor: 'commando', to: 'hatch' },
        { do: 'turn', actor: 'commando', face: 'right' },
        { do: 'pose', actor: 'commando', pose: 'work', hold: 900 },
        { do: 'hide', actor: 'commando' },
        { do: 'wait', ms: 500 }
      ]
    },
    'archive-insert': {
      room: 'archive',
      marks: {
        entry: { anchor: 'archive', dx: -80 },
        slot: { anchor: 'archive', dx: -4 },
        back: { anchor: 'archive', dx: -64 }
      },
      actors: { commando: { sprite: 'player' } },
      beats: [
        { do: 'reveal', actor: 'commando', at: 'player', or: 'entry' },
        { do: 'frame', on: 'slot' },
        { do: 'move', actor: 'commando', to: 'slot' },
        { do: 'turn', actor: 'commando', face: 'right' },
        { do: 'pose', actor: 'commando', pose: 'work', hold: 1000 },
        { do: 'pose', actor: 'commando', pose: 'idle' },
        { do: 'move', actor: 'commando', to: 'back' },
        { do: 'turn', actor: 'commando', face: 'right' },
        { do: 'wait', ms: 700 }
      ]
    },
    // Walk-and-talk: the breach handoff. The Squad Leader has the quarantine
    // bulkhead behind the Commando: braced on "Breach!", waving them on with
    // "Go", then holding the door and stepping back into the frame. His two
    // lines are the trigger's, in the comms panel as ever; without his sheet
    // they stay radio calls and nobody appears.
    'breach-handoff': {
      ambient: true,
      room: 'quarantine-deck',
      marks: { bulkhead: { room: 'left', dx: 14 }, door: { room: 'left', dx: 0 } },
      actors: { leader: { sprite: 'squad-leader', speaker: 'squad-leader' } },
      beats: [
        { do: 'reveal', actor: 'leader', at: 'bulkhead' },
        { do: 'turn', actor: 'leader', face: 'right' },
        { do: 'pose', actor: 'leader', pose: 'alert' },
        { do: 'cue', line: 'breach-hold', ms: 9000 },
        { do: 'pose', actor: 'leader', pose: 'brace', hold: 1500 },
        { do: 'cue', line: 'breach-go', ms: 7000 },
        { do: 'pose', actor: 'leader', pose: 'go', hold: 1900 },
        { do: 'pose', actor: 'leader', pose: 'alert', hold: 5200 },
        { do: 'turn', actor: 'leader', face: 'left' },
        { do: 'exit', actor: 'leader', to: 'door' }
      ]
    },
    // Walk-and-talk: a ranger patrol on the perimeter catwalk as the
    // Priestess calls out, then it falls back before the fight.
    'elf-patrol': {
      ambient: true,
      room: 'relay-perimeter',
      marks: { post: { room: 'right', dx: 368, floor: 388 }, edge: { room: 'right', dx: 478, floor: 388 } },
      actors: { ranger: { sprite: 'jungle-dark-elf' } },
      beats: [
        { do: 'await', mark: 'edge', ms: 9000 },
        { do: 'reveal', actor: 'ranger', at: 'post' },
        { do: 'turn', actor: 'ranger', face: 'left' },
        { do: 'move', actor: 'ranger', to: 'edge' },
        { do: 'pose', actor: 'ranger', pose: 'gesture', hold: 1400 },
        { do: 'exit', actor: 'ranger', to: 'post' }
      ]
    },
    // Walk-and-talk: a police patrol crosses the impound's mid deck with the lockdown call.
    'impound-patrol': {
      ambient: true,
      room: 'impound',
      marks: { start: { room: 'left', dx: 640, floor: 388 }, mid: { room: 'left', dx: 330, floor: 388 } },
      actors: { officer: { sprite: 'cybercity-police' } },
      beats: [
        { do: 'await', mark: 'mid', ms: 9000 },
        { do: 'reveal', actor: 'officer', at: 'start' },
        { do: 'move', actor: 'officer', to: 'mid' },
        { do: 'pose', actor: 'officer', pose: 'gesture', hold: 1000 },
        { do: 'exit', actor: 'officer', to: 'start' }
      ]
    }
  };

  // Stage-entry films. A fresh campaign entry (not a checkpoint, retry or
  // Quickplay) plays the stage's clip, then the stage's own opening. Keyed
  // by stable stage ID; a stage without an entry keeps its original flow.
  // `captions` time any spoken dialogue ({ start, end, speaker, text } in
  // seconds). None of these clips has speech, only score and effects.
  const FILMS = {
    station: { src: 'assets/cinematics/station-hangar-approach.mp4', title: 'Approach: the derelict station', captions: [] },
    jungle: { src: 'assets/cinematics/jungle-flyover.mp4', title: 'Approach: the jungle world', captions: [] },
    cyber: { src: 'assets/cinematics/cyber-megacity.mp4', title: 'Approach: CyberCity', captions: [] },
    desert: { src: 'assets/cinematics/desert-temple-approach.mp4', title: 'Approach: the desert temple', captions: [] }
  };

  // Story sound cues. `clip` is a cleared field recording (see
  // assets/audio/field-sfx/README.md), played with an optional rate,
  // low-pass and repeats; `synth` is an original recipe in combat-audio.js.
  // A clip that fails to load plays silence unless it names a fallbackSynth.
  // Levels stay low so cues sit under captions; the story bus ducks further
  // while a caption is on screen.
  const SFX = {
    // Comms: one open and one close per exchange; a click when another remote voice takes the channel.
    'radio-in': { synth: 'commsOpen', gain: 0.2 },
    'radio-out': { synth: 'commsClose', gain: 0.15 },
    'comms-switch': { synth: 'commsSwitch', gain: 0.12 },
    // Recovered recordings: their own texture, unlike the radio.
    'playback-start': { synth: 'playbackStart', gain: 0.16 },
    'playback-stop': { synth: 'playbackStop', gain: 0.12 },
    'analyst-signature': { synth: 'carrier', gain: 0.13 },
    'playback-glitch': { synth: 'glitch', gain: 0.08 },
    'bulkhead-servo': { clip: 'robotMove', rate: 0.62, lowpass: 1800, gain: 0.55 },
    // The bulkhead hiss: brief, once per door that really opens (see doorOpened in index.js).
    'seal-release': { synth: 'hiss', gain: 0.13, dur: 0.42 },
    'relay-startup': { clip: 'laserReload', rate: 0.85, gain: 0.42 },
    'station-alarm': { synth: 'alarm', cycles: 6, gain: 0.07 },
    'distant-blast': { clip: 'grenadeExplosion', rate: 0.72, lowpass: 600, gain: 0.55 },
    'station-blast': { clip: 'grenadeExplosion', rate: 0.6, lowpass: 1300, gain: 0.85 },
    'courier-ignition': { synth: 'ignition', gain: 0.32 },
    'ship-fire': { clip: 'laserFire', rate: 0.6, repeat: 3, gap: 0.14, lowpass: 2600, gain: 0.3 },
    'archive-wake': { synth: 'drone', gain: 0.2 },
    'fly-buzz': { synth: 'buzz', gain: 0.045 }
  };
  // Every door opens with the bulkhead servo, then the seal releases.
  const DOOR_SFX = [['bulkhead-servo', 0], ['seal-release', 0.32]];

  // Per stage: anchors, doors, ordered steps and one-shot triggers.
  // Step types: interact (all listed anchors), hold (stay in the anchor's
  // zone), reach (the exit). A checkpoint step is where a retry resumes.
  const STAGES = {
    station: {
      start: { scene: 'docking' },
      anchors: {
        // `after`: usable only once that line has played, so the live signal
        // comes before the body and the pocket slip before the alarm.
        analyst: { kind: 'remains', chunks: [1], decks: [1, 0], f: [0.62, 0.78, 0.45, 0.3], prompt: 'Recover the field drive', after: 'packet-heard' },
        scuttle: { kind: 'console', chunks: [3], decks: [2], f: [0.55, 0.4, 0.7, 0.25], prompt: 'Arm the self-destruct', after: 'analyst-pocket', clearOf: 'scuttle-console', clearHint: 'The console is locked out. Clear the upper deck first.' }
      },
      // `chunk`/`f` place things on a generated level; `connector`/`zone`
      // name them on the authored mission (missions.js), which the campaign
      // uses. Positions of authored anchors live in the mission.
      doors: [
        { id: 'bay-lock', chunk: 1, connector: 'bay-engineering', until: ['analyst'], label: 'Observation lockdown' },
        { id: 'dock-seal', chunk: 3, connector: 'service-gate', until: ['scuttle'], label: 'Service shortcut' }
      ],
      steps: [
        // The recovery is a staged scene: its beats speak the five lines.
        { id: 'recover', type: 'interact', anchors: ['analyst'], text: 'Find the analyst in the observation bay.',
          done: { scene: 'analyst-recovery', duck: true }, checkpoint: true },
        { id: 'scuttle', type: 'interact', anchors: ['scuttle'], text: 'Arm the self-destruct on the upper deck.',
          done: { lines: ['scuttle-arm', 'scuttle-time'], duck: true, urgent: true, sfx: [['station-alarm', 0]] }, checkpoint: true },
        { id: 'escape', type: 'reach', text: 'Reach the emergency shuttle.', timer: 75, meter: 'Self-destruct', spawnRate: 1.35,
          // The dock goes in stages behind the player.
          timerSfx: [{ left: 50, sfx: 'distant-blast' }, { left: 22, sfx: 'distant-blast' }],
          fail: 'The self-destruct went off before the shuttle cleared.' }
      ],
      triggers: [
        { id: 'corridor', at: { chunk: 0, f: 0.15 }, until: { chunk: 0, f: 0.4 }, zone: 'corridor', untilZone: 'breach', lines: ['corridor-tomb'] },
        // Her ping comes through right after the Squad Leader names it, heard
        // before the player knows whose voice it is or that it's a recording.
        { id: 'breach', at: { chunk: 0, f: 0.4 }, zone: 'breach', lines: ['breach-hold', 'breach-go'], then: ['breach-static', 'packet-heard'], duck: true, urgent: true, stage: 'breach-handoff' },
        // On the authored station both routes pass this zone before the bay.
        { id: 'packet', at: { chunk: 0, f: 0.85 }, zone: 'packet', lines: ['packet-knock', 'packet-dismiss'] }
      ],
      exitLocked: 'Shuttle locked. Recover the drive and arm the station first.',
      // The campaign plays the authored mission of this id.
      mission: 'station',
      layoutChanged: 'The station’s layout changed since this save. Resuming from the docking collar.',
      clear: 'The shuttle clears the blast. Its damaged drive can only reach the nearest planet.',
      clearMusic: 'crash',
      clearSfx: [['station-blast', 0.5]]
    },
    jungle: {
      anchors: {
        recorder: { kind: 'recorder', optional: true, chunks: [1], decks: [0], f: [0.3, 0.45, 0.6], prompt: 'Play the field recorder' },
        relay: { kind: 'switch', chunks: [4], decks: [2], f: [0.5, 0.35, 0.65, 0.25], prompt: 'Restore relay power', zone: 150 }
      },
      // The fence is the freight shortcut on the authored mission: shut, the
      // way to the gantry is the long climb over the facility roof.
      doors: [
        { id: 'relay-fence', chunk: 4, connector: 'freight-fence', until: ['relay'], label: 'Facility fence' }
      ],
      steps: [
        { id: 'relay', type: 'interact', anchors: ['relay'], text: 'Reach the research facility and restore the relay’s power.',
          // The relay comes up in a staged scene; it speaks 'relay-up'.
          done: { scene: 'relay-boot', sfx: [['relay-startup', 0]] }, checkpoint: true },
        { id: 'upload', type: 'hold', anchor: 'relay', seconds: 18, meter: 'Upload', text: 'Stay by the relay while the distress call uploads.',
          // The reply lands during the upload, so the hauler instruction is
          // read before the exit opens; the elf question follows the upload.
          spawnRate: 1.25, cues: [{ at: 0.08, lines: ['upload-hold'], urgent: true }, { at: 0.3, lines: ['relay-heard', 'relay-war', 'relay-cargo'], duck: true }],
          done: { lines: ['relay-elves', 'relay-offline'] }, checkpoint: true },
        { id: 'hauler', type: 'reach', text: 'Board the CyberCity hauler before it lifts off.' }
      ],
      triggers: [
        { id: 'mast', at: { chunk: 0, f: 0.3 }, until: { chunk: 3, f: 0.2 }, zone: 'mast', untilZone: 'annex', lines: ['jungle-mast', 'jungle-switch', 'jungle-why', 'jungle-nothing'] },
        // Authored only: checkpoint marks at the ravine mouth (past the basin) and where the ravine routes rejoin at the annex.
        { id: 'ravine', authored: true, zone: 'ravine', lines: [], checkpoint: 'ravine-mouth' },
        // (annex)
        { id: 'annex', authored: true, zone: 'annex', lines: [], checkpoint: 'annex-door' },
        // `lines` cut in; `then` follows as banter that expires at `until`.
        { id: 'elves', at: { chunk: 3, f: 0.2 }, until: { chunk: 4, f: 0.5 }, zone: 'elves', untilZone: 'relay-gate', lines: ['elf-kneel', 'elf-you-first'], then: ['elf-mudborn', 'elf-ears', 'elf-drive'], duck: true, urgent: true, stage: 'elf-patrol' }
      ],
      interactions: { recorder: { lines: ['recorder-log', 'recorder-still'] } },
      exitLocked: 'No hauler yet. Send the distress call first.',
      mission: 'jungle',
      layoutChanged: 'The landing zone changed since this save. Resuming from the crash basin.',
      clear: 'You ride out in the hauler’s cargo bay, under CyberCity’s scan line.'
    },
    cyber: {
      anchors: {
        // On the authored mission the terminal is locked out while impound security is still up.
        terminal: { kind: 'console', chunks: [4], decks: [2], f: [0.5, 0.35, 0.65, 0.25], prompt: 'Open the impound gate', clearOf: 'impound', clearHint: 'Terminal locked out. Take down impound security.' }
      },
      doors: [
        { id: 'impound', chunk: 4, connector: 'impound-gate', until: ['terminal'], label: 'Impound gate' },
        // Authored only: the security chute from the terminal down to the berth.
        { id: 'security-chute', authored: true, connector: 'terminal-chute', until: ['terminal'], label: 'Security chute' }
      ],
      steps: [
        { id: 'terminal', type: 'interact', anchors: ['terminal'], text: 'Climb to the impound control terminal.',
          done: { lines: ['cyber-gate', 'cyber-fine'] }, checkpoint: true },
        { id: 'courier', type: 'reach', text: 'Reach the impounded courier and launch.', exitScene: 'courier-board' }
      ],
      triggers: [
        { id: 'scan', at: { chunk: 0, f: 0.15 }, until: { chunk: 1, f: 0.15 }, zone: 'scan', untilZone: 'toll', lines: ['cyber-scan', 'cyber-smell'] },
        // The toll is a confrontation: it cuts in, and its banter ends at the shaft.
        { id: 'toll', at: { chunk: 1, f: 0.15 }, until: { chunk: 2, f: 0 }, zone: 'toll', untilZone: 'bypass', lines: ['cyber-toll'], then: ['cyber-rate', 'cyber-apology', 'cyber-long-way', 'cyber-teeth'], urgent: true },
        // Past the toll: the route instruction, where it's needed (the fork, a checkpoint mark on the authored mission).
        { id: 'bypass', at: { chunk: 2, f: 0.05 }, zone: 'bypass', lines: ['cyber-bypass'], checkpoint: 'fork' },
        { id: 'lockdown', at: { chunk: 3, f: 0.1 }, zone: 'lockdown', lines: ['cyber-lockdown'], duck: true, urgent: true, checkpoint: 'impound-door', stage: 'impound-patrol' }
      ],
      exitLocked: 'The launch gate is sealed. Open the impound from the control terminal.',
      mission: 'cyber',
      layoutChanged: 'The district changed since this save. Resuming from the scan lane.',
      clear: 'Fleet decrypted coordinates from the drive. The courier diverts to a desert world.',
      // The launch cue carries on under the clear screen.
      clearMusic: 'escape'
    },
    desert: {
      anchors: {
        'terminal-a': { kind: 'console', chunks: [3, 4], decks: [2, 1], f: [0.5, 0.3, 0.7], prompt: 'Restore archive power', clearOf: 'lower-tunnel', clearHint: 'Rangers hold the tunnel. Clear them before the terminal.' },
        'terminal-b': { kind: 'console', chunks: [4, 3], decks: [1, 2], f: [0.55, 0.35, 0.75], prompt: 'Restore archive power', clearOf: 'pillared-gallery', clearHint: 'Rangers hold the gallery. Clear them before the terminal.' },
        archive: { kind: 'archive', chunks: [5], decks: [2], f: [0.4, 0.3, 0.5, 0.2], prompt: 'Insert the drive', zone: 150, clearOf: 'archive', clearHint: 'Not with rangers in the archive. Clear it first.' }
      },
      doors: [
        { id: 'threshold', chunk: 4, connector: 'inner-threshold', until: ['terminal-a', 'terminal-b'], label: 'Inner threshold' },
        // Authored only: the extraction passage opens once the record has copied.
        { id: 'extraction-seal', authored: true, connector: 'extraction-passage', until: ['archive'], untilStep: 'uplink', label: 'Extraction passage' }
      ],
      steps: [
        { id: 'power', type: 'interact', anchors: ['terminal-a', 'terminal-b'], text: 'Restore power at both archive terminals.',
          progress: { lines: ['ruins-power'], sfx: [['relay-startup', 0]] }, done: { sfx: [['relay-startup', 0]] }, checkpoint: true },
        { id: 'activate', type: 'interact', anchors: ['archive'], text: 'Open the archive with the drive.',
          // The drive goes in on screen (staged), then the reveal stills.
          done: { scene: 'archive-insert', lines: ['archive-hold'] }, checkpoint: true },
        { id: 'uplink', type: 'hold', anchor: 'archive', seconds: 22, meter: 'Copying record', text: 'Hold the archive uplink until the record copies.',
          spawnRate: 1.3, cues: [{ at: 0.4, lines: ['uplink-cut'], duck: true, urgent: true }, { at: 0.6, lines: ['uplink-lying', 'uplink-everyone'] }, { at: 0.9, lines: ['uplink-done'], duck: true }],
          done: { lines: ['uplink-person'] }, checkpoint: true },
        { id: 'extract', type: 'reach', text: 'Reach the courier for extraction.' }
      ],
      triggers: [
        { id: 'arrival', at: { chunk: 0, f: 0.3 }, until: { chunk: 1, f: 0.3 }, zone: 'arrival', untilZone: 'terrace', lines: ['ruins-scorch', 'ruins-faster'] },
        { id: 'threshold-elf', at: { chunk: 1, f: 0.3 }, until: { chunk: 3, f: 0.5 }, zone: 'threshold-elf', untilZone: 'antechamber', lines: ['ruins-elf', 'ruins-door', 'ruins-pass'], duck: true },
        // Authored only: checkpoint marks at the hub of the twin power routes and inside the threshold.
        { id: 'antechamber', authored: true, zone: 'antechamber', lines: [], checkpoint: 'antechamber' },
        { id: 'sanctum', authored: true, zone: 'sanctum', lines: [], checkpoint: 'sanctum-door' }
      ],
      exitLocked: 'Extraction can wait. The archive record comes first.',
      mission: 'desert',
      layoutChanged: 'The ruins changed since this save. Resuming from the dunes.',
      clear: 'Fleet received the record. Nobody has announced it.',
      endCard: 'Far across the dunes, a dinosaur calls: “RAWR :3”',
      endMusic: 'credits'
    }
  };

  // The one registry of which enemies each stage may field, for every spawn
  // path: the opening walk-in, authored encounters and Quickplay's
  // supplemental spawner. Expansion families need their sheet loaded too.
  // Dinosaurs, police and thugs are stage-exclusive; the Dark Elf rangers
  // return in the ruins, with Sentries as the archive's guardians. A stage
  // missing here fields nobody (Station keeps the original four).
  const ENEMIES = {
    station: ['zombie', 'ghost', 'robot', 'alien'],
    jungle: ['jungle-dinosaur', 'jungle-dark-elf'],
    cyber: ['cybercity-thug', 'cybercity-police'],
    desert: ['jungle-dark-elf', 'robot']
  };

  root.SpaceStory = { SPEAKERS, LINES, SCENES, STAGED, STAGES, SFX, DOOR_SFX, FILMS, ENEMIES };
})(typeof window !== 'undefined' ? window : globalThis);
