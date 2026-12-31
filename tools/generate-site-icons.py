"""Generate all site icons from one vector drawing of the KaisTrade brand mark.

Every size is rendered directly from SVG (rsvg-convert), so nothing is upscaled.
Green is always the outermost layer:
- Browser-tab favicons (favicon.ico, favicon-*.png): round mark, transparent corners.
- Home-screen / app icons (apple-touch-icon.png, icon-*.png): opaque green tile with
  the dark disc inside, so round and rounded-square masks both show a green edge.
"""
import io
import subprocess
from pathlib import Path

from PIL import Image

PUBLIC = Path(__file__).resolve().parents[1] / "frontend" / "public"
GREEN = "#08d99c"
DARK = "#0a1118"
PULSE = "87,271 172,271 227,140 295,388 350,251 432,251"


def svg(backdrop: str, radius: int, scale: float = 1.0) -> str:
    """512-unit drawing: backdrop, dark disc, white pulse scaled around the center."""
    return (
        '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">'
        f'{backdrop}<circle cx="256" cy="256" r="{radius}" fill="{DARK}"/>'
        f'<g transform="translate(256 256) scale({scale}) translate(-259.5 -264)">'
        f'<polyline points="{PULSE}" fill="none" stroke="#fff" stroke-width="32" '
        'stroke-linecap="round" stroke-linejoin="round"/></g></svg>'
    )


TAB = svg(f'<circle cx="256" cy="256" r="254" fill="{GREEN}"/>', 222)
SQUARE = f'<rect width="512" height="512" fill="{GREEN}"/>'
APP = svg(SQUARE, 222, 0.94)
# Android may crop a maskable icon to the central 80%, so the dark disc is smaller.
MASKABLE = svg(SQUARE, 180, 0.76)


def render(source: str, size: int) -> Image.Image:
    png = subprocess.run(
        ["rsvg-convert", "-w", str(size), "-h", str(size)],
        input=source.encode(), capture_output=True, check=True,
    ).stdout
    return Image.open(io.BytesIO(png)).convert("RGBA")


def main():
    for size in (48, 96, 192, 512):
        render(TAB, size).save(PUBLIC / f"favicon-{size}x{size}.png")
    # Pillow drops ICO sizes larger than the base image, so the largest frame is the base.
    frames = [render(TAB, size) for size in (48, 32, 16)]
    frames[0].save(PUBLIC / "favicon.ico", format="ICO", sizes=[(16, 16), (32, 32), (48, 48)], append_images=frames[1:])

    for name, size in (("icon-192.png", 192), ("icon-512.png", 512), ("apple-touch-icon.png", 180)):
        render(APP, size).save(PUBLIC / name)
    for size in (192, 512):
        render(MASKABLE, size).convert("RGB").save(PUBLIC / f"icon-maskable-{size}.png")


if __name__ == "__main__":
    main()
