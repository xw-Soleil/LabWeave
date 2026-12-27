// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getDefaultStore, atom } from "jotai";
import { URI } from "vscode-uri";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  authorize: vi.fn(),
  switchProject: vi.fn(),
  openDocument: vi.fn(),
  scan: vi.fn(),
  exists: vi.fn(),
  toast: vi.fn(),
  drop: vi.fn(),
  update: vi.fn(),
  confirm: vi.fn(),
  load: vi.fn(),
  rename: vi.fn(),
  pin: vi.fn(),
  project: "/current",
  platform: { mac: false },
}));
vi.mock("@/state", () => ({ store: getDefaultStore(), tabsAtom: atom([]), activeResourceTabAtom: atom(undefined) }));
vi.mock("@/core/service/Settings", () => ({ Settings: { use: () => [mocks.project] } }));
vi.mock("@/core/Project", () => ({ Project: class Project {} }));
vi.mock("@/core/research/DocumentTab", () => ({
  DocumentTab: class DocumentTab {
    uri = URI.file("/other/a.md");
  },
  openDocumentFile: mocks.openDocument,
  documentKindOf: (path: string) => (/\.(md|pdf|pptx)$/i.test(path) ? "document" : null),
  documentError: String,
}));
vi.mock("@/core/research/ResearchFolder", () => ({
  RESEARCH_FILES_CHANGED_EVENT: "research:files-changed",
  ResearchFolder: {
    getRoot: () => mocks.project,
    scan: mocks.scan,
    isInside: (path: string) => path.startsWith("/current"),
    toRelative: (path: string) => path.replace(/^\/current\/?/, ""),
  },
}));
vi.mock("@/core/research/ResearchWorkspace", () => ({
  researchWorkspaceAtom: atom({
    workspaces: [{ name: "My workspace", projects: [{ path: "/current" }, { path: "/other" }] }],
  }),
  activeResearchWorkspace: (data: { workspaces: unknown[] }) => data.workspaces[0],
  loadResearchWorkspace: mocks.load,
  authorizeResearchProject: mocks.authorize,
  readResearchDirectory: mocks.read,
  requestResearchProject: mocks.switchProject,
  updateResearchWorkspace: mocks.update,
  projectPathKey: (path: string) => path.replaceAll("\\", "/").toLowerCase(),
  projectName: (path: string) => path.split("/").at(-1),
  researchWorkspaceError: String,
}));
vi.mock("@/core/research/ResearchRename", () => ({ renameResearchFile: mocks.rename }));
vi.mock("@/utils/platform", () => ({
  get isMac() {
    return mocks.platform.mac;
  },
}));
vi.mock("@/core/research/ResearchTrash", () => ({
  restoreLastResearchFile: vi.fn(),
  promptTrashResearchFile: vi.fn(),
}));
vi.mock("@/core/research/ResearchDrop", () => ({ dropFilesAtClientPoint: mocks.drop }));
vi.mock("@/core/research/SidePanels", async () => {
  const { createContext } = await import("react");
  // 默认不在侧栏里；要测侧栏里的收起按钮时，用 Provider 包一层
  return { hidePeekForDrag: vi.fn(), setSidePanelPinned: mocks.pin, panelChromeContext: createContext(null) };
});
vi.mock("@/core/subWindowOpen", () => ({ createSubWindow: vi.fn() }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: {} }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { confirm: mocks.confirm, input: vi.fn() } }));
vi.mock("@tauri-apps/plugin-fs", () => ({ exists: mocks.exists }));
vi.mock("@tauri-apps/plugin-shell", () => ({ open: vi.fn() }));
vi.mock("sonner", () => ({ toast: { error: mocks.toast } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, args?: { name: string }) => (args?.name ? `${key}:${args.name}` : key) }),
}));
import { store, tabsAtom } from "@/state";
import { DocumentTab } from "@/core/research/DocumentTab";
import { panelChromeContext } from "@/core/research/SidePanels";
import { createSubWindow } from "@/core/subWindowOpen";
import FileManagerWindow from "./FileManagerWindow";

