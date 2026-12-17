"""Build logos.js from traced PNGs.
Run: python build_logos.py <newspeak-logo.png> <ctfg-logo-vertical.png> <ctfg-icon.svg>
(from https://civictech.guide/assets/logo-vertical.webp, saved as PNG, and https://civictech.guide/icon.svg)"""
import sys, json, subprocess, os
here = os.path.dirname(os.path.abspath(__file__))
src = sys.argv[1]
subprocess.run([sys.executable, os.path.join(here, 'trace_logo.py'), src, '/tmp/_full.json', '1.2'], check=True)
full = json.load(open('/tmp/_full.json'))['paths']
# Book-only variant: keep paths whose points all fall inside the book's box, then rescale.
def inside(p):
    xs, ys = p[0::2], p[1::2]
    return min(xs) > -560 and max(xs) < 520 and min(ys) > -320 and max(ys) < 480
book = [p for p in full if inside(p)]
xs = [v for p in book for v in p[0::2]]; ys = [v for p in book for v in p[1::2]]
cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
s = 1900 / max(max(xs) - min(xs), max(ys) - min(ys))
book = [[round((v - (cx if i % 2 == 0 else cy)) * s) for i, v in enumerate(p)] for p in book]
def trace(path, crop=None):
    from PIL import Image
    src_img = path
    if crop:
        Image.open(path).crop(crop).save('/tmp/_crop.png')
        src_img = '/tmp/_crop.png'
    subprocess.run([sys.executable, os.path.join(here, 'trace_logo.py'), src_img, '/tmp/_t.json', '1.2'], check=True)
    return json.load(open('/tmp/_t.json'))['paths']


def svg_mark(path):
    """The mark straight from an SVG's path data (M, L, C and Z only, as civictech.guide/icon.svg uses)."""
    import re
    d = re.search(r'<path[^>]* d="([^"]+)"', open(path).read()).group(1)
    toks = re.findall(r'[MLCZ]|-?[0-9.]+', d)
    paths, cur, i, cmd = [], [], 0, None
    while i < len(toks):
        if toks[i] in 'MLCZ':
            cmd = toks[i]; i += 1
            if cmd == 'Z':
                if cur: cur.append(cur[0]); paths.append(cur); cur = []
                continue
        n = lambda k: float(toks[i + k])
        if cmd == 'M':
            if cur: paths.append(cur)
            cur = [(n(0), n(1))]; i += 2; cmd = 'L'
        elif cmd == 'L':
            cur.append((n(0), n(1))); i += 2
        elif cmd == 'C':
            p0 = cur[-1]; p1, p2, p3 = (n(0), n(1)), (n(2), n(3)), (n(4), n(5)); i += 6
            for k in range(1, 13):
                t = k / 12; u = 1 - t
                cur.append(tuple(u**3 * a + 3 * u * u * t * b + 3 * u * t * t * c + t**3 * e for a, b, c, e in zip(p0, p1, p2, p3)))
    if cur: paths.append(cur)
    xs = [x for p in paths for x, _ in p]; ys = [y for p in paths for _, y in p]
    cx, cy = (min(xs) + max(xs)) / 2, (min(ys) + max(ys)) / 2
    sc = 1900 / max(max(xs) - min(xs), max(ys) - min(ys))
    return [[v for x, y in p for v in (round((x - cx) * sc), round((cy - y) * sc))] for p in paths]

logos = [
    {"id": "newspeak", "name": "Newspeak House", "paths": full},
    {"id": "newspeak-book", "name": "Newspeak House (book only)", "paths": book},
]
if len(sys.argv) > 2:
    ctfg = sys.argv[2]
    logos.append({"id": "ctfg", "name": "Civic Tech Field Guide", "paths": trace(ctfg)})
if len(sys.argv) > 3:
    logos.append({"id": "ctfg-mark", "name": "Civic Tech Field Guide (mark)", "paths": svg_mark(sys.argv[3])})
out = os.path.join(here, '..', 'logos.js')
with open(out, 'w') as f:
    f.write('// Built-in logos, traced by tools/build_logos.py. Coordinates are -1000..1000, y up.\n')
    f.write('window.VJ_LOGOS = ' + json.dumps(logos, separators=(',', ':')) + ';\n')
print('book paths', len(book), 'of', len(full))
