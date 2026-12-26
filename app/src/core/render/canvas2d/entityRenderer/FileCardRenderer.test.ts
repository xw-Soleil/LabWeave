import { beforeEach, describe, expect, it, vi } from "vitest";
import { cardLook } from "@/core/research/CardLook";
import { renderBoardPicture } from "@/core/research/ImageLabel";
import { getTextSize } from "@/utils/font";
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
// 每个字 6 宽
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string) => new Vector(text.length * 6, 12),
}));
vi.mock("@/utils/superellipse", () => ({ superellipseRect: vi.fn() }));
import { renderFileCard } from "./FileCardRenderer";

vi.stubGlobal("Path2D", class {});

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
      layoutClampedLines: (text: string) => [text],
      renderTextFromCenter: vi.fn(),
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
    fileKind: kind,
    title: "Paper title",
    sourcePath: "a.pdf",
    excerpt: "AI-only excerpt",
    pageCount: 99,
    missing: false,
    bitmap: bitmap as { width: number; height: number } | undefined,
    ensureThumbnail: vi.fn(),
    ensureCaptionLayout: vi.fn(),
    canCaption: false,
    captionRectangle: undefined as Rectangle | undefined,
    rectangle: new Rectangle(Vector.getZero(), new Vector(240, 340)),
    color: Color.Transparent,
    collisionBox: { isContainsPoint: () => false, getRectangle: (): Rectangle => card.rectangle },
  };
  return { project, card, look: cardLook(project.stageStyleManager.currentStyle, Color.Transparent) };
}

type Fixture = ReturnType<typeof fixture>;
const drawn = (render: ReturnType<typeof vi.fn>) => render.mock.calls.map(([text]) => text);
/** 铺卡片底色的那一笔（前面几笔是阴影）：矩形、填色、边 */
const ground = (project: Fixture["project"], look: Fixture["look"]) =>
  project.shapeRenderer.renderRect.mock.calls.find(([, fill]) => fill.equals(look.fill))!;
/** 代替字的横条：从哪开始、多宽、深浅 */
const bars = (project: Fixture["project"]) =>
  project.shapeRenderer.renderRect.mock.calls
    .filter(([, fill, stroke]) => fill === stroke)
    .map(([rect, fill]) => [(rect as Rectangle).left, (rect as Rectangle).width, fill.a]);
const writesNothing = ({ textRenderer }: Fixture["project"]) =>
  [textRenderer.renderText, textRenderer.renderFittedText, textRenderer.renderClampedMultiLineText].every(
    (render) => render.mock.calls.length === 0,
  );

describe("pasted and SVG pictures", () => {
  it.each(["bitmap", "svg"])("puts a %s title inside one selected card, above the original image", (kind) => {
    const { project, card, look } = fixture("pdf");
    const picture = {
      ...(kind === "bitmap" && { isBackground: false }),
      imageLabel: "睡眠结构",
      imageLabelCorner: "topLeft",
      collisionBox: card.collisionBox,
      isSelected: true,
    };
    const paint = vi.fn();
    renderBoardPicture(project as never, picture as never, paint);
    expect(paint).toHaveBeenCalledOnce();
    const [frame] = ground(project, look);
    const [[text, center, size]] = project.textRenderer.renderTextFromCenter.mock.calls;
    expect(text).toBe("睡眠结构");
    expect(size).toBe(32);
    expect(center.y - size / 2).toBeGreaterThan(frame.top);
    expect(center.y + size / 2).toBeLessThan(card.rectangle.top);
    expect(center.x - getTextSize(text, size).x / 2).toBeGreaterThan(frame.left);
    expect(frame.left).toBe(card.rectangle.left);
    expect(frame.right).toBe(card.rectangle.right);
    expect(frame.bottom).toBeCloseTo(card.rectangle.bottom);
    expect(project.collisionBoxRenderer.render.mock.calls[0][0].getRectangle()).toEqual(frame);
    expect(project.shapeRenderer.renderRect.mock.calls.map(([rect]) => rect)).not.toContainEqual(card.rectangle);
  });
});

