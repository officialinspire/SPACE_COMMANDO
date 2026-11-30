#!/usr/bin/env python3
"""Pack the level-art and Squad Leader source sheets into runtime atlases.

    python3 tools/pack-art.py            write the atlases and update the manifests
    python3 tools/pack-art.py --check    print the packed pieces, write nothing

Needs Pillow, NumPy and SciPy. The source PNGs are never modified.

Every piece has a reviewed source rectangle below (found from the sheet's
alpha and checked on a neutral grey). Packing:
  - the piece's own alpha component only: pixels nearer another piece are
    dropped, so a neighbour's haze never bleeds in;
  - trimmed to alpha >= 8, and pixels under alpha 8 are cleared to black
    (they carry invisible red/yellow matte fringe in the desert sheet);
  - `feather` [left, right] ramps alpha in over that many pixels where a
    strip is cut in two, so a cut edge never shows a hard line;
  - `scale` resizes (Lanczos) before packing.
Poses keep an origin on the boot sole: x is the median of the torso band
(22-42% of the pose's height), so walk and crouch frames stand on one spot.
"""
import json
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
CHECK = '--check' in sys.argv

# ---------------------------------------------------------------- sources
PROPS = {
    'src': 'assets/environments/source/industrial-prop-atlas.png',
    'out': 'assets/environments/industrial/props.webp',
    'scale': 0.75,
    'pieces': {
        # name: [x, y, w, h] in the source sheet
        'truss-beam': [19, 174, 386, 106],
        'bulkhead-trim': [566, 14, 108, 413],
        'ribbed-column': [924, 14, 137, 416],
        'cable-tray': [1182, 166, 395, 128],
        'vent-panel': [1638, 125, 315, 220],
        'breaker-cabinet': [75, 452, 267, 328],
        'wall-lamp': [480, 508, 231, 245],
        'conduit-junction': [801, 537, 379, 216],
        'observation-console': [1250, 502, 292, 258],
        'rail-endcap': [1600, 550, 363, 167],
    },
}
CYBER = {
    'src': 'assets/environments/cyberpunk-city/source/parallax-strips.png',
    'out': 'assets/environments/cyberpunk-city/strips.webp',
    'scale': 1.0,
    'pieces': {
        'far-skyline': [73, 1, 2035, 236],             # the transit ring over the towers
        'freight-district': [35, 220, 2096, 283],       # radome, lit freight bridge, gantry crane
        'utility-left': [33, 489, 707, 229, {'feather': [0, 36]}],
        'utility-span': [700, 560, 640, 110, {'feather': [24, 24]}],
        'utility-right': [1300, 489, 843, 229, {'feather': [36, 0]}],
    },
}
DESERT = {
    'src': 'assets/environments/desert-temple-ruins/source/parallax-strips.png',
    'out': 'assets/environments/desert-temple-ruins/strips.webp',
    'scale': 1.0,
    'pieces': {
        'far-mesas': [12, 38, 1641, 205],
        'colonnade-ruin': [22, 229, 708, 396, {'feather': [0, 56]}],
        'ring-gateway': [690, 229, 972, 396, {'feather': [60, 0]}],
        'near-arch-colonnade': [3, 642, 662, 285],
        'near-glyph-colonnade': [1078, 635, 594, 292],
    },
}
LEADER = {
    'src': 'assets/characters/squad-leader/source/squad-leader-16-pose.png',
    'out': 'assets/sprites/squad-leader/squad-leader.webp',
    'manifest': 'assets/sprites/squad-leader/manifest.json',
    'scale': 0.42,
    # World units per packed pixel: a little taller than the Commando (47).
    'drawScale': 0.43,
    # Sheet order (rows of four): idle, alert, walk x4, gestures, crouch/brace.
    'clips': {
        'idle': [[0, 900], [1, 900]],
        'alert': [[2, 700], [3, 700]],
        'walk': [[4, 140], [5, 140], [6, 140], [7, 140]],
        'hold': [[8, 600]],        # open hand: hold position
        'go': [[9, 600]],          # arm out: move up / go
        'radio': [[10, 800]],      # hand to the earpiece
        'beckon': [[11, 600]],     # hand forward: on me
        'ready': [[12, 500]],      # low ready
        'crouch': [[13, 500]],     # deep crouch
        'brace': [[14, 600]],      # braced at the bulkhead
        'rise': [[15, 400]],
    },
}


