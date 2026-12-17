import type { Project } from "@/core/Project";
import { displayWorkspaceName } from "@/components/ui/file-name";
import { ResearchFolder } from "@/core/research/ResearchFolder";
import { formatReadingContext } from "@/core/research/ReadingContext";
import type { ExternalAiMcpLaunch } from "@/sub/SettingsWindow/externalAiCommands";
import type { ContentBlock, McpServer, SessionUpdate } from "@agentclientprotocol/sdk";
import { invoke } from "@tauri-apps/api/core";
import type { ChatTransport, UIMessage, UIMessageChunk } from "ai";
import { AIChatSessionStore, getAIChatProjectKey, getStoredLocalAgentSession } from "./AIChatSessionStore";
import { RESEARCH_ASSISTANT_GUIDE, type AIMessageMetadata } from "./AIEngine";
import type { AIObjectReferenceRegistry } from "./AIObjectReferenceRegistry";
import { openLocalAgentWhiteboardTools, type LocalAgentWhiteboardTools } from "./LocalAgentMcpHost";
import { isFolderChatProject } from "@/core/research/FolderChatProject";
import {
  buildResearchContext,
  buildWhiteboardMarkdown,
  DEFAULT_RESEARCH_CONTEXT_CHARS,
  truncateToBudget,
} from "./ResearchContext";
import {
  buildLocalAgentMcpServers,
  createLocalAgentStream,
  createSessionUpdateState,
  finishSessionUpdate,
  getLocalAgentCatalog,
  isLocalAgentCommand,
  LOCAL_AGENT_CONTEXT_COMMANDS,
  LocalAgentConnection,
  LocalAgentError,
  mapSessionUpdate,
  startLocalAgent,
  stopLocalAgent,
  type LocalAgentId,
  type LocalAgentPermissionRequest,
  type LocalAgentSession,
  type LocalAgentSessionControls,
  type LocalAgentStatus,
} from "./LocalAgent";

export type {
  LocalAgentChoice,
  LocalAgentPermissionRequest,
  LocalAgentSessionControls,
  LocalAgentStatus,
} from "./LocalAgent";

export type LocalAgentTransportOptions = {
  /** 这段对话归谁：聊天记录按它存 */
  project: Project;
  references: AIObjectReferenceRegistry;
  /** 每条消息现取用户正在看的白板；不传时读写的就是 project 这一块（研究文件夹的对话没有白板） */
  board?: () => Project | undefined;
  agentId: LocalAgentId;
  pathOverride?: string;
};

export type LocalAgentPromptContext = {
  firstPrompt: boolean;
  workspace?: string;
  /**
   * board：程序自己开的地址，工具直接作用于这块白板；workspace：开发版的命令行，工具要填 workspace；
   * none：没有白板工具（草稿、程序连不上）。不填按 workspace 有没有来定（老的调用方式）
   */
  tools?: "board" | "workspace" | "none";
  /** 没开白板，对话归研究文件夹 */
  noBoard?: boolean;
  /** 现在这块白板的名字。对话能跨着几块白板聊时每条消息都带上 */
  boardName?: string;
  researchContext?: string;
  readingContext?: string;
  recentHistory?: string;
  /** 上一条消息之后白板改过：有工具时只提醒一句，没工具时是新的白板文字版 */
  boardUpdate?: string;
};

function describeWorkspace(context: LocalAgentPromptContext): string {
  if (context.noBoard)
    return "现在没有打开白板，这段对话归研究文件夹，白板工具用不了。用户正在读的文档见 <reading-context>；需要时直接读研究文件夹里的文件。";
  const tools = context.tools ?? (context.workspace ? "workspace" : "none");
  const name = context.boardName ? `用户现在看的白板是「${context.boardName}」。` : "";
  if (tools === "board") return `${name}labweave 的白板工具直接作用于用户正在看的这块白板，不用填 workspace。`;
  if (tools === "workspace" && context.workspace)
    return `${name}当前工作区相对研究文件夹的路径：${JSON.stringify(context.workspace)}。调用白板工具时 workspace 填这个路径。`;
  return `${name}白板工具现在用不了（白板还没保存，或这个程序连不上），只能根据下面的白板文字版回答。`;
}

