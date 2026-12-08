# 状态：LinCity-NG → 浏览器

> 本文件由主负责人维护。历史阶段细节已压缩，**硬性约束与坑**集中在第三节，
> 后续每个子任务都必须遵守。

## 一、当前阶段

**P2 按需 fetch 资源层 —— ✅ 已全部完成**（`--preload-file` 彻底移除）。
**P3 IndexedDB 存档 —— ✅ 已全部完成**（需求 2 完整落地：P3-1 持久化 + P3-2 导出/导入）。
**P4 多语言 —— ✅ 已全部完成**（需求 3 完整落地：P4-1 启动时语言 + P4-2 运行时切换）。
**三项需求全部完成**，下一步是 **P5 打磨验收**（清单见 `plan.md` 四·补五）。

| 子阶段 | 状态 | 提交 |
|---|---|---|
| P0 依赖验证（go/no-go） | ✅ 完成（8/8 PASS） | — |
| P1-a 构建骨架 + xmlpp 兼容层 + 资源准备 | ✅ 完成 | `2eb511c` |
| P1-b 帧驱动主循环 + WebGL 窗口 | ✅ 完成（游戏首次可玩） | `d534bb7` |
| P2-a `AssetManager` + 字体/界面 XML/图片内存化 | ✅ 完成（30/30 PASS） | `c0ee7bd` |
| P2-b1 瓦片按需 fetch + 流式解码上传 | ✅ 完成（33/33 PASS） | `6c0bca6` |
| P2-b2-1 音效按需 | ✅ 完成（37/37 PASS） | `e626bf2` |
| P2-b2-2 音乐按需 | ✅ 完成（46/46 PASS） | `e155634` |
| **P2-b2-3 剧本按需 + 彻底移除 preload** | ✅ 完成（59/59 PASS） | `dac8b17` |
| **P3-1 IDBFS 挂载 + 自动持久化 + 卸载自动存档** | ✅ 完成（76/76 PASS） | `83f9e0a` |
| **P3-2 存档导出/导入（HTML 工具条）** | ✅ 完成（107/107 PASS） | `87bb753` |
| **P4-1 多语言运行时 + 资源 + 中文字体回退 + 启动时语言** | ✅ 完成（134/134 PASS） | `5d6d666` |
| **P4-2 运行时切换语言（重建 GUI）** | ✅ 完成（165/165 PASS） | `73e9b89` |
| P5 打磨验收 | ⬜ 清单见 `plan.md` 四·补五 | — |
| P5 打磨验收 | ⬜ | — |

### P2 收尾状态（需求 1 完成）
`web/` 里只有 `index.html` + `lincity-ng.js` + `lincity-ng.wasm` + `assets/`，
**没有 `lincity-ng.data`**；`lincity-ng.js` 里 `loadPackage` / `datafile_` 零命中。
所有运行期资源（字体、GUI XML、帮助文档、GUI 图片、343 张瓦片、音效清单 + WAV、
音乐清单 + OGG、剧本）都在游戏运行过程中通过 `fetch` 按需加载。
`--preload-file` 从 45.7MB 一路降到 0：45.7 → 23.6（去 tiles）→ 9.0（去 sounds）
→ 0.7MB（去 music）→ **0（去 opening）**。

## 二、已完成（摘要）

### P4-2 运行时切换语言（165/165 浏览器实测 PASS）
- `changeLanguage()` **不在事件派发栈里重建 `menu`**（会 use-after-free）：改成
  `setLang(newLang, [this]{ pendingGuiRebuild = true; })` —— 完成回调**只置标志**；
  `MainMenu::frame()` 开头检查标志（且**只在 `state == State::MENU` 时**消费，
  catalog 在开局途中到达时会等菜单回来）→ `rebuildGui()` →
  `assets::loadTree("gui/mainmenu.xml", cb)` → `cb` 里 `rebuildGuiNow()`
  （`assets::tick()` 里跑，**不在 `menu->event()` 栈上**）。
- `rebuildGuiNow()`：`game.reset()` + `gameInitialized = false`（让游戏内界面也换；
  当前局已由 `Game::backToMainMenu()` 存成 `9_currentGameNG.scn.gz`）→ 重置所有指向
  旧 GUI 的东西（`loadFiles`、三个 `RadioButtonGroup.clear()`、`doubleClickButton`/
  `doubleClickTick`、`scenarioLoading`、`pendingWorld`、`musicParagraph`、
  `languageParagraph`、`currentLanguage`）→ `loadGui()` + `init()` →
  `switchMenu(optionsMenu)`（留在选项菜单，方便继续切换）。
- 「Restart Required」对话框与上游 `// TODO: re-parse GUI` **删除**；语言行改为显示
  **生效**语言（`languageDisplayName()`：`autodetect (zh_CN)`）。
- `setLang` 新签名 `void setLang(const std::string&, std::function<void()> done = {})`；
  新增 `getEffectiveLanguage()`（无 catalog 返回 `"en"`，而 `getLang()` 仍返回 `"C"`
  —— `HelpWindow` 依赖后者）。
- `RadioButtonGroup::clear()`（新增）。
- 🔴 **`GameView::buildTileTable()` 加了静态守卫**：`game.reset()` 后第二个 `Game`
  会再调一次，而瓦片图形存在**全局 ResourceGroup**（进程级）→ 第二次会加第二套、
  `images.xml` 报重复。现在只建一次表，只有属于 GameView 的 `blank` 贴图重新
  request，并在 `~GameView()` 里释放（它不归 TextureManager 管）。
- `scripts/verify-web.js` 新增 **run 7**（31 项断言）：英文启动 → 选项菜单切中文 →
  **全程不刷新页面** → 断言 catalog + 字体被 fetch（200）、`font_missing_glyphs` = 0、
  主菜单/小地图按钮截图哈希与 run 6 的**中文启动**那次**完全相同**、
  「Restart Required」图片从未被请求、F1 与 **Continue** 仍可用
  （`loaded game from /userdata/9_currentGameNG.scn.gz`）、切回英文、瓦片只 fetch
  一次（344 文件 / 345 请求）、重建时 16 个 GUI 文档没有重新 fetch、无新错误。
- **主负责人复核**：`executor` 因 Token 额度上限中断、**没来得及回报**，但工作区里
  的实现是完整的。主负责人独立构建（0 error / 0 warning）+ 重跑验证（165/165），
  并补了两处：`frame()` 里标志**只在 MENU 状态消费**（catalog 在开局途中到达时不会
  丢重建）、`RadioButtonGroup.hpp` 的缩进统一。

### P4-1 多语言运行时 + 资源 + 中文字体回退 + 启动时语言（134/134 浏览器实测 PASS）
- `src/util/gettextutil.{hpp,cpp}`：头文件只留**声明**（`_()` 两个重载、`ngettext()`、
  `N_()` 宏 —— **签名与返回类型一字未改，478 个调用点零改动**），实现搬进新的
  `gettextutil.cpp`：最小 JSON 读取器（未知键/嵌套值走 `skipValue()`）、
  **全局只增不减的 `std::deque<std::string>` 字符串池**（`_()` 返回的 `const char*`
  切语言后仍有效）、复数查找（`PluralExpression.hpp`，clamp 到 `forms.size()-1`，
  表达式编译失败退回 `n != 1`）。`i18n::loadCatalog/clearCatalog/language/
  messageCount/nplurals/error/messages/pluralEntries/normalizeLanguage`。
  `gettextutil` 从 `INTERFACE` 改成 `STATIC`，**四个 target 的 CMakeLists 一个没改**。
- `CMakeLists.txt`：`ENABLE_NLS` 的 cache 默认值与 `add_compile_definitions` 都改成 1；
  `EXPORTED_FUNCTIONS` 加 `_font_missing_glyphs`。其它 link 选项一个没动。
- `src/lincity-ng/main.cpp`：`EM_JS` 取 `navigator.language`（写进调用方给的 `char*`，
  用**模块作用域 `HEAPU8`**）；`detectLanguage()`（配置优先，`autodetect` 问浏览器，
  `zh-CN`→`zh_CN`、去 codeset/modifier、`zh`→`zh_CN`、`en*`→`en`）；
  `loadLanguage()`（catalog + CJK 字体并行 fetch → `loadCatalog` → `release` →
  `setFontData` + `setFallbackFamily`）；`bootstrap()` 顺序改成
  **manifest+字体 → catalog+字体 → `loadTree("gui/mainmenu.xml")`**；
  `setLang()` 真的换 catalog（异步）；`getLang()` 无 catalog 时返回 `"C"`；
  导出 `font_missing_glyphs(const char*)`。
- `src/gui/FontManager.{hpp,cpp}`：**回退字体族**机制 —— `setFallbackFamily(name)`
  登记 + 遍历**已缓存**的 `fonts` 逐个补挂（字体按需 fetch，可能晚到）；
  `getFont()` 用**同 fontsize/hdpi/vdpi/fontstyle** 再开一个 fallback 并
  `TTF_AddFallbackFont`；fallback 的 `TTF_Font*` 自己存（SDL_ttf 不接管所有权）并在
  析构里关；`missingGlyphs(utf8)` 自己解 UTF-8，主字体与 fallback **分别**查
  `TTF_FontHasGlyph`（它不跟 fallback 链）。
- `src/lincity-ng/MainMenu.cpp`：语言列表改成 `assets::list("locale/")`（去掉
  `std::filesystem` 扫描与 `.mo` 检查）；**删掉 `extern std::string autoLanguage;`**；
  **修掉 `changeLanguage()` 的 UB**（`find()` 返回 `end()` 时 `i++`）—— 启用 NLS 后
  这条路径第一次真正可达。「Restart Required」对话框与 TODO 原样保留（P4-2 处理）。
- `scripts/prepare-assets.sh`：`NLS_VALUE` 默认 `enabled`；字体段加
  `NotoSansSC-Regular.otf` + `OFL-NotoSansSC.txt`；**新增 `locale/`**
  （`po2json.py` → `web/assets/locale/zh_CN.json`，进 `MANAGED_SUBDIRS` 与清单
  `GROUPS`）；MIME 补 `.json`/`.otf`/`.txt`；**新增 fontTools 字形覆盖检查**
  （缺 fontTools 直接 `die`，不静默跳过）。幂等（连跑两次 `assets.idx` 逐字节相同）。
- `scripts/verify-web.js` 新增 **run 6**（27 项断言，独立浏览器实例 + 独立 sink +
  `trackMusic=false`）：英文启动**不 fetch** `locale/` 与中文字体；中文启动 fetch
  两者（200）、`font_missing_glyphs(10177 字符) = 0`、主菜单/选项语言行/游戏画面/
  小地图按钮的截图哈希都与英文不同、帮助文档回退 `help/en/`。
- **主负责人复核**：原生自测 82 项 + Python 交叉比对（416 条 message 逐字节一致）
  + 浏览器 134/134 我都独立重跑过；另修了一个外观回归（4 个文件的许可头收尾注释
  多了个空格，与树里其它 168 个文件不一致）。

