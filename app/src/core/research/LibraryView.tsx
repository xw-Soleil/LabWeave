import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Textarea } from "@/components/ui/textarea";
import { Settings } from "@/core/service/Settings";
import { TabWorkspace } from "@/core/TabWorkspace";
import { store, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import { isMac } from "@/utils/platform";
import { open as shellOpen } from "@tauri-apps/plugin-shell";
import { useAtomValue } from "jotai";
import {
  ArrowDown,
  ArrowUp,
  Book,
  BookOpen,
  Check,
  ChevronDown,
  ChevronRight,
  CloudSync,
  FileClock,
  Files,
  FileText,
  Folder,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  GraduationCap,
  Inbox,
  Languages,
  LayoutDashboard,
  Library,
  MoreHorizontal,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Plus,
  Presentation,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  WandSparkles,
  X,
  type LucideIcon,
} from "lucide-react";
import i18next from "i18next";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BoardMenu, BoardSubMenu } from "./BoardMenu";
import type { BoardChoice } from "./BoardPicker";
import { documentKey } from "./DocumentFile";
import { documentError, openDocumentFile } from "./DocumentTab";
import {
  addCollection,
  addItemsToCollection,
  countLibrary,
  createItem,
  createLibrary,
  deleteTrashedItems,
  moveItemsToCollection,
  queryLibrary,
  removeCollection,
  removeItemsFromCollection,
  renameCollection,
  restoreItem,
  trashItem,
  updateItem,
  useLibrary,
  type LibraryItem,
  type LibrarySnapshot,
  type ReadStatus,
} from "./Library";
import type { LibraryItemPatch } from "./LibraryFormat";
import {
  downloadPaperPdf,
  findPaperId,
  lookupChanges,
  lookupItem,
  lookupPaperForImport,
  recognizePdf,
} from "./LibraryLookup";
import { libraryAddRequestAtom, type LibraryWorkspaceProps } from "./LibraryTab";
import { open as openDialog } from "@tauri-apps/plugin-dialog";
import ZoteroSyncDialog from "./ZoteroSyncDialog";

const sendPdfToBoard = (pdfPath: string, board: BoardChoice) =>
  import("./LibraryToBoard").then((module) => module.sendLibraryPdfToBoard(pdfPath, board));

type Scope = { kind: "all" } | { kind: "collection"; path: string } | { kind: "unfiled" } | { kind: "trash" };
type SortKey = "title" | "authors" | "year" | "status" | "added";
type Sort = { key: SortKey; direction: "asc" | "desc" };

const STATUSES: ReadStatus[] = ["unread", "toRead", "reading", "read"];
const STATUS_COLOR: Record<ReadStatus, string> = {
  unread: "text-muted-foreground",
  toRead: "text-orange-600 dark:text-orange-400",
  reading: "text-sky-600 dark:text-sky-400",
  read: "text-emerald-600 dark:text-emerald-400",
};
const STATUS_DOT: Record<ReadStatus, string> = {
  unread: "bg-muted-foreground/50",
  toRead: "bg-orange-500",
  reading: "bg-sky-500",
  read: "bg-emerald-500",
};
const ITEM_TYPE_ICONS: [RegExp, LucideIcon, string][] = [
  [/会议|conference|proceeding/i, Presentation, "text-orange-500"],
  [/预印|preprint|arxiv/i, FileClock, "text-violet-500"],
  [/书|book/i, Book, "text-amber-700 dark:text-amber-500"],
  [/学位|thesis|dissertation/i, GraduationCap, "text-teal-600"],
];
function itemTypeIcon(itemType?: string): [LucideIcon, string] {
  const hit = itemType ? ITEM_TYPE_ICONS.find(([pattern]) => pattern.test(itemType)) : undefined;
  return hit ? [hit[1], hit[2]] : [FileText, "text-sky-600 dark:text-sky-400"];
}

const LAYOUT_KEY = "labweave.libraryLayout";
/** 列表第一眼先画这么多行（够铺满一屏），其余的紧接着补上 */
const FIRST_SCREEN = 30;
type LibraryPanel = "tree" | "info";
function storedLayout(defaultInfo: boolean) {
  const defaults = { tree: true, info: defaultInfo };
  try {
    const parsed = JSON.parse(globalThis.localStorage?.getItem(LAYOUT_KEY) ?? "{}");
    return {
      tree: typeof parsed?.tree === "boolean" ? parsed.tree : defaults.tree,
      info: typeof parsed?.info === "boolean" ? parsed.info : defaults.info,
    };
  } catch {
    return defaults;
  }
}

/**
 * 文献库页的文案。React 显示文字时自己会转义，这里关掉 i18next 那一层转义，
 * 否则路径里的 / 会显示成 &#x2F;。
 */
function useLibraryText() {
  const { t } = useTranslation("research");
  return useCallback(
    (key: string, options?: Record<string, unknown>): string =>
      t(key, { ...options, interpolation: { escapeValue: false } }) as string,
    [t],
  );
}

/** 导入时读 PDF 出的错（pdf.xxx）：阅读器已有说法的用阅读器的，其余的用文献库自己的 */
const PDF_READER_ERRORS: Record<string, string> = {
  "pdf.timeout": "pdfTimeout",
  "pdf.locked": "pdfLocked",
  "pdf.tooLarge": "pdfTooLarge",
};
const PDF_IMPORT_ERRORS: Record<string, string> = {
  "pdf.readFailed": "pdfReadFailed",
  "pdf.copyNotAllowed": "pdfCopyNotAllowed",
};

/** 文献库的错误代码（library.xxx）翻成中文，其他的交给文档的错误翻译 */
function libraryError(error: unknown): string {
  const code = error instanceof Error ? error.message : String(error);
  if (PDF_READER_ERRORS[code]) return documentError(new Error(PDF_READER_ERRORS[code]));
  const key = code.startsWith("library.") ? code.slice("library.".length) : PDF_IMPORT_ERRORS[code];
  return key
    ? i18next.t(`library.errors.${key}`, {
        ns: "research",
        defaultValue: i18next.t("library.errors.readFailed", { ns: "research" }),
      })
    : documentError(error);
}
const reportError = (error: unknown) => toast.error(libraryError(error));

/** 「联网补全信息」：空着的直接补上；和现有内容不一样的，列出来问过再改 */
async function completeItem(root: string, item: LibraryItem, t: ReturnType<typeof useLibraryText>) {
  const working = toast.loading(t("library.lookup.searching"));
  const found = await lookupItem(item).finally(() => toast.dismiss(working));
  const { fill, replace } = lookupChanges(item, found);
  const names = (patch: LibraryItemPatch) =>
    Object.keys(patch)
      .map((field) => t(`library.fields.${field}`))
      .join(t("library.lookup.separator"));
  const show = (value: unknown) => {
    const text = [value].flat().join("; ");
    return text.length > 80 ? `${text.slice(0, 80)}…` : text;
  };
  let patch = fill;
  if (Object.keys(replace).length) {
    const title = t("library.lookup.differTitle");
    const lines = [
      t("library.lookup.differDescription", { title: item.title }),
      ...Object.entries(replace).map(([field, value]) =>
        t("library.lookup.differLine", {
          field: t(`library.fields.${field}`),
          old: show(item[field as keyof LibraryItemPatch]),
          new: show(value),
        }),
      ),
    ];
    const cancel = { id: "cancel", label: t("library.lookup.cancel"), variant: "ghost" } as const;
    const useFound = { id: "replace", label: t("library.lookup.useFound") } as const;
    const answer = Object.keys(fill).length
      ? await Dialog.buttons(title, [...lines, t("library.lookup.willFill", { fields: names(fill) })].join("\n"), [
          cancel,
          { id: "fill", label: t("library.lookup.fillOnly"), variant: "outline" },
          useFound,
        ])
      : await Dialog.buttons(title, lines.join("\n"), [cancel, useFound]);
    if (answer === "cancel") return;
    if (answer === "replace") patch = { ...fill, ...replace };
  }
  if (!Object.keys(patch).length) {
    toast.info(t("library.lookup.upToDate"));
    return;
  }
  await updateItem(root, item.key, patch);
  toast.success(t("library.lookup.completed", { fields: names(patch) }));
}
/** 点一下只选这篇；按住 ⌘（Ctrl）点是加选或去掉；按住 Shift 点是从上次点的那篇连选到这篇 */
type SelectMode = "one" | "toggle" | "range";
const clickMode = (event: { metaKey: boolean; ctrlKey: boolean; shiftKey: boolean }): SelectMode =>
  (isMac ? event.metaKey : event.ctrlKey) ? "toggle" : event.shiftKey ? "range" : "one";
/** 正拖着的文献：拖了几篇、鼠标在哪、底下是哪个分类、是不是按着 Option（Alt）要移动 */
type ItemDrag = { count: number; title: string; x: number; y: number; target?: string; move: boolean };
/** 列表、右键菜单对一批文献做的事，都由文献库页统一处理 */
interface ItemActions {
  addTo: (keys: string[], path: string, move?: boolean) => void;
  removeFrom: (keys: string[]) => void;
  setStatus: (keys: string[], status: ReadStatus) => void;
  trash: (keys: string[]) => void;
  restore: (keys: string[]) => void;
  deleteForever: (items: LibraryItem[], emptying?: boolean) => void;
}

/** 永久删除前先把这些文献开着的标签页关掉；有没保存的改动、用户又不关的，就不删 */
async function closeTabsIn(dirs: string[]): Promise<boolean> {
  const inside = (path: string) => dirs.some((dir) => documentKey(path).startsWith(`${documentKey(dir)}/`));
  for (const tab of store.get(tabsAtom)) {
    const path = (tab as { path?: unknown }).path;
    if (typeof path !== "string" || tab.closing || !inside(path)) continue;
    if ((await TabWorkspace.close(tab.id)) === false) return false;
  }
  return true;
}

