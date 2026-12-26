// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

vi.mock("@/core/service/Settings", () => ({ Settings: { protectingPrivacy: false } }));
vi.mock("@/utils/font", () => ({ getTextSize: (text: string, size: number) => new Vector(text.length * size, size) }));

vi.mock("@/core/stage/stageObject/entity/FileCardNode", () => ({ FileCardNode: class {} }));
vi.mock("@/core/stage/stageObject/entity/ImageNode", () => ({ ImageNode: class {} }));
vi.mock("@/core/stage/stageObject/entity/InspirationCardNode", () => ({ InspirationCardNode: class {} }));
const dispose = vi.hoisted(() => vi.fn());
vi.mock("@/core/loadAllServices", () => ({ loadAllServicesBeforeInit: vi.fn() }));
vi.mock("@/core/Project", () => ({
  Project: class {
    init = vi.fn();
    dispose = dispose;
    stage = [];
  },
}));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({}));
vi.mock("@/core/service/dataFileService/RecentFileManager", () => ({}));
vi.mock("@/core/service/dataFileService/ReferenceFileScanner", () => ({
  ReferenceFileScanner: { findFileInReferenceFolder: () => "/example/board.prg" },
}));
vi.mock("@/utils/pathString", () => ({}));

import type { Project } from "@/core/Project";
import { GenerateScreenshot } from "@/core/service/dataGenerateService/generateScreenshot";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { renderBoardImage } from "./BoardSnapshot";

function fakeBoard(rectangles: Rectangle[]) {
  const objects = rectangles.map((rectangle, index) => ({
    isSelected: index === 0,
    collisionBox: { getRectangle: () => rectangle },
  }));
  const screen = { element: document.createElement("canvas"), ctx: {} };
  const drawn: { only: unknown; background: Color | null; scale: number; center: Vector; selected: boolean[] }[] = [];
  const project = {
    stage: objects,
    attachments: new Map<string, Blob>(),
    canvas: { ...screen },
    camera: { currentScale: 0.5, targetScale: 0.6, location: new Vector(7, 8) },
    stageManager: { getSelectedStageObjects: () => objects.filter((object) => object.isSelected) },
    stageStyleManager: { currentStyle: { Background: new Color(10, 20, 30, 0.4) } },
    renderer: {
      w: 800,
      h: 600,
      renderStageForSnapshot: vi.fn((only: unknown, background: Color | null) => {
        drawn.push({
          only,
          background,
          scale: project.camera.currentScale,
          center: project.camera.location,
          selected: objects.map((object) => object.isSelected),
        });
      }),
    },
  };
  return { project, objects, screen, drawn };
}

