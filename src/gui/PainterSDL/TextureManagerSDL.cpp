/* ---------------------------------------------------------------------- *
 * src/gui/PainterSDL/TextureManagerSDL.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Matthias Braun <matze@braunis.de>
 * Copyright (C) 2025      David Bears <dbear4q@gmail.com>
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

#include "TextureManagerSDL.hpp"

#include <SDL3/SDL.h>      // for SDL_Texture, SDL_CreateTextureFromSurface
#include <stdexcept>

#include "TextureSDL.hpp"  // for TextureSDL

static const Uint8 ALPHA_BARRIER = 100;

TextureManagerSDL::TextureManagerSDL(SDL_Renderer *renderer)
  : renderer(renderer)
{}

TextureManagerSDL::~TextureManagerSDL()
{}

Texture *
TextureManagerSDL::create(SDL_Surface *image) {
  SDL_Texture *texture = SDL_CreateTextureFromSurface(renderer, image);
  if(!texture) {
    throw std::runtime_error(SDL_GetError());
  }
  return new TextureSDL(texture);
}

bool
TextureManagerSDL::replaceTextureContent(Texture *texture, SDL_Surface *image) {
  TextureSDL *t = dynamic_cast<TextureSDL*>(texture);
  if(!t)
    return false;
  SDL_Texture *newTexture = SDL_CreateTextureFromSurface(renderer, image);
  if(!newTexture)
    return false;
  t->setTexture(newTexture);
  return true;
}


/** @file gui/PainterSDL/TextureManagerSDL.cpp */
