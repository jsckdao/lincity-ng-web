/* ---------------------------------------------------------------------- *
 * src/lincity-ng/MainMenu.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Matthias Braun <matze@braunis.de>
 * Copyright (C) 2025-2026 David Bears <dbear4q@gmail.com>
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

#include "MainMenu.hpp"

#include <SDL3/SDL.h>               // for SDL_EventType, Uint32, SDL_GetTic...
#include <fmt/format.h>             // for format
#include <algorithm>                // for min, sort
#include <array>                    // for array
#include <cassert>                  // for assert
#include <chrono>                   // for time_point, operator<
#include <cstdio>                   // for size_t, fprintf, stderr
#include <cstdlib>                  // for abs
#include <functional>               // for _Placeholder, function, _1, bind, _2
#include <fstream>                  // for ofstream
#include <initializer_list>         // for initializer_list
#include <iomanip>                  // for operator<<, setfill, setw
#include <iostream>                 // for basic_ostream, operator<<, basic_...
#include <optional>                 // for optional
#include <sstream>                  // for basic_stringstream
#include <stdexcept>                // for invalid_argument, out_of_range
#include <string>                   // for basic_string, char_traits, operat...
#include <utility>                  // for pair, move
#include <vector>                   // for vector

#include "Config.hpp"               // for Config, getConfig
#include "Game.hpp"                 // for Game
#include "GameView.hpp"             // for GameView (tile pipeline)
#include "MainLincity.hpp"          // for loadCityNG, saveCityNG
#include "Sound.hpp"                // for Sound, getSound, MusicTransport, song
#include "Util.hpp"                 // for getCheckButton, getButton, getPar...
#include "Video.hpp"                // for painter, getVirtualWindowSize, vi...
#include "config.h"                 // for PACKAGE_NAME
#include "gui/Button.hpp"           // for Button
#include "gui/CheckButton.hpp"      // for CheckButton
#include "gui/Component.hpp"        // for Component
#include "gui/ComponentLoader.hpp"  // for loadGUIFile
#include "gui/Desktop.hpp"          // for Desktop
#include "gui/DialogBuilder.hpp"    // for DialogBuilder
#include "gui/Event.hpp"            // for Event
#include "gui/Painter.hpp"          // for Painter
#include "gui/Paragraph.hpp"        // for Paragraph
#include "gui/Signal.hpp"           // for Signal
#include "gui/SwitchComponent.hpp"  // for SwitchComponent
#include "gui/Vector2.hpp"          // for Vector2
#include "gui/WindowManager.hpp"    // for WindowManager
#include "lincity/init_game.hpp"    // for _CitySettings, city_settings, new...
#include "lincity/lintypes.hpp"     // for NUMOF_DAYS_IN_MONTH
#include "lincity/stats.hpp"        // for Stat, Stats
#include "lincity/world.hpp"        // for World
#include "main.hpp"                 // for setLang
#include "util/AssetManager.hpp"    // for assets::loadTree
#include "util/gettextutil.hpp"     // for _
#include "util/ptrutil.hpp"         // for dynamic_unique_cast

using namespace std::placeholders;
using namespace std::string_literals;

#if ENABLE_NLS
/**
 * The name of the language in the options menu.
 *
 * The configuration can ask the browser for the language ("autodetect"), but
 * then the user wants to see which language the game is really running in.
 */
static std::string
languageDisplayName(const std::string& configured) {
  const std::string effective = getEffectiveLanguage();
  if(configured == "autodetect" && effective != "autodetect")
    return configured + " (" + effective + ")";
  return configured;
}
#endif

MainMenu::MainMenu(SDL_Window* _window)
    : window(_window)
{
}

MainMenu::~MainMenu()
{
  // Tell the asynchronous callbacks that the main menu is gone.
  if(alive) {
    *alive = false;
  }
}

/*
 * The GUI of the main menu.
 *
 * The web build fetches the XML documents and the images from the web
 * server, so this may only be called when the main menu has been fetched
 * (see assets::loadTree()).
 */
void
MainMenu::loadGui() {
  loadMainMenu();
  loadNewGameMenu();
  loadLoadGameMenu();
  loadSaveGameMenu();
  loadCreditsMenu();
  loadOptionsMenu();
  switchMenu(mainMenu);
}

void
MainMenu::loadMainMenu() {
  menu = dynamic_unique_cast<Desktop>(loadGUIFile("gui/mainmenu.xml"));
  menuSwitch = dynamic_cast<SwitchComponent *>(
    menu->findComponent("menu-switch"));
  assert(menuSwitch);

  mainMenu = menuSwitch->findComponent("main-menu");
  // connect signals
  Button* quitButton = getButton(*mainMenu, "QuitButton");
  quitButton->clicked.connect(std::bind(&MainMenu::quitButtonClicked, this, _1));
  Button* continueButton = getButton(*mainMenu, "ContinueButton");
  continueButton->clicked.connect(std::bind(&MainMenu::continueButtonClicked, this, _1));
  Button* newGameButton = getButton(*mainMenu, "NewGameButton");
  newGameButton->clicked.connect(std::bind(&MainMenu::newGameButtonClicked, this, _1));
  Button* loadGameButton = getButton(*mainMenu, "LoadButton");
  loadGameButton->clicked.connect(std::bind(&MainMenu::loadGameButtonClicked, this, _1));
  Button* saveGameButton = getButton(*mainMenu, "SaveButton");
  saveGameButton->clicked.connect(std::bind(&MainMenu::saveGameButtonClicked, this, _1));
  Button* creditsButton = getButton(*mainMenu, "CreditsButton");
  creditsButton->clicked.connect(std::bind(&MainMenu::creditsButtonClicked, this, _1));
  Button* optionsButton = getButton(*mainMenu, "OptionsButton");
  optionsButton->clicked.connect(std::bind(&MainMenu::optionsButtonClicked, this, _1));
}

