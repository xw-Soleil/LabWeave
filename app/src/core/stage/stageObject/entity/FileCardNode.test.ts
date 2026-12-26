// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class Project {},
  ProjectState: { Saved: 0, Stashed: 1, Unsaved: 2 },
  service: () => () => undefined,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 24 } }));
vi.mock("@/core/service/controlService/shortcutKeysEngine/KeyBindsUI", () => ({ KeyBindsUI: {} }));
vi.mock("@/core/research/FileCardContent", () => ({ cardText: (key: string) => key }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: { play: {} } }));
vi.mock("@/core/research/LegacyMathCards", async () => ({
  deserializeStageObjects: (await import("@graphif/serializer")).deserialize,
}));
vi.mock("@/utils/font", () => ({
  getTextSize: () => new Vector(20, 20),
  getMultiLineTextSize: () => new Vector(20, 20),
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    historyRecordMode: "timeEfficient",
    historySize: 20,
    showDebug: false,
    viewerMode: false,
    mouseLeftMode: "selectAndMove",
    watch: (_key: string, callback: (value: string) => void) => {
      callback("timeEfficient");
      return vi.fn();
    },
  },
}));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class DetailsManager {} }));

import { buildAiSidecar } from "@/core/research/AiSidecarBuilder";
import { InputElement } from "@/core/render/domElement/inputElement";
import { editImageCardCaption } from "@/core/research/ImageCardCaption";
import { editImageLabel, imageLabelLayout, pictureBounds, setImageLabelCorner } from "@/core/research/ImageLabel";
import { Settings } from "@/core/service/Settings";
import { diffItems, sidecarItems } from "@/core/research/ProjectRecord";
import { ControllerEntityResizeClass } from "@/core/service/controlService/controller/concrete/ControllerEntityResize";
import { HistoryManager } from "@/core/stage/stageManager/StageHistoryManager";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Color, Vector } from "@graphif/data-structures";
import { deserialize, serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { FileCardNode } from "./FileCardNode";

const project = { attachments: new Map<string, Blob>() };

afterEach(() => vi.unstubAllGlobals());

it("releases a thumbnail that finishes decoding after the card was disposed", async () => {
  let finish!: (bitmap: unknown) => void;
  vi.stubGlobal(
    "createImageBitmap",
    vi.fn(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    ),
  );
  const target = { attachments: new Map([["cover", new Blob(["pdf cover"])]]) };
  const card = new FileCardNode(target as never, { attachmentId: "cover" });
  card.ensureThumbnail();
  card.dispose();
  const bitmap = { width: 100, height: 200, close: vi.fn() };
  finish(bitmap);
  await Promise.resolve();
  expect(bitmap.close).toHaveBeenCalledOnce();
  expect(card.bitmap).toBeUndefined();
});

describe("FileCardNode serialization", () => {
  it("round-trips every stored field and leaves runtime state behind", () => {
    const card = new FileCardNode(project as never, {
      uuid: "card-1",
      title: "注意力机制综述",
      details: [{ type: "p", children: [{ text: "第三节要细读" }] }],
      sourcePath: "papers/attention.pdf",
      fileKind: "pdf",
      attachmentId: "thumb-1",
      excerpt: "Abstract\n本文回顾了……",
      pageCount: 12,
      collisionBox: new CollisionBox([new Rectangle(new Vector(10, 20), new Vector(280, 200))]),
      color: new Color(10, 20, 30, 0.5),
    });
    card.missing = true;

    const serialized = serialize([card]);
    expect(serialized[0]._).toBe("FileCardNode");
    expect(serialized[0]).not.toHaveProperty("missing");
    expect(serialized[0]).not.toHaveProperty("bitmap");

    const [restored] = deserialize(structuredClone(serialized), project) as FileCardNode[];
    expect(restored).toBeInstanceOf(FileCardNode);
    expect(restored).toMatchObject({
      uuid: "card-1",
      title: "注意力机制综述",
      details: [{ type: "p", children: [{ text: "第三节要细读" }] }],
      sourcePath: "papers/attention.pdf",
      fileKind: "pdf",
      attachmentId: "thumb-1",
      excerpt: "Abstract\n本文回顾了……",
      pageCount: 12,
      missing: false,
    });
    expect(restored.color).toEqual(new Color(10, 20, 30, 0.5));
    expect(restored.rectangle.location).toEqual(new Vector(10, 20));
    expect(restored.rectangle.size).toEqual(new Vector(280, 200));
  });

  it("fills defaults for fields an older file does not have", () => {
    const collisionBox = serialize(new CollisionBox([new Rectangle(Vector.getZero(), new Vector(280, 200))]));
    const [restored] = deserialize(
      [
        {
          _: "FileCardNode",
          uuid: "card-2",
          title: "笔记",
          sourcePath: "notes/a.md",
          fileKind: "markdown",
          collisionBox,
        },
      ],
      project,
    ) as FileCardNode[];

    expect(restored).toMatchObject({
      attachmentId: "",
      excerpt: "",
      pageCount: 0,
      caption: "",
      imageLabel: "",
      imageLabelCorner: "topLeft",
      pdfPage: 0,
      pdfAnnotation: "",
      details: [],
    });
    expect(restored.color).toEqual(Color.Transparent);
  });

  it("keeps at most 4000 characters of excerpt", () => {
    const card = new FileCardNode(project as never, { excerpt: "字".repeat(5000) });
    expect(card.excerpt).toHaveLength(FileCardNode.maxExcerptLength);
  });

  it("round-trips an image caption", () => {
    const card = new FileCardNode(project as never, { fileKind: "image", caption: "B 模型准确率" });
    const [restored] = deserialize(structuredClone(serialize([card])), project) as FileCardNode[];
    expect(restored.caption).toBe("B 模型准确率");
  });

  it("round-trips where a PDF excerpt came from", () => {
    const card = new FileCardNode(project as never, { pdfPage: 5, pdfAnnotation: "ABCD1234", excerpt: "原文一段" });
    const [restored] = deserialize(structuredClone(serialize([card])), project) as FileCardNode[];
    expect(restored).toMatchObject({ pdfPage: 5, pdfAnnotation: "ABCD1234", excerpt: "原文一段" });
  });
});

function captionBoard() {
  const board = {
    ...project,
    camera: { currentScale: 2, stopImmediately: vi.fn() },
    entityMoveManager: { stopImmediately: vi.fn() },
    controller: { isCameraLocked: false, resetCountdownTimer: vi.fn() },
    canvas: { viewToClient: (v: Vector) => v.add(new Vector(10, 20)), viewToClientScale: () => Vector.same(1) },
    renderer: { transformWorld2View: (v: Vector) => v.multiply(2) },
    stageStyleManager: { currentStyle: { Background: Color.White, StageObjectBorder: Color.Black } },
    historyManager: { recordStep: vi.fn() },
    textRenderer: { layoutClampedLines: (value: string) => value.split("\n") },
    inputElement: null as unknown as InputElement,
  };
  board.inputElement = new InputElement(board as never);
  return board;
}

it("keeps the title editor inside the card without changing the bitmap, caption or source", async () => {
  const board = captionBoard();
  const card = new FileCardNode(board as never, {
    fileKind: "pdf",
    pdfPage: 2,
    attachmentId: "figure",
    caption: "文献出处",
    sourcePath: "paper.pdf",
  });
  card.setCaption(card.caption);
  const rect = card.collisionBox.getRectangle().clone();
  const edit = async (text: string, key: string) => {
    const editing = editImageLabel(board as never, card);
    const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="imageLabel.hint"]')!;
    expect(input.maxLength).toBe(80);
    const top = parseFloat(input.style.top);
    const height = parseFloat(input.style.height);
    expect(top + height <= rect.top * 2 + 20 || top >= rect.bottom * 2 + 20).toBe(true);
    const preview = imageLabelLayout(board as never, card)!;
    expect(preview.cardRect.left).toBe(rect.left);
    expect(preview.cardRect.right).toBe(rect.right);
    if (top >= rect.bottom * 2 + 20) expect(preview.cardRect.top).toBe(rect.top);
    else expect(preview.cardRect.bottom).toBeCloseTo(rect.bottom);
    expect(preview.cardRect.top * 2 + 20).toBeLessThan(top);
    expect(preview.cardRect.bottom * 2 + 20).toBeGreaterThan(top + height);
    expect(preview.lines).toHaveLength(0);
    expect(board.controller.isCameraLocked).toBe(true);
    input.value = text;
    input.dispatchEvent(new Event("input"));
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", isComposing: true }));
    expect(input.isConnected).toBe(true);
    input.dispatchEvent(new KeyboardEvent("keydown", { key }));
    await editing;
    expect(input.isConnected).toBe(false);
    expect(board.controller.isCameraLocked).toBe(false);
  };
  await edit("  模型 A\n准确率 ", "Enter");
  expect(card.imageLabel).toBe("模型 A 准确率");
  await edit("取消修改", "Escape");
  expect(card.imageLabel).toBe("模型 A 准确率");
  expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
  setImageLabelCorner(board as never, card, "bottomRight");
  setImageLabelCorner(board as never, card, "bottomRight");
  expect(board.historyManager.recordStep).toHaveBeenCalledTimes(2);
  expect(card.collisionBox.getRectangle()).toEqual(rect);
  const [reopened] = deserialize(structuredClone(serialize([card])), board) as FileCardNode[];
  expect(reopened).toMatchObject({
    imageLabel: "模型 A 准确率",
    imageLabelCorner: "bottomRight",
    caption: "文献出处",
    pdfPage: 2,
    sourcePath: "paper.pdf",
  });
  await edit("", "Enter");
  expect(imageLabelLayout(board as never, card)).toBeUndefined();
  expect(card.caption).toBe("文献出处");
  expect(board.historyManager.recordStep).toHaveBeenCalledTimes(3);
});

