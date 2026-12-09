/* ---------------------------------------------------------------------- *
 * src/gui/FontManager.hpp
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

#ifndef __FONTMANAGER_HPP__
#define __FONTMANAGER_HPP__

#include <SDL3/SDL.h>         // for SDL_IOStream
#include <SDL3_ttf/SDL_ttf.h>  // for TTF_Font
#include <cstddef>            // for size_t
#include <cstdint>            // for uint8_t
#include <map>        // for map
#include <string>     // for basic_string, operator<, operator==, operator>
#include <vector>     // for vector

class Style;
class Vector2;

/**
 * @class FontManager
 */
class FontManager
{
public:
  FontManager();
  ~FontManager();

  TTF_Font* getFont(Style style, Vector2 scale);

  /**
   * Register the bytes of a font family (e.g. "sans").
   *
   * The web build does not read the fonts from the file system: they are
   * fetched from the web server and handed over to the font manager, which
   * keeps them for the lifetime of the process (the SDL_ttf font objects
   * read from this memory).
   */
  void setFontData(const std::string& name, const uint8_t* data, size_t len);

  /**
   * True when the bytes are a font that the font manager can use.
   *
   * The host page can hand over the bytes of a font while the game is
   * running (see font_set_cjk() in src/lincity-ng/main.cpp).  The bytes are
   * checked before they are used: a file that is not a font would turn every
   * character of the catalogue into a tofu.
   */
  bool isUsableFont(const uint8_t* data, size_t len) const;

  /** True if the bytes of the given font family are known. */
  bool hasFont(const std::string& name) const;

  /**
   * Register a font family as the fallback of the primary family.
   *
   * The game has exactly one font family ("sans", see src/gui/Style.cpp),
   * and it has no CJK glyphs.  The Chinese font is therefore not a second
   * family but a fallback: SDL_ttf uses it for the glyphs that the primary
   * font does not have (TTF_AddFallbackFont).
   *
   * The bytes of the family have to be known already (see setFontData).
   * Every font that is open already gets the fallback attached, and every
   * font that is opened later gets it as well.  The Chinese font is
   * fetched on demand, so it can arrive after the first font was opened.
   */
  void setFallbackFamily(const std::string& name);

  /** The name of the fallback family (empty when there is none). */
  const std::string& fallbackFamily() const { return fallbackFamily_; }

  /**
   * The number of the code points of a UTF-8 string that neither the
   * primary font nor the fallback font has a glyph for.
   *
   * This is the "no tofu" check of the build: the text of the message
   * catalogue must be renderable.  TTF_FontHasGlyph() only looks at one
   * font object (it does not follow the fallback chain), so the primary
   * font and the fallback are checked separately.
   */
  std::size_t missingGlyphs(const std::string& utf8) const;

private:
  struct FontInfo {
    std::string name;
    float fontsize;
    int hdpi, vdpi;
    int fontstyle;

    bool operator < (const FontInfo& other) const   {
      if(other.name < name)
        return true;
      if(other.name > name)
        return false;
      if(other.fontsize < fontsize)
        return true;
      if(other.fontsize > fontsize)
        return false;
      if(other.hdpi < hdpi)
        return true;
      if(other.hdpi > hdpi)
        return false;
      if(other.vdpi < vdpi)
        return true;
      if(other.vdpi > vdpi)
        return false;
      if(other.fontstyle < fontstyle)
        return true;
      return false;
    }

    bool operator ==(const FontInfo& other) const {
      return
        other.name == name &&
        other.fontsize == fontsize &&
        other.hdpi == hdpi &&
        other.vdpi == vdpi &&
        other.fontstyle == fontstyle;
    }
  };

  typedef std::map<FontInfo, TTF_Font*> Fonts;
  Fonts fonts;

  /**
   * The fallback font of every open font.
   *
   * TTF_AddFallbackFont() does not take the ownership of the fallback
   * font, so they have to be closed here.
   */
  Fonts fallbackFonts;

  /** The name of the fallback family (e.g. "sans-cjk"). */
  std::string fallbackFamily_;

  /** The bytes of the font families that have been fetched. */
  std::map<std::string, std::vector<uint8_t> > fontData;

  /**
   * Open a font of a family with the size, the resolution and the style of
   * the given FontInfo.  Returns nullptr when the family is unknown or the
   * font cannot be opened.
   */
  TTF_Font* openFont(const std::string& family, const FontInfo& info) const;

  /** Open the fallback font of a FontInfo and attach it to its font. */
  void attachFallback(const FontInfo& info);

  /**
   * Give a font the vertical metrics of the primary font of the game.
   *
   * The Chinese font is not a font family of its own, it is the fallback of
   * "sans" (see setFallbackFamily).  SDL3_ttf positions every glyph with
   * the ascent of the font the glyph comes from, and src/gui/Paragraph.cpp
   * composes the lines of a paragraph into a surface that is
   * TTF_GetFontHeight() of the *primary* font high.  A fallback font with
   * other metrics would therefore draw its glyphs below the line of the
   * Latin text of the same line, and the lower strokes would be cut off.
   *
   * This is the C++ version of scripts/match-font-metrics.py: the vertical
   * metrics of the font (the tables hhea and OS/2) are replaced with the
   * metrics of the primary font, scaled from its unitsPerEm to the one of
   * the font.  Nothing else is touched, and the checksum of the tables is
   * not recomputed (FreeType does not check it).
   *
   * The bytes are changed in place.  This happens before they are stored in
   * fontData, because the fonts that are opened later are created from
   * them.
   */
  void matchVerticalMetrics(const std::string& name, std::vector<uint8_t>& data) const;

  /**
   * Close all the fonts that are open.
   *
   * The bytes of a font family can be replaced while the game is running
   * (the host page can hand over a font at any time).  The fonts that are
   * open were created from the old bytes, and SDL_ttf has no way to detach
   * a fallback font from a font, so all of them have to be closed.  They
   * are opened again from the new bytes when they are needed.
   */
  void closeFonts();

  static constexpr int baseDpi = 72;
};

extern FontManager* fontManager;

#endif


/** @file gui/FontManager.hpp */
