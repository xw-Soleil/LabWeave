// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from "vitest";
import { activeTabAtom, store, tabGroupRootAtom } from "@/state";
import type { Project } from "../Project";
import type { Tab } from "../Tab";
import { getViewInsets } from "./ViewInsets";
import { createTabGroup, FIXED_SIDE_GROUP_IDS } from "../TabGroup";
import { subWindowOpenModesSchema } from "../subWindowOpenModes";

// 真的 @/state 会顺带加载 Tauri 接口；这里只测纯函数，给一个空的 store
vi.mock("@/state", async () => {
  const { atom, createStore } = await import("jotai");
  return { store: createStore(), activeTabAtom: atom(undefined), tabGroupRootAtom: atom(null) };
});

import {
  SIDE_PEEK_DELAY,
  decidePanelToggle,
  enterSidePeekTrigger,
  focusModeAtom,
  edgeToRevealOnActivate,
  getSidePanelStates,
  isPeekHeld,
  occludedInsets,
  registerSidePanels,
  setCompactPanels,
  setSidePanelPinned,
  toggleFocusMode,
  type SidePanelStates,
} from "./SidePanels";
import { getNameEdges } from "./ViewInsets";

describe("temporary sidebar layout", () => {
  it("groups files and records on the left, with chat on the right, unless customized", () => {
    expect(subWindowOpenModesSchema.parse({})).toMatchObject({
      FileManagerWindow: "dockedLeft",
      TaskPanel: "dockedLeft",
      AIWindow: "dockedRight",
    });
    expect(subWindowOpenModesSchema.parse({ TaskPanel: "floating" }).TaskPanel).toBe("floating");
  });

  afterEach(() => {
    setCompactPanels(false);
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("restores the same pinned sides after focus mode without modifying preferences", () => {
    const saved = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    });
    setSidePanelPinned("left", true);
    setSidePanelPinned("right", false);
    toggleFocusMode();
    expect(getSidePanelStates().left.pinned).toBe(false);
    expect(getSidePanelStates().right.pinned).toBe(false);
    expect(localStorage.getItem("pg-research-side-pinned-left")).toBe("true");
    toggleFocusMode();
    expect(getSidePanelStates().left.pinned).toBe(true);
    expect(getSidePanelStates().right.pinned).toBe(false);
  });

  it("keeps focus mode distinct from a workspace with both panels already closed", () => {
    setSidePanelPinned("left", false);
    setSidePanelPinned("right", false);
    toggleFocusMode();
    expect(store.get(focusModeAtom)).toBe(true);
    toggleFocusMode();
    expect(store.get(focusModeAtom)).toBe(false);
    expect(getSidePanelStates().left.pinned).toBe(false);
    expect(getSidePanelStates().right.pinned).toBe(false);
  });

  it("restores the workspace after widening unless it was explicitly closed", () => {
    setSidePanelPinned("left", true);
    setSidePanelPinned("right", true);
    setCompactPanels(true);
    expect(getSidePanelStates().left.pinned).toBe(false);
    setCompactPanels(false);
    expect(getSidePanelStates().left.pinned).toBe(true);
    setCompactPanels(true);
    setSidePanelPinned("left", false);
    setCompactPanels(false);
    expect(getSidePanelStates().left.pinned).toBe(false);
  });

  it("switches between files and chat in a narrow window without losing the other panel", () => {
    setSidePanelPinned("left", true);
    setSidePanelPinned("right", true);
    setCompactPanels(true);
    expect(getSidePanelStates()).toMatchObject({ left: { pinned: false }, right: { pinned: true } });
    setSidePanelPinned("left", true);
    expect(getSidePanelStates()).toMatchObject({ left: { pinned: true }, right: { pinned: false } });
    toggleFocusMode();
    toggleFocusMode();
    expect(getSidePanelStates().left.pinned).toBe(true);
    setSidePanelPinned("left", false);
    expect(getSidePanelStates().right.pinned).toBe(true);
  });

  it("keeps a newly opened files tab visible when adding it makes the layout compact", () => {
    setSidePanelPinned("left", true);
    setSidePanelPinned("right", true);
    const unregister = registerSidePanels();
    try {
      const files = { id: crypto.randomUUID(), layout: "docked" } as Tab;
      store.set(tabGroupRootAtom, createTabGroup([files.id], FIXED_SIDE_GROUP_IDS.left));
      store.set(activeTabAtom, files);
      setCompactPanels(true);
      expect(getSidePanelStates().left.pinned).toBe(true);
      expect(getSidePanelStates().right.pinned).toBe(false);
    } finally {
      unregister();
      store.set(activeTabAtom, undefined);
      store.set(tabGroupRootAtom, null);
    }
  });

  it("pins a preview of the temporarily hidden side when the user clicks its button", () => {
    vi.useFakeTimers();
    setSidePanelPinned("left", true);
    setSidePanelPinned("right", true);
    setCompactPanels(true);
    enterSidePeekTrigger("left");
    vi.advanceTimersByTime(SIDE_PEEK_DELAY);
    expect(getSidePanelStates().left).toEqual({ pinned: false, peek: true });
    setSidePanelPinned("left", true);
    expect(getSidePanelStates().left).toEqual({ pinned: true, peek: false });
    setCompactPanels(false);
    expect(getSidePanelStates().right.pinned).toBe(true);
  });

  it("exits focus mode when the user explicitly reopens a panel", () => {
    setSidePanelPinned("left", true);
    toggleFocusMode();
    setSidePanelPinned("right", true);
    expect(getSidePanelStates().left.pinned).toBe(true);
    expect(getSidePanelStates().right.pinned).toBe(true);
  });
});

