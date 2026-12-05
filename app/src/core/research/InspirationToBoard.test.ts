// @vitest-environment jsdom
import { Vector } from "@graphif/data-structures";
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  resolveBoard: vi.fn(),
  resolveDropTarget: vi.fn(),
  markPlaced: vi.fn(),
  nudge: vi.fn(),
  track: vi.fn(),
  focus: vi.fn(),
  warning: vi.fn(),
  success: vi.fn(),
}));

vi.mock("@/core/service/Settings", () => ({ Settings: {} }));
vi.mock("@/core/Project", () => ({ Project: class FakeProject {} }));
vi.mock("@/core/stage/stageObject/collisionBox/collisionBox", () => ({
  CollisionBox: class {
    constructor(public shapes: unknown[]) {}
  },
}));
vi.mock("@/core/stage/stageObject/entity/TextNode", () => ({
  TextNode: class {
    uuid = "node-1";
    geometryCenter = new Vector(7, 7);
    constructor(
      public project: unknown,
      public options: { text: string; sizeAdjust: string; collisionBox: { shapes: { location: Vector }[] } },
    ) {}
  },
}));
vi.mock("@/core/TabWorkspace", () => ({ TabWorkspace: { focus: mocks.focus } }));
vi.mock("sonner", () => ({ toast: { warning: mocks.warning, success: mocks.success } }));
vi.mock("i18next", () => ({ default: { t: (key: string) => key } }));
vi.mock("./ActivityLog", () => ({ trackActivityBoards: mocks.track }));
vi.mock("./BoardPicker", () => ({
  resolveBoard: mocks.resolveBoard,
  boardName: (board: { name: string }) => board.name,
}));
vi.mock("./DocumentTab", () => ({ documentText: (key: string) => key }));
vi.mock("./Inspiration", () => ({ markInspirationPlaced: mocks.markPlaced }));
vi.mock("./OverlapResolver", () => ({ nudgeEntitiesOutOfOverlap: mocks.nudge }));
vi.mock("./ResearchDrop", () => ({ resolveDropTarget: mocks.resolveDropTarget }));
vi.mock("./ResearchFolder", () => ({
  ResearchFolder: {
    isInside: (path: string) => path.startsWith("/research/"),
    toRelative: (path: string) => path.slice("/research/".length),
  },
}));

import { Project } from "@/core/Project";
import { activeTabAtom, store, tabsAtom } from "@/state";
import type { Inspiration } from "./Inspiration";
import { dropInspirationAtClientPoint, sendInspirationToBoard } from "./InspirationToBoard";

const root = "/research";
const item: Inspiration = {
  id: "card-1",
  kind: "idea",
  text: "换个损失函数",
  createdAt: "2026-12-05T00:00:00.000Z",
  updatedAt: "2026-12-05T00:00:00.000Z",
  done: false,
  placed: [],
};
const choice = { key: "board-main", name: "主线", folder: "", open: true };

function fakeBoard(overrides: Record<string, unknown> = {}) {
  const added: { options: { text: string; sizeAdjust: string; collisionBox: { shapes: { location: Vector }[] } } }[] =
    [];
  const sections: unknown[] = [];
  const board = Object.assign(new (Project as unknown as new () => object)(), {
    id: "board-main",
    name: "主线",
    closing: false,
    isDraft: false,
    uri: { scheme: "file", fsPath: "/research/实验/主线.prg" },
    camera: { location: new Vector(500, 400) },
    stageManager: { add: vi.fn((node) => added.push(node)), goInSection: vi.fn() },
    sectionMethods: { getSectionsByInnerLocation: vi.fn(() => sections) },
    historyManager: { recordStep: vi.fn() },
    ...overrides,
  });
  return { board, added, sections };
}

