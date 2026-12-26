import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Textarea } from "@/components/ui/textarea";
import { Settings } from "@/core/service/Settings";
import { cn } from "@/utils/cn";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import i18next from "i18next";
import {
  Archive,
  ArchiveRestore,
  Bot,
  Check,
  ChevronLeft,
  ChevronRight,
  CirclePlay,
  ExternalLink,
  FileText,
  Globe,
  Hash,
  HelpCircle,
  ImageOff,
  ImagePlus,
  LayoutDashboard,
  Library,
  Lightbulb,
  ListTodo,
  MessageCircle,
  MessagesSquare,
  MoreHorizontal,
  PencilLine,
  NotebookPen,
  Shapes,
  Sparkles,
  Star,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { URI } from "vscode-uri";
import { BoardMenu, BoardSubMenu } from "./BoardMenu";
import { browserClipSource } from "./FlashClipboard";
import {
  clearInspirationPlaced,
  INSPIRATION_ATTACHMENT_DIRECTORY,
  INSPIRATION_CHANGED_EVENT,
  INSPIRATION_KINDS,
  inspirationStatus,
  loadInspirations,
  MAX_INSPIRATION_IMAGES,
  MAX_INSPIRATION_LINKS,
  normalizeTag,
  removeInspiration,
  updateInspiration,
  type Inspiration,
  type InspirationImage,
  type InspirationKind,
  type InspirationLink,
  type InspirationPatch,
  type InspirationSource,
} from "./Inspiration";
import {
  describeLink,
  describeSource,
  formatVideoTime,
  inspirationCaption,
  parseVideoTime,
  parseWebUrl,
  siteKey,
  urlAtTime,
} from "./InspirationLinks";
import {
  LINK_PREVIEW_EVENT,
  linkPreviewState,
  loadLinkPreview,
  type LinkPreview,
  type LinkPreviewFailure,
  type LinkPreviewState,
} from "./InspirationPreview";
import { revealPlacedInspiration, sendInspirationToBoard } from "./InspirationToBoard";
import { loadedLibraryPapers } from "./Library";
import { importProjectImages, loadProjectImagePreview, pasteProjectImage, storeProjectImage } from "./NodeRecordMedia";
import { askAiAboutQuote, openDocuments } from "./ReadingContext";
import { ResearchFolder } from "./ResearchFolder";
import { plainEvidence } from "./InspirationKnowledge";
import { fileKindOf } from "./ResearchShell";

/*
 * 灵感库里各处共用的小块：一张卡片、右边的详情、标签、出处那一行、缩略图。
 * 整页（InspirationPanel）和「记一笔」小窗（InspirationCapture）都从这里拿。
 */

export type Translate = (key: string, options?: Record<string, unknown>) => string;

export function useInspirationText(): Translate {
  const { t } = useTranslation("research");
  return useCallback(
    (key, options) => t(`inspiration.${key}`, { ...options, interpolation: { escapeValue: false } }),
    [t],
  );
}

/** 错误代码换成给人看的话：灵感库自己的和存图那边（nodeRecord.*）的都有文案，别的原样给 */
export function inspirationErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const [, group, key] = /^(inspiration|nodeRecord)\.(\w+)$/.exec(message) ?? [];
  return key && i18next.exists(`${group}.errors.${key}`, { ns: "research" })
    ? i18next.t(`${group}.errors.${key}`, { ns: "research" })
    : message;
}

export const showInspirationError = (error: unknown) => void toast.error(inspirationErrorText(error));

export function useProjectRoot() {
  const [root, setRoot] = useState(() => ResearchFolder.getRoot());
  // 设置代理先通知监听者再写回属性，回调内重读 getRoot() 会得到上一个项目。
  useEffect(() => Settings.watch("researchFolderPath", setRoot), []);
  return root;
}

/** 读这个项目的灵感库；这里或别处改了、切回窗口时重读 */
export function useInspirations(root: string) {
  const [items, setItems] = useState<Inspiration[] | null>(null);
  const [error, setError] = useState("");
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    let stopped = false;
    loadInspirations(root).then(
      (value) => {
        if (stopped) return;
        setItems(value);
        setError("");
      },
      (cause: unknown) => {
        if (stopped) return;
        setItems(null);
        setError(inspirationErrorText(cause));
      },
    );
    return () => {
      stopped = true;
    };
  }, [root, refresh]);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ root?: string }>).detail;
      if (!detail?.root || detail.root === root) reload();
    };
    window.addEventListener(INSPIRATION_CHANGED_EVENT, changed);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(INSPIRATION_CHANGED_EVENT, changed);
      window.removeEventListener("focus", reload);
    };
  }, [root, reload]);
  return { items, error };
}

export const KIND_ICONS = { idea: Lightbulb, question: HelpCircle, todo: ListTodo } as const;

/** 卡片左上角：想法、疑问是带浅底的图标，待办是勾选框 */
export function KindMark({ item, root, className }: { item: Inspiration; root: string; className?: string }) {
  const t = useInspirationText();
  if (item.kind === "todo")
    return (
      <button
        type="button"
        role="checkbox"
        aria-checked={item.done}
        aria-label={t(item.done ? "markUndone" : "markDone")}
        title={t(item.done ? "markUndone" : "markDone")}
        className={cn(
          "border-foreground/50 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border-[1.5px]",
          item.done && "bg-foreground text-background",
          className,
        )}
        onClick={(event) => {
          event.stopPropagation();
          void updateInspiration(root, item.id, { done: !item.done }).catch(showInspirationError);
        }}
      >
        {item.done && <Check className="size-3" strokeWidth={3} />}
      </button>
    );
  const Icon = KIND_ICONS[item.kind];
  return (
    <span
      className={cn(
        "bg-foreground/[0.05] text-muted-foreground flex size-5 shrink-0 items-center justify-center rounded-md",
        className,
      )}
      aria-label={t(`kinds.${item.kind}`)}
      title={t(`kinds.${item.kind}`)}
    >
      <Icon className="size-3.5" />
    </span>
  );
}

export function TagChip({
  tag,
  active,
  onClick,
  onRemove,
}: {
  tag: string;
  active?: boolean;
  onClick?: () => void;
  onRemove?: () => void;
}) {
  const t = useInspirationText();
  return (
    <span
      className={cn(
        "inline-flex h-5 max-w-full items-center gap-0.5 rounded-md px-1.5 text-[11.5px] leading-5 whitespace-nowrap",
        active
          ? "bg-foreground/10 text-foreground font-medium"
          : "bg-foreground/[0.05] text-muted-foreground hover:text-foreground",
      )}
    >
      {onClick ? (
        <button
          type="button"
          className="min-w-0 cursor-pointer truncate"
          title={t("filterByTag", { tag })}
          onClick={(event) => {
            event.stopPropagation();
            onClick();
          }}
        >
          {tag}
        </button>
      ) : (
        <span className="min-w-0 truncate">{tag}</span>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={t("removeTag", { tag })}
          className="-mr-0.5 cursor-pointer opacity-60 hover:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3" />
        </button>
      )}
    </span>
  );
}

const FORUM_SITES = new Set([
  "zhihu",
  "xiaohongshu",
  "weibo",
  "x",
  "reddit",
  "v2ex",
  "hackerNews",
  "stackOverflow",
  "github",
  "wechat",
]);

export function SourceIcon({ source, className }: { source: InspirationSource; className?: string }) {
  const site = source.kind === "web" ? describeLink(source.ref)?.site : undefined;
  const Icon =
    source.kind === "pdf"
      ? FileText
      : source.kind === "markdown"
        ? NotebookPen
        : source.kind === "board"
          ? LayoutDashboard
          : source.kind === "video"
            ? CirclePlay
            : source.kind === "ai"
              ? Sparkles
              : source.kind === "other"
                ? MessageCircle
                : site && FORUM_SITES.has(site)
                  ? MessagesSquare
                  : site === "arxiv" || site === "doi" || site === "openreview"
                    ? FileText
                    : Globe;
  return <Icon className={cn("size-3.5 shrink-0", className)} />;
}

/** 只接受文件路径。浏览器捕获到的 file: 地址应先转换成路径，不能当作相对路径拼进项目目录。 */
function pdfOrigin(source?: InspirationSource) {
  if (source?.kind !== "pdf" || fileKindOf(source.ref) !== "pdf") return;
  if (/^[a-z][a-z\d+.-]*:/i.test(source.ref) && !/^[a-z]:[\\/]/i.test(source.ref)) return;
  return source;
}

