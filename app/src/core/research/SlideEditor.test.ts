// @vitest-environment jsdom
import { Uint8ArrayReader, Uint8ArrayWriter, ZipReader, ZipWriter } from "@zip.js/zip.js";
import { beforeAll, describe, expect, it } from "vitest";
import { createReportPptx, type ReportDocument } from "./ResearchReportExport";
import { readSlideDeck, type DeckSlide, type SlideDeck } from "./SlideDeck";
import { boxText, canEditShape, changeBoxText, encodeSlideChanges, SlideEditor } from "./SlideEditor";

const report: ReportDocument = {
  meta: { title: "组会", type: "组会", project: "课题", until: "2026-12-16T10:00:00+08:00" },
  draft: {
    title: "误差分析",
    summary: "复测 B 方法",
    palette: "navy",
    chapters: ["本周进展"],
    slides: [
      {
        chapter: "本周进展",
        lead: ["初步结果", "固定采样间隔"],
        visual: { kind: "image", imageIds: ["I1"], captions: ["误差曲线"] },
        notes: "原始讲稿",
        sourceIds: ["S1"],
      },
    ],
  },
  evidence: [{ id: "S1", path: "白板.prg#c1", label: "B 方法", text: "复测" }],
  images: [
    {
      id: "I1",
      filename: "I1.png",
      width: 1,
      height: 1,
      sourceId: "S1",
      bytes: Uint8Array.from(
        atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII="),
        (char) => char.charCodeAt(0),
      ),
    },
  ],
  warnings: [],
};

async function unpack(bytes: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const files = new Map<string, Uint8Array>();
    for (const entry of await reader.getEntries()) {
      if (!entry.directory) files.set(entry.filename, await entry.getData(new Uint8ArrayWriter()));
    }
    return files;
  } finally {
    await reader.close();
  }
}

async function pack(files: Map<string, Uint8Array>) {
  const writer = new ZipWriter(new Uint8ArrayWriter());
  for (const [name, bytes] of files) await writer.add(name, new Uint8ArrayReader(bytes), { level: 0 });
  return writer.close();
}

let bytes: Uint8Array;
let deck: SlideDeck;
beforeAll(async () => {
  bytes = await createReportPptx(report);
  deck = await readSlideDeck(bytes);
});

function lead(slide: DeckSlide) {
  const index = slide.shapes.findIndex((s) => s.kind === "box" && s.text && boxText(s.text).includes("固定采样间隔"));
  const shape = slide.shapes[index];
  if (!canEditShape(shape) || shape.kind !== "box" || !shape.text) throw new Error("正文导语不可编辑");
  return { shape, index, text: shape.text };
}

function figure(slide: DeckSlide) {
  const index = slide.shapes.findIndex((s) => s.kind === "picture");
  const shape = slide.shapes[index];
  if (!canEditShape(shape) || shape.kind !== "picture") throw new Error("正文图片不可编辑");
  return { shape, index };
}

