// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const write = vi.hoisted(() => vi.fn<(key: string, value: unknown) => Promise<void>>().mockResolvedValue(undefined));
vi.mock("@tauri-apps/plugin-store", () => ({
  LazyStore: class {
    async init() {}
    async entries() {
      return [];
    }
    set = write;
    async save() {}
  },
}));
vi.mock("@/core/Project", () => ({ service: () => (target: unknown) => target }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: { confirm: vi.fn() } }));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@/utils/font", () => ({ camelCaseToDashCase: (key: string) => key }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

import ThemeModeSwitch from "@/components/theme-mode-switch";
import { Settings } from "@/core/service/Settings";
import { Themes } from "@/core/service/Themes";
import { StageStyleManager } from "@/core/service/feedbackService/stageStyle/StageStyleManager";
import { watchThemeSettings } from "./themeTransition";

let unwatch: () => void;
beforeEach(() => {
  Settings.themeMode = "light";
  Settings.theme = Settings.lightTheme = "research-light";
  Settings.darkTheme = "research-dark";
  unwatch = watchThemeSettings();
  write.mockClear();
});
afterEach(() => {
  unwatch();
  vi.unstubAllGlobals();
  delete (document as Partial<Document>).startViewTransition;
});

describe("theme switching", () => {
  it("applies every click immediately without a window snapshot or waiting for an animation", async () => {
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    document.startViewTransition = vi.fn();
    const host = document.createElement("div");
    const view = createRoot(host);
    try {
      await act(async () => view.render(createElement(ThemeModeSwitch)));
      const button = host.querySelector("button")!;
      const measure = vi.spyOn(button, "getBoundingClientRect");
      await act(async () => {
        for (let i = 0; i < 25; i++) {
          button.click();
          const mode = i % 2 ? "light" : "dark";
          expect(Settings.theme).toBe("research-" + mode);
          expect(document.getElementById("pg-theme")?.textContent).toContain("color-scheme: " + mode);
        }
      });
      expect(button.getAttribute("aria-label")).toBe("themeMode.toLight");
      expect(measure).not.toHaveBeenCalled();
      expect(document.startViewTransition).not.toHaveBeenCalled();
      expect(write.mock.calls.filter(([key]) => key === "lightTheme" || key === "darkTheme")).toHaveLength(0);
    } finally {
      await act(async () => view.unmount());
    }
  });

  it("remembers a custom theme without recursively applying it", () => {
    Settings.theme = "light";
    expect(write.mock.calls).toEqual([
      ["theme", "light"],
      ["lightTheme", "light"],
    ]);
    Settings.themeMode = "dark";
    Settings.themeMode = "light";
    expect(Settings.theme).toBe("light");
  });

  it("does not replace an unchanged style when a shortcut reapplies the selected theme", () => {
    const style = document.getElementById("pg-theme")!;
    const previous = style.firstChild;
    Themes.applyThemeById(Settings.theme);
    expect(style.firstChild).toBe(previous);
  });

  it("does not update closed boards or an unmounted app", () => {
    const board = new StageStyleManager();
    const initial = board.currentStyle;
    Settings.themeMode = "dark";
    const dark = board.currentStyle;
    expect(dark).not.toBe(initial);
    board.dispose();
    Settings.themeMode = "light";
    expect(board.currentStyle).toBe(dark);
    unwatch();
    Settings.themeMode = "dark";
    expect(Settings.theme).toBe("research-light");
  });
});
