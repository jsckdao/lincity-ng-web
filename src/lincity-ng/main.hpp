/*
Copyright (C) 2005 Matthias Braun <matze@braunis.de>

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 2 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License
along with this program; if not, write to the Free Software
Foundation, Inc., 59 Temple Place, Suite 330, Boston, MA  02111-1307  USA
*/
#ifndef __MAIN_HPP__
#define __MAIN_HPP__

#include <functional>  // for function
#include <string>  // for string

enum MainState {
    MAINMENU, INGAME, QUIT, RESTART
};

/**
 * Switch the language of the game.
 *
 * The message catalogue of the language is fetched from the web server and
 * swapped in when it arrives; done() is called then.  The GUI is not rebuilt
 * here: the caller has to do that (the GUI documents are translated while
 * they are parsed, see src/gui/Paragraph.cpp), and the rebuild must not
 * happen while the event dispatch of the GUI is on the stack.
 */
void setLang(const std::string& lang, std::function<void()> done = {});

/**
 * The language of the message catalogue that is loaded.
 *
 * "C" when there is no catalogue (the C locale of gettext): the help
 * documents fall back to English then (see HelpWindow::getHelpFile).
 */
std::string getLang();

/**
 * The language the game is running in.
 *
 * This is the name of the catalogue that is loaded ("zh_CN", ...), or "en"
 * when there is no catalogue (English is the language of the msgids).
 */
std::string getEffectiveLanguage();

#endif
/** @file lincity-ng/main.hpp */
