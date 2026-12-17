import { TextWriter, Uint8ArrayReader, ZipReader } from "@zip.js/zip.js";
import { describe, expect, it } from "vitest";
import {
  clipSlideText,
  createReportMarkdown,
  createReportPptx,
  slideTextWidth,
  type ReportDocument,
} from "./ResearchReportExport";

const document: ReportDocument = {
  meta: {
    title: "2026-11-21 组会",
    type: "组会",
    project: "课题: A/B",
    since: "2026-11-14T10:00:00+08:00",
    until: "2026-11-21T10:30:00+08:00",
    snapshot: "2026-11-21 1030",
  },
  draft: {
    title: "这周的进展",
    summary: "试了 B 方法，边界条件有问题。",
    palette: "navy",
    chapters: ["本周进展", "下一步计划"],
    slides: [
      {
        chapter: "本周进展",
        lead: ["跑通了 B 方法，边界条件还会炸", "下周先换损失函数"],
        visual: { kind: "image", imageIds: ["I1"], captions: ["B 方法的误差曲线"] },
        notes: "在小数据上跑了三次。",
        sourceIds: ["S2", "S3"],
      },
      {
        chapter: "本周进展",
        lead: ["实验分三步"],
        visual: {
          kind: "flow",
          steps: [
            { title: "造数据", detail: "" },
            { title: "训练", detail: "200 轮" },
            { title: "评估", detail: "" },
          ],
        },
        notes: "",
        sourceIds: ["S2"],
      },
      {
        chapter: "下一步计划",
        lead: ["误差降了 12%"],
        visual: { kind: "metrics", metrics: [{ value: "-12%", label: "测试集误差" }] },
        notes: "",
        sourceIds: ["S1"],
      },
    ],
  },
  evidence: [
    { id: "S1", path: "阶段：2026-11-21 组会", label: "这次想讲的", text: "下周换损失函数" },
    {
      id: "S2",
      path: "白板.prg#c1",
      label: "【进展】B 方法的结果 [第一版]",
      text: "跑通了",
      link: "rwb://open?project=课题&path=白板.prg&target=c1",
    },
    { id: "S3", path: "笔记/想法.md", label: "想法.md", text: "论文说……", link: "../../笔记/想法.md" },
    { id: "S4", path: "白板.prg#c9", label: "没用上的卡片", text: "……", link: "rwb://open?path=x" },
  ],
  images: [{ id: "I1", filename: "I1.png", bytes: new Uint8Array([1, 2, 3]), width: 800, height: 600, sourceId: "S2" }],
  warnings: ["论文的批注比较多，只放了前 40 条：main.pdf"],
};

