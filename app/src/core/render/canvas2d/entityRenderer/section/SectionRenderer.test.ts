// @vitest-environment jsdom
import type { Project } from "@/core/Project";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 12 },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: { sectionBackgroundFillMode: "titleOnly" } }));
vi.mock("@/utils/font", async (importActual) => ({
  ...(await importActual<typeof import("@/utils/font")>()),
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector(text.length * size, size),
}));

import { WASH_ALPHA } from "@/core/research/SectionNames";
import { setNameEdgesProvider } from "@/core/research/ViewInsets";
import { SectionRenderer } from "./SectionRenderer";

function setup(scale: number) {
  const order: string[] = [];
  const project = {
    camera: { currentScale: scale },
    canvas: {
      element: { isConnected: true },
      ctx: { save: vi.fn(), beginPath: vi.fn(), rect: vi.fn(), clip: vi.fn(), restore: vi.fn() },
    },
    renderer: { forSnapshot: false, transformWorld2View: (point: Vector) => point.multiply(scale) },
    references: { sections: {} },
    stageStyleManager: {
      currentStyle: { Background: Color.White, StageObjectBorder: Color.Black, CollideBoxSelected: Color.Blue },
    },
    shapeRenderer: {
      renderRect: vi.fn<(...args: unknown[]) => void>(() => void order.push("rect")),
      renderDashedRect: vi.fn<(...args: unknown[]) => void>(() => void order.push("rect")),
    },
    curveRenderer: { renderSolidLine: vi.fn() },
    collisionBoxRenderer: { render: vi.fn(() => void order.push("selection")) },
    textRenderer: {
      renderText: vi.fn(() => void order.push("text")),
      renderMultiLineTextFromCenterWithStroke: vi.fn(() => void order.push("text")),
    },
  };
  const section = (values: Partial<Record<keyof Section, unknown>> = {}) =>
    ({
      text: "title",
      color: Color.Red,
      borderStyle: "solid",
      parentSection: null,
      sectionDepth: 0,
      rectangle: new Rectangle(Vector.getZero(), new Vector(800, 400)),
      isSelected: false,
      getResizeHandles: () => [],
      ...values,
    }) as unknown as Section;
  return { project, order, section, renderer: new SectionRenderer(project as unknown as Project) };
}

describe("分组的画法", () => {
  it("标题条从完整的外框里裁出来，窄条的圆角不突出外框", () => {
    const { project, section, renderer } = setup(0.1);
    renderer.renderBackgroundColor(section({ rectangle: new Rectangle(new Vector(100, 200), new Vector(800, 400)) }));
    const { ctx } = project.canvas;
    const [x, y, width, height] = ctx.rect.mock.calls[0];
    expect([x, y, width]).toEqual([10, 20, 80]);
    expect(height).toBeCloseTo(6);
    expect(ctx.clip).toHaveBeenCalledOnce();
    const [frame, , , , radius] = project.shapeRenderer.renderRect.mock.calls[0];
    expect((frame as Rectangle).size).toEqual(new Vector(80, 40));
    expect(radius).toBe(12);
  });

  it.each([0.1, 0.25, 1, 2])("缩放 %s 时最外层的边线至少 1 像素", (scale) => {
    for (const borderStyle of ["solid", "dashed"]) {
      for (const nested of [false, true]) {
        const { project, section, renderer } = setup(scale);
        // 没起名字的不蒙，也没有名字条：只剩边线
        renderer.render(section({ borderStyle, text: "", parentSection: nested ? section({ text: "" }) : null }));
        const { renderRect, renderDashedRect } = project.shapeRenderer;
        const call = (borderStyle === "solid" ? renderRect : renderDashedRect).mock.calls[0];
        expect(call[3]).toBe(nested ? 2 * scale : Math.max(1, 2 * scale));
      }
    }
  });

  it("近处的名字和选中框跟着框一起画，不用再画一层", () => {
    const { project, order, section, renderer } = setup(1);
    const near = section({ isSelected: true });
    expect(renderer.render(near)).toBe(false);
    expect(order).toEqual(["rect", "text", "selection"]);
    expect(renderer.renderName(near, false)).toBe(false);
    expect(renderer.renderName(near, true)).toBe(false);
    expect(project.collisionBoxRenderer.render).toHaveBeenCalledOnce();
  });

  it("蒙住时底色半透明，盖在卡片上面，选中框再盖在底色上面，只画一次", () => {
    const { project, order, section, renderer } = setup(0.2);
    const far = section({ isSelected: true });
    expect(renderer.render(far)).toBe(true);
    expect(order).toEqual(["rect"]);
    order.length = 0;
    expect(renderer.renderName(far, true)).toBe(false);
    expect(renderer.renderName(far, false)).toBe(true);
    expect(order).toEqual(["rect", "text", "selection"]);
    const wash = project.shapeRenderer.renderRect.mock.lastCall![1] as Color;
    expect(wash.a).toBe(WASH_ALPHA);
    expect(wash.a).toBeLessThan(1);
  });

  it("缩小后比平时高的名字条也是半透明的，压着的第一排卡片看得见；停在画布上边的才不透明，等标记画完再画", () => {
    const { project, section, renderer } = setup(0.3);
    const far = section();
    expect(renderer.render(far)).toBe(true);
    expect(renderer.renderName(far, true)).toBe(false);
    expect(renderer.renderName(far, false)).toBe(true);
    expect((project.shapeRenderer.renderRect.mock.lastCall![1] as Color).a).toBe(WASH_ALPHA);
    const [, , , height] = project.canvas.ctx.rect.mock.lastCall!;
    expect(height).toBe(24);

    setNameEdgesProvider(() => ({ left: 0, top: 40 }));
    expect(renderer.renderName(far, false)).toBe(false);
    expect(renderer.renderName(far, true)).toBe(true);
    expect((project.shapeRenderer.renderRect.mock.lastCall![1] as Color).a).toBe(1);
    setNameEdgesProvider(null);
  });

  it("改名字时底色还在，画布上不再写名字；在蒙住的分组里面的只画边线", () => {
    const { order, section, renderer } = setup(0.2);
    const editing = section({ isEditingTitle: true });
    renderer.render(editing);
    expect(renderer.renderName(editing, false)).toBe(true);
    expect(order).toEqual(["rect", "rect"]);
    order.length = 0;
    const inner = section({ parentSection: section(), sectionDepth: 1, isSelected: true });
    expect(renderer.render(inner)).toBe(false);
    expect(renderer.renderName(inner, false)).toBe(false);
    expect(order).toEqual(["rect", "selection"]);
  });
});
