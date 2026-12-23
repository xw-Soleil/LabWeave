import { Project, service } from "@/core/Project";
import { cardLookOf, cornerRadius, pictureRadius, renderFilledCard } from "@/core/research/CardLook";
import { Settings } from "@/core/service/Settings";
import { ConnectableEntity } from "@/core/stage/stageObject/abstract/ConnectableEntity";
import { Entity } from "@/core/stage/stageObject/abstract/StageEntity";
import { ConnectPoint } from "@/core/stage/stageObject/entity/ConnectPoint";
import { ExtensionEntity } from "@/core/stage/stageObject/entity/ExtensionEntity";
import { FileCardNode } from "@/core/stage/stageObject/entity/FileCardNode";
import { InspirationCardNode } from "@/core/stage/stageObject/entity/InspirationCardNode";
import { renderInspirationCard } from "@/core/research/InspirationCardRenderer";
import { renderCutNameHint } from "@/core/research/SectionNameRenderer";
import { ImageNode } from "@/core/stage/stageObject/entity/ImageNode";
import { MediaNode } from "@/core/stage/stageObject/entity/MediaNode";
import { PenStroke } from "@/core/stage/stageObject/entity/PenStroke";
import { ReferenceBlockNode } from "@/core/stage/stageObject/entity/ReferenceBlockNode";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { SvgNode } from "@/core/stage/stageObject/entity/SvgNode";
import { TextNode } from "@/core/stage/stageObject/entity/TextNode";
import { UrlNode } from "@/core/stage/stageObject/entity/UrlNode";
import { DetailsManager } from "@/core/stage/stageObject/tools/entityDetailsManager";
import { Color, Vector } from "@graphif/data-structures";
import { Rectangle } from "@graphif/shapes";
import { ExtensionEntityRenderer } from "./ExtensionEntityRenderer";
import { renderFileCard } from "./FileCardRenderer";

const OVERLAP_HINT_COLOR = new Color(220, 38, 38);

/**
 * 处理节点相关的绘制
 */
@service("entityRenderer")
export class EntityRenderer {
  private sectionSortedZIndex: Section[] = [];
  public extensionEntityRenderer: ExtensionEntityRenderer;

  constructor(private readonly project: Project) {
    this.extensionEntityRenderer = new ExtensionEntityRenderer(this.project);
  }

  /**
   * 对所有section排序一次
   * 为了防止每帧都调用导致排序，为了提高性能
   * 决定：每隔几秒更新一次
   */
  sortSectionsByZIndex() {
    const sections = this.project.stageManager.getSections();
    sections.sort((a, b) => a.collisionBox.getRectangle().top - b.collisionBox.getRectangle().top);
    this.sectionSortedZIndex = sections;
  }

  private tickNumber = 0;

  renderAllSectionsBackground(viewRectangle: Rectangle) {
    if (this.sectionSortedZIndex.length !== this.project.stageManager.getSections().length) {
      this.sortSectionsByZIndex();
    } else {
      // 假设fps=60，则10秒更新一次
      if (this.tickNumber % 600 === 0) {
        this.sortSectionsByZIndex();
      }
    }
    // 1 遍历所有section实体，画底部颜色
    for (const section of this.sectionSortedZIndex) {
      if (this.project.renderer.isOverView(viewRectangle, section)) {
        continue;
      }
      this.project.sectionRenderer.renderBackgroundColor(section);
    }
    // 最后更新帧
    this.tickNumber++;
  }

  /**
   * 盖在卡片和连线上面的分组名字。先画里层的，外层停在画布上边的名字条才能盖住它们。
   * raised 是停在画布上边的那些，要等卡片角上的标记画完再画，连标记一起盖住
   */
  renderAllSectionNames(viewRectangle: Rectangle, raised: boolean) {
    const sections = [...this.project.stageManager.getSections()].sort((a, b) => b.sectionDepth - a.sectionDepth);
    for (const section of sections) {
      if (!this.project.renderer.isOverView(viewRectangle, section)) {
        this.renderSectionName(section, raised);
      }
    }
    if (raised) renderCutNameHint(this.project);
  }

