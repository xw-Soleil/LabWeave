import { Project } from "@/core/Project";
import { Tab } from "@/core/Tab";
import { findTabGroupByTabId, getTabGroups, type TabGroupNode, type TabSplit } from "@/core/TabGroup";
import { TabWorkspace } from "@/core/TabWorkspace";
import { store, tabGroupRootAtom, tabsAtom } from "@/state";
import i18next from "i18next";
import { useAtomValue } from "jotai";
import { Lightbulb } from "lucide-react";
import { lazy, Suspense, useMemo } from "react";
import { URI } from "vscode-uri";

const InspirationPage = lazy(() => import("./InspirationPanel"));

/** 灵感库页：和文献库一样，整个程序只开一个，放在中间的主区域 */
export class InspirationTab extends Tab {
  // 带 uri 才算「资源标签」，和白板、文档一样开在中间的主区域，不会被塞进当前选中的侧栏
  readonly uri = URI.parse("labweave:inspiration");
  private readonly component = () => (
    <Suspense fallback={null}>
      <InspirationPage />
    </Suspense>
  );

  constructor() {
    super({});
    this.closeOnEscape = false;
  }

  override get title() {
    return i18next.t("inspiration.title", { ns: "research" });
  }
  override get icon() {
    return Lightbulb;
  }
  getComponent() {
    return this.component;
  }
}

export function openInspirationTab() {
  const existing = store.get(tabsAtom).find((tab) => tab instanceof InspirationTab && !tab.closing);
  if (existing) TabWorkspace.focus(existing.id);
  else TabWorkspace.open(new InspirationTab());
}

/*
 * 和白板分屏：灵感库放到最近用过的白板右边（左右）或下面（上下），各占一半，中间的分隔线可以拖。
 * 拖标签到白板边上、标签右键「向右拆分」也能分，但那样灵感库只占两成宽，放不下卡片。
 */

export type BoardSplitEdge = "right" | "bottom";

const openTabs = (tabs: Tab[]) => tabs.filter((tab) => !tab.closing && tab.layout === "docked");
// 点过的标签 zIndex 最大
const latestBoard = (tabs: Tab[]) =>
  openTabs(tabs)
    .filter((tab) => tab instanceof Project)
    .sort((first, second) => second.zIndex - first.zIndex)[0];
const inspirationTab = (tabs: Tab[]) => tabs.find((tab) => tab instanceof InspirationTab && !tab.closing);

function parentSplit(node: TabGroupNode | null, groupId: string): TabSplit | undefined {
  if (!node || node.type === "group") return undefined;
  if (node.children.some((child) => child.type === "group" && child.id === groupId)) return node;
  return parentSplit(node.children[0], groupId) ?? parentSplit(node.children[1], groupId);
}

/** 现在怎么摆：有没有白板可以分屏，灵感库是不是已经挨着那块白板分开放了 */
export function boardSplit(root: TabGroupNode | null, tabs: Tab[]): { board: boolean; edge?: BoardSplitEdge } {
  const board = latestBoard(tabs);
  const own = inspirationTab(tabs);
  if (!board) return { board: false };
  const boardGroup = findTabGroupByTabId(root, board.id);
  const ownGroup = own && findTabGroupByTabId(root, own.id);
  if (!boardGroup || !ownGroup || boardGroup.id === ownGroup.id) return { board: true };
  const split = parentSplit(root, ownGroup.id);
  const other = split?.children.find((child) => child.type !== "group" || child.id !== ownGroup.id);
  if (!split || !other || !getTabGroups(other).some((group) => group.id === boardGroup.id)) return { board: true };
  return { board: true, edge: split.direction === "horizontal" ? "right" : "bottom" };
}

export function useBoardSplit() {
  const root = useAtomValue(tabGroupRootAtom);
  const tabs = useAtomValue(tabsAtom);
  return useMemo(() => boardSplit(root, tabs), [root, tabs]);
}

export function placeInspirationBesideBoard(edge: BoardSplitEdge): boolean {
  const tabs = store.get(tabsAtom);
  const board = latestBoard(tabs);
  const own = inspirationTab(tabs);
  const boardGroup = board && findTabGroupByTabId(store.get(tabGroupRootAtom), board.id);
  if (!own || !boardGroup) return false;
  return TabWorkspace.moveTab(own.id, { groupId: boardGroup.id, edge }, [50, 50]);
}

/** 取消分屏：灵感库挪回那块白板所在的一栏，当它旁边的一个标签 */
export function joinInspirationWithBoard(): boolean {
  const tabs = store.get(tabsAtom);
  const board = latestBoard(tabs);
  const own = inspirationTab(tabs);
  const boardGroup = board && findTabGroupByTabId(store.get(tabGroupRootAtom), board.id);
  if (!own || !boardGroup) return false;
  return TabWorkspace.moveTab(own.id, { groupId: boardGroup.id });
}
