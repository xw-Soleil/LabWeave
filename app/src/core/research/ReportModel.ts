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
  failed?: { problem: AgentProblem; model?: string };
};
type Source = { backend: "api" } | AgentSource;
export const reportSourceAtom = atom<Source | null>(null);
export const chatSourceAtom = atom<AgentSource | null>(null);

const agentProblems = [
  "agentLogin",
  "agentUnavailable",
  "agentPermissions",
  "agentFolder",
  "modelUnavailable",
  "timeout",
] as const;
type AgentProblem = (typeof agentProblems)[number];
type ConnectionCheck = {
  folder: string;
  path?: string;
  expires?: number;
  problem?: AgentProblem;
};

// 独立会话探测结束后即关闭。仅在内存里短时记录握手结果，不把本机路径写进汇报文件。
export const reportConnectionsAtom = atom<Partial<Record<LocalAgentId, ConnectionCheck>>>({});

export function reportAgentProblem(cause: unknown): AgentProblem {
  return (
    agentProblems.find((key) => cause instanceof Error && cause.message === `researchReport.${key}`) ??
    "agentUnavailable"
  );
}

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
  if (source.failed) throw new Error(`researchReport.${source.failed.problem}`);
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
  let check: ConnectionCheck = { folder: cwd, path };
  const { agentId } = model;
  store.set(reportConnectionsAtom, (checks) => ({ ...checks, [agentId]: check }));
  function finishCheck(result: "ready" | "cancelled" | AgentProblem) {
    const previous = check;
    if (result !== "cancelled") {
      check = { ...previous, expires: Date.now() + 300_000, problem: result === "ready" ? undefined : result };
    }
    store.set(reportConnectionsAtom, (checks) => {
      if (checks[agentId] !== previous) return checks;
      return { ...checks, [agentId]: result === "cancelled" ? undefined : check };
    });
  }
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
      if (
        ["bypassPermissions", "agent-full-access", "full-access", "yolo", "acceptEdits"].includes(
          controls.currentMode ?? "",
        )
      )
        throw new Error("researchReport.agentPermissions");
      combined.throwIfAborted();
      finishCheck("ready");
      if (request) {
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
    if (signal?.aborted) {
      finishCheck("cancelled");
      throw new DOMException("Aborted", "AbortError");
    }
    if (timeout.aborted) {
      finishCheck(request ? "cancelled" : "timeout");
      throw new Error("researchReport.timeout", { cause });
    }
    // 拒收图片或输出不完整不代表连接失败。
    if (
      check.expires &&
      cause instanceof Error &&
      ["researchReport.rejected", "researchReport.invalidResponse"].includes(cause.message)
    )
      throw cause;
    const problem =
      cause instanceof LocalAgentError && cause.reason === "needs-login" ? "agentLogin" : reportAgentProblem(cause);
    finishCheck(problem);
    throw new Error(`researchReport.${problem}`, { cause });
  }
}
