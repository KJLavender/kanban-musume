"""The original mascots: Noren, Caret and Kaji.

Every frame is drawn from code at 4x size and scaled down, so there is no
source artwork to license. The sheet starts with the 11 rows of a Codex pet v2
pack; six more rows hold poses that format doesn't have (sleeping, hammering,
looking far away, sulking, thinking, leveling up). skin.json tells the app
where those are.

    python scripts/pets/draw_mascots.py             # writes pets/noren, pets/caret, pets/kaji
    python scripts/pets/draw_mascots.py --preview   # also writes docs/pets/*.gif and docs/mascots.png
    python scripts/pets/draw_mascots.py --sheet DIR # only contact sheets, for checking the drawing

Requires Pillow.
"""

from __future__ import annotations

import argparse
import json
import math
from concurrent.futures import ProcessPoolExecutor
from dataclasses import dataclass, field
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFilter

ROOT = Path(__file__).resolve().parents[2]
CW, CH = 192, 208  # cell
SS = 4  # supersampling
COLS = 8
CX = 96
Pt = tuple[float, float]

BASE = {
    "line": (58, 40, 62),
    "white": (255, 255, 255),
    "white_d": (222, 222, 238),
    "skin": (255, 236, 224),
    "skin_d": (250, 205, 190),
    "blush": (255, 138, 150),
    "mouth": (168, 62, 78),
    "tongue": (255, 142, 152),
    "wood": (222, 170, 112),
    "wood_d": (178, 122, 74),
    "metal": (150, 160, 184),
    "metal_d": (104, 112, 140),
    "paper": (255, 250, 236),
    "gold": (255, 205, 84),
    "drop": (126, 196, 255),
    "cloud": (150, 160, 186),
    "glass": (190, 234, 255),
    "screen": (52, 56, 84),
    "glow": (120, 240, 200),
}


@dataclass(frozen=True)
class Mascot:
    id: str
    name: str
    about: str
    palette: dict[str, tuple[int, int, int]]
    mouth: str  # resting mouth


NOREN = Mascot("noren", "ノレン", "Noren, the signboard girl of a small tea house: persimmon hair in two buns, "
               "indigo kimono, and an apron with a shell prompt on it. Original character.", {
                   "hair": (226, 112, 78), "hair_d": (182, 76, 62), "hair_l": (255, 172, 128),
                   "eye": (38, 138, 142), "eye_d": (20, 72, 92), "eye_l": (132, 226, 208),
                   "main": (62, 84, 154), "main_d": (44, 58, 116), "main_l": (104, 130, 200),
                   "accent": (250, 244, 230), "accent_d": (226, 212, 196), "pop": (226, 84, 84),
                   "leg": (255, 255, 255), "shoe": (150, 62, 62),
               }, "smile")
CARET = Mascot("caret", "キャレ", "Caret, who lives in the terminal: dark bob with mint underneath, a big hoodie, "
               "^-shaped headphones and a hair clip that blinks like a cursor. Original character.", {
                   "hair": (70, 72, 110), "hair_d": (46, 46, 78), "hair_l": (124, 130, 180),
                   "eye": (46, 190, 150), "eye_d": (20, 96, 92), "eye_l": (176, 255, 214),
                   "main": (92, 98, 124), "main_d": (68, 72, 96), "main_l": (132, 140, 168),
                   "accent": (108, 234, 190), "accent_d": (62, 184, 148), "pop": (108, 234, 190),
                   "leg": (60, 58, 86), "shoe": (250, 250, 255),
               }, "flat")
KAJI = Mascot("kaji", "カジ", "Kaji, a helmswoman who keeps things on course: lilac hair in one long side tail, a "
              "sailor dress and a ship's wheel in her hair. Original character.", {
                  "hair": (206, 190, 234), "hair_d": (158, 138, 200), "hair_l": (242, 234, 255),
                  "eye": (238, 112, 72), "eye_d": (150, 48, 48), "eye_l": (255, 204, 130),
                  "main": (250, 251, 255), "main_d": (214, 220, 238), "main_l": (255, 255, 255),
                  "accent": (48, 74, 138), "accent_d": (34, 52, 104), "pop": (240, 96, 76),
                  "leg": (255, 255, 255), "shoe": (48, 74, 138),
              }, "grin")
MASCOTS = (NOREN, CARET, KAJI)


# ── curves ───────────────────────────────────────────────────────────────

def spline(pts: list[Pt], closed=True, n=10) -> list[Pt]:
    """Catmull-Rom through every point."""
    out, count = [], len(pts)
    for i in range(count if closed else count - 1):
        if closed:
            a, b, c, d = (pts[(i + k) % count] for k in (-1, 0, 1, 2))
        else:
            a, b, c, d = pts[max(i - 1, 0)], pts[i], pts[i + 1], pts[min(i + 2, count - 1)]
        for s in range(n):
            t = s / n
            out.append(tuple(
                0.5 * (2 * b[k] + (c[k] - a[k]) * t + (2 * a[k] - 5 * b[k] + 4 * c[k] - d[k]) * t * t
                       + (3 * b[k] - a[k] - 3 * c[k] + d[k]) * t ** 3) for k in (0, 1)))
    if not closed:
        out.append(pts[-1])
    return out


def quad(a: Pt, c: Pt, b: Pt, n=10) -> list[Pt]:
    return [((1 - t) ** 2 * a[0] + 2 * t * (1 - t) * c[0] + t * t * b[0],
             (1 - t) ** 2 * a[1] + 2 * t * (1 - t) * c[1] + t * t * b[1]) for t in (i / n for i in range(n + 1))]


def oval(cx, cy, rx, ry, a0=0.0, a1=360.0, n=40) -> list[Pt]:
    return [(cx + rx * math.cos(math.radians(a0 + (a1 - a0) * i / n)),
             cy + ry * math.sin(math.radians(a0 + (a1 - a0) * i / n))) for i in range(n + 1)]


def lock(root: Pt, tip: Pt, width: float, bend: float) -> list[Pt]:
    """A strand of hair: wide at the root, pointed at the tip, curving sideways by `bend`."""
    mx, my = (root[0] + tip[0]) / 2 + bend, (root[1] + tip[1]) / 2
    return (quad((root[0] - width / 2, root[1]), (mx - width * 0.62, my), tip)
            + quad(tip, (mx + width * 0.62, my), (root[0] + width / 2, root[1])))