### P3-2 存档导出 / 导入（107/107 浏览器实测 PASS）
- `scripts/web/index.html` 加了一个 canvas **外面**（canvas 之后、`#meta` 之前）的
  静态流式工具条 `#saves`：**`#canvas` 的 CSS 一个字没改**，不用 `position: fixed`，
  所以不可能吞掉游戏的点击。新增的 `<script>` 在 `window.Module = {preRun:…}` 之后、
  `lincity-ng.js` **之前**（`__lincityUserDataUpdate` 必须在第一帧之前存在），
  没有再写一次 `window.Module`。
- **导出**：`Module.FS.readFile`（返回的是全新拷贝）→ `Blob` → `<a download=原名>`，
  **逐字节等于 `/userdata` 里的文件**。主负责人独立用 shell 校验了导出的文件：
  `gzip -t` 通过（109KB → 3.81MB XML）、`xmllint --noout` 通过、根元素
  `<!--This file is a lincity savegame.--><lc-game ldsv-version="2140">` → **桌面版可读**。
- **导入**：清洗文件名（basename、`[^A-Za-z0-9._+-]`→`_`、必须 `.gz`）→ 校验
  （非空、≤64MB、gzip 魔数、`DecompressionStream('gzip')` 解前 ~2KB 必须含
  `<lc-game`）→ **任何一步失败都不写盘**。命名按 `updateLoadSaveMenus()` 的规则：
  `/^[1-6]_.*\.gz$/` 原名写入，否则 `<n>_imported.gz`（第一个空槽，全满取最旧文件的槽），
  状态行说明落到哪个槽。`FS.writeFile` 由 `autoPersist` 自动持久化。
- **删除**：两步确认（第一次点变「Really delete?」，3 秒自动还原），不用 `window.confirm`。
- 每次交互后 `document.activeElement.blur()` 把键盘焦点还给页面（实测 F1 仍能开帮助）。
- 🔴 **顺带修了 P3-1 的一个真 bug**（`src/util/UserData.cpp`）：mtime 用「与 now 的差值」
  换算时混了**两个时钟的两次采样**，在 emscripten 上未修改文件的 mtime 会 **±1ms 抖动**
  → 签名每隔 1-4 秒变一次 → 清单被反复推给 JS、工具条重建表格（导出按钮会在
  `page.$()` 与 `click()` 之间被摘掉）。改成**只测一次时钟偏移**（静态常量
  `fileClockEpochNs()`）再换算。**这是我复核 P3-1 时漏掉的**（见 §3 F-111）。
- `scripts/verify-web.js` 新增 **run 5**（31 项断言，独立浏览器实例 + 独立 sink，
  放在最后）：导出（逐字节比对 + gzip + `<lc-game`）、导入后**游戏真的能载入**
  （console `loaded game from /userdata/1_webimport.gz`）、改名规则、坏文件被拒且
  不进磁盘、删除（含 3 秒自动还原）、刷新后仍在、焦点与 F1、无新错误、收尾清理。
- 🔴 **主负责人复核时修掉了验证脚本的竞态**：下载完成的判据原本只看文件名出现，
  而 Chrome 先建 0 字节的目标文件再流式写入 → 我实测读到 0 字节（3 个 FAIL）。
  现在要等「无 `.crdownload` + 大小非 0 + 连续 3 次轮询大小不变」（见 §3 F-113）。

### P3-1 IDBFS 挂载 + 自动持久化 + 卸载自动存档（76/76 浏览器实测 PASS）
- `scripts/web/index.html`：
  1. 内联 `<script>` 末尾（`lincity-ng.js` **之前**）加 `window.Module = { preRun: [...] }`
     —— `FS.mkdir('/userdata')` → `FS.mount(Module.IDBFS, {root:'/userdata',
     autoPersist:true}, '/userdata')` → `Module.addRunDependency('idbfs')` →
     `FS.syncfs(true, cb)` → `Module.removeRunDependency('idbfs')`。
     全链路 try/catch，**失败路径也必定 `removeRunDependency`**（否则 `main()` 永不跑、
     页面黑屏）。
  2. `lincity-ng.js` **之后**的独立 `<script>`：`window.__lincityFlush()` =
     `Module._persist_flush()` → 取消 autoPersist 待发的定时器 → **直接**
     `Module.IDBFS.syncfs(mount.mount, false, cb)`；注册 `visibilitychange`
     （`document.hidden` 时）/ `pagehide` / `beforeunload`。
- `src/util/UserData.{hpp,cpp}`（新）：`userdata::scan()` 扫 `configPtr->userDataDir`
  的普通文件（name/bytes/mtime，排序），签名变了才通过一个 `EM_JS` 把**整个清单当
  一个 JSON 字符串**推给 JS（`globalThis.__lincityUserData` + 可选
  `__lincityUserDataUpdate(list)`）。`app_frame()` 每帧调一次。
- `MainMenu::hasGame()` / `MainMenu::autosave()`（新，public）：有正在跑的游戏就
  `saveCityNG(game->getWorld(), userDataDir/"9_currentGameNG.scn.gz")`，try/catch 包住。
- `main.cpp`：新增 `extern "C" EMSCRIPTEN_KEEPALIVE void persist_flush()`
  （`theMenu` / `configPtr` **都判空**），`CMakeLists.txt` 的
  `EXPORTED_FUNCTIONS` 加 `_persist_flush`。
- **需求 2 的核心已成立**：刷新页面后存档与配置都还在（存档 mtime 逐毫秒不变 = 同一份
  文件从 IndexedDB 读回）。**`Config::save()` / `saveCityNG()` / `backToMainMenu()` /
  `quickSave()` / 6 个存档槽一处都没改** —— 全靠 `autoPersist`。
- 主负责人复核时**额外实测了存档格式**：从浏览器里 `FS.readFile` 抓出
  `9_currentGameNG.scn.gz` → `gzip -t` 通过（105KB → 3.83MB XML）、`xmllint` 通过、
  根元素 `<lc-game>`，与 `data/opening/*.scn.gz` 同构 → **桌面版可读**。
  `lincityconfig.xml` 也是合法 XML。
- `scripts/verify-web.js` 新增 **run 4**（17 项断言，独立浏览器实例 → IndexedDB 天然
  为空；console/请求单独收集，不污染既有 59 项）+ `OPTIONS_OK_BUTTON` 坐标
  （890,727，看截图读的）+ 6 个辅助函数。

### P2-b2-3 剧本按需 + 彻底移除 preload（`dac8b17`，59/59 浏览器实测 PASS）
- `MainMenu::loadScenario()`：fetch `opening/<name>.scn.gz` → 写 **MEMFS `/tmp`**
  临时文件 → 复用 `World::load()`（`gzopen`，改造面最小）→ 删临时文件 →
  `assets::release(key)` → `startGame()`。
  ⚠️ **临时文件必须在 `/tmp`，不能写 `userDataDir`** —— P3 会把 `/userdata` 挂成
  IDBFS，120KB 剧本会被同步进浏览器存储。
- `loadCityNG(path, displayName = "")`：错误对话框显示剧本名而不是临时文件名。
- 防重复点击（`scenarioLoading`）、`shared_ptr<bool> alive` 守卫、**回调只在
  `state == State::MENU` 时继续**（否则会把正在跑的游戏的 `World` 换掉）。
  所有失败路径都会 `notifyUiReady()` 收掉覆盖层。
- `openAssetDocument()` 的**文件系统兜底已删**（这是最后一条能偷偷读 wasm 文件系统
  的路径）。`Config::init()` 把"`/assets` 不是目录"从 warning 降级成 info
  （web 构建里本来就没有这个目录）。
- **preload 彻底移除**：`CMakeLists.txt` 删掉 `LINCITYNG_WEB_PRELOAD_ASSETS` /
  `LINCITYNG_WEB_PRELOAD_DIRS` / 整个 `--preload-file` 块；`build-web.sh` 删掉
  `--preload` / `--no-preload` / `--preload-dirs` 三个开关与两个 cmake 参数，
  无条件删陈旧 `.data`。**其它 link 选项一个没动**（P3 的 IDBFS 要用）。
- 修掉 `scripts/web/index.html` 的覆盖层竞态：`__lincityAssetsReady()` 的 400ms
  定时器会把 `__lincityAssetsBusy()` 刚重新显示的覆盖层误关；定时器现在可取消。

### P2-b2-2 音乐按需加载（`e155634`，46/46 浏览器实测 PASS）
- boot 只请求 `assets/music/default/default.xml`（602B）+ **恰好 1 个 OGG**
  （当前曲目 `02_Robert-van-Herk_City-Blues.ogg`）；另外两首**完全不下载**。
  整场 3 次页面加载都是 `default.xml` + 同一个 OGG，**零 404**。
- `web/lincity-ng.data` 9.0MB → **716,045 字节**，与 6 个
  `opening/*.scn.gz` 的顺序拼接**逐字节相同**（已用脚本验证）→ preload 里只剩剧本。
- `Sound::Sound()` 彻底不碰音乐；`loadAssets()` 同时请求音效清单和音乐主题清单。
- `playMusic()` 变异步：`assets::request(key)` → `whenSettled` →
  `MIX_LoadAudio_IO(mixer, io, predecode=false, closeio=true)` →
  `MIX_SetTrackAudio` + `MIX_PlayTrack` → 立刻 `assets::release(key)`。
- `musicGeneration` 代数计数器丢弃过期的到达回调；`musicAudio`（key → audio）缓存
  保证每首每页最多下载一次。
- **修掉 6 个上游缺陷**（见 §3 C 组 34-39）。

### P2-b2-1 音效按需加载（`e626bf2`，37/37 浏览器实测 PASS）
- boot 只请求 `assets/sounds/sounds.xml`（4KB 清单）+ **8 个全局作用域 WAV**
  （`Click` / `Build1-2` / `Raze1-3` / `RocketTakeoff1` / `RocketExplosion1`）；
  进游戏后点地图才按需拉该 ResourceGroup 的声音（实测 `Commune1-3.wav`）。
  **零 404**，`web/lincity-ng.data` 23.6MB → **9.0MB**（只剩 music + opening）。
- `Sound::Sound()` **不再碰任何资源**（它在 `main()` 里早于 `assets::init()`）；
  新增 `Sound::loadAssets()`，由 `bootstrap()` 在 `assets.idx` 就绪后调用。
- 清单 → 两张表：`waves`（全局名字 → slots）、`groupSounds`（组 → slots），
  外加 `slotsByKey`（key → slots 反查）与 `decoded`（key → `MIX_Audio`）。
  `ResourceGroup::chunks` **按清单顺序预置 nullptr**，到达后写回原下标。
- 解码：`MIX_LoadAudio_IO(mixer, SDL_IOFromConstMem(...), predecode=true,
  closeio=true)`，返回后立刻 `assets::release(key)`（SDL_mixer 已把文件拷进
  `audio->precache`）。
- 没解码好就**跳过本次播放**，不做延迟补播（模拟里会一次爆出一串）。
- **修掉 5 个上游缺陷**（详见 §3 C 组 28-32）。

