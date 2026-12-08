# 状态：LinCity-NG → 浏览器

## 当前阶段
**P2 按需 fetch 资源层（进行中）** — P2-a 已完成并提交（`c0ee7bd`），P2-b1 瓦片流式加载进行中。

## 已完成（补充 7）
- **P2-a 资源层核心**：✅ 已提交 `c0ee7bd`。**30/30 项浏览器实测 PASS**。
  - 启动阶段 Network 实测（173 请求，**0 错误 0 404**）：只有 `assets.idx`、`fonts/sans.ttf`、`gui/mainmenu.xml` + Import 树（`newgame/loadgame/savegame/credits/creditslist/options.xml`）+ 141 张 GUI 图片。**没有** tiles/sounds/music/opening 的任何 fetch。
  - 帮助窗口 + 点链接翻页、运行时对话框（StatButton → `gui/dialogs/gamestats.xml`）、进游戏（瓦片/声音仍 preload）全部正常；游戏内 **60.0 fps**。
  - **慢网（600ms/响应）**：启动 9.8s 期间主循环跑了 **516 帧**（未阻塞），覆盖层显示进度条 `Loading the game data... 3 / 30`。
  - **fetch 失败注入**：404 → error 回调 → 页面无 pageerror，主循环继续 180 帧。
  - 构建：clean build 30s，0 error/0 warning；`web/lincity-ng.wasm` 4.64MB + `.js` 247KB + `.data` 45.7MB（**只剩 tiles/sounds/music/opening**）。
  - `AssetManager`（`src/util/AssetManager.{hpp,cpp}`，新静态库 `assets`）：`init/setFsRoot/request/isReady/get/exists/release/pendingCount/stats/tick/whenAll/whenSettled/loadTree(×2)/notifyUiReady/toKey/list`。
  - EM_JS 桥：JS 侧队列（并发 6）**状态必须放 `globalThis`**、模块作用域 `HEAPU8`、`stringToNewUTF8` marshal path、导出 `_asset_on_ready`/`_asset_on_error`。
  - `assets.idx`（`path<TAB>bytes`，760 行，由 `prepare-assets.sh` 新增生成）→ `assets::exists()`；`assets.json` 保留给 JS/调试。
  - `loadTree` 文本级扫描 `src=` / `background=`（`.png/.jpg/.gif` 当图片、`.xml` 递归、带祖先集合防导入环）；`loadTree(root, extraAssets, done)` 重载用于非 XML 属性来源的引用。
  - 内存加载：`FontManager` 进程级持有字体字节 + **每次 `getFont` 新建 IO 流**（`SDL_IOFromConstMem` 是一次性的）；`loadGUIFile`/`ImportFactory`/`Document::parse` 用 shim 的内存构造函数；`TextureManager::load` 用 `IMG_Load_IO`。
  - 占位兜底：`TextureManager::load` **永不返回 nullptr** —— 未就绪时登记请求 + 返回 1×1 全透明纹理，资源到达后**原地替换**（`TextureSDL::setTexture`，保留 scale mode），`Image`/`DocumentImage`/`Panel` 通过 `addContentListener` 重新布局 + 标脏（构造注册 / 析构注销）。**实测 0 次触发**（`loadTree` 已保证就绪）。
  - 异步调用点：`main()` BOOT 态（idx+字体 → mainmenu 树 → 才 `new MainMenu` + `loadGui()`）；`MainMenu` 新增 `State::LOADING`，三个开局入口统一走 `startGame()` → `loadTree("gui/app.xml")` → `enterGame()`；`HelpWindow` 两级 `loadTree`（helpwindow.xml → 主题文档），`getHelpFile()` 改用 `assets::exists()`（**顺手修了上游 `exists(filename)` 少写 `filepath` 的 bug**）；`Dialog` 用 `shared_ptr<bool> alive` 守卫异步回调，`DialogBuilder` 状态搬进 `shared_ptr<BuildState>`（builder 是临时对象而 `build()` 已变异步）。

### P2-a 带回的关键坑（P2-b/P3/P4 必须遵守）
1. 🔴 **`whenAll` 必须用共享计数器**（`shared_ptr<WaitGroup>`）：每个 path 各注册一份回调会让第一个资源到达就触发（实测主菜单被创建了两次）。
2. 🔴 **EM_JS 的 JS 状态必须放全局**（EM_JS body 是函数，函数内 `var` 不持久）。
3. 🔴 **字体字节生命周期必须长于 `TTF_Font`**；`SDL_IOFromConstMem` 的流是一次性的，**每次 `getFont` 都要新建 IO 流**。
4. 🔴 **回调必须回到主循环**：`assets::tick()` 在 `app_frame()` 开头调；`tick()` 内有 try/catch，一个回调抛异常不会带走整个游戏。
5. 🔴 **`images.xml` 用的是第三个属性名 `file`**（382 条引用 / 376 唯一 / **34 条悬空**），P2-a 的扫描器故意不处理 → **P2-b 必须补规则或给瓦片专用接口**，且**发请求前用 `assets::exists()` 过滤掉那 34 条**（避免必 404）。
6. `ImportFactory` / `Document::parse` 原来把 `appDataDir` 拼在 `src` 前面，现在必须用**相对 asset key**，否则 fetch 404。
7. `SDL_FillSurface` 在 SDL 3.4.22 **不存在** → 用 `SDL_FillSurfaceRect(surface, nullptr, 0)`。
8. `TextureManager::load()` 保留了 `TEMPORARY (P2-a)` 的文件系统兜底（瓦片还在 preload 里）→ P2-b 删 preload 后一并删。
9. **资源目前永不释放**（`release()` 无人调用）→ P2-b 要做释放策略（图片字节在纹理创建后即可释放；字体必须常驻）。
10. `DialogBuilder` 被重构（新增私有 `BuildState`）是本轮唯一非局部改动；`scripts/verify-web.js` 已重写（含 Network 记录/帮助/对话框/慢网/失败注入/帧计数）。