class Pen:
    """Draws in cell coordinates on a supersampled canvas."""

    def __init__(self, palette: dict) -> None:
        self.c = {**BASE, **palette}
        self.img = Image.new("RGBA", (CW * SS, CH * SS), (0, 0, 0, 0))
        self.d = ImageDraw.Draw(self.img)

    def col(self, name: str, a=255):
        return self.c[name] + (a,)

    def shape(self, pts: list[Pt], fill: str, shades=(), line: str | None = "line", w=1.8) -> None:
        """A filled shape. `shades` are (points, color) drawn only where they fall inside it."""
        sp = [(x * SS, y * SS) for x, y in pts]
        self.d.polygon(sp, fill=self.col(fill))
        if shades:
            x0, y0 = (max(0, int(min(p[k] for p in sp)) - 1) for k in (0, 1))
            x1 = min(self.img.width, int(max(p[0] for p in sp)) + 2)
            y1 = min(self.img.height, int(max(p[1] for p in sp)) + 2)
            if x1 > x0 and y1 > y0:
                mask = Image.new("L", (x1 - x0, y1 - y0), 0)
                ImageDraw.Draw(mask).polygon([(x - x0, y - y0) for x, y in sp], fill=255)
                layer = Image.new("RGBA", mask.size, (0, 0, 0, 0))
                ld = ImageDraw.Draw(layer)
                for shade, color in shades:
                    ld.polygon([(x * SS - x0, y * SS - y0) for x, y in shade], fill=self.col(color))
                layer.putalpha(ImageChops.multiply(layer.getchannel("A"), mask))
                self.img.alpha_composite(layer, (x0, y0))
        if line:
            self.stroke([*pts, pts[0]], line, w)

    def stroke(self, pts: list[Pt], color="line", w=1.8) -> None:
        sp = [(x * SS, y * SS) for x, y in pts]
        width = max(1, round(w * SS))
        self.d.line(sp, fill=self.col(color), width=width, joint="curve")
        r = width / 2
        for x, y in (sp[0], sp[-1]):
            self.d.ellipse([x - r, y - r, x + r, y + r], fill=self.col(color))

    def tube(self, pts: list[Pt], color: str, w: float, ow=1.8) -> None:
        self.stroke(pts, "line", w + 2 * ow)
        self.stroke(pts, color, w)

    def oval(self, cx, cy, rx, ry, fill, line: str | None = "line", w=1.8, shades=()) -> None:
        self.shape(oval(cx, cy, rx, ry), fill, shades, line, w)

    def soft(self, cx, cy, rx, ry, color, a, blur) -> None:
        layer = Image.new("RGBA", self.img.size, (*self.c[color], 0))
        ImageDraw.Draw(layer).ellipse([(cx - rx) * SS, (cy - ry) * SS, (cx + rx) * SS, (cy + ry) * SS],
                                      fill=self.col(color, a))
        self.img.alpha_composite(layer.filter(ImageFilter.GaussianBlur(blur * SS)))

    def paste(self, other: "Pen", angle=0.0, center: Pt = (CX, 118)) -> None:
        img = other.img
        if angle:
            img = img.rotate(angle, Image.BICUBIC, center=(center[0] * SS, center[1] * SS))
        self.img.alpha_composite(img)

    def finish(self) -> Image.Image:
        """Scale down and add a white sticker edge, so she reads on any wallpaper."""
        alpha = self.img.getchannel("A")
        edge = alpha.filter(ImageFilter.GaussianBlur(2.2 * SS)).point(lambda a: min(255, max(0, (a - 22) * 12)))
        base = Image.new("RGBA", self.img.size, (255, 255, 255, 0))
        base.putalpha(edge)
        base.alpha_composite(self.img)
        return base.resize((CW, CH), Image.LANCZOS)


# ── poses ────────────────────────────────────────────────────────────────

@dataclass(frozen=True)
class Pose:
    body: float = 0  # body height; the feet stay on the floor (+ = crouch)
    air: float = 0  # whole figure off the floor
    lean: float = 0  # body shift sideways
    tilt: float = 0  # head tilt in degrees (+ = counter-clockwise)
    head: Pt = (0, 0)
    eyes: str = "open"  # open blink closed happy wide sad focus dizzy
    look: Pt = (0, 0)
    mouth: str | None = None  # None = the character's own
    left: Pt = (-25, 33)  # hands, relative to the neck; left/right as the viewer sees them
    right: Pt = (25, 33)
    legs: str = "stand"  # stand run0..7 tuck sit
    props: tuple[str, ...] = ()
    phase: float = 0  # hair and cloth sway, in radians
    back: bool = False  # facing away
    beat: int = 0  # frame number, for props that change


REST_L, REST_R = (-25, 33), (25, 33)
Row = tuple[list[Pose], list[int]]


def rows_for(m: Mascot) -> list[Row]:
    calm, tau = m is CARET, math.tau
    rows: list[Row] = []
    # 0 idle: breathing and one blink
    rows.append(([Pose(body=b, eyes="blink" if i == 4 else "open", phase=i * tau / 6, beat=i)
                  for i, b in enumerate((0, 0.6, 1.4, 1.8, 1.2, 0.4))], [280, 110, 110, 140, 140, 320]))
    # 1, 2 running right and left
    for s in (1, -1):
        rows.append(([Pose(air=-(3 if k % 4 in (1, 2) else 0), lean=s * 4, tilt=-s * 5, look=(s * 2.5, 0),
                           left=(-20 + 9 * math.sin(k * tau / 8) * s, 24), right=(20 + 9 * math.sin(k * tau / 8) * s, 24),
                           legs=f"run{k}", props=("speed_l" if s > 0 else "speed_r",), mouth="smile" if calm else "open",
                           phase=k * tau / 8, beat=k) for k in range(8)], [120] * 7 + [220]))
    # 3 waving
    wave = [(36, -8), (42, -20), (34, -22), (42, -18)]
    rows.append(([Pose(right=wave[i], tilt=-5, eyes="happy" if i in (1, 2) and not calm else "open",
                       mouth="smile" if calm else "open", phase=i * 1.5, beat=i) for i in range(4)], [140, 140, 140, 280]))
    # 4 jumping for joy
    up = {"left": (-38, -22), "right": (38, -22)}
    rows.append(([
        Pose(body=7, eyes="closed", left=(-28, 26), right=(28, 26), phase=0),
        Pose(air=-9, legs="tuck", eyes="happy", mouth="open", **up, phase=2, beat=1),
        Pose(air=-15, legs="tuck", eyes="happy", mouth="open", **up, props=("sparkle",), phase=3, beat=2),
        Pose(air=-8, eyes="happy", mouth="open", **up, props=("sparkle",), phase=4, beat=3),
        Pose(body=5, eyes="happy", mouth="smile", left=(-28, 26), right=(28, 26), phase=5, beat=4),
    ], [140, 140, 140, 140, 280]))
    # 5 failed: a shock, then a cloud
    droop = {"left": (-17, 36), "right": (17, 36)}
    rows.append(([
        Pose(eyes="wide", mouth="o", left=(-30, 20), right=(30, 20), props=("exclaim",), beat=0),
        Pose(body=3, eyes="wide", mouth="o", left=(-27, 24), right=(27, 24), props=("sweat",), beat=1),
        *[Pose(body=7, tilt=4, head=(0, 3), eyes="dizzy" if i < 3 else "sad", mouth="wobble", **droop,
               props=("cloud",), phase=i, beat=i) for i in range(6)],
    ], [140] * 7 + [240]))
    # 6 waiting for an answer: the wooden sign
    rows.append(([Pose(air=-(1.5 if i % 2 else 0), tilt=4 if i < 3 else 1, look=(0, -1.5),
                       eyes="blink" if i == 5 else "open", mouth="small",
                       right=(40, 0 - (1.5 if i % 2 else 0)), props=("sign",), phase=i, beat=i)
                  for i in range(6)], [150] * 5 + [260]))
    # 7 working: a laptop
    rows.append(([Pose(body=1 if i % 2 else 0, eyes="focus", look=(0, 2.5), head=(0, 1.5), mouth="flat" if i % 3 else "small",
                       left=(-15, 31 + (2 if i % 2 else 0)), right=(15, 31 + (0 if i % 2 else 2)), props=("laptop",),
                       phase=i, beat=i) for i in range(6)], [120] * 5 + [220]))
    # 8 reading: a book
    rows.append(([Pose(eyes="blink" if i == 4 else "focus", look=((-3, 0, 3, -3, 0, 3)[i], 3), head=(0, 1.5), tilt=3, mouth="small",
                       left=(-17, 25), right=(17, 25), props=("book",), phase=i, beat=i) for i in range(6)], [150] * 5 + [280]))
    # 9, 10 looking in 16 directions, clockwise from straight up
    look = []
    for k in range(16):
        dx, dy = math.sin(k * tau / 16), -math.cos(k * tau / 16)
        look.append(Pose(head=(dx * 3, dy * 2), look=(dx * 4, dy * 3.4), tilt=-dx * 4, phase=1))
    rows += [(look[:8], [120] * 8), (look[8:], [120] * 8)]
    # 11 sleeping
    rows.append(([Pose(body=17, legs="sit", tilt=9, head=(-2, 3 + b), eyes="closed", mouth="sleep", left=(-9, 27), right=(9, 27),
                       props=("zzz",), phase=i * tau / 4, beat=i) for i, b in enumerate((0, 1, 2, 1))], [700, 500, 700, 500]))
    # 12 hammering
    swing = ((38, -6), (39, -12), (36, 10), (31, 24))
    rows.append(([Pose(body=(0, -1, 4, 8)[i], tilt=(3, 5, -3, -5)[i], eyes="open" if i < 2 else "focus", look=(3, 2),
                       mouth="o" if i < 2 else "flat", left=(-22, 26), right=swing[i], props=("hammer",), phase=i, beat=i)
                  for i in range(4)], [140, 180, 80, 200]))
    # 13 looking something up, far away
    rows.append(([Pose(tilt=(-3, -1, 1, -1)[i], lean=(0, 1, 2, 1)[i], eyes="scope", mouth="o" if i == 2 else "small",
                       left=(-20, 30), right=(28, -8), props=("scope",), phase=i, beat=i) for i in range(4)], [300, 200, 400, 200]))
    # 14 sulking: turns her back
    rows.append(([Pose(body=b, tilt=-3, left=(-16, 24), right=(16, 24), back=True, props=("huff",), phase=i * tau / 4, beat=i)
                  for i, b in enumerate((0, 0.8, 1.6, 0.8))], [500, 300, 500, 300]))
    # 15 thinking
    rows.append(([Pose(tilt=6, look=(3, -3), eyes="blink" if i == 3 else "open", mouth="small", left=(-4, 25), right=(13, 11),
                       props=("bulb",), phase=i * tau / 4, beat=i) for i in range(4)], [360, 260, 360, 200]))
    # 16 level up
    rows.append(([Pose(air=a, legs="tuck" if a < -5 else "stand", body=4 if a == 0 else 0, eyes="happy", mouth="open", **up,
                       props=("crown", "sparkle"), phase=i * tau / 6, beat=i)
                  for i, a in enumerate((0, -8, -13, -14, -9, 0))], [140] * 5 + [220]))
    return rows


