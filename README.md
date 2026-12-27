# LabWeave

科研工作台：把论文、图片和笔记摆在白板上，用连线和分组理清思路，再请 AI 帮你看还缺什么。

## 能做什么

- **研究文件夹**：论文、图片、笔记和工作区都放在一个文件夹里，从文件面板拖到白板上。
- **灵感库**支持截图、想法、疑问和待办，按来源或标签整理。拖到白板后，原记录仍留在灵感库。从 v0.3.8 起，Windows、macOS 和 Linux 都提供 [Ctrl+Shift+A 截图闪记](app/flash/使用说明.md) 和本机文字识别。
- **白板**：用「暖灰纸面」和「夜幕-铂银」切换明暗外观。图片标题放在卡片内独立的一行，不遮挡原图。
- **AI 助手**可以阅读白板上的卡片、连线、分组和文件摘录，帮你概括思路、找缺口。可使用自己配置的 AI 接口或本机的 Codex、Claude Code 等工具。
- **组会汇报**从阶段回顾开始。选择本期图片，按需加入科研对话摘录、实验数据和旧 PPTX。可以快速出稿，也可以用 [PPT Master](https://github.com/hugohe3/ppt-master) 确认研究进展和逐页大纲后再制作，保留多个版本并另存逐页讲稿。
- **外部 AI**：Claude Code、Codex 等 AI 软件可以通过 MCP 读和改你的白板。

## 下载

安装包和更新说明见 [Releases](https://github.com/xw-Soleil/LabWeave/releases)。目前是内测版，支持苹果芯片的 Mac（M1 及以后）、64 位 Windows 和 Ubuntu 24.04。应用内只会提示带更新清单和签名的新版。若「检查更新」未提示新版，可在发布页查看最新安装包。

## 交流与反馈

使用中遇到问题或有建议，欢迎用飞书扫码加入用户群。

<img src=".github/assets/feishu-group-qr.png" alt="LabWeave 飞书用户群二维码" width="300">

## 和 Project Graph 的关系

LabWeave 基于 [Project Graph](https://github.com/graphif/project-graph)（提交 `5524363`）修改而来，原项目的作者和贡献者见原仓库。改了什么见 [CHANGES-research-workbench.md](CHANGES-research-workbench.md)。

## 许可证

程序按 GPL-3.0-only 发布，见 [LICENSE](LICENSE)；`packages/` 下的包保留各自的 MIT 许可证。

## 从源码运行（开发版）

需要 Node.js 26 以上、pnpm 11、Rust（stable），另外：

- macOS：Xcode 命令行工具（`xcode-select --install`）
- Windows：Visual Studio 2022 生成工具，安装时勾选「使用 C++ 的桌面开发」；WebView2（Windows 10/11 一般自带）
- Ubuntu 24.04 请安装 [检查工作流](.github/workflows/check.yml) 中的系统依赖，包括 GTK 3、X11、AT-SPI 开发包及 Tesseract 中英文语言包。

```bash
pnpm install
pnpm dev
```

推送到 main 后，GitHub Actions 的 Check 会在 Windows、macOS 和 Ubuntu 上执行类型检查、测试和编译。Ubuntu 还会在隔离的虚拟桌面里测试快捷键、框选、取消、文字识别和出处读取。
