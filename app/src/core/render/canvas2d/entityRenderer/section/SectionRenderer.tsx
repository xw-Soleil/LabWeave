import { Project, service } from "@/core/Project";
import { Renderer } from "@/core/render/canvas2d/renderer";
import { renderSectionBackground, renderSectionBody, renderSectionName } from "@/core/research/SectionNameRenderer";
import { washingSectionOf } from "@/core/research/SectionNames";
import { Settings } from "@/core/service/Settings";
import { Section } from "@/core/stage/stageObject/entity/Section";
import { Color, colorInvert, mixColors, Vector } from "@graphif/data-structures";
import { CubicBezierCurve, Rectangle } from "@graphif/shapes";

@service("sectionRenderer")
export class SectionRenderer {
  constructor(private readonly project: Project) {}

  /** 画折叠状态 */
  private renderCollapsed(section: Section) {
    // 折叠状态
    const renderRectangle = new Rectangle(
      this.project.renderer.transformWorld2View(section.rectangle.location),
      section.rectangle.size.multiply(this.project.camera.currentScale),
    );
    this.project.shapeRenderer.renderRect(
      renderRectangle,
      section.color,
      mixColors(this.project.stageStyleManager.currentStyle.StageObjectBorder, Color.Black, 0.5),
      Math.max(section.parentSection ? 0 : 1, 2 * this.project.camera.currentScale),
      Renderer.NODE_ROUNDED_RADIUS,
    );
    // 外框
    this.project.shapeRenderer.renderRect(
      new Rectangle(
        this.project.renderer.transformWorld2View(section.rectangle.location.subtract(Vector.same(4))),
        section.rectangle.size.add(Vector.same(4 * 2)).multiply(this.project.camera.currentScale),
      ),
      section.color,
      this.project.stageStyleManager.currentStyle.StageObjectBorder,
      Math.max(section.parentSection ? 0 : 1, 2 * this.project.camera.currentScale),
      Renderer.NODE_ROUNDED_RADIUS + 4 * this.project.camera.currentScale,
    );
    if (!section.isEditingTitle) {
      this.project.textRenderer.renderText(
        section.text,
        this.project.renderer.transformWorld2View(section.rectangle.location.add(Vector.same(Renderer.NODE_PADDING))),
        Renderer.FONT_SIZE * this.project.camera.currentScale,
        section.color.a === 1
          ? colorInvert(section.color)
          : colorInvert(this.project.stageStyleManager.currentStyle.Background),
      );
    }
    // 选中时渲染展开尺寸的虚线框
    if (section.isSelected) {
      const normalRect = section["_collisionBoxNormal"].getRectangle();
      this.project.shapeRenderer.renderDashedRect(
        new Rectangle(
          this.project.renderer.transformWorld2View(normalRect.location),
          normalRect.size.multiply(this.project.camera.currentScale),
        ),
        Color.Transparent,
        this.project.stageStyleManager.currentStyle.CollideBoxSelected,
        1.5 * this.project.camera.currentScale,
        Renderer.NODE_ROUNDED_RADIUS,
        6 * this.project.camera.currentScale,
      );
    }
  }

  renderBackgroundColor(section: Section) {
    renderSectionBackground(this.project, section);
  }

  /**
   * 盖在卡片和连线上面的那一层：蒙住时的底色和名字，或者名字条，选中框再盖在它们上面。
   * 停在画布上边的名字条比别的画得晚，raised 说明这一次画的是哪一种。
   * 返回 false 表示这个分组这一次没有要画的
   */
  renderName(section: Section, raised: boolean): boolean {
    if (section.isCollapsed || section.isHiddenBySectionCollapse || washingSectionOf(this.project, section)) {
      return false;
    }
    if (!renderSectionName(this.project, section, raised)) return false;
    if (section.isSelected) this.renderSelection(section);
    return true;
  }