function messageText(message: UIMessage<AIMessageMetadata>): string {
  return message.parts
    .filter((part) => part.type === "text")
    .map((part) => part.text)
    .join("\n");
}

export function buildLocalAgentPrompt(
  message: UIMessage<AIMessageMetadata>,
  context: LocalAgentPromptContext,
): ContentBlock[] {
  const text = messageText(message);
  // 前面拼了工作区说明，程序就把命令当普通文字交给模型
  if (isLocalAgentCommand(text)) return [{ type: "text", text: text.trim() }];
  const guide = context.noBoard
    ? RESEARCH_ASSISTANT_GUIDE
    : `${RESEARCH_ASSISTANT_GUIDE}\n需要更细的信息时可以调用工具查看白板对象；提到 n1、e1 这样的对象引用时用反引号包裹，方便用户点击定位。可以通过 labweave 的工具修改白板，改之前先说明要做什么。`;
  return [
    {
      type: "text",
      text: [
        ...(context.firstPrompt ? [guide] : []),
        describeWorkspace(context),
        context.boardUpdate ? `<board-changed>\n${context.boardUpdate}\n</board-changed>` : "",
        context.readingContext,
        ...(context.firstPrompt
          ? [
              context.researchContext,
              context.recentHistory ? `<recent-history>\n${context.recentHistory}\n</recent-history>` : "",
            ]
          : []),
        text,
      ]
        .filter(Boolean)
        .join("\n\n"),
    },
  ];
}

export function formatLocalAgentHistory(messages: UIMessage<AIMessageMetadata>[]): string {
  return messages
    .slice(-20)
    .flatMap((message) => {
      const text = message.parts
        .filter((part) => part.type === "text")
        .map((part) => part.text)
        .join("\n");
      return text ? [`${message.role}: ${text}`] : [];
    })
    .join("\n")
    .slice(-6000);
}

type SendOptions = Parameters<ChatTransport<UIMessage<AIMessageMetadata>>["sendMessages"]>[0];
type ChatSession = LocalAgentSession & {
  firstPrompt: boolean;
  /** 还没往程序里发过消息（见 AIChatSessionStore 里同名的标记） */
  unused: boolean;
  cwd: string;
  mcpServers: McpServer[];
  /** 上一次发给程序时白板的文字版，用来看这之后白板改没改 */
  boardText?: string;
  /** 上一次发给程序时是哪块白板，用来看用户换没换白板 */
  board?: WeakRef<Project>;
};
/** 看上下文用量的命令和它原样的回复（Markdown），由界面解析成弹窗 */
export type LocalAgentContextReport = { command: string; text: string };

export class LocalAgentTransport implements ChatTransport<UIMessage<AIMessageMetadata>> {
  private readonly lifetime = new AbortController();
  private readonly statusListeners = new Set<(status: LocalAgentStatus) => void>();
  private readonly permissionListeners = new Set<(request: LocalAgentPermissionRequest | null) => void>();
  private readonly controlsListeners = new Set<(controls: LocalAgentSessionControls) => void>();
  private controls: LocalAgentSessionControls = {
    modes: [],
    currentMode: null,
    models: [],
    currentModel: null,
    commands: [],
  };
  private status: LocalAgentStatus = { kind: "idle" };
  private permission: LocalAgentPermissionRequest | null = null;
  private connection?: LocalAgentConnection;
  private handle?: number;
  private readonly sessions = new Map<string, ChatSession>();
  private processExit?: LocalAgentError;
  private turn: Promise<void> = Promise.resolve();
  private disposal?: Promise<void>;
  private update?: (update: SessionUpdate) => void;
  private whiteboardTools?: LocalAgentWhiteboardTools;
  // 正在进行的这一轮用的白板：这一轮里程序调白板工具都落在它上面，用户中途切到别的标签页也不换
  private turnBoard?: Project;

  constructor(private readonly options: LocalAgentTransportOptions) {}

  private currentBoard(): Project | undefined {
    if (this.options.board) return this.options.board();
    return isFolderChatProject(this.options.project) ? undefined : this.options.project;
  }

  prepareSession(chatId: string): Promise<void> {
    const ready = this.turn.then(async () => {
      this.lifetime.signal.throwIfAborted();
      const root = ResearchFolder.getRoot();
      if (!root) throw new LocalAgentError("no-research-folder");
      await this.ensureConnection(root, chatId);
    });
    this.turn = ready.catch((error) => {
      this.reportError(error);
    });
    return ready;
  }