# Rows the app should use instead of the standard mapping, by pose name.
OWN_ROWS = {"reading": 8, "typing": 7, "tugging": 6, "happy": 4, "sick": 5, "sleeping": 11, "hammering": 12,
            "peeking": 13, "sulking": 14, "thinking": 15, "levelup": 16}


# ── body ─────────────────────────────────────────────────────────────────

def elbow(a: Pt, b: Pt, side: int, l1=15.0, l2=16.0) -> Pt:
    """Where the elbow goes so the arm reaches from shoulder to hand, bending outwards and down."""
    dx, dy = b[0] - a[0], b[1] - a[1]
    d = max(1.0, math.hypot(dx, dy))
    if d >= l1 + l2:
        return (a[0] + dx * l1 / (l1 + l2), a[1] + dy * l1 / (l1 + l2))
    k = (l1 * l1 - l2 * l2 + d * d) / (2 * d)
    h = math.sqrt(max(0.0, l1 * l1 - k * k))
    mid = (a[0] + dx * k / d, a[1] + dy * k / d)
    options = [(mid[0] + s * dy * h / d, mid[1] - s * dx * h / d) for s in (1, -1)]
    return max(options, key=lambda p: side * p[0] + 0.35 * p[1])


def draw_legs(pen: Pen, m: Mascot, cx: float, hip: float, floor: float, pose: Pose) -> None:
    if pose.legs == "sit":
        for s in (-1, 1):
            pen.tube([(cx + s * 9, floor - 10), (cx + s * 15, floor - 5)], "leg", 8)
            pen.oval(cx + s * 17, floor - 5, 7, 7.5, "shoe")
            pen.oval(cx + s * 17, floor - 4, 3.6, 4, "white_d" if m is CARET else "line", None)
        return
    run = pose.legs.startswith("run")
    k = int(pose.legs[-1]) if run else 0
    for s in (-1, 1):
        x, foot, dx = cx + s * 8.5, floor - 6, 0.0
        if run:
            a = k * math.tau / 8 + (0 if s < 0 else math.pi)
            dx, foot = 11 * math.sin(a), foot - max(0, 7 * math.cos(a))
        elif pose.legs == "tuck":
            foot, dx = foot - 5, s * 2
        pen.tube([(x, hip), (x + dx, foot)], "leg", 8)
        if m is NOREN:  # white socks over bare legs, strapped sandals
            pen.stroke([(x, hip), (x + dx * 0.5, (hip + foot) / 2 - 1)], "skin", 8)
        if m is CARET:
            pen.stroke([(x + dx - 3, foot - 4), (x + dx + 3, foot - 4)], "accent", 2.4)
        face = (1 if pose.lean > 0 else -1) * 2 if run else s * 1.5
        shoe = spline([(x + dx - 6 + face, foot + 5), (x + dx - 6, foot - 1), (x + dx, foot - 3), (x + dx + 6, foot - 1),
                       (x + dx + 6 + face, foot + 5)])
        pen.shape(shoe, "shoe", [([(x - 20, foot + 3.4), (x + 30, foot + 3.4), (x + 30, foot + 9), (x - 20, foot + 9)],
                                  "white_d" if m is not CARET else "accent")])


