/* ---------------------------------------------------------------------------
 * game-lincity-ng.js
 *
 * Two things live in this file:
 *
 *   1. window.LinCityUserData -- the shared logic of the persistent user data
 *      directory of the game (/userdata): the list of the files, the export,
 *      the import, the deletion and the flush into IndexedDB.  The savegame
 *      toolbar of the page (scripts/web/index.html) and the API of the web
 *      component use this one implementation -- there is only one copy of it.
 *
 *   2. <game-lincity-ng> -- a custom element that starts the game inside the
 *      page of an embedding site.
 *
 * ---------------------------------------------------------------------------
 * The web component
 * ---------------------------------------------------------------------------
 *
 * A minimal example:
 *
 *   <script src="/games/lincity-ng/game-lincity-ng.js"></script>
 *
 *   <game-lincity-ng width="1280" height="720" lang="zh_CN"></game-lincity-ng>
 *
 *   <script>
 *     var game = document.querySelector('game-lincity-ng');
 *     game.whenReady.then(function () { console.log('the main menu is ready'); });
 *     game.addEventListener('saves-changed', function (e) {
 *       console.log('the savegames are now', e.detail);
 *     });
 *   </script>
 *
 * The element loads the emscripten script (lincity-ng.js) of the directory of
 * this script itself, starts the game and puts the canvas into the element.
 *
 * Two things belong to the game and are done by the element, so that an
 * embedding page does not have to know about them:
 *
 *   * the game is saved when the page is hidden or closed (visibilitychange,
 *     pagehide, beforeunload): the running game is written into the user data
 *     directory and the directory is synchronised with IndexedDB;
 *   * the right mouse button belongs to the game: the context menu of the
 *     browser is suppressed on the canvas (the menu would swallow the release
 *     of the button), the rest of the page keeps its own context menu.
 *
 * Attributes:
 *
 *   width    the width of the game in pixels   (default: 1024)
 *   height   the height of the game in pixels  (default: 768)
 *   lang     the language of the game: "de", "zh_CN", "en", "autodetect"
 *            (default: "autodetect" -- the browser decides)
 *   base     the directory the game is loaded from.  It may be an absolute
 *            URL or a path relative to the page.  (default: the directory of
 *            this script)
 *   font-locked      when the attribute is set, the font of the game cannot
 *                    be changed while the game is running (default: not set)
 *   language-locked  when the attribute is set, the language of the game
 *                    cannot be changed while the game is running
 *                    (default: not set)
 *
 * The width and the height can be changed while the game is running (the
 * attributes or setSize()): the game resizes the canvas of the page and
 * lays its interface out again.  The canvas must not have a fixed CSS size
 * in that case -- see the note about the styles below.
 *
 * The attributes font-locked and language-locked are the reflections of the
 * properties fontLocked and languageLocked: the attribute is set to an
 * empty string when the property is true and removed when it is false.
 *
 * Properties and methods:
 *
 *   whenReady          a promise that is resolved when the main menu of the
 *                      game is interactive (and rejected when the game could
 *                      not be started)
 *   setSize(w, h)      change the size of the game while it is running (the
 *                      width and the height attributes are changed as well)
 *   setFont(font)      give the game a font of its own (see the section
 *                      about the font below)
 *   setLanguage(lang)  change the language of the game (see the section
 *                      about the language below)
 *   getModule()        the emscripten module of the game (or null when the
 *                      game has not been started).  An ordinary page does
 *                      not need it: it is only for a page that wants to
 *                      call the exported functions of the module itself.
 *   fontLocked         when it is true, the font cannot be changed while
 *                      the game is running (the attribute font-locked)
 *   languageLocked     when it is true, the language cannot be changed while
 *                      the game is running (the attribute language-locked)
 *   listSaves()        the files of /userdata: [{name, bytes, mtime}]
 *   exportSave(name)   the content of a file as a Blob (byte for byte the
 *                      file in /userdata, so the desktop version of
 *                      LinCity-NG can read it)
 *   downloadSave(name) downloads a file into the download directory
 *   importSave(file)   imports a gzipped savegame: a promise of
 *                      {name, message}.  The file can be a File, a Blob or
 *                      an Uint8Array; a file without a name (an Uint8Array)
 *                      is stored in the first free slot of the "Load" menu
 *                      (an optional second argument is the name of the file)
 *   deleteSave(name)   removes a file
 *   flush()            writes the game and the configuration into IndexedDB
 *                      (a promise)
 *   getCanvas()        the canvas element of the game
 *   getLanguage()      the language the game runs in
 *
 * Events:
 *
 *   ready             the main menu is interactive (detail: {language})
 *   saves-changed     the list of the savegames changed (detail: the list)
 *   progress          the progress of the asset fetcher
 *                     (detail: {loaded, failed, pending, percent})
 *   font-changed      the font of the game was replaced (before the start:
 *                     the font was taken for the start)
 *                     (detail: {bytes, source})
 *   language-changed  the language of the game was changed (before the
 *                     start: the language was taken for the start)
 *                     (detail: {language})
 *   lock-changed      one of the two locks was changed
 *                     (detail: {fontLocked, languageLocked})
 *   error             something went wrong (detail: the error)
 *
 * When the game cannot be started, the promise "whenReady" is rejected and
 * the property "error" of the element holds the error.  Those two are the
 * reliable ways to notice the failure: the "error" event is only for a page
 * that has already installed its listener (the error can happen while the
 * element is upgraded, that is: while the script of this file is loaded).
 *
 * ---------------------------------------------------------------------------
 * The font and the language
 * ---------------------------------------------------------------------------
 *
 * The game needs a CJK font for the Chinese and the Japanese text.  The
 * built-in font is a part of the assets and is fetched when the game starts
 * (about one megabyte).  A page that has its own font (a web font of the
 * page, a font of the system) can hand that font to the game instead:
 *
 *   game.setFont(font)  the font of the game.  The font can be an
 *                       ArrayBuffer, a TypedArray, a Blob or a File.  Before
 *                       the game is started the font is used when the game
 *                       starts (the built-in font is then not fetched at
 *                       all); while the game is running the font is
 *                       replaced at once and the interface is laid out
 *                       again.  The method returns the element -- or a
 *                       promise of the element when a Blob or a File was
 *                       given (their bytes have to be read first).
 *
 * The bytes must be a font file that the game can open: a .ttf or a .otf.
 * The web fonts of a page (.woff or .woff2) cannot be used -- the game
 * needs the bytes of the font file itself.
 *
 *   game.setLanguage(lang)  the language of the game ("de", "zh_CN", "en",
 *                       "autodetect").  The lang attribute is changed as
 *                       well, so that the element and the game always show
 *                       the same language.
 *
 * The properties fontLocked and languageLocked forbid the changes of the
 * font and of the language while the game is running: setFont() and
 * setLanguage() throw an error and a change of the lang attribute is
 * ignored (with a warning in the console).  The locks only apply while the
 * game is running: the lang attribute and a font that is set before the
 * start are always used as the initial values of the game.
 *
 * ---------------------------------------------------------------------------
 * Only one instance
 * ---------------------------------------------------------------------------
 *
 * The game is a singleton: it needs one wasm memory, one SDL window and one
 * IndexedDB database.  A second <game-lincity-ng> in the same page reports
 * an error (an "error" event and a message in the console) and does not
 * start the game.
 *
 * ---------------------------------------------------------------------------
 * The styles
 * ---------------------------------------------------------------------------
 *
 * The element does not insert a <style> element: the page of the embedding
 * site decides how the game looks.  The canvas element itself must NOT have
 * a CSS border, a padding or a margin: SDL3 measures the canvas with
 * getBoundingClientRect() (the border box) to find out whether the page or
 * SDL controls the size, so a border would shrink the drawing surface down
 * to a few pixels.  The CSS size of the canvas must not be fixed either
 * (SDL3 sets the width/height attributes of the canvas itself).  If a frame
 * is wanted, put it around the canvas:
 *
 *   <div style="border:1px solid #333"><game-lincity-ng></game-lincity-ng></div>
 *
 * The element sets only the inline styles of the frame, of the loading
 * overlay and of the progress bar (they are not the canvas); a page that
 * wants its own look can override them with "!important" or with its own
 * rules for the classes game-lincity-ng-frame, game-lincity-ng-overlay,
 * game-lincity-ng-progress and game-lincity-ng-progress-fill.
 * ------------------------------------------------------------------------- */
