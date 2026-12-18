import { createDefaultMetadata } from "@/types/metadata";
import { encode } from "@msgpack/msgpack";
import { Uint8ArrayReader, Uint8ArrayWriter, ZipWriter } from "@zip.js/zip.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const disk = new Map<string, Uint8Array | string>();
  const inside = (path: string) =>
    [...disk.keys()].filter((file) => file.startsWith(`${path}/`)).map((file) => file.slice(path.length + 1));
  const names = (path: string) => [...new Set(inside(path).map((rest) => rest.split("/")[0]))];
  const isFolder = (path: string, name: string) => inside(path).some((rest) => rest.startsWith(`${name}/`));
  return {
    root: "/research/课题",
    disk,
    read: async (path: string) => {
      const content = disk.get(path);
      return typeof content === "string" ? new TextEncoder().encode(content) : content;
    },
    folders: async (path: string) => names(path).filter((name) => isFolder(path, name)),
    exists: async (path: string) => disk.has(path) || inside(path).length > 0,
    readDir: async (path: string) =>
      names(path).map((name) => ({ name, isFile: !isFolder(path, name), isDirectory: isFolder(path, name) })),
    flushed: vi.fn(async () => {}),
    taken: vi.fn(),
    draft: vi.fn(),
    shown: vi.fn(),
    hidden: vi.fn(),
    droppedSet: vi.fn(),
    sealed: vi.fn(async (): Promise<unknown> => undefined),
    // 白板现在和快照里的比：简化成按编号和文字比
    compareBoards: (before: { cards: Card[] } | undefined, after: { cards: Card[] }) => {
      const old = new Map((before?.cards ?? []).map((card) => [card.id, card.text]));
      return {
        added: new Set(after.cards.filter((card) => !old.has(card.id)).map((card) => card.id)),
        edited: new Set(
          after.cards.filter((card) => old.has(card.id) && old.get(card.id) !== card.text).map((card) => card.id),
        ),
        removed: [],
        same: new Set(),
      };
    },
    sidecarItems: (json: { cards: Card[] }) =>
      Object.fromEntries(json.cards.map((card) => [card.id, { title: card.title, text: card.text }])),
  };
});
type Card = { id: string; title: string; text?: string };
vi.mock("@/state", async () => ({ store: (await import("jotai")).createStore() }));
vi.mock("@graphif/serializer", () => ({ serialize: (stage: unknown) => stage }));
vi.mock("@tauri-apps/plugin-fs", () => ({ exists: mocks.exists, readDir: mocks.readDir }));
vi.mock("./ActivityLog", () => ({
  ACTIVITY_MARKS: ["progress", "problem", "idea"],
  flushActivityLog: mocks.flushed,
  sidecarItems: mocks.sidecarItems,
}));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => mocks.root,
    ensureRootRegistered: async () => {},
    isInside: (path: string, root: string) => !!root && path.startsWith(`${root}/`),
    toRelative: (path: string, root: string) => path.slice(root.length + 1),
  },
}));
// 手填的记录：解析和预览用真的；读文件从上面的假磁盘读，封存（要写文件）换成假的
vi.mock("./NodeRecord", async (original) => {
  const actual = await original<typeof import("./NodeRecord")>();
  return {
    ...actual,
    sealNodeRecord: mocks.sealed,
    loadNodeRecord: async (root: string, name: string = actual.CURRENT_RECORD) => {
      const path = actual.recordPath(name);
      const markdown = mocks.disk.get(`${root}/${path}`);
      return typeof markdown === "string" ? actual.parseNodeRecord({ name, path, markdown, revision: "" }) : null;
    },
  };
});
vi.mock("./Snapshot", () => ({
  snapshotFiles: { read: mocks.read, folders: mocks.folders, exists: mocks.exists, write: async () => {} },
  takeNode: mocks.taken,
  takeSnapshot: mocks.draft,
  nodeTitle: (type: string) => `今天 ${type}`,
}));
vi.mock("./SnapshotDiff", () => ({
  showSinceLast: mocks.shown,
  hideSinceLast: mocks.hidden,
  setSinceLastDropped: mocks.droppedSet,
  compareBoards: mocks.compareBoards,
}));

