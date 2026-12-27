import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { Project } from "@/core/Project";
import { resizeHandleSize } from "@/core/stage/stageObject/abstract/StageObjectInterface";
vi.mock("@/core/Project", () => ({ Project: class {} }));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 24, NODE_PADDING: 10 } }));
vi.mock("@/core/service/Settings", () => ({ Settings: { mouseLeftMode: "selectAndMove" } }));
vi.mock("@/core/stage/stageObject/abstract/ConnectableEntity", () => ({ ConnectableEntity: class {} }));
vi.mock("@/core/stage/stageObject/abstract/StageEntity", () => ({ Entity: class {} }));
vi.mock("@/core/stage/stageObject/association/MutiTargetUndirectedEdge", () => ({
  MultiTargetUndirectedEdge: class {},
}));
vi.mock("@/utils/font", () => ({ getTextSize: () => new Vector(50, 24) }));
import { Section } from "./Section";
import { MultiTargetUndirectedEdge } from "../association/MutiTargetUndirectedEdge";
import { CollisionBox } from "../collisionBox/collisionBox";

describe("section resize handles", () => {
  it("shrinks the visible square and hit area together, then leaves tiny frames draggable", () => {
    const camera = { currentScale: 1 };
    const project = { camera, sectionMethods: { isEntityCoveredByBigTitleSection: () => false } } as unknown as Project;
    const section = new Section(project, { manualBounds: new Rectangle(Vector.getZero(), Vector.same(300)) });
    section.isSelected = true;
    const corner = section.rectangle.rightBottom;
    const outside = (px: number) => corner.add(Vector.same(px / camera.currentScale));
    expect(section.getResizeHandles()).toHaveLength(8);
    expect(resizeHandleSize(camera.currentScale)).toBe(9);
    expect(section.findResizeHandle(outside(6))).toEqual({ x: 1, y: 1 });

    camera.currentScale = 0.1;
    expect(section.getResizeHandles()).toHaveLength(4);
    expect(resizeHandleSize(camera.currentScale)).toBe(5);
    expect(section.findResizeHandle(outside(4))).toEqual({ x: 1, y: 1 });
    expect(section.findResizeHandle(outside(6))).toBeNull();

    camera.currentScale = 0.03;
    expect(section.getResizeHandles()).toHaveLength(0);
    expect(section.findResizeHandle(corner)).toBeNull();
  });
});

describe("section enclosure bounds", () => {
  it.each(["convex", "circle"])("includes internal %s outlines but excludes crossing edges", (renderType) => {
    const node = (x: number) => ({
      collisionBox: new CollisionBox([new Rectangle(new Vector(x, 100), new Vector(40, 40))]),
    });
    const a = node(100),
      b = node(200),
      outside = node(2000);
    const edge = Object.assign(Object.create(MultiTargetUndirectedEdge.prototype), {
      renderType,
      associationList: [a, b],
      collisionBox: new CollisionBox([new Rectangle(new Vector(50, 20), new Vector(300, 300))]),
    });
    const crossing = Object.assign(Object.create(MultiTargetUndirectedEdge.prototype), {
      renderType,
      associationList: [a, outside],
      collisionBox: new CollisionBox([new Rectangle(new Vector(-1000, -1000), new Vector(4000, 4000))]),
    });
    const section = Object.assign(Object.create(Section.prototype), {
      text: "group",
      children: [a, b],
      project: { stageManager: { getAssociations: () => [edge, crossing] } },
      _collisionBoxNormal: new CollisionBox([]),
      collapsedCollisionBox: () => new CollisionBox([]),
    });
    section.adjustLocationAndSize();
    let rect = section._collisionBoxNormal.getRectangle();
    expect(rect.left).toBe(20);
    expect(rect.right).toBe(380);
    expect(rect.bottom).toBe(350);
    edge.renderType = "line";
    section.adjustLocationAndSize();
    rect = section._collisionBoxNormal.getRectangle();
    expect(rect.left).toBe(70);
    expect(rect.right).toBe(270);
    expect(rect.bottom).toBe(170);
  });
});
