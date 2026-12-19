import type { Settings } from "@/core/service/Settings";
import { externalAiMcpArguments, type ExternalAiMcpLaunch } from "@/sub/SettingsWindow/externalAiCommands";
import { Channel, invoke } from "@tauri-apps/api/core";
import {
  client,
  methods,
  PROTOCOL_VERSION,
  RequestError,
  type AnyMessage,
  type ClientConnection,
  type ContentBlock,
  type McpServer,
  type NewSessionResponse,
  type PromptResponse,
  type RequestPermissionRequest,
  type RequestPermissionResponse,
  type SessionUpdate,
  type StopReason,
  type Stream,
  type ToolCall,
  type UsageUpdate,
} from "@agentclientprotocol/sdk";
import { methods as unstableMethods } from "@agentclientprotocol/sdk/unstable";
import type { UIMessageChunk } from "ai";
import z from "zod";
import type { AIMessageMetadata } from "./AIEngine";

export type LocalAgentId = Settings["aiLocalAgent"];
export const RESEARCH_WORKBENCH_MCP_NAME = "labweave";

export type LocalAgentChoice = { id: string; name: string; description?: string };
/** 程序报上来的斜杠命令（/compact 之类），提示词以「/名字」开头就会被程序当作命令执行 */
export type LocalAgentCommand = { name: string; description: string; hint?: string };
export type LocalAgentSessionControls = {
  modes: LocalAgentChoice[];
  currentMode: string | null;
  models: LocalAgentChoice[];
  currentModel: string | null;
  modelReadOnly?: boolean;
  thoughtLevel?: { configId: string; current: string; options: LocalAgentChoice[] };
  commands: LocalAgentCommand[];
};

/**
 * 看上下文用量的命令，结果放进弹窗，不进对话（2026-11-10 实测）：
 * Claude Code 的 /context 会把整张表记进对话，每跑一次约占 2.3k token，所以复制一份会话在副本里跑，跑完删掉副本；
 * Codex 的 /status 由转接器自己生成，不进对话，副本里又看不到用量，所以直接在原会话里跑。
 */
export const LOCAL_AGENT_CONTEXT_COMMANDS: Partial<Record<LocalAgentId, { name: string; isolated: boolean }>> = {
  claude: { name: "context", isolated: true },
  codex: { name: "status", isolated: false },
};

export type LocalAgentContextCategory = {
  name: string;
  tokens: string;
  percent: number;
  /** 按需加载的工具，没算进已用量 */
  deferred: boolean;
  free: boolean;
};
export type LocalAgentContextTable = { title: string; columns: string[]; rows: string[][] };
export type LocalAgentContextDetails = {
  /** 「**名字:** 值」这样的行：Claude Code 的 Model、Tokens，Codex /status 的每一项 */
  fields: { label: string; value: string }[];
  categories: LocalAgentContextCategory[];
  /** 其余带标题的表格：Memory Files、MCP Tools、Skills… */
  tables: LocalAgentContextTable[];
};

/** 解析 /context、/status 回复的 Markdown（格式见 过程文件/acp-probe 的实测记录）。读不出来的部分留空，由界面退回显示原文。 */
export function parseLocalAgentContext(text: string): LocalAgentContextDetails {
  const details: LocalAgentContextDetails = { fields: [], categories: [], tables: [] };
  const lines = text.split("\n").map((line) => line.trim());
  const cells = (line: string) =>
    line
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  let heading = "";
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    const title = /^#{2,4}\s+(.+)$/.exec(line);
    if (title) {
      heading = title[1];
      continue;
    }
    const field = /^\*\*(.+?):\*\*\s*(.*)$/.exec(line);
    if (field) {
      details.fields.push({ label: field[1], value: field[2].replace(/^`(.*)`$/, "$1") });
      continue;
    }
    if (!line.startsWith("|") || !/^\|[\s:|-]+\|$/.test(lines[index + 1] ?? "")) continue;
    const columns = cells(line);
    const rows: string[][] = [];
    for (index += 2; index < lines.length && lines[index].startsWith("|"); index++) rows.push(cells(lines[index]));
    index--;
    if (columns[0]?.toLowerCase() === "category") {
      details.categories.push(
        ...rows.map(([name = "", tokens = "", percent = ""]) => ({
          name,
          tokens,
          percent: Number.parseFloat(percent) || 0,
          deferred: /\(deferred\)/i.test(name),
          free: /^free space$/i.test(name),
        })),
      );
    } else {
      details.tables.push({ title: heading, columns, rows });
    }
  }
  return details;
}

