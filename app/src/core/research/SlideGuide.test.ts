import { beforeEach, describe, expect, it, vi } from "vitest";
import type { DeckShape, DeckSlide } from "./SlideDeck";
import {
  generateSlideGuide,
  guideMarkdown,
  guidePages,
  saveSlideGuide,
  type GuideEntry,
  type GuideRequest,
} from "./SlideGuide";

const mock = vi.hoisted(() => ({
  ask: vi.fn(),
  root: vi.fn(),
  exists: vi.fn(),
  write: vi.fn(),
  changed: vi.fn(),
}));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
vi.mock("./ResearchReport", () => ({
  askReportModel: mock.ask,
  outputDependencies: async () => ({ exists: mock.exists, write: mock.write }),
}));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    ensureRootRegistered: vi.fn(),
    getRoot: mock.root,
    isInside: (path: string, root: string) => path.startsWith(root + "/"),
  },
  notifyResearchFilesChanged: mock.changed,
}));

const slide = (title: string, comments: string[] = []): DeckSlide => ({
  background: "#fff",
  notes: "Private notes",
  comments,
  skipped: 0,
  shapes: [
    { kind: "box", text: { paragraphs: [{ runs: [{ text: title }] }] } } as DeckShape,
    { kind: "picture", image: "fig.png", alt: "private file", w: 40, h: 30 } as DeckShape,
    { kind: "picture", image: "logo.svg", alt: "private logo" } as DeckShape,
  ],
});
const png = new Uint8Array(
  Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=", "base64"),
);
function request(slides: DeckSlide[], ids: string[] = [], bytes = png): GuideRequest {
  const images = new Map([
    ["fig.png", new Blob([bytes], { type: "image/png" })],
    ["logo.svg", new Blob(["B"], { type: "image/svg+xml" })],
  ]);
  return {
    pages: guidePages(slides, images),
    images,
    selected: new Set(ids),
    notes: false,
    comments: true,
    instruction: "给组内听",
    model: { backend: "api", model: "selected" },
  };
}
const entry = (page: number, ids: number[] = []): GuideEntry => ({
  page,
  reading: "读图",
  speech: "讲稿",
  followup: "追问",
  answers: ids.map((id) => ({ id, answer: "答复" + id })),
});
const response = (...pages: GuideEntry[]) => JSON.stringify({ pages });
const generate = (job: GuideRequest, result = vi.fn(), controller = new AbortController(), start = 0) =>
  generateSlideGuide(job, controller.signal, start, vi.fn(), result);

beforeEach(() => {
  vi.resetAllMocks();
  mock.root.mockReturnValue("/project");
  mock.exists.mockImplementation((path: string) => path === "/project/demo.pptx");
});

