import type { Project } from "@/core/Project";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({ Project: class {}, service: () => (value: unknown) => value }));
vi.mock("@/core/render/canvas2d/renderer", () => ({
  Renderer: { FONT_SIZE: 32, NODE_PADDING: 14, NODE_ROUNDED_RADIUS: 16 },
}));
vi.mock("@/core/service/Settings", () => ({ Settings: { watch: vi.fn(), defaultFontFamily: "sans-serif" } }));
vi.mock("@/core/service/feedbackService/SoundService", () => ({ SoundService: {} }));
vi.mock("@/core/stage/stageObject/tools/entityDetailsManager", () => ({ DetailsManager: class {} }));
vi.mock("@/core/stage/stageObject/entity/Section", () => ({ Section: class {} }));
vi.mock("@/utils/font", () => ({
  getFontIdentity: () => "",
  getTextSize: (text: string, size: number) => new Vector([...text].length * size, size),
}));

import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { AutoComputeUtils } from "./AutoComputeUtils";

it("一次输出好几个结果：长的折行变高，后面新建的框往下让开；都很短时照旧隔 100", () => {
  const children: TextNode[] = [];
  const project = {
    graphMethods: { nodeChildrenArray: () => [...children] },
    stageManager: { add: (node: TextNode) => children.push(node), connectEntity: vi.fn() },
    syncAssociationManager: { syncFrom: vi.fn() },
  } as unknown as Project;
  const utils = new AutoComputeUtils(project);
  const source = { collisionBox: new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(300, 200))]) };

  utils.generateMultiResult(source as TextNode, ["一", "二", "三"]);
  expect(children.map((node) => node.rectangle.top)).toEqual([100, 200, 300]);

  for (const generate of [
    (texts: string[]) => utils.generateMultiResult(source as TextNode, texts),
    (texts: string[]) => utils.getSectionMultiResult(source as unknown as Section, texts),
  ]) {
    children.length = 0;
    generate(["长".repeat(50), "短", "长".repeat(30)]);
    expect(children.map((node) => node.text.length)).toEqual([50, 1, 30]);
    expect(children[0].rectangle.height).toBeGreaterThan(100);
    expect(children[1].rectangle.top).toBe(children[0].rectangle.bottom + 24);
    expect(children[2].rectangle.top).toBeGreaterThanOrEqual(children[1].rectangle.bottom + 24);
  }

  // 再算一次，原来的框变高了：压到的往下让，没压到的、结果没变的都不动
  children.length = 0;
  utils.generateMultiResult(source as TextNode, ["一", "二", "三"]);
  children[2].moveTo(new Vector(900, 150));
  utils.generateMultiResult(source as TextNode, ["长".repeat(50), "二", "三"]);
  expect(children[1].rectangle.top).toBe(children[0].rectangle.bottom + 24);
  expect(children[2].rectangle.location).toEqual(new Vector(900, 150));
  children[1].moveTo(new Vector(0, 110));
  utils.generateMultiResult(source as TextNode, ["长".repeat(50), "二", "三"]);
  expect(children[1].rectangle.top).toBe(110);
});
