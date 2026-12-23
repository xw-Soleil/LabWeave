import type { Project } from "@/core/Project";
import { CopyEngineUtils } from "@/core/service/dataManageService/copyEngine/copyEngineUtils";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { getTextSize } from "@/utils/font";
import { Vector } from "@graphif/data-structures";
import type { Box } from "./OverlapResolver";
import { keepSavedSizes, type SavedBoxes } from "./SavedBoxes";

/*
 * 打开白板时，文字框的大小按现在的规则重新量：旧文件里一行到底的长框折成窄框，会比存盘时高。
 * 这里把被它压住的东西往下（变宽了就往右）让开，相互的位置照旧。
 * 只看「现在比存盘时大了多少」：没变大的一概不动，存过一次以后再打开也不会再动。
 * 点工具条把一排框改成标题、把一个框拆成几张时，用的也是这一套。
 */

/** 差这么点不算变了：存盘时坐标只留两位小数 */
const SAME = 1;
/** 原来隔得再远，让开以后也只留这么宽 */
const KEEP_GAP = 40;
/** 一排（一列）里相邻两个最多隔这么远 */
const ROW_GAP = 120;

const boxOf = (entity: Entity): Box => {
  const { left, top, right, bottom } = entity.collisionBox.getRectangle();
  return { left, top, right, bottom };
};
const areaOf = (box: Box) => (box.right - box.left) * (box.bottom - box.top);

function overlapArea(a: Box, b: Box): number {
  const width = Math.min(a.right, b.right) - Math.max(a.left, b.left);
  const height = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
  return width > 0 && height > 0 ? width * height : 0;
}

export interface ReflowItem {
  /** 存盘时的位置和大小 */
  old: Box;
  /** 现在的 */
  now: Box;
}

/** 一个方向上的一段：往下让时是上下边，往右让时是左右边 */
interface Span {
  start: number;
  end: number;
}
type Side = (box: Box) => Span;
const vertical: Side = (box) => ({ start: box.top, end: box.bottom });
const horizontal: Side = (box) => ({ start: box.left, end: box.right });
const meets = (a: Span, b: Span) => a.start < b.end && b.start < a.end;

/** 本来排成一排的、大半叠在一起的，要让就一起让，排好的样子才不散。返回每一个属于哪一块 */
function blocksOf(items: readonly ReflowItem[], main: Side, cross: Side): number[] {
  const parent = items.map((_, index) => index);
  const root = (index: number): number => {
    while (parent[index] !== index) index = parent[index] = parent[parent[index]];
    return index;
  };
  for (let i = 0; i < items.length; i++) {
    const a = items[i].old;
    const [mainA, crossA] = [main(a), cross(a)];
    for (let j = 0; j < i; j++) {
      const b = items[j].old;
      const [mainB, crossB] = [main(b), cross(b)];
      const gap = Math.max(crossA.start, crossB.start) - Math.min(crossA.end, crossB.end);
      const lined =
        gap >= 0 &&
        gap <= ROW_GAP &&
        (Math.abs(mainA.start - mainB.start) <= 4 || Math.abs(mainA.start + mainA.end - mainB.start - mainB.end) <= 4);
      if (lined || (gap < 0 && overlapArea(a, b) >= Math.min(areaOf(a), areaOf(b)) / 2)) parent[root(i)] = root(j);
    }
  }
  return items.map((_, index) => root(index));
}

/**
 * 沿 main 这个方向每个要让开多远。related 说明两个会不会碰上（在另一个方向上）。
 * 只有排在变大的那个后面的才让，再推更后面的。
 */
