# 计划：LinCity-NG → 浏览器

## 一、调研结论

### 代码规模
- `src/lincity/` 模拟核心 ≈ 1.9 万行
- `src/lincity-ng/` 游戏与界面 ≈ 1.1 万行
- `src/gui/` GUI 组件框架 ≈ 1 万行
- `src/util/` ≈ 0.05 万行

### 运行期资源（`data/`，不含 114MB 美术源文件 `data/models/`）
| 类型 | 数量/体积 | 备注 |
|---|---|---|
| PNG | 506 张 / 27MB | 瓦片图由 `data/images/tiles/images.xml` 描述，382 项 |
| 界面 XML | 22 个 | 引用 161 个图片路径 |
| 帮助文档 | 每语言 81 个 XML | 14 种语言，**无中文** |
| 音效 | 139 WAV / 14MB | + 3 OGG / 8.4MB |
| 剧本 | 6 个 `.scn.gz` | gzip XML |
| 字体 | `data/fonts/sans.ttf` | DejaVu Sans，**CJK 字形数 0** |
| 翻译 | 18 个 `.po` | `zh_CN.po` 基于旧模板，462 条中 5 条 fuzzy |

### 文件 I/O 入口（仅约 15 处，改造面可控）
- `src/gui/TextureManager.cpp` → `IMG_Load(path)`
- `src/lincity-ng/GameView.cpp` → `readImage()`（IMG_Load）、`preReadImages()`（读 images.xml）、`readTexture()`
- `src/gui/ComponentLoader.cpp` → `loadGUIFile()`（读界面 XML）
- `src/gui/Document.cpp` → `parse()` 的 `src=`（读帮助 XML）
- `src/gui/FontManager.cpp` → `TTF_OpenFont(path)`
- `src/lincity-ng/Sound.cpp` → 3 处（sounds 配置 XML、`MIX_LoadAudio` ×2）
- `src/lincity-ng/Config.cpp` → 读/写 `lincityconfig.xml`
- `src/lincity/xmlloadsave.cpp` → `World::save/load`（zlib gz + libxml2）
- `src/lincity-ng/Dialog.cpp` → `saveGameStats()`（ofstream）
- `src/lincity-ng/HelpWindow.cpp` → `getHelpFile()`（`filesystem::exists` 探测）
- `src/lincity-ng/MainMenu.cpp` → 2 处 `directory_iterator`（存档槽列表、locale 列表）
- 图片引用统一走 `texture_manager->load()`：`Image.cpp`、`DocumentImage.cpp`、`Panel.cpp`

### 四个硬阻塞点
1. `src/gui/PainterGL/PainterGL.cpp` 使用固定管线立即模式（`glBegin`/`glPushMatrix`/`GL_GENERATE_MIPMAP`），WebGL2 不支持 → **web 版走 `PainterSDL`（SDL_Renderer → GLES2/WebGL）**，构建时禁用 GL 模式。
2. `libxml++`（依赖 glibmm）无 wasm 移植 → 用到的 API 极小（`xmlpp::TextReader` 的 11 个方法 + `xmlpp::ustring`），**自写兼容层直接包 libxml2 的 `xmlTextReader`**，163 处调用可零改动：
   `read` / `next` / `get_name` / `get_node_type` / `get_value` / `move_to_element` / `move_to_next_attribute` / `is_empty_element` / `get_depth` / `get_attribute` / `read_inner_xml`。
   另：`xmlloadsave.cpp` / `Config.cpp` 已直接使用 libxml2 C API（`xmlTextWriter*` 等）。
3. 字体无 CJK 字形 → **必须补一个 OFL 中文字体并做子集化**。
4. 主循环阻塞 + 线程：
   - `MainMenu::run()` 与 `Game::run()` 是嵌套阻塞循环 + `SDL_WaitEventTimeout`；
   - `GameView` 图片预读线程、`Sound` 加载线程用 `SDL_CreateThread`。

### 其它事实
- 存档格式：gzip XML（`ldsv-version` 属性），浏览器端可原样保留 → 与桌面版互通。
- i18n：`src/util/gettextutil.hpp` 定义 `_()` / `N_()`；`GameView.cpp` 有 2 处 `ngettext`（需复数支持）。
- 语言列表当前靠扫 `data/locale/` 目录（`MainMenu::updateOptionsMenu`）。
- `data/help/<lang>/<topic>.xml`，`HelpWindow::getHelpFile()` 已有回退到 `en` 的逻辑。
- 本机：macOS arm64，cmake 3.31.6，node v23.6.0，python 3.9.6，emsdk 初始 3.1.51，无 git 仓库。

## 二、技术方案

**Emscripten 把现有 C++ 编译为 WebAssembly + 一层薄 JS 外壳。** 不做 TypeScript 重写（4 万行、模拟规则与存档格式需 1:1 复刻，风险远高于移植）。

| 决策点 | 选择 | 理由 |
|---|---|---|
| 渲染 | SDL_Renderer（`PainterSDL`），禁用 GL 模式 | 固定管线在 WebGL2 不可用 |
| 资源加载 | 自建 `AssetManager` + `fetch`，非阻塞、内存解码 | 满足需求 1；避开 Asyncify |
| 线程 | **不用 pthreads** | 免 COOP/COEP 头，任意静态服务器可托管 |
| XML | libxml2（C API）+ 自写 `xmlpp::TextReader` 兼容层 | 甩掉 glibmm/libxml++ |
| 图片解码 | 优先 SDL3_image 内存解码；备选浏览器 `createImageBitmap` | SDL3_image 的 emscripten port 可能缺失 |
| 音频 | 优先自建 SDL3_mixer（只开 wav/ogg）；备选 WebAudio | SDL3_mixer 无官方 port |
| 存档 | Emscripten `IDBFS` 挂载 `userDataDir` | 格式不变，可与桌面互通 |
| 配置 | 同放 IDBFS（沿用 `lincityconfig.xml`） | 代码零改动 |
| 多语言 | 构建期 `po → JSON` + 运行时内存 catalog 替换 gettext | 支持运行时切换、按需拉取 |
| 原生构建 | **不保留**（用户确认） | 可直接改造源码，无需双后端 |

依赖现状（2026）：emscripten 新版有 `sdl3`、`sdl3_ttf` 官方 port；`sdl3_image` 有 PR、`sdl3_mixer` 尚无 → 这两个用 `emcmake` 从源码自建。`libxml2` 用 `emcmake` 自建，`zlib` 用官方 port，`fmt` header-only 直接编。**emsdk 需从 3.1.51 升级到最新稳定版（SDL3 官方文档明确要求）。**

放弃的备选方案：Asyncify 同步门面（运行时开销 + 与事件泵交互复杂）、`--preload-file`/`--embed-file` 全量预载（违背需求 1）、TypeScript 重写。

## 三、三项需求的落地设计