import { store } from "@/state";
import { buildAiSidecar } from "./AiSidecarBuilder";
import { listSnapshots, localTime } from "./ProjectRecord";
import {
  boardItems,
  cardItems,
  dropSelected,
  enterStageReview,
  freezeStageReview,
  leaveStageReview,
  logItems,
  onlySelected,
  readStageReview,
  recordFiles,
  recordItems,
  refreshReviewRecords,
  reviewCards,
  setReviewDropped,
  setReviewNote,
  stageReviewAtom,
} from "./StageReview";

const root = "/research/课题";
const text = (uuid: string, value: string) => ({
  _: "TextNode",
  uuid,
  text: value,
  collisionBox: { _: "CollisionBox", shapes: [] },
});
const sidecar = (stage: unknown[], file = "白板.prg") =>
  buildAiSidecar({ serializedStage: stage, workspaceFile: `${root}/${file}`, researchRoot: root }).json;

/** 一个真的白板文件 */
async function prg(cards: unknown[]): Promise<Uint8Array> {
  const output = new Uint8ArrayWriter();
  const writer = new ZipWriter(output, { level: 0 });
  await writer.add("stage.msgpack", new Uint8ArrayReader(encode(cards)));
  await writer.add("tags.msgpack", new Uint8ArrayReader(encode([])));
  await writer.add("metadata.msgpack", new Uint8ArrayReader(encode(createDefaultMetadata())));
  await writer.close();
  return output.getData();
}

/** 往盘上放一份快照。boards：白板文件 → 当时的卡片；more 是清单里另外要写的 */
function putSnapshot(name: string, at: string, boards: Record<string, unknown[]>, more: object = {}) {
  const folder = `${root}/.workbench/快照/${name}`;
  mocks.disk.set(
    `${folder}/清单.json`,
    JSON.stringify({
      v: 1,
      at,
      reason: "manual",
      project: "课题",
      boards: Object.keys(boards).map((file) => ({ file, cards: 0, sections: 0, edges: 0, images: {} })),
      ...more,
    }),
  );
  for (const [file, stage] of Object.entries(boards)) {
    mocks.disk.set(`${folder}/${file.replace(/\.prg$/, "")}.ai.json`, JSON.stringify(sidecar(stage, file)));
  }
}

const line = (at: string, kind: string, where: object, more?: object) =>
  JSON.stringify({ at, project: "课题", kind, where, title: "", ...(more && { more }) });
const day = (date: number, hour = 10) => localTime(new Date(2026, 10, date, hour));
const meeting = (title: string, more: object = {}) => ({ reason: "node", node: { type: "meeting", title, ...more } });

function fakeBoard(stage: unknown[], path = `${root}/白板.prg`) {
  return { uri: { scheme: "file", fsPath: path }, stage, loop: vi.fn() };
}

beforeEach(() => {
  mocks.root = root;
  mocks.disk.clear();
  store.set(stageReviewAtom, null);
  mocks.sealed.mockReset();
  mocks.sealed.mockResolvedValue(undefined);
  for (const mock of [mocks.flushed, mocks.taken, mocks.shown, mocks.hidden, mocks.droppedSet]) {
    mock.mockClear();
  }
});

