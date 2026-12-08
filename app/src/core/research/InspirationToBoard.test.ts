// @vitest-environment jsdom
import { Vector } from "@graphif/data-structures";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveBoard: vi.fn(),
  openBoards: vi.fn(),
  resolveDropTarget: vi.fn(),
  sync: vi.fn(),
  clearPlaced: vi.fn(async () => undefined),
  readImage: vi.fn(),
  thumbnail: vi.fn(),
  previewState: vi.fn<(root: string, url: string) => unknown>(() => undefined),
  loadPreview: vi.fn(async () => undefined),
  nudge: vi.fn(),
  track: vi.fn(),
  focus: vi.fn(),
  focusCard: vi.fn(),
  openFile: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
  error: vi.fn(),
  root: "/research",
  made: 0,
}));

type Box = { shapes: { location: Vector; size: Vector }[]; getRectangle(): { location: Vector; size: Vector } };

vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/Project", () => ({
  Project: class FakeProject {},
  ProjectState: { Saved: 0, Unsaved: 1 },
}));
vi.mock("@/core/stage/stageObject/collisionBox/collisionBox", () => ({
  CollisionBox: class {
    constructor(public shapes: { location: Vector; size: Vector }[]) {}
    getRectangle() {
      return this.shapes[0];
    }
  },
}));
vi.mock("@/core/stage/stageObject/entity/InspirationCardNode", () => ({
  InspirationCardNode: class {
    static width = 280;
    static height = 260;
    uuid: string;
    geometryCenter = new Vector(7, 7);
    constructor(
      public project: unknown,
      options: Record<string, unknown>,
    ) {
      Object.assign(this, options);
      this.uuid = (options.uuid as string) ?? `node-${++mocks.made}`;
    }
  },
}));
vi.mock("@/core/service/GlobalMenu", () => ({ onOpenFile: mocks.openFile }));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: { focus: mocks.focus } }));
vi.mock("sonner", () => ({ toast: { warning: mocks.warning, success: mocks.success, error: mocks.error } }));
vi.mock("i18next", () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) =>
      options?.n === undefined
        ? key.replace(/^inspiration\./, "")
        : `${key.replace(/^inspiration\./, "")} ${options.n}`,
  },
}));
vi.mock("./ActivityLog", () => ({ trackActivityBoards: mocks.track }));
vi.mock("./BoardPicker", () => ({
  resolveBoard: mocks.resolveBoard,
  openBoards: mocks.openBoards,
  boardName: (board: { name: string }) => board.name,
}));
vi.mock("./DocumentTab", () => ({ documentText: (key: string) => key }));
vi.mock("./FileCardContent", () => ({ makeImageThumbnail: mocks.thumbnail }));
vi.mock("./Inspiration", () => ({
  INSPIRATION_CHANGED_EVENT: "research:inspiration-changed",
  syncBoardPlacements: mocks.sync,
  clearInspirationPlaced: mocks.clearPlaced,
}));
vi.mock("./InspirationCard", () => ({ inspirationErrorText: (error: Error) => error.message }));
vi.mock("./InspirationPreview", () => ({
  LINK_PREVIEW_EVENT: "research:inspiration-preview",
  linkPreviewState: mocks.previewState,
  loadLinkPreview: mocks.loadPreview,
}));
vi.mock("./NodeRecordMedia", () => ({ readProjectImage: mocks.readImage }));
vi.mock("./OverlapResolver", () => ({ nudgeEntitiesOutOfOverlap: mocks.nudge }));
vi.mock("./ReportLinks", () => ({ focusCard: mocks.focusCard }));
vi.mock("./ResearchDrop", () => ({ resolveDropTarget: mocks.resolveDropTarget }));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    getRoot: () => mocks.root,
    isInside: (path: string) => path.startsWith("/research/"),
    toRelative: (path: string) => path.slice("/research/".length),
    toAbsolute: (path: string) => `/research/${path}`,
  },
}));

import { Project } from "@/core/Project";
import { activeTabAtom, store, tabsAtom } from "@/state";
import type { BoardPlacements, Inspiration } from "./Inspiration";
import {
  dropInspirationAtClientPoint,
  inspirationBoardNotes,
  revealPlacedInspiration,
  sendInspirationToBoard,
  startInspirationBoardSync,
  syncInspirationBoard,
  trackInspirationBoards,
} from "./InspirationToBoard";

