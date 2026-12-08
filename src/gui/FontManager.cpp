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
#include <stdexcept>              // for runtime_error
#include <utility>                // for pair, make_pair
#include <fmt/format.h>

#include "Style.hpp"              // for Style
#include "Vector2.hpp"

FontManager* fontManager = 0;

FontManager::FontManager()
{
}

FontManager::~FontManager()
{
    for(Fonts::iterator i = fonts.begin(); i != fonts.end(); ++i)
        TTF_CloseFont(i->second);
    // The fallback fonts are not owned by the fonts they belong to: SDL_ttf
    // does not close them, so they have to be closed here.
    for(Fonts::iterator i = fallbackFonts.begin(); i != fallbackFonts.end(); ++i)
        TTF_CloseFont(i->second);
}

void
FontManager::setFontData(const std::string& name, const uint8_t* data, size_t len) {
    if(!data || len == 0)
      throw std::runtime_error(fmt::format(
        "FontManager::setFontData: no data for the font {}", name));
    fontData[name] = std::vector<uint8_t>(data, data + len);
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
