// @vitest-environment jsdom
import type { Project } from "@/core/Project";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StageReviewTray } from "./StageReviewTray";

const ui = vi.hoisted(() => ({
  project: {} as Project,
  choose: vi.fn(),
  error: vi.fn(),
  report: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: ui.choose }));
vi.mock("sonner", () => ({ toast: { error: ui.error } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("./ReportModelPicker", () => ({ ReportModelPicker: () => <button>Model</button> }));
vi.mock("./NodeRecord", () => ({ NODE_RECORD_CHANGED_EVENT: "recordChanged" }));
vi.mock("./NodeRecordText", () => ({ recordErrorText: vi.fn() }));
vi.mock("./ProjectRecord", () => ({ NODE_TYPES: ["meeting"], isNode: () => false }));
vi.mock("./ReportLinks", () => ({}));
vi.mock("./ReviewGroups", () => ({ ReviewGroups: () => null }));
vi.mock("./SnapshotDiff", () => ({ sinceLastLive: () => undefined }));
vi.mock("./StageReport", () => ({ freezeAndReport: ui.report }));
vi.mock("./ReportTask", async () => ({ reportTaskAtom: (await import("jotai")).atom(null) }));
vi.mock("./StageReview", async () => ({
  stageReviewAtom: (await import("jotai")).atom({
    project: ui.project,
    board: "board.prg",
    note: "Talk about the experiment",
    type: "meeting",
    records: [],
    others: [],
    dropped: new Set(),
  }),
  leaveStageReview: vi.fn(),
}));

let host: HTMLDivElement;
let root: Root;
const render = () => act(async () => root.render(<StageReviewTray project={ui.project} right="0" />));
const button = (name: string) =>
  [...host.querySelectorAll("button")].find((el) => el.textContent === name || el.getAttribute("aria-label") === name)!;
const click = (name: string) => act(async () => button(name).click());
const preferences = () => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="stageReview.preferences"]')!;
const strategy = () => host.querySelector<HTMLSelectElement>('select[aria-label="stageReview.strategy"]');
const reopen = async () => {
  await act(async () => root.render(null));
  await render();
};

describe("StageReviewTray report options", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    const values = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: values.set.bind(values),
    });
    host = document.createElement("div");
    root = createRoot(host);
  });
  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
  });

  it("defaults to PPT Master, remembers habits but never a previous meeting's file", async () => {
    await render();
    expect(button("stageReview.master").getAttribute("aria-pressed")).toBe("true");
    expect(host.textContent).toContain("stageReview.masterHint");
    expect(strategy()).toBeNull();
    expect(preferences().closest("details")?.open).toBe(false);
    expect(preferences().value).toBe("stageReview.preferenceDefaults");
    const habits = "沿用上次风格\n突出对照组";
    await act(async () => {
      host.querySelector("summary")!.click();
      const input = preferences();
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, habits);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    const path = "C:\\Reports\\上周.PPTX";
    ui.choose.mockResolvedValueOnce(path);
    await click("stageReview.reference");
    expect(ui.choose).toHaveBeenCalledWith(
      expect.objectContaining({
        multiple: false,
        directory: false,
        filters: [{ name: "PowerPoint", extensions: ["pptx"] }],
      }),
    );
    expect(button("上周.PPTX").title).toBe(path);
    await act(async () => host.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
    await click("stageReview.prepare");
    expect(ui.report).toHaveBeenCalledExactlyOnceWith([], "auto", true, { preferences: habits, reference: path });
    await reopen();
    expect(preferences().value).toBe(habits);
    expect(button("stageReview.reference")).toBeDefined();
    await click("stageReview.summarize");
    expect(ui.report).toHaveBeenLastCalledWith([], "auto", false, { preferences: habits });
  });

  it("keeps the selected model when switching, and sends only the existing quick options", async () => {
    await render();
    const model = button("Model");
    expect(model).toBeDefined();
    ui.choose.mockResolvedValueOnce("/tmp/last.pptx");
    await click("stageReview.reference");
    await click("stageReview.quick");
    expect(button("Model")).toBe(model);
    expect(host.textContent).not.toContain("stageReview.masterHint");
    expect(preferences()).toBeNull();
    const select = strategy()!;
    expect([...select.options].map((option) => option.value)).toEqual(["auto", "guided", "creative", "template"]);
    await act(async () => {
      select.value = "creative";
      select.dispatchEvent(new Event("change", { bubbles: true }));
    });
    expect(host.textContent).toContain("stageReview.strategyHints.creative");
    await click("stageReview.summarize");
    expect(ui.report).toHaveBeenCalledExactlyOnceWith([], "creative", false);
    await reopen();
    expect(button("stageReview.quick").getAttribute("aria-pressed")).toBe("true");
    await click("stageReview.master");
    await reopen();
    expect(button("stageReview.master").getAttribute("aria-pressed")).toBe("true");
  });

  it("keeps edits usable and shows a notice when local storage is unavailable", async () => {
    vi.stubGlobal("localStorage", undefined);
    await render();
    expect(host.querySelector('[role="status"]')?.textContent).toBe("stageReview.rememberFailed");
    await click("stageReview.quick");
    await click("stageReview.summarize");
    expect(ui.report).toHaveBeenCalledExactlyOnceWith([], "auto", false);
  });

  it("preserves the reference on cancel, rejects non-PPTX files, and clears it on request", async () => {
    await render();
    ui.choose
      .mockResolvedValueOnce("/reports/example.pptx")
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce("/bad.pdf");
    await click("stageReview.reference");
    await click("example.pptx");
    expect(ui.error).not.toHaveBeenCalled();
    await click("example.pptx");
    expect(ui.error).toHaveBeenCalledWith("stageReview.referenceError");
    expect(button("example.pptx")).toBeDefined();
    await click("stageReview.clearReference");
    expect(button("example.pptx")).toBeUndefined();
    await click("stageReview.summarize");
    expect(ui.report).toHaveBeenCalledExactlyOnceWith([], "auto", false, {
      preferences: "stageReview.preferenceDefaults",
    });
  });
});
