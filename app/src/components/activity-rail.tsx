import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Project } from "@/core/Project";
import { boardPickerFromRailAtom, boardPickerOpenAtom, toggleBoardPicker } from "@/core/research/BoardList";
import { DocumentTab } from "@/core/research/DocumentTab";
import { ResearchFolder } from "@/core/research/ResearchFolder";
import { findResearchPanelTab, peekFilesPanel } from "@/core/research/ResearchSession";
import { emitResearchEvent } from "@/core/research/ResearchShell";
import {
  focusModeAtom,
  isSidePanelShown,
  leaveSidePeekArea,
  sideEdgeOfGroup,
  useSidePanelStates,
} from "@/core/research/SidePanels";
import { enterStageReview, leaveStageReview, stageReviewAtom } from "@/core/research/StageReview";
import { stageReviewFailed } from "@/core/research/StageReviewTray";
import { KeyBindsUI } from "@/core/service/controlService/shortcutKeysEngine/KeyBindsUI";
import { findTabGroupByTabId, separateFixedSideGroups, type FixedSideEdge } from "@/core/TabGroup";
import { TabWorkspace } from "@/core/TabWorkspace";
import { InspirationTab, openInspirationTab } from "@/core/research/InspirationTab";
import { LibraryTab, openLibraryTab, warmLibrary } from "@/core/research/LibraryTab";
import { activeTabAtom, tabGroupRootAtom, tabsAtom } from "@/state";
import SettingsWindow from "@/sub/SettingsWindow";
import { cn } from "@/utils/cn";
import { formatKeyBindSequenceToString } from "@/utils/keyDisplay";
import { isMac } from "@/utils/platform";
import { atom, useAtomValue } from "jotai";
import {
  ClipboardList,
  Folder,
  LayoutDashboard,
  Library,
  Lightbulb,
  ListTodo,
  Settings as SettingsIcon,
} from "lucide-react";
import React, { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

// 标题栏不跟随工具缩放，竖栏缩小时也要留足顶部空间。
export const RESEARCH_FLOAT_TOP = "3.25rem";
const FLOAT_RAIL_WIDTH = "calc(2.375rem * var(--pg-ui-scale, 1))";
export const RESEARCH_SIDE_PANEL_LEFT = `calc(1.375rem + ${FLOAT_RAIL_WIDTH})`;
export const DOCKED_TOP = "2.5rem";
export const RIBBON_WIDTH = "calc(2.5rem * var(--pg-ui-scale, 1))";

// 点击侧栏时 activeTab 指向工具，决定布局和主页面高亮时看主分组。
const mainAreaAtom = atom((get) => separateFixedSideGroups(get(tabGroupRootAtom)).main);
const mainTabAtom = atom((get) => {
  const main = get(mainAreaAtom);
  if (main?.type !== "group") return undefined;
  return get(tabsAtom).find((tab) => tab.id === main.activeTabId && tab.layout === "docked");
});

export const floatingWorkspaceAtom = atom((get) => {
  // 分屏需要贴边的标签栏。切到空项目时也没有主标签，但欢迎页仍应保留悬浮工具。
  if (get(mainAreaAtom)?.type === "split") return false;
  const current = get(mainTabAtom);
  return (
    !current ||
    current instanceof Project ||
    current instanceof DocumentTab ||
    current instanceof LibraryTab ||
    current instanceof InspirationTab
  );
});

/** 快捷键的显示文本（macOS 上写成「⌘2」）；没绑或停用时为空。改键后自动更新 */
export function useShortcutText(keyBindId: string): string {
  const [text, setText] = useState(() => shortcutText(KeyBindsUI.getUIKeyBind(keyBindId)));
  useEffect(() => KeyBindsUI.onKeyBindChange(keyBindId, (keyBind) => setText(shortcutText(keyBind))), [keyBindId]);
  return text;
}

function shortcutText(keyBind: { key: string; isEnabled: boolean } | undefined): string {
  if (!keyBind?.isEnabled || !keyBind.key) return "";
  return formatKeyBindSequenceToString(keyBind.key, isMac ? "" : "+", " ");
}

/** 提示框文字末尾带上快捷键，如「聊天 (⌘2)」 */
export function withShortcut(label: string, shortcut: string): string {
  return shortcut ? `${label} (${shortcut})` : label;
}

function RailButton({
  label,
  keyBindId,
  active,
  onClick,
  children,
  unavailableHint,
  peekEdge,
  onPeek,
  hideTooltip,
  boardPickerOpen,
}: {
  label: string;
  keyBindId?: string;
  active: boolean;
  onClick: React.MouseEventHandler<HTMLButtonElement>;
  boardPickerOpen?: boolean;
  children: React.ReactNode;
  /** 有值时按钮变灰、点了没反应，提示框改显示这句说明；不用 disabled，否则悬停时不出提示框 */
  unavailableHint?: string;
  /** 鼠标停在按钮上会弹出这一侧的侧栏 */
  peekEdge?: FixedSideEdge;
  onPeek?: () => void;
  /** 侧栏弹出来以后不再显示提示框，免得盖在面板上 */
  hideTooltip?: boolean;
}) {
  const shortcut = useShortcutText(keyBindId ?? "");
  const unavailable = unavailableHint !== undefined;
  const [tooltipOpen, setTooltipOpen] = useState(false);
  return (
    <Tooltip open={!hideTooltip && tooltipOpen} onOpenChange={setTooltipOpen}>
      <TooltipTrigger>
        <Button
          variant="ghost"
          aria-label={label}
          aria-pressed={unavailable ? undefined : active}
          data-pg-board-trigger={boardPickerOpen !== undefined ? "rail" : undefined}
          aria-haspopup={boardPickerOpen !== undefined ? "dialog" : undefined}
          aria-expanded={boardPickerOpen}
          aria-disabled={unavailable || undefined}
          data-pg-side-trigger={peekEdge}
          // 拖着卡片经过时不弹出
          onPointerEnter={onPeek ? (event) => event.buttons === 0 && onPeek() : undefined}
          onPointerLeave={peekEdge ? () => leaveSidePeekArea(peekEdge) : undefined}
          className={cn(
            "size-[calc(1.875rem*var(--pg-ui-scale,1))] rounded-[7px] p-0 [&_svg]:stroke-[1.75] [&_svg:not([class*='size-'])]:size-[calc(1.0625rem*var(--pg-ui-scale,1))]",
            unavailable
              ? "text-muted-foreground hover:text-muted-foreground cursor-default opacity-40 hover:bg-transparent dark:hover:bg-transparent"
              : active
                ? "text-foreground bg-foreground/[0.075] hover:bg-foreground/10 dark:hover:bg-foreground/10"
                : "text-muted-foreground hover:bg-accent hover:text-foreground dark:hover:bg-accent",
          )}
          onClick={unavailable ? undefined : onClick}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent side="right">{unavailable ? unavailableHint : withShortcut(label, shortcut)}</TooltipContent>
    </Tooltip>
  );
}

/** 左侧切换工作区和各类资料，聊天由右上角的按钮控制。 */
export default function ActivityRail({ isClassroomMode }: { isClassroomMode: boolean }) {
  const { t } = useTranslation("research");
  const tabs = useAtomValue(tabsAtom);
  const root = useAtomValue(tabGroupRootAtom);
  const focused = useAtomValue(focusModeAtom);
  const sideStates = useSidePanelStates();
  const review = useAtomValue(stageReviewAtom);
  // 启动一秒后（让开恢复标签页那一阵）先把文献库读好，第一次点开直接有内容
  useEffect(() => {
    const timer = setTimeout(warmLibrary, 1000);
    return () => clearTimeout(timer);
  }, []);

  // 面板在侧栏里时，按钮亮着表示「侧栏显示着，最前面就是它」；不在侧栏里（定制成了浮动等）时，打开着就算
  const panelShown = (panel: "files" | "tasks") => {
    const tab = findResearchPanelTab(panel, tabs);
    if (!tab) return false;
    const group = findTabGroupByTabId(root, tab.id);
    const edge = sideEdgeOfGroup(group?.id);
    return !edge || (isSidePanelShown(sideStates[edge]) && group?.activeTabId === tab.id);
  };
  // 没打开工作区时阶段小结的按钮变灰；AI 对话照样能开
  const hasWorkspace = tabs.some((tab) => tab instanceof Project && !tab.closing);
  const activeTab = useAtomValue(activeTabAtom);
  const mainTab = useAtomValue(mainTabAtom);
  const board = mainTab instanceof Project;
  const pickerFromRail = useAtomValue(boardPickerFromRailAtom);
  const pickerOpen = useAtomValue(boardPickerOpenAtom);
  const docked = !useAtomValue(floatingWorkspaceAtom) && !isClassroomMode;
  if (focused) return null;
  const filesShown = panelShown("files");
  const tasksShown = panelShown("tasks");

  const toggleReview = () => {
    if (review) {
      leaveStageReview();
      return;
    }
    // 在哪块白板上整理：正开着的那块；正在看 PDF、笔记、回看历史时用项目里开着的一块，并把它切到前面
    const board =
      activeTab instanceof Project && !activeTab.tabName
        ? activeTab
        : (tabs.find(
            (tab): tab is Project =>
              tab instanceof Project &&
              !tab.closing &&
              tab.uri.scheme === "file" &&
              ResearchFolder.isInside(tab.uri.fsPath),
          ) ?? tabs.find((tab): tab is Project => tab instanceof Project && !tab.closing));
    if (!board) return;
    if (board !== activeTab) TabWorkspace.focus(board.id);
    void enterStageReview(board).catch(stageReviewFailed);
  };

  return (
    <nav
      aria-label={t("shell.title")}
      data-pg-rail={docked ? "docked" : "floating"}
      className={cn(
        "absolute z-30 flex flex-col items-center gap-[calc(0.25rem*var(--pg-ui-scale,1))] transition-opacity hover:opacity-100",
        // 贴边时和 Obsidian 的竖栏一样：一整条贴着左边，设置沉到最下面
        docked
          ? "bg-background border-border/70 bottom-0 left-0 border-r py-[calc(0.375rem*var(--pg-ui-scale,1))]"
          : "pg-board-panel scrollbar-hide left-3 max-h-[calc(100%-4rem)] gap-[calc(0.1875rem*var(--pg-ui-scale,1))] overflow-y-auto py-[calc(0.3125rem*var(--pg-ui-scale,1))] [&>*]:shrink-0",
        isClassroomMode && "opacity-0",
      )}
      style={
        docked
          ? { top: `calc(${DOCKED_TOP} - 1px)`, width: RIBBON_WIDTH }
          : { top: RESEARCH_FLOAT_TOP, width: FLOAT_RAIL_WIDTH }
      }
    >
      {/* 共用一个 Provider：在相邻按钮之间移动时提示框立刻切换，不用每个都再等一次 */}
      <TooltipProvider>
        <RailButton
          label={t("workspace.switchBoard")}
          keyBindId="researchFocusWorkspace"
          active={pickerFromRail || (board && !review && !filesShown && !tasksShown)}
          boardPickerOpen={pickerFromRail}
          hideTooltip={pickerOpen}
          onClick={(event) => toggleBoardPicker(event.currentTarget)}
        >
          <LayoutDashboard />
        </RailButton>
        <RailButton
          label={t("shell.rail.files")}
          keyBindId="researchToggleFileManager"
          active={filesShown}
          onClick={() => emitResearchEvent("toggleFiles")}
          peekEdge="left"
          onPeek={pickerOpen ? undefined : peekFilesPanel}
          hideTooltip={pickerOpen || filesShown}
        >
          <Folder />
        </RailButton>
        <RailButton
          label={t("shell.rail.library")}
          keyBindId="researchOpenLibrary"
          active={(mainTab ?? activeTab) instanceof LibraryTab}
          onClick={() => openLibraryTab()}
        >
          <Library />
        </RailButton>
        {/* 灵感库：还没想清楚、暂时不上白板的想法、疑问、待办，和文献库一样是中间的一页 */}
        <RailButton
          label={t("shell.rail.inspiration")}
          keyBindId="researchOpenInspiration"
          active={(mainTab ?? activeTab) instanceof InspirationTab}
          onClick={openInspirationTab}
        >
          <Lightbulb />
        </RailButton>
        {/* 阶段小结：点了以后画布变成题板来整理，再点一次退出。要有一块白板开着 */}
        <RailButton
          label={t("shell.rail.summary")}
          active={!!review}
          unavailableHint={hasWorkspace ? undefined : t("shell.rail.summaryNeedsWorkspace")}
          onClick={toggleReview}
        >
          <ClipboardList />
        </RailButton>
        {/* 任务和备注共用一份记录。 */}
        <RailButton label={t("shell.rail.tasks")} active={tasksShown} onClick={() => emitResearchEvent("toggleTasks")}>
          <ListTodo />
        </RailButton>
        {!docked && (
          <div className="bg-border/80 my-[calc(0.125rem*var(--pg-ui-scale,1))] h-px w-[calc(1.25rem*var(--pg-ui-scale,1))]" />
        )}
        <div className={cn(docked && "mt-auto")}>
          <RailButton
            label={t("shell.rail.settings")}
            keyBindId="clickAppMenuSettingsButton"
            active={false}
            onClick={() => SettingsWindow.open("settings")}
          >
            <SettingsIcon />
          </RailButton>
        </div>
      </TooltipProvider>
    </nav>
  );
}