describe("SlideEditor", () => {
  it("round-trips content, geometry and notes with the right page after reordering, preserving untouched parts", async () => {
    const editor = new SlideEditor(deck, bytes, 42);
    const original = bytes.slice();
    const body = deck.slides[2];
    const { index, shape, text } = lead(body);
    const revised = "A < B & Δx > 0\n固定采样间隔\n新增说明";
    const changed = changeBoxText(text, revised);
    expect(changed.paragraphs[1]).toBe(text.paragraphs[1]);
    const first = changed.paragraphs[0];
    changed.paragraphs[0] = {
      ...first,
      align: "right",
      runs: first.runs.map((run) => ({ ...run, bold: false, size: 21.5 })),
    };
    const frame = { x: 70, y: 125, w: 930, h: 112 };
    editor.shape(2, index, { ...shape, ...frame, text: changed });
    const { index: pictureIndex, shape: picture } = figure(body);
    const imageFrame = { x: 310, y: 260, w: 245, h: 245 };
    editor.shape(2, pictureIndex, { ...picture, ...imageFrame });
    editor.move(2, 1);
    const notes = "讲稿 & 提问\n\nΔx < 0.01";
    editor.edit(1, { notes });
    const output = await encodeSlideChanges(editor);
    const read = await readSlideDeck(output);
    expect(read.slides.map((s) => s.part)).toEqual([
      deck.slides[0].part,
      body.part,
      deck.slides[1].part,
      deck.slides[3].part,
    ]);
    expect(read.slides[1]).toMatchObject({ notes, skipped: 0, notesPart: body.notesPart, relationId: body.relationId });
    const updated = lead(read.slides[1]);
    expect(updated.shape).toMatchObject(frame);
    expect(boxText(updated.text)).toBe(revised);
    expect(updated.text.paragraphs[0]).toMatchObject({ align: "right", runs: [{ size: 21.5, bold: false }] });
    expect(updated.text.paragraphs[1]).toEqual(text.paragraphs[1]);
    expect(figure(read.slides[1]).shape).toMatchObject({ ...imageFrame, image: picture.image });
    expect(read.images.get(picture.image)?.type).toBe("image/png");
    expect(bytes).toEqual(original);
    expect(boxText(lead(body).text)).toBe("初步结果\n固定采样间隔");
    const before = await unpack(bytes);
    const after = await unpack(output);
    expect([...after.keys()].sort()).toEqual([...before.keys()].sort());
    // 连同母版、版式、关系表和嵌入的图片一起逐字节核对。
    for (const i of [1, 2]) {
      const footer = read.slides[i].shapes.find((s) => s.kind === "box" && s.pageNumber);
      expect(footer?.kind === "box" && footer.text && boxText(footer.text)).toBe(String(i + 1));
    }
    // 未压缩条目不能依赖数据描述符，否则 Impress 无法载入文件。
    for (const pptx of [bytes, output]) expect(pptx[6] & 8).toBe(0);
    const changedParts = [deck.main, body.part, body.notesPart, deck.slides[1].part];
    for (const [name, content] of before) {
      if (!changedParts.includes(name)) expect(after.get(name), name).toEqual(content);
    }
    // 从另存的版本继续改讲稿，不能把前一版手工改过的图片、文本和页序还原。
    const next = new SlideEditor(read, output, 88);
    expect(read.slides[2].notes).toBe("");
    next.edit(2, { notes: "新增目录页讲稿" });
    const reopened = await readSlideDeck(await encodeSlideChanges(next));
    expect(reopened.slides[1]).toEqual(read.slides[1]);
    expect(reopened.slides[2].notes).toBe("新增目录页讲稿");
  });

  it("merges a drag into one undo and keeps the saved revision distinct from later edits", async () => {
    const editor = new SlideEditor(deck, bytes, 0);
    expect(editor.dirty).toBe(false);
    expect(editor.canUndo).toBe(false);
    expect(await encodeSlideChanges(editor)).toBe(bytes);
    const { shape, index } = figure(deck.slides[2]);
    editor.shape(2, index, { ...shape, x: 10 }, "drag");
    editor.shape(2, index, { ...shape, x: 90 }, "drag");
    editor.endGesture();
    const saved = editor.slides;
    editor.shape(2, index, { ...shape, x: 150 }, "drag");
    // 写文件期间又拖了一次，只把开始写的版本标为已保存。
    const output = await encodeSlideChanges(editor, saved);
    editor.markSaved(saved);
    expect(figure((await readSlideDeck(output)).slides[2]).shape.x).toBeCloseTo(90);
    expect(editor.dirty).toBe(true);
    editor.undo();
    expect(editor.dirty).toBe(false);
    expect(editor.slides).toBe(saved);
    editor.undo();
    expect(editor.canUndo).toBe(false);
    expect(editor.slides).toBe(deck.slides);
    expect(editor.dirty).toBe(true);
    expect(await encodeSlideChanges(editor)).toBe(bytes);
    editor.redo();
    expect(editor.dirty).toBe(false);
    editor.redo();
    expect(figure(editor.slides[2]).shape.x).toBe(150);
    editor.undo();
    editor.edit(2, { notes: "第" }, "notes");
    editor.edit(2, { notes: "第二版" }, "notes");
    expect(editor.canRedo).toBe(false);
    editor.move(2, 0);
    expect(editor.slides[0].notes).toBe("第二版");
    editor.undo();
    expect(editor.slides[2].notes).toBe("第二版");
    editor.undo();
    expect(editor.dirty).toBe(false);
  });

  it("rejects stale object IDs, non-finite coordinates and signed updates", async () => {
    const editor = new SlideEditor(deck, bytes, 0);
    const { shape, index } = figure(deck.slides[2]);
    expect(() => editor.shape(2, index, { ...shape, editId: "not-the-same" })).toThrow("slidesUnreadable");
    expect(editor.canUndo).toBe(false);
    editor.shape(2, index, { ...shape, x: Number.NaN });
    await expect(encodeSlideChanges(editor)).rejects.toThrow("slidesUnreadable");
    const files = await unpack(bytes);
    files.set("_xmlsignatures/sig1.xml", new TextEncoder().encode("<Signature/>"));
    const signed = new SlideEditor(deck, await pack(files), 0);
    signed.move(1, 2);
    await expect(encodeSlideChanges(signed)).rejects.toThrow("slidesUnreadable");
  });

  it("retains other runs and a PowerPoint transition on the edited slide", async () => {
    const files = await unpack(bytes);
    const part = deck.slides[2].part!;
    const slide = new TextDecoder()
      .decode(files.get(part))
      .replace(
        "固定采样间隔</a:t></a:r>",
        '固定采样间隔</a:t></a:r><a:r><a:rPr lang="en-US" i="1" sz="1300"/><a:t> 0.2 ms</a:t></a:r>',
      )
      .replace("</p:sld>", '<p:transition spd="slow"><p:fade/></p:transition></p:sld>');
    files.set(part, new TextEncoder().encode(slide));
    const input = await pack(files);
    const source = await readSlideDeck(input);
    const editor = new SlideEditor(source, input, 0);
    const { text, index, shape } = lead(source.slides[2]);
    expect(text.paragraphs[1].runs[1]).toMatchObject({ text: " 0.2 ms", italic: true, size: 13 });
    editor.shape(2, index, { ...shape, text: changeBoxText(text, "复测结果\n固定采样间隔 0.2 ms") });
    const output = await encodeSlideChanges(editor);
    const reopened = await readSlideDeck(output);
    expect(lead(reopened.slides[2]).text.paragraphs[1]).toEqual(text.paragraphs[1]);
    const saved = new TextDecoder().decode((await unpack(output)).get(part));
    expect(saved).toContain('<p:transition spd="slow"><p:fade/></p:transition>');
  });

  it("does not shrink externally auto-fitted text again when only its words change", async () => {
    const files = await unpack(bytes);
    const part = deck.slides[2].part!;
    const xml = new TextDecoder().decode(files.get(part));
    files.set(part, new TextEncoder().encode(xml.replaceAll("<a:noAutofit/>", '<a:normAutofit fontScale="80000"/>')));
    const input = await pack(files);
    const source = await readSlideDeck(input);
    const editor = new SlideEditor(source, input, 0);
    const { shape, index, text } = lead(source.slides[2]);
    const size = text.paragraphs[0].runs[0].size;
    expect(size).toBeCloseTo(24 * 0.8);
    editor.shape(2, index, { ...shape, text: changeBoxText(text, "修订结果\n固定采样间隔") });
    const saved = await readSlideDeck(await encodeSlideChanges(editor));
    expect(lead(saved.slides[2]).text.paragraphs[0].runs[0].size).toBeCloseTo(size);
  });
});
