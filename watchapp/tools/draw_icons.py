#!/usr/bin/env python3
# /// script
# requires-python = ">=3.11"
# dependencies = ["pillow==12.0.0"]
# ///
"""Draws the app's icons: two groups of three digits as dots, above a bar with the time left.

    uv run --script watchapp/tools/draw_icons.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
NAVY, WHITE, BLUE = (0, 0, 85, 255), (255, 255, 255, 255), (85, 170, 255, 255)
CLEAR, BLACK = (0, 0, 0, 0), (0, 0, 0, 255)


def menu_icon() -> Image.Image:
    """25x25, black on a transparent ground, every pixel placed by hand."""
    image = Image.new("RGBA", (25, 25), CLEAR)
    draw = ImageDraw.Draw(image)
    draw.rounded_rectangle((0, 2, 24, 22), radius=4, outline=BLACK, width=2)
    for x in (4, 7, 10, 14, 17, 20):
        draw.rectangle((x - 1 if x < 12 else x, 7, x if x < 12 else x + 1, 11), fill=BLACK)
    draw.rectangle((3, 15, 21, 18), outline=BLACK)
    draw.rectangle((3, 15, 14, 18), fill=BLACK)
    return image


def store_icon(size: int) -> Image.Image:
    """Drawn on a grid of 144 units, eight times as large, then scaled down."""
    scale = 8
    image = Image.new("RGBA", (144 * scale, 144 * scale), NAVY)
    draw = ImageDraw.Draw(image)

    def box(x0, y0, x1, y1, radius, **style):
        draw.rounded_rectangle([v * scale for v in (x0, y0, x1, y1)], radius * scale, **style)

    for x in (17, 35, 53, 79, 97, 115):
        box(x, 42, x + 12, 74, 3, fill=WHITE)
    box(17, 88, 127, 106, 4, outline=WHITE, width=4 * scale)
    box(24, 95, 92, 99, 0, fill=BLUE)
    return image.resize((size, size), Image.Resampling.LANCZOS)


if __name__ == "__main__":
    menu_icon().save(ROOT / "watchapp/resources/menu_icon.png", optimize=True)
    for pixels in (80, 144):
        store_icon(pixels).convert("RGB").save(ROOT / f"store/icon_{pixels}.png", optimize=True)