  renderSectionName(section: Section, raised: boolean) {
    if (this.project.sectionRenderer.renderName(section, raised)) this.renderSectionMarks(section);
  }

  /**
   * 检查实体是否应该被跳过渲染
   */
  private shouldSkipEntity(entity: Entity, viewRectangle: Rectangle): boolean {
    return (
      entity instanceof Section ||
      entity instanceof PenStroke ||
      this.project.renderer.isOverView(viewRectangle, entity)
    );
  }

  private isBackgroundImageNode(entity: Entity): boolean {
    return entity instanceof ImageNode && entity.isBackground;
  }

  /**
   * 统一渲染所有实体
   */
  renderAllEntities(viewRectangle: Rectangle) {
    const entities = this.project.stageManager.getEntities();

    // 先渲染所有背景图片
    entities.forEach((entity) => {
      if (this.isBackgroundImageNode(entity) && !this.project.renderer.isOverView(viewRectangle, entity)) {
        this.renderEntity(entity);
      }
    });

    // 再渲染所有非背景图片的实体
    for (const entity of entities) {
      if (this.isBackgroundImageNode(entity) || this.shouldSkipEntity(entity, viewRectangle)) {
        continue;
      }
      this.renderEntity(entity);
    }
    // 3 遍历所有section实体，画顶部大文字
    for (const section of this.project.stageManager.getSections()) {
      if (this.project.renderer.isOverView(viewRectangle, section)) {
        continue;
      }
      this.renderSection(section);
    }
    // 4 遍历所有涂鸦实体
    for (const penStroke of this.project.stageManager.getPenStrokes()) {
      if (this.project.renderer.isOverView(viewRectangle, penStroke)) {
        continue;
      }
      this.renderEntity(penStroke);
    }
    this.renderOverlapHints(viewRectangle);
  }

  renderSection(section: Section) {
    if (!this.project.sectionRenderer.render(section)) this.renderSectionMarks(section);
  }

  private renderSectionMarks(section: Section) {
    // details右上角小按钮
    if (this.project.camera.currentScale > 0.065 && !section.isHiddenBySectionCollapse) {
      this.project.entityDetailsButtonRenderer.render(section);
    }
    this.renderEntityDebug(section);
    this.renderEntityTagShap(section);
  }

  /** 科研模式拖动时，被拖动的实体压住的实体描红（松手后会把被拖的挪开） */
  private renderOverlapHints(viewRectangle: Rectangle) {
    const hinted = this.project.controller.entityClickSelectAndMove.overlapHintEntities;
    if (hinted.size === 0) return;
    const scale = this.project.camera.currentScale;
    for (const entity of hinted) {
      if (entity.isHiddenBySectionCollapse || this.project.renderer.isOverView(viewRectangle, entity)) {
        continue;
      }
      this.project.shapeRenderer.renderRect(
        this.project.renderer.transformWorld2View(entity.collisionBox.getRectangle().expandFromCenter(4)),
        OVERLAP_HINT_COLOR.toNewAlpha(0.06),
        OVERLAP_HINT_COLOR,
        2.5 * scale,
        cornerRadius(this.project) + 4 * scale,
      );
    }
  }

