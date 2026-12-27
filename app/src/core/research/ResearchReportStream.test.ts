import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  askReportModel,
  collectReportMaterials,
  generateResearchReport,
  type ReportProgress,
  type ReportRequest,
} from "./ResearchReport";

const mocks = vi.hoisted(() => ({ fetch: vi.fn(), agent: vi.fn(), write: vi.fn() }));
vi.mock("@tauri-apps/plugin-http", () => ({ fetch: mocks.fetch }));
vi.mock("@tauri-apps/plugin-fs", () => ({ exists: async () => false, mkdir: vi.fn(), writeFile: mocks.write }));
vi.mock("./ReportModel", () => ({ runReportAgent: mocks.agent }));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    aiApiFormat: "openai",
    aiApiBaseUrl: "https://test.invalid/v1",
    aiApiKey: "test",
    aiCustomHeaders: "",
    aiModel: "test-model",
  },
}));

const api = { backend: "api", model: "test-model" } as const;
const request: ReportRequest = {
  root: "/test",
  meta: { title: "组会", type: "组会", project: "课题", since: "", until: "2026-11-21", snapshot: "组会" },
  model: api,
};
const materials = collectReportMaterials();
materials.add({ path: "白板", label: "本周", text: "对比了两组实验" });
const reply = JSON.stringify({
  title: "进展",
  summary: "完成对比",
  chapters: ["实验"],
  slides: [
    {
      chapter: "实验",
      lead: ["对比"],
      sourceIds: ["S1"],
      notes: "结果",
      visual: { kind: "points", points: [{ title: "实验一" }, { title: "实验二" }] },
    },
  ],
});
const first = reply.slice(0, 18);
const events: ReportProgress[] = [];
const run = (options: Partial<ReportRequest> = {}) =>
  generateResearchReport({ ...request, onProgress: (event) => events.push(event), ...options }, materials.done());
const body = (index = 0) => JSON.parse(mocks.fetch.mock.calls[index][1].body);

function legacyReply() {
  return Response.json({
    choices: [{ index: 0, message: { role: "assistant", content: reply }, finish_reason: "stop" }],
  });
}

function streamedReply() {
  const chunks = [first, reply.slice(first.length)].map(
    (content, index) =>
      "data: " +
      JSON.stringify({ choices: [{ index: 0, delta: { content }, finish_reason: index === 1 ? "stop" : null }] }),
  );
  return new Response([...chunks, "data: [DONE]", ""].join("\n\n"), {
    headers: { "Content-Type": "text/event-stream" },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  events.length = 0;
});

describe("quick report conversation", () => {
  it("exposes real local agent deltas, not just the finished JSON", async () => {
    const model = { backend: "localAgent", agentId: "codex" } as const;
    mocks.agent.mockImplementationOnce(async (_model, _signal, selection) => {
      expect((await selection.blocks())[0].text).toContain(events[0].conversation!.messages[0].text);
      selection.onText(first);
      expect(events.at(-1)?.conversation?.messages.at(-1)).toEqual({ role: "assistant", text: first });
      selection.onText(reply.slice(first.length));
      return { text: reply, model };
    });
    await run({ model });
    expect(events.at(-1)?.conversation?.messages[1]).toEqual({ role: "assistant", text: reply });
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it("uses the actual API prompt and merges deltas without rewriting earlier snapshots", async () => {
    mocks.fetch.mockResolvedValueOnce(streamedReply());
    await run();
    expect(body().stream).toBe(true);
    const user = body().messages.find((message: { role: string }) => message.role === "user");
    const text = typeof user.content === "string" ? user.content : user.content[0].text;
    expect(events[0].conversation?.messages).toEqual([{ role: "user", text }]);
    expect(events[1].conversation?.messages[1]).toEqual({ role: "assistant", text: first });
    expect(events.at(-1)).toMatchObject({
      stage: "exporting",
      conversation: {
        messages: [
          { role: "user", text },
          { role: "assistant", text: reply },
        ],
      },
    });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("accepts a non-streaming JSON reply without billing the request twice", async () => {
    mocks.fetch.mockResolvedValueOnce(legacyReply());
    await run();
    expect(events.at(-1)?.conversation?.messages[1].text).toBe(reply);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
  });

  it("only retries without streaming when the endpoint rejects the stream option", async () => {
    mocks.fetch
      .mockResolvedValueOnce(new Response("stream is unsupported", { status: 400 }))
      .mockResolvedValueOnce(legacyReply());
    await run();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(body().stream).toBe(true);
    expect(body(1).stream).not.toBe(true);
    expect(events.at(-1)?.conversation?.messages).toHaveLength(2);
  });

  it("does not retry rate limits, expose server errors or write any files", async () => {
    mocks.fetch.mockResolvedValueOnce(new Response("internal rate limit details", { status: 429 }));
    await expect(run()).rejects.toThrow("researchReport.rateLimited");
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.write).not.toHaveBeenCalled();
    expect(JSON.stringify(events)).not.toContain("internal rate limit details");
  });

  it("does not resubmit an interrupted stream as a new request", async () => {
    const response = await streamedReply().text();
    const firstEvent = response.split("\n\n")[0];
    mocks.fetch.mockResolvedValueOnce(
      new Response(firstEvent + '\n\ndata: {"error":{"message":"stream interrupted"}}\n\n', {
        headers: { "Content-Type": "text/event-stream" },
      }),
    );
    await expect(run()).rejects.toThrow("researchReport.network");
    expect(events.at(-1)?.conversation?.messages.at(-1)).toEqual({ role: "assistant", text: first });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("stops immediately on cancellation while text is arriving", async () => {
    const controller = new AbortController();
    mocks.fetch.mockResolvedValueOnce(streamedReply());
    await expect(
      run({
        signal: controller.signal,
        onProgress(event) {
          events.push(event);
          if (event.conversation?.messages.at(-1)?.role === "assistant") controller.abort();
        },
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(events.at(-1)?.conversation?.messages.at(-1)).toEqual({ role: "assistant", text: first });
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(mocks.write).not.toHaveBeenCalled();
  });

  it("keeps the original non-streaming request for editing and callers without progress", async () => {
    mocks.fetch.mockResolvedValueOnce(legacyReply()).mockResolvedValueOnce(legacyReply());
    await expect(askReportModel(api, "缩短标题", new AbortController().signal)).resolves.toBe(reply);
    await run({ onProgress: undefined });
    expect(body().stream).not.toBe(true);
    expect(body(1).stream).not.toBe(true);
  });
});