// SDK 已移除旧 models 的类型和校验，但实测程序仍会返回，退回旧格式时需要自己校验。
const legacyModelsSchema = z
  .object({
    currentModelId: z.string(),
    availableModels: z.array(z.object({ modelId: z.string(), name: z.string(), description: z.string().nullish() })),
  })
  .nullish();
type SessionControlState = {
  controls: LocalAgentSessionControls;
  modeConfigId?: string;
  modelConfigId?: string;
};

export type LocalAgentInfo = {
  id: LocalAgentId;
  name: string;
  /** 现在就能启动时，用户装的那个程序在哪 */
  resolvedPath: string | null;
  hostFound: boolean;
  /** 本体和自带的转接器都在，只差一个够新的 Node（安装包没带 Node 时才会出现） */
  needsNode: boolean;
  loginCommand: string | null;
  homepage: string;
  tested: boolean;
};

export type LocalAgentEvent =
  | { kind: "stdout"; line: string }
  | { kind: "stderr"; line: string }
  | { kind: "exited"; code: number | null };

export type LocalAgentProcess = { handle: number; events: ReadableStream<LocalAgentEvent> };

export type LocalAgentStatus =
  | { kind: "idle" }
  | { kind: "starting" }
  | { kind: "ready"; whiteboardTools: boolean; recovery?: LocalAgentSessionRecovery; chatId?: string }
  | { kind: "needs-login"; agentId: string; loginCommand: string | null }
  | {
      kind: "agent-error";
      agentId: string;
      reason: "not-found" | "spawn-failed" | "exited" | "protocol" | "no-research-folder";
      detail: string;
      stderrTail: string[];
    };

export type LocalAgentPermissionRequest = {
  requestId: string;
  agentId: string;
  title: string;
  toolKind?: string;
  rawInput?: unknown;
  options: RequestPermissionRequest["options"];
};

export class LocalAgentError extends Error {
  constructor(
    readonly reason: Extract<LocalAgentStatus, { kind: "agent-error" }>["reason"] | "needs-login",
    readonly detail = "",
    readonly stderrTail: string[] = [],
  ) {
    super(`local-agent:${reason}`);
  }
}

export function getLocalAgentCatalog(): Promise<LocalAgentInfo[]> {
  return invoke("local_agent_catalog");
}

export async function startLocalAgent(agentId: LocalAgentId, pathOverride?: string): Promise<LocalAgentProcess> {
  const channel = new Channel<LocalAgentEvent>();
  let accepting = true;
  const events = new ReadableStream<LocalAgentEvent>({
    start(controller) {
      // Rust 可以在 invoke 返回句柄前写 Channel，ReadableStream 队列保留这些事件。
      channel.onmessage = (event) => {
        if (!accepting) return;
        controller.enqueue(event);
        if (event.kind === "exited") {
          accepting = false;
          controller.close();
        }
      };
    },
    cancel() {
      accepting = false;
    },
  });
  try {
    const handle = await invoke<number>("local_agent_start", { agentId, pathOverride, onEvent: channel });
    return { handle, events };
  } catch (error) {
    await events.cancel();
    throw error;
  }
}

export function writeLocalAgent(handle: number, line: string): Promise<void> {
  return invoke("local_agent_write", { handle, line });
}

export function stopLocalAgent(handle: number): Promise<void> {
  return invoke("local_agent_stop", { handle });
}

/** 打开终端并运行这个程序的登录命令 */
export function openLocalAgentTerminal(agentId: LocalAgentId): Promise<void> {
  return invoke("local_agent_open_terminal", { agentId });
}

export function createLocalAgentStream(
  handle: number,
  events: ReadableStream<LocalAgentEvent>,
  onExit?: (error: LocalAgentError) => void,
): Stream {
  const reader = events.getReader();
  const stderrTail: string[] = [];
  return {
    readable: new ReadableStream<AnyMessage>({
      async pull(controller) {
        while (true) {
          const { done, value } = await reader.read();
          if (done) {
            controller.close();
            return;
          }
          if (value.kind === "stderr") {
            stderrTail.push(value.line);
            if (stderrTail.length > 200) stderrTail.shift();
          } else if (value.kind === "exited") {
            const error = new LocalAgentError("exited", JSON.stringify({ code: value.code }), [...stderrTail]);
            onExit?.(error);
            if (value.code === 0) controller.close();
            else controller.error(error);
            return;
          } else {
            try {
              const message: unknown = JSON.parse(value.line);
              if (!message || typeof message !== "object" || Array.isArray(message)) {
                throw new LocalAgentError("protocol", "", [...stderrTail]);
              }
              // JSON-RPC 字段和 ACP 参数的校验由 SDK 处理。
              controller.enqueue(message as AnyMessage);
            } catch (error) {
              controller.error(
                error instanceof LocalAgentError
                  ? error
                  : new LocalAgentError("protocol", String(error), [...stderrTail]),
              );
              await reader.cancel();
            }
            return;
          }
        }
      },
      cancel() {
        return reader.cancel();
      },
    }),
    writable: new WritableStream<AnyMessage>({
      write(message) {
        return writeLocalAgent(handle, JSON.stringify(message));
      },
    }),
  };
}

