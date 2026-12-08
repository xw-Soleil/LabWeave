import {
  activeDockedTabAtom,
  activeGroupIdAtom,
  activeResourceTabAtom,
  activeTabAtom,
  store,
  tabDropTargetAtom,
  tabGroupRootAtom,
  tabsAtom,
  type TabDropTarget,
} from "@/state";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { startTransition } from "react";
import { ComponentTab, ComponentTabOptions, isResourceTab, Tab } from "./Tab";
import {
  createTabGroup,
  DEFAULT_SIDE_SPLIT_RATIO,
  findTabGroup,
  findTabGroupByTabId,
  FIXED_SIDE_GROUP_IDS,
  getTabGroups,
  insertTabIntoGroup,
  isFixedSideGroupId,
  removeTabFromGroups,
  splitTabGroup,
  updateTabGroup,
  updateTabSplitSizes,
  type FixedSideEdge,
  type TabDropEdge,
  type TabGroupNode,
} from "./TabGroup";

const outsideListeners = new Map<string, (event: PointerEvent) => void>();
const closeFlushers = new Map<string, () => void>();
const closeTasks = new Map<string, Promise<void>>();
const closeChecks = new Map<string, Promise<boolean>>();

function maxZIndex() {
  return store.get(tabsAtom).reduce((maximum, tab) => Math.max(maximum, tab.zIndex), 0);
}

/** Prefer the main editor group over fixed side panels when creating a new side split. */
function preferMainGroup(root: TabGroupNode | null) {
  const groups = getTabGroups(root);
  return (
    groups.find((group) => !isFixedSideGroupId(group.id)) ??
    groups.find((group) => group.id === store.get(activeGroupIdAtom)) ??
    groups[0]
  );
}

/**
 * Put a docked tab into the stable left/right side group (create the side group once if missing).
 * Subsequent default side windows stack as tabs in the same group instead of splitting again.
 * Caller should focus the tab afterwards.
 */
function dockToSideGroup(tabId: string, edge: FixedSideEdge) {
  const fixedId = FIXED_SIDE_GROUP_IDS[edge];
  removeFromGroup(tabId);
  let root = store.get(tabGroupRootAtom);

  if (findTabGroup(root, fixedId)) {
    store.set(tabGroupRootAtom, insertTabIntoGroup(root, fixedId, tabId));
    store.set(activeGroupIdAtom, fixedId);
    return;
  }

  const target = preferMainGroup(root);
  if (!target) {
    const group = createTabGroup([tabId], fixedId);
    store.set(tabGroupRootAtom, group);
    store.set(activeGroupIdAtom, fixedId);
    return;
  }

  const sideGroup = createTabGroup([tabId], fixedId);
  root = splitTabGroup(root, target.id, sideGroup, edge);
  store.set(tabGroupRootAtom, root);
  store.set(activeGroupIdAtom, fixedId);
}

/**
 * Insert a newly opened docked tab into the active group.
 * Resource tabs (projects) skip a focused fixed side group, so opening a file from a side panel
 * never buries the project inside that narrow panel.
 */
function insertDockedTab(root: TabGroupNode | null, tab: Tab): TabGroupNode | null {
  const active = findTabGroup(root, store.get(activeGroupIdAtom) ?? "") ?? getTabGroups(root)[0];
  if (!active) {
    const group = createTabGroup([tab.id]);
    store.set(activeGroupIdAtom, group.id);
    return group;
  }
  if (!isResourceTab(tab) || !isFixedSideGroupId(active.id)) return insertTabIntoGroup(root, active.id, tab.id);
  const main = getTabGroups(root).find((group) => !isFixedSideGroupId(group.id));
  if (main) return insertTabIntoGroup(root, main.id, tab.id);
  // Only side panels are open: give the project its own main group next to them.
  const mainOnLeft = active.id === FIXED_SIDE_GROUP_IDS.right;
  const sizes: [number, number] = mainOnLeft
    ? [100 - DEFAULT_SIDE_SPLIT_RATIO, DEFAULT_SIDE_SPLIT_RATIO]
    : [DEFAULT_SIDE_SPLIT_RATIO, 100 - DEFAULT_SIDE_SPLIT_RATIO];
  return splitTabGroup(root, active.id, createTabGroup([tab.id]), mainOnLeft ? "left" : "right", undefined, sizes);
}

