import type { Project } from "@/core/Project";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class {},
  ProjectState: { Saved: 0, Unsaved: 2 },
  service: () => (value: unknown) => value,
}));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 16 },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: vi.fn(), defaultFontFamily: "sans-serif" } }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: {} }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector(text.length * size, size),
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: {} }));

import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { splitTextNode } from "./TextNodeSplit";

function setup(
  text: string,
  options: Partial<ConstructorParameters<typeof TextNode>[1]> = {},
  parentSection: Section | null = null,
  /** 旁边别的卡片放在哪里，按拆开之前的框算 */
  around: (box: Rectangle) => Vector[] = () => [],
) {
  const added: TextNode[] = [];
  const sections = parentSection ? [parentSection] : [];
  const project = {
    stageManager: {
      add: vi.fn((node: TextNode) => void added.push(node)),
      clearSelectAll: vi.fn(),
      getEntities: () => [node, ...others, ...added, ...sections],
      getTopLevelEntities: () => (parentSection ? sections : [node, ...others, ...added]),
      getSections: () => sections,
      updateReferences: vi.fn(),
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
  node.parentSection = parentSection;
  const old = node.rectangle.clone();
  const others = around(old).map(
    (location) =>
      new TextNode(project as unknown as Project, {
        text: "别的",
        collisionBox: new CollisionBox([new Rectangle(location, new Vector(0, 0))]),
      }),
  );
  splitTextNode(project as unknown as Project, node);
  return { project, node, added, old, others };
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

  it("排在右边的新框会压到的卡片往右让开，原来的间隔还在；离得远的和在左边的不动", () => {
    const { added, old, others } = setup("# 方法\n## 切碎\n小节一\n## 再拼\n小节二", {}, null, (box) => [
      new Vector(box.right + 30, 50),
      new Vector(box.right + 3000, 50),
      new Vector(-500, 50),
    ]);
    const [beside, far, leftward] = others.map(({ rectangle }) => rectangle);
    const right = Math.max(...added.map(({ rectangle }) => rectangle.right));
    // 让开的距离取整，最多多出不到 1
    expect(Math.floor(beside.left - right)).toBe(30);
    expect(beside.top).toBe(50);
    expect(far.location).toEqual(new Vector(old.right + 3000, 50));
    expect(leftward.location).toEqual(new Vector(-500, 50));
  });

  it("排在下面的新框会压到的卡片往下让开", () => {
    const { added, others } = setup("## 切碎\n小节一\n## 再拼\n小节二", {}, null, (box) => [
      new Vector(100, box.bottom + 20),
      new Vector(100, -200),
    ]);
    const [below, above] = others.map(({ rectangle }) => rectangle);
    expect(below.left).toBe(100);
    expect(Math.floor(below.top - added[0].rectangle.bottom)).toBe(20);
    expect(above.location).toEqual(new Vector(100, -200));
  });

  it("原来的框写着写着变大，已经盖到了右边、下面的卡片，拆开后也分得开", () => {
    const { node, added, others } = setup("# 方法\n## 切碎\n小节一\n## 再拼\n小节二", {}, null, (box) => [
      new Vector(box.right - 90, 150),
      new Vector(110, box.bottom - 60),
    ]);
    const all = [node, ...added, ...others].map(({ rectangle }) => rectangle);
    all.forEach((a, i) => all.forEach((b, j) => expect(i < j && a.isCollideWith(b), `${i} ${j}`).toBe(false)));
  });

  it("在分组里拆开，新框也进这个分组", () => {
    const section = {
      children: [],
      collisionBox: new CollisionBox([new Rectangle(new Vector(70, 0), new Vector(300, 400))]),
      adjustLocationAndSize: vi.fn(),
      parentSection: null,
    } as unknown as Section;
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
