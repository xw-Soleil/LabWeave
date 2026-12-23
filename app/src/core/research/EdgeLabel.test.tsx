import type { Project } from "@/core/Project";
import { Color, Vector } from "@graphif/data-structures";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({ Settings: { defaultFontFamily: "sans-serif" } }));
vi.mock("@/utils/font", () => ({
  resolveFontFamily: () => "sans-serif",
  // 一个字一个字宽
  getMultiLineTextSize: (text: string, size: number, lineHeight: number) => {
    const lines = text.split("\n");
    return new Vector(Math.max(...lines.map((line) => line.length)) * size, lines.length * size * lineHeight);
  },
}));

import { Rectangle } from "@graphif/shapes";
import { cardLookOf, edgeTextColorOf } from "./CardLook";
import { edgeLabelBox, edgeLabelInputStyle, edgeLabelSvg, renderEdgeLabel } from "./EdgeLabel";

const edge = (text: string, color = Color.Transparent) => ({
  text,
  textFontSize: 20,
  color,
  textRectangle: new Rectangle(new Vector(80, 90), new Vector(40, 20)),
});

function setup(currentScale = 1) {
  const drawn: string[] = [];
  const ctx = {
    ...Object.fromEntries(
      ["beginPath", "moveTo", "arcTo", "closePath", "fill", "stroke"].map((name) => [
        name,
        vi.fn(() => void drawn.push(name)),
      ]),
    ),
    fillStyle: "",
    strokeStyle: "",
    lineWidth: 0,
  };
  const project = {
    canvas: { ctx, viewToClient: (at: Vector) => at.add(new Vector(5, 7)), viewToClientScale: () => new Vector(1, 1) },
    camera: { currentScale },
    renderer: { transformWorld2View: (at: Vector) => at.multiply(currentScale) },
    stageStyleManager: {
      currentStyle: { Background: Color.White, StageObjectBorder: Color.Black, CollideBoxSelected: Color.Blue },
    },
    textRenderer: { renderMultiLineTextFromCenter: vi.fn(() => void drawn.push("text")) },
  };
  return {
    project: project as unknown as Project,
    ctx,
    drawn,
    text: project.textRenderer.renderMultiLineTextFromCenter,
  };
}

describe("连线上的字", () => {
  it("圆条比字大一圈，正中间对着字的中心，几行字就跟着变高", () => {
    const one = edgeLabelBox(edge("训练"), new Vector(100, 100));
    expect(one.center).toEqual(new Vector(100, 100));
    expect(one.size).toEqual(new Vector(2 * 20 + 28, 24 + 10));
    expect(edgeLabelBox(edge("训练\n和评测"), new Vector(100, 100)).size).toEqual(new Vector(3 * 20 + 28, 48 + 10));
  });

  it("先画圆条再写字，跟着画布一起缩放；没有字就什么都不画", () => {
    const { project, ctx, drawn, text } = setup(0.5);
    renderEdgeLabel(project, edge("  "), new Vector(100, 100));
    expect(drawn).toEqual([]);

    renderEdgeLabel(project, edge("训练"), new Vector(100, 100));
    expect(drawn.slice(-3)).toEqual(["fill", "stroke", "text"]);
    expect(ctx.fillStyle).toBe(Color.White.toString());
    expect(ctx.strokeStyle).toBe(cardLookOf(project, Color.Transparent).border.toString());
    const { mock } = vi.mocked((ctx as unknown as CanvasRenderingContext2D).arcTo);
    // 68 × 34 的圆条缩到一半，两头是半圆
    expect(mock.calls[0]).toEqual([67, 41.5, 67, 58.5, 8.5]);
    expect(text).toHaveBeenCalledExactlyOnceWith(
      "训练",
      new Vector(50, 50),
      10,
      Infinity,
      edgeTextColorOf(project, edge("训练")),
      1.2,
    );
  });

  it("设了颜色的线，字用线的颜色", () => {
    const { project, text } = setup();
    renderEdgeLabel(project, edge("训练", Color.Red), new Vector(0, 0));
    expect(text.mock.lastCall).toContain(Color.Red);
  });

  it("改字的输入框盖在圆条正中间，画布缩得很小时字也看得清", () => {
    const style = edgeLabelInputStyle(setup().project, edge("训练"));
    expect(style).toMatchObject({ left: "105.00px", top: "107.00px", transform: "translate(-50%, -50%)" });
    expect(style.fontSize).toBe("20.00px");
    expect(edgeLabelInputStyle(setup(0.2).project, edge("训练")).fontSize).toBe("12.00px");
  });

  it("导出的 SVG 里也有圆条，每行字单独放，都居中", () => {
    const { project } = setup();
    expect(edgeLabelSvg(project, edge(""), new Vector(0, 0))).toBeNull();
    const svg = renderToStaticMarkup(<svg>{edgeLabelSvg(project, edge("训练\n和评测"), new Vector(100, 100))}</svg>);
    expect(svg).toContain('<rect x="56" y="71" width="88" height="58" rx="17"');
    expect([...svg.matchAll(/<tspan x="100" y="([\d.]+)">([^<]+)/g)].map(([, y, line]) => [Number(y), line])).toEqual([
      [100 - 12 + 7, "训练"],
      [100 + 12 + 7, "和评测"],
    ]);
  });
});
