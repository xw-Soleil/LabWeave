import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Settings } from "@/core/service/Settings";
import { isMac } from "@/utils/platform";
import { cn } from "@/utils/cn";
import {
  Archive,
  ArrowDownWideNarrow,
  BookOpen,
  Columns2,
  Grid2X2,
  Hash,
  Images,
  Inbox,
  Layers,
  LayoutDashboard,
  List,
  ListFilter,
  NotebookPen,
  Rows2,
  Search,
  Star,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  hasTag,
  INSPIRATION_KINDS,
  inspirationSearchText,
  inspirationStatus,
  moveInspiration,
  tagPrefixes,
  type Inspiration,
  type InspirationKind,
  type InspirationSource,
  type InspirationStatus,
} from "./Inspiration";
import {
  InspirationCardView,
  InspirationDetail,
  KIND_ICONS,
  showInspirationError,
  SourceIcon,
  TagChip,
  useInspirations,
  useInspirationText,
  useProjectRoot,
  type Translate,
} from "./InspirationCard";
import { InspirationComposer } from "./InspirationCapture";
import { describeSource, inspirationCaption } from "./InspirationLinks";
import { FlashCaptureTools } from "./FlashCaptureTools";
import { collectionOrder, ideaCollections, sourceKey } from "./InspirationKnowledge";
import { KnowledgeBrowser, KnowledgeDetail } from "./InspirationKnowledgeView";
import {
  joinInspirationWithBoard,
  placeInspirationBesideBoard,
  useBoardSplit,
  type BoardSplitEdge,
} from "./InspirationTab";
import { dropInspirationAtClientPoint, isBoardAtClientPoint } from "./InspirationToBoard";
import { loadedLibraryTags } from "./Library";

/*
 * 灵感库页：开在中间主区域，和文献库、白板、PDF 并列；右上角的按钮能把它放到白板右边或下面分屏。
 * 宽的时候左边是筛选栏，中间是卡片墙，点开一张右边是详情；窗口窄了筛选栏收成按钮，卡片列数跟着变少。
 * 卡片一样大，从左到右、一行一行按文件里的先后排（新记的在最前面），拖动可以换位置；拖到旁边的白板上就放上白板。
 */

type Scope = InspirationStatus | "all" | "starred";
const STATUSES: { status: Scope; icon: typeof Inbox }[] = [
  { status: "all", icon: Layers },
  { status: "starred", icon: Star },
  { status: "open", icon: Inbox },
  { status: "placed", icon: LayoutDashboard },
  { status: "archived", icon: Archive },
];

// 收藏属于本机的浏览偏好，按项目隔离，不改动可同步的灵感库文件。
function readStars(key: string): Set<string> {
  try {
    const ids: unknown = JSON.parse(globalThis.localStorage?.getItem(key) ?? "[]");
    return new Set(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : []);
  } catch {
    return new Set();
  }
}

type SourceGroup = "quick" | "doc" | "board" | "web" | "video" | "ai" | "other";
const SOURCE_GROUPS: SourceGroup[] = ["quick", "doc", "web", "video", "board", "ai", "other"];

function sourceGroups({ source, images, links }: Inspiration): Set<SourceGroup> {
  const groups = new Set<SourceGroup>();
  if (!source && !images.length && !links.length) groups.add("quick");
  for (const entry of [source, ...images.map((image) => image.source)]) {
    if (entry) groups.add(entry.kind === "pdf" || entry.kind === "markdown" ? "doc" : entry.kind);
  }
  return groups;
}

interface Filters {
  status: Scope;
  kind: InspirationKind | null;
  group: SourceGroup | null;
  source: { key: string; label: string } | null;
  tags: string[];
  images: boolean;
}

const NO_FILTERS: Filters = { status: "open", kind: null, group: null, source: null, tags: [], images: false };

const SPLITS: { edge: BoardSplitEdge; icon: typeof Columns2; label: "splitRight" | "splitBottom" }[] = [
  { edge: "right", icon: Columns2, label: "splitRight" },
  { edge: "bottom", icon: Rows2, label: "splitBottom" },
];

