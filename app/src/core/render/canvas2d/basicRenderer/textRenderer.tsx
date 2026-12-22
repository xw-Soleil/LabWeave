import { Project, service } from "@/core/Project";
import { MsdfTextAtlasRenderer } from "@/core/render/canvas2d/basicRenderer/msdfTextAtlas";
import { Settings } from "@/core/service/Settings";
import {
  clampTextLines,
  ellipsizeEnd,
  ellipsizeMiddle,
  getFontIdentity,
  getTextSize,
  isBundledCanvasFont,
  type MeasureText,
  type MiddleEllipsisParts,
  replaceTextWhenProtect,
  resolveFont,
  setCanvasFont,
  textToTextArray as splitTextToLines,
} from "@/utils/font";
import { Color, LruCache, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";

const TEXT_RENDER_SIZE = 100;
const sharedMsdfTextAtlasRenderer = new MsdfTextAtlasRenderer();

/**
 * 专门用于在Canvas上渲染文字
 * 支持缓存
 * 注意：基于View坐标系
 */
@service("textRenderer")
export class TextRenderer {
  constructor(private readonly project: Project) {}

  private prefixWidth(
    characters: string[],
    length: number,
    size: number,
    fontFamily?: string,
    fontWeight?: string,
  ): number {
    return getTextSize(characters.slice(0, length).join(""), size, fontFamily, fontWeight).x;
  }

  private findPrefixAtWidth(
    characters: string[],
    targetWidth: number,
    size: number,
    fontFamily?: string,
    fontWeight?: string,
  ): number {
    let low = 0;
    let high = characters.length;
    while (low < high) {
      const middle = Math.floor((low + high) / 2);
      if (this.prefixWidth(characters, middle, size, fontFamily, fontWeight) < targetWidth) {
        low = middle + 1;
      } else {
        high = middle;
      }
    }
    return low;
  }

  private visibleTextRun(
    text: string,
    left: number,
    size: number,
    textWidth: number,
    fontFamily?: string,
    fontWeight?: string,
  ): { text: string; left: number } | undefined {
    const viewportWidth = this.project.renderer.w;
    if (viewportWidth <= 0) return { text, left };
    if (left >= viewportWidth || left + textWidth <= 0) return undefined;
    if (textWidth <= viewportWidth * 2 || text.length < 16) return { text, left };

    const characters = Array.from(text);
    const visibleStart = Math.max(0, -left);
    const visibleEnd = Math.min(textWidth, viewportWidth - left);
    const start = Math.max(0, this.findPrefixAtWidth(characters, visibleStart, size, fontFamily, fontWeight) - 1);
    const end = Math.min(
      characters.length,
      this.findPrefixAtWidth(characters, visibleEnd, size, fontFamily, fontWeight) + 1,
    );
    const prefixWidth = this.prefixWidth(characters, start, size, fontFamily, fontWeight);
    return { text: characters.slice(start, end).join(""), left: left + prefixWidth };
  }

  private drawText(
    text: string,
    location: Vector,
    size: number,
    color: Color,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (!Number.isFinite(size) || size <= 0) return;
    const viewportHeight = this.project.renderer.h;
    if (viewportHeight > 0 && (location.y - size * 0.25 >= viewportHeight || location.y + size * 1.25 <= 0)) return;

    const textWidth = getTextSize(text, size, fontFamily, fontWeight).x;
    const visibleRun = this.visibleTextRun(text, location.x, size, textWidth, fontFamily, fontWeight);
    if (!visibleRun) return;

    const ctx = this.project.canvas.ctx;
    if (
      size >= 24 &&
      isBundledCanvasFont(fontFamily, fontWeight) &&
      sharedMsdfTextAtlasRenderer.drawLine(ctx, visibleRun.text, new Vector(visibleRun.left, location.y), size, color)
    ) {
      return;
    }
    // 固定字号复用浏览器的文字排版；相机缩放通过变换实现。
    const font = resolveFont(TEXT_RENDER_SIZE, fontFamily, fontWeight);
    const fillStyle = color.toString();
    if (ctx.textBaseline !== "middle") ctx.textBaseline = "middle";
    if (ctx.textAlign !== "left") ctx.textAlign = "left";
    setCanvasFont(ctx, font);
    if (ctx.fillStyle !== fillStyle) ctx.fillStyle = fillStyle;
    ctx.save();
    ctx.translate(visibleRun.left, location.y + size / 2);
    ctx.scale(size / TEXT_RENDER_SIZE, size / TEXT_RENDER_SIZE);
    ctx.fillText(visibleRun.text, 0, 0);
    ctx.restore();
  }

  private prepareText(text: string): string {
    return Settings.protectingPrivacy ? replaceTextWhenProtect(text) : text;
  }

  private drawTextFromCenter(
    text: string,
    centerLocation: Vector,
    size: number,
    color: Color,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    const textWidth = getTextSize(text, size, fontFamily, fontWeight).x;
    this.drawText(
      text,
      new Vector(centerLocation.x - textWidth / 2, centerLocation.y - size / 2),
      size,
      color,
      fontFamily,
      fontWeight,
    );
  }

  /**
   * 从左上角画文本
   */
  renderText(
    text: string,
    location: Vector,
    size: number,
    color: Color = Color.White,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    this.renderTempText(text, location, size, color, fontFamily, fontWeight);
  }
  /**
   * 渲染临时文字，不构建缓存，不使用缓存
   */
  renderTempText(
    text: string,
    location: Vector,
    size: number,
    color: Color = Color.White,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (text.trim().length === 0) return;
    text = this.prepareText(text);
    if (Settings.textIntegerLocationAndSizeRender) {
      location = location.toInteger();
      size = Math.round(size);
      if (size === 0) return;
    }
    this.drawText(text, location, size, color, fontFamily, fontWeight);
  }

  /**
   * 从中心位置开始绘制文本
   */
  renderTextFromCenter(
    text: string,
    centerLocation: Vector,
    size: number,
    color: Color = Color.White,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (text.trim().length === 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      centerLocation = centerLocation.toInteger();
      size = Math.round(size);
      if (size === 0) return;
    }
    text = this.prepareText(text);
    this.drawTextFromCenter(text, centerLocation, size, color, fontFamily, fontWeight);
  }
  renderTempTextFromCenter(
    text: string,
    centerLocation: Vector,
    size: number,
    color: Color = Color.White,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (text.trim().length === 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      centerLocation = centerLocation.toInteger();
      size = Math.round(size);
      if (size === 0) return;
    }
    text = this.prepareText(text);
    this.drawTextFromCenter(text, centerLocation, size, color, fontFamily, fontWeight);
  }

  renderTextInRectangle(
    text: string,
    rectangle: Rectangle,
    color: Color,
    fontFamily?: string,
    fontWeight?: string,
    minimumFontSize: number = 0,
  ): void {
    if (text.trim().length === 0) return;
    const size = this.getFontSizeByRectangleSize(text, rectangle, fontFamily, fontWeight).y;
    if (size < minimumFontSize) return;
    this.renderTextFromCenter(text, rectangle.center, size, color, fontFamily, fontWeight);
  }

  private getFontSizeByRectangleSize(
    text: string,
    rectangle: Rectangle,
    fontFamily?: string,
    fontWeight?: string,
  ): Vector {
    // 使用getTextSize获取准确的文本尺寸
    const baseFontSize = 100;
    const measuredSize = getTextSize(text, baseFontSize, fontFamily, fontWeight);
    const ratio = measuredSize.x / measuredSize.y;
    const sectionRatio = rectangle.size.x / rectangle.size.y;

    // 计算最大可用字体高度
    let fontHeight;
    const paddingRatio = 0.9; // 增加边距比例，确保文字不会贴边
    if (sectionRatio < ratio) {
      // 宽度受限
      fontHeight = (rectangle.size.x / ratio) * paddingRatio;
    } else {
      // 高度受限
      fontHeight = rectangle.size.y * paddingRatio;
    }

    // 最小字体
    const minFontSize = 0.1;
    const maxFontSize = Math.max(rectangle.size.x, rectangle.size.y) * 0.8; // 限制最大字体
    fontHeight = Math.max(minFontSize, Math.min(fontHeight, maxFontSize));

    return new Vector(ratio * fontHeight, fontHeight);
  }

  /**
   * 渲染多行文本
   * @param text
   * @param location
   * @param fontSize
   * @param color
   * @param lineHeight
   */
  renderMultiLineText(
    text: string,
    location: Vector,
    fontSize: number,
    limitWidth: number,
    color: Color = Color.White,
    lineHeight: number = 1.2,
    limitLines: number = Infinity,
    fontFamily?: string,
    fontWeight?: string,
    textAlign: "left" | "center" | "right" = "left",
    boxWidth?: number,
  ): void {
    this.renderTempMultiLineText(
      text,
      location,
      fontSize,
      limitWidth,
      color,
      lineHeight,
      limitLines,
      fontFamily,
      fontWeight,
      textAlign,
      boxWidth,
    );
  }
  renderTempMultiLineText(
    text: string,
    location: Vector,
    fontSize: number,
    limitWidth: number,
    color: Color = Color.White,
    lineHeight: number = 1.2,
    limitLines: number = Infinity,
    fontFamily?: string,
    fontWeight?: string,
    textAlign: "left" | "center" | "right" = "left",
    boxWidth?: number,
  ): void {
    if (text.trim().length === 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      location = location.toInteger();
      fontSize = Math.round(fontSize);
      limitWidth = Math.round(limitWidth);
      if (boxWidth !== undefined) boxWidth = Math.round(boxWidth);
      if (fontSize === 0) return;
    }
    text = this.prepareText(text);
    let currentY = 0; // 顶部偏移量
    let textLineArray = this.textToTextArrayWrapCache(text, fontSize, limitWidth, fontFamily, fontWeight);
    // 限制行数
    if (limitLines < textLineArray.length) {
      textLineArray = textLineArray.slice(0, limitLines);
      textLineArray[limitLines - 1] += "..."; // 最后一行加省略号
    }
    if (textAlign === "left") {
      for (const line of textLineArray) {
        this.drawText(line, location.add(new Vector(0, currentY)), fontSize, color, fontFamily, fontWeight);
        currentY += fontSize * lineHeight;
      }
      return;
    }
    const lineWidths = textLineArray.map((line) => getTextSize(line, fontSize, fontFamily, fontWeight).x);
    const alignWidth =
      boxWidth ?? (Number.isFinite(limitWidth) ? limitWidth : lineWidths.reduce((max, w) => Math.max(max, w), 0));
    for (let i = 0; i < textLineArray.length; i++) {
      const offsetX = textAlign === "center" ? (alignWidth - lineWidths[i]) / 2 : alignWidth - lineWidths[i];
      this.drawText(
        textLineArray[i],
        location.add(new Vector(offsetX, currentY)),
        fontSize,
        color,
        fontFamily,
        fontWeight,
      );
      currentY += fontSize * lineHeight;
    }
  }

  /**
   * 从中心位置绘制带描边的多行文本。
   * 描边颜色通常设为背景色，用于让文字"压住"穿过它的连线，
   * 比矩形遮罩更简洁且不依赖坐标求交。
   */
  renderMultiLineTextFromCenterWithStroke(
    text: string,
    centerLocation: Vector,
    size: number,
    fillColor: Color,
    strokeColor: Color,
    limitWidth: number = Infinity,
    lineHeight: number = 1.2,
    fontFamily?: string,
    fontWeight?: string,
    /** 描边有多粗，按字号的倍数 */
    strokeWidth: number = 0.4,
  ): void {
    if (text.trim().length === 0 || !Number.isFinite(size) || size <= 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      centerLocation = centerLocation.toInteger();
      size = Math.round(size);
      if (size === 0) return;
      limitWidth = Math.round(limitWidth);
    }
    text = this.prepareText(text);
    const textLineArray = this.textToTextArrayWrapCache(text, size, limitWidth, fontFamily, fontWeight);
    const visibleLines: { line: string; offset: number; width: number }[] = [];
    const { w, h } = this.project.renderer;
    // 留出字形外伸及描边余量，边缘文字不能因为中心在屏幕外而消失。
    const margin = size * 1.5;
    for (let i = 0; i < textLineArray.length; i++) {
      const offset = (i - (textLineArray.length - 1) / 2) * lineHeight;
      const y = centerLocation.y + offset * size;
      if (h > 0 && (y + margin < 0 || y - margin > h)) continue;
      const line = textLineArray[i];
      const width = getTextSize(line, size, fontFamily, fontWeight).x;
      if (w > 0 && (centerLocation.x + width / 2 + margin < 0 || centerLocation.x - width / 2 - margin > w)) {
        continue;
      }
      visibleLines.push({ line, offset, width });
    }
    if (visibleLines.length === 0) return;
    const ctx = this.project.canvas.ctx;
    const useMsdf = size >= 24 && isBundledCanvasFont(fontFamily, fontWeight);
    const fallbackLines = visibleLines.filter(({ line, offset, width }) => {
      if (!useMsdf) return true;
      const lineTopY = centerLocation.y + offset * size - size / 2;
      const lineLeftX = centerLocation.x - width / 2;
      return !sharedMsdfTextAtlasRenderer.drawLine(
        ctx,
        line,
        new Vector(lineLeftX, lineTopY),
        size,
        fillColor,
        strokeColor,
      );
    });
    if (fallbackLines.length === 0) return;

    ctx.save();
    ctx.translate(centerLocation.x, centerLocation.y);
    ctx.scale(size / TEXT_RENDER_SIZE, size / TEXT_RENDER_SIZE);
    ctx.textBaseline = "middle";
    ctx.textAlign = "center";
    setCanvasFont(ctx, resolveFont(TEXT_RENDER_SIZE, fontFamily, fontWeight));
    ctx.lineJoin = "round";
    ctx.strokeStyle = strokeColor.toString();
    ctx.lineWidth = TEXT_RENDER_SIZE * strokeWidth;
    ctx.fillStyle = fillColor.toString();

    for (const { line, offset } of fallbackLines) {
      const y = offset * TEXT_RENDER_SIZE;
      ctx.strokeText(line, 0, y);
      ctx.fillText(line, 0, y);
    }
    ctx.restore();
  }

  renderMultiLineTextFromCenter(
    text: string,
    centerLocation: Vector,
    size: number,
    limitWidth: number,
    color: Color,
    lineHeight: number = 1.2,
    limitLines: number = Infinity,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (text.trim().length === 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      centerLocation = centerLocation.toInteger();
      size = Math.round(size);
      if (size === 0) return;
      limitWidth = Math.round(limitWidth);
    }
    text = this.prepareText(text);
    let currentY = 0; // 顶部偏移量
    let textLineArray = this.textToTextArrayWrapCache(text, size, limitWidth, fontFamily, fontWeight);
    // 限制行数
    if (limitLines < textLineArray.length) {
      textLineArray = textLineArray.slice(0, limitLines);
      textLineArray[limitLines - 1] += "..."; // 最后一行加省略号
    }
    for (const line of textLineArray) {
      this.drawTextFromCenter(
        line,
        centerLocation.add(new Vector(0, currentY - ((textLineArray.length - 1) * size) / 2)),
        size,
        color,
        fontFamily,
        fontWeight,
      );
      currentY += size * lineHeight;
    }
  }
  renderTempMultiLineTextFromCenter(
    text: string,
    centerLocation: Vector,
    size: number,
    limitWidth: number,
    color: Color,
    lineHeight: number = 1.2,
    limitLines: number = Infinity,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    if (text.trim().length === 0) return;
    if (Settings.textIntegerLocationAndSizeRender) {
      centerLocation = centerLocation.toInteger();
      size = Math.round(size);
      if (size === 0) return;
      limitWidth = Math.round(limitWidth);
    }
    text = this.prepareText(text);
    let currentY = 0; // 顶部偏移量
    let textLineArray = this.textToTextArrayWrapCache(text, size, limitWidth, fontFamily, fontWeight);
    // 限制行数
    if (limitLines < textLineArray.length) {
      textLineArray = textLineArray.slice(0, limitLines);
      textLineArray[limitLines - 1] += "..."; // 最后一行加省略号
    }
    for (const line of textLineArray) {
      this.drawTextFromCenter(
        line,
        centerLocation.add(new Vector(0, currentY - ((textLineArray.length - 1) * size) / 2)),
        size,
        color,
        fontFamily,
        fontWeight,
      );
      currentY += size * lineHeight;
    }
  }

  textArrayCache: LruCache<string, string[]> = new LruCache(1000);
  private clampedLinesCache: LruCache<string, string[]> = new LruCache(1000);
  private fittedTextCache: LruCache<string, string> = new LruCache(1000);

  private measureAtRenderSize(fontFamily?: string, fontWeight?: string): MeasureText {
    return (text) => getTextSize(text, TEXT_RENDER_SIZE, fontFamily, fontWeight).x;
  }

  /** 宽度换算成 TEXT_RENDER_SIZE 字号下的宽度：排版只看宽度和字号的比例，和缩放无关 */
  private limitWidthAtRenderSize(limitWidth: number, fontSize: number): number {
    const widthInEm = limitWidth / fontSize;
    return Number.isFinite(widthInEm) ? Number(widthInEm.toPrecision(12)) * TEXT_RENDER_SIZE : widthInEm;
  }

  /**
   * 截短、折行是按未取整的字号算的；开了「整数位置和字号」时字号向下取整（而不是四舍五入），
   * 画出来只会更窄，不会超出 limitWidth。
   */
  private snapFittedText(location: Vector, fontSize: number): { location: Vector; size: number } | null {
    if (!Number.isFinite(fontSize) || fontSize <= 0) return null;
    if (!Settings.textIntegerLocationAndSizeRender) return { location, size: fontSize };
    const size = Math.floor(fontSize);
    return size > 0 ? { location: location.toInteger(), size } : null;
  }

  /**
   * 按词折行（拉丁文在空格、「_」「-」处换行，中文按字），最多 limitLines 行；
   * 后面还有内容时最后一行截短到加上「…」也放得下。结果和缩放无关，可以拿来决定版面。
   * 不改变 renderMultiLineText 的排版，只给需要的地方（文件卡片）单独用。
   */
  layoutClampedLines(
    text: string,
    fontSize: number,
    limitWidth: number,
    limitLines: number,
    fontFamily?: string,
    fontWeight?: string,
  ): string[] {
    if (!Number.isFinite(fontSize) || fontSize <= 0) return [];
    const width = this.limitWidthAtRenderSize(limitWidth, fontSize);
    const cacheKey = JSON.stringify([text, width, limitLines, getFontIdentity(fontFamily, fontWeight)]);
    const cached = this.clampedLinesCache.get(cacheKey);
    if (cached) return cached;
    const lines = clampTextLines(text, width, limitLines, this.measureAtRenderSize(fontFamily, fontWeight));
    this.clampedLinesCache.set(cacheKey, lines);
    return lines;
  }

  /**
   * 从左上角画按词折行、限制行数的多行文字（排版见 layoutClampedLines），返回排出的行数。
   */
  renderClampedMultiLineText(
    text: string,
    location: Vector,
    fontSize: number,
    limitWidth: number,
    color: Color,
    lineHeight: number,
    limitLines: number,
    fontFamily?: string,
    fontWeight?: string,
  ): number {
    if (text.trim().length === 0) return 0;
    const lines = this.layoutClampedLines(
      this.prepareText(text),
      fontSize,
      limitWidth,
      limitLines,
      fontFamily,
      fontWeight,
    );
    lines.forEach((line, index) => {
      if (line.length === 0) return;
      const snapped = this.snapFittedText(location.add(new Vector(0, index * fontSize * lineHeight)), fontSize);
      if (snapped) this.drawText(line, snapped.location, snapped.size, color, fontFamily, fontWeight);
    });
    return lines.length;
  }

  /**
   * 单行文字放不下 limitWidth 时截短加「…」。传 { head, body, tail } 时只省略 body 中间，
   * head、tail 原样保留（文件名保留扩展名）。
   */
  fitTextToWidth(
    text: string | MiddleEllipsisParts,
    fontSize: number,
    limitWidth: number,
    fontFamily?: string,
    fontWeight?: string,
  ): string {
    if (!Number.isFinite(fontSize) || fontSize <= 0) return "";
    const width = this.limitWidthAtRenderSize(limitWidth, fontSize);
    const cacheKey = JSON.stringify([text, width, getFontIdentity(fontFamily, fontWeight)]);
    const cached = this.fittedTextCache.get(cacheKey);
    if (cached !== undefined) return cached;
    const measure = this.measureAtRenderSize(fontFamily, fontWeight);
    const fitted =
      typeof text === "string" ? ellipsizeEnd(text, width, measure) : ellipsizeMiddle(text, width, measure);
    this.fittedTextCache.set(cacheKey, fitted);
    return fitted;
  }

  /** 从左上角画一行不超过 limitWidth 的文字（截短规则见 fitTextToWidth） */
  renderFittedText(
    text: string | MiddleEllipsisParts,
    location: Vector,
    fontSize: number,
    limitWidth: number,
    color: Color = Color.White,
    fontFamily?: string,
    fontWeight?: string,
  ): void {
    const prepared =
      typeof text === "string"
        ? this.prepareText(text)
        : {
            head: this.prepareText(text.head ?? ""),
            body: this.prepareText(text.body),
            tail: this.prepareText(text.tail ?? ""),
          };
    const fitted = this.fitTextToWidth(prepared, fontSize, limitWidth, fontFamily, fontWeight);
    if (fitted.trim().length === 0) return;
    const snapped = this.snapFittedText(location, fontSize);
    if (snapped) this.drawText(fitted, snapped.location, snapped.size, color, fontFamily, fontWeight);
  }

  /**
   * 加了缓存后的多行文本渲染函数
   * @param text
   * @param fontSize
   * @param limitWidth
   */
  private textToTextArrayWrapCache(
    text: string,
    fontSize: number,
    limitWidth: number,
    fontFamily?: string,
    fontWeight?: string,
  ): string[] {
    const widthInEm = limitWidth / fontSize;
    const normalizedWidthInEm = Number.isFinite(widthInEm) ? Number(widthInEm.toPrecision(12)) : widthInEm;
    const cacheKey = JSON.stringify([text, normalizedWidthInEm, getFontIdentity(fontFamily, fontWeight)]);
    const cacheValue = this.textArrayCache.get(cacheKey);
    if (cacheValue) {
      return cacheValue;
    }
    const lines = this.textToTextArray(
      text,
      TEXT_RENDER_SIZE,
      normalizedWidthInEm * TEXT_RENDER_SIZE,
      fontFamily,
      fontWeight,
    );
    this.textArrayCache.set(cacheKey, lines);
    return lines;
  }

  /**
   * 渲染多行文本的辅助函数
   * 将一段字符串分割成多行数组，遇到宽度限制和换行符进行换行。
   * 复用 font.tsx 中的公共函数
   * @param text
   */
  private textToTextArray(
    text: string,
    fontSize: number,
    limitWidth: number,
    fontFamily?: string,
    fontWeight?: string,
  ): string[] {
    return splitTextToLines(text, fontSize, limitWidth, fontFamily, fontWeight);
  }

  /**
   * 测量多行文本的大小
   * @param text
   * @param fontSize
   * @param limitWidth
   * @returns
   */
  measureMultiLineTextSize(
    text: string,
    fontSize: number,
    limitWidth: number,
    lineHeight: number = 1.2,
    fontFamily?: string,
    fontWeight?: string,
  ): Vector {
    const lines = this.textToTextArrayWrapCache(text, fontSize, limitWidth, fontFamily, fontWeight);
    let maxWidth = 0;
    let totalHeight = 0;

    for (const line of lines) {
      maxWidth = Math.max(maxWidth, getTextSize(line, fontSize, fontFamily, fontWeight).x);
      totalHeight += fontSize * lineHeight;
    }

    return new Vector(maxWidth, totalHeight);
  }
}