function constrainRect(rect: Rectangle) {
  const result = rect.clone();
  if (result.width >= 0 && result.left + result.width > innerWidth) {
    result.location.x = Math.max(0, innerWidth - result.width);
  }
  if (result.height >= 0 && result.top + result.height > innerHeight) {
    result.location.y = Math.max(0, innerHeight - result.height);
  }
  result.location.x = Math.max(0, result.location.x);
  result.location.y = Math.max(0, result.location.y);
  return result;
}

function firstAvailableDockedTab() {
  const tabs = store.get(tabsAtom).filter((tab) => !tab.closing);
  for (const group of getTabGroups(store.get(tabGroupRootAtom))) {
    const tab =
      tabs.find((candidate) => candidate.id === group.activeTabId) ??
      tabs.find((candidate) => group.tabIds.includes(candidate.id));
    if (tab) return tab;
  }
}

function removeFromGroup(tabId: string) {
  const result = removeTabFromGroups(store.get(tabGroupRootAtom), tabId);
  store.set(tabGroupRootAtom, result.root);
  const groups = getTabGroups(result.root);
  if (!groups.some((group) => group.id === store.get(activeGroupIdAtom))) {
    store.set(activeGroupIdAtom, groups[0]?.id);
  }
  return result;
}

export namespace TabWorkspace {
  export function synchronizeGroups() {
    const dockedTabs = store.get(tabsAtom).filter((tab) => tab.layout === "docked" && !tab.closing);
    let root = store.get(tabGroupRootAtom);
    const knownIds = new Set(getTabGroups(root).flatMap((group) => group.tabIds));
    const missing = dockedTabs.filter((tab) => !knownIds.has(tab.id));
    if (missing.length === 0) return;
    for (const tab of missing) root = insertDockedTab(root, tab);
    store.set(tabGroupRootAtom, root);
  }

  export function open<T extends Tab>(tab: T, options?: { beforeTabId?: string }): T {
    if (tab.layout === "docked" && options?.beforeTabId) {
      synchronizeGroups();
    }
    tab.floatingRect = constrainRect(tab.floatingRect);
    tab.zIndex = maxZIndex() + 1;
    store.set(tabsAtom, [...store.get(tabsAtom), tab]);
    if (tab.layout === "docked") {
      const root = store.get(tabGroupRootAtom);
      const anchorGroup = options?.beforeTabId ? findTabGroupByTabId(root, options.beforeTabId) : undefined;
      if (anchorGroup && (!isResourceTab(tab) || !isFixedSideGroupId(anchorGroup.id))) {
        const anchorIndex = anchorGroup.tabIds.indexOf(options!.beforeTabId!);
        store.set(
          tabGroupRootAtom,
          insertTabIntoGroup(root, anchorGroup.id, tab.id, anchorIndex >= 0 ? anchorIndex : undefined),
        );
        store.set(activeGroupIdAtom, anchorGroup.id);
      } else {
        store.set(tabGroupRootAtom, insertDockedTab(root, tab));
      }
    }
    TabWorkspace.focus(tab.id);

    if (tab.closeWhenClickOutside) {
      const listener = (event: PointerEvent) => {
        if (event.target instanceof HTMLElement && event.target.closest(`[data-pg-tab-id="${tab.id}"]`)) return;
        void close(tab.id);
      };
      outsideListeners.set(tab.id, listener);
      queueMicrotask(() => document.addEventListener("pointerdown", listener));
    }
    return tab;
  }

  export function create(options: ComponentTabOptions): ComponentTab {
    const tab = open(
      new ComponentTab({
        ...options,
        contextResourceTab:
          options.contextResourceTab ??
          (options.contextTarget === "activeResourceTab" ? store.get(activeResourceTabAtom) : undefined),
      }),
    );
    if (tab.layout === "docked" && options.splitEdge) {
      if (options.splitEdge === "left" || options.splitEdge === "right") {
        focus(tab.id);
        dockToSideGroup(tab.id, options.splitEdge);
      } else {
        split(tab.id, options.splitEdge);
      }
    }
    return tab;
  }

  export function get(id: string) {
    return store.get(tabsAtom).find((tab) => tab.id === id);
  }