  acknowledgeRecovery(chatId: string): Promise<void> {
    const acknowledged = this.turn.then(async () => {
      this.lifetime.signal.throwIfAborted();
      const projectKey = getAIChatProjectKey(this.options.project);
      const stored = await AIChatSessionStore.loadSession(projectKey, chatId);
      const binding = getStoredLocalAgentSession(stored, this.options.agentId);
      if (!binding?.recovery) return;
      await AIChatSessionStore.setLocalAgentSession(
        projectKey,
        chatId,
        { ...binding, recovery: undefined },
        this.lifetime.signal,
      );
      const session = this.sessions.get(chatId);
      if (session) delete session.recovery;
      if (this.status.kind === "ready" && this.status.chatId === chatId)
        this.setStatus({ ...this.status, recovery: undefined });
    });
    // The caller displays a failed acknowledgement; keep later turns usable.
    this.turn = acknowledged.then(
      () => undefined,
      () => undefined,
    );
    return acknowledged;
  }

  /**
   * 看上下文用量：Claude Code 跑 /context，Codex 跑 /status，结果交给弹窗，不进对话。
   * 和发消息排在同一个队列里，不会和正在进行的回答抢同一个会话。没有这类命令的程序返回 null。
   */
  inspectContext(chatId: string): Promise<LocalAgentContextReport | null> {
    const command = LOCAL_AGENT_CONTEXT_COMMANDS[this.options.agentId];
    if (!command) return Promise.resolve(null);
    const report = this.turn.then(async () => {
      this.lifetime.signal.throwIfAborted();
      const root = ResearchFolder.getRoot();
      if (!root) throw new LocalAgentError("no-research-folder");
      const session = await this.ensureConnection(root, chatId);
      const text = await this.connection!.runQuietCommand(command.name, {
        cwd: session.cwd,
        mcpServers: session.mcpServers,
        isolated: command.isolated,
      });
      return { command: command.name, text };
    });
    // 失败交给弹窗显示；队列本身接着往下走
    this.turn = report.then(
      () => undefined,
      () => undefined,
    );
    return report;
  }

  async sendMessages(options: SendOptions): Promise<ReadableStream<UIMessageChunk>> {
    const readingContext = formatReadingContext();
    const abort = new AbortController();
    const signal = AbortSignal.any([
      this.lifetime.signal,
      abort.signal,
      ...(options.abortSignal ? [options.abortSignal] : []),
    ]);
    let cancelled = false;
    return new ReadableStream<UIMessageChunk>({
      start: (controller) => {
        this.turn = this.turn.then(async () => {
          const emit = (chunk: UIMessageChunk) => {
            if (!cancelled) controller.enqueue(chunk);
          };
          try {
            await this.runTurn(options, signal, emit, readingContext);
          } finally {
            if (!cancelled) controller.close();
          }
        });
      },
      cancel() {
        cancelled = true;
        abort.abort();
      },
    });
  }