## 进行中
- **P2-b1 瓦片流式加载**：`images.xml` 纳入资源体系 + `file` 属性规则；发请求前用 `assets::exists()` 过滤 34 个悬空引用（目标**零 404**）；`preReadImages()` 拆成"建表 / 填图"两步，解码与纹理上传**每帧限量**（主线程，`SDL_CreateTextureFromSurface` 非线程安全）；`State::LOADING` 门控到 `textures_ready`（不出现半张地图）+ 覆盖层显示瓦片进度；preload 去掉 `images/tiles`；删 `TextureManager` 文件兜底；图片字节在纹理创建后 `release`。

## 下一步
1. **P2-b2**：音效按需（`loadWaves()` 不再一次性加载 139 个 WAV；⚠️ `Transport::playSound()` 里 `rand()%num_sounds` 在 `num_sounds==0` 时是 UB，必须防）、音乐按需（`music/default/default.xml` + OGG 走 `MIX_LoadAudio_IO`）、剧本按需（fetch → 写 MEMFS 临时文件 → 复用现有 `World::load`）、**彻底移除 `--preload-file`**（删 `LINCITYNG_WEB_PRELOAD_DIRS`，`web/lincity-ng.data` 消失）。
2. **P3 存档与配置**（需求 2）：IDBFS 挂载（**必须在 `Config::init()` 之前**）、`syncfs` 时机、导出/导入 `.scn.gz`、`visibilitychange`/`beforeunload` 自动存档。
3. **P4 多语言**（需求 3）：`po → JSON`、内存 catalog 替换 i18n 桩、`ngettext` 复数、`navigator.language` 自动检测、运行时切换重建 GUI、`prepare-assets.sh` 的 NLS 改 `enabled` + `ENABLE_NLS=1`、**OFL 中文字体子集化**（`TTF_AddFallbackFont` 已验证）、`zh_CN.po` 用 `msgmerge` 更新补译、帮助文档回退英文。
4. **P5 打磨验收**：性能（纹理上传预算已部分落地）、HiDPI/响应式/全屏、音频「点击开始」手势门控（默认 `AudioContext=suspended`）、内存、静态服务器与缓存头、README、Chrome/Safari/Firefox。

## 改动记录
- `a9ad4ab`：git 基线（仅 `.gitignore` 变更）。
- `2eb511c`：**P1-a** —— emscripten 构建骨架 + `xmlpp` 兼容层 + i18n/cfgpath 桩 + `scripts/prepare-assets.sh`。
- `d534bb7`：**P1-b** —— 帧驱动主循环 + 拆线程 + WebGL 窗口。**游戏首次在浏览器里可玩**。
- `c0ee7bd`：**P2-a** —— `AssetManager` + fetch 桥 + 字体/界面 XML/图片改内存加载 + 异步调用点 + 占位纹理兜底 + 加载覆盖层。**需求 1 的界面部分完成**。

## 已完成（补充 6）
- **P1-b 运行时骨架**：✅ 已提交 `d534bb7`。**游戏已能在浏览器里完整跑起来**（无头 Chrome 实测：主菜单、模拟点击切换子菜单、进入新游戏后瓦片/小地图/Mps/声音全部正常，**60.3 fps**，0 pageerror）。截图已人工确认（`wasm-deps/p1b/shot-menu.png`、`shot-game.png`）。
  - 主循环：`main()` → `emscripten_set_main_loop(app_frame, 0, 1)`（**simulate_infinite_loop=1**，`main()` 永不返回）；`MainMenu::frame()` 是唯一顶层分发点（`MENU` / `GAME` / `QUIT`），`Game::init()`/`Game::frame()` 分离；`SDL_WaitEventTimeout` → 每帧 `SDL_PollEvent`，原调度节奏（菜单 10FPS gui、游戏 30FPS gui、`simDelay` execute、`ANIMATE_DELAY` animate、pause 逻辑）完整保留。
  - 线程：`grep SDL_CreateThread|SDL_WaitThread|std::thread|pthread` → **零命中**。`GameView::preReadImages()` 与 `Sound::loadWaves()` 暂时改为同步调用（P2 会异步化）。
  - 顺手修上游空指针 bug：`images.xml` 的 34 个悬空引用恰好都没有 x/y 属性，原代码 `graphicsInfo->image->w/2` 会解引用空指针；现在缺图用默认锚点 (64,32)、不计入 `remaining_images`、只打日志。
  - 窗口：GLES2 属性 + `SDL_WINDOW_OPENGL` 在 `SDL_CreateWindow` **之前**设置；`SDL_CreateRenderer(window, "opengles2")`；**`SDL_SetRenderVSync(1)`**；新增 `getSafeDisplayScale()` 防 0（emscripten 下 scale 为 0 会让鼠标坐标变 inf/nan）；不请求 fullscreen（选项变 no-op）；`changeResolution()` 防越界。
  - 工具：`scripts/serve.js`（静态服务器，无 COOP/COEP）、`scripts/verify-web.js`（puppeteer，含模拟点击 + 截图）、`scripts/web/index.html`（外壳模板，构建时 cp 到 `web/`）、`scripts/build-web.sh --preload/--no-preload`。

### P1-b 带回的关键坑（P2/P3 必须遵守）
1. 🔴 **`main()` 返回 = `exit()` = 命名空间级静态对象全析构**（`ResourceGroup::resMap` 会被清空 → 游戏还在跑就 "unknown resourceID"）。必须 `simulate_infinite_loop=1`，长生命周期对象用故意泄漏的堆指针（`Sound`、`MainMenu` 已是）。
2. 🔴 **canvas 的 CSS 尺寸不能写死**：SDL 改 canvas 的 `width/height` 属性后 CSS 尺寸不变 → 画面被缩放。做法是**只给初始属性尺寸、不固定 CSS 尺寸**，让 SDL 完全掌控。
3. **canvas 本身不能有 border/padding/margin**（描边放 wrapper div）；`scripts/web/index.html` 已注释说明。
4. **`web/` 是 gitignore 的产物目录** → HTML 源文件放 `scripts/web/index.html`，构建时 cp。
5. `app_frame()` 已有 try/catch（异常 → 打日志 + 停主循环，而不是整个 wasm abort 黑屏）。P2 要把"资源还没到"做成**状态**而不是异常。
6. **`texture_manager->load()` 绝不能返回 nullptr**（`GameView::parse()` 里 `blankGraphicsInfo.texture->getWidth()` 直接解引用）。
7. `Game::init()` / `Game` 构造目前仍有同步 IO（`loadGui()` → `GameView::parse()` → `preReadImages()` 读 344 张 PNG，卡 1~3 秒）；`Sound` 构造同步加载 139 个 WAV。P2 要异步化。
8. P1-b 实测：`Config::save()` 写出 `/userdata/lincityconfig.xml`、`Game::backToMainMenu()` 写出 `/userdata/9_currentGameNG.scn.gz` **都成功，但落在 MEMFS 里刷新即丢** → P3 挂 IDBFS 即可。
9. console 里仅剩的无害噪声：favicon 404、`ScriptProcessorNode is deprecated`（SDL3_mixer emscripten 后端内部）、SwiftShader `GPU stall due to ReadPixels`（仅无头截图时）。

