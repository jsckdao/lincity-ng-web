#!/usr/bin/env bash
#
# scripts/build-wasm-deps.sh — build the third party libraries of the web build
#
#   bash scripts/build-wasm-deps.sh            # everything that is missing
#   bash scripts/build-wasm-deps.sh libxml2    # only one component
#   bash scripts/build-wasm-deps.sh --list     # the components
#
# The web build does not use the emscripten ports of SDL3: it builds its own
# SDL3 family, libxml2 and fmt into one prefix (wasm-deps/install), so that a
# single CMAKE_PREFIX_PATH works for the whole project and so that exactly one
# SDL3 and one zlib end up in the binary.  See cmake/emscripten-toolchain.cmake
# for the details.
#
# The sources are cloned into wasm-deps/src, the build trees go to
# wasm-deps/build, the logs to wasm-deps/logs.  wasm-deps/ itself is ignored by
# git: it is a workspace, not part of the repository.
#
# Requirements:
#   * emsdk (emscripten 7.0.1) activated, or ~/.emsdk/emsdk_env.sh
#   * git, cmake, make/ninja
#
# Components and versions (the versions matter: SDL3_ttf needs its vendored
# freetype/harfbuzz, and fmt has to be >= 12.0 because fmt 11 does not include
# <stdlib.h> and emscripten's libc++ does not pull it in transitively):
#
#   fmt          12.2.0            header-only, only cloned
#   libxml2      v2.15.4           static
#   SDL3         release-3.4.22    static, no pthreads (no COOP/COEP needed)
#   SDL3_ttf     release-3.2.2     static, vendored freetype + harfbuzz
#   SDL3_image   release-3.4.10    static, PNG (vendored libpng) + JPG (stb)
#   SDL3_mixer   release-3.2.6     static, WAVE + Ogg Vorbis (stb_vorbis)
#
# zlib is not built here on purpose: SDL3_image builds its vendored zlib and
# installs it as libzlibstatic.a (imported target SDL3_image::external_zlib),
# which the project reuses so that the binary contains exactly one zlib.
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DEPS="$ROOT/wasm-deps"
SRC="$DEPS/src"
BUILD="$DEPS/build"
PREFIX="$DEPS/install"
LOGS="$DEPS/logs"

ALL_COMPONENTS="fmt libxml2 SDL3 SDL3_ttf SDL3_image SDL3_mixer"