### P2-b1 瓦片流式加载（`6c0bca6`，33/33 浏览器实测 PASS）
- 进游戏时按需 fetch `assets/images/tiles/images.xml` + **恰好 343 张瓦片**
  （342 个被引用且存在 + `blank.png`），**零 404**。
- **34 个悬空引用被 `assets::exists()` 提前过滤**（`assets.idx` 里没有
  `Railbridge*`/`Roadbridge*`/`Trackbridge*`），不再发必失败的请求。
- 管线：`buildTileTable()`（解析 images.xml → 建 `GraphicsInfo` + 注册请求）→
  资源到达进 `tileDecodeQueue` → `pumpTilePipeline()` **每帧最多解码 8 张 / 上传
  8 张**（主线程，`SDL_CreateTextureFromSurface` 非线程安全）→ `tilesReady()`。
- `MainMenu::startGame()` 等 `gui/app.xml` **和** `images.xml` 才构造 `Game`，并在
  `State::LOADING` 里每帧 pump，直到 `tilesReady()` 才切 `GAME`（不出现半张地图）；
  构造失败回退到菜单。
- `assets::notifyUiBusy(label)` 重新显示加载覆盖层并换文案。
- preload 去掉 `images/tiles`；`TextureManager::load()` 的文件兜底已删。
  **`web/lincity-ng.data` 45.7MB → 23.6MB**（只剩 sounds/music/opening）。
- 移除 `readImage`/`readTexture`/`preReadImages`/`fetchTextures`；`drawTexture()`
  改用 `uploadTile()`。

### P2-a 资源层核心（`c0ee7bd`，30/30 PASS）
- `AssetManager`（`src/util/AssetManager.{hpp,cpp}`，静态库 `assets`）：
  `init/setFsRoot/request/isReady/get/exists/release/pendingCount/stats/tick/whenAll/
  whenSettled/loadTree(×2)/notifyUiReady/notifyUiBusy/toKey/list`。
- EM_JS fetch 桥：JS 侧队列（并发 6）+ 进度统计；导出 `_asset_on_ready`/
  `_asset_on_error`。
- `assets.idx`（`path<TAB>bytes`，761 行）→ `assets::exists()`/`list()`；
  `assets.json` 保留给 JS/调试。
- `loadTree` 文本级扫描 `src=` / `background=`（`.png/.jpg/.gif` 当图片、`.xml`
  递归、带祖先集合防导入环）。
- 内存加载：`FontManager` 进程级持有字体字节 + **每次 `getFont` 新建 IO 流**；
  `loadGUIFile`/`ImportFactory`/`Document::parse` 用 shim 的内存构造函数；
  `TextureManager::load` 用 `IMG_Load_IO`。
- 占位兜底：`TextureManager::load` **永不返回 nullptr**（未就绪时登记请求 + 返回
  1×1 全透明纹理，到达后原地替换）。
- 异步调用点：`main()` BOOT 态、`MainMenu::startGame()`、`HelpWindow` 两级
  `loadTree`、`Dialog`（`shared_ptr<bool> alive` 守卫）。
- 启动阶段 Network 实测：173 请求、0 错误 0 404，只有 `assets.idx` + 字体 +
  mainmenu 树 + 141 张 GUI 图片。

### P1-b 运行时骨架（`d534bb7`）
- `main()` → `emscripten_set_main_loop(app_frame, 0, 1)`（**simulate_infinite_loop=1**，
  `main()` 永不返回）；`MainMenu::frame()` 是唯一顶层分发点；
  `SDL_WaitEventTimeout` → 每帧 `SDL_PollEvent`。
- 窗口：GLES2 属性 + `SDL_WINDOW_OPENGL` + `SDL_SetRenderVSync(1)` +
  `getSafeDisplayScale()` 防 0 + 不请求 fullscreen。
- 工具：`scripts/serve.js`、`scripts/verify-web.js`、`scripts/web/index.html`、
  `scripts/build-web.sh`。
- 顺手修上游空指针 bug：`images.xml` 的 34 个悬空引用恰好都没有 x/y 属性，原代码会
  解引用空 `SDL_Surface`。

### P1-a 构建骨架（`2eb511c`）
- `bash scripts/build-web.sh` → **0 warning / 0 error，约 30 秒**。
- `cmake/emscripten-toolchain.cmake`、`src/compat/libxml++/{ustring.h,parsers/textreader.h}`
  （假 include 目录，**86 处 include 零改动**，11 个方法 1:1 转发 libxml2，含内存
  构造函数）、`scripts/prepare-assets.sh`（`web/assets/` 761 文件 / 48MB）。
- zlib 链 `libzlibstatic.a`（与 SDL3_image vendored 同一份，二进制只有一份 zlib）。

### P0（go/no-go，8/8 PASS）
- emsdk 升级到 **emscripten 7.0.1**（clang 24）；自建 SDL3 3.4.22 / SDL3_ttf 3.2.2 /
  SDL3_image 3.4.10 / SDL3_mixer 3.2.6 / libxml2 2.15.4，装在 `wasm-deps/install`；
  fmt 用 12.2.0 header-only。
- 浏览器 spike 证明：内存解码 PNG/字体/XML/音频可行、`TTF_AddFallbackFont` 中文可行、
  IDBFS 跨刷新持久化可行、**无需 COOP/COEP**、主循环不阻塞。

## 三、硬性约束与坑（后续所有子任务必须遵守）

### A. emscripten 7.0.1 / SDL3 后端
1. 🔴 **必须 `-sMAX_WEBGL_VERSION=2`**（emscripten 默认 1，SDL3 后端硬编码 2）。
2. 🔴 建窗口前必须设 `SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK,
   SDL_GL_CONTEXT_PROFILE_ES)` + `MAJOR_VERSION=2` + `MINOR_VERSION=0`，且窗口带
   `SDL_WINDOW_OPENGL`。否则 `GLES2_CreateRenderer` 走 `SDL_ReconfigureWindow` →
   emscripten 后端没有该函数 → 退化成 `SDL_RecreateWindow`（销毁重建 canvas）。
3. 🔴 **必须 `SDL_SetRenderVSync(renderer, 1)`**（默认 off → 忙循环 CPU 打满）。
4. 🔴 **canvas 元素本身不能有 border/padding/margin**（SDL3 用 `getBoundingClientRect()`
   判断外部是否接管尺寸）；**CSS 尺寸不能写死**（否则 SDL 改 `width/height` 属性后
   画面被缩放）。描边放 wrapper div。
5. 不用 `SDL_WINDOW_FILL_DOCUMENT`（会把页面其它元素全 `display:none`）。
6. **切勿**加 `-sUSE_SDL3=1`（会引入 sysroot 的 SDL3 3.4.2 port，与自建库 ABI 冲突）。
   必须同时设 `SDL3_DIR=<abs>/wasm-deps/install/lib/cmake/SDL3` +
   `CMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH` + `CMAKE_PREFIX_PATH`。
7. **必须 `-fexceptions`**（compile + link）：emscripten 默认关异常捕获，项目 ~40 处
   `throw` 会直接 abort。
8. **必须 `-sEXPORTED_RUNTIME_METHODS=FS,IDBFS,...`**：否则 IDBFS 被 tree-shaking 干掉。
9. `main()` **不能返回**（`simulate_infinite_loop=1`）：`main()` 返回 = `exit()` =
   命名空间级静态对象全析构（`ResourceGroup::resMap` 会被清空 → 游戏还在跑就
   "unknown resourceID"）。长生命周期对象用故意泄漏的堆指针（`Sound`、`MainMenu`）。
10. 退出用 `emscripten_exit_with_live_runtime()`（`emscripten_exit()` 在 7.0.1 已不存在）。
11. 每帧必须 `SDL_PollEvent`；第一次 `SDL_PollEvent` 会触发 `Emscripten_PumpEvents`
    把 pending 的 swap interval 应用上去。

### B. EM_JS / 资源桥
12. 🔴 EM_JS 的 JS body 是**纯 JavaScript，不能写 C 转型**（`(int)x` 会让整个模块不执行）。
13. 🔴 导出的 wasm 函数遇到 `const char*` 参数**不会**自动转 JS 字符串为指针。必须自己
    marshal：`Module.stringToNewUTF8(path)`，C++ 侧 `free(p)`。
14. 🔴 堆视图用**模块作用域 `HEAPU8`**，不要 `Module.HEAPU8`（`ALLOW_MEMORY_GROWTH`
    下后者是旧快照）。
15. 🔴 JS 侧状态必须挂 `globalThis`（EM_JS body 变成函数，函数内 `var` 不持久）。
16. 🔴 **`whenAll` 必须用共享计数器**（`shared_ptr<WaitGroup>`）：每个 path 各注册一份
    回调会让第一个资源到达就触发（实测主菜单被创建了两次）。
17. 🔴 异步回调要用 `shared_ptr<bool> alive` 守卫（对象析构时置 false），否则"退回菜单
    再开新局"会让旧回调打到已销毁的对象。
18. 🔴 回调必须回到主循环：`assets::tick()` 在 `app_frame()` 开头调；`tick()` 内有
    try/catch，一个回调抛异常不会带走整个游戏。
19. 🔴 **字体字节生命周期必须长于 `TTF_Font`**；`SDL_IOFromConstMem` 的流是一次性的，
    **每次 `getFont` 都要新建 IO 流**。
20. 🔴 **按 key 释放字节必须引用计数**：`images.xml` 里有 **6 个文件被引用两次**
    （`bridge_rail_0/90`、`bridge_road_0/90`、`bridge_track_0/90`）。"解码后立刻
    `release`"会让第二次引用拿不到字节。
21. `assets::release(key)` 后 `ready=false` 且 `failed` 不变、`inflight` 已被 settle
    清成 false → **再次 `request(key)` 会重新 fetch**。需要"已解码"状态时必须自己在
    C++ 侧记。
22. `request()` 对 `ready || failed || inflight` 的 key 幂等早退。
23. `whenSettled(key, cb)`：key 已 settle 时立刻排队回调（下一个 `tick()` 执行）。
24. 🔴 **发请求前用 `assets::exists()` 过滤**，避免必 404（瓦片 34 条悬空引用、
    帮助主题、剧本文件）。

### C. 上游代码缺陷（已修 / 待修）
25. ✅ 已修：`images.xml` 34 个悬空引用导致空 `SDL_Surface` 解引用。
26. ✅ 已修：`HelpWindow::getHelpFile()` 的 `exists(filename)` 少写 `filepath`。
27. ✅ 已修：`fetchTextures()`/`drawTexture()` 建完纹理只把 `image` 置 0、**不销毁
    `SDL_Surface`** → 每张瓦片泄漏一个 surface。现在 `uploadTile()` 里销毁。
