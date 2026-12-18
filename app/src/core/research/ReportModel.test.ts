import { beforeEach, describe, expect, it, vi } from "vitest";
import type {
  LocalAgentConnectionOptions,
  LocalAgentSessionControls,
} from "@/core/service/dataManageService/aiEngine/LocalAgent";
import { store } from "@/state";
import { Settings } from "@/core/service/Settings";
import { askReportModel, assertReportAiConfigured } from "./ResearchReport";
import { chatSourceAtom, getReportModel, reportConnectionsAtom, reportSourceAtom, runReportAgent } from "./ReportModel";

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