export function buildLocalAgentMcpServers(launch: ExternalAiMcpLaunch): McpServer[] {
  const args = externalAiMcpArguments(launch);
  if (!args) return [];
  return [{ name: RESEARCH_WORKBENCH_MCP_NAME, command: launch.node ?? "node", args, env: [] }];
}

export type LocalAgentConnectionOptions = {
  agent: LocalAgentInfo;
  /** 后台汇报没有人确认工具请求，也不能套用聊天的白板自动授权。 */
  denyPermissions?: boolean;
  /** 汇报制作会话由用户决定每项请求，不沿用聊天的白板授权。 */
  manualPermissions?: boolean;
  onStatus: (status: LocalAgentStatus) => void;
  onControls: (controls: LocalAgentSessionControls) => void;
  onPermissionRequest: (request: LocalAgentPermissionRequest | null) => void;
  onSessionUpdate: (update: SessionUpdate) => void;
};

export type LocalAgentSessionOptions = {
  cwd: string;
  mcpServers: McpServer[];
  previousSessionId?: string;
};
export type LocalAgentSessionRecovery = {
  previousSessionId: string;
  reason: "load-failed" | "not-found" | "unsupported";
};
export type LocalAgentSession = { sessionId: string; loaded: boolean; recovery?: LocalAgentSessionRecovery };

export class LocalAgentConnection {
  private connection!: ClientConnection;
  private supportsLoad = false;
  /** 能连程序在本机开的 HTTP 地址拿白板工具（codex-acp、claude-agent-acp 都能） */
  supportsHttpMcp = false;
  supportsImages = false;
  private sessionId?: string;
  private loading = false;
  private cancelling = false;
  private disposed = false;
  private disposal?: Promise<void>;
  private failure?: LocalAgentError;
  private readonly sessionControls = new Map<string, SessionControlState>();
  private readonly emptySessions = new Set<string>();
  // 不进对话的命令：这些会话的回复交给收集器，不送进聊天界面
  private readonly captures = new Map<string, (update: SessionUpdate) => void>();
  private readonly whiteboardToolCalls = new Set<string>();
  private readonly permissions = new Map<
    string,
    {
      request: LocalAgentPermissionRequest;
      resolve: (response: RequestPermissionResponse) => void;
    }
  >();

  private constructor(private readonly options: LocalAgentConnectionOptions) {}

  static async start(
    stream: Stream,
    options: LocalAgentConnectionOptions,
    signal?: AbortSignal,
  ): Promise<LocalAgentConnection> {
    const instance = new LocalAgentConnection(options);
    instance.connection = client({ name: "labweave" })
      .onNotification(methods.client.session.update, ({ params }) => {
        const capture = instance.captures.get(params.sessionId);
        capture?.(params.update);
        if (params.sessionId !== instance.sessionId || instance.disposed) return;
        if (params.update.sessionUpdate === "config_option_update") {
          instance.readControls(params.update);
          return;
        }
        if (params.update.sessionUpdate === "current_mode_update") {
          const state = instance.sessionControls.get(params.sessionId)!;
          state.controls = { ...state.controls, currentMode: params.update.currentModeId };
          options.onControls(state.controls);
          return;
        }
        if (params.update.sessionUpdate === "available_commands_update") {
          const state = instance.sessionControls.get(params.sessionId)!;
          state.controls = {
            ...state.controls,
            commands: params.update.availableCommands.map((command) => ({
              name: command.name,
              description: command.description ?? "",
              hint: command.input && "hint" in command.input ? String(command.input.hint) : undefined,
            })),
          };
          options.onControls(state.controls);
          return;
        }
        if (instance.loading || capture) return;
        instance.noteToolCall(params.update);
        options.onSessionUpdate(params.update);
      })
      .onRequest(methods.client.session.requestPermission, ({ params, signal }) =>
        instance.requestPermission(params, signal),
      )
      .connect(stream);
    const abort = () => {
      void instance.dispose().catch((error) => instance.reportError(error));
    };
    signal?.addEventListener("abort", abort, { once: true });
    instance.connection.signal.addEventListener(
      "abort",
      () => {
        signal?.removeEventListener("abort", abort);
        instance.cancelPermissions();
        if (!instance.disposed) instance.reportError(instance.connection.signal.reason, "exited");
      },
      { once: true },
    );
    if (signal?.aborted) abort();
    try {
      const response = await instance.connection.agent.request(methods.agent.initialize, {
        protocolVersion: PROTOCOL_VERSION,
        clientCapabilities: {},
        clientInfo: { name: "labweave", version: "1" },
      });
      if (response.protocolVersion !== PROTOCOL_VERSION) throw new LocalAgentError("protocol");
      instance.supportsLoad = response.agentCapabilities?.loadSession === true;
      instance.supportsHttpMcp = response.agentCapabilities?.mcpCapabilities?.http === true;
      instance.supportsImages = response.agentCapabilities?.promptCapabilities?.image === true;
      return instance;
    } catch (error) {
      if (instance.disposed) throw error;
      const failure = instance.reportError(error);
      await instance.dispose();
      throw failure;
    }
  }

