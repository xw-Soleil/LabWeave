import { Dialog } from "@/components/ui/dialog";
import { Tab } from "@/core/Tab";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import { exists } from "@tauri-apps/plugin-fs";
import { open } from "@tauri-apps/plugin-shell";
import i18next from "i18next";
import { FileText, Image, NotebookPen, Presentation } from "lucide-react";
import { lazy, Suspense } from "react";
import { toast } from "sonner";
import { URI } from "vscode-uri";
import { identifyDocument, documentKey, documentPath, MarkdownDocument, markdownFileIO } from "./DocumentFile";
import type { OutlinePosition } from "./NoteHeadings";
import { noteDocument } from "./ActivityLog";
import { notifyResearchFilesChanged, ResearchFolder } from "./ResearchFolder";
import { documentKindOf, type DocumentKind } from "./ResearchShell";
import { loadAnnotationStore, type PdfAnnotationStore } from "./PdfAnnotationStore";
import { lastPdfPosition, rememberPdfPosition, type PdfLocation } from "./PdfLastPosition";
import type { SlideEditor } from "./SlideEditor";

const DocumentView = lazy(() => import("./DocumentView"));
export const documentText = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`document.${key}`, { ns: "research", ...options, interpolation: { escapeValue: false } });

export function documentError(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  const known = [
    "fileChanged",
    "pdfTimeout",
    "pdfWorkerFailed",
    "pdfLocked",
    "pdfEmpty",
    "pdfTooLarge",
    "pdfRenderFailed",
    "imageNotLocal",
    "fileClosed",
    "unsupportedLink",
    "noteNotFound",
    "linkReadFailed",
    "headingNotFound",
    "editsDuringReload",
    "annotationBusy",
    "annotationLocation",
    "annotationReadFailed",
    "annotationWriteFailed",
    "annotationCorrupt",
    "annotationChanged",
    "annotationCleanupFailed",
    "annotationDestinationExists",
    "annotationRollbackFailed",
    "annotationReadOnly",
    "slidesUnreadable",
  ];
  if (known.includes(code)) return documentText(`errors.${code}`);
  if (error instanceof Error && error.name === "PasswordException") return documentText("errors.pdfLocked");
  return documentText("errors.failed", { error: code });
}

export { documentKindOf, type DocumentKind };

export class DocumentTab extends Tab {
  uri: URI;
  markdown?: MarkdownDocument;
  annotations?: PdfAnnotationStore;
  loadingAnnotations = false;
  private annotationActions = new Set<Promise<unknown>>();
  private annotationLoading?: Promise<void>;
  private annotationSaveTimer?: ReturnType<typeof setTimeout>;
  private pageLabels?: Promise<string[] | null>;
  error = "";
  saving = false;
  loadingMarkdown = false;
  markdownHeading?: string;
  /** 读到哪了，大纲面板按它亮出当前标题；变了会发 outline-position */
  outlinePosition?: OutlinePosition;
  /** 现在读到的页码和缩放。阅读器用 setPdfLocation 改它，同时记到本机，下次打开回到这里 */
  pdfLocation: PdfLocation = { page: 1, scale: "fit-width" };
  /** 白板上的 PDF 摘录卡片双击过来：跳到这一页（从 1 数）并选中这条批注，阅读器处理完清空 */
  pdfTarget?: PdfTarget;
  /** 只在本次点击后尝试定位，绝不写回截图或 PDF。 */
  pdfScreenshot?: string[];
  /** 看 PPT 时翻到第几页（从 0 数），切走标签页再回来还在这一页 */
  slidesPage = 0;
  slideEditor?: SlideEditor;
  private loading?: Promise<void>;
  private readonly component = () => (
    <Suspense fallback={<div className="text-muted-foreground p-6">{documentText("loading")}</div>}>
      <DocumentView tab={this} />
    </Suspense>
  );

  constructor(
    public path: string,
    readonly kind: DocumentKind,
  ) {
    super({});
    this.uri = URI.file(path);
    if (kind === "pdf") this.pdfLocation = lastPdfPosition(path) ?? this.pdfLocation;
    this.closeOnEscape = false;
    this.beforeClose = async () => {
      if (!(await this.finishAnnotationActions())) return false;
      if (this.annotations?.moving) return false;
      if (!this.hasUnsavedChanges && !this.saving) return true;
      TabWorkspace.focus(this.id);
      const answer = await Dialog.buttons(
        documentText(this.kind === "pdf" ? "annotation.closeTitle" : "closeTitle"),
        this.title,
        [
          { id: "cancel", label: documentText("cancel"), variant: "ghost" },
          { id: "discard", label: documentText("discard"), variant: "destructive" },
          { id: "save", label: documentText(this.kind === "slides" ? "slides.save" : "save") },
        ],
      );
      if (answer === "save") return (await this.save()) && !this.hasUnsavedChanges;
      if (answer === "discard" && !this.saving) {
        clearTimeout(this.annotationSaveTimer);
        return true;
      }
      return false;
    };
  }

