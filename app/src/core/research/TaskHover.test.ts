// @vitest-environment jsdom
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/core/service/Settings", () => ({ Settings: {} }));

import { renderTaskHover, setTaskHover } from "./TaskHover";

interface FakeCard {
  uuid: string;
  isHiddenBySectionCollapse: boolean;
  collisionBox: { getRectangle: () => Rectangle };
  children?: FakeCard[];
}
const card = (uuid: string, x: number, y: number, more: Partial<FakeCard> = {}): FakeCard => ({
  uuid,
  isHiddenBySectionCollapse: false,
  collisionBox: { getRectangle: () => new Rectangle(new Vector(x, y), new Vector(200, 60)) },
  ...more,
});

function fakeBoard(cards: FakeCard[], path = "/research/白板.prg") {
  return {
    uri: { scheme: "file", fsPath: path },
    camera: { currentScale: 1 },
    renderer: { transformWorld2View: (value: unknown) => value },
    stageStyleManager: {
      currentStyle: { Background: { toNewAlpha: (alpha: number) => `bg@${alpha}` } },
    },
    stageManager: {
      get: (id: string) => cards.find((item) => item.uuid === id),
      getEntities: () => cards,
    },
    shapeRenderer: { renderRect: vi.fn() },
  };
}
const everything = new Rectangle(new Vector(-10000, -10000), new Vector(20000, 20000));

describe("dimming the canvas while the mouse is on a task", () => {
  beforeEach(() => setTaskHover(null));

  it("dims the cards an item is not linked to, keeping a linked section's cards lit", () => {
    const inside = card("inside", 20, 420);
    const section = card("section", 0, 400, { children: [inside] });
    const board = fakeBoard([card("linked", 0, 0), card("other", 0, 100), section, inside]);
    const veiled = () => board.shapeRenderer.renderRect.mock.calls.map(([rect]) => rect.location.y + 2);

    setTaskHover([{ board: "/research/白板.prg", card: "linked" }]);
    renderTaskHover(board as never, everything);
    // 关联的那张保持原样；别的卡片压暗；分组框本身不压（压了会连框里的一起盖住）
    expect(veiled()).toEqual([100, 420]);
    expect(board.shapeRenderer.renderRect.mock.calls[0][1]).toBe("bg@0.62");

    board.shapeRenderer.renderRect.mockClear();
    setTaskHover([{ board: "/research/白板.prg", card: "section" }]);
    renderTaskHover(board as never, everything);
    // 关联的是分组框：框里的卡片也保持原样
    expect(veiled()).toEqual([0, 100]);
  });

  it("leaves the board alone when the item points elsewhere, the card is gone, or nothing is hovered", () => {
    const board = fakeBoard([card("linked", 0, 0), card("other", 0, 100)]);
    setTaskHover([{ board: "/research/另一块.prg", card: "linked" }]);
    renderTaskHover(board as never, everything);
    setTaskHover([{ board: "/research/白板.prg", card: "gone" }]);
    renderTaskHover(board as never, everything);
    setTaskHover(null);
    renderTaskHover(board as never, everything);
    expect(board.shapeRenderer.renderRect).not.toHaveBeenCalled();
  });

  it("only dims cards in view", () => {
    const board = fakeBoard([card("linked", 0, 0), card("far", 5000, 5000)]);
    setTaskHover([{ board: "/research/白板.prg", card: "linked" }]);
    renderTaskHover(board as never, new Rectangle(new Vector(-100, -100), new Vector(1000, 1000)));
    expect(board.shapeRenderer.renderRect).not.toHaveBeenCalled();
  });
});
