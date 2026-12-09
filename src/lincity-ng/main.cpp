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
#include <functional>            // for function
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
#include "gui/Event.hpp"         // for eventRightButtonDowns
#include "gui/Style.hpp"         // for Style
#include "gui/Vector2.hpp"       // for Vector2
#include "util/AssetManager.hpp"  // for assets::init, assets::loadTree, ...
#include "util/UserData.hpp"      // for userdata::scan
#include "util/gettextutil.hpp"  // for _, i18n::loadCatalog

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
 *   2. the message catalogue of the language and the fonts it needs
 *   3. the main menu and everything it references
 *   4. the main menu becomes interactive
 *
 * The steps are asynchronous; the main loop keeps running in between.
 *
 * The catalogue has to be in place before the GUI is parsed: the text of
 * the GUI documents is translated while they are parsed (see
 * src/gui/Paragraph.cpp), so a menu that is built before the catalogue is
 * loaded would be in English.
 */

// The name of the font family of the game.  There is only one (see
// src/gui/Style.cpp), and it has no CJK glyphs.
static const char* const kFontFamily = "sans";

// The Chinese font.  It is only fetched when a Chinese catalogue is used,
// and it is a fallback of the font family above (not a second family):
// SDL_ttf uses it for the glyphs that DejaVu Sans does not have.
static const char* const kCjkFontFamily = "sans-cjk";
static const char* const kCjkFontPath = "fonts/NotoSansSC-Regular.otf";

/*
 * The language the browser asks for.
 *
 * The body of an EM_JS block is plain JavaScript (no C casts!), and the
 * heap view has to be the module scope HEAPU8 (Module.HEAPU8 is a stale
 * snapshot when the memory grows).
 */
EM_JS(int, js_browser_language, (char* buffer, int capacity), {
  var heap = (typeof HEAPU8 !== 'undefined' && HEAPU8) ? HEAPU8 : Module.HEAPU8;
  var lang = 'en';
  try {
    if (globalThis.navigator && globalThis.navigator.language) {
      lang = String(globalThis.navigator.language);
    }
  } catch (e) { }
  var n = 0;
  for (var i = 0; i < lang.length && n + 4 < capacity; i++) {
    var c = lang.charCodeAt(i);
    if (c < 0x80) {
      heap[buffer + n++] = c;
    } else if (c < 0x800) {
      heap[buffer + n++] = 0xC0 | (c >> 6);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    } else {
      heap[buffer + n++] = 0xE0 | (c >> 12);
      heap[buffer + n++] = 0x80 | ((c >> 6) & 0x3F);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    }
  }
  heap[buffer + n] = 0;
  return n;
});

/** The language the browser asks for, e.g. "zh-CN". */
static std::string
browserLanguage() {
  char buffer[64] = {0};
  const int length = js_browser_language(buffer, sizeof(buffer));
  if(length <= 0)
    return "en";
  return std::string(buffer, static_cast<std::size_t>(length));
}

/*
 * The hooks of the host page.
 *
 * The page that embeds the game (or the web component) can set three global
 * variables before the game starts:
 *
 *   globalThis.__lincityCanvasSelector  the CSS selector of the canvas
 *   globalThis.__lincityLanguage        the language of the game
 *   globalThis.__lincityAssetBase       the base URL of the assets
 *
 * They are read with the same pattern as the language of the browser above:
 * an EM_JS function copies the string into a buffer of the caller, so the
 * C++ side never holds a pointer into the memory of JavaScript.  A variable
 * that is not set (or not a string) gives an empty string.
 */

/* The CSS selector of the canvas of the game. */
EM_JS(int, js_canvas_selector, (char* buffer, int capacity), {
  if (capacity <= 0) { return 0; }
  var heap = (typeof HEAPU8 !== 'undefined' && HEAPU8) ? HEAPU8 : Module.HEAPU8;
  var selector = '';
  try {
    if (typeof globalThis.__lincityCanvasSelector === 'string') {
      selector = globalThis.__lincityCanvasSelector;
    }
  } catch (e) { }
  var n = 0;
  for (var i = 0; i < selector.length && n + 4 < capacity; i++) {
    var c = selector.charCodeAt(i);
    if (c < 0x80) {
      heap[buffer + n++] = c;
    } else if (c < 0x800) {
      heap[buffer + n++] = 0xC0 | (c >> 6);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    } else {
      heap[buffer + n++] = 0xE0 | (c >> 12);
      heap[buffer + n++] = 0x80 | ((c >> 6) & 0x3F);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    }
  }
  heap[buffer + n] = 0;
  return n;
});