  // 模式和模型照两个 VS Code 插件的做法，沿用程序自己配置里的默认值，开会话时不替用户切换。
  async openSession({ cwd, mcpServers, previousSessionId }: LocalAgentSessionOptions): Promise<LocalAgentSession> {
    try {
      let loaded = false;
      let recovery: LocalAgentSessionRecovery | undefined;
      if (previousSessionId && !this.supportsLoad) recovery = { previousSessionId, reason: "unsupported" };
      if (previousSessionId && this.supportsLoad) {
        this.activateSession(previousSessionId);
        this.loading = true;
        let response: Partial<NewSessionResponse> | null | undefined;
        try {
          response = await this.connection.agent.request(methods.agent.session.load, {
            sessionId: previousSessionId,
            cwd,
            mcpServers,
          });
          loaded = true;
          this.emptySessions.delete(previousSessionId);
        } catch (error) {
          // load 失败允许重建，但认证或断连错误不能伪装成可恢复的历史丢失。
          if (this.disposed || this.connection.signal.aborted || isAuthRequired(error)) throw error;
          recovery = {
            previousSessionId,
            reason: error instanceof RequestError && error.code === -32002 ? "not-found" : "load-failed",
          };
        } finally {
          this.loading = false;
        }
        if (loaded) this.readControls(response ?? {});
      }
      if (this.disposed) throw new LocalAgentError("exited");
      if (!loaded) {
        const response = await this.connection.agent.request(methods.agent.session.new, { cwd, mcpServers });
        if (this.disposed) throw new LocalAgentError("exited");
        this.emptySessions.add(response.sessionId);
        this.activateSession(response.sessionId);
        this.readControls(response);
      }
      return { sessionId: this.sessionId!, loaded, ...(recovery ? { recovery } : {}) };
    } catch (error) {
      throw this.reportError(error);
    }
  }

  activateSession(sessionId: string): void {
    this.sessionId = sessionId;
    if (!this.sessionControls.has(sessionId))
      this.sessionControls.set(sessionId, {
        controls: { modes: [], currentMode: null, models: [], currentModel: null, commands: [] },
      });
    this.options.onControls(this.sessionControls.get(sessionId)!.controls);
  }

  private readControls(response: Partial<NewSessionResponse>, sessionId = this.sessionId!): void {
    const state = this.sessionControls.get(sessionId)!;
    if (response.configOptions != null) {
      const mode = response.configOptions.find((option) => option.category === "mode" && option.type === "select");
      const model = response.configOptions.find((option) => option.category === "model" && option.type === "select");
      const thought = response.configOptions.find(
        (option) => option.category === "thought_level" && option.type === "select",
      );
      const choices = (option: typeof mode): LocalAgentChoice[] =>
        option?.type === "select"
          ? option.options
              .flatMap((item) => ("group" in item ? item.options : [item]))
              .map((item) => ({ id: item.value, name: item.name, description: item.description ?? undefined }))
          : [];
      state.modeConfigId = mode?.id;
      state.modelConfigId = model?.id;
      state.controls = {
        modes: choices(mode),
        currentMode: mode?.type === "select" ? mode.currentValue : null,
        models: choices(model),
        currentModel: model?.type === "select" ? model.currentValue : null,
        // 强度随模型变化，新的配置没有这个选项时不能沿用上一个模型的档位。
        thoughtLevel:
          thought?.type === "select"
            ? { configId: thought.id, current: thought.currentValue, options: choices(thought) }
            : undefined,
        commands: state.controls.commands,
      };
    } else {
      if (response.modes != null) {
        state.modeConfigId = undefined;
        state.controls = {
          ...state.controls,
          modes: response.modes.availableModes.map((mode) => ({
            id: mode.id,
            name: mode.name,
            description: mode.description ?? undefined,
          })),
          currentMode: response.modes.currentModeId,
        };
      }
      // 可选字段格式不对就当没有，不能因此让整个会话起不来。
      const models = legacyModelsSchema.safeParse("models" in response ? response.models : undefined).data;
      if (models != null) {
        state.modelConfigId = undefined;
        state.controls = {
          ...state.controls,
          models: models.availableModels.map((model) => ({
            id: model.modelId,
            name: model.name,
            description: model.description ?? undefined,
          })),
          currentModel: models.currentModelId,
          modelReadOnly: true,
          thoughtLevel: undefined,
        };
      }
    }
    if (sessionId === this.sessionId) this.options.onControls(state.controls);
  }