def draw_body(pen: Pen, m: Mascot, cx: float, top: float, pose: Pose) -> None:
    sw = math.sin(pose.phase) * 1.6
    waist, hem = top + 25, top + 51
    if pose.legs == "sit":
        hem -= 3
    if m is CARET:
        # oversized hoodie, hem at the thighs, with a strip of shorts
        pen.shape([(cx - 15, hem - 8), (cx + 15, hem - 8), (cx + 17, hem + 1), (cx + 1, hem + 1), (cx, hem - 3), (cx - 1, hem + 1),
                   (cx - 17, hem + 1)], "accent_d")
        coat = spline([(cx - 13, top), (cx - 19, top + 14), (cx - 24 - sw * .4, hem - 12), (cx - 21, hem - 5), (cx, hem - 4),
                       (cx + 21, hem - 5), (cx + 24 - sw * .4, hem - 12), (cx + 19, top + 14), (cx + 13, top)])
        pen.shape(coat, "main", [(spline([(cx + 10, top), (cx + 14, top + 24), (cx + 9, hem), (cx + 34, hem), (cx + 34, top)]), "main_d"),
                                 ([(cx - 30, hem - 9), (cx + 30, hem - 9), (cx + 30, hem), (cx - 30, hem)], "main_d")])
        if not pose.back:
            pen.shape([(cx - 13, hem - 20), (cx + 13, hem - 20), (cx + 17, hem - 10), (cx - 17, hem - 10)], "main_l", line="main_d", w=1.2)
            # the caret on the chest
            pen.stroke([(cx - 6, top + 21), (cx, top + 14), (cx + 6, top + 21)], "accent", 3)
            for s in (-1, 1):  # hood strings
                pen.stroke([(cx + s * 6, top + 4), (cx + s * 7 + sw * .5, top + 13)], "white", 1.6)
        hood = spline([(cx - 20, top + 1), (cx - 12, top + 8), (cx, top + 10), (cx + 12, top + 8), (cx + 20, top + 1), (cx, top - 6)])
        pen.shape(hood, "main_l")
        return
    if m is NOREN:
        skirt = [(cx - 12, waist - 2), (cx + 12, waist - 2), *quad((cx + 12, waist), (cx + 24, waist + 8), (cx + 29 + sw, hem)),
                 *quad((cx + 29 + sw, hem), (cx, hem + 6), (cx - 29 + sw, hem)), *quad((cx - 29 + sw, hem), (cx - 24, waist + 8), (cx - 12, waist))]
        folds = [([(cx + i * 6, waist), (cx + i * 13 + 4 + sw, hem + 6), (cx + i * 13 - 1 + sw, hem + 6)], "main_d") for i in (-2, -1, 1, 2)]
        stripe = quad((cx - 31 + sw, hem - 5), (cx, hem + 1), (cx + 31 + sw, hem - 5))
        folds.append((stripe + [(x, y + 2.2) for x, y in reversed(stripe)], "accent"))
        pen.shape(skirt, "main", folds)
        pen.shape(spline([(cx - 12, top), (cx - 16, top + 10), (cx - 13, waist), (cx, waist + 2), (cx + 13, waist), (cx + 16, top + 10),
                          (cx + 12, top)]), "main")
        if pose.back:
            pen.shape([(cx - 14, waist - 6), (cx + 14, waist - 6), (cx + 14, waist + 1), (cx - 14, waist + 1)], "accent")
            bow(pen, cx, waist - 2, 13, "accent", "accent_d", sw)
            return
        # crossed kimono collar
        pen.stroke([(cx + 9, top - 1), (cx - 3, top + 13)], "line", 6.4)
        pen.stroke([(cx + 9, top - 1), (cx - 3, top + 13)], "white", 3.4)
        pen.stroke([(cx - 9, top - 1), (cx + 4, top + 14)], "line", 6.4)
        pen.stroke([(cx - 9, top - 1), (cx + 4, top + 14)], "white", 3.4)
        # apron: bib, band, and a frilled skirt with a prompt stitched on
        pen.shape([(cx - 10, top + 12), (cx + 10, top + 12), (cx + 12, waist), (cx - 12, waist)], "accent", w=1.6)
        apron = [(cx - 13, waist)]
        n = 6
        edge = [(cx - 19 + 38 * i / n + sw * .8, hem - 8 + 5 * math.sin(math.pi * i / n)) for i in range(n + 1)]
        for a, b in zip(edge, edge[1:]):
            apron += quad(a, ((a[0] + b[0]) / 2, a[1] / 2 + b[1] / 2 + 6), b, 6)
        pen.shape([*apron, (cx + 13, waist)], "accent", [([(cx + 9, waist), (cx + 30, waist), (cx + 30, hem + 4), (cx + 13, hem + 4)], "accent_d")], w=1.6)
        y = waist + 9
        pen.stroke([(cx - 7, y), (cx - 2, y + 4), (cx - 7, y + 8)], "pop", 2.4)
        pen.stroke([(cx + 1.5, y + 8.5), (cx + 7.5, y + 8.5)], "pop", 2.4)
        pen.shape([(cx - 14, waist - 3), (cx + 14, waist - 3), (cx + 14, waist + 3), (cx - 14, waist + 3)], "pop", w=1.6)
        return
    # Kaji: white sailor dress, navy collar, red scarf
    skirt = [(cx - 12, waist), (cx + 12, waist), *quad((cx + 12, waist), (cx + 22, waist + 8), (cx + 30 + sw, hem - 2)),
             *quad((cx + 30 + sw, hem - 2), (cx, hem + 4), (cx - 30 + sw, hem - 2)), *quad((cx - 30 + sw, hem - 2), (cx - 22, waist + 8), (cx - 12, waist))]
    pleats = [([(cx + i * 5, waist), (cx + i * 12 + 4 + sw, hem + 4), (cx + i * 12 - 1 + sw, hem + 4)], "main_d") for i in (-2, -1, 0, 1, 2)]
    band = quad((cx - 32 + sw, hem - 9), (cx, hem - 3), (cx + 32 + sw, hem - 9))
    pleats.append((band + [(x, y + 3.4) for x, y in reversed(band)], "accent"))
    pen.shape(skirt, "main", pleats)
    pen.shape(spline([(cx - 12, top), (cx - 15, top + 10), (cx - 12, waist), (cx, waist + 2), (cx + 12, waist), (cx + 15, top + 10), (cx + 12, top)]),
              "main", [([(cx + 7, top), (cx + 9, waist + 3), (cx + 30, waist + 3), (cx + 30, top)], "main_d")])
    pen.shape([(cx - 13, waist - 2), (cx + 13, waist - 2), (cx + 13, waist + 3), (cx - 13, waist + 3)], "accent", w=1.6)
    if pose.back:
        pen.shape([(cx - 15, top - 1), (cx + 15, top - 1), (cx + 16, top + 15), (cx - 16, top + 15)], "accent")
        pen.stroke([(cx - 13, top + 12), (cx + 13, top + 12)], "white", 1.4)
        return
    pen.shape([(cx - 16, top - 1), (cx + 16, top - 1), (cx + 17, top + 7), (cx, top + 15), (cx - 17, top + 7)], "accent")
    pen.shape([(cx - 7, top - 2), (cx + 7, top - 2), (cx, top + 10)], "skin", line=None)
    pen.stroke([(cx - 14, top + 6), (cx, top + 12.5), (cx + 14, top + 6)], "white", 1.3)
    bow(pen, cx, top + 14, 9, "pop", "mouth", sw)


def bow(pen: Pen, x, y, r, color, dark, sw=0.0) -> None:
    for s in (-1, 1):
        pen.shape([(x, y), *quad((x, y), (x + s * r * .5, y + r * 1.3), (x + s * r * .75 + sw, y + r * 1.5)), (x + s * r * .2, y + r * .7)], color, w=1.5)
        pen.shape(spline([(x, y), (x + s * r, y - r * .6), (x + s * r * 1.12, y + r * .1), (x + s * r * .9, y + r * .55)]), color,
                  [(spline([(x, y), (x + s * r * .7, y), (x + s * r * .8, y + r * .8), (x, y + r * .5)]), dark)], w=1.5)
    pen.oval(x, y, r * .28, r * .32, color, w=1.5)


def draw_arm(pen: Pen, m: Mascot, cx: float, top: float, hand: Pt, side: int, pose: Pose) -> None:
    a = (cx + side * 13, top + 5)
    b = (cx + hand[0], top + hand[1])
    e = elbow(a, b, side)
    path = quad(a, (2 * e[0] - (a[0] + b[0]) / 2, 2 * e[1] - (a[1] + b[1]) / 2), b, 12)
    d = math.hypot(b[0] - e[0], b[1] - e[1]) or 1
    ux, uy = (b[0] - e[0]) / d, (b[1] - e[1]) / d
    if m is NOREN:
        pen.tube([e, b], "skin", 6)
        # wide kimono sleeve: hangs down from the forearm
        cuff = (e[0] + (b[0] - e[0]) * .62, e[1] + (b[1] - e[1]) * .62)
        drop = 11 + math.sin(pose.phase) * 1.2
        nx, ny = -uy, ux
        if ny < 0 or (abs(ny) < .2 and nx * side < 0):
            nx, ny = -nx, -ny
        lower = (cuff[0] + nx * drop * .8, cuff[1] + ny * drop * .8 + 3)
        sleeve = spline([(a[0] - side * 3, a[1] - 5), (e[0] + side * 3 - nx * 3, e[1] - 4 * abs(ux) - 1), (cuff[0] - nx * 5, cuff[1] - ny * 5),
                         lower, (e[0] + nx * 8, e[1] + ny * 6 + 3), (a[0] - side * 3, a[1] + 7)], n=8)
        pen.shape(sleeve, "main", [(oval(lower[0], lower[1], 6, 5), "main_l")])
        pen.stroke([(cuff[0] - nx * 4, cuff[1] - ny * 4), lower], "accent", 2)
    elif m is CARET:
        end = (b[0] - ux * 3, b[1] - uy * 3)
        pen.tube([*path[:-2], end], "main", 11.5)
        pen.stroke([(b[0] - ux * 4 - uy * 5, b[1] - uy * 4 + ux * 5), (b[0] - ux * 4 + uy * 5, b[1] - uy * 4 - ux * 5)], "accent", 2.4)
    else:
        pen.tube(path, "skin", 6)
        pen.tube(path[:6], "main", 10.5)
        x, y = path[6]
        pen.stroke([(x - uy * 5, y + ux * 5), (x + uy * 5, y - ux * 5)], "accent", 2.6)
    pen.oval(b[0], b[1], 4.8, 4.8, "skin", w=1.7)


# ── head ─────────────────────────────────────────────────────────────────

FACE = [(-41, -8), (-42, 9), (-34, 25), (-18, 35), (0, 38.5), (18, 35), (34, 25), (42, 9), (41, -8), (28, -34), (0, -42), (-28, -34)]


def at(x, y, pts):
    return [(x + a, y + b) for a, b in pts]