  /**
   * 松手后谁会换分组框的提示。拖小方块拉大时，会进来的节点描上选中色；
   * 拖动节点时，要进的分组框描上选中色，要拖出到画布上的节点盖一层底色变淡、描虚线。
   * 要盖在节点上面，所以不在 render 里画，由渲染器在画完所有节点以后调。
   */
  renderMembershipPreviews(): void {
    const style = this.project.stageStyleManager.currentStyle;
    const scale = this.project.camera.currentScale;
    const radius = Renderer.NODE_ROUNDED_RADIUS * scale;
    for (const section of this.project.stageManager.getSections()) {
      if (!section.resizePreview) continue;
      for (const entity of section.resizePreview.joining) {
        this.project.shapeRenderer.renderRect(
          this.project.renderer.transformWorld2View(entity.collisionBox.getRectangle()),
          style.CollideBoxSelected.toNewAlpha(0.12),
          style.CollideBoxSelected.toNewAlpha(1),
          2,
          radius,
        );
      }
    }
    const drop = this.project.controller.entityClickSelectAndMove.dropPreview;
    if (!drop?.moving.length) return;
    if (drop.target) {
      this.project.shapeRenderer.renderRect(
        this.project.renderer.transformWorld2View(drop.target.rectangle.expandFromCenter(4)),
        style.CollideBoxSelected.toNewAlpha(0.05),
        style.CollideBoxSelected,
        2.5,
        Renderer.NODE_ROUNDED_RADIUS + 4 * scale,
      );
      return;
    }
    for (const entity of drop.moving) {
      this.project.shapeRenderer.renderDashedRect(
        this.project.renderer.transformWorld2View(entity.collisionBox.getRectangle()),
        style.Background.toNewAlpha(0.6),
        style.StageObjectBorder.toNewAlpha(0.5),
        1.5,
        radius,
        4,
      );
    }
  }

  /** 返回 true 表示名字和选中框要等卡片、连线画完再画（renderName） */
  render(section: Section): boolean {
    if (section.isHiddenBySectionCollapse) {
      return false;
    }

    let nameLater = false;
    if (section.isCollapsed) {
      this.renderCollapsed(section);
    } else {
      nameLater = renderSectionBody(this.project, section);
    }

    if (!section.isSelected && this.project.references.sections[section.text]) {
      this.project.referenceBlockRenderer.renderSourceSectionBorder(
        section,
        this.project.references.sections[section.text].length,
      );
    }

    if (section.isSelected && !nameLater) this.renderSelection(section);
    // debug: 绿色虚线 观察父子关系
    if (Settings.showDebug) {
      for (const child of section.children) {
        const start = section.rectangle.topCenter;
        const end = child.collisionBox.getRectangle().leftTop;
        const DIS = 100;
        // const rate = (end.y - start.y) / section.rectangle.height;
        this.project.curveRenderer.renderGradientBezierCurve(
          new CubicBezierCurve(
            this.project.renderer.transformWorld2View(start),
            this.project.renderer.transformWorld2View(start.add(new Vector(0, -DIS))),
            this.project.renderer.transformWorld2View(end.add(new Vector(0, -DIS))),
            this.project.renderer.transformWorld2View(end),
          ),
          Color.Green,
          Color.Red,
          2 * this.project.camera.currentScale,
        );
      }
    }
    return nameLater;
  }

  private renderSelection(section: Section) {
    // 在外面增加一个框，编辑标题时以虚线渲染
    this.project.collisionBoxRenderer.render(
      section.collisionBox,
      this.project.stageStyleManager.currentStyle.CollideBoxSelected,
      section.isEditingTitle,
    );
    // 调范围的小方块：白底、选中色的实线边，在屏幕上大小固定，白板缩到多小都点得中
    const style = this.project.stageStyleManager.currentStyle;
    const half = 4.5 / this.project.camera.currentScale;
    for (const { location } of section.getResizeHandles()) {
      const handle = new Rectangle(location.subtract(Vector.same(half)), Vector.same(half * 2));
      this.project.shapeRenderer.renderRect(
        this.project.renderer.transformWorld2View(handle),
        style.Background,
        style.CollideBoxSelected.toNewAlpha(1),
        1.5,
        2,
      );
    }
    // 锁定且选中时：在碰撞箱矩形右上角画半透明绿色三角形（右上角点、右边上四分之一点、上边右四分之一点）
    if (section.locked && !section.isEditingTitle) {
      const rect = section.collisionBox.getRectangle();
      const p1 = rect.rightTop; // 最右上角
      const p2 = new Vector(rect.right, rect.top + rect.size.y / 4); // 右边上四分之一
      const p3 = new Vector(rect.right - rect.size.x / 4, rect.top); // 上边右四分之一
      const pointsView = [p1, p2, p3].map((p) => this.project.renderer.transformWorld2View(p));
      const fillColor = this.project.stageStyleManager.currentStyle.CollideBoxSelected.toNewAlpha(0.35);
      this.project.shapeRenderer.renderPolygonAndFill(pointsView, fillColor, fillColor, 0, "round");
    }
  }
}
