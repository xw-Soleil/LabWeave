// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReportChat } from "./ReportChat";
import type { ReportConversation } from "./ResearchReport";

// 真实渲染 Markdown 和复选框。只替换翻译和应用外的入口，避免测试依赖用户环境。
const external = vi.hoisted(() => ({ open: vi.fn(), fetch: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: external.open }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({
    t: (key: string, options?: { selected: number; total: number }) =>
      key === "reportAssets.attach" ? `${key} ${options?.selected}/${options?.total}` : key,
  }),
}));

const reserve = [
  { id: "I4", label: "对照组" },
  { id: "I5", label: "消融图" },
  { id: "I40", label: "原始数据" },
];
const markdown = [
  "## 本周进展",
  "**基线**与实验组比较，见 I4。",
  "",
  "| 组别 | 误差 |",
  "| --- | --- |",
  "| A | 0.12 |",
  "",
  "### 待核实",
  "![实验图](https://example.invalid/chart.png) [引文](https://example.invalid/paper)",
  '<img src="https://example.invalid/raw.png">',
].join("\n");

let host: HTMLDivElement;
let root: Root;
const render = (chat: ReportConversation, active = true) =>
  act(async () => root.render(<ReportChat chat={chat} model="Codex" active={active} />));
const click = (element: HTMLElement) => act(async () => element.click());
const button = (key: string) =>
  [...host.querySelectorAll("button")].find((item) => item.textContent === "report.studio." + key)!;
const preview = () => host.querySelector<HTMLElement>('article[aria-label="report.studio.preview"]')!;
const field = (key: "add" | "draft") =>
  host.querySelector<HTMLTextAreaElement>(`textarea[aria-label="report.studio.${key}"]`)!;
