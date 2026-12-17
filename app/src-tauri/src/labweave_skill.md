---
name: labweave
description: 用户提到 LabWeave、研究白板、白板（.prg 文件）、白板上的卡片、图片、论文或链接，或者要根据白板写阶段小结、周报、组会 PPT 时使用。说明怎么用 labweave 这组 MCP 工具读、改用户的研究白板。
---

<!-- 由 LabWeave 在「设置 → AI → 外部 AI」里接入 Claude Code 时装上，断开时会删掉。改了也会在下次接入时被换回去。 -->

# 用 LabWeave 的白板工具

LabWeave 是用户做研究用的白板程序。labweave 这组工具能读、改用户研究文件夹里的白板。

## 先找到白板

- 先调 `list_workspaces`：列出所有白板、哪块正开在 LabWeave 里（`open` 为 true）、每块所在的文件夹（`folder`）。
- 用户没说是哪块时，用正开着的那块；开着的不止一块、或者一块都没开，就问用户。

## 读白板

- `dump_workspace` 看整块白板：卡片、分组、连线、文件卡片的路径、链接卡片的网址、备注（备注里的链接带着网址）。
- 图片要用 `view_images` 看：传 `get_all_nodes` 里 `hasImage` 为 true 的卡片引用，一次最多 4 张。不要只凭备注猜图里是什么。
- 文件卡片（PDF、图片、Markdown）：`list_workspaces` 给的 `folder` 拼上卡片的 `path`，就是文件的绝对路径。要看全文、PDF 里的图和公式时，直接用你读文件的能力打开它。
- 白板开在 LabWeave 里时，也可以用 `read_pdf_text` 按页读 PDF 原文、`search_pdf` 找关键词，`path` 直接填文件卡片的 `path`。
- 链接卡片的网址在 `url` 里；要网页内容时用你自己的联网能力去取。

## 改白板

- 先说清楚要改什么，用户同意了再改。白板开着时改动马上出现在 LabWeave 里，用户能撤销；没开时直接改文件。
- 调整位置用 `move_nodes`，不要删掉重建：删掉重建会换引用，连线也要重连。
- 坐标是白板的世界坐标，x 向右、y 向下。摆新卡片前先看 `get_all_nodes` 给的位置和尺寸，避开已有的。

## 做汇报

- 写阶段小结或周报前先调用 `read_skill`，将 `name` 设为 `stage-report`，按指引取材料、分节并附出处链接。
- 做组会 PPT 前先调用 `read_skill`，将 `name` 设为 `meeting-slides`。依次使用 `prepare_slides`、`view_slide_images`、`export_slides`，不要自己拼 PPT 文件。这几个工具要求那块白板开在 LabWeave 里。
