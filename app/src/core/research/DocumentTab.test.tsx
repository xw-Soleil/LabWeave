// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({
  stat: vi.fn(),
  exists: vi.fn(),
  readFile: vi.fn(),
  writeFile: vi.fn(),
  open: vi.fn(),
  buttons: vi.fn(),
  error: vi.fn(),
  registerRoot: vi.fn(),
  version: vi.fn(),
  labels: vi.fn(),
  labelOpen: vi.fn(),
  labelClose: vi.fn(),
}));
vi.mock("./PdfDocument", () => ({ openPdfDocument: mocks.labelOpen }));
vi.mock("@tauri-apps/plugin-fs", () => ({
  stat: mocks.stat,
  exists: mocks.exists,
  readFile: mocks.readFile,
  writeFile: mocks.writeFile,
}));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: mocks.open }));
vi.mock("@/core/research/ResearchFolder", () => ({
  ResearchFolder: { ensureRootRegistered: mocks.registerRoot, isInside: (path: string) => path.startsWith("/r/") },
  notifyResearchFilesChanged: vi.fn(),
}));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/service/Telemetry", () => ({ Telemetry: {} }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { buttons: mocks.buttons } }));
vi.mock("sonner", () => ({ toast: { error: mocks.error, success: vi.fn() } }));
vi.mock("./SlideVersions", () => ({ saveSlideVersion: mocks.version }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
import { activeResourceTabAtom, activeTabAtom, store, tabsAtom, tabGroupRootAtom, activeGroupIdAtom } from "@/state";
import { TabWorkspace } from "@/core/TabWorkspace";
import { DocumentTab, openDocumentFile } from "./DocumentTab";
import { createReportPptx } from "./ResearchReportExport";
import { readSlideDeck } from "./SlideDeck";
import { SlideEditor } from "./SlideEditor";

beforeEach(() => {
  vi.clearAllMocks();
  store.set(tabsAtom, []);
  store.set(activeTabAtom, undefined);
  store.set(activeResourceTabAtom, undefined);
  store.set(tabGroupRootAtom, null);
  store.set(activeGroupIdAtom, undefined);
  mocks.stat.mockResolvedValue({ isFile: true, mtime: new Date(1), size: 4, dev: 2, ino: 3 });
  mocks.exists.mockResolvedValue(true);
  mocks.readFile.mockResolvedValue(new TextEncoder().encode("note"));
  mocks.writeFile.mockImplementation(async (_path, bytes) => {
    mocks.readFile.mockResolvedValue(bytes);
  });
  mocks.open.mockResolvedValue(undefined);
  mocks.registerRoot.mockResolvedValue(undefined);
  mocks.labels.mockResolvedValue(["i", "ii", "1"]);
  mocks.labelClose.mockResolvedValue(undefined);
  mocks.labelOpen.mockResolvedValue({
    document: { getPageLabels: mocks.labels },
    run: (promise: Promise<unknown>) => promise,
    destroy: mocks.labelClose,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("document tab actions", () => {
  it("distinguishes report tabs by meeting and version without changing the file path", () => {
    const tab = new DocumentTab("/Research/汇报/12月17日组会/汇报.pptx", "slides");
    expect(tab.title).toBe("12月17日组会 · V1");
    tab.rebindPath("C:\\Research\\汇报\\12月17日组会\\汇报-3.pptx");
    expect(tab.title).toBe("12月17日组会 · V3");
    expect(tab.path).toMatch(/汇报-3\.pptx$/);
  });
  it("passes headings to both new and already open Markdown tabs", async () => {
    const tab = (await openDocumentFile("/r/a.md", { heading: "Methods" }))!;
    expect(tab.markdownHeading).toBe("Methods");
    expect(await openDocumentFile("/r/a.md", { heading: "Results" })).toBe(tab);
    expect(tab.markdownHeading).toBe("Results");
    expect(store.get(tabsAtom)).toHaveLength(1);
  });
  it("opens a PDF at the page and annotation an excerpt card points to", async () => {
    const tab = (await openDocumentFile("/r/p.pdf", { pdf: { page: 7, annotationId: "A1" } }))!;
    expect(tab.pdfTarget).toEqual({ page: 7, annotationId: "A1" });
    expect(tab.pdfLocation.page).toBe(7);
    tab.pdfTarget = undefined;
    expect(await openDocumentFile("/r/p.pdf", { pdf: { page: 2, annotationId: "B2" } })).toBe(tab);
    expect(tab.pdfTarget).toEqual({ page: 2, annotationId: "B2" });
  });
  it("reads actual PDF page labels once, uses page numbers for unlabelled files and propagates file changes", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    expect(await Promise.all([tab.pdfPageLabel(0), tab.pdfPageLabel(1)])).toEqual(["i", "ii"]);
    expect(await tab.pdfPageLabel(2)).toBe("1");
    expect(mocks.labelOpen).toHaveBeenCalledOnce();
    expect(mocks.labelClose).toHaveBeenCalledOnce();
    const unlabelled = new DocumentTab("/r/b.pdf", "pdf");
    mocks.labels.mockResolvedValueOnce(null);
    expect(await unlabelled.pdfPageLabel(2)).toBe("3");
    const failed = new DocumentTab("/r/c.pdf", "pdf");
    mocks.labels.mockRejectedValueOnce(new Error("fileChanged"));
    await expect(failed.pdfPageLabel(0)).rejects.toThrow("fileChanged");
    expect(mocks.labelClose).toHaveBeenCalledTimes(3);
    expect(await failed.pdfPageLabel(0)).toBe("i");
  });
  it.each(["pdfWorkerFailed", "pdfTimeout"])("uses page numbers without repeated alerts after %s", async (code) => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    mocks.labelOpen.mockImplementationOnce(async (_path, report) => {
      const failure = new Error(code);
      report(failure, "read");
      throw failure;
    });
    expect(await Promise.all([tab.pdfPageLabel(0), tab.pdfPageLabel(4)])).toEqual(["1", "5"]);
    expect(await tab.pdfPageLabel(6)).toBe("7");
    expect(mocks.error).not.toHaveBeenCalled();
    expect(mocks.labelOpen).toHaveBeenCalledOnce();
  });
  it("propagates a failed file read once and keeps independent cleanup warnings visible", async () => {
    const tab = new DocumentTab("/r/a.pdf", "pdf");
    mocks.labelOpen.mockImplementationOnce(async (_path, report) => {
      const failure = new Error("fileChanged");
      report(failure, "read");
      report(new Error("fileClosed"), "cleanup");
      throw failure;
    });
    await expect(tab.pdfPageLabel(0)).rejects.toThrow("fileChanged");
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.error).toHaveBeenCalledWith("document.errors.fileClosed");
    expect(await tab.pdfPageLabel(0)).toBe("i");
  });
  it("normalizes a renamed Windows PDF path without changing tab identity or reader location", () => {
    const tab = new DocumentTab("C:/papers/old.pdf", "pdf");
    const id = tab.id;
    tab.pdfLocation = { page: 3, scale: 1.5 };
    tab.rebindPath("C:\\papers\\new.pdf");
    expect(tab.path).toBe("c:/papers/new.pdf");
    expect(tab.title).toBe("new.pdf");
    expect(tab.id).toBe(id);
    expect(tab.pdfLocation).toEqual({ page: 3, scale: 1.5 });
  });
  it("reopens a PDF where it was last read, and a card's page becomes the new last place", async () => {
    const storage = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => void storage.set(key, value),
    });
    const first = new DocumentTab("/r/q.pdf", "pdf");
    expect(first.pdfLocation).toEqual({ page: 1, scale: "fit-width" });
    first.setPdfLocation({ page: 9 });
    first.setPdfLocation({ scale: 1.25 });
    expect(new DocumentTab("/r/q.pdf", "pdf").pdfLocation).toEqual({ page: 9, scale: 1.25 });
    expect(new DocumentTab("/r/other.pdf", "pdf").pdfLocation).toEqual({ page: 1, scale: "fit-width" });

    const opened = (await openDocumentFile("/r/q.pdf", { pdf: { page: 2 } }))!;
    expect(opened.pdfLocation).toEqual({ page: 2, scale: 1.25 });
    expect(new DocumentTab("/r/q.pdf", "pdf").pdfLocation.page).toBe(2);

    opened.rebindPath("/r/renamed.pdf");
    expect(new DocumentTab("/r/renamed.pdf", "pdf").pdfLocation).toEqual({ page: 2, scale: 1.25 });
  });

  it("opens an external screenshot's PDF locally at its page, including when already open", async () => {
    const file = "D:/论文存档/Edge 阅读 #2.PDF";
    const first = (await openDocumentFile(file, { pdf: { page: 17 } }))!;
    expect(first.path.toLowerCase()).toBe(file.toLowerCase());
    expect(first.kind).toBe("pdf");
    expect(first.pdfLocation.page).toBe(17);
    expect(await openDocumentFile(file, { pdf: { page: 8 } })).toBe(first);
    expect(first.pdfTarget).toEqual({ page: 8 });
    expect(mocks.registerRoot).not.toHaveBeenCalled();
    expect(mocks.open).not.toHaveBeenCalled();
  });

  it("opens an authorized noncurrent document without depending on the current project's disk", async () => {
    mocks.registerRoot.mockRejectedValue(new Error("current disk missing"));
    expect(await openDocumentFile("/other/a.md")).toBeInstanceOf(DocumentTab);
    expect(mocks.registerRoot).not.toHaveBeenCalled();
    await expect(openDocumentFile("/r/a.md")).rejects.toThrow("current disk missing");
  });
  it.each(["md", "pdf"])(
    "deduplicates concurrent %s opens, aliases and subsequent double clicks",
    async (extension) => {
      const [first, second] = await Promise.all([
        openDocumentFile(`/r/a.${extension}`),
        openDocumentFile(`/r/./a.${extension}`),
      ]);
      expect(first).toBe(second);
      const alias = await openDocumentFile(`/r/link.${extension}`);
      expect(alias).toBe(first);
      expect(store.get(tabsAtom)).toHaveLength(1);
      expect(store.get(activeResourceTabAtom)).toBe(first);
    },
  );
  it("opens images and decks in a tab of this app and leaves other Office files to the system", async () => {
    // 每个文件各是各的（默认的假 stat 给所有路径同一个编号，会被当成同一份）
    mocks.stat.mockImplementation(async (path: string) => ({ isFile: true, dev: 2, ino: path.length }));
    const image = await openDocumentFile("/r/a.png");
    const deck = await openDocumentFile("/r/汇报.PPTX");
    await openDocumentFile("/r/a.docx");
    await openDocumentFile("/r/old.ppt");
    expect(image?.kind).toBe("image");
    expect(deck?.kind).toBe("slides");
    expect(mocks.open.mock.calls).toEqual([["/r/a.docx"], ["/r/old.ppt"]]);
    expect(store.get(tabsAtom)).toEqual([image, deck]);
  });
  it("keeps slide edits on cancel or failed save and switches to a new version on successful save", async () => {
    const bytes = await createReportPptx({
      meta: { title: "组会", type: "组会", project: "课题", until: "2026-12-18T12:00:00+08:00" },
      draft: { title: "原始报告", summary: "", palette: "navy", chapters: [], slides: [] },
      evidence: [],
      images: [],
      warnings: [],
    });
    const tab = (await openDocumentFile("/r/汇报.pptx"))!;
    tab.slideEditor = new SlideEditor(await readSlideDeck(bytes), bytes, 1);
    tab.slideEditor.edit(0, { notes: "改过的讲稿" });
    expect(tab.hasUnsavedChanges).toBe(true);
    mocks.buttons.mockResolvedValueOnce("cancel");
    expect(await TabWorkspace.close(tab.id)).toBe(false);
    mocks.version.mockRejectedValueOnce(new Error("disk full"));
    expect(await tab.save()).toBe(false);
    expect(tab.hasUnsavedChanges).toBe(true);
    expect(tab.path).toBe("/r/汇报.pptx");
    mocks.version.mockResolvedValueOnce("/r/汇报-2.pptx");
    expect(await tab.save()).toBe(true);
    expect(tab.hasUnsavedChanges).toBe(false);
    expect(tab.path).toBe("/r/汇报-2.pptx");
    expect((await readSlideDeck(mocks.version.mock.calls[1][1])).slides[0].notes).toBe("改过的讲稿");
    expect((await readSlideDeck(bytes)).slides[0].notes).not.toBe("改过的讲稿");
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });
  it("does not reuse a stale inode after the original path has been replaced", async () => {
    const first = await openDocumentFile("/r/a.md");
    mocks.stat.mockImplementation(async (path: string) => ({ isFile: true, dev: 2, ino: path === "/r/a.md" ? 4 : 3 }));
    const movedOriginal = await openDocumentFile("/r/moved.md");
    expect(movedOriginal).not.toBe(first);
    expect(movedOriginal!.path).toBe("/r/moved.md");
    expect(store.get(tabsAtom)).toHaveLength(2);
  });
  it("still deduplicates aliases after an external editor atomically replaces the file", async () => {
    const first = await openDocumentFile("/r/a.md");
    mocks.stat.mockResolvedValue({ isFile: true, dev: 2, ino: 4 });
    expect(await openDocumentFile("/r/link.md")).toBe(first);
    expect(store.get(tabsAtom)).toHaveLength(1);
  });
  it("does not open a tab when the scoped stat operation is denied", async () => {
    mocks.stat.mockRejectedValue(new Error("access denied"));
    await expect(openDocumentFile("/private/a.md")).rejects.toThrow("access denied");
    expect(store.get(tabsAtom)).toHaveLength(0);
  });
  it("keeps a dirty tab open on cancellation, and saves before closing", async () => {
    vi.useFakeTimers();
    const tab = (await openDocumentFile("/r/a.md"))!;
    await tab.loadMarkdown();
    tab.markdown!.edit("new note");
    expect(tab.hasUnsavedChanges).toBe(true);
    mocks.buttons.mockResolvedValueOnce("cancel");
    expect(await TabWorkspace.close(tab.id)).toBe(false);
    expect(tab.closing).toBe(false);
    mocks.buttons.mockResolvedValueOnce("save");
    const closing = TabWorkspace.close(tab.id);
    await vi.advanceTimersByTimeAsync(501);
    await closing;
    expect(mocks.writeFile).toHaveBeenCalledOnce();
    expect(tab.hasUnsavedChanges).toBe(false);
    expect(store.get(tabsAtom)).toHaveLength(0);
  });
  it("retains edited text and the tab when save conflicts", async () => {
    const tab = (await openDocumentFile("/r/a.md"))!;
    await tab.loadMarkdown();
    tab.markdown!.edit("edited");
    mocks.readFile.mockResolvedValue(new TextEncoder().encode("external"));
    mocks.buttons.mockResolvedValue("save");
    expect(await TabWorkspace.close(tab.id)).toBe(false);
    expect(tab.error).toBe("document.errors.fileChanged");
    expect(tab.markdown!.text).toBe("edited");
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });
  it("discards only after explicit confirmation and does not prompt for an unedited note", async () => {
    const tab = new DocumentTab("/r/a.md", "markdown");
    await tab.loadMarkdown();
    expect(await tab.beforeClose!()).toBe(true);
    expect(mocks.buttons).not.toHaveBeenCalled();
    tab.markdown!.edit("edit");
    mocks.buttons.mockResolvedValue("discard");
    expect(await tab.beforeClose!()).toBe(true);
    expect(mocks.writeFile).not.toHaveBeenCalled();
  });
});