  async setMode(id: string): Promise<void> {
    await this.setControl("mode", id);
  }

  async setModel(id: string): Promise<void> {
    await this.setControl("model", id);
  }

  async setThoughtLevel(id: string): Promise<void> {
    await this.setControl("thoughtLevel", id);
  }

  private async setControl(kind: "mode" | "model" | "thoughtLevel", id: string): Promise<void> {
    const sessionId = this.sessionId;
    const state = sessionId ? this.sessionControls.get(sessionId) : undefined;
    if (!sessionId || !state || this.disposed) throw new LocalAgentError("protocol");
    const { thoughtLevel } = state.controls;
    const { configId, choices } = {
      mode: { configId: state.modeConfigId, choices: state.controls.modes },
      model: { configId: state.modelConfigId, choices: state.controls.models },
      thoughtLevel: { configId: thoughtLevel?.configId, choices: thoughtLevel?.options },
    }[kind];
    if (!choices?.some((choice) => choice.id === id) || (kind !== "mode" && !configId))
      throw new LocalAgentError("protocol");
    try {
      const response: Partial<NewSessionResponse> | null = configId
        ? await this.connection.agent.request(methods.agent.session.setConfigOption, { sessionId, configId, value: id })
        : await this.connection.agent.request(methods.agent.session.setMode, { sessionId, modeId: id });
      if (response?.configOptions != null) {
        this.readControls(response, sessionId);
      } else {
        if (kind === "thoughtLevel") {
          if (state.controls.thoughtLevel !== thoughtLevel || !thoughtLevel) return;
          state.controls = { ...state.controls, thoughtLevel: { ...thoughtLevel, current: id } };
        } else {
          state.controls = { ...state.controls, [kind === "mode" ? "currentMode" : "currentModel"]: id };
        }
        if (sessionId === this.sessionId) this.options.onControls(state.controls);
      }
    } catch (error) {
      // 切换失败不影响会话本身，交给调用方提示；打开会话时的失败由 openSession 统一报告。
      if (this.connection.signal.aborted || isAuthRequired(error)) throw this.reportError(error);
      throw error instanceof LocalAgentError ? error : new LocalAgentError("protocol", String(error));
    }
  }

  async prompt(blocks: ContentBlock[], signal?: AbortSignal, sessionId = this.sessionId): Promise<PromptResponse> {
    if (signal?.aborted) return { stopReason: "cancelled" };
    if (!sessionId || this.disposed) throw new LocalAgentError("protocol");
    this.activateSession(sessionId);
    this.emptySessions.delete(sessionId);
    this.cancelling = false;
    const abort = () => {
      void this.cancel().catch((error) => {
        this.connection.close(this.reportError(error));
      });
    };
    signal?.addEventListener("abort", abort, { once: true });
    try {
      return await this.connection.agent.request(methods.agent.session.prompt, {
        sessionId: this.sessionId,
        prompt: blocks,
      });
    } catch (error) {
      if (this.disposed) throw error;
      throw this.reportError(error);
    } finally {
      signal?.removeEventListener("abort", abort);
      this.cancelPermissions();
      this.whiteboardToolCalls.clear();
    }
  }

  /**
   * 跑一条看状态的命令，把回复的文字交回来，不送进聊天界面。
   * isolated 时在复制出来的副本里跑，跑完删掉副本（删掉后副本的程序进程也会退出），原会话一点不变。
   */
  async runQuietCommand(
    command: string,
    { cwd, mcpServers, isolated }: { cwd: string; mcpServers: McpServer[]; isolated: boolean },
  ): Promise<string> {
    const mainId = this.sessionId;
    if (!mainId || this.disposed) throw new LocalAgentError("protocol");
    try {
      if (!isolated) return await this.captureCommand(mainId, command);
      const scratchId = await this.openScratchSession(mainId, cwd, mcpServers);
      try {
        return await this.captureCommand(scratchId, command);
      } finally {
        await this.deleteSession(scratchId);
      }
    } catch (error) {
      // 和切换模式一样：失败不影响会话本身，交给调用方提示；断连和登录问题照常报告
      if (this.connection.signal.aborted || isAuthRequired(error)) throw this.reportError(error);
      throw error instanceof LocalAgentError ? error : new LocalAgentError("protocol", String(error));
    }
  }