def draw_eye(pen: Pen, x: float, y: float, s: int, pose: Pose) -> None:
    kind = pose.eyes
    if kind == "scope":
        kind = "open" if s < 0 else "closed"
    if kind == "blink":
        return pen.stroke(quad((x - 9, y + 3), (x, y + 7), (x + 9, y + 3)), "line", 2.6)
    if kind == "closed":
        pen.stroke(quad((x - 9, y + 2), (x, y + 10), (x + 9, y + 2)), "line", 2.6)
        return pen.stroke([(x + s * 8.6, y + 3), (x + s * 12, y + 2)], "line", 1.8)
    if kind == "happy":
        return pen.stroke(quad((x - 9, y + 7), (x, y - 8), (x + 9, y + 7)), "line", 3)
    if kind == "dizzy":
        r = [(x + i * .24 * math.cos(i * .5 * s + pose.beat), y + 2 + i * .24 * math.sin(i * .5 * s + pose.beat)) for i in range(38)]
        return pen.stroke(r, "line", 2)
    squash = {"focus": .78, "sad": .88}.get(kind, 1.0)
    ry = 13 * squash
    lx, ly = pose.look
    white = oval(x, y + 1, 10.2, ry)
    yy = y + 1.5 + ly * .8
    small = .78 if kind == "wide" else 1
    ix = x + lx * .8
    shades = [
        (oval(ix, yy, 8.7 * small, (ry - .5) * small), "eye_d"),
        (oval(ix, yy + 2.6, 7.6 * small, (ry - 3.4) * small), "eye"),
        (oval(ix, yy + ry * .55, 5.4 * small, ry * .34 * small), "eye_l"),
        (oval(ix, yy + .5, 3.3 * small, 4.8 * small), "line"),
        (oval(ix - 3.2, yy - ry * .4, 3.5, 3.9), "white"),
        (oval(ix + 3.6, yy + ry * .42, 1.7, 1.8), "white"),
    ]
    if kind != "wide":  # shadow of the lid
        shades.insert(0, ([(x - 12, y - 16), (x + 12, y - 16), (x + 12, y - ry + 5), (x - 12, y - ry + 5)], "white_d"))
    pen.shape(white, "white", shades, line=None)
    # upper lashes: a thick crescent with a wing on the outside
    outer, inner = oval(x, y + 1, 11.6, ry + 1.8, 192, 348), oval(x, y + 2.6, 10.4, ry - 1, 348, 192)
    pen.shape(outer + inner, "line", line="line", w=.5)
    pen.shape([(x + s * 9.5, y - 5), (x + s * 14.5, y - 6.5), (x + s * 11, y + .5)], "line", line="line", w=.4)
    pen.stroke(oval(x, y + 1, 9.5, ry, 55, 125, 10), "line", 1)


def draw_brow(pen: Pen, x, y, s, pose: Pose) -> None:
    inner, outer = {"sad": (-4, 1.5), "dizzy": (-4, 1.5), "focus": (2, -1), "wide": (-4, -3), "happy": (-3, -2)}.get(pose.eyes, (0, 0))
    pen.stroke(quad((x - s * 6, y - 18 + inner), (x + s, y - 20.5 + (inner + outer) / 2), (x + s * 7, y - 17.5 + outer)), "hair_d", 1.8)


def draw_mouth(pen: Pen, kind: str, x: float, y: float) -> None:
    if kind == "smile":
        pen.stroke(quad((x - 5, y - 1), (x, y + 4), (x + 5, y - 1)), "mouth", 2)
    elif kind in ("grin", "open"):
        w, h = (6, 7) if kind == "grin" else (8, 12)
        pen.shape([(x - w, y - 2), *quad((x - w, y - 2), (x, y - .5), (x + w, y - 2)), *quad((x + w, y - 2), (x + w * .8, y + h), (x, y + h * .78)),
                   *quad((x, y + h * .78), (x - w * .8, y + h), (x - w, y - 2))], "mouth", [(oval(x, y + h * .75, w * .62, h * .34), "tongue")], w=1.5)
    elif kind == "flat":
        pen.stroke([(x - 3.6, y), (x + 3.6, y)], "mouth", 2)
    elif kind == "small":
        pen.stroke(quad((x - 3, y - .4), (x, y + 2.4), (x + 3, y - .4)), "mouth", 2)
    elif kind in ("o", "sleep"):
        pen.oval(x, y + 1, 2.8, 3.6 if kind == "o" else 2.4, "mouth", "mouth", 1)
    elif kind == "wobble":
        pen.stroke(spline([(x - 7, y + 1), (x - 3.5, y - 1.5), (x, y + 1), (x + 3.5, y - 1.5), (x + 7, y + 1)], closed=False, n=5), "mouth", 2)


def fringe(pen: Pen, x: float, y: float, lower: list[Pt], ring=True) -> None:
    """Skull cap plus bangs. `lower` alternates valley, tip, valley… from the right temple to the left one."""
    first, last = lower[0], lower[-1]
    crown = spline([last, (-43, -26), (-28, -45), (0, -52), (28, -45), (43, -26), first], closed=False)
    edge: list[Pt] = []
    for i in range(0, len(lower) - 2, 2):
        v, t, v2 = lower[i:i + 3]
        edge += quad(v, (v[0], v[1] * .45 + t[1] * .55), t) + quad(t, (v2[0], v2[1] * .45 + t[1] * .55), v2)
    shades = []
    for i in range(2, len(lower) - 2, 2):  # a fold running up from each valley
        vx, vy = lower[i]
        shades.append((at(x, y, [(vx - 1.3, vy + 1), (vx * .72, vy - 20), (vx + 1.3, vy + 1)]), "hair_d"))
    if ring:  # the shine: a broken band across the crown
        for a0, a1 in ((204, 222), (227, 262), (268, 300), (305, 322)):
            o, n = oval(0, 2, 37, 40, a0, a1, 12), oval(0, 5, 35.5, 36.5, a1, a0, 12)
            mid = [(p[0], p[1]) for p in n]
            shades.append((at(x, y, o + [(px, py + 1.6 * math.sin(math.pi * i / 12)) for i, (px, py) in enumerate(mid)]), "hair_l"))
    pen.shape(at(x, y, crown + edge), "hair", shades)


def back_hair(pen: Pen, m: Mascot, x: float, y: float, sway: float, floor: float) -> None:
    """The hair behind the body: Kaji's side tail."""
    if m is KAJI:
        for s in (-1,):
            o = [(x + s * 36, y + 8), (x + s * 62, y + 18), (x + s * 66 + sway, y + 58), (x + s * 58 + sway * 2, y + 88), (x + s * 62 + sway * 2.6, y + 104)]
            i = [(x + s * 48 + sway * 2, y + 98), (x + s * 43 + sway, y + 74), (x + s * 42, y + 44), (x + s * 32, y + 24)]
            squeeze = min(1.0, (floor - 4 - y) / 104)  # when she sits it curls up instead of going through the floor
            o, i = ([(px, y + (py - y) * squeeze) for px, py in pts] for pts in (o, i))
            pen.shape(spline(o, closed=False) + spline(i, closed=False), "hair",
                      [(lock((x + s * 46, y + 20), (x + s * 54 + sway * 2, y + 98 * squeeze), 9, s * 2), "hair_d"),
                       (lock((x + s * 57, y + 28), (x + s * 59 + sway, y + 70), 4, s * 2), "hair_l")])


def skull(pen: Pen, m: Mascot, x: float, y: float, sway: float, back: bool) -> None:
    """The hair right behind the face (all of it when she looks away)."""
    if m is CARET:
        under = spline([(x - 44, y - 10), (x - 50 + sway, y + 22), (x - 45 + sway, y + 43), (x - 22, y + 38), (x, y + 41), (x + 22, y + 38),
                        (x + 45 + sway, y + 43), (x + 50 + sway, y + 22), (x + 44, y - 10)])
        pen.shape(under, "accent_d" if not back else "hair", [(oval(x, y + 48, 60, 9), "accent")] if back else ())
    shape = [(-46, 0), (-44, 20), (-30, 34), (0, 38), (30, 34), (44, 20), (46, 0), (42, -28), (24, -47), (0, -52), (-24, -47), (-42, -28)]
    shades = []
    if back:
        shades = [(lock((x + i * 15, y - 22), (x + i * 21, y + 30), 6, i * 2), "hair_d") for i in (-2, -1, 0, 1, 2)]
        o = oval(0, 2, 37, 40, 215, 325, 20)
        shades.append((at(x, y, o + [(a, b + 4.5) for a, b in reversed(o)]), "hair_l"))
    pen.shape(at(x, y, spline(shape)), "hair" if back else "hair_d", shades)


