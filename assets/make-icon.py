"""Render the storefront icon (180x180 PNG) for the awesome-dsh-plugin listing.

Same subject as icon.svg: a light page outline with the 文 stroke glyph in the
brand blue. Drawn at 4x and downsampled for smooth edges.
"""
import os

from PIL import Image, ImageDraw

SCALE = 4
SIZE = 180
CANVAS = SIZE * SCALE
OUTPUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "icon-180.png")

PAGE = (138, 169, 214)   # #8aa9d6
GLYPH = (47, 111, 220)   # #2f6fdc

image = Image.new("RGBA", (CANVAS, CANVAS), (0, 0, 0, 0))
draw = ImageDraw.Draw(image)


def s(value):
    return int(round(value * SCALE))


def stroke(points, color, width):
    """Draw a polyline with round caps and joints."""
    scaled = [(s(x), s(y)) for x, y in points]
    draw.line(scaled, fill=color, width=s(width), joint="curve")
    radius = s(width) / 2
    for x, y in scaled:
        draw.ellipse((x - radius, y - radius, x + radius, y + radius), fill=color)


# Page outline: 120 x 152 inside the canvas.
draw.rounded_rectangle(
    (s(30), s(14), s(150), s(166)),
    radius=s(14),
    outline=PAGE,
    width=s(9),
)

# 文: dot, horizontal bar, then the two crossing falls.
stroke([(95, 50), (83, 63)], GLYPH, 11)
stroke([(58, 80), (122, 80)], GLYPH, 11)
stroke([(108, 93), (60, 139)], GLYPH, 11)
stroke([(76, 93), (126, 139)], GLYPH, 11)

image = image.resize((SIZE, SIZE), Image.LANCZOS)
image.save(OUTPUT, "PNG", optimize=True)
print("wrote", OUTPUT, image.size)
