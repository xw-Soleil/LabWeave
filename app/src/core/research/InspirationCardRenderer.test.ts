import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ protectingPrivacy: false, ignoreTextNodeTextRenderLessThanFontSize: 0 }));
vi.mock("@/core/service/Settings", () => ({ Settings: settings }));
vi.mock("@/core/service/controlService/MouseLocation", () => ({ MouseLocation: { vector: () => Vector.getZero() } }));
// 每个字 6 宽
vi.mock("@/utils/font", () => ({ getTextSize: (text: string) => new Vector(text.length * 6, 12) }));
vi.mock("@/utils/superellipse", () => ({ superellipseRect: vi.fn() }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key.replace(/^inspiration\./, "") } }));
import { renderInspirationCard } from "./InspirationCardRenderer";

vi.stubGlobal("Path2D", class {});

function fixture(overrides: Record<string, unknown> = {}) {
  const project = {
    camera: { currentScale: 1 },
    renderer: { transformWorld2View: (value: unknown) => value, transformView2World: (value: unknown) => value },
    stageStyleManager: {
      currentStyle: {
        Background: new Color(255, 255, 255),
        StageObjectBorder: new Color(20, 20, 20),
        CollideBoxSelected: new Color(80, 160, 255, 0.35),
        CollideBoxPreSelected: new Color(80, 160, 255, 0.2),
      },
    },
    textRenderer: {
      // 一段一行，不折行
      layoutClampedLines: (text: string, _size: number, _width: number, limit: number) =>
        text.split("\n").slice(0, limit),
      renderClampedMultiLineText: vi.fn(),
      renderText: vi.fn(),
      renderFittedText: vi.fn(),
    },
    sectionMethods: { isEntityCoveredByBigTitleSection: () => false },
    shapeRenderer: { renderRect: vi.fn() },
    collisionBoxRenderer: { render: vi.fn() },
    imageRenderer: { renderImageElement: vi.fn() },
    canvas: {
      ctx: {
        save: vi.fn(),
        restore: vi.fn(),
        beginPath: vi.fn(),
        clip: vi.fn(),
        rect: vi.fn(),
        translate: vi.fn(),
        scale: vi.fn(),
        stroke: vi.fn(),
      },
    },
  };
  const card = {
    kind: "idea",
    text: "换个损失函数\n先在小数据集上试",
    source: "Study With Me · YouTube · 1:30",
    tags: [] as string[],
    done: false,
    attachmentId: "cover",
    bitmap: { width: 1280, height: 720 } as { width: number; height: number } | undefined,
    ensureCover: vi.fn(),
    rectangle: new Rectangle(Vector.getZero(), new Vector(280, 260)),
    color: Color.Transparent,
    isSelected: false,
    collisionBox: { isContainsPoint: () => false },
    ...overrides,
  };
  return { project, card };
}

type Drawn = ReturnType<typeof fixture>["project"];
/** 种类、「已完成」和标签 */
const small = (project: Drawn) => project.textRenderer.renderText.mock.calls.map(([text]) => text);