describe("what gets listed", () => {
  it("lists new, edited and marked cards of this board, marked ones first", () => {
    const items = {
      old: { f: "1", title: "没动过", text: "" },
      fresh: { f: "2", title: "新想法", text: "试试 B 方法" },
      changed: { f: "3", title: "改过的结论", text: "" },
      flagged: { f: "4", title: "标成问题的旧卡片", text: "" },
      win: { f: "5", title: "标成进展的新卡片", text: "" },
    };
    const diff = { added: new Set(["fresh", "win"]), edited: new Set(["changed"]) };
    const listed = cardItems(root, "白板.prg", diff, items, { flagged: "problem", win: "progress", gone: "idea" });
    expect(listed.map(({ id, change, mark }) => [id, change, mark])).toEqual([
      ["win", "added", "progress"],
      // 只是标记过、内容没变的也列出来
      ["flagged", undefined, "problem"],
      ["fresh", "added", undefined],
      ["changed", "edited", undefined],
    ]);
    expect(listed[2]).toEqual({
      id: "fresh",
      kind: "card",
      title: "新想法",
      text: "试试 B 方法",
      change: "added",
      link: "rwb://open?project=课题&path=白板.prg&target=fresh",
    });
  });

  it("gives each other board with changes one line, and leaves out this board, deleted and unreadable ones", () => {
    const listed = boardItems(root, "白板.prg", [
      { board: "白板.prg", counts: { added: 3, edited: 0, removed: 0 } },
      { board: "子文件夹/第二块.prg", counts: { added: 1, edited: 2, removed: 0 } },
      { board: "没动.prg", counts: { added: 0, edited: 0, removed: 0 } },
      { board: "删了.prg", status: "gone", counts: { added: 0, edited: 0, removed: 4 } },
      { board: "坏的.prg", unreadable: true },
    ]);
    expect(listed).toEqual([
      {
        id: "子文件夹/第二块.prg",
        kind: "board",
        title: "第二块",
        counts: { added: 1, edited: 2, removed: 0 },
        link: "rwb://open?project=课题&path=子文件夹/第二块.prg",
      },
    ]);
  });

  it("merges the activity log into one line per paper and per note, and reads the marks", () => {
    const paper = { file: "论文/main.pdf" };
    const { papers, notes, marks } = logItems(root, [
      { kind: "annotation.add", where: { ...paper, page: 3, annotation: "A1" } },
      { kind: "annotation.add", where: { ...paper, page: 4, annotation: "A2" } },
      // 同一条批注又改了一次：还是一条
      { kind: "annotation.edit", where: { ...paper, page: 4, annotation: "A2" } },
      { kind: "excerpt.send", where: { board: "白板.prg", card: "c1", ...paper, page: 3, annotation: "A1" } },
      // 加了又删的不算；一条都没剩下的论文不列
      { kind: "annotation.add", where: { library: "Kim2025/paper.pdf", page: 1, annotation: "B1" } },
      { kind: "annotation.delete", where: { library: "Kim2025/paper.pdf", page: 1, annotation: "B1" } },
      { kind: "annotation.add", where: { library: "Bastek2024/paper.pdf", page: 5, annotation: "B7" } },
      { kind: "note.save", where: { file: "笔记/想法.md" } },
      { kind: "note.save", where: { file: "笔记/想法.md" } },
      // 程序生成的报告、手填的进展记录、项目外的笔记不算这段时间写的笔记
      { kind: "note.save", where: { file: "汇报/2026-11-21 组会/报告.md" } },
      { kind: "note.save", where: { file: "进展记录/进行中.md" } },
      { kind: "note.save", where: { file: "/Users/someone/我的进展/2026-11-14 阶段小结.md" } },
      // 后标的算数；认不出的标记不要
      { kind: "mark", where: { board: "白板.prg", card: "c1" }, more: { mark: "problem" } },
      { kind: "mark", where: { board: "白板.prg", card: "c1" }, more: { mark: "progress" } },
      { kind: "mark", where: { board: "白板.prg", card: "c2" }, more: { mark: "别的" } },
      { kind: "card.add", where: { board: "白板.prg", card: "c3" } },
    ]);
    expect(papers).toEqual([
      {
        id: "论文/main.pdf",
        kind: "paper",
        title: "main.pdf",
        counts: { annotations: 2, excerpts: 1 },
        link: "rwb://open?project=课题&path=论文/main.pdf",
      },
      {
        id: "library:Bastek2024/paper.pdf",
        kind: "paper",
        title: "paper.pdf",
        counts: { annotations: 1, excerpts: 0 },
        link: "rwb://open?library=1&path=Bastek2024/paper.pdf",
      },
    ]);
    expect(notes).toEqual([
      { id: "笔记/想法.md", kind: "note", title: "想法.md", link: "rwb://open?project=课题&path=笔记/想法.md" },
    ]);
    expect(marks).toEqual({ c1: "progress" });
  });

  it("keeps only the selected cards, or drops them, without touching the other lines", () => {
    const cards = ["a", "b", "c"].map((id) => ({ id, kind: "card" as const, title: id }));
    const dropped = new Set(["a", "笔记/想法.md"]);
    expect([...onlySelected(cards, new Set(["a", "b", "不在清单里的卡片"]), dropped)].sort()).toEqual([
      "c",
      "笔记/想法.md",
    ]);
    expect([...dropSelected(cards, new Set(["b", "不在清单里的卡片"]), dropped)].sort()).toEqual([
      "a",
      "b",
      "笔记/想法.md",
    ]);
  });
});

