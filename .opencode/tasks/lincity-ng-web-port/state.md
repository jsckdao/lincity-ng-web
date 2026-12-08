# 状态：LinCity-NG → 浏览器

> 本文件由主负责人维护。历史阶段细节已压缩，**硬性约束与坑**集中在第三节，
> 后续每个子任务都必须遵守。

## 一、当前阶段

**P2 按需 fetch 资源层 —— ✅ 已全部完成**（`--preload-file` 彻底移除）。
下一步是 **P3 IndexedDB 存档与配置**。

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
| **P3 IndexedDB 存档与配置** | ⬜ 待派发 | — |
| P4 多语言（en + zh） | ⬜ 构件已备好（见 §2） | — |
| P5 打磨验收 | ⬜ | — |

### P2 收尾状态（需求 1 完成）
`web/` 里只有 `index.html` + `lincity-ng.js` + `lincity-ng.wasm` + `assets/`，
**没有 `lincity-ng.data`**；`lincity-ng.js` 里 `loadPackage` / `datafile_` 零命中。
所有运行期资源（字体、GUI XML、帮助文档、GUI 图片、343 张瓦片、音效清单 + WAV、
音乐清单 + OGG、剧本）都在游戏运行过程中通过 `fetch` 按需加载。
`--preload-file` 从 45.7MB 一路降到 0：45.7 → 23.6（去 tiles）→ 9.0（去 sounds）
→ 0.7MB（去 music）→ **0（去 opening）**。

## 二、已完成（摘要）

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
- **修掉 5 个上游缺陷**（详见 §3 C 组 28-33）。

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
34. `SDL_Surface *IMG_Load_IO(SDL_IOStream *src, bool closeio)`
35. `TTF_Font *TTF_OpenFontIO(SDL_IOStream *src, bool closeio, float ptsize)`
36. `MIX_Audio *MIX_LoadAudio_IO(MIX_Mixer *mixer, SDL_IOStream *io, bool predecode,
    bool closeio)` / `MIX_LoadAudio(mixer, path, predecode)` /
    `MIX_LoadAudioNoCopy(mixer, data, len, free_when_done)`
37. `SDL_IOStream *SDL_IOFromConstMem(const void *mem, size_t size)`
38. `bool TTF_AddFallbackFont(TTF_Font *font, TTF_Font *fallback)` ✅ 中文回退可行
39. `TTF_FontHasGlyph(font, cp)` 会跟随 fallback 链 —— "中文有没有字形"最省事的程序化
    判据（P4 做成回归检查）。
40. `SDL_FillSurface` 在 SDL 3.4.22 **不存在** → 用 `SDL_FillSurfaceRect(surface,
    nullptr, 0)`。
41. SDL_image 3.x 已移除 `IMG_Init`/`IMG_Quit`/`IMG_GetError`（用 `SDL_GetError()`）；
    字体是 `TTF_CloseFont`；必须先 `TTF_Init()` / `MIX_Init()`。
42. **`MIX_LoadAudioWithProperties()` 在 `ondemand=false`（默认）时，无论 `predecode`
    真假都会 `SDL_LoadFile_IO()` 把整个压缩文件拷进 `audio->precache`，然后
    `closeio` 为真就 `SDL_CloseIO(origio)`**（`wasm-deps/src/SDL3_mixer/src/
    SDL_mixer.c:1023-1183`）。→ `closeio=true` 对流式安全；**`MIX_LoadAudio_IO` 返回后
    即可 `assets::release(key)`**，无生命周期耦合。
43. 🔴 **`MIX_Audio` 是引用计数的**（`RefAudio`/`UnrefAudio`）：`MIX_SetTrackAudio()`
    会 ref 新对象、unref 旧对象 → **同一个 `MIX_Audio` 可以安全地被多个
    ResourceGroup 共享，但必须只 `MIX_DestroyAudio` 一次**。P2-b2-1 用 `decoded`
    （key → audio）map 保证这一点。
44. 🔴 **libxml2 TextReader 会为 `</group>` 产生 `EndElement` 节点**；`get_depth()`
    根元素为 0（`<resources>`=0、`<group>`=1、组内 `<resourceID>`/`<sound>`=2）；
    **注释节点被跳过**（所以 `sounds.xml` 里注释掉的 `WindowClose/WindowOpen.wav`
    不会被请求）。依赖深度做作用域判定时必须同时处理 EndElement。
