// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ComponentTab, type Tab } from "@/core/Tab";
import type { LibraryItem, LibrarySnapshot } from "./Library";

const mocks = vi.hoisted(() => ({
  snapshot: undefined as unknown,
  update: vi.fn(),
  trash: vi.fn(),
  open: vi.fn(),
  check: vi.fn(),
  reloadAll: vi.fn(),
  sendToBoard: vi.fn(),
  restore: vi.fn(),
  addTo: vi.fn(),
  removeFrom: vi.fn(),
  moveTo: vi.fn(),
  deleteForever: vi.fn(),
  buttons: vi.fn(),
  boards: [
    { key: "board-1", name: "主画布", folder: "", open: true },
    { key: "/r/notes/sub.prg", name: "实验推导", folder: "notes", open: false },
  ],
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: { use: () => ["/lib", vi.fn()], literatureLibraryPath: "/lib" },
}));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { input: vi.fn(), buttons: mocks.buttons } }));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@tauri-apps/plugin-fs", () => ({ stat: vi.fn() }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
vi.mock("sonner", () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), success: vi.fn(), loading: vi.fn() }) }));
vi.mock("./DocumentTab", () => ({
  documentError: String,
  documentText: (key: string) => key,
  openDocumentFile: mocks.open,
}));
vi.mock("./BoardPicker", () => ({ listBoards: async () => mocks.boards }));
vi.mock("./LibraryToBoard", () => ({ sendLibraryPdfToBoard: mocks.sendToBoard }));
vi.mock("./LibraryLookup", () => ({}));
vi.mock("./ZoteroSyncDialog", () => ({ default: () => null }));
vi.mock("./Library", () => ({
  useLibrary: () => ({
    snapshot: mocks.snapshot,
    loading: false,
    error: null,
    checkForChanges: mocks.check,
    refresh: async () => {},
    reloadAll: mocks.reloadAll,
  }),
  // 只照着分类筛：别的筛选条件这里的测试用不到
  queryLibrary: (snapshot: LibrarySnapshot, filter: { collection?: string; direct?: boolean } = {}) =>
    snapshot.items.filter(
      (item) =>
        !filter.collection ||
        item.collections.some(
          (path) => path === filter.collection || (!filter.direct && path.startsWith(`${filter.collection}/`)),
        ),
    ),
  countLibrary: (snapshot: LibrarySnapshot) => ({
    total: snapshot.items.length,
    unfiled: snapshot.items.length,
    trashed: snapshot.items.filter((item) => item.trashed).length,
    byStatus: { unread: snapshot.items.length, toRead: 0, reading: 0, read: 0 },
    byCollection: {},
    byTag: { PDE: 1 },
  }),
  updateItem: mocks.update,
  trashItem: mocks.trash,
  restoreItem: mocks.restore,
  addItemsToCollection: mocks.addTo,
  removeItemsFromCollection: mocks.removeFrom,
  moveItemsToCollection: mocks.moveTo,
  deleteTrashedItems: mocks.deleteForever,
  createItem: vi.fn(),
  createLibrary: vi.fn(),
  addCollection: vi.fn(),
  renameCollection: vi.fn(),
  removeCollection: vi.fn(),
}));
import LibraryView from "./LibraryView";
import { KeptLibraryTab, LibraryTab } from "./LibraryTab";

const paper = (index: number): LibraryItem => ({
  key: `Paper${index}`,
  dir: `/lib/条目/Paper${index}`,
  notePath: `/lib/条目/Paper${index}/Paper${index}.md`,
  translations: {},
  extra: {},
  title: `Paper ${index}`,
  authors: ["Ada Lovelace"],
  year: "2024",
  status: "unread",
  collections: [],
  tags: [],
  trashed: false,
});
const library = (count: number): LibrarySnapshot => ({
  root: "/lib",
  collections: [],
  items: Array.from({ length: count }, (_, index) => paper(index + 1)),
  errors: [],
});

