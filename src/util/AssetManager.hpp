/* ---------------------------------------------------------------------- *
 * src/util/AssetManager.hpp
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
 * @file AssetManager.hpp
 *
 * The asset layer of the web build.
 *
 * Every runtime resource (fonts, GUI XML, help documents, images) is
 * fetched from the static web server with fetch() while the game is running
 * and is kept in memory.  The C++ side never opens a file for those.
 *
 * The bridge between C++ and JavaScript is deliberately tiny:
 *
 *   C++  --request(path)-->  EM_JS  --fetch()-->  static server
 *   C++  <--asset_on_ready(path, ptr, len)--  JavaScript
 *
 * The JavaScript side owns the request queue (concurrency limit 6) and the
 * progress statistics for the loading screen.  The C++ side owns the
 * received bytes and the completion callbacks.
 *
 * IMPORTANT (learned the hard way in the P0-d spike):
 *
 *   * The body of an EM_JS block is plain JavaScript.  No C casts!
 *   * An exported wasm function does NOT convert a JS string to a `const
 *     char*` argument.  The path has to be marshalled into the wasm heap
 *     with stringToNewUTF8() and freed on the C++ side.
 *   * The heap view has to be the module scope HEAPU8, not Module.HEAPU8:
 *     with ALLOW_MEMORY_GROWTH the latter is a stale snapshot.
 */

#ifndef __LINCITYNG_UTIL_ASSETMANAGER_HPP__
#define __LINCITYNG_UTIL_ASSETMANAGER_HPP__

#include <cstddef>
#include <cstdint>
#include <filesystem>
#include <functional>
#include <string>
#include <vector>

namespace assets {

/** Statistics of the asset fetcher (used by the loading screen). */
struct Stats {
  size_t requested = 0;   ///< number of assets that were requested
  size_t loaded = 0;      ///< number of assets that arrived
  size_t failed = 0;      ///< number of assets that could not be fetched
  size_t pending = 0;     ///< number of requests that have not settled yet
  size_t bytes = 0;       ///< number of bytes in memory
};

/**
 * Initialise the asset layer.
 *
 * baseUrl is the URL prefix of the assets, relative to the page (e.g.
 * "assets/").  It has to be relative so that the game can be hosted in any
 * subdirectory of a web server.
 */
void init(const std::string& baseUrl);

/**
 * The root of the assets inside the wasm file system ("/assets" in the web
 * build).  It is stripped from absolute paths by toKey().
 */
void setFsRoot(const std::string& root);

/**
 * Request an asset.  Idempotent: an asset that is already known (in flight,
 * loaded or failed) is not requested a second time.
 */
void request(const std::string& path);

/** True if the asset was fetched successfully. */
bool isReady(const std::string& path);

/** The bytes of a successfully fetched asset, or nullptr. */
const std::vector<uint8_t>* get(const std::string& path);

/**
 * True if the asset is listed in the manifest (assets.idx).
 *
 * The manifest is used to avoid requests that are bound to fail (the tile
 * list contains a few dozen dangling references) and to find out whether a
 * help topic exists at all.
 */
bool exists(const std::string& path);

/** Drop the cached bytes of an asset (frees the memory). */
void release(const std::string& path);

/** Number of requests that have not settled yet. */
size_t pendingCount();

/** Statistics for the loading screen. */
Stats stats();

/**
 * Run the pending completion callbacks.
 *
 * Has to be called from the main loop: the callbacks may create GUI
 * components, which must not happen in the middle of a fetch callback.
 */
void tick();

/**
 * Call done() once all the given assets have settled (either successfully or
 * with an error).  The callback runs in the next tick().
 */
void whenAll(const std::vector<std::string>& paths, std::function<void()> done);

/** Call done() once the given asset has settled. */
void whenSettled(const std::string& path, std::function<void()> done);

/**
 * Recursively fetch an XML tree.
 *
 * The root XML is fetched, then scanned for the attributes that reference
 * other resources ("src" and "background").  Every ".png" is requested as
 * an image, every ".xml" is fetched recursively as another XML tree.
 * done() runs in the main loop when everything has settled (a failure
 * counts as "settled", it is only reported in the log).
 */
void loadTree(const std::string& rootXmlPath, std::function<void()> done);

/** Like loadTree(), but also waits for the given additional assets. */
void loadTree(const std::string& rootXmlPath,
              const std::vector<std::string>& extraAssets,
              std::function<void()> done);

/**
 * Tell the browser that the game is ready.
 *
 * The JavaScript side uses this to hide the loading overlay.
 */
void notifyUiReady();

/**
 * Tell the browser that more data is being loaded.
 *
 * Shows the loading overlay again (it was hidden by notifyUiReady()) and
 * replaces its caption with the given label, e.g. when the map graphics
 * are fetched after the menu was already interactive.
 */
void notifyUiBusy(const std::string& label);

/**
 * Convert a path into an asset key: a path relative to the assets root,
 * with forward slashes.
 */
std::string toKey(const std::filesystem::path& path);

/**
 * All the assets of the manifest whose path starts with the given prefix,
 * sorted alphabetically.  Used to enumerate e.g. the help topics.
 */
std::vector<std::string> list(const std::string& prefix);

} // namespace assets

#endif // __LINCITYNG_UTIL_ASSETMANAGER_HPP__


/** @file util/AssetManager.hpp */