def side_locks(pen: Pen, m: Mascot, x: float, y: float, sway: float) -> None:
    for s in (-1, 1):
        if m is NOREN:
            pen.shape(lock((x + s * 41, y - 16), (x + s * 39 + sway, y + 42), 13, s * 5), "hair",
                      [(lock((x + s * 44, y - 10), (x + s * 40 + sway, y + 42), 4, s * 5), "hair_d")])
        elif m is CARET:
            pts = [(x + s * 32, y - 24), (x + s * 46, y - 18), (x + s * 50 + sway, y + 18), (x + s * 47 + sway, y + 41), (x + s * 34 + sway, y + 36), (x + s * 37, y + 10)]
            pen.shape(spline(pts), "hair", [(oval(x + s * 41 + sway, y + 42, 12, 8), "accent"),
                                            (lock((x + s * 43, y - 8), (x + s * 43 + sway, y + 32), 3.5, s * 2), "hair_l")])
        else:
            pen.shape(lock((x + s * 40, y - 18), (x + s * 42 + sway, y + 34), 11, s * 4), "hair")


def headwear(pen: Pen, m: Mascot, x: float, y: float, pose: Pose, sway: float) -> None:
    if m is NOREN:
        # frilled band between the buns
        band = quad((x - 33, y - 39), (x, y - 62), (x + 33, y - 39), 9)
        for a, b in zip(band, band[1:]):
            pen.oval((a[0] + b[0]) / 2, (a[1] + b[1]) / 2 - 3.4, 4.8, 4.4, "accent", w=1.5)
        pen.stroke(band, "line", 6.4)
        pen.stroke(band, "main", 3.4)
        if not pose.back:  # hairpin: a little wooden shop sign on a cord
            px, py = x + 30, y - 24
            pen.stroke([(px - 1, py - 5), (px + sway * .5, py + 2)], "pop", 1.6)
            tag = [(px - 5 + sway * .5, py + 1), (px + 5 + sway * .5, py + 1), (px + 5 + sway, py + 14), (px - 5 + sway, py + 14)]
            pen.shape(tag, "wood", w=1.5)
            pen.stroke([(px - 2 + sway * .7, py + 5), (px + 2 + sway * .7, py + 5)], "line", 1.3)
            pen.stroke([(px + sway * .8, py + 5), (px + sway * .8, py + 10.5)], "line", 1.3)
    elif m is CARET:
        pen.stroke(oval(x, y - 2, 47, 50, 190, 350), "line", 8)
        pen.stroke(oval(x, y - 2, 47, 50, 190, 350), "main", 4.6)
        for s in (-1, 1):  # ^ ^
            ear = [(x + s * 39, y - 36), (x + s * 34, y - 63), (x + s * 14, y - 50)]
            pen.stroke(ear, "line", 9)
            pen.stroke(ear, "accent", 5.2)
            pen.oval(x + s * 47, y + 2, 7.5, 13, "main", shades=[(oval(x + s * 50, y + 2, 5, 10), "main_d")])
            pen.stroke([(x + s * 47.5, y - 4), (x + s * 47.5, y + 8)], "accent", 2.6)
        if not pose.back:  # the blinking cursor
            lit = pose.beat % 4 < 2
            pen.shape([(x - 32, y - 27), (x - 24, y - 30), (x - 19, y - 15), (x - 27, y - 12)], "accent" if lit else "main_d", w=1.5)
    else:
        # sailor hat, worn a little to one side
        brim = at(x + 7, y - 42, [(-31, 3), (-27, -6), (0, -11), (27, -4), (31, 8), (4, 2)])
        puff = at(x + 9, y - 52, [(-27, 4), (-27, -9), (0, -14), (27, -5), (26, 9), (0, 3)])
        pen.shape(spline(puff), "main", [(oval(x + 30, y - 46, 14, 13), "main_d")])
        pen.shape(spline(brim), "accent")
        pen.stroke(spline(at(x + 7, y - 44, [(-26, 0), (0, -5), (26, 3)]), closed=False), "white", 1.5)
        pen.oval(x - 41, y + 12, 5.5, 5.5, "pop", w=1.6)
        if not pose.back:  # ship's wheel
            wx, wy = x - 31, y - 23
            turn = pose.phase * .12
            for k in range(4):
                a = turn + k * math.pi / 4
                v = (math.cos(a) * 9.5, math.sin(a) * 9.5)
                pen.stroke([(wx - v[0], wy - v[1]), (wx + v[0], wy + v[1])], "line", 4)
            pen.stroke(oval(wx, wy, 6, 6), "line", 5)
            for k in range(4):
                a = turn + k * math.pi / 4
                v = (math.cos(a) * 9.3, math.sin(a) * 9.3)
                pen.stroke([(wx - v[0], wy - v[1]), (wx + v[0], wy + v[1])], "gold", 1.7)
            pen.stroke(oval(wx, wy, 6, 6), "gold", 2.4)
            pen.oval(wx, wy, 2, 2, "pop", w=1)


BANGS = {
    "noren": [(44, -4), (37, 8), (30, -10), (21, 2), (12, -14), (2, -1), (-7, -14), (-18, 3), (-29, -10), (-37, 8), (-44, -4)],
    "caret": [(44, -2), (36, 4), (27, -6), (18, 2), (9, -8), (-1, 1), (-10, -8), (-20, 3), (-28, -6), (-37, 5), (-44, -2)],
    "kaji": [(44, -4), (38, 10), (31, -10), (24, -3), (14, -20), (-2, 5), (-14, -14), (-25, 5), (-31, -8), (-38, 9), (-44, -4)],
}


def draw_head(m: Mascot, x: float, y: float, pose: Pose) -> Pen:
    pen = Pen(m.palette)
    sway = math.sin(pose.phase) * 1.8
    if m is NOREN:  # buns, with a ribbon at the base
        for s in (-1, 1):
            bx, by = x + s * 38, y - 42
            pen.oval(bx, by, 16, 15, "hair", shades=[(oval(bx + 3, by + 9, 15, 11), "hair_d"), (oval(bx - 5, by - 7, 5, 3), "hair_l")])
            pen.stroke(oval(bx, by + 1, 8, 7, 200, 420, 16), "hair_d", 1.8)
            bow(pen, x + s * 33, y - 30, 7.5, "pop", "mouth", sway * .5)
    skull(pen, m, x, y, sway, pose.back)
    if pose.back:
        side_locks(pen, m, x, y, sway) if m is CARET else None
        headwear(pen, m, x, y, pose, sway)
        return pen
    fx, fy = x + pose.look[0] * .45, y + pose.look[1] * .35  # features slide a little as she looks around
    hairline = [(-50, -50), (50, -50), *at(0, 7, BANGS[m.id])]
    pen.shape(at(x, y, spline(FACE)), "skin", [(at(x, y, hairline), "skin_d")])
    for s in (-1, 1):
        pen.soft(fx + s * 27, fy + 19, 8, 4.5, "blush", 150 if pose.eyes != "happy" else 210, 2.2)
        draw_eye(pen, fx + s * 18.5, fy + 7, s, pose)
    draw_mouth(pen, pose.mouth or m.mouth, fx, fy + 25)
    side_locks(pen, m, x, y, sway)
    fringe(pen, x, y, BANGS[m.id])
    for s in (-1, 1):
        draw_brow(pen, fx + s * 18.5, fy + 7, s, pose)
    headwear(pen, m, x, y, pose, sway)
    return pen


