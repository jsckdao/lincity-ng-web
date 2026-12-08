# 任务：帮助文档多语言（help-i18n）

## 目标

让游戏里的**帮助文档**（HelpWindow）像界面文案一样支持多语言：

1. 新增**中文**帮助文档 `data/help/zh_CN/`（81 篇），机器翻译 + `MT:` 标记待校对。
2. **全部语言通用化**：web 版把 `data/help/` 下**所有**语言都打包（不再只发英文），
   并把上游所有 `.po` 消息目录也转成 `.json` 打包 —— 语言下拉列表因此自动多出
   德/俄/法/西/希/土/日等选项（零代码改动），每种语言配自己的帮助文档。

## 背景

- 帮助文档**不在代码里**：是 `data/help/<语言>/<主题>.xml` 资源，web 版按需 `fetch`
  （`HelpWindow::showTopic()` → `assets::loadTree()`）。
- **多语言机制早就写好了**：`HelpWindow::getHelpFile()`（`src/lincity-ng/HelpWindow.cpp:128`）
  的回退链是 `help/<lang>/` → 去 codeset → 去 region → `help/en/`。
- 但 web 版只打包 `help/en/`（`scripts/prepare-assets.sh:161-164`）→ 任何语言都显示英文帮助；
  上游自带的 14 种语言（ca cs de el en es fr gd gl nl pt_BR ru sv tr）白白浪费了。
- **中文帮助完全不存在**：`data/help/` 没有 `zh_CN` 也没有 `zh`。

## 验收标准

| 编号 | 标准 |
|---|---|
| A-1 | `data/help/zh_CN/` 有 **81** 篇，文件名与 `data/help/en/` 完全一致 |
| A-2 | 每篇 zh_CN 文档是合法 XML；**标签序列、属性、`href`、`src`、`style` 与英文版逐个相同**，只有可见文字不同 |
| A-3 | zh_CN 文档里每个 `<a href="X">` 的 X 在 `data/help/zh_CN/`（或 en）里存在 → 链接不断 |
| A-4 | zh_CN 文档的**每一个汉字**都能被游戏字体画出来（无豆腐块） |
| A-5 | zh_CN 文档的每一行都不超过字体行高（不被裁切） |
| A-6 | 中文界面打开帮助窗口 → 浏览器 fetch 的是 `assets/help/zh_CN/*.xml`，**不是** en 的那篇 |
| A-7 | 英文界面打开帮助 → fetch `assets/help/en/*.xml` |
| A-8 | 选德语 → 界面是德语、帮助 fetch `assets/help/de/*.xml` |
| A-9 | 语言下拉列表里出现全部打包的语言 |
| A-10 | 现有 **184** 项验证断言**全部保持通过** |
| A-11 | `scripts/prepare-assets.sh` 幂等（重复跑结果一致），`web/assets` 里含全部语言 |

## 约束（硬性）

- **不动** `data/help/en/`（上游原文）。
- 文件名 = 主题 id（`<a href>` 靠它跳转）→ **文件名 / `href` / `src` / `style` 一个都不能动**。
- 帮助文档的文本**不经过消息目录**（`Paragraph` 只对 `translatable="yes"` 的元素查 `_()`，
  而帮助文档的元素没有这个属性）→ 中文帮助就是纯中文 XML，不会被二次翻译。
- 提交进仓库的 CJK 字体是**子集**（1 MB / 4540 码位 = GB2312 一级 3755 + 标点）。
  中文帮助文档的用字**必须重新子集化**进去，否则豆腐块。
- 完整的 Noto Sans SC 在本机 `~/Library/Fonts/NotoSansSC.ttf`（13.4 MB / 57576 码位，
  是已提交子集的超集，且覆盖 `ja.po` 的全部 458 个字符，含假名）。
- 每一轮改代码后主负责人必须**自己重跑**构建 + 验证，不能只信子代理的报告。

## 相关文件

- `.opencode/tasks/lincity-ng-web-port/state.md` —— 共享的 150 条硬约束与坑（**必读**）
- `.opencode/tasks/lincity-ng-web-port/plan.md` —— 整体技术方案
- `src/lincity-ng/HelpWindow.cpp` —— 帮助文档的语言回退链
- `data/help/en/*.xml` —— 81 篇英文原文
- `data/locale/*.po` —— 18 个消息目录（术语表的来源）
- `scripts/prepare-assets.sh` —— 资源打包 + 字形覆盖检查
- `scripts/subset-font.py` —— CJK 字体子集化
- `scripts/verify-web.js` —— 196 项验证断言
- `scripts/translate-help.py` —— 中文帮助文档的机器翻译工具

## 结果（已完成）

| 标准 | 结果 |
|---|---|
| A-1 | ✅ `data/help/zh_CN/` 81 篇，文件名与英文版一致 |
| A-2 | ✅ 81/81：标签序列、`style`/`href`/`src`/`halign` 与英文版**逐个相同**，文本节点数一致 |
| A-3 | ✅ 542 个 `<a href>` 全部有目标（无死链） |
| A-4 | ✅ 1292 条字符串 0 缺字（字体子集重新生成过，4665 码位） |
| A-5 | ✅ 1292 条字符串 0 条超出行高 |
| A-6 | ✅ 中文 run fetch `assets/help/zh_CN/help.xml`，且**不** fetch 英文的 |
| A-7 | ✅ 英文 run fetch `assets/help/en/*.xml` |
| A-8 | ✅ 德语 run fetch `assets/help/de/help.xml`，且**不** fetch 英文的 |
| A-9 | ✅ 语言下拉 20 项：`autodetect ca cs da de el en es fr gd gl hu ja nl pl pt_BR ru sv tr zh_CN` |
| A-10 | ✅ **196/196 PASS**（原 184） |
| A-11 | ✅ `prepare-assets.sh` 幂等（连跑两次清单逐字节相同） |
