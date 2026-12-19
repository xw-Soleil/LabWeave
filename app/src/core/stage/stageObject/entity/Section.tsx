import { Project } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { CollisionBox } from "@/core/stage/stageObject/collisionBox/collisionBox";
import { MultiTargetUndirectedEdge } from "@/core/stage/stageObject/association/MutiTargetUndirectedEdge";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { getTextSize } from "@/utils/font";
import { Color, Vector } from "@graphif/data-structures";
import { id, passExtraAtArg1, passObject, serializable } from "@graphif/serializer";
import { Line, Rectangle, Shape } from "@graphif/shapes";
import { Value } from "platejs";

/** 调范围的小方块管哪几条边：x 是 -1 左、1 右、0 不动；y 是 -1 上、1 下、0 不动 */
export type SectionResizeHandle = { x: -1 | 0 | 1; y: -1 | 0 | 1 };
const SIDES = [-1, 0, 1] as const;
const ENDS = [-1, 1] as const;

@passExtraAtArg1
@passObject
export class Section extends ConnectableEntity {
  /**
   * 节点是否被选中
   */
  _isSelected: boolean = false;
  @id
  @serializable
  public uuid: string;
  _isEditingTitle: boolean = false;
  private _collisionBoxWhenCollapsed: CollisionBox;
  @serializable
  private _collisionBoxNormal: CollisionBox;
  @serializable
  private manualBounds?: Rectangle;
  /** 正在拖小方块调范围时，松手后会进来的节点，画面上用来提示。不存盘 */
  resizePreview: { joining: Entity[] } | null = null;

  public get isEditingTitle() {
    return this._isEditingTitle;
  }
  public set isEditingTitle(value: boolean) {
    this._isEditingTitle = value;
    this.project.sectionRenderer.render(this);
  }

  /**
   * 小于多少的情况下，开始渲染大标题
   */
  static bigTitleCameraScale = 0.2;

  public get collisionBox(): CollisionBox {
    if (this.isCollapsed) {
      return this._collisionBoxWhenCollapsed;
    } else if (this.locked) {
      // 锁定状态下使用整个矩形作为碰撞箱
      return new CollisionBox([this.rectangle]);
    } else {
      return this._collisionBoxNormal;
    }
  }

  /** 获取折叠状态下的碰撞箱 */
  private collapsedCollisionBox(): CollisionBox {
    const centerLocation = this._collisionBoxNormal.getRectangle().center;
    const collapsedRectangleSize = getTextSize(this.text, Renderer.FONT_SIZE).add(
      Vector.same(Renderer.NODE_PADDING).multiply(2),
    );
    const collapsedRectangle = new Rectangle(
      centerLocation.clone().subtract(collapsedRectangleSize.multiply(0.5)),
      collapsedRectangleSize,
    );
    return new CollisionBox([collapsedRectangle]);
  }

  @serializable
  color: Color = Color.Transparent;
  @serializable
  text: string;
  @serializable
  children: Entity[];

  /** 是否是折叠状态 */
  @serializable
  isCollapsed: boolean;
  /**
   * 是否锁定 Section 内部物体
   * 当 locked 为 true 时，Section 内部的所有物体都不能移动或删除
   */
  @serializable
  locked: boolean = false;
  /**
   * 边框样式：实线、虚线、无边框
   */
  @serializable
  borderStyle: "solid" | "dashed" | "none" = "solid";
  isHiddenBySectionCollapse = false;

  constructor(
    protected readonly project: Project,
    {
      uuid = crypto.randomUUID() as string,
      text = "",
      collisionBox = new CollisionBox([new Rectangle(new Vector(0, 0), new Vector(0, 0))]),
      _collisionBoxNormal: collisionBoxNormal = undefined as CollisionBox | undefined,
      manualBounds = undefined as Rectangle | undefined,
      color = Color.Transparent,
      locked = false,
      isCollapsed = false,
      children = [] as Entity[],
      details = [] as Value,
      borderStyle = "solid" as "solid" | "dashed" | "none",
    } = {},
    public unknown = false,
  ) {
    super();
    this.uuid = uuid;

    if (collisionBoxNormal) {
      // 从序列化数据恢复：直接使用保存的 _collisionBoxNormal（含正确位置）
      this._collisionBoxNormal = collisionBoxNormal;
    } else {
      // 新建：从 collisionBox 参数构建 _collisionBoxNormal
      const rect = collisionBox.getRectangle();
      const shapes: Shape[] = rect.getBoundingLines();
      this._collisionBoxNormal = new CollisionBox(shapes);
    }
    this._collisionBoxWhenCollapsed = collisionBox;
    this.manualBounds = manualBounds;

    this.color = color;
    this.text = text;
    this.locked = locked;
    this.isCollapsed = isCollapsed;
    this.details = details;
    this.children = children;
    this.borderStyle = borderStyle;
    // 一定要放在最后
    this.adjustLocationAndSize();
  }

