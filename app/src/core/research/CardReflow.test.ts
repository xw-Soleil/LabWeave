import type { Project } from "@/core/Project";
import { Vector } from "@graphif/data-structures";
import { deserialize, serialize } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/core/Project", () => ({
  Project: class Project {},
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
  // 汉字一个字宽，别的半个字宽
  getTextSize: (text: string, size: number) =>
    new Vector([...text].reduce((sum, char) => sum + (char > "\u2e80" ? 1 : 0.5), 0) * size, size),
}));
vi.mock("sonner", () => ({ toast: vi.fn() }));
vi.mock("@/components/ui/dialog", () => ({ Dialog: {} }));

import { StageManager } from "@/core/stage/stageManager/StageManager";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import type { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { changeCards, planReflow, reflowOpenedBoard, type ReflowItem } from "./CardReflow";
import { boxesOverlap, type Box } from "./OverlapResolver";
import { keepSavedSizes, keepSavedSizesOfGrown, readSavedBoxes } from "./SavedBoxes";

const box = (left: number, top: number, width: number, height: number): Box => ({
  left,
  top,
  right: left + width,
  bottom: top + height,
});
/** 存盘时 old 那么大，现在左上角没动、大小变成 [width, height] */
const item = (old: Box, [width, height] = [old.right - old.left, old.bottom - old.top]): ReflowItem => ({
  old,
  now: box(old.left, old.top, width, height),
});
const shifted = ({ now }: ReflowItem, { x, y }: Vector): Box => ({
  left: now.left + x,
  top: now.top + y,
  right: now.right + x,
  bottom: now.bottom + y,
});
const plan = (items: ReflowItem[]) => planReflow(items).map(({ x, y }) => [x, y]);

describe("变大的框把别的让开", () => {
  it("谁都没变大（差一点点不算）就都不动", () => {
    expect(plan([item(box(0, 0, 100, 76)), item(box(0, 80, 100, 76), [100.4, 76.4])])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it("长框折行变高，下面的依次往下让，原来的间隔还在，太宽的间隔收到 40", () => {
    const items = [
      item(box(0, 0, 2000, 76), [668, 220]),
      item(box(0, 100, 400, 76)),
      item(box(0, 500, 400, 76)),
      item(box(0, 600, 400, 76)),
    ];
    // 第二个：220 + 24 = 244；第三个原来隔 324，让开 144 以后还有富余，不动
    expect(plan(items)).toEqual([
      [0, 0],
      [0, 144],
      [0, 0],
      [0, 0],
    ]);
    items[2] = item(box(0, 300, 400, 76));
    expect(plan(items)[2]).toEqual([0, 244 + 76 + 40 - 300]);
  });

  it("原来在它下面的都往下，哪怕折行以后它变窄了；不在下面的不动，挨着排成一排的一起动", () => {
    const items = [
      item(box(0, 0, 2000, 76), [668, 220]),
      item(box(0, 100, 300, 76)),
      item(box(1500, 100, 480, 76)),
      item(box(2020, 100, 300, 76)),
      item(box(3000, 100, 300, 76)),
    ];
    expect(plan(items)).toEqual([
      [0, 0],
      [0, 144],
      [0, 144],
      [0, 144],
      [0, 0],
    ]);
  });

  it("变宽了就往右让，同一列的一起往右", () => {
    const items = [item(box(0, 0, 100, 76), [180, 76]), item(box(120, 0, 100, 76)), item(box(120, 90, 100, 76))];
    expect(plan(items)).toEqual([
      [0, 0],
      [80, 0],
      [80, 0],
    ]);
  });

  it("贴在大图上的标注跟着图一起走", () => {
    const items = [item(box(0, 0, 2000, 76), [668, 220]), item(box(0, 100, 600, 400)), item(box(200, 200, 100, 76))];
    expect(plan(items)).toEqual([
      [0, 0],
      [0, 144],
      [0, 144],
    ]);
  });

  it("一块里上面那个自己变大了，就不再绑在一起，下面的照样让开", () => {
    // 右边的高框和左边两个都算同一排（一个顶边对齐，一个居中对齐）
    const items = [item(box(0, 0, 200, 50), [200, 300]), item(box(240, 0, 200, 400)), item(box(0, 175, 200, 50))];
    const moves = planReflow(items);
    const [a, , c] = items.map((each, index) => shifted(each, moves[index]));
    expect(boxesOverlap(a, c)).toBe(false);
  });

  it("随便怎么摆：原来分得开的，让开以后还是分得开；再来一次一个都不动", () => {
    let seed = 7;
    const random = (from: number, to: number) => {
      seed = (seed * 16807) % 2147483647;
      return Math.round(from + (seed / 2147483647) * (to - from));
    };
    for (let round = 0; round < 150; round++) {
      const items = Array.from({ length: random(2, 28) }, () => {
        const snap = random(0, 1) ? 100 : 1;
        const old = box(
          Math.round(random(0, 2500) / snap) * snap,
          Math.round(random(0, 1500) / snap) * snap,
          random(40, 900),
          random(40, 300),
        );
        const size: [number, number] | undefined = random(0, 2) ? undefined : [random(40, 700), random(40, 600)];
        return item(old, size);
      });
      const moves = planReflow(items);
      const after = items.map((each, index) => shifted(each, moves[index]));
      for (const { x, y } of moves) expect(Number.isInteger(x) && Number.isInteger(y) && x >= 0 && y >= 0).toBe(true);
      items.forEach((a, i) =>
        items.forEach((b, j) => {
          if (j > i && !boxesOverlap(a.old, b.old))
            expect(boxesOverlap(after[i], after[j]), `${round}: ${i} ${j}`).toBe(false);
        }),
      );
      expect(planReflow(after.map((now) => ({ old: now, now }))).every(({ x, y }) => x === 0 && y === 0)).toBe(true);
    }
  });
});

function load(json: unknown, unmeasured: string[] = []) {
  const project = {
    stage: [] as Entity[],
    getService: () => ({ whenMeasured: async () => project.stage.filter(({ uuid }) => unmeasured.includes(uuid)) }),
    stageManager: null as unknown as StageManager,
    syncAssociationManager: { syncFrom: vi.fn() },
    sectionCollisionSolver: { solveOverlaps: vi.fn() },
    textRenderer: { layoutClampedLines: (text: string) => [text] },
  };
  project.stageManager = new StageManager(project as unknown as Project);
  const data = structuredClone(json);
  const saved = readSavedBoxes(data);
  project.stage = deserialize(data as never, project) as Entity[];
  project.stageManager.updateReferences();
  return { project, saved };
}

/** 和 Project.init 一样：先记下存的位置，再建出来，再排开。unmeasured 是公式还没画出来的框 */
async function open(json: unknown, unmeasured?: string[]) {
  const { project, saved } = load(json, unmeasured);
  const changed = await reflowOpenedBoard(project as unknown as Project, saved);
  const at = (uuid: string) => project.stage.find((entity) => entity.uuid === uuid)!.collisionBox.getRectangle();
  return { project, changed, at };
}

const rect = ({ left, top, right, bottom }: Box) => ({
  _: "Rectangle",
  location: { _: "Vector", x: left, y: top },
  size: { _: "Vector", x: right - left, y: bottom - top },
});
/** 旧规则存下的文字框：一行到底，有多长就多宽 */
const oldText = (uuid: string, text: string, x: number, y: number) => ({
  _: "TextNode",
  uuid,
  text,
  collisionBox: { _: "CollisionBox", shapes: [rect(box(x, y, [...text].length * 32 + 28, 76))] },
});
const oldSection = (uuid: string, text: string, bounds: Box, children: unknown[], more = {}) => ({
  _: "Section",
  uuid,
  text,
  _collisionBoxNormal: { _: "CollisionBox", shapes: [rect(bounds)] },
  children,
  ...more,
});
/** 已经按现在的规则存过的文字框，再打开大小不变 */
const sizedText = (uuid: string, text: string, y: number) => ({
  ...oldText(uuid, text, 0, y),
  collisionBox: { _: "CollisionBox", shapes: [rect(box(0, y, [...text].length * 32 + 56, 88))] },
});
const LONG = "检索增强生成把外部知识接进来".repeat(6);

describe("打开旧白板", () => {
  it("长框折成 20 个字宽，组里的往下让，组变高，组下面的组再往下让", async () => {
    const long = oldText("long", LONG, 30, 80);
    const next = oldText("next", "下一张", 30, 180);
    const other = oldText("other", "另一组里的", 30, 380);
    const width = LONG.length * 32 + 28;
    const { project, changed, at } = await open([
      long,
      next,
      other,
      oldSection("a", "甲", box(0, 0, width + 60, 286), [{ $: "/0" }, { $: "/1" }]),
      oldSection("b", "乙", box(0, 300, 248, 186), [{ $: "/2" }]),
    ]);
    expect(changed).toBe(true);
    expect(at("long").width).toBe(696);
    expect(at("long").location).toEqual(new Vector(30, 80));
    expect(at("next").top).toBe(at("long").bottom + 24);
    expect(at("a").bottom).toBe(at("next").bottom + 30);
    expect(at("b").top - at("a").bottom).toBe(14);
    expect(at("other").top).toBe(at("b").top + 80);
    const stage = project.stage as (TextNode | Section)[];
    expect(stage.every((each) => each instanceof TextNode || each instanceof Section)).toBe(true);
  });

  it("存盘以后再打开，一个都不动", async () => {
    const first = await open([
      oldText("long", LONG, 0, 0),
      oldText("next", "# 标题\n- 一\n- 二", 0, 100),
      oldText("last", "最后", 0, 200),
      oldSection("group", "组", box(-30, -80, 3000, 400), [{ $: "/0" }, { $: "/1" }, { $: "/2" }]),
    ]);
    const saved = JSON.parse(JSON.stringify(serialize(first.project.stage)));
    const second = await open(saved);
    expect(second.changed).toBe(false);
    for (const { uuid } of first.project.stage) expect(second.at(uuid)).toEqual(first.at(uuid));
  });

  it("短文字的旧白板：内边距变宽，框都大一圈，原来挨着的还是隔那么远", async () => {
    const { changed, at } = await open([
      oldText("a", "短", 0, 0),
      oldText("b", "也短", 0, 80),
      oldText("far", "离得远的", 0, 400),
    ]);
    expect(changed).toBe(true);
    expect(at("a").size).toEqual(new Vector(32 + 56, 48 + 40));
    expect(at("b").top).toBe(at("a").bottom + 4);
    expect(at("far").top).toBe(400);
  });

  it("大小没变过的白板原样打开", async () => {
    const { changed, at } = await open([sizedText("a", "短", 0), sizedText("b", "也短", 80)]);
    expect(changed).toBe(false);
    expect(at("b").top).toBe(80);
  });

  it("图片下面的说明留白变宽，卡片变高了，下面的让开，图本身不动；存过以后不再动", async () => {
    const first = await open([
      {
        _: "FileCardNode",
        uuid: "picture",
        title: "图",
        sourcePath: "a.png",
        fileKind: "image",
        caption: "说明",
        collisionBox: { _: "CollisionBox", shapes: [rect(box(0, 0, 300, 160)), rect(box(0, 160, 300, 31))] },
      },
      sizedText("below", "下面的", 200),
    ]);
    expect(first.changed).toBe(true);
    const [picture] = first.project.stage as FileCardNode[];
    expect(picture.rectangle).toEqual(new Rectangle(Vector.getZero(), new Vector(300, 160)));
    expect(first.at("picture").height).toBe(160 + 36);
    expect(first.at("below").top).toBe(first.at("picture").bottom + 9);

    const second = await open(JSON.parse(JSON.stringify(serialize(first.project.stage))));
    expect(second.changed).toBe(false);
    for (const { uuid } of first.project.stage) expect(second.at(uuid)).toEqual(first.at(uuid));
  });

  it("折叠的组：看得见的小框留在原处，不跟着里面变高的内容跑", async () => {
    const width = LONG.length * 32 + 28;
    const { at, project } = await open([
      oldText("long", LONG, 30, 80),
      oldSection("folded", "收起来的", box(0, 0, width + 60, 186), [{ $: "/0" }], { isCollapsed: true }),
    ]);
    const { center } = at("folded");
    expect(Math.abs(center.x - (width + 60) / 2)).toBeLessThanOrEqual(1);
    expect(Math.abs(center.y - 93)).toBeLessThanOrEqual(1);
    expect(project.stage[0].isHiddenBySectionCollapse).toBe(true);
  });

  it("命令行改过没打开的旧白板：没改到的框照原来的大小存，下次打开照样排开", async () => {
    const board = [
      oldText("long", LONG, 30, 80),
      oldText("next", "下一张", 30, 180),
      oldText("edited", "改这张", 30, 280),
      oldSection("a", "甲", box(0, 0, LONG.length * 32 + 88, 386), [{ $: "/0" }, { $: "/1" }, { $: "/2" }]),
    ];
    const { project, saved } = load(board);
    keepSavedSizes(
      project as unknown as Project,
      saved,
      project.stage.filter((each) => each instanceof TextNode),
    );
    (project.stage.find(({ uuid }) => uuid === "edited") as TextNode).rename("改好了");
    keepSavedSizesOfGrown(project as unknown as Project, saved);
    const written = JSON.parse(JSON.stringify(serialize(project.stage)));
    const boxes = readSavedBoxes(written);
    expect(boxes.get("long")).toEqual(saved.get("long"));
    expect(boxes.get("a")).toEqual(saved.get("a"));

    const { changed, at } = await open(written);
    expect(changed).toBe(true);
    expect(at("long").width).toBe(696);
    expect(at("next").top).toBe(at("long").bottom + 24);
    expect(at("edited").top).toBe(at("next").bottom + 24);
  });

  it("命令行改长了的那张也按原来的高度存，下次打开给它让开；定了宽度的留着新宽度", async () => {
    const { project, saved } = load([
      oldText("a", "短的", 0, 0),
      oldText("b", "也短", 0, 100),
      oldText("c", "下", 0, 200),
    ]);
    const node = (uuid: string) => project.stage.find((each) => each.uuid === uuid) as TextNode;
    keepSavedSizes(project as unknown as Project, saved, [node("a"), node("b"), node("c")]);
    node("a").rename(LONG);
    node("b").rename(LONG);
    node("b").resizeWidthTo(400);
    keepSavedSizesOfGrown(project as unknown as Project, saved);
    const written = JSON.parse(JSON.stringify(serialize(project.stage)));
    expect(readSavedBoxes(written).get("a")).toEqual(saved.get("a"));
    expect(readSavedBoxes(written).get("b")).toEqual(box(0, 100, 400, 76));

    const { changed, at } = await open(written);
    expect(changed).toBe(true);
    expect(at("b").width).toBe(400);
    expect(at("b").top).toBe(at("a").bottom + 24);
    expect(at("c").top).toBe(at("b").bottom + 24);
  });

  it("命令行改宽了、还是一行的那张，下次打开也给它让开", async () => {
    const { project, saved } = load([oldText("a", "短", 0, 0), oldText("beside", "右边的", 100, 0)]);
    const nodes = project.stage as TextNode[];
    keepSavedSizes(project as unknown as Project, saved, nodes);
    nodes[0].rename("宽".repeat(18));
    keepSavedSizesOfGrown(project as unknown as Project, saved);
    const { changed, at } = await open(JSON.parse(JSON.stringify(serialize(project.stage))));
    expect(changed).toBe(true);
    expect(at("a").height).toBe(88);
    expect(at("beside").left).toBe(at("a").right + 40);
  });

  it("公式等了很久还没画出来：先照存盘时的大小放着，不按没画出来的样子推开别的，存盘前要留底", async () => {
    const board = [oldText("formula", LONG, 0, 0), oldText("next", "下一张", 0, 100)];
    const waiting = await open(board, ["formula"]);
    expect(waiting.changed).toBe(true);
    expect(waiting.at("formula").width).toBe(LONG.length * 32 + 28);
    expect(waiting.at("next").top).toBe(100);
  });

  it("卡片整个写在连线里的、很早的文件里没存框的分组，都照样排开", async () => {
    const { project } = await open([
      {
        _: "LineEdge",
        uuid: "edge",
        associationList: [oldText("long", LONG, 30, 80), oldText("next", "下一张", 30, 180)],
      },
    ]);
    const saved = readSavedBoxes([
      {
        _: "LineEdge",
        uuid: "edge",
        associationList: [oldText("long", LONG, 30, 80), oldText("next", "下一张", 30, 180)],
      },
    ]);
    expect([...saved.keys()]).toEqual(["long", "next"]);
    expect(project.stage).toHaveLength(1);

    const { _collisionBoxNormal, ...bare } = oldSection("a", "甲", box(0, 0, 0, 0), [{ $: "/0" }]);
    expect(_collisionBoxNormal).toBeDefined();
    const below = oldText("below", "组下面的", 30, 200);
    const { at } = await open([oldText("long", LONG, 30, 80), below, bare]);
    // 组原来到 80 + 76 + 30 = 186，下面隔 14
    expect(at("a").bottom).toBe(at("long").bottom + 30);
    expect(at("below").top).toBe(at("a").bottom + 14);

    const early = { ...bare, collisionBox: { shapes: [rect(box(0, 0, 3000, 186))] } };
    expect(readSavedBoxes([early]).get("a")).toEqual(box(0, 0, 3000, 186));
  });

  it("旧的公式卡片、读不懂的位置都不出错", () => {
    const boxes = readSavedBoxes([
      { _: "LatexNode", uuid: "math", collisionBox: { shapes: [rect(box(1, 2, 3, 4))] } },
      { _: "TextNode", uuid: "broken", collisionBox: { shapes: [{ location: { x: "?" }, size: {} }] } },
      { _: "TextNode", uuid: "none" },
      { _: "ImageNode", uuid: "image", collisionBox: { shapes: [rect(box(0, 0, 9, 9))] } },
      null,
    ]);
    expect([...boxes]).toEqual([["math", box(1, 2, 3, 4)]]);
  });
});

describe("点一下就让卡片变大、拆成几张的改动", () => {
  /** 外面一组里有里面一组（a、b）和一张卡片 c，再外面右边、下边各有一张 */
  async function nested() {
    const { project, at } = await open([
      oldText("a", "左边", 30, 110),
      oldText("b", "右边", 160, 110),
      oldSection("in", "里", box(0, 30, 282, 186), [{ $: "/0" }, { $: "/1" }]),
      oldText("c", "挨着里面那组的", 300, 110),
      oldSection("out", "外", box(-30, -50, 612, 296), [{ $: "/2" }, { $: "/3" }]),
      oldText("beside", "外面右边的", 600, 110),
      oldText("below", "外面下边的", 0, 280),
    ]);
    const node = project.stage.find(({ uuid }) => uuid === "a") as TextNode;
    const places = () => project.stage.map(({ uuid }) => at(uuid).clone());
    return { project, board: project as unknown as Project, at, node, places };
  }

  it("同一组里的往右让，组跟着变大，外面一层的往右、往下让，间隔都照旧", async () => {
    const { board, at, node } = await nested();
    const gaps = () =>
      [
        at("b").left - at("a").right,
        at("c").left - at("in").right,
        at("beside").left - at("out").right,
        at("below").top - at("out").bottom,
        // 让开的距离取整，最多多出不到 1
      ].map((gap) => Math.floor(gap + 0.02));
    const before = gaps();
    expect(before.every((gap) => gap > 0)).toBe(true);
    changeCards(board, () => {
      node.rename("# 左边这张变成了标题");
      return [];
    });
    expect(at("a").width).toBeGreaterThan(300);
    expect(gaps()).toEqual(before);
  });

  it("没有变大的，一个都不动", async () => {
    const { board, node, places } = await nested();
    const before = places();
    changeCards(board, () => {
      node.rename("换字");
      return [];
    });
    expect(places()).toEqual(before);
  });

  it("打字时变大、已经盖到了别的卡片：拆开以后里面外面都分得开", async () => {
    const { project, board, at, node } = await nested();
    const covered = (...uuids: string[]) =>
      uuids.some((a, index) => uuids.slice(index + 1).some((b) => boxesOverlap(at(a), at(b))));
    node.rename(LONG);
    expect([covered("a", "b"), covered("in", "c"), covered("out", "beside"), covered("out", "below")]).toEqual([
      true,
      true,
      true,
      true,
    ]);
    changeCards(board, () => {
      node.rename("# 总标题");
      const { rightTop, size } = node.rectangle;
      const part = new TextNode(board, {
        uuid: "part",
        text: "拆出来的".repeat(12),
        collisionBox: new CollisionBox([new Rectangle(rightTop.add(new Vector(96, 0)), size.clone())]),
      });
      project.stage.push(part);
      node.parentSection!.children.push(part);
      project.stageManager.updateReferences();
      return [[part, node]];
    });
    expect(covered("a", "part", "b") || covered("in", "c") || covered("out", "beside", "below")).toBe(false);
    expect(at("in").right).toBeGreaterThanOrEqual(at("b").right + 30);
    expect(at("out").right).toBeGreaterThanOrEqual(at("c").right + 30);
  });
});

// 上面的矩形都是手写的：确认和真正存出来的格式一样
it("读得出真正存盘的格式", () => {
  const project = { stageManager: { getAssociations: () => [] } } as unknown as Project;
  const node = new TextNode(project, {
    uuid: "t",
    text: "字",
    collisionBox: new CollisionBox([new Rectangle(new Vector(5, 6), Vector.getZero())]),
  });
  const section = new Section(project, { uuid: "s", text: "组", children: [node] });
  const boxes = readSavedBoxes(serialize([section]));
  for (const each of [node, section]) {
    const { left, top, right, bottom } = each.collisionBox.getRectangle();
    expect(boxes.get(each.uuid)).toEqual({ left, top, right, bottom });
  }
});
