// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  root: "/research/课题",
  toastError: vi.fn(),
  drop: vi.fn(),
  hidePeek: vi.fn(),
}));
// 面板下面读、改文件的代码是真的（Inspiration.ts），只把磁盘换成内存里的一张表
vi.mock("./Inspiration", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./Inspiration")>();
  const io: import("./Inspiration").InspirationFiles = {
    read: async (path) => mocks.disk.get(path),
    write: async (path, text) => void mocks.disk.set(path, text),
  };
  return {
    ...actual,
    loadInspirations: (root: string) => actual.loadInspirations(root, io),
    addInspiration: (root: string, input: Parameters<typeof actual.addInspiration>[1]) =>
      actual.addInspiration(root, input, io),
    updateInspiration: (root: string, id: string, patch: Parameters<typeof actual.updateInspiration>[2]) =>
      actual.updateInspiration(root, id, patch, io),
    removeInspiration: (root: string, id: string) => actual.removeInspiration(root, id, io),
    clearInspirationPlaced: (root: string, id: string) => actual.clearInspirationPlaced(root, id, io),
  };
});
vi.mock("@/state", async () => {
  const { atom, createStore } = await import("jotai");
  return { store: createStore(), tabsAtom: atom([]) };
});
vi.mock("react-i18next", () => {
  const t = (key: string, options?: { n?: number; board?: string; message?: string }) =>
    `${key}${options?.n !== undefined ? ` ${options.n}` : ""}${options?.board ? ` ${options.board}` : ""}${options?.message ? ` ${options.message}` : ""}`;
  return { useTranslation: () => ({ t }) };
});
vi.mock("i18next", () => ({ default: { exists: () => true, t: (key: string) => key, language: "zh-CN" } }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError } }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { confirm: vi.fn(async () => true) } }));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: () => () => undefined } }));
vi.mock("@/core/subWindowOpen", () => ({ createSubWindow: vi.fn() }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: { focus: vi.fn(), close: vi.fn() } }));
vi.mock("./BoardMenu", () => ({ BoardSubMenu: () => null }));
vi.mock("./InspirationToBoard", () => ({
  dropInspirationAtClientPoint: mocks.drop,
  sendInspirationToBoard: vi.fn(),
}));
vi.mock("./ResearchFolder", () => ({ ResearchFolder: { getRoot: () => mocks.root } }));
vi.mock("./ResearchSession", () => ({ isTabVisibleInWorkspace: vi.fn(), markResearchPanelTab: vi.fn() }));
vi.mock("./SidePanels", () => ({ hidePeekForDrag: mocks.hidePeek }));

import { parseInspirations, serializeInspirations, type Inspiration } from "./Inspiration";
import InspirationPanel from "./InspirationPanel";

const file = "/research/课题/.workbench/灵感库.json";
const stored = () => parseInspirations(mocks.disk.get(file));
const card = (overrides: Partial<Inspiration>): Inspiration => ({
  id: "a",
  kind: "idea",
  text: "想法",
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
  done: false,
  placed: [],
  ...overrides,
});

let host: HTMLDivElement;
let root: Root;

