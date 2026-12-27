import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  busy: false,
  aiReady: true,
  flushed: vi.fn(async () => {}),
  summaryNoted: vi.fn(),
  taken: vi.fn(),
  left: vi.fn(),
  started: vi.fn(),
  generated: vi.fn(),
  turnedPicture: vi.fn(),
  notes: new Map<string, string>(),
}));
vi.mock("@/state", async () => ({ store: (await import("jotai")).createStore() }));
vi.mock("@graphif/serializer", async (original) => ({
  ...(await original<typeof import("@graphif/serializer")>()),
  serialize: (stage: unknown) => stage,
}));
vi.mock("@tauri-apps/plugin-fs", () => ({
  readTextFile: async (path: string) => {
    const text = mocks.notes.get(path);
    if (text === undefined) throw new Error("没有这个文件");
    return text;
  },
}));
vi.mock("i18next", () => ({ default: { t: (key: string) => (key === "stageNode.types.meeting" ? "组会" : key) } }));
vi.mock("./ActivityLog", () => ({ flushActivityLog: mocks.flushed, noteSummary: mocks.summaryNoted }));
vi.mock("./AiSidecarBuilder", () => ({
  buildAiSidecar: ({ serializedStage }: { serializedStage: unknown }) => ({ json: serializedStage }),
}));
vi.mock("./ImageRotation", async (original) => ({
  ...(await original<typeof import("./ImageRotation")>()),
  rotatedImageBlob: mocks.turnedPicture,
}));
vi.mock("./ReportTask", () => ({ reportBusy: () => mocks.busy, startReportTask: mocks.started }));
vi.mock("./ReportModel", () => ({ getReportModel: () => ({ backend: "api", model: "stage-test" }) }));
vi.mock("./ReportTools", () => ({
  readAnnotations: async () => ({ success: false, error: "这里用不到" }),
  recordLink: (_root: string, where: Record<string, string>) =>
    `rwb://${where.board}${where.card ? `#${where.card}` : ""}`,
}));
vi.mock("./ResearchFolder", () => ({ ResearchFolder: { toAbsolute: (path: string) => path } }));
vi.mock("./ResearchReport", async (original) => ({
  ...(await original<typeof import("./ResearchReport")>()),
  assertReportAiConfigured: async () => {
    if (!mocks.aiReady) throw new Error("researchReport.aiNotConfigured");
  },
  generateResearchReport: mocks.generated,
}));
vi.mock("./StageReview", async () => ({
  stageReviewAtom: (await import("jotai")).atom(null),
  recordFiles: {},
  boardSidecar: ({ project }: { project: { stage: unknown } }) => project.stage,
  leaveStageReview: mocks.left,
  // 定格：拍节点快照，手填的记录跟着封存（那一半在 StageReview.test.ts 里测）
  freezeNode: async (state: { type: string; note: string }, cards: unknown) => ({
    node: { type: state.type, title: "2026-11-21 组会", note: state.note },
    snapshot: await mocks.taken(state.note, cards),
  }),
}));

import { store } from "@/state";
import type { ResearchSidecar } from "./AiSidecarBuilder";
import type { ReportProgress } from "./ResearchReport";
import { collectStageMaterials, freezeAndReport, type StageReportInput, type StageReportIO } from "./StageReport";
import { stageReviewAtom, type ReviewItem } from "./StageReview";

const root = "/research/课题";
/** 只有文件头的 PNG：够认出宽高 */
function png() {
  const bytes = new Uint8Array(33);
  bytes.set([137, 80, 78, 71, 13, 10, 26, 10]);
  const view = new DataView(bytes.buffer);
  view.setUint32(8, 13);
  bytes.set([73, 72, 68, 82], 12);
  view.setUint32(16, 800);
  view.setUint32(20, 600);
  return bytes;
}