45. 🔴 **同一文件被多处引用时必须"按 key 只解码一次 + 共享"**（B-20 的推广）：
    `sounds.xml` 里 `Seagulls.wav` / `ElectricityNoise.wav` / `TruckEngine.wav` 各被
    两个组引用。需要一张 `key → 所有 slot` 的反查表 + 一张 `key → MIX_Audio` 的
    已解码表，否则会重复下载/解码，且第一次 `release` 后第二次拿不到字节。
46. `images.xml` 用第三个属性名 `file`（382 条 / 376 唯一 / 34 悬空），6 个文件被引用
    两次；`loadTree` 扫描器只处理 `src`/`background`，瓦片走专用管线。
47. `sounds.xml`：141 条 `<sound>` / 138 唯一 / **零悬空**；`<group>` 里**没有**
    `<resourceID>` 的进全局作用域；`WindowClose.wav`/`WindowOpen.wav` 在注释里。
    全局作用域 8 个文件：`Click` `Build1-2` `Raze1-3` `RocketTakeoff1`
    `RocketExplosion1`。
48. `Sound::getIdName()` 用 `find_first_of(".0123456789")` 截断：`Click.wav`→`Click`、
    `Build1.wav`→`Build`、`RocketTakeoff1.wav`→`RocketTakeoff`。
49. 🔴 **`MIX_PlayTrack(MIX_Track*, SDL_PropertiesID options)` 的第二个参数是属性 ID，
    不是循环次数**（SDL2 的 `Mix_PlayMusic(m, 0)` 语义已变）。`0` = 无属性 = **只播
    一遍**，播完触发 stopped callback → 上游的自动换曲逻辑因此保留。
50. 🔴 **`MIX_SetTrackAudio()` 内部 `SDL_assert((audio->precache != NULL) ||
    (audio->decoder == &MIX_Decoder_SINEWAVE))`**
    （`wasm-deps/src/SDL3_mixer/src/SDL_mixer.c:1699`）→ 只有 `ondemand=false`（默认）
    路径才满足。**不要用 ondemand 加载路径**。这同时再次确认 `MIX_LoadAudio_IO` 返回后
    `assets::release(key)` 是安全的。
51. 🔴 **被作废（stale）的音乐请求不能无条件 `assets::release(key)`** —— 同一个 key
    可能正被更新的一代等待，无条件 release 会让新回调拿不到字节。必须先判断当前代
    是否还要这个文件（实现里用 `musicKey != key`）。
52. 🔴 **SDL3 的 `SDL_AudioStream` 用的 mutex 是递归的**
    （`wasm-deps/src/SDL3/src/thread/pthread/SDL_sysmutex.c:38` →
    `PTHREAD_MUTEX_RECURSIVE`）→ SDL_mixer 在 `TrackGetCallback`（持
    `track->output_stream` 锁）里调 `TrackStopped` → 用户的 stopped callback →
    `MIX_SetTrackAudio`（再锁同一把锁）**不会死锁**。
53. 🔴 **SDL3 的 emscripten 音频后端用 `ScriptProcessorNode`**
    （`wasm-deps/src/SDL3/src/audio/emscripten/SDL_emscriptenaudio.c:260`），
    `onaudioprocess` 在**主线程**执行 → mixer 的 stopped callback 也在主线程 →
    在里面调 `assets::request()`（EM_JS → `fetch()`）是安全的。但**不要**在那个回调里
    做重活或阻塞 I/O。
54. 🔴 **`.data` 不是 gzip**：`--preload-file` 产出的 `.data` 是各 payload 文件的
    **裸顺序拼接**（manifest 在 `lincity-ng.js` 里，不在 `.data` 里）。
    ⚠️ 子代理曾误判为"`.data` 是 gzip 压缩的" —— 那是因为第一个 payload
    `Beach.scn.gz` 本身就是 gzip，开头魔数 `1f8b0800` 有迷惑性；`gzip.decompress()`
    会把 6 个 gzip member 全部解开得到 22MB 的 XML，更容易误判。
    **正确的验证方法**：把源文件按顺序拼接后与 `.data` **逐字节比较**。
55. `data/gui/*.xml` 与 `data/gui/dialogs/*.xml` 需经 `xsltproc`（`identity.xsl` /
    `dialogs.xsl` + `--stringparam NLS enabled|disabled`）处理 `<if-NLS>` 块（目前只有
    `options.xml` 用了）。`scripts/prepare-assets.sh` 默认 `NLS=disabled`。
56. `data/fonts/sans.ttf` 覆盖全部运行期字体需求（`Style.cpp` 唯一字体族 `sans`），但
    **CJK 字形为 0** → P4 必须加 OFL 中文字体。