let root: Root;
let container: HTMLDivElement;
const rows = () => [...container.querySelectorAll<HTMLElement>('[role="option"]')];
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')];
async function show(count: number) {
  mocks.snapshot = library(count);
  await act(async () => root.render(<LibraryView />));
}

beforeEach(() => {
  vi.clearAllMocks();
  for (const action of [
    mocks.update,
    mocks.trash,
    mocks.open,
    mocks.sendToBoard,
    mocks.restore,
    mocks.addTo,
    mocks.removeFrom,
    mocks.moveTo,
    mocks.deleteForever,
  ])
    action.mockResolvedValue(undefined);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("localStorage", { getItem: vi.fn(), setItem: vi.fn() });
  // jsdom 没有 CSS.escape；选中一行后列表要靠它找到那一行滚过去
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  Element.prototype.scrollIntoView = vi.fn();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("the literature list", () => {
  it("keeps the toolbar out of the list column, where its buttons used to cover the selected title", async () => {
    mocks.snapshot = library(1);
    await act(async () => root.render(<LibraryView />));
    await act(async () => rows()[0].click());

    // jsdom does not measure boxes, so this can only pin the structure: the toolbar sits above
    // both the list and the details pane instead of being squeezed into the list column.
    const info = container.querySelector('button[title="library.info"]')!;
    const title = container.querySelector('textarea[aria-label="library.fields.title"]')!;
    expect(info.closest("section, aside")).toBeNull();
    expect(title.closest("aside")).not.toBeNull();
    const details = title.closest("aside")!;
    expect(details.textContent).toContain("library.lookup.complete");
    expect(details.querySelector('[aria-label="library.openNote"]')).toBeNull();
    expect(details.textContent).not.toContain("library.openNote");
    expect(
      container.querySelector(
        '[role="group"][aria-label="library.selectedCount"] button[aria-label="library.openNote"]',
      ),
    ).not.toBeNull();
  });

  it("draws the first screen at once and the rest straight after", async () => {
    vi.useFakeTimers();
    mocks.snapshot = library(45);
    act(() => root.render(<LibraryView />));
    expect(rows()).toHaveLength(30);
    await act(async () => vi.runOnlyPendingTimers());
    expect(rows()).toHaveLength(45);
  });

  it("opens the status menu on the first press and changes the status without selecting the row", async () => {
    await show(3);
    const status = rows()[1].querySelector<HTMLElement>('[aria-label="library.fields.status"]')!;
    // 每行一开始只是一个普通按钮（下拉菜单的按钮会带 data-state），下拉菜单组件点了才装上
    expect(status.hasAttribute("data-state")).toBe(false);
    await act(async () => status.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "library.status.unread",
      "library.status.toRead",
      "library.status.reading",
      "library.status.read",
    ]);
    await act(async () => menuItems()[3].click());
    expect(mocks.update).toHaveBeenCalledWith("/lib", "Paper2", { status: "read" });
    expect(rows()[1].getAttribute("aria-selected")).toBe("false");
  });

  it("opens the status menu from the keyboard too", async () => {
    await show(2);
    const status = rows()[0].querySelector<HTMLElement>('[aria-label="library.fields.status"]')!;
    await act(async () => status.click());
    expect(menuItems()).toHaveLength(4);
  });

  it("shares one right-click menu between the rows and acts on the row that was clicked", async () => {
    await show(3);
    const press = (row: HTMLElement) =>
      act(async () =>
        row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 40, clientY: 60 })),
      );
    await press(rows()[2]);
    const labels = menuItems().map((item) => item.textContent);
    expect(labels).toContain("library.openNote");
    expect(labels).toContain("library.lookup.complete");
    await act(async () =>
      menuItems()
        .find((item) => item.textContent === "library.moveToTrash")!
        .click(),
    );
    expect(mocks.trash).toHaveBeenCalledWith("/lib", "Paper3");

    await press(rows()[0]);
    await act(async () =>
      menuItems()
        .find((item) => item.textContent === "library.openNote")!
        .click(),
    );
    expect(mocks.open).toHaveBeenCalledWith("/lib/条目/Paper1/Paper1.md");
  });

  it("disables Put on board with a hover reason when PDF is missing, and sends local PDFs to the chosen board", async () => {
    const withPdf = { ...paper(1), pdfPath: "/lib/条目/Paper1/paper1.pdf" };
    const withoutPdf = paper(2);
    mocks.snapshot = { root: "/lib", collections: [], items: [withPdf, withoutPdf], errors: [] };
    await act(async () => root.render(<LibraryView />));

    // 没有本地 PDF 的条目：行内按钮是灰的，title 写明原因
    const disabledIcon = rows()[1].querySelector<HTMLElement>('[aria-label="library.noPdfToBoard"]')!;
    expect(disabledIcon.getAttribute("aria-disabled")).toBe("true");
    expect(disabledIcon.getAttribute("title")).toBe("library.noPdfToBoard");

    // 右键菜单里也是灰的并带原因提示
    await act(async () =>
      rows()[1].dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 20, clientY: 30 })),
    );
    const disabledMenuItem = menuItems().find((item) => item.textContent === "library.sendToBoard")!;
    expect(disabledMenuItem.hasAttribute("data-disabled")).toBe(true);
    expect(disabledMenuItem.parentElement?.getAttribute("title")).toBe("library.noPdfToBoard");

    // 有本地 PDF 的条目：点「放到白板」弹出白板列表，选一块就发过去
    const trigger = rows()[0].querySelector<HTMLElement>('[aria-label="library.sendToBoard"]')!;
    await act(async () => trigger.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0 })));
    const targetItem = await vi.waitFor(() => {
      const found = menuItems().find((item) => item.textContent?.includes("实验推导"));
      expect(found).toBeDefined();
      return found!;
    });
    await act(async () => targetItem.click());
    await vi.waitFor(() =>
      expect(mocks.sendToBoard).toHaveBeenCalledWith("/lib/条目/Paper1/paper1.pdf", {
        key: "/r/notes/sub.prg",
        name: "实验推导",
        folder: "notes",
        open: false,
      }),
    );
  });
});

