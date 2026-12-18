import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { cn } from "@/utils/cn";
import {
  PdfAnnotationSubtype,
  PdfErrorCode,
  type PdfAnnotationObject,
  type PdfDocumentObject,
  type PdfPageObject,
} from "@embedpdf/models";
import type { SelectionScope } from "@embedpdf/plugin-selection";
import {
  Bot,
  Copy,
  Camera,
  Crop,
  Eraser,
  Highlighter,
  Languages,
  Lightbulb,
  MessageSquarePlus,
  MousePointer2,
  Pencil,
  Redo2,
  RefreshCw,
  Save,
  Search,
  Send,
  SlidersHorizontal,
  StickyNote,
  Trash2,
  Type,
  Underline,
  Undo2,
  X,
} from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type PointerEvent } from "react";
import { toast } from "sonner";
import { BoardMenu } from "./BoardMenu";
import type { BoardChoice } from "./BoardPicker";
import { DocumentTab, documentError, documentText as t } from "./DocumentTab";
import {
  annotationBounds,
  annotationColors,
  annotationSortIndex,
  clientToReader,
  eraseInkPaths,
  filterAnnotations,
  newAnnotation,
  pdfRectToReader,
  pdfToReader,
  readerRectToPdf,
  readerToPdf,
  roundedAnnotationPosition,
  type AnnotationPosition,
  type AnnotationType,
  type PdfAnnotation,
  type PdfPoint,
} from "./PdfAnnotations";
import type { PdfReaderEngine } from "./PdfReader";
import { formattedSelection } from "./PdfSelectionRects";
import { autoTranslateEnabled } from "./TranslateCard";

/** snip：截一块图记到灵感库。框完不留批注，在框下面弹出记灵感的小卡片 */
type Tool = "select" | AnnotationType | "eraser" | "snip";
/** 刚截下来的那一块：在哪一页、PDF 坐标里的框、松手时框在屏幕上的位置（小卡片照它摆） */
export interface PdfSnip {
  pageIndex: number;
  box: [number, number, number, number];
  client: { left: number; top: number; right: number; bottom: number };
}
type ExternalAnnotation = { id: string; pageIndex: number; source: PdfAnnotationObject };
const tools = {
  select: MousePointer2,
  highlight: Highlighter,
  underline: Underline,
  note: StickyNote,
  text: Type,
  image: Crop,
  ink: Pencil,
  eraser: Eraser,
};
const report = (error: unknown) => toast.error(documentError(error));

