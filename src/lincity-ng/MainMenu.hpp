/* ---------------------------------------------------------------------- *
 * src/lincity-ng/MainMenu.hpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2005      Matthias Braun <matze@braunis.de>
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

#ifndef __MAINMENU_HPP__
#define __MAINMENU_HPP__

#include <SDL3/SDL.h>                // for SDL_Window, Uint32
#include <filesystem>                // for path
#include <functional>                // for function
#include <memory>                    // for unique_ptr
#include <set>                       // for set
#include <string>                    // for basic_string, string
#include <unordered_map>             // for unordered_map

#include "gui/RadioButtonGroup.hpp"  // for RadioButtonGroup

class Button;
class CheckButton;
class Component;
class Desktop;
class Game;
class Paragraph;
class SwitchComponent;
class World;

class MainMenu
{
public:
    MainMenu(SDL_Window* window);
    ~MainMenu();

    /**
     * Load the GUI of the main menu.
     *
     * The web build fetches the XML documents and the images from the web
     * server, so this may only be called when the main menu has been
     * fetched (see assets::loadTree()).
     */
    void loadGui();

    /**
     * One time setup of the main menu (window manager, scale, layout).
     * Has to be called before the first frame().
     */
    void init();

    /**
     * One iteration of the main loop.
     *
     * The web build is driven by emscripten_set_main_loop(), so the menu
     * must not block.  frame() pumps the SDL event queue, runs the
     * scheduled tasks (gui update, fps counter) and draws the menu.
     *
     * frame() also drives the menu <-> game state machine: when the user
     * starts a game, the game is initialized and driven from here until it
     * asks to be left (Game::backToMainMenu()).
     */
    void frame();

    /** True when the user asked to quit the game. */
    bool wantsQuit() const { return state == State::QUIT; }

    /**
     * True when a game is running (and can therefore be saved).
     */
    bool hasGame() const;

    /**
     * Save the running game to the user data directory.
     *
     * The current game is written to 9_currentGameNG.scn.gz, so that it
     * can be continued after a reload of the page.  This is called when the
     * page is hidden or closed (see the unload handlers of
     * scripts/web/index.html).
     *
     * Does nothing when no game is running.
     */
    void autosave();

    /**
     * The language or the fonts changed: parse the GUI again (main menu state).
     *
     * The text of the GUI documents is translated while they are parsed (see
     * src/gui/Paragraph.cpp), so the GUI has to be parsed again when the
     * language of the game is switched.  The rebuild happens at the
     * beginning of the next frame: the menu must not be destroyed while the
     * event dispatch of the menu is on the stack.
     */
    void requestGuiRebuild();

    /**
     * The fonts changed while a game is running: re-render the text of the game.
     *
     * The text of the game is rendered into surfaces when it is drawn, so
     * all of it has to be rendered again with the font that is loaded now.
     */
    void requestFontRelayout();

    void gotoMainMenu();

