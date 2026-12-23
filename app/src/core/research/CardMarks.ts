import type { Project } from "@/core/Project";
import { Settings } from "@/core/service/Settings";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { getTextSize } from "@/utils/font";
import { Color, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import type { CardLook } from "./CardLook";
import { renderTextBar } from "./RichTextRenderer";

/*
 * 卡片上写种类的那一小行：线条图标加两个字（PDF、笔记、想法……），用那一种的颜色；
 * 还有各种卡片共用的折行文字、灰色小字和细线。尺寸都是世界坐标。
 */
export const MARK_HEIGHT = 16;
export const MARK_FONT_SIZE = 12;
/** 种类后面再写别的字时隔多远 */
export const MARK_GAP = 8;
const MARK_FONT_WEIGHT = "500";
const ICON_SIZE = 13;
const ICON_GAP = 5;

/** 取自 lucide（ISC 许可），24×24 的线条图。画布上用不了图标组件，只能把线条抄在这里 */
const ICONS = {
  file: "M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7ZM14 2v4a2 2 0 0 0 2 2h4M16 13H8M16 17H8",
  image:
    "M5 3h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM11 9a2 2 0 1 1-4 0 2 2 0 0 1 4 0ZM21 15l-3.086-3.086a2 2 0 0 0-2.828 0L6 21",
  bulb: "M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5M9 18h6M10 22h4",
  todo: "M4 5h4a1 1 0 0 1 1 1v4a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1ZM3 17l2 2 4-4M13 6h8M13 12h8M13 18h8",
} as const;

export type CardIcon = keyof typeof ICONS;

const MARKS = {
  pdf: { icon: "file", color: new Color(165, 64, 47) },
  markdown: { icon: "file", color: new Color(58, 95, 158) },
  image: { icon: "image", color: new Color(46, 110, 76) },
  idea: { icon: "bulb", color: new Color(143, 90, 8) },
  question: { icon: "bulb", color: new Color(122, 63, 168) },
  todo: { icon: "todo", color: new Color(28, 115, 80) },
} as const satisfies Record<string, { icon: CardIcon; color: Color }>;

export type CardKind = keyof typeof MARKS;
export const isCardKind = (kind: string): kind is CardKind => kind in MARKS;

/** 卡片的颜色，加上里面的字这会儿是照写，还是每行只画一条横条 */
export interface CardInk extends CardLook {
  bars: boolean;
}

/** 字小到认不出，或者上面蒙着分组的名字时只画横条，和文字框一样 */
export const cardInkOf = (project: Project, card: Entity, look: CardLook): CardInk => ({
  ...look,
  bars:
    MARK_FONT_SIZE * project.camera.currentScale <= Settings.ignoreTextNodeTextRenderLessThanFontSize ||
    project.sectionMethods.isEntityCoveredByBigTitleSection(card),
});

const paths = new Map<CardIcon, Path2D>();

/** 画一个图标，location 是左上角 */
export function renderCardIcon(project: Project, icon: CardIcon, location: Vector, size: number, color: Color): void {
  let path = paths.get(icon);
  if (!path) paths.set(icon, (path = new Path2D(ICONS[icon])));
  const { ctx } = project.canvas;
  const { x, y } = project.renderer.transformWorld2View(location);
  const scale = (size * project.camera.currentScale) / 24;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.strokeStyle = color.toString();
  ctx.stroke(path);
  ctx.restore();
}

/** 说明、页数、出处这些小字 */
export const quietInk = ({ text }: CardLook): Color => text.toNewAlpha(text.a * 0.73);

/**
 * 写上种类，返回占了多宽。白卡片上用这一种的本色，深色主题、设了颜色的卡片上往字的颜色靠才看得清。
 * 返回值先存下来再算：直接写在加号左边的话，编译时的运算符重载插件会把它重复执行，字叠着画几遍会变深。
 */
export function renderCardMark(project: Project, kind: CardKind, label: string, location: Vector, look: CardInk) {
  const { icon, color: ownColor } = MARKS[kind];
  const color = look.fill.equals(Color.White) ? ownColor : mixColors(ownColor, look.text, 0.5);
  const left = ICON_SIZE + ICON_GAP;
  const width = left + smallTextWidth(label, MARK_FONT_WEIGHT);
  if (look.bars) {
    renderTextBar(project, new Rectangle(location, new Vector(width, MARK_HEIGHT)), MARK_FONT_SIZE, color, true);
    return width;
  }
  renderCardIcon(project, icon, location.add(new Vector(0, (MARK_HEIGHT - ICON_SIZE) / 2)), ICON_SIZE, color);
  renderSmallText(project, label, location.add(new Vector(left, 0)), look, { color, weight: MARK_FONT_WEIGHT });
  return width;
}

export const smallTextWidth = (text: string, weight?: string): number =>
  getTextSize(text, MARK_FONT_SIZE, undefined, weight).x;

/** 和种类一样大的一行字。给了 room 的，放不下时省略 */
export function renderSmallText(
  project: Project,
  text: string,
  location: Vector,
  look: CardInk,
  { color = quietInk(look), weight, room }: { color?: Color; weight?: string; room?: number } = {},
): void {
  if (look.bars) {
    const size = new Vector(Math.min(smallTextWidth(text, weight), room ?? Infinity), MARK_HEIGHT);
    renderTextBar(project, new Rectangle(location, size), MARK_FONT_SIZE, color, false);
    return;
  }
  const scale = project.camera.currentScale;
  const at = project.renderer.transformWorld2View(location.add(new Vector(0, (MARK_HEIGHT - MARK_FONT_SIZE) / 2)));
  if (room === undefined) {
    project.textRenderer.renderText(text, at, MARK_FONT_SIZE * scale, color, undefined, weight);
  } else {
    project.textRenderer.renderFittedText(text, at, MARK_FONT_SIZE * scale, room * scale, color, undefined, weight);
  }
}

export interface CardTextShape {
  fontSize: number;
  /** 一行占多高 */
  lineHeight: number;
  width: number;
  maxLines: number;
  color?: Color;
  /** 粗的是标题 */
  weight?: string;
}

/** 这一段折成哪几行。照世界坐标的字号折，和缩放无关 */
export const cardTextLines = (
  project: Project,
  text: string,
  { fontSize, width, maxLines, weight }: CardTextShape,
): string[] => project.textRenderer.layoutClampedLines(text, fontSize, width, maxLines, undefined, weight);

/** 从 location 起写折好行的一段，超过 maxLines 行的省略 */
export function renderCardText(
  project: Project,
  text: string,
  location: Vector,
  look: CardInk,
  shape: CardTextShape,
): void {
  const { fontSize, lineHeight, width, maxLines, color = look.text, weight } = shape;
  if (look.bars) {
    cardTextLines(project, text, shape).forEach((line, index) => {
      const size = new Vector(getTextSize(line, fontSize, undefined, weight).x, lineHeight);
      const area = new Rectangle(location.add(new Vector(0, index * lineHeight)), size);
      renderTextBar(project, area, fontSize, color, weight !== undefined);
    });
    return;
  }
  const scale = project.camera.currentScale;
  project.textRenderer.renderClampedMultiLineText(
    text,
    project.renderer.transformWorld2View(location.add(new Vector(0, (lineHeight - fontSize) / 2))),
    fontSize * scale,
    width * scale,
    color,
    lineHeight / fontSize,
    maxLines,
    undefined,
    weight,
  );
}

/** 卡片里上下两块之间的细线，缩得再小也有 1 像素 */
export function renderCardDivider(project: Project, location: Vector, width: number, { fill, text }: CardLook): void {
  const scale = project.camera.currentScale;
  project.shapeRenderer.renderRect(
    new Rectangle(project.renderer.transformWorld2View(location), new Vector(width * scale, Math.max(1, scale))),
    mixColors(fill, text, 0.1),
    Color.Transparent,
    0,
  );
}
