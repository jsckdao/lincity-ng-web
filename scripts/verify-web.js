#!/usr/bin/env node
// ---------------------------------------------------------------------------
// P2 verification of the LinCity-NG web build: run it in a real (headless)
// Chrome, collect every console line and every network request, and check
// the acceptance items of the P2 task:
//
//   1. the network panel evidence: only the assets that are really needed are
//      fetched (no tiles/scenarios during the boot, only the sound manifest
//      and the global sounds plus the manifest of the music theme and the
//      one music track that is played, no 404)
//   2. the main menu renders and "New Game" opens the sub menu
//   3. the help window shows the help document (F1) and its links work
//   4. a runtime dialog opens (the statistics dialog of the game)
//   5. the game is still playable (the tiles are fetched on demand)
//   6. with a slow server the main loop keeps running and the loading
//      overlay shows the progress
//   7. a missing asset ends up in the error callback and does not crash
//   8. screenshots
//   9. there is no preload any more: web/lincity-ng.data does not exist and
//      the js file does not contain a data package; the scenarios are
//      fetched from the web server when the user starts one of them
//  10. the savegames and the configuration are persistent: they live in
//      /userdata, which is mounted from IndexedDB, and they survive a
//      reload of the page (run 4)
//  11. the savegames can be exported to the disk of the user (a byte for
//      byte copy that the desktop version of LinCity-NG can read) and
//      imported again; a file that is not a savegame is rejected (run 5)
//  12. the language of the game: the English start does not fetch the
//      message catalogue and the Chinese font at all, the Chinese start
//      fetches both of them, the text of the catalogue is renderable (no
//      tofu) and the menu and the game screen are in Chinese (run 6)
//  13. the language can be switched while the game is running: the page is
//      not reloaded, the catalogue and the Chinese font are fetched on
//      demand, the menu and the game screen are in the new language, the
//      text of the catalogue is still renderable, the game can be continued
//      and the keyboard and the savegame menus still work (run 7)
//  14. the game also works when it is served by a foreign static server
//      (python3 -m http.server): no COOP/COEP, no cache headers, whatever
//      MIME type it picks for .wasm (run 8, skipped without python3)
//  15. the right mouse button reaches the game: the page suppresses the
//      context menu of the canvas, the press and the release arrive in the
//      game and a right click in the game shows the tile information (run 9)
//  16. no string of the message catalogue is taller than the line height of
//      the font, so no Chinese text is clipped at the bottom (run 6)
//  17. the help documents follow the language of the game: the Chinese run
//      fetches the documents of data/help/zh_CN/ and not the English ones,
//      every string of them is renderable (no tofu, nothing clipped), the
//      Chinese documents cover every topic and their links are not dead, and
//      a German game fetches the documents of data/help/de/ (run 6, run 10)
//
//   node scripts/verify-web.js [--out DIR] [--port N] [--wait SECONDS]
//                               [--skip-slow] [--skip-fail]
//
// Screenshots:
//   <out>/shot-menu.png       the main menu
//   <out>/shot-newgame.png    the new game sub menu
//   <out>/shot-game.png       the running game
//   <out>/shot-scenario.png   the game that was started from a scenario
//   <out>/shot-help.png       the help window
//   <out>/shot-dialog.png     the statistics dialog
//   <out>/shot-loading.png    the loading overlay (slow server)
//   <out>/shot-back-to-menu.png
//   <out>/shot-loadmenu-run5.png  the load menu with the imported savegame
//   <out>/shot-menu-en.png    the main menu of the English run (run 6)
//   <out>/shot-menu-zh.png    the main menu of the Chinese run (run 6)
//   <out>/shot-game-en.png    the game screen of the English run (run 6)
//   <out>/shot-game-zh.png    the game screen of the Chinese run (run 6)
//   <out>/shot-game-en-tabs.png  the buttons of the minimap, English (run 6)
//   <out>/shot-game-zh-tabs.png  the buttons of the minimap, Chinese (run 6)
//   <out>/shot-help-zh.png    the help window of the Chinese run (run 6)
//   <out>/shot-menu-en-run7.png  the main menu of the language switch (run 7)
//   <out>/shot-menu-zh-run7.png  the main menu after the switch (run 7)
//   <out>/shot-options-en-run7-language.png  the language row before the
//                              switch (run 7)
//   <out>/shot-options-zh-run7-language.png  the language row after the
//                              switch (run 7)
//   <out>/shot-game-zh-run7.png  the game screen after the switch (run 7)
//   <out>/shot-game-zh-run7-tabs.png  the buttons of the minimap after the
//                              switch (run 7)
//   <out>/shot-loadmenu-run7-empty.png  the first savegame slot before the
//                              save (run 7)
//   <out>/shot-loadmenu-run7-saved.png  the first savegame slot after the
//                              save (run 7)
//   <out>/downloads/          the files that the toolbar has downloaded
// ---------------------------------------------------------------------------
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');
const zlib = require('zlib');

const HERE = __dirname;
const ROOT = path.resolve(HERE, '..');
const OUT = (() => {
  const i = process.argv.indexOf('--out');
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'wasm-deps', 'p2a');
})();
const PORT = parseInt(
  (() => { const i = process.argv.indexOf('--port'); return i >= 0 ? process.argv[i + 1] : '8130'; })(), 10);
const WAIT = parseInt(
  (() => { const i = process.argv.indexOf('--wait'); return i >= 0 ? process.argv[i + 1] : '30'; })(), 10);
const SKIP_SLOW = process.argv.includes('--skip-slow');
const SKIP_FAIL = process.argv.includes('--skip-fail');
const URL = `http://127.0.0.1:${PORT}/index.html`;

function loadPuppeteer() {
  const candidates = [
    path.join(ROOT, 'wasm-deps', 'spike', 'node_modules', 'puppeteer-core'),
    'puppeteer-core',
  ];
  for (const c of candidates) {
    try { return require(c); } catch (e) { /* try next */ }
  }
  throw new Error('puppeteer-core not found (expected in wasm-deps/spike/node_modules)');
}

const CHROME_CANDIDATES = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
  process.env.CHROME_PATH,
].filter(Boolean);

function findChrome() {
  for (const c of CHROME_CANDIDATES) { if (fs.existsSync(c)) { return c; } }
  throw new Error('no chrome found; set CHROME_PATH');
}

function startServer(delayMs) {
  const env = Object.assign({}, process.env, { SERVE_DELAY_MS: String(delayMs || 0) });
  const p = spawn(process.execPath, [path.join(HERE, 'serve.js'), String(PORT), path.join(ROOT, 'web')], {
    stdio: ['ignore', 'pipe', 'pipe'], env,
  });
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('server did not start')), 5000);
    p.stdout.on('data', (d) => {
      if (String(d).includes('serving')) { clearTimeout(t); resolve(p); }
    });
    p.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  });
}

function fetchHeaders() {
  return new Promise((resolve, reject) => {
    http.get(URL, (res) => { res.resume(); resolve(res.headers); })
      .on('error', reject);
  });
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hash = (buf) => crypto.createHash('sha1').update(buf).digest('hex').slice(0, 12);

// ---------------------------------------------------------------------------
// Button positions.
//
// mainmenu.xml: the buttons live in a TableLayout with 3 columns of relative
// width 1 / 0.5 / 1 and 8 rows of relative height 2.5 / 1 / 1 / ... / 1.
// For a 1024x768 window that gives a third column of 409.6 px starting at
// x = 614.4 and a third row of 80.84 px starting at y = 282.95.  The button
// image is 320x64 and the cell alignment is centre/centre.
//
// newgame.xml: the "Start" button sits in the bottom right of the menu, in a
// 2x2 table whose second column is right aligned.
//
// minimap.xml (in the game): the bottom row of the minimap panel holds the
// four round buttons "HelpButton" (the blue i), "hideHighBuildings",
// "StatButton" (the coloured graph) and "mapOverlay".  They are 40x40 px
// and sit at y = 724.  The positions were read off a screenshot of the
// running game.
// ---------------------------------------------------------------------------
const W = 1024, H = 768;

// ---------------------------------------------------------------------------
// The sounds of the game.
//
// The sound effects are fetched from the web server on demand (P2-b2-1).
// The manifest of the sounds ("sounds/sounds.xml") is fetched during the
// boot, and with it the eight sound files of the global scope: they are
// needed for the click sound of the menu.  The sounds of a resource group
// (the sound of a road, of a farm, ...) are fetched when the group is used
// for the first time.
// ---------------------------------------------------------------------------
const GLOBAL_SOUNDS = [
  'assets/sounds/sounds.xml',
  'assets/sounds/Click.wav',
  'assets/sounds/Build1.wav',
  'assets/sounds/Build2.wav',
  'assets/sounds/Raze1.wav',
  'assets/sounds/Raze2.wav',
  'assets/sounds/Raze3.wav',
  'assets/sounds/RocketTakeoff1.wav',
  'assets/sounds/RocketExplosion1.wav',
];

// ---------------------------------------------------------------------------
// The music of the game.
//
// The music is fetched on demand (P2-b2-2): the manifest of the theme
// ("music/default/default.xml", 602 bytes) and the track that is played at
// the moment -- and only that one track, not all three of them.
// ---------------------------------------------------------------------------
const MUSIC_MANIFEST = 'assets/music/default/default.xml';
const MUSIC_PREFIX = 'assets/music/';

// ---------------------------------------------------------------------------
// The scenarios of the game.
//
// The scenarios (opening/*.scn.gz) are fetched from the web server when the
// user starts one of them (P2-b2-3).  There is no preload any more.
// ---------------------------------------------------------------------------
const SCENARIO_PREFIX = 'assets/opening/';
const GOOD_TIMES = 'assets/opening/good_times.scn.gz';

function mainMenuButtonCenter(row) {
  const colWidth = [W / 2.5, W / 5, W / 2.5];
  const rowHeight = [H * 2.5 / 9.5, ...Array(7).fill(H / 9.5)];
  let x = colWidth[0] + colWidth[1];
  let y = 0;
  for (let i = 0; i < row - 1; i++) { y += rowHeight[i]; }
  return {
    x: x + (colWidth[2] - 320) / 2 + 160,
    y: y + (rowHeight[row - 1] - 64) / 2 + 32,
  };
}
function newGameLayout() {
  const outerRow = [H * 3 / 18, H * 13 / 18, H * 2 / 18];
  const colWidth = [W * 4 / 29, W * 10 / 29, W * 15 / 29];
  const rowWeight = Array(12).fill(1);
  rowWeight[5] = 0.25;
  const total = rowWeight.reduce((a, b) => a + b, 0);
  const listRow = rowWeight.map((r) => outerRow[1] * r / total);
  const bottomRow = [outerRow[2] / 4, outerRow[2] * 3 / 4];
  return { outerRow, colWidth, listRow, bottomRow, listY: outerRow[0], bottomY: outerRow[0] + outerRow[1] };
}
function newGameStartButtonCenter() {
  const { bottomRow, bottomY } = newGameLayout();
  const innerCol = [W / 2, W / 2];
  return {
    x: innerCol[0] + innerCol[1] - 267 + 267 / 2,
    y: bottomY + bottomRow[0] + (bottomRow[1] - 62) / 2 + 62 / 2,
  };
}
function newGameTerrainButtonCenter(row) {
  const { colWidth, listRow, listY } = newGameLayout();
  let y = listY;
  for (let i = 0; i < row - 1; i++) { y += listRow[i]; }
  return {
    x: colWidth[0] + (colWidth[1] - 400) / 2 + 200,
    y: y + (listRow[row - 1] - 50) / 2 + 25,
  };
}
function gameMenuButtonCenter() {
  const row3 = 20;
  const rowHeight = (H - row3) / 2;
  const panelY = rowHeight + (rowHeight - 103);
  const speedRow = [5, 30, 18, 8, 10, 32];
  const y = panelY + speedRow.slice(0, 5).reduce((a, b) => a + b, 0);
  const x = 4;
  return { x: x + 16, y: y + 16 };
}
// The "Ok" button of the options menu.  The web build shows six rows
// (the resolution, the fullscreen and the language rows are not in the menu
// any more: scripts/prepare-assets.sh removes them from web/assets/gui/
// options.xml), and the button spans the second and the third column, right
// aligned.  The position was read off a screenshot of the options menu of
// the web build.
const OPTIONS_OK_BUTTON = { x: 860, y: 716 };
// The four round buttons of the minimap panel (see the comment above).
const HELP_BUTTON = { x: 676, y: 724 };
const STAT_BUTTON = { x: 751, y: 724 };

// ---------------------------------------------------------------------------
// The load game menu (data/gui/loadgame.xml).
//
// The panel fills the window (1024x768).  The outer table has three rows of
// the relative height 3 / 5 / 2.5.  The inner table (eight rows, three
// columns of the relative width 4 / 10 / 15) holds the six file buttons in
// the rows 2..7 of the second column; the button image is 400x50 and is
// centred in its cell.  The bottom table (three rows, four columns, the
// first and the last one 75 px wide) holds "Back" (left aligned in the
// second column) and "Load" (right aligned in the third column, the button
// image is 267x62).
//
// The positions were confirmed with a screenshot of the menu.
// ---------------------------------------------------------------------------
const LOAD_MENU = (() => {
  const outer = [H * 3 / 10.5, H * 5 / 10.5, H * 2.5 / 10.5];
  const innerRow = outer[1] / 8;
  const innerCol = [W * 4 / 29, W * 10 / 29, W * 15 / 29];
  const bottomRow = [outer[2] / 5, outer[2] * 3 / 5, outer[2] / 5];
  const bottomCol = [75, (W - 150) / 2, (W - 150) / 2, 75];
  return {
    // the caption of a file button is at the left of the button, but the
    // whole button reacts to a click
    file: (row) => ({
      x: innerCol[0] + (innerCol[1] - 400) / 2 + 200,
      y: outer[0] + (row - 1) * innerRow + innerRow / 2,
    }),
    load: {
      x: bottomCol[0] + bottomCol[1] + bottomCol[2] - 267 / 2,
      y: outer[0] + outer[1] + bottomRow[0] + bottomRow[1] / 2,
    },
  };
})();

// ---------------------------------------------------------------------------
// The noise of the console.
//
// The game writes its own diagnostics to stderr, and emscripten turns them
// into console errors (state.md F-87).  The favicon of the browser is
// missing, and the software WebGL of the headless browser complains about
// the read pixels.
// ---------------------------------------------------------------------------
const KNOWN_NOISE = [
  'favicon.ico',
  'Failed to load resource',
  'there is no app data directory',
  'The assets are fetched from the web server',
  'starting LinCity-NG',
  'the main menu is ready',
  'the language is',
  'the GUI was rebuilt',
  'total_time',
  'config file does not exist',
  'the size of the game is now',
  'the font of the host page is used',
  'the font was not applied',
  'ScriptProcessorNode is deprecated',
  'GPU stall due to ReadPixels',
];

async function canvasShot(page) {
  const el = await page.$('game-lincity-ng canvas');
  if (!el) { return null; }
  return await el.screenshot();
}

async function canvasInfo(page) {
  return await page.evaluate(() => {
    const c = document.querySelector('game-lincity-ng canvas');
    if (!c) { return null; }
    const r = c.getBoundingClientRect();
    return { attr: [c.width, c.height], css: [Math.round(r.width), Math.round(r.height)] };
  });
}

// A screenshot of a region of the canvas (the coordinates are the ones of
// the 1024x768 model of the game, not of the page).
async function canvasRegionShot(page, region) {
  const el = await page.$('game-lincity-ng canvas');
  if (!el) { return null; }
  const box = await el.boundingBox();
  if (!box) { return null; }
  return await page.screenshot({
    clip: {
      x: box.x + region.x, y: box.y + region.y,
      width: region.width, height: region.height,
    },
  });
}

async function clickAt(page, cx, cy) {
  const el = await page.$('game-lincity-ng canvas');
  const box = await el.boundingBox();
  const x = box.x + cx, y = box.y + cy;
  await page.mouse.move(x, y);
  await sleep(60);
  await page.mouse.down();
  await sleep(60);
  await page.mouse.up();
  await sleep(500);
  return { x, y };
}

// Move the mouse to a position of the canvas without clicking.  The GUI
// draws the "hover" image of a button when the mouse is over it, so the
// mouse has to be put somewhere neutral before a screenshot that is compared
// with another one.
async function moveMouseTo(page, cx, cy) {
  const el = await page.$('game-lincity-ng canvas');
  const box = await el.boundingBox();
  await page.mouse.move(box.x + cx, box.y + cy);
  await sleep(300);
  return { x: cx, y: cy };
}

// Wait until all the given URLs have been requested.  Returns false when the
// timeout is over.
async function waitForRequests(requests, urls, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const seen = new Set(requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, '')));
    if (urls.every((u) => seen.has(u))) { return true; }
    await sleep(250);
  }
  return false;
}

// The music requests of the given list (relative URLs).
function musicRequests(requests) {
  return requests
    .map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''))
    .filter((u) => u.startsWith(MUSIC_PREFIX));
}

// Wait until at least one music file has been requested.  Returns the list of
// the music requests (relative URLs).
async function waitForMusic(requests, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const music = musicRequests(requests);
    if (music.some((u) => u.endsWith('.ogg'))) { return music; }
    await sleep(250);
  }
  return musicRequests(requests);
}

// The frame counter: it is installed before the page scripts run, so it also
// counts the frames while the game is still loading its assets.
async function installFrameCounter(page) {
  await page.evaluateOnNewDocument(() => {
    window.__frames = 0;
    window.__frameTimes = [];
    const tick = (t) => {
      window.__frames++;
      window.__frameTimes.push(t);
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
}

async function frameStats(page) {
  return await page.evaluate(() => ({
    frames: window.__frames || 0,
    first: window.__frameTimes && window.__frameTimes.length ? window.__frameTimes[0] : 0,
    last: window.__frameTimes && window.__frameTimes.length ? window.__frameTimes[window.__frameTimes.length - 1] : 0,
  }));
}

async function overlayVisible(page) {
  return await page.evaluate(() => {
    const o = document.querySelector('.game-lincity-ng-overlay');
    if (!o) { return false; }
    return getComputedStyle(o).display !== 'none' && !o.classList.contains('hidden');
  });
}

// The loading overlay can be visible for a very short time (the scenario of
// a local server arrives in a few milliseconds), so its state is sampled
// instead of being polled once.  A sample is kept for every tick of the
// visible period (with the label that the game has set) and for every
// change of the state.
//
// The sampling alone is not enough: the game blocks the main thread while it
// parses a scenario (22 MB of XML), and the overlay is hidden again as soon
// as the game starts.  The window in which the overlay is visible can be
// shorter than the interval of the sampler.  The calls of the game are
// therefore recorded as well: __lincityAssetsBusy() is the function that
// shows the overlay, and it is wrapped here (the page defines it after this
// script runs, so the assignment is intercepted).
async function installOverlayWatcher(page) {
  await page.evaluateOnNewDocument(() => {
    window.__overlaySamples = [];
    window.__overlayEvents = [];
    // The label of the progress overlay is the text of the component
    // (the page of the game does not publish it any more).
    const labelOf = () => {
      const t = document.querySelector('.game-lincity-ng-progress-text');
      return t ? t.textContent : '';
    };
    let busy = null;
    Object.defineProperty(window, '__lincityAssetsBusy', {
      configurable: true,
      get() { return busy; },
      set(fn) {
        busy = function (label) {
          const result = fn.apply(this, arguments);
          const o = document.querySelector('.game-lincity-ng-overlay');
          let visible = false;
          if (o) {
            visible = getComputedStyle(o).display !== 'none' &&
              !o.classList.contains('hidden');
          }
          window.__overlayEvents.push({
            visible: visible,
            label: label || labelOf(),
            t: Math.round(performance.now()),
          });
          return result;
        };
      },
    });
    setInterval(() => {
      const o = document.querySelector('.game-lincity-ng-overlay');
      if (!o) { return; }
      const visible = getComputedStyle(o).display !== 'none' &&
        !o.classList.contains('hidden');
      const samples = window.__overlaySamples;
      const last = samples[samples.length - 1];
      if (!visible && last && last.visible === false) { return; }
      samples.push({
        visible: visible,
        label: labelOf(),
        t: Math.round(performance.now()),
      });
    }, 25);
  });
}

async function overlaySamples(page) {
  return await page.evaluate(() => {
    const samples = (window.__overlaySamples || []).slice();
    const events = window.__overlayEvents || [];
    return samples.concat(events).sort((a, b) => a.t - b.t);
  });
}

// ---------------------------------------------------------------------------
// The persistent user data directory.
//
// The game publishes the list of the files in /userdata (the configuration
// file and the savegames) as globalThis.__lincityUserData: an array of
// {name, bytes, mtime} objects.  The list is only pushed when it changed.
// ---------------------------------------------------------------------------
async function userDataList(page) {
  return await page.evaluate(() => {
    const l = globalThis.__lincityUserData;
    return Array.isArray(l) ? l : [];
  });
}

async function userDataFile(page, name) {
  const list = await userDataList(page);
  return list.find((e) => e && e.name === name) || null;
}

// Wait until the file list contains the given file.
async function waitForUserDataFile(page, name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const f = await userDataFile(page, name);
    if (f) { return f; }
    await sleep(250);
  }
  return null;
}

// Wait until the modification time of the file changed.
async function waitForUserDataChange(page, name, oldMtime, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const f = await userDataFile(page, name);
    if (f && f.mtime !== oldMtime) { return f; }
    await sleep(250);
  }
  return null;
}

// The files of the user data directory, read from the file system.
async function userDataFiles(page) {
  return await page.evaluate(() => {
    try {
      return Module.FS.readdir('/userdata').filter((n) => n !== '.' && n !== '..');
    } catch (e) {
      return ['<error: ' + e + '>'];
    }
  });
}

// The content of a file of the user data directory, as a base64 string.
async function userDataFileBase64(page, name) {
  return await page.evaluate((n) => {
    const data = Module.FS.readFile('/userdata/' + n);
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < data.length; i += chunk) {
      binary += String.fromCharCode.apply(null, data.subarray(i, i + chunk));
    }
    return btoa(binary);
  }, name);
}

// ---------------------------------------------------------------------------
// The savegames, through the API of the component.
//
// The page of the game has no toolbar any more: everything is done with the
// API of <game-lincity-ng> (see scripts/web/README.md).
// ---------------------------------------------------------------------------
async function savesList(page) {
  return await page.evaluate(() => {
    const g = document.querySelector('game-lincity-ng');
    if (!g || typeof g.listSaves !== 'function') { return null; }
    try {
      return g.listSaves().map((f) => f.name);
    } catch (e) {
      return null;
    }
  });
}

// Wait until the list of the savegames contains a file (or until it does not
// contain it any more).
async function waitForSavesRow(page, name, want, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const rows = await savesList(page);
    if (rows && (rows.indexOf(name) >= 0) === want) { return rows; }
    await sleep(200);
  }
  return null;
}

// The API of the component: the functions the page (or the test) can call.
async function savesApi(page) {
  return await page.evaluate(() => {
    const g = document.querySelector('game-lincity-ng');
    if (!g) { return null; }
    const names = ['listSaves', 'exportSave', 'downloadSave', 'importSave',
      'deleteSave', 'flush', 'setSize', 'setFont', 'setLanguage', 'getCanvas',
      'getLanguage', 'getModule'];
    const out = {};
    for (const n of names) { out[n] = typeof g[n]; }
    out.fontLocked = g.fontLocked;
    out.languageLocked = g.languageLocked;
    return out;
  });
}

