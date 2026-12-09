# 任务状态：`add-cjk-languages`

## 当前进度

| 步骤 | 状态 |
|---|---|
| 现状调研（哪些语言有上游 .po） | ✅ 完成 |
| 源字体可行性（韩文/繁体覆盖） | ✅ 完成 |
| 子集化流程验证 + 体积优化 | ✅ 完成 |
| ko / zh_TW 机器翻译（WP-1，子任务） | 🔄 运行中 |
| C++ 字体钩子 + 语言判定（WP-2a，子任务） | 🔄 运行中 |
| 组件 JS API（WP-2b，子任务） | 🔄 运行中 |
| 隐藏选项（WP-3，子任务） | 🔄 运行中 |
| 重新子集化并入库 `data/fonts/NotoSansSC-Regular.otf` | ⏸ 等 WP-1 的 .po |
| `verify-web.js` 重写 + 新增 ko/zh_TW 断言 | ⏸ 等实现落地 |
| README / 任务档案 | ⏸ |

## 关键结论（实测，别再重新踩）

1. **上游语言**：`data/locale/` 有 18 个 `.po`（ca cs da de el es fr gd gl hu **ja** nl pl pt_BR ru sv tr zh_CN）。
   `ja` 已有（446 条 msgstr，比 zh_CN 的 418 还多）→ **不用翻译**。缺的只有 **ko** 和 **zh_TW**。
2. **官方区域子集没有韩文**：`Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`（8.3 MB / 30890 码位）
   有繁体 + 平假名 + 片假名，**谚文全缺**（U+D55C / U+C74C / U+1100 都没有）。
   仓库现役子集（1.1 MB / 4665 码位）同样缺韩文，繁体也缺很多（臺 U+81FA、灣 U+7063、國 U+570B）。
3. **换源字体**：`Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf`
   （16.4 MB / 44810 码位 / 65535 字形 / family = "Noto Sans CJK SC"）**全都有**。
   本机 `~/Library/Fonts/NotoSansSC.ttf`（13.4 MB）也有，但那是**另一个 build**，不用。
4. **体积反而能变小**：`subset-font.py` 原来用 `options.layout_features = ['*']`，
   GSUB 闭包把每个字的全部变体都拉进子集：
   - `['*']`：4663 码位 → **8768 字形 / 1.78 MB**
   - `[]`：4663 码位 → **4664 字形 / 0.85 MB**（比现在入库的 1.1 MB 还小）
   已改成默认 `[]`，保留 `--all-layout-features` 开关。理由写在脚本注释里：游戏不做竖排、
   不设语言标签（`locl` 用不上），而且这个字体只是 CJK 的回退字体。
5. `prepare-assets.sh` **每次构建都会**对 `web/assets/fonts/` 里的副本跑
   `match-font-metrics.py`（幂等），所以入库的 `data/fonts/NotoSansSC-Regular.otf`
   只需要是子集，度量对齐是构建期的事。
6. `prepare-assets.sh` 的字形覆盖检查里 `needs_cjk(lang)` 写死 `zh*` / `ja*` → 要加 `ko`
   （已交给 WP-3 顺手改）。`main.cpp` 的 `needsCjkFont()` 同样要加 `ko`（交给 WP-2a）。
7. `catalogName()` 要把 `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant` 映射到 `zh_TW`
   （`normalizeLanguage` 只把 `-` 变 `_` 并去掉 codeset/modifier）。`ko-KR` → `ko`
   由 `resolveCatalog()` 的区域回退负责。

## 待办 / 风险

- 重新子集化时 `--catalog` 要加 `ko.json` 和 `zh_TW.json`（`po2json.py` 的输出）。
- 子集里要不要给韩文/繁体留「安全网」（KS X 1001 2350 / Big5 一级 5401）？**不加**：
  `prepare-assets.sh` 的覆盖检查会在缺字时失败并提示重新子集化，够用了，
  加了会让字体涨到 3 MB 以上。
- 繁体和日文共用 SC 默认字形（直/骨/角 等字形按简体习惯），这是既有决定（现在 ja 就是这样），
  文档里写清楚。
- 机器翻译质量：WP-1 用 `mmx text chat`，缓存目录
  `.opencode/tasks/add-cjk-languages/mm-cache/`。

## 进度更新（第三轮集成时）

