#!/usr/bin/env python3
"""Assemble and measure the captures from tests/audio-audition.mjs.

    python3 tests/audio-analyze.py DIR

For each scenario it writes DIR/<scenario>-mix.wav, -sfx.wav and -music.wav
(22.05 kHz mono, 16-bit) and adds to DIR/report.json:
  heard      every cue that reached the output, by name and count (a cue
             counts when the game asked for it and it reported sounding)
  tells      per attack tell, in the 1-4 kHz band, the 250 ms after it starts
             against: the full mix in the 250 ms before (undipped gunfire and
             music), what plays under it (the bed just after it ends, gunfire
             still dipped), and the music alone; in dB
  peak       the mix peak (dBFS) and the share of samples at or over -1 dBFS
  comms      the comms and playback cues in caption order, so repeated
             squelches between one speaker's lines show up
Needs NumPy.
"""
import json
import sys
import wave
from pathlib import Path

import numpy as np

D = Path(sys.argv[1])
RATE = 22050


def assemble(raw, starts, total):
    data = np.frombuffer(raw, dtype=np.int16).astype(np.float32) / 32767
    out = np.zeros(total, dtype=np.float32)
    bounds = [s[0] for s in starts] + [len(data)]
    for (off, at), end in zip(starts, bounds[1:]):
        pos = int(round(at / 1000 * RATE))
        chunk = data[off:end]
        if pos < 0:
            chunk, pos = chunk[-pos:], 0
        n = min(len(chunk), total - pos)
        if n > 0:
            out[pos:pos + n] = chunk[:n]
    return out


def write(path, x):
    pcm = (np.clip(x, -1, 1) * 32767).astype(np.int16)
    with wave.open(str(path), 'wb') as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(RATE); w.writeframes(pcm.tobytes())


def band_rms(x, lo=1000, hi=4000):
    if len(x) < 64:
        return 1e-9
    spec = np.fft.rfft(x * np.hanning(len(x)))
    f = np.fft.rfftfreq(len(x), 1 / RATE)
    sel = (f >= lo) & (f <= hi)
    return float(np.sqrt((np.abs(spec[sel]) ** 2).sum() / len(x))) + 1e-9


def db(v):
    return round(20 * np.log10(max(v, 1e-9)), 1)


report = {}
for meta_path in sorted(D.glob('*.json')):
    if meta_path.name in ('report.json', 'capture.json', 'sampler.json'):
        continue
    meta = json.loads(meta_path.read_text())
    name = meta['name']
    total = int(meta['secs'] * RATE) + RATE * 2
    sfx = assemble((D / f'{name}-sfx.raw').read_bytes(), meta['starts']['sfx'], total)
    mus = assemble((D / f'{name}-music.raw').read_bytes(), meta['starts']['music'], total)
    mix = sfx + mus
    write(D / f'{name}-mix.wav', mix); write(D / f'{name}-sfx.wav', sfx); write(D / f'{name}-music.wav', mus)
    heard = {}
    for c in meta['cues']:
        if not c['ok'] or c['kind'] == 'bed':
            continue
        key = f"{c['kind']}:{c['name']}"
        heard[key] = heard.get(key, 0) + 1
    beds = sorted({c['name'] for c in meta['cues'] if c['kind'] == 'bed' and c['name']})
    w = int(0.25 * RATE)
    tells = []
    for c in meta['cues']:
        if c['kind'] == 'combat' and c['ok'] and str(c['name']).endswith('Warn'):
            i = int(c['t'] / 1000 * RATE)
            if i - w < 0 or i + w > total:
                continue
            after = band_rms(mix[i:i + w]); before = band_rms(mix[i - w:i]); music = band_rms(mus[i:i + w])
            # What plays under the tell: the bed just after it ends (gunfire still dipped, music).
            bed = band_rms(mix[i + w + int(0.05 * RATE):i + 2 * w]) if i + 2 * w < total else before
            tells.append({ 't': c['t'], 'name': c['name'], 'over_mix_before_db': round(db(after) - db(before), 1), 'over_concurrent_db': round(db(after) - db(bed), 1), 'over_music_db': round(db(after) - db(music), 1), 'gunfire_before': any(k['kind'] == 'combat' and str(k['name']).endswith('Fire') and 0 <= c['t'] - k['t'] <= 400 for k in meta['cues']) })
    peak = float(np.abs(mix).max()) if len(mix) else 0
    comms = [(c['t'], c['name']) for c in meta['cues'] if c['kind'] == 'story' and c['ok'] and c['name'] in ('radio-in', 'radio-out', 'comms-switch', 'playback-start', 'playback-stop')]
    report[name] = {
        'heard': dict(sorted(heard.items())),
        'beds': beds,
        'captions': [f"{c['t']}:{c['id']}({c['speaker']})" for c in meta['captions']],
        'comms': comms,
        'tells': tells,
        'tells_summary': { 'n': len(tells), 'min_over_mix_db': min((t['over_mix_before_db'] for t in tells), default=None), 'median_over_concurrent_db': float(np.median([t['over_concurrent_db'] for t in tells])) if tells else None, 'min_over_music_db': min((t['over_music_db'] for t in tells), default=None) },
        'peak_dbfs': db(peak), 'over_minus1_share': round(float((np.abs(mix) >= 0.891).mean()), 5),
        'sfx_rms_db': db(float(np.sqrt((sfx ** 2).mean()))), 'music_rms_db': db(float(np.sqrt((mus ** 2).mean()))),
        'state': meta['state'], 'errors': meta['errors']
    }
    print(f"{name}: {sum(heard.values())} cues heard ({len(heard)} kinds), {len(tells)} tells (min +{report[name]['tells_summary']['min_over_mix_db']} dB over the mix before), peak {report[name]['peak_dbfs']} dBFS, errors {len(meta['errors'])}")
(D / 'report.json').write_text(json.dumps(report, indent=1))
