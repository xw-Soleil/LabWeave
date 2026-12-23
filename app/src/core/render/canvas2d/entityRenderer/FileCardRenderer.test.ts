import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardLook } from "@/core/research/CardLook";
import { Color, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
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
vi.mock("@/utils/font", () => ({ getTextSize: (text: string) => new Vector(text.length * 6, 12) }));
vi.mock("@/utils/superellipse", () => ({ superellipseRect: vi.fn() }));
import { renderFileCard } from "./FileCardRenderer";

function fixture(
  kind: "pdf" | "markdown",
  bitmap: { width: number; height: number } | undefined = { width: 200, height: 300 },
) {
  const project = {
    camera: { currentScale: 1 },
    renderer: { transformWorld2View: (value: unknown) => value, transformView2World: (value: unknown) => value },
    stageStyleManager: {
      currentStyle: {
        Background: new Color(25, 25, 25),
        StageObjectBorder: new Color(240, 240, 240),
        CollideBoxSelected: new Color(80, 160, 255, 0.35),
      },
    },
    textRenderer: {
      layoutClampedLines: () => ["Paper title"],
      renderClampedMultiLineText: vi.fn(),
      renderTextFromCenter: vi.fn(),
      renderFittedText: vi.fn(),
    },
    shapeRenderer: { renderRect: vi.fn(), renderResizeArrow: vi.fn() },
    collisionBoxRenderer: { render: vi.fn() },
    imageRenderer: { renderImageElement: vi.fn() },
    canvas: { ctx: { save: vi.fn(), restore: vi.fn(), beginPath: vi.fn(), clip: vi.fn() } },
  };
  const card = {
    fileKind: kind,
    title: "Paper title",
    sourcePath: "a.pdf",
    excerpt: "AI-only excerpt",
    pageCount: 99,
    bitmap: bitmap as { width: number; height: number } | undefined,
    ensureThumbnail: vi.fn(),
    ensureCaptionLayout: vi.fn(),
    canCaption: false,
    captionRectangle: undefined as Rectangle | undefined,
    rectangle: new Rectangle(Vector.getZero(), new Vector(240, 340)),
    color: Color.Transparent,
    collisionBox: { isContainsPoint: () => false },
  };
  return { project, card };
}

describe("PDF cover cards", () => {
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });
  it("draws only the title and a centered proportional cover on white paper even in a dark theme", () => {
    const { project, card } = fixture("pdf");
    renderFileCard(project as never, card as never);
    expect(project.textRenderer.renderClampedMultiLineText.mock.calls.map(([text]) => text)).toEqual(["Paper title"]);
    expect(project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    const [, location, scale] = project.imageRenderer.renderImageElement.mock.calls[0];
    expect(scale).toBeCloseTo(244 / 300);
    expect(location.x + (200 * scale) / 2).toBeCloseTo(120);
    expect(
      project.shapeRenderer.renderRect.mock.calls.some(([, color]) => color.equals(new Color(255, 255, 255))),
    ).toBe(true);
  });
  it("does not expose excerpts when the cover is missing", () => {
    const { project, card } = fixture("pdf");
    card.bitmap = undefined;
    renderFileCard(project as never, card as never);
    expect(project.textRenderer.renderClampedMultiLineText.mock.calls.map(([text]) => text)).toEqual(["Paper title"]);
  });
  it("keeps Markdown excerpts and respects privacy mode for PDFs", () => {
    const markdown = fixture("markdown");
    markdown.card.bitmap = undefined;
    renderFileCard(markdown.project as never, markdown.card as never);
    expect(markdown.project.textRenderer.renderClampedMultiLineText.mock.calls.map(([text]) => text)).toContain(
      "AI-only excerpt",
    );
    settings.protectingPrivacy = true;
    const pdf = fixture("pdf");
    renderFileCard(pdf.project as never, pdf.card as never);
    expect(pdf.project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(pdf.project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
  });
});

describe("PDF quote cards", () => {
  const yellow = new Color(255, 212, 0);
  function quote(overrides: Record<string, unknown> = {}) {
    const { project, card } = fixture("pdf");
    project.textRenderer.renderClampedMultiLineText.mockReturnValue(3);
    Object.assign(project.canvas.ctx, { fill: vi.fn() });
    Object.assign(card, {
      // 圈下来的字没有图
      bitmap: undefined,
      pdfPage: 4,
      attachmentId: "",
      excerpt: "first line\nsecond line",
      caption: "Paper · p. 4",
      rectangle: new Rectangle(new Vector(100, 50), new Vector(320, 120)),
      ...overrides,
    });
    return { project, card };
  }
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });

  it("draws the passage as the body with its line breaks joined, and the source as one small line at the bottom", () => {
    const { project, card } = quote();
    renderFileCard(project as never, card as never);
    const [text, location, size, width, , , lines] = project.textRenderer.renderClampedMultiLineText.mock.calls[0];
    expect(text).toBe("first line second line");
    expect(size).toBe(13);
    expect([location.x, location.y]).toEqual([130, 65]);
    expect(width).toBe(274);
    // 120 高的卡片放得下 3 行
    expect(lines).toBe(3);
    const [source, sourceAt, sourceSize] = project.textRenderer.renderFittedText.mock.calls[0];
    expect(source).toBe("Paper · p. 4");
    expect(sourceSize).toBe(11);
    expect(sourceAt.x).toBe(130);
    expect(sourceAt.y).toBeGreaterThan(65 + 3 * 13 * 1.55);
    // 没有「PDF」小标签和大标题
    expect(project.textRenderer.renderTextFromCenter).not.toHaveBeenCalled();
  });

  it("draws a bar beside the passage in the highlight colour over a faint tint of it", () => {
    const blue = new Color(46, 168, 229);
    for (const [color, accent] of [
      [Color.Transparent, yellow],
      [blue, blue],
    ]) {
      const { project, card } = quote({ color });
      renderFileCard(project as never, card as never);
      const fills = project.shapeRenderer.renderRect.mock.calls.map(([rect, fill]) => ({ rect, fill }));
      // 先铺卡片的底，里面带一点高亮色，最后是竖线
      const { fill } = cardLook(project.stageStyleManager.currentStyle, Color.Transparent);
      expect(fills[0].fill).toEqual(mixColors(fill, accent, 0.1));
      const bar = fills.at(-1)!;
      expect(bar.fill.equals(accent)).toBe(true);
      expect(bar.rect.size.x).toBe(3);
      expect(bar.rect.location.x).toBe(116);
      expect(bar.rect.size.y).toBeCloseTo(3 * 13 * 1.55 - 4);
    }
  });

  it("hides the passage in privacy mode and keeps drawing a boxed region as a picture", () => {
    settings.protectingPrivacy = true;
    const hidden = quote();
    renderFileCard(hidden.project as never, hidden.card as never);
    expect(hidden.project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
    expect(hidden.project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    settings.protectingPrivacy = false;
    const region = quote({ attachmentId: "img", excerpt: "", bitmap: { width: 300, height: 200 } });
    renderFileCard(region.project as never, region.card as never);
    expect(region.project.imageRenderer.renderImageElement).toHaveBeenCalledOnce();
    expect(region.project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
  });

  it("draws a corner resize handle only on selected PDF boxed-region cards", () => {
    const regionRect = new Rectangle(new Vector(100, 50), new Vector(300, 200));
    const region = quote({
      attachmentId: "img",
      excerpt: "",
      bitmap: { width: 300, height: 200 },
      isSelected: true,
      canResize: true,
      rectangle: regionRect,
      getResizeHandleRect: () =>
        new Rectangle(new Vector(regionRect.right - 25, regionRect.bottom - 25), new Vector(25, 25)),
    });
    renderFileCard(region.project as never, region.card as never);
    expect(region.project.shapeRenderer.renderResizeArrow).toHaveBeenCalledOnce();

    const ordinaryImage = quote({
      fileKind: "image",
      pdfPage: 0,
      attachmentId: "img",
      excerpt: "",
      bitmap: { width: 300, height: 200 },
      isSelected: true,
      canResize: false,
    });
    renderFileCard(ordinaryImage.project as never, ordinaryImage.card as never);
    expect(ordinaryImage.project.shapeRenderer.renderResizeArrow).not.toHaveBeenCalled();
  });

  it("writes an image's caption under the picture, leaves the picture free of labels, and outlines both as one card", () => {
    const picture = new Rectangle(new Vector(100, 50), new Vector(300, 200));
    const captionArea = new Rectangle(picture.leftBottom, new Vector(300, 31));
    const whole = new Rectangle(picture.location, new Vector(300, 231));
    const image = quote({
      fileKind: "image",
      pdfPage: 0,
      attachmentId: "img",
      excerpt: "",
      bitmap: { width: 300, height: 200 },
      caption: "Figure 2: accuracy",
      isSelected: true,
      canResize: false,
      canCaption: true,
      rectangle: picture,
      captionRectangle: captionArea,
      collisionBox: { isContainsPoint: () => false, getRectangle: () => whole },
    });
    renderFileCard(image.project as never, image.card as never);

    const { renderClampedMultiLineText, renderFittedText } = image.project.textRenderer;
    expect(renderClampedMultiLineText).toHaveBeenCalledOnce();
    const [text, location] = renderClampedMultiLineText.mock.calls[0];
    expect(text).toBe("Figure 2: accuracy");
    expect((location as Vector).y).toBeGreaterThan(picture.bottom);
    // 图上不再压标题、「外部文件」这些小块；鼠标没移上去时也没有别的字
    expect(renderFittedText).not.toHaveBeenCalled();
    // 选中时图和说明合起来只描一圈
    const [outlined] = image.project.collisionBoxRenderer.render.mock.calls[0];
    expect((outlined as { getRectangle(): Rectangle }).getRectangle()).toEqual(whole);
  });
});
