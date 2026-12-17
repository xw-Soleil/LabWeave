// @vitest-environment jsdom
// 对话归研究文件夹，不跟着白板：切标签页时面板不重建、本机程序不关，下一条消息读写现在看的那块。
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const session = {
    version: 1,
    id: "s1",
    title: "chat",
    titleManuallyEdited: false,
    messages: [],
    createdAt: 1,
    updatedAt: 1,
  };
  const state = {
    index: {
      version: 1,
      activeSessionId: "s1",
      sessions: [{ id: "s1", title: "chat", createdAt: 1, updatedAt: 1, messageCount: 0 }],
    },
    activeSession: session,
  };
  const settings: Record<string, unknown> = {
    researchFolderPath: "/research",
    aiBackend: "localAgent",
    aiLocalAgent: "codex",
    aiLocalAgentPaths: {},
    aiModel: "model",
    aiApiBaseUrl: "https://example.invalid",
    aiApiKey: "key",
    aiApiFormat: "openai",
    aiContextWindow: 0,
    aiShowTokenCount: false,
    showDebug: false,
  };
  const references = () => ({
    subscribe: () => () => {},
    exportSnapshot: () => ({ entries: [], nextNodeRef: 1, nextEdgeRef: 1 }),
    reserveRefsMentionedIn: () => {},
    tryResolve: () => undefined,
    getOrCreateRef: () => "n1",
  });
  const engine = (extra: Record<string, unknown> = {}) => {
    const registry = references();
    return {
      getProjectReferences: () => registry,
      prepareProjectReferences: vi.fn(async () => registry),
      getRequestTraceBuffer: () => ({ capturePendingInput: () => {} }),
      ...extra,
    };
  };
  const chat = {
    messages: [],
    setMessages: vi.fn(),
    sendMessage: vi.fn(),
    regenerate: vi.fn(),
    stop: vi.fn(),
    status: "ready",
    error: undefined,
    clearError: vi.fn(),
    addToolApprovalResponse: vi.fn(),
  };
  return { session, state, settings, engine, chat, host: undefined as any };
});

