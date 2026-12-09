# LinCity-NG: a city simulation game (WebAssembly port)

https://github.com/lincity-ng/lincity-ng

## Introduction

LinCity-NG is a city simulation game. It is a polished and improved
version of the classic LinCity game. In the game, you are required
to build and maintain a city. You can win the game either by
building a sustainable economy or by evacuating all citizens with
spaceships.

See the in-game help [F1] for how to play.

**This branch is a port of the game to the browser.** It is compiled to
WebAssembly with emscripten and runs in a web page: there is no native build
any more. Everything the game needs at run time is fetched from the web
server while the game is running, and the savegames live in the browser's
IndexedDB.

## What the web port does

* **Every runtime resource is fetched on demand.** The fonts, the GUI
  documents, the help documents, the images of the GUI, the 343 tile
  graphics, the sound effects, the music and the scenarios are requested with
  `fetch()` from the static server when the game needs them. The build
  produces no data file: `web/` contains `index.html`, `lincity-ng.js`,
  `lincity-ng.wasm`, `game-lincity-ng.js`, `embed-demo.html`, `README.md`
  (the integration guide of the component) and `assets/`, and nothing else.
* **The savegames and the configuration live in IndexedDB.** The user data
  directory of the game (`/userdata`) is mounted from the IndexedDB database
  `lincity_ng_userdata` before the game starts, so a reload of the page finds
  the configuration and the savegames again. The game is saved automatically
  when the page is hidden or closed.
