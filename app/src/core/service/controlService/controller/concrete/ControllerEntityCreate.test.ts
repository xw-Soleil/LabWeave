import { describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
import type { Project } from "@/core/Project";

vi.mock("@/core/service/Settings", () => ({ Settings: { doubleClickEmptySpaceAction: "createTextNode" } }));

import { ControllerEntityCreateClass } from "./ControllerEntityCreate";

describe("double-click creation", () => {
  it("requests immediate editing for a new text node", () => {
    const addTextNodeByLocation = vi.fn();
    const project = {
      controller: { camera: {}, pressingKeySet: new Set() },
      rectangleSelect: { shutDown: vi.fn() },
      renderer: { transformView2World: (point: Vector) => point },
      stageManager: {
        findEntityByLocation: vi.fn().mockReturnValueOnce(null).mockReturnValueOnce({ uuid: "group" }),
        isEntityOnLocation: () => false,
        isAssociationOnLocation: () => false,
      },
      sectionMethods: { getSectionsByInnerLocation: () => [] },
      controllerUtils: { addTextNodeByLocation },
    } as unknown as Project;
    const controller = new ControllerEntityCreateClass(project);
    controller.mouseDoubleClick({ button: 0, clientX: 80, clientY: 60 } as MouseEvent);
    expect(addTextNodeByLocation).toHaveBeenCalledWith(new Vector(80, 60), true, true);
    // 双击分组停靠的名字条是改名，不另建卡片
    controller.mouseDoubleClick({ button: 0, clientX: 80, clientY: 60 } as MouseEvent);
    expect(addTextNodeByLocation).toHaveBeenCalledTimes(1);
  });
});
