import { OverlayHost } from "@/components/overlay-host";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Textarea } from "@/components/ui/textarea";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { activeResourceTabAtom, store } from "@/state";
import { cn } from "@/utils/cn";
import { invoke } from "@tauri-apps/api/core";
import i18next from "i18next";
import {
  BookOpen,
  Camera,
  CornerDownLeft,
  FileText,
  ImagePlus,
  Link2,
  MessageCircle,
  NotebookPen,
  Quote,
  X,
  type LucideIcon,
} from "lucide-react";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type ClipboardEvent,
  type DragEvent,
} from "react";
import { toast } from "sonner";
import { boardName } from "./BoardPicker";
import { biliShare, browserClipSource } from "./FlashClipboard";
import {
  addInspiration,
  INSPIRATION_ATTACHMENT_DIRECTORY,
  INSPIRATION_KINDS,
  loadInspirations,
  MAX_INSPIRATION_IMAGES,
  MAX_INSPIRATION_LINKS,
  removeInspiration,
  updateInspiration,
  type Inspiration,
  type InspirationImage,
  type InspirationKind,
  type InspirationLink,
  type InspirationSource,
} from "./Inspiration";
import {
  handleSuggestionKeys,
  ImageThumb,
  inspirationErrorText,
  KIND_ICONS,
  matchTags,
  PageField,
  showInspirationError,
  SourceStrip,
  TagSuggestions,
  useInspirationText,
  withVideoTime,
} from "./InspirationCard";
import { describeLink, findUrls, formatVideoTime, parseVideoTime, parseWebUrl } from "./InspirationLinks";
import { loadedLibraryPapers, loadedLibraryTags } from "./Library";
import { chooseProjectImages, imageMetadata, readClipboardPng, storeProjectImage } from "./NodeRecordMedia";
import { openDocuments, readingContextAtom } from "./ReadingContext";
import { ResearchFolder } from "./ResearchFolder";

/*
 * 记一条灵感的输入框：灵感库页顶上一个，「记一笔」小窗里一个，PDF 里截图后框下面一个，是同一个组件。
 * 正文里打 # 弹出已有标签；贴链接、贴截图、拖图片进来都在这里；图片、链接、文献位置各有一个按钮。
 * 出处只有一个，链接可以有多个：贴的第一个链接当出处；没贴链接时用正在读的 PDF、笔记或白板。
 */

type DraftImage = InspirationImage & { pending?: { bytes: Uint8Array; type: string; label: string } };

function previewImage(bytes: Uint8Array, label: string): DraftImage {
  const { width, height, type } = imageMetadata(bytes);
  return { path: crypto.randomUUID(), width, height, alt: "", pending: { bytes, type, label } };
}

function DraftThumb({ root, image, remove }: { root: string; image: DraftImage; remove: () => void }) {
  const t = useInspirationText();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (!image.pending) return;
    const { bytes, type } = image.pending;
    const temporary = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type }));
    setUrl(temporary);
    return () => URL.revokeObjectURL(temporary);
  }, [image.pending]);
  const button = (
    <button
      type="button"
      aria-label={t("removeImage")}
      className="absolute top-0.5 right-0.5 cursor-pointer rounded bg-black/60 p-0.5 text-white opacity-0 group-hover/image:opacity-100 focus-visible:opacity-100"
      onClick={remove}
    >
      <X className="size-3" />
    </button>
  );
  const className = "group/image relative h-[50px] w-[86px] overflow-hidden rounded-[6px] border";
  return image.pending ? (
    <div className={className}>
      {url && <img src={url} alt={image.alt} className="size-full object-contain" />}
      {button}
    </div>
  ) : (
    <ImageThumb root={root} image={image} className={className}>
      {button}
    </ImageThumb>
  );
}

interface Draft {
  kind: InspirationKind;
  text: string;
  images: DraftImage[];
  source?: InspirationSource;
  /** 出处是按正在读的文件自动带上的：再贴链接时让给链接 */
  sourceIsContext: boolean;
  links: InspirationLink[];
}

const emptyDraft = (source?: InspirationSource, images: DraftImage[] = [], pinned = false): Draft => ({
  kind: "idea",
  text: "",
  images,
  source,
  // 带着选中的原文、截的图来的，是用户自己选的出处，不让给链接
  sourceIsContext: !!source && !source.quote && !pinned,
  links: [],
});

/** 存进灵感库的文件位置：项目里的写相对路径，项目外的（比如文献库放在别处）写完整路径 */
const storedPath = (path: string) => (ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : path);

/**
 * 挑了一篇文献或笔记当出处。原来的出处是用户自己贴的网页、视频时，挪进相关链接，不丢。
 */
export function attachDocument(
  draft: Draft,
  document: { kind: "pdf" | "markdown"; path: string; title: string; page?: number },
): Draft {
  const previous = draft.source;
  const keep =
    previous && !draft.sourceIsContext && (previous.kind === "web" || previous.kind === "video") && previous.ref;
  const links =
    keep && draft.links.length < MAX_INSPIRATION_LINKS && !draft.links.some((link) => link.url === previous.ref)
      ? [...draft.links, { url: previous.ref, title: previous.title }]
      : draft.links;
  return {
    ...draft,
    links,
    sourceIsContext: false,
    source: {
      kind: document.kind,
      ref: storedPath(document.path),
      title: document.title,
      ...(document.page !== undefined && { page: document.page }),
    },
  };
}