/** 和白板分屏的两个按钮：没开白板时点不了；已经这样分着的那个按下去，再点一下取消分屏 */
function SplitButtons({ t }: { t: Translate }) {
  const split = useBoardSplit();
  return (
    <div className="flex h-9 shrink-0 items-center gap-0.5">
      {SPLITS.map(({ edge, icon: Icon, label }) => {
        const pressed = split.edge === edge;
        return (
          <Button
            key={edge}
            variant="ghost"
            size="icon"
            aria-label={t(label)}
            aria-pressed={pressed}
            title={t(!split.board ? "splitNeedsBoard" : pressed ? "unsplit" : label)}
            disabled={!split.board}
            className={cn("size-8 rounded-[6px] [&_svg]:size-4", pressed && "bg-accent text-foreground")}
            onClick={() => (pressed ? joinInspirationWithBoard() : placeInspirationBesideBoard(edge))}
          >
            <Icon />
          </Button>
        );
      })}
    </div>
  );
}

function FilterRow({
  active,
  count,
  onClick,
  children,
  indent,
}: {
  active: boolean;
  count: number;
  onClick: () => void;
  children: ReactNode;
  indent?: boolean;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      className={cn(
        "flex h-8 w-full min-w-0 shrink-0 cursor-pointer items-center gap-2 rounded-lg px-2 text-left text-[13px]",
        active ? "bg-foreground/[0.07] font-semibold" : "text-foreground/80 hover:bg-foreground/[0.04]",
        indent && "pl-6",
      )}
      onClick={onClick}
    >
      {children}
      <span className="text-muted-foreground ml-auto shrink-0 text-[12px] font-normal tabular-nums">{count}</span>
    </button>
  );
}

interface Counts {
  status: Record<Scope, number>;
  kind: Record<InspirationKind, number>;
  group: Record<SourceGroup, number>;
  images: number;
  tags: { tag: string; count: number; children: { tag: string; count: number }[] }[];
}

function countItems(searched: Inspiration[], inStatus: Inspiration[], starred: Set<string>): Counts {
  const status = { all: searched.length, starred: 0, open: 0, placed: 0, archived: 0 };
  for (const item of searched) {
    status[inspirationStatus(item)]++;
    if (starred.has(item.id)) status.starred++;
  }
  // 上白板只增加关联，未归档的原卡片仍在默认列表里。
  status.open += status.placed;
  const kind = { idea: 0, question: 0, todo: 0 };
  const group = { quick: 0, doc: 0, board: 0, web: 0, video: 0, ai: 0, other: 0 };
  const tagCounts = new Map<string, number>();
  let images = 0;
  for (const item of inStatus) {
    kind[item.kind]++;
    for (const owned of sourceGroups(item)) group[owned]++;
    if (item.images.length) images++;
    // 标签树上父级的数是子级加起来的条数（一张卡只算一次）
    for (const prefix of new Set(item.tags.flatMap((tag) => tagPrefixes(tag))))
      tagCounts.set(prefix, (tagCounts.get(prefix) ?? 0) + 1);
  }
  const byCount = (a: { tag: string; count: number }, b: { tag: string; count: number }) =>
    b.count - a.count || a.tag.localeCompare(b.tag);
  const tags = [...tagCounts]
    .filter(([tag]) => !tag.includes("/"))
    .map(([tag, count]) => ({
      tag,
      count,
      children: [...tagCounts]
        .filter(([child]) => child.startsWith(`${tag}/`) && !child.slice(tag.length + 1).includes("/"))
        .map(([child, childCount]) => ({ tag: child, count: childCount }))
        .sort(byCount),
    }))
    .sort(byCount);
  return { status, kind, group, images, tags };
}

