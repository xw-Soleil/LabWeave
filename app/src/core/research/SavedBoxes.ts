import type { Project } from "@/core/Project";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { Box } from "./OverlapResolver";

/** 文件里存的位置和大小：文字框、文件卡片和分组，按 uuid */
export type SavedBoxes = ReadonlyMap<string, Box>;

/** 要在 deserialize 之前读：它会就地改掉这份数据 */
export function readSavedBoxes(stage: unknown): SavedBoxes {
  const boxes = new Map<string, Box>();
  const visit = (value: unknown) => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) return value.forEach(visit);
    const object = value as Record<string, unknown>;
    if (typeof object.uuid === "string") {
      // LatexNode 是旧的公式卡片，打开后变成文字框；FileCardNode 里图片带的说明，打开时也重新量
      const isMeasured = object._ === "TextNode" || object._ === "LatexNode" || object._ === "FileCardNode";
      const box = isMeasured
        ? savedBox(object.collisionBox)
        : object._ === "Section"
          ? // 从更早的 JSON 文件转过来的分组，框写在 collisionBox 里
            savedBox(object._collisionBoxNormal ?? object.collisionBox)
          : null;
      if (box) boxes.set(object.uuid, box);
    }
    visit(object.children);
    // 一个对象写在它第一次出现的地方：连线排在它连的卡片前面时，卡片整个写在连线里
    visit(object.associationList);
  };
  visit(stage);
  return boxes;
}

function savedBox(collisionBox: unknown): Box | null {
  const shapes = (collisionBox as { shapes?: unknown[] } | undefined)?.shapes;
  if (!Array.isArray(shapes)) return null;
  const xs: number[] = [];
  const ys: number[] = [];
  const add = (x: unknown, y: unknown) => {
    xs.push(Number(x));
    ys.push(Number(y));
  };
  for (const shape of shapes as Record<string, { x: number; y: number }>[]) {
    if (shape?.location && shape.size) {
      add(shape.location.x, shape.location.y);
      add(shape.location.x + shape.size.x, shape.location.y + shape.size.y);
    } else if (shape?.start && shape.end) {
      add(shape.start.x, shape.start.y);
      add(shape.end.x, shape.end.y);
    }
  }
  if (!xs.length || ![...xs, ...ys].every(Number.isFinite)) return null;
  return { left: Math.min(...xs), top: Math.min(...ys), right: Math.max(...xs), bottom: Math.max(...ys) };
}

/**
 * 现在量不准的文字框先按文件里存的大小放回去：命令行里没有字体，公式还没画出来时也不知道多大。
 * 照旧的大小存回文件，下次在界面里打开才看得出它该变大，才会给它让位置。
 */
export function keepSavedSizes(project: Project, saved: SavedBoxes, nodes: Iterable<TextNode>): void {
  for (const node of nodes) {
    const box = saved.get(node.uuid);
    if (!box) continue;
    // 定过宽度的留着现在的宽度：打开时就是照它折行的，命令行可能刚改过
    const width = node.sizeAdjust === "manual" ? node.rectangle.size.x : box.right - box.left;
    const size = new Vector(width, box.bottom - box.top);
    node.collisionBox.shapes[0] = new Rectangle(node.rectangle.location.clone(), size);
  }
  for (const section of [...project.stageManager.getSections()].sort((a, b) => b.sectionDepth - a.sectionDepth)) {
    section.adjustLocationAndSize();
  }
}

/** 命令行改完、存盘之前：文字变多、变高或变宽了的框也按原来的大小存，道理和上面一样 */
export function keepSavedSizesOfGrown(project: Project, saved: SavedBoxes): void {
  const grown = project.stageManager.getTextNodes().filter((node) => {
    const box = saved.get(node.uuid);
    if (!box) return false;
    const { x: width, y: height } = node.rectangle.size;
    return height > box.bottom - box.top || (node.sizeAdjust === "auto" && width > box.right - box.left);
  });
  if (grown.length) keepSavedSizes(project, saved, grown);
}