  private async openScratchSession(mainId: string, cwd: string, mcpServers: McpServer[]): Promise<string> {
    let response: Partial<NewSessionResponse> & { sessionId: string };
    try {
      // 复制会话在协议里还是试验功能，常量只在 unstable 入口里；两个程序都声明了 sessionCapabilities.fork
      response = await this.connection.agent.request(unstableMethods.agent.session.fork, {
        sessionId: mainId,
        cwd,
        mcpServers,
      });
    } catch (error) {
      // 还没发过消息的会话，程序没建记录，复制不了。这时上下文只有系统提示、工具这些固定部分，新开一个会话数字一样。
      if (
        this.disposed ||
        this.connection.signal.aborted ||
        !(error instanceof RequestError && error.code === -32002 && this.emptySessions.has(mainId))
      )
        throw error;
      response = await this.connection.agent.request(methods.agent.session.new, { cwd, mcpServers });
    }
    // 副本用的是程序默认模型；用户在面板里换过模型时，上下文上限跟着模型走，要换成一样的
    const wanted = this.sessionControls.get(mainId)?.controls.currentModel;
    const model = response.configOptions?.find((option) => option.category === "model" && option.type === "select");
    if (wanted && model?.type === "select" && model.currentValue !== wanted) {
      try {
        await this.connection.agent.request(methods.agent.session.setConfigOption, {
          sessionId: response.sessionId,
          configId: model.id,
          value: wanted,
        });
      } catch (error) {
        await this.deleteSession(response.sessionId);
        throw error;
      }
    }
    return response.sessionId;
  }

  private async captureCommand(sessionId: string, command: string): Promise<string> {
    let firstMessage: string | undefined;
    let text = "";
    this.captures.set(sessionId, (update) => {
      if (update.sessionUpdate !== "agent_message_chunk" || update.content.type !== "text") return;
      // Claude Code 会换个 messageId 把同一段结果再发一遍，只要第一条
      firstMessage ??= update.messageId ?? "";
      if ((update.messageId ?? "") === firstMessage) text += update.content.text;
    });
    try {
      await this.connection.agent.request(methods.agent.session.prompt, {
        sessionId,
        prompt: [{ type: "text", text: `/${command}` }],
      });
    } finally {
      this.captures.delete(sessionId);
    }
    return text;
  }

  private async deleteSession(sessionId: string): Promise<void> {
    try {
      await this.connection.agent.request(methods.agent.session.delete, { sessionId });
    } catch (error) {
      // 协议规定「找不到」也算删掉了
      if (!(error instanceof RequestError && error.code === -32002)) throw error;
    }
  }

