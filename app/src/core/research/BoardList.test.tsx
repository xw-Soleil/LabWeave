// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { activeResourceTabAtom, store, tabsAtom } from "@/state";
import {
  BoardPicker,
  boardPickerFromRailAtom,
  boardPickerOpenAtom,
  boardPickerTabIdAtom,
  toggleBoardPicker,
} from "./BoardList";
import { emitResearchEvent, onResearchEvent } from "./ResearchShell";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  open: vi.fn(async () => {}),
}));
vi.mock("@/state", async () => {
  const { atom, getDefaultStore } = await import("jotai");
  const { Project } = await import("@/core/Project");
  const board = Object.assign(Object.create(Project.prototype), {
    uri: { scheme: "file", fsPath: "/Research/ai4pde.prg" },
  });
  return { store: getDefaultStore(), activeResourceTabAtom: atom(board), tabsAtom: atom([board]) };
});
vi.mock("@/core/Project", () => ({ Project: class Project {} }));
vi.mock("@/core/service/Settings", () => ({ Settings: { use: () => ["/Research"] } }));
vi.mock("./ResearchSession", async () => ({
  researchFilesVersionAtom: (await import("jotai")).atom(0),
  listResearchWorkspaces: mocks.list,
  openResearchWorkspace: mocks.open,
}));
vi.mock("./ResearchWorkspace", () => ({ projectPathKey: (path: string) => path }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let host: HTMLDivElement;
let root: Root;
const menu = () => document.querySelector<HTMLElement>('[role="dialog"]')!;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  act(() => root.render(<BoardPicker />));
});
afterEach(() => {
  act(() => root.unmount());
  if (store.get(boardPickerOpenAtom)) toggleBoardPicker();
  host.remove();
  vi.unstubAllGlobals();
});

async function renderList(paths: string[]) {
  mocks.list.mockResolvedValue(
    paths.map((relPath) => ({
      relPath,
      absPath: "/Research/" + relPath,
      name: relPath.split("/").pop()!.slice(0, -4),
      open: true,
    })),
  );
  await act(async () => emitResearchEvent("focusWorkspace"));
}

describe("board list", () => {
  it("anchors the rail menu beside the clicked button even with the file tree and an active board tab", async () => {
    mocks.list.mockResolvedValue([]);
    const rail = document.createElement("button");
    rail.dataset.pgBoardTrigger = "rail";
    const panel = document.createElement("aside");
    panel.dataset.pgSidePanel = "left";
    panel.dataset.pgSideShown = "true";
    const tab = document.createElement("div");
    tab.setAttribute("role", "tab");
    tab.setAttribute("aria-selected", "true");
    tab.dataset.pgDockedTabId = "ai4pde";
    const arrow = document.createElement("button");
    arrow.dataset.pgBoardTrigger = "tab";
    tab.append(arrow);
    host.append(rail, panel, tab);
    const readPanel = vi.spyOn(panel, "getBoundingClientRect").mockReturnValue(new DOMRect(40, 40, 240, 600));
    const readRail = vi.spyOn(rail, "getBoundingClientRect").mockReturnValue(new DOMRect(5, 44, 30, 30));
    const readTab = vi.spyOn(tab, "getBoundingClientRect").mockReturnValue(new DOMRect(80, 8, 220, 28));
    await act(async () => toggleBoardPicker(rail));
    expect(store.get(boardPickerFromRailAtom)).toBe(true);
    expect(store.get(boardPickerTabIdAtom)).toBeUndefined();
    expect(readRail).toHaveBeenCalled();
    expect(readPanel).not.toHaveBeenCalled();
    expect(readTab).not.toHaveBeenCalled();

    await act(async () => toggleBoardPicker(arrow));
    expect(store.get(boardPickerFromRailAtom)).toBe(false);
    expect(store.get(boardPickerTabIdAtom)).toBe("ai4pde");
    expect(readTab).toHaveBeenCalled();
    expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
    await act(async () => toggleBoardPicker(arrow));
    expect(menu()).toBeNull();

    await act(async () => emitResearchEvent("focusWorkspace"));
    expect(store.get(boardPickerTabIdAtom)).toBe("ai4pde");
    await act(async () => emitResearchEvent("focusWorkspace"));
    tab.setAttribute("aria-selected", "false");
    await act(async () => emitResearchEvent("focusWorkspace"));
    expect(store.get(boardPickerFromRailAtom)).toBe(true);
  });

  it("shows each board name once, marks the current board and disambiguates nested boards by folder", async () => {
    await renderList(["ai4pde.prg", "notes/ai4pde.prg"]);
    expect(menu().querySelector('[aria-current="page"]')?.textContent).toBe("ai4pde");
    expect(menu().textContent).not.toContain(".prg");
    expect(menu().querySelector("input")).toBeNull();
    expect(mocks.open).not.toHaveBeenCalled();
    const other = menu().querySelector<HTMLButtonElement>('button[title="/Research/notes/ai4pde.prg"]')!;
    expect(other.textContent).toContain("notes");
    await act(async () => other.click());
    expect(mocks.open).toHaveBeenCalledWith("/Research/notes/ai4pde.prg");
    expect(menu()).toBeNull();
  });

  it("shares one picker across the shortcut and buttons without changing the current document or tabs", async () => {
    const previous = store.get(activeResourceTabAtom);
    const documentTab = { title: "paper.pdf" } as typeof previous;
    const tabs = store.get(tabsAtom);
    store.set(activeResourceTabAtom, documentTab);
    const button = document.createElement("button");
    button.dataset.pgBoardTrigger = "rail";
    host.append(button);
    try {
      expect(mocks.list).not.toHaveBeenCalled();
      await renderList(["ai4pde.prg"]);
      expect(store.get(boardPickerOpenAtom)).toBe(true);
      expect(menu().querySelector('[aria-current="page"]')).toBeNull();
      await act(async () => toggleBoardPicker(button));
      expect(menu()).toBeNull();
      await act(async () => toggleBoardPicker(button));
      expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
      await act(async () => {
        menu().dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
      });
      expect(document.activeElement).toBe(button);
      expect(store.get(boardPickerOpenAtom)).toBe(false);
      expect(store.get(tabsAtom)).toBe(tabs);
      expect(store.get(activeResourceTabAtom)).toBe(documentTab);
      expect(mocks.open).not.toHaveBeenCalled();
    } finally {
      store.set(activeResourceTabAtom, previous);
    }
  });

  it("dismisses before creating a board or switching folders, even in an empty project", async () => {
    await renderList([]);
    expect(menu().textContent).toContain("workspace.empty");
    for (const [label, action] of [
      ["workspace.new", "newWorkspace"],
      ["workspace.changeFolder", "chooseFolder"],
    ] as const) {
      if (!menu()) await renderList([]);
      const called = vi.fn(() => store.get(boardPickerOpenAtom));
      const stop = onResearchEvent(action, called);
      const button = Array.from(menu().querySelectorAll("button")).find((item) => item.textContent === label)!;
      await act(async () => button.click());
      stop();
      expect(called).toHaveReturnedWith(false);
      expect(menu()).toBeNull();
    }
  });

  it("finds boards by parent folder in a long list", async () => {
    await renderList(["notes/draft.prg", ...Array.from({ length: 8 }, (_, index) => index + ".prg")]);
    const input = menu().querySelector("input")!;
    expect(document.activeElement).toBe(input);
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "NOTES");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(menu().querySelectorAll('button[title$=".prg"]')).toHaveLength(1);
    expect(menu().textContent).toContain("draft");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(mocks.open).toHaveBeenCalledWith("/Research/notes/draft.prg");
  });
});