### 需求 1：按需 fetch
```
C++ AssetManager ──request(path)──▶ asset_bridge.js ──fetch()──▶ 静态服务器
       ▲                              (并发上限 6~8)
       └───onReady(path, ptr, len)──── ArrayBuffer 存入内存表
```
- 所有 loader 改内存输入：`IMG_Load_IO(SDL_IOFromConstMem)`、`TTF_OpenFontIO`、`MIX_LoadAudio_IO`、`xmlReaderForMemory`。
- 同步 API 处理：`texture_manager->load()` 未命中时登记请求并返回占位纹理，资源到达后解码/上传/`setDirty()` 重绘；界面 XML 先预扫描 `src=` 批量预取，再同步解析。
- 启动序列：`assets.json` 清单 → 字体 → 语言包 → `mainmenu.xml` 及引用图 → 主菜单可交互；进入游戏时才拉 `images.xml` + 382 张瓦片（后台流式 + 进度条 + 每帧限量上传纹理）。
- 移除两个 SDL 线程，改为主线程队列。

### 需求 2：IndexedDB 存档
- `userDataDir` 挂 `IDBFS`；启动 `await syncfs(true)`，每次 `saveCityNG` 后 `syncfs(false)`。
- 存档槽列表继续用 `directory_iterator`（IDBFS 支持），格式仍为 `.scn.gz`。
- 附加：导出/导入存档文件（Blob 下载 / 文件选择器）；`visibilitychange` / `beforeunload` 触发自动存档。

### 需求 3：多语言（默认 en + zh）
- 构建期：`data/locale/*.po` → `web/assets/locale/<lang>.json`（含复数形式）。
- 运行时：`_()` / `N_()` / `ngettext()` 改为查内存 catalog；语言来源 = 配置项，首次自动检测 `navigator.language`（`zh*` → `zh_CN`，否则 `en`）；切换语言 → 拉新 JSON → 换 catalog → **重建菜单 GUI**；语言列表改为读清单。
- 默认只发 en + zh_CN。
- 字体：新增 OFL 中文字体并子集化。
- 翻译：`msgmerge` 更新 `zh_CN.po` 并补齐缺失/fuzzy；帮助文档无中文 → 回退英文。

## 四、分阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| **P0 依赖验证**（go/no-go） | 升级 emsdk；`emcmake` 构建 SDL3/SDL3_ttf/SDL3_image/SDL3_mixer/libxml2；最小 demo：canvas 窗口 + 内存解码 PNG 绘制 + TTF 渲染中文 + 播放 WAV + 解析 XML + IDBFS 写文件 | demo 在浏览器跑通；确认 `IMG_Load_IO`/`TTF_OpenFontIO`/`MIX_LoadAudio_IO`/`xmlReaderForMemory` 可用 |
| **P1 骨架跑通** | CMake 工具链、`xmlpp` 兼容层、主循环改帧驱动（`emscripten_set_main_loop` + `SDL_PollEvent`）、禁用 GL 模式 | 浏览器里出现主菜单并可点击（资源可暂用预载兜底） |
| **P2 按需 fetch** | `AssetManager` + JS bridge、各 loader 内存化、占位纹理与进度条、`assets.json` 清单、移除线程 | Network 面板可见按需请求；慢网有占位与进度；首屏只拉主菜单所需资源 |
| **P3 存档与配置** | IDBFS 挂载与 syncfs 时机、导出/导入、自动存档 | 刷新后存档仍在；导出的 `.scn.gz` 可被桌面版读取 |
| **P4 多语言** | po→JSON、catalog、`ngettext`、语言切换重建 GUI、中文字体子集、`zh_CN.po` 更新补译 | 中文无方块；不刷新切换 en/zh 生效；帮助正确回退 |
| **P5 打磨验收** | 性能（纹理上传预算、帧率）、HiDPI/缩放/全屏、内存、构建脚本 + 静态服务器、README | 完整一局可玩；Chrome/Safari/Firefox 通过。✅ **音频手势门控不用做**（SDL3 后端已处理，见 `state.md` H-106） |

产物：`web/index.html`、`web/lincity.js`、`web/lincity.wasm`、`web/assets/**`。

### 四·补：P2-b2 子计划（音效 / 音乐 / 剧本按需 + 彻底移除 preload）

P2-b1 已把瓦片移出 preload，`web/lincity-ng.data` 从 45.7MB 降到 23.6MB，剩下
`sounds`(14MB) / `music`(8.4MB) / `opening`(712KB) 三个目录。P2-b2 分三个可独立
构建 + 验证的子任务依次执行，**每个子任务都把自己负责的目录从 `PRELOAD_DIRS`
里删掉**，用"删掉后游戏必须仍然正常"作为硬性强制函数（否则 preload 还在时，
代码偷偷回退到文件系统也测不出来）。

| 子任务 | 内容 | 关键设计 |
|---|---|---|
| **P2-b2-1 音效按需** | `Sound::loadWaves()` 不再一次性 `MIX_LoadAudio` 138 个 WAV | ① `Sound` 构造函数**不再碰任何资源**（现在 `new Sound()` 在 `main()` 里、**早于 `assets::init()`**，必须拆出 `Sound::loadAssets()` 由 `bootstrap()` 在 `assets::init()` 之后调用）；② 启动时只 fetch 4KB 的 `sounds/sounds.xml` 清单，解析成"名字 → asset key 列表"和"ResourceGroup → key 列表"，**不加载音频**；③ `playSound`/`playASound` 时若未解码则 `assets::request()` + 跳过本次播放（**不做延迟播放**，否则模拟里会一次性爆出一串声音）；④ 清单解析后立刻预取**全局作用域**的声音（`Click`/`Build`/`Raze`/`Rocket*`，共 7 个小文件）以免菜单第一次点击无声；⑤ 解码用 `MIX_LoadAudio_IO(mixer, SDL_IOFromConstMem(...), /*predecode=*/true, /*closeio=*/true)`，**解码后立刻 `assets::release(key)`**；⑥ **必须修 UB**：`Transport::playSound()` 的 `rand()%num_sounds`（`num_sounds = chunks.size()/2`）在 size 为 0 或 1 时是除零；`playASound(nullptr)` 必须安全（现在 `loadWaves` 会把 nullptr 塞进 `chunks`） |
| **P2-b2-2 音乐按需** | `loadMusicTheme()` + `playMusic()` 改内存/异步 | ① `music/<theme>/<theme>.xml`（602B）走 `assets` + `xmlpp::TextReader(const char*, size_t)` 内存构造函数，`song::filename` 改存 **asset key**；② `playMusic()` 变异步：`assets::request(key)` → `whenSettled` → `MIX_LoadAudio_IO(mixer, io, /*predecode=*/false, /*closeio=*/true)` → `MIX_SetTrackAudio` + `MIX_PlayTrack`；③ **必须用 `musicGeneration` 计数器**丢弃过期的到达回调（用户连点"下一首"时旧 OGG 还在路上）；④ 音乐预加载顺序见下方"已确认的 SDL_mixer 行为" |
| **P2-b2-3 剧本按需 + 移除 preload** | `opening/*.scn.gz` 按需 + 删掉 `--preload-file` | ① `MainMenu::newGameStartButtonClicked()` 选中 `File0..File5` 时不再同步 `loadCityNG(path)`，改为 fetch → 写 **MEMFS 临时文件**（`/tmp`，不要写 `userDataDir`，P3 那里是 IDBFS，会把 700KB 同步进 IndexedDB）→ 复用现有 `World::load()`（它用 `gzopen`，改造面最小）；② 用 `assets::notifyUiBusy()` 显示覆盖层，失败要回退到菜单而不是卡死；③ 彻底删除 `LINCITYNG_WEB_PRELOAD_ASSETS` / `LINCITYNG_WEB_PRELOAD_DIRS` / `--preload-file` 与 `build-web.sh` 的 `--preload/--no-preload/--preload-dirs`，`web/lincity-ng.data` 消失；④ 更新 `scripts/verify-web.js` 的预期 |