let root: Root;
let container: HTMLDivElement;
beforeEach(async () => {
  vi.clearAllMocks();
  mocks.project = "/current";
  mocks.load.mockResolvedValue(undefined);
  mocks.exists.mockResolvedValue(true);
  mocks.authorize.mockResolvedValue(undefined);
  mocks.switchProject.mockResolvedValue(true);
  mocks.openDocument.mockResolvedValue(undefined);
  mocks.drop.mockResolvedValue(undefined);
  mocks.update.mockResolvedValue(undefined);
  mocks.rename.mockImplementation(async (path: string, name: string) => path.replace(/[^/]+$/, name));
  mocks.platform.mac = false;
  mocks.scan.mockResolvedValue({
    entries: [{ absPath: "/current/match.md", relPath: "match.md", name: "match.md", kind: "markdown" }],
    truncated: false,
    unreadableDirs: [],
  });
  mocks.read.mockImplementation(async (_root: string, path: string) =>
    path === "/other"
      ? [
          { absPath: "/other/sub", relPath: "sub", name: "sub", directory: true, kind: "other" },
          ...["a.md", "a.pdf", "a.prg", "a.docx"].map((name) => ({
            absPath: `/other/${name}`,
            relPath: name,
            name,
            directory: false,
            kind: name.endsWith("prg")
              ? "workspace"
              : name.endsWith("pdf")
                ? "pdf"
                : name.endsWith("md")
                  ? "markdown"
                  : "other",
          })),
        ]
      : [],
  );
  store.set(tabsAtom, []);
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  // jsdom 没有 CSS.escape；测试里的路径不含要转义的字符
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  await act(async () => root.render(<FileManagerWindow />));
});
afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
});
const button = (label: string) => container.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`)!;
const row = (name: string) =>
  [...container.querySelectorAll<HTMLElement>('[role="button"]')].find((row) =>
    row.title.startsWith(`/other/${name}\n`),
  )!;
async function expandOther() {
  await act(async () => button("projectTree.expand:other").click());
}

async function removeFromMenu(name: string) {
  await act(async () =>
    button(`projectTree.actions:${name}`).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true })),
  );
  const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
    (item) => item.textContent === "projectTree.remove",
  )!;
  expect(remove).toBeDefined();
  await act(async () => remove.click());
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  act(async () => {
    target.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
const renameBox = () => container.querySelector<HTMLInputElement>('input[aria-label="rename.title"]');
/** 按改名的键，等输入框出来：改名前要先确认能不能改这个项目，是异步的，机器忙时会晚一拍 */
async function beginRename(name: string, key = "F2") {
  await press(row(name), key);
  await vi.waitFor(() => expect(renameBox()).not.toBeNull());
}
/** React 不认直接赋的 value，要走原生的 setter 再发 input 事件 */
function type(input: HTMLInputElement, value: string) {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

describe("workspace menu", () => {
  async function openMenu() {
    const trigger = container.querySelector<HTMLButtonElement>('button[title="projectTree.workspaceHint"]')!;
    expect(trigger.textContent).toBe("My workspace");
    expect(trigger.querySelector("svg")).not.toBeNull();
    expect(button("files.create.menu")).toBeNull();
    await press(trigger, "Enter");
    return document.querySelector<HTMLElement>('[role="menu"]')!;
  }

  it("puts creation, project management and recovery together and identifies the creation target", async () => {
    const menu = await openMenu();
    const group = menu.querySelector('[role="group"][aria-label="files.create.menu"]');
    expect(group?.querySelector('[data-slot="dropdown-menu-label"]')?.textContent).toBe("current");
    expect([...menu.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)).toEqual([
      "files.create.note.newTitle",
      "files.newWorkspace",
      "files.create.folder.newTitle",
      "projectTree.add",
      "projectTree.create",
      "projectTree.rename",
      "files.refresh",
      "fileMenu.restoreLast",
    ]);
  });

  it("keeps project creation available without a current directory and avoids file actions", async () => {
    mocks.project = "";
    await act(async () => root.render(<FileManagerWindow />));
    const menu = await openMenu();
    expect(menu.querySelector('[aria-label="files.create.menu"]')).toBeNull();
    expect(menu.textContent).toContain("projectTree.add");
    expect(menu.textContent).toContain("projectTree.create");
    expect(menu.querySelector('[role="menuitem"][aria-disabled="true"]')?.textContent).toBe("fileMenu.restoreLast");
  });
});

describe("renaming in place", () => {
  it("turns the name into a text box on F2 with the part before the extension selected, and renames on Enter", async () => {
    await expandOther();
    await beginRename("a.pdf");
    // 先切到文件所在的项目，再在原位改
    expect(mocks.switchProject).toHaveBeenCalledWith("/other");
    const input = renameBox()!;
    expect(input.value).toBe("a.pdf");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 1]);
    type(input, "paper.pdf");
    await press(input, "Enter");
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith("/other/a.pdf", "paper.pdf");
    expect(renameBox()).toBeNull();
    // 回车只是确认改名，不顺带打开文件
    expect(mocks.openDocument).not.toHaveBeenCalled();
  });

  it("opens on Enter outside macOS; on macOS Enter renames and Command-Down opens", async () => {
    await expandOther();
    await press(row("a.md"), "Enter");
    await vi.waitFor(() => expect(mocks.openDocument).toHaveBeenCalledWith("/other/a.md"));
    expect(renameBox()).toBeNull();

    mocks.openDocument.mockClear();
    mocks.platform.mac = true;
    await beginRename("a.md", "Enter");
    expect(renameBox()!.value).toBe("a.md");
    expect(mocks.openDocument).not.toHaveBeenCalled();
    await press(renameBox()!, "Escape");
    await press(row("a.md"), "ArrowDown", { metaKey: true });
    await vi.waitFor(() => expect(mocks.openDocument).toHaveBeenCalledWith("/other/a.md"));
  });

  it("keeps the old name on Escape, on an unchanged or empty name, and commits when focus leaves", async () => {
    await expandOther();
    await beginRename("a.md");
    type(renameBox()!, "other.md");
    await press(renameBox()!, "Escape");
    expect(renameBox()).toBeNull();
    for (const value of ["a.md", "  "]) {
      await beginRename("a.md");
      type(renameBox()!, value);
      await press(renameBox()!, "Enter");
    }
    expect(mocks.rename).not.toHaveBeenCalled();

    await beginRename("a.md");
    type(renameBox()!, "notes.md");
    await act(async () => renameBox()!.blur());
    expect(mocks.rename).toHaveBeenCalledExactlyOnceWith("/other/a.md", "notes.md");
  });

  it("shows a board without .prg, does not treat Enter while picking a pinyin candidate as confirm, and reports failures", async () => {
    await expandOther();
    await beginRename("a.prg");
    const input = renameBox()!;
    expect(input.value).toBe("a");
    type(input, "板");
    await press(input, "Enter", { isComposing: true });
    expect(renameBox()).not.toBeNull();
    mocks.rename.mockRejectedValueOnce(new Error("exists"));
    await press(input, "Enter");
    expect(mocks.rename).toHaveBeenCalledWith("/other/a.prg", "板");
    await vi.waitFor(() => expect(mocks.toast).toHaveBeenCalled());
  });

  it("does not start renaming when switching to the file's project is cancelled", async () => {
    mocks.switchProject.mockResolvedValue(false);
    await expandOther();
    await press(row("a.pdf"), "F2");
    expect(renameBox()).toBeNull();
  });
});

describe("workspace file tree", () => {
  it("confirms removal, respects cancellation and only removes the project from the list", async () => {
    mocks.confirm.mockResolvedValueOnce(false).mockResolvedValue(true);
    await removeFromMenu("other");
    expect(mocks.update).not.toHaveBeenCalled();
    await removeFromMenu("other");
    expect(mocks.switchProject).toHaveBeenCalledExactlyOnceWith("", undefined, "/other");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("does not remove the current project when closing unsaved tabs is cancelled", async () => {
    mocks.confirm.mockResolvedValue(true);
    mocks.switchProject.mockResolvedValueOnce(false);
    await removeFromMenu("current");
    expect(mocks.switchProject).toHaveBeenCalledWith("", undefined, "/current");
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("preserves pointer dragging to the canvas and routes dragged boards through project switching", async () => {
    await expandOther();
    const pointer = (type: string, x: number) => {
      const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x, clientY: 20 });
      Object.defineProperty(event, "pointerId", { value: 1 });
      return event;
    };
    for (const name of ["a.md", "a.prg"]) {
      const element = row(name);
      element.setPointerCapture = vi.fn();
      await act(async () => element.dispatchEvent(pointer("pointerdown", 1)));
      await act(async () => window.dispatchEvent(pointer("pointermove", 400)));
      await act(async () => window.dispatchEvent(pointer("pointerup", 400)));
    }
    expect(mocks.drop).toHaveBeenCalledExactlyOnceWith(["/other/a.md"], 400, 20);
    expect(mocks.switchProject).toHaveBeenCalledWith("/other", "/other/a.prg");
  });
  it("does not scan or read collapsed projects; expands one level and only reads a subfolder when requested", async () => {
    expect(mocks.read).not.toHaveBeenCalled();
    expect(mocks.scan).not.toHaveBeenCalled();
    await expandOther();
    expect(mocks.read).toHaveBeenCalledExactlyOnceWith("/other", "/other");
    expect(mocks.switchProject).not.toHaveBeenCalled();
    await act(async () => button("projectTree.expand:sub").click());
    expect(mocks.read).toHaveBeenLastCalledWith("/other", "/other/sub");
    await expandOther();
    expect(row("a.md")).toBeUndefined();
  });

  it("opens Markdown/PDF/other files without switching, switches before opening a board, and marks open documents", async () => {
    await act(async () => store.set(tabsAtom, [new DocumentTab("/other/a.md", "markdown")]));
    await expandOther();
    expect(row("a.md").querySelector('[title="files.opened"]')).not.toBeNull();
    await act(async () => row("a.prg").click());
    expect(mocks.switchProject).not.toHaveBeenCalled();
    for (const name of ["a.md", "a.pdf", "a.docx"])
      await act(async () => row(name).dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(mocks.openDocument.mock.calls.map(([path]) => path)).toEqual([
      "/other/a.md",
      "/other/a.pdf",
      "/other/a.docx",
    ]);
    expect(mocks.switchProject).not.toHaveBeenCalled();
    await act(async () => row("a.prg").dispatchEvent(new MouseEvent("dblclick", { bubbles: true })));
    expect(mocks.switchProject).toHaveBeenCalledExactlyOnceWith("/other", "/other/a.prg");
    await act(async () => container.querySelector<HTMLButtonElement>('button[title="/other"]')!.click());
    expect(mocks.switchProject).toHaveBeenLastCalledWith("/other");
  });

  it("reports unavailable folders in the row without repeated error toasts", async () => {
    mocks.read.mockRejectedValue(new Error("unplugged"));
    await expandOther();
    expect(container.querySelector('[role="status"]')?.textContent).toBe("projectTree.missing");
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(mocks.toast).not.toHaveBeenCalled();
    expect(button("projectTree.actions:other")).not.toBeNull();
  });

  it("renders a large directory in batches without rereading it or dropping the remaining files", async () => {
    mocks.read.mockResolvedValue(
      Array.from({ length: 450 }, (_, index) => ({
        absPath: `/other/${index}.md`,
        relPath: `${index}.md`,
        name: `${index}.md`,
        directory: false,
        kind: "markdown",
      })),
    );
    await expandOther();
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(200);
    const more = () =>
      [...container.querySelectorAll<HTMLButtonElement>("button")].find(
        (button) => button.textContent === "projectTree.showMore",
      )!;
    await act(async () => more().click());
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(400);
    await act(async () => more().click());
    expect(container.querySelectorAll('[role="button"]')).toHaveLength(450);
    expect(mocks.read).toHaveBeenCalledOnce();
  });

  it("searches only the current project's existing scan and restores the tree when cleared", async () => {
    const input = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "match");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(mocks.scan).toHaveBeenCalledOnce();
    expect(mocks.read).not.toHaveBeenCalled();
    expect(container.textContent).toContain("match.md");
    await act(async () => button("files.clearSearch").click());
    expect(button("projectTree.expand:other")).not.toBeNull();
  });

  it("keeps a workspace load failure visible while the current-project search succeeds", async () => {
    mocks.load.mockRejectedValueOnce(new Error("workspaceCorrupt"));
    await act(async () => window.dispatchEvent(new Event("focus")));
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    const input = container.querySelector("input")!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "match");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(container.textContent).toContain("match.md");
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
  });

  it("keeps expanded folders and the context menu open on right-click and refresh, while collapse-all and reveal still work", async () => {
    mocks.read.mockImplementation(async (_root: string, path: string) => {
      if (path === "/other") {
        return [
          { absPath: "/other/sub", relPath: "sub", name: "sub", directory: true, kind: "other" },
          { absPath: "/other/a.md", relPath: "a.md", name: "a.md", directory: false, kind: "markdown" },
        ];
      }
      if (path === "/other/sub") {
        return [
          {
            absPath: "/other/sub/nested.md",
            relPath: "sub/nested.md",
            name: "nested.md",
            directory: false,
            kind: "markdown",
          },
        ];
      }
      return [];
    });
    HTMLElement.prototype.scrollIntoView = vi.fn();
    await act(async () =>
      container.querySelector<HTMLButtonElement>('button[aria-label="files.clearSearch"]')?.click(),
    );

    await expandOther();
    await act(async () => button("projectTree.expand:sub").click());
    expect(row("sub/nested.md")).toBeDefined();
    expect(button("projectTree.expand:sub").getAttribute("aria-expanded")).toBe("true");

    const later = Date.now() + 5000;
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(later);
    try {
      await act(async () => {
        row("sub/nested.md").dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 30, clientY: 30 }),
        );
      });
      const fileMenu = document.querySelector<HTMLElement>('[role="menu"]');
      expect(fileMenu).not.toBeNull();

      // 鼠标移进挂在 Portal 里的菜单，或者窗口重新拿到焦点触发刷新，子文件夹和菜单都不能丢
      await act(async () => {
        fileMenu!.dispatchEvent(
          new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.documentElement }),
        );
        window.dispatchEvent(new Event("focus"));
      });
      expect(button("projectTree.expand:sub").getAttribute("aria-expanded")).toBe("true");
      expect(row("sub/nested.md")).toBeDefined();
      expect(document.querySelector('[role="menu"]')).toBe(fileMenu);

      await press(fileMenu!, "Escape");

      const folderTrigger = container.querySelector<HTMLElement>('[data-file-key="/other/sub"]')!;
      await act(async () => {
        folderTrigger.dispatchEvent(
          new MouseEvent("contextmenu", { bubbles: true, button: 2, clientX: 30, clientY: 30 }),
        );
      });
      const folderMenu = document.querySelector<HTMLElement>('[role="menu"]');
      expect(folderMenu).not.toBeNull();
      await act(async () => {
        folderMenu!.dispatchEvent(
          new MouseEvent("pointerover", { bubbles: true, relatedTarget: document.documentElement }),
        );
        window.dispatchEvent(new Event("focus"));
      });
      expect(button("projectTree.expand:sub").getAttribute("aria-expanded")).toBe("true");
      expect(row("sub/nested.md")).toBeDefined();
      expect(document.querySelector('[role="menu"]')).toBe(folderMenu);

      await press(folderMenu!, "Escape");
    } finally {
      nowSpy.mockRestore();
    }

    await act(async () => button("files.collapseAll").click());
    expect(button("projectTree.expand:other").getAttribute("aria-expanded")).toBe("false");
    expect(row("sub/nested.md")).toBeUndefined();

    vi.mocked(createSubWindow).mockReturnValueOnce({ id: "files-tab" } as never);
    await act(async () => FileManagerWindow.reveal("/other/sub/nested.md"));
    await vi.waitFor(() => expect(row("sub/nested.md")).toBeDefined());
    expect(button("projectTree.expand:other").getAttribute("aria-expanded")).toBe("true");
    expect(button("projectTree.expand:sub").getAttribute("aria-expanded")).toBe("true");
  });

  it("shows a collapse button only inside a side panel, and collapses that side", async () => {
    expect(button("shell.closeSidePanel")).toBeNull();

    await act(async () =>
      root.render(
        <panelChromeContext.Provider value="left">
          <FileManagerWindow />
        </panelChromeContext.Provider>,
      ),
    );
    await act(async () => button("shell.closeSidePanel").click());
    expect(mocks.pin).toHaveBeenCalledWith("left", false);
  });
});