  private async runTurn(
    options: SendOptions,
    signal: AbortSignal,
    emit: (chunk: UIMessageChunk) => void,
    readingContext: string,
  ): Promise<void> {
    if (this.status.kind === "agent-error" || this.status.kind === "needs-login") this.setStatus({ kind: "idle" });
    let state = createSessionUpdateState(crypto.randomUUID());
    emit({ type: "start", messageId: state.messageId });
    try {
      signal.throwIfAborted();
      const root = ResearchFolder.getRoot();
      if (!root) throw new LocalAgentError("no-research-folder");
      const messageIndex = options.messages.findLastIndex((message) => message.role === "user");
      if (messageIndex < 0) throw new LocalAgentError("protocol");
      // 这一轮用哪块白板在这里定下来，之后用户切到别的标签页也不换
      const board = this.currentBoard();
      this.turnBoard = board;
      if (board) await board.aiEngine.prepareProjectReferences(board);
      const session = await this.ensureConnection(root, options.chatId);
      signal.throwIfAborted();
      const message = options.messages[messageIndex];
      // 命令单独发，白板说明和历史留给下一条普通消息
      const command = isLocalAgentCommand(messageText(message));
      const firstPrompt = session.firstPrompt && !command;
      const noBoard = board === undefined;
      const server = session.mcpServers[0];
      const tools = !server
        ? "none"
        : !("type" in server && server.type === "http")
          ? "workspace"
          : board?.canonicalProjectPath
            ? "board"
            : "none";
      const boardText = command || !board ? undefined : buildWhiteboardMarkdown(board);
      const boardName = board ? displayWorkspaceName(board.title) : undefined;
      // 换了一块白板和同一块白板改过是两回事：换了要说清前面讲的不是这一块
      const switched = !firstPrompt && boardText !== undefined && session.board?.deref() !== board;
      const boardChanged = !firstPrompt && boardText !== undefined && boardText !== session.boardText;
      const switchNote = `用户换了一块白板，现在看的是「${boardName}」。前面对话里讲的白板内容和 n1、e1 这类引用不是这一块的。`;
      const blocks = buildLocalAgentPrompt(message, {
        firstPrompt,
        readingContext,
        noBoard,
        tools,
        boardName: this.options.board ? boardName : undefined,
        workspace: board?.uri.scheme === "file" ? ResearchFolder.toRelative(board.uri.fsPath) : undefined,
        researchContext: firstPrompt ? await buildResearchContext(board ?? this.options.project) : undefined,
        recentHistory:
          firstPrompt && !session.loaded ? formatLocalAgentHistory(options.messages.slice(0, messageIndex)) : undefined,
        boardUpdate:
          switched || boardChanged
            ? [
                switched ? switchNote : "",
                tools === "none"
                  ? truncateToBudget(boardText || "（白板现在是空的）", DEFAULT_RESEARCH_CONTEXT_CHARS)
                  : switched
                    ? "需要时先用 dump_workspace 看这一块的内容。"
                    : "白板在上一条消息之后改过，需要时先用 dump_workspace 看最新内容。",
              ]
                .filter(Boolean)
                .join("\n")
            : undefined,
      });
      if (!command) {
        session.boardText = boardText;
        session.board = board ? new WeakRef(board) : undefined;
      }
      signal.throwIfAborted();
      await this.markSessionUsed(options.chatId, session, signal);
      this.update = (update) => {
        const mapped = mapSessionUpdate(update, state);
        state = mapped.state;
        mapped.chunks.forEach(emit);
      };
      if (!command) session.firstPrompt = false;
      const response = await this.connection!.prompt(blocks, signal, session.sessionId);
      finishSessionUpdate(state, signal.aborted ? "cancelled" : response.stopReason).chunks.forEach(emit);
    } catch (error) {
      this.update = undefined;
      if (!signal.aborted) emit({ type: "error", errorText: `local-agent:${this.reportError(error)}` });
      try {
        await this.closeConnection();
      } catch (cleanupError) {
        this.setStatus({
          kind: "agent-error",
          agentId: this.options.agentId,
          reason: "protocol",
          detail: String(cleanupError),
          stderrTail: this.status.kind === "agent-error" ? this.status.stderrTail : [],
        });
        if (!signal.aborted) emit({ type: "error", errorText: "local-agent:protocol" });
      }
      finishSessionUpdate(state, signal.aborted ? "cancelled" : "end_turn").chunks.forEach(emit);
    } finally {
      this.update = undefined;
      this.turnBoard = undefined;
    }
  }