/** 文件交给内置阅读器，网页和视频交给系统浏览器。 */
export async function openInspirationSource(source: InspirationSource, image?: InspirationImage): Promise<void> {
  if (source.kind === "web" || source.kind === "video") {
    const href = urlAtTime(source.ref, source.time);
    if (!parseWebUrl(href)) throw new Error("inspiration.badLink");
    await shellOpen(href);
    return;
  }
  if (!source.ref) return;
  if (source.kind === "pdf" && !pdfOrigin(source)) throw new Error("inspiration.badSource");
  const path = ResearchFolder.toAbsolute(source.ref);
  if (source.kind === "board") {
    const { onOpenFile } = await import("@/core/service/GlobalMenu");
    await onOpenFile(URI.file(path), "Inspiration");
    return;
  }
  // 出处是从灵感库文件里读的：核对它真是 PDF 或笔记再打开，别的文件交给系统打开就等于运行它
  const kind = fileKindOf(path);
  if (kind !== source.kind || (kind !== "pdf" && kind !== "markdown")) throw new Error("inspiration.badSource");
  const { openDocumentFile } = await import("./DocumentTab");
  if (source.kind === "pdf" && source.page === undefined && image) {
    const { screenshotAnchors } = await import("./PdfScreenshot");
    const pdfScreenshot = screenshotAnchors(source, image);
    if (pdfScreenshot) {
      await openDocumentFile(path, { pdfScreenshot });
      return;
    }
  }
  await openDocumentFile(
    path,
    source.kind === "pdf" && source.page ? { pdf: { page: source.page, box: source.box } } : undefined,
  );
}

export function withVideoTime(source: InspirationSource, time?: number): InspirationSource {
  const url = parseWebUrl(source.ref);
  if (!url || time !== undefined) return { ...source, time, ref: urlAtTime(source.ref, time) };
  // 从时间框清空时也要去掉原网址里的跳转秒数，保留分集和其他参数。
  const site = describeLink(url.href)?.site;
  if (site === "bilibili" || site === "youtube") url.searchParams.delete("t");
  if (site === "youtube") url.searchParams.delete("start");
  if (site === "vimeo") {
    const fragment = new URLSearchParams(url.hash.slice(1));
    fragment.delete("t");
    url.hash = fragment.toString();
  }
  return { ...source, time, ref: url.href };
}

export async function openWebLink(url: string): Promise<void> {
  const href = parseWebUrl(url)?.href;
  if (!href) throw new Error("inspiration.badLink");
  await shellOpen(href);
}

/** arXiv、DOI 链接：打开文献库，把链接填进「按编号添加」，用户确认了才联网去查 */
export async function addLinkToLibrary(url: string): Promise<void> {
  const { openLibraryTab } = await import("./LibraryTab");
  openLibraryTab({ addById: url });
}

function webOrigin(source?: InspirationSource) {
  return (source?.kind === "web" || source?.kind === "video") && parseWebUrl(source.ref) ? source : undefined;
}

function OpenSourceButton({
  source,
  image,
  className,
  children,
}: {
  source: InspirationSource;
  image?: InspirationImage;
  className: string;
  children: ReactNode;
}) {
  const t = useInspirationText();
  const title =
    source.kind === "video" && source.time !== undefined
      ? t("playFrom", { time: formatVideoTime(source.time) })
      : t("openSource");
  return (
    <button
      type="button"
      className={className}
      title={title}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => {
        event.stopPropagation();
        void openInspirationSource(source, image).catch(showInspirationError);
      }}
    >
      {children}
    </button>
  );
}

/** 网页、视频和 PDF 标题直接打开，左侧图标仍可筛选。 */
export function SourceStrip({
  source,
  image,
  previewTitle,
  onFilter,
  onRemove,
  trailing,
  hidePage,
}: {
  source: InspirationSource;
  image?: InspirationImage;
  /** 联网取到的网页、视频标题：出处自己没写标题时显示它，网站名挪到后面 */
  previewTitle?: string;
  onFilter?: () => void;
  onRemove?: () => void;
  trailing?: ReactNode;
  /** 页码由 trailing 里的小格子显示和修改，这里不再写一遍（打开时照样翻到那一页） */
  hidePage?: boolean;
}) {
  const t = useInspirationText();
  const shown = source.title || !previewTitle ? source : { ...source, title: previewTitle };
  const summary = describeSource(hidePage ? { ...shown, page: undefined } : shown, t);
  const filterByName = source.kind === "markdown" || source.kind === "board";
  const openByName = !!summary.href || !!pdfOrigin(source);
  const icon = <SourceIcon source={source} />;
  const label = (
    <>
      {/* 名字和后面的说明都可能很长（文件名、网页标题）：放不下就各自省略，不压到后面的页码和按钮上 */}
      <b className="text-foreground min-w-0 truncate font-medium" title={summary.name}>
        {summary.name}
      </b>
      {summary.detail && (
        <span className="min-w-0 truncate" title={summary.detail}>
          {summary.detail}
        </span>
      )}
    </>
  );
  return (
    <div className="bg-muted/70 text-muted-foreground flex h-6 min-w-0 items-center gap-1.5 rounded-[6px] px-2 text-[12px]">
      {onFilter ? (
        <button
          type="button"
          className={cn(
            "flex cursor-pointer items-center gap-1.5 text-left",
            filterByName ? "min-w-0 flex-1" : "shrink-0",
          )}
          title={t("filterBySource")}
          onClick={(event) => {
            event.stopPropagation();
            onFilter();
          }}
        >
          {icon}
          {filterByName && label}
        </button>
      ) : (
        icon
      )}
      {openByName ? (
        <OpenSourceButton
          source={source}
          image={image}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 text-left hover:underline"
        >
          {label}
        </OpenSourceButton>
      ) : (
        !(filterByName && onFilter) && <span className="flex min-w-0 flex-1 items-center gap-1.5">{label}</span>
      )}
      {trailing}
      {(openByName || (filterByName && source.ref)) && (
        <OpenSourceButton
          source={source}
          image={image}
          className="text-foreground flex shrink-0 cursor-pointer items-center gap-0.5 font-medium tabular-nums hover:underline"
        >
          {summary.time}
          {(openByName || !summary.time) && <ExternalLink className="size-3" />}
        </OpenSourceButton>
      )}
      {onRemove && (
        <button
          type="button"
          aria-label={t("removeSource")}
          className="shrink-0 cursor-pointer opacity-60 hover:opacity-100"
          onClick={(event) => {
            event.stopPropagation();
            onRemove();
          }}
        >
          <X className="size-3" />
        </button>
      )}
    </div>
  );
}

// 缩略图按「项目、路径、尺寸」记住：图片名是内容的指纹，同一个名字内容不会变
const previews = new Map<string, Promise<string>>();
// 已经读好的直接拿来显示：拖动排序时卡片换到别的列会重新挂上，不这样图会闪一下
const loadedPreviews = new Map<string, string>();

export function useImagePreview(root: string, path: string, maxSide = 640) {
  const [state, setState] = useState<{ url: string; error: string }>(() => ({
    url: loadedPreviews.get(`${root}\n${path}\n${maxSide}`) ?? "",
    error: "",
  }));
  useEffect(() => {
    let stopped = false;
    const key = `${root}\n${path}\n${maxSide}`;
    let task = previews.get(key);
    if (!task) {
      task = loadProjectImagePreview(root, path, maxSide);
      previews.set(key, task);
      task.then(
        (url) => loadedPreviews.set(key, url),
        // 没读成的不记，下次再试
        () => previews.delete(key),
      );
    }
    task.then(
      (url) => !stopped && setState({ url, error: "" }),
      (cause: unknown) => !stopped && setState({ url: "", error: inspirationErrorText(cause) }),
    );
    return () => {
      stopped = true;
    };
  }, [root, path, maxSide]);
  return state;
}

export function ImageThumb({
  root,
  image,
  className,
  onClick,
  children,
}: {
  root: string;
  image: InspirationImage;
  className?: string;
  onClick?: () => void;
  children?: ReactNode;
}) {
  const { url, error } = useImagePreview(root, image.path);
  return (
    <div
      className={cn("bg-muted relative overflow-hidden rounded-[6px] border", onClick && "cursor-zoom-in", className)}
      onClick={
        onClick &&
        ((event) => {
          event.stopPropagation();
          onClick();
        })
      }
    >
      {url ? (
        <img src={url} alt={image.alt || image.ocr} draggable={false} className="size-full object-contain" />
      ) : (
        error && (
          <div className="text-muted-foreground flex size-full items-center justify-center" title={error}>
            <ImageOff className="size-4" />
          </div>
        )
      )}
      {children}
    </div>
  );
}

