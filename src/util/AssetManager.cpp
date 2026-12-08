/* ---------------------------------------------------------------------- *
 * src/util/AssetManager.cpp
 * This file is part of Lincity-NG.
 *
 * Copyright (C) 2026      LinCity-NG web port
 *
 * This program is free software; you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation; either version 2 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License along
 * with this program; if not, write to the Free Software Foundation, Inc.,
 * 51 Franklin Street, Fifth Floor, Boston, MA 02110-1301 USA.
** ---------------------------------------------------------------------- */

/**
 * @file AssetManager.cpp
 */

#include "util/AssetManager.hpp"

#include <emscripten/emscripten.h>  // for EMSCRIPTEN_KEEPALIVE

#include <fmt/base.h>                // for println
#include <fmt/format.h>              // for format

#include <algorithm>                 // for sort
#include <cctype>                    // for isspace
#include <cstdlib>                   // for free
#include <cstring>                   // for strtoull
#include <exception>                 // for exception
#include <map>                       // for map
#include <memory>                    // for shared_ptr, make_shared
#include <set>                       // for set
#include <utility>                   // for move

// ---------------------------------------------------------------------------
// The JavaScript side of the bridge.
//
// The request queue lives in JavaScript: that way the concurrency limit and
// the progress statistics for the loading screen are in one place, and the
// C++ side only has to deal with "a path arrived" / "a path failed".
//
// The state is kept in a global object, because the body of an EM_JS block
// becomes a function and its local variables would be lost between calls.
// ---------------------------------------------------------------------------

EM_JS(void, js_assets_init, (const char* baseUrl), {
  var base = UTF8ToString(baseUrl);
  var q = {
    base: base,
    pending: [],     // paths that are queued but not started yet
    inflight: {},    // path -> true (queued or in flight)
    active: 0,       // number of fetches in flight
    maxActive: 6,    // concurrency limit
    requested: 0,
    loaded: 0,
    failed: 0,
    bytes: 0,

    snapshot: function() {
      return {
        pending: this.pending.length + this.active,
        loaded: this.loaded,
        failed: this.failed,
        requested: this.requested,
        bytes: this.bytes
      };
    },

    update: function() {
      if (typeof globalThis.__lincityAssetsUpdate === 'function') {
        try { globalThis.__lincityAssetsUpdate(this.snapshot()); } catch (e) { }
      }
    },

    pump: function() {
      while (this.active < this.maxActive && this.pending.length > 0) {
        var p = this.pending.shift();
        this.active++;
        this.fetchOne(p);
      }
      this.update();
    },

    request: function(p) {
      if (this.inflight[p]) { return false; }
      this.inflight[p] = true;
      this.requested++;
      this.pending.push(p);
      this.pump();
      return true;
    },

    fetchOne: function(p) {
      var q = this;
      var settled = false;
      var settle = function(ok) {
        if (settled) { return; }
        settled = true;
        delete q.inflight[p];
        q.active--;
        if (ok) { q.loaded++; } else { q.failed++; }
        q.pump();
      };
      var url = q.base + p;
      // "no-cache" (not "no-store"): the request always reaches the server,
      // so every asset stays visible in the Network panel and the fetch is
      // still on demand, but a server that sends ETag / Last-Modified can
      // answer 304 and the bytes are not transferred again on the next page
      // load.  "default" would be wrong here: a cached asset would produce no
      // network request at all, which makes the on demand fetching invisible
      // and breaks the request counts of scripts/verify-web.js.
      fetch(url, { cache: 'no-cache' })
        .then(function(r) {
          if (!r.ok) {
            throw new Error('HTTP ' + r.status + ' ' + r.statusText);
          }
          return r.arrayBuffer();
        })
        .then(function(buf) {
          var bytes = new Uint8Array(buf);
          var len = bytes.length > 0 ? bytes.length : 1;
          var ptr = Module._malloc(len);
          if (!ptr) { throw new Error('malloc failed for ' + len + ' bytes'); }
          // The module scope HEAPU8 is always the *current* view (it is
          // replaced when the heap grows); Module.HEAPU8 would be a stale
          // snapshot with ALLOW_MEMORY_GROWTH.
          var heap = (typeof HEAPU8 !== 'undefined') ? HEAPU8 : Module.HEAPU8;
          heap.set(bytes, ptr);
          // The C++ side takes ownership of the buffer and frees the path.
          var pathPtr = Module.stringToNewUTF8(p);
          q.bytes += bytes.length;
          Module._asset_on_ready(pathPtr, ptr, bytes.length);
          settle(true);
        })
        .catch(function(e) {
          console.warn('[assets] failed to fetch ' + p + ': ' + e);
          var pathPtr = Module.stringToNewUTF8(p);
          try { Module._asset_on_error(pathPtr); } catch (e2) { }
          settle(false);
        });
    }
  };
  globalThis.__lincityAssetQueue = q;
  // A hook for the tests and for debugging: it fetches an asset that the
  // game did not ask for.  A missing file ends up in the error callback.
  globalThis.__lincityAssetRequest = function(p) { return q.request(p); };
  q.update();
});