#### 已确认的 SDL_mixer 行为（读 `wasm-deps/src/SDL3_mixer/src/SDL_mixer.c:1023-1183` 得出）

`MIX_LoadAudioWithProperties()` 在 `ondemand=false`（默认）时，无论 `predecode` 真假
都会用 `SDL_LoadFile_IO(io, &precachelen, false)` **把整个压缩文件拷进 `audio->precache`**，
然后在 `closeio` 为真时 `SDL_CloseIO(origio)`。因此：

- `closeio=true` 对流式（`predecode=false`）是**安全的**，SDL_mixer 自己就是这么用的
  （`MIX_LoadAudio()` 文件版无条件传 `closeio=true`）。
- **`MIX_LoadAudio_IO` 返回后就可以 `assets::release(key)`** —— 字节已被拷进
  `audio->precache`，不存在"流式播放期间还要读原 buffer"的生命周期耦合。
- 音乐沿用 `predecode=false`（内存里只放一份压缩数据 2~3.7MB），音效沿用
  `predecode=true`（WAV 本来就是 PCM，解码后即可释放原字节）。
- `mixer` 参数可以传 NULL（"SDL_mixer will set reasonable defaults"），但我们有自己的
  `Sound::mixer`，直接传它更一致。

#### 已确认的 `AssetManager` 行为（P2-b2 直接依赖）

- `release(key)` 会 `ready=false` 且**不清 `failed`**；`inflight` 在 settle 时已被清成
  `false`（`asset_on_ready`/`asset_on_error` 都做 `e.inflight = false`）。所以
  **release 之后再次 `request(key)` 会重新 fetch** —— 音效/音乐必须自己在 C++ 侧记
  "这个 key 已经解码成 `MIX_Audio` 了"，否则会反复重新下载。
- `request()` 对 `ready || failed || inflight` 的 key 直接早退（幂等）。
- `whenSettled(key, cb)` 在 key 已 settle 时**立刻**排队回调（下一个 `tick()` 执行），
  否则挂到 `g_settleWaiters[key]`。
- `assets::tick()` 在 `app_frame()` 开头调用，回调里可以安全地创建/销毁对象。
- `assets::exists(key)` 查 `assets.idx` 清单 —— **发请求前用它过滤，避免必 404**。

### 四·补二：P3（IndexedDB 存档）设计要点 —— 已核实

**核心机制：`Module.preRun` + `addRunDependency`/`removeRunDependency`**

已确认产物 `web/lincity-ng.js` 里：
- `var Module=typeof Module!=="undefined"?Module:{};` → 在 `index.html` 的内联 `<script>`
  里先定义 `window.Module = { preRun: [...] }` 再加载 `lincity-ng.js` 是可行的。
- `Module["addRunDependency"]` / `Module["removeRunDependency"]` **已经被 emscripten
  自动导出**（`Module["addRunDependency"]=addRunDependency`），不需要加
  `EXPORTED_RUNTIME_METHODS`。
- `run()` 的顺序是 `preRun(); if(runDependencies) await resolveRunDependencies();
  ... initRuntime(); ... callMain(args);` —— **run dependency 会被 await，
  `main()` 一定在 IDBFS populate 之后才跑**。这正好解决"必须在 `Config::init()`
  之前挂好 IDBFS"的硬约束。
- `Module.FS` / `Module.IDBFS` 已在 `EXPORTED_RUNTIME_METHODS` 里（27 处 `IDBFS`、
  6 处 `syncfs`）。

所以 P3 不需要改 `main()` 的顺序，只需要在 `scripts/web/index.html` 里加
`Module.preRun`（见下面的完整片段）。

**核心机制 2：🔴 IDBFS 的 `autoPersist: true` 挂载选项（emscripten 7.0.1）**

`~/.emsdk/upstream/emscripten/src/lib/libidbfs.js:67-115` 的 `IDBFS.mount()` 支持
`mount.opts.autoPersist`：开启后会在 `node_ops.mknod` / `rmdir` / `symlink` /
`unlink` / `rename` 与 `stream_ops.write` / `close` 上注入写跟踪，
**每次文件关闭自动 `IDBFS.queuePersist(mount)`**，而 `queuePersist` 用
`setTimeout(startPersist, 0)` 把同一帧里的多次写**合并成一次 sync**，并且在
已有 sync 在飞时排队下一次（`idbPersistState = 'again'`）。

已确认 **`syncfs(true)` 填充回来的节点同样带注入的写跟踪**：
`reconcile()` → `storeLocalEntry()` → `FS.writeFile(path, contents, {canOwn:true})`
→ `FS.open(O_CREAT)` → 走注入后的 `mknod`，所以之后 `fopen("w")` 覆盖写 +
`close` 会触发 `queuePersist`。

→ **结论：P3 不需要手动 `syncfs(false)`**。完整片段：
```js
window.Module = {
  preRun: [function () {
    var fs = Module.FS;
    try { fs.mkdir('/userdata'); } catch (e) { /* 已存在 */ }
    var mount = fs.mount(Module.IDBFS,
                         { root: '/userdata', autoPersist: true }, '/userdata');
    window.__lincityUserDataMount = mount;   // 卸载时要用
    Module.addRunDependency();
    fs.syncfs(true, function (err) {          // populate：读回上次的存档与配置
      if (err) { console.warn('[idbfs] populate failed: ' + err); }
      Module.removeRunDependency();
    });
  }]
};
```
⚠️ **`autoPersist` 的 `setTimeout(..., 0)` 在 `beforeunload` / `pagehide` 期间可能
不触发** → 卸载路径必须**直接**调 `FS.syncfs(mount, false, cb)`，绕开队列。

**其余要点**
- **自动存档**：`visibilitychange`（`document.hidden`）+ `pagehide` / `beforeunload`
  → 调导出函数 `Module._persist_flush()`（同步 wasm 调用，可以在 unload 处理器里跑）
  → C++ 侧保存当前局到 `userDataDir/9_currentGameNG.scn.gz` + `Config::save()`
  → 再由 JS 直接 `FS.syncfs(mount, false, ...)`。
  ⚠️ `World::save()` 是同步的（120KB gz / 22MB XML，几百毫秒），在 unload 处理器里
  可接受，但不要在 `visibilitychange` 上做得太频繁。
  ⚠️ `MainMenu` **没有公开的 game 访问器** → P3 要加
  `bool hasGame() const` / `void autosave()`。
