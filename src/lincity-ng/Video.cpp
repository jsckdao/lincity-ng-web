/* ---------------------------------------------------------------------- *
 * src/lincity-ng/Video.cpp
 * This file is part of Lincity-NG.
 *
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

#include "Video.hpp"

#include <SDL3/SDL.h>                            // for SDL_Window, SDL_Crea...
#include <fmt/base.h>                            // for println
#include <cstdio>                                // for stderr
#include <optional>                              // for optional
#include <stdexcept>                             // for runtime_error

#include "Config.hpp"                            // for Config, getConfig
#include "config.h"                              // for PACKAGE_NAME, PACKAG...
#include "gui/FontManager.hpp"                   // for FontManager, fontManager
#include "gui/Painter.hpp"                       // for Painter
#include "gui/PainterSDL/PainterSDL.hpp"         // for PainterSDL
#include "gui/PainterSDL/TextureManagerSDL.hpp"  // for TextureManagerSDL
#include "gui/TextureManager.hpp"                // for texture_manager, Tex...
#include "gui/Vector2.hpp"                       // for Vector2

#ifndef DISABLE_GL_MODE
#include <SDL3/SDL_opengl.h>                     // for glDisable, glLoadIde...

#include "gui/PainterGL/PainterGL.hpp"           // for PainterGL
#include "gui/PainterGL/TextureManagerGL.hpp"    // for TextureManagerGL
#endif

SDL_Window* window = NULL;
SDL_Renderer* window_renderer = NULL;
Painter* painter = nullptr;

#ifndef DISABLE_GL_MODE
SDL_GLContext window_context = NULL;
#endif


float getSafeDisplayScale(SDL_Window *window) {
  float scale = SDL_GetWindowDisplayScale(window);
  if(!(scale > 0.f))
    scale = 1.f;
  return scale;
}

Vector2 getVirtualWindowSize(SDL_Window *window) {
  float scale = getSafeDisplayScale(window);
  int width, height;
  SDL_GetWindowSizeInPixels(window, &width, &height);
  return Vector2(width, height) / scale;
}

void videoSizeChanged(int width, int height) {
#ifndef DISABLE_GL_MODE
  if(getConfig()->useOpenGL.get()) {
    /* Reset OpenGL state */
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);

    glClearColor(0, 0, 0, 0);
    glViewport(0, 0, width, height);
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    glOrtho(0, width, height, 0, -1, 1);

    glClear(GL_COLOR_BUFFER_BIT);
  }
#endif
}

void initVideo() {
  Uint32 flags =
    SDL_WINDOW_RESIZABLE |
    SDL_WINDOW_HIGH_PIXEL_DENSITY |
    SDL_WINDOW_OPENGL;

  // The web build renders with SDL's OpenGL ES 2 renderer on top of WebGL.
  //
  // The GL attributes have to be set *before* the window is created and the
  // window has to carry SDL_WINDOW_OPENGL.  Otherwise GLES2_CreateRenderer()
  // notices that the window is not an OpenGL window and calls
  // SDL_ReconfigureWindow(); the emscripten backend of SDL3 does not
  // implement that, so SDL falls back to SDL_RecreateWindow(), which
  // destroys and recreates the canvas element.
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MAJOR_VERSION, 2);
  SDL_GL_SetAttribute(SDL_GL_CONTEXT_MINOR_VERSION, 0);

#ifndef DISABLE_GL_MODE
  if(getConfig()->useOpenGL.get()) {
    flags |= SDL_WINDOW_OPENGL;
    SDL_GL_SetAttribute(SDL_GL_DOUBLEBUFFER, 1);
    SDL_GL_SetAttribute(SDL_GL_RED_SIZE, 1);
    SDL_GL_SetAttribute(SDL_GL_GREEN_SIZE, 1);
    SDL_GL_SetAttribute(SDL_GL_BLUE_SIZE, 1);
    //SDL_GL_SetAttribute(SDL_GL_STENCIL_SIZE, 0);
    //SDL_GL_SetAttribute(SDL_GL_DEPTH_SIZE, 16);
  }
#endif

  // NOTE: fullscreen is deliberately not requested here.  The browser only
  // grants fullscreen from a user gesture, so asking for it while the window
  // is created would fail (and would hide the rest of the page).
#ifdef __EMSCRIPTEN__
  // The browser cannot go fullscreen on demand, so the option is forced off.
  getConfig()->useFullScreen.trySet(false);
#endif

  window = SDL_CreateWindow(PACKAGE_NAME " " PACKAGE_VERSION,
    getConfig()->videoX.get(), getConfig()->videoY.get(), flags);

  if(getConfig()->videoX.isDefault() && getConfig()->videoY.isDefault()) {
    // default window size assumed no scaling before the window is created
    float scale = SDL_GetDisplayContentScale(SDL_GetDisplayForWindow(window));
    if(!scale) {
      fmt::println(stderr, "error: SDL_GetDisplayContentScale: {}",
        SDL_GetError());
      scale = 1.f;
    }
    getConfig()->videoX.trySet(getConfig()->videoX.get() * scale);
    getConfig()->videoY.trySet(getConfig()->videoY.get() * scale);
    SDL_SetWindowSize(window,
      getConfig()->videoX.get(),
      getConfig()->videoY.get()
    );
  }

#ifndef DISABLE_GL_MODE
  if(getConfig()->useOpenGL.get()) {
    window_context = SDL_GL_CreateContext(window);
    SDL_GL_SetSwapInterval(1);

    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);

    glClearColor(0, 0, 0, 0);
    glViewport(0, 0, width, height);
    glMatrixMode(GL_MODELVIEW);
    glLoadIdentity();

    glMatrixMode(GL_PROJECTION);
    glLoadIdentity();
    glOrtho(0, width, height, 0, -1, 1);

    glClear(GL_COLOR_BUFFER_BIT);

    painter = new PainterGL(window);
    std::cout << "\nOpenGL Mode " << width;
    std::cout << "x" << height << "\n";

    texture_manager = new TextureManagerGL();
  }
  else
#endif
  {
    window_renderer = SDL_CreateRenderer(window, "opengles2");
    if(!window_renderer) {
      // fall back to whatever SDL thinks is best
      fmt::println(stderr, "warning: SDL_CreateRenderer(opengles2): {}",
        SDL_GetError());
      window_renderer = SDL_CreateRenderer(window, nullptr);
    }
    if(!window_renderer)
      throw std::runtime_error(fmt::format(
        "failed to create renderer: {}", SDL_GetError()));

    // Without vsync the emscripten main loop degenerates into a
    // setTimeout(0) busy loop that pegs the CPU.
    SDL_SetRenderVSync(window_renderer, 1);

    painter = new PainterSDL(window_renderer);
    texture_manager = new TextureManagerSDL(window_renderer);
  }

  fontManager = new FontManager();
}

void deinitVideo() {
  delete painter;
  delete fontManager;
  delete texture_manager;
}
