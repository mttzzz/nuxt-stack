# Builds src/money/byn.css: `python3 scripts/byn-font.py && bun run fmt`, needs fonttools and brotli.
# Sign proportions follow byn-ico.svg from nbrb.by: height 9 stroke widths, bowl 5.25,
# tail of the middle bar 1.27.
import base64, io, pathlib
from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen
from fontTools.pens.cu2quPen import Cu2QuPen
from fontTools.feaLib.builder import addOpenTypeFeaturesFromString

H = 700  # capital letter height
S = H / 446.4
K = 0.5522847


def rect(pen, x0, y0, x1, y1):
    pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((x1, y1)); pen.lineTo((x1, y0)); pen.closePath()


def bowl(pen, x0, y0, y1, cx, right, hole):
    """Rectangle on the left, half-ellipse on the right. hole: reverse winding."""
    ry, rx, cy = (y1 - y0) / 2, right - cx, (y0 + y1) / 2
    if hole:
        pen.moveTo((x0, y0)); pen.lineTo((cx, y0))
        pen.curveTo((cx + rx * K, y0), (right, cy - ry * K), (right, cy))
        pen.curveTo((right, cy + ry * K), (cx + rx * K, y1), (cx, y1))
        pen.lineTo((x0, y1)); pen.closePath()
    else:
        pen.moveTo((x0, y0)); pen.lineTo((x0, y1)); pen.lineTo((cx, y1))
        pen.curveTo((cx + rx * K, y1), (right, cy + ry * K), (right, cy))
        pen.curveTo((right, cy - ry * K), (cx + rx * K, y0), (cx, y0)); pen.closePath()


def glyph(draw):
    tt = TTGlyphPen(None); draw(Cu2QuPen(tt, 0.6, reverse_direction=False)); return tt.glyph()


def build(v, h, name, weight):
    """v: thickness of verticals, h: of horizontals (thinner in bold: otherwise the bowl counters merge)."""
    pad = 45
    left = pad + 63.1 * S
    right = pad + 360.67 * S
    top = 262.6 * S  # bowl height

    def sign(p):
        rect(p, left, 0, left + v, H)
        rect(p, left, H - h, pad + 311 * S, H)
        cx = pad + 220.5 * S
        bowl(p, left, 0, top, cx, right, False)
        bowl(p, left + v, h, top - h, cx, right - v, True)
        rect(p, pad, top / 2 - h / 2, pad + 225.3 * S, top / 2 + h / 2)

    def letter_b(p):
        rect(p, 80, 0, 80 + v, H)
        for y0, y1, r in ((0, H * 0.54, 560), (H * 0.54 - h, H, 520)):
            bowl(p, 80, y0, y1, 340, r, False); bowl(p, 80 + v, y0 + h, y1 - h, 330, r - v, True)

    def letter_y(p):
        rect(p, 300 - v / 2, 0, 300 + v / 2, 330)
        for a, b in ((20, 300 - v / 2), (580, 300 + v / 2)):
            d = v * 1.15 if a < 300 else -v * 1.15
            pts = [(a, H), (a + d, H), (b + d, 270), (b, 270)]
            pts = pts if a < 300 else pts[::-1]
            p.moveTo(pts[0]); [p.lineTo(q) for q in pts[1:]]; p.closePath()

    def letter_n(p):
        rect(p, 80, 0, 80 + v, H); rect(p, 620 - v, 0, 620, H)
        p.moveTo((80, H)); p.lineTo((80 + v * 1.2, H)); p.lineTo((620, 0)); p.lineTo((620 - v * 1.2, 0)); p.closePath()

    glyphs = {'.notdef': glyph(lambda p: None), 'B': glyph(letter_b), 'Y': glyph(letter_y), 'N': glyph(letter_n), 'byn': glyph(sign)}
    fb = FontBuilder(1000, isTTF=True)
    fb.setupGlyphOrder(list(glyphs))
    fb.setupCharacterMap({0x42: 'B', 0x59: 'Y', 0x4E: 'N', 0x20C5: 'byn'})
    fb.setupGlyf(glyphs)
    fb.setupHorizontalMetrics({'.notdef': (500, 0), 'B': (610, 80), 'Y': (600, 20), 'N': (700, 80), 'byn': (round(right + pad), pad)})
    fb.setupHorizontalHeader(ascent=1000, descent=-250)
    fb.setupNameTable({'familyName': 'BYN', 'styleName': name})
    fb.setupOS2(sTypoAscender=1000, sTypoDescender=-250, usWinAscent=1000, usWinDescent=250, usWeightClass=weight, sCapHeight=H)
    fb.setupPost(keepGlyphNames=False)
    addOpenTypeFeaturesFromString(fb.font, 'feature liga { sub B Y N by byn; } liga;')
    fb.font.flavor = 'woff2'; out = io.BytesIO(); fb.font.save(out); return out.getvalue()


CSS = pathlib.Path(__file__).parent.parent / 'src/money/byn.css'
HEAD = """/* ЗНАК БЕЛОРУССКОГО РУБЛЯ. В Unicode он принят как U+20C5, но выйдет в версии 19, и системные шрифты рисуют вместо него пустой квадрат. Поэтому в
   тексте стоит «BYN», а шрифт из одного знака складывает эти буквы лигатурой: копируется «BYN», и без шрифта видно «BYN».
   Файл собирает scripts/byn-font.py. */
"""
RULE = """
.byn {
  font-family: 'BYN', var(--font-sans, system-ui, sans-serif);
  /* Разрядка выключает лигатуры: на месте знака остались бы буквы. */
  letter-spacing: normal;
}

/* Правило выше сильнее утилиты Tailwind: моноширинная сумма потеряла бы свой шрифт. */
.byn.font-mono,
.font-mono .byn {
  --font-sans: var(--font-mono);
}
"""

css = HEAD
for weight, data in (('100 500', build(82, 78, 'Regular', 400)), ('600 900', build(122, 92, 'Bold', 700))):
    css += f"""@font-face {{
  font-family: 'BYN';
  font-weight: {weight};
  src: url('data:font/woff2;base64,{base64.b64encode(data).decode()}') format('woff2');
  unicode-range: U+42, U+4E, U+59, U+20C5;
}}
"""
CSS.write_text(css + RULE)
