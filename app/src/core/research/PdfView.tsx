import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { activeResourceTabAtom, activeTabAtom, store } from "@/state";
import { cn } from "@/utils/cn";
import { createPluginRegistration } from "@embedpdf/core";
import { EmbedPDF, useDocumentPermissions } from "@embedpdf/core/react";
import {
  PdfAnnotationSubtype,
  PdfErrorCode,
  PdfZoomMode,
  type PdfBookmarkObject,
  type PdfDocumentObject,
  type PdfLinkAnnoObject,
  type PdfLinkTarget,
  type Rect,
} from "@embedpdf/models";
import { BookmarkPluginPackage, useBookmarkCapability } from "@embedpdf/plugin-bookmark/react";
import { DocumentManagerPluginPackage } from "@embedpdf/plugin-document-manager/react";
import {
  GlobalPointerProvider,
  InteractionManagerPluginPackage,
  PagePointerProvider,
} from "@embedpdf/plugin-interaction-manager/react";
import { RenderLayer, RenderPluginPackage } from "@embedpdf/plugin-render/react";
import { Scroller, ScrollPluginPackage, useScroll, useScrollCapability } from "@embedpdf/plugin-scroll/react";
import { SearchLayer, SearchPluginPackage, useSearch, useSearchCapability } from "@embedpdf/plugin-search/react";
import { SelectionLayer, SelectionPluginPackage, useSelectionCapability } from "@embedpdf/plugin-selection/react";
import { ThumbImg, ThumbnailPluginPackage, ThumbnailsPane, type ThumbMeta } from "@embedpdf/plugin-thumbnail/react";
import { TilingLayer, TilingPluginPackage } from "@embedpdf/plugin-tiling/react";
import {
  Viewport,
  ViewportPluginPackage,
  useViewportElement,
  useViewportCapability,
} from "@embedpdf/plugin-viewport/react";
import { useZoom, useZoomCapability, ZoomMode, ZoomPluginPackage } from "@embedpdf/plugin-zoom/react";
import { writeText } from "@tauri-apps/plugin-clipboard-manager";
import { open } from "@tauri-apps/plugin-shell";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  MessageSquareText,
  Minus,
  MoreHorizontal,
  MoveHorizontal,
  PanelLeft,
  Plus,
  Search,
  X,
} from "lucide-react";
import i18next from "i18next";
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { toast } from "sonner";
import { DocumentTab, documentError, documentText as t, type PdfTarget } from "./DocumentTab";
import {
  pdfDestination,
  PDF_READER_TIMEOUT,
  PdfReaderEngine,
  pdfExternalUrl,
  pdfPageNumber,
  pdfPageTransform,
  pdfReaderError,
  readPdfBuffer,
} from "./PdfReader";
import { screenshotPage } from "./PdfScreenshot";
import { bindPdfZoom, pdfPanelMotion, zoomPdf } from "./PdfZoom";
import { updateReadingContext } from "./ReadingContext";
import {
  PdfAnnotationLayer,
  PdfAnnotationSidebar,
  PdfAnnotationToolbar,
  PdfSelectionMenu,
  usePdfAnnotations,
  type AnnotationController,
  type SelectionAnchor,
} from "./PdfAnnotationUI";
import { annotationBounds, pdfRectToReader, type PdfAnnotation } from "./PdfAnnotations";
import type { BoardChoice } from "./BoardPicker";
import type { PdfExcerpt } from "./PdfExcerpt";
import { pageSelectionRects } from "./PdfSelectionRects";
import { askAiAboutSelection } from "./ReadingContext";
import { ResearchFolder } from "./ResearchFolder";
import { onResearchEvent } from "./ResearchShell";
import { selectionForTranslation, TranslateCard } from "./TranslateCard";

/** 框下来的图按长边约 1600 像素存：放大看图里的小字也清楚，又不至于把白板文件撑太大 */
const EXCERPT_IMAGE_SIDE = 1600;
const sidebarPages = ["thumbnails", "outline", "annotations"] as const;
// 白板那一套（工程、标签页、渲染）用到才加载，阅读器本身保持轻
const sendPdfExcerpt = (excerpt: PdfExcerpt, board: BoardChoice) =>
  import("./PdfExcerpt").then((module) => module.sendPdfExcerpt(excerpt, board));

// 灵感库那一套也是用到才加载
const SnipCaptureCard = lazy(() =>
  import("./InspirationCapture").then((module) => ({ default: module.SnipCaptureCard })),
);

const reportToast = (error: unknown) => toast.error(documentError(pdfReaderError(error)));

function IconButton({
  label,
  children,
  ...props
}: { label: string; children: ReactNode } & Omit<React.ComponentProps<typeof Button>, "children">) {
  return (
    <Button variant="ghost" size="icon" data-pdf-icon="" aria-label={label} title={label} {...props}>
      {children}
    </Button>
  );
}

/**
 * 选中文字的蓝块，自己画。选区插件按引擎给的松框画，有的 PDF 上比字高出三四倍（见 PdfSelectionRects）。
 * 颜色照 macOS 原生选区的浅蓝，这一层是「正片叠底」压在页面上的，字照样清楚；
 * 颜色不透明，公式里上下挨着的两块叠在一起也不会一条深一条浅。
 */
function SelectionBlocks({ documentId, pageIndex, scale }: { documentId: string; pageIndex: number; scale: number }) {
  const { provides } = useSelectionCapability();
  const selection = useMemo(() => provides?.forDocument(documentId), [provides, documentId]);
  const [rects, setRects] = useState<Rect[]>([]);
  useEffect(() => {
    if (!selection) return;
    const read = () => setRects(pageSelectionRects(selection.getState(), pageIndex));
    read();
    // 点空白处清掉选区、拖动改变选区时插件发「选区变了」；按下鼠标开始新选区时只发「开始选」
    const offChange = selection.onSelectionChange(read);
    const offBegin = selection.onBeginSelection(read);
    return () => {
      offChange();
      offBegin();
    };
  }, [selection, pageIndex]);
  if (!rects.length) return null;
  return (
    <div
      data-pdf-selection={pageIndex}
      className="pointer-events-none absolute inset-0"
      style={{ mixBlendMode: "multiply", isolation: "isolate" }}
    >
      {rects.map((rect, index) => (
        <div
          key={index}
          className="absolute"
          style={{
            left: rect.origin.x * scale,
            top: rect.origin.y * scale,
            width: rect.size.width * scale,
            height: rect.size.height * scale,
            background: "rgb(204, 228, 255)",
          }}
        />
      ))}
    </div>
  );
}

