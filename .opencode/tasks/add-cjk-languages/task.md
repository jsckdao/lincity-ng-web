# 任务：新增韩语 / 繁体中文（并确认日语可用）

任务短名：`add-cjk-languages`

## 背景

web 版目前的 CJK 语言只有 `zh_CN` 和 `ja`（`ja.po` 是上游翻译，446 条）。
用户要求额外加入 **韩语（ko）** 和 **繁体中文（zh_TW）**。

现状（2026-12-09 实测）：

| 语言 | 上游 .po | 状态 |
|---|---|---|
| `ja` | 有（446 条 msgstr） | 已有，但字体子集是否覆盖假名要重新确认 |
| `zh_CN` | 有（418 条） | 已有 |
| `ko` | **没有** | 要机器翻译 |
| `zh_TW` | **没有** | 要机器翻译（建议由 zh_CN 转繁体，术语一致） |

## 关键约束（实测结论，不要重新踩）

1. **官方 SC 区域子集字体没有韩文**：`Sans/SubsetOTF/SC/NotoSansSC-Regular.otf`
   （8.3 MB / 30890 码位）有繁体 + 平假名 + 片假名，**没有谚文**（U+D55C 等全缺）。
2. **仓库里现役的子集**（`data/fonts/NotoSansSC-Regular.otf`，1.1 MB / 4665 码位）
   同样缺韩文，也缺大量繁体字（臺 U+81FA、灣 U+7063、國 U+570B 都缺）。
3. **必须换源字体**：`Sans/OTF/SimplifiedChinese/NotoSansCJKsc-Regular.otf`
   （16.4 MB / 44810 码位 / 65535 字形，family = "Noto Sans CJK SC"）**全都有**：
   谚文、繁体、平假名、简体。→ 用它重新子集化。
   （本机 `~/Library/Fonts/NotoSansSC.ttf` 也有，但那是**另一个 build**，不要用。）
4. 重新子集化后必须**再跑一次 `scripts/match-font-metrics.py`**
   （把 `hhea`/`OS/2` 的垂直度量对齐到 `assets/fonts/sans.ttf`），
   否则中文会掉出行框被裁底（这正是当初修的 bug）。
5. `scripts/prepare-assets.sh` 的字形覆盖检查里 `needs_cjk(lang)` 写死了
   `zh*` / `ja*` → **必须加 `ko`**（`zh_TW` 已被 `zh_` 前缀覆盖）。
6. `src/lincity-ng/main.cpp` 的 `needsCjkFont()` 同样要加 `ko`。
7. `catalogName()` 目前只把裸 `zh` 映射成 `zh_CN`；浏览器会报
   `zh-TW` / `zh-HK` / `zh-MO` / `zh-Hant` → 需要映射到 `zh_TW`。
   `ko-KR` → `ko` 由 `resolveCatalog()` 的区域回退处理，不用额外映射。
8. 上游翻译文件**不得修改**；新语言是**机器翻译**，按既有约定标记
   （帮助文档用的是 `<!-- MT: machine translated (YYYY-MM-DD), please review. -->`，
   `.po` 里对应文件头注释 + 每条 `# MT:` 注释）。
9. 翻译后端：`mmx text chat`（MiniMax CLI），带磁盘缓存
   `.opencode/tasks/add-cjk-languages/mm-cache/`（照抄
   `scripts/translate-help.py` 的 `Translator` 封装）。

## 验收标准

- A-1 `data/locale/ko.po` 与 `data/locale/zh_TW.po` 存在，`po2json.py` 能转换成功，
  条目数与 `zh_CN.po` 同量级。
- A-2 占位符（`%s` / `%d` / `%1$s` / `{}`）与 `msgid` 原样保留；无 fuzzy/obsolete 混入。
- A-3 `data/locale/CMakeLists.txt` 的 `LINGUAS` 含 `ko zh_TW`。
- A-4 重新子集化后的 `data/fonts/NotoSansSC-Regular.otf` 覆盖
  ko / zh_TW / zh_CN / ja 四种 catalogue + GUI + 帮助文档的全部字符，
  `prepare-assets.sh` 的覆盖检查全绿。
- A-5 浏览器里 `lang="ko"` / `lang="zh_TW"` 真的取到对应 catalogue，
  且 `font_missing_glyphs()` 对整个 catalogue 为 0（无豆腐块）。
- A-6 `scripts/verify-web.js` 原有断言保持全绿，并新增 ko / zh_TW 的断言。
