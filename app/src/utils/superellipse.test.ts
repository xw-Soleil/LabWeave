import { describe, expect, it, vi } from "vitest";
import { superellipseRect, superellipseSvgPath } from "./superellipse";

describe("canvas and SVG rounded rectangles", () => {
  it("uses circular arcs in both renderers", () => {
    const ctx = { moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), rect: vi.fn(), roundRect: vi.fn() };
    superellipseRect(ctx, 10, 20, 100, 60, 12);
    expect(ctx.roundRect).toHaveBeenCalledWith(10, 20, 100, 60, 12);
    expect(ctx.lineTo).not.toHaveBeenCalled();
    expect(superellipseSvgPath(10, 20, 100, 60, 12)).toEqual(
      "M22 20H98A12 12 0 0 1 110 32 V68A12 12 0 0 1 98 80 H22A12 12 0 0 1 10 68 V32A12 12 0 0 1 22 20Z",
    );
  });

  it("uses the same circular geometry when roundRect is unavailable", () => {
    const ctx = { moveTo: vi.fn(), lineTo: vi.fn(), closePath: vi.fn(), rect: vi.fn() };
    superellipseRect(ctx, 10, 20, 100, 60, 12);
    for (const [x, y] of ctx.lineTo.mock.calls) {
      expect(x).toBeGreaterThanOrEqual(10);
      expect(x).toBeLessThanOrEqual(110);
      expect(y).toBeGreaterThanOrEqual(20);
      expect(y).toBeLessThanOrEqual(80);
    }
    for (const [x, y] of ctx.lineTo.mock.calls.slice(0, 33)) {
      expect(Math.hypot(x - 98, y - 68)).toBeCloseTo(12, 10);
    }
    expect(ctx.closePath).toHaveBeenCalledOnce();
  });
  it("clamps oversized corners, handles negative dimensions and preserves square corners", () => {
    expect(superellipseSvgPath(100, 60, -100, -60, 999)).toBe(superellipseSvgPath(0, 0, 100, 60, 30));
    expect(superellipseSvgPath(0, 0, 100, 60, 0)).toBe("M0 0h100v60h-100Z");
  });
});
