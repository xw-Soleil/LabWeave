// 把白板工具当 MCP 工具交出去时两边共用的部分：命令行的 `mcp` 子命令（给 Claude Desktop 等）
// 和程序自己开的本机地址（给 AI 面板里的本机 AI 程序）。不依赖 Node，也不依赖界面。

import type { CallToolResult, Tool } from "@modelcontextprotocol/sdk/types.js";
import { getBuiltInToolCliEntries, type BuiltInToolCliEntry } from "./BuiltInToolCliAdapter";
import { getBuiltInToolDefinition, type BuiltInToolDefinition } from "./BuiltInToolRegistry";

export type ExternalAiPermissions = {
  allowEdits: boolean;
  allowDelete: boolean;
  allowNetwork: boolean;
};

/** 设置里没写过的开关按默认值：都允许 */
export function readExternalAiPermissions(settings: Record<string, unknown>): ExternalAiPermissions {
  return {
    allowEdits: settings.mcpAllowEdits !== false,
    allowDelete: settings.mcpAllowDelete !== false,
    allowNetwork: settings.mcpAllowNetwork !== false,
  };
}

export function describeToolEffects(definition: BuiltInToolDefinition) {
  const deletes = definition.capabilities.includes("delete");
  return {
    modifies:
      deletes ||
      definition.capabilities.includes("files") ||
      definition.persistence === "project" ||
      definition.persistence === "project-and-references",
    deletes,
    // 联网搜图、调用户配置的 AI 接口识图：会联网，可能花钱
    network: definition.capabilities.includes("network") || definition.capabilities.includes("model"),
  };
}

export function isToolAllowedForExternalAi(
  definition: BuiltInToolDefinition,
  permissions: ExternalAiPermissions,
): boolean {
  const effects = describeToolEffects(definition);
  return (
    (!effects.modifies || permissions.allowEdits) &&
    (!effects.deletes || permissions.allowDelete) &&
    (!effects.network || permissions.allowNetwork)
  );
}

export function allowedWhiteboardToolEntries(permissions: ExternalAiPermissions): BuiltInToolCliEntry[] {
  return getBuiltInToolCliEntries().filter((entry) =>
    isToolAllowedForExternalAi(getBuiltInToolDefinition(entry.name)!, permissions),
  );
}

/** 常见错误给 AI 一句能照着做的提示 */
const ERROR_HINTS: Record<string, string> = {
  PROJECT_MUST_BE_OPEN:
    "这个工具要用到程序里的选中或视野，只能用于开在程序里的工作区。可以改用不依赖选中、视野的工具（例如 create_text_node_at），或请用户先在科研工作台里打开这个工作区。",
  PROJECT_BUSY: "这个工作区正被另一个操作占用，稍后再试。",
  PROJECT_UPGRADE_REQUIRED: "这个工作区是旧版格式，请用户先在 LabWeave 里打开并保存一次。",
  PROJECT_VERSION_UNSUPPORTED: "这个工作区是更新版本的程序存的，当前版本读不了。",
  RUNTIME_HOST_UNAVAILABLE: "工作区开在程序里，但连不上程序。程序可能刚关掉或卡住了，稍后再试。",
  RUNTIME_HOST_UNAUTHORIZED:
    "连程序时口令不对。多半是 MCP 用的程序数据目录（--app-home）和正在运行的程序不一样，请用户按设置里给的命令重新配置。",
  PROJECT_NOT_FOUND: "工作区文件不见了，用 list_workspaces 重新看一下。",
  PROJECT_LOAD_FAILED: "工作区文件读不了，可能已损坏或正在被写入。",
  PROJECT_SAVE_FAILED: "改动没能写回工作区文件。",
  TOOL_EXECUTION_FAILED: "工具执行出错。检查引用是否还有效（可以重新 get_all_nodes），再试一次。",
  OWNERSHIP_HELPER_UNAVAILABLE: "找不到 project-graph-ownership-helper，开发版要先编译一次 Rust 部分。",
  TEMPORARY_WORKSPACE_FORBIDDEN:
    "这块白板还是没保存的草稿，白板工具用不了。请用户先保存，或只根据对话里的白板文字版回答。",
  WHITEBOARD_CLOSED: "这段对话对应的白板已经关掉了，请用户重新打开它再试。",
};

export function mcpTextResult(value: unknown, isError = false): CallToolResult {
  return { content: [{ type: "text", text: JSON.stringify(value ?? null) }], ...(isError ? { isError: true } : {}) };
}

export function mcpErrorResult(code: string, message: string): CallToolResult {
  const hint = ERROR_HINTS[code];
  return mcpTextResult({ code, message, ...(hint ? { hint } : {}) }, true);
}

/** 结果里带 modelImages 的（view_slide_images）：图片作为图片交给 agent，其余照常是文字 */
function mcpToolResult(value: unknown, isError: boolean): CallToolResult {
  const images = (value as { modelImages?: unknown } | null)?.modelImages;
  if (!Array.isArray(images)) return mcpTextResult(value, isError);
  const rest = { ...(value as Record<string, unknown>) };
  delete rest.modelImages;
  const result = mcpTextResult(rest, isError);
  for (const image of images as { mediaType?: unknown; data?: unknown }[]) {
    if (typeof image?.data === "string" && typeof image.mediaType === "string") {
      result.content.push({ type: "image", data: image.data, mimeType: image.mediaType });
    }
  }
  return result;
}

/** 工具执行完的统一出口：失败给代码和提示，成功时工具自己说 success: false 也算失败 */
export function mcpInvocationResult(
  result: { ok: true; value: unknown } | { ok: false; error: { code: string; message: string } },
): CallToolResult {
  if (!result.ok) return mcpErrorResult(result.error.code, result.error.message);
  const value = result.value as { success?: unknown } | null | undefined;
  return mcpToolResult(value, !!value && typeof value === "object" && value.success === false);
}

/** 参数不合格时给 AI 看的说明；合格返回 null */
export function describeInvalidToolInput(definition: BuiltInToolDefinition, input: unknown): string | null {
  const parsed = definition.inputSchema.safeParse(input);
  if (parsed.success) return null;
  const problems = parsed.error.issues.map((issue) => `${issue.path.join(".") || "(参数)"}：${issue.message}`);
  return `参数不对：${problems.join("；")}`;
}

/** extraProperties 加在最前面并且必填，命令行用它加 workspace 参数 */
export function toMcpTool(entry: BuiltInToolCliEntry, extraProperties: Record<string, object> = {}): Tool {
  const schema = { ...entry.inputSchema } as {
    $schema?: string;
    properties?: Record<string, object>;
    required?: string[];
  };
  // 有的 MCP 客户端不认 2020-12 的 $schema 声明，去掉不影响内容
  delete schema.$schema;
  const effects = describeToolEffects(getBuiltInToolDefinition(entry.name)!);
  return {
    name: entry.name,
    description: entry.description,
    inputSchema: {
      ...schema,
      type: "object",
      properties: { ...extraProperties, ...schema.properties },
      required: [...Object.keys(extraProperties), ...(schema.required ?? [])],
    },
    annotations: {
      readOnlyHint: !effects.modifies,
      destructiveHint: effects.deletes,
      openWorldHint: effects.network,
    },
  };
}