function PdfPage({
  document: pdf,
  engine,
  page,
  scale,
  pinching,
  onPaint,
  onError,
  onNavigate,
  annotations,
  spotlight,
}: {
  document: PdfDocumentObject;
  engine: PdfReaderEngine;
  page: PdfDocumentObject["pages"][number];
  scale: number;
  pinching: boolean;
  onPaint: () => void;
  onError: (error: unknown) => void;
  onNavigate: (target: PdfLinkTarget | undefined) => void;
  annotations: AnnotationController;
  spotlight?: Rect;
}) {
  const documentId = pdf.id;
  const [painted, setPainted] = useState(false);
  const [links, setLinks] = useState<PdfLinkAnnoObject[]>([]);
  const receiveExternal = annotations.receiveExternal;
  useEffect(() => {
    const task = engine.getPageAnnotations(pdf, page);
    task.wait(
      (annotations) => {
        setLinks(annotations.filter((annotation) => annotation.type === PdfAnnotationSubtype.LINK));
        receiveExternal(page, annotations);
      },
      (error) => {
        if (error.type !== "abort") onError(pdfReaderError(error));
      },
    );
    return () => task.abort({ code: PdfErrorCode.Cancelled, message: "fileClosed" });
  }, [engine, pdf, page, onError, receiveExternal]);
  useEffect(() => {
    if (painted) return;
    const timer = setTimeout(() => onError(new Error("pdfTimeout")), PDF_READER_TIMEOUT);
    return () => clearTimeout(timer);
  }, [painted, onError]);
  return (
    <div
      className="absolute origin-top-left"
      style={{ transform: pdfPageTransform(page.rotation, page.size.width * scale, page.size.height * scale) }}
      onLoadCapture={() => {
        setPainted(true);
        onPaint();
      }}
      onErrorCapture={() => onError(new Error("pdfRenderFailed"))}
    >
      <PagePointerProvider
        documentId={documentId}
        pageIndex={page.index}
        className="bg-white shadow-sm"
        data-pdf-page={page.index}
      >
        <RenderLayer
          documentId={documentId}
          pageIndex={page.index}
          scale={Math.min(1, 1600 / Math.max(page.size.width, page.size.height))}
          dpr={1}
          className="pointer-events-none absolute inset-0"
        />
        {/* 捏合时沿用整页底图，避免每个中间倍率都请求一批高清图块。 */}
        {!pinching && (
          <TilingLayer
            documentId={documentId}
            pageIndex={page.index}
            className="pointer-events-none absolute inset-0"
          />
        )}
        <SearchLayer documentId={documentId} pageIndex={page.index} className="absolute inset-0" />
        {/* 选区插件这一层只留着接鼠标（按下、拖动选字），它自己画的框设成透明，蓝块由 SelectionBlocks 画 */}
        <SelectionLayer documentId={documentId} pageIndex={page.index} textStyle={{ background: "transparent" }} />
        <SelectionBlocks documentId={documentId} pageIndex={page.index} scale={scale} />
        {links.map((link) => {
          const destination = pdfDestination(link.target);
          const url = pdfExternalUrl(link.target);
          if (!url && (!destination || !pdfPageNumber(destination.pageIndex + 1, pdf.pages.length))) return null;
          const label = url ? t("pdf.openLink", { url }) : t("pdf.thumbnailPage", { page: destination!.pageIndex + 1 });
          return (
            <button
              key={link.id}
              type="button"
              aria-label={label}
              title={label}
              className="focus-visible:ring-ring absolute cursor-pointer bg-transparent focus-visible:ring-2"
              style={{
                left: link.rect.origin.x * scale,
                top: link.rect.origin.y * scale,
                width: link.rect.size.width * scale,
                height: link.rect.size.height * scale,
              }}
              onPointerDownCapture={(event) => event.stopPropagation()}
              onClick={() => onNavigate(link.target)}
            />
          );
        })}
        <PdfAnnotationLayer controller={annotations} page={page} scale={scale} />
        {spotlight && (
          <div
            data-pdf-inspiration-region=""
            aria-hidden
            className="pointer-events-none absolute z-10 rounded-sm bg-amber-300/15 ring-2 ring-amber-500"
            style={{
              left: spotlight.origin.x * scale,
              top: spotlight.origin.y * scale,
              width: spotlight.size.width * scale,
              height: spotlight.size.height * scale,
            }}
          />
        )}
      </PagePointerProvider>
    </div>
  );
}

function PdfGestures({
  tab,
  onManipulate,
  onPinchingChange,
}: {
  tab: DocumentTab;
  onManipulate: () => void;
  onPinchingChange: (active: boolean) => void;
}) {
  const viewport = useViewportElement();
  const { provides } = useZoomCapability();
  useEffect(() => {
    const container = viewport?.current;
    if (!container || !provides) return;
    const zoom = provides.forDocument(tab.id);
    const controller = new AbortController();
    bindPdfZoom(
      container,
      () => ({
        container,
        get currentScale() {
          return zoom.getState().currentZoomLevel;
        },
        requestZoom: (scale, point) => zoom.requestZoom(scale, point),
      }),
      () => store.get(activeTabAtom) === tab,
      controller.signal,
      onManipulate,
      onPinchingChange,
    );
    return () => controller.abort();
  }, [viewport, provides, tab, onManipulate, onPinchingChange]);
  return null;
}

function OutlineItem({ item, go }: { item: PdfBookmarkObject; go: (item: PdfBookmarkObject) => void }) {
  const destination = pdfDestination(item.target);
  const url = pdfExternalUrl(item.target);
  const children = item.children ?? [];
  return (
    <li>
      <Collapsible defaultOpen>
        <div className="flex min-w-0 items-center">
          {children.length > 0 && (
            <CollapsibleTrigger asChild>
              <IconButton label={t("pdf.toggleOutlineItem")}>
                <ChevronDown />
              </IconButton>
            </CollapsibleTrigger>
          )}
          <Button
            variant="ghost"
            className="h-auto min-w-0 flex-1 justify-start py-2 text-left whitespace-normal"
            disabled={!destination && !url}
            onClick={() => go(item)}
          >
            <span className="min-w-0 flex-1 break-words">{item.title || t("pdf.untitledBookmark")}</span>
            {destination && (
              <span className="text-muted-foreground text-xs tabular-nums">{destination.pageIndex + 1}</span>
            )}
          </Button>
        </div>
        {children.length > 0 && (
          <CollapsibleContent>
            <ul className="ml-3 border-l pl-2">
              {children.map((child, index) => (
                <OutlineItem key={index} item={child} go={go} />
              ))}
            </ul>
          </CollapsibleContent>
        )}
      </Collapsible>
    </li>
  );
}

