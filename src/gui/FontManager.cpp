/* ---------------------------------------------------------------------- *
 * src/gui/FontManager.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Matthias Braun <matze@braunis.de>
 * Copyright (C) 2026      David Bears <dbear4q@gmail.com>
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.
** ---------------------------------------------------------------------- */

#include "FontManager.hpp"

#include <SDL3/SDL.h>             // for SDL_GetError, SDL_IOFromConstMem
#include <SDL3_ttf/SDL_ttf.h>     // for TTF_CloseFont, TTF_Font, TTF_OpenFontIO
#include <cmath>                  // for floor
#include <stdexcept>              // for runtime_error
#include <utility>                // for pair, make_pair
#include <fmt/format.h>

#include "Style.hpp"              // for Style
#include "Vector2.hpp"

FontManager* fontManager = 0;

/*
 * The font files are parsed here, not with a font library: the only thing
 * that is needed are the vertical metrics of the font, and they are in two
 * tables of the file (hhea and OS/2).  The tables of a font file are in
 * big endian, and the directory of the tables is at the beginning of the
 * file.
 */
namespace {

/** The vertical metrics of a font, in the font units of the font. */
struct FontMetrics {
  int upm = 0;            // unitsPerEm (head)
  int hheaAscent = 0;     // hhea
  int hheaDescent = 0;    // hhea
  int hheaLineGap = 0;    // hhea
  int typoAscender = 0;   // OS/2
  int typoDescender = 0;  // OS/2
  int typoLineGap = 0;    // OS/2
  int winAscent = 0;      // OS/2 (usWinAscent)
  int winDescent = 0;     // OS/2 (usWinDescent)
  bool hasOs2 = false;    // the font has an OS/2 table
};

/**
 * The name of the font family of the game.
 *
 * The game has exactly one font family (see src/gui/Style.cpp): it is the
 * primary font, and its metrics are the reference for every other font.
 */
const char* const kPrimaryFamily = "sans";

/**
 * The metrics of DejaVu Sans, the primary font of the game.
 *
 * These are the values of data/fonts/sans.ttf (the file that is shipped as
 * fonts/sans.ttf).  They are the fallback for the case that the primary
 * font is not in the font manager yet: the primary font is fetched before
 * everything else, but the font of the host page can be set before that
 * (see font_set_cjk() in src/lincity-ng/main.cpp).
 */
const FontMetrics kReferenceMetrics = {
  2048,   // unitsPerEm
  1901,   // hhea ascent
  -483,   // hhea descent
  0,      // hhea line gap
  1556,   // sTypoAscender
  -492,   // sTypoDescender
  410,    // sTypoLineGap
  1901,   // usWinAscent
  483,    // usWinDescent
  true    // has an OS/2 table
};

/** The tag of a table of a font file (four characters). */
uint32_t
tableTag(const char* name) {
  return (static_cast<uint32_t>(static_cast<uint8_t>(name[0])) << 24)
    | (static_cast<uint32_t>(static_cast<uint8_t>(name[1])) << 16)
    | (static_cast<uint32_t>(static_cast<uint8_t>(name[2])) << 8)
    | static_cast<uint32_t>(static_cast<uint8_t>(name[3]));
}

/** An unsigned 16 bit value of a font file (big endian). */
uint16_t
readU16(const uint8_t* data) {
  return static_cast<uint16_t>(
    (static_cast<uint16_t>(data[0]) << 8) | static_cast<uint16_t>(data[1]));
}

/** A signed 16 bit value of a font file (big endian). */
int16_t
readS16(const uint8_t* data) {
  return static_cast<int16_t>(readU16(data));
}

/** An unsigned 32 bit value of a font file (big endian). */
uint32_t
readU32(const uint8_t* data) {
  return (static_cast<uint32_t>(data[0]) << 24)
    | (static_cast<uint32_t>(data[1]) << 16)
    | (static_cast<uint32_t>(data[2]) << 8)
    | static_cast<uint32_t>(data[3]);
}

/** Write an unsigned 16 bit value into a font file (big endian). */
void
writeU16(uint8_t* data, uint16_t value) {
  data[0] = static_cast<uint8_t>((value >> 8) & 0xff);
  data[1] = static_cast<uint8_t>(value & 0xff);
}

/**
 * The offset of the directory of the tables of a font file.
 *
 * True for TrueType and OpenType fonts.  A font collection (ttcf) has the
 * offsets of its faces in its header: the first face is the one that is
 * used.  A file that is not a font is not touched at all.
 */
bool
sfntOffset(const uint8_t* data, size_t len, size_t& offset) {
  if(len < 12)
    return false;
  const uint32_t magic = readU32(data);
  if(magic == tableTag("ttcf")) {
    if(len < 16)
      return false;
    const size_t first = readU32(data + 8);
    if(first + 12 > len)
      return false;
    offset = first;
    return true;
  }
  if(magic == 0x00010000u || magic == tableTag("OTTO")
    || magic == tableTag("true") || magic == tableTag("typ1")) {
    offset = 0;
    return true;
  }
  return false;
}

/**
 * Find a table in a font file.
 *
 * The offset and the length of the table are returned when it is there.
 */
bool
findTable(const uint8_t* data, size_t len, const char* name,
          size_t& tableOffset, size_t& tableLength) {
  size_t directory = 0;
  if(!sfntOffset(data, len, directory))
    return false;
  if(directory + 12 > len)
    return false;
  const uint16_t numTables = readU16(data + directory + 4);
  for(uint16_t i = 0; i < numTables; i++) {
    const size_t record = directory + 12 + 16 * static_cast<size_t>(i);
    if(record + 16 > len)
      return false;
    if(readU32(data + record) != tableTag(name))
      continue;
    const size_t offset = readU32(data + record + 8);
    const size_t length = readU32(data + record + 12);
    if(offset > len || length > len - offset)
      return false;
    tableOffset = offset;
    tableLength = length;
    return true;
  }
  return false;
}

/**
 * The vertical metrics of a font file.
 *
 * False when the file is not a font that we understand: the bytes are then
 * left alone.
 */
bool
readMetrics(const uint8_t* data, size_t len, FontMetrics& metrics) {
  size_t headOffset = 0, headLength = 0;
  if(!findTable(data, len, "head", headOffset, headLength))
    return false;
  // The unitsPerEm is at offset 18 of the head table.
  if(headLength < 20)
    return false;
  metrics.upm = readU16(data + headOffset + 18);
  if(metrics.upm == 0)
    return false;

  size_t hheaOffset = 0, hheaLength = 0;
  if(!findTable(data, len, "hhea", hheaOffset, hheaLength))
    return false;
  // The ascent is at offset 4, the descent at 6 and the line gap at 8.
  if(hheaLength < 10)
    return false;
  metrics.hheaAscent = readS16(data + hheaOffset + 4);
  metrics.hheaDescent = readS16(data + hheaOffset + 6);
  metrics.hheaLineGap = readS16(data + hheaOffset + 8);

  size_t os2Offset = 0, os2Length = 0;
  // The OS/2 table has at least 78 bytes: the vertical metrics are at the
  // end of that part of the table.
  metrics.hasOs2 = findTable(data, len, "OS/2", os2Offset, os2Length)
    && os2Length >= 78;
  if(metrics.hasOs2) {
    metrics.typoAscender = readS16(data + os2Offset + 68);
    metrics.typoDescender = readS16(data + os2Offset + 70);
    metrics.typoLineGap = readS16(data + os2Offset + 72);
    metrics.winAscent = readU16(data + os2Offset + 74);
    metrics.winDescent = readU16(data + os2Offset + 76);
  }
  return true;
}

/**
 * Write the vertical metrics into a font file.
 *
 * The tables that are not there are not created: a font without an OS/2
 * table keeps its hhea metrics only.
 */
void
writeMetrics(std::vector<uint8_t>& data, const FontMetrics& metrics) {
  size_t hheaOffset = 0, hheaLength = 0;
  if(findTable(data.data(), data.size(), "hhea", hheaOffset, hheaLength)
    && hheaLength >= 10) {
    writeU16(data.data() + hheaOffset + 4,
      static_cast<uint16_t>(metrics.hheaAscent));
    writeU16(data.data() + hheaOffset + 6,
      static_cast<uint16_t>(metrics.hheaDescent));
    writeU16(data.data() + hheaOffset + 8,
      static_cast<uint16_t>(metrics.hheaLineGap));
  }
  size_t os2Offset = 0, os2Length = 0;
  if(findTable(data.data(), data.size(), "OS/2", os2Offset, os2Length)
    && os2Length >= 78) {
    writeU16(data.data() + os2Offset + 68,
      static_cast<uint16_t>(metrics.typoAscender));
    writeU16(data.data() + os2Offset + 70,
      static_cast<uint16_t>(metrics.typoDescender));
    writeU16(data.data() + os2Offset + 72,
      static_cast<uint16_t>(metrics.typoLineGap));
    writeU16(data.data() + os2Offset + 74,
      static_cast<uint16_t>(metrics.winAscent));
    writeU16(data.data() + os2Offset + 76,
      static_cast<uint16_t>(metrics.winDescent));
  }
}

/**
 * Scale a metric of the reference font to the units of another font.
 *
 * scripts/match-font-metrics.py uses the round() of Python, which rounds a
 * halfway case to the nearest even number.
 */
int
scaleMetric(int value, double scale) {
  const double scaled = static_cast<double>(value) * scale;
  const double lower = std::floor(scaled);
  const double fraction = scaled - lower;
  double result = lower;
  if(fraction > 0.5)
    result = lower + 1.0;
  else if(fraction == 0.5) {
    // A halfway case: round to the nearest even number.
    if(static_cast<long>(lower) % 2 != 0)
      result = lower + 1.0;
  }
  return static_cast<int>(result);
}

} // namespace

