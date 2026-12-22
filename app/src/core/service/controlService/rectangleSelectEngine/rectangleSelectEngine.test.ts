import type { Project } from "@/core/Project";
import { Vector } from "@graphif/data-structures";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/service/Settings", () => ({
  Settings: { rectangleSelectWhenRight: "intersect", rectangleSelectWhenLeft: "intersect" },
}));
vi.mock("@/core/service/feedbackService/effectEngine/concrete/RectangleFadeEffect", () => ({
  RectangleFadeEffect: class {},
}));
vi.mock("@/core/stage/stageObject/association/Edge", () => ({ Edge: class {} }));
vi.mock("@/core/stage/stageObject/entity/ImageNode", () => ({ ImageNode: class {} }));
vi.mock("@/utils/platform", () => ({ isMac: false }));

import { RectangleSelect } from "./rectangleSelectEngine";

const object = (uuid: string) => ({
  uuid,
  isSelected: false,
  isHiddenBySectionCollapse: false,
  collisionBox: { isIntersectsWithRectangle: () => true },
});

describe("框选", () => {
  it.each([[[]], [["control"]]])("分组缩小蒙住以后，里面的卡片和连线框不到（按着 %j）", (keys) => {
    const [group, inside, edge, inner] = [object("group"), object("inside"), object("edge"), object("inner")];
    const entities = [group, inside];
    const project = {
      stageManager: {
        getEntities: () => entities,
        getAssociations: () => [edge, inner],
        getStageObjects: () => [group, inside, edge, inner],
      },
      sectionMethods: {
        getInnermostSectionByLocation: () => null,
        isEntityCoveredByBigTitleSection: (entity: unknown) => entity === inside,
        isAssociationCoveredByBigTitleSection: (association: unknown) => association === inner,
      },
      controller: { pressingKeySet: new Set(keys), lastSelectedEntityUUID: new Set(), lastSelectedEdgeUUID: new Set() },
      controllerUtils: { selectedEntityNormalizing: vi.fn() },
    };
    const select = new RectangleSelect(project as unknown as Project);
    select.startSelecting(Vector.getZero());
    select.moveSelecting(new Vector(100, 100));
    expect([group.isSelected, inside.isSelected]).toEqual([true, false]);

    entities.length = 0;
    select.startSelecting(Vector.getZero());
    select.moveSelecting(new Vector(100, 100));
    expect([edge.isSelected, inner.isSelected]).toEqual([true, false]);
  });
});
