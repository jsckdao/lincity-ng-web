# 任务：帮助文档多语言（help-i18n）—— 状态与硬约束

> 本文件是**编号连续**的约束与坑清单（从 1 开始）。追加新条目时**必须接在末尾**，
> 不要改动已有编号。共享的通用约束见 `.opencode/tasks/lincity-ng-web-port/state.md`（150 条）。

## 当前进度

| 阶段 | 状态 |
|---|---|
| 调研（帮助文档的形态、多语言机制、缺口） | ✅ 完成 |
| 任务档案（task.md / plan.md / state.md） | ✅ 完成 |
| H-1 翻译工具 + 中文帮助文档 | ✅ 完成（81 篇，executor 实现，主负责人复核） |
| H-2 资源管线全部语言通用化 | ✅ 完成（executor 实现，主负责人复核） |
| H-3 验证脚本 run 10 | ✅ 完成（主负责人自己写） |
| H-4 字体重新子集化 + 构建 + 全量验证 + README | ✅ 完成 |

**验收：196/196 PASS**（原 184，新增 12 项断言）。

### H-3 已完成的部分（`scripts/verify-web.js`，主负责人自己写）

- `languageList()` / `languagePath()`：从 `web/assets/locale/*.json` 算出游戏里的
  语言列表（`std::set` 的字节序）和「> / <」按钮该点几下（取更短的方向）。
- run 7 的语言切换：**从「点两下 >」改成按清单算**（见 32 条）。
- run 6 的中文帮助断言：**反转**（见 33 条），并新增两条断言：中文帮助文档的
  所有字符串**无缺字**、**不超出行高**。
- 新增 **run 10**：中文文档的完整性（篇目覆盖、无死链）+ 切到德语后打开帮助窗口
  → 必须 fetch `assets/help/de/`、不得 fetch `assets/help/en/`。
- ⚠️ run 10 的德语部分在 `locale/de.json` 不存在时**跳过**（记成 pass + 说明）。


## 硬约束与坑

1. ℹ️ **帮助文档不在代码里**，是资源文件 `data/help/<语言>/<主题>.xml`（81 篇/语言），
   web 版按需 `fetch`：`HelpWindow::showTopic()` → `assets::loadTree(path, cb)`。
2. ℹ️ **多语言机制早就写好了**：`HelpWindow::getHelpFile()`（`src/lincity-ng/HelpWindow.cpp:128`）
   的回退链 = `help/<lang>/` → 去 codeset → 去 region → `help/en/`。
   → **中文帮助不需要改 C++**，建了 `data/help/zh_CN/` 就生效。
3. ℹ️ **上游自带 14 种语言的帮助文档**：`data/help/{ca,cs,de,el,en,es,fr,gd,gl,nl,pt_BR,ru,sv,tr}/`。
   篇数：ca 75、cs 9、de 81、el 75、**en 81**、es 67、fr 76、gd 81、gl 76、nl 76、
   pt_BR 76、ru 81、sv 76、tr 76（**没有中文**）。
4. 🐞 **web 版只打包了 `help/en/`**（`scripts/prepare-assets.sh:161-164`）→ 任何语言都显示英文帮助。
5. ℹ️ **界面语言列表是自动的**：`MainMenu.cpp:319` 扫资源清单里的 `locale/*.json` 文件名
   → 打包几个 `.po` 就出现几个选项，**零代码改动**。
6. ℹ️ **帮助文档的文本不经过消息目录**：`Paragraph.cpp` 只对带 `translatable="yes"` 属性的
   元素查 `_()`（`src/gui/Paragraph.cpp:89`），而帮助文档的元素**没有**这个属性
   → 中文帮助是纯中文 XML，不会被二次翻译，也不需要往 `.po` 里塞。
7. ℹ️ 帮助文档结构（实测）：81 篇 / `<p>` 694 / `<a>` 542 / `<li>` 533 / `<img>` 121 /
   `<span>` 10 / `<b>` 7 / `<i>` 1；实体只有 `&gt;`(59) 和 `&lt;`(3)。
8. ℹ️ `<li>` 里 499 个是 `<li><a href="X">文字</a></li>`（1 个文本单元）；
   `<p>` 里 640 个纯文本、**54 个是混合内容**（`<p>… 1 <a href="pollution">pollution</a> is …</p>`，
   3 个文本片段）→ 混合内容要用占位符，否则会翻坏。
9. ⚠️ **文件名 = 主题 id**（`<a href="transport">` 靠它跳转）→ **文件名 / `href` / `src` /
   `style` 一个都不能动**，只换可见文字。
