import { getDefaultStore } from "jotai";
import { beforeEach, expect, it, vi } from "vitest";
import { documentComparisonAtom, documentRedesignAtom } from "./DocumentLayoutPreview";
import { openDocumentComparison } from "./OpenDocumentComparison";

const mocks = vi.hoisted(() => ({ layout: "", open: vi.fn(), error: vi.fn() }));
vi.mock("@/state", async () => ({ store: (await import("jotai")).getDefaultStore() }));
vi.mock("@/utils/store", () => ({
  createStore: async () => ({
    get: async (key: string) =>
      key === "layout"
        ? mocks.layout
        : ["sample.pdf", "../escape.md", "/other.md", "other.html", "bad.pdf", "notes/task.md"],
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
  store.set(documentComparisonAtom, false);
  store.set(documentRedesignAtom, false);
});

it("leaves normal development sessions alone", async () => {
  mocks.layout = "";
  await openDocumentComparison();
  expect(store.get(documentComparisonAtom)).toBe(false);
  expect(mocks.open).not.toHaveBeenCalled();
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
