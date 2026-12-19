import { describe, expect, it } from "vitest";
import { SLIDE_GUIDE } from "./ReportGuide";
import {
  collectReportMaterials,
  draftProblems,
  exportSlideDraft,
  fitDraft,
  generateResearchReport,
  layoutProblems,
  parseReportDraft,
  reportFolderName,
  reportImageDimensions,
  reportPrompt,
  retryResearchReportExport,
  settleConflicts,
  slideBrief,
  type ReportOutputDependencies,
  type ReportProgress,
  type ReportRequest,
} from "./ResearchReport";
import type { ReportImage } from "./ResearchReportExport";

const root = "/research/课题";
const folder = `${root}/汇报/2026-11-21 组会`;
const meta = {
  title: "2026-11-21 组会",
  type: "组会",
  project: "课题",
  since: "2026-11-14T10:00:00+08:00",
  until: "2026-11-21T10:30:00+08:00",
  snapshot: "2026-11-21 1030",
};
const request: ReportRequest = { root, meta };

/** 只有文件头的 PNG：够认出宽高 */
function png(width: number, height: number) {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([73, 72, 68, 82], 12);
  view.setUint32(16, width);
  view.setUint32(20, height);
  return bytes;
}

interface PageSpec {
  sourceIds: string[];
  imageIds?: string[];
  chapter?: string;
  lead?: string[];
}

/** AI 回的稿子：一页一个要点。带图的页图示是图，别的是两条要点 */
const draft = (pages: PageSpec[], more: Record<string, unknown> = {}) =>
  JSON.stringify({
    title: "这周的进展",
    summary: "试了 B 方法。",
    palette: "crimson",
    chapters: ["本周进展"],
    slides: pages.map(({ imageIds, chapter = "本周进展", lead, sourceIds }, index) => ({
      chapter,
      lead: lead ?? [`第 ${index + 1} 页的导语`],
      sourceIds,
      visual: imageIds?.length
        ? { kind: "image", imageIds, captions: [] }
        : {
            kind: "points",
            points: [
              { title: "要点一", detail: "" },
              { title: "要点二", detail: "" },
            ],
          },
      notes: "这一页的讲稿。",
    })),
    ...more,
  });

function fakeIo(replies: (string | Error)[], failWrite?: (path: string) => boolean) {
  const files = new Map<string, Uint8Array>();
  const folders = new Set<string>();
  const prompts: string[] = [];
  /** 每次调 AI 时交给它看的图 */
  const shown: string[][] = [];
  const io: ReportOutputDependencies = {
    async generate(prompt, _signal, images: readonly ReportImage[] = []) {
      prompts.push(prompt);
      shown.push(images.map(({ id }) => id));
      const reply = replies.shift();
      if (reply === undefined) throw new Error("没有准备更多的回答");
      if (reply instanceof Error) throw reply;
      return reply;
    },
    async mkdir(path) {
      folders.add(path);
    },
    async write(path, bytes) {
      if (failWrite?.(path)) throw new Error("磁盘满了");
      if (files.has(path)) throw new Error(`不能覆盖：${path}`);
      files.set(path, bytes);
    },
    async read(path) {
      const bytes = files.get(path);
      if (!bytes) throw new Error(`没有这个文件：${path}`);
      return bytes;
    },
    exists: async (path) => files.has(path) || folders.has(path),
  };
  const written = () => [...files.keys()].map((path) => path.slice(root.length + 1)).sort();
  const text = (path: string) => new TextDecoder().decode(files.get(path));
  return { io, files, prompts, shown, written, text };
}

async function someMaterials() {
  const materials = collectReportMaterials();
  materials.add({ path: "阶段：2026-11-21 组会", label: "这次想讲的", text: "这周主要试了 B 方法" });
  const card = materials.add({
    path: "白板.prg#c1",
    label: "【进展】B 方法的结果",
    text: "边界条件会炸",
    link: "rwb://open?project=课题&path=白板.prg&target=c1",
  })!;
  await materials.addImage(png(800, 600), card, "结果图");
  return materials.done();
}

