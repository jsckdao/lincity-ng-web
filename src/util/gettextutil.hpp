/* ---------------------------------------------------------------------- *
 * src/util/gettextutil.hpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2025      David Bears <dbear4q@gmail.com>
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

#ifndef __LINCITYNG_LINCITYNG_LCGETTEXT_HPP__
#define __LINCITYNG_LINCITYNG_LCGETTEXT_HPP__

#ifndef ENABLE_NLS
#define ENABLE_NLS false
#endif

#include <cstddef>   // for size_t
#include <string>    // for basic_string, operator+
#include <utility>   // for pair
#include <vector>    // for vector

/*
 * THE RUNTIME MESSAGE CATALOGUE
 * =============================
 * There is no gettext runtime (and no libintl) in the web build.  The
 * catalogue is a JSON document that is fetched from the web server while the
 * game is running (see scripts/po2json.py and i18n::loadCatalog below).
 *
 * The helpers below have exactly the signatures of the desktop build, so
 * that none of the ~480 call sites has to be changed:
 *
 *   _(msgid)          the translation of a message
 *   ngettext(s, p, n)  the translation of a message with a plural form
 *   N_(msg)           marks a string for the extractor (no translation)
 *
 * The declarations live in this header, the definitions in
 * src/util/gettextutil.cpp: the catalogue is a single global object, not
 * one per translation unit.
 *
 * The const char* that _() returns stays valid when the language is
 * switched: every translated string is interned in a global, append only
 * pool (see the comment in gettextutil.cpp).
 */

#define N_(MSG) (MSG)

/** The translation of a message; the msgid itself if it is not translated. */
const char* _(const char* msg);

/** The translation of a message; the msgid itself if it is not translated. */
std::string _(const std::string& msg);

/**
 * The translation of a message with a plural form.
 *
 * The form is chosen with the plural expression of the catalogue (the
 * "Plural-Forms" header of the po file).  Without a catalogue the singular
 * is used for exactly one item and the plural for everything else.
 */
const char* ngettext(const char* singular, const char* plural, unsigned long n);

namespace i18n {

/**
 * Load a message catalogue.
 *
 * The data is the content of a JSON file that scripts/po2json.py produced.
 * The catalogue is only replaced when the data could be parsed completely;
 * a malformed document leaves the previous catalogue in place.
 *
 * @return true when the catalogue was loaded.
 */
bool loadCatalog(const char* data, std::size_t size);

/** Forget the current catalogue (the strings stay in the pool). */
void clearCatalog();

/**
 * The language of the current catalogue ("zh_CN", ...).
 *
 * "C" when there is no catalogue, which is the name of the C locale of
 * gettext and means "no translation".
 */
const std::string& language();

/** The number of the messages of the current catalogue. */
std::size_t messageCount();

/** The number of the plural forms of the current catalogue. */
unsigned long nplurals();

/** The message of the last failed loadCatalog() (empty when it succeeded). */
const std::string& error();

/**
 * All the messages of the current catalogue (the msgid and the msgstr).
 *
 * This is only used by the native test of the catalogue and for debugging;
 * the game itself looks the messages up with _().
 */
std::vector<std::pair<std::string, std::string> > messages();

/**
 * All the plural entries of the current catalogue (the msgid and the forms).
 *
 * This is only used by the native test of the catalogue and for debugging.
 */
std::vector<std::pair<std::string, std::vector<std::string> > > pluralEntries();

/**
 * Normalise a language name to the name of a catalogue.
 *
 * "zh-CN" becomes "zh_CN", a codeset ("zh_CN.UTF-8") and a modifier
 * ("de_DE@euro") are removed.
 */
std::string normalizeLanguage(const std::string& language);

} // namespace i18n

#endif // __LINCITYNG_LINCITYNG_LCGETTEXT_HPP__
