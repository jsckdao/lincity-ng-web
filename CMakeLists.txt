## ---------------------------------------------------------------------- ##
 # CMakeLists.txt
 # This file is part of Lincity-NG.
 #
 # Copyright (C) 2023      Edu Garcia
 # Copyright (C) 2023-2025 David Bears <dbear4q@gmail.com>
 #
 # This program is free software; you can redistribute it and/or modify
 # it under the terms of the GNU General Public License as published by
 # the Free Software Foundation; either version 2 of the License, or
 # (at your option) any later version.
 #
 # This program is distributed in the hope that it will be useful,
 # but WITHOUT ANY WARRANTY; without even the implied warranty of
 # MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 # GNU General Public License for more details.
 #
 # You should have received a copy of the GNU General Public License along
 # with this program; if not, write to the Free Software Foundation, Inc.,
 # 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.
## ---------------------------------------------------------------------- ##

cmake_minimum_required(VERSION 3.21)

project(lincity-ng
  VERSION 2.15.0
  LANGUAGES CXX C
  DESCRIPTION "A city simulation game"
  HOMEPAGE_URL "https://github.com/lincity-ng/lincity-ng"
)
set(PROJECT_NAME_PRETTY "LinCity-NG")
set(APPSTREAM_ID "io.github.lincity_ng.lincity-ng")


### target platform
# This tree builds the WebAssembly (emscripten) target only.  See
# cmake/emscripten-toolchain.cmake and scripts/build-web.sh.
if(NOT EMSCRIPTEN)
  message(FATAL_ERROR
    "This source tree only supports the WebAssembly (emscripten) build.\n"
    "  Configure with:\n"
    "    emcmake cmake -DCMAKE_TOOLCHAIN_FILE=cmake/emscripten-toolchain.cmake \\\n"
    "                  -S . -B build/web\n"
    "  or simply run:  bash scripts/build-web.sh")
endif()


### dependencies
list(APPEND CMAKE_MODULE_PATH
  ${CMAKE_SOURCE_DIR}/mk/cmake/modules
  ${CMAKE_SOURCE_DIR}/mk/cmake/modules/SDL3
)
set(CMAKE_FIND_PACKAGE_PREFER_CONFIG TRUE)

# NOTE: LibXml2 has to be found in CONFIG mode.  The built-in FindLibXml2.cmake
# module inspects the *target* system and fails when cross compiling.
find_package(SDL3 3.2.0 REQUIRED)
find_package(SDL3_image REQUIRED)
find_package(SDL3_mixer REQUIRED)
find_package(SDL3_ttf REQUIRED)
find_package(LibXml2 2.15 CONFIG REQUIRED)

# fmt is used header-only from wasm-deps/src/fmt/include.  The include path and
# the FMT_HEADER_ONLY define are already set by the toolchain file; the
# interface target below just exposes them to the other targets.
add_library(fmt INTERFACE)
add_library(fmt::fmt ALIAS fmt)
target_include_directories(fmt SYSTEM INTERFACE ${WASM_FMT_INCLUDE_DIR})
target_compile_definitions(fmt INTERFACE FMT_HEADER_ONLY)

# zlib.  SDL3_image builds its vendored libpng against its own vendored zlib
# and installs that archive as libzlibstatic.a, exporting it as the imported
# target SDL3_image::external_zlib.  We reuse that exact archive so that the
# binary contains exactly ONE zlib implementation: it provides both the
# inflate/deflate that libpng needs and the gzopen/gzread/gzwrite/gzclose that
# the .scn.gz savegames need.
# (Do NOT additionally use emscripten's -sUSE_ZLIB=1 zlib port here: that
# would put a second zlib into the same binary.)
add_library(lincityng_zlib INTERFACE)
target_link_libraries(lincityng_zlib INTERFACE SDL3_image::external_zlib)


### build configurations
set(BUILD_TYPES Release MinSizeRel RelWithDebInfo BetaTest Debug DebugOpt None)
set_property(CACHE CMAKE_BUILD_TYPE PROPERTY STRINGS ${BUILD_TYPES})
string(TOUPPER "${BUILD_TYPES}" BUILD_TYPES_UPPER)
string(TOUPPER "${CMAKE_BUILD_TYPE}" BUILD_TYPE_UPPER)
if(NOT CMAKE_BUILD_TYPE)
	set(CMAKE_BUILD_TYPE Release)
	message(STATUS "No build type specified, defaulting to ${CMAKE_BUILD_TYPE}.")
elseif(NOT BUILD_TYPE_UPPER IN_LIST BUILD_TYPES_UPPER)
  # Make this an error eventually
  message(WARNING "Unrecognized build type: ${CMAKE_BUILD_TYPE}."
    " Use of unrecognized build types is deprecated."
    " See doc/BUILD_OPTIONS.md for a list of supported build types."
  )
	set(CMAKE_BUILD_TYPE None)
