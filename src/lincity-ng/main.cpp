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
#include <vector>                // for vector

#ifdef __EMSCRIPTEN__
#include <emscripten.h>         // for emscripten_set_main_loop, ...
#include <emscripten/emscripten.h>  // for EMSCRIPTEN_KEEPALIVE
#endif

#include "Config.hpp"            // for Config, getConfig
#include "MainLincity.hpp"       // for initLincity
#include "MainMenu.hpp"          // for MainMenu
#include "Sound.hpp"             // for Sound
#include "Video.hpp"             // for deinitVideo, initVideo, window
#include "config.h"              // for HAVE_NL_MSG_CAT_CNTR, PACKAGE_NAME, ...
#include "gui/FontManager.hpp"   // for fontManager
#include "util/AssetManager.hpp"  // for assets::init, assets::loadTree, ...
#include "util/UserData.hpp"      // for userdata::scan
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
 * The main menu owns the main loop.  It is kept in a global pointer so
 * that the emscripten main loop callback can reach it.
 */
static MainMenu* theMenu = nullptr;

/*
 * One frame of the main loop.  Called by emscripten_set_main_loop() (i.e.
 * by requestAnimationFrame) in the browser.
 */
static void
app_frame() {
  // Publish the list of the files in the user data directory (the
  // savegames and the configuration).  The list is only pushed when it
  // changed, so this is cheap.
  userdata::scan();

  // Run the completion callbacks of the asset layer.  They may create GUI
  // components, so they have to run in the main loop and not in the middle
  // of a fetch callback.
  assets::tick();

  if(!theMenu) {
    // BOOT: the manifest, the font and the main menu are still being
    // fetched from the web server.  The main loop must not block, so the
    // event queue is pumped and the browser stays responsive.
    SDL_Event event;
    while(SDL_PollEvent(&event)) {
      if(event.type == SDL_EVENT_QUIT) {
        getConfig()->save();
#ifdef __EMSCRIPTEN__
        emscripten_cancel_main_loop();
#endif
        return;
      }
    }
    return;
  }

  try {
    theMenu->frame();
  }
  catch(const std::exception& e) {
    // An exception in the game loop would tear down the whole wasm module
    // and leave a black canvas behind.  Report it and stop the loop
    // instead; the page stays usable.
    fmt::println(stderr, "error: unhandled exception in the main loop: {}", e.what());
#ifdef __EMSCRIPTEN__
    emscripten_cancel_main_loop();
#endif
    return;
  }

  // There is no "quit the process" in a browser.  Save the configuration and
  // stop the main loop; the page stays alive.
  if(theMenu->wantsQuit()) {
    getConfig()->save();
#ifdef __EMSCRIPTEN__
    emscripten_cancel_main_loop();
#endif
  }
}

/*
 * Save the game and the configuration.
 *
 * This is called by the page shell when the page is hidden or closed (see
 * the unload handlers of scripts/web/index.html): the automatic
 * persistence of IDBFS uses a timer, and a timer does not fire any more
 * when the page goes away.  The game is saved here and the file system is
 * synchronised with IndexedDB by the caller.
 *
 * The function has to be safe to call at any time: the main menu does not
 * exist yet before the game has started, and the configuration is created
 * in main().
 */
extern "C" EMSCRIPTEN_KEEPALIVE void
persist_flush() {
  if(theMenu)
    theMenu->autosave();
  if(configPtr) {
    try {
      configPtr->save();
    }
    catch(const std::exception& err) {
      fmt::println(stderr,
        "warning: could not save the configuration: {}", err.what());
    }
    catch(...) {
      fmt::println(stderr, "warning: could not save the configuration");
    }
  }
}

/*
 * The bootstrap sequence of the web build.
 *
 * The runtime resources are not in the wasm file system: they are fetched
 * from the web server while the game is running.  The order is:
 *
 *   1. the manifest (assets.idx) and the font
 *   2. the main menu and everything it references
 *   3. the main menu becomes interactive
 *
 * The steps are asynchronous; the main loop keeps running in between.
 */
static void
bootstrap() {
  assets::init("assets/");
  assets::setFsRoot(getConfig()->appDataDir.get().generic_string());

  // The game has exactly one font family ("sans", see src/gui/Style.cpp);
  // the file of a font family is fonts/<family>.ttf.
  const std::string fontFamily = "sans";
  const std::string fontPath = "fonts/" + fontFamily + ".ttf";

  assets::whenAll({"assets.idx", fontPath}, [fontFamily, fontPath]() {
    // The font has to be in memory before any component that uses a font
    // is created.
    const std::vector<uint8_t>* font = assets::get(fontPath);
    if(font) {
      fontManager->setFontData(fontFamily, font->data(), font->size());
    }
    else {
      fmt::println(stderr,
        "error: the font {} could not be loaded", fontPath);
    }

    // The sound effects are fetched on demand.  The manifest of the sounds
    // is fetched now (it is small), the sound files themselves when they
    // are needed.
    if(Sound* sound = getSound()) {
      sound->loadAssets();
    }

    assets::loadTree("gui/mainmenu.xml", []() {
      theMenu = new MainMenu(window);
      theMenu->loadGui();
      theMenu->init();
      fmt::println(stderr, "info: the main menu is ready");
      assets::notifyUiReady();
    });
  });
}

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
  // NOTE: the Sound object is intentionally never destroyed.  In the browser
  // there is no process exit, and main() never returns (see below), so the
  // destructor would never run anyway.
  static Sound* const sound = new Sound();
  (void)sound;

  // The main menu is leaked on purpose, for the same reason as the Sound
  // object above.
  //
  // The main menu itself is not created here: its XML and all the images
  // it uses are fetched from the web server first (see bootstrap()).
  bootstrap();

#ifdef __EMSCRIPTEN__
  // The web build is frame driven: emscripten_set_main_loop() schedules
  // app_frame() via requestAnimationFrame (fps == 0).
  //
  // The third argument (simulate_infinite_loop) is 1, so the call never
  // returns: emscripten unwinds the stack with a JS exception, which means
  // that neither the cleanup code below nor any destructor runs.  That is
  // exactly what we want -- tearing down SDL/TTF/the window while the game
  // is still running would break the game.
  emscripten_set_main_loop(app_frame, 0, 1);
  fmt::println(stderr, "error: the main loop was cancelled unexpectedly");
  return 1;
#else
  // The native build is not supported any more, but keep a simple
  // frame-by-frame loop for debugging.
  while(!theMenu->wantsQuit()) {
    app_frame();
  }
  getConfig()->save();
  deinitVideo();
  TTF_Quit();
  SDL_Quit();
#if LIBXML_VERSION < 20911
  xmlCleanupParser();
#endif
  return 0;
#endif
}


/** @file lincity-ng/main.cpp */