vi.mock("@/core/Project", () => ({
  Project: class {
    closing = false;
    zIndex = 0;
    title: string;
    canonicalProjectPath: string;
    uri: { scheme: string; fsPath: string; toString(): string };
    metadata: { workbench: { id: string } };
    aiEngine = mocks.engine();
    stageManager = { getSelectedEntities: () => [], getSelectedAssociations: () => [], clearSelectAll: () => {} };
    constructor(name: string) {
      this.title = `${name}.prg`;
      this.canonicalProjectPath = `/research/${name}.prg`;
      this.uri = { scheme: "file", fsPath: this.canonicalProjectPath, toString: () => `file:///research/${name}.prg` };
      this.metadata = { workbench: { id: name } };
    }
  },
  service: () => (value: unknown) => value,
}));
vi.mock("@/state", async () => {
  const { atom, getDefaultStore } = await import("jotai");
  return { tabsAtom: atom<unknown[]>([]), activeResourceTabAtom: atom<unknown>(undefined), store: getDefaultStore() };
});
vi.mock("@/core/service/Settings", () => ({
  Settings: new Proxy(
    { use: (key: string) => [mocks.settings[key], () => {}] },
    { get: (target, key: string) => (key in target ? (target as any)[key] : mocks.settings[key]) },
  ),
}));
vi.mock("@/core/research/FolderChatProject", () => ({
  getFolderChatProject: async () => mocks.host,
  isFolderChatProject: (project: unknown) => project === mocks.host,
}));
vi.mock("@/core/service/dataManageService/aiEngine/AIChatSessionStore", () => ({
  AIChatSessionStore: {
    initializeProject: vi.fn(async () => mocks.state),
    adoptSessions: vi.fn(async () => []),
    saveSession: vi.fn(async () => mocks.state),
  },
  getAIChatProjectKey: (project: any) => `workbench:${project.metadata.workbench.id}`,
  getAIChatViewKey: (project: any) => `workbench:${project.metadata.workbench.id}`,
  setAIChatProjectOpenCheck: () => {},
}));
vi.mock("@/core/service/dataManageService/aiEngine/AIProjectReferenceStore", () => ({
  AIProjectReferenceStore: { save: vi.fn(async () => {}) },
}));
vi.mock("@/core/service/dataManageService/aiEngine/AIObjectReferenceRegistry", () => ({
  AIObjectReferenceRegistry: class {},
}));
vi.mock("@/core/service/dataManageService/aiEngine/AIProvider", () => ({
  getAIConfigProblems: () => [],
  getEffectiveAIBaseUrl: () => "",
}));
vi.mock("@/core/service/dataManageService/aiEngine/AIModelContextWindow", () => ({
  resolveAIModelContextWindow: () => new Promise(() => {}),
}));
vi.mock("@/core/service/dataManageService/aiEngine/ResearchContext", () => ({ buildSelectedContext: () => "" }));
vi.mock("@/core/service/dataManageService/aiEngine/LocalAgent", () => ({
  isLocalAgentCommand: () => false,
  LOCAL_AGENT_CONTEXT_COMMANDS: {},
}));
vi.mock("@/core/research/ResearchSession", () => ({
  isTabVisibleInWorkspace: () => true,
  markResearchPanelTab: () => {},
}));
vi.mock("@/core/research/ResearchFolder", () => ({ ResearchFolder: {} }));
vi.mock("@/core/research/DocumentTab", () => ({ openDocumentFile: () => {} }));
vi.mock("@/core/research/DocumentFile", () => ({ remoteImageUrl: () => "" }));
vi.mock("@/ProjectTabs", () => ({ startTabDrag: vi.fn() }));
vi.mock("@/core/research/ChatFileLink", () => ({ ChatLinkAnchor: () => null, chatLinkRehypePlugins: [] }));
vi.mock("@/core/research/ReadingContext", async () => {
  const { atom } = await import("jotai");
  return {
    readingContextAtom: atom(null),
    includedReadingContextAtom: atom(null),
    readingExclusionAtom: atom(null, () => {}),
    subscribeReadingAiDraft: () => () => {},
  };
});
vi.mock("@/core/stage/stageObject/abstract/ConnectableEntity", () => ({ ConnectableEntity: class {} }));
vi.mock("@/core/stage/stageObject/collisionBox/collisionBox", () => ({ CollisionBox: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));
vi.mock("@/core/stage/stageObject/entity/TextNode", () => ({ TextNode: class {} }));
vi.mock("@/core/subWindowOpen", () => ({ createSubWindow: () => ({ id: "ai" }) }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: { close: () => {}, focus: () => {} } }));
vi.mock("@/sub/AIRequestTraceView", () => ({ AIRequestTraceView: () => null }));
vi.mock("@/sub/SettingsWindow", () => ({ default: { open: () => {} } }));
vi.mock("@/sub/SettingsWindow/settings", () => ({ setSettingsInitialPage: () => {} }));
vi.mock("@/sub/SettingsWindow/LocalAgentsPage", () => ({ useLocalAgentCatalog: () => [[], () => {}] }));
vi.mock("@/sub/AIWindowLocalAgent", () => ({
  AISourceMenu: ({ disabled }: { disabled: boolean }) => (
    <button className="ai-source" disabled={disabled}>
      Codex
    </button>
  ),
  composerMenuTriggerClass: "",
  isLocalAgentReady: () => true,
  LocalAgentContextPanel: () => null,
  LocalAgentModeMenu: () => null,
  LocalAgentModelMenu: () => null,
  LocalAgentNotice: () => null,
  LocalAgentPermissionCard: () => null,
  useLocalAgentControls: () => ({ modes: [], currentMode: null, models: [], currentModel: null, commands: [] }),
  useLocalAgentPermission: () => null,
  useLocalAgentStatus: () => ({ kind: "ready", whiteboardTools: true }),
}));
vi.mock("@ai-sdk/react", () => ({ useChat: () => mocks.chat }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: async () => {} }));
vi.mock("streamdown", () => ({ Streamdown: () => null }));
vi.mock("streamdown/styles.css", () => ({}));
vi.mock("@streamdown/code", () => ({ code: {} }));
vi.mock("virtual:original-class-name", () => ({ getOriginalNameOf: () => "" }));
vi.mock("sonner", () => ({ toast: { error: vi.fn(), warning: vi.fn(), success: vi.fn() } }));

import { Project } from "@/core/Project";
import { AIChatSessionStore } from "@/core/service/dataManageService/aiEngine/AIChatSessionStore";
import type { AIBoardSource } from "@/core/service/dataManageService/aiEngine/AIEngine";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import AIWindow from "./AIWindow";