describe("collecting materials", () => {
  it("numbers what is added in order and says what did not fit instead of dropping it silently", async () => {
    const materials = collectReportMaterials();
    expect(materials.add({ path: "a", label: "空的", text: "   " })).toBeUndefined();
    expect(materials.add({ path: "a", label: "第一条", text: "甲" })).toBe("S1");
    expect(materials.add({ path: "b", label: "很长的笔记", text: "字".repeat(12_000) })).toBe("S2");
    for (let index = 0; index < 8; index++)
      materials.add({ path: "c", label: `长文 ${index}`, text: "字".repeat(9_000) });
    await materials.addImage(png(10, 10), "S1", "小图");
    await materials.addImage(new Uint8Array(9 * 1024 * 1024), "S1", "太大的图");
    const { evidence, images, warnings } = materials.done();
    expect(evidence[1].text).toHaveLength(10_000);
    // 7 万字的额度用完以后，后面的不再放
    expect(evidence.reduce((sum, item) => sum + item.text.length, 0)).toBeLessThanOrEqual(70_000);
    expect(warnings).toContain("材料已截取前 10000 字：很长的笔记");
    expect(warnings.some((warning) => warning.startsWith("材料过多，未纳入：长文"))).toBe(true);
    expect(images.map(({ id, sourceId, filename, width }) => ({ id, sourceId, filename, width }))).toEqual([
      { id: "I1", sourceId: "S1", filename: "I1.png", width: 10 },
    ]);
    expect(warnings).toContain("图片未纳入导出（数量或大小限制）：太大的图");
  });

  it("refuses to go on with nothing to write about", () => {
    expect(() => collectReportMaterials().done()).toThrow("researchReport.noMaterials");
  });

  it("reads the size of PNG and JPEG images from their headers", () => {
    expect(reportImageDimensions(png(640, 480))).toEqual({ width: 640, height: 480, extension: "png" });
    expect(reportImageDimensions(new Uint8Array([1, 2, 3]))).toBeUndefined();
  });
});

describe("checking what the AI wrote", () => {
  const evidence = [
    { id: "S1", path: "a", label: "甲", text: "甲" },
    { id: "S2", path: "b", label: "乙", text: "乙" },
  ];
  const images = [{ id: "I1", sourceId: "S2" }];

  it("accepts a draft whose references all exist, and credits the source of every image used", () => {
    // 前后多说的两句、代码块的外壳都不碍事
    const parsed = parseReportDraft(
      "好的，下面是汇报：\n```json\n" + draft([{ sourceIds: ["S1", "S1"], imageIds: ["I1"] }]) + "\n```\n希望有帮助。",
      evidence,
      images,
    );
    expect(parsed.slides[0].sourceIds).toEqual(["S1", "S2"]);
    expect(parsed.slides[0].visual).toEqual({ kind: "image", imageIds: ["I1"], captions: [] });
    expect(parsed.slides[0].notes).toBe("这一页的讲稿。");
    // 没挑配色、挑了没有的配色：用深红
    expect(parsed.palette).toBe("crimson");
    expect(parseReportDraft(draft([{ sourceIds: ["S1"] }], { palette: "粉色" }), evidence, images).palette).toBe(
      "crimson",
    );
  });

  it("puts the pages in the order of the outline, and lists in it only chapters that have pages", () => {
    const parsed = parseReportDraft(
      draft(
        [
          { sourceIds: ["S1"], chapter: "下一步" },
          { sourceIds: ["S1"], chapter: "进展" },
          { sourceIds: ["S2"], chapter: "目录里漏了的" },
          { sourceIds: ["S2"], chapter: "进展" },
        ],
        { chapters: ["进展", "问题", "下一步"] },
      ),
      evidence,
      images,
    );
    expect(parsed.chapters).toEqual(["进展", "下一步", "目录里漏了的"]);
    expect(parsed.slides.map(({ chapter, lead }) => [chapter, lead[0]])).toEqual([
      ["进展", "第 2 页的导语"],
      ["进展", "第 4 页的导语"],
      ["下一步", "第 1 页的导语"],
      ["目录里漏了的", "第 3 页的导语"],
    ]);
  });

  it("rejects made-up references and replies that are not the agreed JSON", () => {
    expect(() => parseReportDraft(draft([{ sourceIds: ["S9"] }]), evidence, images)).toThrow(
      "researchReport.invalidReferences",
    );
    expect(() => parseReportDraft(draft([{ sourceIds: ["S1"], imageIds: ["I7"] }]), evidence, images)).toThrow(
      "researchReport.invalidReferences",
    );
    expect(() => parseReportDraft("好的，下面是报告：……", evidence, images)).toThrow("researchReport.invalidResponse");
    expect(() => parseReportDraft(draft([{ sourceIds: [] }]), evidence, images)).toThrow(
      "researchReport.invalidResponse",
    );
  });

  it("only counts a mismatch that points at both a hand-written note and something else", () => {
    const mixed = [
      { id: "S1", path: "进展记录/x.md", label: "【手记·任务·已完成】跑通了", text: "跑通了", byHand: true },
      { id: "S2", path: "进展记录/x.md", label: "【手记·任务·未完成】换损失函数", text: "换损失函数", byHand: true },
      { id: "S3", path: "白板.prg#c1", label: "B 方法的结果", text: "边界条件会炸" },
    ];
    const withConflicts = (conflicts: unknown) =>
      parseReportDraft(JSON.stringify({ ...JSON.parse(draft([{ sourceIds: ["S3"] }])), conflicts }), mixed, []);
    const settled = settleConflicts(
      withConflicts([
        { text: "手记说跑通了，卡片上写的是会炸", sourceIds: ["S1", "S3", "S3", "S99"] },
        { text: "手记说做完了一组对照，别处没看到", sourceIds: ["S1"] },
        { text: "两张卡片的数字不一样", sourceIds: ["S3"] },
        { text: "编号全是编的", sourceIds: ["S77"] },
      ]),
      mixed,
    );
    // 两头都指到的才进正文；编出来的编号先去掉
    expect(settled.conflicts).toEqual([{ text: "手记说跑通了，卡片上写的是会炸", sourceIds: ["S1", "S3"] }]);
    expect(settled.warnings).toEqual([
      "手记里提到、别的材料里没找到对应的（S1）：手记说做完了一组对照，别处没看到",
      "AI 觉得有一处对不上，但没有指明是和哪条手记：两张卡片的数字不一样",
      "AI 觉得有一处对不上，但没有指明是和哪条手记：编号全是编的",
    ]);
    // 没写这一栏、写坏了，都当作没有，不让整份草稿作废
    expect(settleConflicts(withConflicts(undefined), mixed)).toEqual({ conflicts: [], warnings: [] });
    expect(withConflicts("没有对不上的").conflicts).toBeUndefined();
    expect(withConflicts([{ text: "", sourceIds: "S1" }]).conflicts).toBeUndefined();
  });
});