  private async ensureConnection(cwd: string, chatId: string): Promise<ChatSession> {
    if (!this.connection || this.status.kind !== "ready") await this.closeConnection();
    const existing = this.sessions.get(chatId);
    if (existing) {
      this.connection!.activateSession(existing.sessionId);
      this.setStatus({
        kind: "ready",
        chatId,
        whiteboardTools: existing.mcpServers.length > 0,
        ...(existing.recovery ? { recovery: existing.recovery } : {}),
      });
      return existing;
    }
    this.setStatus({ kind: "starting" });
    this.setControls({ modes: [], currentMode: null, models: [], currentModel: null, commands: [] });
    if (!this.connection) {
      const catalog = await getLocalAgentCatalog();
      const agent = catalog.find((agent) => agent.id === this.options.agentId);
      if (!agent || (!agent.resolvedPath && !this.options.pathOverride)) throw new LocalAgentError("not-found");
      this.lifetime.signal.throwIfAborted();
      let process;
      try {
        process = await startLocalAgent(this.options.agentId, this.options.pathOverride);
      } catch (error) {
        throw new LocalAgentError("spawn-failed", String(error));
      }
      this.handle = process.handle;
      if (this.lifetime.signal.aborted) {
        await process.events.cancel();
        this.lifetime.signal.throwIfAborted();
      }
      this.connection = await LocalAgentConnection.start(
        createLocalAgentStream(process.handle, process.events, (error) => {
          this.processExit = error;
          this.reportError(error);
        }),
        {
          agent,
          onStatus: (status) => {
            // SDK 的断连错误属于同一次进程退出，保留退出码和 stderr。
            if (status.kind === "agent-error" && status.reason === "exited" && this.processExit)
              this.reportError(this.processExit);
            else this.setStatus(status);
          },
          onPermissionRequest: (request) => this.setPermission(request),
          onControls: (controls) => this.setControls(controls),
          onSessionUpdate: (update) => this.update?.(update),
        },
        this.lifetime.signal,
      );
    }
    const mcpServers = await this.whiteboardToolServers(this.connection);
    this.lifetime.signal.throwIfAborted();
    const projectKey = getAIChatProjectKey(this.options.project);
    const stored = await AIChatSessionStore.loadSession(projectKey, chatId);
    this.lifetime.signal.throwIfAborted();
    const previous = getStoredLocalAgentSession(stored, this.options.agentId);
    const hasHistory = stored.messages.length > 0 || !!stored.memory;
    // 读取失败后临时开的会话还没有用过，下一次连接可以安全重试原来的会话。
    // 一旦在新会话发过消息就沿用它，避免丢掉新上下文。
    const retryId =
      hasHistory && previous?.unused && previous.recovery?.reason === "load-failed"
        ? previous.recovery.previousSessionId
        : undefined;
    const session = await this.connection.openSession({
      cwd,
      mcpServers,
      // 没发过消息的会话程序没存记录，去载入只会报「找不到」，直接新开
      previousSessionId: previous?.unused ? retryId : previous?.sessionId,
    });
    this.lifetime.signal.throwIfAborted();
    const failure = session.recovery ?? (retryId && session.loaded ? undefined : previous?.recovery);
    // 旧版空会话也可能存有读取失败的记录。保留原编号备查，但空面板不显示丢失历史的提示。
    const recovery = hasHistory ? failure : undefined;
    const storedFailure = failure?.reason === "load-failed" ? failure : recovery;
    const unused = !session.loaded;
    await AIChatSessionStore.setLocalAgentSession(
      getAIChatProjectKey(this.options.project),
      chatId,
      {
        agentId: this.options.agentId,
        sessionId: session.sessionId,
        ...(storedFailure ? { recovery: storedFailure } : {}),
        ...(unused ? { unused: true as const } : {}),
      },
      this.lifetime.signal,
    );
    this.lifetime.signal.throwIfAborted();
    const chatSession = {
      sessionId: session.sessionId,
      loaded: session.loaded,
      ...(recovery ? { recovery } : {}),
      firstPrompt: true,
      unused,
      cwd,
      mcpServers,
    };
    this.sessions.set(chatId, chatSession);
    this.setStatus({
      kind: "ready",
      chatId,
      whiteboardTools: mcpServers.length > 0,
      ...(recovery ? { recovery } : {}),
    });
    return chatSession;
  }

  /** 第一次往程序里发消息之前去掉「没用过」的标记：从这以后程序里有记录，下次启动可以接着聊 */
  private async markSessionUsed(chatId: string, session: ChatSession, signal: AbortSignal): Promise<void> {
    if (!session.unused) return;
    const projectKey = getAIChatProjectKey(this.options.project);
    const binding = getStoredLocalAgentSession(
      await AIChatSessionStore.loadSession(projectKey, chatId),
      this.options.agentId,
    );
    signal.throwIfAborted();
    if (binding?.sessionId === session.sessionId)
      await AIChatSessionStore.setLocalAgentSession(
        projectKey,
        chatId,
        { ...binding, recovery: session.recovery, unused: undefined },
        signal,
      );
    session.unused = false;
  }

