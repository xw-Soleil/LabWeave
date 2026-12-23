import type { Project } from "@/core/Project";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { changeCards } from "./CardReflow";
import { splitAtHeadings } from "./RichTextLayout";

/**
 * 把写着几节的框按标题拆开：前面的总标题留在原来的框里（连着它的线都不动），
 * 每一节各成一个框，在右边从上到下排好，用线连过去。
 * 没有总标题时，第一节留在原来的框里，其余的排在下面，不连线。
 */
export function splitTextNode(project: Project, node: TextNode): void {
  const split = splitAtHeadings(node.text);
  if (!split) return;
  const hasTitle = split.title !== "";
  const [own, ...others] = hasTitle ? [split.title, ...split.parts] : split.parts;
  const { left, top } = node.rectangle;
  const gap = node.getFontSize();
  let parts: TextNode[] = [];

  changeCards(project, () => {
    node.rename(own);
    const x = hasTitle ? node.rectangle.right + gap * 3 : left;
    let y = hasTitle ? top : node.rectangle.bottom + gap;
    parts = others.map((text) => {
      const part = new TextNode(project, {
        text,
        collisionBox: new CollisionBox([new Rectangle(new Vector(x, y), node.rectangle.size.clone())]),
        color: node.color.clone(),
        sizeAdjust: node.sizeAdjust === "manual" ? "manual" : "auto",
        fontScaleLevel: node.fontScaleLevel,
        fontFamily: node.fontFamily,
        fontWeight: node.fontWeight,
        borderStyle: node.borderStyle,
        textAlign: node.textAlign,
      });
      y = part.rectangle.bottom + gap;
      project.stageManager.add(part);
      return part;
    });
    if (hasTitle) {
      // 总标题对着右边这一列的中间
      node.moveTo(new Vector(left, Math.max(top, (top + y - gap - node.rectangle.height) / 2)));
      for (const part of parts) {
        project.nodeConnector.connectConnectableEntity(node, part, "", [0.01, 0.5], [0.99, 0.5]);
      }
    }
    if (node.parentSection) project.sectionInOutManager.goInSection(parts, node.parentSection);
    return parts.map((part) => [part, node]);
  });

  project.stageManager.clearSelectAll();
  for (const each of [node, ...parts]) each.isSelected = true;
  project.historyManager.recordStep();
}