  /**
   * 根据多个实体创建Section
   * @param entities
   */
  static fromEntities(project: Project, entities: Entity[]): Section {
    const section = new Section(project, {
      text: "section",
      children: entities,
      borderStyle: Settings.sectionInitBorderStyle,
    });

    return section;
  }

  rename(newName: string) {
    this.text = newName;
    this.adjustLocationAndSize();
  }

  /**
   * 根据子内容 自动调整分组框的位置和大小
   * 如果没有子内容，则
   *   自动调整大小为 标题+padding，位置为 当前碰撞箱外接矩形的左上角
   */
  adjustLocationAndSize() {
    // 手动拖大过的框不会缩回去；里面的内容挪到框外时照样跟着撑大
    const content = this.getContentBounds();
    this.setBounds(this.manualBounds ? Rectangle.getBoundingRectangle([this.manualBounds, content]) : content);
  }

  /** 正好包住里面内容（四周留白 30）的范围 */
  private getContentBounds() {
    let rectangle: Rectangle;
    const titleSize = getTextSize(this.text, Renderer.FONT_SIZE);

    const titleBarHeight = this.text === "" ? 0 : 50;

    if (this.children.length === 0) {
      rectangle = new Rectangle(
        this.manualBounds?.location ?? this._collisionBoxNormal.getRectangle().location,
        new Vector(Math.max(titleSize.x + Renderer.NODE_PADDING * 2, 100), 100),
      );
    } else {
      const bounds = this.children.map((child) => child.collisionBox.getRectangle());
      const descendants = new Set<Entity>();
      const collect = (entity: Entity) => {
        if (descendants.has(entity)) return;
        descendants.add(entity);
        if (entity instanceof Section && !entity.isCollapsed) entity.children.forEach(collect);
      };
      this.children.forEach(collect);
      // 只包含端点全部在框内的包围线；跨分组连线不能反过来撑大两边的框。
      for (const edge of this.project.stageManager.getAssociations()) {
        if (
          edge instanceof MultiTargetUndirectedEdge &&
          edge.renderType !== "line" &&
          edge.associationList.length >= 2 &&
          edge.associationList.every((node) => descendants.has(node))
        ) {
          bounds.push(edge.collisionBox.getRectangle());
        }
      }
      // 调整展开状态
      rectangle = Rectangle.getBoundingRectangle(bounds, 30);
      rectangle.size.x = Math.max(rectangle.size.x, titleSize.x + Renderer.NODE_PADDING * 2);
      // 留白范围在上面调整
      rectangle.location = rectangle.location.subtract(new Vector(0, titleBarHeight));
      rectangle.size = rectangle.size.add(new Vector(0, titleBarHeight));
    }

    return rectangle;
  }

  private setBounds(rectangle: Rectangle) {
    const titleBarHeight = this.text === "" ? 0 : 50;
    this._collisionBoxNormal.shapes = rectangle.getBoundingLines();
    // 群友需求：希望分组框扩大交互范围，标题也能拖动
    if (titleBarHeight > 0) {
      const newRect = new Rectangle(rectangle.location.clone(), new Vector(rectangle.size.x, titleBarHeight));
      this._collisionBoxNormal.shapes.push(newRect);
    }
    // 调整折叠状态
    this._collisionBoxWhenCollapsed = this.collapsedCollisionBox();
  }

  get canResize() {
    return (
      this.isSelected &&
      !this.isCollapsed &&
      !this.locked &&
      !this.nearestLockedAncestorSection &&
      !this.isHiddenBySectionCollapse &&
      !this.isEditingTitle &&
      !Settings.viewerMode &&
      Settings.mouseLeftMode === "selectAndMove" &&
      !this.project.sectionMethods.isEntityCoveredByBigTitleSection(this)
    );
  }

  /** 屏幕像素。缩小时收小手柄，50% 以上仍用原来的 9 像素。 */
  get resizeHandleSize() {
    return Math.min(9, 4 + 10 * this.project.camera.currentScale);
  }

  private get resizeHandleReach() {
    return (this.resizeHandleSize / 2 + 2.5) / this.project.camera.currentScale;
  }