const change = (element: HTMLTextAreaElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
const checkboxes = () => [...host.querySelectorAll<HTMLButtonElement>('[role="checkbox"]')];
const selected = () => checkboxes().map((item) => item.getAttribute("aria-checked") === "true");

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", external.fetch);
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("research presentation conversation", () => {
  it("renders a readable Markdown draft and jumps to the chosen heading", async () => {
    const respond = vi.fn();
    await render({ phase: "summary", gate: { draft: markdown, respond }, messages: [] });
    expect(preview().querySelector("strong")?.textContent).toBe("基线");
    expect(preview().querySelector("table tbody tr td:last-child")?.textContent).toBe("0.12");
    expect(field("draft")).toBeNull();
    const menu = host.querySelector<HTMLSelectElement>('select[aria-label="reportAssets.navigation"]')!;
    expect([...menu.options].slice(1).map((o) => o.text)).toEqual(["本周进展", "待核实"]);
    const target = preview().querySelector("h3")!;
    target.scrollIntoView = vi.fn();
    await act(async () => {
      menu.value = "1";
      menu.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(respond).not.toHaveBeenCalled();
  });

  it("keeps remote images and links inert in both the preview and the live thread", async () => {
    await render({
      phase: "outline",
      gate: { draft: markdown, respond: vi.fn() },
      messages: [
        { role: "user", text: "请对照原图\n补充内容" },
        { role: "tool", text: "读取素材清单" },
        { role: "assistant", text: markdown },
      ],
    });
    const inert = () => {
      expect(host.textContent).toContain("实验图");
      expect(host.textContent).toContain("引文");
      expect(host.querySelector("img, a[href], iframe, source, video")).toBeNull();
      expect(external.fetch).not.toHaveBeenCalled();
      expect(external.open).not.toHaveBeenCalled();
    };
    inert();
    await click(button("conversation"));
    expect(host.querySelector('[role="log"]')?.textContent).toContain("Codex");
    expect(host.textContent).toContain("读取素材清单");
    expect(host.querySelector("details")?.textContent).toContain("补充内容");
    inert();
  });

  it("passes the latest edited draft and feedback to the discussion, preserving manual image overrides", async () => {
    const respond = vi.fn();
    await render({ phase: "summary", gate: { draft: markdown, reserve, respond }, messages: [] });
    await click(button("edit"));
    const revised = "## 研究目标\n请看 I5，AI4 和 I40x 是变量名。";
    await change(field("draft"), revised);
    await click(button("conversation"));
    await click(button("preview"));
    expect(preview().querySelector("h2")?.textContent).toBe("研究目标");
    expect(host.querySelector("select")).toBeNull();
    await click(host.querySelector("summary")!);
    expect(selected()).toEqual([false, true, false]);
    await click(checkboxes()[1]);
    await click(checkboxes()[2]);
    await change(field("add"), "  比较 I4 和 I5，另一个候选是 I9。  ");
    expect(selected()).toEqual([true, false, true]);
    expect(host.querySelector("summary")?.textContent).toContain("2/3");
    expect(button("approveSummary")).toBeUndefined();
    await click(button("revise"));
    expect(respond).toHaveBeenCalledExactlyOnceWith(revised, "比较 I4 和 I5，另一个候选是 I9。", ["I4", "I40"]);
    expect(field("add").value).toBe("");
  });

  it("confirms each gate explicitly, does not carry overrides to the next gate and rejects a blank draft", async () => {
    const summary = vi.fn();
    const outline = vi.fn();
    await render({ phase: "summary", gate: { draft: markdown, reserve, respond: summary }, messages: [] });
    expect(selected()).toEqual([true, false, false]);
    await click(host.querySelector("summary")!);
    await click(checkboxes()[0]);
    await click(button("approveSummary"));
    expect(summary).toHaveBeenCalledExactlyOnceWith(markdown, undefined, []);
    await render({ phase: "outline", gate: { draft: "大纲 I4", reserve, respond: outline }, messages: [] });
    expect(preview().textContent).toContain("大纲");
    expect(selected()).toEqual([true, false, false]);
    await click(button("edit"));
    await change(field("draft"), "  ");
    expect(button("approveOutline").disabled).toBe(true);
    await change(field("draft"), "修改后的大纲 I40");
    await click(button("approveOutline"));
    expect(outline).toHaveBeenCalledExactlyOnceWith("修改后的大纲 I40", undefined, ["I40"]);
  });

  it("keeps a failed export in the live conversation and retries only on explicit confirmation", async () => {
    const respond = vi.fn();
    await render({
      phase: "produce",
      gate: { draft: "", respond },
      messages: [{ role: "assistant", text: "请核对检查记录" }],
    });
    expect(preview()).toBeNull();
    expect(host.querySelector('[role="log"]')?.textContent).toContain("请核对检查记录");
    expect(host.textContent).toContain("report.studio.missing");
    expect(respond).not.toHaveBeenCalled();
    await click(button("continue"));
    expect(respond).toHaveBeenCalledExactlyOnceWith("report.studio.retry");
  });

  it("queues supplementary instructions during production, respecting IME composition and read-only mode", async () => {
    const supplement = vi.fn();
    const chat: ReportConversation = {
      phase: "produce",
      supplement,
      messages: [{ role: "assistant", text: "排版中" }],
    };
    await render(chat);
    expect(button("reply").disabled).toBe(true);
    await change(field("add"), "  放大图例  ");
    const submit = (isComposing: boolean) =>
      act(async () => {
        field("add").dispatchEvent(
          new KeyboardEvent("keydown", { bubbles: true, key: "Enter", metaKey: true, isComposing }),
        );
      });
    await submit(true);
    expect(supplement).not.toHaveBeenCalled();
    await submit(false);
    expect(supplement).toHaveBeenCalledExactlyOnceWith("放大图例");
    expect(field("add").value).toBe("");
    expect(host.querySelector('[title="放大图例"]')?.textContent).toContain("report.studio.feedback");
    await change(field("add"), "保留讲稿");
    await click(button("reply"));
    expect(supplement).toHaveBeenLastCalledWith("保留讲稿");
    expect(host.textContent).toContain("· 2");
    await render(chat, false);
    expect(host.textContent).toContain("排版中");
    expect(field("add")).toBeNull();
    expect(button("reply")).toBeUndefined();
  });
});
