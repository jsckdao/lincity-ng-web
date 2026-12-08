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

#include "HelpWindow.hpp"

#include <fmt/format.h>                 // for format
#include <fmt/std.h> // IWYU pragma: keep
#include <cassert>                      // for assert
#include <exception>                    // for exception
#include <functional>                   // for bind, _1, function, _2
#include <iostream>                     // for basic_ostream, operator<<, cerr
#include <memory>                       // for unique_ptr
#include <stdexcept>                    // for runtime_error
#include <utility>                      // for move

#include "Config.hpp"               // for getConfig, Config
#include "Util.hpp"                 // for getButton
#include "gui/Button.hpp"           // for Button
#include "gui/Component.hpp"        // for Component
#include "gui/ComponentLoader.hpp"  // for loadGUIFile
#include "gui/Document.hpp"         // for Document
#include "gui/ScrollView.hpp"       // for ScrollView
#include "gui/Signal.hpp"           // for Signal
#include "gui/Window.hpp"           // for Window
#include "gui/WindowManager.hpp"    // for WindowManager
#include "main.hpp"                 // for getLang
#include "util/AssetManager.hpp"    // for assets::loadTree, assets::exists
#include "util/ptrutil.hpp"         // for dynamic_unique_cast

using namespace std::placeholders;
using namespace std::string_literals;

HelpWindow::HelpWindow(WindowManager* wm) : windowManager(wm) {
  assert(wm);
}

HelpWindow::~HelpWindow() { }

void
HelpWindow::update()
{
    if(nextTopic != "") {
        showTopic(nextTopic);
    }
}

void
HelpWindow::showTopic(const std::string& topic)
{
    std::string path;
    try {
        path = getHelpFile(topic);
    }
    catch(std::exception& e) {
        std::cerr << "Couldn't open HelpWindow: "
            << e.what() << "\n";
        nextTopic = "";
        return;
    }

    // The web build fetches the documents and the images they use from the
    // web server.  The window is filled in when everything has arrived.
    assets::loadTree("gui/helpwindow.xml", [this, path, topic]() {
        assets::loadTree(path, [this, path, topic]() {
            loadContents(path, topic);
        });
    });
    nextTopic = "";
}

void
HelpWindow::loadContents(const std::string& path, const std::string& topic)
{
    try {
        // make sure HelpWindow is open
        Window* helpWindow = dynamic_cast<Window *>(
          windowManager->findComponent("HelpWindow"));
        if(helpWindow == 0) {
            std::unique_ptr<Window> helpWindowUniq =
              dynamic_unique_cast<Window>(loadGUIFile("gui/helpwindow.xml"));
            helpWindow = helpWindowUniq.get();
            windowManager->addWindow(std::move(helpWindowUniq));
            // connect history back button
            historyBackButton = getButton(*helpWindow, "HistoryBack");
            historyBackButton->clicked.connect(
              std::bind(&HelpWindow::historyBackClicked, this, _1));
        }
        // load new contents
        std::unique_ptr<Document> contents = dynamic_unique_cast<Document>(
          loadGUIFile(path));
        if(!contents)
          throw std::runtime_error("Help Contents is not a Document");
        contents->linkClicked.connect(
          std::bind(&HelpWindow::linkClicked, this, _1, _2));

        // attach to help window
        Component* helpScrollView
            = helpWindow->findComponent("HelpScrollView");
        if(helpScrollView == 0)
          throw std::runtime_error("HelpScrollView not found in HelpWindow");
        ScrollView* scrollView = dynamic_cast<ScrollView*> (helpScrollView);
        if(scrollView == 0)
          throw std::runtime_error("HelpScrollView is not a ScrollView");
        scrollView->replaceContents(std::move(contents));
        topicHistory.push(topic);
    } catch(std::exception& e) {
        std::cerr << "Couldn't open HelpWindow: "
            << e.what() << "\n";
    }
}

std::string
HelpWindow::getHelpFile(const std::string& topic) {
  const std::string filename = topic + ".xml";
  const std::string language = getLang();

  if(language == "C" || language == "POSIX"
    || language.substr(0,2) == "C."
    || language.substr(0,6) == "POSIX."
  ) {
    std::string filepath = "help/en/" + filename;
    if(assets::exists(filepath))
      return filepath;

    throw std::runtime_error(fmt::format(
      "no help file found for topic {:?}: file doesn't exist: {}",
      topic, filepath
    ));
  }

  // try in user language
  std::string filepath = "help/" + language + "/" + filename;
  if(assets::exists(filepath))
    return filepath;

  // try stripping the codeset
  std::string::size_type codesetPos = language.find(".");
  if(codesetPos != std::string::npos) {
    filepath = "help/" + language.substr(0, codesetPos) + "/" + filename;
    if(assets::exists(filepath))
      return filepath;
  }

  // try stripping the region, eg. "de" instead of "de_CH"
  std::string::size_type regionPos = language.find("_");
  if(regionPos < codesetPos) {
    filepath = "help/" + language.substr(0, regionPos) + "/" + filename;
    if(assets::exists(filepath))
      return filepath;
  }

  // try english
  filepath = "help/en/" + filename;
  if(assets::exists(filepath))
    return filepath;

  // give up
  throw std::runtime_error(fmt::format("no help file found for topic {:?} "s +
    "with language {:?}, and english fallback failed: file doesn't exist: {}",
    topic, language, filepath));
}

void
HelpWindow::linkClicked(Paragraph*, const std::string& href)
{
    nextTopic = href;
}

void
HelpWindow::historyBackClicked(Button*)
{
    if(topicHistory.size() > 1) {
        topicHistory.pop(); //the current page is on the top, remove it.
        nextTopic = topicHistory.top();
        topicHistory.pop();
    }
}

/** @file lincity-ng/HelpWindow.cpp */
