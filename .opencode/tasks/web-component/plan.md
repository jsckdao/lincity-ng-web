# 技术方案：可嵌入的 Web Component + IndexedDB 数据库改名

任务短名：`web-component`

## 一、现状（已核实）

| 事实 | 出处 |
|---|---|
| 网页外壳是 `scripts/web/index.html`（828 行），构建时复制到 `web/index.html` | `scripts/build-web.sh` 第 5 步 |
| emscripten 产物**没有** `MODULARIZE`：脚本用全局 `Module` 对象 | `CMakeLists.txt` 的 `add_link_options` |
| `Module["IDBFS"]` 就是内部那个 `IDBFS` 对象（同一个引用），它的 `indexedDB()` 是一个**可覆盖的属性** | `web/lincity-ng.js` 里 `Module["IDBFS"]=IDBFS` |
| IDBFS 用 `mount.mountpoint`（现在是 `/userdata`）当**数据库名**：`IDBFS.indexedDB().open(name, 21)` | emsdk `src/lib/libidbfs.js` 的 `getDB()` |
| SDL3 用 `document.querySelector(canvas_id)` 找画布，默认选择器 `#canvas`；可以用 `SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR` 改 | `wasm-deps/src/SDL3/src/video/emscripten/SDL_emscriptenvideo.c` |
| `document.querySelector` **穿不过 shadow DOM** → 组件的画布必须放在**普通 DOM**里 | 同上 |
| 资源基址是**相对** URL `"assets/"` → `fetch()` 相对**文档**解析，嵌到别的目录会取错 | `src/util/AssetManager.cpp` 的 `init()` |
| 游戏的分辨率来自配置 `videoX/videoY`（默认 1024x768），命令行有 `-S/--size WxH` | `src/lincity-ng/Config.cpp` |
| emscripten 会把 `Module.arguments` 交给 `main()` 的 argv（argv[0] 是程序名） | emsdk `src/postamble.js` |
| `INCOMING_MODULE_JS_API` 含 `arguments` / `canvas` / `locateFile` / `preRun` | emsdk `src/settings.js` |
| `handleException()` 对 `'unwind'`（`simulate_infinite_loop=1` 抛的）**不重新抛出** → `MODULARIZE` 下工厂的 promise 会正常 resolve | emsdk `src/lib/libcore.js` |

## 二、总体方案

```
                    ┌───────────────────────────────┐
  宿主页���           │  <game-lincity-ng lang="de">   │
  <script src=…>    │    └ canvas + 进度遮罩         │
  <game-lincity-ng> └───────────────────────────────┘
        │                          ▲
        │ 1. 注入 <script src=base/lincity-ng.js>
        │ 2. 设置 3 个全局钩子
        │ 3. await LinCityNGModule({...})   ← MODULARIZE 工厂
        ▼                          │
  web/lincity-ng.js ──────────────┘
```

### 2.1 构建改成 MODULARIZE

`CMakeLists.txt` 的 `add_link_options` 增加：

```
"-sMODULARIZE=1"
"-sEXPORT_NAME=LinCityNGModule"
```

理由：`MODULARIZE=0` 时 emscripten 的脚本会**读取并覆盖全局 `Module`**，宿主页面上
别的 wasm 程序会被砸掉；`MODULARIZE=1` 时脚本只导出一个工厂函数
`LinCityNGModule(moduleArg)`，返回 `Promise<Module>`，不碰任何全局变量
（满足 A-6）。

`MODULARIZE` 下 `run()` 是在工厂函数里 `await` 的，`main()` 因为
`simulate_infinite_loop=1` 抛出的 `'unwind'` 会被 `handleException()` 吞掉 →
工厂的 promise 正常 resolve（此时主菜单还在异步加载资源）。

`web/index.html` 必须相应改成调用工厂，并且**继续把实例挂在 `window.Module` 上**
（验证脚本的 51 处 `Module.xxx` 依赖它，见 A-7）。

### 2.2 C++ 侧的三个钩子（`src/lincity-ng/main.cpp`）

宿主页面（或组件）在启动游戏**之前**设置三个全局变量，游戏读取它们：

| 全局变量 | 含义 | 不设置时的行为 |
|---|---|---|
| `globalThis.__lincityCanvasSelector` | 画布的 CSS 选择器（SDL 的 hint） | `#canvas`（SDL 的默认） |
| `globalThis.__lincityLanguage` | 启动语言（`de` / `zh_CN` / `autodetect`） | 配置里的语言 → 浏览器语言 |
| `globalThis.__lincityAssetBase` | 资源基址（绝对或相对 URL） | `assets/` |