endif()
if(NOT CMAKE_BUILD_TYPE STREQUAL "Release")
  # The prebuilt SDL3 family packages only export a Release configuration.
  message(WARNING "The prebuilt wasm dependencies only provide a Release "
    "configuration.  Falling back to Release.")
  set(CMAKE_BUILD_TYPE Release)
endif()
set(CMAKE_CXX_FLAGS_RELEASE        "-O3 -w -DNDEBUG")
set(CMAKE_CXX_FLAGS_MINSIZEREL     "-Os -w -DNDEBUG")
set(CMAKE_CXX_FLAGS_RELWITHDEBINFO "-O3 -g -DNDEBUG")
set(CMAKE_CXX_FLAGS_BETATEST       "-O3 -g -w")
set(CMAKE_CXX_FLAGS_DEBUG          "-O0 -g -DDEBUG")
set(CMAKE_CXX_FLAGS_DEBUGOPT       "-O2 -g -DDEBUG")
set(CMAKE_CXX_FLAGS_NONE           "")
foreach(BType ${BUILD_TYPES})
	string(TOUPPER ${BType} BTYPE)
	set(CMAKE_CXX_FLAGS_${BTYPE} ${CMAKE_CXX_FLAGS_${BTYPE}}
		CACHE STRING "Flags used by the CXX compiler for ${BType} builds.")
	set(CMAKE_C_FLAGS_${BCONFIG} ${CMAKE_CXX_FLAGS_${BTYPE}}
		CACHE STRING "Flags used by the C compiler for ${BCONFIG} builds.")
endforeach()
set(VERSION_RELEASE "")
set(VERSION_MINSIZEREL "")
set(VERSION_RELWITHDEBINFO "debinfo")
set(VERSION_BETATEST "beta")
set(VERSION_DEBUG "debug")
set(VERSION_DEBUGOPT "debug")
set(VERSION_NONE "")


### options
# Native language support is not available in the web build: there is no
# gettext runtime and no libintl.  The _() / N_() / ngettext() helpers in
# src/util/gettextutil.hpp are stubs that return the original strings.
# (P4 replaces them with a runtime catalogue.)
set(ENABLE_NLS "NO" CACHE BOOL "Enable native language support")
add_compile_definitions(ENABLE_NLS=0)


### compilation options
set(CMAKE_CXX_STANDARD 17 CACHE STRING "C++ standard")
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS OFF)
add_compile_options("-fmacro-prefix-map=${CMAKE_SOURCE_DIR}=.")
if(UNIX)
	add_compile_definitions("UNIX")
endif()


### output
# The web build produces web/lincity-ng.js and web/lincity-ng.wasm.
set(LINCITYNG_WEB_OUTPUT_DIR "${CMAKE_SOURCE_DIR}/web" CACHE PATH
  "Directory the web build artefacts are written to")
set(CMAKE_RUNTIME_OUTPUT_DIRECTORY "${LINCITYNG_WEB_OUTPUT_DIR}")

# installation directories (only used to fill in src/config.h; the web build
# does not install anything)
set(CMAKE_INSTALL_BINDIR "bin")
set(CMAKE_INSTALL_DATADIR "share")
set(CMAKE_INSTALL_APPDATADIR "${CMAKE_INSTALL_DATADIR}/${CMAKE_PROJECT_NAME}")
set(CMAKE_INSTALL_FULL_BINDIR "${CMAKE_INSTALL_PREFIX}/${CMAKE_INSTALL_BINDIR}")
set(CMAKE_INSTALL_FULL_DATADIR "${CMAKE_INSTALL_PREFIX}/${CMAKE_INSTALL_DATADIR}")
set(CMAKE_INSTALL_FULL_APPDATADIR
  "${CMAKE_INSTALL_FULL_DATADIR}/${CMAKE_PROJECT_NAME}")

# The emscripten environments the build may target.  "web" is what the game
# is shipped with; "node" is useful for smoke tests (the game itself cannot
# run under node, because SDL3's video backend needs a browser).
set(LINCITYNG_WEB_ENVIRONMENT "web" CACHE STRING
  "emscripten ENVIRONMENT setting (web, worker, node)")

# TEMPORARY (P2-a): the parts of the game data that have not been moved to
# the on-demand fetch path yet are preloaded into the wasm data file, so
# that the game can be run without them being fetched.  P2-b moves them to
# the fetch path as well and switches this off.
set(LINCITYNG_WEB_PRELOAD_ASSETS "ON" CACHE STRING
  "Preload the directories listed in LINCITYNG_WEB_PRELOAD_DIRS into the wasm data file (temporary, removed in P2-b)")


