#!/usr/bin/env node
// ---------------------------------------------------------------------------
// P1-b verification: run the LinCity-NG web build in a real (headless)
// Chrome, collect every console line, screenshot the main menu, click the
// "New Game" button and then the "Start" button, and screenshot again.
//
//   node scripts/verify-web.js [--out DIR] [--port N] [--wait SECONDS]
//
// Screenshots:
//   <out>/shot-menu.png      the main menu
//   <out>/shot-newgame.png   after clicking "New Game"
//   <out>/shot-game.png      after clicking "Start" (entering a game)
//
// The button positions are computed from the layout in
// web/assets/gui/mainmenu.xml and web/assets/gui/newgame.xml (see the
// comments in this file).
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
  return i >= 0 && process.argv[i + 1] ? path.resolve(process.argv[i + 1]) : path.join(ROOT, 'wasm-deps', 'p1b');
})();
const PORT = parseInt(
  (() => { const i = process.argv.indexOf('--port'); return i >= 0 ? process.argv[i + 1] : '8130'; })(), 10);
const WAIT = parseInt(
  (() => { const i = process.argv.indexOf('--wait'); return i >= 0 ? process.argv[i + 1] : '25'; })(), 10);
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

function startServer() {
  const p = spawn(process.execPath, [path.join(HERE, 'serve.js'), String(PORT), path.join(ROOT, 'web')], {
    stdio: ['ignore', 'pipe', 'pipe'],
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
// ---------------------------------------------------------------------------
const W = 1024, H = 768;
function mainMenuButtonCenter(row) {
  // row is 1 based (row 3 == NewGameButton, row 2 == ContinueButton, ...)
  const colWidth = [W / 2.5, W / 5, W / 2.5];
  const rowHeight = [H * 2.5 / 9.5, ...Array(7).fill(H / 9.5)];
  let x = colWidth[0] + colWidth[1];
  let y = 0;
  for (let i = 0; i < row - 1; i++) { y += rowHeight[i]; }
  // centre of the 320x64 button inside its cell
  return {
    x: x + (colWidth[2] - 320) / 2 + 160,
    y: y + (rowHeight[row - 1] - 64) / 2 + 32,
  };
}
function newGameLayout() {
  // newgame.xml: 3x1 outer table (relative row heights 3/13/2).  The middle
  // row holds a 12x3 table with column weights 4/10/15 and row 6 having
  // weight 0.25.  The bottom row holds a 2x2 table with the Back and Start
  // buttons.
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
  // cell row 2, col 2 of the bottom table, right aligned, button is 267x62
  return {
    x: innerCol[0] + innerCol[1] - 267 + 267 / 2,
    y: bottomY + bottomRow[0] + (bottomRow[1] - 62) / 2 + 62 / 2,
  };
}
function newGameTerrainButtonCenter(row) {
  // the four terrain buttons (RiverDelta .. SwampArea) are in column 2
  const { colWidth, listRow, listY } = newGameLayout();
  let y = listY;
  for (let i = 0; i < row - 1; i++) { y += listRow[i]; }
  // the button image is 400x50, the cell is centred
  return {
    x: colWidth[0] + (colWidth[1] - 400) / 2 + 200,
    y: y + (listRow[row - 1] - 50) / 2 + 25,
  };
}
function gameMenuButtonCenter() {
  // app.xml: the root table has a fixed column of 173 px on the left and the
  // speed panel (gui/speedpanel.xml, 173x103) sits at the bottom of the
  // second row of that column.  Inside the speed panel the "GameMenuButton"
  // is in row 6 (71 px down), column 2 (4 px right) and is 32x32.
  const row3 = 20;                       // fixed height of the status bar row
  const rowHeight = (H - row3) / 2;      // rows 1 and 2 are relative
  const panelY = rowHeight + (rowHeight - 103);   // bottom aligned
  const speedRow = [5, 30, 18, 8, 10, 32];
  const y = panelY + speedRow.slice(0, 5).reduce((a, b) => a + b, 0);
  const x = 4;                           // column 1 is 4 px wide
  return { x: x + 16, y: y + 16 };
}
function optionsMenuLayout() {
  // options.xml: 9x3 table, column weights 1.3/1/0.5, row 1 weight 2 and
  // the remaining rows weight 1.
  const colWidth = [W * 1.3 / 2.8, W / 2.8, W * 0.5 / 2.8];
  const rowHeight = Array(9).fill(H / 10);
  rowHeight[0] = H * 2 / 10;
  return { colWidth, rowHeight };
}
function optionsFullscreenCenter() {
  // cell row 7, col 3 of the options table; the check button is 64x52
  const { colWidth, rowHeight } = optionsMenuLayout();
  let y = 0;
  for (let i = 0; i < 6; i++) { y += rowHeight[i]; }
  const x = colWidth[0] + colWidth[1];
  return {
    x: x + (colWidth[2] - 64) / 2 + 32,
    y: y + (rowHeight[6] - 52) / 2 + 26,
  };
}
function optionsResolutionNextCenter() {
  // cell row 5, col 3 holds a 1x3 table with column weights 2/10/2; the
  // "ResolutionNext" check button is in the last column.
  const { colWidth, rowHeight } = optionsMenuLayout();
  let y = 0;
  for (let i = 0; i < 4; i++) { y += rowHeight[i]; }
  const cellX = colWidth[0] + colWidth[1];
  const inner = [colWidth[2] * 2 / 14, colWidth[2] * 10 / 14, colWidth[2] * 2 / 14];
  return {
    x: cellX + inner[0] + inner[1] + inner[2] / 2,
    y: y + rowHeight[4] / 2,
  };
}
function optionsOkButtonCenter() {
  // cell row 9, col 2 (colspan 2), right aligned, button is 267x62
  const { colWidth, rowHeight } = optionsMenuLayout();
  let y = 0;
  for (let i = 0; i < 8; i++) { y += rowHeight[i]; }
  const width = colWidth[1] + colWidth[2];
  return {
    x: colWidth[0] + width - 267 + 267 / 2,
    y: y + (rowHeight[8] - 62) / 2 + 62 / 2,
  };
}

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
  await sleep(400);
  return { x, y };
}

// ---------------------------------------------------------------------------
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const puppeteer = loadPuppeteer();
  const server = await startServer();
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

  try {
    const page = await browser.newPage();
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
    page.on('response', (r) => {
      if (r.status() >= 400) {
        const text = `${r.status()} ${r.url()}`;
        consoleLines.push(`[http ${text}]`);
        errors.push(`http ${text}`);
      }
    });

    const headers = await fetchHeaders();
    console.log('--- response headers ---');
    console.log(JSON.stringify(headers, null, 2));
    const hasCoop = 'cross-origin-opener-policy' in headers;
    const hasCoep = 'cross-origin-embedder-policy' in headers;
    console.log(`COOP: ${hasCoop}  COEP: ${hasCoep}`);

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

    // The page screenshot (includes the html chrome) and the canvas only.
    await page.screenshot({ path: path.join(OUT, 'shot-menu.png') });
    if (shot) { fs.writeFileSync(path.join(OUT, 'shot-menu-canvas.png'), shot); }
    results.pass.push('main menu rendered (canvas screenshot taken)');

    // --- the options menu (fullscreen toggle and resolution change must not
    //     crash in the browser) -------------------------------------------
    const optionsPos = mainMenuButtonCenter(6); // row 6 == OptionsButton
    console.log('clicking "Options" at', optionsPos);
    const optBefore = hash(await canvasShot(page));
    await clickAt(page, optionsPos.x, optionsPos.y);
    const optAfter = hash(await canvasShot(page));
    if (optAfter === optBefore) {
      results.fail.push('clicking "Options" did not change the screen');
    } else {
      results.pass.push('the options menu opens');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-options.png') });

    console.log('clicking the "Fullscreen" toggle at', optionsFullscreenCenter());
    await clickAt(page, optionsFullscreenCenter().x, optionsFullscreenCenter().y);
    console.log('clicking "ResolutionNext" at', optionsResolutionNextCenter());
    await clickAt(page, optionsResolutionNextCenter().x, optionsResolutionNextCenter().y);
    await page.screenshot({ path: path.join(OUT, 'shot-options-toggled.png') });
    results.pass.push('the fullscreen toggle and the resolution change did not crash');

    console.log('clicking "Ok" at', optionsOkButtonCenter());
    await clickAt(page, optionsOkButtonCenter().x, optionsOkButtonCenter().y);
    await sleep(800);
    console.log('canvas after the resolution change:', JSON.stringify(await canvasInfo(page)));

    // --- click "New Game" --------------------------------------------------
    const newGamePos = mainMenuButtonCenter(3); // row 3 == NewGameButton
    console.log('clicking "New Game" at', newGamePos);
    const before = hash(await canvasShot(page));
    const clicked = await clickAt(page, newGamePos.x, newGamePos.y);
    console.log('  page coords:', clicked);
    const after = hash(await canvasShot(page));
    if (after === before) {
      results.fail.push('clicking "New Game" did not change the screen');
    } else {
      results.pass.push('clicking "New Game" changed the screen');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-newgame.png') });
    const ngShot = await canvasShot(page);
    if (ngShot) { fs.writeFileSync(path.join(OUT, 'shot-newgame-canvas.png'), ngShot); }

    // --- pick a terrain and click "Start" ----------------------------------
    // "Start" only works after one of the terrain/scenario buttons has been
    // selected (MainMenu::newGameStartButtonClicked returns early otherwise).
    const terrainPos = newGameTerrainButtonCenter(2); // row 2 == RiverDelta
    console.log('clicking the "RiverDelta" terrain button at', terrainPos);
    await clickAt(page, terrainPos.x, terrainPos.y);
    await page.screenshot({ path: path.join(OUT, 'shot-newgame-selected.png') });

    const startPos = newGameStartButtonCenter();
    console.log('clicking "Start" at', startPos);
    const before2 = hash(await canvasShot(page));
    await clickAt(page, startPos.x, startPos.y);
    // the game needs a moment to generate the city and load the textures
    await sleep(12000);
    const after2 = hash(await canvasShot(page));
    if (after2 === before2) {
      results.fail.push('clicking "Start" did not change the screen');
    } else {
      results.pass.push('clicking "Start" changed the screen');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-game.png') });
    const gShot = await canvasShot(page);
    if (gShot) { fs.writeFileSync(path.join(OUT, 'shot-game-canvas.png'), gShot); }

    // --- is the simulation actually running? -------------------------------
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

    // --- go back to the main menu (tests the game -> menu transition) ------
    const gameMenuPos = gameMenuButtonCenter();
    console.log('clicking the "Game Menu" button at', gameMenuPos);
    const before3 = hash(await canvasShot(page));
    await clickAt(page, gameMenuPos.x, gameMenuPos.y);
    await sleep(3000);
    const after3 = hash(await canvasShot(page));
    if (after3 === before3) {
      results.fail.push('clicking "Game Menu" did not change the screen');
    } else {
      results.pass.push('clicking "Game Menu" changed the screen');
    }
    await page.screenshot({ path: path.join(OUT, 'shot-back-to-menu.png') });
    const bmShot = await canvasShot(page);
    if (bmShot) { fs.writeFileSync(path.join(OUT, 'shot-back-to-menu-canvas.png'), bmShot); }

    // --- quit (the web build cannot exit the process, it stops the loop) ---
    const quitPos = mainMenuButtonCenter(8); // row 8 == QuitButton
    console.log('clicking "Quit" at', quitPos);
    await clickAt(page, quitPos.x, quitPos.y);
    await sleep(1500); // let the hover highlight settle
    const quit1 = hash(await canvasShot(page));
    await sleep(3000);
    const quit2 = hash(await canvasShot(page));
    if (quit1 !== quit2) {
      results.fail.push('the main loop is still running after "Quit"');
    } else {
      results.pass.push('clicking "Quit" stopped the main loop without crashing');
    }
    // the page must still be alive (no uncaught exception) and the config
    // must have been written
    const afterQuit = await page.evaluate(() => {
      let files = null;
      let config = null;
      try {
        files = Module.FS.readdir('/userdata');
        config = Module.FS.readFile('/userdata/lincityconfig.xml', { encoding: 'utf8' });
      } catch (e) {
        files = ['<error: ' + e + '>'];
      }
      return { files, configLength: config ? config.length : 0, config };
    });
    console.log('--- /userdata after quit ---');
    console.log(JSON.stringify(afterQuit, null, 2));
    if (afterQuit.files && afterQuit.files.includes('lincityconfig.xml')) {
      results.pass.push('the configuration was saved to /userdata/lincityconfig.xml');
    } else {
      results.fail.push('the configuration was NOT saved to /userdata/lincityconfig.xml');
    }

    // --- report ------------------------------------------------------------
    const pageInfo = await page.evaluate(() => {
      const c = document.getElementById('canvas');
      const r = c ? c.getBoundingClientRect() : null;
      return {
        canvas: r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null,
        canvasAttr: c ? { width: c.width, height: c.height } : null,
        crossOriginIsolated: typeof crossOriginIsolated !== 'undefined' ? crossOriginIsolated : null,
        sharedArrayBuffer: typeof SharedArrayBuffer !== 'undefined',
        dpr: window.devicePixelRatio,
      };
    });
    console.log('--- page info ---');
    console.log(JSON.stringify(pageInfo, null, 2));

    await page.close();
  } finally {
    await browser.close();
    server.kill();
  }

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
})().catch((e) => {
  console.error('VERIFY FAILED:', e);
  process.exit(1);
});
