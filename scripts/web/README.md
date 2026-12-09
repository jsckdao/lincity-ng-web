# Embedding LinCity-NG with `<game-lincity-ng>`

`game-lincity-ng.js` defines the custom element `<game-lincity-ng>`: it runs
the whole game (Emscripten → WebAssembly) inside a canvas that lives in the
ordinary DOM of your page. There is no iframe, no server-side code and no
build step on your side.

```html
<script src="/games/lincity-ng/game-lincity-ng.js"></script>
<game-lincity-ng width="1024" height="768" lang="zh_CN"></game-lincity-ng>
```

That is a complete page. The element fetches `lincity-ng.wasm` and the assets
from the directory the script was loaded from, starts the game and shows its
main menu.

---

## What you have to deploy

Copy the whole `web/` directory to your server (any static host will do) and
point the `<script src>` at `game-lincity-ng.js` inside it:

```
web/
  game-lincity-ng.js     the component (this file's subject)
  lincity-ng.js          the Emscripten loader
  lincity-ng.wasm        the game
  assets/                graphics, sounds, message catalogues, fonts, help
  README.md              this file
  embed-demo.html        a page that uses the API (a good starting point)
```

Requirements:

* a browser with WebGL 2 (or WebGL 1) and IndexedDB — current Chrome, Edge,
  Firefox and Safari all work;
* **no** `Cross-Origin-Opener-Policy` / `Cross-Origin-Embedder-Policy`
  headers: the game does not use threads, so it does not need
  `SharedArrayBuffer`;
* serve `.wasm` as `application/wasm` and `.js` as `text/javascript`
  (every static host does this by default);
* the game is fetched with `fetch()`, so it must be same-origin or served
  with CORS headers.

The assets are fetched **on demand**: the start-up payload is the loader, the
wasm file, the manifest and the main menu; the map graphics of a scenario,
the sounds and the help documents arrive while the game is running.

---

## Attributes