async function settle() {
  for (let round = 0; round < 6; round++) await act(async () => undefined);
}
async function render() {
  await act(async () => root.render(<InspirationPanel />));
  await settle();
}
function type(field: HTMLTextAreaElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!;
  setter.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
const pressEnter = (field: HTMLElement) =>
  field.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((element) => element.textContent?.trim().startsWith(name));
const cardTexts = () => [...host.querySelectorAll("p.whitespace-pre-wrap")].map((element) => element.textContent);

describe("InspirationPanel", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    vi.clearAllMocks();
    mocks.disk.clear();
    mocks.root = "/research/课题";
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    host.remove();
  });

  it("asks for a project first when none is chosen", async () => {
    mocks.root = "";
    await render();
    expect(host.textContent).toBe("inspiration.noProject");
  });

  it("writes down what is typed as the chosen kind, newest first, and clears the box", async () => {
    await render();
    expect(host.textContent).toContain("inspiration.empty");
    const box = host.querySelector("textarea")!;

    await act(async () => type(box, "换个损失函数"));
    await act(async () => void pressEnter(box));
    await settle();
    await act(async () => button("inspiration.kinds.question")!.click());
    await act(async () => type(box, "为什么收敛慢？"));
    await act(async () => button("inspiration.add")!.click());
    await settle();

    expect(box.value).toBe("");
    expect(cardTexts()).toEqual(["为什么收敛慢？", "换个损失函数"]);
    expect(stored().map((item) => [item.kind, item.text])).toEqual([
      ["question", "为什么收敛慢？"],
      ["idea", "换个损失函数"],
    ]);
  });

  it("does not add an empty line or a line still being composed by an input method", async () => {
    await render();
    const box = host.querySelector("textarea")!;
    await act(async () => void pressEnter(box));
    await act(async () => type(box, "pinyin"));
    await act(
      async () =>
        void box.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, isComposing: true }),
        ),
    );
    await settle();
    expect(mocks.disk.has(file)).toBe(false);
  });

  it("filters by kind and keeps cards already on a board folded away", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", kind: "idea", text: "想法甲" }),
        card({ id: "b", kind: "todo", text: "待办乙" }),
        card({
          id: "c",
          kind: "idea",
          text: "已经发过去的",
          placed: [{ board: "主线", path: "主线.prg", nodeId: "n", at: "2026-12-05T11:00:00.000Z" }],
        }),
      ]),
    );
    await render();

    expect(cardTexts()).toEqual(["想法甲", "待办乙"]);
    expect(button("inspiration.filterAll")!.textContent).toContain("2");

    await act(async () => button("inspiration.placed 1")!.click());
    expect(cardTexts()).toEqual(["想法甲", "待办乙", "已经发过去的"]);
    expect(host.textContent).toContain("inspiration.placedOn 主线");

    const todoFilter = [...host.querySelectorAll("button")].filter((element) =>
      element.textContent?.startsWith("inspiration.kinds.todo"),
    )[1];
    await act(async () => todoFilter.click());
    expect(cardTexts()).toEqual(["待办乙"]);
  });

  it("ticks a to-do and edits a card in place", async () => {
    mocks.disk.set(file, serializeInspirations([card({ id: "b", kind: "todo", text: "跑基线" })]));
    await render();

    await act(async () => host.querySelector<HTMLButtonElement>("[role='checkbox']")!.click());
    await settle();
    expect(stored()[0].done).toBe(true);
    expect(host.querySelector("[role='checkbox']")!.getAttribute("aria-checked")).toBe("true");

    await act(
      async () =>
        void host
          .querySelector("p.whitespace-pre-wrap")!
          .dispatchEvent(new MouseEvent("dblclick", { bubbles: true, cancelable: true })),
    );
    const editor = host.querySelector<HTMLTextAreaElement>("textarea[aria-label='inspiration.edit']")!;
    expect(document.activeElement).toBe(editor);
    await act(async () => type(editor, "跑两个基线"));
    await act(async () => void pressEnter(editor));
    await settle();

    expect(stored()[0].text).toBe("跑两个基线");
    expect(cardTexts()).toEqual(["跑两个基线"]);
  });

  it("shows why the library can't be read instead of an empty list", async () => {
    mocks.disk.set(file, "{ not json");
    await render();
    expect(host.textContent).toContain("inspiration.loadFailed inspiration.errors.corrupt");
    expect(mocks.disk.get(file)).toBe("{ not json");
  });

  it("drops a dragged card on the board, but not when released over the panel itself", async () => {
    mocks.disk.set(file, serializeInspirations([card({ id: "a", text: "拖我" })]));
    mocks.drop.mockResolvedValue(true);
    await render();
    const element = host.querySelector<HTMLElement>("p.whitespace-pre-wrap")!.closest<HTMLElement>(".group")!;
    element.setPointerCapture = vi.fn();
    const panel = host.firstElementChild as HTMLElement;
    panel.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 600 }) as DOMRect;
    const pointer = (name: string, target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(
        new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }),
      );
    const drag = async (x: number, y: number) => {
      await act(async () => void pointer("pointerdown", element, 50, 50));
      await act(async () => void pointer("pointermove", window, x, y));
      await act(async () => void pointer("pointerup", window, x, y));
    };

    await drag(100, 200);
    expect(mocks.drop).not.toHaveBeenCalled();

    await drag(800, 300);
    expect(mocks.drop).toHaveBeenCalledOnce();
    expect(mocks.drop.mock.calls[0].slice(0, 1)).toEqual(["/research/课题"]);
    expect(mocks.drop.mock.calls[0][1].id).toBe("a");
    expect(mocks.drop.mock.calls[0].slice(2)).toEqual([800, 300]);
  });
});
