/* ---------------------------------------------------------------------- *
 * src/lincity-ng/Game.hpp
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

#ifndef __GAME_HPP__
#define __GAME_HPP__

#include <SDL3/SDL.h>            // for SDL_Window
#include <list>                  // for list
#include <memory>                // for unique_ptr
#include <string>                // for string

#include "UserOperation.hpp"     // for UserOperation
#include "gui/Signal.hpp"        // for Signal
#include "lincity/messages.hpp"  // for Message
#include "gui/Paragraph.hpp"

class ButtonPanel;
class Component;
class ConstructionGroup;
class EconomyGraph;
class GameView;
class HelpWindow;
class LCPBar;
class MapPoint;
class MiniMap;
class MpsFinance;
class MpsMap;
class WindowManager;
class World;
class Paragraph;

class Game {
public:
    Game(SDL_Window *window);
    ~Game();

    /**
     * One time setup of the game (GUI layout, world updates, tools).
     * Has to be called before the first frame().
     */
    void init();

    /**
     * One iteration of the game loop.
     *
     * The web build is driven by emscripten_set_main_loop(), so the game
     * must not block.  frame() pumps the SDL event queue, runs the
     * scheduled tasks (gui update, simulation step, animation) and draws
     * the game.
     */
    void frame();

    /** False after the user asked to leave the game. */
    bool isRunning() const { return running; }

    void showHelpWindow(std::string topic);

    World& getWorld() const;
    void setWorld(std::unique_ptr<World>&& world);
    UserOperation& getUserOperation();
    const UserOperation& getUserOperation() const;
    void executeUserOperation(MapPoint point);

    Component& getGui() const;
    WindowManager& getWindowManager() const;
    GameView& getGameView() const;
    MiniMap& getMiniMap() const;
    EconomyGraph& getEconomyGraph() const;
    MpsMap& getMpsMap() const;
    MpsFinance& getMpsFinance() const;
    LCPBar& getPBar1() const;
    LCPBar& getPBar2() const;
    ButtonPanel& getButtonPanel() const;
    Paragraph& getStatusParagraph() const;

    /**
     * Re-render every text of the game with the fonts that are loaded now.
     *
     * The text of the game is rendered into surfaces when it is drawn, so
     * all of it has to be rendered again when the font of the game is
     * replaced: the host page can hand over a font while the game is
     * running (see font_set_cjk() in src/lincity-ng/main.cpp).
     */
    void relayoutForFonts();

private:
    std::unique_ptr<World> world;

    std::unique_ptr<Component> gui;
    GameView *gameview = nullptr;
    MiniMap *minimap = nullptr;
    EconomyGraph *economygraph = nullptr;
    WindowManager *windowmanager = nullptr;
    MpsMap *mpsmap = nullptr;
    MpsFinance *mpsfinance = nullptr;
    LCPBar *pbar1 = nullptr;
    LCPBar *pbar2 = nullptr;
    ButtonPanel *buttonpanel = nullptr;
    Paragraph *statusParagraph = nullptr;

    UserOperation userOperation;
    void setUserOperation(const UserOperation& op);

    void loadGui();
    void handleMessage(Message::ptr message);

    bool running;
    void backToMainMenu();
    void testAllHelpFiles();
    void quickLoad();
    void quickSave();
    std::unique_ptr<HelpWindow> helpWindow;
    SDL_Window *window;

    // Scheduling of the periodic tasks of the game loop.  These used to be
    // local variables of the (blocking) run() loop; the frame driven main
    // loop needs them to survive between frames.
    int frameCounter = 0;
    bool new_day = true, new_month = true, new_year = true;
    Uint32 next_execute = ~0, next_animate = ~0, next_gui = 0, next_fps = 0;
    Uint32 prev_execute = 0, prev_animate = 0, prev_gui = 0, prev_fps = 0;

    void updateDate() const;
    void updateMoney() const;

    void updateTech();
    std::list<ConstructionGroup *> inventions;

    struct {
      Signal<> onAccept;
      bool accepted = false;
      bool pending = false;
    } warnBullWater, warnBullShanty, warnBullMonument;
};

#endif


/** @file lincity-ng/Game.hpp */