实现方式沿用 `main.cpp` 里已有的 `js_browser_language()` 模式：一个 `EM_JS`
函数把字符串写进调用者给的 `char` 缓冲区（C++ 侧不持有 JS 的内存）。

* `js_canvas_selector()` → 在 `main()` 里 `initVideo()` **之前**
  `SDL_SetHint(SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR, sel)`。
* `js_language_override()` → 在 `detectLanguage()` 里**优先**于配置；
  归一化用已有的 `catalogName()`（`zh-CN`→`zh_CN`，`zh`→`zh_CN`，`en_*`→`en`）；
  只有在**确实有消息目录**（`assets::exists("locale/<name>.json")`，`en` 除外）
  时才采用；采用后写进配置（`getConfig()->language.set(name)`），
  这样选项菜单里显示的就是真正在用的语言。
* `js_asset_base()` → `bootstrap()` 里 `assets::init(base)`。

`detectLanguage()` 是在清单（`assets.idx`）加载完之后才调用的，所以那时
`assets::exists()` 是可用的。

### 2.3 IndexedDB 改名（`scripts/web/game-lincity-ng.js` 里的共享逻辑）

IDBFS 的数据库名是挂载点（`/userdata`）。改名的办法是覆盖
`Module.IDBFS.indexedDB`：

```js
Module.IDBFS.indexedDB = function () {
  return {
    open: function (name, version) {
      return indexedDB.open('lincity_ng_userdata', version);
    }
  };
};
```

`Module.IDBFS` 与内部 `IDBFS` 是**同一个对象**（`Module["IDBFS"]=IDBFS`），
而 `getDB()` 每次都重新读 `IDBFS.indexedDB` 这个属性 → 覆盖有效。
这个覆盖必须发生在 `preRun` 里（挂载之前）。

**迁移**：旧库里可能已经有存档。启动时如果旧库 `/userdata` 存在而新库是空的，
就把旧库 `FILE_DATA` 里的记录整条复制到新库（同 key、同 value），成功后再删旧库。
整个过程必须**不阻塞游戏启动**、失败**不致命**（最多警告）。

### 2.4 共享的存档逻辑（`window.LinCityUserData`）

现在这套逻辑（列出/导出/导入/删除）是 `index.html` 里的一段内联脚本。
把它抽到 `scripts/web/game-lincity-ng.js` 里的 `window.LinCityUserData`，
`index.html` 的工具栏和组件的 API **共用**同一份实现（不复制代码）。

API：

| 成员 | 说明 |
|---|---|
| `list()` | `[{name, bytes, mtime}]`，来自游戏推的 `globalThis.__lincityUserData` |
| `read(name)` | `Uint8Array`（`Module.FS.readFile('/userdata/'+name)`） |
| `write(name, bytes)` | 写进 `/userdata` |
| `remove(name)` | 删除 |
| `exportBlob(name)` | `Blob`（字节与库里的一样） |
| `download(name)` | 触发浏览器的下载 |
| `import(file)` | `Promise<{name, message}>`：校验 gzip 魔数 + `<lc-game>` 根元素 + 大小上限；名字不合规则放进空闲的 1..6 号槽位 |
| `flush()` | `Promise`：立刻把内存里的文件写进 IndexedDB |
| `onChange(cb)` | 订阅文件列表的变化 |
| `setStatus(fn)` | 状态回调 `(kind, text)`，`kind` 是 `ok`/`error` |

游戏推送列表的钩子 `globalThis.__lincityUserDataUpdate(list)` 由这个模块接管
（现在在 `index.html` 里）。

### 2.5 组件 `game-lincity-ng`

* 名字：`game-lincity-ng`；类名 `GameLincityNg`；文件 `web/game-lincity-ng.js`
  （源码 `scripts/web/game-lincity-ng.js`）。**只有这一个新增的 js 文件**。
* **普通 DOM**（不用 shadow DOM）：SDL 用 `document.querySelector` 找画布，
  它穿不过 shadow 边界。组件把下面这些节点作为**自己的子节点**插入：
  ```html
  <div class="game-lincity-ng-frame">
    <canvas class="game-lincity-ng-canvas" id="game-lincity-ng-canvas-1"
            width="1024" height="768"></canvas>
    <div class="game-lincity-ng-overlay"><!-- 进度 --></div>
  </div>
  ```
  画布的 id 带序号，保证页面上有别的 `#canvas` 也不冲突。
* 属性：`width`（默认 1024）、`height`（默认 768）、`lang`（默认 `autodetect`）、
  `base`（默认 = 组件脚本自己的目录）。
