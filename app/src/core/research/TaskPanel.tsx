import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { createSubWindow } from "@/core/subWindowOpen";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { atom, useAtom, useAtomValue } from "jotai";
import {
  ChevronDown,
  ExternalLink,
  FileText,
  Folder,
  Images,
  Link2,
  Maximize2,
  MousePointerClick,
  Plus,
  SquarePen,
  X,
} from "lucide-react";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { toast } from "sonner";
import {
  appendRecordItem,
  cardLabel,
  currentContextLink,
  displayRecordLink,
  ensureNodeRecord,
  groupItems,
  linkedCards,
  linkToTarget,
  loadNodeRecord,
  matchesRecordFilter,
  NODE_RECORD_CHANGED_EVENT,
  openRecordLink,
  RECORD_GROUPS,
  RECORD_KINDS,
  setRecordItemDone,
  summarizeRecordItem,
  type NodeRecord,
  type RecordGroup,
  type RecordItem,
  type RecordKind,
  type RecordLink,
} from "./NodeRecord";
import { projectName, recordErrorText, useRecordText, type Translate } from "./NodeRecordText";
import { isNode } from "./ProjectRecord";
import { ResearchFolder } from "./ResearchFolder";
import { isTabVisibleInWorkspace, markResearchPanelTab } from "./ResearchSession";
import { setTaskHover } from "./TaskHover";
import { panelChromeContext, taskKindAtom } from "./SidePanels";

/*
 * 侧栏的「任务」页签：随手记任务和备注，记下的进「进展记录/进行中.md」。
 * 清单那一部分出自原来的便签浮窗（同伴 cleverfool-rnh 的 PR，xw-Soleil/LabWeave 第 1 号，是它的来历）。
 * 这个文件只在用到时才加载：别处要打开页签，用 import("./TaskPanel") 再调 openTaskPanel。
 */

/** 画布上的一张卡片或一个分组框。board 是白板文件的完整路径 */
export interface TaskCard {
  board: string;
  card: string;
  label: string;
}

/** 清单只显示哪些：全部，还是跟着画布上选中的走 */
type Scope = "all" | "selection";

// 页签切到后面时里面的东西会被卸掉，所以没写完的字和筛选条件放在外面，切回来还在
const draftAtom = atom<Record<RecordKind, string>>({ task: "", note: "" });
const scopeAtom = atom<Scope>("all");
const tagAtom = atom<string | null>(null);
const focusAtom = atom(0);
let focusHandled = 0;

function useProjectRoot() {
  const [root, setRoot] = useState(() => ResearchFolder.getRoot());
  useEffect(() => Settings.watch("researchFolderPath", () => setRoot(ResearchFolder.getRoot())), []);
  return root;
}

/** 打开记录面板（看全部、改、贴图）。itemId 给了就滚到那一条。面板的代码用到时才加载 */
function openRecordPanel(itemId?: string): void {
  void import("./NodeRecordPanel")
    .then(({ openNodeRecordPanel }) => openNodeRecordPanel(undefined, itemId))
    .catch((cause) => toast.error(recordErrorText(cause)));
}

/** 读「进行中」这一份；别处改了（记录面板、阶段总结、切回窗口）就重读 */
function useCurrentRecord(root: string) {
  const [record, setRecord] = useState<NodeRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const reload = useCallback(() => setRefresh((value) => value + 1), []);
  useEffect(() => {
    let stopped = false;
    void loadNodeRecord(root)
      .then((value) => {
        if (!stopped) setRecord(value);
      })
      .catch((cause) => {
        if (!stopped) toast.error(recordErrorText(cause));
      })
      .finally(() => {
        if (!stopped) setLoading(false);
      });
    return () => {
      stopped = true;
    };
  }, [root, refresh]);
  useEffect(() => {
    const changed = (event: Event) => {
      const detail = (event as CustomEvent<{ root?: string }>).detail;
      if (!detail?.root || detail.root === root) reload();
    };
    window.addEventListener(NODE_RECORD_CHANGED_EVENT, changed);
    window.addEventListener("focus", reload);
    return () => {
      window.removeEventListener(NODE_RECORD_CHANGED_EVENT, changed);
      window.removeEventListener("focus", reload);
    };
  }, [root, reload]);
  return { record, setRecord, loading, reload };
}