/** 网页、视频链接的标题和封面，还在取、取不到（带原因）也在里面；不是网页链接时是 undefined */
export function useLinkPreview(root: string, url: string | undefined): LinkPreviewState | undefined {
  const [state, setState] = useState(() => (url ? linkPreviewState(root, url) : undefined));
  useEffect(() => {
    if (!url) {
      setState(undefined);
      return;
    }
    let stopped = false;
    // 点了重试、或者别的卡片取到了同一个链接：跟着换
    const refresh = () => !stopped && setState(linkPreviewState(root, url));
    window.addEventListener(LINK_PREVIEW_EVENT, refresh);
    refresh();
    void loadLinkPreview(root, url).then((found) => !stopped && setState(found));
    return () => {
      stopped = true;
      window.removeEventListener(LINK_PREVIEW_EVENT, refresh);
    };
  }, [root, url]);
  return state;
}

export const readyPreview = (state: LinkPreviewState | undefined): LinkPreview | undefined =>
  state?.status === "ready" ? state.preview : undefined;

function previewReason(t: Translate, failure: LinkPreviewFailure): string {
  return failure.code === "failed"
    ? inspirationErrorText(new Error(failure.message))
    : t(`previewReasons.${failure.code}`, { status: failure.status });
}

/**
 * 链接还没有封面时占住封面的位置：网站图标、标题（没有就是网址）；
 * 正在取写「正在取」，取不到写原因（鼠标停上去看插件报的原话），能点重试
 */
function LinkTile({
  root,
  url,
  source,
  state,
  className,
  onOpen,
}: {
  root: string;
  url: string;
  source?: InspirationSource;
  state: LinkPreviewState | undefined;
  className?: string;
  onOpen: () => void;
}) {
  const t = useInspirationText();
  const info = describeLink(url);
  const title = readyPreview(state)?.title;
  const failure =
    state?.status === "failed" ? state.failure : state?.status === "ready" ? state.coverFailure : undefined;
  const reason =
    failure && t(state?.status === "failed" ? "previewFailed" : "coverFailed", { reason: previewReason(t, failure) });
  const address = info ? `${new URL(info.url).hostname.replace(/^www\./, "")}${new URL(info.url).pathname}` : url;
  return (
    <div
      className={cn(
        "bg-muted/60 text-muted-foreground flex min-h-0 flex-col justify-between gap-1 overflow-hidden rounded-[6px] border p-2.5",
        className,
      )}
    >
      <button
        type="button"
        className="flex min-h-0 min-w-0 cursor-pointer flex-col items-start gap-1 text-left"
        title={url}
        onClick={(event) => {
          event.stopPropagation();
          onOpen();
        }}
      >
        {source ? <SourceIcon source={source} className="size-5" /> : <Globe className="size-5 shrink-0" />}
        {title && <span className="text-foreground/85 line-clamp-2 text-[12.5px] font-medium">{title}</span>}
        <span className="max-w-full truncate text-[11.5px]">{address}</span>
      </button>
      {state?.status === "loading" && <span className="text-[11.5px]">{t("previewLoading")}</span>}
      {failure && reason && (
        <span
          className="flex min-w-0 shrink-0 items-start gap-1.5 text-[11.5px] leading-[1.35]"
          title={failure.message ? `${reason}\n${failure.message}` : reason}
        >
          <ImageOff className="mt-px size-3.5 shrink-0" />
          <span className="line-clamp-2 min-w-0 flex-1">{reason}</span>
          {failure.code !== "noCover" && failure.code !== "blocked" && (
            <button
              type="button"
              className="text-foreground shrink-0 cursor-pointer font-medium hover:underline"
              onClick={(event) => {
                event.stopPropagation();
                void loadLinkPreview(root, url, undefined, { retry: true });
              }}
            >
              {t("previewRetry")}
            </button>
          )}
        </span>
      )}
    </div>
  );
}

/** 链接的封面：点了打开链接（视频从记下的时间点开始），不是看大图 */
export function LinkCover({
  root,
  preview,
  video,
  className,
  onOpen,
}: {
  root: string;
  preview: LinkPreview & { image: NonNullable<LinkPreview["image"]> };
  /** 视频：左下角显示时间点（没有时间点就只有播放图标） */
  video?: { time?: number };
  className?: string;
  onOpen: () => void;
}) {
  const t = useInspirationText();
  const { url, error } = useImagePreview(root, preview.image.path);
  return (
    <button
      type="button"
      title={preview.title || t("openSource")}
      className={cn("bg-muted relative block cursor-pointer overflow-hidden rounded-[6px] border", className)}
      onClick={(event) => {
        event.stopPropagation();
        onOpen();
      }}
    >
      {url ? (
        <img src={url} alt={preview.title} draggable={false} className="size-full object-cover" />
      ) : (
        error && (
          <span className="text-muted-foreground flex size-full items-center justify-center" title={error}>
            <ImageOff className="size-4" />
          </span>
        )
      )}
      {video && (
        <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/65 px-1.5 text-[11.5px] text-white tabular-nums">
          <CirclePlay className="size-3" />
          {video.time !== undefined && formatVideoTime(video.time)}
        </span>
      )}
    </button>
  );
}

/** 点缩略图看大图，左右键翻页，Esc 关 */
export function ImageViewer({
  root,
  images,
  cardSource,
  start,
  onClose,
}: {
  root: string;
  images: InspirationImage[];
  cardSource?: InspirationSource;
  start: number;
  onClose: () => void;
}) {
  const t = useInspirationText();
  const [index, setIndex] = useState(start);
  const image = images[Math.min(index, images.length - 1)];
  const source = image?.source ?? (images.length === 1 ? cardSource : undefined);
  const { url, error } = useImagePreview(root, image?.path ?? "", 2400);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
      else if (event.key === "ArrowLeft") setIndex((value) => Math.max(0, value - 1));
      else if (event.key === "ArrowRight") setIndex((value) => Math.min(images.length - 1, value + 1));
      else return;
      event.preventDefault();
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [images.length, onClose]);
  if (!image) return null;
  return createPortal(
    <div
      role="dialog"
      aria-label={t("imageViewer")}
      className="fixed inset-0 z-[9998] flex items-center justify-center bg-black/80 p-10"
      onClick={onClose}
    >
      {url ? (
        <img src={url} alt={image.alt} className="max-h-full max-w-full rounded-md object-contain shadow-2xl" />
      ) : (
        <p className="text-sm text-white/80">{error}</p>
      )}
      {source && (
        <div
          className="bg-background absolute top-2 max-w-[90%] rounded-md"
          onClick={(event) => event.stopPropagation()}
        >
          <SourceStrip source={source} image={image} />
        </div>
      )}
      {images.length > 1 && (
        <>
          <button
            type="button"
            aria-label={t("previousImage")}
            className="absolute left-4 cursor-pointer rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            onClick={(event) => {
              event.stopPropagation();
              setIndex((value) => Math.max(0, value - 1));
            }}
          >
            <ChevronLeft className="size-5" />
          </button>
          <button
            type="button"
            aria-label={t("nextImage")}
            className="absolute right-4 cursor-pointer rounded-full bg-white/10 p-2 text-white hover:bg-white/20"
            onClick={(event) => {
              event.stopPropagation();
              setIndex((value) => Math.min(images.length - 1, value + 1));
            }}
          >
            <ChevronRight className="size-5" />
          </button>
          <span className="absolute bottom-4 text-xs text-white/70 tabular-nums">
            {index + 1} / {images.length}
          </span>
        </>
      )}
    </div>,
    document.body,
  );
}

/** 卡片上的「问 AI」：正文、原文、标签、出处整理成引用，填进 AI 窗口的输入框 */
export function askAiAboutInspiration(item: Inspiration, t: Translate) {
  const lines = item.text ? item.text.split(/\r?\n/) : [];
  if (item.source?.quote) lines.push("", ...item.source.quote.split(/\r?\n/).map((line) => `「${line}」`));
  if (item.tags.length) lines.push(`${t("board.tags")}${item.tags.map((tag) => `#${tag}`).join(" ")}`);
  const cite = (source: InspirationSource) => {
    const summary = describeSource(source, t);
    const caption = [summary.name, summary.detail, summary.time].filter(Boolean).join(" · ");
    return t("board.source") + caption + (summary.href ? " " + summary.href : "");
  };
  const primary = item.source && cite(item.source);
  if (primary) lines.push(primary);
  for (const [index, image] of item.images.entries()) {
    const text = plainEvidence(image.ocr || image.alt || "");
    const origin = image.source && cite(image.source);
    if (!text && (!origin || origin === primary)) continue;
    lines.push("", t("imageNumber", { n: index + 1 }));
    if (text) lines.push(t("imageOcr") + " · " + text.slice(0, 1600));
    if (origin && origin !== primary) lines.push(origin);
  }
  for (const link of item.links) lines.push(`${link.title ? `${link.title} ` : ""}${link.url}`);
  askAiAboutQuote(lines);
}

// 界面语言代码 zh_CN 这种不是合法的语言标签，直接交给 toLocaleString 会抛 RangeError，整个程序跳到出错页
const DATE_LOCALES = new Map([
  ["zh_CN", "zh-CN"],
  ["zh_TW", "zh-TW"],
  ["zh_TWC", "zh-TW"],
  ["en", "en"],
  ["id", "id"],
]);

/** 格式化日期、时间用的语言标签；认不出的界面语言按系统语言排 */
export const dateLocale = (language = i18next.language): string | undefined => DATE_LOCALES.get(language);

/** 卡片右上角：今天记的写几点，更早的写哪天（不是今年的带上年份） */
export function cardTime(iso: string, now = new Date()): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  if (date.toDateString() === now.toDateString())
    return date.toLocaleTimeString(dateLocale(), { hour: "2-digit", minute: "2-digit" });
  return date.toLocaleDateString(dateLocale(), {
    month: "short",
    day: "numeric",
    ...(date.getFullYear() !== now.getFullYear() && { year: "numeric" }),
  });
}

