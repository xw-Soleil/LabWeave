// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SlideAssistant from "./SlideAssistant";
import type { DeckShape, DeckSlide } from "./SlideDeck";

const mock = vi.hoisted(() => ({ ask: vi.fn(), apply: vi.fn(), copy: vi.fn() }));
vi.mock("@tauri-apps/plugin-clipboard-manager", () => ({ writeText: mock.copy }));
vi.mock("sonner", () => ({ toast: { success: vi.fn() } }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: "en" } }) }));
vi.mock("./ReportModelPicker", () => ({ ReportModelPicker: () => null }));
vi.mock("./ReportTask", () => ({ reportErrorText: String }));
vi.mock("./ReportModel", () => ({
  getReportModel: () => ({ backend: "localAgent", agentId: "claude", model: "opus" }),
  reportModelLabel: () => "Opus",
}));
vi.mock("./ResearchReport", () => ({ askReportModel: mock.ask }));

let host: HTMLDivElement;
let root: Root;
const shape = {
  kind: "box",
  editId: "123",
  text: { paragraphs: [{ runs: [{ text: "Imported title" }] }] },
} as DeckShape;
const slide: DeckSlide = {
  background: "#fff",
  shapes: [shape, { kind: "picture", alt: "hidden image data" } as DeckShape],
  notes: "Speaker notes",
  notesPart: "ppt/notesSlides/notesSlide1.xml",
  skipped: 0,
};
const button = (name: string) => [...host.querySelectorAll("button")].find((item) => item.textContent === name)!;
const render = (current = slide) =>
  act(async () => root.render(<SlideAssistant slide={current} selected={shape} onApply={mock.apply} />));
const click = (id: string) => act(async () => button(id).click());

beforeEach(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.resetAllMocks();
  mock.ask.mockResolvedValue("AI revision");
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await render();
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

describe("slide assistant", () => {
  it("offers copy instead of applying when an external deck has no notes part", async () => {
    mock.copy.mockResolvedValue(undefined);
    await render({ ...slide, notesPart: undefined });
    await click("notes");
    await click("preview");
    await click("copyNotes");
    expect(mock.copy).toHaveBeenCalledWith("AI revision");
    expect(mock.apply).not.toHaveBeenCalled();
  });
  it("uses current slide text and notes, never silently applies a rewrite and detects changes", async () => {
    await click("text");
    await click("preview");
    const [model, prompt] = mock.ask.mock.calls[0];
    expect(model).toMatchObject({ agentId: "claude", model: "opus" });
    expect(prompt).toContain("Imported title");
    expect(prompt).toContain("Speaker notes");
    expect(prompt).not.toContain("hidden image data");
    expect(mock.apply).not.toHaveBeenCalled();
    await render({ ...slide, notes: "User edit" });
    expect(button("applyText").disabled).toBe(true);
    await click("again");
    await click("applyText");
    expect(mock.apply).toHaveBeenCalledWith("text", "AI revision");
  });

  it("can cancel a request, only applying notes after explicit confirmation", async () => {
    let resolve!: (value: string) => void;
    mock.ask.mockReturnValueOnce(
      new Promise<string>((done) => {
        resolve = done;
      }),
    );
    await click("notes");
    await click("preview");
    await click("cancel");
    expect(mock.ask.mock.calls[0][2].aborted).toBe(true);
    await act(async () => resolve("cancelled"));
    expect(button("applyNotes")).toBeUndefined();
    await click("preview");
    await click("applyNotes");
    expect(mock.apply).toHaveBeenCalledWith("notes", "AI revision");
  });
});
