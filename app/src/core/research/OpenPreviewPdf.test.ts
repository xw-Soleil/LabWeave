import { beforeEach, expect, it, vi } from "vitest";
import { openPreviewPdf } from "./OpenPreviewPdf";

const mocks = vi.hoisted(() => ({
  root: vi.fn(),
  inside: vi.fn(),
  lastPosition: vi.fn(),
  profile: {} as Record<string, unknown>,
  open: vi.fn(),
  error: vi.fn(),
}));
vi.mock("@/utils/store", () => ({ createStore: async () => ({ get: async (key: string) => mocks.profile[key] }) }));
vi.mock("./PdfLastPosition", () => ({ lastPdfPosition: mocks.lastPosition }));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: { getRoot: mocks.root, toAbsolute: (name: string) => "/test/" + name, isInside: mocks.inside },
}));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mocks.open, documentError: () => "unavailable" }));
vi.mock("sonner", () => ({ toast: { error: mocks.error } }));

beforeEach(() => {
  vi.clearAllMocks();
  mocks.root.mockReturnValue("/test");
  mocks.inside.mockReturnValue(true);
  mocks.profile = { document: "调研.pdf" };
});

it("opens only the specified PDF and prefers an existing reading position", async () => {
  mocks.profile.initialPage = 5;
  await openPreviewPdf();
  mocks.lastPosition.mockReturnValueOnce({ page: 9 });
  await openPreviewPdf();
  expect(mocks.open.mock.calls).toEqual([["/test/调研.pdf", { pdf: { page: 5 } }], ["/test/调研.pdf"]]);
});

it("does not open paths outside the active research folder", async () => {
  for (const name of [undefined, "", "note.md", "../bad.pdf", "/bad.pdf", "..\\bad.pdf", "D:bad.pdf"]) {
    mocks.profile.document = name;
    await openPreviewPdf();
  }
  mocks.profile.document = "paper.pdf";
  mocks.root.mockReturnValueOnce("");
  await openPreviewPdf();
  mocks.inside.mockReturnValueOnce(false);
  await openPreviewPdf();
  expect(mocks.open).not.toHaveBeenCalled();
});

it("keeps the workspace usable when the requested PDF cannot be opened", async () => {
  mocks.open.mockRejectedValueOnce(new Error("missing"));
  await openPreviewPdf();
  expect(mocks.error).toHaveBeenCalledWith("unavailable");
});
