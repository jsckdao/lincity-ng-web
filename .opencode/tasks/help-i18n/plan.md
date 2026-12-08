# 任务：帮助文档多语言（help-i18n）—— 技术方案

## 一、总体思路

帮助文档和界面文案是**两套不同的机制**，但对用户的效果一样（切语言 → 换一整套文案）：

| | 界面文案 | 帮助文档 |
|---|---|---|
| 载体 | gettext 风格**消息目录**（`zh_CN.po` → `zh_CN.json`） | **按语言的 XML 目录**（一篇文档一个文件） |
| 运行期 | `i18n::` 查表，`_()` 调用点零改动 | `HelpWindow::getHelpFile()` 按语言找文件 |
| 加语言 | 加一个 `.po` | 加一个 `data/help/<lang>/` 目录 |
| 语言列表 | 清单里 `locale/*.json` 的文件名（`MainMenu.cpp:319`）→ **自动** | 跟随界面语言 |

结论：**只要 `data/help/zh_CN/` 存在，中文界面自动显示中文帮助，一行 C++ 都不用改**。
C++ 侧唯一要改的是 `needsCjkFont()`（日语要 CJK 字体）和（可选）`loadLanguage()` 的
区域回退（`de_DE` → `de`）。

## 二、子任务与依赖

```
H-1  翻译工具 + 中文帮助文档   ┐
    scripts/translate-help.py   ├─→ H-4  字体重新子集化 → 构建 → 全量验证 → 文档
    data/help/zh_CN/*.xml       ┘        （由主负责人执行）
H-2  资源管线全部语言通用化  ┘
    scripts/prepare-assets.sh
    scripts/subset-font.py
    src/lincity-ng/main.cpp

H-3  验证脚本 run 10（帮助文档的语言）── 依赖 H-1 + H-2
H-4  字体重新子集化 + 构建 + 验证 + README + 档案（主负责人）
```

H-1 与 H-2 **可以并行**（文件所有权不重叠）：
- H-1 只碰 `scripts/translate-help.py` 和 `data/help/zh_CN/**`
- H-2 只碰 `scripts/prepare-assets.sh`、`scripts/subset-font.py`、`src/lincity-ng/main.cpp`

## 三、H-1：翻译工具 + 中文帮助文档

### 3.1 数据结构（已核实）

- 81 篇；元素：`<Document>` 81、`<p>` 694、`<a>` 542、`<li>` 533、`<img>` 121、`<span>` 10、`<b>` 7、`<i>` 1。
- `<li>` 里 499 个是 `<a>`（`<li><a href="market">Market</a></li>`）→ 1 个文本单元。
- `<p>` 里 640 个纯文本、54 个是**混合内容**（`<p>Per 100 days of working, 1 <a href="pollution">pollution</a> is produced.</p>`）→ 3 个文本片段。
- 实体只有 `&gt;`（59）和 `&lt;`（3）。

### 3.2 翻译单元与占位符

1. **叶子单元**：元素内没有子元素、且直接文本非空 → 整体翻译（`<p>` 640 + `<a>` 542 + 无子元素的 `<li>` 34 ≈ 1216 个）。
2. **混合内容**：元素有子元素**且**自身有直接文本 → 把整段内文拼成
   `前缀 ⟦0⟧ 后缀`（`⟦n⟧` 是已翻译的子元素文本），翻译后按 `⟦n⟧` 切分回填。
3. 翻译顺序：**先叶子后父**（深度优先），保证父单元里的占位符是**已定稿**的术语。

### 3.3 术语表

从 `data/locale/zh_CN.po` 抽 `msgid → msgstr`（只取长度 ≤ 4 个词、且 msgstr 含中文的）
作为术语表注入提示词 → 与界面文案用词一致（如 Bulldoze→拆除、Pollution→污染）。
命中率不高也不要紧，术语表是**软约束**。

### 3.4 调用方式