it("undoes and redoes a label change independently of the image", async () => {
  const board = {
    ...captionBoard(),
    stage: [] as FileCardNode[],
    projectState: 0,
    emit: vi.fn(),
    stageManager: { updateReferences: vi.fn() },
    historyManager: null as unknown as HistoryManager,
  };
  const image = new FileCardNode(board as never, { fileKind: "image", attachmentId: "chart", imageLabel: "甲" });
  board.stage.push(image);
  board.historyManager = new HistoryManager(board as never);
  const editing = editImageLabel(board as never, image);
  const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="imageLabel.hint"]')!;
  input.value = "乙";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
  await editing;
  expect(board.stage[0].imageLabel).toBe("乙");
  board.historyManager.undo();
  expect(board.stage[0]).toMatchObject({ imageLabel: "甲", attachmentId: "chart" });
  board.historyManager.redo();
  expect(board.stage[0]).toMatchObject({ imageLabel: "乙", attachmentId: "chart" });
});

it.each(["topLeft", "topRight", "bottomLeft", "bottomRight"] as const)(
  "keeps the editor within the width of a narrow picture when aligned to %s",
  async (imageLabelCorner) => {
    const board = captionBoard();
    const bounds = new Rectangle(new Vector(100, 120), new Vector(60, 80));
    const card = new FileCardNode(board as never, {
      fileKind: "image",
      imageLabelCorner,
      collisionBox: new CollisionBox([bounds]),
    });
    const edit = editImageLabel(board as never, card);
    const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="imageLabel.hint"]')!;
    const { cardRect } = imageLabelLayout(board as never, card)!;
    const left = parseFloat(input.style.left);
    expect(left).toBeGreaterThanOrEqual(bounds.left * 2 + 10);
    expect(left + parseFloat(input.style.width)).toBeLessThanOrEqual(bounds.right * 2 + 10);
    expect(cardRect.width).toBe(bounds.width);
    if (imageLabelCorner.startsWith("top")) expect(cardRect.bottom).toBeCloseTo(bounds.bottom);
    else expect(cardRect.top).toBe(bounds.top);
    input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await edit;
    expect(imageLabelLayout(board as never, card)).toBeUndefined();
    expect(board.historyManager.recordStep).not.toHaveBeenCalled();
  },
);