describe("keeping each page within the template", () => {
  const evidence = [{ id: "S1", path: "a", label: "甲", text: "甲" }];
  const images = [
    { id: "I1", sourceId: "S1" },
    { id: "I2", sourceId: "S1" },
    { id: "I3", sourceId: "S1" },
  ];
  const crowded = () =>
    parseReportDraft(
      JSON.stringify({
        ...JSON.parse(draft([{ sourceIds: ["S1"], imageIds: ["I1", "I2", "I3"] }])),
        slides: [
          {
            chapter: "本周进展",
            lead: ["一句".repeat(20), "第二句", "第三句"],
            visual: { kind: "image", imageIds: ["I1", "I2", "I3"], captions: ["图一", "图二", "图三"] },
            sourceIds: ["S1"],
          },
          {
            chapter: "本周进展",
            lead: ["方法分几步"],
            visual: {
              kind: "points",
              points: [{ title: "要点", detail: "说明".repeat(30) }, { title: "要点二" }],
            },
            sourceIds: ["S1"],
          },
        ],
      }),
      evidence,
      images,
    );

  it("says which page and which words go past the template", () => {
    expect(layoutProblems(crowded())).toEqual([
      "正文第 1 页的导语有 3 句，最多 2 句",
      `正文第 1 页的导语「${"一句".repeat(20)}」有 40 个字，最多 30 个字`,
      "正文第 1 页的图有 3 张，最多 2 张",
      `正文第 2 页的要点说明「${"说明".repeat(30)}」有 60 个字，最多 30 个字`,
    ]);
    expect(layoutProblems(parseReportDraft(draft([{ sourceIds: ["S1"] }]), evidence, images))).toEqual([]);
  });

  const drawn = (visual: unknown) =>
    parseReportDraft(
      JSON.stringify({
        ...JSON.parse(draft([{ sourceIds: ["S1"] }])),
        slides: [{ chapter: "本周进展", lead: ["一句结论"], visual, sourceIds: ["S1"] }],
      }),
      evidence,
      images,
    );

  it("checks the drawn diagrams too: how many boxes, and how long each name is", () => {
    const tree = drawn({
      kind: "tree",
      root: "运动想象的几个公开数据集",
      branches: [
        { title: "BCI IV-2a", items: ["四分类", "9 人", "22 通道", "两天采集"] },
        { title: "只有一支也要有条目的名字写得太长了" },
      ],
    });
    expect(tree.slides[0].visual).toMatchObject({ kind: "tree", branches: [{}, { items: [] }] });
    expect(layoutProblems(tree)).toEqual([
      "正文第 1 页的分支图的主题「运动想象的几个公开数据集」有 12 个字，最多 8 个字",
      "正文第 1 页的「BCI IV-2a」这一支下面有 4 条，最多 3 条",
      "正文第 1 页的分支名「只有一支也要有条目的名字写得太长了」有 17 个字，最多 8 个字",
    ]);
    const table = drawn({
      kind: "table",
      columns: ["数据集", "算法准确率", "处理器实测"],
      // 每一行的格数照表头补齐、截掉
      rows: [
        ["IV-2a", "82.52%"],
        ["IV-2b", "91.20%", "90.06%", "多出来的"],
        ["Cho2017", "这一格写得实在是太长了一些", ""],
      ],
    });
    expect(table.slides[0].visual).toMatchObject({
      rows: [
        ["IV-2a", "82.52%", ""],
        ["IV-2b", "91.20%", "90.06%"],
        ["Cho2017", "这一格写得实在是太长了一些", ""],
      ],
    });
    expect(layoutProblems(table)).toEqual([
      "正文第 1 页的表格里的字「这一格写得实在是太长了一些」有 13 个字，最多 10 个字",
    ]);
    // 两步成不了环：这种稿子直接不认
    expect(() => drawn({ kind: "cycle", steps: [{ title: "推理" }, { title: "更新" }] })).toThrow(
      "researchReport.invalidResponse",
    );
    const cycle = drawn({ kind: "cycle", steps: [{ title: "推理" }, { title: "取伪标签" }, { title: "更新" }] });
    expect(cycle.slides[0].visual).toMatchObject({ center: "", steps: [{ detail: "" }, {}, {}] });
    expect(layoutProblems(cycle)).toEqual([]);
    expect(
      layoutProblems(drawn({ kind: "layers", layers: [{ title: "应用层", detail: "意图识别" }, { title: "电路层" }] })),
    ).toEqual([]);

    // 截短以后都放得下
    for (const crowdedDraft of [tree, table]) {
      expect(layoutProblems(fitDraft(crowdedDraft).draft)).toEqual([]);
    }
  });

  it("trims what is still too much, and says on which slides", () => {
    const { draft: fitted, warnings } = fitDraft(crowded());
    expect(layoutProblems(fitted)).toEqual([]);
    expect(fitted.slides[0].lead).toHaveLength(2);
    expect(fitted.slides[0].lead[0].endsWith("…")).toBe(true);
    expect(fitted.slides[0].visual).toMatchObject({ imageIds: ["I1", "I2"], captions: ["图一", "图二"] });
    // 封面、目录占了前两页，正文第 1、2 页是 PPT 的第 3、4 页
    expect(warnings).toEqual(["PPT 第 3、4 页的字太多，已截短或删掉几条，讲之前看一眼。"]);
  });
});