/** 贴进来或者拖进来一个网址：出处还空着（或只是自动带上的）就当出处，否则放进相关链接 */
export function attachUrl(draft: Draft, url: string, title = ""): Draft | "full" {
  const info = describeLink(url);
  if (!info) return draft;
  if (!draft.source || draft.sourceIsContext) {
    return {
      ...draft,
      source: { kind: info.video ? "video" : "web", ref: info.url, title, time: info.time },
      sourceIsContext: false,
    };
  }
  if (draft.source.ref === info.url || draft.links.some((link) => link.url === info.url)) return draft;
  if (draft.links.length >= MAX_INSPIRATION_LINKS) return "full";
  return { ...draft, links: [...draft.links, { url: info.url, title }] };
}

/** 正文里留着的网址拿出来放进出处或相关链接，正文里去掉 */
export function pullUrlsFromText(draft: Draft): Draft {
  const found = findUrls(draft.text);
  if (!found.length) return draft;
  let next: Draft = draft;
  let text = "";
  let cursor = 0;
  for (const { url, start, end } of found) {
    const attached = attachUrl(next, url);
    if (attached === "full") continue;
    next = attached;
    text += draft.text.slice(cursor, start);
    cursor = end;
  }
  text += draft.text.slice(cursor);
  return { ...next, text: text.replace(/[ \t]{2,}/g, " ").trim() };
}

/** 正在看的 PDF、笔记（连同选中的字和页码），或者正在用的白板 */
export function currentReadingSource(): InspirationSource | undefined {
  const relative = storedPath;
  const reading = store.get(readingContextAtom);
  if (reading) {
    const page = reading.selection?.page ?? reading.page;
    return {
      kind: reading.kind,
      ref: relative(reading.path),
      title: reading.title,
      ...(page !== undefined && { page }),
      ...(reading.selection?.text && { quote: reading.selection.text.slice(0, 2000) }),
    };
  }
  const active = store.get(activeResourceTabAtom);
  if (active instanceof Project && !active.closing)
    return {
      kind: "board",
      ref: !active.isDraft && active.uri.scheme === "file" ? relative(active.uri.fsPath) : "",
      title: boardName(active),
    };
  return undefined;
}