void
MainMenu::updateNewGameMenu() {
  std::filesystem::path scenarioDir = getConfig()->appDataDir.get() / "opening";
  CheckButton *button;

  button = getCheckButton(*newGameMenu, "File0");
  loadFiles.insert_or_assign(button, scenarioDir / "good_times.scn.gz");
  button->setCaptionText(_("Good Times"));

  button = getCheckButton(*newGameMenu, "File1");
  loadFiles.insert_or_assign(button, scenarioDir / "bad_times.scn.gz");
  button->setCaptionText(_("Bad Times"));

  button = getCheckButton(*newGameMenu, "File2");
  loadFiles.insert_or_assign(button, scenarioDir / "extreme_arid.scn.gz");
  button->setCaptionText(_("Extreme Arid"));

  button = getCheckButton(*newGameMenu, "File3");
  loadFiles.insert_or_assign(button, scenarioDir / "extreme_wetland.scn.gz");
  button->setCaptionText(_("Extreme Wetland"));

  button = getCheckButton(*newGameMenu, "File4");
  loadFiles.insert_or_assign(button, scenarioDir / "Beach.scn.gz");
  button->setCaptionText(_("Beach"));

  button = getCheckButton(*newGameMenu, "File5");
  loadFiles.insert_or_assign(button, scenarioDir / "Rocket_98.scn.gz");
  button->setCaptionText(_("Rocket 98"));
}

void MainMenu::updateLoadSaveMenus() {
  static const int buttonCount = 6;
  static const std::array<std::string, buttonCount> buttonNames = {
    "File0", "File1", "File2", "File3", "File4", "File5"
  };
  std::array<std::filesystem::file_time_type, buttonCount> fileTimes;
  for(auto& t : fileTimes) t = std::filesystem::file_time_type::min();

  for(const std::string& name : buttonNames) {
    getCheckButton(*loadGameMenu, name)->setCaptionText(_("empty"));
    getCheckButton(*saveGameMenu, name)->setCaptionText(_("empty"));
  }

  std::filesystem::path dir = getConfig()->userDataDir.get();
  for(auto& dirEnt : std::filesystem::directory_iterator(dir)) {
    std::string fName = dirEnt.path().filename().string();
    if(fName.substr(1, 1) != "_") continue;
    unsigned long i = 0;
    try { i = std::stoul(fName.substr(0,1)) - 1; }
      catch(const std::invalid_argument& ex) { continue; }
      catch(const std::out_of_range& ex) { continue; }
    if(i >= buttonCount) continue;
    if(!dirEnt.is_regular_file()) continue;
    if(dirEnt.last_write_time() < fileTimes[i]) continue;

    CheckButton *button = getCheckButton(*loadGameMenu, buttonNames[i]);
    loadFiles.insert_or_assign(button, dirEnt.path());
    button->setCaptionText(fName.c_str());
    getCheckButton(*saveGameMenu, buttonNames[i])
      ->setCaptionText(fName.c_str());
    fileTimes[i] = dirEnt.last_write_time();
  }
}

void
MainMenu::loadNewGameMenu() {
  newGameMenu = menuSwitch->findComponent("newgame-menu");

  // connect signals
  Button* startButton = getButton(*newGameMenu, "StartButton");
  startButton->clicked.connect(std::bind(&MainMenu::newGameStartButtonClicked, this, _1));

  Button* backButton = getButton(*newGameMenu, "BackButton");
  backButton->clicked.connect(std::bind(&MainMenu::newGameBackButtonClicked, this, _1));

  CheckButton *button;
  button = getCheckButton(*newGameMenu,"WithVillage");
  button->check();
  //button->setCaptionText(_("random empty board"));
  //button->clicked.connect(std::bind(&MainMenu::selectLoadGameButtonClicked, this, _1, _2));

  button = getCheckButton(*newGameMenu, "RiverDelta");
  button->setCaptionText(_("river delta"));
  button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
    [this](){ newGameStartButtonClicked(nullptr); }));
  newGameSelection.registerButton(button);

  button = getCheckButton(*newGameMenu, "DesertArea");
  button->setCaptionText(_("semi desert"));
  button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
    [this](){ newGameStartButtonClicked(nullptr); }));
  newGameSelection.registerButton(button);

  button = getCheckButton(*newGameMenu, "TemperateArea");
  button->setCaptionText(_("temperate"));
  button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
    [this](){ newGameStartButtonClicked(nullptr); }));
  newGameSelection.registerButton(button);

  button = getCheckButton(*newGameMenu, "SwampArea");
  button->setCaptionText(_("swamp"));
  button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
    [this](){ newGameStartButtonClicked(nullptr); }));
  newGameSelection.registerButton(button);

  for(const std::string& bName :
    {"File0", "File1", "File2", "File3", "File4", "File5"}
  ) {
    CheckButton *button = getCheckButton(*newGameMenu, bName);
    button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
      [this](){ newGameStartButtonClicked(nullptr); }));
    newGameSelection.registerButton(button);
  }

  // starting scenarios don't change, so we need only do this once
  updateNewGameMenu();
}

void
MainMenu::loadCreditsMenu() {
  creditsMenu = menuSwitch->findComponent("credits-menu");
  Button* backButton = getButton(*creditsMenu, "BackButton");
  backButton->clicked.connect(std::bind(&MainMenu::creditsBackButtonClicked, this, _1));
}