describe("an inspiration card on a board", () => {
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });

  it("fills the top with the cover, cropping what doesn't fit, then the kind, text and source", () => {
    const { project, card } = fixture();
    renderInspirationCard(project as never, card as never);

    expect(card.ensureCover).toHaveBeenCalled();
    const [, location, scale] = project.imageRenderer.renderImageElement.mock.calls[0];
    // 1280×720 铺满 280×124：按宽缩放，上下各裁掉一截
    expect(scale).toBeCloseTo(280 / 1280);
    expect(location.x).toBeCloseTo(0);
    expect(location.y).toBeLessThan(0);
    expect(small(project)).toEqual(["kinds.idea"]);
    expect(project.textRenderer.renderClampedMultiLineText.mock.calls.map(([text]) => text)).toEqual([
      "换个损失函数",
      "先在小数据集上试",
    ]);
    expect(project.textRenderer.renderFittedText.mock.calls.map(([text]) => text)).toEqual([
      "Study With Me · YouTube · 1:30",
    ]);
    // 标题在封面下面
    expect(project.textRenderer.renderClampedMultiLineText.mock.calls[0][1].y).toBeGreaterThan(124);
  });

  it("shows as many tags as fit on the last line and counts the rest", () => {
    const tags = ["很长很长很长很长很长的标签一", "很长很长很长很长很长的标签二", "三", "四"];
    const alone = fixture({ source: "", tags: [...tags, "第五个比较长的标签"] });
    renderInspirationCard(alone.project as never, alone.card as never);
    expect(small(alone.project)).toEqual(["kinds.idea", `#${tags[0]}`, `#${tags[1]}`, "#三", "+2"]);

    // 有出处时写在它后面：标签最多占一半，出处省略到剩下的宽度
    const { project, card } = fixture({ tags });
    renderInspirationCard(project as never, card as never);
    expect(small(project)).toEqual(["kinds.idea", `#${tags[0]}`, "+3"]);
    const [, source, , sourceRoom] = project.textRenderer.renderFittedText.mock.calls[0];
    const places = project.textRenderer.renderText.mock.calls.slice(1).map(([text, { x }]) => [x, x + text.length * 6]);
    expect(source.x).toBe(15);
    expect(places[0][0]).toBeCloseTo(15 + Math.floor(sourceRoom) + 10);
    expect(places[1][0]).toBe(places[0][1] + 10);
    expect(places[1][1]).toBeLessThanOrEqual(280 - 15);
  });

  it("gives the text more lines when there is no cover", () => {
    const withCover = fixture({ text: "标题\n" + "正文\n".repeat(12) });
    renderInspirationCard(withCover.project as never, withCover.card as never);
    const without = fixture({ text: "标题\n" + "正文\n".repeat(12), attachmentId: "", bitmap: undefined });
    renderInspirationCard(without.project as never, without.card as never);

    const bodyLines = (project: Drawn) => project.textRenderer.renderClampedMultiLineText.mock.calls[1][6];
    expect(without.project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(bodyLines(without.project)).toBeGreaterThan(bodyLines(withCover.project) + 4);
  });

  it("draws a bar for every line when the text is too small to read", () => {
    const { project, card } = fixture({ kind: "question", tags: ["实验"], source: "", attachmentId: "" });
    project.sectionMethods.isEntityCoveredByBigTitleSection = () => true;
    renderInspirationCard(project as never, card as never);
    const { renderText, renderFittedText, renderClampedMultiLineText } = project.textRenderer;
    for (const render of [renderText, renderFittedText, renderClampedMultiLineText]) {
      expect(render).not.toHaveBeenCalled();
    }
    const bars = project.shapeRenderer.renderRect.mock.calls.filter(([, fill, stroke]) => fill === stroke);
    // 种类（用那一种的颜色）、标题、正文、标签
    expect(bars.map(([{ left, width }, { a }]) => [left, width, a])).toEqual([
      [15, 18 + "kinds.question".length * 6, 0.5],
      [15, "换个损失函数".length * 6, 0.5],
      [15, "先在小数据集上试".length * 6, 0.24],
      [15, "#实验".length * 6, 0.24],
    ]);
    expect(bars[0][1].r).not.toBe(bars[1][1].r);
  });

  it("marks a ticked to-do as done", () => {
    const { project, card } = fixture({ kind: "todo", done: true });
    renderInspirationCard(project as never, card as never);
    expect(small(project)).toEqual(["kinds.todo", "board.done"]);
  });

  it("treats a kind it does not know as an idea", () => {
    const { project, card } = fixture({ kind: "someday" });
    renderInspirationCard(project as never, card as never);
    expect(small(project)).toEqual(["kinds.idea"]);
  });

  it("hides the text and the cover while privacy protection is on", () => {
    settings.protectingPrivacy = true;
    const { project, card } = fixture({ tags: ["实验"] });
    renderInspirationCard(project as never, card as never);
    expect(project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
    expect(project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    expect(small(project)).toEqual(["kinds.idea"]);
  });

  it("says it can be clicked for details when the mouse is over it", () => {
    const { project, card } = fixture({ collisionBox: { isContainsPoint: () => true } });
    renderInspirationCard(project as never, card as never);
    expect(project.textRenderer.renderFittedText.mock.calls.map(([text]) => text)).toContain("board.openHint");
    expect(project.collisionBoxRenderer.render).toHaveBeenCalledWith(
      card.collisionBox,
      project.stageStyleManager.currentStyle.CollideBoxPreSelected,
    );
  });
});
