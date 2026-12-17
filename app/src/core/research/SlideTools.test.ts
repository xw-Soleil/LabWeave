import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ReportMaterials } from "./ResearchReport";

const mocks = vi.hoisted(() => ({
  root: "/research/课题" as string | undefined,
  inside: true,
  reviewing: undefined as unknown,
  readStageReview: vi.fn(),
  reviewCards: vi.fn(),
  sources: vi.fn(),
  collect: vi.fn(),
  exported: vi.fn(),
  modelImage: vi.fn(async () => "data:image/jpeg;base64,QUJD"),
  noted: vi.fn(),
  opened: vi.fn(async () => {}),
  snapshots: [] as unknown[],
  past: { dispose: vi.fn(async () => {}) } as { dispose: () => Promise<void> } | undefined,
  loadPast: vi.fn(),
  sidecar: {
    cards: [] as { id: string; title: string }[],
    sections: [] as { id: string; title: string; children: string[] }[],
    edges: [] as { from: string; to: string }[],
    hyperedges: [] as { members: string[] }[],
  },
}));

vi.mock("@/state", () => ({ store: { get: () => mocks.reviewing } }));
vi.mock("./StageReview", () => ({
  readStageReview: mocks.readStageReview,
  reviewCards: mocks.reviewCards,
  boardSidecar: () => mocks.sidecar,
  stageReviewAtom: "stageReviewAtom",
}));
vi.mock("./ProjectRecord", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ProjectRecord")>()),
  listSnapshots: async () => mocks.snapshots,
}));
vi.mock("./LookbackBoard", () => ({ loadSnapshotBoard: mocks.loadPast }));
vi.mock("./StageReport", () => ({
  collectStageMaterials: mocks.collect,
  stageReportSources: mocks.sources,
  stageReportMeta: (_state: unknown, title: string, type: string, until: string, snapshot?: string) => ({
    title,
    type,
    project: "课题",
    since: "2026-12-04T10:00:00+08:00",
    until,
    ...(snapshot && { snapshot }),
  }),
}));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => mocks.root,
    isInside: () => mocks.inside,
    toRelative: (path: string, root: string) => path.slice(root.length + 1),
  },
}));
vi.mock("./ActivityLog", () => ({ flushActivityLog: async () => {}, noteSummary: mocks.noted }));
vi.mock("./ReportTask", () => ({ reportErrorText: (error: Error) => `译：${error.message}` }));
vi.mock("./DocumentTab", () => ({ openDocumentFile: mocks.opened }));
vi.mock("./Snapshot", () => ({ nodeTitle: (type: string) => `2026-12-11 ${type}`, snapshotFiles: {} }));
vi.mock("./ResearchReport", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./ResearchReport")>()),
  exportSlideDraft: mocks.exported,
  modelImage: mocks.modelImage,
}));

import { exportSlides, prepareSlides, viewSlideImages } from "./SlideTools";

const selection = { now: [] as string[] };
const project = {
  uri: { scheme: "file", fsPath: "/research/课题/白板.prg" },
  stageManager: { getSelectedEntities: () => selection.now.map((uuid) => ({ uuid })) },
} as never;
const item = (id: string, title = id) => ({ id, kind: "card" as const, title });

/** 一次定格：名字、时间、是不是节点、那时有哪几块白板 */
const snapshot = (name: string, at: string, title?: string, boards = ["白板.prg"]) => ({
  name,
  manifest: {
    v: 1,
    at,
    reason: title ? "node" : "auto",
    project: "课题",
    ...(title && { node: { type: "weekly", title } }),
    boards: boards.map((file) => ({ file, cards: 1, sections: 0, edges: 0, images: {} })),
  },
});