FontManager::FontManager()
{
}

FontManager::~FontManager()
{
    closeFonts();
}

void
FontManager::closeFonts() {
    for(Fonts::iterator i = fonts.begin(); i != fonts.end(); ++i)
        TTF_CloseFont(i->second);
    fonts.clear();
    // The fallback fonts are not owned by the fonts they belong to: SDL_ttf
    // does not close them, so they have to be closed here.
    for(Fonts::iterator i = fallbackFonts.begin(); i != fallbackFonts.end(); ++i)
        TTF_CloseFont(i->second);
    fallbackFonts.clear();
}

void
FontManager::setFontData(const std::string& name, const uint8_t* data, size_t len) {
    if(!data || len == 0)
      throw std::runtime_error(fmt::format(
        "FontManager::setFontData: no data for the font {}", name));
    std::vector<uint8_t> bytes(data, data + len);
    // The font gets the vertical metrics of the primary font of the game
    // (see matchVerticalMetrics).  This has to happen before the bytes are
    // stored, because the fonts that are opened later are made from them.
    matchVerticalMetrics(name, bytes);
    std::map<std::string, std::vector<uint8_t> >::iterator it =
      fontData.find(name);
    if(it != fontData.end()) {
      if(it->second == bytes)
        // The same bytes: the fonts that are open are still the right ones.
        return;
      // The bytes of the family were replaced (the host page can hand over
      // a font while the game is running).  The fonts that are open were
      // made from the old bytes, so they have to be closed.
      closeFonts();
    }
    fontData[name] = std::move(bytes);
}

