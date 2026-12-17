import { beforeEach, expect, it, vi } from "vitest";
import type { Project } from "@/core/Project";
import type { AIObjectReferenceRegistry } from "./AIObjectReferenceRegistry";
const mocks = vi.hoisted(() => ({
  reading: "",
  stream: vi.fn(),
  response: vi.fn(),
  research: vi.fn(async () => "<whiteboard>board</whiteboard>"),
  tools: vi.fn<(...args: unknown[]) => object>(() => ({})),
}));
vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({ Settings: { aiModel: "configured-model" } }));
vi.mock("@/core/research/ReadingContext", () => ({ formatReadingContext: () => mocks.reading }));
vi.mock("./AIChatSessionStore", () => ({
  AIChatSessionStore: { getSessionMemory: async () => undefined },
  getAIChatProjectKey: () => "board",
}));
vi.mock("./AIObjectReferenceRegistry", () => ({ AIObjectReferenceRegistry: class {} }));
vi.mock("./AIProjectReferenceStore", () => ({ AIProjectReferenceStore: {} }));
vi.mock("./LocalAgentTransport", () => ({ LocalAgentTransport: class {} }));
vi.mock("./BuiltInToolAgentAdapter", () => ({ createBuiltInToolAgentTools: mocks.tools }));
vi.mock("./AIProvider", () => ({ createChatModel: () => ({}), mergeAIRequestHeaders: () => ({}) }));
vi.mock("./ResearchContext", () => ({
  buildResearchContext: mocks.research,
  estimateResearchContextTokens: (text: string) => text.length,
}));
vi.mock("ai", () => ({
  DefaultChatTransport: class {},
  generateText: vi.fn(),
  streamText: mocks.stream,
  convertToModelMessages: async (messages: unknown) => messages,
  pruneMessages: ({ messages }: { messages: unknown }) => messages,
  stepCountIs: () => undefined,
  wrapLanguageModel: ({ model }: { model: unknown }) => model,
}));
import { AIEngine } from "./AIEngine";

beforeEach(() => {
  mocks.reading = "";
  mocks.stream.mockReset().mockReturnValue({ toUIMessageStreamResponse: mocks.response });
  mocks.response.mockReset().mockReturnValue(new Response());
  mocks.research.mockReset().mockResolvedValue("<whiteboard>board</whiteboard>");
  mocks.tools.mockClear();
});

it("refreshes built-in AI reading context each turn without modifying messages, and snapshots it before async preparation", async () => {
  const engine = new AIEngine();
  const fetch = engine.createChatFetch({} as Project, {} as AIObjectReferenceRegistry);
  const messages = [{ id: "u1", role: "user", parts: [{ type: "text", text: "explain this" }] }];
  mocks.reading = "<reading-context>paper.pdf page 2 selection</reading-context>";
  mocks.research.mockImplementationOnce(async () => {
    mocks.reading = "<reading-context>different.pdf page 8</reading-context>";
    return "<whiteboard>board</whiteboard>";
  });
  await fetch("/chat", { body: JSON.stringify({ messages }) });
  expect(mocks.stream.mock.calls[0][0].system).toContain("paper.pdf page 2 selection");
  expect(mocks.stream.mock.calls[0][0].system).not.toContain("different.pdf");
  expect(mocks.stream.mock.calls[0][0].messages).toEqual(messages);
  expect(mocks.response.mock.calls[0][0].originalMessages).toEqual(messages);
  await fetch("/chat", { body: JSON.stringify({ messages }) });
  expect(mocks.stream.mock.calls[1][0].system).toContain("different.pdf page 8");
  mocks.reading = "";
  await fetch("/chat", { body: JSON.stringify({ messages }) });
  expect(mocks.stream.mock.calls[2][0].system).not.toContain("reading-context");
});

it("reads whichever board the user is looking at for each message, and keeps a turn on the board it started with", async () => {
  const engine = new AIEngine();
  const board = (title: string) =>
    ({ title, aiEngine: { prepareProjectReferences: vi.fn(async () => ({ of: title })) } }) as unknown as Project;
  const first = board("first.prg");
  const second = board("second.prg");
  const open = new Set([first, second]);
  let looking: Project | undefined = first;
  const host = {} as Project;
  const hostReferences = {} as AIObjectReferenceRegistry;
  const fetch = engine.createChatFetch(host, hostReferences, (previous) =>
    previous && open.has(previous) ? previous : looking,
  );
  const user = (id: string) => ({ id, role: "user", parts: [{ type: "text", text: "what is on this board" }] });
  const waiting = { id: "a1", role: "assistant", parts: [] };
  const send = (messages: unknown[]) => fetch("/chat", { body: JSON.stringify({ id: "chat-1", messages }) });
  const lastTools = () => mocks.tools.mock.calls.at(-1)!;
  const lastSystem = () => mocks.stream.mock.calls.at(-1)![0].system as string;

  await send([user("u1")]);
  expect(mocks.research).toHaveBeenLastCalledWith(first, undefined);
  expect(lastTools()).toEqual([first, { of: "first.prg" }, expect.objectContaining({ board: true })]);
  expect(lastSystem()).toContain("用户现在看的白板是「first」");

  // 这一轮等用户批准工具，期间用户切到了另一块：接着做时还是原来那块
  looking = second;
  await send([user("u1"), waiting]);
  expect(lastTools()[0]).toBe(first);

  // 新发的一条消息用现在看的这块
  await send([user("u1"), waiting, user("u2")]);
  expect(lastTools()).toEqual([second, { of: "second.prg" }, expect.objectContaining({ board: true })]);
  expect(lastSystem()).toContain("用户现在看的白板是「second」");

  // 原来那块被关掉了，接着做时落到现在看的
  open.delete(second);
  looking = first;
  await send([user("u1"), waiting, user("u2"), waiting]);
  expect(lastTools()[0]).toBe(first);

  // 一块白板都没开：按研究文件夹的对话来，不给白板工具
  looking = undefined;
  await send([user("u3")]);
  expect(mocks.research).toHaveBeenLastCalledWith(host, undefined);
  expect(lastTools()).toEqual([host, hostReferences, expect.objectContaining({ board: false })]);
  expect(lastSystem()).not.toContain("用户现在看的白板");
});