/** 三条材料，每条七千字：一页放不下两条 */
const materials = (): ReportMaterials => ({
  evidence: ["S1", "S2", "S3"].map((id) => ({
    id,
    path: `白板.prg#${id}`,
    label: `材料 ${id}`,
    text: "字".repeat(7000),
  })),
  images: [{ id: "I1", filename: "I1.png", bytes: new Uint8Array([1]), width: 800, height: 600, sourceId: "S1" }],
  warnings: [],
  conflicts: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.root = "/research/课题";
  mocks.inside = true;
  mocks.reviewing = undefined;
  selection.now = [];
  mocks.snapshots = [
    snapshot("2026-12-11 0900", "2026-12-11T09:00:00+08:00", "2026-12-11 组会"),
    snapshot("2026-12-08 2000", "2026-12-08T20:00:00+08:00", undefined, ["别的.prg"]),
    snapshot("2026-12-04 1000", "2026-12-04T10:00:00+08:00", "2026-12-04 组会"),
  ];
  mocks.past = { dispose: vi.fn(async () => {}) };
  mocks.loadPast.mockImplementation(async () => mocks.past);
  mocks.sidecar = {
    cards: [
      { id: "c1", title: "实验记录" },
      { id: "c2", title: "试过的旧方法" },
      { id: "c3", title: "对照结果" },
      { id: "c4", title: "零散的一张" },
    ],
    sections: [
      { id: "s1", title: "实验二", children: ["c1", "s2"] },
      { id: "s2", title: "对照组", children: ["c3"] },
      { id: "s9", title: "别的想法", children: ["c2"] },
    ],
    edges: [],
    hyperedges: [],
  };
  mocks.readStageReview.mockResolvedValue({
    state: { root: "/research/课题", dropped: new Set(["c2"]), records: [item("r1")], others: [item("p1")], note: "" },
    baseBoard: undefined,
  });
  mocks.reviewCards.mockReturnValue([item("c1"), item("c2", "试过的旧方法")]);
  mocks.sources.mockReturnValue({ input: "input", io: "io" });
  mocks.collect.mockResolvedValue(materials());
});

async function prepared(input = {}) {
  const result = await prepareSlides(project, input);
  if (!result.success) throw new Error(result.error);
  return result as typeof result & { steps: string; brief: string; range: { from: string; to: string }; hint?: string };
}

