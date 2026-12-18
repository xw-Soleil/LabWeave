// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  disk: new Map<string, string>(),
  root: "/research/课题",
  libraryTags: [] as string[],
  papers: [] as { title: string; detail: string; path: string }[],
  openDocuments: [] as { path: string; kind: "pdf" | "markdown"; title: string; page?: number }[],
  toastError: vi.fn(),
  storeImage: vi.fn(),
  drop: vi.fn(),
  boardAt: vi.fn<(x: number, y: number) => boolean>(() => false),
  preview: vi.fn<(root: string, url: string, deps?: unknown, options?: { retry?: boolean }) => Promise<unknown>>(
    async () => undefined,
  ),
  split: { board: false } as { board: boolean; edge?: "right" | "bottom" },
  placeBesideBoard: vi.fn(),
  joinBoard: vi.fn(),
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
    moveInspiration: (root: string, id: string, anchor: string, side: "before" | "after") =>
      actual.moveInspiration(root, id, anchor, side, io),
  };
});
// 不联网：每个测试自己决定有没有预览
vi.mock("./InspirationPreview", () => ({
  LINK_PREVIEW_EVENT: "research:inspiration-preview",
  linkPreviewState: () => undefined,
  loadLinkPreview: mocks.preview,
}));
vi.mock("./InspirationTab", () => ({
  useBoardSplit: () => mocks.split,
  placeInspirationBesideBoard: mocks.placeBesideBoard,
  joinInspirationWithBoard: mocks.joinBoard,
}));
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
vi.mock("sonner", () => ({ toast: { error: mocks.toastError, warning: vi.fn(), success: vi.fn(), info: vi.fn() } }));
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
  isBoardAtClientPoint: mocks.boardAt,
  revealPlacedInspiration: mocks.reveal,
  sendInspirationToBoard: vi.fn(),
}));
vi.mock("./Library", () => ({
  loadedLibraryTags: () => mocks.libraryTags,
  loadedLibraryPapers: () => mocks.papers,
}));
vi.mock("./NodeRecordMedia", () => ({
  importProjectImages: vi.fn(),
  loadProjectImagePreview: vi.fn(() => new Promise(() => undefined)),
  pasteProjectImage: vi.fn(),
  storeProjectImage: mocks.storeImage,
}));
vi.mock("./ReadingContext", async () => {
  const { atom } = await import("jotai");
  return { askAiAboutQuote: mocks.askAi, readingContextAtom: atom(null), openDocuments: () => mocks.openDocuments };
});
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => mocks.root,
    isInside: () => true,
    toRelative: (path: string) => path,
    toAbsolute: (path: string) => path,
  },
}));

