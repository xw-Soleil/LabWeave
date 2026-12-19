import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import { readFile, stat } from "@tauri-apps/plugin-fs";
import { open } from "@tauri-apps/plugin-shell";
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Download,
  ExternalLink,
  NotebookPen,
  PanelRight,
  Redo2,
  RefreshCw,
  Undo2,
} from "lucide-react";
import {
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useReducer,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type WheelEvent,
} from "react";
import { toast } from "sonner";
import { documentError, documentText, openDocumentFile, type DocumentTab } from "./DocumentTab";
import { SlideEditor, canEditShape, changeBoxText, type EditableShape } from "./SlideEditor";
import { SlideHandles, SlideInspector, placeShape } from "./SlideInspector";
import { wheelSourceEvidence } from "./WheelGesture";
import {
  pointsToPx,
  readSlideDeck,
  type DeckParagraph,
  type DeckRun,
  type DeckShape,
  type DeckSlide,
  type DeckText,
  type SlideDeck,
} from "./SlideDeck";

/*
 * 在软件里看 .pptx：左边一列缩略图，中间是当前这一页，下面是这一页备注里的讲稿。
 * 直接在原始 PPTX 上定位可编辑对象，所有更改仅写入新文件。
 * 页面用网页元素照着 SlideDeck.ts 读出来的形状摆，字由浏览器排，换行可能和 PowerPoint 里差一点。
 */

const t = (key: string, options?: Record<string, unknown>) => documentText(`slides.${key}`, options);
const SlideVersions = lazy(() => import("./SlideVersions").then((m) => ({ default: m.SlideVersions })));
const SlideAssistant = lazy(() => import("./SlideAssistant"));
const SlideSources = lazy(() => import("./SlideSources"));
const SlideGuideDialog = lazy(() => import("./SlideGuideDialog"));

// 模板用的是微软雅黑；Mac、Linux 上没有时退到各自的黑体
const FONTS = '"Microsoft YaHei", "PingFang SC", "Noto Sans CJK SC", "Source Han Sans SC", sans-serif';
const fontOf = (font: string | undefined) =>
  font && !font.startsWith("+") ? `"${font.replace(/["\\]/g, "")}", ${FONTS}` : FONTS;

const runStyle = (run: DeckRun): CSSProperties => ({
  fontSize: pointsToPx(run.size),
  color: run.color,
  fontWeight: run.bold ? 700 : 400,
  fontStyle: run.italic ? "italic" : undefined,
  textDecoration: run.underline ? "underline" : undefined,
  letterSpacing: run.spacing ? pointsToPx(run.spacing) : undefined,
  fontFamily: fontOf(run.font),
});

function Paragraph({ paragraph, wrap }: { paragraph: DeckParagraph; wrap: boolean }) {
  const first = paragraph.runs[0];
  return (
    <div
      style={{
        textAlign: paragraph.align,
        marginTop: pointsToPx(paragraph.before),
        marginBottom: pointsToPx(paragraph.after),
        paddingLeft: paragraph.marginLeft,
        textIndent: paragraph.indent,
        // PowerPoint 的单倍行距是字号的 1.2 倍；浏览器照字体自己的行高排会偏大（微软雅黑约 1.32）
        lineHeight: paragraph.lineHeight ?? 1.2,
        whiteSpace: wrap ? "pre-wrap" : "pre",
        overflowWrap: "break-word",
      }}
    >
      {paragraph.bullet && (
        <span
          style={{
            ...runStyle({ ...first, bold: false, italic: false, underline: false }),
            display: "inline-block",
            width: paragraph.indent < 0 ? -paragraph.indent : undefined,
            textIndent: 0,
            color: paragraph.bullet.color ?? first.color,
            fontSize: pointsToPx(first.size * paragraph.bullet.scale),
          }}
        >
          {paragraph.bullet.text}
        </span>
      )}
      {paragraph.runs.map((run, index) => (
        <span key={index} style={runStyle(run)}>
          {run.text}
        </span>
      ))}
    </div>
  );
}

const ANCHOR = { top: "flex-start", middle: "center", bottom: "flex-end" } as const;