describe("prepare_slides", () => {
  it("refuses without a research folder, outside it, or while the user is tidying this board", async () => {
    mocks.root = undefined;
    expect(await prepareSlides(project, {})).toMatchObject({
      success: false,
      error: expect.stringContaining("研究文件夹"),
    });
    mocks.root = "/research/课题";
    mocks.inside = false;
    expect(await prepareSlides(project, {})).toMatchObject({
      success: false,
      error: expect.stringContaining("不在研究文件夹里"),
    });
    mocks.inside = true;
    mocks.reviewing = { project };
    expect(await prepareSlides(project, {})).toMatchObject({
      success: false,
      error: expect.stringContaining("保存快照并生成汇报"),
    });
    expect(mocks.collect).not.toHaveBeenCalled();
  });

  it("collects what the button would, minus what the user took out, and gives the steps and the rules", async () => {
    const result = await prepared({ type: "weekly", note: "这周重点讲 B 方法" });
    expect(mocks.readStageReview).toHaveBeenCalledWith(project, "weekly", "这周重点讲 B 方法", {});
    expect(mocks.loadPast).not.toHaveBeenCalled();
    const [state, picked, title, , more] = mocks.sources.mock.calls[0];
    expect(picked.map(({ id }: { id: string }) => id)).toEqual(["c1", "r1", "p1"]);
    expect([...state.dropped]).toEqual(["c2"]);
    expect(title).toBe("2026-12-11 weekly");
    // 不定格：手记链到它们现在在的那份
    expect(more).toEqual({ recordsStay: true });
    expect(mocks.collect).toHaveBeenCalledWith("input", "io");
    expect(result.range).toEqual({ from: "项目里最早的时候（白板上的都算新加的）", to: "现在" });
    expect(result).not.toHaveProperty("hint");
    expect(result).not.toHaveProperty("area");
    expect(result.steps).toContain("先把提纲给用户看");
    expect(result.brief).toContain("用户整理时去掉了这些，不要写进汇报：试过的旧方法");
    expect(result).toMatchObject({
      total: 3,
      next: 1,
      materials: [{ id: "S1", label: "材料 S1" }],
      images: [{ id: "I1", sourceId: "S1", label: "材料 S1" }],
    });
  });

  it("makes a past stretch from the board that freeze kept, and closes that board afterwards", async () => {
    // 过去那一段不截眼前的白板：用户正在整理也不碍事
    mocks.reviewing = { project };
    const [latest, , older] = mocks.snapshots;
    const result = await prepared({ to: "2026-12-04 组会" });
    expect(mocks.loadPast).toHaveBeenCalledWith("/research/课题", "白板.prg", mocks.snapshots, older);
    expect(mocks.readStageReview).toHaveBeenCalledWith(project, "weekly", undefined, {
      to: { snapshot: older, board: mocks.past },
    });
    const [, , title, , more] = mocks.sources.mock.calls[0];
    // 名字和类型照那次定格的
    expect(title).toBe("2026-12-04 组会");
    expect(more).toEqual({ recordsStay: true, until: "2026-12-04T10:00:00+08:00" });
    expect(mocks.past!.dispose).toHaveBeenCalledOnce();
    expect(result.range.to).toBe("「2026-12-04 组会」（2026-12-04 10:00）");

    // 从哪到哪都给：名字可以是快照的名字，也可以是节点的名字
    mocks.readStageReview.mockClear();
    await prepared({ from: "2026-12-04 1000", to: "2026-12-11 组会", title: "两周的进展" });
    expect(mocks.readStageReview).toHaveBeenCalledWith(project, "weekly", undefined, {
      from: older,
      to: { snapshot: latest, board: mocks.past },
    });
    expect(mocks.sources.mock.calls[1][2]).toBe("两周的进展");

    // 交稿时活动记录里记上是哪次定格的那一段
    const { job } = await prepared({ to: "2026-12-04 组会" });
    const folder = "/research/课题/汇报/2026-12-04 组会";
    mocks.exported.mockResolvedValueOnce({
      jobId: "x",
      directory: folder,
      markdownPath: `${folder}/报告.md`,
      pptxPath: `${folder}/汇报.pptx`,
      warnings: [],
    });
    await exportSlides({ job, draft: {} });
    expect(mocks.noted).toHaveBeenCalledWith("/research/课题", `${folder}/报告.md`, {
      since: "2026-12-04T10:00:00+08:00",
      until: "2026-12-04T10:00:00+08:00",
      snapshot: "2026-12-04 1000",
    });
  });

  it("says which freezes there are when it cannot find the one named, and why a stretch does not work", async () => {
    expect(await prepareSlides(project, { from: "上上周" })).toMatchObject({
      success: false,
      error: expect.stringMatching(/没有叫「上上周」的定格。最近的几次：「2026-12-11 组会」.*「2026-12-04 组会」/),
    });
    expect(await prepareSlides(project, { from: "2026-12-11 组会", to: "2026-12-04 组会" })).toMatchObject({
      success: false,
      error: "from 要比 to 早。",
    });
    expect(await prepareSlides(project, { to: "2026-12-08 2000" })).toMatchObject({
      success: false,
      error: expect.stringContaining("那次定格时还没有这块白板"),
    });
    mocks.loadPast.mockRejectedValueOnce(new Error("snapshot.imageMissing"));
    expect(await prepareSlides(project, { to: "2026-12-04 组会" })).toMatchObject({
      success: false,
      error: "读不出「2026-12-04 组会」（2026-12-04 10:00）那次定格时的白板：译：snapshot.imageMissing",
    });
    mocks.loadPast.mockResolvedValueOnce(undefined);
    expect(await prepareSlides(project, { to: "2026-12-04 组会" })).toMatchObject({
      success: false,
      error: expect.stringContaining("打不开"),
    });
    mocks.snapshots = [];
    expect(await prepareSlides(project, { to: "2026-12-04 组会" })).toMatchObject({
      success: false,
      error: expect.stringContaining("还没有定格过"),
    });
    expect(mocks.readStageReview).not.toHaveBeenCalled();
  });

  it("talks only about the groups named or what is selected; the rest of the board and other places stay out", async () => {
    const result = await prepared({ sections: ["实验二"] });
    const [state, picked] = mocks.sources.mock.calls[0];
    // 实验二连同套在里面的对照组；分组外的 c2 不讲，别的白板和论文（p1）也不取，手记照样取
    expect(picked.map(({ id }: { id: string }) => id)).toEqual(["c1", "r1"]);
    // 分组外的当成去掉的交给取材料那一步：不当背景、不配图
    expect([...state.dropped].sort()).toEqual(["c2", "c4", "s9"]);
    // 用户去掉过的 c2 不在这一片里，「不要写进汇报」那一句里不用提它
    expect(result.brief).not.toContain("试过的旧方法");
    // 这一片里的卡片全都当要讲的交给取材料那一步，没改过的 c3 也在里面；返回里说清取到了哪几张
    expect([...mocks.sources.mock.calls[0][4].focus].sort()).toEqual(["c1", "c3", "s1", "s2"]);
    expect(result).toMatchObject({
      area: { sections: ["实验二"], count: 2, titles: ["实验记录", "对照结果"], note: expect.stringContaining("2 张") },
    });
    expect(result).not.toHaveProperty("hint");

    expect(await prepareSlides(project, { sections: ["实验三"] })).toMatchObject({
      success: false,
      error:
        "白板上没有叫「实验三」的卡片或分组。有的分组：实验二、对照组、别的想法。照白板上的标题填；还找不到就用 dump_workspace 看整块白板。",
    });

    selection.now = ["c4", "gone"];
    mocks.sources.mockClear();
    const chosen = await prepared({ selected: true });
    expect(mocks.sources.mock.calls[0][1].map(({ id }: { id: string }) => id)).toEqual(["r1"]);
    expect(chosen).toMatchObject({ area: { selected: 1, count: 1, titles: ["零散的一张"] } });

    selection.now = [];
    expect(await prepareSlides(project, { selected: true })).toMatchObject({
      success: false,
      error: expect.stringContaining("什么都没选中"),
    });
  });

  it("takes a named card with the whole branch drawn out of it, old cards included", async () => {
    mocks.sidecar = {
      cards: [
        { id: "root", title: "运动想象" },
        { id: "a", title: "数据集" },
        { id: "a1", title: "BCI IV-2a" },
        { id: "a2", title: "Cho2017" },
        { id: "b", title: "硬件实现" },
        { id: "g1", title: "片上学生网络" },
        { id: "m1", title: "并排比较的一张" },
        { id: "x", title: "稳态视觉" },
        { id: "x1", title: "运动想象以外的数据集" },
        { id: "up", title: "脑机接口总览" },
      ],
      sections: [{ id: "g", title: "电路", children: ["g1"] }],
      edges: [
        { from: "up", to: "root" },
        { from: "root", to: "a" },
        { from: "root", to: "b" },
        { from: "a", to: "a1" },
        { from: "a", to: "a2" },
        { from: "b", to: "g" },
        // 连回带头的那张也不会绕圈
        { from: "a2", to: "root" },
        { from: "up", to: "x" },
        { from: "x", to: "x1" },
      ],
      hyperedges: [{ members: ["a1", "m1"] }],
    };
    // 这段时间只改过 a1；整支照样全取
    mocks.reviewCards.mockReturnValue([item("a1"), item("x1")]);
    const result = await prepared({ cards: ["运动想象"] });
    const [state, picked, , , more] = mocks.sources.mock.calls[0];
    expect(picked.map(({ id }: { id: string }) => id)).toEqual(["a1", "r1"]);
    // 顺着箭头一路到底，碰到分组连同里面的，不分方向的连线连着的也算；指向它的上一级和旁边那一支不取
    expect([...more.focus].sort()).toEqual(["a", "a1", "a2", "b", "g", "g1", "m1", "root"]);
    expect([...state.dropped].sort()).toEqual(["c2", "up", "x", "x1"]);
    expect(result).toMatchObject({
      area: { cards: ["运动想象"], count: 7, note: expect.stringContaining("顺着连线取的整支") },
    });

    // 标题只写了一部分：只有一张对得上就认它；对得上好几张时列出来让它填全
    mocks.sources.mockClear();
    await prepared({ cards: ["硬件"] });
    expect([...mocks.sources.mock.calls[0][4].focus].sort()).toEqual(["b", "g", "g1"]);
    expect(await prepareSlides(project, { cards: ["数据集"] })).toMatchObject({ success: true });
    expect(await prepareSlides(project, { cards: ["数据"] })).toMatchObject({
      success: false,
      error: "「数据」对得上好几张卡片：数据集、运动想象以外的数据集。填完整的标题，或者填卡片的编号。",
    });

    // 箭头都画向主题的白板：这张卡片没有往外的线，就反过来跟指向它的
    mocks.sidecar.edges = [
      { from: "a", to: "root" },
      { from: "a1", to: "a" },
      { from: "x1", to: "x" },
    ];
    mocks.sidecar.hyperedges = [];
    mocks.sources.mockClear();
    await prepared({ cards: ["root"] });
    expect([...mocks.sources.mock.calls[0][4].focus].sort()).toEqual(["a", "a1", "root"]);

    // 分不清是卡片还是分组时两边都认；都对不上时列出分组和带头的卡片
    mocks.sources.mockClear();
    await prepared({ cards: ["电路"] });
    expect([...mocks.sources.mock.calls[0][4].focus].sort()).toEqual(["g", "g1"]);
    mocks.sources.mockClear();
    await prepared({ sections: ["运动想象"] });
    expect([...mocks.sources.mock.calls[0][4].focus].sort()).toEqual(["a", "a1", "root"]);
    expect(await prepareSlides(project, { cards: ["情绪识别"] })).toMatchObject({
      success: false,
      error:
        "白板上没有叫「情绪识别」的卡片或分组。有的分组：电路。有线连出去的带头卡片：BCI IV-2a、运动想象以外的数据集。照白板上的标题填；还找不到就用 dump_workspace 看整块白板。",
    });
  });

  it("says so when nothing happened since the last freeze, and how to pick the stretch already frozen", async () => {
    mocks.readStageReview.mockResolvedValueOnce({
      state: { root: "/research/课题", dropped: new Set(), records: [], others: [], note: "" },
      baseBoard: undefined,
    });
    mocks.reviewCards.mockReturnValueOnce([]);
    const result = await prepared();
    expect(result.hint).toContain("这块白板上没有新加、改过、标记过的卡片");
    expect(result.hint).toContain("to 填它的名字");
  });

  it("hands out long materials page by page under the same job", async () => {
    const { job } = await prepared({ title: "  课题组会  " });
    expect(mocks.sources.mock.calls[0][2]).toBe("课题组会");
    const second = await prepareSlides(project, { job, offset: 1 });
    expect(second).toMatchObject({ success: true, job, next: 2, materials: [{ id: "S2" }] });
    expect(second).not.toHaveProperty("images");
    expect(second).not.toHaveProperty("steps");
    const last = await prepareSlides(project, { job, offset: 2 });
    expect(last).toMatchObject({ materials: [{ id: "S3" }] });
    expect(last).not.toHaveProperty("next");
    expect(await prepareSlides(project, { job, offset: 3 })).toMatchObject({ success: false });
    expect(await prepareSlides(project, { job: "gone" })).toMatchObject({
      success: false,
      error: expect.stringContaining("重新调用 prepare_slides"),
    });
  });
});

