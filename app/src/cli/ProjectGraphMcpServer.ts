// 让外部 AI（Claude Code、Codex、Cursor 等）通过 MCP 操作 LabWeave 的白板。
// 工具就是命令行的那套内置工具，每个多一个 workspace 参数；调用时和命令行一样分流：
// 工作区开在程序里就交给程序执行（改动马上出现、能撤销），没开就直接改文件。

import { readFileSync } from "node:fs";
import { dirname } from "node:path";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import {
  CallToolRequestSchema,
  GetPromptRequestSchema,
  ListPromptsRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
  type CallToolResult,
  type GetPromptResult,
  type Prompt,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { SKILL_HINT } from "../core/research/Skills";
import { getBuiltInToolDefinition } from "../core/service/dataManageService/aiEngine/BuiltInToolRegistry";
import {
  allowedWhiteboardToolEntries,
  describeInvalidToolInput,
  isToolAllowedForExternalAi,
  mcpErrorResult as errorResult,
  mcpInvocationResult,
  mcpTextResult as textResult,
  readExternalAiPermissions,
  toMcpTool,
} from "../core/service/dataManageService/aiEngine/WhiteboardMcp";
import {
  listWorkspaceFiles,
  probeWorkspaceOpen,
  readAppSettings,
  researchFolderOf,
  resolveWorkspace,
  sidecarMarkdownPath,
} from "./ExternalAiWorkspace";
import type { PathRoutedInvocationOptions, ProjectGraphCliRuntime } from "./ProjectGraphCliRuntime";

export const MCP_SERVER_NAME = "labweave";

const INSTRUCTIONS = `这是 LabWeave（研究白板程序）的接口。研究文件夹里的每个 .prg 文件是一个工作区，也就是一块白板。

- 先调用 list_workspaces，看有哪些工作区、哪些正开在程序里。
- 其他工具都要传 workspace：工作区名字（可以不带 .prg），或相对研究文件夹的路径。
- 看整块白板的内容用 dump_workspace；要改某张卡片，先用 get_all_nodes 或 search_text_nodes_by_regex 拿到它的引用（n1、e1 这种），引用只在同一个工作区里有效。
- 白板上的图片用 view_images 看：传卡片的引用（get_all_nodes 里 hasImage 为 true 的：图片卡片、图片和 PDF 的文件卡片、带图的灵感卡片、矢量图），一次最多 4 张，返回的是图片本身。工作区没开在程序里也能用。
- 文件卡片（PDF、图片、Markdown）的 path 相对工作区所在的文件夹；list_workspaces 给了每个工作区的 folder（绝对路径），两者拼起来就是文件的绝对路径。你有自己的读文件能力时，直接打开这个路径看全文、看 PDF 里的图和公式；工作区没开在程序里时只有这一条路。只给了文件名、没有文件夹的，是研究文件夹以外的文件，位置要问用户。
- 链接卡片（UrlNode）的网址在 url 里；文字卡片的原文和备注（notes）里的链接都带着网址。要看网页内容，用你自己的联网能力去取。
- 用户在阅读论文、需要核对原文时用 read_pdf_text（path 填绝对路径或文件卡片的 path，pages 如 3-5，最多 10 页）；找术语或引文先用 search_pdf（最多 50 条），再按命中页读取。文本有上限，注意 truncated 和 stoppedAt。只读当前打开的 PDF 或已登记项目中的 PDF（包括其中的文献库），需要 workspace 指向桌面端开着的白板；不支持 OCR。
- 工作区开在程序里时，改动马上出现在白板上，用户可以撤销；没开时直接改文件。
- 名字里带 selected、viewport 的工具，以及不带坐标的 create_text_node、create_file_card，要用到程序里的选中或视野，只能用于开着的工作区。要在没开的工作区里加卡片，用 create_text_node_at。
- 坐标是白板的世界坐标：x 向右、y 向下。get_all_nodes 会给出每张卡片的位置和尺寸，摆新卡片时避开已有的。
- 文字框默认每行最多约 20 个汉字，超出后会自动换行并增高。排版时以工具返回的实际尺寸为准。内容多时用「# 」「## 」「### 」写分级标题，用「- 」「1. 」写列表，用「**」加粗，会直接显示成标题、列表和粗体。
- 要调整位置用 move_nodes，不要删掉重建：删掉重建会换引用，连线也要重连。
- 资源里每个工作区的「文字版」是上次保存时写出的，最新内容以 dump_workspace 为准。
- ${SKILL_HINT}
- 做汇报的几个工具（read_skill、read_activity_log、list_snapshots、compare_snapshots、read_annotations）读的是整个项目的记录，workspace 填项目里任意一块白板就行。
- PPT 文件只用 prepare_slides、view_slide_images、export_slides 做：程序照固定的组会模板生成，你只写稿子，不要自己写脚本或者用别的工具拼 PPT 文件。workspace 填要汇报的那块白板，它要开在程序里。用户点了白板上的某一部分，填 cards（一张卡片和它连出去的整支）、sections（分组）或 selected（选中的）。`;

const WORKSPACE_PROPERTY = {
  type: "string",
  description:
    "工作区：研究文件夹里 .prg 文件的名字（可以不带 .prg），或相对研究文件夹的路径。用 list_workspaces 查看有哪些。",
};

const LIST_WORKSPACES_TOOL: Tool = {
  name: "list_workspaces",
  description:
    "列出研究文件夹里的所有工作区（.prg 文件）：相对路径、所在文件夹的绝对路径（folder，文件卡片的 path 就是相对它的）、最后修改时间、是否正开在程序里。其他工具的 workspace 参数填这里的 workspace 字段。",
  inputSchema: { type: "object", properties: {} },
  annotations: { readOnlyHint: true, openWorldHint: false },
};

/**
 * 现成的指令：Claude Code 里打 / 能看到（/mcp__labweave__board 这样），
 * 用户不用记该怎么说。每个都只是一段话，交给 AI 照着用工具
 */
const PROMPTS: (Prompt & { text: (board: string) => string })[] = [
  {
    name: "board",
    title: "读白板",
    description: "读一块白板：卡片、图片、文件和链接，用几句话讲清它在讲什么",
    text: (board) =>
      `请用 labweave 的工具读${board}：先 list_workspaces 找到它，再 dump_workspace 看全部卡片；图片用 view_images 看；PDF 等文件卡片按 folder 加 path 找到文件，需要时打开看。看完用几句话告诉我这块白板在讲什么、有哪些材料、哪些地方还空着。`,
  },
  {
    name: "summary",
    title: "写阶段小结",
    description: "根据白板和这段时间的记录写一份阶段小结",
    text: (board) =>
      `请为${board}写一份阶段小结：先调用 read_skill 读取 stage-report（name 填 stage-report），照它说的取材料（活动记录、快照对比、批注、白板内容）、分节、带出处链接，写好后先给我看。`,
  },
  {
    name: "slides",
    title: "做组会 PPT",
    description: "照组会模板把白板做成 PPT（白板要开在 LabWeave 里）",
    text: (board) =>
      `请为${board}做一份组会 PPT：先调用 read_skill 读取 meeting-slides（name 填 meeting-slides），再用 prepare_slides 取材料，view_slide_images 看图，写好稿子后用 export_slides 生成，不要自己拼 PPT 文件。这块白板要开在 LabWeave 里，没开的话先告诉我。`,
  },
];

const PROMPT_ARGUMENTS: Prompt["arguments"] = [
  { name: "workspace", description: "白板的名字；不填就用正开在 LabWeave 里的那块", required: false },
];

function boardPhrase(workspace: unknown): string {
  const name = typeof workspace === "string" ? workspace.trim() : "";
  return name ? `白板「${name}」` : "我正开在 LabWeave 里的那块白板（开着的不止一块或者一块都没开时，先问我是哪块）";
}

type Invoke = (options: PathRoutedInvocationOptions) => ReturnType<ProjectGraphCliRuntime["runPathRoutedInvocation"]>;

export type ExternalAiMcpDependencies = {
  version: string;
  /** 每次请求都重新读，用户在设置里改了开关马上生效 */
  readSettings: () => Record<string, unknown>;
  invoke: Invoke;
  isWorkspaceOpen: (absPath: string) => Promise<boolean | null>;
};

const RESOURCE_PREFIX = "workbench:///";

function workspaceResourceUri(relPath: string): string {
  return RESOURCE_PREFIX + relPath.split("/").map(encodeURIComponent).join("/");
}

function noFolderResult(): CallToolResult {
  return errorResult("NO_RESEARCH_FOLDER", "LabWeave 还没有选研究文件夹，请用户先在程序里选一个。");
}

async function listWorkspaces(deps: ExternalAiMcpDependencies, root: string) {
  const { workspaces, truncated } = listWorkspaceFiles(root);
  const open = await Promise.all(workspaces.map((workspace) => deps.isWorkspaceOpen(workspace.absPath)));
  return {
    researchFolder: root,
    workspaces: workspaces.map((workspace, index) => ({
      workspace: workspace.relPath,
      // 文件卡片的 path 相对这里：要自己打开文件时把两者拼起来
      folder: dirname(workspace.absPath),
      modified: workspace.mtimeMs ? new Date(workspace.mtimeMs).toISOString() : null,
      open: open[index],
    })),
    ...(truncated ? { truncated: true } : {}),
  };
}

export function createExternalAiMcpServer(deps: ExternalAiMcpDependencies): Server {
  const server = new Server(
    { name: MCP_SERVER_NAME, title: "LabWeave", version: deps.version },
    { capabilities: { tools: {}, resources: {}, prompts: {} }, instructions: INSTRUCTIONS },
  );

  server.setRequestHandler(ListPromptsRequestSchema, async () => ({
    prompts: PROMPTS.map(({ name, title, description }) => ({ name, title, description, arguments: PROMPT_ARGUMENTS })),
  }));

  server.setRequestHandler(GetPromptRequestSchema, async (request): Promise<GetPromptResult> => {
    const prompt = PROMPTS.find(({ name }) => name === request.params.name);
    if (!prompt) throw new Error(`没有这个指令：${request.params.name}`);
    return {
      description: prompt.description,
      messages: [
        {
          role: "user",
          content: { type: "text", text: prompt.text(boardPhrase(request.params.arguments?.workspace)) },
        },
      ],
    };
  });

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      LIST_WORKSPACES_TOOL,
      ...allowedWhiteboardToolEntries(readExternalAiPermissions(deps.readSettings())).map((entry) =>
        toMcpTool(entry, { workspace: WORKSPACE_PROPERTY }),
      ),
    ],
  }));

  server.setRequestHandler(CallToolRequestSchema, async (request, extra): Promise<CallToolResult> => {
    const { name, arguments: args = {} } = request.params;
    const settings = deps.readSettings();
    const root = researchFolderOf(settings);
    if (name === LIST_WORKSPACES_TOOL.name) {
      return root ? textResult(await listWorkspaces(deps, root)) : noFolderResult();
    }

    const definition = getBuiltInToolDefinition(name);
    if (!definition) return errorResult("UNKNOWN_TOOL", `没有这个工具：${name}`);
    if (!isToolAllowedForExternalAi(definition, readExternalAiPermissions(settings))) {
      return errorResult(
        "TOOL_DISABLED",
        `用户在 LabWeave 的设置里关掉了这一类工具（设置 → AI → 外部 AI），${name} 现在不能用。`,
      );
    }
    if (!root) return noFolderResult();
    const { workspace, ...input } = args;
    const resolved = resolveWorkspace(root, workspace);
    if (!resolved.ok) return errorResult("WORKSPACE_NOT_FOUND", resolved.message);
    const invalid = describeInvalidToolInput(definition, input);
    if (invalid) return errorResult("TOOL_INPUT_INVALID", invalid);

    const result = await deps.invoke({
      toolName: name,
      input,
      projectPath: resolved.absPath,
      allowUpgrade: false,
      abortSignal: extra.signal,
      output: "capture",
    });
    if ("forwarded" in result) return errorResult("TOOL_EXECUTION_FAILED", "工具结果没有返回");
    return mcpInvocationResult(result);
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    const root = researchFolderOf(deps.readSettings());
    if (!root) return { resources: [] };
    return {
      resources: listWorkspaceFiles(root).workspaces.map(({ relPath }) => ({
        uri: workspaceResourceUri(relPath),
        name: relPath,
        title: `${relPath.replace(/\.prg$/i, "")}（文字版）`,
        description: "上次保存时写出的文字版：卡片、分组、连线和文件卡片里抽出的文字。最新内容以 dump_workspace 为准。",
        mimeType: "text/markdown",
      })),
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    const root = researchFolderOf(deps.readSettings());
    if (!root) throw new Error("LabWeave 还没有选研究文件夹");
    if (!uri.startsWith(RESOURCE_PREFIX)) throw new Error(`不认识的资源：${uri}`);
    const relPath = uri.slice(RESOURCE_PREFIX.length).split("/").map(decodeURIComponent).join("/");
    const resolved = resolveWorkspace(root, relPath);
    if (!resolved.ok) throw new Error(resolved.message);
    let text: string;
    try {
      text = readFileSync(sidecarMarkdownPath(resolved.absPath), "utf8");
    } catch {
      throw new Error(
        "这个工作区还没有文字版：在程序里保存一次就会写出（设置 → 保存里要开着「保存时写出 AI 文字版」）",
      );
    }
    return { contents: [{ uri, mimeType: "text/markdown", text }] };
  });

  return server;
}

