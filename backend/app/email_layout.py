"""Tüm e-postaların ortak görünümü: açık zemin, yazı logosu, yeşil vurgu, tam genişlik düğme.
Yalnız dış kabuk ve parçalar; metinleri ve bağlantıları çağıran şablon belirler. Çağıran, kullanıcıdan gelen her değeri
`html.escape` ile kaçışlı verir (burada tekrar kaçışlanmaz). Görsel, blur ve script yok: e-posta istemcileri güvenle gösterir."""

SITE = "kaistrade.com"
BG, CARD, LINE = "#f4f6f8", "#ffffff", "#e6eae8"
INK, HEAD, MUTE, DIM, GREEN, SOFT = "#3f4a45", "#101613", "#6b7771", "#8a958f", "#0b8f63", "#f4f7f5"
FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif"

FOOT = {
    "tr": "Bu e-posta KaisTrade tarafından otomatik gönderildi.",
    "en": "This email was sent automatically by KaisTrade.",
}


def logo() -> str:
    """Yazı logosu: görsel engellense de, karanlık kipte renkler çevrilse de okunur."""
    return (f'<span style="font-size:22px;font-weight:800;letter-spacing:-.5px;color:{HEAD}">kais'
            f'<span style="color:{GREEN}">trade</span></span>')


def button(href: str, label: str) -> str:
    """Düğme: href ve label çağıran tarafından kaçışlanmış gelir."""
    return (f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:26px 0 18px"><tr>'
            f'<td align="center" bgcolor="{GREEN}" style="border-radius:12px"><a href="{href}" style="display:block;padding:16px 20px;'
            f'color:#ffffff;font-size:16px;font-weight:700;text-decoration:none;border-radius:12px">{label}</a></td></tr></table>')


def callout(inner: str) -> str:
    return (f'<div style="margin:0 0 18px;padding:14px 16px;background:{SOFT};'
            f'border-radius:12px;color:{INK};font-size:14px;line-height:1.6">{inner}</div>')


def link_line(href: str, text: str) -> str:
    return (f'<p style="margin:0 0 6px;font-size:13px;line-height:1.6;overflow-wrap:anywhere;word-break:break-all">'
            f'<a href="{href}" style="color:{GREEN}">{text}</a></p>')


def para(inner: str, *, muted: bool = False, size: int = 15) -> str:
    color = MUTE if muted else INK
    return f'<p style="margin:0 0 14px;font-size:{size}px;line-height:1.65;color:{color}">{inner}</p>'


def heading(text: str, *, level: int = 1) -> str:
    size = 24 if level == 1 else 21
    return (f'<h{level} style="margin:0 0 14px;font-size:{size}px;line-height:1.3;letter-spacing:-.4px;'
            f'color:{HEAD};font-weight:700">{text}</h{level}>')


def rows(items: list[tuple[str, str, str | None]]) -> str:
    """Etiket/değer satırları: (etiket, değer, değer rengi). Etiket ve değer kaçışlı gelir."""
    cells = "".join(
        f'<tr><td style="padding:10px 12px 10px 0;border-top:1px solid #eef1ef;color:{MUTE};font-size:13px">{label}</td>'
        f'<td align="right" style="padding:10px 0;border-top:1px solid #eef1ef;color:{color or HEAD};font-size:14px;'
        f'font-weight:700;overflow-wrap:anywhere">{value}</td></tr>' for label, value, color in items)
    return f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:0 0 6px">{cells}</table>'


def shell(*, lang: str, title: str, body: str, badge: str = "", width: int = 480, foot: str | None = None) -> str:
    """Tam HTML belge. `title` sekme/önizleme başlığıdır (kaçışlı verilir), `body` kart içeriğidir."""
    language = "en" if lang == "en" else "tr"
    badge_cell = (f'<td align="right" style="font-size:11px;font-weight:700;letter-spacing:.14em;color:{GREEN}">'
                  f'<span style="border:1px solid {GREEN};border-radius:99px;padding:4px 10px">{badge}</span></td>') if badge else ""
    return f"""<!doctype html><html lang="{language}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>{title}</title></head>
<body style="margin:0;padding:0;background:{BG};color:{INK};font-family:{FONT}">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="{BG}"><tr><td align="center" style="padding:32px 14px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="{CARD}" style="max-width:{width}px;background:{CARD};border:1px solid {LINE};border-radius:20px">
<tr><td style="padding:30px 28px 0"><table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td>{logo()}</td>{badge_cell}</tr></table></td></tr>
<tr><td style="padding:26px 28px 14px">{body}</td></tr>
</table>
<p style="margin:16px 0 0;font-size:12px;line-height:1.6;color:{DIM}">{foot or FOOT[language]}<br>{SITE}</p>
</td></tr></table></body></html>"""
