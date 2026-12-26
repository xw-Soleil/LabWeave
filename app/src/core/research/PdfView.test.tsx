// @vitest-environment jsdom
import { PdfActionType, PdfAnnotationSubtype, PdfZoomMode, type PdfPageObject } from "@embedpdf/models";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  error: vi.fn(),
  writeText: vi.fn(),
  open: vi.fn(),
  annotationLoad: vi.fn(),
  annotationSave: vi.fn(),
  labelOpen: vi.fn(),
  closeAnswer: vi.fn(),
  sendExcerpt: vi.fn(),
  warning: vi.fn(),
  info: vi.fn(),
  projectRoot: "/r",
  snipCard: vi.fn(),
  encode: vi.fn(),
  pageText: vi.fn<(index: number) => string>(() => ""),
}));
// 截图后的小卡片（灵感库那一套）在 InspirationPanel.test 里测；这里只看阅读器交给它什么
vi.mock("./InspirationCapture", () => ({
  SnipCaptureCard: (props: unknown) => {
    mocks.snipCard(props);
    return null;
  },
}));
vi.mock("./FileCardContent", async (original) => ({ ...(await original<object>()), encodePixels: mocks.encode }));
vi.mock("./PdfExcerpt", () => ({ sendPdfExcerpt: mocks.sendExcerpt }));
vi.mock("./BoardPicker", () => ({
  listBoards: async () => [
    { key: "tab-1", name: "Reading", folder: "", open: true },
    { key: "/r/notes/ideas.prg", name: "Ideas", folder: "notes", open: false },
  ],
}));
vi.mock("./PdfAnnotationStore", async (original) => {
  const module = await original<typeof import("./PdfAnnotationStore")>();
  return {
    ...module,
    loadAnnotationStore: async () =>
      new module.PdfAnnotationStore({ kind: "external", pathKey: "a".repeat(64) }, await mocks.annotationLoad(), {
        load: mocks.annotationLoad,
        save: mocks.annotationSave,
        move: vi.fn(),
      }),
  };
});
vi.mock("./PdfReader", async (original) => ({ ...(await original<object>()), readPdfBuffer: mocks.read }));
vi.mock("./PdfDocument", async (original) => ({
  ...(await original<object>()),
  openPdfDocument: mocks.labelOpen,
}));
vi.mock("@/core/research/ResearchFolder", () => ({
  ResearchFolder: { ensureRootRegistered: vi.fn(), isInside: () => false, getRoot: () => mocks.projectRoot },
  notifyResearchFilesChanged: vi.fn(),
}));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/service/Telemetry", () => ({ Telemetry: {} }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { buttons: mocks.closeAnswer } }));
vi.mock("i18next", () => ({
  default: {
    t: (key: string, options: Record<string, unknown>) =>
      key.endsWith("searchCount") ? `${options.current} / ${options.total}` : key,
  },
}));
vi.mock("sonner", () => ({ toast: { error: mocks.error, warning: mocks.warning, info: mocks.info } }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mocks.writeText }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.open }));
import { activeTabAtom, store, tabsAtom } from "@/state";
import { readingContextAtom } from "./ReadingContext";
import * as documentFile from "./DocumentFile";
import { DocumentTab, openDocumentFile } from "./DocumentTab";
import DocumentView from "./DocumentView";
import { annotationColors, newAnnotation } from "./PdfAnnotations";
import { emitResearchEvent } from "./ResearchShell";

