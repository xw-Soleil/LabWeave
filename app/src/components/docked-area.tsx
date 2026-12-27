import { ProjectTabs, startTabDrag } from "@/ProjectTabs";
import TabContextMenu from "./tab-context-menu";
import { Project, ProjectState } from "@/core/Project";
import { isPdfTab, KeptPdfTabs } from "@/core/research/KeptPdfTabs";
import { KeptLibraryTab, LibraryTab } from "@/core/research/LibraryTab";
import { findResearchPanelTab, peekLeftSide } from "@/core/research/ResearchSession";
import { SinceLastToggle } from "@/core/research/SinceLastToggle";
import { NodeStrip } from "@/core/research/NodeStrip";
import { StageReviewTray } from "@/core/research/StageReviewTray";
import { stageReviewAtom } from "@/core/research/StageReview";
import { sideDropPreviewAtom } from "@/core/research/SidePanelDrag";
import { isTemporaryWorkspace } from "@/core/research/TemporaryWorkspace";
import { TextNodeToolbar } from "@/core/research/TextNodeToolbar";
import { Settings } from "@/core/service/Settings";
import {
  enterSidePanel,
  enterSidePeekTrigger,
  focusModeAtom,
  isSidePanelShown,
  leaveSidePeekArea,
  panelChromeContext,
  setCompactPanels,
  setSidePanelPinned,
  taskKindAtom,
  useSidePanelStates,
  type SidePanelState,
} from "@/core/research/SidePanels";
import { Tab } from "@/core/Tab";
import {
  clampSidePanelWidth,
  getTabGroups,
  parseSidePanelWidth,
  separateFixedSideGroups,
  type FixedSideEdge,
  type TabGroup,
  type TabGroupNode,
  type TabSplit,
} from "@/core/TabGroup";
import { TabWorkspace } from "@/core/TabWorkspace";
import { activeTabAtom, store, tabDropTargetAtom, tabGroupRootAtom, tabsAtom } from "@/state";
import { cn } from "@/utils/cn";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { useAtom, useAtomValue } from "jotai";
import { Brush, Check, FolderOutput, Hand, Link, Maximize, Minus, MousePointer2, Pin, Plus, X } from "lucide-react";
import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  DOCKED_TOP,
  floatingWorkspaceAtom,
  RESEARCH_FLOAT_TOP,
  RESEARCH_SIDE_PANEL_LEFT,
  RIBBON_WIDTH,
  useShortcutText,
  withShortcut,
} from "./activity-rail";
import ResearchWelcome from "./research-welcome";
import { Button } from "./ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "./ui/tooltip";

interface ProjectStatusInfo {
  nodes: number;
  edges: number;
  selected: number;
  state: "saved" | "stashed" | "unsaved";
  scalePercent: number;
  noVisibleNodes: boolean;
  temporary: boolean;
}

function readProjectStatus(project: Project): ProjectStatusInfo {
  const manager = project.stageManager;
  const entities = manager.getEntities();
  const view = project.renderer.getCoverWorldRectangle();
  const hasVisibleNode = entities.some((entity) => {
    if (entity.isHiddenBySectionCollapse) return false;
    const rect = entity.collisionBox.getRectangle();
    return view.isCollideWith(rect) && Math.max(rect.width, rect.height) * project.camera.currentScale >= 1;
  });
  return {
    nodes: entities.length,
    edges: manager.getAssociations().length,
    selected: manager.getSelectedStageObjects().length,
    state: (
      {
        [ProjectState.Saved]: "saved",
        [ProjectState.Stashed]: "stashed",
        [ProjectState.Unsaved]: "unsaved",
      } as const
    )[project.projectState],
    scalePercent: Math.round(project.camera.currentScale * 100),
    noVisibleNodes: entities.length > 0 && !hasVisibleNode,
    // 另存为进研究文件夹、换研究文件夹以后，下一次读取就跟着变
    temporary: isTemporaryWorkspace(project),
  };
}

function sameStatus(a: ProjectStatusInfo | null, b: ProjectStatusInfo) {
  return !!a && (Object.keys(b) as (keyof ProjectStatusInfo)[]).every((key) => a[key] === b[key]);
}

/** 节点数、连线数、保存状态和缩放比例；每 250ms 读一次，没变化时不重新渲染 */
function useProjectStatus(project: Project) {
  const [status, setStatus] = useState<ProjectStatusInfo | null>(null);
  useEffect(() => {
    const update = () => {
      const next = readProjectStatus(project);
      setStatus((previous) => (sameStatus(previous, next) ? previous : next));
    };
    update();
    const interval = window.setInterval(update, 250);
    return () => window.clearInterval(interval);
  }, [project]);
  return status;
}