const fullTime = (iso: string) => {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(dateLocale());
};

/** 卡片右上角的「…」和右键菜单 */
function CardMenu({
  item,
  root,
  open,
  onOpenChange,
  onEdit,
}: {
  item: Inspiration;
  root: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onEdit: () => void;
}) {
  const t = useInspirationText();
  const archived = inspirationStatus(item) === "archived";
  const remove = async () => {
    const confirmed = await Dialog.confirm(
      t("deleteTitle"),
      t("deleteHint", { text: (item.text || item.source?.title || "").slice(0, 80) }),
      { destructive: true },
    );
    if (confirmed) await removeInspiration(root, item.id);
  };
  const change = (patch: InspirationPatch) => void updateInspiration(root, item.id, patch).catch(showInspirationError);
  return (
    <DropdownMenu open={open} onOpenChange={onOpenChange}>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={t("more")} className="size-6 rounded-[5px] [&_svg]:size-3.5">
          <MoreHorizontal />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-44" onClick={(event) => event.stopPropagation()}>
        <DropdownMenuItem onSelect={onEdit}>
          <NotebookPen />
          {t("openDetail")}
        </DropdownMenuItem>
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Shapes />
            {t("changeKind")}
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent>
            <DropdownMenuRadioGroup
              value={item.kind}
              onValueChange={(kind) => change({ kind: kind as InspirationKind })}
            >
              {INSPIRATION_KINDS.map((kind) => (
                <DropdownMenuRadioItem key={kind} value={kind}>
                  {t(`kinds.${kind}`)}
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>
        <BoardSubMenu
          label={t("toBoard")}
          onPick={(board) => void sendInspirationToBoard(root, item, board).catch(showInspirationError)}
        />
        {archived ? (
          // 勾完的待办是按日子自动归档的，取消勾选才回得来
          <DropdownMenuItem onSelect={() => change(item.archivedAt ? { archived: false } : { done: false })}>
            <ArchiveRestore />
            {t("unarchive")}
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem onSelect={() => change({ archived: true })}>
            <Archive />
            {t("archive")}
          </DropdownMenuItem>
        )}
        {item.placed.length > 0 && (
          <DropdownMenuItem onSelect={() => void clearInspirationPlaced(root, item.id).catch(showInspirationError)}>
            <Undo2 />
            {t("unplace")}
          </DropdownMenuItem>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem variant="destructive" onSelect={() => void remove().catch(showInspirationError)}>
          <Trash2 />
          {t("delete")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

export function InspirationCardView({
  item,
  root,
  selected,
  list,
  starred,
  onToggleStar,
  activeTags,
  onSelect,
  onPointerDown,
  onTagClick,
  onSourceFilter,
}: {
  item: Inspiration;
  root: string;
  selected: boolean;
  list: boolean;
  starred: boolean;
  onToggleStar: (id: string) => void;
  activeTags: string[];
  onSelect: (id: string) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>, item: Inspiration) => void;
  onTagClick: (tag: string) => void;
  onSourceFilter: (source: InspirationSource) => void;
}) {
  const t = useInspirationText();
  const [menuOpen, setMenuOpen] = useState(false);
  const [viewing, setViewing] = useState<number | null>(null);
  const [first, ...rest] = item.text.split(/\r?\n/);
  const body = rest.join("\n").trim();
  const firstSource = item.images[0]?.source ?? (item.images.length === 1 ? item.source : undefined);
  const displayedSource = item.source ?? item.images.find((image) => image.source)?.source;
  const video = firstSource?.kind === "video" ? firstSource.time : undefined;
  const placed = item.placed.at(-1);
  const status = inspirationStatus(item);
  // 封面：出处是网页、视频就用它的，不然用第一个相关链接的；卡片上有自己的图时不显示
  const webSource = webOrigin(item.source);
  const origin = item.images[0]?.source?.title ? item.images[0].source : item.source;
  const headingSource = item.text.trim() || item.insight?.title ? undefined : (webOrigin(origin) ?? pdfOrigin(origin));
  const previewUrl = item.images.length ? undefined : webSource?.ref || item.links[0]?.url;
  const previewState = useLinkPreview(root, previewUrl);
  const preview = readyPreview(previewState);
  const cover = !item.images.length && preview?.image ? { ...preview, image: preview.image } : undefined;
  const openCover = () =>
    void (webSource ? openInspirationSource(webSource) : openWebLink(previewUrl ?? "")).catch(showInspirationError);
  // 中间放图的地方：自己的图、链接封面，或者封面的占位；都没有时文字多显示几行
  const media = item.images.length > 0 || (!!previewUrl && !!previewState);

  return (
    <div
      data-inspiration-card={item.id}
      tabIndex={0}
      aria-selected={selected}
      className={cn(
        // 每张卡一样高：图片、封面占中间剩下的地方，文字按行数截断，出处和标签贴在底下
        "group bg-card relative flex min-w-0 cursor-grab flex-col gap-1.5 rounded-xl border px-3.5 pt-2.5 pb-3 text-[13px] outline-none select-none",
        !list && "h-[248px]",
        "hover:border-foreground/20 focus-visible:ring-foreground/30 transition-shadow hover:shadow-[0_3px_10px_rgb(0_0_0/0.05)] focus-visible:ring-2",
        selected && "border-foreground/40 ring-foreground/10 ring-2",
        item.done && "opacity-60",
      )}
      onPointerDown={(event) => onPointerDown(event, item)}
      // 卡片自己拖（指针事件），浏览器原生的拖链接、拖图会抢走指针
      onDragStart={(event) => event.preventDefault()}
      onClick={() => onSelect(item.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && event.target === event.currentTarget) onSelect(item.id);
      }}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <div className="text-muted-foreground flex h-6 shrink-0 items-center gap-1.5 text-xs">
        <KindMark item={item} root={root} />
        <span className="truncate">{t(`kinds.${item.kind}`)}</span>
        <span className="ml-auto shrink-0 tabular-nums group-focus-within:invisible group-hover:invisible">
          {cardTime(item.createdAt)}
        </span>
        <button
          type="button"
          aria-label={t(starred ? "unstar" : "star")}
          title={t(starred ? "unstar" : "star")}
          aria-pressed={starred}
          className="hover:bg-foreground/[0.06] hover:text-foreground flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-md"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            onToggleStar(item.id);
          }}
        >
          <Star className={cn("size-3.5", starred && "text-foreground fill-current")} />
        </button>
      </div>
      <div
        className={cn(
          "flex min-h-0 min-w-0 flex-col overflow-hidden",
          !list && "flex-1",
          list && media && "min-h-16 pr-28",
        )}
      >
        <div className="flex min-w-0 shrink-0 items-start gap-2">
          <p
            className={cn(
              "min-w-0 flex-1 text-sm leading-[1.45] font-semibold break-words",
              media || list ? "line-clamp-1" : "line-clamp-2",
              !first && "text-muted-foreground font-normal",
              item.done && "line-through",
            )}
          >
            {headingSource?.title ? (
              <OpenSourceButton
                source={headingSource}
                image={item.images.length === 1 ? item.images[0] : undefined}
                className="max-w-full cursor-pointer truncate text-left hover:underline"
              >
                {inspirationCaption(item)}
              </OpenSourceButton>
            ) : (
              first.trim() || inspirationCaption(item) || t(item.images.length ? "imageNote" : "untitled")
            )}
          </p>
        </div>
        {body && (!media || list) && (
          <p
            className={cn(
              "text-foreground/75 mt-0.5 shrink-0 text-[12.5px] break-words whitespace-pre-wrap",
              list || item.source?.quote ? "line-clamp-1" : item.source ? "line-clamp-3" : "line-clamp-5",
            )}
          >
            {body}
          </p>
        )}
        {item.source?.quote && (!media || list) && (
          <p
            className={cn(
              "border-border text-muted-foreground mt-2 shrink-0 border-l-2 pl-2 text-[12.5px]",
              list ? "line-clamp-1" : "line-clamp-2",
            )}
          >
            {item.source.quote}
          </p>
        )}
        {item.images.length > 0 ? (
          <ImageThumb
            root={root}
            image={item.images[0]}
            className={list ? "absolute top-10 right-3.5 h-16 w-24" : "mt-2 min-h-0 w-full flex-1"}
            onClick={() => setViewing(0)}
          >
            {video !== undefined && (
              <span className="absolute bottom-1.5 left-1.5 flex items-center gap-1 rounded bg-black/65 px-1.5 text-[11.5px] text-white tabular-nums">
                <CirclePlay className="size-3" />
                {formatVideoTime(video)}
              </span>
            )}
            {item.images.length > 1 && (
              <span className="absolute right-1.5 bottom-1.5 rounded bg-black/65 px-1.5 text-[11.5px] text-white">
                +{item.images.length - 1}
              </span>
            )}
          </ImageThumb>
        ) : cover ? (
          <LinkCover
            root={root}
            preview={cover}
            video={webSource?.kind === "video" ? { time: webSource.time } : undefined}
            className={list ? "absolute top-10 right-3.5 h-16 w-24" : "mt-2 min-h-0 w-full flex-1"}
            onOpen={openCover}
          />
        ) : media && previewUrl ? (
          <LinkTile
            root={root}
            url={previewUrl}
            source={webSource}
            state={previewState}
            className={list ? "absolute top-10 right-3.5 h-16 w-24" : "mt-2 min-h-0 w-full flex-1"}
            onOpen={openCover}
          />
        ) : (
          <div className="flex-1" />
        )}
        {displayedSource && (
          <div className="mt-2 shrink-0">
            <SourceStrip
              source={displayedSource}
              image={item.images.length === 1 ? item.images[0] : undefined}
              previewTitle={webSource ? preview?.title : undefined}
              onFilter={() => onSourceFilter(displayedSource)}
            />
          </div>
        )}
        {(item.tags.length > 0 || item.links.length > 0) && (
          <div className="mt-2 flex shrink-0 items-center gap-1 overflow-hidden">
            {item.tags.map((tag) => (
              <TagChip key={tag} tag={tag} active={activeTags.includes(tag)} onClick={() => onTagClick(tag)} />
            ))}
            {item.links.length > 0 && (
              <span className="text-muted-foreground shrink-0 text-[12px]">
                {t("linkCount", { n: item.links.length })}
              </span>
            )}
          </div>
        )}
        {status === "placed" && placed && (
          <button
            type="button"
            className="text-muted-foreground hover:text-foreground mt-2 flex max-w-full shrink-0 cursor-pointer items-center gap-1 text-[12px] hover:underline"
            title={t("revealPlaced")}
            onClick={(event) => {
              event.stopPropagation();
              void revealPlacedInspiration(root, item, placed).catch(showInspirationError);
            }}
          >
            <LayoutDashboard className="size-3.5 shrink-0" />
            <span className="truncate">{t("placedOn", { board: placed.board })}</span>
          </button>
        )}
      </div>
      <div
        className={cn(
          "bg-card absolute top-[7px] right-11 z-10 hidden items-center gap-px rounded-lg border p-0.5 shadow-sm group-focus-within:flex group-hover:flex",
          menuOpen && "flex",
        )}
        onPointerDown={(event) => event.stopPropagation()}
        onClick={(event) => event.stopPropagation()}
      >
        <BoardMenu onPick={(board) => void sendInspirationToBoard(root, item, board).catch(showInspirationError)}>
          <Button
            variant="ghost"
            size="icon"
            aria-label={t("toBoard")}
            title={t("toBoard")}
            className="size-6 rounded-[5px] [&_svg]:size-3.5"
          >
            <LayoutDashboard />
          </Button>
        </BoardMenu>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("askAi")}
          title={t("askAi")}
          className="size-6 rounded-[5px] [&_svg]:size-3.5"
          onClick={() => askAiAboutInspiration(item, t)}
        >
          <Bot />
        </Button>
        <CardMenu item={item} root={root} open={menuOpen} onOpenChange={setMenuOpen} onEdit={() => onSelect(item.id)} />
      </div>
      {viewing !== null && (
        <ImageViewer
          root={root}
          images={item.images}
          cardSource={item.source}
          start={viewing}
          onClose={() => setViewing(null)}
        />
      )}
    </div>
  );
}

/** 一段可以改的字：失焦或回车（多行时 Ctrl/Cmd+回车）就存，Esc 还原 */
function EditableText({
  value,
  label,
  placeholder,
  multiline,
  onSave,
  className,
}: {
  value: string;
  label: string;
  placeholder?: string;
  multiline?: boolean;
  onSave: (value: string) => void;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setDraft(value), [value]);
  // 输入框高度跟着字数长
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [draft]);
  const save = () => {
    if (draft.trim() !== value.trim()) onSave(draft);
  };
  return (
    <Textarea
      ref={field}
      value={draft}
      rows={1}
      aria-label={label}
      placeholder={placeholder}
      className={cn("min-h-8 resize-none px-2 py-1.5 text-[13px] select-text md:text-[13px]", className)}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={save}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          setDraft(value);
          event.currentTarget.blur();
        } else if (event.key === "Enter" && (!multiline ? !event.shiftKey : event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          event.currentTarget.blur();
        }
      }}
    />
  );
}

