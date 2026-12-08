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
import { Archive, Images, Inbox, LayoutDashboard, ListFilter, Search, X } from "lucide-react";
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
  KIND_TEXT,
  showInspirationError,
  SourceIcon,
  tagStyle,
  TagChip,
  useInspirations,
  useInspirationText,
  useProjectRoot,
  type Translate,
} from "./InspirationCard";
import { InspirationComposer } from "./InspirationCapture";
import { describeLink, describeSource } from "./InspirationLinks";
import { knownLinkPreview, LINK_PREVIEW_EVENT } from "./InspirationPreview";
import { dropInspirationAtClientPoint, isBoardAtClientPoint } from "./InspirationToBoard";
import { loadedLibraryTags } from "./Library";

/*
 * 灵感库页：开在中间主区域，和文献库、白板、PDF 并列。
 * 宽的时候左边是筛选栏，中间是卡片墙，点开一张右边是详情；
 * 窗口窄了筛选栏收成按钮，卡片变成两列；和白板分屏时一列。
 * 卡片按文件里的先后排（新记的在最前面），拖动可以换位置；拖到旁边的白板上就放上白板。
 */

const STATUSES: { status: InspirationStatus; icon: typeof Inbox }[] = [
  { status: "open", icon: Inbox },
  { status: "placed", icon: LayoutDashboard },
  { status: "archived", icon: Archive },
];

type SourceGroup = "doc" | "board" | "web" | "video" | "ai" | "other";
const SOURCE_GROUPS: SourceGroup[] = ["doc", "web", "video", "board", "ai", "other"];

function sourceGroup(source: InspirationSource | undefined): SourceGroup | undefined {
  if (!source) return undefined;
  return source.kind === "pdf" || source.kind === "markdown" ? "doc" : source.kind;
}

/** 「这个视频里记过的全部」：同一个视频不管从第几秒开始都算一个出处 */
function sourceKey(source: InspirationSource): string {
  if (source.kind === "web" || source.kind === "video") {
    const info = describeLink(source.ref);
    if (info && info.site !== "web" && info.detail) return `${info.site}:${info.detail}`;
    return source.ref.split("#")[0];
  }
  return `${source.kind}:${source.ref || source.title}`;
}

interface Filters {
  status: InspirationStatus;
  kind: InspirationKind | null;
  group: SourceGroup | null;
  source: { key: string; label: string } | null;
  tags: string[];
  images: boolean;
}

const NO_FILTERS: Filters = { status: "open", kind: null, group: null, source: null, tags: [], images: false };

/** 卡片大概多高，用来往最短的一列里放（不用真去量）。没有自己的图、链接有封面的，按有图算 */
function estimateHeight(item: Inspiration, compact: boolean, root: string): number {
  const body = item.text.split(/\r?\n/).slice(1).join(" ");
  const link = item.source?.kind === "web" || item.source?.kind === "video" ? item.source.ref : item.links[0]?.url;
  const cover = !!link && !!knownLinkPreview(root, link)?.image;
  return (
    56 +
    Math.min(3, Math.ceil(body.length / 28)) * 18 +
    (item.images.length || cover ? (compact ? 56 : 140) : 0) +
    (item.source ? 32 : 0) +
    (item.source?.quote ? 52 : 0) +
    (item.tags.length || item.links.length ? 28 : 0)
  );
}

/** 卡片按先后从左到右放进最短的一列，读起来先后不乱 */
function masonry(items: Inspiration[], columns: number, compact: boolean, root: string): Inspiration[][] {
  const lanes: Inspiration[][] = Array.from({ length: columns }, () => []);
  const heights = new Array<number>(columns).fill(0);
  for (const item of items) {
    const lane = heights.indexOf(Math.min(...heights));
    lanes[lane].push(item);
    heights[lane] += estimateHeight(item, compact, root) + 12;
  }
  return lanes;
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
        "flex h-7 w-full min-w-0 cursor-pointer items-center gap-2 rounded-[6px] px-2 text-left text-[13px]",
        active ? "bg-accent font-semibold" : "hover:bg-accent/60",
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
  status: Record<InspirationStatus, number>;
  kind: Record<InspirationKind, number>;
  group: Record<SourceGroup, number>;
  images: number;
  tags: { tag: string; count: number; children: { tag: string; count: number }[] }[];
}