/** 上次阶段总结到今天过了几天；还没总结过给 undefined */
function useDaysSinceStage(root: string): number | undefined {
  const [at, setAt] = useState<string>();
  useEffect(() => {
    let alive = true;
    let off: (() => void) | undefined;
    void import("./Snapshot").then(({ currentBaseline, onSnapshotTaken }) => {
      const read = () =>
        currentBaseline().then(
          (snapshot) => alive && setAt(snapshot && isNode(snapshot) ? snapshot.manifest.at : undefined),
          // 读不到快照不碍着记东西：这一行不显示就是了
          () => alive && setAt(undefined),
        );
      void read();
      if (alive) off = onSnapshotTaken(() => void read());
    });
    return () => {
      alive = false;
      off?.();
    };
  }, [root]);
  return at ? Math.max(0, Math.floor((Date.now() - Date.parse(at)) / 86_400_000)) : undefined;
}

interface BoardSelection {
  /** 正开着的白板，完整路径；眼前不是项目里的白板时是空的 */
  board: string;
  title: string;
  cards: { card: string; label: string }[];
}
const NO_SELECTION: BoardSelection = { board: "", title: "", cards: [] };

/** 眼前这块白板上选中了哪些卡片和分组框。画布不发「选中变了」的通知，照 AI 面板的办法隔一会儿看一眼 */
function useBoardSelection(root: string): BoardSelection {
  const [selection, setSelection] = useState(NO_SELECTION);
  const key = useRef("");
  useEffect(() => {
    const read = () => {
      const active = store.get(activeResourceTabAtom);
      const board =
        active instanceof Project &&
        !active.closing &&
        !active.tabName &&
        active.uri.scheme === "file" &&
        ResearchFolder.isInside(active.uri.fsPath, root)
          ? active
          : undefined;
      const next: BoardSelection = board
        ? {
            board: board.uri.fsPath,
            title: board.title,
            cards: board.stageManager
              .getSelectedEntities()
              .map((entity) => ({ card: entity.uuid, label: cardLabel(entity) })),
          }
        : NO_SELECTION;
      const nextKey = JSON.stringify(next);
      if (nextKey === key.current) return;
      key.current = nextKey;
      setSelection(next);
    };
    read();
    const timer = setInterval(read, 300);
    return () => clearInterval(timer);
  }, [root]);
  return selection;
}

/** 一条里关联的卡片最多挂这么多张。要挂更多，把它们放进一个分组框，关联到分组框 */
const MAX_LINKED = 8;
const SHOWN = 5;

export default function TaskPanel() {
  const t = useRecordText();
  const root = useProjectRoot();
  if (!root) return <p className="text-muted-foreground p-4 text-xs">{t("noProject")}</p>;
  return <Tasks key={root} root={root} t={t} />;
}