/**
 * 详情里的正文：字大、行距松，没有边框，点进去直接改。失焦或 Ctrl/Cmd+回车就存，Esc 还原。
 * 高度跟着字数走：字少就矮，下面的标签、出处紧跟着；字多了最高占到窗口高度的六成左右，再多就在这一块里上下滚。
 * 做法是后面垫一份看不见的同样的字把格子撑开，输入框铺满格子。
 */
function DetailText({
  value,
  label,
  placeholder,
  onSave,
}: {
  value: string;
  label: string;
  placeholder: string;
  onSave: (value: string) => void;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  return (
    <div
      data-detail-text
      className="grid max-h-[58vh] min-h-[4.75rem] shrink-0 overflow-x-hidden overflow-y-auto px-4 pt-4 pb-3 text-[15px] leading-[1.75]"
    >
      <div aria-hidden className="invisible col-start-1 row-start-1 break-words whitespace-pre-wrap">
        {`${draft}\n`}
      </div>
      <textarea
        value={draft}
        aria-label={label}
        placeholder={placeholder}
        className="placeholder:text-muted-foreground col-start-1 row-start-1 size-full resize-none overflow-hidden bg-transparent break-words whitespace-pre-wrap outline-none select-text"
        onChange={(event) => setDraft(event.target.value)}
        onBlur={() => {
          if (draft.trim() !== value.trim()) onSave(draft);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setDraft(value);
            event.currentTarget.blur();
          } else if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            event.currentTarget.blur();
          }
        }}
      />
    </div>
  );
}

/** 出处那一行后面改页码的小格子：留空就是不记页码 */
export function PageField({ page, onChange }: { page?: number; onChange: (page: number | undefined) => void }) {
  const t = useInspirationText();
  return (
    <label className="flex shrink-0 items-center gap-1">
      {t("docPage")}
      <input
        key={page ?? "none"}
        inputMode="numeric"
        aria-label={t("docPage")}
        defaultValue={page ?? ""}
        className="bg-card text-foreground h-[18px] w-10 rounded-[4px] border px-1 text-center text-[12px] tabular-nums outline-none"
        onClick={(event) => event.stopPropagation()}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.nativeEvent.isComposing) {
            event.preventDefault();
            event.stopPropagation();
            event.currentTarget.blur();
          }
        }}
        onBlur={(event) => {
          const typed = Number(event.target.value.trim());
          const next = Number.isInteger(typed) && typed >= 1 && typed <= 100000 ? typed : undefined;
          // 填的不是页码：改回原来的，不悄悄把页码去掉
          if (event.target.value.trim() && next === undefined) event.target.value = page === undefined ? "" : `${page}`;
          else if (next !== page) onChange(next);
        }}
      />
    </label>
  );
}

