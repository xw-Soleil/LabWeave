import { Color, Vector } from "@graphif/data-structures";
import type { ReactElement } from "react";
import { expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: vi.fn() } }));
vi.mock("./concrete/StraightEdgeRenderer", () => ({ StraightEdgeRenderer: class {} }));
vi.mock("./concrete/SymmetryCurveEdgeRenderer", () => ({ SymmetryCurveEdgeRenderer: class {} }));
vi.mock("./concrete/VerticalPolyEdgeRenderer", () => ({ VerticalPolyEdgeRenderer: class {} }));
vi.mock("./renderArcEdge", () => ({ renderArcEdge: vi.fn() }));
vi.mock("./renderCrEdge", () => ({ renderCrEdge: vi.fn() }));
vi.mock("@/core/research/ImageEdgeEndpoints", () => ({ hasEndpointHandle: vi.fn(), renderEndpointHandle: vi.fn() }));
vi.mock("@/core/stage/stageObject/association/ArcEdge", () => ({ ArcEdge: class {} }));
vi.mock("@/core/stage/stageObject/association/CubicCatmullRomSplineEdge", () => ({
  CubicCatmullRomSplineEdge: class {},
}));
vi.mock("@/core/stage/stageObject/association/LineEdge", () => ({ LineEdge: class {} }));
vi.mock("@/core/stage/stageObject/association/Edge", () => ({ Edge: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));

import { EdgeRenderer } from "./EdgeRenderer";

it("draws the default arrow as two strokes meeting at the tip, on the board and in exported SVG", () => {
  const draw = vi.fn();
  const renderer = new EdgeRenderer({
    camera: { currentScale: 1 },
    renderer: { transformWorld2View: (value: Vector) => value },
    canvas: { ctx: { save: vi.fn(), restore: vi.fn() } },
    curveRenderer: { renderSolidLineMultiple: draw },
  } as never);
  const tip = new Vector(100, 50);
  renderer.renderArrowHead(tip, new Vector(1, 0), 16, Color.Black);
  const [[one, middle, other]] = draw.mock.calls[0] as [Vector[]];
  expect(middle).toEqual(tip);
  expect(one.x).toBeLessThan(tip.x);
  expect(other.x).toBeCloseTo(one.x);
  expect(one.y - tip.y).toBeCloseTo(tip.y - other.y);
  expect(Math.abs(one.y - tip.y)).toBeGreaterThan(4);

  const svg = renderer.generateArrowHeadSvg(tip, new Vector(1, 0), 16, Color.Black) as ReactElement<{
    points: string;
    fill: string;
  }>;
  expect(svg.props.fill).toBe("none");
  const [first, second] = svg.props.points.split(" ");
  expect(second).toBe("100.0,50.0");
  expect(first).toBe(`${one.x.toFixed(1)},${one.y.toFixed(1)}`);
});