describe("the report as Markdown", () => {
  const report = createReportMarkdown(document, "素材-2");

  it("opens with properties that say which node this is", () => {
    expect(report.split("\n").slice(0, 7)).toEqual([
      "---",
      "类型: 组会",
      "日期: 2026-11-21",
      "范围: 2026-11-14 ~ 2026-11-21",
      '项目: ["课题: A/B"]',
      "快照: 2026-11-21 1030",
      "---",
    ]);
    const first = createReportMarkdown({ ...document, meta: { ...document.meta, since: undefined } });
    expect(first).toContain("范围: 到 2026-11-21");
  });

  it("follows the slides: a heading per chapter, a part per page with its lead, figure, talk and sources", () => {
    expect(report.match(/^## 本周进展$/gm)).toHaveLength(1);
    expect(report).toContain(
      [
        "## 本周进展",
        "",
        "### 跑通了 B 方法，边界条件还会炸",
        "",
        "下周先换损失函数",
        "",
        "![B 方法的误差曲线](素材-2/I1.png)",
        "B 方法的误差曲线",
        "",
        "在小数据上跑了三次。",
        "",
        "出处：[S2 【进展】B 方法的结果 \\[第一版\\]](rwb://open?project=课题&path=白板.prg&target=c1) · [S3 想法.md](../../笔记/想法.md)",
      ].join("\n"),
    );
    expect(report).toContain("1. **造数据**\n2. **训练**：200 轮\n3. **评估**");
    expect(report).toContain("- **-12%** 测试集误差");
    // 没有地方可回的（用户敲的原话）只写名字
    expect(report).toContain("出处：S1 这次想讲的\n");
  });

  it("lists only the materials that were used, then what the reader should double-check", () => {
    const tail = report.slice(report.indexOf("## 材料来源"));
    expect(tail).toContain("- S1 这次想讲的");
    expect(tail).toContain("- [S3 想法.md](../../笔记/想法.md)");
    expect(tail).not.toContain("没用上的卡片");
    expect(tail).toContain("## 材料范围与待核对项\n\n- 论文的批注比较多，只放了前 40 条：main.pdf");
  });

  it("has a section for mismatches only when there are some, and counts their sources as used", () => {
    expect(report).not.toContain("两边对不上的地方");
    const conflicted = createReportMarkdown({
      ...document,
      conflicts: [{ text: "原话说下周换损失函数，这张卡片上写的是已经换过了", sourceIds: ["S1", "S4"] }],
    });
    expect(conflicted).toContain(
      "## 两边对不上的地方\n\n- 原话说下周换损失函数，这张卡片上写的是已经换过了 S1 这次想讲的 · [S4 没用上的卡片](rwb://open?path=x)\n\n## 材料来源",
    );
    // S4 正文里没用，只在这一节里用了：也列进材料来源
    expect(conflicted.slice(conflicted.indexOf("## 材料来源"))).toContain("- [S4 没用上的卡片](rwb://open?path=x)");
  });
});

async function unzip(bytes: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  const entries = await reader.getEntries();
  const files = new Map<string, string>();
  for (const entry of entries) {
    if (entry.directory || entry.filename.startsWith("ppt/media/")) continue;
    files.set(entry.filename, await entry.getData(new TextWriter()));
  }
  await reader.close();
  return { names: entries.map((entry) => entry.filename), files };
}

describe("the report as slides", () => {
  it("follows the meeting template: a cover, the outline, then one point per page", async () => {
    const { names, files } = await unzip(await createReportPptx(document));
    const slides = names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    // 封面、目录、三页正文、结尾；对不上的地方、出处、待核对项都不单占一页
    expect(slides).toHaveLength(6);
    const cover = files.get("ppt/slides/slide1.xml")!;
    // 封面和结尾是主色的底
    expect(cover).toContain('<p:bg><p:bgPr><a:solidFill><a:srgbClr val="1B3A6B"/>');
    expect(cover).toContain(">这周的进展<");
    expect(cover).toContain(">组会 · 课题: A/B<");
    expect(cover).toContain(">2026-11-14 ~ 2026-11-21<");
    const outline = files.get("ppt/slides/slide2.xml")!;
    expect(outline).toContain(">目录<");
    expect(outline).toContain(">01<");
    expect(outline.indexOf(">本周进展<")).toBeLessThan(outline.indexOf(">下一步计划<"));

    const page = files.get("ppt/slides/slide3.xml")!;
    // 标题是所属的章节，下面一条主色的横线，再下面带方块符号的导语，图示，右下角页码
    expect(page).toContain('sz="2800" b="1"');
    expect(page).toContain(">本周进展<");
    expect(page).toContain('<a:ln w="28575"><a:solidFill><a:srgbClr val="1B3A6B"/>');
    expect(page).toContain('<a:buChar char="n"/>');
    expect(page).toContain(">跑通了 B 方法，边界条件还会炸<");
    expect(page).toContain('r:embed="rIdImage1"');
    expect(page).toContain(">B 方法的误差曲线<");
    expect(page).toContain(">3<");
    // 右上角一章一格，讲到的那一章是主色
    expect(page).toMatch(
      /name="Chapter mark 1".*?<a:srgbClr val="1B3A6B"\/>.*?name="Chapter mark 2".*?<a:srgbClr val="D5DBE1"\/>/,
    );
    expect(files.get("ppt/slides/slide5.xml")).toMatch(/name="Chapter mark 1".*?<a:srgbClr val="D5DBE1"\/>/);
    expect(files.get("ppt/slides/_rels/slide3.xml.rels")).toContain('Target="../media/I1.png"');
    expect(names).toContain("ppt/media/I1.png");

    // 流程画成带编号的框和箭头：三步两个箭头
    const flow = files.get("ppt/slides/slide4.xml")!;
    expect(flow.match(/name="Step"/g)).toHaveLength(3);
    expect(flow.match(/<a:tailEnd type="triangle"/g)).toHaveLength(2);
    expect(files.get("ppt/slides/slide5.xml")).toContain(">-12%<");
    expect(files.get("ppt/slides/slide6.xml")).toContain(">谢谢<");
    expect(files.get("ppt/theme/theme1.xml")).toContain('<a:accent1><a:srgbClr val="1B3A6B"/></a:accent1>');
  });

  it("draws a diagram when there is no picture: branches, layers, a loop, a comparison table", async () => {
    const page = (visual: ReportDocument["draft"]["slides"][number]["visual"]) => ({
      chapter: "本周进展",
      lead: ["一句结论"],
      visual,
      notes: "",
      sourceIds: ["S1"],
    });
    const drawn: ReportDocument = {
      ...document,
      draft: {
        ...document.draft,
        slides: [
          page({
            kind: "tree",
            root: "数据集",
            branches: [
              { title: "IV-2a", items: ["四分类", "9 人"] },
              { title: "IV-2b", items: [] },
              { title: "Cho2017", items: ["52 人"] },
            ],
          }),
          page({
            kind: "layers",
            layers: [
              { title: "应用层", detail: "意图识别" },
              { title: "算法层", detail: "" },
            ],
          }),
          page({
            kind: "cycle",
            steps: [
              { title: "推理", detail: "" },
              { title: "取伪标签", detail: "明确来源" },
              { title: "更新权重", detail: "" },
            ],
            center: "自适应",
          }),
          page({
            kind: "table",
            columns: ["数据集", "算法", "实测"],
            rows: [
              ["IV-2a", "82.52%", "79.11%"],
              ["IV-2b", "91.20%", "90.06%"],
            ],
          }),
        ],
      },
    };
    const { files } = await unzip(await createReportPptx(drawn));
    const tree = files.get("ppt/slides/slide3.xml")!;
    expect(tree).toMatch(/name="Root".*?>数据集</);
    expect(tree.match(/name="Branch"/g)).toHaveLength(3);
    // 没有条目的那一支不画空框
    expect(tree.match(/name="Leaves"/g)).toHaveLength(2);
    expect(tree).toContain(">52 人<");
    const layers = files.get("ppt/slides/slide4.xml")!;
    expect(layers.match(/name="Layer"/g)).toHaveLength(2);
    expect(layers.indexOf(">应用层<")).toBeLessThan(layers.indexOf(">算法层<"));
    const cycle = files.get("ppt/slides/slide5.xml")!;
    // 三步三个箭头：最后一步连回第一步
    expect(cycle.match(/name="Step"/g)).toHaveLength(3);
    expect(cycle.match(/<a:tailEnd type="triangle"/g)).toHaveLength(3);
    expect(cycle).toMatch(/name="Center".*?>自适应</);
    const table = files.get("ppt/slides/slide6.xml")!;
    expect(table).toContain('name="Table head"');
    expect(table.match(/name="Cell"/g)).toHaveLength(9);
    expect(table.indexOf(">82.52%<")).toBeLessThan(table.indexOf(">90.06%<"));

    const report = createReportMarkdown(drawn);
    expect(report).toContain("- **数据集**\n  - **IV-2a**\n    - 四分类\n    - 9 人\n  - **IV-2b**");
    expect(report).toContain("4. 回到第 1 步（自适应）");
    expect(report).toContain("| 数据集 | 算法 | 实测 |\n| --- | --- | --- |\n| IV-2a | 82.52% | 79.11% |");
    expect(report).toContain("3. **更新权重**");
  });

  it("keeps the type big: nothing on a slide is smaller than 16 points", async () => {
    const { files } = await unzip(await createReportPptx(document));
    const sizes = [...files.entries()]
      .filter(([name]) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
      .flatMap(([, xml]) => [...xml.matchAll(/ sz="(\d+)"/g)].map((match) => Number(match[1])));
    expect(sizes.length).toBeGreaterThan(0);
    expect(Math.min(...sizes)).toBeGreaterThanOrEqual(1600);
  });

  it("puts the talk and the sources of each page in its notes, and mismatches in the cover's notes", async () => {
    const { names, files } = await unzip(
      await createReportPptx({
        ...document,
        conflicts: [{ text: "原话说下周换损失函数，这张卡片上写的是已经换过了", sourceIds: ["S1", "S4"] }],
      }),
    );
    expect(names.filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))).toHaveLength(6);
    const cover = files.get("ppt/notesSlides/notesSlide1.xml")!;
    expect(cover).toContain(">试了 B 方法，边界条件有问题。<");
    expect(cover).toContain(">- 原话说下周换损失函数，这张卡片上写的是已经换过了（S1、S4）<");
    // 目录页没有要讲的，不带备注
    expect(names).not.toContain("ppt/notesSlides/notesSlide2.xml");
    const notes = files.get("ppt/notesSlides/notesSlide3.xml")!;
    expect(notes).toContain(">在小数据上跑了三次。<");
    expect(notes).toContain(">出处：[S2] 【进展】B 方法的结果 [第一版]；[S3] 想法.md<");
    expect(files.get("ppt/slides/_rels/slide3.xml.rels")).toContain('Target="../notesSlides/notesSlide3.xml"');
    expect(files.get("ppt/_rels/presentation.xml.rels")).toContain('Target="notesMasters/notesMaster1.xml"');
    expect(files.get("[Content_Types].xml")).toContain('PartName="/ppt/notesSlides/notesSlide3.xml"');
  });

  it("puts two pictures side by side, each with its caption", async () => {
    const { files } = await unzip(
      await createReportPptx({
        ...document,
        images: [...document.images, { ...document.images[0], id: "I2", filename: "I2.png", width: 600 }],
        draft: {
          ...document.draft,
          slides: [
            {
              ...document.draft.slides[0],
              visual: { kind: "image", imageIds: ["I1", "I2"], captions: ["改之前", "改之后"] },
            },
          ],
        },
      }),
    );
    const page = files.get("ppt/slides/slide3.xml")!;
    expect(page).toContain('r:embed="rIdImage2"');
    expect(page.indexOf(">改之前<")).toBeLessThan(page.indexOf(">改之后<"));
    const offsets = [...page.matchAll(/<p:pic>.*?<a:off x="(\d+)"/g)].map((match) => Number(match[1]));
    expect(offsets[0]).toBeLessThan(offsets[1]);
  });
});

describe("measuring text for the slides", () => {
  it("counts Chinese at full width and letters at about half", () => {
    expect(slideTextWidth("误差降了")).toBe(4);
    expect(slideTextWidth("loss")).toBeCloseTo(2.2);
  });

  it("clips what does not fit and marks the cut", () => {
    expect(clipSlideText("短的", 10)).toBe("短的");
    const clipped = clipSlideText("字".repeat(40), 34);
    expect(clipped.endsWith("…")).toBe(true);
    expect(slideTextWidth(clipped)).toBeLessThanOrEqual(34);
  });
});