/* The language the host page asks for, e.g. "zh_CN". */
EM_JS(int, js_language_override, (char* buffer, int capacity), {
  if (capacity <= 0) { return 0; }
  var heap = (typeof HEAPU8 !== 'undefined' && HEAPU8) ? HEAPU8 : Module.HEAPU8;
  var language = '';
  try {
    if (typeof globalThis.__lincityLanguage === 'string') {
      language = globalThis.__lincityLanguage;
    }
  } catch (e) { }
  var n = 0;
  for (var i = 0; i < language.length && n + 4 < capacity; i++) {
    var c = language.charCodeAt(i);
    if (c < 0x80) {
      heap[buffer + n++] = c;
    } else if (c < 0x800) {
      heap[buffer + n++] = 0xC0 | (c >> 6);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    } else {
      heap[buffer + n++] = 0xE0 | (c >> 12);
      heap[buffer + n++] = 0x80 | ((c >> 6) & 0x3F);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    }
  }
  heap[buffer + n] = 0;
  return n;
});

/* The base URL of the assets, e.g. "https://example.org/lincity/assets/". */
EM_JS(int, js_asset_base, (char* buffer, int capacity), {
  if (capacity <= 0) { return 0; }
  var heap = (typeof HEAPU8 !== 'undefined' && HEAPU8) ? HEAPU8 : Module.HEAPU8;
  var base = '';
  try {
    if (typeof globalThis.__lincityAssetBase === 'string') {
      base = globalThis.__lincityAssetBase;
    }
  } catch (e) { }
  var n = 0;
  for (var i = 0; i < base.length && n + 4 < capacity; i++) {
    var c = base.charCodeAt(i);
    if (c < 0x80) {
      heap[buffer + n++] = c;
    } else if (c < 0x800) {
      heap[buffer + n++] = 0xC0 | (c >> 6);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    } else {
      heap[buffer + n++] = 0xE0 | (c >> 12);
      heap[buffer + n++] = 0x80 | ((c >> 6) & 0x3F);
      heap[buffer + n++] = 0x80 | (c & 0x3F);
    }
  }
  heap[buffer + n] = 0;
  return n;
});

/*
 * The font of the host page.
 *
 * The page that embeds the game can set globalThis.__lincityFont to the
 * bytes of a font (a Uint8Array or an ArrayBuffer) before the game starts.
 * The font replaces the Chinese font that is shipped with the game: the
 * built-in one is then not fetched at all.
 *
 * The bytes are copied into a buffer of the caller, so the C++ side never
 * holds a pointer into the memory of JavaScript.
 */

/* The number of the bytes of the font of the host page (0 when there is none). */
EM_JS(int, js_host_font_length, (), {
  try {
    var font = globalThis.__lincityFont;
    if (!font) { return 0; }
    if (font instanceof Uint8Array) { return font.length; }
    if (font instanceof ArrayBuffer) { return font.byteLength; }
    return 0;
  } catch (e) { return 0; }
});

/* Copy the bytes of the font of the host page into the buffer of the caller. */
EM_JS(void, js_host_font_copy, (uint8_t* dst, int cap), {
  if (cap <= 0) { return; }
  var heap = (typeof HEAPU8 !== 'undefined' && HEAPU8) ? HEAPU8 : Module.HEAPU8;
  try {
    var font = globalThis.__lincityFont;
    var bytes = null;
    if (font instanceof Uint8Array) {
      bytes = font;
    } else if (font instanceof ArrayBuffer) {
      bytes = new Uint8Array(font);
    }
    if (!bytes) { return; }
    var n = Math.min(bytes.length, cap);
    for (var i = 0; i < n; i++) {
      heap[dst + i] = bytes[i];
    }
  } catch (e) { }
});

/**
 * A string that an EM_JS function has written into the heap.
 *
 * The length is the return value of the EM_JS function; 0 means that there
 * is no string at all (the global variable is not set or not a string).
 */
static std::string
heapString(int length, const char* buffer) {
  if(length <= 0)
    return "";
  return std::string(buffer, static_cast<std::size_t>(length));
}

/**
 * The CSS selector of the canvas of the game.
 *
 * SDL looks for the canvas with document.querySelector, which does not cross
 * the boundary of a shadow root: the host page has to tell the game where its
 * canvas is.  An empty string means that the default of SDL ("#canvas") is
 * used.
 */