export function usePdfAnnotations(
  tab: DocumentTab,
  pdf: PdfDocumentObject,
  engine: PdfReaderEngine,
  selection: SelectionScope | undefined,
  reveal: () => void,
) {
  const [tool, setTool] = useState<Tool>("select");
  const [filterText, setFilterText] = useState("");
  const [filterColor, setFilterColor] = useState("");
  const [color, setColor] = useState<string>(annotationColors.yellow);
  const [selected, setSelected] = useState("");
  const [menu, setMenu] = useState(false);
  const [snip, setSnip] = useState<PdfSnip>();
  const [external, setExternal] = useState<ExternalAnnotation[]>([]);
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState("");
  const [, update] = useState(0);
  const knownPages = useRef(new Set<number>());
  const scanningRef = useRef(false);
  const live = useRef(true);
  const drawing = useRef(false);
  useEffect(() => {
    live.current = true;
    void tab.loadAnnotations();
    const changed = () => update((value) => value + 1);
    tab.on("state-change", changed);
    return () => {
      live.current = false;
      tab.off("state-change", changed);
    };
  }, [tab]);
  // 和 Zotero 一样：点页面空白处或按 Esc 取消选中；点批注本身、侧栏卡片、工具栏不算
  useEffect(() => {
    if (!selected) return;
    const onPointerDown = (event: globalThis.PointerEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (!target?.closest("[data-pdf-page]") || target.closest("[data-annotation-id], .pg-document-pdf[data-pan]"))
        return;
      setSelected("");
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
      setSelected("");
    };
    window.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [selected]);
  const enabled =
    !!tab.annotations &&
    !tab.annotations.moving &&
    !tab.annotations.locationFailed &&
    !tab.loadingAnnotations &&
    !tab.pendingAnnotations;
  const items = tab.annotations?.annotations ?? [];
  const commit = (annotations: PdfAnnotation[]) => {
    if (!enabled || tab.closing) return;
    tab.annotations!.change(annotations);
    tab.annotationsChanged();
  };
  /** 选中一条批注；show 为 false 时不动侧栏（刚划完高亮、框完图，不把批注栏弹出来） */
  const select = (id: string, show = true) => {
    if (!live.current) return;
    setSelected(id);
    if (show) {
      // 从原文跳到批注时，不能让旧筛选条件挡住要编辑的卡片。
      if (id && (filterText || filterColor)) {
        const item = tab.annotations?.annotations.find((item) => item.id === id);
        if (item && !filterAnnotations([item], filterText, filterColor).length) {
          setFilterText("");
          setFilterColor("");
        }
      }
      reveal();
    }
  };
  const action = (work: () => Promise<void>) => {
    const release = engine.retain();
    return tab.runAnnotationAction(work).finally(release);
  };
  const add = (type: AnnotationType, position: AnnotationPosition, text = "", focusComment = false) =>
    action(async () => {
      const model = tab.annotations;
      if (!model || model.moving) return;
      const page = pdf.pages[position.pageIndex];
      const geometryTask = selection?.getState().geometry[page.index] ?? engine.getPageGeometry(pdf, page).toPromise();
      const [pageLabel, geometry] = await Promise.all([tab.pdfPageLabel(page.index), geometryTask]);
      if (tab.closing || model !== tab.annotations || model.moving) throw new Error("annotationBusy");
      const annotation = newAnnotation(type, color, position, page, geometry, text, pageLabel);
      while (model.annotations.some((item) => item.id === annotation.id))
        annotation.id = newAnnotation(type, color, position, page, geometry).id;
      commit([...model.annotations, annotation]);
      select(annotation.id, focusComment);
      // 做完一次就回到普通光标；手绘要连着画好几笔，留在手绘上
      if (type !== "ink" && live.current) setTool("select");
      if (focusComment && live.current)
        requestAnimationFrame(() => document.getElementById(`annotation-comment-${tab.id}-${annotation.id}`)?.focus());
    });
  /** 返回新建的批注（跨好几页时不止一条），什么都没建时是空数组 */
  const annotateSelection = async (
    type: "highlight" | "underline",
    addComment = false,
    chosenColor = color,
    /** 划词翻译卡片「高亮并写进批注」时带上译文 */
    comment = "",
  ) => {
    // Capture selection state before plugin teardown or another gesture can clear it.
    // 高亮的框用我们按行算的，不用选区插件的松框：那种框在有的 PDF 上比字高出三四倍
    const formatted = selection ? formattedSelection(selection.getState()) : [];
    const geometries = selection?.getState().geometry;
    const textTask = selection && enabled && formatted.length ? selection.getSelectedText() : undefined;
    const created: PdfAnnotation[] = [];
    await action(async () => {
      if (!selection || !enabled) return;
      if (!formatted.length) return;
      const model = tab.annotations!;
      const texts = await textTask!.toPromise();
      // Zotero represents at most two adjacent pages in one annotation via nextPageRects.
      for (let i = 0; i < formatted.length; i += 2) {
        const first = formatted[i];
        const page = pdf.pages[first.pageIndex];
        const pageLabel = await tab.pdfPageLabel(page.index);
        const position: AnnotationPosition = {
          pageIndex: page.index,
          rects: first.segmentRects.map((rect) => readerRectToPdf(page, rect)),
        };
        let text = texts[i] ?? "";
        const next = formatted[i + 1];
        if (next && next.pageIndex === page.index + 1) {
          position.nextPageRects = next.segmentRects.map((rect) => readerRectToPdf(pdf.pages[next.pageIndex], rect));
          text += " " + (texts[i + 1] ?? "");
        } else if (next) i--;
        const geometry = geometries?.[page.index] ?? (await engine.getPageGeometry(pdf, page).toPromise());
        created.push(newAnnotation(type, chosenColor, position, page, geometry, text, pageLabel));
      }
      if (tab.closing || tab.annotations !== model || model.moving) throw new Error("annotationBusy");
      if (comment) created[0] = { ...created[0], comment };
      commit([...model.annotations, ...created]);
      if (live.current) {
        selection.clear();
        setMenu(false);
        setTool("select");
      }
      select(created[0].id, addComment);
      if (addComment && live.current)
        requestAnimationFrame(() => document.getElementById(`annotation-comment-${tab.id}-${created[0].id}`)?.focus());
    });
    return created;
  };
  const selectionAction = useRef(annotateSelection);
  selectionAction.current = annotateSelection;
  useEffect(() => {
    if (!selection) return;
    const offStart = selection.onBeginSelection(() => setMenu(false));
    const offEnd = selection.onEndSelection(() => {
      if (!selection.getFormattedSelection().length) return;
      if (tool === "highlight" || tool === "underline") void selectionAction.current(tool).catch(report);
      // 框选、便签这些工具拖动时不该选中文字；万一选上了就清掉，也不弹菜单
      else if (tool !== "select") selection.clear();
      else setMenu(true);
    });
    const offChange = selection.onSelectionChange((value) => {
      if (!value) setMenu(false);
    });
    return () => {
      offStart();
      offEnd();
      offChange();
    };
  }, [selection, tool]);
  const receiveExternal = useCallback((page: PdfPageObject, values: PdfAnnotationObject[]) => {
    if (!live.current || knownPages.current.has(page.index)) return;
    knownPages.current.add(page.index);
    const annotations = values
      .filter(
        (item) =>
          item.type !== PdfAnnotationSubtype.LINK &&
          item.type !== PdfAnnotationSubtype.WIDGET &&
          item.type !== PdfAnnotationSubtype.POPUP,
      )
      .map((source) => ({ id: `external-${page.index}-${source.id}`, pageIndex: page.index, source }));
    if (annotations.length)
      setExternal((old) =>
        [...old, ...annotations].sort(
          (a, b) => a.pageIndex - b.pageIndex || a.source.rect.origin.y - b.source.rect.origin.y,
        ),
      );
  }, []);
  const scanExternal = useCallback(async () => {
    if (scanningRef.current) return;
    scanningRef.current = true;
    setScanning(true);
    setScanError("");
    try {
      for (const page of pdf.pages) {
        if (!live.current) return;
        if (!knownPages.current.has(page.index))
          receiveExternal(page, await engine.getPageAnnotations(pdf, page).toPromise());
      }
    } catch (error) {
      if (live.current) setScanError(documentError(error));
    } finally {
      scanningRef.current = false;
      if (live.current) setScanning(false);
    }
  }, [pdf, engine, receiveExternal]);
  const finishErase = (before: PdfAnnotation[], after: PdfAnnotation[], page: PdfPageObject) =>
    action(async () => {
      if (before.length === after.length && before.every((item, index) => item === after[index])) return;
      const model = tab.annotations;
      const geometry =
        selection?.getState().geometry[page.index] ?? (await engine.getPageGeometry(pdf, page).toPromise());
      if (tab.closing || !model || model.moving) throw new Error("annotationBusy");
      if (model.annotations !== before) throw new Error("annotationBusy");
      commit(
        after.map((item) => {
          if (before.includes(item)) return item;
          const position = roundedAnnotationPosition(item.position);
          return { ...item, position, sortIndex: annotationSortIndex(page, position, geometry) };
        }),
      );
    });
  const edit = (id: string, patch: Partial<Pick<PdfAnnotation, "color" | "comment" | "tags">>) =>
    commit(
      items.map((item) =>
        item.id === id && !item.readOnly ? { ...item, ...patch, dateModified: new Date().toISOString() } : item,
      ),
    );
  const history = (redo: boolean) => {
    if (!enabled || drawing.current) return;
    if (redo) tab.annotations!.redo();
    else tab.annotations!.undo();
    tab.annotationsChanged();
  };
  return {
    tab,
    pdf,
    engine,
    selection,
    tool,
    setTool,
    color,
    setColor,
    selected,
    select,
    menu,
    setMenu,
    snip,
    setSnip,
    enabled,
    items,
    add,
    annotateSelection,
    commit,
    edit,
    history,
    filterText,
    setFilterText,
    filterColor,
    setFilterColor,
    external,
    receiveExternal,
    scanExternal,
    scanning,
    scanError,
    finishErase,
    drawing,
  };
}
export type AnnotationController = ReturnType<typeof usePdfAnnotations>;

function Colors({
  value,
  onChange,
  disabled = false,
  stacked = false,
  fit = false,
}: {
  value: string;
  onChange: (color: string) => void;
  disabled?: boolean;
  /** 选区菜单里用：平时几个圆点叠在一起，鼠标移上去才散开（照 Agentero），不占一长条 */
  stacked?: boolean;
  /**
   * 批注侧栏里用：占满这一行剩下的宽度。放得下就全摊开；侧栏拖窄了放不下，就按宽度收紧、叠起来，
   * 鼠标移上去再弹开（弹开时会盖到右边的按钮上，由用到它的那一行把按钮淡出）
   */
  fit?: boolean;
}) {
  const [spread, setSpread] = useState(false);
  const [room, setRoom] = useState(Infinity);
  const box = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const element = box.current;
    if (!fit || !element) return;
    const measure = () => setRoom(element.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [fit]);
  if (stacked || fit) {
    const colors = Object.entries(annotationColors);
    const gaps = colors.length - 1;
    // 聚拢时相邻两个圆点叠住一半，散开后各自分开
    const loose = 20;
    const resting = fit ? Math.min(loose, Math.max(8, Math.floor((room - 28) / gaps))) : 8;
    const step = spread ? loose : resting;
    const motion = "duration-300 ease-[cubic-bezier(0.34,1.4,0.64,1)] motion-reduce:transition-none";
    return (
      <div
        ref={box}
        role="group"
        aria-label={t("annotation.color")}
        // peer、data-covers：同一行后面的按钮靠它们知道圆点弹开后盖过来了
        className={cn("relative h-7", fit ? "peer min-w-0 flex-1" : "shrink-0 transition-[width]", !fit && motion)}
        style={fit ? undefined : { width: 28 + gaps * step }}
        data-covers={fit && spread && room < 28 + gaps * loose}
        onPointerEnter={() => setSpread(true)}
        onPointerLeave={() => setSpread(false)}
        onFocusCapture={() => setSpread(true)}
        onBlurCapture={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) setSpread(false);
        }}
      >
        {colors.map(([name, color], index) => (
          <button
            key={name}
            type="button"
            aria-label={t(`annotation.colors.${name}`)}
            title={t(`annotation.colors.${name}`)}
            aria-pressed={value === color}
            disabled={disabled}
            className={cn(
              "focus-visible:ring-ring/50 absolute top-0 flex size-7 items-center justify-center rounded-full transition-[left] outline-none focus-visible:ring-2 active:scale-95 disabled:opacity-50",
              motion,
            )}
            // 聚拢时上次用的颜色露在最上面，其余按顺序往下压
            style={{ left: index * step, zIndex: value === color ? colors.length + 1 : colors.length - index }}
            onClick={() => onChange(color)}
          >
            <span
              className={cn(
                "size-4 rounded-full border border-black/25 transition-shadow dark:border-white/25",
                spread ? "shadow-md" : "shadow-sm",
                value === color && "ring-foreground ring-offset-background ring-2 ring-offset-1",
              )}
              style={{ background: color }}
            />
          </button>
        ))}
      </div>
    );
  }
  return (
    <div role="group" aria-label={t("annotation.color")} className="flex flex-wrap gap-1">
      {Object.entries(annotationColors).map(([name, color]) => (
        <Button
          key={name}
          variant="ghost"
          size="icon"
          className="size-7"
          aria-label={t(`annotation.colors.${name}`)}
          title={t(`annotation.colors.${name}`)}
          aria-pressed={value === color}
          disabled={disabled}
          onClick={() => onChange(color)}
        >
          <span
            className={cn(
              "size-4 rounded-full border",
              value === color && "ring-foreground ring-offset-background ring-2 ring-offset-2",
            )}
            style={{ background: color }}
          />
        </Button>
      ))}
    </div>
  );
}

