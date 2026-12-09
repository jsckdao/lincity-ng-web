# 状态：可嵌入的 Web Component + IndexedDB 数据库改名

任务短名：`web-component`

## 当前进度

| 阶段 | 状态 |
|---|---|
| 调研（IDBFS 的库名、SDL 的画布选择器、MODULARIZE 的语义） | ✅ 完成 |
| 任务档案（task.md / plan.md / state.md） | ✅ 完成 |
| S-1 构建改 MODULARIZE + C++ 的三个钩子 | ✅ 完成（executor 实现，主负责人复核） |
| S-2 `game-lincity-ng.js`（组件 + `LinCityUserData`）+ `index.html` 改造 | ✅ 完成（executor 实现，主负责人复核并修了两个 bug） |
| S-3 `build-web.sh` 复制新文件、示例页、README | ✅ 完成 |
| S-4 验证脚本新增 run 11 | ✅ 完成（主负责人自己写） |
| S-5 复核 + 重跑构建与全部验证 + 提交 | ✅ 完成 |

**验收：213/213 PASS**（原 196，新增 17 项）。

## 调研得到的事实（都核实过，不是猜的）

1. ℹ️ **IDBFS 的数据库名 = 挂载点**：emscripten 7.0.1 的 `libidbfs.js` 里
   `getDB(mount.mountpoint)` → `indexedDB.open(name, IDBFS_DB_VERSION)`，
   `IDBFS_DB_VERSION` 是 **21**（不是 1）。现在挂载点是 `/userdata`
   → 数据库名就是 `/userdata`。
2. 🔑 **改名不用改 emscripten**：`IDBFS.indexedDB` 是 IDBFS 对象上的一个**属性**
   （`indexedDB: () => indexedDB`），`getDB()` 每次都重新读它 →
   覆盖 `Module.IDBFS.indexedDB` 就能换名字。而 `Module["IDBFS"]` 与内部的
   `$IDBFS` 是**同一个对象**（生成的 js 里就是 `Module["IDBFS"]=IDBFS`）→
   在 `preRun` 里覆盖来得及（`preRun` 在 wasm 实例化之后才跑）。
3. ⚠️ **迁移时必须自己建 `timestamp` 索引**：IDBFS 的 `getRemoteSet()` 用
   `store.index('timestamp')`（`libidbfs.js:226`）→ 索引不存在会抛 DataError。
   迁移时创建的 object store 必须带 `createIndex('timestamp','timestamp',{unique:false})`，
   而且要用**不带版本号**的 `indexedDB.open(name)`（新库 = 版本 1），
   让 IDBFS 之后用版本 21 打开时走一次 upgrade（它会补上索引）。
   迁移完要**关掉连接**，否则 IDBFS 的 upgrade 会被卡住。
4. ⚠️ **IDBFS 记录的值是 `{timestamp: Date, mode: number, contents: Uint8Array}`**
   （`timestamp` 是 **Date 对象**，不是数字）。
5. 🔑 **SDL3 找画布用 `document.querySelector(canvas_id)`**
   （`SDL_emscriptenframebuffer.c:75`、`SDL_emscriptenevents.c:273`）→
   **穿不过 shadow DOM** → 组件的画布必须放在普通 DOM 里。
   选择器可以用 `SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR` 改
   （`SDL_emscriptenvideo.c:583`；默认值来自
   `SDL_PROP_WINDOW_CREATE_EMSCRIPTEN_CANVAS_ID_STRING`，即 `#canvas`）。
6. 🔑 **`document.querySelector('#' + id)`** 这种写法在 SDL 里**不存在**：
   它直接把整个字符串当选择器用（`canvas_id` 就是 `"#canvas"`）→ 组件要给画布
   一个**唯一的 id**，并把 `#<那个 id>` 作为 hint。
7. ℹ️ **`MODULARIZE` 下工厂的 promise 会正常 resolve**：游戏用
   `emscripten_set_main_loop(..., simulate_infinite_loop=1)`，`main()` 抛出的
   `'unwind'` 异常被 `handleException()` 吞掉（`libcore.js`：`e == 'unwind'` →
   `return EXITSTATUS`，**不重新抛出**）→ `run()` 正常结束 → 工厂 resolve。
   → 组件可以 `await LinCityNGModule({...})`，但**这不代表主菜单已经好了**
   （资源是异步取的），「游戏可以玩了」要用 `__lincityAssetsReady()` 判断。