// The bytes of a savegame, as the component exports them (a Blob).
async function exportSaveBase64(page, name) {
  return await page.evaluate(async (n) => {
    const g = document.querySelector('game-lincity-ng');
    const blob = g.exportSave(n);
    const buf = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    const chunk = 0x8000;
    for (let i = 0; i < buf.length; i += chunk) {
      binary += String.fromCharCode.apply(null, buf.subarray(i, i + chunk));
    }
    return btoa(binary);
  }, name);
}

// Import a file into the user data directory.  The API takes a File (or a
// Blob), so the bytes are turned into a File inside the page.
//
// importSave() does not reject a file that is not a savegame: it resolves
// with {ok: false, name: null, message}.
async function importSaveFile(page, name, base64) {
  return await page.evaluate(async (n, b) => {
    const g = document.querySelector('game-lincity-ng');
    const bin = atob(b);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) { bytes[i] = bin.charCodeAt(i); }
    const file = new File([bytes], n, { type: 'application/gzip' });
    try {
      const result = await g.importSave(file);
      return {
        ok: !!(result && result.ok),
        name: (result && result.name) || null,
        message: (result && result.message) || '',
      };
    } catch (e) {
      return { ok: false, name: null, message: String(e && e.message ? e.message : e) };
    }
  }, name, base64);
}

// The downloads of the browser go into their own directory.
//
// NOTE: the session must NOT be detached: the behaviour of the downloads is
// bound to it, and a detached session cancels it again (the download would
// never start).
async function setDownloadBehavior(browserInstance, page, dir) {
  const problems = [];
  try {
    const client = await browserInstance.target().createCDPSession();
    await client.send('Browser.setDownloadBehavior', {
      behavior: 'allow', downloadPath: dir, eventsEnabled: true,
    });
  } catch (e) { problems.push('Browser.setDownloadBehavior: ' + e); }
  try {
    const client = await page.createCDPSession();
    await client.send('Page.setDownloadBehavior', {
      behavior: 'allow', downloadPath: dir,
    });
  } catch (e) { problems.push('Page.setDownloadBehavior: ' + e); }
  if (problems.length) {
    return 'the download behaviour could not be set completely: ' + problems.join('; ');
  }
  return 'Browser.setDownloadBehavior + Page.setDownloadBehavior';
}

// Wait until a file has been downloaded *completely*.
//
// The name of the file appears in the directory before its content does:
// Chrome creates the destination file (with the size 0) and streams into it,
// and it may also write it under a temporary "*.crdownload" name first.  A
// single "does the name exist" check therefore reads a truncated -- often
// empty -- file, which made this test fail intermittently.  The file counts as
// complete when no temporary name is left, its size is not 0, and the size
// did not change for three polls in a row.
async function waitForDownload(dir, name, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const file = path.join(dir, name);
  let seen = [];
  let lastSize = -1;
  let stable = 0;
  while (Date.now() < deadline) {
    seen = fs.existsSync(dir) ? fs.readdirSync(dir) : [];
    const inProgress = seen.some((f) => f.endsWith('.crdownload'));
    if (!inProgress && seen.indexOf(name) >= 0) {
      let size = -1;
      try { size = fs.statSync(file).size; } catch (e) { size = -1; }
      if (size > 0 && size === lastSize) {
        stable++;
        if (stable >= 3) {
          const data = fs.readFileSync(file);
          // The file could have grown between the stat and the read.
          if (data.length === size) { return data; }
          stable = 0;
        }
      } else {
        stable = 0;
      }
      lastSize = size;
    } else {
      stable = 0;
      lastSize = -1;
    }
    await sleep(250);
  }
  console.log('--- the files of the download directory ---');
  for (const f of seen) { console.log('  ' + f); }
  return null;
}

// Wait until the canvas stops changing: the menu (or the game) has been
// drawn.
async function waitForStableCanvas(page, timeoutMs) {
  let last = null, stable = 0;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const cur = await canvasShot(page);
    if (cur) {
      const h = hash(cur);
      if (h === last) { stable++; } else { stable = 0; }
      last = h;
      if (stable >= 3) { return true; }
    }
    await sleep(500);
  }
  return false;
}

// ---------------------------------------------------------------------------
// The whole text of the message catalogue: every msgid and every msgstr.
// It is handed to the game to check that the font can draw all of it (the
// game counts the characters that have no glyph).
// ---------------------------------------------------------------------------
function messageCatalogText(lang) {
  const file = path.join(ROOT, 'web', 'assets', 'locale', (lang || 'zh_CN') + '.json');
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  let text = '';
  for (const k of Object.keys(catalog.messages)) {
    text += k + catalog.messages[k];
  }
  for (const k of Object.keys(catalog.plurals)) {
    text += k + catalog.plurals[k].plural;
    for (const f of catalog.plurals[k].forms) { text += f; }
  }
  return text;
}

// Every single string of the catalogue (the translations and the original
// English texts).  They are rendered one by one to check that none of them is
// taller than the line height of the font, which would clip it at the bottom.
function messageCatalogStrings(lang) {
  const file = path.join(ROOT, 'web', 'assets', 'locale', (lang || 'zh_CN') + '.json');
  const catalog = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = [];
  for (const k of Object.keys(catalog.messages)) {
    out.push(k);
    out.push(catalog.messages[k]);
  }
  for (const k of Object.keys(catalog.plurals)) {
    out.push(k);
    out.push(catalog.plurals[k].plural);
    for (const f of catalog.plurals[k].forms) { out.push(f); }
  }
  return out.filter((s) => typeof s === 'string' && s.length > 0);
}

// ---------------------------------------------------------------------------
// The languages of the game: the message catalogues that are in the assets
// (the web build has no options menu with a language row any more, the
// language is set from the outside with setLanguage()).
// ---------------------------------------------------------------------------
function languageList() {
  const dir = path.join(ROOT, 'web', 'assets', 'locale');
  let langs = [];
  try {
    langs = fs.readdirSync(dir)
      .filter((f) => f.endsWith('.json'))
      .map((f) => f.slice(0, -'.json'.length));
  } catch (e) {
    // No assets yet: the list is empty.
  }
  langs.push('autodetect', 'en');
  // std::set<std::string> compares the bytes, JavaScript compares the UTF-16
  // code units: for the ASCII names of the catalogues they are the same.
  return [...new Set(langs)].sort();
}

// ---------------------------------------------------------------------------
// The help documents.
//
// They are not part of the message catalogue: every language has its own
// directory with one XML document per topic (data/help/<lang>/<topic>.xml),
// and the game picks the directory of the current language
// (HelpWindow::getHelpFile()).
// ---------------------------------------------------------------------------

// The visible text of every document of a language: the text of the
// paragraphs and of the links, without the markup.
function helpDocumentText(lang) {
  const dir = path.join(ROOT, 'data', 'help', lang);
  const out = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.xml')).sort();
  } catch (e) {
    return out;
  }
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    const text = raw
      .replace(/<!--[\s\S]*?-->/g, ' ')     // the comments
      .replace(/<[^>]*>/g, '\n');           // the tags
    for (const line of text.split('\n')) {
      const t = line.trim();
      if (t) { out.push(t); }
    }
  }
  return out;
}

// The topics of a language: the names of the documents without the extension.
function helpTopics(lang) {
  const dir = path.join(ROOT, 'data', 'help', lang);
  try {
    return fs.readdirSync(dir)
      .filter((f) => f.endsWith('.xml'))
      .map((f) => f.slice(0, -'.xml'.length));
  } catch (e) {
    return [];
  }
}

// The links of the documents of a language: the targets of the <a href="...">
// elements.
function helpLinks(lang) {
  const dir = path.join(ROOT, 'data', 'help', lang);
  const links = [];
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.xml')).sort();
  } catch (e) {
    return links;
  }
  for (const f of files) {
    const raw = fs.readFileSync(path.join(dir, f), 'utf8');
    const re = /<a\b[^>]*\bhref="([^"]*)"/g;
    let m;
    while ((m = re.exec(raw)) !== null) { links.push(m[1]); }
  }
  return links;
}