function FilterColumn({
  filters,
  counts,
  onChange,
  t,
}: {
  filters: Filters;
  counts: Counts;
  onChange: (change: Partial<Filters>) => void;
  t: Translate;
}) {
  const toggleTag = (tag: string) =>
    onChange({ tags: filters.tags.includes(tag) ? filters.tags.filter((own) => own !== tag) : [...filters.tags, tag] });
  return (
    <aside className="pg-board-panel flex max-h-full min-h-0 w-[196px] shrink-0 flex-col gap-0.5 self-start overflow-y-auto px-2.5 py-3">
      <h3 className="mx-2 mb-2 text-sm font-semibold">{t("title")}</h3>
      {STATUSES.map(({ status, icon: Icon }) => (
        <FilterRow
          key={status}
          active={filters.status === status}
          count={counts.status[status]}
          onClick={() => onChange({ status })}
        >
          <Icon className="text-muted-foreground size-3.5 shrink-0" />
          {t(`status.${status}`)}
        </FilterRow>
      ))}
      <h4 className="text-muted-foreground mx-2 mt-3.5 mb-0.5 text-[12px] font-semibold">{t("filterKinds")}</h4>
      {INSPIRATION_KINDS.map((kind) => {
        const Icon = KIND_ICONS[kind];
        return (
          <FilterRow
            key={kind}
            active={filters.kind === kind}
            count={counts.kind[kind]}
            onClick={() => onChange({ kind: filters.kind === kind ? null : kind })}
          >
            <Icon className="text-muted-foreground size-3.5 shrink-0" />
            {t(`kinds.${kind}`)}
          </FilterRow>
        );
      })}
      {(counts.images > 0 || filters.images || filters.group || Object.values(counts.group).some(Boolean)) && (
        <h4 className="text-muted-foreground mx-2 mt-3.5 mb-0.5 text-[12px] font-semibold">{t("filterSources")}</h4>
      )}
      {SOURCE_GROUPS.filter((group) => counts.group[group] > 0 || filters.group === group).map((group) => (
        <FilterRow
          key={group}
          active={filters.group === group}
          count={counts.group[group]}
          onClick={() => onChange({ group: filters.group === group ? null : group, source: null })}
        >
          {group === "quick" ? (
            <NotebookPen className="text-muted-foreground size-3.5 shrink-0" />
          ) : (
            <SourceIcon
              source={{ kind: group === "doc" ? "pdf" : group, ref: "", title: "" }}
              className="text-muted-foreground"
            />
          )}
          {t(`sourceGroups.${group}`)}
        </FilterRow>
      ))}
      {(counts.images > 0 || filters.images) && (
        <FilterRow active={filters.images} count={counts.images} onClick={() => onChange({ images: !filters.images })}>
          <Images className="text-muted-foreground size-3.5 shrink-0" />
          {t("withImages")}
        </FilterRow>
      )}
      {counts.tags.length > 0 && (
        <>
          <h4 className="text-muted-foreground mx-2 mt-3.5 mb-0.5 text-[12px] font-semibold">{t("tags")}</h4>
          {counts.tags.map((node) => (
            <div key={node.tag}>
              <FilterRow
                active={filters.tags.includes(node.tag)}
                count={node.count}
                onClick={() => toggleTag(node.tag)}
              >
                <Hash className="text-muted-foreground size-3.5 shrink-0" />
                <span className="truncate">{node.tag}</span>
              </FilterRow>
              {node.children.map((child) => (
                <FilterRow
                  key={child.tag}
                  indent
                  active={filters.tags.includes(child.tag)}
                  count={child.count}
                  onClick={() => toggleTag(child.tag)}
                >
                  <span className="truncate">{child.tag.slice(node.tag.length + 1)}</span>
                </FilterRow>
              ))}
            </div>
          ))}
        </>
      )}
    </aside>
  );
}