28. ✅ 已修（P2-b2-1）：🔴 **`Sound::loadWaves()` 的组作用域判定差一格**。
    `resourceID_level = reader.get_depth()`（组内 `<resourceID>` 深度是 **2**），复位
    条件 `depth < resourceID_level-1`（即 `< 1`）在读组内子节点的循环里**永远不成立**
    → `resGrpVec` 从不 clear，**每个 ResourceGroup 都累积了它之前所有组的音效**
    （shipped `sounds.xml` 里累积到 71 个组）。后果：任一建筑从"几乎全部音效"里随机
    挑一个；`Transport::playSound()` 的「前一半=繁忙道路 / 后一半=空闲道路」语义
    完全失效。
    **这个修复对按需加载是必需的** —— 旧作用域下单个组就要拉全部 138 个文件。
    现在 `Road`/`RoadBridge` 组正好 6 个 chunk（3 TraficHigh + 3 TraficLow）。
29. ✅ 已修（P2-b2-1）：`Transport::playSound()` 的 `rand()%num_sounds`
    （`num_sounds = chunks.size()/2`）在 size 为 0 或 1 时是**除零 UB**。两个分支都加了
    `if(num_sounds <= 0) return;` / `if(s <= 0) return;`。
30. ✅ 已修（P2-b2-1）：`loadWaves()` 在 `MIX_LoadAudio` 失败时仍把 `nullptr` 塞进
    `chunks` → `playASound(nullptr)` 会把空指针交给 `MIX_SetTrackAudio`。现在
    `playASound()` 首行 `if(!chunk) return;`。
31. ✅ 已修（P2-b2-1）：`Sound::playSound(const MapTile&)` 直接解引用可能为空的
    `resourceGroup`。
32. ✅ 已修（P2-b2-1）：`Construction::playSound()` / `Transport::playSound()` 调
    `getSound()` 不判空。
33. ℹ️ **死代码**：`Construction::playSound()` 与 `Transport::playSound()` 全仓库
    **没有调用者**。组音效的唯一触发点是 `Sound::playSound(const MapTile&)`，由
    `Game::executeUserOperation()` 在**任何地图点击**（含查询点击）时调用。
    → 验证脚本里"按需拉 group 声音"用**点地图**来触发。
34. ✅ 已修（P2-b2-2）：🔴 **`struct song` 没有默认初始化器** → `currentTrack` 的
    `trackNumber` / `lowestTechLevel` / `highestTechLevel` 在清单到达前是**垃圾值**，
    而 `playMusic()` 直接读它们。现在 `playMusic()` 在 `playlist.empty()` 时早退，
    且三个字段都加了默认初始化器。
35. ✅ 已修（P2-b2-2）：🔴 **`musicTrack` / `soundTrack` / `mixer` / `audioOpen` /
    `totalTracks` 在"没有音频设备"的早退分支里保持未初始化** →
    `setMusicVolume()` 会拿野指针调 `MIX_SetTrackGain()`。现在全部有初值，setter 判空。
36. ✅ 已修（P2-b2-2）：`currentMusic` **只有还在播时才 `MIX_DestroyAudio`** → 放完的
    曲目全部泄漏。现在每个解码出的 `MIX_Audio` 由 `musicAudio` 持有唯一一份引用，
    析构时无条件各销毁一次；`currentMusic` 变成非拥有指针。
37. ✅ 已修（P2-b2-2）：`musicHalted()` 在**用户关掉音乐**时也会推进曲目（因为
    `MIX_StopTrack()` 会触发 stopped callback）。现在 `musicEnabled` 为假时早退。
38. ✅ 已修（P2-b2-2）：`changeTrack()` 用 `currentTrack.trackNumber` 索引 playlist
    无越界检查。
39. ✅ 已修（P2-b2-2，主负责人补的）：🔴 **`playMusic()` → `changeTrack()` →
    `playMusic()` 在"没有任何曲目匹配当前科技等级"时会无限递归、栈溢出**。
    现在先扫一遍 playlist，一个都不匹配就只打 warning 并静音。
    （shipped `default` 主题总有 `lowest-tech-level="0"` 的曲目，但主题可配置。）
40. ✅ 已修（P2-b2-3，主负责人补的）：🔴 **剧本的异步回调只挡了
    `state == State::LOADING`，没挡 `State::GAME`** → 剧本若在随机地形那局已进入
    `GAME` 后才到达，会把正在跑的世界的 `World` 换掉。守卫改成
    **`state != State::MENU` 就丢弃**。
41. ✅ 已修（P2-b2-3，主负责人补的）：🔴 **`scripts/web/index.html` 的加载覆盖层
    竞态** —— `__lincityAssetsReady()` 排一个 400ms 定时器把 `display` 设成 `none`，
    而 `__lincityAssetsBusy()` 直接设 `display:flex`；busy 在那 400ms 内被调用时
    （主菜单就绪后立刻去拉地图瓦片正是这种情况），陈旧定时器会把覆盖层误关。
    现在定时器 id 存起来，busy 里 `clearTimeout`。
42. ℹ️ **`assets::release(key)` 之后再 `request(key)` 会重新 fetch**（B-21 的
    后果）：同一会话里**重复开同一个剧本会重复下载 120KB**。当前可接受；P3/P5 若
    要做"最近剧本"缓存要注意。
43. ℹ️ **`World::load()` 解析 120KB 的 `.scn.gz`（展开约 22MB XML）是在
    `assets::tick()` 回调里同步做的**，会阻塞主循环几百毫秒。覆盖层挡着所以可接受；
    P5 若要做"可中断加载"这里要拆成多帧。
44. ℹ️ **第二次进游戏不会重新拉 343 张瓦片**：`uploadTile()` 上传纹理后
    `assets::release(key)` 只释放编码字节，SDL 纹理还在，`tilesReady()` 的计数器也
    没重置 → 第二次 `startGame()` 直接进 GAME。`enterGame()` 里 `if(!game)` 为假，
    **第二个游戏复用第一个游戏的 `Game` 对象**（上游既有行为，未改）。
45. ℹ️ **`Game::backToMainMenu()` 会把当前局存成
    `userDataDir/9_currentGameNG.scn.gz`** → 剧本游戏退回主菜单后 "Continue" 会加载
    剧本那一局。P3 挂 IDBFS 后这 700KB 会进 IndexedDB（与 `/tmp` 临时文件无关，
    别混淆）。
46. 🔴 **验证脚本里"某段极短的加载过程"的断言必须用采样，不能用单次轮询** ——
    本地服务器上剧本 fetch + 解析不到 1 秒就完成，轮询式检查会错过覆盖层窗口。
    现在是在页面里每 25ms 采样 `#loading-overlay` 的可见性与文案。

### D. API 事实（以实测为准）
47. `SDL_Surface *IMG_Load_IO(SDL_IOStream *src, bool closeio)`
48. `TTF_Font *TTF_OpenFontIO(SDL_IOStream *src, bool closeio, float ptsize)`
49. `MIX_Audio *MIX_LoadAudio_IO(MIX_Mixer *mixer, SDL_IOStream *io, bool predecode,
    bool closeio)` / `MIX_LoadAudio(mixer, path, predecode)` /
    `MIX_LoadAudioNoCopy(mixer, data, len, free_when_done)`
50. `SDL_IOStream *SDL_IOFromConstMem(const void *mem, size_t size)`
51. `bool TTF_AddFallbackFont(TTF_Font *font, TTF_Font *fallback)` ✅ 中文回退可行
52. `TTF_FontHasGlyph(font, cp)` 会跟随 fallback 链 —— "中文有没有字形"最省事的程序化
    判据（P4 做成回归检查）。
53. `SDL_FillSurface` 在 SDL 3.4.22 **不存在** → 用 `SDL_FillSurfaceRect(surface,
    nullptr, 0)`。
54. SDL_image 3.x 已移除 `IMG_Init`/`IMG_Quit`/`IMG_GetError`（用 `SDL_GetError()`）；
    字体是 `TTF_CloseFont`；必须先 `TTF_Init()` / `MIX_Init()`。
55. **`MIX_LoadAudioWithProperties()` 在 `ondemand=false`（默认）时，无论 `predecode`
    真假都会 `SDL_LoadFile_IO()` 把整个压缩文件拷进 `audio->precache`，然后
    `closeio` 为真就 `SDL_CloseIO(origio)`**（`wasm-deps/src/SDL3_mixer/src/
    SDL_mixer.c:1023-1183`）。→ `closeio=true` 对流式安全；**`MIX_LoadAudio_IO` 返回后
    即可 `assets::release(key)`**，无生命周期耦合。
56. 🔴 **`MIX_Audio` 是引用计数的**（`RefAudio`/`UnrefAudio`）：`MIX_SetTrackAudio()`
    会 ref 新对象、unref 旧对象 → **同一个 `MIX_Audio` 可以安全地被多个
    ResourceGroup 共享，但必须只 `MIX_DestroyAudio` 一次**。P2-b2-1 用 `decoded`
    （key → audio）map 保证这一点。
57. 🔴 **libxml2 TextReader 会为 `</group>` 产生 `EndElement` 节点**；`get_depth()`
    根元素为 0（`<resources>`=0、`<group>`=1、组内 `<resourceID>`/`<sound>`=2）；
    **注释节点被跳过**（所以 `sounds.xml` 里注释掉的 `WindowClose/WindowOpen.wav`
    不会被请求）。依赖深度做作用域判定时必须同时处理 EndElement。
58. 🔴 **同一文件被多处引用时必须"按 key 只解码一次 + 共享"**（B-20 的推广）：
    `sounds.xml` 里 `Seagulls.wav` / `ElectricityNoise.wav` / `TruckEngine.wav` 各被
    两个组引用。需要一张 `key → 所有 slot` 的反查表 + 一张 `key → MIX_Audio` 的
    已解码表，否则会重复下载/解码，且第一次 `release` 后第二次拿不到字节。
59. `images.xml` 用第三个属性名 `file`（382 条 / 376 唯一 / 34 悬空），6 个文件被引用
    两次；`loadTree` 扫描器只处理 `src`/`background`，瓦片走专用管线。
60. `sounds.xml`：141 条 `<sound>` / 138 唯一 / **零悬空**；`<group>` 里**没有**
    `<resourceID>` 的进全局作用域；`WindowClose.wav`/`WindowOpen.wav` 在注释里。
    全局作用域 8 个文件：`Click` `Build1-2` `Raze1-3` `RocketTakeoff1`
    `RocketExplosion1`。
61. `Sound::getIdName()` 用 `find_first_of(".0123456789")` 截断：`Click.wav`→`Click`、
    `Build1.wav`→`Build`、`RocketTakeoff1.wav`→`RocketTakeoff`。
62. 🔴 **`MIX_PlayTrack(MIX_Track*, SDL_PropertiesID options)` 的第二个参数是属性 ID，
    不是循环次数**（SDL2 的 `Mix_PlayMusic(m, 0)` 语义已变）。`0` = 无属性 = **只播
    一遍**，播完触发 stopped callback → 上游的自动换曲逻辑因此保留。
