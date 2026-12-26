import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { beforeEach, describe, expect, it, vi } from "vitest";

const settings = vi.hoisted(() => ({ viewerMode: false, mouseLeftMode: "selectAndMove", watch: vi.fn() }));
vi.mock("@/core/Project", () => ({
  Project: class Project {},
  ProjectState: { Saved: 0, Unsaved: 2 },
  service: () => (value: unknown) => value,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 16 },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: settings }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: {} }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector(text.length * size, size),
}));

import { ControllerEntityResizeClass } from "@/core/service/controlService/controller/concrete/ControllerEntityResize";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { ResizeHandle } from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { CursorNameEnum } from "@/types/cursors";
import { beginBoxResize, findBoxHandle, renderBoxHandles, resizeCursor } from "./BoxResize";
import { boundsWithImageLabel } from "./ImageLabel";

const boxAt = (x: number, y: number, width: number, height: number) =>
  new CollisionBox([new Rectangle(new Vector(x, y), new Vector(width, height))]);

function board(scale = 1) {
  const stage: Entity[] = [];
  const project = {
    stage,
    attachments: new Map<string, Blob>(),
    sectionMoveDepth: 0,
    camera: { currentScale: scale },
    controller: { setCursorName: vi.fn() },
    renderer: {
      transformView2World: (value: Vector) => value.divide(scale),
      transformWorld2View: (value: Vector) => value.multiply(scale),
    },
    sectionMethods: { isEntityCoveredByBigTitleSection: vi.fn(() => false) },
    sectionCollisionSolver: { solveOverlaps: vi.fn() },
    shapeRenderer: { renderRect: vi.fn() },
    stageStyleManager: {
      currentStyle: { Background: new Color(255, 255, 255), CollideBoxSelected: new Color(80, 160, 255, 0.35) },
    },
    stageManager: {
      getSelectedEntities: () => stage.filter(({ isSelected }) => isSelected),
      getSelectedAssociations: () => [],
      getEntities: () => stage,
    },
    historyManager: { recordStep: vi.fn() },
  };
  const add = <T extends Entity>(entity: T, isSelected = true): T => {
    entity.isSelected = isSelected;
    stage.push(entity);
    return entity;
  };
  const drag = (from: Vector, to: Vector): boolean => {
    const hit = findBoxHandle(project as never, from);
    if (!hit) throw new Error("not on a handle");
    const resize = beginBoxResize(project as never, hit, from);
    resize.update(to);
    return resize.finish();
  };
  const handleAt = (x: number, y: number): ResizeHandle | undefined =>
    findBoxHandle(project as never, new Vector(x, y))?.handle;
  return { project, add, drag, handleAt };
}

type Board = ReturnType<typeof board>;
const note = ({ project }: Board) =>
  new FileCardNode(project as never, { fileKind: "md", collisionBox: boxAt(100, 100, 300, 200) } as never);

beforeEach(() => {
  settings.viewerMode = false;
  settings.mouseLeftMode = "selectAndMove";
});