def components(alpha):
    lab, _ = ndimage.label(ndimage.binary_dilation(alpha > 24, iterations=6))
    # Each pixel belongs to its nearest component (for haze between pieces).
    _, idx = ndimage.distance_transform_edt(lab == 0, return_indices=True)
    return lab[idx[0], idx[1]]


def cut(src_img, owner, rect, opts, scale):
    x, y, w, h = rect
    arr = np.array(src_img.crop((x, y, x + w, y + h))).copy()
    own = owner[y:y + h, x:x + w]
    # The piece's component: the most common owner among its solid pixels.
    solid = arr[..., 3] > 128
    ids, counts = np.unique(own[solid], return_counts=True)
    keep = np.isin(own, ids[counts > counts.max() * 0.15])
    arr[~keep, 3] = 0
    fl, fr = opts.get('feather', [0, 0])
    if fl or fr:
        ramp = np.ones(w)
        if fl: ramp[:fl] = np.linspace(0, 1, fl)
        if fr: ramp[w - fr:] = np.linspace(1, 0, fr)
        arr[..., 3] = (arr[..., 3] * ramp[None, :]).astype(np.uint8)
    arr[arr[..., 3] < 8] = 0
    ys, xs = np.nonzero(arr[..., 3])
    tx0, tx1, ty0, ty1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
    img = Image.fromarray(arr[ty0:ty1, tx0:tx1])
    if scale != 1:
        img = img.resize((max(1, round(img.width * scale)), max(1, round(img.height * scale))), Image.LANCZOS)
        a = np.array(img); a[a[..., 3] < 8] = 0; img = Image.fromarray(a)
    return img, (x + tx0, y + ty0)


def shelf_pack(images, max_w):
    """Simple shelf packing, tallest first. Returns positions and the sheet size."""
    order = sorted(images, key=lambda k: -images[k].height)
    pos, x, y, row_h, width = {}, 0, 0, 0, 0
    pad = 2
    for k in order:
        im = images[k]
        if x + im.width > max_w and x > 0:
            x, y, row_h = 0, y + row_h + pad, 0
        pos[k] = (x, y)
        x += im.width + pad
        row_h = max(row_h, im.height)
        width = max(width, x)
    return pos, (width, y + row_h)


def save_webp(sheet, rel, quality=86):
    path = ROOT / rel
    path.parent.mkdir(parents=True, exist_ok=True)
    sheet.save(path, 'WEBP', quality=quality, alpha_quality=90, method=6)
    return path.stat().st_size


def pack_set(spec, max_w=2200):
    src = Image.open(ROOT / spec['src']).convert('RGBA')
    owner = components(np.array(src)[..., 3])
    images = {}
    for name, rect in spec['pieces'].items():
        opts = rect[4] if len(rect) > 4 else {}
        images[name], _ = cut(src, owner, rect[:4], opts, spec['scale'])
    pos, size = shelf_pack(images, max_w)
    sheet = Image.new('RGBA', size, (0, 0, 0, 0))
    for k, im in images.items():
        sheet.paste(im, pos[k])
    rects = {k: [pos[k][0], pos[k][1], images[k].width, images[k].height] for k in spec['pieces']}
    return sheet, size, rects