### emscripten link options
# MAX_WEBGL_VERSION=2 is mandatory: the fixed function pipeline that the
# upstream OpenGL renderer uses is not available in WebGL2.  The build uses
# the SDL3 renderer (PainterSDL) instead, which is configured for
# opengles2/WebGL.
#
# IDBFS has to be exported explicitly, otherwise emscripten's link-time
# dead code elimination drops it and the savegame directory is not persistent.
#
# -fexceptions: emscripten disables C++ exception catching by default
# (-sDISABLE_EXCEPTION_CATCHING=1), which makes every `throw` abort the
# program.  LinCity-NG throws std::runtime_error in a lot of places (config
# parsing, savegame loading, XML parsing, ...), so catching has to be on.
# It has to be given at compile *and* link time, because the setting decides
# whether the unwinder runtime is linked in.
add_compile_options("-fexceptions")
add_link_options(
  "-fexceptions"
  "-sMAX_WEBGL_VERSION=2"
  "-sALLOW_MEMORY_GROWTH=1"
  "-sENVIRONMENT=${LINCITYNG_WEB_ENVIRONMENT}"
  "-lidbfs.js"
  "-sEXPORTED_RUNTIME_METHODS=FS,IDBFS,HEAPU8,UTF8ToString,stringToNewUTF8"
  # _asset_on_ready and _asset_on_error are called by the JavaScript side of
  # the asset bridge (see src/util/AssetManager.cpp).
  "-sEXPORTED_FUNCTIONS=_main,_malloc,_free,_asset_on_ready,_asset_on_error"
)

# TEMPORARY (P2-a): the parts of the game data that have not been moved to
# the on-demand fetch path yet are still preloaded into the wasm data file.
# This is the scenarios; they are read from the file system by the
# (unchanged) desktop code.  P2-b2-3 moves them to the fetch path as well
# and removes the preload completely.
#
# NOTE (P2-b2-2): the music is fetched on demand now, so it is not
# preloaded any more.  If the game still read the music from the file
# system, it would break here: the files are simply not there any more.
set(LINCITYNG_WEB_PRELOAD_DIRS "opening"
  CACHE STRING
  "The directories of web/assets that are preloaded into the wasm data file (temporary, removed in P2-b)")
if(LINCITYNG_WEB_PRELOAD_ASSETS)
  set(LINCITYNG_WEB_ASSETS_DIR "${CMAKE_SOURCE_DIR}/web/assets")
  if(NOT IS_DIRECTORY "${LINCITYNG_WEB_ASSETS_DIR}")
    message(FATAL_ERROR
      "The web assets are missing: ${LINCITYNG_WEB_ASSETS_DIR}\n"
      "  Generate them with:  bash scripts/prepare-assets.sh\n"
      "  Or disable the preload:  -DLINCITYNG_WEB_PRELOAD_ASSETS=OFF")
  endif()
  foreach(dir ${LINCITYNG_WEB_PRELOAD_DIRS})
    if(NOT IS_DIRECTORY "${LINCITYNG_WEB_ASSETS_DIR}/${dir}")
      message(FATAL_ERROR
        "The preloaded asset directory is missing: ${LINCITYNG_WEB_ASSETS_DIR}/${dir}\n"
        "  Generate the assets with:  bash scripts/prepare-assets.sh")
    endif()
    add_link_options("--preload-file=${LINCITYNG_WEB_ASSETS_DIR}/${dir}@/assets/${dir}")
    message(STATUS "  preloaded assets: ${LINCITYNG_WEB_ASSETS_DIR}/${dir} -> /assets/${dir}")
  endforeach()
endif()


### compute LinCity-NG version
set(LINCITYNG_VERSION_SUFFIX "" CACHE STRING
	"Custom version suffix to use; mostly useful for downstream packaging."
)
include(GetGitRevisionDescription)
if(DEFINED LINCITYNG_VERSION_SUFFIX AND NOT (LINCITYNG_VERSION_SUFFIX STREQUAL ""))
	set(FULL_PROJECT_VERSION "${PROJECT_VERSION}-${LINCITYNG_VERSION_SUFFIX}")
else()
	git_describe_working_tree(FULL_PROJECT_VERSION --match lincity-ng-*)
	if(FULL_PROJECT_VERSION)
		string(SUBSTRING ${FULL_PROJECT_VERSION} 11 -1 FULL_PROJECT_VERSION)
	else()
		set(FULL_PROJECT_VERSION "${PROJECT_VERSION}-unknown")
	endif()
endif()
if(VERSION_${BUILD_TYPE_UPPER})
  set(FULL_PROJECT_VERSION
    "${FULL_PROJECT_VERSION}-${VERSION_${BUILD_TYPE_UPPER}}"
  )
endif()
message(STATUS "LinCity-NG version: ${FULL_PROJECT_VERSION}")


### configure subdirectories
add_subdirectory(src)


### summary
message(STATUS "LinCity-NG web build")
message(STATUS "  emscripten    : ${EMSCRIPTEN_VERSION}")
message(STATUS "  wasm-deps     : ${WASM_DEPS_DIR}")
message(STATUS "  SDL3          : ${SDL3_VERSION}")
message(STATUS "  libxml2       : ${LIBXML2_VERSION_STRING}")
message(STATUS "  output        : ${LINCITYNG_WEB_OUTPUT_DIR}")