/** 正文里光标前面正在打的 #标签；没在打标签给 undefined */
function tagBeforeCaret(text: string, caret: number): { start: number; query: string } | undefined {
  const match = /(^|[^A-Za-z0-9_/&?=#:.-])#([^\s#]*)$/u.exec(text.slice(0, caret));
  return match ? { start: match.index + match[1].length, query: match[2] } : undefined;
}

/** 输入框下面那一排带字的小按钮：图片、链接、文献位置 */
function ToolButton({
  icon: Icon,
  label,
  className,
  ...props
}: { icon: LucideIcon; label: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button
      type="button"
      className={cn(
        "text-muted-foreground hover:bg-accent/60 hover:text-foreground flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[12px] disabled:cursor-default disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <Icon className="size-3.5" />
      {label}
    </button>
  );
}

type PickedDocument = { kind: "pdf" | "markdown"; path: string; title: string; detail: string; page?: number };

/** 挑一篇文献或笔记当出处：先列开着的 PDF、笔记（带上读到的页），再列文献库里的文献，可以搜 */
function DocumentPicker({ onPick }: { onPick: (document: PickedDocument) => void }) {
  const t = useInspirationText();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  // 每次打开时看一眼：开着哪些文件、文献库读好了没有
  const { opened, papers } = useMemo(() => {
    if (!open) return { opened: [], papers: [] };
    const opened: PickedDocument[] = openDocuments().map((document) => ({
      kind: document.kind,
      path: document.path,
      title: document.title,
      detail: document.page === undefined ? "" : t("page", { n: document.page }),
      page: document.page,
    }));
    const papers: PickedDocument[] = loadedLibraryPapers(Settings.literatureLibraryPath)
      .filter((paper) => !opened.some((document) => document.path === paper.path))
      .map((paper) => ({ kind: "pdf", ...paper }));
    return { opened, papers };
  }, [open, t]);
  const needle = query.trim().toLowerCase();
  const matches = (document: PickedDocument) =>
    !needle || `${document.title}\n${document.detail}`.toLowerCase().includes(needle);
  const groups = [
    { label: t("docOpened"), items: opened.filter(matches) },
    { label: t("docLibrary"), items: papers.filter(matches).slice(0, 40) },
  ].filter((group) => group.items.length > 0);
  const pick = (document: PickedDocument) => {
    setOpen(false);
    setQuery("");
    onPick(document);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <ToolButton icon={BookOpen} label={t("attachDoc")} title={t("attachDocHint")} />
      </PopoverTrigger>
      <PopoverContent align="start" className="flex max-h-80 w-80 flex-col gap-1.5 p-2">
        <input
          autoFocus
          value={query}
          aria-label={t("docSearch")}
          placeholder={t("docSearch")}
          className="bg-muted/60 h-7 shrink-0 rounded-[6px] px-2 text-[12.5px] outline-none"
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            const first = groups[0]?.items[0];
            if (event.key === "Enter" && !event.nativeEvent.isComposing && first) {
              event.preventDefault();
              pick(first);
            }
          }}
        />
        <div className="flex min-h-0 flex-col overflow-y-auto">
          {groups.length === 0 && (
            <p className="text-muted-foreground px-2 py-3 text-[12.5px]">
              {t(opened.length + papers.length ? "docNoMatch" : "docEmpty")}
            </p>
          )}
          {groups.map((group) => (
            <div key={group.label} role="group" aria-label={group.label} className="flex flex-col">
              <h4 className="text-muted-foreground px-2 pt-1.5 pb-0.5 text-[11.5px] font-semibold">{group.label}</h4>
              {group.items.map((document) => (
                <button
                  key={document.path}
                  type="button"
                  className="hover:bg-accent flex min-w-0 cursor-pointer items-center gap-2 rounded-[5px] px-2 py-1 text-left text-[12.5px]"
                  onClick={() => pick(document)}
                >
                  {document.kind === "pdf" ? (
                    <FileText className="text-muted-foreground size-3.5 shrink-0" />
                  ) : (
                    <NotebookPen className="text-muted-foreground size-3.5 shrink-0" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{document.title}</span>
                  {document.detail && (
                    <span className="text-muted-foreground max-w-[40%] shrink-0 truncate text-[11.5px]">
                      {document.detail}
                    </span>
                  )}
                </button>
              ))}
            </div>
          ))}
        </div>
      </PopoverContent>
    </Popover>
  );
}

function SnipHeader({
  document,
  busy,
  onUndo,
  onClose,
}: {
  document: { title: string; page: number };
  busy?: boolean;
  onUndo?: () => void;
  onClose: () => void;
}) {
  const t = useInspirationText();
  return (
    <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 px-1 text-[12.5px]">
      <div className="flex min-w-0 items-center gap-1.5">
        <Camera className="text-muted-foreground size-3.5 shrink-0" />
        <b className="shrink-0 font-medium">{t("snip.title")}</b>
        <span className="text-muted-foreground truncate" title={document.title}>
          {t("page", { n: document.page })}
        </span>
      </div>
      <div className="text-muted-foreground ml-auto flex min-w-0 items-center gap-1 text-[11.5px]">
        {onUndo && (
          <>
            <span role="status" className="truncate">
              {t("snip.saved")}
            </span>
            <button
              type="button"
              disabled={busy}
              className="hover:bg-accent hover:text-foreground h-5 shrink-0 cursor-pointer rounded px-1 disabled:opacity-50"
              onClick={onUndo}
            >
              {t("snip.undo")}
            </button>
          </>
        )}
        <button
          type="button"
          aria-label={t("snip.close")}
          title={t("snip.close")}
          disabled={busy}
          className="hover:bg-accent hover:text-foreground shrink-0 cursor-pointer rounded p-0.5 disabled:opacity-50"
          onClick={onClose}
        >
          <X className="size-3.5" />
        </button>
      </div>
    </div>
  );
}

export function InspirationComposer({
  root,
  knownTags,
  initialSource,
  initialImages,
  sourcePinned,
  savedSnip,
  compact,
  placeholder,
  autoFocus,
  onSaved,
  onCancel,
}: {
  root: string;
  knownTags: string[];
  initialSource?: InspirationSource;
  /** 一开始就带着的图（PDF 里截的那一张） */
  initialImages?: DraftImage[];
  /** 出处是用户自己定的（截图的那一页），贴链接时不让给链接 */
  sourcePinned?: boolean;
  savedSnip?: { item: Inspiration; document: { title: string; page: number } };
  /** 窄的小卡片里用（截图框下面那张）：只留加图片、加链接和种类，不显示回车提示 */
  compact?: boolean;
  /** 输入框里的提示，不给就用灵感库页的那句 */
  placeholder?: string;
  autoFocus?: boolean;
  onSaved?: (item: Inspiration) => void;
  onCancel?: () => void;
}) {
  const t = useInspirationText();
  const [draft, setDraft] = useState(() => emptyDraft(initialSource, initialImages, sourcePinned));
  const original = useRef(draft);
  const finishing = useRef(false);
  const flush = useRef<(() => void) | undefined>(undefined);
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [suggestionsClosed, setSuggestionsClosed] = useState(false);
  const [otherSource, setOtherSource] = useState<string | null>(null);
  const [linkDraft, setLinkDraft] = useState<string | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const container = useRef<HTMLDivElement>(null);

  const typing = focused && !suggestionsClosed ? tagBeforeCaret(draft.text, caret) : undefined;
  const suggestions = typing ? matchTags(knownTags, typing.query) : [];

  useEffect(() => {
    if (autoFocus) field.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  // 输入框高度跟着字数长，最多十来行
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 240)}px`;
  }, [draft.text]);

  const update = (change: (current: Draft) => Draft) => setDraft((current) => change(current));
  const addUrl = (url: string, title = "") =>
    update((current) => {
      const next = attachUrl(current, url, title);
      if (next === "full") {
        toast.error(inspirationErrorText(new Error("inspiration.tooManyLinks")));
        return current;
      }
      return next;
    });

  const addImages = async (load: () => Promise<DraftImage[]>) => {
    if (busy) return;
    if (draft.images.length >= MAX_INSPIRATION_IMAGES) {
      toast.error(inspirationErrorText(new Error("inspiration.tooManyImages")));
      return;
    }
    setBusy(true);
    try {
      const added = await load();
      update((current) => {
        const images = [...current.images];
        for (const image of added) {
          if (images.length >= MAX_INSPIRATION_IMAGES || images.some((other) => other.path === image.path)) continue;
          images.push(image);
        }
        const source = added[0]?.source;
        // 只有这次粘贴的来源能覆盖阅读上下文，避免旧 PDF / 白板成为外部截图的出处。
        if (added.length && (!current.source || current.sourceIsContext)) {
          return { ...current, images, source, sourceIsContext: false };
        }
        return { ...current, images };
      });
    } catch (cause) {
      showInspirationError(cause);
    } finally {
      setBusy(false);
    }
  };
  const previewFiles = (files: File[], url?: string, clip?: InspirationSource) =>
    addImages(async () => {
      const previews = [];
      const link = url && describeLink(url);
      for (const file of files.slice(0, MAX_INSPIRATION_IMAGES - draft.images.length)) {
        const image = previewImage(new Uint8Array(await file.arrayBuffer()), file.name);
        if (clip) image.source = clip;
        else if (link) image.source = { kind: link.video ? "video" : "web", ref: link.url, time: link.time, title: "" };
        previews.push(image);
      }
      return previews;
    });

  const onPaste = (event: ClipboardEvent<HTMLElement>) => {
    const items = [...event.clipboardData.items];
    if (items.some((item) => item.type.startsWith("image/"))) {
      event.preventDefault();
      const files = items
        .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
        .map((item) => item.getAsFile())
        .filter((file): file is File => !!file);
      // 网页里复制的图能直接拿到文件；截图工具放进系统剪贴板的要从剪贴板读
      const clip = browserClipSource(event.clipboardData.getData("text/plain"));
      if (files.length) void previewFiles(files, event.clipboardData.getData("text/uri-list").split(/\r?\n/)[0], clip);
      else
        void addImages(async () => {
          const image = await readClipboardPng();
          if (!image) toast.error(t("noClipboardImage"));
          return image ? [{ ...previewImage(image, "clipboard.png"), source: clip }] : [];
        });
      return;
    }
    const pasted = event.clipboardData.getData("text/plain").trim();
    const shared = biliShare(pasted);
    if (shared) {
      event.preventDefault();
      addUrl(shared.url, shared.title);
      return;
    }
    // 只贴了一个网址：不进正文，变成出处或相关链接
    if (pasted && !/\s/.test(pasted) && parseWebUrl(pasted)) {
      event.preventDefault();
      addUrl(pasted);
    }
  };

  const onDrop = (event: DragEvent<HTMLElement>) => {
    const transfer = event.dataTransfer;
    const files = [...transfer.files].filter((file) => file.type.startsWith("image/"));
    const uri = transfer
      .getData("text/uri-list")
      .split(/\r?\n/)
      .find((line) => line && !line.startsWith("#"));
    if (!files.length && !(uri && parseWebUrl(uri))) return;
    event.preventDefault();
    if (files.length) {
      void previewFiles(files, uri);
      return;
    }
    // 从浏览器拖链接进来，网页标题在 text/html 的 <a> 里
    const html = transfer.getData("text/html");
    const title = html ? (new DOMParser().parseFromString(html, "text/html").body.textContent ?? "").trim() : "";
    addUrl(uri!, title === uri ? "" : title.slice(0, 200));
  };

  const pickTag = (tag: string) => {
    if (!typing) return;
    const end = typing.start + 1 + typing.query.length;
    const text = `${draft.text.slice(0, typing.start)}#${tag} ${draft.text.slice(end)}`;
    const position = typing.start + tag.length + 2;
    setDraft((current) => ({ ...current, text }));
    setActive(0);
    // 光标位置马上记下，候选框跟着就收起；输入框里的光标要等新的字渲染出来再挪
    setCaret(position);
    requestAnimationFrame(() => field.current?.setSelectionRange(position, position));
  };

  const submit = async (dismissed = false) => {
    if (busy || finishing.current) return;
    const finishUnchanged = () => {
      if (!savedSnip || dismissed) return;
      finishing.current = true;
      onSaved?.(savedSnip.item);
    };
    if (savedSnip && draft === original.current && !otherSource) {
      finishUnchanged();
      return;
    }
    let ready: ReturnType<typeof pullUrlsFromText>;
    try {
      ready = pullUrlsFromText({
        ...draft,
        source:
          otherSource?.trim() && !draft.source ? { kind: "other", ref: "", title: otherSource.trim() } : draft.source,
      });
    } catch (cause) {
      showInspirationError(cause);
      return;
    }
    if (!ready.text.trim() && !ready.images.length && !ready.links.length && (!ready.source || ready.sourceIsContext)) {
      finishUnchanged();
      return;
    }
    finishing.current = true;
    if (!dismissed) setBusy(true);
    try {
      const images: InspirationImage[] = [];
      for (const { pending, ...image } of ready.images) {
        const saved = pending
          ? await storeProjectImage(root, INSPIRATION_ATTACHMENT_DIRECTORY, pending.bytes, pending.label)
          : image;
        const source = image.source ?? (ready.sourceIsContext ? undefined : ready.source);
        images.push({ ...image, path: saved.path, width: saved.width, height: saved.height, source });
      }
      if (savedSnip) {
        const changedImages = ready.images !== original.current.images;
        // 识别文字可能在卡片打开后才返回。补写想法无需覆盖图片，新增附件时合并已完成的识别。
        if (changedImages) {
          const current = (await loadInspirations(root)).find((item) => item.id === savedSnip.item.id);
          for (const image of images) image.ocr ??= current?.images.find((old) => old.path === image.path)?.ocr;
        }
        const item = await updateInspiration(root, savedSnip.item.id, {
          kind: ready.kind,
          text: ready.text,
          images: changedImages ? images : undefined,
          source: ready.source === initialSource ? undefined : (ready.source ?? null),
          links: ready.links,
        });
        if (!dismissed) onSaved?.(item);
        return;
      }
      const item = await addInspiration(root, {
        kind: ready.kind,
        text: ready.text,
        images,
        source: ready.source,
        links: ready.links,
      });
      setDraft(emptyDraft(initialSource, [], sourcePinned));
      setOtherSource(null);
      setLinkDraft(null);
      setQuoteOpen(false);
      onSaved?.(item);
    } catch (cause) {
      finishing.current = false;
      showInspirationError(cause);
    } finally {
      if (!savedSnip) finishing.current = false;
      if (!dismissed) setBusy(false);
    }
  };

  const undoSnip = async () => {
    if (!savedSnip || busy || finishing.current) return;
    finishing.current = true;
    setBusy(true);
    try {
      await removeInspiration(root, savedSnip.item.id);
      onCancel?.();
    } catch (cause) {
      finishing.current = false;
      setBusy(false);
      showInspirationError(cause);
    }
  };

  // 点击另一页或直接开始下一次框选时，PDF 会卸载当前卡片。
  useEffect(() => {
    if (!savedSnip) return;
    flush.current = () => void submit(true);
  });
  useEffect(() => () => flush.current?.(), []);

  const addTypedLink = () => {
    const typed = (linkDraft ?? "").trim();
    if (!typed) return;
    const url = parseWebUrl(typed)?.href;
    if (!url) {
      toast.error(inspirationErrorText(new Error("inspiration.badLink")));
      return;
    }
    addUrl(url);
    setLinkDraft("");
  };

  const source = draft.source;
  const editor = (
    <div
      ref={container}
      className={cn(
        "@container flex flex-col transition-shadow",
        savedSnip ? "bg-card rounded-[8px] border" : "pg-board-bar",
        focused && (savedSnip ? "border-foreground/20" : "ring-foreground/20 ring-1"),
      )}
      onFocus={() => setFocused(true)}
      onBlur={(event) => {
        if (!container.current?.contains(event.relatedTarget as Node | null)) setFocused(false);
      }}
      onPaste={onPaste}
      onDragOver={(event) => {
        if ([...event.dataTransfer.types].some((type) => type === "Files" || type === "text/uri-list"))
          event.preventDefault();
      }}
      onDrop={onDrop}
    >
      <div className="relative">
        <Textarea
          ref={field}
          value={draft.text}
          rows={1}
          aria-label={t("composer")}
          placeholder={placeholder ?? t("composerPlaceholder")}
          className="max-h-60 min-h-10 resize-none border-0 bg-transparent px-3 py-2 text-[13.5px] leading-relaxed shadow-none focus-visible:ring-0 md:text-[13.5px] dark:bg-transparent"
          onChange={(event) => {
            const text = event.target.value;
            setDraft((current) => ({ ...current, text }));
            setCaret(event.target.selectionStart);
            setSuggestionsClosed(false);
            setActive(0);
          }}
          onSelect={(event) => setCaret(event.currentTarget.selectionStart)}
          onKeyDown={(event) => {
            if (
              handleSuggestionKeys(
                event,
                suggestions.length,
                active,
                setActive,
                () => pickTag(suggestions[active]),
                () => setSuggestionsClosed(true),
              )
            )
              return;
            if (event.nativeEvent.isComposing) return;
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              void submit();
            } else if (event.key === "Escape" && onCancel) {
              event.preventDefault();
              event.stopPropagation();
              if (savedSnip) void submit();
              else onCancel();
            }
          }}
        />
        <div className="px-3">
          <TagSuggestions tags={suggestions} active={active} onPick={pickTag} />
        </div>
      </div>
      <div className="flex flex-col gap-2 px-3 pb-2">
        {draft.images.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {draft.images.map((image) => (
              <DraftThumb
                key={image.path}
                root={root}
                image={image}
                remove={() =>
                  update((current) => ({
                    ...current,
                    images: current.images.filter((other) => other.path !== image.path),
                  }))
                }
              />
            ))}
          </div>
        )}
        {source && (
          <SourceStrip
            source={source}
            // PDF 的页码放在后面的小格子里改，前面就不再写一遍
            hidePage={source.kind === "pdf"}
            onRemove={() =>
              update((current) => ({
                ...current,
                images: current.images.map((image) =>
                  image.source === current.source ? { ...image, source: undefined } : image,
                ),
                source: undefined,
                sourceIsContext: false,
              }))
            }
            trailing={
              source.kind === "video" ? (
                <input
                  key={source.time ?? "none"}
                  aria-label={t("videoTime")}
                  defaultValue={source.time === undefined ? "" : formatVideoTime(source.time)}
                  placeholder={t("videoTimePlaceholder")}
                  className="bg-card text-foreground h-[18px] w-16 rounded-[4px] border px-1 text-[12px] tabular-nums outline-none"
                  onBlur={(event) => {
                    const time = parseVideoTime(event.target.value);
                    if (event.target.value.trim() && (time === undefined || !Number.isSafeInteger(time))) {
                      toast.error(t("invalidTime"));
                      event.target.value = source.time === undefined ? "" : formatVideoTime(source.time);
                      return;
                    }
                    update((current) => {
                      if (!current.source) return current;
                      const next = withVideoTime(current.source, time);
                      return {
                        ...current,
                        source: next,
                        images: current.images.map((image) =>
                          image.source === current.source ? { ...image, source: next } : image,
                        ),
                      };
                    });
                  }}
                />
              ) : (
                source.kind === "pdf" && (
                  <PageField
                    page={source.page}
                    onChange={(page) =>
                      update((current) =>
                        current.source
                          ? { ...current, sourceIsContext: false, source: { ...current.source, page, box: undefined } }
                          : current,
                      )
                    }
                  />
                )
              )
            }
          />
        )}
        {source && (quoteOpen || source.quote) && (
          <Textarea
            value={source.quote ?? ""}
            rows={2}
            aria-label={t("quote")}
            placeholder={t("quotePlaceholder")}
            className="text-muted-foreground max-h-32 min-h-12 resize-none rounded-none border-0 border-l-2 px-2 py-0.5 text-[12.5px] shadow-none focus-visible:ring-0 md:text-[12.5px]"
            onChange={(event) =>
              update((current) =>
                current.source
                  ? { ...current, sourceIsContext: false, source: { ...current.source, quote: event.target.value } }
                  : current,
              )
            }
          />
        )}
        {!source && otherSource !== null && (
          <input
            autoFocus
            value={otherSource}
            aria-label={t("otherSource")}
            placeholder={t("otherSourcePlaceholder")}
            className="bg-muted/60 h-7 rounded-[6px] px-2 text-[12.5px] outline-none"
            onChange={(event) => setOtherSource(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setOtherSource(null);
                field.current?.focus();
              } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                field.current?.focus();
              }
            }}
          />
        )}
        {linkDraft !== null && (
          <input
            autoFocus
            value={linkDraft}
            aria-label={t("linkInput")}
            placeholder={t("addLinkPlaceholder")}
            className="bg-muted/60 h-7 rounded-[6px] px-2 text-[12.5px] outline-none"
            onChange={(event) => setLinkDraft(event.target.value)}
            // 贴进来的网址直接收下，不用再按回车
            onPaste={(event) => {
              const pasted = event.clipboardData.getData("text/plain").trim();
              if (!pasted || /\s/.test(pasted) || !parseWebUrl(pasted)) return;
              event.preventDefault();
              event.stopPropagation();
              addUrl(pasted);
              setLinkDraft("");
            }}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                setLinkDraft(null);
                field.current?.focus();
              } else if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                event.preventDefault();
                if (linkDraft.trim()) addTypedLink();
                else field.current?.focus();
              }
            }}
          />
        )}
        {draft.links.length > 0 && (
          <div className="flex flex-wrap gap-1">
            {draft.links.map((link) => {
              const info = describeLink(link.url);
              return (
                <span
                  key={link.url}
                  className="bg-muted/70 text-muted-foreground inline-flex h-5 max-w-60 items-center gap-1 rounded-[4px] px-1.5 text-[12px]"
                >
                  <span className="truncate">{link.title || info?.detail || link.url}</span>
                  <button
                    type="button"
                    aria-label={t("removeLink")}
                    className="cursor-pointer opacity-60 hover:opacity-100"
                    onClick={() =>
                      update((current) => ({
                        ...current,
                        links: current.links.filter((other) => other.url !== link.url),
                      }))
                    }
                  >
                    <X className="size-3" />
                  </button>
                </span>
              );
            })}
          </div>
        )}
        {/* 两组按钮：放不下时整组换行，不从一组中间断开 */}
        <div className="flex flex-wrap items-center gap-x-1 gap-y-1 border-t pt-2">
          <div className="flex flex-wrap items-center gap-0.5">
            <ToolButton
              icon={ImagePlus}
              label={t("attachImage")}
              aria-label={t("addImage")}
              title={t("addImageHint")}
              disabled={busy || draft.images.length >= MAX_INSPIRATION_IMAGES}
              onClick={() =>
                void addImages(async () => {
                  const selected = await chooseProjectImages(root, MAX_INSPIRATION_IMAGES - draft.images.length);
                  return selected.map(({ path, bytes, width, height, label }) =>
                    path ? { path, width, height, alt: "" } : previewImage(bytes, label),
                  );
                })
              }
            />
            <ToolButton
              icon={Link2}
              label={t("attachLink")}
              title={t("attachLinkHint")}
              aria-expanded={linkDraft !== null}
              onClick={() => setLinkDraft((current) => (current === null ? "" : null))}
            />
            {!compact && (
              <DocumentPicker
                onPick={(document) => {
                  update((current) => attachDocument(current, document));
                  field.current?.focus();
                }}
              />
            )}
            {source ? (
              !compact &&
              !source.quote &&
              !quoteOpen && <ToolButton icon={Quote} label={t("addQuote")} onClick={() => setQuoteOpen(true)} />
            ) : (
              <ToolButton
                icon={MessageCircle}
                label={t("otherSource")}
                title={t("otherSourceHint")}
                onClick={() => setOtherSource((current) => current ?? "")}
              />
            )}
            <span className="bg-border mx-1 h-4 w-px" />
          </div>
          <div className="flex flex-auto flex-wrap items-center gap-0.5">
            {INSPIRATION_KINDS.map((kind) => {
              const Icon = KIND_ICONS[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={draft.kind === kind}
                  className={cn(
                    "flex h-6 shrink-0 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[12px]",
                    draft.kind === kind ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
                  )}
                  onClick={() => update((current) => ({ ...current, kind }))}
                >
                  <Icon className="size-3.5" />
                  {t(`kinds.${kind}`)}
                </button>
              );
            })}
            {!compact && (
              <span className="text-muted-foreground ml-auto hidden pl-2 text-[11.5px] whitespace-nowrap @2xl:inline">
                {t("enterToSave")}
              </span>
            )}
            <Button
              size="sm"
              disabled={busy}
              title={t("enterToSave")}
              className={cn(
                "bg-foreground text-background hover:bg-foreground/85 h-7 shrink-0 gap-1 px-2.5 text-[12px]",
                savedSnip ? "rounded-[6px]" : "rounded-lg",
                compact ? "ml-auto" : "ml-auto @2xl:ml-2",
              )}
              onClick={() => void submit()}
            >
              <CornerDownLeft className="size-3" />
              {t("add")}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
  if (!savedSnip) return editor;
  return (
    <>
      <SnipHeader
        document={savedSnip.document}
        busy={busy}
        onUndo={() => void undoSnip()}
        onClose={() => void submit()}
      />
      {editor}
    </>
  );
}

