"""Trace a black-on-white line-art PNG into ordered polylines for the scope.
Usage: python trace_logo.py in.png out.json [eps]
Output: {"paths": [[x0,y0,x1,y1,...], ...]} with coords as ints in -1000..1000, y up."""
import sys, json, math
import cv2, numpy as np

src, dst = sys.argv[1], sys.argv[2]
eps = float(sys.argv[3]) if len(sys.argv) > 3 else 1.2
img = cv2.imread(src, cv2.IMREAD_UNCHANGED)
if img.shape[2] == 4:  # composite alpha on white
    a = img[:, :, 3:4] / 255.0
    img = (img[:, :, :3] * a + 255 * (1 - a)).astype(np.uint8)
g = cv2.cvtColor(img, cv2.COLOR_BGR2GRAY)
_, bw = cv2.threshold(g, 128, 255, cv2.THRESH_BINARY_INV)
contours, _ = cv2.findContours(bw, cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
h, w = bw.shape
s = 2000 / max(w, h)
paths = []
for c in contours:
    if cv2.arcLength(c, True) < 12:
        continue
    c = cv2.approxPolyDP(c, eps, True).reshape(-1, 2)
    pts = [(round((x - w / 2) * s), round((h / 2 - y) * s)) for x, y in c]
    pts.append(pts[0])
    paths.append(pts)

# order paths greedily to keep beam jumps short; allow starting closed loops anywhere
ordered, cur = [], (-1000, 1000)
remaining = paths[:]
while remaining:
    best, bi, bj = None, 0, 0
    for i, p in enumerate(remaining):
        for j in range(0, len(p) - 1):
            d = (p[j][0] - cur[0]) ** 2 + (p[j][1] - cur[1]) ** 2
            if best is None or d < best:
                best, bi, bj = d, i, j
    p = remaining.pop(bi)
    p = p[bj:-1] + p[:bj + 1]  # rotate loop to start at nearest point
    ordered.append(p)
    cur = p[-1]
npts = sum(len(p) for p in ordered)
json.dump({"paths": [[v for xy in p for v in xy] for p in ordered]}, open(dst, "w"), separators=(",", ":"))
print(f"{len(ordered)} paths, {npts} points")