- **不要**把剧本临时文件写进 `/userdata`（P2-b2-3 已规定写 `/tmp`）—— 现在
  `/userdata` 是 IDBFS + `autoPersist`，写进去会立刻被持久化。
- `Game::backToMainMenu()` 已经会写 `9_currentGameNG.scn.gz`；`Game::quickSave()`
  写 `quicksave.scn.gz`；`MainMenu::loadGameSaveButtonClicked()` 写 6 个存档槽
  （`<n>_Y<year>_Tech<t>_Cash<c>_P<pop>.gz`）。`Config::save()` 的调用点：
  `MainMenu.cpp:759`（选项菜单返回）、`main.cpp:97`（SDL_EVENT_QUIT）、
  `main.cpp:124`（`wantsQuit()`）。
  → 这些**全部不需要改**，autoPersist 会处理。
- `Config::init()` 已有 `if(!is_directory(userDataDir)) create_directories(...)`
  （`src/lincity-ng/Config.cpp:379-383`），IDBFS 挂载后目录必然存在，不会冲突。
- 导出/导入：导出 = 读 `/userdata/*.scn.gz` → Blob → `<a download>`；导入 =
  `<input type=file>` → 写进 `/userdata`（autoPersist 持久化）→ 刷新存档菜单。
  格式保持 `.scn.gz`，桌面版可读。UI 建议放在 HTML 外壳（canvas 外的小工具条），
  比改 `data/gui/*.xml` 侵入性小得多。

### 四·补三：P4（多语言）设计要点 —— 已核实

**i18n 现状**
- `src/util/gettextutil.hpp` 是 web 桩：`_()` 有 `const char*` 和 `const std::string&`
  两个 `static` 重载（**每个 TU 一份**），`N_(MSG)` 是宏，`ngettext(singular,
  plural, n)` 只按 `n==1` 二分。
- 调用量：**227 处 `_()`**、**258 处 `N_()`**、**2 处真实 `ngettext`**（都在
  `src/lincity-ng/GameView.cpp:1480` 与 `:1487`）。
- GUI XML 里 `translatable="yes"` 的文本在**解析时**过一次 `_()`：
  `src/gui/Paragraph.cpp:85-105` 的 `commit_changes()` 会 `text = _(text)`，
  并且会保留/还原首尾空格。
  → **运行时切换语言必须重新解析 GUI**。上游在
  `src/lincity-ng/MainMenu.cpp:770-782` 留了 TODO（`// TODO: re-parse GUI to update
  translatable text`），目前的行为是弹一个 "Restart Required" 对话框。P4 要把
  它换成真的重建。
- `MainMenu.cpp:289-307`（`#if ENABLE_NLS`）靠扫 `appDataDir/locale` 目录列语言，
  再硬编码加 `autodetect` 与 `en`；`MainMenu::changeLanguage()`（`:615-638`）调
  `setLang()`。`HelpWindow.cpp:130` 用 `getLang()` 选帮助文档语言。
- `main.cpp` 里 `setLang()` / `getLang()` 目前是空桩（`getLang()` 返回 `"C"`）。
- `data/gui/options.xml:144-169` 的语言选择 UI 包在 `<if-NLS value="enabled">` 里，
  `scripts/prepare-assets.sh` 默认 `NLS=disabled` 会把它剥掉（脚本内置断言）。

**翻译数据（🔴 2026-12-08 实测：zh_CN.po 严重过时）**
- `data/locale/*.po` 共 19 个语言，**都是 2007~2013 年的老文件**（`zh_CN.po` 头部
  `POT-Creation-Date: 2007-12-19`）。原文件 `msgfmt --statistics`：
  **457 translated + 4 fuzzy**（462 个 msgid）。
- **没有 `.pot` 模板**（桌面构建用 `mk/cmake/modules/TranslateTarget.cmake`
  在构建期生成，现在已是孤儿文件）。P4 必须自己生成（已实测可行）：
  - C++：`xgettext --from-code=UTF-8 --language=C++ -k'_:1' -k'N_:1'
    -k'ngettext:1,2' --files-from=<src/**/*.cpp,*.hpp 去掉 src/compat/>`
    → **351 条**（含 1 条 `msgid_plural`）
  - GUI XML：`xgettext --from-code=UTF-8 --its=data/gui/gui.its
    --files-from=<data/gui/**/*.xml>` → **81 条**
    （`data/gui/gui.its` 的规则是 `//*[@translatable='yes'] → translate="yes"`，
    其余 `translate="no"`；`<if-NLS value="enabled">` 里的 "Language" 能被抽出）
  - `msgcat --use-first cpp.pot gui.pot` → **417 条**
  - ⚠️ `xgettext --from-code=C++` 是错的（会 warning 并回退 ASCII），必须
    `--from-code=UTF-8`。⚠️ 本机 `msgmerge` **不支持 `--previous-id`**。
- **`msgmerge --no-fuzzy-matching` 后的实际覆盖（关键数字）**：
  | 来源 | 条目 | 已译 | 覆盖 | fuzzy | 未译 |
  |---|---|---|---|---|---|
  | GUI XML | 81 | 62 | **77%** | 3 | 16 |
  | C++ | 351 | 142 | **40%** | 4 | 205 |
  | 合计 | 417 | 192 | **46%** | 4 | 221 |
  另有 **269 条旧条目被废弃**（`#~ msgid`）。
  允许模糊匹配时是 188 translated / 105 fuzzy / 124 untranslated —— 但 **fuzzy 条目
  不应当作译文发布**（`--no-fuzzy-matching` 才是可发布的口径）。
- 🔴 **GUI 里未译的 16 条恰好是最显眼的菜单标签**：`Language`、`Resolution`、
  `Map Size`、`Help`、`License`、`Village`、`Without trees`、`Air Pollution`、
  `Labor`、`High Voltage`、`Low Voltage`、`Tenants`，以及一批快捷键提示
  （`[h] Hide high buildings.`、`[m] Scroll up.` …）。
  → 直接发布现有 po 会得到一个**中英混杂**的界面。
- 🔴 **`zh_CN.po` 没有 `Plural-Forms` 头**（`grep Plural-Forms` 零命中）→
  转换器必须为中文补默认值 `nplurals=1; plural=0;`，`ngettext` 才能正确工作。