  /**
   * 父渲染函数,这里在代码上游不会传入Section
   * @param entity
   */
  renderEntity(entity: Entity) {
    // section 折叠不画
    if (entity.isHiddenBySectionCollapse) {
      return;
    }
    if (entity instanceof TextNode) {
      this.project.textNodeRenderer.renderTextNode(entity);
    } else if (entity instanceof ConnectPoint) {
      this.renderConnectPoint(entity);
    } else if (entity instanceof ImageNode) {
      this.renderImageNode(entity);
    } else if (entity instanceof UrlNode) {
      this.project.urlNodeRenderer.render(entity);
    } else if (entity instanceof PenStroke) {
      this.renderPenStroke(entity);
    } else if (entity instanceof SvgNode) {
      this.project.svgNodeRenderer.render(entity);
    } else if (entity instanceof MediaNode) {
      this.project.mediaNodeRenderer.render(entity);
    } else if (entity instanceof ReferenceBlockNode) {
      this.project.referenceBlockRenderer.render(entity);
    } else if (entity instanceof ExtensionEntity) {
      this.extensionEntityRenderer.render(entity);
    } else if (entity instanceof FileCardNode) {
      renderFileCard(this.project, entity);
    } else if (entity instanceof InspirationCardNode) {
      renderInspirationCard(this.project, entity);
    }
    // details右上角小按钮
    if (this.project.camera.currentScale > 0.065) {
      this.project.entityDetailsButtonRenderer.render(entity);
    }
    // 渲染详细信息
    this.renderEntityDetails(entity);
    this.renderEntityDebug(entity);
    this.renderEntityTagShap(entity);
    if (entity instanceof ConnectableEntity && entity.isSelected) {
      this.renderGrowthDirectionTriangle(entity);
    }
  }

  private renderEntityDebug(entity: Entity) {
    // debug模式下, 左上角渲染一个uuid
    if (Settings.showDebug) {
      this.project.textRenderer.renderText(
        entity.uuid,
        this.project.renderer.transformWorld2View(entity.collisionBox.getRectangle().leftTop.add(new Vector(0, -10))),
        4 * this.project.camera.currentScale,
      );
    }
  }

  private renderConnectPoint(connectPoint: ConnectPoint) {
    // 在中心点一个点，防止独立质点看不到
    this.project.shapeRenderer.renderCircle(
      this.project.renderer.transformWorld2View(connectPoint.geometryCenter),
      1 * this.project.camera.currentScale,
      Color.Transparent,
      this.project.stageStyleManager.currentStyle.StageObjectBorder,
      2 * this.project.camera.currentScale,
    );
    if (Settings.showDebug) {
      this.project.shapeRenderer.renderCircle(
        this.project.renderer.transformWorld2View(connectPoint.geometryCenter),
        connectPoint.radius * this.project.camera.currentScale,
        Color.Transparent,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
        2 * this.project.camera.currentScale,
      );
    }
    if (connectPoint.isSelected) {
      // 在外面增加一个框
      this.project.collisionBoxRenderer.render(
        connectPoint.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
      );
    }
    if (
      this.project.camera.currentScale < 0.2 &&
      (this.project.camera.currentScale > 0.065 || connectPoint.isMouseHover || connectPoint.isSelected) &&
      !connectPoint.detailsManager.isEmpty()
    ) {
      const detailsText = DetailsManager.detailsToMarkdown(connectPoint.details);
      this.project.textRenderer.renderTextFromCenter(
        detailsText,
        this.project.renderer.transformWorld2View(connectPoint.geometryCenter),
        12, // 不随视野缩放而变化
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
      );
    }
  }