it("grows only toward the title and keeps the bitmap and caption at their original positions", () => {
  const board = captionBoard();
  const card = new FileCardNode(board as never, { fileKind: "image", imageLabel: "信号" });
  card.setCaption("图下说明");
  card.bitmap = { width: 100, height: 200 } as ImageBitmap;
  const area = pictureBounds(card);
  const original = card.collisionBox.getRectangle().clone();
  expect(area.width).toBeLessThan(card.rectangle.width);
  expect(area.center).toEqual(card.rectangle.center);
  for (const corner of ["topLeft", "topRight", "bottomLeft", "bottomRight"] as const) {
    card.imageLabelCorner = corner;
    const { rect, cardRect, size, lines } = imageLabelLayout(board as never, card)!;
    expect(size).toBe(32);
    expect(cardRect.left).toBe(original.left);
    expect(cardRect.right).toBe(original.right);
    expect(rect.width).toBe(original.width);
    expect(card.collisionBox.getRectangle()).toEqual(original);
    expect(pictureBounds(card)).toEqual(area);
    expect(card.connectionRectangleAt(Vector.same(0.5))).toEqual(cardRect);
    expect(card.connectionRectangleAt(new Vector(0.3, 0.7))).toEqual(card.rectangle);
    const center = lines[0].center;
    if (corner.startsWith("top")) {
      expect(cardRect.bottom).toBeCloseTo(original.bottom);
      expect(rect.bottom).toBeCloseTo(original.top);
      expect(center.y + size / 2).toBeLessThan(original.top);
    } else {
      expect(cardRect.top).toBe(original.top);
      expect(rect.top).toBe(original.bottom);
      expect(center.y - size / 2).toBeGreaterThan(original.bottom);
    }
    expect(center.x < area.center.x).toBe(corner.endsWith("Left"));
  }
  card.resizeTo(new Vector(2000, 1200), { x: 1, y: 1 });
  expect(imageLabelLayout(board as never, card)!.size).toBe(32);
  Settings.protectingPrivacy = true;
  try {
    expect(imageLabelLayout(board as never, card)).toBeUndefined();
  } finally {
    Settings.protectingPrivacy = false;
  }
});

