import type { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { TEXT_PADDING } from "@/core/research/CardLook";
import { layoutRichText, type RichTextLayout, type RichTextLayoutOptions } from "@/core/research/RichTextLayout";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import type { ResizeAble, ResizeHandle } from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { getTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";
import type { Value } from "platejs";

export type TextNodeAlign = "left" | "center" | "right";

/**
 *
 * 文字节点类
 * 2024年10月20日：Node 改名为 TextNode，防止与 原生 Node 类冲突
 */
@passExtraAtArg1
@passObject
export class TextNode extends ConnectableEntity implements ResizeAble {
  public override get clipConnectionToBoundary(): boolean {
    return true;
  }

  @id
  @serializable
  uuid: string;
  @serializable
  text: string;
  @serializable
  public collisionBox: CollisionBox;
  @serializable
  color: Color = Color.Transparent;

  /**
   * 字体缩放级别，整数，基准值为0，对应默认字体大小
   * 计算公式：finalFontSize = Renderer.FONT_SIZE * Math.pow(2, fontScaleLevel)
   */
  @serializable
  public fontScaleLevel: number = 0;

  /** 没定过宽度的框一行最多放这么多个字（按自己的字号算），更长的折行往下长 */
  static readonly AUTO_WRAP_EM = 20;
  /** 最窄能拖到多窄 */
  private static readonly MIN_WIDTH = 60;

  /**
   * 调整大小的模式
   * auto：短文字贴着字，长文字到 AUTO_WRAP_EM 个字宽就折行
   * manual：宽度由用户拖出来定住，高度自动撑开。
   */
  @serializable
  public sizeAdjust: string = "auto";

  /** 用户把框拖得比字高时，框至少这么高；0 是跟着字走。字多到放不下时照样往下长 */
  @serializable
  public minHeight: number = 0;

  /**
   * 自定义字体，空字符串表示使用默认字体
   */
  @serializable
  public fontFamily: string = "";

  /**
   * 自定义字重，空字符串表示使用 normal
   */
  @serializable
  public fontWeight: string = "";

  /**
   * 边框样式：实线、虚线、无边框
   */
  @serializable
  public borderStyle: "solid" | "dashed" | "none" = "solid";

  /**
   * 水平对齐：默认靠左，和旧白板多行排版一致
   */
  @serializable
  public textAlign: TextNodeAlign = "left";

  /**
   * 节点是否被选中
   */
  _isSelected: boolean = false;

  /**
   * 获取节点的选中状态
   */
  public get isSelected() {
    return this._isSelected;
  }

  /**
   * 只读，获取节点的矩形
   * 若要修改节点的矩形，请使用 moveTo等 方法
   */
  public get rectangle(): Rectangle {
    return this.collisionBox.shapes[0] as Rectangle;
  }

  public get geometryCenter() {
    return this.rectangle.location.clone().add(this.rectangle.size.clone().multiply(0.5));
  }

  public set isSelected(value: boolean) {
    this._isSelected = value;
  }

  /**
   * 是否在编辑文字，编辑时不渲染文字
   */
  _isEditing: boolean = false;

  public get isEditing() {
    return this._isEditing;
  }

  public set isEditing(value: boolean) {
    this._isEditing = value;
    // 编辑时符号都露出来、公式是原文，和平时的样子大小不同
    if (!value) this.fitToText();
    else if (this.resizeToText()) {
      // 只是打开来看，不推旁边的分组：退出时推走的不会自己回来
      for (let section = this.parentSection; section; section = section.parentSection) section.adjustLocationAndSize();
    }
    this.project.textNodeRenderer.renderTextNode(this);
    // 再主动渲染一次，确保即使渲染引擎停止，文字也能显示出来
  }
  isHiddenBySectionCollapse = false;

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      text = "",
      details = [],
      collisionBox = new CollisionBox([new Rectangle(Vector.getZero(), Vector.getZero())]),
      color = Color.Transparent,
      sizeAdjust = "auto",
      minHeight = 0,
      fontScaleLevel = 0,
      fontFamily = "",
      fontWeight = "",
      borderStyle = "solid" as "solid" | "dashed" | "none",
      textAlign = "left" as TextNodeAlign,
    }: {
      uuid?: string;
      text?: string;
      details?: Value;
      color?: Color;
      sizeAdjust?: "auto" | "manual";
      minHeight?: number;
      collisionBox?: CollisionBox;
      fontScaleLevel?: number;
      fontFamily?: string;
      fontWeight?: string;
      borderStyle?: "solid" | "dashed" | "none";
      textAlign?: TextNodeAlign;
    },
    public unknown = false,
  ) {
    super();
    this.uuid = uuid;
    this.text = text;
    this.details = details;
    this.collisionBox = collisionBox;
    this.color = color;
    this.sizeAdjust = sizeAdjust;
    this.minHeight = minHeight;
    this.fontScaleLevel = fontScaleLevel;
    this.fontFamily = fontFamily;
    this.fontWeight = fontWeight;
    this.borderStyle = borderStyle;
    this.textAlign = textAlign;
    // 初始化字体大小缓存
    this.updateFontSizeCache();
    // 旧文件存的是旧规则下的尺寸，打开时在这里就按现在的规则重新量
    this.fitToText();
  }

  /**
   * 字体大小缓存，避免重复计算
   */
  private fontSizeCache: number = Renderer.FONT_SIZE;

  /**
   * 获取当前字体大小
   */
  public getFontSize(): number {
    return this.fontSizeCache;
  }

  /**
   * 动态内边距，与字体大小等比缩放
   */
  public getPadding(): Vector {
    return new Vector(TEXT_PADDING.x, TEXT_PADDING.y).multiply(this.fontSizeCache / Renderer.FONT_SIZE);
  }

  /**
   * 动态边框粗细，与字体大小等比缩放，基准为 2px
   */
  public getBorderWidth(): number {
    return (this.fontSizeCache / Renderer.FONT_SIZE) * 2;
  }

  /**
   * 更新字体大小缓存
   * fontScaleLevel 存储的是"半个级别"，所以计算时要除以 2
   * 这样步长就是 0.5，避免了浮点数精度问题
   */
  private updateFontSizeCache(): void {
    this.fontSizeCache = Renderer.FONT_SIZE * 2 ** (this.fontScaleLevel / 2);
    if (this.fontSizeCache >= 2) {
      // 确保指数变化的过程中字体不会变小到0。
      // 加一点零头再取整：由字号反推出来的 fontScaleLevel 算回去可能是 27.9999…，不加就成了 27
      this.fontSizeCache = Math.floor(this.fontSizeCache + 1e-6);
    }
  }

  /** 常用字号：放大、缩小按这张表一档一档走（照 Word），也是右键菜单里列出来的那几个 */
  static readonly FONT_SIZES = [8, 10, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 64, 72, 96, 128, 192, 256];

  /**
   * 把字号定成 size。文件里存的仍是 fontScaleLevel（旧文件不用动），所以它可以不是整数
   * @param anchorRate 可选。缩放时保持固定的锚点（矩形内比例，如 (0.5,0.5) 为中心）。不传则保持左上角不变。
   */
  public setFontSize(size: number, anchorRate?: Vector): void {
    this.fontScaleLevel = 2 * Math.log2(size / Renderer.FONT_SIZE);
    this.updateFontSizeCache();
    const oldRect = this.rectangle.clone();
    this.fitToText();
    // 定过宽度的框改字号时只有高度变，上边不动
    if (anchorRate && this.sizeAdjust !== "manual") this._adjustLocationToKeepAnchor(oldRect, anchorRate);
  }

  public setFontScaleLevel(level: number) {
    this.fontScaleLevel = level;
    this.updateFontSizeCache();
    this.fitToText();
  }

  public setTextAlign(align: TextNodeAlign): void {
    this.textAlign = align;
  }

  public isBold(): boolean {
    const weight = this.fontWeight.trim().toLowerCase();
    if (!weight || weight === "normal") return false;
    if (weight === "bold") return true;
    const numeric = Number(weight);
    return Number.isFinite(numeric) && numeric >= 600;
  }

  public setBold(bold: boolean): void {
    const next = bold ? "bold" : "";
    if (this.fontWeight === next) return;
    this.fontWeight = next;
    this.fitToText();
  }

  /** 放大到常用字号里的下一档；已经是最大一档就不动 */
  public increaseFontSize(anchorRate?: Vector): void {
    const next = TextNode.FONT_SIZES.find((size) => size > this.getFontSize());
    if (next) this.setFontSize(next, anchorRate);
  }

  /** 缩小到常用字号里的上一档；已经是最小一档就不动 */
  public decreaseFontSize(anchorRate?: Vector): void {
    const previous = TextNode.FONT_SIZES.filter((size) => size < this.getFontSize()).at(-1);
    if (previous) this.setFontSize(previous, anchorRate);
  }

  /**
   * 在尺寸已变更后，根据旧矩形和锚点比例调整 location，使锚点在世界坐标中保持不变
   */
  private _adjustLocationToKeepAnchor(oldRect: Rectangle, anchorRate: Vector): void {
    const newSize = this.rectangle.size;
    const locationDelta = new Vector(
      (oldRect.size.x - newSize.x) * anchorRate.x,
      (oldRect.size.y - newSize.y) * anchorRate.y,
    );
    this.moveTo(oldRect.location.clone().add(locationDelta));
  }

  /** 文字一行最多能放多宽，不含内边距 */
  public get wrapWidth(): number {
    return this.sizeAdjust === "manual"
      ? Math.max(TextNode.MIN_WIDTH, this.rectangle.size.x) - this.getPadding().x * 2
      : TextNode.AUTO_WRAP_EM * this.getFontSize();
  }

  /** 排版规则。纯文字和带公式的框共用一套；编辑时标题照样变大，只是 # 这些符号都看得见 */
  public get textLayoutOptions(): Omit<RichTextLayoutOptions, "segments" | "getMathMetrics"> {
    return {
      fontSize: this.getFontSize(),
      lineHeight: 1.5,
      maxWidth: this.wrapWidth,
      markdown: this.isEditing ? "source" : true,
      hug: this.sizeAdjust !== "manual",
      measureText: (text, fontSize, bold) => getTextSize(text, fontSize, this.fontFamily, this.getFontWeight(bold)).x,
    };
  }

  /** 一段字用的字重：标题和加粗的字用粗体，框本身已经是粗体就用它自己的 */
  public getFontWeight(bold = false): string {
    return bold && !this.isBold() ? "bold" : this.fontWeight;
  }

  private textLayout: { inputs: unknown[]; layout: RichTextLayout } | null = null;

  /** 一行一行的排版。量尺寸、画布、导出 SVG 都用这一份，折行才不会对不上 */
  public getTextLayout(): RichTextLayout {
    const inputs = [
      this.text,
      this.getFontSize(),
      this.fontFamily || Settings.defaultFontFamily,
      this.fontWeight,
      this.wrapWidth,
      this.sizeAdjust,
      this.isEditing,
    ];
    if (this.textLayout?.inputs.every((input, index) => input === inputs[index])) return this.textLayout.layout;
    const layout = layoutRichText({
      ...this.textLayoutOptions,
      segments: [{ type: "text", text: this.text ?? "" }],
      getMathMetrics: () => null,
    });
    this.textLayout = { inputs, layout };
    return layout;
  }

  /** 排成这样的字，框要多大 */
  public boxSizeFor(layout: Pick<RichTextLayout, "width" | "height">): Vector {
    const width = this.sizeAdjust === "manual" ? this.wrapWidth : layout.width;
    const size = this.getPadding().multiply(2).add(new Vector(width, layout.height));
    return new Vector(size.x, Math.max(size.y, this.minHeight));
  }

  /** 按文字重新量一遍：没定过宽度的贴着文字，最多 20 个字宽；定过宽度的只重算高度 */
  public fitToText() {
    if (this.resizeToText()) this.updateFatherSectionByMove();
  }

  /** 只改自己的大小；外面的框还要跟着变时返回 true */
  private resizeToText(): boolean {
    if (this.project.inlineMath?.resize(this)) return false;
    const size = this.boxSizeFor(this.getTextLayout());
    // 没变就不动：拖动画布时会把所有框重新量一遍，不能每次都去推旁边的分组
    if (this.rectangle.size.equals(size)) return false;
    this.collisionBox.shapes[0] = new Rectangle(this.rectangle.location.clone(), size);
    return true;
  }

  rename(text: string) {
    this.text = text;
    this.fitToText();
    // 向孪生兄弟同步 text（_isSyncing 为 true 时说明自己正在被同步写入，跳过避免循环）
    if (!this._isSyncing) {
      this.project.syncAssociationManager.syncFrom(this, "text");
    }
  }

  get keepsRatio(): boolean {
    return false;
  }

  /** 拖过宽度以后宽度就定住了，高度跟着文字走；拖得比字高时，多出来的留着 */
  resizeTo(size: Vector, handle: ResizeHandle): void {
    if (handle.y !== 0) this.minHeight = 0;
    if (handle.x !== 0) this.resizeWidthTo(size.x);
    if (handle.y === 0) return;
    this.fitToText();
    if (size.y <= this.rectangle.size.y) return;
    this.minHeight = size.y;
    this.fitToText();
  }

  resetSize(): boolean {
    if (this.sizeAdjust !== "manual" && this.minHeight === 0) return false;
    this.sizeAdjust = "auto";
    this.minHeight = 0;
    this.fitToText();
    return true;
  }

  resizeWidthTo(width: number) {
    this.sizeAdjust = "manual";
    this.collisionBox.shapes[0] = new Rectangle(
      this.rectangle.location.clone(),
      new Vector(Math.max(TextNode.MIN_WIDTH, width), this.rectangle.size.y),
    );
    this.fitToText();
    this.updateFatherSectionByMove();
  }

  /** 回到跟着文字走的宽度。本来就是的返回 false */
  fitWidthToText(): boolean {
    if (this.sizeAdjust !== "manual") return false;
    this.sizeAdjust = "auto";
    this.fitToText();
    return true;
  }

  /**
   * 将某个物体移动一小段距离
   * @param delta
   */
  move(delta: Vector) {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = newRectangle.location.add(delta);
    this.collisionBox.shapes[0] = newRectangle;

    // 移动雪花特效
    if (!this.isHiddenBySectionCollapse) {
      this.project.effects.addMoveShadow(this.rectangle, delta);
    }
    this.updateFatherSectionByMove();
    // 移动其他实体，递归碰撞
    this.updateOtherEntityLocationByMove();
  }

  protected override collideWithOtherEntity(other: Entity): void {
    if (!Settings.isEnableEntityCollision) {
      return;
    }
    if (other instanceof Section) {
      // 如果碰撞的东西是一个section
      // 如果自己是section的子节点，则不移动
      if (this.project.sectionMethods.isEntityInSection(this, other)) {
        return;
      }
    }
    super.collideWithOtherEntity(other);
  }

  /**
   * 将某个物体 的最小外接矩形的左上角位置 移动到某个位置
   * @param location
   */
  moveTo(location: Vector) {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = location.clone();
    this.collisionBox.shapes[0] = newRectangle;
    this.updateFatherSectionByMove();
  }
}
