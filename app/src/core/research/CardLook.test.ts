import type { Project } from "@/core/Project";
import { StageStyle } from "@/core/service/feedbackService/stageStyle/stageStyle";
import { Themes } from "@/core/service/Themes";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it, vi } from "vitest";
import {
  cardLook,
  cornerRadius,
  edgeColorOf,
  edgeTextColorOf,
  onCanvas,
  pictureRadius,
  renderCard,
  sectionBorder,
  sectionFill,
  sectionInk,
  sectionRadius,
  sectionWash,
  textNodeLookOf,
} from "./CardLook";

vi.mock("@/utils/font", () => ({ camelCaseToDashCase: vi.fn() }));

const themes = Themes.builtinThemes.map(({ metadata: { id } }) => ({ id, style: StageStyle.styleFromTheme(id) }));
const light = themes.find(({ id }) => id === "research-light")!.style;
const dark = themes.find(({ id }) => id === "research-dark")!.style;

/** 用户手上的颜色：淡的、饱和的、深的、半透明的都有 */
const COLORS = [
  new Color(202, 235, 215),
  new Color(219, 234, 254),
  new Color(254, 243, 199),
  new Color(239, 68, 68),
  new Color(34, 197, 94),
  new Color(59, 130, 246),
  new Color(250, 204, 21),
  new Color(128, 128, 128),
  new Color(30, 58, 138),
  new Color(0, 0, 0),
  new Color(239, 68, 68, 0.3),
  new Color(34, 197, 94, 0.5),
];

