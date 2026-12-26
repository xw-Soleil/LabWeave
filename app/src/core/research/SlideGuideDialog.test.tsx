// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import SlideGuideDialog from "./SlideGuideDialog";

const mock = vi.hoisted(() => ({ ask: vi.fn(), write: vi.fn(), open: vi.fn() }));
vi.mock("react-i18next", () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock("@/components/overlay-host", () => ({ OverlayHost: {} }));
vi.mock("./ReportModelPicker", () => ({ ReportModelPicker: () => <span>Codex</span> }));
vi.mock("./ReportTask", () => ({ reportErrorText: String }));
vi.mock("./ReportModel", () => ({
  getReportModel: () => ({ backend: "localAgent", agentId: "codex" }),
  reportModelLabel: () => "Codex",
}));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mock.open }));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: { ensureRootRegistered: vi.fn(), getRoot: () => "/project", isInside: () => true },
  notifyResearchFilesChanged: vi.fn(),
}));
vi.mock("./ResearchReport", () => ({
  askReportModel: mock.ask,
  outputDependencies: async () => ({ exists: async (name: string) => name.endsWith(".pptx"), write: mock.write }),
}));
afterEach(() => {
  vi.unstubAllGlobals();
});

it("shows opt-in materials, generates only on request and opens the separately saved Markdown", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const close = vi.fn();
  const click = (label: string) =>
    act(async () => [...document.querySelectorAll("button")].find((b) => b.textContent === label)!.click());
  const slide = { background: "white", notes: "Existing notes", comments: ["Question"], shapes: [], skipped: 0 };
  mock.ask.mockResolvedValue(
    JSON.stringify({
      pages: [
        { page: 1, reading: "See diagram", speech: "Talk", followup: "Q&A", answers: [{ id: 1, answer: "Response" }] },
      ],
    }),
  );
  try {
    await act(async () =>
      root.render(
        <SlideGuideDialog
          path="/project/demo.pptx"
          slides={[slide]}
          images={new Map()}
          urls={new Map()}
          thumbnail={() => null}
          dirty
          onClose={close}
        />,
      ),
    );
    expect(document.body.textContent).toContain("Question");
    expect(mock.ask).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('[role="checkbox"]')!.click());
    expect(document.body.textContent).not.toContain("Existing notes");
    await click("generate");
    expect(mock.ask).toHaveBeenCalledWith(
      { backend: "localAgent", agentId: "codex" },
      expect.not.stringContaining("Existing notes"),
      expect.any(AbortSignal),
      [],
    );
    expect(document.body.textContent).toContain("Response");
    expect(mock.write).not.toHaveBeenCalled();
    await click("save");
    expect(mock.write).toHaveBeenCalledOnce();
    expect(mock.write.mock.calls[0][0]).toBe("/project/demo-逐页讲稿.md");
    await click("open");
    expect(mock.open).toHaveBeenCalledWith("/project/demo-逐页讲稿.md");
    expect(close).toHaveBeenCalledOnce();
  } finally {
    act(() => root.unmount());
  }
});