10. ⚠️ **提交进仓库的 CJK 字体是子集**：`data/fonts/NotoSansSC-Regular.otf` = 1,026,320 字节 /
    **4540 码位**（= GB2312 一级 3755 全覆盖 + CJK 标点）。
    → **中文帮助文档的用字必须重新子集化进去**，否则豆腐块。
11. ℹ️ **完整的源字体在本机**：`~/Library/Fonts/NotoSansSC.ttf`（13,366,032 字节 / 57576 码位），
    是已提交子集的**超集**，且覆盖 `ja.po` 的**全部 458 个**字符（含假名 ぁあアイー）。
    ⚠️ **不要**用 `~/Library/Fonts/SourceHanSansSC-VF.otf`（30 MB 可变字体，subset 麻烦）。
12. ⚠️ **`prepare-assets.sh` 不调用 `subset-font.py`** → 字体是**提交进仓库**的，
    构建脚本只做**覆盖检查**（缺字就 fail）。所以改译文后必须由人重新子集化并提交字体。
13. ⚠️ **字形覆盖检查不能用 `primary | fallback` 的并集一把梭**：
    CJK 字体**只在需要它的语言下才加载**（`loadLanguage()` → `needsCjkFont()`），
    日语界面不加载 CJK 字体 → 假名必须 sans 自己有（实测 DejaVu 一个假名都没有）。
14. ℹ️ 实测 **`sans.ttf`（DejaVu Sans，5241 码位）覆盖全部非 CJK 目录**：
    ca/cs/da/de/el/es/fr/gd/gl/hu/nl/pl/pt_BR/ru/sv/tr 的 `.po` 缺字**全是 0**；
    `ja.po` 缺 458、`zh_CN.po` 缺 684 → 只有这两个需要 CJK 回退字体。
15. ⚠️ `needsCjkFont()`（`src/lincity-ng/main.cpp:265`）目前只认 `zh_*` / `zh`
    → 打包 `ja.po` 必须把它扩展到 `ja`，否则日语界面全是豆腐块。
16. ℹ️ `catalogName()`（`main.cpp:253`）把 `de-DE` 规范成 `de_DE` → 没有 `de_DE.json`
    → **德语浏览器会退回英文**。修法：`loadLanguage()` 里区域回退 `de_DE` → `de`。
17. ℹ️ `assets::exists()` 查的是**资源清单**（`g_manifest`），不是文件系统
    → 打包进清单就算「存在」，`getHelpFile()` 的回退链在 web 版照样工作，
    而且**不会**误发请求（不存在 → 直接回退英文，不 fetch）。
18. ℹ️ `mmx` 接口：`mmx text chat --message <text> --system <text> --max-tokens N --output json`
    → 响应是 JSON，译文在 `content[0].text`；默认模型 MiniMax-M2.7；单次约 2-3 秒。
    ⚠️ 输出可能是 ```json 代码块围栏 → 解析前要剥围栏。
19. ℹ️ 帮助文档里的 `<img src="images/...">` 指向**共用**图片目录 → 各语言共用，不用翻。
20. ⚠️ `data/help/en/` 是上游原文，**一个字都不能改**。
21. ⚠️ 每个子任务由 `executor` 实现后，**主负责人必须自己重跑**构建 + 验证再提交
    （`lincity-ng-web-port/state.md` 的教训：子代理的「全绿」报告靠不住）。
22. ⚠️ 现有 **184** 项验证断言必须**保持全绿**；新增断言只能加不能改。
    ⚠️ **例外**：`scripts/verify-web.js:2467` 那条断言（"the help documents fall back to
    English"）编码的是**旧行为**，中文帮助上线后**必须反转**（中文 run 必须 fetch
    `assets/help/zh_CN/`）。这是本次任务要改的行为，不是回归。
23. ℹ️ `verify-web.js` 里 **run 6 已经在中文 run 里按 F1 开帮助窗口**（第 2452-2471 行），
    并且用 `sinkZh.requests` 里 `assets/help/` 前缀的请求来断言走了哪个语言目录
    → **run 10 可以复用这个套路**：`<sink>.requests.filter(u => u.startsWith('assets/help/'))`。
24. ℹ️ 帮助窗口的打开方式：**游戏画面里按 F1**（`Game.cpp:557` → `helpWindow->showTopic("help")`）
    或点游戏 GUI 的 `HelpButton`；**主菜单没有帮助按钮**（`data/gui/mainmenu.xml` 里没有）。
    → 验证脚本要先进游戏再按 F1（run 6 已经是这么做的）。
25. ℹ️ `data/help/en/help.xml` 存在（1178 字节）→ 主题名就是 `help`，
    文件名 = 主题 id（见 9 条）。
26. ℹ️ `assets::get()` 没有导出给 JavaScript → **浏览器里读不到资源的字节**，
    断言只能靠「网络请求路径」+「画布 hash 变化」+「stderr 里没有
    `Couldn't open HelpWindow`」。想让断言更硬，可以在 H-4 加一个 C++ 导出
    （如 `_help_current_document()` 返回当前加载的帮助文档路径）。