void
MainMenu::updateOptionsMenu() {
  //adjust checkbutton-states
  if(getConfig()->musicEnabled.get()) {
    getCheckButton(*optionsMenu, "BackgroundMusic")->check();
  } else {
    getCheckButton(*optionsMenu, "BackgroundMusic")->uncheck();
  }
  if(getConfig()->soundEnabled.get()) {
    getCheckButton(*optionsMenu, "SoundFX")->check();
  } else {
    getCheckButton(*optionsMenu, "SoundFX")->uncheck();
  }
#ifndef __EMSCRIPTEN__
  // The web build has neither a fullscreen button nor a resolution row: the
  // size of the canvas is decided by the page (see the options menu of the
  // web build in scripts/prepare-assets.sh).
  if(getConfig()->useFullScreen.get()) {
    getCheckButton(*optionsMenu, "Fullscreen")->check();
  } else {
    getCheckButton(*optionsMenu, "Fullscreen")->uncheck();
  }
#endif
  //current background track
  musicParagraph = getParagraph( *optionsMenu, "musicParagraph");
  musicParagraph->setText(getSound()->currentTrack.title);

#ifndef __EMSCRIPTEN__
  getParagraph(*optionsMenu, "resolutionParagraph")->setText(
    fmt::format(getConfig()->useFullScreen.get() ? _("fullscreen") : "{}x{}",
      getConfig()->videoX.get(),
      getConfig()->videoY.get()
    )
  );
#endif

  getParagraph(*optionsMenu, "WorldLenParagraph")->setText(
    fmt::format("{}", getConfig()->worldSize.get()));

#if ENABLE_NLS
#ifndef __EMSCRIPTEN__
  languageParagraph = getParagraph(*optionsMenu, "languageParagraph");
  currentLanguage = getConfig()->language.get();
  // The paragraph shows the language that is really in effect, not only the
  // value of the configuration: "autodetect" alone does not tell the user
  // which language the game is running in.
  languageParagraph->setText(languageDisplayName(currentLanguage));
  languages.clear();
  // The catalogues are listed in the manifest of the assets: the web build
  // has no /assets directory on the file system, so the directory cannot be
  // scanned.  The entries look like "locale/zh_CN.json".
  for(const std::string& path : assets::list("locale/")) {
    const std::string lang =
      std::filesystem::path(path).stem().generic_string();
    if(lang.empty())
      continue;
    languages.insert(lang);
#ifdef DEBUG
    std::cerr << "debug: detected available locale: " << lang << std::endl;
#endif
  }
  languages.insert("autodetect");
  languages.insert("en"); // English is the default when no translation is used
#else
  // The web build does not show the language row: the language is set by the
  // host page (see the language_set() API).  The members are cleared anyway,
  // so that nothing can ever use a pointer into a GUI that was thrown away.
  languageParagraph = nullptr;
  currentLanguage.clear();
  languages.clear();
#endif
#endif
}

void
MainMenu::loadOptionsMenu() {
  optionsMenu = menuSwitch->findComponent("options-menu");
  CheckButton* currentCheckButton = getCheckButton(*optionsMenu, "BackgroundMusic");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "SoundFX");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#ifndef __EMSCRIPTEN__
  // The web build has no fullscreen button: the browser only grants
  // fullscreen from a user gesture and the canvas would no longer be sized
  // by the page.
  currentCheckButton = getCheckButton(*optionsMenu, "Fullscreen");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#endif
  currentCheckButton = getCheckButton(*optionsMenu, "MusicVolumePlus");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "MusicVolumeMinus");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "FXVolumePlus");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "FXVolumeMinus");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "TrackPrev");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "TrackNext");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#ifndef __EMSCRIPTEN__
  // The web build has no resolution row: the size of the canvas is decided
  // by the page (see the options menu of the web build in
  // scripts/prepare-assets.sh).
  currentCheckButton = getCheckButton(*optionsMenu, "ResolutionPrev");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "ResolutionNext");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#endif
  currentCheckButton = getCheckButton(*optionsMenu, "WorldLenPrev");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "WorldLenNext");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#if ENABLE_NLS && !defined(__EMSCRIPTEN__)
  // The web build has no language row: the language is set by the host page
  // (see the language_set() API).
  currentCheckButton = getCheckButton(*optionsMenu, "LanguagePrev");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  currentCheckButton = getCheckButton(*optionsMenu, "LanguageNext");
  currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
#endif
  // currentCheckButton = getCheckButton(*optionsMenu, "BinaryMode");
  // currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));
  // currentCheckButton = getCheckButton(*optionsMenu, "SeedMode");
  // currentCheckButton->clicked.connect(std::bind(&MainMenu::optionsMenuButtonClicked, this, _1, _2));

  Button* currentButton = getButton(*optionsMenu, "BackButton");
  currentButton->clicked.connect(std::bind(&MainMenu::optionsBackButtonClicked, this, _1));
}

void
MainMenu::loadLoadGameMenu() {
  loadGameMenu = menuSwitch->findComponent("loadgame-menu");

  // connect signals
  Button* loadButton = getButton(*loadGameMenu, "LoadButton");
  loadButton->clicked.connect(std::bind(&MainMenu::loadGameLoadButtonClicked, this, _1));
  Button* backButton = getButton(*loadGameMenu, "BackButton");
  backButton->clicked.connect(std::bind(&MainMenu::loadGameBackButtonClicked, this, _1));

  for(const std::string& bName :
    {"File0", "File1", "File2", "File3", "File4", "File5"}
  ) {
    CheckButton *button = getCheckButton(*loadGameMenu, bName);
    button->clicked.connect(std::bind(&MainMenu::doubleClick, this, _1,
      [this](){ loadGameLoadButtonClicked(nullptr); }));
    loadGameSelection.registerButton(button);
  }
}

void
MainMenu::loadSaveGameMenu() {
  saveGameMenu = menuSwitch->findComponent("savegame-menu");

  // connect signals
  Button* saveButton = getButton(*saveGameMenu, "SaveButton");
  saveButton->clicked.connect(std::bind(&MainMenu::loadGameSaveButtonClicked, this, _1));
  Button* backButton = getButton(*saveGameMenu, "BackButton");
  backButton->clicked.connect(std::bind(&MainMenu::loadGameBackButtonClicked, this, _1));

  for(const std::string& bName :
    {"File0", "File1", "File2", "File3", "File4", "File5"}
  ) {
    CheckButton *button = getCheckButton(*saveGameMenu, bName);
    saveGameSelection.registerButton(button);
  }
}

void
MainMenu::switchMenu(Component *newMenu) {
  if(newMenu == newGameMenu) {
    // updateNewGameMenu();
  }
  else if(newMenu == loadGameMenu) {
    updateLoadSaveMenus();
  }
  else if(newMenu == saveGameMenu) {
    updateLoadSaveMenus();
  }
  else if(newMenu == optionsMenu) {
    updateOptionsMenu();
  }
  menuSwitch->switchComponent(newMenu->getName());
}

void
MainMenu::doubleClick(Component *button, std::function<void()> action) {
  Uint32 now = SDL_GetTicks();
  if(button == doubleClickButton && now - doubleClickTick < doubleClickTime) {
    doubleClickButton = nullptr;
    action();
  } else {
    doubleClickTick = now;
    doubleClickButton = button;
  }
}

