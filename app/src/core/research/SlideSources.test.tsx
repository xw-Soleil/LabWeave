// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SlideSources, { copySlideSources } from "./SlideSources";

const mocks = vi.hoisted(() => ({
  read: vi.fn(),
  write: vi.fn(),
  lstat: vi.fn(),
  follow: vi.fn(),
  error: vi.fn(),
  symlink: "",
}));
vi.mock("@tauri-apps/plugin-fs", () => ({ lstat: mocks.lstat, readTextFile: mocks.read, writeFile: mocks.write }));
vi.mock("@/core/service/Settings", async () => {
  const { z } = await import("zod");
  return {
    Settings: { literatureLibraryPath: "/Papers" },
    settingsSchema: { shape: { aiLocalAgent: z.literal("codex").default("codex") } },
  };
});
vi.mock("./ResearchFolder", async () => ({
  ResearchFolder: { getRoot: () => "/Research", ensureRootRegistered: async () => {} },
  isHiddenResearchName: (await import("./ResearchShell")).isHiddenResearchName,
}));
vi.mock("./ReportLinks", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ReportLinks")>()),
  followReportLink: mocks.follow,
}));
vi.mock("./ReportModel", () => ({ reportModelLabel: (model: { model: string }) => model.model }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));
vi.mock("react-i18next", () => ({
  useTranslation: () => ({ t: (key: string, options?: { count?: number }) => key + (options?.count ?? "") }),
}));

const file = "/Research/汇报/组会/汇报-3.pptx";
const board = { id: "S1", label: "Result", path: "board.prg#card-3" };
const paper = {
  id: "S2",
  label: "Reference",
  path: "Study/paper.pdf#page=4",
  link: "rwb://open?library=1&path=Study/paper.pdf&page=4&annotation=annotation-1",
};
const manifest = {
  project: "Research",
  model: { backend: "localAgent", agentId: "codex", model: "sample-model" },
  strategy: "guided",
  used: [board, paper],
  unused: [{ id: "S3", label: "Personal note", path: "笔记.md" }],
};
let host: HTMLDivElement;
let root: Root;
it("carries checked sources to an edited sibling, excluding the absolute project root", async () => {
  await copySlideSources(file, "/Research/汇报/组会/汇报-4.pptx");
  expect(mocks.write).toHaveBeenCalledWith("/Research/汇报/组会/来源-4.json", expect.anything(), { createNew: true });
  expect(JSON.parse(new TextDecoder().decode(mocks.write.mock.calls[0][1]))).toEqual({
    ...manifest,
    editedFrom: "汇报-3.pptx",
  });
  await copySlideSources(file, "/Research/其他/汇报-5.pptx");
  expect(mocks.write).toHaveBeenCalledOnce();
});
beforeEach(() => {
  vi.resetAllMocks();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  mocks.symlink = "";
  mocks.read.mockResolvedValue(JSON.stringify(manifest));
  mocks.lstat.mockImplementation(async (path: string) => {
    const isFile = /\.(pptx|json|prg|pdf|md)$/.test(path);
    return { isSymlink: path === mocks.symlink, isFile, isDirectory: !isFile, size: 512 };
  });
  host = document.createElement("div");
  root = createRoot(host);
});
afterEach(() => {
  act(() => root.unmount());
  vi.unstubAllGlobals();
});
const render = async (path = file, notes = "出处：[S1] Result；[S1] Result；[S6] Missing") => {
  await act(async () =>
    root.render(<SlideSources path={path} slide={{ background: "", shapes: [], notes, skipped: 0 }} />),
  );
};

describe("slide sources", () => {
  it("shows the PPT Master version and keeps it for edited decks", async () => {
    mocks.read.mockResolvedValue(
      JSON.stringify({ ...manifest, strategy: undefined, engine: "ppt-master", version: "7.3.0" }),
    );
    await render(file, "来源 [S1] 和 S2");
    expect(host.textContent).toContain("PPT Master v7.3.0");
    expect(host.textContent).toContain("current2");
    await copySlideSources(file, "/Research/汇报/组会/汇报-4.pptx");
    expect(JSON.parse(new TextDecoder().decode(mocks.write.mock.calls[0][1]))).toMatchObject({
      engine: "ppt-master",
      version: "7.3.0",
    });
  });
  it("uses the matching version, deduplicates references and updates them when changing pages", async () => {
    await render();
    expect(mocks.read).toHaveBeenCalledWith("/Research/汇报/组会/来源-3.json");
    expect(host.textContent).toContain("sample-model");
    expect(host.textContent).toContain("stageReview.strategies.guided");
    expect(host.textContent).toContain("current1");
    expect(host.textContent).toContain("unmatched1");
    expect(host.textContent).toContain("unused1");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(mocks.follow).toHaveBeenCalledWith("rwb://open?project=Research&path=board.prg&target=card-3");
    await render(file, "出处：[S2] Reference");
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(host.querySelector("button")?.textContent).toContain("Reference");
    await act(async () => host.querySelector<HTMLButtonElement>("button")!.click());
    expect(mocks.lstat).toHaveBeenCalledWith("/Papers/Study/paper.pdf");
    expect(mocks.follow).toHaveBeenCalledWith(
      "rwb://open?library=1&path=Study%2Fpaper.pdf&page=4&annotation=annotation-1",
    );
  });
  it("does not associate external revisions or unnumbered originals with another version", async () => {
    await render("/Research/汇报/组会/老师的修改.pptx");
    expect(host.textContent).toContain("missing");
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockRejectedValue(new Error("not found"));
    await render("/Research/汇报/组会/汇报.pptx");
    expect(mocks.read).toHaveBeenCalledWith("/Research/汇报/组会/来源.json");
    expect(mocks.read).toHaveBeenCalledOnce();
    expect(host.textContent).toContain("missing");
  });
  it("blocks linked files, project mismatches and duplicate IDs", async () => {
    mocks.symlink = "/Research/汇报/组会/来源-3.json";
    await render();
    expect(mocks.read).not.toHaveBeenCalled();
    mocks.read.mockResolvedValueOnce(JSON.stringify({ ...manifest, project: "Elsewhere" }));
    await render("/Research/汇报.pptx");
    expect(host.textContent).toContain("missing");
    mocks.read.mockResolvedValueOnce(JSON.stringify({ ...manifest, used: [board, board] }));
    await render("/Research/汇报-2.pptx");
    expect(host.textContent).toContain("missing");
  });
  it("never executes arbitrary links or opens outside a checked directory", async () => {
    const used = [
      board,
      { ...paper, link: "https://example.com" },
      { ...paper, id: "S3", path: "../escape.pdf", link: undefined },
      { ...paper, id: "S4", path: "C:\\other\\file.pdf", link: undefined },
      { ...paper, id: "S5", link: "rwb://open?project=Elsewhere&path=Study/paper.pdf&page=4" },
    ];
    mocks.read.mockResolvedValue(JSON.stringify({ used }));
    mocks.symlink = "/Research/board.prg";
    await render();
    expect(host.querySelectorAll("button:disabled")).toHaveLength(4);
    await act(async () => host.querySelectorAll("button").forEach((button) => button.click()));
    expect(mocks.error).toHaveBeenCalledOnce();
    expect(mocks.follow).not.toHaveBeenCalled();
  });
});