function CaptureDialog({
  root,
  knownTags,
  source,
  onClosed,
  overlayId,
}: {
  root: string;
  knownTags: string[];
  source?: InspirationSource;
  onClosed: () => void;
  overlayId?: string;
}) {
  const t = useInspirationText();
  const [open, setOpen] = useState(true);
  const close = () => {
    setOpen(false);
    onClosed();
    // 等关闭的动画放完再拿掉
    setTimeout(() => overlayId && OverlayHost.close(overlayId), 300);
  };
  return (
    <Dialog open={open} onOpenChange={(next) => !next && close()}>
      <DialogContent showCloseButton={false} className="top-[22%] translate-y-0 gap-2 p-3 sm:max-w-[480px]">
        <div className="flex items-center gap-2">
          <DialogTitle className="text-[13px]">{t("capture.title")}</DialogTitle>
          <DialogDescription className="text-muted-foreground ml-auto text-[12px]">
            {t("capture.hint")}
          </DialogDescription>
        </div>
        <InspirationComposer
          root={root}
          knownTags={knownTags}
          initialSource={source}
          autoFocus
          onCancel={close}
          onSaved={() => {
            close();
            toast.success(t("capture.saved"), {
              action: {
                label: t("capture.open"),
                onClick: () => void import("./InspirationTab").then((module) => module.openInspirationTab()),
              },
            });
          }}
        />
      </DialogContent>
    </Dialog>
  );
}