bool
FontManager::isUsableFont(const uint8_t* data, size_t len) const {
    if(!data || len == 0)
      return false;
    SDL_IOStream* io = SDL_IOFromConstMem(data, len);
    if(!io)
      return false;
    // closeio = true: SDL_ttf closes the stream when it is done with it.
    TTF_Font* font = TTF_OpenFontIO(io, true, 16);
    if(!font)
      return false;
    TTF_CloseFont(font);
    return true;
}

void
FontManager::matchVerticalMetrics(const std::string& name,
                                   std::vector<uint8_t>& data) const {
    // The reference is the primary font of the game ("sans"): its metrics
    // are the ones of the layout of the game.  The primary font itself is
    // measured with the constants (the metrics of DejaVu Sans, which is the
    // font that is shipped), because the bytes that are stored are the ones
    // of the font that is replaced.  For the shipped font this changes
    // nothing: the scale is 1 and every value stays the same.
    FontMetrics reference = kReferenceMetrics;
    if(name != kPrimaryFamily) {
      std::map<std::string, std::vector<uint8_t> >::const_iterator it =
        fontData.find(kPrimaryFamily);
      if(it != fontData.end()) {
        FontMetrics primary;
        if(readMetrics(it->second.data(), it->second.size(), primary)
          && primary.upm > 0) {
          reference = primary;
        }
      }
    }

    FontMetrics target;
    if(!readMetrics(data.data(), data.size(), target))
      // Not a font that we understand: leave the bytes alone.
      return;

    // The metrics of the reference font, scaled to the units of the font.
    const double scale = static_cast<double>(target.upm)
      / static_cast<double>(reference.upm);
    FontMetrics wanted = reference;
    wanted.upm = target.upm;
    wanted.hheaAscent = scaleMetric(reference.hheaAscent, scale);
    wanted.hheaDescent = scaleMetric(reference.hheaDescent, scale);
    wanted.hheaLineGap = scaleMetric(reference.hheaLineGap, scale);
    if(reference.hasOs2 && target.hasOs2) {
      wanted.typoAscender = scaleMetric(reference.typoAscender, scale);
      wanted.typoDescender = scaleMetric(reference.typoDescender, scale);
      wanted.typoLineGap = scaleMetric(reference.typoLineGap, scale);
      wanted.winAscent = scaleMetric(reference.winAscent, scale);
      wanted.winDescent = scaleMetric(reference.winDescent, scale);
    }
    else {
      // There is no OS/2 table on one side: its metrics stay as they are.
      wanted.typoAscender = target.typoAscender;
      wanted.typoDescender = target.typoDescender;
      wanted.typoLineGap = target.typoLineGap;
      wanted.winAscent = target.winAscent;
      wanted.winDescent = target.winDescent;
    }
    writeMetrics(data, wanted);
}