export function PdfAnnotationToolbar({
  controller: c,
  className,
  onSnip,
}: {
  controller: AnnotationController;
  /** 截图记到灵感库；这份 PDF 不许复制内容时不给 */
  onSnip?: () => void;
  className?: string;
}) {
  const reload = async () => {
    if (
      c.tab.hasUnsavedChanges &&
      (await Dialog.buttons(t("reloadTitle"), t("reloadDescription"), [
        { id: "cancel", label: t("cancel"), variant: "ghost" },
        { id: "reload", label: t("reload"), variant: "destructive" },
      ])) !== "reload"
    )
      return;
    await c.tab.loadAnnotations(true);
  };
  return (
    <>
      <div
        role="toolbar"
        aria-label={t("annotation.tools")}
        className={cn("flex flex-wrap items-center gap-1 border-b px-2 py-1", className)}
      >
        {Object.entries(tools).map(([name, Icon]) => (
          <Button
            key={name}
            variant={c.tool === name ? "secondary" : "ghost"}
            size="icon"
            aria-label={t(`annotation.${name}`)}
            title={t(`annotation.${name}`)}
            aria-pressed={c.tool === name}
            disabled={!c.enabled && name !== "select"}
            onClick={() => {
              c.selection?.clear();
              c.setTool(name as Tool);
            }}
          >
            <Icon />
          </Button>
        ))}
        <Popover>
          <PopoverTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={t("annotation.color")} title={t("annotation.color")}>
              <span className="size-5 rounded-full border" style={{ background: c.color }} />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-2">
            <Colors value={c.color} onChange={c.setColor} />
          </PopoverContent>
        </Popover>
        {onSnip && (
          <>
            <div className="mx-1 h-5 border-l" />
            <Button
              variant={c.tool === "snip" ? "secondary" : "ghost"}
              size="sm"
              className="h-7 gap-1.5 px-2 text-xs"
              data-snip=""
              aria-label={t("annotation.snip")}
              title={t("annotation.snipHint")}
              aria-pressed={c.tool === "snip"}
              onClick={() => (c.tool === "snip" ? c.setTool("select") : onSnip())}
            >
              <Camera />
              {t("annotation.snip")}
            </Button>
          </>
        )}
        <div className="mx-1 h-5 border-l" />
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("annotation.undo")}
          title={t("annotation.undo")}
          disabled={!c.tab.annotations?.canUndo}
          onClick={() => c.history(false)}
        >
          <Undo2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("annotation.redo")}
          title={t("annotation.redo")}
          disabled={!c.tab.annotations?.canRedo}
          onClick={() => c.history(true)}
        >
          <Redo2 />
        </Button>
        <span role="status" className="text-muted-foreground ml-auto text-xs">
          {t(
            c.tab.loadingAnnotations
              ? "loading"
              : c.tab.saving
                ? "saving"
                : c.tab.hasUnsavedChanges
                  ? "annotation.unsaved"
                  : c.tab.annotations
                    ? "annotation.saved"
                    : "annotation.unavailable",
          )}
        </span>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("save")}
          title={t("save")}
          disabled={!c.enabled || c.tab.saving}
          onClick={() => void c.tab.save()}
        >
          <Save />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("reload")}
          title={t("reload")}
          disabled={c.tab.loadingAnnotations || c.tab.saving || c.tab.pendingAnnotations || c.tab.annotations?.moving}
          onClick={() => void reload().catch(report)}
        >
          <RefreshCw />
        </Button>
      </div>
      {(c.tab.error || c.tab.annotations?.locationFailed) && (
        <Alert variant="destructive">
          <AlertDescription>{c.tab.error || t("errors.annotationRollbackFailed")}</AlertDescription>
        </Alert>
      )}
    </>
  );
}