/** 命令行 `mcp` 子命令：在标准输入输出上跑 MCP，直到对方断开或收到退出信号 */
export async function runExternalAiMcpServer(options: {
  version: string;
  loadRuntime: () => Promise<ProjectGraphCliRuntime>;
  abortSignal?: AbortSignal;
  transport?: Transport;
}): Promise<void> {
  // stdout 归 MCP 协议用，任何日志都改到 stderr，免得打乱通信
  const { log, info, debug } = console;
  const toStderr = (...values: unknown[]) => console.error(...values);
  console.log = toStderr;
  console.info = toStderr;
  console.debug = toStderr;

  let runtime: Promise<ProjectGraphCliRuntime> | undefined;
  const server = createExternalAiMcpServer({
    version: options.version,
    readSettings: readAppSettings,
    invoke: async (invocation) => {
      runtime ??= options.loadRuntime();
      return (await runtime).runPathRoutedInvocation(invocation);
    },
    isWorkspaceOpen: probeWorkspaceOpen,
  });
  const closed = new Promise<void>((resolve) => {
    server.onclose = resolve;
  });
  const stop = () => void server.close();
  options.abortSignal?.addEventListener("abort", stop, { once: true });
  // 对方关掉管道时 SDK 的 stdio 传输不会自己结束，这里接上
  if (!options.transport) process.stdin.once("end", stop);
  try {
    await server.connect(options.transport ?? new StdioServerTransport());
    if (options.abortSignal?.aborted) stop();
    await closed;
  } finally {
    options.abortSignal?.removeEventListener("abort", stop);
    if (!options.transport) process.stdin.off("end", stop);
    Object.assign(console, { log, info, debug });
  }
}
