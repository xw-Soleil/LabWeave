import { splitFileName } from "@/components/ui/file-name";
import type { Project } from "@/core/Project";
import { borderWidthOf, cardLookOf, cornerRadius, pictureRadius, renderFilledCard } from "@/core/research/CardLook";
import {
  cardInkOf,
  cardTextLines,
  MARK_GAP,
  MARK_HEIGHT,
  renderCardDivider,
  renderCardIcon,
  renderCardMark,
  renderCardText,
  renderSmallText,
  smallTextWidth,
  type CardInk,
} from "@/core/research/CardMarks";
import { cardText, joinPdfLines, stripExtension } from "@/core/research/FileCardContent";
import { fileNameOf, resolveFileCardPath, scheduleFileCardMissingCheck } from "@/core/research/FileCardFactory";
import { captionFontSize, captionLineHeight, captionPadding } from "@/core/research/ImageCardCaption";
import { noteBody, renderNotePreview } from "@/core/research/NotePreview";
import { ResearchFolder } from "@/core/research/ResearchFolder";
import { MouseLocation } from "@/core/service/controlService/MouseLocation";
import { Settings } from "@/core/service/Settings";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { getTextSize } from "@/utils/font";
import { Color, mixColors, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

// 以下尺寸都是世界坐标
const TITLE_FONT_WEIGHT = "600";
const TITLE_MAX_LINES = 2;
const HINT_FONT_SIZE = 11;
const HINT_GAP = 8;
/** 悬停提示文案里文件名的占位，用来把文件名单独拿出来做中间省略 */
const HINT_NAME_SLOT = "\u{e000}";
const MISSING_COLOR = new Color(220, 38, 38);

/*
 * 文献卡片：上面是首页，照卡片的宽度放，放不下的从底下裁掉；下面是标题，再一行写种类和页数。
 */
const PAGE_SIDE = 24;
const PAGE_TOP = 16;
const PAGE_RADIUS = 3;
const EMPTY_PAGE_ICON = 44;
const PAPER_SIDE = 12;
const PAPER_TOP = 11;
const PAPER_BOTTOM = 15;
const PAPER_GAP = 4;
const PAPER_FONT_SIZE = 14;
const PAPER_LINE = 20;

/*
 * 笔记卡片：种类、标题、开头几行。标题取自笔记里的一级标题时，标题下面再写一行文件名。
 */
const NOTE_SIDE = 15;
const NOTE_TOP = 13;
const NOTE_GAP = 5;
const NOTE_FONT_SIZE = 15;
const NOTE_LINE = 22;
const FILE_NAME_FONT_SIZE = 11;
const FILE_NAME_LINE = 16;

/*
 * PDF 摘录卡片（圈的字）：原文像在论文里一样涂着那条高亮的颜色，底下一行小字是出处（论文名、第几页）。
 */
const EXCERPT_PREVIEW_LENGTH = 600;
const QUOTE_WIDTH = 320;
const QUOTE_SIDE = 16;
const QUOTE_TOP = 15;
const QUOTE_BOTTOM = 12;
const QUOTE_FONT_SIZE = 13;
const QUOTE_LINE_HEIGHT = 1.55;
const QUOTE_MAX_LINES = 20;
const QUOTE_SOURCE_GAP = 8;
const HIGHLIGHT_STRENGTH = 0.3;
/** 高亮两头比字宽出多少 */
const HIGHLIGHT_OVERHANG = 2;
/** 卡片没带颜色时（比如早先发上来的）用高亮的默认黄 */
const QUOTE_DEFAULT_ACCENT = new Color(255, 212, 0);
const quoteLine = QUOTE_FONT_SIZE * QUOTE_LINE_HEIGHT;
const quoteFrame = QUOTE_TOP + QUOTE_SOURCE_GAP + MARK_HEIGHT + QUOTE_BOTTOM;

/** 早先发上来的摘录还带着 PDF 里的断行，画之前接成一段；一段只接一次 */
const joinedQuotes = new Map<string, string>();
function quoteText(excerpt: string): string {
  const raw = excerpt.slice(0, EXCERPT_PREVIEW_LENGTH);
  if (!raw.includes("\n")) return raw;
  let joined = joinedQuotes.get(raw);
  if (joined === undefined) {
    if (joinedQuotes.size > 200) joinedQuotes.clear();
    joined = joinPdfLines(raw);
    joinedQuotes.set(raw, joined);
  }
  return joined;
}

/** PDF 摘录卡片的大小：正好放下原文，最多 20 行，再长就省略 */
export function quoteCardSize(project: Project, text: string): Vector {
  const lines = project.textRenderer.layoutClampedLines(
    quoteText(text),
    QUOTE_FONT_SIZE,
    QUOTE_WIDTH - QUOTE_SIDE * 2,
    QUOTE_MAX_LINES,
  ).length;
  return new Vector(QUOTE_WIDTH, Math.ceil(quoteFrame + Math.max(1, lines) * quoteLine));
}

/** 卡片直接引用的是研究文件夹外的文件(没复制进来):原文件移动、改名后卡片会断,换台电脑也打不开 */
function isExternalFileCard(project: Project, card: FileCardNode): boolean {
  return ResearchFolder.getRoot() !== "" && !ResearchFolder.isInside(resolveFileCardPath(project, card));
}

/** 标题就是文件名（去不去扩展名都算）时不用再写一遍文件名 */
function titleDiffersFromFileName(title: string, fileName: string): boolean {
  const trimmed = title.trim();
  return trimmed !== "" && trimmed !== fileName && trimmed !== stripExtension(fileName);
}

/** 图片卡片整张就是图：PDF 里框下来的图和它一个画法 */
const showsAsPicture = (card: FileCardNode) =>
  (card.fileKind === "image" || card.pdfPage > 0) && !!card.bitmap && !Settings.protectingPrivacy;

/**
 * 文件卡片。图片整张就是图，写了说明的在图下面、同一张卡片里；PDF 是首页加标题；Markdown 是标题和开头文字；
 * PDF 摘录：框的图同图片卡片，圈的字画成涂了高亮的一段。
 * 原文件不见了时卡片描红，并写上「文件不见了」。文件名在鼠标移上去时显示在卡片上方。
 * 图片卡片的图上不压任何字：「外部文件」并进鼠标移上去的那行字里，「文件不见了」那行字一直显示。
 */
export function renderFileCard(project: Project, card: FileCardNode): void {
  card.ensureThumbnail();
  card.ensureCaptionLayout();
  scheduleFileCardMissingCheck(project, card);

  const isPicture = showsAsPicture(card);
  const radius = isPicture ? pictureRadius(project) : cornerRadius(project);
  // PDF 摘录带的是那条高亮的颜色，不是卡片的底色
  const look = cardInkOf(project, card, cardLookOf(project, card.pdfPage > 0 ? Color.Transparent : card.color));
  renderFilledCard(
    project,
    project.renderer.transformWorld2View(outerRectangle(card)),
    card.missing ? { ...look, border: MISSING_COLOR } : look,
    { radius, borderWidth: card.missing ? 3 * project.camera.currentScale : borderWidthOf(project) },
    () => {
      if (isPicture) renderPicture(project, card, card.bitmap!);
      else if (card.pdfPage > 0 && !card.attachmentId) renderQuote(project, card, look);
      else if (card.fileKind === "pdf") renderPaper(project, card, look);
      else renderNote(project, card, look);
      renderCaption(project, card, look);
    },
  );
  if (card.isSelected) {
    renderCardOutline(project, card, project.stageStyleManager.currentStyle.CollideBoxSelected);
    if (card.canResize) renderResizeHandle(project, card);
  }
  renderHoverState(project, card);
}

/** 整张卡片。带说明的图片卡片是图和说明两个矩形，合起来才是一张 */
const outerRectangle = (card: FileCardNode): Rectangle =>
  card.captionRectangle ? card.collisionBox.getRectangle() : card.rectangle;

/** 选中、鼠标移上去时描的那圈框 */
function renderCardOutline(project: Project, card: FileCardNode, color: Color) {
  project.collisionBoxRenderer.render(
    card.captionRectangle ? new CollisionBox([outerRectangle(card)]) : card.collisionBox,
    color,
    false,
    showsAsPicture(card) ? pictureRadius(project) : cornerRadius(project),
  );
}

function renderResizeHandle(project: Project, card: FileCardNode) {
  const style = project.stageStyleManager.currentStyle;
  const cameraScale = project.camera.currentScale;
  const handle = card.getResizeHandleRect();
  const viewHandle = new Rectangle(
    project.renderer.transformWorld2View(handle.location),
    handle.size.multiply(cameraScale),
  );
  project.shapeRenderer.renderRect(
    viewHandle,
    style.CollideBoxSelected,
    style.StageObjectBorder,
    2 * cameraScale,
    8 * cameraScale,
  );
  project.shapeRenderer.renderResizeArrow(viewHandle, style.StageObjectBorder, 2 * cameraScale);
}

/** 整张图（卡片和图片比例不一致时居中、不裁切） */
function renderPicture(project: Project, card: FileCardNode, bitmap: ImageBitmap) {
  const { rectangle: rect } = card;
  // 预览图通常比画出来的大，缩小时用高质量插值，图表里的细线和小字不发毛
  project.canvas.ctx.imageSmoothingQuality = "high";
  const scale = Math.min(rect.size.x / bitmap.width, rect.size.y / bitmap.height);
  const size = new Vector(bitmap.width * scale, bitmap.height * scale);
  project.imageRenderer.renderImageElement(
    bitmap,
    project.renderer.transformWorld2View(rect.center.subtract(size.multiply(0.5))),
    scale,
  );
}

/** 图片下面的说明：和图隔一条细线。没写就没有这一块 */
function renderCaption(project: Project, card: FileCardNode, look: CardInk) {
  const area = card.captionRectangle;
  if (!area) return;
  renderCardDivider(project, area.location, area.size.x, look);
  if (!card.caption || Settings.protectingPrivacy) return;
  renderCardText(project, card.caption, area.location.add(new Vector(captionPadding.x, captionPadding.y)), look, {
    fontSize: captionFontSize,
    lineHeight: captionFontSize * captionLineHeight,
    width: area.width - 2 * captionPadding.x,
    maxLines: Infinity,
  });
}

/** 「文件不见了」「外部文件」，靠右写。返回占了多宽 */
function renderStatus(project: Project, card: FileCardNode, look: CardInk, right: number, top: number): number {
  const status = card.missing ? "missing" : isExternalFileCard(project, card) ? "external" : null;
  if (!status) return 0;
  const text = cardText(status);
  const width = smallTextWidth(text);
  renderSmallText(project, text, card.rectangle.location.add(new Vector(right - width, top)), look, {
    color: card.missing ? mixColors(MISSING_COLOR, look.text, 0.15) : undefined,
  });
  return width + MARK_GAP;
}

function renderPaper(project: Project, card: FileCardNode, look: CardInk) {
  const { location, size } = card.rectangle;
  // 框下来的图还没解出来时也走到这里：标题处写它的出处（论文名、第几页）
  const title = Settings.protectingPrivacy ? "" : card.pdfPage > 0 ? card.caption || card.title : card.title;
  const shape = {
    fontSize: PAPER_FONT_SIZE,
    lineHeight: PAPER_LINE,
    width: size.x - PAPER_SIDE * 2,
    maxLines: TITLE_MAX_LINES,
    weight: TITLE_FONT_WEIGHT,
  };
  const lines = Math.max(1, cardTextLines(project, title, shape).length);
  const markTop = size.y - PAPER_BOTTOM - MARK_HEIGHT;
  const titleTop = markTop - PAPER_GAP - lines * PAPER_LINE;

  renderFirstPage(project, card, look, new Rectangle(location, new Vector(size.x, titleTop - PAPER_TOP)));
  if (title) renderCardText(project, title, location.add(new Vector(PAPER_SIDE, titleTop)), look, shape);
  const at = (x: number) => location.add(new Vector(x, markTop));
  const markWidth = renderCardMark(project, "pdf", cardText("kind.pdf"), at(PAPER_SIDE), look);
  const statusWidth = renderStatus(project, card, look, size.x - PAPER_SIDE, markTop);
  if (!(card.pageCount > 0) || card.pdfPage > 0) return;
  const pages = cardText("pages", { count: card.pageCount });
  const left = PAPER_SIDE + markWidth + MARK_GAP;
  if (left + smallTextWidth(pages) + statusWidth <= size.x - PAPER_SIDE) {
    renderSmallText(project, pages, at(left), look);
  }
}

/** 首页放在卡片上面这一块；没有首页图、开着隐私保护时是一个文件图标 */
function renderFirstPage(project: Project, card: FileCardNode, look: CardInk, area: Rectangle) {
  const cameraScale = project.camera.currentScale;
  const { bitmap } = card;
  const viewArea = project.renderer.transformWorld2View(area);
  project.shapeRenderer.renderRect(viewArea, mixColors(look.fill, look.text, 0.05), Color.Transparent, 0);
  if (!bitmap || bitmap.width === 0 || bitmap.height === 0 || Settings.protectingPrivacy) {
    const corner = area.center.subtract(Vector.same(EMPTY_PAGE_ICON / 2));
    renderCardIcon(project, "file", corner, EMPTY_PAGE_ICON, look.text.toNewAlpha(0.2));
  } else {
    const scale = (area.size.x - PAGE_SIDE * 2) / bitmap.width;
    const size = new Vector(bitmap.width * scale, bitmap.height * scale);
    // 横着的页面比这一块矮，放在中间
    const top = Math.max(PAGE_TOP, (area.size.y - size.y) / 2);
    const page = project.renderer.transformWorld2View(
      new Rectangle(area.location.add(new Vector(PAGE_SIDE, top)), size),
    );
    const radius = PAGE_RADIUS * cameraScale;
    const { ctx } = project.canvas;
    ctx.save();
    try {
      ctx.beginPath();
      ctx.rect(viewArea.location.x, viewArea.location.y, viewArea.size.x, viewArea.size.y);
      ctx.clip();
      ctx.imageSmoothingQuality = "high";
      // 深色主题里页面也是白纸
      project.shapeRenderer.renderRect(page, Color.White, Color.Transparent, 0, radius);
      project.imageRenderer.renderImageElement(bitmap, page.location, scale, radius);
      const edge = mixColors(look.fill, look.text, 0.13);
      project.shapeRenderer.renderRect(page, Color.Transparent, edge, Math.max(1, cameraScale), radius);
    } finally {
      ctx.restore();
    }
  }
  renderCardDivider(project, area.leftBottom, area.size.x, look);
}

function renderNote(project: Project, card: FileCardNode, look: CardInk) {
  const { location, size } = card.rectangle;
  const innerWidth = size.x - NOTE_SIDE * 2;
  const at = (top: number) => location.add(new Vector(NOTE_SIDE, top));
  renderCardMark(project, card.fileKind, cardText(`kind.${card.fileKind}`), at(NOTE_TOP), look);
  renderStatus(project, card, look, size.x - NOTE_SIDE, NOTE_TOP);
  if (Settings.protectingPrivacy) return;

  let top = NOTE_TOP + MARK_HEIGHT + NOTE_GAP;
  const shape = {
    fontSize: NOTE_FONT_SIZE,
    lineHeight: NOTE_LINE,
    width: innerWidth,
    maxLines: TITLE_MAX_LINES,
    weight: TITLE_FONT_WEIGHT,
  };
  const { length: titleLines } = cardTextLines(project, card.title, shape);
  renderCardText(project, card.title, at(top), look, shape);
  top += titleLines * NOTE_LINE;

  const fileName = fileNameOf(card.sourcePath);
  if (titleDiffersFromFileName(card.title, fileName)) {
    if (!look.bars) {
      const cameraScale = project.camera.currentScale;
      const { stem, ext } = splitFileName(fileName);
      project.textRenderer.renderFittedText(
        { body: stem, tail: ext },
        project.renderer.transformWorld2View(at(top + (FILE_NAME_LINE - FILE_NAME_FONT_SIZE) / 2)),
        FILE_NAME_FONT_SIZE * cameraScale,
        innerWidth * cameraScale,
        look.text.toNewAlpha(0.6),
      );
    }
    top += FILE_NAME_LINE;
  }
  top += NOTE_GAP;
  const room = new Vector(innerWidth, size.y - NOTE_TOP - top);
  renderNotePreview(project, noteBody(card.excerpt, card.title), at(top), room, look);
}

function renderQuote(project: Project, card: FileCardNode, look: CardInk) {
  const { location, size } = card.rectangle;
  const at = (x: number, y: number) => location.add(new Vector(x, y));
  // 发上来时取的是那条高亮的颜色，之后用调色板改卡片颜色也跟着变
  const accent = card.color.a > 0 ? card.color.toSolid() : QUOTE_DEFAULT_ACCENT;
  const highlight = mixColors(look.fill, accent, HIGHLIGHT_STRENGTH);
  const innerWidth = size.x - QUOTE_SIDE * 2;
  const maxLines = Math.max(1, Math.floor((size.y - quoteFrame + 0.5) / quoteLine));
  const hidden = Settings.protectingPrivacy;
  const text = quoteText(card.excerpt);
  const shape = { fontSize: QUOTE_FONT_SIZE, lineHeight: quoteLine, width: innerWidth, maxLines };
  const widths = hidden
    ? // 开着隐私保护时照卡片放得下的行数涂满，看不出原文有多长
      Array.from({ length: maxLines }, (_, index) => innerWidth * (index > 0 && index === maxLines - 1 ? 0.6 : 1))
    : cardTextLines(project, text, shape).map((line) => getTextSize(line, QUOTE_FONT_SIZE).x);
  const top = QUOTE_TOP - (quoteLine - QUOTE_FONT_SIZE) / 2;
  widths.forEach((width, index) => {
    if (width === 0) return;
    const line = new Rectangle(
      at(QUOTE_SIDE - HIGHLIGHT_OVERHANG, top + index * quoteLine),
      // 上下两行叠一点，免得中间露出一条白线
      new Vector(width + HIGHLIGHT_OVERHANG * 2, quoteLine + 0.5),
    );
    project.shapeRenderer.renderRect(project.renderer.transformWorld2View(line), highlight, Color.Transparent, 0);
  });
  if (hidden) return;
  // 只画横条的时候，涂的颜色已经看得出有几行了
  if (!look.bars) renderCardText(project, text, at(QUOTE_SIDE, top), look, shape);
  const sourceTop = size.y - QUOTE_BOTTOM - MARK_HEIGHT;
  const statusWidth = renderStatus(project, card, look, size.x - QUOTE_SIDE, sourceTop);
  renderSmallText(project, card.caption || card.title, at(QUOTE_SIDE, sourceTop), look, {
    room: innerWidth - statusWidth,
  });
}

/** 「文件名 · 双击打开」：宽度不超过卡片，放不下时省略文件名中间，扩展名和后面的话保留 */
function renderHoverState(project: Project, card: FileCardNode) {
  const mouseLocation = project.renderer.transformView2World(MouseLocation.vector());
  const hovered =
    card.collisionBox.isContainsPoint(mouseLocation) && !project.sectionMethods.isEntityCoveredByBigTitleSection(card);
  // 图片卡片的图上不压字，「原文件不见了」只能靠这行字说，所以不等鼠标移上去就显示
  if (!hovered && !(card.missing && card.canCaption)) return;
  const style = project.stageStyleManager.currentStyle;
  const cameraScale = project.camera.currentScale;
  if (hovered && !card.isSelected) {
    renderCardOutline(project, card, style.CollideBoxPreSelected);
  }
  if (HINT_FONT_SIZE * cameraScale <= Settings.ignoreTextNodeTextRenderLessThanFontSize) return;
  const hint = cardText(card.missing ? "missingHint" : "openHint", { name: HINT_NAME_SLOT });
  // 别的卡片把「外部文件」写在卡片里，图片卡片写在这行字的开头
  const template =
    card.canCaption && !card.missing && isExternalFileCard(project, card) ? `${cardText("external")} · ${hint}` : hint;
  const slot = template.indexOf(HINT_NAME_SLOT);
  const { stem, ext } = splitFileName(fileNameOf(card.sourcePath));
  project.textRenderer.renderFittedText(
    // 文案里没有 {{name}}（比如还没重新生成的繁体文案）时原样显示
    slot < 0
      ? template
      : { head: template.slice(0, slot), body: stem, tail: ext + template.slice(slot + HINT_NAME_SLOT.length) },
    project.renderer.transformWorld2View(card.rectangle.location.add(new Vector(0, -HINT_FONT_SIZE - HINT_GAP))),
    HINT_FONT_SIZE * cameraScale,
    card.rectangle.size.x * cameraScale,
    card.missing ? MISSING_COLOR : style.StageObjectBorder,
  );
}