## 进行中
- **P2-a 资源层核心**：`AssetManager`（`request/isReady/get/exists/release/pendingCount/whenAll/loadTree`）+ EM_JS fetch 桥（并发 6、照抄 spike）+ `assets.idx` 行式清单（新增到 `prepare-assets.sh`）+ 字体改 `TTF_OpenFontIO` + 三个 XML 入口（`loadGUIFile`/`ImportFactory`/`Document::parse`）与 `TextureManager::load` 改内存加载 + `loadTree` 递归预取（扫描 `src=` / `background=`，`.xml` 递归）+ 四个调用点改异步（bootstrap 菜单 / 进游戏 app.xml / 帮助窗口 / 对话框）+ 占位纹理与原地替换兜底 + HTML 加载覆盖层。
  - **临时兜底**：瓦片/音效/音乐/剧本继续 preload（改成只 preload 这四类），P2-b 移除。
  - 验收：Network 面板只出现 `assets.idx` + 字体 + mainmenu 树；菜单/点击/帮助/对话框/进游戏全部可用；慢网下主循环不阻塞；fetch 失败不崩。

## 下一步
1. **P2-b**：瓦片流式加载（`preReadImages` 改异步增量 + 进度 + 每帧纹理上传预算，**用 `assets::exists()` 跳过 34 个悬空引用**）、音效按需（`loadWaves` 不再一次性加载 139 个 WAV；注意 `Transport::playSound()` 里 `rand()%num_sounds` 在 `num_sounds==0` 时会 UB，必须防）、音乐按需、剧本按需（fetch → 写 MEMFS 临时文件 → 复用现有 `World::load`）、**彻底移除 `--preload-file`**。
2. **P3 存档与配置**（需求 2）：IDBFS 挂载（**必须在 `Config::init()` 之前**）、`syncfs` 时机、导出/导入 `.scn.gz`、`visibilitychange`/`beforeunload` 自动存档。
3. **P4 多语言**（需求 3）：`po → JSON`、内存 catalog 替换 i18n 桩、`ngettext` 复数、`navigator.language` 自动检测、运行时切换重建 GUI、`prepare-assets.sh` 的 NLS 改 `enabled` + `ENABLE_NLS=1`、**OFL 中文字体子集化**（`TTF_AddFallbackFont` 已验证）、`zh_CN.po` 用 `msgmerge` 更新补译、帮助文档回退英文。
4. **P5 打磨验收**：性能（纹理上传预算）、HiDPI/响应式/全屏、音频「点击开始」手势门控（默认 `AudioContext=suspended`）、内存、静态服务器与缓存头、README、Chrome/Safari/Firefox。

## 改动记录
- `a9ad4ab`：git 基线（仅 `.gitignore` 变更）。
- `2eb511c`：**P1-a** —— emscripten 构建骨架 + `xmlpp` 兼容层 + i18n/cfgpath 桩 + `scripts/prepare-assets.sh`。
- `d534bb7`：**P1-b** —— 帧驱动主循环 + 拆线程 + WebGL 窗口 + 验证/服务脚本。**游戏首次在浏览器里可玩**。

## 已完成（补充 5）
- **P1-a1 构建骨架**：✅ 已提交 `2eb511c`
  - `bash scripts/build-web.sh`（需先 `source ~/.emsdk/emsdk_env.sh`）→ **0 warning / 0 error，约 28 秒**，产物 `web/lincity-ng.js`(199KB) + `web/lincity-ng.wasm`(**4.38 MiB**)。
  - 新增：`cmake/emscripten-toolchain.cmake`、`src/compat/libxml++/{ustring.h,parsers/textreader.h}`、`scripts/build-web.sh`。
  - 改动：根 `CMakeLists.txt` 与 6 个子 `CMakeLists`（删 libxml++/gettext/xslt/data/doc/lib 子目录与 xgettext 步骤；libxml2 改 CONFIG 模式；fmt 改 header-only）、`src/util/gettextutil.hpp`（i18n 桩）、`src/lincity-ng/main.cpp`（去 gettext/setlocale）、`src/lincity-ng/Config.cpp`（去 cfgpath，固定 `/assets` `/userdata` `/userdata/lincityconfig.xml`）。
  - **xmlpp 兼容层**：`src/compat` 假 include 目录 → **61 个源文件的 `#include <libxml++/...>` 一行未改**。11 个方法全部 1:1 转发到 libxml2 `xmlTextReader*`；带内存 buffer 构造函数（P2 用）。已用独立 wasm 测试逐条验证语义（含 `read_inner_xml()` 后 `next()` 走到兄弟、`get_attribute` 缺失返回空串、构造失败抛 `std::runtime_error`、`TextReader(xmlTextReaderPtr)` 接管所有权使析构触发 `gzclose`）。
  - **zlib 选方案 B**：链 `libzlibstatic.a`（1.3.1，与 SDL3_image vendored 同一份）→ 二进制里只有一份 zlib（`strings` 验证含 `1.3.1` 不含 `1.4`），0 重复/缺失符号。