# ---------------------------------------------------------------------------
# emscripten
# ---------------------------------------------------------------------------
if ! command -v emcc >/dev/null 2>&1; then
  if [ -f "$HOME/.emsdk/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.emsdk/emsdk_env.sh" >/dev/null 2>&1
  fi
fi
if ! command -v emcc >/dev/null 2>&1; then
  echo "error: emcc not found." >&2
  echo "  Activate emsdk first:  source ~/.emsdk/emsdk_env.sh" >&2
  exit 1
fi

JOBS="$(sysctl -n hw.ncpu 2>/dev/null || nproc 2>/dev/null || echo 4)"

mkdir -p "$SRC" "$BUILD" "$PREFIX" "$LOGS"

# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

# clone <name> <url> <tag>
clone() {
  local name="$1" url="$2" tag="$3"
  if [ ! -d "$SRC/$name/.git" ]; then
    echo ">>> cloning $name @ $tag"
    git clone --recursive --depth 1 --branch "$tag" "$url" "$SRC/$name"
  fi
  # The vendored build options of SDL3_ttf/SDL3_image depend on the
  # submodules (freetype, harfbuzz, libpng, ...).
  if [ -f "$SRC/$name/.gitmodules" ]; then
    echo ">>> ensuring the submodules of $name"
    git -C "$SRC/$name" submodule update --init --recursive --depth 1
  fi
}

# build <name> <source dir> <extra cmake args...>
build() {
  local name="$1"; shift
  local srcdir="$1"; shift
  echo ">>> configuring $name"
  emcmake cmake -S "$srcdir" -B "$BUILD/$name" \
    -DCMAKE_INSTALL_PREFIX="$PREFIX" \
    -DCMAKE_PREFIX_PATH="$PREFIX" \
    -DSDL3_DIR="$PREFIX/lib/cmake/SDL3" \
    -DCMAKE_BUILD_TYPE=Release \
    -DBUILD_SHARED_LIBS=OFF \
    "$@" > "$LOGS/$name-configure.log" 2>&1
  echo ">>> building $name ($JOBS jobs)"
  cmake --build "$BUILD/$name" --parallel "$JOBS" > "$LOGS/$name-build.log" 2>&1
  echo ">>> installing $name"
  cmake --install "$BUILD/$name" > "$LOGS/$name-install.log" 2>&1
}

# installed <path relative to the prefix>  -> true when it is already there
installed() {
  [ -e "$PREFIX/$1" ]
}

# ---------------------------------------------------------------------------
# the components
# ---------------------------------------------------------------------------

do_fmt() {
  if [ -f "$SRC/fmt/include/fmt/format.h" ]; then
    echo ">>> fmt is already there"
    return
  fi
  clone fmt https://github.com/fmtlib/fmt 12.2.0
  echo ">>> fmt is header-only, nothing to build"
}

do_libxml2() {
  if installed lib/cmake/libxml2; then
    echo ">>> libxml2 is already installed"
    return
  fi
  clone libxml2 https://gitlab.gnome.org/GNOME/libxml2 v2.15.4
  # Only the reader (parsing from memory) and the writer (saving the
  # configuration and the savegames) are needed.
  build libxml2 "$SRC/libxml2" \
    -DLIBXML2_WITH_PROGRAMS=OFF \
    -DLIBXML2_WITH_TESTS=OFF \
    -DLIBXML2_WITH_PYTHON=OFF \
    -DLIBXML2_WITH_ICONV=OFF \
    -DLIBXML2_WITH_MODULES=OFF \
    -DLIBXML2_WITH_THREADS=OFF \
    -DLIBXML2_WITH_HTTP=OFF \
    -DLIBXML2_WITH_HTML=OFF \
    -DLIBXML2_WITH_ZLIB=OFF \
    -DLIBXML2_WITH_DOCS=OFF \
    -DLIBXML2_WITH_OUTPUT=ON \
    -DLIBXML2_WITH_WRITER=ON \
    -DLIBXML2_WITH_READER=ON
}

do_SDL3() {
  if installed lib/cmake/SDL3; then
    echo ">>> SDL3 is already installed"
    return
  fi
  clone SDL3 https://github.com/libsdl-org/SDL release-3.4.22
  # No pthreads on purpose: the game must not need the COOP/COEP headers.
  build SDL3 "$SRC/SDL3" \
    -DSDL_STATIC=ON -DSDL_SHARED=OFF \
    -DSDL_TESTS=OFF -DSDL_EXAMPLES=OFF \
    -DSDL_PTHREADS=OFF
}

do_SDL3_ttf() {
  if installed lib/cmake/SDL3_ttf; then
    echo ">>> SDL3_ttf is already installed"
    return
  fi
  clone SDL3_ttf https://github.com/libsdl-org/SDL_ttf release-3.2.2
  build SDL3_ttf "$SRC/SDL3_ttf" \
    -DSDLTTF_VENDORED=ON -DSDLTTF_HARFBUZZ=ON -DSDLTTF_PLUTOSVG=OFF \
    -DSDLTTF_SAMPLES=OFF -DSDLTTF_INSTALL=ON
}

do_SDL3_image() {
  if installed lib/cmake/SDL3_image; then
    echo ">>> SDL3_image is already installed"
    return
  fi
  clone SDL3_image https://github.com/libsdl-org/SDL_image release-3.4.10
  # PNG through the vendored libpng (which also installs the zlib archive the
  # project reuses), JPG through stb_image.  Everything else is off: the game
  # only ships PNG and JPG.
  build SDL3_image "$SRC/SDL3_image" \
    -DSDLIMAGE_VENDORED=ON \
    -DSDLIMAGE_PNG=ON -DSDLIMAGE_JPG=ON -DSDLIMAGE_BACKEND_STB=ON \
    -DSDLIMAGE_AVIF=OFF -DSDLIMAGE_WEBP=OFF -DSDLIMAGE_TIF=OFF -DSDLIMAGE_SVG=OFF \
    -DSDLIMAGE_XCF=OFF -DSDLIMAGE_XPM=OFF -DSDLIMAGE_XV=OFF -DSDLIMAGE_QOI=OFF \
    -DSDLIMAGE_PCX=OFF -DSDLIMAGE_PNM=OFF -DSDLIMAGE_LBM=OFF -DSDLIMAGE_ANI=OFF \
    -DSDLIMAGE_GIF=OFF -DSDLIMAGE_BMP=OFF -DSDLIMAGE_TGA=OFF -DSDLIMAGE_JXL=OFF \
    -DSDLIMAGE_PNG_SAVE=OFF -DSDLIMAGE_JPG_SAVE=OFF \
    -DSDLIMAGE_TESTS=OFF -DSDLIMAGE_SAMPLES=OFF -DSDLIMAGE_INSTALL=ON
}

do_SDL3_mixer() {
  if installed lib/cmake/SDL3_mixer; then
    echo ">>> SDL3_mixer is already installed"
    return
  fi
  clone SDL3_mixer https://github.com/libsdl-org/SDL_mixer release-3.2.6
  # WAVE and Ogg Vorbis (through the bundled stb_vorbis) are all the game
  # uses.
  build SDL3_mixer "$SRC/SDL3_mixer" \
    -DSDLMIXER_WAVE=ON -DSDLMIXER_VORBIS_STB=ON \
    -DSDLMIXER_VORBIS_VORBISFILE=OFF \
    -DSDLMIXER_AIFF=OFF -DSDLMIXER_VOC=OFF -DSDLMIXER_AU=OFF \
    -DSDLMIXER_FLAC=OFF -DSDLMIXER_MP3=OFF -DSDLMIXER_MOD=OFF -DSDLMIXER_MIDI=OFF \
    -DSDLMIXER_OPUS=OFF -DSDLMIXER_GME=OFF -DSDLMIXER_WAVPACK=OFF \
    -DSDLMIXER_TESTS=OFF -DSDLMIXER_EXAMPLES=OFF -DSDLMIXER_INSTALL=ON
}

# ---------------------------------------------------------------------------
# main
# ---------------------------------------------------------------------------
if [ "${1:-}" = "--list" ]; then
  echo "$ALL_COMPONENTS"
  exit 0
fi

components="${*:-$ALL_COMPONENTS}"
for c in $components; do
  case "$c" in
    fmt|libxml2|SDL3|SDL3_ttf|SDL3_image|SDL3_mixer) "do_$c" ;;
    *) echo "error: unknown component: $c (see --list)" >&2; exit 2 ;;
  esac
done

echo
echo ">>> done. installed into $PREFIX"
ls -la "$PREFIX"/lib/*.a 2>/dev/null || true
echo
echo "next:  bash scripts/prepare-assets.sh && bash scripts/build-web.sh"