- `mmx text chat --message <json> --system <提示词> --max-tokens 16384 --output json`
- **每个文件一次调用**，输入 `{"units":[{"id":0,"text":"..."}]}`，输出同结构的 `{"id":0,"text":"..."}`。
- 输出容错：去掉 ```json 代码块围栏；JSON 解析失败或 id 对不上 → 重试（最多 3 次）→ 仍失败就**保留英文原文**并在文件末尾记一条警告（宁可英文，不要坏文件）。
- 缓存：把每次调用���请求/响应写进 `.opencode/tasks/help-i18n/mm-cache/<file>.json`，重跑可续。

### 3.5 输出格式

- 文件名与英文版一致；属性、标签、`href`、`src`、`style` 逐字节保留。
- 每篇文件第二行加 `<!-- MT: machine translated (2026-12-08), please review. -->`
  （**不要**抄英文版那句 "DO NOT CHANGE THIS FILE!! ... GENERATED AUTOMATICALLY"，那对译文是错的）。
- 保持英文版的缩进风格（tab）。

### 3.6 自检（脚本必须自带）

1. XML 合法（`xml.etree`）。
2. 与英文版**逐标签对比**：标签名序列、属性集合、`href`/`src`/`style` 值完全一致。
3. 所有 `href` 目标在 `data/help/zh_CN/` 存在（否则报出来；允许指向 en 的篇目）。
4. **字形覆盖**：zh_CN 文档里所有非 ASCII 字符必须在**已提交的 CJK 字体**
   （`data/fonts/NotoSansSC-Regular.otf`）或 `sans.ttf` 里；缺的列出来。

## 四、H-2：资源管线全部语言通用化

### 4.1 `scripts/prepare-assets.sh`

1. **帮助文档**：把 `mkdir -p "$OUT_DIR/help/en"` + 只 rsync `en/` 改成
   **整个 `data/help/` 目录树**（所有语言，所有 `.xml`）。
2. **消息目录**：把所有 `data/locale/*.po` 都转成 `web/assets/locale/*.json`
   （现在是只转 `zh_CN.po`）。语言下拉列表会自动变多（`MainMenu.cpp:319` 扫清单）。
3. **字形覆盖检查**改成**按语言**：
   - 对每个 `.po`：该语言的字符必须被 `sans.ttf` 覆盖；若该语言需要 CJK 字体
     （zh_*/ja），则允许用 CJK 字体补。
   - 对每个 `data/help/<lang>/*.xml`：同理（zh_CN 的帮助文档要 CJK 字体）。
   - 不能再用 `primary | fallback` 的并集一把梭 —— 日语界面**不加载** CJK 字体时，
     假名必须是 sans 自己有。
4. 头部注释里的资源清单要更新（`assets/help/**`、全部 `assets/locale/*.json`）。

### 4.2 `scripts/subset-font.py`

- 增加 `--help-dir`（可重复）：把帮助文档目录里的非 ASCII 字符纳入子集。
- 现有 `--gui-dir` 只扫 `data/gui`；中文帮助文档在 `data/help/zh_CN`，必须单独加进去。

### 4.3 `src/lincity-ng/main.cpp`

1. `needsCjkFont()`：`zh_*`/`zh` 之外加上 `ja`（`ja.po` 有 458 个假名/汉字，
   DejaVu 一个都没有 → 必须靠 CJK 回退字体）。
2. `loadLanguage()`：区域回退 —— `locale/de_DE.json` 不存在时试 `locale/de.json`
   （浏览器报 `de-DE` / `de-DE,de;q=0.9` 时不至于退回英文）。
   ⚠️ 改完必须重建 + 全量验证。

## 五、H-3：验证（`scripts/verify-web.js` 新增 run 10）

- **英文**：打开帮助窗口 → 请求里有 `assets/help/en/<topic>.xml`。
- **中文**：切到中文 → 打开帮助 → 请求里有 `assets/help/zh_CN/<topic>.xml`，
  且**没有** `assets/help/en/<topic>.xml`。
- **德语**：切到德语 → 请求里有 `assets/help/de/<topic>.xml`。
- **字形**：把 zh_CN 全部文本喂给 `_font_missing_glyphs()` → 缺字 = 0。
- **行高**：把 zh_CN 全部文本喂给 `_font_span_overflow()` → 超出的条数 = 0。
- **链接完整性**（离线）：zh_CN 的所有 `href` 目标都存在。
- **语言列表**：断言语言下拉里有 N 个语言（N = 打包的目录数 + en + autodetect）。
- 现有 **184** 项必须仍然全绿。