/** 输入时下面弹出的已有标签，上下键挑、回车或 Tab 补全 */
export function TagSuggestions({
  tags,
  active,
  onPick,
}: {
  tags: string[];
  active: number;
  onPick: (tag: string) => void;
}) {
  if (!tags.length) return null;
  return (
    <div
      role="listbox"
      className="bg-popover text-popover-foreground absolute left-0 z-50 mt-1 max-h-56 min-w-44 overflow-y-auto rounded-md border p-1 text-[12.5px] shadow-md"
    >
      {tags.map((tag, index) => (
        <button
          key={tag}
          type="button"
          role="option"
          aria-selected={index === active}
          className={cn(
            "flex w-full cursor-pointer items-center gap-2 rounded-[4px] px-2 py-1 text-left",
            index === active && "bg-accent",
          )}
          // 按下时不让输入框失焦
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onPick(tag)}
        >
          <Hash className="text-muted-foreground size-3 shrink-0" />
          {tag}
        </button>
      ))}
    </div>
  );
}

export function matchTags(known: string[], query: string, exclude: string[] = []): string[] {
  const needle = query.toLowerCase();
  const skip = new Set(exclude.map((tag) => tag.toLowerCase()));
  return known
    .filter((tag) => !skip.has(tag.toLowerCase()) && tag.toLowerCase().includes(needle))
    .sort((a, b) => Number(!a.toLowerCase().startsWith(needle)) - Number(!b.toLowerCase().startsWith(needle)))
    .slice(0, 8);
}

/** 上下键、回车、Tab、Esc 在候选标签里挑；处理了就返回 true */
export function handleSuggestionKeys(
  event: ReactKeyboardEvent,
  count: number,
  active: number,
  setActive: (index: number) => void,
  pick: () => void,
  close: () => void,
): boolean {
  if (!count || event.nativeEvent.isComposing) return false;
  if (event.key === "ArrowDown") setActive((active + 1) % count);
  else if (event.key === "ArrowUp") setActive((active - 1 + count) % count);
  else if (event.key === "Enter" || event.key === "Tab") pick();
  else if (event.key === "Escape") close();
  else return false;
  event.preventDefault();
  event.stopPropagation();
  return true;
}

function TagEditor({ item, root, knownTags }: { item: Inspiration; root: string; knownTags: string[] }) {
  const t = useInspirationText();
  const [draft, setDraft] = useState("");
  const [active, setActive] = useState(0);
  const [focused, setFocused] = useState(false);
  const suggestions = focused && draft.trim() ? matchTags(knownTags, normalizeTag(draft), item.tags) : [];
  const save = (tags: string[]) => void updateInspiration(root, item.id, { tags }).catch(showInspirationError);
  const add = (raw: string) => {
    const tag = normalizeTag(raw);
    setDraft("");
    setActive(0);
    if (tag && !item.tags.some((own) => own.toLowerCase() === tag.toLowerCase())) save([...item.tags, tag]);
  };
  return (
    <div className="flex flex-wrap items-center gap-1">
      {item.tags.map((tag) => (
        <TagChip key={tag} tag={tag} onRemove={() => save(item.tags.filter((own) => own !== tag))} />
      ))}
      <div className="relative min-w-24 flex-1">
        <input
          value={draft}
          aria-label={t("addTag")}
          placeholder={t("addTagPlaceholder")}
          className="placeholder:text-muted-foreground h-6 w-full bg-transparent text-[12.5px] outline-none"
          onFocus={() => setFocused(true)}
          onBlur={() => {
            setFocused(false);
            if (draft.trim()) add(draft);
          }}
          onChange={(event) => {
            setDraft(event.target.value);
            setActive(0);
          }}
          onKeyDown={(event) => {
            if (
              handleSuggestionKeys(
                event,
                suggestions.length,
                active,
                setActive,
                () => add(suggestions[active]),
                () => setDraft(""),
              )
            )
              return;
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" || event.key === ",") {
              event.preventDefault();
              add(draft);
            } else if (event.key === "Backspace" && !draft && item.tags.length) save(item.tags.slice(0, -1));
          }}
        />
        <TagSuggestions tags={suggestions} active={active} onPick={add} />
      </div>
    </div>
  );
}

/** 详情下半截的一行：左边一个小标题，右边是内容。这些都是正文的附属，排得紧凑，不抢正文的地方 */
function DetailRow({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="flex min-w-0 items-start gap-2">
      <h3 className="text-muted-foreground w-11 shrink-0 truncate pt-[3px] text-[12px] leading-[18px]" title={hint}>
        {title}
      </h3>
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">{children}</div>
    </section>
  );
}

/** 出处的预览还在取、没取到时的一行字：取不到写原因（鼠标停上去看原话），能点重试。取到了就什么都不显示 */
function PreviewStatus({ root, url, state }: { root: string; url: string; state: LinkPreviewState | undefined }) {
  const t = useInspirationText();
  if (state?.status === "loading")
    return <span className="text-muted-foreground text-[11.5px]">{t("previewLoading")}</span>;
  const failure =
    state?.status === "failed" ? state.failure : state?.status === "ready" ? state.coverFailure : undefined;
  if (!failure) return null;
  const reason = t(state?.status === "failed" ? "previewFailed" : "coverFailed", {
    reason: previewReason(t, failure),
  });
  return (
    <span
      className="text-muted-foreground flex min-w-0 items-center gap-1.5 text-[11.5px]"
      title={failure.message ? `${reason}\n${failure.message}` : reason}
    >
      <ImageOff className="size-3.5 shrink-0" />
      <span className="min-w-0 truncate">{reason}</span>
      {failure.code !== "noCover" && failure.code !== "blocked" && (
        <button
          type="button"
          className="text-foreground shrink-0 cursor-pointer font-medium hover:underline"
          onClick={() => void loadLinkPreview(root, url, undefined, { retry: true })}
        >
          {t("previewRetry")}
        </button>
      )}
    </span>
  );
}

/** 右边的详情：全文、全部图片、出处、相关链接、上过哪些白板；改字、改标签都在这里 */
/** 详情里的一条相关链接：有封面就在前面放一张小图，没写标题时显示联网取到的标题 */
function RelatedLinkRow({ root, link, onRemove }: { root: string; link: InspirationLink; onRemove: () => void }) {
  const t = useInspirationText();
  const info = describeLink(link.url);
  const preview = readyPreview(useLinkPreview(root, link.url));
  const open = () => void openWebLink(link.url).catch(showInspirationError);
  const name = info ? [t(`sites.${siteKey(info)}`), info.detail].filter(Boolean).join(" · ") : link.url;
  const title = link.title || preview?.title;
  return (
    <div className="group/link flex min-w-0 items-center gap-1.5 text-[12.5px]">
      {preview?.image ? (
        <LinkCover
          root={root}
          preview={{ ...preview, image: preview.image }}
          className="h-8 w-12 shrink-0"
          onOpen={open}
        />
      ) : (
        <Globe className="text-muted-foreground size-3.5 shrink-0" />
      )}
      <button type="button" className="flex min-w-0 cursor-pointer flex-col text-left" title={link.url} onClick={open}>
        <span className="text-foreground truncate hover:underline">{title || name}</span>
        {title && <span className="text-muted-foreground truncate text-[11.5px]">{name}</span>}
      </button>
      {info?.paper && (
        <button
          type="button"
          className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer"
          title={t("addToLibrary")}
          onClick={() => void addLinkToLibrary(link.url).catch(showInspirationError)}
        >
          <Library className="size-3.5" />
        </button>
      )}
      <button
        type="button"
        aria-label={t("removeLink")}
        className="text-muted-foreground ml-auto hidden shrink-0 cursor-pointer group-hover/link:block"
        onClick={onRemove}
      >
        <X className="size-3.5" />
      </button>
    </div>
  );
}

