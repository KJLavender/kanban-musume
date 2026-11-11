"""When an image generator ignores the grid and scatters poses around the
sheet, split it into figures (each blob plus the sparkles next to it),
reorder and resize them, and lay them out on a regular white grid that
import_sheet.py can cut.

    python scripts/pets/repack_sheet.py in.jpg out.png COLS ROWS [HEIGHTS] [ORDER]
    python scripts/pets/repack_sheet.py miku-extra.jpg miku-extra-grid.png 3 2 376,380,310,0,0,0 2,0,1,3,4,5

Figures are found top row first, left to right. HEIGHTS sets each figure's
height in pixels (0 keeps it), for sheets that draw some poses bigger.
ORDER rearranges them (indices into the found order).
"""
import sys
from collections import deque
from pathlib import Path

import numpy as np
from PIL import Image, ImageFilter

sys.path.insert(0, str(Path(__file__).resolve().parent))
from import_sheet import ink_mask, label  # noqa: E402

src, out, cols, rows = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
im = Image.open(src).convert("RGB")
small = im.resize((im.width // 2, im.height // 2))
lab, n = label(ink_mask(np.array(small).astype(np.int16)))
blobs = []
for i in range(1, n + 1):
    ys, xs = np.nonzero(lab == i)
    blobs.append({"ids": [i], "size": len(ys), "box": [xs.min(), ys.min(), xs.max() + 1, ys.max() + 1]})
big = [b for b in blobs if b["size"] > 1500]
pts = {}
for b in big:
    ys, xs = np.nonzero(lab == b["ids"][0])
    pts[id(b)] = np.stack([xs, ys], 1)[::7]
for s in (b for b in blobs if b["size"] <= 1500):
    cx, cy = (s["box"][0] + s["box"][2]) / 2, (s["box"][1] + s["box"][3]) / 2
    d = lambda b: np.hypot(pts[id(b)][:, 0] - cx, pts[id(b)][:, 1] - cy).min()
    b = min(big, key=d)
    if d(b) < 40:
        b["ids"].append(s["ids"][0])
        bb, sb = b["box"], s["box"]
        b["box"] = [min(bb[0], sb[0]), min(bb[1], sb[1]), max(bb[2], sb[2]), max(bb[3], sb[3])]
H = small.height
big.sort(key=lambda b: (0 if (b["box"][1] + b["box"][3]) / 2 < H * 0.45 else 1, b["box"][0]))
heights = [float(v) for v in sys.argv[5].split(",")] if len(sys.argv) > 5 else None
order = [int(v) for v in sys.argv[6].split(",")] if len(sys.argv) > 6 else range(len(big))
big = [big[i] for i in order]
crops = []
for k, b in enumerate(big):
    x0, y0, x1, y1 = (v * 2 for v in b["box"])
    keep = np.isin(lab, b["ids"])
    # fill everything the outline encloses (white dress, gaps): only white
    # reachable from the crop's border is outside
    bx0, by0, bx1, by1 = b["box"]
    sub = keep[by0:by1, bx0:bx1]
    h, w = sub.shape
    out_ = np.zeros_like(sub)
    q = deque((y, x) for y in range(h) for x in (0, w - 1) if not sub[y, x])
    q.extend((y, x) for x in range(w) for y in (0, h - 1) if not sub[y, x])
    for y, x in q: out_[y, x] = True
    while q:
        y, x = q.popleft()
        for ny, nx in ((y+1,x),(y-1,x),(y,x+1),(y,x-1)):
            if 0 <= ny < h and 0 <= nx < w and not sub[ny, nx] and not out_[ny, nx]:
                out_[ny, nx] = True; q.append((ny, nx))
    keep[by0:by1, bx0:bx1] = ~out_
    km = Image.fromarray((keep * 255).astype(np.uint8)).resize(im.size).filter(ImageFilter.MaxFilter(5))
    c = Image.composite(im, Image.new("RGB", im.size, "white"), km).crop((x0, y0, x1, y1))
    if heights and heights[k] > 0:
        t = heights[k]
        c = c.resize((round(c.width * t / c.height), round(t)), Image.LANCZOS)
    crops.append(c)
cw = max(c.width for c in crops) + 60
ch = max(c.height for c in crops) + 60
sheet = Image.new("RGB", (cw * cols, ch * rows), "white")
for k, c in enumerate(crops):
    x, y = (k % cols) * cw, (k // cols) * ch
    sheet.paste(c, (x + (cw - c.width) // 2, y + ch - 30 - c.height))
sheet.save(out)
print("wrote", out, sheet.size, [c.size for c in crops])
