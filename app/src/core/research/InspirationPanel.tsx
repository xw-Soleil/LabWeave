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
import { createSubWindow } from "@/core/subWindowOpen";
import { TabWorkspace } from "@/core/TabWorkspace";
import { store, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import {
  Check,
  ChevronDown,
  ChevronRight,
  HelpCircle,
  Lightbulb,
  ListTodo,
  MoreHorizontal,
  Pencil,
  Shapes,
  Trash2,
  Undo2,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import { BoardSubMenu } from "./BoardMenu";
import {
  addInspiration,
  clearInspirationPlaced,
  INSPIRATION_CHANGED_EVENT,
  INSPIRATION_KINDS,
  loadInspirations,
  removeInspiration,
  updateInspiration,
  type Inspiration,
  type InspirationKind,
} from "./Inspiration";
import { dropInspirationAtClientPoint, sendInspirationToBoard } from "./InspirationToBoard";
import { ResearchFolder } from "./ResearchFolder";
import { isTabVisibleInWorkspace, markResearchPanelTab } from "./ResearchSession";
import { hidePeekForDrag } from "./SidePanels";

/*
 * 灵感库面板：左侧栏里的一页卡片。顶上敲一句回车就记下，卡片可以改、勾、删，
 * 想清楚了就拖到白板上，或者从菜单发到某一块白板。发过去的卡片留在库里，收在「已上白板」下面。
 */

type Translate = (key: string, options?: Record<string, unknown>) => string;

function useInspirationText(): Translate {
  const { t } = useTranslation("research");
  return useCallback(
    (key, options) => t(`inspiration.${key}`, { ...options, interpolation: { escapeValue: false } }),
    [t],
  );
}

/** 错误代码换成给人看的话：inspiration.xxx 有专门的文案，别的原样给 */
export function inspirationErrorText(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const key = /^inspiration\.(\w+)$/.exec(message)?.[1];
  return key && i18next.exists(`inspiration.errors.${key}`, { ns: "research" })
    ? i18next.t(`inspiration.errors.${key}`, { ns: "research" })
    : message;
}

const showError = (error: unknown) => void toast.error(inspirationErrorText(error));

const KIND_ICONS = { idea: Lightbulb, question: HelpCircle, todo: ListTodo } as const;
const KIND_TONES: Record<InspirationKind, string> = {
  idea: "text-amber-500",
  question: "text-sky-500",
  todo: "text-emerald-500",
};

function useProjectRoot() {
  const [root, setRoot] = useState(() => ResearchFolder.getRoot());
  useEffect(() => Settings.watch("researchFolderPath", () => setRoot(ResearchFolder.getRoot())), []);
  return root;
}

/** 读这个项目的灵感库；这里或别处改了、切回窗口时重读 */
function useInspirations(root: string) {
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

function shortDate(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString(i18next.language, { month: "numeric", day: "numeric" });
}

/** 卡片上原位改字：回车或点别处存，Esc 不存。onFinish 拿到 null 表示不存 */
function CardEditor({
  initial,
  label,
  onFinish,
}: {
  initial: string;
  label: string;
  onFinish: (text: string | null) => void;
}) {
  const [draft, setDraft] = useState(initial);
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    field.current?.focus();
    field.current?.setSelectionRange(field.current.value.length, field.current.value.length);
  }, []);
  return (
    <Textarea
      ref={field}
      value={draft}
      aria-label={label}
      className="min-h-7 flex-1 resize-none px-1.5 py-0.5 text-[13px] select-text md:text-[13px]"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={() => onFinish(draft)}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === "Enter" && !event.shiftKey) {
          event.preventDefault();
          onFinish(draft);
        } else if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onFinish(null);
        }
      }}
    />
  );
}