* 尺寸：`width`/`height` 通过 emscripten 的 `Module.arguments` 传给游戏：
  `['--size', '1280x720']` → 游戏的 `Config::init` 解析 `-S/--size WxH`
  → `videoX/videoY` → SDL 把画布的 width/height 属性设成这个大小。
* 语言：`lang` → `globalThis.__lincityLanguage`。
* 资源基址：`base + 'assets/'` → `globalThis.__lincityAssetBase`。
* 启动流程（`connectedCallback`）：
  1. 已经有一个实例了 → 抛错（游戏是单例：一份 wasm 内存、一个 SDL 窗口、
     一个 IndexedDB 库）。
  2. 建 DOM、装进度遮罩的钩子（`globalThis.__lincityAssetsUpdate/Ready/Busy`）。
  3. 注入 `<script src="base/lincity-ng.js">`（只注入一次）。
  4. 设置三个全局钩子。
  5. `await LinCityNGModule({preRun: [...], arguments: [...], locateFile: ...})`。
     `preRun` 里做 IDBFS 的改名 + 迁移 + 挂载 `/userdata`。
  6. 游戏调用 `globalThis.__lincityAssetsReady()` → 组件 resolve `whenReady`、
     派发 `ready` 事件。
* API（方法 + 事件）：
  | 名字 | 说明 |
  |---|---|
  | `whenReady` | `Promise`，主菜单可以交互时 resolve |
  | `listSaves()` | `[{name, bytes, mtime}]` |
  | `exportSave(name)` | `Blob`（字节相同，桌面版能读） |
  | `downloadSave(name)` | 触发下载 |
  | `importSave(file)` | `Promise<{name, message}>` |
  | `deleteSave(name)` | 删一个文件 |
  | `flush()` | `Promise`，立刻落盘 |
  | `getCanvas()` | 画布元素 |
  | 事件 | `ready`、`saves-changed`（detail = 列表）、`progress`（detail = 进度）、`error`（detail = 错误） |

### 2.6 `index.html` 的改动

* 用 `LinCityNGModule({...})` 代替自动启动，并且**继续**把实例挂到
  `window.Module`（验证脚本依赖）。
* 存档工具栏改成调用 `LinCityUserData`（DOM 的 id、类名、
  `window.__lincitySavesStatus` 的格式全部保持不变，验证脚本依赖它们）。
* 加载顺序：`<script src="game-lincity-ng.js">` 必须在 `lincity-ng.js` 之前
  （组件要提供 `LinCityUserData` 和 IDBFS 的改名）。

## 三、分工

| 子任务 | 内容 | 谁做 |
|---|---|---|
| S-1 | `CMakeLists.txt`（MODULARIZE）+ `main.cpp`（三个钩子）+ 重新构建 | executor |
| S-2 | `scripts/web/game-lincity-ng.js`（组件 + `LinCityUserData`）+ `index.html` 改造 | executor |
| S-3 | `build-web.sh` 复制新文件、示例页、README | 主负责人 |
| S-4 | 验证脚本新增 run 11（组件）+ 数据库名断言 | 主负责人 |
| S-5 | 复核（读 diff）、自己重跑构建与全部验证、提交 | 主负责人 |

S-1 与 S-2 改的文件不重叠（`CMakeLists.txt`/`main.cpp` ↔ `scripts/web/*`），
可以并行。

## 四、实际实现与计划的差异

1. **`LinCityUserData` 多导出三个成员**：`module()`（模块实例，没创建时是 `null`）、
   `attachModule(m)`、`setupUserDataModule(m)`。计划里只写了「工具函数」，
   实际上页面和组件都需要拿到模块实例（MODULARIZE 之后没有全局 `Module` 了）。
2. **迁移里多做了两件计划外的事**：
   - **键的归一化**：IDBFS 存的键是**全路径**（`/userdata/<名字>`），
     迁移把相对名和全路径都归一化成全路径；
   - **mode 的修复**：只有权限位（`0644`）而没有类型位（`0100644`）的记录，
     IDBFS 读不回来（`node type not supported`）→ 迁移补上类型位。
3. **`scripts/serve.js` 改了**：它没有目录索引 → 组件的测试页面（放在子目录里）
   打不开 → 服务器改成遇到目录就回退到它的 `index.html`。
4. **组件的 `error` 事件可能收不到**（元素升级时启动就失败的话，事件在页面装
   监听器之前就派发了）→ 可靠的通道是 `whenReady` 被 reject 和元素上的 `error` 属性。
