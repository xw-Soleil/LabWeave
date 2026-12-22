import { beforeEach, describe, expect, it, vi } from "vitest";
import { Vector } from "@graphif/data-structures";
const { findRaisedBar } = vi.hoisted(() => ({ findRaisedBar: vi.fn() }));
vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/research/SectionNames", () => ({ findRaisedBar }));
vi.mock("@/core/stage/stageObject/association/MutiTargetUndirectedEdge", () => ({
  MultiTargetUndirectedEdge: class {},
}));
import { MouseInteraction } from "./stageMouseInteractionCore";

beforeEach(() => findRaisedBar.mockReturnValue(null));

function setup() {
  const contains = vi.fn((location: Vector) => location.x === 99);
  const edge = { isIntersectsWithLocation: contains };
  const project = {
    stageManager: {
      getEdges: () => [edge],
      getAssociations: () => [],
      getSections: () => [],
      getConnectPoints: () => [],
    },
    sectionMethods: { isAssociationCoveredByBigTitleSection: () => false },
  };
  return { contains, edge, interaction: new MouseInteraction(project as never) };
}

describe("hover coalescing", () => {
  it("tests only the latest location and shares results across renderers and edit actions", () => {
    const { contains, edge, interaction } = setup();
    for (let i = 0; i < 100; i++) interaction.updateByMouseMove(new Vector(i, 0));
    expect(contains).not.toHaveBeenCalled();
    expect(interaction.firstHoverEdge).toBe(edge);
    expect(interaction.hoverEdges).toEqual([edge]);
    expect(interaction.hoverSections).toEqual([]);
    expect(contains).toHaveBeenCalledTimes(1);
    interaction.updateByMouseMove(new Vector(0, 0));
    expect(interaction.firstHoverEdge).toBeUndefined();
    expect(contains).toHaveBeenCalledTimes(2);
  });

  it("鼠标在停住的分组名字条上时，只算悬停在这个分组上，底下的连线不算", () => {
    const { interaction } = setup();
    const section = {};
    findRaisedBar.mockReturnValue(section);
    interaction.updateByMouseMove(new Vector(99, 0));
    expect(interaction.firstHoverSection).toBe(section);
    expect(interaction.firstHoverEdge).toBeUndefined();
  });
});
