// @vitest-environment jsdom
import { store } from "@/state";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getReportModel, reportConnectionsAtom, reportSourceAtom } from "./ReportModel";
import { ReportModelPicker } from "./ReportModelPicker";

const mock = vi.hoisted(() => ({
  settings: {
    aiBackend: "localAgent",
    aiLocalAgent: "codex",
    aiLocalAgentPaths: {} as Record<string, string>,
    researchFolderPath: "/project",
    aiModel: "test-api",
    aiApiFormat: "openai",
    aiApiBaseUrl: "https://example.org",
    aiApiKey: "private-key",
  },
  catalog: [
    { id: "codex", name: "Codex", resolvedPath: "/bin/codex" },
    { id: "antigravity", name: "Antigravity", resolvedPath: "/bin/agy" },
    { id: "claude", name: "Claude Code", resolvedPath: null },
  ],
  start: vi.fn(),
  prompt: vi.fn(),
}));
vi.mock("@/state", async () => ({ store: (await import("jotai")).createStore() }));
vi.mock("@/core/service/Settings", () => ({
  Settings: Object.assign(mock.settings, { use: (key: keyof typeof mock.settings) => [mock.settings[key]] }),
}));
vi.mock("@/sub/SettingsWindow/LocalAgentsPage", () => ({ useLocalAgentCatalog: () => [mock.catalog, vi.fn()] }));
vi.mock("@/sub/AIWindowLocalAgent", () => ({
  composerMenuTriggerClass: "",
  isLocalAgentReady: (agent: { resolvedPath?: string }) => !!agent?.resolvedPath,
  LocalAgentModelMenu: () => null,
}));
vi.mock("@/core/service/dataManageService/aiEngine/LocalAgent", () => ({
  LocalAgentConnection: {
    start: async () => ({ prompt: mock.prompt, openSession: vi.fn(), dispose: vi.fn() }),
  },
  LocalAgentError: class extends Error {},
  startLocalAgent: mock.start,
  stopLocalAgent: vi.fn(),
  createLocalAgentStream: vi.fn(),
  getLocalAgentCatalog: async () => mock.catalog,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let root: Root;
let host: HTMLDivElement;
const render = () => act(async () => root.render(<ReportModelPicker />));
const open = () =>
  act(async () => {
    host.querySelector("button")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
const row = (name: string) =>
  [...document.querySelectorAll<HTMLElement>('[role="menuitemradio"]')].find((item) =>
    item.textContent?.startsWith(name),
  )!;
const status = (element: HTMLElement = host) =>
  element.querySelector<HTMLElement>("[data-connection]")?.dataset.connection;

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  store.set(reportSourceAtom, null);
  store.set(reportConnectionsAtom, {});
  mock.settings.aiApiKey = "private-key";
  mock.settings.aiLocalAgentPaths = {};
  mock.start.mockResolvedValue({ handle: 21 });
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await render();
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("report model picker", () => {
  it("distinguishes selection, installation and verification without starting any agent on open", async () => {
    await open();
    expect(row("ai.composer.followChat").getAttribute("aria-checked")).toBe("true");
    expect(status(row("Codex"))).toBe("unknown");
    expect(status(row("Claude Code"))).toBe("failed");
    expect(status(row("API"))).toBe("unknown");
    expect(mock.start).not.toHaveBeenCalled();
    await act(async () => row("API").click());
    expect(status()).toBe("unknown");
    mock.settings.aiApiKey = "";
    await render();
    expect(status()).toBe("failed");
    expect(host.textContent).toContain("ai.composer.sourceNotReady");
    expect(host.innerHTML).not.toContain("private-key");
  });

  it("marks the selected agent pending, shows a sanitized failure, retries and expires the result", async () => {
    let reject!: (error: Error) => void;
    mock.start.mockReturnValueOnce(
      new Promise((_, fail) => {
        reject = fail;
      }),
    );
    await open();
    await act(async () => row("Antigravity").click());
    expect(status()).toBe("checking");
    expect(() => getReportModel()).toThrow("researchReport.modelLoading");
    await act(async () => reject(new Error("private-key")));
    expect(status()).toBe("failed");
    expect(host.innerHTML).not.toContain("private-key");
    expect(host.querySelector('[role="alert"]')?.textContent).toContain("report.errors.agentUnavailable");
    expect(() => getReportModel()).toThrow("researchReport.agentUnavailable");
    vi.useFakeTimers();
    await act(async () => host.querySelector<HTMLButtonElement>('[role="alert"] button')!.click());
    expect(status()).toBe("ready");
    expect(mock.start).toHaveBeenCalledTimes(2);
    expect(mock.prompt).not.toHaveBeenCalled();
    await act(async () => {
      vi.advanceTimersByTime(300_001);
    });
    expect(status()).toBe("unknown");
  });

  it("does not let an earlier attempt override a newer result, and ignores a cached check for a changed path", async () => {
    let resolve!: () => void;
    mock.start.mockReturnValueOnce(
      new Promise((done) => {
        resolve = () => done({ handle: 12 });
      }),
    );
    await open();
    await act(async () => row("Codex").click());
    await open();
    await act(async () => row("Codex").click());
    expect(status()).toBe("ready");
    await act(async () => resolve());
    expect(status()).toBe("ready");
    mock.settings.aiLocalAgentPaths = { codex: "/bin/other" };
    await render();
    expect(status()).toBe("unknown");
    expect(mock.prompt).not.toHaveBeenCalled();
  });
});