  // 程序能连 HTTP 就用 LabWeave 自己开的地址（安装包里也有）；不能时只有开发版能退回 Node 命令行
  private async whiteboardToolServers(connection: LocalAgentConnection): Promise<McpServer[]> {
    // 对话固定归研究文件夹、又不会现取白板时，不挂白板工具
    if (!this.options.board && isFolderChatProject(this.options.project)) return [];
    if (!connection.supportsHttpMcp)
      return buildLocalAgentMcpServers(await invoke<ExternalAiMcpLaunch>("external_ai_mcp_launch"));
    // 工具对着这一轮用的那块白板；不在一轮里（程序自己乱调）时没有白板可用
    this.whiteboardTools ??= await openLocalAgentWhiteboardTools(() => this.turnBoard);
    return this.whiteboardTools.servers;
  }

  private reportError(error: unknown): LocalAgentError["reason"] {
    let failure = error instanceof LocalAgentError ? error : new LocalAgentError("protocol", String(error));
    if (failure.reason === "exited" && this.processExit) failure = this.processExit;
    if (failure.reason !== "needs-login")
      this.setStatus({
        kind: "agent-error",
        agentId: this.options.agentId,
        reason: failure.reason,
        detail: failure.detail,
        stderrTail: failure.stderrTail,
      });
    return failure.reason;
  }

  async reconnectToStream(): Promise<null> {
    return null;
  }

  onStatus(listener: (status: LocalAgentStatus) => void): () => void {
    this.statusListeners.add(listener);
    listener(this.status);
    return () => {
      this.statusListeners.delete(listener);
    };
  }

  onPermissionRequest(listener: (request: LocalAgentPermissionRequest | null) => void): () => void {
    this.permissionListeners.add(listener);
    listener(this.permission);
    return () => {
      this.permissionListeners.delete(listener);
    };
  }

  onControls(listener: (controls: LocalAgentSessionControls) => void): () => void {
    this.controlsListeners.add(listener);
    listener(this.controls);
    return () => {
      this.controlsListeners.delete(listener);
    };
  }

  private setControls(controls: LocalAgentSessionControls): void {
    this.controls = controls;
    this.controlsListeners.forEach((listener) => listener(controls));
  }

  // 只改当前这个会话；新会话照样从程序自己的默认配置开始
  async setMode(id: string): Promise<void> {
    if (!this.connection || this.status.kind !== "ready" || this.lifetime.signal.aborted)
      throw new LocalAgentError("protocol");
    await this.connection.setMode(id);
  }

  async setModel(id: string): Promise<void> {
    if (!this.connection || this.status.kind !== "ready" || this.lifetime.signal.aborted)
      throw new LocalAgentError("protocol");
    await this.connection.setModel(id);
  }

  async setThoughtLevel(id: string): Promise<void> {
    if (!this.connection || this.status.kind !== "ready" || this.lifetime.signal.aborted)
      throw new LocalAgentError("protocol");
    await this.connection.setThoughtLevel(id);
  }

  private setStatus(status: LocalAgentStatus): void {
    this.status = status;
    this.statusListeners.forEach((listener) => listener(status));
  }

  private setPermission(request: LocalAgentPermissionRequest | null): void {
    this.permission = request;
    this.permissionListeners.forEach((listener) => listener(request));
  }

  respondPermission(requestId: string, optionId: string | null): void {
    this.connection?.respondPermission(requestId, optionId);
  }

  private async closeConnection(): Promise<void> {
    const connection = this.connection;
    this.connection = undefined;
    this.sessions.clear();
    this.processExit = undefined;
    this.setControls({ modes: [], currentMode: null, models: [], currentModel: null, commands: [] });
    try {
      await connection?.dispose();
    } finally {
      if (this.handle !== undefined) {
        await stopLocalAgent(this.handle);
        this.handle = undefined;
      }
    }
  }

  dispose(): Promise<void> {
    this.disposal ??= (async () => {
      this.lifetime.abort();
      await this.turn;
      await this.closeConnection();
      this.whiteboardTools?.dispose();
      this.whiteboardTools = undefined;
      this.setPermission(null);
      this.setStatus({ kind: "idle" });
    })();
    return this.disposal;
  }
}