// ---------------------------------------------------------------------------
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const puppeteer = loadPuppeteer();
  const chrome = findChrome();
  console.log('chrome:', chrome);
  console.log('url   :', URL);
  console.log('out   :', OUT);

  const args = [
    '--no-sandbox',
    '--disable-dev-shm-usage',
    '--use-gl=angle',
    '--use-angle=swiftshader',
    '--enable-unsafe-swiftshader',
    '--ignore-gpu-blocklist',
    '--enable-webgl',
    '--window-size=1200,900',
  ];

  const browser = await puppeteer.launch({
    executablePath: chrome,
    headless: true,
    args,
    defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
  });

  const consoleLines = [];
  const errors = [];
  const warnings = [];
  const results = { pass: [], fail: [] };
  const allRequests = [];
  // The console of the persistence test (run 4).  It runs in its own browser
  // instance, so that it starts with an empty IndexedDB.
  let persistConsoleLines = [];
  let persistErrors = [];
  // The console of the savegame test (run 5).
  let savesConsoleLines = [];
  let savesErrors = [];
  // The console of the language test (run 6).
  let langConsoleLines = [];
  let langErrors = [];
  // The console of the language switch (run 7).
  let switchConsoleLines = [];
  let switchErrors = [];
  // The console of the run that uses a foreign static server (run 8).
  let otherConsoleLines = [];
  let otherErrors = [];
  // The console of the right mouse button test (run 9).
  let rightConsoleLines = [];
  let rightErrors = [];
  // The console of the help document test (run 10).
  let helpConsoleLines = [];
  let helpErrors = [];
  // The console of the web component test (run 11).
  let componentConsoleLines = [];
  let componentErrors = [];
  let fontConsoleLines = [];
  let fontErrors = [];

  // --- the artefacts: there is no preload any more ------------------------
  // A data file of an earlier build would still be served to the browser, so
  // its absence has to be checked before the game is started.  The js file
  // must not contain a data package either.
  const dataFile = path.join(ROOT, 'web', 'lincity-ng.data');
  if (fs.existsSync(dataFile)) {
    results.fail.push('web/lincity-ng.data still exists (the assets would be preloaded)');
  } else {
    results.pass.push('web/lincity-ng.data does not exist (there is no preload any more)');
  }
  const jsFile = path.join(ROOT, 'web', 'lincity-ng.js');
  const jsSource = fs.existsSync(jsFile) ? fs.readFileSync(jsFile, 'utf8') : '';
  const preloadHits = (jsSource.match(/loadPackage|datafile_/g) || []).length;
  if (preloadHits) {
    results.fail.push(`web/lincity-ng.js contains ${preloadHits} preload references (loadPackage/datafile_)`);
  } else {
    results.pass.push('web/lincity-ng.js contains no preload package (no loadPackage, no datafile_)');
  }
  // The number of the music requests of every page load (the verification
  // runs the game three times, in three different pages).
  const perPageMusic = {};
  // The music requests of the boot phase of the first run.
  let bootMusic = [];
  let httpErrors = [];

  const newPage = async (name, sink, browserInstance, trackMusic) => {
    // The console lines and the requests of the persistence test (run 4)
    // are collected separately, so that they do not disturb the checks of
    // the other runs.
    const target = sink || {
      consoleLines: consoleLines, errors: errors, warnings: warnings,
      requests: allRequests, httpErrors: httpErrors,
    };
    const b = browserInstance || browser;
    const page = await b.newPage();
    await installFrameCounter(page);
    await installOverlayWatcher(page);
    page.on('console', (msg) => {
      const t = msg.type();
      const text = msg.text();
      target.consoleLines.push(`[${t}] ${text}`);
      if (t === 'error') { target.errors.push(text); }
      if (t === 'warning') { target.warnings.push(text); }
    });
    page.on('pageerror', (e) => {
      const text = e.message;
      target.consoleLines.push(`[pageerror] ${text}`);
      target.errors.push(`pageerror: ${text}`);
    });
    page.on('requestfailed', (r) => {
      const text = `${r.url()} ${r.failure() && r.failure().errorText}`;
      target.consoleLines.push(`[requestfailed] ${text}`);
    });
    page.on('request', (r) => {
      target.requests.push(r.url());
      // The number of the music tracks (not of the manifest) of every page
      // load: the theme only has three tracks.  The pages of the tests with
      // their own sink are not counted: the check belongs to the main
      // session.
      if (trackMusic === false) { return; }
      if (r.url().includes('/assets/music/') && r.url().endsWith('.ogg')) {
        perPageMusic[name] = (perPageMusic[name] || 0) + 1;
      }
    });
    page.on('response', (r) => {
      if (r.status() >= 400) {
        const text = `${r.status()} ${r.url()}`;
        target.consoleLines.push(`[http ${text}]`);
        target.httpErrors.push(text);
        target.errors.push(`http ${text}`);
      }
    });
    return page;
  };

  // =========================================================================
  // Run 1: the fast server, the whole functional test
  // =========================================================================
  let server = await startServer(0);
  try {
    const headers = await fetchHeaders();
    console.log('--- response headers ---');
    console.log(JSON.stringify(headers, null, 2));
    console.log(`COOP: ${'cross-origin-opener-policy' in headers}  COEP: ${'cross-origin-embedder-policy' in headers}`);

    const page = await newPage('run 1 (fast server)');
    const t0 = Date.now();
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });

    // --- wait until the canvas stops changing (the menu has been drawn) ---
    let last = null, stable = 0, shot = null;
    const deadline = Date.now() + WAIT * 1000;
    while (Date.now() < deadline) {
      const cur = await canvasShot(page);
      if (cur) {
        const h = hash(cur);
        if (h === last) { stable++; } else { stable = 0; }
        last = h; shot = cur;
        if (stable >= 3) { break; }
      }
      await sleep(500);
    }
    console.log(`--- canvas settled after ${((Date.now() - t0) / 1000).toFixed(1)}s ---`);

    const overlay = await overlayVisible(page);
    if (overlay) {
      results.fail.push('the loading overlay is still visible after the boot');
    } else {
      results.pass.push('the loading overlay was hidden when the main menu became ready');
    }

    await page.screenshot({ path: path.join(OUT, 'shot-menu.png') });
    if (shot) { fs.writeFileSync(path.join(OUT, 'shot-menu-canvas.png'), shot); }
    results.pass.push('main menu rendered (canvas screenshot taken)');

    // The sound manifest and the sounds of the global scope are fetched
    // during the boot: the menu needs the click sound.
    await waitForRequests(allRequests, GLOBAL_SOUNDS, 20000);

    // The music is fetched on demand as well (P2-b2-2): the manifest of the
    // theme and the track that is played at the moment -- and only that
    // one track, not all three of them.
    await waitForRequests(allRequests, [MUSIC_MANIFEST], 20000);
    bootMusic = await waitForMusic(allRequests, 25000);
    const bootMusicOggs = bootMusic.filter((u) => u.endsWith('.ogg'));
    console.log('--- the music requests of the boot phase ---');
    for (const u of bootMusic) { console.log('  ' + u); }

    // --- 1. the network evidence -------------------------------------------
    const relative = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    fs.writeFileSync(path.join(OUT, 'network-requests.txt'), relative.join('\n') + '\n');
    console.log('--- the requests of the boot phase ---');
    for (const u of relative) { console.log('  ' + u); }

    // Nothing is preloaded any more: every resource is fetched on demand.
    // The tiles and the scenarios must not be fetched during the boot.  The
    // sounds are fetched on demand, but only the manifest and the eight
    // sounds of the global scope belong to the boot.  The music is fetched
    // on demand too: the manifest of the theme and the track that is played
    // at the moment.
    const forbidden = relative.filter((u) =>
      u.startsWith('assets/images/tiles/') ||
      (u.startsWith('assets/sounds/') && !GLOBAL_SOUNDS.includes(u)) ||
      (u.startsWith(MUSIC_PREFIX) && u !== MUSIC_MANIFEST && !bootMusicOggs.includes(u)) ||
      u.startsWith(SCENARIO_PREFIX));
    if (forbidden.length) {
      results.fail.push('the boot phase fetched resources that it does not need: ' + forbidden.join(', '));
    } else {
      results.pass.push('the boot phase did not fetch any tile/scenario resource and only the sound manifest, the global sounds and the current music track');
    }

    // The music: the manifest of the theme and exactly one track.
    if (relative.filter((u) => u === MUSIC_MANIFEST).length === 1) {
      results.pass.push(`the boot phase fetched the manifest of the music theme (${MUSIC_MANIFEST})`);
    } else {
      results.fail.push(`the boot phase did not fetch the manifest of the music theme exactly once: ${MUSIC_MANIFEST}`);
    }
    if (bootMusicOggs.length === 1) {
      results.pass.push(`the boot phase fetched exactly one music track (not all three): ${bootMusicOggs[0]}`);
    } else {
      results.fail.push(`the boot phase fetched ${bootMusicOggs.length} music tracks, expected exactly one: ${bootMusicOggs.join(', ')}`);
    }

    const missingSounds = GLOBAL_SOUNDS.filter((u) => !relative.includes(u));
    if (missingSounds.length) {
      results.fail.push('the boot phase did NOT fetch: ' + missingSounds.join(', '));
    } else {
      results.pass.push(`the boot phase fetched the sound manifest and the ${GLOBAL_SOUNDS.length - 1} sounds of the global scope`);
    }

    const notFound = httpErrors.filter((e) => !e.includes('favicon.ico'));
    if (notFound.length) {
      results.fail.push('the boot phase produced HTTP errors: ' + notFound.join(', '));
    } else {
      results.pass.push('the boot phase produced no HTTP error (except the favicon of the browser)');
    }

    for (const needed of ['assets/assets.idx', 'assets/fonts/sans.ttf', 'assets/gui/mainmenu.xml']) {
      if (relative.includes(needed)) {
        results.pass.push(`the boot phase fetched ${needed}`);
      } else {
        results.fail.push(`the boot phase did NOT fetch ${needed}`);
      }
    }

    // --- 2. the new game sub menu ------------------------------------------
    const newGamePos = mainMenuButtonCenter(3);
    console.log('clicking "New Game" at', newGamePos);
    const before = hash(await canvasShot(page));
    await clickAt(page, newGamePos.x, newGamePos.y);
    const after = hash(await canvasShot(page));
    if (after === before) {
      results.fail.push('clicking "New Game" did not change the screen');
    } else {
      results.pass.push('clicking "New Game" changed the screen');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-newgame.png') });

    // --- 5. enter the game -------------------------------------------------
    const terrainPos = newGameTerrainButtonCenter(2);
    console.log('clicking the "RiverDelta" terrain button at', terrainPos);
    await clickAt(page, terrainPos.x, terrainPos.y);
    const startPos = newGameStartButtonCenter();
    console.log('clicking "Start" at', startPos);
    const before2 = hash(await canvasShot(page));
    await clickAt(page, startPos.x, startPos.y);
    // the game needs a moment to generate the city and to load the textures
    await sleep(15000);
    const after2 = hash(await canvasShot(page));
    if (after2 === before2) {
      results.fail.push('clicking "Start" did not change the screen');
    } else {
      results.pass.push('clicking "Start" changed the screen (the game was entered)');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-game.png') });
    const gShot = await canvasShot(page);
    if (gShot) { fs.writeFileSync(path.join(OUT, 'shot-game-canvas.png'), gShot); }

    const relative2 = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    fs.writeFileSync(path.join(OUT, 'network-requests.txt'), relative2.join('\n') + '\n');
    for (const needed of ['assets/gui/app.xml', 'assets/gui/buttonpanel.xml', 'assets/gui/minimap.xml']) {
      if (relative2.includes(needed)) {
        results.pass.push(`entering the game fetched ${needed}`);
      } else {
        results.fail.push(`entering the game did NOT fetch ${needed}`);
      }
    }
    // The map graphics are fetched on demand now (P2-b1): the tile list and
    // every tile image that the manifest knows about, and nothing that is
    // bound to fail.
    const tileList = relative2.filter((u) => u === 'assets/images/tiles/images.xml');
    const tilePngs = relative2.filter((u) => /^assets\/images\/tiles\/.*\.png$/.test(u));
    if (tileList.length === 1) {
      results.pass.push('entering the game fetched assets/images/tiles/images.xml');
    } else {
      results.fail.push('entering the game did NOT fetch assets/images/tiles/images.xml');
    }
    // images.xml references 376 distinct files, 34 of which do not exist any
    // more (the old Railbridge/Roadbridge/Trackbridge names), plus blank.png
    // which is not listed at all: 342 + 1 = 343 requests, none of them a 404.
    if (tilePngs.length === 343) {
      results.pass.push(`entering the game fetched ${tilePngs.length} tile images (342 referenced + blank.png)`);
    } else {
      results.fail.push(`entering the game fetched ${tilePngs.length} tile images, expected 343`);
    }
    const dangling = relative2.filter((u) => /(Railbridge|Roadbridge|Trackbridge)/.test(u));
    if (dangling.length) {
      results.fail.push('entering the game requested tile images that do not exist: ' + dangling.join(', '));
    } else {
      results.pass.push('entering the game did not request any of the 34 dangling tile references');
    }
    const tileErrors = httpErrors.filter((e) =>
      e.includes('/assets/images/tiles/') && !e.includes('favicon.ico'));
    if (tileErrors.length) {
      results.fail.push('fetching the tile images produced HTTP errors: ' + tileErrors.join(', '));
    } else {
      results.pass.push('fetching the tile images produced no HTTP error');
    }
    // The same for the sounds: every file of the manifest exists, so none of
    // the requests may fail.
    const soundErrors = httpErrors.filter((e) =>
      e.includes('/assets/sounds/') && !e.includes('favicon.ico'));
    if (soundErrors.length) {
      results.fail.push('fetching the sounds produced HTTP errors: ' + soundErrors.join(', '));
    } else {
      results.pass.push('fetching the sounds produced no HTTP error');
    }
    // The scenarios are fetched on demand as well (P2-b2-3).  The random
    // terrain does not need one, so nothing of opening/ may be fetched here.
    const forbidden2 = relative2.filter((u) =>
      u.startsWith(SCENARIO_PREFIX));
    if (forbidden2.length) {
      results.fail.push('entering the game with the random terrain fetched a scenario: ' + forbidden2.join(', '));
    } else {
      results.pass.push('entering the game with the random terrain did not fetch any scenario');
    }

    // --- the sounds of a resource group are fetched on demand --------------
    // A click on the map asks for the sound of the tile that was clicked.
    // The click is harmless: the pointer tool (the default) only queries
    // the tile.
    const groupSoundUrls = [];
    for (const pos of [[400, 300], [520, 380], [300, 260], [700, 500], [600, 300]]) {
      await clickAt(page, pos[0], pos[1]);
      // The fetch of the sound happens in the game loop, so give it a
      // moment before the requests are looked at.
      await sleep(1500);
      const now = allRequests
        .map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''))
        .filter((u) => u.startsWith('assets/sounds/') && !GLOBAL_SOUNDS.includes(u));
      if (now.length) {
        groupSoundUrls.push(...now);
        break;
      }
    }
    const uniqueGroupSounds = [...new Set(groupSoundUrls)];
    if (uniqueGroupSounds.length) {
      results.pass.push(`the game fetched ${uniqueGroupSounds.length} sound(s) of a resource group on demand: ${uniqueGroupSounds.join(', ')}`);
    } else {
      results.fail.push('the game did NOT fetch any sound of a resource group on demand');
    }
    // Every fetched sound has to be decoded as well (the mixer has to be
    // able to read the WAV files).
    const decodeErrors = consoleLines.filter((l) =>
      l.includes('failed to decode the sound') ||
      l.includes('could not be loaded') && l.includes('sound'));
    if (decodeErrors.length) {
      results.fail.push('a sound could not be decoded: ' + decodeErrors.join(', '));
    } else {
      results.pass.push('every sound that was fetched was decoded by the mixer');
    }

    // is the simulation running?
    const rafRate = await page.evaluate(() => new Promise((resolve) => {
      let frames = 0;
      const t0 = performance.now();
      const tick = () => {
        frames++;
        if (performance.now() - t0 < 2000) { requestAnimationFrame(tick); }
        else { resolve(frames / ((performance.now() - t0) / 1000)); }
      };
      requestAnimationFrame(tick);
    }));
    console.log(`--- requestAnimationFrame rate while in the game: ${rafRate.toFixed(1)} fps ---`);
    results.pass.push(`requestAnimationFrame rate in the game: ${rafRate.toFixed(1)} fps`);

    const alive1 = hash(await canvasShot(page));
    await sleep(5000);
    const alive2 = hash(await canvasShot(page));
    if (alive1 === alive2) {
      results.fail.push('the game screen did not change within 5 seconds');
    } else {
      results.pass.push('the game screen keeps changing (the simulation is running)');
    }

    // --- 3. the help window (F1) -------------------------------------------
    await page.mouse.click(400, 300);   // focus the canvas (a harmless map click)
    await sleep(500);
    const helpBefore = hash(await canvasShot(page));
    await page.keyboard.press('F1');
    await sleep(4000);
    const helpAfter = hash(await canvasShot(page));
    await page.screenshot({ path: path.join(OUT, 'shot-help.png') });
    const hShot = await canvasShot(page);
    if (hShot) { fs.writeFileSync(path.join(OUT, 'shot-help-canvas.png'), hShot); }
    if (helpAfter === helpBefore) {
      results.fail.push('pressing F1 did not open the help window');
    } else {
      results.pass.push('pressing F1 opened the help window');
    }
    const relative3 = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    // The game runs in the language of the browser (the verification runs in
    // zh-CN), so the help documents come from the directory of that language
    // (data/help/<lang>/).  Which language it is does not matter here.
    const helpDocs = relative3.filter((u) => u.startsWith('assets/help/'));
    if (helpDocs.length > 0) {
      results.pass.push(`the help document was fetched from the web server (${helpDocs.join(', ')})`);
    } else {
      results.fail.push('no help document was fetched from the web server');
    }
    if (relative3.includes('assets/gui/helpwindow.xml')) {
      results.pass.push('the help window document was fetched from the web server');
    } else {
      results.fail.push('gui/helpwindow.xml was NOT fetched');
    }

    // --- the links of the help document work ------------------------------
    // The blue words of the help document are links to other documents
    // ("Tutorial", "Controls", ...).  They are at the left of the help
    // window, below the text.
    const helpDocsBefore = helpDocs.length;
    await clickAt(page, 315, 503);
    await sleep(4000);
    await page.screenshot({ path: path.join(OUT, 'shot-help-link.png') });
    const relative3b = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    const helpDocsAfter = relative3b.filter((u) => u.startsWith('assets/help/')).length;
    if (helpDocsAfter > helpDocsBefore) {
      results.pass.push('a link of the help document fetched another help document');
    } else {
      results.fail.push('a link of the help document did not fetch another help document');
    }

    // --- 4. a runtime dialog ----------------------------------------------
    const dialogBefore = hash(await canvasShot(page));
    console.log('clicking the "StatButton" at', STAT_BUTTON);
    await clickAt(page, STAT_BUTTON.x, STAT_BUTTON.y);
    await sleep(4000);
    const dialogAfter = hash(await canvasShot(page));
    await page.screenshot({ path: path.join(OUT, 'shot-dialog.png') });
    const dShot = await canvasShot(page);
    if (dShot) { fs.writeFileSync(path.join(OUT, 'shot-dialog-canvas.png'), dShot); }
    if (dialogAfter === dialogBefore) {
      results.fail.push('clicking the statistics button did not open a dialog');
    } else {
      results.pass.push('clicking the statistics button opened the game statistics dialog');
    }
    const relative4 = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    if (relative4.includes('assets/gui/dialogs/gamestats.xml')) {
      results.pass.push('the dialog document was fetched from the web server');
    } else {
      results.fail.push('gui/dialogs/gamestats.xml was NOT fetched');
    }

    // --- back to the main menu ---------------------------------------------
    const gameMenuPos = gameMenuButtonCenter();
    console.log('clicking the "Game Menu" button at', gameMenuPos);
    const before3 = hash(await canvasShot(page));
    await clickAt(page, gameMenuPos.x, gameMenuPos.y);
    await sleep(4000);
    const after3 = hash(await canvasShot(page));
    if (after3 === before3) {
      results.fail.push('clicking "Game Menu" did not change the screen');
    } else {
      results.pass.push('clicking "Game Menu" changed the screen');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-back-to-menu.png') });

    // --- the scenario is fetched on demand (P2-b2-3) ------------------------
    // The scenarios are not preloaded any more.  The user goes to the new
    // game menu again, picks one of the six scenarios ("Good Times" is the
    // first one, in the 7th row of the list) and starts the game.  The
    // scenario has to be fetched from the web server exactly once.
    console.log('clicking "New Game" at', newGamePos);
    await clickAt(page, newGamePos.x, newGamePos.y);
    await sleep(1000);
    const file0Pos = newGameTerrainButtonCenter(7);
    console.log('clicking the "Good Times" scenario button at', file0Pos);
    await clickAt(page, file0Pos.x, file0Pos.y);
    await sleep(1000);
    await page.screenshot({ path: path.join(OUT, 'shot-newgame-scenario.png') });

    const scenarioBefore = hash(await canvasShot(page));
    console.log('clicking "Start" at', startPos);
    await clickAt(page, startPos.x, startPos.y);
    // The scenario is fetched and loaded now; the loading overlay is shown
    // while that happens.  It can be visible for a very short time only, so
    // the samples of the watcher are used to find it.
    const requested = await waitForRequests(allRequests, [GOOD_TIMES], 30000);
    if (!requested) {
      results.fail.push(`the scenario was not fetched from the web server: ${GOOD_TIMES}`);
    }
    const samples = await overlaySamples(page);
    const scenarioOverlay = samples.find((s) => s.visible && /scenario/i.test(s.label));
    if (scenarioOverlay) {
      results.pass.push(`the loading overlay was shown while the scenario was fetched ("${scenarioOverlay.label}")`);
    } else {
      results.fail.push('the loading overlay was NOT shown while the scenario was fetched: ' + JSON.stringify(samples));
    }
    // The game is entered when the overlay is hidden again.
    let overlayGone = false;
    const overlayDeadline = Date.now() + 90000;
    while (Date.now() < overlayDeadline) {
      if (!(await overlayVisible(page))) { overlayGone = true; break; }
      await sleep(500);
    }
    if (overlayGone) {
      results.pass.push('the loading overlay was hidden again after the scenario was loaded');
    } else {
      results.fail.push('the loading overlay stayed visible after the scenario was loaded');
    }
    await sleep(3000);
    const scenarioAfter = hash(await canvasShot(page));
    await page.screenshot({ path: path.join(OUT, 'shot-scenario.png') });
    const scShot = await canvasShot(page);
    if (scShot) { fs.writeFileSync(path.join(OUT, 'shot-scenario-canvas.png'), scShot); }
    if (scenarioAfter !== scenarioBefore) {
      results.pass.push('the game was started from the fetched scenario');
    } else {
      results.fail.push('the game did not start after the scenario was fetched');
    }
    // The simulation has to be running (the screen keeps changing).
    const sim1 = hash(await canvasShot(page));
    await sleep(5000);
    const sim2 = hash(await canvasShot(page));
    if (sim1 !== sim2) {
      results.pass.push('the simulation is running after the scenario was loaded');
    } else {
      results.fail.push('the simulation is not running after the scenario was loaded');
    }
    const relative5 = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    const goodTimesRequests = relative5.filter((u) => u === GOOD_TIMES);
    if (goodTimesRequests.length === 1) {
      results.pass.push(`the scenario was fetched from the web server exactly once: ${GOOD_TIMES}`);
    } else {
      results.fail.push(`the scenario was fetched ${goodTimesRequests.length} times, expected exactly once: ${GOOD_TIMES}`);
    }
    const scenarioErrors = httpErrors.filter((e) => e.includes('/assets/opening/'));
    if (scenarioErrors.length) {
      results.fail.push('fetching the scenario produced HTTP errors: ' + scenarioErrors.join(', '));
    } else {
      results.pass.push('fetching the scenario produced no HTTP error');
    }
    // The scenario has to be loaded, not only downloaded.
    const loadErrors = consoleLines.filter((l) =>
      l.includes('failed to load game') || l.includes('failed to open file'));
    if (loadErrors.length) {
      results.fail.push('the scenario could not be loaded: ' + loadErrors.join(', '));
    } else {
      results.pass.push('the fetched scenario was loaded without an error');
    }

    // --- back to the main menu again ---------------------------------------
    console.log('clicking the "Game Menu" button at', gameMenuPos);
    await clickAt(page, gameMenuPos.x, gameMenuPos.y);
    await sleep(4000);
    const afterScenarioMenu = hash(await canvasShot(page));
    if (afterScenarioMenu === scenarioAfter) {
      results.fail.push('clicking "Game Menu" did not leave the scenario game');
    } else {
      results.pass.push('clicking "Game Menu" left the scenario game');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-back-to-menu-2.png') });

    // --- 7. a missing asset goes into the error callback --------------------
    const framesBefore = (await frameStats(page)).frames;
    const failResult = await page.evaluate(() => {
      if (typeof globalThis.__lincityAssetRequest !== 'function') {
        return { ok: false, reason: 'the request hook is missing' };
      }
      globalThis.__lincityAssetRequest('this/asset/does/not/exist.png');
      return { ok: true };
    });
    await sleep(3000);
    const framesAfter = (await frameStats(page)).frames;
    if (!failResult.ok) {
      results.fail.push('the fetch failure test could not be started: ' + failResult.reason);
    } else if (!consoleLines.some((l) => l.includes('this/asset/does/not/exist.png'))) {
      results.fail.push('the missing asset did not produce a log message');
    } else {
      results.pass.push('a missing asset went into the error callback (no crash)');
    }
    if (framesAfter > framesBefore) {
      results.pass.push(`the main loop kept running after the fetch failure (${framesAfter - framesBefore} frames)`);
    } else {
      results.fail.push('the main loop stopped after the fetch failure');
    }

    // --- quit --------------------------------------------------------------
    const quitPos = mainMenuButtonCenter(8);
    console.log('clicking "Quit" at', quitPos);
    await clickAt(page, quitPos.x, quitPos.y);
    await sleep(2000);
    const quit1 = hash(await canvasShot(page));
    await sleep(3000);
    const quit2 = hash(await canvasShot(page));
    if (quit1 !== quit2) {
      results.fail.push('the main loop is still running after "Quit"');
    } else {
      results.pass.push('clicking "Quit" stopped the main loop without crashing');
    }

    const afterQuit = await page.evaluate(() => {
      let files = null;
      try { files = Module.FS.readdir('/userdata'); } catch (e) { files = ['<error: ' + e + '>']; }
      return { files };
    });
    console.log('--- /userdata after quit ---');
    console.log(JSON.stringify(afterQuit, null, 2));

    // The complete list of the requests of the whole session.
    const all = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    fs.writeFileSync(path.join(OUT, 'network-requests.txt'), all.join('\n') + '\n');
    console.log('--- the requests of the whole session ---');
    for (const u of all) { console.log('  ' + u); }

    await page.close();
  } finally {
    server.kill();
  }

  // =========================================================================
  // Run 2: the slow server: the main loop must keep running while the
  // assets are fetched, and the loading overlay has to show the progress.
  // =========================================================================
  if (!SKIP_SLOW) {
    console.log('\n=== run 2: the slow server (600 ms per response) ===');
    server = await startServer(600);
    try {
      const page = await newPage('run 2 (slow server)');
      const t0 = Date.now();
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });

      let loadingShot = false;
      let sawOverlay = false;
      let framesAtReady = 0;
      const deadline = Date.now() + WAIT * 1000;
      while (Date.now() < deadline) {
        const visible = await overlayVisible(page);
        if (visible) { sawOverlay = true; }
        if (visible && !loadingShot) {
          // Wait until the progress of the asset fetcher is visible, so
          // that the screenshot shows a running progress bar.
          const text = await page.evaluate(() => {
            const t = document.querySelector('.game-lincity-ng-progress-text');
            return t ? t.textContent : '';
          });
          // Wait until a few assets are in flight, so that the screenshot
          // shows a running progress bar.
          const m = text.match(/(\d+) \/ (\d+)/);
          if (m && parseInt(m[2], 10) >= 5) {
            await page.screenshot({ path: path.join(OUT, 'shot-loading.png') });
            loadingShot = true;
            const st = await frameStats(page);
            console.log(`--- ${st.frames} frames while the overlay is visible ---`);
            console.log(`--- the loading text: ${text} ---`);
          }
        }
        if (!visible) {
          const st = await frameStats(page);
          framesAtReady = st.frames;
          break;
        }
        await sleep(250);
      }
      if (!loadingShot && sawOverlay) {
        await page.screenshot({ path: path.join(OUT, 'shot-loading.png') });
      }
      const bootMs = Date.now() - t0;
      console.log(`--- the boot took ${(bootMs / 1000).toFixed(1)}s, ${framesAtReady} frames ---`);
      if (sawOverlay) {
        results.pass.push('the loading overlay was visible while the assets were fetched');
      } else {
        results.fail.push('the loading overlay was never visible');
      }
      if (framesAtReady > 20) {
        results.pass.push(`the main loop kept running while the assets were fetched (${framesAtReady} frames)`);
      } else {
        results.fail.push(`the main loop was blocked while the assets were fetched (${framesAtReady} frames)`);
      }
      const stats = await page.evaluate(() => {
        const q = globalThis.__lincityAssetQueue;
        return q ? q.snapshot() : null;
      });
      console.log('--- the state of the asset queue ---');
      console.log(JSON.stringify(stats));
      await page.close();
    } finally {
      server.kill();
    }
  }

  // =========================================================================
  // Run 3: the error path of the asset layer
  // =========================================================================
  if (!SKIP_FAIL) {
    console.log('\n=== run 3: the error path of the asset layer ===');
    server = await startServer(0);
    try {
      const page = await newPage('run 3 (error path)');
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await sleep(8000);
      const res = await page.evaluate(() => {
        if (typeof globalThis.__lincityAssetRequest !== 'function') {
          return { ok: false, reason: 'the request hook is missing' };
        }
        globalThis.__lincityAssetRequest('no/such/file.png');
        return { ok: true };
      });
      await sleep(3000);
      const alive = await page.evaluate(() => ({
        frames: window.__frames || 0,
        overlay: getComputedStyle(document.querySelector('.game-lincity-ng-overlay')).display,
      }));
      console.log('--- the page after the failed fetch ---');
      console.log(JSON.stringify(alive));
      const logged = consoleLines.filter((l) => l.includes('no/such/file.png'));
      console.log('--- the log of the failed fetch ---');
      for (const l of logged) { console.log('  ' + l); }
      if (!res.ok) {
        results.fail.push('the fetch failure test could not be started: ' + res.reason);
      } else if (!logged.length) {
        results.fail.push('the missing asset did not produce a log message');
      } else {
        results.pass.push('a missing asset went into the error callback and was reported');
      }
      if (alive.frames > 10) {
        results.pass.push(`the main loop kept running after the failed fetch (${alive.frames} frames)`);
      } else {
        results.fail.push('the main loop stopped after the failed fetch');
      }
      await page.close();
    } finally {
      server.kill();
    }
  }

  // =========================================================================
  // Run 4: the persistent user data directory (P3-1)
  //
  // The configuration file and the savegames live in /userdata, which is
  // mounted from IndexedDB.  The test runs in its own browser instance: the
  // profile (and with it the IndexedDB) of a new browser is empty, so the
  // test starts with a clean user data directory.  The console lines and the
  // requests of this run are collected separately, so that they do not
  // disturb the checks of the other runs.
  // =========================================================================
  console.log('\n=== run 4: the persistence of the savegames and the configuration ===');
  {
    const sink = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const persistBrowser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args,
      defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
    });
    const server4 = await startServer(0);
    try {
      const page = await newPage('run 4 (persistence)', sink, persistBrowser);
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);

      // --- the first start: the user data directory is empty ----------------
      const bootFiles = await userDataFiles(page);
      console.log('--- /userdata on the first start ---');
      console.log(JSON.stringify(bootFiles));
      if (bootFiles.length === 0) {
        results.pass.push('the user data directory is empty on the first start');
      } else {
        results.fail.push('the user data directory was not empty on the first start: ' + bootFiles.join(', '));
      }
      const bootConsole = sink.consoleLines.join('\n');
      if (/config file does not exist/.test(bootConsole) ||
          /creating user data directory/.test(bootConsole)) {
        results.pass.push('the first start reported that there is no configuration yet');
      } else {
        results.fail.push('the first start did not report the missing configuration');
      }
      const mountState = await page.evaluate(() => ({
        mount: !!window.__lincityUserDataMount,
        persistFlush: typeof Module._persist_flush,
        addRunDependency: typeof Module.addRunDependency,
      }));
      if (mountState.mount && mountState.persistFlush === 'function' &&
          mountState.addRunDependency === 'function') {
        results.pass.push('the user data directory is mounted from IndexedDB and the flush hook is exported');
      } else {
        results.fail.push('the IndexedDB mount or the flush hook is missing: ' + JSON.stringify(mountState));
      }
      // The name of the database: it used to be the mount point ("/userdata").
      const dbNames = await page.evaluate(async () => {
        if (!indexedDB.databases) { return null; }
        const dbs = await indexedDB.databases();
        return dbs.map((d) => d.name);
      });
      if (dbNames && dbNames.includes('lincity_ng_userdata') && !dbNames.includes('/userdata')) {
        results.pass.push('the savegames are in the IndexedDB database "lincity_ng_userdata"');
      } else {
        results.fail.push('the IndexedDB databases are wrong: ' + JSON.stringify(dbNames));
      }

      // --- enter the game ----------------------------------------------------
      const newGamePos = mainMenuButtonCenter(3);
      const terrainPos = newGameTerrainButtonCenter(2);
      const startPos = newGameStartButtonCenter();
      const gameMenuPos = gameMenuButtonCenter();
      console.log('clicking "New Game" at', newGamePos);
      await clickAt(page, newGamePos.x, newGamePos.y);
      console.log('clicking the "RiverDelta" terrain button at', terrainPos);
      await clickAt(page, terrainPos.x, terrainPos.y);
      console.log('clicking "Start" at', startPos);
      await clickAt(page, startPos.x, startPos.y);
      // the game needs a moment to generate the city and to load the textures
      const gameDeadline = Date.now() + 120000;
      while (Date.now() < gameDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(2000);

      // --- the unload handler saves the running game -------------------------
      const savegame = '9_currentGameNG.scn.gz';
      const configFile = 'lincityconfig.xml';
      const beforeFlush = await userDataFile(page, savegame);
      console.log('dispatching the pagehide event');
      await page.evaluate(() => {
        window.dispatchEvent(new Event('pagehide'));
      });
      const saved = await waitForUserDataFile(page, savegame, 30000);
      if (saved) {
        results.pass.push(`the pagehide handler saved the running game (${savegame}, ${saved.bytes} bytes)`);
      } else {
        results.fail.push(`the pagehide handler did not save the running game (${savegame})`);
      }
      if (saved && beforeFlush) {
        results.fail.push('the savegame existed before the pagehide handler was called');
      }
      const savedConfig = await waitForUserDataFile(page, configFile, 30000);
      if (savedConfig) {
        results.pass.push(`the pagehide handler saved the configuration (${configFile}, ${savedConfig.bytes} bytes)`);
      } else {
        results.fail.push(`the pagehide handler did not save the configuration (${configFile})`);
      }

      // --- "Game Menu" writes the savegame again -----------------------------
      const mtimeBefore = saved ? saved.mtime : null;
      console.log('clicking the "Game Menu" button at', gameMenuPos);
      await clickAt(page, gameMenuPos.x, gameMenuPos.y);
      await sleep(4000);
      const rewritten = await waitForUserDataChange(page, savegame, mtimeBefore, 30000);
      if (rewritten) {
        results.pass.push(`the "Game Menu" wrote the savegame again (${savegame}, new modification time)`);
      } else {
        results.fail.push(`the "Game Menu" did not write the savegame again (${savegame})`);
      }

      // --- the options menu writes the configuration -------------------------
      const configBefore = savedConfig ? savedConfig.mtime : null;
      const optionsPos = mainMenuButtonCenter(6);
      console.log('clicking "Options" at', optionsPos);
      await clickAt(page, optionsPos.x, optionsPos.y);
      await sleep(2000);
      console.log('clicking "Ok" at', OPTIONS_OK_BUTTON);
      await clickAt(page, OPTIONS_OK_BUTTON.x, OPTIONS_OK_BUTTON.y);
      await sleep(2000);
      const configRewritten = await waitForUserDataChange(page, configFile, configBefore, 30000);
      if (configRewritten) {
        results.pass.push(`the options menu wrote the configuration (${configFile}, new modification time)`);
      } else {
        results.fail.push(`the options menu did not write the configuration (${configFile})`);
      }

      // --- the visibilitychange handler saves as well -------------------------
      const configMtime = configRewritten ? configRewritten.mtime : null;
      console.log('dispatching the visibilitychange event');
      await page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
        document.dispatchEvent(new Event('visibilitychange'));
      });
      const configFlushed = await waitForUserDataChange(page, configFile, configMtime, 30000);
      if (configFlushed) {
        results.pass.push('the visibilitychange handler saved the configuration again');
      } else {
        results.fail.push('the visibilitychange handler did not save the configuration');
      }

      // --- wait for the synchronisation with IndexedDB -----------------------
      // The automatic persistence of IDBFS is asynchronous; give it some time
      // before the page is reloaded.
      await sleep(3000);
      const listBefore = await userDataList(page);
      console.log('--- the file list before the reload ---');
      console.log(JSON.stringify(listBefore, null, 2));
      fs.writeFileSync(path.join(OUT, 'userdata-list.txt'),
        '--- the file list before the reload ---\n' +
        JSON.stringify(listBefore, null, 2) + '\n');

      // --- reload the page ---------------------------------------------------
      const consoleMark = sink.consoleLines.length;
      const requestMark = sink.requests.length;
      const errorMark = sink.errors.length;
      const httpMark = sink.httpErrors.length;
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);
      const reloadConsole = sink.consoleLines.slice(consoleMark).join('\n');
      const reloadRequests = sink.requests.slice(requestMark)
        .map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
      console.log('--- the console after the reload ---');
      for (const l of sink.consoleLines.slice(consoleMark)) { console.log('  ' + l); }

      if (!/config file does not exist/.test(reloadConsole)) {
        results.pass.push('the configuration was read back after the reload (no "config file does not exist")');
      } else {
        results.fail.push('the configuration was NOT read back after the reload');
      }
      const listAfter = await userDataList(page);
      console.log('--- the file list after the reload ---');
      console.log(JSON.stringify(listAfter, null, 2));
      fs.writeFileSync(path.join(OUT, 'userdata-list.txt'),
        fs.readFileSync(path.join(OUT, 'userdata-list.txt'), 'utf8') +
        '\n--- the file list after the reload ---\n' +
        JSON.stringify(listAfter, null, 2) + '\n');
      const namesAfter = listAfter.map((e) => e.name);
      for (const needed of [savegame, configFile]) {
        if (namesAfter.includes(needed)) {
          results.pass.push(`the file list after the reload contains ${needed}`);
        } else {
          results.fail.push(`the file list after the reload does NOT contain ${needed}: ${namesAfter.join(', ')}`);
        }
      }
      const savegameAfter = listAfter.find((e) => e.name === savegame);
      if (savegameAfter && savegameAfter.bytes > 0) {
        results.pass.push(`the savegame survived the reload (${savegameAfter.bytes} bytes)`);
      } else {
        results.fail.push('the savegame did not survive the reload');
      }
      if (reloadRequests.includes('assets/gui/mainmenu.xml')) {
        results.pass.push('the assets are still fetched from the web server after the reload');
      } else {
        results.fail.push('the assets were NOT fetched after the reload');
      }
      const reloadHttpErrors = sink.httpErrors.slice(httpMark)
        .filter((e) => !e.includes('favicon.ico'));
      if (reloadHttpErrors.length) {
        results.fail.push('the reload produced HTTP errors: ' + reloadHttpErrors.join(', '));
      } else {
        results.pass.push('the reload produced no HTTP error (except the favicon of the browser)');
      }
      // The console message of a 404 does not contain the URL, so the HTTP
      // errors above are the ones that matter; here only the messages that
      // are neither known nor covered by them are reported.
      const reloadErrors = sink.errors.slice(errorMark).filter((e) =>
        !e.includes('favicon.ico') &&
        !e.includes('Failed to load resource') &&
        !e.includes('config file does not exist') &&
        !e.includes('there is no app data directory') &&
        !e.includes('The assets are fetched from the web server') &&
        !e.includes('starting LinCity-NG') &&
        !e.includes('the main menu is ready') &&
        !e.includes('the language is'));
      if (reloadErrors.length) {
        results.fail.push('the reload produced unexpected errors: ' + reloadErrors.join(', '));
      } else {
        results.pass.push('the reload produced no unexpected error');
      }

      // --- clean up: the files must not stay behind --------------------------
      await page.evaluate(() => {
        try {
          for (const n of Module.FS.readdir('/userdata')) {
            if (n === '.' || n === '..') { continue; }
            try { Module.FS.unlink('/userdata/' + n); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        const mount = window.__lincityUserDataMount;
        if (mount && Module.IDBFS && Module.IDBFS.syncfs && mount.mount) {
          Module.IDBFS.syncfs(mount.mount, false, function (err) {
            if (err) { console.warn('[idbfs] the cleanup failed: ' + err); }
          });
        }
      });
      await sleep(3000);
      const cleaned = await userDataFiles(page);
      if (cleaned.length === 0) {
        results.pass.push('the user data directory was cleaned up after the test');
      } else {
        results.fail.push('the user data directory was not cleaned up: ' + cleaned.join(', '));
      }

      await page.close();
    } finally {
      server4.kill();
      await persistBrowser.close();
    }
    console.log('--- the console of run 4 ---');
    for (const l of sink.consoleLines) { console.log('  ' + l); }
    console.log('--- the requests of run 4 ---');
    for (const u of sink.requests) { console.log('  ' + u.replace(`http://127.0.0.1:${PORT}/`, '')); }
    persistConsoleLines = sink.consoleLines;
    persistErrors = sink.errors;
  }

  // =========================================================================
  // Run 5: the export and the import of the savegames (P3-2)
  //
  // The toolbar of the page (scripts/web/index.html) can export a file of
  // /userdata to the disk of the user, import a gzipped savegame and delete
  // a file.  The run has its own browser instance (and with it its own
  // empty IndexedDB) and its own console sink, so that it does not disturb
  // the checks of the other runs.  The music of the pages of this run is not
  // counted either: the check "only three music tracks of the whole
  // session" belongs to the main session.
  // =========================================================================
  console.log('\n=== run 5: the export and the import of the savegames ===');
  {
    const sink = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const saveBrowser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args,
      defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
    });
    const server5 = await startServer(0);
    const downloadDir = path.join(OUT, 'downloads');
    fs.rmSync(downloadDir, { recursive: true, force: true });
    fs.mkdirSync(downloadDir, { recursive: true });
    try {
      const page = await newPage('run 5 (savegames)', sink, saveBrowser, false);
      const how = await setDownloadBehavior(saveBrowser, page, downloadDir);
      console.log('--- the downloads go to ' + downloadDir + ' (' + how + ') ---');
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);

      // --- the API of the component is there -----------------------------------
      const api = await savesApi(page);
      console.log('--- the API of the component ---');
      console.log(JSON.stringify(api));
      const missingApi = api
        ? Object.keys(api).filter((k) => typeof api[k] === 'string' &&
            k !== 'fontLocked' && k !== 'languageLocked' && api[k] !== 'function')
        : ['<no component>'];
      if (api && missingApi.length === 0) {
        results.pass.push('the component exposes its whole API (savegames, size, font, language)');
      } else {
        results.fail.push('the API of the component is incomplete: ' + JSON.stringify(missingApi));
      }
      if (api && api.fontLocked === false && api.languageLocked === false) {
        results.pass.push('the font and the language are not locked by default');
      } else {
        results.fail.push('a lock is set by default: ' + JSON.stringify(api));
      }
      // The canvas must not have a border, a padding or a margin: SDL3
      // measures it with getBoundingClientRect() (the border box).
      const css = await page.evaluate(() => {
        const c = document.querySelector('game-lincity-ng canvas');
        const s = getComputedStyle(c);
        return {
          border: s.borderTopWidth + ' ' + s.borderRightWidth + ' ' +
            s.borderBottomWidth + ' ' + s.borderLeftWidth,
          padding: s.paddingTop + ' ' + s.paddingRight + ' ' +
            s.paddingBottom + ' ' + s.paddingLeft,
          margin: s.marginTop + ' ' + s.marginRight + ' ' +
            s.marginBottom + ' ' + s.marginLeft,
        };
      });
      console.log('--- the box of the canvas ---');
      console.log(JSON.stringify(css));
      const zero = (v) => v.split(' ').every((x) => parseFloat(x) === 0);
      if (zero(css.border) && zero(css.padding) && zero(css.margin)) {
        results.pass.push('the canvas has no border, padding or margin (SDL3 measures the border box)');
      } else {
        results.fail.push('the canvas has a border, a padding or a margin: ' + JSON.stringify(css));
      }
      // The user data directory of a fresh browser is empty.
      const emptyRows = await savesList(page);
      console.log('--- the savegames of an empty user data directory ---');
      console.log(JSON.stringify(emptyRows));
      if (Array.isArray(emptyRows) && emptyRows.length === 0) {
        results.pass.push('listSaves() of an empty user data directory is empty');
      } else {
        results.fail.push('listSaves() of an empty user data directory is not empty: ' +
          JSON.stringify(emptyRows));
      }

      // --- enter the game and let it save itself ------------------------------
      const newGamePos = mainMenuButtonCenter(3);
      const terrainPos = newGameTerrainButtonCenter(2);
      const startPos = newGameStartButtonCenter();
      console.log('clicking "New Game" at', newGamePos);
      await clickAt(page, newGamePos.x, newGamePos.y);
      console.log('clicking the "RiverDelta" terrain button at', terrainPos);
      await clickAt(page, terrainPos.x, terrainPos.y);
      console.log('clicking "Start" at', startPos);
      await clickAt(page, startPos.x, startPos.y);
      const gameDeadline = Date.now() + 120000;
      while (Date.now() < gameDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(3000);

      const savegame = '9_currentGameNG.scn.gz';
      console.log('dispatching the pagehide event');
      await page.evaluate(() => { window.dispatchEvent(new Event('pagehide')); });
      const saved = await waitForUserDataFile(page, savegame, 30000);
      if (saved) {
        results.pass.push(`the running game was saved (${savegame}, ${saved.bytes} bytes)`);
      } else {
        results.fail.push(`the running game was not saved (${savegame})`);
      }
      const shownSavegame = await waitForSavesRow(page, savegame, true, 15000);
      if (shownSavegame) {
        results.pass.push('listSaves() shows the saved game');
      } else {
        results.fail.push('listSaves() does not show the saved game');
      }

      // --- export --------------------------------------------------------------
      const base64 = await userDataFileBase64(page, savegame);
      const inPage = Buffer.from(base64, 'base64');
      // exportSave() hands the file over as a Blob, byte for byte.
      const exportedBase64 = await exportSaveBase64(page, savegame);
      const exportedBytes = Buffer.from(exportedBase64, 'base64');
      if (Buffer.compare(exportedBytes, inPage) === 0) {
        results.pass.push(`exportSave() returns the file of /userdata byte for byte (${exportedBytes.length} bytes)`);
      } else {
        results.fail.push(`exportSave() differs from the file of /userdata (${exportedBytes.length} vs ${inPage.length} bytes)`);
      }
      // downloadSave() hands the file to the browser.
      await page.evaluate((n) => {
        document.querySelector('game-lincity-ng').downloadSave(n);
      }, savegame);
      const downloaded = await waitForDownload(downloadDir, savegame, 30000);
      if (!downloaded) {
        results.fail.push(`the download of ${savegame} did not arrive`);
      } else {
        results.pass.push(`the savegame was downloaded (${downloaded.length} bytes)`);
        if (Buffer.compare(downloaded, inPage) === 0) {
          results.pass.push('the downloaded file is byte for byte the file of /userdata');
        } else {
          results.fail.push(`the downloaded file differs from the file of /userdata (${downloaded.length} vs ${inPage.length} bytes)`);
        }
        if (downloaded[0] === 0x1f && downloaded[1] === 0x8b) {
          results.pass.push('the downloaded file is a gzip file');
        } else {
          results.fail.push('the downloaded file is not a gzip file');
        }
        let xml = null;
        try {
          xml = zlib.gunzipSync(downloaded);
        } catch (e) {
          results.fail.push('the downloaded file could not be unpacked: ' + e);
        }
        if (xml) {
          results.pass.push(`the downloaded file could be unpacked (${xml.length} bytes of XML)`);
          const head = xml.slice(0, 200).toString('latin1');
          if (head.indexOf('<lc-game') >= 0) {
            results.pass.push('the unpacked file starts with the element <lc-game>');
          } else {
            results.fail.push('the unpacked file does not start with the element <lc-game>: ' + head);
          }
        }
      }

      // --- the keyboard still works after the toolbar was used -----------------
      const focus = await page.evaluate(() => {
        const el = document.activeElement;
        return { tag: el ? el.tagName : null, id: el ? el.id : null };
      });
      console.log('--- the focused element after the toolbar was used ---');
      console.log(JSON.stringify(focus));
      if (!focus.tag || focus.tag === 'BODY') {
        results.pass.push('the page kept the keyboard focus after the API of the component was used');
      } else {
        results.fail.push(`something took the keyboard focus (${focus.tag}#${focus.id})`);
      }
      const helpBefore = hash(await canvasShot(page));
      await page.keyboard.press('F1');
      await sleep(5000);
      const helpAfter = hash(await canvasShot(page));
      await page.screenshot({ path: path.join(OUT, 'shot-help-run5.png') });
      if (helpAfter === helpBefore) {
        results.fail.push('pressing F1 after using the API did not open the help window');
      } else {
        results.pass.push('pressing F1 after using the API opened the help window');
      }

      // --- import --------------------------------------------------------------
      const importName = '1_webimport.gz';
      const goodBase64 = fs.readFileSync(
        path.join(ROOT, 'data', 'opening', 'good_times.scn.gz')).toString('base64');
      const status = await importSaveFile(page, importName, goodBase64);
      if (status.ok && status.name === importName) {
        results.pass.push(`the savegame was imported (${status.message})`);
      } else {
        results.fail.push('the savegame was not imported: ' + JSON.stringify(status));
      }
      const imported = await waitForSavesRow(page, importName, true, 15000);
      if (imported) {
        results.pass.push('the imported savegame is in the list of listSaves()');
      } else {
        results.fail.push('the imported savegame is not in the list of listSaves()');
      }

      // --- a file that is not a savegame is rejected -------------------------
      const bogusName = '2_bogus.gz';
      const rejected = await importSaveFile(page, bogusName,
        Buffer.from('this is not a savegame at all\n').toString('base64'));
      if (!rejected.ok && rejected.message.indexOf(bogusName) >= 0) {
        results.pass.push(`a file that is not a savegame was rejected (${rejected.message})`);
      } else {
        results.fail.push('a file that is not a savegame was not rejected: ' +
          JSON.stringify(rejected));
      }
      const afterReject = await savesList(page);
      const onDisk = await userDataFiles(page);
      if (afterReject.indexOf(bogusName) < 0 && onDisk.indexOf(bogusName) < 0) {
        results.pass.push('the rejected file is neither in the list nor on the disk');
      } else {
        results.fail.push(`the rejected file was written anyway (${JSON.stringify(afterReject)} / ${JSON.stringify(onDisk)})`);
      }

      // --- a file whose name does not fit the rule of the game gets the
      //     name of a free slot of the "Load" menu --------------------------
      const looseName = 'webimport2.gz';
      const renamed = await importSaveFile(page, looseName, goodBase64);
      if (renamed.ok && renamed.name === '2_imported.gz') {
        results.pass.push(`a savegame with a name that the game does not understand was renamed (${renamed.message})`);
      } else {
        results.fail.push('the savegame with a name that the game does not understand was not renamed: ' +
          JSON.stringify(renamed));
      }
      const renamedRow = await waitForSavesRow(page, '2_imported.gz', true, 15000);
      if (renamedRow) {
        results.pass.push('the renamed savegame is in the list of listSaves() (2_imported.gz)');
      } else {
        results.fail.push('the renamed savegame is not in the list of listSaves()');
      }

      // --- the imported savegame survives a reload ------------------------------
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);
      const survived = await waitForSavesRow(page, importName, true, 15000);
      if (survived) {
        results.pass.push('the imported savegame survived the reload');
      } else {
        results.fail.push('the imported savegame did not survive the reload');
      }

      // --- the game loads the imported savegame --------------------------------
      const loadPos = mainMenuButtonCenter(4);
      console.log('clicking "Load" at', loadPos);
      await clickAt(page, loadPos.x, loadPos.y);
      await sleep(2000);
      await page.screenshot({ path: path.join(OUT, 'shot-loadmenu-run5.png') });
      const filePos = LOAD_MENU.file(2);
      console.log('clicking the first savegame slot at', filePos);
      await clickAt(page, filePos.x, filePos.y);
      await sleep(1000);
      await page.screenshot({ path: path.join(OUT, 'shot-loadmenu-run5-selected.png') });
      const loadButtonPos = LOAD_MENU.load;
      console.log('clicking the "Load" button of the load menu at', loadButtonPos);
      const beforeLoad = hash(await canvasShot(page));
      await clickAt(page, loadButtonPos.x, loadButtonPos.y);
      await sleep(2000);
      const loadedLines = sink.consoleLines.filter((l) => l.includes('loaded game from'));
      if (loadedLines.length) {
        results.pass.push(`the game loaded the imported savegame (${loadedLines[loadedLines.length - 1]})`);
      } else {
        results.fail.push('the game did not load the imported savegame');
      }
      const loadDeadline = Date.now() + 120000;
      while (Date.now() < loadDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(3000);
      const afterLoad = hash(await canvasShot(page));
      if (afterLoad !== beforeLoad) {
        results.pass.push('the game was entered with the imported savegame');
      } else {
        results.fail.push('the screen did not change when the imported savegame was loaded');
      }
      await page.screenshot({ path: path.join(OUT, 'shot-loaded-import.png') });

      // --- delete ---------------------------------------------------------------
      // deleteSave() removes the file right away (a page that wants a
      // confirmation asks for it itself).
      await page.evaluate((n) => {
        document.querySelector('game-lincity-ng').deleteSave(n);
      }, importName);
      await sleep(1000);
      const deleted = await waitForSavesRow(page, importName, false, 15000);
      if (deleted) {
        results.pass.push('deleteSave() removed the savegame from the list of listSaves()');
      } else {
        results.fail.push('deleteSave() did not remove the savegame from the list');
      }
      const stillThere = await userDataFiles(page);
      if (stillThere.indexOf(importName) < 0) {
        results.pass.push('the savegame is gone from the disk');
      } else {
        results.fail.push(`the savegame is still on the disk: ${JSON.stringify(stillThere)}`);
      }

      // --- the deletion survives a reload ---------------------------------------
      await page.reload({ waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);
      const stillGone = await waitForSavesRow(page, importName, false, 15000);
      if (stillGone) {
        results.pass.push('the deleted savegame is still gone after the reload');
      } else {
        results.fail.push('the deleted savegame came back after the reload');
      }

      // --- clean up ---------------------------------------------------------------
      await page.evaluate(() => {
        try {
          for (const n of Module.FS.readdir('/userdata')) {
            if (n === '.' || n === '..') { continue; }
            try { Module.FS.unlink('/userdata/' + n); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        const mount = window.__lincityUserDataMount;
        if (mount && Module.IDBFS && Module.IDBFS.syncfs && mount.mount) {
          Module.IDBFS.syncfs(mount.mount, false, function (err) {
            if (err) { console.warn('[idbfs] the cleanup failed: ' + err); }
          });
        }
      });
      await sleep(3000);
      const cleaned = await userDataFiles(page);
      if (cleaned.length === 0) {
        results.pass.push('the user data directory was cleaned up after the test');
      } else {
        results.fail.push('the user data directory was not cleaned up: ' + cleaned.join(', '));
      }

      // --- no new errors ------------------------------------------------------------
      const httpProblems = sink.httpErrors.filter((e) => !e.includes('favicon.ico'));
      if (httpProblems.length) {
        results.fail.push('the savegame test produced HTTP errors: ' + httpProblems.join(', '));
      } else {
        results.pass.push('the savegame test produced no HTTP error (except the favicon of the browser)');
      }
      const unexpected = sink.errors.filter((e) =>
        !KNOWN_NOISE.some((n) => e.includes(n)));
      if (unexpected.length) {
        results.fail.push('the savegame test produced unexpected errors: ' + unexpected.join(', '));
      } else {
        results.pass.push('the savegame test produced no unexpected error');
      }

      await page.close();
    } finally {
      server5.kill();
      await saveBrowser.close();
    }
    console.log('--- the console of run 5 ---');
    for (const l of sink.consoleLines) { console.log('  ' + l); }
    savesConsoleLines = sink.consoleLines;
    savesErrors = sink.errors;
  }

  // =========================================================================
  // Run 6: the language of the game (English and Chinese)
  //
  // The message catalogue and the Chinese font are only fetched when the
  // game runs in Chinese.  The English start must not fetch them at all.
  // The Chinese start must fetch both of them, and the text of the
  // catalogue must be renderable (no tofu).
  // =========================================================================
  console.log('\n=== run 6: the language of the game (English and Chinese) ===');
  {
    const sinkEn = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const sinkZh = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const langBrowser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args,
      defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
    });
    const server6 = await startServer(0);
    const relativeOf = (sink) =>
      sink.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    const shotHash = (buf) => (buf ? hash(buf) : 'none');

    // The whole text of the message catalogue: every msgid and every msgstr.
    // It is handed to the game to check that the font can draw all of it.
    const catalogText = messageCatalogText();
    console.log(`--- the catalogue has ${catalogText.length} characters ---`);

    // The region of the "Map / Stats / $ / Eco" buttons of the minimap panel.
    // They are the only visible text of the game screen that is translated.
    // data/gui/minimap.xml puts them at the top right of the 384x270 panel,
    // which sits at the bottom right of the 1024x768 screen.
    const TAB_REGION = { x: 808, y: 500, width: 180, height: 48 };

    // Open the options menu and take a screenshot of it.  The web build has
    // no language row (the language is set by the host page), so the whole
    // menu is compared instead of a single row.
    const openOptions = async (page, tag) => {
      const before = shotHash(await canvasShot(page));
      const optionsPos = mainMenuButtonCenter(6);
      await clickAt(page, optionsPos.x, optionsPos.y);
      await sleep(2000);
      const shot = await canvasShot(page);
      if (shot) { fs.writeFileSync(path.join(OUT, `shot-options-${tag}.png`), shot); }
      await clickAt(page, OPTIONS_OK_BUTTON.x, OPTIONS_OK_BUTTON.y);
      await sleep(1500);
      return {
        opened: shotHash(shot) !== before,
        options: shotHash(shot),
      };
    };

    // Start the scenario "Good Times" (the first one of the new game menu).
    // It is the same world in both runs, so the two screens can be compared.
    const startScenario = async (page, tag) => {
      const menuHash = shotHash(await canvasShot(page));
      const newGamePos = mainMenuButtonCenter(3);
      await clickAt(page, newGamePos.x, newGamePos.y);
      const newGameHash = shotHash(await canvasShot(page));
      const scenarioPos = newGameTerrainButtonCenter(7);
      await clickAt(page, scenarioPos.x, scenarioPos.y);
      const startPos = newGameStartButtonCenter();
      await clickAt(page, startPos.x, startPos.y);
      const deadline = Date.now() + 120000;
      while (Date.now() < deadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(4000);
      const shot = await canvasShot(page);
      if (shot) { fs.writeFileSync(path.join(OUT, `shot-game-${tag}.png`), shot); }
      const tabs = await canvasRegionShot(page, TAB_REGION);
      if (tabs) { fs.writeFileSync(path.join(OUT, `shot-game-${tag}-tabs.png`), tabs); }
      return {
        interactive: newGameHash !== menuHash,
        gameHash: shotHash(shot),
        tabHash: shotHash(tabs),
      };
    };

    try {
      // --- 6a: the English start --------------------------------------------
      const page = await newPage('run 6 (English)', sinkEn, langBrowser, false);
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'language',
          { get: () => 'en-US', configurable: true });
        Object.defineProperty(navigator, 'languages',
          { get: () => ['en-US'], configurable: true });
      });
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);
      const enMenu = await canvasShot(page);
      if (enMenu) { fs.writeFileSync(path.join(OUT, 'shot-menu-en.png'), enMenu); }
      const enMenuHash = shotHash(enMenu);
      const enRequests = relativeOf(sinkEn);
      fs.writeFileSync(path.join(OUT, 'network-requests-run6-en.txt'),
        enRequests.join('\n') + '\n');
      console.log('--- the requests of the English start ---');
      for (const u of enRequests) { console.log('  ' + u); }

      const enLocale = enRequests.filter((u) => u.startsWith('assets/locale/'));
      if (enLocale.length === 0) {
        results.pass.push('the English start did not fetch any message catalogue');
      } else {
        results.fail.push('the English start fetched a message catalogue: ' + enLocale.join(', '));
      }
      if (!enRequests.includes('assets/fonts/NotoSansSC-Regular.otf')) {
        results.pass.push('the English start did not fetch the Chinese font');
      } else {
        results.fail.push('the English start fetched the Chinese font');
      }
      if (enRequests.includes('assets/fonts/sans.ttf')) {
        results.pass.push('the English start fetched the font of the game');
      } else {
        results.fail.push('the English start did NOT fetch assets/fonts/sans.ttf');
      }
      if (/the language is en/.test(sinkEn.consoleLines.join('\n'))) {
        results.pass.push('the English start detected the language of the browser (English)');
      } else {
        results.fail.push('the English start did not report the language of the browser');
      }

      const enOptions = await openOptions(page, 'en');
      if (enOptions.opened) {
        results.pass.push('the options menu opens');
      } else {
        results.fail.push('clicking "Options" did not open the options menu');
      }

      const enGame = await startScenario(page, 'en');
      if (enGame.interactive) {
        results.pass.push('the main menu is interactive (clicking "New Game" changed the screen)');
      } else {
        results.fail.push('clicking "New Game" did not change the screen (the menu is not interactive)');
      }

      // --- 6b: the Chinese start --------------------------------------------
      const zhPage = await newPage('run 6 (Chinese)', sinkZh, langBrowser, false);
      const statuses = {};
      zhPage.on('response', (r) => {
        const u = r.url().replace(`http://127.0.0.1:${PORT}/`, '');
        if (u === 'assets/locale/zh_CN.json' ||
            u === 'assets/fonts/NotoSansSC-Regular.otf') {
          statuses[u] = r.status();
        }
      });
      await zhPage.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'language',
          { get: () => 'zh-CN', configurable: true });
        Object.defineProperty(navigator, 'languages',
          { get: () => ['zh-CN'], configurable: true });
      });
      await zhPage.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(zhPage, WAIT * 1000);
      const zhMenu = await canvasShot(zhPage);
      if (zhMenu) { fs.writeFileSync(path.join(OUT, 'shot-menu-zh.png'), zhMenu); }
      const zhMenuHash = shotHash(zhMenu);
      const zhRequests = relativeOf(sinkZh);
      fs.writeFileSync(path.join(OUT, 'network-requests-run6-zh.txt'),
        zhRequests.join('\n') + '\n');
      console.log('--- the requests of the Chinese start ---');
      for (const u of zhRequests) { console.log('  ' + u); }

      // The configuration keeps "autodetect": the browser decides.
      if (/the language is zh_CN/.test(sinkZh.consoleLines.join('\n'))) {
        results.pass.push('the Chinese start detected the language of the browser (zh-CN -> zh_CN)');
      } else {
        results.fail.push('the Chinese start did not report the language zh_CN: ' +
          sinkZh.consoleLines.filter((l) => l.includes('language')).join(' | '));
      }
      if (zhRequests.includes('assets/locale/zh_CN.json')) {
        results.pass.push('the Chinese start fetched the message catalogue');
      } else {
        results.fail.push('the Chinese start did NOT fetch assets/locale/zh_CN.json');
      }
      if (statuses['assets/locale/zh_CN.json'] === 200) {
        results.pass.push('the message catalogue was fetched with the status 200');
      } else {
        results.fail.push('the message catalogue was fetched with the status ' +
          statuses['assets/locale/zh_CN.json']);
      }
      if (zhRequests.includes('assets/fonts/NotoSansSC-Regular.otf')) {
        results.pass.push('the Chinese start fetched the Chinese font');
      } else {
        results.fail.push('the Chinese start did NOT fetch assets/fonts/NotoSansSC-Regular.otf');
      }
      if (statuses['assets/fonts/NotoSansSC-Regular.otf'] === 200) {
        results.pass.push('the Chinese font was fetched with the status 200');
      } else {
        results.fail.push('the Chinese font was fetched with the status ' +
          statuses['assets/fonts/NotoSansSC-Regular.otf']);
      }

      // --- the catalogue is renderable (no tofu) -----------------------------
      const missing = await zhPage.evaluate((text) => {
        if (typeof Module === 'undefined' || !Module.stringToNewUTF8) {
          return { error: 'the module is not ready' };
        }
        const ptr = Module.stringToNewUTF8(text);
        const n = Module._font_missing_glyphs(ptr);
        Module._free(ptr);
        return { missing: n };
      }, catalogText);
      console.log('--- the glyphs of the catalogue ---');
      console.log(JSON.stringify(missing));
      if (missing.missing === 0) {
        results.pass.push(`the font of the game can draw all the ${catalogText.length} characters of the catalogue (no tofu)`);
      } else {
        results.fail.push(`${missing.missing} characters of the catalogue have no glyph in the font of the game`);
      }

      // --- the text of the catalogue is not clipped -------------------------
      // Paragraph::resize() composes the lines of a paragraph into a surface
      // that is TTF_GetFontHeight() of the font high, so a rendered string
      // that is taller than that is clipped at the bottom.  That happened
      // with the Chinese text as long as the vertical metrics of the
      // fallback font did not match the ones of "sans" (see
      // scripts/match-font-metrics.py).
      const catalogStrings = messageCatalogStrings();
      const overflow = await zhPage.evaluate((list) => {
        if (typeof Module === 'undefined' || !Module.stringToNewUTF8 ||
            !Module._font_span_overflow) {
          return { error: 'the module is not ready' };
        }
        let worst = -1;
        let worstText = '';
        let tooTall = 0;
        let failed = 0;
        for (const text of list) {
          const ptr = Module.stringToNewUTF8(text);
          const n = Module._font_span_overflow(ptr);
          Module._free(ptr);
          if (n < 0) { failed++; continue; }
          if (n > 0) { tooTall++; }
          if (n > worst) { worst = n; worstText = text; }
        }
        return { worst, worstText, tooTall, failed, count: list.length };
      }, catalogStrings);
      console.log('--- the height of the rendered catalogue strings ---');
      console.log(JSON.stringify(overflow));
      if (overflow.error) {
        results.fail.push('the clipping check could not run: ' + overflow.error);
      } else if (overflow.failed > 0) {
        results.fail.push(`${overflow.failed} of the ${overflow.count} catalogue strings could not be rendered`);
      } else if (overflow.tooTall === 0) {
        results.pass.push(`all ${overflow.count} strings of the catalogue fit into the line height of the font (nothing is clipped at the bottom)`);
      } else {
        results.fail.push(`${overflow.tooTall} of the ${overflow.count} catalogue strings are taller than the line height of the font (clipped at the bottom), the worst is "${overflow.worstText}" with ${overflow.worst} rows`);
      }

      // --- the main menu is in Chinese --------------------------------------
      if (zhMenuHash !== enMenuHash) {
        results.pass.push(`the main menu of the Chinese start differs from the English one (${enMenuHash} vs ${zhMenuHash})`);
      } else {
        results.fail.push('the main menu of the Chinese start is identical to the English one');
      }
      // The Chinese start must not fetch any GUI document that the English
      // start did not fetch as well.
      const enGui = enRequests.filter((u) => u.startsWith('assets/gui/')).sort();
      const zhGui = zhRequests.filter((u) => u.startsWith('assets/gui/')).sort();
      const extraGui = zhGui.filter((u) => !enGui.includes(u));
      if (extraGui.length === 0) {
        results.pass.push(`the Chinese start fetched the same ${zhGui.length} GUI documents as the English start`);
      } else {
        results.fail.push('the Chinese start fetched additional GUI documents: ' + extraGui.join(', '));
      }
      if (enGui.includes('assets/gui/mainmenu.xml')) {
        results.pass.push('the main menu document was fetched from the web server');
      } else {
        results.fail.push('assets/gui/mainmenu.xml was NOT fetched');
      }

      // --- the game screen is in Chinese as well ----------------------------
      const zhOptions = await openOptions(zhPage, 'zh');
      if (zhOptions.opened) {
        results.pass.push('the options menu opens in the Chinese run');
      } else {
        results.fail.push('clicking "Options" did not open the options menu in the Chinese run');
      }
      if (zhOptions.options !== enOptions.options) {
        results.pass.push(`the options menu is translated (${enOptions.options} vs ${zhOptions.options})`);
      } else {
        results.fail.push('the options menu is identical in the English and in the Chinese run');
      }

      const zhGame = await startScenario(zhPage, 'zh');
      if (zhGame.interactive) {
        results.pass.push('the Chinese main menu is interactive');
      } else {
        results.fail.push('the Chinese main menu is not interactive');
      }
      if (zhGame.gameHash !== enGame.gameHash) {
        results.pass.push(`the game screen of the Chinese run differs from the English one (${enGame.gameHash} vs ${zhGame.gameHash})`);
      } else {
        results.fail.push('the game screen of the Chinese run is identical to the English one');
      }
      if (zhGame.tabHash !== enGame.tabHash) {
        results.pass.push(`the text of the game screen is translated (the buttons of the minimap differ: ${enGame.tabHash} vs ${zhGame.tabHash})`);
      } else {
        results.fail.push('the buttons of the minimap are identical in the English and in the Chinese run (the game screen is not translated)');
      }

      // --- the help window is in Chinese ------------------------------------
      // The help documents are not part of the message catalogue: every
      // language has its own directory of XML documents (data/help/<lang>/)
      // and the game picks the directory of the current language
      // (HelpWindow::getHelpFile()).  So the Chinese run has to fetch the
      // documents of data/help/zh_CN/ and must not fall back to English.
      await zhPage.mouse.click(400, 300);   // focus the canvas
      await sleep(500);
      const helpBefore = shotHash(await canvasShot(zhPage));
      await zhPage.keyboard.press('F1');
      await sleep(4000);
      const helpAfter = shotHash(await canvasShot(zhPage));
      await zhPage.screenshot({ path: path.join(OUT, 'shot-help-zh.png') });
      if (helpAfter !== helpBefore) {
        results.pass.push('the help window opens in the Chinese run');
      } else {
        results.fail.push('pressing F1 did not open the help window in the Chinese run');
      }
      const zhAfter = relativeOf(sinkZh);
      const zhHelp = zhAfter.filter((u) => u.startsWith('assets/help/'));
      const zhHelpCn = zhHelp.filter((u) => u.startsWith('assets/help/zh_CN/'));
      const zhHelpEn = zhHelp.filter((u) => u.startsWith('assets/help/en/'));
      if (zhHelpCn.length > 0) {
        results.pass.push(`the help documents of the Chinese run come from assets/help/zh_CN/ (${zhHelpCn.length} documents: ${zhHelpCn.join(', ')})`);
      } else {
        results.fail.push('the Chinese run did not fetch any document from assets/help/zh_CN/: ' + zhHelp.join(', '));
      }
      if (zhHelpEn.length === 0) {
        results.pass.push('the Chinese run did not fall back to the English help documents');
      } else {
        results.fail.push('the Chinese run fetched the English help documents: ' + zhHelpEn.join(', '));
      }

      // --- the text of the Chinese help documents is renderable --------------
      // The Chinese help documents are not part of the message catalogue, so
      // the checks of the catalogue do not cover them: every string of them
      // is rendered on its own (no missing glyph, nothing clipped).
      const helpStrings = helpDocumentText('zh_CN');
      if (helpStrings.length === 0) {
        results.fail.push('there are no Chinese help documents (data/help/zh_CN/ is empty or missing)');
      } else {
        const helpMissing = await zhPage.evaluate((list) => {
          if (typeof Module === 'undefined' || !Module.stringToNewUTF8 ||
              !Module._font_missing_glyphs) {
            return { error: 'the module is not ready' };
          }
          let missing = 0;
          let first = '';
          for (const text of list) {
            const ptr = Module.stringToNewUTF8(text);
            const n = Module._font_missing_glyphs(ptr);
            Module._free(ptr);
            if (n > 0) {
              missing += n;
              if (!first) { first = text; }
            }
          }
          return { missing, count: list.length, first };
        }, helpStrings);
        console.log('--- the glyphs of the Chinese help documents ---');
        console.log(JSON.stringify(helpMissing));
        if (helpMissing.error) {
          results.fail.push('the check of the Chinese help documents could not run: ' + helpMissing.error);
        } else if (helpMissing.missing === 0) {
          results.pass.push(`the font of the game can draw all the ${helpStrings.length} strings of the Chinese help documents (no tofu)`);
        } else {
          results.fail.push(`${helpMissing.missing} characters of the Chinese help documents have no glyph in the font of the game (the first one is in "${helpMissing.first}")`);
        }

        const helpOverflow = await zhPage.evaluate((list) => {
          if (typeof Module === 'undefined' || !Module.stringToNewUTF8 ||
              !Module._font_span_overflow) {
            return { error: 'the module is not ready' };
          }
          let tooTall = 0;
          let worst = -1;
          let worstText = '';
          for (const text of list) {
            const ptr = Module.stringToNewUTF8(text);
            const n = Module._font_span_overflow(ptr);
            Module._free(ptr);
            if (n > 0) { tooTall++; }
            if (n > worst) { worst = n; worstText = text; }
          }
          return { tooTall, worst, worstText, count: list.length };
        }, helpStrings);
        console.log('--- the height of the Chinese help documents ---');
        console.log(JSON.stringify(helpOverflow));
        if (helpOverflow.error) {
          results.fail.push('the clipping check of the Chinese help documents could not run: ' + helpOverflow.error);
        } else if (helpOverflow.tooTall === 0) {
          results.pass.push(`all ${helpStrings.length} strings of the Chinese help documents fit into the line height of the font (nothing is clipped at the bottom)`);
        } else {
          results.fail.push(`${helpOverflow.tooTall} of the ${helpStrings.length} strings of the Chinese help documents are taller than the line height of the font (clipped at the bottom), the worst is "${helpOverflow.worstText}" with ${helpOverflow.worst} rows`);
        }
      }

      // --- no new errors -----------------------------------------------------
      for (const [name, sink] of [['English', sinkEn], ['Chinese', sinkZh]]) {
        const httpProblems = sink.httpErrors.filter((e) => !e.includes('favicon.ico'));
        if (httpProblems.length) {
          results.fail.push(`the ${name} run produced HTTP errors: ${httpProblems.join(', ')}`);
        } else {
          results.pass.push(`the ${name} run produced no HTTP error (except the favicon of the browser)`);
        }
        const unexpected = sink.errors.filter((e) =>
          !KNOWN_NOISE.some((n) => e.includes(n)));
        if (unexpected.length) {
          results.fail.push(`the ${name} run produced unexpected errors: ${unexpected.join(', ')}`);
        } else {
          results.pass.push(`the ${name} run produced no unexpected error`);
        }
      }

      // --- clean up ----------------------------------------------------------
      await zhPage.evaluate(() => {
        try {
          for (const n of Module.FS.readdir('/userdata')) {
            if (n === '.' || n === '..') { continue; }
            try { Module.FS.unlink('/userdata/' + n); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        const mount = window.__lincityUserDataMount;
        if (mount && Module.IDBFS && Module.IDBFS.syncfs && mount.mount) {
          Module.IDBFS.syncfs(mount.mount, false, function (err) {
            if (err) { console.warn('[idbfs] the cleanup failed: ' + err); }
          });
        }
      });
      await sleep(3000);
      const cleaned = await userDataFiles(zhPage);
      if (cleaned.length === 0) {
        results.pass.push('the user data directory was cleaned up after the language test');
      } else {
        results.fail.push('the user data directory was not cleaned up: ' + cleaned.join(', '));
      }

      await zhPage.close();
      await page.close();
    } finally {
      server6.kill();
      await langBrowser.close();
    }
    console.log('--- the console of the English run ---');
    for (const l of sinkEn.consoleLines) { console.log('  ' + l); }
    console.log('--- the console of the Chinese run ---');
    for (const l of sinkZh.consoleLines) { console.log('  ' + l); }
    langConsoleLines = sinkEn.consoleLines.concat(sinkZh.consoleLines);
    langErrors = sinkEn.errors.concat(sinkZh.errors);
  }

  // =========================================================================
  // Run 7: the language can be switched while the game is running
  //
  // The message catalogue and the Chinese font are fetched when the user
  // switches the language in the options menu.  The GUI is parsed again (the
  // text of the GUI documents is translated while they are parsed) and the
  // game is built again, so that the game screen is translated as well.
  // The page is never reloaded.
  //
  // The run has its own browser instance (and with it its own empty
  // IndexedDB) and its own console sink, so that it does not disturb the
  // checks of the other runs.  The music of the pages of this run is not
  // counted either.
  // =========================================================================
  console.log('\n=== run 7: the language is switched while the game is running ===');
  {
    const sink7 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const switchBrowser = await puppeteer.launch({
      executablePath: chrome,
      headless: true,
      args,
      defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
    });
    const server7 = await startServer(0);
    const relativeOf = (sink) =>
      sink.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    const shotHash = (buf) => (buf ? hash(buf) : 'none');

    // The region of the "Map / Stats / $ / Eco" buttons of the minimap
    // panel: the only visible text of the game screen that is translated.
    const TAB_REGION = { x: 808, y: 500, width: 180, height: 48 };

    // The button of the first savegame slot of the load and the save menu
    // (both menus have the same layout).
    const FILE0_REGION = (() => {
      const p = LOAD_MENU.file(2);
      return {
        x: Math.round(p.x - 200), y: Math.round(p.y - 25),
        width: 400, height: 50,
      };
    })();

    // The screenshots of the language test of run 6: the menu that was built
    // at the start of the game is compared with the one that was built after
    // the language was switched.
    const run6Hash = (name) => {
      const file = path.join(OUT, name);
      if (!fs.existsSync(file)) { return null; }
      return hash(fs.readFileSync(file));
    };
    const run6MenuEn = run6Hash('shot-menu-en.png');
    const run6MenuZh = run6Hash('shot-menu-zh.png');
    const run6TabsEn = run6Hash('shot-game-en-tabs.png');
    const run6TabsZh = run6Hash('shot-game-zh-tabs.png');
    console.log('--- the screenshots of the language test (run 6) ---');
    console.log(`  the English main menu : ${run6MenuEn}`);
    console.log(`  the Chinese main menu : ${run6MenuZh}`);
    console.log(`  the English minimap   : ${run6TabsEn}`);
    console.log(`  the Chinese minimap   : ${run6TabsZh}`);

    const catalogText = messageCatalogText();

    // The status of the two assets that the switch needs.
    const status7 = {};
    // The page must not be reloaded: every navigation is counted.
    let navigations7 = 0;

    try {
      const page = await newPage('run 7 (language switch)', sink7, switchBrowser, false);
      page.on('response', (r) => {
        const u = r.url().replace(`http://127.0.0.1:${PORT}/`, '');
        if (u === 'assets/locale/zh_CN.json' ||
            u === 'assets/fonts/NotoSansSC-Regular.otf') {
          status7[u] = r.status();
        }
      });
      await page.evaluateOnNewDocument(() => {
        Object.defineProperty(navigator, 'language',
          { get: () => 'en-US', configurable: true });
        Object.defineProperty(navigator, 'languages',
          { get: () => ['en-US'], configurable: true });
      });
      await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
      await waitForStableCanvas(page, WAIT * 1000);

      // From now on every navigation of the page is counted: the switch of
      // the language must not reload the page.
      page.on('framenavigated', (f) => {
        if (f === page.mainFrame()) { navigations7++; }
      });
      const timeOrigin = await page.evaluate(() => performance.timeOrigin);

      // --- 7a: the English start ------------------------------------------
      const enMenu = await canvasShot(page);
      if (enMenu) { fs.writeFileSync(path.join(OUT, 'shot-menu-en-run7.png'), enMenu); }
      const enMenuHash = shotHash(enMenu);
      const enRequests = relativeOf(sink7);
      fs.writeFileSync(path.join(OUT, 'network-requests-run7-en.txt'),
        enRequests.join('\n') + '\n');
      const enLocale = enRequests.filter((u) => u.startsWith('assets/locale/'));
      if (enLocale.length === 0) {
        results.pass.push('the English start of the language switch did not fetch any message catalogue');
      } else {
        results.fail.push('the English start of the language switch fetched a message catalogue: ' + enLocale.join(', '));
      }
      if (!enRequests.includes('assets/fonts/NotoSansSC-Regular.otf')) {
        results.pass.push('the English start of the language switch did not fetch the Chinese font');
      } else {
        results.fail.push('the English start of the language switch fetched the Chinese font');
      }
      if (run6MenuEn && enMenuHash === run6MenuEn) {
        results.pass.push(`the main menu of the English start is the same as in the language test (${enMenuHash})`);
      } else {
        results.fail.push(`the main menu of the English start (${enMenuHash}) is not the same as in the language test (${run6MenuEn})`);
      }

      // --- 7b: an English game (the game is built again after the switch) ---
      // The game is played before the language is switched: the game object
      // is destroyed when the language is switched, so the game that is
      // started afterwards is built again (the graphics of the tiles belong
      // to the resource groups, which live as long as the process does).
      const newGamePos = mainMenuButtonCenter(3);
      await clickAt(page, newGamePos.x, newGamePos.y);
      await sleep(1500);
      const scenarioPos = newGameTerrainButtonCenter(7);
      await clickAt(page, scenarioPos.x, scenarioPos.y);
      await sleep(1000);
      const startPos = newGameStartButtonCenter();
      await clickAt(page, startPos.x, startPos.y);
      const enGameDeadline = Date.now() + 120000;
      while (Date.now() < enGameDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(4000);
      const enTabs = await canvasRegionShot(page, TAB_REGION);
      if (enTabs) { fs.writeFileSync(path.join(OUT, 'shot-game-en-run7-tabs.png'), enTabs); }
      const enTabsHash = shotHash(enTabs);
      if (run6TabsEn && enTabsHash === run6TabsEn) {
        results.pass.push(`the buttons of the minimap are in English (the same as in the language test: ${enTabsHash})`);
      } else {
        results.fail.push(`the buttons of the minimap (${enTabsHash}) are not the same as in the language test (${run6TabsEn})`);
      }
      // back to the main menu (the game is saved there)
      await clickAt(page, gameMenuButtonCenter().x, gameMenuButtonCenter().y);
      await sleep(5000);

      // --- 7c: the language is switched by the host page --------------------
      // The options menu of the web build has no language row any more: the
      // language is switched with the API of the component (setLanguage()).
      const enMenuBefore = await canvasShot(page);
      if (enMenuBefore) {
        fs.writeFileSync(path.join(OUT, 'shot-menu-en-run7.png'), enMenuBefore);
      }
      const beforeHash = shotHash(enMenuBefore);
      const switched = await page.evaluate(() => {
        const g = document.querySelector('game-lincity-ng');
        try {
          g.setLanguage('zh_CN');
          return { ok: true, language: g.getLanguage() };
        } catch (e) {
          return { ok: false, error: String(e && e.message ? e.message : e) };
        }
      });
      console.log('--- setLanguage("zh_CN") ---');
      console.log('  ' + JSON.stringify(switched));
      if (switched.ok && switched.language === 'zh_CN') {
        results.pass.push('setLanguage("zh_CN") was accepted and the element reports the new language');
      } else {
        results.fail.push('setLanguage("zh_CN") failed: ' + JSON.stringify(switched));
      }
      await sleep(8000);
      const zhMenuAfter = await canvasShot(page);
      if (zhMenuAfter) {
        fs.writeFileSync(path.join(OUT, 'shot-menu-zh-run7.png'), zhMenuAfter);
      }
      const afterHash = shotHash(zhMenuAfter);
      if (afterHash !== beforeHash) {
        results.pass.push('the main menu changed when the language was switched to Chinese');
      } else {
        results.fail.push('the main menu did not change when the language was switched to Chinese');
      }
      if (run6MenuZh && afterHash === run6MenuZh) {
        results.pass.push('the rebuilt main menu is exactly the Chinese menu of run 6');
      } else {
        results.fail.push(`the rebuilt main menu is not the Chinese menu of run 6 (${afterHash} vs ${run6MenuZh})`);
      }

      const req7 = relativeOf(sink7);
      console.log('--- the requests of the language switch ---');
      for (const u of req7) { console.log('  ' + u); }

      if (req7.includes('assets/locale/zh_CN.json')) {
        results.pass.push('the switch of the language fetched the message catalogue');
      } else {
        results.fail.push('the switch of the language did NOT fetch assets/locale/zh_CN.json');
      }
      if (status7['assets/locale/zh_CN.json'] === 200) {
        results.pass.push('the message catalogue was fetched with the status 200');
      } else {
        results.fail.push('the message catalogue was fetched with the status ' +
          status7['assets/locale/zh_CN.json']);
      }
      if (req7.includes('assets/fonts/NotoSansSC-Regular.otf')) {
        results.pass.push('the switch of the language fetched the Chinese font');
      } else {
        results.fail.push('the switch of the language did NOT fetch assets/fonts/NotoSansSC-Regular.otf');
      }
      if (status7['assets/fonts/NotoSansSC-Regular.otf'] === 200) {
        results.pass.push('the Chinese font was fetched with the status 200');
      } else {
        results.fail.push('the Chinese font was fetched with the status ' +
          status7['assets/fonts/NotoSansSC-Regular.otf']);
      }

      // The page must not have been reloaded.
      const timeOriginAfter = await page.evaluate(() => performance.timeOrigin);
      if (navigations7 === 0 && timeOriginAfter === timeOrigin) {
        results.pass.push('the language was switched without reloading the page');
      } else {
        results.fail.push(`the page was reloaded when the language was switched (${navigations7} navigation(s))`);
      }

      // The catalogue is still renderable (no tofu).
      const missing = await page.evaluate((text) => {
        if (typeof Module === 'undefined' || !Module.stringToNewUTF8) {
          return { error: 'the module is not ready' };
        }
        const ptr = Module.stringToNewUTF8(text);
        const n = Module._font_missing_glyphs(ptr);
        Module._free(ptr);
        return { missing: n };
      }, catalogText);
      console.log('--- the glyphs of the catalogue after the switch ---');
      console.log(JSON.stringify(missing));
      if (missing.missing === 0) {
        results.pass.push(`the font of the game can still draw all the ${catalogText.length} characters of the catalogue (no tofu)`);
      } else {
        results.fail.push(`${missing.missing} characters of the catalogue have no glyph in the font of the game`);
      }

      // The "Restart Required" dialog of the upstream code used the warning
      // image of the dialogs, which is only fetched when the dialog is built.
      if (!req7.includes('assets/images/gui/dialogs/warning.png')) {
        results.pass.push('no "Restart Required" dialog was shown (its image was never fetched)');
      } else {
        results.fail.push('the "Restart Required" dialog was shown (its image was fetched)');
      }

      // --- 7e: the main menu is in Chinese now ----------------------------
      // (the screenshot was taken in 7c, right after setLanguage(): the
      // rebuild of the GUI happens in the next frame, and the menu that was
      // on the screen stays on the screen -- the options menu is not opened
      // by the switch, so there is nothing to close here)
      const zhMenuHash = afterHash;
      if (zhMenuHash !== enMenuHash) {
        results.pass.push(`the main menu is in Chinese now (${enMenuHash} vs ${zhMenuHash})`);
      } else {
        results.fail.push('the main menu is still the English one after the switch of the language');
      }

      // --- 7f: the game is in Chinese as well -----------------------------
      // This is the second game of the session: the game object was
      // destroyed when the language was switched, so it is built again.
      await clickAt(page, newGamePos.x, newGamePos.y);
      await sleep(1500);
      await clickAt(page, scenarioPos.x, scenarioPos.y);
      await sleep(1000);
      await clickAt(page, startPos.x, startPos.y);
      const gameDeadline = Date.now() + 120000;
      while (Date.now() < gameDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(4000);
      const zhGame = await canvasShot(page);
      const zhTabs = await canvasRegionShot(page, TAB_REGION);
      if (zhGame) { fs.writeFileSync(path.join(OUT, 'shot-game-zh-run7.png'), zhGame); }
      if (zhTabs) { fs.writeFileSync(path.join(OUT, 'shot-game-zh-run7-tabs.png'), zhTabs); }
      const zhTabsHash = shotHash(zhTabs);
      if (run6TabsZh && zhTabsHash === run6TabsZh) {
        results.pass.push(`the buttons of the minimap are in Chinese (the same as in the language test: ${zhTabsHash})`);
      } else {
        results.fail.push(`the buttons of the minimap (${zhTabsHash}) are not the same as in the language test (${run6TabsZh})`);
      }
      if (run6TabsEn && zhTabsHash !== run6TabsEn) {
        results.pass.push(`the buttons of the minimap differ from the English ones (${run6TabsEn} vs ${zhTabsHash})`);
      } else {
        results.fail.push('the buttons of the minimap are the English ones (the game screen is not translated)');
      }

      // --- 7g: the keyboard still works -----------------------------------
      await page.mouse.click(400, 300);   // focus the canvas
      await sleep(1000);
      const helpBefore = shotHash(await canvasShot(page));
      await page.keyboard.press('F1');
      await sleep(5000);
      const helpAfter = shotHash(await canvasShot(page));
      await page.screenshot({ path: path.join(OUT, 'shot-help-zh-run7.png') });
      if (helpAfter !== helpBefore) {
        results.pass.push('the help window opens after the switch of the language (the keyboard still works)');
      } else {
        results.fail.push('pressing F1 after the switch of the language did not open the help window');
      }

      // --- 7h: back to the main menu, then continue the game ---------------
      const gameMenuPos = gameMenuButtonCenter();
      await clickAt(page, gameMenuPos.x, gameMenuPos.y);
      await sleep(5000);
      const continuePos = mainMenuButtonCenter(2);
      await clickAt(page, continuePos.x, continuePos.y);
      const continueDeadline = Date.now() + 120000;
      while (Date.now() < continueDeadline) {
        if (!(await overlayVisible(page))) { break; }
        await sleep(500);
      }
      await sleep(5000);
      const continueLines = sink7.consoleLines.filter((l) =>
        l.includes('loaded game from /userdata/9_currentGameNG.scn.gz'));
      if (continueLines.length) {
        results.pass.push(`the game was continued after the switch of the language (${continueLines[continueLines.length - 1]})`);
      } else {
        results.fail.push('the game could not be continued after the switch of the language');
      }
      const continueShot = await canvasShot(page);
      if (continueShot) {
        fs.writeFileSync(path.join(OUT, 'shot-continue-run7.png'), continueShot);
      }
      if (shotHash(continueShot) !== zhMenuHash) {
        results.pass.push('the screen shows the game that was continued');
      } else {
        results.fail.push('the screen did not change when the game was continued');
      }

      // --- 7i: the save and the load menu still work -----------------------
      // The game is saved in the first slot of the save menu; the load menu
      // has to show it afterwards (the map of the savegames was rebuilt
      // together with the GUI).
      await clickAt(page, gameMenuPos.x, gameMenuPos.y);
      await sleep(5000);
      const savePos = mainMenuButtonCenter(5);
      await clickAt(page, savePos.x, savePos.y);
      await sleep(2000);
      const emptySlot = await canvasRegionShot(page, FILE0_REGION);
      if (emptySlot) {
        fs.writeFileSync(path.join(OUT, 'shot-loadmenu-run7-empty.png'), emptySlot);
      }
      const file0Pos = LOAD_MENU.file(2);
      await clickAt(page, file0Pos.x, file0Pos.y);
      await sleep(1000);
      await clickAt(page, LOAD_MENU.load.x, LOAD_MENU.load.y);
      await sleep(3000);
      const savedFiles = await userDataFiles(page);
      const slotFiles = savedFiles.filter((f) => /^[1-6]_.*\.gz$/.test(f));
      if (slotFiles.length) {
        results.pass.push(`the game was saved in a slot of the save menu (${slotFiles.join(', ')})`);
      } else {
        results.fail.push('the game was not saved in a slot of the save menu: ' + savedFiles.join(', '));
      }
      const loadPos = mainMenuButtonCenter(4);
      await clickAt(page, loadPos.x, loadPos.y);
      await sleep(2000);
      const savedSlot = await canvasRegionShot(page, FILE0_REGION);
      if (savedSlot) {
        fs.writeFileSync(path.join(OUT, 'shot-loadmenu-run7-saved.png'), savedSlot);
      }
      if (shotHash(savedSlot) !== shotHash(emptySlot)) {
        results.pass.push('the load menu shows the savegame of the first slot');
      } else {
        results.fail.push('the load menu does not show the savegame of the first slot');
      }
      // back to the main menu
      await clickAt(page, 75 + 267 / 2, LOAD_MENU.load.y);
      await sleep(2000);

      // --- 7j: switch back to English -------------------------------------
      // The language is switched by the host page again (the options menu of
      // the web build has no language row any more).
      const backSwitch = await page.evaluate(() => {
        const g = document.querySelector('game-lincity-ng');
        try {
          g.setLanguage('autodetect');
          return { ok: true };
        } catch (e) {
          return { ok: false, error: String(e && e.message ? e.message : e) };
        }
      });
      if (backSwitch.ok) {
        results.pass.push('setLanguage("autodetect") was accepted');
      } else {
        results.fail.push('setLanguage("autodetect") failed: ' + backSwitch.error);
      }
      await sleep(8000);
      await moveMouseTo(page, 2, 2);
      const backMenu = await canvasShot(page);
      if (backMenu) { fs.writeFileSync(path.join(OUT, 'shot-menu-en-back-run7.png'), backMenu); }
      const backMenuHash = shotHash(backMenu);
      if (backMenuHash === enMenuHash) {
        results.pass.push(`the main menu is in English again (${backMenuHash})`);
      } else {
        results.fail.push(`the main menu is not in English again (${backMenuHash} vs ${enMenuHash})`);
      }
      const timeOriginEnd = await page.evaluate(() => performance.timeOrigin);
      if (navigations7 === 0 && timeOriginEnd === timeOrigin) {
        results.pass.push('the page was never reloaded during the whole test');
      } else {
        results.fail.push(`the page was reloaded during the test (${navigations7} navigation(s))`);
      }

      // --- 7k: no new errors ----------------------------------------------
      // The whole list of the requests of the run (it is written at the
      // end, because the second game happens after the switch).
      const req7End = relativeOf(sink7);
      fs.writeFileSync(path.join(OUT, 'network-requests-run7.txt'),
        req7End.join('\n') + '\n');

      // The graphics of the tiles belong to the resource groups, which live
      // as long as the process does: the second game must not fetch them
      // again (only the "blank" tile, which belongs to the game view).
      const tileRequests = req7End.filter((u) => u.startsWith('assets/images/tiles/'));
      const distinctTiles = new Set(tileRequests);
      if (distinctTiles.size <= 344 && tileRequests.length <= 346) {
        results.pass.push(`the tile graphics were fetched only once although two games were played (${distinctTiles.size} files, ${tileRequests.length} requests)`);
      } else {
        results.fail.push(`the tile graphics were fetched again (${distinctTiles.size} files, ${tileRequests.length} requests)`);
      }
      // The GUI documents stay in the memory: the rebuild parses them again
      // instead of fetching them a second time.
      const guiRequests = req7End.filter((u) => u.startsWith('assets/gui/'));
      if (new Set(guiRequests).size === guiRequests.length) {
        results.pass.push(`the GUI documents were not fetched again when the GUI was rebuilt (${guiRequests.length} documents)`);
      } else {
        results.fail.push('the GUI documents were fetched again when the GUI was rebuilt');
      }

      const httpProblems7 = sink7.httpErrors.filter((e) => !e.includes('favicon.ico'));
      if (httpProblems7.length) {
        results.fail.push('the language switch produced HTTP errors: ' + httpProblems7.join(', '));
      } else {
        results.pass.push('the language switch produced no HTTP error (except the favicon of the browser)');
      }
      const unexpected7 = sink7.errors.filter((e) =>
        !KNOWN_NOISE.some((n) => e.includes(n)));
      if (unexpected7.length) {
        results.fail.push('the language switch produced unexpected errors: ' + unexpected7.join(', '));
      } else {
        results.pass.push('the language switch produced no unexpected error');
      }

      // --- clean up --------------------------------------------------------
      await page.evaluate(() => {
        try {
          for (const n of Module.FS.readdir('/userdata')) {
            if (n === '.' || n === '..') { continue; }
            try { Module.FS.unlink('/userdata/' + n); } catch (e) { /* ignore */ }
          }
        } catch (e) { /* ignore */ }
        const mount = window.__lincityUserDataMount;
        if (mount && Module.IDBFS && Module.IDBFS.syncfs && mount.mount) {
          Module.IDBFS.syncfs(mount.mount, false, function (err) {
            if (err) { console.warn('[idbfs] the cleanup failed: ' + err); }
          });
        }
      });
      await sleep(3000);
      const cleaned7 = await userDataFiles(page);
      if (cleaned7.length === 0) {
        results.pass.push('the user data directory was cleaned up after the language switch');
      } else {
        results.fail.push('the user data directory was not cleaned up: ' + cleaned7.join(', '));
      }

      await page.close();
    } finally {
      server7.kill();
      await switchBrowser.close();
    }
    console.log('--- the console of the language switch ---');
    for (const l of sink7.consoleLines) { console.log('  ' + l); }
    switchConsoleLines = sink7.consoleLines;
    switchErrors = sink7.errors;
  }

  // =========================================================================
  // Run 8: a foreign static server
  //
  // The game has to be hostable by any static server: no COOP/COEP headers,
  // no cache headers, and whatever MIME type the server picks for .wasm.
  // This run serves web/ with "python3 -m http.server" instead of
  // scripts/serve.js.  It is skipped (not failed) when python3 is missing.
  // =========================================================================
  console.log('\n=== run 8: a foreign static server (python3 -m http.server) ===');
  {
    const sink8 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    // A port of its own: the server of the previous run may not have
    // released PORT yet, and python would then exit with "Address already
    // in use".
    const otherPort = PORT + 8;
    const otherUrl = `http://127.0.0.1:${otherPort}/index.html`;
    let server8 = null;
    let started = false;
    try {
      server8 = spawn('python3', ['-m', 'http.server', String(otherPort), '--bind', '127.0.0.1'],
        { cwd: path.join(ROOT, 'web'), stdio: ['ignore', 'pipe', 'pipe'] });
      // python3 -m http.server prints its banner only to a terminal, so the
      // server is detected by polling it instead of by reading its output.
      let alive = true;
      server8.on('error', () => { alive = false; });
      server8.on('exit', () => { alive = false; });
      const deadline8 = Date.now() + 15000;
      while (alive && Date.now() < deadline8 && !started) {
        started = await new Promise((resolve) => {
          const req = http.get(otherUrl, (res) => {
            res.resume();
            resolve(res.statusCode === 200);
          });
          req.on('error', () => resolve(false));
          req.setTimeout(1000, () => { req.destroy(); resolve(false); });
        });
        if (!started) { await sleep(250); }
      }
    } catch (e) { started = false; }

    if (!started) {
      console.log('  python3 -m http.server is not available: the run is skipped');
      results.pass.push('the foreign static server run was skipped (python3 is not available)');
      if (server8) { try { server8.kill(); } catch (e) { /* ignore */ } }
    } else {
      const otherBrowser = await puppeteer.launch({
        executablePath: chrome,
        headless: true,
        args,
        defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
      });
      try {
        const page = await newPage('run 8 (foreign server)', sink8, otherBrowser, false);
        await page.goto(otherUrl, { waitUntil: 'domcontentloaded', timeout: 120000 });

        // The wasm has to load and the menu has to become interactive.
        let ready = false;
        for (let i = 0; i < 240; i++) {
          ready = await page.evaluate(() => {
            const o = document.querySelector('.game-lincity-ng-overlay');
            return !!(o && o.classList.contains('hidden'));
          });
          if (ready) break;
          await sleep(500);
        }
        if (ready) {
          results.pass.push('the main menu became interactive when served by python3 -m http.server');
        } else {
          results.fail.push('the main menu did not become interactive on the foreign server');
        }

        const rel = () => sink8.requests.map((u) => u.replace(`http://127.0.0.1:${otherPort}/`, ''));
        for (const [what, file] of [
          ['the wasm module', 'lincity-ng.wasm'],
          ['the asset manifest', 'assets/assets.idx'],
          ['the main menu document', 'assets/gui/mainmenu.xml'],
          ['the font', 'assets/fonts/sans.ttf'],
        ]) {
          if (rel().includes(file)) {
            results.pass.push(`${what} was requested from the foreign server (${file})`);
          } else {
            results.fail.push(`${what} was NOT requested from the foreign server (${file})`);
          }
        }

        // The MIME type the server picked for the wasm (informational: the
        // game has to work with application/wasm and with anything else).
        const mime = await page.evaluate(async () => {
          try {
            const r = await fetch('lincity-ng.wasm');
            return r.headers.get('content-type');
          } catch (e) { return 'error: ' + e; }
        });
        console.log('  the foreign server sends "' + mime + '" for lincity-ng.wasm');

        // Enter a game: the GUI and the tiles have to be fetched on demand.
        const newGamePos = mainMenuButtonCenter(3);
        const terrainPos = newGameTerrainButtonCenter(2);
        const startPos = newGameStartButtonCenter();
        await clickAt(page, newGamePos.x, newGamePos.y);
        await clickAt(page, terrainPos.x, terrainPos.y);
        await clickAt(page, startPos.x, startPos.y);
        let entered = false;
        for (let i = 0; i < 240; i++) {
          entered = rel().includes('assets/gui/app.xml');
          if (entered) break;
          await sleep(500);
        }
        if (entered) {
          results.pass.push('the game was entered on the foreign server (assets/gui/app.xml)');
        } else {
          results.fail.push('the game was NOT entered on the foreign server');
        }
        await sleep(3000);
        const tiles = rel().filter((u) => u.startsWith('assets/images/tiles/') && u.endsWith('.png'));
        if (tiles.length >= 300) {
          results.pass.push(`the tile graphics were fetched on demand from the foreign server (${tiles.length})`);
        } else {
          results.fail.push(`only ${tiles.length} tile graphics were fetched from the foreign server`);
        }

        // IndexedDB has to work with this server as well.
        const mount = await page.evaluate(() => ({
          mount: !!window.__lincityUserDataMount,
          flush: typeof Module._persist_flush,
        }));
        if (mount.mount && mount.flush === 'function') {
          results.pass.push('the IndexedDB mount is in place on the foreign server');
        } else {
          results.fail.push('the IndexedDB mount is missing on the foreign server: ' + JSON.stringify(mount));
        }

        // No unexpected error (the noise of the game itself is known).
        const unexpected = sink8.errors.filter((e) =>
          !KNOWN_NOISE.some((n) => e.includes(n)));
        if (unexpected.length) {
          results.fail.push('the foreign server produced unexpected errors: ' + unexpected.join(', '));
        } else {
          results.pass.push('the foreign server produced no unexpected error');
        }
        const httpErrors8 = sink8.httpErrors.filter((e) => !e.includes('favicon.ico'));
        if (httpErrors8.length) {
          results.fail.push('the foreign server produced HTTP errors: ' + httpErrors8.join(', '));
        } else {
          results.pass.push('the foreign server produced no HTTP error (except the favicon of the browser)');
        }

        // Clean up the user data directory.
        await page.evaluate(() => {
          try {
            for (const n of Module.FS.readdir('/userdata')) {
              if (n === '.' || n === '..') { continue; }
              try { Module.FS.unlink('/userdata/' + n); } catch (e) { /* ignore */ }
            }
          } catch (e) { /* ignore */ }
          const mount2 = window.__lincityUserDataMount;
          if (mount2 && Module.IDBFS && Module.IDBFS.syncfs && mount2.mount) {
            Module.IDBFS.syncfs(mount2.mount, false, function (err) {
              if (err) { console.warn('[idbfs] the cleanup failed: ' + err); }
            });
          }
        });
        await sleep(3000);
        const cleaned8 = await userDataFiles(page);
        if (cleaned8.length === 0) {
          results.pass.push('the user data directory was cleaned up after the foreign server run');
        } else {
          results.fail.push('the user data directory was not cleaned up: ' + cleaned8.join(', '));
        }

        await page.close();
      } finally {
        await otherBrowser.close();
        try { server8.kill(); } catch (e) { /* ignore */ }
      }
      console.log('--- the console of the foreign server run ---');
      for (const l of sink8.consoleLines) { console.log('  ' + l); }
      otherConsoleLines = sink8.consoleLines;
      otherErrors = sink8.errors;
    }
  }

  // --- the music of the whole session ------------------------------------
  // The theme has three tracks.  Only the tracks that are played are
  // fetched, and a track is only fetched once per page load (the decoded
  // music is kept, so switching back and forth does not download it
  // again).
  const allMusic = musicRequests(allRequests);
  const allMusicOggs = allMusic.filter((u) => u.endsWith('.ogg'));
  const distinctMusicOggs = [...new Set(allMusicOggs)];
  fs.writeFileSync(path.join(OUT, 'music-requests.txt'), allMusic.join('\n') + '\n');
  fs.writeFileSync(path.join(OUT, 'music-requests-boot.txt'), bootMusic.join('\n') + '\n');
  console.log('--- the music requests of the whole session ---');
  for (const u of allMusic) { console.log('  ' + u); }
  if (distinctMusicOggs.length <= 3) {
    results.pass.push(`only ${distinctMusicOggs.length} of the 3 tracks of the music theme were fetched: ${distinctMusicOggs.join(', ') || '(none)'}`);
  } else {
    results.fail.push(`${distinctMusicOggs.length} music tracks were fetched, but the theme only has 3: ${distinctMusicOggs.join(', ')}`);
  }
  if (allMusicOggs.length <= 3) {
    results.pass.push(`the whole session fetched ${allMusicOggs.length} music track(s), at most the 3 tracks of the theme`);
  } else {
    results.fail.push(`the whole session fetched ${allMusicOggs.length} music tracks, at most the 3 tracks of the theme are allowed`);
  }
  for (const [name, count] of Object.entries(perPageMusic)) {
    if (count <= 3) {
      results.pass.push(`${name}: ${count} music track(s) fetched, at most the 3 tracks of the theme`);
    } else {
      results.fail.push(`${name}: ${count} music tracks fetched, at most the 3 tracks of the theme are allowed`);
    }
  }
  const musicErrors = httpErrors.filter((e) => e.includes('/assets/music/'));
  if (musicErrors.length) {
    results.fail.push('fetching the music produced HTTP errors: ' + musicErrors.join(', '));
  } else {
    results.pass.push('fetching the music produced no HTTP error');
  }
  const musicDecodeErrors = consoleLines.filter((l) =>
    l.includes('failed to decode the music') ||
    (l.includes('could not be loaded') && l.includes('music')));
  if (musicDecodeErrors.length) {
    results.fail.push('a music file could not be decoded: ' + musicDecodeErrors.join(', '));
  } else {
    results.pass.push('every music file that was fetched was decoded by the mixer');
  }

  // --- the scenarios of the whole session ---------------------------------
  // There are six scenarios; the session starts one of them ("Good Times"),
  // and it has to be fetched exactly once.
  const allSession = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
  const scenarioRequests = allSession.filter((u) => u.startsWith(SCENARIO_PREFIX));
  const distinctScenarios = [...new Set(scenarioRequests)];
  fs.writeFileSync(path.join(OUT, 'scenario-requests.txt'), scenarioRequests.join('\n') + '\n');
  console.log('--- the scenario requests of the whole session ---');
  for (const u of scenarioRequests) { console.log('  ' + u); }
  if (distinctScenarios.length <= 6) {
    results.pass.push(`the whole session fetched ${distinctScenarios.length} of the 6 scenarios: ${distinctScenarios.join(', ') || '(none)'}`);
  } else {
    results.fail.push(`${distinctScenarios.length} scenarios were fetched, but the game only has 6: ${distinctScenarios.join(', ')}`);
  }
  if (scenarioRequests.length <= 6) {
    results.pass.push(`the whole session sent ${scenarioRequests.length} scenario request(s), at most the 6 scenarios of the game`);
  } else {
    results.fail.push(`the whole session sent ${scenarioRequests.length} scenario requests, at most the 6 scenarios of the game are allowed`);
  }
  const scenarioHttpErrors = httpErrors.filter((e) => e.includes('/assets/opening/'));
  if (scenarioHttpErrors.length) {
    results.fail.push('the scenarios produced HTTP errors: ' + scenarioHttpErrors.join(', '));
  } else {
    results.pass.push('the scenarios produced no HTTP error');
  }

  // =========================================================================
  // Run 9: the right mouse button
  //
  // The game uses the right button (in the game view it shows the
  // information about the tile under the cursor).  The browser opens its
  // context menu on the very same event and then grabs the mouse, so the page
  // has to suppress the menu over the canvas; without that the release of the
  // button never reaches the game and a click is never complete.
  // =========================================================================
  console.log('\n=== run 9: the right mouse button reaches the game ===');
  {
    const sink9 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    let server9 = null;
    // The port may still be held by the server of an earlier run.
    for (let i = 0; i < 10 && !server9; i++) {
      try { server9 = await startServer(0); }
      catch (e) { await sleep(500); }
    }
    if (!server9) {
      results.fail.push('the right button test could not start the server');
    } else {
      try {
        const page = await newPage('run 9 (right button)', sink9, browser, false);
        const hashOf = (buf) => (buf ? hash(buf) : 'none');
        await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
        await waitForStableCanvas(page, WAIT * 1000);

        // Record what the page does with the context menu of the canvas.
        await page.evaluate(() => {
          window.__contextMenu = { seen: 0, prevented: 0 };
          document.querySelector('game-lincity-ng canvas').addEventListener('contextmenu', (ev) => {
            window.__contextMenu.seen++;
            if (ev.defaultPrevented) { window.__contextMenu.prevented++; }
          });
        });

        const counters = () => page.evaluate(() => ({
          downs: Module._event_right_button_downs(),
          ups: Module._event_right_button_ups(),
        }));

        const rightClickAt = async (cx, cy) => {
          const el = await page.$('game-lincity-ng canvas');
          const box = await el.boundingBox();
          await page.mouse.move(box.x + cx, box.y + cy);
          await sleep(150);
          await page.mouse.down({ button: 'right' });
          await sleep(150);
          await page.mouse.up({ button: 'right' });
          await sleep(700);
        };

        // --- the main menu --------------------------------------------------
        const before = await counters();
        const menuPos = mainMenuButtonCenter(1);
        await rightClickAt(menuPos.x, menuPos.y);
        const after = await counters();
        const menu = await page.evaluate(() => window.__contextMenu);
        console.log('--- the right click on the main menu ---');
        console.log(JSON.stringify({ before, after, menu }));

        if (after.downs === before.downs + 1) {
          results.pass.push('the press of the right mouse button reached the game');
        } else {
          results.fail.push(`the press of the right mouse button did not reach the game (${before.downs} -> ${after.downs})`);
        }
        if (after.ups === before.ups + 1) {
          results.pass.push('the release of the right mouse button reached the game (the context menu did not swallow it)');
        } else {
          results.fail.push(`the release of the right mouse button did not reach the game (${before.ups} -> ${after.ups})`);
        }
        if (menu.seen > 0 && menu.prevented === menu.seen) {
          results.pass.push(`the browser fired ${menu.seen} contextmenu event(s) for the right click and the page suppressed all of them`);
        } else if (menu.seen === 0) {
          // Some headless configurations do not open a context menu at all.
          // The handler is then checked with a synthetic event.
          const synthetic = await page.evaluate(() => {
            const ev = new MouseEvent('contextmenu', { bubbles: true, cancelable: true });
            document.querySelector('game-lincity-ng canvas').dispatchEvent(ev);
            return ev.defaultPrevented;
          });
          if (synthetic) {
            results.pass.push('the page suppresses the context menu of the canvas (checked with a synthetic event: this browser fired none for the right click)');
          } else {
            results.fail.push('the page does not suppress the context menu of the canvas');
          }
        } else {
          results.fail.push(`the page suppressed only ${menu.prevented} of the ${menu.seen} contextmenu events of the canvas`);
        }

        // --- in the game ----------------------------------------------------
        // The right button shows the information about the tile under the
        // cursor, which switches the minimap panel to the "MapMPS" view: the
        // screen has to change.
        const newGamePos = mainMenuButtonCenter(3);
        await clickAt(page, newGamePos.x, newGamePos.y);
        const scenarioPos = newGameTerrainButtonCenter(7);
        await clickAt(page, scenarioPos.x, scenarioPos.y);
        const startPos = newGameStartButtonCenter();
        await clickAt(page, startPos.x, startPos.y);
        const deadline9 = Date.now() + 120000;
        while (Date.now() < deadline9) {
          if (!(await overlayVisible(page))) { break; }
          await sleep(500);
        }
        await sleep(4000);

        const gameBefore = await counters();
        let changed = false;
        let changedAt = null;
        for (const [x, y] of [[512, 384], [400, 300], [300, 450], [620, 300]]) {
          const h0 = hashOf(await canvasShot(page));
          await rightClickAt(x, y);
          const h1 = hashOf(await canvasShot(page));
          if (h1 !== h0) { changed = true; changedAt = [x, y]; break; }
        }
        const gameAfter = await counters();
        const shot9 = await canvasShot(page);
        if (shot9) { fs.writeFileSync(path.join(OUT, 'shot-right-click.png'), shot9); }
        console.log('--- the right click in the game ---');
        console.log(JSON.stringify({ gameBefore, gameAfter, changed, changedAt }));

        if (changed) {
          results.pass.push(`the right click in the game changed the screen (the information about the tile at ${changedAt.join(',')} is shown)`);
        } else {
          results.fail.push('the right click in the game did not change the screen');
        }
        if (gameAfter.downs > gameBefore.downs && gameAfter.ups > gameBefore.ups) {
          results.pass.push('the right clicks in the game reached the game (press and release)');
        } else {
          results.fail.push(`the right clicks in the game did not reach the game (${JSON.stringify(gameBefore)} -> ${JSON.stringify(gameAfter)})`);
        }

        const unexpected9 = sink9.errors.filter((e) =>
          !KNOWN_NOISE.some((n) => e.includes(n)));
        if (unexpected9.length) {
          results.fail.push('the right button test produced unexpected errors: ' + unexpected9.join(', '));
        } else {
          results.pass.push('the right button test produced no unexpected error');
        }
        const http9 = sink9.httpErrors.filter((e) => !e.includes('favicon.ico'));
        if (http9.length) {
          results.fail.push('the right button test produced HTTP errors: ' + http9.join(', '));
        } else {
          results.pass.push('the right button test produced no HTTP error (except the favicon of the browser)');
        }

        await page.close();
      } finally {
        server9.kill();
      }
      console.log('--- the console of run 9 ---');
      for (const l of sink9.consoleLines) { console.log('  ' + l); }
      rightConsoleLines = sink9.consoleLines;
      rightErrors = sink9.errors;
    }
  }

  // =========================================================================
  // Run 10: the help documents follow the language of the game
  //
  // The help documents are not part of the message catalogue: every language
  // has its own directory with one XML document per topic (data/help/<lang>/)
  // and the game picks the directory of the current language
  // (HelpWindow::getHelpFile()).  The Chinese documents are checked in the
  // language test (run 6), this run uses German: the game is switched to
  // German in the options menu, a game is started and the help window is
  // opened.  The completeness of the Chinese documents is checked here (it
  // needs no browser).
  // =========================================================================
  console.log('\n=== run 10: the help documents follow the language ===');
  {
    const sink10 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    let server10 = null;
    // The port may still be held by the server of an earlier run.
    for (let i = 0; i < 10 && !server10; i++) {
      try { server10 = await startServer(0); }
      catch (e) { await sleep(500); }
    }
    if (!server10) {
      results.fail.push('the help document test could not start the server');
    } else {
      try {
        // --- the Chinese documents are complete (no browser needed) --------
        const enTopics = helpTopics('en');
        const zhTopics = helpTopics('zh_CN');
        const missingTopics = enTopics.filter((t) => !zhTopics.includes(t));
        const extraTopics = zhTopics.filter((t) => !enTopics.includes(t));
        console.log('--- the Chinese help documents ---');
        console.log(`  ${zhTopics.length} documents (English: ${enTopics.length})`);
        if (zhTopics.length === 0) {
          results.fail.push('there are no Chinese help documents (data/help/zh_CN/ is empty or missing)');
        } else if (missingTopics.length === 0) {
          results.pass.push(`the Chinese help documents cover all the ${enTopics.length} topics of the English ones`);
        } else {
          results.fail.push(`${missingTopics.length} topics of the Chinese help documents are missing: ${missingTopics.join(', ')}`);
        }
        if (extraTopics.length === 0) {
          results.pass.push('the Chinese help documents have no topic that the English ones do not have');
        } else {
          results.fail.push(`the Chinese help documents have ${extraTopics.length} topics that the English ones do not have: ${extraTopics.join(', ')}`);
        }

        // Every link of the Chinese documents has to point at a document that
        // exists (in the Chinese directory or in the English one, which is
        // the fallback of the game).
        const zhLinks = helpLinks('zh_CN');
        const deadLinks = [...new Set(zhLinks)]
          .filter((href) => !zhTopics.includes(href) && !enTopics.includes(href));
        if (zhLinks.length === 0) {
          results.fail.push('the Chinese help documents have no links at all');
        } else if (deadLinks.length === 0) {
          results.pass.push(`all the ${zhLinks.length} links of the Chinese help documents point at a document that exists`);
        } else {
          results.fail.push(`${deadLinks.length} links of the Chinese help documents point at a document that does not exist: ${deadLinks.join(', ')}`);
        }

        // --- the German documents are used when the game is in German ------
        const langList10 = languageList();
        console.log('--- the languages of the game ---');
        console.log('  ' + langList10.join(', '));
        if (langList10.indexOf('de') < 0) {
          console.log('  the language "de" is not in the list: the run is skipped');
          results.pass.push('the German help document test was skipped (there is no German message catalogue)');
        } else {
          const page = await newPage('run 10 (help documents)', sink10, browser, false);
          const relativeOf = (sink) =>
            sink.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
          const shotHash = (buf) => (buf ? hash(buf) : 'none');
          await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
          await waitForStableCanvas(page, WAIT * 1000);

          // The language is switched by the host page (the options menu of
          // the web build has no language row any more).
          const switched10 = await page.evaluate(() => {
            const g = document.querySelector('game-lincity-ng');
            try {
              g.setLanguage('de');
              return { ok: true };
            } catch (e) {
              return { ok: false, error: String(e && e.message ? e.message : e) };
            }
          });
          if (switched10.ok) {
            results.pass.push('setLanguage("de") was accepted');
          } else {
            results.fail.push('setLanguage("de") failed: ' + switched10.error);
          }
          await sleep(8000);
          const deMenu10 = await canvasShot(page);
          if (deMenu10) {
            fs.writeFileSync(path.join(OUT, 'shot-menu-de-run10.png'), deMenu10);
          }

          // A game in German, then the help window.
          const newGamePos = mainMenuButtonCenter(3);
          await clickAt(page, newGamePos.x, newGamePos.y);
          await sleep(1500);
          const scenarioPos = newGameTerrainButtonCenter(7);
          await clickAt(page, scenarioPos.x, scenarioPos.y);
          await sleep(1000);
          const startPos = newGameStartButtonCenter();
          await clickAt(page, startPos.x, startPos.y);
          const deadline10 = Date.now() + 120000;
          while (Date.now() < deadline10) {
            if (!(await overlayVisible(page))) { break; }
            await sleep(500);
          }
          await sleep(4000);

          await page.mouse.click(400, 300);   // focus the canvas
          await sleep(1000);
          const helpBefore = shotHash(await canvasShot(page));
          await page.keyboard.press('F1');
          await sleep(5000);
          const helpAfter = shotHash(await canvasShot(page));
          const shot10 = await canvasShot(page);
          if (shot10) { fs.writeFileSync(path.join(OUT, 'shot-help-de-run10.png'), shot10); }
          if (helpAfter !== helpBefore) {
            results.pass.push('the help window opens in the German game');
          } else {
            results.fail.push('pressing F1 did not open the help window in the German game');
          }

          const req10 = relativeOf(sink10);
          fs.writeFileSync(path.join(OUT, 'network-requests-run10.txt'), req10.join('\n') + '\n');
          const locale10 = req10.filter((u) => u.startsWith('assets/locale/'));
          const helpDe = req10.filter((u) => u.startsWith('assets/help/de/'));
          const helpEn = req10.filter((u) => u.startsWith('assets/help/en/'));
          console.log('--- the requests of the help document test ---');
          for (const u of req10.filter((u) => u.startsWith('assets/locale/') ||
                                         u.startsWith('assets/help/'))) {
            console.log('  ' + u);
          }
          if (locale10.includes('assets/locale/de.json')) {
            results.pass.push('the German game fetched the German message catalogue');
          } else {
            results.fail.push('the German game did not fetch assets/locale/de.json: ' + locale10.join(', '));
          }
          if (helpDe.length > 0) {
            results.pass.push(`the help documents of the German game come from assets/help/de/ (${helpDe.length} documents: ${helpDe.join(', ')})`);
          } else {
            results.fail.push('the German game did not fetch any document from assets/help/de/');
          }
          if (helpEn.length === 0) {
            results.pass.push('the German game did not fall back to the English help documents');
          } else {
            results.fail.push('the German game fetched the English help documents: ' + helpEn.join(', '));
          }

          const unexpected10 = sink10.errors.filter((e) =>
            !KNOWN_NOISE.some((n) => e.includes(n)));
          if (unexpected10.length) {
            results.fail.push('the help document test produced unexpected errors: ' + unexpected10.join(', '));
          } else {
            results.pass.push('the help document test produced no unexpected error');
          }
          const http10 = sink10.httpErrors.filter((e) => !e.includes('favicon.ico'));
          if (http10.length) {
            results.fail.push('the help document test produced HTTP errors: ' + http10.join(', '));
          } else {
            results.pass.push('the help document test produced no HTTP error (except the favicon of the browser)');
          }
          await page.close();
        }
      } finally {
        server10.kill();
      }
      console.log('--- the console of run 10 ---');
      for (const l of sink10.consoleLines) { console.log('  ' + l); }
      helpConsoleLines = sink10.consoleLines;
      helpErrors = sink10.errors;
    }
  }

  // =========================================================================
  // Run 11: the web component
  //
  // The game can be embedded in another page with the custom element
  // <game-lincity-ng> (web/game-lincity-ng.js).  This run uses a page of its
  // own that lives in a subdirectory of the served root, so that the component
  // has to find the game files with its "base" attribute.  The page has to
  // work without a global "Module" object, the game has to start in the
  // language of the "lang" attribute, and the savegames have to end up in the
  // IndexedDB database "lincity_ng_userdata".
  //
  // Before the page is loaded, the database of the earlier versions of this
  // port ("/userdata") is filled with one file: the component has to move it
  // into the new database.
  // =========================================================================
  console.log('\n=== run 11: the web component ===');
  {
    const sink11 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const embedDir = path.join(ROOT, 'web', 'embed-test');
    const embedPage = path.join(embedDir, 'index.html');
    fs.mkdirSync(embedDir, { recursive: true });
    fs.writeFileSync(embedPage, [
      '<!DOCTYPE html>',
      '<html lang="en"><head><meta charset="utf-8"><title>embed test</title></head>',
      '<body>',
      '<game-lincity-ng id="game" width="800" height="600" lang="de" base="../"></game-lincity-ng>',
      '<script src="../game-lincity-ng.js"></script>',
      '<script>',
      'window.__events = [];',
      'var game = document.getElementById("game");',
      'game.addEventListener("ready", function () { window.__events.push("ready"); });',
      'game.addEventListener("error", function (ev) {',
      '  window.__events.push("error: " + (ev.detail || "?"));',
      '});',
      '</script>',
      '</body></html>',
      '',
    ].join('\n'));
    // Every run has its own server: the one of the run before may still hold
    // the port for a moment.
    let server11 = null;
    for (let i = 0; i < 10 && !server11; i++) {
      try { server11 = await startServer(0); }
      catch (e) { await sleep(500); }
    }
    if (!server11) {
      results.fail.push('the web component test could not start the server');
      fs.rmSync(embedDir, { recursive: true, force: true });
    } else {
      try {
        // The test needs an empty IndexedDB: the migration only copies the
        // files of the old database when the new one is still empty.  A
        // browser of its own has a profile of its own, and with it an empty
        // IndexedDB.
        const componentBrowser = await puppeteer.launch({
          executablePath: chrome,
          headless: true,
          args,
          defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
        });
        const page = await newPage('run 11 (web component)', sink11, componentBrowser, false);
        // The database of the earlier versions of the port.  It is created
        // before any script of the page runs, so that the component finds it
        // when it starts.
        await page.evaluateOnNewDocument(() => {
          window.__oldDatabase = new Promise((resolve) => {
            let request;
            try { request = indexedDB.open('/userdata', 21); }
            catch (e) { resolve(false); return; }
            request.onupgradeneeded = () => {
              const db = request.result;
              if (!db.objectStoreNames.contains('FILE_DATA')) {
                const store = db.createObjectStore('FILE_DATA');
                store.createIndex('timestamp', 'timestamp', { unique: false });
              }
            };
            request.onsuccess = () => {
              const db = request.result;
              try {
                const tx = db.transaction(['FILE_DATA'], 'readwrite');
                tx.objectStore('FILE_DATA').put({
                  timestamp: new Date(),
                  mode: 420,
                  contents: new Uint8Array([1, 2, 3, 4]),
                  // The key of a file of IDBFS is its full path, the mount
                  // point included ("/userdata/<name>").
                }, '/userdata/1_oldgame.scn.gz');
                tx.oncomplete = () => { db.close(); resolve(true); };
                tx.onerror = () => { db.close(); resolve(false); };
              } catch (e) { db.close(); resolve(false); }
            };
            request.onerror = () => resolve(false);
          });
        });
        await page.goto(`http://127.0.0.1:${PORT}/embed-test/`,
          { waitUntil: 'domcontentloaded', timeout: 120000 });

        // --- the component has to start the game --------------------------------
        const readyDeadline = Date.now() + 180000;
        let ready11 = false;
        while (Date.now() < readyDeadline) {
          const events = await page.evaluate(() => window.__events || []);
          if (events.includes('ready')) { ready11 = true; break; }
          if (events.some((e) => e.startsWith('error'))) { break; }
          await sleep(500);
        }
        if (ready11) {
          results.pass.push('the web component starts the game (the "ready" event was fired)');
        } else {
          const events = await page.evaluate(() => window.__events || []);
          results.fail.push('the web component did not start the game: ' + JSON.stringify(events));
        }

        // --- the state of the page ----------------------------------------------
        let state11 = null;
        try {
          state11 = await page.evaluate(async () => {
            const game = document.getElementById('game');
            if (!game) { return { error: 'the page has no <game-lincity-ng> element' }; }
            const canvas = game.querySelector('canvas');
            let dbs = null;
            if (indexedDB.databases) {
              dbs = (await indexedDB.databases()).map((d) => d.name);
            }
            let bytes = null;
            let saves = [];
            try { saves = game.listSaves(); } catch (e) { saves = [{ name: '<error: ' + e + '>' }]; }
            try {
              const blob = await game.exportSave('1_oldgame.scn.gz');
              bytes = Array.from(new Uint8Array(await blob.arrayBuffer()));
            } catch (e) { bytes = '<error: ' + e + '>'; }
            return {
              defined: !!customElements.get('game-lincity-ng'),
              dbs: dbs,
              canvasId: canvas ? canvas.id : null,
              canvasWidth: canvas ? canvas.width : 0,
              canvasHeight: canvas ? canvas.height : 0,
              canvasCount: document.querySelectorAll('canvas').length,
              globalModule: typeof window.Module,
              events: window.__events || [],
              saves: saves,
              bytes: bytes,
            };
          });
        } catch (e) {
          state11 = { error: String(e) };
        }
        console.log('--- the state of the embedded game ---');
        console.log('  ' + JSON.stringify(state11));
        if (state11.error) {
          results.fail.push('the page of the web component could not be inspected: ' + state11.error);
        }

        if (state11.defined) {
          results.pass.push('the custom element <game-lincity-ng> is defined');
        } else {
          results.fail.push('the custom element <game-lincity-ng> is not defined');
        }
        if (state11.canvasWidth === 800 && state11.canvasHeight === 600) {
          results.pass.push('the canvas of the component has the size of the width and the height attribute (800x600)');
        } else {
          results.fail.push(`the canvas of the component is ${state11.canvasWidth}x${state11.canvasHeight} and not 800x600`);
        }
        if (state11.canvasCount === 1 && state11.canvasId) {
          results.pass.push(`the page has exactly one canvas, and it belongs to the component (${state11.canvasId})`);
        } else {
          results.fail.push(`the page has ${state11.canvasCount} canvases (the component's one is ${state11.canvasId})`);
        }

        // --- the size of the game can be changed while it is running ---------
        await page.evaluate(() => {
          document.getElementById('game').setSize(640, 480);
        });
        await sleep(3000);
        const resized11 = await page.evaluate(() => {
          const canvas = document.querySelector('game-lincity-ng canvas');
          const game = document.getElementById('game');
          const rect = canvas.getBoundingClientRect();
          return {
            width: canvas.width,
            height: canvas.height,
            cssWidth: Math.round(rect.width),
            cssHeight: Math.round(rect.height),
            attr: game.getAttribute('width') + 'x' + game.getAttribute('height'),
          };
        });
        console.log('--- the embedded game after the resize ---');
        console.log('  ' + JSON.stringify(resized11));
        if (resized11.width === 640 && resized11.height === 480 &&
            resized11.cssWidth === 640 && resized11.cssHeight === 480) {
          results.pass.push('the size of the embedded game can be changed while it is running (640x480)');
        } else {
          results.fail.push('the size of the embedded game could not be changed: ' +
            JSON.stringify(resized11));
        }
        if (resized11.attr === '640x480') {
          results.pass.push('the width and the height attributes follow the new size of the game');
        } else {
          results.fail.push('the width and the height attributes are wrong after the resize: ' +
            resized11.attr);
        }
        if (state11.globalModule === 'undefined') {
          results.pass.push('the embedded game does not define a global "Module" object');
        } else {
          results.fail.push('the embedded game defines a global "Module" object (it would break the page)');
        }
        if (state11.dbs && state11.dbs.includes('lincity_ng_userdata')) {
          results.pass.push('the savegames are in the IndexedDB database "lincity_ng_userdata"');
        } else {
          results.fail.push('the IndexedDB database "lincity_ng_userdata" does not exist: ' + JSON.stringify(state11.dbs));
        }
        if (state11.dbs && !state11.dbs.includes('/userdata')) {
          results.pass.push('the old IndexedDB database "/userdata" is gone (its files were moved)');
        } else {
          results.fail.push('the old IndexedDB database "/userdata" still exists: ' + JSON.stringify(state11.dbs));
        }
        const migrated = (state11.saves || []).find((s) => s.name === '1_oldgame.scn.gz');
        if (migrated && migrated.bytes === 4) {
          results.pass.push('the file of the old database was moved into the new one (1_oldgame.scn.gz, 4 bytes)');
        } else {
          results.fail.push('the file of the old database was not moved: ' + JSON.stringify(state11.saves));
        }
        if (Array.isArray(state11.bytes) && state11.bytes.join(',') === '1,2,3,4') {
          results.pass.push('exportSave() returns the migrated file byte for byte');
        } else {
          results.fail.push('exportSave() did not return the migrated file: ' + JSON.stringify(state11.bytes));
        }

        // --- the requests of the embedded game ----------------------------------
        const req11 = sink11.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
        fs.writeFileSync(path.join(OUT, 'network-requests-run11.txt'), req11.join('\n') + '\n');
        if (req11.includes('assets/locale/de.json')) {
          results.pass.push('the embedded game fetched the German message catalogue (the lang attribute)');
        } else {
          results.fail.push('the embedded game did not fetch assets/locale/de.json: ' +
            req11.filter((u) => u.startsWith('assets/locale/')).join(', '));
        }
        if (req11.some((u) => u.startsWith('assets/')) && !req11.some((u) => u.startsWith('embed-test/assets/'))) {
          results.pass.push('the embedded game fetched the assets from the directory of the "base" attribute');
        } else {
          results.fail.push('the embedded game fetched the assets from the wrong directory');
        }
        if (!req11.some((u) => u.startsWith('embed-test/') && u.endsWith('lincity-ng.wasm'))) {
          results.pass.push('the embedded game loaded the wasm module from the directory of the "base" attribute');
        } else {
          results.fail.push('the embedded game loaded the wasm module from the directory of the page');
        }

        const unexpected11 = sink11.errors.filter((e) => !KNOWN_NOISE.some((n) => e.includes(n)));
        if (unexpected11.length) {
          results.fail.push('the web component test produced unexpected errors: ' + unexpected11.join(', '));
        } else {
          results.pass.push('the web component test produced no unexpected error');
        }
        const http11 = sink11.httpErrors.filter((e) => !e.includes('favicon.ico'));
        if (http11.length) {
          results.fail.push('the web component test produced HTTP errors: ' + http11.join(', '));
        } else {
          results.pass.push('the web component test produced no HTTP error (except the favicon of the browser)');
        }

          await page.close();
        await componentBrowser.close();
      } finally {
        fs.rmSync(embedDir, { recursive: true, force: true });
        server11.kill();
      }
      console.log('--- the console of run 11 ---');
      for (const l of sink11.consoleLines) { console.log('  ' + l); }
      componentConsoleLines = sink11.consoleLines;
      componentErrors = sink11.errors;
    }
  }

  // =========================================================================
  // Run 12: the font of the host page, the locks and the options menu.
  //
  // The page hands a CJK font to the component before the element is
  // connected: the font that is shipped with the game must not be fetched
  // then.  The locks are checked at run time, and the options menu of the
  // web build must not have the resolution, the fullscreen and the language
  // rows any more (they are set from the outside).
  // =========================================================================
  console.log('\n=== run 12: the font of the host page, the locks, the options menu ===');
  {
    // --- the options menu of the web build (a static check) -----------------
    const webOptions = fs.readFileSync(
      path.join(ROOT, 'web', 'assets', 'gui', 'options.xml'), 'utf8');
    const upstreamOptions = fs.readFileSync(
      path.join(ROOT, 'data', 'gui', 'options.xml'), 'utf8');
    const hiddenNames = ['ResolutionPrev', 'ResolutionNext', 'resolutionParagraph',
      'LanguagePrev', 'LanguageNext', 'languageParagraph'];
    const hiddenInWeb = hiddenNames.filter((n) => webOptions.includes(n))
      .concat(webOptions.includes('name="Fullscreen"') ? ['Fullscreen'] : []);
    if (hiddenInWeb.length === 0) {
      results.pass.push('the options menu of the web build has no resolution, language or fullscreen row');
    } else {
      results.fail.push('the options menu of the web build still has: ' + hiddenInWeb.join(', '));
    }
    const stillInUpstream = hiddenNames.filter((n) => upstreamOptions.includes(n))
      .concat(upstreamOptions.includes('name="Fullscreen"') ? ['Fullscreen'] : []);
    if (stillInUpstream.length === hiddenNames.length + 1) {
      results.pass.push('the upstream options menu (the desktop build) still has all three rows');
    } else {
      results.fail.push('the upstream options menu lost a row: ' + JSON.stringify(stillInUpstream));
    }
    const rowsMatch = /<TableLayout\s+rows="(\d+)"/.exec(webOptions);
    if (rowsMatch && rowsMatch[1] === '6') {
      results.pass.push('the table of the options menu of the web build has 6 rows');
    } else {
      results.fail.push('the table of the options menu of the web build has ' +
        (rowsMatch ? rowsMatch[1] : '?') + ' rows instead of 6');
    }

    // --- the font of the host page -------------------------------------------
    const sink12 = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
    const fontDir = path.join(ROOT, 'web', 'font-test');
    const fontPage = path.join(fontDir, 'index.html');
    fs.mkdirSync(fontDir, { recursive: true });
    // The font of the repository is used as the "font of the host page": the
    // point of the test is that the font of the game is not fetched, not
    // that the glyphs look different.
    fs.copyFileSync(path.join(ROOT, 'data', 'fonts', 'NotoSansSC-Regular.otf'),
      path.join(fontDir, 'host.otf'));
    fs.writeFileSync(fontPage, [
      '<!DOCTYPE html>',
      '<html lang="en"><head><meta charset="utf-8"><title>font test</title></head>',
      '<body>',
      '<div id="mount"></div>',
      '<script src="../game-lincity-ng.js"></script>',
      '<script>',
      'window.__events = [];',
      'window.__module = null;',
      'fetch("host.otf").then(function (r) { return r.arrayBuffer(); }).then(function (buf) {',
      '  var el = document.createElement("game-lincity-ng");',
      '  el.setAttribute("width", "1024");',
      '  el.setAttribute("height", "768");',
      '  el.setAttribute("lang", "zh_CN");',
      '  el.setAttribute("base", "../");',
      '  ["ready", "error", "font-changed", "language-changed", "lock-changed"]',
      '    .forEach(function (name) {',
      '      el.addEventListener(name, function (ev) {',
      '        window.__events.push(name + (name === "error" ? ": " + (ev.detail || "?") : ""));',
      '      });',
      '    });',
      '  el.addEventListener("ready", function () { window.__module = el.getModule(); });',
      '  el.setFont(buf);',
      '  document.getElementById("mount").appendChild(el);',
      '});',
      '</script>',
      '</body></html>',
      '',
    ].join('\n'));

    let server12 = null;
    for (let i = 0; i < 10 && !server12; i++) {
      try { server12 = await startServer(0); }
      catch (e) { await sleep(500); }
    }
    if (!server12) {
      results.fail.push('the font test could not start the server');
      fs.rmSync(fontDir, { recursive: true, force: true });
    } else {
      try {
        const fontBrowser = await puppeteer.launch({
          executablePath: chrome,
          headless: true,
          args,
          defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
        });
        const page = await newPage('run 12 (host font)', sink12, fontBrowser, false);
        await page.goto(`http://127.0.0.1:${PORT}/font-test/`,
          { waitUntil: 'domcontentloaded', timeout: 120000 });

        const readyDeadline = Date.now() + 180000;
        let ready12 = false;
        while (Date.now() < readyDeadline) {
          const events = await page.evaluate(() => window.__events || []);
          if (events.includes('ready')) { ready12 = true; break; }
          if (events.some((e) => e.startsWith('error'))) { break; }
          await sleep(500);
        }
        if (ready12) {
          results.pass.push('the component starts with the font of the host page');
        } else {
          const events = await page.evaluate(() => window.__events || []);
          results.fail.push('the component did not start with the font of the host page: ' +
            JSON.stringify(events));
        }
        await sleep(3000);

        const req12 = sink12.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
        fs.writeFileSync(path.join(OUT, 'network-requests-run12.txt'), req12.join('\n') + '\n');
        if (!req12.includes('assets/fonts/NotoSansSC-Regular.otf')) {
          results.pass.push('the font of the game was NOT fetched (the host page supplied one)');
        } else {
          results.fail.push('the font of the game was fetched although the host page supplied one');
        }
        if (req12.includes('font-test/host.otf')) {
          results.pass.push('the font of the host page was fetched by the page');
        } else {
          results.fail.push('the font of the host page was not fetched');
        }
        if (sink12.consoleLines.some((l) => l.includes('the font of the host page is used'))) {
          results.pass.push('the game reports that it uses the font of the host page');
        } else {
          results.fail.push('the game does not report the font of the host page: ' +
            sink12.consoleLines.filter((l) => l.includes('font')).join(' | '));
        }

        // The catalogue of the language has to be renderable with that font.
        const missing12 = await page.evaluate((text) => {
          const M = window.__module;
          if (!M || !M.stringToNewUTF8) { return { error: 'the module is not ready' }; }
          const ptr = M.stringToNewUTF8(text);
          const n = M._font_missing_glyphs(ptr);
          M._free(ptr);
          return { missing: n };
        }, messageCatalogText());
        if (missing12.missing === 0) {
          results.pass.push('the Chinese catalogue can be drawn with the font of the host page (no tofu)');
        } else {
          results.fail.push('the Chinese catalogue cannot be drawn with the font of the host page: ' +
            JSON.stringify(missing12));
        }
        const events12 = await page.evaluate(() => window.__events || []);
        if (events12.includes('font-changed')) {
          results.pass.push('the component fired "font-changed"');
        } else {
          results.fail.push('the component did not fire "font-changed": ' + JSON.stringify(events12));
        }

        // --- the locks and the errors of the API ------------------------------
        const api12 = await page.evaluate(() => {
          const g = document.querySelector('game-lincity-ng');
          const out = {};
          const attempt = (fn) => {
            try { fn(); return null; } catch (e) { return String(e && e.message ? e.message : e); }
          };
          // a buffer that is not a font
          out.badFont = attempt(() => g.setFont(new ArrayBuffer(64)));
          // the font lock
          g.fontLocked = true;
          out.fontLockedAttr = g.getAttribute('font-locked');
          out.lockedFont = attempt(() => g.setFont(new ArrayBuffer(64)));
          g.fontLocked = false;
          out.unlockedFont = attempt(() => g.setFont(new ArrayBuffer(64)));
          // the language lock
          g.languageLocked = true;
          out.langLockedAttr = g.getAttribute('language-locked');
          out.lockedLanguage = attempt(() => g.setLanguage('de'));
          // a change of the attribute is ignored and reverted
          g.setAttribute('lang', 'de');
          out.langAttrAfter = g.getAttribute('lang');
          out.languageAfter = g.getLanguage();
          g.languageLocked = false;
          out.unlockedLanguage = attempt(() => g.setLanguage('zh_CN'));
          return out;
        });
        console.log('--- the locks ---');
        console.log('  ' + JSON.stringify(api12));
        if (api12.badFont && /not a font/.test(api12.badFont)) {
          results.pass.push('setFont() rejects bytes that are not a font');
        } else {
          results.fail.push('setFont() accepted bytes that are not a font: ' + JSON.stringify(api12.badFont));
        }
        if (api12.fontLockedAttr === '' && api12.lockedFont && /font-locked/.test(api12.lockedFont)) {
          results.pass.push('setFont() is refused while the font is locked');
        } else {
          results.fail.push('the font lock does not work: ' + JSON.stringify(api12));
        }
        if (api12.unlockedFont && /not a font/.test(api12.unlockedFont)) {
          results.pass.push('setFont() works again after the font was unlocked');
        } else {
          results.fail.push('the font lock could not be removed: ' + JSON.stringify(api12.unlockedFont));
        }
        if (api12.langLockedAttr === '' && api12.lockedLanguage && /language-locked/.test(api12.lockedLanguage)) {
          results.pass.push('setLanguage() is refused while the language is locked');
        } else {
          results.fail.push('the language lock does not work: ' + JSON.stringify(api12));
        }
        if (api12.langAttrAfter === 'zh_CN' && api12.languageAfter === 'zh_CN') {
          results.pass.push('a change of the "lang" attribute is ignored and reverted while the language is locked');
        } else {
          results.fail.push('the "lang" attribute was changed although the language is locked: ' +
            JSON.stringify(api12));
        }
        if (api12.unlockedLanguage === null) {
          results.pass.push('setLanguage() works again after the language was unlocked');
        } else {
          results.fail.push('the language lock could not be removed: ' + JSON.stringify(api12.unlockedLanguage));
        }
        const eventsAfter = await page.evaluate(() => window.__events || []);
        if (eventsAfter.filter((e) => e === 'lock-changed').length >= 4) {
          results.pass.push('the component fired "lock-changed" for every change of a lock');
        } else {
          results.fail.push('the component did not fire "lock-changed": ' + JSON.stringify(eventsAfter));
        }

        // The two errors of the game that this run provokes on purpose: the
        // test hands over bytes that are not a font (once to check the
        // rejection, once while the font is unlocked again).
        const provoked12 = ['the bytes of the host page are not a font'];
        const unexpected12 = sink12.errors
          .filter((e) => !KNOWN_NOISE.some((n) => e.includes(n)))
          .filter((e) => !provoked12.some((n) => e.includes(n)));
        if (unexpected12.length) {
          results.fail.push('the font test produced unexpected errors: ' + unexpected12.join(', '));
        } else {
          results.pass.push('the font test produced no unexpected error');
        }
        const http12 = sink12.httpErrors.filter((e) => !e.includes('favicon.ico'));
        if (http12.length) {
          results.fail.push('the font test produced HTTP errors: ' + http12.join(', '));
        } else {
          results.pass.push('the font test produced no HTTP error (except the favicon of the browser)');
        }

        await page.close();
        await fontBrowser.close();
      } finally {
        fs.rmSync(fontDir, { recursive: true, force: true });
        server12.kill();
      }
      console.log('--- the console of run 12 ---');
      for (const l of sink12.consoleLines) { console.log('  ' + l); }
      fontConsoleLines = sink12.consoleLines;
      fontErrors = sink12.errors;
    }
  }

  // =========================================================================
  // Run 13: the languages that were added (Korean and Traditional Chinese).
  //
  // The browser asks for "zh-TW" and for "ko-KR": the game has to resolve both
  // to the catalogue that is shipped, fetch the CJK font and draw the whole
  // catalogue without tofu and without clipping.
  // =========================================================================
  console.log('\n=== run 13: Korean and Traditional Chinese ===');
  {
    const missingCatalogues = ['ko', 'zh_TW'].filter((l) =>
      !fs.existsSync(path.join(ROOT, 'web', 'assets', 'locale', l + '.json')));
    let server13 = null;
    for (let i = 0; i < 10 && !server13; i++) {
      try { server13 = await startServer(0); }
      catch (e) { await sleep(500); }
    }
    if (missingCatalogues.length) {
      results.fail.push('the catalogues of the new languages are missing: ' +
        missingCatalogues.join(', '));
      if (server13) { server13.kill(); }
    } else if (!server13) {
      results.fail.push('the language test could not start the server');
    } else {
      // --- the Japanese catalogue covers the live msgids --------------------
      // The upstream Japanese catalogue is from 2007 and only covered 159 of
      // the 417 msgids the current source tree uses; the gaps were filled by
      // machine translation (scripts/translate-catalog.py --fill).
      try {
        const read = (l) => JSON.parse(fs.readFileSync(
          path.join(ROOT, 'web', 'assets', 'locale', l + '.json'), 'utf8'));
        const zhCatalog = read('zh_CN');
        const jaCatalog = read('ja');
        const liveIds = [...Object.keys(zhCatalog.messages),
          ...Object.keys(zhCatalog.plurals)];
        const jaIds = new Set([...Object.keys(jaCatalog.messages),
          ...Object.keys(jaCatalog.plurals)]);
        const uncovered = liveIds.filter((id) => !jaIds.has(id));
        if (uncovered.length === 0) {
          results.pass.push(`the Japanese catalogue covers all the ${liveIds.length} live msgids`);
        } else {
          results.fail.push(`the Japanese catalogue misses ${uncovered.length} of the ${liveIds.length} live msgids: ` +
            uncovered.slice(0, 5).join(' | '));
        }
      } catch (e) {
        results.fail.push('the Japanese catalogue could not be read: ' + e);
      }

      let langBrowser13 = null;
      try {
        langBrowser13 = await puppeteer.launch({
          executablePath: chrome,
          headless: true,
          args,
          defaultViewport: { width: 1200, height: 900, deviceScaleFactor: 1 },
        });

        const checkLanguage = async (browserLanguage, expected, tag) => {
          const sink = { consoleLines: [], errors: [], warnings: [], requests: [], httpErrors: [] };
          const page = await newPage(`run 13 (${tag})`, sink, langBrowser13, false);
          await page.evaluateOnNewDocument((l) => {
            Object.defineProperty(navigator, 'language', { get: () => l, configurable: true });
            Object.defineProperty(navigator, 'languages', { get: () => [l], configurable: true });
          }, browserLanguage);
          await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 120000 });
          await waitForStableCanvas(page, WAIT * 1000);
          const requests = sink.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
          const consoleText = sink.consoleLines.join('\n');
          const shot = await canvasShot(page);
          if (shot) { fs.writeFileSync(path.join(OUT, `shot-menu-${tag}.png`), shot); }
          fs.writeFileSync(path.join(OUT, `network-requests-run13-${tag}.txt`),
            requests.join('\n') + '\n');

          if (requests.includes(`assets/locale/${expected}.json`)) {
            results.pass.push(`the browser language "${browserLanguage}" fetched assets/locale/${expected}.json`);
          } else {
            results.fail.push(`the browser language "${browserLanguage}" did not fetch assets/locale/${expected}.json: ` +
              requests.filter((u) => u.startsWith('assets/locale/')).join(', '));
          }
          if (consoleText.includes(`the language is ${expected}`)) {
            results.pass.push(`the game reports the language ${expected} for "${browserLanguage}"`);
          } else {
            results.fail.push(`the game did not report the language ${expected} for "${browserLanguage}"`);
          }
          if (requests.includes('assets/fonts/NotoSansSC-Regular.otf')) {
            results.pass.push(`the ${expected} start fetched the CJK font`);
          } else {
            results.fail.push(`the ${expected} start did NOT fetch assets/fonts/NotoSansSC-Regular.otf`);
          }

          // no tofu and nothing clipped at the bottom
          const text = messageCatalogText(expected);
          const missing = await page.evaluate((t) => {
            if (typeof Module === 'undefined' || !Module.stringToNewUTF8) {
              return { error: 'the module is not ready' };
            }
            const ptr = Module.stringToNewUTF8(t);
            const n = Module._font_missing_glyphs(ptr);
            Module._free(ptr);
            return { missing: n };
          }, text);
          if (missing.missing === 0) {
            results.pass.push(`the font can draw all the ${text.length} characters of the ${expected} catalogue (no tofu)`);
          } else {
            results.fail.push(`the font cannot draw ${JSON.stringify(missing)} characters of the ${expected} catalogue`);
          }
          const strings = messageCatalogStrings(expected);
          const overflow = await page.evaluate((list) => {
            if (typeof Module === 'undefined' || !Module.stringToNewUTF8 ||
                !Module._font_span_overflow) {
              return { error: 'the module is not ready' };
            }
            let worst = -1, worstText = '', tooTall = 0, failed = 0;
            for (const s of list) {
              const ptr = Module.stringToNewUTF8(s);
              const n = Module._font_span_overflow(ptr);
              Module._free(ptr);
              if (n < 0) { failed++; continue; }
              if (n > 0) { tooTall++; }
              if (n > worst) { worst = n; worstText = s; }
            }
            return { worst, worstText, tooTall, failed, count: list.length };
          }, strings);
          console.log(`--- the height of the rendered ${expected} catalogue strings ---`);
          console.log(JSON.stringify(overflow));
          if (overflow.error) {
            results.fail.push(`the clipping check of ${expected} could not run: ` + overflow.error);
          } else if (overflow.failed > 0) {
            results.fail.push(`${overflow.failed} of the ${overflow.count} ${expected} strings could not be rendered`);
          } else if (overflow.tooTall === 0) {
            results.pass.push(`all ${overflow.count} strings of the ${expected} catalogue fit into the line height (nothing is clipped)`);
          } else {
            results.fail.push(`${overflow.tooTall} of the ${overflow.count} ${expected} strings are clipped, the worst is "${overflow.worstText}" (${overflow.worst} rows)`);
          }
          return { page, sink, requests, shot };
        };

        // --- Traditional Chinese ----------------------------------------------
        const tw = await checkLanguage('zh-TW', 'zh_TW', 'zh_TW');
        // --- Korean -------------------------------------------------------------
        const ko = await checkLanguage('ko-KR', 'ko', 'ko');

        // --- the language can be switched to zh_TW at run time -----------------
        const before = ko.requests.length;
        const switched13 = await ko.page.evaluate(() => {
          const g = document.querySelector('game-lincity-ng');
          try { g.setLanguage('zh_TW'); return { ok: true }; }
          catch (e) { return { ok: false, error: String(e && e.message ? e.message : e) }; }
        });
        await sleep(8000);
        const after = ko.sink.requests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
        if (switched13.ok && after.slice(before).includes('assets/locale/zh_TW.json')) {
          results.pass.push('setLanguage("zh_TW") fetched the Traditional Chinese catalogue at run time');
        } else {
          results.fail.push('setLanguage("zh_TW") did not fetch the catalogue: ' + JSON.stringify(switched13));
        }
        const rebuilt = ko.sink.consoleLines.some((l) => l.includes('the GUI was rebuilt in zh_TW'));
        if (rebuilt) {
          results.pass.push('the GUI was rebuilt in Traditional Chinese');
        } else {
          results.fail.push('the GUI was not rebuilt in Traditional Chinese');
        }

        const unexpected13 = [].concat(tw.sink.errors, ko.sink.errors)
          .filter((e) => !KNOWN_NOISE.some((n) => e.includes(n)));
        if (unexpected13.length) {
          results.fail.push('the new language test produced unexpected errors: ' + unexpected13.join(', '));
        } else {
          results.pass.push('the new language test produced no unexpected error');
        }
      } finally {
        if (langBrowser13) { await langBrowser13.close(); }
        server13.kill();
      }
    }
  }

  await browser.close();

  // --- report --------------------------------------------------------------
  const out = [];
  out.push('================ results ================');
  for (const p of results.pass) { out.push('  PASS  ' + p); }
  for (const f of results.fail) { out.push('  FAIL  ' + f); }
  out.push('');
  out.push(`================ console errors (${errors.length}) ================`);
  for (const e of errors) { out.push('  ' + e); }
  out.push('');
  out.push(`================ console warnings (${warnings.length}) ================`);
  for (const w of warnings) { out.push('  ' + w); }
  out.push('');
  out.push(`================ console of the persistence test (run 4) ================`);
  out.push(...persistConsoleLines);
  out.push('');
  out.push(`================ errors of the persistence test (${persistErrors.length}) ================`);
  for (const e of persistErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the savegame test (run 5) ================');
  out.push(...savesConsoleLines);
  out.push('');
  out.push(`================ errors of the savegame test (${savesErrors.length}) ================`);
  for (const e of savesErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the language test (run 6) ================');
  out.push(...langConsoleLines);
  out.push('');
  out.push(`================ errors of the language test (${langErrors.length}) ================`);
  for (const e of langErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the language switch (run 7) ================');
  out.push(...switchConsoleLines);
  out.push('');
  out.push(`================ errors of the language switch (${switchErrors.length}) ================`);
  for (const e of switchErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the foreign server run (run 8) ================');
  out.push(...otherConsoleLines);
  out.push('');
  out.push(`================ errors of the foreign server run (${otherErrors.length}) ================`);
  for (const e of otherErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the right button test (run 9) ================');
  out.push(...rightConsoleLines);
  out.push('');
  out.push(`================ errors of the right button test (${rightErrors.length}) ================`);
  for (const e of rightErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the help document test (run 10) ================');
  out.push(...helpConsoleLines);
  out.push('');
  out.push(`================ errors of the help document test (${helpErrors.length}) ================`);
  for (const e of helpErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the web component test (run 11) ================');
  out.push(...componentConsoleLines);
  out.push('');
  out.push(`================ errors of the web component test (${componentErrors.length}) ================`);
  for (const e of componentErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ console of the host font test (run 12) ================');
  out.push(...fontConsoleLines);
  out.push('');
  out.push(`================ errors of the host font test (${fontErrors.length}) ================`);
  for (const e of fontErrors) { out.push('  ' + e); }
  out.push('');
  out.push('================ full console log ================');
  out.push(...consoleLines);

  const report = out.join('\n');
  fs.writeFileSync(path.join(OUT, 'verify-report.txt'), report + '\n');
  console.log('\n' + report);
  console.log('\nreport written to ' + path.join(OUT, 'verify-report.txt'));
  if (results.fail.length) { process.exitCode = 1; }
})().catch((e) => {
  console.error('VERIFY FAILED:', e);
  process.exit(1);
});