const root = "/research";
const item: Inspiration = {
  id: "card-1",
  kind: "idea",
  text: "换个损失函数",
  tags: [],
  images: [],
  links: [],
  forAi: false,
  author: "user",
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
  done: false,
  placed: [],
};
const choice = { key: "board-main", name: "主线", folder: "", open: true };

type Card = Record<string, unknown> & { uuid: string; collisionBox: Box };

function fakeBoard(overrides: Record<string, unknown> = {}) {
  const stage: Card[] = [];
  const sections: unknown[] = [];
  const listeners = new Map<string, Set<() => void>>();
  let attachments = 0;
  const board = Object.assign(new (Project as unknown as new () => object)(), {
    id: "board-main",
    name: "主线",
    closing: false,
    isDraft: false,
    tabName: undefined as string | undefined,
    projectState: 0,
    uri: { scheme: "file", fsPath: "/research/实验/主线.prg" },
    camera: { location: new Vector(500, 400) },
    stage,
    stageManager: {
      add: vi.fn((node: Card) => stage.push(node)),
      goInSection: vi.fn(),
      getEntities: vi.fn(() => stage),
      getInspirationCardNodes: () => stage.filter((node) => "inspirationId" in node),
    },
    sectionMethods: { getSectionsByInnerLocation: vi.fn(() => sections) },
    historyManager: { recordStep: vi.fn() },
    addAttachment: vi.fn(() => `attachment-${++attachments}`),
    on: (name: string, listener: () => void) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
    },
    off: (name: string, listener: () => void) => listeners.get(name)?.delete(listener),
    emit: (name: string) => listeners.get(name)?.forEach((listener) => listener()),
    ...overrides,
  });
  return { board, stage, sections };
}

/** 灵感库对完以后给回的样子：默认是空的，白板上的卡片不跟着改 */
const library = (...items: Inspiration[]) => mocks.sync.mockResolvedValue(items);
const lastSync = (): BoardPlacements => mocks.sync.mock.calls.at(-1)![1];

beforeEach(() => {
  vi.clearAllMocks();
  store.set(tabsAtom, []);
  store.set(activeTabAtom, undefined);
  mocks.root = root;
  mocks.previewState.mockReturnValue(undefined);
  mocks.thumbnail.mockImplementation(async (_blob: Blob, maxSide: number) => ({
    thumbnail: new Blob([`thumb ${maxSide}`]),
    width: 10,
    height: 10,
  }));
  library();
});