| Attribute | Default | Meaning |
|---|---|---|
| `width` | `1024` | the width of the game in pixels |
| `height` | `768` | the height of the game in pixels |
| `lang` | `autodetect` | the language the game starts in (`de`, `zh_CN`, `zh_TW`, `ja`, `ko`, `en`, `autodetect`, …) |
| `base` | the directory of this script | where the game files are; may be an absolute URL |
| `font-locked` | not set | `setFont()` is not allowed (see [Locking](#locking)) |
| `language-locked` | not set | `setLanguage()` and changes of `lang` are not allowed |

The two lock attributes are boolean attributes (present = locked); the
properties `fontLocked` and `languageLocked` are the easier way to set them.

`base` is only needed when the game files are not next to
`game-lincity-ng.js`:

```html
<game-lincity-ng base="https://cdn.example.org/lincity-ng/"></game-lincity-ng>
```

---

## Methods

| Member | Meaning |
|---|---|
| `whenReady` | a promise that is resolved when the main menu is interactive (and rejected when the game could not be started) |
| `setSize(w, h)` | change the size of the game **while it is running** |
| `setFont(data)` | use a font file of your own for the CJK text: `ArrayBuffer`, `TypedArray`, `Blob` or `File` |
| `setLanguage(lang)` | switch the language while the game is running |
| `listSaves()` | the files of the user data directory: `[{name, bytes, mtime}]` |
| `exportSave(name)` | the file as a `Blob`, byte for byte (the desktop version can read it) |
| `downloadSave(name)` | downloads the file |
| `importSave(file)` | adds a gzipped savegame: `Promise<{name, message, ok}>` (a file that is not a savegame resolves with `ok: false`, it does not reject) |
| `deleteSave(name)` | removes a file |
| `flush()` | writes the savegames into IndexedDB right now: `Promise` |
| `getCanvas()` | the canvas element |
| `getLanguage()` | the language the game runs in |
| `getModule()` | the Emscripten module, or `null` until the module exists |

```js
const game = document.querySelector('game-lincity-ng');
await game.whenReady;
game.setSize(1280, 720);
game.setLanguage('zh_TW');
```

`setFont()` and `setLanguage()` throw when the corresponding lock is set;
`setFont()` returns a promise when it is given a `Blob` or a `File`.
`getModule()` is only needed by a page that wants to call an exported
function of the game itself; it returns `null` before the module was created
(use `await game.whenReady`).

---

## Events

| Event | `detail` | When |
|---|---|---|
| `ready` | `{language}` | the main menu is interactive |
| `progress` | `{loaded, failed, pending, percent}` | the assets are being fetched |
| `saves-changed` | `[{name, bytes, mtime}]` | a file of the user data directory was added, changed or removed |
| `font-changed` | `{bytes, source}` | a font of the host page was handed over |
| `language-changed` | `{language}` | the language was switched |
| `lock-changed` | `{fontLocked, languageLocked}` | a lock was set or removed |
| `error` | an `Error` | the game could not be started |

`whenReady` (a promise) and the `error` property of the element are the
reliable ways to notice a failure: the `error` event can be dispatched before
a listener that is installed in a later `<script>` exists.

---

## Languages

The game ships these message catalogues:

```
ca cs da de el en es fr gd gl hu ja ko nl pl pt_BR ru sv tr zh_CN zh_TW
```

plus `autodetect`, which asks the browser (`navigator.language`).

* `lang="…"` is the language of the **start**; it wins over the language of
  the saved configuration.
* `setLanguage('…')` switches the language **while the game is running**. The
  catalogue of the new language is fetched, the fonts it needs are fetched and
  the interface is parsed again.
* The in-game options menu does **not** offer a language selection (nor a
  resolution or a fullscreen switch): the embedding page owns those.

---

## Fonts

The game has one font family (`sans`, DejaVu Sans). It has no CJK glyphs, so
a CJK fallback font is used for Chinese, Japanese and Korean. The fallback
font that ships with the game is a subset of Noto Sans CJK SC that covers
exactly the characters of the shipped catalogues, the interface and the
Chinese help documents.

If your site already has a CJK font, hand it to the game and the bundled one
is not downloaded at all:

```js
const buf = await (await fetch('/fonts/MySiteCJK.otf')).arrayBuffer();
game.setFont(buf);            // before or after the game has started
```

Notes:

* **The host font replaces the bundled one.** When the game is started with a
  font already set, `assets/fonts/NotoSansSC-Regular.otf` is never fetched.
* The vertical metrics of the font are **matched to the game's own font**
  before it is used (`hhea` and `OS/2` are rewritten in memory). Without that
  the CJK text would sit lower than the Latin text of the same line and its
  lower strokes would be clipped. Nothing of the font is changed on disk and
  nothing is uploaded anywhere: the bytes stay in the page.
* A font that does not contain the characters of the catalogue is accepted,
  but the game logs how many characters it cannot draw (`stderr`, i.e. the
  console of the browser) — those characters would be drawn as boxes.
* `setFont()` before the element is connected (or before `whenReady`) is the
  cheapest way: the game then never downloads its own CJK font.
* Only `.ttf` / `.otf` (sfnt) files are known to work. `.woff` / `.woff2`
  files are not tested and may be rejected by the font engine of the game.

---

## Savegames

The savegames and the configuration live in the **IndexedDB** database
`lincity_ng_userdata` of your page's origin. The files are the same
`.scn.gz` files the desktop version writes, so a save can be exported and
opened with the desktop game (and the other way round).

```js
const saves = game.listSaves();                 // [{name, bytes, mtime}]
game.downloadSave(saves[0].name);               // the browser downloads it
const result = await game.importSave(fileFromAnInput);   // {name, message, ok}
game.deleteSave('9_currentGameNG.scn.gz');
await game.flush();                             // write to IndexedDB now
```

`importSave()` does not reject a file that is not a savegame: it resolves
with `ok: false` and a `message` that says why. A file whose name does not
follow the `<slot>_<name>.gz` rule of the game is stored in the first free
slot of the "Load" menu as `<n>_imported.gz` (the `name` of the result).

A database of an older version of this port (named `/userdata`) is migrated
automatically the first time the game starts: the files are copied into
`lincity_ng_userdata` and the old database is deleted afterwards. A database
that already contains files is never overwritten — the old one is kept as a
backup.

**The component saves the game for you.** When the page is hidden or closed
(`visibilitychange`, `pagehide`, `beforeunload`) the running game is written
into the user data directory and the directory is synchronised with IndexedDB.
A page does not have to do anything for that; `flush()` only forces it earlier.

---

## Sizing

```js
game.setSize(1280, 720);                  // or:
game.setAttribute('width', '1280');
```

The game resizes the canvas and lays its interface out again. Two things to
know:

* the canvas must **not** have a fixed CSS size (`width`, `height`,
  `max-width`, …). SDL3 measures the canvas with `getBoundingClientRect()` to
  find out whether the page or SDL controls the size; when the page controls
  it, only the buffer behind the canvas changes and the game would be
  stretched;
* the menu needs a reasonable minimum size: the buttons of the main menu are
  64 pixels high, and seven of them do not fit into a canvas much lower than
  500 pixels.

---

## CSS

The component does **not** use a shadow root: SDL3 finds the canvas with
`document.querySelector()`, which does not cross a shadow boundary. The
canvas is therefore an ordinary element of your page.

| Class | Element |
|---|---|
| `game-lincity-ng-frame` | the wrapper (put the border, the padding and the margin here) |
| `game-lincity-ng-canvas` | the canvas — give it **no** border, padding or margin |
| `game-lincity-ng-overlay` | the progress overlay (gets the class `hidden` when it fades out) |
| `game-lincity-ng-progress`, `game-lincity-ng-progress-fill`, `game-lincity-ng-progress-text` | the progress bar |

The canvas must not have a border: SDL3 measures the border box, so a border
would shrink the drawing surface down to a few pixels.

**The right mouse button belongs to the game.** The component suppresses the
context menu of the browser on the canvas (LinCity-NG shows the information
about the tile under the cursor with the right button, and the context menu
would swallow the release of the button). The rest of your page keeps the
normal context menu.

---

## Locking

Whether the font and the language may be switched can be changed at any time:

```js
game.languageLocked = true;     // setLanguage() and changes of "lang" now throw
game.fontLocked = false;        // setFont() is allowed again
```

The locks only concern **switching at run time**. The `lang` attribute and a
font that is set before the game starts are still used as the initial values.

---

## Troubleshooting

| Symptom | Cause |
|---|---|
| `404` for `lincity-ng.wasm` or `assets/…` | the game files are not next to the script → set `base` |
| a blank canvas | the canvas has a CSS size or a border → see [CSS](#css) |
| `the game could not be started` | WebGL is not available (hardware acceleration switched off, or a headless browser without a GL backend) |
| nothing is saved | IndexedDB is blocked (private mode of some browsers, or storage pressure) — the game logs it |
| boxes instead of CJK characters | the font of the host page does not contain them; the game logs how many characters are missing |
| the game does not react to `setSize()` | the canvas has a fixed CSS size (see [Sizing](#sizing)) |

---

## A complete example

```html
<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>LinCity-NG</title>
<style>
  .game-lincity-ng-frame { border: 1px solid #333; display: inline-block; }
</style>
</head>
<body>

<game-lincity-ng id="game" width="1024" height="768" lang="autodetect"></game-lincity-ng>

<p>
  <label>Language
    <select id="lang">
      <option value="autodetect">autodetect</option>
      <option value="zh_CN">简体中文</option>
      <option value="zh_TW">繁體中文</option>
      <option value="ja">日本語</option>
      <option value="ko">한국어</option>
      <option value="en">English</option>
    </select>
  </label>
  <label><input type="checkbox" id="lock"> lock the language</label>
</p>
<p><button id="save">Download the current savegame</button></p>

<script src="game-lincity-ng.js"></script>
<script>
  const game = document.getElementById('game');

  document.getElementById('lang').addEventListener('change', (ev) => {
    try {
      game.setLanguage(ev.target.value);
    } catch (e) {
      console.warn(e.message);
    }
  });

  document.getElementById('lock').addEventListener('change', (ev) => {
    game.languageLocked = ev.target.checked;
  });

  document.getElementById('save').addEventListener('click', () => {
    const current = game.listSaves().find((f) => f.name.endsWith('.scn.gz'));
    if (current) { game.downloadSave(current.name); }
  });

  game.addEventListener('error', (ev) => {
    console.error('the game failed:', ev.detail);
  });
</script>
</body>
</html>
```