private:
    void switchMenu(Component* component);

    /**
     * Start a game.
     *
     * The GUI of the game (gui/app.xml and everything it references) is
     * fetched from the web server first; the game is created when all of it
     * has arrived.
     */
    void startGame(std::unique_ptr<World> world);

    /** Create the game object and enter the game state. */
    void enterGame();

    /** One frame of the main menu (events, gui update, drawing). */
    void menuFrame();

    /** One frame of the running game (events, simulation, drawing). */
    void gameFrame();

    /** Leave the game and go back to the main menu. */
    void leaveGame();

    void loadMainMenu();
    void loadNewGameMenu();
    void loadLoadGameMenu();
    void loadSaveGameMenu();
    void loadCreditsMenu();
    void loadOptionsMenu();

    void updateLoadSaveMenus();
    void updateNewGameMenu();
    void updateOptionsMenu();

    /**
     * Rebuild the GUI of the main menu.
     *
     * The text of the GUI documents is translated while they are parsed (see
     * src/gui/Paragraph.cpp), so the GUI has to be parsed again when the
     * language of the game is switched.  The GUI documents are fetched from
     * the web server first, so the rebuild happens in the callback of
     * assets::loadTree(), which runs in the main loop and not in the middle
     * of the event dispatch of the menu (the menu must not be destroyed
     * while it is still on the stack).
     */
    void rebuildGui();

    /** Parse the GUI again and replace the old one. */
    void rebuildGuiNow();

    void quitButtonClicked(Button* );
    void continueButtonClicked(Button* );
    void creditsButtonClicked(Button* );
    void newGameButtonClicked(Button* );
    void loadGameButtonClicked(Button* );
    void saveGameButtonClicked(Button* );
    void optionsButtonClicked(Button* );

    void newGameBackButtonClicked(Button* );
    void newGameStartButtonClicked(Button* );

    /**
     * Fetch a scenario from the web server and start it.
     *
     * The scenarios (opening/*.scn.gz) are not in the wasm file system any
     * more: they are fetched while the game is running.  World::load() reads
     * them with gzopen(), so the bytes have to be written into a temporary
     * file first (see loadScenario()).
     */
    void loadScenario(const std::filesystem::path& path);

    void loadGameBackButtonClicked(Button* );
    void loadGameLoadButtonClicked(Button* );
    void loadGameSaveButtonClicked(Button* );

    void optionsMenuButtonClicked(CheckButton* button, int );
    void optionsBackButtonClicked(Button* );

    void creditsBackButtonClicked(Button* );

    std::unique_ptr<Game> game;
    void launchGame();
    bool gameInitialized = false;

    /** The world of the game that is being started (LOADING state). */
    std::unique_ptr<World> pendingWorld;

    SDL_Window* window;
    std::unique_ptr<Desktop> menu;
    SwitchComponent *menuSwitch;
    Component *mainMenu;
    Component *newGameMenu;
    Component *loadGameMenu;
    Component *saveGameMenu;
    Component *creditsMenu;
    Component *optionsMenu;

    RadioButtonGroup newGameSelection;
    RadioButtonGroup loadGameSelection;
    RadioButtonGroup saveGameSelection;
    std::unordered_map<CheckButton *, std::filesystem::path> loadFiles;

    /**
     * True while a scenario is being fetched.
     *
     * The scenario is loaded asynchronously, so the user has to be protected
     * against starting the same download twice (the File buttons are
     * double click buttons).
     */
    bool scenarioLoading = false;

    /**
     * Guard for the asynchronous callbacks.
     *
     * It is set to false when the main menu is destroyed, so that a
     * callback that arrives late does not touch the object any more.
     */
    std::shared_ptr<bool> alive = std::make_shared<bool>(true);

    enum class State {
      BOOT, LOADING, MENU, GAME, QUIT, RESTART
    };
    State state = State::BOOT;

    // Scheduling of the periodic tasks of the main menu.  These used to be
    // local variables of the (blocking) run() loop; the frame driven main
    // loop needs them to survive between frames.
    int frameCounter = 0;
    Uint32 next_gui = 0, next_fps = 0;
    Uint32 prev_gui = 0, prev_fps = 0;

    static const Uint32 doubleClickTime = 1000;
    Uint32 doubleClickTick = 0;
    Component *doubleClickButton = nullptr;
    void doubleClick(Component *button, std::function<void()> action);

    Paragraph* musicParagraph;
    void changeTrack( bool next);

    void changeResolution( bool next);
    bool changedResolution = false;

    void changeWorldLen(bool next);

#if ENABLE_NLS
    Paragraph* languageParagraph;
    void changeLanguage( bool next);
    std::string currentLanguage;
    std::set<std::string> languages;
#endif

    /**
     * True when the GUI has to be rebuilt.
     *
     * The flag is set when the language of the game was switched.  The
     * rebuild itself happens at the beginning of the next frame: the menu
     * must not be destroyed while the event dispatch of the menu is on the
     * stack (the language is switched from a callback of the menu).
     */
    bool pendingGuiRebuild = false;
};

#endif


/** @file lincity-ng/MainMenu.hpp */