export function PdfReaderContent({
  tab,
  document: pdf,
  engine,
  onPaint,
  onError,
}: {
  tab: DocumentTab;
  document: PdfDocumentObject;
  engine: PdfReaderEngine;
  onPaint: () => void;
  onError: (error: unknown) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const readingArea = useRef<HTMLDivElement>(null);
  const motion = useRef<ReturnType<typeof pdfPanelMotion> | undefined>(undefined);
  const searchInput = useRef<HTMLInputElement>(null);
  const [initialLocation] = useState(() => ({ ...tab.pdfLocation }));
  // 重新打开时回到上次读到的那一页：缩放按阅读区宽度算好之前滚过去会落到别的页，
  // 所以和卡片跳转一样，等版面排好再滚一次。用户先动了就不再代他滚
  const resume = useRef<PdfTarget | undefined>(
    !tab.pdfTarget && initialLocation.page > 1 ? { page: initialLocation.page } : undefined,
  );
  // 滚到了的那一处，保留到用户动手或自己翻走为止。阅读区有了尺寸以后，阅读器过约 150 毫秒还会按宽度
  // 再算一次缩放，并按它记着的滚动位置摆放页面；排版慢时浏览器还没报上刚才那次滚动，页面就被拉回开头。
  // 这期间缩放一重算把页面拉走了，就再滚回来，被拉到的那页也不记
  const landed = useRef<{ target: PdfTarget; page: number } | undefined>(undefined);
  const [spotlight, setSpotlight] = useState<{ pageIndex: number; rect: Rect }>();
  useEffect(() => {
    if (!spotlight) return;
    const timer = setTimeout(() => setSpotlight(undefined), 3200);
    return () => clearTimeout(timer);
  }, [spotlight]);
  const [, landAgain] = useReducer((count: number) => count + 1, 0);
  const { provides: scrollApi } = useScrollCapability();
  const { provides: viewportApi } = useViewportCapability();
  const { provides: zoomApi } = useZoomCapability();
  const { provides: searchApi } = useSearchCapability();
  const { provides: selectionApi } = useSelectionCapability();
  const { provides: bookmarksApi } = useBookmarkCapability();
  const scroll = useMemo(() => scrollApi?.forDocument(tab.id), [scrollApi, tab.id]);
  const zoom = useMemo(() => zoomApi?.forDocument(tab.id), [zoomApi, tab.id]);
  const search = useMemo(() => searchApi?.forDocument(tab.id), [searchApi, tab.id]);
  const selection = useMemo(() => selectionApi?.forDocument(tab.id), [selectionApi, tab.id]);
  const { state: scrollState } = useScroll(tab.id);
  const { state: zoomState } = useZoom(tab.id);
  const [pinching, setPinching] = useState(false);
  const pinch = useRef<{ scale?: number } | null>(null);
  const pinchScroll = useRef<{ left: number; top: number } | null>(null);
  const onPinchingChange = useCallback(
    (active: boolean) => {
      // 只在松手或短暂停顿时保存进度，避免每帧都读写最近阅读列表。
      if (!active && pinch.current?.scale !== undefined) tab.setPdfLocation({ scale: pinch.current.scale });
      pinch.current = active ? {} : null;
      setPinching(active);
    },
    [tab],
  );
  useLayoutEffect(() => {
    // 阅读器会在下一帧滚动。先在页面尺寸更新的同一帧对齐锚点，避免正文跟着手指抖动。
    const offset = pinchScroll.current;
    if (!offset) return;
    pinchScroll.current = null;
    readingArea.current?.querySelector<HTMLElement>(".pg-document-pdf")?.scrollTo({ ...offset, behavior: "instant" });
  }, [zoomState.currentZoomLevel]);
  const { state: searchState } = useSearch(tab.id);
  const { canCopyContents } = useDocumentPermissions(tab.id);
  const [sidebarPage, setSidebarPage] = useState<string>();
  const sidebarButton = useRef<HTMLButtonElement>(null);
  const lastSidebarPage = useRef("thumbnails");
  const [bookmarks, setBookmarks] = useState<PdfBookmarkObject[] | null>(null);
  const [annotationTools, setAnnotationTools] = useState(true);
  const [readerWidth, setReaderWidth] = useState(0);
  const [preferredSidebarWidth, setPreferredSidebarWidth] = useState<number>();
  const dragOffset = useRef(0);
  useLayoutEffect(() => {
    const reader = host.current!;
    const measure = () => setReaderWidth(reader.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(reader);
    return () => observer.disconnect();
  }, []);
  const [resizingSidebar, setResizingSidebar] = useState(false);
  // 窄于 240 时批注卡片里的颜色圆点会竖着排成一列；宽过一半，论文本身就没法读了
  const minWidth = Math.min(240, Math.floor(readerWidth / 3));
  const maxWidth = Math.max(minWidth, Math.floor(readerWidth / 2));
  const clampWidth = (width: number) => Math.min(maxWidth, Math.max(minWidth, width));
  const defaultWidth = sidebarPage === "annotations" ? 320 : 240;
  const sidebarWidth = clampWidth(preferredSidebarWidth ?? defaultWidth);
  const [jump, setJump] = useState(String(initialLocation.page));
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hasSelection, setHasSelection] = useState(false);
  const revealAnnotations = useCallback(() => {
    setSidebarPage("annotations");
    setAnnotationTools(true);
  }, []);
  const annotations = usePdfAnnotations(tab, pdf, engine, selection, revealAnnotations);
  const page = scrollState.currentPage;
  const pages = pdf.pages.length;

  const [laidOut, setLaidOut] = useState(false);
  const lookup = useRef<AbortController | null>(null);
  const screenshot = tab.pdfScreenshot;
  useEffect(() => {
    if (!screenshot || !laidOut || tab.pdfScreenshot !== screenshot) return;
    if (!canCopyContents || tab.pdfTarget || tab.closing || store.get(activeTabAtom) !== tab) {
      tab.pdfScreenshot = undefined;
      return;
    }
    const controller = new AbortController();
    lookup.current = controller;
    const stop = () => {
      if (tab.pdfScreenshot === screenshot) tab.pdfScreenshot = undefined;
      controller.abort();
    };
    const unsubscribe = store.sub(activeTabAtom, () => {
      if (store.get(activeTabAtom) !== tab) stop();
    });
    const timeout = setTimeout(stop, 5000);
    const release = () => {
      if (lookup.current !== controller) return;
      clearTimeout(timeout);
      unsubscribe();
      lookup.current = null;
    };
    void screenshotPage(screenshot, pdf, engine, controller.signal)
      .then((page) => {
        if (controller.signal.aborted || tab.pdfScreenshot !== screenshot) return;
        tab.pdfScreenshot = undefined;
        if (!page || tab.closing || tab.pdfTarget || store.get(activeTabAtom) !== tab) return;
        // 沿用阅读位置恢复，实际滚动前若用户已开始操作，takeOver 会取消这次定位。
        resume.current = { page };
        tab.changed();
      })
      .catch((error) => {
        if (controller.signal.aborted) return;
        if (tab.pdfScreenshot === screenshot) tab.pdfScreenshot = undefined;
        reportToast(error);
      })
      .finally(release);
    return () => {
      controller.abort();
      release();
    };
  }, [screenshot, laidOut, tab, pdf, engine, canCopyContents]);
  useEffect(() => {
    if (!scroll || !scrollApi || !zoom || !viewportApi) return;
    const movement = (motion.current = pdfPanelMotion(readingArea.current!));
    let restored = false;
    const restore = () => {
      if (restored) return;
      const metrics = viewportApi.forDocument(tab.id).getMetrics();
      if (!metrics.clientWidth || !metrics.clientHeight) return;
      restored = true;
      // 首次定位前先用实际阅读区的尺寸算好比例。
      zoom.requestZoom(zoom.getState().zoomLevel);
      if (!tab.pdfTarget)
        scroll.scrollToPage({ pageNumber: Math.min(initialLocation.page, pages), behavior: "instant" });
      setLaidOut(true);
    };
    const offLayout = scrollApi.onLayoutReady((event) => {
      if (event.documentId === tab.id) restore();
    });
    const offResize = viewportApi.onViewportResize((event) => {
      if (event.documentId !== tab.id) return;
      movement.resize(() => {
        if (!restored) return 1;
        const { zoomLevel, currentZoomLevel } = zoom.getState();
        if (typeof zoomLevel === "number") return 1;
        // 不等插件延迟适宽，也不把适宽/整页变成固定百分比。
        zoom.requestZoom(zoomLevel);
        return currentZoomLevel / zoom.getState().currentZoomLevel;
      });
      restore();
    });
    restore();
    const offPage = scroll.onPageChange((event) => {
      if (!restored || resume.current) return;
      const held = landed.current;
      if (!held) {
        tab.setPdfLocation({ page: event.pageNumber });
        return;
      }
      if (event.pageNumber === held.page) return;
      // 缩放重算带出来的换页，同一轮里紧跟着就有缩放事件，由那边滚回去；没有的话是用户自己翻走了
      queueMicrotask(() => {
        if (landed.current !== held) return;
        landed.current = undefined;
        tab.setPdfLocation({ page: scroll.getCurrentPage() });
      });
    });
    const offZoom = zoom.onZoomChange((event) => {
      if (pinch.current && typeof event.level === "number") {
        pinch.current.scale = event.newZoom;
        pinchScroll.current = { left: event.desiredScrollLeft, top: event.desiredScrollTop };
      } else {
        pinchScroll.current = null;
        tab.setPdfLocation({ scale: event.level });
      }
      const held = landed.current;
      if (!held || tab.pdfTarget || scroll.getCurrentPage() === held.page) return;
      landed.current = undefined;
      resume.current = { ...held.target };
      landAgain();
    });
    return () => {
      offLayout();
      offResize();
      offPage();
      offZoom();
      movement.cancel();
      motion.current = undefined;
    };
  }, [scroll, scrollApi, viewportApi, zoom, tab, initialLocation, pages]);

  const scrollToSpot = useCallback(
    (pageIndex: number, x?: number, y?: number) =>
      scroll?.scrollToPage({
        pageNumber: pageIndex + 1,
        pageCoordinates: x === undefined || y === undefined ? undefined : { x, y },
        alignY: 30,
        behavior: "instant",
      }),
    [scroll],
  );
  // 白板上的摘录卡片双击过来：等版面和批注都好了，选中那条批注并滚过去；批注删了就只翻到那一页
  const target = tab.pdfTarget ?? resume.current;
  const item = target?.annotationId ? annotations.items.find((value) => value.id === target.annotationId) : undefined;
  const revealTarget = !!item && (annotations.selected !== item.id || sidebarPage !== "annotations");
  useEffect(() => {
    if (item && revealTarget && !tab.loadingAnnotations) annotations.select(item.id);
  }, [item, revealTarget, annotations, tab.loadingAnnotations]);
  useEffect(() => {
    if (!target || !laidOut || !scroll || revealTarget || (target.annotationId && tab.loadingAnnotations)) return;
    const viewport = host.current?.querySelector<HTMLElement>(".pg-document-pdf");
    if (!viewport) return;
    const arrived = () => {
      tab.pdfTarget = undefined;
      resume.current = undefined;
    };
    const pageObject = pdf.pages[item ? item.position.pageIndex : Math.min(target.page, pdf.pages.length) - 1];
    if (!pageObject) {
      arrived();
      return;
    }
    const box = target.box;
    let focus: Rect | undefined;
    if (!item && box?.length === 4 && box.every(Number.isFinite) && pageObject.index === target.page - 1) {
      const rect = pdfRectToReader(pageObject, [box[0], box[1], box[2], box[3]]);
      const { origin, size } = rect;
      if (
        size.width > 0 &&
        size.height > 0 &&
        origin.x >= -1 &&
        origin.y >= -1 &&
        origin.x + size.width <= pageObject.size.width + 1 &&
        origin.y + size.height <= pageObject.size.height + 1
      )
        focus = rect;
    }
    const origin = item ? pdfRectToReader(pageObject, annotationBounds(item.position)).origin : focus?.origin;
    // 激活标签、展开批注栏都会改变阅读区大小，等阅读器按新尺寸排好页再滚动。
    let frame = 0;
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      const { clientWidth, clientHeight } = viewport;
      if (!clientWidth || !clientHeight) return;
      frame = requestAnimationFrame(() => {
        if (
          (tab.pdfTarget ?? resume.current) !== target ||
          viewport.clientWidth !== clientWidth ||
          viewport.clientHeight !== clientHeight
        )
          return;
        // 先清掉目标、把这一页记成「现在读到这里」，再滚
        arrived();
        landed.current = { target, page: pageObject.index + 1 };
        setSpotlight(focus ? { pageIndex: pageObject.index, rect: focus } : undefined);
        tab.setPdfLocation({ page: pageObject.index + 1 });
        scrollToSpot(pageObject.index, origin?.x, origin?.y);
        observer.disconnect();
      });
    });
    observer.observe(viewport);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [target, laidOut, scroll, revealTarget, tab, tab.loadingAnnotations, item, pdf, scrollToSpot]);
  useEffect(() => setJump(String(page)), [page]);
  useEffect(() => updateReadingContext(tab, { page, pageCount: pages }), [tab, page, pages]);
  useEffect(() => {
    if (!bookmarksApi) return;
    let live = true;
    const task = bookmarksApi.forDocument(tab.id).getBookmarks();
    task.wait(
      (value) => {
        if (live) setBookmarks(value.bookmarks);
      },
      (error) => {
        if (live && error.type !== "abort") onError(pdfReaderError(error));
      },
    );
    return () => {
      live = false;
      task.abort({ code: PdfErrorCode.Cancelled, message: "fileClosed" });
    };
  }, [bookmarksApi, tab.id, onError]);

  useEffect(() => selection?.onSelectionChange((value) => setHasSelection(!!value)), [selection]);
  useEffect(() => {
    if (!selection) return;
    let revision = 0;
    const offChange = selection.onSelectionChange(() => {
      revision++;
      updateReadingContext(tab, { selection: undefined });
    });
    const offEnd = selection.onEndSelection(() => {
      const current = ++revision;
      const selectedPage = selection.getFormattedSelection()[0]?.pageIndex;
      if (!canCopyContents || selectedPage === undefined) return;
      selection.getSelectedText().wait(
        (parts) => {
          if (current !== revision) return;
          const text = parts.join("\n").trim();
          updateReadingContext(tab, { selection: text ? { text, page: selectedPage + 1 } : undefined });
        },
        (error) => {
          if (current === revision && error.type !== "abort") onError(pdfReaderError(error));
        },
      );
    });
    return () => {
      revision++;
      offChange();
      offEnd();
    };
  }, [selection, tab, canCopyContents, onError]);
  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);
  useEffect(() => {
    if (!search) return;
    if (!searchOpen || !query.trim()) {
      search.stopSearch();
      return;
    }
    const timer = setTimeout(() => {
      search.startSearch();
      search.searchAllPages(query).wait(
        () => {},
        (error) => {
          if (error.type !== "abort" && error.reason.code !== PdfErrorCode.Cancelled) onError(pdfReaderError(error));
        },
      );
    }, 200);
    return () => {
      clearTimeout(timer);
      search.stopSearch();
    };
  }, [query, searchOpen, search, onError]);

  // 从 AI 回答里的引用点过来时带着原句：打开查找把它标出来。每次点都是新的目标，同一句也重新查
  const quotedTarget = tab.pdfTarget?.quote ? tab.pdfTarget : undefined;
  useEffect(() => {
    if (!quotedTarget?.quote) return;
    setQuery(quotedTarget.quote);
    setSearchOpen(true);
  }, [quotedTarget]);

  const activeResult = searchState.results[searchState.activeResultIndex];
  useEffect(() => {
    if (!searchOpen || !activeResult || !scroll) return;
    scroll.scrollToPage({
      pageNumber: activeResult.pageIndex + 1,
      pageCoordinates: activeResult.rects[0]?.origin,
      alignY: 30,
      behavior: "instant",
    });
  }, [activeResult, searchOpen, scroll]);

  const focusPage = () => host.current?.querySelector<HTMLElement>(".pg-document-pdf")?.focus({ preventScroll: true });
  const closeSearch = () => {
    setSearchOpen(false);
    setQuery("");
    search?.stopSearch();
    focusPage();
  };
  const copy = () => {
    if (canCopyContents && selection)
      void selection
        .getSelectedText()
        .toPromise()
        .then((text) => writeText(text.join("\n")))
        .catch(reportToast);
  };
  const [translation, setTranslation] = useState<{ text: string; center: number; bottom: number }>();
  const selectedPassage = async () => {
    if (!selection) return null;
    const first = selection.getFormattedSelection()[0];
    const text = selectionForTranslation((await selection.getSelectedText().toPromise()).join("\n"));
    return text && first ? { text, page: first.pageIndex + 1 } : null;
  };
  const translate = (anchor: SelectionAnchor) =>
    void selectedPassage()
      .then((passage) => {
        if (passage) setTranslation({ text: passage.text, ...anchor });
      })
      .catch(reportToast);
  const askAi = () =>
    void selectedPassage()
      .then((passage) => {
        if (!passage) return;
        askAiAboutSelection({
          text: passage.text,
          path: tab.path,
          title: tab.title.replace(/\.pdf$/i, ""),
          page: passage.page,
        });
        selection?.clear();
      })
      .catch(reportToast);
  const capture = () =>
    void selectedPassage()
      .then(async (passage) => {
        if (!passage) return;
        const { captureSelection } = await import("./InspirationCapture");
        await captureSelection({
          kind: "pdf",
          path: tab.path,
          title: tab.title.replace(/\.pdf$/i, ""),
          text: passage.text,
          page: passage.page,
        });
        selection?.clear();
      })
      .catch(reportToast);
  // 截图记到灵感库：进入框选；框完在框下面弹出记灵感的小卡片（SnipCaptureCard）
  const startSnip = () => {
    if (!canCopyContents) {
      toast.warning(t("pdf.snipRestricted"));
      return;
    }
    if (!ResearchFolder.getRoot()) {
      toast.warning(i18next.t("inspiration.noProject", { ns: "research" }));
      return;
    }
    selection?.clear();
    annotations.setMenu(false);
    annotations.setSnip(undefined);
    annotations.setTool("snip");
    focusPage();
  };
  const startSnipRef = useRef(startSnip);
  startSnipRef.current = startSnip;
  useEffect(
    () =>
      onResearchEvent("snipCapture", () => {
        if (store.get(activeResourceTabAtom) === tab) startSnipRef.current();
      }),
    [tab],
  );
  const snip = annotations.snip;
  const snipPage = snip && pdf.pages[snip.pageIndex];
  /** 把框住的那一块按引擎画出来、压成图片 */
  const snipImage = async (): Promise<Blob> => {
    if (!snip || !snipPage) throw new Error("pdfRenderFailed");
    const rect = pdfRectToReader(snipPage, snip.box);
    const pixels = await engine
      .renderPageRectRaw(pdf, snipPage, rect, {
        scaleFactor: Math.min(4, EXCERPT_IMAGE_SIDE / Math.max(rect.size.width, rect.size.height, 1)),
        dpr: 1,
        withAnnotations: true,
        withForms: true,
      })
      .toPromise();
    const { encodePixels } = await import("./FileCardContent");
    return encodePixels(pixels);
  };
  const sendToBoard = (item: PdfAnnotation, board: BoardChoice) => {
    const page = pdf.pages[item.position.pageIndex];
    if (!page) return;
    const excerpt = {
      path: tab.path,
      title: tab.title.replace(/\.pdf$/i, ""),
      page: page.index + 1,
      pageLabel: item.pageLabel,
      pageCount: pages,
      annotationId: item.id,
      color: item.color,
    };
    if (item.type !== "image") {
      sendPdfExcerpt({ ...excerpt, text: item.text }, board).catch(reportToast);
      return;
    }
    const rect = pdfRectToReader(page, annotationBounds(item.position));
    const { width, height } = rect.size;
    // 引擎在后台线程里，那边没有画布，压不了 webp / png（会报 document is not available）；
    // 所以只要原始像素，压缩回到页面上做（PdfExcerpt）
    engine
      .renderPageRectRaw(pdf, page, rect, {
        scaleFactor: Math.min(4, EXCERPT_IMAGE_SIDE / Math.max(width, height, 1)),
        dpr: 1,
        withAnnotations: true,
        withForms: true,
      })
      .toPromise()
      .then((pixels) => sendPdfExcerpt({ ...excerpt, image: { pixels, width, height } }, board))
      .catch(reportToast);
  };
  const go = (value: string | number) => {
    const target = pdfPageNumber(value, pages);
    if (target && scroll) {
      scroll.scrollToPage({ pageNumber: target, behavior: "instant" });
      setJump(String(target));
    } else setJump(String(page));
  };
  const changeZoom = (factor: number) => {
    const container = host.current?.querySelector<HTMLDivElement>(".pg-document-pdf");
    if (zoom && container)
      zoomPdf(
        {
          container,
          currentScale: zoom.getState().currentZoomLevel,
          requestZoom: (scale, center) => zoom.requestZoom(scale, center),
        },
        zoom.getState().currentZoomLevel * factor,
      );
  };
  const navigate = (target: PdfLinkTarget | undefined) => {
    const url = pdfExternalUrl(target);
    if (url) {
      void open(url).catch(reportToast);
      return;
    }
    const destination = pdfDestination(target);
    if (!destination || !pdfPageNumber(destination.pageIndex + 1, pages)) return;
    scroll?.scrollToPage({
      pageNumber: destination.pageIndex + 1,
      pageCoordinates: destination.zoom.mode === PdfZoomMode.XYZ ? destination.zoom.params : undefined,
      behavior: "instant",
    });
  };

  const takeOver = useCallback(() => {
    tab.pdfScreenshot = undefined;
    lookup.current?.abort();
    resume.current = undefined;
    landed.current = undefined;
  }, [tab]);
  const onManipulate = useCallback(() => {
    takeOver();
    tab.pdfTarget = undefined;
    motion.current?.cancel();
  }, [takeOver, tab]);

  const toolsOpen = annotationTools || annotations.tool !== "select";
  const showSidebar = (value: string) => {
    if (value === "annotations") revealAnnotations();
    else setSidebarPage(value);
  };
  const closeSidebar = () => {
    if (sidebarPage) lastSidebarPage.current = sidebarPage;
    sidebarButton.current?.focus({ preventScroll: true });
    setSidebarPage(undefined);
  };
  const pagination = (
    <div className="flex items-center gap-0.5">
      <IconButton label={t("previousPage")} disabled={page <= 1} onClick={() => go(page - 1)}>
        <ChevronLeft />
      </IconButton>
      <Input
        className="text-foreground hover:bg-accent h-7 w-10 border-transparent px-1 text-center text-xs tabular-nums shadow-none md:text-xs dark:bg-transparent"
        inputMode="numeric"
        aria-label={t("page")}
        value={jump}
        onChange={(event) => setJump(event.target.value)}
        onBlur={() => go(jump)}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            go(jump);
            focusPage();
          }
        }}
      />
      <span className="text-muted-foreground min-w-8 text-xs tabular-nums">/ {pages}</span>
      <IconButton label={t("nextPage")} disabled={page >= pages} onClick={() => go(page + 1)}>
        <ChevronRight />
      </IconButton>
    </div>
  );

  return (
    <div
      ref={host}
      className="bg-muted/60 flex min-h-0 min-w-0 flex-1 flex-col"
      onPointerDownCapture={takeOver}
      onClickCapture={takeOver}
      onWheelCapture={takeOver}
      onKeyDownCapture={(event) => {
        takeOver();
        if (event.nativeEvent.isComposing || event.altKey || store.get(activeTabAtom) !== tab) return;
        if (
          (event.ctrlKey || event.metaKey) &&
          ["z", "y"].includes(event.key.toLowerCase()) &&
          !(event.target as Element).closest("input, textarea, [contenteditable]")
        ) {
          event.preventDefault();
          event.stopPropagation();
          annotations.history(event.key.toLowerCase() === "y" || event.shiftKey);
          return;
        }
        if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "f") {
          if (!(event.target as Element).closest('.pg-document-pdf, [role="search"]')) return;
          event.preventDefault();
          event.stopPropagation();
          setSearchOpen(true);
          searchInput.current?.focus();
        } else if (event.key === "Escape" && searchOpen) {
          event.preventDefault();
          event.stopPropagation();
          closeSearch();
        } else if (event.key === "Escape") {
          annotations.setMenu(false);
          annotations.setSnip(undefined);
          annotations.setTool("select");
          selection?.clear();
        } else if (
          (event.ctrlKey || event.metaKey) &&
          event.key.toLowerCase() === "c" &&
          hasSelection &&
          canCopyContents &&
          !(event.target as Element).closest("input, textarea, [contenteditable]")
        ) {
          event.preventDefault();
          event.stopPropagation();
          copy();
        }
      }}
    >
      {/* 工具栏独立于页面居中，展开侧栏后收起按钮仍在原处。 */}
      <div className="order-last flex shrink-0 justify-center px-2 py-2.5">
        <div
          role="toolbar"
          aria-label={t("pdf.toolbar")}
          className="pg-board-bar text-muted-foreground flex max-w-full flex-wrap items-center justify-center gap-0.5 p-1 [&_[data-pdf-icon]]:size-7 [&_svg]:stroke-[1.75]"
        >
          <Button
            ref={sidebarButton}
            variant="ghost"
            size="sm"
            className="aria-expanded:text-foreground h-7 gap-1.5 text-xs has-[>svg]:px-2"
            aria-label={t("pdf.sidebar")}
            title={sidebarPage ? t("pdf.closeSidebar") : sidebarPages.map((name) => t(`pdf.${name}`)).join(" / ")}
            aria-expanded={!!sidebarPage}
            aria-controls={sidebarPage ? `pdf-sidebar-${tab.id}` : undefined}
            onClick={sidebarPage ? closeSidebar : () => showSidebar(lastSidebarPage.current)}
          >
            <PanelLeft />
            {t("pdf.sidebar")}
          </Button>
          <span className="bg-border mx-1 h-4 w-px" />
          {pagination}
          <div className="border-border flex items-center gap-0.5 border-x px-1">
            <IconButton
              label={t("zoomOut")}
              disabled={zoomState.currentZoomLevel <= 0.25}
              onClick={() => changeZoom(1 / 1.2)}
            >
              <Minus />
            </IconButton>
            <Select
              value={String(zoomState.zoomLevel)}
              onValueChange={(value) =>
                zoom?.requestZoom(value === ZoomMode.FitWidth || value === ZoomMode.FitPage ? value : Number(value))
              }
            >
              <SelectTrigger
                className="text-foreground hover:bg-accent w-[4.5rem] gap-0 border-0 px-1.5 text-xs tabular-nums shadow-none data-[size=sm]:h-7 dark:bg-transparent"
                size="sm"
                aria-label={t("pdf.zoom")}
              >
                <SelectValue>{Math.round(zoomState.currentZoomLevel * 100)}%</SelectValue>
              </SelectTrigger>
              <SelectContent side="top">
                <SelectGroup>
                  <SelectItem value={ZoomMode.FitPage}>{t("pdf.fitPage")}</SelectItem>
                  <SelectItem value={ZoomMode.FitWidth}>{t("fitWidth")}</SelectItem>
                  <SelectItem value="1">{t("pdf.actualSize")}</SelectItem>
                  {[0.5, 0.75, 1.25, 1.5, 2, 3, 4].map((value) => (
                    <SelectItem key={value} value={String(value)}>
                      {value * 100}%
                    </SelectItem>
                  ))}
                </SelectGroup>
              </SelectContent>
            </Select>
            <IconButton label={t("zoomIn")} disabled={zoomState.currentZoomLevel >= 4} onClick={() => changeZoom(1.2)}>
              <Plus />
            </IconButton>
            <IconButton
              label={t("fitWidth")}
              aria-pressed={zoomState.zoomLevel === ZoomMode.FitWidth}
              onClick={() => zoom?.requestZoom(ZoomMode.FitWidth)}
            >
              <MoveHorizontal />
            </IconButton>
          </div>
          <div className="flex items-center gap-1">
            <IconButton
              label={t("pdf.annotations")}
              className="aria-pressed:text-primary relative"
              aria-pressed={sidebarPage === "annotations"}
              onClick={() => (sidebarPage === "annotations" ? closeSidebar() : revealAnnotations())}
            >
              <MessageSquareText />
              {tab.hasUnsavedChanges && (
                <span
                  className="absolute top-0.5 right-0.5 size-1.5 rounded-full bg-amber-500"
                  aria-label={t("annotation.unsaved")}
                />
              )}
            </IconButton>
            <IconButton label={t("pdf.copy")} disabled={!hasSelection || !canCopyContents} onClick={copy}>
              <Copy />
            </IconButton>
            <IconButton
              label={t("pdf.search")}
              aria-expanded={searchOpen}
              onClick={() => {
                setSearchOpen(true);
                searchInput.current?.focus();
              }}
            >
              <Search />
            </IconButton>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <IconButton label={t("modes.more")}>
                  <MoreHorizontal />
                </IconButton>
              </DropdownMenuTrigger>
              <DropdownMenuContent side="top" align="end">
                <DropdownMenuCheckboxItem
                  checked={toolsOpen}
                  onCheckedChange={(enabled) => {
                    if (!enabled) annotations.setTool("select");
                    setAnnotationTools(enabled);
                  }}
                >
                  {t("annotation.tools")}
                </DropdownMenuCheckboxItem>
                <DropdownMenuItem
                  onSelect={() => void open(tab.path).catch((error) => toast.error(documentError(error)))}
                >
                  <ExternalLink />
                  {t("openSystem")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
      {/* 批注保存异常的提示和工具栏相邻，收起工具时也要保留提示。 */}
      <PdfAnnotationToolbar
        controller={annotations}
        onSnip={canCopyContents ? startSnip : undefined}
        className={cn(
          "pg-board-bar m-1.5 shrink-0 gap-0.5 border-0 [&_button:not([data-snip])]:size-7 [&_svg]:stroke-[1.75]",
          !toolsOpen && "hidden",
        )}
      />
      {searchOpen && (
        <div role="search" className="bg-card flex items-center justify-end gap-1 border-b px-3 py-2">
          <Input
            ref={searchInput}
            className="h-8 max-w-72"
            aria-label={t("pdf.searchQuery")}
            placeholder={t("pdf.searchQuery")}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (event.shiftKey) search?.previousResult();
                else search?.nextResult();
              }
            }}
          />
          <span
            role="status"
            aria-live="polite"
            className="text-muted-foreground min-w-20 text-center text-xs tabular-nums"
          >
            {searchState.loading
              ? t("pdf.searching")
              : t("pdf.searchCount", {
                  current: searchState.total ? searchState.activeResultIndex + 1 : 0,
                  total: searchState.total,
                })}
          </span>
          <IconButton
            label={t("pdf.previousResult")}
            disabled={!searchState.total}
            onClick={() => search?.previousResult()}
          >
            <ChevronLeft />
          </IconButton>
          <IconButton label={t("pdf.nextResult")} disabled={!searchState.total} onClick={() => search?.nextResult()}>
            <ChevronRight />
          </IconButton>
          <IconButton label={t("pdf.closeSearch")} onClick={closeSearch}>
            <X />
          </IconButton>
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        {sidebarPage && (
          <aside
            id={`pdf-sidebar-${tab.id}`}
            className="pg-board-panel bg-card motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-left-3 relative z-10 m-1.5 flex min-w-0 shrink-0 border-0 motion-safe:duration-200"
            style={{ width: sidebarWidth }}
            aria-label={t("pdf.sidebar")}
          >
            <Tabs value={sidebarPage} onValueChange={showSidebar} className="min-h-0 min-w-0 flex-1 gap-0">
              <div className="flex shrink-0 items-center gap-1 px-2 pt-1">
                <TabsList
                  variant="line"
                  aria-label={t("pdf.sidebar")}
                  className="min-w-0 flex-1 justify-start gap-1 overflow-x-auto p-0 [&>[data-slot=tabs-indicator]]:hidden"
                >
                  {sidebarPages.map((value) => (
                    <TabsTrigger
                      key={value}
                      value={value}
                      className="after:bg-foreground/75 relative h-8 flex-none border-0 px-2 text-[13px] shadow-none after:absolute after:bottom-0 after:left-1/2 after:h-0.5 after:w-4 after:-translate-x-1/2 after:rounded-full after:opacity-0 data-[state=active]:font-semibold data-[state=active]:after:opacity-100"
                    >
                      {t(`pdf.${value}`)}
                    </TabsTrigger>
                  ))}
                </TabsList>
                <IconButton
                  label={t("pdf.closeSidebar")}
                  className="text-muted-foreground size-7"
                  onClick={closeSidebar}
                >
                  <X />
                </IconButton>
              </div>
              <TabsContent value="thumbnails" className="min-h-0 overflow-hidden">
                <ThumbnailsPane documentId={tab.id}>
                  {(meta: ThumbMeta) => (
                    <button
                      key={meta.pageIndex}
                      type="button"
                      aria-label={t("pdf.thumbnailPage", { page: meta.pageIndex + 1 })}
                      aria-current={page === meta.pageIndex + 1 ? "page" : undefined}
                      className={cn(
                        "hover:bg-accent focus-visible:ring-ring absolute left-1/2 flex -translate-x-1/2 flex-col items-center gap-1 rounded-md border-2 p-1 focus-visible:ring-2",
                        page === meta.pageIndex + 1 ? "border-primary bg-accent" : "border-transparent",
                      )}
                      style={{ top: meta.top, width: meta.width + 12, height: meta.wrapperHeight }}
                      onClick={() => {
                        go(meta.pageIndex + 1);
                        focusPage();
                      }}
                    >
                      <div className="bg-white shadow-sm" style={{ width: meta.width, height: meta.height }}>
                        <ThumbImg
                          documentId={tab.id}
                          meta={meta}
                          style={{ width: meta.width, height: meta.height }}
                          onError={() => onError(new Error("pdfRenderFailed"))}
                        />
                      </div>
                      <span className="text-muted-foreground text-xs tabular-nums">{meta.pageIndex + 1}</span>
                    </button>
                  )}
                </ThumbnailsPane>
              </TabsContent>
              <TabsContent value="outline" className="min-h-0 overflow-auto p-2">
                {bookmarks?.length ? (
                  <nav aria-label={t("pdf.outline")}>
                    <ul>
                      {bookmarks.map((item, index) => (
                        <OutlineItem key={index} item={item} go={(item) => navigate(item.target)} />
                      ))}
                    </ul>
                  </nav>
                ) : (
                  <p role="status" className="text-muted-foreground p-4 text-sm">
                    {t(bookmarks ? "pdf.noOutline" : "loading")}
                  </p>
                )}
              </TabsContent>
              <TabsContent value="annotations" className="min-h-0 overflow-hidden">
                <PdfAnnotationSidebar controller={annotations} jump={scrollToSpot} onSend={sendToBoard} />
              </TabsContent>
            </Tabs>
            {/* 和程序两侧面板的拖动条一个样子：压在分界线上，平时看不见，移上去或拖着时亮一条线；双击回到默认宽度 */}
            <div
              role="separator"
              tabIndex={0}
              aria-label={t("pdf.resizeSidebar")}
              title={t("pdf.resizeSidebar")}
              aria-controls={`pdf-sidebar-${tab.id}`}
              aria-orientation="vertical"
              aria-valuemin={minWidth}
              aria-valuemax={maxWidth}
              aria-valuenow={sidebarWidth}
              className="group/resize absolute inset-y-0 -right-1 z-10 w-2 cursor-col-resize touch-none outline-none"
              onPointerDown={(event) => {
                if (event.button !== 0 || !event.isPrimary) return;
                // 不拦的话，拖的时候会把两边的文字选中
                event.preventDefault();
                dragOffset.current = event.clientX - sidebarWidth;
                event.currentTarget.setPointerCapture(event.pointerId);
                setResizingSidebar(true);
              }}
              onPointerMove={(event) => {
                if (event.isPrimary && event.currentTarget.hasPointerCapture(event.pointerId))
                  setPreferredSidebarWidth(clampWidth(event.clientX - dragOffset.current));
              }}
              onLostPointerCapture={() => setResizingSidebar(false)}
              onDoubleClick={() => setPreferredSidebarWidth(undefined)}
              onKeyDown={(event) => {
                if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
                event.preventDefault();
                setPreferredSidebarWidth(clampWidth(sidebarWidth + (event.key === "ArrowLeft" ? -16 : 16)));
              }}
            >
              <div
                className={cn(
                  "bg-primary pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity group-hover/resize:opacity-100 group-focus-visible/resize:opacity-100",
                  resizingSidebar && "opacity-100",
                )}
              />
            </div>
          </aside>
        )}
        <div
          ref={readingArea}
          data-reader-panel={sidebarPage ?? "closed"}
          className="relative min-h-0 min-w-0 flex-1 overflow-y-clip"
          onPointerDownCapture={() => motion.current?.cancel()}
          onWheelCapture={onManipulate}
          onKeyDownCapture={() => motion.current?.cancel()}
        >
          <Viewport
            documentId={tab.id}
            tabIndex={0}
            className="pg-document-pdf overscroll-contain outline-none data-[pan=dragging]:[&_*]:cursor-grabbing! data-[pan=ready]:[&_*]:cursor-grab!"
            aria-label={t("pdf.readingArea")}
            onScrollCapture={() => annotations.setMenu(false)}
          >
            <PdfGestures tab={tab} onManipulate={onManipulate} onPinchingChange={onPinchingChange} />
            <div className="size-full">
              <GlobalPointerProvider documentId={tab.id}>
                <Scroller
                  documentId={tab.id}
                  renderPage={({ pageIndex }) => (
                    <PdfPage
                      document={pdf}
                      engine={engine}
                      page={pdf.pages[pageIndex]}
                      spotlight={spotlight?.pageIndex === pageIndex ? spotlight.rect : undefined}
                      scale={zoomState.currentZoomLevel}
                      pinching={pinching}
                      onPaint={onPaint}
                      onError={onError}
                      onNavigate={navigate}
                      annotations={annotations}
                    />
                  )}
                />
              </GlobalPointerProvider>
            </div>
          </Viewport>
          <PdfSelectionMenu
            controller={annotations}
            copy={copy}
            onTranslate={canCopyContents ? translate : undefined}
            onAskAi={canCopyContents ? askAi : undefined}
            onCapture={canCopyContents ? capture : undefined}
            onSend={canCopyContents ? sendToBoard : undefined}
          />
          {translation && (
            <TranslateCard
              text={translation.text}
              left={translation.center}
              top={translation.bottom + 6}
              bounds={{
                width: readingArea.current?.clientWidth ?? 800,
                height: readingArea.current?.clientHeight ?? 600,
              }}
              onClose={() => setTranslation(undefined)}
              onHighlight={
                annotations.menu && annotations.enabled
                  ? (text) =>
                      void annotations
                        .annotateSelection("highlight", false, annotations.color, text)
                        .then(() => setTranslation(undefined))
                        .catch(reportToast)
                  : undefined
              }
            />
          )}
          {snip && snipPage && readingArea.current && (
            <Suspense fallback={null}>
              <SnipCaptureCard
                key={`${snip.pageIndex}:${snip.box.join(",")}`}
                frame={{
                  left: snip.client.left - readingArea.current.getBoundingClientRect().left,
                  bottom: snip.client.bottom - readingArea.current.getBoundingClientRect().top,
                }}
                bounds={{ width: readingArea.current.clientWidth, height: readingArea.current.clientHeight }}
                document={{
                  path: tab.path,
                  title: tab.title.replace(/\.pdf$/i, ""),
                  page: snip.pageIndex + 1,
                  box: snip.box,
                }}
                loadImage={snipImage}
                onClose={() => {
                  annotations.setSnip(undefined);
                  focusPage();
                }}
              />
            </Suspense>
          )}
        </div>
      </div>
    </div>
  );
}

