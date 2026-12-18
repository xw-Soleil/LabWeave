import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

/** 概览标题只用视图像素。布局不改分组范围、碰撞箱或子节点的交互。 */
export const OVERVIEW_FONT = 12;
export const OVERVIEW_LINE = 16;
const GAP = 6;
const PAD = 6;
const BAND = 48;

type Frame = {
  rect: Rectangle;
  title: string;
  selected: boolean;
};

type Label = { box: Rectangle; lines: string[]; frame: Frame };

/** 同一屏统一排布。按水平条带查找障碍，缩到整板时不为每个标题重新遍历全部卡片。 */
export function placeSectionTitles(
  frames: Frame[],
  viewport: Rectangle,
  cards: Iterable<Rectangle>,
  pointer: Vector | undefined,
  wrap: (text: string, width: number, limit: number) => string[],
  measure: (text: string) => number,
): Label[] {
  if (viewport.width < 40 || viewport.height < 24) return [];
  const bands = new Map<number, Rectangle[]>();
  const reserve = (rect: Rectangle) => {
    if (!viewport.isCollideWith(rect)) return;
    const last = Math.floor(Math.min(viewport.bottom, rect.bottom) / BAND);
    for (let i = Math.floor(Math.max(viewport.top, rect.top) / BAND); i <= last; i++) {
      const row = bands.get(i);
      if (row) row.push(rect);
      else bands.set(i, [rect]);
    }
  };
  for (const card of cards) reserve(card);
  const free = (box: Rectangle) => {
    if (!box.isAbsoluteIn(viewport)) return false;
    const padded = box.expandFromCenter(3);
    for (let i = Math.floor(padded.top / BAND); i <= Math.floor(padded.bottom / BAND); i++) {
      if (bands.get(i)?.some((other) => padded.isCollideWith(other))) return false;
    }
    return true;
  };

  // 嵌套时优先指针下面的小框。没有文字的框也要参与避让。
  let hovered: Frame | undefined;
  for (const frame of frames) {
    const { rect, title } = frame;
    reserve(rect);
    if (
      title &&
      pointer &&
      rect.isPointIn(pointer) &&
      (!hovered || rect.width * rect.height < hovered.rect.width * hovered.rect.height)
    )
      hovered = frame;
  }
  const rank = (frame: Frame) => (frame === hovered ? 0 : frame.selected ? 1 : 2);
  // 框的绘制顺序会随层级变化，标题按画布位置排，避免相同布局前后显示不同。
  const order = frames
    .filter(({ title, rect }) => title && rect.isCollideWith(viewport))
    .sort((a, b) => rank(a) - rank(b) || a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  const labels: Label[] = [];
  for (const frame of order) {
    const { rect, title } = frame;
    const priority = rank(frame) < 2;
    if (!priority && Math.max(rect.width, rect.height) < 20) continue;
    const maxWidth = Math.min(viewport.width, priority ? 380 : 224) - 2 * PAD;
    const maxLines = Math.min(priority ? Infinity : 3, Math.floor((viewport.height - 4) / OVERVIEW_LINE));
    const lines = wrap(title, maxWidth, maxLines);
    if (!lines.length) continue;
    const w = Math.ceil(Math.max(...lines.map(measure))) + PAD * 2;
    const h = lines.length * OVERVIEW_LINE + 4;
    const at = (x: number, y: number) => new Rectangle(new Vector(x, y), new Vector(w, h));
    const x = Math.min(Math.max(rect.left, viewport.left), viewport.right - w);
    const endX = Math.min(Math.max(rect.right - w, viewport.left), viewport.right - w);
    const y = Math.min(Math.max(rect.top, viewport.top), viewport.bottom - h);
    // 上下间距不够时转到侧边；长标题可超出本框宽度，不压到邻框。
    const candidates = [
      at(x, rect.top - h - GAP),
      at(endX, rect.top - h - GAP),
      at(rect.right + GAP, y),
      at(rect.left - w - GAP, y),
      at(x, rect.bottom + GAP),
      at(endX, rect.bottom + GAP),
    ];
    let box = candidates.find(free);
    // 过密时收起次要标题。悬停或选中才在框内临时显示，已显示的标题互不覆盖。
    if (!box && priority) {
      const inside = at(x, Math.min(y + GAP, viewport.bottom - h));
      if (!labels.some((label) => label.box.isCollideWith(inside))) box = inside;
    }
    if (!box) continue;
    labels.push({ box, lines, frame });
    reserve(box);
  }
  return labels;
}