/** 选区菜单在面板里的位置：中线横坐标、菜单下沿，翻译卡片接在下面 */
export type SelectionAnchor = { center: number; bottom: number };

export function PdfSelectionMenu({
  controller: c,
  copy,
  onTranslate,
  onAskAi,
  onCapture,
  onSend,
}: {
  controller: AnnotationController;
  copy: () => void;
  onTranslate?: (anchor: SelectionAnchor) => void;
  onAskAi?: () => void;
  /** 记到灵感库：弹出「记一笔」，带上这段原文和页码 */
  onCapture?: () => void;
  /** 发到白板：在菜单里选了哪块白板以后，先高亮，再把这条高亮发过去 */
  onSend?: (annotation: PdfAnnotation, board: BoardChoice) => void;
}) {
  const [type, setType] = useState<"highlight" | "underline">("highlight");
  const element = useRef<HTMLDivElement>(null);
  const [location, setLocation] = useState({ left: 12, top: 12 });
  const onTranslateRef = useRef(onTranslate);
  onTranslateRef.current = onTranslate;
  const anchor = () => ({
    center: location.left + (element.current?.offsetWidth ?? 0) / 2,
    bottom: location.top + (element.current?.offsetHeight ?? 0),
  });
  useEffect(() => {
    const menu = element.current;
    const panel = menu?.parentElement;
    const selected = c.selection ? formattedSelection(c.selection.getState()).at(-1) : undefined;
    if (!c.menu || !menu || !panel || !selected) return;
    const page = c.pdf.pages[selected.pageIndex];
    const surface = panel.querySelector(`[data-pdf-annotations="${page.index}"]`);
    if (!surface) return;
    const bounds = surface.getBoundingClientRect();
    const parent = panel.getBoundingClientRect();
    const { origin, size } = selected.rect;
    const corners = [
      [origin.x, origin.y],
      [origin.x + size.width, origin.y],
      [origin.x, origin.y + size.height],
      [origin.x + size.width, origin.y + size.height],
    ].map(([x, y]) => {
      const u = x / page.size.width,
        v = y / page.size.height;
      const [a, b] = [
        [u, v],
        [1 - v, u],
        [1 - u, 1 - v],
        [v, 1 - u],
      ][page.rotation % 4];
      return [bounds.left - parent.left + a * bounds.width, bounds.top - parent.top + b * bounds.height];
    });
    const top = Math.min(...corners.map((point) => point[1])) - menu.offsetHeight - 8;
    const left = corners.reduce((sum, point) => sum + point[0], 0) / 4 - menu.offsetWidth / 2;
    const next = {
      left: Math.max(8, Math.min(left, parent.width - menu.offsetWidth - 8)),
      top: Math.max(
        8,
        Math.min(
          top >= 8 ? top : Math.max(...corners.map((point) => point[1])) + 8,
          parent.height - menu.offsetHeight - 8,
        ),
      ),
    };
    setLocation(next);
    // 照用户 Obsidian 插件的「选中就翻译」：开着的话一松开鼠标就翻
    if (autoTranslateEnabled())
      onTranslateRef.current?.({
        center: next.left + menu.offsetWidth / 2,
        bottom: next.top + menu.offsetHeight,
      });
  }, [c.menu, c.pdf, c.selection]);
  if (!c.menu) return null;
  return (
    <div
      ref={element}
      role="toolbar"
      aria-label={t("annotation.selectionMenu")}
      className="bg-popover text-popover-foreground absolute z-50 flex max-w-full flex-wrap items-center gap-1 rounded-lg border p-2 shadow-lg"
      style={location}
      onPointerDown={(event) => event.stopPropagation()}
    >
      <Button
        size="icon"
        variant={type === "highlight" ? "secondary" : "ghost"}
        aria-label={t("annotation.highlight")}
        aria-pressed={type === "highlight"}
        onClick={() => setType("highlight")}
      >
        <Highlighter />
      </Button>
      <Button
        size="icon"
        variant={type === "underline" ? "secondary" : "ghost"}
        aria-label={t("annotation.underline")}
        aria-pressed={type === "underline"}
        onClick={() => setType("underline")}
      >
        <Underline />
      </Button>
      <Colors
        stacked
        value={c.color}
        disabled={!c.enabled}
        onChange={(color) => {
          c.setColor(color);
          void c.annotateSelection(type, false, color).catch(report);
        }}
      />
      <Button size="icon" variant="ghost" aria-label={t("pdf.copy")} onClick={copy}>
        <Copy />
      </Button>
      <Button
        size="icon"
        variant="ghost"
        aria-label={t("annotation.addComment")}
        disabled={!c.enabled}
        onClick={() => void c.annotateSelection(type, true).catch(report)}
      >
        <MessageSquarePlus />
      </Button>
      {(onTranslate || onAskAi || onCapture || onSend) && <span className="bg-border mx-0.5 h-5 w-px" />}
      {onTranslate && (
        <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={() => onTranslate(anchor())}>
          <Languages />
          {t("selection.translate")}
        </Button>
      )}
      {onAskAi && (
        <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={onAskAi}>
          <Bot />
          {t("selection.askAi")}
        </Button>
      )}
      {onCapture && (
        <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" onClick={onCapture}>
          <Lightbulb />
          {t("selection.capture")}
        </Button>
      )}
      {onSend && (
        <BoardMenu
          onPick={(board) =>
            void c
              .annotateSelection(type)
              .then(([first, ...rest]) => {
                if (first) onSend({ ...first, text: [first, ...rest].map((item) => item.text).join(" ") }, board);
              })
              .catch(report)
          }
        >
          <Button variant="ghost" size="sm" className="h-8 gap-1.5 px-2 text-xs" disabled={!c.enabled}>
            <Send />
            {t("toBoard.action")}
          </Button>
        </BoardMenu>
      )}
    </div>
  );
}

