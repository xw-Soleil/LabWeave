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

/** board 为 false（没开白板，对话归研究文件夹）时去掉看白板卡片的工具，只留读 PDF、读记录这类 */
export function createBuiltInToolAgentTools(
  project: Project,
  references: AIObjectReferenceRegistry,
  { board = true }: { board?: boolean } = {},
): ToolSet {
  const host = createLiveProjectBuiltInToolRuntimeHost(project, references);
  const catalog = getAgentBuiltInToolCatalog().filter(
    (definition) => board || (!definition.projectReferences.reads && !definition.projectReferences.allocates),
  );
  return Object.fromEntries(
    catalog.map((definition) => [
      definition.name,
      tool({
        description: definition.description,
        inputSchema: definition.inputSchema as any,
        execute: async (data: any, executionOptions?: BuiltInToolExecutionContext) => {
          try {
            const result = await invokeBuiltInTool(definition.name, data, host, {
              abortSignal: executionOptions?.abortSignal,
            });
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
        ...(definition.toModelOutput
          ? {
              toModelOutput: ({ output }: { output: any }) => definition.toModelOutput!(output),
            }
          : {}),
      }),
    ]),
  ) as ToolSet;
}
