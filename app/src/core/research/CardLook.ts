import type { Project } from "@/core/Project";
import type { StageStyle } from "@/core/service/feedbackService/stageStyle/stageStyle";
import type { StageObject } from "@/core/stage/stageObject/abstract/StageObject";
import type { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { superellipseRect } from "@/utils/superellipse";
import { Color, colorInvert, LruCache, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

export interface CardLook {
  fill: Color;
  border: Color;
  text: Color;
}

type StyleColors = Pick<StageStyle, "Background" | "StageObjectBorder"> & Partial<StageStyle>;
type BorderStyle = "solid" | "dashed" | "none";

interface Palette {
  dark: boolean;
  canvas: Color;
  ink: Color;
  /** 没设颜色的卡片 */
  plain: CardLook;
  heading?: CardLook;
  edge: Color;
  edgeText: Color;
  tinted: LruCache<string, CardLook>;
}

const brightness = ({ r, g, b }: Color) => 0.2126 * r + 0.7152 * g + 0.0722 * b;
const isDark = (color: Color) => colorInvert(color).equals(Color.White);
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

function hsl(h: number, s: number, l: number): Color {
  const reach = s * Math.min(l, 1 - l);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - reach * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return new Color(channel(0), channel(8), channel(4));
}

/** 主题对象换了才重算 */
const palettes = new WeakMap<StyleColors, Palette>();

function paletteOf(style: StyleColors): Palette {
  const known = palettes.get(style);
  if (known) return known;
  const canvas = style.Background.toSolid();
  const ink = style.StageObjectBorder.toSolid();
  const dark = isDark(canvas);
  // 有的主题文字色本来就浅，按同一个比例调出来的线会看不见：按和画布差多少来定
  const edgeRate = clamp(106 / Math.max(1, Math.abs(brightness(ink) - brightness(canvas))), 0.55, 1);
  const palette: Palette = {
    dark,
    canvas,
    ink,
    plain: {
      fill: style.CardFill ?? (dark ? mixColors(canvas, Color.White, 0.06) : Color.White),
      border: style.CardBorder ?? mixColors(canvas, ink, dark ? 0.15 : 0.11),
      text: style.CardText ?? mixColors(colorInvert(canvas), ink, 0.8),
    },
    heading:
      style.HeadingFill && style.HeadingBorder && style.HeadingText
        ? { fill: style.HeadingFill, border: style.HeadingBorder, text: style.HeadingText }
        : undefined,
    edge: style.EdgeMain ?? mixColors(canvas, ink, edgeRate),
    edgeText: style.CardText ?? mixColors(canvas, ink, Math.max(0.8, edgeRate)),
    tinted: new LruCache(200),
  };
  palettes.set(style, palette);
  return palette;
}

/** 写在这个底色上的字：浅底用同色系很深的字，底色越深字越接近黑；深底用白字 */
function inkOn(fill: Color): Color {
  if (isDark(fill)) return Color.White;
  const { h, s } = fill.rgbToHsl();
  return hsl(h, Math.min(0.6, s * 1.2), 0.06 + 0.14 * clamp((brightness(fill) - 150) / 60, 0, 1));
}

/** 这个颜色的卡片长什么样。半透明的颜色垫在卡片底色上，不透出画布的点阵 */
export function cardLook(style: StyleColors, color: Color): CardLook {
  const palette = paletteOf(style);
  if (color.a === 0) return palette.plain;
  const key = color.toString();
  let look = palette.tinted.get(key);
  if (!look) {
    const fill = mixColors(palette.plain.fill, color.toSolid(), color.a);
    const { h, s, l } = fill.rgbToHsl();
    // 深色主题上的深卡片、接近黑色的卡片，边往亮处调才看得见
    const border = l < 0.2 || (palette.dark && isDark(fill)) ? l + 0.12 : l - 0.09;
    look = { fill, border: hsl(h, s * 0.9, border), text: inkOn(fill) };
    palette.tinted.set(key, look);
  }
  return look;
}

export const cardLookOf = (project: Project, color: Color): CardLook =>
  cardLook(project.stageStyleManager.currentStyle, color);

/** 字号达到默认值的约 1.41 倍时用标题配色，不改变节点保存的颜色。 */
export function textNodeLookOf(project: Project, node: Pick<TextNode, "color" | "fontScaleLevel">): CardLook {
  const style = project.stageStyleManager.currentStyle;
  if (node.color.a === 0 && node.fontScaleLevel >= 1) {
    const palette = paletteOf(style);
    return palette.heading ?? palette.plain;
  }
  return cardLook(style, node.color);
}

/** 分组整个框的底色。半透明，套在里面的分组会比外层深一点 */
export function sectionFill(style: StyleColors, color: Color): Color {
  const { dark, ink } = paletteOf(style);
  if (color.a === 0) return style.SectionFill ?? ink.toNewAlpha(dark ? 0.06 : 0.045);
  return color.toNewAlpha(color.a * (dark ? 0.24 : 0.4));
}

/** 分组的边：实线只留淡淡一条，虚线要看得出是虚线 */
export function sectionBorder(style: StyleColors, color: Color, borderStyle: BorderStyle): Color {
  if (borderStyle === "none") return Color.Transparent;
  const dashed = borderStyle === "dashed";
  if (!dashed && color.a === 0 && style.SectionBorder) return style.SectionBorder;
  if (color.a === 0) return paletteOf(style).ink.toNewAlpha(dashed ? 0.35 : 0.08);
  return cardLook(style, color).border.toNewAlpha(dashed ? 1 : 0.5);
}

/** 缩得很小时蒙在整个分组上的那层颜色 */
export function sectionWash(style: StyleColors, color: Color, alpha: number): Color {
  if (color.a === 0 && style.SectionFill) return onCanvas(style, style.SectionFill).toNewAlpha(alpha);
  const { canvas, ink } = paletteOf(style);
  return (color.a === 0 ? mixColors(canvas, ink, 0.1) : color).toNewAlpha(alpha);
}

/** 在画布上一层一层叠上这些颜色以后，看上去是什么颜色 */
export function onCanvas(style: StyleColors, ...layers: Color[]): Color {
  return layers.reduce((base, layer) => mixColors(base, layer.toSolid(), layer.a), paletteOf(style).canvas);
}

/** 写在分组底色上的字。seen 是底色叠在画布上看上去的颜色 */
export function sectionInk(style: StyleColors, color: Color, seen: Color): Color {
  return color.a === 0 ? (style.SectionText ?? paletteOf(style).plain.text) : inkOn(seen);
}

/** 与绘制连线时的线宽保持一致，不随镜头缩放改变主次。 */
export function edgeColorOf(project: Project, { color, source }: { color: Color; source?: object }): Color {
  if (color.a !== 0) return color;
  const style = project.stageStyleManager.currentStyle;
  if (style.EdgeBranch && source && "getBorderWidth" in source && typeof source.getBorderWidth === "function") {
    if (source.getBorderWidth() <= 2) return style.EdgeBranch;
  }
  return paletteOf(style).edge;
}

/** 连线上的字比线深，小字才看得清 */
export const edgeTextColorOf = (project: Project, { color }: { color: Color }): Color =>
  color.a === 0 ? paletteOf(project.stageStyleManager.currentStyle).edgeText : color;

/** 连线在屏幕上有多粗。缩得再小也有 1 像素，不然看不出谁连着谁 */
export const edgeWidthOf = (project: Project, width: number): number =>
  Math.max(1, width * project.camera.currentScale);

/** 普通文本框和图片标题共用的白板字号。 */
export const DEFAULT_TEXT_SIZE = 32;

/** 文字框里的字离框边多远（按默认字号） */
export const TEXT_PADDING = { x: 14, y: 14 } as const;

/** 圆角和框一起按白板坐标缩放。固定屏幕半径会让放大后的框看起来像直角。 */
export const CORNER_RADIUS = 12;
export const SECTION_RADIUS = 20;
export const PICTURE_RADIUS = 10;

export const cornerRadius = (project: Project): number => CORNER_RADIUS * project.camera.currentScale;
export const sectionRadius = (project: Project): number => SECTION_RADIUS * project.camera.currentScale;
export const pictureRadius = (project: Project): number => PICTURE_RADIUS * project.camera.currentScale;

/** 拖放和删除的描边也要贴合各类卡片的外框。 */
export function entityRadius(project: Project, node: StageObject): number {
  if ("isCollapsed" in node) return sectionRadius(project);
  if ("imageLabel" in node) {
    if ("canCaption" in node) return node.canCaption ? pictureRadius(project) : cornerRadius(project);
    return node.imageLabel || ("isBackground" in node && !node.isBackground) ? pictureRadius(project) : 0;
  }
  return cornerRadius(project);
}

/** 卡片、分组的边线在屏幕上有多宽。缩得再小也有 1 像素 */
export const borderWidthOf = (project: Project): number => Math.max(1, 1.5 * project.camera.currentScale);

/** 几层错开的淡色叠成阴影。每张卡片都开 shadowBlur 的话，几百张时拖动画布会卡 */
const SHADOW = [
  { spread: 3, down: 4, alpha: 0.013 },
  { spread: 1.5, down: 2.5, alpha: 0.018 },
  { spread: 0.5, down: 1, alpha: 0.03 },
];

function renderShadow(project: Project, rect: Rectangle, radius: number) {
  const size = Math.min(1, project.camera.currentScale * 2);
  // 缩得很小时看不出来，不画
  if (size < 0.5) return;
  const { dark } = paletteOf(project.stageStyleManager.currentStyle);
  for (const { spread, down, alpha } of SHADOW) {
    const grow = spread * size;
    project.shapeRenderer.renderRect(
      new Rectangle(rect.location.add(new Vector(-grow, down * size - grow)), rect.size.add(Vector.same(grow * 2))),
      dark ? new Color(0, 0, 0, alpha * 5) : new Color(40, 38, 34, alpha),
      Color.Transparent,
      0,
      radius + grow,
    );
  }
}

export interface CardShape {
  radius?: number;
  borderStyle?: BorderStyle;
  borderWidth?: number;
}

/** 画一张空卡片：底、边、阴影。rect 是屏幕上的位置。设了颜色的不画阴影 */
export function renderCard(
  project: Project,
  rect: Rectangle,
  look: CardLook,
  { radius = cornerRadius(project), borderStyle = "solid", borderWidth = borderWidthOf(project) }: CardShape = {},
): void {
  const { plain, canvas, ink } = paletteOf(project.stageStyleManager.currentStyle);
  if (look.fill === plain.fill && borderStyle !== "none") renderShadow(project, rect, radius);
  if (borderStyle === "dashed") {
    // 虚线要看得出是虚线，比实线的边深
    const dash = look === plain ? mixColors(canvas, ink, 0.45) : mixColors(look.border, look.text, 0.35);
    const length = Math.max(4, 12 * project.camera.currentScale);
    project.shapeRenderer.renderDashedRect(rect, look.fill, dash, borderWidth, radius, length);
    return;
  }
  const border = borderStyle === "none" ? Color.Transparent : look.border;
  project.shapeRenderer.renderRect(rect, look.fill, border, borderWidth, radius);
}

/** 画一张卡片和里面的内容：内容裁在圆角里面；铺到边上的图会盖住边线，画完再描一遍 */
export function renderFilledCard(
  project: Project,
  rect: Rectangle,
  look: CardLook,
  { radius = cornerRadius(project), borderWidth = borderWidthOf(project) }: Omit<CardShape, "borderStyle">,
  renderContent: () => void,
): void {
  renderCard(project, rect, look, { radius, borderWidth });
  const { ctx } = project.canvas;
  ctx.save();
  try {
    ctx.beginPath();
    superellipseRect(ctx, rect.location.x, rect.location.y, rect.size.x, rect.size.y, radius);
    ctx.clip();
    renderContent();
  } finally {
    ctx.restore();
  }
  project.shapeRenderer.renderRect(rect, Color.Transparent, look.border, borderWidth, radius);
}