function countItems(searched: Inspiration[], inStatus: Inspiration[]): Counts {
  const status = { open: 0, placed: 0, archived: 0 };
  for (const item of searched) status[inspirationStatus(item)]++;
  const kind = { idea: 0, question: 0, todo: 0 };
  const group = { doc: 0, board: 0, web: 0, video: 0, ai: 0, other: 0 };
  const tagCounts = new Map<string, number>();
  let images = 0;
  for (const item of inStatus) {
    kind[item.kind]++;
    const owned = sourceGroup(item.source);
    if (owned) group[owned]++;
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
    <aside className="bg-sidebar flex min-h-0 w-[212px] shrink-0 flex-col gap-0.5 overflow-y-auto border-r px-2.5 pt-3 pb-4">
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
            <Icon className={cn("size-3.5 shrink-0", KIND_TEXT[kind])} />
            {t(`kinds.${kind}`)}
          </FilterRow>
        );
      })}
      <h4 className="text-muted-foreground mx-2 mt-3.5 mb-0.5 text-[12px] font-semibold">{t("filterSources")}</h4>
      {SOURCE_GROUPS.filter((group) => counts.group[group] > 0 || filters.group === group).map((group) => (
        <FilterRow
          key={group}
          active={filters.group === group}
          count={counts.group[group]}
          onClick={() => onChange({ group: filters.group === group ? null : group, source: null })}
        >
          <SourceIcon
            source={{ kind: group === "doc" ? "pdf" : group, ref: "", title: "" }}
            className="text-muted-foreground"
          />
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
                <span className="size-2 shrink-0 rounded-[2px]" style={{ backgroundColor: tagStyle(node.tag).dot }} />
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
  const t = useInspirationText();
  const root = useProjectRoot();
  const { items, error } = useInspirations(root);
  const [filters, setFilters] = useState<Filters>(NO_FILTERS);
  const [query, setQuery] = useState("");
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
  // 链接封面取回来以后卡片变高了，重新分一次列
  const [, setPreviewsLoaded] = useState(0);

  useEffect(() => {
    const relayout = () => setPreviewsLoaded((count) => count + 1);
    window.addEventListener(LINK_PREVIEW_EVENT, relayout);
    return () => window.removeEventListener(LINK_PREVIEW_EVENT, relayout);
  }, []);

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
  const knownTags = useMemo(
    () => [...new Set([...all.flatMap((item) => item.tags), ...loadedLibraryTags(Settings.literatureLibraryPath)])],
    [all],
  );
  const needle = query.trim().toLowerCase();
  const searched = useMemo(
    () => (needle ? all.filter((item) => inspirationSearchText(item).includes(needle)) : all),
    [all, needle],
  );
  const inStatus = useMemo(
    () => searched.filter((item) => inspirationStatus(item) === filters.status),
    [searched, filters.status],
  );
  const counts = useMemo(() => countItems(searched, inStatus), [searched, inStatus]);
  const shown = useMemo(
    () =>
      inStatus.filter(
        (item) =>
          (!filters.kind || item.kind === filters.kind) &&
          (!filters.group || sourceGroup(item.source) === filters.group) &&
          (!filters.source || (item.source && sourceKey(item.source) === filters.source.key)) &&
          filters.tags.every((tag) => hasTag(item, tag)) &&
          (!filters.images || item.images.length > 0),
      ),
    [inStatus, filters],
  );
  const displayed = useMemo(() => {
    if (!order) return shown;
    const byId = new Map(shown.map((item) => [item.id, item]));
    const sorted = order.flatMap((id) => byId.get(id) ?? []);
    // 拖着的时候别处新记了一条：排在最前面
    return [...shown.filter((item) => !order.includes(item.id)), ...sorted];
  }, [shown, order]);
  const detail = selected ? all.find((item) => item.id === selected) : undefined;

  const wide = width >= 1000;
  const compact = width < 600;
  const detailDocked = wide && !!detail;
  const wallWidth = width - (wide ? 212 : 0) - (detailDocked ? 360 : 0) - (compact ? 20 : 40);
  const columns = Math.max(1, Math.min(4, Math.floor((wallWidth + 12) / (260 + 12))));

  const change = (next: Partial<Filters>) => setFilters((current) => ({ ...current, ...next }));
  const toggleTag = (tag: string) =>
    change({ tags: filters.tags.includes(tag) ? filters.tags.filter((own) => own !== tag) : [...filters.tags, tag] });
  const filterBySource = (source: InspirationSource) => {
    const summary = describeSource(source, t);
    change({ source: { key: sourceKey(source), label: summary.name }, group: null });
  };

  /*
   * 拖卡片（用指针事件：Windows 上原生的拖放目标会吃掉 HTML5 的拖拽事件）：
   * - 在页面里拖是排序：拖到哪张卡的上半截就排到它前面，下半截就排到它后面，别的卡跟着让开；
   *   拖到卡片墙的上下边上会自己滚。松手才存。
   * - 拖出页面、到了旁边分屏的白板上，才提示「松开放到白板」，松手放上去；别处松手什么都不做。
   */
  const onCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>, item: Inspiration) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, a, input, textarea, [role='menu']")) return;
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
      const scrolled = { x, y: y + (wall.current?.scrollTop ?? 0) };
      if (lastSwap && Math.hypot(scrolled.x - lastSwap.x, scrolled.y - lastSwap.y) < 8) return;
      const target = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-inspiration-card]");
      const id = target && wall.current?.contains(target) ? target.dataset.inspirationCard : undefined;
      if (!target || !id || id === item.id || !current.includes(id)) return;
      const rect = target.getBoundingClientRect();
      const next = current.filter((own) => own !== item.id);
      next.splice(next.indexOf(id) + (y < rect.top + rect.height / 2 ? 0 : 1), 0, item.id);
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
      // 拖完了浏览器还会补一个 click，别让它把卡片选上。卡片可能已经换到别的列重新挂上了，在 window 上拦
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
      <div className="bg-background flex h-full items-center justify-center p-8 pt-9">
        <p className="text-muted-foreground text-sm">{t("noProject")}</p>
      </div>
    );
  }

  const statusTabs = (
    <div className="flex items-center gap-0.5">
      {STATUSES.map(({ status }) => (
        <button
          key={status}
          type="button"
          aria-pressed={filters.status === status}
          className={cn(
            "h-6 cursor-pointer rounded-[5px] px-2 text-[12px] whitespace-nowrap",
            filters.status === status
              ? "bg-accent text-foreground font-semibold"
              : "text-muted-foreground hover:bg-accent/60",
          )}
          onClick={() => change({ status })}
        >
          {t(`status.${status}`)} <span className="font-normal tabular-nums">{counts.status[status]}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div
      ref={page}
      className="bg-background relative flex h-full min-h-0 min-w-0 pt-9 text-[13px]"
      onKeyDown={(event) => {
        if (event.key === "Escape" && detail && !event.defaultPrevented) {
          event.preventDefault();
          setSelected("");
        }
      }}
    >
      {wide && <FilterColumn filters={filters} counts={counts} onChange={change} t={t} />}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div className={cn("flex shrink-0 flex-col gap-2.5 pt-3.5", compact ? "px-2.5" : "px-5")}>
          <div className={cn("flex items-start gap-2.5", compact && "flex-col-reverse items-stretch")}>
            <div className="min-w-0 flex-1">
              <InspirationComposer root={root} knownTags={knownTags} collapsible />
            </div>
            <label
              className={cn(
                "bg-muted/70 text-muted-foreground flex h-9 shrink-0 items-center gap-1.5 rounded-[6px] px-2.5",
                compact ? "w-full" : "w-60",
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
          {(!wide || filters.source || filters.tags.length > 0) && (
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              {!wide && statusTabs}
              {!wide && <FilterMenu filters={filters} counts={counts} onChange={change} t={t} />}
              <ActiveFilters filters={filters} onChange={change} showKindAndSource={!wide} t={t} />
            </div>
          )}
        </div>
        {error ? (
          <p className="text-destructive px-5 py-4 text-[13px]">{t("loadFailed", { message: error })}</p>
        ) : (
          <div ref={wall} className={cn("min-h-0 flex-1 overflow-y-auto pt-4 pb-10", compact ? "px-2.5" : "px-5")}>
            {items !== null && shown.length === 0 && (
              <p className="text-muted-foreground py-8 text-center text-[13px]">
                {t(all.length === 0 ? "empty" : "emptyFiltered")}
              </p>
            )}
            <div
              className="grid items-start gap-3"
              style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
            >
              {masonry(displayed, columns, compact, root).map((lane, index) => (
                <div key={index} className="flex min-w-0 flex-col gap-3">
                  {lane.map((item) => (
                    // 拖着的那张在它要去的位置上留一个淡的影子
                    <div key={item.id} className={cn(drag?.item.id === item.id && "opacity-35")}>
                      <InspirationCardView
                        item={item}
                        root={root}
                        compact={compact}
                        selected={item.id === selected}
                        activeTags={filters.tags}
                        onSelect={(id) => setSelected((current) => (current === id ? "" : id))}
                        onPointerDown={onCardPointerDown}
                        onTagClick={toggleTag}
                        onSourceFilter={filterBySource}
                      />
                    </div>
                  ))}
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      {detail && (
        <div
          className={cn(
            "min-h-0",
            detailDocked ? "w-[360px] shrink-0" : "absolute top-9 right-0 bottom-0 z-20 w-[min(360px,100%)] shadow-xl",
          )}
        >
          <InspirationDetail
            key={detail.id}
            item={detail}
            root={root}
            knownTags={knownTags}
            onClose={() => setSelected("")}
          />
        </div>
      )}
      {drag &&
        createPortal(
          <div
            className="bg-card border-primary pointer-events-none fixed z-[9999] w-52 -rotate-2 rounded-[8px] border px-2.5 py-1.5 text-[12px] shadow-lg"
            style={{ left: drag.x + 12, top: drag.y + 8 }}
          >
            <p className="line-clamp-2 font-semibold">{drag.item.text || drag.item.source?.title || t("untitled")}</p>
            {drag.overBoard && <p className="text-primary mt-1 text-[11.5px]">{t("dropHint")}</p>}
          </div>,
          document.body,
        )}
    </div>
  );
}