  override get title() {
    if (this.kind === "slides") {
      const report = /(?:^|[\\/])汇报[\\/]([^\\/]+)[\\/]汇报(?:-(\d+))?\.pptx$/i.exec(this.path);
      if (report) return `${report[1]} · V${report[2] ?? 1}`;
    }
    return this.path.split("/").at(-1) ?? this.path;
  }
  override get icon() {
    return { markdown: NotebookPen, image: Image, slides: Presentation, pdf: FileText }[this.kind];
  }
  override get hasUnsavedChanges() {
    return (
      this.pendingAnnotations || (this.markdown?.dirty ?? this.annotations?.dirty ?? this.slideEditor?.dirty ?? false)
    );
  }
  getComponent() {
    return this.component;
  }
  setPdfLocation(change: Partial<PdfLocation>) {
    Object.assign(this.pdfLocation, change);
    rememberPdfPosition(this.path, this.pdfLocation);
  }

  changed() {
    this.emit("state-change");
    store.set(tabsAtom, [...store.get(tabsAtom)]);
  }

  rebindPath(path: string) {
    this.path = documentPath(path);
    this.uri = URI.file(this.path);
    if (this.kind === "pdf") rememberPdfPosition(this.path, this.pdfLocation);
    this.changed();
  }

  get pendingAnnotations() {
    return this.annotationActions.size > 0;
  }

  async runAnnotationAction(action: () => Promise<void>) {
    const pending = Promise.resolve().then(action);
    this.annotationActions.add(pending);
    this.changed();
    try {
      await pending;
    } finally {
      this.annotationActions.delete(pending);
      this.changed();
    }
  }

  async finishAnnotationActions() {
    const results = await Promise.allSettled(this.annotationActions);
    return results.every((result) => result.status === "fulfilled");
  }

  async pdfPageLabel(pageIndex: number): Promise<string> {
    // EmbedPDF 2.15.1 omits PageLabels; reuse the existing range reader only for this metadata.
    this.pageLabels ??= (async () => {
      const { openPdfDocument } = await import("./PdfDocument");
      const session = await openPdfDocument(this.path, (error, phase) => {
        // 读取失败已由下方的 Promise 处理，清理文件句柄的错误才需要单独提示。
        if (phase === "cleanup") toast.error(documentError(error));
      });
      try {
        return await session.run(session.document.getPageLabels());
      } finally {
        await session.destroy();
      }
    })().catch((error) => {
      // 只有印刷页码依赖第二个解析器。它不可用时本标签沿用实际页序，避免每次批注都重试。
      if (error instanceof Error && (error.message === "pdfWorkerFailed" || error.message === "pdfTimeout")) {
        return null;
      }
      this.pageLabels = undefined;
      throw error;
    });
    return (await this.pageLabels)?.[pageIndex] ?? String(pageIndex + 1);
  }

  override async dispose() {
    clearTimeout(this.annotationSaveTimer);
    await super.dispose();
  }

  loadAnnotations(reload = false): Promise<void> {
    if (this.annotationLoading) return this.annotationLoading;
    if (this.closing || this.saving || this.pendingAnnotations || (this.annotations && !reload))
      return Promise.resolve();
    this.loadingAnnotations = true;
    this.changed();
    this.annotationLoading = (async () => {
      if (this.annotations) await this.annotations.reload();
      else {
        const annotations = await loadAnnotationStore(this.path);
        if (!this.closing) this.annotations = annotations;
      }
      if (!this.closing) this.error = "";
      // 活动记录先看一眼这篇现在有哪些批注，之后才比得出多了哪条
      if (!this.closing) noteDocument(this);
    })()
      .catch((error) => {
        if (!this.closing) this.error = documentError(error);
      })
      .finally(() => {
        this.annotationLoading = undefined;
        this.loadingAnnotations = false;
        if (!this.closing) this.changed();
      });
    return this.annotationLoading;
  }

  annotationsChanged() {
    this.changed();
    clearTimeout(this.annotationSaveTimer);
    if (!this.error && !this.annotations?.moving)
      this.annotationSaveTimer = setTimeout(() => {
        if (!this.closing) void this.save();
      }, 500);
  }

