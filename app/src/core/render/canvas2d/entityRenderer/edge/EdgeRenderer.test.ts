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

it.each([8, 16, 48])("draws a filled swallowtail of size %i on the board and in SVG", (size) => {
  const draw = vi.fn();
  const renderer = new EdgeRenderer({
    renderer: { transformWorld2View: (value: Vector) => value },
    shapeRenderer: { renderPolygonAndFill: draw },
  } as never);
  const tip = new Vector(100, 50);
  const direction = new Vector(1, 0);
  renderer.renderArrowByType(tip, Vector.getZero(), direction, size, Color.Black, "default", size / 8);
  const [points, fill, , strokeWidth] = draw.mock.calls[0] as [Vector[], Color, Color, number];
  expect(fill).toBe(Color.Black);
  expect(strokeWidth).toBe(0);
  expect(points).toHaveLength(4);
  const [head, upper, notch, lower] = points;
  expect(head).toEqual(tip);
  expect(upper.x).toBeCloseTo(tip.x - size * Math.cos(Math.PI / 12));
  expect(upper.y).toBeCloseTo(tip.y - size * Math.sin(Math.PI / 12));
  expect(notch).toEqual(new Vector(tip.x - size / 2, tip.y));
  expect(lower.x).toBeCloseTo(upper.x);
  expect(lower.y - tip.y).toBeCloseTo(tip.y - upper.y);

  const svg = renderer.generateArrowHeadSvg(tip, direction, size, Color.Black) as ReactElement<{
    points: string;
    fill: string;
  }>;
  expect(svg.type).toBe("polygon");
  expect(svg.props.fill).toBe(fill.toString());
  expect(svg.props.points).toBe(points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`).join(" "));
});