it("wraps a long title within the picture instead of making the frame wider", () => {
  const board = captionBoard();
  const layout = vi.fn(() => ["信号", "对比…"]);
  board.textRenderer.layoutClampedLines = layout;
  const image = new FileCardNode(board as never, {
    fileKind: "image",
    imageLabel: "信号对比及处理过程",
    imageLabelCorner: "topRight",
    collisionBox: new CollisionBox([new Rectangle(new Vector(30, 50), new Vector(150, 200))]),
  });
  const { cardRect, lines, size } = imageLabelLayout(board as never, image)!;
  expect(layout).toHaveBeenCalledWith(image.imageLabel, 32, 122, 2);
  expect(cardRect.width).toBe(image.rectangle.width);
  expect(cardRect.bottom).toBeCloseTo(image.rectangle.bottom);
  expect(lines).toHaveLength(2);
  expect(lines[0].center.y - size / 2).toBeGreaterThan(cardRect.top);
  expect(lines[1].center.y + size / 2).toBeLessThan(image.rectangle.top);
});

it("writes the caption under the picture, grows with the text, and keeps hand-placed edge ends on the picture", async () => {
  const board = captionBoard();
  const original = new Rectangle(new Vector(30, 40), new Vector(300, 160));
  const card = new FileCardNode(board as never, { fileKind: "image", collisionBox: new CollisionBox([original]) });
  // 没写说明：卡片就是图本身，下面什么都没有
  expect(card.captionRectangle).toBeUndefined();
  expect(card.collisionBox.getRectangle()).toEqual(original);

  const editing = editImageCardCaption(board as never, card);
  const input = document.querySelector<HTMLTextAreaElement>('textarea[aria-label="caption.title"]')!;
  // 输入框压在图片正下方，和图一样宽
  expect(parseFloat(input.style.top)).toBe(original.bottom * 2 + 20);
  expect(input.style.width).toBe("600px");
  expect(board.controller.isCameraLocked).toBe(true);
  input.value = "Line one";
  input.dispatchEvent(new Event("input"));
  const oneLine = card.captionRectangle!.height;
  input.value += "\nLine two\nLine three";
  input.dispatchEvent(new Event("input"));
  expect(card.captionRectangle!.height).toBeGreaterThan(oneLine);
  // 整张卡片把说明算进去了：自动停在边上的连线认整张，拖到图里某一处的仍按图片算
  const whole = card.collisionBox.getRectangle();
  expect(whole.bottom).toBe(card.captionRectangle!.bottom);
  for (const automatic of [Vector.same(0.5), new Vector(0.99, 0.5), new Vector(0.5, 0.01), new Vector(0.3, 1)])
    expect(card.connectionRectangleAt(automatic)).toEqual(whole);
  for (const placed of [new Vector(0.3, 0.4), new Vector(1, 0.25), new Vector(0.3, 0)])
    expect(card.connectionRectangleAt(placed)).toEqual(original);
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
  await editing;
  expect(input.isConnected).toBe(false);
  expect(card.caption).toBe("Line one\nLine two\nLine three");
  expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
  expect(board.controller.isCameraLocked).toBe(false);

  card.move(new Vector(5, 7));
  const [restored] = deserialize(structuredClone(serialize([card])), board) as FileCardNode[];
  expect(restored.caption).toBe(card.caption);
  expect(restored.captionRectangle!.location).toEqual(restored.rectangle.leftBottom);
  expect(restored.rectangle.size).toEqual(original.size);

  // 清空说明：下面那一块消失，卡片又只剩图
  restored.setCaption("");
  expect(restored.captionRectangle).toBeUndefined();
  expect(restored.collisionBox.getRectangle()).toEqual(restored.rectangle);

  // 旧文件里的图片标题只有文字、没有下面那一块，第一次画的时候补上
  const legacy = new FileCardNode(board as never, {
    fileKind: "image",
    caption: "Figure",
    collisionBox: new CollisionBox([original.clone()]),
  });
  expect(legacy.captionRectangle).toBeUndefined();
  legacy.ensureCaptionLayout();
  expect(legacy.captionRectangle!.top).toBe(original.bottom);
  // PDF、笔记卡片不带说明
  const pdf = new FileCardNode(board as never, { fileKind: "pdf", caption: "Figure" });
  pdf.ensureCaptionLayout();
  expect(pdf.captionRectangle).toBeUndefined();
});