/** 窄的时候筛选栏收成一个按钮 */
function FilterMenu({
  filters,
  counts,
  onChange,
  t,
}: {
  filters: Filters;
  counts: Counts;
  onChange: (change: Partial<Filters>) => void;
  t: Translate;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="h-7 gap-1 px-2 text-[12px]">
          <ListFilter />
          {t("filter")}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="max-h-[70vh] min-w-52 overflow-y-auto">
        {STATUSES.map(({ status }) => (
          <DropdownMenuCheckboxItem
            key={status}
            checked={filters.status === status}
            onCheckedChange={() => onChange({ status })}
          >
            {t(`status.${status}`)}
            <span className="text-muted-foreground ml-auto pl-4 text-[12px]">{counts.status[status]}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("filterKinds")}</DropdownMenuLabel>
        {INSPIRATION_KINDS.map((kind) => (
          <DropdownMenuCheckboxItem
            key={kind}
            checked={filters.kind === kind}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => onChange({ kind: checked ? kind : null })}
          >
            {t(`kinds.${kind}`)}
            <span className="text-muted-foreground ml-auto pl-4 text-[12px]">{counts.kind[kind]}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{t("filterSources")}</DropdownMenuLabel>
        {SOURCE_GROUPS.filter((group) => counts.group[group] > 0 || filters.group === group).map((group) => (
          <DropdownMenuCheckboxItem
            key={group}
            checked={filters.group === group}
            onSelect={(event) => event.preventDefault()}
            onCheckedChange={(checked) => onChange({ group: checked ? group : null, source: null })}
          >
            {t(`sourceGroups.${group}`)}
            <span className="text-muted-foreground ml-auto pl-4 text-[12px]">{counts.group[group]}</span>
          </DropdownMenuCheckboxItem>
        ))}
        <DropdownMenuCheckboxItem
          checked={filters.images}
          onSelect={(event) => event.preventDefault()}
          onCheckedChange={(checked) => onChange({ images: checked })}
        >
          {t("withImages")}
          <span className="text-muted-foreground ml-auto pl-4 text-[12px]">{counts.images}</span>
        </DropdownMenuCheckboxItem>
        {counts.tags.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>{t("tags")}</DropdownMenuLabel>
            {counts.tags
              .flatMap((node) => [node, ...node.children])
              .map((node) => (
                <DropdownMenuCheckboxItem
                  key={node.tag}
                  checked={filters.tags.includes(node.tag)}
                  onSelect={(event) => event.preventDefault()}
                  onCheckedChange={(checked) =>
                    onChange({
                      tags: checked ? [...filters.tags, node.tag] : filters.tags.filter((own) => own !== node.tag),
                    })
                  }
                >
                  <span className={cn(node.tag.includes("/") && "pl-3")}>{node.tag.split("/").at(-1)}</span>
                  <span className="text-muted-foreground ml-auto pl-4 text-[12px]">{node.count}</span>
                </DropdownMenuCheckboxItem>
              ))}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 当前生效的筛选条件，一个个可以点掉 */
function ActiveFilters({
  filters,
  onChange,
  showKindAndSource,
  t,
}: {
  filters: Filters;
  onChange: (change: Partial<Filters>) => void;
  showKindAndSource: boolean;
  t: Translate;
}) {
  const chips: { key: string; label: ReactNode; clear: () => void }[] = [];
  if (showKindAndSource && filters.kind)
    chips.push({ key: "kind", label: t(`kinds.${filters.kind}`), clear: () => onChange({ kind: null }) });
  if (showKindAndSource && filters.group)
    chips.push({ key: "group", label: t(`sourceGroups.${filters.group}`), clear: () => onChange({ group: null }) });
  if (filters.source)
    chips.push({ key: "source", label: filters.source.label, clear: () => onChange({ source: null }) });
  if (showKindAndSource && filters.images)
    chips.push({ key: "images", label: t("withImages"), clear: () => onChange({ images: false }) });
  if (!chips.length && !filters.tags.length) return null;
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-1">
      {chips.map((chip) => (
        <span
          key={chip.key}
          className="bg-accent inline-flex h-5 max-w-60 items-center gap-1 rounded-[4px] px-1.5 text-[12px]"
        >
          <span className="truncate">{chip.label}</span>
          <button
            type="button"
            aria-label={t("clearFilter")}
            className="cursor-pointer opacity-60 hover:opacity-100"
            onClick={chip.clear}
          >
            <X className="size-3" />
          </button>
        </span>
      ))}
      {filters.tags.map((tag) => (
        <TagChip
          key={tag}
          tag={tag}
          active
          onRemove={() => onChange({ tags: filters.tags.filter((own) => own !== tag) })}
        />
      ))}
    </div>
  );
}

export default function InspirationPage() {
  const root = useProjectRoot();
  return <InspirationWorkspace key={root} root={root} />;
}

function InspirationWorkspace({ root }: { root: string }) {
  const t = useInspirationText();
  const { items, error } = useInspirations(root);
  const starsKey = `labweave.inspiration.starred:${root}`;
  const [starred, setStarred] = useState(() => readStars(starsKey));
  const [recent, setRecent] = useState(false);
  const [list, setList] = useState(false);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [query, setQuery] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [selected, setSelected] = useState("");
  const [width, setWidth] = useState(1200);
  // overBoard：拖到了旁边分屏的白板上，松手就放上白板
  const [drag, setDrag] = useState<{ item: Inspiration; x: number; y: number; overBoard: boolean } | null>(null);
  // 拖动排序时卡片的先后（id）。松手后存好、文件重读回来之前也先按它排，免得闪回原来的位置
  const [order, setOrder] = useState<string[] | null>(null);
  const dragging = useRef(false);
  const page = useRef<HTMLDivElement>(null);
  const wall = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);

  const toggleStar = (id: string) => {
    const next = readStars(starsKey);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    try {
      globalThis.localStorage.setItem(starsKey, JSON.stringify([...next]));
      setStarred(next);
    } catch (cause) {
      showInspirationError(cause);
    }
  };

  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (!event.key || event.key === starsKey) setStarred(readStars(starsKey));
    };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [starsKey]);

  useEffect(() => {
    if (!dragging.current) setOrder(null);
  }, [items]);

  useEffect(() => {
    const element = page.current;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, [root]);

  // 在灵感库页里按 Ctrl/Cmd+F 跳到搜索框；Esc 关掉详情
  useEffect(() => {
    const element = page.current;
    if (!element) return;
    const onKey = (event: KeyboardEvent) => {
      if (
        (isMac ? event.metaKey : event.ctrlKey) &&
        !event.shiftKey &&
        !event.altKey &&
        event.key.toLowerCase() === "f"
      ) {
        event.preventDefault();
        event.stopPropagation();
        search.current?.focus();
        search.current?.select();
      }
    };
    element.addEventListener("keydown", onKey, true);
    return () => element.removeEventListener("keydown", onKey, true);
  }, [root]);

  const all = useMemo(() => items ?? [], [items]);
  const collections = useMemo(() => ideaCollections(all), [all]);
  const collection = filters.source ? collections.get(filters.source.key) : undefined;
  const timeOrdered =
    collection?.kind === "source" && [...collection.members.values()].some((value) => value !== undefined);
  const knownTags = useMemo(
    () => [...new Set([...all.flatMap((item) => item.tags), ...loadedLibraryTags(Settings.literatureLibraryPath)])],
    [all],
  );
  const needle = query.trim().toLowerCase();
  const searched = useMemo(
    () => (needle ? all.filter((item) => inspirationSearchText(item).includes(needle)) : all),
    [all, needle],
  );
  const inStatus = useMemo(() => {
    if (filters.status === "all") return searched;
    if (filters.status === "starred") return searched.filter((item) => starred.has(item.id));
    if (filters.status === "open") return searched.filter((item) => inspirationStatus(item) !== "archived");
    return searched.filter((item) => inspirationStatus(item) === filters.status);
  }, [searched, filters.status, starred]);
  const counts = useMemo(() => countItems(searched, inStatus, starred), [searched, inStatus, starred]);
  const shown = useMemo(
    () =>
      inStatus.filter(
        (item) =>
          (!filters.kind || item.kind === filters.kind) &&
          (!filters.group || sourceGroups(item).has(filters.group)) &&
          (!filters.source || collection?.members.has(item.id)) &&
          filters.tags.every((tag) => hasTag(item, tag)) &&
          (!filters.images || item.images.length > 0),
      ),
    [inStatus, filters, collection],
  );
  const displayed = useMemo(() => {
    if (recent) return [...shown].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    if (timeOrdered && collection) return collectionOrder(shown, collection);
    if (!order) return shown;
    const byId = new Map(shown.map((item) => [item.id, item]));
    const sorted = order.flatMap((id) => byId.get(id) ?? []);
    // 拖着的时候别处新记了一条：排在最前面
    return [...shown.filter((item) => !order.includes(item.id)), ...sorted];
  }, [shown, order, recent, collection, timeOrdered]);
  const detail = selected ? all.find((item) => item.id === selected) : undefined;

  const wide = width >= 940;
  const detailDocked = wide && !!detail;
  const wallWidth = width - (wide ? 208 : 0) - (detailDocked ? 356 : 0) - 8;
  const compact = wallWidth < 680;
  const columns = list ? 1 : Math.max(1, Math.min(5, Math.floor((wallWidth + 12) / (260 + 12))));

  const change = (next: Partial<Filters>) => setFilters((current) => ({ ...current, ...next }));
  const toggleTag = (tag: string) =>
    change({ tags: filters.tags.includes(tag) ? filters.tags.filter((own) => own !== tag) : [...filters.tags, tag] });
  const filterBySource = (source: InspirationSource) => {
    const summary = describeSource(source, t);
    setRecent(false);
    change({ source: { key: sourceKey(source), label: summary.name }, group: null });
  };

  /*
   * 拖卡片（用指针事件：Windows 上原生的拖放目标会吃掉 HTML5 的拖拽事件）：
   * - 在页面里拖是排序：拖到哪张卡的左半边就排到它前面，右半边就排到它后面（只有一列时看上下半截），
   *   别的卡跟着让开；拖到卡片墙的上下边上会自己滚。松手才存。
   * - 拖出页面、到了旁边分屏的白板上，才提示「松开放到白板」，松手放上去；别处松手什么都不做。
   */
  const onCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>, item: Inspiration) => {
    if (event.button !== 0) return;
    // 封面、链接预览、标签这些按钮上按下去也能拖：挪不到 5px 就还是点它；只有打字的地方和菜单不起拖
    if (
      event.target instanceof Element &&
      event.target.closest("input, textarea, select, [contenteditable='true'], [role='menu']")
    )
      return;
    const card = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    const initial = displayed.map((own) => own.id);
    let current = initial;
    let moved = false;
    let pointer = { x: startX, y: startY };
    // 上一次换位置时指针在卡片墙里的位置（算上滚动）：不动就不再换，免得两种排法来回跳
    let lastSwap: { x: number; y: number } | null = null;
    let frame = 0;

    const insidePage = (x: number, y: number) => {
      const rect = page.current?.getBoundingClientRect();
      return !!rect && x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom;
    };
    const reorderAt = (x: number, y: number) => {
      if (recent || timeOrdered) return;
      const scrolled = { x, y: y + (wall.current?.scrollTop ?? 0) };
      if (lastSwap && Math.hypot(scrolled.x - lastSwap.x, scrolled.y - lastSwap.y) < 8) return;
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-inspiration-card]");
      const id = target && wall.current?.contains(target) ? target.dataset.inspirationCard : undefined;
      if (!target || !id || id === item.id || !current.includes(id)) return;
      const rect = target.getBoundingClientRect();
      const before = columns > 1 ? x < rect.left + rect.width / 2 : y < rect.top + rect.height / 2;
      const next = current.filter((own) => own !== item.id);
      next.splice(next.indexOf(id) + (before ? 0 : 1), 0, item.id);
      if (next.every((own, index) => own === current[index])) return;
      current = next;
      lastSwap = scrolled;
      setOrder(next);
    };
    // 指针在卡片墙上下边 56px 以内：越靠边滚得越快
    const scrollSpeed = () => {
      const box = wall.current?.getBoundingClientRect();
      if (!box || pointer.x < box.left || pointer.x > box.right) return 0;
      const edge = 56;
      if (pointer.y < box.top + edge) return -Math.min(24, Math.ceil((box.top + edge - pointer.y) / 3));
      if (pointer.y > box.bottom - edge) return Math.min(24, Math.ceil((pointer.y - box.bottom + edge) / 3));
      return 0;
    };
    const autoScroll = () => {
      frame = 0;
      const speed = scrollSpeed();
      if (!moved || !speed || !wall.current) return;
      wall.current.scrollTop += speed;
      reorderAt(pointer.x, pointer.y);
      frame = requestAnimationFrame(autoScroll);
    };

    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      pointer = { x: move.clientX, y: move.clientY };
      if (!moved) {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < 5) return;
        moved = true;
        dragging.current = true;
        card.setPointerCapture(pointerId);
        setOrder(initial);
      }
      const inside = insidePage(pointer.x, pointer.y);
      if (inside) reorderAt(pointer.x, pointer.y);
      setDrag({ item, ...pointer, overBoard: !inside && isBoardAtClientPoint(pointer.x, pointer.y) });
      if (!frame && inside && scrollSpeed()) frame = requestAnimationFrame(autoScroll);
    };
    const finish = (drop: PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      cancelAnimationFrame(frame);
      dragging.current = false;
      setDrag(null);
      if (!moved) return;
      // 拖完了浏览器还会补一个 click，别让它把卡片选上。卡片换了位置、指针下面可能已经是别的卡了，在 window 上拦
      const swallow = (click: MouseEvent) => click.stopPropagation();
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, true), 0);
      if (drop && !insidePage(drop.clientX, drop.clientY) && isBoardAtClientPoint(drop.clientX, drop.clientY)) {
        setOrder(null);
        void dropInspirationAtClientPoint(root, item, drop.clientX, drop.clientY).catch(showInspirationError);
        return;
      }
      const at = current.indexOf(item.id);
      if (!drop || at < 0 || current.every((id, index) => id === initial[index])) {
        setOrder(null);
        return;
      }
      void (
        at > 0
          ? moveInspiration(root, item.id, current[at - 1], "after")
          : moveInspiration(root, item.id, current[1], "before")
      ).catch((error: unknown) => {
        setOrder(null);
        showInspirationError(error);
      });
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId === pointerId) finish(up);
    };
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === pointerId) finish(null);
    };
    const onKeyDown = (key: KeyboardEvent) => {
      if (key.key === "Escape" && moved) {
        key.preventDefault();
        key.stopPropagation();
        finish(null);
      }
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    window.addEventListener("keydown", onKeyDown, true);
  };

  if (!root) {
    return (
      <div className="bg-muted/30 flex h-full items-center justify-center p-8">
        <p className="text-muted-foreground text-sm">{t("noProject")}</p>
      </div>
    );
  }

  return (
    <div
      ref={page}
      className="bg-muted/30 relative flex h-full min-h-0 min-w-0 gap-3 p-3 text-[13px]"
      onKeyDown={(event) => {
        if (event.key === "Escape" && detail && !event.defaultPrevented) {
          event.preventDefault();
          setSelected("");
        }
      }}
    >
      {wide && <FilterColumn filters={filters} counts={counts} onChange={change} t={t} />}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className="flex shrink-0 flex-col gap-3 px-1 pb-2">
          <div className={cn("flex items-start gap-2.5", compact && "flex-col-reverse items-stretch")}>
            <div className="min-w-0 flex-1">
              <InspirationComposer
                root={root}
                knownTags={knownTags}
                autoFocus
                onSaved={() => {
                  setFilters(filters.status === "all" ? { ...NO_FILTERS, status: "all" } : NO_FILTERS);
                  setQuery("");
                  if (wall.current) wall.current.scrollTop = 0;
                }}
              />
            </div>
            <div className={cn("flex shrink-0 items-start gap-1.5", compact && "w-full")}>
              <FlashCaptureTools key={root} root={root} />
              <label
                className={cn(
                  "pg-board-bar text-muted-foreground focus-within:ring-foreground/20 flex h-10 shrink-0 items-center gap-2 px-3 focus-within:ring-1",
                  compact ? "min-w-0 flex-1" : "w-60",
                )}
              >
                <Search className="size-3.5 shrink-0" />
                <input
                  ref={search}
                  value={query}
                  aria-label={t("search")}
                  placeholder={t("searchPlaceholder")}
                  className="placeholder:text-muted-foreground text-foreground min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
                  onChange={(event) => setQuery(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Escape" && query) {
                      event.preventDefault();
                      event.stopPropagation();
                      setQuery("");
                    }
                  }}
                />
                {query ? (
                  <button
                    type="button"
                    aria-label={t("clearSearch")}
                    className="cursor-pointer"
                    onClick={() => setQuery("")}
                  >
                    <X className="size-3.5" />
                  </button>
                ) : (
                  !compact && (
                    <kbd className="rounded-[4px] border px-1 text-[11px] leading-4">{isMac ? "⌘F" : "Ctrl F"}</kbd>
                  )
                )}
              </label>
            </div>
          </div>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h3 className="flex items-center gap-2 pl-1 text-sm font-semibold">
              {t(`status.${filters.status}`)}
              <span className="text-muted-foreground text-xs font-normal tabular-nums">{shown.length}</span>
            </h3>
            {!wide && <FilterMenu filters={filters} counts={counts} onChange={change} t={t} />}
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-expanded={browsing}
              className="aria-expanded:bg-accent h-7 gap-1.5 px-2 text-xs"
              onClick={() => setBrowsing(!browsing)}
            >
              <BookOpen className="size-3.5" />
              {t("knowledge.title")}
            </Button>
            <div className="pg-board-bar ml-auto flex items-center gap-0.5 px-1">
              <Button
                variant="ghost"
                size="sm"
                className="h-7 gap-1.5 px-1.5 text-xs"
                title={t(recent ? (timeOrdered ? "knowledge.order" : "orderManual") : "orderRecent")}
                aria-label={t("orderRecent")}
                aria-pressed={recent}
                onClick={() => setRecent(!recent)}
              >
                <ArrowDownWideNarrow className="size-3.5" />
                {t(recent ? "orderRecent" : timeOrdered ? "knowledge.order" : "orderManual")}
              </Button>
              {[Grid2X2, List].map((Icon, index) => {
                const mode = index === 1;
                const label = t(mode ? "listView" : "gridView");
                return (
                  <Button
                    key={index}
                    variant="ghost"
                    size="icon"
                    className={cn(
                      "size-7 rounded-md [&_svg]:size-3.5",
                      list === mode ? "bg-foreground/[0.07]" : "text-muted-foreground",
                    )}
                    title={label}
                    aria-label={label}
                    aria-pressed={list === mode}
                    onClick={() => setList(mode)}
                  >
                    <Icon />
                  </Button>
                );
              })}
              <span className="bg-border mx-1 h-4 w-px" />
              <SplitButtons t={t} />
            </div>
          </div>
          <ActiveFilters filters={filters} onChange={change} showKindAndSource={!wide} t={t} />
        </div>
        {browsing && (
          <KnowledgeBrowser
            items={filters.source ? shown : all}
            index={collections}
            onSelect={setSelected}
            active={filters.source?.key}
            onChoose={({ key, label }) => {
              setFilters({ ...NO_FILTERS, status: "all", source: filters.source?.key === key ? null : { key, label } });
              setQuery("");
              setRecent(false);
              if (wall.current) wall.current.scrollTop = 0;
            }}
          />
        )}
        {error ? (
          <p className="text-destructive px-5 py-4 text-[13px]">{t("loadFailed", { message: error })}</p>
        ) : (
          <div ref={wall} className="min-h-0 flex-1 overflow-y-auto px-1 pt-1 pb-10">
            {items !== null && shown.length === 0 && (
              <p className="text-muted-foreground py-8 text-center text-[13px]">
                {t(all.length === 0 ? "empty" : "emptyFiltered")}
              </p>
            )}
            <div
              className={cn("grid", list ? "gap-2" : "gap-3")}
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {displayed.map((item) => (
                // 拖着的那张在它要去的位置上留一个淡的影子
                <div key={item.id} className={cn("min-w-0", drag?.item.id === item.id && "opacity-35")}>
                  <InspirationCardView
                    item={item}
                    root={root}
                    selected={item.id === selected}
                    list={list}
                    starred={starred.has(item.id)}
                    onToggleStar={toggleStar}
                    activeTags={filters.tags}
                    onSelect={(id) => setSelected((current) => (current === id ? "" : id))}
                    onPointerDown={onCardPointerDown}
                    onTagClick={toggleTag}
                    onSourceFilter={filterBySource}
                  />
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {detail && (
        <div
          className={cn(
            "pg-board-panel min-h-0 overflow-hidden",
            detailDocked ? "w-[344px] shrink-0" : "absolute inset-y-2 right-2 z-20 w-[min(344px,calc(100%-1rem))]",
          )}
        >
          <InspirationDetail
            key={detail.id}
            item={detail}
            root={root}
            knownTags={knownTags}
            extra={<KnowledgeDetail root={root} item={detail} items={all} index={collections} onSelect={setSelected} />}
            onClose={() => setSelected("")}
          />
        </div>
      )}
      {drag &&
        createPortal(
          <div
            className="pg-board-bar pointer-events-none fixed z-[9999] w-52 -rotate-2 px-2.5 py-1.5 text-[12px]"
            style={{ left: drag.x + 12, top: drag.y + 8 }}
          >
            <p className="line-clamp-2 font-semibold">
              {inspirationCaption(drag.item) || t(drag.item.images.length ? "imageNote" : "untitled")}
            </p>
            {drag.overBoard && <p className="text-muted-foreground mt-1 text-[11.5px]">{t("dropHint")}</p>}
          </div>,
          document.body,
        )}
    </div>
  );
}