describe("reviewing a board", () => {
  const lastWeek = [text("old", "没动过"), text("c1", "原来的话")];
  const now = [text("old", "没动过"), text("c1", "改过的话"), text("junk", "随手试的废卡")];

  async function oneWeekOfWork() {
    putSnapshot("2026-11-07 1000", day(7), { "白板.prg": [] }, { reason: "auto" });
    putSnapshot(
      "2026-11-14 1000",
      day(14),
      { "白板.prg": lastWeek, "另一块.prg": [] },
      meeting("2026-11-14 组会", { since: "2026-11-07 1000" }),
    );
    mocks.disk.set(`${root}/白板.prg`, "盘上的旧文件，开着的白板不该去读它");
    mocks.disk.set(`${root}/另一块.prg`, await prg([text("t1", "另一块白板上新加的")]));
    mocks.disk.set(
      `${root}/.workbench/活动记录.jsonl`,
      [
        // 上个节点之前的事不算
        line(day(13), "annotation.add", { file: "论文/旧的.pdf", page: 1, annotation: "Z1" }),
        line(day(15), "annotation.add", { file: "论文/main.pdf", page: 3, annotation: "A1" }),
        line(day(16), "note.save", { file: "笔记/想法.md" }),
        line(day(17), "mark", { board: "白板.prg", card: "c1" }, { mark: "progress" }),
      ].join("\n") + "\n",
    );
  }

  it("compares with the last node and lists what happened elsewhere since then", async () => {
    await oneWeekOfWork();
    const board = fakeBoard(now);
    await enterStageReview(board as never);

    expect(mocks.flushed).toHaveBeenCalled();
    const state = store.get(stageReviewAtom)!;
    expect(state).toMatchObject({ board: "白板.prg", type: "meeting", note: "", marks: { c1: "progress" } });
    expect(state.base!.name).toBe("2026-11-14 1000");
    expect(state.others.map(({ id, kind, counts }) => ({ id, kind, counts }))).toEqual([
      { id: "另一块.prg", kind: "board", counts: { added: 1, edited: 0, removed: 0 } },
      { id: "论文/main.pdf", kind: "paper", counts: { annotations: 1, excerpts: 0 } },
      { id: "笔记/想法.md", kind: "note", counts: undefined },
    ]);
    // 画布换成题板的画法：和那个节点里这块白板的样子比，标记过的卡片亮着
    const [shownBoard, shownName, shownBase, marks] = mocks.shown.mock.calls[0];
    expect(shownBoard).toBe(board);
    expect(shownName).toBe("2026-11-14 1000");
    expect(shownBase.cards.map((card: { id: string; text: string }) => [card.id, card.text])).toEqual([
      ["old", "没动过"],
      ["c1", "原来的话"],
    ]);
    expect(marks).toEqual({ dropped: new Set(), lit: new Set(["c1"]) });
    expect(board.loop).toHaveBeenCalled();
  });

  it("works out the same review without touching the canvas, so an agent can make slides from it", async () => {
    await oneWeekOfWork();
    const board = fakeBoard(now);
    const { state, baseBoard } = await readStageReview(board as never, "meeting", "这周重点讲 B 方法");

    expect(store.get(stageReviewAtom)).toBeNull();
    expect(mocks.shown).not.toHaveBeenCalled();
    expect(board.loop).not.toHaveBeenCalled();
    expect(state).toMatchObject({ board: "白板.prg", note: "这周重点讲 B 方法", marks: { c1: "progress" } });
    expect(state.base!.name).toBe("2026-11-14 1000");
    expect(baseBoard!.cards.map(({ id }) => id)).toEqual(["old", "c1"]);
    // 托盘里会列的那些：改过的、新加的、标记过的，标记过的在前；没动过的不列
    expect(reviewCards(state, baseBoard).map(({ id, change, mark }) => ({ id, change, mark }))).toEqual([
      { id: "c1", change: "edited", mark: "progress" },
      { id: "junk", change: "added", mark: undefined },
    ]);
  });

  it("reads a stretch the user names: from an older snapshot up to now, with the notes sealed on the way", async () => {
    await oneWeekOfWork();
    mocks.disk.set(
      `${root}/进展记录/2026-11-14 组会.md`,
      "# 进展记录 · 2026-11-14 组会\n\n## 任务\n\n- [x] 搭好了数据管线\n",
    );
    mocks.disk.set(`${root}/进展记录/进行中.md`, "# 进展记录 · 进行中\n\n## 任务\n\n- [ ] 换损失函数再跑一遍\n");
    const snapshots = await listSnapshots(recordFiles, root);
    const from = snapshots.find(({ name }) => name === "2026-11-07 1000")!;
    const board = fakeBoard(now);
    const { state, baseBoard } = await readStageReview(board as never, "meeting", undefined, { from });

    expect(state.project).toBe(board);
    expect(state.base!.name).toBe("2026-11-07 1000");
    // 从那时算起：那时白板是空的，卡片都是新加的；那之后的论文都算
    expect(reviewCards(state, baseBoard).map(({ id }) => id)).toEqual(["c1", "old", "junk"]);
    expect(state.others.map(({ id }) => id)).toEqual(["另一块.prg", "论文/旧的.pdf", "论文/main.pdf", "笔记/想法.md"]);
    // 中间那次定格封存的手记，加上之后还在记的
    expect(state.records.map(({ title, record }) => [title, record!.file])).toEqual([
      ["搭好了数据管线", "进展记录/2026-11-14 组会.md"],
      ["换损失函数再跑一遍", "进展记录/进行中.md"],
    ]);
  });

  it("reads a past stretch from the board that freeze kept, and only what happened up to then", async () => {
    await oneWeekOfWork();
    putSnapshot(
      "2026-11-14 1000",
      day(14),
      { "白板.prg": lastWeek, "另一块.prg": [] },
      meeting("2026-11-14 组会", { since: "2026-11-07 1000", note: "那周敲的话", dropped: ["old"] }),
    );
    mocks.disk.set(
      `${root}/进展记录/2026-11-14 组会.md`,
      "# 进展记录 · 2026-11-14 组会\n\n## 任务\n\n- [x] 搭好了数据管线\n",
    );
    mocks.disk.set(`${root}/进展记录/进行中.md`, "# 进展记录 · 进行中\n\n## 任务\n\n- [ ] 那之后才记的\n");
    const snapshots = await listSnapshots(recordFiles, root);
    const node = snapshots.find(({ name }) => name === "2026-11-14 1000")!;
    // 从快照里读出来的那块白板：没有自己的路径
    const kept = { uri: { scheme: "draft", fsPath: "lookback-1" }, stage: lastWeek };
    const live = fakeBoard(now);
    const { state, baseBoard } = await readStageReview(live as never, "meeting", undefined, {
      to: { snapshot: node, board: kept as never },
    });

    expect(state.project).toBe(kept);
    // 没说从哪算起：和那个节点当初比的那份比
    expect(state.base!.name).toBe("2026-11-07 1000");
    expect(state).toMatchObject({ board: "白板.prg", note: "那周敲的话", marks: {} });
    expect([...state.dropped]).toEqual(["old"]);
    expect(reviewCards(state, baseBoard).map(({ id, change }) => [id, change])).toEqual([
      ["old", "added"],
      ["c1", "added"],
    ]);
    // 那个节点以后的批注、笔记、标记都不算
    expect(state.others.map(({ id }) => id)).toEqual(["论文/旧的.pdf"]);
    expect(state.records.map(({ title }) => title)).toEqual(["搭好了数据管线"]);
    expect(live.loop).not.toHaveBeenCalled();
  });

  it("keeps records open when saving another draft", async () => {
    await oneWeekOfWork();
    await enterStageReview(fakeBoard(now) as never);
    setReviewNote("保留修改");
    await freezeStageReview([], false);
    expect(mocks.draft).toHaveBeenCalledWith("manual", {
      node: expect.objectContaining({ since: "2026-11-14 1000", note: "保留修改", board: "白板.prg" }),
    });
    expect(mocks.taken).not.toHaveBeenCalled();
    expect(mocks.sealed).not.toHaveBeenCalled();
  });

  it("restores only the draft for this board and stops restoring it after finishing", async () => {
    await oneWeekOfWork();
    const review = {
      board: "白板.prg",
      type: "meeting",
      title: "今天 meeting",
      since: "2026-11-14 1000",
      note: "草稿",
      dropped: ["junk"],
    };
    putSnapshot("2026-11-16 1000", day(16), {}, { review });
    putSnapshot("2026-11-17 1000", day(17), {}, { review: { ...review, board: "另一块.prg", note: "别的草稿" } });
    const board = fakeBoard(now) as never;
    await enterStageReview(board);
    expect(store.get(stageReviewAtom)).toMatchObject({ note: "草稿", dropped: new Set(["junk"]) });
    putSnapshot("2026-11-18 1000", day(18), {}, meeting("今天 meeting", { finished: true }));
    await enterStageReview(board);
    expect(store.get(stageReviewAtom)).toMatchObject({
      note: "",
      dropped: new Set(),
      base: { name: "2026-11-18 1000" },
    });
  });

  it("freezes a node with what was kept, what was dropped and the user's words, then leaves", async () => {
    await oneWeekOfWork();
    const board = fakeBoard(now);
    await enterStageReview(board as never);
    setReviewNote("这周主要试了 B 方法");
    setReviewDropped(new Set(["junk", "笔记/想法.md"]));
    expect(mocks.droppedSet).toHaveBeenCalledWith(board, new Set(["junk", "笔记/想法.md"]));

    const cards = ["c1", "junk"].map((id) => ({ id, kind: "card" as const, title: id }));
    const frozen = { name: "2026-11-21 1000", manifest: { node: { title: "今天 meeting" } } };
    mocks.taken.mockResolvedValue(frozen);
    expect(await freezeStageReview(cards)).toBe(frozen);
    expect(mocks.taken).toHaveBeenCalledWith({
      finished: true,
      since: "2026-11-14 1000",
      type: "meeting",
      title: "今天 meeting",
      note: "这周主要试了 B 方法",
      picked: ["c1", "另一块.prg", "论文/main.pdf"],
      dropped: ["junk", "笔记/想法.md"],
    });
    // 手填的记录跟着封存进这个节点
    expect(mocks.sealed).toHaveBeenCalledWith(root, "今天 meeting");
    expect(mocks.hidden).toHaveBeenCalledWith(board);
    expect(store.get(stageReviewAtom)).toBeNull();
    // 已经退出了：再定格、再退出都不做事
    expect(await freezeStageReview(cards)).toBeUndefined();
    leaveStageReview();
    expect(mocks.taken).toHaveBeenCalledOnce();
    expect(mocks.hidden).toHaveBeenCalledOnce();
  });

  it("says so, and stays in the review, when the node is frozen but the hand-written record could not be sealed", async () => {
    await oneWeekOfWork();
    await enterStageReview(fakeBoard(now) as never);
    mocks.taken.mockResolvedValue({ name: "2026-11-21 1000", manifest: { node: { title: "今天 meeting" } } });
    const busy = new Error("nodeRecord.documentBusy");
    mocks.sealed.mockRejectedValueOnce(busy);
    const failed = await freezeStageReview([]).catch((error: unknown) => error);
    expect(failed).toMatchObject({ message: "nodeRecord.sealFailed", cause: busy });
    expect(mocks.taken).toHaveBeenCalledOnce();
    // 还在整理里：处理好以后再按一次定格，算同一个节点，记录会补上
    expect(store.get(stageReviewAtom)).not.toBeNull();
    await freezeStageReview([]);
    expect(mocks.sealed).toHaveBeenCalledTimes(2);
    expect(store.get(stageReviewAtom)).toBeNull();
  });

  it("keeps what the other boards' comparison found, for the report to use as material", async () => {
    await oneWeekOfWork();
    await enterStageReview(fakeBoard(now) as never);
    const other = store.get(stageReviewAtom)!.boards.find(({ board }) => board === "另一块.prg")!;
    expect(other.counts).toMatchObject({ added: 1, edited: 0, removed: 0 });
    expect(other.added!.map(({ text }) => text)).toEqual(["另一块白板上新加的"]);
  });

  it("lists what the user noted by hand: the open record plus what today's node has already sealed", async () => {
    await oneWeekOfWork();
    const sealedThisMorning =
      "# 进展记录 · 今天 meeting\n\n## 任务\n\n- [x] 跑通了 B 方法\n- [ ] 换损失函数再跑一遍\n\n## 备注\n";
    const sinceThen =
      "# 进展记录 · 进行中\n\n## 任务\n\n- [x] 下午又跑了一组对照\n- [ ] 换损失函数再跑一遍\n- [ ] 换损失函数再跑一遍\n\n## 备注\n";
    mocks.disk.set(`${root}/进展记录/今天 meeting.md`, sealedThisMorning);
    mocks.disk.set(`${root}/进展记录/进行中.md`, sinceThen);
    await enterStageReview(fakeBoard(now) as never);
    const { records } = store.get(stageReviewAtom)!;
    // 就是这次定格以后封存的那份里会有的：上午封存的，加上下午新记的；带过来的那条不重复
    expect(
      records.map(({ kind, title, record }) => `${kind} ${record!.kind} ${record!.done ? "✓" : "·"} ${title}`),
    ).toEqual(["record task ✓ 跑通了 B 方法", "record task · 换损失函数再跑一遍", "record task ✓ 下午又跑了一组对照"]);
    expect(records.every(({ id, link }) => id.startsWith("record:") && link?.includes("进展记录/今天"))).toBe(true);

    // 去掉一条不讲：和卡片一样记进节点，下次进来还认得
    setReviewDropped(new Set([records[0].id]));
    mocks.taken.mockResolvedValue({ name: "2026-11-21 1000", manifest: { node: { title: "今天 meeting" } } });
    await freezeStageReview([]);
    const node = mocks.taken.mock.calls[0][0];
    expect(node.dropped).toEqual([records[0].id]);
    expect(node.picked.slice(0, 2)).toEqual([records[1].id, records[2].id]);

    // 整理着的时候「任务」页签里又记了一条：那一组跟着变；没在整理时什么都不做
    await refreshReviewRecords();
    await enterStageReview(fakeBoard(now) as never);
    mocks.disk.set(`${root}/进展记录/进行中.md`, sinceThen.replace("## 任务\n", "## 任务\n\n- [ ] 刚记的一条\n"));
    await refreshReviewRecords();
    expect(store.get(stageReviewAtom)!.records.map(({ title }) => title)).toContain("刚记的一条");
    // 同一条的编号不变
    expect(store.get(stageReviewAtom)!.records[0].id).toBe(records[0].id);
    leaveStageReview();

    // 没记过东西的项目：这一组是空的
    mocks.disk.delete(`${root}/进展记录/今天 meeting.md`);
    mocks.disk.delete(`${root}/进展记录/进行中.md`);
    expect(recordItems(root, undefined, "进展记录/进行中.md")).toEqual([]);
    await enterStageReview(fakeBoard(now) as never);
    expect(store.get(stageReviewAtom)!.records).toEqual([]);
  });

  it("picks up today's node again: same baseline, with what was dropped and written last time", async () => {
    await oneWeekOfWork();
    const today = localTime(new Date());
    const name = `${today.slice(0, 10)} 0900`;
    putSnapshot(
      name,
      today,
      { "白板.prg": now },
      meeting("今天 组会", { since: "2026-11-14 1000", note: "上午敲的话", dropped: ["junk"] }),
    );
    const board = fakeBoard(now);
    await enterStageReview(board as never);
    const state = store.get(stageReviewAtom)!;
    expect(state.base!.name).toBe("2026-11-14 1000");
    expect(state.note).toBe("上午敲的话");
    expect([...state.dropped]).toEqual(["junk"]);

    // 换成另一种类型：今天没定格过这一种，和上一个节点（今天上午那份）比；敲到一半的话带着
    await enterStageReview(board as never, "review", "敲到一半的话");
    expect(store.get(stageReviewAtom)).toMatchObject({ type: "review", note: "敲到一半的话", base: { name } });
    expect([...store.get(stageReviewAtom)!.dropped]).toEqual([]);

    // 上午那份记着的基准已经被删掉：退回再往前的那个节点
    for (const path of [...mocks.disk.keys()]) if (path.includes("/2026-11-14 1000/")) mocks.disk.delete(path);
    await enterStageReview(board as never);
    expect(store.get(stageReviewAtom)!.base!.name).toBe("2026-11-07 1000");
  });

  it("treats every card as new when the project has no snapshot yet, and says why it cannot start", async () => {
    mocks.disk.set(`${root}/.workbench/活动记录.jsonl`, line(day(2), "note.save", { file: "笔记/很早写的.md" }) + "\n");
    const board = fakeBoard(now);
    await enterStageReview(board as never);
    const state = store.get(stageReviewAtom)!;
    expect(state.base).toBeUndefined();
    expect(state.others.map(({ id }) => id)).toEqual(["笔记/很早写的.md"]);
    expect(state.boards).toEqual([]);
    expect(mocks.shown).toHaveBeenCalledWith(board, "", undefined, { dropped: new Set(), lit: new Set() });
    leaveStageReview();

    await expect(enterStageReview(fakeBoard(now, "/别处/白板.prg") as never)).rejects.toThrow("stageReview.outside");
    mocks.root = "";
    await expect(enterStageReview(board as never)).rejects.toThrow("stageSummary.noProject");
    expect(store.get(stageReviewAtom)).toBeNull();
  });
});