const states = (left: Partial<SidePanelStates["left"]>, right: Partial<SidePanelStates["right"]> = {}) => ({
  left: { pinned: false, peek: false, ...left },
  right: { pinned: true, peek: false, ...right },
});

describe("panel toggle from the rail or a shortcut", () => {
  it("opens a panel that isn't open yet", () => {
    expect(decidePanelToggle({ open: false, pinned: true, frontmost: false })).toBe("open");
  });

  it("collapses a pinned panel that is showing", () => {
    expect(decidePanelToggle({ open: true, pinned: true, frontmost: true })).toBe("collapse");
  });

  it("pins a collapsed or peeking panel instead of closing it", () => {
    expect(decidePanelToggle({ open: true, pinned: false, frontmost: true })).toBe("pin");
  });

  it("brings the panel forward when another one is shown on the same side", () => {
    expect(decidePanelToggle({ open: true, pinned: true, frontmost: false })).toBe("pin");
  });
});

describe("revealing a collapsed side when one of its panels gets focus", () => {
  it("pins the side when a tab on a hidden side becomes active", () => {
    expect(edgeToRevealOnActivate(undefined, { tabId: "find", edge: "left" }, states({}))).toBe("left");
  });

  it("leaves a side alone that is already showing (pinned or peeking)", () => {
    expect(edgeToRevealOnActivate(undefined, { tabId: "ai", edge: "right" }, states({}))).toBeNull();
    expect(edgeToRevealOnActivate(undefined, { tabId: "files", edge: "left" }, states({ peek: true }))).toBeNull();
  });

  it("does not re-open a side the user just collapsed while focus stayed in it", () => {
    expect(edgeToRevealOnActivate("ai", { tabId: "ai", edge: "right" }, states({}, { pinned: false }))).toBeNull();
  });

  it("ignores focus on the editor area", () => {
    expect(edgeToRevealOnActivate("files", null, states({}))).toBeNull();
  });
});