  /**
   * 选中后用来调范围的小方块：四个角，边够长时再加四条边的中点。
   * 只有拖它们才调范围；边框其余地方照旧是挪动整个分组框。
   */
  getResizeHandles(): { handle: SectionResizeHandle; location: Vector }[] {
    if (!this.canResize) return [];
    const rect = this.rectangle;
    // 相邻角点的命中区会重合时，把边框留给拖动整个分组。
    if (Math.min(rect.width, rect.height) <= 2 * this.resizeHandleReach) return [];
    // 边在屏幕上短于 48 像素时，中点的小方块会和角上的挤在一起
    const room = 48 / this.project.camera.currentScale;
    const handles: { handle: SectionResizeHandle; location: Vector }[] = [];
    for (const x of rect.width >= room ? SIDES : ENDS) {
      for (const y of rect.height >= room ? SIDES : ENDS) {
        if (x === 0 && y === 0) continue;
        const location = new Vector(rect.center.x + (x * rect.width) / 2, rect.center.y + (y * rect.height) / 2);
        if (this.details.length && this.isMouseInDetailsButton(location)) continue;
        handles.push({ handle: { x, y }, location });
      }
    }
    return handles;
  }

  get hasManualBounds() {
    return !!this.manualBounds;
  }

  /** 丢掉手动调的范围，回到自动贴合内容。本来就是自动贴合的返回 false */
  fitToContent(): boolean {
    if (!this.manualBounds) return false;
    this.manualBounds = undefined;
    this.adjustLocationAndSize();
    this.updateFatherSectionByMove();
    return true;
  }

  /** 这个位置按在哪个小方块上（比画出来的略大一圈，好点中） */
  findResizeHandle(point: Vector): SectionResizeHandle | null {
    const reach = this.resizeHandleReach;
    const hit = this.getResizeHandles().find(
      ({ location }) => Math.abs(location.x - point.x) <= reach && Math.abs(location.y - point.y) <= reach,
    );
    return hit?.handle ?? null;
  }

  /**
   * 开始拖一个小方块调范围。框跟着鼠标走，里面的内容不动。
   * 往里缩到正好包住内容就停住，不会把节点缩出去（拿出去靠直接拖出框）；
   * 往外拉时，中心被圈进来的节点松手后进组。
   * @param point 按下的位置
   */
  beginResize(handle: SectionResizeHandle, point: Vector) {
    if (!this.canResize) return null;
    const start = this.rectangle;
    const titleBarHeight = this.text === "" ? 0 : 50;
    const smallest = new Vector(
      Math.min(start.width, Math.max(getTextSize(this.text, Renderer.FONT_SIZE).x + Renderer.NODE_PADDING * 2, 100)),
      Math.min(start.height, titleBarHeight + 50),
    );
    // 每条边最多缩到哪里
    const limit: { left: number; top: number; right: number; bottom: number } = this.children.length
      ? this.getContentBounds()
      : {
          left: start.right - smallest.x,
          top: start.bottom - smallest.y,
          right: start.left + smallest.x,
          bottom: start.top + smallest.y,
        };
    const centerOf = (entity: Entity) => entity.collisionBox.getRectangle().center;
    let dragged = start;
    // 开始拖之前中心就在框里的不算：那是原本就叠在框上、没有归进来的东西
    const joining = () =>
      (this.parentSection?.children ?? this.project.stageManager.getTopLevelEntities()).filter(
        (entity) =>
          entity !== this &&
          !(entity instanceof ImageNode && entity.isBackground) &&
          dragged.isPointIn(centerOf(entity)) &&
          !start.isPointIn(centerOf(entity)),
      );
    return {
      update: (location: Vector) => {
        const delta = location.subtract(point);
        dragged = Rectangle.fromEdges(
          handle.x < 0 ? Math.min(start.left + delta.x, limit.left) : start.left,
          handle.y < 0 ? Math.min(start.top + delta.y, limit.top) : start.top,
          handle.x > 0 ? Math.max(start.right + delta.x, limit.right) : start.right,
          handle.y > 0 ? Math.max(start.bottom + delta.y, limit.bottom) : start.bottom,
        );
        this.setBounds(dragged);
        this.resizePreview = { joining: joining() };
      },
      finish: () => {
        this.resizePreview = null;
        if (dragged.size.equals(start.size) && dragged.location.equals(start.location)) return false;
        if (!this.project.stage.includes(this)) return false;
        const joined = joining();
        for (const entity of joined) this.project.sectionInOutManager.attachEntityToSection(entity, this);
        if (joined.length) this.project.stageManager.updateReferences();
        // 缩到正好包住内容，等于想让框贴着内容：回到自动贴合，以后内容少了框还会跟着缩
        const fitted = this.getContentBounds();
        const settled = Rectangle.getBoundingRectangle([dragged, fitted]);
        this.manualBounds =
          this.children.length && settled.size.equals(fitted.size) && settled.location.equals(fitted.location)
            ? undefined
            : dragged;
        this.adjustLocationAndSize();
        for (let parent = this.parentSection; parent; parent = parent.parentSection) parent.adjustLocationAndSize();
        return true;
      },
    };
  }
  /**
   * 根据自身的折叠状态调整子节点的状态
   * 以屏蔽触碰和显示
   */
  adjustChildrenStateByCollapse(parentCollapsed = false) {
    const shouldHide = parentCollapsed || this.isCollapsed;
    if (shouldHide) {
      this.children.forEach((child) => {
        child.isHiddenBySectionCollapse = true;
        if (child instanceof Section) {
          child.adjustChildrenStateByCollapse(true);
        }
      });
    } else {
      this.children.forEach((child) => {
        if (child instanceof Section) {
          child.adjustChildrenStateByCollapse(false);
        }
      });
    }
  }