  export function update(id: string, options: Partial<Omit<ComponentTabOptions, "rect">> & { rect?: Rectangle }) {
    const tab = get(id);
    if (!tab) return;
    if (options.children !== undefined && tab instanceof ComponentTab) tab.children = options.children;
    if (options.layout !== undefined) tab.layout = options.layout;
    if (options.rect !== undefined) tab.floatingRect = constrainRect(options.rect);
    if (options.canDock !== undefined) tab.canDock = options.canDock;
    if (options.closable !== undefined) tab.closable = options.closable;
    if (options.closeOnEscape !== undefined) tab.closeOnEscape = options.closeOnEscape;
    if (options.closeWhenClickInside !== undefined) tab.closeWhenClickInside = options.closeWhenClickInside;
    if (options.titleBarOverlay !== undefined) tab.titleBarOverlay = options.titleBarOverlay;
    store.set(tabsAtom, [...store.get(tabsAtom)]);
  }

  export function focus(id: string) {
    const tab = get(id);
    if (!tab) return;
    tab.zIndex = maxZIndex() + 1;
    store.set(activeTabAtom, tab);
    if (tab.layout === "docked") {
      const group = findTabGroupByTabId(store.get(tabGroupRootAtom), id);
      if (group) {
        store.set(
          tabGroupRootAtom,
          updateTabGroup(store.get(tabGroupRootAtom), group.id, (candidate) => ({
            ...candidate,
            activeTabId: id,
          })),
        );
        store.set(activeGroupIdAtom, group.id);
      }
      store.set(activeDockedTabAtom, tab);
    }
    if (isResourceTab(tab)) store.set(activeResourceTabAtom, tab);
    store.set(tabsAtom, [...store.get(tabsAtom)]);
  }

  export function dock(id: string, index?: number, groupId?: string) {
    const tab = get(id);
    if (!tab?.canDock) return false;
    removeFromGroup(id);
    tab.layout = "docked";
    let root = store.get(tabGroupRootAtom);
    const target = findTabGroup(root, groupId ?? store.get(activeGroupIdAtom) ?? "") ?? getTabGroups(root)[0];
    if (target) {
      root = insertTabIntoGroup(root, target.id, id, index);
    } else {
      const group = createTabGroup([id]);
      root = group;
      store.set(activeGroupIdAtom, group.id);
    }
    store.set(tabGroupRootAtom, root);
    store.set(tabsAtom, [...store.get(tabsAtom)]);
    focus(id);
    return true;
  }

  /** sizes：拆成两栏时两边各占多少（百分比），不给就用默认的 */
  export function moveTab(id: string, target: TabDropTarget, sizes?: [number, number]) {
    const tab = get(id);
    if (!tab?.canDock) return false;
    const originalRoot = store.get(tabGroupRootAtom);
    const source = findTabGroupByTabId(originalRoot, id);
    const targetGroup = findTabGroup(originalRoot, target.groupId);
    if (!targetGroup) return false;
    if (target.edge && source?.id === targetGroup.id && source.tabIds.length === 1) return false;

    const adjustedIndex =
      !target.edge && source?.id === target.groupId && target.index !== undefined
        ? target.index - (source.tabIds.indexOf(id) < target.index ? 1 : 0)
        : target.index;
    removeFromGroup(id);
    tab.layout = "docked";
    let root = store.get(tabGroupRootAtom);
    if (target.edge) {
      if (!findTabGroup(root, target.groupId)) {
        store.set(tabGroupRootAtom, originalRoot);
        return false;
      }
      const group = createTabGroup([id]);
      root = splitTabGroup(root, target.groupId, group, target.edge, undefined, sizes);
      store.set(activeGroupIdAtom, group.id);
    } else {
      root = insertTabIntoGroup(root, target.groupId, id, adjustedIndex);
    }
    store.set(tabGroupRootAtom, root);
    store.set(tabsAtom, [...store.get(tabsAtom)]);
    focus(id);
    return true;
  }

  /** 把一个面板挪进左侧栏或右侧栏（照 Obsidian 把侧栏里的面板拖到另一边） */
  export function dockToSide(id: string, edge: FixedSideEdge) {
    const tab = get(id);
    if (!tab?.canDock) return false;
    tab.layout = "docked";
    dockToSideGroup(id, edge);
    store.set(tabsAtom, [...store.get(tabsAtom)]);
    focus(id);
    return true;
  }