class TestWorker extends EventTarget {
  static instances: TestWorker[] = [];
  static heldMethods = new Set<string>();
  static ready = true;
  static externalAnnotations = false;
  terminate = vi.fn();
  postMessage = vi.fn((request: { id: string; type: string; data: { name: string; args: any[] } }) => {
    if (request.type !== "ExecuteRequest" || this.terminate.mock.calls.length) return;
    const { name, args } = request.data;
    if (TestWorker.heldMethods.has(name)) return;
    let value: unknown = true;
    if (name === "openDocumentBuffer")
      value = {
        id: args[0].id,
        pageCount: 8,
        isEncrypted: false,
        isOwnerUnlocked: true,
        permissions: 0xffffffff,
        normalizedRotation: true,
        pages: Array.from({ length: 8 }, (_, index) => ({
          index,
          size: { width: 600, height: 800 },
          rotation: 0,
          objectNumber: index + 1,
        })),
      };
    if (name === "getBookmarks")
      value = {
        bookmarks: [
          {
            title: "Introduction",
            target: {
              type: "destination",
              destination: { pageIndex: 2, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
            },
          },
        ],
      };
    if (name === "renderPage" || name === "renderPageRect") value = new Blob(["test"], { type: "image/bmp" });
    // 真的后台线程里没有画布：要它压成 bmp 以外的格式会失败，只有原始像素和 bmp 给得出来
    if (name === "renderPageRect" && args[3]?.imageType !== "image/bmp") {
      this.send({
        id: request.id,
        type: "ExecuteResponse",
        data: { type: "error", value: { type: "reject", reason: { code: 1, message: "ImageConverterError" } } },
      });
      return;
    }
    if (name === "renderPageRectRaw") value = { data: new Uint8ClampedArray(8), width: 2, height: 1 };
    if (name === "getPageGeometry")
      value = {
        runs: [80, 110].map((y, row) => ({
          rect: { x: 40, y, width: 40, height: 12 },
          charStart: row * 4,
          // 松框（按字体声明的高度）12 高，贴着字的紧框只有中间 7 高
          glyphs: Array.from({ length: 4 }, (_, index) => ({
            x: 40 + index * 10,
            y,
            width: 10,
            height: 12,
            flags: 0,
            tightX: 40 + index * 10,
            tightY: y + 3,
            tightWidth: 10,
            tightHeight: 7,
          })),
        })),
      };
    if (name === "getTextSlices") value = ["test\nnext"];
    if (name === "extractText") value = mocks.pageText(args[1][0]);
    if (name === "getPageAnnotations")
      value =
        args[1].index === 0
          ? [
              { type: "action", action: { type: PdfActionType.URI, uri: "https://example.com/paper" } },
              { type: "destination", destination: { pageIndex: 2, zoom: { mode: PdfZoomMode.FitPage }, view: [] } },
              { type: "action", action: { type: PdfActionType.URI, uri: "javascript:alert(1)" } },
              { type: "action", action: { type: PdfActionType.URI, uri: "file:///secret.pdf" } },
              { type: "action", action: { type: PdfActionType.LaunchAppOrOpenFile, path: "C:\\secret.pdf" } },
            ].map((target, index) => ({
              type: PdfAnnotationSubtype.LINK,
              id: String(index),
              pageIndex: 0,
              rect: { origin: { x: 100, y: 100 + index * 20 }, size: { width: 80, height: 15 } },
              target,
            }))
          : [];
    if (name === "getPageAnnotations" && TestWorker.externalAnnotations && args[1].index === 0)
      value = [
        ...(value as unknown[]),
        {
          type: PdfAnnotationSubtype.HIGHLIGHT,
          id: "embedded-highlight",
          pageIndex: 0,
          rect: { origin: { x: 40, y: 80 }, size: { width: 40, height: 12 } },
          color: "#ffd400",
          contents: "A comment embedded in the original PDF",
        },
      ];
    if (name === "searchAllPages")
      value = {
        total: 2,
        results: [1, 4].map((pageIndex) => ({
          pageIndex,
          charIndex: 0,
          charCount: 4,
          rects: [{ origin: { x: 40, y: 80 }, size: { width: 50, height: 12 } }],
        })),
      };
    queueMicrotask(() => this.send({ id: request.id, type: "ExecuteResponse", data: { type: "result", value } }));
  });
  constructor(
    readonly url: URL,
    readonly options: WorkerOptions,
  ) {
    super();
    TestWorker.instances.push(this);
    if (TestWorker.ready) queueMicrotask(() => this.send({ id: "0", type: "ReadyResponse" }));
  }
  send(data: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
}

let root: Root;
let container: HTMLDivElement;
let resize: (() => void)[];
let shownTabs: DocumentTab[];
beforeEach(() => {
  vi.clearAllMocks();
  // 多个用例打开相同的虚拟路径，不能把上一次搜索后的阅读位置传给下一次。
  const positions = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => positions.get(key) ?? null,
    setItem: (key: string, value: string) => positions.set(key, value),
  });
  TestWorker.instances = [];
  TestWorker.heldMethods.clear();
  TestWorker.ready = true;
  TestWorker.externalAnnotations = false;
  resize = [];
  shownTabs = [];
  mocks.projectRoot = "/r";
  mocks.annotationLoad.mockResolvedValue({ annotations: [], revision: null });
  mocks.annotationSave.mockImplementation(async (_target, _revision, annotations) => ({
    annotations,
    revision: crypto.randomUUID(),
  }));
  mocks.read.mockImplementation(async () => new ArrayBuffer(16));
  mocks.labelOpen.mockResolvedValue({
    document: { getPageLabels: async () => ["iv", "v", "1", "2", "3", "4", "5", "6"] },
    run: (promise: Promise<unknown>) => promise,
    destroy: async () => {},
  });
  mocks.writeText.mockResolvedValue(undefined);
  mocks.open.mockResolvedValue(undefined);
  vi.stubGlobal("Worker", TestWorker);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private callback: () => void;
      // 弹出菜单的定位代码会去拆回调的第一个参数（一组尺寸记录），给它一个空的
      constructor(callback: (entries: unknown[]) => void) {
        this.callback = () => callback([]);
        resize.push(this.callback);
      }
      observe() {
        queueMicrotask(this.callback);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      disconnect() {}
    },
  );
  vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(800);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(600);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
    x: 0,
    y: 0,
    left: 0,
    top: 0,
    right: 800,
    bottom: 600,
    width: 800,
    height: 600,
    toJSON() {},
  });
  HTMLElement.prototype.scrollTo = vi.fn(function (this: HTMLElement, options?: ScrollToOptions | number) {
    if (typeof options === "object") {
      this.scrollTop = options.top ?? 0;
      this.scrollLeft = options.left ?? 0;
    }
  });
  URL.createObjectURL = vi.fn(() => "blob:test");
  URL.revokeObjectURL = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  for (const tab of shownTabs) await tab.dispose();
  container.remove();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const button = (key: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="document.${key}"]`)!;
/** 按下「发到白板」，等白板列表出来，返回里面能点的各项 */
async function boardMenu(trigger: HTMLElement) {
  Element.prototype.scrollIntoView = vi.fn();
  await act(async () => trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
  const items = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]:not([data-disabled])')];
  await vi.waitFor(() => expect(items().length).toBeGreaterThan(0));
  return items();
}
async function show(tab: DocumentTab) {
  shownTabs.push(tab);
  store.set(tabsAtom, shownTabs);
  store.set(activeTabAtom, tab);
  await act(async () => {
    root.render(<DocumentView tab={tab} />);
  });
  await act(async () => {
    await vi.waitFor(() => expect(button("pdf.search")).not.toBeNull());
  });
  await act(async () => {
    container.querySelectorAll("img").forEach((image) => image.dispatchEvent(new Event("load")));
  });
}
async function click(key: string) {
  await act(async () => button(key).click());
}
/** 刚打开时缩放还要重算几次；测试里的滚动是假的，重算会把刚跳到的页拉回第 1 页，所以没跳成就再点 */
async function jump(target: HTMLElement, page: string) {
  await vi.waitFor(
    async () => {
      await act(async () => target.click());
      expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value).toBe(page);
    },
    { timeout: 4000 },
  );
}
async function key(target: Element, name: string, extra: KeyboardEventInit = {}) {
  const event = new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true, ...extra });
  await act(async () => {
    target.dispatchEvent(event);
  });
  return event;
}
async function type(input: HTMLInputElement, text: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, text);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("EmbedPDF reading tabs with real plugins", () => {
  it("toggles the sidebar without replacing the viewport or losing the current page, zoom and search", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation = { page: 5, scale: 1.8 };
    await show(tab);
    const viewport = container.querySelector(".pg-document-pdf")!;
    await click("nextPage");
    await click("pdf.search");
    const input = container.querySelector<HTMLInputElement>('[aria-label="document.pdf.searchQuery"]')!;
    expect(container.querySelector("aside")).toBeNull();
    for (const open of [true, false]) {
      await click("pdf.sidebar");
      expect(!!container.querySelector("aside")).toBe(open);
      expect(container.querySelector(".pg-document-pdf")).toBe(viewport);
      expect(container.contains(input)).toBe(true);
      expect(button("pdf.sidebar").getAttribute("aria-expanded")).toBe(String(open));
      expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')?.value).toBe("6");
      expect(button("pdf.zoom").textContent).toBe("180%");
    }
    expect(TestWorker.instances).toHaveLength(1);
    expect(TestWorker.instances[0].terminate).not.toHaveBeenCalled();
  });

  it("keeps one labelled sidebar toggle and restores the last section after closing", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    const toggle = button("pdf.sidebar");
    expect(toggle.textContent).toBe("document.pdf.sidebar");
    expect(button("pdf.thumbnails")).toBeNull();
    expect(button("pdf.outline")).toBeNull();
    await click("pdf.sidebar");
    const panel = container.querySelector("aside")!;
    expect(toggle.getAttribute("aria-controls")).toBe(panel.id);
    const active = () => container.querySelector('aside [role="tab"][aria-selected="true"]')!.textContent;
    expect(active()).toBe("document.pdf.thumbnails");
    await act(async () => {
      panel
        .querySelectorAll('[role="tab"]')[1]
        .dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    expect(active()).toBe("document.pdf.outline");
    expect(panel.contains(button("pdf.closeSidebar"))).toBe(true);
    await click("pdf.closeSidebar");
    expect(container.querySelector("aside")).toBeNull();
    expect(document.activeElement).toBe(toggle);
    await click("pdf.sidebar");
    expect(active()).toBe("document.pdf.outline");
    await click("pdf.annotations");
    expect(active()).toBe("document.pdf.annotations");
  });

  it("shows the annotation tools and opens filters directly in the reader", async () => {
    TestWorker.externalAnnotations = true;
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    expect(container.querySelector("aside")).toBeNull();
    const toolbar = button("annotation.select").closest('[role="toolbar"]')!;
    expect(toolbar.classList.contains("hidden")).toBe(false);
    for (const tool of [
      "select",
      "highlight",
      "underline",
      "note",
      "text",
      "image",
      "ink",
      "eraser",
      "color",
      "undo",
      "redo",
    ]) {
      expect(toolbar.contains(button(`annotation.${tool}`))).toBe(true);
    }
    expect(toolbar.contains(button("save"))).toBe(true);
    expect(toolbar.contains(button("reload"))).toBe(true);
    expect(button("pdf.copy")).not.toBeNull();
    await click("annotation.highlight");
    expect(button("annotation.highlight").getAttribute("aria-pressed")).toBe("true");
    await boardMenu(button("modes.more"));
    const toggle = document.querySelector<HTMLElement>('[role="menuitemcheckbox"]')!;
    await act(async () => toggle.click());
    expect(toolbar.classList.contains("hidden")).toBe(true);
    await click("pdf.annotations");
    expect(toolbar.classList.contains("hidden")).toBe(false);
    expect(button("annotation.select").getAttribute("aria-pressed")).toBe("true");
    const filter = () => container.querySelector<HTMLInputElement>('[aria-label="document.annotation.filter"]')!;
    await type(filter(), "example");
    await click("pdf.annotations");
    expect(container.querySelector("aside")).toBeNull();
    await click("pdf.annotations");
    expect(filter().value).toBe("example");
    expect(container.querySelectorAll('aside [role="tab"]')).toHaveLength(3);
    expect(TestWorker.instances).toHaveLength(1);
    const items = await boardMenu(button("modes.more"));
    const open = items.find((item) => item.textContent === "document.openSystem")!;
    await act(async () => open.click());
    expect(mocks.open).toHaveBeenCalledWith("/r/a.pdf");
  });

  it("opens a local module worker, restores page and zoom, and releases each switched session", async () => {
    const first = new DocumentTab("/r/a.pdf", "pdf");
    first.pdfLocation = { page: 5, scale: 1.8 };
    await show(first);
    expect(TestWorker.instances[0].options.type).toBe("module");
    expect(TestWorker.instances[0].url.pathname).toContain("PdfReaderWorker.ts");
    expect(container.textContent).toContain("180%");
    expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value).toBe("5");
    await click("nextPage");
    expect(first.pdfLocation.page).toBe(6);
    await show(new DocumentTab("C:\\papers\\b.pdf", "pdf"));
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
    await show(first);
    expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value).toBe("6");
    expect(container.textContent).toContain("180%");
  });

  it("returns to the last read page after the fit-width layout settles, unless the reader is already in use", async () => {
    const pageValue = () => container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value;
    // 把「等下一帧」先扣住，停在版面还没排稳的那一刻
    const frames: FrameRequestCallback[] = [];
    const hold = () =>
      vi.spyOn(globalThis, "requestAnimationFrame").mockImplementation((callback) => frames.push(callback));
    const settle = () => act(async () => frames.splice(0).forEach((frame) => frame(performance.now())));
    const scrollToTop = () =>
      act(async () => {
        const viewport = container.querySelector<HTMLElement>(".pg-document-pdf")!;
        viewport.scrollTop = 0;
        viewport.dispatchEvent(new Event("scroll"));
      });
    // 阅读区有了尺寸约 150 毫秒后，阅读器还会按宽度再算一次缩放（第一次在打开时）。机器快慢不同，
    // 这一次可能落在版面排稳之前，也可能之后；测试显式等它算过，两种先后都要对
    const recalculated = (tab: DocumentTab) => {
      const location = vi.spyOn(tab, "setPdfLocation");
      return async () => {
        await vi.waitFor(() =>
          expect(location.mock.calls.filter(([change]) => "scale" in change).length).toBeGreaterThanOrEqual(2),
        );
        await act(async () => {});
      };
    };

    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation = { page: 4, scale: "fit-width" };
    const tabRecalculated = recalculated(tab);
    let held = hold();
    await show(tab);
    held.mockRestore();
    // 缩放重算把页面拉回了开头：这时不能把「读到第 1 页」记下来，版面排稳后要回到第 4 页
    await scrollToTop();
    expect(pageValue()).toBe("1");
    expect(tab.pdfLocation.page).toBe(4);
    await settle();
    await vi.waitFor(() => expect(pageValue()).toBe("4"));
    // 测试里的滚动不报 scroll 事件，阅读器记着的位置一直是开头，正好是「浏览器还没报上回到第 4 页那次滚动」。
    // 这时那次迟到的重算会把页面拉回开头：要再回到第 4 页，也不能记成第 1 页
    await tabRecalculated();
    await vi.waitFor(() => expect(pageValue()).toBe("4"));
    expect(tab.pdfLocation.page).toBe(4);

    const used = new DocumentTab("/r/b.pdf", "pdf");
    used.pdfLocation = { page: 4, scale: "fit-width" };
    const usedRecalculated = recalculated(used);
    held = hold();
    await show(used);
    // 人来不及在这 150 毫秒里动手：先让那次重算过去，否则它会按假滚动留下的旧位置把用户翻到的页拉走
    await usedRecalculated();
    held.mockRestore();
    await scrollToTop();
    await click("nextPage");
    await vi.waitFor(() => expect(pageValue()).toBe("2"));
    await settle();
    expect(pageValue()).toBe("2");
    expect(used.pdfLocation.page).toBe(2);
  });

  it("jumps to a unique physical page from a screenshot, but keeps the current page for repeated text", async () => {
    const tab = new DocumentTab("/paper.pdf", "pdf");
    vi.spyOn(documentFile, "identifyDocument").mockResolvedValue({ path: tab.path, key: tab.path });
    const text = "这 是 用 于 验 证 的 论 文 图，\n展示芯片架构与数据通路设计。";
    const anchors = ["这是用于验证的论文图", "展示芯片架构与数据通路设计"];
    mocks.pageText.mockImplementation((index) => (index === 4 ? text : ""));
    tab.pdfLocation = { page: 1, scale: 1 };
    tab.pdfScreenshot = anchors;
    await show(tab);
    const page = () => container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value;
    await vi.waitFor(() => expect(page()).toBe("5"));
    expect(tab.pdfScreenshot).toBeUndefined();
    expect(mocks.pageText).toHaveBeenCalledTimes(8);
    mocks.pageText.mockImplementation((index) => (index < 2 ? text : ""));
    await act(async () => {
      await openDocumentFile(tab.path, { pdfScreenshot: [...anchors] });
    });
    await vi.waitFor(() => expect(tab.pdfScreenshot).toBeUndefined());
    expect(page()).toBe("5");
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("cancels a pending screenshot lookup on manual navigation", async () => {
    TestWorker.heldMethods.add("extractText");
    const tab = new DocumentTab("/paper.pdf", "pdf");
    tab.pdfLocation = { page: 1, scale: 1 };
    tab.pdfScreenshot = ["这是用于验证的论文图", "展示芯片架构与数据通路设计"];
    await show(tab);
    const worker = TestWorker.instances[0];
    const request = worker.postMessage.mock.calls
      .map(([value]) => value)
      .find((value) => value.data?.name === "extractText");
    expect(request).toBeDefined();
    await click("nextPage");
    expect(tab.pdfScreenshot).toBeUndefined();
    await act(async () => {
      worker.send({
        id: request!.id,
        type: "ExecuteResponse",
        data: { type: "result", value: "这是用于验证的论文图展示芯片架构与数据通路设计" },
      });
    });
    expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value).toBe("2");
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("scrolls a reused reader to each excerpt after its viewport becomes visible", async () => {
    const tab = new DocumentTab("/paper.pdf", "pdf");
    vi.spyOn(documentFile, "identifyDocument").mockResolvedValue({ path: tab.path, key: tab.path });
    const page: PdfPageObject = { index: 2, size: { width: 600, height: 800 }, rotation: 0, objectNumber: 3 };
    const regions = [560, 410].map((top) =>
      newAnnotation("image", annotationColors.yellow, { pageIndex: 2, rects: [[50, top - 40, 150, top]] }, page, {
        runs: [],
      }),
    );
    mocks.annotationLoad.mockResolvedValueOnce({ annotations: regions, revision: null });
    tab.pdfLocation = { page: 6, scale: 1 };
    await show(tab);
    const viewport = container.querySelector<HTMLElement>(".pg-document-pdf")!;
    vi.spyOn(viewport, "scrollHeight", "get").mockReturnValue(6600);
    const pageInput = container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!;
    expect(pageInput.value).toBe("6");
    const openRegion = (annotationId: string) =>
      act(async () => {
        expect(await openDocumentFile(tab.path, { pdf: { page: 3, annotationId } })).toBe(tab);
      });

    store.set(activeTabAtom, undefined);
    const width = vi.spyOn(viewport, "clientWidth", "get").mockReturnValue(0);
    await openRegion(regions[0].id);
    expect(store.get(activeTabAtom)).toBe(tab);
    expect(tab.pdfTarget?.annotationId).toBe(regions[0].id);
    width.mockReturnValue(800);
    await act(async () => resize.forEach((callback) => callback()));
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(tab.pdfTarget).toBeUndefined();
      expect(pageInput.value).toBe("3");
    });
    const firstTop = viewport.scrollTop;

    await openRegion(regions[1].id);
    await vi.waitFor(() => expect(viewport.scrollTop - firstTop).toBeCloseTo(150));
    expect(store.get(tabsAtom)).toEqual([tab]);
  });

  it("shows the outline, jumps to a bookmark, and opens the empty annotation sidebar", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    await click("pdf.sidebar");
    const tabs = container.querySelectorAll<HTMLButtonElement>('[role="tab"]');
    await act(async () => {
      tabs[1].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    expect(tabs[1].getAttribute("aria-selected")).toBe("true");
    const outline = Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((element) =>
      element.textContent?.includes("Introduction"),
    );
    expect(outline).toBeDefined();
    await jump(outline!, "3");
    await act(async () => {
      tabs[2].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    expect(container.textContent).toContain("document.annotation.empty");
    expect(container.querySelector("aside input")).toBeNull();
    expect(button("annotation.filterColor")).toBeNull();
    expect(button("pdf.annotations").getAttribute("aria-pressed")).toBe("true");
    await click("pdf.closeSidebar");
    expect(container.querySelector("aside")).toBeNull();
  });

  it("resizes the sidebar from its divider and keeps the chosen width across sidebar tabs", async () => {
    await show(new DocumentTab("/sample.pdf", "pdf"));
    await click("pdf.sidebar");
    const sidebar = container.querySelector("aside")!;
    const divider = sidebar.querySelector<HTMLElement>('[role="separator"]')!;
    const tabs = sidebar.querySelectorAll('[role="tab"]');
    const selectTab = (index: number) =>
      act(async () => tabs[index].dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 })));
    await selectTab(1);
    const initialWidth = parseFloat(sidebar.style.width);
    const capture = new Set<number>();
    divider.setPointerCapture = (id) => capture.add(id);
    divider.hasPointerCapture = (id) => capture.has(id);
    const pointer = (type: string, clientX: number) =>
      act(async () =>
        divider.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 1, isPrimary: true, clientX })),
      );
    await pointer("pointerdown", 330);
    await pointer("pointermove", 2000);
    expect(sidebar.style.width).toBe(`${divider.getAttribute("aria-valuemax")}px`);
    await pointer("pointermove", -1000);
    expect(sidebar.style.width).toBe(`${divider.getAttribute("aria-valuemin")}px`);
    await pointer("pointermove", 410);
    await pointer("pointerup", 410);
    capture.clear();
    await pointer("pointermove", 510);
    expect(sidebar.style.width).toBe(`${initialWidth + 80}px`);
    await selectTab(2);
    expect(sidebar.style.width).toBe(`${initialWidth + 80}px`);
    await key(divider, "ArrowLeft");
    expect(sidebar.style.width).toBe(`${initialWidth + 64}px`);
    await act(async () => divider.dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(sidebar.style.width).toBe("320px");
  });

  it.each(["fit-width", "fit-page", 1.8])("moves the same PDF layer across sidebar toggles at %s", async (mode) => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation = { page: 1, scale: mode };
    await show(tab);
    const viewport = container.querySelector<HTMLElement>(".pg-document-pdf")!;
    const area = viewport.closest<HTMLElement>("[data-reader-panel]")!;
    const cancel = vi.fn();
    const animate = vi.fn((frames: { transform: string }[]) => ({
      frames,
      cancel,
      playState: "running",
    }));
    Object.defineProperty(viewport, "animate", { value: animate });
    const resizeTo = async (width: number) => {
      vi.spyOn(area, "getBoundingClientRect").mockReturnValue({
        left: 800 - width,
        top: 0,
        width,
        height: 600,
      } as DOMRect);
      vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")!.get!).mockReturnValue(width);
      vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!.get!).mockReturnValue(width);
      await act(async () => resize.forEach((callback) => callback()));
    };
    const percent = () => Number(button("pdf.zoom").textContent!.replace("%", ""));
    const before = percent();
    await click("pdf.sidebar");
    await resizeTo(320);
    expect(animate).toHaveBeenCalledTimes(1);
    expect(animate).toHaveBeenLastCalledWith(
      [
        expect.objectContaining({ transform: expect.stringContaining("translate(-240px, 0px)") }),
        { transform: "none" },
      ],
      expect.objectContaining({ duration: 200 }),
    );
    if (typeof mode === "number") expect(percent()).toBe(180);
    else expect(percent()).toBeLessThan(before);
    const transform = animate.mock.calls[0][0][0].transform;
    const scale = Number(transform.match(/scale\(([^)]+)\)/)?.[1]);
    expect(scale).toBeCloseTo(before / percent(), 1);
    expect(tab.pdfLocation.scale).toBe(mode);
    await resizeTo(318);
    expect(animate).toHaveBeenCalledTimes(1);
    await click("pdf.closeSidebar");
    expect(cancel).not.toHaveBeenCalled();
    await resizeTo(800);
    expect(cancel).toHaveBeenCalled();
    expect(animate).toHaveBeenCalledTimes(2);
    expect(percent()).toBe(before);
    expect(tab.pdfLocation.scale).toBe(mode);
    expect(container.querySelector(".pg-document-pdf")).toBe(viewport);
    expect(TestWorker.instances).toHaveLength(1);
  });

  it.each(["fit-width", "fit-page"])("restores %s and recalculates it on viewport resize", async (mode) => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation = { page: 3, scale: mode };
    await show(tab);
    const before = Number(button("pdf.zoom").textContent!.replace("%", ""));
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "clientWidth")!.get!).mockReturnValue(400);
    vi.mocked(Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetWidth")!.get!).mockReturnValue(400);
    await act(async () => {
      resize.forEach((callback) => callback());
    });
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(Number(button("pdf.zoom").textContent!.replace("%", ""))).toBeLessThan(before);
    });
    expect(tab.pdfLocation.scale).toBe(mode);
    await show(new DocumentTab("/r/b.pdf", "pdf"));
    await show(tab);
    expect(tab.pdfLocation.scale).toBe(mode);
  });

  it("keeps the live WebKit pinch scale and scroll position when the detailed tiles return", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1.24;
    await show(tab);
    const viewport = container.querySelector<HTMLElement>(".pg-document-pdf")!;
    const page = viewport.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    const tiles = () => page.querySelectorAll("img:not([class])");
    const nextFrame = () => new Promise(requestAnimationFrame);
    await act(async () => {
      await nextFrame();
    });
    expect(tiles().length).toBeGreaterThan(0);
    tab.pdfTarget = { page: 5, annotationId: "pending" };
    const pinch = (type: string, scale: number) => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.assign(event, { scale, clientX: 220, clientY: 280 });
      page.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
    };
    await act(async () => {
      pinch("gesturestart", 1);
      pinch("gesturechange", 1.2);
      pinch("gesturechange", 2.5);
      await nextFrame();
    });
    expect(button("pdf.zoom").textContent).toBe("310%");
    expect(tiles()).toHaveLength(0);
    expect(page.querySelector("img")).not.toBeNull();
    expect(tab.pdfTarget).toBeUndefined();
    expect(tab.pdfLocation.scale).toBe(1.24);
    const before = [viewport.scrollLeft, viewport.scrollTop];
    expect(before[0]).toBeGreaterThan(0);
    expect(before[1]).toBeGreaterThan(0);
    await act(async () => {
      pinch("gestureend", 1.000001);
      await nextFrame();
      await nextFrame();
    });
    expect([viewport.scrollLeft, viewport.scrollTop]).toEqual(before);
    expect(button("pdf.zoom").textContent).toBe("310%");
    expect(tab.pdfLocation.scale).toBe(3.1);
    expect(tiles().length).toBeGreaterThan(0);
  });

  it("navigates by thumbnail, highlights the current page and resets to actual size", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await click("pdf.sidebar");
    const thumbnail = container.querySelector<HTMLButtonElement>(
      'aside button[aria-label="document.pdf.thumbnailPage"]',
    )!;
    await act(async () => thumbnail.click());
    expect(thumbnail.getAttribute("aria-current")).toBe("page");
    await key(container.querySelector(".pg-document-pdf")!, "0", { metaKey: true });
    expect(button("pdf.zoom").textContent).toBe("100%");
    expect(tab.pdfLocation.scale).toBe(1);
  });

  it("searches through the real plugin, highlights matches, navigates and closes with Escape", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    const viewport = container.querySelector(".pg-document-pdf")!;
    expect((await key(viewport, "f", { metaKey: true })).defaultPrevented).toBe(true);
    const input = container.querySelector<HTMLInputElement>('[aria-label="document.pdf.searchQuery"]')!;
    expect(document.activeElement).toBe(input);
    await type(input, "test");
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.textContent).toContain("1 / 2");
    });
    expect(container.querySelector('[style*="background-color: rgb(255, 191, 0)"]')).not.toBeNull();
    await key(input, "Enter");
    expect(container.textContent).toContain("2 / 2");
    expect(container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!.value).toBe("5");
    await key(input, "Enter", { shiftKey: true });
    expect(container.textContent).toContain("1 / 2");
    await key(input, "Escape");
    expect(container.querySelector('[role="search"]')).toBeNull();
    expect(document.activeElement).toBe(viewport);
    expect(container.querySelector('[style*="background-color: rgb(255, 191, 0)"]')).toBeNull();
  });

  it.each([{ metaKey: true }, { ctrlKey: true }])(
    "selects across lines and copies with the keyboard and toolbar (%j)",
    async (modifier) => {
      const tab = new DocumentTab("/r/a.pdf", "pdf");
      tab.pdfLocation.scale = 1;
      await show(tab);
      const page = container.querySelector('[data-pdf-page="0"]')!;
      for (const [type, clientX, clientY] of [
        ["pointerdown", 41, 85],
        ["pointermove", 79, 115],
        ["pointerup", 79, 115],
      ] as const) {
        await act(async () => {
          page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 }));
        });
      }
      expect(button("pdf.copy").disabled).toBe(false);
      expect(store.get(readingContextAtom)).toMatchObject({
        path: tab.path,
        page: 1,
        pageCount: 8,
        selection: { text: "test\nnext", page: 1 },
      });
      expect(page.querySelector('[style*="isolation: isolate"]')).not.toBeNull();
      expect((await key(page, "c", modifier)).defaultPrevented).toBe(true);
      expect(mocks.writeText).toHaveBeenLastCalledWith("test\nnext");
      const request = TestWorker.instances[0].postMessage.mock.calls
        .map(([request]) => request)
        .find((request) => request.data?.name === "getTextSlices");
      expect(request?.data.args[1]).toEqual([{ pageIndex: 0, charIndex: 0, charCount: 8 }]);
      await click("pdf.copy");
      expect(mocks.writeText).toHaveBeenCalledTimes(2);
      mocks.writeText.mockRejectedValueOnce(new Error("clipboard failed"));
      await click("pdf.copy");
      expect(mocks.error).toHaveBeenCalledOnce();
    },
  );

  it("shows a startup failure with retry, and does not accept late callbacks from the closed tab", async () => {
    mocks.read.mockRejectedValueOnce(new Error("fileChanged"));
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await act(async () => root.render(<DocumentView tab={tab} />));
    expect(container.textContent).toContain("document.errors.fileChanged");
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
    const retry = Array.from(container.querySelectorAll("button")).find(
      (item) => item.textContent === "document.retry",
    )!;
    await act(async () => retry.click());
    await act(async () => {
      await vi.waitFor(() => expect(button("pdf.search")).not.toBeNull());
    });
    const lastWorker = TestWorker.instances.at(-1)!;
    await act(async () => root.render(null));
    expect(lastWorker.terminate).toHaveBeenCalledOnce();
    await act(async () => lastWorker.send({ type: "pdfWorkerFailed" }));
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("reports a later worker/render failure instead of leaving an empty page", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    const worker = TestWorker.instances[0];
    const requests = worker.postMessage.mock.calls.map(([request]) => request);
    expect(requests.some((request) => request.data?.name === "renderPageRect")).toBe(true);
    await act(async () => worker.dispatchEvent(new Event("error")));
    expect(container.textContent).toContain("document.errors.pdfWorkerFailed");
    expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it("releases page image URLs on load and every remaining URL on close", async () => {
    let nextUrl = 0;
    vi.mocked(URL.createObjectURL).mockImplementation(() => `blob:test-${nextUrl++}`);
    for (let cycle = 0; cycle < 3; cycle++) {
      await show(new DocumentTab(`/r/${cycle}.pdf`, "pdf"));
      const loaded = Array.from(container.querySelectorAll("img"), (image) => image.src);
      expect(loaded.length).toBeGreaterThan(0);
      for (const url of loaded) expect(URL.revokeObjectURL).toHaveBeenCalledWith(url);
      await act(async () => root.render(null));
    }
    const created = vi.mocked(URL.createObjectURL).mock.results.map((result) => result.value);
    const revoked = vi.mocked(URL.revokeObjectURL).mock.calls.map(([url]) => url);
    expect(new Set(revoked)).toEqual(new Set(created));
    expect(TestWorker.instances.every((worker) => worker.terminate.mock.calls.length === 1)).toBe(true);
  });

  it("surfaces tile image decoding errors", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    const tile = container.querySelector<HTMLImageElement>("[data-pdf-page] img:not([class])")!;
    expect(tile).not.toBeNull();
    await act(async () => tile.dispatchEvent(new Event("error")));
    expect(container.textContent).toContain("document.errors.pdfRenderFailed");
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
  });

  it("keeps search shortcuts inside the reading area and search bar", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    expect((await key(button("pdf.sidebar"), "f", { ctrlKey: true })).defaultPrevented).toBe(false);
    expect(container.querySelector('[role="search"]')).toBeNull();
    expect((await key(container.querySelector(".pg-document-pdf")!, "f", { ctrlKey: true })).defaultPrevented).toBe(
      true,
    );
  });

  it("opens safe external PDF links only on click and follows internal destinations", async () => {
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    expect(mocks.open).not.toHaveBeenCalled();
    const links = container.querySelectorAll<HTMLButtonElement>('[data-pdf-page="0"] button');
    expect(links).toHaveLength(2);
    await act(async () => links[0].click());
    expect(mocks.open).toHaveBeenCalledExactlyOnceWith("https://example.com/paper");
    mocks.open.mockRejectedValueOnce(new Error("browser failed"));
    await act(async () => links[0].click());
    expect(mocks.error).toHaveBeenCalledOnce();
    await jump(links[1], "3");
    expect(
      TestWorker.instances[0].postMessage.mock.calls.some(([request]) =>
        /JavaScript|openDocumentUrl|saveAsCopy/.test(request.data?.name),
      ),
    ).toBe(false);
  });

  it("discards superseded search results, late progress and results after Escape", async () => {
    TestWorker.heldMethods.add("searchAllPages");
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    const worker = TestWorker.instances[0];
    await click("pdf.search");
    const input = container.querySelector<HTMLInputElement>('[aria-label="document.pdf.searchQuery"]')!;
    const requests = () =>
      worker.postMessage.mock.calls
        .map(([request]) => request)
        .filter((request) => request.data?.name === "searchAllPages");
    await type(input, "old");
    await vi.waitFor(() => expect(requests()).toHaveLength(1));
    await type(input, "new");
    await vi.waitFor(() => expect(requests()).toHaveLength(2));
    const result = {
      total: 1,
      results: [
        {
          pageIndex: 1,
          charIndex: 0,
          charCount: 3,
          rects: [{ origin: { x: 20, y: 20 }, size: { width: 20, height: 10 } }],
        },
      ],
    };
    await act(async () => {
      worker.send({ id: requests()[1].id, type: "ExecuteResponse", data: { type: "result", value: result } });
      worker.send({ id: requests()[0].id, type: "ExecuteProgress", data: { results: result.results } });
      worker.send({
        id: requests()[0].id,
        type: "ExecuteResponse",
        data: { type: "result", value: { ...result, total: 99 } },
      });
    });
    expect(container.textContent).toContain("1 / 1");
    expect(container.textContent).not.toContain("99");
    await type(input, "closed");
    await vi.waitFor(() => expect(requests()).toHaveLength(3));
    await key(input, "Escape");
    await act(async () =>
      worker.send({ id: requests()[2].id, type: "ExecuteResponse", data: { type: "result", value: result } }),
    );
    await click("pdf.search");
    expect(container.textContent).toContain("0 / 0");
  });

  it("terminates loading sessions on close and ignores a late file read", async () => {
    let finish!: (buffer: ArrayBuffer) => void;
    mocks.read.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await act(async () => root.render(<DocumentView tab={new DocumentTab("/r/slow.pdf", "pdf")} />));
    const signal = mocks.read.mock.calls[0][1] as AbortSignal;
    await act(async () => root.render(null));
    expect(signal.aborted).toBe(true);
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
    await act(async () => finish(new ArrayBuffer(1)));
    expect(
      TestWorker.instances[0].postMessage.mock.calls.some(([request]) => request.data?.name === "openDocumentBuffer"),
    ).toBe(false);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("closes a pending document open and ignores its response after switching tabs", async () => {
    TestWorker.heldMethods.add("openDocumentBuffer");
    await act(async () => root.render(<DocumentView tab={new DocumentTab("/r/slow.pdf", "pdf")} />));
    const worker = TestWorker.instances[0];
    const request = worker.postMessage.mock.calls
      .map(([request]) => request)
      .find((request) => request.data?.name === "openDocumentBuffer");
    expect(request).toBeDefined();
    TestWorker.heldMethods.clear();
    const next = new DocumentTab("/r/next.pdf", "pdf");
    await show(next);
    expect(worker.terminate).toHaveBeenCalledOnce();
    await act(async () =>
      worker.send({ id: request!.id, type: "ExecuteResponse", data: { type: "result", value: { id: "stale" } } }),
    );
    expect(button("pdf.search")).not.toBeNull();
    expect(store.get(readingContextAtom)).toMatchObject({ path: next.path, pageCount: 8 });
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("shows timeout and releases the worker if startup never finishes", async () => {
    vi.useFakeTimers();
    TestWorker.ready = false;
    await act(async () => root.render(<DocumentView tab={new DocumentTab("/r/slow.pdf", "pdf")} />));
    await act(async () => vi.advanceTimersByTime(25001));
    expect(container.textContent).toContain("document.errors.pdfTimeout");
    expect(TestWorker.instances[0].terminate).toHaveBeenCalledOnce();
  });

  it("rejects invalid page input without changing the location", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    const input = container.querySelector<HTMLInputElement>('[aria-label="document.page"]')!;
    await type(input, "999");
    await key(input, "Enter");
    expect(input.value).toBe("1");
    expect(tab.pdfLocation.page).toBe(1);
  });
});

describe("PDF annotation tools and persistence", () => {
  it("allows closing while annotation JSON is loading and ignores its late result", async () => {
    let finish!: (value: { annotations: []; revision: null }) => void;
    mocks.annotationLoad.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    expect(tab.loadingAnnotations).toBe(true);
    expect(await tab.beforeClose!()).toBe(true);
    tab.closing = true;
    await act(async () => root.render(null));
    await act(async () => finish({ annotations: [], revision: null }));
    expect(tab.annotations).toBeUndefined();
    expect(mocks.annotationSave).not.toHaveBeenCalled();
  });

  async function draw(
    tool: string,
    points: number[][] = [
      [100, 100],
      [200, 140],
    ],
  ) {
    await click(`annotation.${tool}`);
    const layer = container.querySelector<SVGSVGElement>('[data-pdf-annotations="0"]')!;
    layer.setPointerCapture = vi.fn();
    layer.releasePointerCapture = vi.fn();
    vi.spyOn(layer, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 800 } as DOMRect);
    for (const [index, point] of points.entries()) {
      const type = index === 0 ? "pointerdown" : index === points.length - 1 ? "pointerup" : "pointermove";
      await act(async () =>
        layer.dispatchEvent(
          new MouseEvent(type, { bubbles: true, cancelable: true, clientX: point[0], clientY: point[1], button: 0 }),
        ),
      );
    }
  }
  const pressed = (tool: string) =>
    container.querySelector(`[aria-label="document.annotation.${tool}"]`)!.getAttribute("aria-pressed");
  const clickOnPage = (id: string) =>
    act(async () => {
      container
        .querySelector(`[data-annotation-id="${id}"]`)!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  const note = () =>
    newAnnotation(
      "note",
      annotationColors.yellow,
      { pageIndex: 0, rects: [[30, 600, 52, 622]] },
      { index: 0, size: { width: 600, height: 800 }, rotation: 0, objectNumber: 1 },
      { runs: [] },
    );

  it("saves an annotation without duplicate alerts if the page label worker fails", async () => {
    mocks.labelOpen.mockImplementationOnce(async (_path, report) => {
      const error = new Error("pdfWorkerFailed");
      report(error, "read");
      throw error;
    });
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("note");
    expect(tab.annotations!.annotations[0]).toMatchObject({ pageLabel: "1", position: { pageIndex: 0 } });
    await act(async () => tab.save());
    expect(mocks.annotationSave).toHaveBeenCalledOnce();
    expect(tab.hasUnsavedChanges).toBe(false);
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("finishes an annotation after switching tabs before its geometry arrives", async () => {
    TestWorker.heldMethods.add("getPageGeometry");
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("note");
    const worker = TestWorker.instances[0];
    expect(tab.pendingAnnotations).toBe(true);
    await show(new DocumentTab("/r/b.pdf", "pdf"));
    expect(worker.terminate).not.toHaveBeenCalled();
    await act(async () => {
      for (const [request] of worker.postMessage.mock.calls)
        if (request.data?.name === "getPageGeometry")
          worker.send({ id: request.id, type: "ExecuteResponse", data: { type: "result", value: { runs: [] } } });
    });
    expect(tab.annotations!.annotations).toHaveLength(1);
    expect(tab.pendingAnnotations).toBe(false);
    expect(worker.terminate).toHaveBeenCalledOnce();
    await act(async () => tab.save());
    expect(tab.hasUnsavedChanges).toBe(false);
  });

  it("waits for an unfinished annotation before asking to save on close", async () => {
    TestWorker.heldMethods.add("getPageGeometry");
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("note");
    mocks.closeAnswer.mockResolvedValue("save");
    const closing = tab.beforeClose!();
    expect(mocks.closeAnswer).not.toHaveBeenCalled();
    const worker = TestWorker.instances[0];
    await act(async () => {
      for (const [request] of worker.postMessage.mock.calls)
        if (request.data?.name === "getPageGeometry")
          worker.send({ id: request.id, type: "ExecuteResponse", data: { type: "result", value: { runs: [] } } });
      expect(await closing).toBe(true);
    });
    expect(mocks.annotationSave).toHaveBeenCalledOnce();
    expect(tab.annotations!.annotations).toHaveLength(1);
  });

  it("temporarily pans with space without drawing an ink annotation or changing tools", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 2;
    await show(tab);
    await click("annotation.ink");
    const viewport = container.querySelector<HTMLElement>(".pg-document-pdf")!;
    const layer = container.querySelector<SVGSVGElement>('[data-pdf-annotations="0"]')!;
    layer.setPointerCapture = vi.fn();
    viewport.focus();
    // 200% 缩放时阅读器会异步居中，等初始滚动完成再量拖动距离。
    await vi.waitFor(() => expect(viewport.scrollLeft).toBeGreaterThan(0));
    const before = viewport.scrollLeft;
    await act(async () => {
      viewport.dispatchEvent(
        new KeyboardEvent("keydown", { code: "Space", key: " ", bubbles: true, cancelable: true }),
      );
      for (const [type, clientX] of [
        ["pointerdown", 200],
        ["pointermove", 150],
        ["pointerup", 130],
      ] as const) {
        layer.dispatchEvent(
          Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY: 140 }), {
            pointerId: 12,
          }),
        );
      }
      viewport.dispatchEvent(new KeyboardEvent("keyup", { code: "Space", key: " ", bubbles: true }));
    });
    expect(viewport.scrollLeft - before).toBe(50);
    expect(layer.setPointerCapture).not.toHaveBeenCalled();
    expect(pressed("ink")).toBe("true");
    expect(tab.annotations!.annotations).toHaveLength(0);
  });

  it.each(["note", "text", "image", "ink"])(
    "creates %s in PDF coordinates, edits comments/tags, and saves JSON without calling a PDF mutation",
    async (tool) => {
      const tab = new DocumentTab("/r/a.pdf", "pdf");
      await show(tab);
      await draw(tool, [
        [100, 100],
        [150, 120],
        [200, 140],
      ]);
      expect(tab.annotations!.annotations).toHaveLength(1);
      const item = tab.annotations!.annotations[0];
      expect(item.type).toBe(tool);
      expect(item.position.pageIndex).toBe(0);
      expect(item.pageLabel).toBe("iv");
      if (tool === "note") expect(item.position.rects).toEqual([[189, 649, 211, 671]]);
      if (tool === "image") expect(item.position.rects).toEqual([[100, 660, 200, 700]]);
      if (tool === "ink") expect(item.position.paths?.[0].slice(0, 4)).toEqual([100, 700, 150, 680]);
      // 做完一次就回到普通光标；手绘要连着画好几笔，留在手绘上
      expect(pressed(tool)).toBe(String(tool === "ink"));
      if (tool === "image" || tool === "ink") {
        // 框图、手绘画完不弹批注栏；点页面上的批注才打开
        expect(container.querySelector('[aria-label="document.annotation.comment"]')).toBeNull();
        if (tool === "ink") await click("annotation.select");
        await clickOnPage(item.id);
      }
      const comment = container.querySelector<HTMLTextAreaElement>('[aria-label="document.annotation.comment"]')!;
      await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(comment, "A useful result");
        comment.dispatchEvent(new Event("input", { bubbles: true }));
      });
      const tags = container.querySelector<HTMLInputElement>('[aria-label="document.annotation.tags"]')!;
      await type(tags, "research");
      await key(tags, "Enter");
      expect(tab.annotations!.annotations[0].tags).toEqual([{ name: "research" }]);
      expect(tab.annotations!.annotations[0].comment).toBe("A useful result");
      await act(async () => tab.save());
      expect(tab.hasUnsavedChanges).toBe(false);
      expect(mocks.annotationSave).toHaveBeenCalled();
      const methods = TestWorker.instances[0].postMessage.mock.calls.map(([request]) => request.data?.name);
      expect(
        methods.some((method) => /createAnnotation|updateAnnotation|removeAnnotation|saveAsCopy/.test(method)),
      ).toBe(false);
    },
  );

  it("keeps undo/redo on the PDF tab across switches and does not consume text-field undo", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("note");
    const area = container.querySelector(".pg-document-pdf")!;
    expect((await key(area, "z", { metaKey: true })).defaultPrevented).toBe(true);
    expect(tab.annotations!.annotations).toEqual([]);
    await key(area, "z", { metaKey: true, shiftKey: true });
    expect(tab.annotations!.annotations).toHaveLength(1);
    const input = container.querySelector("textarea")!;
    expect((await key(input, "z", { ctrlKey: true })).defaultPrevented).toBe(false);
    await show(new DocumentTab("/r/b.pdf", "pdf"));
    await show(tab);
    await click("annotation.undo");
    expect(tab.annotations!.annotations).toEqual([]);
  });

  it("erases only the intersected ink across a complete gesture and undoes it in one step", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("ink", [
      [100, 100],
      [200, 100],
    ]);
    await draw("note", [
      [150, 90],
      [150, 100],
    ]);
    const before = tab.annotations!.annotations;
    await draw("eraser", [
      [150, 80],
      [150, 120],
    ]);
    expect(tab.annotations!.annotations[0].position.paths).toHaveLength(2);
    expect(tab.annotations!.annotations[1]).toBe(before[1]);
    await click("annotation.undo");
    expect(tab.annotations!.annotations).toEqual(before);
    await click("annotation.redo");
    expect(tab.annotations!.annotations[0].position.paths).toHaveLength(2);
  });

  it("auto-saves after editing stops and can discard a pending edit on close", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    vi.useFakeTimers();
    await draw("note");
    expect(mocks.annotationSave).not.toHaveBeenCalled();
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(mocks.annotationSave).toHaveBeenCalledOnce();
    expect(tab.hasUnsavedChanges).toBe(false);
    await draw("note");
    mocks.closeAnswer.mockResolvedValue("discard");
    expect(await tab.beforeClose!()).toBe(true);
    await act(async () => vi.advanceTimersByTimeAsync(500));
    expect(mocks.annotationSave).toHaveBeenCalledOnce();
  });

  it("filters and recolors cards and keeps failed saves dirty for close/retry", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("note");
    const card = container.querySelector("[data-annotation-card]")!;
    await act(async () =>
      card.querySelector<HTMLButtonElement>('[aria-label="document.annotation.colors.blue"]')!.click(),
    );
    expect(tab.annotations!.annotations[0].color).toBe(annotationColors.blue);
    const filter = container.querySelector<HTMLInputElement>('[aria-label="document.annotation.filter"]')!;
    await type(filter, "missing");
    expect(container.querySelector("[data-annotation-card]")).toBeNull();
    expect(container.textContent).toContain("document.annotation.noMatches");
    await click("annotation.clearSearch");
    expect(container.querySelector("[data-annotation-card]")).not.toBeNull();
    mocks.annotationSave.mockRejectedValueOnce(new Error("annotationChanged"));
    await act(async () => tab.save());
    expect(tab.hasUnsavedChanges).toBe(true);
    expect(container.textContent).toContain("document.errors.annotationChanged");
    mocks.closeAnswer.mockResolvedValue("cancel");
    expect(await tab.beforeClose!()).toBe(false);
    await act(async () => tab.save());
    expect(tab.hasUnsavedChanges).toBe(false);
  });

  it.each(["highlight", "underline"])(
    "uses a contextual selection menu to create Zotero %s with text",
    async (type) => {
      const tab = new DocumentTab("/r/a.pdf", "pdf");
      tab.pdfLocation.scale = 1;
      await show(tab);
      const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
      for (const [type, clientX, clientY] of [
        ["pointerdown", 41, 85],
        ["pointermove", 79, 115],
        ["pointerup", 79, 115],
      ] as const) {
        await act(async () =>
          page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
        );
      }
      const menu = container.querySelector('[aria-label="document.annotation.selectionMenu"]')!;
      expect(menu).not.toBeNull();
      await act(async () =>
        menu.querySelector<HTMLButtonElement>(`[aria-label="document.annotation.${type}"]`)!.click(),
      );
      await act(async () =>
        menu.querySelector<HTMLButtonElement>('[aria-label="document.annotation.colors.green"]')!.click(),
      );
      expect(tab.annotations!.annotations[0]).toMatchObject({
        type,
        color: annotationColors.green,
        text: "test\nnext",
        position: { pageIndex: 0 },
      });
      expect(tab.annotations!.annotations[0].position.rects?.[0][1]).toBeGreaterThan(600);
    },
  );

  it("highlights a selection and sends it to the board with its page and annotation", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    for (const [type, clientX, clientY] of [
      ["pointerdown", 41, 85],
      ["pointermove", 79, 115],
      ["pointerup", 79, 115],
    ] as const) {
      await act(async () =>
        page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
      );
    }
    // 蓝块是我们自己画的那一层：一行一条，贴着字（不是 12 高的松框），不透明所以叠在一起也不出深浅条纹
    const blocks = [...page.querySelectorAll<HTMLElement>('[data-pdf-selection="0"] > div')];
    expect(blocks).toHaveLength(2);
    for (const block of blocks) expect(block.style.background).toBe("rgb(204, 228, 255)");
    expect(parseFloat(blocks[0].style.top)).toBeCloseTo(81.6);
    expect(parseFloat(blocks[0].style.height)).toBeCloseTo(9.8);
    expect(parseFloat(blocks[1].style.top)).toBeCloseTo(111.6);
    // 选区插件自己画的框还在（它那一层要接鼠标），但是透明的
    const own = [...page.querySelectorAll<HTMLElement>('div[style*="mix-blend-mode"]:not([data-pdf-selection]) > div')];
    for (const block of own) expect(block.style.background).toBe("transparent");
    const menu = container.querySelector('[aria-label="document.annotation.selectionMenu"]')!;
    const send = [...menu.querySelectorAll("button")].find(
      (button) => button.textContent === "document.toBoard.action",
    )!;
    // 点「发到白板」先弹出白板列表：开着的在前，没打开的写着它所在的文件夹；这时还没有划高亮
    const boards = await boardMenu(send);
    expect(boards.map((item) => item.textContent)).toEqual(["Readingdocument.toBoard.opened", "Ideasnotes"]);
    expect(tab.annotations!.annotations).toEqual([]);
    await act(async () => boards[1].click());
    const [highlight] = tab.annotations!.annotations;
    expect(highlight).toMatchObject({ type: "highlight", text: "test\nnext" });
    // 高亮存下来的框和蓝块是同一批，不是松框
    const [, bottom, , top] = highlight.position.rects![0];
    expect(top - bottom).toBeCloseTo(9.8, 1);
    await vi.waitFor(() => expect(mocks.sendExcerpt).toHaveBeenCalled());
    expect(mocks.sendExcerpt).toHaveBeenCalledWith(
      {
        path: "/r/a.pdf",
        title: "a",
        page: 1,
        pageLabel: highlight.pageLabel,
        pageCount: 8,
        annotationId: highlight.id,
        // 高亮的颜色带过去，摘录卡片左边的竖线用它
        color: highlight.color,
        text: "test\nnext",
      },
      { key: "/r/notes/ideas.prg", name: "Ideas", folder: "notes", open: false },
    );
  });

  it("clears the blue blocks and the selection menu on a click in the margin", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    const press = async (events: readonly (readonly [string, number, number])[]) => {
      for (const [type, clientX, clientY] of events)
        await act(async () =>
          page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
        );
    };
    await press([
      ["pointerdown", 41, 85],
      ["pointermove", 79, 115],
      ["pointerup", 79, 115],
    ]);
    expect(page.querySelectorAll('[data-pdf-selection="0"] > div')).toHaveLength(2);
    expect(container.querySelector('[aria-label="document.annotation.selectionMenu"]')).not.toBeNull();
    await press([
      ["pointerdown", 300, 400],
      ["pointerup", 300, 400],
    ]);
    expect(page.querySelector("[data-pdf-selection]")).toBeNull();
    expect(container.querySelector('[aria-label="document.annotation.selectionMenu"]')).toBeNull();
  });

  it("keeps the highlight colours stacked in the selection menu until the pointer is over them", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    for (const [type, clientX, clientY] of [
      ["pointerdown", 41, 85],
      ["pointermove", 79, 115],
      ["pointerup", 79, 115],
    ] as const) {
      await act(async () =>
        page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
      );
    }
    const menu = container.querySelector('[aria-label="document.annotation.selectionMenu"]')!;
    const group = menu.querySelector<HTMLElement>('[aria-label="document.annotation.color"]')!;
    const dots = [...group.querySelectorAll<HTMLButtonElement>("button")];
    expect(dots).toHaveLength(8);
    // 聚拢：八个圆点每个只露出 8px；散开：各占 20px
    expect(group.style.width).toBe("84px");
    expect(dots.map((dot) => dot.style.left)).toEqual(["0px", "8px", "16px", "24px", "32px", "40px", "48px", "56px"]);
    await act(async () => group.dispatchEvent(new MouseEvent("pointerover", { bubbles: true })));
    expect(group.style.width).toBe("168px");
    expect(dots[7].style.left).toBe("140px");
    await act(async () => group.dispatchEvent(new MouseEvent("pointerout", { bubbles: true })));
    expect(group.style.width).toBe("84px");
    await act(async () => dots[2].click());
    expect(tab.annotations!.annotations[0]).toMatchObject({ type: "highlight", color: annotationColors.green });
  });

  it("returns to the pointer after one highlight and leaves the sidebar alone", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    await click("annotation.highlight");
    const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    for (const [type, clientX, clientY] of [
      ["pointerdown", 41, 85],
      ["pointermove", 79, 115],
      ["pointerup", 79, 115],
    ] as const) {
      await act(async () =>
        page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
      );
    }
    await vi.waitFor(() => expect(tab.annotations!.annotations).toHaveLength(1));
    expect(tab.annotations!.annotations[0].type).toBe("highlight");
    expect(pressed("highlight")).toBe("false");
    expect(pressed("select")).toBe("true");
    expect(container.querySelector("[data-annotation-card]")).toBeNull();
  });

  it("draws a region over text without selecting the text, and frames it only while selected or hovered", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    await draw("image", [
      [41, 85],
      [79, 115],
      [79, 115],
    ]);
    await vi.waitFor(() => expect(tab.annotations!.annotations).toHaveLength(1));
    const [region] = tab.annotations!.annotations;
    expect(region.type).toBe("image");
    expect(container.querySelector('[aria-label="document.annotation.selectionMenu"]')).toBeNull();
    expect(pressed("select")).toBe("true");
    const frame = () => container.querySelector(`[data-annotation-id="${region.id}"] [data-region-frame]`)!;
    expect(frame().getAttribute("class")).toContain("opacity-100");
    await act(async () => {
      container
        .querySelector('[data-pdf-page="0"]')!
        .dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, clientX: 300, clientY: 500, button: 0 }));
    });
    expect(frame().getAttribute("class")).toContain("opacity-0 group-hover:opacity-100");
    // 框是中性色的细线，线宽不随缩放变粗
    const lines = [...frame().querySelectorAll("rect")];
    expect(lines.map((line) => line.getAttribute("vector-effect"))).toEqual([
      "non-scaling-stroke",
      "non-scaling-stroke",
    ]);
    expect(lines.some((line) => line.getAttribute("stroke") === region.color)).toBe(false);
  });

  it("sends a boxed region to the board as an image", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await draw("image");
    const [region] = tab.annotations!.annotations;
    expect(region.type).toBe("image");
    await clickOnPage(region.id);
    const card = container.querySelector(`[data-annotation-card="${region.id}"]`)!;
    const boards = await boardMenu(card.querySelector<HTMLButtonElement>('[aria-label="document.toBoard.action"]')!);
    await act(async () => boards[0].click());
    await vi.waitFor(() => expect(mocks.sendExcerpt).toHaveBeenCalled());
    const [excerpt, board] = mocks.sendExcerpt.mock.calls[0];
    expect(board).toMatchObject({ key: "tab-1", open: true });
    expect(excerpt).toMatchObject({ path: "/r/a.pdf", page: 1, annotationId: region.id });
    // 给出去的是原始像素，压成图片在页面这边做
    expect(excerpt.image.pixels).toMatchObject({ width: 2, height: 1 });
    expect(excerpt.image.pixels.data).toHaveLength(8);
    expect(excerpt.image.width).toBeGreaterThan(0);
    expect(mocks.error).not.toHaveBeenCalled();
    expect(excerpt.text).toBeUndefined();
  });

  it("snips a region for the idea inbox: adds no annotation, hands the card the page and the image, and Escape drops it", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    // 快捷键、菜单走的是这个事件；只有眼前这份 PDF 接
    await act(async () => emitResearchEvent("snipCapture"));
    expect(pressed("snip")).toBe("true");
    const layer = container.querySelector<SVGSVGElement>('[data-pdf-annotations="0"]')!;
    layer.setPointerCapture = vi.fn();
    layer.releasePointerCapture = vi.fn();
    vi.spyOn(layer, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 600, height: 800 } as DOMRect);
    const drag = async (points: number[][]) => {
      for (const [index, point] of points.entries()) {
        const type = index === 0 ? "pointerdown" : index === points.length - 1 ? "pointerup" : "pointermove";
        await act(async () =>
          layer.dispatchEvent(
            new MouseEvent(type, { bubbles: true, cancelable: true, clientX: point[0], clientY: point[1], button: 0 }),
          ),
        );
      }
    };
    // 太小的一下当误点：不出卡片，还在截图状态
    await drag([
      [100, 100],
      [103, 104],
    ]);
    expect(pressed("snip")).toBe("true");
    expect(container.querySelector("[data-pdf-snip]")).toBeNull();

    await drag([
      [100, 100],
      [240, 180],
      [240, 180],
    ]);
    await vi.waitFor(() => expect(mocks.snipCard).toHaveBeenCalled());
    expect(pressed("snip")).toBe("false");
    expect(pressed("select")).toBe("true");
    expect(tab.annotations!.annotations).toHaveLength(0);
    expect(tab.hasUnsavedChanges).toBe(false);
    expect(container.querySelector("[data-pdf-snip]")).not.toBeNull();
    const card = mocks.snipCard.mock.calls.at(-1)![0];
    expect(card.document).toEqual({ path: "/r/a.pdf", title: "a", page: 1, box: expect.any(Array) });
    expect(card.document.box).toHaveLength(4);
    // 卡片贴在截图框的左下角
    expect(card.frame).toEqual({ left: 100, bottom: 180 });

    const image = new Blob(["图"]);
    mocks.encode.mockResolvedValue(image);
    await expect(card.loadImage()).resolves.toBe(image);
    expect(mocks.encode).toHaveBeenCalledWith(expect.objectContaining({ width: 2, height: 1 }));

    await key(container.querySelector(".pg-document-pdf")!, "Escape");
    expect(container.querySelector("[data-pdf-snip]")).toBeNull();
    expect(mocks.error).not.toHaveBeenCalled();
  });

  it("reveals a screenshot region without adding an annotation and ignores off-page coordinates", async () => {
    const tab = new DocumentTab("/r/screenshot.pdf", "pdf");
    vi.spyOn(documentFile, "identifyDocument").mockResolvedValue({ path: tab.path, key: tab.path });
    tab.pdfLocation = { page: 1, scale: 1 };
    await show(tab);
    const reveal = (box: number[]) =>
      act(async () => {
        await openDocumentFile(tab.path, { pdf: { page: 1, box } });
      });
    await reveal([10, 650, 160, 750]);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector("[data-pdf-inspiration-region]")).not.toBeNull();
    });
    expect(tab.annotations!.annotations).toHaveLength(0);
    expect(tab.hasUnsavedChanges).toBe(false);
    await reveal([10, 1000, 160, 1080]);
    await vi.waitFor(async () => {
      await act(async () => {});
      expect(container.querySelector("[data-pdf-inspiration-region]")).toBeNull();
    });
  });

  it("asks for a project instead of starting a snip when none is chosen", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    mocks.projectRoot = "";
    await click("annotation.snip");
    expect(mocks.warning).toHaveBeenCalledWith("inspiration.noProject");
    expect(pressed("snip")).toBe("false");
  });

  it("keeps the color filter out of the header and supports clearing it after reopening", async () => {
    mocks.annotationLoad.mockResolvedValueOnce({ annotations: [note()], revision: "v1" });
    await show(new DocumentTab("/r/a.pdf", "pdf"));
    await click("pdf.annotations");
    const colorChoice = () =>
      document.querySelector<HTMLButtonElement>(
        '[data-slot="popover-content"] [aria-label="document.annotation.colors.red"]',
      );
    expect(colorChoice()).toBeNull();
    await click("annotation.filterColor");
    await act(async () => colorChoice()!.click());
    expect(container.querySelector("[data-annotation-card]")).toBeNull();
    await click("pdf.closeSidebar");
    await click("pdf.sidebar");
    expect(container.textContent).toContain("document.annotation.noMatches");
    const clear = container.querySelector<HTMLButtonElement>('aside [role="status"] button')!;
    expect(clear.textContent).toBe("document.annotation.clearFilters");
    await act(async () => clear.click());
    expect(container.querySelector("[data-annotation-card]")).not.toBeNull();
  });

  it("reveals a new note even if a previous search would hide it", async () => {
    mocks.annotationLoad.mockResolvedValueOnce({ annotations: [{ ...note(), comment: "previous" }], revision: "v1" });
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await click("pdf.annotations");
    const filter = container.querySelector<HTMLInputElement>('[aria-label="document.annotation.filter"]')!;
    await type(filter, "previous");
    await draw("note");
    expect(filter.value).toBe("");
    expect(container.querySelectorAll("[data-annotation-card]")).toHaveLength(2);
  });

  it("lists embedded PDF annotations as external and read only without adding them to the JSON", async () => {
    TestWorker.externalAnnotations = true;
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await click("pdf.annotations");
    expect(container.textContent).toContain("document.annotation.external");
    expect(container.textContent).not.toContain("document.annotation.empty");
    expect(button("annotation.filterColor")).not.toBeNull();
    expect(container.textContent).toContain("A comment embedded in the original PDF");
    expect(container.querySelector("textarea")).toBeNull();
    expect(button("annotation.delete")).toBeNull();
    expect(tab.annotations!.annotations).toEqual([]);
    expect(mocks.annotationSave).not.toHaveBeenCalled();
  });

  it("keeps the captured selection when switching tabs before selected text arrives", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    tab.pdfLocation.scale = 1;
    await show(tab);
    const page = container.querySelector<HTMLElement>('[data-pdf-page="0"]')!;
    for (const [type, clientX, clientY] of [
      ["pointerdown", 41, 85],
      ["pointermove", 79, 115],
      ["pointerup", 79, 115],
    ] as const) {
      await act(async () =>
        page.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, clientX, clientY, button: 0 })),
      );
    }
    TestWorker.heldMethods.add("getTextSlices");
    const menu = container.querySelector('[aria-label="document.annotation.selectionMenu"]')!;
    await act(async () =>
      menu.querySelector<HTMLButtonElement>('[aria-label="document.annotation.colors.green"]')!.click(),
    );
    const worker = TestWorker.instances[0];
    expect(tab.pendingAnnotations).toBe(true);
    await show(new DocumentTab("/r/b.pdf", "pdf"));
    expect(worker.terminate).not.toHaveBeenCalled();
    await act(async () => {
      for (const [request] of worker.postMessage.mock.calls)
        if (request.data?.name === "getTextSlices")
          worker.send({ id: request.id, type: "ExecuteResponse", data: { type: "result", value: ["test\nnext"] } });
    });
    expect(tab.annotations!.annotations).toHaveLength(1);
    expect(tab.annotations!.annotations[0]).toMatchObject({ text: "test\nnext", pageLabel: "iv" });
    expect(worker.terminate).toHaveBeenCalledOnce();
    expect(mocks.error).not.toHaveBeenCalled();
    await act(async () => tab.save());
    expect(tab.hasUnsavedChanges).toBe(false);
  });

  it("loads read-only records without mutation controls and blocks editing after a load failure", async () => {
    const record = { ...note(), readOnly: true, comment: "other author's note" };
    mocks.annotationLoad.mockResolvedValueOnce({ annotations: [record], revision: "v1" });
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    await show(tab);
    await click("pdf.annotations");
    expect(container.textContent).toContain("other author's note");
    expect(container.querySelector("textarea")?.readOnly).toBe(true);
    expect(button("annotation.delete")).toBeNull();
    mocks.annotationLoad.mockRejectedValueOnce(new Error("annotationCorrupt"));
    await show(new DocumentTab("/r/b.pdf", "pdf"));
    expect(container.textContent).toContain("document.errors.annotationCorrupt");
    expect(button("annotation.note").disabled).toBe(true);
  });
});