  /**
   * 获取节点的选中状态
   */
  public get isSelected() {
    return this._isSelected;
  }
  public set isSelected(value: boolean) {
    this._isSelected = value;
  }

  /**
   * 只读，获取节点的矩形
   * 若要修改节点的矩形，请使用 moveTo等 方法
   */
  public get rectangle(): Rectangle {
    if (this.isCollapsed) {
      return this._collisionBoxWhenCollapsed.getRectangle();
    } else {
      const topLine: Line = this._collisionBoxNormal.shapes[0] as Line;
      const rightLine: Line = this._collisionBoxNormal.shapes[1] as Line;
      const bottomLine: Line = this._collisionBoxNormal.shapes[2] as Line;
      const leftLine: Line = this._collisionBoxNormal.shapes[3] as Line;
      return new Rectangle(
        new Vector(leftLine.start.x, topLine.start.y),
        new Vector(rightLine.end.x - leftLine.start.x, bottomLine.end.y - topLine.start.y),
      );
    }
  }

  public get geometryCenter() {
    return this.rectangle.location.clone().add(this.rectangle.size.clone().multiply(0.5));
  }

  translateBounds(delta: Vector) {
    if (this.manualBounds) this.manualBounds = this.manualBounds.translate(delta);
    for (const shape of [...this._collisionBoxNormal.shapes, ...this._collisionBoxWhenCollapsed.shapes]) {
      if (shape instanceof Line) {
        shape.start = shape.start.add(delta);
        shape.end = shape.end.add(delta);
      } else if (shape instanceof Rectangle) {
        shape.location = shape.location.add(delta);
      }
    }
  }

  move(delta: Vector): void {
    const outermostMove = this.project.sectionMoveDepth === 0;
    this.project.sectionMoveDepth++;
    try {
      // 让自己移动
      this.translateBounds(delta);
      // 让内部元素也移动
      for (const child of this.children) {
        // 跳过已被选中的子元素，避免重复移动（解决速度叠加bug）
        if (child.isSelected) {
          continue;
        }
        child.move(delta);
      }
    } finally {
      this.project.sectionMoveDepth--;
    }

    // 移动雪花特效
    if (!this.isHiddenBySectionCollapse) {
      this.project.effects.addMoveShadow(this.rectangle, delta);
    }
    if (outermostMove) {
      this.updateFatherSectionByMove();
      // 移动其他实体，递归碰撞
      this.updateOtherEntityLocationByMove();
    }
  }
  protected override collideWithOtherEntity(other: Entity): void {
    if (!Settings.isEnableEntityCollision) {
      return;
    }
    if (other instanceof Section) {
      if (this.project.sectionMethods.isEntityInSection(this, other)) {
        return;
      }
    }
    if (this.project.sectionMethods.isEntityInSection(other, this)) {
      return;
    }
    super.collideWithOtherEntity(other);
  }

  /**
   * 将某个物体 的最小外接矩形的左上角位置 移动到某个位置
   * @param location
   */
  moveTo(location: Vector): void {
    const currentLeftTop = this.rectangle.location;
    const delta = location.clone().subtract(currentLeftTop);
    this.move(delta);
    this.updateFatherSectionByMove();
  }
}
