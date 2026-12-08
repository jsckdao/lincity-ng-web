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

  /** True if the bytes of the given font family are known. */
  bool hasFont(const std::string& name) const;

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

  /** The bytes of the font families that have been fetched. */
  std::map<std::string, std::vector<uint8_t> > fontData;

  static constexpr int baseDpi = 72;
};

extern FontManager* fontManager;

#endif


/** @file gui/FontManager.hpp */
