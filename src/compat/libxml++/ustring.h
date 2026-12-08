/* ---------------------------------------------------------------------- *
 * src/compat/libxml++/ustring.h
 * This file is part of Lincity-NG.
 *
 * WebAssembly compatibility layer for libxml++ (glibmm).
 *
 * The upstream project links against libxml++-5.0, which pulls in glibmm and
 * therefore cannot be built for wasm.  LinCity-NG only uses `xmlpp::ustring`
 * as "an UTF-8 string", so we provide a drop-in replacement that is backed by
 * std::string.
 *
 * This header is found through the include path entry <repo>/src/compat, so
 * that the existing `#include <libxml++/ustring.h>` statements in the sources
 * keep working without any modification.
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

#ifndef __LINCITYNG_COMPAT_LIBXMLPP_USTRING_H__
#define __LINCITYNG_COMPAT_LIBXMLPP_USTRING_H__

#include <string>

namespace xmlpp {

/**
 * Drop-in replacement for Glib::ustring.
 *
 * The upstream code only ever uses it as an opaque UTF-8 string: it is
 * constructed from C strings, compared against string literals, and passed
 * to the XML helpers.  std::string provides all of that.
 */
using ustring = std::string;

} // namespace xmlpp

#endif // __LINCITYNG_COMPAT_LIBXMLPP_USTRING_H__