describe("sending an inspiration card to a board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.set(tabsAtom, []);
    store.set(activeTabAtom, undefined);
    mocks.markPlaced.mockResolvedValue(item);
  });

  it("puts a text node in the middle of the chosen board's view, saves the board and marks the card", async () => {
    const { board, added } = fakeBoard();
    store.set(tabsAtom, [board as never]);
    mocks.resolveBoard.mockResolvedValue(board);

    expect(await sendInspirationToBoard(root, item, choice)).toBe(true);

    expect(mocks.track).toHaveBeenCalledWith([board]);
    expect(added).toHaveLength(1);
    expect(added[0].options.text).toBe("换个损失函数");
    expect(added[0].options.sizeAdjust).toBe("manual");
    // 300x150 的节点以 (500, 400) 为中心，左上角在 (350, 325)
    expect(added[0].options.collisionBox.shapes[0].location).toEqual(new Vector(350, 325));
    expect(mocks.nudge).toHaveBeenCalledWith(board, [added[0]]);
    expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
    expect(mocks.markPlaced).toHaveBeenCalledWith(root, "card-1", {
      board: "主线",
      path: "实验/主线.prg",
      nodeId: "node-1",
    });
    // 不把用户从眼前的页面带走，只给一个「去看看」
    expect(mocks.focus).not.toHaveBeenCalled();
    expect(mocks.success).toHaveBeenCalledOnce();
    mocks.success.mock.calls[0][1].action.onClick();
    expect(mocks.focus).toHaveBeenCalledWith("board-main");
  });

  it("puts the node into the section it lands in", async () => {
    const { board, added, sections } = fakeBoard();
    sections.push({ name: "框" });
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(root, item, choice);

    expect(board.stageManager.goInSection).toHaveBeenCalledWith([added[0]], sections[0]);
  });

  it("records an unsaved draft board without a path", async () => {
    const { board } = fakeBoard({ isDraft: true, uri: { scheme: "draft", fsPath: "" } });
    mocks.resolveBoard.mockResolvedValue(board);

    await sendInspirationToBoard(root, item, choice);

    expect(mocks.markPlaced).toHaveBeenCalledWith(root, "card-1", { board: "主线", path: "", nodeId: "node-1" });
  });

  it("does nothing but warn when the board can't be opened or is closing", async () => {
    mocks.resolveBoard.mockResolvedValue(undefined);
    expect(await sendInspirationToBoard(root, item, choice)).toBe(false);

    const { board, added } = fakeBoard({ closing: true });
    mocks.resolveBoard.mockResolvedValue(board);
    expect(await sendInspirationToBoard(root, item, choice)).toBe(false);

    expect(mocks.warning).toHaveBeenCalledTimes(2);
    expect(added).toEqual([]);
    expect(mocks.markPlaced).not.toHaveBeenCalled();
  });
});

describe("dragging an inspiration card onto a board", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    store.set(tabsAtom, []);
    store.set(activeTabAtom, undefined);
    mocks.markPlaced.mockResolvedValue(item);
  });

  it("creates the node where the card was dropped and switches to that board", async () => {
    const { board, added } = fakeBoard();
    mocks.resolveDropTarget.mockReturnValue({ project: board, worldPos: new Vector(120, -40) });

    expect(await dropInspirationAtClientPoint(root, item, 800, 300)).toBe(true);

    expect(mocks.resolveDropTarget).toHaveBeenCalledWith(800, 300);
    expect(mocks.focus).toHaveBeenCalledWith("board-main");
    expect(added[0].options.collisionBox.shapes[0].location).toEqual(new Vector(120, -40));
    // 落在哪就放在哪，不自动挪开
    expect(mocks.nudge).not.toHaveBeenCalled();
    expect(board.historyManager.recordStep).toHaveBeenCalledOnce();
    expect(mocks.markPlaced).toHaveBeenCalledOnce();
  });

  it("warns and leaves the card alone when no board is open", async () => {
    mocks.resolveDropTarget.mockReturnValue(null);

    expect(await dropInspirationAtClientPoint(root, item, 800, 300)).toBe(false);

    expect(mocks.warning).toHaveBeenCalledWith("drop.noBoard");
    expect(mocks.markPlaced).not.toHaveBeenCalled();
  });
});