- 工具齐备：`/opt/homebrew/bin/{msgfmt,msgmerge,xgettext,msgcat}`。
- **机器翻译可行**：`mmx` 1.0.16 已装（`/usr/local/bin/mmx`），
  `MINIMAX_API_KEY` / `MINIMAX_API_BASE` 已在环境里。
  → ✅ **用户已确认：机器翻译补齐缺口**。已提交 `a68d00e`：
  `data/locale/zh_CN.po` 现在 **417/417 全译**（`msgfmt --check` 通过，0 未译
  0 fuzzy），其中 **229 条带 `#. MT: machine translated (2026-12-08), please
  review.` 标记**，人工复核清单在 `wasm-deps/p4/mt-review.txt`。
  可复现脚本（都在 gitignore 的 `wasm-deps/p4/`）：
  `extract_gap.py`（抽缺口 + 术语表）→ `translate_missing.py`（调 `mmx text chat`，
  批量 25 条，校验占位符，可断点续跑）→ `apply_mt.py`（回填 po）。
  🔴 **`#.` 注释必须放在条目最顶部**，不能夹在 `msgid` 和 `msgstr` 之间
  （否则 `msgfmt` 报 `missing 'msgstr' section`）。
  🔴 复数条目要**只保留 `msgstr[0]`**（`nplurals=1`），多写一行 `msgstr[0]` 会让
  `msgfmt` 报 `plural form has wrong index`。

### 四·补四：旧译文里值得人工修的可疑项（P4 后续清理，本轮**故意没动**）

机器翻译在新句子上纠正了旧术语表的几个错误，但旧条目本身保持原样，会造成同一
界面内译名不一致。以下是抽查出的可疑旧译文（英文 → 现译文 / 建议）：

| 英文 | 现译文 | 建议 | 说明 |
|---|---|---|---|
| `Park` / `Parks` | 停车场 | 公园 | 明显错译（park 是公园，不是停车场） |
| `Coal` | 矿山 | 煤 | 混淆了 coal 与 ore |
| `Coal Mine` / `Coal mines` | 矿山 | 煤矿 | 同上 |
| `Coal powers` | 矿石 | 燃煤电厂 | 同上 |
| `Ore mines` / `Ore Mine` | 矿山 | 矿山 | 正确 |
| `Credits` | 积分 | 制作人员 | 致谢页不是"积分" |
| `Unemp.` | 不空的 | 失业 | 明显错译 |
| `Net` | 网 | 净值 | 经济面板里的净额 |
| `Residences` | 居住率 | 住宅 | 建筑名 |
| `Ok` | 可以 | 确定 | 按钮文案 |
| `Tips` | 垃圾场 | 待确认 | 需查上下文是"提示"还是"垃圾场" |

修这些属于**内容修改**，会改动已有译文，建议与 `#. MT:` 标记的 229 条一起做一次
人工校对 pass。

**字体（已实测）**
- `data/fonts/sans.ttf`（619KB）是唯一字体族 `sans`，**族名是 DejaVu Sans**
  （5440 字形 / 5204 cmap），Latin Extended 覆盖完整（含 `ł` `š` —— 它们出现在
  `data/gui/creditslist.xml` 的贡献者名字里）。
- 已有可用素材：`wasm-deps/spike/assets/NotoSansSC-Regular.otf`（8.3MB，31036
  glyphs / 30890 cmap 条目，name 表确认
  `© 2014-2021 Adobe`、`SIL Open Font License 1.1`、许可 URL
  `http://scripts.sil.org/OFL`）→ **可以合法打包，但必须随附 OFL 许可文本**。
- 子集化工具齐备：Python `fontTools 4.60.2`（可编程子集化）、
  `/opt/homebrew/bin/hb-subset`。
- `TTF_AddFallbackFont(font, fallback)` 已在 P0-d spike 验证可行（OTF/CFF 也能用）。
- `TTF_FontHasGlyph(font, cp)` 会跟随 fallback 链 → 做成"中文无 tofu"的回归检查。

**✅ 已写好并实测的两个 P4 脚本（都在 `scripts/`，已提交）**

1. `scripts/po2json.py <in.po> <out.json>` —— po → 运行时 JSON。实测
   `data/locale/zh_CN.po` → **416 条 messages + 1 条 plurals，18.9KB，0 skipped**。
   JSON 格式（version 1）：
   ```json
   { "version": 1, "language": "zh_CN", "nplurals": 1, "plural": "0",
     "messages": { "<msgid>": "<msgstr>" },
     "plurals":  { "<msgid>": { "plural": "<msgid_plural>",
                                "forms": ["<msgstr[0]>"] } } }
   ```
   - 空译文、fuzzy、废弃（`#~`）条目**一律不导出** → 运行时回退到 msgid（英文）。
   - `plurals[].forms` 永远补齐到 `nplurals` 个（缺的用英文源串填），
     运行时不会遇到空洞。
   - `plural` 是 gettext 复数表达式，运行时需要一个**小型求值器**
     （`n`、整数、`==` `!=` `&&` `||` `? :` `%`、比较、括号）。只发 en + zh 时
     `nplurals=1` / `nplurals=2; plural=(n != 1)` 就够，但求值器能让"多语言配置"
     真正可扩展。
     ✅ **已实现并测试**：`src/util/PluralExpression.hpp`（已提交 `ed06d35`，
     **尚未接入构建**，没有文件 include 它）。原生测试
     `wasm-deps/p4/plural_eval_test.cpp`（未入库，`wasm-deps/` 被 gitignore）
     **68 项全过**，覆盖仓库里真实出现的表达式（`zh_CN`/`tr` 用 `0`、
     `da/de/es/hu/ja/nl/sv` 用 `(n != 1)`、`gd` 用苏格兰盖尔语 4 形式规则）、
     俄语/波兰语/捷克语、运算符优先级、`!` vs `!=`、除零、32 位回绕、
     以及 12 个必须被拒绝的畸形输入。永不抛异常（`isValid()` 报告失败，
     除零返回 0）。

2. `scripts/subset-font.py <src.otf> <dst.otf> [--catalog F]... [--gui-dir D]
   [--gb2312-level1]` —— 中文字体子集化。实测：
   | 方案 | 字符 | 字形 | 体积 |
   |---|---|---|---|
   | 只用目录里的字 + ASCII + CJK 标点 | 703 | 1115 | **0.17 MB** |
   | **+ GB2312 一级字（推荐）** | 4538 | 5197 | **0.98 MB** |
   | 原字体 | 30890 | 31036 | 8.3 MB |
   - 两种方案下**目录里的 563 个非 ASCII 字符零缺字**（方案 B 已实测）。
   - 只有 `ł` `š` 不在 Noto Sans SC 里 —— 它们由主字体 DejaVu Sans 覆盖，不用管。
   - `options.name_IDs = ['*']` **保留 name 表的版权/许可记录**，字体仍然正确署名。
   - 建议用方案 B：多 0.8MB 换来"以后目录加新字符串不用重新子集化"。

**P4 要改 `scripts/prepare-assets.sh` 的地方（已读全文，逐条列）**
- `NLS_VALUE="disabled"`（第 40 行）→ **`"enabled"`**（这样 `data/gui/options.xml`
  的 `<if-NLS value="enabled">` 语言选择 UI 才保留；脚本第 186-200 行内置了双向断言）。
