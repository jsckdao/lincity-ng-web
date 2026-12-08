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

/**
 * @author Matthias Braun
 * @file ComponentLoader.cpp
 */

#include "ComponentLoader.hpp"

#include <fmt/base.h>                     // for println
#include <fmt/format.h>                   // for format
#include <libxml++/parsers/textreader.h>  // for TextReader
#include <libxml++/ustring.h>             // for ustring
#include <exception>                      // for exception
#include <map>                            // for operator==
#include <memory>                         // for unique_ptr, allocator
#include <sstream>                        // for basic_stringstream, basic_o...
#include <stdexcept>                      // for runtime_error
#include <utility>                        // for pair
#include <vector>                         // for vector
#include <fmt/std.h> // IWYU pragma: keep

#include "Component.hpp"                  // for Component
#include "ComponentFactory.hpp"           // for component_factories, Compon...
#include "Desktop.hpp"                    // for Desktop
#include "Style.hpp"                      // for parseStyleDef
#include "lincity-ng/Config.hpp"          // for getConfig, Config
#include "util/AssetManager.hpp"          // for assets::get, assets::request
#include "util/xmlutil.hpp"               // for unexpectedXmlElement

std::unique_ptr<Component>
createComponent(const std::string& type, xmlpp::TextReader& reader) {
  assert(component_factories);
  ComponentFactories::iterator i = component_factories->find(type);
  if(i == component_factories->end())
    throw std::runtime_error(
      fmt::format("no component factory for {:?}", type));
  return i->second->createComponent(reader);
}

/**
 * Open an XML document that belongs to the assets.
 *
 * The web build keeps the documents in memory: they were fetched from the
 * web server (see assets::loadTree()).  The fallback to the file system is
 * only there for the documents that are still preloaded into the wasm file
 * system.
 */
std::unique_ptr<xmlpp::TextReader>
openAssetDocument(const std::filesystem::path& filename) {
  const std::string key = assets::toKey(filename);
  const std::vector<uint8_t>* bytes = assets::get(key);
  if(bytes) {
    return std::unique_ptr<xmlpp::TextReader>(new xmlpp::TextReader(
      reinterpret_cast<const char*>(bytes->data()), bytes->size()));
  }

  std::filesystem::path fullpath = getConfig()->appDataDir.get() / key;
  if(std::filesystem::exists(fullpath)) {
    fmt::println(stderr,
      "warning: the document {} was read from the file system", key);
    return std::unique_ptr<xmlpp::TextReader>(
      new xmlpp::TextReader(fullpath.string()));
  }

  assets::request(key);
  throw std::runtime_error(fmt::format(
    "the document {} has not been loaded yet", key));
}

std::unique_ptr<Component> loadGUIFile(const std::filesystem::path& filename) {
  std::unique_ptr<xmlpp::TextReader> reader = openAssetDocument(filename);
  xmlpp::TextReader& r = *reader;

  // seek to the first XML element
  if(!r.read())
    throw std::runtime_error(fmt::format("file is empty: {}", filename));
  while(r.get_node_type() != xmlpp::TextReader::NodeType::Element) {
    if(!r.next())
      throw std::runtime_error(
        fmt::format("file doesn't contain XML data: {}", filename));
  }

  std::string componentName = r.get_name();
  if(componentName == "gui") {
    std::unique_ptr<Desktop> desktop(new Desktop());
    desktop->parse(r);
    return desktop;
  }
  else {
    return createComponent(componentName, r);
  }
}

std::unique_ptr<Component> parseEmbeddedComponent(xmlpp::TextReader& reader) {
  std::unique_ptr<Component> component;
  if(!reader.is_empty_element() && reader.read())
  while(reader.get_node_type() != xmlpp::TextReader::NodeType::EndElement) {
    if(reader.get_node_type() != xmlpp::TextReader::NodeType::Element) {
      reader.next();
      continue;
    }
    xmlpp::ustring name = reader.get_name();
    if(name == "DefineStyle") {
      parseStyleDef(reader);
    } else if(!component) {
      component = createComponent(name, reader);
    } else {
      unexpectedXmlElement(reader);
    }
    reader.next();
  }

  return component;
}


/** @file gui/ComponentLoader.cpp */