function PdfSession({
  tab,
  engine,
  buffer,
  onPaint,
  onError,
}: {
  tab: DocumentTab;
  engine: PdfReaderEngine;
  buffer: ArrayBuffer;
  onPaint: () => void;
  onError: (error: unknown) => void;
}) {
  const plugins = useMemo(
    () => [
      createPluginRegistration(DocumentManagerPluginPackage, {
        initialDocuments: [{ documentId: tab.id, name: tab.title, buffer }],
        maxDocuments: 1,
      }),
      createPluginRegistration(ViewportPluginPackage),
      createPluginRegistration(ScrollPluginPackage, { defaultBufferSize: 1 }),
      createPluginRegistration(RenderPluginPackage, {
        defaultImageType: "image/bmp",
        withAnnotations: true,
        withForms: true,
      }),
      createPluginRegistration(TilingPluginPackage, { tileSize: 512, overlapPx: 1, extraRings: 0 }),
      createPluginRegistration(ZoomPluginPackage, {
        defaultZoomLevel:
          typeof tab.pdfLocation.scale === "number"
            ? tab.pdfLocation.scale
            : tab.pdfLocation.scale === ZoomMode.FitPage
              ? ZoomMode.FitPage
              : ZoomMode.FitWidth,
        minZoom: 0.25,
        maxZoom: 4,
      }),
      createPluginRegistration(InteractionManagerPluginPackage),
      createPluginRegistration(SelectionPluginPackage, { marquee: { enabled: false }, maxCachedGeometries: 10 }),
      createPluginRegistration(SearchPluginPackage),
      createPluginRegistration(BookmarkPluginPackage),
      createPluginRegistration(ThumbnailPluginPackage, {
        width: 132,
        gap: 12,
        labelHeight: 28,
        buffer: 1,
        paddingY: 12,
      }),
    ],
    [tab, buffer],
  );
  return (
    <EmbedPDF engine={engine} plugins={plugins} autoMountDomElements={false}>
      {({ activeDocument, pluginsReady }) =>
        pluginsReady && activeDocument?.document ? (
          <PdfReaderContent
            tab={tab}
            engine={engine}
            document={activeDocument.document}
            onPaint={onPaint}
            onError={onError}
          />
        ) : (
          <div role="status" className="text-muted-foreground p-6">
            {t("loading")}
          </div>
        )
      }
    </EmbedPDF>
  );
}

