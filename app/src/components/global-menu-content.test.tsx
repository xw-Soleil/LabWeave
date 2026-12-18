// @vitest-environment jsdom
import { act, useEffect } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import GlobalMenuContent from "./global-menu-content";

const ui = vi.hoisted(() => ({ mac: false, ready: true, open: vi.fn() }));
vi.mock("@/utils/platform", () => ({
  get isMac() {
    return ui.mac;
  },
}));
vi.mock("@/core/Project", () => ({ Project: class {} }));
vi.mock("@/core/research/ResearchFolder", () => ({ ResearchFolder: {} }));
vi.mock("@/core/service/GlobalMenu", () => ({ onOpenFile: vi.fn() }));
vi.mock("@/core/service/dataFileService/RecentFileManager", () => ({ RecentFileManager: {} }));
vi.mock("@/core/service/Settings", () => ({ Settings: { use: () => [false] } }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({
  SoundService: { play: new Proxy({}, { get: () => () => {} }) },
}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({
  KeyBindsUI: { getUIKeyBind: (id: string) => ({ onPress: () => ui.open(id) }) },
}));
vi.mock("@/core/service/controlService/shortcutKeysEngine/shortcutKeysRegister", () => ({ allKeyBinds: [] }));
vi.mock("@/state", async () => ({ activeResourceTabAtom: (await import("jotai")).atom(undefined) }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./native-macos-menu", () => ({
  nativeMacosMenuIds: new Set(["file", "view", "settings", "about"]),
  default: ({ onReady }: { onReady: (ready: boolean) => void }) => {
    useEffect(() => onReady(ui.ready), [onReady]);
    return null;
  },
}));

let root: Root;
let host: HTMLDivElement;
beforeEach(() => {
  ui.mac = false;
  ui.ready = true;
  ui.open.mockClear();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("desktop main menu", () => {
  it("exposes one button with File and View submenus, plus direct Settings and About actions", async () => {
    await act(async () => root.render(<GlobalMenuContent />));
    expect(host.querySelectorAll("button")).toHaveLength(1);
    const button = host.querySelector("button")!;
    expect(button.getAttribute("aria-label")).toBe("research:menu.title");
    await act(async () => {
      button.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    const menuLabels = (slot: string) =>
      [...document.querySelectorAll(`[data-slot="${slot}"]`)].map((item) => item.textContent);
    expect(menuLabels("menubar-sub-trigger")).toEqual([
      "research:menu.items.file.title",
      "research:menu.items.view.title",
    ]);
    expect(menuLabels("menubar-item")).toEqual([
      "research:menu.items.clickAppMenuSettingsButton.title",
      "research:menu.items.openAboutWindow.title",
    ]);
    await act(async () => document.querySelector<HTMLElement>('[data-slot="menubar-item"]')!.click());
    expect(ui.open).toHaveBeenCalledWith("clickAppMenuSettingsButton");
  });

  it.each([true, false])("only hides the fallback when the native menu is ready (%s)", async (ready) => {
    ui.mac = true;
    ui.ready = ready;
    await act(async () => root.render(<GlobalMenuContent />));
    expect(host.querySelectorAll("button")).toHaveLength(ready ? 0 : 1);
  });
});