// 左栏是会滚动的竖排弹性布局，不加 shrink-0 时分类一多，直接放在里面的「我的文库」「未分类条目」「回收站」会被压矮
const PANE_ROW = "group flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md pr-1.5 text-[13px] select-none";
const PANE_IDLE = "text-foreground/80 hover:bg-foreground/[0.05]";
const PANE_ACTIVE = "bg-foreground/[0.08] text-foreground";

export default function LibraryView(props: LibraryWorkspaceProps) {
  const t = useLibraryText();
  const [root, setRoot] = Settings.use("literatureLibraryPath");
  const chooseRoot = async () => {
    const path = await openDialog({ directory: true, title: t("library.chooseTitle") });
    if (path) setRoot(path);
  };
  if (!root)
    return (
      <div className="bg-background flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <Library className="text-muted-foreground/60 size-12" strokeWidth={1.25} />
        <div className="flex max-w-sm flex-col gap-1.5">
          <h2 className="text-base font-semibold">{t("library.emptyTitle")}</h2>
          <p className="text-muted-foreground text-sm">{t("library.emptyHint")}</p>
        </div>
        <Button onClick={() => void chooseRoot().catch(reportError)}>
          <FolderOpen data-icon="inline-start" />
          {t("library.chooseFolder")}
        </Button>
      </div>
    );
  return <LibraryBrowser key={root} root={root} onChangeRoot={() => void chooseRoot().catch(reportError)} {...props} />;
}