function Card({
  item,
  root,
  editing,
  onEdit,
  onPointerDown,
}: {
  item: Inspiration;
  root: string;
  editing: boolean;
  onEdit: (id: string) => void;
  onPointerDown: (event: ReactPointerEvent<HTMLDivElement>, item: Inspiration) => void;
}) {
  const t = useInspirationText();
  const [menuOpen, setMenuOpen] = useState(false);
  const startingEdit = useRef(false);
  const finished = useRef(false);
  const Icon = KIND_ICONS[item.kind];
  const placed = item.placed.at(-1);

  const finishEdit = (draft: string | null) => {
    // 回车收起输入框时它还会再失焦一次，只认第一次
    if (finished.current) return;
    finished.current = true;
    onEdit("");
    const text = draft?.trim();
    if (text && text !== item.text) void updateInspiration(root, item.id, { text }).catch(showError);
  };
  const startEdit = () => {
    finished.current = false;
    onEdit(item.id);
  };
  const remove = async () => {
    const confirmed = await Dialog.confirm(t("deleteTitle"), t("deleteHint", { text: item.text.slice(0, 80) }), {
      destructive: true,
    });
    if (confirmed) await removeInspiration(root, item.id);
  };

  return (
    <div
      className={cn(
        "group bg-card hover:border-foreground/25 rounded-[8px] border px-2 py-1.5 text-[13px] select-none",
        !editing && "cursor-grab",
        item.done && "opacity-60",
      )}
      onPointerDown={editing ? undefined : (event) => onPointerDown(event, item)}
      onContextMenu={(event) => {
        event.preventDefault();
        setMenuOpen(true);
      }}
    >
      <div className="flex items-start gap-1.5">
        {item.kind === "todo" ? (
          <button
            type="button"
            role="checkbox"
            aria-checked={item.done}
            aria-label={t(item.done ? "markUndone" : "markDone")}
            title={t(item.done ? "markUndone" : "markDone")}
            className={cn(
              "mt-0.5 flex size-4 shrink-0 cursor-pointer items-center justify-center rounded-[4px] border",
              item.done ? "border-emerald-500 bg-emerald-500 text-white" : "border-emerald-500/70",
            )}
            onClick={() => void updateInspiration(root, item.id, { done: !item.done }).catch(showError)}
          >
            {item.done && <Check className="size-3" />}
          </button>
        ) : (
          <Icon className={cn("mt-0.5 size-4 shrink-0", KIND_TONES[item.kind])} aria-label={t(`kinds.${item.kind}`)} />
        )}
        {editing ? (
          <CardEditor initial={item.text} label={t("edit")} onFinish={finishEdit} />
        ) : (
          <p
            className={cn("min-w-0 flex-1 break-words whitespace-pre-wrap", item.done && "line-through")}
            onDoubleClick={startEdit}
          >
            {item.text}
          </p>
        )}
        <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("more")}
              className="text-muted-foreground size-5 shrink-0 rounded-[4px] opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [&_svg]:size-3.5"
            >
              <MoreHorizontal />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            align="end"
            className="min-w-44"
            // 选了「编辑」以后焦点要进输入框；让菜单把焦点还给按钮的话，输入框当场失焦，等于立刻结束编辑
            onCloseAutoFocus={(event) => {
              if (!startingEdit.current) return;
              startingEdit.current = false;
              event.preventDefault();
            }}
          >
            <BoardSubMenu
              label={t("toBoard")}
              onPick={(board) => void sendInspirationToBoard(root, item, board).catch(showError)}
            />
            <DropdownMenuItem
              onSelect={() => {
                startingEdit.current = true;
                startEdit();
              }}
            >
              <Pencil />
              {t("edit")}
            </DropdownMenuItem>
            <DropdownMenuSub>
              <DropdownMenuSubTrigger>
                <Shapes />
                {t("changeKind")}
              </DropdownMenuSubTrigger>
              <DropdownMenuSubContent>
                <DropdownMenuRadioGroup
                  value={item.kind}
                  onValueChange={(kind) =>
                    void updateInspiration(root, item.id, { kind: kind as InspirationKind }).catch(showError)
                  }
                >
                  {INSPIRATION_KINDS.map((kind) => (
                    <DropdownMenuRadioItem key={kind} value={kind}>
                      {t(`kinds.${kind}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuSub>
            {placed && (
              <DropdownMenuItem onSelect={() => void clearInspirationPlaced(root, item.id).catch(showError)}>
                <Undo2 />
                {t("unplace")}
              </DropdownMenuItem>
            )}
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => void remove().catch(showError)}>
              <Trash2 />
              {t("delete")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="text-muted-foreground mt-1 flex min-w-0 gap-1.5 pl-[22px] text-[11px]">
        <span className="shrink-0">{t(`kinds.${item.kind}`)}</span>
        <span className="shrink-0">{shortDate(item.createdAt)}</span>
        {placed && <span className="min-w-0 truncate">{t("placedOn", { board: placed.board })}</span>}
      </div>
    </div>
  );
}

export default function InspirationPanel() {
  const t = useInspirationText();
  const root = useProjectRoot();
  const { items, error } = useInspirations(root);
  const [kind, setKind] = useState<InspirationKind>("idea");
  const [draft, setDraft] = useState("");
  const [filter, setFilter] = useState<InspirationKind | "all">("all");
  const [showPlaced, setShowPlaced] = useState(false);
  const [editing, setEditing] = useState("");
  const [drag, setDrag] = useState<{ item: Inspiration; x: number; y: number } | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);

  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    setDraft("");
    addInspiration(root, { kind, text }).catch((cause: unknown) => {
      // 没记成：把字还给输入框，免得白敲
      setDraft((current) => current || text);
      showError(cause);
    });
  };

  // 用指针事件拖：Windows 上原生的拖放目标会吃掉 HTML5 的拖拽事件
  const onCardPointerDown = (event: ReactPointerEvent<HTMLDivElement>, item: Inspiration) => {
    if (event.button !== 0) return;
    if (event.target instanceof Element && event.target.closest("button, textarea, [role='menu']")) return;
    const card = event.currentTarget;
    const pointerId = event.pointerId;
    const startX = event.clientX;
    const startY = event.clientY;
    let dragging = false;
    const onMove = (move: PointerEvent) => {
      if (move.pointerId !== pointerId) return;
      if (!dragging) {
        if (Math.hypot(move.clientX - startX, move.clientY - startY) < 5) return;
        dragging = true;
        card.setPointerCapture(pointerId);
        const edge = rootRef.current?.closest<HTMLElement>("[data-pg-side-panel]")?.dataset.pgSidePanel;
        if (edge === "left" || edge === "right") hidePeekForDrag(edge);
      }
      setDrag({ item, x: move.clientX, y: move.clientY });
    };
    const finish = (drop: PointerEvent | null) => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
      window.removeEventListener("keydown", onKeyDown, true);
      setDrag(null);
      if (!dragging || !drop) return;
      const panel =
        rootRef.current?.closest<HTMLElement>("[data-pg-side-panel], [data-pg-tab-group-id]") ?? rootRef.current;
      const rect = panel?.getBoundingClientRect();
      if (
        rect &&
        drop.clientX >= rect.left &&
        drop.clientX <= rect.right &&
        drop.clientY >= rect.top &&
        drop.clientY <= rect.bottom
      )
        return;
      void dropInspirationAtClientPoint(root, item, drop.clientX, drop.clientY).catch(showError);
    };
    const onUp = (up: PointerEvent) => {
      if (up.pointerId === pointerId) finish(up);
    };
    const onCancel = (cancel: PointerEvent) => {
      if (cancel.pointerId === pointerId) finish(null);
    };
    const onKeyDown = (key: KeyboardEvent) => {
      if (key.key === "Escape" && dragging) {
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
    return <p className="text-muted-foreground p-4 text-sm">{t("noProject")}</p>;
  }

  const all = items ?? [];
  const waiting = all.filter((item) => item.placed.length === 0);
  const matches = (item: Inspiration) => filter === "all" || item.kind === filter;
  const shown = waiting.filter(matches);
  const placed = all.filter((item) => item.placed.length > 0 && matches(item));
  const renderCard = (item: Inspiration) => (
    <Card
      key={item.id}
      item={item}
      root={root}
      editing={editing === item.id}
      onEdit={setEditing}
      onPointerDown={onCardPointerDown}
    />
  );

  return (
    <div ref={rootRef} className="flex h-full min-h-0 min-w-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1.5 border-b p-2">
        <Textarea
          value={draft}
          placeholder={t(`placeholder.${kind}`)}
          aria-label={t("title")}
          className="max-h-40 min-h-9 resize-none px-2 py-1.5 text-[13px] md:text-[13px]"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
        />
        <div className="flex items-center gap-1">
          {INSPIRATION_KINDS.map((option) => {
            const Icon = KIND_ICONS[option];
            return (
              <button
                key={option}
                type="button"
                aria-pressed={kind === option}
                className={cn(
                  "flex h-6 cursor-pointer items-center gap-1 rounded-[6px] px-1.5 text-[12px]",
                  kind === option ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60",
                )}
                onClick={() => setKind(option)}
              >
                <Icon className={cn("size-3.5", KIND_TONES[option])} />
                {t(`kinds.${option}`)}
              </button>
            );
          })}
          <Button
            size="sm"
            className="ml-auto h-6 rounded-[6px] px-2 text-[12px]"
            disabled={!draft.trim()}
            onClick={submit}
          >
            {t("add")}
          </Button>
        </div>
      </div>
      {error ? (
        <p className="text-destructive p-3 text-[13px]">{t("loadFailed", { message: error })}</p>
      ) : (
        <>
          <div className="flex shrink-0 flex-wrap gap-1 px-2 pt-2 text-[12px]">
            {(["all", ...INSPIRATION_KINDS] as const).map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={filter === option}
                className={cn(
                  "cursor-pointer rounded-full border px-2 py-0.5",
                  filter === option
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "text-muted-foreground hover:bg-accent/60 border-transparent",
                )}
                onClick={() => setFilter(option)}
              >
                {option === "all" ? t("filterAll") : t(`kinds.${option}`)}{" "}
                {option === "all" ? waiting.length : waiting.filter((item) => item.kind === option).length}
              </button>
            ))}
          </div>
          <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto p-2">
            {items !== null && shown.length === 0 && (
              <p className="text-muted-foreground px-1 py-2 text-[12px]">
                {t(waiting.length === 0 ? "empty" : "emptyFiltered")}
              </p>
            )}
            {shown.map(renderCard)}
            {placed.length > 0 && (
              <>
                <button
                  type="button"
                  aria-expanded={showPlaced}
                  className="text-muted-foreground hover:text-foreground mt-1 flex cursor-pointer items-center gap-1 px-1 text-[12px]"
                  onClick={() => setShowPlaced((value) => !value)}
                >
                  {showPlaced ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}
                  {t("placed", { n: placed.length })}
                </button>
                {showPlaced && placed.map(renderCard)}
              </>
            )}
          </div>
        </>
      )}
      {drag &&
        createPortal(
          <div
            className="bg-popover text-popover-foreground pointer-events-none fixed z-[9999] max-w-60 truncate rounded-md border px-2 py-1 text-xs shadow-md"
            style={{ left: drag.x + 12, top: drag.y + 8 }}
          >
            {drag.item.text}
          </div>,
          document.body,
        )}
    </div>
  );
}

const panelTabIds = new Set<string>();
const findOpenTab = () => store.get(tabsAtom).find((tab) => !tab.closing && panelTabIds.has(tab.id));

export function openInspirationPanel() {
  const existing = findOpenTab();
  if (existing) {
    TabWorkspace.focus(existing.id);
    return existing;
  }
  const tab = createSubWindow("InspirationWindow", {
    title: i18next.t("inspiration.title", { ns: "research" }),
    icon: Lightbulb,
    closable: false,
    closeOnEscape: false,
    children: <InspirationPanel />,
    rect: new Rectangle(new Vector(8, 88), new Vector(300, window.innerHeight - 96)),
  });
  panelTabIds.add(tab.id);
  markResearchPanelTab("inspiration", tab.id);
  return tab;
}

/** 面板被定制成不在侧栏里（浮动等）时的开关：看得见就关掉，否则打开或切到前面 */
export async function toggleInspirationPanel() {
  const existing = findOpenTab();
  if (!existing) {
    openInspirationPanel();
    return;
  }
  if (isTabVisibleInWorkspace(existing.id)) {
    panelTabIds.delete(existing.id);
    await TabWorkspace.close(existing.id);
  } else TabWorkspace.focus(existing.id);
}