/**
 * PDF 里截完图，贴在截图框下面的小卡片：上面是刚截的图，下面直接写想法。
 * 框选完成就保存图片和出处，卡片随后只修改这条记录。位置放不下就往上挪，不出界。
 */
export function SnipCaptureCard({
  frame,
  bounds,
  document,
  loadImage,
  onClose,
}: {
  /** 截图框的左边和下边，相对阅读区 */
  frame: { left: number; bottom: number };
  bounds: { width: number; height: number };
  document: { path: string; title: string; page: number; box?: number[] };
  loadImage: () => Promise<Blob>;
  onClose: () => void;
}) {
  const t = useInspirationText();
  const [root] = useState(() => ResearchFolder.getRoot());
  const [ready, setReady] = useState<{ item: Inspiration; knownTags: string[] }>();
  const [source] = useState<InspirationSource>(() => ({
    kind: "pdf",
    ref: storedPath(document.path),
    title: document.title,
    page: document.page,
    box: document.box,
  }));
  const capture = useRef<Promise<Inspiration> | undefined>(undefined);
  const [height, setHeight] = useState(0);
  const card = useRef<HTMLDivElement>(null);
  const load = useRef(loadImage);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    let stale = false;
    // 严格模式和重渲染可以重新订阅同一次保存，不会重复截图或插入第二条记录。
    capture.current ??= (async () => {
      const bytes = new Uint8Array(await (await load.current()).arrayBuffer());
      const stored = await storeProjectImage(root, INSPIRATION_ATTACHMENT_DIRECTORY, bytes, source.title);
      return addInspiration(root, {
        kind: "idea",
        text: "",
        source,
        images: [{ path: stored.path, width: stored.width, height: stored.height, alt: "", source }],
      });
    })().catch((error) => {
      showInspirationError(error);
      throw error;
    });
    void capture.current.then(
      async (item) => {
        if (stale) return;
        const tags = await loadInspirations(root).then(
          (items) => items.flatMap((item) => item.tags),
          () => [],
        );
        if (stale) return;
        setReady({
          item,
          knownTags: [...new Set([...tags, ...loadedLibraryTags(Settings.literatureLibraryPath)])],
        });
      },
      () => {
        if (!stale) close.current();
      },
    );
    return () => {
      stale = true;
    };
  }, [root, source]);
  useEffect(() => {
    const element = card.current;
    if (!element) return;
    const measure = () => setHeight(element.offsetHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const width = Math.min(400, bounds.width - 16);
  const left = Math.max(8, Math.min(frame.left, bounds.width - width - 8));
  const top = Math.max(8, Math.min(frame.bottom + 8, bounds.height - height - 8));
  return (
    <div
      ref={card}
      role="dialog"
      aria-label={t("snip.title")}
      className="bg-popover text-popover-foreground absolute z-50 flex flex-col gap-2 overflow-y-auto rounded-[10px] border p-2 shadow-xl [&>*]:shrink-0"
      style={{ left, top, width, maxHeight: Math.max(0, bounds.height - 16) }}
      onPointerDown={(event) => event.stopPropagation()}
    >
      {ready ? (
        <InspirationComposer
          root={root}
          knownTags={ready.knownTags}
          initialImages={ready.item.images}
          initialSource={ready.item.source}
          savedSnip={{ item: ready.item, document }}
          sourcePinned
          compact
          placeholder={t("snip.placeholder")}
          autoFocus
          onCancel={onClose}
          onSaved={onClose}
        />
      ) : (
        <>
          <SnipHeader document={document} onClose={onClose} />
          <p role="status" className="text-muted-foreground px-1 py-3 text-[12.5px]">
            {t("snip.rendering")}
          </p>
        </>
      )}
    </div>
  );
}

/** 活动 PDF 自己处理框选以保留原文位置，其他 Windows 视图调用同一个桌面框选助手。 */
export function captureOutsidePdf(): void {
  const tab = store.get(activeResourceTabAtom);
  if (tab && "kind" in tab && (tab as { kind: unknown }).kind === "pdf") return;
  if (/Windows/i.test(navigator.userAgent) && "__TAURI_INTERNALS__" in window) {
    void invoke("launch_flash_capture", { capture: true }).catch((error: unknown) => {
      const key = String(error).includes("flashMissing")
        ? "inspiration.flash.missing"
        : "inspiration.flash.launchFailed";
      toast.error(i18next.t(key, { ns: "research" }));
    });
    return;
  }
  toast.info(i18next.t("inspiration.snip.needsPdf", { ns: "research" }));
}

/** PDF、笔记里选中文字后点「记到灵感库」：带着这段原文和页码弹出「记一笔」 */
export function captureSelection(input: {
  kind: "pdf" | "markdown";
  path: string;
  title: string;
  text: string;
  page?: number;
}): Promise<void> {
  const ref = ResearchFolder.isInside(input.path) ? ResearchFolder.toRelative(input.path) : input.path;
  return openQuickCapture({
    kind: input.kind,
    ref,
    title: input.title,
    ...(input.page !== undefined && { page: input.page }),
    quote: input.text.trim().slice(0, 2000),
  });
}

// 同一时间只开一个小窗：连按两次快捷键不叠两层
let captureOpen = false;

/**
 * 「记一笔」小窗：在 PDF、笔记、白板里随手记，记完留在原来的页面。
 * 出处自动带上正在读的文件和页码（选中了字的话连原文一起），调用方也可以直接给出处。
 */
export async function openQuickCapture(source: InspirationSource | undefined = currentReadingSource()) {
  const root = ResearchFolder.getRoot();
  if (!root) {
    toast.warning(i18next.t("inspiration.noProject", { ns: "research" }));
    return;
  }
  if (captureOpen) return;
  captureOpen = true;
  let tags: string[] = [];
  try {
    tags = (await loadInspirations(root)).flatMap((item) => item.tags);
  } catch (cause) {
    // 灵感库读不了（文件坏了）：小窗照开，提示一句；记的时候会再说为什么记不了
    showInspirationError(cause);
  }
  const knownTags = [...new Set([...tags, ...loadedLibraryTags(Settings.literatureLibraryPath)])];
  OverlayHost.open(
    <CaptureDialog root={root} knownTags={knownTags} source={source} onClosed={() => (captureOpen = false)} />,
  );
}