static std::string
canvasSelector() {
  char buffer[256] = {0};
  return heapString(js_canvas_selector(buffer, sizeof(buffer)), buffer);
}

/**
 * The language the host page asks for.
 *
 * An empty string means that the host page does not want a language of its
 * own: the configuration decides then.
 */
static std::string
languageOverride() {
  char buffer[64] = {0};
  return heapString(js_language_override(buffer, sizeof(buffer)), buffer);
}

/**
 * The base URL of the assets.
 *
 * The assets are fetched relative to the document, which is wrong when the
 * game is embedded in a page that lives in another directory.  The host page
 * can set the base URL; without it the assets are in "assets/" next to the
 * document (the trailing slash is added by assets::init()).
 */
static std::string
assetBaseUrl() {
  char buffer[512] = {0};
  const std::string base =
    heapString(js_asset_base(buffer, sizeof(buffer)), buffer);
  if(base.empty())
    return "assets/";
  return base;
}

/**
 * The bytes of the font of the host page.
 *
 * The bytes are empty when the host page does not hand over a font (or when
 * the bytes are not a font that the game can use).  The built-in Chinese
 * font is fetched in that case.
 */
static std::vector<uint8_t>
hostFontBytes() {
  std::vector<uint8_t> bytes;
  const int length = js_host_font_length();
  if(length <= 0)
    return bytes;
  bytes.resize(static_cast<std::size_t>(length));
  js_host_font_copy(bytes.data(), length);
  if(bytes.empty() || !fontManager
    || !fontManager->isUsableFont(bytes.data(), bytes.size())) {
    fmt::println(stderr,
      "warning: the font of the host page is not a font that can be used;"
      " the font of the game is used instead");
    return std::vector<uint8_t>();
  }
  return bytes;
}

/**
 * The name of the catalogue of a language.
 *
 * "zh-CN" becomes "zh_CN", a codeset ("zh_CN.UTF-8") and a modifier
 * ("de_DE@euro") are removed, and the bare language "zh" becomes "zh_CN"
 * (the only Chinese catalogue that is shipped).
 */
static std::string
catalogName(const std::string& language) {
  std::string name = i18n::normalizeLanguage(language);
  if(name == "zh")
    name = "zh_CN";
  else if(name == "zh_TW" || name == "zh_HK" || name == "zh_MO"
    || name == "zh_Hant") {
    // The browser reports the traditional Chinese of Taiwan, of Hong Kong
    // and of Macau (and the script itself): they all use the traditional
    // characters, so they get the traditional Chinese catalogue.
    name = "zh_TW";
  }
  // English is the language of the msgids: no catalogue is needed for it.
  if(name == "en" || name.compare(0, 3, "en_") == 0)
    name = "en";
  return name;
}

/** True when the language needs a font that DejaVu Sans does not have. */
static bool
needsCjkFont(const std::string& language) {
  // Chinese, Japanese and Korean: DejaVu Sans has neither the hanzi, nor the
  // kana, nor the hangul.  The CJK font is a fallback of "sans" and is only
  // fetched for these languages (see loadLanguage below).
  return language == "zh" || language.compare(0, 3, "zh_") == 0
    || language == "ja" || language.compare(0, 3, "ja_") == 0
    || language == "ko" || language.compare(0, 3, "ko_") == 0;
}

/**
 * The name of the catalogue of a language.
 *
 * This is catalogName() (the codeset and the modifier are removed, "zh"
 * becomes "zh_CN" and "en_US" becomes "en") plus the fallback to the
 * catalogue of the language without its region: the catalogue of a language
 * can be named after its region ("de_DE"), while the catalogue that is
 * shipped is named after the language alone ("de").  The browser reports
 * "de-DE", so the region has to be dropped when there is no catalogue for
 * it.  The fallback is resolved here, before the catalogue is requested, so
 * that only one catalogue is fetched.
 */
static std::string
resolveCatalog(const std::string& language) {
  std::string catalog = catalogName(language);
  if(catalog != "en" && catalog != "C") {
    const std::string::size_type regionPos = catalog.find('_');
    if(regionPos != std::string::npos) {
      const std::string bare = catalog.substr(0, regionPos);
      if(!assets::exists("locale/" + catalog + ".json")
        && assets::exists("locale/" + bare + ".json"))
        catalog = bare;
    }
  }
  return catalog;
}