void MainMenu::optionsMenuButtonClicked(CheckButton* button, int) {
    std::string buttonName = button->getName();
    if(buttonName == "BackgroundMusic") {
      getSound()->playSound("Click");
      getSound()->enableMusic(!getConfig()->musicEnabled.get());
      getConfig()->musicEnabled.sessionToConfig();
    } else if(buttonName == "MusicVolumePlus") {
      int volume = getConfig()->musicVolume.get();
      if(volume < 100) {
        if((volume += 5) > 100)
          volume = 100;
        getSound()->setMusicVolume(volume);
        getSound()->playSound("Click");
      }
      getConfig()->musicVolume.sessionToConfig();
    } else if(buttonName == "MusicVolumeMinus") {
      int volume = getConfig()->musicVolume.get();
      if(volume > 0) {
        if((volume -= 5) < 0)
          volume = 0;
        getSound()->setMusicVolume(volume);
        getSound()->playSound("Click");
      }
      getConfig()->musicVolume.sessionToConfig();
    } else if(buttonName == "SoundFX") {
      getConfig()->soundEnabled.trySet(!getConfig()->soundEnabled.get());
      getSound()->playSound("Click");
      getConfig()->soundEnabled.sessionToConfig();
    } else if(buttonName == "FXVolumePlus") {
      int volume = getConfig()->soundVolume.get();
      if(volume < 100) {
        if((volume += 5) > 100)
          volume = 100;
        getSound()->setSoundVolume(volume);
        getSound()->playSound("Click");
      }
      getConfig()->soundVolume.sessionToConfig();
    } else if(buttonName == "FXVolumeMinus") {
      int volume = getConfig()->soundVolume.get();
      if(volume > 0) {
        if((volume -= 5) < 0)
          volume = 0;
        getSound()->setSoundVolume(volume);
        getSound()->playSound("Click");
      }
      getConfig()->soundVolume.sessionToConfig();
#ifndef __EMSCRIPTEN__
    } else if(buttonName == "ResolutionPrev") {
      changeResolution(false);
      getConfig()->videoX.sessionToConfig();
      getConfig()->videoY.sessionToConfig();
    } else if(buttonName == "ResolutionNext") {
      changeResolution(true);
      getConfig()->videoX.sessionToConfig();
      getConfig()->videoY.sessionToConfig();
#endif
    } else if(buttonName == "WorldLenPrev") {
      changeWorldLen(false);
      getConfig()->worldSize.sessionToConfig();
    } else if(buttonName == "WorldLenNext") {
      changeWorldLen(true);
      getConfig()->worldSize.sessionToConfig();
#if ENABLE_NLS && !defined(__EMSCRIPTEN__)
    } else if(buttonName == "LanguagePrev") {
      changeLanguage(false);
      getConfig()->language.sessionToConfig();
    } else if(buttonName == "LanguageNext") {
      changeLanguage(true);
      getConfig()->language.sessionToConfig();
#endif
    } else if(buttonName == "Fullscreen") {
      // The web build has no fullscreen button: the browser only grants
      // fullscreen from a user gesture and the canvas would no longer be
      // sized by the page.  The branch is unreachable there.
      getSound()->playSound("Click");
#ifdef __EMSCRIPTEN__
      std::cerr << "MainMenu: fullscreen is not supported in the browser.\n";
#else
      getConfig()->useFullScreen.trySet(!getConfig()->useFullScreen.get());
      getConfig()->useFullScreen.sessionToConfig();
      changedResolution = true;
#endif
    } else if(buttonName == "TrackPrev") {
      changeTrack(false);
    } else if(buttonName == "TrackNext") {
      changeTrack(true);
    } else {
      std::cerr << "MainMenu::optionsMenuButtonClicked " << buttonName << " unknown Button!\n";
    }
}

/** Changes the displayed resolution in the options menu.
This does not actually change the resolution. initVideo has to be called to do this.
@param next if true change to the next resolution in the list; otherwise change to the previous one
@todo sort modes before in ascending order and remove unsupported modes like 640x480
*/
void MainMenu::changeResolution(bool next) {
#ifndef __EMSCRIPTEN__
    if(getConfig()->useFullScreen.get()) {
        /* Resolution changes have no effect in desktop fullscreen mode */
        return;
    }
#endif

    // Create a list of candidate resolutions, including a few fallbacks in
    // case the window system doesn't provide any
    std::vector<std::pair<int, int>> resolutions;
    resolutions.push_back(std::pair<int, int>(800,600));
    resolutions.push_back(std::pair<int, int>(1024,768));
    resolutions.push_back(std::pair<int, int>(1280,1024));

    int display = SDL_GetDisplayForWindow(window);
    int nmodes = 0;
    SDL_DisplayMode **modes = SDL_GetFullscreenDisplayModes(display, &nmodes);
    // NOTE: the emscripten backend of SDL3 does not provide any display
    // modes at all, and SDL_GetFullscreenDisplayModes() may fail without
    // touching the mode count.  Never dereference the mode array without
    // checking it.
    if(modes) {
      for (int i = 0; i < nmodes; ++i) {
        const SDL_DisplayMode *mode = modes[i];
        if(!mode) continue;
        bool in_list = false;
        for (size_t j = 0; j < resolutions.size(); j++) {
          if (resolutions[j].first == mode->w && resolutions[j].second == mode->h) {
            in_list = true;
            break;
          }
        }
        if (!in_list) {
          resolutions.push_back(std::pair<int, int>(mode->w, mode->h));
        }
      }
      SDL_free(modes);
    }
    std::sort(resolutions.begin(), resolutions.end());

    const int width = getConfig()->videoX.get();
    const int height = getConfig()->videoY.get();
    int closest_mode = 0;
    int min_cost = 1000000000;
    for (size_t i = 0; i < resolutions.size(); ++i) {
        int cost = 2 * abs(resolutions[i].first - width) + abs(resolutions[i].second - height);
        if (cost < min_cost) {
            closest_mode = int(i);
            min_cost = cost;
        }
    }

    std::stringstream mode;
    mode.str("");
    mode << resolutions[closest_mode].first << "x" << resolutions[closest_mode].second;

    int new_mode = closest_mode + (next ? 1 : -1);
    /* Wrap around */
    if (new_mode < 0) {
        new_mode = int(resolutions.size()) - 1;
    } else if (new_mode >= int(resolutions.size())) {
        new_mode = 0;
    }

    getConfig()->videoX.trySet(resolutions[new_mode].first);
    getConfig()->videoY.trySet(resolutions[new_mode].second);
    changedResolution = true;

#ifndef __EMSCRIPTEN__
    // The web build has no resolution row: the paragraph does not exist
    // there (and the buttons that call this method do not exist either).
    getParagraph(*optionsMenu, "resolutionParagraph")->setText(
      fmt::format(getConfig()->useFullScreen.get() ? _("fullscreen") : "{}x{}",
        getConfig()->videoX.get(),
        getConfig()->videoY.get()
      )
    );
#endif
    getSound()->playSound("Click");
}

