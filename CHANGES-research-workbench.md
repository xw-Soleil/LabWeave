# 科研工作台 / Research Workbench：修改说明

## 声明（GPL-3.0 第 5 条 a 款）

本程序是 **Project Graph**（<https://github.com/graphif/project-graph>，桌面应用按 GPL-3.0-only 发布）的**修改版本**。

- 修改日期：2026-11-01（之后的修改在下方按日期追加）
- 修改方：ai4Know 项目组
- 本修改版同样按 **GPL-3.0-only** 发布，完整许可证见 `app/LICENSE`。上游各个 `LICENSE` 文件和版权声明原样保留，没有改动。
- `packages/` 下各包沿用各自的许可证（例如 `packages/data-structures`、`serializer`、`shapes` 为 MIT）。
- 分发二进制时，须同时提供对应的完整源代码。

This program is a **modified version** of Project Graph (graphif/project-graph, desktop app licensed GPL-3.0-only), modified on 2026-11-01. The modified version is distributed under GPL-3.0-only as well. Upstream LICENSE files and copyright notices are kept unchanged.

## 改了什么（概要）

- **不再有「原版模式」**：最初新功能都挂在一个开关 `isResearchShell()` 后面，关掉时行为与上游一致；Rust 端对应 cargo feature `research-shell`。2026-11-05 去掉了这个开关和这个 feature：现在的行为是唯一行为，只在关掉开关时才用到的上游代码已删除，Rust 端原先被 feature 排除的命令（`run_command`、`mcp_stdio_*`、几条不受 fs 权限范围约束的原始文件命令）和全局快捷键、自动更新插件的代码也一并删除。本程序不再跟进上游的新版本。
- **产品身份**：identifier 改为 `com.ai4know.researchworkbench`，产品名 Research Workbench，主窗口标题「科研工作台」，深链接协议从 `prg` 改为 `rwb`，文件扩展名仍是 `.prg`。设置、快捷键等数据目录因此和已安装的 Project Graph 分开，不会互相读取。
- **数据只留在本机**：关闭遥测、账号、支持者名单、素材下载、多人协作、扩展加载；不再注册原版的自动更新（连原作者服务器）和系统全局快捷键插件（2026-12-02 起改用我们自己的应用内更新，见第 140 条）；`run_command`、`mcp_stdio_*` 和不受 fs 权限范围约束的原始文件命令不再暴露给前端；AI 对话不加载 MCP 和 Skills，回答里的远程图片不自动加载。
- **研究文件夹**：新增 Rust 命令 `set_research_root`，把用户选的文件夹加入文件访问范围；新增左侧文件面板（按工作区 / 论文 / 图片 / 笔记分组）；只允许打开研究文件夹里的工作区（2026-11-09 起，研究文件夹外的白板可以临时打开，见下）。
- **外壳界面**：左侧竖栏（工作区 / AI 对话 / 文件 / 设置）、精简的菜单和 macOS 原生菜单（含编辑菜单）、新快捷键 Cmd+1/2/3/N、没打开工作区时编辑区显示欢迎页（侧栏照常停靠、能拖，AI 对话收起）、启动时恢复上次的工作区和面板、命令面板白名单；设置弹窗改为「设置 / 快捷键 / 菜单 / 关于」四页，设置按用途分 10 页，原版的「个性化」拆进「外观」和「菜单」。
- **滚轮**：鼠标和触控板分开判断（只认 `wheelDelta` 这类确定的证据），默认滚轮移动、Ctrl / Cmd + 滚轮和双指捏合缩放。触控板按像素立刻移动；鼠标滚轮按格数走固定距离、每格固定缩放倍数，分几帧平滑走完（2026-11-05），每格多远、缩放多少可以在设置里调。
- **文件卡片**：新实体 `FileCardNode`，用 pdf.js 抽 PDF 的标题、页数、首页缩略图和前几页文字，也支持图片和 Markdown；双击用系统默认程序打开原文件，原文件不见了会标红。
- **拖放**：从文件面板或 Finder 把文件拖到白板生成卡片；研究文件夹外的文件经用户同意后复制到 `导入/` 子文件夹。
- **保存**：保存时在 `.workbench/` 下写给 AI 读的 `<名字>.ai.json` / `.ai.md`；`.prg` 元数据记录工作区 id 和视野；科研模式下原子写入（临时文件 + 改名），编辑后约 5 秒自动保存，备份不再写进研究文件夹。
- **AI 对话**：支持 OpenAI 兼容和 Anthropic 两种接口格式；系统提示改为中文研究助手，并附上当前白板和研究文件夹的文件清单；应用内对话只开放只读工具；新增 `dump_workspace`、`create_file_card` 两个工具（命令行也能用）。
- **macOS**：在访达里双击 `.prg` 会转给前端打开（包括程序还没启动的情况）；补充了外置磁盘和网络磁盘的访问说明文字。
- **外部 AI（MCP）**（2026-11-05）：命令行新增 `mcp` 子命令，在标准输入输出上提供 MCP 服务，Claude Code、Codex 等外部 AI 可以列出研究文件夹里的工作区、读和改白板。工具就是命令行那套内置工具，每个多一个 `workspace` 参数；新增 `list_workspaces`，以及 `create_text_node_at`（按坐标放文本卡片）、`create_section`（把卡片放进新分组）两个工具，工作区没打开时也能用。设置 → AI →「外部 AI」里有三个开关（允许修改、允许删除、允许联网），默认都开，MCP 每次调用都重新读；同一页给出能直接复制的配置命令。命令行和程序之间的本机通道（TCP）加了口令：程序启动时随机生成，随地址写进只有本账户能读的归属记录，不带口令的请求一律拒绝。
- **去掉原项目自己的文档和发版流程**（2026-11-08）：删除 `PRD.md`、`TODO.md`、`CHANGELOG.md`、`CONTRIBUTING.md`、`CODE_OF_CONDUCT.md`、`docs-pg/`、`docs/superpowers/`、`.trae/documents/`；删除 `.github/` 下的赞助按钮配置、禁止提 issue 的模板、发版用的脚本和工作流（nightly、publish、release、render-docs-svg），只留 LabWeave 自己的 `check.yml`。`app/README.md` 和 `stageObject/README.md` 里指向这些文件的链接改指原项目仓库（提交 `5524363`）。许可证文件和版权声明都没动。
- **画布铺满窗口，其他都浮在上面**（2026-11-08）：去掉 36px 的标题栏，窗口最上面留一条看不见的拖动区；竖栏缩成左边一根浮着的圆角小条；标签改成左上角的圆角小药丸（macOS 上让开红绿灯）；状态栏缩成左下角一小块；浅/深色切换（Windows 上加窗口按钮）放在右上角。左右固定侧栏不再和画布并排挤占宽度，改成浮在画布上的圆角卡片：固定时一直显示，取消固定后平时收起，鼠标停在竖栏「文件」按钮上或贴住窗口左右边缘约 0.3 秒就弹出、离开约 0.5 秒收回（正在面板里打字、鼠标在面板弹出的菜单上时不收回；从弹出的文件面板往画布拖文件时先收起）。卡片外侧有图钉按钮，右侧栏收起后在右下角留一个圆按钮。文件面板默认收起、AI 对话默认固定，各侧固定与否记在本机。竖栏按钮和快捷键对侧栏里的面板只切换固定/收起，不再关掉它。白板标签不能再拖进侧栏。镜头移到某个对象、适应视野时，把目标放在没被面板挡住的区域正中。
- **新的点阵背景**（2026-11-08）：点阵分粗细两层，细的一层间距是粗的一半，缩放时按屏幕上的间距淡入淡出，不再到某个缩放比例一下子变疏或变密；坐标轴上的点不再加粗。启动时把以前打开过的横线、竖线、坐标轴背景关掉一次（设置项 `researchCanvasBackgroundV1` 记下已做过），想要的话还能在设置里再打开。
- **图片卡片整张显示图片**（2026-11-08）：图片卡片不再画类型标签和标题，整张卡片就是图片（比例不一致时居中、不裁切），只描一圈很淡的边。新建的图片卡片按图片比例定大小（长边 300，短边至少 60），图片预览图最长边从 480 提到 1024 像素；以前建的 280×200 图片卡片在原来的框里按图片比例收小、居中。文件名只在鼠标移上去时显示在卡片上方。新增可选的图片标题（`FileCardNode.caption`，旧文件没有这个字段时为空）：右键「加图片标题…」填写，显示在图片左下角的小块里，清空就不显示，不改文件名；给 AI 的白板文字版里优先用它当标题。外部文件、文件不见了改成图片右上角的小块。
- **粘贴不再弹「Paste」确认**（2026-11-08）：原版在 macOS 上从系统剪贴板粘贴时用网页剪贴板接口，WebKit 读别的程序复制的内容前会先弹一个「Paste」按钮，要再点一下才贴上。现在各系统都走原生剪贴板读取（先读文字，没有文字再读图片），Cmd+V 直接贴上。删掉了设置页里本来就不显示的 `clipboardPasteMode` 设置项和网页读取代码；剪贴板里没有能贴的东西时，提示一句翻译过的话，原生报错放在下面一行。
- **粘贴在访达里复制的文件**（2026-11-08）：原来在访达 / 资源管理器里复制一个文件再 Cmd+V，只会贴出一个写着文件名的文本节点。现在粘贴时先看剪贴板里有没有复制的文件，有就和把文件拖进来一样处理：PDF、图片、Markdown 做成文件卡片（放在鼠标处），研究文件夹外的文件照样先问复制还是直接引用，.prg 作为工作区打开，其他类型提示暂不支持。Rust 端只读出路径，不碰文件本身。
- **图片上的连线端点可以拖**（2026-11-08）：原版从图片节点上拉线时，端点落在鼠标按下 / 松手的那一点，按在哪儿往往是随手的，线常常从图片中间出来。现在新拉的线在图片上也停在边框上（引用块照旧）。选中一条连线时，连在图片（粘贴的图片节点、图片文件卡片）上的那头画一个小圆点，拖它可以让箭头指着图里任意一处；离边框近会贴到边框上，拖回默认位置附近就恢复默认。端点只能在它连着的那张图里和边框上移动，不会换到别的卡片上；拖完可以撤销。停在边框上时圆点是空心的，指着图里时是实心的。文字、PDF 卡片的端点照旧。
- **文字和公式混排，公式卡片并进文字卡片**（2026-11-09）：文字卡片里 `$…$`、`\(…\)` 是跟着文字排的行内公式，`$$…$$`、`\[…\]` 是单独一行、居中的块公式；钱数（`$5`）、转义的 `\$` 和写错的公式按原文显示。公式按 KaTeX 的排版盒和文字对齐，编辑时显示源码。原版单独的公式卡片（`LatexNode`）和它的编辑弹窗删除；整段都是公式的文字卡片不再被自动换成公式卡片，前后可以直接加字；旧文件里的公式卡片读入时变成无边框的文字卡片，内容是 `$$源码$$`，连线、分组、颜色、字号不变。同时修了原来公式卡片里公式偏上的问题，在 macOS 上公式按替代字体测量、右边被裁掉的问题，以及比一行字矮的公式（`\hat{x}`、`\frac{a}{b}` 等）比旁边文字低约四分之一字高的问题。细节见第 20～22 节。
- **临时打开研究文件夹外的白板**（2026-11-09）：原来研究文件夹外的白板一律拒绝打开。现在像 VS Code 打开单个文件那样，用户自己用选文件对话框、拖进窗口、粘贴从访达复制的白板文件、在访达里双击，都能临时打开它；`rwb://` 链接仍然只能打开研究文件夹里的白板。临时白板的标签名字是斜体、前面有一个小图标，悬停显示完整路径，状态条最前面写「研究文件夹外」。它照常编辑和保存（只写它自己），但不生成 AI 文字版、不进最近文件和启动恢复、文件改名时不跟着改，外部 AI（MCP、命令行）也改不了它；上面新放的文件卡片存完整路径。用「另存为」存进研究文件夹后就是普通工作区。命令行原来没有检查研究文件夹，这次补上。顺带修了提示里路径的 `/` 显示成 `&#x2F;` 的问题。细节见第 23 节。
- **依赖**：新增 `pdfjs-dist`（Apache-2.0，可与 GPL-3.0 一起分发）、`@ai-sdk/anthropic`（Apache-2.0）、`@modelcontextprotocol/sdk`（MIT）；Rust 端新增 `getrandom`（MIT / Apache-2.0，生成本机通道口令），并直接依赖 `arboard`（MIT / Apache-2.0，原来就随剪贴板插件带进来，用来读剪贴板里的文件列表）。

对上游通用代码的修正（去掉开关之前就对两种模式都生效，属于修 bug 或兼容性需要）：

- 原版欢迎页的「MIT和GPL-3.0双许可协议」改为「采用 GPL-3.0 许可协议」，与 `package.json` 一致。
- 固定侧栏是当前标签组时，新打开的工作区改插进主编辑组（`TabWorkspace.tsx`）；不可关闭的标签页不显示关闭按钮、中键也关不掉（`ProjectTabs.tsx`）。
- AI 输入框用输入法选词时按回车不再发送；API Key 输入框打码；设置页 AI 接口分组多了「AI 接口格式」。
- 「保存」「在 Finder 中显示」快捷键改用触发时传入的工程，不再读当前标签页。
- 打开含文件卡片的 `.prg` 时，卡片的渲染、删除、双击、搜索、复制粘贴、改颜色、标签照常工作（否则关掉开关打开这类文件，卡片会消失）。
- Rust：`read_folder_recursive` 遇到非 UTF-8 路径不再崩溃；`take_pending_open_files` 锁中毒时不再崩溃。
- 命令行处理没打开的工作区时，先加载 StageManager 再读舞台（和桌面端同一顺序）。原来顺序反了，工作区里只要有分组，命令行就读不了它（2026-11-05）。

## 修改和新增的文件

依据 2026-11-01 的 `git status` 和本分支提交 `18e45ee`，按功能区域列出。标「新增」的是新文件，其余是在上游文件上修改。上游的 `app/src/locales/zh_TW.yml` 没有改动（它由 `zh_CN.yml` 自动生成）。

### 1. 程序身份、Rust 端和权限（2026-11-01）

- `app/src-tauri/Cargo.toml`
- `app/src-tauri/build.rs`
- `app/src-tauri/tauri.conf.json`
- `app/src-tauri/tauri.macos.conf.json`
- `app/src-tauri/Info.plist`
- `app/src-tauri/capabilities/default.json`
- `app/src-tauri/capabilities/desktop.json`
- `app/src-tauri/capabilities/upstream/upstream-only.json`（新增；2026-11-05 随开关一起删除）
- `app/src-tauri/src/lib.rs`
- `app/src-tauri/src/cmd/mod.rs`
- `app/src-tauri/src/cmd/fs.rs`
- `app/src-tauri/src/cmd/research.rs`（新增）
- `app/src-tauri/src/project_ownership.rs`
- `app/src-tauri/src/project_reference_store.rs`

### 2. 命令行和扩展工具链里写死的程序身份（2026-11-01）

- `app/src/cli/ProjectGraphAppDataPath.ts`
- `app/src/cli/ProjectGraphAppDataPath.test.ts`
- `app/src/cli/ProjectGraphCli.test.ts`
- `packages/extprg/src/constants.ts`

### 3. 科研模式开关、设置项（2026-11-01）

- `app/src/core/research/ResearchShell.ts`（新增）
- `app/src/core/research/ResearchShell.test.ts`（新增）
- `app/src/vite-env.d.ts`
- `app/src/core/service/Settings.tsx`
- `app/src/core/service/ProjectToolSettingsSchema.ts`
- `app/src/core/service/ProjectToolSettingsSchema.test.ts`

### 4. 外壳界面：竖栏、菜单、快捷键、欢迎页、会话恢复、标签页、设置页（2026-11-01）

- `app/src/components/activity-rail.tsx`（新增）
- `app/src/core/research/ResearchSession.ts`（新增）
- `app/src/core/research/ResearchSession.test.ts`（新增）
- `app/src/core/research/ResearchMenu.ts`（新增）
- `app/src/core/research/ResearchMenu.test.ts`（新增）
- `app/src/App.tsx`
- `app/src/main.tsx`
- `app/src/components/docked-area.tsx`
- `app/src/ProjectTabs.tsx`
- `app/src/core/TabWorkspace.tsx`
- `app/src/core/TabGroup.ts`
- `app/src/core/TabGroup.test.ts`
- `app/src/core/research/WheelGesture.ts`（新增）
- `app/src/core/research/WheelGesture.test.ts`（新增）
- `app/src/core/service/controlService/controller/concrete/ControllerCamera.tsx`
- `app/src/core/service/controlService/controller/concrete/ControllerCamera.test.ts`
- `app/src/core/TabWorkspace.test.tsx`
- `app/src/components/research-welcome.tsx`（新增，2026-11-05 取代上游的 `sub/WelcomeWindow.tsx`，后者已删除）
- `app/src/components/global-menu-content.tsx`
- `app/src/components/native-macos-menu.tsx`
- `app/src/components/native-macos-menu.test.ts`
- `app/src/CommandPalette.tsx`
- `app/src/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister.tsx`
- `app/src/core/service/controlService/shortcutKeysEngine/KeyBindsUI.tsx`
- `app/src/core/service/controlService/shortcutKeysEngine/GlobalShortcutManager.tsx`
- `app/src/core/subWindowOpenModes.ts`
- `app/src/sub/SettingsWindow/index.tsx`
- `app/src/sub/SettingsWindow/keybinds.tsx`
- `app/src/sub/SettingsWindow/settings.tsx`
- `app/src/sub/SettingsWindow/settings.test.ts`
- `app/src/sub/SettingsWindow/customization/index.tsx`
- 2026-11-05 删除：`app/src/sub/WelcomeWindow.tsx`、`app/src/components/welcome-page.tsx`、`app/src/sub/SettingsWindow/customization/global-menu.tsx`、`quick-settings.tsx`、`window-open-modes.tsx`

### 5. 研究文件夹和文件面板（2026-11-01）

- `app/src/core/research/ResearchFolder.ts`（新增）
- `app/src/core/research/ResearchFolder.test.ts`（新增）
- `app/src/core/research/ResearchFolderScan.test.ts`（新增）
- `app/src/core/research/ResearchFolderWorkspace.test.ts`（新增）
- `app/src/sub/FileManagerWindow.tsx`（新增）
- `app/src/core/service/GlobalMenu.tsx`
- `app/src/core/service/dataFileService/DeepLinkHandler.ts`
- `app/src/sub/RecentFilesWindow.tsx`

### 6. 文件卡片（2026-11-01）

- `app/src/core/stage/stageObject/entity/FileCardNode.tsx`（新增）
- `app/src/core/stage/stageObject/entity/FileCardNode.test.ts`（新增）
- `app/src/core/research/FileCardContent.ts`（新增）
- `app/src/core/research/FileCardContent.test.ts`（新增）
- `app/src/core/research/FileCardFactory.ts`（新增）
- `app/src/core/research/FileCardFactory.test.ts`（新增）
- `app/src/core/render/canvas2d/entityRenderer/FileCardRenderer.tsx`（新增）
- `app/src/core/render/canvas2d/entityRenderer/EntityRenderer.tsx`
- `app/src/core/stage/stageManager/StageManager.tsx`
- `app/src/core/stage/stageManager/concreteMethods/StageDeleteManager.tsx`
- `app/src/core/stage/stageManager/concreteMethods/StageObjectColorManager.tsx`
- `app/src/core/stage/stageManager/concreteMethods/StageTagManager.tsx`
- `app/src/core/service/controlService/controller/concrete/ControllerNodeEdit.tsx`
- `app/src/core/service/dataManageService/copyEngine/copyEngine.tsx`
- `app/src/core/service/dataManageService/copyEngine/copyEngineUtils.tsx`
- `app/src/core/service/dataManageService/contentSearchEngine/contentSearchEngine.tsx`
- `app/vite.config.ts`（接入 pdf.js 数据文件）
- `app/vite-plugins/pdfjs-assets.ts`（新增，提供和打包 pdf.js 的 CMap、标准字体、wasm、ICC 数据）

### 7. 拖放（2026-11-01）

- `app/src/core/research/ResearchDrop.ts`（新增）
- `app/src/core/research/ResearchDrop.test.ts`（新增）
- `app/src/DropWindowCover.tsx`

### 8. 保存：AI 文字版、工作区元数据、视野、原子写入、自动保存（2026-11-01）

- `app/src/core/research/AiSidecarBuilder.ts`（新增）
- `app/src/core/research/AiSidecarBuilder.test.ts`（新增）
- `app/src/core/Project.tsx`
- `app/src/core/ProjectSidecar.test.ts`（新增）
- `app/src/types/metadata.tsx`
- `app/src/core/stage/Camera.tsx`
- `app/src/core/stage/Camera.test.ts`
- `app/src/core/stage/stageObject/entity/ReferenceBlockNode.tsx`（跳转定位改用 `Camera.applySavedView`）
- `app/src/core/fileSystemProvider/FileSystemProviderFile.tsx`
- `app/src/core/fileSystemProvider/FileSystemProviderFile.test.ts`（新增）
- `app/src/core/service/dataFileService/AutoSaveBackupService.tsx`
- `app/src/core/service/dataFileService/AutoSaveBackupService.test.ts`

### 9. AI 对话（2026-11-01）

- `app/src/core/service/dataManageService/aiEngine/AIProvider.ts`（新增）
- `app/src/core/service/dataManageService/aiEngine/AIProvider.test.ts`（新增）
- `app/src/core/service/dataManageService/aiEngine/ResearchContext.ts`（新增）
- `app/src/core/service/dataManageService/aiEngine/ResearchContext.test.ts`（新增）
- `app/src/core/service/dataManageService/aiEngine/AIChatSessionStore.ts`
- `app/src/core/service/dataManageService/aiEngine/AIChatSessionStore.key.test.ts`（新增）
- `app/src/core/service/dataManageService/aiEngine/AIEngine.tsx`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolAgentAdapter.tsx`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolExecutors.tsx`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolRegistry.ts`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolRegistry.test.ts`
- `app/src/core/service/dataManageService/aiEngine/AITools.test.ts`
- `app/src/core/service/dataManageService/aiEngine/AIToolsAdapter.test.ts`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolConsumerAdapters.test.ts`
- `app/src/sub/AIWindow.tsx`
- `app/src/components/ui/field.tsx`（API Key 输入框打码）

### 10. 只在本机工作：关掉联网服务、协作和扩展（2026-11-01）

- `app/src/core/service/AuthClient.tsx`
- `app/src/core/service/AuthClient.test.ts`
- `app/src/core/service/FeatureFlags.tsx`
- `app/src/core/service/Telemetry.tsx`
- `app/src/core/service/Telemetry.test.ts`（新增）
- `app/src/core/service/Donations.ts`
- `app/src/core/service/Donations.test.ts`
- `app/src/core/service/AssetsRepository.tsx`
- `app/src/core/service/AssetsRepository.test.ts`（新增）
- `app/src/core/service/collaboration/CollabTransport.ts`
- `app/src/core/service/collaboration/CollabTransport.test.ts`（新增）
- `app/src/core/service/collaboration/CollabApi.ts`
- `app/src/core/service/collaboration/CollaborationService.tsx`
- `app/src/core/extension/ExtensionManager.tsx`
- `app/src/core/extension/Extension.tsx`（科研模式下不显示「安装扩展」按钮）

### 11. 界面文案（2026-11-01）

- `app/src/locales/en.yml`
- `app/src/locales/zh_CN.yml`
- `app/src/locales/zh_TWC.yml`
- `app/src/locales/id.yml`

### 12. 依赖（2026-11-01，提交 `18e45ee`）

- `app/package.json`：新增 `pdfjs-dist`（Apache-2.0）和 `@ai-sdk/anthropic`（Apache-2.0）
- `pnpm-lock.yaml`
- `pnpm-workspace.yaml`：`@ai-sdk/anthropic@3.0.137` 加进 `minimumReleaseAgeExclude`

### 13. 外部 AI（MCP）和本机通道口令（2026-11-05）

- `app/src/cli/ProjectGraphMcpServer.ts`（新增）：MCP 服务
- `app/src/cli/ProjectGraphMcpServer.test.ts`（新增）
- `app/src/cli/ExternalAiWorkspace.ts`（新增）：读程序设置、权限开关、列出和定位工作区
- `app/src/cli/ProjectGraphCli.ts`：`mcp [--app-home <dir>]` 子命令
- `app/src/cli/ProjectGraphCliRuntime.ts`：请求带上本机通道口令；结果可以收回来返回（MCP 占着标准输出）
- `app/src/cli/ClosedProjectInvocation.ts`：加载顺序修正；`create_section` 需要的分组服务
- `app/src/cli/ProjectGraphCli.test.ts`
- `packages/project-graph-cli/src/cli.mjs`：开发时默认用仓库里编译出的归属助手
- `app/src-tauri/src/project_runtime_bridge.rs`：口令生成和校验
- `app/src-tauri/src/project_ownership.rs`：归属记录文件权限 0600
- `app/src-tauri/src/cmd/research.rs`、`app/src-tauri/src/lib.rs`：`external_ai_mcp_launch` 命令（设置页拼配置命令用）
- `app/src-tauri/Cargo.toml`、`app/src-tauri/Cargo.lock`：`getrandom`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolRegistry.ts`、`BuiltInToolExecutors.tsx`、`BuiltInToolRuntimeProfiles.ts`：`create_text_node_at`、`create_section`，能力 `section`
- `app/src/core/service/dataManageService/aiEngine/BuiltInToolRegistry.test.ts`、`AIToolsAdapter.test.ts`
- `app/src/core/service/ProjectToolSettingsSchema.ts`、`app/src/core/service/Settings.tsx`：`mcpAllowEdits` / `mcpAllowDelete` / `mcpAllowNetwork`；`sectionInitBorderStyle` 移到命令行也能读的设置里
- `app/src/core/research/ResearchShell.ts`、`ResearchFolder.ts`：`isHiddenResearchName` 移到不依赖界面的模块，命令行也用
- `app/src/sub/SettingsWindow/ExternalAiPage.tsx`（新增）、`externalAiCommands.ts`（新增）、`externalAiCommands.test.ts`（新增）、`settings.tsx`
- `app/src/locales/{zh_CN,en,zh_TW}.yml`
- `app/package.json`、`pnpm-lock.yaml`：`@modelcontextprotocol/sdk`

### 14. 画布铺满窗口、侧栏浮在画布上（2026-11-08）

- `app/src/App.tsx`：去掉标题栏，加顶部拖动区和左上、右上两块浮动按钮区（宽度写进 CSS 变量给标签让位）
- `app/src/components/docked-area.tsx`：编辑区铺满；标签、状态条浮在白板上；左右侧栏改成浮动卡片（弹出/收起、图钉、拖宽、右下角圆按钮、贴边感应区）
- `app/src/components/activity-rail.tsx`：浮动圆角小条；「文件」按钮悬停弹出文件面板
- `app/src/ProjectTabs.tsx`：圆角小药丸样式
- `app/src/core/research/SidePanels.ts`（新增）、`SidePanels.test.ts`（新增）：侧栏固定/弹出状态、悬停计时、焦点切到收着的侧栏时自动固定、被挡住区域的计算
- `app/src/core/research/ViewInsets.ts`（新增）：镜头查询「画布左右被挡住多少」的接口
- `app/src/core/stage/Camera.tsx`、`Camera.test.ts`：移到对象、适应视野时避开被挡住的区域；翻页不避让
- `app/src/core/TabGroup.ts`、`TabGroup.test.ts`：`separateFixedSideGroups` 取代 `welcomeLayout` 和 `findFixedSideChild`
- `app/src/core/research/ResearchSession.ts`：面板开关改为固定/收起；恢复会话时不自动固定；注册侧栏状态跟踪
- `app/src/sub/FileManagerWindow.tsx`：开关监听挪到 `ResearchSession`；开始拖文件时收起弹出的面板
- `app/src/locales/{zh_CN,en,zh_TW}.yml`

### 15. 点阵背景（2026-11-08）

- `app/src/core/research/CanvasBackground.ts`（新增）、`CanvasBackground.test.ts`（新增）：两层点阵的间距和淡入淡出
- `app/src/core/render/canvas2d/utilsRenderer/backgroundRenderer.tsx`：`renderDotBackground` 改用两层点阵，去掉坐标轴加粗
- `app/src/core/service/Settings.tsx`：启动时关掉一次横线、竖线、坐标轴背景

### 16. 图片卡片整张显示图片（2026-11-08）

- `app/src/core/render/canvas2d/entityRenderer/FileCardRenderer.tsx`：图片卡片单独的画法（整张图、右上角和左下角的小块、淡边框）
- `app/src/core/stage/stageObject/entity/FileCardNode.tsx`、`FileCardNode.test.ts`：`caption` 字段；按图片比例算卡片大小；旧的 280×200 图片卡片解码出预览图后按比例收小
- `app/src/core/research/FileCardContent.ts`：图片预览图最长边 1024，返回图片原始宽高
- `app/src/core/research/FileCardFactory.ts`：图片卡片按比例建，一批卡片按最大的那张排格子；`promptImageCaption`
- `app/src/components/context-menu-content.tsx`：只选中一张图片卡片时多一项「加图片标题…/改图片标题…」
- `app/src/core/research/AiSidecarBuilder.ts`：有图片标题时用它当卡片标题
- `app/src/locales/{zh_CN,en,zh_TW}.yml`

### 17. 粘贴走原生剪贴板（2026-11-08）

- `app/src/core/service/dataManageService/copyEngine/copyEngine.tsx`、`copyEngine.test.ts`：三种粘贴模式合成一个 `pasteFromSystemClipboard`（原生读取，先文字后图片）；去掉写死的中文提示
- `app/src/core/service/dataManageService/copyEngine/copyEngineImage.tsx`：去掉网页剪贴板读图片；`pasteImageFromTauriClipboard` 改名 `pasteImageFromSystemClipboard`
- `app/src/core/service/Settings.tsx`、`SettingsIcons.tsx`：删掉 `clipboardPasteMode`（旧设置文件里留着的这一项读取时会被忽略）
- `app/src/locales/{zh_CN,en,zh_TW,zh_TWC,id}.yml`：删掉 `clipboardPasteMode`；新增 `research.clipboard.nothingToPaste`

### 18. 粘贴复制的文件（2026-11-08）

- `app/src-tauri/src/cmd/research.rs`、`lib.rs`：新命令 `read_clipboard_file_paths`，读出剪贴板里复制的文件路径，没有时返回空列表
- `app/src-tauri/Cargo.toml`、`Cargo.lock`：直接依赖 `arboard`（剪贴板插件不提供读文件列表）
- `app/src/core/research/ResearchDrop.ts`、`ResearchDrop.test.ts`：拖入的处理抽成 `placeFiles`；新增 `pasteClipboardFiles`，粘贴的文件走同一套流程
- `app/src/core/service/dataManageService/copyEngine/copyEngine.tsx`、`copyEngine.test.ts`：粘贴时先看有没有复制的文件，再读文字、图片

### 19. 图片上的连线端点（2026-11-08）

- `app/src/core/research/ImageEdgeEndpoints.ts`（新增）、`ImageEdgeEndpoints.test.ts`（新增）：哪些端点能拖、点中圆点、拖到哪里存什么比例（吸回默认、贴边框、夹在图里）、画圆点
- `app/src/core/service/controlService/controller/concrete/ControllerImageEdgeEndpoint.tsx`（新增）：拖端点，松手时记一步撤销
- `app/src/core/service/controlService/controller/Controller.tsx`：登记新控制器
- `ControllerAssociationReshape.tsx`、`ControllerEntityClickSelectAndMove.tsx`、`ControllerRectangleSelect.tsx`：按在端点圆点上时让开；拖端点时不拖整条线
- `ControllerNodeConnection.tsx`：只有引用块还记鼠标按下 / 松手的位置，图片上的新线停在边框上
- `app/src/core/render/canvas2d/entityRenderer/edge/EdgeRenderer.tsx`：选中连线时，连在图片上的那头画端点圆点

### 20. 公式混排基础与公式卡片尺寸修复（2026-11-08，2026-11-09 修订）

- `app/src/core/research/InlineMath.ts`（新增）、`InlineMath.test.ts`（新增）：识别行内和块公式，保留源码，区分钱数、转义和未闭合定界符。
- `app/src/core/research/RichTextLayout.ts`（新增）、`RichTextLayout.test.ts`（新增）：独立计算混排换行、公式整块移动、块公式居中和基线；图片未就绪时按原文排版。
- `app/src/utils/textWrapping.ts`（新增）、`font.tsx`、`font.test.ts`：抽出原有文字卡片的按码点断行，供纯排版复用，原有调用结果不变。
- `app/src/core/research/MathImage.ts`（新增）、`MathImage.test.ts`（新增）、`MathImageDom.test.ts`（新增）：共用 KaTeX 出图、基线测量、有上限的异步缓存与通知；无 DOM 或生成失败时提供明确退路。
- `app/src/core/stage/stageObject/entity/LatexNode.tsx`、`LatexNode.test.ts`（新增）：改用共用出图，保留显示模式、颜色、编号留白及缩放；测量与 SVG 使用同一隔离样式，去掉块公式外边距并统一四周留白，碰撞箱随图片尺寸更新。本步不接入文字卡片的绘制或尺寸计算。
- `MathImage.ts`、`MathImageDom.test.ts`、`app/src/utils/katexEmbeddedCss.ts`、`katexEmbeddedCss.test.ts`：测量 iframe 全局复用、样式只装一次、出图串行；按文字的计算样式挑选 SVG 字体，保留正常行高并测量可见外伸、预留字形余量。旧公式卡片左上角不动，尺寸更新时同步重算祖先分组框。

### 21. 文字卡片公式混排接入（2026-11-09）

- `app/src/core/research/MathImage.ts`、`MathImageDom.test.ts`、`MathImage.test.ts`、`LatexNode.test.ts`：分开 KaTeX 排版盒与完整图片尺寸，提供排版盒在图片中的偏移；文字排版不计入图片安全留白，公式卡片仍使用整张图片定大小。
- `app/src/core/research/InlineMathService.ts`、`InlineMathService.test.ts`（新增）：按白板管理混排尺寸与绘制，按源码和模式共享公式尺寸，排版缓存与颜色无关；换色期间保留旧图，新图完成后替换，卡片不跳动。图片仍按源码、模式、颜色分别缓存；图片首次提供尺寸时只重算相关卡片，绘制不修改卡片或分组框。默认字体变更及字体加载完成时主动重算，关闭白板时退订图片、设置和字体事件。保留隐私遮罩、字体与缩放支持。
- `app/src/core/loadAllServices.tsx`、`app/src/core/stage/stageManager/StageManager.tsx`：注册白板服务，并在删除、撤销和舞台引用重建时维护公式使用索引。
- `app/src/core/stage/stageObject/entity/TextNode.tsx`、`app/src/core/render/canvas2d/entityRenderer/textNode/TextNodeRenderer.tsx`：文字卡片有公式时使用同一混排结果计算尺寸和绘制，无公式时沿用原路径。
- `app/src/core/service/controlService/controller/concrete/utilsControl.tsx`：先进入编辑并按源码重算卡片，再读取输入框初始矩形；编辑期间按源码定大小，退出后恢复混排尺寸。

### 22. 公式卡片并进文字卡片（2026-11-09）

- `app/src/core/research/LegacyMathCards.ts`、`LegacyMathCards.test.ts`（新增）：旧 `LatexNode` 在序列化数据中原地转为无边框的 `TextNode`，保持 UUID、位置、颜色、字号和引用路径；按解析结果选择可无损还原源码的块公式定界符，无法包裹时保留原文。
- `ProjectFile.ts`、`Project.tsx`、`ClosedProjectInvocation.ts`、`GlobalMenu.tsx`、`copyEngine.tsx`、`StageHistoryManager.tsx`、`CollaborationService.tsx`、扩展 RPC 的 `host.tsx`：读文件、粘贴、历史恢复和舞台替换共用反序列化前转换，不依赖文件版本。引用块、跨文件查询和打开备份文件沿用 `Project.init`。
- 删除 `LatexNode`、`LatexNodeRenderer`、`LatexEditWindow`、`convertLatexNodes` 及旧专用测试；清理注册、编辑、删除、改色、字号快捷键和类型声明中的专用分支。打开文件和编辑结束不再把文字卡片转换成公式卡片。实时编辑预览和 `extractLatexSource` 保留。
- `AiSidecarBuilder.ts`：公式沿文字卡片的规则输出类型与含定界符的源码。`ProjectSidecar.test.ts`、`ProjectGraphCli.test.ts`、`copyEngine.test.ts` 覆盖旧文件读写、连线分组引用、命令行修改和旧剪贴板粘贴。
- `InlineMathService.test.ts`、`MathImageDom.test.ts`：锁住整张卡片仅有一个块公式时排版盒的四周居中，以及公式文字卡片编辑后仍能添加前后文字；沿用已有对称行高留白和图片偏移计算。
- WebKit 右侧裁切修复：`MathImage.ts` 的共享测量 iframe 改为屏外 4096×4096 视口；初始化时显式等待所有内嵌字体的 `FontFace.load()` 并加入测量文档，避免仅靠 `fonts.ready` 测到后备字体。公式根元素按内容自然宽度测量，SVG 中保留实测宽高；`foreignObject` 覆盖整张图片，用内部留白定位内容，不再依赖溢出绘制。
- `katexEmbeddedCss.ts` 导出字体加载源，与 SVG 字体子集使用同一份资源；移除不再使用的全量字体 CSS 拼接。`MathImageDom.test.ts`、`katexEmbeddedCss.test.ts` 覆盖字体加载顺序、共享与重建、加载失败、非零视口、完整图片范围，以及矩阵、积分、求和、大号括号和根号的字体或 SVG 路径。
- 字体由测量 iframe 自己窗口的 `FontFace` 构造函数创建；加载失败时移除该 iframe 并清空测量缓存，让下一条公式重新初始化。测试锁住窗口归属，以及前一条失败、后一条成功且失败公式不自动重试的行为。
- 矮公式基线修复：测量 iframe 原是没有文档类型声明的空白文档，按怪异模式排版，不含文字的行内盒不撑行高；SVG 图片里的 XHTML 按标准模式排版，会给 `.katex` 留出一行文字的上半部分。比这个高度矮的公式在图里因此比量出的基线低约 0.2 个 KaTeX 字高。`MathImage.ts` 建好 iframe 后写入 `<!DOCTYPE html>`，两边同用标准模式；`MathImageDom.test.ts` 锁住测量文档为标准模式。

### 23. 临时打开研究文件夹外的白板（2026-11-09）

- `app/src/core/research/TemporaryWorkspace.ts`（新增）：`isTemporaryWorkspace(project)` 按当前路径和研究文件夹实时判断（本地文件、设了研究文件夹、文件不在里面）；`canOpenWorkspace(uri, origin)` 只给 `file-dialog`、`file-drop`、`file-paste`、`os-file` 四种用户来源放行。
- `app/src/core/service/GlobalMenu.tsx`：`onOpenFile` 新增 `origin` 参数，没声明来源时研究文件夹外的白板照旧拒绝（复用已打开的标签之前就检查）；临时白板不导入并清空旁边的同名 TXT。`main.tsx`（启动参数、访达打开事件、启动队列）、`ResearchDrop.ts`（拖入、粘贴）、`dragFileIntoStageEngine.tsx` 传各自的来源；`DeepLinkHandler.ts` 不传，链接仍只能打开研究文件夹里的白板。
- `app/src/core/Project.tsx`：临时白板保存时不写 `.workbench/` 里的 AI 文字版。`AutoSaveBackupService.tsx`：临时白板的自动备份只放应用缓存，不用自定义备份路径。
- `app/src/core/research/ResearchSession.ts`：启动会话不记录、不恢复临时白板，工作区列表不列它。`RecentFileManager.tsx`：不把临时白板加进最近文件（读取不过滤，换研究文件夹不会丢掉别的文件夹的记录）；`KeyboardRecentFilesWindow.tsx` 显示时过滤。`ResearchRename.ts`：文件改名时不改写临时白板。
- `app/src/core/research/FileCardFactory.ts`：临时白板上新放的文件卡片存完整路径；旧的相对路径照旧按白板所在文件夹解析。
- `app/src/core/research/ExternalWorkspaceAccess.ts`（新增）、`app/src/cli/ProjectGraphCliRuntime.ts`、`ProjectGraphCli.ts`：命令行按研究文件夹（解析符号链接后）检查路径，文件夹外的返回 `TEMPORARY_WORKSPACE_FORBIDDEN`，研究文件夹读不了时返回 `RESEARCH_FOLDER_UNAVAILABLE`。`app/src/core/OpenProjectRuntimeHost.ts`：外部 AI 通过已打开的白板调用工具时，临时白板一律拒绝。
- 带路径的提示（`ResearchFolder.ts`、`ResearchSession.ts`、`GlobalMenu.tsx`、`DeepLinkHandler.ts`）关闭 i18next 的 HTML 转义，`/`、`&` 不再显示成实体。
- `app/src/ProjectTabs.tsx`：临时白板的标签名字用斜体，前面加 `FolderOutput` 小图标，悬停提示「研究文件夹外，临时打开：<完整路径>」；换研究文件夹时跟着更新。`app/src/components/docked-area.tsx`：状态条最前面显示琥珀色的「研究文件夹外」，悬停说明它享受不到哪些功能、怎么变成正式工作区。新文案在 `zh_CN.yml`、`en.yml`（`research.tabs.outsideFolder`、`research.statusBar.outsideFolder`、`outsideFolderHint`），`zh_TW.yml` 重新生成。
- 测试：`TemporaryWorkspace.test.ts`、`TemporaryWorkspaceOpen.test.ts`、`ExternalWorkspaceAccess.test.ts`（新增），以及保存、会话、拖放、卡片、改名、自动备份、运行时、`ProjectTabs.test.tsx` 里的回归测试。

### 24. 项目占用测试的等待余量（2026-11-09）

- `app/src-tauri/src/project_ownership.rs`：原版的 4 条测试只给线程留 10～80 毫秒余量，GitHub 的 macOS 机器忙时超时失败。`connectable_owner_waits_for_in_flight_owner_inspection` 的重试间隔改为 500 毫秒；`ownership_and_owner_record_share_one_retry_budget` 的重试间隔改为 500 毫秒，另一把锁占 1.5 秒，上限改为 1.6 倍重试间隔，现在能分辨两把锁共用一次重试和各自重试，原来分辨不出；`contended_acquisition_does_not_block_unrelated_desktop_release` 的重试间隔改为 1 秒，上限 500 毫秒；`concurrent_same_project_acquisition_reuses_the_first_desktop_owner` 的重试间隔改为 1 秒。只改测试，程序逻辑不变。

### 25. 本机 AI 会话的模式、模型与权限请求（2026-11-09）

- `LocalAgent.ts`：优先读取 ACP `configOptions`，兼容旧模式和模型字段，提供切换方法和控制项回调。开会话时照两个 VS Code 插件的做法沿用程序自己配置里的默认模式和模型，不替用户切换，模式列表原样保留。处理模式、配置和斜杠命令（`available_commands_update`）通知，按会话保留控制项；停止读取三档权限，非白板请求统一等待界面选择，白板工具识别和自动允许规则保留。
- `LocalAgentTransport.ts`：提供控制项订阅、发送前准备会话和模式／模型切换方法（只改当前会话），关闭连接时清空控制项。
- `LocalAgent.test.ts`、`LocalAgentTransport.test.ts`：按 Codex、Claude 实测控制项和命令构造测试数据，覆盖沿用程序默认、协议调用、通知、加载、多会话、切换失败，以及权限卡片、白板识别和取消。

### 26. AI 面板改成插件式的输入框（2026-11-09）

- `app/src/sub/AIWindow.tsx`：输入框改成一个圆角框，从上到下是上下文小标签（当前白板；有选中时显示「已选 N 个」，点 × 这条消息不带选中内容，换了选中自动恢复）、打字区、底栏。底栏放斜杠命令按钮、权限模式、模型、上下文用量小圆圈和圆形发送/停止按钮；来源下拉仍在标题下面。上下文小圆圈：用接口时按原来的上下文窗口计算，用本机程序时取程序每轮报的已用量和上限。原来输入框上方的「已选中 N 个节点」、Token 数和「准备就绪」一行去掉，Token 数改到小圆圈旁（仍由「显示 Token 数」设置控制），上下文细节放在悬停提示里。用本机程序时，输入框里只打了「/开头的一个词」或点底栏的 / 按钮，会在输入框上方弹出程序报上来的命令（如 `/compact`），可用方向键、回车、Tab、Esc 操作；以 / 开头的消息不加选中内容的前缀，保证程序认得出是命令。你的消息改成浅底圆角块，AI 的回答不再套气泡、不显示头像，工具调用折成一行（状态圆点、工具名，跑着或失败时带一句状态）。打开面板或切换会话时提前启动本机程序，模型和模式下拉不必等第一条消息。新文案进 `zh_CN.yml`、`en.yml`（`ai.composer.*`）。
- `app/src/sub/AIWindowLocalAgent.tsx`：新增模型下拉、权限模式下拉（列程序自带的全部模式，名字和说明照程序给的原样显示；不受限制的几档用红色盾牌和红字标出）和订阅控制项的钩子。权限卡片改成插件样式：写明要做什么，跑命令时单独摆出命令，程序给的选项竖排，允许在前、拒绝在后。
- 删除设置项「本机 AI 程序的权限」（`aiLocalAgentPermission`）：`Settings.tsx` 的定义、设置页条目和中英文案，`zh_TW.yml` 重新生成。旧设置文件里残留的这个键读入时被跳过。`LocalAgentTransport.test.ts` 去掉对它的引用，并检查它已不在设置定义里。

### 27. AI 面板的斜杠命令、复制和白板挪卡片（2026-11-10）

- `LocalAgent.ts`：新增 `isLocalAgentCommand`（整段以 `/` 加非空白字符开头）。`mapSessionUpdate` 按 `messageId` 分段：同一轮里程序发来的不同消息各成一段；Claude Code 的本地命令（实测 `/context`）会换一个 `messageId` 把同一段结果再发一遍，内容一样的第二条不显示。
- `LocalAgentTransport.ts`：斜杠命令单独作为整段提示词发出，前面不再拼研究助手说明、工作区路径、白板文字版和历史，否则程序把命令当普通文字交给模型。第一条就是命令时，这些说明留到下一条普通消息。
- `app/src/sub/AIWindow.tsx`：全局样式给每个元素都设了不可选中，消息外框的 `select-text` 管不到里面的段落，改为连子元素一起放开，消息文字能选中、Cmd+C 复制；回答结束后，鼠标移上去出现复制按钮，复制这条回答的全部文字。新文案 `ai.composer.copy`、`ai.composer.copied`。
- `app/src/core/service/controlService/autoLayoutEngine/mainTick.tsx`：DAG 布局里同一列的卡片原来按「序号 × 100」摆，200 高的卡片会叠在一起；改为从上一张的底边再往下留 50。
- `BuiltInToolRegistry.ts`、`BuiltInToolExecutors.tsx`：新增白板工具 `move_nodes`，一次把一张或几张卡片挪到给定的世界坐标，引用不变；挪分组时里面的卡片一起走，先挪外层。工作区没打开时也能用（要用特效服务，因为分组里的卡片移动时会加残影）。`ProjectGraphMcpServer.ts` 的说明里加上：摆新卡片避开已有的，调位置用 `move_nodes`，不要删掉重建。
- 测试：`LocalAgent.test.ts`（按实测数据去重、分段）、`LocalAgentTransport.test.ts`（命令单独发、说明留到下一条）、`mainTick.test.ts`（高卡片不重叠）、`ProjectGraphCli.test.ts`（关着的工作区里挪卡片和分组、重复引用报错），以及工具数量相关的测试。

### 28. 上下文用量弹层（2026-11-10）

- `LocalAgent.ts`：新增 `LOCAL_AGENT_CONTEXT_COMMANDS`（Claude Code 用 `/context`、在副本里跑；Codex 用 `/status`、在原会话里跑）、`LocalAgentConnection.runQuietCommand`（回复交给收集器，不送进聊天界面；副本用 unstable 入口的 `session/fork` 复制，复制不了时用 `session/new` 新开，换成和原会话一样的模型，跑完 `session/delete`）和 `parseLocalAgentContext`（解析「**名字:** 值」行和 Markdown 表格）。实测依据：Claude Code 的 `/context` 每跑一次约 2.3k token 记进对话；Codex 的 `/status` 不进对话记录；删掉副本后它的程序进程会退出。
- `LocalAgentTransport.ts`：会话记下工作目录和 MCP 设置；新增 `inspectContext`，和发消息排在同一个队列里。
- `app/src/sub/AIWindowLocalAgent.tsx`：新增盖在 AI 面板上的「上下文用量」弹层：模型、总量、分色进度条、分类表（按需加载的几项灰色、不计入）、记忆文件和其他明细（可折叠）；Codex 显示总量和 `/status` 的逐项内容；格式读不出时显示程序原文。
- `app/src/sub/AIWindow.tsx`：点上下文小圆圈、在命令菜单里选、或发出 `/context`（Codex 是 `/status`）都打开弹层，不进对话。顺手修了复制按钮的提示文字取错了文案命名空间。文案 `ai.composer.contextOpen`、`ai.contextDialog.*`，`zh_TW.yml` 重新生成。
- `LocalAgent.test.ts`：副本、复制不了时新开、原会话直接跑三种情况，以及两种输出格式的解析。

### 29. Markdown 编辑与 PDF 阅读标签页（2026-11-10）

- 文件卡片、文件面板双击 Markdown / PDF 时，在编辑区打开可复用的文档标签；图片等其他文件保持系统打开。两个右键菜单增加「用系统程序打开」。
- Markdown 使用源码编辑和实时预览，复用 shadcn、remark、KaTeX：支持公式、表格和按文档目录解析的本地图片；图片走原有文件访问权限，不自动请求远程图片。不改原始 BOM、换行和未编辑的文本；保存前比较磁盘内容与修改时间，冲突时保留编辑、提示重新读取；标签标记未保存，Cmd+S 和菜单保存当前文档，关闭标签及退出应用时提示。
- PDF 复用 pdf.js 的 legacy 阅读器组件，支持按需页面渲染、文字选择、缩放和跳页。通过原有 scoped fs 文件句柄按范围读取，底层单次读取不超过 64 KiB；禁用自动预取和完整数据流。独立 worker、读取/打开期限及强制终止处理 WKWebView 卡住和释放不返回的问题。
- 新增路径、原文保真、保存冲突、并发读写、范围读取、worker 生命周期、标签去重/关闭、键盘路由、预览和菜单测试；六份示例笔记只在临时目录的副本上验证。新文案进中英文，繁体由同步命令生成。
- 同日审查修正：重读与保存互斥，重读不覆盖期间的新编辑；键盘焦点进入文档时同步保存目标。按文件当前身份判断别名，避免外部移动或原子替换后错切标签。Markdown 预览不交给 WebView 导航，不从正文链接启动其他本地程序，拒绝绝对路径和混合斜杠的图片地址。
- PDF 标签切换后恢复页码与缩放，适合宽度随容器变化；每个当前页的渲染都有期限。传入阅读器的生命周期信号，清除内部监听和观察器，关闭后的实际清理错误仍会提示。

### 30. PDF 封面卡片与按范围读取（2026-11-10）

- PDF 卡片从「小缩略图 + 摘录」改为「标题 + 按比例完整首页」，纸面保持白色，深色主题也清楚。新卡片为 240×340；旧卡片不挪位置、不改尺寸。文件名仍可悬停查看，缺失和外部文件标记保留。
- `FileCardFactory` 新建 PDF 时不再调用整文件 `readFile`，复用文档阅读器的 64 KiB 分段读取、按需加载和独立 worker。右键新增「刷新 PDF 卡片」，复用相同读取路径，刷新失败时保留旧卡片；解析期间关闭白板或删除卡片不会重新写回它。
- `FileCardContent` 先生成最长边 480 像素的首页，再按已有设置抽前几页、最多 4000 字。摘录仍保存到 `excerpt`，研究上下文、sidecar、`dump_workspace`、关闭工作区的 CLI/MCP 不需要重新读取 PDF。没有新增 OCR；扫描件没有文本层时保留提示。
- PDF 打开、单页渲染、文字流、整个卡片处理和释放都有期限；无结束信号的文字流会停止，无法读到首块文字时不再逐页空等。取消异常交给界面提示，释放超时后终止实际 worker，不继续累积后台解析器。
- 新增封面绘制、创建/刷新数据、文字限量/超时、CLI/MCP 离线摘录回归测试；以示例文件做真实 pdf.js 范围读取、首页栅格渲染和进程内存测量，测量不代表 WKWebView 的实际峰值。文案与自动生成繁体同步更新。
- 同日审查修正：PDF 打开与 stat 也受取消/期限约束，关闭句柄不再等待卡住的读取；超时终止会话，取消文字流与封面渲染，不接收关闭后的结果。刷新有部分解析错误时保留原卡片，关闭摘录后清空旧 AI 文本；卡片释放后才解码完成的位图立即关闭。补充这些路径及关闭白板/删除卡片的回归测试。

### 31. 工作区、项目与文件目录树（2026-11-10）

- 文件面板从按类型分组的平铺列表改为「工作区清单 → 项目文件夹 → 真实子目录与文件」。工作区可以命名，项目可以位于不同磁盘；目录展开才读一层，不设树深度上限，隐藏文件和符号链接不列。找不到或无法访问的项目在行内提示，可刷新或移除。
- 复用现有 shadcn 对话框、菜单、输入框和文件行样式，新增软件内文件夹浏览：主目录、macOS `/Volumes`、Windows 盘符和最近选过的项目；添加已有项目、新建文件夹并加入清单、确认后移除项目均不使用系统文件选择窗口，移除不删除磁盘文件。
- 新增 `ResearchWorkspace.ts`，持久化到应用数据目录的 `research-workspaces.json`：保存工作区名称、项目清单、最近项目和各项目的白板会话。第一次仅加入当前研究文件夹；结构包含工作区 ID 与工作区数组，不新增设置项。审查后桌面端改为固定文件的 Rust 读写命令，保持原 JSON 格式，区分缺失、损坏和读取失败，用文件锁、旧值校验及原子替换防止并发覆盖或半写文件。
- 侧栏通过事件交给 `ResearchSession` 切项目。先校验目标，再逐个处理白板和 Markdown 的保存、放弃或取消；保留旧标签，目标白板全部加载成功才显示目标标签并提交切换。取消、保存/加载失败、移除清单写盘失败会恢复原项目、标签内容、布局、焦点和会话。跨项目 `.prg` 打开、拖放都先切项目，不作为临时白板；其他项目的 Markdown/PDF 直接在软件内打开。重命名和删除其他项目文件时先切项目，再沿用原有引用更新及回收站逻辑。
- 保留文件右键菜单、系统打开、拖文件到画布、已打开标记和当前项目搜索；搜索使用原有深度及条数限制，并可搜索 Word、Excel 等其他文件，AI/卡片的原有扫描默认不变。中英文界面的 `.prg` 统一称「白板」，研究文件夹称「当前项目」，繁体由同步命令生成。
- Rust 新增只授权而不切换的 `authorize_research_project`，与 `set_research_root` 共用目录授权代码，仅登记用户选中的项目及其路径别名；移除当前项目时可清空研究根目录。未修改 capabilities，未增加依赖。
- 测试覆盖清单迁移与重载、失败重试、创建重名保护、隐藏文件、深层目录、Windows/UNC 路径、软件内浏览、只授权选中项目、跨项目打开与拖放、移除确认、保存取消/冲突及会话恢复。Rust 增加授权路径别名不扩展到父目录的回归测试。
- 同日严格审查修正：切项目与关窗口互斥；后台目录登记串行，回滚只能恢复本次进程已登记的根目录，磁盘临时失联也不会阻止恢复。确认后再次编辑会取消切换；第一次选择项目保留草稿供拖放继续使用。切换中的草稿保存使用软件内命名并拒绝覆盖同名文件，不再弹系统保存窗口。
- 系统拖放、粘贴及其他打开入口也识别清单中的项目；最近文件在切换成功后才更新。修正 `/` 与空路径混淆、POSIX 大小写项目去重，并验证授权路径别名确实指向选中的目录。
- 大目录每次显示 200 项，可继续显示；一个磁盘读取失败不再挡住其他浏览起点。浏览器增加完整路径输入，未映射盘符的 UNC 共享也可进入；浏览本身仍不授权，只有明确选择才加入项目。清单错误独立展示，不因搜索而被清除。

### 32. PDF 阅读缩放手势与快捷键（2026-11-10）

- PDF 阅读区接入 Ctrl/Cmd 滚轮和带小数增量的触控板捏合，按帧合并连续事件，保留不足 1% 的缩放余量。通过 pdf.js 的鼠标锚点缩放保持指向位置，修正嵌套阅读区的坐标偏移；150 毫秒内复用画面，停止手势后再精绘。
- Cmd/Ctrl 加 `+`、`=`、`-`、`0` 在当前 PDF 中缩放或恢复 100%；工具栏和手势统一限制在 25%～400%，比例与标签记忆同步。消费缩放事件，阻止 WebView 整体缩放、滚动及全局白板快捷键；普通滚动和其他输入保持原行为，关闭标签清除监听与待执行帧。
- 测试覆盖两种修饰键、三种滚轮单位、小数捏合、连续输入合帧、嵌套坐标、边界、键盘、全局事件隔离、关闭清理及工具栏同步。

### 33. PDF 打开时的范围读取开销（2026-11-10）

- 扩展 `PdfRangeSamples.test.ts`，用真实 pdf.js、已有 Node canvas 和五份只读样本分别测库/worker 初始化、文档解析、首页栅格化、限量文字提取；记录每次范围请求和底层 seek/read 的字节数及往返耗时，支持重复测量与显式标注的 IPC 延迟模拟。Node 使用同线程 fake worker，不能代表 WKWebView worker、文字层 DOM、IPC 或屏幕绘制耗时；当前阅读页没有启动缩略图、大纲或摘录任务。
- 单块从 64 KiB 调整为 256 KiB，保留禁止预取、范围读取、权限检查和生命周期。相邻读取直接沿用句柄位置，失败后强制重新 seek，短读、乱序请求、关闭与取消仍有保护。
- 五份样本首页底层调用数依次从 16/11/37/16/8 降为 8/6/21/10/4；三轮 Node 本地读中位数变化不大，主要时间在栅格化。每次 seek/read 人为加入 3 毫秒的对照中，首页中位数从 100/90/194/101/97 毫秒降为 65/67/143/73/77 毫秒。这是 IPC 敏感性模拟，不是应用实测。
- 取舍：更大的范围会多读邻近数据；`main.pdf` 首页由 1.32 MB 增至 3.29 MB，两份不足 1 MB 的论文会读完整份。也比较过 128 KiB，调用数下降较少。新增连续读取、失败后的游标恢复、小文件和合并大范围的测试。

### 34. 本机 AI 会话恢复与回退提示（2026-11-10）

- 检查本分支的项目目录、白板恢复与存储键改动：AI 仍按白板 `workbench.id` 查找聊天记录，再把同程序的 ACP 会话号交给 `session/load`；新增 POSIX/Windows 路径改名后保持绑定的测试。
- 用实际 `LocalAgentConnection` 和完整 `LocalAgentTransport` 连接真实 Claude 转接器，只允许 initialize/load，不允许创建或发送；原会话 `11ebbc7f…` 均可载入，完整准备改前约 577 毫秒、改后约 575 毫秒，原 JSONL 哈希不变。探针只在存储副本中指定原会话号，未覆盖开发版后来保存的新绑定。历史那次载入错误已被旧 catch 丢弃，无法反推出当时失败的触发条件。
- 修复可重现的关闭/热重载竞态：旧 transport 已被取消时，迟到的打开结果仍会覆盖磁盘绑定。现在在载入前、载入后、写队列真正落盘前检查取消；已关闭的连接也不再请求新会话。
- 普通载入失败和不支持载入仍可新开后备，但返回并持久化失败原因、原会话号及当时目录；输入框上方用现有 Alert 显示「没接上上次的对话、已新开」和实际原因。提示随聊天切换，重启载入后备时仍保留。登录/断连错误继续走原错误提示，不伪装为可恢复的失败。
- 新增重启后首条 `/compact` 指向原会话且不拼历史、取消后禁止覆盖、排队写入取消、失败提示跨切换/保存/重启、无效存储字段，以及中英文界面提示测试；繁体由同步命令生成。没有改写或删除已有 Claude 会话文件，也没有向真实模型发送消息。

### 35. PDF 与本机 AI 会话恢复复审（2026-11-10）

- PDF 缩放快捷键改在阅读区内监听；点击页面或用 Tab 聚焦后生效，不抢侧栏、弹窗和其他分屏的按键。保留普通滚动、鼠标锚点换算、按帧合并及 pdf.js 延迟精绘；切标签与关闭时释放监听和待执行帧。
- 保持 256 KiB 范围读取实现，补充块边界、文件末尾、短读、底层游标已移动后的失败重试，以及 seek/read 挂起时立即关闭且不继续排队读取的测试。
- 恢复失败提示使用本地化原因，不再展示或新存原始错误 JSON、路径等诊断数据；旧格式读取时过滤这些字段。提示按聊天、按程序保留，用户点「知道了」后持久清除，新的恢复失败仍会再次提示。清除失败有可见提示。
- 同一聊天分别保留 Codex、Claude Code 的外部会话绑定，兼容并迁移旧单程序格式，切换程序再返回不会丢失原会话。取消若发生在存储 IPC 已开始之后，写队列会恢复原记录，再允许后续读写继续。
- 载入期间隐藏上一聊天的恢复提示与控制项，禁止修改尚未载入的会话模式或模型；上下文弹层、斜杠命令继续排在载入之后。复制上下文失败只在本次连接中新建且尚未发消息的会话明确不存在时使用临时空会话，其他错误交给弹层显示，不再伪造已有会话的上下文用量。
- 增加上述竞态、格式迁移、按程序恢复、提示生命周期、中英文文案与命令顺序回归测试；未增加依赖，未修改 Rust、权限配置或真实 AI 对话记录。

### 36. EmbedPDF 离线阅读器（2026-11-10）

- PDF 阅读标签由 pdf.js legacy viewer 换为 EmbedPDF 2.15.1 headless；界面独立放在 `PdfView.tsx`，沿用原有文档标签、去重、关闭和系统打开入口。画布 PDF 卡片、AI 摘录及 `PdfDocument.ts` 的 pdf.js 范围读取保持不变。
- 新增可收起的缩略图、大纲和批注占位侧栏；工具栏提供页码、跳页、整页/宽度自适应、实际大小、25%～400% 缩放、文字复制及全文检索。搜索显示结果计数、页面高亮，支持 Enter/Shift+Enter、Esc；保留阅读区内鼠标锚点滚轮、键盘和 WebKit 捏合手势，深浅主题复用现有组件与配色。
- 页面使用虚拟滚动、低分辨率底图和可见区域瓦片精绘，保留 PDF 原有批注与表单的只读外观。文字选择与复制遵守文档权限；本轮没有批注编辑、撤销或 PDF 写回。
- PDFium 仅在本地 Vite worker 中运行，WASM 使用本地资源。核实 2.15.1 只能完整缓冲区打开，因此通过已有 scoped 文件句柄、256 KiB 底层读取拼成整份数据，再 transfer 给 worker；标签切换和关闭直接终止 worker，打开、渲染和异常有期限、提示与重试，恢复数值缩放时等待视口尺寸就绪。
- 禁用 EmbedPDF 的默认 CDN 字体配置。样本发现未嵌入 STSong 时会缺中文字，改为仅按需复用程序原有的 `NotoSansSC-Regular.otf`（8,331,336 字节），字体读取失败显式通知界面。没有新增字体资产或引入约 40 MB 的备用字体包，没有修改依赖、权限配置或 Rust。
- 新增 worker 生命周期、离线资产白名单、文件取消/关闭、导航、真实插件搜索高亮、跨行拖选与复制、手势和标签恢复测试。五份只读样本各测三轮首页、翻页、放大和内存，并比较旧 pdf.js 测量；Node 数据不代表 WebView 启动、IPC 和实际屏幕绘制。中英文文案已同步，繁体由脚本生成。

### 37. EmbedPDF 阅读器第 1 步审查修复（2026-11-10）

- 完整读取前校验文件大小，超过 128 MiB 时停止并提示使用系统程序打开，避免直接分配超大 PDF 缓冲区；打开取消后迟到的句柄清理错误仍会提示。
- 修复上游 worker 忽略取消请求、主线程保留已取消任务及消息发送异常被吞掉的问题。搜索和渲染的取消传到实际任务队列，读取器 worker 只接受阅读所需的方法，不接受 URL 打开、脚本或写入方法。
- 补正文链接和大纲外部链接：文内目标跳页，HTTP(S) 链接仅在点击时交给系统浏览器；文件、启动程序及脚本链接不可交互。读取和显示已有链接不启用批注编辑，不写 PDF。
- 通过父级捕获图片事件观察绘制，保留 EmbedPDF 自己的对象 URL 释放回调；瓦片及缩略图解码失败显示错误与重试。搜索快捷键限制在正文与搜索栏。
- 增加超限文件、取消队列、迟到回调、搜索竞态、链接安全、反复开关回收、缩放恢复、缩略图导航及 PDF 并发去重测试；同步中英文和自动生成繁体文案。保持本地 WASM、worker 与按需备用字体配置，没有改动依赖、Rust、权限或卡片的 pdf.js 实现。

### 38. Zotero 式 PDF 批注（2026-11-10）

- 阅读器新增高亮、下划线、便签、文字框、图片区域、手绘和局部橡皮擦，使用核对过的 Zotero 八色；选区旁提供颜色、标注类型、复制和加备注菜单。侧栏从占位改为批注卡片，支持跳转、备注、标签、颜色、删除及文字/颜色筛选，复用现有 shadcn 组件与深浅主题。
- 批注使用 Zotero 的字段、PDF 用户坐标、三位小数精度、对象标签、八字符 ID 和 `页|字符偏移|上边距` 排序键；跨相邻页使用 `nextPageRects`。原 PDF 的已有批注仍由 PDFium 渲染，侧栏标为外部只读批注，不混入新批注 JSON。只参考 Zotero 数据与行为，没有复制 AGPL 代码。
- 项目批注存入 `.workbench/annotations/<PDF 相对路径>.json`，项目外使用应用数据目录下的规范化路径 SHA-256；新增 Rust 命令只接受已授权项目键、受限相对 PDF 名、回收站条目键或外部路径哈希。写入使用同目录临时文件、锁、内容与时间修订检查及原子替换，拒绝目录逃逸、符号链接和目标覆盖，不扩大原有文件权限或 capabilities。
- 接入改名、回收站及恢复事务；批注移动失败时保留原 PDF、回退引用与批注路径，打开的 PDF 标签跟随新路径。支持 500 毫秒自动保存、显式保存、冲突提示、重新载入和关闭前保存/放弃；撤销重做保留在标签中，切标签后仍可用，文本输入框沿用系统撤销。
- 新增格式、坐标、排序、JSON 冲突、改名/回收站、真实 PDFium 旋转裁切页和组件交互测试；重测指定五份离线样本及 1000 条批注的模型耗时和内存。保持第 1 步 worker 的只读方法白名单、已有本地字体和卡片的 pdf.js 实现，没有新增或变更依赖，没有运行构建。

### 39. PDF 批注审查修复（2026-11-10）

- 目录访问改为持有目录句柄：Unix 使用相对句柄的文件操作，Windows 拒绝 reparse point 并在操作期间禁止目录改名，防止路径检查后的符号链接替换；补全设备名、路径长度和 Rust 端批注结构校验，损坏数组不覆盖，临时文件创建失败不清理他人的文件，Unix 原子发布后同步父目录。
- 回收站批注统一写入 `.workbench/annotations/.trash/<条目 ID>.json`，旧位置只读迁移并保留恢复副本；重新打开回收站 PDF 使用同一份批注。恢复 PDF 的清理失败可回退重试，批注回滚失败后阻止继续向错误位置保存；授权等待期间切换项目也保持原 PDF 的存储位置。
- 创建批注、选区摘录及擦除的异步操作跟随文档标签，切标签时延后释放引擎，保存和关闭等待操作完成。首次创建时通过已有 pdf.js 范围读取器只读取页标签元数据并释放，缓存罗马数字及自定义标签；阅读渲染仍用 EmbedPDF。
- 修正 CropBox 超出 MediaBox 时引擎的坐标原点，补充四种旋转和不同页框尺寸的真实引擎测试；统一手绘线宽、文字字号和擦除半径的 PDF 单位换算，避免大量导入矩形的边界计算触发参数栈溢出。
- 增加目录替换、损坏记录、旧回收站迁移、恢复失败、未完成批注切换/关闭、页标签和离线元数据测试。没有变更依赖或 capabilities；Zotero 字符偏移仍依赖 PDFium 字符顺序，不能承诺与 Zotero 逐值相等，具体影响写入仓库外审查报告。

### 40. PDF 高亮样子、选区颜色、文档时面板停靠（2026-11-10）

- `app/src/core/research/PdfAnnotationUI.tsx`：高亮改为整条批注一层统一上色，透明度加在整层上（行与行重叠处不再叠深），每行上下放宽一点连成一片，不描边；选中时只是颜色稍深（不再画外框），悬停稍加深。点页面空白处或按 Esc 取消选中（点批注本身、侧栏卡片、工具栏不取消）。下划线、便签等其他类型不变。
- `app/src/core/research/PdfView.tsx`：选中文字的底色改为半透明浅蓝（`rgba(0, 122, 255, 0.2)`），原来是 EmbedPDF 默认的深蓝。
- `app/src/components/docked-area.tsx`：编辑区某一组显示的不是白板（Markdown、PDF 等）时，这组内容给左边竖栏和固定住的左右面板让出位置，切换时 0.2 秒平滑滑开；白板组照旧铺满、面板浮在上面，画布尺寸不变。临时弹出的面板仍盖在上面。
- `app/vite.config.ts`：开发版启动时预先打包 EmbedPDF，第一次打开 PDF 时不再整页刷新（开发版专用）。

### 41. 本文件

- `CHANGES-research-workbench.md`（新增）

### 42. 文献阅读后台第 A 步（2026-11-10）

- 新增 `Translate.ts`：通过已有 Tauri HTTP 调用 Google/Bing 网页翻译，首选失败时自动互换；AI 模式复用现有模型配置、供应商适配和自定义请求头。按中文占比决定翻译方向，清理 PDF 断行，提供单词读音与词性释义、300 条内存缓存、取消和稳定错误代码。新增 `translateService` 设置，放在 AI 页的翻译分组；中英文文案及自动生成繁体同步。
- 新增 `ReadingContext.ts`：按当前文档标签提供路径、标题、PDF 页码与选中文字。Markdown 原文/预览和 PDF 翻页/选区接入，切回白板、取消选区和关闭时清理；AI 面板取得焦点时保留阅读目标。自带 AI 与 ACP 每轮发送时取上下文快照，界面用户气泡保持原文，斜杠命令仍原样发送。
- `askAiAboutSelection` 打开已有 AI 面板，将带标题/页码的引用追加到输入框末尾并定位光标，不自动发送。文档激活时 AI 面板沿用最近仍打开的白板会话，避免原来的“未打开白板”占位挡住阅读提问；不改界面样式。
- 新增只读工具 `read_pdf_text`、`search_pdf`，同时列给自带 AI 和 MCP。复用本地 EmbedPDF worker、文件读取上限及释放机制；一次读取最多 10 页、合计 20000 字符，返回截断位置；搜索返回最多 50 条页码与上下文。检查已打开 PDF 或已登记项目路径、拒绝项目内符号链接越界，遵守 PDF 复制权限，错误返回代码。MCP 仍使用现有 workspace 路由，PDF 工具需桌面端打开白板；没有放宽 capabilities 或文件访问范围。
- 增加翻译回退/词典/缓存/取消、阅读上下文切换、选区草稿、AI 消息不被上下文改写，以及 PDF 权限/页数/截断/搜索/释放测试；真实 PDFium 测试使用代码内生成的微型 PDF，不依赖仓库外文献。未做 B/C 步、文献库独立路径登记、阅读样式或 OCR；文献库 PDF 目前通过已打开文档或已登记项目访问。没有安装依赖、构建或修改只读参考库。

### 43. 文献库读写后台第 B 步（2026-11-10）

- 新增 `Library.ts` 和 `LibraryFormat.ts`，读取库目录中的 `.litlib` 及 `条目/<key>/<key>.md`，沿用插件的字段顺序、中文阅读状态、`deleted` 回收站标记、分类层级、附件命名和研究笔记模板。加载只消费开头的 YAML，最多并发读取 8 篇；坏条目在快照的 `errors` 中单独列出，其余条目继续加载。
- 更新只替换指定的 YAML 字段，未知字段的原始写法、注释、BOM、换行以及正文原始字节保持不变；同目录临时文件写完后改名，写入前复核磁盘内容，冲突或失败保留原文件。PDF 导入复制到临时条目目录，笔记和附件齐全后才发布；重名 key 追加字母，不覆盖已有条目。
- 提供搜索、分类及子分类筛选、多标签交集、阅读状态和回收站筛选，以及五种排序和计数接口。分类改名、删除同时处理子分类和回收站条目，不删除文献文件；存在坏条目时先拒绝批量改分类。多文件写入失败时尝试回退已完成的条目，回退也检查磁盘内容；遇到外部修改无法回退时明确返回部分完成错误。
- 新增默认空的 `literatureLibraryPath` 设置，沿用研究文件夹的目录授权命令，只操作设置所指向的库；校验 Windows/macOS 路径、危险文件名及库内符号链接，没有扩大 capabilities。设置放在现有文件夹页，中英文文案及自动生成繁体同步，没有调整阅读界面或样式。
- `useLibrary` 接入已有 `fs:allow-watch`，合并事件并只重读受影响的条目，支持手动刷新、错误状态和释放监听。当前 Rust 文件插件未开启 `watch`，离线检查确认缺少 `notify`，因此没有启用这个需要补依赖的功能；现有环境会返回 `library.watchUnavailable`，需手动刷新。遵守“不安装”约束，没有修改依赖清单或锁文件。
- 新增格式往返、正文与未知字段保真、坏 YAML 隔离、并发上限、保存冲突与失败、PDF 导入、回收站、分类、查询计数、路径边界和监听生命周期测试，夹具均在仓库内代码或测试临时目录生成。没有修改 A/C 步、联网功能或只读参考文献库。

### 44. 文献阅读后台第 C 步（2026-11-11）

- 新增 `ReadingTheme.ts`，提供 default、obsidian、notion 三套预设、用户覆盖合并和现有 `reading.css` 所需的 CSS 变量及单位；未指定的字体不输出变量，保留样式后备。`readingTheme` 接入现有设置校验、持久化和监听，变量挂在 Markdown 文档编辑与预览的共同容器，AI 对话不受阅读外观设置影响。
- 设置新增「阅读与文献」页，将划词翻译服务、文献库路径移到这里，并接入已有的阅读外观子页面。补齐中英文入口和错误提示，繁体通过现有 OpenCC 脚本生成；没有修改 `reading.css` 或 `ReadingThemePage.tsx` 的样式和布局。
- Markdown 预览增加 Obsidian 提示框、默认标题、对应 Lucide 图标及鼠标/键盘折叠。双链和嵌入仅在传入文档路径时启用；代码、数学公式、转义文字和已有 Markdown 链接保持原来的解析方式，折叠只保存在组件状态中，不写回笔记。
- 新增 `DocumentLinks.ts`，同目录优先，再按项目根目录路径或文件名查找；只查当前文档所属项目或设置中的文献库，沿用原有目录登记与路径检查，拒绝网络地址、目录逃逸、隐藏路径和符号链接。单次预览共享目录读取，点击时重新检查；未找到的链接标为 `is-unresolved` 并显示提示，读取失败另行提示。文献库只额外导出已有授权函数，没有扩大文件权限。
- 双链使用现有文档标签打开，支持新标签和已有标签的标题跳转，并可展开标题所在的折叠提示框。嵌入图片复用 `DocumentImage` 的本地读取与对象 URL 生命周期，支持宽度；嵌入 Markdown 只显示链接。新增主题保存/重载、提示框/图标/折叠、查找优先级、Windows/UNC/目录别名、路径边界、图片释放、标题跳转及 BOM/CRLF 原文保真回归测试；没有新增依赖、联网、构建或改动只读参考库。

### 45. 文献库、划词翻译和阅读外观的界面，以及三步后台的审查修改（2026-11-11）

- `app/src/sub/FileManagerWindow.tsx`：文件栏照 Obsidian 改样子。按扩展名和常见文件夹名（`assets`、`data`、`src`、文献、笔记等）自动配图标；子层级前加竖着的缩进线，文件和同层文件夹的图标对齐；选中改为浅灰圆角底；折叠箭头更轻；项目行的「更多」按钮鼠标停住时才出现。文件后缀照常显示。
- `app/src/core/research/DocumentView.tsx`、`app/src/css/reading.css`（新增）、`app/src/assets/fonts/`（新增 Inter、JetBrains Mono 及其 OFL 许可证）：
  - Markdown 页可切「编辑 / 对照 / 阅读」，选择记在本机；
  - 排版和提示框配色照用户 Obsidian 的 Minimal 主题和几个 CSS 片段：标题阶梯、表格、图注、代码块；
  - 预览里选中文字，弹出「翻译 / 问 AI / 复制」。
- `app/src/core/research/TranslateCard.tsx`（新增）、`PdfAnnotationUI.tsx`、`PdfView.tsx`：PDF 选区菜单加「翻译」「问 AI」。翻译卡片可以拖动，单词显示音标和释义，可复制译文，可「高亮并把译文写进批注」，带「选中即译」开关。PDF 不允许复制内容时不给这两个按钮。
- `app/src/core/research/LibraryTab.tsx`、`LibraryView.tsx`（新增）、`app/src/components/activity-rail.tsx`：左侧竖栏加「文献库」，打开一个文献库标签页，三栏照用户 Obsidian 文献库插件：
  - 左栏：分类树、未分类、回收站、标签筛选；
  - 中栏：搜索、可排序的列表、附件展开、右键菜单；
  - 右栏：可编辑的信息、阅读状态、分类和标签。
  - 选文件夹、导入 PDF 都用程序自带的浏览器，不弹系统窗口（`ResearchFolderBrowser.tsx` 加「只挑一个文件夹 / PDF」模式）。
- `app/src/sub/SettingsWindow/ReadingThemePage.tsx`（新增）：「阅读外观」页，三套预设带样张，可调字号、行高、阅读宽度、正文和代码字体，带实时预览。
- 审查修改：
  - `Translate.ts`：AI 翻译单词少给音标时照样返回译文，原来会判失败。
  - `Library.ts`：B 步写的文件监听改为「切回窗口、鼠标移进文献库时比对修改时间，只重读变了的条目」，另加「整个重读」，不需要开文件插件的 `watch` 功能，也不补依赖。新增 `createLibrary`，在没有 `.litlib` 的文件夹里新建空文献库。文献库错误文案统一放到 `library.errors` 下。
  - `components/ui/markdown.tsx`：双链组件只随文档路径重建，边打字边预览时不再反复去磁盘上找链接目标。
  - `DocumentLinks.ts`：按文件名全项目找笔记时最多翻 3000 个文件夹。
- `CLAUDE.md`：写明划词翻译默认调 Google、Bing 是用户定的例外。

### 46. 文献库页开错位置、路径显示乱码（2026-11-11）

- `app/src/core/research/LibraryTab.tsx`：文献库标签带上 `labweave:library` 这个 uri，算作资源标签。和白板、文档一样总是开在中间主区域，不会被塞进当时选中的侧栏。
- `app/src/core/research/LibraryView.tsx`：文案插值关掉 i18next 自己的转义（React 显示时已经转义），路径里的 `/` 不再显示成 `&#x2F;`。「不是文献库」提示里的长路径自动换行，按钮放不下时也换行。

### 47. Markdown 编辑器照 Obsidian：笔记属性表、实时预览、源码模式（2026-11-11）

- 依赖：新增 CodeMirror 6（`@codemirror/state`、`view`、`commands`、`language`、`lang-markdown`、`search`，`@lezer/highlight`、`@lezer/markdown`，MIT 许可）；`app/vite.config.ts` 在开发版里预先打包它们。
- `app/src/core/research/NoteProperties.tsx`（新增）：
  - 笔记开头 `---` 之间的属性显示成表格，按值的类型配图标：文字、列表、标签、数字、日期、勾选、网址；
  - 可以直接改、加一项、删一项；
  - 写回时只替换改动的那一项，其他行的写法、注释、引号和 CRLF 都不动；
  - 格式坏了就按原文显示，并给出提示。
- `app/src/core/research/MarkdownEditor.tsx`、`MarkdownLivePreview.tsx`（新增）：
  - 基于 CodeMirror 6 的编辑器，有「实时预览」和「源码模式」两种，原文不会被编辑器改写。
  - 开头的 `---` 区块按 Obsidian 规则当成属性块，不会被误认成标题。
  - 实时预览中，光标所在的地方露出原文，其他地方显示成排好版的样子，包括：
    - 标题、加粗斜体删除线、行内代码、链接、双链；
    - 列表圆点和勾选框，勾选框可以点；
    - 引用、分隔线、代码块底色；
    - 图片和 `![[图片]]`（和阅读模式一样按文件名找）；
    - 行内和整行公式（KaTeX）；
    - 提示框和表格：光标不在里面时用阅读模式同一个组件画出来；
    - 属性表。
- `app/src/core/research/DocumentView.tsx`：
  - 去掉「编辑 / 对照 / 阅读」三段切换，改成照 Obsidian 的做法：右上角书本图标切「阅读 / 编辑」，Cmd/Ctrl+E 也能切；「…」菜单里选阅读视图、实时预览、源码模式，「重新读取」也挪进这个菜单。选择记在本机，默认是实时预览。
  - 阅读模式顶上显示属性表，大标题去掉 `.md`。
- `app/src/css/reading.css`：属性表和编辑器的样式。

### 48. 代码块上色、表格逐格编辑、照 Obsidian 的窗口排法（2026-11-11）

- 依赖：新增 `@codemirror/language-data`（MIT），各语言包在代码块里用到时才加载；`app/vite.config.ts` 在开发版里预先打包。
- `app/src/core/research/CodeHighlight.tsx`（新增）：代码块按开头写的语言上色，编辑器和阅读模式共用一套颜色（深浅色各一套），`matlab` 按 Octave 认。
- `app/src/core/research/MarkdownTable.tsx`（新增）：实时预览里的表格（正文里的，不在引用或列表里）一直显示成表格：
  - 点哪格改哪格，改一格只重写那一行；
  - Tab / Shift+Tab 左右跳格，回车和上下方向键上下跳，到最后一格自动加一行，Esc 回到正文；
  - 撤销、重做走编辑器自己的历史；
  - 右键插入、删除行列，改对齐；表格右边和下边悬停出现「+」；
  - 输入法选词时的回车和方向键不当成跳格。
- `app/src/core/research/MarkdownLivePreview.tsx`：接上表格编辑；整块小部件拿得到自己的 DOM，改动时按当时的位置找表格。
- `app/src/core/research/DocumentView.tsx`：标题栏改成一行：中间「所在文件夹 / 文件名」，右边阅读/编辑切换和「…」。「保存」（⌘S）和「用系统程序打开」收进「…」，不再单独占一行。
- `app/src/components/tab-context-menu.tsx`：Markdown 和 PDF 标签的右键菜单加「保存」和「用系统程序打开」。
- 窗口排法：
  - `app/src/components/activity-rail.tsx`：竖栏按钮从 32px 改成 28px。新增 `dockedChromeAtom`：主区域没有白板露在外面时（笔记、PDF、文献库、欢迎页），竖栏改成贴着左边的一整条，设置放到最下面。
  - `app/src/components/docked-area.tsx`：这种时候顶上画一条标签栏（空白处能拖动窗口、双击放大），左右侧栏贴着竖栏和窗口边、用细线隔开，正文让开它们；不显示右下角的圆按钮。打开白板时照旧是浮着的样子。
  - `app/src/ProjectTabs.tsx`：标签多一种「标签栏」样式，当前标签和下面的正文连成一片。
  - `app/src/App.tsx`：右上角的深浅色按钮在标签栏里不再带浮起的边框。

### 49. 长笔记选中和滚动卡、部分公式不显示、贴边配色（2026-11-11）

- `app/src/css/reading.css`：
  - Mac 的网页引擎跨段落选中时，会把段落之间、正文两侧的空白也涂成选中色。只装别的块、自己不放字的容器（正文外框、提示框、列表、表格、编辑器外层等）选中色设成透明，只有文字那几行上色。
  - 阅读模式里正文的每个顶层块加 `content-visibility: auto`：屏幕外的先不排版、不绘制，画过的记住高度。
- `app/src/core/research/ReadingContext.ts`：Markdown 选区变化时，停手 150ms 再取选中的文字交给 AI，拖动过程中不再每次都取整段。
- `app/src/core/research/ObsidianMarkdown.tsx`：新增 `katexCompatible` 和 `rehypeMathCompat`。上下标直接跟 `\max`、`\min`、`\sup`、`\lim`、`\log` 这类运算符时（如 `h_\max`，Obsidian 的 MathJax 认这种写法），交给 KaTeX 之前补上花括号，不再显示成红字。阅读模式（`components/ui/markdown.tsx`）和实时预览的公式都走这一步。
- `app/src/core/research/MarkdownLivePreview.tsx`：
  - 整块小部件（提示框、表格、公式块、图片）滚出视野后留着，每个编辑器最多 150 个，滚回来直接用，不再重新排版。
  - 用 `ResizeObserver` 在小部件自己变高（图片读完等）时通知编辑器重新量高度，并记住高度作为下次的估计值。
  - 编辑器关闭或切到源码模式时全部卸载。
- `app/src/core/research/DocumentView.tsx`：笔记里的图片 `decoding="async"`，在后台解码。
- `app/src/components/activity-rail.tsx`、`docked-area.tsx`、`app/src/ProjectTabs.tsx`：贴边排法的竖栏、标签栏、侧栏底色改成和画布时一样的纯白。

### 50. 阅读排版照用户 Obsidian 重写，长笔记不再卡（2026-11-11）

- 在系统 WebKit 里实测长笔记（`Bastek2024Physics.md`，渲染后 1.2 万个元素）：
  - 整篇样式重算原来要 590ms，主要花在 Tailwind 排版插件 `prose` 的选择器上（每条都要往上翻所有祖先找 `not-prose`）；
  - 上一节加的 `content-visibility` 让选中要 257ms、选中后点别处要 433ms。
  - 改完后：样式重算 125ms，选中和点别处都是 0ms，元素少了 26%。
- `app/src/components/ui/markdown.tsx`：
  - 文档（笔记、文献）不再用 `prose`，改用 `markdown-body`，排版全在 `reading.css`；AI 对话照旧。
  - KaTeX 只输出看得见的 HTML，不再附隐藏的 MathML。
- `app/src/core/research/ObsidianMarkdown.tsx`：新增 `rehypeReadingLayout`，照用户 Obsidian 里自己写的「间距同步」插件：
  - 每一块、每个列表项按源码里上面空了几行标 `data-blank`；
  - 「标题 + 一个空行 + 标题」的第二个标题标 `data-after-heading`；
  - 整行公式外面包一层 `math-block` 以保留标记；
  - 图注标成 `reading-caption`，CSS 里不用 `:has()`。
- `app/src/css/reading.css`：整体重写，数值取自用户的 Obsidian（Minimal 设置，blog-style、headings、inline-title、tables、image-caption、center-images 片段，间距同步插件）：
  - 正文 16px、行高 1.8、宽 50rem；一个空行 16px，标题上方多 14px，引用里一个空行半个字高；
  - 标题字号 1.6 / 1.4 / 1.25 / 1.15 / 1.08 / 1.02 倍，文件名标题 2.1 倍；
  - 粗体底部浅蓝荧光笔；链接蓝字细下划线；行内代码细边框；代码块、引用浅灰底；
  - 提示框改成博客卡片样式和配色；表格默认居中。
  - 去掉 `content-visibility`、`text-rendering: optimizeLegibility` 和字形特性设置。
- `app/src/core/research/MarkdownLivePreview.tsx`、`MarkdownEditor.tsx`：实时预览里空行标 `cm-lp-blank`（16px 高），引用里只有 `>` 的行标 `cm-lp-blank-inner`（半个字高），「标题 + 空行 + 标题」的第二个标题标 `cm-lp-h-after`；粗体加荧光笔。两种模式的间距一样。
- `app/src/core/research/DocumentView.tsx`：没写宽度的图片和用户的 Obsidian 一样按原图一半显示（SVG 除外）。
- `app/src/core/research/ReadingTheme.ts`：
  - 默认预设改成用户 Obsidian 的数值：16px、1.8、50rem，标题阶梯和 headings 片段一样，表格居中；
  - 「照我的 Obsidian」在此基础上把标题换成抖音美好体（程序不带，电脑上装了才有）。

### 51. 选中只给文字上色、点空白处立刻取消选中、文字不再发虚、公式字体统一（2026-11-11）

- `app/src/css/index.css`：最外层给每个元素都设的规则去掉 `-webkit-font-smoothing: antialiased`（以及无效的 `font-antialiasing`、Firefox 专用的 grayscale），整个程序用系统默认的文字渲染，Mac 上字不再发虚发浅。
- `app/src/css/reading.css`：
  - 最外层那条规则给每个元素都设了不能选字、系统字体、箭头光标。现在阅读区（`.reading-scroll` 和 `.reading-view` 里面）改为能选字、字体跟着上一层走、文字上用 I 形光标，用 `:where` 不加优先级。这样点两侧空白处选区会立刻消失，Inter 正文字体也真正生效了。
  - 公式（`.katex` 里面）字体跟着 KaTeX 走。原来正体希腊字母、数字、括号、等号会被换成系统字体，和斜体字母不是一套。
  - 选中改用自定义高亮 `::highlight(reading-selection)`：阅读区里原生选区设成透明（只在支持自定义高亮的引擎里），只给文字上色，和 Obsidian（Chrome 内核）一样，不再把段落间和正文两侧的空白涂满。输入框里的选区照旧。
  - 公式从 KaTeX 默认的正文 1.21 倍改成 1.05 倍，和 Obsidian 差不多大。
  - 去掉阅读区单独设的 `antialiased`。
- `app/src/core/research/DocumentView.tsx`：新增 `watchReadingSelection`，选区落在阅读区里时放进 `reading-selection` 高亮，几篇文档同时开着也只挂一个监听；文章去掉 `[&_*]:select-text`（改由 CSS 处理）。
- 在系统 WebKit 里按帧实测：选中一大段、清掉选区、滚动都在一帧内画完；整篇样式重算 120ms。

### 52. 实时预览间距、公式编辑照 Obsidian、松手才展开、快速滚动、图片菜单、文件栏两个按钮、大纲面板（2026-11-11）

- `app/src/css/reading.css`：
  - 编辑器里贴进来的排好版的块（提示框、表格、属性、公式）改为 `white-space: normal`。编辑器按原文保留换行，排好的内容里夹着的换行符原来被当成了空行，提示框里每两项之间多出一整行。
  - 公式原文的样式：`$`、`$$` 变浅，原文用等宽字，命令、字母、数字各一种颜色；`\,` 这类转义在公式里不再按 Markdown 转义上色。有序列表的序号用主色。
- `app/src/core/research/MarkdownLivePreview.tsx`：
  - 公式原文用 CodeMirror 自带的 LaTeX 分词（`@codemirror/legacy-modes` 的 `stexMath`，新加的依赖，MIT）上色；光标在整行公式里时，排好的公式留在原文下面；点排好的公式，把公式原文整段选中。
  - 按着鼠标拖选时排版不动，松开鼠标才把选中的地方露出原文（`pointerSelecting` 状态）。提示框首行的 `[!类型]` 露出时变浅。
  - 公式排版结果按原文缓存；快速滚动时公式离视野 300px 以内才排（`IntersectionObserver`），不在滚动时照常当场排；整行公式记住高度，没画到时按它估。React 画的块当场画完（`flushSync`），滚到眼前时不会空一帧。
- `app/src/core/research/DocumentView.tsx`、`DocumentTab.tsx`、`ReadingContext.ts`：
  - 文档标签新增图片（`kind: "image"`），双击图片在软件里打开，默认缩到放得下，点一下看原大小。
  - 笔记里的图片（两种写法）右键：在新标签页打开、在文件栏中显示、用系统程序打开、打开所在文件夹、复制图片、复制图片路径；⌘（Windows 上 Ctrl）点图片直接在新标签页打开。
  - 大纲点标题时跳过去（编辑模式移动光标并滚到那一行，阅读模式滚到那个标题）；滚动时记下读到哪个标题。
- `app/src/sub/FileManagerWindow.tsx`：搜索框右边加「定位当前打开的文件」（展开上面的文件夹，滚到它那一行）和「全部收起」；`FileManagerWindow.reveal(path)` 给图片菜单用。
- 新文件 `app/src/core/research/NoteHeadings.ts`、`NoteOutline.tsx`、`NoteOutlineTab.ts`：大纲面板，照 Obsidian 的样子：标题按层级缩进、能折叠、有竖线，当前读到的标题亮着，能搜、能全部收起或展开。竖栏加「大纲」按钮，默认放右侧栏，记住上次放的一边。
- 新文件 `app/src/core/research/SidePanelDrag.ts`，`TabWorkspace.dockToSide`、`ProjectTabs.tsx`、`docked-area.tsx`：侧栏面板（大纲、文件、AI）按住标题或标签拖到窗口另一边就换到那一侧，拖动时那一边亮一块。
- `app/src/components/activity-rail.tsx`：竖栏按钮的快捷键改为可选。
- 在系统 WebKit 里用真编辑器和一篇 987 行、460 多个公式的笔记实测快速滚动（每帧 150px）：超过 40ms 的帧从 18 个降到 11 个，九成的帧在 45ms 以内（原来 70ms）；剩下的时间主要花在公式的样式计算上。

### 53. ⌘W 关当前标签页，不再退出整个程序（2026-11-11）

- `app/src/components/native-macos-menu.tsx`：Tauri 默认菜单「窗口」里的「关闭窗口」（⌘W）会关掉唯一的主窗口，等于退出程序。科研菜单和完整菜单都把它换成「关闭标签页」（⌘W），只发 `pg-close-active-tab` 事件。
- `app/src/App.tsx`：收到这个事件就关当前标签页，走和标签栏 × 一样的流程（没保存的白板会问要不要保存，正在保存时提示稍后再关）；焦点在侧栏面板上时关主区域正在看的文件，侧栏面板不动；没有可关的标签页时什么也不做。
- 文案 `menu.items.closeTab`。

### 54. 点空白处选区的蓝色立刻消失；实时预览的表格能用鼠标拖选（2026-11-11）

- `app/src/core/research/DocumentView.tsx`：阅读区的选区高亮改成一直用同一个 `Highlight`，每次 `clear()` 再 `add()`。在系统 WebKit 里实测（截窗口取像素）：`CSS.highlights.delete()` 和用新的 `Highlight` 去 `set()` 都不触发重画，旧的蓝色要等别的东西引起重画才消失；`clear()` / `add()` 会马上重画。一万五千个元素的整篇选区，`clear()` 加 `add()` 约 5ms。
- `app/src/core/research/MarkdownTable.tsx`：格子不再按下鼠标就进编辑，改成松手（click）且没有选中文字时才进；按下时把焦点放到格子上。这样按着拖过几个格子是原生选字，和阅读模式一样能复制、弹出翻译 / 问 AI / 复制。实测：焦点在格子上时编辑器不会动表格里的选区，焦点留在编辑器上时下一次更新会把它收走。
- 顺带实测：987 行的笔记中间连续打字，每个字处理 4～5ms，没有掉帧。

### 55. 长笔记卡顿的根源（一条 Tailwind 规则）、词数字符数、文件栏新建笔记 / 文件夹 / 白板（2026-11-12）

- `app/src/App.tsx`：左上角菜单容器去掉 Tailwind「没有子元素时隐藏」的变体。它生成的那条带「空元素」伪类的嵌套规则，会让 WebKit 把页面上每个元素都记成「样式跟有没有子元素有关」，之后任何地方增删一个子元素，那一层下面的样式都整个重算。整个程序只有这一处用到。
  - 用程序里真的编辑器、焦点在编辑器上，打开一篇 980 行（76KB、近三百处公式）的笔记实测，去掉这条规则前后：快速滚动平均每帧 42ms → 18ms，超过 40ms 的帧 24 个 → 5 个（更快的滚动 20 个 → 1 个）；选中 20 行后松手 350ms → 170ms；取消选中 97ms → 42ms；点一下最慢 90ms → 24ms。
  - 开发版要重启才生效：Tailwind 在开发服务器运行期间只增不减，旧规则会一直留在样式表里。
- 新文件 `app/src/core/research/EmptyVariantGuard.test.ts`：`app/src` 下面出现这个变体或伪类（包括注释和文档，Tailwind 也会扫出来）就失败。
- `app/src/core/research/NoteProperties.tsx`、`DocumentView.tsx`：新增 `noteStats`，笔记右下角显示词数和字符数，照 Obsidian 的数法（汉字、假名一个字算一个词，字母数字连着的一串算一个词，字符数是正文长度，都不算笔记属性）。同一篇笔记和 Obsidian 对比：字符数一样，词数差 2。
- `app/src/core/research/ResearchFolder.ts`：新增 `createEntry`（在研究文件夹的某个文件夹里建空笔记或文件夹，不覆盖已有的）、`checkEntryName`；`createWorkspace` 多一个参数，可以建在子文件夹里。
- `app/src/sub/FileManagerWindow.tsx`：顶上的「+」改成菜单（新建笔记、新建白板、新建文件夹），建在选中的文件所在的文件夹里，没选就建在项目最外层；右键文件夹有同样三项，另有「在访达中显示」「复制路径」。建好以后文件栏定位到新建的那一项，笔记和白板直接打开。别的项目（不是当前项目）里的文件夹，这三项是灰的。

### 56. 阅读模式里选中、取消选中不再让整篇笔记重算样式（2026-11-12）

- `app/src/core/research/DocumentView.tsx`：选中文字后弹出的工具条和翻译卡片改放进一层一直存在的容器（`data-selection-layer`）。原来它们直接跟在正文后面，一出现、一消失，正文就不再是、又变回「最后一个子元素」；样式表里有不少不限定元素的「最后一个子元素」规则，WebKit 因此把整篇正文的样式重算一遍。
- 在系统 WebKit 里用一篇 980 行的笔记（阅读模式一万两千多个元素）实测：工具条出现、消失各 250ms → 2ms。阅读模式滚动本来就顺（平均每帧 14ms，没有超过 40ms 的帧）。

### 57. 实时预览里提示框能拖选文字；拖文件不再选中正文；文件、文件夹右键菜单照 Obsidian 补齐（2026-11-12）

- `app/src/core/research/MarkdownLivePreview.tsx`、`reading.css`：提示框、引用里的表格这类整块显示的内容（`cm-lp-embed`）能拿到焦点。在里面按下鼠标时焦点挪到这一块上，按着拖就是原生选字（能复制、弹出翻译 / 问 AI / 复制），编辑器不再把选区改成整块；松手时没选到字才把光标放到这一块开头、露出原文。链接、按钮、可折叠提示框的标题照旧。
- `app/src/sub/FileManagerWindow.tsx`：文件行按下鼠标时不开始选字（焦点照样落在这一行，F2 改名照常）。原来从文件栏拖文件，划过正文时 WebKit 会顺手选中正文里的字。
- `app/src/components/research-file-menu.tsx`：文件右键菜单照 Obsidian 排：打开、在右侧分屏打开（笔记、PDF、图片）、创建副本、移动到…（列出研究文件夹里的文件夹，打字筛选）、复制路径（子菜单：完整路径、相对路径、双链）、用系统程序打开、打开所在文件夹、重命名、删除。白板不能创建副本和移动（副本会和原来的白板共用同一个 AI 对话记录的编号；挪了以后里面卡片的相对路径全对不上）。
- `app/src/core/research/ResearchRename.ts`：新增 `moveResearchFile`，和改名走同一套流程（白板里指向这个文件的卡片跟着改）。
- `app/src/core/research/ResearchFolder.ts`：新增 `listFolders`（研究文件夹里所有能放文件的文件夹）、`duplicateFile`（同一文件夹里复制一份，名字加「 1」「 2」…，不覆盖）。
- 文件夹右键菜单加「在文件夹中查找」（搜索框填上这个文件夹的相对路径）和「复制路径」子菜单。
- 文案：`fileMenu` 下新增若干项，去掉不再用的 `copyPath`、`copyRelativePath`。

### 58. 修正：实时预览的提示框里真的能拖选文字了（2026-11-12）

- `app/src/core/research/MarkdownLivePreview.tsx`：上一版在编辑器的 mousedown 处理里接管提示框，但编辑器在处理函数返回 true 时会顺手取消这次按下，网页自己的选字因此根本没开始（真机上一个字也选不中）。现在提示框这类整块显示的内容（`cm-lp-embed`）里按下鼠标时，`ignoreEvent` 让编辑器不接，由挂在这一块上的 `selectInsideBlock` 处理（挪焦点、松手没选到字才露出原文），不取消按下。
- 用 Mac 系统的网页引擎、往测试窗口直接发真实的鼠标按下 / 拖动 / 松开事件（不动你的鼠标）在 `Huang2024DiffusionPDE.md` 上验证：改前按下被取消、一个字没选中、提示框被展开；改后拖动选中了提示框里的一段字，提示框不展开、光标不动；只点一下则光标进到提示框、露出原文。
- 单元测试加了一条：在提示框里按下鼠标不能被取消。

### 59. 选文件夹、选 PDF 改用系统窗口（2026-11-12）

- 原来「添加项目」「新建项目」、文献库的「选择文献库文件夹」「导入 PDF」都用程序自己画的浏览框（`ResearchFolderBrowser.tsx`），功能不如系统的（没有收藏、搜索、新建文件夹等）。现在都改成系统自带的选择窗口（`@tauri-apps/plugin-dialog` 的 `open`，权限 `dialog:default` 原来就有，没有新增权限）。
- `app/src/sub/FileManagerWindow.tsx`：新增 `pickResearchProject`。添加项目：系统窗口选文件夹后加进工作区；新建项目：系统窗口选位置，再在程序里问文件夹名（名字不合规时提示并让你改，取消就不建）。出错用提示条报告。`ResearchSession.chooseResearchFolder` 也用它。
- `app/src/core/research/LibraryView.tsx`：选文献库文件夹用系统的选文件夹窗口；导入 PDF 用系统的选文件窗口，只列 PDF。
- 删掉 `ResearchFolderBrowser.tsx` 和它的测试；删掉只给它用的文案（`projectTree` 下的起点、主目录、外接磁盘、前往等，`library` 下的 `chooseHint`、`useFolder`、`importHint`、`import`），新增 `projectTree.createLocation`，`projectTree.createHint` 改成问名字时的说明。

### 60. 从 PDF 圈一段话、框一块图发到白板（2026-11-12）

- PDF 里选中文字，弹出的小菜单多一个「发到白板」：先在 PDF 上留一条高亮，再把这段原文发到主编辑区正在显示的白板上。侧栏每条高亮、下划线、框选区域的批注卡片底部也有「发到白板」按钮；框选区域用阅读器原有的框选工具画。
- 白板上出现一张「PDF 摘录卡片」，摆在当前视野中间，压住别的卡片时自动挪开：
  - 圈的字：标题写「第几页 · 论文名」，下面是原文；
  - 框的图：按长边约 1600 像素截下来，存成白板文件里的附件（不在研究文件夹里另放图片文件），卡片按图片卡片的样子画，左下角写「第几页 · 论文名」，右键能改这个标题。
- 双击摘录卡片：打开这份 PDF，翻到那一页，选中当初那条批注并滚过去；批注被删了就只翻到那一页。
- `app/src/core/stage/stageObject/entity/FileCardNode.tsx`：文件卡片新增两个存盘字段 `pdfPage`（从 1 数，普通卡片是 0）和 `pdfAnnotation`（批注编号）。旧文件里没有这两个字段，读进来是 0 和空串，行为不变。摘录卡片仍然指向这份 PDF，所以改名、挪位置、文件不见了的处理和普通文件卡片一样。
- `app/src/core/research/PdfExcerpt.ts`（新文件）：建摘录卡片、放上白板、提示「已发到某白板」（带「去看看」按钮）。没开白板时提示先打开一个。PDF 阅读器只在点「发到白板」时才加载它。
- `app/src/core/research/PdfView.tsx`、`PdfAnnotationUI.tsx`：两处按钮；框的图用 PDF 引擎按区域渲染。`annotateSelection` 现在返回新建的批注。
- `app/src/core/research/DocumentTab.tsx`：`openDocumentFile` 可以带 `pdf: { page, annotationId }`，阅读器在版面和批注都准备好后跳过去。
- `app/src/core/render/canvas2d/entityRenderer/FileCardRenderer.tsx`：摘录卡片的两种画法；`quoteCardHeight` 按原文长短定卡片高度（最多 20 行）。
- `app/src/components/context-menu-content.tsx`：摘录卡片不显示「刷新 PDF 卡片」（刷新会换回整篇 PDF 的样子）；框的图可以改标题。
- `app/src/core/research/ResearchSession.ts`：`findMainProject` 改为导出。
- 文案：`document.toBoard` 下新增五条。

### 61. Zotero 同步第一步：只读连接与预览（2026-11-12）

- 文献库顶栏新增「同步 Zotero」，只打开一个预览窗口。窗口显示连接、读取和比较进度，可关闭取消、重新预览；没有授权、备份、执行或回退按钮。
- 新增 `ZoteroSync.ts` 和 `ZoteroSyncDialog.tsx`。通过已有的 HTTP 插件访问固定的本机接口，按每页 100 条读取文献和分类，拒绝重定向；分开提示未连接、版本过旧、本机通讯未开启和访问被拒。发现读取期间实例或库版本变化时停止预览。
- 复用文献库已经加载的数据，保留原始 frontmatter 和 `.litlib` 中的 `zoteroCollections` 分类映射；比较时不把界面显示用的标签去前缀、作者拆分等处理当成同步改动。按 Zotero key、DOI、arXiv、规范化标题配对；重复候选和无法读取的本地条目会阻止生成写入计划。
- 预览分为「写到 Zotero」「写到本地」「冲突」「保留／跳过」，冲突显示两边的值，分类显示完整路径。同一篇首次配对时，不同字段都算冲突，包括空值；已相同的字段不动。删除、研究笔记正文、自定义属性等保留，附件和 Zotero 批注留到后续步骤。
- 预览只存在内存，不写文献库、Zotero、同步记录或备份。数据里保留配对方法、两边字段、原始快照与 Zotero 版本；三方比较接收独立的双边基线，供下一步继续接入，不共用 Obsidian 插件的记录。
- 新增假的 HTTP、临时文献和窗口测试，检查分页、错误、配对歧义、字段映射、分类、三方比较、取消，以及预览前后文件字节不变。中英文文案已补齐，普通繁体由现有脚本生成。没有增加依赖、设置、Rust 代码或 capability。

本轮按 Claude 审查修正了五处：

1. 在 LabWeave 改名、删除分类时，同一次 `.litlib` 保存会更新 `zoteroCollections`：改名连子分类一起换路径，删除去掉整个子树的映射；相似前缀的其他分类不受影响。没有映射字段的旧库不会新增这个字段，新增分类也不会编造 Zotero key。补了临时目录测试，检查快照和实际文件、空映射及其他扩展字段。
2. `SyncPreview.summary` 保存未变化文献数、待处理子记录总数及批注／附件／子笔记各自数量，界面分别合成一行。删除、独立笔记和附件、链接型附件、读不了的条目继续逐条提示。用 730 条假记录验证：67 篇无变化文献、490 条批注、160 条附件、10 条子笔记以及 3 条需留意的记录；普通提示加这 3 条记录一共只有 4 个 row 对象，没有为前 727 条逐个生成 row。子记录细分数只是测试构造，不代表读取过真实库。
3. 本地标题重复只在 Zotero 有同规范化标题的有效顶层文献时阻止配对；没有命中就正常预览。DOI、arXiv 和 key 的重复保护保持原样。补测了有命中、无命中、回收站和笔记不算标题命中的情况。
4. Zotero 条目引用缺失分类时，已配对条目的比较值会过滤掉这些编号，新文献也不再报错退出；比较历史远端值时同样过滤，避免误判远端变化。按受影响的有效顶层文献数合成一条提示，一篇引用多个缺失编号只算一次，原始快照保留不变。补测了已配对／新文献、有效和缺失分类混用、计数、界面摘要及历史比较。
5. 窗口中的条目路径和配对候选路径相对本次预览的文献库根目录显示，内部快照和配对仍保留绝对路径。补测了普通差异行、读不了的条目和配对候选，覆盖 macOS 路径、Windows 盘符和 UNC 路径，以及尾部斜杠、盘符／主机名大小写。

文件与行数（文件总行数，包含已有代码和空行；`LibraryView.tsx` 本轮未再改，只保留并检查第一步的按钮接入）：

| 文件                                         | 总行数 | 本轮用途                         |
| -------------------------------------------- | -----: | -------------------------------- |
| `app/src/core/research/Library.ts`           |    771 | 保存分类映射改名和删除           |
| `app/src/core/research/Library.test.ts`      |    617 | 分类映射回归测试                 |
| `app/src/core/research/ZoteroSync.ts`        |    625 | 计数摘要、标题配对、缺失分类处理 |
| `app/src/core/research/ZoteroSyncDialog.tsx` |    228 | 摘要和相对路径显示               |
| `app/src/core/research/ZoteroSync.test.ts`   |    755 | 预览逻辑和窗口回归测试           |
| `app/src/core/research/LibraryView.tsx`      |   1322 | 第一步已有的按钮接入             |
| `app/src/locales/en.yml`                     |   3709 | 英文摘要文案                     |
| `app/src/locales/zh_CN.yml`                  |   3828 | 简体中文摘要文案                 |
| `app/src/locales/zh_TW.yml`                  |   3828 | 脚本生成的普通繁体文案           |
| `CHANGES-research-workbench.md`              |    730 | 中文变更报告                     |

按任务书“同步逻辑 + 界面”的预算口径，目前是 **625 + 228 = 853 行**，没有超过三步合计 1200 行的目标，剩余 347 行；测试和现有文献库文件不计入这个口径。分类映射更新与插件行为一致；按标题兜底配对是任务书要求的扩展，本轮仅放宽无远端命中的标题重复。摘要、缺失分类提示和路径显示按本轮审查要求调整。

检查结果：类型检查通过；本轮相关测试 89 个通过；全量前端测试 169 个文件通过、3 个跳过，1827 个用例通过、4 个跳过，使用本工作树的 `PROJECT_GRAPH_OWNERSHIP_HELPER_PATH`，按仓库要求排除依赖打包产物的 `ProjectGraphCliProduction.test.ts`。`sync-locales`、改动文件的 Prettier、改动代码的 ESLint 和 `git diff --check` 均通过；Prettier 遵从仓库配置忽略 locale YAML。命令使用 `TMPDIR=/private/tmp` 避开环境临时路径乱码；繁体生成的 IPC 管道及已有测试的本地回环服务起初被沙箱拒绝，经权限重试后运行成功。全量测试仍有既有 jsdom canvas/localStorage 提示，没有测试失败。

没有连接真实 Zotero、安装依赖、运行 build、改 Rust 或提交 git。Windows 路径只用假数据测过，没有在 Windows 桌面和真实 Tauri 窗口中手工验证。本次到第一步审查修正为止，未开始第二步。

### 62. Zotero 同步第二步：备份后同步，出错可以回退（2026-11-12）

- 同步窗口可以逐项选择「用本地 / 用 Zotero / 这次跳过」，也可以全部用一边。没选的冲突默认跳过，下次仍会显示。点击「备份并同步」会先准备好具体改动，再弹系统确认，说明会改多少个文献、分类或本地文件。
- 支持资料字段双向同步、两边新建文献、分类新增与改名。新导入的本地文献沿用插件的命名规则，放在 `条目/<名字>/<名字>.md`，写入 `zotero_key`。分类路径与 `.litlib` 的 `zoteroCollections` 一起更新，原来的研究笔记正文和自定义属性保留。
- 执行前重新读取一次 Zotero 条目和分类，核对全部版本；同时检查本地文献清单、原文件和同步记录。写 Zotero 带版本号，遇到 412、版本没有递增或写后内容不符就停止，不重试覆盖。每条写完只读回这一条核对，不逐条重拉全库。
- 本地文件复用 `Library.ts` 的路径检查、写入队列、原内容核对和临时文件替换。全量测试还暴露了这个旧队列的顺序问题：两次保存的异步授权可能倒序完成。现在先排队再授权，补了故意拖慢第一次授权的回归测试。
- 首次需要写 Zotero 时，用 `LabWeave` 名称请求授权，提示用户选择「始终允许」。密钥只存进程序数据目录 `zotero-sync/auth/<server id 哈希>.json`，按实例隔离；新目录按 `0700`、密钥文件按 `0600` 创建，已有 Unix 权限过宽会拒绝使用。写操作返回 401 时只清除这一实例的密钥。网络和授权文件保存失败都只返回错误代码，不带原始请求或密钥。
- 每个库的基线和备份放在程序数据目录 `zotero-sync/<文献库路径哈希>/`。一次同步一个文件夹，只留最近 10 次。`journal.json` 同时保存这次会改的文件原文、目标原文、Zotero 被改字段的原值及每一步的状态；不复制整库，也不把密钥写进记录。每次改动前先保存「准备执行」，完成后再保存结果。
- 同步或回退中断后，重新打开窗口会先提示回退上次同步。回退先检查全部受影响的文件和字段，列出后续改动，检查通过才开始恢复。原有 Zotero 条目只恢复本次改过的字段；新建条目移进 Zotero 回收站。本地新文件移进这次备份的 `removed/`，不会丢弃；备份和文献库在不同磁盘时也通过核对后的复制、移除完成移动。回退本身中断也可以继续。
- 同步结果带「打开备份文件夹」「回退本次同步」，以后打开窗口也能「回退上次同步」。关闭窗口后刷新文献库。原来的「第 3 步再处理」「本轮只查看差别」等文字改成了用户文案，普通繁体由脚本生成。

与插件不同的地方及原因：

- 插件把计划、原文件、目标文件和日志分开存；这里把本次改动的原文和操作状态放进同一个原子保存的 `journal.json`，减少文件数量和中断时需要协调的状态。`removed/` 仍保留实际的本地新文件。
- 插件的分类同时改名冲突会停止预览；这里沿用窗口的逐项选择，也能跳过，跳过后继续保留冲突。标题兜底配对仍沿用第一步的任务书要求。
- 不支持写入的 Zotero 字段会在准备执行时阻止同步，避免像插件新建条目时那样仅给警告后省掉字段。arXiv 不写入新 Zotero 条目，遵守本任务列出的不同步范围。
- 没有采用插件的账号目录或同步记录；授权按 server id 分开，记录按文献库路径分开。错误文字也不直接展示 HTTP 响应，防止带出授权信息。除检查新建条目的后续附件／笔记外，回退也检查新建分类后来是否被其他文献或子分类使用。
- 回退恢复的是同步前的状态，所以原本存在的差异仍会出现；测试确认不会留下多余关联、重建残留目录或凭空产生冲突。对于原本已对齐的库，回退后重新预览没有变化。

文件总行数（含已有代码、空行；不是本轮新增行数）：

| 文件                                         | 行数 | 本轮用途                           |
| -------------------------------------------- | ---: | ---------------------------------- |
| `app/src/core/research/ZoteroSync.ts`        | 1383 | 授权、执行计划、基线、备份、回退   |
| `app/src/core/research/ZoteroSyncDialog.tsx` |  385 | 选择冲突、系统确认、进度与回退入口 |
| `app/src/core/research/ZoteroSync.test.ts`   | 1487 | 假接口、临时目录和窗口测试         |
| `app/src/core/research/Library.ts`           |  812 | 复用原子写、回退移动和队列顺序修正 |
| `app/src/core/research/Library.test.ts`      |  634 | 保存顺序的回归测试                 |
| `app/src/core/research/LibraryView.tsx`      | 1330 | 关闭同步窗口后刷新                 |
| `app/src/locales/en.yml`                     | 3739 | 英文文案                           |
| `app/src/locales/zh_CN.yml`                  | 3858 | 简体中文文案                       |
| `app/src/locales/zh_TW.yml`                  | 3858 | 脚本生成的繁体中文                 |
| `CHANGES-research-workbench.md`              |  772 | 第 62 节说明与验证结果             |

同步逻辑加界面目前 **1383 + 385 = 1768 行**，超过三步合计 1200 行的目标 **568 行**。第一步已有 853 行；这一步增加了版本检查、逐步恢复记录、授权隔离、分类与字段写入，以及确认和回退界面。没有为了凑行数删掉保护，也没有把逻辑挪到其他文件隐藏体量；这是本轮未达到的体量目标，没有增加依赖。

本轮新增测试全部使用假的 fetch 和临时目录。覆盖双向写入、三种冲突选择、双边新建、分类新增与改名、预览过期、412、版本不递增、同步及回退中断、写入与日志之间的中断、后续改动保护、回退后的预览、授权拒绝、401 清钥、按实例存钥、权限、密钥不进入记录或报错、保留 10 次备份、系统确认取消和窗口恢复提示。

验证结果：类型检查通过；119 个相关测试通过；最终全量前端测试 169 个文件、1857 个用例通过，3 个文件、4 个用例按原配置跳过。使用当前工作树已有的 ownership helper，按仓库约定排除了依赖打包产物的 `ProjectGraphCliProduction.test.ts`。`sync-locales`、改动文件的 Prettier、改动代码的 ESLint 和 `git diff --check` 通过；locale YAML 及 Markdown 的 ESLint 遵从仓库配置忽略，Prettier 也按配置忽略 locale YAML。文案生成和既有 CLI 测试需要 IPC／本机回环端口，初次被沙箱拦住，经权限重跑通过。全量测试仍有既有 jsdom canvas／localStorage 提示，没有失败。

未实测：真实 Zotero 10 的授权弹窗和写入行为、真实 Tauri 系统确认及访达打开、Windows 文件系统权限、不同磁盘之间的实际移动，以及断电后的磁盘持久性。没有连接真实 Zotero（包括读取），没有安装依赖、build、修改 Rust、SolaSphere 或插件目录，也没有提交 git。这一轮到第二步为止，附件、批注和子笔记没有开始实现。

### 63. Zotero 同步第三步：附件版本、批注与笔记摘录（2026-11-12）

- 先把读取和写入的请求合成一套，统一处理超时、取消、拒绝重定向、Zotero 实例编号和状态码。写入授权失效仍会清除密钥，报错不带密钥。清理后原有 85 个同步测试通过，再开始附件功能。
- 条目文件夹中的 PDF、CSV 可以上传；Zotero 已在本机保存的附件可以下载。链接型附件跳过，尚未在本机下载的附件会在预览中说明。第一次同步按 SHA-256 认领相同内容，文件名不同或放在条目子目录也能认领；重复内容只下载一份。
- 本地改过的附件会在 Zotero 新建附件，保留原附件及其批注；远端改过的附件下载为新文件，重名时使用插件的 `.zotero-2`、`.zotero-3` 命名。没有 PDF 关联的条目会补上已有或下载的 PDF 文件名。同步记录缓存大小、修改时间和哈希，大小与修改时间都未变就复用哈希。
- 上传按插件的握手、二进制传输、登记完成三步执行，使用已有的 MD5 库填写协议字段，最终用 SHA-256 核对实际附件。上传地址必须位于 `http://localhost:23119/api/local/uploads/`，拒绝用户名、密码、其他主机、端口、协议和前后缀。下载仅接受 `/file` 返回的 302 本机 `file://` 普通文件地址，不跟随网络跳转。
- PDF 内容不会进入计划日志或预先备份。附件操作只保存路径、哈希、大小和修改时间；执行时重新读取、核对。回退前检查后续改动，新上传附件移进 Zotero 回收站，新下载文件核对后移进本次备份的 `removed/`，这里才保留实际文件。上传完成但尚未来得及写日志的中断也能回退。
- Zotero 原生批注和文献下面的普通笔记导出为条目下的 `zotero/同步批注与笔记.md`、`zotero/同步批注与笔记.json`，保留插件的中文标题、提示、分页标题、排序、打开 Zotero 的链接、空行和 JSON 结尾换行。研究笔记正文和本软件的 PDF 批注文件不改。内容一样时不写文件；摘录有变化时整份替换，原文仍可通过本次备份恢复。
- 预览新增「附件」分组，显示上传、下载或新版本、文件名和字节数。检查附件时显示进度；「保留／跳过」不再说附件、批注和子笔记都不支持，只统计没有可同步父文献的子记录。沿用现有窗口和组件，没有增加设置或依赖。

与插件不同的地方及原因：

- 插件预先复制待上传、待下载的内容；这里按本轮要求只保存附件元数据，执行时检查源文件。源文件后来变了会停止，需要重新预览。
- 插件每次重新计算附件哈希；这里按大小和修改时间缓存，真正上传和下载后的校验仍检查实际字节。PDF、CSV 只从条目目录直接上传，子目录中的文件用于认领，沿用插件的上传范围。
- 插件会保留并跳过手工改过的摘录，也会在批注全部删掉后留下旧摘录；这里按本轮“只读、整份重写”的要求重新生成，包括更新为空摘录。原始 JSON 只发生版本号等自动字段变化时，沿用插件的跳过规则。
- 插件使用 Python 的 [markdownify 1.2.3](https://github.com/matthewwithanm/python-markdownify/tree/1.2.3)；这里用浏览器的惰性 HTML 模板解析并实现对应格式规则，不增加 Python 运行时或新依赖。11 组虚构笔记通过插件 `plan_exports` 实际生成样例，Markdown 和原始 JSON 都逐字对照，包括标题、强调、引用、列表、链接、代码、表格、跨列、上下标、图片、视频、空白及脚本过滤。生成器禁止网络，只在测试进程中接收内存数据，使用 `-B` 禁止写插件目录中的字节码。
- 不读取符号链接，文件名额外替换 Windows 不安全的字符，避免绕过文献库路径检查或生成无法保存的文件。首次认领的 PDF 也会补齐空白的 PDF 关联；插件单独运行 `init` 时只登记附件基线。

文件总行数与本轮净增（相对 `3ecfb1e0`，包含空行）：

| 文件                                         | 总行数 | 本轮净增 | 用途                                 |
| -------------------------------------------- | -----: | -------: | ------------------------------------ |
| `app/src/core/research/ZoteroSync.ts`        |   1916 |      533 | 请求合并、附件、导出与回退           |
| `app/src/core/research/ZoteroSyncDialog.tsx` |    386 |        1 | 附件分组、大小与进度                 |
| `app/src/core/research/ZoteroSync.test.ts`   |   1926 |      439 | 假接口、临时目录、格式对照与界面测试 |
| `app/src/locales/en.yml`                     |   3751 |       12 | 英文文案                             |
| `app/src/locales/zh_CN.yml`                  |   3870 |       12 | 简体中文文案                         |
| `app/src/locales/zh_TW.yml`                  |   3870 |       12 | 脚本生成的繁体文案                   |
| `CHANGES-research-workbench.md`              |    810 |       38 | 第 63 节说明与验证结果               |

三步同步逻辑与界面合计 **1916 + 386 = 2302 行**，本轮扣除清理后的净增是 **534 行**，超过本轮 300 行目标 **234 行**，超过任务书三步 1200 行目标 **1102 行**。主要增加了笔记 HTML 转 Markdown 的兼容规则，以及附件地址校验、版本保留、缓存和中断恢复；体量目标没有达到。没有把逻辑拆到其他文件。两个文件的实际 UTF-8 字节数分别是 **76,379 字节**、**14,951 字节**。

验证：121 个同步测试通过，全部使用假 fetch 和临时目录；11 组格式样例另启用上述插件对照生成器验证。最终全量前端测试 169 个文件、1893 个用例通过，3 个文件、4 个用例按原配置跳过；使用本工作树已有的 ownership helper，并按仓库要求排除依赖打包产物的测试。类型检查、`sync-locales`、改动文件的 Prettier、改动代码的 ESLint、`git diff --check` 均通过；locale YAML 的格式检查以及 YAML、Markdown 的 ESLint 按仓库配置忽略。文案生成与既有 CLI 测试需要本机 IPC／回环服务，沙箱下受限后放行重跑通过。全量测试仍有既有 jsdom canvas／localStorage 提示，没有失败。

没有连接真实 Zotero（包括读取），没有安装东西、build、修改 Rust、SolaSphere 或插件目录，也没有提交 git。这一轮到第三步为止。

未实测：真实 Zotero 和 Tauri 文件接口、Windows 与跨磁盘的实际文件操作、超大附件的峰值内存、断电后的磁盘持久性。哈希和传输目前会把单个文件读入内存；格式对照覆盖了上述样例，没有穷尽任意畸形 HTML 与两种解析器的所有边界。

审查时另修一处（Claude）：用户在真实程序里点预览，报「Zotero 接口返回错误」。原因是 HTTP 插件默认给每个请求加上网页的 Origin 头，而 Zotero 的本机接口见到 Origin 就直接断开连接（它防网页调用的保护）。现在请求里带 `Origin: ""`，插件在开着 `unsafe-headers` 时会因此不发这个头（Cargo 里原来就开着，没有新增权限）。测试里加了对这个头的检查。用命令行核对过：不带 Origin 时本机 Zotero 正常返回，带上就断开。

### 64. Zotero 同步窗口改成能逐条勾选的清单（2026-11-12）

- `app/src/core/research/ZoteroSyncDialog.tsx` 重写：每处改动一行（勾选框、方向箭头 ↑ 写到 Zotero／↓ 写到本地、标题、一句说明），按分类、文献、字段改动、附件与批注摘录、冲突分组，每组可折叠、组名前的勾选框管整组；顶上按方向筛选，有全选、全不选；冲突每行直接选「用本地 / 用 Zotero / 这次跳过」；点标题展开看路径、原因和两边的值；「不处理的」默认收起；底部写「已选几处」，同步按钮上写着处数，一处没选时不能点。分类行不再显示 `local:…` 这种内部编号。
- `app/src/core/research/ZoteroSync.ts`：
  - 每行有稳定编号 `rowId`（原来的 `conflictId` 对本地新文献会重号）。没勾的行这次不执行，同步记录里也不记成已同步，下次预览还会列出来。
  - 勾选之间的牵连：按 DOI 等配上的文献，取消配对时它的字段改动一起不做；新分类没勾时，勾了的文献照样同步，只是不放进这个分类；文献没勾时，它的附件和批注摘录也不处理；没勾的上传不记进附件历史，下次还会提出来。
  - 同步记录里文献的「所属分类」只记两边都有的分类，免得没勾的分类之后被当成「已从分类移除」推到另一边。
  - 修正：没勾的新分类原来也会被记进 `.litlib` 的 `zoteroCollections`（编了一个 Zotero 里不存在的编号），下次预览就当成「Zotero 里删了」再也不提。现在只记 Zotero 里真有的或原来就记着的。
  - 文献的分类没变时保留笔记里原来的顺序，不再因为顺序不同重写笔记。
  - 批注摘录的 .md 和 .json 合成一行。
- 测试：逐条勾选、整组勾选、筛选和计数；没勾的文献、分类、字段、上传都不执行，下次预览还在。

### 65. Zotero 同步：备份和同步分开；同步提速；关窗口不中断（2026-11-13）

- 起因：用户在一个新文献库上同步 194 处，每一步要 5 秒左右；窗口一关同步就悄悄中止，回退也一样。
- 同步提速（`app/src/core/research/ZoteroSync.ts`、`Library.ts`）：
  - 记录（journal）每一步都要重写，原来里面放着每个文件改前改后的全文，194 处时有 2.6MB，每一步重写两遍。现在记录里只放哈希、路径和进度，写成紧凑的一行 JSON，直接写临时文件再改名，不再先读回来比对。被覆盖的旧文件内容在开始时单独存一次（`before/<序号>`），新建的文件不用存。
  - 从 Zotero 下载的 PDF 用系统拷贝（`copyFile`）放进条目文件夹，不再读进程序再写出去；拷完记下大小和修改时间，之后靠它认出这个文件，不再整份重算哈希。回退时把新文件挪走也用系统拷贝。
  - 11-13 以前写的记录（文件全文写在里面）照样能回退。
- 备份单独成按钮：窗口底部有「备份」和「同步（N 处）」两个按钮，同步不再自带备份。「备份」每次让你选文件夹（默认上次那个），把整个文献库（笔记、分类文件、PDF）用系统拷贝复制一份，文件夹名带时间；不能备份到文献库里面；跳过符号链接和 .DS_Store。同步仍然留着能撤销这一次的小记录。
- 后台运行（新文件 `ZoteroSyncTask.tsx`，在 `main.tsx` 挂上）：同步、回退、备份都交给后台任务，关掉同步窗口不中断。窗口底部正中有一个小条，显示「Zotero 同步：37 / 194」这样的进度和「取消」；做完显示结果，备份完能直接打开文件夹。取消会在当前这一步做完后停下，做了一半的同步可以在同步窗口里回退。这个文件不引同步代码，程序启动时不会把同步那一套加载进来。
- 文案：「备份并同步」改成「同步」，「打开备份文件夹」改成「打开同步记录」（那是撤销用的记录，不是备份）。
- 测试：关窗口后同步照样做完；取消后能回退；备份复制整库、不能放进文献库；旧格式记录能回退；记录里不含附件内容。

### 66. 文献库：切回来不用再等；主 PDF 永远是原文（2026-11-13）

- 起因：用户反映文献库每次打开要等一秒；DiffusionPDE 一打开是中文译文，条目下面看不到英文原文。
- 打开慢（`app/src/core/research/Library.ts`）。在真实程序里对用户的 paperLib（67 篇）实测，每次打开要读约 950 毫秒：
  - 程序只渲染当前标签，切走时文献库界面被卸载，读好的内容全丢，切回来整库重读。现在读好的内容和各篇的修改时间留在内存里（只留最近用的一个库），切回来先显示它，再在后台比一遍修改时间，只重读变过的条目。
  - 读每篇笔记开头的信息原来是按行读，每行都要和系统来回一次，一篇四五十行。改成一次读完整篇再取开头那段（和保存时用的是同一个拆分函数）。
  - 比对修改时间时每篇少问一次「文件在不在」。
  - 实测：启动后第一次打开约 950 → 约 330 毫秒；之后切回来不用等，后台核对约 115 毫秒。
- 主 PDF 被译文顶替（`Library.ts`、`ZoteroSync.ts`）：
  - 原因：同步在笔记的 `pdf` 为空时，把这篇在 Zotero 里排在最前的 PDF 附件登记进去，不管它是不是译文。用户库里有 4 篇登记成了 `.zh.mono.pdf` / `.zh.dual.pdf`，文献库照登记的打开，原文虽然还在文件夹里却不显示。
  - 文献库读条目时：登记的是译文、原文又在同一文件夹里，就以原文为主 PDF；只有译文时才用登记的那份。判断译文的文件名规则提成 `isTranslatedName`，两处共用。
  - 同步时：`pdf` 只登记原文；以前登记成译文的，下次同步改回原文；Zotero 里只有译文时留空。
- 测试：登记了译文仍打开原文、只有译文时照旧；同步在译文排前面时登记原文、把旧的错误登记改回来、只有译文时留空；标签重新打开时立刻显示已读内容且只重读变过的那篇。原来「只读到第二个分隔线为止」的测试改成「每篇只读一次、同时读的不超过 8 篇」。

### 67. 文献库：状态一栏可以直接点选（2026-11-13）

- `app/src/core/research/LibraryView.tsx`：列表里的「未读 / 待读 / 阅读中 / 已读」原来只是文字，要改得去右键菜单或右栏。现在点它就弹出四个选项，当前那项前面打勾，选了立刻保存。点状态不会选中或打开这一行。

### 68. PDF 批注：做完回普通光标、不弹批注栏、框选不选字、框只在悬停时显示（2026-11-13）

- `app/src/core/research/PdfAnnotationUI.tsx`：
  - 高亮、下划线、便签、文字框、框选做完一次就回到普通光标；手绘要连着画好几笔，留在手绘上（Esc 回普通光标）。
  - 划完高亮、框完图不再把左侧批注栏弹出来。点页面上已有的批注，或者要写批注文字（便签、文字框、「高亮并写批注」）时才打开。
  - 框选、便签等工具按下时改在事件的捕获阶段接手，EmbedPDF 自己的选字拿不到这次按下，所以框选时不会同时选中文字、弹出选区菜单；万一还是选上了，松手时清掉。
  - 框选出来的区域照 Agentero：平时不画框，只在左上角留一个批注颜色的小点；鼠标移上去或选中时淡入一个中性深色的细框（带白边和很淡的底色），不再用批注颜色描粗框。线宽固定，不随缩放变粗。
- 测试：各工具做完后的工具状态；框图、手绘后批注栏不打开，点批注才打开；高亮工具划一次后回普通光标；在文字上框选不出现选区菜单；框在选中和未选中时的样子。

### 69. Markdown 大纲改成浮在正文右边的小横杠；去掉侧栏的大纲面板（2026-11-13）

- 起因：用户要求照 Agentero 的大纲做，放弃原来类似 Obsidian 的大纲面板——PDF 等不是 Markdown 的文件没有这种大纲，不该在竖栏里占一个按钮。
- `app/src/core/research/NoteOutline.tsx` 重写：笔记正文右边一排小横杠，一条一个标题，层级越深越短，读到哪个哪条变深；鼠标移上去展开成带标题的卡片，点一下平滑跳过去。标题不到 3 个或窗口很窄时不显示。阅读、实时预览、源码三种模式都有。
- 删掉：`NoteOutlineTab.ts`、竖栏上的「大纲」按钮、大纲面板里的搜索、折叠、拖到另一侧，以及对应的文案。白板自己的「大纲窗口」（快捷键里那个）没有动。
- `DocumentView.tsx`：挂上新大纲；阅读模式跳转改成平滑滚动。
- 测试：新增 `NoteOutline.test.tsx`（标题少时不显示、列出标题、标出读到的那个、点了发出跳转）。

### 70. PDF 选中文字不再一条深一条浅（2026-11-13）

- 现象：有的 PDF 里拖选一段字，蓝色选区一条深一条浅，有的 PDF 没事。
- 原因：选区是一行一个色块。有的 PDF 相邻两行的行框上下重叠，原来用的是半透明蓝，重叠处叠了两层就变深；行框不重叠的 PDF 看不出来。
- `app/src/core/research/PdfView.tsx`：选区这一层本来就是用「正片叠底」压在页面上的，把色块换成等效的不透明浅蓝（`rgb(204, 228, 255)`），重叠处不再变深，字照样清楚。测试里加了对色块颜色的检查。

### 71. 文献库：导入 PDF 自动认出标题、作者；可以按 DOI 或 arXiv 编号添加（2026-11-13）

- 起因：用户要求和 Zotero 对齐。原来导入 PDF 只拿文件名当标题，也不能按编号添加。用户同意为此新增联网（Crossref、arXiv），已写进 `CLAUDE.md` 的产品原则。
- 新文件 `app/src/core/research/LibraryLookup.ts`：
  - `findPaperId`：从 PDF 开头的文字或用户贴进来的内容里找 DOI 和 arXiv 编号（含 arXiv 的网址、旧式编号、arXiv 自己发的 `10.48550/arXiv.…`）。
  - `lookupPaper`：DOI 查 `api.crossref.org`，arXiv 编号查 `export.arxiv.org`，取回标题、作者、年份、期刊或会议、卷期页、摘要、类型。只发出编号，10 秒超时。查不到、连不上、没编号分别报不同的错误代码。
  - `recognizePdf`：导入时先在本机读 PDF 开头两页和文件自带的信息找编号，再联网查，PDF 内容不上传。PDF 上有 arXiv 水印就按 arXiv 查；只有 DOI 时，查回来的标题必须能在这篇 PDF 开头找到才采用（第一页偶尔会出现别的文献的 DOI）。没编号、查不到、对不上或读不了时，退回 PDF 自带的标题和作者，再不行用文件名，并把原因告诉用户。
- `app/src/core/research/PdfTools.ts`：新增 `readPdfHead`，读用户在系统窗口里亲手选的 PDF 的开头两页和文件信息。原有的 `readPdfText`、`searchPdf`（给 AI 用）仍然只能读研究文件夹里的 PDF。
- `app/src/core/research/LibraryView.tsx`：
  - 「导入 PDF」先识别再建条目，所以条目文件夹名是「作者年份标题」而不是下载时的文件名；识别时有提示，认出来、只用了 PDF 自带信息、完全没认出各有一句说明。
  - 新增「按 DOI 或 arXiv 编号添加」按钮：贴编号或网址，查到就建一篇（不带 PDF）。
  - 库里已有同一个 DOI 或 arXiv 编号时，选中已有的那篇并先问要不要再加。
- 测试：新增 `LibraryLookup.test.ts`（找编号的各种写法、Crossref 和 arXiv 的解析、各种失败、导入识别的几条退路）；`PdfTools.test.ts` 用真 PDF 引擎测了读开头文字和文件信息、以及研究文件夹外的文件只有这个入口能读。另用 DiffusionPDE 的编号实际查过一次两个接口，返回内容经解析后标题、作者、年份、类型、页码都对。

### 72. 文献库：已有条目「联网补全信息」；按 arXiv 编号添加时自动下载 PDF（2026-11-13）

- 起因：第 71 条之后和 Zotero 还差这两处，用户同意都做（含从 arxiv.org 下载 PDF 这一处联网，已写进 `CLAUDE.md` 的产品原则）。
- `app/src/core/research/LibraryLookup.ts`：
  - `lookupItem`：给库里已有的一篇联网查信息。先用它自己登记的编号，有 DOI 先查 Crossref（正式发表的版本信息更全），Crossref 不收这个 DOI 时再用 arXiv 编号；两个都没登记，就读它的 PDF 找编号。
  - `lookupChanges`：把查回来的和现有的比一遍，分成「现在空着、可以直接补」和「两边都有但不一样、要问过才改」两堆。查回来是空的不算，不会清掉已有内容；只差大小写、空格、标点的不算不一样；编号、网址、摘要只补不改；arXiv 查回来的「预印本 / arXiv」不会顶掉已经登记的发表信息。
  - `downloadArxivPdf`：从 `https://arxiv.org/pdf/<编号>` 下载，60 秒超时。编号必须符合 arXiv 编号的格式才会拼进地址；回来的内容不是 PDF（撤稿、只有源码时是一张网页）或 404 时报「没有拿到 PDF」。
  - 联网请求改成一个公共函数，读正文的过程也算在超时里。
- `app/src/core/research/Library.ts`：`createItem` 的 PDF 参数除了磁盘路径，也可以直接给下载回来的内容，写进条目文件夹，不落临时文件。
- `app/src/core/research/LibraryView.tsx`：
  - 条目右键菜单和右栏底部各加一个「联网补全信息」入口（回收站里的条目没有）。空着的直接补上并提示补了哪几项；有不一样的就弹窗逐项列出「现有的 → 查到的」，由用户选「只补空着的」「改成查到的」或取消。条目文件夹名不跟着改。
  - 「按 DOI 或 arXiv 编号添加」查到的是 arXiv 上的文献时，接着下载 PDF 放进新条目；下载失败也照样建条目，并提示原因。
- 测试：`LibraryLookup.test.ts` 新增三组（已有条目先用 DOI、退到 arXiv、退到读 PDF 及各种失败；补全时哪些补、哪些问、哪些不动；下载 PDF 的地址、非 PDF、404、断网、读到一半断开、非法编号不发请求）；`Library.test.ts` 新增直接给 PDF 内容建条目。另实际请求过 arxiv.org 的 PDF 地址：新旧两种编号都返回 PDF，不存在的编号返回 404。

### 73. PDF 选区框和高亮框按行自己算，不再用引擎给的「松框」（2026-11-13）

- 现象：有的 PDF（Elsevier 排版、字体 Charis SIL）里选中文字，蓝块比字高出一大截，上面盖到标题，下面多出半行；划出来的高亮也一样胖。第 70 条只把颜色改成叠了不变深，没动框的大小。
- 原因：选区插件拿引擎（PDFium）给的「松框」拼选区，松框的高度按字体自己声明的上下高度算。实测那篇字号 6.4pt、行距约 8.5pt，松框却有 23pt 高；普通 PDF 的松框约是字号的 1.2 倍，所以看着正常。
- 新文件 `app/src/core/research/PdfSelectionRects.ts`：
  - 只信贴着字形的「紧框」。同一种字体里，基线和字顶在松框里的位置是固定的，把一页上同一种字的松框和紧框一比，就学到基线在哪、字有多高；每段文字再从自己的松框定出「基线 + 字高」，行框按字高留固定比例的余量。
  - 同一行按宽度投票统一成一个框（正文压过上下标和夹在里面的别的字体），并保证盖住这一行所有的字。
  - 上下相邻的两行离得近或稍微叠着，就在中间对半分，连成一片，分界线不切进任何一行的字里；1.5 倍行距以上的各画各的。
  - 不用引擎报的字号：有的 PDF 写的是「字号 1 再整体放大」。
  - 竖排、斜排的文字，以及没有紧框的数据，仍用松框（和原来一样）。一页上太少见的字体（图里的刻度、页码）贴着字留一点边。
  - Zotero 的做法是同一个思路（每个字按字号比例取上下、字体声明的数字超出合理范围就不用、同一行统一），参考了它的源码；它能直接拿到真实字号，我们拿不到，所以改从紧框推。
- `app/src/core/research/PdfView.tsx`：新增 `SelectionBlocks`，自己画选区的蓝块；选区插件那一层只留着接鼠标，它自己画的框设成透明。
- `app/src/core/research/PdfAnnotationUI.tsx`：划高亮、下划线生成的框，以及选区菜单的位置，都改用新算的框。以前已经划好的高亮不会变。
- 测试：新增 `PdfSelectionRects.test.ts`（11 条：松框过高时贴着字、普通 PDF 基本不变、宽行距不连片、半行和整行等高、下标、表格的两栏、「字号 1」的 PDF、竖排和没有紧框时退回松框、少见字体、给高亮和菜单用的格式）；`PdfView.test.tsx` 给页面数据加了紧框，检查蓝块由我们这一层画、高亮存下来的是同一批框。
- 实测：用真引擎量了本机 44 篇 PDF 的 120 页、48.5 万个字，没有一个字被框切到；相邻两块上下重叠的从 4851 处降到 895 处（剩下的都在公式和图里的小字上）。那篇有问题的 PDF，一段正文的框从 484–647 收到 498–642（字本身是 499–641），每行等高、行间无缝。一页第一次算约 1.5–3 毫秒，之后每次拖动 0.01–0.05 毫秒。

### 74. 修复：PDF 选中文字后点空白处，蓝块不消失（2026-11-13）

- 现象：第 73 条改完后，选中一段字再点空白处，蓝块还留在那里。
- 原因：第 73 条里自己画的蓝块，读的是选区插件状态里「每页选中第几个到第几个字」那份记录。插件清空选区时只清「现在选中的范围」和它自己的框，这份记录不清，所以蓝块一直按上一次的画。划高亮和选区菜单用的是同一个读法，清空后也会拿到上一次的选区。
- `app/src/core/research/PdfSelectionRects.ts`：改成以插件的「现在选中的范围」为准，范围是空的就没有框；新增 `pageSelectionRects`（现在的选区在某一页上的框）。
- `app/src/core/research/PdfView.tsx`：蓝块除了在「选区变了」时重读，按下鼠标开始新选区时也重读。
- 测试：`PdfView.test.tsx` 新增「选中后点空白处，蓝块和选区菜单都消失」（用修复前的代码跑过，确实失败）；`PdfSelectionRects.test.ts` 新增清空后不再返回旧选区、跨三页的选区。

### 75. 文献库第一次点开不再等：启动后先读好，列表每一行画得更轻（2026-11-13）

- 现象：启动后第一次点文献库，先看到一个空的文献库，不到 1 秒后内容才出来。实测（开发版，67 篇）从点击到列表出现约 800 毫秒。
- 时间花在哪（在真程序里加临时计时量的）：现加载这一页的代码和读整个库约 440 毫秒；其余是画界面，其中每一行各带两个下拉菜单组件（右键菜单、状态选择），画一行要 3.7 毫秒；另外有一遍画到一半被打断重来、一遍什么都没变的整页重画。
- `app/src/core/research/Library.ts`：
  - 新增 `preloadLibrary`：把库读好放进内存；读不成不提示，真打开时照常报错。
  - `useLibrary`：打开时预读还没完就等它，不另读一遍；状态没变时不再触发重画。
- `app/src/core/research/LibraryTab.tsx`：新增 `warmLibrary`（先加载文献库页的代码、再预读内容）；代码已经读好时直接画这一页，不再经过懒加载那一拍。
- `app/src/components/activity-rail.tsx`：启动 1 秒后调一次 `warmLibrary`。
- `app/src/core/research/LibraryView.tsx`：
  - 右键菜单整张表共用一个，不再每行一个。
  - 状态选择一开始只是一个普通按钮，第一次点它时才装上下拉菜单。
  - 列表先画第一屏（30 行），画出来后马上补上其余的。
- 测试：`Library.test.ts` 新增 3 条（预读后第一眼就有内容且不再读文件、预读没完时不重复读、预读失败不出声而打开时报错）；新增 `LibraryView.test.tsx` 4 条（先画第一屏、状态菜单鼠标和键盘都能打开并改状态且不选中该行、右键菜单共用且作用在被点的那一行）。
- 实测（同一台机器、同样条件各量三次，从点击算起）：改动前列表出现要 794、786、803 毫秒；改动后第一屏的行约 33 毫秒放进页面，整次点击约 88 毫秒处理完，全部 67 行在 110–157 毫秒内出齐，而且一出来就有内容，不再先显示空文献库。量的是开发版；正式版没有量。

### 76. PDF 选区菜单里的高亮颜色：平时聚拢，鼠标移上去散开（2026-11-13）

- 起因：用户要求照 Agentero 的样子。原来八个颜色按钮在选区菜单里排成一长条。
- `app/src/core/research/PdfAnnotationUI.tsx`：颜色按钮组多了一种「叠放」的画法，只用在选区菜单里。平时八个圆点叠在一起（相邻两个叠住一半，上次用的颜色露在最上面），鼠标移上去或键盘焦点进来时带一点回弹地散开，移开又收拢。系统设了「减少动态效果」时不做动画。工具栏、批注卡片、颜色筛选里的颜色按钮不变。
- 做法参考了 Agentero（MIT）的 `highlight-color-stack.tsx`；它用动画库，这里只用样式过渡，没有加依赖。
- 测试：`PdfView.test.tsx` 新增一条（聚拢和散开时的宽度和位置、点其中一个照常高亮）。

### 77. 翻译：「选中即译」进设置页；可以选走系统代理还是直连（2026-11-13）

- 「选中即译」原来只有翻译卡片上一个小按钮能开关，状态记在浏览器存储里，没翻译过就看不到它。现在是设置项 `translateOnSelect`（设置 → 阅读与文献），卡片上的按钮改的是同一项；原来开着的启动时照旧开着（旧记录读一次后删掉）。
- 新设置项 `translateProxy`（跟随系统代理 / 直连）。实测联网组件不写代理时本来就会读系统代理，所以「跟随系统代理」就是原来的行为；「直连」时给 Google、Bing 的翻译请求声明所有地址都不经过代理。只管 Google、Bing 两个网页翻译；用 AI 翻译时不看这一项，和 AI 对话走同一条路。
- `app/src/core/research/Translate.ts`：刚才连不上的服务五分钟内排到后面（按联网方式分开记）。不然选了直连、翻译服务又是 Google 时，每次都要先等它超时 15 秒才换 Bing。
- 没有新增联网对象。
- 测试：`Translate.test.ts` 新增 2 条（两种联网方式各自传给联网组件的配置、连不上的服务排到后面以及换联网方式和过五分钟后重新试）。
- 实测（开发版，系统代理 127.0.0.1:7890）：不写代理时 Google 能连上、Bing 1.8 秒返回；直连时 Bing 0.2 秒返回、Google 8 秒超时；把代理指到一个没人监听的端口时立刻失败，说明代理配置确实生效。

### 78. 修复：PDF 框选的图发到白板报错；开着几块白板时先问发到哪块（2026-11-13）

- 报错原因：PDF 引擎跑在后台线程里，把图压成 webp / png 要用页面上的画布，后台线程里没有（`ImageConverterError: document is not available`）。「框选发到白板」要的正是 webp，所以每次都失败；引擎包装层又把这种失败当成引擎坏了，会顺带把阅读器的引擎停掉。原来的测试用的是假引擎，什么格式都给，没测出来。
- `app/src/core/research/PdfView.tsx`：改成只向后台线程要原始像素（`renderPageRectRaw`）；`app/src/core/research/FileCardContent.ts` 新增 `encodePixels`，在页面这边把像素压成图片（webp，WebKit 不支持时是 PNG），`PdfExcerpt.ts` 发到白板前调用。
- 新文件 `app/src/core/research/BoardPicker.tsx`：`chooseBoard()` 定下往哪块白板放。只开着一块白板就是它；开着几块时弹出一个可打字筛选的列表（和「移动到哪个文件夹」同一种），上次选的排在最前，其次是主编辑区正显示的那块；关掉列表就什么都不发。只列现在开着的白板。
- 测试：`PdfView.test.tsx` 的假引擎改成和真的一样（要它压成 bmp 以外的格式就失败），框选发到白板那条改为检查交出去的是原始像素；新增 `BoardPicker.test.tsx` 4 条。
- 实测（开发版）：后台线程出 1200×720 原始像素 62 毫秒，页面上压成 PNG 24 毫秒、81 KB，能解回原尺寸；旧写法在同一处重现了用户看到的报错。

### 79. 翻译代理可以自己填地址和端口（2026-11-13）

- 设置项 `translateProxy` 多了第三个值「自己填代理地址」；新设置项 `translateProxyUrl`（默认 `http://127.0.0.1:7890`），只在选了这一项时显示在设置页里。
- `app/src/core/research/Translate.ts`：`proxyAddress()` 把填的地址整理成联网组件要的写法，可以只写「地址:端口」。只认 HTTP 代理；SOCKS（`socks5://`）要给联网组件另加依赖，这次没加，填了会提示地址不对，不会发出请求。「哪个服务刚才连不上」的记录把代理地址也算进去，换了地址重新试。
- 没有新增联网对象。
- 测试：`Translate.test.ts` 新增 5 条（地址补全、四种认不出来的地址）。
- 实测（开发版）：填 `http://127.0.0.1:7890` 时请求经代理到了 Google；填没人监听的 `http://127.0.0.1:9` 时 3 毫秒失败。

### 80. 文件栏改名改成原位编辑；Mac 上回车改名（2026-11-13）

- `app/src/sub/FileManagerWindow.tsx`：改名不再弹窗。文件名在原位变成输入框，先选中扩展名前面那一段；回车或点别处确认，Esc 取消；名字没变或留空就不改。拼音选字时的回车不算确认。
- 快捷键：Windows、Linux 是 F2（回车照旧是打开）；Mac 上回车是改名（F2 也留着），打开用 ⌘↓，和访达一样。
- `app/src/components/research-file-menu.tsx`：右键菜单的「重命名」也走原位编辑。等菜单关完、并且不让它把焦点还给那一行之后才开始，不然输入框一出来就失焦，等于立刻确认。菜单上的快捷键提示在 Mac 上显示 ↩。
- 标签右键菜单里的「重命名」还是弹窗，这次没动。
- 测试：`FileManagerWindow.test.tsx` 新增 5 条，`research-file-menu.test.tsx` 改 2 条。

### 81. 白板和其他页面的标签栏对齐；收起面板的按钮换图标（2026-11-13）

- 原来白板模式下标签是离窗口上边 4px、高 28px 的一组小药丸，其他页面是 40px 高的一条、标签 34px 高，标签文字比红绿灯低约 4px。在白板和 PDF、文献库之间切换时，标签会上下跳、忽大忽小。
- 现在两种排法的标签都占同一条带子：离上边 6px、高 28px，文字中线在 20px，和 macOS 的红绿灯（中线约 19px）在一条线上。贴边排法顶上那一条相应从 40px 改成 34px（`DOCKED_TOP`），竖栏、侧栏、正文跟着上移 6px。右上角的浅色/深色按钮两种排法也在同一位置。
- `app/src/components/docked-area.tsx`：侧栏固定着时，卡片外侧那个按钮的作用是把面板收起来，图标从划掉的图钉换成「面板往左 / 往右收」；没固定（临时弹出）时仍是图钉，作用是固定。
- 没有新增测试（纯样式）。贴边排法顶上那一条的高度截开发版窗口量过是 34px；标签对齐和图标没法截到（当时没有开着的标签），要手测。

### 82. 「发到白板」改成点了就弹出白板菜单，没打开的白板也能选（2026-11-13）

- 第 78 节那个「开着几块白板才弹出来」的筛选列表去掉了：只开一块时不出现，用户看不出能选；没打开的白板也不在里面。
- 新文件 `app/src/core/research/BoardMenu.tsx`：选区菜单和批注卡片上的「发到白板」按钮点了都在按钮旁边弹出菜单，列出这个项目里的白板。开着的排在前面（上次发过去的最前，其次是主编辑区正显示的），分隔线下面是还没打开的（最近改过的在前，写着所在的文件夹）。圈文字时，选了白板才划高亮；不选就什么都不留。
- `app/src/core/research/BoardPicker.ts`（原 `BoardPicker.tsx`）：`listBoards()` 给出菜单里的各项，`resolveBoard()` 把选的那一项变成白板。没打开的白板在后台打开：标签排进主编辑区那一组，但不设成正显示的标签，用户正看着的 PDF 不动。
- 找白板要把研究文件夹扫一遍，所以鼠标一移到按钮上就先去找，两秒内不重复找。
- 测试：`BoardPicker.test.ts` 重写为 5 条；`PdfView.test.tsx` 两条发到白板的测试改成先弹菜单再选。
- 实测（开发版）：列出了研究文件夹里两块没打开的白板；选其中一块，24–44 毫秒打开，标签加进了主编辑区，正显示的标签没变。菜单弹出来的样子没法截（要点鼠标）。

### 83. PDF 摘录卡片（圈的字）画成一段引文（2026-11-13）

- 原来和文件卡片一个样：「PDF」小标签、大字写「第几页 · 论文名」、下面小字是原文，原文还带着 PDF 里一行一行的断行。
- `app/src/core/render/canvas2d/entityRenderer/FileCardRenderer.tsx`：新增 `renderQuoteCard`。原文是主体（13 号字，行距 1.55），左边一条竖线，卡片带一层很淡的同色底，出处缩成底下一行小字；不再有「PDF」标签和大标题。竖线和底色用卡片颜色：发上来时取那条高亮的颜色，没有颜色的旧卡片用高亮的默认黄，之后用调色板改卡片颜色也跟着变。新卡片宽 320（原来 280），高度按行数算（`quoteCardSize`）。
- `app/src/core/research/FileCardContent.ts`：新增 `joinPdfLines`，把按页面断开的几行接回一段。中文两行之间不加空格；行尾的连字符保留、后面直接接上（分不清是复合词本来就有的还是排版拆词，保留不丢字符）；软连字符连同换行去掉。发到白板时存的就是接好的；旧卡片在画的时候接，不改存的内容。
- 出处的写法从「第 1 页 · main」改成「main · 第 1 页」；已有卡片存的是旧写法，不变。
- 框下来的图不受影响，还是图片卡片。
- 测试：`FileCardRenderer.test.ts` 新增 3 条，`FileCardContent.test.ts` 新增 3 条。
- 实测（开发版）：把 `测试白板2` 里一张旧的摘录卡片放大到 200% 截了窗口，淡黄底、黄色竖线、原文接成一段、底下一行出处，都在卡片里。

### 84（main）. 补记：本机 AI 程序（ACP）接入（2026-11-05～11-06）

（第 84～87 节有两份：这四节是 11-14 以后在 `main` 上记的，再往下是同一段时间在 `stage-summary` 上记的，合并时编号不改。）

这一节是合并进主线时补写的，后续的改动见第 25、34、35 节。

- AI 面板除了自己填的 AI 接口，还能用这台电脑上装好、登录好的 AI 程序（Codex、Claude Code 等），通过 ACP（Agent Client Protocol）对话。新增依赖 `@agentclientprotocol/sdk` 2.4.0。
- `app/src-tauri/src/local_agent.rs`：
  - 固定的 7 个程序目录（Codex、Claude Code 实测过，其余 5 个标「未实测」），不能填自定义命令；手动指定的位置也必须是目录里那个程序名。
  - 从登录 shell 的 PATH、当前 PATH 和常见的安装目录里找程序。找程序的做法部分改写自 Agentero（MIT），文件开头有注明。
  - 启动、写入、停止、打开终端四个命令。程序在研究文件夹里运行，用账号真实的 HOME。
  - 每个程序单独一个进程组；停止时先发 SIGTERM，2 秒后还在就 SIGKILL；退出程序时全部停掉。
- `app/src/core/service/dataManageService/aiEngine/LocalAgent.ts`、`LocalAgentTransport.ts`：ACP 连接和 AI 面板的对话通道。一个面板一个进程，一段对话一个会话。判断「是不是白板工具」只认转接器设的固定字段，不看 AI 程序自己填的参数。
- 界面：设置 → AI 多了「AI 来源」和「本机 AI 程序」页（在终端中安装、登录，复制安装命令，手动指定位置）；AI 面板标题下面可以切换来源，输入框上方显示连接状态。
- Codex、Claude Code 和它们的转接器都不打进安装包，由用户自己安装。

### 85（main）. 内测安装包：改名 LabWeave、版本号 0.1.0、本机签名、新图标（2026-11-14）

第一次打安装包发给内测的人。原来的名字「Research Workbench」、版本号 `4.2.6-alpha1` 和图标都是上游或早期留下的。

- `app/src-tauri/tauri.conf.json`：
  - `productName` 改成 `LabWeave`，决定 `.app`、安装包的文件名和菜单栏上的名字；`.prg` 文件类型的名字改成 `LabWeave Workspace`。
  - `version` 改成 `0.1.0`，从这版起用自己的版本号。代码里版本号只用来显示。
  - `identifier` 不变（`com.ai4know.researchworkbench`）。设置和数据存在哪是按它定的，已有的数据照常能用。
  - `bundle.macOS.signingIdentity` 设为 `-`（ad-hoc 签名，不用证书，签名里没有姓名、账号和团队编号）。完全没签名的程序从网上下载后，在苹果芯片的 Mac 上会被系统说成「已损坏」。
  - `bundle.macOS.hardenedRuntime` 设为 `false`。强化运行时是公证才需要的；开着又没配权限文件，可能拦住「在终端中安装」（它通过 `osascript` 让「终端」执行命令）。以后用正式证书签名、公证时要改回来，并补权限文件。
- 图标换成 LabWeave 的「织结」（朱橙色织结、暖白底）：
  - `app/src-tauri/icons/` 里 `icon.icns`、`icon.png`、`32x32.png`、`64x64.png`、`128x128.png`、`128x128@2x.png`：原图是铺满的方图，按 macOS 的图标规范缩进 1024 画布中间 824×824 的圆角方块，四周留边、带一点阴影。`icon.icns` 用 `iconutil` 生成，含 10 个尺寸。
  - `icon.ico`、`Square*Logo.png`、`StoreLogo.png`：用原样的方图。
  - `app/src/assets/icon.png`（设置 →「关于」里那张）：只有圆角方块，512×512。
  - `icons/ios/` 和 `gen/android/` 里手机用的图标没换，这两个平台不打包。
- 没改的：界面里的「科研工作台」/ Research Workbench 文案；「关于」页上的 Project Graph 字样；安装窗口的背景图（上面还写着 Project Graph）。
- 没验证：没有跑打包（约定 AI 不跑 build）。安装包能不能打出来、签名后别人第一次打开看到什么提示、安装包版里「在终端中安装」能不能用、图标在程序坞里的样子，都要打包后手测。
- 检查：Rust 测试 83 条通过（改完配置和图标后各编译一次）；`prettier --check` 通过。

### 86（main）. 分支链合回主线，主线改名 `main`（2026-11-14）

- `zotero-sync`（`358ce69e`）已经包含原主线 `research-shell` 的全部提交，主线直接快进到它，一次并入了 `acp-local-agent` → `file-features` → `pdf-reader` → `literature-library` → `zotero-sync` 这条分支链上的 91 个提交。
- GitHub 上的默认分支从 `research-shell` 改名为 `main`。以后新分支都从 `main` 拉，做完测过再合回 `main`，不再一条接一条往下套。
- `.github/workflows/check.yml`：触发检查的分支从 `[research-shell, acp-local-agent]` 改成 `[main]`。

### 87（main）. Windows 安装程序不再改用户的 PATH（2026-11-15）

- 原来：上游留下的 `app/src-tauri/nsis/installer.nsh` 在安装后用 `setx` 把安装目录加进当前用户的 PATH，卸载时再用 `setx` 写回去。`setx` 会把超过 1024 个字符的值截断，PATH 长的电脑装一次就可能丢掉后面的条目。
- 上游这样做是为了能在命令行里直接叫出程序。我们的安装包不带命令行入口，用不到。
- 现在：删掉 `installer.nsh`，`app/src-tauri/tauri.conf.json` 里去掉 `bundle.windows.nsis.installerHooks`。安装和卸载都不再碰 PATH。
- 还没有人装过 Windows 版，所以没有「旧版装过、卸载时要清 PATH」的情况。
- 没验证：Windows 安装包还没打过，这一处只确认了配置能被读懂（Rust 测试编译通过）。

### 84. 活动记录：项目里干了什么，程序自己记进 `.workbench/活动记录.jsonl`（2026-11-14）

主线第 ① 步（任务书在方案仓库的 `主线-任务书.md`）。只写文件，没有界面。

- 新文件 `app/src/core/research/ActivityLog.ts`：
  - **记什么**：白板上加、改、删卡片（分组框也算）；从 PDF 发到白板的摘录；PDF 上加、改、删批注；笔记保存；文献库加论文；右键给卡片标「进展 / 问题 / 想法」。
  - **怎么记**：比出来的。每次保存后把内容交给它，它和「上次记到哪」比，多了、改了、少了的各记一行。只挪位置、改大小、换颜色不记。剪切再粘贴会给卡片换编号：少掉的和多出来的内容一样，就当成同一张，不记。
  - **什么时候写**：攒着，停手 2 分钟或最多 10 分钟写一批；关掉白板、切项目、关程序时立刻写。一张卡片打一段话中间存了很多回，只记最后的样子。
  - **「上次记到哪」**存在 `.workbench/活动记录.状态.json`。程序崩了、别处改了白板文件，下次打开那块白板或那篇 PDF 时会补记；第一次见到一块白板只记下现状，不把已有的卡片算成新加。
  - 每行的字段：`at`（时间，带时区）、`project`、`kind`、`where`（白板和卡片编号 / 文件、页、批注编号 / 文献库里的条目）、`title`、`text`（最多 300 字）、`more`。
  - 写不成时只提示一次、攒着下次再写，不影响保存本身。
- 挂上的地方：
  - `app/src/core/Project.tsx`：`save()`、`saveAs()` 写盘成功后发一个 `saved` 事件，带上这次存盘的卡片数据。没人听时（命令行）什么也不发生。
  - `app/src/core/research/DocumentTab.tsx`：批注读进来后、批注和笔记存成功后各一行。
  - `app/src/core/research/Library.ts`：`createItem` 成功后一行。Zotero 同步写进来的论文不走这里，不记。
  - `app/src/App.tsx`：启动时开始记；开着的白板变了就告诉记录模块；窗口销毁前把攒着的写掉（Mac 菜单的「退出」走的也是这一处）。
  - `app/src/core/research/ResearchSession.ts`：换项目前把攒着的写进原项目。
  - `app/src/components/context-menu-content.tsx`：选中卡片时右键多一项「标成… → 进展 / 问题 / 想法」。标记只记进活动记录，不改白板。
- `app/src/core/research/AiSidecarBuilder.ts`：从 PDF 发上来的摘录卡片，文字版（`.ai.json`、`dump_workspace`）里的 `file` 多了 `page` 和 `annotation`，写明摘自哪一页、哪条批注。
- 这一版不记：连线、卡片进出分组；是用户改的还是 AI 改的。
- 测试：新增 `ActivityLog.test.ts` 18 条。
- 实测（从这个工作树启动开发版，用临时代码在一块白板上加、改、删一张卡片）：第一次只写了「记到哪」（946 字节，4 张已有卡片），没有记录；之后三次保存各追加一行（`card.add`、`card.edit`、`card.delete`），白板恢复原样。批注、笔记、文献库、右键标记、两分钟定时和退出时写盘这几条只有单元测试，没有在真程序里跑。

### 85. 快照：项目里每块白板留一份；画布上「自上次以来」（2026-11-14）

主线第 ② 步。

- 新文件 `app/src/core/research/Snapshot.ts`：
  - 快照放在 `项目文件夹/.workbench/快照/`。一次快照一个文件夹（名字是「日期 时分」），里面是每块白板拿掉图片和缩略图后的文件、它的文字版（`.ai.json`），和一份 `清单.json`（什么时候拍、为什么拍、每块白板几张卡片、每个图片附件对应哪个图片文件）。
  - 图片统一放在 `快照/图片/`，文件名是内容的 SHA-256。同一张图只存一份：粘贴出来的同一张图附件编号不同，也认得出；以前的快照存过的不再写。
  - 清单最后写，没有清单的文件夹当作没拍完，不算数。
  - `joinBoard` 能把拆开的白板和图片拼回完整的白板文件（这次只做对比，界面上还不能打开旧快照）。
  - 开着的白板用当前内容（哪怕还没存），没开的读文件。
  - 自动拍：程序启动 20 秒后、之后每 6 小时、每次换项目后各查一次。从没拍过、或者最近一份超过 7 天，而且白板和上一份比有变化，就拍一份。项目里一张卡片都没有时不拍第一份。
- 新文件 `app/src/core/research/SnapshotDiff.ts`：拿现在的白板和最近一份快照的文字版比，在画布上标出来——新加的卡片描一圈绿边，改过的右上角一个橙色小点，删掉的在原位置留一个淡影和标题。「改没改」和活动记录用同一个标准（只看内容，挪位置不算；剪切再粘贴的不算新加和删除）。白板在改的时候最多每半秒重新比一次。
- 新文件 `app/src/core/research/SinceLastToggle.tsx`：白板左下角状态条上多了两个按钮。「自上次以来」是开关，开着时写着「新 n · 改 n · 删 n」；相机是「现在拍一份快照」。还没有快照时开关是灰的。草稿和研究文件夹外临时打开的白板不显示这两个按钮。
- 接上的地方：`app/src/core/render/canvas2d/renderer.tsx`（画完卡片后加一步）、`app/src/components/docked-area.tsx`（状态条里放按钮）、`app/src/App.tsx`（启动自动拍的定时检查）。
- `app/src/core/research/ActivityLog.ts`：拍快照记一行 `snapshot`；把「卡片指纹」拆成 `sidecarItems`，对比和记录共用。
- 顺手修：`app/src/sub/FileManagerWindow.tsx` 改名结束后把焦点还给那一行时，如果用户已经点进了别的输入框就不抢。原来在机器忙的时候，紧接着开的改名框会被这一下弄得立刻失焦、当场确认；这条在整套测试里偶尔失败。测试里等输入框出现再往下走。
- 测试：新增 `Snapshot.test.ts` 9 条、`SnapshotDiff.test.ts` 6 条。
- 实测（从这个工作树启动开发版，用临时代码跑）：两块白板的项目拍一份 157 毫秒；2.97 MB 的白板文件拆出来是 4 KB 的白板文件加图片，四个图片附件里两个内容相同、只存了一份（图片共 1.8 MB）；紧接着再拍一份只多了约 11 KB。加一张、改一张、删一张后打开对比，数字是「新 1 · 改 1 · 删 1」，状态条上显示的也是这个。画布上三种标记的样子没截到图（当时窗口没露出来），自动拍和两个按钮的点按也没在真程序里试。

### 86. 给 AI 的「怎么做汇报」说明和五个只读工具（2026-11-15）

主线第 ③ 步。

- 新文件 `app/src/core/research/ReportGuide.ts`：一份「怎么写阶段小结」的说明（先取哪些材料、报告分哪四节、出处链接怎么带、没有记录的不写）。平时不放进系统说明，AI 要写小结时通过工具来取。另有一句提示 `REPORT_GUIDE_HINT`（「写小结、周报、汇报前先调用 read_report_guide」），程序自带的 AI（`AIEngine.tsx` 的 `RESEARCH_ASSISTANT_GUIDE`，接着的本机 Claude Code、Codex 也用它）和 MCP 的说明（`cli/ProjectGraphMcpServer.ts`）各放了这一句，是同一个常量。
- 工具目录（`BuiltInToolRegistry.ts`、`BuiltInToolExecutors.tsx`）加了五个只读工具，自带 AI 和 MCP 都能用，工具总数 36 → 41：
  - `read_report_guide`：取上面那份说明。
  - `read_activity_log`：读一段时间的活动记录（`days`，或 `since`、`until`；都不填是最近 7 天），可以按种类筛。按时间排好，带各种活动的条数、记录从哪天开始、每条能点回原处的链接；一次最多 300 条，读不完时告诉从哪接着读。
  - `list_snapshots`：列出项目里的快照。
  - `compare_snapshots`：比两份快照，或一份快照和现在。每块白板新加、改过、删掉的卡片（改过的带原来的样子），新连上和断开的连线；白板改了名认得出来；读不了的白板单独标出来。「改没改」和活动记录、画布上的「自上次以来」是同一个标准。
  - `read_annotations`：读一篇 PDF 上自己划的批注；不指定时列出哪些 PDF 有批注、各几条。
- 新文件 `app/src/core/research/ReportTools.ts`：这几个工具背后的逻辑，以及链接的写法（`rwb://open?project=…&path=…&target=…` 等四种；中文不转码，空格、括号这些会截断 Markdown 链接的字符转码）。链接点了能跳转是第 ④ 步的事。
- 新文件 `app/src/core/research/ProjectRecord.ts`：把活动记录和快照「在盘上是什么样、怎么读」的那部分从 `ActivityLog.ts`、`Snapshot.ts` 里挪出来（原样挪，两个文件照旧导出这些名字）。原因：命令行（外部 AI 走 MCP、程序没开时）也要读这些文件，而那两个文件引着界面和桌面端接口，命令行里带不进去。
- 这些工具只通过白板自带的文件接口读 `项目文件夹/.workbench/` 下的文件，所以程序没开时也能用。一处例外：文献库里 PDF 的批注存在程序数据目录里，只有桌面端读得到；程序没开时 `read_annotations` 退一步，给出活动记录里记下的那部分（每条开头 300 字），并标明 `partial`。
- 测试：新增 `ReportTools.test.ts` 15 条；`cli/ProjectGraphCli.test.ts` 加一条真的起命令行、对一块没打开的白板把这几个工具各调一遍；四组写死工具名单的测试和那条逐字核对系统说明的测试跟着改。
- 实测（不经过模型，在本机起 MCP 服务直接调）：程序没开时和程序开着时（调用转进程序里执行）各调了一遍五个工具，对的是一个真项目：读到活动记录、3 份快照、快照和现在的差别（新加 2 张卡片、新连 2 条线）、一篇 PDF 的 3 条批注；程序开着时读文献库里一篇 PDF 的批注走的是程序的批注接口，没有报错。没有让真的模型来调，AI 会不会照说明去用这些工具要手测。

### 87. 阶段小结：一键让 AI 写报告存进「我的进展」，报告里的链接能跳，再转成 PPT（2026-11-15）

主线第 ④ 步。

- 新文件 `app/src/core/research/StageSummary.ts`：
  - 默认范围：从上一次小结写到的地方（活动记录里最后一条 `summary`）到现在；没做过小结就从最早的记录；没有记录是 7 天前。
  - 开始时先把攒着没写的活动落盘、拍一份快照（原因记成 `summary`），挑一份快照做对比（范围开头之前最近的一份，没有就用范围里最早的），然后把一段话交给 AI 面板发出去。这段话第一行是「【阶段小结】起 ~ 止」，后面写明先调 `read_report_guide`、读哪段活动记录、比哪两份快照。
  - AI 的回答存成 `我的进展/日期 阶段小结.md`：去掉标题前的客套话、代码块外壳和模型自己写的属性，最前面换成程序填的属性（类型、日期、范围、项目、快照）。同一份再存一次不会多出文件；同一天的第二份文件名加序号。存下来时在活动记录里记一行 `summary`（带范围和快照），下一次小结从这里接着算。
  - 「我的进展」默认是项目文件夹同一级的文件夹，新设置项 `progressFolderPath` 可以改（设置 → 第一页）；第一次存报告时弹窗问一次。
  - 出 PPT：把一段带着报告路径的话（「【出 PPT】路径」）发给 AI，让它把报告改写成一页一页的提纲（JSON）；程序把提纲转成 `.pptx` 放在报告旁边。提纲里指定了卡片的页，用那张卡片的截图当配图（只能截 AI 面板所在那块白板上的卡片）。只往「我的进展」里现成的报告旁边写。
- 新文件 `app/src/core/research/SlidesExport.ts`：提纲转 `.pptx`。没有加库，用程序里已有的 zip.js 按 Office 的文件格式拼（一个母版、一个空白版式、一套主题，每页一个标题框、一个要点框、可选一张图）。
- 新文件 `app/src/core/research/StageSummaryPanel.tsx`：竖栏按钮弹出来的那一小块（看默认范围、改起止日期、开始写），和 AI 回答下面的按钮（报告下面是「存进我的进展」「出 PPT」，提纲下面是「转成 PPT 文件」）。AI 回答完时自动存报告并在标签页里打开、自动转 PPT；回答不像一份写完的报告（被停掉、报错）时不自动存。
- `app/src/components/activity-rail.tsx`：竖栏多一个「阶段小结」按钮，没开白板时是灰的。
- `app/src/sub/AIWindow.tsx`：接收要发的话（会话读好、不在回答中时直接发，发不了就放进输入框并提示）；回答完成时通知上面的逻辑；回答下面放按钮。
- 新文件 `app/src/core/research/ReportLinks.ts`：打开 `rwb://open?project=…&path=…` 这类链接——白板上的卡片（打开白板、把镜头对过去）、PDF 的页和批注、文献库里的 PDF、笔记。项目按文件夹名找，认项目列表里别的项目；路径不能跑到项目、文献库、「我的进展」外面；卡片已经删掉时提示一句，不报错。白板标签页刚切到前面时画布宽高还是 0，要等它排好再定位（否则算出 NaN，视野被重置）。
- 补上链接原来的三个缺口：
  - 笔记里点 `rwb://` 没反应：`app/src/core/research/DocumentView.tsx` 的阅读模式和实时预览都接上了。
  - 同一个网址一次运行只处理一回：`app/src/core/service/dataFileService/DeepLinkHandler.ts` 改成只挡 1 秒内的重复（系统偶尔连递两次），隔一会儿再点照常打开。
  - 只会打开白板：系统递进来的链接也先交给 `ReportLinks`，PDF、笔记、文献库、别的项目都能开。
- 新文件 `app/src/core/research/ReportLinkMarkdown.tsx`：AI 面板里的回答也会带这些链接。面板渲染 Markdown 用的 Streamdown 默认只认 http 这类协议，`rwb://` 会被去掉、显示成「[blocked]」，所以放行了这个协议，并换掉链接的部件：`rwb://` 在程序里跳；网页链接先弹窗确认，再用系统浏览器打开（原来是组件自带的确认框）。
- `app/src/core/research/ProjectRecord.ts`、`ActivityLog.ts`：活动种类加 `summary`；`app/src/core/Tab.tsx` 加一个只读的 `looping`（截图会把白板的画面循环停掉，原来在跑的要接着跑）。
- 修了一个原来就有的问题（`aiEngine/BuiltInToolRegistry.ts`）：工具的执行代码是第一次调用时才加载的，原来每次调用各自发起一次加载。模型一步里并行调几个工具时，桌面端（WebKit）会让后几次在模块还没执行完时就拿到它，报「Cannot access uninitialized variable」——每次启动后的第一批并行调用，除了第一个全失败。改成只加载一次、大家等同一个。
- 文案：`research.stageSummary.*`、`research.reportLink.*`、`research.shell.rail.summary*`、`research.ai.link.confirm`、`settings.progressFolderPath`。
- 测试：新增 `StageSummary.test.ts` 15 条、`SlidesExport.test.ts` 3 条、`ReportLinks.test.ts` 11 条、`ReportLinkMarkdown.test.tsx` 2 条，`ReportTools.test.ts` 加 1 条。
- 实测（从这个工作树启动开发版，用一套隔离的程序数据目录、一个临时项目和一个本机的假模型服务，没有用到真的密钥和真的项目）：从「开始写」到报告存好并打开约 0.4 秒（假模型立刻回话）；模型一步里并行调了五个工具，修好后都拿到了结果；报告的属性、正文、链接在标签页里都对，AI 面板里链接不再是「[blocked]」；白板不在前面时点卡片链接，白板切到前面、镜头对到卡片上；点已删卡片的链接提示「这张卡片已经不在了」；点笔记链接打开笔记；出 PPT 约 2 秒，文件里 4 页、2 张卡片截图，系统预览（QuickLook）能渲染。没有在 PowerPoint、Keynote 里打开过；真的模型写得怎么样、第一次问放哪的弹窗、竖栏按钮和日期框的点按都没试。

### 88. 快照加「节点」：对比永远和上一个节点比（2026-11-20）

主线第 ⑤ 步（第二版的第一步）。

- `app/src/core/research/ProjectRecord.ts`：
  - 快照清单多一段可选的节点信息 `node`：类型（`meeting` 组会、`weekly` 周报、`review` 自己复盘）、显示用的名字、`since`（这个节点和哪份快照比的）、用户的原话、要讲的和不讲的。拍的原因多一种 `node`。没有这一段的旧清单照常能读。
  - 新函数：`isNode`（是不是节点；加节点信息之前做阶段小结时拍的 `summary` 也算）、`baselineOf`（现在该和哪份比：最近的节点，一个节点都没有时用最早的那份）、`sinceOf`（一个节点当初和哪份比）、`nodeSince`（定格一个节点时它该和哪份比：同一天已经定格过同一种类型的，照抄那一次的基准，所以重新定格不推基准）、`replacedNodes`（被同一天同类型的后一次定格顶替掉的）。
- `app/src/core/research/Snapshot.ts`：
  - `writeSnapshot`、`takeSnapshot` 能带节点信息，「和哪份比」由程序算好一起写进清单；新增 `takeNode`、`nodeTitle`、`currentBaseline`。
  - 定格节点时如果正好有一份快照在拍（比如自动拍的），原来会直接拿那一份当结果，现在等它拍完再拍，免得节点信息丢掉。
  - 活动记录里 `snapshot` 那一行，节点多记一个名字。
- `app/src/core/research/StageSummary.ts`：做阶段小结时拍的那份改成定格一个「组会」节点；交给 AI 的对比起点改用节点记下的 `since`。去掉按日期范围挑快照的 `baselineSnapshot`。
- `app/src/core/research/SinceLastToggle.tsx`：白板状态条上的开关改叫「自上次小结以来」，和上一个节点比，鼠标移上去写明是和哪个节点比；一次小结都没做过时和最早的那份快照比。相机拍的只是留底，不换基准，提示里写明了。
- `app/src/core/research/ReportTools.ts`、`aiEngine/BuiltInToolRegistry.ts`、`ReportGuide.ts`：
  - `list_snapshots` 的返回里，节点多带 `node`（类型、名字、`since`、原话、`replacedBy`），另给 `baseline`（现在的基准）。
  - `compare_snapshots` 不填 `from` 时：`to` 是节点就用它当初比的那一份，不是节点用前一份；`to` 也不填就用上一个节点（原来是最近一份）。返回里的 `from`、`to` 是节点时带上名字。
  - 给 AI 的说明里加两句：用户说「自上次小结以来」时 `from` 用 `baseline`；节点上的原话可以当材料用。
- 文案：`research.snapshot.since`、`none`、`takeHint` 改了，`sinceHint` 拆成 `sinceNodeHint`、`sinceFirstHint`；新增 `research.stageNode.types.*`。
- 测试：`Snapshot.test.ts` 加 4 条，`ReportTools.test.ts` 加 2 条；`StageSummary.test.ts` 去掉 `baselineSnapshot` 的 1 条、改 1 条。

### 89. 阶段小结改成在画布上整理：没变的卡片压暗，角落一张素材卡片挑要讲的（2026-11-20）

主线第 ⑥ 步。

- 新文件 `app/src/core/research/StageReview.ts`：整理的逻辑。
  - 进入整理时定好和哪份快照比（今天已经定格过同一种类型的节点，就接着改那一次：基准和它一样，上次去掉的、敲的原话带回来）。
  - 列出上个节点以来的事：这块白板上新加的、改过的、右键标记过的卡片（标记过的排最前）；别的白板有变化的各一条；从活动记录里把每篇论文归并成一条（几条批注、几段摘录）、每篇改过的笔记一条。
  - 勾选：默认全要，去掉的记在 `dropped` 里；「只讲选中的」「不讲选中的」照画布上选中的卡片来。
  - 定格：把类型、原话、要讲的和不讲的写进节点；「只定格」不调 AI，「定格并生成汇报」定格后接到现有的那条路（AI 在对话面板里写）。
- 新文件 `app/src/core/research/StageReviewTray.tsx`：浮在白板右下角的素材卡片。清单、勾选、两个按选区操作的按钮、原话输入框、节点类型、两个定格按钮。它不拦画布，白板改了清单跟着变。
- `app/src/core/research/SnapshotDiff.ts`：整理时多两种画法——没变的卡片盖一层半透明的背景色（压暗），去掉不讲的也压暗并描一圈灰边；右键标记过的不压。分组框不压（会连里面的新卡片一起盖住）。对外多给 `sinceLastLive`（现在比出来的差别和白板上的卡片）、`setSinceLastDropped`。
- `app/src/components/activity-rail.tsx`：竖栏的「阶段小结」按钮不再弹选日期的那一小块，点了直接进整理，再点一次退出；正在看 PDF、笔记时会把项目里开着的白板切到前面。
- `app/src/components/docked-area.tsx`：白板区域挂上素材卡片，右侧栏固定显示时让开它。
- `app/src/core/research/SinceLastToggle.tsx`：整理时状态条上的开关不能点（画布上的标记归整理管）。
- `app/src/core/research/StageSummary.ts`、`StageSummaryPanel.tsx`：`startStageSummary` 能带上整理定好的节点和去掉的条目；给 AI 的话里多两行（用户的原话、不要写进报告的条目）。去掉选日期的 `StageSummaryForm`。
- `app/src/core/research/ProjectRecord.ts`：加 `nodeOnDay`（某一天已经定格过的同类型节点）。
- 文案：新增 `research.stageReview.*`；去掉 `research.stageSummary` 里选日期用的 10 条。
- 测试：新增 `StageReview.test.ts` 9 条；`SnapshotDiff.test.ts` 加 1 条、改 1 条；`StageSummary.test.ts` 加 1 条。
- 实测：用一套隔离的程序数据和临时项目启动了开发版，用临时代码（已删）加了三张卡片、改了一张、进入整理，程序里算出的基准和别处的条目是对的。没有截到画面：开发版的窗口被别的窗口盖住时页面不重画，截到的是旧画面。压暗、变灰、素材卡片的样子都没亲眼看过。

### 90. 阶段小结的汇报换成同伴的引擎：照勾选的材料在后台生成报告和 PPT，放进项目的「汇报」文件夹（2026-11-20）

主线第 ⑦ 步。汇报引擎出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号），只搬了引擎这一部分。

- 新文件 `app/src/core/research/ResearchReport.ts`（从他的同名文件搬来）：
  - 留下：给材料编号（S1、S2……，图片 I1、I2……）、调设置里配好的 AI、核对 AI 引用的编号（不对就让它重来一次）、草稿存进 `.workbench/report-jobs/`、导出、拿草稿重新导出。
  - 去掉：读周记录、读他那套旧快照的两条路。材料改成由调用方一条条加进来（`collectReportMaterials`）。
  - 改了：汇报放进 `项目/汇报/节点名/`（原来是带时间戳的文件夹）；同一个节点再生成一次，文件名加序号（`报告-2.md`、`汇报-2.pptx`、`素材-2/`），不盖掉上一份；`来源.json` 分开列用上的和没用上的材料；给 AI 的话换成针对节点小结的（没勾的不写、材料里没有的不编、打算不能写成做完了）；等 AI 的时间从 2 分钟放宽到 4 分钟。
- 新文件 `app/src/core/research/ResearchReportExport.ts`（从他的同名文件搬来）：生成 `.pptx` 的部分没动。报告的 Markdown 改了三处：开头加属性（类型、日期、范围、项目、快照）；每节后面的出处写成能点的链接（卡片、批注是 `rwb://`，笔记是相对路径）；放图的文件夹名由调用方给。
- 新文件 `app/src/core/research/ReportTask.tsx`（任务状态和小条取自他的 `ResearchProgressDialog.tsx`，对话框没搬）：汇报在后台生成，窗口底部正中一个小条显示进度，能取消；生成完能打开报告、PPT、文件夹；只是导出没成时能重新导出。生成完报告自动在标签页里打开。
- 新文件 `app/src/core/research/StageReport.ts`：把整理时勾选的条目编成材料，定格后把任务跑起来。
  - 材料的顺序：用户敲的原话 → 这块白板勾选的卡片（文字、备注、所在分组、来源文件；右键标记过的标签前面带【进展】【问题】【想法】）→ 勾选的卡片之间的连线 → 别的白板（新加、改过的卡片）→ 论文在上个节点以后动过的批注（每篇最多 40 条）→ 笔记正文。
  - 配图：带图的卡片（图片卡片、PDF 框选的摘录）用原图；一个分组里有两张以上要讲的，给这个分组截一张图（最多 6 张）。截图在退出整理之后截，题板上的压暗和描边不会截进去。
  - AI 接口没配好、已经有一份在生成、什么都没勾也没敲话时，不定格，直接提示。
- `app/src/core/research/StageReview.ts`、`StageReviewTray.tsx`：「定格并生成汇报」接到上面这条路；整理的状态里多留一份别的白板比出来的细节；有一份汇报正在生成时这个按钮不能点。
- 删掉旧的那条路：`StageSummary.ts`、`StageSummaryPanel.tsx`、`SlidesExport.ts` 和它们的测试；`sub/AIWindow.tsx` 里 AI 回答下面的「存进我的进展」「出 PPT」按钮和自动存报告；设置里「『我的进展』放哪」这一项（`progressFolderPath`）。
- `app/src/core/research/ReportLinks.ts`：不再读那个设置项；项目旁边的「我的进展」文件夹仍然认，第一版存下的旧报告和旧记录里的链接照样点得开。
- `app/src/core/research/ActivityLog.ts`：`汇报/` 里的文件保存不再记成「改了笔记」；生成一份汇报时记一行 `summary`，路径改成相对项目文件夹。
- `app/src/main.tsx`：挂上汇报的小条。
- 文案：新增 `research.report.*`；`research.stageSummary` 只留标题和「没选项目」；去掉 `settings.progressFolderPath`。
- 测试：新增 `ResearchReport.test.ts` 12 条、`ResearchReportExport.test.ts` 5 条、`StageReport.test.ts` 8 条、`ReportTask.test.ts` 5 条；`StageReview.test.ts` 换 1 条、改 1 条；随旧文件删掉 18 条。
- 没有调真的模型，也没有在开发版里走过这条路，只有单元测试。

### 91. 在画布上回看历史：把某个节点定格时的白板原样打开，标出它比再前一个节点变了什么（2026-11-21）

主线第 ⑧a 步。

- 新文件 `app/src/core/research/SnapshotBoard.ts`：项目有哪些节点（同一天同一种类型定格过几次的只算最后一次）、一个节点当初是和哪份快照比的（记着的那份不在了就往前找）、把快照里的一块白板拼回完整的白板文件（图片装回去）。
- 新文件 `app/src/core/research/LookbackBoard.ts`：
  - `LookbackBoard` 是一块只读的白板，继承自普通白板。地址用草稿的写法，所以程序里对草稿的那些保护照样成立：不自动保存、不备份、不进活动记录和快照、切换项目时关掉。
  - 另外三样：永远不会变成「未保存」（拖了、改了，关标签和关程序都不问要不要存）；「保存」「另存为」只提示这是回看；工作区编号换一个新的，AI 对话记录不和真的那块白板共用。
  - `openLookback` 打开回看：不指定节点就是最近的那个（也就是「上上次到上次」）；从一个回看切到另一个时镜头留在原处，旧的标签关掉。`leaveLookback` 关掉回看、把真的那块白板切到前面。
- 新文件 `app/src/core/research/NodeStrip.tsx`：回看时白板上方的节点条。从左到右是每个节点，最右边是「现在」；左右箭头切节点；下面一行写和谁比、新加改过删掉各几张、当时敲的原话；那个节点出过汇报就有「打开汇报」。
- `app/src/core/research/SnapshotDiff.ts`：加 `showSnapshotDiff`——拿两份快照的文字版直接比，不跟着白板的改动重新比（回看时白板是静止的；现算的话文件卡片的路径对不上）。画法没变。
- `app/src/core/research/SinceLastToggle.tsx`：状态条上加「回看」按钮，做过小结才亮，整理时不能点。
- `app/src/core/Project.tsx`：加一个 `tabName`（标签上不照「未命名 N」或文件名写的白板在这里给名字），普通白板不给。`App.tsx`、`ProjectTabs.tsx`、`core/research/BoardPicker.ts` 三处取名字的地方先看它。
- `app/src/core/research/BoardPicker.ts`：「发到哪块白板」的列表里不列回看白板（发过去存不下来）。
- `app/src/components/activity-rail.tsx`：正在回看时点「阶段小结」，用项目里开着的真白板，不在回看白板上整理。
- `app/src/components/docked-area.tsx`：白板区域挂上节点条。
- 文案：新增 `research.lookback.*`、`research.snapshot.errors.boardMissing`、`imageMissing`。
- 测试：新增 `SnapshotBoard.test.ts` 5 条、`LookbackBoard.test.ts` 7 条；`SnapshotDiff.test.ts` 加 1 条。`LookbackBoard.test.ts` 里的白板基类是假的，只验证了这一层自己的逻辑。
- 没有在开发版里打开过，节点条和回看的画面都没看过。

### 92. 回看的节点条和阶段小结的素材卡片让开显示着的右侧栏（2026-11-21）

在开发版里看回看历史时发现的：窗口窄的时候，节点条的右半截被右边的 AI 面板盖住。

- `app/src/components/docked-area.tsx`：右侧栏只要显示着（固定住的、临时弹出来的都算），浮在白板上的两个小件就让开它的宽度。原来只在「固定住」时让，而白板上的侧栏不管固不固定都是盖在画布上的。
- `app/src/core/research/NodeStrip.tsx`：节点条不再按整块白板居中，改成在让开左右侧栏以后剩下的那一段里居中。
- 阶段小结的素材卡片（`StageReviewTray`）用的是同一个让位的数，一起改了。
- 实测：用隔离的程序数据启动开发版，临时代码（已删）定格一个节点、打开回看、切到更早的节点、回到现在，都通；改之前和改之后各截了图。

### 93. 节点记录和便签：手填的进展、待办、问题、下一步，定格时跟着节点封存（2026-11-21）

主线第 ⑧b 步。解析和改写 Markdown 的部分、便签的外壳出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号）。

- 新文件 `app/src/core/research/NodeRecord.ts`（从他的 `WeeklyProgress.ts` 搬来）：
  - 记录存成 Markdown：`项目/进展记录/进行中.md` 是上个节点以后记的，定格时封存成 `进展记录/节点名.md`。分四节：进展、待办、问题与决定、下一步。
  - 留下：把 Markdown 读成一条条事项（勾没勾、标题、详细内容、关联的链接、图片）；加一条、勾一条、改一条时只动那一条占的几行，别的字、别的节、开头的属性、换行方式原样留着；链接只认项目里面的文件。
  - 去掉：按周分文件的那一套；经过 Rust 后端的读写（改成前端直接读写）。
  - 改了：存之前再读一遍文件，和当初读到的不一样（别处改过、在 Obsidian 里改过）就不覆盖；「问题」也带勾选框；打开关联的白板卡片改走报告链接的那条路。
  - 新加 `sealMarkdown`、`sealNodeRecord`：定格时把「进行中」封存进节点，没勾的待办、没勾的问题带到新的「进行中」，「下一步」里的变成待办；同一个节点再定格，按事项逐条补（认同一条看内容），不丢不重复；不属于哪一条的零散文字也留在封存的那份里。
- 新文件 `app/src/core/research/NodeRecordFloat.tsx`：便签。能拖、能收起、位置按项目记着（这部分出自他的事项浮窗）；顶上一个输入框，回车记一条，能选记成待办、进展、问题还是下一步，能顺手关联眼前的卡片、论文页、笔记；下面列出待办和各节最近几条，点勾完成；收起时一行写着几件待办、距上次小结几天。
- `app/src/core/research/StageReview.ts`：加 `freezeNode`——拍节点快照以后封存手填的记录；「只定格」和「定格并生成汇报」都走它。快照拍好了、记录没封存成时抛 `nodeRecord.sealFailed`，整理不退出，再定格一次会补上。活动记录里 `进展记录/` 下的保存不再列成「改过的笔记」。
- `app/src/core/research/StageReport.ts`、`StageReviewTray.tsx`：改用 `freezeNode`；封存没成时单独提示。
- `app/src/components/activity-rail.tsx`：竖栏加便签的开关。`app/src/App.tsx`：挂上便签。
- 文案：新增 `research.nodeRecord.*`。
- 测试：新增 `NodeRecord.test.ts` 17 条；`StageReview.test.ts` 加 1 条、改 2 条；`StageReport.test.ts` 改 1 条。他那 630 行测试里改条目、改链接和图片的部分这一步没搬，留到记录面板（⑧c）用到这些功能时再搬。
- 便签的界面没有在开发版里看过。

### 94. 写汇报时手填的记录和自动记的两份都用，对不上的地方单独列出来（2026-11-21）

主线第 ⑧d 步。

- `app/src/core/research/StageReview.ts`、`StageReviewTray.tsx`：整理时素材卡片多一组「你记的」，列出这个节点定格以后会封存进去的手记（「进行中」里的，加上今天同一个节点已经封存过的），默认全勾，能去掉；去掉的和卡片一样记进节点，下次进来还认得（编号照内容算）。整理着的时候在便签里又记了一条，这一组跟着变。
- `app/src/core/research/NodeRecord.ts`：加 `previewSealed`（不写文件，只算出这个节点封存以后会有哪些事项）；认「同一条」的办法对外可用。
- `app/src/core/research/StageReport.ts`：勾着的手记编进材料，排在用户的原话后面，标签以【手记·进展】【手记·待办】这样开头，内容里写明勾没勾；出处指回封存的那份记录。取材料时程序自己查一样：手记里关联的卡片已经不在这块白板上、关联的文件找不到了，记成一处「对不上」。
- `app/src/core/research/ResearchReport.ts`：
  - 草稿格式加一栏 `conflicts`（哪里对不上、有关的材料编号）。给 AI 的话里写明：手记和别的材料对不上时不要自己挑一边写，放进这一栏；没有手记时这一栏给空。
  - 新加 `settleConflicts` 核对这一栏：同时指到一条手记和一条别的材料的才算数，写进报告；只指到手记的、只指到别的材料的，不进正文，换成一句话放进待核对项；不存在的编号先去掉。这一栏写坏了不让整份草稿作废。
  - `来源.json` 里多记一项 `conflicts`；只在「对不上」里用到的材料也算用上了。
- `app/src/core/research/ResearchReportExport.ts`：报告在正文和「材料来源」之间多一节「两边对不上的地方」，每条后面跟着能点的出处；PPT 多一页。没有对不上的就没有这一节、这一页。
- 文案：`research.stageReview.records`、`recordDone`。
- 测试：`ResearchReport.test.ts` 加 3 条，`ResearchReportExport.test.ts` 加 2 条，`StageReport.test.ts` 加 2 条，`StageReview.test.ts` 加 1 条。
- AI 找「对不上」找得准不准，没有用真模型试过。

### 95. 在开发版里验便签和汇报时查出来的四处小问题（2026-11-21）

用隔离的程序数据启动开发版，临时代码（已删）在便签的输入框里填字回车、点勾、进整理、点「定格并生成汇报」，AI 用的是本机的一个假接口。便签、封存、带到下一段、手记进汇报、「两边对不上的地方」都走通了，另查出下面四处：

- `app/src/core/research/ReportTask.tsx`：汇报的小条原来在窗口底部正中，会压住白板状态条上的缩放按钮，窗口窄时还伸到右边的 AI 面板上。改成靠左、在状态条上面一行。
- `app/src/core/research/NodeRecord.ts`：
  - 关联当前内容时，选中了卡片的，链接的名字用卡片上的字（最多 30 个字），不再用白板的文件名。
  - 事项没写标题时，自动提炼标题不把挂在行尾的链接名字算进去（原来会变成「对比了两种取法 演示白板.prg」）。
  - 定格带到下一段时，同一句话记了两遍的只带一条。
- 测试：`NodeRecord.test.ts` 加 1 条、补 1 处。

### 96. 记录面板：看全、改一条、贴图、看以前的节点（2026-11-21）

主线第 ⑧c 步。界面、改一条的做法、认图片格式和贴图的部分出自同伴 cleverfool-rnh 的 PR（xw-Soleil/LabWeave 第 1 号）里的 `WeeklyProgressPanel.tsx`（`WeeklyProgressDialog`）和 `WeeklyProgressMedia.ts`。

- 新增 `app/src/core/research/NodeRecordPanel.tsx`：居中的窗口，分四节列出一段手填记录的全部事项。「进行中」那一段能加一条、改一条（标题、详细内容、关联的链接、图片）、勾完成；顶上切到以前的节点，看定格时封存的那一份，只能看。和同伴那一版不同的地方：
  - 选哪一周换成选哪个节点；封存的不能在这里改（没有表单、没有勾选框、没有「改」）。
  - 没有「AI 提炼标题」，没有从这里出汇报的按钮（汇报从「阶段小结」出）。
  - 没自己写标题的事项，不往文件里写一个和内容一样的标题：加一条时标题和提炼出来的一样就不写；改内容时原来的标题是提炼的，就让它跟着新内容重新提炼。
  - 文件在别处改过时：加一条会重读再加；勾一条会重读、提示再点一次；改一条存不进去，填的东西留着、提示复制出来重改。
  - 同一段重读时先留着旧的，不闪；标题框和链接框里输入法选字的那一下回车不提交。
- 新增 `app/src/core/research/NodeRecordMedia.ts`：事项里的图片。从电脑里选（一次最多 12 张，先把选中的都验过再开始存）、从剪贴板贴、出缩略图。图片存到 `进展记录/附件/<内容的指纹>.<后缀>`，同一张只存一份；本来就在项目文件夹里的不另存，直接链过去。只收 PNG、JPEG、WebP，单张不超过 8 MB、2500 万像素。同伴那边存图、读图走 Rust 命令，这里改成前端直接读写，没有新增 Rust 命令。
- `app/src/core/research/NodeRecord.ts`：加 `hasOwnTitle`（这一条是不是自己写了标题）。
- `app/src/core/research/NodeRecordFloat.tsx`：便签顶上加「查看全部」；点一条事项的字、点「N 张图」，在面板里打开并滚到那一条。面板的代码用到时才加载。
- 文案：`research.nodeRecord.showAll`、`inspect`、`imageCount`、`panel.*`，`errors` 里加图片的六条。
- 测试：`NodeRecordPanel.test.tsx`（新，15 条）、`NodeRecordMedia.test.ts`（新，10 条）；`NodeRecord.test.ts` 加 25 条，其中 23 条是照着同伴给 `WeeklyProgress.ts` 写的「改一条、加减链接和图片」那一组搬的。
- 竖栏没有另加按钮：面板从便签上的「查看全部」进。
- 界面没有在开发版里看过；剪贴板贴图、选图片的系统窗口、缩略图只在真程序里才走得到，单元测试里是假的。

### 97. 在开发版里验记录面板时看出来的三处（2026-11-22）

用隔离的程序数据启动开发版，临时代码（已删）点便签上的「查看全部」，在面板的表单里填字、点按钮、点铅笔、点勾选框、切下拉框，每步截窗口的图。功能都对；下面三处是看截图看出来的。

- `app/src/core/research/NodeRecord.ts`：加 `displayRecordItem`，定面板里一条事项怎么显示。原来标题用提炼出来的短标题、下面再把全部内容列一遍，没自己写标题的事项等于同一句话显示两遍，行尾链接的名字还会在内容里和链接上各出现一次。现在：没写标题的，第一行当标题，其余几行是内容；只是用来挂链接的字（第一行行尾的链接名、整行只有链接名的行）不算内容。
- `app/src/core/research/NodeRecordPanel.tsx`：
  - 用上面这个显示规则。
  - 打开时焦点落在面板自己身上，不再落在「看哪一段」的下拉框上（落在下拉框上，一按方向键就换了节点）；面板去掉外框线（原来焦点落到面板上时，整个窗口会出一圈蓝框）。
  - 做完的待办挪到「进展」一格以后不再划掉，和别的进展一个样子；只有勾掉的问题划掉。
- `app/src/core/research/NodeRecordFloat.tsx`：便签里同样只划掉勾掉的问题。
- 测试：`NodeRecord.test.ts` 加 1 条，`NodeRecordPanel.test.tsx` 补 2 处。

### 98. 文件侧栏里右键不再收起已展开的文件夹、不再弄丢右键菜单（2026-11-22）

- `app/src/sub/FileManagerWindow.tsx`：
  - 文件夹刷新（`version` 增加）时保留已读出来的条目，等新列表回来再替换，不再先清空成未加载状态——原来一清空就会把里面的子文件夹和文件行整批卸载重建，子文件夹的展开状态和刚弹出来的右键菜单宿主一起没了。
  - 鼠标移进挂在 Portal 里的右键菜单、下拉菜单时，不再当成重新进入文件栏触发 3 秒自动刷新。
- `app/src/core/research/SidePanels.ts`：左侧栏处于临时弹出状态时，面板里的右键菜单或下拉菜单开着（或者鼠标位置还在面板矩形内，哪怕模态菜单临时关掉了 `body` 的 `pointer-events`），不再在半秒后自动收回侧栏。
- 测试：`FileManagerWindow.test.tsx` 加 1 条（展开多层文件夹后右键文件、右键子文件夹，移进菜单并触发刷新，文件夹保持展开、菜单不消失；全部收起和定位文件照常），`SidePanels.test.ts` 加 1 条。

### 99. 白板里复制图片后再去别的软件复制新图片，粘贴时不再还贴旧图（2026-11-22）

- `app/src/core/service/dataManageService/copyEngine/copyEngine.tsx`、`VirtualClipboard.tsx`：判断用户复制白板对象之后有没有在外部程序复制新内容时，不再只比对系统剪贴板里的纯文本，而是按粘贴时的同一顺序（文件列表 → 文字 → 图片像素摘要）给系统剪贴板算指纹并比对，读完图片立即释放句柄。白板内连续粘贴、跨白板粘贴、剪切后贴回、原位粘贴都不变；外部新复制了图片、文字或文件时都会自动清掉旧的虚拟剪贴板改贴新的。
- 测试：`copyEngine.test.ts` 加 3 条（白板复制图 A → 连贴和跨板贴仍是图 A → 外部复制图 B → 贴出图 B；外部复制文字 → 贴出文字；外部复制文件 → 贴出文件）。

### 100. 开着 PDF 标签时进出「回看」或切换节点不再先跳到 PDF（2026-11-22）

- `app/src/core/TabWorkspace.tsx`、`app/src/core/research/LookbackBoard.ts`：
  - 原来 `openLookback` 只把回看白板塞进 `tabsAtom` 就调 `TabWorkspace.focus`，等外层渲染后的 `useEffect` 再补进当前焦点所在的标签组：分屏看 PDF 发完摘录后焦点组还在 PDF 那一边时，回看会被塞进 PDF 所在的分屏组；切换回看节点关掉上一张回看时，新标签还没进组，组里当前标签会先回退到旁边的 PDF 标签。
  - 原来 `leaveLookback` 先调 `await TabWorkspace.close` 再聚焦原白板，关标签的 500 毫秒等待期间组里会先激活旁边的 PDF 标签。
  - 现在 `TabWorkspace.open` 支持紧挨指定标签前面插入同一标签组并立即切过去，`openLookback` 走这条路直接进原白板所在的组；`leaveLookback` 先把原白板聚焦到前面，再关闭回看标签。
- 测试：`LookbackBoard.test.ts` 接入真实 `TabWorkspace` 与标签组状态，新增 1 条覆盖同组和左右分屏两种情形下进回看、切节点、退回原白板全过程不碰 PDF 标签。

### 101. 关程序时不再逐个关标签卡顿，确认后立刻藏窗口并在后台收尾退出（2026-11-22）

- 新增 `app/src/core/research/AppShutdown.ts`，改动 `app/src/App.tsx`、`app/src/core/TabWorkspace.tsx`、`app/src/core/service/dataFileService/AutoSaveBackupService.tsx`、`app/src/core/service/Settings.tsx`、`app/src/core/research/Snapshot.ts`、`app/src/core/research/NodeRecord.ts`、`app/src/core/research/NodeRecordMedia.ts`、`app/src/core/research/ResearchWorkspace.ts`：
  - 原来 `onCloseRequested` 用循环逐个调 `await closeTab(tab)`，每个标签都要走 `TabWorkspace.close` 的 500 毫秒延迟并激活下一个标签重新渲染，开着多个标签时要看它们一个接一个慢吞吞关完；而且如果排在后面的笔记取消关闭，排在前面的标签已经被关掉了。
  - 现在窗口显示着时先做完关闭前自动保存，并把所有未保存的白板、草稿、笔记和 PDF 批注一次性问完（任一处点取消或保存失败就原样留着，一个标签都不关）；确认关闭后先趁标签都在记下会话和窗口位置，随即调 `hide()` 让窗口立刻消失，再在后台等自动保存/备份、快照、便签与附件、活动记录、工作区与设置全部写完，调 `TabWorkspace.disposeAllForShutdown()` 一次性并行释放所有标签和工作区锁子进程，最后销毁窗口退出。
- 测试：新增 `AppShutdown.test.ts`（2 条：6 个标签关闭时自动保存、记会话、先藏窗口、等后台快照和记录写完再并行销毁退出；未保存草稿或文档取消关闭时所有标签原封不动），`TabWorkspace.test.tsx` 加 1 条（包含半途关闭倒计时中的标签在内一次性零延迟并行销毁）。

### 102. 论文里框出来的截图摘录卡片支持拖右下角调大小（2026-11-22）

- `app/src/core/stage/stageObject/entity/FileCardNode.tsx`、`app/src/core/render/canvas2d/entityRenderer/FileCardRenderer.tsx`、`app/src/core/service/controlService/controller/concrete/ControllerEntityResize.tsx`、`utilsControl.tsx`：
  - `FileCardNode` 实现 `ResizeAble`，仅对来自 PDF 的带图摘录卡片（`pdfPage > 0 && Boolean(attachmentId)`）开放 `canResize`，拖动右下角把手时按原长宽比等比缩放，短边最小停在 `imageMinSide`（60）；圈字的摘录卡片和普通 PDF / 图片 / 笔记文件卡片保持不可调大小。
  - `FileCardRenderer` 在选中可调大小的带图摘录卡片时，照 `ImageNode` 的样式画出右下角缩放把手与斜向双箭头。
  - `ControllerEntityResize` 与 `isClickedResizeRect` 统一通过 `isResizableEntity` 识别可调大小实体，并在松开鼠标且尺寸真有改动时调用 `historyManager.recordStep()`，让拖把手调大小可以撤销，也会触发自动保存把新尺寸写进 `.prg`；`ProjectRecord` 的卡片指纹本来就不含 `rect`，调大小不会算成内容改动。
- 测试：`FileCardNode.test.ts` 加 2 条（带图摘录等比缩放与最小尺寸限制、其余文件卡片不可调；经 `ControllerEntityResize` 拖动后存盘保持、指纹不变、撤销恢复原尺寸），`FileCardRenderer.test.ts` 加 1 条（只有选中的带图摘录卡片画缩放把手）。

### 103. 选中连线时支持拖动两头把手沿框边换边、四边中点吸附与重置回自动位置（2026-11-22）

- `app/src/core/research/ImageEdgeEndpoints.ts`、`app/src/core/service/controlService/controller/concrete/ControllerImageEdgeEndpoint.tsx`、`ControllerNodeEdit.tsx`、`ControllerEdgeEdit.tsx`、`ControllerSectionEdit.tsx`、`app/src/core/stage/stageObject/association/Edge.tsx`、`app/src/core/render/canvas2d/entityRenderer/edge/EdgeRenderer.tsx`、`StraightEdgeRenderer.tsx`、`app/src/core/render/canvas2d/renderer.tsx`：
  - 将选中 `LineEdge` 时的可拖动端点把手从图片放宽到文字框、文件卡片、分组框等所有矩形实体（连接点、背景图、自环、同组多条边散开、直角折线、折叠隐藏和只读模式保持不画把手）；图片端原有的框内瞄准逻辑保持不变。
  - 普通框的端点拖动时投影到四条边上行走，靠近四条边中点时吸附过去；拖回框中间区域或双击把手会恢复成 `(0.5, 0.5)` 自动位置并记录撤销步骤，双击把手时文字框编辑、打开文件、连线改字和分组改名都会让开。
  - 修掉 `Edge.bodyLine` 对已落在框边上的比例仍走 `getLineIntersectionPoint` 导致上下排布时右侧端点被拉回底边的问题，补全 `Edge.getNormalVectorByRate` 对 `0` / `1` 边界比例的法向量以及直线 SVG 导出的箭头方向；并把选中连线的把手移到节点 `evenodd` 裁剪区外绘制，避免文字框边上的圆点把手被裁掉一半。
- 测试：`ImageEdgeEndpoints.test.ts` 补充文字框、文件卡片、分组框及不画把手各情形，以及沿边拖动、四边中点吸附、拖回中间重置和双击重置测试；`Edge.test.ts` 补充上下文字框显式定在侧边时的端点保持测试。

### 104. 文字框支持靠左 / 居中 / 靠右水平对齐，右键菜单补齐字号调整与加粗（2026-11-22）

- `app/src/core/stage/stageObject/entity/TextNode.tsx`、`app/src/core/service/dataManageService/textNodeSmartTools.tsx`、`app/src/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister.tsx`、`app/src/core/render/canvas2d/basicRenderer/textRenderer.tsx`、`app/src/core/render/canvas2d/entityRenderer/textNode/TextNodeRenderer.tsx`、`app/src/core/research/InlineMathService.ts`、`app/src/core/service/controlService/controller/concrete/utilsControl.tsx`、`app/src/core/render/svg/SvgUtils.tsx`、`app/src/core/service/dataGenerateService/stageExportEngine/StageExportSvg.tsx`、`app/src/components/context-menu-content.tsx`、`app/src/locales/{zh_CN,en,zh_TW}.yml`：
  - `TextNode` 新增可序列化字段 `textAlign: "left" | "center" | "right" = "left"`，缺省与原有左对齐排版一致，旧白板文件打开不变。
  - 画布文字渲染、行内公式混排渲染（独立 `$$...$$` 块级公式保留数学居中惯例）、双击编辑时的 `<textarea>` 输入框、以及 SVG / PNG 导出统一按 `textAlign` 对齐，编辑框与 SVG 导出同时同步 `fontWeight`。
  - 选中一个或多个 `TextNode` 时，右键菜单新增文字样式组：靠左对齐、居中对齐、靠右对齐（当前项打勾）、字号大一档、字号小一档、加粗（全选加粗时打勾），支持多选批量生效与撤销；顺手修掉原字号快捷键先 `recordStep` 后改节点导致撤销错位的问题。
- 测试：新增 `TextNode.test.tsx`（3 条：旧文件默认靠左与序列化往返；画布、DOM 编辑框、SVG 导出三处对齐与加粗一致；多选改对齐 / 字号 / 加粗及逐步撤销恢复）。

### 105. 图片节点右键菜单支持向右转 90° 与向左转 90°（2026-11-22）

- `app/src/core/stage/stageObject/entity/ImageNode.tsx`、`app/src/components/context-menu-content.tsx`、`app/src/locales/{zh_CN,en,zh_TW}.yml`：
  - 选中一个或多个 `ImageNode` 时，右键菜单新增「向右转 90°」「向左转 90°」。旋转直接按整数像素转置生成新图像附件写进 `project.attachments` 并切换当前卡片的 `attachmentId`，不新增角度字段；共用原附件的其他卡片不受影响。
  - 旋转时保持图片中心坐标与 `scale` 不变、宽高互换，并同步旋转连到这张图上的 `Edge` 起点 / 终点比例（`(x, y)` 向右转成 `(1 - y, x)`、向左转成 `(y, 1 - x)`，中心 `(0.5, 0.5)` 不动）；PNG 仍存为无损 `image/png`，JPEG / WebP 按 `0.92` 质量重编码。多张图片一起旋转合为一步撤销，`project.attachments` 在会话内保留原附件，撤销后图片与连线端点一并恢复。
- 测试：`ImageNode.test.tsx` 加 2 条（RGBA 像素与端点比例正反旋转及转 4 次逐字节还原；共用附件隔离、中心与缩放保持、连线端点联动、存盘重开保持及撤销恢复原附件与连线）。

### 106. 文献库列表支持直接把论文 PDF 放到白板上（2026-11-22）

- 新增 `app/src/core/research/LibraryToBoard.ts`，改动 `app/src/core/research/LibraryView.tsx`、`app/src/core/research/BoardMenu.tsx`、`app/src/locales/{zh_CN,en,zh_TW}.yml`：
  - 文献库每行附件操作栏、右键菜单与右侧详情栏均新增「放到白板」入口；没有本地 PDF 的条目显示为置灰禁用，鼠标悬停说明原因。
  - 点击后复用 `BoardPicker` / `BoardMenu` 列出当前项目的已打开和未打开白板；选定后先登记活动记录监控，切到目标白板，再调 `createFileCards` 在白板当前视野中心（重叠时自动避开已有卡片）生成与文件面板拖放完全一致的 `FileCardNode`（双击打开论文、丢失提示与活动记录完全一致）。
- 测试：`LibraryView.test.tsx` 加 1 条（无 PDF 置灰与悬停说明、有 PDF 选白板发送），新增 `LibraryToBoard.test.ts`（1 条：先挂活动记录监控、切换白板、在视野中心避让后调 `createFileCards` 生成卡片）。

### 107. 修补设置写入追踪：立即调 `store.set` 并在退出时等全部写入完成（2026-11-22）

- `app/src/core/service/Settings.tsx`：第 101 节加退出收尾时把 `store.set(key, value)` 放进了微任务队列，导致修改 `Settings` 属性后紧接着同步检查底层存储的调用方还没拿到本次 `store.set`。改成同步发起 `store.set(key, value)`，再用集合记下所有尚未结束的写入 Promise 供 `flushSettings()` 等待并调 `store.save()`。
- 测试：`AppShutdown.test.ts`、`ReadingTheme.test.ts`、`LocalAgentTransport.test.ts` 全部通过。

### 108. 关程序时收尾出错也不会留下退不掉的进程；三处「是否保存更改？」合成一个（2026-11-22）

- `app/src/core/research/AppShutdown.ts`：
  - 原来窗口藏起来以后，后台收尾（活动记录、工作区列表、设置写盘）只要有一步出错就不往下走，窗口看不见、进程退不掉；「正在关闭」的标记在藏窗口之前就设上了，藏窗口这一步报错的话，之后再点关闭都没反应。
  - 现在记窗口位置、藏窗口失败都照样往下退。后台写盘某一步失败，后面几步照样写，写完把窗口重新亮出来，告诉用户哪些没写进去，让用户选「返回」（标签都还在，可以检查外接盘后再关）或「仍然退出」；窗口亮不出来就直接退出。销毁窗口失败时把窗口亮出来并报错，可以再关一次。
  - 「是否保存更改？」对话框、「已经暂存」提示、关程序时的「检测到未保存文件」对话框改成从文案文件取字，抽成 `confirmSaveBeforeClose()`；工作区名的取法 `researchWorkspaceName()` 从 `App.tsx` 挪到这里。
- `app/src/App.tsx`：点标签上的叉关白板时改用 `confirmSaveBeforeClose()`；原来对话框按 Esc 关掉（既没点保存也没点取消）会照样关标签，现在当成取消；保存后仍没存上也不关。
- `app/src/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister.tsx`：「关闭当前标签页」快捷键（默认不开）改用同一个对话框，关标签交给 `TabWorkspace.close()`，不再自己改标签列表；对话框里显示工作区名，不再显示 `file://` 地址。
- `app/src/locales/zh_CN.yml`、`en.yml`（`zh_TW.yml` 由 `sync-locales` 生成）：加 `research.shell.closePrompt` 一组文案。
- 测试：`AppShutdown.test.ts` 加 3 条（记窗口位置和藏窗口失败照样退出；后台写盘失败时亮出窗口，点「返回」标签都在、再关一次点「仍然退出」照样退出；销毁窗口失败后能再关一次）。

### 109. 回看切节点、回到现在不再卡住（2026-11-23）

- 新增 `app/src/core/research/ReactDevTracks.ts`，`app/src/main.tsx` 第一条 import 就是它：
  - 原来开发版里切一次节点会冻住界面十秒以上：React 19 的开发版给每次组件更新写性能记录，记录里带着前后两份 props 的逐项对比，而标签栏、状态条这些组件的 props 里有整块白板，换一块白板就把两块白板从头比到尾再复制一份。卡片越多越久，记录还一直留在内存里。现在赶在 React 载入之前关掉它。打包版的 React 本来就不记，不受影响。
- `app/src/core/research/SnapshotBoard.ts`、`LookbackBoard.ts`、`Snapshot.ts`、`ProjectRecord.ts`：
  - 原来打开一个节点要先把图片一张接一张读出来、打成一个完整的白板文件、再拆开读，30 张图要来回近百次。现在图片直接交给白板，不再打包；快照清单、白板文件、文字版、图片一起读；眼前开着的白板里已有的图片（内容指纹对得上的）直接拿来用，不再读文件。`joinBoard()` 用不到了，去掉；`snapshotBoardFile()` 换成 `readSnapshotBoardContent()`。
- `app/src/core/stage/Canvas.tsx`：白板关掉时摘掉它挂在窗口上的键盘和失焦监听。原来关掉的白板（每看一个节点就关一块）连同它的图片一直留在内存里。
- 测试：新增 `ReactDevTracks.test.tsx`（2 条：换一块白板不写性能记录；它是 `main.tsx` 的第一条 import）、`Canvas.test.ts`（1 条：关掉以后不再响应窗口事件）；`SnapshotBoard.test.ts` 改 1 条、加 1 条（同一张图只读一次；编号一样但内容换过的图不拿来用），`LookbackBoard.test.ts` 加 1 条（卡片建出来之前图片已就位，没变的图不读文件），`Snapshot.test.ts` 的「拼回去」改成「拍下来再读出来，图片和内容一样不少」。

### 110. 图片转 90° 只记角度，不再改图片文件（2026-11-23）

- 第 105 节的做法是每转一次就按转好的像素存一张新图：JPEG、WebP 每转一次掉一点画质，转一次多占一份地方。改成只在图片卡片上记顺时针转了多少度（`ImageNode.rotation`，0 / 90 / 180 / 270，以前的文件没有这一项就是没转），图片文件不动，也不用重新解码。以前已经按像素转过的图保持原样。
- 新增 `app/src/core/research/ImageRotation.ts`：角度的加减、画的时候用的变换、连线端点跟着转；`rotatedImageBlob()` 在图片要拿到程序外面用时现画一张转好的（没转过就是原文件）。
- `app/src/core/stage/stageObject/entity/ImageNode.tsx`：转的时候中心和缩放不变、宽高互换，连到图上的线跟着转，多张一起转合成一步撤销；按角度算宽高（`naturalSize`），缩放、拖角改大小都按转好的宽高比。去掉按像素转、重新编码那一套。
- 用到图片的地方都按角度走：画布（`ImageRenderer.tsx`、`EntityRenderer.tsx`，圆角按转好的框裁）、导出 SVG（`StageExportSvg.tsx`）、复制到系统剪贴板（`copyEngine.tsx`、`shortcutKeysRegister.tsx`）、导出图片到文件夹（`imageExport.tsx`）、阶段小结的汇报（`StageReport.ts`，开始生成那一刻的角度）、AI 看图和按尺寸改图（`BuiltInToolExecutors.tsx`）、背景管理器的预览。命令行里没有画布，AI 看到的是没转过的原图。
- 测试：新增 `ImageRotation.test.ts`（9 条）；`ImageNode.test.tsx` 的旋转测试重写（角度、中心、宽高、缩放、连线端点、图片文件没动、存盘重开、转 4 次还原、撤销；以前的文件打开就是没转），`ImageRenderer.test.ts` 加 1 条（转过的图画在转好的框里，画完还原），`StageReport.test.ts` 加 1 条（汇报里的图是开始生成时的朝向）。另在真的 WebKit 里用四角颜色不同的图核对过四个方向：画布、拿出去用的图、导出的 SVG 都对。

### 111. 回看切节点、打开回看、回到现在有过渡动画（2026-11-23）

- 原来换一块白板是一下子变过去的，看不出哪里变了。现在镜头不动，一秒左右：删掉的淡出缩小，两边都有的滑到新位置、改大小、改过的淡变，新加的从原有的卡片往外一圈圈长出来（整棵都是新的就从根往外），连线等两头都长出来再从起点画到终点，最后浮出「新加 / 改过 / 删掉」的标记。没有的步骤不占时间，新加得再多也不会越拖越长。
- 新增 `app/src/core/research/LookbackTimeline.ts`：只算哪张卡片什么时候动。
- 新增 `app/src/core/research/LookbackTransition.ts`：按算好的时间画。旧白板和新白板的卡片都用原来的画法，只在画这一帧时把卡片的位置借成中间的位置、画完就还，白板的数据不变。新白板的图片还没解码出来时用旧白板的顶着，不闪空框。连点时前一段直接跳到末尾；播到一半在白板上动手改、旧白板被拆掉、画出错，都直接到头；系统开了「减弱动态效果」就不播。
- `app/src/core/research/LookbackBoard.ts`：在切标签之前开始过渡；旧的回看标签等过渡播完再拆；回到现在时，真的那块白板开着、又没和回看并排摆着，就把镜头接过去再过渡（并排摆着的镜头不动，没开着的照旧打开）。
- `app/src/core/render/canvas2d/renderer.tsx`、`entityRenderer/EntityRenderer.tsx`：画白板内容前先问有没有过渡要画；「画一条连线」「画一个分组」各抽成一个方法，画标签装饰的方法改成外面能调，原来的画法没变。
- 测试：新增 `LookbackTimeline.test.ts`（7 条）、`LookbackTransition.test.ts`（13 条）；`LookbackBoard.test.ts` 加 3 条（切到前面之前就开始过渡，打开、切节点、回到现在都有；和回看并排摆着时不动镜头、不播；还在画旧白板时不拆它）。另在真的 WebKit 里用一块 60 多张卡片的白板逐帧看过。

### 112. 去掉状态条上的相机按钮，快照只剩定格和自动拍（2026-11-23）

- 相机按钮最早是用来换对比起点的；有了阶段小结的「定格」以后它拍的只是留底：不换起点，回看里也看不到，和定格重复。现在定格只在阶段小结里按。
- `app/src/core/research/SinceLastToggle.tsx`：去掉按钮，状态条上剩「自上次小结以来」和「回看」。
- `app/src/core/research/Snapshot.ts`：`takeSnapshot()` 只接受自动拍和定格两种。超过 7 天没拍自动拍一份的规矩不变。以前用相机拍的快照（清单里的 `manual`）不删，照样能读。
- `app/src/core/research/ReportTools.ts`、`app/src/locales/zh_CN.yml`、`en.yml`（`zh_TW.yml` 由 `sync-locales` 生成）：提示里不再叫人点相机，改成做一次阶段小结；删掉相机用的三条文案。
- 测试：`Snapshot.test.ts` 里原来用相机那种方式拍的改成自动拍。

### 113. 0.2.0 内测版：把主线和白板的修改合到一起（2026-11-23）

- `stage-summary`（活动记录、快照、阶段小结、汇报、便签和记录面板、回看）和 `board-bugfix`（白板的 10 个问题、关程序收尾、回看不卡、图片旋转只记角度、过渡动画、去掉相机按钮）合进从 `main` 拉出的 `release-0.2.0`。只有本文件有冲突，两边的内容都留着。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.1.0` 改成 `0.2.0`。

### 114. 加一个手动触发的 Windows 打包流程（2026-11-24）

- 新文件 `.github/workflows/windows-package.yml`：在 GitHub 的云端 Windows 上按指定的标签或提交打 NSIS 安装包。只能手动触发，推代码不会跑；只有读权限，打出来的放在那次运行的附件里，不自动发布。程序代码没有改动。

### 115. 让只在 Windows 上没过的测试不再看系统（2026-11-24）

- 只改测试，程序代码没有改动。0.2.0 在 GitHub 的 Windows 检查里有 121 条前端测试、1 条 Rust 测试没过，原因都在测试这边。
- 路径：期望值不再写死 Mac 的斜杠写法，改成用 `URI.file(…).fsPath` 或 `.path` 算；测试里的假文件夹两种斜杠都认（`ProjectSidecar`、`ResearchRename`、`ResearchTrash`、`Library`、`ResearchSession`、`TemporaryWorkspaceOpen`、`ReportLinks`、`FileSystemProviderFile`、`ProjectTabs`、`FileManagerWindow`、`research-file-menu`）。
- `ZoteroSync.test.ts`：假磁盘在 Windows 上不再给出权限值（和真程序一致）；权限的断言只在别的系统上查；等后台那一步做完再看结果，不再在它刚开始时就查。
- `ProjectGraphCli.test.ts`、`OpenProjectRuntimeHost.test.ts`：超时统一放到 5 分钟，只用来发现卡死；临时目录的短写法（`RUNNER~1`）先还原再比；设置目录按当前系统算，不再写死 Mac 的位置。三条取消测试在 Windows 上跳过：Node 在 Windows 上的 `kill` 是直接结束进程，没法模拟 Ctrl+C。
- `ProjectGraphMcpServer.test.ts`：临时目录同样先还原。
- `ReactDevTracks.test.tsx`：按行读源码时两种换行都认。
- `PdfView.test.tsx`：点目录或内部链接以后没跳到就再点一次（打开时的缩放会把页面拉回第一页，机器一慢就撞上）。
- `app/src-tauri/src/project_ownership.rs` 里那条查锁文件名的测试：Windows 上的值单写一份。
- `PdfAnnotationEngine.test.ts`（2026-11-25 补）：读 PDF 页码标签那条要现加载整个 pdf.js，GitHub 的 Windows 机器平时就要 3 秒，有一次跑了 7.7 秒，超过默认的 5 秒上限而没过。单独把这条的上限放到 60 秒，只用来发现卡死。
- `MarkdownLivePreview.test.tsx`（2026-11-25 补）：编辑器建好或改了字以后只给 Markdown 解析 20 毫秒，没解析完的留到后台接着做。GitHub 的 macOS 机器有一次慢了，提示框晚一步才画出来，测试查的时候还没有；收尾把假的 `ResizeObserver` 拆掉以后它才去画，又多报一个没人接住的错误。测试里建好编辑器、改完字以后先让它解析完再查。让测试里的时钟每看一次就过去 50 毫秒可以稳定复现（改之前 2 条没过，改之后 5 条全过）。`MarkdownTable.test.tsx` 建编辑器的写法一样，同样拖慢也会失败，一并补上。
- `MarkdownTable.test.tsx`（2026-11-25 补）：测试用的假浏览器不会量文字位置（`Range.getClientRects`）。编辑器在表格格子拿到焦点后过一会儿会自己去量，机器慢时测试还没收尾就量到了，报出一个没人接住的错误，测试全过也会被判整步失败。测试里补上这个功能（返回空结果）。让测试故意晚 0.6 秒收尾可以稳定复现，补上以后连跑三次不再出现。

### 116. 文献库工具栏不再盖住信息栏的标题（2026-11-25）

- 原来工具栏只占中间列表那一栏。窗口一窄（1200 宽、左右两栏都开着就会），右边的「同步 Zotero」「刷新」「信息」放不下，直接画到信息栏上，盖住选中文献的标题。
- `app/src/core/research/LibraryView.tsx`：工具栏改成横跨列表和信息栏，信息栏从工具栏下面开始。还放不下时，右边三个按钮一起换到第二行并仍然靠右。分类栏、列表、信息栏各自的滚动不变。
- 代价：信息栏比原来矮一行工具栏的高度（约 40 像素；换成两行时约 76 像素）。
- 测试：`LibraryView.test.tsx` 加一条，钉住「工具栏不在列表那一栏里」。测试环境不会量位置，重叠与否是在开发版里按 1000、1200、1500 三种宽度截图确认的。
- 第一版改动由飞书反馈机器人（Codex）生成，Claude 审过后改了三处：右边三个按钮成组换行、分类栏补上高度限制、测试不再检查样式类名。

### 117. PDF 阅读侧栏：批注能滚动，宽度能拖（2026-11-28）

- 原来批注多了以后列表会一直往下长，超出侧栏的部分被裁掉、滚不到；侧栏宽度是写死的（批注 320、其余 224，最多占 45%）。
- `app/src/core/research/PdfAnnotationUI.tsx`：批注那一页自己撑满侧栏的高度，筛选栏不动，下面的列表在里面滚动。
- `app/src/core/research/PdfView.tsx`：侧栏和正文之间加一条拖动条，样子和程序两侧面板的一样（压在分界线上，移上去或拖着时亮一条线）。宽度在 240 和阅读区的一半之间；切换缩略图、大纲、批注时保留拖出来的宽度；双击拖动条回到默认宽度；也能用左右方向键调。宽度只在这个阅读页开着的时候记着，不写进设置。
- 批注卡片和顶上筛选栏里的八个颜色圆点改成始终一行：放得下就全摊开；侧栏拖窄了放不下，就按宽度收紧、叠起来，鼠标移上去再弹开，弹开时右边的「发到白板」「删除」先淡出让位。用的是选字菜单里已有的那个叠放动画（`Colors` 加一个 `fit` 用法），原来圆点会折成两三行。
- 文案：`zh_CN.yml`、`en.yml` 加 `document.pdf.resizeSidebar`，`zh_TW.yml` 重新生成。
- 测试：`PdfView.test.tsx` 加一条，查拖动、夹在最窄最宽之间、切页保留、方向键、双击恢复。测试环境不会量位置，滚动和各宽度下的样子是在开发版里截图确认的。
- 第一版改动由飞书反馈机器人（Codex）生成，Claude 审过后改了四处：最窄从 192 提到 240（192 时批注卡片里的颜色圆点竖着排成一列），最宽从「只给正文留 192」收到阅读区的一半，拖动条改成和两侧面板一致并加上双击恢复，去掉单独加粗的滚动条。

### 118. 文字节点的字号：看得见、能选、能填（2026-11-28）

- 原来右键菜单里只有「字号大一档」「字号小一档」两项，看不到当前字号是多少；每按一次是乘或除以 √2（16、22、32、45、64…），中间的字号调不出来。
- `app/src/components/context-menu-content.tsx`：这两项换成一行「字号」（照 Word）：一个显示当前字号的框，能直接填数字回车，点箭头展开常用字号；旁边两个按钮一档一档增大、减小，鼠标移上去显示快捷键。这一行不是菜单项，点了不关菜单，可以看着白板连着调。选中的几个节点字号不一样时框里留空。
- `app/src/core/stage/stageObject/entity/TextNode.tsx`：加 `setFontSize`，字号可以是任意数；增大、减小改成按常用字号（8 到 256）走，到头不动。文件里存的仍是 `fontScaleLevel`，只是不再限于整数，旧白板不用转换；旧白板里的 22、45、90 这几档照原样显示，再调就落到常用字号上。
- `app/src/core/research/ResearchContextMenu.ts`：菜单下半部分那份可自定义的清单里原有的「放大字体」「缩小字体」不再重复列出。
- 快捷键没有变，仍是 Ctrl 加减号（Mac 上是 Cmd），现在也按常用字号走。
- 文案：`contextMenu` 加 `fontSize`、`fontSizeList`，两个按钮改叫「增大字号」「减小字号」；`zh_TW.yml` 重新生成。
- 测试：`TextNode.test.tsx` 加一条，查每个常用字号存进去再读出来不差一号、一档一档走、到头不动、旧文件的半档、多选一起设并能撤销。菜单这一行的样子和点击是在开发版里截图确认的。

### 119. 分组框可以手动调范围（2026-11-28）

- 原来分组框的范围只能自动贴合里面的内容。想留出空白、或者把后来加的内容圈进来，只能删掉分组框重新建。
- 现在选中展开着的分组框，四个角和四条边的中点各有一个小方块（框在屏幕上很小时只留四个角）。拖小方块调范围，鼠标移上去变成对应方向的双向箭头；边框其余地方和标题条照旧是拖着挪动整个分组框。
- 往外拖大后，新圈进来的同层内容自动进组；往回最多缩到正好包住内容（四周留白 30，和自动贴合时一样），里面内容的大小、位置、连线都不动。缩到头就回到自动贴合；双击任一小方块也回到自动贴合。锁定的、折叠的、被锁定分组框包着的不能调。
- `app/src/core/stage/stageObject/entity/Section.tsx`：加 `manualBounds`（手动范围，存进文件，旧文件没有这一项就是自动贴合）、`getResizeHandles`、`findResizeHandle`、`beginResize`、`fitToContent`、`translateBounds`（整体平移时手动范围跟着走）。
- `ControllerSectionEdit.tsx`：按下、拖动、松开、双击和鼠标样式都在这个控制器里；`utilsControl.tsx` 的 `isClickedResizeRect` 认得这些小方块，挪动和框选两个控制器看到按在小方块上会自己让开，和图片、文字节点调大小走的是同一条路。`SectionRenderer.tsx` 画小方块。`cursors.tsx` 补 `ew-resize`。
- `copyEngineUtils.tsx`、`SectionCollisionSolver.tsx`：平移分组框改成调 `translateBounds`，不再各自改边框。
- 测试：`StageManager.test.ts` 加一条，查小方块个数、按在边框别处不调范围、鼠标样式、拖大后圈进新内容、存取、缩到头回自动贴合、双击恢复、锁定后不能调。小方块的样子和各步的结果是在开发版里截图确认的。
- 第一版改动由飞书反馈机器人（Codex）生成。它是「选中后整条边框都能拖着调范围」，结果选中的分组框没法再拖边框挪动（没有标题的完全挪不了），而且只有四角画了几乎看不见的小方块、鼠标不变样子。Claude 保留了它的数据部分，把交互重做成上面这样，并把最小范围的留白从 0 改回 30。

### 120. 图片卡片：说明写在图下面，图上不再压字（2026-11-28）

- 原来图片卡片的标题压在图的左下角，「外部文件」「文件不见了」压在右上角，会盖住图例、图注和坐标轴上的字；标题只能写一行，要弹一个窗口填。
- 现在标题改叫「说明」，画在图片下面，像论文里的图注：可以写多行，卡片跟着变高；没写就什么都没有，卡片就是图本身。右键「加图片说明… / 改图片说明…」或者双击已有的说明，在图下面原位写，点别处或按 Esc 结束，清空就是不要。双击图片本身照旧是打开原文件。
- 「外部文件」并进鼠标移上去时卡片上方的那行字里（「外部文件 · 文件名 · 双击打开」）；原文件不见了时，那行「文件名 · 原文件不见了」一直显示，不用等鼠标移上去，红色描边照旧。
- 旧白板里填过的图片标题、从 PDF 框下来的图自带的「论文名 · 第几页」，都自动变成图下面的说明，文件格式不变（还是 `caption` 这一项）。
- `app/src/core/stage/stageObject/entity/FileCardNode.tsx`：有说明时卡片外框是图和说明两个矩形（`captionRectangle`、`setCaption`、`ensureCaptionLayout`）。连线端点只认图片本身（`connectionRectangle`），说明变长变短，指进图里的箭头位置不变；这个属性加在 `ConnectableEntity.tsx` 上，默认就是整个外框，`Edge.tsx`、`ImageEdgeEndpoints.ts` 改成读它。
- 新文件 `app/src/core/research/ImageCardCaption.ts`：原位编辑。`inputElement.tsx` 的 `textarea` 多一个可选参数，用来关掉节点文字编辑才有的快捷键，让回车能换行。
- `FileCardRenderer.tsx`：去掉压在图上的小块，加画说明；选中、悬停时图和说明合起来只描一圈。`FileCardFactory.ts` 去掉弹窗填标题的 `promptImageCaption`。文案：「图片标题」改叫「图片说明」，去掉弹窗用的两条。
- 测试：`FileCardNode.test.ts`、`FileCardRenderer.test.ts` 各加一条，`ImageEdgeEndpoints.test.ts` 的假实体补上新属性。样子和原位编辑是在开发版里截图确认的。
- 第一版改动由飞书反馈机器人（Codex）生成。它是在每张图片下面常驻一条「▸ 添加批注」、点开写批注，另加了两项数据，并把原有的图片标题改成鼠标移上去才显示。Claude 保留了「说明放在图下面、连线只认图片」这部分，其余重做成上面这样：不加新数据，标题和批注并成一样东西，没写就不显示。

### 121. 标签栏变宽变窄时，选中标签的底框跟着走（2026-11-28）

- 原来选中标签的底框（或底线）有 0.3 秒的滑动动画，切换标签和标签栏自己变宽都用它。拖 PDF 阅读侧栏的宽度时，底框就用这 0.3 秒去追标签，看着慢半拍、和字错开。
- `app/src/components/ui/tabs.tsx`：滑动只留给切换标签；标签栏的尺寸变了，底框在同一帧直接贴到位。第一次显示时也不再从左上角滑过来。这是公用的标签组件，程序里别处的标签一起改好。

### 122. PDF 批注：框下来的图不再分颜色（2026-11-28）

- 原来框选图片的批注卡片上也有一排颜色圆点。这个颜色只用在卡片左边的色条、页面上框左上角的小点和顶上的颜色筛选，页面上的框本身是中性的，选了也看不出区别。
- `app/src/core/research/PdfAnnotationUI.tsx`：框选图片的卡片不显示颜色圆点，左边色条用卡片边框的颜色；页面上那个小点改成和框一样的中性色。
- `app/src/core/research/PdfAnnotations.ts`：按颜色筛选时不算框下来的图（不筛颜色时照常列出）。文件里已有的颜色字段不动。
- 测试：`PdfAnnotations.test.ts` 加一条。

### 123. 全选后右键不再闪一下连线（2026-11-28）

- 原来右键在节点上按下的那一刻，程序就当成要从所有选中的节点往外拉线：立刻画预览线、让这些节点闪一下、响一声，松开时发现没拖动才改成弹菜单。全选后右键就会看到所有节点都朝鼠标连了一下。
- `app/src/core/service/controlService/controller/concrete/ControllerNodeConnection.tsx`：按下时只记下从哪些节点出发；鼠标拖开（和松开时分辨点击还是拖动用的同一个距离）以后才开始画预览线、闪节点、出声、换光标。`app/src/core/render/canvas2d/renderer.tsx` 跟着只在这以后画预览线。
- 测试：新增 `ControllerNodeConnection.test.ts`。

### 124. 分组框：缩小范围能把节点拿出去（2026-11-28）

- 第 119 条只做了一半：拖小方块往外拖能把旁边的节点圈进来，往回缩却被卡在「正好包住内容」，节点拿不出去（只能按住 Alt 拖，没人知道）。
- `app/src/core/stage/stageObject/entity/Section.tsx`：拖小方块时框跟着鼠标走，不再卡在内容边上（最小留一个标题条加 50 的高度）。松手时按中心点定归属：中心被圈进来的节点进组，中心落到框外的出组、留在原地，落到外面一层（外面还套着分组框就归它）。然后框再撑到不切着留下的节点；缩到内容以内又没有节点出去，就回到自动贴合。分组框空了也留着，不变成文本节点。原来圈进来要求整个节点都在框里，现在和出去用同一条规则。
- 拖动过程中有提示：松手后会进来的节点描上选中色，会出去的变淡、描虚线（`SectionRenderer.renderResizePreviews`，在所有节点画完以后画）。
- 新增 `app/src/core/research/SectionMembership.ts`：`moveSelectedOutOfSection` 把选中的节点拿到外面一层，再挪到最近的空位，给右键菜单的「移出分组」用（菜单见下一条）。
- 测试：`StageManager.test.ts` 里调范围那条改成新规则，补上缩出去、套着分组框时缩出去、右键移出三种情况。

### 125. 白板右键菜单重排：只留一份，按选中的东西出项（2026-11-28）

- 原来右键菜单是两层叠的：前面是我们加的常用项，后面接原版那份可以自定义的长清单。原版清单里和前面重复的被抽掉以后，图标格子只剩零散几个，成了一排歪着的图标；快捷键直接显示内部写法（`M-x`、`S-insert`、`t t t`）；名字是原版的行话（「删除选中的舞台物体」「将选中的实体打包到分组框中」「ruá成一个」）。
- 现在只有一份固定的菜单（`app/src/components/context-menu-content.tsx` 整份重写，各段有哪些命令列在新增的 `app/src/core/research/BoardContextMenu.ts`）：
  - 空白处：粘贴、全选／新建文本、新建连接点／撤销、重做（画笔模式下多一项画笔颜色）。
  - 选中东西：剪切、复制、粘贴、删除／选中的东西自己的项（文件卡片、文字、图片、分组框、链接和引用块、连线、无向连线各一段，没选中那一类就没有那一段）／标记为、标签、颜色／对齐、自动布局、连线／创建分组、移出分组／更多。
  - 每个命令只在它自己的出现条件成立时显示，一段里一项都不出现就连分隔线一起略掉。图标格子全部换成带名字的菜单项和子菜单。
- 文字那一段：字号一行不变；左、中、右对齐从三行勾选项改成一行三个按钮（文本对齐）；加粗、自动换行是开关项，开着时右边打勾；边框收进子菜单。自动换行原来叫「切换换行模式」，每个节点各切各的，现在选中的一起开或一起关（`TextNodeSmartTools.setSelectedTextNodesWrap`）。
- 分组框那一段加「适应内容大小」（手动调过范围的才出现）；分组那一段加「移出分组」（见上一条）。
- 快捷键照系统习惯显示：Mac 上 `⌘X`、`⇧⌘Z`，别处 `Ctrl+X`；要连按几下的键不显示（`formatMenuShortcut`，在 `app/src/utils/keyDisplay.tsx`）。
- 名字照常见软件的说法重写，放在文案的 `contextMenu.command`、`contextMenu.sub` 里，不再用快捷键设置页那套长说明；「标成…」改叫「标记为」，「加图片说明…」改叫「添加图片说明」。`zh_TW.yml` 重新生成。
- 去掉的东西：设置里的「自定义右键菜单」页（`customization/context-menu.tsx`）、设置项 `contextMenuConfig` 和它在启动时的合并逻辑、`ResearchContextMenu.ts`。设置弹窗的「菜单」页只剩饼状菜单，页签改叫「饼状菜单」。旧的 `settings.json` 里留着的 `contextMenuConfig` 会被忽略。
- 菜单里不再有的项：「复制图片到系统剪贴板」（单选一张图片时「复制」本来就是复制图片）。其余原版小工具都还在，收在「更多」「对齐」「自动布局」「连线」「颜色」几个子菜单里。
- 在开发版里截图看过以后又改了三处：颜色子菜单的色盘从窄窄一竖条（4 列 10 行）改成横排，一列一个色系、从上到下由浅到深，色块加圆角和一圈细边（白色那一格原来在白底上看不见）；「自动换行」打开时，文字本来就比默认宽度窄的节点保持现在的宽度，只有超出的才收到默认宽度去折行（原来一律设成默认宽度，短文字的节点会被撑宽、压到旁边的节点；`ttt` 快捷键不变）；「网格排列」「紧凑排列」「逐层紧凑排列」从「对齐」挪到「自动布局」，不然只选一个分组框时「对齐」里孤零零剩一项。
- 测试：新增 `BoardContextMenu.test.ts`（每个命令都注册过、中英文都有名字、不重复；快捷键的显示写法），删掉 `ResearchContextMenu.test.ts`；`Locales.test.ts` 跟着新的文案结构改，右键菜单的名字只要求维护的三份语言文件里有。

### 126. 复制白板上的节点，能贴到别的软件里成为图片（2026-11-28）

- 原来 Cmd/Ctrl+C 只在「单选一张图片节点」时往系统剪贴板放图片；别的情况放的是文本节点的文字，没有文本节点（比如选的是文件卡片）就什么都不放。所以贴到聊天、文档里拿不到图。
- 新增 `app/src/core/research/BoardSnapshot.ts`（`renderBoardImage`）：把白板或其中一部分对象画成一张 PNG。借白板自己的渲染器，临时把画布和镜头换成这次要的，画一帧立刻换回来，中间不让出执行权，屏幕上看不出变化；只画给定的对象和它们之间的连线，不画网格、选中框和没选中的东西，四周留 24 的空，默认放大一倍，最长边不超过 4096 像素。没上过屏的图片卡片先等位图解出来（最多等 1.5 秒）。原有的截图函数要固定等 1 秒并停掉白板刷新，没有用它。
- `app/src/core/render/canvas2d/renderer.tsx`：加 `renderStageForSnapshot`，只画底色和舞台对象；`isOverView` 认一份「只画这些」的名单，出图时临时设上。
- `copyEngine.tsx`：复制时系统剪贴板里同时放选中内容的图片和其中的文字（用网页剪贴板接口，能两样一起放）；WebView 不放行时退回原生接口，原生接口一次只能放一样，放图片，画不出图才只放文字。只选一张图片节点时照旧放原图。写系统剪贴板挪到复制一开始就发起，赶在用户按键的那一下里。复制文字时原来弹的「已将选中的文本复制到系统剪贴板」不再弹。
- 贴回白板（同一块或另一块）不受影响：用的还是软件自己的剪贴板里的节点，复制后记下的系统剪贴板指纹照旧用来判断用户有没有在别处复制过新东西。
- 右键菜单加「复制为图片」（`copyEngine.copyAsImage`）：只放图片，不动软件自己的剪贴板，之后在白板里粘贴，贴上来的也是这张图。
- 文案：`contextMenu.copyAsImage`、`research.clipboard.copiedAsImage`；`zh_TW.yml` 重新生成。
- 测试：新增 `BoardSnapshot.test.ts`（尺寸、只画给定对象、画完把画布镜头和选中状态还原、出错也还原）；`copyEngine.test.ts` 加四条（图片和文字一起交给网页剪贴板、被拒绝时退回原生接口、放过图片以后贴回白板仍是节点、复制为图片）。网页剪贴板接口在真的 WebView 里放不放行，测试环境验不了，要手测。

### 127. 白板导出为图片：补上入口，合成一个窗口（2026-11-28）

- 原来默认界面上没有任何导出入口，要在设置里打开「显示完整菜单」才看得到「文件 → 导出」。PNG 有新旧两个窗口：旧的只能导整块（一块一块挪镜头截屏再拼），新的只能导选中的（借截图函数，固定等 1 秒）。
- 新增 `app/src/sub/BoardExportWindow.tsx`：一个窗口，选范围（整块白板、所选内容）、清晰度（1×、2×、3×）、背景（白板底色、透明），下面写着图会有多大，超过最长边 8192 像素时自动缩小并说明。出图用上一条的 `renderBoardImage`，不画网格和选中框。存到哪里由系统的保存对话框选，默认文件名是白板的名字。
- 入口三处：顶部「文件 → 导出为图片…」（新命令 `researchExportImage`，命令面板里也有；选中了东西默认导选中的，否则整块）、右键空白处「导出白板…」、右键选中的东西「导出所选内容…」。
- 完整菜单里原有的 `exportPngLegacy`、`exportPngSelected` 两项留着，改成开同一个窗口，名字改成「导出白板为图片…」「导出所选内容为图片…」。
- 删掉 `ExportPngWindow.tsx`、`NewExportPngWindow.tsx` 和只给旧窗口用的 `StageExportPng` 服务。
- 窗口认的是打开它时的那块白板（标题旁写着「作用于」）。第一版读的是「当前标签页」，窗口开着时切到 PDF 或笔记，它会变成一个空窗口；在开发版里截图时发现，已改。
- 没动的：SVG、纯文本、Markdown、Mermaid 几种导出仍只在完整菜单里。
- 文案：`research.exportImage.*`、`research.menu.items.researchExportImage`、`contextMenu.exportBoard`、`contextMenu.exportSelection`；`zh_TW.yml` 重新生成。
- 测试：`native-macos-menu.test.ts` 的「文件」菜单清单加上新命令；`ResearchMenu.test.ts` 原有的「每个科研命令都在菜单和命令面板里」那条覆盖了新命令。导出窗口的样子和导出来的图要在开发版里看。

### 128. 分组框：节点直接拖进拖出，拖动时框不动（2026-11-28）

- 原来拖动节点时，它所在的分组框（连同外面各层）一路跟着撑大，所以节点永远拖不出去；拖到别的分组框上松手，又会被防重叠挪开，也拖不进去。第 124 条用「缩小范围把节点缩出去」补过一次，但用起来不顺手。
- 现在用鼠标拖节点时，分组框都定在原地不动。松手时看被拖着的那个点（不锁轴时就是鼠标）落在哪个分组框里：
  - 还在按下时的那个框里：就是在框里挪位置，谁也不换框。节点露出框边的，松手后框才撑大把它包住。
  - 落进别的分组框：被拖的这一组都进那个框，框撑大把它们包住。
  - 落到所有框外面：出组，放在画布上（套着的分组框就归外面那一层），原来的框缩回去。分组框空了也留着。
- 不按每张卡片各自的位置判断：两个框里各选一张一起挪一点，不会把其中一张拽进另一个框。被拖着走的分组框不算目标，折叠的不算，落在锁住的分组框里算它外面那一层；背景图拖动时不换框。
- 拖动中有提示：要进的分组框描上选中色；要出到画布上的节点变淡、描虚线。要进的那个框不再被当成「被压住」描红，松手后也不会把节点从里面挪开。
- 拖小方块调范围改回第 119 条的规则：往里最多缩到正好包住内容，不再把节点缩出去；往外拖大时圈进来的节点照旧进组。右键「移出分组」保留。
- `app/src/core/research/SectionMembership.ts`：加 `holdSections`（拖动时让 `move()` 不连锁调整父框）、`findDropSection`、`planDrop`、`dropAncestors`、`applyDrop`。`ControllerEntityClickSelectAndMove.tsx` 拖动时用它们，松手先定归属、再挪开压住的东西；鼠标移出窗口中断拖动时只把框调整好，不换框。`StageEntityMoveManager.moveEntityUtils` 在 `holdSections` 里不调整父框。`OverlapResolver.ts` 的 `findOverlappedEntities`、`planDragPlacement` 多一个可选参数，指定哪些不用避开。
- `Section.tsx`：`beginResize` 按内容范围限住每条边，`resizePreview` 只剩「会进来的」。`SectionRenderer.renderResizePreviews` 改名 `renderMembershipPreviews`，加画拖动的提示。
- 键盘方向键、触控板两指挪动节点不变（框照旧跟着走，也不换框）；按住 Alt 拖动的「跳进跳出」不变。
- 测试：`StageManager.test.ts` 里调范围那条改成缩到内容就停，加上拖动时框不动、松手后包住露出的部分、拖出里层归到外层、拖到画布上出组、从画布拖进空框、两个框里各一张一起挪不换框、被拖的框和折叠、锁住的框不算目标。在开发版里用程序发鼠标事件走了一遍拖进、拖出、换框和撤销，截图看了提示的样子。

### 129. 0.3.0 内测版（2026-11-29）

- 内容是 `main`（0.2.0 之后合进来的 Windows 测试修正、文献库工具栏）加上第 117～128 条。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.2.0` 改成 `0.3.0`。

### 130. 回看时连续切换日期不再中断（2026-11-30，PR #10）

- 原来节点条在 `useEffect` 里写成 `() => current.current?.scrollIntoView(...)`，把滚动的返回值交给了 React 当收尾函数。新的 WebView 里 `scrollIntoView` 会返回一个 Promise，切节点时旧节点条卸载，React 去调用它就报错，回看中断。
- `app/src/core/research/NodeStrip.tsx`：效果函数改成不返回值。
- 测试：`LookbackBoard.test.ts` 加一条，让 `scrollIntoView` 返回 Promise，连续切三次节点，选中的日期每次都在、都被滚到。
- 由飞书 bug 机器人提的修复，Claude 审过后合入。

### 131. 双击白板上的摘录卡片，PDF 准确滚到摘录的位置（2026-11-30，PR #7）

- 原来切回已经打开的 PDF 时，阅读器有时在页面排好之前就滚完了，画面停在上次读到的地方。
- `app/src/core/research/DocumentTab.tsx`：`openDocumentFile` 先记下要跳的位置，再打开或切到标签页；已打开的标签照旧复用，不新开。
- `app/src/core/research/PdfView.tsx`：
  - 带着跳转目标打开时，不再先滚到上次读到的那页；
  - 先选中那条批注（会打开批注栏、切到批注页），等阅读区大小稳定一帧后再滚过去，批注栏展开引起的变宽变窄也等它排好；
  - 批注已删的只翻到那一页。
- 测试：`PdfView.test.tsx` 加了对应的用例。
- 由飞书 bug 机器人提的修复，Claude 审过后合入。

### 132. 文献库：按 DOI 添加时下载全文，导入 PDF 时按标题查，查到重复时合并进已有条目（2026-11-30，PR #8）

- 联网范围按 `CLAUDE.md` 里 2026-11-30 放宽的那条：
  - 导入 PDF 认不出编号时，把 PDF 自带的标题发给 Crossref 查，只认标题完全相符的唯一结果；像本机路径的标题不发出去。
  - 按 DOI 添加时，依次试 Crossref 给的 PDF 链接和 doi.org 的跳转，下回来开头不是 `%PDF-` 的不要。只走 https，不连本机、内网和带端口的地址，最多跟 5 次跳转。
  - 仍然不上传 PDF 内容。
- `app/src/core/research/LibraryLookup.ts`：新增 `lookupPaperForImport`、`downloadPaperPdf`、`matchingPapers`；`recognizePdf` 加按标题查。
- `app/src/core/research/Library.ts`：`createItem` 可以带一个「选哪条」的回调。库里已有同一篇（编号相同，或没有编号时标题相同）时让用户选：
  - 用已有条目：只补空着的信息、合并分类，没有原文 PDF 时放进去；写之前重读一遍条目，写 PDF 失败就把笔记改回原样；
  - 仍然添加；
  - 取消。
- `LibraryFormat.ts`：`updateLibraryNote` 可以顺带写 `pdf` 字段。`LibraryView.tsx` 接上这些，PDF 没下载下来时给「打开条目文件夹」按钮。
- 文案：`research.library.errors.lookup*`、`research.library.lookup.*` 几条改写，新增 `useExisting`、`openFolder`；`zh_TW.yml` 重新生成。
- 测试：`Library.test.ts`、`LibraryLookup.test.ts` 加了合并、下载、按标题查的用例。
- 由飞书 bug 机器人提的修复，Claude 审过后合入。

### 133. 导入 PDF 时读不出文件自带的标题和作者（2026-11-30）

- 原因：`app/src/core/research/PdfReaderWorker.ts` 里读 PDF 的后台程序只执行名单内的调用，名单漏了 `getMetadata`。`PdfTools.ts` 的 `readPdfHead`（导入文献时认这篇 PDF 用）正好要调它，所以从第 71 条（2026-11-13）加上这个功能起，真实程序里每次导入都报 `pdf.readFailed`，自动认标题没成功过。测试用的是假的读取器，没经过这张名单。
- `PdfReaderWorker.ts`：名单补上 `getMetadata`。
- `PdfReaderWorker.test.ts`：从 `PdfTools.ts` 的源码里找出它调的每一个读取器方法，逐个确认后台程序会执行，以后再加新调用漏了名单会直接测出来。
- `LibraryView.tsx`：`libraryError` 认得 `pdf.*` 的错误代码。超时、有密码、文件太大用阅读器已有的说法；`pdf.readFailed`、`pdf.copyNotAllowed` 新增 `research.library.errors.pdfReadFailed`、`pdfCopyNotAllowed`。原来这些会直接显示成「文件操作失败：pdf.readFailed」。

### 134. PDF 切到别的标签再切回来不重新加载，重新打开回到上次读到的地方（2026-11-30）

- 原来分组里只画当前那一个标签页，切走时 PDF 阅读器整个卸载，切回来重新加载；恢复页码时缩放还没按阅读区宽度算好，滚到的位置不准，常常落回第 1 页，并把「读到第 1 页」记了下来。
- 新增 `app/src/core/research/KeptPdfTabs.tsx`：每个分组里正在看的 PDF 和最近看过的几个（共 5 个）一直保持打开，不是当前标签的只是藏起来（`visibility: hidden` 加 `inert`），仍占着文档页的大小，页码、缩放、侧栏都不变。顺序固定，免得挪动页面元素丢了滚动位置。
- `app/src/components/docked-area.tsx`：主区的分组和侧栏的分组都改成「当前标签不是 PDF 时照旧画它，PDF 交给 `KeptPdfTabs`」。藏着的 PDF 始终按文档页的位置摆，切到白板时不跟着变宽。
- 新增 `app/src/core/research/PdfLastPosition.ts`：每篇 PDF 上次读到的页码和缩放记在本机（`localStorage` 的 `labweave.pdfPositions`，按路径记，最多 300 篇）。
- `DocumentTab.tsx`：新建 PDF 标签时读出上次的位置；新增 `setPdfLocation`，翻页、缩放、从白板卡片跳过来、文件改名时都会记。
- `PdfView.tsx`：
  - 重新打开时，和卡片跳转一样等版面排稳后再滚一次到上次那页；这之前的换页不记；用户先点了、滚了、按了键，就不再代他滚。
  - 卡片跳转改成先清掉目标再滚，滚动引起的换页会记成「现在读到这里」。
- 测试：新增 `KeptPdfTabs.test.tsx`、`PdfLastPosition.test.ts`；`PdfView.test.tsx`、`DocumentTab.test.tsx` 加了对应用例。

### 135. 文献库：多选、拖到分类、右键放进或移出分类、永久删除和清空回收站（2026-11-30）

- 原来把文献放进分类只能在右栏手动输入分类名；列表一次只能选一篇；回收站只能恢复，不能删除。
- `app/src/core/research/Library.ts`：
  - 新增 `addItemsToCollection`、`removeItemsFromCollection`、`moveItemsToCollection`：一次改一批，中途失败把已经改的改回去（和改分类名共用 `writeTogether`）。
  - 新增 `deleteTrashedItems`：永久删除回收站里的文献，整个条目文件夹一起删。每一篇动手前重读笔记确认还在回收站里，不在就报 `library.fileChanged`；先把文件夹改成临时名字再删，改名不成一个文件都不动，没删完就放回原处，报 `library.deleteFailed`。
- `app/src/core/research/LibraryView.tsx`：
  - 多选：⌘（Ctrl）点加选，Shift 点或 Shift 加上下键连选，⌘（Ctrl）A 全选。选了多篇时右栏显示选了几篇。
  - 拖到左边的分类上是添加，正在看某个分类时按住 Option（Alt）拖是移动。用指针事件实现（Windows 上系统的拖放目标会吃掉 HTML5 的拖放事件），拖动时有浮标，经过的分类会亮。
  - 右键菜单：新增「添加到分类」子菜单（已经在里面的打勾）、「从分类中移除」（正在看某个分类时）、回收站里的「永久删除」。选了多篇时只留对这几篇都能做的事。
  - 回收站：左栏「回收站」一行的菜单（「…」或右键）和列表上方都有「清空回收站」。永久删除和清空都先确认，并先关掉这些文献开着的标签页。
  - 导入、按编号添加、新建条目后，当前筛选条件会挡住新文献时先清掉筛选，保证选中并看得到它。
  - 操作失败后也重读一遍文献库（批量操作可能已经做了一部分）。
- 文案：`research.library` 下新增 `deletePermanently`、`emptyTrash`、`addToCollection`、`removeFromCollection` 等，`errors.deleteFailed`；`zh_TW.yml` 重新生成。
- 测试：`Library.test.ts`、`LibraryView.test.tsx` 加了对应用例。

### 136. 文献库：有子分类的分类可以切「全部」和「仅本级」（2026-11-30）

- 原来看一个分类时，它子分类里的文献总是一起列出来，没法只看直接放在这一层的。
- 做法照用户的 Obsidian 文献库插件：正在看的分类有子分类时，列表上方出现「全部 N」「仅本级 M」两个并排的按钮，各带篇数；没有子分类的分类不显示。
- `app/src/core/research/Library.ts`：
  - `LibraryFilter` 加 `direct`，为真时 `queryLibrary` 只认分类路径完全相同的文献。
  - `removeItemsFromCollection`、`moveItemsToCollection` 加 `direct` 参数：在「仅本级」里移出或移走时只去掉这一层，子分类里的那一份还在。
- `app/src/core/research/LibraryView.tsx`：加这两个按钮；「仅本级」下一篇都没有、子分类里有时，空白处提示去「全部」看；底栏篇数后面标「仅本级」。
- 文案：新增 `research.library.levels.*`；`zh_TW.yml` 重新生成。
- 测试：`Library.test.ts`、`LibraryView.test.tsx` 各加一条。

### 137. 文献库：左栏「我的文库」「未分类条目」「回收站」三行和分类行一样高（2026-11-30）

- 原来分类一多、左栏需要滚动时，这三行会比分类行矮一截（28 像素被压到约 18 像素）。
- 原因：左栏是会滚动的竖排弹性布局，这三行直接放在里面、又允许被压缩；分类行外面各包着一层，压不动。
- `app/src/core/research/LibraryView.tsx`：左栏行的样式 `PANE_ROW` 加 `shrink-0`。

### 138. 0.3.1 内测版（2026-11-30）

- `ui-polish` 快进合进 `main`，内容是 0.3.0 加上第 130～137 条。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.3.0` 改成 `0.3.1`。先在 `7c9ce4c9` 里写成了 `0.4.0`，这版没有大改动，下一个提交改回 `0.3.1`；`0.4.0` 没有发布。

### 139. 打包：安装包里不再带打包电脑上的路径（2026-12-01）

- 原来本机打的 Mac 安装包里，Rust 依赖库的报错位置写的是打包那台电脑上的绝对路径（`~/.cargo/registry/…` 一类，0.3.1 里有 700 来条），会露出用户名或磁盘名。
- `app/scripts/tauri_build.js`（`pnpm build` 打包时走它）：调 `tauri build` 前加 `--remap-path-prefix`，把用户目录、仓库目录、Cargo 和 Rustup 的目录换成 `~`、`/labweave`、`/cargo`、`/rustup`。用 `CARGO_ENCODED_RUSTFLAGS` 传，并保留原有的 `RUSTFLAGS`。
- 只影响报错信息里显示的路径，程序行为不变。GitHub 上打 Windows 包不走这个脚本，那边的路径是云端机器的，不涉及个人信息。

### 140. 应用内更新（2026-12-02）

- 原来程序不查新版：出了新版要大家自己去 GitHub 下载、覆盖安装。原版的自动更新连的是原作者的服务器，早先已经删掉。
- 现在：打开程序 5 秒后查一次 GitHub 上 `xw-Soleil/LabWeave` 的发布列表（预发布版也算），有新版就弹框写明「新版 / 当前版本」和更新内容，点「立即更新」才下载。下载完先走和点关闭按钮一样的流程（自动保存、问清未保存的白板），再装好新版、重新启动。设置 →「关于」里加了「检查更新」按钮；那一页的标题改成 LabWeave，版本号链接改成我们的发布页。
- 只装带我们签名的安装包：公钥写在 `app/src-tauri/tauri.conf.json`，私钥不进仓库；签名里还绑了版本号（`requireSignedVersion`），不能拿旧版的包冒充新版。签名对不上、签名里的版本和发布页写的不一样，都提示「签名校验未通过」并停止更新。
- 发布页上挂了 `latest.json` 的版本才带应用内更新，0.3.1 及以前的跳过。自动查失败（没联网等）不弹窗；在「关于」页手动查时才提示。开发版不自动查。
- Rust：新文件 `app/src-tauri/src/app_update.rs`，四个命令 `app_update_check`、`app_update_download`、`app_update_finish`、`app_update_discard`；加依赖 `tauri-plugin-updater` 2.14.1。Mac 上下载完立即替换程序包，关完窗口重启；Windows 上下载好的安装包等窗口关完再启动，装完由安装程序重新打开。
- 前端：新文件 `app/src/core/research/AppUpdate.ts`；`App.tsx` 接入启动检查和关闭流程；`about.tsx` 加按钮；文案在 `appUpdate` 下。
- `CLAUDE.md`：联网例外加一条；安全底线里去掉「自动更新」，改成写明应用内更新的三个条件。
- 测试：`AppUpdate.test.ts` 7 条，`app_update.rs` 里 2 条（从发布列表里挑出最新的、带 `latest.json` 的那一版）。

### 141. 0.3.2 内测版（2026-12-02）

- 内容是 0.3.1 加上第 139、140、149 条（第 142～148 条在 `canvas-tasks` 分支上，不在这一版里）。这一版起带应用内更新，也是第一次提供 Ubuntu 24.04 安装包；装着 0.3.1 及以前的要手动装一次 0.3.2。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.3.1` 改成 `0.3.2`。

### 142. 名称统一：阶段小结改叫阶段总结（2026-12-02）

分支 `canvas-tasks`。第 139～141 号在 `app-updater` 分支上，这里接着往后编。只换界面上的字和给 AI 的话，功能不变。

- 对照：阶段小结 → 阶段总结；节点（指时间点）→ 阶段；自上次小结以来 → 本阶段变更；距上次小结 N 天 → 本阶段第 N 天；还没做过小结 → 尚未总结；回看 → 历史阶段；只定格 → 仅保存快照；定格并生成汇报 → 保存快照并生成汇报。
- `app/src/locales/zh_CN.yml`、`en.yml`：`research` 下 `shell.rail`、`snapshot`、`lookback`、`nodeRecord`、`stageReview`、`stageSummary`、`report.errors` 里含旧叫法的条目；`zh_TW.yml` 重新生成。`nodeRecord.sinceToday` 删掉。
- `app/src/core/research/NodeRecordFloat.tsx`：「本阶段第 N 天」从做总结的当天算第 1 天（原来当天显示「今天做过小结」，第二天显示「距上次小结 1 天」）。
- 给 AI 的话：`ReportGuide.ts`（说明全文和系统说明里的那一句）、`ReportTools.ts`（没有快照时的两句提示）、`BuiltInToolRegistry.ts`（`read_report_guide`、`list_snapshots`、`compare_snapshots` 的说明）。工具返回里的字段名（`node`、`baseline`）不变。
- 汇报材料里的字：`StageReport.ts`（「阶段：某某」「本阶段新加的」「本阶段变更：新加几张」）、`ResearchReportExport.ts`（PPT「材料来源」页脚的「阶段快照」）。
- 不改的：项目文件夹里的名字（`进展记录/`、`进行中.md`、`汇报/`、`.workbench/快照/`）；指卡片的「节点」；PDF 批注里的「便签」；代码里的英文名字；便签浮窗和记录里四节的名字（下一条改）。
- 没有名字的旧快照（加阶段信息之前拍的）在历史阶段里显示成「11-15 阶段总结」。它们当时的报告存在项目旁边的「我的进展」里，不靠这个名字找，不受影响。
- 测试：`LookbackBoard.test.ts`、`StageReport.test.ts`、`ResearchReport.test.ts`、`ResearchReportExport.test.ts`、`LocalAgentTransport.test.ts` 里的字样跟着改。

### 143. 手填的记录从四节改成任务和备注（2026-12-02）

分支 `canvas-tasks`。原来 `进展记录/进行中.md` 分「进展、待办、问题与决定、下一步」四节，互相重复（做完的待办就是进展，下一步就是晚一点的待办）。现在只分两种：任务（带勾选框，分未完成、已完成）和备注（不带勾选框）；别的分类在文字里写 `#标签`。

- 新文件的样子：`## 任务` 下面是 `- [ ] …` / `- [x] …`，`## 备注` 下面是 `- …`。Obsidian 里照样能看能改。
- `app/src/core/research/NodeRecord.ts`
  - 一条事项的数据从「在哪一节」改成 `kind`（`task` / `note`）、`done`、`tags`。
  - 旧四节的文件照样能读：进展 → 已完成的任务（明写着没勾的勾选框的算未完成）；待办、下一步 → 任务，勾没勾照文件里的；问题与决定 → 带勾选框的是任务，不带的是备注。
  - 新加 `upgradeRecordMarkdown`：把四节并成两节，每条的原文不动，任务缺勾选框的补上；别的小节原样接在后面，夹在四节里不属于哪一条的字归到「其他」；换行符不变；已经是新格式的原样返回。
  - `进行中.md` 还是旧格式时，第一次往里写（加一条、勾一下、改一条）就整份转成新格式。封存的旧文件不转；同一天对同一个阶段再总结时，新记的几条接在那份文件文末的「任务」「备注」小节里。
  - 标签：`#` 前面是空白或行首，后面是字、数字、`_`、`-`、`/`，不能全是数字。链接的文字和地址里、行内代码里的 `#` 不算。
  - 阶段总结时：未完成的任务带到新的 `进行中.md`（同一句话只带一条）；已完成的任务和备注留在封存的那一份。
  - 自动起的标题不带标签（整条只有标签时除外）；原来「下一步」带过去时加「计划」前缀的规则去掉。
- `NodeRecordFloat.tsx`：输入框上面的类别从四个变成「任务」「备注」两个；下面列三组——任务（未完成的全列）、已完成、备注（后两组默认显示最近 3 条）；备注前面是小圆点，没有勾选框；标签用浅色小字跟在标题后面。
- `NodeRecordPanel.tsx`：四组变成同样的三组；新加一条时选「类型」（任务 / 备注）；改一条时类型不能换。
- `StageReview.ts`、`StageReviewTray.tsx`：阶段总结素材里「你记的」一组，每条标「任务 · 未完成」「任务 · 已完成」或「备注」。
- `StageReport.ts`：手记进汇报材料时的标记从【手记·进展】这类改成【手记·任务·已完成】【手记·任务·未完成】【手记·备注】，有标签的加一行「标签：…」；原来待办后面的「（还没做）」去掉。
- `ResearchReport.ts`：给 AI 的话里说明这三种标记各进报告的哪一节，未完成的任务不能写成已经完成。
- `app/src/locales/zh_CN.yml`、`en.yml`：`research.nodeRecord` 下新加 `kind`、`group`、`state`、`placeholder.task`、`placeholder.note`、`panel.emptyGroup`、`panel.itemKind`；删掉 `short`、`section`、`panel.emptySection`、`panel.itemSection` 和 `stageReview.recordDone`；便签按钮的说明、未完成数、勾选的无障碍说明、面板副标题和改一条时的提示跟着改。`zh_TW.yml` 重新生成。
- 测试：`NodeRecord.test.ts` 新加新格式读写、标签识别、旧四节按上面的对应读出来、转格式（内容一条不少、再转一次不变、CRLF、新旧小节混着的文件）、只转 `进行中.md` 不转封存的、带到下一阶段的新规则；`NodeRecordPanel.test.tsx`、`StageReport.test.ts`、`StageReview.test.ts`、`ResearchReport.test.ts` 跟着改。
- 这一条不动界面位置：便签浮窗还在，下一步才换成右侧栏的页签。

### 144. 任务和备注：在开发版里看过后改的三处（2026-12-02）

分支 `canvas-tasks`。第 142、143 条做完后在开发版里逐个界面截了图，看出来三处，改掉。

- 记录面板里标签和标题一样粗、一样深，便签里却是浅色小字。`NodeRecord.ts` 新加 `splitByTags`（把一句话按这一条认出来的标签切开），`NodeRecordPanel.tsx` 用它把标题里的标签显示成浅色、不加粗；文字本身不动。
- 封存的记录是只读的，未完成的任务原来和备注一样前面是个圆点，分不出来。`NodeRecordPanel.tsx`：只读时未完成的任务前面改成一个空框，已完成的照旧是对勾。
- 历史阶段条上的「和「某某」比」改成「与「某某」对比」，和状态条上「本阶段变更」的说明一个说法。`zh_CN.yml` 的 `research.lookback.since`，`zh_TW.yml` 重新生成。
- 测试：`NodeRecord.test.ts` 加 `splitByTags` 一条。

### 145. 便签浮窗换成右侧栏的「任务」页签（2026-12-02）

分支 `canvas-tasks`。原来记任务和备注用一个浮在窗口上的便签，会挡住画布，位置还要自己拖。现在放进右侧栏，和 AI 对话并排成两个页签；左边竖栏原来的便签按钮改成「任务」，点一下打开或收起这个页签。

- `app/src/core/research/TaskPanel.tsx`（新）：页签本身。顶上是「任务」和「本阶段第 N 天」，右边两个按钮（查看全部、打开记录文件）；下面是「任务 / 备注」的切换和输入框；再下面是筛选和三组清单（任务、已完成、备注，后两组默认显示最近 5 条）。
  - 关联：画布上选中了卡片或分组框时，输入框下面显示「关联到：某某」，回车记下的这一条就带上指到它们的链接（最多 8 张，多了提示放进分组框）；点旁边的叉这一条就不关联。没选中时是一个「关联当前内容」的开关，打开后关联眼前的白板、论文那一页或笔记（原来便签上的链接按钮）。
  - 筛选：按标签（点 `#标签`）；按「所选内容」（只显示关联到画布上选中的卡片的，跟着选中变）。筛选条件和没写完的字放在页签外面，切到 AI 对话再切回来还在。
  - 点一条：关联了卡片的，画布转到那张卡片；没关联的，打开记录面板看详细内容。每条右边悬停时有一个「查看详细内容」的按钮。
  - 对外给 `openTaskPanel`（打开页签、光标放进输入框；可以指定下一条关联到哪张卡片、清单只显示哪张卡片的，下一条改动用）。
- `app/src/core/research/NodeRecordFloat.tsx`：删掉。几样别处也用的小东西（文案函数、错误代码换成文字、项目名）挪到新的 `NodeRecordText.ts`，`NodeRecordPanel.tsx`、`StageReviewTray.tsx` 改从那里取。
- `app/src/core/research/NodeRecord.ts`：新加 `linkedCards`（一条关联到了哪些卡片）、`sameBoard`、`matchesRecordFilter`（清单筛选）、`cardLabel`、`linkToTarget`（给指定的卡片做链接）；`currentContextLink` 改成用后两个，行为不变。
- `app/src/core/research/ResearchSession.ts`、`ResearchShell.ts`：面板从「文件、AI 对话」两个变成三个，加 `tasks`；加事件 `toggleTasks`；开关规则和 AI 对话一样（在侧栏里时只固定或收起，不关掉）。启动时恢复上次开着的面板，「任务」排在 AI 对话前面开。
- `app/src/core/service/Settings.tsx`：`researchSession.panels` 加 `tasks`（默认不开）。`app/src/core/subWindowOpenModes.ts`：加 `TaskPanel`，默认停在右侧栏。
- `app/src/components/activity-rail.tsx`：便签按钮换成「任务」按钮。`app/src/App.tsx`：去掉浮窗的挂载。
- `NodeRecordPanel.tsx`：底下的「显示便签」改成「打开「任务」页签」。
- `app/src/locales/zh_CN.yml`、`en.yml`：加 `research.shell.rail.tasks`、`research.nodeRecord.tasks` 一组、`panel.showTasks`；删掉只有便签用的 `float`、`toggleFloat`、`pending`、`empty`、`minimize`、`expand`、`close`、`inspect`、`panel.showFloat`；`noProject`、`attachHint`、`noContext`、`panel.emptyCurrent` 改成书面说法、不再提便签。`zh_TW.yml` 重新生成。
- 以前便签记在浏览器存储里的位置（`labweave-record-float:` 开头的条目）不再读，留着不碍事。
- 测试：`NodeRecord.test.ts` 加两条（一条关联了哪些卡片、按标签和卡片筛选、路径大小写和斜杠；卡片的叫法）；`ResearchSession.test.ts`、`AppShutdown.test.ts` 跟着加 `tasks`。

### 146. 画布上的任务进度环，清单和画布联动（2026-12-02）

分支 `canvas-tasks`。原来一条任务关联到卡片，只是清单里多一条链接，画布上那张卡片什么都不显示。现在关联了任务的卡片或分组框，右上角有一个进度环；清单和画布两边能互相找到。

- `app/src/core/research/TaskRing.ts`（新）
  - `countTasks`：从 `进展记录/进行中.md` 数出这块白板上每张卡片、每个分组框各关联了几项任务、完成了几项。只数任务，备注不算；一条任务关联两张卡片，两张都算；关联到别的白板、整块白板、论文的不算。
  - 画环：没有任务不画；有任务一项没完成是空环；完成一部分按比例走一段（蓝色，从正上方顺时针）；全部完成是整圈加对勾（绿色）。环的圆心在卡片上边线上、离右上角往左 26，让开角上的详细信息按钮和「本阶段变更」的橙点；缩得很小时半径不小于 6 像素，位置跟着往左让。收进分组框里看不见的卡片不画；历史阶段里的白板、项目外的白板不画；导出图片、复制为图片时不画。
  - 鼠标移到环上，上方显示一行「2 项未完成，共 3 项」或「3 项任务均已完成」。
  - 点环：「任务」页签打开，清单只显示这张卡片的任务和备注（筛选条上多一粒卡片名，点它取消）。
  - 记录文件改了（页签里加了、勾了，阶段总结封存了，切回窗口）就重读重算，所以阶段总结之后做完的环自己就没了。
  - `setTaskHover`：鼠标停在清单的一条上时，这块白板上和它无关的卡片盖一层半透明的底色变淡；关联的是分组框时，框里的卡片也保持原样；分组框本身不压。关联的卡片不在这块白板上、或者已经删了，就不变淡。
- `app/src/core/render/canvas2d/renderer.tsx`：画完卡片和「本阶段变更」的标记之后画进度环；加一个出图时的标记 `forSnapshot`，出图不画环。
- `ControllerNodeEdit.tsx`：在环上按下、又在同一个环上松开，算点了环；连点两下环不进入改字。`ControllerEntityClickSelectAndMove.tsx`、`ControllerRectangleSelect.tsx`：按在环上不选中、不拖动卡片，也不开始框选。
- `app/src/components/context-menu-content.tsx`：选中卡片或分组框时，右键菜单「标记为」那一段最前面加「添加任务」，打开「任务」页签并把光标放进输入框；输入框下面已经写着「关联到：某某」。
- `TaskPanel.tsx`：清单每一条加上鼠标移入移出时通知画布；页签切走时把画布还原。
- `app/src/locales/zh_CN.yml`、`en.yml`：`research.nodeRecord.tasks` 下加 `add`、`ringOpen`、`ringDone`。`zh_TW.yml` 重新生成。
- 测试：新加 `TaskRing.test.ts`（计数的几种情况、旧四节文件、环的位置和大小、点不点得中、三种环的画法、提示文字、点环、不该画的几种情况、记录变了跟着变、悬停变淡）。

### 147. 「任务」页签标题改显示课题名（2026-12-02）

分支 `canvas-tasks`。在开发版里截图核对 145、146 两条时看出来的：「任务」和「AI 对话」两个页签并排时，页签条、页签里的标题、下面的「任务 / 备注」切换按钮上，「任务」两个字连着出现三次。

- `app/src/core/research/TaskPanel.tsx`：页签里标题那一行原来写「任务」，现在写课题文件夹的名字（鼠标停上去是完整路径），后面照旧跟「本阶段第 N 天」；名字太长时截断，不挤掉右边两个按钮。页签条上的名字不变。

### 148. 进度环改成卡片右上角外面的小徽标（2026-12-03）

分支 `canvas-tasks`。第 146 条的环压在卡片上边线上、自带一块浅色底：在有颜色的卡片上像在边框上挖了个洞，颜色也不跟卡片走，还容易看成连线的接口。用户看了真卡片后选了「角外小徽标」这一种。

- `app/src/core/research/TaskRing.ts`
  - 原来：环的圆心在卡片上边线上、离右上角往左 26，半径 9，下面垫一块画布底色。现在：卡片上边线上方 4 像素、靠右（右端离右上角往左 12，让开详细信息按钮和「本阶段变更」的橙点）悬一粒圆角小徽标，整块在卡片外面，不压边线、不盖内容；里面是一个小环加「完成几项/共几项」，比如 `1/3`。底色是画布的底色，细边，所以卡片是什么颜色都一个样子。
  - 三种状态：一项没完成是灰色空环；完成一部分是蓝色的一段；全部完成是绿色实心点加对勾。
  - 大小跟着画布缩放，但只在 85%～125% 之间跟（100% 时高 20 像素、字号 12）；缩到 40% 以下数字看不清，只留一个 12 像素的小圆环。卡片比徽标还窄时徽标从卡片左边起。
  - 点哪里算点中：徽标那一块再往外 3 像素；卡片的边线和卡片里面不算。鼠标移上去的那行提示（「2 项未完成，共 3 项」）改到徽标上方。
  - 对外的名字：`ringGeometry`、`isInRing` 换成 `badgeGeometry`、`isInBadge`，另加 `taskLabel`；`findTaskRing`、`renderTaskRings`、`showTasksOfRing`、`setTaskHover` 不变，所以三个控制器和渲染那边不用改。
- 测试：`TaskRing.test.ts` 里位置、大小、点不点得中、画法、提示的几条照新样子重写，加了「数字位数多了徽标变宽」「只在一段范围内跟着缩放」「缩得很小时不写数字」三条（现在 18 条）。

### 149. Ubuntu 24.04（Linux）检查与打包流程（2026-12-04）

- 原来 GitHub Actions 只在 Windows 和 macOS 上跑检查，也只有 Windows 的云端打包流程；`tauri.conf.json` 的打包目标里没有 `deb` 和 `appimage`。
- `.github/workflows/check.yml`：检查矩阵加入 `ubuntu-24.04`，安装 WebKitGTK 4.1 等系统开发库后执行类型检查、Rust 单元测试、前端测试与 Linux 调试编译。
- `.github/workflows/linux-package.yml`：新增手动触发的 Ubuntu 24.04 打包工作流，构建 `.deb` 与 `.AppImage` 安装包，并将安装包与 `project-graph`、`project-graph-ownership-helper` 二进制一起上传为构建附件（打包时设置 `NO_STRIP=true` 与 `APPIMAGE_EXTRACT_AND_RUN=1` 适配 Ubuntu 24.04）。
- `app/src-tauri/tauri.conf.json` 与 `app/src-tauri/Cargo.toml`：`bundle.targets` 补充 `deb` 与 `appimage`；关闭 `bundle.linux.appimage.bundleMediaFramework` 不再向 AppImage 打包 GStreamer 插件；新增自定义桌面入口模板 `app/src-tauri/linux/LabWeave.desktop.hbs` 补上 `Exec={{exec}} %u` 与规范 `MimeType` 尾分号；`Cargo.toml` 的作者改为 `LabWeave`（`.deb` 的维护者取这里），补充仓库主页。
- 不设 `bundle.publisher`：它默认取标识符里的 `ai4know`，Windows 安装器用它拼注册表里记安装位置的键（`Software\<发布者>\LabWeave`），改了以后从 0.3.1 升级会找不到原来的安装位置。

### 150. 笔记和 AI 回答里显示网络图片（2026-12-05）

- 原来笔记预览只显示笔记旁边的本地图片，图床等网络图片一律拦下，显示「预览仅加载有权读取的本地相对路径图片」；AI 回答里的网络图片也只显示成「[说明]」。
- 现在 `http://`、`https://` 开头的图片直接显示（和 Obsidian、Typora 一样），阅读模式、实时预览和 AI 回答都一样。请求不带来源页（`referrerPolicy="no-referrer"`），不少图床按来源页防盗链。⌘（Ctrl）点网络图片用浏览器打开；右键菜单里的那些本地文件操作只对本地图片有。
- 认 Obsidian 的宽度写法 `![说明|430](地址)`、`![说明|430x200](地址)`：竖线后面是宽度，原来会被当成说明文字显示出来。
- 仍然不显示：`file://`、绝对路径、`data:` 等其他地址，以及 Markdown 里夹带的 HTML 图片。提示改成「无法显示此图片。图片地址请使用相对于笔记的路径，或以 https:// 开头的网址。」
- 代码：`app/src/core/research/DocumentFile.ts` 新增 `remoteImageUrl`、`imageAltAndWidth`；`DocumentView.tsx` 的 `DocumentImage`、`app/src/sub/AIWindow.tsx` 的 `SafeMarkdownImage` 用它们。
- `CLAUDE.md`：按用户要求删掉「数据只留在本机」那一条和它下面的四条联网例外；CI 那一行补上 Ubuntu 24.04。

### 151. 灵感库：看论文、看视频、刷论坛时冒出来的想法、疑问、待办先记在这里，想清楚了再上白板（2026-12-06）

- 原来零散的想法只能直接画到白板上，或者记进便签；便签记的是当前工作的进展，会进阶段报告，也发不到白板上。
- 灵感库是一整页，开在中间主区域，和文献库、白板、PDF 并列：竖栏「文献库」下面的灯泡按钮、Cmd/Ctrl+4、「视图」菜单都能打开。没做成左侧栏，窄了放不下图和出处。
  - 宽的时候左边是筛选栏：待整理 / 已上白板 / 归档，种类，出处（文档、网页、视频、白板、AI、其他），带图的，标签树。中间是按天分组的卡片墙，按宽度排一到四列。点开一张，右边是详情。
  - 窄了筛选栏收成「筛选」按钮，和白板分屏时排成一列，卡片照样能直接拖到白板上。
  - 顶上的输入框平时一行，点进去展开；回车记下，Shift+回车换行。种类有想法、疑问、待办，默认想法。
  - 搜索正文、标签、出处、原文、网址；在这一页按 Cmd/Ctrl+F 跳到搜索框。
- 「记一笔」小窗：在哪都能叫出来，Cmd/Ctrl+Shift+K 或「视图」菜单。自动带上正在读的 PDF、笔记（连页码）或正在用的白板当出处，贴了链接就让给链接。PDF 和笔记里选中文字后，小菜单多一项「记到灵感库」，带着原文和页码打开小窗。
- 一条灵感能带的东西：
  - 标签：正文里打 `#`，弹出已有标签补全，灵感库里用过的和文献库里的都算。末尾的一串标签从正文拿掉，句中的只去掉 `#`；纯数字不算标签。`方法/位置编码` 这种带斜杠的是层级，筛选栏里显示成树，点上级也能筛出下级。标签颜色按名字固定在 8 种里，深浅主题都看得清。
  - 图：贴截图、拖图片进来、点按钮选，最多 9 张，存在 `<项目文件夹>/.workbench/灵感库附件/`。卡片上是缩略图，点开看大图。
  - 出处：项目里的 PDF、笔记、白板，网页，视频（带时间点），AI 对话，或者随手写的一句（比如「组会上王老师提的」）。可以附一段原文。
  - 相关链接：最多 10 个。
- 链接：
  - 贴一个网址不进正文：第一个当出处，后面的进相关链接；正文里夹着的网址保存时也拿出来。从浏览器拖链接进来时带上网页标题。
  - 只看网址本身认出是哪个网站：B 站、YouTube、抖音、西瓜视频、Vimeo、知乎（问题、回答、文章）、小红书、微博、X、Reddit、V2EX、Hacker News、Stack Overflow、GitHub（issue、讨论、PR）、公众号、arXiv、DOI、OpenReview。
  - 视频链接里的 `t=` 等时间点认得出，出处那里能改，点了从那一秒开始放。
  - 不联网取网页标题和封面。arXiv、DOI 链接旁边有「加到文献库」：打开文献库的「按编号添加」并填好编号，用户确认后才联网（沿用 2026-11-13 的例外）。
- 卡片上：
  - 「问 AI」把正文、原文、标签、出处整理成引用，填进 AI 窗口的输入框。
  - 「已上白板 · 白板名」点了打开那块白板，对准当时生成的节点；节点或白板没了就提示，可以标回待整理。
  - 待办能勾选，勾完的过了当天自动算归档；也可以手动归档。点「…」或右键可以改种类、发到白板、删除（删前问一句）。
- 上白板：
  - 拖到白板上就落在鼠标处；从「发到白板」选一块，就放在那块白板视野中间，并避开已有卡片。没打开的白板在后台打开。
  - 生成一个文本节点，备注里写出处、原文、标签、链接，白板的 AI 文字版也就带上了。图片在下面排成图片节点，三张一行。网页和视频在右边生成链接节点，视频链接带上时间点。有图读不出来就整张卡都不放。落在分组框里就算进那个框。
  - 发过去的卡片留在库里，挪到「已上白板」。白板上的节点和卡片之后各改各的，不联动。
- 数据属于整个项目，不进哪一块白板：存在 `<项目文件夹>/.workbench/灵感库.json`，文件版本 2。版本 1 的照样读，下次保存写成 2；比 2 新的报错，不覆盖。每次改动先重读盘上的文件再改，写到临时文件后改名；内容不是我们写的样子时报错，不覆盖。退出前等没写完的落盘。
- 灵感库页和文献库一样，重启后不自动打开。没有新增设置项，没有新增联网。
- 这一版不做：让 AI 读灵感库、AI 整理灵感、键盘快速分拣、多选。
- 新文件（都在 `app/src/core/research/`）：
  - `Inspiration.ts`：数据和读写。
  - `InspirationLinks.ts`：认链接和视频时间点，不联网。
  - `InspirationCard.tsx`：卡片、详情、标签、出处、缩略图。
  - `InspirationCapture.tsx`：输入框和「记一笔」小窗。
  - `InspirationPanel.tsx`：整页。
  - `InspirationTab.tsx`：标签页。
  - `InspirationToBoard.ts`：上白板、回到节点。
- 接入处：
  - `NodeRecordMedia.ts`：存图、贴图、选图、读图、缩略图改成不限目录的通用函数，节点记录原来的函数改成调用它们；路径不许是绝对路径，也不许带 `..`。
  - `LibraryTab.tsx`、`LibraryView.tsx`：`openLibraryTab({ addById })` 打开文献库，并弹出填好编号的「按编号添加」。`Library.ts` 加 `loadedLibraryTags`，只看已经加载的文献库，不读盘。
  - `ReadingContext.ts` 拆出 `askAiAboutQuote`；`ReportLinks.ts` 导出 `focusCard`。
  - `PdfAnnotationUI.tsx`、`PdfView.tsx`、`DocumentView.tsx`：选中文字的菜单加「记到灵感库」。
  - `ResearchShell.ts` 加 `openInspiration`、`quickCapture` 两个事件，在 `ResearchSession.ts` 里处理。
  - `shortcutKeysRegister.tsx` 加 `researchOpenInspiration`（Cmd/Ctrl+4）和 `researchQuickCapture`（Cmd/Ctrl+Shift+K）；`ResearchMenu.ts` 的「视图」菜单加这两项；`activity-rail.tsx` 加按钮。
  - `AppShutdown.ts` 退出前多等一步。
  - 文案在 `research.inspiration` 下，选中菜单那一项是 `research.document.selection.capture`。
- 测试：
  - 新增：`Inspiration.test.ts` 21 条、`InspirationLinks.test.ts` 20 条、`InspirationToBoard.test.ts` 15 条、`InspirationPanel.test.tsx` 11 条。
  - 原有断言跟着改：`ResearchMenu.test.ts`、`native-macos-menu.test.ts`（「视图」菜单多两项）。

### 152. 灵感库合进来时修的几处（2026-12-07）

- 第 151 条（PR #11）合进 `main` 前审查发现的问题，单独一个提交修，原来的两个提交不动。
- 点卡片上的出处：出处写着是 PDF 或笔记，就核对文件真是 PDF 或笔记再打开，对不上就提示「无法打开此出处」。原来只看灵感库文件里写的种类，文件里写一个程序的路径，点了就会交给系统运行。（`InspirationCard.tsx` 的 `openInspirationSource`）
- 发到白板：网页出处和相关链接只有 `http`、`https` 开头的才生成链接节点。原来灵感库文件里写的 `file:` 等地址也会放上白板，在白板上双击就交给系统打开。（`InspirationToBoard.ts` 的 `webLinks`）
- DOI 链接里 `%` 写坏了（`%zz`、末尾单个 `%`）时照原样显示。原来解码抛错，整个程序跳到出错页，存过这样的链接之后再打开还是出错。（`InspirationLinks.ts`）
- 写灵感库文件前，按读的时候的规矩先查一遍，不通过就提示「这次修改有无法保存的内容」、不写。原来标签里有很多扩展区汉字或数学字母、时间点填了特别大的数时也会写进去，之后整份文件都会被判成坏的，什么都改不了。（`Inspiration.ts` 的 `mutate`）
- 两处出错没提示的补上提示：「记一笔」提交时拆链接出错；找不到白板或节点时点「标回待整理」出错。
- 很大的图（最长边超过 3000 像素）发到白板时，排版按图片节点最小 0.1 倍的缩放算，原来按更小的缩放排，图读出来后会压住旁边的图。
- 文案：`research.inspiration.errors` 加 `badSource`、`invalid`。
- 测试：`InspirationPanel.test.tsx` 加 1 条（出处不是 PDF 或笔记时不打开），`Inspiration.test.ts`、`InspirationLinks.test.ts`、`InspirationToBoard.test.ts` 各加 1 条；`InspirationToBoard.test.ts` 里假的「标回待整理」改成和真函数一样返回 Promise。

### 153. 连线标注的字号（PR #9，2026-12-07）

- 原来连线上的标注字号由画布自动定（跟着线宽），没法单独调。飞书上有人反馈后，bug 机器人提了 PR #9（`557aa655`）。
- 合进来的部分（机器人写的）：连线多存一个 `labelFontSize`（没设过就照旧跟着线宽算），各种连线样式（直线、曲线、弧线、折线、多目标连线）和 SVG 导出都按它画标注；点在标注上也算点中这条线，标注放大以后伸出线外的部分也能点选；曲线样式的标注改放在曲线中点。转换连线类型（有向、无向、弧线）时带着字号。
- 没要的部分：机器人把调字号的控件放在画布左下角状态条上，加减按钮每次差 1，能填的数几乎没有上限，和右键菜单里文本节点的「字号」不是一套。合并时去掉了 `edge-label-font-size.tsx` 和状态条上的改动。
- 现在：右键选中的连线（有标注的），菜单里连线那一段最前面多一行「标注字号」，和文本节点的「字号」一样：框里显示当前字号、能直接填（6～512），点箭头展开常用字号，旁边两个按钮一档一档调，档位和文本节点相同。选了几条字号不同的线时框里留空。每次调整记一步撤销。
- 代码：新文件 `app/src/core/research/EdgeLabelFontSize.ts`（选中的有标注的连线、显示的字号、设置、一档一档调）；`app/src/components/context-menu-content.tsx` 的 `FontSizeRow` 改成文本节点和连线标注共用，各自传读写的办法，只有文本节点的按钮提示快捷键（连线没有快捷键）。文案 `contextMenu.edgeLabelFontSize`。
- 测试：`EdgeLabelFontSize.test.ts` 4 条；机器人加的 `Edge.test.ts` 两条（字号、点中放大后的标注）和 `StageManager.test.ts`、`stageMouseInteractionCore.test.ts` 的改动随合并带进来。

### 154. 程序里原项目的名字、作者和链接换成 LabWeave 自己的（2026-12-07）

- 原来「设置 → 关于」还是 Project Graph 的样子：副标题「基于图论的思维框架图绘制软件」，介绍写「Project Graph 为头脑风暴……提供自由画布」，下面列原项目的四位开发者和 graphif.dev、graphif/project-graph 两个链接。0.3.2 安装包里就是这样。
- 现在：副标题「面向科研的白板工作台」；介绍改成 LabWeave 自己的（研究文件夹里的论文、图片、笔记放到白板上，连线分组、回看变化、阶段小结和汇报、请 AI 查漏补缺）；下面两栏是「项目仓库」（xw-Soleil/LabWeave、问题反馈）和「致谢」（一句「基于开源软件 Project Graph 修改而来，按 GPL-3.0 许可证发布，感谢原作者和所有贡献者」加原仓库链接）。栏目名从写死的中文改进文案文件，英文界面也跟着变。
- 「显示完整菜单」打开后的菜单栏：「关于」下面去掉了原项目的图文教程（从 graphif 的服务器下载教程文件）、6 个 B 站教程视频、「2.0 使用提示」、原项目官网文档；「操作」里去掉「打开逻辑节点文档」（打开 graphif.dev）。对应的命令和中英文案一起删掉。
- 右键菜单「更多文字」里的「标记为已完成」去掉：点了只弹一句「此功能已迁移到插件，详见 github.com/graphif/…」，我们没有插件系统。快捷键 `o k k`、`e r r`（打对勾、打叉，同样只弹这句话）一起删掉。
- 其他文字里的 Project Graph：「显示完整菜单」的说明、快捷键页里「关于」两条的说明、项目被占用时的提示（改成「另一个 LabWeave 窗口」）、AI 面板没有会话时的标题（`LabWeave AI`）、AI 工具窗口的「N 个白板工具」、快捷键说明里拿原项目官网当例子的网址（改成 example.com）、页面标题（`index.html`、`proxy.html`）、命令行 `--help` 的横幅和网址、`tauri.conf.json` 里命令行的说明。
- 删掉没人用的：`credits.tsx`（原项目的捐助账目页）、`account.tsx`（原项目的账号页），英文文案里原团队介绍（`about` 一整段）和插件系统欢迎语（`plugins` 一整段）。这几样界面上本来就打不开。
- 没动的：音效设置页的「一键下载官方音效」和「前往官方静态资源 GitHub 仓库」仍然从原项目的 `assets.graphif.dev`、`github.com/graphif/assets` 取音效，那是能用的功能，我们自己没有音效文件；代码注释里提到原项目的地方；包名 `@graphif/...` 和程序文件名 `project-graph`（改了会影响更新和数据目录）。

### 155. 删掉原项目留下、程序用不到的文件，去掉两种没人维护的语言（2026-12-07）

- 源码里没有任何地方引用的 41 个文件：原项目带来的编辑器零件（`components/ui/` 下的各种节点、工具栏按钮、日历、下拉框等 26 个）、`right-toolbar`、`toolbar-content`、`vditor-panel`，以及 `debugRender`、`RectangleElement`、`ControllerCamera/mac`、`useKeyBind`、`dataTransferEngine`、`use-mobile`、`use-debounce`、`use-mounted`、`utils/base64`、`utils/updater`、`utils/xml`、设置里的扩展页 `extensions.tsx`。删完又扫了两遍，确认没有只被它们用到的文件留下。`renderer.tsx` 里那行注释掉的 `debugRender()` 一起去掉。
- `app/src/assets/` 里没人引用的 8 个图片和文件：`versions.json`、`tauri.svg`、`react.svg`、`qq.svg`、`github.svg`、`poster.png`、`readme-demo.png`、`logo-animated.svg`。
- 原项目留下的配置、脚本、文档：`.trae/`、`.zed/`、`config.xlings`、`skills-lock.json`、`.cef-build/`（空的子模块指针）、误提交的 `.pnpm-store/v11/index.db`（`.gitignore` 加上 `.pnpm-store`，去掉原项目文档站的三行）、`benchmarks/`、`utils/`（原项目改代码用的 5 个脚本）、`docs/`、`app/README.md`（根目录 README 里指向它的半句一起去掉）。
- 语言：去掉接地气繁体（`zh_TWC.yml`）和印尼语（`id.yml`），设置里只剩简体、繁体、英文。以前选了这两种的，启动时自动改成繁体、英文，不弹「设置项格式错误」。Windows 安装程序的语言去掉印尼语。`AGENTS.md`、`CLAUDE.md`、两份工作流说明（`.agents/skills/`）里提到这两份文件的地方跟着改。
- 留着没动的：原项目的扩展系统（`packages/extprg*`、`app/src/core/extension/` 等，还接在启动代码里）、`.vscode/`（用 VS Code 一类编辑器时有用）。
- 测试：新文件 `app/src/core/service/SettingsLanguage.test.ts`（已存的 `id` 读出来是英文、`zh_TWC` 变繁体、没存时默认简体）；`Locales.test.ts` 去掉只针对那两份文件的判断。

### 156. 安装程序里的图换成 LabWeave 的（2026-12-08）

- 原来 Mac 安装窗口的背景写着「PROJECT GRAPH」「让想法，自由连接。」「Drag Project Graph into Applications」；Windows 安装程序左侧大图和右上角小图是原团队的 LiRenTech 标志。
- 现在：Mac 背景排版不变，配色换成 LabWeave 图标的米色和橙红色，文字改成「LABWEAVE」「面向科研的白板工作台」「Drag LabWeave into Applications」（`app/src-tauri/dmg/background.svg`、`background.png`；只做预览用的 `preview-overlay.svg` 和 `README.md` 跟着改）。Windows 两张图改成 LabWeave 图标加名字（`app/src-tauri/nsis/left.bmp`、`project-graph-install.bmp`），新增它们的源文件 `left.svg`、`header.svg`，开头注释写了生成命令。
- 这几张图在 git 历史里一并换掉了，0.1.0 到 0.3.2 重新打的安装包用的都是新图。

### 157. README 加上下载地址和飞书用户群二维码（2026-12-09）

- 原来 README 只讲功能和从源码运行，没写安装包在哪，也没有交流的地方。
- 现在：「能做什么」后面加两节。「下载」指向 Releases 页面，写明是内测版、支持哪几种系统、0.3.2 起会自动提示新版；「交流与反馈」放飞书用户群的二维码（`.github/assets/feishu-group-qr.png`，按原图缩到 686 像素宽）。程序代码没动。

### 158. 安装版里的本机 AI 程序也能读改白板（2026-12-11）

- 原来：Claude Code、Codex 这类本机 AI 程序在 AI 面板里读改白板，要靠一个 Node 命令行脚本当中转，这个脚本只在开发版里有，安装包里没有，所以安装版里它们只能看白板的文字版。
- 现在：LabWeave 自己在本机 127.0.0.1 上开一个只给这次对话用的 MCP 地址（带一次性密钥，拒绝网页发来的请求），程序声明支持 HTTP MCP 时就把这个地址交给它；白板工具直接作用于正在看的白板，权限照「外部 AI」那三个开关。不支持 HTTP 的程序，开发版里照旧退回命令行脚本。
- 新文件：`app/src-tauri/src/local_agent_mcp.rs`（收发请求）、`aiEngine/LocalAgentMcpHost.ts`（回答 MCP 请求）、`aiEngine/WhiteboardMcp.ts`（命令行和这里共用的权限、工具描述、出错说明，从 `ExternalAiWorkspace.ts`、`ProjectGraphMcpServer.ts` 挪过来）。连不上白板工具时的提示改写成说清原因。

### 159. AI 面板好用一些：不开白板也能问、回答能点回原文、能看到带了什么（2026-12-11）

- 没开白板时 AI 面板也能用：对话跟着研究文件夹保存（一个文件夹一份），AI 看研究文件夹的文件清单和正在读的文档，不带白板，也不给改白板的工具。竖栏上的 AI 按钮不再变灰，面板不再藏起来。没选研究文件夹时提示先选一个。（`app/src/core/research/FolderChatProject.ts`）
- 回答能点回原文：`read_pdf_text`、`search_pdf` 的结果每页带一个链接，提示词让 AI 写成 `[第 5 页](链接)`；链接带 `&quote=` 时，打开那一页后用阅读器的查找标出这句话。
- 输入框上方的小标签：除了当前白板和已选卡片，还显示正在读的文档（带页码）和在文档里选中的那段字，各有 ×，点了这条消息就不带（换了文档或重新选字自动恢复）。没开白板时显示「研究文件夹」。
- 选中卡片时不再只发编号：消息开头带上这些卡片、分组、连线的内容（每张截到 1500 字）。你的消息里这段收成一行「带了 N 个选中的对象」。
- 本机 AI 程序：白板在上一条消息之后改过时，告诉它一声（连着白板工具时提醒它重新看，没连上时附上新的文字版）。
- 回答下面多了「存为笔记」（问题当标题、回答当正文，存进研究文件夹最外层并打开）和「放到白板」（选中一张卡片时放在它右边并连线，否则放在视野中间；原来必须先选一张）。
- 开头的常用问题按眼下有什么来给（最多四个：选了卡片时多一个「解释选中的卡片」，在读文档时多一个「总结正在读的…」），下面一句用法提示。
- 工具调用那一行写白话加对象，例如「读 PDF 原文 · a.pdf」，不再是 `read_pdf_text`；本机程序调的白板工具也一样。
- 接口出错不再弹一闪而过的提示，在对话末尾显示一张卡片：出了什么事、怎么办，「重试」和（密钥、额度、模型、地址的问题）「打开 AI 设置」两个按钮，最后一行是原始报错。
- AI 面板里写死的中文（会话历史、删除确认、用量说明、思考过程、工具审批等）都挪进文案文件，英文界面跟着变。
- 测试：`AIToolUIPart.test.ts`（工具名、出错归类、拆出选中内容）、`ResearchContext.test.ts`（选中内容、没开白板）、`ReadingContext.test.ts`（点 × 不带）、`LocalAgentTransport.test.ts`（几种工具情况、白板改过、没开白板）、`PdfTools.test.ts`（页码链接）、`AIWindowLocalAgent.test.tsx`。

### 160. AI 设置里加「服务商」「从列表选模型」「测试连接」（2026-12-11）

- 「服务商」：选 DeepSeek、通义千问、Kimi、智谱、豆包、硅基流动、OpenRouter、OpenAI、Claude、Gemini 或本机 Ollama，就填好接口格式和地址；自己填的地址显示「自定义」。
- 模型名旁边一个下拉按钮：点开时问服务商有哪些模型（`GET …/models`），可以搜，点一个就填进去。
- 「测试连接」：用现在填的设置发一句最短的话，说多少毫秒收到回答；失败时说出了什么事、怎么改。
- 新文件：`aiEngine/AIProviderPresets.ts`（预设、取模型列表、测试连接）和测试，`app/src/sub/SettingsWindow/AIConnectionRows.tsx`（三行界面）。设置页支持「自己画的一行」和「输入框旁边的小控件」。

### 161. 删掉「AI 工具」窗口（2026-12-11）

- 原来顶部菜单「AI」下有「AI 工具」（原项目留下的），可以配 MCP 服务和 Skills，还列出 `activate_skill` 等工具。但 AI 面板从来不加载这些配置，窗口里的本机 MCP 服务调用的启动命令也早已按安全底线删掉，配了也不起作用。
- 现在：删掉这个窗口（`app/src/sub/AIToolsWindow.tsx`）、菜单项和对应命令（`openAITools`）。只有这个窗口用到的配置和技能代码（`AIMCP*.ts`、`AISkills.ts`）还留着，没删。

### 162. AI 面板换一套外观，参照 Zotero Agent（2026-12-11）

- 原来：AI 面板的样式散落在各处，字号、间距、圆角不统一；用户的话是一块灰底，回答里的标题偏大；每次调工具都显示一大块 JSON；表格和代码外面套着灰底框和一排按钮；出错、权限请求用的是通用提示框；看回答时往上翻会被拉回底部；系统是深色、程序是浅色时，代码里一半的字是浅灰，几乎看不清。
- 现在：
  - 新增 `app/src/css/ai-panel.css`，面板的颜色、字号、间距、圆角集中定义，深色主题跟着程序的主题走。
  - 顶栏变细，写明对话保存在哪块白板或哪个研究文件夹，右边的「使用的 AI」带一个状态点（设置没完成时是黄色）。
  - 空对话页改成：图标、标题、说明、「常用问题」列表。
  - 用户的话改成靠右的气泡；回答字号 14、行距放宽；表格、代码块只留一层细边框，复制、下载按钮鼠标移上去才出现；代码颜色按程序主题来。
  - 一次回答里连续调用的工具收成一行「已调用 N 个工具 · 名称…」，点开看每一步，再点一步看参数和结果（结果是文字时按原样换行显示）。
  - 等待时显示「正在思考」或「正在 + 工具名」，配一个点阵动画；出错、权限请求、本机 AI 程序的提示统一成左侧带色条的卡片。
  - 往上翻看时不再被拉回底部，出现「回到底部」按钮；发新消息或重试时才重新跟到底部。
  - 输入框里的附带内容改成圆角标签，发送、停止按钮改成圆形；上下文用量的小圆圈在还没有用量时不显示（空圈像在加载）。
  - 工具名的中文改成书面说法（如「查看全部卡片」「在白板中查找」）。
- 改动的文件：`app/src/sub/AIWindow.tsx`、`app/src/sub/AIWindowLocalAgent.tsx`、`app/src/css/ai-panel.css`、`app/src/css/index.css` 和三份文案。

### 163. 去掉卡片上的任务徽标（2026-12-11）

- 原来：关联了任务的卡片或分组框，右上角外面悬一粒小徽标（小环加「完成几项/共几项」，见第 146、148 条）；鼠标移上去显示还剩几项，点一下「任务」页签只列这张卡片的任务。
- 现在：商量后决定卡片上不显示任务标记。徽标、它的提示和「点徽标筛清单」都去掉了；点击、拖动、框选不用再绕开徽标。
- 留着的：鼠标停在「任务」页签的一条上，画布上无关的卡片变淡；右键卡片「添加任务」；任务关联卡片、点清单里的一条跳到卡片。
- 改动的文件：`app/src/core/research/TaskRing.ts` 改名为 `TaskHover.ts`，只留悬停变淡；`TaskPanel.tsx` 去掉按某一张卡片筛选；`renderer.tsx` 和三个控制器去掉徽标的判断；文案去掉三条。

### 164. 组会 PPT：照组会模板一页一个要点，AI 读整块白板、能看图，版式和字数由程序卡住（2026-12-11）

- 用户给了一页组会模板（左上是本页所属章节、和目录对应，下面一条红线，再下面一两句导语，一大块放实验曲线、架构图、流程图，右下角页码），要求：定格生成的 PPT 照这个版式出，配色可以换但要学术风格；一页只讲清楚一个点（这周的实验效果、想法的一个方面或一个步骤），不要满页小字；AI 要读到整块白板上的内容，包括图片、链接；配色、结构、构图的建议写进 AI 查阅的汇报说明里；这些在软件里定死。
- 以前：AI 只拿到勾选的条目，图片只给编号、看不到内容；草稿按节写段落，PPT 一页最多 7 行 22 号字，满了就续页；每页底下一行 9 号字的出处，最后还有「对不上的地方」「材料来源」「待核对项」几页字。
- 汇报说明（`ReportGuide.ts`）：
  - 新增「五、做成 PPT」（`SLIDE_GUIDE`）：结构（封面 → 目录 → 正文，组会常用的章节，一页一件事，正文 6–12 页）、每页的版式、图示区的四种（图、流程、数字、要点）和各自的字数、构图（有图先放图，两张图并排对比，方法用流程、效果用数字或曲线，细节写进讲稿，字不小于 16 号）、配色（白底、一个学术主色、正文深灰，可选深红、藏青、墨绿、青灰、靛紫、石墨灰）。这一段同时在 read_report_guide 里（程序自带的 AI、外部 AI 都读得到），程序生成汇报时也原样交给 AI。
  - 主色（`SLIDE_PALETTES`）、每样字的字数（`SLIDE_LIMITS`：说明里写的数和程序认的上限，上限是照版面量出来的，到了上限也不会出框）、目录最多 6 章、正文最多 16 页都在这里定，说明里的数字由这些常量生成。
  - 系统说明里那句提示、read_report_guide 工具的说明（`BuiltInToolRegistry.ts`）加上「做组会 PPT」，工具说明里写明取到的有 PPT 的结构、版式、构图、字数和配色。
- 草稿（`ResearchReport.ts`）改成一页一个要点：封面标题、一两句总述、主色、目录、每页（所属章节、1–2 句导语、图示区四选一、讲稿、出处编号）。程序收稿时：
  - 核对出处和图片编号都存在（不对让 AI 重来一次，和以前一样）；用了哪张图就算用了它配着的那条材料。
  - 目录里漏写的章节补上，没有页的章节不进目录，正文照目录顺序排。
  - 量每页的字数和条数（`layoutProblems`），超了把哪一页、哪一处、多少字、最多多少字列给 AI 改一次；还超（或者改的那次没回好）就截短、删掉多的条数（`fitDraft`），在待核对项里写明 PPT 第几页截过。AI 最多调两次。
  - 没挑配色、挑了没有的配色用深红。存下的草稿格式改成第 2 版，旧的读不了（只影响导出失败后的「重新导出」）。
- AI 能看图：图片缩到最长边 1024、白底 JPEG，和材料一起交给 AI，每张前面写明编号和配在哪条材料上；系统说明改成「只写图里看得清的，看不清的数字不要猜」。接口拒绝这次请求（400、413、415、422，多半是模型不收图片）时去掉图片再问一次，待核对项里写明这次 AI 没看图；不带图也被拒就报「AI 接口拒绝了这次请求」（新错误代码 `researchReport.rejected`）。看图时超时放宽到 6 分钟，回答上限 8000。
- AI 读整块白板（`StageReport.ts`）：
  - 勾选的照旧在前；白板上没勾的卡片排在最后当背景（标签以【白板】开头，带内容、备注、所在分组、来源文件、链接），整理时去掉的不放，什么都没有的连接点不放；放不下的不逐条列，合成一句「白板上另有 N 张没勾的卡片没有交给 AI」。
  - 图：白板上带图的卡片都交（图片卡片、图片文件卡片、PDF 框选的摘录、灵感卡片的封面），整理时去掉的除外；PDF 文件卡片上挂的第一页缩略图不交。没勾的卡片的图排在勾选的后面，放不下的同样合成一句。
  - 分组截图：以前只截两张以上勾选卡片的分组；现在有两张以上卡片（去掉的不算）的分组都截，勾选多的先截，最多 6 个。没有勾选卡片的分组标【白板】。
  - 勾选卡片之间的连线照旧单独一条；连到没勾的卡片的连线另放一条「【白板】别的连线」，排在最后。
  - 提示词里说明【白板】是背景：补上下文、找配图，重点还是讲勾选的和用户的原话。
- PPT（`ResearchReportExport.ts`，仍是自己拼的 .pptx）：
  - 封面（标题、一条主色横线、项目 · 类型、范围）→ 目录（主色方块里写序号，后面是章节名）→ 正文。正文每页照模板：左上 28 号粗体的章节名，下面 3 磅主色横线，再下面带主色方块符号的导语（24 号粗体），一大块图示区，右下角页码。
  - 图示区：图（一张居中，两张左右并排，各带一句 16 号图注）；流程（2–5 个浅底圆角框，框间主色箭头；框少时不拉满一行）；数字（1–3 张卡片，主色大字 + 说明）；要点（2–4 张卡片，2×2 或一行）。页面上没有小于 16 号的字。
  - 讲稿和这一页的出处放进每页的备注（新加备注母版和备注页）；封面的备注里是总述和要先核对的「对不上的地方」。对不上的地方、材料来源、待核对项不再单占几页，写在报告里。
  - 字体统一用微软雅黑；主题色跟着选的主色。
- 报告（Markdown）跟着 PPT 走：一章一个二级标题，一页一个三级标题（第一句导语），下面是第二句导语、图示（图片、步骤编号列表、数字、要点）、讲稿、出处；后面的对不上的地方、材料来源、待核对项照旧。
- 文案：`report.errors.rejected`。
- 测试：`ResearchReportExport.test.ts` 重写（报告照章节和页排、PPT 有封面目录且正文照模板、页面上没有小于 16 号的字、讲稿和出处进备注、两张图并排、字宽和截短）；`ResearchReport.test.ts` 改成按页的稿子，新加目录排序、超出版面的检查和截短、超了让 AI 改一次、改不成截短不失败、模型不收图片时只给文字再问、AI 看到了图、提示词里有版式和配色；`StageReport.test.ts` 加白板上没勾的当背景（卡片、图、链接、连线，去掉的不放）、分组按勾选多少先后截图；`ReportTools.test.ts` 查汇报说明里有做 PPT 的那一段。另外用各种页面、每样字都写到上限的一份稿子生成 PPT，用 python-pptx 打开、用 OOXML 校验通过，画出来看没有字出框。

### 165. agent 能做组会 PPT：取材料、看图、交稿三个工具，程序核对后照模板生成（2026-12-11）

- 用户问配好 agent 以后能不能直接在 agent 里说要做 PPT。164 之后不行：照模板出 PPT 只有「阶段回顾」里的「保存快照并生成汇报」按钮（用的是设置里的 AI 接口，不是本机 agent），agent 只能读到做 PPT 的建议，没有生成 PPT 的工具；应用内聊天也看不到图片。用户要求借鉴 GitHub 上的 ppt-master，把这个工具加进来。
- 借鉴的是 ppt-master（MIT 许可，hugohe3/ppt-master）的做法，没有用它的代码：分步走，先取材料、看图，提纲先给用户确认再写整页；检查只报错、不替模型改，模型照着改完再交，全部合格才导出。
- 三个新工具（`BuiltInToolRegistry.ts`，逻辑在新文件 `SlideTools.ts`），应用内聊天、本机 agent、外部 agent（MCP、命令行）都能用：
  - `prepare_slides`：取材料，和按钮交给 AI 的是同一份（上个阶段以来这块白板上改过、标记过的卡片，手填的记录，别的白板、论文、笔记在前，这块白板其余的内容当背景，图片一起取好；整理时去掉过的不取）。可以填类型（组会、周报、复盘）、名字和用户的原话。返回做 PPT 的四步、和提示词同一套的版式与稿子格式（`slideBrief`）、材料（一页最多一万二千字，有 next 就接着读）和可用图片。用户正在「阶段回顾」里整理这块白板时不取，请用户直接点按钮（整理时画布上的压暗、描边会截进分组截图）。
  - `view_slide_images`：看图，一次最多 4 张，缩到最长边 1024 的 JPEG。
  - `export_slides`：交整份稿子。程序核对格式、材料和图片编号（`draftProblems`，写明哪一页哪个编号不对）、每页的字数和条数（`layoutProblems`）；有一处不合格就逐条退回、什么文件都不写。改过一次还超出版面时可以带 `clip: true`，程序截短并在待核对项里写明。合格后和按钮走同一段导出（`exportSlideDraft`，和 `generateResearchReport` 共用 `finishReport`）：汇报/<名字>/ 下的 汇报.pptx、报告.md、来源.json、素材，不覆盖已有的；活动记录里记一笔，在程序里打开报告。不拍快照、不定格节点。
  - 取到的材料放在内存里，最多留 4 份，程序关了重新取。
- 只能在程序开着这块白板时用：新的工具能力 `report`（程序里的汇报流程）不在「程序没开也能用」的那一组里，外部 agent 在白板没开时会收到「请用户先打开」的提示。`export_slides` 另带 `files`（往项目文件夹写新文件），对外部 AI 算「改动」，设置里关掉「允许修改」时它不出现。
- 图片交给模型：
  - 外部 agent（MCP）：`view_slide_images` 的图作为图片内容返回，其余是文字。
  - 应用内聊天：接口是 Anthropic 格式时，图片在工具结果里交给模型（`toModelOutput`）；图片按这次调用的编号放在内存里（最近 12 次），不跟着聊天记录存盘。OpenAI 格式的接口会把工具结果里的图片当成一长串文字，这时不交图，告诉模型这次看不到图、只能按图片配的文字挑。
  - 定义里原来没用上的 `toModelOutput` 换成 `returnsImages`。
- 「阶段回顾」拆出不动画布的部分（`StageReview.ts` 的 `readStageReview`、`reviewCards`），定格生成汇报拆出 `stageReportMeta`、`stageReportSources`（`StageReport.ts`），按钮和 agent 共用。提示词拆成 `promptRules`，按钮的 `reportPrompt` 内容不变。
- 汇报说明：read_report_guide 新加「六、生成 PPT 文件」，说用哪三个工具、按什么顺序；「五、做成 PPT」开头改成「版式是程序定的，AI 只写内容」。工具说明、外部 agent 的说明里加上做 PPT 用这三个工具、不要自己拼 PPT 文件。
- 测试：新增 `SlideTools.test.ts`（没选研究文件夹、白板不在里面、正在整理时不取；取的材料去掉整理时去掉的；分页接着读；看图和不认识的编号；交稿退回问题时不记活动、不开报告；导出后记活动、开报告；导出失败说原因）；`ResearchReport.test.ts` 加 agent 稿子的几条（规矩和提示词同一套、问题写明哪一页哪个编号、不合格什么都不写、合格照按钮导出、clip 截短并写明）；`StageReview.test.ts` 加不动画布算出同样的整理；`AIToolsAdapter.test.ts` 加图片交给模型、OpenAI 格式不交图；`ProjectGraphMcpServer.test.ts` 加图片作为图片内容返回、关掉修改时没有 export_slides；工具目录相关的几处数量和清单跟着改。

### 166. agent 做 PPT 能指定时间段和白板上的某一片（2026-12-11）

- 用户问做 PPT 能不能按指定的位置、或者某个时间段的进展来做（画布上会按时间定格，用来看这周的进展）。165 的 `prepare_slides` 只能讲「上一次定格到现在」、整块白板：过去某一段补做不了；只讲某一片只有「阶段回顾」里的「只讲选中的」能做。用户要两项都加。
- 时间段：`prepare_slides` 新加 `from`、`to`，填 list_snapshots 里快照的名字，或者节点的名字（例如「2026-12-04 组会」，同一天定格过几次的取最后一次）。
  - 只给 `from`：从那次算起讲到现在，用眼前的白板。不接着用今天同类节点整理时去掉的、敲的原话。
  - 给了 `to`：讲到过去那次定格为止，材料全从那次定格的快照里取：那时这块白板的样子和图片、那段时间的活动记录（批注、笔记、右键标记）、别的白板在那段时间里的变化、那次定格时去掉的条目和敲的原话。没给 `from` 时从那个节点当初比的那份算起。名字和类型默认照那次定格的，汇报放在 汇报/<那个节点>/ 下（已有的不覆盖，加序号）。
  - 这段时间里定格过几次的，各次封存的手记都取（同一条只列一次）；讲到现在的另加「进行中」的那份。
  - 过去那次的白板用回看的读法在后台读成一块白板（`LookbackBoard.ts` 新加 `loadSnapshotBoard`，`openLookback` 也改用它的那一半），不开标签、不标变化，取图、截分组图和现在的白板一样走；用完就关。用户正在「阶段回顾」里整理时，过去那一段照样能做。
  - 论文批注没有存进快照，取的是现在还在的：这段时间里改过的，不包括这段时间结束以后才加的（`StageReport.ts` 的取材料多了 `until`）。
  - 对不上时说清楚：找不到那次定格就列出最近几次；from 不比 to 早、那次定格时还没有这块白板、快照里的白板或图片读不出来，各有一句。
- 白板上的某一片：新加 `sections`（分组名，套在里面的分组一起算）和 `selected`（画布上现在选中的，选中的是分组就连同里面的）。这一片以外的卡片不讲，也不当背景、不配图、不截图；别的白板、论文和笔记不取；用户的原话和手记照样取。分组名对不上时列出白板上有的分组；什么都没选中时请用户先选。
- 返回里加 `range`（实际取的是哪一段）和 `area`；这段时间什么都没变时加 `hint`，告诉 agent 要讲已经定格过的那一段就用 `to`。做 PPT 的步骤里，提纲要先说讲的是哪一段。
- 顺带改的：agent 做 PPT 不定格，手记不会封存进这次的节点，材料里手记的链接原来指向一份不存在的封存记录，现在指向它们现在在的那份（取材料多了 `recordsStay`，按钮那条路不变）。算白板文字版的地方合成一处（`StageReview.ts` 的 `boardSidecar`），从快照读出来的白板没有自己的路径，照这块白板在项目里的路径算文件卡片的相对路径。
- 说明：prepare_slides、list_snapshots 的工具说明，read_report_guide 的「六、生成 PPT 文件」，外部 agent 的说明，都加上怎么指定时间段和某一片。
- 测试：`SlideTools.test.ts` 加过去那一段（从那次定格的白板取、用完关掉、名字和类型照那次的、交稿时活动记录里带快照名）、对不上时的几种说法、只讲几个分组或选中的、什么都没变时的提示；`StageReview.test.ts` 加从更早的快照讲到现在（中间封存的手记也取）、讲过去那一段（只取那之前的活动、那次去掉的和原话）；`StageReport.test.ts` 加手记链到现在在的那份、过去那一段不取之后才加的批注；`LookbackBoard.test.ts` 加后台读出某次定格的白板、不开标签。
- 合进 `main` 时（2026-12-12）的调整：这个 PR 是在第 158 条之前拉的分支，第 158 条把外部 AI 的权限判断和工具结果的出口挪进了 `WhiteboardMcp.ts`（命令行 MCP 和程序给本机 AI 程序开的地址共用）。所以「写项目文件也算改动」和「工具结果里的图片当图片交出去」改在 `WhiteboardMcp.ts`，两条路都生效；程序给本机 AI 程序的工具说明也加上做 PPT 的那一句；没开白板、对话归研究文件夹时（第 159 条），应用内聊天不给这三个做 PPT 的工具。原来的第 158–160 条顺延为第 164–166 条。

### 167. 灵感库：记下第一条灵感后程序跳到出错页（2026-12-08）

- 在 Windows 上打开灵感库，记一条灵感按回车，整个程序跳到「React 组件渲染出错」，报 `RangeError: Invalid language tag: zh_CN`。
- 原因：卡片上的时间、按天分组的日期标题用界面语言代码（`zh_CN` 这种，和文案文件名一样）去格式化日期，浏览器只认 `zh-CN` 这种语言标签，直接抛错。列表空着时没有日期要显示，所以第一条记下来才出错。不只 Windows，界面是简体或繁体中文时各系统都会出错；英文、印尼文界面的代码 `en`、`id` 本来就是合法的语言标签，不受影响。
- 现在：`InspirationCard.tsx` 新增 `dateLocale`，把界面语言换成语言标签（`zh_CN` → `zh-CN`，`zh_TW`、`zh_TWC` → `zh-TW`，`en`、`id` 不变，认不出的按系统语言）；卡片时间（`InspirationCard.tsx`）和日期标题（`InspirationPanel.tsx` 的 `dayLabel`）都用它。
- 测试：`InspirationPanel.test.tsx` 里假的界面语言原来写成 `zh-CN`，所以没测出来，改成和程序里一样的 `zh_CN`；加 1 条，五种界面语言都能格式化日期。

### 168. 灵感库：卡片拖动排序，链接有封面，拖卡片只在白板上才提示放上去（2026-12-08）

- 用户试用后提的：卡片想自己摆位置；只有贴的图有预览，B 站、网页链接只有一行字；拖卡片时总提示「松开放到白板」，可灵感库页上根本没有白板；卡片多了要能上下滚。
- 排序：
  - 去掉按天分组的日期标题，整页一面卡片墙，按灵感库文件里的先后排，新记的在最前面（原来就是这样存的，已有的卡片位置不变）。卡片右上角今天记的写几点，更早的写哪天，不是今年的带年份。
  - 在页面里拖一张卡：拖到另一张的上半截就排到它前面，下半截就排到它后面，其他卡片当场让开，原位置留一个淡的影子；拖到卡片墙上下边上会自己滚。松手才存（`Inspiration.ts` 新增 `moveInspiration`，和别的改动一样先重读文件再写）；Esc 取消。筛选着的时候也能拖，按看得到的前后一张定位置。
  - 文案去掉 `research.inspiration.today`、`yesterday`。
- 拖到白板：只有鼠标下面真是一块白板（和灵感库分屏时）才提示「松开放到白板」，松手才放上去；别处松手什么都不做，不再弹「没有打开的白板」。`InspirationToBoard.ts` 新增 `isBoardAtClientPoint`。
- 链接预览（新文件 `InspirationPreview.ts`）：
  - 出处是网页、视频的，第一次显示时联网取标题和封面：B 站用视频信息接口（`api.bilibili.com/x/web-interface/view`，b23.tv 短链接先跟着跳到视频页），YouTube、Vimeo 用 oEmbed，其他网页读页面里的 `og:image`、`og:title`（没有就用 `<title>`）。请求不改 User-Agent，不冒充浏览器。
  - 封面存进 `<项目文件夹>/.workbench/灵感库附件/链接预览/`（和贴的图一样按内容指纹命名，只收 PNG、JPEG、WebP），标题和封面路径记在同一个文件夹的小 JSON 里，以后直接读，没网也能看。灵感库文件格式不变。
  - 卡片没有自己的图时，显示出处（没有出处就用第一个相关链接）的封面，视频左下角带时间点，点封面打开链接（视频从记下的时间点开始）；出处没写标题时显示取到的标题，网站名挪到后面。详情里出处上面放大图，相关链接前面放小图、显示标题。
  - 只连公网的 http/https，一律换成 https；本机、内网名字、直接写的 IP、带端口或账号的网址都不连，跳转的每一跳都查。网页最多读 2MB，封面最多 8MB，10 秒超时，同时最多连 3 个。
  - 取不到（要登录、被拦、断网，比如小红书、知乎常常这样）不提示，卡片照旧显示网站和网址，这次打开程序不再重试；封面下不来时标题照样显示。
- 卡片墙本来就是单独滚动的（输入框、搜索框不跟着滚），这次在浏览器里放 30 张卡片核对过滚轮滚动、拖到边上自动滚。
- 测试：新增 `InspirationPreview.test.ts` 7 条；`Inspiration.test.ts` 加 1 条（挪位置）；`InspirationPanel.test.tsx` 原来「拖到白板」那条改成 3 条（拖动排序并保存、Esc 还原、只有白板上才提示和放上去），加 1 条（网页出处显示取到的标题和封面、点封面打开）。

### 169. 灵感库：B 站、网页的预览取不到时写原因，卡片一样大，和白板左右或上下分屏（2026-12-08）

- 用户在 Windows 上试了 168 之后：B 站、小红书、网页链接还是没有预览；卡片高高低低不整齐；灵感库和白板只能上下分，想要左右分，分隔线要能拖。
- B 站没有预览的原因：168 用的 B 站视频信息接口只认浏览器，程序发出的请求（HTTP 插件会自己加上 `tauri-plugin-http/版本号` 的 User-Agent）一律给一张错误页，程序把错误页当 JSON 读就失败了，又没在卡片上说。B 站的视频页本身对程序的请求照常给出标题和封面，只是不管要没要都用 gzip 压缩，HTTP 插件不解压。
- 现在取预览（`InspirationPreview.ts`）：
  - 不用 B 站的接口，B 站视频和别的网页一样读视频页里的 `og:title`、`og:image`，标题去掉结尾的「\_哔哩哔哩\_bilibili」；b23.tv 短链接跟着跳到视频页。仍然只用程序自己的 User-Agent，不冒充浏览器。
  - 网页、封面回来是 gzip、deflate 压缩的就解开（`unpackBody`，用浏览器自带的 `DecompressionStream`；没写响应头但内容是 gzip 的也认）。网页只读开头 2MB（解开后算），超过就截掉，不再整页不要。
  - 跳到登录、人机验证页的（小红书跳到 `website-login`）算「要登录」，不再把登录页的标题当成预览。
  - 取不到时记下原因：不是公网地址、网站拒绝（带 HTTP 状态码）、跳转太多次、超时、连不上、要登录、页面里没有标题和封面、内容读不了；封面没下下来也记原因（网页没给封面图、封面太大、下载失败）。
  - 只有带封面的才存进项目（缓存文件版本改成 2，168 存下的旧缓存不认，重新取一次，免得留着登录页的标题）；只有标题的这次打开程序里用，下次打开再取。
  - 每个链接的状态（在取、取到了、取不到和原因）同一时间各处一致：卡片、详情里的同一个链接一起变。
- 卡片：
  - 每张卡一样大（248px 高），一行一行从左到右排，列宽一样，不再按估计的高度往最短的一列里塞。标题最多两行；有图或封面时正文、引文各最多两行，图片、封面占中间剩下的地方；没有图时正文最多六行（有引文时正文、引文各三四行）；出处、标签贴在卡片底下，标签一行放不下的截掉。几张图的只放第一张，右下角写「+n」。
  - 网页、视频链接还没有封面时，封面的位置放一块占位：网站图标、取到的标题、网址；正在取写「正在取预览…」，取不到写原因（鼠标停上去还能看到插件报的原话），旁边「重试」重新取一次。不是公网地址、网页没给封面图的不给重试。
  - 拖动排序改成看左右：拖到一张卡的左半边排到它前面，右半边排到它后面（只有一列时还是看上下半截）。
- 分屏：
  - 灵感库页右上角（搜索框旁边）两个按钮：「放到白板右边（左右分屏）」「放到白板下面（上下分屏）」，把灵感库挪到最近用过的白板旁边，两边各占一半，中间的分隔线照旧可以拖（拖动在 `docked-area.tsx` 里本来就有）。已经这样摆着的那个按钮显示按下；没开白板时按钮是灰的，提示先开一个白板。
  - 原来拖标签到白板右边、标签右键「向右拆分」也能左右分，但新的一栏只占两成宽，放不下卡片。这两个入口没改。
  - 代码：`InspirationTab.tsx` 新增 `boardSplit`、`useBoardSplit`、`placeInspirationBesideBoard`；`TabWorkspace.moveTab` 多一个可选的 `sizes`（拆成两栏时两边各占多少）。
- 文案：`research.inspiration.splitRight`、`splitBottom`、`splitNeedsBoard`、`previewLoading`、`previewRetry`、`previewFailed`、`coverFailed`、`previewReasons.*`。
- 测试：`InspirationPreview.test.ts` 改成 8 条（B 站走视频页、gzip 解压和截断、登录页、取不到的原因和重试、只有标题的不存、旧缓存不认）；`InspirationPanel.test.tsx` 拖动改成按格子排的位置、加一段跨行拖，新加 3 条（卡片上写取不到的原因并能重试、每张卡一样大、分屏按钮）。在浏览器里用假网络（B 站页压缩、小红书跳登录页、linux.do 和知乎 403、GitHub 有封面）放 30 张卡片看过排版、重试、分屏按钮和拖动。

### 170. 灵感库：整张卡都能拖，分屏按钮再点取消，白板上是一张灵感卡片、删了就不算「已上白板」（2026-12-08）

- 用户在 Windows 上试了 169 之后：拖 YouTube 灵感卡片时，按在封面上拖不到白板，只有按在卡片四周的白边上才行；分屏按钮点了分屏，再点没反应；在白板上删了灵感卡片，灵感库里还算「已上白板」；希望拖到白板上的也是一张卡片，点开能看到卡片里的详细内容。
- 拖动：卡片上的封面、链接占位、标签都是按钮，169 里按在按钮上一律不起拖。现在只有输入框、文本框、菜单里按下去不起拖，其余地方（包括封面）挪过 5px 就是拖，没挪就还是点它（封面照旧打开链接）；拖完浏览器补的那个点击不会打开链接。卡片上禁掉浏览器自己的拖链接、拖图片，免得抢走指针。
- 分屏按钮：已经按下的那个再点一下，取消分屏，灵感库挪回那块白板所在的一栏，当它旁边的一个标签（`InspirationTab.tsx` 新增 `joinInspirationWithBoard`）。按下的按钮鼠标停上去写「取消分屏」。
- 白板上的灵感卡片（新的白板对象 `InspirationCardNode`）：
  - 以前发到白板上是一个文字节点，有图的在下面排开图片节点，有链接的在右边生成链接节点。现在是一张 280×260 的卡片，照灵感库里的卡片画（`InspirationCardRenderer.ts`）：上面是封面（卡片自己的第一张图，没有就用网页、视频的封面，铺满裁掉多余的），下面是种类（想法、疑问、待办，勾掉的待办多一个「已完成」）、标题和正文，底下是出处一行和标签（一行放不下的写「+n」）。没有封面时文字多显示几行。开着隐私保护时只画种类。鼠标移上去，卡片上方写「灵感库里的卡片 · 点一下看详情」。
  - 卡片里存一份灵感的内容（种类、文字、出处、标签、出处原文和相关链接写成的备注、封面缩略图），白板拿到别的电脑、灵感库里删了这张卡，也照样看得到。封面缩略图最长边 640，存进白板的附件。
  - 点一下（没拖动、没按 Shift / Ctrl）在右边打开小窗（`InspirationCardWindow.tsx`）：灵感库里还有这张卡，就是灵感库右边那个详情，在这里改文字、标签、图、链接，灵感库和白板上的卡片一起变；灵感库里没有了，显示卡片上存的那份，并说明原因。再点另一张卡，小窗换成那一张。
  - 和别的白板对象一样能选中、拖动、连线、删除、复制粘贴（封面附件一起带上）、改颜色、加标签、放进分组框、搜索（搜文字、出处、标签、备注），白板的 AI 文字版里写成「灵感」，带上出处和链接，AI 工具读白板时也能拿到这些字段，导出图片时等封面解出来再画。
  - 早先版本发上去的文字节点不动。
- 「已上白板」和白板对上（`InspirationToBoard.ts` 的 `syncInspirationBoard`、`trackInspirationBoards`，`Inspiration.ts` 的 `syncBoardPlacements`）：
  - 白板一改（停手 0.3 秒）、撤销重做、白板刚打开、灵感库变了、网页封面取到了，各对一遍开着的白板。
  - 白板上的卡被删了（包括撤销了放上去那一步），灵感库里这块白板的那条记录去掉，卡片回到「待整理」；撤销删除、粘贴出来的卡补上记录；草稿存成文件、白板改了名，记录跟着改。早先发上去的文字节点删了也算。别的白板的记录不碰：有文件的白板按路径认，草稿按在这块白板上见过的节点认。只读的回看白板不参与。
  - 灵感库里改了卡片（文字、种类、标签、出处、勾掉待办、换图），白板上的卡片跟着改，封面跟着换；这类改动不记进撤销，只把白板标成未保存，让自动保存存下来。
  - 灵感库文件没变化时不写（`mutate` 原样给回就不写也不通知）。灵感库读不出来时提示一次，不是每改一下白板就弹一个。
  - 现在放到白板上也走这一遍：放好卡片就对一次，不再单独记。
- 其他：标签颜色的算法挪到 `Inspiration.ts`（`tagHue`），灵感库和白板上同一个标签同一种颜色；`FileCardRenderer.tsx` 导出画小标签的几个函数给灵感卡片用；`FileCardContent.ts` 的 `makeImageThumbnail` 导出，可以指定最长边。
- 文案：`research.inspiration.unsplit`、`board.done`、`board.openHint`、`board.detailTitle`、`board.missing`、`board.notes`、`board.coverFailed`、`board.syncFailed`。
- 测试：新增 `InspirationCardNode.test.ts`（存取、封面解码、挪动、AI 文字版）、`InspirationCardRenderer.test.ts`（封面裁切、标签放不下写 +n、没封面多几行字、已完成、隐私保护、悬停提示）；`InspirationToBoard.test.ts` 改成放一张灵感卡片（封面从自己的图或网页封面来、读不了图不放、还不知道封面时去取）并加上和灵感库对的几条（灵感库改了卡片跟着改且不进撤销、换封面、打开改动撤销灵感库变化时各对一遍、回看白板不对、出错只提示一次）；`Inspiration.test.ts` 加 4 条（删了去掉记录撤销补回、别的白板和早先的文字节点、草稿认记录并跟着存成文件、粘贴的副本）；`InspirationPanel.test.tsx` 加按在封面上拖到白板、分屏按钮再点取消。
- 搬进 `main` 时（2026-12-12）的调整：第 167–170 条是同伴 12-07、12-08 在自己分支上的四个提交，那条分支拉在 12-08 改写历史之前，所以一个个搬过来，原来的编号 154–157 顺延为 167–170。第 163 条已经去掉卡片上的任务徽标，`ControllerNodeEdit.tsx` 里「按在徽标上不算点灵感卡片」的判断跟着去掉，其余照原样。

### 171. 重新打开 PDF 回到上次那页更可靠；两条时过时不过的测试（2026-12-08）

- PDF：重新打开时阅读器等版面排稳就滚回上次那页（第 134 条）。但阅读区有了尺寸约 150 毫秒后，EmbedPDF 的缩放部件还会按宽度再算一次缩放，并按它记着的滚动位置重新摆放页面；浏览器若还没报上「滚回那一页」那次滚动（排版慢时会这样），页面就被拉回开头，「读到第 1 页」还被记到本机。现在滚到那一页以后，到用户点、滚轮、按键或自己翻到别的页为止，缩放重算把页面拉走了就再滚回去，被拉到的那页不记。从白板摘录卡片跳过去也一样。代码在 `app/src/core/research/PdfView.tsx`（`landed`）。
- 测试 `PdfView.test.tsx`「returns to the last read page…」改成显式等那次迟到的重算算完再检查：原来本机跑得快，重算来之前测试就结束了，GitHub 的机器慢才撞上，所以时过时不过。现在机器快慢都走同一条路，拿改之前的代码跑每次都失败。
- 测试 `local_agent.rs` 里写假脚本的 `TestDirectory::executable` 改成让 `cp` 进程写最终文件：测试多线程并行跑时，别的测试刚 fork、还没 exec 的子进程会带走本进程写文件时的句柄，紧接着运行脚本，Linux 报「文件正忙」(ETXTBSY)。程序代码没改。

### 172. 0.3.3 内测版（2026-12-12）

- 内容是 0.3.2 加上第 142～171 条：「任务」页签和备注、笔记里的网络图片、灵感库、连线标注字号、换掉原项目的名字和安装图、AI 面板两批（本机 AI 程序在安装版里也能读改白板、新外观、去掉「AI 工具」窗口）、去掉卡片上的任务徽标、组会 PPT、PDF 重新打开回到上次那页更可靠。
- 第一次走应用内更新：装着 0.3.2 的打开程序就会收到提示。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.3.2` 改成 `0.3.3`。

### 173. 灵感库：打开就能记、PDF 里截图记灵感、详情以正文为主（2026-12-14）

- 用户提了三点：记灵感不够方便，打开页面要能直接写想法、加图片、链接或文献位置；要一个截图快捷键，在 PDF 里截一张图，截完直接在截图框下面写想法，保存时把这张图的出处一起记下；点开卡片后的详情里预览占的地方太大，应该正文占大头。
- 记灵感（`InspirationCapture.tsx`）：
  - 灵感库页顶上的输入框不再是「平时一行、点进去才展开」：一直展开，打开页面光标就在里面。
  - 输入框下面原来只有图标的按钮改成带字的：「图片」「链接」「文献位置」「写出处」（有出处时是「加原文」），排在种类按钮前面。
  - 「链接」：点开一个网址框，回车或者贴进去就收下；不是 http、https 的提示一句、不收。第一个链接当出处，后面的进相关链接（和直接贴进正文一样）。
  - 「文献位置」：弹出一个可以搜的列表，先列正开着的 PDF、笔记（带上读到的页），再列文献库里带 PDF 的文献（`Library.ts` 新加 `loadedLibraryPapers`，只用已经读好的那份，不为这个读盘；`ReadingContext.ts` 新加 `openDocuments`）。选了就是出处；原来的出处如果是用户自己贴的网页、视频，挪进相关链接。
  - 出处是 PDF 时，那一行后面有一个页码格子可以改（`InspirationCard.tsx` 的 `PageField`，`SourceStrip` 新加 `hidePage`）；详情里也一样能改页码。
- 截图记灵感：
  - 新快捷键「截图记灵感」（默认 Ctrl+Shift+A，只在程序里有用，不是全局快捷键；「视图」菜单和 PDF 批注工具栏里也有）。在 PDF 里按了以后拖一个框，松手后框留成虚线，框的下面弹出一张小卡片：上面是刚截的图，下面直接写想法，回车记下。
  - 记下的这条灵感带着这张图，出处是这份 PDF 和截图所在的页码；之后从卡片或详情点出处会打开这份 PDF 并翻到那一页。在卡片里再贴链接不会把出处换掉，进相关链接。
  - 截图不是系统截屏：是让 PDF 引擎把框住的那一块重新画出来（长边约 1600 像素，和「框选图片区域」发到白板的图一样清楚），不往 PDF 批注里加东西。太小的框当误点；Esc 或卡片上的叉取消；卡片贴着框的左下角，放不下就往回收，不出阅读区。
  - 眼前不是 PDF 时按快捷键只提示一句「要在 PDF 里用」；这份 PDF 设了不许复制内容时不能截；还没选项目时提示先选项目。
  - 实现：`PdfAnnotationUI.tsx` 的工具里多一个 `snip`（不依赖批注是否读好），控制器多 `snip`、`setSnip`；`PdfView.tsx` 接 `snipCapture` 事件、画图、摆卡片；`InspirationCapture.tsx` 新加 `SnipCaptureCard`（里面还是同一个输入框组件，多了 `initialImages`、`sourcePinned`）。
- 详情（`InspirationCard.tsx` 的 `InspirationDetail`）：
  - 正文放在最上面：15px、行距 1.75、没有边框，点进去直接改。高度跟着字数走：字少就矮，下面的几行紧跟着；字多了最高占到窗口高度的六成左右，再多就在正文这一块里上下滚。失焦或 Ctrl/Cmd+回车保存，Esc 还原。（第一版是「至少占详情的将近一半」，用户试用后说字少时空着一大块，改成现在这样。）
  - 标签、图片、出处、链接、上过的白板收到下面，改成「左边小标题、右边内容」的紧凑行。图片从三列大图改成一排小缩略图（点了照样看大图）；网页、视频出处的封面从整行 16:9 的大图改成出处旁边的一张小图，没有封面时不再占一大块，取预览中、取不到只写一行字（能重试）。
- 用户试用后又改的三处：
  - 出处那一行（`SourceStrip`）名字很长时会压到后面的页码、打开和去掉按钮上（截图后的小卡片、详情里的视频出处都有）：名字原来不许缩，现在放不下就省略，鼠标停上去看全名。卡片上的出处行是同一个组件，一起好了。
  - 截图后的小卡片：上面只写「截图记灵感 · 第几页」，文献名只在出处那一行写一遍；出处已经定了，不再给「文献位置」「加原文」，不显示回车提示（挪到「记下」按钮的悬停提示里）；输入框的提示换成一句短的。输入框下面的按钮分成两组，放不下时整组换行。
  - 详情里出处下面那个输入框（原文）去掉：想法写在上面的正文里，那个框一直空着占地方。记的时候带上的原文（PDF 里选中的那段）照样显示成一小段字，鼠标移上去可以去掉；不能在详情里新加或修改原文了。
- 文案：`zh_CN.yml`、`en.yml` 加上面这些；`zh_TW.yml` 用 sync-locales 生成。
- 测试：`InspirationPanel.test.tsx` 加打开就能输入且按钮都在、从网址框加链接（不是网址的不收）、挑开着的 PDF 或文献库里的文献当出处并改页码（原来贴的链接挪进相关链接）、截图后的小卡片（位置不出界、只留加图片和加链接、图和 PDF 页码一起存、贴链接不换出处、Esc 不存、图画不出来时说明并关掉）、详情里出处下面没有空的输入框（已有的原文显示成字、可以去掉，出处名字可以省略）；`PdfView.test.tsx` 加截图流程（快捷键事件进入框选、太小的框不算、不加批注、交给卡片的页码和位置、Esc 取消）和没选项目时的提示；`ResearchMenu.test.ts`、`native-macos-menu.test.ts` 的「视图」菜单清单加上新的一项。

### 174. Windows 上配不好 Codex：照提示装好的转接器找不到（2026-12-11 改，2026-12-16 提交）

- 用户在 Windows 上照「本机 AI 程序」页的安装命令装了 Codex 转接器，回到程序里一直是「缺转接器」。在用户电脑上查到：命令在 PowerShell 里把 `codex-acp.cmd` 装进了 `C:\Users\<用户>\.local\`，程序只去 `.local\bin` 里找。Windows 上 npm 带 `--prefix` 时把程序直接放在那个目录、不建 `bin`；在 cmd 里 `$HOME` 还不会展开，会装进当前目录下一个叫 `$HOME` 的文件夹。手动用转接器连那台电脑上的 Codex（0.142.3）能握手、能建会话，所以只差找不到。
- 安装命令：Windows 上去掉 `--prefix "$HOME/.local"`，装进 npm 默认的 `%APPDATA%\npm`（本来就归自己，不要管理员权限）。macOS、Linux 不变。
- 查找位置：Windows 上不再查 `/opt/homebrew/bin` 这些 Mac 目录，改查 `%APPDATA%\npm`、`~\.local`（旧命令装进去的地方，已经装过的不用重装）、`~\.local\bin`、`~\.bun\bin`。
- 启动：研究文件夹在 Rust 里存的是 `\\?\D:\...` 这种写法，npm 装的入口是 `.cmd`，要经过 cmd.exe，它不认这种当前目录，会报「不支持 UNC 路径」并退回 `C:\Windows` 运行（在用户电脑上试出来的）。现在交给子进程前去掉 `\\?\`。启动本机 AI、结束它用的 `taskkill` 都不再弹黑窗口（原来会一直开着一个，关掉它 AI 就跟着退出）。
- 手动指定位置：Windows 上只认 `.exe`、`.cmd`（不分大小写）。npm 在同一处还放了一个没有扩展名、给 Git Bash 用的同名脚本，资源管理器默认不显示扩展名，原来选了它也能存下，启动时才报错。
- 「在终端中安装」「在终端中登录」在 Windows 上能用了：开一个新的命令提示符窗口运行目录里写死的那条命令（程序用找到的绝对路径），原来只弹「请复制命令到终端运行」。路径里有 `%` 时不开窗口，请用户复制命令（cmd 在引号里也会展开 `%变量%`）。Linux 照旧请用户复制。
- 测试（`local_agent.rs`）：安装命令、查找目录、手动指定按系统分别核对；只在 Windows 上跑的三条：旧命令装在 `~\.local` 的转接器能找到；终端命令经过真的 cmd.exe 解析后，程序路径里有空格、括号、`&`、`^`、`!`、引号时参数原样到达，路径里有 `%` 时拒绝；`.cmd` 入口在 `\\?\` 写法的研究文件夹里启动时当前目录正确、没有 UNC 警告。
- 验证：在用户的 Windows 上跑了 Rust 测试，`local_agent` 全部通过（含上面三条）；另外 4 条没过的与这次无关：3 条要建符号链接，没开开发者模式时 Windows 不给权限（错误 1314），1 条要先编译 ownership helper。没有改前端，没跑前端检查；没有打包，新窗口里运行安装、登录和不弹黑窗口没有在程序界面里试过。
- 没改：Claude Code 在 Windows 上用 npm 装的 `claude.cmd` 时，转接器会不经 cmd 直接启动它，新版 Node 不允许（用户电脑上 Node 22.21 试过，报 `spawn EINVAL`），会启动失败；这次没有处理。
- 说明：这份修复 12 月 11 日改完后一直留在本机没有提交，12 月 16 日单独提交。当时按「第 161 条」写，合进 `main` 时（2026-12-16）排成第 174 条。上面「没有打包」是当时的情况：之后它被打进过两个 Windows 试用包，能编译、能启动；不弹黑窗口、新窗口里安装和登录这几项仍然没有在程序界面里专门核对过。

### 175. 内置 skill；组会 PPT 新模板、能画简图；按卡片取它连出去的整支（2026-12-16）

- 内置 skill（新文件 `app/src/core/research/Skills.ts`）：给 AI 的做事规范整理成一套，每一套照同一个格式写，顺序固定：什么时候用 → 用到的工具 → 步骤（【停】是必须停下来等用户确认的关口）→ 规矩 → 交付前自查 → 交付时跟用户说什么。现在有两套：
  - `stage-report`（阶段总结、周报）：原来「怎么写阶段总结」那份说明搬过来，加上开头的总述（先说最要紧的进展和卡在哪）、动笔前先把每件事对上材料、数字和名字照材料抄（两处说法不一样时都写出来并标「待核对」）、没做完的标「进行中」、交付前自查。
  - `meeting-slides`（组会 PPT）：怎么弄清讲哪一段哪一片、取材料、看图、先给提纲确认、交稿，版式的规矩（`SLIDE_GUIDE`，程序自己生成汇报时用的是同一段）和交付前自查。
  - 工具 `read_report_guide` 换成 `read_skill`（参数 `name`），系统说明里只列每套的名字和什么时候用（`SKILL_HINT`，代替 `REPORT_GUIDE_HINT`），程序自带的 AI、本机 AI 程序、外部 AI（MCP）三处读同一份。`ReportGuide.ts` 只留版式的规矩和各项上限。
  - 写法借鉴了 GitHub 上公开的 ppt-master、guizang-ppt-skill、weekly-report-writer、sn-research-report：只借了「分步走、关口处停下来确认、交付前逐条自查、没有依据的不写」这些做法，没有用它们的文字和代码。
- 组会 PPT 的模板重画（新文件 `SlideDraw.ts`，每一页怎么画都在这里；`ResearchReportExport.ts` 只管稿子的类型、拼 pptx 包和写报告）：
  - 封面、目录的侧栏和新加的结尾页（「谢谢」）是主色的底；封面右下角一组半透明的方块。
  - 正文页的骨架不变（左上章节标题、主色横线、1–2 句导语、一大块图示、右下页码），页边距统一 0.6 英寸，标题前加主色方块，右上角一排小格标出讲到第几章，导语第一句加粗、第二句常规。
  - 六种主色换成更沉稳的一组（深红 A51C30、藏青 1B3A6B、墨绿 21603F、青灰 15616A、靛紫 45408E、石墨灰 37465A），各配一个浅底，图示的框用浅底；整份只用一个主色。
  - 流程的每一步带编号圆点，数字页的数字按长短自己定字号，要点页的卡片照字数定高。
- 没有图也能画：图示从四种加到八种，新加分支（`tree`，一个主题分出 2–4 支，每支下面最多 3 条）、层次（`layers`，2–4 层）、闭环（`cycle`，3–5 步首尾相接，中间可以写名字）、对比表（`table`，2–4 列、2–5 行）。规矩里写明：没有合适的图时先考虑这几种，要点页不超过三分之一，连续几页不用同一种，画出来的关系必须是材料里有的。稿子的格式、字数和条数的核对、超出时的截短（`ResearchReport.ts` 的 `walkVisual`）、报告里的写法（嵌套列表、表格）都跟上；每种图示的字数上限照 PowerPoint 渲染出来的样子定的，写满也不出框。
- 取材料（`SlideTools.ts`、`StageReport.ts`）：
  - `prepare_slides` 新增 `cards`：填卡片的标题或编号，程序顺着连线把从它连出去的卡片一路取全，碰到分组连同里面的，不分方向的连线连着的也算；这张卡片只有指向它的线时反过来跟。标题只写了一部分、只有一张对得上时认它，对得上好几张时列出来。名字写在 `cards` 里先当卡片找、找不到再当分组，写在 `sections` 里反过来；都找不到时列出白板上的分组和带头的卡片。
  - 点了某一片（`cards`、`sections`、`selected`）时，这一片里的卡片全都当要讲的交给 AI：以前只有这段时间改过的算要讲的，其余标【白板】当背景，排在后面、放不下时合成一句。现在都不标【白板】、不算背景（`StageReportInput.focus`），它们之间的连线单放一条「这一片里的连线」。
  - 返回里的 `area` 写明这一片取到了几张、各叫什么，让 AI 给用户看一眼有没有少哪一支。
- 文案：`research.ai.tools.read_report_guide` 换成 `read_skill`。
- 测试：新增 `Skills.test.ts`（格式、提到的工具和参数都真有、系统说明里只列清单）；`SlideTools.test.ts` 加按卡片取整支（绕圈、分组、反向、名字对不上）；`StageReport.test.ts` 加点名的那一片不当背景；`ResearchReport.test.ts`、`ResearchReportExport.test.ts` 加四种新图示的核对、截短和画法，并照新模板改了原有的断言。

### 176. AI 对话不再跟着白板走：切标签页不打断正在跑的任务，读写的是眼下看的那块（2026-12-16）

- 用户反馈：AI 正在干活时切到别的白板或文档，前面的任务就停了；每切一次标签页，AI 面板也换成另一段对话。
- 原因：对话是按白板存、按白板建的。面板拿「当前白板」当 React key，一换白板整块面板卸掉重建，正在进行的请求被丢掉，本机 AI 程序也被关掉。
- 现在的做法（`AIWindow.tsx`）：
  - 对话归研究文件夹，整个文件夹一份列表，不随标签页换。背后还是那块不显示的空白板承载对话（`FolderChatProject.ts`，原来只在没开白板时用）。
  - 「AI 读写哪块白板」和「对话归谁」分开：每发一条消息，取那一刻用户正在看的白板（当前标签页是白板就是它；在看文档时是刚才那块）。输入框上面的小标签一直显示现在是哪一块。
  - 已经在跑的一轮不换白板：这一轮开始时是哪块就一直是哪块，包括等用户批准工具之后接着做的那几步。那块白板中途被关掉，这一轮就停下。
  - 一块白板都没开时照原来「研究文件夹的对话」来：不给白板工具，只看文件清单和正在读的文档。
- 内置 AI（`AIEngine.tsx` 的 `createChatFetch`）：多收一个取白板的函数（`AIBoardSource`），每次请求现取；白板文字版、工具、对象引用都用取到的那块，并在系统说明里写明现在是哪块、前面对话里别的白板的 n1/e1 在这块上不能用。不传这个函数时和以前一样。
- 本机 AI 程序（`LocalAgentTransport.ts`、`LocalAgentMcpHost.ts`）：
  - 白板工具的地址原来绑死一块白板，改成对着「这一轮用的那块」，调用时现取；没开白板或开的是没保存的草稿，那一次调用照实报错。
  - 每条消息都带上现在看的白板叫什么；和上一条不是同一块时，说清「用户换了一块白板，前面讲的内容和引用不是这一块的」。
- 回答上记一笔是在哪块白板上得到的（消息的 `metadata.board`）：切到别的白板再看这条回答，里面的 n1、e1 照普通文字显示，不会点了跳到另一块白板上编号相同的卡片。
- 旧对话：以前按白板存的对话，在那块白板第一次被看到时并进研究文件夹的列表（`AIChatSessionStore.adoptSessions`，空对话不搬），不会找不到。并过去以后旧版本的程序在那块白板名下看不到它们了。
- 换白板时先取回那块的对象引用再让发消息；取回之前不保存引用表，免得拿空表把原来的盖掉。
- 文案：`ai.chat.ownerBoard`、`ownerFolder` 合成 `owner`，`historyHintFolder` 并进 `historyHint`，`ai.composer.board` 改成说明「切到别的白板下一条消息就换」；`zh_TW.yml` 用 sync-locales 生成。
- 测试：新增 `AIWindowBoards.test.tsx`（切白板、切文档、关白板时面板不重建、程序不关，取到的白板对）；`AIReadingContext.test.ts` 加每条消息现取白板、一轮里不换；`LocalAgentTransport.test.ts` 加换白板时发给程序的说明；`AIChatSessionStore.key.test.ts` 加并旧对话；`LocalAgentMcpHost.test.ts` 改成按对话开地址。

### 177. 0.3.4 内测版（2026-12-17）

- 内容是 0.3.3 加上第 173～176 条：灵感库打开就能记、PDF 里截图记灵感；Windows 上能找到装好的 Codex 转接器、启动本机 AI 不再弹黑窗口；内置 skill、组会 PPT 新模板和简图；AI 对话不再跟着白板走。
- `app/src-tauri/tauri.conf.json`：`version` 从 `0.3.3` 改成 `0.3.4`。

### 178. 软件里直接看 PPT：`.pptx` 在标签页里预览（2026-12-17）

- 以前 `.pptx` 只能交给系统里的 PowerPoint / WPS 打开，做完组会 PPT 想看一眼也得跳出去。现在在软件里开成一个标签页：左边一列缩略图，中间当前页，下面讲稿（备注），底栏翻页、「重新读取」、「用系统程序打开」。只看不改。
- 从哪儿进：文件面板里点 `.pptx`（右键也能「在右侧分屏打开」）；汇报任务做完后底栏的「PPT」按钮（`ReportTask.tsx`，原来是交给系统打开）；AI 用 `export_slides` 导出后，除了汇报文档再开一个 PPT 预览（`SlideTools.ts`，给 AI 的说明和 `meeting-slides` skill 里的话一并改了）。`.docx`、`.xlsx` 等照旧交给系统。
- 读文件（新文件 `SlideDeck.ts`）：`.pptx` 是个压缩包，用已有的 zip.js 解开，自己读里面的 XML，不调外部程序、不加新依赖。读出每页的背景、方框（矩形、圆角、圆）、文字、线和箭头（含直角折线）、图片、表格、分组，以及备注。
  - 别的软件做的 PPT 靠版式和母版定位置和样式：占位框的位置、字号、加粗、对齐、上下对齐、项目符号、缩进按「本页 → 版式 → 母版」一层层找；颜色认主题色和它的深浅、透明度变化；版式、母版上的装饰和校徽垫在最下面。
  - 画不了的不悄悄丢掉：图表、SmartArt 等在原位置画一个虚线框写「预览画不出这一块」；认不出的形状按矩形画，渐变按第一种颜色画，都记进这一页的「有几处和原样不同」，在底栏显示。动画、切换效果、艺术字、阴影不画。
  - 不是 PPT 的文件报 `slidesUnreadable`，界面上给出「用系统程序打开」。
- 画出来（新文件 `SlidesView.tsx`）：每页按原尺寸用普通网页元素画，再整体缩放到窗口大小；文字能选中复制。行距按 PowerPoint 的单倍行距（字号的 1.2 倍）。软件全局把圆角改成了超椭圆，幻灯片里单独改回正圆。键盘 ← → ↑ ↓、PageUp / PageDown、空格、Home / End 翻页；翻到哪页记在标签页上。回到窗口时文件改过了就自动重新读（AI 重新导出后不用关了再开）。
- `DocumentTab.tsx`：标签页多一种 `slides`；`documentKindOf` 在原来的文件分类之上只多认 `.pptx`，没有改 `fileKindOf`，白板上的文件卡片和给 AI 的文件清单不受影响。`DocumentView.tsx` 按种类分给 `SlidesView`；`research-file-menu.tsx` 的「在右侧分屏打开」改成凡是能在标签页里开的都有。
- 文案：`document.slides.*`、`document.errors.slidesUnreadable`（`zh_CN.yml`、`en.yml`，`zh_TW.yml` 用 sync-locales 生成）。
- 测试：新增 `SlideDeck.test.ts`（本软件导出的 8 种图示共 11 页全部读出、没有一处画不了；手工拼的别处 PPT：占位框继承、主题色、分组缩放、表格和边线、折线、只有空格的项目符号、图表标成不支持、非 PPT 报错）、`SlidesView.test.tsx`（缩略图、键盘和点击翻页、备注、记住页码、文件改了重新读、读不了时的提示）；`DocumentTab.test.tsx`、`SlideTools.test.ts` 照新行为改；`research-file-menu.test.tsx`、`FileManagerWindow.test.tsx` 的替身补上 `documentKindOf`。
- 对过的：把预览画出的页面和 PowerPoint 导出的图逐页并排比（1280×720）。本软件做的一份真实汇报 10 页基本一致；另外四份别处来源的共 30 页都能读出，抽看了其中 12 页：标题、正文、表格、图片位置一致，差别在原生图表只画成虚线框、斜切的标题条画成了矩形、个别项目符号偏小。预览的整个界面（缩略图栏、讲稿、底栏）用开发服务器单独挂出来看过；没有在打好包的软件里点开看过。

### 179. Zotero 同步中断后的恢复（2026-12-12）

- Zotero 会把标题里的换行换成空格，读回时还会省略空字段。过去这会让同步停在半路，回退又把同一处差别误报成后续编辑。现在写入和回退都能识别这些格式差别，旧版中断的记录也能处理。本地笔记里的标题保持原样。
- 遇到实际改动时，回退仍会停止，能查到标题的条目会在编号旁显示标题。窗口新增「保留现状并重新预览」。确认后只结束这次未完成的记录，保留两边的内容、备份和上次保存的同步基准。随后可以核对差别，再决定同步哪些内容。这次中断的同步不能再一键回退。

### 180. 0.3.4 本机安装包（2026-12-12）

- 在 0.3.3 的基础上加入第 179 条 Zotero 同步修复。将 `app/src-tauri/tauri.conf.json` 中的版本号更新为 `0.3.4`，用于本机 Apple 芯片版 Mac 安装包。

### 181. 安装包自带 Codex、Claude Code 的转接器，新增 Antigravity（2026-12-13）

- 原来：用 Codex、Claude Code 之前，要先在终端里用 npm 各装一个「转接器」。Windows 上这条命令、找程序的办法都没适配，启动时还会弹黑窗口。
- 现在：两个转接器（`@agentclientprotocol/codex-acp` 2.5.0、`@agentclientprotocol/claude-agent-acp` 0.100.0，只有 JS，不含各平台的本体）和运行它们的 Node 26.15.0 随安装包发布，装在程序资源目录的 `agents/` 下。打包前由 `app/scripts/prepare-agents.js` 生成（`tauri.conf.json` 的 `beforeBuildCommand`）：转接器的版本钉在 `app/scripts/bundled-agents/package-lock.json`，Node 从 nodejs.org 下载并核对 SHA-256。程序优先用自带的转接器，配用户自己装的 `codex`、`claude`；本体仍不打包。
- 设置页「本机 AI 程序」去掉「在终端中安装」「复制安装命令」。Codex、Claude Code 的「指定位置」改为指本体在哪（仍认用户自己装的转接器）。
- 新增 Antigravity：直接启动用户装的 `agy`（`agy acp --process-per-session`），不需要转接器。
- Windows：启动本机 AI 不再弹黑窗口；除了 PATH，再找几个常见的安装位置；Claude Code 是用 npm 装的时，把 `claude.cmd` 换成它背后的 `claude.exe` 或 `cli.js` 再交给转接器；「在终端中登录」会打开命令行窗口。
- 第三方组件的许可：两个转接器是 Apache-2.0；Node 是 MIT，许可文件随包放在 `agents/NODE-LICENSE.txt`；Claude 转接器依赖的 `@anthropic-ai/claude-agent-sdk`（只带了 JS 部分）按 Anthropic 的条款发布，不是开源许可。这些组件是独立的程序，LabWeave 通过标准输入输出和它们通信。

### 182. 划词翻译加 360、火山、小牛三个国内的服务（2026-12-13）

- 原来：划词翻译只有 Google、Bing 和 AI。在国内，Google 要绕代理，一次 1～3 秒；Bing 每次要先下载一个 600 多 KB 的网页取令牌，第一次 5～15 秒。
- 现在：`app/src/core/research/Translate.ts` 新增三个服务。360 翻译（`fanyi.so.com`）和火山翻译（`translate.volcengine.com` 的浏览器插件接口）不用配置；小牛翻译（`api.niutrans.com` 的官方接口）要在设置里填密钥（新设置项 `translateNiutransKey`，明文保存，只发给小牛）。没改过设置的人默认用 360；选过 Google、Bing、AI 的不变。
- 这三个服务一律直连，不经过代理；设置里的「翻译走哪条网络」仍只管 Google、Bing。
- 选的服务不行时，按 360 → 火山 → Google → Bing 的顺序换。密钥没填、被拒绝（小牛的错误码 13001、13002），或者选了 Google、Bing 而代理地址填错，直接报错，不换服务。
- 360 只管中英互译：原文里有日文、俄文这类文字时不交给它。
- 360 和火山碰到数学运算符（∂、∇、∈、≈ 这一类）常会删掉或换成别的字符：译文里丢了原文的运算符，就接着试下一个服务；都不行时用留下的那份（优先火山的）。
- 查单个英文单词时，360 和火山各自带回音标和按词性分的释义。
- 发送前把 PDF 里的连字（fi、ff 合成一个字符的那几个）拆回普通字母。
- 360、火山用的不是官方公开的接口，和原有的 Google、Bing 做法相同，对方改动或限流时会自动换到下一个服务。

### 183. 安装包带上 Node 和外部 AI 用的命令行；外部 AI 能看图片、拿到链接（2026-12-13）

- 原来：终端里的 Claude Code、Codex 这类外部 AI 要靠一个命令行程序连进来，它只在从仓库启动的开发版里有，安装版的设置页写着「安装包版本还不能连接外部 AI」。
- 现在：`app/scripts/prepare-agents.js` 在打包前把这个命令行（`app/src/cli/`）打成一个 JS 入口放进 `agents/cli/`，连同它依赖的 jsdom 29.1.1 和 sharp 0.35.3（版本钉在 `app/scripts/bundled-cli/package-lock.json`，sharp 只装目标平台的图片处理库），用随包的 Node 26.15.0 运行。安装版的设置页给出可以直接复制的接入命令。
- 命令行的 `mcp` 新增 `--ownership-helper <文件>`：安装包里归属助手在程序旁边，由程序给出的接入命令指明。
- 第 181 条里「带不带 Node」定为带。打包脚本下载 Node 时断了会从断点接着下。
- 新工具 `view_images`：把白板上的图片本身交给 AI（图片卡片、图片和 PDF 文件卡片的缩略图、带图的灵感卡片、矢量图），一次最多 4 张，缩到最长边 1568 像素、压成 JPEG。白板没开在程序里时也能用。
- `get_all_nodes`、`get_object_details`：链接卡片带网址和标题；每张卡片带备注开头；能看图的标 `hasImage`；音视频卡片带标题和类型；引用块带文件名和小节名。
- 白板文字版（`dump_workspace` 和保存时写出的 `.ai.json`、`.md`）：备注里的链接把网址留在文字后面。
- `list_workspaces` 多给每块白板所在文件夹的绝对路径（`folder`），外部 AI 拼上文件卡片的路径就能自己打开 PDF、图片、Markdown。`read_pdf_text`、`search_pdf` 的 `path` 可以直接填文件卡片的相对路径。
- 修了两处原来就有的问题：白板里有手动调过宽度的文字卡片时，命令行在白板没打开的情况下读不了它（`TextNode` 构造时要用还没加载的量字部件）；安装包用的命令行打包配置打不出来（`ClosedProjectSettings.ts` 少导出 `flushSettings`）。
- 第三方组件的许可：jsdom 是 MIT；sharp 是 Apache-2.0，它带的 libvips 是 LGPL-3.0-or-later，以独立的动态库随包发布。

### 184. 外部 AI 接入的名字改成 labweave（2026-12-14）

- 原来：外部 AI（Claude Code、Codex、Claude Desktop 等）里登记的接入名是 `research-workbench`，显示名是「科研工作台」，用户在这些软件里看到的就是这两个旧名字。
- 现在：接入名改成 `labweave`，显示名改成「LabWeave」，给 AI 的说明和报错里的「科研工作台」也改成 LabWeave。设置页给出的接入命令、AI 面板里本机 AI 程序连的白板工具都用新名字；自动放行白板工具时只认 `mcp__labweave__…`、`mcp.labweave.…` 这两种写法。
- 以前的聊天记录里工具名还是 `research-workbench`，聊天界面照样认出来显示（只管显示，不放行）。
- 已经用旧名字接过的外部 AI 要重新接一次；旧的那一项可以在那个软件里删掉。

### 185. 设置里一键连接 Claude Code、Codex、Claude Desktop，并教 AI 怎么用（2026-12-14）

- 原来：设置 → AI →「外部 AI」只给出几段命令和配置，要用户自己复制到终端运行，或者手改 Claude Desktop 的配置文件；接没接上、路径过没过期都看不出来，接好以后也不知道该怎么用。
- 现在：每个软件一行，显示「已连接 / 未连接 / 需要更新 / 未安装 / 出错」，点「连接」「更新」「断开连接」即可（`app/src-tauri/src/external_ai_clients.rs`）。
  - Claude Code：运行它自己的 `claude mcp add --scope user labweave` / `claude mcp remove`；看状态直接读 `~/.claude.json`（它的 list 命令要逐个连一遍，慢）。同时在 `~/.claude/skills/labweave/` 放一个技能（`app/src-tauri/src/labweave_skill.md`），说明这些工具的用法；断开时删掉。用户自己写的同名技能不碰。
  - Codex：运行它自己的 `codex mcp add labweave` / `codex mcp remove`，看状态用 `codex mcp get labweave --json`。
  - Claude Desktop：改它的配置文件里 `mcpServers.labweave` 这一项，别的不动；改前把原文件另存为 `.labweave.bak`，先写临时文件再换上；配置文件格式有误时不改。Linux 上不显示。
  - 登记的命令由程序自己按安装包里的接入组件拼，连接前先运行一次组件确认能用。LabWeave 挪了位置或升级后，状态显示「需要更新」。
  - 找 `claude`、`codex` 的办法和「本机 AI 程序」一样，也认那里手动指定的位置。
- 外部 AI 的 MCP 服务新增三个现成指令（MCP prompts）：读白板、写阶段小结、做组会 PPT。Claude Code 里打 `/` 能看到（`/mcp__labweave__board` 等）。
- 设置页加「使用方法」：三句示例话（可复制）和这几个指令；原来的命令和配置收进「手动配置」，给其他软件或连接失败时用。

### 186. 白板固定双栏预览（2026-12-12）

- 白板和文档共用固定标题栏与侧栏。固定面板和底部状态栏给画布留出单独空间，窗口变窄时暂时收起工作区。右上角可切换专注模式，恢复时保留原来的固定偏好。
- 右栏把 AI 对话、任务、备注放在同一行。任务与备注分别保存输入草稿，点击 × 收起面板，标题栏按钮可重新打开。工作区也可从标题行收起。
- 顶栏、左侧工具栏和底栏使用同一主题背景，当前文档用细下划线标记。移除主题按钮的外层胶囊，图标和提示都表示点击后切换到的模式。

### 187. 版面不再被滚出窗口（2026-12-12）

- 原来：版面的几层容器只裁切、不显示滚动条，但 `scrollIntoView` 和 `focus` 仍能把它们滚走。回看历史阶段时节点条把当前节点滚到中间，或者侧栏还在窗口外往里滑时里面的输入框拿到光标，整页就被横向推走一截：左上角的标签和左下角的状态条缺了头，右边露出一条白边，而且拉不回来，只能重开白板。
- 现在：这几层容器（`docked-area.tsx` 里的整页、分组、侧栏卡片和侧栏正文）改用 `overflow: clip`，不能滚动；不认 `clip` 的旧内核（macOS 11、12 自带的）仍用 `hidden`，滚了立刻拨回去。节点条只滚自己那一条。任务输入框、灵感输入框在打开面板时拿光标不再带动版面滚动。
- 文件管理窗口的测试补上侧栏模块新加的两样（第 175 条加的收起按钮用到），原来 15 条跑不起来；另加一条测侧栏里的收起按钮。

### 188. 没发过消息的本机 AI 会话不再误报「没接上上次的对话」（2026-12-12）

- 原来：AI 面板一打开就在 Codex、Claude Code 里新建一个会话并把编号存下来。没发过消息的会话，这些程序自己不存记录；下次启动（或切到别的程序再切回来）照编号去载入，程序答「找不到」，面板就提示「没接上上次的对话」，其实什么也没丢。
- 现在：会话编号旁记一个「还没发过消息」的标记，第一次发消息前去掉。带标记的会话下次不去载入，直接新开，也不提示。旧版留下的空会话没有标记：面板里一条消息都没有、程序又答「找不到」时同样不提示。发过消息的会话照旧载入，真接不上时照旧提示。

### 189. 聊天放到右上角，任务和备注放在左侧（2026-12-16）

- 恢复窄图标栏。默认从左侧切换文件、任务和备注，右上角的「聊天」开关右栏。收起后保留聊天草稿，切到任务再返回仍能看到原来展开的文件夹。保留用户在设置里选过的面板位置。
- 聊天标题栏放会话名、程序选择、历史、新建和收起按钮。提问和回答都可以选中文字按 ⌘C 或 Ctrl+C，也可以点复制按钮或用右键菜单。没填好接口时也能查阅原有消息。
- 聊天中引用的当前项目白板、Markdown、PDF 和图片能直接打开。PDF 页码、笔记标题可随链接定位。其他明确引用的文件在文件树中定位，拒绝越界、隐藏路径和软链接。
- 白板缩小时，分组标题默认显示在框上方，过长时截短。无填色的缩略节点用浅底色。保留已有的分组标题偏好、节点位置和自选颜色。

### 190. 不再让旧的读取失败提示挡着空会话（2026-12-16）

- 旧版空会话即使留有读取失败记录，也不再重复提示。若有消息或记忆，且上次读取失败后临时开的会话没用过，下次连接会重新尝试原会话。已经在临时会话发过消息时继续使用它，避免切走后丢失新上下文。

### 191. 从左栏选白板，专注模式给画布留出更多空间（2026-12-16）

- 点左侧「白板」或用原快捷键，在左栏切换白板列表。列表与文件、任务共用位置，不再弹出菜单盖住文件树。选具体白板时才切走当前文档。标题栏的「＋」新建白板，「×」收起列表，点文件夹名可换目录。
- 每块白板只显示一次名称，子目录里的白板附带目录名，当前白板整行标记。超过八块时可按名称和目录筛选。重启时若上次左栏停在白板列表，就恢复这个视图。
- 右上角的四角图标加上「专注」文字。进入后暂时隐藏左右面板、左侧工具栏和底部状态栏，释放的空间交给正文。点「退出专注」恢复之前的布局。

### 192. 让白板铺满窗口，把常用工具放回画布四周（2026-12-17）

- 单块白板铺到窗口边缘，标签、窄工具栏和侧栏悬浮在画布上。文件和任务仍在左边，聊天从右上角单独打开。窗口放不下两边时优先显示刚打开的面板，拉宽后恢复。文档和分屏沿用贴边布局。
- 点左上角白板标签旁的箭头、左侧白板图标或用原快捷键，都能打开同一个小菜单。可在这里选白板、新建或换文件夹。菜单会尽量避开文件树，选中具体白板才切走当前文档。
- 左下角显示阶段历史和保存状态，悬停可看节点和连线数量。右下角可切换原来的鼠标工具和抓手、缩放或适应窗口。抓手只平移当前白板的视野。

### 193. 对比两种文档布局，白板菜单跟随入口（2026-12-17）

- 从左侧竖栏切换白板，菜单紧贴按钮右侧。点白板标签的箭头，菜单才会在标签下方打开。展开文件栏也不会把菜单推到灵感库或其他标签下面。
- 在指定的开发预览窗口，右上角可以切换「现有布局」和「文档改稿」。打开同一份笔记或论文即可对比，切换时保留编辑器和 PDF 阅读器。
- 改稿让文档沿用白板的悬浮侧栏。Markdown 正文已有一级标题时省去重复标题，任务只留复选框，白板和节点链接用不同符号标记。PDF 的翻页和缩放放在底部，聊天建议跟随当前文档。

### 194. 恢复 PDF 批注工具，保留文献库的浏览位置（2026-12-17）

- 文档改稿顶部默认显示完整的批注工具栏，可以在「更多」里收起。底部点「批注」直接看列表，复制选中文字也有单独的按钮。收起再展开批注栏，保留文字和颜色筛选。
- 开合文件栏、聊天栏或 PDF 阅读侧栏时，阅读器直接按目标宽度排版，正文和批注一起平移、缩放。固定缩放比例保持不变，系统开启「减少动态效果」时跳过动画。
- 从文献库打开 PDF 后再切回，继续显示原来的分类、搜索、排序、选中项和滚动位置。后台暂停窗口聚焦引起的检查，仍可手动刷新。关闭文献库标签时才释放列表。

### 195. 只保留文档改稿，修复 PDF 批注报错，标明阅读侧栏入口（2026-12-17）

- 白板、笔记和 PDF 沿用悬浮布局，去掉旧文档布局和对比开关。开发预览可以指定一份研究文件夹内的 PDF，优先恢复上次读到的位置。
- 在 PDF 底部工具栏直接点「缩略图」「大纲」「批注」就能打开对应面板。再点当前项或点面板右上角的 × 收起。工具栏保持原位，面板切换时保留当前文档和批注筛选条件。
- 修复开发预览里读取 PDF 印刷页码时脚本地址为空、同一个错误提示两次的问题。开发和打包都使用本地 PDF.js 脚本。辅助解析器启动失败或超时时，批注采用实际页序。文件变化和读写错误仍会提示。

### 196. 简化 PDF 阅读侧栏和批注筛选（2026-12-17）

- 底栏左侧改为「阅读侧栏」按钮，首次打开显示缩略图，收起再展开时恢复刚才的标签。底栏右侧保留批注快捷图标。侧栏顶部用短线标出选中项，右上角仍能关闭。
- 暂无批注时隐藏搜索框和颜色选项。有批注时搜索和筛选共用一行，点击筛选按钮选颜色。筛选后找不到结果时可以一键清除。
- 识别 PDF 内嵌的只读批注，修复有批注时仍提示列表为空的问题。从原文跳到批注时，如果旧筛选条件会隐藏目标，就清除筛选并显示该条批注。

### 197. 合并内测版 0.3.5（2026-12-17）

- 合并 PR #17 的 PPT 预览、悬浮工作区和 PDF 阅读侧栏。从 AI 回复里的文件名或链接打开 .pptx 时，和从文件栏打开一样在工作台里预览。切换白板后，之前回复里的文件链接仍然可用。
- PDF 底栏保留「截图记灵感」和批注入口。返回文献库时保留阅读前的位置和筛选，截图仍可关联已加载的文献。
- 外部 AI 和内置助手统一通过 read_skill 读取阶段小结和组会 PPT 指南。保留 Windows 本机程序检测修复、内置转接器、图片读取、划词翻译和 Zotero 同步修复。
- Windows 上固定内置 AI 指南的换行格式，确保不同平台写出的指南一致。文献库切回前台的测试按工作台使用的路径格式核对扫描次数。
- 把 Codex、Claude Code 等 AI 来源选择器移到聊天标题和历史按钮之间。输入框上方保留白板和阅读上下文，底部仍能切换模型和权限。

### 198. 本机 AI 的思考强度（2026-12-17）

- 在聊天输入框下方的模型菜单中显示当前思考强度。可用档位由本机程序随当前模型提供，切换模型时同步更新，固定强度的模型隐藏该选项。保留会话默认值，只有用户主动选择才请求修改。
- 在 Antigravity CLI 1.5.32 的空会话中验证了档位读取与切换，去掉名称旁的「未实测」。其他本机程序的提示、登录与权限设置保持原样。

### 199. 文献库悬浮布局与 0.3.5.1 内测（2026-12-17）

- 单窗口文献库与 PDF 阅读器共用悬浮导航和面板边距。左侧可切换分类和标签，顶部集中搜索、添加与同步，列表标题旁显示当前分类和篇数。
- 选中文献后可从底部打开 PDF、笔记或放到白板。窄窗口下作者和年份移到标题下方，打开聊天、进入专注模式时暂时收起相关面板，切回文献库保留筛选、选择和滚动位置。
- 右侧信息栏的长标题和作者可换行展开，保留「联网补全信息」，避免与底部操作栏重复和按钮超出边界。
- 0.3.5.1 单独提供内测安装包，更新清单使用 0.3.5+1。
- 修复启动时本机 AI 初始化和页面加载并发可能导致窗口无响应的问题。MCP 和命令行桥接的事件改在界面线程发送，连接线程仍接收实际发送结果。

### 200. 阶段回顾与汇报工作区（2026-12-18）

- Windows 和 Linux 顶部改为一个主菜单，白板从左侧打开。灵感库使用悬浮筛选、搜索、收藏、卡片和列表视图。设置里统一快捷键、快捷操作菜单的样式。
- 阶段回顾与右侧聊天轮流显示。按白板分组查看缩略图和勾选的重点，可选择对比起点。保存快照和生成汇报保留本阶段，点击「结束阶段」并确认后再归档记录。
- 聊天和汇报都按本机 AI 提供的能力显示模型与思考强度。汇报默认跟随聊天，也可单独选择 API 或本机 AI。生成方式可选自动、分步引导、自由设计或固定模板。
- 生成后进入 PPTX 标签页，可调整页序、文字、字号、对齐、图片布局和演讲备注，插入简单的公式文字，查看来源和预览 AI 改写。外部 PPTX 可导入为新版本，修改仅写入新文件。
- 修正 PPTX 封装、自动适应字号及换页后的页码。复杂组合、母版和原生公式等保留原始内容，仍需在 Office 中编辑。

### 201. 阶段回顾、汇报制作反馈与 PDF 手势（2026-12-18）

- 在 PPT 中央用滚轮或触控板上下翻页。缩略图、讲稿和格式面板各自滚动，拖动对象和编辑文字时不会误翻页。
- 点击回顾分组的标题或缩略图展开清单。需要跳到白板时点定位按钮或具体卡片，定位时最高放大到 100%。「未分组」只展开清单。
- 汇报模型旁显示连接状态和选中标记。「固定模板」改称「内置组会结构」，每种写稿方式附简短说明。
- 可以先保存快照并核对文字、背景、配图及排除的标题，确认后才发给 AI。汇报进度可收起，能看到当前步骤、耗时、截图重试、纯文字重试及导出结果。
- 白板分组改用离屏截图，失败后降低分辨率重试。仍失败时保留文字并标出受影响的分组。
- PDF 在 Mac 触控板捏合时同步预览页面和批注，松手后按新比例重绘。保留原生双指滚动，阅读区获得焦点后可按住空格拖动页面。

### 202. 回顾分组定位与白板缩略标题（2026-12-18）

- 点阶段回顾里的缩略图、标题或卡片空白处定位到白板。勾选框控制取材，最右侧箭头展开和收起明细。
- 点「未分组」时把清单里的卡片一起放进视野，逐张描绿边。切换定位后绿框跟着移动，退出回顾后清除。临时标记不写入白板，也不参与图片导出。
- 缩小白板时，实线分组的概览标题统一为 12 像素，长标题自动换行。标题会避开相邻分组、其他标题和未分组卡片，放不下时先收起，悬停或选中分组可以优先查看。
- 修正鼠标移入回顾卡片时整行变黑的问题。悬停底色放在内容下方，标题、缩略图和已选数量保持可见。「未分组」也使用相同的显示方式。

### 203. PDF 触控板缩放（2026-12-18）

- 在 Mac 上捏合时，PDF 页面、批注和工具栏百分比同步缩放。松手时保持最后显示的倍率，避免抬手信号把正文缩回去。
- 页面尺寸和滚动位置一起更新。捏合期间沿用整页底图，停顿或松手后再加载高清图块并记住倍率。普通双指滚动和鼠标滚轮操作不变。

### 204. LabWeave 0.3.6 内测版（2026-12-18）

- 本版包含阶段回顾、可编辑的汇报工作区、悬浮界面调整和 PDF 触控板缩放修复。安装包和应用内更新使用版本号 0.3.6。

### 205. 文字框定宽换行、认标题；分组缩小时蒙一层半透明底色；旧白板打开就是新样子（2026-12-22）

- 用户提了四点：粘贴一段长文字会变成一条很长的横框，希望按固定宽度自己换行；框里能有像 Markdown 那样的分级标题，又不用每个框都去手动排；缩放画布时分组的名字怎么放才好看，不要整个盖住里面的结构；改完以后，原来的白板文件打开也要直接是新样子。
- 文字框（`TextNode.tsx`、`RichTextLayout.ts`，新文件 `RichTextRenderer.ts`、`RichTextSvg.tsx`）：
  - 没有手动拖过宽度的框，字少时贴着文字，最多 20 个汉字宽（668），再长就换行、往下变高。手动拖过宽度的框保持原来的宽度，只重新算高度。
  - 行首写「# 」「## 」「### 」显示成大、中、小标题，「- 」「1. 」显示成列表，「**字**」显示成粗体，符号本身不显示；编辑时看到的还是原文，文件里存的也是原文。井号后面没有空格的不算标题（`#AND#` 这样的逻辑节点、`#标签` 照旧）。
  - 导出 SVG 用同一套排版。
- 分组的名字（新文件 `SectionNames.ts` 定位置和大小，`SectionNameRenderer.ts` 画）：
  - 平时名字在框上边的条里，跟着画布放大缩小，缩到 16 像素就不再变小。这时条会比标题条高、压到第一排卡片，压着的部分也是半透明的，卡片照样看得见、点得到。
  - 框的上边滑出画布时，名字条停在画布上边（让开标签条、竖栏和侧栏），一层套一层时依次往下排，最后被框的下边推走。名字条盖住从下面经过的卡片和卡片角上的标记；在上面点一下、双击、右键拖线，都算在这个分组上，不会变成切割、也不会另建一张卡片。
  - 缩到里面的字已经认不出、框也不大时，整个框蒙一层 45% 的底色，名字写在中间，里面的卡片和连线还看得出来。名字放不下就换行、缩小，再放不下就省略，鼠标移上去看全名。蒙着时点到的是分组，不是里面的卡片，框选也选不到里面的。
  - 0.3.6 里缩小时排在框外面的 12 像素概览标题（第 202 条）由上面这些取代，去掉 `SectionOverview.ts`：两套标题会叠在一起，而且挤的时候标题会收起不见。
  - 导出的图片、引用块里的图片不蒙；存盘时画缩略图不影响屏幕上的样子。
  - 右键拖线时预览连到哪个，松手就连到哪个（原来预览和松手用的是两种找法）。「点一下」和「拖过去」按屏幕像素分，缩小时手抖一两个像素不再算拖线。
- 旧白板（新文件 `CardReflow.ts`、`SavedBoxes.ts`、`OriginalCopy.ts`）：
  - 打开时照新的排法量一遍文字框。变高变窄的框会压到别人，就把原来在它下面、右边的卡片推开：先左右后上下，原来排成一排的一起动，间隔照旧；分组的框跟着里面的内容变。没有框变大变小的白板一点不动；存过一次以后再打开也不动。很早的文件里分组没存框的，由里面的内容倒推。公式画出来才知道多大，画完就排，最多等 10 秒；还没画出来的框先照原来的大小放着。
  - 只改内存里的位置，不因为重排把白板标成「未保存」，下一次要写文件时才换成新排法。没有工作区编号、或者格式版本旧的白板，打开后本来就会自动保存一次，这一次写进去的就是新排法。第一次覆盖旧文件之前（保存、另存到自己、给文件改名时连带改写），把原文件原样留一份在应用缓存目录的 `before-new-layout/` 里（同一个文件只留最早的一份，先写临时文件再改名，留不下来只提示）。
  - 命令行直接改没打开的白板时不重排，没改到的框、改了以后变高、变宽的框都照文件里原来的大小存回去，下次在界面里打开时再排、再给变大的让开。文件格式版本没变。
  - 双击打开一个框看看又退出，不会推走旁边的分组；这时要是正好自动保存了，退出后会再存一次，免得文件里留着编辑时的大小。
  - 逻辑节点一次输出好几个结果时，长的折行变高，被压到的结果框往下让开；没变高的不动别人。
  - 顺带修的：没有工作区编号的旧白板，用「打开」会没有任何提示地打不开（打开时补了编号，状态变成未保存，被当成了用户取消）。现在看文件有没有读进来（`Project.fileLoaded`）。
- 去掉的设置项（都有了合理的固定做法）：粘贴长文字的字数界线、粘贴后的宽度方式、手动宽度的默认字数，以及分组大标题的五项（画法、两个界线、透明度、缩小时隐藏里面的内容）。
- 外部 AI 和命令行：建卡片、改卡片的说明写明宽度和能用的标记；命令行没有字体，估字宽时汉字按一个字宽、其余按半个（原来都按半个，汉字多的框会估矮一半）。
- 把文字框变成分组、自动给分组起名时，名字里不带井号、星号这些符号，「1. 」这样的编号留着；导出 Markdown 时框里自己写的标题排在这一级下面，不会变成「# # 标题」。
- 文案：`zh_CN.yml`、`en.yml`；`zh_TW.yml` 用 sync-locales 生成。没有改 Rust。
- 测试：新加 `CardReflow.test.ts`（含随机摆放 150 轮：不会新压住别人、再排一次不动）、`SectionNames.test.ts`；`TextNode.test.tsx`、`RichTextLayout.test.ts`、`SectionRenderer.test.ts`、`SidePanels.test.ts`、`ProjectSidecar.test.ts`（打开后仍是已保存、只留一份原文件、留不下来照样能保存、另存到自己也留、没有编号的旧白板能打开）、`ResearchRename.test.ts`、`InlineMathService.test.ts`、`stageMouseInteractionCore.test.ts`、`ControllerCutting.test.ts`、`ControllerEntityCreate.test.ts`、`ControllerNodeConnection.test.ts`、`ProjectGraphCli.test.ts` 跟着加；新加 `rectangleSelectEngine.test.ts`、`AutoComputeUtils.test.ts`。

### 206. 画布照设计图补齐：卡片有底色，改字时标题当场变大，选中后有工具条（2026-12-22）

- 用户试用第 205 条的版本后指出：每个框还是没有底色，和给他看过的设计图有差别；框里不同级别的标题也没看到。原因：没设颜色的框一直画成透明，设计图里的白底没有写进软件；标题只认行首的「# 」，原有白板里没有这个符号，编辑时又只显示原文，也没有地方能选级别。
- 外观（新文件 `CardLook.ts`；颜色都从主题的画布底色和文字色调出来，每个主题都跟着变）：
  - 没设颜色的卡片是白底（深色主题里比画布亮一点）、一圈淡边、一点阴影；设了颜色的，边和字用同色系更深的颜色。文字框、链接、引用块、灵感卡片、文件卡片、图片和视频的占位框都用这一套。圆角、边线跟着画布缩放，边线缩得再小也有 1 像素；选中和悬停的描边在屏幕上粗细固定。
  - 框里的留白从四边各 14 改成左右 28、上下 20，文字框最宽从 668 变成 696。旧白板打开时框都大一圈，照第 205 条的办法给变大的让开。
  - 分组整个铺一层淡淡的半透明底色，去掉粗黑边和单独的标题条，套在里面的分组比外层深一点；折叠起来的分组画成两圈边的卡片。名字的颜色按底色叠出来的实际深浅定。
  - 没设颜色的连线是中性灰，不和卡片里的字抢，缩得再小也有 1 像素。连线上的字垫一个带淡边的圆条（新文件 `EdgeLabel.tsx`），直线、曲线、折线、弧线、一对多、圈住的都一样；改字的输入框正好盖在圆条上。
  - 导出 SVG 用同一套颜色和圆条。浅色主题的画布底色从 `#fafaf9` 调成 `#f7f7f5`，白卡片才看得出来。
  - 选中卡片时右边的小三角（新建子卡片往哪边长）不再显示默认的向右，改过方向的照旧提示。
- 改字（新文件 `TextNodeEditor.ts`，文字框不再用 textarea，换成透明的 CodeMirror，看 Markdown 时本来就用它）：
  - 行首打「# 」当场变大变粗，「**字**」当场变粗，符号用浅色留在原处。哪里是标题、折在哪里和画布用同一套规则，进出编辑时字不跳。
  - 双击哪里，光标就在哪里（原来是全选）。在列表里回车接着写下一条，空着的一条再按一下回到正文。光标打到画面外时画布跟着挪。
  - 默认回车换行，Esc、点别处或 Ctrl+回车写完（原来回车写完、Shift+回车换行）：框里要写好几行，回车结束总是误按。改过这几项设置的照自己的来。连线上的字一般只有一行，仍是回车写完。
  - 编辑时框上方的「编辑模式」和下方几行快捷键，换成框下面一行小字。
- 工具条（新文件 `TextNodeToolbar.tsx`）：选中一个或几个文字框、或者正在改字时，框上面有一条：大标题 / 中标题 / 小标题 / 正文、列表、白蓝绿三种颜色、按标题拆开、问 AI、更多。不用记符号，点了和自己打的符号是一回事。没在改字时，级别改每个框的第一行，列表改框里的正文；正在改字时只改光标所在的几行。
- 按标题拆开（新文件 `TextNodeSplit.ts`）：一个框里写着好几节时，总标题留在原来的框（连着它的线不动），每节各成一个框，在右边从上到下排好、用线连过去；没有总标题时第一节留在原来的框，其余排在下面、不连线。撤销一次就还原。
- 点工具条改级别、改列表、拆开以后框会变大：新压到的卡片照第 205 条的办法往右、往下让开（`CardReflow.ts` 的 `changeCards`），分组跟着变大，外面一层再让。拆开时，之前打字就已经盖住的也一起让开。自己打字让框变大时不挪别的卡片，和以前一样。
- 列表的字往里缩 1.4 个字，圆点紧靠着字，不贴框边。
- 顺带修的：打 `#`、`[[` 时弹出的补全小窗用鼠标点选项没反应（一按下编辑就结束了）；改连线文字的输入框下面多空一行。
- 去掉的设置项：分组的背景填充方式（只剩整个铺淡色这一种）、编辑状态的边框透明度（编辑时就是选中的蓝边）。
- 其他几种卡片也照设计图重画（新文件 `CardMarks.ts`、`NotePreview.ts`，`FileCardRenderer.tsx`、`InspirationCardRenderer.ts` 重写）：
  - 文献：上面是首页，像一张纸放在浅灰底上，放不下的从底下裁掉；下面是标题，再一行写「PDF 48 页」，「外部文件」「文件不见了」靠右。
  - 图片的说明和图在同一张卡片里，中间一条细线；直接粘贴的图片也有白底和淡边。说明四周的留白变宽，卡片会高一点：旧白板打开时重排，给变高的让开。
  - PDF 摘录：原文涂着那条高亮的颜色，出处在最底下一行。
  - 笔记、灵感、疑问、待办：最上面是图标和种类，各用一种颜色；笔记里的标题、列表、加粗照着排，和文字框里一样。灵感卡片的出处和标签写在同一行，放不下的标签写成「+N」。
  - 缩小到字认不出，或者上面蒙着分组名字时，这几种卡片和链接也像文字框一样，每行字画一条淡横条（原来是一片空白）。
- 箭头从实心三角改成开口的两笔；导出 SVG 一样。连线停在带说明的图片卡片上时，自动选的位置按整张卡片算；用户自己拖到图里某一处的不挪。连线上的字默认从 32 调成 24，单独设过大小的不变。
- 外部 AI 的工具说明里，文字框的宽度写成 696。
- 文案：`zh_CN.yml`、`en.yml`；`zh_TW.yml` 用 sync-locales 生成。没有改 Rust。
- 测试：新加 `CardLook.test.ts`、`EdgeLabel.test.tsx`、`TextNodeEditor.test.ts`（含输入法选字时按回车）、`TextNodeToolbar.test.tsx`、`TextNodeSplit.test.ts`、`NotePreview.test.ts`、`EdgeRenderer.test.ts`；`FileCardRenderer.test.ts`、`InspirationCardRenderer.test.ts` 重写；`RichTextLayout.test.ts`、`CardReflow.test.ts`、`TextNode.test.tsx`、`InlineMathService.test.ts`、`SectionRenderer.test.ts`、`FileCardNode.test.ts`、`Edge.test.ts`、`ImageEdgeEndpoints.test.ts`、`SymmetryCurveEdgeRenderer.test.ts`、`ProjectGraphCli.test.ts` 跟着改。

### 207. LabWeave 0.3.7 内测版（2026-12-26）

- 灵感库支持逐图出处、图片文字检索、按来源或标签查看合集和基于所选内容问答。把灵感拖到白板后，原记录仍留在灵感库。备份时请保留整个 `.workbench` 目录。
- Windows 安装包新增 [桌面闪记助手](app/flash/使用说明.md)。按 Ctrl+Shift+A 框选，松手自动保存，可补充想法或撤销。支持本机 OCR，并在能识别时记录网页、哔哩哔哩视频或本地 PDF 的出处。其他系统保留应用内的 PDF 截图入口。
- 白板更新明暗主题、卡片和连线样式，统一嵌套分组标题字重。圆角随视图缩放。图片可以在框内添加独立标题，仅标题一侧增加高度，原图和图下说明保持原位。

### 208. 工作区、文献导入与汇报制作会话（2026-12-19）

- 文件栏用一个菜单管理工作区、项目和新建文件。切换到没有打开文件的项目时保留悬浮界面。文献库的分类和标签改成并排的圆角选项。
- Zotero 同步预览单独列出不支持的字段，原有的值保留在本地，其他字段和文献可以继续同步。arXiv 元数据服务临时不可用时尝试官方摘要页，核对编号，分别提示超时、限流和服务故障。
- 阶段回顾支持快速生成和 [PPT Master v7.3.0](https://github.com/hugohe3/ppt-master/releases/tag/v7.3.0)。首次选用后者时下载官方技能包，核对 SHA-256 并在应用自己的 Python 环境准备导出依赖。可选参考 PPTX 副本和可编辑的汇报习惯。
- 右侧显示制作对话。PPT Master 在同一会话里先确认进展，再确认大纲，制作中可补充要求。应用核对最终质量报告、导出记录和 PPTX 后另存新版。快速生成保留原来的模型与排版选项，支持流式查看草稿。

### 209. 汇报确认、定稿清理和白板显示（2026-12-20）

- 研究进展和逐页大纲用居中的宽面板确认，默认排版显示 Markdown。预览、编辑和制作对话可以切换，收起后保留改稿。生成时的 AI 回复也能显示标题、表格和公式。
- PPT Master 交付后，可从任务面板或原稿对应的版本确认定稿并清理。核对 PPTX、报告、来源记录和任务目录后，只删除该次制作的过程文件。旧任务还需核对官方导出记录。原始资料、汇报版本和共用工具保留。
- 修复白板缩小到 10% 时选框突然变大的问题。分组拖动手柄和点击范围一起缩小，过密时隐藏手柄。
- 明暗模式切换去掉整屏截图和波纹，保留日月图标的轻量动效。减少重复换色，关闭白板时移除主题监听。

### 210. 科研汇报选材、原稿续改和逐页讲稿（2026-12-20）

- 从阶段回顾生成汇报时，白板图片按内容和转向去重，优先标记、连线和本期变更。默认首轮最多四张，背景图和整组截图不自动发送。可标必用、重点、按需或排除。AI 筛图须主动点击，仅发送一张候选缩略图拼图和对应标题、分组。快速模式只取必用和重点图。
- 完整模式可在本机选择 Codex、Claude Code 对话和 CSV、TSV、JSON、TXT、日志。预览并确认摘录后写入本次任务目录，限制路径、文件类型、字数及敏感字段。研究进展和逐页大纲按问题、发现、基线、证据和待核实项组织。确认时可以选择下一轮取用的原图。
- 可从多个历史 PPTX 提取颜色、字号和布局统计，按项目保存。选原稿后在副本上执行 PPT Master 7.3.0 的 Edit Native PPTX 流程，核对原稿、页序、交付与读回报告。无原稿时可选择组会、满版、自由或推荐版式。加入实验图绘制脚本、原图核对和按页来源，修复工具缓存不完整时反复解压的问题。定稿后可记住该项目的相对位置，下次仍需点选。
- 逐页讲稿以当前幻灯片、备注、批注和手动勾选的图片为依据，可分批生成、停止后继续，另存为新的 Markdown。限制解码尺寸，避免重复发送。中英及繁体文案同步更新。
- 兼容 arXiv 的 HTML 地址，避免截短编号、把 DOI 中的数字当作 arXiv 编号。Zotero 同步阅读状态时保留自定义标签。Unix 版在宿主意外退出时回收本次启动的独立 AI 进程组。为命令行回环测试增加超时诊断。

### 211. AI 侧栏的公式、示意图和表格（2026-12-20）

- 新回复和历史对话都能排版行内公式和独立公式。代码示例保留原样，复制整条回复和存为笔记仍使用原文。
- 窄侧栏保留正文字号，表头可换行。纯文本示意图使用等宽字体并隐藏行号，超宽内容可单独横向滚动。“回到底部”移到正文下方，避免挡字。
- 切换白板时更新回答里的对象链接，避免旧白板的卡片编号在另一块白板上仍可点击。

### 212. 合并新版白板、科研汇报和 AI 侧栏（2026-12-26）

- 保留新版白板的卡片、分组标题和桌面闪记，接入科研汇报和 AI 侧栏的公式、表格与链接。原本地记录 205 至 208 在本次合并后顺延为 208 至 211。
- 选框沿卡片圆角外缘绘制，缩到 20% 以下逐渐变细。卡片和分组共用手柄尺寸，点击范围跟着缩小，分组角点挤在一起时仍能直接拖动分组。
- 白板图片的独立标题进入阶段回顾和 PPT 选材，保留原图注和 PDF 摘录。只调整标题位置不会被当成科研进展。
- 补齐繁体中文的 macOS 和 Linux 桌面闪记提示，核对三种语言的闪记、材料隐私和大纲确认提示。

### 213. LabWeave 0.3.8 内测版（2026-12-27）

- 在 0.3.7 的 Windows 桌面闪记基础上，macOS 和 Linux 也能框选截图、在本机识别文字并保存到灵感库。首次使用时请按系统提示授权。
- 从阶段回顾选择白板图片，按需补充科研对话摘录、实验数据和上一份组会 PPT。完整模式通过 PPT Master 先确认进展和逐页大纲，再制作汇报。保留快速模式，支持按当前版本另存逐页讲稿。
- AI 侧栏支持公式、表格和示意图，修复切换白板后的对象链接。改进低倍率选框、arXiv 导入和 Zotero 标签同步。
