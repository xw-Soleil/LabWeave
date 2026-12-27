import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  agent,
  methods,
  PROTOCOL_VERSION,
  type AgentConnection,
  type AnyMessage,
  type SessionUpdate,
} from "@agentclientprotocol/sdk";
import type {
  LocalAgentConnectionOptions,
  LocalAgentSessionControls,
} from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { store } from "@/state";
import { Settings } from "@/core/service/Settings";
import { askReportModel, assertReportAiConfigured } from "./ResearchReport";
import {
  chatSourceAtom,
  getReportModel,
  reportConnectionsAtom,
  reportSourceAtom,
  runReportAgent,
  type ReportStudio,
} from "./ReportModel";

const mock = vi.hoisted(() => ({
  start: vi.fn(),
  stop: vi.fn(),
  open: vi.fn(),
  dispose: vi.fn(),
  prompt: vi.fn(),
  connect: vi.fn(),
  setModel: vi.fn(),
  setEffort: vi.fn(),
}));
vi.mock("@/state", async () => ({ store: (await import("jotai")).createStore() }));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    aiBackend: "localAgent",
    aiLocalAgent: "antigravity",
    researchFolderPath: "/folder",
    aiLocalAgentPaths: { antigravity: "/app/custom" },
    aiModel: "paid-api-model",
    aiApiKey: "secret",
  },
}));
vi.mock("@/core/service/dataManageService/aiEngine/LocalAgent", () => ({
  LocalAgentConnection: { start: mock.connect },
  LocalAgentError: class extends Error {
    constructor(
      readonly reason: string,
      detail: string,
    ) {
      super(detail);
    }
  },
  startLocalAgent: mock.start,
  stopLocalAgent: mock.stop,
  createLocalAgentStream: vi.fn(),
  getLocalAgentCatalog: async () => [{ id: "antigravity", name: "Antigravity", resolvedPath: null }],
}));

const local = { backend: "localAgent", agentId: "antigravity" } as const;
const selected = { ...local, model: "neon", effort: "high" };
const controls: LocalAgentSessionControls = {
  modes: [],
  currentMode: null,
  commands: [],
  models: [
    { id: "neon", name: "Neon" },
    { id: "carbon", name: "Carbon" },
  ],
  currentModel: "neon",
  thoughtLevel: {
    configId: "thinking",
    current: "high",
    options: [
      { id: "low", name: "Low" },
      { id: "high", name: "High" },
    ],
  },
};

beforeEach(() => {
  vi.resetAllMocks();
  store.set(chatSourceAtom, { ...local, controls });
  store.set(reportSourceAtom, null);
  store.set(reportConnectionsAtom, {});
  mock.start.mockResolvedValue({ handle: 12 });
  mock.connect.mockImplementation(async (_stream, options: LocalAgentConnectionOptions) => {
    mock.open.mockImplementation(async () =>
      options.onControls({ ...controls, currentModel: "carbon", thoughtLevel: undefined }),
    );
    mock.setModel.mockImplementation(async () =>
      options.onControls({ ...controls, thoughtLevel: { ...controls.thoughtLevel!, current: "low" } }),
    );
    mock.setEffort.mockImplementation(async () => options.onControls(controls));
    mock.prompt.mockImplementation(async () => {
      options.onSessionUpdate({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "private" } });
      options.onSessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "new " } });
      options.onSessionUpdate({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "notes" } });
      return { stopReason: "end_turn" };
    });
    return {
      openSession: mock.open,
      setModel: mock.setModel,
      setThoughtLevel: mock.setEffort,
      prompt: mock.prompt,
      dispose: mock.dispose,
      supportsImages: false,
    };
  });
});

