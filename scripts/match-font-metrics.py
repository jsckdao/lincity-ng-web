#!/usr/bin/env python3
"""Give a font the vertical metrics of another one.

    python3 scripts/match-font-metrics.py <font> <reference>
    python3 scripts/match-font-metrics.py <font> <reference> --check

WHY THIS IS NEEDED

The Chinese font is not a second font family of the game, it is a *fallback*
of "sans" (see src/gui/FontManager.cpp): SDL3_ttf uses it for the glyphs that
DejaVu Sans does not have.  Two things then go wrong when the two fonts do
not agree on their vertical metrics:

  1. SDL3_ttf positions every glyph with the ascent of *its own* font
     (src/SDL_ttf.c, CollectGlyphs():
         pos->y = y + F26Dot6(pos->font->ascent) - pos->y_offset;
     ) so a fallback font with a larger ascent draws its glyphs lower than the
     Latin text of the same line -- the two baselines do not meet.

  2. src/gui/Paragraph.cpp composes the lines of a paragraph into a surface
     that is TTF_GetFontHeight() of the *primary* font high.  A glyph that
     hangs below that line box is therefore clipped at the bottom: with the
     original metrics of Noto Sans SC (ascent 1.16 em against 0.93 em of
     DejaVu Sans) the lower strokes of every Chinese character were cut off.

So this script rewrites the vertical metrics of <font> -- hhea and OS/2,
scaled from the unitsPerEm of <reference> to the one of <font> -- so that
both fonts have the same ascent, descent and line height.  Nothing else is
touched: the glyphs, the name table (copyright and licence) and the cmap stay
exactly as they are, so the font is still the same font, only its line box
is the one of the primary font.

FreeType takes face->ascender/descender from hhea, unless the OS/2 table
exists and its fsSelection bit 7 (USE_TYPO_METRICS) is set, in which case it
uses sTypoAscender/sTypoDescender/sTypoLineGap (freetype/src/sfnt/sfobjs.c).
The script writes both tables consistently and never sets that bit, so the
result does not depend on which path FreeType takes.

The script is idempotent (the values are derived from <reference> only), so
it can run on every build; --check reports whether the font already matches
and exits with 1 when it does not.

Needs fontTools (pip install fonttools).
"""
import argparse
import sys


def read_metrics(font):
    """The vertical metrics of a font, in its own font units."""
    hhea = font['hhea']
    os2 = font['OS/2']
    return {
        'upm': font['head'].unitsPerEm,
        'hhea_ascent': hhea.ascent,
        'hhea_descent': hhea.descent,
        'hhea_linegap': hhea.lineGap,
        'win_ascent': os2.usWinAscent,
        'win_descent': os2.usWinDescent,
        'typo_ascender': os2.sTypoAscender,
        'typo_descender': os2.sTypoDescender,
        'typo_linegap': os2.sTypoLineGap,
    }


def wanted(reference, upm):
    """The metrics of the reference font, scaled to another unitsPerEm."""
    ref = read_metrics(reference)
    scale = upm / ref['upm']
    return {k: int(round(v * scale)) for k, v in ref.items() if k != 'upm'}


def apply_metrics(font, target):
    hhea = font['hhea']
    hhea.ascent = target['hhea_ascent']
    hhea.descent = target['hhea_descent']
    hhea.lineGap = target['hhea_linegap']

    os2 = font['OS/2']
    os2.usWinAscent = target['win_ascent']
    os2.usWinDescent = target['win_descent']
    os2.sTypoAscender = target['typo_ascender']
    os2.sTypoDescender = target['typo_descender']
    os2.sTypoLineGap = target['typo_linegap']


def main(argv=None):
    parser = argparse.ArgumentParser(
        description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('font', help='the font that is changed (in place)')
    parser.add_argument('reference', help='the font whose metrics are copied')
    parser.add_argument('--check', action='store_true',
                        help='do not write anything, exit with 1 when the '
                             'font does not match the reference')
    args = parser.parse_args(argv)

    try:
        from fontTools.ttLib import TTFont
    except ImportError:
        sys.stderr.write('error: fontTools is missing (pip install fonttools)\n')
        return 2

    font = TTFont(args.font)
    reference = TTFont(args.reference, lazy=True)

    upm = font['head'].unitsPerEm
    target = wanted(reference, upm)
    current = read_metrics(font)

    differs = {k: (current[k], v) for k, v in target.items() if current[k] != v}

    if args.check:
        if differs:
            for key, (have, want) in sorted(differs.items()):
                print('  %-15s %6d -> %6d' % (key, have, want))
            print('%s does NOT match %s' % (args.font, args.reference))
            return 1
        print('%s already matches %s' % (args.font, args.reference))
        return 0

    if not differs:
        print('%s already matches %s (nothing to do)' % (args.font, args.reference))
        return 0

    apply_metrics(font, target)
    font.save(args.font)

    print('%s: vertical metrics of %s (unitsPerEm %d)' %
          (args.font, args.reference, upm))
    for key, (have, want) in sorted(differs.items()):
        print('  %-15s %6d -> %6d' % (key, have, want))
    print('  ascent/descent: %.4f/%.4f em' %
          (target['hhea_ascent'] / upm, target['hhea_descent'] / upm))
    return 0


if __name__ == '__main__':
    sys.exit(main())