  export function split(id: string, edge: TabDropEdge) {
    const group = findTabGroupByTabId(store.get(tabGroupRootAtom), id);
    if (!group) return false;
    return moveTab(id, { groupId: group.id, edge });
  }

  export function resizeSplit(id: string, sizes: [number, number]) {
    store.set(tabGroupRootAtom, updateTabSplitSizes(store.get(tabGroupRootAtom), id, sizes));
  }

  export function float(id: string, location?: Vector) {
    const tab = get(id);
    if (!tab) return;
    const wasDocked = tab.layout === "docked";
    if (wasDocked) removeFromGroup(id);
    tab.layout = "floating";
    if (location) {
      tab.floatingRect = constrainRect(new Rectangle(location, tab.floatingRect.size));
    }
    store.set(tabsAtom, [...store.get(tabsAtom)]);
    focus(id);
    if (wasDocked && !store.get(activeDockedTabAtom)) {
      const next = firstAvailableDockedTab();
      if (next) focus(next.id);
      focus(id);
    }
  }

  export async function close(id: string, options: { confirmed?: boolean } = {}) {
    const existingClose = closeTasks.get(id);
    if (existingClose) return existingClose;
    const tab = get(id);
    if (!tab || tab.closing) return;
    if (tab.beforeClose && !options.confirmed) {
      let check = closeChecks.get(id);
      if (!check) {
        check = tab.beforeClose().finally(() => closeChecks.delete(id));
        closeChecks.set(id, check);
      }
      if (!(await check)) return false;
      const closing = closeTasks.get(id);
      if (closing) return closing;
      if (tab.closing) return;
    }
    const listener = outsideListeners.get(id);
    if (listener) {
      document.removeEventListener("pointerdown", listener);
      outsideListeners.delete(id);
    }
    tab.closing = true;
    if (tab.layout === "docked") {
      const result = removeFromGroup(id);
      if (store.get(activeTabAtom) === tab) {
        const next = (result.nextActiveTabId && get(result.nextActiveTabId)) ?? firstAvailableDockedTab();
        if (next) TabWorkspace.focus(next.id);
      }
    }
    store.set(tabsAtom, [...store.get(tabsAtom)]);

    let disposed = false;
    let resolveDispose!: () => void;
    let rejectDispose!: (reason: unknown) => void;
    const disposePromise = new Promise<void>((resolve, reject) => {
      resolveDispose = resolve;
      rejectDispose = reject;
    });
    const runDispose = () => {
      if (disposed) return;
      disposed = true;
      void Promise.resolve()
        .then(() => tab.dispose())
        .then(resolveDispose, rejectDispose);
    };

    let removed = false;
    let resolveRemove!: () => void;
    const removePromise = new Promise<void>((resolve) => {
      resolveRemove = resolve;
    });
    const runRemove = () => {
      if (removed) return;
      removed = true;
      startTransition(() => {
        const remaining = store.get(tabsAtom).filter((candidate) => candidate !== tab);
        store.set(tabsAtom, remaining);
        if (store.get(activeTabAtom) === tab) {
          const next = remaining
            .filter((candidate) => !candidate.closing)
            .reduce<
              Tab | undefined
            >((highest, candidate) => (!highest || candidate.zIndex > highest.zIndex ? candidate : highest), undefined);
          store.set(activeTabAtom, next);
          if (next && isResourceTab(next)) store.set(activeResourceTabAtom, next);
        }
        const docked = firstAvailableDockedTab();
        store.set(activeDockedTabAtom, docked);
      });
      closeFlushers.delete(id);
      resolveRemove();
    };

    const disposeTimer = setTimeout(runDispose, 450);
    const removeTimer = setTimeout(runRemove, 500);
    closeFlushers.set(id, () => {
      clearTimeout(disposeTimer);
      clearTimeout(removeTimer);
      runDispose();
      runRemove();
    });
    const closeTask = Promise.allSettled([disposePromise, removePromise]).then(([disposeResult]) => {
      if (disposeResult.status === "rejected") throw disposeResult.reason;
    });
    closeTasks.set(id, closeTask);
    try {
      await closeTask;
    } finally {
      closeTasks.delete(id);
    }
  }