  private renderImageNode(imageNode: ImageNode) {
    // 隐私模式下隐藏图片内容，只渲染边框
    if (Settings.protectingPrivacy) {
      // 渲染图片节点的边框（使用StageObjectBorder颜色）
      this.project.collisionBoxRenderer.render(
        imageNode.collisionBox,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
      );
      return;
    }

    // 先渲染图片内容
    if (imageNode.state === "loading") {
      this.project.textRenderer.renderTextFromCenter(
        "loading...",
        this.project.renderer.transformWorld2View(imageNode.rectangle.center),
        20 * this.project.camera.currentScale,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
      );
    } else if (imageNode.state === "success") {
      const rect = this.project.renderer.transformWorld2View(imageNode.rectangle);
      const renderImage = () =>
        this.project.imageRenderer.renderImageElement(
          imageNode.bitmap!,
          rect.location,
          imageNode.scale,
          0,
          imageNode.rotation,
        );
      if (imageNode.isBackground) renderImage();
      else {
        const look = cardLookOf(this.project, Color.Transparent);
        renderFilledCard(this.project, rect, look, { radius: pictureRadius(this.project) }, renderImage);
      }
    } else if (imageNode.state === "notFound") {
      this.project.textRenderer.renderTextFromCenter(
        `图片未找到：${imageNode.attachmentId}`,
        this.project.renderer.transformWorld2View(imageNode.rectangle.center),
        20 * this.project.camera.currentScale,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
      );
      // 画出它的碰撞箱
      this.project.shapeRenderer.renderRect(
        new Rectangle(
          this.project.renderer.transformWorld2View(imageNode.rectangle.location),
          imageNode.rectangle.size.multiply(this.project.camera.currentScale),
        ),
        Color.Red.toNewAlpha(0.5),
        Color.Red.clone(),
        2 * this.project.camera.currentScale,
        cornerRadius(this.project),
      );
    }

    // 然后渲染选中效果和缩放控制点，确保显示在图片上方
    if (imageNode.isSelected) {
      // 在外面增加一个框
      this.project.collisionBoxRenderer.render(
        imageNode.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        false,
        pictureRadius(this.project),
      );
      // 渲染右下角缩放控制点
      const resizeHandleRect = imageNode.getResizeHandleRect();
      const viewResizeHandleRect = new Rectangle(
        this.project.renderer.transformWorld2View(resizeHandleRect.location),
        resizeHandleRect.size.multiply(this.project.camera.currentScale),
      );
      this.project.shapeRenderer.renderRect(
        viewResizeHandleRect,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
        2 * this.project.camera.currentScale,
        8 * this.project.camera.currentScale,
      );
      // 渲染箭头指示
      this.project.shapeRenderer.renderResizeArrow(
        viewResizeHandleRect,
        this.project.stageStyleManager.currentStyle.StageObjectBorder,
        2 * this.project.camera.currentScale,
      );
    }
  }

  /**
   * 渲染涂鸦笔画
   * TODO: 绘制时的碰撞箱应该有一个合适的宽度
   * @param penStroke
   */
  private renderPenStroke(penStroke: PenStroke) {
    let penStrokeColor = penStroke.color;
    if (penStrokeColor.a === 0) {
      penStrokeColor = this.project.stageStyleManager.currentStyle.StageObjectBorder.clone();
    }
    // const path = penStroke.getPath();
    // if (path.length <= 3) {
    //   CurveRenderer.renderSolidLineMultipleWithWidth(
    //     penStroke.getPath().map((v) => Renderer.transformWorld2View(v)),
    //     penStrokeColor,
    //     penStroke.getSegmentList().map((seg) => seg.width * this.project.camera.currentScale),
    //   );
    // } else {
    //   CurveRenderer.renderSolidLineMultipleSmoothly(
    //     penStroke.getPath().map((v) => Renderer.transformWorld2View(v)),
    //     penStrokeColor,
    //     penStroke.getSegmentList()[0].width * this.project.camera.currentScale,
    //   );
    // }
    this.project.curveRenderer.renderPenStroke(
      penStroke.segments.map((segment) => ({
        location: this.project.renderer.transformWorld2View(segment.location),
        pressure: segment.pressure,
      })),
      penStrokeColor,
    );
    if (penStroke.isMouseHover) {
      this.project.collisionBoxRenderer.render(
        penStroke.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxPreSelected,
      );
    }
    if (penStroke.isSelected) {
      this.project.collisionBoxRenderer.render(
        penStroke.collisionBox,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected.toNewAlpha(0.5),
      );
    }
  }

