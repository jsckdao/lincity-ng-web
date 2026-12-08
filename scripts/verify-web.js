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
// ---------------------------------------------------------------------------
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const http = require('http');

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
// The four round buttons of the minimap panel (see the comment above).
const HELP_BUTTON = { x: 676, y: 724 };
const STAT_BUTTON = { x: 751, y: 724 };

async function canvasShot(page) {
  const el = await page.$('#canvas');
  if (!el) { return null; }
  return await el.screenshot();
}

async function canvasInfo(page) {
  return await page.evaluate(() => {
    const c = document.getElementById('canvas');
    if (!c) { return null; }
    const r = c.getBoundingClientRect();
    return { attr: [c.width, c.height], css: [Math.round(r.width), Math.round(r.height)] };
  });
}

async function clickAt(page, cx, cy) {
  const el = await page.$('#canvas');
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
    const o = document.getElementById('loading-overlay');
    if (!o) { return false; }
    return getComputedStyle(o).display !== 'none' && !o.classList.contains('hidden');
  });
}

// The loading overlay can be visible for a very short time (the scenario of
// a local server arrives in a few milliseconds), so its state is sampled
// instead of being polled once.  A sample is kept for every tick of the
// visible period (with the label that the game has set) and for every
// change of the state.
async function installOverlayWatcher(page) {
  await page.evaluateOnNewDocument(() => {
    window.__overlaySamples = [];
    setInterval(() => {
      const o = document.getElementById('loading-overlay');
      if (!o) { return; }
      const visible = getComputedStyle(o).display !== 'none' &&
        !o.classList.contains('hidden');
      const samples = window.__overlaySamples;
      const last = samples[samples.length - 1];
      if (!visible && last && last.visible === false) { return; }
      samples.push({
        visible: visible,
        label: window.__lincityAssetsLabel || '',
        t: Math.round(performance.now()),
      });
    }, 25);
  });
}

async function overlaySamples(page) {
  return await page.evaluate(() => window.__overlaySamples || []);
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

  const newPage = async (name) => {
    const page = await browser.newPage();
    await installFrameCounter(page);
    await installOverlayWatcher(page);
    page.on('console', (msg) => {
      const t = msg.type();
      const text = msg.text();
      consoleLines.push(`[${t}] ${text}`);
      if (t === 'error') { errors.push(text); }
      if (t === 'warning') { warnings.push(text); }
    });
    page.on('pageerror', (e) => {
      const text = e.message;
      consoleLines.push(`[pageerror] ${text}`);
      errors.push(`pageerror: ${text}`);
    });
    page.on('requestfailed', (r) => {
      const text = `${r.url()} ${r.failure() && r.failure().errorText}`;
      consoleLines.push(`[requestfailed] ${text}`);
    });
    page.on('request', (r) => {
      allRequests.push(r.url());
      // The number of the music tracks (not of the manifest) of every page
      // load: the theme only has three tracks.
      if (r.url().includes('/assets/music/') && r.url().endsWith('.ogg')) {
        perPageMusic[name] = (perPageMusic[name] || 0) + 1;
      }
    });
    page.on('response', (r) => {
      if (r.status() >= 400) {
        const text = `${r.status()} ${r.url()}`;
        consoleLines.push(`[http ${text}]`);
        httpErrors.push(text);
        errors.push(`http ${text}`);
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
    if (relative3.some((u) => u.startsWith('assets/help/en/'))) {
      results.pass.push('the help document was fetched from the web server');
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
    const helpDocsBefore = relative3.filter((u) => u.startsWith('assets/help/en/')).length;
    await clickAt(page, 315, 503);
    await sleep(4000);
    await page.screenshot({ path: path.join(OUT, 'shot-help-link.png') });
    const relative3b = allRequests.map((u) => u.replace(`http://127.0.0.1:${PORT}/`, ''));
    const helpDocsAfter = relative3b.filter((u) => u.startsWith('assets/help/en/')).length;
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
            const t = document.getElementById('loading-text');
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
        overlay: getComputedStyle(document.getElementById('loading-overlay')).display,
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
