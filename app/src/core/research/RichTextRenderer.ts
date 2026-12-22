import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { colorInvert, Vector, type Color } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { FormulaSegment } from "./InlineMath";
import type { RichTextFragment, RichTextLayout, RichTextLine } from "./RichTextLayout";

/** 框里的字用什么颜色：有底色时和底色反着来，没有就和画布反着来 */
export function textColorOf(project: Project, node: TextNode): Color {
  return colorInvert(node.color.a === 1 ? node.color : project.stageStyleManager.currentStyle.Background);
}

/** 居中、靠右时这一行整个往右挪多少 */
export function lineOffset(node: TextNode, layout: RichTextLayout, line: RichTextLine): number {
  const isDisplayBlock = line.fragments.length === 1 && line.fragments[0].type === "display";
  if (isDisplayBlock || node.textAlign === "left") return 0;
  const contentWidth = Math.max(layout.width, node.rectangle.width - node.getPadding() * 2);
  return node.textAlign === "center" ? (contentWidth - line.width) / 2 : contentWidth - line.width;
}

type DrawFormula = (fragment: RichTextFragment & FormulaSegment, location: Vector, scale: number) => void;

/** 照排好的行把框里的字画出来；公式段交给 drawFormula，scale 是「文字框里的长度 → 屏幕上的长度」 */
export function renderRichText(
  project: Project,
  node: TextNode,
  layout: RichTextLayout,
  color: Color,
  drawFormula: DrawFormula = () => {},
): void {
  let fontSize = node.getFontSize() * project.camera.currentScale;
  let origin = project.renderer.transformWorld2View(
    node.rectangle.location.add(Vector.same(node.getPadding())).add(new Vector(0, node.getFontSize() / 4)),
  );
  if (Settings.textIntegerLocationAndSizeRender) {
    origin = origin.toInteger();
    fontSize = Math.round(fontSize);
  }
  if (fontSize <= 0 || !Number.isFinite(fontSize)) return;
  const scale = fontSize / node.getFontSize();
  for (const line of layout.lines) {
    const offset = lineOffset(node, layout, line);
    for (const fragment of line.fragments) {
      const location = origin.add(
        new Vector(
          (fragment.x + offset) * scale,
          (line.y + line.baseline - fragment.height + fragment.descent - node.getFontSize() / 4) * scale,
        ),
      );
      if (fragment.type !== "text") {
        drawFormula(fragment, location, scale);
        continue;
      }
      project.textRenderer.renderText(
        fragment.text,
        location,
        fragment.height * scale,
        color,
        node.fontFamily || undefined,
        node.getFontWeight(fragment.bold) || undefined,
      );
    }
  }
}

/** 字小到认不出时，用淡淡的横条代替每行字：看得出有几行、哪里是标题，又不会糊成一片 */
export function renderTextBars(project: Project, node: TextNode, layout: RichTextLayout, color: Color): void {
  const scale = project.camera.currentScale;
  const origin = project.renderer.transformWorld2View(node.rectangle.location.add(Vector.same(node.getPadding())));
  const bar = color.clone();
  for (const line of layout.lines) {
    if (!line.fragments.length) continue;
    const start = line.fragments[0].x + lineOffset(node, layout, line);
    const height = (line.heading ? 0.62 : 0.42) * node.getFontSize() * scale;
    if (height < 0.6) continue;
    bar.a = line.heading ? 0.5 : 0.24;
    project.shapeRenderer.renderRect(
      new Rectangle(
        origin.add(new Vector(start * scale, (line.y + line.height / 2) * scale - height / 2)),
        new Vector((line.width - line.fragments[0].x) * scale, height),
      ),
      bar,
      bar,
      0,
      height / 2,
    );
  }
}