# ── props ────────────────────────────────────────────────────────────────

def star(x, y, r, inner=.3) -> list[Pt]:
    return [(x + (r if i % 2 == 0 else r * inner) * math.sin(i * math.pi / 4), y - (r if i % 2 == 0 else r * inner) * math.cos(i * math.pi / 4))
            for i in range(8)]


def prop_behind(pen: Pen, name: str, cx, top, hx, hy, pose: Pose) -> None:
    k = pose.beat
    if name == "sign":
        x, y = cx + pose.right[0], top + pose.right[1]
        pen.tube([(x - 3, y + 14), (x + 8, y - 24)], "wood_d", 3.4)
    elif name in ("speed_l", "speed_r"):
        s = -1 if name == "speed_l" else 1
        for i, dy in enumerate((6, 22, 38)):
            x = cx + s * (48 + (k + i) % 3 * 5)
            pen.stroke([(x, top + dy), (x + s * 13, top + dy)], "metal", 2.4)


def prop_front(pen: Pen, m: Mascot, name: str, cx, top, hx, hy, pose: Pose) -> None:
    """Props she holds: drawn before the hands."""
    k = pose.beat
    if name == "book":
        y = top + 17
        for s in (-1, 1):
            pen.shape([(cx, y + 4), (cx + s * 22, y - 1), (cx + s * 22, y + 19), (cx, y + 23)], "pop" if m is not CARET else "accent_d")
            pen.stroke([(cx + s * 7, y + 9), (cx + s * 16, y + 7)], "white", 1.8)
        pen.stroke([(cx, y + 4), (cx, y + 23)], "line", 2.2)
        if k % 6 in (2, 3):  # a page on its way over
            pen.shape([(cx, y + 3), *quad((cx, y + 3), (cx + (6 if k % 2 else -4), y - 12), (cx + (-12 if k % 2 else 10), y - 7)), (cx, y + 7)], "paper", w=1.4)
    elif name == "laptop":
        y = top + 16
        pen.shape([(cx - 21, y), (cx + 21, y), (cx + 23, y + 22), (cx - 23, y + 22)], "metal", [([(cx + 12, y), (cx + 30, y), (cx + 30, y + 30), (cx + 16, y + 30)], "metal_d")])
        pen.stroke([(cx - 5, y + 7), (cx, y + 11), (cx - 5, y + 15)], "white", 2.2)
        if k % 2 == 0:
            pen.stroke([(cx + 3, y + 15), (cx + 8, y + 15)], "white", 2.2)
        pen.shape([(cx - 27, y + 22), (cx + 27, y + 22), (cx + 25, y + 26), (cx - 25, y + 26)], "metal_d", w=1.6)


def prop_top(pen: Pen, m: Mascot, name: str, cx, top, floor, hx, hy, pose: Pose) -> None:
    k = pose.beat
    if name == "sign":
        x, y = cx + pose.right[0] + 10, top + pose.right[1] - 38
        r = -.06
        board = [(x + a * math.cos(r) - b * math.sin(r), y + a * math.sin(r) + b * math.cos(r)) for a, b in ((-18, -15), (18, -15), (18, 15), (-18, 15))]
        pen.shape(board, "wood", [(([(x - 20, y + 9), (x + 20, y + 7), (x + 20, y + 20), (x - 20, y + 20)]), "wood_d")], w=2)
        pen.stroke(oval(x, y - 4, 4.8, 4.8, 190, 420, 18), "line", 3)
        pen.stroke([(x + .4, y + 1), (x, y + 4)], "line", 3)
        pen.oval(x, y + 9, 1.3, 1.3, "line", "line", 1)
    elif name == "hammer":
        x, y = cx + pose.right[0], top + pose.right[1]
        a = math.radians((24, 10, 70, 108)[k])
        ux, uy = math.sin(a), -math.cos(a)
        hx2, hy2 = x + ux * 24, y + uy * 24
        pen.tube([(x - ux * 6, y - uy * 6), (hx2, hy2)], "wood_d", 3.2)
        px, py = -uy, ux
        pen.shape([(hx2 + px * s * 12 + ux * t * 8, hy2 + py * s * 12 + uy * t * 8) for s, t in ((-1, -1), (1, -1), (1, 1), (-1, 1))], "wood",
                  [([(hx2 + px * s * 12 + ux * t * 8, hy2 + py * s * 12 + uy * t * 8) for s, t in ((.45, -1), (1, -1), (1, 1), (.45, 1))], "wood_d")])
        pen.oval(x, y, 4.8, 4.8, "skin", w=1.7)
        # anvil
        ax = cx + 58
        pen.shape([(ax - 14, floor - 22), (ax + 15, floor - 22), (ax + 8, floor - 13), (ax + 6, floor - 5), (ax + 11, floor), (ax - 11, floor), (ax - 6, floor - 5),
                   (ax - 7, floor - 13)], "metal_d")
        if k == 3:
            for dx, dy, r in ((-16, -30, 7), (17, -32, 6), (2, -42, 5)):
                pen.shape(star(ax + dx, floor + dy, r), "gold", w=1.3)
    elif name == "scope":
        x, y = hx - 18.5, hy + 8
        ex, ey = x - 40, y - 9 + (0, 1, 2, 1)[k]
        pen.tube([(x - 2, y), (x - 20, y - 4)], "gold", 9)
        pen.tube([(x - 18, y - 4), (ex, ey)], "metal_d", 13)
        pen.oval(ex - 1, ey, 4.4, 7.6, "glass", w=1.8)
        pen.stroke([(ex - 2, ey - 3), (ex - 2, ey)], "white", 1.6)
    elif name == "bulb":
        x, y = hx + 62, hy - 48 + (0, -1, -2, -1)[k]
        pen.oval(x, y, 11, 11.5, "gold" if k != 3 else "paper", shades=[(oval(x - 4, y - 4, 3, 3.6), "white")])
        pen.shape([(x - 5, y + 10), (x + 5, y + 10), (x + 4, y + 17), (x - 4, y + 17)], "metal", w=1.6)
        if k != 3:
            for a in (-140, -90, -40):
                v = (math.cos(math.radians(a)), math.sin(math.radians(a)))
                pen.stroke([(x + v[0] * 15, y + v[1] * 15), (x + v[0] * 19, y + v[1] * 19)], "gold", 2.2)
    elif name == "zzz":
        for i in range(3):
            if i > k:
                continue
            s, x, y = 4 + i * 1.8, hx + 46 + i * 12, hy - 28 - i * 15
            pen.stroke([(x - s, y - s), (x + s, y - s), (x - s, y + s), (x + s, y + s)], "line", 5)
            pen.stroke([(x - s, y - s), (x + s, y - s), (x - s, y + s), (x + s, y + s)], "glass", 2.4)
    elif name == "cloud":
        x, y = hx, hy - 74
        for i, dx in enumerate((-24, -8, 8, 24)):
            dy = (k * 5 + i * 7) % 18
            pen.stroke([(x + dx, y + 12 + dy), (x + dx - 1.5, y + 18 + dy)], "drop", 2.6)
        pen.shape(spline([(x - 32, y + 7), (x - 35, y - 2), (x - 22, y - 7), (x - 11, y - 14), (x + 4, y - 11), (x + 15, y - 13), (x + 24, y - 5), (x + 35, y),
                          (x + 31, y + 8), (x, y + 9)]), "cloud", [(oval(x - 10, y - 8, 13, 5), "white_d")])
    elif name == "sparkle":
        for i, (dx, dy, r) in enumerate(((-66, -34, 8), (66, -42, 7), (70, 14, 8), (-68, 24, 7), (-50, -60, 5), (52, 44, 5))):
            if (i + k) % 2 == 0:
                pen.shape(star(hx + dx, hy + dy, r), "gold", w=1.3)
    elif name == "crown":
        x, y = hx, hy - 60
        pen.shape([(x - 15, y + 7), (x - 18, y - 8), (x - 8, y - 1), (x, y - 13), (x + 8, y - 1), (x + 18, y - 8), (x + 15, y + 7)], "gold")
        pen.oval(x, y + 2, 2.4, 2.4, "pop" if m is not CARET else "accent", w=1.2)
    elif name == "exclaim":
        x, y = hx + 62, hy - 48
        pen.tube([(x + 1, y - 9), (x, y + 5)], "gold", 4.6)
        pen.oval(x - .5, y + 14, 3, 3, "gold")
    elif name == "sweat":
        x, y = hx + 50, hy - 16
        pen.shape([*quad((x, y - 9), (x + 9, y + 3), (x + 3.5, y + 7)), *quad((x + 3.5, y + 7), (x, y + 9), (x - 3.5, y + 7)), *quad((x - 3.5, y + 7), (x - 9, y + 3), (x, y - 9))], "drop", w=1.5)
    elif name == "huff":
        for i, s in enumerate((-1, 1)):
            r = 5 + (k + i) % 2 * 1.5
            pen.oval(hx + s * (60 + k % 2 * 2), hy + 14, r + 1.5, r, "white", w=1.6)