describe("selecting several papers, collections and the trash", () => {
  const selectedRows = () =>
    rows()
      .filter((row) => row.getAttribute("aria-selected") === "true")
      .map((row) => row.textContent!.match(/Paper \d/)![0]);
  const click = (row: HTMLElement, keys: MouseEventInit = {}) =>
    act(async () => row.dispatchEvent(new MouseEvent("click", { bubbles: true, ...keys })));
  const rightClick = (row: HTMLElement) =>
    act(async () =>
      row.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 40, clientY: 60 })),
    );
  const pick = async (label: string) => {
    const item = menuItems().find((entry) => entry.textContent === label)!;
    await act(async () => item.click());
  };
  const treeRow = (label: string) =>
    [...container.querySelectorAll<HTMLElement>('nav [role="button"]')].find((row) =>
      row.textContent!.includes(label),
    )!;
  async function showLibrary(snapshot: Partial<LibrarySnapshot>) {
    mocks.snapshot = { ...library(4), ...snapshot };
    await act(async () => root.render(<LibraryView />));
  }

  it("keeps a floating library mounted and gives chat, focus and details the right amount of space", async () => {
    mocks.snapshot = library(2);
    const tab = new LibraryTab();
    const hideChat = vi.fn();
    const showView = (chatShown = false, focused = false) =>
      act(async () =>
        root.render(
          <KeptLibraryTab
            tabs={[tab]}
            activeTab={tab}
            style={{}}
            floating
            chatShown={chatShown}
            focused={focused}
            onHideChat={hideChat}
          />,
        ),
      );
    await showView();
    const info = container.querySelector<HTMLElement>('button[title="library.info"]')!;
    const list = container.querySelector('[role="listbox"]')!;
    const tree = container.querySelector('aside[aria-label="library.collections"]')!;
    expect(list.closest("section")!.classList.contains("pg-board-panel")).toBe(true);
    expect(info.closest(".pg-board-bar")).not.toBeNull();
    expect(info.getAttribute("aria-pressed")).toBe("false");
    await click(rows()[0]);
    await click(info);
    expect(info.getAttribute("aria-pressed")).toBe("true");
    await showView(true);
    expect(container.querySelector('aside[aria-label="library.info"]')).toBeNull();
    await click(info);
    expect(hideChat).toHaveBeenCalledOnce();
    await showView();
    expect(info.getAttribute("aria-pressed")).toBe("true");
    await showView(false, true);
    expect(tree.classList.contains("hidden")).toBe(true);
    expect(info.getAttribute("aria-pressed")).toBe("false");
    await showView();
    expect(tree.classList.contains("hidden")).toBe(false);
    expect(info.getAttribute("aria-pressed")).toBe("true");
    expect(container.querySelector('[role="listbox"]')).toBe(list);
    expect(selectedRows()).toEqual(["Paper 1"]);
  });

  it("switches the sidebar to tags and keeps selection actions outside the scrolling list", async () => {
    const path = "/lib/条目/Paper1/Paper1.pdf";
    await showLibrary({ items: [{ ...paper(1), pdfPath: path }, paper(2)] });
    const tab = container.querySelectorAll<HTMLElement>('[role="tab"]')[1];
    expect(tab.closest('[role="tablist"]')?.getAttribute("data-variant")).toBe("default");
    await act(async () => {
      tab.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, button: 0 }));
    });
    expect(tab.getAttribute("aria-selected")).toBe("true");
    await click(container.querySelector<HTMLElement>('[role="tabpanel"][data-state="active"] button')!);
    expect(container.querySelector("section")?.textContent).toContain("#PDE");
    const bar = () => container.querySelector<HTMLElement>('[role="group"][aria-label="library.selectedCount"]');
    expect(bar()).toBeNull();
    await click(rows()[0]);
    expect(bar()!.closest("section")).toBeNull();
    await click(bar()!.querySelector<HTMLElement>('[aria-label="library.openPdf"]')!);
    expect(mocks.open).toHaveBeenCalledWith(path);
    await click(rows()[1], { ctrlKey: true });
    expect(bar()!.querySelector('[aria-label="library.openPdf"]')).toBeNull();
    await click(bar()!.querySelector<HTMLElement>('[aria-label="library.clearSelection"]')!);
    expect(selectedRows()).toEqual([]);
    expect(bar()).toBeNull();
  });

  it("keeps the same collection, query, sort, selection and scroll while reading a PDF", async () => {
    const tab = new LibraryTab();
    const pdf = new ComponentTab({ title: "Paper2.pdf", layout: "docked" });
    const path = "/lib/条目/Paper2/Paper2.pdf";
    mocks.snapshot = {
      ...library(0),
      collections: ["AI", "AI/PDE"],
      items: [paper(1), { ...paper(2), collections: ["AI/PDE"], pdfPath: path }],
    };
    const showTab = (activeTab: Tab) =>
      act(async () => root.render(<KeptLibraryTab tabs={[tab, pdf]} activeTab={activeTab} style={{}} floating />));
    await showTab(tab);
    await click(treeRow("PDE"));
    const input = container.querySelector<HTMLInputElement>('input[aria-label="library.searchPlaceholder"]')!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Paper");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const year = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "library.fields.year",
    )!;
    await click(year);
    await click(rows()[0]);
    const list = container.querySelector<HTMLElement>('[role="listbox"]')!;
    list.scrollTop = 134;
    await click(rows()[0].querySelector<HTMLElement>('[aria-label="library.openPdf"]')!);
    expect(mocks.open).toHaveBeenCalledWith(path);
    await showTab(pdf);
    expect(list.closest("[inert]")).not.toBeNull();
    expect(list.closest<HTMLElement>("[inert]")!.style.visibility).toBe("hidden");
    await showTab(tab);
    expect(container.querySelector('[role="listbox"]')).toBe(list);
    expect(list.closest("[inert]")).toBeNull();
    expect(list.scrollTop).toBe(134);
    expect(rows()).toHaveLength(1);
    expect(selectedRows()).toEqual(["Paper 2"]);
    expect(input.value).toBe("Paper");
    expect(year.querySelector("svg")).not.toBeNull();
    expect(mocks.check).not.toHaveBeenCalled();
    expect(mocks.reloadAll).not.toHaveBeenCalled();
    await click(container.querySelector<HTMLElement>('button[title="library.refresh"]')!);
    expect(mocks.reloadAll).toHaveBeenCalledOnce();
    tab.closing = true;
    await showTab(pdf);
    expect(container.querySelector('[role="listbox"]')).toBeNull();
  });

  it("adds with Ctrl, extends with Shift, and shows how many are selected instead of one paper's details", async () => {
    await show(5);
    await click(rows()[0]);
    await click(rows()[2], { ctrlKey: true });
    expect(selectedRows()).toEqual(["Paper 1", "Paper 3"]);
    expect(container.textContent).toContain("library.selectedCount");
    expect(container.querySelector('textarea[aria-label="library.fields.title"]')).toBeNull();

    await click(rows()[4], { shiftKey: true });
    expect(selectedRows()).toEqual(["Paper 3", "Paper 4", "Paper 5"]);
    await click(rows()[3], { ctrlKey: true });
    expect(selectedRows()).toEqual(["Paper 3", "Paper 5"]);

    await click(rows()[1]);
    expect(selectedRows()).toEqual(["Paper 2"]);
    expect(container.querySelector('textarea[aria-label="library.fields.title"]')).not.toBeNull();
    const list = container.querySelector<HTMLElement>('[role="listbox"]')!;
    await act(async () =>
      list.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", shiftKey: true, bubbles: true })),
    );
    expect(selectedRows()).toEqual(["Paper 2", "Paper 3"]);
    await act(async () => list.dispatchEvent(new KeyboardEvent("keydown", { key: "a", ctrlKey: true, bubbles: true })));
    expect(selectedRows()).toHaveLength(5);
  });

  it("acts on every selected paper from the right-click menu and offers only what applies to all of them", async () => {
    await showLibrary({ collections: ["AI", "AI/PDE", "Other"] });
    await click(rows()[0]);
    await click(rows()[2], { ctrlKey: true });
    await rightClick(rows()[2]);
    const labels = menuItems().map((item) => item.textContent);
    expect(labels).not.toContain("library.openNote");
    expect(labels).not.toContain("library.lookup.complete");
    expect(labels).not.toContain("library.removeFromCollection");
    expect(labels).toContain("library.addToCollection");

    await act(async () =>
      menuItems()
        .find((item) => item.textContent === "library.addToCollection")!
        .click(),
    );
    await vi.waitFor(() => expect(menuItems().map((item) => item.textContent)).toContain("PDE"));
    await pick("PDE");
    expect(mocks.addTo).toHaveBeenCalledWith("/lib", ["Paper1", "Paper3"], "AI/PDE");

    await rightClick(rows()[0]);
    await pick("library.moveToTrash");
    await vi.waitFor(() =>
      expect(mocks.trash.mock.calls).toEqual([
        ["/lib", "Paper1"],
        ["/lib", "Paper3"],
      ]),
    );

    // 在没选中的那篇上点右键：改成只选它，只对它操作
    await rightClick(rows()[1]);
    expect(selectedRows()).toEqual(["Paper 2"]);
    await pick("library.markAs");
    expect(mocks.update).toHaveBeenCalledWith("/lib", "Paper2", { status: "unread" });
  });

  it("takes papers out of the collection being viewed and ticks the collections they are already in", async () => {
    const items = [1, 2].map((index) => ({ ...paper(index), collections: ["AI"] }));
    await showLibrary({ collections: ["AI", "Other"], items });
    await click(treeRow("AI"));
    await click(rows()[0]);
    await click(rows()[1], { shiftKey: true });
    await rightClick(rows()[0]);
    await act(async () =>
      menuItems()
        .find((item) => item.textContent === "library.addToCollection")!
        .click(),
    );
    await vi.waitFor(() => expect(menuItems().map((item) => item.textContent)).toContain("Other"));
    expect(
      menuItems()
        .find((item) => item.textContent === "AI")!
        .hasAttribute("data-disabled"),
    ).toBe(true);
    await pick("library.removeFromCollection");
    expect(mocks.removeFrom).toHaveBeenCalledWith("/lib", ["Paper1", "Paper2"], "AI", false);
  });

  it("switches a collection with subcollections between everything under it and this level only", async () => {
    const items = [
      { ...paper(1), collections: ["数字IC"] },
      { ...paper(2), collections: ["数字IC/综合"] },
      { ...paper(3), collections: ["数字IC/综合"] },
      { ...paper(4), collections: ["其他"] },
    ];
    await showLibrary({ collections: ["数字IC", "数字IC/综合", "其他"], items });
    const levels = () =>
      [...container.querySelectorAll<HTMLElement>('[aria-label="library.levels.label"] button')].map(
        (button) => `${button.textContent}${button.getAttribute("aria-pressed") === "true" ? " ✓" : ""}`,
      );
    const shown = () => rows().map((row) => row.textContent!.match(/Paper \d/)![0]);
    // 不是在看分类、或者这个分类没有子分类时，没有这两个按钮
    expect(levels()).toEqual([]);
    await click(treeRow("其他"));
    expect(levels()).toEqual([]);

    await click(treeRow("数字IC"));
    expect(levels()).toEqual(["library.levels.all 3 ✓", "library.levels.direct 1"]);
    expect(shown()).toEqual(["Paper 1", "Paper 2", "Paper 3"]);
    const direct = container.querySelectorAll<HTMLElement>('[aria-label="library.levels.label"] button')[1];
    await click(direct);
    expect(levels()).toEqual(["library.levels.all 3", "library.levels.direct 1 ✓"]);
    expect(shown()).toEqual(["Paper 1"]);

    // 在「仅本级」里移出：只去掉这一层
    await rightClick(rows()[0]);
    await pick("library.removeFromCollection");
    expect(mocks.removeFrom).toHaveBeenCalledWith("/lib", ["Paper1"], "数字IC", true);

    // 这一层没有直属文献时说清楚去哪看，而不是「没有找到匹配的文献」
    await click(treeRow("综合"));
    expect(levels()).toEqual([]);
    mocks.snapshot = { ...library(0), collections: ["数字IC", "数字IC/综合"], items: items.slice(1, 3) };
    await act(async () => root.render(<LibraryView />));
    await click(treeRow("数字IC"));
    expect(levels()).toEqual(["library.levels.all 2", "library.levels.direct 0 ✓"]);
    expect(container.textContent).toContain("library.levels.noDirect");
  });

  it("drops dragged papers on a collection: adds them, or moves them out of the viewed one with Alt held", async () => {
    Element.prototype.setPointerCapture = vi.fn();
    const items = [1, 2, 3].map((index) => ({ ...paper(index), collections: ["AI"] }));
    await showLibrary({ collections: ["AI", "Other"], items });
    const over = (target: Element | null) => {
      document.elementFromPoint = () => target;
    };
    const drag = async (row: HTMLElement, target: Element | null, keys: MouseEventInit = {}) => {
      over(target);
      await act(async () =>
        row.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, button: 0, clientX: 10, clientY: 10 })),
      );
      await act(async () => window.dispatchEvent(new MouseEvent("pointermove", { clientX: 60, clientY: 40, ...keys })));
      const ghost = document.body.lastElementChild!.textContent;
      const highlighted = container.querySelector(".ring-1")?.textContent;
      // 浏览器在松手的同一刻紧跟着补一次点击
      await act(async () => {
        window.dispatchEvent(new MouseEvent("pointerup", { clientX: 60, clientY: 40, ...keys }));
        row.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      });
      return { ghost, highlighted };
    };

    await click(rows()[0]);
    await click(rows()[1], { ctrlKey: true });
    const added = await drag(rows()[1], treeRow("Other").querySelector("span"));
    expect(added.ghost).toContain("library.dragAdd");
    expect(added.highlighted).toContain("Other");
    expect(mocks.addTo).toHaveBeenCalledWith("/lib", ["Paper1", "Paper2"], "Other");
    // 松手后补来的那一下点击不算：两篇还都选着，拖动的浮标和高亮也收起来了
    expect(selectedRows()).toEqual(["Paper 1", "Paper 2"]);
    expect(container.querySelector(".ring-1")).toBeNull();

    // 拖没选中的那篇：只拖它一篇
    await drag(rows()[2], treeRow("Other"));
    expect(mocks.addTo).toHaveBeenLastCalledWith("/lib", ["Paper3"], "Other");

    // 松在不是分类的地方：什么都不做
    mocks.addTo.mockClear();
    await drag(rows()[0], treeRow("library.unfiled"));
    await drag(rows()[0], null);
    expect(mocks.addTo).not.toHaveBeenCalled();

    // 正在看「AI」时按住 Alt 拖到「Other」：从 AI 移过去
    await click(treeRow("AI"));
    const moved = await drag(rows()[0], treeRow("Other"), { altKey: true });
    expect(moved.ghost).toContain("library.dragMove");
    expect(mocks.moveTo).toHaveBeenCalledWith("/lib", ["Paper1"], "AI", "Other", false);
    expect(mocks.addTo).not.toHaveBeenCalled();
  });

  it("deletes for good only from the trash and only after the confirmation", async () => {
    const items = [paper(1), { ...paper(2), trashed: true }, { ...paper(3), trashed: true }];
    await showLibrary({ items });
    await rightClick(rows()[0]);
    expect(menuItems().map((item) => item.textContent)).not.toContain("library.deletePermanently");
    await act(async () => document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true })));

    await rightClick(rows()[1]);
    const labels = menuItems().map((item) => item.textContent);
    expect(labels).toContain("library.restore");
    expect(labels).not.toContain("library.addToCollection");
    mocks.buttons.mockResolvedValueOnce("cancel");
    await pick("library.deletePermanently");
    expect(mocks.buttons).toHaveBeenCalledWith("library.deleteTitle", "library.deleteHint", expect.any(Array));
    expect(mocks.deleteForever).not.toHaveBeenCalled();

    await rightClick(rows()[1]);
    mocks.buttons.mockResolvedValueOnce("delete");
    await pick("library.deletePermanently");
    await vi.waitFor(() => expect(mocks.deleteForever).toHaveBeenCalledWith("/lib", ["Paper2"]));

    // 「清空回收站」只在看回收站、里面有东西时出现，一次删掉回收站里的全部
    expect(container.textContent).not.toContain("library.emptyTrash");
    await click(treeRow("library.trash"));
    const empty = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "library.emptyTrash",
    )!;
    mocks.buttons.mockResolvedValueOnce("delete");
    await act(async () => empty.click());
    expect(mocks.buttons).toHaveBeenLastCalledWith(
      "library.emptyTrashTitle",
      "library.emptyTrashHint",
      expect.any(Array),
    );
    await vi.waitFor(() => expect(mocks.deleteForever).toHaveBeenLastCalledWith("/lib", ["Paper2", "Paper3"]));
  });
});
