// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({
  Settings: { mouseLeftMode: "selectAndMove", autoAdjustLineEndpointsByMouseTrack: false },
}));
vi.mock("@/utils/platform", () => ({ isMac: false }));
vi.mock("@/core/service/controlService/MouseLocation", () => ({ MouseLocation: { vector: () => new Vector(0, 0) } }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({
  SoundService: { play: { connectLineStart: vi.fn(), connectFindTarget: vi.fn() } },
}));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/LineEffect", () => ({ LineEffect: {} }));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/RectangleNoteEffect", () => ({
  RectangleNoteEffect: class {},
}));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/SparkBurstEffect", () => ({
  SparkBurstEffect: class {},
}));
vi.mock("@/core/stage/stageObject/abstract/ConnectableEntity", () => ({ ConnectableEntity: class {} }));
vi.mock("@/core/stage/stageObject/entity/ConnectPoint", () => ({ ConnectPoint: class {} }));
vi.mock("@/core/stage/stageObject/entity/ImageNode", () => ({ ImageNode: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));

import { SoundService } from "@/core/service/feedbackService/SoundService";
import { ControllerNodeConnectionClass } from "./ControllerNodeConnection";

function setup() {
  const rectangle = { clone: () => rectangle };
  const node = (isSelected: boolean) => ({
    isSelected,
    collisionBox: { getRectangle: () => rectangle, isContainsPoint: () => false },
  });
  const clicked = node(true);
  const others = [node(true), node(true)];
  const project = {
    stageManager: {
      getConnectableEntity: () => [clicked, ...others],
      findConnectableEntityByLocation: vi.fn<() => unknown>(() => clicked),
    },
    renderer: { transformView2World: (point: Vector) => point.multiply(1 / project.camera.currentScale) },
    camera: { currentScale: 1 },
    effects: { addEffect: vi.fn() },
    stageStyleManager: { currentStyle: { effects: { successShadow: { clone: () => ({}) } } } },
    controller: { isMouseDown: [false, false, true], setCursorName: vi.fn(), rectangleSelect: {}, cutting: {} },
  };
  const event = (x: number) => ({ button: 2, clientX: x, clientY: 0 }) as MouseEvent;
  const controller = new ControllerNodeConnectionClass(project as never);
  return { controller, project, event };
}

describe("right-drag connecting", () => {
  it("stays quiet while the right button is only pressed, so opening the menu on a selection draws no lines", () => {
    const { controller, project, event } = setup();
    controller.mousedown(event(10));
    expect(controller.isUsing).toBe(true);
    expect(controller.showsPreview).toBe(false);
    controller.mousemove(event(12));
    expect(controller.showsPreview).toBe(false);
    // 缩得再小，手抖一两个像素也还是「点一下」
    project.camera.currentScale = 0.2;
    controller.mousedown(event(10));
    controller.mousemove(event(12));
    expect(controller.showsPreview).toBe(false);
    expect(project.effects.addEffect).not.toHaveBeenCalled();
    expect(SoundService.play.connectLineStart).not.toHaveBeenCalled();
    expect(project.controller.setCursorName).not.toHaveBeenCalled();
    controller.dispose();
  });

  it("starts previewing from every selected node once the pointer is dragged away", () => {
    const { controller, project, event } = setup();
    controller.mousedown(event(10));
    controller.mousemove(event(40));
    expect(controller.showsPreview).toBe(true);
    expect(controller.connectFromEntities).toHaveLength(3);
    expect(project.effects.addEffect).toHaveBeenCalledTimes(3);
    expect(SoundService.play.connectLineStart).toHaveBeenCalledTimes(1);
    controller.mouseMoveOutWindowForcedShutdown(new Vector(0, 0));
    expect(controller.showsPreview).toBe(false);
    controller.dispose();
  });

  it("snaps the preview to the same node the release will connect to, and lets go of it again", () => {
    const { controller, project, event } = setup();
    const group = { isSelected: false, collisionBox: {} };
    controller.mousedown(event(10));
    project.stageManager.findConnectableEntityByLocation.mockReturnValue(group);
    vi.mocked(SoundService.play.connectFindTarget).mockClear();
    controller.mousemove(event(40));
    controller.mousemove(event(50));
    expect(controller.connectToEntity).toBe(group);
    expect(SoundService.play.connectFindTarget).toHaveBeenCalledTimes(1);
    project.stageManager.findConnectableEntityByLocation.mockReturnValue(null);
    controller.mousemove(event(60));
    expect(controller.connectToEntity).toBeNull();
    controller.dispose();
  });
});