import {
  INSPIRATION_ATTACHMENT_DIRECTORY,
  INSPIRATION_CHANGED_EVENT,
  parseInspirations,
  serializeInspirations,
  type Inspiration,
} from "./Inspiration";
import { SnipCaptureCard } from "./InspirationCapture";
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
const byLabel = <T extends HTMLElement>(label: string, within: ParentNode = host) =>
  within.querySelector<T>(`[aria-label='${label}']`)!;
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
    const preferences = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => preferences.get(key) ?? null,
      setItem: (key: string, value: string) => preferences.set(key, value),
    });
    mocks.disk.clear();
    mocks.root = "/research/课题";
    mocks.libraryTags = [];
    mocks.papers = [];
    mocks.openDocuments = [];
    mocks.split = { board: false };
    mocks.preview.mockImplementation(async () => undefined);
    host = document.createElement("div");
    document.body.append(host);
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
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

  it("is ready to type as soon as the page opens, with the image, link and paper buttons in view", async () => {
    await render();
    // 不用先点一下：光标已经在输入框里，下面那排按钮也一直在
    expect(document.activeElement).toBe(composer());
    expect(byLabel("inspiration.addImage").textContent).toBe("inspiration.attachImage");
    expect(composerButton("inspiration.attachLink")).toBeDefined();
    expect(composerButton("inspiration.attachDoc")).toBeDefined();
    expect(composerButton("inspiration.otherSource")).toBeDefined();
  });

  it("adds a link from the link box, and refuses what is not a web address", async () => {
    await render();
    await act(async () => composerButton("inspiration.attachLink")!.click());
    const linkBox = byLabel<HTMLInputElement>("inspiration.linkInput");
    expect(document.activeElement).toBe(linkBox);

    await act(async () => type(linkBox, "ftp://example.com"));
    await act(async () => void press(linkBox, "Enter"));
    expect(mocks.toastError).toHaveBeenCalledWith("inspiration.errors.badLink");
    expect(linkBox.value).toBe("ftp://example.com");

    await act(async () => type(linkBox, "https://www.zhihu.com/question/123"));
    await act(async () => void press(linkBox, "Enter"));
    expect(linkBox.value).toBe("");
    expect(host.textContent).toContain("inspiration.sites.zhihu_question");
    // 只有链接、没写字也能记下
    await act(async () => void press(composer(), "Enter"));
    await settle();
    expect(stored()[0].source).toMatchObject({ kind: "web", ref: "https://www.zhihu.com/question/123" });
  });

  it("picks an open PDF or a library paper as the source, down to the page", async () => {
    mocks.openDocuments = [{ path: "论文/RoFormer.pdf", kind: "pdf", title: "RoFormer", page: 7 }];
    mocks.papers = [
      { title: "Attention Is All You Need", detail: "Vaswani · 2017", path: "/library/items/a/paper.pdf" },
      // 已经开着的不再列第二遍
      { title: "RoFormer", detail: "Su · 2021", path: "论文/RoFormer.pdf" },
    ];
    await render();
    await act(async () => type(composer(), "图 2 的衰减曲线可以拿来对比"));
    // 先贴的网页不会因为换了出处就丢，挪进相关链接
    await act(async () => paste(composer(), "https://www.zhihu.com/question/123"));

    await act(async () => composerButton("inspiration.attachDoc")!.click());
    const options = () =>
      [...document.body.querySelectorAll<HTMLButtonElement>("[data-slot='popover-content'] button")].map(
        (option) => option.textContent,
      );
    expect(options()).toEqual(["RoFormerinspiration.page 7", "Attention Is All You NeedVaswani · 2017"]);
    await act(async () => type(byLabel<HTMLInputElement>("inspiration.docSearch", document.body), "attention"));
    expect(options()).toEqual(["Attention Is All You NeedVaswani · 2017"]);
    await act(async () => type(byLabel<HTMLInputElement>("inspiration.docSearch", document.body), "ro"));
    await act(async () =>
      document.body.querySelector<HTMLButtonElement>("[data-slot='popover-content'] button")!.click(),
    );
    await settle();
    expect(document.body.querySelector("[data-slot='popover-content']")).toBeNull();

    const page = byLabel<HTMLInputElement>("inspiration.docPage");
    expect(page.value).toBe("7");
    await act(async () => page.focus());
    await act(async () => type(page, "abc"));
    await act(async () => page.blur());
    expect(page.value).toBe("7");
    await act(async () => byLabel<HTMLInputElement>("inspiration.docPage").focus());
    await act(async () => type(byLabel<HTMLInputElement>("inspiration.docPage"), "12"));
    await act(async () => byLabel<HTMLInputElement>("inspiration.docPage").blur());
    await act(async () => void press(composer(), "Enter"));
    await settle();

    const [item] = stored();
    expect(item.source).toEqual({ kind: "pdf", ref: "论文/RoFormer.pdf", title: "RoFormer", page: 12 });
    expect(item.links).toEqual([{ url: "https://www.zhihu.com/question/123", title: "" }]);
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

  it("keeps favorites per project on this device without editing shared cards", async () => {
    const raw = serializeInspirations([
      card({ id: "a", text: "想法甲" }),
      card({ id: "b", text: "归档乙", archivedAt: "2026-12-06T10:00:00.000Z" }),
    ]);
    mocks.disk.set(file, raw);
    await render();
    await act(async () => button("inspiration.status.all")!.click());
    expect(cardTitles()).toEqual(["想法甲", "归档乙"]);
    await act(async () => byLabel<HTMLButtonElement>("inspiration.star", cards()[1]).click());
    expect(byLabel("inspiration.detail")).toBeNull();
    await act(async () => root.render(null));
    mocks.root = "/research/新项目";
    mocks.disk.set(file.replace("课题", "新项目"), raw);
    await render();
    await act(async () => button("inspiration.status.starred")!.click());
    expect(cards()).toHaveLength(0);
    await act(async () => root.render(null));
    mocks.root = "/research/课题";
    await render();
    await act(async () => button("inspiration.status.starred")!.click());
    expect(cardTitles()).toEqual(["归档乙"]);
    await act(async () => byLabel<HTMLButtonElement>("inspiration.unstar").click());
    expect(cards()).toHaveLength(0);
    expect(mocks.disk.get(file)).toBe(raw);
  });

  it("changes layout and order without replacing manual order", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", text: "先前记录" }),
        card({ id: "b", text: "最新记录", createdAt: "2026-12-06T10:00:00.000Z" }),
      ]),
    );
    await render();
    await act(async () => byLabel<HTMLButtonElement>("inspiration.listView").click());
    expect(cards()[0].className).not.toContain("h-[248px]");
    await act(async () => byLabel<HTMLButtonElement>("inspiration.orderRecent").click());
    expect(cardTitles()).toEqual(["最新记录", "先前记录"]);
    await act(async () => byLabel<HTMLButtonElement>("inspiration.gridView").click());
    expect(cards()[0].className).toContain("h-[248px]");
    await act(async () => byLabel<HTMLButtonElement>("inspiration.orderRecent").click());
    expect(cardTitles()).toEqual(["先前记录", "最新记录"]);
    expect(stored().map((item) => item.id)).toEqual(["a", "b"]);
  });

  it("isolates quick notes and reveals a new capture even when searching favorites", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", text: "快速记录" }),
        card({ id: "b", text: "有图", images: [{ path: "a.png", width: 60, height: 40, alt: "" }] }),
      ]),
    );
    await render();
    await act(async () => button("inspiration.sourceGroups.quick")!.click());
    expect(cardTitles()).toEqual(["快速记录"]);
    await act(async () => button("inspiration.status.starred")!.click());
    await act(async () => type(byLabel<HTMLInputElement>("inspiration.search"), "找不到"));
    await act(async () => type(composer(), "新记录"));
    await act(async () => void press(composer(), "Enter"));
    await settle();
    expect(cardTitles()[0]).toBe("新记录");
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

  it("keeps no empty box under the source in the detail pane, shows a saved quote as text and can drop it", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({
          id: "a",
          text: "视频里讲的",
          source: { kind: "video", ref: "https://www.bilibili.com/video/BV1g31hzKE31", title: "很长的视频标题" },
        }),
        card({
          id: "b",
          text: "论文里读到的",
          source: { kind: "pdf", ref: "论文/shaw.pdf", title: "Shaw 2018", page: 3, quote: "相对位置" },
        }),
      ]),
    );
    await render();
    const detail = () => host.querySelector<HTMLElement>("aside[aria-label='inspiration.detail']")!;

    await act(async () => cards()[0].click());
    // 出处下面只有时间点，没有另一个写东西的框
    expect(detail().querySelectorAll("textarea")).toHaveLength(1);
    expect(detail().querySelector("textarea")!.getAttribute("aria-label")).toBe("inspiration.edit");
    // 名字再长也只省略、不撑开：名字那一格能缩
    expect(detail().querySelector("b[title='很长的视频标题']")!.className).toContain("truncate");
    expect(detail().querySelector("b[title='很长的视频标题']")!.className).not.toContain("shrink-0");

    await act(async () => cards()[1].click());
    expect(detail().querySelectorAll("textarea")).toHaveLength(1);
    expect(detail().textContent).toContain("相对位置");
    await act(async () => byLabel<HTMLButtonElement>("inspiration.removeQuote").click());
    await settle();
    expect(stored().find((item) => item.id === "b")!.source).toEqual({
      kind: "pdf",
      ref: "论文/shaw.pdf",
      title: "Shaw 2018",
      page: 3,
    });
    expect(byLabel("inspiration.removeQuote")).toBeNull();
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

  describe("dragging a card", () => {
    // jsdom 不排版：页面 0～1000 宽；一行三张卡，第 n 张在第 n%3 列、第 n/3 行，每张 90 宽、90 高，间隔 10
    const pointer = (name: string, target: EventTarget, x: number, y: number) =>
      target.dispatchEvent(
        new MouseEvent(name, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y }),
      );
    const layout = () => {
      const page = host.firstElementChild as HTMLElement;
      page.getBoundingClientRect = () => ({ left: 0, top: 0, right: 1000, bottom: 1000 }) as DOMRect;
      for (const element of cards()) {
        // 卡片外面一层是拖动时的影子，再外面一层是整个卡片墙
        const cell = element.parentElement!;
        const index = [...cell.parentElement!.children].indexOf(cell);
        const left = (index % 3) * 100;
        const top = Math.floor(index / 3) * 100;
        element.getBoundingClientRect = () =>
          ({ left, right: left + 90, top, bottom: top + 90, height: 90, width: 90 }) as DOMRect;
        element.setPointerCapture = vi.fn();
      }
    };
    const drag = async (from: HTMLElement, path: [number, number][]) => {
      await act(async () => void pointer("pointerdown", from, 45, 50));
      for (const [x, y] of path) {
        layout();
        await act(async () => void pointer("pointermove", window, x, y));
      }
      const [x, y] = path.at(-1)!;
      await act(async () => void pointer("pointerup", window, x, y));
      await settle();
    };
    let original: typeof document.elementFromPoint;
    beforeEach(() => {
      original = document.elementFromPoint;
      document.elementFromPoint = (x: number, y: number) =>
        x < 1000
          ? (cards().find((element) => {
              const rect = element.getBoundingClientRect();
              return rect.left === Math.floor(x / 100) * 100 && rect.top === Math.floor(y / 100) * 100;
            }) ?? null)
          : null;
    });
    afterEach(() => {
      document.elementFromPoint = original;
    });

    it("reorders the cards and saves the new order, without offering a board when none is there", async () => {
      mocks.disk.set(
        file,
        serializeInspirations([
          card({ id: "a", text: "A" }),
          card({ id: "b", text: "B" }),
          card({ id: "c", text: "C" }),
        ]),
      );
      await render();
      layout();
      expect(cardTitles()).toEqual(["A", "B", "C"]);

      await act(async () => void pointer("pointerdown", cards()[0], 45, 50));
      layout();
      await act(async () => void pointer("pointermove", window, 250, 80));
      // 拖着的时候：A 排到 C 后面，原位留一个淡的影子；没有白板，不提示「松开放到白板」
      expect(cardTitles()).toEqual(["B", "C", "A"]);
      expect(cards()[2].parentElement!.className).toContain("opacity");
      expect(document.body.textContent).not.toContain("dropHint");
      await act(async () => void pointer("pointerup", window, 250, 80));
      await settle();

      expect(stored().map((item) => item.id)).toEqual(["b", "c", "a"]);
      expect(cardTitles()).toEqual(["B", "C", "A"]);
      expect(mocks.drop).not.toHaveBeenCalled();

      // 左半边：排到它前面
      layout();
      await drag(cards()[2], [[20, 50]]);
      expect(stored().map((item) => item.id)).toEqual(["a", "b", "c"]);

      // 一行放不下，换到下一行的位置
      mocks.disk.set(
        file,
        serializeInspirations(["a", "b", "c", "d", "e"].map((id) => card({ id, text: id.toUpperCase() }))),
      );
      window.dispatchEvent(new CustomEvent(INSPIRATION_CHANGED_EVENT, { detail: { root: mocks.root } }));
      await settle();
      expect(cardTitles()).toEqual(["A", "B", "C", "D", "E"]);
      layout();
      await drag(cards()[0], [[160, 150]]);
      expect(stored().map((item) => item.id)).toEqual(["b", "c", "d", "e", "a"]);
    });

    it("puts the card back when Escape is pressed", async () => {
      mocks.disk.set(file, serializeInspirations([card({ id: "a", text: "A" }), card({ id: "b", text: "B" })]));
      await render();
      layout();
      await act(async () => void pointer("pointerdown", cards()[0], 45, 50));
      layout();
      await act(async () => void pointer("pointermove", window, 150, 80));
      expect(cardTitles()).toEqual(["B", "A"]);
      await act(async () => void window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })));
      expect(cardTitles()).toEqual(["A", "B"]);
      expect(stored().map((item) => item.id)).toEqual(["a", "b"]);
    });

    it("offers and drops on a board only when one is under the pointer", async () => {
      mocks.disk.set(file, serializeInspirations([card({ id: "a", text: "拖我" })]));
      mocks.drop.mockResolvedValue(true);
      await render();
      layout();

      // 拖出页面，下面没有白板：松手什么都不做
      await drag(cards()[0], [[1200, 300]]);
      expect(mocks.drop).not.toHaveBeenCalled();

      mocks.boardAt.mockImplementation((x) => x > 1000);
      await act(async () => void pointer("pointerdown", cards()[0], 45, 50));
      layout();
      await act(async () => void pointer("pointermove", window, 1200, 300));
      expect(document.body.textContent).toContain("dropHint");
      await act(async () => void pointer("pointerup", window, 1200, 300));
      await settle();
      expect(mocks.drop).toHaveBeenCalledOnce();
      expect(mocks.drop.mock.calls[0][0]).toBe("/research/课题");
      expect(mocks.drop.mock.calls[0][1].id).toBe("a");
      expect(mocks.drop.mock.calls[0].slice(2)).toEqual([1200, 300]);
      expect(stored().map((item) => item.id)).toEqual(["a"]);
    });

    it("drags from the cover too, and a press without moving still opens it", async () => {
      const { open } = await import("@tauri-apps/plugin-shell");
      mocks.preview.mockImplementation(async () => ({
        status: "ready",
        preview: { title: "Study With Me", image: { path: "cover.png", width: 1280, height: 720 } },
      }));
      mocks.disk.set(
        file,
        serializeInspirations([
          card({ id: "a", text: "视频", source: { kind: "video", ref: "https://youtu.be/abc", title: "" } }),
        ]),
      );
      mocks.drop.mockResolvedValue(true);
      mocks.boardAt.mockImplementation((x) => x > 1000);
      await render();
      layout();
      const cover = cards()[0].querySelector<HTMLButtonElement>("button[title='Study With Me']")!;

      await act(async () => void pointer("pointerdown", cover, 45, 50));
      layout();
      await act(async () => void pointer("pointermove", window, 1200, 300));
      expect(document.body.textContent).toContain("dropHint");
      // 松手后浏览器紧跟着补一个 click，不能把视频打开
      await act(async () => {
        pointer("pointerup", window, 1200, 300);
        cover.click();
      });
      await settle();
      expect(mocks.drop).toHaveBeenCalledOnce();
      expect(mocks.drop.mock.calls[0][1].id).toBe("a");
      expect(open).not.toHaveBeenCalled();

      await new Promise((resolve) => setTimeout(resolve, 0));
      await act(async () => void pointer("pointerdown", cover, 45, 50));
      await act(async () => void pointer("pointerup", window, 46, 50));
      await act(async () => cover.click());
      expect(open).toHaveBeenCalledWith("https://youtu.be/abc");
    });
  });

  it("shows a web source's fetched title and cover, and opens the link from the cover", async () => {
    const { open } = await import("@tauri-apps/plugin-shell");
    mocks.preview.mockImplementation(async (_root, url) =>
      url.includes("bilibili")
        ? {
            status: "ready",
            preview: {
              title: "位置编码讲解",
              image: { path: ".workbench/灵感库附件/链接预览/a.png", width: 1146, height: 717 },
            },
          }
        : undefined,
    );
    mocks.disk.set(
      file,
      serializeInspirations([
        card({
          id: "a",
          text: "视频灵感",
          source: { kind: "video", ref: "https://www.bilibili.com/video/BV1g31hzKE31", title: "", time: 90 },
        }),
        card({ id: "b", text: "带图的", images: [{ path: "x.png", width: 10, height: 10, alt: "" }] }),
      ]),
    );
    await render();

    const [video, withImage] = cards();
    expect(video.textContent).toContain("位置编码讲解");
    const cover = video.querySelector<HTMLButtonElement>("button[title='位置编码讲解']")!;
    expect(cover.textContent).toContain("1:30");
    await act(async () => cover.click());
    expect(open).toHaveBeenCalledWith("https://www.bilibili.com/video/BV1g31hzKE31?t=90");
    // 卡片有自己的图就不放封面
    expect(withImage.querySelector("button[title='位置编码讲解']")).toBeNull();
  });

  it("says on the card why a link has no preview, and fetches it again when asked", async () => {
    const zhihu = "https://www.zhihu.com/question/1";
    mocks.preview.mockImplementation(async (_root, url, _deps, options) =>
      url === zhihu && !options?.retry
        ? { status: "failed", failure: { code: "status", status: 403 } }
        : { status: "loading" },
    );
    mocks.disk.set(
      file,
      serializeInspirations([card({ id: "a", text: "知乎上看到的", source: { kind: "web", ref: zhihu, title: "" } })]),
    );
    await render();

    const [linkCard] = cards();
    expect(linkCard.textContent).toContain("inspiration.previewFailed");
    expect(linkCard.textContent).toContain("zhihu.com/question/1");
    const retry = [...linkCard.querySelectorAll("button")].find(
      (button) => button.textContent === "inspiration.previewRetry",
    )!;
    await act(async () => retry.click());
    expect(mocks.preview).toHaveBeenLastCalledWith("/research/课题", zhihu, undefined, { retry: true });
    // 点重试不算点卡片：不打开详情
    expect(linkCard.getAttribute("aria-selected")).toBe("false");
  });

  it("gives every card the same size whatever it holds", async () => {
    mocks.disk.set(
      file,
      serializeInspirations([
        card({ id: "a", text: "只有一行" }),
        card({ id: "b", text: `很长的\n${"正文".repeat(200)}`, tags: ["一", "二", "三"] }),
        card({ id: "c", text: "带图的", images: [{ path: "x.png", width: 10, height: 10, alt: "" }] }),
      ]),
    );
    await render();
    const heights = cards().map((element) => /\bh-\[\d+px\]/.exec(element.className)?.[0]);
    expect(heights).toHaveLength(3);
    expect(new Set(heights)).toEqual(new Set(["h-[248px]"]));
  });

  it("puts the library beside the latest board, side by side or one above the other", async () => {
    await render();
    const right = byLabel<HTMLButtonElement>("inspiration.splitRight");
    const bottom = byLabel<HTMLButtonElement>("inspiration.splitBottom");
    // 没开白板：点不了，鼠标停上去说要先开白板
    expect(right.disabled && bottom.disabled).toBe(true);
    expect(right.title).toBe("inspiration.splitNeedsBoard");

    mocks.split = { board: true, edge: "bottom" };
    await render();
    expect(right.disabled).toBe(false);
    expect(right.getAttribute("aria-pressed")).toBe("false");
    expect(bottom.getAttribute("aria-pressed")).toBe("true");
    await act(async () => right.click());
    expect(mocks.placeBesideBoard).toHaveBeenCalledWith("right");
    // 已经按下去的那个再点一下：取消分屏，灵感库回到白板那一栏
    expect(bottom.title).toBe("inspiration.unsplit");
    await act(async () => bottom.click());
    expect(mocks.joinBoard).toHaveBeenCalledOnce();
    expect(mocks.placeBesideBoard).toHaveBeenCalledTimes(1);
  });

  describe("the idea card under a PDF snip", () => {
    const pixels = { arrayBuffer: async () => new Uint8Array([1, 2, 3]).buffer } as Blob;
    const snip = (loadImage: () => Promise<Blob>, onClose: () => void) =>
      act(async () =>
        root.render(
          <SnipCaptureCard
            frame={{ left: 700, bottom: 300 }}
            bounds={{ width: 800, height: 600 }}
            document={{ path: "论文/RoFormer.pdf", title: "RoFormer", page: 5 }}
            loadImage={loadImage}
            onClose={onClose}
          />,
        ),
      );

    it("takes the idea right away and saves the image with the PDF and page it came from", async () => {
      mocks.storeImage.mockResolvedValue({ path: ".workbench/灵感库附件/snip.webp", width: 640, height: 360 });
      const onClose = vi.fn();
      await snip(async () => pixels, onClose);
      await settle();

      const box = host.querySelector<HTMLElement>("[role='dialog']")!;
      // 框在右边：卡片贴着框的下边，往左收到不出阅读区
      expect([box.style.left, box.style.top, box.style.width]).toEqual(["392px", "308px", "400px"]);
      // 文献名只在出处那一行写一遍（放不下会省略），上面只写页码
      expect(box.firstElementChild!.textContent).toBe("inspiration.snip.titleinspiration.page 5");
      expect(box.textContent).toContain("RoFormer");
      // 小卡片里出处已经定了，不再给「文献位置」「加原文」，也不显示回车提示
      expect(composerButton("inspiration.attachImage")).toBeDefined();
      expect(composerButton("inspiration.attachLink")).toBeDefined();
      expect(composerButton("inspiration.attachDoc")).toBeUndefined();
      expect(composerButton("inspiration.addQuote")).toBeUndefined();
      expect(box.textContent).not.toContain("inspiration.enterToSave");
      expect(composer().placeholder).toBe("inspiration.snip.placeholder");
      expect(mocks.storeImage).toHaveBeenCalledWith(
        "/research/课题",
        INSPIRATION_ATTACHMENT_DIRECTORY,
        new Uint8Array([1, 2, 3]),
        "RoFormer",
      );
      expect(document.activeElement).toBe(composer());

      // 出处是截图的那一页，再贴链接也不换掉它
      await act(async () => paste(composer(), "https://www.zhihu.com/question/123"));
      await act(async () => type(composer(), "衰减曲线和我们的结果对得上"));
      await act(async () => void press(composer(), "Enter"));
      await settle();

      const [item] = stored();
      expect(item.text).toBe("衰减曲线和我们的结果对得上");
      expect(item.images).toEqual([{ path: ".workbench/灵感库附件/snip.webp", width: 640, height: 360, alt: "" }]);
      expect(item.source).toEqual({ kind: "pdf", ref: "论文/RoFormer.pdf", title: "RoFormer", page: 5 });
      expect(item.links).toEqual([{ url: "https://www.zhihu.com/question/123", title: "" }]);
      expect(onClose).toHaveBeenCalledOnce();
    });

    it("drops the snip on Escape without saving anything", async () => {
      mocks.storeImage.mockResolvedValue({ path: ".workbench/灵感库附件/snip.webp", width: 640, height: 360 });
      const onClose = vi.fn();
      await snip(async () => pixels, onClose);
      await settle();
      await act(async () => type(composer(), "写了一半"));
      await act(async () => void press(composer(), "Escape"));
      expect(onClose).toHaveBeenCalledOnce();
      expect(mocks.disk.has(file)).toBe(false);
    });

    it("says why and closes when the region can't be turned into an image", async () => {
      const onClose = vi.fn();
      await snip(async () => {
        throw new Error("nodeRecord.imageWriteFailed");
      }, onClose);
      await settle();
      expect(mocks.toastError).toHaveBeenCalledOnce();
      expect(onClose).toHaveBeenCalledOnce();
      expect(mocks.storeImage).not.toHaveBeenCalled();
    });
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