describe("按在哪个角、哪条边上", () => {
  it("图片标题和原图共用外框的拖动手柄，调大小时保持图片比例", () => {
    const b = board();
    Object.assign(b.project, { textRenderer: { layoutClampedLines: (value: string) => [value] } });
    const image = b.add(
      new FileCardNode(b.project as never, {
        fileKind: "image",
        imageLabel: "睡眠结构",
        collisionBox: boxAt(100, 100, 300, 200),
      }),
    );
    const frame = boundsWithImageLabel(b.project as never, image);
    expect(frame.left).toBe(100);
    expect(frame.right).toBe(400);
    expect(frame.bottom).toBeCloseTo(300);
    expect(frame.top).toBeLessThan(100);
    expect(b.handleAt(frame.left, frame.top)).toEqual({ x: -1, y: -1 });
    expect(b.handleAt(100, 100)).toEqual({ x: -1, y: 0 });
    expect(b.handleAt(250, 100)).toBeUndefined();
    expect(b.handleAt(400, 300)).toEqual({ x: 1, y: 1 });
    expect(b.handleAt(432, 324)).toBeUndefined();
    expect(b.drag(frame.rightBottom, frame.rightBottom.add(new Vector(60, 40)))).toBe(true);
    expect(image.rectangle.size).toEqual(new Vector(360, 240));
    const resized = boundsWithImageLabel(b.project as never, image);
    expect(resized.leftTop).toEqual(frame.leftTop);
    expect(resized.rightBottom).toEqual(image.rectangle.rightBottom);
    image.imageLabelCorner = "bottomRight";
    const below = boundsWithImageLabel(b.project as never, image);
    expect(below.leftTop).toEqual(image.rectangle.leftTop);
    expect(below.right).toBe(image.rectangle.right);
    expect(below.bottom).toBeGreaterThan(image.rectangle.bottom);
    expect(b.handleAt(below.right, below.bottom)).toEqual({ x: 1, y: 1 });
    expect(b.handleAt(below.center.x, image.rectangle.bottom)).toBeUndefined();
  });

  it("四个角、四条边都能拖，框里面不能", () => {
    const b = board();
    b.add(note(b));
    expect(b.handleAt(100, 100)).toEqual({ x: -1, y: -1 });
    expect(b.handleAt(400, 100)).toEqual({ x: 1, y: -1 });
    expect(b.handleAt(100, 300)).toEqual({ x: -1, y: 1 });
    expect(b.handleAt(400, 300)).toEqual({ x: 1, y: 1 });
    // 边上不在小方块上的地方也算
    expect(b.handleAt(97, 160)).toEqual({ x: -1, y: 0 });
    expect(b.handleAt(405, 160)).toEqual({ x: 1, y: 0 });
    expect(b.handleAt(180, 97)).toEqual({ x: 0, y: -1 });
    expect(b.handleAt(180, 305)).toEqual({ x: 0, y: 1 });
    expect(b.handleAt(180, 160)).toBeUndefined();
    expect(b.handleAt(415, 160)).toBeUndefined();
  });

  it("缩小以后在屏幕上还是一样好点中；小得没地方放时只留右下角", () => {
    const half = board(0.5);
    half.add(note(half));
    expect(half.handleAt(412, 160)).toEqual({ x: 1, y: 0 });
    const tiny = board(0.1);
    tiny.add(note(tiny));
    expect(tiny.handleAt(400, 300)).toEqual({ x: 1, y: 1 });
    expect(tiny.handleAt(450, 350)).toEqual({ x: 1, y: 1 });
    expect(tiny.handleAt(460, 360)).toBeUndefined();
    renderBoxHandles(tiny.project as never);
    expect(tiny.project.shapeRenderer.renderRect).toHaveBeenCalledOnce();
    const [frame] = tiny.project.shapeRenderer.renderRect.mock.calls[0];
    expect(frame.center).toEqual(new Vector(40, 30));
    expect(frame.size).toEqual(Vector.same(5));
    expect(tiny.handleAt(100, 100)).toBeUndefined();
    expect(tiny.handleAt(100, 200)).toBeUndefined();
  });

  it("没选中、选中好几个、正在改字、被分组的名字蒙住、只读时都没有", () => {
    const b = board();
    const card = b.add(note(b));
    expect(b.handleAt(400, 300)).toBeDefined();

    card.isSelected = false;
    expect(b.handleAt(400, 300)).toBeUndefined();
    card.isSelected = true;

    const other = b.add(note(b));
    expect(b.handleAt(400, 300)).toBeUndefined();
    other.isSelected = false;

    Object.assign(card, { isEditing: true });
    expect(b.handleAt(400, 300)).toBeUndefined();
    Object.assign(card, { isEditing: false });

    b.project.sectionMethods.isEntityCoveredByBigTitleSection.mockReturnValueOnce(true);
    expect(b.handleAt(400, 300)).toBeUndefined();

    settings.viewerMode = true;
    expect(b.handleAt(400, 300)).toBeUndefined();
    settings.viewerMode = false;
    settings.mouseLeftMode = "draw";
    expect(b.handleAt(400, 300)).toBeUndefined();
  });

  it("画出八个小方块，边短时只画四个角", () => {
    const b = board();
    b.add(note(b));
    renderBoxHandles(b.project as never);
    expect(b.project.shapeRenderer.renderRect).toHaveBeenCalledTimes(8);
    const small = board(0.2);
    small.add(note(small));
    renderBoxHandles(small.project as never);
    expect(small.project.shapeRenderer.renderRect).toHaveBeenCalledTimes(4);
  });

  it("鼠标样式和拖的方向一致", () => {
    expect(resizeCursor({ x: 0, y: 1 })).toBe(CursorNameEnum.NsResize);
    expect(resizeCursor({ x: -1, y: 0 })).toBe(CursorNameEnum.EwResize);
    expect(resizeCursor({ x: -1, y: -1 })).toBe(CursorNameEnum.NwseResize);
    expect(resizeCursor({ x: 1, y: -1 })).toBe(CursorNameEnum.NeswResize);
  });
});