- 字体段（第 100-102 行）现在只有 `rsync -a "$DATA_DIR/fonts/sans.ttf"`。要加：
  1. ✅ **子集字体已入库**：`data/fonts/NotoSansSC-Regular.otf`（1,026,320 字节，
     `scripts/subset-font.py --gb2312-level1` 的产物；cmap 4540 个码位，
     覆盖 catalog + `data/gui/**.xml` 的全部 555 个 CJK 字符）。
     `prepare-assets.sh` **只需要 `rsync` 它**，不需要在构建期跑 `subset-font.py`
     （8.3MB 的源字体故意不入库，重新生成时才需要）。
  2. ✅ 复制 `data/fonts/OFL-NotoSansSC.txt`（已入库）。
  3. **新增覆盖检查**（P4 要写）：用 fontTools 确认 `catalog + data/gui/**.xml`
     里出现的每个字符都能被 `sans.ttf`（DejaVu Sans）或子集字体覆盖，
     缺字就让 `prepare-assets.sh` 失败并列出缺字。已实测：两个字体合起来
     **0 缺字**；子集字体只缺 `ł`/`š`（`creditslist.xml` 里的 Latin Extended，
     DejaVu Sans 有）。
- **新增 `locale/` 目录**：`scripts/po2json.py data/locale/zh_CN.po
  web/assets/locale/zh_CN.json`。要加进 `MANAGED_SUBDIRS`（第 92 行，
  否则每次运行会被清掉）和内嵌 Python 清单的 `GROUPS`（第 213 行）。
- 清单的 `MIME` 表（第 214-217 行）要补 `.json` → `application/json`、
  `.otf` → `font/otf`、`.txt` → `text/plain`。
- `assets.idx` 是 `os.walk(out_dir)` 生成的（第 220-257 行），所以 `locale/` 与
  字体许可文本**会自动进清单**，不需要额外处理。
- 脚本头的目录清单注释（第 10-17 行）要补 `assets/locale/*.json` 与
  `assets/fonts/NotoSansSC-Regular.otf`。
- ⚠️ **P3/P4 期间不要跑 `prepare-assets.sh`** —— 它会 `rm -rf web/assets/{fonts,
  gui,images,sounds,music,opening,help}`，正在跑验证的子代理会被打断。

**P4 运行时设计要点（待实现）**- `src/util/gettextutil.hpp` 现在是 web 桩：`_()` 有 `const char*` 和
  `const std::string&` 两个 **`static`** 重载（**每个 TU 一份**）、`N_(MSG)` 是宏、
  `ngettext(singular, plural, n)` 只按 `n==1` 二分。
  → 必须改成"头文件声明 + `.cpp` 里的全局 catalog"，否则每个 TU 各有一份 catalog。
- 🔴 **`_()` 返回 `const char*`，指针必须长期有效**：catalog 用
  `std::map<std::string, std::string>` 时切语言会替换整张表，之前返回的指针会悬空。
  做法：把字符串放进一个**只增不减**的容器（如 `std::deque<std::string>` 或
  `std::vector<std::unique_ptr<std::string>>`），切语言时新增一批、绝不删除旧的
  （切换是低频操作，泄漏一点内存完全可接受）。
- GUI XML 里 `translatable="yes"` 的文本在**解析时**过一次 `_()`
  （`src/gui/Paragraph.cpp:85-105` 的 `commit_changes()`，会保留/还原首尾空格）
  → **运行时切换语言必须重新解析 GUI**。上游在
  `src/lincity-ng/MainMenu.cpp:770-782` 留了 TODO
  （`// TODO: re-parse GUI to update translatable text`），目前只弹一个
  "Restart Required" 对话框。P4 要把它换成真的重建。
- `MainMenu.cpp:289-308`（`#if ENABLE_NLS`）靠扫 `appDataDir/locale` 目录列语言，
  再硬编码加 `autodetect` 与 `en`；`MainMenu::changeLanguage()`（`:615-638`）调
  `setLang()`。`HelpWindow.cpp:130` 用 `getLang()` 选帮助文档语言。
  → preload 已删，`/assets` 不存在，这个目录扫描必须换成
  `assets::list("locale/")`（`AssetManager` 已提供 `list(prefix)`）。
- `main.cpp` 里 `setLang()` / `getLang()` 目前是空桩（`getLang()` 返回 `"C"`）。
- `data/gui/options.xml:144-169` 的语言选择 UI 包在 `<if-NLS value="enabled">` 里，
  `scripts/prepare-assets.sh` 默认 `NLS=disabled` 会把它剥掉（脚本内置断言）。
- 🔴 `nplurals=1` 对中文是**必需**的，不只是方便：`GameView.cpp:1485` 有个
  `ngettext(name, name_plural, count)`，两个参数都是**运行期值**，xgettext 抽不出
  `name_plural`；只有 `nplurals=1` 才能保证返回已译的单数名。
- 中文帮助文档：`data/help/` 只有 `en/`，`getHelpFile()` 已有完整 en 回退链
  → 本轮回退英文（`task.md` 的非目标）。
- 建议回归检查：切到 zh 后用 `TTF_FontHasGlyph(font, cp)` 遍历目录里所有字符，
  断言无 tofu。

**P4 运行时的已验证细节（原型在 `wasm-deps/p4/`，原生 69 项全过 + Python 交叉校验）**

原型文件：`wasm-deps/p4/catalog_proto.cpp`（最小 JSON 读取器 + 只增不减的字符串池 +
复数查找 + 69 项断言）、`wasm-deps/p4/check_dump.py`（把 C++ dump 出来的全部条目与
Python `json.load()` 逐条比对）、`wasm-deps/p4/zh_CN.json`（`po2json.py` 的产物）。
复现：
```bash
clang++ -std=c++17 -O1 -Wall -Wextra -Wpedantic -I src/util \
  -o wasm-deps/p4/catalog_proto wasm-deps/p4/catalog_proto.cpp
wasm-deps/p4/catalog_proto wasm-deps/p4/zh_CN.json wasm-deps/p4/dump.txt
python3 wasm-deps/p4/check_dump.py wasm-deps/p4/zh_CN.json wasm-deps/p4/dump.txt
```
实测结论：
- **catalog 格式保持 JSON**（不换自定义格式）：最小读取器能逐字节还原
  **416 条 message + 1 条 plural + header**，与 Python 完全一致；
  `\n \t \" \\ \uXXXX`（含代理对）都正确解码；**11 种畸形输入全部被拒且保留旧 catalog**；
  未知键与嵌套值走 `skipValue()` 跳过（`po2json.py` 加字段不会让语言加载失败）。
- 🔴 **字符串池必须用 `std::deque<std::string>`，不能用 `std::vector<std::string>`** ——
  `vector` 扩容会搬移元素，而短字符串（libc++ SSO ≤ 22 字节）的字符就存在对象内部，
  搬移后 `c_str()` 立刻变野指针。`deque` 保证已入队元素不移动。池是**全局**的，
  所以切语言时可以放心销毁旧 catalog 对象。
- 查找用 `std::unordered_map<std::string_view, const char*>`（键指向池里的字符串，
  用 `const char*` 查不会分配内存）：**200 000 次查找 9.45ms ≈ 47ns/次**，
  `_()` 可以放心用在渲染路径上。
- 复数索引必须 **clamp 到 `forms.size()-1`**（`nplurals` 与 `forms.size()` 可能不一致）；
  `plural` 表达式编译失败时退回 `n != 1`。