### P1-a1 带回的硬性约束（P1-b/P2/P3/P5 必须遵守）
1. 🔴 **emscripten 默认关闭 C++ 异常捕获** → 项目 ~40 处 `throw` 会直接 abort。已加 `-fexceptions`（compile+link），代价 +351KB wasm。P5 可评估 `-fwasm-exceptions`（原生 wasm EH），但 libc++/SDL3/libxml2 都是 JS-based ABI 编的，混用需谨慎。
2. 🔴 **`Config::save()` 用 `xmlNewTextWriterFilename` 直接写文件** → 必须**在 `Config::init()` 之前**挂好 IDBFS，否则配置与存档静默写进 MEMFS、刷新即丢。当前 `main()` 是先 `Config::init()` 再 SDL 初始化，**P3 要调整顺序**。
3. emscripten 7.x 挂载写法：`FS.mount(FS.filesystems.IDBFS, {mount:'/userdata'}, '/userdata')`。
4. 新增 CMake 变量 `LINCITYNG_WEB_ENVIRONMENT`（默认 `web`；设 `web,node` 可产出 node 冒烟二进制，但游戏本体在 node 跑不了 —— SDL3 emscripten video backend 要 `window.matchMedia`）。
5. 自建 SDL3 全家桶只导出 Release 配置 → 构建强制 `CMAKE_BUILD_TYPE=Release`。
6. `/assets` 目前不存在 → `Config::init()` 只打 warning（已改非致命）；P1-b 用 `--preload-file` 挂载。
7. **切勿**加 `-sUSE_SDL3=1`（会引入 sysroot 的 port）。
8. 孤儿文件（不再参与构建，仍在树里）：`lib/`、`mk/cmake/modules/{FindLibXml++-5.0,TranslateTarget}.cmake`、`data/`、`doc/`。

## 进行中
- **P1-b 运行时骨架**：`main()` → `emscripten_set_main_loop`；`MainMenu::run()`/`Game::run()` 拆成 `init()`+`frame()`；`SDL_WaitEventTimeout` → `SDL_PollEvent`（保留原调度节奏）；拆掉 `GameView`/`Sound` 两个 SDL 线程（改同步调用）；`Video.cpp` 按 P0-d 的 B 组约束建窗口（GLES2 属性 + `SDL_WINDOW_OPENGL` + `SDL_SetRenderVSync(1)` + scale 防 0 + 不请求 fullscreen + `changeResolution` 防越界）；临时 `--preload-file web/assets@/assets`；写 `web/index.html`（canvas 无 border/padding，固定 1024×768）。
  - 验收：无头 Chrome 里主菜单可见、模拟点击 "New Game" 能切换子菜单、无致命错误；「应该」项：点 Start 进游戏看到地图。

## 下一步
1. **P2 按需 fetch 资源层**（需求 1 的核心）：`AssetManager` + EM_JS 桥（照抄 P0-d 的 A 组 5 条）、所有 loader 内存化（`IMG_Load_IO`/`TTF_OpenFontIO`/`MIX_LoadAudio_IO`/`xmlReaderForMemory`）、占位纹理 + 进度条、`assets.json` 清单驱动、移除 `--preload-file`、瓦片流式加载（**必须容忍 images.xml 里 34 个悬空引用的 404**）、声音按需加载（现在是一次性加载 139 个 WAV）、`assets/locale/` 为空时语言列表兜底。
2. **P3 存档与配置**（需求 2）：IDBFS 挂载（**必须在 `Config::init()` 之前**）、`syncfs` 时机、导出/导入 `.scn.gz`、`visibilitychange`/`beforeunload` 自动存档。
3. **P4 多语言**（需求 3）：`po → JSON`、内存 catalog 替换 i18n 桩、`ngettext` 复数、`navigator.language` 自动检测、运行时切换重建 GUI、`prepare-assets.sh` 的 NLS 改 `enabled` + `ENABLE_NLS=1`、**OFL 中文字体子集化**（`TTF_AddFallbackFont` 已验证）、`zh_CN.po` 用 `msgmerge` 更新补译、帮助文档回退英文。
4. **P5 打磨验收**：性能（纹理上传预算）、HiDPI/响应式/全屏、音频「点击开始」手势门控（默认 `AudioContext=suspended`）、内存、静态服务器与缓存头、README、Chrome/Safari/Firefox。

## 改动记录
- `a9ad4ab`：git 基线（仅 `.gitignore` 变更）。
- `2eb511c`：**P1-a 里程碑** —— emscripten 构建骨架 + `xmlpp` 兼容层 + i18n/cfgpath 桩 + `scripts/prepare-assets.sh`（`web/` 与 `build-web/` 已 gitignore）。

## P0-d 浏览器 spike 结论：**GO**（8 项全 PASS）
- 三轮实测（默认 / 服务器 +600ms 延迟 / autoplay 覆盖）每轮 9 PASS 0 FAIL。
- 截图已人工确认：`wasm-deps/spike/shot-1-canvas.png` —— 中文「LinCity-NG 浏览器移植：中文渲染测试 ABC 123」无豆腐块；内存解码的 PNG 已绘制；IDBFS 状态行可见。
- 体积/耗时：`spike.wasm` 3.61 MiB；首屏 3.0s（含 8.3MB CJK 字体下载），刷新后 1.4s。
- **主循环不阻塞已证明**：服务器 +600ms 延迟下，资源未到齐时主循环持续推进 ~40 帧（≈60fps RAF）。
- **IDBFS 跨刷新持久化已证明**：`page.reload()` 后读回上次写的文件内容。
- **无需 COOP/COEP 已证明**：`crossOriginIsolated=false`、`SharedArrayBuffer=absent`，服务器未发任何特殊头。
- 音频：内存解码 + mixer/track 建立 + `MIX_Generate` 产出非静音 PCM 均 PASS；**默认自动播放策略下 `AudioContext=suspended` 不出声**（Chrome 策略，非方案问题）→ P5 必须做「点击开始」手势门控。无头环境无音频设备，"是否真听到"无法客观验证（环境限制）。
- 环境限制：无头 Chrome 只有 SwiftShader 软件 WebGL；真实 GPU 性能未测。