63. 🔴 **`MIX_SetTrackAudio()` 内部 `SDL_assert((audio->precache != NULL) ||
    (audio->decoder == &MIX_Decoder_SINEWAVE))`**
    （`wasm-deps/src/SDL3_mixer/src/SDL_mixer.c:1699`）→ 只有 `ondemand=false`（默认）
    路径才满足。**不要用 ondemand 加载路径**。这同时再次确认 `MIX_LoadAudio_IO` 返回后
    `assets::release(key)` 是安全的。
64. 🔴 **被作废（stale）的音乐请求不能无条件 `assets::release(key)`** —— 同一个 key
    可能正被更新的一代等待，无条件 release 会让新回调拿不到字节。必须先判断当前代
    是否还要这个文件（实现里用 `musicKey != key`）。
65. 🔴 **SDL3 的 `SDL_AudioStream` 用的 mutex 是递归的**
    （`wasm-deps/src/SDL3/src/thread/pthread/SDL_sysmutex.c:38` →
    `PTHREAD_MUTEX_RECURSIVE`）→ SDL_mixer 在 `TrackGetCallback`（持
    `track->output_stream` 锁）里调 `TrackStopped` → 用户的 stopped callback →
    `MIX_SetTrackAudio`（再锁同一把锁）**不会死锁**。
66. 🔴 **SDL3 的 emscripten 音频后端用 `ScriptProcessorNode`**
    （`wasm-deps/src/SDL3/src/audio/emscripten/SDL_emscriptenaudio.c:260`），
    `onaudioprocess` 在**主线程**执行 → mixer 的 stopped callback 也在主线程 →
    在里面调 `assets::request()`（EM_JS → `fetch()`）是安全的。但**不要**在那个回调里
    做重活或阻塞 I/O。
67. 🔴 **`.data` 不是 gzip**：`--preload-file` 产出的 `.data` 是各 payload 文件的
    **裸顺序拼接**（manifest 在 `lincity-ng.js` 里，不在 `.data` 里）。
    ⚠️ 子代理曾误判为"`.data` 是 gzip 压缩的" —— 那是因为第一个 payload
    `Beach.scn.gz` 本身就是 gzip，开头魔数 `1f8b0800` 有迷惑性；`gzip.decompress()`
    会把 6 个 gzip member 全部解开得到 22MB 的 XML，更容易误判。
    **正确的验证方法**：把源文件按顺序拼接后与 `.data` **逐字节比较**。
68. `data/gui/*.xml` 与 `data/gui/dialogs/*.xml` 需经 `xsltproc`（`identity.xsl` /
    `dialogs.xsl` + `--stringparam NLS enabled|disabled`）处理 `<if-NLS>` 块（目前只有
    `options.xml` 用了）。`scripts/prepare-assets.sh` 默认 `NLS=disabled`。
69. `data/fonts/sans.ttf` 覆盖全部运行期字体需求（`Style.cpp` 唯一字体族 `sans`），但
    **CJK 字形为 0** → P4 必须加 OFL 中文字体。
70. `web/assets/` 即运行期 `appDataDir`（`/assets`）根，内部相对路径与 `data/` 一致。

### E. 仓库 / 构建 / 验证
71. 构建：`source ~/.emsdk/emsdk_env.sh && bash scripts/build-web.sh`（~30s）。
72. 验证：`node scripts/verify-web.js --out <dir>`（puppeteer-core 在
    `wasm-deps/spike/node_modules`）。产出 `verify-report.txt`、
    `network-requests.txt`、`shot-*.png`。
73. 提交身份：`git -c user.name="LinCity-NG Web Port" -c user.email="webport@localhost"
    commit`；**由主负责人统一提交，子代理不 commit**。
74. `web/`、`wasm-deps/`、`build-web/`（`build/web`）、`.codegraph/` 已 gitignore；
    `web/` 是构建产物，HTML 源文件在 `scripts/web/index.html`。
75. emsdk 被改造过（保留 3.1.51）：`~/.emsdk/upstream` 是 symlink，快照在
    `~/.emsdk/upstream-3.1.51/` 与 `~/.emsdk/upstream-7.0.1/`；`emsdk.py` 打了本地补丁
    （`~/.emsdk/multirelease-support.patch`）；`~/.emsdk/emsdk-use.sh <版本>` 可切换。
    **以后 `emsdk install` 其它版本前必须先 `rm ~/.emsdk/upstream && mkdir
    ~/.emsdk/upstream`。**
76. `emsdk_env.sh` 不会把 emsdk 自带 node 加进 PATH（`node` 仍是系统 v23.6.0）。
77. 验证脚本里过期的预期会误报 FAIL —— 改了资源加载方式就要同步改
    `scripts/verify-web.js`。
78. 孤儿文件（不再参与构建，仍在树里）：`lib/`、
    `mk/cmake/modules/{FindLibXml++-5.0,TranslateTarget}.cmake`、`data/`、`doc/`。
79. 无头 Chrome 只有 SwiftShader 软件 WebGL；真实 GPU 性能未测。无头环境无音频设备，
    "是否真听到"无法客观验证（环境限制）。

### F. IDBFS / 持久化（P3-1 实测）
80. 🔴 **`Module.addRunDependency` / `removeRunDependency` 不是自动导出的**。派发 P3-1
    的 prompt 里我写"已被 emscripten 自动导出、不要改 `EXPORTED_RUNTIME_METHODS`"
    —— **这是错的**：它们是 `lib/libcore.js` 的库符号 `$addRunDependency`，不写进
    `-sEXPORTED_RUNTIME_METHODS` 产物里就没有 `Module["addRunDependency"]`。已加进去
    （合法，不会触发 `undefined exported symbol`），`index.html` 里另有 `typeof` 兜底。
81. 🔴 **`FS.syncfs(populate, callback)` 只有 2 个参数**；3 个参数的是
    `IDBFS.syncfs(mount, populate, callback)`，而且 `mount` 必须是
    `FS.mount()` 返回值的 **`.mount`** —— `FS.mount()` 返回的是 **MEMFS 根节点**，
    不是 mount 对象（带 `mountpoint` / `opts` / `idbPersistState` 的那个在 `.mount`）。
    照我 prompt 里写的 `FS.syncfs(mount, false, cb)` 会把 `mount` 当成 populate
    （真值 → 变成"读回"而不是"写出"）、把 `false` 当 callback → TypeError。
82. 🔴 **`FS.syncfs` 在有并发 sync 时会 `console.error("N FS.syncfs operations in
    flight at once")`** → 卸载路径直接调 `IDBFS.syncfs(mount.mount, false, cb)`，
    既不刷 console error，也不受 `setTimeout` 影响。
83. 🔴 **`simulate_infinite_loop=1` → `setMainLoop` 结尾 `throw "unwind"` → C 的
    `main()` 永不返回 → `Module.postRun` 永不执行**。想在 wasm 就绪后挂钩子只能用
    `lincity-ng.js` **之后**的独立 `<script>`，或 `Module.onRuntimeInitialized`。
84. ℹ️ `FS.staticInit()`（把 MEMFS 挂到 `/`）在模块顶层执行，**早于 `preRun()`** →
    `preRun` 里 `FS.mkdir` / `FS.mount` / `FS.syncfs` 都可用；但 `FS.init()`（标准流）
    在 `initRuntime()` 里，**晚于 `preRun`**。
85. ℹ️ **`autoPersist` 的 `idbPersistState` 取值**：`0`（空闲）/ 定时器 id（number，
    待发）/ `'idb'`（sync 在飞）/ `'again'`（sync 在飞且又排了一个）。
    卸载路径只在它是 **number** 时 `clearTimeout` + 归零，然后直接同步；
    `'idb'` / `'again'` 时不碰（并发 reconcile 落在同一 object store 上，由 IndexedDB
    按创建顺序串行化，安全）。
86. ℹ️ MEMFS 的 mtime 是 `Date.now()`（毫秒），emscripten 用 WASMFS 风格 `struct stat`
    的 `st_mtim` 暴露 → 毫秒精度可用。但
    **`std::filesystem::file_time_type` 的 epoch 不是 Unix epoch**（libstdc++ 的
    `__file_clock`），要靠"与 `clock::now()` 的差值"换算成 Unix 毫秒。
87. ℹ️ 游戏自己的 `fmt::println(stderr, ...)` 在浏览器里表现为 **`[error]`**
    （emscripten 的 `err = console.error.bind(console)`）→ 任何"无新 `[error]`"类断言
    都必须先把这些行白名单掉（`there is no app data directory`、`starting LinCity-NG`、
    `the main menu is ready`、`The assets are fetched from the web server`）。
88. ℹ️ `theMenu` 只在 `bootstrap()` 里创建，而 `bootstrap()` 在 `main()` 的
    `new Config()` + `Config::init()` 之后 → **`theMenu != nullptr` 蕴含
    `configPtr != nullptr`**，所以 `persist_flush()` 里先调
    `theMenu->autosave()`（内部用带 assert 的 `getConfig()`）再判 `configPtr` 是安全的。
89. ℹ️ `userdata::scan()` 每帧做一次目录遍历（`directory_iterator` + 每文件 3 次
    stat 类调用）。目录里只有几个文件时开销可忽略；P5 若在 profile 里看到它冒头，
    改成"写文件后标脏 + 每 N 帧扫一次"。
90. ℹ️ 浏览器里**每个 puppeteer launch 都是临时 profile → IndexedDB 天然为空**，所以
    持久化测试用独立浏览器实例即可拿到"首次启动"状态，不必手动清库；测试结束再
    `FS.unlink` + `IDBFS.syncfs` 做双保险清理。

### G. P4 多语言（设计已在 `wasm-deps/p4/` 原生验证，尚未接入构建）
91. 🔴 **`_()` 返回的 `const char*` 必须在切换语言后继续有效** → 字符串必须进
    **全局、只增不减**的池。容器用 `std::deque<std::string>`；**不能用
    `std::vector<std::string>`** —— `vector` 扩容会搬移元素，而短字符串
    （libc++ SSO ≤ 22 字节）的字符就存在对象内部，搬移后 `c_str()` 立刻变野指针。
    池是全局的，所以切语言时可以放心销毁旧 catalog 对象。
92. 🔴 **catalog 的 JSON 读取器必须容忍未知键与嵌套值**（`skipValue()`），否则
    `po2json.py` 加一个字段就会让整个语言加载失败。
93. ✅ **已验证**（`wasm-deps/p4/catalog_proto.cpp` 原生 69 项全过 +
    `check_dump.py` 与 Python `json.load()` 逐条比对）：最小 JSON 读取器逐字节还原
    `zh_CN.json` 的 **416 条 message + 1 条 plural + header**；`\n \t \" \\
    \uXXXX`（含代理对）正确解码；**11 种畸形输入全部被拒且保留旧 catalog**。
    → **catalog 保持 JSON 格式**，不需要自定义格式。
94. ℹ️ 查找用 `std::unordered_map<std::string_view, const char*>`（键指向池里的
    字符串，用 `const char*` 查不分配内存）：**200 000 次 9.45ms ≈ 47ns/次**。
