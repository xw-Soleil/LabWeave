// AI 面板里的本机 AI 程序（Claude Code、Codex 等）用的白板工具。Rust 端在本机开一个 MCP 地址
// （local_agent_mcp.rs），收到的消息转到这里，在这段对话所在的白板上执行。
// 安装包和开发版走同一条路，不需要 Node 命令行；改动和命令行转过来的一样能撤销。

import { invokeOpenProject } from "@/core/OpenProjectRuntimeHost";
import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { McpServer } from "@agentclientprotocol/sdk";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { SKILL_HINT } from "@/core/research/Skills";
import { getBuiltInToolCliEntry } from "./BuiltInToolCliAdapter";
import { getBuiltInToolDefinition } from "./BuiltInToolRegistry";
import { RESEARCH_WORKBENCH_MCP_NAME as LOCAL_AGENT_MCP_NAME } from "./LocalAgent";
import {
  allowedWhiteboardToolEntries,
  describeInvalidToolInput,
  isToolAllowedForExternalAi,
  mcpErrorResult,
  mcpInvocationResult,
  readExternalAiPermissions,
  toMcpTool,
} from "./WhiteboardMcp";

const INSTRUCTIONS = `这是 LabWeave（研究白板）里当前这块白板的工具，改动马上出现在白板上，用户可以撤销。

- 看整块白板用 dump_workspace；要改某张卡片，先用 get_all_nodes 或 search_text_nodes_by_regex 拿到它的引用（n1、e1 这种）。
- 坐标是白板的世界坐标：x 向右、y 向下。摆新卡片时先看 get_all_nodes 给的位置和尺寸，避开已有的。
- 调整位置用 move_nodes，不要删掉重建：删掉重建会换引用，连线也要重连。
- 白板上的图片用 view_images 看：传卡片的引用（get_all_nodes 里 hasImage 为 true 的），一次最多 4 张，返回的是图片本身。
- 链接卡片的网址在 url 里；文字卡片的原文和备注（notes）里的链接都带着网址。
- 核对论文原文用 read_pdf_text（path 填文件卡片的 path 就行，pages 如 3-5，最多 10 页），找术语或引文先用 search_pdf 再按命中页读取。
- ${SKILL_HINT}
- PPT 文件只用 prepare_slides、view_slide_images、export_slides 做：程序照固定的组会模板生成，你只写稿子，不要自己写脚本或者用别的工具拼 PPT 文件。用户点了白板上的某一部分，填 cards（一张卡片和它连出去的整支）、sections（分组）或 selected（选中的）。`;

/** 我们认得的 MCP 协议版本；对方要的版本在里面就照它答，否则答最新的 */
const PROTOCOL_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];

type JsonRpcId = string | number;
type JsonRpcMessage = { id?: JsonRpcId | null; method?: string; params?: Record<string, unknown> };
type IncomingMessage = { requestId: string | null; binding: string; message: JsonRpcMessage };
type Endpoint = { urlPrefix: string; token: string };

// 一个地址对着「这段对话现在用的那块白板」，不是固定的一块：对话不跟着白板走
const bindings = new Map<string, () => Project | undefined>();
const running = new Map<string, AbortController>();
let listening: Promise<void> | undefined;
let endpoint: Promise<Endpoint> | undefined;

function permissions() {
  return readExternalAiPermissions({
    mcpAllowEdits: Settings.mcpAllowEdits,
    mcpAllowDelete: Settings.mcpAllowDelete,
    mcpAllowNetwork: Settings.mcpAllowNetwork,
  });
}