/**
 * The language the game starts with.
 *
 * The host page wins: it can ask for a language of its own (the web
 * component has a "lang" attribute).  Then the configuration wins.
 * "autodetect" asks the browser, and the answer is normalised to the name of
 * a catalogue.
 */
static std::string
detectLanguage() {
  // The host page can force the language of the game.  It is only taken
  // when there is a catalogue for it (English needs none), so that an
  // unknown language does not leave the game in a language it cannot get
  // out of.
  const std::string forced = languageOverride();
  if(!forced.empty() && forced != "autodetect") {
    const std::string name = resolveCatalog(forced);
    if(name == "en" || assets::exists("locale/" + name + ".json")) {
      // The configuration gets the language that is really in use, so that
      // the options menu shows it.
      getConfig()->language.set(name);
      return name;
    }
    // An unknown language: fall through to the configuration.
  }

  const std::string wanted = getConfig()->language.get();
  if(!wanted.empty() && wanted != "autodetect")
    return wanted;
  return catalogName(browserLanguage());
}

/**
 * Load the message catalogue of a language.
 *
 * The catalogue and the fonts it needs are fetched from the web server.
 * done() runs when everything is there (in the main loop).
 *
 * The font of the host page replaces the Chinese font that is shipped with
 * the game: when the host page hands over a font, the built-in one is not
 * fetched at all.
 */
static void
loadLanguage(const std::string& language, std::function<void()> done) {
  const std::string catalog = resolveCatalog(language);

  const std::string localePath = "locale/" + catalog + ".json";
  const bool wantCatalog = (catalog != "en" && catalog != "C")
    && assets::exists(localePath);
  const bool wantCjk = wantCatalog && needsCjkFont(catalog);

  // The font of the host page (if it has one) is used instead of the
  // built-in Chinese font.
  std::vector<uint8_t> hostFont;
  if(wantCjk)
    hostFont = hostFontBytes();

  std::vector<std::string> needed;
  if(wantCatalog) needed.push_back(localePath);
  if(wantCjk && hostFont.empty()) needed.push_back(kCjkFontPath);

  if(!hostFont.empty()) {
    // The font is a fallback of the font family of the game (not a second
    // family): SDL_ttf uses it for the glyphs that DejaVu Sans does not
    // have.
    fontManager->setFontData(kCjkFontFamily, hostFont.data(), hostFont.size());
    fontManager->setFallbackFamily(kCjkFontFamily);
    fmt::println(stderr,
      "info: the font of the host page is used for the {} catalogue", catalog);
  }

  if(needed.empty()) {
    i18n::clearCatalog();
    done();
    return;
  }

  const bool useHostFont = !hostFont.empty();
  assets::whenAll(needed,
    [needed, wantCatalog, wantCjk, useHostFont, localePath, done]() {
    if(wantCatalog) {
      const std::vector<uint8_t>* bytes = assets::get(localePath);
      if(bytes) {
        if(!i18n::loadCatalog(
          reinterpret_cast<const char*>(bytes->data()), bytes->size()))
        {
          fmt::println(stderr,
            "error: the message catalogue {} could not be loaded: {}",
            localePath, i18n::error());
        }
      }
      else {
        fmt::println(stderr,
          "error: the message catalogue {} could not be fetched", localePath);
      }
      // The catalogue copied the strings into its own pool.
      assets::release(localePath);
    }
    if(wantCjk && !useHostFont) {
      const std::vector<uint8_t>* bytes = assets::get(kCjkFontPath);
      if(bytes) {
        fontManager->setFontData(kCjkFontFamily, bytes->data(), bytes->size());
        // The fonts that are open already get the fallback as well: the
        // Chinese font can arrive after the first font was opened.
        fontManager->setFallbackFamily(kCjkFontFamily);
      }
      else {
        fmt::println(stderr,
          "error: the font {} could not be loaded", kCjkFontPath);
      }
    }
    done();
  });
}

static void
bootstrap() {
  // The assets can be in a directory of their own: the host page can set
  // the base URL of the assets (the game is not necessarily next to the
  // document that embeds it).
  assets::init(assetBaseUrl());
  assets::setFsRoot(getConfig()->appDataDir.get().generic_string());

  // The game has exactly one font family ("sans", see src/gui/Style.cpp);
  // the file of a font family is fonts/<family>.ttf.
  const std::string fontFamily = kFontFamily;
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

    // The language: the configuration wins, "autodetect" asks the browser.
    const std::string language = detectLanguage();
    fmt::println(stderr, "info: the language is {}", language);

    // The catalogue has to be loaded before the GUI is parsed.
    loadLanguage(language, []() {
      assets::loadTree("gui/mainmenu.xml", []() {
        theMenu = new MainMenu(window);
        theMenu->loadGui();
        theMenu->init();
        fmt::println(stderr, "info: the main menu is ready");
        assets::notifyUiReady();
      });
    });
  });
}