- WP-1（翻译 ko/zh_TW）：**仍在运行**（`scripts/translate-catalog.py` 已写好，`.po` 未落地）。
- WP-2a（C++ 宿主字体 + 语言导出 + 度量对齐）：✅ 完成并复核。
  - `FontManager` 新增 `isUsableFont()` / `matchVerticalMetrics()` / `closeFonts()`；
    sfnt 解析带边界检查、`ttcf` 取第一个 face、`scaleMetric()` 用 banker's rounding
    （与 Python 的 `round()` 一致）。`setFontData()` 在存字节**之前**做度量对齐，
    字节被替换时 `closeFonts()`（SDL_ttf 不能解挂回退字体）。
  - `main.cpp` 新增 `js_host_font_length` / `js_host_font_copy` 两个 EM_JS 钩子、
    导出 `font_set_cjk()` / `language_set()`；`loadLanguage()` 宿主字体优先
    （有宿主字体就**不 fetch** `kCjkFontPath`）；`needsCjkFont()` 加 `ko`；
    `catalogName()` 把 `zh_TW`/`zh_HK`/`zh_MO`/`zh_Hant` 映射到 `zh_TW`。
- WP-2b（组件 JS）：✅ 完成。`setFont` / `setLanguage` / `getModule` /
  `fontLocked` / `languageLocked` / 三个新事件。锁只在运行期生效（启动值仍生效）。
- WP-3（隐藏三行）：✅ 完成并复核。`prepare-assets.sh` 新增 web 专用 options.xml
  改写（删 row 5/7/8，重编号，rows 9→6）+ 7 项校验；`MainMenu.cpp` 14 处护栏 +
  `requestGuiRebuild()` / `requestFontRelayout()`。
- 主负责人：`index.html` 极简化、`web/README.md`、`embed-demo.html`、
  `subset-font.py` 默认丢弃 layout 特性、`rebuildGuiNow()` 改成回到原来的菜单
  （外部切语言不该把用户扔进选项菜单）、`verify-web.js` 全面改造（run 5 走组件 API、
  run 6/7/10 走 `setLanguage()`、Ok 按钮坐标实测 860,716、新增 run 12）。
- 冒烟测试（浏览器）已确认：宿主字体路径不 fetch 内置字体、缺字 0、
  坏字体与锁都按预期报错、`setLanguage('de')` 真的取到德语并重建 GUI、
  选项菜单只剩音乐/音轨/音效/地图大小/Ok。

## 收尾（2026-12-09 下午）

- **WP-1 完成**：`scripts/translate-catalog.py`（约 900 行）、`data/locale/ko.po`、
  `data/locale/zh_TW.po`（各 417 条，0 回退）、`CMakeLists.txt` 的 `LINGUAS` 加
  `ko zh_TW`。
  - ⚠️ 它纠正了我的一个错误前提：**`ja.po` 有 445 条但只有 159 条是当前源码还在用的**
    （其余是 2007 年的死字符串），所以模板应该用 `zh_CN.po`（417 条活条目）。
- **日语补齐**（用户拍板「补」）：给 `translate-catalog.py` 加了 `--fill` 模式：
  只翻译模板里**没有可用译文**的活条目（空 msgstr 或 fuzzy），其余块**逐字节写回**
  （人工译文、死字符串、过时条目、文件头都不动），新增条目带 `#. MT:` 标记，
  fuzzy 标记被去掉；复数条目补 `msgstr[1]`（日语头部是 `nplurals=2`，否则第二形式
  会回退英文）。
  结果：ja 从 159/417 → **417/417**，原有 417 条译文 0 丢失、0 改动，新增 258 条。
  `msgfmt` 的致命错误数与原文件相同（原有的，不是我们引入的）。
- **字体**：源字体换成 Pan-CJK SC（`Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf`，
  16.4 MB / 44810 码位），因为官方 SC 区域子集**没有谚文**。
  `subset-font.py` 默认不再保留 OpenType layout 特性（GSUB 闭包会把所有变体拉进来）。
  最终子集：**5206 码位 / 5205 字形 / 0.94 MB**（原来 1.1 MB），四种语言目录缺字 0，
  含 353 个谚文音节。
- 验证新增 run 13（韩语/繁体：浏览器报 `zh-TW` / `ko-KR` → 取到对应目录、fetch CJK 字体、
  无豆腐块、无裁切；`setLanguage('zh_TW')` 运行期切换）+ 日语覆盖率的静态断言。