describe("PDF cover cards", () => {
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });
  it("shows the first page as white paper, cut off above the title, then the kind and the page count", () => {
    const { project, card } = fixture("pdf");
    renderFileCard(project as never, card as never);
    expect(drawn(project.textRenderer.renderClampedMultiLineText)).toEqual(["Paper title"]);
    expect(drawn(project.textRenderer.renderText)).toEqual(["kind.pdf", "pages"]);
    expect(project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    // 左右各留 24，照宽度放
    const [, location, scale] = project.imageRenderer.renderImageElement.mock.calls[0];
    expect(scale).toBeCloseTo((240 - 48) / 200);
    expect([location.x, location.y]).toEqual([24, 16]);
    const [, , , pageArea] = project.canvas.ctx.rect.mock.calls[0];
    expect(pageArea).toBeLessThan(16 + 300 * scale);
    expect(project.textRenderer.renderClampedMultiLineText.mock.calls[0][1].y).toBeGreaterThan(pageArea);
    // 深色主题里页面也是白纸
    expect(project.shapeRenderer.renderRect.mock.calls.some(([, color]) => color.equals(Color.White))).toBe(true);
  });
  it("puts a landscape page in the middle of its area", () => {
    const { project, card } = fixture("pdf", { width: 300, height: 200 });
    renderFileCard(project as never, card as never);
    const [, location] = project.imageRenderer.renderImageElement.mock.calls[0];
    const [, , , pageArea] = project.canvas.ctx.rect.mock.calls[0];
    expect(location.y).toBeCloseTo((pageArea - 200 * (192 / 300)) / 2);
  });
  it("does not expose excerpts when the cover is missing", () => {
    const { project, card } = fixture("pdf");
    card.bitmap = undefined;
    renderFileCard(project as never, card as never);
    expect(drawn(project.textRenderer.renderClampedMultiLineText)).toEqual(["Paper title"]);
    expect(drawn(project.textRenderer.renderText)).toEqual(["kind.pdf", "pages"]);
    // 首页的地方画一个文件图标，另一个是种类前面的
    expect(project.canvas.ctx.stroke).toHaveBeenCalledTimes(2);
  });
  it("outlines the card in red and says so at the right end when the file is gone", () => {
    const { project, card, look } = fixture("pdf");
    card.missing = true;
    renderFileCard(project as never, card as never);
    expect(ground(project, look)[2]).toEqual(new Color(220, 38, 38));
    const [, location] = project.textRenderer.renderText.mock.calls.find(([text]) => text === "missing")!;
    expect(location.x + "missing".length * 6).toBe(240 - 12);
  });
  it("draws faint bars instead of a blank strip when the text is too small to read or a group's name covers it", () => {
    const zoomedOut = fixture("pdf");
    zoomedOut.project.camera.currentScale = 0.25;
    settings.ignoreTextNodeTextRenderLessThanFontSize = 5;
    renderFileCard(zoomedOut.project as never, zoomedOut.card as never);
    settings.ignoreTextNodeTextRenderLessThanFontSize = 0;
    const covered = fixture("pdf");
    covered.project.sectionMethods.isEntityCoveredByBigTitleSection = () => true;
    renderFileCard(covered.project as never, covered.card as never);

    for (const { project } of [zoomedOut, covered]) {
      expect(writesNothing(project)).toBe(true);
      expect(project.imageRenderer.renderImageElement).toHaveBeenCalledOnce();
      // 标题、种类（图标占 18）、页数，各和原来的字一样宽
      expect(bars(project)).toEqual([
        [12, "Paper title".length * 6, 0.5],
        [12, 18 + "kind.pdf".length * 6, 0.5],
        [12 + 18 + "kind.pdf".length * 6 + 8, "pages".length * 6, 0.24],
      ]);
    }
  });
  it("respects privacy mode", () => {
    settings.protectingPrivacy = true;
    const { project, card } = fixture("pdf");
    renderFileCard(project as never, card as never);
    expect(project.imageRenderer.renderImageElement).not.toHaveBeenCalled();
    expect(project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
  });
});

