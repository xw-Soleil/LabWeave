import type { Project } from "@/core/Project";
import {
  BADGE_HEIGHT,
  badgeWidth,
  neutralBadge,
  renderBadge,
  tintedBadge,
} from "@/core/render/canvas2d/entityRenderer/FileCardRenderer";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import type { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { superellipseRect } from "@/utils/superellipse";
import { Color, colorInvert, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { tagHue } from "./Inspiration";

/*
 * 白板上的灵感卡片，照灵感库里的卡片画：上面是封面（自己的图或链接的封面），下面是种类、文字，
 * 出处和标签贴在底下。尺寸都是世界坐标，按 280×260 的卡片排。
 */
const PADDING = 12;
const CORNER_RADIUS = 10;
export const COVER_HEIGHT = 124;
const BADGE_GAP = 10;
const TITLE_GAP = 8;
const TITLE_FONT_SIZE = 14;
const TITLE_FONT_WEIGHT = "600";
const TITLE_LINE_HEIGHT = 1.35;
const TITLE_MAX_LINES = 2;
const BODY_GAP = 4;
const BODY_FONT_SIZE = 12;
const BODY_LINE_HEIGHT = 1.45;
const SOURCE_FONT_SIZE = 11;
const SOURCE_HEIGHT = 15;
const ROW_GAP = 6;
const TAG_GAP = 4;
const HINT_FONT_SIZE = 11;
const HINT_GAP = 8;

/** 和灵感库里种类的颜色一样（主题里的 chart-3、chart-4、chart-2） */
const KIND_HUES: Record<string, Color> = {
  idea: new Color(245, 158, 11),
  question: new Color(168, 85, 247),
  todo: new Color(16, 185, 129),
};

const text = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`inspiration.${key}`, { ns: "research", ...options, interpolation: { escapeValue: false } });

/** 第一行是标题，其余是正文，和灵感库里的卡片一样 */
export function splitCardText(value: string): { title: string; body: string } {
  const [first = "", ...rest] = value.split(/\r?\n/);
  return { title: first.trim(), body: rest.join("\n").trim() };
}

/** 各块从卡片左上角往下多远；放不下的行数是 0 */
export function inspirationCardLayout(project: Project, card: InspirationCardNode) {
  const rect = card.rectangle;
  const innerWidth = rect.size.x - PADDING * 2;
  const top = card.attachmentId ? COVER_HEIGHT : 0;
  const badgeTop = top + BADGE_GAP;
  const titleTop = badgeTop + BADGE_HEIGHT + TITLE_GAP;
  let bottom = rect.size.y - PADDING;
  const tagsTop = card.tags.length ? bottom - BADGE_HEIGHT : undefined;
  if (tagsTop !== undefined) bottom = tagsTop - ROW_GAP;
  const sourceTop = card.source ? bottom - SOURCE_HEIGHT : undefined;
  if (sourceTop !== undefined) bottom = sourceTop - ROW_GAP;
  const { title, body } = splitCardText(card.text);
  const titleLine = TITLE_FONT_SIZE * TITLE_LINE_HEIGHT;
  const titleRoom = Math.max(0, Math.min(TITLE_MAX_LINES, Math.floor((bottom - titleTop + 0.5) / titleLine)));
  const titleLines = title
    ? project.textRenderer.layoutClampedLines(
        title,
        TITLE_FONT_SIZE,
        innerWidth,
        titleRoom,
        undefined,
        TITLE_FONT_WEIGHT,
      ).length
    : 0;
  const bodyTop = titleTop + titleLines * titleLine + BODY_GAP;
  const bodyLines = body ? Math.max(0, Math.floor((bottom - bodyTop + 0.5) / (BODY_FONT_SIZE * BODY_LINE_HEIGHT))) : 0;
  return {
    innerWidth,
    badgeTop,
    title,
    titleTop,
    titleRoom,
    body,
    bodyTop,
    bodyLines,
    sourceTop,
    tagsTop,
  };
}

export function renderInspirationCard(project: Project, card: InspirationCardNode): void {
  card.ensureCover();
  const style = project.stageStyleManager.currentStyle;
  const cameraScale = project.camera.currentScale;
  const rect = card.rectangle;
  const viewRect = project.renderer.transformWorld2View(rect);
  const radius = CORNER_RADIUS * cameraScale;
  const fill = card.color.a > 0 ? card.color : style.Background;
  const textColor = card.color.a === 1 ? colorInvert(card.color) : style.StageObjectBorder;
  const hideContent = Settings.protectingPrivacy;

  if (card.isSelected) project.collisionBoxRenderer.render(card.collisionBox, style.CollideBoxSelected);
  project.shapeRenderer.renderRect(viewRect, fill, textColor.toNewAlpha(0.22), 1 * cameraScale, radius);

  const ctx = project.canvas.ctx;
  ctx.save();
  try {
    ctx.beginPath();
    superellipseRect(ctx, viewRect.location.x, viewRect.location.y, viewRect.size.x, viewRect.size.y, radius);
    ctx.clip();
    if (card.attachmentId) renderCover(project, card, textColor, hideContent);
    renderContent(project, card, textColor, hideContent);
  } finally {
    ctx.restore();
  }
  renderHoverState(project, card);
}

/** 封面铺满卡片上面那一块，多出来的裁掉；还没解出来、开着隐私保护时是一块浅灰 */
function renderCover(project: Project, card: InspirationCardNode, textColor: Color, hideContent: boolean) {
  const rect = card.rectangle;
  const area = new Rectangle(rect.location, new Vector(rect.size.x, COVER_HEIGHT));
  const viewArea = project.renderer.transformWorld2View(area);
  const bitmap = card.bitmap;
  if (hideContent || !bitmap || bitmap.width === 0 || bitmap.height === 0) {
    project.shapeRenderer.renderRect(viewArea, textColor.toNewAlpha(0.06), Color.Transparent, 0, 0);
    return;
  }
  const ctx = project.canvas.ctx;
  ctx.save();
  try {
    ctx.beginPath();
    ctx.rect(viewArea.location.x, viewArea.location.y, viewArea.size.x, viewArea.size.y);
    ctx.clip();
    ctx.imageSmoothingQuality = "high";
    const scale = Math.max(area.size.x / bitmap.width, area.size.y / bitmap.height);
    const size = new Vector(bitmap.width * scale, bitmap.height * scale);
    project.imageRenderer.renderImageElement(
      bitmap,
      project.renderer.transformWorld2View(area.center.subtract(size.multiply(0.5))),
      scale,
    );
  } finally {
    ctx.restore();
  }
  // 封面和下面的字之间一条细线，白底的图不至于和卡片糊在一起
  project.shapeRenderer.renderRect(
    new Rectangle(
      project.renderer.transformWorld2View(new Vector(rect.left, rect.top + COVER_HEIGHT)),
      new Vector(viewArea.size.x, Math.max(1, project.camera.currentScale)),
    ),
    textColor.toNewAlpha(0.12),
    Color.Transparent,
    0,
    0,
  );
}

function renderContent(project: Project, card: InspirationCardNode, textColor: Color, hideContent: boolean) {
  const cameraScale = project.camera.currentScale;
  if (TITLE_FONT_SIZE * cameraScale <= Settings.ignoreTextNodeTextRenderLessThanFontSize) return;
  const origin = card.rectangle.location;
  const toView = (x: number, y: number) => project.renderer.transformWorld2View(origin.add(new Vector(x, y)));
  const layout = inspirationCardLayout(project, card);
  const hue = KIND_HUES[card.kind] ?? KIND_HUES.idea;

  const kindWidth = renderBadge(
    project,
    text(`kinds.${KIND_HUES[card.kind] ? card.kind : "idea"}`),
    origin.add(new Vector(PADDING, layout.badgeTop)),
    tintedBadge(hue, textColor),
  );
  if (card.done) {
    renderBadge(
      project,
      text("board.done"),
      origin.add(new Vector(PADDING + kindWidth + TAG_GAP, layout.badgeTop)),
      neutralBadge(textColor),
    );
  }
  if (hideContent) return;

  const ink = card.done ? textColor.toNewAlpha(0.55) : textColor;
  const title = layout.title || (layout.body ? "" : text("board.untitled"));
  if (title && layout.titleRoom > 0) {
    project.textRenderer.renderClampedMultiLineText(
      title,
      toView(PADDING, layout.titleTop),
      TITLE_FONT_SIZE * cameraScale,
      layout.innerWidth * cameraScale,
      layout.title ? ink : textColor.toNewAlpha(0.5),
      TITLE_LINE_HEIGHT,
      layout.titleRoom,
      undefined,
      TITLE_FONT_WEIGHT,
    );
  }
  if (layout.body && layout.bodyLines > 0) {
    project.textRenderer.renderClampedMultiLineText(
      // 卡片只放得下几行，不必每帧拿整段去折行
      layout.body.slice(0, 600),
      toView(PADDING, layout.bodyTop),
      BODY_FONT_SIZE * cameraScale,
      layout.innerWidth * cameraScale,
      ink.toNewAlpha(ink.a * 0.75),
      BODY_LINE_HEIGHT,
      layout.bodyLines,
    );
  }
  if (layout.sourceTop !== undefined) {
    project.textRenderer.renderFittedText(
      card.source,
      toView(PADDING, layout.sourceTop + (SOURCE_HEIGHT - SOURCE_FONT_SIZE) / 2),
      SOURCE_FONT_SIZE * cameraScale,
      layout.innerWidth * cameraScale,
      textColor.toNewAlpha(0.55),
    );
  }
  if (layout.tagsTop !== undefined) {
    // 一行放得下几个放几个，剩下的写成「+N」
    let left = PADDING;
    const right = card.rectangle.size.x - PADDING;
    card.tags.forEach((tag, index) => {
      if (left < 0) return;
      const label = `#${tag}`;
      const rest = card.tags.length - index - 1;
      const more = rest > 0 ? badgeWidth(`+${rest}`) + TAG_GAP : 0;
      if (left + badgeWidth(label) + more > right) {
        renderBadge(project, `+${rest + 1}`, origin.add(new Vector(left, layout.tagsTop!)), neutralBadge(textColor));
        left = -1;
        return;
      }
      left +=
        renderBadge(
          project,
          label,
          origin.add(new Vector(left, layout.tagsTop!)),
          tintedBadge(Color.fromHex(tagHue(tag)), textColor),
        ) + TAG_GAP;
    });
  }
}

/** 鼠标移上去：描一圈，卡片上方写「灵感库里的卡片 · 点一下看详情」 */
function renderHoverState(project: Project, card: InspirationCardNode) {
  const mouse = project.renderer.transformView2World(MouseLocation.vector());
  if (!card.collisionBox.isContainsPoint(mouse) || project.sectionMethods.isEntityCoveredByBigTitleSection(card)) {
    return;
  }
  const style = project.stageStyleManager.currentStyle;
  const cameraScale = project.camera.currentScale;
  if (!card.isSelected) project.collisionBoxRenderer.render(card.collisionBox, style.CollideBoxPreSelected);
  if (HINT_FONT_SIZE * cameraScale <= Settings.ignoreTextNodeTextRenderLessThanFontSize) return;
  project.textRenderer.renderFittedText(
    text("board.openHint"),
    project.renderer.transformWorld2View(card.rectangle.location.add(new Vector(0, -HINT_FONT_SIZE - HINT_GAP))),
    HINT_FONT_SIZE * cameraScale,
    card.rectangle.size.x * cameraScale,
    style.StageObjectBorder,
  );
}
