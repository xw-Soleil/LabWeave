import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { isBundledCanvasFont, resolveFont, setCanvasFont } from "@/utils/font";
import { MaxSizeCache, Vector, type Color } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { textNodeLookOf } from "./CardLook";
import type { FormulaSegment } from "./InlineMath";
import type { RichTextFragment, RichTextLayout, RichTextLine } from "./RichTextLayout";

/** 框里的字用什么颜色：没设底色时用主题的文字色，设了就用同色系很深的字，底色深时用白字 */
export function textColorOf(project: Project, node: TextNode): Color {
  return textNodeLookOf(project, node).text;
}

/** 框被拉高时，整段文字上下平分多出的高度。量框时仍用原来的最小内边距。 */
export function textBlockPadding(node: TextNode, layout: RichTextLayout): Vector {
  const padding = node.getPadding();
  return new Vector(padding.x, Math.max(padding.y, (node.rectangle.height - layout.height) / 2));
}

/** 居中、靠右时这一行整个往右挪多少 */
export function lineOffset(node: TextNode, layout: RichTextLayout, line: RichTextLine): number {
  const isDisplayBlock = line.fragments.length === 1 && line.fragments[0].type === "display";
  if (isDisplayBlock || node.textAlign === "left") return 0;
  const contentWidth = Math.max(layout.width, node.rectangle.width - node.getPadding().x * 2);
  return node.textAlign === "center" ? (contentWidth - line.width) / 2 : contentWidth - line.width;
}

type DrawFormula = (fragment: RichTextFragment & FormulaSegment, location: Vector, scale: number) => void;

const centerOffsets = new MaxSizeCache<string, number>(100);

/** Canvas 的 middle 按字体框定位。按字体测一次字形中心，同一段各行共用，避免随标点和加粗上下跳动。 */
function textCenterOffset(project: Project, node: TextNode): number {
  if (isBundledCanvasFont(node.fontFamily, node.fontWeight)) return 0;
  const sample = /\p{Script=Han}/u.test(node.text) ? "中间" : "H";
  const font = resolveFont(100, node.fontFamily, node.fontWeight);
  const key = font + sample;
  const cached = centerOffsets.get(key);
  if (cached !== undefined) return cached;
  const ctx = project.canvas.ctx;
  ctx.save();
  setCanvasFont(ctx, font);
  ctx.textBaseline = "middle";
  const { actualBoundingBoxAscent, actualBoundingBoxDescent } = ctx.measureText(sample);
  ctx.restore();
  const offset = (actualBoundingBoxAscent - actualBoundingBoxDescent) / 200;
  const result = Number.isFinite(offset) ? offset : 0;
  centerOffsets.set(key, result);
  return result;
}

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
    node.rectangle.location.add(textBlockPadding(node, layout)).add(new Vector(0, node.getFontSize() / 4)),
  );
  if (Settings.textIntegerLocationAndSizeRender) {
    origin = origin.toInteger();
    fontSize = Math.round(fontSize);
  }
  if (fontSize <= 0 || !Number.isFinite(fontSize)) return;
  const scale = fontSize / node.getFontSize();
  const centerOffset = textCenterOffset(project, node);
  for (const line of layout.lines) {
    const offset = lineOffset(node, layout, line);
    // 公式混排已有实测基线，保留它和相邻文字的相对位置。
    const shift = line.fragments.every((part) => part.type === "text") ? centerOffset : 0;
    for (const fragment of line.fragments) {
      const top = line.y + line.baseline - fragment.height + fragment.descent + shift * fragment.height;
      const location = origin.add(new Vector((fragment.x + offset) * scale, (top - node.getFontSize() / 4) * scale));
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

/** 一行字画成一条淡淡的横条，标题的粗一点、深一点。line 是这行字占的地方（世界坐标），横条在它的正中 */
export function renderTextBar(project: Project, line: Rectangle, fontSize: number, color: Color, heading: boolean) {
  const height = (heading ? 0.62 : 0.42) * fontSize * project.camera.currentScale;
  if (height < 0.6 || line.width <= 0) return;
  const { location, size } = project.renderer.transformWorld2View(line);
  const bar = color.toNewAlpha(heading ? 0.5 : 0.24);
  project.shapeRenderer.renderRect(
    new Rectangle(location.add(new Vector(0, (size.y - height) / 2)), new Vector(size.x, height)),
    bar,
    bar,
    0,
    height / 2,
  );
}

/** 排好的一行画成横条，origin 是整段的左上角（世界坐标） */
export function renderLineBar(project: Project, origin: Vector, line: RichTextLine, fontSize: number, color: Color) {
  if (!line.fragments.length) return;
  const left = line.fragments[0].x;
  const area = new Rectangle(origin.add(new Vector(left, line.y)), new Vector(line.width - left, line.height));
  renderTextBar(project, area, fontSize, color, !!line.heading);
}

/** 字小到认不出时，用淡淡的横条代替每行字：看得出有几行、哪里是标题，又不会糊成一片 */
export function renderTextBars(project: Project, node: TextNode, layout: RichTextLayout, color: Color): void {
  const origin = node.rectangle.location.add(textBlockPadding(node, layout));
  for (const line of layout.lines) {
    const start = origin.add(new Vector(lineOffset(node, layout, line), 0));
    renderLineBar(project, start, line, node.getFontSize(), color);
  }
}