describe("what the AI is told", () => {
  it("selects a scaffold by effort and preserves the selected model and actual strategy when exporting again", async () => {
    const materials = await someMaterials();
    const model = { backend: "localAgent", agentId: "codex", model: "example", effort: "high" } as const;
    expect(reportPrompt(materials, { meta, model })).toContain("自主设计");
    expect(reportPrompt(materials, { meta, model, strategy: "guided" })).toContain("分步组织");
    const { io, text, prompts } = fakeIo([draft([{ sourceIds: ["S1"] }])]);
    const result = await generateResearchReport({ ...request, model, strategy: "template" }, materials, io);
    expect(prompts[0]).toContain("固定模板");
    const metadata = { model, strategy: "template" };
    expect(result).toMatchObject(metadata);
    expect(JSON.parse(text(`${root}/.workbench/report-jobs/${result.jobId}/draft.json`))).toMatchObject({
      ...metadata,
      draft: { palette: "graphite" },
    });
    expect(JSON.parse(text(`${folder}/来源.json`))).toMatchObject(metadata);
    expect(await retryResearchReportExport(root, result.jobId, undefined, io)).toMatchObject(metadata);
    expect(prompts).toHaveLength(1);
  });
  it("gives the numbered materials, the rules and what the user took out — without links or paths", async () => {
    const prompt = reportPrompt(await someMaterials(), { meta, skip: ["随手试的废卡", "  "] });
    expect(prompt).toContain("组会 PPT");
    expect(prompt).toContain("2026-11-14 到 2026-11-21");
    expect(prompt).toContain('{"id":"S1","label":"这次想讲的","text":"这周主要试了 B 方法"}');
    expect(prompt).toContain('可用图片：[{"id":"I1","sourceId":"S2"}]');
    expect(prompt).toContain("不要写进汇报：随手试的废卡");
    expect(prompt).toContain("不能写成已经完成");
    expect(prompt).not.toContain("rwb://");
    expect(prompt).not.toContain("白板.prg#c1");
    // 这次没有手填的记录：不让它去找「对不上」
    expect(prompt).toContain("这次没有手填的记录");
  });

  it("hands over the slide template, the academic colours and the format the program checks", async () => {
    const prompt = reportPrompt(await someMaterials(), { meta });
    expect(prompt).toContain("一页只讲清楚一件事");
    expect(prompt).toContain("每句不超过 30 个字");
    expect(prompt).toContain("深红 #A51C30");
    expect(prompt).toContain('palette:"crimson"|"navy"');
    expect(prompt).toContain('{kind:"flow",steps:[{title:string,detail:string}]}');
    // 没有图也能画：分支、层次、闭环、对比表，稿子的格式和什么时候用都交代了
    for (const kind of ["tree", "layers", "cycle", "table"]) expect(prompt).toContain(`{kind:"${kind}",`);
    expect(prompt).toContain("没有合适的图，不等于只能写要点");
    expect(prompt).toContain("画出来的关系必须是材料里有的");
    // 白板上没勾的是背景
    expect(prompt).toContain("标签以【白板】开头的是这块白板上没勾选的内容");
    expect(prompt).toContain("新增或修改卡片的时间不等于完成实验的时间");
  });

  it("tells the AI whether it can see the pictures", async () => {
    const materials = await someMaterials();
    expect(reportPrompt(materials, { meta }, true)).toContain("图片附在后面");
    expect(reportPrompt(materials, { meta })).toContain("这次 AI 看不到图片");
  });

  it("asks for mismatches to be listed apart when the user's hand-written notes are among the materials", () => {
    const materials = collectReportMaterials();
    materials.add({ path: "进展记录/x.md", label: "【手记·任务·已完成】跑通了", text: "跑通了", byHand: true });
    materials.add({ path: "白板.prg#c1", label: "B 方法的结果", text: "边界条件会炸" });
    const prompt = reportPrompt(materials.done(), { meta });
    expect(prompt).toContain("conflicts:[{text:string,sourceIds:string[]}]");
    expect(prompt).toContain("两份都要用");
    expect(prompt).toContain("不要自己挑一边写进正文");
    expect(prompt).not.toContain("这次没有手填的记录");
  });
});