bool
FontManager::hasFont(const std::string& name) const {
    return fontData.find(name) != fontData.end();
}

void
FontManager::setFallbackFamily(const std::string& name) {
    fallbackFamily_ = name;
    // The fallback font is fetched on demand, so it can arrive after the
    // first font was opened: attach it to the fonts that are open already.
    for(Fonts::iterator i = fonts.begin(); i != fonts.end(); ++i)
      attachFallback(i->first);
}

TTF_Font*
FontManager::openFont(const std::string& family, const FontInfo& info) const {
    std::map<std::string, std::vector<uint8_t> >::const_iterator fd =
        fontData.find(family);
    if(fd == fontData.end())
      return nullptr;

    SDL_IOStream* io = SDL_IOFromConstMem(fd->second.data(), fd->second.size());
    if(!io)
      return nullptr;

    // closeio = true: SDL_ttf closes the stream when it is done with it.
    TTF_Font* font = TTF_OpenFontIO(io, true, info.fontsize);
    if(!font)
      return nullptr;
    if(info.fontstyle != 0)
        TTF_SetFontStyle(font, info.fontstyle);
    if(!TTF_SetFontSizeDPI(font, info.fontsize, info.hdpi, info.vdpi)) {
      TTF_CloseFont(font);
      return nullptr;
    }
    return font;
}

void
FontManager::attachFallback(const FontInfo& info) {
    if(fallbackFamily_.empty())
      return;
    // Already attached?
    if(fallbackFonts.find(info) != fallbackFonts.end())
      return;
    // The bytes of the fallback family are not here (yet).
    if(!hasFont(fallbackFamily_))
      return;
    Fonts::iterator primary = fonts.find(info);
    if(primary == fonts.end() || !primary->second)
      return;

    // The fallback font must have the same size and the same style as the
    // font it belongs to.
    TTF_Font* fallback = openFont(fallbackFamily_, info);
    if(!fallback)
      return;
    if(!TTF_AddFallbackFont(primary->second, fallback)) {
      // SDL_ttf does not take the ownership of the fallback font, so it has
      // to be closed again when it could not be attached.
      TTF_CloseFont(fallback);
      return;
    }
    fallbackFonts.insert(std::make_pair(info, fallback));
}

