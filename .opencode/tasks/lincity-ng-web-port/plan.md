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
| **P5 打磨验收** | 性能（纹理上传预算、帧率）、HiDPI/缩放/全屏、音频自动播放策略（用户手势）、内存、构建脚本 + 静态服务器、README | 完整一局可玩；Chrome/Safari/Firefox 通过 |

产物：`web/index.html`、`web/lincity.js`、`web/lincity.wasm`、`web/assets/**`。

## 五、风险与应对

| 风险 | 应对 |
|---|---|
| SDL3_image / SDL3_mixer 无 emscripten port | P0 验证；不通则改浏览器 `createImageBitmap` 解码 + WebAudio 播放 |
| libxml2 wasm 构建/体积 | 只开必要特性；极端情况自写极简 pull parser（~800 行）替代 |
| 异步化引发"资源未到就解析"崩溃 | 占位纹理 + 显式 ready 回调；解析路径统一预取 |
| 382 张瓦片纹理上传卡顿 | 每帧上传预算 + 进度条；必要时纹理图集（可选） |
| 浏览器音频自动播放限制 | 首屏"点击开始"手势门控 |
| emsdk 升级可能需从源码编译 LLVM（很慢） | 先探测是否有 darwin-arm64 预编译包；无则停下报告 |
| 无 git、无测试 | 开工前 `git init` + 基线提交，便于回滚 |

## 六、默认取值（用户未明确回答的问题，按推荐执行）

1. 原生构建：不保留（用户已确认）。
2. 中文字体：打包 OFL 字体（Noto Sans SC / 思源黑体），按实际用字子集化。
3. 中文帮助文档：本轮回退英文。
4. 导入/导出存档：实现。