export async function callWhiteboardTool(
  project: Project | undefined,
  params: Record<string, unknown> | undefined,
  abortSignal: AbortSignal,
): Promise<CallToolResult> {
  const name = typeof params?.name === "string" ? params.name : "";
  const input = (params?.arguments ?? {}) as Record<string, unknown>;
  const definition = getBuiltInToolCliEntry(name) ? getBuiltInToolDefinition(name) : undefined;
  if (!definition) return mcpErrorResult("UNKNOWN_TOOL", `没有这个工具：${name}`);
  if (!isToolAllowedForExternalAi(definition, permissions()))
    return mcpErrorResult(
      "TOOL_DISABLED",
      `用户在 LabWeave 的设置里关掉了这一类工具（设置 → AI → 外部 AI），${name} 现在不能用。`,
    );
  if (!project) return mcpErrorResult("WHITEBOARD_CLOSED", "现在没有打开的白板，白板工具用不了");
  const invalid = describeInvalidToolInput(definition, input);
  if (invalid) return mcpErrorResult("TOOL_INPUT_INVALID", invalid);
  const path = project.canonicalProjectPath;
  if (!path) return mcpErrorResult("TEMPORARY_WORKSPACE_FORBIDDEN", "白板还没保存");
  return mcpInvocationResult(await invokeOpenProject(path, name, input, abortSignal));
}

export async function answerLocalAgentMcp(
  project: Project | undefined,
  message: JsonRpcMessage,
  abortSignal: AbortSignal,
): Promise<object> {
  const id = message.id ?? null;
  const ok = (result: object) => ({ jsonrpc: "2.0", id, result });
  switch (message.method) {
    case "initialize": {
      const requested = message.params?.protocolVersion;
      return ok({
        protocolVersion:
          typeof requested === "string" && PROTOCOL_VERSIONS.includes(requested) ? requested : PROTOCOL_VERSIONS[0],
        capabilities: { tools: {} },
        serverInfo: { name: LOCAL_AGENT_MCP_NAME, title: "LabWeave", version: "1" },
        instructions: INSTRUCTIONS,
      });
    }
    case "ping":
      return ok({});
    case "tools/list":
      return ok({ tools: allowedWhiteboardToolEntries(permissions()).map((entry) => toMcpTool(entry)) });
    case "tools/call":
      return ok(await callWhiteboardTool(project, message.params, abortSignal));
    default:
      return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${message.method}` } };
  }
}

function runningKey(binding: string, id: unknown) {
  return `${binding}\n${JSON.stringify(id)}`;
}

async function receive({ requestId, binding, message }: IncomingMessage) {
  if (requestId === null) {
    if (message.method === "notifications/cancelled")
      running.get(runningKey(binding, message.params?.requestId))?.abort();
    return;
  }
  const key = runningKey(binding, message.id);
  const controller = new AbortController();
  running.set(key, controller);
  let response: object;
  try {
    response = await answerLocalAgentMcp(bindings.get(binding)?.(), message, controller.signal);
  } catch (error) {
    // 工具里没料到的错误照实告诉 AI，它可以换个做法；界面上不弹窗
    response = { jsonrpc: "2.0", id: message.id ?? null, error: { code: -32603, message: String(error) } };
  } finally {
    running.delete(key);
  }
  await invoke("respond_local_agent_mcp", { requestId, response });
}

function ensureListening(): Promise<void> {
  listening ??= listen<IncomingMessage>("local-agent-mcp-message", ({ payload }) => {
    receive(payload).catch((error) => window.dispatchEvent(new ErrorEvent("error", { error })));
  }).then(() => undefined);
  return listening;
}

export type LocalAgentWhiteboardTools = { servers: McpServer[]; dispose(): void };

/**
 * 给本机 AI 程序开白板工具。board 每次调用工具时现取：对话开着时用户可以换白板、关白板。
 * 取到的是草稿（没有文件）或什么都没取到时，那一次调用照实报错。
 */
export async function openLocalAgentWhiteboardTools(
  board: () => Project | undefined,
): Promise<LocalAgentWhiteboardTools> {
  await ensureListening();
  endpoint ??= invoke<Endpoint>("local_agent_mcp_endpoint");
  const { urlPrefix, token } = await endpoint;
  const binding = crypto.randomUUID();
  bindings.set(binding, board);
  return {
    servers: [
      {
        type: "http",
        name: LOCAL_AGENT_MCP_NAME,
        url: urlPrefix + binding,
        headers: [{ name: "Authorization", value: `Bearer ${token}` }],
      },
    ],
    dispose() {
      bindings.delete(binding);
    },
  };
}
