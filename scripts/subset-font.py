#!/usr/bin/env python3
"""Subset a CJK font for the web build.

    python3 scripts/subset-font.py <src.otf> <dst.otf> [options]

The web build fetches the fonts from the web server, so the CJK fallback font
should only contain the glyphs that can actually appear on the screen.  The
character set is built from

  * every character of the shipped message catalogues (the --catalog files,
    which are the JSON files produced by scripts/po2json.py);
  * every non-ASCII character of the GUI XML (data/gui/**/*.xml) -- there are
    a few strings that are not marked translatable, and contributor names in
    data/gui/creditslist.xml;
  * every non-ASCII character of the help documents (--help-dir, e.g.
    data/help/zh_CN) -- the help documents are not translated through the
    message catalogue, so the Chinese help text has to be in the subset
    itself, or it would be tofu;
  * printable ASCII and the CJK punctuation, so that a mixed string renders
    even when the primary font lacks a glyph;
  * optionally the GB2312 level-1 set (--gb2312-level1, 4437 characters),
    which covers essentially all everyday Chinese and keeps the font usable
    when a catalogue gains new strings.

The output keeps the name table (copyright, licence, licence URL), so the
font stays properly attributed; ship the OFL text next to it.

Note that the font this script produces is not the one the game loads:
scripts/prepare-assets.sh gives the copy in web/assets the vertical metrics of
the primary font (scripts/match-font-metrics.py), because SDL3_ttf positions
every glyph with the ascent of its own font and the Chinese text would
otherwise hang below the line box of "sans" and be clipped at the bottom.

The script needs fontTools (pip install fonttools).  It has no other
dependency.

Which source font to use
------------------------
Use the **Pan-CJK** font, not a region subset of it:

    https://github.com/notofonts/noto-cjk/raw/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf

`Sans/SubsetOTF/SC/NotoSansSC-Regular.otf` (8.3 MB) has the traditional
Chinese characters and the kana, but **no Hangul at all**, so the Korean
catalogue could not be covered with it.  The Pan-CJK font (16.4 MB, 44810
code points) has everything: Simplified Chinese, Traditional Chinese, kana
and Hangul.  The subset keeps the glyphs of the Simplified Chinese default,
which is what the game shows for every language (it has one CJK fallback
font, not one per language).
"""
import argparse
import io
import json
import os
import sys

CJK_PUNCT = (
    '\u3000\u3001\u3002\u3008\u3009\u300a\u300b\u300c\u300d\u300e\u300f'
    '\u3010\u3011\u3014\u3015\uff01\uff0c\u3002\uff1b\uff1a\u00b7\u2026'
    '\u2014\uff5e\u2018\u2019\u201c\u201d\uff08\uff09\uff05\uff03\uff06'
    '\uff0a\uff0b\uff0d\uff0f\uff1d\uff1c\uff1e\uff20\uff3b\uff3d'
    '\uff5b\uff5d\uff5c\uff3c\uff3e\u00a0'
)


def gb2312_level1():
    """The 3755 most common Chinese characters plus the GB2312 symbol rows."""
    out = set()
    for hi in range(0xB0, 0xD8):          # level 1: rows 0xB0..0xD7
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode('gb2312'))
            except UnicodeDecodeError:
                pass
    for hi in range(0xA1, 0xAA):          # the symbol and punctuation rows
        for lo in range(0xA1, 0xFF):
            try:
                out.add(bytes([hi, lo]).decode('gb2312'))
            except UnicodeDecodeError:
                pass
    return out


def catalog_chars(paths):
    chars = set()
    for path in paths:
        with io.open(path, encoding='utf-8') as f:
            data = json.load(f)
        for value in data.get('messages', {}).values():
            chars |= set(value)
        for entry in data.get('plurals', {}).values():
            chars |= set(entry.get('plural', ''))
            for form in entry.get('forms', []):
                chars |= set(form)
    return chars


def xml_chars(root):
    chars = set()
    for dirpath, _, files in os.walk(root):
        for name in files:
            if not name.endswith('.xml'):
                continue
            with io.open(os.path.join(dirpath, name), encoding='utf-8') as f:
                chars |= set(f.read())
    return {c for c in chars if ord(c) > 0x7f}


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('src')
    parser.add_argument('dst')
    parser.add_argument('--catalog', action='append', default=[],
                        help='a JSON catalogue from scripts/po2json.py '
                             '(may be given several times)')
    parser.add_argument('--gui-dir', default=None,
                        help='also scan this directory tree for XML characters')
    parser.add_argument('--help-dir', action='append', default=[],
                        help='also scan this directory tree of help documents '
                             'for XML characters (may be given several '
                             'times, e.g. --help-dir data/help/zh_CN)')
    parser.add_argument('--gb2312-level1', action='store_true',
                        help='include the GB2312 level-1 character set')
    parser.add_argument('--all-layout-features', action='store_true',
                        help='keep every OpenType layout feature (the default '
                             'keeps none: they are not used by the game and '
                             'they pull all the alternates of a CJK font into '
                             'the subset)')
    parser.add_argument('--no-ascii', action='store_true',
                        help='do not add printable ASCII')
    args = parser.parse_args(argv)

    try:
        from fontTools import subset
        from fontTools.ttLib import TTFont
    except ImportError:
        sys.stderr.write('error: fontTools is missing (pip install fonttools)\n')
        return 2

    chars = set()
    if not args.no_ascii:
        chars |= {chr(i) for i in range(0x20, 0x7f)}
    chars |= set(CJK_PUNCT)
    chars |= catalog_chars(args.catalog)
    if args.gui_dir:
        chars |= xml_chars(args.gui_dir)
    for help_dir in args.help_dir:
        chars |= xml_chars(help_dir)
    if args.gb2312_level1:
        chars |= gb2312_level1()

    font = TTFont(args.src)
    cmap = font.getBestCmap()
    wanted = {ord(c) for c in chars if ord(c) in cmap}
    dropped = sorted(c for c in chars if ord(c) not in cmap and ord(c) > 0x7f)

    options = subset.Options()
    # No layout features: the font is only the fallback of "sans" for the CJK
    # glyphs, so none of the features of a CJK font are used.  Keeping them
    # ('*') pulls every alternate of every character into the subset through
    # the GSUB closure (8768 glyphs for 4663 code points instead of 4664, and
    # 1.78 MB instead of 0.85 MB), and the game would never apply them: it
    # shapes no vertical text, and the locale variants (locl) need a language
    # tag that is never set.
    options.layout_features = ['*'] if args.all_layout_features else []
    options.name_IDs = ['*']        # keep the copyright and licence records
    options.name_languages = ['*']
    options.notdef_outline = True
    options.glyph_names = False
    options.hinting = False
    options.desubroutinize = True

    subsetter = subset.Subsetter(options=options)
    subsetter.populate(unicodes=wanted)
    subsetter.subset(font)

    out_dir = os.path.dirname(os.path.abspath(args.dst))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    font.save(args.dst)

    print('%s -> %s' % (args.src, args.dst))
    print('  requested characters: %d' % len(chars))
    print('  present in the font:  %d' % len(wanted))
    print('  glyphs:               %d' % font['maxp'].numGlyphs)
    print('  size:                 %d bytes (%.2f MB)'
          % (os.path.getsize(args.dst), os.path.getsize(args.dst) / 1048576))
    if dropped:
        print('  not in the source font (%d): %s'
              % (len(dropped), ''.join(dropped[:40])))
    return 0


if __name__ == '__main__':
    sys.exit(main())