describe("independent Chinese speaker guide", () => {
  it("keeps current order, attaches only the chosen image to the selected model and maps replies by ID", async () => {
    const job = request([slide("Revised", ["问题1", "问题2"]), slide("Next")], ["P1I1"]);
    const result = vi.fn();
    mock.ask.mockResolvedValue("```json\n" + response(entry(2), entry(1, [2, 1])) + "\n```");
    await generate(job, result);
    expect(result).toHaveBeenCalledWith([entry(1, [1, 2]), entry(2)]);
    const [model, prompt, , images] = mock.ask.mock.calls[0];
    expect(model).toEqual(job.model);
    expect(images).toEqual([expect.objectContaining({ id: "P1I1", sourceId: "P1", bytes: png })]);
    expect(prompt).toContain("Revised");
    expect(prompt).toContain("问题2");
    expect(prompt).toContain("给组内听");
    expect(prompt).not.toMatch(/fig.png|logo|private|P2I1|P1I2/i);
    const markdown = guideMarkdown("demo", job.pages, result.mock.calls[0][0]);
    expect(markdown).toMatch(/第 1 页.*问题1.*答复1.*问题2.*答复2.*第 2 页/s);
  });

  it("does not send unchecked notes, comments, image descriptions or image bytes", async () => {
    mock.ask.mockResolvedValue(response(entry(1)));
    const job = request([slide("Title", ["Teacher comment"])]);
    const read = vi.spyOn(job.images.get("fig.png")!, "arrayBuffer");
    await generate({ ...job, comments: false });
    expect(mock.ask.mock.calls[0][1]).not.toMatch(/Private|Teacher comment|fig.png|logo.svg/);
    expect(mock.ask.mock.calls[0][3]).toEqual([]);
    expect(read).not.toHaveBeenCalled();
  });

  it("checks pixel dimensions before the model is called, even for a small compressed attachment", async () => {
    const bytes = png.slice();
    new DataView(bytes.buffer).setUint32(16, 999999);
    new DataView(bytes.buffer).setUint32(20, 999999);
    await expect(generate(request([slide("Chart")], ["P1I1"], bytes))).rejects.toThrow(
      "researchReport.assetUnavailable",
    );
    expect(mock.ask).not.toHaveBeenCalled();
  });

  it("reads and sends a reused picture once per batch and refers to it on both selected slides", async () => {
    const job = request([slide("one"), slide("two")], ["P1I1", "P2I1"]);
    const read = vi.spyOn(job.images.get("fig.png")!, "arrayBuffer");
    mock.ask.mockResolvedValue(response(entry(1), entry(2)));
    await generate(job);
    expect(read).toHaveBeenCalledOnce();
    expect(mock.ask.mock.calls[0][3]).toHaveLength(1);
    expect(mock.ask.mock.calls[0][1].split('"attached":["P1I1"]')).toHaveLength(3);
  });

  it("does not read later batches before earlier ones finish", async () => {
    const job = request(
      [1, 2, 3, 4, 5].map((i) => slide(String(i))),
      ["P5I1"],
    );
    const read = vi.spyOn(job.images.get("fig.png")!, "arrayBuffer");
    mock.ask.mockRejectedValue(new Error("stopped"));
    await expect(generate(job)).rejects.toThrow("stopped");
    expect(read).not.toHaveBeenCalled();
  });

  it.each([
    response(entry(1), entry(2)),
    response(entry(1, [1, 1]), entry(2)),
    response(entry(1, [1, 2]), entry(1, [1, 2])),
    response(entry(1, [1, 2])),
    "not JSON",
  ])("rejects missing or duplicated pages and comments without publishing the batch (%#)", async (raw) => {
    const result = vi.fn();
    mock.ask.mockResolvedValue(raw);
    await expect(generate(request([slide("A", ["1", "2"]), slide("B")]), result)).rejects.toThrow("guide.invalid");
    expect(result).not.toHaveBeenCalled();
  });

  it("checks every page before making a call and never falls back to text when an image is rejected", async () => {
    await expect(generate(request([slide("A")], ["P1I2"]))).rejects.toThrow("guide.unsupported");
    await expect(generate(request([slide("X".repeat(24001))]))).rejects.toThrow("guide.tooLarge");
    expect(mock.ask).not.toHaveBeenCalled();
    mock.ask.mockRejectedValue(new Error("researchReport.rejected"));
    await expect(generate(request([slide("A")], ["P1I1"]))).rejects.toThrow("researchReport.rejected");
    expect(mock.ask).toHaveBeenCalledTimes(1);
  });

  it("stops between batches, resumes on the first unfinished page and discards a late reply", async () => {
    const job = request([1, 2, 3, 4, 5].map((i) => slide(String(i))));
    const controller = new AbortController();
    const result = vi.fn(() => {
      controller.abort();
    });
    mock.ask
      .mockResolvedValueOnce(response(...[1, 2, 3, 4].map((i) => entry(i))))
      .mockResolvedValue(response(entry(5)));
    await expect(generate(job, result, controller)).rejects.toThrow();
    expect(mock.ask).toHaveBeenCalledTimes(1);
    const resumed = vi.fn();
    await generate(job, resumed, new AbortController(), 4);
    expect(resumed).toHaveBeenCalledWith([entry(5)]);
    const late = new AbortController();
    mock.ask.mockImplementationOnce(async () => {
      late.abort();
      return response(entry(5));
    });
    await expect(generate(job, resumed, late, 4)).rejects.toThrow();
    expect(resumed).toHaveBeenCalledTimes(1);
  });

  it("renders embedded comments and model output as plain text", () => {
    const pages = request([slide("A", ["![link](https://example.test/b)"])]).pages;
    const md = guideMarkdown("title", pages, [
      { ...entry(1, [1]), speech: "<img src=x> ![img](https://example.test/a)" },
    ]);
    expect(md).not.toContain("![");
    expect(md).toContain("\\<img");
  });
});

describe("saving the guide", () => {
  it("never overwrites the original, prior guides or a concurrently created file", async () => {
    mock.exists.mockResolvedValueOnce(true).mockResolvedValueOnce(true);
    mock.write.mockRejectedValueOnce(new Error("EEXIST"));
    expect(await saveSlideGuide("/project/demo.pptx", "正文")).toBe("/project/demo-逐页讲稿-3.md");
    expect(mock.write.mock.calls.map(([name]) => name)).toEqual([
      "/project/demo-逐页讲稿-2.md",
      "/project/demo-逐页讲稿-3.md",
    ]);
    expect(new TextDecoder().decode(mock.write.mock.calls[1][1])).toBe("正文");
    expect(mock.changed).toHaveBeenCalledOnce();
  });
  it("rejects external paths, missing slides and project changes", async () => {
    await expect(saveSlideGuide("/project/../elsewhere/demo.pptx", "...")).rejects.toThrow("guide.outside");
    await expect(saveSlideGuide("/project/unknown.pptx", "...")).rejects.toThrow("guide.outside");
    mock.root.mockReturnValueOnce("/project").mockReturnValueOnce("/other");
    await expect(saveSlideGuide("/project/demo.pptx", "...")).rejects.toThrow("guide.outside");
    expect(mock.write).not.toHaveBeenCalled();
  });
});
