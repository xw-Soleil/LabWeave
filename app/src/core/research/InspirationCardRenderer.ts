import type { Project } from "@/core/Project";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import i18next from "i18next";
import { cardLookOf, renderFilledCard, type CardLook } from "./CardLook";
import {
  cardInkOf,
  cardTextLines,
  isCardKind,
  MARK_GAP,
  MARK_HEIGHT,
  quietInk,
  renderCardDivider,
  renderCardMark,
  renderCardText,
  renderSmallText,
  smallTextWidth,
  type CardInk,
} from "./CardMarks";

/*
 * 白板上的灵感卡片：上面是封面（自己的图或链接的封面），下面是种类、文字，出处和标签写在最底下一行。
 * 尺寸都是世界坐标，按 280×260 的卡片排；拖大拖小时只有封面跟着变，字的大小不变。
 */
const SIDE = 15;
const TOP = 13;
const GAP = 5;
/** 封面占多高：卡片放大时跟着变大，只拉宽或只拉高时不变，多出来的地方留给字 */
const coverHeight = ({ rectangle: { size } }: InspirationCardNode) =>
  124 * Math.min(size.x / InspirationCardNode.width, size.y / InspirationCardNode.height);
const TITLE_FONT_SIZE = 15;
const TITLE_LINE = 22;
const TITLE_FONT_WEIGHT = "600";
const TITLE_MAX_LINES = 2;
const BODY_FONT_SIZE = 13;
const BODY_LINE = 20;
/** 出处、标签一个个之间隔多远 */
const FOOT_GAP = 10;
const HINT_FONT_SIZE = 11;
const HINT_GAP = 8;

const text = (key: string, options?: Record<string, unknown>) =>
  i18next.t(`inspiration.${key}`, { ns: "research", ...options, interpolation: { escapeValue: false } });

/** 第一行是标题，其余是正文，和灵感库里的卡片一样 */
export function splitCardText(value: string): { title: string; body: string } {
  const [first = "", ...rest] = value.split(/\r?\n/);
  return { title: first.trim(), body: rest.join("\n").trim() };
}

/** 各块从卡片左上角往下多远；放不下的行数是 0 */
function layoutCard(project: Project, card: InspirationCardNode) {
  const { size } = card.rectangle;
  const innerWidth = size.x - SIDE * 2;
  const markTop = card.attachmentId ? coverHeight(card) + TOP - 2 : TOP;
  const titleTop = markTop + MARK_HEIGHT + GAP;
  const footTop = card.source || card.tags.length ? size.y - TOP - MARK_HEIGHT : undefined;
  const bottom = footTop === undefined ? size.y - TOP : footTop - GAP;
  const { title, body } = splitCardText(card.text);
  const titleShape = {
    fontSize: TITLE_FONT_SIZE,
    lineHeight: TITLE_LINE,
    width: innerWidth,
    maxLines: Math.max(0, Math.min(TITLE_MAX_LINES, Math.floor((bottom - titleTop + 0.5) / TITLE_LINE))),
    weight: TITLE_FONT_WEIGHT,
  };
  const titleLines = title ? cardTextLines(project, title, titleShape).length : 0;
  const bodyTop = titleTop + titleLines * TITLE_LINE + (titleLines ? GAP : 0);
  const bodyShape = {
    fontSize: BODY_FONT_SIZE,
    lineHeight: BODY_LINE,
    width: innerWidth,
    maxLines: Math.max(0, Math.floor((bottom - bodyTop + 0.5) / BODY_LINE)),
  };
  return { innerWidth, markTop, title, titleTop, titleShape, body, bodyTop, bodyShape, footTop };
}

export function renderInspirationCard(project: Project, card: InspirationCardNode): void {
  card.ensureCover();
  const look = cardInkOf(project, card, cardLookOf(project, card.color));
  renderFilledCard(project, project.renderer.transformWorld2View(card.rectangle), look, {}, () => {
    if (card.attachmentId) renderCover(project, card, look);
    renderContent(project, card, look);
  });
  if (card.isSelected) {
    project.collisionBoxRenderer.render(card.collisionBox, project.stageStyleManager.currentStyle.CollideBoxSelected);
  }
  renderHoverState(project, card);
}

