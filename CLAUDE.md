# LabWeave（科研工作台）

基于 Project Graph（提交 `5524363`）改出来的独立软件，按 GPL-3.0-only 发布。不再合并原项目的新版本；原项目的修复要用时单独挑过来。

@AGENTS.md

`AGENTS.md` 是原项目留下的代码约定（目录结构、错误处理、文案、禁止 build），继续遵守；和本文件冲突时以本文件为准。

## 产品原则

- 这是我们自己的软件：不加「原版模式 / 科研模式」这类总开关，新功能直接就是唯一的行为。
- 只要一套结构：不要「我们的一层 + 原版的一层」叠着放（设置页、菜单都按这个原则定）。原版有用的并进来，没用的去掉。
- 能用合理的默认值解决的，就不加设置项。
- 我们自己的逻辑放进自己的文件（主要在 `app/src/core/research/`），不往原版文件里塞大段代码。

## 安全底线（已经删掉的不要加回来）

- 不恢复这些接口：执行任意系统命令、启动任意外部程序、绕开权限检查读写文件、全局快捷键、加载扩展。
- 应用内更新（2026-12-02 加回）：只从 `xw-Soleil/LabWeave` 的发布页取；安装包必须带我们的签名才装（公钥在 `app/src-tauri/tauri.conf.json`，私钥不进仓库、不上 GitHub）；用户点了才装，不在后台自己装。
- 本机 AI 程序（ACP）只能启动程序目录里列出的程序，不能填自定义命令。
- AI 程序本体（Codex、Claude Code、Antigravity 等）不打进安装包，由用户自己安装。安装包自带三样（2026-12-13 用户定）：Codex、Claude Code 的转接器（JS）、运行它们用的 Node、给外部 AI 接入用的命令行（连同它依赖的 jsdom 和 sharp，sharp 带目标平台的图片处理库）。版本钉死在 `app/scripts/bundled-agents/` 和 `app/scripts/bundled-cli/` 的 `package-lock.json`，Node 只从 nodejs.org 下载并核对哈希（`app/scripts/prepare-agents.js`）；程序运行时不下载、不安装任何东西。
- 外部 AI 一键接入（2026-12-14 用户定，`app/src-tauri/src/external_ai_clients.rs`）：只在用户点「连接 / 断开连接」时做这几件固定的事——运行用户装的 `claude`、`codex` 自己的 `mcp add / remove`（名字固定 `labweave`，登记的命令由程序自己按安装包里的接入组件拼，不接受界面传来的命令）；改 Claude Desktop 配置文件里 `mcpServers.labweave` 这一项，别的不动，改前备份；往 Claude Code 的技能目录放、删 `labweave` 技能（只删带我们标记的）。看状态只读这些配置，不改。
- 判断「是不是白板工具」只认固定的工具名格式，不看 AI 程序填的命令参数。

## 检查（改完代码必须跑，不要 build）

都在仓库根目录跑：

- 类型检查：`pnpm --filter @graphif/project-graph type-check`
- 前端测试：
  `PROJECT_GRAPH_OWNERSHIP_HELPER_PATH=$PWD/app/src-tauri/target/debug/project-graph-ownership-helper pnpm exec vitest run --exclude app/src/cli/ProjectGraphCliProduction.test.ts`
  - 只能在根目录跑，在 `app/` 里跑会报假失败。
  - 还没有 helper 时先编译它：`cargo build --manifest-path app/src-tauri/Cargo.toml --no-default-features --bin project-graph-ownership-helper`
- Rust 测试：`cd app/src-tauri && cargo test --no-default-features --lib`
- 改动文件的格式和规范：`pnpm exec prettier --check <文件…>`、`pnpm exec eslint <文件…>`
- 根目录的 `pnpm test` 会多跑一个依赖打包产物的测试，不要用它。
- 改了 `app/src/cli/`，或者给白板工具（`BuiltInToolExecutors.tsx` 等）加了新的 import 之后，另外跑一次 `cd app && node scripts/prepare-agents.js`（转接器和 Node 没变时只重打命令行，一分钟以内），确认安装包里的命令行还打得出来。平时的检查跑的是源码，打包时才会发现「引用了命令行里没有的东西」。

## 文案

- 新文案写进 `app/src/locales/zh_CN.yml` 和 `en.yml`。`zh_TW.yml` 用 `pnpm --filter @graphif/project-graph sync-locales` 生成，不要手改。接地气繁体（`zh_TWC`）和印尼语（`id`）2026-12-07 已去掉。
- 给用户看的文字都放进文案文件。核心逻辑里只抛错误代码，由界面翻译成中英文。

## 提交

- 用 Conventional Commits（`feat:`、`fix:`、`refactor:` 等），说明写清楚做了什么。
- 不加任何 AI 署名（不写 `Co-Authored-By: Claude …`、`Generated with …`），作者只用仓库里配好的 git 用户。
- 每次改动都在 `CHANGES-research-workbench.md` 里追加说明（GPL 第 5 条要求写明改了什么）。

## Windows

- 每次推送，CI（`.github/workflows/check.yml`）会在 Windows、macOS 和 Ubuntu 24.04 上跑类型检查、测试和编译。
- 写和路径有关的代码时，两种系统的写法都要考虑：Windows 是 `C:\` 加反斜杠。