function ImageAttribution({
  image,
  cardSource,
  single,
  onChange,
}: {
  image: InspirationImage;
  cardSource?: InspirationSource;
  single: boolean;
  onChange: (source?: InspirationSource) => void;
}) {
  const t = useInspirationText();
  const [editing, setEditing] = useState(false);
  const [url, setUrl] = useState("");
  const [time, setTime] = useState("");
  const [document, setDocument] = useState<InspirationSource>();
  const [documents, setDocuments] = useState<InspirationSource[]>([]);
  const source = image.source ?? (single ? cardSource : undefined);
  const text = image.ocr?.trim() || image.alt?.replace(/^OCR\s*[:：]\s*/i, "").trim();
  const edit = () => {
    const available = new Map<string, InspirationSource>();
    if (source?.kind === "pdf" || source?.kind === "markdown") available.set(source.ref, source);
    const insert = (kind: "pdf" | "markdown", path: string, title: string, page?: number) => {
      const ref = ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : path;
      if (!available.has(ref)) available.set(ref, { kind, ref, title, page });
    };
    for (const doc of openDocuments()) insert(doc.kind, doc.path, doc.title, doc.page);
    for (const paper of loadedLibraryPapers(Settings.literatureLibraryPath)) insert("pdf", paper.path, paper.title);
    setDocuments([...available.values()]);
    setDocument(source && available.get(source.ref));
    setUrl(source?.kind === "web" || source?.kind === "video" ? source.ref : "");
    setTime(source?.time === undefined ? "" : formatVideoTime(source.time));
    setEditing(true);
  };
  const commit = (next?: InspirationSource) => {
    onChange(next);
    setEditing(false);
  };
  const link = describeLink(url);
  const save = () => {
    if (document) return commit(document);
    if (!link) return toast.error(inspirationErrorText(new Error("inspiration.badLink")));
    const seconds = link.video ? parseVideoTime(time) : undefined;
    if (link.video && time.trim() && !Number.isSafeInteger(seconds)) return toast.error(t("invalidTime"));
    const next: InspirationSource = {
      kind: link.video ? "video" : "web",
      ref: link.url,
      title: source?.ref === link.url ? source.title : "",
    };
    commit(link.video ? withVideoTime(next, seconds) : next);
  };
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 text-xs">
      <div className="text-muted-foreground flex items-center justify-between gap-1">
        <span className="truncate">
          {t(image.source ? "imageSource" : source ? "imageInherited" : "imageNoSource")}
        </span>
        <button
          type="button"
          aria-label={t("imageChangeSource")}
          title={t("imageChangeSource")}
          className="hover:text-foreground cursor-pointer p-1"
          onClick={() => (editing ? setEditing(false) : edit())}
        >
          {editing ? <X className="size-3.5" /> : <PencilLine className="size-3.5" />}
        </button>
      </div>
      {editing ? (
        <div
          className="flex min-w-0 flex-col gap-1.5"
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setEditing(false);
            }
          }}
        >
          {documents.length > 0 && (
            <select
              aria-label={t("attachDoc")}
              value={document?.ref ?? ""}
              className="bg-background h-7 w-full rounded border px-1"
              onChange={(event) => setDocument(documents.find((doc) => doc.ref === event.target.value))}
            >
              <option value="">{t("attachDoc")}</option>
              {documents.map((doc) => (
                <option key={doc.ref} value={doc.ref}>
                  {doc.title || doc.ref}
                </option>
              ))}
            </select>
          )}
          {document?.kind === "pdf" && (
            <PageField page={document.page} onChange={(page) => setDocument({ ...document, page, box: undefined })} />
          )}
          <input
            className="bg-muted/60 h-7 w-full rounded px-1.5"
            value={url}
            aria-label={t("imageSourceHint")}
            placeholder={t("imageSourceHint")}
            onChange={(event) => {
              setDocument(undefined);
              setUrl(event.target.value);
              const seconds = describeLink(event.target.value)?.time;
              setTime(seconds === undefined ? "" : formatVideoTime(seconds));
            }}
          />
          {!document && link?.video && (
            <input
              className="bg-muted/60 h-7 w-full rounded px-1.5"
              value={time}
              aria-label={t("videoTime")}
              placeholder={t("videoTimePlaceholder")}
              onChange={(event) => setTime(event.target.value)}
            />
          )}
          <div className="flex flex-wrap gap-1">
            <Button size="sm" className="h-6 px-1.5 text-xs" onClick={save}>
              {t("saveSource")}
            </Button>
            {cardSource && (
              <Button variant="outline" size="sm" className="h-6 px-1.5 text-xs" onClick={() => commit(cardSource)}>
                {t("imageUseSource")}
              </Button>
            )}
            {image.source && (
              <Button variant="ghost" size="sm" className="h-6 px-1.5 text-xs" onClick={() => commit()}>
                {t("removeSource")}
              </Button>
            )}
          </div>
        </div>
      ) : (
        source && <SourceStrip source={source} image={image} />
      )}
      {text && (
        <details className="text-muted-foreground">
          <summary className="cursor-pointer">{t("imageOcr")}</summary>
          <p className="text-foreground max-h-36 overflow-y-auto pt-1 text-xs leading-relaxed break-words whitespace-pre-wrap select-text">
            {text}
          </p>
        </details>
      )}
    </div>
  );
}