/*
 * The language of the game.
 *
 * The desktop build selects the language with setlocale() and
 * bindtextdomain().  The web build has no gettext runtime: the language is
 * the name of the message catalogue that is loaded, and the catalogue is
 * fetched from the web server (see loadLanguage() above).
 */
void
setLang(const std::string& lang, std::function<void()> done) {
  // Really swap the catalogue.  The GUI is not rebuilt here: the text of the
  // GUI documents is translated while they are parsed (see
  // src/gui/Paragraph.cpp), so the caller has to rebuild the GUI to see the
  // new language.  The configuration keeps the new language, so a reload of
  // the page starts in it.
  const std::string name = (lang == "autodetect")
    ? catalogName(browserLanguage()) : lang;
  loadLanguage(name, [done]() {
    if(done)
      done();
  });
}

// This tries to get the same language that as gettext.
std::string
getLang() {
  // The name of the message catalogue that is loaded.  "C" is the name of
  // the C locale of gettext: it means that there is no translation, and the
  // help documents fall back to English (see HelpWindow::getHelpFile).
  const std::string& language = i18n::language();
  if(language.empty() || language == "C")
    return "C";
  return language;
}

/*
 * The language the game is running in.
 *
 * This is the catalogue that is loaded.  When there is no catalogue the game
 * is in English: English is the language of the msgids, and a language whose
 * catalogue is missing falls back to it as well (see loadLanguage()).
 */
std::string
getEffectiveLanguage() {
  const std::string loaded = getLang();
  if(loaded != "C")
    return loaded;
  return "en";
}

/*
 * The number of the characters of a UTF-8 string that the font of the game
 * cannot draw.
 *
 * The verification script calls this from JavaScript to prove that the
 * Chinese text of the message catalogue is renderable (no tofu).  The
 * string has to be marshalled into the heap of the module by the caller
 * (Module.stringToNewUTF8) and freed afterwards.
 */
extern "C" EMSCRIPTEN_KEEPALIVE int
font_missing_glyphs(const char* utf8) {
  if(!utf8 || !fontManager)
    return -1;
  return static_cast<int>(
    fontManager->missingGlyphs(std::string(utf8)));
}

/*
 * The number of rows by which the surface that TTF_RenderText_Blended()
 * produces for a UTF-8 string is taller than the line height of its font.
 *
 * src/gui/Paragraph.cpp composes the lines of a paragraph into a surface
 * that is TTF_GetFontHeight() of the font high, so a span surface that is
 * taller than that is clipped at the bottom.  That happened with the Chinese
 * text: SDL3_ttf positions every glyph with the ascent of its own font, and
 * the ascent of the fallback font was larger than the one of "sans", so the
 * characters hung below the line box and their lower strokes were cut off
 * (the metrics of the two fonts are matched by
 * scripts/match-font-metrics.py).
 *
 * 0 or a negative number means the string fits, -1 that it could not be
 * rendered at all.  The verification script calls this for every message of
 * the catalogue.
 */
extern "C" EMSCRIPTEN_KEEPALIVE int
font_span_overflow(const char* utf8) {
  if(!utf8 || !fontManager)
    return -1;
  Style style;
  TTF_Font* font = fontManager->getFont(style, Vector2(1, 1));
  if(!font)
    return -1;
  SDL_Surface* surface = TTF_RenderText_Blended(font, utf8, 0,
    SDL_Color{255, 255, 255, 255});
  if(!surface)
    return -1;
  const int overflow = surface->h - TTF_GetFontHeight(font);
  SDL_DestroySurface(surface);
  return overflow;
}

/*
 * Hand over the bytes of a font while the game is running.
 *
 * The font is the fallback of the font family of the game (the same role as
 * the Chinese font that is shipped with the game): SDL_ttf uses it for the
 * glyphs that DejaVu Sans does not have.  The vertical metrics of the font
 * are matched with the ones of the primary font (see FontManager), otherwise
 * the CJK characters would hang below the line of the Latin text.
 *
 * The return value is 0 when the font was accepted, -1 when the bytes are
 * not a font that can be used and -2 when the game has no font manager yet.
 */
