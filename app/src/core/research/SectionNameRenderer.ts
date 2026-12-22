import type { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import type { Section } from "@/core/stage/stageObject/entity/Section";
import { getTextSize } from "@/utils/font";
import { Color, colorInvert, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import {
  findRaisedBar,
  isSectionWashed,
  SECTION_LABEL_LINE_HEIGHT,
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

/** 底色铺到这么实以后看上去是什么颜色；文字的黑白按它来定 */
function tint(project: Project, section: Section, alpha: number): Color {
  const background = project.stageStyleManager.currentStyle.Background.toNewAlpha(1);
  return section.color.a === 0 ? background : mixColors(background, section.color, alpha).toNewAlpha(1);
}

const bodyAlpha = (section: Section) =>
  Settings.sectionBackgroundFillMode === "full" ? Math.min(section.color.a, 0.5) : section.color.a;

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
  const scale = project.camera.currentScale;
  const frame = frameOf(project, section);
  const border = project.stageStyleManager.currentStyle.StageObjectBorder;
  const width = Math.max(section.parentSection ? 0 : 1, 2 * scale);
  const radius = Renderer.NODE_ROUNDED_RADIUS;
  if (section.borderStyle === "dashed") {
    project.shapeRenderer.renderDashedRect(frame, fill, border, width, radius, Math.max(6, 12 * scale));
  } else {
    const solid = section.borderStyle === "solid";
    project.shapeRenderer.renderRect(frame, fill, solid ? border : Color.Transparent, solid ? width : 0, radius);
  }
}

/** 卡片下面的底色。只填标题条时，条的高度跟着名字走 */
export function renderSectionBackground(project: Project, section: Section) {
  const frame = frameOf(project, section);
  const radius = Renderer.NODE_ROUNDED_RADIUS;
  if (Settings.sectionBackgroundFillMode === "full") {
    const color = section.color.toNewAlpha(bodyAlpha(section));
    project.shapeRenderer.renderRect(frame, color, Color.Transparent, 0, radius);
    return;
  }
  if (section.text === "") return;
  const usual = (Renderer.FONT_SIZE + Renderer.NODE_PADDING * 2) * project.camera.currentScale;
  clipTop(project, frame, Math.min(frame.top + usual, frame.bottom), 0, () =>
    project.shapeRenderer.renderRect(frame, section.color, Color.Transparent, 0, radius),
  );
}

function renderBarText(project: Project, section: Section, bar: SectionBar, weight: string) {
  if (section.isEditingTitle) return;
  project.textRenderer.renderText(
    bar.text,
    new Vector(bar.left, bar.middle - bar.size / 2),
    bar.size,
    colorInvert(tint(project, section, bodyAlpha(section))),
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

/** 蒙一层半透明的底色 */
function renderWash(project: Project, section: Section) {
  const wash = section.color.a === 0 ? project.stageStyleManager.currentStyle.Background : section.color;
  project.shapeRenderer.renderRect(
    frameOf(project, section),
    wash.toNewAlpha(WASH_ALPHA),
    Color.Transparent,
    0,
    Renderer.NODE_ROUNDED_RADIUS,
  );
}

/** 写在半透明底色上的名字，描一圈底色，和透出来的卡片分得开 */
function renderWashedText(
  project: Project,
  section: Section,
  { lines, center, size }: SectionLabel,
  weight: string,
  under: number,
) {
  if (section.isEditingTitle) return;
  const base = tint(project, section, 1 - (1 - under) * (1 - WASH_ALPHA));
  project.textRenderer.renderMultiLineTextFromCenterWithStroke(
    lines.join("\n"),
    center,
    size,
    colorInvert(base),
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
  const under = Settings.sectionBackgroundFillMode === "full" ? bodyAlpha(section) : 0;
  if (isSectionWashed(project, section)) {
    renderWash(project, section);
    if (label) renderWashedText(project, section, label, weight, under);
    return true;
  }
  if (bar?.veiled) {
    clipTop(project, frameOf(project, section), bar.rect.bottom, 0, () => renderWash(project, section));
    const center = new Vector(bar.left + getTextSize(bar.text, bar.size, undefined, weight).x / 2, bar.middle);
    renderWashedText(project, section, { lines: [bar.text], center, size: bar.size }, weight, bodyAlpha(section));
    return true;
  }
  if (!bar?.raised) return false;
  const { rect } = bar;
  const border = project.stageStyleManager.currentStyle.StageObjectBorder;
  clipTop(project, frameOf(project, section), rect.bottom, 2, () =>
    renderSectionFrame(project, section, tint(project, section, bodyAlpha(section))),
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
  const style = project.stageStyleManager.currentStyle;
  const size = getTextSize(section.text, HINT_SIZE).add(new Vector(20, 12));
  const { w, h } = project.renderer;
  const place = new Vector(
    Math.max(8, Math.min(mouse.x + 14, w - size.x - 8)),
    Math.max(8, Math.min(mouse.y + 18, h - size.y - 8)),
  );
  project.shapeRenderer.renderRect(
    new Rectangle(place, size),
    style.Background.toNewAlpha(1),
    style.StageObjectBorder.toNewAlpha(0.4),
    1,
    6,
  );
  project.textRenderer.renderText(section.text, place.add(new Vector(10, 6)), HINT_SIZE, colorInvert(style.Background));
}