27. 🐞 **上游 `tr`（土耳其语）有 3 个 XML 是坏的**：`tr/industryh.xml`（mismatched tag,
    line 21）、`tr/industryl.xml`（同上）、`tr/port.xml`（invalid token, line 21）。
    其它 13 种语言 1000+ 文件**全部能解析**（逐个 `xml.etree` 验过）。
    → 打包时必须**跳过解析失败的文件并警告**，否则 `prepare-assets.sh` 的 XML 校验
    会 `die`、整个构建挂掉。**不修改上游翻译文件**（只读）。
28. ℹ️ 各语言帮助文档的 `<img src="images/...">` 是**相对 `data/` 根**的路径
    （不是相对 `data/images/`）—— 我一开始比错了。逐个验过：**14 种语言引用的图片
    全部存在** → 打包全部语言**不会产生 404**。
29. ℹ️ 上游翻译里有不少**死链**（`indistryh`/`indistryl` 是 `industryh`/`industryl` 的
    拼写错误，还有 `mills` `schools` `rivers` `powercoal` `powersolar` `evacutate`
    `farms` `msg-transport`，以及 `es`/`sv` 里的 `help/river.xml`、`nl` 里的
    `data/help/river.xml` 这种带路径的畸形 href）。
    → **桌面版也是坏的**（上游缺陷），**不修改上游文件**；点击死链的行为是
    `getHelpFile()` 抛异常 → 被 `showTopic()` 捕获 → 打一行 stderr + 窗口不变（不崩）。
30. ℹ️ 各语言帮助文档的**结构**和英文版不完全一致（段落切分不同、有的语言多出
    `keys.xml`、有的缺 6-73 篇）—— 这是上游翻译的年代差异，**正常**。
    真正要保证的只有两条：**文件名集合覆盖 en 的主题**（缺篇目按文件回退英文）
    和 **`<a href>` 的目标存在**（不存在就回退英文或报错）。
31. ℹ️ `data/help/<lang>/keys.xml` 在 12 种语言里存在但**英文版没有** → 清单里会多出
    这些文件，无害（只有被链接到才会被 fetch）。
32. 🔴 **语言列表是 `std::set<std::string>` → 按字节序排序**（`MainMenu.cpp:315-330`），
    「>」按钮走到下一个、到头回到第一个（`MainMenu.cpp:642-658`），起点是
    `getConfig()->language.get()`（默认 `autodetect`）。
    → ⚠️ **`verify-web.js` 的 run 7 现在假设「点两下 > 就到中文」**（第 2703/2717 行）。
    打包全部语言后列表变成
    `autodetect ca cs da de el en es fr gd gl hu ja nl pl pt_BR ru sv tr zh_CN`（20 个），
    **点到中文要 19 下** → **run 7 必须改成按清单计算点击次数**
    （读 `web/assets/locale/*.json` → 排序 → 算下标差）。⚠️ 这是 H-2 落地后
    **必须**同步改的地方，否则验证会「莫名其妙地失败」。
33. 🔴 **`verify-web.js:2467` 的断言要反转**：run 6 现在断言「中文 run 的帮助文档
    回退英文」（`zhHelp.every(u => u.startsWith('assets/help/en/'))`）→ 中文帮助上线后
    必须改成「必须 fetch `assets/help/zh_CN/`」。
34. ℹ️ `assets::list("locale/")` 返回的是**清单里**的路径 → 语言列表 = 打包进
    `web/assets/locale/` 的 `.json` 文件名（去扩展名）。所以「打包几个 `.po` 就多几个
    语言选项」是**自动**的，不需要改 C++。
35. 🔴 **运行期的语言名来自 JSON 的 `"language"` 字段，不是文件名**：
    `po2json.py` 取 `.po` 头里的 `Language:`（没有就退回文件名），`i18n::language()`
    → `getLang()` → `getHelpFile()` 的目录名。
    ⚠️ **`hu.po` 的头是 `Language: Hungarian`**（不是语言代码！）→ JSON 里会是
    "Hungarian" → `getLang()` = "Hungarian" → 找 `help/Hungarian/` → 找不到 → 回退英文。
    → 修法：`po2json.py` 改成**优先用文件名**（文件 stem 就是目录里的目录名，
    也是下拉框里的那一项），`.po` 头只作为最后的兜底。（H-4 里改）
