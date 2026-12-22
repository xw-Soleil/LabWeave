import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ protectingPrivacy: false, ignoreTextNodeTextRenderLessThanFontSize: 0 }));
vi.mock("@/core/service/Settings", () => ({ Settings: settings }));
vi.mock("@/core/research/FileCardFactory", () => ({
  fileNameOf: (path: string) => path.split("/").at(-1),
  resolveFileCardPath: () => "/r/a.pdf",
  scheduleFileCardMissingCheck: vi.fn(),
}));
vi.mock("@/core/research/ResearchFolder", () => ({ ResearchFolder: { getRoot: () => "/r", isInside: () => true } }));
vi.mock("@/core/research/FileCardContent", () => ({
  cardText: (key: string) => key,
  stripExtension: (name: string) => name.replace(/\.[^.]+$/, ""),
  joinPdfLines: (text: string) => text.replace(/\n/g, " "),
}));
vi.mock("@/core/service/controlService/MouseLocation", () => ({ MouseLocation: { vector: () => Vector.getZero() } }));
// 每个字 6 宽：标签宽 = 字数 × 6 + 左右各 6
vi.mock("@/utils/font", () => ({ getTextSize: (text: string) => new Vector(text.length * 6, 12) }));
vi.mock("@/utils/superellipse", () => ({ superellipseRect: vi.fn() }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key.replace(/^inspiration\./, "") } }));
import { renderInspirationCard } from "./InspirationCardRenderer";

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
      renderTextFromCenter: vi.fn(),
      renderFittedText: vi.fn(),
    },
    sectionMethods: { isEntityCoveredByBigTitleSection: () => false },
    shapeRenderer: { renderRect: vi.fn() },
    collisionBoxRenderer: { render: vi.fn() },
    imageRenderer: { renderImageElement: vi.fn() },
    canvas: { ctx: { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), clip: vi.fn(), rect: vi.fn() } },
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

const badges = (project: ReturnType<typeof fixture>["project"]) =>
  project.textRenderer.renderTextFromCenter.mock.calls.map(([text]) => text);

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
    expect(badges(project)).toEqual(["kinds.idea"]);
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

  it("shows as many tags as fit on one line and counts the rest", () => {
    const { project, card } = fixture({
      tags: ["很长很长很长很长很长的标签一", "很长很长很长很长很长的标签二", "三", "四"],
    });
    renderInspirationCard(project as never, card as never);
    expect(badges(project)).toEqual([
      "kinds.idea",
      "#很长很长很长很长很长的标签一",
      "#很长很长很长很长很长的标签二",
      "+2",
    ]);
  });

  it("gives the text more lines when there is no cover", () => {
    const withCover = fixture({ text: "标题\n" + "正文\n".repeat(12) });
    renderInspirationCard(withCover.project as never, withCover.card as never);
    const without = fixture({ text: "标题\n" + "正文\n".repeat(12), attachmentId: "", bitmap: undefined });
    renderInspirationCard(without.project as never, without.card as never);

    const bodyLines = (project: ReturnType<typeof fixture>["project"]) =>
      project.textRenderer.renderClampedMultiLineText.mock.calls[1][6];
    expect(without.project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(bodyLines(without.project)).toBeGreaterThan(bodyLines(withCover.project) + 4);
  });

  it("marks a ticked to-do as done", () => {
    const { project, card } = fixture({ kind: "todo", done: true });
    renderInspirationCard(project as never, card as never);
    expect(badges(project)).toEqual(["kinds.todo", "board.done"]);
  });

  it("hides the text and the cover while privacy protection is on", () => {
    settings.protectingPrivacy = true;
    const { project, card } = fixture({ tags: ["实验"] });
    renderInspirationCard(project as never, card as never);
    expect(project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
    expect(project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    expect(badges(project)).toEqual(["kinds.idea"]);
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