95. ℹ️ 复数索引必须 **clamp 到 `forms.size()-1`**（`nplurals` 与 `forms.size()` 可能
    不一致）；`plural` 表达式编译失败时退回 `n != 1`。
96. ℹ️ `data/locale/*.po` **全仓库 0 处 `msgctxt`** → catalog 不用处理上下文。
97. ℹ️ `src/util/CMakeLists.txt` 里 `gettextutil` 现在是
    `add_library(gettextutil INTERFACE gettextutil.hpp)`；P4 改成
    `STATIC gettextutil.cpp gettextutil.hpp PluralExpression.hpp`。
    **四个 target（`lincity-ng` / `lincity_lib` / `lincity_lib_modules` /
    `lincity_gui`）已经都 link 了它**，不用改它们的 `CMakeLists.txt`。
98. ℹ️ `gettextutil` **不要依赖 `assets`**：只暴露
    `i18n::loadCatalog(const char*, size_t)` / `clearCatalog()` / `language()`，
    由 `main.cpp` 的 `bootstrap()` 用 `assets::get()` 把字节喂进去。
99. 🔴 **加载顺序**：`Config::init()` → 定语言（`autodetect` 时用 `navigator.language`，
    `zh-CN` → `zh_CN`，去 codeset）→ `assets::whenAll({"assets.idx", fontPath})`
    回调里 `assets::exists("locale/<lang>.json")` → `request` + `whenAll` →
    `i18n::loadCatalog` → **然后才** `assets::loadTree("gui/mainmenu.xml", ...)`。
    顺序错了菜单就是英文的。
100. 🔴 **语言切换要重建菜单 GUI**（`Paragraph::commit_changes()` 在**解析时**过
     `_()`，`src/gui/Paragraph.cpp:84-105`）。`MainMenu` 持有
     `std::unique_ptr<Desktop> menu` + 裸指针 `menuSwitch/mainMenu/newGameMenu/
     loadGameMenu/saveGameMenu/creditsMenu/optionsMenu` + 三个 `RadioButtonGroup` +
     以 `CheckButton*` 为键的 `loadFiles` → 重建时全部要重置，再跑
     `loadGui()` + `init()`。
     ⚠️ `leaveGame()` **不销毁 `game`**（`gameFrame()` 只把 `gameInitialized` 置
     false）→ 要让**游戏内**界面也换语言，切换时还要 `game.reset()`；当前局已由
     `Game::backToMainMenu()` 存成 `9_currentGameNG.scn.gz`，不会丢。
     上游 `MainMenu.cpp:799-810` 的「Restart Required」对话框与
     `// TODO: re-parse GUI to update translatable text` 要换成真的重建。
101. 🔴 `updateOptionsMenu()` 的语言列表（`#if ENABLE_NLS`）扫
     `std::filesystem::directory_iterator(appDataDir / "locale")` 并要求
     `<lang>/LC_MESSAGES/lincity-ng.mo` —— **web 构建里 `/assets` 根本不存在，会抛
     异常**。必须换成 `assets::list("locale/")`（清单里是 `locale/<lang>.json`）。
102. ℹ️ `extern std::string autoLanguage;`（`MainMenu.cpp:79`）**只有声明没有定义**，
     全仓库无定义也无使用（所以现在能链接）。P4 要么定义要么删掉。
103. ℹ️ `HelpWindow::getHelpFile()`（`:130`）用 `getLang()`：返回 `"C"` 走 `help/en/`；
     返回 `zh_CN` 时依次试 `help/zh_CN/` → 去 codeset → 去 region → `help/en/`
     （都走 `assets::exists()`）。`data/help/` 只有
     `ca cs de el en es fr gd gl nl pt_BR ru sv tr`，**没有 zh** → 自动回退英文。
104. ℹ️ 主菜单行号（`data/gui/mainmenu.xml`，8 行 3 列，行高 2.5 / 1×7）：
     **1 标题、2 Continue、3 New Game、4 Load、5 Save、6 Options、7 Credits、8 Quit**。
105. ℹ️ `zh_CN.json` 里 6 条 msgstr 与 msgid 相同（`$`、`<dir>`、`<file>`、
     `<width>x<height>` 等占位符），校对时保持原样。
### H. P5 预检（已核实）
106. ✅ **P5 不需要做「点击开始」音频手势门控** —— SDL3 的 emscripten 音频后端已经
     处理了 autoplay 限制（`wasm-deps/src/SDL3/src/audio/emscripten/
     SDL_emscriptenaudio.c`）：
     - `navigator.userActivation` 存在（所有现代浏览器）时**不装**手势监听，而是在
       context 处于 `suspended` 时起一个 `setInterval` 的 `silence_callback`（:274-296），
       每隔一个 buffer 周期检查 `navigator.userActivation.hasBeenActive`，一旦用户
       交互过就 `audioContext.resume()`；在此之前喂静音 buffer，**所以 app 不会因为
       队列被灌满而出问题**。
     - `navigator.userActivation` 不存在时走 emscripten 的 `autoResumeAudioContext`
       （`src/lib/libcore.js:1773-1781`），在 `document` 与 `#canvas` 上装一次性的
       `keydown`/`mousedown`/`touchstart` 监听。
     → 玩家点「New Game」时音频就会自己起来。**自己再加一层门控是多余的**，
     而且会挡住本来能自动恢复的路径。
107. ℹ️ 这也解释了为什么无头验证里「每个被 fetch 的音效都被 mixer 解码了」可以断言、
     却无法断言「真的听得到」：suspended 期间 SDL3 喂的是静音 buffer。
108. ℹ️ `ScriptProcessorNode is deprecated` 警告就来自这个后端（它用
     `createScriptProcessor`），是已知无害噪声。
109. ✅ **已修（P5，`34c47e7`）**：资源桥原来是 `fetch(url, { cache: 'no-store' })`
     → 每次开页面都重下全部资源。现在是 **`cache: 'no-cache'`**：请求**仍然到达
     服务器**（Network 面板照样看得见、仍然是按需 fetch），但发 `ETag` /
     `Last-Modified` 的服务器（python `http.server`、nginx、apache 都发）可以回 304，
     第二次打开就不再传字节。
     ⚠️ **不能用 `'default'`**：命中缓存的资源**根本不产生网络请求**，按需 fetch 会
     「看不见」，`verify-web.js` 的请求数断言也会全错。改后 176/176 不变、
     请求数与之前完全一致（run 6 英文启动都是 78 个）。
     桥本身只用了 `fetch` / `Response.ok` / `arrayBuffer()` / `Uint8Array` /
     `Module._malloc` / `HEAPU8.set` / `stringToNewUTF8`，都是 ES2015 级别的 API；
     `baseUrl` 是相对路径（`assets::init("assets/")`），所以放在任意子目录下都能托管。

110. 🔴 **`Browser.setDownloadBehavior` / `Page.setDownloadBehavior` 绑定在 CDP session 上：
     `detach()` 会取消它**，下载会**静默地不发生**（没有 `downloadWillBegin`、目录空）。
     验证脚本的 `setDownloadBehavior()` 因此把 browser 级与 page 级两个 session 都留着
     不放。
111. 🔴 **`std::filesystem::last_write_time` + `system_clock::now()` 的「与 now 的差值」
     换算在 emscripten 上会 ±1ms 抖动** —— 文件时钟是 `Date.now()`（整数毫秒），
     两次采样相互独立。结果：未修改文件的 mtime 在 `…693/…695/…694/…693` 之间跳，
     `userdata::scan()` 的签名每隔 1-4 秒就变一次，清单被反复推给 JS。
     ✅ 已修（P3-2）：**只测一次时钟偏移**（`fileClockEpochNs()` 静态常量）再换算，
     稳定目录实测只推一次。**这是主负责人复核 P3-1 时漏掉的**。
112. ℹ️ `userdata::scan()` 对**空目录**什么都不推（空签名 == 初始的 `""`）→
     `globalThis.__lincityUserData` 在第一个文件出现前一直是 `undefined`，
     消费方必须能处理 `undefined`。
113. 🔴 **「下载完成」的判据不能只看文件名出现** —— Chrome 先建目标文件（**0 字节**）
     再流式写入，也可能先写 `*.crdownload`。`waitForDownload()` 必须等
     「目录里没有 `.crdownload` + 大小非 0 + 连续 3 次轮询大小不变」。
     主负责人复核时实测读到 0 字节（`the downloaded file differs ... (0 vs 106543 bytes)`
     等 3 个 FAIL），修后 107/107。
114. ℹ️ 验证脚本里**带独立 sink 的 run 要关掉 per-page 音乐计数**
     （`newPage(name, sink, browser, trackMusic=false)`），否则一个会多次刷新页面的
     run 会打破「每页最多 3 首音乐」断言。
115. ℹ️ 存档根元素前有注释：`<!--This file is a lincity savegame.--><lc-game
     ldsv-version="2140">`，所以 `<lc-game` 在第 ~52 字节，不是 0。
116. ℹ️ 载入菜单坐标（`data/gui/loadgame.xml`，`W=1024,H=768` 模型）：
     `File0..File5` → x = 317.8、y = 288 + 45.7·(row−2)；「Load」按钮 → (815.5, 676.6)。
117. ℹ️ **导入命名规则**（对应 `MainMenu::updateLoadSaveMenus()`）：名字匹配
     `/^[1-6]_.*\.gz$/` → 原名写入；否则 `<n>_imported.gz`（第一个空槽，全满取最旧
     文件的槽）。⚠️ **同名旧文件会被 `FS.writeFile` 直接覆盖**，状态行目前没有提示
     —— P5 可以补一句「已覆盖 X」。
118. ℹ️ 工具条的位置约束：放在 `#canvas-frame` **之后**、`#meta` 之前，静态流式布局，
     **不用 `position: fixed`**，**不改 `#canvas` 的 CSS**（A-4/A-5）。表格行是
     **就地更新**的（不整体重建），否则按钮会在 `page.$()` 与 `click()` 之间被摘掉。
119. 🔴 **验证机的 `navigator.language` 是 `zh-CN`**（macOS 系统语言是中文）→ **主
     session（run 1/2/3）现在跑的是中文**，会顺带 fetch `locale/zh_CN.json` 与中文字体。
     游戏新增的 stderr 行 `info: the language is zh_CN` 在浏览器里表现为 `[error]`
     → **必须进 `KNOWN_NOISE` 与各 run 的 reload 过滤器**，否则「无新错误」类断言必 FAIL。
     ⚠️ 也就是说：**验证环境里「默认那次」不是英文那次**，写新断言时别假设默认是英文。
120. 🔴 **覆盖层采样断言在「游戏阻塞主线程解析剧本」时仍会漏**（22MB XML 阻塞 ~500ms，
     覆盖层可见窗口 <25ms，25ms 采样器 4 次里漏 1 次）→ 必须**同步记录**
     `__lincityAssetsBusy()` 的调用：`installOverlayWatcher` 里用
     `Object.defineProperty(window, '__lincityAssetsBusy', {get, set})` 拦截页面脚本的
     赋值，包一层记录**调用后**覆盖层的可见性；`overlaySamples()` 把事件与采样按 `t`
     合并。断言因此变强了（证明「游戏宣布加载剧本的那一刻覆盖层确实可见」）。