function Tasks({ root, t }: { root: string; t: Translate }) {
  const { record, setRecord, loading, reload } = useCurrentRecord(root);
  const days = useDaysSinceStage(root);
  const selection = useBoardSelection(root);
  const [busy, setBusy] = useState(false);
  const inSidebar = useContext(panelChromeContext) === "records";
  const [kind, setKind] = useAtom(taskKindAtom, { store });
  const [drafts, setDrafts] = useAtom(draftAtom, { store });
  const [scope, setScope] = useAtom(scopeAtom, { store });
  const [tag, setTag] = useAtom(tagAtom, { store });
  const focus = useAtomValue(focusAtom, { store });
  // auto：选中了卡片就关联；on：没选中卡片也把眼前的东西（白板、论文那一页、笔记）挂上；off：这一条不关联
  const [attach, setAttach] = useState<"auto" | "on" | "off">("auto");
  const [expanded, setExpanded] = useState<RecordGroup[]>([]);
  const input = useRef<HTMLInputElement>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      // 页签切走、收起时鼠标不会再发「移开了」，这里把画布上压暗的还原
      setTaskHover(null);
    };
  }, []);
  useEffect(() => {
    // 只在别处刚要求过的那一次把光标放进来；平常切回这一页不抢光标，按键还归画布
    if (focus === focusHandled) return;
    focusHandled = focus;
    // 侧栏这时可能还在窗口外面往里滑，不能让浏览器为了露出输入框去滚版面
    input.current?.focus({ preventScroll: true });
  }, [focus]);

  /**
   * 改记录的两个动作都走这里。文件在别处改过（你在 Obsidian 里改了、记录面板里改了）时存不进去：
   * 重读一遍；retry 给了就拿新读到的再做一次，不给就提示再点一次（那一条可能已经不是原来那一条了）。
   */
  async function change(action: (base: NodeRecord) => Promise<NodeRecord>, retry: boolean): Promise<boolean> {
    if (busy) return false;
    setBusy(true);
    try {
      let saved: NodeRecord;
      try {
        saved = await action(record ?? (await ensureNodeRecord(root)));
      } catch (cause) {
        if (!(cause instanceof Error) || cause.message !== "nodeRecord.conflict") throw cause;
        if (!retry) {
          reload();
          toast.info(t("reloaded"));
          return false;
        }
        saved = await action(await ensureNodeRecord(root));
      }
      if (alive.current) setRecord(saved);
      return true;
    } catch (cause) {
      toast.error(t("failed", { error: recordErrorText(cause) }));
      return false;
    } finally {
      if (alive.current) setBusy(false);
    }
  }

  // 这一条会关联到哪：画布上选中的卡片和分组框
  const linking: TaskCard[] =
    attach === "off"
      ? []
      : selection.cards
          .slice(0, MAX_LINKED)
          .map(({ card, label }) => ({ board: selection.board, card, label: label || selection.title }));

  const add = () => {
    const content = drafts[kind].trim();
    if (!content) return;
    void change(async (base) => {
      const links: RecordLink[] = [];
      for (const card of linking) {
        const link = await linkToTarget(root, base, {
          path: card.board,
          fragment: `node=${card.card}`,
          label: card.label,
        });
        if (link) links.push(link);
      }
      if (linking.length === 0 && attach === "on") {
        const link = await currentContextLink(root, base);
        if (link) links.push(link);
        else toast.info(t("noContext"));
      }
      return appendRecordItem(root, base, kind, content, undefined, { links });
    }, true).then((added) => {
      if (!added) return;
      setDrafts((value) => (value[kind] === drafts[kind] ? { ...value, [kind]: "" } : value));
      if (alive.current) setAttach("auto");
    });
  };
  const toggle = (item: RecordItem) => void change((base) => setRecordItemDone(root, base, item.id, !item.done), false);
  const openFile = () =>
    void (async () => {
      const current = record ?? (await ensureNodeRecord(root));
      const { openDocumentFile } = await import("./DocumentTab");
      await openDocumentFile(ResearchFolder.toAbsolute(current.path, root));
    })().catch((cause) => toast.error(recordErrorText(cause)));

  const tags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const item of record?.items ?? []) for (const name of item.tags) counts.set(name, (counts.get(name) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([name]) => name);
  }, [record]);
  // 标签没了（那几条改了或者封存了）就不再按它筛，不然清单是空的还找不到原因
  const activeTag = tag && tags.includes(tag) ? tag : null;
  const anyLinked = useMemo(
    () => !!record && record.items.some((item) => linkedCards(record, item).length > 0),
    [record],
  );
  const scoped: { board: string; cards: string[] } | undefined =
    scope === "selection" && selection.cards.length > 0
      ? { board: selection.board, cards: selection.cards.map(({ card }) => card) }
      : undefined;
  const filter = {
    tag: activeTag,
    scope: scoped && { board: ResearchFolder.toRelative(scoped.board, root), cards: scoped.cards },
  };
  const visible = (item: RecordItem) => matchesRecordFilter(record!, item, filter);
  const filtering = !!activeTag || !!scoped;
  const groups = RECORD_GROUPS.filter((name) => !inSidebar || (name === "note") === (kind === "note")).map((name) => ({
    name,
    items: groupItems(record, name).filter(visible),
  }));
  const nothing = groups.every(({ items }) => items.length === 0);

  // 做总结的当天算新阶段的第 1 天
  const since = days === undefined ? t("noNode") : t("sinceNode", { days: days + 1 });
  const selectionLabel =
    selection.cards.length === 0
      ? t("tasks.nothingSelected")
      : (selection.cards[0].label || selection.title) +
        (selection.cards.length > 1 ? t("tasks.andMore", { count: selection.cards.length }) : "");
  const linkingLabel =
    linking.length > 0
      ? linking[0].label + (linking.length > 1 ? t("tasks.andMore", { count: linking.length }) : "")
      : "";

  return (
    <div
      className="bg-background text-foreground flex size-full min-h-0 flex-col"
      // 在页签里打字、按键，不能漏到画布上去（删除键会删卡片）
      onKeyDown={(event) => event.stopPropagation()}
      onKeyUp={(event) => event.stopPropagation()}
    >
      <div className="flex h-11 shrink-0 items-center gap-1.5 pr-3 pl-4">
        <Folder className="text-muted-foreground size-3.5 shrink-0" />
        <h2 className="min-w-0 truncate text-[13px] font-medium" title={root}>
          {projectName(root)}
        </h2>
        <span className="text-muted-foreground truncate text-xs" title={since}>
          {since}
        </span>
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-foreground size-7"
          title={t("showAll")}
          aria-label={t("showAll")}
          onClick={() => openRecordPanel()}
        >
          <Maximize2 className="size-3.5" />
        </Button>
        <Button
          variant="ghost"
          size="icon"
          className="text-muted-foreground hover:text-foreground size-7"
          title={t("openFile")}
          aria-label={t("openFile")}
          onClick={openFile}
        >
          <FileText className="size-3.5" />
        </Button>
      </div>
      <div className="flex shrink-0 flex-col gap-2 px-4 pt-1">
        {!inSidebar && (
          <div className="flex items-center gap-1">
            {RECORD_KINDS.map((candidate) => (
              <Button
                key={candidate}
                size="sm"
                variant={candidate === kind ? "secondary" : "ghost"}
                className="h-6 rounded-[6px] px-2 text-xs"
                aria-pressed={candidate === kind}
                onClick={() => setKind(candidate)}
              >
                {t(`kind.${candidate}`)}
              </Button>
            ))}
          </div>
        )}
        <div className="relative flex items-center">
          <Plus className="text-muted-foreground pointer-events-none absolute left-2.5 size-4" />
          <Input
            ref={input}
            className="bg-foreground/[0.04] focus-visible:bg-background focus-visible:border-foreground/25 h-9 rounded-[9px] border-transparent px-8 text-[13px] shadow-none focus-visible:ring-0 md:text-[13px]"
            value={drafts[kind]}
            disabled={busy}
            placeholder={t(`placeholder.${kind}`)}
            onChange={(event) => {
              const text = event.target.value;
              setDrafts((value) => ({ ...value, [kind]: text }));
            }}
            onKeyDown={(event) => {
              // 输入法还在选字时的回车不算
              if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) add();
            }}
          />
          <button
            type="button"
            className={cn(
              "hover:bg-accent absolute right-1 flex size-7 cursor-pointer items-center justify-center rounded-md",
              linking.length || attach === "on" ? "text-primary" : "text-muted-foreground",
            )}
            aria-label={t("attach")}
            aria-pressed={!!linking.length || attach === "on"}
            title={t("attachHint")}
            onClick={() =>
              setAttach((value) =>
                selection.cards.length ? (value === "off" ? "auto" : "off") : value === "on" ? "auto" : "on",
              )
            }
          >
            <Link2 className="size-4" />
          </button>
        </div>
        {(linking.length > 0 || attach === "on") && (
          <span
            className="text-primary inline-flex max-w-full items-center gap-1 py-0.5 text-xs"
            title={selection.cards.length > MAX_LINKED ? t("tasks.linkLimit", { count: MAX_LINKED }) : undefined}
          >
            <Link2 className="size-3 shrink-0" />
            <span className="truncate">{linkingLabel ? t("tasks.linkTo", { label: linkingLabel }) : t("attach")}</span>
            <button
              type="button"
              className="hover:bg-primary/15 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-full"
              title={t("tasks.unlink")}
              aria-label={t("tasks.unlink")}
              onClick={() => setAttach("off")}
            >
              <X className="size-3" />
            </button>
          </span>
        )}
      </div>
      {(tags.length > 0 || anyLinked || scope !== "all") && (
        <div className="flex shrink-0 flex-wrap items-center gap-1 px-4 pt-2" role="group">
          <FilterChip
            active={scope === "selection"}
            title={t("tasks.onlySelectedHint")}
            onClick={() => setScope(scope === "selection" ? "all" : "selection")}
          >
            <MousePointerClick className="size-3 shrink-0" />
            <span className="truncate">
              {scope === "selection" ? t("tasks.onlySelectedNow", { label: selectionLabel }) : t("tasks.onlySelected")}
            </span>
          </FilterChip>
          {tags.map((name) => (
            <FilterChip
              key={name}
              active={name === activeTag}
              title={t("tasks.onlyTag", { tag: name })}
              onClick={() => setTag(name === activeTag ? null : name)}
            >
              #{name}
            </FilterChip>
          ))}
        </div>
      )}
      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-4 py-4">
        {!loading && nothing && !filtering && (
          <p className="text-muted-foreground text-xs">
            {inSidebar ? t(kind === "task" ? "tasks.emptyTasks" : "tasks.emptyNotes") : t("tasks.empty")}
          </p>
        )}
        {!loading && nothing && filtering && (
          <p className="text-muted-foreground text-xs">
            {t("tasks.noMatch")}
            {filtering && (
              <button
                type="button"
                className="text-primary ml-2 cursor-pointer hover:underline"
                onClick={() => {
                  setTag(null);
                  setScope("all");
                }}
              >
                {t("tasks.clearFilter")}
              </button>
            )}
          </p>
        )}
        {groups.map(({ name, items }) => {
          if (items.length === 0) return null;
          // 未完成的任务是要一直盯着的，全列；已完成的和备注只列最近几条。筛过以后本来就不多，也全列
          const whole = name === "open" || filtering || expanded.includes(name);
          const shown = whole ? items : items.slice(-SHOWN);
          return (
            <section key={name} aria-label={t(`group.${name}`)}>
              <div className="text-muted-foreground mb-1 flex items-center gap-1.5">
                <h3 className="text-xs font-medium">
                  {name === "open" && inSidebar ? t("state.open") : t(`group.${name}`)}
                </h3>
                <span className="text-xs tabular-nums">{items.length}</span>
                {name !== "open" && !filtering && items.length > SHOWN && (
                  <button
                    type="button"
                    className="text-muted-foreground ml-auto flex cursor-pointer items-center gap-0.5 text-[11px] hover:underline"
                    onClick={() =>
                      setExpanded((value) =>
                        value.includes(name) ? value.filter((key) => key !== name) : [...value, name],
                      )
                    }
                  >
                    <ChevronDown className={cn("size-3", whole && "rotate-180")} />
                    {t(whole ? "less" : "more", { count: items.length - SHOWN })}
                  </button>
                )}
              </div>
              {shown.map((item) => (
                <Row key={item.id} root={root} record={record!} item={item} busy={busy} onToggle={toggle} t={t} />
              ))}
            </section>
          );
        })}
      </div>
    </div>
  );
}