describe("generating a report", () => {
  it("saves the draft, then writes the report, the slides, the pictures and the list of sources", async () => {
    const { io, written, text, files, shown, prompts } = fakeIo([draft([{ sourceIds: ["S2"], imageIds: ["I1"] }])]);
    const stages: string[] = [];
    const result = await generateResearchReport(
      { ...request, onProgress: ({ stage }) => stages.push(stage) },
      await someMaterials(),
      io,
    );
    expect(stages).toEqual(["analyzing", "exporting"]);
    expect(result).toMatchObject({
      directory: folder,
      markdownPath: `${folder}/报告.md`,
      pptxPath: `${folder}/汇报.pptx`,
      warnings: [],
    });
    expect(written()).toEqual(
      [
        `.workbench/report-jobs/${result.jobId}/I1.png`,
        `.workbench/report-jobs/${result.jobId}/draft.json`,
        "汇报/2026-11-21 组会/报告.md",
        "汇报/2026-11-21 组会/来源.json",
        "汇报/2026-11-21 组会/汇报.pptx",
        "汇报/2026-11-21 组会/素材/I1.png",
      ].sort(),
    );
    // AI 看到了图
    expect(shown).toEqual([["I1"]]);
    expect(prompts[0]).toContain("图片附在后面");
    const report = text(`${folder}/报告.md`);
    expect(report).toContain("![本周进展](素材/I1.png)");
    expect(report).toContain("[S2 【进展】B 方法的结果](rwb://open?project=课题&path=白板.prg&target=c1)");
    expect(JSON.parse(text(`${folder}/来源.json`))).toMatchObject({
      title: "2026-11-21 组会",
      snapshot: "2026-11-21 1030",
      used: [{ id: "S2", path: "白板.prg#c1", label: "【进展】B 方法的结果" }],
      unused: [{ id: "S1", path: "阶段：2026-11-21 组会", label: "这次想讲的" }],
    });
    expect(files.get(`${folder}/汇报.pptx`)!.slice(0, 2)).toEqual(new Uint8Array([80, 75]));
  });

  it("writes mismatches into their own section: what the program found, then what the AI found and could back up", async () => {
    const materials = collectReportMaterials();
    const note = materials.add({
      path: "进展记录/2026-11-21 组会.md",
      label: "【手记·任务·已完成】跑通了 B 方法",
      text: "跑通了",
      link: "../../进展记录/2026-11-21%20组会.md",
      byHand: true,
    })!;
    materials.add({ path: "白板.prg#c1", label: "B 方法的结果", text: "边界条件会炸", link: "rwb://c1" });
    materials.conflict("手记「跑通了 B 方法」关联的卡片「结果」已经不在白板上了", [note]);
    const reply = JSON.stringify({
      ...JSON.parse(draft([{ sourceIds: ["S2"] }])),
      conflicts: [
        { text: "手记说跑通了，卡片上写的是边界条件会炸", sourceIds: ["S1", "S2"] },
        { text: "手记提到的对照实验别处没看到", sourceIds: ["S1"] },
      ],
    });
    const { io, text } = fakeIo([reply]);
    const result = await generateResearchReport(request, materials.done(), io);
    const report = text(`${folder}/报告.md`);
    expect(report).toContain(
      [
        "## 两边对不上的地方",
        "",
        "- 手记「跑通了 B 方法」关联的卡片「结果」已经不在白板上了 [S1 【手记·任务·已完成】跑通了 B 方法](../../进展记录/2026-11-21%20组会.md)",
        "- 手记说跑通了，卡片上写的是边界条件会炸 [S1 【手记·任务·已完成】跑通了 B 方法](../../进展记录/2026-11-21%20组会.md) · [S2 B 方法的结果](rwb://c1)",
        "",
        "## 材料来源",
      ].join("\n"),
    );
    // 只指了一头的不进正文，在待核对项里说一句
    expect(result.warnings).toEqual(["手记里提到、别的材料里没找到对应的（S1）：手记提到的对照实验别处没看到"]);
    expect(report).toContain("- 手记里提到、别的材料里没找到对应的（S1）：手记提到的对照实验别处没看到");
    // 只在「对不上」里用到的材料也算用上了
    const sources = JSON.parse(text(`${folder}/来源.json`));
    expect(sources.used.map(({ id }: { id: string }) => id)).toEqual(["S1", "S2"]);
    expect(sources.conflicts).toHaveLength(2);

    // 导出失败以后重新导出：这一节还在
    const again = await retryResearchReportExport(root, result.jobId, undefined, io);
    expect(text(again.markdownPath)).toContain("## 两边对不上的地方");
  });

  it("puts a second report for the same node next to the first one instead of overwriting it", async () => {
    const { io, written } = fakeIo([draft([{ sourceIds: ["S1"] }]), draft([{ sourceIds: ["S2"], imageIds: ["I1"] }])]);
    await generateResearchReport(request, await someMaterials(), io);
    const again = await generateResearchReport(request, await someMaterials(), io);
    expect(again.markdownPath).toBe(`${folder}/报告-2.md`);
    expect(again.pptxPath).toBe(`${folder}/汇报-2.pptx`);
    expect(written().filter((path) => path.startsWith("汇报/"))).toEqual(
      [
        "汇报/2026-11-21 组会/报告.md",
        "汇报/2026-11-21 组会/报告-2.md",
        "汇报/2026-11-21 组会/来源.json",
        "汇报/2026-11-21 组会/来源-2.json",
        "汇报/2026-11-21 组会/汇报.pptx",
        "汇报/2026-11-21 组会/汇报-2.pptx",
        "汇报/2026-11-21 组会/素材/I1.png",
        "汇报/2026-11-21 组会/素材-2/I1.png",
      ].sort(),
    );
  });

  it("asks once more when the first reply fails the check, and gives up after the second", async () => {
    const replies = [draft([{ sourceIds: ["S9"] }]), draft([{ sourceIds: ["S1"] }])];
    const retried = fakeIo([...replies]);
    const events: ReportProgress[] = [];
    await generateResearchReport(
      { ...request, onProgress: (event) => events.push(event) },
      await someMaterials(),
      retried.io,
    );
    expect(retried.prompts).toHaveLength(2);
    expect(retried.prompts[1]).toContain("上次输出未通过 JSON 或引用校验");
    expect(events[0].conversation?.messages).toEqual([{ role: "user", text: retried.prompts[0] }]);
    expect(events[1].detail).toBe("retryDraft");
    expect(events.at(-1)?.conversation?.messages).toEqual([
      { role: "user", text: retried.prompts[0] },
      { role: "assistant", text: replies[0] },
      { role: "user", text: retried.prompts[1] },
      { role: "assistant", text: replies[1] },
    ]);

    const stubborn = fakeIo(["不是 JSON", draft([{ sourceIds: ["S9"] }])]);
    await expect(generateResearchReport(request, await someMaterials(), stubborn.io)).rejects.toThrow(
      "researchReport.invalidReferences",
    );
    expect(stubborn.written()).toEqual([]);
  });

  it("asks the AI to shorten what goes past the template once, then trims what is still too long", async () => {
    const long = { sourceIds: ["S1"], lead: ["字".repeat(40)] };
    const shortened = fakeIo([draft([long]), draft([{ sourceIds: ["S1"], lead: ["改短了"] }])]);
    const fine = await generateResearchReport(request, await someMaterials(), shortened.io);
    expect(shortened.prompts).toHaveLength(2);
    expect(shortened.prompts[1]).toContain(`- 正文第 1 页的导语「${"字".repeat(40)}」有 40 个字，最多 30 个字`);
    expect(fine.warnings).toEqual([]);

    const stubborn = fakeIo([draft([long]), draft([long])]);
    const trimmed = await generateResearchReport(request, await someMaterials(), stubborn.io);
    expect(stubborn.prompts).toHaveLength(2);
    expect(trimmed.warnings).toEqual(["PPT 第 3 页的字太多，已截短或删掉几条，讲之前看一眼。"]);

    // 改短的那一次 AI 没回好：用第一稿截短，不让整份汇报失败
    const failed = fakeIo([draft([long]), new Error("researchReport.network")]);
    const kept = await generateResearchReport(request, await someMaterials(), failed.io);
    expect(kept.warnings).toEqual([
      "让 AI 把超出版面的字改短没有成功，用的是第一稿，超出的地方截短了。",
      "PPT 第 3 页的字太多，已截短或删掉几条，讲之前看一眼。",
    ]);
  });

  it("asks again with words only when the model does not take pictures, and says so", async () => {
    const { io, shown, prompts } = fakeIo([
      new Error("researchReport.rejected"),
      draft([{ sourceIds: ["S2"], imageIds: ["I1"] }]),
    ]);
    const events: ReportProgress[] = [];
    const result = await generateResearchReport(
      { ...request, onProgress: (event) => events.push(event) },
      await someMaterials(),
      io,
    );
    expect(events[0].summary).toMatchObject({ images: 1, availableImages: 1 });
    expect(events[1]).toMatchObject({ detail: "textOnly", summary: { images: 0, availableImages: 1 } });
    expect(shown).toEqual([["I1"], []]);
    expect(prompts[1]).toContain("这次 AI 看不到图片");
    expect(result.warnings).toEqual([
      "这次用的模型没有接收图片，AI 只读了文字、没有看图；PPT 里的图是照图片配着的文字挑的。",
    ]);

    // 不带图也被拒：照实报错
    const refused = fakeIo([new Error("researchReport.rejected"), new Error("researchReport.rejected")]);
    await expect(generateResearchReport(request, await someMaterials(), refused.io)).rejects.toThrow(
      "researchReport.rejected",
    );
  });

  it("keeps the draft when exporting fails, so it can be exported again without calling the AI", async () => {
    let diskFull = true;
    const { io, prompts, written } = fakeIo(
      [draft([{ sourceIds: ["S2"], imageIds: ["I1"] }])],
      (path) => diskFull && path.endsWith(".pptx"),
    );
    const failed = await generateResearchReport(request, await someMaterials(), io).catch((error: unknown) => error);
    expect(failed).toMatchObject({ message: "researchReport.exportFailed" });
    const { jobId } = failed as { jobId: string };
    expect(written()).toContain(`.workbench/report-jobs/${jobId}/draft.json`);

    diskFull = false;
    const result = await retryResearchReportExport(root, jobId, undefined, io);
    // 上一次写到一半的那一套文件名已经占用了，这次用下一个序号
    expect(result.markdownPath).toBe(`${folder}/报告-2.md`);
    expect(written()).toContain("汇报/2026-11-21 组会/汇报-2.pptx");
    expect(prompts).toHaveLength(1);

    await expect(retryResearchReportExport(root, "../../别处", undefined, io)).rejects.toThrow(
      "researchReport.invalidDraft",
    );
    await expect(
      retryResearchReportExport(root, "00000000-0000-4000-8000-000000000000", undefined, io),
    ).rejects.toThrow("researchReport.invalidDraft");
  });

  it("stops when cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const { io, prompts } = fakeIo([draft([{ sourceIds: ["S1"] }])]);
    await expect(
      generateResearchReport({ ...request, signal: controller.signal }, await someMaterials(), io),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(prompts).toEqual([]);
  });

  it("names the folder after the node, without characters a file name cannot have", () => {
    expect(reportFolderName("2026-11-21 组会")).toBe("2026-11-21 组会");
    expect(reportFolderName('2026/11/21: "组会"? ')).toBe("2026-11-21- -组会--");
    expect(reportFolderName(" .. ")).toBe("汇报");
  });
});

