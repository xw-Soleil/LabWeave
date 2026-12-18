import { Settings } from "@/core/service/Settings";
import {
  createLocalAgentStream,
  getLocalAgentCatalog,
  LocalAgentConnection,
  LocalAgentError,
  startLocalAgent,
  stopLocalAgent,
  type LocalAgentId,
  type LocalAgentSessionControls,
} from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { store } from "@/state";
import type { ContentBlock } from "@agentclientprotocol/sdk";
import { atom } from "jotai";

/** 只记录可展示的选择。凭据、请求头和本机路径都不进草稿。 */
export type ReportModel =
  | { backend: "api"; model: string }
  | {
      backend: "localAgent";
      agentId: LocalAgentId;
      agentName?: string;
      model?: string;
      modelName?: string;
      effort?: string;
    };
type AgentModel = Extract<ReportModel, { backend: "localAgent" }>;
type AgentSource = Pick<AgentModel, "backend" | "agentId" | "agentName"> & {
  controls?: LocalAgentSessionControls;
  loading?: boolean;
};
type Source = { backend: "api" } | AgentSource;
export const reportSourceAtom = atom<Source | null>(null);
export const chatSourceAtom = atom<AgentSource | null>(null);

export function resolveReportSource(
  selected: Source | null,
  chat: AgentSource | null,
  backend: Settings["aiBackend"],
  agentId: LocalAgentId,
): Source {
  if (selected) return selected;
  if (backend === "api") return { backend };
  return chat?.agentId === agentId ? chat : { backend, agentId };
}

function agentModel({ agentId, agentName, controls }: AgentSource): AgentModel {
  return {
    backend: "localAgent",
    agentId,
    agentName,
    model: controls?.currentModel ?? undefined,
    modelName: controls?.models.find((item) => item.id === controls.currentModel)?.name,
    effort: controls?.thoughtLevel?.current,
  };
}

export function getReportModel(): ReportModel {
  const source = resolveReportSource(
    store.get(reportSourceAtom),
    store.get(chatSourceAtom),
    Settings.aiBackend,
    Settings.aiLocalAgent,
  );
  if (source.backend === "api") return { backend: "api", model: Settings.aiModel };
  if (source.loading) throw new Error("researchReport.modelLoading");
  return agentModel(source);
}

export function reportModelLabel(model: ReportModel): string {
  if (model.backend === "api") return model.model || "API";
  const effort = model.effort === "xhigh" ? "Extra High" : model.effort?.replace(/^./, (first) => first.toUpperCase());
  return [model.agentName || model.agentId, model.modelName || model.model, effort].filter(Boolean).join(" · ");
}

export async function checkReportAgent(agentId: LocalAgentId) {
  if (!Settings.researchFolderPath) throw new Error("researchReport.agentFolder");
  const catalog = await getLocalAgentCatalog().catch((cause) => {
    throw new Error("researchReport.agentUnavailable", { cause });
  });
  const agent = catalog.find((item) => item.id === agentId);
  if (!agent || (!agent.resolvedPath && !Settings.aiLocalAgentPaths[agentId]))
    throw new Error("researchReport.agentUnavailable");
  return agent;
}

/** 每次先新建独立会话，不读取聊天记录、不挂载白板工具。只取选项时不发送提示词。 */
export async function runReportAgent(
  model: AgentModel,
  signal?: AbortSignal,
  request?: { withImages: boolean; blocks: () => Promise<ContentBlock[]> },
) {
  const timeout = AbortSignal.timeout(!request ? 45_000 : request.withImages ? 360_000 : 240_000);
  const combined = signal ? AbortSignal.any([signal, timeout]) : timeout;
  const cwd = Settings.researchFolderPath;
  const path = Settings.aiLocalAgentPaths[model.agentId];
  let controls: LocalAgentSessionControls = {
    models: [],
    currentModel: null,
    modes: [],
    currentMode: null,
    commands: [],
  };
  let text = "";
  try {
    combined.throwIfAborted();
    const agent = await checkReportAgent(model.agentId);
    combined.throwIfAborted();
    const process = await startLocalAgent(model.agentId, path);
    let connection: LocalAgentConnection | undefined;
    try {
      combined.throwIfAborted();
      connection = await LocalAgentConnection.start(
        createLocalAgentStream(process.handle, process.events),
        {
          agent,
          denyPermissions: true,
          onStatus: () => undefined,
          onPermissionRequest: () => undefined,
          onControls: (next) => {
            controls = next;
          },
          onSessionUpdate: (update) => {
            if (update.sessionUpdate === "agent_message_chunk" && update.content.type === "text")
              text += update.content.text;
          },
        },
        combined,
      );
      await connection.openSession({ cwd, mcpServers: [] });
      const mode = controls.modes.find(
        (item) => item.id === "read-only" || (model.agentId === "claude" && item.id === "default"),
      );
      if (mode && controls.currentMode !== mode.id) await connection.setMode(mode.id);
      if (model.model && controls.currentModel !== model.model) {
        if (controls.modelReadOnly || !controls.models.some((item) => item.id === model.model))
          throw new Error("researchReport.modelUnavailable");
        await connection.setModel(model.model);
      }
      // 改模型后程序可能会替换整个强度列表。只接受新会话确认过的选项。
      if (model.effort && controls.thoughtLevel?.current !== model.effort) {
        if (!controls.thoughtLevel?.options.some((item) => item.id === model.effort))
          throw new Error("researchReport.modelUnavailable");
        await connection.setThoughtLevel(model.effort);
      }
      if (
        (model.model && controls.currentModel !== model.model) ||
        (model.effort && controls.thoughtLevel?.current !== model.effort)
      )
        throw new Error("researchReport.modelUnavailable");
      if (request) {
        if (
          ["bypassPermissions", "agent-full-access", "full-access", "yolo", "acceptEdits"].includes(
            controls.currentMode ?? "",
          )
        )
          throw new Error("researchReport.agentPermissions");
        if (request.withImages && !connection.supportsImages) throw new Error("researchReport.rejected");
        const result = await connection.prompt(await request.blocks(), combined);
        combined.throwIfAborted();
        if (result.stopReason !== "end_turn" || !text.trim()) throw new Error("researchReport.invalidResponse");
      }
      return {
        text,
        controls,
        model: agentModel({ backend: "localAgent", agentId: model.agentId, agentName: agent.name, controls }),
      };
    } finally {
      try {
        await connection?.dispose();
      } finally {
        await stopLocalAgent(process.handle);
      }
    }
  } catch (cause) {
    if (signal?.aborted) throw new DOMException("Aborted", "AbortError");
    if (timeout.aborted) throw new Error("researchReport.timeout", { cause });
    if (cause instanceof Error && cause.message.startsWith("researchReport.")) throw cause;
    if (cause instanceof LocalAgentError && cause.reason === "needs-login")
      throw new Error("researchReport.agentLogin", { cause });
    throw new Error("researchReport.agentUnavailable", { cause });
  }
}