export default function PdfView({ tab }: { tab: DocumentTab }) {
  const [attempt, setAttempt] = useState(0);
  const [session, setSession] = useState<{ engine: PdfReaderEngine; buffer: ArrayBuffer }>();
  const [error, setError] = useState("");
  const lifetime = useRef<{ fail: (error: unknown) => void; painted: () => void } | null>(null);
  const onError = useCallback((error: unknown) => lifetime.current?.fail(error), []);
  const onPaint = useCallback(() => lifetime.current?.painted(), []);
  useEffect(() => {
    const controller = new AbortController();
    let engine: PdfReaderEngine | undefined;
    const stop = () => {
      controller.abort();
      clearTimeout(timer);
      engine?.destroy();
    };
    const fail = (reason: unknown) => {
      if (controller.signal.aborted) return;
      stop();
      setSession(undefined);
      setError(documentError(pdfReaderError(reason)));
    };
    const timer = setTimeout(() => fail(new Error("pdfTimeout")), PDF_READER_TIMEOUT);
    lifetime.current = { fail, painted: () => clearTimeout(timer) };
    setError("");
    setSession(undefined);
    void (async () => {
      engine = new PdfReaderEngine(
        new Worker(new URL("./PdfReaderWorker.ts", import.meta.url), { type: "module" }),
        fail,
      );
      const [buffer] = await Promise.all([
        readPdfBuffer(tab.path, controller.signal, reportToast),
        engine.readyTask.toPromise(),
      ]);
      if (!controller.signal.aborted) setSession({ engine, buffer });
    })().catch(fail);
    return () => {
      lifetime.current = null;
      stop();
    };
  }, [tab, attempt]);
  if (error)
    return (
      <Alert variant="destructive">
        <AlertDescription className="flex items-center gap-3">
          {error}
          <Button variant="outline" size="sm" onClick={() => setAttempt((value) => value + 1)}>
            {t("retry")}
          </Button>
          <Button
            variant="outline"
            size="sm"
            onClick={() => void open(tab.path).catch((error) => toast.error(documentError(error)))}
          >
            {t("openSystem")}
          </Button>
        </AlertDescription>
      </Alert>
    );
  return session ? (
    <PdfSession key={attempt} tab={tab} {...session} onPaint={onPaint} onError={onError} />
  ) : (
    <div role="status" className="text-muted-foreground p-6">
      {t("loading")}
    </div>
  );
}