describe("image card size", () => {
  it("follows the image's shape with a 300 long side", () => {
    expect(FileCardNode.imageCardSize(1600, 900)).toEqual(new Vector(300, 169));
    expect(FileCardNode.imageCardSize(900, 1600)).toEqual(new Vector(169, 300));
    expect(FileCardNode.imageCardSize(500, 500)).toEqual(new Vector(300, 300));
  });

  it("keeps very thin images at least 60 across", () => {
    expect(FileCardNode.imageCardSize(3000, 100)).toEqual(new Vector(300, 60));
  });

  it("falls back to the normal card size when the image size is unknown", () => {
    expect(FileCardNode.imageCardSize(0, 0)).toEqual(new Vector(FileCardNode.width, FileCardNode.height));
  });

  it("shrinks an old 280×200 card around the image, centred, never growing", () => {
    const box = new Rectangle(new Vector(100, 100), new Vector(280, 200));
    const wide = FileCardNode.fitImageInBox(box, 1600, 900);
    expect(wide.size).toEqual(new Vector(280, 158));
    expect(wide.center).toEqual(box.center);
    const tall = FileCardNode.fitImageInBox(box, 900, 1600);
    expect(tall.size).toEqual(new Vector(113, 200));
    expect(tall.center).toEqual(box.center);
  });
});

