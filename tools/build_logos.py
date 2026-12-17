"""Build logos.js from traced PNGs. Run: python build_logos.py <newspeak-logo.png>"""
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
logos = [
    {"id": "newspeak", "name": "Newspeak House", "paths": full},
    {"id": "newspeak-book", "name": "Newspeak House (book only)", "paths": book},
]
out = os.path.join(here, '..', 'logos.js')
with open(out, 'w') as f:
    f.write('// Built-in logos, traced by tools/build_logos.py. Coordinates are -1000..1000, y up.\n')
    f.write('window.VJ_LOGOS = ' + json.dumps(logos, separators=(',', ':')) + ';\n')
print('book paths', len(book), 'of', len(full))