* **The game can be embedded in another page.** `web/game-lincity-ng.js`
  defines the custom element `<game-lincity-ng>`: it puts the game into the
  ordinary DOM of the page (no iframe, no global variables) and exposes the
  savegames as an API. See [Embedding the game](#embedding-the-game-in-another-page).
* **Savegames can be exported and imported.** The API of the component lists
  the files of the user data directory: `exportSave()` returns a byte for byte
  copy (the desktop version of LinCity-NG can read it), `downloadSave()`
  hands it to the browser, `importSave()` adds a gzipped savegame (it appears
  in the "Load" menu of the game) and `deleteSave()` removes a file.
* **Many languages, including Chinese, Japanese and Korean.** The language is
  taken from the browser (`navigator.language`) unless the configuration or
  the embedding page says otherwise, and it can be switched while the game is
  running with `setLanguage()` -- the menu and the in-game interface follow
  without a reload. The list of the languages is built from the message
  catalogues that are shipped (`web/assets/locale/*.json`), so a language
  appears as soon as its catalogue is there. The CJK font is a subset of
  Noto Sans CJK SC and is only fetched when a CJK catalogue is used; a page
  that has a CJK font of its own can hand it over with `setFont()` and the
  font of the game is not downloaded at all.
* **The help documents are translated as well.** They are not part of the
  message catalogue: every language has its own directory of XML documents
  (`data/help/<lang>/`), and the game picks the directory of the current
  language, falling back to English for a topic that a language does not
  translate. The build ships the translations of the upstream project (German,
  Russian, French, Spanish, Greek, Turkish, ... ) and a machine translated
  Chinese version; the documents are fetched on demand, like every other
  resource.
* **Any static server can host it.** The build does not use pthreads or
  `SharedArrayBuffer`, so no `Cross-Origin-Opener-Policy` /
  `Cross-Origin-Embedder-Policy` headers are needed. `.wasm` should be served
  as `application/wasm`; when a server sends something else, emscripten logs
  "wasm streaming compile failed" and falls back to instantiating the module
  from an `ArrayBuffer`, so the game still starts.

## Building

Requirements:

* [emsdk](https://emscripten.org) (emscripten 7.0.1), activated with
  `source ~/.emsdk/emsdk_env.sh`
* `git`, `cmake`, a build tool (`make` or `ninja`)
* `xsltproc`, `rsync`, `python3` (with `fontTools`) and `xmllint` for the assets
  (`xmllint` is optional: the XML validation falls back to `python3`)

```bash
source ~/.emsdk/emsdk_env.sh

bash scripts/build-wasm-deps.sh     # SDL3 family, libxml2, fmt -> wasm-deps/install
bash scripts/prepare-assets.sh      # data/ -> web/assets (+ assets.idx manifest)
bash scripts/build-web.sh           # -> web/lincity-ng.js, web/lincity-ng.wasm
```

`scripts/build-wasm-deps.sh` clones and builds the third party libraries once
(SDL3, SDL3_ttf, SDL3_image, SDL3_mixer, libxml2, and fmt as a header-only
source). They are installed into `wasm-deps/install`, which is not part of the
repository; the script is idempotent and skips what is already there.
`scripts/prepare-assets.sh` is idempotent as well: it deletes the directories
it manages and builds them again.

`bash scripts/build-web.sh --clean` wipes the build directory first.

### The message catalogues and the CJK font

Two catalogues were machine translated with `scripts/translate-catalog.py`
(it calls the `mmx` client of the MiniMax API and caches every request below
`.opencode/tasks/add-cjk-languages/mm-cache/`, so a run can be interrupted and
restarted):

* `data/locale/ko.po` — Korean, translated from the English msgids;
* `data/locale/zh_TW.po` — Traditional Chinese, converted from the Simplified
  Chinese catalogue so that both use the same wording.

`data/locale/ja.po` comes from the upstream project (2007) and only covered
159 of the 417 msgids the current source tree uses. The gaps were filled with

```bash
python3 scripts/translate-catalog.py ja --fill
```

`--fill` translates **only** the live entries that have no usable translation
and writes every other block of the file back byte for byte, so the human
translations, the dead strings and the obsolete entries stay as they are. The
entries it adds are marked with `#. MT: machine translated (…), please
review.`

The Chinese help documents in `data/help/zh_CN/` were machine translated with
`scripts/translate-help.py` (same client, cache below
`.opencode/tasks/help-i18n/mm-cache/`). The script only replaces the visible
text; the file names, the elements, the attributes and the links are copied
byte for byte from the English original, because the game resolves the topic
of a link from the file name.

The CJK fallback font in `data/fonts/NotoSansSC-Regular.otf` is a subset of
**Noto Sans CJK SC** (the full font is not in the repository, only the subset
and its licence). When the CJK text changes, the subset has to be generated
again -- otherwise the new characters would be tofu:

```bash
python3 scripts/subset-font.py \
    noto-cjk/NotoSansCJKsc-Regular.otf \
    data/fonts/NotoSansSC-Regular.otf \
    --catalog web/assets/locale/zh_CN.json \
    --catalog web/assets/locale/zh_TW.json \
    --catalog web/assets/locale/ja.json \
    --catalog web/assets/locale/ko.json \
    --gui-dir data/gui --help-dir data/help/zh_CN --gb2312-level1
```

The source font has to be the **Pan-CJK** font
(`https://github.com/notofonts/noto-cjk/raw/main/Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf`,
16 MB): the region subset `Sans/SubsetOTF/SC/` (8 MB) has the traditional
Chinese characters and the kana but **no Hangul at all**, so the Korean
catalogue could not be covered with it.

The subset keeps **no OpenType layout features** (the default of the script,
`--all-layout-features` turns them on again): the font is only the fallback
for the CJK glyphs, the game shapes no vertical text and never sets a
language tag, and keeping the features pulls every alternate of every
character into the subset through the GSUB closure (8768 glyphs and 1.78 MB
instead of 4664 glyphs and 0.85 MB for the same 4663 code points).

`scripts/prepare-assets.sh` checks the coverage of the fonts and fails (or
warns, for the CJK languages) when a character of a catalogue or of a help
document cannot be drawn. It also gives the copy in `web/assets/fonts/` the
vertical metrics of `sans.ttf` (`scripts/match-font-metrics.py`), so the CJK
text lines up with the Latin text; the same is done in memory for a font that
a page hands over with `setFont()`.

## Hosting

Copy the contents of `web/` to any static web server, or serve it locally:

```bash
python3 -m http.server 8080 --directory web
# then open http://localhost:8080/
```

The game can be hosted in a subdirectory of a site: all asset URLs are
relative to the page.

## Embedding the game in another page

`web/game-lincity-ng.js` is a custom element: it puts the game into the
ordinary DOM of the page and gives the page an API for the savegames, the
size, the language and the fonts. There is no iframe and no global variable
-- the wasm module is created by a factory function, so the page keeps its
own `Module` (if it has one).

```html
<script src="/games/lincity-ng/game-lincity-ng.js"></script>

<game-lincity-ng id="game" width="1024" height="768" lang="zh_CN"></game-lincity-ng>

<script>
  const game = document.getElementById('game');
  game.addEventListener('ready', () => console.log('the game is running'));
</script>
```

**The complete integration guide is `web/README.md`** (it is copied from
`scripts/web/README.md` when the web build runs). What follows is the short
version.

### The attributes

| Attribute | Default | Meaning |
|---|---|---|
| `width` | `1024` | the width of the game (the canvas) in pixels |
| `height` | `768` | the height of the game (the canvas) in pixels |
| `lang` | `autodetect` | the language the game starts in: `de`, `zh_CN`, `zh_TW`, `ja`, `ko`, `en`, ... |
| `base` | the directory of the script | where the game files are: `lincity-ng.js`, `lincity-ng.wasm` and `assets/` |
| `font-locked` | `false` | `setFont()` is not allowed |
| `language-locked` | `false` | `setLanguage()` and changes of `lang` are not allowed |

`lang` decides the language at every start; without the attribute the
configuration of the last session wins, and `autodetect` asks the browser.

The options menu of the game has **no** resolution, language or fullscreen
row any more: those three are decided by the page (`width`/`height`,
`lang` / `setLanguage()`, and the browser itself for fullscreen).

`base` is only needed when the game files are not next to
`game-lincity-ng.js`; it may be an absolute URL.

The size of the game can be changed while it is running -- with
`setSize(w, h)` or by changing the `width` and the `height` attributes.
The game resizes the canvas of the page and lays its interface out again:

```js
game.setSize(1280, 720);
```

Two things to know about it: the canvas must not have a fixed CSS size
(SDL3 measures the canvas with `getBoundingClientRect()` to find out
whether the page or SDL controls the size -- when the page controls it,
only the buffer behind the canvas changes), and the menu of the game needs
a reasonable minimum size (the buttons of the main menu are 64 pixels
high, seven of them do not fit into a canvas that is much lower than 500
pixels).

The canvas is a normal element of the page (the component does not use a
shadow root, because SDL3 finds the canvas with `document.querySelector()`).
It has the class `game-lincity-ng-canvas`; give it **no** border, padding or
margin in CSS -- SDL3 measures the canvas with `getBoundingClientRect()`, so
a border would shrink the drawing surface. Put the frame on the wrapper
element `game-lincity-ng-frame` instead.

### The API

| Member | Meaning |
|---|---|
| `whenReady` | a promise that is resolved when the main menu is interactive |
| `setSize(w, h)` | change the size of the game while it is running |
| `setLanguage(lang)` | switch the language while the game is running |
| `setFont(data)` | use a CJK font of the page: `ArrayBuffer`, `TypedArray`, `Blob` or `File` |
| `listSaves()` | the files of the user data directory: `[{name, bytes, mtime}]` |
| `exportSave(name)` | the file as a `Blob`, byte for byte (the desktop version can read it) |
| `downloadSave(name)` | downloads the file |
| `importSave(file)` | adds a gzipped savegame: `Promise<{name, message, ok}>` (a file that is not a savegame resolves with `ok: false`) |
| `deleteSave(name)` | removes a file |
| `flush()` | writes the savegames into IndexedDB right now: `Promise` |
| `getCanvas()` | the canvas element |
| `getLanguage()` | the language the game was started with |
| `getModule()` | the Emscripten module (only needed to call exported functions) |

The events are `ready`, `saves-changed` (`event.detail` is the list of the
files), `progress` (`event.detail` is the progress of the asset loader),
`font-changed`, `language-changed`, `lock-changed` and `error`.

`setFont()` replaces the CJK font that is shipped with the game (which is
then not downloaded at all); the vertical metrics of the font are matched to
the font of the game before it is used, so the CJK text lines up with the
Latin text. The locks (`fontLocked` / `languageLocked`) can be set at any
time and only concern switching at run time: the values of the start are
still used.

The savegames live in the IndexedDB database `lincity_ng_userdata` of the
page. A database of an earlier version of this port (`/userdata`) is moved
into it automatically the first time the game starts.

The component also does two things that belong to the game, so that an
embedding page does not have to know about them: it saves the game when the
page is hidden or closed (`visibilitychange`, `pagehide`, `beforeunload`), and
it suppresses the context menu of the browser on the canvas (the right button
belongs to the game; the menu would swallow the release of the button).

Only one game per page: the game is a wasm module with one window and one
user data directory.

`web/embed-demo.html` is a small page that shows the whole thing.

## Verifying

```bash
node scripts/verify-web.js --out wasm-deps/verify
```

The script drives a headless Chrome through the game and writes
`verify-report.txt`, `network-requests*.txt` and screenshots into the output
directory. It checks, among other things, that the resources are fetched on
demand, that the savegames survive a reload, that an exported savegame is
byte for byte the one in IndexedDB, that the language can be switched without
a reload, that the help documents follow the language of the game, that no
glyph is missing, and that a foreign static server (`python3 -m http.server`)
can host the game.

## Known limitations

* The canvas has a fixed logical size (1024x768 in the page of the game, the
  size of the `width` and `height` attributes in the web component); making it
  responsive to the browser window (and HiDPI aware) is still open.
* Only one game per page: the game is a wasm module with one window, one
  user data directory and one IndexedDB database. A second `<game-lincity-ng>`
  on the same page reports an error instead of starting a second game.
* Only Chrome has been tested. Safari and Firefox should work -- the only
  browser API with a version requirement is `DecompressionStream`, which is
  used to validate an imported savegame and is skipped with a note when it is
  missing.
* Performance has only been measured with the software WebGL of a headless
  browser; a real GPU has not been measured.
* The help documents are machine translated into Chinese and the English
  texts are the source of the translation, so the Chinese wording is not
  always the one a native speaker would choose. The files carry a
  `MT:` comment that marks them for a review.
* The Korean and the Traditional Chinese message catalogues are machine
  translated, and the gaps of the Japanese catalogue of the upstream project
  were filled by machine translation as well (the human translations of 2007
  are untouched). The entries carry a `#. MT:` comment that marks them for a
  review.
* The translations of the upstream project have a few dead links (they point
  at topics that do not exist, e.g. `indistryh` instead of `industryh`); the
  help window reports them in the console and stays on the current page.
* The assets are requested with `cache: 'no-cache'`, so every page load
  asks the server for them again (a server that sends `ETag` /
  `Last-Modified` can still answer with "304 Not Modified"). That is
  deliberate for development (every request is visible in the Network panel)
  and should be changed for a deployment.

## Loading games from versions prior to 2.13.0

LinCity-NG 2.13.0 comes with a completely new load/save system that is,
unfortunately, not backward compatible. (Some old code just needed to go.) The
good news is all your hard work toward your super-city-utopia is not lost.

You can use the script located at `contrib/ldsv-format-convert/1328-to-2130.sh`
in the source code to convert your game to the new format. The script converts
games saved with Lincity-NG 2.12.x. And the script is likely to also work with
games created with earlier versions if you had "binary saving" and "seed
saving" options disabled.

Before using the script, first make a backup of the games you want to convert:
```
mv ~/.local/share/lincity-ng/<my-lincity-ng-game>.gz{,.orig}
```

Then use use the script by passing the old game as standard input, and saving
the new game to standard output:
```
./contrib/ldsv-format-convert/1328-to-2130.sh \
  < ~/.local/share/lincity-ng/<my-lincity-ng-game>.gz.orig \
  > ~/.local/share/lincity-ng/<my-lincity-ng-game>.gz
```

If your game is _very_ old, you may find it in the `~/.lincity-ng` directory
instead.

If the script gives an error, then most likely your game was saved in a format
that is incompatible with the script. To fix this, fire up a compatible version
of LinCity-NG (2.12.x recommended, but prior versions may work if
"binary saving" and "seed saving" are disabled), and load then save your game.
Once you do this, the recently-saved game should work with the script.

After using the script to convert your game, upon loading it with version
2.13.x, you should not see any warnings in the console -- particularly warnings
about unexpected elements. If you see any warnings, then please [report the
issue](https://github.com/lincity-ng/lincity-ng/issues/new) and include the file
you were trying to load. Such warnings could be indicative of critical errors in
the conversion script.

A converted game can be imported into the web version with the *Import* button
of the toolbar below the game.

## Contact

View the project on GitHub: https://github.com/lincity-ng/lincity-ng.

Report bugs and suggest features:
  https://github.com/lincity-ng/lincity-ng/issues.

See [CONTRIBUTING.md](CONTRIBUTING.md) for contributing guidelines.

## License

Copyright (C) 1995-2026 LinCity-NG contributors

This program is free software; you can redistribute it and/or modify
it under the terms of the GNU General Public License as published by
the Free Software Foundation; either version 2 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU General Public License for more details.

You should have received a copy of the GNU General Public License along
with this program; if not, write to the Free Software Foundation, Inc.,
51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.

The bundled Chinese font (`data/fonts/NotoSansSC-Regular.otf`, a subset of
Noto Sans SC) is licensed under the SIL Open Font License 1.1; the licence
text is in `data/fonts/OFL-NotoSansSC.txt`. The licences of the other data
files are in `COPYING-data.txt`, `COPYING-dll.txt` and `COPYING-fonts.txt`.