### P0-d 带回的硬性约束（P1/P2/P3/P4 必须遵守）
**A. EM_JS 资源桥（P2 直接照抄）**
1. EM_JS 的 JS body 是纯 JavaScript，**不能写 C 转型**（`(int)x` 会让整个模块不执行）。
2. 导出的 wasm 函数遇到 `const char*` 参数**不会**自动转 JS 字符串为指针（`ToInt32("abc")` → 0 → C++ 收到 NULL）。必须自己 marshal：`var p = Module.stringToNewUTF8(path); Module._on_asset(p, ptr, len);`（C++ 侧 `free(p)`）。
3. 堆视图用**模块作用域的 `HEAPU8`**，不要用 `Module.HEAPU8`（`ALLOW_MEMORY_GROWTH` 下后者是旧快照）。
4. 需要 `-sEXPORTED_FUNCTIONS=_malloc,_free,_on_asset,...` 与 `-sEXPORTED_RUNTIME_METHODS=HEAPU8,UTF8ToString,stringToNewUTF8`。
5. **`IDBFS` 会被 tree-shaking 干掉**，只写 `-lidbfs.js` 不够 → 必须 `-sEXPORTED_RUNTIME_METHODS=FS,IDBFS`。
6. C++ 回调必须能承受"在渲染中途被 JS promise 打断插入"。

**B. SDL3 emscripten 后端（P1 建窗口必须一次做对）**
7. **必须 `-sMAX_WEBGL_VERSION=2`**（emscripten 默认 1，而 SDL3 后端硬编码 majorVersion=2）。
8. 窗口必须带 `SDL_WINDOW_OPENGL` 创建，且**在 `SDL_CreateWindow` 之前**设：
   `SDL_GL_SetAttribute(SDL_GL_CONTEXT_PROFILE_MASK, SDL_GL_CONTEXT_PROFILE_ES)` + `MAJOR_VERSION=2` + `MINOR_VERSION=0`。
   否则 `GLES2_CreateRenderer` 走 `SDL_ReconfigureWindow` → emscripten 后端没有该函数 → 退化成 `SDL_RecreateWindow`（销毁重建 canvas，副作用极大）。
9. **必须开 vsync**：`SDL_SetRenderVSync(renderer, 1)`（SDL3 默认 vsync=off → `emscripten_set_main_loop_timing(EM_TIMING_SETTIMEOUT, 0)` 忙循环、CPU 打满）。开了之后由 RAF 驱动，实测 ~60fps。
10. **canvas 元素本身不能有 border/padding/margin**（SDL3 用 `getBoundingClientRect()` 判断外部是否接管尺寸；加了 border 会把 canvas 缩成几像素）。要描边就套 wrapper div。canvas 必须在 module script 之前存在于 DOM；选择器默认 `#canvas`（`SDL_HINT_EMSCRIPTEN_CANVAS_SELECTOR`）。
11. 不要用 `SDL_WINDOW_FILL_DOCUMENT`（会把页面其它元素全 `display:none`）。

**C. IDBFS / syncfs 时机（P3）**
12. 顺序必须是 `FS.mkdir('/userdata')` → `FS.mount(IDBFS, {}, '/userdata')` → `FS.syncfs(true, cb)`。
13. `syncfs` 是异步的，**唯一完成信号是 callback**；主循环继续跑，callback 里只置 flag，状态机在主循环里推进。
14. 每次启动都要先 `syncfs(true)` populate，否则看不到上次会话的存档。
15. 写完要 `syncfs(false)` 才落盘（emscripten 用 `setTimeout` 批量合并写）；建议"一批写完再 sync"。

**D. 主循环与事件泵**
16. `emscripten_set_main_loop(cb, 0, 0)`（fps=0 → RAF）。
17. **每帧必须 `SDL_PollEvent`**；且第一次 `SDL_PollEvent` 会触发 `Emscripten_PumpEvents` 把 pending 的 swap interval 应用上去（所以 vsync 设置在第一次 PollEvent 后才生效）。
18. 退出用 `emscripten_exit_with_live_runtime()`（`emscripten_exit()` 在 7.0.1 已不存在）。

**E. API 差异（以实测为准）**
19. 项目当前 TTF/IMG/MIX 用法**已兼容**新版（用的是 `TTF_RenderText_Blended`、`TTF_CloseFont`、`TTF_GetFontHeight/Ascent`、`TTF_GetStringSize`、`IMG_Load`、`MIX_PlayTrack(track, 0)`）；**没有**用已移除的 `TTF_RenderUTF8_Blended` / `IMG_Init` / `IMG_Quit` / `IMG_GetError`。
20. libxml2 2.15 类型名是 `xmlTextReaderPtr`；`xmlReaderForMemory` 需要 `#include <libxml/xmlreader.h>`。
21. `TTF_FontHasGlyph(font, cp)` 会跟随 fallback 链，是"中文有没有字形"最省事的程序化判据（建议 P4 做成回归检查）。

### 其它 P0 事实
- `data/gui/*.xml` 与 `data/gui/dialogs/*.xml` 在原生构建里要经 `xsltproc` 变换（`identity.xsl` / `dialogs.xsl` + `--stringparam NLS enabled|disabled`），作用是处理 `<if-NLS>` 包裹块（**目前只有 `options.xml` 用了**，包的是语言选择 UI）。本机有 `/usr/bin/xsltproc`。
- `data/help/en/*.xml` 无 `if-NLS`、无 `translatable`，可原样复制。
- 项目里 libxml++ 只 include 两个头：`libxml++/parsers/textreader.h`（55 处）、`libxml++/ustring.h`（31 处）→ 用**假 include 目录**做兼容层可实现零 include 改动。
- 项目用到的 libxml++ API 面：`read`/`next`/`get_name`/`get_node_type`/`get_value`/`move_to_element`/`move_to_next_attribute`/`is_empty_element`/`get_depth`/`get_attribute`/`read_inner_xml`（`read_inner_xml` 被调 154 次）+ `NodeType::{Element,EndElement,Text}`。
- `libzlibstatic.a` 确认含 `gzopen/gzread/gzwrite/gzclose/inflate/deflate`；emscripten sysroot 有 `zlib.h`/`zconf.h`。
- `src/lincity-ng/Sound.cpp::loadWaves()` 读 `data/sounds/sounds.xml` 并**一次性加载全部 139 个 WAV**；音乐清单是 `data/music/default/default.xml`。

## 进行中
- **P1-a1**：web 构建骨架（emscripten toolchain、去掉 libxml++/gettext/xslt/data/doc/lib 子目录、fmt header-only、zlib）+ `xmlpp::TextReader` 兼容层（假 include 目录）+ i18n 桩 + 去 cfgpath → **编译链接通过**（不要求能跑）。