function pushAlong(
  items: readonly ReflowItem[],
  main: Side,
  cross: Side,
  related: (a: number, b: number) => boolean,
): number[] {
  const old = items.map((item) => main(item.old));
  const now = items.map((item) => main(item.now));
  const order = items.map((_, index) => index).sort((a, b) => old[a].start - old[b].start);
  /** 前面的 a 不动时 b 至少要让开多远；b 不排在 a 后面、碰不上时是 null */
  const need = (a: number, b: number): number | null => {
    const gap = old[b].start - old[a].end;
    // 原来就压着一点的也算排在后面，让开以后照旧压着那么一点
    const slack = Math.min(old[a].end - old[a].start, old[b].end - old[b].start) / 2;
    return gap < -slack || !related(a, b) ? null : now[a].end + Math.min(gap, KEEP_GAP) - now[b].start;
  };
  const eachPair = (visit: (a: number, b: number) => void) => {
    for (let i = 0; i < order.length; i++) for (let j = i + 1; j < order.length; j++) visit(order[i], order[j]);
  };
  const solve = (blocks: readonly number[], rounds: number): number[] | null => {
    const shifts = items.map(() => 0);
    for (let round = 0; round < rounds; round++) {
      let changed = false;
      eachPair((a, b) => {
        if (blocks[a] === blocks[b]) return;
        const extra = need(a, b);
        // 取整，免得坐标带上小数；差一点点不算，免得每次多出 1
        const wanted = extra === null ? 0 : Math.ceil(shifts[blocks[a]] + extra - 0.01);
        if (wanted <= shifts[blocks[b]]) return;
        shifts[blocks[b]] = wanted;
        changed = true;
      });
      if (!changed) return blocks.map((block) => shifts[block]);
    }
    return null;
  };
  const blocks = blocksOf(items, main, cross);
  // 一块里自己就有上下之分、上面那个又变大了：这一块不能再一起动，拆开各让各的
  const broken = new Set<number>();
  eachPair((a, b) => {
    if (blocks[a] === blocks[b] && (need(a, b) ?? 0) > 0) broken.add(blocks[a]);
  });
  const single = items.map((_, index) => index);
  // 两块互相排在对方后面时会没完没了地推，那就全拆开：一个个按先后推，一轮就能推完
  return (
    solve(
      blocks.map((block, index) => (broken.has(block) ? index : block)),
      20,
    ) ?? solve(single, 2)!
  );
}

/** 同一层里的每一个要挪多少，才能让开变大的那些。原来不重叠的，挪完也不重叠 */
export function planReflow(boxes: readonly ReflowItem[]): Vector[] {
  const sides = ["left", "top", "right", "bottom"] as const;
  const items = boxes.map(({ old, now }) => ({
    old: sides.every((side) => Math.abs(old[side] - now[side]) <= SAME) ? now : old,
    now,
  }));
  if (items.every(({ old, now }) => old === now)) return items.map(() => Vector.getZero());
  // 原来并排的先左右让开，左右定下来以后再看谁在谁下面
  const beside = (a: number, b: number) => meets(vertical(items[a].old), vertical(items[b].old));
  const right = pushAlong(items, horizontal, vertical, beside);
  const placed = items.map(({ now }, index) => ({ start: now.left + right[index], end: now.right + right[index] }));
  // 长框折行以后变窄了，原来在它下面的还算在它下面：一行里只有几个往下走，行就散了
  const under = (a: number, b: number) =>
    meets(placed[a], placed[b]) || meets(horizontal(items[a].old), horizontal(items[b].old));
  const down = pushAlong(items, vertical, horizontal, under);
  return items.map((_, index) => new Vector(right[index], down[index]));
}

/** 很早的文件没存分组的框：按分组包住内容的规矩（四周留白 30，有名字时上面再加 50），由里面的东西倒推 */
function boundsAround(section: Section, inside: readonly Box[]): Box | null {
  if (!inside.length) return null;
  const left = Math.min(...inside.map((box) => box.left)) - 30;
  const nameWidth = getTextSize(section.text, Renderer.FONT_SIZE).x + Renderer.NODE_PADDING * 2;
  return {
    left,
    top: Math.min(...inside.map((box) => box.top)) - (section.text === "" ? 30 : 80),
    right: Math.max(...inside.map((box) => box.right + 30), left + nameWidth),
    bottom: Math.max(...inside.map((box) => box.bottom)) + 30,
  };
}

function subtree(entity: Entity): Entity[] {
  return entity instanceof Section ? [entity, ...entity.children.flatMap(subtree)] : [entity];
}

/** 涂鸦画在卡片上，背景图垫在卡片底下，都不占地方 */
const takesRoom = (entity: Entity) =>
  !(entity instanceof PenStroke) && !(entity instanceof ImageNode && entity.isBackground);

const innermostFirst = ({ stageManager }: Project) =>
  [...stageManager.getSections()].sort((a, b) => b.sectionDepth - a.sectionDepth);