function TextBlock({ text }: { text: DeckText }) {
  return (
    <div
      style={{
        position: "absolute",
        inset: 0,
        display: "flex",
        flexDirection: "column",
        justifyContent: ANCHOR[text.anchor],
        padding: `${text.inset.top}px ${text.inset.right}px ${text.inset.bottom}px ${text.inset.left}px`,
      }}
    >
      {text.paragraphs.map((paragraph, index) => (
        <Paragraph key={index} paragraph={paragraph} wrap={text.wrap} />
      ))}
    </div>
  );
}

function Shape({ shape, deck, urls }: { shape: DeckShape; deck: SlideDeck; urls: Map<string, string> }) {
  if (shape.kind === "line") {
    const points = [{ x: shape.x1, y: shape.y1 }, ...(shape.via ?? []), { x: shape.x2, y: shape.y2 }];
    // 箭头是个实心三角，长宽都是线宽的三倍左右；线在箭头根上停住，尖才是尖的
    const head = Math.max(shape.width * 3, 6);
    const arrow = (tip: { x: number; y: number }, from: { x: number; y: number }) => {
      const length = Math.hypot(tip.x - from.x, tip.y - from.y) || 1;
      const ux = (tip.x - from.x) / length;
      const uy = (tip.y - from.y) / length;
      const base = { x: tip.x - ux * head, y: tip.y - uy * head };
      return {
        base,
        points: [
          [tip.x, tip.y],
          [base.x - (uy * head) / 2, base.y + (ux * head) / 2],
          [base.x + (uy * head) / 2, base.y - (ux * head) / 2],
        ]
          .map((point) => point.join(","))
          .join(" "),
      };
    };
    const start = shape.start ? arrow(points[0], points[1]) : undefined;
    const end = shape.end ? arrow(points[points.length - 1], points[points.length - 2]) : undefined;
    const drawn = points.map((point, index) =>
      index === 0 && start ? start.base : index === points.length - 1 && end ? end.base : point,
    );
    return (
      <svg
        width={deck.width}
        height={deck.height}
        style={{ position: "absolute", left: 0, top: 0, pointerEvents: "none", overflow: "visible" }}
        aria-hidden="true"
      >
        <polyline
          points={drawn.map((point) => `${point.x},${point.y}`).join(" ")}
          fill="none"
          stroke={shape.color}
          strokeWidth={shape.width}
        />
        {end && <polygon points={end.points} fill={shape.color} />}
        {start && <polygon points={start.points} fill={shape.color} />}
      </svg>
    );
  }
  const frame: CSSProperties = {
    position: "absolute",
    left: shape.x,
    top: shape.y,
    width: shape.w,
    height: shape.h,
    transform: shape.rotate ? `rotate(${shape.rotate}deg)` : undefined,
    boxSizing: "border-box",
  };
  if (shape.kind === "picture") {
    const url = urls.get(shape.image);
    return url ? (
      <img src={url} alt={shape.alt} loading="lazy" decoding="async" draggable={false} style={frame} />
    ) : null;
  }
  if (shape.kind === "missing")
    return (
      <div
        style={{
          ...frame,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          border: "2px dashed #b6bcc4",
          color: "#7b838d",
          fontFamily: FONTS,
          fontSize: 16,
        }}
      >
        {t("unsupported")}
      </div>
    );
  return (
    <div
      style={{
        ...frame,
        borderRadius: shape.radius === "ellipse" ? "50%" : shape.radius || undefined,
        // 软件全局把圆角改成了超椭圆（css/index.css），幻灯片里的圆要是正圆、圆角要是正圆角
        ...({ cornerShape: "round" } as CSSProperties),
        background: shape.fill,
        border: shape.stroke
          ? `${shape.stroke.width}px ${shape.stroke.dashed ? "dashed" : "solid"} ${shape.stroke.color}`
          : undefined,
      }}
    >
      {shape.text && <TextBlock text={shape.text} />}
    </div>
  );
}

