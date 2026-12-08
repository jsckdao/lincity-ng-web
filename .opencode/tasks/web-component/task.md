# 任务：可嵌入的 Web Component + IndexedDB 数据库改名

任务短名：`web-component`

## 背景

LinCity-NG 的 web 版已经能跑（`web/index.html` + `web/lincity-ng.js` + `web/assets/`）。
现在要把它变成**可以在任意页面里嵌入**的东西，并且把存档数据库改成固定的名字。

用户的两条要求：

1. IndexedDB 的数据库名改成 `lincity_ng_userdata`（现在是 `/userdata`，即 IDBFS 的挂载点）。
2. 除了 `index.html`，再产出一个 JS 文件，把游戏的 canvas 和必要的逻辑封装成
   **标准的 Web Component**（自定义元素名：`game-lincity-ng`），可以在别的页面里直接嵌入：
   - 参数：canvas 尺寸、默认语言；
   - 存档相关的逻辑做成这个组件的 **API**，供外部调用。

## 目标

- `web/game-lincity-ng.js`：一个经典脚本（`<script src>` 即可），注册自定义元素
  `<game-lincity-ng>`，自带存档 API。
- 元素属性：`width` / `height`（画布与游戏分辨率）、`lang`（启动语言）、`base`
  （游戏文件所在目录，默认取脚本自己的目录）。
- 元素 API：`listSaves()` / `exportSave()` / `downloadSave()` / `importSave()` /
  `deleteSave()` / `flush()` / `whenReady` / 事件 `ready`、`saves-changed`、`progress`、`error`。
- IndexedDB 数据库名：`lincity_ng_userdata`（旧的 `/userdata` 自动迁移）。
- 现有 `web/index.html` 继续可用，且**不回归**：验证脚本的 196 项断言必须仍然全绿。

## 验收标准

| 编号 | 标准 |
|---|---|
| A-1 | `web/game-lincity-ng.js` 存在，`web/index.html` 仍然能直接玩 |
| A-2 | `<game-lincity-ng width="1280" height="720" lang="de">` 能在一个**没有游戏资源的页面**里启动游戏，画布是 1280x720，游戏是德语 |
| A-3 | 组件的存档 API 全部可用：列出、导出（字节相同）、导入、删除、立即落盘 |
| A-4 | IndexedDB 里只有一个数据库，名字是 `lincity_ng_userdata`；旧的 `/userdata` 里的文件被迁移过来 |
| A-5 | `lang` 属性决定启动语言；不带属性时行为与从前一致（配置 → 浏览器） |
| A-6 | 组件不污染宿主页面的全局变量（不能再有全局 `Module`） |
| A-7 | `node scripts/verify-web.js` 全绿（196 + 新增断言） |
| A-8 | README 记录组件的用法、API、数据库改名 |

## 相关文件

- `.opencode/tasks/lincity-ng-web-port/state.md` —— 共享的 150 条硬约束与坑（**必读**）
- `.opencode/tasks/help-i18n/state.md` —— 多语言与帮助文档的坑（**必读**）
- `scripts/web/index.html` —— 现在的页面外壳（要被改成用组件的共享逻辑）
- `src/lincity-ng/main.cpp` —— 引导流程（语言、字体、窗口）
- `src/lincity-ng/Video.cpp` —— SDL 窗口的创建
- `scripts/verify-web.js` —— 验证脚本
- `scripts/build-web.sh` —— 构建脚本

## 结果（已完成）

| 标准 | 结果 |
|---|---|
| A-1 | ✅ `web/game-lincity-ng.js`、`web/index.html`、`web/embed-demo.html` 都在构建产物里 |
| A-2 | ✅ `<game-lincity-ng width="800" height="600" lang="de" base="../">` 在一个**子目录**的页面里启动游戏：画布 800x600、语言是德语（取到了 `assets/locale/de.json`）、资源来自 `base` 指定的目录 |
| A-3 | ✅ 存档 API 全部可用：`listSaves()` / `exportSave()`（字节相同）/ `importSave()` / `deleteSave()` / `flush()`；迁移过来的文件 `exportSave()` 出来是 `[1,2,3,4]` |
| A-4 | ✅ IndexedDB 里只有 `lincity_ng_userdata`；旧的 `/userdata` 被迁移后删除 |
| A-5 | ✅ `lang` 属性决定启动语言（控制台 `info: the language is de`）；不带属性时行为与从前一致 |
| A-6 | ✅ 组件**不**定义全局 `Module`（`typeof window.Module === 'undefined'`） |
| A-7 | ✅ **211/211 PASS**（原 196，新增 15 项） |
| A-8 | ✅ README 记录了组件的用法、API、数据库改名 |