describe("report model routing", () => {
  it("inherits chat options, keeps explicit choices independent and excludes credentials", () => {
    expect(getReportModel()).toMatchObject({ ...selected, modelName: "Neon" });
    store.set(reportSourceAtom, { backend: "api" });
    expect(getReportModel()).toEqual({ backend: "api", model: "paid-api-model" });
    expect(Settings.aiBackend).toBe("localAgent");
    store.set(reportSourceAtom, { ...local, loading: true });
    expect(() => getReportModel()).toThrow("researchReport.modelLoading");
    store.set(reportSourceAtom, null);
    expect(getReportModel()).toMatchObject(selected);
    expect(JSON.stringify(getReportModel())).not.toContain("secret");
  });

  it("opens an isolated session, applies the model before its effort and only returns assistant text", async () => {
    await assertReportAiConfigured(selected);
    const result = await askReportModel(selected, "Rewrite slide 8", new AbortController().signal);
    expect(result).toBe("new notes");
    expect(mock.start).toHaveBeenCalledWith("antigravity", "/app/custom");
    expect(mock.connect.mock.calls[0][1].denyPermissions).toBe(true);
    expect(mock.open).toHaveBeenCalledWith({ cwd: "/folder", mcpServers: [] });
    expect(mock.setModel).toHaveBeenCalledWith("neon");
    expect(mock.setEffort).toHaveBeenCalledWith("high");
    expect(mock.prompt.mock.calls[0][0][0].text).toContain("Rewrite slide 8");
    expect(mock.dispose).toHaveBeenCalledOnce();
    expect(mock.stop).toHaveBeenCalledWith(12);
  });

  it("probes controls without sending material and rejects unsupported requests before prompting", async () => {
    const probe = await runReportAgent({ ...local, model: "neon" });
    expect(probe.model).toMatchObject({ ...local, effort: "low" });
    await expect(runReportAgent({ ...local, model: "missing" })).rejects.toThrow("researchReport.modelUnavailable");
    await expect(runReportAgent({ ...selected, effort: "max" })).rejects.toThrow("researchReport.modelUnavailable");
    const blocks = vi.fn();
    await expect(runReportAgent(selected, undefined, { withImages: true, blocks })).rejects.toThrow(
      "researchReport.rejected",
    );
    expect(blocks).not.toHaveBeenCalled();
    expect(mock.prompt).not.toHaveBeenCalled();
    expect(mock.stop).toHaveBeenCalledTimes(4);
  });

  it("never switches to the API when local startup fails or when cancelled", async () => {
    const controller = new AbortController();
    mock.start.mockRejectedValueOnce(new Error("private process details"));
    await expect(askReportModel(local, "test", controller.signal)).rejects.toThrow("researchReport.agentUnavailable");
    mock.start.mockImplementationOnce(async () => {
      controller.abort();
      return { handle: 34 };
    });
    await expect(askReportModel(local, "test", controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(mock.prompt).not.toHaveBeenCalled();
    expect(mock.stop).toHaveBeenCalledWith(34);
  });

  it("does not show a successful preflight for a session that cannot be used safely", async () => {
    mock.connect.mockImplementationOnce(async (_stream, options: LocalAgentConnectionOptions) => ({
      openSession: async () => options.onControls({ ...controls, currentMode: "full-access" }),
      dispose: mock.dispose,
    }));
    await expect(runReportAgent(local)).rejects.toThrow("researchReport.agentPermissions");
    expect(store.get(reportConnectionsAtom).antigravity?.problem).toBe("agentPermissions");
    expect(mock.prompt).not.toHaveBeenCalled();
  });

  it("replaces a successful probe with a later login failure without exposing private details", async () => {
    await runReportAgent(local);
    const check = store.get(reportConnectionsAtom).antigravity;
    expect(check?.expires).toBeGreaterThan(Date.now());
    expect(check?.problem).toBeUndefined();
    const { LocalAgentError } = await import("@/core/service/dataManageService/aiEngine/LocalAgent");
    mock.start.mockRejectedValueOnce(new LocalAgentError("needs-login", "private-key"));
    await expect(askReportModel(local, "test", new AbortController().signal)).rejects.toThrow(
      "researchReport.agentLogin",
    );
    expect(store.get(reportConnectionsAtom).antigravity?.problem).toBe("agentLogin");
    expect(JSON.stringify(store.get(reportConnectionsAtom))).not.toContain("private-key");
  });
});

const job = "/folder/.workbench/report-jobs/example";
const studio = (run: ReportStudio["run"]): ReportStudio => ({
  cwd: job,
  run,
  onTool: vi.fn(),
  onPermission: vi.fn(),
});

// 只替换进程与传输层，让实际 ACP 客户端接收消息、处理权限和中止会话。
async function studioPeer(onPrompt: (peer: AgentConnection, sessionId: string) => Promise<void>) {
  const { LocalAgentConnection } = await vi.importActual<
    typeof import("@/core/service/dataManageService/aiEngine/LocalAgent")
  >("@/core/service/dataManageService/aiEngine/LocalAgent");
  const outgoing = new TransformStream<AnyMessage, AnyMessage>();
  const incoming = new TransformStream<AnyMessage, AnyMessage>();
  const open = vi.fn(() => ({
    sessionId: "s1",
    modes: {
      currentModeId: "read-only",
      availableModes: ["read-only", "agent-full-access", "workspace-write"].map((id) => ({ id, name: id })),
    },
  }));
  const setMode = vi.fn(() => ({}));
  const prompts: unknown[] = [];
  const app = agent()
    .onRequest(methods.agent.initialize, () => ({ protocolVersion: PROTOCOL_VERSION }))
    .onRequest(methods.agent.session.new, open)
    .onRequest(methods.agent.session.setMode, setMode)
    .onRequest(methods.agent.session.prompt, async ({ params }) => {
      prompts.push(params);
      await onPrompt(peer, params.sessionId);
      return { stopReason: "end_turn" };
    });
  const peer: AgentConnection = app.connect({ readable: outgoing.readable, writable: incoming.writable });
  mock.connect.mockImplementationOnce((_stream, options, signal) =>
    LocalAgentConnection.start({ readable: incoming.readable, writable: outgoing.writable }, options, signal),
  );
  return { peer, open, setMode, prompts };
}

describe("PPT Master session", () => {
  it("reuses one isolated ACP session across turns and streams text, tools and explicit permission decisions", async () => {
    const events: string[] = [];
    const replies: string[] = [];
    const decisions: unknown[] = [];
    const prompts = ["Review", "Outline", "Produce"];
    const tool = { toolCallId: "t1", title: "mcp.labweave.list_workspaces", _meta: { is_mcp_tool_call: true } };
    const {
      peer,
      open,
      setMode,
      prompts: received,
    } = await studioPeer(async (connection, sessionId) => {
      const update = (update: SessionUpdate) =>
        connection.client.notify(methods.client.session.update, { sessionId, update });
      await update({ sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "hidden" } });
      await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Turn " } });
      const turn = replies.length + 1;
      if (turn === 1) {
        await update({ sessionUpdate: "tool_call", ...tool });
        for (const toolCall of [tool, { toolCallId: "t2", title: "Draw chart" }]) {
          const answer = await connection.client.request(methods.client.session.requestPermission, {
            sessionId,
            toolCall,
            options: [{ optionId: "once", kind: "allow_once", name: "Once" }],
          });
          decisions.push(answer);
        }
      }
      await update({ sessionUpdate: "agent_message_chunk", content: { type: "text", text: String(turn) } });
    });
    try {
      const result = await runReportAgent(local, undefined, {
        onText: (chunk) => events.push(chunk),
        studio: {
          cwd: job,
          onTool: (title) => events.push(title),
          onPermission: (permission) => {
            events.push(permission?.request.title ?? "cleared");
            permission?.respond(permission.request.title === "Draw chart" ? "once" : null);
          },
          async run(send) {
            for (const prompt of prompts) replies.push(await send(prompt));
          },
        },
      });
      expect(mock.start).toHaveBeenCalledOnce();
      expect(mock.connect).toHaveBeenCalledOnce();
      expect(open).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ params: { cwd: job, mcpServers: [] } }));
      expect(setMode).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ params: { sessionId: "s1", modeId: "workspace-write" } }),
      );
      expect(received).toEqual(prompts.map((text) => ({ sessionId: "s1", prompt: [{ type: "text", text }] })));
      expect(replies).toEqual(["Turn 1", "Turn 2", "Turn 3"]);
      expect(result.text).toBe("Turn 3");
      expect(events).toEqual([
        "Turn ",
        tool.title,
        tool.title,
        "cleared",
        "Draw chart",
        "cleared",
        "1",
        "Turn ",
        "2",
        "Turn ",
        "3",
      ]);
      expect(decisions).toEqual([
        { outcome: { outcome: "cancelled" } },
        { outcome: { outcome: "selected", optionId: "once" } },
      ]);
      expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
    } finally {
      peer.close();
    }
  });

  it.each(["read-only", "agent-full-access", "full-access", "bypassPermissions", "acceptEdits", "yolo"])(
    "refuses an unusable or unrestricted %s session before submitting materials",
    async (currentMode) => {
      mock.connect.mockImplementationOnce(async (_stream, options: LocalAgentConnectionOptions) => ({
        openSession: async () => options.onControls({ ...controls, currentMode }),
        dispose: mock.dispose,
      }));
      const run = vi.fn();
      await expect(runReportAgent(selected, undefined, { studio: studio(run) })).rejects.toThrow(
        "researchReport.agentPermissions",
      );
      expect(run).not.toHaveBeenCalled();
      expect(mock.dispose).toHaveBeenCalledOnce();
      expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
    },
  );

  it.each([
    [{ currentMode: "agent-full-access" }, "agentPermissions"],
    [{ currentModel: "carbon" }, "modelUnavailable"],
    [{ thoughtLevel: { ...controls.thoughtLevel!, current: "low" } }, "modelUnavailable"],
  ] as const)("stops before sending another turn after changed controls %j", async (change, problem) => {
    const session = studio(async (send) => {
      await send("Review");
      const options: LocalAgentConnectionOptions = mock.connect.mock.calls[0][1];
      options.onControls({ ...controls, ...change });
      await send("Confirmed edits");
    });
    await expect(runReportAgent(selected, undefined, { studio: session })).rejects.toThrow("researchReport." + problem);
    expect(mock.setModel).toHaveBeenCalledExactlyOnceWith("neon");
    expect(mock.setEffort).toHaveBeenCalledExactlyOnceWith("high");
    expect(mock.prompt).toHaveBeenCalledOnce();
    expect(store.get(reportConnectionsAtom).antigravity?.problem).toBe(problem);
    expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
  });

  it("rejects a final reply if the agent announces a switch to unrestricted mode during production", async () => {
    const { peer } = await studioPeer(async (connection, sessionId) => {
      await connection.client.notify(methods.client.session.update, {
        sessionId,
        update: { sessionUpdate: "current_mode_update", currentModeId: "agent-full-access" },
      });
    });
    const session = studio(async (send) => {
      await send("Produce");
    });
    try {
      await expect(runReportAgent(local, undefined, { studio: session })).rejects.toThrow(
        "researchReport.agentPermissions",
      );
      expect(store.get(reportConnectionsAtom).antigravity?.problem).toBe("agentPermissions");
      expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
    } finally {
      peer.close();
    }
  });

  it("rejects interrupted replies without advancing to the next turn or marking the agent offline", async () => {
    mock.prompt.mockResolvedValueOnce({ stopReason: "max_tokens" });
    const session = studio(async (send) => {
      await send("Review");
      await send("Outline");
    });
    await expect(runReportAgent(selected, undefined, { studio: session })).rejects.toThrow(
      "researchReport.invalidResponse",
    );
    expect(mock.prompt).toHaveBeenCalledOnce();
    expect(store.get(reportConnectionsAtom).antigravity?.problem).toBeUndefined();
    expect(mock.dispose).toHaveBeenCalledOnce();
    expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
  });

  it("cancels a pending ACP permission request and clears the prompt without advancing", async () => {
    const controller = new AbortController();
    const { peer, prompts } = await studioPeer(async (connection, sessionId) => {
      await connection.client.request(methods.client.session.requestPermission, {
        sessionId,
        toolCall: { toolCallId: "t1", title: "Draw chart" },
        options: [{ optionId: "once", kind: "allow_once", name: "Once" }],
      });
    });
    const session = studio(async (send) => {
      await send("Produce");
      await send("Revise");
    });
    const shown: (string | undefined)[] = [];
    session.onPermission = (permission) => {
      shown.push(permission?.request.title);
      if (permission) controller.abort();
    };
    try {
      await expect(runReportAgent(local, controller.signal, { studio: session })).rejects.toMatchObject({
        name: "AbortError",
      });
      expect(shown).toEqual(["Draw chart", undefined]);
      expect(prompts).toHaveLength(1);
      expect(store.get(reportConnectionsAtom).antigravity).toBeUndefined();
      expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
    } finally {
      peer.close();
    }
  });

  it("stops a session awaiting confirmation without sending another prompt", async () => {
    const controller = new AbortController();
    const session = studio(async (send) => {
      await send("Review");
      controller.abort();
      await send("Outline");
    });
    await expect(runReportAgent(selected, controller.signal, { studio: session })).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(mock.prompt).toHaveBeenCalledOnce();
    expect(store.get(reportConnectionsAtom).antigravity).toBeUndefined();
    expect(mock.dispose).toHaveBeenCalledOnce();
    expect(mock.stop).toHaveBeenCalledExactlyOnceWith(12);
  });
});