function LibraryBrowser({
  root,
  onChangeRoot,
  floating = false,
  focused = false,
  chatShown = false,
  onHideChat,
}: LibraryWorkspaceProps & { root: string; onChangeRoot: () => void }) {
  const t = useLibraryText();
  const pane = useRef<HTMLDivElement>(null);
  const library = useLibrary(root, pane);
  const { loading, error, checkForChanges, refresh, reloadAll } = library;
  const snapshot = library.snapshot ?? undefined;
  const [scope, setScope] = useState<Scope>({ kind: "all" });
  const [tags, setTags] = useState<string[]>([]);
  const [status, setStatus] = useState<ReadStatus>();
  const [text, setText] = useState("");
  // 看一个有子分类的分类时：「全部」连子分类里的一起列出来，「仅本级」只列直接放在这一层的（和 Obsidian 文献库插件一样）
  const [directOnly, setDirectOnly] = useState(false);
  const [sort, setSort] = useState<Sort>({ key: "title", direction: "asc" });
  // 选中的文献，可以多篇；最后一个是「当前」这篇，键盘上下键从它开始走
  const [marked, setMarked] = useState<string[]>([]);
  /** 按住 Shift 连选时的起点 */
  const anchor = useRef("");
  const setSelected = (key: string) => {
    anchor.current = key;
    setMarked(key ? [key] : []);
  };
  const [drag, setDrag] = useState<ItemDrag>();
  const draggedJustNow = useRef(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [layout, setLayout] = useState(() => storedLayout(!floating));
  const [syncOpen, setSyncOpen] = useState(false);
  const [width, setWidth] = useState(Infinity);
  const [priority, setPriority] = useState<LibraryPanel>("tree");
  const [overlay, setOverlay] = useState<LibraryPanel>();
  // 以实际可用宽度计算，分屏和打开聊天都会改变它。收窄或进入专注时保留原先的面板偏好。
  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(entry.contentRect.width);
    });
    if (pane.current) observer.observe(pane.current);
    return () => observer.disconnect();
  }, []);
  const compact = width < 700 || focused;
  useEffect(() => setOverlay(undefined), [compact, focused]);
  useEffect(() => {
    if (chatShown) setOverlay(undefined);
  }, [chatShown]);
  const wantsInfo = layout.info && !chatShown;
  const showTree = compact ? overlay === "tree" : layout.tree && (!wantsInfo || width >= 950 || priority === "tree");
  const showInfo = compact ? overlay === "info" && !chatShown : wantsInfo && (!showTree || width >= 950);
  const toggleLayout = (part: LibraryPanel) => {
    const showing = part === "tree" ? showTree : showInfo;
    if (part === "info" && chatShown) onHideChat?.();
    if (compact) {
      setOverlay(showing ? undefined : part);
      if (focused || part !== "info" || !chatShown) return;
    }
    if (!showing) setPriority(part);
    const next = { ...layout, [part]: !showing };
    setLayout(next);
    globalThis.localStorage?.setItem(LAYOUT_KEY, JSON.stringify(next));
  };

  const filter = useMemo(
    () => ({
      search: text,
      tags,
      status,
      trashed: scope.kind === "trash",
      unfiled: scope.kind === "unfiled",
      collection: scope.kind === "collection" ? scope.path : undefined,
      direct: directOnly,
    }),
    [text, tags, status, scope, directOnly],
  );
  // 正在看的分类有子分类时，「全部」和「仅本级」各有几篇；没有子分类就没有这两个按钮
  const levels = useMemo(() => {
    const path = scope.kind === "collection" ? scope.path : undefined;
    if (!path || !snapshot?.collections.some((value) => value.startsWith(`${path}/`))) return undefined;
    const base = { trashed: false, collection: path };
    return {
      all: queryLibrary(snapshot, base).length,
      direct: queryLibrary(snapshot, { ...base, direct: true }).length,
    };
  }, [snapshot, scope]);
  const items = useMemo(() => (snapshot ? queryLibrary(snapshot, filter, sort) : []), [snapshot, filter, sort]);
  /** 选中刚加进来的文献。现在的筛选条件会把它挡住时，先回到「我的文库」、清掉筛选，保证看得到它 */
  const reveal = (item: LibraryItem) => {
    if (snapshot && !queryLibrary({ ...snapshot, items: [item] }, filter).length) {
      setScope({ kind: "all" });
      setTags([]);
      setStatus(undefined);
      setText("");
    }
    setSelected(item.key);
  };
  const counts = useMemo(() => (snapshot ? countLibrary(snapshot) : undefined), [snapshot]);
  // 只算当前列表里还看得到的：换了筛选条件、条目被删掉之后，不能对看不见的条目动手
  const picked = useMemo(() => {
    const shown = new Set(items.map((item) => item.key));
    return marked.filter((key) => shown.has(key));
  }, [items, marked]);
  const current = picked.length === 1 ? items.find((item) => item.key === picked[0]) : undefined;
  const select = (key: string, mode: SelectMode) => {
    const from = items.findIndex((item) => item.key === anchor.current);
    const to = items.findIndex((item) => item.key === key);
    if (mode === "range" && from >= 0 && to >= 0) {
      const range = items.slice(Math.min(from, to), Math.max(from, to) + 1).map((item) => item.key);
      setMarked(from <= to ? range : range.reverse());
    } else if (mode === "toggle") {
      anchor.current = key;
      setMarked(picked.includes(key) ? picked.filter((value) => value !== key) : [...picked, key]);
    } else setSelected(key);
  };

  // 失败了也重读一遍：批量操作可能已经做了一部分
  const run = (task: () => Promise<unknown>) => void task().catch(reportError).then(refresh).catch(reportError);
  const targetCollections = scope.kind === "collection" ? [scope.path] : [];
  const fromCollection = scope.kind === "collection" ? scope.path : undefined;
  const collectionName = (path: string) => path.split("/").at(-1)!;
  const actions: ItemActions = {
    addTo: (keys, path, move = false) =>
      run(async () => {
        if (move && fromCollection && fromCollection !== path) {
          await moveItemsToCollection(root, keys, fromCollection, path, directOnly);
          toast.success(t("library.movedToCollection", { count: keys.length, name: collectionName(path) }));
        } else {
          await addItemsToCollection(root, keys, path);
          toast.success(t("library.addedToCollection", { count: keys.length, name: collectionName(path) }));
        }
      }),
    removeFrom: (keys) => run(() => removeItemsFromCollection(root, keys, fromCollection!, directOnly)),
    setStatus: (keys, value) =>
      run(async () => {
        for (const key of keys) await updateItem(root, key, { status: value });
      }),
    trash: (keys) =>
      run(async () => {
        for (const key of keys) await trashItem(root, key);
      }),
    restore: (keys) =>
      run(async () => {
        for (const key of keys) await restoreItem(root, key);
      }),
    deleteForever: (targets, emptying = false) =>
      run(async () => {
        if (!targets.length) return;
        const answer = await Dialog.buttons(
          emptying
            ? t("library.emptyTrashTitle")
            : targets.length === 1
              ? t("library.deleteTitle", { title: targets[0].title })
              : t("library.deleteManyTitle", { count: targets.length }),
          emptying ? t("library.emptyTrashHint", { count: targets.length }) : t("library.deleteHint"),
          [
            { id: "cancel", label: t("library.lookup.cancel"), variant: "ghost" },
            {
              id: "delete",
              label: t(emptying ? "library.emptyTrash" : "library.deletePermanently"),
              variant: "destructive",
            },
          ],
        );
        if (answer !== "delete" || !(await closeTabsIn(targets.map((item) => item.dir)))) return;
        await deleteTrashedItems(
          root,
          targets.map((item) => item.key),
        );
        toast.success(t("library.deleted", { count: targets.length }));
      }),
  };
  const emptyTrash = () =>
    actions.deleteForever(
      (snapshot?.items ?? []).filter((item) => item.trashed),
      true,
    );

  // 和文件栏一样用指针事件拖：Windows 上系统的拖放目标会吃掉 HTML5 的拖放事件
  const startDrag = (event: PointerEvent<HTMLElement>, key: string) => {
    if (event.button !== 0 || scope.kind === "trash" || (event.target as Element).closest("button")) return;
    const row = event.currentTarget;
    const { pointerId, clientX: startX, clientY: startY } = event;
    const keys = picked.includes(key) ? picked : [key];
    const title = items.find((item) => item.key === key)?.title ?? "";
    let dragging = false;
    let last: ItemDrag | undefined;
    const collectionAt = (x: number, y: number) =>
      document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-library-collection]")?.dataset.libraryCollection;
    const show = (next: ItemDrag | undefined) => {
      last = next;
      setDrag(next);
    };
    const onMove = (move: globalThis.PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < 5) return;
        dragging = true;
        row.setPointerCapture(pointerId);
        if (!picked.includes(key)) setSelected(key);
      }
      show({
        count: keys.length,
        title,
        x: move.clientX,
        y: move.clientY,
        target: collectionAt(move.clientX, move.clientY),
        move: move.altKey,
      });
    };
    const finish = (drop: globalThis.PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("keyup", onKey, true);
      show(undefined);
      if (!dragging) return;
      // 松手后浏览器还会补一次点击，别让它把多选变回单选
      draggedJustNow.current = true;
      setTimeout(() => {
        draggedJustNow.current = false;
      }, 0);
      const target = drop && collectionAt(drop.clientX, drop.clientY);
      if (target) actions.addTo(keys, target, drop.altKey);
    };
    const onUp = (up: globalThis.PointerEvent) => {
      if (up.pointerId === pointerId) finish(up);
    };
    const onCancel = (cancel: globalThis.PointerEvent) => {
      if (cancel.pointerId === pointerId) finish(null);
    };
    const onKey = (pressed: globalThis.KeyboardEvent) => {
      if (!dragging) return;
      if (pressed.key === "Escape" && pressed.type === "keydown") {
        pressed.preventDefault();
        pressed.stopPropagation();
        finish(null);
      } else if (last) show({ ...last, move: pressed.altKey });
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("keyup", onKey, true);
  };
  const choosePaper = async (matches: LibraryItem[]): Promise<LibraryItem | "cancel" | "new"> => {
    const answer = await Dialog.buttons(
      t("library.lookup.duplicateTitle"),
      [t("library.lookup.duplicateDescription"), ...matches.map((item) => `${item.title}\n${item.dir}`)].join("\n"),
      [
        { id: "cancel", label: t("library.lookup.cancel"), variant: "ghost" },
        { id: "new", label: t("library.lookup.addAnyway"), variant: "outline" },
        ...matches.map((item, index) => ({
          id: String(index),
          label: matches.length === 1 ? t("library.lookup.useExisting") : item.key,
        })),
      ],
    );
    if (answer === "new" || answer === "cancel") return answer;
    const match = matches[Number(answer)];
    if (!items.some((item) => item.key === match.key)) {
      setScope({ kind: "all" });
      setTags([]);
      setStatus(undefined);
      setText("");
    }
    setSelected(match.key);
    return match;
  };
  const importPdf = () =>
    run(async () => {
      const pdf = await openDialog({
        title: t("library.importTitle"),
        filters: [{ name: "PDF", extensions: ["pdf"] }],
      });
      if (!pdf) return;
      const name = pdf
        .split(/[\\/]/)
        .at(-1)!
        .replace(/\.pdf$/i, "");
      // 和 Zotero 一样先认出是哪篇，再建条目：这样文件夹名是「作者年份标题」，不是下载时的文件名
      const working = toast.loading(t("library.lookup.reading", { name }));
      const found = await recognizePdf(pdf).finally(() => toast.dismiss(working));
      const fields = { ...found.fields, title: found.fields.title || name, collections: targetCollections };
      const item = await createItem(root, fields, pdf, choosePaper);
      if (!item) return;
      reveal(item);
      if (found.source === "online") toast.success(t("library.lookup.found", { title: item.title }));
      else
        toast.warning(
          [
            found.problem ? libraryError(found.problem) : "",
            t(found.source === "pdf" ? "library.lookup.fromPdf" : "library.lookup.none"),
          ]
            .filter(Boolean)
            .join(" "),
        );
    });
  const addById = (prefill = "") =>
    run(async () => {
      const input = await Dialog.input(t("library.addById"), t("library.addByIdHint"), {
        placeholder: t("library.addByIdPlaceholder"),
        defaultValue: prefill,
      });
      if (!input?.trim()) return;
      const working = toast.loading(t("library.lookup.searching"));
      const found = await lookupPaperForImport(findPaperId(input.trim())).finally(() => toast.dismiss(working));
      const fields = { ...found.fields, collections: targetCollections };
      let problem: unknown;
      const getPdf = async () => {
        const downloading = toast.loading(t("library.lookup.downloading"));
        try {
          return await downloadPaperPdf(found);
        } catch (error) {
          problem = error;
          return undefined;
        } finally {
          toast.dismiss(downloading);
        }
      };
      const item = await createItem(root, fields, getPdf, choosePaper);
      if (!item) return;
      reveal(item);
      if (problem) {
        toast.warning(t("library.lookup.pdfFailed", { title: item.title, reason: libraryError(problem) }), {
          action: { label: t("library.lookup.openFolder"), onClick: () => void shellOpen(item.dir).catch(reportError) },
        });
      } else toast.success(t("library.lookup.found", { title: item.title }));
    });
  // 灵感卡片上点「加到文献库」：文献库读出来以后弹出添加框，填好那个链接，用户确认了才去查
  const addRequest = useAtomValue(libraryAddRequestAtom);
  useEffect(() => {
    if (!addRequest || !snapshot) return;
    store.set(libraryAddRequestAtom, null);
    addById(addRequest.input);
  }, [addRequest, snapshot, addById]);
  const newItem = () =>
    run(async () => {
      const title = await Dialog.input(t("library.newItemTitle"), "", { placeholder: t("library.fields.title") });
      if (!title?.trim()) return;
      const item = await createItem(root, { title: title.trim(), collections: targetCollections });
      reveal(item);
    });
  const scopeLabel =
    scope.kind === "all"
      ? t("library.all")
      : scope.kind === "unfiled"
        ? t("library.unfiled")
        : scope.kind === "trash"
          ? t("library.trash")
          : scope.path.split("/").join(" / ");

  if (error?.message === "library.manifestMissing" && !snapshot)
    return (
      <div ref={pane} className="bg-background flex h-full flex-col items-center justify-center gap-4 p-8 text-center">
        <Library className="text-muted-foreground/60 size-12" strokeWidth={1.25} />
        <div className="flex max-w-md flex-col gap-1.5">
          <h2 className="text-base font-semibold">{t("library.notLibraryTitle")}</h2>
          <p className="text-muted-foreground text-sm [overflow-wrap:anywhere]">
            {t("library.notLibraryHint", { path: root })}
          </p>
        </div>
        <div className="flex flex-wrap justify-center gap-2">
          <Button onClick={() => run(() => createLibrary(root))}>
            <FolderPlus data-icon="inline-start" />
            {t("library.createHere")}
          </Button>
          <Button variant="outline" onClick={onChangeRoot}>
            {t("library.changeFolder")}
          </Button>
        </div>
      </div>
    );

  return (
    <div
      ref={pane}
      className={cn("relative flex h-full min-h-0 gap-3 text-[13px]", floating ? "bg-muted/30" : "bg-background p-2")}
      onPointerEnter={() => void checkForChanges()}
      onKeyDown={(event) => {
        if (event.key === "Escape" && overlay && !event.defaultPrevented) setOverlay(undefined);
      }}
    >
      {compact && (showTree || showInfo) && (
        <div aria-hidden className="absolute inset-0 z-10 bg-black/10" onClick={() => setOverlay(undefined)} />
      )}
      <aside
        aria-label={t("library.collections")}
        className={cn(
          "pg-board-panel bg-card min-h-0 w-56 max-w-full shrink-0 overflow-hidden",
          !showTree && "hidden",
          compact && "absolute inset-y-0 left-0 z-20",
        )}
      >
        <CollectionPane
          root={root}
          snapshot={snapshot}
          counts={counts}
          scope={scope}
          onScope={(next) => {
            setScope(next);
            setSelected("");
            setOverlay(undefined);
          }}
          run={run}
          onChangeRoot={onChangeRoot}
          dropTarget={drag?.target}
          onEmptyTrash={emptyTrash}
          onClose={() => toggleLayout("tree")}
        >
          <TagPane snapshot={snapshot} counts={counts} selected={tags} onChange={setTags} />
        </CollectionPane>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div className="pg-board-bar @container/tools flex shrink-0 flex-wrap items-center gap-0.5 p-1">
          <ToolButton
            icon={PanelLeft}
            label={t("library.collections")}
            active={showTree}
            onClick={() => toggleLayout("tree")}
          />
          <div className="bg-foreground/[0.04] focus-within:ring-ring/40 mx-1 flex h-8 min-w-20 flex-1 items-center gap-2 rounded-lg px-2.5 focus-within:ring-2">
            <Search className="text-muted-foreground size-3.5 shrink-0" />
            <input
              value={text}
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setText("");
              }}
              placeholder={t("library.searchPlaceholder")}
              aria-label={t("library.searchPlaceholder")}
              className="placeholder:text-muted-foreground min-w-0 flex-1 bg-transparent text-[13px] outline-none"
            />
            {text && (
              <button type="button" aria-label={t("library.clearSearch")} onClick={() => setText("")}>
                <X className="text-muted-foreground size-3.5" />
              </button>
            )}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                size="sm"
                variant="ghost"
                className="gap-1 px-2"
                title={t("library.add")}
                aria-label={t("library.add")}
              >
                <Plus />
                <span className="hidden @md/tools:inline">{t("library.add")}</span>
                <ChevronDown className="hidden size-3 @md/tools:block" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuGroup>
                <DropdownMenuItem onSelect={newItem}>
                  <Plus />
                  {t("library.newItem")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={importPdf}>
                  <Upload />
                  {t("library.importPdf")}
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => addById()}>
                  <WandSparkles />
                  {t("library.addById")}
                </DropdownMenuItem>
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
          <ToolButton
            icon={CloudSync}
            label={t("zoteroSync.title")}
            disabled={!snapshot || loading || !!error}
            onClick={() => setSyncOpen(true)}
          />
          <ToolButton
            icon={RefreshCw}
            label={t("library.refresh")}
            onClick={() => void reloadAll()}
            className={cn(loading && "[&_svg]:animate-spin")}
          />
          <ToolButton
            icon={PanelRight}
            label={t("library.info")}
            active={showInfo}
            onClick={() => toggleLayout("info")}
          />
        </div>
        <div className="flex min-h-0 flex-1 gap-3">
          <div className="@container/selection flex min-w-0 flex-1 flex-col items-center gap-3">
            <section className="pg-board-panel bg-card flex min-h-0 w-full flex-1 flex-col overflow-hidden">
              <div className="text-muted-foreground flex max-h-[30%] min-h-10 shrink-0 flex-wrap items-center gap-2 overflow-y-auto px-4 py-2 text-xs">
                <span className="text-foreground max-w-full truncate text-[13px] font-medium" title={scopeLabel}>
                  {scopeLabel}
                </span>
                <span className="shrink-0 tabular-nums">{t("library.footer", { count: items.length })}</span>
                {!!snapshot?.errors.length && (
                  <span
                    className="text-destructive/80"
                    title={snapshot.errors
                      .map((item) => `${item.key}: ${libraryError(new Error(item.code))}`)
                      .join("\n")}
                  >
                    {t("library.skipped", { count: snapshot.errors.length })}
                  </span>
                )}
                {error && snapshot && <span className="text-destructive/80 truncate">{libraryError(error)}</span>}
                {levels && (
                  <span
                    role="group"
                    aria-label={t("library.levels.label")}
                    className="bg-foreground/[0.05] flex shrink-0 items-center rounded-md p-px"
                  >
                    {(["all", "direct"] as const).map((level) => {
                      const on = directOnly === (level === "direct");
                      return (
                        <button
                          key={level}
                          type="button"
                          aria-pressed={on}
                          title={t(`library.levels.${level}Hint`)}
                          className={cn(
                            "rounded-[5px] px-1.5 py-px tabular-nums transition-colors",
                            on ? "bg-background text-foreground shadow-sm" : "hover:text-foreground",
                          )}
                          onClick={() => setDirectOnly(level === "direct")}
                        >
                          {t(`library.levels.${level}`)} {levels[level]}
                        </button>
                      );
                    })}
                  </span>
                )}
                {status && (
                  <FilterChip onClear={() => setStatus(undefined)}>{t(`library.status.${status}`)}</FilterChip>
                )}
                {tags.map((tag) => (
                  <FilterChip key={tag} onClear={() => setTags(tags.filter((value) => value !== tag))}>
                    #{tag}
                  </FilterChip>
                ))}
                {scope.kind === "trash" && !!counts?.trashed && (
                  <button type="button" className="hover:text-destructive ml-auto shrink-0" onClick={emptyTrash}>
                    {t("library.emptyTrash")}
                  </button>
                )}
              </div>
              <ItemTable
                items={items}
                sort={sort}
                onSort={(key) =>
                  setSort((old) =>
                    old.key === key
                      ? { key, direction: old.direction === "asc" ? "desc" : "asc" }
                      : { key, direction: "asc" },
                  )
                }
                picked={picked}
                onSelect={select}
                onSelectAll={() => setMarked(items.map((item) => item.key))}
                onDragStart={startDrag}
                draggedJustNow={draggedJustNow}
                collections={snapshot?.collections ?? []}
                fromCollection={fromCollection}
                actions={actions}
                expanded={expanded}
                onToggle={(key) =>
                  setExpanded((old) => {
                    const next = new Set(old);
                    if (!next.delete(key)) next.add(key);
                    return next;
                  })
                }
                root={root}
                run={run}
                empty={
                  loading && !snapshot
                    ? t("library.loading")
                    : error
                      ? t("library.loadFailed", { error: libraryError(error) })
                      : levels && directOnly && !levels.direct && levels.all
                        ? t("library.levels.noDirect")
                        : snapshot?.items.length
                          ? t("library.noMatch")
                          : t("library.noItems")
                }
              />
            </section>
            {picked.length > 0 && (
              <div
                role="group"
                aria-label={t("library.selectedCount", { count: picked.length })}
                className="pg-board-bar flex max-w-full shrink-0 flex-wrap items-center justify-center gap-0.5 p-1 [&_svg]:stroke-[1.75]"
              >
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-muted-foreground gap-1 text-xs tabular-nums"
                  title={t("library.clearSelection")}
                  aria-label={t("library.clearSelection")}
                  onClick={() => setSelected("")}
                >
                  {t("library.picked", { count: picked.length })} <X className="size-3.5" />
                </Button>
                <span aria-hidden className="bg-border mx-1 h-4 w-px" />
                {scope.kind === "trash" ? (
                  <Button size="sm" variant="ghost" onClick={() => actions.restore(picked)}>
                    <RotateCcw />
                    {t("library.restore")}
                  </Button>
                ) : current ? (
                  <>
                    {current.pdfPath && (
                      <Button
                        size="sm"
                        variant="ghost"
                        aria-label={t("library.openPdf")}
                        title={t("library.openPdf")}
                        onClick={() => void openDocumentFile(current.pdfPath!).catch(reportError)}
                      >
                        <FileText />
                        <span className="hidden @md/selection:inline">{t("library.openPdf")}</span>
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("library.openNote")}
                      title={t("library.openNote")}
                      onClick={() => void openDocumentFile(current.notePath).catch(reportError)}
                    >
                      <NotebookPen />
                      <span className="hidden @md/selection:inline">{t("library.openNote")}</span>
                    </Button>
                    {current.pdfPath && (
                      <BoardMenu onPick={(board) => void sendPdfToBoard(current.pdfPath!, board).catch(reportError)}>
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={t("library.sendToBoard")}
                          title={t("library.sendToBoard")}
                        >
                          <LayoutDashboard />
                          <span className="hidden @md/selection:inline">{t("library.sendToBoard")}</span>
                        </Button>
                      </BoardMenu>
                    )}
                  </>
                ) : (
                  <Button size="sm" variant="ghost" onClick={() => actions.trash(picked)}>
                    <Trash2 />
                    {t("library.moveToTrash")}
                  </Button>
                )}
                <ItemMenu
                  items={current ? [current] : items.filter((entry) => picked.includes(entry.key))}
                  root={root}
                  run={run}
                  collections={snapshot?.collections ?? []}
                  fromCollection={fromCollection}
                  actions={actions}
                />
              </div>
            )}
          </div>
          {showInfo && (
            <aside
              aria-label={t("library.info")}
              className={cn(
                "pg-board-panel bg-card flex min-h-0 w-72 max-w-full shrink-0 flex-col overflow-hidden",
                compact && "absolute inset-y-0 right-0 z-20",
              )}
            >
              <div className="flex h-10 shrink-0 items-center justify-between border-b pr-2 pl-4 font-medium">
                {t("library.info")}
                <Button
                  size="icon"
                  variant="ghost"
                  className="size-6"
                  aria-label={t("library.closeInfo")}
                  onClick={() => toggleLayout("info")}
                >
                  <X />
                </Button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto">
                {current ? (
                  <InfoPane
                    key={current.key}
                    item={current}
                    root={root}
                    collections={snapshot?.collections ?? []}
                    run={run}
                  />
                ) : picked.length > 1 ? (
                  <div className="flex flex-col items-center gap-5 px-5 py-14">
                    <Files className="text-muted-foreground/50 size-10" strokeWidth={1.25} />
                    <p className="text-muted-foreground text-sm">
                      {t("library.selectedCount", { count: picked.length })}
                    </p>
                  </div>
                ) : (
                  <Overview
                    counts={counts}
                    status={status}
                    onStatus={(value) => setStatus(value === status ? undefined : value)}
                  />
                )}
              </div>
            </aside>
          )}
        </div>
      </div>
      {drag &&
        createPortal(
          <div
            className="bg-popover text-popover-foreground pointer-events-none fixed z-[9999] flex max-w-72 items-center gap-2 rounded-md border px-2 py-1 text-xs shadow-md"
            style={{ left: drag.x + 12, top: drag.y + 8 }}
          >
            {drag.count > 1 ? (
              <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-[11px] tabular-nums">
                {drag.count}
              </span>
            ) : (
              <FileText className="size-3.5 shrink-0" />
            )}
            <span className="truncate">
              {drag.target
                ? t(drag.move && fromCollection ? "library.dragMove" : "library.dragAdd", {
                    name: collectionName(drag.target),
                  })
                : drag.count > 1
                  ? t("library.footer", { count: drag.count })
                  : drag.title}
            </span>
            {drag.target && fromCollection && !drag.move && (
              <span className="text-muted-foreground shrink-0">
                {t("library.dragMoveHint", { key: isMac ? "⌥" : "Alt" })}
              </span>
            )}
          </div>,
          document.body,
        )}
      {syncOpen && snapshot && (
        <ZoteroSyncDialog
          snapshot={snapshot}
          onClose={() => {
            setSyncOpen(false);
            void refresh();
          }}
        />
      )}
    </div>
  );
}

