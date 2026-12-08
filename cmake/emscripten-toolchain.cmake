## ---------------------------------------------------------------------- ##
 # cmake/emscripten-toolchain.cmake
 # This file is part of Lincity-NG.
 #
 # CMake toolchain file for the WebAssembly (emscripten) build.
 #
 # Usage:
 #   emcmake cmake -DCMAKE_TOOLCHAIN_FILE=<repo>/cmake/emscripten-toolchain.cmake \
 #                 -S . -B build/web
 #
# It wraps emscripten's own toolchain file (Modules/Platform/Emscripten.cmake)
# and then applies the overrides that the web build needs.
 #
# WHY THE OVERRIDES ARE NEEDED (see .opencode/tasks/lincity-ng-web-port/state.md)
#
#   1. CMAKE_FIND_ROOT_PATH_MODE_PACKAGE
#      Emscripten's toolchain file sets this to ONLY, which makes find_package()
#      ignore the self-built dependency prefix in wasm-deps/install.
#
#   2. SDL3_DIR
#      The emscripten sysroot ships an "sdl3" port (SDL 3.4.2).  Without an
#      explicit SDL3_DIR, find_package(SDL3) silently resolves to that port
#      and mixes two different SDL3 builds (and two different ABIs) into one
#      binary.  The same problem does not affect SDL3_ttf/image/mixer, which
#      have no ports.
#
#   3. CMAKE_PREFIX_PATH / LibXml2_DIR
#      find_package(LibXml2) must run in CONFIG mode (the built-in
#      FindLibXml2.cmake module is broken when cross-compiling), so the
#      package config directory has to be discoverable.
## ---------------------------------------------------------------------- ##

# ---------------------------------------------------------------------------
# Locate emscripten's own platform toolchain file and include it.
# ---------------------------------------------------------------------------
if(NOT DEFINED EMSCRIPTEN_ROOT_PATH)
  if(DEFINED ENV{EMSCRIPTEN}
     AND EXISTS "$ENV{EMSCRIPTEN}/cmake/Modules/Platform/Emscripten.cmake")
    set(EMSCRIPTEN_ROOT_PATH "$ENV{EMSCRIPTEN}")
  elseif(DEFINED ENV{EMSDK}
     AND EXISTS "$ENV{EMSDK}/upstream/emscripten/cmake/Modules/Platform/Emscripten.cmake")
    set(EMSCRIPTEN_ROOT_PATH "$ENV{EMSDK}/upstream/emscripten")
  else()
    find_program(_LINCITYNG_EMCC emcc)
    if(_LINCITYNG_EMCC)
      get_filename_component(_LINCITYNG_EMCC_DIR "${_LINCITYNG_EMCC}" DIRECTORY)
      if(EXISTS "${_LINCITYNG_EMCC_DIR}/cmake/Modules/Platform/Emscripten.cmake")
        set(EMSCRIPTEN_ROOT_PATH "${_LINCITYNG_EMCC_DIR}")
      endif()
    endif()
    unset(_LINCITYNG_EMCC CACHE)
  endif()
endif()

if(NOT EMSCRIPTEN_ROOT_PATH
   OR NOT EXISTS "${EMSCRIPTEN_ROOT_PATH}/cmake/Modules/Platform/Emscripten.cmake")
  message(FATAL_ERROR
    "Could not locate emscripten's CMake toolchain file.\n"
    "  Activate emsdk first:   source ~/.emsdk/emsdk_env.sh\n"
    "  or pass:                -DEMSCRIPTEN_ROOT_PATH=/path/to/emscripten")
endif()

include("${EMSCRIPTEN_ROOT_PATH}/cmake/Modules/Platform/Emscripten.cmake")


# ---------------------------------------------------------------------------
# Prebuilt wasm dependencies
# ---------------------------------------------------------------------------
get_filename_component(_LINCITYNG_REPO_ROOT "${CMAKE_CURRENT_LIST_DIR}/.." ABSOLUTE)

set(WASM_DEPS_DIR "${_LINCITYNG_REPO_ROOT}/wasm-deps" CACHE PATH
  "Directory holding the prebuilt wasm dependencies (SDL3 family, libxml2, fmt)")
set(WASM_DEPS_PREFIX "${WASM_DEPS_DIR}/install" CACHE PATH
  "Install prefix of the prebuilt wasm dependencies")
set(WASM_FMT_INCLUDE_DIR "${WASM_DEPS_DIR}/src/fmt/include" CACHE PATH
  "Include directory of the fmt library (used header-only)")

if(NOT EXISTS "${WASM_DEPS_PREFIX}/lib/cmake/SDL3"
   OR NOT EXISTS "${WASM_DEPS_PREFIX}/lib/cmake/libxml2")
  message(FATAL_ERROR
    "The prebuilt wasm dependencies are missing or incomplete:\n"
    "  expected: ${WASM_DEPS_PREFIX}/lib/cmake/{SDL3,libxml2}\n"
    "  found:    ${WASM_DEPS_DIR}\n"
    "  Build them with:  bash scripts/build-wasm-deps.sh")
endif()

if(NOT EXISTS "${WASM_FMT_INCLUDE_DIR}/fmt/format.h")
  message(FATAL_ERROR
    "The fmt sources are missing: ${WASM_FMT_INCLUDE_DIR}\n"
    "  They are fetched by scripts/build-wasm-deps.sh")
endif()


# ---------------------------------------------------------------------------
# find_package() search configuration
# ---------------------------------------------------------------------------

# MUST be BOTH: ONLY hides ${WASM_DEPS_PREFIX} from find_package().
set(CMAKE_FIND_ROOT_PATH_MODE_PACKAGE BOTH)

if(NOT "${WASM_DEPS_PREFIX}" IN_LIST CMAKE_PREFIX_PATH)
  list(APPEND CMAKE_PREFIX_PATH "${WASM_DEPS_PREFIX}")
endif()
set(CMAKE_PREFIX_PATH "${CMAKE_PREFIX_PATH}" CACHE STRING
  "Search prefixes used by find_package()" FORCE)

# Explicitly point at our own packages so that the emscripten sysroot's
# "sdl3" port cannot win the lookup.
set(SDL3_DIR "${WASM_DEPS_PREFIX}/lib/cmake/SDL3" CACHE PATH
  "Directory containing SDL3Config.cmake")
set(LibXml2_DIR "${WASM_DEPS_PREFIX}/lib/cmake/libxml2" CACHE PATH
  "Directory containing libxml2-config.cmake")


# ---------------------------------------------------------------------------
# fmt: header-only, no find_package()
# ---------------------------------------------------------------------------
include_directories("${WASM_FMT_INCLUDE_DIR}")
add_compile_definitions(FMT_HEADER_ONLY)
