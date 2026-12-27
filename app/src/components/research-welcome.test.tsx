// @vitest-environment jsdom
import { atom, createStore } from "jotai";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { createTabGroup, FIXED_SIDE_GROUP_IDS, splitTabGroup } from "@/core/TabGroup";

const mocks = vi.hoisted(() => ({ project: "/first", list: vi.fn(), emit: vi.fn() }));
vi.mock("@/state", () => ({ tabsAtom: atom([]), tabGroupRootAtom: atom(null) }));
vi.mock("@/core/service/Settings", () => ({ Settings: { use: () => [mocks.project] } }));
vi.mock("@/core/research/ResearchWorkspace", () => ({ projectName: (path: string) => path.split("/").at(-1) }));
vi.mock("@/core/research/ResearchSession", () => ({
  listResearchWorkspaces: mocks.list,
  researchFilesVersionAtom: atom(0),
}));
vi.mock("@/core/research/ResearchShell", () => ({ emitResearchEvent: mocks.emit }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/core/Project", () => ({ Project: class Project {} }));
vi.mock("@/core/service/GlobalMenu", () => ({}));
vi.mock("@/core/research/BoardList", () => ({}));
vi.mock("@/core/research/DocumentTab", () => ({}));
vi.mock("@/core/research/InspirationTab", () => ({}));
vi.mock("@/core/research/LibraryTab", () => ({}));
vi.mock("@/core/research/ResearchFolder", () => ({}));
vi.mock("@/core/research/SidePanels", () => ({}));
vi.mock("@/core/research/StageReview", () => ({}));
vi.mock("@/core/research/StageReviewTray", () => ({}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({}));
vi.mock("@/core/TabWorkspace", () => ({}));
vi.mock("@/sub/SettingsWindow", () => ({}));
vi.mock("@/utils/keyDisplay", () => ({}));
vi.mock("@/utils/platform", () => ({ isMac: false }));

import { tabGroupRootAtom } from "@/state";
import { floatingWorkspaceAtom } from "./activity-rail";
import ResearchWelcome from "./research-welcome";

it("keeps the floating rail when only the files panel remains, but docks a real split", () => {
  const store = createStore();
  const files = createTabGroup(["files"], FIXED_SIDE_GROUP_IDS.left);
  expect(store.get(floatingWorkspaceAtom)).toBe(true);
  store.set(tabGroupRootAtom, files);
  expect(store.get(floatingWorkspaceAtom)).toBe(true);
  const main = createTabGroup([], "empty");
  store.set(tabGroupRootAtom, splitTabGroup(main, main.id, files, "left"));
  expect(store.get(floatingWorkspaceAtom)).toBe(true);
  store.set(tabGroupRootAtom, splitTabGroup(main, main.id, createTabGroup(["other"], "other"), "right"));
  expect(store.get(floatingWorkspaceAtom)).toBe(false);
});

it("drops the previous project's boards immediately, before the empty project finishes loading", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  const view = createRoot(container);
  const show = (project: string) => {
    mocks.project = project;
    return act(async () => view.render(<ResearchWelcome />));
  };
  let finish!: () => void;
  mocks.list
    .mockResolvedValueOnce([{ name: "First.prg", relPath: "First.prg", absPath: "/first/First.prg" }])
    .mockReturnValueOnce(
      new Promise((resolve) => {
        finish = () => resolve([]);
      }),
    );
  try {
    await show("/first");
    expect(container.textContent).toContain("First.prg");
    await show("/second");
    expect(container.querySelector(".pg-board-panel h1")?.textContent).toBe("second");
    expect(container.textContent).not.toContain("First.prg");
    await act(async () => finish());
    expect(container.textContent).toContain("welcome.noWorkspaces");
    expect(container.textContent).not.toContain("welcome.recent");
    expect(mocks.emit).not.toHaveBeenCalled();
    const create = [...container.querySelectorAll("button")].find(
      (button) => button.textContent === "welcome.newWorkspace",
    );
    await act(async () => create!.click());
    expect(mocks.emit).toHaveBeenCalledWith("newWorkspace");
    await show("");
    expect(container.textContent).toContain("welcome.chooseFolder");
    expect(mocks.list).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => view.unmount());
    vi.unstubAllGlobals();
  }
});