## 已完成（补充 4）
- **P1-a2 资源准备**：✅ `scripts/prepare-assets.sh`
  - 用法：`scripts/prepare-assets.sh [enabled|disabled]`（默认 `disabled`，P4 改成 `enabled`）、`--no-manifest`、`--help`。顶部 `NLS_VALUE="disabled"` 一处可改。
  - 产物 `web/assets/`：**761 文件 / 48MB**。目录：`fonts/`(1) `gui/`(22, 含 `dialogs/`5) `help/en/`(81) `images/`(507, 含 `tiles/`345=344 png+images.xml) `music/default/`(4) `opening/`(6) `sounds/`(139) + `assets.json`(115KB)。
  - `web/assets/` 即运行期 `appDataDir` 根，内部相对路径与 `data/` 完全一致 → P2 直接 `assets/<path>` 映射。
  - 幂等已验证（两次运行 761 文件 sha256 全一致）；脚本只删自己管的 7 个子目录，不会删 `assets/` 根下其它文件；但**会覆写 `assets.json`**（P2 若换格式需改脚本或用 `--no-manifest`）。
  - GUI XML 变换：22 个文件（17 走 `identity.xsl`，5 走 `dialogs.xsl`），106 个 XML 全部通过 `xmllint` 校验；`NLS=disabled` 下 `options.xml` 的语言选择块已剥离（脚本内置断言，残留即 exit 1）。`<?xml-stylesheet?>` PI 保留（与上游安装产物逐字节一致，libxml2 TextReader 会跳过 PI）。
  - `assets.json` 格式：`version`/`nls`/`totalBytes`/`totalFiles`/`groups`/`files[{path,bytes,group,mime}]`，确定性内容无时间戳。

### P1-a2 带回的重要发现（P2 必须处理）
1. 🔴 **上游数据 bug：`images/tiles/images.xml` 有 34 个悬空引用**。382 条 `<image>`（376 唯一）但 `tiles/` 只有 344 个 PNG；缺失的是旧命名 `Railbridge*`(12) / `Roadbridge*`(14) / `Trackbridge*`(8)，已被 `bridge_rail_*`/`bridge_road_*`/`bridge_track_*` 取代。
   → **fetch 层不能因单个 404 就 reject 整个瓦片批次**，必须容忍缺失并走占位纹理（C++ 侧本来就会打 `error: failed to read image` 并容错）。建议在资源表里把这 34 个标为 optional / 不预取。
2. **`assets/locale/` 本轮为空**（P4 才生成）。而 `MainMenu.cpp:282` 靠扫 `appDataDir/locale` 目录列语言 → P2 若先于 P4 上线，语言列表会是空的，需要兜底（硬编码 `en` 或读 `assets.json`）。
3. `dialogs.xsl` 产物带默认命名空间 `xmlns="http://lincity-ng.berlios.de/gui"`（与上游一致）。libxml++ 的 `get_name()` 返回 local name，解析正常；但 P2 若自己做 XML 处理要留意。
4. `data/fonts/sans.ttf` 覆盖全部运行期字体需求（`Style.cpp` 唯一字体族是 `sans`），但 CJK 字形为 0 → P4 必须加 OFL 中文字体（配合已验证的 `TTF_AddFallbackFont`）。
5. `help/en/` 81 个主题的 `<a href>` 链接零悬空；`getHelpFile()` 有完整 en 回退链。
6. 5 个未被引用的 PNG（`button-round-50*`、`button-round-checked-30`，共 7.7KB）已保留，可忽略。
7. 排除项复核无误：`data/images/` 的 73 个 `.svg` + `.xcf`（上游也只装 png/xml）、`opening/` 非 `.scn.gz` 文件、`help_templates/`、`gui.its`/`*.xsl`。

### 仓库卫生（本轮由主负责人处理）
- `.gitignore` 追加 `/web/` 与 `/build-web/` —— `web/` 是构建产物（资源由 `data/` 经脚本生成，48MB 不应入库）。

## 下一步
1. **P1-b**：运行时骨架 —— `main()` 改 `emscripten_set_main_loop`；`MainMenu::run()`/`Game::run()` 拆成帧驱动 `frame()`；`SDL_WaitEventTimeout` → `SDL_PollEvent`；拆掉两个 SDL 线程（`GameView` 预读线程、`Sound` 加载线程）；窗口/Renderer 按 P0-d 的 B 组约束创建；临时用 `--preload-file web/assets@/assets` 兜底 → **浏览器里能看到主菜单并能点击**（截图验证）。

## 改动记录
- `a9ad4ab`：git 基线（仅 `.gitignore` 变更）。
- P1-a1 / P1-a2 进行中（尚未提交）。

## 已完成
- 调研：代码规模、资源清单、15 处文件 I/O 入口、4 个硬阻塞点（详见 `plan.md`）。
- 确认用户决策：web-only（不保留原生构建）；emsdk 在 `~/.emsdk`。
- 建立任务档案：`task.md` / `plan.md` / `state.md`。
- 环境探测：macOS arm64；cmake 3.31.6；node v23.6.0；python 3.9.6；网络可用。
- 发现 emsdk 为 **emscripten 3.1.51**（2024-11），`--show-ports` 无 `sdl3` / `sdl3_ttf`；SDL3 官方文档要求最新稳定版 → **需升级**。emsdk 可装到 7.0.1。