# ── one frame ────────────────────────────────────────────────────────────

def render(m: Mascot, pose: Pose) -> Image.Image:
    pen = Pen(m.palette)
    floor = 200 + pose.air
    cx = CX + pose.lean
    top = 121 + pose.body + pose.air  # neck
    hx, hy = cx + pose.head[0], top - 37 + pose.head[1]
    for p in pose.props:
        prop_behind(pen, p, cx, top, hx, hy, pose)
    behind = Pen(m.palette)
    back_hair(behind, m, hx, hy, math.sin(pose.phase) * 1.8, floor)
    if not pose.back:
        pen.paste(behind, pose.tilt * .5, (cx, top))
    draw_legs(pen, m, cx, top + 46, floor, pose)
    draw_body(pen, m, cx, top, pose)
    raised = [h[1] < 8 for h in (pose.left, pose.right)]
    for side, hand, up in ((-1, pose.left, raised[0]), (1, pose.right, raised[1])):
        if not up and not ({"book", "laptop"} & set(pose.props)):
            draw_arm(pen, m, cx, top, hand, side, pose)
    pen.paste(draw_head(m, hx, hy, pose), pose.tilt, (cx, top))
    if pose.back:  # seen from behind, the long hair is in front
        pen.paste(behind, pose.tilt * .5, (cx, top))
    for p in pose.props:
        prop_front(pen, m, p, cx, top, hx, hy, pose)
    for side, hand, up in ((-1, pose.left, raised[0]), (1, pose.right, raised[1])):
        if up or ({"book", "laptop"} & set(pose.props)) or (pose.props == ("bulb",) and side > 0):
            draw_arm(pen, m, cx, top, hand, side, pose)
    for p in pose.props:
        prop_top(pen, m, p, cx, top, floor, hx, hy, pose)
    return pen.finish()


# ── packaging ────────────────────────────────────────────────────────────

@dataclass
class Drawn:
    mascot: Mascot
    rows: list[list[Image.Image]] = field(default_factory=list)


def render_by_id(mascot_id: str, pose: Pose) -> Image.Image:
    """For the worker processes: a Mascot copied to one is no longer the same object, and the drawing compares with `is`."""
    return render(next(m for m in MASCOTS if m.id == mascot_id), pose)


def draw_all(mascots) -> list[Drawn]:
    jobs = [(m, r, pose) for m in mascots for r, (poses, _) in enumerate(rows_for(m)) for pose in poses]
    with ProcessPoolExecutor() as pool:
        images = list(pool.map(render_by_id, [j[0].id for j in jobs], [j[2] for j in jobs], chunksize=6))
    out = {m.id: Drawn(m, [[] for _ in rows_for(m)]) for m in mascots}
    for (m, r, _), img in zip(jobs, images):
        out[m.id].rows[r].append(img)
    return list(out.values())


def atlas(d: Drawn) -> Image.Image:
    sheet = Image.new("RGBA", (COLS * CW, len(d.rows) * CH), (0, 0, 0, 0))
    for r, row in enumerate(d.rows):
        for c, img in enumerate(row):
            sheet.paste(img, (c * CW, r * CH))
    sheet.paste(d.rows[0][0], (6 * CW, 0))  # v2 packs keep a neutral frame here
    return sheet


def write_pet(d: Drawn, out_root: Path) -> Path:
    m, out = d.mascot, out_root / d.mascot.id
    out.mkdir(parents=True, exist_ok=True)
    atlas(d).save(out / "spritesheet.webp", "WEBP", quality=92, alpha_quality=100, method=6)
    pet = {"id": m.id, "displayName": m.name, "description": m.about, "spriteVersionNumber": 2, "spritesheetPath": "spritesheet.webp"}
    specs = rows_for(m)
    own = {pose: {"row": r, "durations": specs[r][1]} for pose, r in OWN_ROWS.items()}
    for name, data in (("pet.json", pet), ("skin.json", {"nameEn": m.id.capitalize(), "rows": own})):
        (out / name).write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8", newline="\n")
    return out


def on(img: Image.Image, bg) -> Image.Image:
    flat = Image.new("RGBA", img.size, (*bg, 255))
    flat.alpha_composite(img)
    return flat.convert("RGB")


PAPER = (246, 241, 228)


def write_gif(d: Drawn, out_dir: Path) -> Path:
    """What she does on a normal day: idle, think, read, type, ask, hammer, cheer, sleep."""
    specs, frames, durs = rows_for(d.mascot), [], []
    for r, times in ((0, 1), (15, 1), (8, 1), (7, 2), (12, 2), (6, 2), (4, 2), (0, 1), (11, 1)):
        for _ in range(times):
            frames += [on(img, PAPER) for img in d.rows[r]]
            durs += specs[r][1]
    strip = Image.new("RGB", (CW, CH * len(frames)))
    for i, f in enumerate(frames):
        strip.paste(f, (0, i * CH))
    palette = strip.quantize(255, dither=Image.Dither.NONE)
    flat = [f.quantize(palette=palette, dither=Image.Dither.NONE) for f in frames]
    out_dir.mkdir(parents=True, exist_ok=True)
    path = out_dir / f"{d.mascot.id}.gif"
    flat[0].save(path, save_all=True, append_images=flat[1:], duration=durs, loop=0)
    return path


def write_lineup(drawn: list[Drawn], path: Path) -> Path:
    """One row per mascot: idle, thinking, reading, typing, asking, hammering, cheering, sleeping."""
    picks = ((0, 0), (15, 0), (8, 0), (7, 0), (6, 0), (12, 1), (4, 2), (11, 2))
    sheet = Image.new("RGB", (len(picks) * CW, len(drawn) * (CH + 8)), PAPER)
    for y, d in enumerate(drawn):
        for x, (r, c) in enumerate(picks):
            sheet.paste(on(d.rows[r][c], PAPER), (x * CW, y * (CH + 8) + 4))
    sheet.save(path, optimize=True)
    return path


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--out", default=str(ROOT / "pets"))
    ap.add_argument("--only", help="comma-separated ids")
    ap.add_argument("--preview", action="store_true", help="also write docs/pets/<id>.gif and docs/mascots.png")
    ap.add_argument("--sheet", help="only write a contact sheet per mascot to this folder")
    args = ap.parse_args()
    chosen = [m for m in MASCOTS if not args.only or m.id in args.only.split(",")]
    drawn = draw_all(chosen)
    for d in drawn:
        if args.sheet:
            Path(args.sheet).mkdir(parents=True, exist_ok=True)
            on(atlas(d), (206, 214, 226)).save(Path(args.sheet) / f"{d.mascot.id}.png")
            continue
        print("wrote", write_pet(d, Path(args.out)))
        if args.preview:
            print("wrote", write_gif(d, ROOT / "docs" / "pets"))
    if args.preview and not args.sheet and len(drawn) == len(MASCOTS):
        print("wrote", write_lineup(drawn, ROOT / "docs" / "mascots.png"))