std::size_t
FontManager::missingGlyphs(const std::string& utf8) const {
    // We need a font object to ask.  Use one of the open fonts, or open a
    // temporary one when the game has not drawn anything yet.
    FontInfo info;
    TTF_Font* primary = nullptr;
    TTF_Font* fallback = nullptr;
    bool temporary = false;

    if(!fonts.empty()) {
      Fonts::const_iterator i = fonts.begin();
      info = i->first;
      primary = i->second;
      Fonts::const_iterator f = fallbackFonts.find(info);
      if(f != fallbackFonts.end())
        fallback = f->second;
    }
    else {
      if(fontData.empty())
        return utf8.size();   // no font at all: everything is missing
      info.name = fontData.begin()->first;
      info.fontsize = 16;
      info.hdpi = baseDpi;
      info.vdpi = baseDpi;
      info.fontstyle = 0;
      primary = openFont(info.name, info);
      temporary = primary != nullptr;
      if(primary && !fallbackFamily_.empty() && hasFont(fallbackFamily_))
        fallback = openFont(fallbackFamily_, info);
    }

    std::size_t missing = 0;
    std::size_t i = 0;
    const std::size_t n = utf8.size();
    while(i < n) {
      unsigned long cp = 0;
      std::size_t len = 1;
      const unsigned char c = static_cast<unsigned char>(utf8[i]);
      if(c < 0x80) {
        cp = c;
      }
      else if((c & 0xe0) == 0xc0) {
        cp = c & 0x1fu;
        len = 2;
      }
      else if((c & 0xf0) == 0xe0) {
        cp = c & 0x0fu;
        len = 3;
      }
      else if((c & 0xf8) == 0xf0) {
        cp = c & 0x07u;
        len = 4;
      }
      else {
        cp = 0xfffd;   // an invalid byte
      }
      if(i + len > n) {
        cp = 0xfffd;
        len = 1;
      }
      else {
        for(std::size_t k = 1; k < len; k++) {
          const unsigned char cc = static_cast<unsigned char>(utf8[i + k]);
          if((cc & 0xc0) != 0x80) {
            cp = 0xfffd;
            len = 1;
            break;
          }
          cp = (cp << 6) | (cc & 0x3fu);
        }
      }
      i += len;

      if(!primary)
        continue;
      bool has = TTF_FontHasGlyph(primary, static_cast<Uint32>(cp));
      if(!has && fallback)
        has = TTF_FontHasGlyph(fallback, static_cast<Uint32>(cp));
      if(!has)
        missing++;
    }

    if(temporary) {
      if(fallback)
        TTF_CloseFont(fallback);
      if(primary)
        TTF_CloseFont(primary);
    }
    return missing;
}

TTF_Font*
FontManager::getFont(Style style, Vector2 scale) {
    FontInfo info;
    info.name = style.font_family;
    info.fontsize = style.font_size;
    info.hdpi = baseDpi * scale.x;
    info.vdpi = baseDpi * scale.y;
    info.fontstyle = 0;
    if(style.italic)
      info.fontstyle |= TTF_STYLE_ITALIC;
    if(style.bold)
      info.fontstyle |= TTF_STYLE_BOLD;

    if(info.hdpi < 1 || info.vdpi < 1)
      throw std::runtime_error(fmt::format(
        "FontManager::getFont: dpi (scale) is too small"));

    Fonts::iterator i = fonts.find(info);
    if(i != fonts.end())
      return i->second;

    // The web build has no font files on the file system: the bytes were
    // fetched from the web server and handed to the font manager (see
    // setFontData).  The memory has to stay alive as long as the SDL_ttf
    // font objects exist, so it is kept in fontData for the lifetime of the
    // process.
    if(!hasFont(info.name))
      throw std::runtime_error(fmt::format(
        "Error opening font {}: the font data has not been loaded",
        info.name));

    TTF_Font* font = openFont(info.name, info);
    if(!font)
      throw std::runtime_error(fmt::format(
        "Error opening font {}: {}", info.name, SDL_GetError()));

    fonts.insert(std::make_pair(info, font));
    // The fallback family (e.g. the Chinese font) may be registered already.
    attachFallback(info);
    return font;
}


/** @file gui/FontManager.cpp */