const sidecar = {
  cards: [
    { id: "c1", type: "TextNode", title: "B 方法的结果", text: "边界条件会炸", notes: "要换损失函数", sectionId: "s1" },
    { id: "c2", type: "TextNode", title: "对照实验", text: "A 方法没问题", notes: "", sectionId: "s1" },
    { id: "img", type: "ImageNode", title: "结果图", text: "", notes: "" },
    {
      id: "pdf",
      type: "FileCardNode",
      title: "摘录",
      text: "原文一段",
      notes: "",
      file: { path: "论文/main.pdf", page: 3 },
    },
    { id: "junk", type: "TextNode", title: "随手试的废卡", text: "不讲", notes: "" },
    { id: "repo", type: "UrlNode", title: "代码仓库", text: "", notes: "", url: "https://example.com/repo" },
    { id: "dot", type: "ConnectPoint", title: "", text: "", notes: "" },
  ],
  sections: [
    { id: "s1", title: "实验", children: ["c1", "c2", "junk"], notes: "这一组是本周做的" },
    { id: "s2", title: "只有一张要讲", children: ["img", "junk"], notes: "" },
  ],
  edges: [
    { id: "e1", type: "LineEdge", from: "c2", to: "c1", label: "对比" },
    { id: "e2", type: "LineEdge", from: "c1", to: "junk", label: "" },
  ],
} as unknown as ResearchSidecar;

const card = (id: string, more: Partial<ReviewItem> = {}): ReviewItem => ({ id, kind: "card", title: id, ...more });

function fakeIo(more: Partial<StageReportIO> = {}) {
  const shots: string[] = [];
  const io: StageReportIO = {
    readNote: async (path) => {
      if (path !== "笔记/想法.md") throw new Error("没有这篇");
      return "---\ntags: [想法]\n---\n今天想到的事";
    },
    annotations: async (place) =>
      "file" in place && place.file === "论文/main.pdf"
        ? [
            { page: 1, text: "上个节点之前划的", modified: "2026-11-10T10:00:00+08:00", link: "rwb://old" },
            {
              page: 3,
              text: "这周划的一句",
              comment: "和我们的假设一致",
              modified: "2026-11-16T10:00:00+08:00",
              link: "rwb://a1",
            },
            { page: 4, modified: "2026-11-17T10:00:00+08:00" },
            { page: 5, pageLabel: "v", text: "没记时间的", link: "rwb://a3" },
          ]
        : undefined,
    cardImage: async (id) => (id === "img" ? png() : undefined),
    sectionImage: async (id) => {
      shots.push(id);
      return png();
    },
    exists: async (path) => path !== "论文/已经删掉.pdf",
    ...more,
  };
  return { io, shots };
}

const input = (picked: ReviewItem[], more: Partial<StageReportInput> = {}): StageReportInput => ({
  root,
  board: "白板.prg",
  sidecar,
  title: "2026-11-21 组会",
  picked,
  note: " 这周主要试了 B 方法 ",
  boards: [],
  since: "2026-11-14T10:00:00+08:00",
  ...more,
});

/** 只有勾着的那些、没有别的卡片的白板 */
const bare = { cards: [], sections: [], edges: [] } as unknown as ResearchSidecar;

