/* ---------------------------------------------------------------------- *
 * src/lincity-ng/lc_gettext.hpp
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

#include <string>

/*
 * WEB BUILD STUB
 * ==============
 * There is no gettext runtime (and no libintl) in the web build, so the
 * helpers below simply return the original strings.  The signatures are
 * identical to the ones used by the desktop build, so that no call site has
 * to be changed.
 *
 * P4 replaces this with a runtime message catalogue that is fetched on
 * demand (see .opencode/tasks/lincity-ng-web-port/plan.md).
 */

#define N_(MSG) (MSG)

static const char *
_(const char *msg) {
  return msg;
}

static const std::string
_(const std::string& msg) {
  return msg;
}

/* Plural form.  Without a catalogue there is only one form, so the singular
 * is used for exactly one item and the plural for everything else. */
static const char *
ngettext(const char *singular, const char *plural, unsigned long n) {
  return (n == 1) ? singular : plural;
}

#endif // __LINCITYNG_LINCITYNG_LCGETTEXT_HPP__