describe("a draft an agent writes itself", () => {
  it("gets the same rules as the AI, with the materials and pictures left to its tools", async () => {
    const materials = await someMaterials();
    const brief = slideBrief(materials, { meta, skip: ["旧的想法"] });
    expect(brief).toContain(SLIDE_GUIDE);
    expect(brief).toContain("交给 export_slides 的 draft 参数");
    expect(brief).toContain("view_slide_images");
    expect(brief).toContain("用户整理时去掉了这些，不要写进汇报：旧的想法");
    expect(brief).not.toContain("<evidence>");
    expect(brief).not.toContain("输出 JSON");
  });

  it("says what is wrong with a draft: which field, and which page uses a number the materials do not have", async () => {
    const { evidence, images } = await someMaterials();
    expect(draftProblems(JSON.parse(draft([{ sourceIds: ["S2"], imageIds: ["I1"] }])), evidence, images)).toEqual([]);
    expect(draftProblems({ title: "缺了很多" }, evidence, images)[0]).toMatch(/^summary：/);
    expect(
      draftProblems(
        JSON.parse(
          draft([
            { sourceIds: ["S2", "S9"], lead: ["第一页"] },
            { sourceIds: ["S1"], imageIds: ["I7"], lead: ["第二页"] },
          ]),
        ),
        evidence,
        images,
      ),
    ).toEqual([
      "slides[0]（「第一页」那一页）的 sourceIds 里 S9 不是材料里的编号",
      "slides[1]（「第二页」那一页）的 imageIds 里 I7 不是可用图片的编号",
    ]);
  });

  it("writes nothing and hands back every problem until the draft passes, then exports it like the button does", async () => {
    const materials = await someMaterials();
    const { io, written, text } = fakeIo([]);
    const wrong = await exportSlideDraft(request, materials, JSON.parse(draft([{ sourceIds: ["S9"] }])), false, io);
    expect(wrong).toEqual({ problems: [expect.stringContaining("S9 不是材料里的编号")] });
    const tooLong = JSON.parse(draft([{ sourceIds: ["S2"], lead: ["字".repeat(40)] }]));
    expect(await exportSlideDraft(request, materials, tooLong, false, io)).toEqual({
      problems: [expect.stringContaining("有 40 个字，最多 30 个字")],
    });
    expect(written()).toEqual([]);

    const result = await exportSlideDraft(
      request,
      materials,
      JSON.parse(draft([{ sourceIds: ["S2"], imageIds: ["I1"] }])),
      false,
      io,
    );
    expect(result).toMatchObject({ pptxPath: `${folder}/汇报.pptx`, markdownPath: `${folder}/报告.md`, warnings: [] });
    expect(written()).toEqual(
      expect.arrayContaining(["汇报/2026-11-21 组会/汇报.pptx", "汇报/2026-11-21 组会/报告.md"]),
    );
    expect(text(`${folder}/报告.md`)).toContain("![本周进展](素材/I1.png)");
  });

  it("trims what the agent could not shorten when it asks to, and says so", async () => {
    const { io, text } = fakeIo([]);
    const tooLong = JSON.parse(draft([{ sourceIds: ["S2"], lead: ["字".repeat(40)] }]));
    const result = await exportSlideDraft(request, await someMaterials(), tooLong, true, io);
    expect(result).toMatchObject({ warnings: ["PPT 第 3 页的字太多，已截短或删掉几条，讲之前看一眼。"] });
    expect(text(`${folder}/报告.md`)).toContain("字".repeat(33) + "…");
  });
});