extern "C" EMSCRIPTEN_KEEPALIVE int
font_set_cjk(const uint8_t* data, int len) {
  if(!fontManager)
    return -2;
  if(!data || len <= 0) {
    fmt::println(stderr, "error: the font of the host page is empty");
    return -1;
  }
  const std::size_t length = static_cast<std::size_t>(len);
  if(!fontManager->isUsableFont(data, length)) {
    fmt::println(stderr,
      "error: the bytes of the host page are not a font that can be used");
    return -1;
  }
  try {
    fontManager->setFontData(kCjkFontFamily, data, length);
  }
  catch(const std::exception& err) {
    fmt::println(stderr,
      "error: the font of the host page could not be used: {}", err.what());
    return -1;
  }
  // The fonts that are open already get the fallback as well (and the fonts
  // that were made from the old bytes are closed and opened again).
  fontManager->setFallbackFamily(kCjkFontFamily);
  // The text that is on the screen was rendered with the old font: it has
  // to be rendered again.
  if(theMenu)
    theMenu->requestFontRelayout();
  return 0;
}

/*
 * Switch the language of the game while it is running.
 *
 * The catalogue of the language is fetched from the web server and swapped
 * in when it arrives.  The GUI is parsed again afterwards: the text of the
 * GUI documents is translated while they are parsed (see
 * src/gui/Paragraph.cpp), so a rebuild is needed to see the new language.
 *
 * "autodetect" asks the browser for its language.
 *
 * The return value is 0 when the language was accepted and -1 when there was
 * no language at all.
 */
extern "C" EMSCRIPTEN_KEEPALIVE int
language_set(const char* lang) {
  if(!lang) {
    fmt::println(stderr, "error: there is no language to switch to");
    return -1;
  }
  // "autodetect" asks the browser for its language (the same as in the
  // options menu of the game).
  const std::string name = (std::string(lang) == "autodetect")
    ? catalogName(browserLanguage()) : std::string(lang);
  // The options menu of the game shows the language that is in use.
  getConfig()->language.trySet(name);
  setLang(name, []() {
    // The GUI must not be rebuilt in the middle of the event dispatch of the
    // menu: the rebuild happens at the beginning of the next frame (see
    // MainMenu::frame()).
    if(theMenu)
      theMenu->requestGuiRebuild();
  });
  return 0;
}

/*
 * The number of right mouse button presses/releases that reached the game.
 * The verification script uses them to check that the browser delivers the
 * right button to the game and that the context menu of the page does not
 * swallow the release.
 */
extern "C" EMSCRIPTEN_KEEPALIVE unsigned long
event_right_button_downs() {
  return eventRightButtonDowns();
}

extern "C" EMSCRIPTEN_KEEPALIVE unsigned long
event_right_button_ups() {
  return eventRightButtonUps();
}

/**
 * Change the size of the game while it is running.
 *
 * The embedding page (or the web component) can change the size of the
 * game: SDL resizes the canvas of the page and the game lays its interface
 * out again (the events SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED and
 * SDL_EVENT_WINDOW_RESIZED are handled in MainMenu.cpp and in Game.cpp).
 *
 * The new size is stored in the configuration, like a resolution that the
 * user has chosen in the options menu of the game.
 *
 * NOTE: the canvas of the page must not have a fixed CSS size.  SDL3
 * measures the canvas with getBoundingClientRect() to find out whether the
 * page or SDL controls the size: when the page controls it (a canvas with a
 * CSS width or height), the size of the drawing surface follows the page
 * and this call only changes the buffer behind it.
 */
extern "C" EMSCRIPTEN_KEEPALIVE void
video_set_size(int width, int height) {
  if(width <= 0 || height <= 0) {
    fmt::println(stderr,
      "error: the size of the game must be positive: {}x{}", width, height);
    return;
  }
  if(!window) {
    fmt::println(stderr, "error: the game has no window yet");
    return;
  }
  SDL_SetWindowSize(window, width, height);
  fmt::println(stderr, "info: the size of the game is now {}x{}", width, height);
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
  // The canvas of the game: the host page can tell the game where its
  // canvas is.  SDL looks for it with document.querySelector, which does not
  // cross the boundary of a shadow root, so the canvas of the web component
  // has to be found with a selector.  The hint has to be set before the
  // window is created (see initVideo below).
  const std::string selector = canvasSelector();
  if(!selector.empty())
    SDL_SetHint(SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR, selector.c_str());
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