121. ℹ️ `assets::release(key)` 之后 `assets::get(key)` 返回 `nullptr` → catalog 的字节
     必须**先拷进字符串池再 release**（`loadLanguage()` 就是这么做的）。
122. ℹ️ EM_JS 的输出缓冲要用**模块作用域 `HEAPU8`**（`Module.HEAPU8` 在
     `ALLOW_MEMORY_GROWTH` 下是旧快照）；em_js 函数体最终被编译进 `wasmImports`
     对象字面量，模块作用域的 `HEAPU8` 与 `Module` 都在其作用域内（已实测）。
123. ℹ️ `options.xml` 的 `<if-NLS value="enabled">` 保留后，选项菜单的语言行是
     **第 8 行第 2/3 列**，裁剪坐标 x∈[470,1024]、y∈[612,694]。
124. ℹ️ 小地图那排 `Map/Stats/$/Eco` 按钮在**右上角 x∈[814,974]、y∈[510,543]**
     （`minimap.xml` 面板 384×270 在右下角，行 1 高 45、valign=bottom），
     是游戏画面上**唯一可见的可翻译文字** → 可作为「游戏内界面已翻译」的判据。
125. ℹ️ `MainMenu::changeLanguage()` 在 `languages.find()` 返回 `end()` 时对 `end()`
     做 `i++` 是 **UB**；启用 NLS 后这条路径第一次真正可达（配置里的语言可能没有
     catalog）→ ✅ 已修（`end()` 时从 `begin()` 开始）。
126. ℹ️ `catalogName()` 把 `en*`（如 `en-US`）也归一成 `en` —— 浏览器报的是 `en-US`，
     不归一会去找不存在的 `locale/en_US.json`（结果一样不加载，但日志/语言名更干净）。
127. ℹ️ `i18n` 额外暴露了 3 个**只读**访问器（`messages()` / `pluralEntries()` /
     `nplurals()`），**仅供原生自测与调试**（没有它们无法用 Python 逐条交叉比对）。
128. ℹ️ 选项菜单的语言行显示的是**配置值**（`autodetect`），不是**生效值**（`zh_CN`）
     —— P4-2 可以改成显示生效语言或 `autodetect (zh_CN)`。
129. ℹ️ 中文主菜单里 `Options`→**选择**、`Credits`→**积分** 正是 `plan.md`「四·补四」
     列的可疑旧译文 —— 界面上看确实别扭（应为「选项」「制作人员/鸣谢」之类），
     P5 人工校对时一起改。
130. 🔴 **切换语言时绝不能在 `changeLanguage()` 里直接重建 `menu`** —— 它是在
     `menu->event()` 的事件派发栈里被调用的（`menuFrame()` → `SDL_PollEvent` →
     `menu->event()` → `CheckButton::clicked` → `optionsMenuButtonClicked` →
     `changeLanguage`），销毁 `menu` 是 **use-after-free**。
     安全时机：`assets::tick()` 的回调（`app_frame()` 的顺序是
     `userdata::scan(); assets::tick(); theMenu->frame();` → `assets::tick()` 在
     `theMenu->frame()` **之前**且不在 `menu->event()` 栈上）。
     做法：`setLang(lang, done)` 的 `done` **只置 pending 标志**，
     `frame()` 开头消费 → `assets::loadTree(..., cb)` → `cb` 里真正重建。
131. 🔴 **`game.reset()` 会让 `GameView::buildTileTable()` 第二次执行**，而瓦片图形
     存在**全局的 ResourceGroup**（进程级寿命）→ 第二次会加第二套图形，`images.xml`
     被报重复。必须用静态守卫只建一次表；只有属于 GameView 自己的 `blank` 贴图要重新
     `requestTile`，并在 `~GameView()` 里 `delete`（它不归 TextureManager 管）。
132. ℹ️ 重建 GUI 时 `assets::loadTree("gui/mainmenu.xml", cb)` 找到的 XML/图片
     **还在内存里** —— 实测重建时 16 个 GUI 文档**没有**重新 fetch。
133. ℹ️ 重建必须重置的 `MainMenu` 成员（否则野指针）：`loadFiles`、三个
     `RadioButtonGroup`（新增 `clear()`）、`doubleClickButton` / `doubleClickTick`、
     `scenarioLoading`、`pendingWorld`、`musicParagraph`、`languageParagraph`、
     `currentLanguage`。
134. ℹ️ 重建后建议 `switchMenu(optionsMenu)`（留在选项菜单），用户能立刻看到新语言
     并继续切换；`switchMenu(optionsMenu)` 会调 `updateOptionsMenu()`。
135. ℹ️ 「Continue」在 `game.reset()` 之后仍可用 —— 当前局已由
     `Game::backToMainMenu()` 存成 `9_currentGameNG.scn.gz`；run 7 实测
     `loaded game from /userdata/9_currentGameNG.scn.gz`。
136. ℹ️ pending 标志**只在 `state == State::MENU` 时消费**：catalog 是异步 fetch 的，
     标志可能在用户已经开局之后才置上；这时重建要等菜单回来，不能把正在跑的游戏的
     GUI 拆掉。
137. ℹ️ `setLang` 新签名 `void setLang(const std::string& lang,
     std::function<void()> done = {})`；新增 `getEffectiveLanguage()`（无 catalog 时
     返回 `"en"`），而 `getLang()` **仍返回 `"C"`** —— `HelpWindow::getHelpFile()`
     依赖后者，**不要**把它改成 `"en"`。
138. ℹ️ run 7 的判据（可复用）：切到中文后主菜单与小地图按钮的截图哈希与 run 6 的
     **中文启动**那次**完全相同**（`f7059b5142e1` / `cabc7550ea09`）；「Restart
     Required」对话框的图片**从未被请求**；瓦片 344 个文件 / 345 次请求（多出来的那
     一次是 `blank.png`，第二个 GameView 重新要它）。
139. ✅ **已验证（P5）**：「任意静态服务器可托管」这条验收标准用
     **`python3 -m http.server`**（不是我们的 `scripts/serve.js`）实测成立 ——
     wasm 以 `application/wasm` 返回、主菜单可交互、343 张瓦片按需 fetch、
     IDBFS 挂载正常、无新错误、无 HTTP 错误（除 favicon）。已做成
     `scripts/verify-web.js` 的 **run 8**（11 项断言，176/176）。
140. ℹ️ run 8 的两个坑：① python 要用**独立端口**（`PORT + 8`）—— 上一个 run 的
     server 可能还没释放 `PORT`，python 会 `Address already in use` 直接退出；
     ② `python3 -m http.server` 的 banner **只在终端打印**，重定向到管道/文件时
     **完全没有输出** → 必须**轮询 HTTP** 探测服务器，不能读 stdout/stderr。
     没有 python3 时 run 8 **跳过**（记一条 pass 说明跳过，不算 FAIL）。
141. ✅ **已补（P5）**：`scripts/build-wasm-deps.sh` **入库** —— 原来构建 SDL3 家族与
     libxml2 的两个脚本只存在于被 gitignore 的 `wasm-deps/` 里，`build-web.sh` 与
     `cmake/emscripten-toolchain.cmake` 的报错信息指向一个全新 clone 根本不存在的
     路径。新脚本幂等、可单组件（`--list` / `bash scripts/build-wasm-deps.sh libxml2`），
     版本与 cmake 选项与实测一致；两处引用已改指向它。
     zlib **不在**其中：SDL3_image 会把 vendored zlib 装成 `libzlibstatic.a`
     （`SDL3_image::external_zlib`），项目复用它以保证二进制里只有一个 zlib。
142. ℹ️ emscripten 的 `instantiateAsync()`（`web/lincity-ng.js`）在 streaming 编译失败时
     会 `err("wasm streaming compile failed")` + `err("falling back to ArrayBuffer
     instantiation")` 再用 `ArrayBuffer` 实例化 → **服务器把 `.wasm` 发成
     `application/octet-stream` 也能起来**（只是多两条 console error）。
143. ℹ️ `scripts/prepare-assets.sh` 需要 `xsltproc`、`rsync`、`python3`（含
     **fontTools**，缺了直接 `die`，不静默跳过）、`xmllint`（**可选**，缺了用 python3
     校验 XML）。
144. ℹ️ 本机只有 Chrome（Safari 装了但没有可用的自动化，**Firefox 未安装、没有
     geckodriver**）→ 跨浏览器测试在这里做不了；README 已如实写「只测过 Chrome」。

145. 🐞 **已修（`cc54695`）：中文每个字下半部分被裁掉** —— 根因是
     **SDL3_ttf 用「字形自己那个字体的 ascent」定位基线**
     （`SDL_ttf.c` 的 `CollectGlyphs()`：`pos->y = y + F26Dot6(pos->font->ascent)`），
     而 `Paragraph::resize()` 用**主字体**的 `TTF_GetFontHeight()` 当行高来合成行。
     Noto Sans SC 的 ascent 是 **1.16em**、DejaVu Sans 只有 **0.928em** → 中文比英文
     低 5px（24pt 时），渲染出的 span surface 高 30 行而行高只有 28，
     `SDL_BlitSurface()` 把下面 2 行裁掉。
     **修法**：`scripts/match-font-metrics.py <font> <reference>` 把中文字体的
     `hhea` + `OS/2` 垂直度量改成主字体的（按 unitsPerEm 缩放；字形/cmap/name 不动），
     `prepare-assets.sh` 对 **web/assets 里的副本**执行（`data/` 的源文件不动，
     重新子集化也不会回退）。⚠️ FreeType 的 `face->ascender` 取自 **hhea**，
     只有 `OS/2.fsSelection` 的 **bit 7（USE_TYPO_METRICS）** 置位时才取 sTypo*
     （`freetype/src/sfnt/sfobjs.c`）→ 两张表都写，且**不要**去置那个位。
146. 🐞 **已修（同上提交）：`Paragraph::resize()` 现在会按渲染结果撑高行高**
     （`if(spansurface->h > lineheight * scale.y) lineheight = ceil(spansurface->h/scale.y)`）
     → 以后任何字体组合都不会再被裁。⚠️ 只改 `lineheight`，**不要**动 `baseline`
     （多 span 的行靠 `baseline - spanbaselines[i]` 对齐）。
147. ⚠️ **「渲染层」的 bug 用无头截图断言是看不出来的**：这个裁字 bug 在 176/176 全绿
     的状态下一直存在（缺字检查 `_font_missing_glyphs` 只查 cmap，不管度量）。
     → 凡是**字形位置/大小/基线**类问题，必须单独做探针：
     `wasm-deps/probe-font/probe.c`（gitignored，**别入库**）
     `emcc probe.c -I wasm-deps/install/include -L wasm-deps/install/lib -lSDL3_ttf -lSDL3 -sNODERAWFS=1 -sALLOW_MEMORY_GROWTH=1`
     然后 `node probe.js <primary> <fallback> <text> <out.rgba> [ptsize]` →
     打印两边的 height/ascent/descent、`TTF_GetStringSize`、surface 尺寸、ink bbox，
     并把 surface 存成 RGBA（用 python 转 PNG 放大 6 倍肉眼看）。
     **现在有常驻断言**：`_font_span_overflow(utf8)`（渲染出的 surface 比字体行高多几行，
     ≤0 = 不裁），run 6 对**全部 835 条目录字符串**逐一检查。