describe("sending an inspiration card to a board", () => {
  it("puts one card in the middle of the chosen board's view, saves the board and records it", async () => {
    const { board, stage } = fakeBoard();
    store.set(tabsAtom, [board as never]);
    mocks.resolveBoard.mockResolvedValue(board);

    expect(await sendInspirationToBoard(root, { ...item, tags: ["方法/损失"], done: false }, choice)).toBe(true);

    expect(mocks.track).toHaveBeenCalledWith([board]);
    expect(stage).toHaveLength(1);
    const [card] = stage;
    expect(card).toMatchObject({
      inspirationId: "card-1",
      kind: "idea",
      text: "换个损失函数",
      source: "",
      tags: ["方法/损失"],
      notes: "board.tags#方法/损失",
      done: false,
      attachmentId: "",
      coverOf: "",
    });
    // 280x260 的卡片以 (500, 400) 为中心，左上角在 (360, 270)
    expect(card.collisionBox.shapes[0].location).toEqual(new Vector(360, 270));
    expect(card.collisionBox.shapes[0].size).toEqual(new Vector(280, 260));
    expect(mocks.nudge).toHaveBeenCalledWith(board, [card]);
    expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
    // 放好就和灵感库对一遍，这张卡记成「已上白板」
    expect(mocks.sync).toHaveBeenCalledOnce();
    expect(mocks.sync.mock.calls[0][0]).toBe(root);
    expect(lastSync()).toMatchObject({
      board: "主线",
      path: "实验/主线.prg",
      cards: [{ inspirationId: "card-1", nodeId: card.uuid }],
    });
    expect(lastSync().has(card.uuid)).toBe(true);
    // 不把用户从眼前的页面带走，只给一个「去看看」
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.success).toHaveBeenCalledOnce();
    mocks.success.mock.calls[0][1].action.onClick();
    expect(mocks.focus).toHaveBeenCalledWith("board-main");
  });

  it("makes the cover from the card's own first image, otherwise from the link's cover", async () => {
    const { board, stage } = fakeBoard();
    mocks.resolveBoard.mockResolvedValue(board);
    mocks.readImage.mockResolvedValue({ bytes: new Uint8Array([1]), type: "image/png", width: 600, height: 100 });
    const images = ["first.png", "second.png"].map((path) => ({ path, width: 1, height: 1, alt: "" }));

    await sendInspirationToBoard(root, { ...item, images }, choice);
    expect(mocks.readImage).toHaveBeenCalledWith(root, "first.png");
    expect(mocks.thumbnail.mock.calls[0][1]).toBe(640);
    expect(stage[0]).toMatchObject({ attachmentId: "attachment-1", coverOf: "first.png" });

    const video = "https://www.bilibili.com/video/BV1xx411c7mD";
    mocks.previewState.mockImplementation((_root, url) =>
      url === video
        ? { status: "ready", preview: { title: "讲 RoPE 的视频", image: { path: ".workbench/封面.png" } } }
        : undefined,
    );
    await sendInspirationToBoard(
      root,
      { ...item, source: { kind: "video", ref: video, title: "", time: 754 } },
      choice,
    );
    expect(mocks.readImage).toHaveBeenLastCalledWith(root, ".workbench/封面.png");
    // 没写标题的网页用取到的网页标题
    expect(stage[1]).toMatchObject({
      attachmentId: "attachment-2",
      coverOf: ".workbench/封面.png",
      source: "讲 RoPE 的视频 · sites.bilibili · 12:34",
    });
    expect(mocks.loadPreview).not.toHaveBeenCalled();
  });

  it("fetches a link's cover it doesn't know yet, and has none when the link has none", async () => {
    const { board, stage } = fakeBoard();
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(root, { ...item, links: [{ url: "https://example.com/a", title: "" }] }, choice);
    expect(stage[0]).toMatchObject({ attachmentId: "", coverOf: "" });
    expect(mocks.loadPreview).toHaveBeenCalledWith(root, "https://example.com/a");

    mocks.loadPreview.mockClear();
    mocks.previewState.mockReturnValue({ status: "failed", failure: { code: "login" } });
    await sendInspirationToBoard(root, { ...item, links: [{ url: "https://example.com/b", title: "" }] }, choice);
    expect(stage[1]).toMatchObject({ attachmentId: "", coverOf: "" });
    expect(mocks.loadPreview).not.toHaveBeenCalled();
    expect(mocks.readImage).not.toHaveBeenCalled();
  });

  it("does not put anything on the board when the cover can't be read", async () => {
    const { board, stage } = fakeBoard();
    mocks.resolveBoard.mockResolvedValue(board);
    mocks.readImage.mockRejectedValue(new Error("gone"));

    await expect(
      sendInspirationToBoard(root, { ...item, images: [{ path: "a.png", width: 1, height: 1, alt: "" }] }, choice),
    ).rejects.toThrow("gone");

    expect(stage).toEqual([]);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("puts the card into the section it lands in", async () => {
    const { board, stage, sections } = fakeBoard();
    sections.push({ name: "框" });
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(root, item, choice);

    expect(board.stageManager.goInSection).toHaveBeenCalledWith(stage, sections[0]);
  });

  it("names a card with no text after its source or first link", async () => {
    const { board, stage } = fakeBoard();
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(
      root,
      { ...item, text: "", links: [{ url: "https://example.com/a", title: "" }] },
      choice,
    );

    expect(stage[0].text).toBe("https://example.com/a");
  });

  it("records an unsaved draft board without a path", async () => {
    const { board } = fakeBoard({ isDraft: true, uri: { scheme: "draft", fsPath: "" } });
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(root, item, choice);

    expect(lastSync()).toMatchObject({ board: "主线", path: "" });
  });

  it("does nothing but warn when the board can't be opened or is closing", async () => {
    mocks.resolveBoard.mockResolvedValue(undefined);
    expect(await sendInspirationToBoard(root, item, choice)).toBe(false);

    const { board, stage } = fakeBoard({ closing: true });
    mocks.resolveBoard.mockResolvedValue(board);
    expect(await sendInspirationToBoard(root, item, choice)).toBe(false);

    expect(mocks.warning).toHaveBeenCalledTimes(2);
    expect(stage).toEqual([]);
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});

describe("the notes a board card carries", () => {
  it("lists the source with its link, the quote, tags and links, so the board's AI text has them", () => {
    const notes = inspirationBoardNotes({
      ...item,
      tags: ["位置编码", "RoPE"],
      source: {
        kind: "video",
        ref: "https://www.bilibili.com/video/BV1xx411c7mD",
        title: "讲 [RoPE] 的视频",
        time: 754,
        quote: "第一行\n第二行",
      },
      links: [{ url: "https://example.com/a", title: "" }],
    });

    expect(notes).toBe(
      [
        "board.source[讲 \\[RoPE\\] 的视频 · sites.bilibili · 12:34](https://www.bilibili.com/video/BV1xx411c7mD?t=754)",
        "",
        "> 第一行",
        "> 第二行",
        "",
        "board.tags#位置编码 #RoPE",
        "",
        "board.links",
        "- [https://example.com/a](https://example.com/a)",
      ].join("\n"),
    );
  });

  it("is empty for a card that is only text", () => {
    expect(inspirationBoardNotes(item)).toBe("");
  });
});

describe("dragging an inspiration card onto a board", () => {
  it("creates the card where it was dropped and switches to that board", async () => {
    const { board, stage } = fakeBoard();
    mocks.resolveDropTarget.mockReturnValue({ project: board, worldPos: new Vector(120, -40) });

    expect(await dropInspirationAtClientPoint(root, item, 800, 300)).toBe(true);

    expect(mocks.resolveDropTarget).toHaveBeenCalledWith(800, 300);
    expect(mocks.focus).toHaveBeenCalledWith("board-main");
    expect(stage[0].collisionBox.shapes[0].location).toEqual(new Vector(120, -40));
    // 落在哪就放在哪，不自动挪开
    expect(mocks.nudge).not.toHaveBeenCalled();
    expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
    expect(mocks.sync).toHaveBeenCalledOnce();
  });

  it("warns and leaves the card alone when no board is open", async () => {
    mocks.resolveDropTarget.mockReturnValue(null);

    expect(await dropInspirationAtClientPoint(root, item, 800, 300)).toBe(false);

    expect(mocks.warning).toHaveBeenCalledWith("drop.noBoard");
    expect(mocks.sync).not.toHaveBeenCalled();
  });
});

describe("keeping cards on open boards in step with the library", () => {
  afterEach(() => {
    trackInspirationBoards([]);
    vi.useRealTimers();
  });

  it("copies changes made in the library onto the board's card without adding an undo step", async () => {
    const { board, stage } = fakeBoard();
    stage.push(
      { uuid: "text-node", collisionBox: {} as Box },
      {
        uuid: "card-node",
        inspirationId: "card-1",
        kind: "idea",
        text: "旧的字",
        source: "",
        tags: [],
        notes: "",
        done: false,
        attachmentId: "",
        coverOf: "",
        collisionBox: {} as Box,
      },
    );
    library({ ...item, kind: "todo", text: "新的字\n第二行", tags: ["实验"], done: true });

    await syncInspirationBoard(board as never);

    expect(lastSync().has("text-node") && lastSync().has("card-node")).toBe(true);
    expect(lastSync().has("gone")).toBe(false);
    expect(stage[1]).toMatchObject({ kind: "todo", text: "新的字\n第二行", tags: ["实验"], done: true });
    expect(board.projectState).toBe(1);
    expect(board.historyManager.recordStep).not.toHaveBeenCalled();

    // 卡片删掉以后，草稿也认得出那条记录是这块白板的
    stage.splice(1, 1);
    await syncInspirationBoard(board as never);
    expect(lastSync().had("card-node")).toBe(true);
    expect(lastSync().has("card-node")).toBe(false);
  });

  it("updates the cover when the card's image changes, and says so when the new one can't be read", async () => {
    const { board, stage } = fakeBoard();
    const card = {
      uuid: "card-node",
      inspirationId: "card-1",
      kind: "idea",
      text: "换个损失函数",
      source: "",
      tags: [],
      notes: "",
      done: false,
      attachmentId: "old",
      coverOf: "old.png",
      collisionBox: {} as Box,
    };
    stage.push(card);
    mocks.readImage.mockRejectedValueOnce(new Error("坏了"));
    library({ ...item, images: [{ path: "new.png", width: 1, height: 1, alt: "" }] });

    await syncInspirationBoard(board as never);

    expect(card).toMatchObject({ attachmentId: "", coverOf: "new.png" });
    expect(mocks.warning).toHaveBeenCalledWith("board.coverFailed");

    // 换了一张读得出的图
    mocks.readImage.mockResolvedValue({ bytes: new Uint8Array([1]), type: "image/png", width: 1, height: 1 });
    library({ ...item, images: [{ path: "newer.png", width: 1, height: 1, alt: "" }] });
    await syncInspirationBoard(board as never);
    expect(card).toMatchObject({ attachmentId: "attachment-1", coverOf: "newer.png" });
  });

  it("does nothing without a project folder", async () => {
    const { board } = fakeBoard();
    mocks.root = "";
    await syncInspirationBoard(board as never);
    expect(mocks.sync).not.toHaveBeenCalled();
  });

  it("checks a board when it opens, after edits, undo and library changes, and stops once it closes", async () => {
    vi.useFakeTimers();
    const stop = startInspirationBoardSync();
    const { board } = fakeBoard();
    const lookback = fakeBoard({ name: "回看", tabName: "三天前的主线" }).board;

    trackInspirationBoards([board, lookback] as never);
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.sync).toHaveBeenCalledOnce();

    // 连着改几下，停手了才对一遍
    board.emit("stage-commit");
    board.emit("stage-commit");
    await vi.advanceTimersByTimeAsync(100);
    board.emit("history-change");
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.sync).toHaveBeenCalledTimes(2);

    window.dispatchEvent(new CustomEvent("research:inspiration-changed"));
    await vi.advanceTimersByTimeAsync(300);
    window.dispatchEvent(new CustomEvent("research:inspiration-preview"));
    await vi.advanceTimersByTimeAsync(300);
    expect(mocks.sync).toHaveBeenCalledTimes(4);
    // 只读的回看白板一次都没对过
    expect(mocks.sync.mock.calls.every((call) => lastSyncOf(call).board === "主线")).toBe(true);

    trackInspirationBoards([]);
    board.emit("stage-commit");
    window.dispatchEvent(new CustomEvent("research:inspiration-changed"));
    await vi.advanceTimersByTimeAsync(1000);
    expect(mocks.sync).toHaveBeenCalledTimes(4);
    stop();
  });

  it("says once, not on every edit, when the library can't be matched", async () => {
    vi.useFakeTimers();
    const { board } = fakeBoard();
    mocks.sync.mockRejectedValue(new Error("灵感库坏了"));
    trackInspirationBoards([board] as never);
    await vi.advanceTimersByTimeAsync(300);
    board.emit("stage-commit");
    await vi.advanceTimersByTimeAsync(300);
    await vi.waitFor(() => expect(mocks.error).toHaveBeenCalledTimes(2));
    expect(mocks.error.mock.calls.map((call) => call[1])).toEqual([
      { id: "inspiration-board-sync" },
      { id: "inspiration-board-sync" },
    ]);
  });
});

function lastSyncOf(call: unknown[]): BoardPlacements {
  return call[1] as BoardPlacements;
}

describe("going back to the node a card became", () => {
  const at = "2026-12-05T11:00:00.000Z";
  const saved = { board: "主线", path: "实验/主线.prg", nodeId: "node-1", at };

  it("opens the saved board and points the camera at the node", async () => {
    const { board, stage } = fakeBoard();
    stage.push({ uuid: "node-1", collisionBox: {} as Box });
    mocks.openFile.mockResolvedValue(board);

    await revealPlacedInspiration(root, item, saved);

    expect(mocks.openFile.mock.calls[0][0].path).toBe("/research/实验/主线.prg");
    expect(mocks.focusCard).toHaveBeenCalledWith(board, "node-1");
    expect(mocks.warning).not.toHaveBeenCalled();
  });

  it("finds a draft board among the open ones", async () => {
    const other = fakeBoard({ id: "other" }).board;
    const { board, stage } = fakeBoard();
    stage.push({ uuid: "node-1", collisionBox: {} as Box });
    mocks.openBoards.mockReturnValue([other, board]);

    await revealPlacedInspiration(root, item, { ...saved, path: "" });

    expect(mocks.openFile).not.toHaveBeenCalled();
    expect(mocks.focus).toHaveBeenCalledWith("board-main");
    expect(mocks.focusCard).toHaveBeenCalledWith(board, "node-1");
  });

  it("offers to take the mark off when the node or the board is gone", async () => {
    const { board } = fakeBoard();
    mocks.openFile.mockResolvedValue(board);

    await revealPlacedInspiration(root, item, saved);
    expect(mocks.warning.mock.calls[0][0]).toBe("nodeGone");

    mocks.openBoards.mockReturnValue([]);
    await revealPlacedInspiration(root, item, { ...saved, board: "草稿", path: "" });
    expect(mocks.warning.mock.calls[1][0]).toBe("boardGone");

    mocks.warning.mock.calls[1][1].action.onClick();
    expect(mocks.clearPlaced).toHaveBeenCalledWith(root, "card-1");
    expect(mocks.focusCard).not.toHaveBeenCalled();
  });
});