  // Codex 的权限请求不带 _meta，要按 toolCallId 找回这次调用开头的 tool_call 来认白板工具。
  private noteToolCall(update: SessionUpdate): void {
    if (
      (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") &&
      isWhiteboardToolCall(update)
    )
      this.whiteboardToolCalls.add(update.toolCallId);
  }

  async cancel(): Promise<void> {
    this.cancelling = true;
    this.cancelPermissions();
    // 先让权限处理器交回 cancelled，再把 cancel 排入 SDK 的发送队列。
    await Promise.resolve();
    if (this.sessionId && !this.connection.signal.aborted) {
      await this.connection.agent.notify(methods.agent.session.cancel, { sessionId: this.sessionId });
    }
  }

  private requestPermission(
    request: RequestPermissionRequest,
    signal: AbortSignal,
  ): Promise<RequestPermissionResponse> {
    const cancelled: RequestPermissionResponse = { outcome: { outcome: "cancelled" } };
    if (
      this.options.denyPermissions ||
      this.disposed ||
      this.cancelling ||
      signal.aborted ||
      request.sessionId !== this.sessionId
    )
      return Promise.resolve(cancelled);
    const whiteboard =
      isWhiteboardToolCall(request.toolCall) || this.whiteboardToolCalls.has(request.toolCall.toolCallId);
    if (whiteboard && !this.options.manualPermissions) {
      const kinds = ["allow_once", "allow_always"];
      const option = kinds.map((kind) => request.options.find((option) => option.kind === kind)).find(Boolean);
      return Promise.resolve(option ? { outcome: { outcome: "selected", optionId: option.optionId } } : cancelled);
    }
    const requestId = crypto.randomUUID();
    return new Promise<RequestPermissionResponse>((resolve) => {
      const abort = () => this.respondPermission(requestId, null);
      this.permissions.set(requestId, {
        request: {
          requestId,
          agentId: this.options.agent.id,
          title: request.toolCall.title ?? "",
          toolKind: request.toolCall.kind ?? undefined,
          rawInput: request.toolCall.rawInput,
          options: request.options,
        },
        resolve: (response) => {
          signal.removeEventListener("abort", abort);
          resolve(response);
        },
      });
      signal.addEventListener("abort", abort, { once: true });
      if (this.permissions.size === 1) this.options.onPermissionRequest(this.permissions.get(requestId)!.request);
    });
  }

  respondPermission(requestId: string, optionId: string | null): void {
    const pending = this.permissions.get(requestId);
    if (!pending || (optionId !== null && !pending.request.options.some((option) => option.optionId === optionId)))
      return;
    const visible = this.permissions.keys().next().value === requestId;
    this.permissions.delete(requestId);
    pending.resolve({ outcome: optionId === null ? { outcome: "cancelled" } : { outcome: "selected", optionId } });
    if (visible) {
      this.options.onPermissionRequest(null);
      const next = this.permissions.values().next().value;
      if (next) this.options.onPermissionRequest(next.request);
    }
  }

  private cancelPermissions(): void {
    const pending = [...this.permissions.values()];
    this.permissions.clear();
    for (const permission of pending) permission.resolve({ outcome: { outcome: "cancelled" } });
    if (pending.length) this.options.onPermissionRequest(null);
  }

  private reportError(error: unknown, reason: LocalAgentError["reason"] = "protocol"): LocalAgentError {
    if (this.failure && (error === this.failure || (this.connection.signal.aborted && reason !== "exited")))
      return this.failure;
    const failure =
      error instanceof LocalAgentError
        ? error
        : new LocalAgentError(isAuthRequired(error) ? "needs-login" : reason, String(error));
    this.failure = failure;
    this.options.onStatus(
      failure.reason === "needs-login"
        ? { kind: "needs-login", agentId: this.options.agent.id, loginCommand: this.options.agent.loginCommand }
        : {
            kind: "agent-error",
            agentId: this.options.agent.id,
            reason: failure.reason,
            detail: failure.detail,
            stderrTail: failure.stderrTail,
          },
    );
    return failure;
  }

  dispose(): Promise<void> {
    this.disposal ??= (async () => {
      this.disposed = true;
      try {
        await this.cancel();
      } finally {
        this.connection.close();
        await this.connection.closed;
      }
    })();
    return this.disposal;
  }
}

function isAuthRequired(error: unknown): boolean {
  return (
    (error instanceof RequestError && error.code === -32000) ||
    /auth[_ -]required|authentication required/i.test(String(error))
  );
}

/** 程序只在整段提示词以 `/` 开头时才当命令执行（2026-11-09 用 /context、/status 实测），所以命令要单独发 */
export function isLocalAgentCommand(text: string): boolean {
  return /^\/\S/.test(text.trim());
}

const CLAUDE_WHITEBOARD_TOOL = /^mcp__labweave__[A-Za-z0-9_]+$/;
const CODEX_WHITEBOARD_TOOL = /^mcp\.labweave\.[A-Za-z0-9_]+$/;

// 只认转接器自己填的固定字段（2026-11-09 用真实 Codex、Claude Code 数据核对过）：
// Claude 是 _meta.claudeCode.toolName；Codex 是 _meta.is_mcp_tool_call 加点分隔的标题。
// 标题单独不能作数：Codex 跑一条同名终端命令，标题和白板工具一字不差。rawInput 由 AI 填，一律不看。
export function isWhiteboardToolCall(toolCall: { title?: string | null; _meta?: { [key: string]: unknown } | null }) {
  const meta = toolCall._meta;
  if (!meta) return false;
  if (meta.claudeCode !== undefined) {
    const claudeCode = meta.claudeCode as { toolName?: unknown } | null;
    return typeof claudeCode?.toolName === "string" && CLAUDE_WHITEBOARD_TOOL.test(claudeCode.toolName);
  }
  return (
    meta.is_mcp_tool_call === true && typeof toolCall.title === "string" && CODEX_WHITEBOARD_TOOL.test(toolCall.title)
  );
}

export type SessionUpdateState = {
  readonly messageId: string;
  readonly nextPartId: number;
  readonly activePart?: { readonly kind: "text" | "reasoning"; readonly id: string };
  // 同一轮里程序可能先后发好几条消息（messageId 不同），每条单独成段，不首尾粘在一起
  readonly lastMessage?: { readonly id: string; readonly text: string; readonly duplicate: boolean };
  readonly toolCalls: Readonly<Record<string, ToolCall>>;
  // ACP 的 used/size 是上下文占用量，不能冒充 API 的 inputTokens/outputTokens。
  readonly metadata: Readonly<AIMessageMetadata & { localAgentUsage?: UsageUpdate }>;
};
export type MappedSessionUpdate = { chunks: UIMessageChunk[]; state: SessionUpdateState };

export function createSessionUpdateState(messageId: string): SessionUpdateState {
  return { messageId, nextPartId: 0, toolCalls: {}, metadata: {} };
}

function endPart(state: SessionUpdateState): MappedSessionUpdate {
  return {
    chunks: state.activePart ? [{ type: `${state.activePart.kind}-end`, id: state.activePart.id }] : [],
    state: { ...state, activePart: undefined },
  };
}

export function mapSessionUpdate(update: SessionUpdate, state: SessionUpdateState): MappedSessionUpdate {
  if (update.sessionUpdate === "agent_message_chunk" || update.sessionUpdate === "agent_thought_chunk") {
    if (update.content.type !== "text") return { chunks: [], state };
    const kind = update.sessionUpdate === "agent_message_chunk" ? "text" : "reasoning";
    let current = state;
    let startsMessage = false;
    if (kind === "text" && update.messageId) {
      const last = state.lastMessage;
      if (last?.id === update.messageId) {
        if (last.duplicate) return { chunks: [], state };
        current = { ...state, lastMessage: { ...last, text: last.text + update.content.text } };
      } else {
        // Claude Code 的本地命令（如 /context）会把同一段结果换个 messageId 再发一遍（2026-11-09 实测），一字不差的第二条不显示
        const duplicate =
          last !== undefined && last.text.trim() !== "" && last.text.trim() === update.content.text.trim();
        current = { ...state, lastMessage: { id: update.messageId, text: update.content.text, duplicate } };
        if (duplicate) return { chunks: [], state: current };
        startsMessage = last !== undefined;
      }
    }
    const result =
      current.activePart?.kind === kind && !startsMessage
        ? { chunks: [] as UIMessageChunk[], state: current }
        : endPart(current);
    if (!result.state.activePart) {
      const id = `${current.messageId}:${current.nextPartId}`;
      result.chunks.push({ type: `${kind}-start`, id });
      result.state = { ...result.state, nextPartId: current.nextPartId + 1, activePart: { kind, id } };
    }
    result.chunks.push({ type: `${kind}-delta`, id: result.state.activePart!.id, delta: update.content.text });
    return result;
  }
  if (update.sessionUpdate === "tool_call" || update.sessionUpdate === "tool_call_update") {
    const result = endPart(state);
    const previous = state.toolCalls[update.toolCallId];
    const supplied = Object.fromEntries(Object.entries(update).filter(([, value]) => value != null));
    const tool = { ...(previous ?? { title: update.toolCallId }), ...supplied } as ToolCall;
    result.state = { ...result.state, toolCalls: { ...state.toolCalls, [tool.toolCallId]: tool } };
    if (!previous)
      result.chunks.push({
        type: "tool-input-available",
        toolCallId: tool.toolCallId,
        toolName: tool.title,
        input: tool.rawInput ?? {},
        dynamic: true,
      });
    if (tool.status !== previous?.status && tool.status === "completed") {
      result.chunks.push({
        type: "tool-output-available",
        toolCallId: tool.toolCallId,
        output: tool.rawOutput ?? tool.content ?? null,
        dynamic: true,
      });
    } else if (tool.status !== previous?.status && tool.status === "failed") {
      const output = tool.rawOutput ?? tool.content;
      result.chunks.push({
        type: "tool-output-error",
        toolCallId: tool.toolCallId,
        errorText: typeof output === "string" ? output : output ? JSON.stringify(output) : "local-agent:protocol",
        dynamic: true,
      });
    }
    return result;
  }
  if (update.sessionUpdate === "usage_update") {
    const usage: UsageUpdate = {
      used: update.used,
      size: update.size,
      ...(update.cost == null ? {} : { cost: update.cost }),
    };
    const metadata = { ...state.metadata, localAgentUsage: usage };
    return { chunks: [{ type: "message-metadata", messageMetadata: metadata }], state: { ...state, metadata } };
  }
  return { chunks: [], state };
}

export function finishSessionUpdate(state: SessionUpdateState, stopReason: StopReason): MappedSessionUpdate {
  const result = endPart(state);
  result.chunks.push(
    stopReason === "cancelled"
      ? { type: "abort" }
      : {
          type: "finish",
          finishReason: stopReason === "max_tokens" ? "length" : stopReason === "refusal" ? "content-filter" : "stop",
          messageMetadata: state.metadata,
        },
  );
  return result;
}
