"""Draws the Adaptive Dictation mark as the app icon source and tray icons.

The mark (same geometry as src/components/icons/HandyHand.tsx, 24-unit
grid): two sound bars that end in a text cursor. Run from the repo root:
    python scripts/make_icons.py
then `bun run tauri icon src-tauri/icons/source.png` for the app icons.
"""

from PIL import Image, ImageDraw

GROUND = (0x1D, 0x1B, 0x19, 255)
CORAL = (0xD8, 0x69, 0x69, 255)
FOG = (0xE3, 0xE5, 0xE2, 255)
AMBER = (0xD9, 0xA8, 0x5B, 255)
INK = (0x18, 0x18, 0x18, 255)
WHITE = (0xFF, 0xFF, 0xFF, 255)
SS = 8  # supersampling

BARS = [((4, 9.5), (4, 14.5)), ((9, 5.5), (9, 18.5))]
CURSOR = [((16, 3.5), (16, 20.5)), ((13.2, 3.5), (18.8, 3.5)), ((13.2, 20.5), (18.8, 20.5))]
STROKE = 2.6
# The mark's ink box in grid units, used to center it.
BOX = (4 - STROKE / 2, 3.5 - STROKE / 2, 18.8 + STROKE / 2, 20.5 + STROKE / 2)


def stroke(d, a, b, w, color, k, ox, oy):
    """A round-capped line from a to b, scaled by k and offset."""
    (x1, y1), (x2, y2) = a, b
    r = w * k / 2
    x1, y1, x2, y2 = x1 * k + ox, y1 * k + oy, x2 * k + ox, y2 * k + oy
    d.rounded_rectangle(
        (min(x1, x2) - r, min(y1, y2) - r, max(x1, x2) + r, max(y1, y2) + r),
        radius=r,
        fill=color,
    )


def mark(d, size, height, bars, cursor, cx=None, cy=None):
    """Draws the mark `height` px tall, centered on (cx, cy)."""
    k = height / (BOX[3] - BOX[1])
    cx = size / 2 if cx is None else cx
    cy = size / 2 if cy is None else cy
    ox = cx - (BOX[0] + BOX[2]) / 2 * k
    oy = cy - (BOX[1] + BOX[3]) / 2 * k
    for a, b in BARS:
        stroke(d, a, b, STROKE, bars, k, ox, oy)
    for a, b in CURSOR:
        stroke(d, a, b, STROKE, cursor, k, ox, oy)


def tile(d, size, inset):
    d.rounded_rectangle(
        (inset, inset, size - inset, size - inset),
        radius=(size - 2 * inset) * 0.23,
        fill=GROUND,
    )


def badge(img, kind, color):
    """A status badge in the bottom-right corner, cut out of the mark."""
    n = img.width
    d = ImageDraw.Draw(img)
    if kind == "dots":
        r, y = n * 0.075, n * 0.86
        xs = [n * 0.62, n * 0.77, n * 0.92]
        for x in xs:  # clear a band first so the dots read
            d.ellipse((x - r * 1.9, y - r * 1.9, x + r * 1.9, y + r * 1.9), fill=(0, 0, 0, 0))
        for x in xs:
            d.ellipse((x - r, y - r, x + r, y + r), fill=color)
        return
    r, c = n * 0.2, n * 0.78
    gap = n * 0.07
    d.ellipse((c - r - gap, c - r - gap, c + r + gap, c + r + gap), fill=(0, 0, 0, 0))
    d.ellipse((c - r, c - r, c + r, c + r), fill=color)


def render(size, draw):
    img = Image.new("RGBA", (size * SS, size * SS), (0, 0, 0, 0))
    draw(img)
    return img.resize((size, size), Image.LANCZOS)


def mono(color, state):
    def draw(img):
        n = img.width
        mark(ImageDraw.Draw(img), n, n * 0.9, color, color)
        if state == "recording":
            badge(img, "dot", CORAL)
        elif state == "transcribing":
            badge(img, "dots", CORAL)
        elif state == "warning":
            badge(img, "dot", AMBER)
    return draw


def colored(state):
    def draw(img):
        n = img.width
        d = ImageDraw.Draw(img)
        tile(d, n, n * 0.03)
        mark(d, n, n * 0.62, FOG, CORAL)
        if state == "recording":
            badge(img, "dot", CORAL)
        elif state == "transcribing":
            badge(img, "dots", FOG)
        elif state == "warning":
            badge(img, "dot", AMBER)
    return draw


def app_icon(img):
    n = img.width
    d = ImageDraw.Draw(img)
    tile(d, n, n * 0.06)
    mark(d, n, n * 0.5, FOG, CORAL)


if __name__ == "__main__":
    res = "src-tauri/resources/"
    for suffix, color in (("", WHITE), ("_dark", INK)):
        render(64, mono(color, "idle")).save(f"{res}tray_idle{suffix}.png")
        render(64, mono(color, "recording")).save(f"{res}tray_recording{suffix}.png")
        render(64, mono(color, "transcribing")).save(f"{res}tray_transcribing{suffix}.png")
        render(64, mono(color, "warning")).save(f"{res}tray_idle_warning{suffix}.png")
    render(64, colored("idle")).save(f"{res}handy.png")
    render(64, colored("recording")).save(f"{res}recording.png")
    render(64, colored("transcribing")).save(f"{res}transcribing.png")
    render(64, colored("warning")).save(f"{res}handy_warning.png")
    render(1024, app_icon).save("src-tauri/icons/source.png")
