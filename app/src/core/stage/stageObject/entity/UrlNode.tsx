import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { NodeMoveShadowEffect } from "@/core/service/feedbackService/effectEngine/concrete/NodeMoveShadowEffect";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import type { ResizeAble } from "@/core/stage/stageObject/abstract/StageObjectInterface";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { getTextSize } from "@/utils/font";
import { Color, ProgressNumber, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Rectangle } from "@graphif/shapes";

/**
 * 网页链接节点
 * 通过在舞台上ctrl+v触发创建
 * 一旦创建，url就不能改了，因为也不涉及修改。
 */
@passExtraAtArg1
@passObject
export class UrlNode extends ConnectableEntity implements ResizeAble {
  @id
  @serializable
  uuid: string;
  @serializable
  title: string;
  // 网页链接
  @serializable
  url: string;
  @serializable
  color: Color;
  @serializable
  public collisionBox: CollisionBox;

  static width: number = 300;
  static height: number = 150;
  /** 下面写网址那一块的高度，上面都是标题 */
  private static readonly urlHeight = 50;
  /** 最小能拖到多小 */
  private static readonly minSize = new Vector(140, 110);
  /** 是否正在编辑标题 */
  _isEditingTitle: boolean = false;
  /** 鼠标是否悬浮在标题上 */
  isMouseHoverTitle: boolean = false;
  /** 鼠标是否悬浮在url上 */
  isMouseHoverUrl: boolean = false;

  public get isEditingTitle() {
    return this._isEditingTitle;
  }
  public set isEditingTitle(value: boolean) {
    this._isEditingTitle = value;
    this.project.urlNodeRenderer.render(this);
  }
  get geometryCenter(): Vector {
    return this.collisionBox.getRectangle().center;
  }
  /** 上面标题那一块的高度 */
  get titleHeight(): number {
    return this.rectangle.size.y - UrlNode.urlHeight;
  }
  /**
   * 获取上方标题部分的矩形区域
   */
  get titleRectangle(): Rectangle {
    const rect = this.rectangle;
    return new Rectangle(rect.location, new Vector(rect.size.x, this.titleHeight));
  }
  get urlRectangle(): Rectangle {
    const rect = this.rectangle;
    return new Rectangle(
      rect.location.add(new Vector(0, this.titleHeight)),
      new Vector(rect.size.x, UrlNode.urlHeight),
    );
  }
  /**
   * 只读，获取节点的矩形
   * 若要修改节点的矩形，请使用 moveTo等 方法
   */
  public get rectangle(): Rectangle {
    return this.collisionBox.shapes[0] as Rectangle;
  }
  move(delta: Vector): void {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = newRectangle.location.add(delta);
    this.collisionBox.shapes[0] = newRectangle;

    // 移动雪花特效
    if (!this.isHiddenBySectionCollapse) {
      this.project.effects.addEffect(new NodeMoveShadowEffect(new ProgressNumber(0, 30), this.rectangle, delta));
    }
    this.updateFatherSectionByMove();
    // 移动其他实体，递归碰撞
    this.updateOtherEntityLocationByMove();
  }
  /**
   * 将某个物体 的最小外接矩形的左上角位置 移动到某个位置
   * @param location
   */
  moveTo(location: Vector): void {
    const newRectangle = this.rectangle.clone();
    newRectangle.location = location.clone();
    this.collisionBox.shapes[0] = newRectangle;
    this.updateFatherSectionByMove();
  }
  isHiddenBySectionCollapse: boolean = false;

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      title = "",
      details = [],
      url = "",
      collisionBox = new CollisionBox([new Rectangle(Vector.getZero(), new Vector(UrlNode.width, UrlNode.height))]),
      color = Color.Transparent,
    },
  ) {
    super();
    this.uuid = uuid;
    this.details = details;
    this.title = title;
    this.url = url;
    this.color = color;
    this.collisionBox = collisionBox;
  }

  rename(title: string): void {
    // 自己调过大小的，改标题时不动它的大小
    const isResized = !this.rectangle.size.equals(this.sizeForTitle());
    this.title = title;
    if (!isResized) this.resize(this.sizeForTitle());
  }

  private sizeForTitle(): Vector {
    const { x, y } = getTextSize(this.title, Renderer.FONT_SIZE).add(Vector.same(Renderer.NODE_PADDING * 2));
    return new Vector(Math.max(x, UrlNode.width), Math.max(y, UrlNode.height));
  }

  private resize(size: Vector) {
    this.collisionBox.shapes[0] = new Rectangle(this.rectangle.location.clone(), size);
    this.updateFatherSectionByMove();
  }

  get keepsRatio(): boolean {
    return false;
  }

  resizeTo(size: Vector): void {
    const { minSize } = UrlNode;
    this.resize(new Vector(Math.max(minSize.x, size.x), Math.max(minSize.y, size.y)));
  }
}