## 已完成（补充）
- **P0-a emsdk 升级**：激活 **emscripten 7.0.1**（clang 24.0.0git，emsdk 自带 node v24.19.0 / python 3.13.3）。sanity check 通过；`embuilder build sdl3 sdl3_ttf zlib libpng freetype` 全部成功。
  - ports 结论：`sdl3` ✅ `sdl3_ttf` ✅ `zlib` ✅ `libpng` ✅ `freetype` ✅ `harfbuzz` ✅ `ogg` ✅ `vorbis` ✅；**`sdl3_image` ❌ `sdl3_mixer` ❌ `libxml2` ❌**（libxml2 既非 port 也非 system lib）→ 三者自建。
  - ⚠️ **emsdk 被改造过**（为保留 3.1.51）：`~/.emsdk/upstream` 改为 symlink，快照在 `~/.emsdk/upstream-3.1.51/` 与 `~/.emsdk/upstream-7.0.1/`；`~/.emsdk/emsdk.py` 打了本地补丁（备份 `~/.emsdk/multirelease-support.patch`）；另提供 `~/.emsdk/emsdk-use.sh <3.1.51|7.0.1>`。`emsdk update` 后需重新 `git apply` 补丁。以后再 `emsdk install` 其它版本前必须先 `rm ~/.emsdk/upstream && mkdir ~/.emsdk/upstream`，否则会顺着软链写坏当前快照。
  - 注意：`emsdk_env.sh` 不会把 emsdk 自带 node 加进 PATH（`node` 仍是系统 v23.6.0）；需要时用 `$EMSDK_NODE`。
- **P0-b git 基线**：分支 `main`，基线 commit `a9ad4ab`（`chore: baseline before WebAssembly port`），2415 个文件，工作区干净。回滚方式：`git reset --hard a9ad4ab`。
  - `.gitignore` 追加了 `/wasm-deps/` 与 `/.codegraph/`。
  - `data/models/`（114MB 美术源文件，156 个文件）已入库，`.git` 约 119MB。
  - `.opencode/` 任务档案也一并入库。

## 已完成（补充 3）
- **P0-c1 SDL3 家族**：✅ 四个库全部构建+安装成功（零失败）
  - SDL3 **3.4.22**（静态，无 pthread；video=`dummy/emscripten/offscreen`，render=`ogl_es2`，audio=`emscripten`）
  - SDL3_ttf **3.2.2**（vendored freetype 2.13.2 + harfbuzz 8.5.0 已**合并进** `libSDL3_ttf.a`，链接无需 `-lfreetype -lharfbuzz`）
  - SDL3_image **3.4.10**（PNG 走 vendored libpng → **链接必须加 `-lpng16 -lzlibstatic`**；JPG 走 stb_image）
  - SDL3_mixer **3.2.6**（WAVE + Ogg Vorbis 内置 stb_vorbis；额外关掉了默认 ON 的 `SDLMIXER_WAVPACK`）
  - 产物：`libSDL3.a` 1.94MB、`libSDL3_ttf.a` 2.53MB、`libSDL3_image.a` 0.16MB、`libSDL3_mixer.a` 0.17MB、`libpng16.a`、`libzlibstatic.a`、`libSDL3_test.a`（**必须保留**，`SDL3Config.cmake` 无条件 include 它的 targets）
  - 头文件布局 `include/SDL3/`、`include/SDL3_ttf/`、`include/SDL3_image/`、`include/SDL3_mixer/` 正好匹配项目的 include 写法。
  - 链接冒烟测试（node）全绿：内存 PNG 解码、内存字体打开、`TTF_AddFallbackFont`、内存 WAV 解码（`MIX_LoadAudio_IO` 与 `MIX_LoadAudioNoCopy`）都通过；`emnm` 确认符号进 wasm。
  - 脚本：`wasm-deps/build-deps.sh`（可复现）、`wasm-deps/smoke/`（含 `cmake-check/` 的 find_package 消费验证）。

### P0-c1 带回的关键坑（P1 必须遵守）
1. 🔴 **emscripten sysroot 里装了 `sdl3` port（SDL 3.4.2）**，`find_package(SDL3)` 默认会**静默命中 port**，即使设 `CMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH` 也仍会被 sysroot 抢走（ttf/image/mixer 则正确命中自建前缀）。port 的 config 也定义 `SDL3::SDL3-static`，混链会导致 ABI 不一致且难察觉。
   **必须同时设三个**：`SDL3_DIR=<abs>/wasm-deps/install/lib/cmake/SDL3` + `CMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH` + `CMAKE_PREFIX_PATH=<abs>/wasm-deps/install`。
2. 链接不需要 `-sUSE_SDL=3`（我们是自建库）。命令行链接可直接用 `-I<prefix>/include -L<prefix>/lib -lSDL3 -lSDL3_ttf -lSDL3_image -lSDL3_mixer -lpng16 -lzlibstatic`。
3. **API 迁移注意**：SDL_image 3.x 已移除 `IMG_Init`/`IMG_Quit`/`IMG_GetError`（错误用 `SDL_GetError()`）；字体是 `TTF_CloseFont`（非 DestroyFont）、`TTF_GetFontHeight/Ascent/Descent`；必须先 `TTF_Init()` / `MIX_Init()`；`MIX_CreateMixer` 需传合法 `SDL_AudioSpec`。
4. **真实 API 签名**：
   - `SDL_Surface *IMG_Load_IO(SDL_IOStream *src, bool closeio)`
   - `TTF_Font *TTF_OpenFontIO(SDL_IOStream *src, bool closeio, float ptsize)`
   - `MIX_Audio *MIX_LoadAudio_IO(MIX_Mixer *mixer, SDL_IOStream *io, bool predecode, bool closeio)`
   - `MIX_Audio *MIX_LoadAudioNoCopy(MIX_Mixer *mixer, const void *data, size_t datalen, bool free_when_done)`
   - `SDL_IOStream *SDL_IOFromConstMem(const void *mem, size_t size)`
   - `bool TTF_AddFallbackFont(TTF_Font *font, TTF_Font *fallback)` ✅ 中文字体回退方案可行
5. node 下 `SDL_Init(SDL_INIT_VIDEO)` 会崩（emscripten video backend 调 `window.matchMedia`）→ 只有浏览器能初始化 VIDEO。
6. emscripten node 运行时默认 MEMFS，读真实文件需 `-sNODERAWFS=1`。

## 进行中
- **P0-d 浏览器 spike**（go/no-go）：验证 8 项 —— SDL3 窗口+Renderer、内存图片解码、中文字体渲染（`TTF_AddFallbackFont`）、内存 XML 解析、内存音频解码、IDBFS 跨刷新持久化、异步资源桥 + 主循环不阻塞（含 fetch 失败处理）、无需 COOP/COEP。用无头 Chrome 实测 + 截图。

