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
#ifndef __HELPWINDOW_HPP__
#define __HELPWINDOW_HPP__

#include <filesystem>  // for path
#include <stack>       // for stack
#include <string>      // for string, basic_string

class Button;
class Paragraph;
class WindowManager;

class HelpWindow
{
public:
    HelpWindow(WindowManager* wm);
    ~HelpWindow();

    void showTopic(const std::string& topic);
    void update();

private:
    void linkClicked(Paragraph* paragraph, const std::string& href);
    void historyBackClicked(Button*);

    /**
     * The asset path of the help document of a topic.
     *
     * The path is relative to the assets root (e.g. "help/en/help.xml").
     * Throws if there is no document for the topic.
     */
    std::string getHelpFile(const std::string& topic);

    /** Put the document into the help window (called when it was fetched). */
    void loadContents(const std::string& path, const std::string& topic);

    WindowManager* windowManager;
    std::string nextTopic;
    std::stack<std::string> topicHistory;
    Button* historyBackButton;
};

#endif

/** @file lincity-ng/HelpWindow.hpp */