(function (global) {
  'use strict';

  // =========================================================================
  // The directory of this script (the default of the "base" attribute).
  // =========================================================================

  var SCRIPT_SRC = '';
  try {
    SCRIPT_SRC = (document.currentScript && document.currentScript.src) || '';
  } catch (e) {
    SCRIPT_SRC = '';
  }

  function directoryOf(url) {
    if (!url) { return ''; }
    try { return new URL('.', url).href; } catch (e) { return ''; }
  }

  var DEFAULT_BASE = directoryOf(SCRIPT_SRC) ||
                     directoryOf(document.baseURI) ||
                     './';

  // A Blob or a File (a File is a Blob).  A Blob of another window (an
  // iframe) is not an instance of Blob, so the properties are checked as
  // well.
  function isBlobLike(value) {
    if (!value || typeof value !== 'object') { return false; }
    if (typeof Blob !== 'undefined' && value instanceof Blob) { return true; }
    return typeof value.arrayBuffer === 'function' &&
           typeof value.slice === 'function' &&
           typeof value.size === 'number';
  }

  // =========================================================================
  // The shared logic of the user data directory
  // =========================================================================

  var USERDATA = '/userdata';
  var SAVE_SLOTS = 6;
  var MAX_IMPORT_BYTES = 64 * 1024 * 1024;
  var ROOT_MARKER = 2048;    // how much of the decompressed file is checked

  // The name of the IndexedDB database.  IDBFS uses the mount point as the
  // name of the database, and the mount point is /userdata -- a name that is
  // also used by other pages of the same origin.  The database of the game
  // has its own name; the old one is migrated (see migrateDatabase).
  var DB_NAME = 'lincity_ng_userdata';
  var OLD_DB_NAME = '/userdata';
  var DB_STORE = 'FILE_DATA';    // the object store of IDBFS
  var DB_VERSION = 21;           // the version IDBFS uses

  var files = [];                // the files of /userdata
  var changeListeners = [];
  var statusListener = null;
  var attachedModule = null;     // the module of the game (if it is known)

  // -------------------------------------------------------------------------
  // The module of the game
  // -------------------------------------------------------------------------

  function module() {
    if (attachedModule) { return attachedModule; }
    // The old build (without MODULARIZE): the global object is the module.
    // As long as the module has not been created, the global object is
    // still the configuration of the factory, so it is only used when it
    // really has a file system.
    var g = (typeof global.Module !== 'undefined' && global.Module)
      ? global.Module : null;
    return (g && g.FS) ? g : null;
  }

  function filesystem() {
    var mod = module();
    return (mod && mod.FS) ? mod.FS : null;
  }

  function attachModule(mod) {
    attachedModule = mod || null;
  }

  // -------------------------------------------------------------------------
  // The status line and the change notifications
  // -------------------------------------------------------------------------

  function publishStatus(kind, text) {
    if (!statusListener) { return; }
    try {
      statusListener(kind, text);
    } catch (e) {
      console.warn('[userdata] the status callback failed: ' + e);
    }
  }

  function publishChange(list) {
    var copy = list.slice();
    changeListeners.slice().forEach(function (fn) {
      try {
        fn(copy);
      } catch (e) {
        console.warn('[userdata] the change callback failed: ' + e);
      }
    });
  }

  // The hook of the game: it calls this with the new list of the files (the
  // game scans the directory in every frame, see src/util/UserData.cpp).
  global.__lincityUserDataUpdate = function (newList) {
    files = Array.isArray(newList) ? newList : [];
    publishChange(files);
  };

  // The game may have pushed the list before this script was loaded.
  if (Array.isArray(global.__lincityUserData)) {
    files = global.__lincityUserData;
  }

  // -------------------------------------------------------------------------
  // The list of the files
  // -------------------------------------------------------------------------

  function list() {
    return files.slice();
  }

  function pathOf(name) {
    return USERDATA + '/' + name;
  }

  function read(name) {
    var fs = filesystem();
    if (!fs) {
      throw new Error('the file system of the game is not ready yet');
    }
    return fs.readFile(pathOf(name));
  }

  function write(name, bytes) {
    var fs = filesystem();
    if (!fs) {
      throw new Error('the file system of the game is not ready yet');
    }
    fs.writeFile(pathOf(name), bytes);
  }

  function remove(name) {
    var fs = filesystem();
    if (!fs) {
      throw new Error('the file system of the game is not ready yet');
    }
    fs.unlink(pathOf(name));
  }

  function mimeOf(name) {
    if (/\.xml$/i.test(name)) { return 'application/xml'; }
    if (/\.gz$/i.test(name)) { return 'application/gzip'; }
    return 'application/octet-stream';
  }

  function exportBlob(name) {
    var data = read(name);
    return new Blob([data], { type: mimeOf(name) });
  }

  function download(name) {
    var data;
    try {
      data = read(name);
    } catch (e) {
      publishStatus('error', 'Could not export ' + name + ': ' + e);
      return;
    }
    try {
      var blob = new Blob([data], { type: mimeOf(name) });
      var url = URL.createObjectURL(blob);
      var a = document.createElement('a');
      a.href = url;
      a.download = name;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
      publishStatus('ok', 'Exported ' + name + ' (' + humanSize(data.length) + ').');
    } catch (e) {
      publishStatus('error', 'Could not export ' + name + ': ' + e);
    }
  }

  // -------------------------------------------------------------------------
  // Import
  // -------------------------------------------------------------------------

  function sanitizeName(name) {
    var base = String(name || '');
    // only the last part of the path
    base = base.split(/[\\/]/).pop();
    // everything that is not a letter, a digit, a dot, an underscore, a
    // plus or a minus is replaced
    return base.replace(/[^A-Za-z0-9._+-]/g, '_');
  }

  // The slot of the "Load" menu a file belongs to (0: it belongs to none).
  function slotOf(name) {
    var m = /^([1-6])_/.exec(name);
    return m ? parseInt(m[1], 10) : 0;
  }

  // The files of the user data directory.
  //
  // The game pushes the list of the files (with their modification times)
  // every time it changes, but the push happens in the next frame: a file
  // that was just written is not in the list yet.  The directory of the file
  // system is read as well, so that the slot of an imported savegame is
  // really a free one.
  function currentFiles() {
    var entries = files.slice();
    var seen = {};
    entries.forEach(function (entry) { seen[entry.name] = true; });
    var fs = filesystem();
    if (fs && typeof fs.readdir === 'function') {
      try {
        fs.readdir(USERDATA).forEach(function (name) {
          if (name === '.' || name === '..' || seen[name]) { return; }
          var bytes = 0;
          var mtime = 0;
          try {
            var stat = fs.stat(USERDATA + '/' + name);
            bytes = stat.size || 0;
            mtime = stat.mtime || 0;
          } catch (e) { /* the file is gone already */ }
          entries.push({ name: name, bytes: bytes, mtime: mtime });
        });
      } catch (e) { /* the directory does not exist (yet) */ }
    }
    return entries;
  }

  // A free slot, or -- when every slot is taken -- the slot of the oldest
  // file.
  function pickSlot() {
    var used = {};
    currentFiles().forEach(function (entry) {
      var s = slotOf(entry.name);
      if (!s) { return; }
      if (!used[s]) { used[s] = []; }
      used[s].push(entry);
    });
    for (var n = 1; n <= SAVE_SLOTS; n++) {
      if (!used[n]) { return { slot: n, replaced: null }; }
    }
    var oldest = null;
    for (var m = 1; m <= SAVE_SLOTS; m++) {
      var candidates = used[m].slice().sort(function (a, b) {
        return a.mtime - b.mtime;
      });
      var candidate = candidates[0];
      if (!oldest || candidate.mtime < oldest.mtime) { oldest = candidate; }
    }
    return { slot: slotOf(oldest.name), replaced: oldest.name };
  }

  // Decompress the beginning of the file and look for the root element of a
  // savegame.  Returns true, false, or null when the browser has no
  // DecompressionStream and the check could not be made.
  async function checkRootElement(bytes) {
    if (typeof DecompressionStream === 'undefined') { return null; }
    var reader = new Blob([bytes]).stream()
      .pipeThrough(new DecompressionStream('gzip')).getReader();
    var decoder = new TextDecoder('utf-8');
    var text = '';
    try {
      while (true) {
        var r = await reader.read();
        if (r.done) { break; }
        text += decoder.decode(r.value, { stream: true });
        if (text.length >= ROOT_MARKER) { break; }
      }
      text += decoder.decode();
    } catch (e) {
      try { await reader.cancel(); } catch (e2) { /* ignore */ }
      throw e;
    }
    try { await reader.cancel(); } catch (e) { /* ignore */ }
    return text.indexOf('<lc-game') >= 0;
  }

  async function toBytes(file) {
    if (!file) { throw new Error('there is no file'); }
    if (file instanceof Uint8Array) { return file; }
    if (typeof ArrayBuffer !== 'undefined' && file instanceof ArrayBuffer) {
      return new Uint8Array(file);
    }
    if (typeof file.arrayBuffer === 'function') {
      return new Uint8Array(await file.arrayBuffer());
    }
    if (file.buffer && typeof file.byteLength === 'number') {
      return new Uint8Array(file.buffer, file.byteOffset || 0, file.byteLength);
    }
    throw new Error('the file cannot be read');
  }

  function rejectImport(message) {
    publishStatus('error', message);
    return { name: null, message: message, ok: false };
  }

  async function importFile(file, suggestedName) {
    var rawName = (file && file.name) || suggestedName || '';
    var display = rawName || '(no name)';
    var name = sanitizeName(rawName || 'imported.gz');
    if (!/\.gz$/.test(name)) {
      return rejectImport('Rejected "' + display +
        '": the name of a savegame has to end in .gz.');
    }
    var bytes;
    try {
      bytes = await toBytes(file);
    } catch (e) {
      return rejectImport('Could not read "' + display + '": ' + e);
    }
    if (!bytes.length) {
      return rejectImport('Rejected "' + display + '": the file is empty.');
    }
    if (bytes.length > MAX_IMPORT_BYTES) {
      return rejectImport('Rejected "' + display +
        '": the file is bigger than 64 MB.');
    }
    if (bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
      return rejectImport('Rejected "' + display +
        '": it is not a gzipped file.');
    }
    var hasRoot;
    try {
      hasRoot = await checkRootElement(bytes);
    } catch (e) {
      return rejectImport('Rejected "' + display +
        '": it is not a valid gzip file (' + e + ').');
    }
    if (hasRoot === false) {
      return rejectImport('Rejected "' + display +
        '": it is not a LinCity-NG savegame (no <lc-game> element).');
    }

    // The name of the file decides in which slot of the "Load" menu it
    // shows up.  A file whose name does not follow the rule of the game is
    // stored as <n>_imported.gz in a free slot.
    var target = name;
    var pick = null;
    if (!/^[1-6]_.*\.gz$/.test(name)) {
      pick = pickSlot();
      target = pick.slot + '_imported.gz';
    }

    try {
      write(target, bytes);
    } catch (e) {
      return rejectImport('Could not write ' + target + ': ' + e);
    }

    var message = 'Imported "' + display + '" as ' + target +
      ' (' + humanSize(bytes.length) + ').';
    if (pick) {
      message += ' Slot ' + pick.slot + ' of the "Load" menu shows this file now';
      if (pick.replaced) {
        message += '; the old ' + pick.replaced +
          ' is still in the list, export it as a backup first';
      }
      message += '.';
    }
    if (hasRoot === null) {
      message += ' (the root element was not checked: this browser has no ' +
        'DecompressionStream)';
    }
    publishStatus('ok', message);
    return { name: target, message: message, ok: true };
  }

  // -------------------------------------------------------------------------
  // Flush: write the game and the configuration into IndexedDB now
  // -------------------------------------------------------------------------

  var flushPromise = null;

  function flush() {
    if (flushPromise) { return flushPromise; }
    flushPromise = new Promise(function (resolve) {
      var mod = module();
      var finished = false;
      var done = function (err) {
        if (finished) { return; }
        finished = true;
        if (err) { console.warn('[idbfs] the synchronisation failed: ' + err); }
        flushPromise = null;
        resolve();
      };
      try {
        if (mod && typeof mod._persist_flush === 'function') {
          mod._persist_flush();
        }
      } catch (e) {
        console.warn('[persist] the flush failed: ' + e);
      }
      var mount = global.__lincityUserDataMount;
      try {
        // A queued (but not yet started) automatic persistence: cancel it,
        // the synchronisation below does the same work.
        var state = mount && mount.mount ? mount.mount.idbPersistState : 0;
        if (typeof state === 'number' && state !== 0) {
          clearTimeout(state);
          mount.mount.idbPersistState = 0;
        }
      } catch (e) { /* nothing to do */ }
      try {
        if (mod && mod.IDBFS && mod.IDBFS.syncfs && mount && mount.mount) {
          // The mount is synchronised directly: FS.syncfs() synchronises
          // every mount and complains (with a console error) when another
          // synchronisation is still running.
          mod.IDBFS.syncfs(mount.mount, false, done);
        } else if (mod && mod.FS && mod.FS.syncfs) {
          mod.FS.syncfs(false, done);
        } else {
          done(null);
        }
      } catch (e) {
        console.warn('[idbfs] the synchronisation threw: ' + e);
        done(null);
      }
      // The synchronisation of IndexedDB should not take long.  The promise
      // is resolved anyway when it does not: a caller that waits for it
      // must not hang forever.
      setTimeout(function () { done(null); }, 10000);
    });
    return flushPromise;
  }

  // -------------------------------------------------------------------------
  // The tools of the toolbar
  // -------------------------------------------------------------------------

  function humanSize(bytes) {
    if (!bytes) { return '0 B'; }
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var v = bytes;
    while (v >= 1024 && i < units.length - 1) { v = v / 1024; i++; }
    return (i === 0 ? v : v.toFixed(1)) + ' ' + units[i];
  }

  function formatTime(ms) {
    if (!ms) { return '-'; }
    var d = new Date(ms);
    if (isNaN(d.getTime())) { return '-'; }
    function pad(n) { return (n < 10 ? '0' : '') + n; }
    return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) +
      ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  // =========================================================================
  // The IndexedDB database of the user data directory
  // =========================================================================

  // IDBFS uses the mount point as the name of the database.  The mount point
  // is /userdata -- a name that is shared with other pages of the same
  // origin.  The override below makes IDBFS use its own database.
  //
  // Module["IDBFS"] is the IDBFS object itself and getDB() reads the
  // property "indexedDB" every time it opens a database, so replacing the
  // property is enough.  It has to happen before the mount.
  function renameDatabase(mod) {
    if (!mod || !mod.IDBFS || typeof mod.IDBFS.indexedDB !== 'function') {
      return false;
    }
    mod.IDBFS.indexedDB = function () {
      return {
        open: function (name, version) {
          if (typeof indexedDB === 'undefined') {
            throw new Error('this browser has no IndexedDB');
          }
          return indexedDB.open(DB_NAME, version);
        }
      };
    };
    return true;
  }

  function readAllEntries(db) {
    return new Promise(function (resolve, reject) {
      var entries = [];
      var tx;
      try {
        tx = db.transaction([DB_STORE], 'readonly');
      } catch (e) {
        reject(e);
        return;
      }
      var request = tx.objectStore(DB_STORE).openCursor();
      request.onsuccess = function (event) {
        var cursor = event.target.result;
        if (!cursor) {
          resolve(entries);
          return;
        }
        entries.push({ key: cursor.key, value: cursor.value });
        cursor.continue();
      };
      request.onerror = function () {
        reject(request.error || new Error('the cursor failed'));
      };
    });
  }

  function countEntries(db) {
    return new Promise(function (resolve, reject) {
      try {
        var tx = db.transaction([DB_STORE], 'readonly');
        var request = tx.objectStore(DB_STORE).count();
        request.onsuccess = function () { resolve(request.result); };
        request.onerror = function () { reject(request.error); };
      } catch (e) {
        reject(e);
      }
    });
  }

  // The key of a file in the object store of IDBFS is the path of the file
  // in the file system of the game, e.g. "/userdata/1_save.gz".  A database
  // that was written by another program (or by an older version of this
  // port) may use a relative name instead; such a key is put below
  // /userdata, so that the file really ends up in the user data directory
  // of the game.
  function normalizeKey(key) {
    var name = String(key === undefined || key === null ? '' : key);
    if (!name) { return USERDATA + '/'; }
    if (name === USERDATA) { return name; }
    if (name.indexOf(USERDATA + '/') === 0) { return name; }
    var relative = name.replace(/^\/+/, '');
    if (relative.indexOf('userdata/') === 0) {
      relative = relative.substring('userdata/'.length);
    }
    return USERDATA + '/' + relative;
  }

  // The mode of a file in the object store of IDBFS has the type bits of a
  // regular file (0100644).  A record that was written by another program
  // may have the permission bits only (0644); IDBFS could not restore such a
  // record ("node type not supported"), so the type bits are added here.
  var S_IFMT = 0o170000;
  var S_IFREG = 0o100000;

  function repairValue(value) {
    if (!value || typeof value !== 'object') { return value; }
    var mode = value.mode;
    if (typeof mode !== 'number' || (mode & S_IFMT) !== 0) { return value; }
    var copy = {};
    Object.keys(value).forEach(function (key) { copy[key] = value[key]; });
    copy.mode = mode | S_IFREG;
    return copy;
  }

  function writeAllEntries(db, entries) {
    return new Promise(function (resolve, reject) {
      var tx;
      try {
        tx = db.transaction([DB_STORE], 'readwrite');
      } catch (e) {
        reject(e);
        return;
      }
      var store = tx.objectStore(DB_STORE);
      entries.forEach(function (entry) {
        store.put(repairValue(entry.value), normalizeKey(entry.key));
      });
      tx.oncomplete = function () { resolve(); };
      tx.onerror = function () {
        reject(tx.error || new Error('the copy failed'));
      };
      tx.onabort = function () {
        reject(tx.error || new Error('the copy was aborted'));
      };
    });
  }

  // Opens (and creates) the database of the game with the schema that IDBFS
  // expects: the object store FILE_DATA and the index "timestamp".
  function openGameDatabase() {
    return new Promise(function (resolve, reject) {
      var request;
      try {
        request = indexedDB.open(DB_NAME, DB_VERSION);
      } catch (e) {
        reject(e);
        return;
      }
      request.onupgradeneeded = function (event) {
        var db = event.target.result;
        var tx = event.target.transaction;
        var store;
        if (db.objectStoreNames.contains(DB_STORE)) {
          store = tx.objectStore(DB_STORE);
        } else {
          store = db.createObjectStore(DB_STORE);
        }
        if (!store.indexNames.contains('timestamp')) {
          store.createIndex('timestamp', 'timestamp', { unique: false });
        }
      };
      request.onsuccess = function () { resolve(request.result); };
      request.onerror = function () {
        reject(request.error || new Error('the database could not be opened'));
      };
      request.onblocked = function () {
        reject(new Error('the database is blocked by another tab'));
      };
    });
  }

  function deleteOldDatabase() {
    try {
      var request = indexedDB.deleteDatabase(OLD_DB_NAME);
      request.onerror = function () {
        console.warn('[userdata] the old database could not be removed');
      };
      request.onblocked = function () {
        console.warn('[userdata] the old database is still open somewhere else');
      };
    } catch (e) {
      console.warn('[userdata] the old database could not be removed: ' + e);
    }
  }

  // Moves the files of the old database (the one of the mount point
  // /userdata) into the database of the game.
  //
  // The records are copied as they are (the value of a record is an object
  // with the contents, the mode and the timestamp of the file); two small
  // repairs are made: the key is put below /userdata when it is not already
  // a path of that directory (see normalizeKey) and the type bits of the
  // mode are added when they are missing (see repairValue).
  //
  // The migration never throws and never blocks the start of the game for
  // long: when something goes wrong, the game starts with an empty user data
  // directory and the old database is kept.
  function migrateDatabase() {
    return new Promise(function (resolve) {
      if (typeof indexedDB === 'undefined') {
        resolve('this browser has no IndexedDB');
        return;
      }
      var request;
      try {
        // Without a version: an existing database is opened with its own
        // version, a new one is created with the version 1.
        request = indexedDB.open(OLD_DB_NAME);
      } catch (e) {
        resolve('the old database could not be opened: ' + e);
        return;
      }
      request.onerror = function () {
        resolve('the old database could not be opened');
      };
      request.onsuccess = function () {
        var oldDb = request.result;
        if (!oldDb.objectStoreNames.contains(DB_STORE)) {
          // Nothing to migrate.  A database that was just created by the
          // open above is removed again.
          var empty = oldDb.objectStoreNames.length === 0;
          try { oldDb.close(); } catch (e) { /* ignore */ }
          if (empty) {
            try { indexedDB.deleteDatabase(OLD_DB_NAME); } catch (e) { /* ignore */ }
          }
          resolve('the old database does not exist');
          return;
        }
        readAllEntries(oldDb).then(function (entries) {
          if (!entries.length) {
            try { oldDb.close(); } catch (e) { /* ignore */ }
            deleteOldDatabase();
            resolve('the old database is empty');
            return null;
          }
          return openGameDatabase().then(function (newDb) {
            return countEntries(newDb).then(function (count) {
              if (count > 0) {
                // The database of the game is not empty: the old one is kept
                // as a backup and nothing is overwritten.
                try { newDb.close(); } catch (e) { /* ignore */ }
                try { oldDb.close(); } catch (e) { /* ignore */ }
                return 'the database of the game is not empty';
              }
              return writeAllEntries(newDb, entries).then(function () {
                return countEntries(newDb);
              }).then(function (copied) {
                try { newDb.close(); } catch (e) { /* ignore */ }
                try { oldDb.close(); } catch (e) { /* ignore */ }
                if (copied !== entries.length) {
                  return 'the copy is incomplete (' + copied + ' of ' +
                    entries.length + ' files)';
                }
                // Only now the old database is removed: the files are in the
                // database of the game.
                deleteOldDatabase();
                return 'migrated ' + entries.length + ' files';
              });
            });
          });
        }).then(function (message) {
          resolve(message || 'nothing to migrate');
        }).catch(function (err) {
          try { oldDb.close(); } catch (e) { /* ignore */ }
          resolve('the migration failed: ' + err);
        });
      };
    });
  }

  // Waits for a promise, but not longer than the given number of
  // milliseconds: the game must start even when IndexedDB misbehaves.
  function withTimeout(promise, milliseconds, fallback) {
    return new Promise(function (resolve) {
      var settled = false;
      var timer = setTimeout(function () {
        if (settled) { return; }
        settled = true;
        resolve(fallback);
      }, milliseconds);
      promise.then(function (value) {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        resolve(value);
      }, function () {
        if (settled) { return; }
        settled = true;
        clearTimeout(timer);
        resolve(fallback);
      });
    });
  }

  // -------------------------------------------------------------------------
  // The preparation of the module of the game
  //
  // This is called in the preRun hook of the module (before main() starts):
  //
  //   1. the database of the user data directory is renamed,
  //   2. the files of the old database are migrated,
  //   3. /userdata is mounted from IndexedDB (with the automatic
  //      persistence) and the files of the last session are read back.
  //
  // The run dependency keeps main() from starting before the savegames and
  // the configuration have been read back.  It has to be removed in every
  // case: when it is not, main() would never run and the page would stay
  // black.
  // -------------------------------------------------------------------------

  function setupUserDataModule(mod) {
    if (!mod) {
      return Promise.reject(new Error('the module of the game is not available'));
    }
    attachModule(mod);

    var canWait = typeof mod.addRunDependency === 'function' &&
                  typeof mod.removeRunDependency === 'function';
    if (canWait) {
      mod.addRunDependency('lincity-userdata');
    }
    var finished = false;
    var finish = function (err) {
      if (finished) { return; }
      finished = true;
      if (err) { console.warn('[idbfs] populate failed: ' + err); }
      if (canWait) {
        try { mod.removeRunDependency('lincity-userdata'); } catch (e) { /* ignore */ }
      }
    };

    try {
      if (!renameDatabase(mod)) {
        console.warn('[idbfs] the database of the user data directory could not be renamed');
      }
    } catch (e) {
      console.warn('[idbfs] the rename of the database failed: ' + e);
    }

    var mount = null;
    var mountAndPopulate = function () {
      try {
        var fs = mod.FS;
        try { fs.mkdir(USERDATA); } catch (e) { /* it exists already */ }
        mount = fs.mount(mod.IDBFS,
                         { root: USERDATA, autoPersist: true },
                         USERDATA);
        global.__lincityUserDataMount = mount;
      } catch (e) {
        console.warn('[idbfs] could not mount the user data directory: ' + e);
      }
      if (!mount) {
        finish(null);
        return;
      }
      try {
        // populate: read the savegames and the configuration of the last
        // session back into the file system.
        fs.syncfs(true, function (err) { finish(err); });
      } catch (e) {
        console.warn('[idbfs] populate threw: ' + e);
        finish(null);
      }
      // The read back should not take long.  The game starts anyway when it
      // does not: a page that stays black forever is worse.
      setTimeout(function () { finish(null); }, 30000);
    };

    return withTimeout(migrateDatabase(), 15000, 'the migration timed out')
      .then(function (message) {
        if (message && /failed|incomplete|timed out/.test(message)) {
          console.warn('[userdata] ' + message);
        }
        mountAndPopulate();
      }, function () {
        mountAndPopulate();
      });
  }

  // =========================================================================
  // The public interface of the shared logic
  // =========================================================================

  global.LinCityUserData = {
    USERDATA: USERDATA,
    SAVE_SLOTS: SAVE_SLOTS,
    DB_NAME: DB_NAME,
    OLD_DB_NAME: OLD_DB_NAME,

    list: list,
    read: read,
    write: write,
    remove: remove,
    exportBlob: exportBlob,
    download: download,
    import: importFile,
    flush: flush,

    onChange: function (cb) {
      if (typeof cb !== 'function') { return function () {}; }
      changeListeners.push(cb);
      return function () {
        var i = changeListeners.indexOf(cb);
        if (i >= 0) { changeListeners.splice(i, 1); }
      };
    },

    setStatus: function (fn) {
      statusListener = (typeof fn === 'function') ? fn : null;
      return function () {
        if (statusListener === fn) { statusListener = null; }
      };
    },

    humanSize: humanSize,
    formatTime: formatTime,

    // The preparation of the module of the game (see setupUserDataModule).
    setupUserDataModule: setupUserDataModule,
    attachModule: attachModule,
    // The module of the game, or null when it has not been created yet.
    // The page uses it to reach the file system (and to flush the saves).
    module: module,
  };

  // =========================================================================
  // The web component
  // =========================================================================

  // The game is a singleton: only one instance may run.
  var activeInstance = null;

  // The canvas of the game gets an id with a number in it: SDL3 finds the
  // canvas with document.querySelector(), and the page may have other
  // elements with the id "canvas".
  var canvasCounter = 0;

  // The engine (the emscripten script) is loaded only once per directory.
  var engineScripts = {};

  function loadEngine(base) {
    if (typeof global.LinCityNGModule === 'function') {
      // The page has loaded the engine itself.
      return Promise.resolve(null);
    }
    var url = base + 'lincity-ng.js';
    if (engineScripts[url]) { return engineScripts[url]; }
    engineScripts[url] = new Promise(function (resolve, reject) {
      var script = document.createElement('script');
      script.src = url;
      script.async = false;
      script.onload = function () { resolve(url); };
      script.onerror = function () {
        reject(new Error('the script ' + url + ' could not be loaded'));
      };
      (document.head || document.documentElement).appendChild(script);
    });
    return engineScripts[url];
  }

  var GameLincityNg = null;

  if (typeof HTMLElement !== 'undefined' && typeof customElements !== 'undefined') {
    GameLincityNg = class GameLincityNg extends HTMLElement {
      constructor() {
        super();
        this._canvas = null;
        this._canvasId = '';
        this._overlay = null;
        this._fill = null;
        this._text = null;
        this._module = null;
        this._moduleArg = null;
        this._started = false;
        this._failed = false;
        this._ready = false;
        this.error = null;      // the error of a failed start (null: no error)
        this._label = 'Loading the game data...';
        this._hideTimer = 0;
        this._unsubscribe = null;
        this._resizePending = false;
        this._fontBytes = null;     // the font of the host (before the start)
        this._currentLanguage = null;   // the language of the game (while it
                                        // is running)
        this._globalsSet = false;   // the game has read the global variables
        var self = this;
        this._readyPromise = new Promise(function (resolve, reject) {
          self._resolveReady = resolve;
          self._rejectReady = reject;
        });
        // The rejection is handled here as well: a page that does not wait
        // for the promise must not see an unhandled rejection.
        this._readyPromise.catch(function () {});
      }

      static get observedAttributes() {
        return ['width', 'height', 'lang', 'base',
                'font-locked', 'language-locked'];
      }

      attributeChangedCallback(name, oldValue, newValue) {
        if (oldValue === newValue) { return; }
        if (name === 'width' || name === 'height') {
          if (this._started) {
            // The game is running: it is told about the new size, it resizes
            // the canvas of the page and lays its interface out again.
            this._applySize();
            return;
          }
          if (this._canvas) {
            this._canvas.setAttribute(name, String(this._size(name)));
          }
          return;
        }
        if (name === 'lang') {
          this._onLanguageAttribute(newValue);
          return;
        }
        if (name === 'font-locked' || name === 'language-locked') {
          // One of the two locks was changed.
          this._dispatch('lock-changed', {
            fontLocked: this.fontLocked,
            languageLocked: this.languageLocked
          });
          return;
        }
        if (this._started) {
          console.warn('[game-lincity-ng] the attribute "' + name +
            '" cannot be changed after the game has been started');
        }
      }

      // The promise of the ready event.
      get whenReady() {
        return this._readyPromise;
      }

      connectedCallback() {
        if (this._started) { return; }
        this._started = true;
        var self = this;
        if (activeInstance && activeInstance !== this) {
          this._fail(new Error(
            'only one <game-lincity-ng> can run at a time: the game needs one ' +
            'wasm memory, one SDL window and one IndexedDB database'));
          return;
        }
        activeInstance = this;
        try {
          this._buildDom();
          this._installAssetHooks();
          this._installSaveOnHide();
          this._unsubscribe = global.LinCityUserData.onChange(function (list) {
            self._dispatch('saves-changed', list);
          });
        } catch (e) {
          this._fail(e);
          return;
        }
        this._start().catch(function (err) { self._fail(err); });
      }

      disconnectedCallback() {
        // The game cannot be stopped: the wasm module and its main loop keep
        // running.  The element is simply detached from the page.
      }

      // ---------------------------------------------------------------------
      // The public API
      // ---------------------------------------------------------------------

      listSaves() {
        this._requireModule('listSaves');
        return global.LinCityUserData.list();
      }

      exportSave(name) {
        this._requireModule('exportSave');
        return global.LinCityUserData.exportBlob(name);
      }

      downloadSave(name) {
        this._requireModule('downloadSave');
        global.LinCityUserData.download(name);
      }

      importSave(file, name) {
        if (!this._hasModule()) {
          return Promise.reject(this._notReady('importSave'));
        }
        return global.LinCityUserData.import(file, name);
      }

      deleteSave(name) {
        this._requireModule('deleteSave');
        global.LinCityUserData.remove(name);
      }

      flush() {
        if (!this._hasModule()) {
          return Promise.reject(this._notReady('flush'));
        }
        return global.LinCityUserData.flush();
      }

      getCanvas() {
        return this._canvas;
      }

      getLanguage() {
        return global.__lincityLanguage;
      }

      /**
       * The emscripten module of the game (or null when the game has not
       * been started).
       *
       * An ordinary page does not need it: it is only for a page that wants
       * to call the exported functions of the module itself (the functions
       * with EMSCRIPTEN_KEEPALIVE are on the module: module._font_set_cjk
       * and so on).
       */
      getModule() {
        return this._module || null;
      }

      /**
       * When it is true, the font of the game cannot be changed while the
       * game is running (the attribute font-locked).
       *
       * The lock only applies while the game is running: a font that is set
       * before the start is the initial font of the game.
       */
      get fontLocked() {
        return this._boolAttribute('font-locked');
      }

      set fontLocked(value) {
        this._setBoolAttribute('font-locked', value);
      }

      /**
       * When it is true, the language of the game cannot be changed while
       * the game is running (the attribute language-locked).
       *
       * The lock only applies while the game is running: the lang attribute
       * is the initial language of the game.
       */
      get languageLocked() {
        return this._boolAttribute('language-locked');
      }

      set languageLocked(value) {
        this._setBoolAttribute('language-locked', value);
      }

      /**
       * Give the game a font of its own.
       *
       * The game needs a CJK font for the Chinese and the Japanese text.
       * The built-in font is a part of the assets and is fetched when the
       * game starts (about one megabyte).  When the page gives the game a
       * font, the built-in one is not fetched at all.
       *
       * The font can be an ArrayBuffer, a TypedArray, a Blob or a File.
       * Before the game is started the font is used when the game starts;
       * while the game is running the font is replaced at once and the
       * interface is laid out again.
       *
       * The method returns the element -- or a promise of the element when a
       * Blob or a File was given (the bytes of those have to be read
       * first).
       */
      setFont(font) {
        if (this.fontLocked && this._isRunning()) {
          throw new Error('<game-lincity-ng>: the font cannot be changed ' +
            '(font-locked)');
        }
        if (font instanceof ArrayBuffer ||
            Object.prototype.toString.call(font) === '[object ArrayBuffer]') {
          return this._setFontBytes(new Uint8Array(font));
        }
        if (ArrayBuffer.isView(font)) {
          // The bytes are copied: the caller may reuse its buffer.
          return this._setFontBytes(new Uint8Array(
            font.buffer, font.byteOffset, font.byteLength).slice());
        }
        if (isBlobLike(font)) {
          var self = this;
          return Promise.resolve(font.arrayBuffer()).then(function (buffer) {
            return self._setFontBytes(new Uint8Array(buffer));
          }, function (err) {
            throw new Error('<game-lincity-ng>: the font could not be ' +
              'read: ' + err);
          });
        }
        throw new Error('<game-lincity-ng>: the font must be an ArrayBuffer, ' +
          'a TypedArray, a Blob or a File');
      }

      /**
       * Change the language of the game while it is running.
       *
       * The lang attribute is changed as well, so that the element and the
       * game always show the same language.  Before the game is started the
       * language is the initial value of the game.
       */
      setLanguage(lang) {
        if (this.languageLocked && this._isRunning()) {
          throw new Error('<game-lincity-ng>: the language cannot be ' +
            'changed (language-locked)');
        }
        if (typeof lang !== 'string' || !lang.trim()) {
          throw new Error('<game-lincity-ng>: the language must be a ' +
            'non-empty string');
        }
        var value = lang.trim();
        if (!this._isRunning()) {
          // The game has not been started yet: the language is the initial
          // value of the game (the attribute is read when it starts).
          this._currentLanguage = value;
          global.__lincityLanguage = value;
          this.setAttribute('lang', value);
          this._dispatch('language-changed', { language: value });
          return this;
        }
        this._switchLanguage(value);
        this.setAttribute('lang', value);
        this._dispatch('language-changed', { language: value });
        return this;
      }

      /**
       * The font of the game (when the game is running).
       *
       * The bytes are copied into the memory of the game and the game is
       * told about them.  A return code of -1 means that the bytes are not
       * a font the game can use, -2 that the game has no font manager.
       */
      _setFontBytes(bytes) {
        if (!bytes || !bytes.length) {
          throw new Error('<game-lincity-ng>: the font is empty');
        }
        if (!this._isRunning()) {
          // The game has not been started yet: the font is used when it
          // starts.  The built-in font of the game is not fetched then.
          this._fontBytes = bytes;
          global.__lincityFont = bytes;
          this._dispatch('font-changed', {
            bytes: bytes.length,
            source: 'host'
          });
          return this;
        }
        var mod = this._module;
        if (typeof mod._font_set_cjk !== 'function') {
          var missing = new Error('<game-lincity-ng>: the game does not ' +
            'export the function that changes the font');
          console.warn('[game-lincity-ng] ' + missing.message);
          throw missing;
        }
        if (typeof mod._malloc !== 'function' ||
            typeof mod._free !== 'function' ||
            !mod.HEAPU8) {
          var noMemory = new Error('<game-lincity-ng>: the memory of the ' +
            'game cannot be written to');
          console.warn('[game-lincity-ng] ' + noMemory.message);
          throw noMemory;
        }
        var ptr = 0;
        var code = -1;
        try {
          ptr = mod._malloc(bytes.length);
          if (!ptr) {
            throw new Error('<game-lincity-ng>: the memory of the game is ' +
              'full');
          }
          // The memory can grow in the malloc above: the view on the heap
          // has to be read again.
          mod.HEAPU8.set(bytes, ptr);
          code = mod._font_set_cjk(ptr, bytes.length);
        } finally {
          if (ptr) {
            try { mod._free(ptr); } catch (e) { /* ignore */ }
          }
        }
        if (code !== 0) {
          var reason = (code === -1)
            ? 'the bytes are not a font the game can use'
            : (code === -2
                ? 'the game has no font manager'
                : 'the game refused the font (error ' + code + ')');
          var refused = new Error('<game-lincity-ng>: the font was not ' +
            'changed: ' + reason);
          console.warn('[game-lincity-ng] ' + refused.message);
          throw refused;
        }
        this._dispatch('font-changed', {
          bytes: bytes.length,
          source: 'host'
        });
        return this;
      }

      /**
       * Tell the game about a new language (the game is running).
       */
      _switchLanguage(value) {
        var mod = this._module;
        if (typeof mod._language_set !== 'function') {
          var missing = new Error('<game-lincity-ng>: the game does not ' +
            'export the function that changes the language');
          console.warn('[game-lincity-ng] ' + missing.message);
          throw missing;
        }
        if (typeof mod.stringToNewUTF8 !== 'function' ||
            typeof mod._free !== 'function') {
          var noMemory = new Error('<game-lincity-ng>: the memory of the ' +
            'game cannot be written to');
          console.warn('[game-lincity-ng] ' + noMemory.message);
          throw noMemory;
        }
        var ptr = 0;
        var code = -1;
        try {
          ptr = mod.stringToNewUTF8(value);
          code = mod._language_set(ptr);
        } finally {
          if (ptr) {
            try { mod._free(ptr); } catch (e) { /* ignore */ }
          }
        }
        if (code !== 0) {
          var refused = new Error('<game-lincity-ng>: the language was not ' +
            'changed (error ' + code + ')');
          console.warn('[game-lincity-ng] ' + refused.message);
          throw refused;
        }
        this._currentLanguage = value;
        global.__lincityLanguage = value;
      }

      /**
       * The lang attribute was changed while the game is running.
       *
       * The game is told about the new language -- unless the language is
       * locked.  A change that the game refuses is undone: the attribute
       * and the game must show the same language.
       */
      _onLanguageAttribute(newValue) {
        var value = (newValue && newValue.trim()) ? newValue.trim()
                                                   : 'autodetect';
        if (!this._started) {
          // The initial value of the game (it is read when the game starts).
          return;
        }
        if (!this._isRunning()) {
          if (this._globalsSet) {
            // The game is still starting: it looks for its language when it
            // reads the global variable, so the new language is used.
            this._currentLanguage = value;
            global.__lincityLanguage = value;
          }
          return;
        }
        if (value === this._currentLanguage) { return; }
        if (this.languageLocked) {
          console.warn('[game-lincity-ng] the language cannot be changed ' +
            '(language-locked)');
          this._revertLanguage();
          return;
        }
        try {
          this._switchLanguage(value);
        } catch (e) {
          console.warn('[game-lincity-ng] ' +
            (e && e.message ? e.message : e));
          this._revertLanguage();
          return;
        }
        this._dispatch('language-changed', { language: value });
      }

      // Puts the old language back into the attribute: the element and the
      // game must show the same language.  The attribute callback does not
      // change the language again (it is the language of the game now).
      _revertLanguage() {
        var value = this._currentLanguage;
        if (!value) { return; }
        if (this.getAttribute('lang') === value) { return; }
        this.setAttribute('lang', value);
      }

      /**
       * Change the size of the game while it is running.
       *
       * The game resizes the canvas of the page and lays its interface out
       * again.  The width and the height attributes are changed as well, so
       * that the size of the element and the size of the game stay the same.
       *
       * NOTE: the canvas must not have a fixed CSS size.  SDL3 measures the
       * canvas with getBoundingClientRect() to find out whether the page or
       * SDL controls the size: when the page controls it, the size of the
       * drawing surface follows the page and only the buffer behind it
       * changes.
       */
      setSize(width, height) {
        var w = parseInt(width, 10);
        var h = parseInt(height, 10);
        if (!w || w <= 0 || !h || h <= 0) {
          throw new Error('<game-lincity-ng>: the size must be two positive ' +
            'numbers: ' + width + 'x' + height);
        }
        this.setAttribute('width', String(w));
        this.setAttribute('height', String(h));
        this._applySize();
        return this;
      }

      /**
       * Tell the game about the size of the width and the height attributes.
       *
       * The game does the rest: it resizes the canvas of the page (SDL sets
       * the width and the height attributes of the canvas itself) and lays
       * its interface out again.
       *
       * The resize is done in the next frame: the two attributes are often
       * changed one after the other (setSize() does that), and the game
       * should hear about the new size only once.
       */
      _applySize() {
        var self = this;
        if (this._resizePending) { return; }
        this._resizePending = true;
        var schedule = (typeof requestAnimationFrame === 'function')
          ? requestAnimationFrame
          : function (fn) { setTimeout(fn, 0); };
        schedule(function () {
          self._resizePending = false;
          self._resizeNow();
        });
      }

      _resizeNow() {
        var width = this._size('width');
        var height = this._size('height');
        var mod = this._module;
        if (!mod || typeof mod._video_set_size !== 'function') {
          console.warn('[game-lincity-ng] the game cannot be resized (the ' +
            'game does not export the function that changes its size)');
          return;
        }
        try {
          mod._video_set_size(width, height);
        } catch (e) {
          console.warn('[game-lincity-ng] the size of the game could not be ' +
            'changed: ' + e);
        }
      }

      // ---------------------------------------------------------------------
      // The internals
      // ---------------------------------------------------------------------

      _notReady(what) {
        return new Error('<game-lincity-ng> is not running: ' + what +
          ' is not available yet');
      }

      _hasModule() {
        return !!(this._module && this._module.FS) && !this._failed;
      }

      // The game is running: its exported functions can be called.
      _isRunning() {
        return this._hasModule();
      }

      // A boolean attribute: it is set (to an empty string) when the value
      // is true and removed when it is false.  The value "false" (and "0")
      // means false as well, so that a page can write font-locked="false".
      _boolAttribute(name) {
        var value = this.getAttribute(name);
        if (value === null) { return false; }
        value = value.trim().toLowerCase();
        if (value === '' || value === 'true' || value === '1' ||
            value === 'yes') {
          return true;
        }
        if (value === 'false' || value === '0' || value === 'no') {
          return false;
        }
        return true;
      }

      _setBoolAttribute(name, value) {
        var on = !(value === false || value === 0 || value === 'false' ||
                   value === '0' || value === null || value === undefined);
        if (on) {
          if (this.getAttribute(name) === null) {
            this.setAttribute(name, '');
          }
        } else {
          if (this.getAttribute(name) !== null) {
            this.removeAttribute(name);
          }
        }
      }

      _requireModule(what) {
        if (!this._hasModule()) { throw this._notReady(what); }
      }

      _size(name) {
        var fallback = (name === 'width') ? 1024 : 768;
        var value = parseInt(this.getAttribute(name), 10);
        if (!value || value <= 0) { return fallback; }
        return value;
      }

      _language() {
        var lang = this.getAttribute('lang');
        return (lang && lang.trim()) ? lang.trim() : 'autodetect';
      }

      _baseUrl() {
        var value = this.getAttribute('base');
        var url = DEFAULT_BASE;
        if (value && value.trim()) {
          try {
            url = new URL(value.trim(), document.baseURI).href;
          } catch (e) {
            console.warn('[game-lincity-ng] the attribute "base" is not a valid ' +
              'URL: ' + value);
            url = DEFAULT_BASE;
          }
        }
        if (url.charAt(url.length - 1) !== '/') { url += '/'; }
        return url;
      }

      _buildDom() {
        var width = this._size('width');
        var height = this._size('height');
        this._canvasId = 'game-lincity-ng-canvas-' + (++canvasCounter);

        var frame = document.createElement('div');
        frame.className = 'game-lincity-ng-frame';
        frame.style.cssText =
          'position:relative;display:inline-block;line-height:0;';

        var canvas = document.createElement('canvas');
        canvas.className = 'game-lincity-ng-canvas';
        canvas.id = this._canvasId;
        canvas.setAttribute('width', String(width));
        canvas.setAttribute('height', String(height));
        // NOTE: the canvas must not get a border, a padding, a margin or a
        // fixed CSS size -- see the comment at the top of this file.
        canvas.style.display = 'block';

        var overlay = document.createElement('div');
        overlay.className = 'game-lincity-ng-overlay';
        overlay.style.cssText =
          'position:absolute;left:0;top:0;right:0;bottom:0;display:flex;' +
          'align-items:center;justify-content:center;' +
          'background:rgba(14,17,22,0.94);opacity:1;z-index:10;';

        var progress = document.createElement('div');
        progress.className = 'game-lincity-ng-progress';
        progress.style.cssText =
          'width:380px;height:8px;background:#2b303b;border-radius:4px;' +
          'overflow:hidden;';

        var fill = document.createElement('div');
        fill.className = 'game-lincity-ng-progress-fill';
        fill.style.cssText =
          'height:100%;width:0%;background:#a3be8c;' +
          'transition:width 0.2s ease-out;';

        var text = document.createElement('div');
        text.className = 'game-lincity-ng-progress-text';
        text.style.cssText = 'margin-top:10px;font-size:12px;color:#7b8694;';

        progress.appendChild(fill);
        overlay.appendChild(progress);
        overlay.appendChild(text);
        frame.appendChild(canvas);
        frame.appendChild(overlay);
        this.appendChild(frame);

        this._canvas = canvas;
        this._overlay = overlay;
        this._fill = fill;
        this._text = text;

        // The right mouse button belongs to the game.
        //
        // LinCity-NG uses the right button (in the game view it shows the
        // information about the tile under the cursor).  The browser opens
        // its context menu on the very same event and then grabs the mouse:
        // the release of the button never reaches the page, so the game sees
        // a press that is never released and no complete click.
        //
        // Suppressing the menu does not swallow the click: "contextmenu" is a
        // separate event, the pointerdown/pointerup that SDL3 listens to are
        // still delivered.  Only the canvas is affected; the rest of the page
        // keeps the normal context menu of the browser.
        canvas.addEventListener('contextmenu', function (ev) {
          ev.preventDefault();
        });
      }

      // The game reports the progress of the asset fetcher through these
      // three global functions.
      _installAssetHooks() {
        var self = this;
        global.__lincityAssetsUpdate = function (stats) {
          self._onAssetsUpdate(stats);
        };
        global.__lincityAssetsReady = function () {
          self._onAssetsReady();
        };
        global.__lincityAssetsBusy = function (label) {
          self._onAssetsBusy(label);
        };
      }

      /**
       * The game saves itself when the page is hidden or closed.
       *
       * The running game is written into the file system of the module and
       * the file system is synchronised with IndexedDB.  A page that embeds
       * the component does not have to do anything for that: the listeners
       * are installed here, because the save belongs to the game, not to the
       * page around it.
       */
      _installSaveOnHide() {
        var flush = function () {
          try {
            var promise = global.LinCityUserData.flush();
            if (promise && typeof promise.catch === 'function') {
              promise.catch(function (e) {
                console.warn('[game-lincity-ng] the savegames could not be ' +
                  'written: ' + e);
              });
            }
          } catch (e) {
            console.warn('[game-lincity-ng] the savegames could not be ' +
              'written: ' + e);
          }
        };
        document.addEventListener('visibilitychange', function () {
          if (document.hidden) { flush(); }
        });
        window.addEventListener('pagehide', flush);
        window.addEventListener('beforeunload', flush);
      }

      _onAssetsUpdate(stats) {
        if (!this._fill || !this._text) { return; }
        var loaded = (stats && stats.loaded) || 0;
        var failed = (stats && stats.failed) || 0;
        var pending = (stats && stats.pending) || 0;
        var done = loaded + failed;
        var total = done + pending;
        var percent = total > 0 ? Math.round(done * 100 / total) : 0;
        this._fill.style.width = percent + '%';
        this._text.textContent = this._label + ' ' + done + ' / ' + total +
          (failed ? ' (' + failed + ' failed)' : '');
        this._dispatch('progress', {
          loaded: loaded, failed: failed, pending: pending, percent: percent
        });
      }

      _onAssetsReady() {
        if (this._overlay) {
          this._overlay.style.opacity = '0';
          this._overlay.style.pointerEvents = 'none';
          // The class as well: a page that has its own rules for the
          // overlay (like the demo page) can hide it with them.
          this._overlay.classList.add('hidden');
          // The overlay is taken out of the layout after the fade-out.  The
          // timer has to be cancellable: the game may start loading the map
          // graphics right after the menu became ready, and a stale timer
          // would hide the overlay while the assets are still being fetched.
          if (this._hideTimer) {
            clearTimeout(this._hideTimer);
          }
          var self = this;
          this._hideTimer = setTimeout(function () {
            self._hideTimer = 0;
            if (self._overlay) { self._overlay.style.display = 'none'; }
          }, 400);
        }
        this._markReady();
      }

      _onAssetsBusy(label) {
        if (label) { this._label = label; }
        if (!this._overlay) { return; }
        if (this._hideTimer) {
          clearTimeout(this._hideTimer);
          this._hideTimer = 0;
        }
        this._overlay.style.display = 'flex';
        this._overlay.style.opacity = '1';
        this._overlay.style.pointerEvents = 'auto';
        this._overlay.classList.remove('hidden');
      }

      _markReady() {
        if (this._ready) { return; }
        this._ready = true;
        this._resolveReady();
        this._dispatch('ready', { language: this.getLanguage() });
      }

      _dispatch(name, detail) {
        var event;
        try {
          event = new CustomEvent(name, { detail: detail, bubbles: false });
        } catch (e) {
          // A browser without CustomEvent (very old ones).
          event = document.createEvent('CustomEvent');
          event.initCustomEvent(name, false, false, detail);
        }
        this.dispatchEvent(event);
      }

      _fail(err) {
        if (this._failed) { return; }
        this._failed = true;
        var error = (err instanceof Error) ? err : new Error(String(err));
        this.error = error;
        console.error('[game-lincity-ng] ' + error.message);
        try { this._rejectReady(error); } catch (e) { /* ignore */ }
        // The event is dispatched asynchronously: the error can happen while
        // the element is upgraded (when the script of the component is
        // loaded), and a page that installs its listener in the next script
        // would miss a synchronous event.
        //
        // A listener that is installed even later misses the event: the
        // reliable ways to notice the failure are the rejected promise
        // "whenReady" and the property "error" of the element.
        var self = this;
        setTimeout(function () { self._dispatch('error', error); }, 0);
      }

      async _start() {
        var base = this._baseUrl();
        var width = this._size('width');
        var height = this._size('height');
        var self = this;

        await loadEngine(base);

        var factory = global.LinCityNGModule;
        if (typeof factory !== 'function') {
          throw new Error('the script ' + base + 'lincity-ng.js did not ' +
            'export a factory function (window.LinCityNGModule)');
        }

        // The game reads these four variables when it starts.
        global.__lincityCanvasSelector = '#' + this._canvasId;
        this._currentLanguage = this._language();
        global.__lincityLanguage = this._currentLanguage;
        global.__lincityAssetBase = base + 'assets/';
        if (this._fontBytes && this._fontBytes.length) {
          // The font of the host replaces the built-in CJK font of the game:
          // the built-in one is not fetched at all then.
          global.__lincityFont = new Uint8Array(this._fontBytes);
        }
        this._globalsSet = true;

        var moduleArg = {
          // The arguments of the program: emscripten puts the name of the
          // program in front of them, so the name must not be added here.
          arguments: ['--size', width + 'x' + height],
          locateFile: function (path) {
            return new URL(path, base).href;
          },
          preRun: [function (mod) {
            // With MODULARIZE the module is not a global any more: the
            // closure variable is the module itself.  Emscripten calls the
            // hook with the module as its first argument (libcore.js:
            // "callbacks.shift()(Module)"), so the argument is used first.
            var m = mod || self._module || self._moduleArg || moduleArg;
            if (!m || !m.FS) { m = global.Module || m; }
            try {
              global.LinCityUserData.setupUserDataModule(m);
            } catch (e) {
              console.warn('[game-lincity-ng] the user data directory could ' +
                'not be prepared: ' + e);
            }
          }]
        };

        this._moduleArg = moduleArg;
        var mod = await factory(moduleArg);
        this._module = mod || moduleArg;
        global.LinCityUserData.attachModule(this._module);
      }
    };

    if (!customElements.get('game-lincity-ng')) {
      customElements.define('game-lincity-ng', GameLincityNg);
    }
    global.GameLincityNg = GameLincityNg;
  }

})(typeof window !== 'undefined' ? window : this);