void
MainMenu::changeWorldLen(bool next) {
  getConfig()->worldSize.trySet(getConfig()->worldSize.get() + (next?25:-25));
  getParagraph(*optionsMenu, "WorldLenParagraph")->setText(
    std::to_string(getConfig()->worldSize.get()));
}

void
MainMenu::changeTrack( bool next)
{
    if(next){
        getSound()->playSound("Click");
        getSound()->changeTrack(NEXT_TRACK);

    } else {
        getSound()->playSound("Click");
        getSound()->changeTrack(PREV_TRACK);
    }
    musicParagraph->setText(getSound()->currentTrack.title);
}

#if ENABLE_NLS
void
MainMenu::changeLanguage(bool next) {
#ifdef __EMSCRIPTEN__
  // The web build has no language row: the language is set by the host page
  // (see the language_set() API) and the button that calls this method does
  // not exist there.  The list of the languages is empty in the web build,
  // so the method must not run at all.
  return;
#endif
  std::set<std::string>::iterator i =
    languages.find(getConfig()->language.get());
  if(i == languages.end()) {
    // The language of the configuration is not in the list (it can be a
    // language that has no catalogue): start at the beginning of the list.
    i = languages.begin();
  }
  else if(next) { // next language in set
    i++;
    if(i == languages.end()) {
      i = languages.begin();
    }
  } else { // previous
    if(i == languages.begin()) {
      i = languages.end();
    }
    i--;
  }

  std::string newLang = *i;
  getConfig()->language.trySet(newLang);
  // The paragraph shows the new language right away.  The rebuild of the GUI
  // (which follows when the catalogue has arrived) refreshes it with the
  // language that is really in effect.
  languageParagraph->setText(languageDisplayName(newLang));
  // The catalogue of the new language is fetched from the web server.  The
  // GUI has to be parsed again afterwards, because the text of the GUI
  // documents is translated while they are parsed.
  //
  // The callback only sets a flag: it can run in the middle of the event
  // dispatch of the menu (the switch to English does not need a catalogue),
  // and the menu must not be destroyed while it is on the stack.
  setLang(newLang, [this]() { pendingGuiRebuild = true; });
  getSound()->playSound("Click");
}
#endif

bool
MainMenu::hasGame() const {
  return game && state == State::GAME;
}

void
MainMenu::autosave() {
  if(!hasGame())
    return;
  try {
    saveCityNG(game->getWorld(),
      getConfig()->userDataDir.get() / "9_currentGameNG.scn.gz");
  }
  catch(const std::exception& err) {
    // The save must not escape into the JavaScript caller: the unload
    // handlers of the page shell cannot handle an exception.
    fmt::println(stderr, "warning: could not save the game: {}", err.what());
  }
  catch(...) {
    fmt::println(stderr, "warning: could not save the game");
  }
}

void
MainMenu::quitButtonClicked(Button *) {
  getSound()->playSound( "Click" );
  state = State::QUIT;
}

void
MainMenu::creditsButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(creditsMenu);
}

void
MainMenu::optionsButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(optionsMenu);
}

void
MainMenu::continueButtonClicked(Button* ) {
  getSound()->playSound( "Click" );

  std::unique_ptr<World> world;
  std::filesystem::path file =
    getConfig()->userDataDir.get() / "9_currentGameNG.scn.gz";
  if(std::filesystem::exists(file)) {
    world = loadCityNG(file);
  }
  else {
    city_settings city;
    city.with_village  = true;
    city.without_trees = false;

    //by default create a new City
    world = new_city(&city, getConfig()->worldSize.get());
  }

  if(world) {
    startGame(std::move(world));
  }
}

/*
 * Start a game.
 *
 * The GUI of the game and all the images it uses are fetched from the web
 * server first.  The game object itself is created when everything has
 * arrived, so that the (synchronous) XML parsing always finds its
 * documents in memory.
 */
void
MainMenu::startGame(std::unique_ptr<World> world) {
  if(state == State::LOADING)
    return;   // a game is already being started
  pendingWorld = std::move(world);
  state = State::LOADING;
  assets::notifyUiBusy("Loading the game data...");
  assets::loadTree("gui/app.xml", [this]() {
    // The tile list has to be in memory before the Game (and with it the
    // GameView) is constructed.
    assets::whenAll({"images/tiles/images.xml"}, [this]() { enterGame(); });
  });
}

void
MainMenu::enterGame() {
  try {
    if(!game)
      game.reset(new Game(window));   // builds the tile table and requests the tiles
  }
  catch(std::exception& err) {
    // Without the GUI or the tile list there is no game to start.
    fmt::println(stderr, "error: could not start the game: {}", err.what());
    game.reset();
    state = State::MENU;
    assets::notifyUiReady();
    return;
  }
  game->setWorld(std::move(pendingWorld));
  gameInitialized = false;
  assets::notifyUiBusy("Loading the map graphics...");
  // Stay in LOADING: frame() pumps the tile pipeline and switches to GAME
  // once every tile graphic has been fetched, decoded and uploaded.
}

void
MainMenu::newGameButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(newGameMenu);
}

void
MainMenu::loadGameButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(loadGameMenu);
}

void
MainMenu::saveGameButtonClicked(Button* ) {
  getSound()->playSound( "Click" );
  if(game) {
    switchMenu(saveGameMenu);
  }
}

void
MainMenu::creditsBackButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(mainMenu);
}