function ToolButton({
  icon: Icon,
  label,
  onClick,
  active,
  disabled,
  className,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  active?: boolean;
  disabled?: boolean;
  className?: string;
}) {
  return (
    <Button
      variant="ghost"
      size="sm"
      title={label}
      aria-label={label}
      aria-pressed={active}
      disabled={disabled}
      className={cn(
        "text-foreground/75 gap-1.5 px-2 text-[13px] font-normal",
        active && "bg-accent text-foreground",
        className,
      )}
      onClick={onClick}
    >
      <Icon className="size-4" strokeWidth={1.75} />
      <span className="hidden @2xl/tools:inline">{label}</span>
    </Button>
  );
}

function FilterChip({ children, onClear }: { children: ReactNode; onClear: () => void }) {
  return (
    <span className="bg-foreground/[0.06] text-foreground/80 flex items-center gap-1 rounded px-1.5 py-px">
      {children}
      <button type="button" className="hover:text-foreground" onClick={onClear}>
        <X className="size-3" />
      </button>
    </span>
  );
}

type Counts = ReturnType<typeof countLibrary>;
type CollectionNode = { name: string; path: string; children: CollectionNode[] };
function collectionTree(collections: string[]): CollectionNode[] {
  const top: CollectionNode[] = [];
  const byPath = new Map<string, CollectionNode>();
  for (const path of [...collections].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))) {
    const parts = path.split("/");
    let siblings = top;
    parts.forEach((name, index) => {
      const key = parts.slice(0, index + 1).join("/");
      let node = byPath.get(key);
      if (!node) {
        node = { name, path: key, children: [] };
        byPath.set(key, node);
        siblings.push(node);
      }
      siblings = node.children;
    });
  }
  return top;
}