function contrast(one: Color, other: Color): number {
  const luminance = (color: Color) => {
    const [r, g, b] = [color.r, color.g, color.b].map((value) => {
      const rate = value / 255;
      return rate <= 0.03928 ? rate / 12.92 : ((rate + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [high, low] = [luminance(one), luminance(other)].sort((a, b) => b - a);
  return (high + 0.05) / (low + 0.05);
}

const projectOf = (style: typeof light, scale = 1) => {
  const shapeRenderer = {
    renderRect: vi.fn<(rect: Rectangle, fill: Color, border: Color, width: number, radius: number) => void>(),
    renderDashedRect: vi.fn<(rect: Rectangle, fill: Color, border: Color, width: number, radius: number) => void>(),
  };
  const project = { camera: { currentScale: scale }, stageStyleManager: { currentStyle: style }, shapeRenderer };
  return { shapeRenderer, project: project as unknown as Project };
};

describe("卡片的样子", () => {
  it.each([
    {
      name: "暖灰纸面",
      style: light,
      canvas: ["#f7f7f5", "#dcdbd6"],
      card: ["#ffffff", "#c5c4bd", "#302f2b"],
      heading: ["#f1d6d4", "#b58d89", "#442e2d"],
      section: ["#ecede9", "#d9dad6", "#575753"],
      lines: ["#514f49", "#797872"],
    },
    {
      name: "夜幕-铂银",
      style: dark,
      canvas: ["#191a1d", "#343538"],
      card: ["#2c2d32", "#44454d", "#ebeae8"],
      heading: ["#32343c", "#565a67", "#f4f3ef"],
      section: ["#222327", "#3f4045", "#e1e3ec"],
      lines: ["#cacbd2", "#9598a2"],
    },
  ])("$name 的画布、卡片、分组和连线与色板一致", ({ style, canvas, card, heading, section, lines }) => {
    const { project } = projectOf(style);
    const color = Color.Transparent;
    const colors = (values: string[]) => values.map((value) => Color.fromCss(value));
    expect([style.Background, style.GridNormal]).toEqual(colors(canvas));
    const plain = textNodeLookOf(project, { color, fontScaleLevel: 0 });
    expect([plain.fill, plain.border, plain.text]).toEqual(colors(card));
    const title = textNodeLookOf(project, { color, fontScaleLevel: 1 });
    expect([title.fill, title.border, title.text]).toEqual(colors(heading));
    const group = onCanvas(style, sectionFill(style, color));
    expect([group, sectionBorder(style, color, "solid"), sectionInk(style, color, group)]).toEqual(colors(section));
    const main = edgeColorOf(project, { color, source: { getBorderWidth: () => 4 } });
    const branch = edgeColorOf(project, { color, source: { getBorderWidth: () => 2 } });
    expect([main, branch]).toEqual(colors(lines));
    expect(edgeColorOf(project, { color })).toEqual(main);
    expect(textNodeLookOf(project, { color: Color.Red, fontScaleLevel: 2 }).fill).toEqual(Color.Red);
    expect(edgeColorOf(project, { color: Color.Red, source: { getBorderWidth: () => 2 } })).toBe(Color.Red);
  });

  it("浅色主题下没设颜色的卡片是白底、淡边、深字，和画布分得开", () => {
    const { fill, border, text } = cardLook(light, Color.Transparent);
    expect(fill).toEqual(Color.White);
    expect(light.Background).not.toEqual(Color.White);
    expect(contrast(border, fill)).toBeGreaterThan(1.15);
    expect(contrast(border, fill)).toBeLessThan(2);
    expect(contrast(text, fill)).toBeGreaterThan(10);
  });

  it("深色主题下卡片比画布亮一点，字是浅的", () => {
    const { fill, border, text } = cardLook(dark, Color.Transparent);
    expect(fill.r).toBeGreaterThan(dark.Background.r);
    expect(border.r).toBeGreaterThan(fill.r);
    expect(contrast(text, fill)).toBeGreaterThan(9);
  });

  it.each(themes)("主题 $id：什么颜色的卡片、分组都不透出画布，上面的字都看得清", ({ style }) => {
    const expectReadable = (ink: Color, base: Color) => {
      // 正红、正蓝上写白字，按公式算不到 4，看起来比黑字清楚
      const enough = ink.equals(Color.White) ? 3.6 : 4.5;
      expect(contrast(ink, base), `${ink} on ${base}`).toBeGreaterThan(enough);
    };
    for (const color of [Color.Transparent, ...COLORS]) {
      const look = cardLook(style, color);
      expect(look.fill.a).toBe(1);
      expect(look.border.a).toBe(1);
      expect(look.border).not.toEqual(look.fill);
      expectReadable(look.text, look.fill);

      const seen = onCanvas(style, sectionFill(style, color));
      expectReadable(sectionInk(style, color, seen), seen);
      const washed = onCanvas(style, sectionFill(style, color), sectionWash(style, color, 0.45));
      expectReadable(sectionInk(style, color, washed), washed);
    }
  });

  it.each(themes)("主题 $id：连线比字淡，又不会淡到看不见", ({ style }) => {
    const { project } = projectOf(style);
    const none = { color: Color.Transparent };
    const line = contrast(edgeColorOf(project, none), style.Background);
    expect(line).toBeGreaterThan(2);
    expect(line).toBeLessThan(contrast(cardLook(style, Color.Transparent).text, style.Background));
    expect(contrast(edgeTextColorOf(project, none), style.Background)).toBeGreaterThanOrEqual(line);
    expect(edgeColorOf(project, { color: Color.Red })).toBe(Color.Red);
    expect(edgeTextColorOf(project, { color: Color.Red })).toBe(Color.Red);
  });

  it("同一个主题下同样的颜色不重算；换了主题跟着变", () => {
    expect(cardLook(light, new Color(202, 235, 215))).toBe(cardLook(light, new Color(202, 235, 215)));
    expect(cardLook(light, Color.Transparent)).not.toEqual(cardLook(dark, Color.Transparent));
  });

  it("分组套分组时，里面的比外面深一点", () => {
    const fill = sectionFill(light, Color.Transparent);
    const outer = onCanvas(light, fill);
    const inner = onCanvas(light, fill, fill);
    expect(outer.r).toBeLessThan(light.Background.r);
    expect(inner.r).toBeLessThan(outer.r);
    expect(sectionBorder(light, Color.Transparent, "none").a).toBe(0);
  });
});

describe("画一张卡片", () => {
  const rect = new Rectangle(new Vector(10, 20), new Vector(200, 80));

  it("白卡片先画阴影再画卡片；设了颜色的、缩得很小的没有阴影", () => {
    const { project, shapeRenderer } = projectOf(light);
    const plain = cardLook(light, Color.Transparent);
    renderCard(project, rect, plain);
    const { calls } = shapeRenderer.renderRect.mock;
    expect(calls.length).toBeGreaterThan(1);
    expect(calls.slice(0, -1).every(([, fill]) => fill.a < 0.05)).toBe(true);
    expect(calls.at(-1)).toEqual([rect, plain.fill, plain.border, 1.5, 12]);

    const tinted = projectOf(light);
    renderCard(tinted.project, rect, cardLook(light, COLORS[0]));
    expect(tinted.shapeRenderer.renderRect).toHaveBeenCalledOnce();

    const far = projectOf(light, 0.2);
    renderCard(far.project, rect, plain);
    expect(far.shapeRenderer.renderRect).toHaveBeenCalledOnce();
    // 缩得再小边也有 1 像素，圆角跟着变小
    expect(far.shapeRenderer.renderRect.mock.calls[0].slice(3)).toEqual([1, cornerRadius(far.project)]);
    expect(cornerRadius(far.project)).toBeLessThan(8);
  });

  it.each([0.1, 0.45, 0.625, 1, 2, 8, 20])("缩放到 %s 倍时卡片、分组和图片的圆角与尺寸保持相同比例", (scale) => {
    const { project, shapeRenderer } = projectOf(light, scale);
    const frame = new Rectangle(rect.location.multiply(scale), rect.size.multiply(scale));
    const plain = cardLook(light, Color.Transparent);
    renderCard(project, frame, plain);
    const solid = shapeRenderer.renderRect.mock.calls.at(-1)![4];
    renderCard(project, frame, plain, { borderStyle: "dashed" });
    const dashed = shapeRenderer.renderDashedRect.mock.calls[0][4];
    expect(solid / frame.height).toBeCloseTo(12 / 80);
    expect(dashed).toBe(solid);
    expect(sectionRadius(project) / scale).toBeCloseTo(20);
    expect(pictureRadius(project) / scale).toBeCloseTo(10);
  });

  it("虚线边比实线边深，看得出是虚线；没有边的不画边也不画阴影", () => {
    for (const color of [Color.Transparent, COLORS[0]]) {
      const look = cardLook(light, color);
      const dashed = projectOf(light);
      renderCard(dashed.project, rect, look, { borderStyle: "dashed" });
      const [, , border] = dashed.shapeRenderer.renderDashedRect.mock.calls[0];
      expect(contrast(border, look.fill)).toBeGreaterThan(contrast(look.border, look.fill) + 0.5);

      const bare = projectOf(light);
      renderCard(bare.project, rect, look, { borderStyle: "none" });
      expect(bare.shapeRenderer.renderRect).toHaveBeenCalledOnce();
      expect(bare.shapeRenderer.renderRect.mock.calls[0][2].a).toBe(0);
    }
  });
});