8. ℹ️ **`INCOMING_MODULE_JS_API` 含 `arguments` / `canvas` / `locateFile` / `preRun`**
   → 组件可以用 `arguments: ['--size', '800x600']` 把尺寸传给游戏
   （`Config::init` 解析 `-S/--size WxH` → `videoX/videoY`；**argv[0] 是程序名，
   不要自己加**）。
9. ⚠️ **尺寸一旦是 session 值，`Video.cpp` 里的缩放逻辑就不跑了**
   （`if(getConfig()->videoX.isDefault() && ...)`）→ `--size` 给的是**像素**，
   不会被 devicePixelRatio 放大。
10. ⚠️ **资源基址是相对 URL**：`assets::init("assets/")` → `fetch("assets/...")`
    相对**文档**解析 → 组件必须给**绝对**的基址（`base + 'assets/'`），
    否则嵌到别的目录下会 404。
11. 🔑 **`base` 必须先解析成绝对 URL**：`new URL(path, base)` 在 `base` 是相对
    字符串时会抛异常 → 组件里要先 `new URL(base, document.baseURI).href`。
12. ⚠️ **验证脚本里 `Module` 有 51 处引用** → `index.html` 必须继续把实例挂在
    `window.Module` 上，否则 196 项断言会炸。
13. ℹ️ `indexedDB.databases()`（Chrome 76+）可以列出数据库的名字 → 用来断言
    数据库名。
14. ℹ️ **`simulate_infinite_loop` 与 `MODULARIZE` 的组合是安全的**（见 7）。

## 复核清单（主负责人审 S-2 的产物时逐条看）

24. ⬜ `scripts/web/game-lincity-ng.js` 里的 `preRun` 钩子**用的是回调收到的
    `module` 参数**，不是全局 `Module`（MODULARIZE 模式下没有全局 `Module`）。
    emscripten 的 `callRuntimeCallbacks` 是 `callbacks.shift()(Module)`。
25. ⬜ `LinCityUserData` 内部**不读全局 `Module`**，而是用 `setModule()` 存进来的
    引用（`Module.FS` / `Module.IDBFS` / `Module._persist_flush`）。
26. ⬜ `index.html` 里 `window.Module = await LinCityNGModule({...})` —— 页面上的
    `window.Module` 只是给验证脚本看的。
27. ⬜ 组件的 `base` **先解析成绝对 URL**（`new URL(base, document.baseURI).href`），
    否则 `new URL(path, base)` 会抛异常，`locateFile` 也拿不到绝对的 wasm 路径。
28. ⬜ 组件的画布在**普通 DOM** 里，id 唯一（`game-lincity-ng-canvas-<N>`），
    SDL 的 hint 用 `#game-lincity-ng-canvas-<N>`。
29. ⬜ 组件**没有**用 shadow DOM（SDL 的 `document.querySelector` 穿不过去）。
30. ⬜ 组件里没有 `document.getElementById('canvas')` 之类的写死 id。
31. ⬜ 迁移用的 object store **带 `timestamp` 索引**（IDBFS 的
    `getRemoteSet()` 用 `store.index('timestamp')`，缺了就抛 DataError），
    迁移完**关掉连接**（否则 IDBFS 的 upgrade 会被卡住）。
32. ⬜ 组件里没有 `Module` 全局残留（`grep -n "Module\." scripts/web/game-lincity-ng.js`
    要一条一条看）。
33. ⬜ `index.html` 的工具栏 DOM（id / class / `data-name`）没变，
    `window.__lincitySavesStatus` 的格式没变，`window.__lincityFlush` 还在。
34. ⬜ `scripts/web/index.html` 里 `game-lincity-ng.js` 在 `lincity-ng.js` **之前**加载。
35. ⬜ 组件的 `whenReady` 在 `__lincityAssetsReady()` 之后才 resolve。

## 约束（做这个任务时必须遵守）

15. 🚫 **不要**在 `scripts/web/index.html` 里写死 `#canvas`：组件的画布 id 是
    `game-lincity-ng-canvas-<N>`。