/** 封面铺满卡片上面那一块，多出来的裁掉；还没解出来、开着隐私保护时是一块浅灰 */
function renderCover(project: Project, card: InspirationCardNode, look: CardLook) {
  const rect = card.rectangle;
  const area = new Rectangle(rect.location, new Vector(rect.size.x, coverHeight(card)));
  const viewArea = project.renderer.transformWorld2View(area);
  const bitmap = card.bitmap;
  if (Settings.protectingPrivacy || !bitmap || bitmap.width === 0 || bitmap.height === 0) {
    project.shapeRenderer.renderRect(viewArea, look.text.toNewAlpha(0.06), Color.Transparent, 0, 0);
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
  // 白底的封面不至于和下面的字糊在一起
  renderCardDivider(project, area.leftBottom, area.size.x, look);
}

function renderContent(project: Project, card: InspirationCardNode, look: CardInk) {
  const at = (x: number, y: number) => card.rectangle.location.add(new Vector(x, y));
  const layout = layoutCard(project, card);
  const kind = isCardKind(card.kind) ? card.kind : "idea";

  const markWidth = renderCardMark(project, kind, text(`kinds.${kind}`), at(SIDE, layout.markTop), look);
  if (card.done) {
    renderSmallText(project, text("board.done"), at(SIDE + markWidth + MARK_GAP, layout.markTop), look);
  }
  if (Settings.protectingPrivacy) return;

  const ink = card.done ? look.text.toNewAlpha(0.55) : look.text;
  const title = layout.title || (layout.body ? "" : text("board.untitled"));
  if (title && layout.titleShape.maxLines > 0) {
    renderCardText(project, title, at(SIDE, layout.titleTop), look, {
      ...layout.titleShape,
      color: layout.title ? ink : look.text.toNewAlpha(0.5),
    });
  }
  if (layout.body && layout.bodyShape.maxLines > 0) {
    // 卡片只放得下几行，不必每帧拿整段去折行
    renderCardText(project, layout.body.slice(0, 600), at(SIDE, layout.bodyTop), look, {
      ...layout.bodyShape,
      color: card.done ? ink : quietInk(look),
    });
  }
  if (layout.footTop !== undefined) renderFoot(project, card, look, at(SIDE, layout.footTop), layout.innerWidth);
}

/** 放得下几个标签放几个，剩下的写成「+N」。返回要写的字和一共多宽 */
function fitTags(tags: readonly string[], room: number): { labels: string[]; width: number } {
  const labels: string[] = [];
  let width = 0;
  for (const [index, tag] of tags.entries()) {
    const label = `#${tag}`;
    const next = width + (index > 0 ? FOOT_GAP : 0) + smallTextWidth(label);
    const rest = tags.length - index - 1;
    const more = rest > 0 ? FOOT_GAP + smallTextWidth(`+${rest}`) : 0;
    if (next + more > room) {
      const left = `+${rest + 1}`;
      return { labels: [...labels, left], width: width + (index > 0 ? FOOT_GAP : 0) + smallTextWidth(left) };
    }
    labels.push(label);
    width = next;
  }
  return { labels, width };
}

/** 最底下一行：出处，后面跟着标签。都放不下时各占一半，出处写不下的省略 */
function renderFoot(project: Project, card: InspirationCardNode, look: CardInk, location: Vector, room: number) {
  const sourceWidth = card.source ? smallTextWidth(card.source) : 0;
  const gap = card.source && card.tags.length ? FOOT_GAP : 0;
  const tags = fitTags(card.tags, card.source ? Math.max(room / 2, room - sourceWidth) - gap : room);
  const sourceRoom = Math.min(sourceWidth, room - tags.width - gap);
  // 正好放得下时，不因为取整少了一点点就省略
  if (card.source) renderSmallText(project, card.source, location, look, { room: sourceRoom + 0.5 });
  let left = sourceRoom + gap;
  for (const label of tags.labels) {
    renderSmallText(project, label, location.add(new Vector(left, 0)), look);
    left += smallTextWidth(label) + FOOT_GAP;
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