describe("拖着调大小", () => {
  it("对面的边不动，缩过头时停在最小的大小", () => {
    const b = board();
    const card = b.add(note(b));
    expect(b.drag(new Vector(100, 100), new Vector(60, 80))).toBe(true);
    expect(card.rectangle).toEqual(new Rectangle(new Vector(60, 80), new Vector(340, 220)));
    b.drag(new Vector(400, 160), new Vector(450, 500));
    expect(card.rectangle).toEqual(new Rectangle(new Vector(60, 80), new Vector(390, 220)));
    b.drag(new Vector(60, 80), new Vector(2000, 2000));
    expect([card.rectangle.right, card.rectangle.bottom]).toEqual([450, 300]);
    expect(card.rectangle.size).toEqual(new Vector(140, 80));
  });

  it("手抖一两个像素不算；拖出去又拖回原处也不算改过", () => {
    const b = board();
    const card = b.add(note(b));
    const start = card.rectangle.clone();
    expect(b.drag(new Vector(400, 300), new Vector(402, 301))).toBe(false);
    expect(card.rectangle).toEqual(start);
    const point = new Vector(400, 300);
    const resize = beginBoxResize(b.project as never, findBoxHandle(b.project as never, point)!, point);
    resize.update(new Vector(480, 350));
    resize.update(point);
    expect(resize.finish()).toBe(false);
  });

  it("图片保持长宽比：拖角时对角不动，拖一条边时从中间往两边长", () => {
    const b = board();
    const picture = b.add(
      new FileCardNode(
        b.project as never,
        {
          fileKind: "image",
          attachmentId: "a",
          collisionBox: boxAt(100, 100, 300, 200),
        } as never,
      ),
    );
    b.drag(new Vector(100, 100), new Vector(-50, 100));
    expect(picture.rectangle).toEqual(new Rectangle(new Vector(-50, 0), new Vector(450, 300)));
    b.drag(new Vector(400, 80), new Vector(250, 80));
    expect(picture.rectangle).toEqual(new Rectangle(new Vector(-50, 50), new Vector(300, 200)));
  });

  it("文字框：拖左右改宽度、字重新折行；拖下边只能比字高；从上边往下拖过头时底边不动", () => {
    const b = board();
    const node = b.add(new TextNode(b.project as never, { text: "字".repeat(10), collisionBox: boxAt(0, 0, 0, 0) }));
    expect(node.rectangle.size).toEqual(new Vector(348, 76));
    b.drag(new Vector(0, 25), new Vector(160, 25));
    expect(node.rectangle).toEqual(new Rectangle(new Vector(160, 0), new Vector(188, 124)));
    b.drag(new Vector(254, 124), new Vector(254, 20));
    expect(node.rectangle.size).toEqual(new Vector(188, 124));
    b.drag(new Vector(254, 124), new Vector(254, 200));
    expect(node.rectangle.size).toEqual(new Vector(188, 200));
    b.drag(new Vector(254, 0), new Vector(254, 190));
    expect(node.rectangle).toEqual(new Rectangle(new Vector(160, 76), new Vector(188, 124)));
  });

  it("灵感卡片和链接也能随便拖", () => {
    const b = board();
    const idea = b.add(new InspirationCardNode(b.project as never, { collisionBox: boxAt(0, 0, 280, 260) } as never));
    b.drag(new Vector(280, 260), new Vector(400, 200));
    expect(idea.rectangle.size).toEqual(new Vector(400, 200));
    idea.isSelected = false;
    const link = b.add(new UrlNode(b.project as never, { title: "a", collisionBox: boxAt(0, 0, 300, 150) } as never));
    b.drag(new Vector(300, 150), new Vector(500, 220));
    expect(link.rectangle.size).toEqual(new Vector(500, 220));
    expect(link.urlRectangle.height).toBe(50);
    link.rename("b");
    expect(link.rectangle.size).toEqual(new Vector(500, 220));
  });

  it("外面的分组跟着变，松手才推开旁边的分组", () => {
    const b = board();
    const card = b.add(note(b));
    const outer = { adjustLocationAndSize: vi.fn(), parentSection: null };
    const inner = { adjustLocationAndSize: vi.fn(), parentSection: outer };
    Object.defineProperty(card, "parentSection", { value: inner });
    Object.defineProperty(card, "nearestLockedAncestorSection", { value: null });
    const point = new Vector(400, 300);
    const resize = beginBoxResize(b.project as never, findBoxHandle(b.project as never, point)!, point);
    resize.update(new Vector(500, 400));
    expect(inner.adjustLocationAndSize).toHaveBeenCalledOnce();
    expect(outer.adjustLocationAndSize).toHaveBeenCalledOnce();
    expect(b.project.sectionCollisionSolver.solveOverlaps).not.toHaveBeenCalled();
    resize.finish();
    expect(b.project.sectionCollisionSolver.solveOverlaps.mock.calls).toEqual([[inner], [outer]]);
    expect(b.project.sectionMoveDepth).toBe(0);
  });
});

