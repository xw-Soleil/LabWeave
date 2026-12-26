import type { Project } from "@/core/Project";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { getTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import {
  borderWidthOf,
  cardLookOf,
  onCanvas,
  renderCard,
  sectionBorder,
  sectionFill,
  sectionInk,
  sectionRadius,
  sectionWash,
} from "./CardLook";
import {
  findRaisedBar,
  isSectionWashed,
  measureSectionTitle,
  SECTION_LABEL_LINE_HEIGHT,
  SECTION_TITLE_WEIGHT,
  sectionNameOf,
  WASH_ALPHA,
  washingSectionOf,
  type SectionBar,
  type SectionLabel,
} from "./SectionNames";

const frameOf = (project: Project, section: Section) =>
  new Rectangle(
    project.renderer.transformWorld2View(section.rectangle.location),
    section.rectangle.size.multiply(project.camera.currentScale),
  );

/** 蒙在整个分组上的那层半透明底色 */
const washOf = (project: Project, section: Section) =>
  sectionWash(project.stageStyleManager.currentStyle, section.color, WASH_ALPHA);

/** 分组的底色连同外层分组的一起叠在画布上，看上去是什么颜色；washed 时上面还蒙着一层 */
function tint(project: Project, section: Section, washed = false): Color {
  const style = project.stageStyleManager.currentStyle;
  const layers = washed ? [washOf(project, section)] : [];
  for (let at: Section | null = section; at; at = at.parentSection) layers.unshift(sectionFill(style, at.color));
  return onCanvas(style, ...layers);
}

/** 只画框最上面、到 bottom 为止的一条；从完整的外框里裁，圆角才和框对得上 */
function clipTop(project: Project, frame: Rectangle, bottom: number, margin: number, draw: () => void) {
  const { ctx } = project.canvas;
  ctx.save();
  ctx.beginPath();
  ctx.rect(frame.left - margin, frame.top - margin, frame.width + margin * 2, bottom - frame.top + margin);
  ctx.clip();
  draw();
  ctx.restore();
}

/** 框的边线；fill 是同时填进去的颜色 */
export function renderSectionFrame(project: Project, section: Section, fill: Color = Color.Transparent) {
  const { color, borderStyle } = section;
  const frame = frameOf(project, section);
  const border = sectionBorder(project.stageStyleManager.currentStyle, color, borderStyle);
  const width = borderWidthOf(project);
  const radius = sectionRadius(project);
  if (borderStyle === "dashed") {
    const dash = Math.max(6, 12 * project.camera.currentScale);
    project.shapeRenderer.renderDashedRect(frame, fill, border, width, radius, dash);
  } else {
    project.shapeRenderer.renderRect(frame, fill, border, width, radius);
  }
}

/** 卡片下面的底色。折叠起来的分组画成一张卡片，不用再铺 */
export function renderSectionBackground(project: Project, section: Section) {
  if (section.isCollapsed || section.isHiddenBySectionCollapse) return;
  project.shapeRenderer.renderRect(
    frameOf(project, section),
    sectionFill(project.stageStyleManager.currentStyle, section.color),
    Color.Transparent,
    0,
    sectionRadius(project),
  );
}

function renderBarText(project: Project, section: Section, bar: SectionBar, weight: string) {
  if (section.isEditingTitle) return;
  project.textRenderer.renderText(
    bar.text,
    new Vector(bar.left, bar.middle - bar.size / 2),
    bar.size,
    sectionInk(project.stageStyleManager.currentStyle, section.color, tint(project, section)),
    undefined,
    weight,
  );
}

/**
 * 和框一起画、会被连线和涂鸦盖住的那一层：边线，近处的名字。
 * 返回 true 表示名字要等所有卡片和连线画完再画（renderSectionName）
 */
export function renderSectionBody(project: Project, section: Section): boolean {
  renderSectionFrame(project, section);
  if (washingSectionOf(project, section)) return false;
  if (isSectionWashed(project, section)) return true;
  const { bar, weight } = sectionNameOf(project, section);
  if (bar?.raised || bar?.veiled) return true;
  if (bar) renderBarText(project, section, bar, weight);
  return false;
}

function renderWash(project: Project, section: Section) {
  const color = washOf(project, section);
  project.shapeRenderer.renderRect(frameOf(project, section), color, Color.Transparent, 0, sectionRadius(project));
}

/** 写在半透明底色上的名字，描一圈底色，和透出来的卡片分得开 */
function renderWashedText(project: Project, section: Section, { lines, center, size }: SectionLabel, weight: string) {
  if (section.isEditingTitle) return;
  const base = tint(project, section, true);
  project.textRenderer.renderMultiLineTextFromCenterWithStroke(
    lines.join("\n"),
    center,
    size,
    sectionInk(project.stageStyleManager.currentStyle, section.color, base),
    base,
    Infinity,
    SECTION_LABEL_LINE_HEIGHT,
    undefined,
    weight,
    4 / size,
  );
}

/**
 * 盖在卡片和连线上面的那一层：蒙上的底色和中间的名字、比平时高的名字条。用不着这一层时返回 false。
 * @param raised 只画停在画布上边的名字条；它要连卡片角上的标记一起盖住，等标记画完再画
 */
export function renderSectionName(project: Project, section: Section, raised: boolean): boolean {
  const { bar, label, weight } = sectionNameOf(project, section);
  if (raised !== (bar?.raised ?? false)) return false;
  if (isSectionWashed(project, section)) {
    renderWash(project, section);
    if (label) renderWashedText(project, section, label, weight);
    return true;
  }
  if (bar?.veiled) {
    clipTop(project, frameOf(project, section), bar.rect.bottom, 0, () => renderWash(project, section));
    const center = new Vector(bar.left + getTextSize(bar.text, bar.size, undefined, weight).x / 2, bar.middle);
    renderWashedText(project, section, { lines: [bar.text], center, size: bar.size }, weight);
    return true;
  }
  if (!bar?.raised) return false;
  const { rect } = bar;
  const border = project.stageStyleManager.currentStyle.StageObjectBorder;
  clipTop(project, frameOf(project, section), rect.bottom, 2, () =>
    renderSectionFrame(project, section, tint(project, section)),
  );
  project.curveRenderer.renderSolidLine(
    new Vector(rect.left, rect.bottom),
    new Vector(rect.right, rect.bottom),
    border.toNewAlpha(0.16),
    1,
  );
  renderBarText(project, section, bar, weight);
  return true;
}

const HINT_SIZE = 13;

/** 名字没写全的分组，鼠标移上去时在旁边写出全名 */
export function renderCutNameHint(project: Project) {
  // 画的是导出的图片、缩略图时没有鼠标
  if (project.renderer.forSnapshot || !project.canvas.element.isConnected) return;
  const mouse = MouseLocation.vector();
  // 几条名字条会叠在一起，看得见的是最上面那条；没有停靠的再找平时的名字条、蒙着的分组
  const section =
    findRaisedBar(project, project.renderer.transformView2World(mouse)) ??
    project.stageManager.getSections().find((candidate) => {
      if (candidate.isCollapsed || candidate.isHiddenBySectionCollapse) return false;
      if (!frameOf(project, candidate).isPointIn(mouse) || washingSectionOf(project, candidate)) return false;
      return isSectionWashed(project, candidate) || !!sectionNameOf(project, candidate).bar?.rect.isPointIn(mouse);
    });
  if (!section || section.isEditingTitle || !sectionNameOf(project, section).cut) return;
  const size = measureSectionTitle(section.text, HINT_SIZE).add(new Vector(20, 12));
  const { w, h } = project.renderer;
  const place = new Vector(
    Math.max(8, Math.min(mouse.x + 14, w - size.x - 8)),
    Math.max(8, Math.min(mouse.y + 18, h - size.y - 8)),
  );
  const look = cardLookOf(project, Color.Transparent);
  renderCard(project, new Rectangle(place, size), look, { radius: 6, borderWidth: 1 });
  project.textRenderer.renderText(
    section.text,
    place.add(new Vector(10, 6)),
    HINT_SIZE,
    look.text,
    undefined,
    SECTION_TITLE_WEIGHT,
  );
}
