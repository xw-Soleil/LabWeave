import type { Project } from "@/core/Project";
// 命令行的外层（MCP 服务）直接在 Node 里跑这个文件，不认 @/ 这种写法，所以用相对路径
import { ACTIVITY_KINDS, NODE_TYPES } from "../../../research/ProjectRecord";
import { SKILL_IDS, SKILLS } from "../../../research/Skills";
import type { AIObjectReferenceErrorCode, AIObjectReferenceRegistry } from "./AIObjectReferenceRegistry";
import z from "zod/v4";

export type BuiltInToolExecutionContext = {
  abortSignal?: AbortSignal;
};

export type BuiltInToolExecutor = (
  project: Project,
  input: any,
  references: AIObjectReferenceRegistry,
  context: BuiltInToolExecutionContext,
) => any;

export type BuiltInToolCapability =
  | "project"
  | "references"
  | "history"
  | "effects"
  | "delete"
  | "section"
  | "text"
  | "graph"
  | "layout"
  | "tree-import"
  | "node-connect"
  | "attachments"
  | "dom"
  | "viewport"
  | "selection"
  | "image"
  | "settings"
  | "network"
  | "model"
  | "pdf-reader"
  // 用程序里的汇报流程取材料、导出：只能在程序开着这块白板时用
  | "report"
  // 往项目文件夹里写新文件（不覆盖已有的）
  | "files"
  | "abort-signal";

export type AcquiredBuiltInToolCapabilities = Readonly<
  Partial<{
    project: Project;
    references: AIObjectReferenceRegistry;
    history: true;
    effects: true;
    delete: true;
    section: true;
    text: true;
    graph: true;
    layout: true;
    "tree-import": true;
    "node-connect": true;
    attachments: true;
    dom: true;
    viewport: true;
    selection: true;
    image: true;
    settings: true;
    network: true;
    model: true;
    "pdf-reader": true;
    report: true;
    files: true;
    "abort-signal": AbortSignal | undefined;
  }>
>;

export type BuiltInToolRuntimeHost = {
  canProvideCapabilities(capabilities: readonly BuiltInToolCapability[]): boolean;
  acquireCapabilities(
    capabilities: readonly BuiltInToolCapability[],
    context: BuiltInToolExecutionContext,
  ): AcquiredBuiltInToolCapabilities | Promise<AcquiredBuiltInToolCapabilities>;
  beforeExecutorInvoke?(): void | Promise<void>;
};

export function createLiveProjectBuiltInToolRuntimeHost(
  project: Project,
  references: AIObjectReferenceRegistry,
): BuiltInToolRuntimeHost {
  return {
    canProvideCapabilities: () => true,
    acquireCapabilities: (capabilities, context) =>
      Object.fromEntries(
        capabilities.map((capability) => [
          capability,
          capability === "project"
            ? project
            : capability === "references"
              ? references
              : capability === "abort-signal"
                ? context.abortSignal
                : true,
        ]),
      ) as AcquiredBuiltInToolCapabilities,
  };
}

export type BuiltInToolDefinition = Readonly<{
  name: string;
  description: string;
  inputSchema: z.ZodObject;
  output: Readonly<{ contract: "existing-handler-result" }>;
  capabilities: readonly BuiltInToolCapability[];
  projectReferences: Readonly<{ reads: boolean; allocates: boolean }>;
  cancellation: "none" | "cooperative";
  transaction: "none" | "atomic" | "rollback-on-error" | "partial-success" | "non-transactional";
  persistence: "none" | "project" | "project-references" | "project-and-references";
  loadExecutor: () => Promise<BuiltInToolExecutor>;
  /** 结果里的 modelImages（{ id, mediaType, data: base64 }[]）是给模型看的图片，各处另外交给模型，不当文字 */
  returnsImages?: true;
}>;

type DefinitionSource = Omit<BuiltInToolDefinition, "output" | "loadExecutor">;

const objectRefSchema = z
  .string()
  .regex(/^(?:n|e)[1-9]\d*$/)
  .describe("当前项目中的对象引用，例如n1或e1");
const nodeRefSchema = z
  .string()
  .regex(/^n[1-9]\d*$/)
  .describe("当前项目中的节点引用，例如n1");
const edgeRefSchema = z
  .string()
  .regex(/^e[1-9]\d*$/)
  .describe("当前项目中的连线引用，例如e1");

const output = Object.freeze({ contract: "existing-handler-result" as const });

function deepFreeze<T>(value: T, seen = new WeakSet<object>()): T {
  if (value === null || typeof value !== "object" || value instanceof RegExp || seen.has(value)) return value;
  seen.add(value);
  for (const key of Reflect.ownKeys(value)) {
    deepFreeze((value as Record<PropertyKey, unknown>)[key], seen);
  }
  return Object.freeze(value);
}

