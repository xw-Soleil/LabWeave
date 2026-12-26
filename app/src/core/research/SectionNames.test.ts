// @vitest-environment jsdom
import type { Project } from "@/core/Project";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/render/canvas2d/renderer", () => ({ Renderer: { FONT_SIZE: 32, NODE_PADDING: 14 } }));
vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/utils/font", async (importActual) => ({
  ...(await importActual<typeof import("@/utils/font")>()),
  getFontIdentity: (_family?: string, weight?: string) => weight ?? "",
  // 汉字一个字宽，别的半个字宽
  getTextSize: (text: string, size: number) =>
    new Vector([...text].reduce((sum, char) => sum + (char > "\u2e80" ? 1 : 0.5), 0) * size, size),
}));

import {
  findRaisedBar,
  findVeiledBar,
  isSectionWashed,
  sectionNameInput,
  sectionNameOf,
  washingSectionOf,
} from "./SectionNames";
import { setNameEdgesProvider } from "./ViewInsets";

/** 视野左上角对准画布坐标 (x, y) */
function board(scale: number, x = 0, y = 0) {
  const sections: Section[] = [];
  const project = {
    camera: { currentScale: scale },
    canvas: { element: { isConnected: true } },
    renderer: {
      forSnapshot: false,
      transformWorld2View: (point: Vector) => point.subtract(new Vector(x, y)).multiply(scale),
    },
    stageManager: { getSections: () => sections },
  };
  return { project: project as unknown as Project, raw: project, sections };
}

function group(
  { sections }: { sections: Section[] },
  text: string,
  [x, y, width, height]: [number, number, number, number],
  parentSection: Section | null = null,
) {
  const section = {
    text,
    parentSection,
    sectionDepth: parentSection ? parentSection.sectionDepth + 1 : 0,
    rectangle: new Rectangle(new Vector(x, y), new Vector(width, height)),
    isCollapsed: false,
    isHiddenBySectionCollapse: false,
    isEditingTitle: false,
  } as unknown as Section;
  sections.push(section);
  return section;
}
const cardIn = (parentSection: Section | null) => ({ parentSection }) as unknown as Entity;

afterEach(() => setNameEdgesProvider(null));

describe("缩小以后分组蒙一层底色", () => {
  it("字认不出、框又不大时才蒙；近处和大框都不蒙", () => {
    const near = board(1);
    expect(isSectionWashed(near.project, group(near, "方法", [0, 0, 600, 600]))).toBe(false);
    const far = board(0.2);
    expect(isSectionWashed(far.project, group(far, "方法", [0, 0, 600, 600]))).toBe(true);
    expect(isSectionWashed(far.project, group(far, "很大的框", [0, 0, 4000, 4000]))).toBe(false);
  });

  it("存盘时画缩略图，不会让屏幕上的分组换样子", () => {
    const view = board(0.26);
    const section = group(view, "方法", [0, 0, 600, 600]);
    expect(isSectionWashed(view.project, section)).toBe(false);
    view.raw.canvas.element.isConnected = false;
    view.raw.camera.currentScale = 0.05;
    expect(isSectionWashed(view.project, section)).toBe(true);
    view.raw.canvas.element.isConnected = true;
    view.raw.camera.currentScale = 0.26;
    expect(isSectionWashed(view.project, section)).toBe(false);
  });

  it("没起名字、折叠了、在出图时不蒙", () => {
    const far = board(0.2);
    expect(isSectionWashed(far.project, group(far, " ", [0, 0, 600, 600]))).toBe(false);
    const collapsed = group(far, "方法", [0, 0, 600, 600]);
    collapsed.isCollapsed = true;
    expect(isSectionWashed(far.project, collapsed)).toBe(false);
    far.raw.renderer.forSnapshot = true;
    expect(isSectionWashed(far.project, group(far, "方法", [0, 0, 600, 600]))).toBe(false);
  });

  it("停在界线附近不来回跳", () => {
    const view = board(0.26);
    const section = group(view, "方法", [0, 0, 600, 600]);
    expect(isSectionWashed(view.project, section)).toBe(false);
    view.raw.camera.currentScale = 0.24;
    expect(isSectionWashed(view.project, section)).toBe(true);
    view.raw.camera.currentScale = 0.26;
    expect(isSectionWashed(view.project, section)).toBe(true);
    view.raw.camera.currentScale = 0.29;
    expect(isSectionWashed(view.project, section)).toBe(false);
  });

  it("一层套一层时只有最外面那个写名字", () => {
    const far = board(0.15);
    const outer = group(far, "外层", [0, 0, 1000, 1000]);
    const inner = group(far, "里层", [50, 100, 500, 500], outer);
    expect(washingSectionOf(far.project, outer)).toBeNull();
    expect(washingSectionOf(far.project, inner)).toBe(outer);
    expect(washingSectionOf(far.project, cardIn(inner))).toBe(outer);
    expect(washingSectionOf(far.project, cardIn(null))).toBeNull();
  });
});