16. 🚫 **不要**用 `document.getElementById('canvas')` 绑定右键菜单 —— 组件的画布
    没有那个 id（在组件内部用 `this.querySelector`）。
17. ⚠️ **组件只能用普通 DOM**（不能 shadow DOM），所以宿主页面能用 CSS 影响到
    组件里的节点 → 组件的类名要带前缀（`game-lincity-ng-*`）。
18. ⚠️ **一个页面只能有一个游戏实例**：一份 wasm 内存、一个 SDL 窗口、一个
    IndexedDB 库 → 第二个实例要报清楚的错。
19. ⚠️ **`--size` 只在第一次启动时生效**（游戏启动后尺寸由 SDL 管）。
20. ⚠️ **`lang` 属性每次启动都赢**（写进配置，选项菜单里显示的就是它）；
    不带属性时行为和从前一样（配置 → 浏览器语言）。
21. 🚫 **不要**把 `mm-cache` 之类的缓存入库（`.gitignore` 已经处理）。
22. ⚠️ **验证脚本里不要用 `path` 当局部变量名**（会遮蔽 Node 的 `path` 模块）。
23. ⚠️ 语言列表是 `std::set`（排序）→ 断言里点几次 `>` 要按清单算。

## 复核时发现并修掉的问题

24. 🐞 **S-2 的第一版 `index.html` 里 `__lincityFlush` 调用了
    `window.LinCityUserData.module()`，但那个函数没有导出** → 每次页面隐藏都会抛
    `TypeError`（而且那行在 try/catch 之外）→ **游戏不会在页面隐藏时保存**。
    → 共享模块导出了 `module()`，页面改用 `LinCityUserData.flush()`。
25. 🐞 **S-2 的第一版 `index.html` 的 preRun 还是自己那套挂载代码** → 主页面
    **不会**改数据库名、也**不会**迁移旧库 → 需求「数据库改名」在游戏自己的页面上
    根本不生效。→ 改成调用共享的 `LinCityUserData.setupUserDataModule(module)`，
    组件和页面走同一条路。
26. 🐞 **S-2 的第一版把工具栏的逻辑抄了一遍**（330 行）→ 与共享模块重复。
    → 改成工具栏只管 DOM，逻辑全在 `LinCityUserData` 里。
27. 🐞 **run 11 忘了自己起服务器**（每个 run 都是自己起，run 1 的服务器在 run 2
    就被 kill 了）→ `ERR_CONNECTION_REFUSED` → 整个验证脚本崩掉、连报告都没有。
28. 🐞 **`scripts/serve.js` 没有目录索引** → `/embed-test/` 返回 404 → 组件的测试
    页面打不开。→ 服务器改成遇到目录就回退到它的 `index.html`（跟正常的静态服务器
    一样）。
29. 🐞 **run 11 用了共享的浏览器 profile** → 前面的 run 已经把文件写进了新库
    `lincity_ng_userdata` → 迁移按设计**不覆盖非空库**（旧库留作备份）→
    「文件被迁移」和「旧库被删」两条断言失败。→ run 11 改成**自己的浏览器实例**
    （跟 run 4/5 一样，新 profile = 空的 IndexedDB）。
30. ℹ️ **迁移的键是全路径**（`/userdata/<名字>`，不是 `<名字>`）—— IDBFS 存的是
    挂载点 + 相对路径。迁移里做了归一化（两种写法都能收）。
31. ℹ️ **IDBFS 记录里的 `mode` 必须带类型位**（`0100644`）→ 只有权限位（`0644`）
    的记录 IDBFS 读不回来（`node type not supported`）。迁移里补上了类型位。
32. ⚠️ **`error` 事件可能收不到**：元素升级（=加载组件脚本）时启动就失败的话，
    事件在页面装监听器之前就派发了。可靠的通道是 **`whenReady` 被 reject**
    和元素上的 `error` 属性。
33. ⚠️ **executor 会在 `scripts/web/` 里留下临时测试文件**（`.test-*.js`）→
    复核时删掉（`scripts/web/*` 里的点文件不会被构建脚本复制，但不该入库）。

## 追加需求：运行期改尺寸（2026-12-09）