describe("board snapshot", () => {
  const sizes: [number, number][] = [];
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(() => ({}) as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done) {
    sizes.push([this.width, this.height]);
    done(new Blob(["png"], { type: "image/png" }));
  });
  afterEach(() => sizes.splice(0));

  it.each(["topLeft", "bottomRight"])(
    "only extends the height on the title side in %s snapshots",
    async (imageLabelCorner) => {
      const { project, objects, drawn } = fakeBoard([new Rectangle(new Vector(100, 100), new Vector(200, 100))]);
      Object.assign(objects[0], { imageLabel: "脑电", imageLabelCorner });
      Object.assign(project, { textRenderer: { layoutClampedLines: () => ["脑电"] } });
      await renderBoardImage(project as unknown as Project);
      // 图片和导出的宽度不变，仅在一侧为标题行、外边距和图文间距增高。
      const title = 32 * 1.4 + 6 + 4;
      expect(sizes).toEqual([[496, Math.round((148 + title) * 2)]]);
      expect(drawn[0].center.x).toBe(200);
      expect(drawn[0].center.y).toBeCloseTo(150 + (imageLabelCorner === "topLeft" ? -title : title) / 2);
    },
  );

  it("draws just the given objects at double size with a margin, hides selection, then puts everything back", async () => {
    const { project, objects, screen, drawn } = fakeBoard([
      new Rectangle(new Vector(100, 100), new Vector(200, 100)),
      new Rectangle(new Vector(5000, 5000), new Vector(10, 10)),
    ]);
    const blob = await renderBoardImage(project as unknown as Project, { objects: [objects[0]] as never });

    expect(blob?.type).toBe("image/png");
    // 200×100 四周各留 24，再放大一倍
    expect(sizes).toEqual([[496, 296]]);
    expect(drawn).toHaveLength(1);
    expect(drawn[0].only).toEqual(new Set([objects[0]]));
    expect(drawn[0].scale).toBe(2);
    expect(drawn[0].center).toEqual(new Vector(200, 150));
    expect(drawn[0].selected).toEqual([false, false]);
    // 底色不透明，不跟窗口的透明度走
    expect(drawn[0].background?.a).toBe(1);

    expect(project.canvas).toEqual(screen);
    expect(project.renderer).toMatchObject({ w: 800, h: 600 });
    expect(project.camera).toEqual({ currentScale: 0.5, targetScale: 0.6, location: new Vector(7, 8) });
    expect(objects.map((object) => object.isSelected)).toEqual([true, false]);
  });

  it("shrinks a large board to the size limit and can leave the background out", async () => {
    const { project, drawn } = fakeBoard([new Rectangle(new Vector(0, 0), new Vector(9952, 4952))]);
    await renderBoardImage(project as unknown as Project, { maxSide: 2000, transparent: true });

    expect(sizes).toEqual([[2000, 1000]]);
    expect(drawn[0].only).toBeNull();
    expect(drawn[0].scale).toBe(0.2);
    expect(drawn[0].background).toBeNull();
  });

  it("puts the board back even when drawing fails, and draws nothing for an empty board", async () => {
    const { project, screen } = fakeBoard([new Rectangle(new Vector(0, 0), new Vector(10, 10))]);
    project.renderer.renderStageForSnapshot.mockImplementation(() => {
      throw new Error("boom");
    });
    await expect(renderBoardImage(project as unknown as Project)).rejects.toThrow("boom");
    expect(project.canvas).toEqual(screen);
    expect(project.camera.currentScale).toBe(0.5);

    const empty = fakeBoard([]);
    expect(await renderBoardImage(empty.project as unknown as Project)).toBeNull();
    expect(empty.drawn).toEqual([]);
  });

  it("waits for an inspiration card's cover to decode before drawing it", async () => {
    const { project, objects } = fakeBoard([new Rectangle(new Vector(0, 0), new Vector(280, 260))]);
    let looks = 0;
    const card = Object.assign(Object.create(InspirationCardNode.prototype) as object, objects[0], {
      attachmentId: "cover",
      bitmap: undefined as object | undefined,
      ensureCover: () => {
        looks += 1;
        // 第二次看的时候才解出来
        if (looks === 2) card.bitmap = {};
      },
    });
    objects[0] = card;
    project.attachments.set("cover", new Blob(["png"]));
    let bitmapWhenDrawn: object | undefined;
    project.renderer.renderStageForSnapshot.mockImplementation(() => {
      bitmapWhenDrawn = card.bitmap;
    });

    await renderBoardImage(project as unknown as Project);
    expect(looks).toBe(2);
    expect(bitmapWhenDrawn).toEqual({});
  });

  it("releases the live viewport before encoding and never restores over a later edit", async () => {
    const section = new Rectangle(new Vector(100, 200), new Vector(1920, 920));
    const elsewhere = new Rectangle(new Vector(4000, 4000), new Vector(20, 20));
    const { project, screen, objects, drawn } = fakeBoard([section, elsewhere]);
    const ensureCover = vi.fn();
    objects[1] = Object.assign(Object.create(InspirationCardNode.prototype) as object, objects[1], {
      attachmentId: "far",
      ensureCover,
    });
    project.attachments.set("far", new Blob(["far"]));
    const encoders: BlobCallback[] = [];
    const canvases: HTMLCanvasElement[] = [];
    const encode = function (this: HTMLCanvasElement, done: BlobCallback) {
      encoders.push(done);
      canvases.push(this);
    };
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(encode).mockImplementationOnce(encode);
    const first = GenerateScreenshot.generateFromActiveProject(project as unknown as Project, section, 1600);
    await vi.waitFor(() => expect(encoders).toHaveLength(1));
    expect(project.canvas).toEqual(screen);
    expect(project.camera.currentScale).toBe(0.5);
    expect(objects[0].isSelected).toBe(true);
    expect(drawn[0].center).toEqual(section.center);
    expect(drawn[0].scale).toBe(0.8);
    expect(canvases[0]).toMatchObject({ width: 1600, height: 800 });
    const second = GenerateScreenshot.generateFromActiveProject(project as unknown as Project, section, 960);
    await vi.waitFor(() => expect(encoders).toHaveLength(2));
    expect(canvases[1]).toMatchObject({ width: 960, height: 480 });
    expect(ensureCover).not.toHaveBeenCalled();
    project.camera.currentScale = 0.9;
    objects[0].isSelected = false;
    encoders[1](new Blob(["second"]));
    encoders[0](new Blob(["first"]));
    expect((await first).size).toBe(5);
    expect((await second).size).toBe(6);
    expect(project.canvas).toEqual(screen);
    expect(project.camera.currentScale).toBe(0.9);
    expect(objects[0].isSelected).toBe(false);
    expect(canvases.map((canvas) => canvas.width)).toEqual([0, 0]);
  });

  it("preserves a PNG security error so a separate retry can request text formulas", async () => {
    const section = new Rectangle(Vector.getZero(), new Vector(500, 300));
    const { project, screen } = fakeBoard([section]);
    const error = new DOMException("Canvas is not origin-clean", "SecurityError");
    vi.mocked(HTMLCanvasElement.prototype.toBlob).mockImplementationOnce(() => {
      throw error;
    });
    const board = project as unknown as Project;
    await expect(GenerateScreenshot.generateFromActiveProject(board, section)).rejects.toBe(error);
    expect(project.canvas).toEqual(screen);
    expect(project.camera.targetScale).toBe(0.6);
    await GenerateScreenshot.generateFromActiveProject(board, section, 960, { mathAsText: true });
    expect(project.renderer.renderStageForSnapshot).toHaveBeenLastCalledWith(null, expect.anything(), true);
  });

  it("rejects invalid viewports, missing contexts and empty encodings", async () => {
    const section = new Rectangle(Vector.getZero(), new Vector(500, 300));
    const { project, screen } = fakeBoard([section]);
    const capture = (limit = 1600) =>
      GenerateScreenshot.generateFromActiveProject(project as unknown as Project, section, limit);
    await expect(capture(NaN)).rejects.toThrow("screenshot.bounds");
    vi.mocked(HTMLCanvasElement.prototype.getContext).mockReturnValueOnce(null);
    await expect(capture()).rejects.toThrow("screenshot.context");
    vi.mocked(HTMLCanvasElement.prototype.toBlob)
      .mockImplementationOnce((done) => done(null))
      .mockImplementationOnce((done) => done(new Blob()));
    await expect(capture()).rejects.toThrow("screenshot.empty");
    await expect(capture()).rejects.toThrow("screenshot.empty");
    expect(project.canvas).toEqual(screen);
  });

  it("releases the temporary reference board even if the requested section disappeared", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => undefined);
    try {
      expect(await GenerateScreenshot.generateSection("board.prg", "missing", 960, "/example")).toBeUndefined();
      expect(log).toHaveBeenCalledWith(expect.stringContaining("missing"));
      expect(dispose).toHaveBeenCalledOnce();
    } finally {
      log.mockRestore();
    }
  });
});