- `data/locale/*.po` **全仓库 0 处 `msgctxt`** → catalog 不需要处理上下文，msgid 唯一。
- `zh_CN.json` 里有 6 条 msgstr 与 msgid 相同（`$`、`<dir>`、`<file>`、
  `<width>x<height>` 等占位符），翻译时保持原样。

**P4 的构建/接线细节（已核实）**
- `src/util/CMakeLists.txt` 里 `gettextutil` 现在是
  `add_library(gettextutil INTERFACE gettextutil.hpp)` → P4 改成
  `STATIC gettextutil.cpp gettextutil.hpp PluralExpression.hpp`。
  **四个 target（`lincity-ng` / `lincity_lib` / `lincity_lib_modules` / `lincity_gui`）
  已经都 link 了 `gettextutil`**，所以不需要改它们的 `CMakeLists.txt`
  （静态库的 PRIVATE 依赖会以 `$<LINK_ONLY:>` 传给最终可执行文件）。
- `gettextutil` **不要**依赖 `assets`：让它只暴露
  `i18n::loadCatalog(const char* data, size_t size)` / `i18n::clearCatalog()` /
  `i18n::language()`，由 `main.cpp` 的 `bootstrap()` 用 `assets::get()` 把字节喂进去。
- **加载顺序**：`Config::init()` → 决定语言（`config.language` 为 `autodetect` 时用
  `navigator.language`，`zh-CN` → `zh_CN`，去 codeset）→ 在
  `assets::whenAll({"assets.idx", fontPath})` 的回调里：
  ```cpp
  const std::string localePath = "locale/" + lang + ".json";
  auto startMenu = []() { assets::loadTree("gui/mainmenu.xml", []{ ...theMenu... }); };
  if(lang != "en" && assets::exists(localePath)) {
    assets::request(localePath);
    assets::whenAll({localePath}, [localePath, startMenu]() {
      if(const std::vector<uint8_t>* bytes = assets::get(localePath))
        i18n::loadCatalog(reinterpret_cast<const char*>(bytes->data()), bytes->size());
      assets::release(localePath);   // 已拷进字符串池，可以释放
      startMenu();
    });
  }
  else { startMenu(); }
  ```
  **然后才** `assets::loadTree("gui/mainmenu.xml", ...)`。顺序错了菜单就是英文的。
  （`assets::whenAll` 的语义：所有 key 都 settled（成功或失败）后在下一个 `tick()`
  里回调；`assets::list("locale/")` 返回清单里 `locale/` 开头的路径，排序。）
- **中文字体回退**：`FontManager` 用 `SDL_IOFromConstMem` + `TTF_OpenFontIO` 从内存开
  字体，`fonts` 缓存以 `FontInfo{name,fontsize,hdpi,vdpi,fontstyle}` 为键，
  文本用 `TTF_RenderText_Blended` **每次现画**（`src/gui/Paragraph.cpp:295`，
  没有缓存 `TTF_Text` 对象）→ 回退字体在渲染时生效。
  `TTF_AddFallbackFont(font, fallback)`（SDL3_ttf 3.0+）**不接管 fallback 的所有权**，
  且要求 fallback 与主字体**同字号同样式**。所以 P4 要：
  1. 用第二个 family（如 `sans-cjk`）`setFontData` 注册 `fonts/NotoSansSC-Regular.otf`；
  2. `getFont()` 里开主字体后，若 `sans-cjk` 已注册，就再开一个**同 size/DPI/style** 的
     fallback 并 `TTF_AddFallbackFont`；fallback 的 `TTF_Font*` 要自己存起来并在
     `~FontManager()` 里关；
  3. 中文字体**按需**拉（只在选了 CJK 语言时），所以要有「字体晚到」的路径：
     新增 `FontManager::addFallback(name)` 遍历已缓存的 `fonts` 逐个补挂。
- **无 tofu 的客观断言**：新增一个导出的 C++ 函数（如
  `font_missing_glyphs(const char* utf8)`），逐码点用 `TTF_FontHasGlyph` 查主字体与
  各个 fallback，返回缺字数；`verify-web.js` 用它断言 catalog 的全部字符缺字数为 0。
  （`TTF_FontHasGlyph` 只查单个字体对象，不含 fallback，所以必须主 + fallback 都查。）
- **语言切换要重建菜单 GUI**：`Paragraph::commit_changes()` 在解析时过 `_()`
  （`src/gui/Paragraph.cpp:84-105`）。`MainMenu` 持有
  `std::unique_ptr<Desktop> menu` + 裸指针 `menuSwitch/mainMenu/newGameMenu/
  loadGameMenu/saveGameMenu/creditsMenu/optionsMenu` + 三个 `RadioButtonGroup` +
  以 `CheckButton*` 为键的 `loadFiles` → 重建时全部要重置，然后重跑
  `loadGui()` + `init()`。
  ⚠️ `leaveGame()` **不销毁 `game`**（`gameFrame()` 里只把 `gameInitialized` 置 false），
  所以要让**游戏内**界面也换语言，切换时还要 `game.reset()`；当前局已经由
  `Game::backToMainMenu()` 存成 `9_currentGameNG.scn.gz`，不会丢。
  上游 `MainMenu.cpp:799-810` 的「Restart Required」对话框与
  `// TODO: re-parse GUI to update translatable text` 要换成真的重建。
- 🔴 `updateOptionsMenu()` 的语言列表（`#if ENABLE_NLS`）现在扫
  `std::filesystem::directory_iterator(appDataDir / "locale")` 并要求
  `<lang>/LC_MESSAGES/lincity-ng.mo` —— **web 构建里 `/assets` 根本不存在，会抛异常**。
  必须换成 `assets::list("locale/")`（清单里是 `locale/<lang>.json`）。
- `extern std::string autoLanguage;`（`MainMenu.cpp:79`）**只有声明没有定义**，
  全仓库无定义也无使用（所以现在能链接）。P4 要么定义要么删掉。
- `HelpWindow::getHelpFile()`（`:130`）用 `getLang()`：`getLang()` 返回 `"C"` 时走
  `help/en/`；返回 `zh_CN` 时依次试 `help/zh_CN/` → 去 codeset → 去 region →
  `help/en/`（都走 `assets::exists()`）。仓库里 `data/help/` 只有
  `ca cs de el en es fr gd gl nl pt_BR ru sv tr`，**没有 zh** → 自动回退英文，不用改。
- 主菜单行号（`data/gui/mainmenu.xml`，8 行 3 列，行高 2.5 / 1×7）：
  **1 标题、2 Continue、3 New Game、4 Load、5 Save、6 Options、7 Credits、8 Quit**。

### 四·补五：P5（打磨验收）清单 —— 已核实/待做

**✅ 已确认不需要做的**
- **音频「点击开始」手势门控** —— SDL3 的 emscripten 音频后端已处理（`state.md` H-106）。