describe("note cards", () => {
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });
  const note = (excerpt: string, covered = false) => {
    const made = fixture("markdown");
    Object.assign(made.card, { bitmap: undefined, sourcePath: "notes/a.md", excerpt });
    made.project.sectionMethods.isEntityCoveredByBigTitleSection = () => covered;
    renderFileCard(made.project as never, made.card as never);
    return made;
  };

  it("lays out the opening lines like a text box does, without writing the title twice", () => {
    const { project, look } = note("# Paper title\n## Setup\nlearning rate");
    expect(drawn(project.textRenderer.renderClampedMultiLineText)).toEqual(["Paper title"]);
    // 标题取自笔记里的一级标题，下面写文件名
    expect(drawn(project.textRenderer.renderFittedText)).toEqual([{ body: "a", tail: ".md" }]);
    const [kind, heading, ...body] = project.textRenderer.renderText.mock.calls;
    expect(kind[0]).toBe("kind.markdown");
    expect([heading[0], heading[3], heading[5]]).toEqual(["Setup", look.text, "600"]);
    expect(body.map(([text]) => text).join("")).toBe("learning rate");
    expect(body[0][3].a).toBeLessThan(look.text.a);
  });

  it("keeps headings and body apart as dark and light bars when the text is not drawn", () => {
    const { project } = note("# Paper title\n## Setup\nlearning rate", true);
    expect(writesNothing(project)).toBe(true);
    expect(bars(project)).toEqual([
      [15, 18 + "kind.markdown".length * 6, 0.5],
      [15, "Paper title".length * 6, 0.5],
      [15, "Setup".length * 6, 0.5],
      [15, "learning rate".length * 6, 0.24],
    ]);
  });

  it("stops at the bottom of the card", () => {
    const { project, card } = note("line\n".repeat(40));
    const lowest = Math.max(...project.textRenderer.renderText.mock.calls.map(([, { y }, size]) => y + size));
    expect(lowest).toBeLessThan(card.rectangle.bottom);
  });

  it("writes only the kind in privacy mode", () => {
    settings.protectingPrivacy = true;
    const { project } = note("AI-only excerpt");
    expect(drawn(project.textRenderer.renderText)).toEqual(["kind.markdown"]);
    expect(project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
    expect(project.textRenderer.renderFittedText).not.toHaveBeenCalled();
  });
});