describe("turning what was ticked into numbered materials", () => {
  it("keeps the complete approved experiment in one S file and avoids capturing dropped or deferred images", async () => {
    const csv = "x,y\n" + "1,2\n".repeat(5000);
    const cardImage = vi.fn(async () => png());
    const { io, shots } = fakeIo({ cardImage });
    const result = await collectStageMaterials(
      input([card("s1"), card("img"), card("c1"), card("junk")], {
        extras: [
          { kind: "data", extension: "csv", label: "../data.csv", text: csv },
          { kind: "codex", label: "previous discussion", text: "Selected lines only" },
        ],
        dropped: ["junk"],
        imagePlan: [
          { id: "img", mode: "must", background: false, title: "result" },
          { id: "c1", mode: "reserve", background: false, title: "detail" },
        ],
      }),
      io,
    );
    expect(result.files).toEqual([
      { sourceId: "S1", filename: "S1.csv", text: csv },
      { sourceId: "S2", filename: "S2.txt", text: "Selected lines only" },
    ]);
    expect(JSON.stringify(result.evidence)).not.toContain("随手试的废卡");
    expect(shots).toEqual([]);
    expect(cardImage).toHaveBeenCalledExactlyOnceWith("img");
    expect(result.requiredImages).toEqual(["I1"]);
    expect(await result.reserve![0].load()).toMatchObject({ id: "I2", filename: "I2.png" });
    expect(cardImage).toHaveBeenLastCalledWith("c1");
  });
  it("accepts attachments without any whiteboard entries and rejects invalid data or unreadable required images", async () => {
    const { io } = fakeIo();
    const only = input([], {
      sidecar: bare,
      note: "",
      extras: [{ kind: "claude", label: "progress", text: "confirmed" }],
    });
    expect((await collectStageMaterials(only, io)).evidence).toHaveLength(1);
    await expect(
      collectStageMaterials({ ...only, extras: [{ kind: "data", extension: "json", text: "{", label: "data" }] }, io),
    ).rejects.toThrow("invalidExtra");
    await expect(
      collectStageMaterials(
        input([card("c1")], { imagePlan: [{ id: "c1", mode: "must", background: false, title: "lost" }] }),
        io,
      ),
    ).rejects.toThrow("assetUnavailable");
  });
  it("puts the user's words first, then the cards with their notes, group and links", async () => {
    const { io } = fakeIo();
    const { evidence } = await collectStageMaterials(
      input([card("c1", { mark: "problem", change: "edited", link: "rwb://c1" }), card("c2"), card("pdf")], {
        dropped: ["junk"],
      }),
      io,
    );
    expect(evidence.map(({ id, label }) => [id, label])).toEqual([
      ["S1", "这次想讲的"],
      ["S2", "【问题】B 方法的结果"],
      ["S3", "对照实验"],
      ["S4", "摘录"],
      ["S5", "卡片之间的连线"],
      ["S6", "分组「实验」"],
      // 白板上没勾的排在最后，整理时去掉的、什么都没有的连接点不放
      ["S7", "【白板】结果图"],
      ["S8", "【白板】代码仓库"],
    ]);
    expect(evidence[0]).toMatchObject({ text: "这周主要试了 B 方法", path: "阶段：2026-11-21 组会" });
    expect(evidence[0].link).toBeUndefined();
    expect(evidence[1]).toMatchObject({
      path: "白板.prg#c1",
      link: "rwb://c1",
      text: "（本阶段改过的）\n边界条件会炸\n备注：要换损失函数\n所在分组：实验",
    });
    expect(evidence[2].link).toBe("rwb://白板.prg#c2");
    expect(evidence[3].text).toBe("原文一段\n来源文件：论文/main.pdf 第 3 页");
    // 连线只写两头都要讲的；连到去掉的那张不写
    expect(evidence[4].text).toBe("对照实验 → B 方法的结果：对比");
    expect(evidence.map(({ text }) => text).join("\n")).not.toContain("不讲");
  });

  it("hands the rest of the board to the AI as background: cards, pictures, links and lines", async () => {
    const { io } = fakeIo();
    const { evidence, images } = await collectStageMaterials(input([card("c1")], { dropped: ["c2"] }), io);
    const byLabel = (label: string) => evidence.find((item) => item.label === label)!;
    expect(byLabel("【白板】代码仓库")).toMatchObject({
      path: "白板.prg#repo",
      text: "链接：https://example.com/repo",
      link: "rwb://白板.prg#repo",
    });
    expect(byLabel("【白板】结果图").text).toBe("白板上的一张图，内容见图片");
    expect(byLabel("【白板】分组「只有一张要讲」").text).toBe("这个分组里有：结果图、随手试的废卡");
    expect(images.find(({ sourceId }) => sourceId === byLabel("【白板】结果图").id)).toBeDefined();
    // 勾着的和没勾的之间的连线另放一条，排在最后
    expect(evidence.at(-1)).toMatchObject({ label: "【白板】别的连线", text: "B 方法的结果 → 随手试的废卡" });
    expect(evidence.some(({ label }) => label.includes("对照实验"))).toBe(false);
  });

  it("treats every card in the part the user named as something to present, changed or not", async () => {
    const { io } = fakeIo();
    // 用户点了 c1 连出去的那一支：c1、junk、img 和分组 s2；这段时间只改过 c1。这一片以外的当成去掉的
    const { evidence, images } = await collectStageMaterials(
      input([card("c1", { change: "edited" })], {
        focus: ["c1", "junk", "img", "s2"],
        dropped: ["c2", "pdf", "repo", "dot", "s1"],
      }),
      io,
    );
    expect(evidence.map(({ label }) => label)).toEqual([
      "这次想讲的",
      "B 方法的结果",
      // 这个分组在点名的那一片里：不标【白板】
      "分组「只有一张要讲」",
      // 没改过的两张也是要讲的，不标【白板】
      "结果图",
      "随手试的废卡",
      "这一片里的连线",
    ]);
    expect(evidence.at(-1)!.text).toBe("B 方法的结果 → 随手试的废卡");
    const picture = evidence.find(({ label }) => label === "结果图")!;
    expect(picture.text).toBe("白板上的一张图，内容见图片");
    expect(images.find(({ sourceId }) => sourceId === picture.id)).toBeDefined();

    // 点名的排在别的背景前面；没点名的照旧是背景
    const mixed = await collectStageMaterials(input([card("c1")], { focus: ["repo"] }), io);
    const labels = mixed.evidence.map(({ label }) => label);
    expect(labels.indexOf("代码仓库")).toBeLessThan(labels.indexOf("【白板】对照实验"));
    expect(labels).toContain("【白板】别的连线");
    expect(labels).not.toContain("这一片里的连线");
  });

  it("uses the original picture of image cards, and screenshots the groups with the most ticked cards first", async () => {
    const { io, shots } = fakeIo();
    const { evidence, images } = await collectStageMaterials(input([card("c1"), card("c2"), card("img")]), io);
    const group = evidence.find(({ label }) => label === "分组「实验」")!;
    expect(group).toMatchObject({
      path: "白板.prg#s1",
      link: "rwb://白板.prg#s1",
      text: "这个分组里这次要讲的：B 方法的结果、对照实验\n分组里还有：随手试的废卡\n备注：这一组是本周做的",
    });
    const picture = evidence.find(({ label }) => label === "结果图")!;
    const other = evidence.find(({ label }) => label === "分组「只有一张要讲」")!;
    expect(other.text).toBe("这个分组里这次要讲的：结果图\n分组里还有：随手试的废卡");
    expect(images.map(({ id, sourceId }) => [id, sourceId])).toEqual([
      ["I1", picture.id],
      ["I2", group.id],
      ["I3", other.id],
    ]);
    expect(shots).toEqual(["s1", "s2"]);

    // 去掉的卡片不算：剩一张的分组不截图
    const { io: again, shots: fewer } = fakeIo();
    await collectStageMaterials(input([card("c1"), card("c2"), card("img")], { dropped: ["junk"] }), again);
    expect(fewer).toEqual(["s1"]);
  });

  it("goes on without a screenshot that failed, and says so in the things to check", async () => {
    const { io } = fakeIo({
      sectionImage: async () => {
        throw new Error("截不了");
      },
    });
    const { images, warnings } = await collectStageMaterials(input([card("c1"), card("c2")], { dropped: ["img"] }), io);
    expect(images).toEqual([]);
    expect(warnings).toEqual(["分组「实验」的截图重试后仍未生成（图片导出失败），已保留文字材料。"]);
  });

  it("retries a restricted canvas with a smaller size and plain formulas, while keeping the image", async () => {
    const sectionImage = vi.fn().mockRejectedValueOnce({ name: "SecurityError" }).mockResolvedValueOnce(png());
    const { io } = fakeIo({ sectionImage });
    const { images, warnings } = await collectStageMaterials(input([card("c1"), card("c2")], { dropped: ["img"] }), io);
    expect(sectionImage.mock.calls).toEqual([
      ["s1", 1600, false],
      ["s1", 960, true],
    ]);
    expect(images).toHaveLength(1);
    expect(warnings).toEqual([expect.stringContaining("公式")]);
  });

  it("reports empty group images and does not retry after cancellation", async () => {
    const sectionImage = vi.fn().mockResolvedValueOnce(undefined).mockResolvedValueOnce(new Uint8Array());
    const { io } = fakeIo({ sectionImage });
    const sample = input([card("c1"), card("c2")], { dropped: ["img"] });
    const { images, warnings } = await collectStageMaterials(sample, io);
    expect(sectionImage).toHaveBeenCalledTimes(2);
    expect(images).toHaveLength(0);
    expect(warnings[0]).toContain("图片为空");
    const controller = new AbortController();
    sectionImage.mockClear().mockImplementationOnce(() => {
      controller.abort();
      return undefined;
    });
    await expect(collectStageMaterials(sample, io, controller.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(sectionImage).toHaveBeenCalledOnce();
  });

  it("adds other boards, the annotations made since the last node, and the notes that changed", async () => {
    const { io } = fakeIo();
    const { evidence, warnings } = await collectStageMaterials(
      input(
        [
          { id: "另一块.prg", kind: "board", title: "另一块", link: "rwb://另一块.prg" },
          { id: "论文/main.pdf", kind: "paper", title: "main.pdf", link: "rwb://paper" },
          { id: "library:作者2024/paper.pdf", kind: "paper", title: "paper.pdf" },
          { id: "笔记/想法.md", kind: "note", title: "想法.md" },
          { id: "笔记/已经 删掉(的).md", kind: "note", title: "已经 删掉(的).md" },
        ],
        {
          sidecar: bare,
          note: "",
          boards: [
            {
              board: "另一块.prg",
              counts: { added: 1, edited: 1, removed: 2 },
              added: [{ title: "新想法", text: "试试 C 方法", notes: "周四讨论" }],
              edited: [{ title: "", text: "" }],
              truncated: true,
            },
          ],
        },
      ),
      io,
    );
    expect(evidence.map(({ label, text, link }) => ({ label, text, link }))).toEqual([
      {
        label: "白板「另一块」",
        text: "本阶段变更：新加 1 张、改了 1 张、删了 2 张。\n新加的：\n- 新想法｜试试 C 方法｜备注：周四讨论\n改过的：\n- （没有文字）\n（卡片太多，只列了一部分）",
        link: "rwb://另一块.prg",
      },
      { label: "main.pdf · 第 3 页", text: "这周划的一句\n批注：和我们的假设一致", link: "rwb://a1" },
      { label: "main.pdf · 第 v 页", text: "没记时间的", link: "rwb://a3" },
      // 报告在 汇报/节点名/ 里，往上两级是项目文件夹；属性不当正文
      { label: "想法.md", text: "今天想到的事", link: "../../笔记/想法.md" },
    ]);
    expect(evidence[1].path).toBe("论文/main.pdf#page=3");
    expect(warnings).toEqual(["论文的批注读不出来，未纳入：paper.pdf", "笔记读不出来，未纳入：已经 删掉(的).md"]);
  });

  it("writes relative links that survive spaces and brackets in file names", async () => {
    const { io } = fakeIo({ readNote: async () => "正文" });
    const { evidence } = await collectStageMaterials(
      input([{ id: "笔记/第 1 周 (草稿).md", kind: "note", title: "第 1 周 (草稿).md" }], {
        sidecar: bare,
        note: "",
      }),
      io,
    );
    expect(evidence[0].link).toBe("../../笔记/第%201%20周%20%28草稿%29.md");
  });

  it("puts what the user noted by hand right after their own words, marked as theirs", async () => {
    const { io } = fakeIo();
    const noted = (
      id: string,
      title: string,
      kind: "task" | "note",
      more: Partial<NonNullable<ReviewItem["record"]>> & { text?: string } = {},
    ): ReviewItem => ({
      id: `record:${id}`,
      kind: "record",
      title,
      text: more.text ?? title,
      record: { kind, done: more.done ?? false, tags: more.tags ?? [], links: more.links ?? [] },
    });
    const { evidence, conflicts } = await collectStageMaterials(
      input([
        card("c1"),
        noted("1", "跑通了 B 方法", "task", { done: true, text: "在小数据上跑通了\n用的是新的损失" }),
        noted("2", "换损失函数再跑一遍", "task", { text: "换损失函数再跑一遍 #实验", tags: ["实验"] }),
        noted("3", "读完那篇综述", "task", { done: true }),
        noted("4", "组会意见：先不扩数据集", "note"),
      ]),
      io,
    );
    // 是任务还是备注、完成没有，写在标记里给 AI 看：没完成的不能写成做完了
    expect(evidence.slice(0, 6).map(({ id, label, byHand }) => [id, label, !!byHand])).toEqual([
      ["S1", "这次想讲的", false],
      ["S2", "【手记·任务·已完成】跑通了 B 方法", true],
      ["S3", "【手记·任务·未完成】换损失函数再跑一遍", true],
      ["S4", "【手记·任务·已完成】读完那篇综述", true],
      ["S5", "【手记·备注】组会意见：先不扩数据集", true],
      ["S6", "B 方法的结果", false],
    ]);
    expect(evidence[1]).toMatchObject({
      path: "进展记录/2026-11-21 组会.md",
      text: "在小数据上跑通了\n用的是新的损失",
      // 报告在 汇报/阶段名/ 里，点了回到封存的那份记录
      link: "../../进展记录/2026-11-21%20组会.md",
    });
    expect(evidence[2].text).toBe("换损失函数再跑一遍 #实验\n标签：实验");
    expect(evidence[3].text).toBe("读完那篇综述");
    expect(evidence[4].text).toBe("组会意见：先不扩数据集");
    expect(conflicts).toEqual([]);
  });

  it("for slides made without freezing, links the notes where they are, and keeps a past stretch's papers to it", async () => {
    const { io } = fakeIo();
    const { evidence } = await collectStageMaterials(
      input(
        [
          {
            id: "record:1",
            kind: "record",
            title: "搭好了数据管线",
            record: { kind: "task", done: true, tags: [], links: [], file: "进展记录/2026-11-14 组会.md" },
          },
          { id: "论文/main.pdf", kind: "paper", title: "main.pdf", link: "rwb://paper" },
        ],
        {
          sidecar: bare,
          note: "",
          recordsStay: true,
          since: "2026-11-01T00:00:00+08:00",
          until: "2026-11-15T00:00:00+08:00",
        },
      ),
      io,
    );
    expect(evidence.map(({ label, path, link }) => ({ label, path, link }))).toEqual([
      // 没定格，手记不会封存进「2026-11-21 组会」那份：还链到它现在在的那份
      {
        label: "【手记·任务·已完成】搭好了数据管线",
        path: "进展记录/2026-11-14 组会.md",
        link: "../../进展记录/2026-11-14%20组会.md",
      },
      // 11-16 才划的那句在这段时间以后，不算
      { label: "main.pdf · 第 1 页", path: "论文/main.pdf#page=1", link: "rwb://old" },
      { label: "main.pdf · 第 v 页", path: "论文/main.pdf#page=5", link: "rwb://a3" },
    ]);
  });

  it("finds by itself the notes whose linked card or file is gone", async () => {
    const { io } = fakeIo();
    const { evidence, conflicts } = await collectStageMaterials(
      input(
        [
          {
            id: "record:1",
            kind: "record",
            title: "对比了两种方法",
            record: {
              kind: "task",
              done: true,
              tags: [],
              links: [
                { label: "结果卡片", href: "../白板.prg#node=c1" },
                { label: "删掉的卡片", href: "../白板.prg#node=gone" },
                { label: "综述", href: "../论文/main.pdf#page=3" },
                { label: "旧论文", href: "../论文/已经删掉.pdf" },
                { label: "别的白板上的卡片", href: "../另一块.prg#node=x" },
                { label: "外面的网页", href: "https://example.com" },
              ],
            },
          },
        ],
        { note: "" },
      ),
      io,
    );
    expect(evidence[0].text).toBe(
      "对比了两种方法\n关联：结果卡片、删掉的卡片、综述、旧论文、别的白板上的卡片、外面的网页",
    );
    expect(conflicts).toEqual([
      { text: "手记「对比了两种方法」关联的卡片「删掉的卡片」已经不在白板上了", sourceIds: ["S1"] },
      { text: "手记「对比了两种方法」关联的文件找不到了：论文/已经删掉.pdf", sourceIds: ["S1"] },
    ]);
  });

  it("has nothing to write about when neither what was ticked nor the board has any text", async () => {
    const { io } = fakeIo();
    await expect(collectStageMaterials(input([], { sidecar: bare, note: "  " }), io)).rejects.toThrow(
      "researchReport.noMaterials",
    );
  });
});

describe("freezing and starting the report", () => {
  const cards = [card("c1", { title: "B 方法的结果" }), card("junk", { title: "随手试的废卡" })];
  const board = {
    stage: sidecar,
    uri: { fsPath: `${root}/白板.prg` },
    attachments: new Map<string, Blob>(),
    stageManager: { getEntities: () => [] },
  };
  const reviewing = (more: Record<string, unknown> = {}) =>
    store.set(
      stageReviewAtom as never,
      {
        project: board,
        root,
        board: "白板.prg",
        type: "meeting",
        base: { name: "2026-11-14 1000", manifest: { at: "2026-11-14T10:00:00+08:00" } },
        note: "这周主要试了 B 方法",
        dropped: new Set(["junk"]),
        others: [],
        records: [],
        boards: [],
        marks: {},
        ...more,
      } as never,
    );

  beforeEach(() => {
    vi.clearAllMocks();
    mocks.busy = false;
    mocks.aiReady = true;
    mocks.notes.clear();
    mocks.taken.mockResolvedValue({ name: "2026-11-21 1030" });
  });

  it("does not freeze anything when the report could not be written anyway", async () => {
    reviewing();
    mocks.busy = true;
    await expect(freezeAndReport(cards)).rejects.toThrow("researchReport.busy");
    mocks.busy = false;
    mocks.aiReady = false;
    await expect(freezeAndReport(cards)).rejects.toThrow("researchReport.aiNotConfigured");
    mocks.aiReady = true;
    reviewing({ note: " ", dropped: new Set(["c1", "junk"]) });
    await expect(freezeAndReport(cards)).rejects.toThrow("researchReport.nothingPicked");
    expect(mocks.taken).not.toHaveBeenCalled();
    expect(mocks.left).not.toHaveBeenCalled();
    expect(mocks.started).not.toHaveBeenCalled();
  });

  it("freezes the node, leaves the review, and writes the report in the background from what was ticked", async () => {
    reviewing();
    await freezeAndReport(cards);
    expect(mocks.flushed).toHaveBeenCalled();
    expect(mocks.taken).toHaveBeenCalledWith("这周主要试了 B 方法", cards);
    expect(mocks.left).toHaveBeenCalledOnce();
    const [task] = mocks.started.mock.calls[0];
    expect(task).toMatchObject({ root, title: "2026-11-21 组会", model: { backend: "api", model: "stage-test" } });

    const result = { markdownPath: `${root}/汇报/2026-11-21 组会/报告.md` };
    mocks.generated.mockResolvedValue(result);
    const stages: string[] = [];
    expect(await task.run(new AbortController().signal, ({ stage }: { stage: string }) => stages.push(stage))).toBe(
      result,
    );
    expect(stages[0]).toBe("collecting");
    expect(stages.every((stage) => stage === "collecting")).toBe(true);
    const [request, materials] = mocks.generated.mock.calls[0];
    expect(request).toMatchObject({
      model: { backend: "api", model: "stage-test" },
      strategy: "auto",
      root,
      skip: ["随手试的废卡"],
      meta: {
        title: "2026-11-21 组会",
        type: "组会",
        project: "课题",
        since: "2026-11-14T10:00:00+08:00",
        snapshot: "2026-11-21 1030",
      },
    });
    // 勾着的在前，白板上的其余内容当背景跟在后面；整理时去掉的那张不交给 AI
    expect(materials.evidence.map(({ label }: { label: string }) => label)).toEqual([
      "这次想讲的",
      "B 方法的结果",
      "分组「实验」",
      "【白板】对照实验",
      "【白板】结果图",
      "【白板】摘录",
      "【白板】代码仓库",
      "【白板】别的连线",
    ]);

    // 生成好了：活动记录里记一行
    task.onDone(result);
    expect(mocks.summaryNoted).toHaveBeenCalledWith(
      root,
      result.markdownPath,
      expect.objectContaining({ since: "2026-11-14T10:00:00+08:00", snapshot: "2026-11-21 1030" }),
    );
  });

  it("lets the user inspect exactly the prepared evidence and abort without sending it", async () => {
    reviewing();
    await freezeAndReport(cards, "template", true);
    const [task] = mocks.started.mock.calls[0];
    let last: ReportProgress | undefined;
    const controller = new AbortController();
    const running = task.run(controller.signal, (event: ReportProgress) => {
      last = event;
    });
    await vi.waitFor(() => expect(last?.review).toBeDefined());
    expect(last?.summary?.entries).toHaveLength(8);
    expect(last?.summary?.background).toBe(5);
    expect(last?.review?.excludedTitles).toEqual(["随手试的废卡"]);
    expect(mocks.generated).not.toHaveBeenCalled();
    controller.abort();
    await expect(running).rejects.toMatchObject({ name: "AbortError" });
    last?.review?.send();
    expect(mocks.generated).not.toHaveBeenCalled();
  });

  it("sends the reviewed payload once, without recollecting the board", async () => {
    reviewing();
    await freezeAndReport(cards, "guided", true);
    const [task] = mocks.started.mock.calls[0];
    let reviewed;
    await task.run(new AbortController().signal, (event: ReportProgress) => {
      if (event.review) {
        reviewed = event.review.materials;
        event.review.send();
        event.review.send();
      }
    });
    expect(mocks.generated).toHaveBeenCalledOnce();
    expect(mocks.generated.mock.calls[0][1]).toBe(reviewed);
  });

  it("puts a picture in the report the way it was turned on the board when the report was started", async () => {
    const stored = new Blob([png()], { type: "image/png" });
    const turnedBytes = new Uint8Array([...png(), 90]);
    mocks.turnedPicture.mockResolvedValue(new Blob([turnedBytes], { type: "image/png" }));
    const picture = { uuid: "c1", attachmentId: "a1", rotation: 90 };
    // PDF 文件卡片上挂的是第一页的缩略图，不当图交出去
    const paper = { uuid: "pdf", attachmentId: "a2", fileKind: "pdf", pdfPage: 0 };
    reviewing({
      project: {
        ...board,
        attachments: new Map([
          ["a1", stored],
          ["a2", stored],
        ]),
        stageManager: { getEntities: () => [picture, paper] },
      },
    });
    await freezeAndReport(cards);
    picture.rotation = 180;
    const [task] = mocks.started.mock.calls[0];
    await task.run(new AbortController().signal, () => {});
    expect(mocks.turnedPicture).toHaveBeenCalledExactlyOnceWith(stored, 90);
    const [, materials] = mocks.generated.mock.calls[0];
    expect(materials.images.map(({ bytes }: { bytes: Uint8Array }) => [...bytes])).toEqual([[...turnedBytes]]);
  });
});
