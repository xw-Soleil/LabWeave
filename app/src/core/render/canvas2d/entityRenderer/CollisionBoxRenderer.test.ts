import { describe, expect, it, vi } from "vitest";
import { Color, Vector } from "@graphif/data-structures";
import { Line, Rectangle } from "@graphif/shapes";
import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { NODE_ROUNDED_RADIUS: 8 } }));
vi.mock("@/core/service/Settings", () => ({ Settings: { enableCollisionBoxAutoWidth: true } }));

import { CollisionBoxRenderer } from "./CollisionBoxRenderer";

describe("rectangle collision outlines", () => {
  it.each([
    { zoom: 0.05, padding: 0.5, stroke: 1 },
    { zoom: 0.1, padding: 0.5, stroke: 1 },
    { zoom: 0.101, padding: 0.505, stroke: 1.01 },
    { zoom: 0.15, padding: 0.75, stroke: 1.5 },
    { zoom: 0.2, padding: 1, stroke: 2 },
    { zoom: 1, padding: 1, stroke: 2 },
    { zoom: 2, padding: 1, stroke: 2 },
    { zoom: 4, padding: 1, stroke: 2 },
  ])("keeps nodes and titled sections close to their bounds at $zoom", ({ zoom, padding, stroke }) => {
    const draw = vi.fn();
    const renderer = new CollisionBoxRenderer({
      camera: { currentScale: zoom, isDefaultZoom: () => zoom > 0.1 && zoom < 4 },
      renderer: { transformWorld2View: (point: Vector) => point.multiply(zoom) },
      shapeRenderer: { renderRect: draw, renderDashedRect: draw },
    } as unknown as Project);
    const box = new Rectangle(new Vector(100, 200), new Vector(300, 60));
    renderer.render(new CollisionBox([box]), Color.White);
    renderer.render(
      new CollisionBox([...box.getBoundingLines(), new Rectangle(box.location, Vector.same(50))]),
      Color.White,
      true,
    );
    expect(draw).toHaveBeenCalledTimes(2);
    for (const [view, , , width, radius] of draw.mock.calls) {
      expect(view.left).toBeCloseTo(100 * zoom - padding);
      expect(view.bottom).toBeCloseTo(260 * zoom + padding);
      expect(view.height).toBeCloseTo(60 * zoom + 2 * padding);
      expect(width).toBeCloseTo(stroke);
      expect(radius).toBeCloseTo(12 * zoom + padding);
    }
  });

  it("keeps the configured fixed stroke when automatic width is disabled", () => {
    const draw = vi.fn();
    const renderer = new CollisionBoxRenderer({
      camera: { currentScale: 0.05 },
      renderer: { transformWorld2View: (point: Vector) => point.multiply(0.05) },
      shapeRenderer: { renderRect: draw },
    } as unknown as Project);
    const previous = Settings.enableCollisionBoxAutoWidth;
    try {
      Settings.enableCollisionBoxAutoWidth = false;
      renderer.render(new CollisionBox([new Rectangle(Vector.getZero(), Vector.same(100))]), Color.White);
      expect(draw.mock.calls[0][0].width).toBeCloseTo(7);
      expect(draw.mock.calls[0][3]).toBe(2);
    } finally {
      Settings.enableCollisionBoxAutoWidth = previous;
    }
  });
});

describe("line collision outlines", () => {
  it.each([0.25, 1, 4])("keeps selection and hover concentric with the card at %sx zoom", (scale) => {
    const shapeRenderer = { renderRect: vi.fn(), renderDashedRect: vi.fn() };
    const renderer = new CollisionBoxRenderer({
      shapeRenderer,
      camera: { currentScale: scale },
      renderer: { transformWorld2View: (point: Vector) => point.multiply(scale) },
    } as unknown as Project);
    const box = new CollisionBox([new Rectangle(Vector.getZero(), new Vector(200, 80))]);
    renderer.render(box, Color.Blue);
    renderer.render(box, Color.Blue, true);
    for (const draw of [shapeRenderer.renderRect, shapeRenderer.renderDashedRect]) {
      const [frame, , , , radius] = draw.mock.calls[0];
      expect(frame.width).toBe(200 * scale + 2);
      expect(radius).toBe(12 * scale + 1);
    }
  });

  it("strokes a closed outline once without overlapping segment passes or bridging separate paths", () => {
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      setLineDash: vi.fn(),
      lineWidth: 0,
    };
    const renderer = new CollisionBoxRenderer({
      canvas: { ctx },
      camera: { currentScale: 0.1, isDefaultZoom: () => false },
      renderer: { transformWorld2View: (point: Vector) => point.multiply(0.1) },
    } as unknown as Project);
    const points = [new Vector(0, 0), new Vector(100, 0), new Vector(50, 100), new Vector(0, 0)];
    renderer.render(
      new CollisionBox([
        new Line(points[0], points[1]),
        new Line(points[1], points[2]),
        new Line(points[2], points[3]),
        new Line(new Vector(200, 200), new Vector(300, 300)),
      ]),
      Color.White.toNewAlpha(0.5),
    );
    expect(ctx.beginPath).toHaveBeenCalledOnce();
    expect(ctx.stroke).toHaveBeenCalledOnce();
    expect(ctx.moveTo.mock.calls).toEqual([
      [0, 0],
      [20, 20],
    ]);
    expect(ctx.lineTo.mock.calls).toEqual([
      [10, 0],
      [5, 10],
      [0, 0],
      [30, 30],
    ]);
    expect(ctx.lineWidth).toBe(1);
    expect(ctx.setLineDash).toHaveBeenCalledWith([]);
    expect(ctx.restore).toHaveBeenCalledOnce();
  });
});
