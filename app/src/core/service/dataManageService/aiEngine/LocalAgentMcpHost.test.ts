import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  settings: { mcpAllowEdits: true, mcpAllowDelete: true, mcpAllowNetwork: true },
  invokeOpenProject: vi.fn(),
  invoke: vi.fn(),
}));

vi.mock("@/core/service/Settings", () => ({ Settings: mocks.settings }));
vi.mock("@/core/OpenProjectRuntimeHost", () => ({ invokeOpenProject: mocks.invokeOpenProject }));
vi.mock("@tauri-apps/api/core", () => ({ invoke: mocks.invoke }));
vi.mock("@tauri-apps/api/event", () => ({ listen: vi.fn(async () => () => {}) }));

import type { Project } from "@/core/Project";
import { answerLocalAgentMcp, openLocalAgentWhiteboardTools } from "./LocalAgentMcpHost";

const savedBoard = { canonicalProjectPath: "/research/board.prg" } as unknown as Project;
const draft = { canonicalProjectPath: undefined } as unknown as Project;
const signal = new AbortController().signal;

function call(project: Project | undefined, name: string, args: Record<string, unknown> = {}) {
  return answerLocalAgentMcp(
    project,
    { id: 1, method: "tools/call", params: { name, arguments: args } },
    signal,
  ) as Promise<{
    result: { isError?: boolean; content: { text: string }[] };
  }>;
}

function payload(response: { result: { content: { text: string }[] } }) {
  return JSON.parse(response.result.content[0].text);
}

beforeEach(() => {
  Object.assign(mocks.settings, { mcpAllowEdits: true, mcpAllowDelete: true, mcpAllowNetwork: true });
  mocks.invokeOpenProject.mockReset();
  mocks.invoke.mockReset();
});

describe("LocalAgentMcpHost", () => {
  it("answers initialize with the requested protocol version and the board instructions", async () => {
    const response = (await answerLocalAgentMcp(
      undefined,
      { id: 0, method: "initialize", params: { protocolVersion: "2025-06-18" } },
      signal,
    )) as { id: number; result: { protocolVersion: string; capabilities: object; instructions: string } };
    expect(response.id).toBe(0);
    expect(response.result.protocolVersion).toBe("2025-06-18");
    expect(response.result.capabilities).toEqual({ tools: {} });
    expect(response.result.instructions).toContain("dump_workspace");
  });

  it("lists the board tools without a workspace parameter and drops editing tools when edits are off", async () => {
    const all = (await answerLocalAgentMcp(undefined, { id: 1, method: "tools/list" }, signal)) as {
      result: {
        tools: { name: string; inputSchema: { properties: object }; annotations: { readOnlyHint: boolean } }[];
      };
    };
    const names = all.result.tools.map((tool) => tool.name);
    expect(names).toContain("dump_workspace");
    expect(names).toContain("create_text_node_at");
    expect(all.result.tools.every((tool) => !("workspace" in tool.inputSchema.properties))).toBe(true);

    mocks.settings.mcpAllowEdits = false;
    const readOnly = (await answerLocalAgentMcp(undefined, { id: 2, method: "tools/list" }, signal)) as typeof all;
    expect(readOnly.result.tools.map((tool) => tool.name)).not.toContain("create_text_node_at");
    expect(readOnly.result.tools.every((tool) => tool.annotations.readOnlyHint)).toBe(true);
  });

  it("runs a tool on the open board and passes the result back", async () => {
    mocks.invokeOpenProject.mockResolvedValue({ ok: true, value: { nodes: [] } });
    const response = await call(savedBoard, "get_all_nodes");
    expect(mocks.invokeOpenProject).toHaveBeenCalledWith("/research/board.prg", "get_all_nodes", {}, signal);
    expect(response.result.isError).toBeUndefined();
    expect(payload(response)).toEqual({ nodes: [] });
  });

  it("explains instead of running when the tool is unknown, switched off, invalid, or the board is a draft or closed", async () => {
    expect(payload(await call(savedBoard, "run_shell"))).toMatchObject({ code: "UNKNOWN_TOOL" });
    mocks.settings.mcpAllowEdits = false;
    expect(payload(await call(savedBoard, "create_text_node_at", { text: "x", x: 0, y: 0 }))).toMatchObject({
      code: "TOOL_DISABLED",
    });
    mocks.settings.mcpAllowEdits = true;
    expect(payload(await call(savedBoard, "create_text_node_at", { text: 3 }))).toMatchObject({
      code: "TOOL_INPUT_INVALID",
    });
    const draftAnswer = payload(await call(draft, "get_all_nodes"));
    expect(draftAnswer.code).toBe("TEMPORARY_WORKSPACE_FORBIDDEN");
    expect(draftAnswer.hint).toBeTruthy();
    expect(payload(await call(undefined, "get_all_nodes"))).toMatchObject({ code: "WHITEBOARD_CLOSED" });
    expect(mocks.invokeOpenProject).not.toHaveBeenCalled();
  });

  it("reports unknown methods as JSON-RPC errors", async () => {
    expect(await answerLocalAgentMcp(undefined, { id: 9, method: "resources/list" }, signal)).toMatchObject({
      id: 9,
      error: { code: -32601 },
    });
  });

  it("gives each conversation its own address with the token, whichever board it works on", async () => {
    mocks.invoke.mockResolvedValue({ urlPrefix: "http://127.0.0.1:4321/mcp/", token: "secret" });
    const tools = await openLocalAgentWhiteboardTools(() => savedBoard);
    expect(tools.servers).toEqual([
      {
        type: "http",
        name: "labweave",
        url: expect.stringMatching(/^http:\/\/127\.0\.0\.1:4321\/mcp\/[0-9a-f-]{36}$/),
        headers: [{ name: "Authorization", value: "Bearer secret" }],
      },
    ]);
    tools.dispose();
    // 草稿、没开白板也开地址：对话开着时用户会换白板，哪一次调用用不了就在那一次报错
    const other = await openLocalAgentWhiteboardTools(() => undefined);
    expect(other.servers).toHaveLength(1);
    expect(other.servers[0]).not.toEqual(tools.servers[0]);
    other.dispose();
  });
});