/** 变大的把别的让开，before 是变大之前各自在哪里 */
function reflow(project: Project, before: ReadonlyMap<Entity, Box>): void {
  const moved = new Map<Entity, Vector>();
  const shift = (entity: Entity, delta: Vector) => {
    if (delta.x === 0 && delta.y === 0) return;
    for (const each of subtree(entity)) {
      CopyEngineUtils.rawShiftEntity(each, delta);
      moved.set(each, (moved.get(each) ?? Vector.getZero()).add(delta));
    }
  };
  /** 涂鸦画在哪张卡片上就跟着哪张走；没压着卡片的看压着哪个分组 */
  const under = (stroke: PenStroke): Vector => {
    const box = before.get(stroke)!;
    for (const onSection of [false, true]) {
      let most = 0;
      let best: Entity | undefined;
      for (const [entity, old] of before) {
        if (entity instanceof PenStroke || entity instanceof Section !== onSection) continue;
        const area = overlapArea(box, old);
        if (area > most) [best, most] = [entity, area];
      }
      if (best) return moved.get(best) ?? Vector.getZero();
    }
    return Vector.getZero();
  };

  const layOut = (siblings: readonly Entity[]) => {
    const cards = siblings.filter(takesRoom);
    const items = cards.map((entity) => {
      const old = before.get(entity)!;
      const now = boxOf(entity);
      if (!(entity instanceof Section && entity.isCollapsed)) return { old, now };
      // 折叠时看得见的小框放在整个框的正中间：里面变高了，它还留在原来的地方
      const home = new Vector(
        (old.left + old.right - now.left - now.right) / 2,
        (old.top + old.bottom - now.top - now.bottom) / 2,
      );
      if (Math.abs(home.x) > SAME || Math.abs(home.y) > SAME) shift(entity, home);
      const box = boxOf(entity);
      return { old: box, now: box };
    });
    planReflow(items).forEach((delta, index) => shift(cards[index], delta));
    for (const entity of siblings) if (entity instanceof PenStroke) shift(entity, under(entity));
  };

  // 先排最里层的：里面让开了框才会变大，再轮到外面一层让
  for (const section of innermostFirst(project)) {
    layOut(section.children);
    section.adjustLocationAndSize();
  }
  layOut(project.stageManager.getTopLevelEntities());
  project.stageManager.updateReferences();
}

/** 写着写着变大、已经盖到了右边或下面的别的卡片：按没盖住时算占多大，它们才算排在右边、下面 */
function uncovered({ left, top, right, bottom }: Box, others: readonly Box[]): Box {
  for (const card of others) {
    if (overlapArea({ left, top, right, bottom }, card) === 0) continue;
    const isBeside = card.left > left && (card.top <= top || right - card.left <= bottom - card.top);
    if (isBeside) right = Math.max(left + 1, card.left - KEEP_GAP);
    else if (card.top > top) bottom = Math.max(top + 1, card.top - KEEP_GAP);
  }
  return { left, top, right, bottom };
}

/**
 * 点一下就会让卡片变大、或者拆成几张的改动放在 change 里：改完以后新压到的往右、往下让开，分组跟着变大。
 * change 返回新加的卡片各是从哪张拆出来的；拆的时候，原来就盖着的也让开。
 */
export function changeCards(project: Project, change: () => [piece: Entity, whole: Entity][]): void {
  const { stageManager } = project;
  const before = new Map(stageManager.getEntities().map((entity) => [entity, boxOf(entity)]));
  const pieces = change();
  for (const whole of new Set(pieces.map(([, whole]) => whole))) {
    for (let entity: Entity | null = whole; entity; entity = entity.parentSection) {
      const siblings = entity.parentSection?.children ?? stageManager.getTopLevelEntities();
      const others = siblings.filter((other) => other !== entity && takesRoom(other));
      before.set(
        entity,
        uncovered(
          before.get(entity)!,
          others.map((other) => before.get(other)).filter((box) => !!box),
        ),
      );
    }
  }
  for (const [piece, whole] of pieces) before.set(piece, before.get(whole)!);
  reflow(project, before);
}

/**
 * 白板读进来以后跑一次。返回再存盘会不会换掉文件里旧的排法：有卡片和文件里存的不一样大，或者还量不出多大。
 * 不能放进 deserialize：撤销、粘贴也走那里，那时候不该挪东西。
 */
export async function reflowOpenedBoard(project: Project, saved: SavedBoxes): Promise<boolean> {
  const { stageManager } = project;
  // 公式的大小要等画出来才知道，画完就往下走。
  // 等不到的先照旧的大小放，不能按还没画出来的样子去推别的；它们画出来以后不会再排一次，所以多等一会儿
  const unmeasured = await project.getService("inlineMath")?.whenMeasured(10_000);
  if (unmeasured?.length) keepSavedSizes(project, saved, unmeasured);
  const entities = stageManager.getEntities();
  for (const entity of entities) if (entity instanceof FileCardNode) entity.refitCaption();
  const resized = entities.some((entity) => {
    const old = !(entity instanceof Section) && saved.get(entity.uuid);
    if (!old) return false;
    const { size } = entity.collisionBox.getRectangle();
    return Math.abs(size.x - old.right + old.left) > SAME || Math.abs(size.y - old.bottom + old.top) > SAME;
  });
  if (!resized) return !!unmeasured?.length;

  const before = new Map(entities.map((entity) => [entity, saved.get(entity.uuid) ?? boxOf(entity)]));
  for (const section of innermostFirst(project)) {
    if (saved.has(section.uuid)) continue;
    const box = boundsAround(
      section,
      section.children.map((child) => before.get(child) ?? boxOf(child)),
    );
    if (box) before.set(section, box);
  }
  reflow(project, before);
  return true;
}
