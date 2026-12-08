/* ---------------------------------------------------------------------- *
 * src/lincity-ng/main.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Matthias Braun <matze@braunis.de>
 * Copyright (C) 2024-2025 David Bears <dbear4q@gmail.com>
 * Copyright (C) 2026      Marc Young <myoung008@gmail.com>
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

#include "main.hpp"

#include <SDL3/SDL.h>            // for SDL_GetError, SDL_SetHint, SDL_HINT_...
#include <SDL3_ttf/SDL_ttf.h>    // for TTF_Init, TTF_Quit
#include <fmt/base.h>            // for println
#include <fmt/format.h>          // for format
#include <libxml/xmlversion.h>   // for LIBXML_VERSION, LIBXML_TEST_VERSION
#include <cstdio>                // for stderr
#include <filesystem>            // for path, operator/
#include <memory>                // for unique_ptr
#include <optional>              // for optional, nullopt, nullopt_t
#include <stdexcept>             // for runtime_error
#include <string>                // for basic_string, string, operator!=

#include "Config.hpp"            // for Config, getConfig
#include "MainLincity.hpp"       // for initLincity
#include "MainMenu.hpp"          // for MainMenu
#include "Sound.hpp"             // for Sound
#include "Video.hpp"             // for deinitVideo, initVideo, window
#include "config.h"              // for HAVE_NL_MSG_CAT_CNTR, PACKAGE_NAME, ...
#include "util/gettextutil.hpp"  // for _

#if LIBXML_VERSION < 21400
#include <libxml/parser.h>                       // for xmlInitParser, xmlCl...
#endif

#ifndef DISABLE_GL_MODE
#include <SDL3/SDL_opengl.h>                     // for glDisable, glLoadIde...

#include "gui/PainterGL/PainterGL.hpp"           // for PainterGL
#include "gui/PainterGL/TextureManagerGL.hpp"    // for TextureManagerGL
#endif

#ifndef DEBUG
#include <exception>                             // for exception
#endif

extern Config *configPtr;

// bool restart = false;
const char *appdatadir;

/*
 * WEB BUILD: there is no gettext runtime, so the language is not selected
 * through the environment.  P4 introduces a runtime message catalogue and
 * rewires these two functions to it.
 */
void
setLang(const std::string& lang) {
  (void)lang;
}

// This tries to get the same language that as gettext.
std::string
getLang() {
  return "C";
}

int
main(int argc, char** argv) {
  // initialize XML parser early because it is needed for parsing the config
  LIBXML_TEST_VERSION;
#if LIBXML_VERSION < 21400
  xmlInitParser();
#endif

  // parse config and command line
  configPtr = new Config();
  getConfig()->init(argc, argv);

  // NOTE: the desktop build selects the language here (setlocale() +
  // bindtextdomain()).  The web build has no gettext runtime, so the
  // language is handled by the runtime message catalogue (P4).

  // show versions or help message if requested
  if(getConfig()->showVersion.get()) {
    fmt::println(PRETTY_NAME_VERSION);
    return 0;
  }
  if(getConfig()->showHelp.get()) {
    Config::printHelp(argv[0]);
    return 0;
  }

  // print welcome message
  fmt::println(stderr, _("starting {} ..."), PRETTY_NAME_VERSION);

  // initialize resources
  constexpr Uint32 sdlSubsystems =
    SDL_INIT_AUDIO |
    SDL_INIT_VIDEO |
    SDL_INIT_EVENTS;
  if( !SDL_Init(sdlSubsystems))
    throw std::runtime_error(fmt::format(
      "failed to initialize SDL: {}", SDL_GetError()));
  if( !TTF_Init())
    throw std::runtime_error(fmt::format(
      "failed to initialize SDL_ttf: {}", SDL_GetError()));
  SDL_SetHint(SDL_HINT_APP_NAME, PRETTY_NAME);
  SDL_SetHint(SDL_HINT_MOUSE_FOCUS_CLICKTHROUGH, "1");
  initVideo();
  initLincity();
  std::unique_ptr<Sound> sound(new Sound());

  // enter main loop
  MainMenu(window).run();

  // save the configuration
  getConfig()->save();

  // clean up
  deinitVideo();
  TTF_Quit();
  SDL_Quit();
#if LIBXML_VERSION < 20911
  xmlCleanupParser();
#endif

  return 0;
}


/** @file lincity-ng/main.cpp */
