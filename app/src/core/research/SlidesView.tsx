import { Button } from "@/components/ui/button";
import { cn } from "@/utils/cn";
import { readFile, stat } from "@tauri-apps/plugin-fs";
import { open } from "@tauri-apps/plugin-shell";
import { ChevronLeft, ChevronRight, ExternalLink, RefreshCw } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { documentError, documentText, type DocumentTab } from "./DocumentTab";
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
 * 只看不改；要改用系统里的 PowerPoint、WPS 打开，改完回来会自己重新读。
 * 页面用网页元素照着 SlideDeck.ts 读出来的形状摆，字由浏览器排，换行可能和 PowerPoint 里差一点。
 */

const t = (key: string, options?: Record<string, unknown>) => documentText(`slides.${key}`, options);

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
    return url ? <img src={url} alt={shape.alt} draggable={false} style={frame} /> : null;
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
}: {
  deck: SlideDeck;
  slide: DeckSlide;
  urls: Map<string, string>;
  scale: number;
  className?: string;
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
    </div>
  );
}

const THUMBNAIL_WIDTH = 148;

interface Loaded {
  deck: SlideDeck;
  urls: Map<string, string>;
}

const modifiedAt = async (path: string) => (await stat(path)).mtime?.getTime() ?? 0;

export default function SlidesView({ tab }: { tab: DocumentTab }) {
  const [loaded, setLoaded] = useState<Loaded>();
  const [error, setError] = useState("");
  const [version, setVersion] = useState(0);
  const [page, setPage] = useState(tab.slidesPage);
  const [fit, setFit] = useState(0);
  const stage = useRef<HTMLDivElement>(null);
  const rail = useRef<HTMLDivElement>(null);
  const modified = useRef(0);

  useEffect(() => {
    let disposed = false;
    const urls = new Map<string, string>();
    void (async () => {
      const at = await modifiedAt(tab.path);
      const deck = await readSlideDeck(await readFile(tab.path));
      if (disposed) return;
      for (const [name, image] of deck.images) urls.set(name, URL.createObjectURL(image));
      modified.current = at;
      setError("");
      setLoaded({ deck, urls });
    })().catch((cause) => {
      if (!disposed) setError(documentError(cause));
    });
    return () => {
      disposed = true;
      for (const url of urls.values()) URL.revokeObjectURL(url);
    };
  }, [tab.path, version]);

  // 在 PowerPoint 里改完切回来：文件变了就重新读
  useEffect(() => {
    const check = () =>
      void modifiedAt(tab.path)
        .then((at) => {
          if (at !== modified.current) setVersion((value) => value + 1);
        })
        .catch((cause) => setError(documentError(cause)));
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [tab.path]);

  const deck = loaded?.deck;
  const total = deck?.slides.length ?? 0;
  const current = Math.min(page, Math.max(total - 1, 0));
  const go = (next: number) => {
    const value = Math.max(0, Math.min(total - 1, next));
    tab.slidesPage = value;
    setPage(value);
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
  }, [deck]);

  useEffect(() => {
    rail.current?.querySelector<HTMLElement>(`[data-slide="${current}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [current, deck]);

  const onKeyDown = (event: KeyboardEvent) => {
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
  if (!loaded || !deck) return <p className="text-muted-foreground p-6">{documentText("loading")}</p>;
  if (total === 0) return <p className="text-muted-foreground p-6">{t("empty")}</p>;
  const slide = deck.slides[current];
  const skipped = deck.slides.reduce((sum, item) => sum + item.skipped, 0);
  return (
    <div className="flex min-h-0 flex-1 outline-none" tabIndex={0} onKeyDown={onKeyDown}>
      <div ref={rail} className="flex w-48 shrink-0 flex-col gap-2 overflow-y-auto border-r p-2">
        {deck.slides.map((item, index) => (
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
                index === current ? "ring-primary ring-2" : "hover:border-foreground/40",
              )}
            />
          </button>
        ))}
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <div ref={stage} className="bg-muted/40 flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          {fit > 0 && (
            <SlideCanvas
              deck={deck}
              slide={slide}
              urls={loaded.urls}
              scale={fit}
              className="rounded-sm border shadow-md"
            />
          )}
        </div>
        {slide.notes && (
          <div className="max-h-40 shrink-0 overflow-y-auto border-t px-4 py-2 text-sm">
            <div className="text-muted-foreground mb-1 text-xs">{t("notes")}</div>
            <p className="whitespace-pre-wrap select-text">{slide.notes}</p>
          </div>
        )}
        <div className="flex h-9 shrink-0 items-center gap-1 border-t px-2 text-xs">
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
          <span className="text-muted-foreground min-w-0 flex-1 truncate px-2" title={t("hint")}>
            {skipped > 0 ? t("partial", { count: skipped }) : t("hint")}
          </span>
          <Button
            variant="ghost"
            size="sm"
            className="h-7 gap-1 px-2 text-xs"
            onClick={() => setVersion((value) => value + 1)}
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
    </div>
  );
}

const fail = (cause: unknown) => void toast.error(documentError(cause));