## 六、H-4：字体重新子集化 + 构建 + 验证（主负责人）

```sh
# 1. 用完整源字体 + 中文帮助文档重新子集化（提交进仓库）
python3 scripts/subset-font.py \
  ~/Library/Fonts/NotoSansSC.ttf data/fonts/NotoSansSC-Regular.otf \
  --catalog web/assets/locale/zh_CN.json --catalog web/assets/locale/ja.json \
  --gui-dir data/gui --help-dir data/help/zh_CN --gb2312-level1

# 2. 资源 + 构建
source ~/.emsdk/emsdk_env.sh
bash scripts/prepare-assets.sh
bash scripts/build-web.sh

# 3. 全量验证
node scripts/verify-web.js --out wasm-deps/help-i18n
```

⚠️ `prepare-assets.sh` **不调用** `subset-font.py` —— 字体是**提交进仓库**的，
构建脚本只做覆盖检查。所以字体必须由主负责人重新子集化并提交。

## 七、注意事项（踩过的坑）

- `web/`、`wasm-deps/`、`build/web`、`.codegraph/` 已 gitignore。
- 提交身份：`git -c user.name="LinCity-NG Web Port" -c user.email="webport@localhost" commit`。
- `data/help/en/` 是上游原文，**不能改**。
- 帮助文档里的 `<img src="images/...">` 指向**共用**图片目录 → 各语言共用，不用翻。
- `assets::exists()` 查的是**清单**，不是文件系统 → 打包进清单就等于「存在」，
  `getHelpFile()` 的回退链在 web 版照样工作，且**不会**误发请求。
- 消息目录和帮助文档的**文本不互通**：帮助文档的元素没有 `translatable="yes"`，
  所以 `_()` 不会去改它们。

## 八、实际实现与计划的差异

1. **翻译调用数从 81 变成 94**（+2 次重试 = 96 次）：计划要求「父单元里的占位符
   必须是**已定稿**的术语」，而术语要等叶子译完才知道 → 一轮调用做不到。
   改成：叶子单独一轮（81 次），混合内容单独一轮（13 次），**每个单元内部**从 0
   编号占位符，并在请求里带上 `⟦n⟧ → 中文` 的对照表。第一版用「全篇统一编号」
   时模型会把 `⟦10⟧` 写成 `⟦4⟧`（重试 3 次仍失败）→ 改成按单元编号后 0 失败。
2. **输入 JSON 多了两个可选字段**（输出格式不变）：
   - `context`：该叶子所在的英文整句。没有它 `not` 会被单独译成「不允许」，
     拼出「这意味着<不允许>允许进行贸易」。
   - `marks`：该单元的 `⟦n⟧ → 中文` 对照表。
3. **回退粒度**：计划写「3 次失败保留该单元英文」，实现成**按单元**回退
   （坏单元退回英文，其余保留译文），否则一个坏单元会把整篇退回英文。
4. **多了一条计划外的检查**：「译文不许残留未译英文」（按键名 F1/WASD/SHIFT/ENTER/ESC
   与游戏名 Lincity 除外，算式豁免）→ 抓到 2 处模型只译首词的残次输出。
5. **`po2json.py` 没有改**：上游 `hu.po` 的头是 `Language: Hungarian` →
   在 `prepare-assets.sh` 里把每个 JSON 的 `language` 字段统一改成目录名
   （重写格式与 po2json 逐字节一致 → 只差那一个字段）。
6. **字形覆盖检查对 CJK 语言用「警告」而不是「硬错误」**：入库的字体是子集，
   里面没有的字符只要**完整源字体**里有就是「子集过时」（要重新生成），
   连完整字体都没有才是硬错误。完整源字体从 GitHub 下载
   （`notofonts/noto-cjk` 的 `Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`，
   与入库子集**同一个 build**）→ 重新子集化后字形零变化。
7. **验证脚本改了 3 处既有的「写死语言」断言**（run 1 的两条 + run 6 的一条）：
   它们编码的是「中文没有帮助文档」的旧行为，必须反转成语言无关的写法。
   另外 run 7 的语言切换/切回从「点两下」改成**按清单算**（语言列表是
   `std::set`，排序后条目数变了）。