function StatusBarButton({
  label,
  keyBindId = "",
  pressed,
  className,
  onClick,
  children,
}: {
  label: string;
  keyBindId?: string;
  pressed?: boolean;
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  const shortcut = useShortcutText(keyBindId);
  return (
    <Tooltip>
      <TooltipTrigger>
        <Button
          variant="ghost"
          aria-label={label}
          aria-pressed={pressed}
          className={cn(
            "text-muted-foreground hover:bg-accent hover:text-foreground dark:hover:bg-accent h-7 min-w-7 rounded-[7px] p-0 text-xs font-medium has-[>svg]:px-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-[15px]",
            pressed && "bg-foreground/[0.075] text-foreground",
            className,
          )}
          onClick={onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="top">{withShortcut(label, shortcut)}</TooltipContent>
    </Tooltip>
  );
}

/**
 * 版面的几层容器只负责裁切，不该滚动。可是 scrollIntoView 和 focus 会连裁切着的容器一起滚：
 * 收在窗口外的侧栏里一聚焦，或者回看的节点条滚到当前节点，整页就被推出窗口一截，
 * 标签和状态条缺了头、右边露出白边，而且没有滚动条能拉回来。
 * 新内核用 overflow: clip 直接不让滚；macOS 11、12 自带的内核不认 clip，滚了就拨回去。
 */
const CLIPPED = "overflow-hidden supports-[overflow:clip]:overflow-clip";

function keepUnscrolled(event: React.UIEvent<HTMLElement>) {
  const element = event.currentTarget;
  if (event.target !== element) return;
  if (element.scrollLeft !== 0 || element.scrollTop !== 0) element.scrollTo(0, 0);
}

function ResearchStatusBar({
  project,
  isClassroomMode,
  left,
  right,
}: {
  project: Project;
  isClassroomMode: boolean;
  /** 左侧栏固定显示时要让开它 */
  left: string;
  right: string;
}) {
  const { t } = useTranslation("research");
  const status = useProjectStatus(project);
  const [hand, setHand] = useState(() => project.controller.camera.handTool);
  const [mouseMode] = Settings.use("mouseLeftMode");
  const Pointer = mouseMode === "draw" ? Brush : mouseMode === "connectAndCut" ? Link : MousePointer2;
  const setTool = (pan: boolean) => {
    project.controller.camera.setHandTool(pan);
    setHand(pan);
  };
  // 白板可能因为打开设置等原因暂停了渲染，按钮改了视野要让它马上重画
  const act = (action: () => void) => () => {
    action();
    project.loop();
  };
  const summary = status
    ? [
        t("statusBar.nodes", { count: status.nodes }),
        t("statusBar.edges", { count: status.edges }),
        ...(status.selected > 0 ? [t("statusBar.selected", { count: status.selected })] : []),
        t(`statusBar.${status.state}`),
        ...(status.noVisibleNodes ? [t("statusBar.noVisibleNodes")] : []),
      ].join(" · ")
    : "";

  return (
    <div
      className={cn(
        "text-muted-foreground pointer-events-none absolute bottom-3 z-10 flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums",
        isClassroomMode && "opacity-0 transition-opacity hover:opacity-100",
      )}
      style={{ left, right, containerType: "inline-size" }}
    >
      <div className="pg-board-bar pointer-events-auto flex max-w-full min-w-0 items-center gap-1 px-1 py-1 @min-[330px]:max-w-[calc(100%-14rem)]">
        <SinceLastToggle project={project} />
        {status?.temporary && (
          <span
            className="flex shrink-0 cursor-default items-center gap-1 px-1 font-medium text-amber-700 dark:text-amber-400"
            title={t("statusBar.outsideFolderHint")}
          >
            <FolderOutput aria-label={t("statusBar.outsideFolder")} className="size-3.5" />
            <span className="@max-[550px]:hidden">{t("statusBar.outsideFolder")}</span>
          </span>
        )}
        {status && (
          <span
            className="border-border/80 flex min-w-0 items-center gap-1.5 px-1.5 not-first:border-l not-first:pl-2"
            title={summary}
          >
            {status.state === "saved" ? (
              <Check className="size-3.5 shrink-0" />
            ) : (
              <span className="size-1.5 shrink-0 rounded-full bg-amber-500" />
            )}
            <span className="truncate @max-[405px]:sr-only">{t(`statusBar.${status.state}`)}</span>
            {status.selected > 0 && (
              <span className="truncate @max-[625px]:hidden">
                {t("statusBar.selected", { count: status.selected })}
              </span>
            )}
            {status.noVisibleNodes && (
              <span className="truncate @max-[625px]:hidden">{t("statusBar.noVisibleNodes")}</span>
            )}
          </span>
        )}
      </div>
      <TooltipProvider>
        <div className="pg-board-bar scrollbar-hide pointer-events-auto ml-auto flex max-w-full items-center gap-0.5 overflow-x-auto p-1">
          <StatusBarButton
            label={
              mouseMode === "selectAndMove" ? t("statusBar.select") : t(`settings:mouseLeftMode.options.${mouseMode}`)
            }
            pressed={!hand}
            onClick={() => setTool(false)}
          >
            <Pointer />
          </StatusBarButton>
          <StatusBarButton label={t("statusBar.pan")} pressed={hand} onClick={() => setTool(true)}>
            <Hand />
          </StatusBarButton>
          <span className="bg-border mx-1 h-3.5 w-px shrink-0" />
          <StatusBarButton
            label={t("statusBar.zoomOut")}
            keyBindId="CameraScaleZoomOut"
            onClick={act(() => project.camera.zoomOutByKeyboardPress())}
          >
            <Minus />
          </StatusBarButton>
          <StatusBarButton
            label={t("statusBar.zoomReset")}
            keyBindId="resetCameraScale"
            className="min-w-10 px-1"
            onClick={act(() => project.camera.resetScale())}
          >
            {status ? `${status.scalePercent}%` : ""}
          </StatusBarButton>
          <StatusBarButton
            label={t("statusBar.zoomIn")}
            keyBindId="CameraScaleZoomIn"
            onClick={act(() => project.camera.zoomInByKeyboardPress())}
          >
            <Plus />
          </StatusBarButton>
          <span className="bg-border mx-1 h-3.5 w-px shrink-0" />
          <StatusBarButton
            label={t("statusBar.fitTitle")}
            keyBindId="resetView"
            onClick={act(() => project.camera.reset())}
          >
            <Maximize />
          </StatusBarButton>
        </div>
      </TooltipProvider>
    </div>
  );
}

const SIDE_PANEL_WIDTH_STORAGE_KEY = {
  left: "pg-research-side-panel-width-left",
  right: "pg-research-side-panel-width-right",
} as const satisfies Record<FixedSideEdge, string>;

type SidePanelWidths = Record<FixedSideEdge, number>;

// 分组树只在内存里，重启后由会话重新打开面板，所以宽度单独记在 localStorage
function readSidePanelWidths(): SidePanelWidths {
  return {
    left: parseSidePanelWidth(localStorage.getItem(SIDE_PANEL_WIDTH_STORAGE_KEY.left), "left"),
    right: parseSidePanelWidth(localStorage.getItem(SIDE_PANEL_WIDTH_STORAGE_KEY.right), "right"),
  };
}

/** 分组挨着窗口的哪几条边：挨着上边和左右边时要给红绿灯、菜单、右上角按钮让位置 */
interface GroupEdges {
  top: boolean;
  right: boolean;
  bottom: boolean;
  left: boolean;
}

const WINDOW_EDGES: GroupEdges = { top: true, right: true, bottom: true, left: true };

function childEdges(edges: GroupEdges, split: TabSplit, index: 0 | 1): GroupEdges {
  if (split.direction === "horizontal") return index === 0 ? { ...edges, right: false } : { ...edges, left: false };
  return index === 0 ? { ...edges, bottom: false } : { ...edges, top: false };
}

/** 白板之间的分屏：分隔线只画 1px，鼠标可按的范围左右各多 4px，悬停或拖动时显示 2px 强调色线 */
function ResearchSplitView({
  node,
  renderChild,
}: {
  node: TabSplit;
  renderChild: (child: TabGroupNode, index: 0 | 1) => React.ReactNode;
}) {
  const [dragging, setDragging] = useState(false);
  const horizontal = node.direction === "horizontal";

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const parent = event.currentTarget.parentElement?.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const onMove = (moveEvent: PointerEvent) => {
      const total = horizontal ? rect.width : rect.height;
      const position = horizontal ? moveEvent.clientX - rect.left : moveEvent.clientY - rect.top;
      const first = Math.max(10, Math.min(90, (position / total) * 100));
      TabWorkspace.resizeSplit(node.id, [first, 100 - first]);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setDragging(false);
    };
    setDragging(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  return (
    <div className={cn("flex size-full min-h-0 min-w-0", horizontal ? "flex-row" : "flex-col")}>
      <div className="relative min-h-0 min-w-0" style={{ flexBasis: `${node.sizes[0]}%`, flexGrow: 0, flexShrink: 1 }}>
        {renderChild(node.children[0], 0)}
      </div>
      <div
        role="separator"
        aria-orientation={horizontal ? "vertical" : "horizontal"}
        className={cn("bg-border relative z-20 shrink-0", horizontal ? "w-px" : "h-px")}
      >
        <div
          className={cn(
            "group absolute touch-none",
            // 拖动区比 1px 的分隔线宽，不用对得很准
            horizontal ? "-inset-x-1.5 inset-y-0 cursor-col-resize" : "inset-x-0 -inset-y-1.5 cursor-row-resize",
          )}
          onPointerDown={startResize}
        >
          <div
            className={cn(
              "bg-primary pointer-events-none absolute opacity-0 transition-opacity group-hover:opacity-100",
              dragging && "opacity-100",
              horizontal ? "inset-y-0 left-1/2 w-0.5 -translate-x-1/2" : "inset-x-0 top-1/2 h-0.5 -translate-y-1/2",
            )}
          />
        </div>
      </div>
      <div className="relative min-h-0 min-w-0" style={{ flex: "1 1 0%" }}>
        {renderChild(node.children[1], 1)}
      </div>
    </div>
  );
}

function DropPreview({ groupId }: { groupId: string }) {
  const target = useAtomValue(tabDropTargetAtom);
  if (target?.groupId !== groupId) return null;
  if (target.edge) {
    const edgeClass = {
      left: "top-0 bottom-0 left-0 w-1/2",
      right: "top-0 right-0 bottom-0 w-1/2",
      top: "top-0 right-0 left-0 h-1/2",
      bottom: "right-0 bottom-0 left-0 h-1/2",
    }[target.edge];
    return <div className={cn("bg-primary/25 border-primary pointer-events-none absolute z-30 border-2", edgeClass)} />;
  }

  const group = Array.from(document.querySelectorAll<HTMLElement>("[data-pg-tab-group-id]")).find(
    (candidate) => candidate.dataset.pgTabGroupId === groupId,
  );
  if (!group) return null;
  const tabBar = group.querySelector<HTMLElement>("[data-pg-tab-bar]");
  if (!tabBar) {
    return <div className="bg-primary/10 border-primary pointer-events-none absolute inset-0 z-30 border-2" />;
  }
  const tabs = Array.from(tabBar.querySelectorAll<HTMLElement>("[data-pg-docked-tab-id]"));
  const groupRect = group.getBoundingClientRect();
  const tabBarRect = tabBar.getBoundingClientRect();
  const nextTab = tabs[target.index ?? tabs.length];
  const previousTab = tabs[Math.min((target.index ?? tabs.length) - 1, tabs.length - 1)];
  const left = nextTab
    ? nextTab.getBoundingClientRect().left - groupRect.left
    : previousTab
      ? previousTab.getBoundingClientRect().right - groupRect.left
      : tabBarRect.left - groupRect.left;

  return (
    <div
      className="bg-primary pointer-events-none absolute z-40 w-0.5"
      style={{ left, top: tabBarRect.top - groupRect.top, height: tabBarRect.height }}
    />
  );
}

/**
 * 侧栏收起时保留内部状态，白板和阅读器按剩余空间排版。
 * 收起时移到窗口外面、变透明，但不卸载：对话、文件列表、正在进行的拖动都还在。
 * 不标 data-pg-tab-group-id，白板标签拖不进来；侧栏里的标签可以拖出去放进编辑区。
 */
function SidePanelOverlay({
  edge,
  group,
  tabs,
  activeTab,
  state,
  width,
  onWidthChange,
  onWidthCommit,
  onTabClick,
  onTabClose,
  isClassroomMode,
  docked,
}: {
  edge: FixedSideEdge;
  group: TabGroup;
  tabs: Tab[];
  activeTab: Tab | undefined;
  state: SidePanelState;
  width: number;
  onWidthChange: (edge: FixedSideEdge, width: number) => void;
  onWidthCommit: (edge: FixedSideEdge, width: number) => void;
  onTabClick: (tab: Tab) => void;
  onTabClose: (tab: Tab) => void;
  isClassroomMode: boolean;
  /** 贴边排法：没有白板露在外面时，侧栏贴着竖栏和窗口边，不再是浮着的圆角卡片 */
  docked: boolean;
}) {
  const { t } = useTranslation("research");
  const ref = useRef<HTMLDivElement>(null);
  const [resizing, setResizing] = useState(false);
  const shown = isSidePanelShown(state);
  const ai = findResearchPanelTab("ai", tabs);
  const tasks = findResearchPanelTab("tasks", tabs);
  const files = findResearchPanelTab("files", tabs);
  // 文件和记录由竖栏切换，聊天自带标题栏。拖入其他面板时保留普通页签。
  const workspaceTools = tabs.every((tab) => tab === files || tab === tasks || tab === ai);
  const records = workspaceTools && !!tasks && activeTab === tasks;
  const [kind, setKind] = useAtom(taskKindAtom, { store });

  const recordTab = (key: "task" | "note") => {
    if (!tasks) return null;
    return (
      <TabContextMenu key={key} tab={tasks} onClose={onTabClose}>
        <button
          type="button"
          aria-pressed={kind === key}
          data-pg-docked-tab-id={key === "task" ? tasks.id : undefined}
          className={cn(
            "h-7 shrink-0 cursor-pointer rounded-[7px] px-2.5 text-[13px] font-medium whitespace-nowrap",
            kind === key
              ? "text-foreground bg-foreground/[0.07]"
              : "text-muted-foreground hover:text-foreground hover:bg-foreground/[0.04]",
          )}
          onMouseDown={(event) => {
            if (event.button === 0) startTabDrag(tasks, group.id, event);
          }}
          onClick={() => setKind(key)}
        >
          {t(`nodeRecord.kind.${key}`)}
        </button>
      </TabContextMenu>
    );
  };

  // 收起时把焦点从面板里拿走，免得接着打的字进了看不见的输入框
  useEffect(() => {
    if (shown) return;
    const focused = document.activeElement;
    if (focused instanceof HTMLElement && ref.current?.contains(focused)) focused.blur();
  }, [shown]);

  const startResize = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !ref.current) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture(event.pointerId);
    const rect = ref.current.getBoundingClientRect();
    let next = width;
    const onMove = (moveEvent: PointerEvent) => {
      const raw = edge === "left" ? moveEvent.clientX - rect.left : rect.right - moveEvent.clientX;
      next = clampSidePanelWidth(raw, window.innerWidth);
      onWidthChange(edge, next);
    };
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
      setResizing(false);
      onWidthCommit(edge, next);
    };
    setResizing(true);
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const pinLabel = t("shell.pinSidePanel");

  return (
    <div
      ref={ref}
      data-pg-side-panel={edge}
      data-pg-side-shown={shown}
      aria-hidden={!shown}
      inert={!shown}
      className={cn(
        "group/side absolute z-30 transition-[translate,opacity] duration-200 ease-out",
        !shown && "pointer-events-none opacity-0",
        !shown && (edge === "left" ? "-translate-x-[calc(100%+5rem)]" : "translate-x-[calc(100%+1rem)]"),
        isClassroomMode && "opacity-0",
      )}
      style={{
        top: docked ? DOCKED_TOP : RESEARCH_FLOAT_TOP,
        bottom: docked ? 0 : 12,
        width,
        maxWidth: "calc(100% - 6rem)",
        ...(edge === "left" ? { left: docked ? RIBBON_WIDTH : RESEARCH_SIDE_PANEL_LEFT } : { right: docked ? 0 : 12 }),
      }}
      onPointerEnter={() => enterSidePanel(edge)}
      onPointerLeave={() => leaveSidePeekArea(edge)}
      onPointerDownCapture={() => {
        if (activeTab && store.get(activeTabAtom) !== activeTab) TabWorkspace.focus(activeTab.id);
      }}
    >
      <section
        className={cn(
          "flex size-full min-h-0 min-w-0 flex-col",
          CLIPPED,
          docked
            ? cn(
                "bg-background border-border/70",
                edge === "left" ? "border-r" : "border-l",
                // 临时弹出来盖在正文上时才要阴影
                !state.pinned && "shadow-lg",
              )
            : "pg-board-panel",
        )}
        onScroll={keepUnscrolled}
      >
        {(!workspaceTools || records) && (
          <div className="border-border/70 flex h-10 shrink-0 items-center gap-1 border-b pr-2 pl-3">
            {records ? (
              <nav
                data-pg-tab-bar
                className="scrollbar-hide flex h-full min-w-0 flex-1 items-center gap-1 overflow-x-auto"
              >
                {recordTab("task")}
                {recordTab("note")}
              </nav>
            ) : (
              <ProjectTabs
                groupId={group.id}
                variant="side"
                tabs={tabs}
                activeTab={activeTab}
                onTabClick={onTabClick}
                onTabClose={onTabClose}
                isClassroomMode={isClassroomMode}
              />
            )}
            <Button
              variant="ghost"
              size="icon"
              aria-label={t("shell.closeSidePanel")}
              title={t("shell.closeSidePanel")}
              className="text-muted-foreground ml-auto size-7 shrink-0"
              onClick={() => setSidePanelPinned(edge, false)}
            >
              <X />
            </Button>
          </div>
        )}
        <div className={cn("relative min-h-0 min-w-0 flex-1", CLIPPED)} onScroll={keepUnscrolled}>
          {/* 切到任务时保留文件树的展开位置，切出聊天时保留未发出的内容。 */}
          {tabs.map((tab) => {
            if (isPdfTab(tab) || (tab !== activeTab && tab !== files && tab !== ai)) return null;
            return (
              <div key={tab.id} className="size-full" hidden={tab !== activeTab}>
                <panelChromeContext.Provider
                  value={tab === tasks && records ? "records" : workspaceTools ? edge : null}
                >
                  {React.createElement(tab.getComponent())}
                </panelChromeContext.Provider>
              </div>
            );
          })}
          <KeptPdfTabs groupId={group.id} tabs={tabs} activeTab={activeTab} className="absolute inset-0" />
        </div>
      </section>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={t("shell.resizeSidePanel")}
        className={cn(
          "group/resize absolute w-2 cursor-col-resize touch-none",
          docked ? "inset-y-0" : "inset-y-3",
          edge === "left" ? "-right-1" : "-left-1",
        )}
        onPointerDown={startResize}
      >
        <div
          className={cn(
            "bg-primary pointer-events-none absolute inset-y-0 left-1/2 w-0.5 -translate-x-1/2 rounded-full opacity-0 transition-opacity group-hover/resize:opacity-100",
            resizing && "opacity-100",
          )}
        />
      </div>
      {/* 固定后使用面板标题里的关闭按钮，避免图钉悬在画布内容上。 */}
      {state.peek && !state.pinned && (
        <button
          type="button"
          aria-label={pinLabel}
          title={pinLabel}
          className={cn(
            "bg-background border-border/70 text-muted-foreground hover:text-foreground absolute top-1.5 flex size-6 cursor-pointer items-center justify-center rounded-full border shadow-xs transition-opacity",
            edge === "left" ? "left-[calc(100%+0.375rem)]" : "right-[calc(100%+0.375rem)]",
          )}
          onClick={() => setSidePanelPinned(edge, true)}
        >
          <Pin className="size-3.5" />
        </button>
      )}
    </div>
  );
}

/**
 * 贴住窗口左右边缘的一条细感应区：鼠标停一会儿弹出收着的侧栏。拖着东西经过时不算。
 * 宽 10px：Windows 上最外面 6px 是调窗口大小的把手（WindowResizeHandles），里面还剩 4px 能感应
 */
function SideEdgeTrigger({ edge, onPeek, docked }: { edge: FixedSideEdge; onPeek: () => void; docked: boolean }) {
  return (
    <div
      aria-hidden="true"
      data-pg-side-trigger={edge}
      className={cn("absolute bottom-0 z-20 w-2.5", edge === "left" ? "left-0" : "right-0")}
      style={{ top: docked ? DOCKED_TOP : RESEARCH_FLOAT_TOP }}
      onPointerEnter={(event) => event.buttons === 0 && onPeek()}
      onPointerLeave={() => leaveSidePeekArea(edge)}
    />
  );
}

/** 空白处按住能拖动窗口，双击放大。欢迎页只保留拖动区。 */
function TabStrip({ transparent = false }: { transparent?: boolean }) {
  return (
    <div
      aria-hidden="true"
      className={cn("absolute inset-x-0 top-0", !transparent && "bg-background border-border/70 border-b")}
      style={{ height: DOCKED_TOP }}
      onMouseDown={(event) => {
        if (event.buttons !== 1) return;
        if (event.detail === 2) void getCurrentWindow().toggleMaximize();
        else void getCurrentWindow().startDragging();
      }}
    />
  );
}

// 文献信息和聊天共用右侧位置。收起聊天时保留会话，和面板自己的关闭按钮一致。
function hideRightChat() {
  setSidePanelPinned("right", false);
}

export default function DockedArea({
  onTabClick,
  onTabClose,
  isClassroomMode,
}: {
  onTabClick: (tab: Tab) => void;
  onTabClose: (tab: Tab) => void;
  isClassroomMode: boolean;
}) {
  const root = useAtomValue(tabGroupRootAtom);
  const tabs = useAtomValue(tabsAtom);
  const floatingWorkspace = useAtomValue(floatingWorkspaceAtom);
  const docked = !floatingWorkspace && !isClassroomMode;
  const focused = useAtomValue(focusModeAtom);
  const sideDrop = useAtomValue(sideDropPreviewAtom);
  const sideStates = useSidePanelStates();
  const [preferredWidths, setSideWidths] = useState<SidePanelWidths>(() => readSidePanelWidths());
  const [viewport, setViewport] = useState(() => window.innerWidth);
  useLayoutEffect(() => {
    const resize = () => setViewport(window.innerWidth);
    window.addEventListener("resize", resize);
    return () => window.removeEventListener("resize", resize);
  }, []);
  const changeSideWidth = (edge: FixedSideEdge, width: number) =>
    setSideWidths((current) => (current[edge] === width ? current : { ...current, [edge]: width }));
  const commitSideWidth = (edge: FixedSideEdge, width: number) =>
    localStorage.setItem(SIDE_PANEL_WIDTH_STORAGE_KEY[edge], String(width));

  const { main, sides } = separateFixedSideGroups(root);

  const groupTabsOf = (group: TabGroup) =>
    group.tabIds.flatMap((id) => {
      const tab = tabs.find((candidate) => candidate.id === id && candidate.layout === "docked");
      return tab ? [tab] : [];
    });
  const shownTabOf = (group: TabGroup, groupTabs: Tab[]) =>
    groupTabs.find((tab) => tab.id === group.activeTabId) ?? groupTabs.at(-1);

  const focusGroupTab = (activeTab: Tab | undefined) => {
    if (activeTab && store.get(activeTabAtom) !== activeTab) TabWorkspace.focus(activeTab.id);
  };

  const leftTabs = sides.left ? groupTabsOf(sides.left) : [];
  const rightTabs = sides.right ? groupTabsOf(sides.right) : [];
  const sideWidths = {
    left: clampSidePanelWidth(preferredWidths.left, viewport - 48),
    right: clampSidePanelWidth(preferredWidths.right, viewport - 48),
  };
  const compact = leftTabs.length > 0 && rightTabs.length > 0 && viewport < sideWidths.left + sideWidths.right + 400;
  useLayoutEffect(() => setCompactPanels(compact), [compact]);
  const leftPinned = leftTabs.length > 0 && sideStates.left.pinned;
  const review = useAtomValue(stageReviewAtom);
  const reviewing =
    !!review && getTabGroups(main).some((group) => shownTabOf(group, groupTabsOf(group)) === review.project);
  const rightPinned = !reviewing && rightTabs.length > 0 && sideStates.right.pinned;
  // 贴边排法：正文让开竖栏和固定住的侧栏，中间没有空隙
  const dockedLeft = focused
    ? "0px"
    : leftPinned && viewport >= 530
      ? `calc(${RIBBON_WIDTH} + ${sideWidths.left}px)`
      : RIBBON_WIDTH;
  const dockedRight = rightPinned && viewport >= 530 ? `${sideWidths.right}px` : "0px";
  const splitDocked = docked && main?.type === "split";
  // 后台 PDF 和文献库保持相同的阅读宽度，切换白板时不跟着画布扩展到两侧。
  const floatingPages = main?.type !== "split";
  const rightActive = sides.right && shownTabOf(sides.right, rightTabs);
  const chatShown =
    !!rightActive && isSidePanelShown(sideStates.right) && rightActive === findResearchPanelTab("ai", rightTabs);
  const readingLeft = focused
    ? "12px"
    : `calc(${RESEARCH_SIDE_PANEL_LEFT} + ${leftPinned && viewport >= 530 ? sideWidths.left + 12 : 0}px)`;
  const readingRight = rightPinned && viewport >= 530 ? `${sideWidths.right + 24}px` : "12px";
  const floatingPageStyle = { top: RESEARCH_FLOAT_TOP, left: readingLeft, right: readingRight, bottom: 12 };

  // 分屏先给两侧让出空间，再按分屏比例分配，避免某个分组的宽度被整个侧栏吃掉。
  const renderGroup = (group: TabGroup, edges: GroupEdges) => {
    const groupTabs = groupTabsOf(group);
    const activeTab = shownTabOf(group, groupTabs);
    const project = activeTab instanceof Project ? activeTab : undefined;
    const pageLeft = edges.left && !splitDocked ? dockedLeft : "0px";
    const pageRight = edges.right && !splitDocked ? dockedRight : "0px";
    const pageStyle = floatingPages
      ? floatingPageStyle
      : { top: DOCKED_TOP, left: pageLeft, right: pageRight, bottom: 0 };
    const fullCanvas = !!project && !docked;
    const leftShown = leftTabs.length > 0 && isSidePanelShown(sideStates.left);
    const rightShown = !reviewing && rightTabs.length > 0 && isSidePanelShown(sideStates.right);
    const overlayLeft =
      !edges.left || splitDocked || focused
        ? "12px"
        : docked
          ? `calc(${pageLeft} + 12px)`
          : `calc(${RESEARCH_SIDE_PANEL_LEFT} + ${leftShown ? sideWidths.left + 12 : 4}px)`;
    const rightInset =
      !edges.right || splitDocked || !rightShown ? "12px" : `${sideWidths.right + (docked ? 12 : 24)}px`;
    const tabsLeft = edges.top && edges.left ? "var(--pg-top-left-inset, 8px)" : "8px";
    return (
      <section
        key={group.id}
        data-pg-tab-group-id={group.id}
        data-pg-pdf-panels={`${leftPinned}-${rightPinned}-${focused}`}
        className={cn("relative size-full min-h-0 min-w-0", CLIPPED)}
        onPointerDownCapture={() => focusGroupTab(activeTab)}
        onScroll={keepUnscrolled}
      >
        {docked && <TabStrip />}
        <div
          className="absolute"
          style={
            fullCanvas
              ? { inset: 0 }
              : floatingWorkspace
                ? pageStyle
                : { top: DOCKED_TOP, left: pageLeft, right: pageRight, bottom: 0 }
          }
        >
          {activeTab &&
            !isPdfTab(activeTab) &&
            !(activeTab instanceof LibraryTab) &&
            React.createElement(activeTab.getComponent())}
        </div>
        <KeptLibraryTab
          tabs={groupTabs}
          activeTab={activeTab}
          style={pageStyle}
          floating={floatingPages}
          focused={focused}
          chatShown={chatShown}
          onHideChat={chatShown ? hideRightChat : undefined}
        />
        <KeptPdfTabs
          groupId={group.id}
          tabs={groupTabs}
          activeTab={activeTab}
          className="absolute bottom-0"
          style={pageStyle}
        />
        <div
          className={cn(
            "pointer-events-none absolute inset-x-0 z-30 flex transition-[padding] duration-200 ease-out motion-reduce:transition-none",
            docked ? "top-0 items-end" : "top-1.5",
          )}
          style={{
            height: docked ? DOCKED_TOP : undefined,
            paddingLeft: tabsLeft,
            paddingRight: edges.top && edges.right ? "var(--pg-top-right-inset, 8px)" : "8px",
          }}
        >
          <ProjectTabs
            groupId={group.id}
            tabs={groupTabs}
            activeTab={activeTab}
            onTabClick={onTabClick}
            onTabClose={onTabClose}
            isClassroomMode={isClassroomMode}
            variant={docked ? "strip" : "floating"}
          />
        </div>
        {project && !focused && (
          <ResearchStatusBar
            key={project.id}
            project={project}
            isClassroomMode={isClassroomMode}
            left={overlayLeft}
            right={rightInset}
          />
        )}
        {project && (
          <NodeStrip key={`lookback-${project.id}`} project={project} left={overlayLeft} right={rightInset} />
        )}
        {project && <StageReviewTray key={`review-${project.id}`} project={project} right={rightInset} />}
        {project && !isClassroomMode && <TextNodeToolbar key={`text-${project.id}`} project={project} />}
        <DropPreview groupId={group.id} />
      </section>
    );
  };

  const renderNode = (node: TabGroupNode, edges: GroupEdges): React.ReactNode =>
    node.type === "split" ? (
      <ResearchSplitView
        key={node.id}
        node={node}
        renderChild={(child, index) => renderNode(child, childEdges(edges, node, index))}
      />
    ) : (
      renderGroup(node, edges)
    );

  const mainHasTabs = getTabGroups(main).some((group) => groupTabsOf(group).length > 0);

  return (
    <div
      className={cn(
        "absolute inset-0 min-h-0 min-w-0",
        floatingPages && floatingWorkspace && "bg-foreground/[0.025]",
        CLIPPED,
      )}
      onScroll={keepUnscrolled}
    >
      {main && mainHasTabs ? (
        <div
          className="absolute inset-y-0"
          style={{ left: splitDocked ? dockedLeft : 0, right: splitDocked ? dockedRight : 0 }}
        >
          {renderNode(main, WINDOW_EDGES)}
        </div>
      ) : (
        <>
          <TabStrip transparent={!docked} />
          <div
            className="absolute bottom-0 transition-[left,right] duration-200 ease-out motion-reduce:transition-none"
            style={docked ? { top: DOCKED_TOP, left: dockedLeft, right: dockedRight } : floatingPageStyle}
          >
            <ResearchWelcome />
          </div>
        </>
      )}
      {(
        [
          ["left", sides.left, leftTabs],
          ["right", sides.right, rightTabs],
        ] as const
      ).map(([edge, group, groupTabs]) =>
        group && groupTabs.length > 0 ? (
          <div key={edge} className={reviewing && edge === "right" ? "hidden" : "contents"}>
            <SidePanelOverlay
              edge={edge}
              group={group}
              tabs={groupTabs}
              activeTab={shownTabOf(group, groupTabs)}
              state={sideStates[edge]}
              width={sideWidths[edge]}
              onWidthChange={changeSideWidth}
              onWidthCommit={commitSideWidth}
              onTabClick={onTabClick}
              onTabClose={onTabClose}
              isClassroomMode={isClassroomMode}
              docked={docked}
            />
          </div>
        ) : null,
      )}
      {/* 正把侧栏面板拖到另一边：那一边亮一块，松手就放进去 */}
      {sideDrop && (
        <div
          className={cn(
            "bg-primary/10 border-primary pointer-events-none absolute inset-y-0 z-40 w-72 border-2",
            sideDrop === "left" ? "left-0" : "right-0",
          )}
        />
      )}
      {!focused && !sideStates.left.pinned && <SideEdgeTrigger edge="left" onPeek={peekLeftSide} docked={docked} />}
      {!reviewing && !focused && rightTabs.length > 0 && !sideStates.right.pinned && (
        <SideEdgeTrigger edge="right" onPeek={() => enterSidePeekTrigger("right")} docked={docked} />
      )}
    </div>
  );
}
