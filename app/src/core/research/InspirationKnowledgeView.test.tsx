// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Inspiration } from "./Inspiration";
import { ideaCollections } from "./InspirationKnowledge";
import { KnowledgeBrowser, KnowledgeDetail } from "./InspirationKnowledgeView";

const calls = vi.hoisted(() => ({ save: vi.fn(), ask: vi.fn(), select: vi.fn() }));
vi.mock("./Inspiration", async (original) => ({
  ...(await original<typeof import("./Inspiration")>()),
  updateInspiration: calls.save,
}));
vi.mock("./InspirationCard", () => ({ useInspirationText: () => (key: string) => key, showInspirationError: vi.fn() }));
vi.mock("./ReportModel", () => ({ getReportModel: () => ({ backend: "api", model: "test" }) }));
vi.mock("./ResearchReport", () => ({ askReportModel: calls.ask }));

const item: Inspiration = {
  id: "a",
  text: "芯片使用查找表",
  kind: "idea",
  tags: ["芯片"],
  links: [],
  images: [],
  placed: [],
  createdAt: "",
  updatedAt: "",
  done: false,
  forAi: false,
  author: "user",
};
const items = [item, { ...item, id: "b", text: "验证计划" }];
const common = { items, index: ideaCollections(items), onSelect: calls.select };
let host: HTMLDivElement;
let root: Root;

async function click(name: string) {
  const button = [...host.querySelectorAll("button")].find((el) => el.textContent?.includes(name));
  expect(button).toBeDefined();
  await act(async () => {
    button!.click();
    await vi.dynamicImportSettled();
  });
}
async function type(question: string) {
  const field = host.querySelector("input")!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(field, question);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("idea collection actions", () => {
  beforeEach(() => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.clearAllMocks();
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  });
  it("previews a summary only on request and stores it separately on acceptance", async () => {
    const insight = { title: "实现", summary: "利用查找表", tags: ["电路"] };
    calls.ask.mockResolvedValueOnce(JSON.stringify(insight));
    await act(async () => root.render(<KnowledgeDetail {...common} root="/test" item={item} />));
    await click("验证计划");
    expect(calls.select).toHaveBeenCalledWith("b");
    await click("knowledge.preview");
    expect(host.textContent).toContain("knowledge.disclosure");
    expect(calls.ask).not.toHaveBeenCalled();
    await click("knowledge.generate");
    expect(host.textContent).toContain(insight.summary);
    expect(calls.save).not.toHaveBeenCalled();
    await click("knowledge.keep");
    expect(calls.save).toHaveBeenCalledWith("/test", "a", { insight });
  });
  it("keeps questions local until sent, links valid quotes, and drops stale answers", async () => {
    calls.ask.mockResolvedValueOnce(
      JSON.stringify({ answers: [{ n: 1, answer: "查找表实现。", quote: "使用查找表" }] }),
    );
    const choose = vi.fn();
    await act(async () => root.render(<KnowledgeBrowser {...common} onChoose={choose} />));
    await click("芯片");
    expect(choose).toHaveBeenCalledWith(common.index.get("topic:芯片"));
    await type("哪款芯片用了查找表？");
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
    expect(boxes).toHaveLength(2);
    await act(async () => boxes[1].click());
    expect(calls.ask).not.toHaveBeenCalled();
    await click("knowledge.send");
    expect(calls.ask.mock.calls[0][1]).not.toContain("验证计划");
    expect(host.textContent).toContain("查找表实现。");
    await click("使用查找表");
    expect(calls.select).toHaveBeenCalledWith("a");
    await type("验证");
    expect(host.textContent).not.toContain("查找表实现。");
    expect(calls.ask).toHaveBeenCalledTimes(1);
  });
  it("aborts generation on close and never accepts a late answer", async () => {
    let finish!: (text: string) => void;
    calls.ask.mockImplementationOnce(
      () =>
        new Promise<string>((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => root.render(<KnowledgeDetail {...common} root="/test" item={item} />));
    await click("knowledge.preview");
    await click("knowledge.generate");
    await click("knowledge.close");
    expect(calls.ask.mock.calls[0][2].aborted).toBe(true);
    await act(async () => finish(JSON.stringify({ title: "旧回答", summary: "失效", tags: [] })));
    await click("knowledge.preview");
    expect(host.textContent).not.toContain("旧回答");
    expect(calls.save).not.toHaveBeenCalled();
  });
});