/*
 * 工具怎么干活的那一半，第一次调工具时才加载，而且只发起一次、大家等同一个。
 * 模型常常一步里并行调好几个工具。桌面端（WebKit）里同时发起几次 import()，后面几次会在模块还没执行完时
 * 就拿到它，一用就报「Cannot access uninitialized variable」：每次启动后第一批并行的工具调用，除了第一个全失败。
 */
let executors: Promise<typeof import("./BuiltInToolExecutors")> | undefined;

function defineTool(source: DefinitionSource): BuiltInToolDefinition {
  return {
    ...source,
    output,
    loadExecutor: async () => {
      executors ??= import("./BuiltInToolExecutors");
      return (await executors).loadBuiltInToolExecutor(source.name);
    },
  };
}

const definitions: BuiltInToolDefinition[] = [
  defineTool({
    name: "get_all_nodes",
    description: "获取舞台上所有对象及其项目级引用",
    inputSchema: z.object({}),
    capabilities: ["project", "references", "dom", "image", "settings"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "delete_node",
    description: "根据项目级引用删除节点及其关联连线",
    inputSchema: z.object({ ref: nodeRefSchema }),
    capabilities: ["project", "references", "history", "effects", "delete", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "atomic",
    persistence: "project",
  }),
  defineTool({
    name: "delete_nodes",
    description: "批量删除指定项目级引用对应的节点及其关联连线",
    inputSchema: z.object({ refs: z.array(nodeRefSchema).describe("要删除的节点引用数组") }),
    capabilities: ["project", "references", "history", "effects", "delete", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "atomic",
    persistence: "project",
  }),
  defineTool({
    name: "delete_selected_nodes",
    description: "删除当前所有选中的节点",
    inputSchema: z.object({}),
    capabilities: ["project", "selection", "history", "effects", "delete", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "atomic",
    persistence: "project",
  }),
  defineTool({
    name: "delete_all_nodes",
    description: "删除舞台上所有的节点和连线（清空舞台）",
    inputSchema: z.object({}),
    capabilities: ["project", "history", "effects", "delete", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "edit_text_node",
    description: "编辑 TextNode 的内容、颜色和尺寸。此工具不会移动节点，挪位置用 move_nodes。",
    inputSchema: z.object({
      ref: nodeRefSchema,
      data: z.object({
        text: z.string().optional(),
        color: z.array(z.number()).optional().describe("[255,255,255,1]"),
        width: z.number().min(16).max(4096).optional(),
        sizeAdjust: z
          .union([
            z.literal("auto").describe("自动调整宽度"),
            z.literal("manual").describe("宽度由width字段定义，文本自动换行"),
          ])
          .optional(),
      }),
    }),
    capabilities: ["project", "references", "history", "text", "dom", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "rollback-on-error",
    persistence: "project",
  }),
  defineTool({
    name: "edit_image_node",
    description: "编辑 ImageNode 的显示尺寸和背景状态。图片始终保持原始宽高比；此工具不会移动节点。",
    inputSchema: z.object({
      ref: nodeRefSchema,
      data: z.object({
        displaySize: z
          .object({
            basis: z
              .union([z.literal("width"), z.literal("height"), z.literal("longest_edge")])
              .describe("按照宽度、高度或最长边设置显示尺寸"),
            value: z.number().min(16).max(4096).describe("目标显示尺寸"),
          })
          .optional(),
        isBackground: z.boolean().optional().describe("是否把图片作为背景图片"),
      }),
    }),
    capabilities: ["project", "references", "history", "attachments", "image", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "rollback-on-error",
    persistence: "project",
  }),
  defineTool({
    name: "auto_layout_dag",
    description:
      "将同一分组层级中已经通过有向连线连接的普通节点，按从左到右的 DAG 分层方式整体布局。创建并连线完成后调用一次；不能用于 Section、孤立节点或有环图。",
    inputSchema: z.object({ refs: z.array(nodeRefSchema).min(2).describe("需要整体布局的节点项目级引用") }),
    capabilities: ["project", "references", "history", "effects", "graph", "layout", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "create_text_node",
    description: "创建 TextNode。节点会插入到当前视野中心；完成连线后使用 auto_layout_dag 整体整理，不要尝试提供坐标。",
    inputSchema: z.object({
      text: z.string(),
      color: z.array(z.number()).optional().describe("[R,G,B,A]，不填写时使用透明色"),
      width: z.number().min(16).max(4096).optional().describe("手动宽度模式下的文本框宽度"),
      sizeAdjust: z
        .union([
          z.literal("auto").describe("自动调整宽度"),
          z.literal("manual").describe("宽度由width字段定义，文本自动换行"),
        ])
        .optional(),
    }),
    capabilities: ["project", "references", "history", "dom", "settings", "viewport"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "generate_node_tree_by_text",
    description: "根据纯文本缩进结构生成树状节点",
    inputSchema: z.object({
      text: z
        .string()
        .describe("包含缩进结构的文本，每一层缩进2个空格，例如：'root\\n  child1\\n  child2\\n    grandchild'"),
    }),
    capabilities: ["project", "history", "effects", "graph", "tree-import", "dom", "settings", "viewport"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "expand_node_tree_from_node",
    description: "从指定节点开始进行树形扩展，传入一个节点引用和缩进文本，在该节点下生成树状子节点",
    inputSchema: z.object({
      ref: nodeRefSchema.describe("根节点引用"),
      text: z.string().describe("包含缩进结构的文本，每一层缩进2个空格，例如：'child1\\n  grandchild\\nchild2'"),
    }),
    capabilities: ["project", "references", "history", "effects", "graph", "tree-import", "dom", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "search_text_nodes_by_regex",
    description: "根据正则表达式搜索文本节点",
    inputSchema: z.object({ regex: z.string().describe("正则表达式字符串") }),
    capabilities: ["project", "references"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "get_children",
    description: "通过项目级引用获取一个节点的所有第一层子节点（基于连接关系）",
    inputSchema: z.object({ ref: nodeRefSchema }),
    capabilities: ["project", "references", "graph"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "get_parents",
    description: "通过项目级引用获取一个节点的所有父级节点（基于连接关系）",
    inputSchema: z.object({ ref: nodeRefSchema }),
    capabilities: ["project", "references", "graph"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "batch_change_color",
    description: "批量给物体更改颜色",
    inputSchema: z.object({
      refs: z.array(objectRefSchema).describe("对象引用数组"),
      color: z.array(z.number()).describe("[R,G,B,A]，RGB为0~255，A为0~1"),
    }),
    capabilities: ["project", "references", "history", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "partial-success",
    persistence: "project",
  }),
  defineTool({
    name: "get_object_details",
    description: "通过项目级引用数组获取对象的模型可读详细信息",
    inputSchema: z.object({ refs: z.array(objectRefSchema).describe("对象引用数组") }),
    capabilities: ["project", "references", "image"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "check_connections",
    description: "检查节点是否是通过Edge直接连接的",
    inputSchema: z.object({
      pairs: z.array(z.array(nodeRefSchema).length(2)).describe("节点引用对数组，例如[[n1,n2],[n3,n4]]"),
    }),
    capabilities: ["project", "references", "graph"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "create_edges",
    description: "创建一些连线连接多个物体",
    inputSchema: z.object({
      edges: z.array(
        z.object({
          sourceRef: nodeRefSchema,
          targetRef: nodeRefSchema,
          text: z.string().optional().default(""),
        }),
      ),
    }),
    capabilities: ["project", "references", "history", "node-connect", "settings"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "partial-success",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "change_edge_text",
    description: "更改连线上的文字",
    inputSchema: z.object({ edgeRef: edgeRefSchema, text: z.string() }),
    capabilities: ["project", "references", "history", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "select_objects",
    description: "通过项目级引用选中一些舞台对象",
    inputSchema: z.object({
      refs: z.array(objectRefSchema).describe("要选中的对象引用数组"),
      clearOthers: z.boolean().optional().default(false).describe("是否清除其他对象的选中状态"),
    }),
    capabilities: ["project", "references", "selection", "history", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "partial-success",
    persistence: "none",
  }),
  defineTool({
    name: "get_selected_nodes",
    description: "获取用户当前所有选中对象的详细信息和项目级引用",
    inputSchema: z.object({}),
    capabilities: ["project", "references", "selection"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "get_nodes_in_viewport",
    description: "获取当前视野范围中被完全覆盖住的节点",
    inputSchema: z.object({}),
    capabilities: ["project", "references", "viewport"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "get_selected_refs",
    description: "获取用户当前所有选中对象的项目级引用",
    inputSchema: z.object({}),
    capabilities: ["project", "references", "selection"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "none",
    persistence: "project-references",
  }),
  defineTool({
    name: "breadth_expand_node",
    description: "广度扩展一个节点，传入一个节点引用和字符串数组，自动添加一层子节点",
    inputSchema: z.object({
      ref: nodeRefSchema.describe("源节点引用"),
      texts: z.array(z.string()).describe("要添加的子节点文本数组"),
    }),
    capabilities: ["project", "references", "history", "effects", "node-connect", "dom", "settings"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "partial-success",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "depth_expand_node",
    description: "深度扩展一个节点，传入一个节点引用作为根节点，根据字符串数组扩展出链式结构",
    inputSchema: z.object({
      ref: nodeRefSchema.describe("根节点引用"),
      texts: z.array(z.string()).describe("要添加的链式节点文本数组"),
    }),
    capabilities: ["project", "references", "history", "effects", "node-connect", "dom", "settings"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "partial-success",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "sort_selected_nodes_by_y",
    description:
      "对选中的所有文本节点按照从上到下的顺序重新排列位置（y轴方向）。AI调用前需先用get_selected_nodes获取当前选中节点信息，按y坐标从小到大排列得到current_order，再根据用户期望得到desired_order。",
    inputSchema: z.object({
      current_order: z.array(z.string()).describe("当前选中文本节点的文本内容数组，按y坐标从上到下（从小到大）排列"),
      desired_order: z
        .array(z.string())
        .describe("期望排列的文本内容顺序数组，从上到下，必须与current_order包含完全相同的元素"),
    }),
    capabilities: ["project", "selection", "history", "effects", "dom", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "sort_selected_nodes_by_x",
    description:
      "对选中的所有文本节点按照从左到右的顺序重新排列位置（x轴方向）。AI调用前需先用get_selected_nodes获取当前选中节点信息，按x坐标从小到大排列得到current_order，再根据用户期望得到desired_order。",
    inputSchema: z.object({
      current_order: z.array(z.string()).describe("当前选中文本节点的文本内容数组，按x坐标从左到右（从小到大）排列"),
      desired_order: z
        .array(z.string())
        .describe("期望排列的文本内容顺序数组，从左到右，必须与current_order包含完全相同的元素"),
    }),
    capabilities: ["project", "selection", "history", "effects", "dom", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project",
  }),
  defineTool({
    name: "search_and_add_image_node",
    description:
      "从 Openverse 搜索开放授权的网络图片，下载后在当前视野中心创建 ImageNode。完成连线后使用 auto_layout_dag 整体整理；工具不返回图片 URL、附件 ID 或坐标。",
    inputSchema: z.object({
      query: z.string().min(1).max(400).describe("图片搜索关键词，建议包含主体、场景和风格"),
      preferredOrientation: z
        .union([z.literal("square"), z.literal("landscape"), z.literal("portrait")])
        .optional()
        .describe("偏好的图片方向，不填写时使用搜索相关度最高的结果"),
      maxDisplaySize: z.number().min(128).max(1600).optional().describe("图片节点最长边的最大画布显示尺寸，默认480"),
    }),
    capabilities: [
      "project",
      "references",
      "history",
      "dom",
      "settings",
      "image",
      "network",
      "viewport",
      "abort-signal",
    ],
    projectReferences: { reads: false, allocates: true },
    cancellation: "cooperative",
    transaction: "non-transactional",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "recognize_image",
    description:
      "识别指定节点中的图片内容并返回文字描述。传入ImageNode引用或包含图片的Section引用，并用prompt描述识别目标。",
    inputSchema: z.object({
      ref: nodeRefSchema.describe("ImageNode引用，或包含图片的Section引用"),
      prompt: z
        .string()
        .describe('向图像识别模型提问的提示词，例如"这张图片里有哪些文字？"或"描述图片中的主要物体和场景"。'),
    }),
    capabilities: ["project", "references", "attachments", "dom", "settings", "image", "network", "model"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
];

// 给外部 agent（命令行 / 桥接）和应用内聊天用的科研工作台工具
const researchDefinitions: BuiltInToolDefinition[] = [
  defineTool({
    name: "dump_workspace",
    description:
      "返回当前工作区的结构化内容：卡片（含文件卡片的路径和文字摘要）、分组、连线、超边和标签，格式与保存时写出的 .ai.json 相同。文件卡片的 file.path 相对工作区 .prg 所在文件夹。链接卡片带 url，备注（notes）里的链接带着网址。图片卡片只有备注，要看图片本身用 view_images。每张卡片的文字只给开头，总长度也有上限，超出时 truncated 为 true。只读。",
    inputSchema: z.object({}),
    capabilities: ["project"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "create_file_card",
    description:
      "为研究文件夹里的一个 PDF、图片或 Markdown 文件在白板上创建文件卡片。path 可以是绝对路径，也可以是相对路径：相对路径按工作区 .prg 所在文件夹解析，和 dump_workspace 里 file.path 的基准相同（还没保存的草稿按研究文件夹解析）；x、y 是卡片左上角的世界坐标，不填时放在当前视野中心。只能用于已在桌面端打开的工作区。",
    inputSchema: z.object({
      path: z
        .string()
        .min(1)
        .describe("文件路径：绝对路径，或相对工作区 .prg 所在文件夹的路径（与 dump_workspace 的 file.path 相同）"),
      x: z.number().optional().describe("卡片左上角的世界坐标 x"),
      y: z.number().optional().describe("卡片左上角的世界坐标 y"),
    }),
    capabilities: ["project", "references", "history", "attachments", "dom", "settings", "viewport"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "create_text_node_at",
    description:
      "在指定的世界坐标创建 TextNode（x 向右、y 向下，x、y 是卡片左上角）。不依赖视野，工作区没在桌面端打开时也能用。返回新卡片的引用和尺寸，可以据此排下一张卡片的位置。",
    inputSchema: z.object({
      text: z.string(),
      x: z.number().describe("卡片左上角的世界坐标 x"),
      y: z.number().describe("卡片左上角的世界坐标 y"),
      color: z.array(z.number()).optional().describe("[R,G,B,A]，不填写时使用透明色"),
      width: z.number().min(16).max(4096).optional().describe("手动宽度模式下的文本框宽度"),
      sizeAdjust: z
        .union([
          z.literal("auto").describe("自动调整宽度"),
          z.literal("manual").describe("宽度由width字段定义，文本自动换行"),
        ])
        .optional(),
    }),
    capabilities: ["project", "references", "history", "dom", "settings"],
    projectReferences: { reads: false, allocates: true },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "create_section",
    description:
      "新建一个分组（Section），把指定的卡片放进去，分组框自动包住它们。这些卡片要在同一层级（都不在分组里，或都在同一个分组里）；放进去的卡片位置不变。",
    inputSchema: z.object({
      refs: z.array(nodeRefSchema).min(1).describe("要放进分组的卡片引用"),
      title: z.string().describe("分组标题，显示在分组框顶部"),
    }),
    capabilities: ["project", "references", "history", "section", "dom", "settings"],
    projectReferences: { reads: true, allocates: true },
    cancellation: "none",
    transaction: "non-transactional",
    persistence: "project-and-references",
  }),
  defineTool({
    name: "move_nodes",
    description:
      "把卡片挪到新位置，x、y 是卡片左上角的世界坐标（x 向右、y 向下）。引用不变，连线跟着走；挪分组时里面的卡片一起走。一次可以挪好几张。不依赖视野，工作区没在桌面端打开时也能用。返回挪完后的位置和尺寸。",
    inputSchema: z.object({
      moves: z
        .array(
          z.object({
            ref: nodeRefSchema,
            x: z.number().describe("卡片左上角的世界坐标 x"),
            y: z.number().describe("卡片左上角的世界坐标 y"),
          }),
        )
        .min(1)
        .describe("每张卡片挪到哪里"),
    }),
    // 挪分组时里面的卡片会加移动残影，要有特效服务
    capabilities: ["project", "references", "history", "effects", "settings"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "rollback-on-error",
    persistence: "project",
  }),
  defineTool({
    name: "read_pdf_text",
    description:
      "读取 PDF 指定页的原文，用于阅读当前论文、核对引文或理解当前页。path 是绝对路径，或文件卡片的 path（dump_workspace 的 file.path，相对工作区 .prg 所在文件夹）；pages 为 3 或 3-5，一次最多 10 页、20000 字符，截断时返回 stoppedAt（页码及该页已返回的字符数）。每页带 link：回答里引用这一页时写成 Markdown 链接，例如 [第 5 页](link)；想让用户点开后高亮原句，在 link 末尾加 &quote= 和原句里连续的十来个字（空格写成 %20）。只允许已打开文档或已登记项目中的 PDF，包括登记在项目中的文献库。只读，需要桌面端打开一个白板以使用阅读器；不做 OCR。",
    inputSchema: z.object({
      path: z.string().min(1),
      pages: z.string().min(1).describe("从 1 开始的页码或连续页段，例如 3、3-5；最多 10 页"),
    }),
    capabilities: ["project", "pdf-reader", "abort-signal"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "cooperative",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "search_pdf",
    description:
      "在 PDF 全文中定位术语或引文，返回命中页码、前后短文和能点回那一页的 link（引用时写法同 read_pdf_text），最多 50 条；需要更多上下文时再用 read_pdf_text 读相应页。path 是绝对路径或文件卡片的 path（同 read_pdf_text），query 是不区分大小写的普通文本（非正则）。只允许已打开文档或已登记项目中的 PDF，包括登记在项目中的文献库。只读，需要桌面端打开一个白板；扫描件不做 OCR。",
    inputSchema: z.object({ path: z.string().min(1), query: z.string().trim().min(1).max(200) }),
    capabilities: ["project", "pdf-reader", "abort-signal"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "cooperative",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "view_images",
    description:
      "看白板上的图片本身，不是文字描述：图片卡片、图片文件卡片的缩略图、PDF 文件卡片的封面、带图的灵感卡片、矢量图。refs 传这些卡片的引用（get_all_nodes 里 hasImage 为 true 的），一次最多 4 张；返回图片和 shown（每张图对应哪张卡片），noImage 是给了引用但里面没有图的。只想知道图里写了什么、不需要亲眼看时，这个工具同样适用，不要用 recognize_image（它要另外调用用户的 AI 接口）。",
    inputSchema: z.object({
      refs: z.array(nodeRefSchema).min(1).max(4).describe('要看的卡片引用，例如 ["n3","n7"]，最多 4 个'),
    }),
    capabilities: ["project", "references", "attachments", "dom", "settings", "image"],
    projectReferences: { reads: true, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
    returnsImages: true,
  }),
  // 下面五个是做汇报用的，都只读项目文件夹里 .workbench/ 下的记录，程序没开时也能用
  defineTool({
    name: "read_skill",
    description: `取一套内置 skill 的全文：什么时候用、用到哪些工具、一步一步怎么做（哪一步要停下来等用户确认）、规矩、交付前自查。用户的要求对上下面哪一套，先调用它，再照着做。${SKILLS.map(
      (skill) => `${skill.id}（${skill.name}）：${skill.description}`,
    ).join("")}只读。`,
    inputSchema: z.object({
      name: z.enum(SKILL_IDS).describe(`哪一套：${SKILLS.map((skill) => `${skill.id} ${skill.name}`).join("、")}`),
    }),
    capabilities: ["project"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "read_activity_log",
    description:
      "读项目的活动记录：程序自动记下的白板卡片增删改、从 PDF 发到白板的摘录、PDF 批注、笔记保存、文献库加论文、用户右键标的「进展 / 问题 / 想法」、拍快照。按时间从早到晚返回，每条带 at、kind、title、text（开头 300 字）、where 和能点回原处的 link。范围用 days 或 since、until，都不填是最近 7 天。total 是范围内总条数，counts 是各种活动各几条；truncated 为 true 时用 next 作 offset 接着读。只读。",
    inputSchema: z.object({
      days: z.number().int().min(1).max(366).optional().describe("最近几天：7 是今天和之前 6 天。和 since 二选一"),
      since: z.string().optional().describe("从什么时候起，例如 2026-11-08 或 2026-11-08T09:00:00+08:00"),
      until: z.string().optional().describe("到什么时候止，写日期时包含那一整天。不填是到现在"),
      kinds: z
        .array(z.enum(ACTIVITY_KINDS))
        .optional()
        .describe("只要这几种活动，不填是全部。例如只看批注：annotation.add、annotation.edit"),
      limit: z.number().int().min(1).max(300).optional().describe("一次最多返回几条，默认 100"),
      offset: z.number().int().min(0).optional().describe("跳过前面几条，接着上一次读时填上一次返回的 next"),
    }),
    capabilities: ["project", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "list_snapshots",
    description:
      "列出项目里的快照，最新的在前：名字（拍的日期和时间）、为什么拍（manual 手动、auto 自动、node 或 summary 是做阶段总结时保存的，代表一个阶段）、当时有哪几块白板、各几张卡片。阶段的快照另带 node：类型（meeting 组会、weekly 周报、review 自己复盘）、名字、since（它当初和哪份比）、note（用户当时敲的原话）；replacedBy 表示同一天又保存了一次，以后一次为准。baseline 是「本阶段变更」该和哪份比（上一个阶段的快照；一个阶段都没有时是最早的那份）。名字填给 compare_snapshots 和 prepare_slides 的 from、to 用。只读。",
    inputSchema: z.object({}),
    capabilities: ["project", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "compare_snapshots",
    description:
      "比较两份快照，或者一份快照和白板现在的样子：每块白板新加、改过、删掉了哪些卡片（分组框也算），各带标题、内容开头和 link；改过的另给 was（原来的样子）；还有新连上和断开的连线。只挪位置、改颜色不算改。from、to 填 list_snapshots 里的名字：to 不填是和现在比；from 不填时，to 是阶段的快照就用它当初比的那一份（它的 since），不是的话用它的前一份，to 也没填就用上一个阶段的快照（list_snapshots 的 baseline），也就是「本阶段变更」。totals 是整个项目的合计。只读。",
    inputSchema: z.object({
      from: z.string().min(1).optional().describe("较早的那份快照的名字，例如 2026-11-21 1030"),
      to: z.string().min(1).optional().describe("较晚的那份快照的名字；不填是和现在比"),
    }),
    capabilities: ["project", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "read_annotations",
    description:
      "读一篇 PDF 上用户自己划的批注（高亮、下划线、便签、文字框、框选、手绘）：页码、原文、批注上写的话、标签、颜色和 link，按在文中的先后排。file 填项目里的 PDF（相对项目文件夹），library 填文献库里的 PDF（相对文献库），写法和活动记录里的 where 一样，只填一个。两个都不填时，列出哪些 PDF 有批注、各几条。文献库里的 PDF 在程序没开时只能给出活动记录里记下的部分（partial 为 true）。只读。",
    inputSchema: z.object({
      file: z.string().min(1).optional().describe("项目里的 PDF，相对项目文件夹，例如 论文/main.pdf"),
      library: z.string().min(1).optional().describe("文献库里的 PDF，相对文献库，例如 作者2024标题/paper.pdf"),
    }),
    capabilities: ["project", "settings"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  // 下面三个是做 PPT 用的：程序照组会模板出 PPT，agent 只写稿子。都要程序开着这块白板
  defineTool({
    name: "prepare_slides",
    description:
      "做组会 PPT 的第一步：取材料（完整的做法先用 read_skill 读 meeting-slides）。和「阶段回顾」里点「保存快照并生成汇报」时交给 AI 的是同一份：这段时间这块白板上改过、标记过的卡片，手填的记录，别的白板、论文和笔记在前；这块白板上其余的卡片、链接、分组截图当背景（标签以【白板】开头）；图片一起取好。默认是上一次定格到现在；用户点了别的时间段，先用 list_snapshots 找到对应的定格填 from、to（过去那一段从那次定格的快照里取）。用户只讲白板上的某一部分时填 cards（一张卡片和顺着连线从它连出去的整支）、sections（分组）或 selected（选中的）：这一片里的卡片全都当要讲的取出来，不看是不是这段时间改过的，一张不落。返回 job、实际取的时间段 range、取到的那一片 area（有几张、各叫什么）、做 PPT 的步骤 steps、版式和稿子格式的规矩 brief、材料（编号 S1、S2…，有 next 时分页接着读）和可用图片（I1、I2…），有 hint 时照它说的做。照 steps 一步一步做，不要自己拼 PPT 文件。只能在程序里开着这块白板时用；不改白板。",
    inputSchema: z.object({
      type: z.enum(NODE_TYPES).optional().describe("汇报的类型：meeting 组会（默认）、weekly 周报、review 自己复盘"),
      title: z
        .string()
        .trim()
        .min(1)
        .max(60)
        .optional()
        .describe("这份汇报的名字，也是 汇报/ 下文件夹的名字。不填是「日期 类型」，例如 2026-12-11 组会"),
      note: z
        .string()
        .max(2000)
        .optional()
        .describe("用户对这次汇报说的话：想讲什么、重点是什么。照原话填，会当作用户的原话放进材料"),
      from: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "从哪次定格算起：list_snapshots 里快照的名字（例如 2026-12-04 1030）或者阶段的名字（例如 2026-12-04 组会）。不填是上一次定格",
        ),
      to: z
        .string()
        .trim()
        .min(1)
        .optional()
        .describe(
          "到哪次定格为止，写法同 from；不填是到现在。用户要讲的那一段已经定格过（比如组会前定格了、现在才做 PPT）就填那一次，名字和类型默认照它的",
        ),
      sections: z
        .array(z.string().trim().min(1))
        .min(1)
        .max(20)
        .optional()
        .describe(
          "只讲这块白板上的这几个分组：分组的名字，套在里面的分组一起算。这一片以外的卡片不讲也不当背景，别的白板、论文和笔记不取；用户的原话和手记照样取",
        ),
      cards: z
        .array(z.string().trim().min(1))
        .min(1)
        .max(20)
        .optional()
        .describe(
          "只讲这几张卡片各自带的整支：卡片的标题（或编号），程序顺着连线把从它连出去的卡片一路取全，碰到分组连同里面的。用户说「XX 那部分」「从 XX 往下的」、白板上又没有叫这个名字的分组时填它；拿不准是卡片还是分组也填这里。范围同 sections",
        ),
      selected: z
        .boolean()
        .optional()
        .describe("只讲画布上现在选中的（选中的是分组就连同里面的），范围同 sections。用户说「选中的这些」时填 true"),
      job: z.string().min(1).optional().describe("接着读上一次取的那份材料时填它的 job，同时填 offset；重新取不填"),
      offset: z.number().int().min(0).optional().describe("接着读时从第几条起，填上一次返回的 next"),
    }),
    capabilities: ["project", "report"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
  defineTool({
    name: "view_slide_images",
    description:
      "看 prepare_slides 取到的图片（实验曲线、架构图、PDF 摘录、分组截图等），一次最多 4 张，返回图片本身和它配在哪条材料上；notShown 是还没在这次看的。只能在程序里开着这块白板时用；只读。",
    inputSchema: z.object({
      job: z.string().min(1).describe("prepare_slides 返回的 job"),
      ids: z
        .array(z.string().regex(/^I\d+$/))
        .max(4)
        .optional()
        .describe('要看的图片编号，例如 ["I1","I2"]，最多 4 个；不填是前 4 张'),
    }),
    capabilities: ["project", "report"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
    returnsImages: true,
  }),
  defineTool({
    name: "export_slides",
    description:
      "交 PPT 稿子并生成。程序核对稿子的格式、材料和图片编号、每页的字数和条数，有一处不合格就逐条退回（problems），什么文件都不写；全部合格才在项目的 汇报/<名字>/ 下生成 汇报.pptx（照组会模板：一页一个要点、学术配色、讲稿和出处在备注里）、报告.md、来源.json 和用到的图片，不覆盖已有的文件，并在程序里打开报告。先照 prepare_slides 的 steps 把提纲给用户确认再交。只能在程序里开着这块白板时用。",
    inputSchema: z.object({
      job: z.string().min(1).describe("prepare_slides 返回的 job"),
      draft: z.looseObject({}).describe("整份稿子，格式见 prepare_slides 返回的 brief"),
      clip: z
        .boolean()
        .optional()
        .describe("改过一次还超出版面时才填 true：程序把超出的字截短、多的条目删掉，并在待核对项里写明"),
    }),
    capabilities: ["project", "report", "files"],
    projectReferences: { reads: false, allocates: false },
    cancellation: "none",
    transaction: "none",
    persistence: "none",
  }),
];

export const builtInToolCatalog: readonly BuiltInToolDefinition[] = Object.freeze(
  [...definitions, ...researchDefinitions].map((definition) => deepFreeze(definition)),
);

/** 列给 agent（应用内聊天、命令行）的工具目录 */
export function getListedBuiltInToolCatalog(): readonly BuiltInToolDefinition[] {
  return builtInToolCatalog;
}

const builtInToolsByName = new Map(builtInToolCatalog.map((definition) => [definition.name, definition]));

export function getBuiltInToolDefinition(name: string): BuiltInToolDefinition | undefined {
  return builtInToolsByName.get(name);
}

export type BuiltInToolProjectContext = "closed-capable" | "live-selection" | "live-viewport" | "live-document";

export type PreparedBuiltInToolInvocation = Readonly<{
  definition: BuiltInToolDefinition;
  input: unknown;
}>;

export type ClassifiedBuiltInToolException = Readonly<{
  code: AIObjectReferenceErrorCode;
  ref: string;
  message: string;
}>;

export class BuiltInToolCapabilityUnavailableError extends Error {
  readonly name = "BuiltInToolCapabilityUnavailableError";

  constructor(readonly capabilities: readonly BuiltInToolCapability[]) {
    super("Runtime host cannot provide required capabilities");
  }
}

export function classifyBuiltInToolException(error: unknown): ClassifiedBuiltInToolException | undefined {
  if (!(error instanceof Error) || error.name !== "AIObjectReferenceError") return undefined;
  const candidate = error as Error & { code?: unknown; ref?: unknown };
  if (
    candidate.code !== "invalid_ref_format" &&
    candidate.code !== "unknown_ref" &&
    candidate.code !== "stale_ref" &&
    candidate.code !== "wrong_ref_kind"
  ) {
    return undefined;
  }
  if (typeof candidate.ref !== "string") return undefined;
  return { code: candidate.code, ref: candidate.ref, message: candidate.message };
}

export function classifyBuiltInToolProjectContext(definition: BuiltInToolDefinition): BuiltInToolProjectContext {
  if (definition.capabilities.includes("pdf-reader") || definition.capabilities.includes("report"))
    return "live-document";
  if (definition.capabilities.includes("selection")) return "live-selection";
  if (definition.capabilities.includes("viewport")) return "live-viewport";
  return "closed-capable";
}

export function prepareBuiltInToolInvocation(
  name: string,
  input: unknown,
  canProvideCapabilities: (capabilities: readonly BuiltInToolCapability[]) => boolean,
): PreparedBuiltInToolInvocation {
  const definition = getBuiltInToolDefinition(name);
  if (!definition) throw new Error(`Unknown built-in tool: ${name}`);
  const parsedInput = definition.inputSchema.parse(input);
  if (!canProvideCapabilities(definition.capabilities)) {
    throw new BuiltInToolCapabilityUnavailableError(definition.capabilities);
  }
  return { definition, input: parsedInput };
}

function throwIfInvocationAborted(abortSignal?: AbortSignal): void {
  if (!abortSignal?.aborted) return;
  if (typeof abortSignal.throwIfAborted === "function") abortSignal.throwIfAborted();
  throw abortSignal.reason ?? new DOMException("The operation was aborted", "AbortError");
}

export async function executePreparedBuiltInTool(
  prepared: PreparedBuiltInToolInvocation,
  host: BuiltInToolRuntimeHost,
  context: BuiltInToolExecutionContext = {},
): Promise<any> {
  const { definition, input } = prepared;
  throwIfInvocationAborted(context.abortSignal);
  if (!host.canProvideCapabilities(definition.capabilities)) {
    throw new BuiltInToolCapabilityUnavailableError(definition.capabilities);
  }
  const executionContext = definition.capabilities.includes("abort-signal") ? context : {};
  const acquired = await host.acquireCapabilities(definition.capabilities, executionContext);
  for (const capability of Object.keys(acquired) as BuiltInToolCapability[]) {
    if (!definition.capabilities.includes(capability)) {
      throw new Error(`Runtime host acquired undeclared capability: ${capability}`);
    }
  }
  for (const capability of definition.capabilities) {
    if (!Object.hasOwn(acquired, capability)) {
      throw new Error(`Runtime host did not acquire required capability: ${capability}`);
    }
  }
  if (!acquired.project) throw new Error("Runtime host did not provide the Project capability");
  if (definition.capabilities.includes("references") && !acquired.references) {
    throw new Error("Runtime host did not provide the Project Object Reference capability");
  }
  const executor = await definition.loadExecutor();
  throwIfInvocationAborted(context.abortSignal);
  if (host.beforeExecutorInvoke) await host.beforeExecutorInvoke();
  throwIfInvocationAborted(context.abortSignal);
  return executor(acquired.project, input, acquired.references as AIObjectReferenceRegistry, executionContext);
}

export async function invokeBuiltInTool(
  name: string,
  input: unknown,
  host: BuiltInToolRuntimeHost,
  context: BuiltInToolExecutionContext = {},
): Promise<any> {
  const prepared = prepareBuiltInToolInvocation(name, input, (capabilities) =>
    host.canProvideCapabilities(capabilities),
  );
  return executePreparedBuiltInTool(prepared, host, context);
}