describe("view_slide_images", () => {
  it("shows the pictures as small JPEGs, and names the ones it does not know", async () => {
    const { job } = await prepared();
    expect(await viewSlideImages({ job })).toEqual({
      success: true,
      images: [{ id: "I1", sourceId: "S1", label: "材料 S1" }],
      notShown: [],
      modelImages: [{ id: "I1", mediaType: "image/jpeg", data: "QUJD" }],
    });
    expect(await viewSlideImages({ job, ids: ["I9"] })).toMatchObject({
      success: false,
      error: expect.stringContaining("I9 不是可用图片的编号；可用的是 I1"),
    });
  });
});

describe("export_slides", () => {
  it("hands the problems back and writes nothing until the draft passes", async () => {
    const { job } = await prepared();
    mocks.exported.mockResolvedValueOnce({ problems: ["正文第 1 页的导语有 3 句，最多 2 句"] });
    expect(await exportSlides({ job, draft: { title: "t" } })).toMatchObject({
      success: false,
      problems: ["正文第 1 页的导语有 3 句，最多 2 句"],
      next: expect.stringContaining("clip: true"),
    });
    expect(mocks.noted).not.toHaveBeenCalled();
    expect(mocks.opened).not.toHaveBeenCalled();
  });

  it("exports, notes it in the activity log and opens the report", async () => {
    const { job } = await prepared();
    const folder = "/research/课题/汇报/2026-12-11 meeting";
    mocks.exported.mockResolvedValueOnce({
      jobId: "x",
      directory: folder,
      markdownPath: `${folder}/报告.md`,
      pptxPath: `${folder}/汇报.pptx`,
      warnings: ["PPT 第 3 页的字太多，已截短或删掉几条，讲之前看一眼。"],
    });
    const result = await exportSlides({ job, draft: { title: "t" }, clip: true });
    expect(mocks.exported).toHaveBeenLastCalledWith(
      { root: "/research/课题", meta: expect.objectContaining({ title: "2026-12-11 meeting" }) },
      expect.objectContaining({ evidence: expect.any(Array) }),
      { title: "t" },
      true,
    );
    expect(result).toMatchObject({ success: true, pptx: `${folder}/汇报.pptx`, report: `${folder}/报告.md` });
    expect(mocks.noted).toHaveBeenCalledWith("/research/课题", `${folder}/报告.md`, {
      since: "2026-12-04T10:00:00+08:00",
      until: expect.any(String),
    });
    // 报告先开，PPT 预览后开，停在 PPT 上
    expect(mocks.opened.mock.calls).toEqual([[`${folder}/报告.md`], [`${folder}/汇报.pptx`]]);
  });

  it("says why exporting failed in words the agent can pass on", async () => {
    const { job } = await prepared();
    mocks.exported.mockRejectedValueOnce(new Error("researchReport.exportFailed"));
    expect(await exportSlides({ job, draft: {} })).toEqual({
      success: false,
      error: "导出没有成功：译：researchReport.exportFailed",
    });
  });
});