  /**
   * 关闭整个应用时一次性并行销毁所有标签页：不再逐个走 500ms 动画和切换下一个标签，
   * 已经在半秒关闭倒计时里的标签也立即冲刷完，保证所有工作区锁进程和服务都释放干净。
   */
  export async function disposeAllForShutdown(): Promise<void> {
    for (const flush of [...closeFlushers.values()]) {
      flush();
    }
    for (const listener of outsideListeners.values()) {
      document.removeEventListener("pointerdown", listener);
    }
    outsideListeners.clear();

    const tabs = store.get(tabsAtom);
    const freshTabs = tabs.filter((tab) => !closeTasks.has(tab.id));
    for (const tab of freshTabs) {
      tab.closing = true;
    }
    const inflightTasks = [...closeTasks.values()];

    store.set(tabDropTargetAtom, null);
    store.set(tabGroupRootAtom, null);
    store.set(activeGroupIdAtom, undefined);
    store.set(activeTabAtom, undefined);
    store.set(activeDockedTabAtom, undefined);
    store.set(activeResourceTabAtom, undefined);
    store.set(tabsAtom, []);

    const results = await Promise.allSettled([
      ...inflightTasks,
      ...freshTabs.map((tab) => Promise.resolve().then(() => tab.dispose())),
    ]);
    const errors = results
      .filter((result): result is PromiseRejectedResult => result.status === "rejected")
      .map(({ reason }) => reason);
    if (errors.length > 0) throw new AggregateError(errors, "Shutdown tab cleanup failed");
  }

  export function closeAllFloating() {
    for (const tab of store.get(tabsAtom)) {
      if (tab.layout === "floating" && tab.closeOnEscape) void close(tab.id);
    }
  }

  export function hasOpenFloatingTabs() {
    return store.get(tabsAtom).some((tab) => tab.layout === "floating" && !tab.closing);
  }

  export function getDropTarget(clientX: number, clientY: number, tabBarOnly = false): TabDropTarget | null {
    const containsPoint = (rect: DOMRect) =>
      clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
    const container = Array.from(document.querySelectorAll<HTMLElement>("[data-pg-tab-group-id]"))
      .filter((candidate) => containsPoint(candidate.getBoundingClientRect()))
      .sort((first, second) => {
        const firstRect = first.getBoundingClientRect();
        const secondRect = second.getBoundingClientRect();
        return firstRect.width * firstRect.height - secondRect.width * secondRect.height;
      })[0];
    if (!container) return null;
    const groupId = container.dataset.pgTabGroupId;
    if (!groupId) return null;
    const rect = container.getBoundingClientRect();
    const tabBar = container.querySelector<HTMLElement>("[data-pg-tab-bar]");
    const overTabBar = tabBar ? containsPoint(tabBar.getBoundingClientRect()) : false;
    if (tabBarOnly && !overTabBar) return null;
    const edgeWidth = Math.min(rect.width * 0.25, 100);
    const edgeHeight = Math.min(rect.height * 0.25, 100);
    let edge: TabDropEdge | undefined;
    if (!overTabBar) {
      if (clientX < rect.left + edgeWidth) edge = "left";
      else if (clientX > rect.right - edgeWidth) edge = "right";
      else if (clientY < rect.top + edgeHeight) edge = "top";
      else if (clientY > rect.bottom - edgeHeight) edge = "bottom";
    }
    if (edge) return { groupId, edge };

    const tabs = Array.from(tabBar?.querySelectorAll<HTMLElement>("[data-pg-docked-tab-id]") ?? []);
    const index = tabs.findIndex((candidate) => {
      const tabRect = candidate.getBoundingClientRect();
      return clientX < tabRect.left + tabRect.width / 2;
    });
    return { groupId, index: index === -1 ? tabs.length : index };
  }

  export function previewDrop(clientX: number, clientY: number, tabBarOnly = false) {
    const target = getDropTarget(clientX, clientY, tabBarOnly);
    store.set(tabDropTargetAtom, target);
    return target;
  }

  export function clearDropPreview() {
    store.set(tabDropTargetAtom, null);
  }
}