148. 🐞 **已修（同上提交）：右键进不了游戏** —— SDL3 的 emscripten 后端在 canvas 上
     只监听 `pointerdown`/`pointerup`（`button 2 → SDL_BUTTON_RIGHT`），
     **完全没有 contextmenu 处理**（`grep -rn contextmenu wasm-deps/src/SDL3/src` 零命中）
     → 浏览器菜单抢走鼠标，**松开事件永远不到**，游戏只看到按下。
     修法：`scripts/web/index.html` 在 **canvas** 上 `contextmenu` → `preventDefault()`
     （`contextmenu` 是独立事件，不影响 pointerdown/up；canvas 外的存档工具条保留正常菜单）。
149. ℹ️ 新增两个调试导出（`main.cpp`）：
     `_event_right_button_downs()` / `_event_right_button_ups()` —— 计数在
     `Event::Event(SDL_Event&)`（菜单与游戏都走它）。**run 9** 用真实右键
     （`page.mouse.down({button:'right'})`）验证：按下 + 松开都到游戏、浏览器确实发了
     contextmenu 且被页面拦掉、游戏里右键切换出地块信息面板（截图 hash 变化）。
150. ℹ️ headless Chrome **会**为 CDP 合成右键触发 `contextmenu`（run 9 实测 `seen=1`）；
     verify 里仍保留「没触发就改用合成 `MouseEvent` 验证 handler」的兜底分支。
     ⚠️ run 9 要**自己起 server**（每个 run 都 `server.kill()` 了自己的那个，
     端口可能还没释放 → `startServer` 重试 10 次），并用自己的 sink（否则会污染
     `allRequests` 的场景请求计数）。

## 四、下一步

### P3（需求 2）—— ✅ 已全部完成
1. ✅ **P3-1 IDBFS 挂载 + 自动持久化 + 卸载自动存档** —— `83f9e0a`（76/76 PASS），
   见 §2 与 §3 F 组（80-90）。
2. ✅ **P3-2 存档导出/导入（HTML 工具条）** —— 本次提交（107/107 PASS），见 §2 与
   §3 F 组（110-118）。导出文件已用 shell 独立校验（`gzip -t` + `xmllint` + 根元素
   `<lc-game>`），导入的存档游戏能真的载入。

### P4（需求 3）—— ✅ 已全部完成
3. ✅ **P4-1 启动时语言** —— `5d6d666`（134/134 PASS），见 §2 与 §3 G 组（119-129）。
4. ✅ **P4-2 运行时切换语言** —— `73e9b89`（165/165 PASS），见 §2 与 §3 G 组（130-138）。

### 之后：P5 打磨验收（清单见 `plan.md`「四·补五」）
5. **缓存策略**（H-109）：`fetch(url, {cache:'no-store'})` → 带版本的 `default` 或
   `no-cache` + ETag；改完重新核对所有「请求数」断言。
6. **HiDPI / 响应式 / 全屏**：canvas 现在固定 1024×768；硬约束 A-4/A-5（canvas 不能有
   border/padding/margin、CSS 尺寸不能写死、不用 `SDL_WINDOW_FILL_DOCUMENT`）；
   全屏建议用页面自己的按钮而不是 SDL。
7. **性能 / 内存**：只在无头 Chrome 的 SwiftShader 软件 WebGL 上测过（E-79）；
   已知开销点 `userdata::scan()` 每帧目录遍历（F-89）、
   `World::load()` 同步解析 22MB XML（C-43）。
8. **静态服务器与 README**：任意静态服务器 + `.wasm` 的正确 MIME 即可
   （不用 pthreads/SharedArrayBuffer，`serve.js` 故意不发 COOP/COEP）；
   `README.md` 现在还是上游桌面版的说明，要改成 web-only 的构建/托管/验证/已知限制。
9. **Safari / Firefox 未测**：已知风险点只有 `DecompressionStream`（缺失时自动跳过）。
10. **可选清理**：229 条 `#. MT:` 机器译文 + 11 个可疑旧译文（含 G-129 里界面上看到的
    `Options`→选择、`Credits`→积分）做一次人工校对；导入同名覆盖没有提示（F-117）。

## 五、改动记录

| 提交 | 内容 |
|---|---|
| `a9ad4ab` | git 基线（仅 `.gitignore` 变更） |
| `2eb511c` | **P1-a** —— emscripten 构建骨架 + `xmlpp` 兼容层 + i18n/cfgpath 桩 + `scripts/prepare-assets.sh` |
| `d534bb7` | **P1-b** —— 帧驱动主循环 + 拆线程 + WebGL 窗口。**游戏首次在浏览器里可玩** |
| `c0ee7bd` | **P2-a** —— `AssetManager` + fetch 桥 + 字体/界面 XML/图片改内存加载 + 异步调用点 + 占位纹理兜底 + 加载覆盖层 |
| `6c0bca6` | **P2-b1** —— 瓦片按需 fetch + 流式解码上传 + 进度门控 + 去 tiles preload。**需求 1 的图片部分完成** |
| `e626bf2` | **P2-b2-1** —— 音效清单化 + 按需 fetch/解码 + 修 5 个上游缺陷（含 `loadWaves()` 组作用域 bug）。`.data` 23.6MB → 9.0MB |
| `a68d00e` | **P4 预备** —— `data/locale/zh_CN.po` 重新生成 POT + msgmerge + 机器翻译补齐 229 条 → 417/417 全译 |
| `1ceb2b3` | 文档：记录 zh_CN 目录刷新与 11 个可疑旧译文 |
| `e155634` | **P2-b2-2** —— 音乐清单化 + OGG 按需 fetch/解码 + 修 6 个上游缺陷。`.data` 9.0MB → 716KB（只剩剧本） |
| `dac8b17` | **P2-b2-3** —— 剧本按需 fetch → `/tmp` → `World::load()`；**彻底移除 `--preload-file`**，`web/lincity-ng.data` 消失。**需求 1 完成** |
| `a68d00e` / `4176c01` / `ed06d35` / `bbbc4cf` | **P4 预备** —— `zh_CN.po` 417/417 全译；`po2json.py` + `subset-font.py`；`PluralExpression.hpp`；OFL 许可文本 |
| `83f9e0a` | **P3-1** —— `/userdata` 挂 IDBFS（`autoPersist`）+ 卸载自动存档 + `UserData.cpp` 清单。**需求 2 的核心** |
| `9dbcf73` / `e768c1d` / `2ee8048` / `4faef5c` | **P4/P5 预备** —— catalog 原型原生验证；子集中文字体入库；音频门控确认不需要；`no-store` 缓存策略记入 P5 |
| 本次 | **P4-1** —— catalog 运行时（`gettextutil.cpp`）+ `ENABLE_NLS=1` + `locale/` 资源 + 中文字体回退 + 启动时语言 + `font_missing_glyphs` 导出。**需求 3 的启动时部分完成** |
| `73e9b89` | **P4-2** —— 运行时切换语言（延迟重建 GUI + `game.reset()` + 删「Restart Required」+ 语言行显示生效语言）。**需求 3 完成** |

## 六、执行方式说明

- P2-b1 原计划派发给 `executor` 子代理，但**连续两次因 Token Plan 用量上限中断**
  （第二次确认工作区干净、无半成品），因此由主负责人自行实现并验证 —— 与既定流程的
  一处偏离。
- 额度恢复后，P2-b2 拆成三个子任务**依次**派发给 `executor`，每个子任务都要求
  "构建 0 error + `node scripts/verify-web.js` 全 PASS"。**主负责人对每个子任务都会
  独立复核**（审 diff + 自己重跑构建与验证）后才统一提交。
- P2-b2-1 由 `executor` 完成（37/37 PASS），主负责人复核通过后提交为 `e626bf2`。
  子代理额外修掉了 `loadWaves()` 的组作用域 bug —— 这不在原始 prompt 里，但它对
  按需加载是**必需的**（旧作用域下单个组就要拉全部 138 个文件），判断正确。
- P2-b2-2 由 `executor` 完成（46/46 PASS），主负责人复核通过后提交为 `e155634`。
  复核时**主负责人自己补了一个栈溢出守卫**（`playMusic()` 在"没有任何曲目匹配科技
  等级"时会无限递归）。子代理关于"`.data` 是 gzip 压缩"的说法是**误判**，已纠正
  （见 §3 D-67）。
- **P3-1** 由 `executor` 完成（76/76 PASS），主负责人复核通过后提交。
  复核时主负责人**实测了存档格式**（从 IDBFS 抓出 `9_currentGameNG.scn.gz` →
  `gzip -t` + `xmllint` + 根元素 `<lc-game>`，与 `data/opening/*.scn.gz` 同构），
  并纠正了派发 prompt 里两处**我自己写错的事实**（`addRunDependency` 不自动导出、
  `FS.syncfs` 只有 2 个参数），已记入 §3 F-80 / F-81。
- **P3-1**（`83f9e0a`）与 **P3-2**（本次）都由 `executor` 完成、主负责人复核后提交。
  两轮复核各查出真问题：P3-1 是我 prompt 里两处写错的事实（`addRunDependency` 不自动
  导出、`FS.syncfs` 只有 2 个参数）；P3-2 是**验证脚本的下载竞态**（读到 0 字节，
  3 个 FAIL）与 executor 自己修掉的 **P3-1 mtime 抖动 bug**（§3 F-111，那是我复核
  P3-1 时漏掉的）。→ 结论：子代理的「全绿」报告**必须由主负责人重跑复核**，
  这次就是靠重跑才发现的。
- **P4-1** 由 `executor` 完成（134/134 PASS），主负责人复核通过后提交。复核时主负责人
  独立重跑了原生自测（82 项 + Python 交叉比对）与浏览器验证（134/134），并看了中文
  主菜单截图（无豆腐块）。**这一轮 `executor` 主动修了两个缺陷**：
  `changeLanguage()` 的 `end()` 自增 UB、以及验证脚本里覆盖层采样的 flaky
  （改成同步记录 `__lincityAssetsBusy()` 调用，断言反而更强）。
- **P4-2** 由 `executor` 实现，但**因 Token Plan 额度上限中断、没有回报**。主负责人
  检查工作区发现实现是完整的（8 个文件、含 run 7 的 576 行验证代码），于是自己
  构建（0 error / 0 warning）+ 重跑验证（165/165）+ 补两处小改动后提交。
  → 教训：**子代理中断 ≠ 工作区不可用**；先 `git status` + 构建 + 验证，再决定是接手
  还是重派。