describe("分组名字的位置和大小", () => {
  it.each([0.2, 0.3, 0.75, 1, 3])("缩放 %s 时外层和多层嵌套的标题始终同为粗体", (scale) => {
    const view = board(scale);
    const outer = group(view, "算法网络", [0, 0, 5000, 4000]);
    const inner = group(view, "网络基本框架", [100, 200, 3500, 3000], outer);
    const third = group(view, "特征提取", [200, 400, 600, 600], inner);
    expect(sectionNameOf(view.project, inner).bar?.size).toBe(sectionNameOf(view.project, outer).bar!.size);
    for (const section of [outer, inner, third]) {
      const name = sectionNameOf(view.project, section);
      expect(name.bar ?? name.label).not.toBeNull();
      expect(name.weight).toBe("bold");
    }
  });

  it("平时在标题条里跟着放大缩小，缩小到 16 就不再变小", () => {
    const near = board(1);
    const { bar } = sectionNameOf(near.project, group(near, "方法", [0, 0, 800, 600]));
    expect(bar).toMatchObject({ size: 32, left: 14, middle: 30, text: "方法", raised: false });
    const far = board(0.3);
    const small = sectionNameOf(far.project, group(far, "方法", [0, 0, 4000, 4000]));
    expect(small.bar!.size).toBeGreaterThanOrEqual(16);
    // 条比平时高，会压着第一排卡片：半透明，不算停在画布上边
    expect(small.bar).toMatchObject({ raised: false, veiled: true });
  });

  it("只是缩小、没停住的名字条不挡卡片，里层的被外层的往下推一点也一样；停住的才归到分组上", () => {
    setNameEdgesProvider(() => ({ left: 0, top: -200 }));
    const far = board(0.27);
    const outer = group(far, "外层", [0, 0, 4000, 4000]);
    const inner = group(far, "里层", [30, 80, 3000, 3000], outer);
    const { bar } = sectionNameOf(far.project, inner);
    expect(bar!.middle).toBeGreaterThan(80 * 0.27 + 13);
    expect(bar).toMatchObject({ raised: false, veiled: true });
    expect(findRaisedBar(far.project, new Vector(200, 70))).toBeNull();
    expect(findVeiledBar(far.project, new Vector(200, 70))).toBe(outer);

    // 出图、缩略图里没有停住的条，不会有整块不透明的底色盖住卡片
    far.raw.renderer.forSnapshot = true;
    far.raw.camera.currentScale = 0.15;
    expect(sectionNameOf(far.project, outer).bar).toMatchObject({ raised: false, veiled: true });
  });

  it("同一层的两个分组叠着、名字都停住时，点的是画在上面的那个", () => {
    setNameEdgesProvider(() => ({ left: 0, top: 40 }));
    const view = board(1, 0, 800);
    group(view, "下面的", [0, 0, 1000, 3000]);
    const above = group(view, "上面的", [500, 0, 1000, 3000]);
    expect(findRaisedBar(view.project, new Vector(700, 850))).toBe(above);
  });

  it("蒙住时写在正中间，写不下就折行、缩小、省略，不会超出框", () => {
    const far = board(0.2);
    const short = sectionNameOf(far.project, group(far, "方法", [0, 0, 600, 600]));
    expect(short.bar).toBeNull();
    expect(short.label).toMatchObject({ lines: ["方法"], center: new Vector(60, 60) });
    expect(short.label!.size).toBe(22);
    expect(short.cut).toBe(false);

    const long = sectionNameOf(far.project, group(far, "检索增强生成里的细粒度检索方法对比", [0, 0, 600, 600]));
    expect(long.label!.lines.length).toBeGreaterThan(1);
    for (const line of long.label!.lines) expect([...line].length * long.label!.size).toBeLessThanOrEqual(120);
    expect(long.cut).toBe(false);

    const tooLong = sectionNameOf(far.project, group(far, "很长的名字".repeat(20), [0, 0, 600, 600]));
    expect(tooLong.label!.lines.join("")).toContain("…");
    expect(tooLong.cut).toBe(true);

    const tiny = sectionNameOf(far.project, group(far, "写不下的名字", [0, 0, 60, 60]));
    expect(tiny.label).toBeNull();
    expect(tiny.cut).toBe(true);
  });

  it("框的上边滑出视野，名字停在标签和竖栏让开以后的地方，最后被框的下边推走", () => {
    setNameEdgesProvider(() => ({ left: 60, top: 40 }));
    const inside = board(1, 200, 500);
    const { bar } = sectionNameOf(inside.project, group(inside, "方法", [0, 0, 2000, 2000]));
    expect(bar!.raised).toBe(true);
    expect(bar!.left).toBe(60);
    expect(bar!.rect.bottom).toBeGreaterThan(40);
    expect(bar!.middle).toBeGreaterThan(40);

    const leaving = board(1, 0, 1950);
    const gone = sectionNameOf(leaving.project, group(leaving, "方法", [0, 0, 2000, 2000])).bar!;
    expect(gone.rect.bottom).toBe(50);
  });

  it("里层的名字条排在外层的下面，不互相盖住", () => {
    setNameEdgesProvider(() => ({ left: 0, top: 40 }));
    const view = board(1, 0, 800);
    const outer = group(view, "外层", [0, 0, 3000, 3000]);
    const inner = group(view, "里层", [30, 80, 2000, 2000], outer);
    const above = sectionNameOf(view.project, outer).bar!;
    const below = sectionNameOf(view.project, inner).bar!;
    expect(below.middle - below.size / 2).toBeGreaterThanOrEqual(above.rect.bottom);
  });

  it("画布不在屏幕上（出图、缩略图）时名字留在框上", () => {
    const { project, sections } = board(1, 200, 500);
    const { bar } = sectionNameOf(project, group({ sections }, "方法", [0, 0, 2000, 2000]));
    expect(bar).toMatchObject({ raised: false, middle: -470 });
  });

  it("点在停住的名字条上归这个分组；条下面、平时的标题条照旧由卡片自己判断", () => {
    setNameEdgesProvider(() => ({ left: 0, top: 40 }));
    const view = board(1, 0, 800);
    const outer = group(view, "外层", [0, 0, 3000, 3000]);
    group(view, "里层", [30, 80, 2000, 2000], outer);
    expect(findRaisedBar(view.project, new Vector(300, 850))).toBe(outer);
    expect(findRaisedBar(view.project, new Vector(300, 1200))).toBeNull();
    const near = board(1);
    group(near, "方法", [0, 100, 800, 600]);
    expect(findRaisedBar(near.project, new Vector(300, 110))).toBeNull();
  });
});

describe("改名字的输入框", () => {
  it("对准名字现在的位置，字不小于 16，框再窄也有 160 宽", () => {
    const near = board(1);
    const section = group(near, "方法", [0, 0, 800, 600]);
    expect(sectionNameInput(near.project, section)).toMatchObject({
      location: new Vector(14, 6),
      size: 32,
      align: "left",
    });

    const far = board(0.2);
    const washed = group(far, "方法", [0, 0, 300, 300]);
    const place = sectionNameInput(far.project, washed);
    expect(place.align).toBe("center");
    expect(place.width).toBe(160);
    expect(place.size).toBeGreaterThanOrEqual(16);
    expect(place.location.x + place.width / 2).toBe(30);
  });
});