function ImagePreview({ item, c }: { item: PdfAnnotation; c: AnnotationController }) {
  const [url, setUrl] = useState("");
  const [error, setError] = useState("");
  useEffect(() => {
    const page = c.pdf.pages[item.position.pageIndex];
    if (!page) return;
    const rect = pdfRectToReader(page, annotationBounds(item.position));
    let live = true,
      url = "";
    setError("");
    const task = c.engine.renderPageRect(c.pdf, page, rect, {
      scaleFactor: Math.min(1, 240 / Math.max(rect.size.width, rect.size.height)),
      dpr: 1,
      imageType: "image/bmp",
      withAnnotations: true,
      withForms: true,
    });
    task.wait(
      (blob) => {
        if (live) {
          url = URL.createObjectURL(blob);
          setUrl(url);
        }
      },
      (error) => {
        if (live && error.type !== "abort") setError(documentError(error));
      },
    );
    return () => {
      live = false;
      task.abort({ code: PdfErrorCode.Cancelled, message: "fileClosed" });
      if (url) URL.revokeObjectURL(url);
    };
  }, [c.engine, c.pdf, item.position]);
  return error ? (
    <span className="text-destructive text-xs">{error}</span>
  ) : url ? (
    <img
      src={url}
      alt={t("annotation.image")}
      className="max-h-40 max-w-full bg-white object-contain"
      onError={() => setError(t("imageFailed"))}
    />
  ) : null;
}

function AnnotationCard({
  item,
  c,
  jump,
  onSend,
}: {
  item: PdfAnnotation;
  c: AnnotationController;
  jump: (page: number, x: number, y: number) => void;
  onSend?: (annotation: PdfAnnotation, board: BoardChoice) => void;
}) {
  // 圈的字和框的图能发到白板；便签、文字框、手绘没有可摘的内容
  const sendable =
    onSend && (item.type === "image" || ((item.type === "highlight" || item.type === "underline") && item.text));
  const [tags, setTags] = useState("");
  const card = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (c.selected === item.id) card.current?.scrollIntoView?.({ block: "nearest" });
  }, [c.selected, item.id]);
  const readOnly = !!item.readOnly || !c.enabled;
  const colored = item.type !== "image";
  const page = c.pdf.pages[item.position.pageIndex];
  const go = () => {
    c.select(item.id);
    if (page) {
      const rect = pdfRectToReader(page, annotationBounds(item.position));
      jump(page.index, rect.origin.x, rect.origin.y);
    }
  };
  return (
    <Card
      ref={card}
      className={cn("gap-2 rounded-md border-l-4 py-2", c.selected === item.id && "ring-primary ring-1")}
      style={colored ? { borderLeftColor: item.color } : undefined}
      data-annotation-card={item.id}
      tabIndex={0}
      aria-label={t("annotation.jump")}
      onClick={(event) => {
        if (!(event.target as Element).closest("button, input, textarea")) go();
      }}
      onKeyDown={(event) => {
        if (event.target === event.currentTarget && ["Enter", " "].includes(event.key)) {
          event.preventDefault();
          go();
        }
      }}
    >
      <CardHeader className="px-3">
        <CardTitle className="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" className="h-auto justify-start px-0" onClick={go}>
            {t("annotation.page", { page: item.pageLabel })}
          </Button>
          <span className="text-muted-foreground text-xs font-normal">{t(`annotation.${item.type}`)}</span>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 px-3">
        {item.readOnly && <Badge variant="secondary">{t("annotation.readOnly")}</Badge>}
        {item.type === "image" && (
          <button type="button" onClick={go} aria-label={t("annotation.jump")}>
            <ImagePreview item={item} c={c} />
          </button>
        )}
        {item.text && (
          <button type="button" className="line-clamp-5 text-left text-xs whitespace-pre-wrap" onClick={go}>
            {item.text}
          </button>
        )}
        <Textarea
          id={`annotation-comment-${c.tab.id}-${item.id}`}
          aria-label={t("annotation.comment")}
          placeholder={t(item.type === "text" ? "annotation.textPlaceholder" : "annotation.commentPlaceholder")}
          className="min-h-14 resize-y text-sm"
          value={item.comment}
          readOnly={readOnly}
          onChange={(event) => c.edit(item.id, { comment: event.target.value })}
        />
        <div className="flex flex-wrap gap-1">
          {item.tags.map((tag, index) => (
            <Badge key={index} variant="secondary" style={tag.color ? { borderColor: tag.color } : undefined}>
              {tag.name}
              {!readOnly && (
                <button
                  type="button"
                  aria-label={t("annotation.removeTag", { tag: tag.name })}
                  onClick={() => c.edit(item.id, { tags: item.tags.filter((_, i) => i !== index) })}
                >
                  ×
                </button>
              )}
            </Badge>
          ))}
        </div>
        {!readOnly && (
          <Input
            aria-label={t("annotation.tags")}
            placeholder={t("annotation.tagPlaceholder")}
            value={tags}
            className="h-7 text-xs"
            onChange={(event) => setTags(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              const name = tags.trim();
              if (name && !item.tags.some((tag) => tag.name === name))
                c.edit(item.id, { tags: [...item.tags, { name }] });
              setTags("");
            }}
          />
        )}
      </CardContent>
      {(!readOnly || sendable) && (
        <CardFooter className="justify-between gap-1 px-3">
          {readOnly || !colored ? (
            <span />
          ) : (
            <Colors fit value={item.color} onChange={(color) => c.edit(item.id, { color })} />
          )}
          <div className="flex gap-1 transition-opacity duration-150 peer-data-[covers=true]:pointer-events-none peer-data-[covers=true]:opacity-0">
            {sendable && (
              <BoardMenu onPick={(board) => onSend(item, board)}>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7"
                  aria-label={t("toBoard.action")}
                  title={t("toBoard.action")}
                >
                  <Send />
                </Button>
              </BoardMenu>
            )}
            {!readOnly && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7"
                aria-label={t("annotation.delete")}
                onClick={() => c.commit(c.items.filter((annotation) => annotation.id !== item.id))}
              >
                <Trash2 />
              </Button>
            )}
          </div>
        </CardFooter>
      )}
    </Card>
  );
}