36. ℹ️ 其余 17 个 `.po`：10 个**没有** `Language:` 头（`po2json.py` 会退回文件名 ✓），
    7 个的头与文件名一致（de/el/fr/gd/tr/zh_CN 等）→ 只有 `hu` 有问题。
37. ℹ️ 上游的 `.po` 大多比现在的源码**旧**（有些 msgid 在源码里已经不存在）→
    转换后未翻译的条目会退回英文 msgid（`po2json.py` 跳过 fuzzy 和空译文）→ 正常现象。
38. 🐞 **H-3 自己踩的坑**：在 run 7 里写了 `const path = languagePath(...)` → **遮蔽了
    Node 的 `path` 模块** → `path.join(...)` 触发 TDZ 错误
    （`ReferenceError: Cannot access 'path' before initialization`）→
    局部变量改名 `langPath`。⚠️ 在 `verify-web.js` 里**不要**用 `path` 当局部变量名。
39. 🐞 **run 7 的「切回第一个语言」也是硬编码的**（原来点两下 `<`，因为那时只有
    3 个语言）→ 打包 20 个语言后失效 → 改成 `languagePath('zh_CN', 'autodetect')`
    （= 1 下 `>`，因为 zh_CN 是排序后的最后一个，`>` 会绕回开头）。
40. ⚠️ **run 7 的断言「最后一行与第一次点击的行不同」在 steps==1 时必然失败**
    （第一次点击就是最后一次点击，两张截图相同）→ 条件改成
    `zhHash !== initialHash && (steps <= 1 || zhHash !== firstClickHash)`。
41. ℹ️ **完整的 CJK 源字体可以从 GitHub 下载**（与入库子集**同一个 build**）：
    `https://github.com/notofonts/noto-cjk/raw/main/Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`
    = 8,331,336 字节 / CFF / `Version 2.004;hotconv 1.0.118;makeotfexe 2.5.65603` /
    hhea ascent 1160、descent -288 / 30890 码位（含假名）→ 重新子集化后**字形零变化**，
    只是多了字符。⚠️ 本机的 `~/Library/Fonts/NotoSansSC.ttf` 是**另一个 build**
    （glyf / 2017 / ascent 880）→ 优先用下载的官方 OTF。
42. ℹ️ 中文帮助文档用字里有一个 **GB2312 一级之外**的字（**浏** U+6D4F，
    「浏览」）→ 入库的子集（4540 码位）没有它 → 豆腐块。
    → 重新子集化后是 4662 码位（+124，含 ja 的假名），旧子集 ⊆ 新子集 ✓。
43. 🐞 **run 1 的两条既有断言也写死了 `assets/help/en/`**（第 1273/1288 行）→
    浏览器语言是 zh-CN → 游戏走 `help/zh_CN/` → 两条断言挂掉。
    → 改成**语言无关**（`assets/help/` 前缀）。⚠️ 教训：凡是「某个目录」的断言，
    在资源目录变多之后都要重新检查一遍是不是写死了具体语言。
44. 🐞 **run 1 点击帮助窗口里的链接的坐标 (315, 503)** 是按**英文**排版量的 →
    中文排版里那一行是「信息标签页帮助」（topic "dialogs"），坐标仍然落在
    链接上（截图确认过）→ 断言成立。但⚠️**排版一变坐标就可能失效**，
    以后改译文要重新看一眼截图。
45. ℹ️ 中文帮助文档里有一个字在 GB2312 一级之外：**匮** U+532E（「资源匮乏」，
    `tech-level.xml`）→ 重新子集化后是 4665 码位（+125）。
    最终字体：4665 码位 / 1,076,752 字节 / CFF / 与旧子集同一个 build。
46. ℹ️ `.opencode/tasks/*/mm-cache/`（1 MB 的翻译缓存）**不入库**
    （加进 .gitignore）：它是给翻译它的那台机器用的缓存。译文本身入库。

## 待办清单

- [ ] H-1：`scripts/translate-help.py` + `data/help/zh_CN/`（81 篇）
- [ ] H-2：`prepare-assets.sh` 全部语言 + `subset-font.py --help-dir` + `needsCjkFont` + 区域回退
- [ ] H-3：`scripts/verify-web.js` 新增 run 10
- [ ] H-4：重新子集化字体 → 构建 → 全量验证 → README → 提交
