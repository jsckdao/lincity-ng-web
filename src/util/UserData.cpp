/* ---------------------------------------------------------------------- *
 * src/util/UserData.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2026      LinCity-NG web port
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

/**
 * @file UserData.cpp
 */

#include "util/UserData.hpp"

#include <emscripten/emscripten.h>  // for EM_JS

#include <algorithm>                 // for sort
#include <chrono>                    // for duration_cast, milliseconds
#include <cstdint>                   // for int64_t, uint64_t
#include <filesystem>                // for directory_iterator, path
#include <string>                    // for string, to_string
#include <system_error>              // for error_code
#include <utility>                   // for move
#include <vector>                    // for vector

#include "lincity-ng/Config.hpp"     // for Config

/*
 * The configuration is created in main().  Before that there is no user data
 * directory, so the scan has to be able to do without it.
 */
extern Config *configPtr;

namespace {

/** One file of the user data directory. */
struct FileEntry {
  std::string name;
  uint64_t bytes = 0;
  int64_t mtime = 0;
};

/**
 * The signature of the list that was pushed to JavaScript last.
 *
 * The signature is the name, the size and the modification time of every
 * file; it changes exactly when the list changes.
 */
std::string g_lastSignature;

/*
 * The JavaScript side of the bridge.
 *
 * The list is pushed as one JSON string: that way only one pointer has to
 * be marshalled, instead of one pointer per file.  (The body of an EM_JS
 * block is plain JavaScript -- no C casts!)
 */
EM_JS(void, js_userdata_update, (const char* json), {
  var text = UTF8ToString(json);
  var list = [];
  try {
    var parsed = JSON.parse(text);
    if (parsed && parsed.length) {
      list = parsed;
    }
  } catch (e) {
    console.warn('[userdata] could not parse the file list: ' + e);
  }
  globalThis.__lincityUserData = list;
  if (typeof globalThis.__lincityUserDataUpdate === 'function') {
    try { globalThis.__lincityUserDataUpdate(list); } catch (e) { }
  }
});

/** Escape a file name for the JSON string. */
std::string escapeJson(const std::string& s) {
  std::string out;
  out.reserve(s.size() + 8);
  for(char c : s) {
    switch(c) {
    case '"':  out += "\\\""; break;
    case '\\': out += "\\\\"; break;
    case '\n': out += "\\n"; break;
    case '\r': out += "\\r"; break;
    case '\t': out += "\\t"; break;
    default:
      if(static_cast<unsigned char>(c) < 0x20) {
        // A control character: use the \u escape.
        static const char* hex = "0123456789abcdef";
        out += "\\u00";
        out += hex[(static_cast<unsigned char>(c) >> 4) & 0xf];
        out += hex[static_cast<unsigned char>(c) & 0xf];
      }
      else {
        out += c;
      }
    }
  }
  return out;
}

/**
 * The modification time of a file in milliseconds since the Unix epoch.
 *
 * The epoch of std::filesystem::file_time_type is not the Unix epoch, so the
 * difference to "now" is used to get a comparable number.  Returns 0 when
 * the time cannot be read.
 */
int64_t modificationTime(const std::filesystem::path& p) {
  std::error_code ec;
  const std::filesystem::file_time_type t =
    std::filesystem::last_write_time(p, ec);
  if(ec)
    return 0;
  using clock = std::filesystem::file_time_type::clock;
  const clock::time_point now = clock::now();
  const int64_t delta = std::chrono::duration_cast<std::chrono::milliseconds>(
    t - now).count();
  const int64_t nowMs =
    std::chrono::duration_cast<std::chrono::milliseconds>(
      std::chrono::system_clock::now().time_since_epoch()).count();
  return nowMs + delta;
}

}  // namespace

void
userdata::scan() {
  if(!configPtr)
    return;

  const std::filesystem::path dir = configPtr->userDataDir.get();

  std::error_code ec;
  if(!std::filesystem::is_directory(dir, ec))
    return;

  std::vector<FileEntry> entries;
  for(std::filesystem::directory_iterator it(dir, ec);
      !ec && it != std::filesystem::directory_iterator();
      it.increment(ec))
  {
    const std::filesystem::path& p = it->path();
    std::error_code fileEc;
    if(!std::filesystem::is_regular_file(p, fileEc))
      continue;
    FileEntry entry;
    entry.name = p.filename().string();
    const uintmax_t size = std::filesystem::file_size(p, fileEc);
    entry.bytes = fileEc ? 0 : static_cast<uint64_t>(size);
    entry.mtime = modificationTime(p);
    entries.push_back(std::move(entry));
  }
  if(ec)
    return;

  std::sort(entries.begin(), entries.end(),
    [](const FileEntry& a, const FileEntry& b) { return a.name < b.name; });

  // The signature of the list: it changes exactly when the list changes.
  std::string signature;
  for(const FileEntry& entry : entries) {
    signature += entry.name;
    signature += ':';
    signature += std::to_string(entry.bytes);
    signature += ':';
    signature += std::to_string(entry.mtime);
    signature += ';';
  }
  if(signature == g_lastSignature)
    return;
  g_lastSignature = signature;

  // The list as one JSON string.
  std::string json = "[";
  for(size_t i = 0; i < entries.size(); i++) {
    if(i)
      json += ',';
    json += "{\"name\":\"";
    json += escapeJson(entries[i].name);
    json += "\",\"bytes\":";
    json += std::to_string(entries[i].bytes);
    json += ",\"mtime\":";
    json += std::to_string(entries[i].mtime);
    json += "}";
  }
  json += "]";

  js_userdata_update(json.c_str());
}

/** @file util/UserData.cpp */