export function PdfAnnotationSidebar({
  controller: c,
  jump,
  onSend,
}: {
  controller: AnnotationController;
  jump: (page: number, x: number, y: number) => void;
  onSend?: (annotation: PdfAnnotation, board: BoardChoice) => void;
}) {
  const { filterText: query, setFilterText: setQuery, filterColor: color, setFilterColor: setColor } = c;
  const [paletteOpen, setPaletteOpen] = useState(false);
  const scan = c.scanExternal;
  useEffect(() => {
    void scan();
  }, [scan]);
  const filtered = filterAnnotations(c.items, query, color);
  const needle = query.trim().toLocaleLowerCase();
  const external = c.external.filter(
    ({ source }) =>
      (!color ||
        ("color" in source && source.color === color) ||
        ("strokeColor" in source && source.strokeColor === color)) &&
      (!needle || source.contents?.toLocaleLowerCase().includes(needle)),
  );
  const filtering = !!(query || color);
  const showFilters = filtering || c.items.length + c.external.length > 0;
  const empty =
    !filtered.length && !external.length && !c.scanning && !c.scanError && !c.tab.loadingAnnotations && !c.tab.error;
  return (
    <div className="flex h-full min-h-0 flex-col">
      {showFilters && (
        <div className="bg-foreground/[0.045] text-muted-foreground focus-within:ring-ring/40 mx-3 mt-2 flex h-8 shrink-0 items-center gap-1.5 rounded-lg pr-1 pl-2.5 focus-within:ring-1">
          <Search className="size-3.5 shrink-0" aria-hidden />
          <Input
            className="text-foreground h-7 flex-1 rounded-none border-0 bg-transparent px-0 text-xs shadow-none focus-visible:ring-0 md:text-xs dark:bg-transparent"
            aria-label={t("annotation.filter")}
            placeholder={t("annotation.search")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          {query && (
            <Button
              variant="ghost"
              size="icon"
              className="size-6"
              aria-label={t("annotation.clearSearch")}
              onClick={() => setQuery("")}
            >
              <X className="size-3.5" />
            </Button>
          )}
          <Popover open={paletteOpen} onOpenChange={setPaletteOpen}>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="hover:text-foreground relative size-6"
                aria-label={t("annotation.filterColor")}
                title={t("annotation.filterColor")}
              >
                <SlidersHorizontal className="size-3.5" />
                {color && (
                  <span
                    className="ring-background absolute top-0 right-0 size-2 rounded-full ring-1"
                    style={{ background: color }}
                  />
                )}
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-auto rounded-xl p-2">
              <div className="text-muted-foreground mb-1 flex items-center justify-between gap-3 px-1.5 text-xs">
                {t("annotation.filterColor")}
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-6 px-1.5 text-xs"
                  onClick={() => {
                    setColor("");
                    setPaletteOpen(false);
                  }}
                >
                  {t("annotation.allColors")}
                </Button>
              </div>
              <Colors
                value={color}
                onChange={(next) => {
                  setColor(next === color ? "" : next);
                  setPaletteOpen(false);
                }}
              />
            </PopoverContent>
          </Popover>
        </div>
      )}
      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-auto overscroll-contain p-3">
        {empty && (
          <div
            role="status"
            className="text-muted-foreground mt-10 flex flex-col items-center gap-1.5 px-2 text-center text-xs leading-5"
          >
            {filtering ? (
              <>
                <p>{t("annotation.noMatches")}</p>
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-foreground h-7 text-xs"
                  onClick={() => {
                    setColor("");
                    setQuery("");
                  }}
                >
                  {t("annotation.clearFilters")}
                </Button>
              </>
            ) : (
              <>
                <StickyNote className="mb-1 size-6 opacity-60" strokeWidth={1.5} aria-hidden />
                <p className="text-foreground text-[13px] font-medium">{t("annotation.empty")}</p>
                <p>{t("annotation.emptyHint")}</p>
              </>
            )}
          </div>
        )}
        {filtered.map((item) => (
          <AnnotationCard key={item.id} item={item} c={c} jump={jump} onSend={onSend} />
        ))}
        {c.scanning && (
          <p role="status" className="text-muted-foreground text-xs">
            {t("annotation.scanning")}
          </p>
        )}
        {c.scanError && (
          <Alert variant="destructive">
            <AlertDescription>
              {c.scanError}
              <Button variant="outline" size="sm" onClick={() => void c.scanExternal()}>
                {t("retry")}
              </Button>
            </AlertDescription>
          </Alert>
        )}
        {external.map((item) => (
          <Card key={item.id} className="gap-2 rounded-md py-2">
            <CardHeader className="px-3">
              <CardTitle>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => jump(item.pageIndex, item.source.rect.origin.x, item.source.rect.origin.y)}
                >
                  {t("annotation.page", { page: item.pageIndex + 1 })}
                </Button>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-2 px-3">
              <Badge variant="secondary">{t("annotation.external")}</Badge>
              <p className="text-xs whitespace-pre-wrap">{item.source.contents || t("annotation.noComment")}</p>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function AnnotationShape({
  item,
  page,
  scale,
  selected,
  onSelect,
}: {
  item: PdfAnnotation;
  page: PdfPageObject;
  scale: number;
  selected: boolean;
  onSelect: () => void;
}) {
  const position = item.position;
  const rects = position.pageIndex === page.index ? position.rects : position.nextPageRects;
  if (item.type === "image" && rects?.length) {
    // 照 Agentero：平时不画框，免得挡着看图；鼠标移上去或选中时才淡入一个中性的细框。
    // 左上角留一个小点，知道这里框过。框下来的图不分颜色，小点和框一样是中性的。页面总是白底，颜色写死，不跟主题走。
    return (
      <g
        data-annotation-id={item.id}
        onClick={onSelect}
        className="group"
        style={{ cursor: "pointer", pointerEvents: "all" }}
      >
        {rects.map((rect, i) => {
          const { origin, size } = pdfRectToReader(page, rect);
          const box = { x: origin.x, y: origin.y, width: size.width, height: size.height };
          const shown = selected ? "opacity-100" : "opacity-0 group-hover:opacity-100";
          return (
            <g key={i}>
              <rect {...box} fill="transparent" />
              <circle
                cx={origin.x}
                cy={origin.y}
                r={3 / scale}
                fill="rgba(30, 34, 45, 0.5)"
                stroke="rgba(255, 255, 255, 0.8)"
                strokeWidth={1}
                vectorEffect="non-scaling-stroke"
                className={cn("transition-opacity duration-150", selected ? "opacity-0" : "group-hover:opacity-0")}
              />
              <g data-region-frame className={cn("transition-opacity duration-150", shown)}>
                <rect
                  {...box}
                  fill="rgba(30, 34, 45, 0.07)"
                  stroke="rgba(255, 255, 255, 0.8)"
                  strokeWidth={4}
                  vectorEffect="non-scaling-stroke"
                />
                <rect
                  {...box}
                  fill="none"
                  stroke="rgba(30, 34, 45, 0.92)"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                />
              </g>
            </g>
          );
        })}
      </g>
    );
  }
  if (item.type === "highlight" && rects?.length) {
    // 照 Zotero：整条高亮作为一层统一上色，透明度加在这一层上，行与行重叠的地方不会叠深；
    // 每行上下各放宽一点，相邻两行连成一片；不描边，选中时只是颜色稍深一点（侧栏卡片同时标出）。
    const boxes = rects.map((rect) => {
      const { origin, size } = pdfRectToReader(page, rect);
      const pad = size.height * 0.12;
      return { x: origin.x, y: origin.y - pad, width: size.width, height: size.height + pad * 2 };
    });
    return (
      <g data-annotation-id={item.id} onClick={onSelect} style={{ cursor: "pointer", pointerEvents: "visiblePainted" }}>
        <g
          className={selected ? "opacity-55" : "opacity-40 hover:opacity-50"}
          style={{ mixBlendMode: "multiply" }}
          fill={item.color}
        >
          {boxes.map((box, i) => (
            <rect key={i} {...box} />
          ))}
        </g>
      </g>
    );
  }
  return (
    <g data-annotation-id={item.id} onClick={onSelect} style={{ cursor: "pointer", pointerEvents: "visiblePainted" }}>
      {rects?.map((rect, i) => {
        const { origin, size } = pdfRectToReader(page, rect);
        if (item.type === "text")
          return (
            <foreignObject
              key={i}
              x={origin.x}
              y={origin.y}
              width={size.width}
              height={size.height}
              transform={
                position.rotation
                  ? `rotate(${-position.rotation} ${origin.x + size.width / 2} ${origin.y + size.height / 2})`
                  : undefined
              }
            >
              <div
                style={{
                  color: item.color,
                  fontSize: (position.fontSize ?? 14) * (pdfToReader(page, [1, 0])[0] - pdfToReader(page, [0, 0])[0]),
                  lineHeight: 1.2,
                  whiteSpace: "pre-wrap",
                  overflowWrap: "anywhere",
                  width: "100%",
                  height: "100%",
                  border: selected ? `1px dashed ${item.color}` : undefined,
                }}
              >
                {item.comment || "…"}
              </div>
            </foreignObject>
          );
        if (item.type === "note")
          return (
            <g key={i}>
              <rect
                x={origin.x}
                y={origin.y}
                width={size.width}
                height={size.height}
                rx={2}
                fill={item.color}
                stroke={selected ? "#222" : item.color}
              />
              <path
                d={`M${origin.x + 5} ${origin.y + 7}h${size.width - 10}m-${size.width - 10} 4h${size.width - 10}`}
                stroke="#333"
                strokeWidth={1}
              />
            </g>
          );
        return (
          <rect
            key={i}
            x={origin.x}
            y={item.type === "underline" ? origin.y + size.height - 1 : origin.y}
            width={size.width}
            height={item.type === "underline" ? 1.5 : size.height}
            fill={item.color}
            stroke={selected ? item.color : "none"}
            strokeWidth={1.5}
          />
        );
      })}
      {position.pageIndex === page.index &&
        position.paths?.map((path, i) => {
          const points: string[] = [];
          for (let j = 0; j < path.length; j += 2) points.push(pdfToReader(page, [path[j], path[j + 1]]).join(","));
          if (points.length === 1) points.push(points[0]);
          return (
            <polyline
              key={i}
              points={points.join(" ")}
              fill="none"
              stroke={item.color}
              strokeWidth={position.width! * (pdfToReader(page, [1, 0])[0] - pdfToReader(page, [0, 0])[0])}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          );
        })}
    </g>
  );
}

/** 截下来还没记完的那一块：留一个虚线框，知道下面的小卡片记的是哪张图。页面总是白底，颜色写死 */
function SnipFrame({ page, box, scale }: { page: PdfPageObject; box: PdfSnip["box"]; scale: number }) {
  const { origin, size } = pdfRectToReader(page, box);
  return (
    <rect
      data-pdf-snip
      x={origin.x}
      y={origin.y}
      width={size.width}
      height={size.height}
      fill="rgb(35 131 226 / 0.08)"
      stroke="#2383e2"
      strokeWidth={1.5 / scale}
      strokeDasharray={`${5 / scale} ${3 / scale}`}
      pointerEvents="none"
    />
  );
}

export function PdfAnnotationLayer({
  controller: c,
  page,
  scale,
}: {
  controller: AnnotationController;
  page: PdfPageObject;
  scale: number;
}) {
  const [preview, setPreview] = useState<PdfAnnotation>();
  const [erased, setErased] = useState<PdfAnnotation[]>();
  const stroke = useRef<
    | {
        id: number;
        start: PdfPoint;
        last: PdfPoint;
        points: number[];
        before: PdfAnnotation[];
        after: PdfAnnotation[];
        /** 按下时鼠标在屏幕上的位置，截图用它算框在屏幕上的位置 */
        client: [number, number];
      }
    | undefined
  >(undefined);
  // 截图不动批注，批注还没读好、读不了时也能截
  const painting = c.tool === "snip" || (c.enabled && ["note", "text", "image", "ink", "eraser"].includes(c.tool));
  const point = (event: PointerEvent<SVGSVGElement>) =>
    readerToPdf(page, clientToReader(page, event.currentTarget.getBoundingClientRect(), event.clientX, event.clientY));
  const erase = (from: PdfPoint, to: PdfPoint) => {
    const gesture = stroke.current!;
    gesture.after = gesture.after.flatMap((item) => {
      if (item.type !== "ink" || item.readOnly || item.position.pageIndex !== page.index) return [item];
      const radius = readerToPdf(page, [6 / scale, 0])[0] - readerToPdf(page, [0, 0])[0];
      const paths = eraseInkPaths(item.position.paths!, from, to, radius + item.position.width! / 2);
      if (JSON.stringify(paths) === JSON.stringify(item.position.paths)) return [item];
      return paths.length
        ? [{ ...item, dateModified: new Date().toISOString(), position: { ...item.position, paths } }]
        : [];
    });
    setErased(gesture.after);
  };
  const shape = (gesture: NonNullable<typeof stroke.current>): AnnotationPosition => {
    if (c.tool === "ink") return { pageIndex: page.index, paths: [gesture.points], width: 2 };
    const [x, y] = gesture.start,
      [endX, endY] = gesture.last;
    const box: [number, number, number, number] = [
      Math.min(x, endX),
      Math.min(y, endY),
      Math.max(x, endX),
      Math.max(y, endY),
    ];
    if (c.tool === "text" && box[2] - box[0] < 10) {
      box[2] = box[0] + 160;
      box[1] = box[3] - 44;
    }
    return { pageIndex: page.index, rects: [box], ...(c.tool === "text" ? { fontSize: 14, rotation: 0 } : {}) };
  };
  const clear = () => {
    stroke.current = undefined;
    setPreview(undefined);
    setErased(undefined);
    c.drawing.current = false;
  };
  useEffect(() => clear, [c.tool]);
  return (
    <svg
      data-pdf-annotations={page.index}
      className="absolute inset-0"
      width={page.size.width * scale}
      height={page.size.height * scale}
      viewBox={`0 0 ${page.size.width} ${page.size.height}`}
      style={{
        pointerEvents: painting ? "auto" : "none",
        touchAction: painting ? "none" : undefined,
        cursor: painting ? "crosshair" : undefined,
      }}
      // 用「捕获」阶段接：这样拦得住 EmbedPDF 自己的选字，框选时不会同时选中文字
      onPointerDownCapture={(event) => {
        if (!painting || event.button !== 0 || stroke.current) return;
        if (event.currentTarget.closest(".pg-document-pdf[data-pan]")) return;
        event.preventDefault();
        event.stopPropagation();
        c.selection?.clear();
        const p = point(event);
        event.currentTarget.setPointerCapture(event.pointerId);
        stroke.current = {
          id: event.pointerId,
          start: p,
          last: p,
          points: [...p],
          before: c.items,
          after: c.items,
          client: [event.clientX, event.clientY],
        };
        c.drawing.current = true;
        if (c.tool === "eraser") erase(p, p);
      }}
      onPointerMoveCapture={(event) => {
        const gesture = stroke.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        const p = point(event);
        if (c.tool === "eraser") erase(gesture.last, p);
        gesture.last = p;
        gesture.points.push(...p);
        if (c.tool !== "eraser" && c.tool !== "note")
          setPreview(
            newAnnotation(c.tool === "snip" ? "image" : (c.tool as AnnotationType), c.color, shape(gesture), page, {
              runs: [],
            }),
          );
      }}
      onPointerUpCapture={(event) => {
        const gesture = stroke.current;
        if (!gesture || gesture.id !== event.pointerId) return;
        event.preventDefault();
        event.stopPropagation();
        const end = point(event);
        if (c.tool === "eraser") erase(gesture.last, end);
        gesture.last = end;
        gesture.points.push(...gesture.last);
        if (c.tool === "eraser") {
          void c.finishErase(gesture.before, gesture.after, page).catch(report);
        } else if (c.tool === "note") {
          const [x, y] = gesture.last;
          void c
            .add("note", { pageIndex: page.index, rects: [[x - 11, y - 11, x + 11, y + 11]] }, "", true)
            .catch(report);
        } else if (c.tool === "snip") {
          const box = shape(gesture).rects![0] as PdfSnip["box"];
          // 太小的当成误点，留在截图状态让用户重新框
          if (box[2] - box[0] >= 10 && box[3] - box[1] >= 10) {
            const [startX, startY] = gesture.client;
            c.setSnip({
              pageIndex: page.index,
              box,
              client: {
                left: Math.min(startX, event.clientX),
                top: Math.min(startY, event.clientY),
                right: Math.max(startX, event.clientX),
                bottom: Math.max(startY, event.clientY),
              },
            });
            c.setTool("select");
          }
        } else {
          const position = shape(gesture);
          const box = position.rects?.[0];
          if (!box || c.tool !== "image" || (box[2] - box[0] >= 10 && box[3] - box[1] >= 10))
            void c.add(c.tool as AnnotationType, position, "", c.tool === "text").catch(report);
        }
        clear();
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={clear}
      onLostPointerCapture={() => {
        if (stroke.current) clear();
      }}
    >
      {(erased ?? c.items)
        .filter(
          (item) =>
            item.position.pageIndex === page.index ||
            (item.position.pageIndex + 1 === page.index && item.position.nextPageRects),
        )
        .map((item) => (
          <AnnotationShape
            key={item.id}
            item={item}
            page={page}
            scale={scale}
            selected={c.selected === item.id}
            onSelect={() => {
              if (!painting && !c.selection?.getState().selection) c.select(item.id);
            }}
          />
        ))}
      {preview && (
        <g pointerEvents="none">
          <AnnotationShape
            item={preview}
            page={page}
            scale={scale}
            selected={preview.type === "image"}
            onSelect={() => {}}
          />
        </g>
      )}
      {c.snip?.pageIndex === page.index && <SnipFrame page={page} box={c.snip.box} scale={scale} />}
    </svg>
  );
}