const board = (name: string) => new (Project as unknown as new (name: string) => Project)(name);
let container: HTMLDivElement;
let root: Root;
let localAgent: { dispose: ReturnType<typeof vi.fn>; prepareSession: ReturnType<typeof vi.fn> };
let createConversation: ReturnType<typeof vi.fn>;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  localAgent = { dispose: vi.fn(async () => {}), prepareSession: vi.fn(async () => {}) };
  createConversation = vi.fn(() => ({ references: {}, transport: {}, localAgent }));
  mocks.host = {
    title: "folder",
    uri: { scheme: "draft", toString: () => "draft:labweave-folder-chat" },
    metadata: { workbench: { id: "folder-chat:/research" } },
    aiEngine: mocks.engine({ createConversation }),
    stageManager: { getSelectedEntities: () => [], getSelectedAssociations: () => [], clearSelectAll: () => {} },
  };
  mocks.chat.status = "ready";
  vi.mocked(AIChatSessionStore.initializeProject).mockClear();
  vi.mocked(AIChatSessionStore.adoptSessions).mockClear();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  store.set(tabsAtom, []);
  store.set(activeResourceTabAtom, undefined);
  vi.unstubAllGlobals();
});

async function look(tabs: unknown[], active: unknown) {
  await act(async () => {
    store.set(tabsAtom, tabs as never);
    store.set(activeResourceTabAtom, active as never);
  });
  await act(async () => {});
}

it("keeps one conversation while the user switches boards and documents, and hands each message the board in view", async () => {
  const first = board("first");
  const second = board("second");
  const paper = { closing: false };
  await look([first, second, paper], first);
  await act(async () => root.render(<AIWindow tabId="ai" />));
  await act(async () => {});

  expect(createConversation).toHaveBeenCalledTimes(1);
  expect(createConversation.mock.calls[0][0]).toBe(mocks.host);
  expect(AIChatSessionStore.initializeProject).toHaveBeenCalledTimes(1);
  expect(AIChatSessionStore.initializeProject).toHaveBeenCalledWith("workbench:folder-chat:/research");
  const source = createConversation.mock.calls[0][3] as AIBoardSource;
  expect(source()).toBe(first);
  const sourceMenu = container.querySelector<HTMLButtonElement>(".ai-head .ai-source")!;
  expect(sourceMenu.disabled).toBe(false);
  expect(sourceMenu.closest("[data-pg-drag-region]")).toBeNull();
  expect(container.querySelector(".ai-composer .ai-source")).toBeNull();
  expect(container.querySelector(".ai-chips")?.textContent).toContain("first");
  expect(AIChatSessionStore.adoptSessions).toHaveBeenCalledWith("workbench:first", "workbench:folder-chat:/research");

  // 正在跑的时候切到另一块白板：面板不重建，程序不关，这一轮还是原来那块，下一条消息才换
  mocks.chat.status = "streaming";
  await look([first, second, paper], second);
  expect(createConversation).toHaveBeenCalledTimes(1);
  expect(AIChatSessionStore.initializeProject).toHaveBeenCalledTimes(1);
  expect(localAgent.dispose).not.toHaveBeenCalled();
  expect(mocks.chat.stop).not.toHaveBeenCalled();
  expect(source(first)).toBe(first);
  expect(source()).toBe(second);
  expect(container.querySelector(".ai-chips")?.textContent).toContain("second");
  expect(container.querySelector(".ai-head .ai-source")).toBe(sourceMenu);
  expect(sourceMenu.disabled).toBe(true);
  expect(second.aiEngine.prepareProjectReferences).toHaveBeenCalledWith(second);
  expect(AIChatSessionStore.adoptSessions).toHaveBeenCalledWith("workbench:second", "workbench:folder-chat:/research");

  // 切到文档：读写的还是刚才那块白板
  await look([first, second, paper], paper);
  expect(source()).toBe(second);
  expect(localAgent.dispose).not.toHaveBeenCalled();

  // 原来那块关了，接着做的那一轮落到现在看的；白板全关了对话也还在
  mocks.chat.status = "ready";
  await look([second, paper], paper);
  expect(source(first)).toBe(second);
  expect(sourceMenu.disabled).toBe(false);
  await look([paper], paper);
  expect(source()).toBeUndefined();
  expect(createConversation).toHaveBeenCalledTimes(1);
  expect(localAgent.dispose).not.toHaveBeenCalled();
});