function CollectionPane({
  root,
  snapshot,
  counts,
  scope,
  onScope,
  run,
  onChangeRoot,
  dropTarget,
  onEmptyTrash,
  onClose,
  children,
}: {
  root: string;
  snapshot?: LibrarySnapshot;
  counts?: Counts;
  scope: Scope;
  onScope: (scope: Scope) => void;
  run: (task: () => Promise<unknown>) => void;
  onChangeRoot: () => void;
  /** 正拖着文献经过的那个分类：亮起来，表示松手会放进去 */
  dropTarget?: string;
  onEmptyTrash: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const t = useLibraryText();
  const tree = useMemo(() => collectionTree(snapshot?.collections ?? []), [snapshot]);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [trashMenu, setTrashMenu] = useState(false);
  const add = (parent?: string) =>
    run(async () => {
      const name = await Dialog.input(t("library.newCollection"), parent ?? "", {
        placeholder: t("library.collectionName"),
      });
      if (!name?.trim()) return;
      await addCollection(root, parent ? `${parent}/${name.trim()}` : name.trim());
    });
  const rename = (path: string) =>
    run(async () => {
      const name = await Dialog.input(t("library.renameCollection"), path, {
        defaultValue: path.split("/").at(-1),
      });
      if (!name?.trim()) return;
      const next = [...path.split("/").slice(0, -1), name.trim()].join("/");
      await renameCollection(root, path, next);
      if (scope.kind === "collection" && scope.path === path) onScope({ kind: "collection", path: next });
    });
  const remove = (path: string) =>
    run(async () => {
      if (
        !(await Dialog.confirm(t("library.removeCollectionTitle", { name: path }), t("library.removeCollectionHint")))
      )
        return;
      await removeCollection(root, path);
      if (scope.kind === "collection" && (scope.path === path || scope.path.startsWith(`${path}/`)))
        onScope({ kind: "all" });
    });
  const row = (
    key: string,
    active: boolean,
    depth: number,
    content: ReactNode,
    onClick: () => void,
    options: { collection?: string; onContextMenu?: () => void } = {},
  ) => (
    <div
      key={key}
      role="button"
      tabIndex={0}
      data-library-collection={options.collection}
      className={cn(
        PANE_ROW,
        active ? PANE_ACTIVE : PANE_IDLE,
        options.collection && options.collection === dropTarget && "bg-primary/15 ring-primary/60 ring-1 ring-inset",
      )}
      style={{ paddingLeft: 6 + depth * 14 }}
      onClick={onClick}
      onContextMenu={
        options.onContextMenu &&
        ((event) => {
          event.preventDefault();
          options.onContextMenu!();
        })
      }
      onKeyDown={(event) => {
        if (event.key === "Enter") onClick();
      }}
    >
      {content}
    </div>
  );
  const count = (value?: number) => (
    <span className="text-muted-foreground/80 ml-auto pl-1 text-[11px] tabular-nums">{value ?? 0}</span>
  );
  const renderNode = (node: CollectionNode, depth: number): ReactNode => {
    const open = !collapsed.has(node.path);
    const active = scope.kind === "collection" && scope.path === node.path;
    const Icon = open && node.children.length ? FolderOpen : Folder;
    return (
      <div key={node.path} className="flex flex-col gap-px">
        {row(
          node.path,
          active,
          depth,
          <>
            <button
              type="button"
              aria-label={t("library.toggleCollection", { name: node.name })}
              className={cn(
                "text-muted-foreground/70 hover:text-foreground flex size-4 shrink-0 items-center justify-center",
                !node.children.length && "invisible",
              )}
              onClick={(event) => {
                event.stopPropagation();
                setCollapsed((old) => {
                  const next = new Set(old);
                  if (!next.delete(node.path)) next.add(node.path);
                  return next;
                });
              }}
            >
              <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
            </button>
            <Icon className="text-muted-foreground size-4 shrink-0" strokeWidth={1.75} />
            <span className="truncate">{node.name}</span>
            {count(counts?.byCollection[node.path])}
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={t("library.collectionActions", { name: node.name })}
                  className="text-muted-foreground hover:text-foreground hidden size-4 shrink-0 items-center justify-center group-hover:flex data-[state=open]:flex"
                  onClick={(event) => event.stopPropagation()}
                >
                  <MoreHorizontal className="size-3.5" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start">
                <DropdownMenuGroup>
                  <DropdownMenuItem onSelect={() => add(node.path)}>
                    <FolderPlus />
                    {t("library.newSubcollection")}
                  </DropdownMenuItem>
                  <DropdownMenuItem onSelect={() => rename(node.path)}>
                    {t("library.renameCollection")}
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem variant="destructive" onSelect={() => remove(node.path)}>
                    {t("library.removeCollection")}
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </>,
          () => onScope({ kind: "collection", path: node.path }),
          { collection: node.path },
        )}
        {open && node.children.map((child) => renderNode(child, depth + 1))}
      </div>
    );
  };
  return (
    <Tabs defaultValue="collections" className="h-full min-h-0 gap-0">
      <div className="flex h-10 shrink-0 items-center gap-0.5 border-b px-2">
        <TabsList variant="line" aria-label={t("library.title")} title={root} className="mr-auto gap-0 px-0">
          <TabsTrigger value="collections" className="px-1.5 text-[13px]">
            {t("library.collections")}
          </TabsTrigger>
          <TabsTrigger value="tags" className="px-1.5 text-[13px]">
            {t("library.tags")}
          </TabsTrigger>
        </TabsList>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" className="size-6" aria-label={t("library.libraryActions")}>
              <MoreHorizontal className="size-4" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuGroup>
              <DropdownMenuItem onSelect={() => add()}>
                <FolderPlus />
                {t("library.newCollection")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={onChangeRoot}>
                <FolderOpen />
                {t("library.changeFolder")}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => void shellOpen(root).catch(reportError)}>
                {t("files.revealInFinder")}
              </DropdownMenuItem>
            </DropdownMenuGroup>
          </DropdownMenuContent>
        </DropdownMenu>
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          title={t("library.newCollection")}
          aria-label={t("library.newCollection")}
          onClick={() => add()}
        >
          <FolderPlus className="size-4" strokeWidth={1.75} />
        </Button>
        <Button variant="ghost" size="icon" className="size-6" aria-label={t("library.closeSidebar")} onClick={onClose}>
          <X />
        </Button>
      </div>
      <TabsContent value="collections" forceMount className="min-h-0 data-[state=inactive]:hidden">
        <nav className="flex h-full min-h-0 flex-col gap-px overflow-y-auto px-1.5 py-2">
          {row(
            "all",
            scope.kind === "all",
            0,
            <>
              <Library className="text-muted-foreground size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate font-medium">{t("library.all")}</span>
              {count(counts?.total)}
            </>,
            () => onScope({ kind: "all" }),
          )}
          {tree.map((node) => renderNode(node, 1))}
          <div className="h-2 shrink-0" />
          {row(
            "unfiled",
            scope.kind === "unfiled",
            0,
            <>
              <Inbox className="text-muted-foreground size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{t("library.unfiled")}</span>
              {count(counts?.unfiled)}
            </>,
            () => onScope({ kind: "unfiled" }),
          )}
          {row(
            "trash",
            scope.kind === "trash",
            0,
            <>
              <Trash2 className="text-muted-foreground size-4 shrink-0" strokeWidth={1.75} />
              <span className="truncate">{t("library.trash")}</span>
              {count(counts?.trashed)}
              {/* 回收站里有东西时才有这个菜单：鼠标移上来点「…」，或在这一行上点右键 */}
              {!!counts?.trashed && (
                <DropdownMenu open={trashMenu} onOpenChange={setTrashMenu}>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      aria-label={t("library.trashActions")}
                      className="text-muted-foreground hover:text-foreground hidden size-4 shrink-0 items-center justify-center group-hover:flex data-[state=open]:flex"
                      onClick={(event) => event.stopPropagation()}
                    >
                      <MoreHorizontal className="size-3.5" />
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    <DropdownMenuItem variant="destructive" onSelect={onEmptyTrash}>
                      <Trash2 />
                      {t("library.emptyTrash")}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
            </>,
            () => onScope({ kind: "trash" }),
            { onContextMenu: () => setTrashMenu(!!counts?.trashed) },
          )}
        </nav>
      </TabsContent>
      <TabsContent value="tags" forceMount className="min-h-0 data-[state=inactive]:hidden">
        {children}
      </TabsContent>
    </Tabs>
  );
}

function TagPane({
  snapshot,
  counts,
  selected,
  onChange,
}: {
  snapshot?: LibrarySnapshot;
  counts?: Counts;
  selected: string[];
  onChange: (tags: string[]) => void;
}) {
  const t = useLibraryText();
  const [filter, setFilter] = useState("");
  const tags = useMemo(
    () =>
      Object.keys(counts?.byTag ?? {})
        .filter((tag) => tag.toLowerCase().includes(filter.trim().toLowerCase()))
        .sort((a, b) => a.localeCompare(b)),
    [counts, filter],
  );
  return (
    <div className="flex h-full min-h-0 flex-col gap-2 p-3">
      <Input
        value={filter}
        onChange={(event) => setFilter(event.target.value)}
        aria-label={t("library.filterTags")}
        placeholder={t("library.filterTags")}
        className="bg-background h-7 text-xs"
      />
      <div className="flex min-h-0 flex-wrap gap-1 overflow-y-auto">
        {snapshot && !tags.length && <span className="text-muted-foreground text-xs">{t("library.noTags")}</span>}
        {tags.map((tag) => {
          const on = selected.includes(tag);
          return (
            <button
              key={tag}
              type="button"
              aria-pressed={on}
              className={cn(
                "rounded px-1.5 py-0.5 text-xs",
                on
                  ? "bg-primary text-primary-foreground"
                  : "bg-foreground/[0.06] text-foreground/80 hover:bg-foreground/10",
              )}
              onClick={() => onChange(on ? selected.filter((value) => value !== tag) : [...selected, tag])}
            >
              {tag}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function ItemTable({
  items,
  sort,
  onSort,
  picked,
  onSelect,
  onSelectAll,
  onDragStart,
  draggedJustNow,
  collections,
  fromCollection,
  actions,
  expanded,
  onToggle,
  root,
  run,
  empty,
}: {
  items: LibraryItem[];
  sort: Sort;
  onSort: (key: SortKey) => void;
  /** 选中的文献，最后一个是当前这篇 */
  picked: string[];
  onSelect: (key: string, mode: SelectMode) => void;
  onSelectAll: () => void;
  onDragStart: (event: PointerEvent<HTMLElement>, key: string) => void;
  /** 刚拖完松手的那一下：这时候的点击不算数 */
  draggedJustNow: { current: boolean };
  collections: string[];
  /** 正在看的分类；不是在看某个分类时没有 */
  fromCollection?: string;
  actions: ItemActions;
  expanded: Set<string>;
  onToggle: (key: string) => void;
  root: string;
  run: (task: () => Promise<unknown>) => void;
  empty: string;
}) {
  const t = useLibraryText();
  const body = useRef<HTMLDivElement>(null);
  const selected = picked.at(-1) ?? "";
  // 列表的可用宽度取决于左右面板。收窄时把作者和年份移到标题下，保留表头的排序入口。
  const grid =
    "grid min-w-0 grid-cols-[minmax(0,1fr)_5.5rem] items-center gap-x-2 @min-[25rem]:grid-cols-[minmax(0,1fr)_4.5rem_5.5rem] @min-[44rem]:grid-cols-[minmax(0,1fr)_min(18%,12rem)_3.5rem_4.5rem_5.5rem] @min-[44rem]:gap-x-3";
  // 打开文献库时不等几百行全画完：先画第一屏，画出来后马上补上其余的
  const [whole, setWhole] = useState(items.length <= FIRST_SCREEN);
  useEffect(() => {
    if (whole) return;
    const timer = setTimeout(() => setWhole(true));
    return () => clearTimeout(timer);
  }, [whole]);
  const rows = whole ? items : items.slice(0, FIRST_SCREEN);
  // 右键菜单整张表共用一个（见 ItemMenu）：记着是哪几篇、鼠标点在哪
  const [menu, setMenu] = useState<{ keys: string[]; x: number; y: number; open: boolean }>();
  const menuItems = menu ? items.filter((item) => menu.keys.includes(item.key)) : [];
  useEffect(() => {
    if (selected)
      body.current?.querySelector(`[data-key="${CSS.escape(selected)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [selected, whole]);
  const header = (key: SortKey | null, label: string, className = "") => (
    <button
      type="button"
      disabled={!key}
      className={cn("flex min-w-0 items-center gap-1 text-left", className, key && "hover:text-foreground")}
      onClick={() => key && onSort(key)}
    >
      <span className="truncate">{label}</span>
      {key &&
        sort.key === key &&
        (sort.direction === "asc" ? <ArrowUp className="size-3" /> : <ArrowDown className="size-3" />)}
    </button>
  );
  const onKeyDown = (event: KeyboardEvent) => {
    const index = items.findIndex((item) => item.key === selected);
    const item = items[index];
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const next = items[Math.min(items.length - 1, Math.max(0, index + (event.key === "ArrowDown" ? 1 : -1)))];
      if (next) onSelect(next.key, event.shiftKey ? "range" : "one");
    }
    if (event.key.toLowerCase() === "a" && (isMac ? event.metaKey : event.ctrlKey)) {
      event.preventDefault();
      onSelectAll();
    }
    if (!item) return;
    if (event.key === "Enter") openItem(item);
    if (event.key === "ArrowRight" && !expanded.has(item.key)) onToggle(item.key);
    if (event.key === "ArrowLeft" && expanded.has(item.key)) onToggle(item.key);
  };
  return (
    <div className="@container flex min-h-0 min-w-0 flex-1 flex-col">
      <div
        className={cn(
          grid,
          "text-muted-foreground mx-1.5 h-8 shrink-0 border-b pr-2.5 pl-1.5 text-xs @max-[19rem]:grid-cols-[minmax(0,1fr)_3.5rem]",
        )}
      >
        <div className="flex min-w-0 items-center gap-3 @min-[44rem]:contents">
          {header("title", t("library.fields.title"), "@min-[25rem]:pl-[1.375rem]")}
          {header("authors", t("library.fields.authors"))}
          {header("year", t("library.fields.year"))}
        </div>
        {header("status", t("library.fields.status"))}
        {header(null, t("library.fields.attachments"), "@max-[25rem]:hidden")}
      </div>
      <div
        ref={body}
        role="listbox"
        tabIndex={0}
        aria-label={t("library.items")}
        className="min-h-0 flex-1 overflow-y-auto pt-1 outline-none"
        onKeyDown={onKeyDown}
      >
        {!items.length && <p className="text-muted-foreground px-6 py-10 text-center text-sm">{empty}</p>}
        {rows.map((item) => {
          const [TypeIcon, typeColor] = itemTypeIcon(item.itemType);
          const active = picked.includes(item.key);
          const open = expanded.has(item.key);
          return (
            <div key={item.key} data-key={item.key}>
              <div
                role="option"
                aria-selected={active}
                className={cn(
                  grid,
                  "mx-1.5 min-h-9 rounded-md py-1.5 pr-2.5 pl-1.5 select-none @max-[19rem]:grid-cols-1",
                  active ? "bg-primary/10" : "hover:bg-foreground/[0.04]",
                  item.trashed && "opacity-60",
                )}
                onPointerDown={(event) => onDragStart(event, item.key)}
                onClick={(event) => {
                  if (!draggedJustNow.current) onSelect(item.key, clickMode(event));
                }}
                onDoubleClick={() => openItem(item)}
                onContextMenu={(event) => {
                  event.preventDefault();
                  // 和访达一样：在选中的几篇上点右键，对这几篇一起操作；点在别的条目上，就改成只选它
                  if (!active) onSelect(item.key, "one");
                  setMenu({ keys: active ? picked : [item.key], x: event.clientX, y: event.clientY, open: true });
                }}
              >
                <div className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-center gap-x-1.5 @min-[44rem]:contents">
                  <div className="flex min-w-0 items-center gap-1.5 @max-[44rem]:col-span-2">
                    <button
                      type="button"
                      aria-label={t("library.toggleAttachments")}
                      aria-expanded={open}
                      className="text-muted-foreground/60 hover:text-foreground flex size-4 shrink-0 items-center justify-center"
                      onClick={(event) => {
                        event.stopPropagation();
                        onToggle(item.key);
                      }}
                    >
                      <ChevronRight className={cn("size-3.5 transition-transform", open && "rotate-90")} />
                    </button>
                    <TypeIcon className={cn("size-4 shrink-0", typeColor)} strokeWidth={1.75} />
                    <span
                      className="min-w-0 @max-[44rem]:line-clamp-2 @max-[44rem]:wrap-anywhere @min-[44rem]:truncate"
                      title={item.title}
                    >
                      {item.title}
                    </span>
                  </div>
                  <span
                    className="text-foreground/75 truncate @max-[44rem]:pl-11 @max-[44rem]:text-xs"
                    title={item.authors.join("; ")}
                  >
                    {item.authors.join("; ")}
                  </span>
                  <span className="text-foreground/75 max-w-14 truncate tabular-nums @max-[44rem]:text-xs">
                    {item.year}
                  </span>
                </div>
                <div className="flex min-w-0 flex-col gap-1 @max-[19rem]:flex-row @max-[19rem]:flex-wrap @max-[19rem]:items-center @max-[19rem]:justify-between @min-[25rem]:contents">
                  <StatusPicker value={item.status} onPick={(status) => actions.setStatus([item.key], status)} t={t} />
                  <span className="flex items-center gap-1.5">
                    <AttachmentIcon
                      icon={FileText}
                      label={t("library.openPdf")}
                      className="text-red-500/85"
                      path={item.pdfPath}
                    />
                    <AttachmentIcon
                      icon={Languages}
                      label={t("library.openTranslation")}
                      className="text-sky-600/85"
                      path={item.translations.dual ?? item.translations.mono}
                    />
                    <AttachmentIcon
                      icon={NotebookPen}
                      label={t("library.openNote")}
                      className="text-orange-500/85"
                      path={item.notePath}
                    />
                    <SendToBoardIcon pdfPath={item.pdfPath} t={t} />
                  </span>
                </div>
              </div>
              {open && (
                <div className="text-foreground/75 flex flex-col pb-1">
                  {attachmentsOf(item).map(({ path, label, icon: Icon }) => (
                    <button
                      key={path}
                      type="button"
                      className="hover:bg-foreground/[0.04] mx-1.5 flex h-7 items-center gap-2 rounded-md pl-12 text-left text-xs"
                      onDoubleClick={() => void openDocumentFile(path).catch(reportError)}
                      title={path}
                    >
                      <Icon className="text-muted-foreground size-3.5 shrink-0" />
                      <span className="truncate">{label}</span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
        {menu && menuItems.length > 0 && (
          <ItemMenu
            items={menuItems}
            position={menu}
            open={menu.open}
            onClose={() => setMenu((current) => current && { ...current, open: false })}
            root={root}
            run={run}
            collections={collections}
            fromCollection={fromCollection}
            actions={actions}
          />
        )}
      </div>
    </div>
  );
}

function attachmentsOf(item: LibraryItem): { path: string; label: string; icon: LucideIcon }[] {
  const name = (path: string) => path.split(/[\\/]/).at(-1) ?? path;
  const list: { path: string; label: string; icon: LucideIcon }[] = [];
  if (item.pdfPath) list.push({ path: item.pdfPath, label: name(item.pdfPath), icon: FileText });
  if (item.translations.dual)
    list.push({ path: item.translations.dual, label: name(item.translations.dual), icon: Languages });
  if (item.translations.mono)
    list.push({ path: item.translations.mono, label: name(item.translations.mono), icon: Languages });
  list.push({ path: item.notePath, label: name(item.notePath), icon: NotebookPen });
  return list;
}

function openItem(item: LibraryItem) {
  void openDocumentFile(item.pdfPath ?? item.notePath).catch(reportError);
}

function AttachmentIcon({
  icon: Icon,
  label,
  className,
  path,
}: {
  icon: LucideIcon;
  label: string;
  className: string;
  path?: string;
}) {
  if (!path) return <Icon className="text-muted-foreground/20 size-4" strokeWidth={1.75} aria-hidden />;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className={cn("rounded-sm hover:opacity-70", className)}
      onClick={(event) => {
        event.stopPropagation();
        void openDocumentFile(path).catch(reportError);
      }}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      <Icon className="size-4" strokeWidth={1.75} />
    </button>
  );
}

function SendToBoardIcon({ pdfPath, t }: { pdfPath?: string; t: ReturnType<typeof useLibraryText> }) {
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  if (!pdfPath) {
    const reason = t("library.noPdfToBoard");
    return (
      <span
        role="button"
        aria-disabled="true"
        aria-label={reason}
        title={reason}
        className="inline-flex cursor-not-allowed"
        onClick={(event) => event.stopPropagation()}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <LayoutDashboard className="text-muted-foreground/20 size-4" strokeWidth={1.75} aria-hidden />
      </span>
    );
  }
  const arm = () => {
    setArmed(true);
    setOpen(true);
  };
  const label = t("library.sendToBoard");
  const trigger = (
    <button
      type="button"
      title={label}
      aria-label={label}
      aria-haspopup="menu"
      className="rounded-sm text-emerald-600/85 hover:opacity-70"
      onPointerDown={(event) => !armed && event.button === 0 && arm()}
      onClick={() => !armed && arm()}
    >
      <LayoutDashboard className="size-4" strokeWidth={1.75} />
    </button>
  );
  return (
    <span
      className="inline-flex"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {armed ? (
        <BoardMenu
          open={open}
          onOpenChange={setOpen}
          onPick={(board) => void sendPdfToBoard(pdfPath, board).catch(reportError)}
        >
          {trigger}
        </BoardMenu>
      ) : (
        trigger
      )}
    </span>
  );
}

function StatusPicker({
  value,
  onPick,
  t,
}: {
  value: ReadStatus;
  onPick: (status: ReadStatus) => void;
  t: ReturnType<typeof useLibraryText>;
}) {
  // 下拉菜单组件第一次点它时才装上：每行一开始就各带一个的话，画一行的时间要翻倍
  const [armed, setArmed] = useState(false);
  const [open, setOpen] = useState(false);
  const arm = () => {
    setArmed(true);
    setOpen(true);
  };
  const label = t("library.fields.status");
  const look = cn(
    "hover:bg-foreground/[0.07] data-[state=open]:bg-foreground/[0.07] -ml-1.5 truncate rounded px-1.5 py-0.5 text-xs",
    STATUS_COLOR[value],
  );
  return (
    // 菜单画在别处，但点它的事件仍会冒到这一行：拦住，免得点状态变成选中或打开这篇
    <span
      className="flex min-w-0"
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
    >
      {armed ? (
        <DropdownMenu open={open} onOpenChange={setOpen}>
          <DropdownMenuTrigger aria-label={label} className={look}>
            {t(`library.status.${value}`)}
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="min-w-24">
            {STATUSES.map((status) => (
              <DropdownMenuItem key={status} onSelect={() => status !== value && onPick(status)}>
                <Check className={cn(status !== value && "invisible")} />
                {t(`library.status.${status}`)}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      ) : (
        // 和下拉菜单的按钮一样，鼠标按下就弹出；键盘按回车、空格走 onClick
        <button
          type="button"
          aria-label={label}
          aria-haspopup="menu"
          className={look}
          onPointerDown={(event) => event.button === 0 && arm()}
          onClick={arm}
        >
          {t(`library.status.${value}`)}
        </button>
      )}
    </span>
  );
}

/** 把分类树排成从上到下的一列，记着每个分类缩进几层 */
function flatCollections(nodes: CollectionNode[], depth = 0): { path: string; name: string; depth: number }[] {
  return nodes.flatMap((node) => [
    { path: node.path, name: node.name, depth },
    ...flatCollections(node.children, depth + 1),
  ]);
}

/**
 * 条目的右键菜单。整张表共用一个，弹在鼠标按下的位置。
 * 选了几篇再点右键时，只留对这几篇都能做的事：标状态、放进或移出分类、移到回收站、恢复、永久删除。
 */
function ItemMenu({
  items,
  position,
  open,
  onClose,
  root,
  run,
  collections,
  fromCollection,
  actions,
}: {
  items: LibraryItem[];
  position?: { x: number; y: number };
  open?: boolean;
  onClose?: () => void;
  root: string;
  run: (task: () => Promise<unknown>) => void;
  collections: string[];
  fromCollection?: string;
  actions: ItemActions;
}) {
  const t = useLibraryText();
  const item = items.length === 1 ? items[0] : undefined;
  const keys = items.map((value) => value.key);
  const trashed = items.every((value) => value.trashed);
  const list = useMemo(() => flatCollections(collectionTree(collections)), [collections]);
  const [toolbarOpen, setToolbarOpen] = useState(false);
  const close = () => (position ? onClose?.() : setToolbarOpen(false));
  return (
    <DropdownMenu
      open={position ? open : toolbarOpen}
      onOpenChange={(next) => (position ? !next && onClose?.() : setToolbarOpen(next))}
    >
      <DropdownMenuTrigger asChild>
        {position ? (
          <span className="pointer-events-none fixed size-0" style={{ left: position.x, top: position.y }} />
        ) : (
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-label={t("library.more")}
            title={t("library.more")}
          >
            <MoreHorizontal />
          </Button>
        )}
      </DropdownMenuTrigger>
      <DropdownMenuContent align={position ? "start" : "end"} side={position ? "bottom" : "top"}>
        <DropdownMenuGroup>
          {item?.pdfPath && (
            <DropdownMenuItem onSelect={() => void openDocumentFile(item.pdfPath!).catch(reportError)}>
              <FileText />
              {t("library.openPdf")}
            </DropdownMenuItem>
          )}
          {item &&
            (item.pdfPath ? (
              <BoardSubMenu
                label={t("library.sendToBoard")}
                onPick={(board) => {
                  close();
                  void sendPdfToBoard(item.pdfPath!, board).catch(reportError);
                }}
              />
            ) : (
              <span title={t("library.noPdfToBoard")} className="block">
                <DropdownMenuItem disabled>
                  <LayoutDashboard />
                  {t("library.sendToBoard")}
                </DropdownMenuItem>
              </span>
            ))}
          {item && (
            <DropdownMenuItem onSelect={() => void openDocumentFile(item.notePath).catch(reportError)}>
              <NotebookPen />
              {t("library.openNote")}
            </DropdownMenuItem>
          )}
          {item && !item.trashed && (
            <DropdownMenuItem onSelect={() => run(() => completeItem(root, item, t))}>
              <WandSparkles />
              {t("library.lookup.complete")}
            </DropdownMenuItem>
          )}
          {item && <DropdownMenuSeparator />}
          {STATUSES.map((status) => (
            <DropdownMenuItem key={status} onSelect={() => actions.setStatus(keys, status)}>
              <span className={cn("mx-1 size-2 rounded-full", STATUS_DOT[status])} />
              {t("library.markAs", { status: t(`library.status.${status}`) })}
            </DropdownMenuItem>
          ))}
          {!trashed && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <FolderPlus />
                  {t("library.addToCollection")}
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-80 max-w-72 min-w-44 overflow-y-auto">
                  {!list.length && <DropdownMenuItem disabled>{t("library.noCollections")}</DropdownMenuItem>}
                  {list.map(({ path, name, depth }) => {
                    // 这几篇都已经在里面的分类打勾，不用再点
                    const already = items.every((value) => value.collections.includes(path));
                    return (
                      <DropdownMenuItem
                        key={path}
                        disabled={already}
                        title={path}
                        style={{ paddingLeft: 8 + depth * 14 }}
                        onSelect={() => {
                          close();
                          actions.addTo(keys, path);
                        }}
                      >
                        <Folder />
                        <span className="truncate">{name}</span>
                        {already && <Check className="ml-auto" />}
                      </DropdownMenuItem>
                    );
                  })}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {fromCollection && (
                <DropdownMenuItem onSelect={() => actions.removeFrom(keys)}>
                  <FolderMinus />
                  {t("library.removeFromCollection")}
                </DropdownMenuItem>
              )}
            </>
          )}
          <DropdownMenuSeparator />
          {item && (
            <DropdownMenuItem onSelect={() => void shellOpen(item.dir).catch(reportError)}>
              {t("files.revealInFinder")}
            </DropdownMenuItem>
          )}
          {trashed ? (
            <>
              <DropdownMenuItem onSelect={() => actions.restore(keys)}>
                <RotateCcw />
                {t("library.restore")}
              </DropdownMenuItem>
              <DropdownMenuItem variant="destructive" onSelect={() => actions.deleteForever(items)}>
                <Trash2 />
                {t("library.deletePermanently")}
              </DropdownMenuItem>
            </>
          ) : (
            <DropdownMenuItem variant="destructive" onSelect={() => actions.trash(keys)}>
              <Trash2 />
              {t("library.moveToTrash")}
            </DropdownMenuItem>
          )}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Overview({
  counts,
  status,
  onStatus,
}: {
  counts?: Counts;
  status?: ReadStatus;
  onStatus: (status: ReadStatus) => void;
}) {
  const t = useLibraryText();
  return (
    <div className="flex flex-col items-center gap-5 px-5 py-14">
      <BookOpen className="text-muted-foreground/50 size-10" strokeWidth={1.25} />
      <p className="text-muted-foreground text-sm">{t("library.pickItem")}</p>
      <div className="grid w-full grid-cols-2 gap-2">
        {STATUSES.map((value) => (
          <button
            key={value}
            type="button"
            aria-pressed={status === value}
            className={cn(
              "flex items-center justify-between rounded-lg border px-3 py-2.5 text-left transition-colors",
              status === value ? "border-foreground/30 bg-foreground/[0.04]" : "hover:bg-foreground/[0.03]",
            )}
            onClick={() => onStatus(value)}
          >
            <span className={cn("text-xs", STATUS_COLOR[value])}>{t(`library.status.${value}`)}</span>
            <span className="text-base font-semibold tabular-nums">{counts?.byStatus[value] ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function InfoPane({
  item,
  root,
  collections,
  run,
}: {
  item: LibraryItem;
  root: string;
  collections: string[];
  run: (task: () => Promise<unknown>) => void;
}) {
  const t = useLibraryText();
  const save = (patch: Parameters<typeof updateItem>[2]) => run(() => updateItem(root, item.key, patch));
  const links: { label: string; value: string; url: string }[] = [];
  if (item.doi) links.push({ label: "DOI", value: item.doi, url: `https://doi.org/${item.doi}` });
  if (item.arxiv) links.push({ label: "arXiv", value: item.arxiv, url: `https://arxiv.org/abs/${item.arxiv}` });
  else if (item.url) links.push({ label: "URL", value: item.url, url: item.url });
  return (
    <div className="flex flex-col gap-4 px-4 py-4">
      <EditableText
        value={item.title}
        multiline
        className="text-[15px] leading-snug font-semibold"
        label={t("library.fields.title")}
        onSave={(title) => {
          if (title.trim()) save({ title: title.trim() });
        }}
      />
      <div className="flex flex-wrap gap-1">
        {STATUSES.map((status) => (
          <button
            key={status}
            type="button"
            aria-pressed={item.status === status}
            className={cn(
              "flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs",
              item.status === status
                ? "border-foreground/25 bg-foreground/[0.06] text-foreground"
                : "text-muted-foreground hover:text-foreground border-transparent",
            )}
            onClick={() => save({ status })}
          >
            <span className={cn("size-1.5 rounded-full", STATUS_DOT[status])} />
            {t(`library.status.${status}`)}
          </button>
        ))}
      </div>
      <dl className="grid grid-cols-[4.5rem_minmax(0,1fr)] items-start gap-x-2 gap-y-1 text-xs">
        <Field label={t("library.fields.authors")}>
          <EditableText
            value={item.authors.join("; ")}
            multiline
            label={t("library.fields.authors")}
            onSave={(value) =>
              save({
                authors: value
                  .split(/[;；\n]/)
                  .map((name) => name.trim())
                  .filter(Boolean),
              })
            }
          />
        </Field>
        <Field label={t("library.fields.year")}>
          <EditableText value={item.year ?? ""} label={t("library.fields.year")} onSave={(year) => save({ year })} />
        </Field>
        <Field label={t("library.fields.venue")}>
          <EditableText
            value={item.venue ?? ""}
            label={t("library.fields.venue")}
            onSave={(venue) => save({ venue })}
          />
        </Field>
        <Field label={t("library.fields.itemType")}>
          <EditableText
            value={item.itemType ?? ""}
            label={t("library.fields.itemType")}
            onSave={(itemType) => save({ itemType })}
          />
        </Field>
        {links.map((link) => (
          <Field key={link.label} label={link.label}>
            <button
              type="button"
              className="text-primary block max-w-full truncate px-1 py-0.5 text-left hover:underline"
              title={link.url}
              onClick={() => void shellOpen(link.url).catch(reportError)}
            >
              {link.value}
            </button>
          </Field>
        ))}
        {item.added && (
          <Field label={t("library.fields.added")}>
            <span className="text-foreground/75 block px-1 py-0.5">{item.added}</span>
          </Field>
        )}
      </dl>
      <ChipEditor
        label={t("library.fields.collections")}
        values={item.collections}
        suggestions={collections}
        onChange={(values) => save({ collections: values })}
      />
      <ChipEditor
        label={t("library.fields.tags")}
        values={item.tags}
        prefix="#"
        onChange={(values) => save({ tags: values })}
      />
      {item.abstract && (
        <section className="flex flex-col gap-1">
          <h3 className="text-muted-foreground text-xs">{t("library.fields.abstract")}</h3>
          <p className="text-foreground/80 line-clamp-[12] text-xs leading-relaxed select-text">{item.abstract}</p>
        </section>
      )}
      <div className="flex gap-2">
        {item.pdfPath && (
          <Button size="sm" className="flex-1" onClick={() => void openDocumentFile(item.pdfPath!).catch(reportError)}>
            <FileText data-icon="inline-start" />
            {t("library.openPdf")}
          </Button>
        )}
        <Button
          size="sm"
          variant="outline"
          className="flex-1"
          onClick={() => void openDocumentFile(item.notePath).catch(reportError)}
        >
          <NotebookPen data-icon="inline-start" />
          {t("library.openNote")}
        </Button>
        {item.pdfPath ? (
          <BoardMenu onPick={(board) => void sendPdfToBoard(item.pdfPath!, board).catch(reportError)}>
            <Button size="sm" variant="outline" aria-label={t("library.sendToBoard")} title={t("library.sendToBoard")}>
              <LayoutDashboard />
            </Button>
          </BoardMenu>
        ) : (
          <span title={t("library.noPdfToBoard")} className="inline-flex">
            <Button size="sm" variant="outline" disabled aria-label={t("library.noPdfToBoard")}>
              <LayoutDashboard />
            </Button>
          </span>
        )}
        {!item.trashed && (
          <Button
            size="sm"
            variant="outline"
            aria-label={t("library.lookup.complete")}
            title={t("library.lookup.complete")}
            onClick={() => run(() => completeItem(root, item, t))}
          >
            <WandSparkles />
          </Button>
        )}
      </div>
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-muted-foreground py-1">{label}</dt>
      <dd className="min-w-0">{children}</dd>
    </>
  );
}

function EditableText({
  value,
  label,
  onSave,
  multiline,
  className,
}: {
  value: string;
  label: string;
  onSave: (value: string) => void;
  multiline?: boolean;
  className?: string;
}) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const shared = {
    "aria-label": label,
    value: draft,
    onChange: (event: { target: { value: string } }) => setDraft(event.target.value),
    onBlur: () => {
      if (draft !== value) onSave(draft);
    },
    onKeyDown: (event: KeyboardEvent) => {
      if (event.key === "Escape") setDraft(value);
      if (event.key === "Enter" && !event.shiftKey) {
        event.preventDefault();
        (event.target as HTMLElement).blur();
      }
    },
    className: cn(
      "hover:bg-foreground/[0.04] focus:bg-background focus:ring-ring/40 w-full min-w-0 resize-none rounded border-0 bg-transparent px-1 py-0.5 shadow-none outline-none focus:ring-1",
      className,
    ),
  };
  return multiline ? (
    <Textarea rows={1} style={{ fieldSizing: "content", minHeight: 0 }} {...shared} />
  ) : (
    <input {...shared} />
  );
}

function ChipEditor({
  label,
  values,
  suggestions = [],
  prefix = "",
  onChange,
}: {
  label: string;
  values: string[];
  suggestions?: string[];
  prefix?: string;
  onChange: (values: string[]) => void;
}) {
  const t = useLibraryText();
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState("");
  const listId = useMemo(() => `chips-${Math.random().toString(36).slice(2)}`, []);
  const commit = () => {
    const value = draft.trim().replace(/^#/, "");
    if (value && !values.includes(value)) onChange([...values, value]);
    setDraft("");
    setAdding(false);
  };
  return (
    <section className="flex flex-col gap-1.5">
      <h3 className="text-muted-foreground text-xs">{label}</h3>
      <div className="flex flex-wrap items-center gap-1">
        {values.map((value) => (
          <span
            key={value}
            className="bg-foreground/[0.06] text-foreground/80 group/chip flex items-center gap-0.5 rounded px-1.5 py-0.5 text-xs"
          >
            {prefix}
            {value}
            <button
              type="button"
              aria-label={t("library.removeValue", { value })}
              className="text-muted-foreground hover:text-foreground hidden group-hover/chip:block"
              onClick={() => onChange(values.filter((item) => item !== value))}
            >
              <X className="size-3" />
            </button>
          </span>
        ))}
        {adding ? (
          <>
            <input
              autoFocus
              list={suggestions.length ? listId : undefined}
              value={draft}
              aria-label={label}
              onChange={(event) => setDraft(event.target.value)}
              onBlur={commit}
              onKeyDown={(event) => {
                if (event.key === "Enter") commit();
                if (event.key === "Escape") {
                  setDraft("");
                  setAdding(false);
                }
              }}
              className="focus:ring-ring/40 h-6 w-32 rounded border px-1.5 text-xs outline-none focus:ring-1"
            />
            {!!suggestions.length && (
              <datalist id={listId}>
                {suggestions
                  .filter((value) => !values.includes(value))
                  .map((value) => (
                    <option key={value} value={value} />
                  ))}
              </datalist>
            )}
          </>
        ) : (
          <button
            type="button"
            aria-label={t("library.addValue", { label })}
            className="text-muted-foreground hover:text-foreground hover:bg-foreground/[0.05] flex size-5 items-center justify-center rounded"
            onClick={() => setAdding(true)}
          >
            <Plus className="size-3.5" />
          </button>
        )}
      </div>
    </section>
  );
}