describe("鼠标", () => {
  const at = (x: number, y: number) => ({ button: 0, clientX: x, clientY: y }) as MouseEvent;

  it("移到边上换成双向箭头，移开换回来；拖一次只记一步", () => {
    const b = board();
    const card = b.add(note(b));
    const controller = new ControllerEntityResizeClass(b.project as never);
    controller.mousemove(at(400, 160));
    expect(b.project.controller.setCursorName).toHaveBeenLastCalledWith(CursorNameEnum.EwResize);
    controller.mousemove(at(250, 200));
    expect(b.project.controller.setCursorName).toHaveBeenLastCalledWith(CursorNameEnum.Default);

    controller.mousedown(at(400, 160));
    controller.mousemove(at(430, 160));
    controller.mousemove(at(460, 160));
    controller.mouseup(at(460, 160));
    expect(card.rectangle.width).toBe(360);
    expect(b.project.historyManager.recordStep).toHaveBeenCalledOnce();
    controller.mousemove(at(600, 160));
    expect(card.rectangle.width).toBe(360);
  });

  it("双击文字框的边回到跟着字走；双击框外一点点不会新建框，双击框里照常打开", () => {
    const b = board();
    const node = b.add(new TextNode(b.project as never, { text: "字字字", collisionBox: boxAt(0, 0, 0, 0) }));
    node.resizeTo(new Vector(300, 200), { x: 1, y: 1 });
    const controller = new ControllerEntityResizeClass(b.project as never);
    expect(controller.resetSizeAt(at(150, 100))).toBe(false);
    expect(controller.resetSizeAt(at(300, 100))).toBe(true);
    expect(node.rectangle.size).toEqual(new Vector(124, 76));
    expect(b.project.historyManager.recordStep).toHaveBeenCalledOnce();
    expect(controller.resetSizeAt(at(128, 20))).toBe(true);
    expect(controller.resetSizeAt(at(122, 20))).toBe(false);
    expect(b.project.historyManager.recordStep).toHaveBeenCalledOnce();
  });
});