## 已完成（补充 2）
- **P0-c2 libxml2 + fmt**：✅
  - libxml2 **v2.15.4** → `wasm-deps/install/lib/libxml2.a`（1.42 MiB）；CMake config 在 `install/lib/cmake/libxml2/`；导出 target **`LibXml2::LibXml2`**；头文件在 `install/include/libxml2/`（编译需 `-I install/include/libxml2`）。构建脚本 `wasm-deps/scripts/build-libxml2.sh`（幂等可复现）。
  - fmt **12.2.0** → `wasm-deps/src/fmt/include`，用法 `-I <该路径> -DFMT_HEADER_ONLY`。
  - 冒烟测试通过：`xmlReaderForMemory` / `xmlReaderForIO` / `xmlTextWriter*` / `xmlOutputBufferCreateIO` / `find_package(LibXml2 2.15 CONFIG)` 全部 OK。
  - 产出：`wasm-deps/README.md`（含全部坑）、`wasm-deps/scripts/`、`wasm-deps/smoke-xml/`、`wasm-deps/logs/`。

### P0-c2 带回的关键坑（P1 必须遵守）
1. **fmt 必须用 12.x**：fmt 11.2.0 的 `fmt/format.h` 漏了 `#include <stdlib.h>`，emscripten libc++ 不传递引入 `malloc/free` → 报 `use of undeclared identifier 'malloc'`。fmt 12.0.0 起修好；项目未使用 fmt 12 移除的 deprecated API。
2. **Emscripten toolchain 屏蔽 prefix 搜索**：`Emscripten.cmake` 设 `CMAKE_FIND_ROOT_PATH_MODE_PACKAGE=ONLY`，只给 `CMAKE_PREFIX_PATH` 时 `find_package` 找不到自建库。解法（已实测）：① 自写 toolchain 文件并设 `CMAKE_FIND_ROOT_PATH_MODE_PACKAGE=BOTH`（**推荐**）；② 显式 `-DLibXml2_DIR=...` 等；③ 改 CONFIG 模式。
3. **项目现有 CMake 写法在 emscripten 下必然失败**，P1 必须改：
   - `find_package(LibXml2 REQUIRED)`（MODULE 模式，走内置 `FindLibXml2.cmake`）→ `find_package(LibXml2 2.15 CONFIG REQUIRED)`；
   - `find_package(LibXml++-5.0 REQUIRED)`（glibmm）→ 删除，由 xmlpp 兼容层替代；
   - `find_package(fmt 9.0.0 REQUIRED)` → 直接用 `wasm-deps/src/fmt/include` + `FMT_HEADER_ONLY`；
   - `find_package(ZLIB)` → 用 emscripten port（`-sUSE_ZLIB=1`）。
4. `LIBXML2_WITH_ZLIB` 是 `cmake_dependent_option`，默认 **ON**，必须显式 OFF（已处理）。
5. API 细节：写 XML 到 IO buffer 用 `xmlNewTextWriter(xmlOutputBuffer*)`（接管 buffer 所有权）；`xmlReaderForIO` / `xmlOutputBufferCreateIO` 传 nullptr 回调必崩。
6. libxml2 config-version 把 32 位检查烘焙进字面量（生成时 `CMAKE_SIZEOF_VOID_P=4`）→ wasm 下正常，原生 64 位主机会报 "not suitable"（不需要原生构建，无影响）。
7. `fmt::format(cond ? _("fullscreen") : "{}x{}", ...)` 这类运行时格式串在 C++17 下不触发 consteval 检查，编译与运行都 OK，无需改。

## 下一步
1. P0-d：最小 spike demo，验证内存加载 API（`IMG_Load_IO` / `TTF_OpenFontIO` / `MIX_LoadAudio_IO` / `xmlReaderForMemory`）+ IDBFS + 中文字体渲染（需下载 OFL 中文字体）。
2. P0 结论（go/no-go）后进入 P1：CMake 工具链、`xmlpp::TextReader` 兼容层、主循环改帧驱动。

## 改动记录
- `a9ad4ab`：git 基线（仅 `.gitignore` 变更）。源码尚未改动。

## 依赖构建参数（P0-c 用，已调研确认）
- 版本 tag：`SDL` release-3.4.22、`SDL_image` release-3.4.10、`SDL_mixer` release-3.2.6、`libxml2` v2.15.4。
- SDL3_image：`-DSDLIMAGE_VENDORED=ON`，只开 `SDLIMAGE_PNG` + `SDLIMAGE_JPG`（JPG 走 `SDLIMAGE_BACKEND_STB`），关 AVIF/WEBP/TIF/SVG/XCF 等及所有 `*_SAVE`，`SDLIMAGE_TESTS/SAMPLES=OFF`，`BUILD_SHARED_LIBS=OFF`。
- SDL3_mixer：只开 `SDLMIXER_WAVE` + `SDLMIXER_VORBIS_STB`（stb_vorbis，免外部依赖），关 FLAC/MP3/MOD/MIDI/OPUS/GME/AIFF/VOC/AU 及 `SDLMIXER_VORBIS_VORBISFILE`，`SDLMIXER_TESTS/EXAMPLES=OFF`，`BUILD_SHARED_LIBS=OFF`。
- libxml2：`-DBUILD_SHARED_LIBS=OFF -DLIBXML2_WITH_PROGRAMS=OFF -DLIBXML2_WITH_TESTS=OFF -DLIBXML2_WITH_ICONV=OFF -DLIBXML2_WITH_MODULES=OFF -DLIBXML2_WITH_THREADS=OFF -DLIBXML2_WITH_HTTP=OFF -DLIBXML2_WITH_HTML=OFF -DLIBXML2_WITH_ZLIB=OFF`（存档 gzip 由 zlib 直接处理）。
- SDL3_ttf：依赖 freetype + harfbuzz（emscripten 有官方 port）。
- `fmt`：用 `FMT_HEADER_ONLY`。
- 备注：`src/gui/CMakeLists.txt` 中 `LINCITYNG_DISABLE_GL_MODE` 默认已是 ON；`lib/cfgpath` 为 header-only，仅 `Config.cpp` 用于算配置/存档目录。

## 备注
- 依赖构建产物放 `wasm-deps/`（已计划加入 `.gitignore`）。
- 最终产物放 `web/`。