EM_JS(void, js_assets_request, (const char* path), {
  var p = UTF8ToString(path);
  var q = globalThis.__lincityAssetQueue;
  if (!q) {
    console.error('[assets] the asset queue is not initialised');
    return;
  }
  q.request(p);
});

EM_JS(void, js_assets_bootstrap_done, (void), {
  if (typeof globalThis.__lincityAssetsReady === 'function') {
    try { globalThis.__lincityAssetsReady(); } catch (e) { }
  }
});

EM_JS(void, js_assets_busy, (const char* label), {
  if (typeof globalThis.__lincityAssetsBusy === 'function') {
    try { globalThis.__lincityAssetsBusy(UTF8ToString(label)); } catch (e) { }
  }
});

namespace assets {
namespace {

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

struct AssetEntry {
  std::vector<uint8_t> data;   ///< the bytes of the asset
  bool ready = false;
  bool failed = false;
  bool inflight = false;
};

/** One node of a recursively fetched XML tree. */
struct TreeNode {
  std::string path;
  std::function<void()> done;
  int outstanding = 0;   ///< number of things that still have to settle
  bool arrived = false;  ///< the file itself has arrived
  bool fired = false;    ///< done() has been queued
  /** The XML documents on the path from the root of the tree to this node.
      It is used to break import cycles (a document that imports itself,
      directly or indirectly). */
  std::shared_ptr<const std::set<std::string> > ancestors;
};

/** A group of assets that are waited for together (see whenAll()). */
struct WaitGroup {
  size_t remaining = 0;
  std::function<void()> done;
};

std::map<std::string, AssetEntry> g_assets;
std::map<std::string, std::vector<std::function<void()>>> g_settleWaiters;
std::set<std::string> g_manifest;
std::map<std::string, size_t> g_manifestSizes;
std::vector<std::function<void()>> g_callbacks;
std::vector<std::shared_ptr<TreeNode>> g_treeNodes;
std::string g_baseUrl = "assets/";
std::string g_fsRoot = "/assets";
size_t g_requested = 0;
size_t g_loaded = 0;
size_t g_failed = 0;
size_t g_bytes = 0;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------

std::string trim(const std::string& s) {
  size_t b = 0;
  size_t e = s.size();
  while (b < e && std::isspace(static_cast<unsigned char>(s[b]))) { b++; }
  while (e > b && std::isspace(static_cast<unsigned char>(s[e - 1]))) { e--; }
  return s.substr(b, e - b);
}

bool endsWithIgnoreCase(const std::string& s, const std::string& suffix) {
  if (s.size() < suffix.size()) { return false; }
  for (size_t i = 0; i < suffix.size(); i++) {
    if (std::tolower(static_cast<unsigned char>(s[s.size() - suffix.size() + i]))
        != std::tolower(static_cast<unsigned char>(suffix[i])))
    {
      return false;
    }
  }
  return true;
}

bool isImageName(const std::string& s) {
  return endsWithIgnoreCase(s, ".png") || endsWithIgnoreCase(s, ".jpg")
      || endsWithIgnoreCase(s, ".jpeg") || endsWithIgnoreCase(s, ".gif");
}

bool isXmlName(const std::string& s) {
  return endsWithIgnoreCase(s, ".xml");
}

bool isNameStart(char c) {
  return std::isalpha(static_cast<unsigned char>(c)) || c == '_';
}

bool isNameChar(char c) {
  return std::isalnum(static_cast<unsigned char>(c)) || c == '_' || c == '-'
      || c == ':' || c == '.';
}

/**
 * Scan an XML document for the attributes that reference other resources.
 *
 * The scan is done on the text level (not with a parser), because the
 * referenced documents may not be in memory yet.  "src" is used by Import,
 * Image, Document and DocumentImage, "background" is used by Panel (and by
 * the styles, where it carries a colour instead of a file name -- those
 * values are filtered out by the caller).
 *
 * The scanner is deliberately tolerant: it skips comments, it accepts
 * single or double quotes and it ignores every attribute that is not
 * "src" or "background".
 */
void scanReferences(const std::string& text, std::vector<std::string>& refs) {
  const size_t n = text.size();
  size_t i = 0;
  while (i < n) {
    // Skip comments.
    if (text.compare(i, 4, "<!--") == 0) {
      size_t e = text.find("-->", i + 4);
      i = (e == std::string::npos) ? n : e + 3;
      continue;
    }
    if (!isNameStart(text[i])) { i++; continue; }

    size_t start = i;
    while (i < n && isNameChar(text[i])) { i++; }
    std::string name = text.substr(start, i - start);

    size_t j = i;
    while (j < n && std::isspace(static_cast<unsigned char>(text[j]))) { j++; }
    if (j >= n || text[j] != '=') { continue; }
    j++;
    while (j < n && std::isspace(static_cast<unsigned char>(text[j]))) { j++; }
    if (j >= n || (text[j] != '"' && text[j] != '\'')) { continue; }

    char quote = text[j];
    size_t vstart = j + 1;
    size_t vend = text.find(quote, vstart);
    if (vend == std::string::npos) { break; }
    std::string value = text.substr(vstart, vend - vstart);
    i = vend + 1;

    if (name != "src" && name != "background") { continue; }
    std::string v = trim(value);
    if (v.empty()) { continue; }
    // A style background is a colour, not a file.
    if (v[0] == '#') { continue; }
    refs.push_back(v);
  }
}

void parseManifest(const std::string& text) {
  size_t pos = 0;
  while (pos <= text.size()) {
    size_t eol = text.find('\n', pos);
    bool last = (eol == std::string::npos);
    if (last) { eol = text.size(); }
    std::string line = text.substr(pos, eol - pos);
    if (!line.empty() && line.back() == '\r') { line.pop_back(); }
    if (!line.empty()) {
      size_t tab = line.find('\t');
      std::string p = (tab == std::string::npos) ? line : line.substr(0, tab);
      size_t bytes = 0;
      if (tab != std::string::npos) {
        bytes = static_cast<size_t>(strtoull(line.c_str() + tab + 1, nullptr, 10));
      }
      g_manifest.insert(p);
      g_manifestSizes[p] = bytes;
    }
    if (last) { break; }
    pos = eol + 1;
  }
}

/** Queue a callback for the next tick(). */
void queueCallback(std::function<void()> cb) {
  if (cb) { g_callbacks.push_back(std::move(cb)); }
}

/** Hand the waiters of a settled asset over to the callback queue. */
void notifySettled(const std::string& path) {
  auto it = g_settleWaiters.find(path);
  if (it == g_settleWaiters.end()) { return; }
  std::vector<std::function<void()>> waiters;
  waiters.swap(it->second);
  g_settleWaiters.erase(it);
  for (auto& w : waiters) { queueCallback(std::move(w)); }
}

void checkTreeDone(const std::shared_ptr<TreeNode>& node);

void treeFileArrived(const std::shared_ptr<TreeNode>& node) {
  if (node->arrived) { return; }
  node->arrived = true;
  node->outstanding--;

  const std::vector<uint8_t>* bytes = get(node->path);
  if (!bytes) {
    fmt::println(stderr, "warning: the asset {} could not be loaded", node->path);
    checkTreeDone(node);
    return;
  }

  std::string text(reinterpret_cast<const char*>(bytes->data()), bytes->size());
  std::vector<std::string> refs;
  scanReferences(text, refs);

  for (const std::string& ref : refs) {
    if (isImageName(ref)) {
      node->outstanding++;
      whenSettled(ref, [node]() {
        node->outstanding--;
        checkTreeDone(node);
      });
      request(ref);
    }
    else if (isXmlName(ref)) {
      if (node->ancestors && node->ancestors->count(ref)) {
        // An import cycle: the document is already being loaded further up
        // in the tree, so it does not have to be loaded again.
        fmt::println(stderr,
          "warning: the import cycle in {} ({} is already being loaded) is ignored",
          node->path, ref);
        continue;
      }
      auto child = std::make_shared<TreeNode>();
      child->path = ref;
      child->outstanding = 1;
      auto ancestors = std::make_shared<std::set<std::string> >(
        node->ancestors ? *node->ancestors : std::set<std::string>());
      ancestors->insert(node->path);
      child->ancestors = ancestors;
      child->done = [node]() {
        node->outstanding--;
        checkTreeDone(node);
      };
      g_treeNodes.push_back(child);
      node->outstanding++;
      whenSettled(ref, [child]() { treeFileArrived(child); });
      request(ref);
    }
    else {
      fmt::println(stderr,
        "warning: ignoring the unknown reference {:?} in {}", ref, node->path);
    }
  }
  checkTreeDone(node);
}

void checkTreeDone(const std::shared_ptr<TreeNode>& node) {
  if (node->fired) { return; }
  if (node->outstanding > 0) { return; }
  node->fired = true;
  if (node->done) { queueCallback(node->done); }

  // Drop the finished nodes.  The shared_ptr of the caller keeps the node
  // alive while it is being processed.
  for (auto it = g_treeNodes.begin(); it != g_treeNodes.end(); ) {
    if ((*it)->fired) { it = g_treeNodes.erase(it); } else { ++it; }
  }
}

} // namespace

// ---------------------------------------------------------------------------
// The callbacks of the JavaScript bridge.  They are called by JavaScript
// whenever a fetch has settled.
// ---------------------------------------------------------------------------

extern "C" EMSCRIPTEN_KEEPALIVE void
asset_on_ready(const char* path, uint8_t* data, size_t len) {
  // The path was allocated by stringToNewUTF8() on the JavaScript side.
  std::string p = path ? path : "";
  if (path) { free(const_cast<char*>(path)); }

  AssetEntry& e = g_assets[p];
  if (e.ready) {
    // A duplicate notification: drop the new buffer.
    if (data) { free(data); }
    return;
  }
  // The buffer was allocated with Module._malloc(); the C++ side takes
  // ownership of it, so it is copied into the asset table and freed.
  if (data) {
    e.data.assign(data, data + len);
    free(data);
  }
  e.ready = true;
  e.failed = false;
  e.inflight = false;
  g_loaded++;
  g_bytes += e.data.size();

  if (p == "assets.idx") {
    parseManifest(std::string(reinterpret_cast<const char*>(e.data.data()),
                               e.data.size()));
  }
  notifySettled(p);
}

extern "C" EMSCRIPTEN_KEEPALIVE void
asset_on_error(const char* path) {
  std::string p = path ? path : "";
  if (path) { free(const_cast<char*>(path)); }

  AssetEntry& e = g_assets[p];
  if (e.ready) { return; }   // a late error after a success
  e.failed = true;
  e.inflight = false;
  g_failed++;
  fmt::println(stderr, "warning: the asset {} could not be fetched", p);
  notifySettled(p);
}

// ---------------------------------------------------------------------------
// The public interface
// ---------------------------------------------------------------------------

void init(const std::string& baseUrl) {
  g_baseUrl = baseUrl;
  if (g_baseUrl.empty() || g_baseUrl.back() != '/') { g_baseUrl += '/'; }
  js_assets_init(g_baseUrl.c_str());
}

void setFsRoot(const std::string& root) {
  g_fsRoot = root;
  while (!g_fsRoot.empty() && g_fsRoot.back() == '/') { g_fsRoot.pop_back(); }
}

void request(const std::string& path) {
  if (path.empty()) { return; }
  auto it = g_assets.find(path);
  if (it != g_assets.end()
      && (it->second.ready || it->second.failed || it->second.inflight))
  {
    return;
  }
  AssetEntry& e = g_assets[path];
  e.inflight = true;
  g_requested++;
  js_assets_request(path.c_str());
}

bool isReady(const std::string& path) {
  auto it = g_assets.find(path);
  return it != g_assets.end() && it->second.ready;
}

const std::vector<uint8_t>* get(const std::string& path) {
  auto it = g_assets.find(path);
  if (it == g_assets.end() || !it->second.ready) { return nullptr; }
  return &it->second.data;
}

bool exists(const std::string& path) {
  if (isReady(path)) { return true; }
  return g_manifest.count(path) > 0;
}

void release(const std::string& path) {
  auto it = g_assets.find(path);
  if (it == g_assets.end()) { return; }
  g_bytes -= it->second.data.size();
  it->second.data.clear();
  it->second.data.shrink_to_fit();
  // The asset is not ready any more: a later request fetches it again.
  it->second.ready = false;
}

size_t pendingCount() {
  size_t n = 0;
  for (const auto& entry : g_assets) {
    if (entry.second.inflight) { n++; }
  }
  return n;
}

Stats stats() {
  Stats s;
  s.requested = g_requested;
  s.loaded = g_loaded;
  s.failed = g_failed;
  s.pending = pendingCount();
  s.bytes = g_bytes;
  return s;
}

void tick() {
  // The callbacks may queue new callbacks (a loadTree() that finds another
  // XML file, for example), so the queue is drained in a loop.
  while (!g_callbacks.empty()) {
    std::vector<std::function<void()>> batch;
    batch.swap(g_callbacks);
    for (auto& cb : batch) {
      if (!cb) { continue; }
      try {
        cb();
      }
      catch (const std::exception& e) {
        // A failing callback must not take the whole game down.
        fmt::println(stderr, "error: an asset callback failed: {}", e.what());
      }
      catch (...) {
        fmt::println(stderr,
          "error: an asset callback failed with an unknown exception");
      }
    }
  }
}

void whenAll(const std::vector<std::string>& paths, std::function<void()> done) {
  std::vector<std::string> waiting;
  for (const std::string& p : paths) {
    request(p);
    auto it = g_assets.find(p);
    if (it == g_assets.end() || (!it->second.ready && !it->second.failed)) {
      waiting.push_back(p);
    }
  }
  if (waiting.empty()) {
    queueCallback(std::move(done));
    return;
  }
  // The callback has to run exactly once, after the LAST of the assets has
  // settled, so the waiters share a counter.
  auto group = std::make_shared<WaitGroup>();
  group->remaining = waiting.size();
  group->done = std::move(done);
  for (const std::string& p : waiting) {
    g_settleWaiters[p].push_back([group]() {
      if(group->remaining == 0)
        return;
      group->remaining--;
      if(group->remaining == 0)
        queueCallback(group->done);
    });
  }
}

void whenSettled(const std::string& path, std::function<void()> done) {
  auto it = g_assets.find(path);
  if (it != g_assets.end() && (it->second.ready || it->second.failed)) {
    queueCallback(std::move(done));
    return;
  }
  g_settleWaiters[path].push_back(std::move(done));
}

void loadTree(const std::string& rootXmlPath, std::function<void()> done) {
  loadTree(rootXmlPath, std::vector<std::string>(), std::move(done));
}

void loadTree(const std::string& rootXmlPath,
              const std::vector<std::string>& extraAssets,
              std::function<void()> done) {
  auto root = std::make_shared<TreeNode>();
  root->path = rootXmlPath;
  root->done = std::move(done);
  root->outstanding = 1;   // the root file itself
  root->ancestors = std::make_shared<std::set<std::string> >();
  g_treeNodes.push_back(root);

  whenSettled(rootXmlPath, [root]() { treeFileArrived(root); });
  request(rootXmlPath);

  for (const std::string& extra : extraAssets) {
    root->outstanding++;
    whenSettled(extra, [root]() {
      root->outstanding--;
      checkTreeDone(root);
    });
    request(extra);
  }
}

void notifyUiReady() {
  js_assets_bootstrap_done();
}

void notifyUiBusy(const std::string& label) {
  js_assets_busy(label.c_str());
}

std::string toKey(const std::filesystem::path& path) {  std::string s = path.generic_string();
  if (!g_fsRoot.empty() && s.compare(0, g_fsRoot.size(), g_fsRoot) == 0) {
    s = s.substr(g_fsRoot.size());
  }
  while (!s.empty() && s.front() == '/') { s.erase(0, 1); }
  while (s.size() >= 2 && s[0] == '.' && s[1] == '/') { s = s.substr(2); }
  return s;
}

std::vector<std::string> list(const std::string& prefix) {
  std::vector<std::string> result;
  for (const std::string& p : g_manifest) {
    if (p.compare(0, prefix.size(), prefix) == 0) { result.push_back(p); }
  }
  std::sort(result.begin(), result.end());
  return result;
}

} // namespace assets


/** @file util/AssetManager.cpp */
