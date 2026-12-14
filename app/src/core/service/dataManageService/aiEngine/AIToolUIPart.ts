type ToolPartLike = {
  type?: unknown;
  toolName?: unknown;
};

export function isAIToolPart(part: ToolPartLike): boolean {
  if (typeof part.type !== "string") return false;
  if (part.type.startsWith("tool-")) return part.type.length > "tool-".length;
  return part.type === "dynamic-tool" && typeof part.toolName === "string" && part.toolName.length > 0;
}

export function getAIToolPartName(part: ToolPartLike): string {
  if (typeof part.type === "string" && part.type.startsWith("tool-") && part.type.length > "tool-".length) {
    return part.type.slice("tool-".length);
  }
  if (part.type === "dynamic-tool" && typeof part.toolName === "string" && part.toolName.length > 0) {
    return part.toolName;
  }
  throw new Error("AI tool part does not contain a tool name");
}

// Claude Code 报 mcp__labweave__dump_workspace，Codex 报 mcp.labweave.dump_workspace。
// 2026-12 以前叫 research-workbench：旧的聊天记录里还是这个名字，照样认出来显示（只管显示，不管放行）
const WHITEBOARD_TOOL_PREFIX =
  /^(?:mcp__(?:labweave|research-workbench)__|mcp\.(?:labweave|research-workbench)\.)([A-Za-z0-9_]+)$/;

/** 白板工具（应用内的、本机程序经 MCP 调的）都换回工具本名，界面按本名查白话说明；别的工具原样返回 */
export function baseToolName(name: string): string {
  return WHITEBOARD_TOOL_PREFIX.exec(name)?.[1] ?? name;
}

const SUMMARY_KEYS = ["query", "pattern", "path", "file", "library", "text", "title", "name", "command", "url"];

/** 工具那一行后面跟的一小段：查什么、读哪个文件。参数里没有这类字段就不显示 */
export function summarizeToolInput(input: unknown, maxLength = 48): string {
  if (typeof input !== "object" || input === null) return "";
  const record = input as Record<string, unknown>;
  for (const key of SUMMARY_KEYS) {
    const value = record[key];
    if (typeof value !== "string" || !value.trim()) continue;
    const text = value.replace(/\s+/g, " ").trim();
    const shown = key === "path" || key === "file" || key === "library" ? text.split(/[\\/]/).pop() || text : text;
    return shown.length > maxLength ? `${shown.slice(0, maxLength)}…` : shown;
  }
  return "";
}

export type AIErrorKind =
  | "auth"
  | "quota"
  | "rateLimit"
  | "model"
  | "context"
  | "notFound"
  | "network"
  | "timeout"
  | "server"
  | "unknown";

// 顺序有讲究：额度用完常常也回 429，模型不存在常常也回 404，所以先认更具体的那种
const AI_ERROR_PATTERNS: [AIErrorKind, RegExp][] = [
  ["context", /context[_ ]length|maximum context|context window|too many tokens|prompt is too long|上下文.*(超|长)/i],
  ["quota", /insufficient[_ ]quota|quota|billing|balance|credit|余额|欠费/i],
  ["auth", /\b40[13]\b|unauthori[sz]ed|forbidden|invalid[_ ]?(api[_ ]?)?key|incorrect api key|authenticat|密钥/i],
  [
    "model",
    /model[_ ]not[_ ]found|model .*(does not exist|not found|not supported)|unknown model|invalid model|模型不存在/i,
  ],
  ["rateLimit", /\b429\b|rate[_ ]?limit|too many requests|overloaded|\b529\b|限流/i],
  ["notFound", /\b404\b|not found/i],
  ["timeout", /timed? ?out|timeout|超时/i],
  [
    "network",
    /failed to fetch|fetch failed|network|error sending request|connection|ECONN|ENOTFOUND|EAI_AGAIN|dns|tls|certificate|网络/i,
  ],
  ["server", /\b5\d\d\b|internal server error|bad gateway|service unavailable/i],
];

/** 把接口报的错归成几类，界面按类给出「出了什么事、为什么、怎么办」 */
export function classifyAIError(message: string): AIErrorKind {
  return AI_ERROR_PATTERNS.find(([, pattern]) => pattern.test(message))?.[0] ?? "unknown";
}

/** 这几类要去 AI 设置里改（换密钥、换模型、改地址），错误卡片上给一个「打开 AI 设置」 */
export function aiErrorNeedsSettings(kind: AIErrorKind): boolean {
  return kind === "auth" || kind === "quota" || kind === "model" || kind === "notFound";
}

const SELECTION_PREFIX =
  /^\[selected:\s+((?:[ne]\d+\s*)+)\]\s*\n?(?:<selected-cards>[\s\S]*?<\/selected-cards>\s*\n?)?/i;

/**
 * 发出去的用户消息开头带着选中对象：[selected: n1 n2] 和 <selected-cards> 里的内容。
 * 显示时拆开：正文照常显示，选中的对象换成一个小标签。
 */
export function splitSelectionContext(text: string): { refs: string[]; body: string } {
  const match = SELECTION_PREFIX.exec(text);
  if (!match) return { refs: [], body: text };
  return { refs: match[1].trim().split(/\s+/), body: text.slice(match[0].length) };
}