/** 一页，照 scale 缩放；页面里的尺寸都按原大小算，外面只占缩放后的地方 */
function SlideCanvas({
  deck,
  slide,
  urls,
  scale,
  className,
  children,
}: {
  deck: SlideDeck;
  slide: DeckSlide;
  urls: Map<string, string>;
  scale: number;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <div
      className={cn("relative shrink-0 overflow-hidden", className)}
      style={{ width: deck.width * scale, height: deck.height * scale }}
    >
      <div
        style={{
          position: "absolute",
          left: 0,
          top: 0,
          width: deck.width,
          height: deck.height,
          transform: `scale(${scale})`,
          transformOrigin: "0 0",
          background: slide.background,
          userSelect: "text",
        }}
      >
        {slide.shapes.map((shape, index) => (
          <Shape key={index} shape={shape} deck={deck} urls={urls} />
        ))}
      </div>
      {children}
    </div>
  );
}

const THUMBNAIL_WIDTH = 148;

interface Loaded {
  editor: SlideEditor;
  urls: Map<string, string>;
}

const modifiedAt = async (path: string) => (await stat(path)).mtime?.getTime() ?? 0;

export default function SlidesView({ tab }: { tab: DocumentTab }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(tab.slidesPage);
  const [fit, setFit] = useState(0);
  const [index, select] = useState(-1);
  const [comparing, compare] = useState(false);
  const [preview, setPreview] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const recheck = useRef(false);
  const [panel, setPanel] = useState<"format" | "assistant" | "history" | "sources" | "closed">("format");
  const [, render] = useReducer((v: number) => v + 1, 0);
  const stage = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const dragging = useRef(false);
  const scroll = useRef({ time: -Infinity, distance: 0, turned: false });

  useEffect(() => {
    let disposed = false;
    const urls = new Map<string, string>();
    void (async () => {
      let editor = tab.slideEditor;
      const at = await modifiedAt(tab.path).catch((error) => {
        if (!editor?.dirty) throw error;
        return -1;
      });
      if (editor?.dirty && at !== editor.modified) editor.externalChange = true;
      if (!editor || (!editor.dirty && at !== editor.modified)) {
        const bytes = await readFile(tab.path);
        editor = new SlideEditor(await readSlideDeck(bytes), bytes, at);
      }
      if (disposed) return;
      const deck = editor.original;
      for (const [name, image] of deck.images) urls.set(name, URL.createObjectURL(image));
      tab.slideEditor = editor;
      select(-1);
      compare(false);
      setError("");
      setLoaded({ editor, urls });
    })().catch((cause) => {
      if (!disposed) setError(documentError(cause));
    });
    return () => {
      disposed = true;
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [tab, tab.path, version]);

  // 在 PowerPoint 里改完切回来：文件变了就重新读
  useEffect(() => {
    // 撰写讲稿时保持页码、缩略图和勾选的图片一致，关掉对话框后再检查外部改稿。
    if (guideOpen) {
      recheck.current = true;
      return;
    }
    let disposed = false;
    const check = () =>
      void modifiedAt(tab.path)
        .then((at) => {
          if (disposed) return;
          const editor = tab.slideEditor;
          if (!editor || tab.saving || at === editor.modified) return;
          if (editor.dirty) {
            editor.externalChange = true;
            render();
            return;
          }
          tab.slideEditor = undefined;
          setVersion((value) => value + 1);
        })
        .catch((cause) => {
          if (disposed) return;
          if (tab.slideEditor?.dirty) fail(cause);
          else setError(documentError(cause));
        });
    if (recheck.current) {
      recheck.current = false;
      check();
    }
    window.addEventListener("focus", check);
    return () => {
      disposed = true;
      window.removeEventListener("focus", check);
    };
  }, [tab, tab.path, guideOpen]);

  const editor = loaded?.editor;
  const deck = editor?.original;
  const slides = editor?.slides;
  const total = deck?.slides.length ?? 0;
  const current = Math.min(page, Math.max(total - 1, 0));
  const go = (next: number) => {
    const value = Math.max(0, Math.min(total - 1, next));
    tab.slidesPage = value;
    select(-1);
    setPage(value);
  };
  const onStageWheel = (event: WheelEvent<HTMLDivElement>) => {
    const { deltaX, deltaY, timeStamp } = event;
    if (
      event.defaultPrevented ||
      event.ctrlKey ||
      event.metaKey ||
      event.shiftKey ||
      event.altKey ||
      event.buttons ||
      dragging.current ||
      Math.abs(deltaY) <= Math.abs(deltaX) ||
      document.activeElement?.matches("input, textarea, select, [contenteditable=true]")
    )
      return;
    event.stopPropagation();
    const gesture = scroll.current;
    // 鼠标每次拨轮翻一页；触控板累计有效位移，直到惯性停止或反向滑动才重新计数。
    const mouse = wheelSourceEvidence(event.nativeEvent) === "mouse";
    if (mouse || timeStamp - gesture.time > 160 || gesture.distance * deltaY < 0) {
      gesture.distance = 0;
      gesture.turned = false;
    }
    gesture.time = timeStamp;
    if (gesture.turned) return;
    gesture.distance += deltaY;
    if (!mouse && Math.abs(gesture.distance) < 28) return;
    gesture.turned = true;
    const next = current + Math.sign(deltaY);
    if (next >= 0 && next < total) go(next);
  };

  useLayoutEffect(() => {
    const element = stage.current;
    if (!element || !deck) return;
    const measure = () => {
      const width = element.clientWidth - 48;
      const height = element.clientHeight - 48;
      setFit(width > 0 && height > 0 ? Math.min(width / deck.width, height / deck.height) : 0);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [deck, panel, preview]);

  useEffect(() => {
    rail.current?.querySelector<HTMLElement>(`[data-slide="${current}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [current, deck]);

  const modified = () => {
    render();
    if (editor && editor.dirty !== dirty) tab.changed?.();
  };
  const dirty = editor?.dirty;
  const history = (redo: boolean) => {
    if (tab.saving || comparing || preview || !editor) return;
    if (redo) editor.redo();
    else editor.undo();
    select(-1);
    modified();
  };
  const changeShape = (i: number, shape: EditableShape, key?: string) => {
    if (!editor || comparing || tab.saving || editor !== tab.slideEditor) return;
    editor.shape(current, i, shape, key);
    modified();
  };
  const selected = slides?.[current]?.shapes[index];
  const shape = canEditShape(selected) ? selected : undefined;
  const onKeyDown = (event: KeyboardEvent) => {
    if (guideOpen) return;
    if (preview && event.key === "Escape") {
      event.preventDefault();
      setPreview(false);
      return;
    }
    if (
      event.target instanceof HTMLTextAreaElement ||
      event.target instanceof HTMLInputElement ||
      event.target instanceof HTMLSelectElement
    )
      return;
    if (event.ctrlKey || event.metaKey) {
      if (event.key.toLowerCase() === "z") {
        event.preventDefault();
        event.stopPropagation();
        history(event.shiftKey);
      }
      return;
    }
    if (shape && deck && !comparing && !preview) {
      if (event.key === "Escape") {
        event.preventDefault();
        select(-1);
        return;
      }
      const n = event.shiftKey ? 10 : 1;
      const offset: Record<string, Partial<{ x: number; y: number }>> = {
        ArrowLeft: { x: shape.x - n },
        ArrowRight: { x: shape.x + n },
        ArrowUp: { y: shape.y - n },
        ArrowDown: { y: shape.y + n },
      };
      if (offset[event.key]) {
        event.preventDefault();
        event.stopPropagation();
        changeShape(index, placeShape(deck, shape, offset[event.key]));
        return;
      }
    }
    if (event.key === " " && event.target instanceof HTMLButtonElement) return;
    const step: Record<string, number> = {
      ArrowDown: 1,
      ArrowRight: 1,
      PageDown: 1,
      " ": 1,
      ArrowUp: -1,
      ArrowLeft: -1,
      PageUp: -1,
    };
    if (event.key in step) go(current + step[event.key]);
    else if (event.key === "Home") go(0);
    else if (event.key === "End") go(total - 1);
    else return;
    event.preventDefault();
  };

  if (error)
    return (
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6">
        <p role="status" className="text-destructive">
          {error}
        </p>
        <Button variant="outline" size="sm" onClick={() => void open(tab.path).catch(fail)}>
          <ExternalLink />
          {documentText("openSystem")}
        </Button>
      </div>
    );
  if (!loaded || !deck || !editor || !slides || tab.slideEditor !== editor)
    return <p className="text-muted-foreground p-6">{documentText("loading")}</p>;
  if (total === 0) return <p className="text-muted-foreground p-6">{t("empty")}</p>;
  const edited = slides[current];
  const original = deck.slides.find((s) => s.part === edited.part) ?? edited;
  const slide = comparing ? original : edited;
  const initialShape = original.shapes[index];
  const exportCopy = async () => {
    if (exporting) return;
    setExporting(true);
    try {
      const [{ save }, { encodeSlideChanges }, { writeFile }] = await Promise.all([
        import("@tauri-apps/plugin-dialog"),
        import("./SlideEditor"),
        import("@tauri-apps/plugin-fs"),
      ]);
      const path = await save({
        title: t("export"),
        defaultPath: tab.title.replace(/\.pptx$/i, "") + "-copy.pptx",
        filters: [{ name: "PowerPoint", extensions: ["pptx"] }],
      });
      if (!path) return;
      const destination = /\.pptx$/i.test(path) ? path : path + ".pptx";
      await writeFile(destination, await encodeSlideChanges(editor, slides), { createNew: true });
      toast.success(t("saved", { name: destination.split(/[\\/]/).at(-1) }));
    } catch (cause) {
      if (/already exists|file exists|EEXIST|os error (17|80|183)\b/i.test(String(cause))) toast.error(t("exists"));
      else fail(cause);
    } finally {
      setExporting(false);
    }
  };
  const move = (to: number) => {
    editor.move(current, to);
    go(to);
    modified();
  };
  const notes = (value: string, key?: string) => {
    if (!slide.notesPart || tab.saving || comparing) return;
    editor.edit(current, { notes: value }, key);
    modified();
  };
  const button = "h-7 gap-1.5 rounded-md px-2 text-xs";
  const icon = "size-7 rounded-md [&_svg]:size-3.5";
  const skipped = deck.slides.reduce((sum, item) => sum + item.skipped, 0);
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col outline-none" tabIndex={0} onKeyDown={onKeyDown}>
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-1 border-b px-3 py-1 text-xs">
        <span className="mr-2 min-w-16 flex-1 truncate font-semibold" title={tab.title}>
          {tab.title}
          {dirty ? " •" : ""}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          title={t("undo")}
          aria-label={t("undo")}
          disabled={!editor.canUndo || comparing || preview || tab.saving}
          onClick={() => history(false)}
        >
          <Undo2 />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          title={t("redo")}
          aria-label={t("redo")}
          disabled={!editor.canRedo || comparing || preview || tab.saving}
          onClick={() => history(true)}
        >
          <Redo2 />
        </Button>
        <Button
          variant={comparing ? "secondary" : "ghost"}
          className={button}
          disabled={!dirty || preview}
          aria-pressed={comparing}
          onClick={() => compare(!comparing)}
        >
          {t(comparing ? "back" : "compare")}
        </Button>
        <Button
          variant="ghost"
          className={button}
          disabled={comparing || exporting || tab.saving}
          onClick={() => setGuideOpen(true)}
        >
          <NotebookPen className="size-3.5" />
          {t("guide.title")}
        </Button>
        <Button
          variant={preview ? "secondary" : "ghost"}
          className={button}
          disabled={comparing}
          onClick={() => {
            setPreview(!preview);
            select(-1);
          }}
        >
          {t(preview ? "back" : "preview")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          title={t("export")}
          aria-label={t("export")}
          disabled={tab.saving || exporting || comparing}
          onClick={() => void exportCopy()}
        >
          <Download />
        </Button>
        <Button
          className={cn(button, "bg-foreground text-background hover:bg-foreground/90")}
          disabled={tab.saving || comparing || !dirty}
          onClick={() => void tab.save()}
        >
          {tab.saving ? documentText("saving") : t("save")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className={icon}
          title={t("tools")}
          disabled={preview}
          aria-label={t("tools")}
          onClick={() => setPanel(panel === "closed" ? "format" : "closed")}
        >
          <PanelRight />
        </Button>
      </div>
      {guideOpen && (
        <Suspense fallback={null}>
          <SlideGuideDialog
            path={tab.path}
            slides={slides}
            images={deck.images}
            urls={loaded.urls}
            dirty={editor.dirty}
            onClose={() => setGuideOpen(false)}
            thumbnail={(index) => (
              <SlideCanvas
                deck={deck}
                slide={slides[index]}
                urls={loaded.urls}
                scale={200 / deck.width}
                className="pointer-events-none rounded-sm border"
              />
            )}
          />
        </Suspense>
      )}
      {editor.externalChange && (
        <p role="status" className="bg-muted border-b px-4 py-2 text-xs">
          {t("external")}
        </p>
      )}
      <div className="relative flex min-h-0 flex-1">
        <div
          ref={rail}
          className={cn(
            "bg-muted/15 max-@2xl:hidden flex w-48 shrink-0 flex-col gap-2 overflow-y-auto border-r p-2",
            preview && "hidden",
          )}
        >
          <div className="text-muted-foreground flex items-center px-1 text-xs">
            <span className="mr-auto">
              {t("pages")} · {total}
            </span>
            <Button
              variant="ghost"
              className={icon}
              size="icon"
              aria-label={t("up")}
              title={t("up")}
              disabled={tab.saving || comparing || !current}
              onClick={() => move(current - 1)}
            >
              <ArrowUp />
            </Button>
            <Button
              variant="ghost"
              className={icon}
              size="icon"
              aria-label={t("down")}
              title={t("down")}
              disabled={tab.saving || comparing || current === total - 1}
              onClick={() => move(current + 1)}
            >
              <ArrowDown />
            </Button>
          </div>
          {slides.map((item, index) => (
            <button
              key={index}
              type="button"
              data-slide={index}
              aria-label={t("slide", { page: index + 1 })}
              aria-current={index === current}
              className="flex items-start gap-1.5 text-left"
              style={{ contentVisibility: "auto", containIntrinsicSize: "auto 96px" }}
              onClick={() => go(index)}
            >
              <span
                className={cn(
                  "w-5 shrink-0 pt-0.5 text-right text-xs tabular-nums",
                  index === current ? "text-foreground font-medium" : "text-muted-foreground",
                )}
              >
                {index + 1}
              </span>
              <SlideCanvas
                deck={deck}
                slide={item}
                urls={loaded.urls}
                scale={THUMBNAIL_WIDTH / deck.width}
                className={cn(
                  "pointer-events-none rounded-sm border",
                  index === current ? "ring-foreground/65 ring-2" : "hover:border-foreground/40",
                )}
              />
            </button>
          ))}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <div
            ref={stage}
            role="region"
            aria-label={t("slide", { page: current + 1 })}
            className="bg-muted/40 relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            onWheel={onStageWheel}
            onGotPointerCapture={() => (dragging.current = true)}
            onLostPointerCapture={() => (dragging.current = false)}
            onPointerDown={(event) => {
              if (event.target === event.currentTarget) select(-1);
            }}
          >
            {comparing && (
              <span className="bg-background absolute top-1 z-10 rounded-md border px-2 text-xs">{t("original")}</span>
            )}
            {fit > 0 && (
              <SlideCanvas
                deck={deck}
                slide={slide}
                urls={loaded.urls}
                scale={fit}
                className="rounded-sm border shadow-md"
              >
                {!preview && !comparing && !tab.saving && (
                  <SlideHandles
                    key={slide.part}
                    deck={deck}
                    slide={slide}
                    scale={fit}
                    index={index}
                    select={(i) => {
                      select(i);
                      if (i >= 0 && panel !== "assistant") setPanel("format");
                    }}
                    change={changeShape}
                    end={() => editor.endGesture()}
                  />
                )}
              </SlideCanvas>
            )}
          </div>
          {preview ? null : slide.notesPart && !comparing ? (
            <label className="flex shrink-0 flex-col gap-1 border-t px-4 py-2 text-xs">
              <span className="text-muted-foreground">{t("notes")}</span>
              <textarea
                className="max-h-40 min-h-14 resize-y rounded bg-transparent text-sm leading-6 select-text"
                value={slide.notes}
                disabled={tab.saving}
                placeholder={t("addNotes")}
                onChange={(e) => notes(e.target.value, "notes")}
                onBlur={() => editor.endGesture()}
              />
            </label>
          ) : (
            slide.notes && (
              <div className="max-h-40 shrink-0 overflow-y-auto border-t px-4 py-2 text-sm">
                <div className="text-muted-foreground mb-1 text-xs">{t("notes")}</div>
                <p className="whitespace-pre-wrap select-text">{slide.notes}</p>
              </div>
            )
          )}
          <div className="flex h-9 shrink-0 items-center gap-1 overflow-x-auto border-t px-2 text-xs whitespace-nowrap">
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("previous")}
              title={t("previous")}
              disabled={current === 0}
              onClick={() => go(current - 1)}
            >
              <ChevronLeft />
            </Button>
            <span className="tabular-nums">{t("page", { page: current + 1, total })}</span>
            <Button
              variant="ghost"
              size="icon"
              className="size-7"
              aria-label={t("next")}
              title={t("next")}
              disabled={current === total - 1}
              onClick={() => go(current + 1)}
            >
              <ChevronRight />
            </Button>
            {skipped > 0 ? (
              <button
                className="text-muted-foreground mr-auto cursor-pointer truncate px-2 underline decoration-dotted"
                title={t("detail")}
                onClick={() => toast.info(t("detail"))}
              >
                {t("partial", { count: skipped })}
              </button>
            ) : (
              <span className="text-muted-foreground min-w-0 flex-1 truncate px-2" title={t("hint")}>
                {t("hint")}
              </span>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              disabled={dirty || tab.saving}
              onClick={() => {
                tab.slideEditor = undefined;
                setVersion((value) => value + 1);
              }}
            >
              <RefreshCw />
              {t("reload")}
            </Button>
            <Button
              variant="ghost"
              size="sm"
              className="h-7 gap-1 px-2 text-xs"
              onClick={() => void open(tab.path).catch(fail)}
            >
              <ExternalLink />
              {documentText("openSystem")}
            </Button>
          </div>
        </div>
        {!preview && panel !== "closed" && (
          <aside className="bg-background max-@xl:absolute max-@xl:inset-y-0 max-@xl:right-0 max-@xl:z-20 max-@xl:shadow-lg flex w-[17.5rem] max-w-full shrink-0 flex-col border-l text-xs">
            <div className="flex shrink-0 gap-1 border-b p-2">
              {(["format", "assistant", "sources", "history"] as const).map((key) => (
                <Button
                  key={key}
                  className={cn(button, "flex-1 px-1")}
                  aria-pressed={panel === key}
                  variant={panel === key ? "secondary" : "ghost"}
                  onClick={() => setPanel(key)}
                >
                  {t(key === "sources" ? "sources.title" : key)}
                </Button>
              ))}
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto p-3">
              <Suspense fallback={documentText("loading")}>
                {panel === "history" ? (
                  <SlideVersions path={tab.path} onOpen={(path) => void openDocumentFile(path).catch(fail)} />
                ) : panel === "sources" ? (
                  <SlideSources path={tab.path} slide={slide} page={current + 1} />
                ) : comparing ? (
                  <span className="text-muted-foreground">{t("original")}</span>
                ) : panel === "assistant" ? (
                  <SlideAssistant
                    disabled={tab.saving}
                    key={slide.part + "-" + index}
                    slide={slide}
                    selected={shape}
                    onApply={(target, value) => {
                      if (target === "notes") {
                        if (slide.notesPart) notes(value);
                        else toast.info(t("noNotes"));
                        return;
                      }
                      if (shape?.kind === "box" && shape.text)
                        changeShape(index, { ...shape, text: changeBoxText(shape.text, value) });
                    }}
                  />
                ) : (
                  <SlideInspector
                    key={slide.part + "-" + index}
                    deck={deck}
                    shape={shape}
                    original={canEditShape(initialShape) ? initialShape : undefined}
                    change={(value, key) => changeShape(index, value, key)}
                    end={() => editor.endGesture()}
                  />
                )}
              </Suspense>
            </div>
          </aside>
        )}
      </div>
    </div>
  );
}

const fail = (cause: unknown) => void toast.error(documentError(cause));
