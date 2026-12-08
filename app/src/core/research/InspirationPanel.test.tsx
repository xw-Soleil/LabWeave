// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  root: "/research/课题",
  libraryTags: [] as string[],
  toastError: vi.fn(),
  drop: vi.fn(),
  reveal: vi.fn(async () => undefined),
  askAi: vi.fn(),
  openDocument: vi.fn(async () => undefined),
}));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mocks.openDocument }));
// 页面下面读、改文件的代码是真的（Inspiration.ts），只把磁盘换成内存里的一张表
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
  return { store: createStore(), tabsAtom: atom([]), activeResourceTabAtom: atom(undefined) };
});
vi.mock("react-i18next", () => {
  const t = (key: string, options?: Record<string, unknown>) =>
    [
      key,
      ...["n", "board", "message", "tag"].map((name) => options?.[name]).filter((value) => value !== undefined),
    ].join(" ");
  return { useTranslation: () => ({ t }) };
});
// 和程序里一样是 zh_CN（不是合法的语言标签）：卡片上的日期、时间要能照常显示
vi.mock("i18next", () => ({ default: { exists: () => true, t: (key: string) => key, language: "zh_CN" } }));
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, warning: vi.fn(), success: vi.fn() } }));
vi.mock("@/components/ui/dialog", () => ({
  Dialog: Object.assign(() => null, { confirm: vi.fn(async () => true) }),
  DialogContent: () => null,
  DialogDescription: () => null,
  DialogTitle: () => null,
}));
vi.mock("@/components/overlay-host", () => ({ OverlayHost: { open: vi.fn() } }));
vi.mock("@/core/Project", () => ({ Project: class FakeProject {} }));
vi.mock("@/core/service/Settings", () => ({
  Settings: { watch: () => () => undefined, literatureLibraryPath: "/library" },
}));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("./BoardMenu", () => ({
  BoardMenu: ({ children }: { children: ReactNode }) => children,
  BoardSubMenu: () => null,
}));
vi.mock("./BoardPicker", () => ({ boardName: (board: { name: string }) => board.name }));
vi.mock("./InspirationToBoard", () => ({
  dropInspirationAtClientPoint: mocks.drop,
  revealPlacedInspiration: mocks.reveal,
  sendInspirationToBoard: vi.fn(),
}));
vi.mock("./Library", () => ({ loadedLibraryTags: () => mocks.libraryTags }));
vi.mock("./NodeRecordMedia", () => ({
  importProjectImages: vi.fn(),
  loadProjectImagePreview: vi.fn(() => new Promise(() => undefined)),
  pasteProjectImage: vi.fn(),
  storeProjectImage: vi.fn(),
}));
vi.mock("./ReadingContext", async () => {
  const { atom } = await import("jotai");
  return { askAiAboutQuote: mocks.askAi, readingContextAtom: atom(null) };
});
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => mocks.root,
    isInside: () => true,
    toRelative: (path: string) => path,
    toAbsolute: (path: string) => path,
  },
}));

import { parseInspirations, serializeInspirations, type Inspiration } from "./Inspiration";
import { dateLocale, openInspirationSource } from "./InspirationCard";
import InspirationPage from "./InspirationPanel";

const file = "/research/课题/.workbench/灵感库.json";
const stored = () => parseInspirations(mocks.disk.get(file));
const card = (overrides: Partial<Inspiration>): Inspiration => ({
  id: "a",
  kind: "idea",
  text: "想法",
  tags: [],
  images: [],
  links: [],
  forAi: false,
  author: "user",
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
  done: false,
  placed: [],
  ...overrides,
});

let host: HTMLDivElement;
let root: Root;

async function settle() {
  for (let round = 0; round < 8; round++) await act(async () => undefined);
}
async function render() {
  await act(async () => root.render(<InspirationPage />));
  await settle();
}
function type(field: HTMLTextAreaElement | HTMLInputElement, value: string) {
  const prototype = field instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, "value")!.set!.call(field, value);
  field.dispatchEvent(new Event("input", { bubbles: true }));
}
const press = (field: HTMLElement, key: string, init: KeyboardEventInit = {}) =>
  field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