function FilterChip({
  active,
  title,
  onClick,
  children,
}: {
  active: boolean;
  title: string;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      title={title}
      className={cn(
        "inline-flex max-w-full cursor-pointer items-center gap-1 rounded-md px-2 py-1 text-xs transition-colors",
        active
          ? "bg-foreground/[0.09] text-foreground font-medium"
          : "text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground",
      )}
      onClick={onClick}
    >
      {children}
    </button>
  );
}

function Row({
  root,
  record,
  item,
  busy,
  onToggle,
  t,
}: {
  root: string;
  record: NodeRecord;
  item: RecordItem;
  busy: boolean;
  onToggle: (item: RecordItem) => void;
  t: Translate;
}) {
  const title = item.summary || summarizeRecordItem(item.text) || t("untitled");
  const follow = (link: RecordLink) =>
    void openRecordLink(root, record, link).catch((cause) => toast.error(recordErrorText(cause)));
  // 关联了卡片的，点标题就去画布上找它；没关联的，点标题看详细内容
  const cardLink = item.links.find((link) => linkedCards(record, { links: [link] }).length > 0);
  return (
    <div
      className="group/row hover:bg-foreground/[0.04] focus-within:bg-foreground/[0.04] -mx-2 flex items-start gap-2.5 rounded-lg px-2 py-2"
      // 鼠标停在这一条上：画布上它关联的卡片保持原样，别的变淡
      onMouseEnter={() =>
        setTaskHover(
          linkedCards(record, item).map(({ board, card }) => ({ board: ResearchFolder.toAbsolute(board, root), card })),
        )
      }
      onMouseLeave={() => setTaskHover(null)}
    >
      {item.kind === "note" ? (
        <span className="bg-muted-foreground/50 mx-1 mt-1.5 size-1.5 shrink-0 rounded-full" />
      ) : (
        <input
          type="checkbox"
          checked={item.done}
          disabled={busy}
          aria-label={t(item.done ? "markPending" : "markDone", { text: title })}
          className="accent-foreground mt-[3px] size-3.5 shrink-0 cursor-pointer"
          onChange={() => onToggle(item)}
        />
      )}
      <div className="min-w-0 flex-1">
        <button
          type="button"
          className={cn(
            "block w-full cursor-pointer text-left text-[13px] leading-5 break-words",
            item.done ? "text-muted-foreground line-through" : "underline-offset-2 hover:underline",
          )}
          title={cardLink ? t("tasks.locate", { label: cardLink.label }) : t("tasks.details")}
          onClick={() => (cardLink ? follow(cardLink) : openRecordPanel(item.id))}
        >
          {title}
          {item.tags.map((name) => (
            <span key={name} className="text-muted-foreground ml-1.5 text-[11px]">
              #{name}
            </span>
          ))}
        </button>
        {!!item.images?.length && (
          <button
            type="button"
            className="text-muted-foreground flex cursor-pointer items-center gap-1 text-[11px] hover:underline"
            onClick={() => openRecordPanel(item.id)}
          >
            <Images className="size-3" />
            {t("imageCount", { count: item.images.length })}
          </button>
        )}
        {item.links.length > 0 && (
          <div className="flex flex-wrap gap-x-3">
            {item.links.map((link, index) => (
              <button
                key={`${link.href}-${index}`}
                type="button"
                title={displayRecordLink(record.path, link.href)}
                className="text-muted-foreground hover:text-foreground mt-0.5 inline-flex max-w-full cursor-pointer items-center gap-1 text-xs hover:underline"
                onClick={() => follow(link)}
              >
                <ExternalLink className="size-3 shrink-0" />
                <span className="truncate">{link.label || displayRecordLink(record.path, link.href)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
      <button
        type="button"
        className="text-muted-foreground hover:text-foreground mt-0.5 shrink-0 cursor-pointer opacity-0 group-hover/row:opacity-100 focus-visible:opacity-100"
        title={t("tasks.details")}
        aria-label={t("tasks.detailsOf", { text: title })}
        onClick={() => openRecordPanel(item.id)}
      >
        <SquarePen className="size-3.5" />
      </button>
    </div>
  );
}

const taskPanelTabIds = new Set<string>();
const findOpenTab = () => store.get(tabsAtom).find((tab) => !tab.closing && taskPanelTabIds.has(tab.id));

TaskPanel.open = () => {
  const existing = findOpenTab();
  if (existing) {
    TabWorkspace.focus(existing.id);
    return existing;
  }
  const tab = createSubWindow("TaskPanel", {
    title: i18next.t("nodeRecord.tasks.title", { ns: "research" }),
    closable: false,
    closeOnEscape: false,
    children: <TaskPanel />,
    rect: new Rectangle(new Vector(8, 88), new Vector(340, window.innerHeight - 96)),
  });
  taskPanelTabIds.add(tab.id);
  markResearchPanelTab("tasks", tab.id);
  return tab;
};

/** 没打开就打开；被同组别的页挡住就切到前面；已经看得见就关掉 */
TaskPanel.toggle = async () => {
  const existing = findOpenTab();
  if (!existing) {
    TaskPanel.open();
    return;
  }
  if (isTabVisibleInWorkspace(existing.id)) {
    taskPanelTabIds.delete(existing.id);
    await TabWorkspace.close(existing.id);
  } else TabWorkspace.focus(existing.id);
};

/**
 * 别处要用「任务」页签时调：把它打开、切到前面，光标放进输入框。
 * 右键「添加任务」也调它，不用带参数：输入框自己跟着画布上选中的走。
 */
export function openTaskPanel(): void {
  if (!ResearchFolder.getRoot()) {
    toast.warning(i18next.t("nodeRecord.noProject", { ns: "research" }));
    return;
  }
  store.set(taskKindAtom, "task");
  TaskPanel.open();
  store.set(focusAtom, (value) => value + 1);
}
