#!/usr/bin/env bash
#
# Build LinCity-NG for the browser (WebAssembly / emscripten).
#
#   bash scripts/build-web.sh              # configure + build
#   bash scripts/build-web.sh --clean      # wipe the build directory first
#   bash scripts/build-web.sh --jobs 4     # limit the number of parallel jobs
#
# The result is written to web/lincity-ng.js and web/lincity-ng.wasm.
#
# NOTE about the assets:  there is no preload any more.  Every runtime
# resource -- the fonts, the GUI XML, the help documents, the images of the
# GUI, the tile images, the sound effects, the music and the scenarios -- is
# fetched from the web server while the game is running (see
# src/util/AssetManager.hpp).  The build produces no data file, and the wasm
# file system contains nothing but the savegames of the user (which are
# mounted from IndexedDB).
#
# Requirements:
#   * emsdk (https://emscripten.org) on PATH, or ~/.emsdk/emsdk_env.sh
#   * the prebuilt wasm dependencies in wasm-deps/ (see scripts/build-wasm-deps.sh)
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

while [ $# -gt 0 ]; do
  case "$1" in
    --clean) CLEAN=1; shift ;;
    --jobs) JOBS="$2"; shift 2 ;;
    --jobs=*) JOBS="${1#--jobs=}"; shift ;;
    -h|--help)
      sed -n '2,23p' "$0" | sed 's/^# \{0,1\}//'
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
  echo "    bash scripts/build-wasm-deps.sh" >&2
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
  "$@"

# ---------------------------------------------------------------------------
# 4. build
# ---------------------------------------------------------------------------
echo ">>> building with $JOBS jobs"
cmake --build "$BUILD" --parallel "$JOBS"

# The assets are fetched from the web server; there is no data file.  A file
# of an earlier build (with the preload) must not stay behind: it would be
# served to the browser and would make the verification believe that the
# assets are still preloaded.
if [ -f "$WEB/lincity-ng.data" ]; then
  echo ">>> removing the stale data file (there is no preload any more)"
  rm -f "$WEB/lincity-ng.data"
fi

# ---------------------------------------------------------------------------
# 5. copy the web shell
# ---------------------------------------------------------------------------
# The html shell and the web component live in scripts/web/ (the web/ directory
# itself is a build artefact and is not tracked by git):
#
#   index.html          the page of the game
#   game-lincity-ng.js  the web component <game-lincity-ng> and the shared
#                       savegame logic (window.LinCityUserData)
#   embed-demo.html     a page that shows how the component is embedded
echo ">>> copying the web shell"
for f in "$HERE"/web/*; do
  cp "$f" "$WEB/$(basename "$f")"
done

echo
echo ">>> artefacts:"
ls -la "$WEB/lincity-ng.js" "$WEB/lincity-ng.wasm" "$WEB/index.html" \
       "$WEB/game-lincity-ng.js"
echo
echo "Serve the 'web' directory with any static file server to play."
echo "The game can also be embedded in another page with the web component:"
echo "  <script src=\".../game-lincity-ng.js\"></script>"
echo "  <game-lincity-ng width=\"1024\" height=\"768\" lang=\"zh_CN\"></game-lincity-ng>"
