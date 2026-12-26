// @vitest-environment jsdom
import { Color, Vector } from "@graphif/data-structures";
import { deserialize, serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class Project {},
  ProjectState: { Saved: 0, Stashed: 1, Unsaved: 2 },
  service: () => () => undefined,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 8 },
}));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: { play: {} } }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class DetailsManager {} }));
vi.mock("@/core/research/LegacyMathCards", async () => ({
  deserializeStageObjects: (await import("@graphif/serializer")).deserialize,
}));
vi.mock("@/core/render/canvas2d/basicRenderer/msdfTextAtlas", () => ({
  MsdfTextAtlasRenderer: class {
    drawLine() {
      return false;
    }
  },
}));
vi.mock("@/utils/font", () => ({
  getTextSize: (text: string, size: number) => new Vector(Array.from(text).length * (size * 0.5), size),
  textToTextArray: (text: string) => text.split("\n"),
  clampTextLines: (text: string) => text.split("\n"),
  ellipsizeEnd: (text: string) => text,
  ellipsizeMiddle: () => "",
  getFontIdentity: (family?: string, weight?: string) => `${weight || "normal"}:${family || "sans-serif"}`,
  isBundledCanvasFont: () => false,
  replaceTextWhenProtect: (text: string) => text,
  resolveFontFamily: (family?: string) => family || "sans-serif",
  resolveFont: (size: number, family?: string, weight?: string) =>
    `${weight || "normal"} ${size}px ${family || "sans-serif"}`,
  setCanvasFont: (ctx: { font: string }, font: string) => {
    ctx.font = font;
  },
}));
vi.mock("@/core/service/Settings", () => ({
  Settings: {
    defaultFontFamily: "sans-serif",
    protectingPrivacy: false,
    textIntegerLocationAndSizeRender: false,
    ignoreTextNodeTextRenderLessThanFontSize: 0,
    forceHideTextNodeBorder: false,
    enableTagTextNodesBigDisplay: false,
    textNodeContentLineBreak: "shiftEnter",
    textNodeExitEditMode: "enter",
    textNodeExitEditModeOnWheel: false,
    textNodeAutoFormatTreeWhenInput: false,
    historyRecordMode: "timeEfficient",
    historySize: 20,
    showDebug: false,
    viewerMode: false,
    watch: (_key: string, callback: (value: string) => void) => {
      callback("timeEfficient");
      return vi.fn();
    },
  },
}));

import { TextRenderer } from "@/core/render/canvas2d/basicRenderer/textRenderer";
import { TextNodeRenderer } from "@/core/render/canvas2d/entityRenderer/textNode/TextNodeRenderer";
import { renderTextBars } from "@/core/research/RichTextRenderer";
import { richTextSvg } from "@/core/research/RichTextSvg";
import { textNodeEditorOf } from "@/core/research/TextNodeEditor";
import { ControllerUtils } from "@/core/service/controlService/controller/concrete/utilsControl";
import { TextNodeSmartTools } from "@/core/service/dataManageService/textNodeSmartTools";
import { HistoryManager } from "@/core/stage/stageManager/StageHistoryManager";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "./TextNode";

