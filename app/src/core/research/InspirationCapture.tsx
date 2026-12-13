import { OverlayHost } from "@/components/overlay-host";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { activeResourceTabAtom, store } from "@/state";
import { cn } from "@/utils/cn";
import i18next from "i18next";
import { CornerDownLeft, ImagePlus, MessageCircle, Quote, X } from "lucide-react";
import { useEffect, useRef, useState, type ClipboardEvent, type DragEvent } from "react";
import { toast } from "sonner";
import { boardName } from "./BoardPicker";
import {
  addInspiration,
  INSPIRATION_ATTACHMENT_DIRECTORY,
  INSPIRATION_KINDS,
  loadInspirations,
  MAX_INSPIRATION_IMAGES,
  MAX_INSPIRATION_LINKS,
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
  KIND_TEXT,
  matchTags,
  showInspirationError,
  SourceStrip,
  TagSuggestions,
  useInspirationText,
} from "./InspirationCard";
import { describeLink, findUrls, formatVideoTime, parseVideoTime, parseWebUrl } from "./InspirationLinks";
import { loadedLibraryTags } from "./Library";
import { importProjectImages, pasteProjectImage, storeProjectImage } from "./NodeRecordMedia";
import { readingContextAtom } from "./ReadingContext";
import { ResearchFolder } from "./ResearchFolder";

/*
 * 记一条灵感的输入框：灵感库页顶上一个，「记一笔」小窗里一个，是同一个组件。
 * 正文里打 # 弹出已有标签；贴链接、贴截图、拖图片进来都在这里。
 * 出处只有一个，链接可以有多个：贴的第一个链接当出处；没贴链接时用正在读的 PDF、笔记或白板。
 */

interface Draft {
  kind: InspirationKind;
  text: string;
  images: InspirationImage[];
  source?: InspirationSource;
  /** 出处是按正在读的文件自动带上的：再贴链接时让给链接 */
  sourceIsContext: boolean;
  links: InspirationLink[];
}

const emptyDraft = (source?: InspirationSource): Draft => ({
  kind: "idea",
  text: "",
  images: [],
  source,
  // 带着选中的原文来的，是用户自己选的出处，不让给链接
  sourceIsContext: !!source && !source.quote,
  links: [],
});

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
  const relative = (path: string) => (ResearchFolder.isInside(path) ? ResearchFolder.toRelative(path) : path);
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