describe("PDF quote cards", () => {
  const yellow = new Color(255, 212, 0);
  function quote(overrides: Record<string, unknown> = {}) {
    const { project, card, look } = fixture("pdf");
    project.textRenderer.layoutClampedLines = () => ["first line", "second", "line"];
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
    return { project, card, look };
  }
  const painted = ({ project, look }: ReturnType<typeof quote>, accent: Color) =>
    project.shapeRenderer.renderRect.mock.calls
      .filter(([, fill]) => fill.equals(mixColors(look.fill, accent, 0.3)))
      .map(([rect]) => rect as Rectangle);
  beforeEach(() => {
    settings.protectingPrivacy = false;
  });

  it("draws the passage as the body with its line breaks joined, and the source as one small line at the bottom", () => {
    const { project, card } = quote();
    renderFileCard(project as never, card as never);
    const [text, location, size, width, , , lines] = project.textRenderer.renderClampedMultiLineText.mock.calls[0];
    expect(text).toBe("first line second line");
    expect(size).toBe(13);
    expect([location.x, location.y]).toEqual([116, 65]);
    expect(width).toBe(288);
    // 120 高的卡片放得下 3 行
    expect(lines).toBe(3);
    const [source, sourceAt, sourceSize] = project.textRenderer.renderFittedText.mock.calls[0];
    expect(source).toBe("Paper · p. 4");
    expect(sourceSize).toBe(12);
    expect(sourceAt.x).toBe(116);
    expect(sourceAt.y).toBeGreaterThan(65 + 3 * 13 * 1.55);
    // 没有「PDF」这一行和大标题
    expect(project.textRenderer.renderText).not.toHaveBeenCalled();
  });

  it("paints every line of the passage in the highlight colour, with no gap between lines, on a plain card", () => {
    const blue = new Color(46, 168, 229);
    for (const [color, accent] of [
      [Color.Transparent, yellow],
      [blue, blue],
    ]) {
      const made = quote({ color });
      renderFileCard(made.project as never, made.card as never);
      expect(ground(made.project, made.look)[0]).toEqual(made.card.rectangle);
      const lines = painted(made, accent);
      // 照每一行字的宽度，两头各宽出 2
      expect(lines.map(({ left, width }) => [left, width])).toEqual([
        [114, 64],
        [114, 40],
        [114, 28],
      ]);
      expect(lines[1].top).toBeLessThanOrEqual(lines[0].bottom);
      expect(lines[2].top).toBeLessThanOrEqual(lines[1].bottom);
    }
  });

  it("leaves the highlight and a bar for the source when the text is not drawn", () => {
    const made = quote();
    made.project.sectionMethods.isEntityCoveredByBigTitleSection = () => true;
    renderFileCard(made.project as never, made.card as never);
    expect(writesNothing(made.project)).toBe(true);
    expect(painted(made, yellow).map(({ width }) => width)).toEqual([64, 40, 28]);
    expect(bars(made.project)).toEqual([[116, "Paper · p. 4".length * 6, 0.24]]);
  });

  it("hides the passage in privacy mode and keeps drawing a boxed region as a picture", () => {
    settings.protectingPrivacy = true;
    const hidden = quote();
    renderFileCard(hidden.project as never, hidden.card as never);
    expect(hidden.project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
    expect(hidden.project.textRenderer.renderFittedText).not.toHaveBeenCalled();
    // 涂满卡片放得下的行数，看不出原文有多长
    expect(painted(hidden, yellow)).toHaveLength(3);
    settings.protectingPrivacy = false;
    const region = quote({ attachmentId: "img", excerpt: "", bitmap: { width: 300, height: 200 } });
    renderFileCard(region.project as never, region.card as never);
    expect(region.project.imageRenderer.renderImageElement).toHaveBeenCalledOnce();
    expect(region.project.textRenderer.renderClampedMultiLineText).not.toHaveBeenCalled();
  });

  it("draws a normal-sized title inside the same frame as the PDF crop and outlines them together", () => {
    const { project, card, look } = quote({
      attachmentId: "figure",
      isSelected: true,
      bitmap: { width: 100, height: 150 },
      canCaption: true,
      imageLabel: "实验组",
      imageLabelCorner: "bottomRight",
    });
    project.textRenderer.layoutClampedLines = (text: string) => [text];
    renderFileCard(project as never, card as never);
    const label = project.textRenderer.renderTextFromCenter;
    expect(label).toHaveBeenCalledOnce();
    const [text, center, size] = label.mock.calls[0];
    expect(text).toBe("实验组");
    expect(center.x).toBeGreaterThan(card.rectangle.center.x);
    expect(size).toBe(32);
    expect(center.y - size / 2).toBeGreaterThan(card.rectangle.bottom);
    const [frame] = ground(project, look);
    expect(frame.left).toBe(card.rectangle.left);
    expect(frame.right).toBe(card.rectangle.right);
    expect(frame.top).toBe(card.rectangle.top);
    expect(center.x + getTextSize(text, size).x / 2).toBeLessThan(frame.right);
    expect(frame.bottom).toBeGreaterThan(center.y + size / 2);
    expect(project.collisionBoxRenderer.render.mock.calls[0][0].getRectangle()).toEqual(frame);
    expect(label.mock.invocationCallOrder[0]).toBeGreaterThan(project.canvas.ctx.clip.mock.invocationCallOrder[0]);
    expect(label.mock.invocationCallOrder[0]).toBeLessThan(project.canvas.ctx.restore.mock.invocationCallOrder[0]);
  });

  it("draws a picture and its caption as one card, leaves the picture free of labels, and outlines both together", () => {
    const picture = new Rectangle(new Vector(100, 50), new Vector(300, 200));
    const captionArea = new Rectangle(picture.leftBottom, new Vector(300, 36));
    const whole = new Rectangle(picture.location, new Vector(300, 236));
    const image = quote({
      fileKind: "image",
      pdfPage: 0,
      attachmentId: "img",
      excerpt: "",
      bitmap: { width: 300, height: 200 },
      caption: "Figure 2: accuracy",
      isSelected: true,
      canCaption: true,
      rectangle: picture,
      captionRectangle: captionArea,
      collisionBox: { isContainsPoint: () => false, getRectangle: () => whole },
    });
    renderFileCard(image.project as never, image.card as never);

    // 底色铺到说明下面，图和说明之间一条细线
    const rects = image.project.shapeRenderer.renderRect.mock.calls.map(([rect]) => rect as Rectangle);
    expect(ground(image.project, image.look)[0]).toEqual(whole);
    expect(rects.some(({ top, height }) => top === picture.bottom && height === 1)).toBe(true);
    const { renderClampedMultiLineText, renderFittedText, renderText } = image.project.textRenderer;
    expect(renderClampedMultiLineText).toHaveBeenCalledOnce();
    const [text, location, , width] = renderClampedMultiLineText.mock.calls[0];
    expect(text).toBe("Figure 2: accuracy");
    expect(location.x).toBe(114);
    expect(location.y).toBeGreaterThan(picture.bottom + 8);
    expect(width).toBe(272);
    // 图上不压标题、「外部文件」这些字；鼠标没移上去时也没有别的字
    expect(renderText).not.toHaveBeenCalled();
    expect(renderFittedText).not.toHaveBeenCalled();
    // 选中时图和说明合起来只描一圈
    const [outlined] = image.project.collisionBoxRenderer.render.mock.calls[0];
    expect((outlined as { getRectangle(): Rectangle }).getRectangle()).toEqual(whole);
  });
});
