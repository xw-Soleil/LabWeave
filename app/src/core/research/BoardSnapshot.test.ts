// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

vi.mock("@/core/stage/stageObject/entity/FileCardNode", () => ({ FileCardNode: class {} }));
vi.mock("@/core/stage/stageObject/entity/ImageNode", () => ({ ImageNode: class {} }));
vi.mock("@/core/stage/stageObject/entity/InspirationCardNode", () => ({ InspirationCardNode: class {} }));

import type { Project } from "@/core/Project";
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
});