describe("card resize", () => {
  it("keeps the shape of picture cards and lets the other cards take any size above a minimum", () => {
    const region = new FileCardNode(project as never, {
      fileKind: "pdf",
      pdfPage: 3,
      pdfAnnotation: "BOX1",
      attachmentId: "box-img",
      collisionBox: new CollisionBox([new Rectangle(new Vector(40, 50), new Vector(300, 200))]),
    });
    expect(region.keepsRatio).toBe(true);

    region.resizeTo(new Vector(450, 280), { x: 1, y: 1 });
    expect(region.rectangle.location).toEqual(new Vector(40, 50));
    expect(region.rectangle.size.x).toBeCloseTo(450);
    expect(region.rectangle.size.y).toBeCloseTo(300);
    // 只拖下边时看高
    region.resizeTo(new Vector(450, 100), { x: 0, y: 1 });
    expect(region.rectangle.size.x).toBeCloseTo(150);

    // 往左上缩过头时，短边停在 imageMinSide（60），长宽比不变
    region.resizeTo(new Vector(1, 1), { x: 1, y: 1 });
    expect(region.rectangle.size.x).toBeCloseTo(90);
    expect(region.rectangle.size.y).toBeCloseTo(FileCardNode.imageMinSide);

    const quote = new FileCardNode(project as never, {
      fileKind: "pdf",
      pdfPage: 3,
      pdfAnnotation: "Q1",
      attachmentId: "",
      excerpt: "摘录文字",
      collisionBox: new CollisionBox([new Rectangle(Vector.getZero(), new Vector(320, 120))]),
    });
    const ordinaryPdf = new FileCardNode(project as never, {
      fileKind: "pdf",
      pdfPage: 0,
      attachmentId: "cover",
      collisionBox: new CollisionBox([new Rectangle(Vector.getZero(), new Vector(240, 340))]),
    });
    const image = new FileCardNode(project as never, {
      fileKind: "image",
      pdfPage: 0,
      attachmentId: "img-thumb",
      collisionBox: new CollisionBox([new Rectangle(Vector.getZero(), new Vector(300, 150))]),
    });

    for (const [card, smallest] of [
      [quote, new Vector(140, 80)],
      [ordinaryPdf, new Vector(140, 160)],
    ] as const) {
      expect(card.keepsRatio).toBe(false);
      card.resizeTo(new Vector(500, 180), { x: 1, y: 1 });
      expect(card.rectangle.size).toEqual(new Vector(500, 180));
      card.resizeTo(new Vector(1, 1), { x: 1, y: 1 });
      expect(card.rectangle.size).toEqual(smallest);
    }
    expect(image.keepsRatio).toBe(true);
    image.resizeTo(new Vector(400, 150), { x: 1, y: 0 });
    expect(image.rectangle.size).toEqual(new Vector(400, 200));
  });

  it("persists resized dimensions, supports undo via resize controller, and does not change content fingerprint", () => {
    const board = {
      attachments: new Map<string, Blob>(),
      stage: [] as FileCardNode[],
      projectState: 0,
      emit: vi.fn(),
      camera: { currentScale: 1 },
      controller: { setCursorName: vi.fn() },
      sectionMethods: { isEntityCoveredByBigTitleSection: () => false },
      renderer: { transformView2World: (v: Vector) => v },
      // 卡片带着「Fluid Net · p. 6」这行说明，调大小时要按新宽度重排它
      textRenderer: { layoutClampedLines: (value: string) => value.split("\n") },
      stageManager: {
        getSelectedEntities: () => board.stage.filter((item) => item.isSelected),
        getSelectedAssociations: () => [],
        updateReferences: vi.fn(),
      },
      historyManager: null as unknown as HistoryManager,
    };
    const region = new FileCardNode(board as never, {
      uuid: "region-1",
      title: "Fluid Net",
      caption: "Fluid Net · p. 6",
      sourcePath: "papers/fluid.pdf",
      fileKind: "pdf",
      pdfPage: 6,
      pdfAnnotation: "FIG2",
      attachmentId: "fig-2",
      collisionBox: new CollisionBox([new Rectangle(new Vector(100, 100), new Vector(300, 150))]),
    });
    region.isSelected = true;
    board.stage = [region];
    board.historyManager = new HistoryManager(board as never);

    const beforeSidecar = buildAiSidecar({ serializedStage: serialize(board.stage), workspaceFile: "/r/board.prg" });

    const controller = new ControllerEntityResizeClass(board as never);
    const corner = region.collisionBox.getRectangle().rightBottom;
    controller.mousedown({ button: 0, clientX: corner.x, clientY: corner.y } as MouseEvent);
    controller.mousemove({ clientX: corner.x + 100, clientY: corner.y + 40 } as MouseEvent);
    controller.mouseup({ button: 0 } as MouseEvent);

    expect(region.rectangle.size.x).toBeCloseTo(400);
    expect(region.rectangle.size.y).toBeCloseTo(200);
    expect(board.projectState).toBe(2);

    // 存盘再开保持调完后的大小；调大小不算内容改动
    const [reopened] = deserialize(structuredClone(serialize(board.stage)), board) as FileCardNode[];
    expect(reopened.rectangle.size.x).toBeCloseTo(400);
    expect(reopened.rectangle.size.y).toBeCloseTo(200);

    const afterSidecar = buildAiSidecar({ serializedStage: serialize(board.stage), workspaceFile: "/r/board.prg" });
    expect(diffItems(sidecarItems(beforeSidecar.json), sidecarItems(afterSidecar.json))).toEqual({
      added: [],
      edited: [],
      removed: [],
    });

    // 撤销恢复回原来的尺寸
    board.historyManager.undo();
    expect(board.stage[0].rectangle.size).toEqual(new Vector(300, 150));
  });
});
