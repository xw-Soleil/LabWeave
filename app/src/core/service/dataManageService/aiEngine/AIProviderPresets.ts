// AI 设置页的「服务商预设」「从列表选模型」「测试连接」用到的部分，不含界面。

import { generateText } from "ai";
import {
  createChatModel,
  getEffectiveAIBaseUrl,
  type AIApiFormat,
  type AIProviderSettings,
  type AIWireFetch,
} from "./AIProvider";

export type AIProviderPreset = { id: string; format: AIApiFormat; baseUrl: string };

/** 选一个就填好接口格式和地址；名字在文案里（settings.aiConnection.presets.<id>） */
export const AI_PROVIDER_PRESETS: readonly AIProviderPreset[] = [
  { id: "deepseek", format: "openai", baseUrl: "https://api.deepseek.com/v1" },
  { id: "qwen", format: "openai", baseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { id: "kimi", format: "openai", baseUrl: "https://api.moonshot.cn/v1" },
  { id: "zhipu", format: "openai", baseUrl: "https://open.bigmodel.cn/api/paas/v4" },
  { id: "doubao", format: "openai", baseUrl: "https://ark.cn-beijing.volces.com/api/v3" },
  { id: "siliconflow", format: "openai", baseUrl: "https://api.siliconflow.cn/v1" },
  { id: "openrouter", format: "openai", baseUrl: "https://openrouter.ai/api/v1" },
  { id: "openai", format: "openai", baseUrl: "https://api.openai.com/v1" },
  { id: "anthropic", format: "anthropic", baseUrl: "https://api.anthropic.com/v1" },
  { id: "gemini", format: "openai", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai" },
  { id: "ollama", format: "openai", baseUrl: "http://localhost:11434/v1" },
];

function sameUrl(a: string, b: string): boolean {
  return a.trim().replace(/\/+$/, "").toLowerCase() === b.trim().replace(/\/+$/, "").toLowerCase();
}

/** 现在填的格式和地址对应哪个预设；对不上（自己填的）返回 undefined */
export function findAIProviderPreset(
  settings: Pick<AIProviderSettings, "aiApiFormat" | "aiApiBaseUrl">,
): AIProviderPreset | undefined {
  const baseUrl = getEffectiveAIBaseUrl(settings);
  return AI_PROVIDER_PRESETS.find(
    (preset) => preset.format === settings.aiApiFormat && sameUrl(preset.baseUrl, baseUrl),
  );
}

/** 和发聊天请求时一样：出错时带上状态码和服务商的原话，界面按它归类 */
async function ensureOk(response: Response): Promise<Response> {
  if (response.ok) return response;
  const detail = await response.text().catch(() => "");
  throw new Error(`API 请求失败 (${response.status}): ${detail}`.trim());
}

/**
 * 问服务商有哪些模型（GET …/models）。OpenAI 兼容格式和 Claude 格式都返回 { data: [{ id }] }，
 * 有的服务（如 Gemini）把列表放在 models 里，也认。按名字排好、去掉重复。
 */
export async function listAIModels(
  settings: Omit<AIProviderSettings, "aiModel">,
  wireFetch: AIWireFetch,
  signal?: AbortSignal,
): Promise<string[]> {
  const baseUrl = getEffectiveAIBaseUrl(settings).replace(/\/+$/, "");
  const key = settings.aiApiKey.trim();
  const headers: Record<string, string> =
    settings.aiApiFormat === "anthropic"
      ? {
          "anthropic-version": "2023-06-01",
          "anthropic-dangerous-direct-browser-access": "true",
          ...(key ? { "x-api-key": key } : {}),
        }
      : key
        ? { Authorization: `Bearer ${key}` }
        : {};
  const response = await ensureOk(await wireFetch(`${baseUrl}/models`, { headers, signal }));
  const body = (await response.json()) as { data?: unknown; models?: unknown };
  const items = Array.isArray(body.data) ? body.data : Array.isArray(body.models) ? body.models : null;
  if (!items) throw new Error("models.unexpected");
  const ids = items
    .map((item) =>
      typeof item === "string"
        ? item
        : typeof item === "object" && item !== null
          ? ((item as { id?: unknown; name?: unknown }).id ?? (item as { name?: unknown }).name)
          : undefined,
    )
    .filter((id): id is string => typeof id === "string" && id.trim() !== "")
    // Gemini 的原生列表是 models/gemini-…，兼容接口要的是后半截
    .map((id) => id.replace(/^models\//, ""));
  return [...new Set(ids)].sort((a, b) => a.localeCompare(b));
}

/** 发一句最短的话看能不能拿到回答，返回用了多少毫秒；失败时抛出服务商的报错 */
export async function testAIConnection(
  settings: AIProviderSettings,
  wireFetch: AIWireFetch,
  signal?: AbortSignal,
): Promise<number> {
  const started = performance.now();
  await generateText({
    model: createChatModel(settings, async (input, init) => ensureOk(await wireFetch(input, init))),
    prompt: "Reply with OK.",
    maxRetries: 0,
    abortSignal: signal,
  });
  return Math.round(performance.now() - started);
}