function paste(field: HTMLElement, text: string) {
  const event = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(event, "clipboardData", { value: { items: [], getData: () => text } });
  field.dispatchEvent(event);
}
const byLabel = <T extends HTMLElement>(label: string) => host.querySelector<T>(`[aria-label='${label}']`)!;
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((element) => element.textContent?.trim().startsWith(name));
const cards = () => [...host.querySelectorAll<HTMLElement>("[data-inspiration-card]")];
const cardTitles = () => cards().map((element) => element.querySelector("p")!.textContent);
const composer = () => byLabel<HTMLTextAreaElement>("inspiration.composer");
// 输入框下面那一排种类按钮；左边筛选栏里也有同名的，要分开找
const composerButton = (name: string) =>
  [...composer().parentElement!.parentElement!.querySelectorAll("button")].find((element) =>
    element.textContent?.trim().startsWith(name),
  );

describe("InspirationPage", () => {
  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // jsdom 没有 ResizeObserver；不回调就一直按 1200 宽排：左边筛选栏，三列卡片
    globalThis.ResizeObserver = class {
      observe() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    vi.clearAllMocks();
    mocks.disk.clear();
    mocks.root = "/research/课题";
    mocks.libraryTags = [];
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

  it("saves the typed line with its #tags, and takes a link in the text out as the source", async () => {
    await render();
    expect(host.textContent).toContain("inspiration.empty");
    const box = composer();

    await act(async () => box.focus());
    await act(async () => composerButton("inspiration.kinds.question")!.click());
    await act(async () => type(box, "RoPE 能外推多远？ https://www.bilibili.com/video/BV1xx411c7mD?t=754 #位置编码"));
    await act(async () => void press(box, "Enter"));
    await settle();

    expect(box.value).toBe("");
    const [item] = stored();
    expect([item.kind, item.text, item.tags]).toEqual(["question", "RoPE 能外推多远？", ["位置编码"]]);
    expect(item.source).toMatchObject({ kind: "video", time: 754 });
    expect(item.source!.ref).toContain("BV1xx411c7mD");
    expect(cardTitles()).toEqual(["RoPE 能外推多远？"]);
    expect(cards()[0].textContent).toContain("位置编码");
    expect(cards()[0].textContent).toContain("12:34");
  });

  it("turns a pasted link into the source, and later ones into related links", async () => {
    await render();
    const box = composer();
    await act(async () => box.focus());

    await act(async () => paste(box, "https://www.zhihu.com/question/123"));
    await act(async () => paste(box, "https://github.com/a/b/issues/1"));
    expect(box.value).toBe("");
    expect(host.textContent).toContain("inspiration.sites.zhihu_question");
    await act(async () => type(box, "这里的推导有问题"));
    await act(async () => void press(box, "Enter"));
    await settle();

    const [item] = stored();
    expect(item.text).toBe("这里的推导有问题");
    expect(item.source).toMatchObject({ kind: "web", ref: "https://www.zhihu.com/question/123" });
    expect(item.links).toEqual([{ url: "https://github.com/a/b/issues/1", title: "" }]);
  });

  it("does not add an empty line or a line still being composed by an input method", async () => {
    await render();
    const box = composer();
    await act(async () => box.focus());
    await act(async () => void press(box, "Enter"));
    await act(async () => type(box, "pinyin"));
    await act(async () => void press(box, "Enter", { isComposing: true }));
    await settle();
    expect(mocks.disk.has(file)).toBe(false);
  });

  it("suggests tags used here and in the library while typing #", async () => {
    mocks.libraryTags = ["位置编码/RoPE", "Transformer"];
    mocks.disk.set(file, serializeInspirations([card({ id: "a", tags: ["位置编码"] })]));
    await render();
    const box = composer();
    await act(async () => box.focus());

    await act(async () => type(box, "试试 #位"));
    const options = () => [...host.querySelectorAll("[role='option']")].map((option) => option.textContent);
    expect(options()).toEqual(["位置编码", "位置编码/RoPE"]);

    await act(async () => void press(box, "ArrowDown"));
    await act(async () => void press(box, "Enter"));
    expect(box.value).toBe("试试 #位置编码/RoPE ");
    expect(options()).toEqual([]);
    // 刚才那下回车是选标签，不是保存
    expect(stored()).toHaveLength(1);
  });

  it("filters by status, kind and tag, and goes back to the board a card was sent to", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", kind: "idea", text: "想法甲", tags: ["位置编码/RoPE"] }),
        card({ id: "b", kind: "todo", text: "待办乙" }),
        card({
          id: "c",
          text: "已经发过去的",
          placed: [{ board: "主线", path: "主线.prg", nodeId: "n", at: "2026-12-05T11:00:00.000Z" }],
        }),
        card({ id: "d", kind: "question", text: "先放一边", archivedAt: "2026-12-05T12:00:00.000Z" }),
      ]),
    );
    await render();

    expect(cardTitles()).toEqual(["想法甲", "待办乙"]);
    expect(button("inspiration.status.open")!.textContent).toContain("2");

    await act(async () => button("inspiration.status.placed")!.click());
    expect(cardTitles()).toEqual(["已经发过去的"]);
    await act(async () => button("inspiration.placedOn 主线")!.click());
    expect(mocks.reveal).toHaveBeenCalledWith("/research/课题", expect.objectContaining({ id: "c" }), {
      board: "主线",
      path: "主线.prg",
      nodeId: "n",
      at: "2026-12-05T11:00:00.000Z",
    });

    await act(async () => button("inspiration.status.archived")!.click());
    expect(cardTitles()).toEqual(["先放一边"]);

    await act(async () => button("inspiration.status.open")!.click());
    await act(async () => button("inspiration.kinds.todo")!.click());
    expect(cardTitles()).toEqual(["待办乙"]);
    await act(async () => button("inspiration.kinds.todo")!.click());
    expect(cardTitles()).toEqual(["想法甲", "待办乙"]);

    // 标签树：「位置编码」下面挂着「RoPE」，点父级也筛得出子标签的卡
    expect(button("位置编码")!.textContent).toBe("位置编码1");
    expect(button("RoPE")!.textContent).toBe("RoPE1");
    await act(async () => button("位置编码")!.click());
    expect(cardTitles()).toEqual(["想法甲"]);
  });

  it("searches the text, tags and sources", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", text: "想法甲", tags: ["RoPE"] }),
        card({ id: "b", text: "待办乙", source: { kind: "other", ref: "", title: "组会 王老师提的" } }),
      ]),
    );
    await render();
    const search = byLabel<HTMLInputElement>("inspiration.search");

    await act(async () => type(search, "rope"));
    expect(cardTitles()).toEqual(["想法甲"]);
    await act(async () => type(search, "王老师"));
    expect(cardTitles()).toEqual(["待办乙"]);
    await act(async () => type(search, "没有这个"));
    expect(host.textContent).toContain("inspiration.emptyFiltered");
    await act(async () => byLabel<HTMLButtonElement>("inspiration.clearSearch").click());
    expect(cardTitles()).toHaveLength(2);
  });

  it("hands the card's text, quote, tags and source to the AI", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({
          text: "想法甲",
          tags: ["RoPE"],
          source: { kind: "pdf", ref: "论文/shaw.pdf", title: "Shaw 2018", page: 3, quote: "相对位置" },
        }),
      ]),
    );
    await render();

    await act(async () => byLabel<HTMLButtonElement>("inspiration.askAi").click());

    expect(mocks.askAi).toHaveBeenCalledWith([
      "想法甲",
      "",
      "「相对位置」",
      "inspiration.board.tags#RoPE",
      "inspiration.board.sourceShaw 2018 · inspiration.page 3",
    ]);
  });

  it("ticks a to-do, and edits the text, tags and links in the detail pane", async () => {
    mocks.disk.set(file, serializeInspirations([card({ id: "b", kind: "todo", text: "跑基线" })]));
    await render();

    await act(async () => host.querySelector<HTMLButtonElement>("[role='checkbox']")!.click());
    await settle();
    expect(stored()[0].done).toBe(true);
    expect(host.querySelector("[role='checkbox']")!.getAttribute("aria-checked")).toBe("true");
    // 勾选框不会顺手把详情打开
    expect(host.querySelector("aside[aria-label='inspiration.detail']")).toBeNull();

    await act(async () => cards()[0].click());
    expect(host.querySelector("aside[aria-label='inspiration.detail']")).not.toBeNull();

    const editor = byLabel<HTMLTextAreaElement>("inspiration.edit");
    await act(async () => editor.focus());
    await act(async () => type(editor, "跑两个基线 #实验"));
    await act(async () => editor.blur());
    await settle();
    expect([stored()[0].text, stored()[0].tags]).toEqual(["跑两个基线", ["实验"]]);

    const tagInput = byLabel<HTMLInputElement>("inspiration.addTag");
    await act(async () => type(tagInput, "消融"));
    await act(async () => void press(tagInput, "Enter"));
    await settle();
    expect(stored()[0].tags).toEqual(["实验", "消融"]);

    const linkInput = byLabel<HTMLInputElement>("inspiration.addLink");
    await act(async () => type(linkInput, "ftp://example.com"));
    await act(async () => void press(linkInput, "Enter"));
    expect(mocks.toastError).toHaveBeenCalledWith("inspiration.errors.badLink");
    await act(async () => type(linkInput, "https://arxiv.org/abs/2104.09864"));
    await act(async () => void press(linkInput, "Enter"));
    await settle();
    expect(stored()[0].links).toEqual([{ url: "https://arxiv.org/abs/2104.09864", title: "" }]);

    await act(async () => byLabel<HTMLButtonElement>("inspiration.closeDetail").click());
    expect(host.querySelector("aside[aria-label='inspiration.detail']")).toBeNull();
  });

  it("shows why the library can't be read instead of an empty list", async () => {
    mocks.disk.set(file, "{ not json");
    await render();
    expect(host.textContent).toContain("inspiration.loadFailed inspiration.errors.corrupt");
    expect(mocks.disk.get(file)).toBe("{ not json");
  });

  it("drops a dragged card on the board, but not when released over the page itself", async () => {
    mocks.disk.set(file, serializeInspirations([card({ id: "a", text: "拖我" })]));
    mocks.drop.mockResolvedValue(true);
    await render();
    const element = cards()[0];
    element.setPointerCapture = vi.fn();
    const page = host.firstElementChild as HTMLElement;
    page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 300, bottom: 600 }) as DOMRect;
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
    expect(mocks.drop.mock.calls[0][0]).toBe("/research/课题");
    expect(mocks.drop.mock.calls[0][1].id).toBe("a");
    expect(mocks.drop.mock.calls[0].slice(2)).toEqual([800, 300]);
  });

  it("opens a PDF or note source only when the file really is one, never hands other files to the system", async () => {
    await openInspirationSource({ kind: "pdf", ref: "论文/attention.pdf", title: "", page: 3 });
    expect(mocks.openDocument).toHaveBeenCalledWith("论文/attention.pdf", { pdf: { page: 3 } });
    mocks.openDocument.mockClear();
    for (const source of [
      { kind: "pdf" as const, ref: "/System/Applications/Calculator.app", title: "Attention is all you need" },
      { kind: "markdown" as const, ref: "C:\\Windows\\System32\\calc.exe", title: "笔记" },
      { kind: "pdf" as const, ref: "笔记/想法.md", title: "" },
    ]) {
      await expect(openInspirationSource(source)).rejects.toThrow("inspiration.badSource");
    }
    expect(mocks.openDocument).not.toHaveBeenCalled();
  });

  it("formats dates in every interface language instead of passing zh_CN-style codes to Intl", () => {
    for (const language of ["en", "zh_CN", "zh_TW", "zh_TWC", "id", "xx_unknown"]) {
      expect(() => new Date(0).toLocaleString(dateLocale(language))).not.toThrow();
    }
    expect(dateLocale("zh_CN")).toBe("zh-CN");
    expect(dateLocale()).toBe("zh-CN");
  });
});