  loadMarkdown(reload = false): Promise<void> {
    if (this.loading) return this.loading;
    if (this.closing || this.saving || (this.markdown && !reload)) return Promise.resolve();
    const original = this.markdown;
    const text = original?.text;
    this.loadingMarkdown = true;
    this.changed();
    this.loading = markdownFileIO
      .read(this.path)
      .then((snapshot) => {
        if (this.closing) return;
        if (this.markdown !== original || this.markdown?.text !== text) throw new Error("editsDuringReload");
        this.markdown = new MarkdownDocument(this.path, snapshot);
        this.error = "";
      })
      .catch((error) => {
        if (!this.closing) this.error = documentError(error);
      })
      .finally(() => {
        this.loading = undefined;
        this.loadingMarkdown = false;
        this.changed();
      });
    return this.loading;
  }

  async save(): Promise<boolean> {
    if (this.kind === "slides") {
      const editor = this.slideEditor;
      if (!editor || this.saving || this.closing) return false;
      if (!editor.dirty) return true;
      this.saving = true;
      this.changed();
      try {
        const saved = editor.slides;
        const [{ encodeSlideChanges }, { saveSlideVersion }] = await Promise.all([
          import("./SlideEditor"),
          import("./SlideVersions"),
        ]);
        const path = await saveSlideVersion(this.path, await encodeSlideChanges(editor, saved), true);
        editor.markSaved(saved);
        // 新文件属于独立版本。切换路径后重读落盘内容，下一次对比以新版为准。
        if (!editor.dirty) this.slideEditor = undefined;
        this.rebindPath(path);
        toast.success(documentText("slides.saved", { name: path.split(/[\\/]/).at(-1) }));
        return true;
      } catch (error) {
        toast.error(documentError(error));
        return false;
      } finally {
        this.saving = false;
        this.changed();
      }
    }
    if (!(await this.finishAnnotationActions())) return false;
    const document = this.kind === "pdf" ? this.annotations : this.markdown;
    if (!document || this.loadingMarkdown || this.loadingAnnotations || this.closing) return false;
    clearTimeout(this.annotationSaveTimer);
    this.saving = true;
    this.changed();
    try {
      await document.save();
      this.error = "";
      notifyResearchFilesChanged();
      noteDocument(this);
      return true;
    } catch (error) {
      this.error = documentError(error);
      toast.error(this.error);
      return false;
    } finally {
      this.saving = false;
      this.changed();
    }
  }
}

export function activeDocumentTab(): DocumentTab | undefined {
  const tab = store.get(activeResourceTabAtom);
  return tab instanceof DocumentTab ? tab : undefined;
}

const opening = new Map<string, Promise<DocumentTab>>();

export interface PdfTarget {
  page: number;
  annotationId?: string;
  /** 灵感截图的 PDF 坐标，仅临时定位，不创建批注。 */
  box?: number[];
  /** AI 回答里的引用带过来的原句：打开后用阅读器的查找把它标出来 */
  quote?: string;
}

export async function openDocumentFile(
  path: string,
  options?: { heading?: string; pdf?: PdfTarget; pdfScreenshot?: string[] },
): Promise<DocumentTab | undefined> {
  const kind = documentKindOf(path);
  if (!kind) {
    await open(path);
    return;
  }
  if (ResearchFolder.isInside(path)) await ResearchFolder.ensureRootRegistered();
  const identified = await identifyDocument(path);
  const { key } = identified;
  let task = opening.get(key);
  if (!task) {
    task = Promise.resolve().then(async () => {
      const tabs = store.get(tabsAtom).filter((tab): tab is DocumentTab => tab instanceof DocumentTab && !tab.closing);
      let existing = tabs.find((tab) => documentKey(tab.path) === documentKey(identified.path));
      if (!existing) {
        for (const tab of tabs) {
          // Atomic saves and renames can change the file behind an open path.
          if ((await exists(tab.path)) && (await identifyDocument(tab.path)).key === key && !tab.closing) {
            existing = tab;
            break;
          }
        }
      }
      return existing ?? new DocumentTab(identified.path, kind);
    });
    opening.set(key, task);
  }
  try {
    const tab = await task;
    if (options?.heading && tab.kind === "markdown") {
      tab.markdownHeading = options.heading;
      tab.changed();
    }
    if (tab.kind === "pdf" && (options?.pdf || options?.pdfScreenshot || tab.pdfScreenshot)) {
      // 刚打开的标签页按 pdfLocation 定初始页，先落到那一页，免得从上次读到的地方再跳一次
      if (options?.pdf) tab.setPdfLocation({ page: options.pdf.page });
      tab.pdfTarget = options?.pdf;
      tab.pdfScreenshot = options?.pdf ? undefined : options?.pdfScreenshot;
      tab.changed();
    }
    if (TabWorkspace.get(tab.id)) TabWorkspace.focus(tab.id);
    else TabWorkspace.open(tab);
    return tab;
  } finally {
    if (opening.get(key) === task) opening.delete(key);
  }
}