describe("how much of a canvas the floating panels cover", () => {
  const rect = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height);
  const canvas = rect(0, 0, 1200, 800);

  it("avoids the review tray without treating it as a dockable panel", () => {
    const element = document.createElement("canvas");
    element.getBoundingClientRect = () => canvas;
    Object.defineProperty(element, "clientWidth", { value: canvas.width });
    const project = { canvas: { element } } as unknown as Project;
    const tray = document.createElement("div");
    tray.dataset.pgViewInset = "right";
    tray.getBoundingClientRect = () => rect(840, 52, 352, 680);
    const unregister = registerSidePanels();
    document.body.append(element, tray);
    try {
      expect(getViewInsets(project)).toEqual({ left: 0, right: 368 });
      tray.remove();
      expect(getViewInsets(project)).toEqual({ left: 0, right: 0 });
    } finally {
      element.remove();
      tray.remove();
      unregister();
    }
  });

  it("measures from the canvas edge to the far side of each panel plus a gap", () => {
    expect(
      occludedInsets(canvas, [
        { edge: "left", rect: rect(56, 44, 240, 748) },
        { edge: "right", rect: rect(872, 44, 320, 748) },
      ]),
    ).toEqual({ left: 304, right: 336 });
  });

  it("ignores panels that don't overlap this canvas, e.g. the other half of a split", () => {
    const rightHalf = rect(600, 0, 600, 800);
    expect(occludedInsets(rightHalf, [{ edge: "left", rect: rect(56, 44, 240, 748) }])).toEqual({ left: 0, right: 0 });
    expect(occludedInsets(rightHalf, [{ edge: "right", rect: rect(872, 44, 320, 748) }])).toEqual({
      left: 0,
      right: 336,
    });
  });

  it("ignores collapsed panels that have no size", () => {
    expect(occludedInsets(canvas, [{ edge: "left", rect: rect(0, 0, 0, 0) }])).toEqual({ left: 0, right: 0 });
  });
});

describe("keeping a peeking panel open while its context menu is open", () => {
  it("holds peek while a context menu trigger inside the panel is open", () => {
    const panel = document.createElement("div");
    panel.dataset.pgSidePanel = "left";
    const trigger = document.createElement("div");
    trigger.dataset.slot = "context-menu-trigger";
    trigger.dataset.state = "open";
    panel.append(trigger);
    document.body.append(panel);
    try {
      expect(isPeekHeld("left")).toBe(true);
      trigger.dataset.state = "closed";
      expect(isPeekHeld("left")).toBe(false);
    } finally {
      panel.remove();
    }
  });
});

describe("where a group name may sit when its box runs off the canvas", () => {
  it("keeps clear of the rail and the tabs, and measures again only after a moment", () => {
    const rect = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height);
    const place = (element: HTMLElement, box: DOMRect) => {
      element.getBoundingClientRect = () => box;
      document.body.append(element);
    };
    const pane = document.createElement("div");
    pane.dataset.pgTabGroupId = "main";
    const element = document.createElement("canvas");
    Object.defineProperty(element, "clientWidth", { value: 1200 });
    place(pane, rect(0, 0, 1200, 800));
    pane.append(element);
    element.getBoundingClientRect = () => rect(0, 0, 1200, 800);
    const rail = document.createElement("nav");
    rail.dataset.pgRail = "floating";
    place(rail, rect(8, 44, 36, 270));
    const clock = vi.spyOn(performance, "now").mockReturnValue(1000);
    const stop = registerSidePanels();
    const project = { canvas: { element } } as never;
    try {
      expect(getNameEdges(project)).toEqual({ left: 52, top: 40 });
      rail.remove();
      expect(getNameEdges(project)).toEqual({ left: 52, top: 40 });
      clock.mockReturnValue(1300);
      expect(getNameEdges(project)).toEqual({ left: 8, top: 40 });
    } finally {
      stop();
      clock.mockRestore();
      pane.remove();
      rail.remove();
    }
    expect(getNameEdges(project)).toBeNull();
  });
});
