(() => {
  'use strict';

  const BANK_SAMPLE_RATE = 44100;
  // Start and duration in source samples. The cue bank also contains short silent gaps.
  const cues = {
    pistolFire: [0, 9261],
    rifleFire: [11290, 7056],
    shotgunFire: [20375, 17199],
    laserFire: [39603, 6174],
    dryFire: [47806, 2470],
    pistolReload: [52305, 8379],
    pistolReady: [62713, 6615],
    rifleReload: [71357, 11466],
    rifleReady: [84852, 7938],
    shotgunReload: [94819, 13671],
    shotgunReady: [110519, 10143],
    laserReload: [122691, 14553],
    laserReady: [139273, 12348],
    zombieWarn: [153650, 11246],
    zombieAttack: [166925, 10584],
    zombieDown: [179538, 17199],
    ghostWarn: [198766, 12789],
    ghostAttack: [213584, 10584],
    ghostDown: [226197, 17199],
    robotWarn: [245425, 17640],
    robotAttack: [265094, 8820],
    robotDown: [275943, 16317],
    alienWarn: [294289, 12436],
    alienAttack: [308754, 9614],
    alienDown: [320397, 15435],
  };
  // Field recordings that replace bank cues (assets/audio/field-sfx/README.md).
  // Gains match each clip's loudest 150 ms to the bank cue it replaces,
  // limited so the clip peak stays at or below -1 dBFS. Cues without a clip,
  // or whose clip fails to load or decode, play from the bank instead.
  const clipFiles = {
    pistolFire: ['pistol-fire.mp3', 0.5],
    rifleFire: ['rifle-fire.mp3', 0.73],
    shotgunFire: ['shotgun-fire.mp3', 0.92],
    laserFire: ['laser-fire.mp3', 1.6],
    pistolReload: ['pistol-reload.mp3', 2.8],
    rifleReload: ['rifle-reload.mp3', 2.6],
    laserReload: ['laser-reload.mp3', 1.78],
    shotgunReady: ['shotgun-pump.mp3', 2.78],
    zombieHurt: ['zombie-hurt.mp3', 2.26],
    ghostHurt: ['ghost-hurt.mp3', 2.1],
    robotHurt: ['robot-damaged.mp3', 2.5],
    alienHurt: ['alien-hurt.mp3', 2.33],
    robotMove: ['robot-move.mp3', 1.9],
    // Muffled and reused as the station scuttle's distant blasts (story cues).
    grenadeExplosion: ['grenade-explosion.mp3', 1.4],
    // The ranger patrol's horn, far off (story cue war-horn).
    warHorn: ['war-horn.mp3', 1]
  };
  // Grenade blasts get their own small cap so a chain never floods the mix.
  // Attack tells have their own group, so attacks and defeats filling the
  // enemy group can never cut a windup cue.
  const voiceLimits = { fire: 5, reload: 2, enemy: 6, tell: 3, hurt: 3, move: 2, blast: 2 };
  // Story cues share the SFX master but have their own bus, cap and stop-all.
  const STORY_VOICE_LIMIT = 4;
  // Interface cues: their own quiet bus and a cap of two, so a held arrow
  // never stacks; ticks are rate-limited on top.
  const UI_VOICE_LIMIT = 2;
  const UI_TICK_GAP = 0.07;
  const uiVoices = [];
  let uiBus;
  let lastTickAt = -1;
  const storyVoices = [];
  let storyBus;
  let storyDucked = false;
  const active = [];
  const clips = {};
  const Audio = window.AudioContext || window.webkitAudioContext;
  let context;
  let bank;
  let output;
  let fireBus;
  let master;
  // Sound-effects volume (0-1) from the game's settings.
  let masterLevel = 1;
  let unlocked = false;
  const fetchBytes = path => fetch(new URL(path, document.baseURI))
    .then(response => response.ok ? response.arrayBuffer() : null).catch(() => null);
  // The bytes (about 1 MB) are requested once the title screen is up, so
  // they never compete with the first tap, the intro or the game's own
  // code; decoding waits for both the bytes and the unlocked context.
  let bankBytes = null;
  let clipBytes = {};
  let contextReady;
  const whenContext = new Promise(resolve => { contextReady = resolve; });
  function fetchAll() {
    if (!Audio || bankBytes) return;
    bankBytes = fetchBytes('assets/audio/combat-bank.mp3');
    clipBytes = Object.fromEntries(Object.entries(clipFiles).map(([name, [file]]) => [name, fetchBytes('assets/audio/field-sfx/' + file)]));
    Promise.all([bankBytes, whenContext]).then(([bytes]) => bytes && decode(bytes)).then(buffer => { if (buffer) bank = buffer; }, () => {});
    for (const [name, bytes] of Object.entries(clipBytes)) {
      Promise.all([bytes, whenContext]).then(([data]) => data && decode(data)).then(buffer => { if (buffer) clips[name] = buffer; }, () => {});
    }
  }
  // index.js signals once the title and its sprite atlases are ready; a
  // first unlock or a slow start fetch them anyway.
  document.addEventListener('commando-warm', fetchAll, { once: true });
  document.addEventListener('commando-ready', () => setTimeout(fetchAll, 8000), { once: true });
  if (document.body?.dataset.warm !== undefined) fetchAll();

  function decode(bytes) {
    // Promise form with a callback fallback for older WebKit.
    return new Promise((resolve, reject) => {
      const result = context.decodeAudioData(bytes, resolve, reject);
      if (result?.then) result.then(resolve, reject);
    });
  }

  function unlock() {
    if (!Audio) return;
    try {
      if (!context) {
        context = new Audio();
        // A gentle limiter keeps stacked cues from clipping small speakers.
        output = context.createDynamicsCompressor();
        output.threshold.value = -6;
        output.knee.value = 6;
        output.ratio.value = 12;
        output.attack.value = 0.003;
        output.release.value = 0.12;
        master = context.createGain();
        master.gain.value = masterLevel;
        output.connect(master);
        master.connect(context.destination);
        fireBus = context.createGain();
        fireBus.connect(output);
        storyBus = context.createGain();
        storyBus.connect(output);
        uiBus = context.createGain();
        uiBus.connect(output);
        contextReady();
      }
      // Sounds are wanted now (a gesture in play or a menu).
      if (document.body.dataset.boot === 'ready') fetchAll();
      unlocked = true;
      if (context.state !== 'running' && !document.hidden) context.resume().catch(() => {});
    } catch {
      // Existing HTML audio clips remain available if Web Audio is blocked.
    }
  }

  for (const event of ['pointerdown', 'keydown', 'click']) {
    window.addEventListener(event, unlock, { capture: true, passive: true });
  }
  // Suspend with the tab and resume on return, so no cue plays while hidden.
  document.addEventListener('visibilitychange', () => {
    if (!context) return;
    // Pending, delayed and looping story cues (and interface cues) never survive a hidden tab.
    if (document.hidden) { stopStory(); stopUi(); stopFx(); stopAmbience(0.05); }
    if (document.hidden) context.suspend().catch(() => {});
    else if (unlocked) context.resume().catch(() => {});
  });

  // Enemy warnings duck gunfire so they stay audible under sustained fire:
  // to 0.32 within 25 ms, held 0.3 s (a windup's length), back over 0.4 s.
  // Measured in tests/audio-audition.mjs (tells): at 0.55 a tell sat only
  // 0-3 dB over automatic rifle fire.
  const TELL_DUCK = 0.32;
  function duckFire() {
    const now = context.currentTime;
    fireBus.gain.cancelScheduledValues(now);
    fireBus.gain.setValueAtTime(fireBus.gain.value, now);
    fireBus.gain.linearRampToValueAtTime(TELL_DUCK, now + 0.025);
    fireBus.gain.setValueAtTime(TELL_DUCK, now + 0.3);
    fireBus.gain.linearRampToValueAtTime(1, now + 0.7);
  }

  function release(voice) {
    const index = active.indexOf(voice);
    if (index >= 0) active.splice(index, 1);
    voice.source.disconnect();
    voice.gain.disconnect();
    voice.panner?.disconnect();
  }

  function stopVoice(voice) {
    voice.source.onended = null;
    voice.source.stop();
    release(voice);
  }

  function play(name, group, volume, pan = 0) {
    if (!context || context.state !== 'running') return false;
    if (name.endsWith('Warn') && group === 'enemy') group = 'tell';
    const clip = clips[name];
    if (!clip && (!bank || !cues[name])) return false;
    const voices = active.filter(voice => voice.group === group);
    if (voices.length >= voiceLimits[group]) stopVoice(voices[0]);
    const source = context.createBufferSource();
    const gain = context.createGain();
    const panner = context.createStereoPanner?.();
    const voice = { source, gain, panner, group };
    source.buffer = clip || bank;
    gain.gain.value = volume * (clip ? clipFiles[name][1] : 1);
    source.connect(gain);
    const bus = group === 'fire' ? fireBus : output;
    if (panner) {
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(bus);
    } else gain.connect(bus);
    source.onended = () => release(voice);
    active.push(voice);
    if (clip) source.start(context.currentTime);
    else {
      const [offset, length] = cues[name];
      source.start(context.currentTime, offset / BANK_SAMPLE_RATE, length / BANK_SAMPLE_RATE);
    }
    if (name.endsWith('Warn')) duckFire();
    return true;
  }

  // ---------------------------------------------------------------------
  // Story cues: data-driven (story.js SFX), either a cleared clip played with
  // a rate, filter and repeats, or an original recipe synthesized here. Every
  // recipe is deterministic, so a cue sounds identical each time it plays.
  // Recipes take any BaseAudioContext, so tests can render them offline.
  let noise = null;
  function noiseFor(ctx) {
    if (noise && noise.sampleRate === ctx.sampleRate) return noise;
    const buffer = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    // A fixed linear-congruential sequence: the same noise every time.
    let x = 12345;
    for (let i = 0; i < data.length; i++) { x = (x * 1103515245 + 12345) >>> 0; data[i] = (x / 2147483648) - 1; }
    return (noise = buffer);
  }
  const env = (param, t, points) => {
    param.setValueAtTime(points[0][1], t + points[0][0]);
    for (const [at, v] of points.slice(1)) param.linearRampToValueAtTime(v, t + at);
  };
  function noiseSource(ctx, t, dur) {
    const src = ctx.createBufferSource();
    src.buffer = noiseFor(ctx);
    src.loop = true;
    src.start(t);
    src.stop(t + dur);
    return src;
  }
  function osc(ctx, type, freq, t, dur) {
    const o = ctx.createOscillator();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    o.start(t);
    o.stop(t + dur);
    return o;
  }
  function filter(ctx, type, freq, q = 0.8) {
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = q;
    return f;
  }
  // Each recipe wires into `out` from time t and returns its length in seconds.
  const RECIPES = {
    // The Analyst's signature: a 1.4 kHz carrier broken by two knocks.
    carrier(ctx, out, t) {
      const dur = 0.62;
      const o1 = osc(ctx, 'sine', 1400, t, dur);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.02, 0.7], [0.22, 0.7], [0.225, 0], [0.27, 0], [0.275, 0.7], [0.4, 0.7], [0.405, 0], [0.45, 0], [0.455, 0.7], [0.58, 0.55], [dur, 0]]);
      // Faint hiss bed so it reads as an old recording.
      const n = noiseSource(ctx, t, dur);
      const hp = filter(ctx, 'highpass', 3500);
      const ng = ctx.createGain();
      env(ng.gain, t, [[0, 0], [0.03, 0.08], [dur - 0.05, 0.08], [dur, 0]]);
      o1.connect(g).connect(out);
      n.connect(hp).connect(ng).connect(out);
      return dur;
    },
    // Radar ping: an objective cue for a FIREFIGHT map: two short sine pings
    // (1.3 kHz, then 1.15 kHz) with a soft tail, well clear of gunfire.
    radarPing(ctx, out, t) {
      const dur = 0.42;
      for (const [at, f] of [[0, 1300], [0.16, 1150]]) {
        const o = osc(ctx, 'sine', f, t + at, 0.24);
        const g = ctx.createGain();
        env(g.gain, t + at, [[0, 0], [0.006, 0.6], [0.24, 0]]);
        o.connect(g).connect(out);
      }
      return dur;
    },
    // Seal release: a decaying high hiss.
    hiss(ctx, out, t, o = {}) {
      const dur = o.dur || 0.7;
      const n = noiseSource(ctx, t, dur);
      const hp = filter(ctx, 'highpass', 2600);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.02, 0.6], [dur, 0]]);
      n.connect(hp).connect(g).connect(out);
      return dur;
    },
    // Station alarm: a restrained two-tone pulse, filtered so it sits low.
    alarm(ctx, out, t, o) {
      const cycles = o.cycles || 6;
      const step = 0.42;
      const lp = filter(ctx, 'lowpass', 1600);
      lp.connect(out);
      for (let i = 0; i < cycles; i++) {
        const at = t + i * step;
        const tone = osc(ctx, 'square', i % 2 ? 620 : 780, at, step * 0.8);
        const g = ctx.createGain();
        env(g.gain, at, [[0, 0], [0.015, 0.35], [step * 0.7, 0.3], [step * 0.8, 0]]);
        tone.connect(g).connect(lp);
      }
      return cycles * step;
    },
    // Courier ignition: a low rumble that opens up, over a sub tone.
    ignition(ctx, out, t) {
      const dur = 1.8;
      const n = noiseSource(ctx, t, dur);
      const lp = filter(ctx, 'lowpass', 140);
      lp.frequency.setValueAtTime(140, t);
      lp.frequency.exponentialRampToValueAtTime(1100, t + 1.2);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.25, 0.6], [1.3, 0.9], [dur, 0]]);
      const sub = osc(ctx, 'sine', 42, t, dur);
      sub.frequency.linearRampToValueAtTime(58, t + dur);
      const sg = ctx.createGain();
      env(sg.gain, t, [[0, 0], [0.3, 0.5], [dur, 0]]);
      n.connect(lp).connect(g).connect(out);
      sub.connect(sg).connect(out);
      return dur;
    },
    // Archive waking: two detuned saws under a slowly opening filter.
    drone(ctx, out, t) {
      const dur = 2.6;
      const lp = filter(ctx, 'lowpass', 200);
      lp.frequency.setValueAtTime(200, t);
      lp.frequency.linearRampToValueAtTime(900, t + dur * 0.7);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.8, 0.5], [dur - 0.6, 0.45], [dur, 0]]);
      for (const f of [55, 82.4]) osc(ctx, 'sawtooth', f, t, dur).connect(lp);
      lp.connect(g).connect(out);
      return dur;
    },
    // A faint fly buzz: a nasal saw with a fast wing flutter.
    buzz(ctx, out, t) {
      const dur = 1.5;
      const tone = osc(ctx, 'sawtooth', 210, t, dur);
      tone.frequency.linearRampToValueAtTime(238, t + dur);
      const bp = filter(ctx, 'bandpass', 700, 2.5);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.3, 0.5], [dur - 0.3, 0.5], [dur, 0]]);
      const lfo = osc(ctx, 'sine', 28, t, dur);
      const depth = ctx.createGain();
      depth.gain.value = 0.35;
      lfo.connect(depth).connect(g.gain);
      tone.connect(bp).connect(g).connect(out);
      return dur;
    },
    // Comms open: the exchange keys up. A soft two-step chirp (1.25 → 1.85 kHz)
    // through a narrow band, then a short band-limited breath of carrier noise.
    commsOpen(ctx, out, t) {
      const dur = 0.15;
      const bp = filter(ctx, 'bandpass', 1700, 1.6);
      bp.connect(out);
      const a = osc(ctx, 'sine', 1250, t, 0.045);
      const b = osc(ctx, 'sine', 1850, t + 0.04, 0.05);
      const ga = ctx.createGain(); env(ga.gain, t, [[0, 0], [0.004, 0.5], [0.04, 0.3], [0.045, 0]]);
      const gb = ctx.createGain(); env(gb.gain, t + 0.04, [[0, 0], [0.004, 0.45], [0.045, 0.25], [0.05, 0]]);
      a.connect(ga).connect(bp); b.connect(gb).connect(bp);
      const n = noiseSource(ctx, t + 0.08, 0.07);
      const ng = ctx.createGain(); env(ng.gain, t + 0.08, [[0, 0], [0.006, 0.55], [0.07, 0]]);
      n.connect(ng).connect(bp);
      return dur;
    },
    // Comms close: a single falling step and a softer release breath.
    commsClose(ctx, out, t) {
      const dur = 0.13;
      const bp = filter(ctx, 'bandpass', 1450, 1.6);
      bp.connect(out);
      const n = noiseSource(ctx, t, 0.06);
      const ng = ctx.createGain(); env(ng.gain, t, [[0, 0], [0.004, 0.45], [0.06, 0]]);
      n.connect(ng).connect(bp);
      const o = osc(ctx, 'sine', 1500, t + 0.05, 0.08);
      o.frequency.exponentialRampToValueAtTime(950, t + 0.13);
      const g = ctx.createGain(); env(g.gain, t + 0.05, [[0, 0], [0.004, 0.35], [0.08, 0]]);
      o.connect(g).connect(bp);
      return dur;
    },
    // Another remote voice on an open channel: one soft key click, no squelch.
    commsSwitch(ctx, out, t) {
      const dur = 0.03;
      const n = noiseSource(ctx, t, dur);
      const bp = filter(ctx, 'bandpass', 2300, 2.2);
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.002, 0.5], [dur, 0]]);
      n.connect(bp).connect(g).connect(out);
      return dur;
    },
    // A recovered recording starts: a tape-drive spin-up (a band sweeping up
    // through noise over a 60 Hz hum), then the archive's stutter.
    playbackStart(ctx, out, t) {
      const dur = 0.42;
      const n = noiseSource(ctx, t, 0.24);
      const bp = filter(ctx, 'bandpass', 300, 3);
      bp.frequency.setValueAtTime(300, t);
      bp.frequency.exponentialRampToValueAtTime(2200, t + 0.22);
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.03, 0.4], [0.2, 0.3], [0.24, 0]]);
      n.connect(bp).connect(g).connect(out);
      const hum = osc(ctx, 'sine', 60, t, 0.3);
      const hg = ctx.createGain(); env(hg.gain, t, [[0, 0], [0.04, 0.25], [0.3, 0]]);
      hum.connect(hg).connect(out);
      RECIPES.glitch(ctx, out, t + 0.22);
      return dur;
    },
    // The recording ends: a transport click and a short wow down.
    playbackStop(ctx, out, t) {
      const dur = 0.16;
      const o = osc(ctx, 'triangle', 900, t, 0.14);
      o.frequency.exponentialRampToValueAtTime(240, t + 0.14);
      const lp = filter(ctx, 'lowpass', 1800);
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.003, 0.4], [0.14, 0]]);
      o.connect(lp).connect(g).connect(out);
      return dur;
    },
    // Archival playback glitch: a fixed stutter of short tonal blips.
    glitch(ctx, out, t) {
      const pattern = [[0, 1800, 0.025], [0.045, 600, 0.02], [0.07, 2400, 0.018], [0.11, 900, 0.03], [0.16, 1500, 0.02]];
      const lp = filter(ctx, 'lowpass', 3200);
      lp.connect(out);
      for (const [at, f, len] of pattern) {
        const o = osc(ctx, 'square', f, t + at, len);
        const g = ctx.createGain();
        env(g.gain, t + at, [[0, 0], [0.002, 0.4], [len, 0]]);
        o.connect(g).connect(lp);
      }
      return 0.2;
    }
  };

  // ---------------------------------------------------------------------
  // Gameplay foley: original recipes on the sound-effects master (the same
  // limiter as combat), each in a small capped group so nothing stacks.
  // Deterministic and renderable offline, like the story recipes.
  const FX_RECIPES = {
    // Ground jump: a boot pushing off (a short low thump with a rubber scuff)
    // and the kit settling (two small metallic ticks). About 0.12 s.
    jumpGround(ctx, out, t) {
      const thump = osc(ctx, 'sine', 120, t, 0.06);
      thump.frequency.exponentialRampToValueAtTime(62, t + 0.06);
      const tg = ctx.createGain(); env(tg.gain, t, [[0, 0], [0.003, 0.9], [0.06, 0]]);
      thump.connect(tg).connect(out);
      const scuff = noiseSource(ctx, t, 0.05);
      const sb = filter(ctx, 'bandpass', 1100, 1.2);
      const sg = ctx.createGain(); env(sg.gain, t, [[0, 0], [0.004, 0.35], [0.05, 0]]);
      scuff.connect(sb).connect(sg).connect(out);
      for (const [at, f] of [[0.035, 3300], [0.075, 4200]]) {
        const tick = noiseSource(ctx, t + at, 0.022);
        const tb = filter(ctx, 'bandpass', f, 9);
        const kg = ctx.createGain(); env(kg.gain, t + at, [[0, 0], [0.001, 0.8], [0.022, 0]]);
        tick.connect(tb).connect(kg).connect(out);
      }
      return 0.12;
    },
    // Hard landing (a drop of a deck or more): the jump's boot-and-gear
    // family, heavier and lower. A dull boot thump (90 → 44 Hz), a short
    // grit scuff and the kit settling a beat later in three small ticks.
    // About 0.2 s; never a hit (no crackle), never an alarm.
    landHard(ctx, out, t) {
      const thump = osc(ctx, 'sine', 90, t, 0.1);
      thump.frequency.exponentialRampToValueAtTime(44, t + 0.1);
      const tg = ctx.createGain(); env(tg.gain, t, [[0, 0], [0.004, 1], [0.1, 0]]);
      thump.connect(tg).connect(out);
      const scuff = noiseSource(ctx, t, 0.07);
      const sb = filter(ctx, 'bandpass', 700, 1.1);
      const sg = ctx.createGain(); env(sg.gain, t, [[0, 0], [0.005, 0.4], [0.07, 0]]);
      scuff.connect(sb).connect(sg).connect(out);
      for (const [at, f] of [[0.06, 2900], [0.1, 3800], [0.15, 3300]]) {
        const tick = noiseSource(ctx, t + at, 0.022);
        const tb = filter(ctx, 'bandpass', f, 9);
        const kg = ctx.createGain(); env(kg.gain, t + at, [[0, 0], [0.001, 0.6], [0.022, 0]]);
        tick.connect(tb).connect(kg).connect(out);
      }
      return 0.2;
    },
    // Air jump: the suit assist, a restrained rising pulse (230 → 380 Hz)
    // with a soft high air puff. Pitched and shaped apart from the boots.
    jumpAir(ctx, out, t) {
      const dur = 0.15;
      const o = osc(ctx, 'triangle', 230, t, dur);
      o.frequency.exponentialRampToValueAtTime(380, t + 0.1);
      const lp = filter(ctx, 'lowpass', 1400);
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.012, 0.5], [0.07, 0.32], [dur, 0]]);
      o.connect(lp).connect(g).connect(out);
      const puff = noiseSource(ctx, t, 0.11);
      const hp = filter(ctx, 'highpass', 2600);
      const pg = ctx.createGain(); env(pg.gain, t, [[0, 0], [0.01, 0.22], [0.11, 0]]);
      puff.connect(hp).connect(pg).connect(out);
      return dur;
    },
    // The player is hit: a dull suit impact and a short armour crackle.
    suitHit(ctx, out, t) {
      const thump = osc(ctx, 'sine', 95, t, 0.11);
      thump.frequency.exponentialRampToValueAtTime(48, t + 0.11);
      const tg = ctx.createGain(); env(tg.gain, t, [[0, 0], [0.003, 1], [0.11, 0]]);
      thump.connect(tg).connect(out);
      const crack = noiseSource(ctx, t, 0.09);
      const bp = filter(ctx, 'bandpass', 1900, 0.9);
      const cg = ctx.createGain(); env(cg.gain, t, [[0, 0], [0.002, 0.7], [0.03, 0.25], [0.09, 0]]);
      crack.connect(bp).connect(cg).connect(out);
      return 0.12;
    },
    // Using a story console or switch: a soft dry key press and a low acknowledge.
    interact(ctx, out, t) {
      const key = noiseSource(ctx, t, 0.015);
      const kb = filter(ctx, 'bandpass', 2800, 3);
      const kg = ctx.createGain(); env(kg.gain, t, [[0, 0], [0.001, 0.6], [0.015, 0]]);
      key.connect(kb).connect(kg).connect(out);
      const o = osc(ctx, 'sine', 740, t + 0.03, 0.09);
      const g = ctx.createGain(); env(g.gain, t + 0.03, [[0, 0], [0.006, 0.45], [0.09, 0]]);
      o.connect(g).connect(out);
      return 0.12;
    },
    // Ammo: two short magazine clicks.
    pickupAmmo(ctx, out, t) {
      for (const [at, f] of [[0, 2600], [0.05, 3400]]) {
        const n = noiseSource(ctx, t + at, 0.025);
        const b = filter(ctx, 'bandpass', f, 6);
        const g = ctx.createGain(); env(g.gain, t + at, [[0, 0], [0.001, 0.9], [0.025, 0]]);
        n.connect(b).connect(g).connect(out);
      }
      return 0.08;
    },
    // Gold: a small bright two-tone credit chime (1.57 → 2.35 kHz).
    pickupGold(ctx, out, t) {
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.004, 0.4], [0.05, 0.22], [0.055, 0.4], [0.16, 0]]);
      osc(ctx, 'sine', 1570, t, 0.06).connect(g);
      osc(ctx, 'sine', 2350, t + 0.055, 0.105).connect(g);
      g.connect(out);
      return 0.16;
    },
    // Health: a warm rising pair, slow attack, no click.
    pickupHealth(ctx, out, t) {
      const g = ctx.createGain(); env(g.gain, t, [[0, 0], [0.03, 0.4], [0.12, 0.3], [0.26, 0]]);
      osc(ctx, 'sine', 523, t, 0.26).connect(g);
      osc(ctx, 'sine', 784, t + 0.08, 0.18).connect(g);
      g.connect(out);
      return 0.26;
    },
    // Grenade throw: the pin's ting and a short low whoosh.
    grenadeThrow(ctx, out, t) {
      const pin = osc(ctx, 'triangle', 3100, t, 0.06);
      const pg = ctx.createGain(); env(pg.gain, t, [[0, 0], [0.002, 0.28], [0.06, 0]]);
      pin.connect(pg).connect(out);
      const w = noiseSource(ctx, t + 0.04, 0.16);
      const bp = filter(ctx, 'bandpass', 500, 0.8);
      bp.frequency.setValueAtTime(500, t + 0.04);
      bp.frequency.exponentialRampToValueAtTime(1400, t + 0.2);
      const wg = ctx.createGain(); env(wg.gain, t + 0.04, [[0, 0], [0.05, 0.4], [0.16, 0]]);
      w.connect(bp).connect(wg).connect(out);
      return 0.2;
    }
  };
  // Volume, group and minimum gap (s) per foley cue.
  const FX = {
    jumpGround: [0.34, 'foley', 0.06], jumpAir: [0.26, 'foley', 0.06], landHard: [0.42, 'foley', 0.25], interact: [0.3, 'foley', 0.1], grenadeThrow: [0.3, 'foley', 0.1],
    suitHit: [0.42, 'self', 0.12], pickupAmmo: [0.5, 'pickup', 0.06], pickupGold: [0.2, 'pickup', 0.06], pickupHealth: [0.26, 'pickup', 0.06]
  };
  const FX_LIMITS = { foley: 2, self: 1, pickup: 2 };
  const fxVoices = [];
  const fxLast = {};
  const fxLog = [];
  function stopFxVoice(voice) {
    const i = fxVoices.indexOf(voice);
    if (i >= 0) fxVoices.splice(i, 1);
    clearTimeout(voice.timer);
    try { voice.gain.disconnect(); } catch {}
  }
  // Play a foley cue: true if it sounded. Silent before unlock and while hidden.
  function playFx(name, pan = 0) {
    const spec = FX[name];
    if (!spec || !context || context.state !== 'running' || document.hidden) return false;
    const [volume, group, gap] = spec;
    const now = context.currentTime;
    if (now - (fxLast[name] ?? -1) < gap) return false;
    fxLast[name] = now;
    const same = fxVoices.filter(v => v.group === group);
    if (same.length >= FX_LIMITS[group]) stopFxVoice(same[0]);
    const gain = context.createGain();
    gain.gain.value = volume;
    let node = gain;
    const panner = context.createStereoPanner?.();
    if (panner) { panner.pan.value = pan; gain.connect(panner); node = panner; }
    node.connect(output);
    const length = FX_RECIPES[name](context, gain, now);
    const voice = { name, group, gain, timer: 0 };
    voice.timer = setTimeout(() => { stopFxVoice(voice); try { panner?.disconnect(); } catch {} }, (length + 0.1) * 1000);
    fxVoices.push(voice);
    fxLog.push({ name, t: Math.round(now * 1000) });
    if (fxLog.length > 200) fxLog.shift();
    return true;
  }

  // ---------------------------------------------------------------------
  // Channel beds: while a radio exchange is open, a very faint band-limited
  // carrier hiss (remote voices are filtered and thin); while a recovered
  // recording plays, tape hiss over a low hum. Present speakers get none:
  // dry. One bed at a time on the story bus, cut with every story stop.
  let bed = null;
  function stopBed() {
    if (!bed) return;
    const b = bed;
    bed = null;
    try {
      const now = context.currentTime;
      b.gain.gain.cancelScheduledValues(now);
      b.gain.gain.setValueAtTime(b.gain.gain.value, now);
      b.gain.gain.linearRampToValueAtTime(0, now + 0.12);
      for (const n of b.nodes) n.stop?.(now + 0.15);
    } catch {}
    setTimeout(() => { try { b.gain.disconnect(); } catch {} }, 220);
  }
  function setBed(kind) {
    if (!kind) { stopBed(); return null; }
    if (bed?.kind === kind) return kind;
    stopBed();
    if (!context || context.state !== 'running' || !storyBus || document.hidden) return null;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(kind === 'radio' ? 0.022 : 0.03, now + 0.25);
    gain.connect(storyBus);
    const nodes = [];
    const n = context.createBufferSource();
    n.buffer = noiseFor(context);
    n.loop = true;
    const f = kind === 'radio' ? filter(context, 'bandpass', 1900, 1.2) : filter(context, 'highpass', 3800);
    n.connect(f).connect(gain);
    n.start(now);
    nodes.push(n);
    if (kind === 'recording') {
      const hum = context.createOscillator();
      hum.frequency.value = 60;
      const hg = context.createGain();
      hg.gain.value = 0.9;
      hum.connect(hg).connect(gain);
      hum.start(now);
      nodes.push(hum);
    }
    bed = { kind, gain, nodes };
    return kind;
  }

  // ---------------------------------------------------------------------
  // Ambience beds for a FIREFIGHT map, synthesized (no new audio files):
  //   wind       outdoors: band-passed noise, its level and colour drifting slowly
  //   machinery  indoors: a low generator hum (two sines) under a soft fan
  //              whir (band-passed noise pulsing at about 6 Hz)
  // Quiet by design (well under music and combat), through the effects
  // master, so the Sound effects level and Off apply. One bed at a time,
  // crossfaded; set(null) fades it out. The game stops it on pause, retry,
  // exit and a hidden tab.
  let ambience = null;
  const AMBIENCE_GAIN = { wind: 0.05, machinery: 0.04 };
  function stopAmbience(fade = 0.6) {
    if (!ambience) return;
    const a = ambience;
    ambience = null;
    try {
      const now = context.currentTime;
      a.gain.gain.cancelScheduledValues(now);
      a.gain.gain.setValueAtTime(a.gain.gain.value, now);
      a.gain.gain.linearRampToValueAtTime(0, now + fade);
      for (const n of a.nodes) n.stop?.(now + fade + 0.05);
    } catch {}
    setTimeout(() => { try { a.gain.disconnect(); } catch {} }, (fade + 0.2) * 1000);
  }
  function setAmbience(kind) {
    if (!kind) { stopAmbience(); return null; }
    if (ambience?.kind === kind) return kind;
    stopAmbience(0.9);
    if (!context || context.state !== 'running' || !output || document.hidden) return null;
    const now = context.currentTime;
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(AMBIENCE_GAIN[kind] || 0.03, now + 1.2);
    gain.connect(output);
    const nodes = [];
    const noise = () => { const n = context.createBufferSource(); n.buffer = noiseFor(context); n.loop = true; n.start(now); nodes.push(n); return n; };
    const lfo = (freq, depth, param) => { const o = context.createOscillator(); o.frequency.value = freq; const g = context.createGain(); g.gain.value = depth; o.connect(g).connect(param); o.start(now); nodes.push(o); };
    if (kind === 'wind') {
      const bp = filter(context, 'bandpass', 520, 0.7);
      const g = context.createGain(); g.gain.value = 0.8;
      noise().connect(bp).connect(g).connect(gain);
      lfo(0.11, 260, bp.frequency);
      lfo(0.07, 0.35, g.gain);
    } else {
      for (const f of [55, 110]) { const o = context.createOscillator(); o.frequency.value = f; const g = context.createGain(); g.gain.value = f === 55 ? 0.5 : 0.18; o.connect(g).connect(gain); o.start(now); nodes.push(o); }
      const bp = filter(context, 'bandpass', 900, 1.1);
      const g = context.createGain(); g.gain.value = 0.35;
      noise().connect(bp).connect(g).connect(gain);
      lfo(6.2, 0.12, g.gain);
    }
    ambience = { kind, gain, nodes };
    return kind;
  }

  // A cleared clip with an optional rate, low-pass and repeats.
  // ---------------------------------------------------------------------
  // Interface cues: original recipes for a restrained military console,
  // pitched and shaped well apart from gunfire (broadband, percussive) and
  // dialogue (speech band, long): short, soft-edged tones above 1 kHz for
  // navigation and confirm, a lower falling pair for back, and a quiet,
  // dull double pulse for denied or locked. Deterministic, like the story
  // recipes, and renderable offline.
  const UI_RECIPES = {
    // Focus moved: a 30 ms sine blip at 2.4 kHz with a softened attack.
    tick(ctx, out, t) {
      const dur = 0.034;
      const o = osc(ctx, 'sine', 2400, t, dur);
      const g = ctx.createGain();
      env(g.gain, t, [[0, 0], [0.003, 0.5], [0.012, 0.22], [dur, 0]]);
      o.connect(g).connect(out);
      return dur;
    },
    // Confirm: two rising triangle steps (1.32 → 1.98 kHz), crisp but filtered.
    confirm(ctx, out, t) {
      const dur = 0.13;
      const g = ctx.createGain();
      const lp = filter(ctx, 'lowpass', 5200, 0.7);
      const a = osc(ctx, 'triangle', 1320, t, 0.06);
      const b = osc(ctx, 'triangle', 1980, t + 0.055, dur - 0.055);
      env(g.gain, t, [[0, 0], [0.004, 0.75], [0.05, 0.45], [0.055, 0.8], [0.08, 0.45], [dur, 0]]);
      a.connect(lp); b.connect(lp); lp.connect(g).connect(out);
      return dur;
    },
    // Back or cancel: a lower falling pair (880 → 587 Hz), softer.
    back(ctx, out, t) {
      const dur = 0.15;
      const g = ctx.createGain();
      const lp = filter(ctx, 'lowpass', 2600, 0.7);
      const a = osc(ctx, 'triangle', 880, t, 0.07);
      const b = osc(ctx, 'triangle', 587, t + 0.065, dur - 0.065);
      env(g.gain, t, [[0, 0], [0.006, 0.6], [0.06, 0.35], [0.065, 0.55], [0.1, 0.3], [dur, 0]]);
      a.connect(lp); b.connect(lp); lp.connect(g).connect(out);
      return dur;
    },
    // Denied or locked: two quiet, dull pulses at 196 Hz through a low-pass.
    denied(ctx, out, t) {
      const dur = 0.2;
      const g = ctx.createGain();
      const lp = filter(ctx, 'lowpass', 700, 1.1);
      const o = osc(ctx, 'square', 196, t, dur);
      env(g.gain, t, [[0, 0], [0.006, 0.45], [0.06, 0.4], [0.07, 0], [0.11, 0], [0.116, 0.4], [0.17, 0.35], [dur, 0]]);
      o.connect(lp).connect(g).connect(out);
      return dur;
    }
  };
  // A critical status (a sealed exit, a locked console): one soft two-note
  // fall in the mid band, quieter than gunfire and well apart from tells.
  UI_RECIPES.alert = (ctx, out, t) => {
    const dur = 0.24;
    const g = ctx.createGain();
    const lp = filter(ctx, 'lowpass', 2400, 0.7);
    osc(ctx, 'triangle', 988, t, 0.1).connect(lp);
    osc(ctx, 'triangle', 740, t + 0.11, 0.13).connect(lp);
    env(g.gain, t, [[0, 0], [0.006, 0.6], [0.09, 0.35], [0.11, 0.55], [0.2, 0.3], [dur, 0]]);
    lp.connect(g).connect(out);
    return dur;
  };
  const UI_GAIN = { tick: 0.1, confirm: 0.16, back: 0.14, denied: 0.18, alert: 0.17 };
  function stopUi() {
    for (const voice of uiVoices.splice(0)) { clearTimeout(voice.timer); try { voice.gain.disconnect(); } catch {} }
  }
  // Play an interface cue: true if it sounded. Never before a gesture has
  // unlocked audio, never while hidden; at most two at once, and ticks no
  // closer than 70 ms.
  function playUi(name) {
    if (!context || context.state !== 'running' || !uiBus || !UI_RECIPES[name] || document.hidden) return false;
    const now = context.currentTime;
    if (name === 'tick' && now - lastTickAt < UI_TICK_GAP) return false;
    if (name === 'tick') lastTickAt = now;
    if (uiVoices.length >= UI_VOICE_LIMIT) { const old = uiVoices.shift(); clearTimeout(old.timer); try { old.gain.disconnect(); } catch {} }
    const gain = context.createGain();
    gain.gain.value = UI_GAIN[name];
    gain.connect(uiBus);
    const length = UI_RECIPES[name](context, gain, now);
    const voice = { name, gain, timer: 0 };
    voice.timer = setTimeout(() => { const i = uiVoices.indexOf(voice); if (i >= 0) uiVoices.splice(i, 1); try { gain.disconnect(); } catch {} }, (length + 0.1) * 1000);
    uiVoices.push(voice);
    uiLog.push(name);
    if (uiLog.length > 200) uiLog.shift();
    return true;
  }
  const uiLog = [];

  function clipCue(ctx, out, t, spec, buffer, offset = 0, length = null) {
    const repeats = spec.repeat || 1;
    let end = 0;
    for (let i = 0; i < repeats; i++) {
      const at = t + i * (spec.gap || 0.15);
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.playbackRate.value = spec.rate || 1;
      let node = src;
      if (spec.lowpass) { const lp = filter(ctx, 'lowpass', spec.lowpass); src.connect(lp); node = lp; }
      node.connect(out);
      if (length !== null) src.start(at, offset, length); else src.start(at);
      end = Math.max(end, i * (spec.gap || 0.15) + (length ?? buffer.duration) / (spec.rate || 1));
    }
    return end;
  }

  function stopStoryVoice(voice) {
    const i = storyVoices.indexOf(voice);
    if (i >= 0) storyVoices.splice(i, 1);
    clearTimeout(voice.timer);
    try {
      const now = context.currentTime;
      voice.gain.gain.cancelScheduledValues(now);
      voice.gain.gain.setValueAtTime(voice.gain.gain.value, now);
      voice.gain.gain.linearRampToValueAtTime(0, now + 0.04);
    } catch {}
    setTimeout(() => { try { voice.gain.disconnect(); } catch {} }, 80);
  }

  function stopStory() {
    for (const voice of [...storyVoices]) stopStoryVoice(voice);
    stopBed();
  }
  function stopFx() {
    for (const voice of [...fxVoices]) stopFxVoice(voice);
  }

  // Play a story cue now or after `delay` seconds. Returns how it played:
  // 'clip', 'synth', 'silent' (its clip is missing and it has no fallback),
  // or false when audio isn't running.
  function playStory(id, spec, delay = 0) {
    if (!context || context.state !== 'running' || !storyBus) return false;
    let kind = 'synth';
    let render;
    if (spec.clip) {
      const buffer = clips[spec.clip];
      if (buffer) { kind = 'clip'; render = (out, t) => clipCue(context, out, t, spec, buffer); }
      else if (spec.fallbackSynth && RECIPES[spec.fallbackSynth]) render = (out, t) => RECIPES[spec.fallbackSynth](context, out, t, spec);
      else return 'silent';
    } else if (RECIPES[spec.synth]) {
      render = (out, t) => RECIPES[spec.synth](context, out, t, spec);
    } else return 'silent';
    if (storyVoices.length >= STORY_VOICE_LIMIT) stopStoryVoice(storyVoices[0]);
    const gain = context.createGain();
    gain.gain.value = spec.gain ?? 0.3;
    gain.connect(storyBus);
    const t = context.currentTime + Math.max(0, delay);
    const length = render(gain, t);
    const voice = { id, gain, timer: 0 };
    voice.timer = setTimeout(() => stopStoryVoice(voice), (delay + length + 0.2) * 1000);
    storyVoices.push(voice);
    return kind;
  }

  // Render a recipe offline (tests): peak and RMS, and a sample checksum.
  async function renderStory(spec) {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const recipe = RECIPES[spec.synth] || (spec.ui && UI_RECIPES[spec.ui]) || (spec.fx && FX_RECIPES[spec.fx]);
    if (!OfflineCtx || !recipe) return null;
    const ctx = new OfflineCtx(1, 44100 * 3, 44100);
    const g = ctx.createGain();
    g.gain.value = spec.gain ?? 0.3;
    g.connect(ctx.destination);
    const length = recipe(ctx, g, 0, spec);
    const data = (await ctx.startRendering()).getChannelData(0);
    let peak = 0, sum = 0, hash = 0;
    const n = Math.ceil(length * 44100);
    let crossings = 0;
    for (let i = 0; i < n; i++) { const v = data[i]; peak = Math.max(peak, Math.abs(v)); sum += v * v; hash = (hash * 31 + Math.round(v * 1e4)) | 0; if (i && (data[i - 1] < 0) !== (v < 0)) crossings++; }
    // A rough pitch: zero crossings per second, halved.
    return { length, peak, rms: Math.sqrt(sum / n), hash, pitch: Math.round(crossings / 2 / length) };
  }

  // Render one synthesized cue offline and return its samples (auditions):
  // kind is 'story' (a story.js spec), 'fx' or 'ui' (a recipe name).
  async function renderSamples(kind, nameOrSpec) {
    const OfflineCtx = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const spec = kind === 'story' ? nameOrSpec : null;
    const recipe = kind === 'fx' ? FX_RECIPES[nameOrSpec] : kind === 'ui' ? UI_RECIPES[nameOrSpec] : RECIPES[spec?.synth];
    if (!OfflineCtx || !recipe) return null;
    const ctx = new OfflineCtx(1, 44100 * 3, 44100);
    const g = ctx.createGain();
    g.gain.value = kind === 'fx' ? FX[nameOrSpec][0] : kind === 'ui' ? UI_GAIN[nameOrSpec] : (spec.gain ?? 0.3);
    g.connect(ctx.destination);
    const length = recipe(ctx, g, 0, spec || {});
    return Array.from((await ctx.startRendering()).getChannelData(0).subarray(0, Math.ceil((length + 0.05) * 44100)));
  }

  window.combatAudio = {
    renderSamples,
    play,
    playUi,
    stopUi,
    uiLog,
    uiVoices: () => uiVoices.length,
    renderUi: name => UI_RECIPES[name] ? renderStory({ ui: name, gain: UI_GAIN[name] }) : Promise.resolve(null),
    playFx,
    stopFx,
    fxLog,
    fxVoices: group => fxVoices.filter(v => !group || v.group === group).length,
    renderFx: name => FX_RECIPES[name] ? renderStory({ fx: name, gain: FX[name][0] }) : Promise.resolve(null),
    fxNames: () => Object.keys(FX),
    setBed,
    bed: () => bed?.kind || null,
    setAmbience,
    ambience: () => ambience?.kind || null,
    playStory,
    stopStory,
    renderStory,
    storyVoices: () => storyVoices.length,
    storyIds: () => storyVoices.map(v => v.id),
    // Story cues sit lower while a caption is on screen.
    duckStory(on) {
      if (!storyBus || storyDucked === on) return;
      storyDucked = on;
      const target = on ? 0.55 : 1;
      const now = context.currentTime;
      storyBus.gain.cancelScheduledValues(now);
      storyBus.gain.setValueAtTime(storyBus.gain.value, now);
      storyBus.gain.linearRampToValueAtTime(target, now + 0.25);
    },
    // The sound-effects level in force (diagnostics and tests).
    level: () => masterLevel,
    // Sound-effects volume, applied after the limiter.
    setVolume(level) {
      masterLevel = Math.max(0, Math.min(1, level));
      if (master) master.gain.setValueAtTime(masterLevel, context.currentTime);
    },
    // Which source a cue would use right now: 'clip', 'bank' or null.
    source: name => clips[name] ? 'clip' : (bank && cues[name] ? 'bank' : null),
    // Active voices, optionally for one group (diagnostics and tests).
    voices: group => active.filter(voice => !group || voice.group === group).length,
    stop(group) {
      for (const voice of [...active]) {
        if (!group || voice.group === group) stopVoice(voice);
      }
      if (!group) stopFx();
    }
  };
})();
