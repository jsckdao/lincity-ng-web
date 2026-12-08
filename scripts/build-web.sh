#!/usr/bin/env bash
#
# Build LinCity-NG for the browser (WebAssembly / emscripten).
#
#   bash scripts/build-web.sh              # configure + build
#   bash scripts/build-web.sh --clean      # wipe the build directory first
#   bash scripts/build-web.sh --jobs 4     # limit the number of parallel jobs
#   bash scripts/build-web.sh --preload    # preload the fallback directories
#   bash scripts/build-web.sh --no-preload # do not embed any assets in the wasm
#
# The result is written to web/lincity-ng.js and web/lincity-ng.wasm.
#
# NOTE about the preload:  the fonts, the GUI XML, the help documents and the
# images of the GUI are fetched from the web server while the game is running
# (that is the whole point of the asset layer, see src/util/AssetManager.hpp).
# The parts that have not been moved to the fetch path yet -- the tile images,
# the sounds, the music and the scenarios -- are still read from the wasm
# file system, so they are preloaded into the wasm data file
# (web/lincity-ng.data) and mounted at /assets.
#
# This "partial preload" is a TEMPORARY state of the P2 series: P2-b moves
# the remaining resources to the fetch path as well and then the preload has
# to be switched off completely (--no-preload /
# -DLINCITYNG_WEB_PRELOAD_ASSETS=OFF).
#
# Requirements:
#   * emsdk (https://emscripten.org) on PATH, or ~/.emsdk/emsdk_env.sh
#   * the prebuilt wasm dependencies in wasm-deps/ (see wasm-deps/build-deps.sh)
#   * the game assets in web/assets (see scripts/prepare-assets.sh)
#
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
DEPS="$ROOT/wasm-deps"
BUILD="$ROOT/build/web"
WEB="$ROOT/web"
JOBS="$(sysctl -n hw.ncpu 2>/dev/null || echo 4)"
CLEAN=0
PRELOAD=ON
# The directories that are still read from the wasm file system (temporary,
# removed in P2-b).  The other resources are fetched from the web server.
PRELOAD_DIRS="images/tiles;sounds;music;opening"

while [ $# -gt 0 ]; do
  case "$1" in
    --clean) CLEAN=1; shift ;;
    --jobs) JOBS="$2"; shift 2 ;;
    --jobs=*) JOBS="${1#--jobs=}"; shift ;;
    --preload) PRELOAD=ON; shift ;;
    --no-preload) PRELOAD=OFF; shift ;;
    --preload-dirs) PRELOAD_DIRS="$2"; shift 2 ;;
    --preload-dirs=*) PRELOAD_DIRS="${1#--preload-dirs=}"; shift ;;
    -h|--help)
      sed -n '2,25p' "$0" | sed 's/^# \{0,1\}//'
      exit 0 ;;
    *)
      echo "error: unknown argument: $1" >&2
      exit 1 ;;
  esac
done

# ---------------------------------------------------------------------------
# 1. emscripten
# ---------------------------------------------------------------------------
if ! command -v emcc >/dev/null 2>&1; then
  if [ -f "$HOME/.emsdk/emsdk_env.sh" ]; then
    # shellcheck disable=SC1091
    source "$HOME/.emsdk/emsdk_env.sh" >/dev/null
  fi
fi
if ! command -v emcc >/dev/null 2>&1; then
  echo "error: emcc not found." >&2
  echo "  Activate emsdk first:  source ~/.emsdk/emsdk_env.sh" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# 2. prebuilt dependencies
# ---------------------------------------------------------------------------
missing=0
for d in "$DEPS/install/lib/cmake/SDL3" \
         "$DEPS/install/lib/cmake/libxml2" \
         "$DEPS/src/fmt/include/fmt"; do
  if [ ! -d "$d" ]; then
    echo "error: missing prebuilt wasm dependency: $d" >&2
    missing=1
  fi
done
if [ "$missing" -ne 0 ]; then
  echo >&2
  echo "  The wasm dependencies have to be built once with:" >&2
  echo "    bash wasm-deps/build-deps.sh" >&2
  exit 1
fi

# ---------------------------------------------------------------------------
# 3. configure
# ---------------------------------------------------------------------------
if [ "$CLEAN" -eq 1 ]; then
  echo ">>> removing $BUILD"
  rm -rf "$BUILD"
fi
mkdir -p "$BUILD" "$WEB"

echo ">>> configuring (build dir: $BUILD)"
emcmake cmake \
  -S "$ROOT" \
  -B "$BUILD" \
  -DCMAKE_TOOLCHAIN_FILE="$ROOT/cmake/emscripten-toolchain.cmake" \
  -DCMAKE_BUILD_TYPE=Release \
  -DWASM_DEPS_DIR="$DEPS" \
  -DLINCITYNG_WEB_PRELOAD_ASSETS="$PRELOAD" \
  -DLINCITYNG_WEB_PRELOAD_DIRS="$PRELOAD_DIRS" \
  "$@"

# ---------------------------------------------------------------------------
# 4. build
# ---------------------------------------------------------------------------
echo ">>> building with $JOBS jobs"
cmake --build "$BUILD" --parallel "$JOBS"

if [ "$PRELOAD" = "OFF" ] && [ -f "$WEB/lincity-ng.data" ]; then
  echo ">>> removing the stale data file (the asset preload is disabled)"
  rm -f "$WEB/lincity-ng.data"
fi

# ---------------------------------------------------------------------------
# 5. copy the html shell
# ---------------------------------------------------------------------------
# The html shell lives in scripts/web/index.html (the web/ directory itself is
# a build artefact and is not tracked by git).
echo ">>> copying the html shell"
cp "$HERE/web/index.html" "$WEB/index.html"

echo
echo ">>> artefacts:"
ls -la "$WEB/lincity-ng.js" "$WEB/lincity-ng.wasm" "$WEB/index.html"
if [ "$PRELOAD" = "ON" ] && [ -f "$WEB/lincity-ng.data" ]; then
  ls -la "$WEB/lincity-ng.data"
fi
echo
echo "Serve the 'web' directory with any static file server to play."
