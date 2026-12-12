import type { Project } from "@/core/Project";
import { AIObjectReferenceRegistry } from "@/core/service/dataManageService/aiEngine/AIObjectReferenceRegistry";
import { encode } from "@toon-format/toon";
import { tool, type ToolSet } from "ai";
import {
  classifyBuiltInToolException,
  getListedBuiltInToolCatalog,
  createLiveProjectBuiltInToolRuntimeHost,
  invokeBuiltInTool,
  type BuiltInToolCapability,
  type BuiltInToolDefinition,
  type BuiltInToolExecutionContext,
} from "./BuiltInToolRegistry";

// 会改白板、联网或再调一次模型的工具都不给应用内聊天用
const READ_ONLY_EXCLUDED_CAPABILITIES: readonly BuiltInToolCapability[] = [
  "history",
  "delete",
  "network",
  "model",
  "attachments",
];

export function isReadOnlyBuiltInTool(definition: BuiltInToolDefinition): boolean {
  return !definition.capabilities.some((capability) => READ_ONLY_EXCLUDED_CAPABILITIES.includes(capability));
}

export function getAgentBuiltInToolCatalog(): readonly BuiltInToolDefinition[] {
  return getListedBuiltInToolCatalog().filter(isReadOnlyBuiltInTool);
}

type ModelImage = { id: string; mediaType: string; data: string };

/**
 * 工具返回给模型看的图片，按 toolCallId 放在内存里，不跟着聊天记录存盘（几张图就是几百 KB）。
 * 每次请求都会把整段聊天重新转一遍，所以留着最近这些；程序重启以后，老的那几次只剩文字。
 */
const shownImages = new Map<string, ModelImage[]>();
const KEPT_IMAGE_CALLS = 12;

const IMAGES_UNSUPPORTED =
  "这次用的模型接口（OpenAI 格式）收不了工具返回的图片，看不到图：只能根据图片配着的那条材料的文字判断要不要用它，不能编造图里的内容。";

/** 把结果里的图片和文字分开：图片记下来给 toModelOutput，文字照常编码 */
function splitImages(result: any, toolCallId: string | undefined, seesImages: boolean): string {
  if (!result || typeof result !== "object" || !Array.isArray(result.modelImages))
    return result ? encode(result) : "ok";
  const { modelImages, ...rest } = result as { modelImages: ModelImage[] };
  if (!seesImages || !toolCallId) return encode({ ...rest, imagesNote: IMAGES_UNSUPPORTED });
  shownImages.set(toolCallId, modelImages);
  for (const id of [...shownImages.keys()].slice(0, -KEPT_IMAGE_CALLS)) shownImages.delete(id);
  return encode(rest);
}

function imagesOutput(toolCallId: string, output: unknown) {
  const text = typeof output === "string" ? output : JSON.stringify(output);
  const images = shownImages.get(toolCallId);
  if (!images) return { type: "text" as const, value: text };
  return {
    type: "content" as const,
    value: [
      { type: "text" as const, text },
      ...images.map((image) => ({ type: "image-data" as const, data: image.data, mediaType: image.mediaType })),
    ],
  };
}

/**
 * board 为 false（没开白板，对话归研究文件夹）时去掉看白板卡片的工具，只留读 PDF、读记录这类。
 * seesImages：用的模型接口能不能在工具结果里收图片（Anthropic 格式能，OpenAI 格式会把图片当成一长串文字）
 */
export function createBuiltInToolAgentTools(
  project: Project,
  references: AIObjectReferenceRegistry,
  { board = true, seesImages = false }: { board?: boolean; seesImages?: boolean } = {},
): ToolSet {
  const host = createLiveProjectBuiltInToolRuntimeHost(project, references);
  // 做 PPT 的工具（report）要一块真的白板，研究文件夹的对话背后只有一块空白板
  const catalog = getAgentBuiltInToolCatalog().filter(
    (definition) =>
      board ||
      (!definition.projectReferences.reads &&
        !definition.projectReferences.allocates &&
        !definition.capabilities.includes("report")),
  );
  return Object.fromEntries(
    catalog.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: definition.inputSchema as any,
        execute: async (data: any, executionOptions?: BuiltInToolExecutionContext & { toolCallId?: string }) => {
          try {
            const result = await invokeBuiltInTool(definition.name, data, host, {
              abortSignal: executionOptions?.abortSignal,
            });
            if (definition.returnsImages) return splitImages(result, executionOptions?.toolCallId, seesImages);
            return result ? encode(result) : "ok";
          } catch (error) {
            const classified = classifyBuiltInToolException(error);
            if (classified) {
              return encode({
                success: false,
                error: classified,
              });
            }
            throw error;
          }
        },
        ...(definition.returnsImages
          ? {
              toModelOutput: ({ toolCallId, output }: { toolCallId: string; output: unknown }) =>
                imagesOutput(toolCallId, output),
            }
          : {}),
      }),
    ]),
  ) as ToolSet;
}