export function InspirationComposer({
  root,
  knownTags,
  initialSource,
  autoFocus,
  collapsible,
  onSaved,
  onCancel,
}: {
  root: string;
  knownTags: string[];
  initialSource?: InspirationSource;
  autoFocus?: boolean;
  /** 灵感库页顶上那个：平时一行，点进去才展开 */
  collapsible?: boolean;
  onSaved?: (item: Inspiration) => void;
  onCancel?: () => void;
}) {
  const t = useInspirationText();
  const [draft, setDraft] = useState(() => emptyDraft(initialSource));
  const [focused, setFocused] = useState(false);
  const [busy, setBusy] = useState(false);
  const [caret, setCaret] = useState(0);
  const [active, setActive] = useState(0);
  const [suggestionsClosed, setSuggestionsClosed] = useState(false);
  const [otherSource, setOtherSource] = useState<string | null>(null);
  const [quoteOpen, setQuoteOpen] = useState(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const container = useRef<HTMLDivElement>(null);

  const typing = focused && !suggestionsClosed ? tagBeforeCaret(draft.text, caret) : undefined;
  const suggestions = typing ? matchTags(knownTags, typing.query) : [];
  const hasContent =
    !!draft.text.trim() ||
    draft.images.length > 0 ||
    draft.links.length > 0 ||
    (!!draft.source && !draft.sourceIsContext);
  const expanded = !collapsible || focused || hasContent || otherSource !== null;

  useEffect(() => {
    if (autoFocus) field.current?.focus({ preventScroll: true });
  }, [autoFocus]);
  // 输入框高度跟着字数长，最多十来行
  useEffect(() => {
    const element = field.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${Math.min(element.scrollHeight + 2, 240)}px`;
  }, [draft.text, expanded]);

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

  const addImages = async (load: () => Promise<{ path: string; width: number; height: number }[]>) => {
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
          images.push({ path: image.path, width: image.width, height: image.height, alt: "" });
        }
        return { ...current, images };
      });
    } catch (cause) {
      showInspirationError(cause);
    } finally {
      setBusy(false);
    }
  };
  const storeFiles = (files: File[]) =>
    addImages(async () => {
      const stored = [];
      for (const file of files.slice(0, MAX_INSPIRATION_IMAGES - draft.images.length)) {
        stored.push(
          await storeProjectImage(
            root,
            INSPIRATION_ATTACHMENT_DIRECTORY,
            new Uint8Array(await file.arrayBuffer()),
            file.name,
          ),
        );
      }
      return stored;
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
      if (files.length) void storeFiles(files);
      else
        void addImages(async () => {
          const image = await pasteProjectImage(root, INSPIRATION_ATTACHMENT_DIRECTORY);
          if (!image) toast.error(t("noClipboardImage"));
          return image ? [image] : [];
        });
      return;
    }
    const pasted = event.clipboardData.getData("text/plain").trim();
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
      void storeFiles(files);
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

  const submit = async () => {
    if (busy) return;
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
    if (!ready.text.trim() && !ready.images.length && !ready.links.length && (!ready.source || ready.sourceIsContext))
      return;
    setBusy(true);
    try {
      const item = await addInspiration(root, {
        kind: ready.kind,
        text: ready.text,
        images: ready.images,
        source: ready.source,
        links: ready.links,
      });
      setDraft(emptyDraft(collapsible ? undefined : initialSource));
      setOtherSource(null);
      setQuoteOpen(false);
      onSaved?.(item);
    } catch (cause) {
      showInspirationError(cause);
    } finally {
      setBusy(false);
    }
  };

  const source = draft.source;
  return (
    <div
      ref={container}
      className={cn(
        "bg-card flex flex-col rounded-[8px] border transition-shadow",
        expanded && collapsible && "shadow-[0_4px_16px_rgb(0_0_0/0.08)]",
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
          placeholder={t("composerPlaceholder")}
          className={cn(
            "max-h-60 min-h-9 resize-none border-0 bg-transparent px-3 py-2 text-[13px] shadow-none focus-visible:ring-0 md:text-[13px] dark:bg-transparent",
          )}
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
              onCancel();
            }
          }}
        />
        <div className="px-3">
          <TagSuggestions tags={suggestions} active={active} onPick={pickTag} />
        </div>
      </div>
      {expanded && (
        <div className="flex flex-col gap-2 px-3 pb-2">
          {draft.images.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {draft.images.map((image) => (
                <ImageThumb key={image.path} root={root} image={image} className="group/image h-[50px] w-[86px]">
                  <button
                    type="button"
                    aria-label={t("removeImage")}
                    className="absolute top-0.5 right-0.5 hidden cursor-pointer rounded bg-black/60 p-0.5 text-white group-hover/image:block"
                    onClick={() =>
                      update((current) => ({
                        ...current,
                        images: current.images.filter((other) => other.path !== image.path),
                      }))
                    }
                  >
                    <X className="size-3" />
                  </button>
                </ImageThumb>
              ))}
            </div>
          )}
          {source && (
            <SourceStrip
              source={source}
              onRemove={() => update((current) => ({ ...current, source: undefined, sourceIsContext: false }))}
              trailing={
                source.kind === "video" && (
                  <input
                    key={source.time ?? "none"}
                    aria-label={t("videoTime")}
                    defaultValue={source.time === undefined ? "" : formatVideoTime(source.time)}
                    placeholder={t("videoTimePlaceholder")}
                    className="bg-card text-foreground h-[18px] w-16 rounded-[4px] border px-1 text-[12px] tabular-nums outline-none"
                    onBlur={(event) => {
                      const time = parseVideoTime(event.target.value);
                      update((current) =>
                        current.source ? { ...current, source: { ...current.source, time } } : current,
                      );
                    }}
                  />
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
          <div className="flex items-center gap-0.5 border-t pt-2">
            {INSPIRATION_KINDS.map((kind) => {
              const Icon = KIND_ICONS[kind];
              return (
                <button
                  key={kind}
                  type="button"
                  aria-pressed={draft.kind === kind}
                  className={cn(
                    "flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[12px]",
                    draft.kind === kind ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
                  )}
                  onClick={() => update((current) => ({ ...current, kind }))}
                >
                  <Icon className={cn("size-3.5", KIND_TEXT[kind])} />
                  {t(`kinds.${kind}`)}
                </button>
              );
            })}
            <span className="bg-border mx-1 h-4 w-px" />
            <Button
              variant="ghost"
              size="icon"
              disabled={busy || draft.images.length >= MAX_INSPIRATION_IMAGES}
              aria-label={t("addImage")}
              title={t("addImageHint")}
              className="text-muted-foreground size-6 rounded-[6px] [&_svg]:size-3.5"
              onClick={() =>
                void addImages(() =>
                  importProjectImages(
                    root,
                    INSPIRATION_ATTACHMENT_DIRECTORY,
                    MAX_INSPIRATION_IMAGES - draft.images.length,
                  ),
                )
              }
            >
              <ImagePlus />
            </Button>
            {source ? (
              !source.quote &&
              !quoteOpen && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t("addQuote")}
                  title={t("addQuote")}
                  className="text-muted-foreground size-6 rounded-[6px] [&_svg]:size-3.5"
                  onClick={() => setQuoteOpen(true)}
                >
                  <Quote />
                </Button>
              )
            ) : (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("otherSource")}
                title={t("otherSourceHint")}
                className="text-muted-foreground size-6 rounded-[6px] [&_svg]:size-3.5"
                onClick={() => setOtherSource((current) => current ?? "")}
              >
                <MessageCircle />
              </Button>
            )}
            <span className="text-muted-foreground ml-auto hidden text-[11.5px] sm:inline">{t("enterToSave")}</span>
            <Button
              size="sm"
              disabled={busy}
              className="ml-2 h-6 gap-1 rounded-[6px] px-2 text-[12px]"
              onClick={() => void submit()}
            >
              <CornerDownLeft className="size-3" />
              {t("add")}
            </Button>
          </div>
        </div>
      )}
    </div>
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
