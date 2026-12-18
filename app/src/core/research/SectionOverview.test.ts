import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { describe, expect, it } from "vitest";
import { placeSectionTitles } from "./SectionOverview";

const rect = (x: number, y: number, w: number, h: number) => new Rectangle(new Vector(x, y), new Vector(w, h));
const frame = (title: string, x: number, y: number, w: number, h: number) => ({
  title,
  rect: rect(x, y, w, h),
  selected: false,
});
const screen = rect(40, 8, 660, 500);
const measure = (value: string) => value.length * 12;
function layout(frames: ReturnType<typeof frame>[], cards: Rectangle[] = [], pointer?: Vector, area = screen) {
  return placeSectionTitles(
    frames,
    area,
    cards,
    pointer,
    (text, width, limit) => {
      const count = Math.floor(width / 12);
      const lines = [];
      for (let i = 0; i < text.length && lines.length < limit; i += count) lines.push(text.slice(i, i + count));
      return lines;
    },
    measure,
  );
}

describe("whiteboard overview labels", () => {
  it("keeps stacked groups, nearby cards, and two-line headings clear of one another", () => {
    const frames = [
      frame("通用扩散加速器", 100, 60, 76, 55),
      frame("神经网络求解 PDE 的方法", 94, 120, 120, 90),
      frame("已有 AI4PDE 硬件", 96, 214, 78, 66),
      frame("扩散 U-Net：基准和训练（11月 – 12-05）", 230, 163, 210, 135),
    ];
    const cards = [rect(472, 52, 56, 42)];
    const result = layout(frames, cards);
    expect(result).toHaveLength(frames.length);
    for (const { box, lines, frame } of result) {
      expect(lines.join("")).toBe(frame.title);
      expect(box.isAbsoluteIn(screen)).toBe(true);
      expect(
        [...frames.map((f) => f.rect), ...cards, ...result.map((l) => l.box)].filter(
          (other) => box !== other && box.isCollideWith(other),
        ),
      ).toEqual([]);
    }
    expect(result.some((l) => l.lines.length === 2)).toBe(true);
    expect(layout([...frames].reverse(), cards)).toHaveLength(frames.length);
  });

  it("keeps a long title inside the unobscured viewport even at the right edge", () => {
    const little = frame("不受分组宽度限制", 675, 12, 25, 36);
    const [{ box, lines }] = layout([little]);
    expect(lines.join("")).toBe(little.title);
    expect(box.right).toBeLessThanOrEqual(screen.right);
    expect(box.left).toBeGreaterThanOrEqual(screen.left);
    expect(box.isCollideWith(little.rect)).toBe(false);
  });

  it("reveals the smallest hovered group in a crowded area, and never stacks two selected labels", () => {
    const outer = frame("外框", 40, 8, 660, 500);
    const inner = frame("嵌套小框完整标题", 120, 100, 16, 12);
    expect(layout([outer, inner])).toEqual([]);
    const labels = layout([outer, inner], [], new Vector(125, 101));
    expect(labels.map((l) => l.lines.join(""))).toEqual([inner.title]);
    inner.selected = true;
    expect(layout([inner, outer])[0].lines.join("")).toBe(inner.title);
    expect(layout([outer, inner, { ...inner, title: "另一个" }])).toHaveLength(1);
    const pair = layout([inner, { ...inner, title: "另一个" }]);
    expect(pair).toHaveLength(2);
    expect(pair[0].box.isCollideWith(pair[1].box)).toBe(false);
  });

  it("avoids cards, empty frames and hidden edges", () => {
    const group = frame("测试", 210, 100, 85, 110);
    const empty = frame("", 300, 100, 70, 40);
    const card = rect(180, 63, 100, 32);
    const [{ box }] = layout([group, empty], [card]);
    expect(box.isCollideWith(card)).toBe(false);
    expect(box.isCollideWith(empty.rect)).toBe(false);
    expect(box.right).toBeLessThan(group.rect.left);
    expect(layout([group], [], undefined, rect(0, 0, 0, 0))).toEqual([]);
  });
});