57. `web/assets/` 即运行期 `appDataDir`（`/assets`）根，内部相对路径与 `data/` 一致。

### E. 仓库 / 构建 / 验证
58. 构建：`source ~/.emsdk/emsdk_env.sh && bash scripts/build-web.sh`（~30s）。
59. 验证：`node scripts/verify-web.js --out <dir>`（puppeteer-core 在
    `wasm-deps/spike/node_modules`）。产出 `verify-report.txt`、
    `network-requests.txt`、`shot-*.png`。
60. 提交身份：`git -c user.name="LinCity-NG Web Port" -c user.email="webport@localhost"
    commit`；**由主负责人统一提交，子代理不 commit**。
61. `web/`、`wasm-deps/`、`build-web/`（`build/web`）、`.codegraph/` 已 gitignore；
    `web/` 是构建产物，HTML 源文件在 `scripts/web/index.html`。
62. emsdk 被改造过（保留 3.1.51）：`~/.emsdk/upstream` 是 symlink，快照在
    `~/.emsdk/upstream-3.1.51/` 与 `~/.emsdk/upstream-7.0.1/`；`emsdk.py` 打了本地补丁
    （`~/.emsdk/multirelease-support.patch`）；`~/.emsdk/emsdk-use.sh <版本>` 可切换。
    **以后 `emsdk install` 其它版本前必须先 `rm ~/.emsdk/upstream && mkdir
    ~/.emsdk/upstream`。**
63. `emsdk_env.sh` 不会把 emsdk 自带 node 加进 PATH（`node` 仍是系统 v23.6.0）。
64. 验证脚本里过期的预期会误报 FAIL —— 改了资源加载方式就要同步改
    `scripts/verify-web.js`。
65. 孤儿文件（不再参与构建，仍在树里）：`lib/`、
    `mk/cmake/modules/{FindLibXml++-5.0,TranslateTarget}.cmake`、`data/`、`doc/`。
66. 无头 Chrome 只有 SwiftShader 软件 WebGL；真实 GPU 性能未测。无头环境无音频设备，
    "是否真听到"无法客观验证（环境限制）。

## 四、下一步

### P2-b2（详见 `plan.md` 第四节"四·补"）
1. ✅ **P2-b2-1 音效按需** —— 已完成并提交 `e626bf2`。
2. ✅ **P2-b2-2 音乐按需** —— 已完成并提交 `e155634`。
3. **P2-b2-3 剧本按需 + 移除 preload**：`opening/*.scn.gz` fetch → 写 **MEMFS `/tmp`
   临时文件**（不要写 `userDataDir`，P3 那里是 IDBFS）→ 复用现有 `World::load()`
   （它用 `gzopen`，改造面最小）；`newGameStartButtonClicked()` 变异步 +
   `assets::notifyUiBusy()` + 失败回退到菜单；彻底删
   `LINCITYNG_WEB_PRELOAD_ASSETS`/`LINCITYNG_WEB_PRELOAD_DIRS`/`--preload-file` 与
   `build-web.sh` 的三个开关，`web/lincity-ng.data` 消失；更新
   `scripts/verify-web.js`。
   ⚠️ 现在 `web/lincity-ng.data`（716,045 字节）与 6 个 `opening/*.scn.gz` 的顺序
   拼接**逐字节相同** —— 删掉 preload 后必须确认 `web/` 里不再有 `.data`，
   且 `lincity-ng.js` 里不再有 `loadPackage` / `addRunDependency("datafile_...")`。

### 之后
4. **P3 存档与配置**（需求 2）：IDBFS 挂载（**必须在 `Config::init()` 之前**，因为
   `Config::save()` 用 `xmlNewTextWriterFilename` 直接写文件）、`syncfs` 时机（异步，
   唯一完成信号是 callback）、导出/导入 `.scn.gz`、`visibilitychange`/`beforeunload`
   自动存档。
5. **P4 多语言**（需求 3）：`po → JSON`、内存 catalog 替换 i18n 桩、`ngettext` 复数、
   `navigator.language` 自动检测、运行时切换重建 GUI、`prepare-assets.sh` 的 NLS 改
   `enabled` + `ENABLE_NLS=1`、OFL 中文字体子集化、`zh_CN.po` 用 `msgmerge` 更新补译、
   帮助文档回退英文。
6. **P5 打磨验收**：性能、HiDPI/响应式/全屏、音频「点击开始」手势门控（默认
   `AudioContext=suspended`）、内存、静态服务器与缓存头、README、
   Chrome/Safari/Firefox。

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
  （见 §3 D-54）。
