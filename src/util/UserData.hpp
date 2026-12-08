/* ---------------------------------------------------------------------- *
 * src/util/UserData.hpp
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
 * @file UserData.hpp
 *
 * The list of the files in the user data directory.
 *
 * The user data directory (/userdata) holds the configuration file and the
 * savegames.  It is mounted from IndexedDB (see the preRun hook of
 * scripts/web/index.html), so that the savegames survive a reload of the
 * page.
 *
 * The browser needs to know which files are there: the savegame menu of the
 * game lists them, and the export/import of the savegames (a later
 * sub-task) works on them.  scan() therefore publishes the list to
 * JavaScript:
 *
 *   globalThis.__lincityUserData = [{name, bytes, mtime}, ...]
 *
 * A hook, globalThis.__lincityUserDataUpdate(list), is called with the same
 * list, so that the page can react to the change.
 *
 * The scan is called once per frame, but the list is only pushed when it
 * really changed: the directory holds a handful of files, so the scan is
 * cheap, but pushing the list every frame would be noise.
 */

#ifndef __LINCITYNG_UTIL_USERDATA_HPP__
#define __LINCITYNG_UTIL_USERDATA_HPP__

namespace userdata {
  /**
   * Scan the user data directory and push the list of its files to
   * JavaScript when the list changed.
   *
   * Does nothing when the configuration is not there yet (the user data
   * directory does not exist before Config::init() has run).
   */
  void scan();
}

#endif

/** @file util/UserData.hpp */