/*
 * Rebuild the GUI of the main menu.
 *
 * The text of the GUI documents is translated while they are parsed (see
 * src/gui/Paragraph.cpp), so the GUI has to be parsed again when the
 * language of the game is switched.
 *
 * The GUI documents have to be in memory before they can be parsed, so the
 * asset layer is asked to fetch them first.  The callback of
 * assets::loadTree() runs in the main loop (in assets::tick()), not in the
 * middle of the event dispatch of the menu: the menu may be destroyed there.
 */
void
MainMenu::rebuildGui() {
  if(state != State::MENU) {
    fmt::println(stderr,
      "warning: the GUI is not rebuilt (the game is not in the menu state)");
    return;
  }

  std::shared_ptr<bool> alive = this->alive;
  assets::loadTree("gui/mainmenu.xml", [this, alive]() {
    if(!alive || !*alive)
      return;
    rebuildGuiNow();
  });
}

/*
 * Parse the GUI again and replace the old one.
 *
 * This runs in the main loop, so it may destroy the old menu.
 */
void
MainMenu::rebuildGuiNow() {
  if(state != State::MENU) {
    fmt::println(stderr,
      "warning: the GUI is not rebuilt (the game is not in the menu state)");
    return;
  }

  // The game is destroyed: its GUI (gui/app.xml) was parsed with the old
  // catalogue, and the next game has to be built with the new one.  The game
  // that was running has been saved when the user left it (see
  // Game::backToMainMenu()), so nothing is lost.
  game.reset();
  gameInitialized = false;

  // The pointers into the old GUI are dangling now.
  loadFiles.clear();
  newGameSelection.clear();
  loadGameSelection.clear();
  saveGameSelection.clear();
  doubleClickButton = nullptr;
  doubleClickTick = 0;
  scenarioLoading = false;
  pendingWorld.reset();
  musicParagraph = nullptr;
#if ENABLE_NLS
#ifndef __EMSCRIPTEN__
  // The web build has no language row: there is no paragraph that could
  // point into the old GUI.
  languageParagraph = nullptr;
  currentLanguage.clear();
#endif
#endif

  // The menu that is on the screen right now.  The GUI is parsed again
  // below, so the name is remembered and the menu is shown again afterwards:
  // the language can be switched by the host page (see the language_set()
  // API), and that must not throw the user into the options menu.
  std::string active;
  if(menuSwitch) {
    if(Component* current = menuSwitch->getActiveComponent()) {
      active = current->getName();
    }
  }

  // Parse the GUI again: the text of the documents is translated now.
  loadGui();
  init();

  // Stay in the menu that was on the screen (the options menu when the
  // language was switched there: the user wants to see the new language and
  // wants to be able to switch it again).
  Component* back = nullptr;
  if(!active.empty()) {
    for(Component* menu : {mainMenu, newGameMenu, loadGameMenu, saveGameMenu,
                           optionsMenu, creditsMenu}) {
      if(menu && menu->getName() == active) { back = menu; break; }
    }
  }
  switchMenu(back ? back : optionsMenu);

  fmt::println(stderr, "info: the GUI was rebuilt in {}",
    getEffectiveLanguage());
}

/*
 * Rebuild the GUI of the main menu.
 *
 * This is called from the outside: the web build changes the language of the
 * game (see the language_set() API) while the game is running.  The rebuild
 * itself happens at the beginning of the next frame, and only when the menu
 * is on the screen: a running game must not lose its GUI.
 */
void
MainMenu::requestGuiRebuild() {
  pendingGuiRebuild = true;
}

/*
 * The font of the game was changed.
 *
 * The text of the GUI documents is measured with the font that was loaded
 * when they were parsed, so everything has to be laid out again.
 *
 *   * The main menu is parsed again (the flag is consumed by frame()).  That
 *     destroys a running game, so it only happens when the menu is on the
 *     screen.
 *   * A running game keeps its GUI: the layout of the GUI is updated in
 *     place (Game::relayoutForFonts()).
 */
void
MainMenu::requestFontRelayout() {
  switch(state) {
  case State::MENU:
    // The menu is parsed again in the next frame.
    pendingGuiRebuild = true;
    break;
  case State::GAME:
    if(game) {
      game->relayoutForFonts();
    }
    else {
      fmt::println(stderr,
        "warning: the font was not applied (the game is not initialized)");
    }
    break;
  default:
    fmt::println(stderr,
      "warning: the font was not applied (the game is neither in the menu "
      "nor in a game)");
    break;
  }
}

void
MainMenu::optionsBackButtonClicked(Button *) {
  getSound()->playSound("Click");
  getConfig()->save();
  if(changedResolution) {
#ifndef __EMSCRIPTEN__
    // The canvas of the web build is sized by the page, so the resolution
    // cannot be applied here.  The options menu of the web build has neither
    // a resolution nor a fullscreen button, so changedResolution is always
    // false there and nothing has to be done.
    SDL_SetWindowFullscreen(window, getConfig()->useFullScreen.get());
    if (!getConfig()->useFullScreen.get()) {
      SDL_SetWindowSize(window,
        getConfig()->videoX.get(),
        getConfig()->videoY.get());
    }
#endif
  }
  gotoMainMenu();
}

/**
 * Either create selected random terrain or load a scenario.
**/
void
MainMenu::newGameStartButtonClicked(Button *) {
  CheckButton *sel = newGameSelection.getSelection();
  if(!sel) return;

  // A scenario is fetched asynchronously: a second click (the File buttons
  // are double click buttons) must not start a second download.
  if(scenarioLoading) return;

  getSound()->playSound("Click");

  std::unique_ptr<World> world;
  auto fileIt = loadFiles.find(sel);
  if(fileIt == loadFiles.end()) {
    const std::string& bName = sel->getName();
    city_settings settings;
    settings.with_village =
      getCheckButton(*newGameMenu, "WithVillage")->isChecked();
    settings.without_trees =
      getCheckButton(*newGameMenu, "WithoutTrees")->isChecked();
    if(bName == "RiverDelta") {
      world = new_city(&settings, getConfig()->worldSize.get());
    } else if(bName == "DesertArea") {
      world = new_desert_city(&settings, getConfig()->worldSize.get());
    } else if(bName == "TemperateArea") {
      world = new_temperate_city(&settings, getConfig()->worldSize.get());
    } else if(bName == "SwampArea") {
      world = new_swamp_city(&settings, getConfig()->worldSize.get());
    }
    assert(world);
  }
  else {
    // The scenario is not in the wasm file system any more: it is fetched
    // from the web server and the game starts when it has arrived.
    loadScenario(fileIt->second);
    return;
  }

  if(world) {
    startGame(std::move(world));
  }
}

