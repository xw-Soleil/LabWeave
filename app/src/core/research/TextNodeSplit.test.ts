import type { Project } from "@/core/Project";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class {},
  ProjectState: { Saved: 0, Unsaved: 2 },
  service: () => (value: unknown) => value,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 32, NODE_PADDING: 14 } }));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: vi.fn(), defaultFontFamily: "sans-serif" } }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector(text.length * size, size),
}));

import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { splitTextNode } from "./TextNodeSplit";

function setup(
  text: string,
  options: Partial<ConstructorParameters<typeof TextNode>[1]> = {},
  parentSection: unknown = null,
) {
  const added: TextNode[] = [];
  const project = {
    stageManager: {
      add: vi.fn((node: TextNode) => void added.push(node)),
      clearSelectAll: vi.fn(),
    },
    nodeConnector: { connectConnectableEntity: vi.fn() },
    sectionInOutManager: { goInSection: vi.fn() },
    historyManager: { recordStep: vi.fn() },
    syncAssociationManager: { syncFrom: vi.fn() },
    sectionCollisionSolver: { solveOverlaps: vi.fn() },
  };
  const node = new TextNode(project as unknown as Project, {
    text,
    collisionBox: new CollisionBox([new Rectangle(new Vector(100, 50), new Vector(0, 0))]),
    ...options,
  });
  node.parentSection = parentSection as never;
  splitTextNode(project as unknown as Project, node);
  return { project, node, added };
}

describe("按标题拆开", () => {
  it("总标题留在原来的框里，每一节在右边各成一个框，从上到下不重叠，用线连过去", () => {
    const { project, node, added } = setup("# 方法\n一句话\n## 切碎\n小节一\n## 再拼");
    expect(node.text).toBe("# 方法\n一句话");
    expect(added.map(({ text }) => text)).toEqual(["## 切碎\n小节一", "## 再拼"]);
    const [first, second] = added.map(({ rectangle }) => rectangle);
    expect(node.rectangle.left).toBe(100);
    expect(first.left).toBe(node.rectangle.right + 96);
    expect(second.left).toBe(first.left);
    expect(first.top).toBe(50);
    expect(second.top).toBe(first.bottom + 32);
    // 总标题对着右边这一列的中间
    expect(node.rectangle.center.y).toBeCloseTo((first.top + second.bottom) / 2);
    expect(project.nodeConnector.connectConnectableEntity.mock.calls.map(([from, to]) => [from, to])).toEqual(
      added.map((part) => [node, part]),
    );
  });

  it("没有总标题时，第一节留在原来的框里，其余排在下面，不连线", () => {
    const { project, node, added } = setup("## 切碎\n小节一\n## 再拼");
    expect(node.text).toBe("## 切碎\n小节一");
    expect(node.rectangle.location).toEqual(new Vector(100, 50));
    expect(added.map(({ text }) => text)).toEqual(["## 再拼"]);
    expect(added[0].rectangle.location).toEqual(new Vector(100, node.rectangle.bottom + 32));
    expect(project.nodeConnector.connectConnectableEntity).not.toHaveBeenCalled();
  });

  it("新框的样子和原来的一样，拆完都选中，算一步操作", () => {
    const { project, node, added } = setup("# 方法\n## 切碎", {
      color: Color.Red,
      textAlign: "center",
      fontWeight: "bold",
      fontFamily: "serif",
      fontScaleLevel: 1,
    });
    const [part] = added;
    expect(part).toMatchObject({ textAlign: "center", fontWeight: "bold", fontFamily: "serif", fontScaleLevel: 1 });
    expect(part.color).toEqual(Color.Red);
    expect(part.color).not.toBe(node.color);
    expect([node.isSelected, part.isSelected]).toEqual([true, true]);
    expect(project.historyManager.recordStep).toHaveBeenCalledOnce();
  });

  it("在分组里拆开，新框也进这个分组", () => {
    const section = { adjustLocationAndSize: vi.fn(), parentSection: null };
    const { project, added } = setup("# 方法\n## 切碎\n## 再拼", {}, section);
    expect(added).toHaveLength(2);
    expect(project.sectionInOutManager.goInSection).toHaveBeenCalledExactlyOnceWith(added, section);
    expect(section.adjustLocationAndSize).toHaveBeenCalled();
  });

  it("没有能拆的标题就什么都不动", () => {
    const { project, node, added } = setup("# 只有一个标题\n正文");
    expect(node.text).toBe("# 只有一个标题\n正文");
    expect(added).toEqual([]);
    expect(project.historyManager.recordStep).not.toHaveBeenCalled();
  });
});
