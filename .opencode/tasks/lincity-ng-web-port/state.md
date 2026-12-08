# 状态：LinCity-NG → 浏览器

## 当前阶段
**P0 依赖验证（进行中）** — 尚未修改任何源码。

## 已完成
- 调研：代码规模、资源清单、15 处文件 I/O 入口、4 个硬阻塞点（详见 `plan.md`）。
- 确认用户决策：web-only（不保留原生构建）；emsdk 在 `~/.emsdk`。
- 建立任务档案：`task.md` / `plan.md` / `state.md`。
- 环境探测：macOS arm64；cmake 3.31.6；node v23.6.0；python 3.9.6；网络可用。
- 发现 emsdk 为 **emscripten 3.1.51**（2024-11），`--show-ports` 无 `sdl3` / `sdl3_ttf`；SDL3 官方文档要求最新稳定版 → **需升级**。emsdk 可装到 7.0.1。

## 进行中
- P0-a：升级并激活 emsdk（7.0.1），清点可用 ports。
- P0-b：建立 git 基线（`git init` + 首次提交），便于回滚。

## 下一步
1. P0-c：`emcmake` 构建依赖 —— SDL3 / SDL3_ttf（port）、SDL3_image / SDL3_mixer / libxml2（源码自建）、zlib（port）。
2. P0-d：最小 spike demo，验证内存加载 API（`IMG_Load_IO` / `TTF_OpenFontIO` / `MIX_LoadAudio_IO` / `xmlReaderForMemory`）+ IDBFS + 中文字体渲染。
3. P0 结论（go/no-go）后进入 P1。

## 改动记录
（暂无源码改动）

## 备注
- 依赖构建产物放 `wasm-deps/`（已计划加入 `.gitignore`）。
- 最终产物放 `web/`。