/*
 * Fetch a scenario from the web server and start it.
 *
 * The scenarios are not preloaded into the wasm file system any more.  They
 * are fetched like every other resource (see src/util/AssetManager.hpp) and
 * are written into a temporary file, because World::load() reads them with
 * gzopen().
 *
 * The temporary file is written to /tmp, which is the memory file system of
 * the wasm module.  It must NOT be written to the user data directory: that
 * one is mounted from IndexedDB, and a 120 kB scenario would end up in the
 * browser's storage (and would have to be synchronised with every change).
 */
void
MainMenu::loadScenario(const std::filesystem::path& path) {
  const std::string key = assets::toKey(path);

  // Do not send a request that is bound to fail: the manifest knows which
  // scenarios exist.
  if(!assets::exists(key)) {
    fmt::println(stderr,
      "warning: the scenario {} is not available", key);
    return;
  }

  scenarioLoading = true;
  assets::notifyUiBusy("Loading the scenario...");

  std::shared_ptr<bool> alive = this->alive;
  assets::request(key);
  assets::whenSettled(key, [this, key, alive]() {
    if(!alive || !*alive) return;
    scenarioLoading = false;

    // The menu may have moved on while the scenario was on its way (the
    // loading overlay covers the menu, but a game can already be running
    // again).  The scenario is dropped in that case: the game that is
    // running has its own world, and startGame() would replace it.
    if(state != State::MENU) {
      fmt::println(stderr,
        "warning: the scenario {} was dropped (the menu is not in the menu "
        "state any more)", key);
      return;
    }

    const std::vector<uint8_t>* bytes = assets::get(key);
    if(!bytes) {
      fmt::println(stderr,
        "error: the scenario {} could not be fetched", key);
      assets::notifyUiReady();
      return;
    }

    // World::load() needs a file.  The temporary file lives in the memory
    // file system of the wasm module, not in the (persistent) user data
    // directory.
    const std::filesystem::path tmpDir("/tmp");
    std::error_code errorCode;
    std::filesystem::create_directories(tmpDir, errorCode);
    if(errorCode) {
      fmt::println(stderr, "error: could not create the temporary"
        " directory {}: {}", tmpDir.string(), errorCode.message());
      assets::notifyUiReady();
      return;
    }
    const std::filesystem::path tmpFile =
      tmpDir / "lincity-ng-scenario.scn.gz";

    {
      std::ofstream out(tmpFile, std::ios::binary | std::ios::trunc);
      if(!out) {
        fmt::println(stderr, "error: could not write the temporary file {}",
          tmpFile.string());
        assets::notifyUiReady();
        return;
      }
      out.write(reinterpret_cast<const char*>(bytes->data()),
        static_cast<std::streamsize>(bytes->size()));
      out.flush();
      if(!out.good()) {
        fmt::println(stderr, "error: could not write the temporary file {}",
          tmpFile.string());
        assets::notifyUiReady();
        return;
      }
    }

    // The bytes are in the file now; the copy in memory is not needed any
    // more.
    assets::release(key);

    std::unique_ptr<World> world = loadCityNG(tmpFile, key);

    // The world has been read into the memory, the temporary file can go.
    std::filesystem::remove(tmpFile, errorCode);
    if(errorCode) {
      fmt::println(stderr,
        "warning: could not remove the temporary file {}: {}",
        tmpFile.string(), errorCode.message());
    }

    if(world) {
      startGame(std::move(world));
    }
    else {
      // The scenario could not be loaded: go back to the menu instead of
      // leaving the loading overlay on the screen.
      assets::notifyUiReady();
    }
  });
}

void
MainMenu::newGameBackButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(mainMenu);
}

void
MainMenu::loadGameBackButtonClicked(Button* ) {
  getSound()->playSound("Click");
  switchMenu(mainMenu);
}

void
MainMenu::gotoMainMenu() {
  switchMenu(mainMenu);
}

void
MainMenu::loadGameLoadButtonClicked(Button *) {
  CheckButton *sel = loadGameSelection.getSelection();
  if(!sel) return;
  auto fileIt = loadFiles.find(sel);
  if(fileIt == loadFiles.end()) return; // empty slot selected
  getSound()->playSound("Click");
  if(std::unique_ptr<World> world = loadCityNG(fileIt->second)) {
    startGame(std::move(world));
  }
}

void
MainMenu::loadGameSaveButtonClicked(Button *) {
  static const std::array<std::string, 6> buttonNames = {
    "File0", "File1", "File2", "File3", "File4", "File5"
  };

  CheckButton *sel = saveGameSelection.getSelection();
  if(!sel) return;

  int i;
  for(i = 0; buttonNames[i] != sel->getName(); i++)
    if(i == buttonNames.size() - 1) { assert(false); return; }

  assert(!!game);
  World& world = game->getWorld();

  getSound()->playSound( "Click" );

  /* Build filename */
  std::stringstream filename;
  filename << (i + 1) << "_Y";
  filename << std::setfill('0') << std::setw(5);
  fprintf(stderr,"total_time %i\n", world.total_time);
  filename << world.total_time/1200;
  filename << "_Tech";
  filename << std::setfill('0') << std::setw(3);
  filename << world.tech_level/10000;
  filename << "_Cash";
  if(world.total_money >= 0)
    filename << "+";
  else
    filename << "-";
  filename << std::setfill('0') << std::setw(3);
  int money = abs(world.total_money);
  if (money > 1000000000)
    filename << money/1000000000 << "G";
  else if (money > 1000000)
    filename << money/1000000 << "M";
  else  if(money > 1000)
    filename << money/1000 << "K";
  else
    filename << money << "_";

  filename << "_P";
  filename << std::setfill('0') << std::setw(5);
  filename << world.stats.population.population_m / NUMOF_DAYS_IN_MONTH;
  filename << ".gz";

  saveCityNG(world, getConfig()->userDataDir.get() / filename.str());

  // TODO: remove the old save file, but only if the save was successful

  gotoMainMenu();
}