34. ℹ️ **游戏内部早就能改尺寸**：`SDL_SetWindowSize()` → SDL3 的 emscripten 后端
    把画布元素改成那个大小（`emscripten_set_canvas_element_size`）→
    `SDL_OnWindowResized()` → `SDL_CheckWindowPixelSizeChanged()` →
    **`SDL_EVENT_WINDOW_PIXEL_SIZE_CHANGED`** → 游戏在 `MainMenu::menuFrame()`
    和 `Game::frame()` 里都处理这个事件（`videoSizeChanged()` + `menu->resize()`）
    → **界面会重新排版**。缺的只是一个「JS 能调用」的入口。
35. 🔑 **web 版里选项菜单的分辨率是「只存不生效」的**：`MainMenu.cpp` 的
    `optionsBackButtonClicked()` 里有 `#ifdef __EMSCRIPTEN__` 分支，明确写着
    「canvas 的逻辑尺寸是固定的（页面决定它多大）…… 让 canvas 响应式是 P5 的活」。
    → 组件要能改尺寸，就得把这个分支放开（或者走另一条路：`SDL_SetWindowSize`）。
36. ⚠️ **`SDL_SetWindowSize` 只会改画布的「后备缓冲区」**，如果宿主页给画布
    设了 CSS 尺寸（`external_size`），可见尺寸仍然由页面决定 → 文档里要写清楚。
37. ⚠️ **改尺寸会让游戏把新尺寸写进配置**（`SDL_EVENT_WINDOW_RESIZED` 的处理
    里有 `sessionToConfig()`）→ 下次启动会用它（组件的 `--size` 是 session 值，
    优先级更高，所以不影响组件）。
38. ⚠️ **一次改两个属性会触发两次改尺寸**（`width` 先改、`height` 后改）→
    中间会闪一下 640x768 → 组件里用 `requestAnimationFrame` 把两次改动**合并**
    成一次。
39. ℹ️ **菜单的按钮是 64 像素高**，画布太矮（< 约 500 像素）时菜单会溢出
    （游戏自身的布局问题，桌面版的小窗口也一样）。
40. ℹ️ `EMSCRIPTEN_KEEPALIVE` 的函数会挂在 Module 上（`Module["_persist_flush"]`），
    → JS 里直接 `module._video_set_size(w, h)` 即可。

## 第三轮补充：删掉独立页面时踩到的回归（2026-12-09）

41. 🔴 **「页面隐藏时自动存档」和「右键菜单抑制」原来都在 `index.html` 里**，组件并没有
    接管 → 删掉独立页面后游戏**不再自动保存**（run 5 直接崩在读 `/userdata` 文件）。
    现在两件事都在组件里（`connectedCallback` → `_installSaveOnHide()`；
    `_buildDom()` 里给 canvas 加 `contextmenu` 的 `preventDefault`）。
    **教训**：删页面级逻辑前，先 grep 页面里所有「行为」而不只是「UI」——
    `pagehide` / `visibilitychange` / `beforeunload` / `contextmenu` 这类监听器
    不在 UI 上，但属于游戏行为。
42. ⚠️ **`rebuildGuiNow()` 原来无条件 `switchMenu(optionsMenu)`**（为游戏内切语言设计）。
    外部 `setLanguage()` 会把用户扔进选项菜单。改成记住 `menuSwitch->getActiveComponent()`
    的名字，重建后切回去（桌面行为不变：用户本来就在选项菜单里点的）。
43. ⚠️ **验证脚本的选项菜单坐标全部失效**：表格 9 行 → 6 行，行高约 77px → 约 110px。
    `OPTIONS_OK_BUTTON` 实测新坐标 **画布 (860, 716)**（原 890,727）；`LANGUAGE_ROW` /
    `LANGUAGE_NEXT` / `LANGUAGE_PREV` 三个常量整体删除（语言行走外部 API）。
44. ℹ️ **`importSave()` 不 reject 坏文件**：它 resolve `{ok:false, name:null, message}`，
    验证脚本要按 `ok` 判断，不能用 try/catch。
45. ℹ️ **`setFont()` / `setLanguage()` 在锁定时抛错**（不是返回 false）；
    反射属性是 HTML 布尔属性（true 写成空串，false 删属性），断言要看属性值别看字符串。
46. ℹ️ **run 12 故意触发的 stderr**（`the bytes of the host page are not a font that
    can be used`）要单独过滤，否则会被「意外错误」断言抓住。