**✅ 已完成**
- **缓存策略**（`34c47e7`，`state.md` H-109）：`fetch(url, {cache:'no-store'})` →
  **`{cache:'no-cache'}`**。请求仍到达服务器（Network 面板照样可见、仍是按需 fetch），
  但发 `ETag`/`Last-Modified` 的服务器可以回 304。**不能用 `'default'`**（命中缓存的
  资源不产生网络请求 → 按需 fetch 看不见、请求数断言全错）。改后 176/176 不变。
- **README**（`1e1bd03`）：从上游桌面版说明改成 web port 的「做了什么 / 怎么构建 /
  怎么托管 / 怎么验证 / 已知限制」。
- **可复现的依赖构建**（`1e1bd03`）：`scripts/build-wasm-deps.sh` 入库（原来只在
  gitignore 的 `wasm-deps/` 里，全新 clone 无法构建）。
- **「任意静态服务器可托管」做成常驻断言**（`d856972`）：`verify-web.js` 的 run 8 用
  `python3 -m http.server` 托管 `web/`（11 项断言）。
- **中文被裁掉下半部分**（`cc54695`，`state.md` H-145/146）：SDL3_ttf 用「字形自己那个
  字体的 ascent」定位基线，而 `Paragraph` 用主字体的行高合成行 → 中文字体（ascent
  1.16em）比主字体（0.928em）低 5px 并被裁。新增 `scripts/match-font-metrics.py`
  对齐两个字体的 `hhea`/`OS/2` 垂直度量（`prepare-assets.sh` 对 `web/assets` 里的副本
  执行）；`Paragraph::resize()` 另外会按渲染结果撑高行高。run 6 新增断言：目录里
  **835 条字符串全部不超出行高**（`_font_span_overflow`）。
- **右键进不了游戏**（`cc54695`，`state.md` H-148）：SDL3 的 emscripten 后端不处理
  `contextmenu` → 浏览器菜单抢走鼠标、松开事件永远不到。`index.html` 在 canvas 上
  `preventDefault()`；新增 **run 9** 用真实右键验证（按下 + 松开都到游戏、菜单被拦掉、
  游戏里右键切出地块信息）。184/184 PASS。

**⬜ 待做（按优先级）**
1. （原第 1 项已完成，见上）
2. **HiDPI / 响应式 / 全屏**：
   - canvas 现在固定 1024×768（`scripts/web/index.html` 的 `width/height` 属性）。
   - 🔴 **硬约束**（`state.md` A-4/A-5）：canvas 元素**不能**有 border/padding/margin，
     **CSS 尺寸不能写死**，描边放 wrapper div；不用 `SDL_WINDOW_FILL_DOCUMENT`。
   - `MainMenu::optionsBackButtonClicked()` 里 `changedResolution` 分支在
     `__EMSCRIPTEN__` 下已经只存配置不改窗口（注释说明「canvas 由页面决定大小」）。
   - `getSafeDisplayScale()` / `getVirtualWindowSize()` 已经在用，改动面主要在
     `index.html` 的 CSS + `initVideo()`。
   - 全屏：浏览器只允许在用户手势里 `requestFullscreen()`；SDL 的
     `SDL_SetWindowFullscreen` 在 emscripten 下走的是 `SDL_WINDOW_FILL_DOCUMENT` 语义，
     与 A-5 冲突 → 建议用页面自己的全屏按钮（工具条里加一个）而不是走 SDL。
3. **性能**：目前只在无头 Chrome 的 SwiftShader 软件 WebGL 上测过
   （`state.md` E-79：60.4 fps 是软件渲染的数字），**真实 GPU 未测**。
   已知开销点：`userdata::scan()` 每帧一次目录遍历（`state.md` F-89）、
   `World::load()` 同步解析 22MB XML（`state.md` C-43）。
4. **内存**：343 张瓦片纹理 + 已解码音频常驻；`assets::release()` 的时机已按
   「解码/上传后立刻释放编码字节」处理。可在 P5 用 `performance.memory` /
   `performance.measureUserAgentSpecificMemory()`（后者需要 cross-origin isolation，
   而我们**故意不发 COOP/COEP** → 用不了）粗测。
5. ✅ **静态服务器与缓存头**：`scripts/serve.js` **故意不发 COOP/COEP**
   （第 9-10、70 行注释），已验证游戏不依赖它们（不用 pthreads / SharedArrayBuffer），
   并用 `python3 -m http.server` 实测（run 8）。README 已写清楚：**任意静态服务器
   即可**；`.wasm` 建议 `application/wasm`，发成别的也能起来（emscripten 会退回
   `ArrayBuffer` 实例化，`state.md` G-142）。
6. ✅ **README**：已改成 web-only 的构建/托管/验证/已知限制（`1e1bd03`）。
7. **跨浏览器**：Chrome 已实测（无头）。**Safari / Firefox 未测，且本机做不了**
   （只有 Chrome；Firefox 未安装、无 geckodriver；Safari 没有可用的自动化，
   `state.md` G-144）。已知的兼容性风险点：
   - `DecompressionStream`（导入校验用，Safari 16.4+ / Firefox 113+；缺失时自动跳过并提示）。
   - WebGL2（Safari 15+）。
   - 资源桥只用了 `fetch` / `Response.ok` / `arrayBuffer()` / `Uint8Array` /
     `Module._malloc` / `HEAPU8.set` / `stringToNewUTF8`（ES2015 级），风险低。
8. **可选清理**：229 条 `#. MT:` 机器译文 + 11 个可疑旧译文（见「四·补四」）
   做一次人工校对；导入时同名覆盖没有提示（`state.md` F-117）。

## 五、风险与应对
| 风险 | 应对 |
|---|---|
| SDL3_image / SDL3_mixer 无 emscripten port | P0 验证；不通则改浏览器 `createImageBitmap` 解码 + WebAudio 播放 |
| libxml2 wasm 构建/体积 | 只开必要特性；极端情况自写极简 pull parser（~800 行）替代 |
| 异步化引发"资源未到就解析"崩溃 | 占位纹理 + 显式 ready 回调；解析路径统一预取 |
| 382 张瓦片纹理上传卡顿 | 每帧上传预算 + 进度条；必要时纹理图集（可选） |
| 浏览器音频自动播放限制 | ✅ 已由 SDL3 的 emscripten 音频后端处理（`state.md` H-106）：`suspended` 期间 `setInterval` 喂静音 + 检查 `navigator.userActivation.hasBeenActive`，交互后自动 `resume()`；老浏览器走 emscripten 的 `autoResumeAudioContext`。**不需要额外门控** |
| emsdk 升级可能需从源码编译 LLVM（很慢） | 先探测是否有 darwin-arm64 预编译包；无则停下报告 |
| 无 git、无测试 | 开工前 `git init` + 基线提交，便于回滚 |

## 六、默认取值（用户未明确回答的问题，按推荐执行）

1. 原生构建：不保留（用户已确认）。
2. 中文字体：打包 OFL 字体（Noto Sans SC / 思源黑体），按实际用字子集化。
3. 中文帮助文档：本轮回退英文。
4. 导入/导出存档：实现。