def pack_leader(spec):
    src = Image.open(ROOT / spec['src']).convert('RGBA')
    a = np.array(src); al = a[..., 3]
    lab, _ = ndimage.label(ndimage.binary_dilation(al > 24, iterations=6))
    boxes = []
    for i, s in enumerate(ndimage.find_objects(lab)):
        if (lab[s] == i + 1).sum() < 1500:
            continue
        ys, xs = s
        boxes.append((xs.start, ys.start, xs.stop, ys.stop, i + 1))
    boxes.sort(key=lambda b: (b[1] // 150, b[0]))
    assert len(boxes) == 16, f'expected 16 poses, found {len(boxes)}'
    sc = spec['scale']
    frames, images = [], {}
    for k, (x0, y0, x1, y1, li) in enumerate(boxes):
        m = (lab[y0:y1, x0:x1] == li)
        piece = a[y0:y1, x0:x1].copy()
        piece[~m, 3] = 0
        piece[piece[..., 3] < 8] = 0
        ys, xs = np.nonzero(piece[..., 3] > 24)
        bx0, bx1, by0, by1 = xs.min(), xs.max() + 1, ys.min(), ys.max() + 1
        piece = piece[by0:by1, bx0:bx1]
        h = by1 - by0
        band = piece[int(h * 0.22):int(h * 0.42), :, 3] > 24
        ox = float(np.median(np.nonzero(band)[1]))
        img = Image.fromarray(piece)
        img = img.resize((round(img.width * sc), round(img.height * sc)), Image.LANCZOS)
        images[k] = img
        frames.append({'origin': [round(ox * sc, 1), img.height]})
    pos, size = shelf_pack(images, 1024)
    sheet = Image.new('RGBA', size, (0, 0, 0, 0))
    for k, im in images.items():
        sheet.paste(im, pos[k])
        frames[k]['rect'] = [pos[k][0], pos[k][1], im.width, im.height]
    clips = {name: [{'rect': frames[i]['rect'], 'origin': frames[i]['origin'], 'ms': ms} for i, ms in seq]
             for name, seq in spec['clips'].items()}
    return sheet, size, clips


def main():
    report = []
    env_manifest_path = ROOT / 'assets/environments/manifest.json'
    manifest = json.loads(env_manifest_path.read_text())
    sets = {}
    for set_id, spec in (('industrial-props', PROPS), ('cyberpunk-city-strips', CYBER), ('desert-temple-ruins-strips', DESERT)):
        sheet, size, rects = pack_set(spec)
        rel = spec['out']
        if not CHECK:
            n = save_webp(sheet, rel)
            report.append(f'{rel}: {size[0]}x{size[1]}, {n // 1024} KB, {len(rects)} pieces')
        else:
            report.append(f'{rel}: {size[0]}x{size[1]}: ' + ', '.join(f'{k} {v[2]}x{v[3]}' for k, v in rects.items()))
        sets[set_id] = {'image': str(Path(rel).relative_to('assets/environments')), 'size': list(size), 'sourceScale': spec['scale'], 'sprites': rects}
    manifest['sets'] = sets
    sheet, size, clips = pack_leader(LEADER)
    if not CHECK:
        n = save_webp(sheet, LEADER['out'], quality=88)
        report.append(f"{LEADER['out']}: {size[0]}x{size[1]}, {n // 1024} KB, {sum(len(c) for c in clips.values())} frames")
        env_manifest_path.write_text(json.dumps(manifest, indent=1) + '\n')
        leader = {
            'version': 1,
            'coordinates': 'rect = [x,y,w,h] in the packed sheet; origin = [x,y] on the boot sole, relative to the frame top left; drawScale is world units per packed pixel.',
            'sheet': Path(LEADER['out']).name, 'size': list(size), 'facing': 'right', 'drawScale': LEADER['drawScale'], 'clips': clips,
        }
        (ROOT / LEADER['manifest']).write_text(json.dumps(leader, indent=1) + '\n')
    else:
        report.append(f"{LEADER['out']}: {size[0]}x{size[1]}, clips {list(clips)}")
    print('\n'.join(report))


if __name__ == '__main__':
    main()