  renderEntityDetails(entity: Entity) {
    if (
      Settings.entityDetailsFontSize * this.project.camera.currentScale <= 2 &&
      !entity.isMouseHover &&
      !entity.isSelected
    ) {
      return;
    }
    if (entity.details) {
      if (Settings.alwaysShowDetails) {
        this._renderEntityDetails(entity, Settings.entityDetailsLinesLimit);
      } else {
        if (entity.isMouseHover) {
          this._renderEntityDetails(entity, Settings.entityDetailsLinesLimit);
        }
      }
    }
  }
  _renderEntityDetails(entity: Entity, limitLiens: number) {
    this.project.textRenderer.renderMultiLineText(
      entity.detailsManager.getRenderStageString(),
      this.project.renderer.transformWorld2View(
        entity.collisionBox.getRectangle().location.add(new Vector(0, entity.collisionBox.getRectangle().size.y)),
      ),
      Settings.entityDetailsFontSize * this.project.camera.currentScale,
      Math.max(
        Settings.entityDetailsWidthLimit * this.project.camera.currentScale,
        entity.collisionBox.getRectangle().size.x * this.project.camera.currentScale,
      ),
      this.project.stageStyleManager.currentStyle.NodeDetailsText,
      1.2,
      limitLiens,
    );
  }

  renderEntityTagShap(entity: Entity) {
    if (!this.project.tagManager.hasTag(entity.uuid)) {
      return;
    }
    const rect = entity.collisionBox.getRectangle();
    this.project.shapeRenderer.renderPolygonAndFill(
      [
        this.project.renderer.transformWorld2View(rect.leftTop.add(new Vector(0, 8))),
        this.project.renderer.transformWorld2View(rect.leftCenter.add(new Vector(-15, 0))),
        this.project.renderer.transformWorld2View(rect.leftBottom.add(new Vector(0, -8))),
      ],
      new Color(255, 0, 0, 0.5),
      this.project.stageStyleManager.currentStyle.StageObjectBorder,
      2 * this.project.camera.currentScale,
    );
  }

  /**
   * 在 ConnectableEntity 选中、生长方向不是默认的向右时，于碰撞箱对应方向的中点外侧渲染一个小三角形，表示生长方向。
   * 三角形在世界坐标系中定义，随画布缩放/平移正确跟随节点。
   *
   * 尺寸说明（世界单位）：
   *   halfWidth = 12  垂直于生长方向的半宽（固定大小，不随节点尺寸变化）
   *   depth     = 14  沿生长方向的深度
   *   gap       = 2   底边距选中框外边缘的偏移，让三角形露出节点外面一些
   */
  private renderGrowthDirectionTriangle(entity: ConnectableEntity): void {
    const direction = this.project.keyboardOnlyTreeEngine.getNodePreDirection(entity);
    // 往右长是默认的，不用每次选中都提醒
    if (direction === "right") return;
    const rect = entity.collisionBox.getRectangle();

    const triangleColor = this.project.stageStyleManager.currentStyle.CollideBoxSelected.toNewAlpha(0.6);

    // 固定大小的小三角形，不随节点尺寸变化
    const halfWidth = 12; // 垂直于生长方向的半宽
    const depth = 14; // 沿生长方向的深度
    // 选中框外扩 7.5 世界单位，gap=10 让三角形底边与选中框之间有明显间隔
    const gap = 10;

    let worldPoints: Vector[];
    switch (direction) {
      case "left": {
        const baseX = rect.left - gap - 7.5;
        const cy = rect.center.y;
        worldPoints = [
          new Vector(baseX, cy - halfWidth),
          new Vector(baseX, cy + halfWidth),
          new Vector(baseX - depth, cy),
        ];
        break;
      }
      case "up": {
        const baseY = rect.top - gap - 7.5;
        const cx = rect.center.x;
        worldPoints = [
          new Vector(cx - halfWidth, baseY),
          new Vector(cx + halfWidth, baseY),
          new Vector(cx, baseY - depth),
        ];
        break;
      }
      case "down": {
        const baseY = rect.bottom + gap + 7.5;
        const cx = rect.center.x;
        worldPoints = [
          new Vector(cx - halfWidth, baseY),
          new Vector(cx + halfWidth, baseY),
          new Vector(cx, baseY + depth),
        ];
        break;
      }
    }

    const viewPoints = worldPoints!.map((p) => this.project.renderer.transformWorld2View(p));
    this.project.shapeRenderer.renderPolygonAndFill(viewPoints, triangleColor, Color.Transparent, 0);
  }
}
