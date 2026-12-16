// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BoardList } from "./BoardList";
import { panelChromeContext } from "./SidePanels";

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  open: vi.fn(async () => {}),
  emit: vi.fn(),
  pin: vi.fn(),
}));
vi.mock("@/state", async () => {
  const { atom } = await import("jotai");
  const { Project } = await import("@/core/Project");
  const board = Object.assign(Object.create(Project.prototype), {
    uri: { scheme: "file", fsPath: "/Research/ai4pde.prg" },
  });
  return { activeResourceTabAtom: atom(board), tabsAtom: atom([board]) };
});
vi.mock("@/core/Project", () => ({ Project: class Project {} }));
vi.mock("@/core/service/Settings", () => ({ Settings: { use: () => ["/Research"] } }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: {} }));
vi.mock("./ResearchSession", async () => ({
  researchFilesVersionAtom: (await import("jotai")).atom(0),
  listResearchWorkspaces: mocks.list,
  openResearchWorkspace: mocks.open,
}));
vi.mock("./ResearchShell", () => ({ emitResearchEvent: mocks.emit }));
vi.mock("./ResearchWorkspace", () => ({ projectPathKey: (path: string) => path }));
vi.mock("./SidePanels", async () => ({
  panelChromeContext: (await import("react")).createContext(null),
  setSidePanelPinned: mocks.pin,
}));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.clearAllMocks();
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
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
  await act(async () =>
    root.render(
      <panelChromeContext.Provider value="left">
        <BoardList />
      </panelChromeContext.Provider>,
    ),
  );
}

describe("board list", () => {
  it("shows each board name once, marks the current board and disambiguates nested boards by folder", async () => {
    await renderList(["ai4pde.prg", "notes/ai4pde.prg"]);
    expect(host.querySelector('[aria-current="page"]')?.textContent).toBe("ai4pde");
    expect(host.textContent).not.toContain(".prg");
    expect(host.querySelector("input")).toBeNull();
    expect(mocks.open).not.toHaveBeenCalled();
    const other = host.querySelector<HTMLButtonElement>('button[title="/Research/notes/ai4pde.prg"]')!;
    expect(other.textContent).toContain("notes");
    await act(async () => other.click());
    expect(mocks.open).toHaveBeenCalledWith("/Research/notes/ai4pde.prg");
  });

  it("keeps creation, folder selection and collapse available even in an empty project", async () => {
    await renderList([]);
    expect(host.textContent).toContain("workspace.empty");
    for (const label of ["workspace.new", "workspace.changeFolder", "shell.closeSidePanel"]) {
      host.querySelector<HTMLButtonElement>('button[aria-label^="' + label + '"]')!.click();
    }
    expect(mocks.emit.mock.calls).toEqual([["newWorkspace"], ["chooseFolder"]]);
    expect(mocks.pin).toHaveBeenCalledWith("left", false);
  });

  it("finds boards by parent folder in a long list", async () => {
    await renderList(["notes/draft.prg", ...Array.from({ length: 8 }, (_, index) => index + ".prg")]);
    const input = host.querySelector("input")!;
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "NOTES");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(host.querySelectorAll('button[title$=".prg"]')).toHaveLength(1);
    expect(host.textContent).toContain("draft");
  });
});