export function InspirationDetail({
  item,
  root,
  knownTags,
  onClose,
  extra,
}: {
  item: Inspiration;
  root: string;
  knownTags: string[];
  onClose: () => void;
  extra?: ReactNode;
}) {
  const t = useInspirationText();
  const [viewing, setViewing] = useState<number | null>(null);
  const [linkDraft, setLinkDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const change = (patch: InspirationPatch) => updateInspiration(root, item.id, patch).catch(showInspirationError);
  const source = item.source;
  const summary = source ? describeSource(source, t) : undefined;
  const archived = inspirationStatus(item) === "archived";
  const webSource = webOrigin(source);
  const sourceState = useLinkPreview(root, item.images.length ? undefined : webSource?.ref);
  const sourcePreview = readyPreview(sourceState);

  const addImages = async (paste?: { file?: File; source?: InspirationSource; expectedText?: string }) => {
    if (busy) return;
    if (item.images.length >= MAX_INSPIRATION_IMAGES) {
      toast.error(inspirationErrorText(new Error("inspiration.tooManyImages")));
      return;
    }
    setBusy(true);
    try {
      const added = paste
        ? [
            paste.file
              ? await storeProjectImage(
                  root,
                  INSPIRATION_ATTACHMENT_DIRECTORY,
                  new Uint8Array(await paste.file.arrayBuffer()),
                  paste.file.name,
                )
              : await pasteProjectImage(root, INSPIRATION_ATTACHMENT_DIRECTORY, paste.expectedText),
          ].filter((image) => !!image)
        : await importProjectImages(
            root,
            INSPIRATION_ATTACHMENT_DIRECTORY,
            MAX_INSPIRATION_IMAGES - item.images.length,
          );
      if (!added.length) {
        if (paste) toast.error(t("noClipboardImage"));
        return;
      }
      await change({
        images: [
          ...item.images.map((image) =>
            item.images.length === 1 && !image.source && item.source ? { ...image, source: item.source } : image,
          ),
          ...added.map((image) => ({
            path: image.path,
            width: image.width,
            height: image.height,
            alt: "",
            source: paste?.source ?? item.source,
          })),
        ],
      });
    } catch (cause) {
      showInspirationError(cause);
    } finally {
      setBusy(false);
    }
  };
  const addLink = () => {
    const url = parseWebUrl(linkDraft)?.href;
    if (!url) {
      if (linkDraft.trim()) toast.error(inspirationErrorText(new Error("inspiration.badLink")));
      return;
    }
    setLinkDraft("");
    if (item.links.length >= MAX_INSPIRATION_LINKS) {
      toast.error(inspirationErrorText(new Error("inspiration.tooManyLinks")));
      return;
    }
    void change({ links: [...item.links, { url, title: "" }] });
  };

  return (
    <aside
      aria-label={t("detail")}
      className="bg-background flex h-full min-h-0 flex-col"
      onPaste={(event) => {
        const entry = [...event.clipboardData.items].find((entry) => entry.type.startsWith("image/"));
        const plain = event.clipboardData.getData("text/plain");
        const source = browserClipSource(plain);
        if (!entry && !source) return;
        event.preventDefault();
        void addImages({
          file: entry?.kind === "file" ? (entry.getAsFile() ?? undefined) : undefined,
          source,
          expectedText: source ? plain : undefined,
        });
      }}
    >
      <div className="flex h-11 shrink-0 items-center gap-1 border-b px-3">
        {INSPIRATION_KINDS.map((kind) => {
          const Icon = KIND_ICONS[kind];
          return (
            <button
              key={kind}
              type="button"
              aria-pressed={item.kind === kind}
              className={cn(
                "flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[12px]",
                item.kind === kind ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
              )}
              onClick={() => item.kind !== kind && void change({ kind })}
            >
              <Icon className="size-3.5" />
              {t(`kinds.${kind}`)}
            </button>
          );
        })}
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("closeDetail")}
          className="ml-auto size-7 [&_svg]:size-4"
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-x-hidden overflow-y-auto">
        <h3 className="text-muted-foreground px-4 pt-3 text-xs font-medium">{t("myThoughts")}</h3>
        <DetailText
          value={item.text}
          label={t("edit")}
          placeholder={t("textPlaceholder")}
          onSave={(text) => void change({ text })}
        />
        {extra}
        <div className="flex shrink-0 flex-col gap-2.5 border-t px-3 py-3">
          <DetailRow title={t("tags")}>
            <TagEditor item={item} root={root} knownTags={knownTags} />
          </DetailRow>
          <DetailRow
            title={t("attachImage")}
            hint={t("images", { n: item.images.length, max: MAX_INSPIRATION_IMAGES })}
          >
            <div className="flex min-w-0 flex-col gap-2">
              {item.images.map((image, index) => (
                <div key={image.path} aria-label={t("imageNumber", { n: index + 1 })} className="flex min-w-0 gap-2">
                  <ImageThumb
                    root={root}
                    image={image}
                    className="group/image h-12 w-16 shrink-0"
                    onClick={() => setViewing(index)}
                  >
                    <button
                      type="button"
                      aria-label={t("removeImage")}
                      className="absolute top-0.5 right-0.5 hidden cursor-pointer rounded bg-black/60 p-0.5 text-white group-hover/image:block"
                      onClick={(event) => {
                        event.stopPropagation();
                        void change({ images: item.images.filter((other) => other.path !== image.path) });
                      }}
                    >
                      <X className="size-3" />
                    </button>
                  </ImageThumb>
                  <ImageAttribution
                    image={image}
                    cardSource={source}
                    single={item.images.length === 1}
                    onChange={(source) =>
                      void change({
                        images: item.images.map((entry) => (entry.path === image.path ? { ...entry, source } : entry)),
                      })
                    }
                  />
                </div>
              ))}
              {item.images.length < MAX_INSPIRATION_IMAGES && (
                <button
                  type="button"
                  disabled={busy}
                  aria-label={t("addImage")}
                  title={t("pasteImageHint")}
                  className="text-muted-foreground hover:bg-accent/60 flex h-12 w-16 cursor-pointer items-center justify-center rounded-[6px] border border-dashed"
                  onClick={() => void addImages()}
                >
                  <ImagePlus className="size-4" />
                </button>
              )}
            </div>
          </DetailRow>
          <DetailRow title={t("source")}>
            {source && summary ? (
              <>
                <div className="flex min-w-0 items-start gap-2">
                  {webSource && sourcePreview?.image && (
                    <LinkCover
                      root={root}
                      preview={{ ...sourcePreview, image: sourcePreview.image }}
                      video={webSource.kind === "video" ? { time: webSource.time } : undefined}
                      className="h-12 w-20 shrink-0"
                      onOpen={() => void openInspirationSource(webSource).catch(showInspirationError)}
                    />
                  )}
                  <div className="flex min-w-0 flex-1 flex-col gap-1">
                    <SourceStrip
                      source={source}
                      image={item.images.length === 1 ? item.images[0] : undefined}
                      previewTitle={sourcePreview?.title}
                      hidePage={source.kind === "pdf"}
                      onRemove={() => void change({ source: null })}
                      trailing={
                        source.kind === "pdf" && (
                          <PageField
                            page={source.page}
                            onChange={(page) => void change({ source: { ...source, page, box: undefined } })}
                          />
                        )
                      }
                    />
                    {webSource && !item.images.length && (
                      <PreviewStatus root={root} url={webSource.ref} state={sourceState} />
                    )}
                  </div>
                </div>
                {source.kind === "video" && (
                  <label className="text-muted-foreground flex items-center gap-2 text-[12px]">
                    {t("videoTime")}
                    <input
                      key={source.time ?? "none"}
                      defaultValue={source.time === undefined ? "" : formatVideoTime(source.time)}
                      placeholder="12:34"
                      className="bg-muted/60 text-foreground h-6 w-20 rounded-[5px] px-1.5 tabular-nums outline-none"
                      onBlur={(event) => {
                        const time = parseVideoTime(event.target.value);
                        if (event.target.value.trim() && !Number.isSafeInteger(time)) {
                          toast.error(t("invalidTime"));
                          event.target.value = source.time === undefined ? "" : formatVideoTime(source.time);
                        } else if (time !== source.time) void change({ source: withVideoTime(source, time) });
                      }}
                      onKeyDown={(event) => event.key === "Enter" && event.currentTarget.blur()}
                    />
                  </label>
                )}
                {summary.paper && summary.href && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="h-7 self-start text-[12px]"
                    onClick={() => void addLinkToLibrary(source.ref).catch(showInspirationError)}
                  >
                    <Library />
                    {t("addToLibrary")}
                  </Button>
                )}
                {/* 出处下面不再放一个空的输入框：想法写在上面的正文里。记的时候带上的原文照样显示，可以去掉 */}
                {source.quote && (
                  <div className="group/quote flex min-w-0 items-start gap-1">
                    <p
                      aria-label={t("quote")}
                      className="text-muted-foreground max-h-24 min-w-0 flex-1 overflow-y-auto border-l-2 pl-2 text-[12.5px] leading-[1.55] break-words whitespace-pre-wrap select-text"
                    >
                      {source.quote}
                    </p>
                    <button
                      type="button"
                      aria-label={t("removeQuote")}
                      title={t("removeQuote")}
                      className="text-muted-foreground hover:text-foreground shrink-0 cursor-pointer opacity-0 group-hover/quote:opacity-100 focus-visible:opacity-100"
                      onClick={() => void change({ source: { ...source, quote: "" } })}
                    >
                      <X className="size-3.5" />
                    </button>
                  </div>
                )}
              </>
            ) : (
              <EditableText
                value=""
                label={t("otherSource")}
                placeholder={t("otherSourcePlaceholder")}
                onSave={(title) => {
                  if (!title.trim()) return;
                  const url = parseWebUrl(title)?.href;
                  const info = url ? describeLink(url) : undefined;
                  void change({
                    source: info
                      ? { kind: info.video ? "video" : "web", ref: info.url, title: "", time: info.time }
                      : { kind: "other", ref: "", title },
                  });
                }}
              />
            )}
          </DetailRow>
          <DetailRow title={t("attachLink")} hint={t("links")}>
            {item.links.map((link) => (
              <RelatedLinkRow
                key={link.url}
                root={root}
                link={link}
                onRemove={() => void change({ links: item.links.filter((other) => other.url !== link.url) })}
              />
            ))}
            <input
              value={linkDraft}
              aria-label={t("addLink")}
              placeholder={t("addLinkPlaceholder")}
              className="placeholder:text-muted-foreground bg-muted/50 h-7 rounded-[6px] px-2 text-[12.5px] outline-none"
              onChange={(event) => setLinkDraft(event.target.value)}
              onBlur={addLink}
              onKeyDown={(event) => {
                if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
                event.preventDefault();
                addLink();
              }}
            />
          </DetailRow>
          {item.placed.length > 0 && (
            <DetailRow title={t("placedShort")} hint={t("placedBoards")}>
              {item.placed.map((placement) => (
                <button
                  key={`${placement.nodeId}-${placement.at}`}
                  type="button"
                  className="text-foreground flex min-w-0 cursor-pointer items-center gap-1.5 text-left text-[12.5px] hover:underline"
                  onClick={() => void revealPlacedInspiration(root, item, placement).catch(showInspirationError)}
                >
                  <LayoutDashboard className="size-3.5 shrink-0" />
                  <span className="truncate">{placement.board}</span>
                  <span className="text-muted-foreground shrink-0">{fullTime(placement.at)}</span>
                </button>
              ))}
            </DetailRow>
          )}
          <p className="text-muted-foreground text-[11.5px]">
            {t("createdAt", { time: fullTime(item.createdAt) })}
            {item.updatedAt !== item.createdAt && ` · ${t("updatedAt", { time: fullTime(item.updatedAt) })}`}
          </p>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1 border-t p-2">
        <BoardMenu onPick={(board) => void sendInspirationToBoard(root, item, board).catch(showInspirationError)}>
          <Button variant="outline" size="sm" className="h-7 text-[12px]">
            <LayoutDashboard />
            {t("toBoard")}
          </Button>
        </BoardMenu>
        <Button variant="ghost" size="sm" className="h-7 text-[12px]" onClick={() => askAiAboutInspiration(item, t)}>
          <Bot />
          {t("askAi")}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t(archived ? "unarchive" : "archive")}
          title={t(archived ? "unarchive" : "archive")}
          className="ml-auto size-7 [&_svg]:size-4"
          onClick={() =>
            void change(archived ? (item.archivedAt ? { archived: false } : { done: false }) : { archived: true })
          }
        >
          {archived ? <ArchiveRestore /> : <Archive />}
        </Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t("delete")}
          title={t("delete")}
          className="hover:text-destructive size-7 [&_svg]:size-4"
          onClick={() =>
            void Dialog.confirm(
              t("deleteTitle"),
              t("deleteHint", { text: (item.text || item.source?.title || "").slice(0, 80) }),
              { destructive: true },
            )
              .then((confirmed) => (confirmed ? removeInspiration(root, item.id).then(onClose) : undefined))
              .catch(showInspirationError)
          }
        >
          <Trash2 />
        </Button>
      </div>
      {viewing !== null && (
        <ImageViewer
          root={root}
          images={item.images}
          cardSource={item.source}
          start={viewing}
          onClose={() => setViewing(null)}
        />
      )}
    </aside>
  );
}