void
MainMenu::init() {
    DialogBuilder::setDefaultWindowManager(dynamic_cast<WindowManager *>(
      menu->findComponent("windowManager")));

    {
      int width, height;
      SDL_GetWindowSizeInPixels(window, &width, &height);
      float scale = getSafeDisplayScale(window);
      menu->setScale(Vector2(scale, scale));
      menu->resize(width / scale, height / scale);
      menu->reLayoutDeep();
    }
    state = State::MENU;
}

void
MainMenu::frame() {
    // The GUI has to be rebuilt when the language of the game was switched.
    // This must not happen in the middle of the event dispatch of the menu
    // (the menu would be destroyed while it is still on the stack), so it
    // happens here, at the beginning of a frame.
    //
    // The catalogue of the new language is fetched from the web server, so
    // the flag can be set while the user has already started a game.  The
    // rebuild then waits until the menu is back: a game that is running must
    // not lose its GUI.
    if(pendingGuiRebuild && state == State::MENU) {
        pendingGuiRebuild = false;
        rebuildGui();
    }

    switch(state) {
    case State::BOOT:
      menuFrame();
      break;
    case State::LOADING:
      // The GUI of the game and the map graphics are being fetched from the
      // web server.  The menu stays on the screen and the events are still
      // pumped, so the browser stays responsive.  The game is only entered
      // once every tile graphic is ready, so that a half drawn map is never
      // shown.
      if(game) {
        game->getGameView().pumpTilePipeline();
        if(game->getGameView().tilesReady()) {
          state = State::GAME;
          assets::notifyUiReady();
          break;
        }
      }
      menuFrame();
      break;
    case State::MENU:
      menuFrame();
      break;
    case State::GAME:
      gameFrame();
      break;
    case State::QUIT:
    case State::RESTART:
      // nothing to do; the owner of the main loop reacts to wantsQuit()
      break;
    }
}

void
MainMenu::menuFrame() {
    SDL_Event event;
    // The web build is frame driven: every frame has to pump the event
    // queue, otherwise the browser would never deliver any event.
    while(SDL_PollEvent(&event)) {
        switch(event.type) {
        case SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED: {
          videoSizeChanged(event.window.data1, event.window.data2);
          Vector2 scale = menu->getScale();
          Vector2 size(event.window.data1, event.window.data2);
          size.descale(scale);
          menu->resize(size);
        } break;
        case SDL_EVENT_WINDOW_DISPLAY_SCALE_CHANGED: {
          float scale = getSafeDisplayScale(window);
          menu->setScale(Vector2(scale, scale));
          menu->resize(getVirtualWindowSize(window));
          menu->reLayoutDeep();
        } break;
        case SDL_EVENT_WINDOW_RESIZED: {
          if(!getConfig()->useFullScreen.get()) {
            getConfig()->videoX.trySet(event.window.data1);
            getConfig()->videoY.trySet(event.window.data2);
            getConfig()->videoX.sessionToConfig();
            getConfig()->videoY.sessionToConfig();

#ifndef __EMSCRIPTEN__
            // The web build has no resolution row in the options menu: the
            // paragraph does not exist there.  The event still comes (the
            // host page can change the size of the canvas at any time), so
            // the paragraph must not be touched.
            getParagraph(*optionsMenu, "resolutionParagraph")->setText(
              fmt::format("{}x{}", event.window.data1, event.window.data2));
#endif
          }
        } break;
        case SDL_EVENT_MOUSE_MOTION:
        case SDL_EVENT_MOUSE_BUTTON_UP:
        case SDL_EVENT_MOUSE_BUTTON_DOWN:
        case SDL_EVENT_MOUSE_WHEEL:
        case SDL_EVENT_KEY_DOWN: {
          Event gui_event(event);
          float scale = SDL_GetDisplayContentScale(
            SDL_GetDisplayForWindow(window));
          if(!(scale > 0.f)) scale = 1.f;
          gui_event.applyScale(Vector2(scale, scale));
          menu->event(gui_event);
        } break;
        case SDL_EVENT_KEY_UP: {
          Event gui_event(event);

          //In menu ESC as well as ^c exits the game.
          //might come in handy if video-mode is not working as expected.
          if(gui_event.key == SDLK_ESCAPE ||
            gui_event.key == SDLK_C && (gui_event.mod & SDL_KMOD_CTRL)
          ) {
            state = State::QUIT;
            break;
          }

          menu->event(gui_event);
        } break;
        case SDL_EVENT_QUIT:
          state = State::QUIT;
          break;
        default:
          break;
        }
    }

    Uint32 tick = SDL_GetTicks();
    frameCounter++;

    if(tick >= next_gui) { // gui update
        // fire update event
        menu->event(Event((tick - prev_gui) / 1000.0f));

        next_gui = tick + 1000/10; // 10 FPS
        prev_gui = tick;
    }

    if(tick >= next_fps) {
#ifdef DEBUG_FPS
        printf("MainMenu FPS: %d.\n", (frameCounter*1000) / (tick - prev_fps));
#endif
        frameCounter = 0;
        next_fps = tick + 1000;
        prev_fps = tick;
    }

    if(menu->needsRedraw()) {
        menu->draw(*painter);
        painter->updateScreen();
    }
}

void
MainMenu::gameFrame() {
    if(!game) {
      state = State::MENU;
      return;
    }

    // The game is initialized lazily, the first time it is entered.
    if(!gameInitialized) {
      launchGame();
      gameInitialized = true;
    }

    game->frame();

    // The game asked to be left (Game::backToMainMenu()).
    if(!game->isRunning()) {
      gameInitialized = false;
      leaveGame();
      state = State::MENU;
    }
}

void
MainMenu::launchGame() {
  assert(game);
  game->init();
}

void
MainMenu::leaveGame() {
  switchMenu(mainMenu);
  float scale = getSafeDisplayScale(window);
  menu->setScale(Vector2(scale, scale));
  int w, h;
  SDL_GetWindowSizeInPixels(window, &w, &h);
  menu->resize(w / scale, h / scale);
  menu->reLayoutDeep();
  DialogBuilder::setDefaultWindowManager(dynamic_cast<WindowManager *>(
    menu->findComponent("windowManager")));
}

/** @file lincity-ng/MainMenu.cpp */
