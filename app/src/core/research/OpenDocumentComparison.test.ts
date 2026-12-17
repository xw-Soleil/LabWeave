import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";
import { documentComparisonAtom, documentRedesignAtom } from "./DocumentLayoutPreview";
import { openDocumentComparison } from "./OpenDocumentComparison";

const mocks = vi.hoisted(() => ({
  layout: "",
  library: "",
  initialPage: undefined as number | undefined,
  lastPosition: vi.fn(),
  settings: { literatureLibraryPath: "" },
  open: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/core/service/Settings", () => ({ Settings: mocks.settings }));
vi.mock("./PdfLastPosition", () => ({ lastPdfPosition: mocks.lastPosition }));
vi.mock("@/state", async () => ({ store: (await import("jotai")).getDefaultStore() }));
vi.mock("@/utils/store", () => ({
  createStore: async () => ({
    has: async () => Boolean(mocks.layout),
    reload: vi.fn(),
    get: async (key: string) => {
      if (key === "layout") return mocks.layout;
      if (key === "library") return mocks.library;
      if (key === "initialPage") return mocks.initialPage;
      return mocks.initialPage
        ? ["paper.pdf"]
        : ["sample.pdf", "../escape.md", "/other.md", "other.html", "bad.pdf", "notes/task.md"];
    },
  }),
}));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: { getRoot: () => "/test", toAbsolute: (name: string) => "/test/" + name, isInside: () => true },
}));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mocks.open, documentError: () => "unavailable" }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));

const store = getDefaultStore();
beforeEach(() => {
  vi.clearAllMocks();
  mocks.library = "";
  mocks.initialPage = undefined;
  mocks.settings.literatureLibraryPath = "";
  store.set(documentComparisonAtom, false);
  store.set(documentRedesignAtom, false);
});

it("leaves normal development sessions alone", async () => {
  mocks.layout = "";
  await openDocumentComparison();
  expect(store.get(documentComparisonAtom)).toBe(false);
  expect(mocks.open).not.toHaveBeenCalled();
});

it("starts the comparison on the same page but never replaces a saved position", async () => {
  mocks.layout = "redesign";
  mocks.initialPage = 5;
  await openDocumentComparison();
  expect(mocks.open).toHaveBeenLastCalledWith("/test/paper.pdf", { pdf: { page: 5 } });
  mocks.lastPosition.mockReturnValueOnce({ page: 9, scale: "fit-width" });
  await openDocumentComparison();
  expect(mocks.open).toHaveBeenLastCalledWith("/test/paper.pdf");
});

it("only uses a local preview library and respects an existing choice", async () => {
  mocks.layout = "redesign";
  mocks.library = "../real-library";
  await openDocumentComparison();
  expect(mocks.settings.literatureLibraryPath).toBe("");
  mocks.library = ".preview-library";
  await openDocumentComparison();
  expect(mocks.settings.literatureLibraryPath).toBe("/test/.preview-library");
  mocks.library = "other";
  await openDocumentComparison();
  expect(mocks.settings.literatureLibraryPath).toBe("/test/.preview-library");
});

it.each(["original", "redesign"])(
  "opens only in-folder PDFs and notes in %s, continuing after a missing file",
  async (layout) => {
    mocks.layout = layout;
    mocks.open.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error("missing"));
    await openDocumentComparison();
    expect(store.get(documentComparisonAtom)).toBe(true);
    expect(store.get(documentRedesignAtom)).toBe(layout === "redesign");
    expect(mocks.open.mock.calls).toEqual([["/test/sample.pdf"], ["/test/bad.pdf"], ["/test/notes/task.md"]]);
    expect(mocks.error).toHaveBeenCalledWith("unavailable");
  },
);