describe("TextNode horizontal alignment and typography", () => {
  it("defaults to left alignment on legacy files and round-trips left / center / right", () => {
    const project = {};
    const legacyBox = serialize(new CollisionBox([new Rectangle(new Vector(20, 30), new Vector(180, 96))]));
    const [legacy] = deserialize(
      [{ _: "TextNode", uuid: "legacy-1", text: "第一行\n短", collisionBox: legacyBox }],
      project,
    ) as TextNode[];
    expect(legacy.textAlign).toBe("left");

    const centered = new TextNode(project as never, {
      uuid: "centered-1",
      text: "居中标题\n副标题",
      textAlign: "center",
      fontWeight: "bold",
      fontScaleLevel: 2,
      collisionBox: new CollisionBox([new Rectangle(new Vector(10, 20), new Vector(0, 0))]),
    });
    const [restored] = deserialize(structuredClone(serialize([centered])), project) as TextNode[];
    expect(restored.textAlign).toBe("center");
    expect(restored.isBold()).toBe(true);
    expect(restored.fontScaleLevel).toBe(2);
  });

  it("aligns multi-line text consistently on Canvas, in the editor over it, and in SVG export", () => {
    // jsdom 不排版，没有这个方法
    Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
    const translates: number[] = [];
    const ctx = {
      textBaseline: "middle",
      textAlign: "left",
      fillStyle: "",
      font: "",
      save: vi.fn(),
      restore: vi.fn(),
      translate: vi.fn((x: number) => translates.push(x)),
      measureText: vi.fn(() => ({ actualBoundingBoxAscent: 55, actualBoundingBoxDescent: 35 })),
      scale: vi.fn(),
      fillText: vi.fn(),
    };
    const project = {
      canvas: {
        ctx,
        element: document.body.appendChild(document.createElement("canvas")),
        viewToClientScale: () => new Vector(1, 1),
        viewToClient: (v: Vector) => v,
      },
      camera: { currentScale: 1, isDefaultZoom: () => false, stopImmediately: vi.fn() },
      controller: { isCameraLocked: false },
      entityMoveManager: { stopImmediately: vi.fn() },
      stageManager: { clearSelectAll: vi.fn() },
      renderer: { w: 1200, h: 800, transformWorld2View: (value: unknown) => value },
      stageStyleManager: {
        currentStyle: {
          Background: Color.White,
          StageObjectBorder: Color.Black,
          CollideBoxSelected: Color.Blue,
          effects: { successShadow: Color.Green },
        },
      },
      shapeRenderer: { renderRect: vi.fn(), renderDashedRect: vi.fn() },
      collisionBoxRenderer: { render: vi.fn() },
      autoComputeUtils: { isNameIsLogicNode: () => false },
      keyboardOnlyEngine: { isOpenning: () => false },
      syncAssociationManager: { syncFrom: vi.fn(), getSyncSiblings: () => [] },
      sectionMethods: { isEntityCoveredByBigTitleSection: () => false },
      textRenderer: null as unknown as TextRenderer,
      textNodeRenderer: null as unknown as TextNodeRenderer,
    };
    project.textRenderer = new TextRenderer(project as never);
    project.textNodeRenderer = new TextNodeRenderer(project as never);

    // 第一行宽 6 * 16 = 96，第二行宽 2 * 16 = 32；四周各留 14，框总宽 96 + 28 = 124（x: 100..224）
    const node = new TextNode(project as never, {
      text: "ABCDEF\nGH",
      collisionBox: new CollisionBox([new Rectangle(new Vector(100, 50), new Vector(0, 0))]),
    });
    expect(node.rectangle.size).toEqual(new Vector(124, 2 * 48 + 28));

    // 1. 靠左：两行都从 100 + 14 = 114 开始
    translates.length = 0;
    project.textNodeRenderer.renderTextNode(node);
    expect(translates).toEqual([114, 114]);
    // 两行的行框中心分别在 88 和 136，字形中心比 middle 高 0.1em。
    expect(ctx.translate).toHaveBeenNthCalledWith(1, 114, expect.closeTo(91.2));
    expect(ctx.translate).toHaveBeenNthCalledWith(2, 114, expect.closeTo(139.2));

    // 2. 居中：第二行偏移 (96 - 32) / 2 = 32 -> 114 + 32 = 146
    node.setTextAlign("center");
    node.setBold(true);
    translates.length = 0;
    project.textNodeRenderer.renderTextNode(node);
    expect(translates).toEqual([114, 146]);

    // 改字的编辑层压在框上，对齐、粗细、留白都跟着框
    new ControllerUtils(project as never).editTextNode(node);
    const { style } = document.getElementById("pg-text-editor")!;
    expect([style.left, style.top].map(parseFloat)).toEqual([100, 50]);
    expect([style.textAlign, style.fontWeight]).toEqual(["center", "bold"]);
    expect(style.getPropertyValue("--pg-box-padding")).toBe("14.00px 14.00px");
    textNodeEditorOf(node)!.finish();
    expect(document.getElementById("pg-text-editor")).toBeNull();
    expect(node.isEditing).toBe(false);

    // SVG 导出在框中心 x = 100 + 124 / 2 = 162 处使用 text-anchor="middle"
    const centerSvg = renderToStaticMarkup(<svg>{richTextSvg(node, Color.Black)}</svg>);
    expect(centerSvg).toContain('text-anchor="middle"');
    expect(centerSvg).toContain('x="162.0"');
    expect(centerSvg).toContain('font-weight="bold"');

    // 3. 靠右：第二行偏移 96 - 32 = 64 -> 114 + 64 = 178；SVG 导出在 x = 224 - 14 = 210 处使用 text-anchor="end"
    node.setTextAlign("right");
    translates.length = 0;
    project.textNodeRenderer.renderTextNode(node);
    expect(translates).toEqual([114, 178]);

    const rightSvg = renderToStaticMarkup(<svg>{richTextSvg(node, Color.Black)}</svg>);
    expect(rightSvg).toContain('text-anchor="end"');
    expect(rightSvg).toContain('x="210.0"');

    // 拉高到 200 时，两行各向下移动 (200 - 124) / 2 = 38，缩略横条和 SVG 也一样。
    node.resizeTo(new Vector(node.rectangle.width, 200), { x: 0, y: 1 });
    ctx.translate.mockClear();
    project.textNodeRenderer.renderTextNode(node);
    expect(ctx.translate).toHaveBeenNthCalledWith(1, 114, expect.closeTo(129.2));
    expect(ctx.translate).toHaveBeenNthCalledWith(2, 178, expect.closeTo(177.2));
    const { renderRect } = project.shapeRenderer;
    renderRect.mockClear();
    renderTextBars(project as never, node, node.getTextLayout(), Color.Black);
    expect(renderRect.mock.calls.map(([rect]) => rect.center.y)).toEqual([126, 174]);
    const tallSvg = renderToStaticMarkup(<svg>{richTextSvg(node, Color.Black)}</svg>);
    expect(tallSvg).toContain('y="135.6"');
    expect(tallSvg).toContain('y="183.6"');
    node.resetSize();

    // 居中的列表：圆点和字各放各的位置，空隙还在
    node.setTextAlign("center");
    node.setBold(false);
    node.rename("- 切碎\n一行比较长的正文");
    const [dot, words] = node.getTextLayout().lines[0].fragments;
    const listSvg = renderToStaticMarkup(<svg>{richTextSvg(node, Color.Black)}</svg>);
    const xs = [...listSvg.matchAll(/<tspan x="([\d.]+)"/g)].map(([, x]) => Number(x));
    expect(xs).toHaveLength(2);
    expect(xs[1] - xs[0]).toBeCloseTo(words.x - dot.x, 0);
    expect(listSvg.match(/text-anchor="(\w+)"/g)).toEqual(['text-anchor="start"', 'text-anchor="middle"']);

    // 导出的 SVG 和画布用同一份排版：标题变大变粗、井号和星号不出现、长句折行
    node.setTextAlign("left");
    node.setBold(false);
    node.rename(`# 方法\n先**切碎**\n${"长".repeat(45)}`);
    const svg = renderToStaticMarkup(<svg>{richTextSvg(node, Color.Black)}</svg>);
    expect(svg).toContain('<tspan x="114.0" font-size="44" font-weight="bold">方法</tspan>');
    expect(svg).toContain(
      '<tspan x="114.0" font-size="32">先</tspan><tspan x="130.0" font-size="32" font-weight="bold">切碎</tspan>',
    );
    expect(svg.match(/长+/g)?.map((line) => line.length)).toEqual([40, 5]);
  });

  it("applies alignment, font size steps, and bold toggle across multiple selected TextNodes with undo", () => {
    const project = {
      stage: [] as TextNode[],
      projectState: 0,
      emit: vi.fn(),
      graphMethods: { edgeParentArray: () => [] },
      stageManager: {
        getSelectedEntities: () => project.stage.filter((node) => node.isSelected),
        updateReferences: vi.fn(),
      },
      historyManager: null as unknown as HistoryManager,
    };
    const first = new TextNode(project as never, {
      uuid: "n1",
      text: "卡片一",
      collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(0, 0))]),
    });
    const second = new TextNode(project as never, {
      uuid: "n2",
      text: "卡片二",
      collisionBox: new CollisionBox([new Rectangle(new Vector(200, 0), new Vector(0, 0))]),
    });
    first.isSelected = true;
    second.isSelected = true;
    project.stage = [first, second];
    project.historyManager = new HistoryManager(project as never);

    TextNodeSmartTools.setSelectedTextNodesAlign(project as never, "right");
    expect(project.stage.map((n) => n.textAlign)).toEqual(["right", "right"]);

    TextNodeSmartTools.stepSelectedTextNodesFontSize(project as never, "increase");
    expect(project.stage.map((n) => n.getFontSize())).toEqual([36, 36]);

    TextNodeSmartTools.toggleSelectedTextNodesBold(project as never);
    expect(project.stage.map((n) => n.isBold())).toEqual([true, true]);

    // 依次撤销：加粗 -> 字号 -> 对齐
    project.historyManager.undo();
    expect(project.stage.map((n) => n.isBold())).toEqual([false, false]);
    expect(project.stage.map((n) => n.getFontSize())).toEqual([36, 36]);

    project.historyManager.undo();
    expect(project.stage.map((n) => n.getFontSize())).toEqual([32, 32]);
    expect(project.stage.map((n) => n.textAlign)).toEqual(["right", "right"]);

    project.historyManager.undo();
    expect(project.stage.map((n) => n.textAlign)).toEqual(["left", "left"]);
  });

  it("takes any font size, steps through the common sizes, and still reads the half-step levels in old files", () => {
    const project = {
      stage: [] as TextNode[],
      projectState: 0,
      emit: vi.fn(),
      graphMethods: { edgeParentArray: () => [] },
      stageManager: {
        getSelectedEntities: () => project.stage.filter((node) => node.isSelected),
        updateReferences: vi.fn(),
      },
      historyManager: null as unknown as HistoryManager,
    };
    const make = (uuid: string, fontScaleLevel = 0) =>
      new TextNode(project as never, {
        uuid,
        text: "卡片",
        fontScaleLevel,
        collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(0, 0))]),
      });
    const node = make("n1");
    expect(node.getFontSize()).toBe(32);
    // 存的是由字号反推出来的级别，算回去不能差一号
    for (const size of TextNode.FONT_SIZES) {
      node.setFontSize(size);
      expect(node.getFontSize()).toBe(size);
    }
    node.setFontSize(28);
    node.increaseFontSize();
    expect(node.getFontSize()).toBe(32);
    node.decreaseFontSize();
    node.decreaseFontSize();
    expect(node.getFontSize()).toBe(24);
    // 填的字号不在常用的那几个里：往最近的一档走
    node.setFontSize(30);
    node.increaseFontSize();
    expect(node.getFontSize()).toBe(32);
    // 到头就不动
    node.setFontSize(256);
    node.increaseFontSize();
    expect(node.getFontSize()).toBe(256);
    node.setFontSize(8);
    node.decreaseFontSize();
    expect(node.getFontSize()).toBe(8);

    // 旧文件里的一级是 32 × √2，显示成 45
    const old = make("n2", 1);
    expect(old.getFontSize()).toBe(45);
    old.increaseFontSize();
    expect(old.getFontSize()).toBe(48);
    old.setFontScaleLevel(1);
    old.decreaseFontSize();
    expect(old.getFontSize()).toBe(36);

    node.isSelected = true;
    old.isSelected = true;
    project.stage = [node, old];
    project.historyManager = new HistoryManager(project as never);
    TextNodeSmartTools.setSelectedTextNodesFontSize(project as never, 20);
    expect(project.stage.map((n) => n.getFontSize())).toEqual([20, 20]);
    project.historyManager.undo();
    expect(project.stage.map((n) => n.getFontSize())).toEqual([8, 36]);
  });

  it("fixing the width keeps every node as wide as it is now, and releasing it follows the text again", () => {
    const project = {
      stage: [] as TextNode[],
      projectState: 0,
      emit: vi.fn(),
      graphMethods: { edgeParentArray: () => [] },
      stageManager: {
        getSelectedEntities: () => project.stage.filter((node) => node.isSelected),
        updateReferences: vi.fn(),
      },
      syncAssociationManager: { syncFrom: vi.fn() },
      historyManager: null as unknown as HistoryManager,
    };
    const make = (uuid: string, text: string) =>
      new TextNode(project as never, {
        uuid,
        text,
        collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(0, 0))]),
      });
    const short = make("short", "方法对比");
    const long = make("long", "字".repeat(80));
    project.stage = [short, long];
    project.historyManager = new HistoryManager(project as never);
    short.isSelected = long.isSelected = true;
    const widths = () => project.stage.map((node) => node.rectangle.width);
    const fitted = widths();

    TextNodeSmartTools.setSelectedTextNodesFixedWidth(project as never, true);
    expect(project.stage.map((node) => node.sizeAdjust)).toEqual(["manual", "manual"]);
    expect(widths()).toEqual(fitted);
    for (const node of project.stage) node.rename("短");
    expect(widths()).toEqual(fitted);
    short.rename("方法对比");
    long.rename("字".repeat(80));

    TextNodeSmartTools.setSelectedTextNodesFixedWidth(project as never, false);
    expect(project.stage.map((node) => node.sizeAdjust)).toEqual(["auto", "auto"]);
    expect(widths()).toEqual(fitted);
  });
});