5. **工具栏的逻辑全部搬到了共享模块**（计划里就是要求的），`index.html` 里只剩
   DOM 和事件绑定（约 330 行 → 约 120 行）。

## 五、注意事项（踩过的坑）

- `verify-web.js` 里**不要**用 `path` 当局部变量名（会遮蔽 Node 的 `path` 模块）。
- 语言列表是 `std::set`（**排序**）→ 验证脚本里点几次 `>` 取决于打包了几个
  目录，必须按清单算。
- 凡是断言「某个目录」的，都要检查是不是写死了具体语言。
- `web/`、`wasm-deps/`、`build/web`、`.codegraph/` 已 gitignore。
- 提交身份：`git -c user.name="LinCity-NG Web Port" -c user.email="webport@localhost" commit`。

---

## 第三轮（2026-12-09）：宿主字体 + 锁定 + 隐藏选项 + 接入文档

用户决策（全部确认）：
1. 宿主字体**替换**内置 CJK 字体（内置那 1 MB 不再下载），缺字时 stderr 警告。
2. **做度量对齐**：把 `scripts/match-font-metrics.py` 的逻辑移植成 C++，注入前原地改写
   `hhea` + `OS/2`（FreeType 不校验 checksum，不用重算）。原因：SDL_ttf 用**每个字体
   自己的 ascent** 定位字形（`SDL_ttf.c` 的 `CollectGlyphs()`），宿主字体不对齐会让
   中文整体下沉并被行框裁掉底部（`Paragraph.cpp` 只会在 span 更高时撑大行高，
   缓解裁切但不解决基线错位）。
3. 运行期 `setFont()`：主菜单 → 重建 GUI（`pendingGuiRebuild`）；游戏内 → 深度重排
   + `EconomyGraph::createLabels()`。
4. 隐藏选项菜单的 **分辨率 + 语言 + 全屏** 三行（都只从外部传入）。
5. 语言切换只走外部 API：新增 `setLanguage()`（游戏内 `setLang()` + GUI 重建）。
6. **新增锁**：`fontLocked` / `languageLocked` 属性（+ 反射属性 `font-locked` /
   `language-locked`），**运行期可随时改**；锁定时 `setFont()` / `setLanguage()` 抛
   `Error`、改 `lang` 属性被忽略（console 警告）。锁只管运行期，**启动时的初始值仍生效**。
7. 独立页面删除：`scripts/web/index.html` 缩成**只含 `<game-lincity-ng>` 的极简宿主**
   （无工具栏、无游戏逻辑），根 URL 仍可玩。
8. 新增组件接入文档 `scripts/web/README.md`（`web/` 是 gitignore 的，所以源文件放
   `scripts/web/`，`build-web.sh` 复制成 `web/README.md`）。

### C++ 契约（子任务必须严格照此命名）

```cpp
// main.cpp —— 宿主字体（启动时，替代 fetch 内置字体）
EM_JS(int,  js_host_font_length, (), { ... });          // globalThis.__lincityFont 的字节数
EM_JS(void, js_host_font_copy, (uint8_t* dst, int cap), { ... });
// 导出（JS 用 module._xxx 调用）
extern "C" EMSCRIPTEN_KEEPALIVE int font_set_cjk(const uint8_t* data, int len);  // 0 成功 / -1 字体不可用 / -2 没有 fontManager
extern "C" EMSCRIPTEN_KEEPALIVE int language_set(const char* lang);             // 0 成功；GUI 重建走 pendingGuiRebuild
```

`loadLanguage()` 的 `wantCjk` 分支改成「宿主字体优先」：有 `__lincityFont` → 不再把
`kCjkFontPath` 加进 `needed`（**内置字体一次都不 fetch**）。

### 文件归属（并行子任务不得越界）

| 子任务 | 只能改 |
|---|---|
| WP-1 翻译 | `scripts/translate-catalog.py`(新)、`data/locale/{ko,zh_TW}.po`(新)、`data/locale/CMakeLists.txt` |
| WP-2a C++ | `src/lincity-ng/main.cpp`、`src/gui/FontManager.{hpp,cpp}`、`src/lincity-ng/Game.cpp`、`src/lincity-ng/EconomyGraph.cpp` |
| WP-2b JS | `scripts/web/game-lincity-ng.js` |
| WP-3 选项 | `scripts/prepare-assets.sh`、`src/lincity-ng/MainMenu.cpp` |
| 主负责人 | `scripts/web/{index.html,embed-demo.html,README.md}`、`scripts/build-web.sh`、`data/fonts/*`、`scripts/subset-font.py`、`scripts/verify-web.js`、`README.md`、任务档案 |
