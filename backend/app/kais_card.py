"""E-postadaki üyelik belgesi görseli. Belge yalnız e-postayla, hak kazanan üyeye bir kez gider."""
from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from io import BytesIO
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

ASSETS = Path(__file__).parent / "assets" / "kais"
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")
# https://kaistrade.com/kais karekodu.
QR = """1111111001111100001111111 1000001000010111101000001 1011101011111001101011101 1011101010100111001011101 1011101011001000101011101
1000001011000101001000001 1111111010101010101111111 0000000011000011100000000 1011111001000111001111100 1100100011110100100100010
1011111011110111101111011 1000010101000011011010001 1100011111111111011010111 1110010110101100100101010 1010011111000011000111011
1000110100111010011110001 1001001110000101111110100 0000000011110100100011000 1111111000000110101010111 1000001011001010100011000
1011101011011111111110100 1011101011010101011011111 1011101011100100010001101 1000001000101010101111001 1111111011001110010111111""".split()


def date_text(now: datetime) -> str:
    return f"{now.day} {MONTHS[now.month - 1]} {now.year}"


def render(*, account: str, name: str, wallet: str, balance: Decimal, discount: int, now: datetime) -> bytes:
    W, H, X, MID = 1080, 1350, 120, 540
    green, ink, grey, line, paper = "#0b8f63", "#101613", "#6b7771", "#e6eae8", "#ffffff"
    img = Image.new("RGB", (W, H), paper)
    d = ImageDraw.Draw(img)

    def text(value, x, y, size, color, weight="Medium", anchor="ms", max_width=W - 2 * X):
        while True:
            font = ImageFont.truetype(str(ASSETS / f"Inter-{weight}.otf"), size)
            if size <= 12 or d.textlength(value, font=font) <= max_width:
                break
            size -= 2
        d.text((x, y), value, font=font, fill=color, anchor=anchor)

    d.rectangle((0, 0, W - 1, 7), fill=green)
    d.rectangle((56, 64, W - 57, H - 57), outline=line)
    with Image.open(ASSETS / "logo.png") as source:
        logo = source.convert("RGBA")
    # Logo koyu zemin için çizilmiş: açık zeminde beyaz harfler koyuya, nane yeşili marka yeşiline döner.
    ink_rgb, green_rgb = (16, 22, 19), (11, 143, 99)
    px = logo.load()
    for y in range(logo.height):
        for x in range(logo.width):
            r, g, b, a = px[x, y]
            if min(r, g, b) > 170:
                px[x, y] = (*ink_rgb, a)
            elif g > r + 40:
                px[x, y] = (*green_rgb, a)
    logo = logo.resize((440, round(440 * logo.height / logo.width)), Image.LANCZOS)
    img.paste(logo, (MID - 220, round(176 - logo.height / 2)), logo)

    short = f"{wallet[:4]}…{wallet[-4:]}"
    who = name if name and all(ord(c) < 0x0530 for c in name) else short     # yazı tipinde olmayan harf kutu çıkmasın
    text("MEMBERSHIP CERTIFICATE", MID, 312, 26, grey, "SemiBold")
    d.rectangle((MID - 32, 344, MID + 31, 346), fill=green)
    text(who, MID, 484, 66, ink, "Bold")
    text("is a verified member of KaisTrade.", MID, 548, 30, grey)

    d.line((X, 630, W - X - 1, 630), fill=line)
    for label, value, y, color in (("KAIS balance", f"{int(balance):,} KAIS", 696, ink),
                                   ("Subscription discount", f"{discount}%", 800, green),
                                   ("Account ID", account, 904, ink),
                                   ("Date", date_text(now), 1008, ink)):
        text(label, X, y, 28, grey, anchor="ls", max_width=380)
        text(value, W - X, y, 32, color, "SemiBold", anchor="rs", max_width=440)
        d.line((X, y + 36, W - X - 1, y + 36), fill=line)

    left, top, cell = MID - 75, 1076, 130 / len(QR)
    d.rounded_rectangle((left, top, left + 149, top + 149), radius=10, fill="#ffffff", outline=line)
    for r, bits in enumerate(QR):
        for c, bit in enumerate(bits):
            if bit == "1":
                d.rectangle((round(left + 10 + c * cell), round(top + 10 + r * cell),
                             round(left + 10 + (c + 1) * cell), round(top + 10 + (r + 1) * cell)), fill=ink)
    text("kaistrade.com", MID, 1264, 24, grey)
    out = BytesIO()
    img.save(out, "PNG")
    return out.getvalue()
